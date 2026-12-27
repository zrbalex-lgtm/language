// Thin wrapper over the Supabase RPC endpoint.
// The publishable key is safe to ship: the tables are behind RLS and every
// read or write goes through a lang2_* SECURITY DEFINER function.

const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;

export async function rpc(name, body = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) {
    // PostgREST puts the real reason in `message`, the rest is noise
    let detail = text;
    try { detail = JSON.parse(text).message || text; } catch { /* not JSON */ }
    throw new Error(`${name}: ${detail || res.status}`);
  }
  // A function returning void answers 204 with an empty body. Parsing that
  // throws, and in Safari the message ("The string did not match the expected
  // pattern") says nothing useful, so handle the empty case here.
  if (!text) return null;
  try { return JSON.parse(text); }
  catch { throw new Error(`${name}: сервер вернул не JSON`); }
}

export const api = {
  learners:      ()                         => rpc('lang2_learners'),
  learnerSave:   (p)                        => rpc('lang2_learner_save', p),
  learnerCheck:  (id, pin)                  => rpc('lang2_learner_check', { p_id: id, p_pin: pin }),
  courses:       ()                         => rpc('lang2_courses'),
  learnerCourse: (learnerId, courseId)      => rpc('lang2_learner_course', { p_learner_id: learnerId, p_course_id: courseId }),
  tree:          (learnerId)                => rpc('lang2_tree', { p_learner_id: learnerId }),
  deck:          (p)                        => rpc('lang2_deck', p),
  answer:        (p)                        => rpc('lang2_answer', p),
  goal:          (learnerId)                => rpc('lang2_goal', { p_learner_id: learnerId }),
  goalSave:      (learnerId, goal, setIds)  => rpc('lang2_goal_save', { p_learner_id: learnerId, p_goal: goal, p_set_ids: setIds }),
  dailyPlan:     (learnerId)                => rpc('lang2_daily_plan', { p_learner_id: learnerId }),
  dailyTest:     (learnerId, sample)        => rpc('lang2_daily_test', { p_learner_id: learnerId, p_sample: sample }),
  dailySubmit:   (learnerId, payload)       => rpc('lang2_daily_submit', { p_learner_id: learnerId, p_payload: payload }),
  tick:          (learnerId, seconds, session) => rpc('lang2_tick', { p_learner_id: learnerId, p_seconds: seconds, p_session: session }),
  sessionStart:  (session, learnerId, mode, courseId) => rpc('lang2_session_start',
                   { p_session: session, p_learner_id: learnerId, p_mode: mode, p_course_id: courseId }),
  adminLearners: ()                         => rpc('lang2_admin_learners'),
  adminOverview: (learnerId, days)          => rpc('lang2_admin_overview', { p_learner_id: learnerId, p_days: days }),
  adminDay:      (learnerId, day)           => rpc('lang2_admin_day', { p_learner_id: learnerId, p_day: day }),
  adminAnswers:  (p)                        => rpc('lang2_admin_answers', p),
  mistakes:      (learnerId, types, limit)  => rpc('lang2_mistakes', { p_learner_id: learnerId, p_types: types, p_limit: limit }),
  dashboard:     (learnerId, days)          => rpc('lang2_dashboard', { p_learner_id: learnerId, p_days: days }),
  importCards:   (payload)                  => rpc('lang2_import', { p_payload: payload }),
  cardsOfSet:    (setId)                    => rpc('lang2_cards_of_set', { p_set_id: setId }),
  cardSave:      (card)                     => rpc('lang2_card_save', { p_card: card }),
  cardDelete:    (id)                       => rpc('lang2_card_delete', { p_id: id }),
  setSave:       (set)                      => rpc('lang2_set_save', { p_set: set }),
  setDelete:     (id)                       => rpc('lang2_set_delete', { p_id: id }),
  chapterDelete: (id)                       => rpc('lang2_chapter_delete', { p_id: id }),
  aiConfig:      (code)                     => rpc('lang2_ai_config', { p_code: code }),
  aiSave:        (key, model, code)         => rpc('lang2_ai_save', { p_key: key, p_model: model, p_code: code }),
  exampleSave:   (cardId, ex, tr)           => rpc('lang2_card_example_save', { p_card_id: cardId, p_example: ex, p_translation: tr })
};
