// Turns cards into exercise items.
//
// Four mastery levels, as in the spec:
//   1 recognition    pick the translation / match pairs / flash card
//   2 active recall  say or recall it, graded by the learner
//   3 written        type it exactly — the objective level
//   4 context        use the word in a sentence
//
// Every item carries the level and whether its grading is objective, because
// the scheduler on the server weighs those two things differently.

import { shuffle, sample, fullTerm } from './util.js';
import { normalize } from './check.js';

/** Two sides of an exercise count as the same when they read the same.
 *  The dictionary holds both real duplicates (a word taught in two lessons)
 *  and synonyms sharing one translation, and either makes a choice or a
 *  matching round unanswerable. */
const key = (s) => normalize(s).toLowerCase();
const promptOf = (c, dir) => (dir === 'toTarget' ? c.translation : fullTerm(c));
const optionOf = (c, dir) => (dir === 'toTarget' ? fullTerm(c) : c.translation);

export const LEVEL_NAME = {
  1: 'Узнавание',
  2: 'Вспоминание',
  3: 'Письменно',
  4: 'В контексте'
};

/** Which level this card should be drilled at next, from its per-level streaks. */
export function nextLevel(card, { max = 4, min = 1 } = {}) {
  const need = 2;                       // two clean answers before moving up
  let lvl;
  if ((card.l1 ?? 0) < need) lvl = 1;
  else if ((card.l2 ?? 0) < need) lvl = 2;
  else if ((card.l3 ?? 0) < need) lvl = 3;
  else lvl = 4;
  return Math.min(Math.max(lvl, min), max);
}

const uniq = (list) => [...new Set(list.filter(Boolean))];

/** "ne … pas" written without the gap marker: still the right answer. */
const gapless = (s) => (s && /[\u2026]|\.\.\./.test(s)
  ? s.replace(/\s*(\u2026|\.\.\.)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  : null);

/** Wrong options for a multiple choice. A card is unusable as a distractor
 *  when it reads the same as the answer, or when it answers the same prompt —
 *  "ein Jahr" has both `un an` and `une année`, and offering the other one as
 *  a "wrong" option would mark a correct answer wrong. */
function distractorsFor(card, pool, n = 3, dir = 'toTarget') {
  const answer = key(optionOf(card, dir));
  const prompt = key(promptOf(card, dir));
  const usable = (c) => c.id !== card.id
    && key(optionOf(c, dir)) !== answer
    && key(promptOf(c, dir)) !== prompt;
  const same = pool.filter((c) => usable(c) && c.set_id === card.set_id);
  const rest = pool.filter((c) => usable(c) && c.set_id !== card.set_id);
  const picked = sample(same, n);
  if (picked.length < n) picked.push(...sample(rest, n - picked.length));
  // two distractors reading alike would also be confusing
  const seen = new Set([answer]);
  return picked.filter((c) => {
    const k = key(optionOf(c, dir));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Build one item.
 * @param dir 'toTarget' learner produces the target language (the hard way)
 *            'toSource' learner produces their own language
 */
export function buildItem(card, level, pool, opts = {}) {
  const dir = opts.dir || 'toTarget';
  const mode = opts.mode || 'learn';
  const base = { card, level, mode, dir };

  if (level === 1) {
    const others = distractorsFor(card, pool, 3, dir);
    const answer = dir === 'toTarget' ? fullTerm(card) : card.translation;
    const prompt = dir === 'toTarget' ? card.translation : fullTerm(card);
    const options = shuffle([
      answer,
      ...others.map((c) => (dir === 'toTarget' ? fullTerm(c) : c.translation))
    ].filter((v, i, a) => a.indexOf(v) === i));
    if (options.length < 2) return buildItem(card, 3, pool, opts);   // nothing to choose between
    return { ...base, type: 'choice', objective: true, prompt, answer, options };
  }

  if (level === 2) {
    return {
      ...base,
      type: 'recall',
      objective: false,                 // the learner grades themselves
      prompt: dir === 'toTarget' ? card.translation : fullTerm(card),
      answer: dir === 'toTarget' ? fullTerm(card) : card.translation
    };
  }

  if (level === 3) {
    return {
      ...base,
      type: 'write',
      objective: true,
      prompt: dir === 'toTarget' ? card.translation : fullTerm(card),
      answer: dir === 'toTarget' ? fullTerm(card) : card.translation,
      // When the card carries an article, the bare noun is NOT an accepted
      // answer: the article is part of what has to be known. Leaving it in the
      // list made the exact-match check pass and the article never got tested.
      accepted: uniq(dir === 'toTarget'
        ? [fullTerm(card), gapless(fullTerm(card)),
           ...(card.article ? [] : [card.term]), ...(card.alt_answers || [])]
        : [card.translation, ...(card.alt_translations || [])])
    };
  }

  // level 4 — context
  const term = fullTerm(card);
  if (card.example && card.example.toLowerCase().includes(card.term.toLowerCase())) {
    const re = new RegExp(card.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    return {
      ...base,
      type: 'cloze',
      objective: true,
      sentence: card.example.replace(re, '______'),
      sentenceTranslation: card.example_translation || null,
      prompt: card.translation,
      answer: card.term,
      accepted: [card.term, fullTerm(card), ...(card.alt_answers || [])]
    };
  }
  if (card.example && card.example_translation) {
    return {
      ...base,
      type: 'translate',
      objective: true,
      prompt: card.example_translation,
      answer: card.example,
      accepted: [card.example]
    };
  }
  return {
    ...base,
    type: 'compose',
    objective: false,                   // self-graded unless the AI checker is on
    prompt: term,
    hintWord: term,
    answer: null
  };
}

/**
 * A matching exercise: up to five pairs at a time.
 *
 * No two pairs may read the same on either side. With "eine Bäckerei" twice on
 * the left and "une boulangerie" twice on the right there is no way to tell
 * which goes with which, and one of the two correct choices gets marked wrong.
 * Returns null when fewer than two unambiguous pairs can be formed.
 */
export function buildMatch(cards, dir = 'toTarget') {
  const seenLeft = new Set();
  const seenRight = new Set();
  const pairs = [];
  for (const c of shuffle(cards)) {
    const left = promptOf(c, dir);
    const right = optionOf(c, dir);
    if (seenLeft.has(key(left)) || seenRight.has(key(right))) continue;
    seenLeft.add(key(left));
    seenRight.add(key(right));
    pairs.push({ id: c.id, left, right, card: c });
    if (pairs.length === 5) break;
  }
  if (pairs.length < 2) return null;
  return {
    type: 'match',
    level: 1,
    objective: true,
    dir,
    pairs,
    rights: shuffle(pairs.map((p) => ({ id: p.id, text: p.right })))
  };
}

/** Exercise kinds the learner can pick in a custom session. */
export const EXERCISE = {
  choice:  { level: 1, label: 'Выбор из вариантов' },
  recall:  { level: 2, label: 'Вспомнить и проверить себя' },
  write:   { level: 3, label: 'Написать перевод' },
  context: { level: 4, label: 'Слово в предложении' },
  match:   { level: 1, label: 'Соединить пары' }
};

/**
 * A session the learner put together: these words, these exercises.
 *
 * `limit` counts WORDS, not questions, so the number means the same whichever
 * exercises are picked. Matching works on five words at a time, so with
 * matching among the kinds every n-th word is held back for a pair round
 * instead of being asked on its own.
 */
export function buildCustom(cards, { dir = 'toTarget', limit = 20, kinds = ['write'] } = {}) {
  const pool = cards;
  const picked = cards.slice(0, limit);
  const solo = kinds.filter((k) => k !== 'match' && EXERCISE[k]);
  const pairs = kinds.includes('match');
  if (!solo.length && !pairs) return [];
  const items = [];
  let queue = [];
  const flush = (min) => {
    if (queue.length < min) return;
    const round = buildMatch(queue, dir);
    if (!round) return;              // the words read alike — try again later
    items.push({ ...round, mode: 'custom' });
    const used = new Set(round.pairs.map((p) => p.id));
    queue = queue.filter((c) => !used.has(c.id));
  };

  picked.forEach((c, i) => {
    // every (solo.length + 1)-th word goes to the pair round, so the kinds
    // take turns evenly; with matching alone, every word does
    if (pairs && (!solo.length || i % (solo.length + 1) === solo.length)) {
      queue.push(c);
      flush(5);
    } else {
      items.push(buildItem(c, EXERCISE[solo[i % solo.length]].level, pool, { dir, mode: 'custom' }));
    }
  });
  flush(2);                 // a shorter last round is better than dropping it
  // whatever could not go into a round still gets asked, so the number of
  // words the learner chose is the number actually practised
  queue.forEach((c, i) => {
    if (!solo.length) return;        // matching only: there is nothing else to ask
    items.push(buildItem(c, EXERCISE[solo[i % solo.length]].level, pool, { dir, mode: 'custom' }));
  });
  return items;
}

/**
 * Lay out a whole session.
 * modes:
 *   flashcards — self-graded cards only
 *   learn      — adaptive: each card at the level it has reached
 *   write      — everything written (level 3)
 *   test       — written, no hints, one shot per card
 *   context    — level 4 only
 */
export function buildSession(cards, { mode = 'learn', dir = 'toTarget', limit = 40 } = {}) {
  const pool = cards;
  const picked = cards.slice(0, limit);
  const items = [];

  if (mode === 'flashcards') {
    for (const c of picked) items.push({ card: c, level: 1, type: 'flashcard', objective: false, dir, mode });
    return items;
  }
  if (mode === 'write' || mode === 'test') {
    for (const c of picked) items.push(buildItem(c, 3, pool, { dir, mode }));
    return mode === 'test' ? shuffle(items) : items;
  }
  if (mode === 'context') {
    for (const c of picked) items.push(buildItem(c, 4, pool, { dir, mode }));
    return items;
  }

  // learn: new cards get a look at the word first, then climb the levels.
  // A matching round every few cards, built ONLY from the words already met
  // in this session — matching against words that have not been shown yet is
  // not a memory exercise, it is a guessing game.
  const MATCH_EVERY = 8;
  const met = [];
  let sinceMatch = 0;
  for (const c of picked) {
    if (c.is_new) items.push({ card: c, level: 1, type: 'intro', objective: false, dir, mode });
    items.push(buildItem(c, nextLevel(c), pool, { dir, mode }));
    met.push(c);
    sinceMatch++;
    if (sinceMatch >= MATCH_EVERY && met.length >= 4) {
      const round = buildMatch(met.slice(-MATCH_EVERY), dir);
      if (round) items.push({ ...round, mode });   // null when the words read alike
      sinceMatch = 0;
    }
  }
  return items;
}
