// Supabase connection.
//
// This key is publishable and this repository is public, so anyone who finds
// either can call every lang2_* function. Those functions are SECURITY DEFINER
// and granted to anon: they bypass RLS and check no permissions. In practice
// that means a stranger could read every learner's answer history, change
// progress or a PIN, or delete cards (which cascades to their history).
//
// This is a deliberate trade-off for a family vocabulary app, not an oversight:
// the data is kids' French answers, and proper accounts would mean real logins
// instead of picking a name from a list. Revisit it if the app ever holds
// anything that matters. No secret lives here — the Gemini key sits behind the
// lang-ai edge function, and lang2_ai_config returns null in its place.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://opufwbpkuofxhfmlqhqq.supabase.co',
  SUPABASE_KEY: 'sb_publishable_9GUcLyV1elRRfrxb29n2sg_vYtdTr3L'
};
