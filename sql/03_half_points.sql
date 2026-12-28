/* Half points.
   ------------------------------------------------------------------------
   An answer is worth 1, 0.5 or 0. A `minor` result — in an exam, only a
   misplaced or missing apostrophe — earns half a point: the word is known,
   so it should not count the same as not knowing it, but it is not clean
   either. The scheduler already treats `minor` as "no step forward, no step
   back"; what changes here is the arithmetic behind every percentage.
   Counts of correct / minor / wrong stay as they are; `score` is the sum. */

create or replace function language.answer_score(p_result text)
returns numeric
immutable
language sql
set search_path = ''
as $$ select case p_result when 'correct' then 1 when 'minor' then 0.5 else 0 end::numeric $$;

grant execute on function language.answer_score(text) to anon, authenticated;

/* ---------------------------------------------------------- daily test ---
   The client now sends fractional counts, so the casts have to be numeric:
   '27.5'::int would raise. */
create or replace function public.lang2_daily_submit(p_learner_id bigint, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_today date := (now() at time zone 'Europe/Zurich')::date;
  v_goal language.daily_goals%rowtype;
  v_log  language.daily_log%rowtype;
  v_written_pct int; v_new_pct int; v_ctx_pct int;
  v_status text; v_attempt jsonb; v_n int;
  v_checks jsonb;
  v_ok boolean;
  v_time_up boolean;
begin
  select * into v_goal from language.daily_goals where learner_id = p_learner_id;
  if not found then
    insert into language.daily_goals (learner_id) values (p_learner_id)
    on conflict (learner_id) do nothing;
    select * into v_goal from language.daily_goals where learner_id = p_learner_id;
  end if;
  select * into v_log from language.daily_log where learner_id = p_learner_id and day = v_today;

  v_written_pct := case when coalesce((p_payload->>'written_total')::numeric, 0) = 0 then 100
                        else round(100.0 * coalesce((p_payload->>'written_correct')::numeric, 0)
                                         / (p_payload->>'written_total')::numeric) end;
  v_new_pct     := case when coalesce((p_payload->>'new_total')::numeric, 0) = 0 then 100
                        else round(100.0 * coalesce((p_payload->>'new_correct')::numeric, 0)
                                         / (p_payload->>'new_total')::numeric) end;
  v_ctx_pct     := case when coalesce((p_payload->>'context_total')::numeric, 0) = 0 then 100
                        else round(100.0 * coalesce((p_payload->>'context_correct')::numeric, 0)
                                         / (p_payload->>'context_total')::numeric) end;

  v_time_up := coalesce(v_log.seconds, 0) >= v_goal.max_minutes * 60;

  v_checks := jsonb_build_object(
    'new_cards',   jsonb_build_object('need', v_goal.new_per_day, 'got', coalesce(v_log.new_done, 0),
                                      'ok', coalesce(v_log.new_done, 0) >= v_goal.new_per_day),
    'reviews',     jsonb_build_object('need', v_goal.min_reviews, 'got', coalesce(v_log.reviews_done, 0),
                                      'ok', coalesce(v_log.reviews_done, 0) >= v_goal.min_reviews),
    'written_new', jsonb_build_object('need', v_goal.target_accuracy, 'got', v_new_pct,
                                      'ok', v_new_pct >= v_goal.target_accuracy),
    'written_all', jsonb_build_object('need', v_goal.target_accuracy, 'got', v_written_pct,
                                      'ok', v_written_pct >= v_goal.target_accuracy),
    'context',     jsonb_build_object('need', case when v_goal.require_context
                                                   then round(100.0 * v_goal.context_min_correct
                                                                    / greatest(v_goal.context_count, 1))
                                                   else 0 end,
                                      'got', v_ctx_pct,
                                      'ok', (not v_goal.require_context)
                                            or v_ctx_pct >= round(100.0 * v_goal.context_min_correct
                                                                        / greatest(v_goal.context_count, 1))));

  select bool_and((e.value->>'ok')::boolean) into v_ok from jsonb_each(v_checks) e;

  v_status := case
    when v_ok then 'completed'
    when v_time_up then 'time_limit'
    when coalesce(v_log.new_done, 0) + coalesce(v_log.reviews_done, 0) > 0 then 'partial'
    else 'not_completed' end;

  v_n := coalesce(jsonb_array_length(v_log.attempts), 0) + 1;
  v_attempt := jsonb_build_object(
    'n', v_n, 'at', now(), 'status', v_status,
    'written_pct', v_written_pct, 'new_pct', v_new_pct, 'context_pct', v_ctx_pct,
    'checks', v_checks);

  insert into language.daily_log as dl (learner_id, day, status, attempts, first_result)
  values (p_learner_id, v_today, v_status, jsonb_build_array(v_attempt), v_attempt)
  on conflict (learner_id, day) do update
    set status = case when dl.status = 'completed' then 'completed' else excluded.status end,
        attempts = dl.attempts || v_attempt,
        first_result = coalesce(dl.first_result, v_attempt),
        updated_at = now();

  return jsonb_build_object('status', v_status, 'attempt', v_attempt, 'checks', v_checks,
                            'is_retry', v_n > 1, 'time_limit_reached', v_time_up);
end $function$;

/* ------------------------------------------------------------- admin day --- */
create or replace function public.lang2_admin_day(p_learner_id bigint, p_day date)
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
with first_seen as (
  select r.card_id, min(r.created_at) as first_at
  from language.reviews r where r.learner_id = p_learner_id group by r.card_id
),
rv as (
  select r.*, (fs.first_at = r.created_at) as is_first
  from language.reviews r
  join first_seen fs on fs.card_id = r.card_id
  where r.learner_id = p_learner_id
    and (r.created_at at time zone 'Europe/Zurich')::date = p_day
)
select jsonb_build_object(
  'day', p_day,
  'totals', (select jsonb_build_object(
      'words', count(distinct card_id),
      'new_words', count(distinct card_id) filter (where is_first),
      'answers', count(*),
      'correct', count(*) filter (where result = 'correct'),
      'minor', count(*) filter (where result = 'minor'),
      'wrong', count(*) filter (where result = 'wrong'),
      'score', coalesce(sum(language.answer_score(result)), 0),
      'written', count(*) filter (where level >= 3),
      'written_correct', count(*) filter (where level >= 3 and result = 'correct'),
      'written_score', coalesce(sum(language.answer_score(result)) filter (where level >= 3), 0),
      'first_answer', min(created_at), 'last_answer', max(created_at)) from rv),
  'by_level', coalesce((select jsonb_object_agg(level::text, n) from (
      select level, count(*) as n from rv group by level) q), '{}'::jsonb),
  'by_mode', coalesce((select jsonb_object_agg(mode, n) from (
      select mode, count(*) as n from rv group by mode) q), '{}'::jsonb),
  'errors', coalesce((select jsonb_object_agg(error_type, n) from (
      select error_type, count(*) as n from rv
       where result in ('wrong', 'minor') and error_type is not null group by error_type) q), '{}'::jsonb),
  'log', (select to_jsonb(dl) - 'learner_id' from language.daily_log dl
           where dl.learner_id = p_learner_id and dl.day = p_day),
  'sessions', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'mode', s.mode, 'started_at', s.started_at, 'ended_at', s.ended_at,
      'seconds', s.seconds,
      'answers', (select count(*) from rv where rv.session_id = s.id),
      'correct', (select count(*) from rv where rv.session_id = s.id and rv.result = 'correct'),
      'minor', (select count(*) from rv where rv.session_id = s.id and rv.result = 'minor'),
      'wrong', (select count(*) from rv where rv.session_id = s.id and rv.result = 'wrong'),
      'new_words', (select count(distinct rv.card_id) from rv
                     where rv.session_id = s.id and rv.is_first))
      order by s.started_at)
    from language.sessions s
    where s.learner_id = p_learner_id
      and (s.started_at at time zone 'Europe/Zurich')::date = p_day), '[]'::jsonb),
  'new_cards', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'term', c.term, 'article', c.article, 'translation', c.translation,
      'set', st.title) order by c.term)
    from (select distinct card_id from rv where is_first) n
    join language.cards c on c.id = n.card_id
    join language.card_sets st on st.id = c.set_id), '[]'::jsonb));
$function$;

/* --------------------------------------------------------- admin overview ---
   The return type gains two columns, so the function has to be dropped. */
drop function if exists public.lang2_admin_overview(bigint, integer);
create function public.lang2_admin_overview(p_learner_id bigint, p_days integer default 30)
returns table(day date, words bigint, new_words bigint, answers bigint,
              correct bigint, minor bigint, wrong bigint, score numeric,
              accuracy integer, written bigint, written_correct bigint,
              written_score numeric, written_accuracy integer,
              context_answers bigint, seconds integer, sessions bigint,
              status text, attempts integer, best_written integer)
language sql
stable security definer
set search_path = ''
as $function$
with first_seen as (
  select r.card_id, min(r.created_at) as first_at
  from language.reviews r where r.learner_id = p_learner_id group by r.card_id
),
rv as (
  select (r.created_at at time zone 'Europe/Zurich')::date as day,
         r.card_id, r.result, r.level,
         (fs.first_at = r.created_at) as is_first
  from language.reviews r
  join first_seen fs on fs.card_id = r.card_id
  where r.learner_id = p_learner_id
    and r.created_at > now() - ((greatest(p_days, 1) + 1) || ' days')::interval
),
agg as (
  select day,
         count(distinct card_id) as words,
         count(distinct card_id) filter (where is_first) as new_words,
         count(*) as answers,
         count(*) filter (where result = 'correct') as correct,
         count(*) filter (where result = 'minor') as minor,
         count(*) filter (where result = 'wrong') as wrong,
         sum(language.answer_score(result)) as score,
         count(*) filter (where level >= 3) as written,
         count(*) filter (where level >= 3 and result = 'correct') as written_correct,
         sum(language.answer_score(result)) filter (where level >= 3) as written_score,
         count(*) filter (where level = 4) as context_answers
  from rv group by day
),
sess as (
  select (s.started_at at time zone 'Europe/Zurich')::date as day, count(*) as n
  from language.sessions s where s.learner_id = p_learner_id group by 1
),
days as (
  select generate_series(
           (now() at time zone 'Europe/Zurich')::date - (greatest(p_days, 1) - 1),
           (now() at time zone 'Europe/Zurich')::date, interval '1 day')::date as day
)
select d.day,
       coalesce(a.words, 0), coalesce(a.new_words, 0), coalesce(a.answers, 0),
       coalesce(a.correct, 0), coalesce(a.minor, 0), coalesce(a.wrong, 0),
       coalesce(a.score, 0),
       case when coalesce(a.answers, 0) = 0 then 0
            else round(100.0 * a.score / a.answers)::int end,
       coalesce(a.written, 0), coalesce(a.written_correct, 0),
       coalesce(a.written_score, 0),
       case when coalesce(a.written, 0) = 0 then 0
            else round(100.0 * a.written_score / a.written)::int end,
       coalesce(a.context_answers, 0),
       coalesce(dl.seconds, 0), coalesce(s.n, 0),
       coalesce(dl.status, 'none'),
       coalesce(jsonb_array_length(dl.attempts), 0),
       coalesce((select max((x->>'written_pct')::int)
                 from jsonb_array_elements(coalesce(dl.attempts, '[]'::jsonb)) x), 0)
from days d
left join agg a on a.day = d.day
left join sess s on s.day = d.day
left join language.daily_log dl on dl.learner_id = p_learner_id and dl.day = d.day
order by d.day desc;
$function$;

grant execute on function public.lang2_admin_overview(bigint, integer) to anon, authenticated;

/* ----------------------------------------------- learner's own dashboard --- */
create or replace function public.lang2_dashboard(p_learner_id bigint, p_days integer default 14)
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  with scope as (select language.scope_sets(p_learner_id) as ids),
  statuses as (
    select coalesce(p.status, 'new') as st, count(*) as n
    from language.cards c
    cross join scope sc
    left join language.card_progress p on p.card_id = c.id and p.learner_id = p_learner_id
    where c.is_active and (sc.ids is null or c.set_id = any(sc.ids))
    group by 1
  ),
  days as (
    select generate_series(
             (now() at time zone 'Europe/Zurich')::date - (greatest(p_days, 1) - 1),
             (now() at time zone 'Europe/Zurich')::date, interval '1 day')::date as day
  ),
  activity as (
    select (r.created_at at time zone 'Europe/Zurich')::date as day,
           count(*) as answers,
           count(*) filter (where r.result = 'correct') as correct,
           sum(language.answer_score(r.result)) as score,
           count(*) filter (where r.level >= 3) as written
    from language.reviews r
    where r.learner_id = p_learner_id
      and r.created_at > now() - (greatest(p_days, 1) || ' days')::interval
    group by 1
  ),
  errors as (
    select r.error_type as t, count(*) as n
    from language.reviews r
    where r.learner_id = p_learner_id and r.result in ('wrong', 'minor')
      and r.error_type is not null and r.created_at > now() - interval '30 days'
    group by 1 order by 2 desc limit 10
  ),
  streak as (
    select count(*) as n from (
      select dl.day, row_number() over (order by dl.day desc) as rn
      from language.daily_log dl
      where dl.learner_id = p_learner_id and dl.status = 'completed'
      order by dl.day desc limit 400) q
    where q.day = (now() at time zone 'Europe/Zurich')::date - ((q.rn - 1)::int)
  )
  select jsonb_build_object(
    'statuses', coalesce((select jsonb_object_agg(st, n) from statuses), '{}'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
                'day', d.day, 'answers', coalesce(a.answers, 0),
                'correct', coalesce(a.correct, 0),
                'score', coalesce(a.score, 0), 'written', coalesce(a.written, 0),
                'accuracy', case when coalesce(a.answers, 0) = 0 then null
                                 else round(100.0 * a.score / a.answers) end,
                'status', coalesce(dl.status, 'none'),
                'seconds', coalesce(dl.seconds, 0)) order by d.day)
              from days d
              left join activity a on a.day = d.day
              left join language.daily_log dl on dl.day = d.day and dl.learner_id = p_learner_id), '[]'::jsonb),
    'errors', coalesce((select jsonb_object_agg(t, n) from errors), '{}'::jsonb),
    'streak', (select n from streak),
    'totals', jsonb_build_object(
      'answers', (select count(*) from language.reviews r where r.learner_id = p_learner_id),
      'written_correct', (select count(*) from language.reviews r
                           where r.learner_id = p_learner_id and r.level >= 3 and r.result = 'correct')));
$function$;
