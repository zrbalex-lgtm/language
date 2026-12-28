/* Merging duplicate cards.
   ------------------------------------------------------------------------
   The same word can sit in the dictionary twice, once per lesson. The learner
   then meets it twice and the "new words today" count is inflated. This
   merges a duplicate into the card that is kept: history and progress move
   over, empty fields on the keeper are filled from the duplicate, and the
   duplicate is deactivated rather than deleted, so nothing is lost. */

create or replace function language.merge_cards(p_keep bigint, p_drop bigint)
returns void
language plpgsql
security definer
set search_path = language, public
as $$
declare
  v_rank constant text[] := array['new','learning','learned','consolidating','mastered'];
begin
  if p_keep = p_drop then
    raise exception 'merge_cards: the same card twice (%)', p_keep;
  end if;
  if not exists (select 1 from cards where id = p_keep)
     or not exists (select 1 from cards where id = p_drop) then
    raise exception 'merge_cards: card % or % does not exist', p_keep, p_drop;
  end if;

  /* fill gaps on the keeper from the duplicate */
  update cards k set
    transcription       = coalesce(k.transcription, d.transcription),
    plural              = coalesce(k.plural, d.plural),
    part_of_speech      = coalesce(k.part_of_speech, d.part_of_speech),
    example             = coalesce(k.example, d.example),
    example_translation = coalesce(k.example_translation, d.example_translation),
    notes               = coalesce(k.notes, d.notes),
    audio_url           = coalesce(k.audio_url, d.audio_url),
    alt_answers      = (select coalesce(array_agg(distinct x), '{}')
                        from unnest(k.alt_answers || d.alt_answers) x where x <> ''),
    alt_translations = (select coalesce(array_agg(distinct x), '{}')
                        from unnest(k.alt_translations || d.alt_translations) x where x <> ''),
    tags             = (select coalesce(array_agg(distinct x), '{}')
                        from unnest(k.tags || d.tags) x where x <> '')
  from cards d
  where k.id = p_keep and d.id = p_drop;

  /* per-level streaks: add the counters, keep the better streak */
  update level_progress k set
    reps        = k.reps + d.reps,
    correct_cnt = k.correct_cnt + d.correct_cnt,
    wrong_cnt   = k.wrong_cnt + d.wrong_cnt,
    streak      = greatest(k.streak, d.streak),
    last_result = case when d.last_at > k.last_at then d.last_result else k.last_result end,
    last_at     = greatest(k.last_at, d.last_at)
  from level_progress d
  where d.card_id = p_drop and k.card_id = p_keep
    and k.learner_id = d.learner_id and k.level = d.level;
  update level_progress set card_id = p_keep
   where card_id = p_drop
     and not exists (select 1 from level_progress k
                      where k.card_id = p_keep and k.learner_id = level_progress.learner_id
                        and k.level = level_progress.level);
  delete from level_progress where card_id = p_drop;

  /* card progress: the further-advanced row wins, the counters add up */
  update card_progress k set
    status = case when array_position(v_rank, d.status) > array_position(v_rank, k.status)
                  then d.status else k.status end,
    step   = case when array_position(v_rank, d.status) > array_position(v_rank, k.status)
                  then d.step else greatest(k.step, d.step) end,
    reps        = k.reps + d.reps,
    lapses      = k.lapses + d.lapses,
    correct_cnt = k.correct_cnt + d.correct_cnt,
    wrong_cnt   = k.wrong_cnt + d.wrong_cnt,
    written_ok_days = (select coalesce(array_agg(distinct x order by x), '{}')
                       from unnest(k.written_ok_days || d.written_ok_days) x),
    first_learned_at = least(k.first_learned_at, d.first_learned_at),
    last_review_at   = greatest(k.last_review_at, d.last_review_at),
    due_at           = greatest(k.due_at, d.due_at)   -- do not pull a settled word forward
  from card_progress d
  where d.card_id = p_drop and k.card_id = p_keep and k.learner_id = d.learner_id;
  update card_progress set card_id = p_keep
   where card_id = p_drop
     and not exists (select 1 from card_progress k
                      where k.card_id = p_keep and k.learner_id = card_progress.learner_id);
  delete from card_progress where card_id = p_drop;

  /* the answer log moves wholesale, so the admin history stays complete */
  update reviews set card_id = p_keep where card_id = p_drop;

  update cards set is_active = false,
                   notes = coalesce(notes || ' · ', '') || 'merged into card ' || p_keep
   where id = p_drop;
end;
$$;

revoke all on function language.merge_cards(bigint, bigint) from public;

/* The six duplicates found in Français on 2026-12-28. The card that keeps the
   learning history wins; where neither had any, the thematic set wins, so the
   numbers and the months stay complete. */
select language.merge_cards(1747, 2087);   -- une boulangerie (Leçon 3 kept, 26 answers)
select language.merge_cards(1737, 2027);   -- une guitare
select language.merge_cards(1735, 2188);   -- un livre
select language.merge_cards(1748, 2028);   -- un parc
select language.merge_cards(2159, 2063);   -- dix        (kept in "On compte (0–31)")
select language.merge_cards(2145, 2079);   -- septembre  (kept in "Les mois de l'année")
