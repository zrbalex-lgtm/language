// Optional Gemini helper: generates example sentences and judges free-form
// sentences the learner writes.
//
// The key is NOT in the browser. Everything goes through the `lang-ai` edge
// function, which reads it from shared.api_keys with the service role, checks
// the learner and counts the call against a daily cap. Without a key
// configured, level-4 exercises fall back to self-checking.

import { api } from './api.js';

const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
const FN_URL = `${SUPABASE_URL}/functions/v1/lang-ai`;

let config = null;      // { enabled, model, via }
let learnerId = null;

export async function initAI(id = null) {
  if (id) learnerId = id;
  try {
    config = await api.aiConfig(null);
  } catch {
    config = { enabled: false };
  }
  return config;
}

export function setAILearner(id) { learnerId = id; }
export function aiReady() { return Boolean(config && config.enabled && learnerId); }
export function aiState()  { return config || { enabled: false }; }

async function ask(action, payload = {}) {
  if (!aiReady()) throw new Error('ИИ не настроен');
  const res = await fetch(FN_URL, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ action, learner_id: learnerId, payload })
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    if (res.status === 429) throw new Error('Дневной лимит обращений к ИИ исчерпан');
    throw new Error(data?.error || `ИИ недоступен (${res.status})`);
  }
  if (!data?.result) throw new Error('ИИ вернул пустой ответ');
  return data.result;
}

const termOf = (card) => (card.article ? `${card.article} ${card.term}` : card.term);

/** Models this key can actually use for text, best first. */
export async function listModels() {
  const r = await ask('models', {});
  return Array.isArray(r.models) ? r.models : [];
}

/** One short example sentence for a card, plus its translation. */
export async function makeExample(card, targetLabel, sourceLabel) {
  const r = await ask('example', {
    term: termOf(card), translation: card.translation, targetLabel, sourceLabel
  });
  if (!r.example) throw new Error('ИИ не дал пример');
  return { example: String(r.example).trim(), translation: String(r.translation || '').trim() };
}

/** A fill-in-the-gap sentence built around the card. */
export async function makeCloze(card, targetLabel, sourceLabel) {
  const r = await ask('cloze', {
    term: termOf(card), translation: card.translation, targetLabel, sourceLabel
  });
  if (!r.sentence || !r.answer) throw new Error('ИИ не дал упражнение');
  return { sentence: r.sentence, answer: r.answer, translation: r.translation || '' };
}

/**
 * Judge a sentence the learner built with the target word.
 * Anything the model is unsure about comes back as `minor`, never a flat
 * "wrong" — the spec asks for that explicitly.
 */
export async function judgeSentence({ sentence, card, targetLabel }) {
  const r = await ask('judge', {
    term: termOf(card), translation: card.translation, sentence, targetLabel
  });
  const verdict = r.verdict === 'correct' ? 'correct'
    : r.verdict === 'wrong' ? 'wrong'
    : 'minor';                                   // unsure never fails the learner outright
  return {
    result: verdict,
    errorType: r.error_type || (verdict === 'correct' ? null : 'usage'),
    hint: r.explanation || null,
    corrected: r.corrected || null,
    unsure: r.verdict === 'unsure'
  };
}
