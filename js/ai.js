// Optional Gemini helper: generates example sentences and judges free-form
// sentences the learner writes. Everything here degrades to "unavailable",
// in which case level-4 exercises fall back to self-checking.

import { api } from './api.js';
import { store } from './util.js';

let config = null;      // { enabled, key, model, needs_code }

export async function initAI() {
  try {
    config = await api.aiConfig(store.get('homeCode', null));
    return config;
  } catch {
    config = { enabled: false };
    return config;
  }
}

export function aiReady() { return Boolean(config && config.enabled && config.key); }
export function aiState()  { return config || { enabled: false }; }

async function gemini(prompt, { json = true } = {}) {
  if (!aiReady()) throw new Error('AI is not configured');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent?key=${encodeURIComponent(config.key)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: json
        ? { responseMimeType: 'application/json', temperature: 0.4 }
        : { temperature: 0.7 }
    })
  });
  if (!res.ok) throw new Error('AI: ' + res.status);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  if (!json) return text.trim();
  try { return JSON.parse(text); } catch { throw new Error('AI returned something unparseable'); }
}

/** One short example sentence for a card, plus its translation. */
export async function makeExample(card, targetLabel, sourceLabel) {
  const data = await gemini(
`Du hilfst beim Vokabeltraining. Zielsprache: ${targetLabel}. Erklärsprache: ${sourceLabel}.
Schreibe EINEN kurzen, einfachen Beispielsatz (Niveau A1-A2) mit dem Ausdruck "${card.article ? card.article + ' ' : ''}${card.term}".
Der Satz muss den Ausdruck wörtlich enthalten.
Antworte als JSON: {"example": "...", "translation": "..."} — translation in ${sourceLabel}.`);
  if (!data?.example) throw new Error('AI gave no example');
  return { example: String(data.example).trim(), translation: String(data.translation || '').trim() };
}

/**
 * Judge a sentence the learner built with the target word.
 * Returns { result: 'correct'|'minor'|'wrong', errorType, hint, corrected }.
 * Anything the model is unsure about comes back as `minor`, never a flat
 * "wrong" — the spec asks for that explicitly.
 */
export async function judgeSentence({ sentence, card, targetLabel }) {
  const data = await gemini(
`Du bist Französisch-/Sprachlehrer und korrigierst einen Satz eines Schülers (Niveau A1-A2).
Zielsprache: ${targetLabel}.
Der Satz MUSS den Ausdruck "${card.article ? card.article + ' ' : ''}${card.term}" (Bedeutung: "${card.translation}") sinnvoll verwenden.
Satz des Schülers: "${sentence}"

Prüfe: Verwendung des Zielworts, Grammatik, Wortstellung, Verbkonjugation, Artikel und Präpositionen.
Grammatisch korrekte Alternativen sind erlaubt. Wenn du unsicher bist, nimm "unsure".
Antworte als JSON:
{"verdict":"correct"|"minor"|"wrong"|"unsure",
 "error_type":"unknown"|"article"|"gender"|"spelling"|"accent"|"preposition"|"conjugation"|"usage"|null,
 "explanation":"kurze Erklärung auf Russisch",
 "corrected":"korrigierter Satz"}`);
  const verdict = data?.verdict === 'correct' ? 'correct'
    : data?.verdict === 'wrong' ? 'wrong'
    : 'minor';                                  // unsure never fails the learner outright
  return {
    result: verdict,
    errorType: data?.error_type || (verdict === 'correct' ? null : 'usage'),
    hint: data?.explanation || null,
    corrected: data?.corrected || null,
    unsure: data?.verdict === 'unsure'
  };
}

/** A fill-in-the-gap sentence built around the card. */
export async function makeCloze(card, targetLabel, sourceLabel) {
  const data = await gemini(
`Zielsprache: ${targetLabel}. Erklärsprache: ${sourceLabel}.
Baue eine Lückensatz-Übung (Niveau A1-A2) für den Ausdruck "${card.article ? card.article + ' ' : ''}${card.term}" (${card.translation}).
Antworte als JSON: {"sentence":"Satz mit ______ an der Stelle des Ausdrucks","answer":"der fehlende Ausdruck","translation":"Übersetzung des vollständigen Satzes in ${sourceLabel}"}`);
  if (!data?.sentence || !data?.answer) throw new Error('AI gave no cloze');
  return { sentence: data.sentence, answer: data.answer, translation: data.translation || '' };
}
