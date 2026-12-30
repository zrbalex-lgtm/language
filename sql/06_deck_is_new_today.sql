/* The custom trainer lets the learner pick which words to drill — the ones
   started today, the ones already known, the shaky ones. Two facts were
   missing from the deck to tell those apart on the client: whether the card
   was met for the first time today, and its clean streak. */
drop function if exists public.lang2_deck(bigint, bigint[], text, integer, integer);
create function public.lang2_deck(p_learner_id bigint, p_set_ids bigint[] default null,
  p_mode text default 'learn', p_limit integer default 300, p_new_limit integer default 20)
returns table(id bigint, set_id bigint, set_title text, chapter_title text, course_title text,
              source_lang text, target_lang text, source_label text, target_label text,
              term text, translation text, article text, plural text, transcription text,
              example text, example_translation text, alt_answers text[], alt_translations text[],
              tags text[], notes text, audio_url text, status text, step smallint, reps integer,
              correct_cnt integer, wrong_cnt integer, clean_streak integer,
              due_at timestamp with time zone, is_new boolean, is_due boolean,
              is_new_today boolean, written_days integer,
              l1 integer, l2 integer, l3 integer, l4 integer)
language sql
stable security definer
set search_path to ''
as $function$
with scope as (
  select case when p_set_ids is null or cardinality(p_set_ids) = 0
              then language.scope_sets(p_learner_id) else p_set_ids end as ids
), v as (select (now() at time zone 'Europe/Zurich')::date as today),
first_rev as (
  select r.card_id, min(r.created_at) as first_at
  from language.reviews r where r.learner_id = p_learner_id group by r.card_id
), base as (
  select c.id, c.set_id, s.title as set_title, ch.title as chapter_title, co.title as course_title,
         co.source_lang, co.target_lang, co.source_label, co.target_label,
         c.term, c.translation, c.article, c.plural, c.transcription,
         c.example, c.example_translation, c.alt_answers, c.alt_translations,
         c.tags, c.notes, c.audio_url, c.position, c.freq_rank,
         coalesce(p.status, 'new') as status, coalesce(p.step, 0::smallint) as step,
         coalesce(p.reps, 0) as reps, coalesce(p.correct_cnt, 0) as correct_cnt,
         coalesce(p.wrong_cnt, 0) as wrong_cnt, coalesce(p.clean_streak, 0) as clean_streak,
         coalesce(p.due_at, now()) as due_at,
         (p.card_id is null) as is_new,
         (p.card_id is not null and p.due_at <= now()) as is_due,
         (fr.first_at is not null
          and (fr.first_at at time zone 'Europe/Zurich')::date = v.today) as is_new_today,
         coalesce(array_length(p.written_ok_days, 1), 0) as written_days
  from language.cards c
  cross join scope sc
  cross join v
  join language.card_sets s on s.id = c.set_id
  join language.chapters ch on ch.id = s.chapter_id
  join language.courses co on co.id = ch.course_id
  left join language.card_progress p on p.card_id = c.id and p.learner_id = p_learner_id
  left join first_rev fr on fr.card_id = c.id
  where c.is_active and (sc.ids is null or c.set_id = any(sc.ids))
), lv as (
  select lp.card_id,
         max(lp.streak) filter (where lp.level = 1) as l1,
         max(lp.streak) filter (where lp.level = 2) as l2,
         max(lp.streak) filter (where lp.level = 3) as l3,
         max(lp.streak) filter (where lp.level = 4) as l4
  from language.level_progress lp where lp.learner_id = p_learner_id group by lp.card_id
), sel as (
  select b.*,
         case p_mode
           when 'learn'    then case when b.is_new then 2
                                     when b.due_at <= now() or b.status = 'problematic' then 1 else 0 end
           when 'review'   then case when not b.is_new and b.due_at <= now() then 1 else 0 end
           when 'new'      then case when b.is_new then 2 else 0 end
           when 'mistakes' then case when b.status = 'problematic' or b.wrong_cnt > 0 then 1 else 0 end
           when 'mastered' then case when b.status = 'mastered' then 1 else 0 end
           else 1 end as bucket
  from base b
), ranked as (
  select s.*, row_number() over (order by coalesce(s.freq_rank, 999999), s.position, s.id) as rn
  from sel s where s.bucket = 2
)
select id, set_id, set_title, chapter_title, course_title,
       source_lang, target_lang, source_label, target_label,
       term, translation, article, plural, transcription,
       example, example_translation, alt_answers, alt_translations, tags, notes, audio_url,
       status, step, reps, correct_cnt, wrong_cnt, clean_streak, due_at,
       is_new, is_due, is_new_today, written_days,
       l1, l2, l3, l4
from (
  select s.*, 0::bigint as rn from sel s where s.bucket = 1
  union all
  select r.* from ranked r
       where r.rn <= case when p_new_limit < 0 then 1000000 else p_new_limit end
) q
left join lv on lv.card_id = q.id
order by q.bucket,
         case when q.bucket = 1 then q.wrong_cnt end desc nulls last,
         q.due_at, coalesce(q.freq_rank, 999999), q.position, q.id
limit greatest(coalesce(p_limit, 300), 1);
$function$;

grant execute on function public.lang2_deck(bigint, bigint[], text, integer, integer) to anon, authenticated;
