/* Words that are already known should come back less often.
   ------------------------------------------------------------------------
   Three places kept showing a well-known word as if it were shaky:

   1. The interval ladder is capped per exercise level — a card only ever
      answered in multiple choice caps at step 1, so it came back EVERY DAY
      however many times it had been right. The cap is right (an easy
      exercise must not make a word "mastered"), but it should not freeze
      the schedule. A clean streak now stretches the interval instead.
   2. The daily test tops itself up with ten old words drawn uniformly at
      random, so a mastered word was as likely as a wobbly one.
   3. "Работа над ошибками" listed every card missed once in 60 days,
      however many clean answers had come after it.

   The common measure is clean_streak: correct answers in a row. A near miss
   (half a point) neither breaks it nor extends it; a wrong answer resets it. */

alter table language.card_progress
  add column if not exists clean_streak integer not null default 0;

/* 5 clean answers in a row -> comes back half as often, then a third, a quarter. */
create or replace function language.srs_ease(p_clean integer)
returns numeric
immutable
language sql
set search_path = ''
as $$ select case
       when coalesce(p_clean, 0) >= 12 then 4
       when coalesce(p_clean, 0) >= 8  then 3
       when coalesce(p_clean, 0) >= 5  then 2
       else 1 end::numeric $$;

/* The ladder interval stretched by the streak, never beyond half a year. */
create or replace function language.srs_due(p_step integer, p_clean integer)
returns interval
immutable
language sql
set search_path = ''
as $$ select least(language.srs_interval(p_step) * language.srs_ease(p_clean),
                   interval '180 days') $$;

grant execute on function language.srs_ease(integer) to anon, authenticated;
grant execute on function language.srs_due(integer, integer) to anon, authenticated;

/* Backfill from the answer log, so the effect is immediate for words that
   have already been answered correctly many times. */
with ranked as (
  select r.learner_id, r.card_id, r.result,
         row_number() over (partition by r.learner_id, r.card_id order by r.id desc) as rn
  from language.reviews r
),
last_wrong as (
  select learner_id, card_id, min(rn) filter (where result = 'wrong') as w
  from ranked group by learner_id, card_id
),
streaks as (
  select r.learner_id, r.card_id,
         count(*) filter (where r.result = 'correct'
                            and (lw.w is null or r.rn < lw.w))::int as clean
  from ranked r
  join last_wrong lw on lw.learner_id = r.learner_id and lw.card_id = r.card_id
  group by r.learner_id, r.card_id
)
update language.card_progress p
   set clean_streak = s.clean
  from streaks s
 where s.learner_id = p.learner_id and s.card_id = p.card_id;

/* Push the due dates of already-known cards out now, rather than waiting for
   each to be answered once more. Only cards that are not overdue are moved. */
update language.card_progress p
   set due_at = p.last_review_at + language.srs_due(p.step, p.clean_streak)
 where p.clean_streak >= 5
   and p.last_review_at is not null
   and p.last_review_at + language.srs_due(p.step, p.clean_streak) > p.due_at;
