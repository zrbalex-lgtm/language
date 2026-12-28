// Grading of written answers.
//
// Two modes, as in the spec:
//   learn — a near miss is reported as `minor`: the learner is told exactly
//           what was wrong and is asked to write it again. It is never a
//           fully correct answer.
//   exam  — strict. Article, spelling, accents, prepositions and completeness
//           all have to be right. Only differences that say nothing about
//           knowing the language are forgiven: stray spaces, the flavour of
//           apostrophe or dash, Unicode composition, and capitalisation where
//           it carries no grammar.
//
// A result of `minor` is worth half a point (see SCORE in util.js). In an exam
// the only way to earn one is a misplaced or missing apostrophe.

const ARTICLES = {
  fr: ['le', 'la', 'les', "l'", 'un', 'une', 'des', 'du', 'de la', "de l'"],
  de: ['der', 'die', 'das', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines'],
  es: ['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas'],
  it: ['il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una'],
  en: ['a', 'an', 'the']
};

// Leading prepositions worth noticing when they go missing.
const PREPOSITIONS = {
  fr: ['à', 'au', 'aux', 'de', 'du', 'des', 'en', 'chez', 'dans', 'pour', 'avec', 'sur', 'sous', 'par'],
  de: ['an', 'auf', 'aus', 'bei', 'für', 'gegen', 'in', 'mit', 'nach', 'über', 'um', 'von', 'vor', 'zu'],
  es: ['a', 'de', 'en', 'con', 'por', 'para'],
  it: ['a', 'di', 'da', 'in', 'con', 'su', 'per'],
  en: ['at', 'in', 'on', 'to', 'for', 'with', 'about']
};

/** Differences that never mean the learner got the word wrong. */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'")   // all apostrophes -> '
    .replace(/[\u2010-\u2015\u2212]/g, '-')              // all dashes -> -
    .replace(/[\u00A0\u202F\u2009\u200A\u2007\u2008\u205F\u3000]/g, ' ')  // exotic spaces
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')          // zero-width junk
    // The gap in "ne … pas" is a marker, not text: typing three dots is the
    // same answer. Both spellings collapse to one internal marker.
    .replace(/\u2026/g, '...')
    .replace(/\.{2,}/g, '...')
    .replace(/\s*\.\.\.\s*/g, ' \u2026 ')
    .replace(/\s*([?!;:»])/g, '$1')                      // French space before punctuation
    .replace(/([«])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*\u2026$/, '')                           // a trailing gap marker is decoration
    .replace(/[.]+$/, '')                                // and so is a trailing full stop
    .trim();
}

export function stripAccents(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

/** German capitalises its nouns, so there the first letter carries grammar. */
function caseKey(s, lang) {
  return lang === 'de' ? s : s.toLowerCase();
}

function splitArticle(s, lang) {
  const list = ARTICLES[lang] || [];
  const low = s.toLowerCase();
  for (const a of list.slice().sort((x, y) => y.length - x.length)) {
    if (a.endsWith("'") && low.startsWith(a)) return { article: s.slice(0, a.length), rest: s.slice(a.length).trim() };
    if (low.startsWith(a + ' ')) return { article: s.slice(0, a.length), rest: s.slice(a.length + 1).trim() };
  }
  return { article: null, rest: s };
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function firstWord(s) { return s.split(' ')[0] || ''; }

/**
 * @param {string} given    what the learner typed
 * @param {string[]} expected  accepted answers, best one first
 * @param {object} opts     { lang, mode: 'learn'|'exam' }
 * @returns {{result:'correct'|'minor'|'wrong', errorType:string|null,
 *            expected:string, hint:string|null}}
 */
export function checkAnswer(given, expected, opts = {}) {
  const lang = opts.lang || 'fr';
  const strict = opts.mode === 'exam';
  const best = expected[0] ?? '';
  const g = normalize(given);
  const variants = expected.filter(Boolean).map(normalize);

  if (!g) return { result: 'wrong', errorType: 'unknown', expected: best, hint: null };

  // 1. exact (modulo the technical differences normalize() already removed)
  for (const v of variants) {
    if (caseKey(g, lang) === caseKey(v, lang)) {
      return { result: 'correct', errorType: null, expected: best, hint: null };
    }
  }
  // case-only difference where case carries no grammar
  for (const v of variants) {
    if (g.toLowerCase() === v.toLowerCase()) {
      return lang === 'de'
        ? { result: strict ? 'wrong' : 'minor', errorType: 'spelling', expected: best,
            hint: 'В немецком существительные пишутся с большой буквы.' }
        : { result: 'correct', errorType: null, expected: best, hint: null };
    }
  }

  // 1b. the letters are right and only the apostrophe is off — missing
  //     ("lecole"), written as a space ("l ecole"), or in the wrong place.
  //     Worth half a point even in an exam: the word itself is known.
  //     Checked before the branches below so it is not reported as a typo.
  const apoKey = (s) => s.replace(/'/g, '').replace(/\s+/g, '');
  for (const v of variants) {
    if (!v.includes("'") && !g.includes("'")) continue;   // no apostrophe in play
    if (apoKey(caseKey(g, lang)) === apoKey(caseKey(v, lang))) {
      return { result: 'minor', errorType: 'apostrophe', expected: best,
               hint: `Дело только в апострофе: правильно «${v}».` };
    }
  }

  // 2. same word, wrong article (accents are judged separately, below)
  for (const v of variants) {
    const a = splitArticle(g, lang), b = splitArticle(v, lang);
    const same = a.rest && b.rest &&
      stripAccents(a.rest).toLowerCase() === stripAccents(b.rest).toLowerCase();
    if (same) {
      if (!a.article && b.article) {
        return { result: strict ? 'wrong' : 'minor', errorType: 'article', expected: best,
                 hint: `Не хватает артикля: «${b.article}».` };
      }
      if (a.article && b.article && a.article.toLowerCase() !== b.article.toLowerCase()) {
        return { result: strict ? 'wrong' : 'minor', errorType: 'article', expected: best,
                 hint: `Артикль другой: нужно «${b.article}», а не «${a.article}».` };
      }
      if (a.article && !b.article) {
        return { result: strict ? 'wrong' : 'minor', errorType: 'article', expected: best,
                 hint: 'Здесь артикль не нужен.' };
      }
    }
  }

  // 3. right letters, wrong accents
  for (const v of variants) {
    if (stripAccents(g).toLowerCase() === stripAccents(v).toLowerCase()) {
      return { result: strict ? 'wrong' : 'minor', errorType: 'accent', expected: best,
               hint: `Буквы верные, но потерялись диакритические знаки: «${v}».` };
    }
  }

  // 4. exactly one small word (preposition or article) dropped or added anywhere
  const small = new Set([...(PREPOSITIONS[lang] || []), ...(ARTICLES[lang] || [])]);
  for (const v of variants) {
    const gt = stripAccents(g).toLowerCase().split(' ');
    const vt = stripAccents(v).toLowerCase().split(' ');
    if (Math.abs(gt.length - vt.length) === 1) {
      const [longer, shorter] = vt.length > gt.length ? [vt, gt] : [gt, vt];
      for (let k = 0; k < longer.length; k++) {
        const without = longer.slice(0, k).concat(longer.slice(k + 1));
        if (without.join(' ') === shorter.join(' ') && small.has(longer[k])) {
          const dropped = vt.length > gt.length;
          const word = normalize(v).split(' ')[k] || longer[k];
          return { result: strict ? 'wrong' : 'minor',
                   errorType: (ARTICLES[lang] || []).includes(longer[k]) ? 'article' : 'preposition',
                   expected: best,
                   hint: dropped ? `Пропущено «${word}».` : `Лишнее слово «${longer[k]}».` };
        }
      }
    }
  }

  // 5. missing or wrong leading preposition
  const preps = PREPOSITIONS[lang] || [];
  for (const v of variants) {
    const pv = firstWord(v).toLowerCase(), pg = firstWord(g).toLowerCase();
    if (preps.includes(pv) && pv !== pg) {
      const tailV = v.slice(firstWord(v).length).trim().toLowerCase();
      const tailG = preps.includes(pg) ? g.slice(firstWord(g).length).trim().toLowerCase() : g.toLowerCase();
      if (tailV && tailV === tailG) {
        return { result: strict ? 'wrong' : 'minor', errorType: 'preposition', expected: best,
                 hint: `Нужен предлог «${firstWord(v)}».` };
      }
    }
  }

  // 6. same stem, different ending — typically a conjugation slip
  for (const v of variants) {
    const gw = stripAccents(g).toLowerCase(), vw = stripAccents(v).toLowerCase();
    if (gw.length >= 4 && vw.length >= 4) {
      let common = 0;
      while (common < gw.length && common < vw.length && gw[common] === vw[common]) common++;
      if (common >= Math.min(gw.length, vw.length) - 3 && common >= Math.ceil(vw.length * 0.6)
          && gw !== vw && levenshtein(gw, vw) <= 3) {
        const conj = /\b(je|tu|il|elle|on|nous|vous|ils|elles|ich|du|er|sie|es|wir|ihr)\b/.test(v.toLowerCase());
        return { result: strict ? 'wrong' : 'minor',
                 errorType: conj ? 'conjugation' : 'spelling', expected: best,
                 hint: conj ? `Окончание не то: правильно «${v}».` : `Почти: правильно «${v}».` };
      }
    }
  }

  // 7. one or two typos
  for (const v of variants) {
    const d = levenshtein(stripAccents(g).toLowerCase(), stripAccents(v).toLowerCase());
    const budget = v.length > 12 ? 2 : 1;
    if (d <= budget) {
      return { result: strict ? 'wrong' : 'minor', errorType: 'spelling', expected: best,
               hint: `Опечатка: правильно «${v}».` };
    }
  }

  // 8. only part of a longer answer
  for (const v of variants) {
    if (v.split(' ').length > 1 && v.toLowerCase().includes(g.toLowerCase()) && g.length >= 3) {
      return { result: 'wrong', errorType: 'usage', expected: best,
               hint: 'Ответ неполный.' };
    }
  }

  return { result: 'wrong', errorType: 'unknown', expected: best, hint: null };
}

/** Letters to put on the on-screen keyboard. Fixed per language, so it never
 *  gives away which accent the current answer needs. */
export const SPECIAL_CHARS = {
  fr: ['é', 'è', 'ê', 'ë', 'à', 'â', 'î', 'ï', 'ô', 'ù', 'û', 'ü', 'ç', 'œ', 'æ', '’'],
  de: ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'],
  es: ['á', 'é', 'í', 'ó', 'ú', 'ñ', 'ü', '¿', '¡'],
  it: ['à', 'è', 'é', 'ì', 'ò', 'ù'],
  pt: ['á', 'â', 'ã', 'à', 'é', 'ê', 'í', 'ó', 'ô', 'õ', 'ú', 'ç'],
  ru: ['ё'],
  en: []
};

/**
 * Character-level correction: what to add (miss) and what to drop (extra) to
 * turn the learner's answer into the expected one.
 *
 * Built on a proper longest-common-subsequence table. A greedy one-character
 * lookahead loses alignment as soon as the two strings drift apart and starts
 * interleaving letters from both ("un boulangerie" vs "une boulangerie" came
 * out as "un_beo_ubloaunlgaenrgeerie"). Answers are short, so the O(n·m) table
 * costs nothing.
 */
export function diffOps(given, expected) {
  const a = normalize(given), b = normalize(expected);
  const n = a.length, m = b.length;
  if (n === 0) return m ? [['miss', b]] : [];
  if (m === 0) return [['extra', a]];

  // lcs[i][j] = length of the longest common subsequence of a[i..] and b[j..]
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j]
        ? lcs[i + 1][j + 1] + 1
        : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const ops = [];
  const push = (kind, ch) => {
    const last = ops[ops.length - 1];
    if (last && last[0] === kind) last[1] += ch;   // merge runs
    else ops.push([kind, ch]);
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push('ok', a[i]); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { push('extra', a[i]); i++; }
    else { push('miss', b[j]); j++; }
  }
  while (i < n) push('extra', a[i++]);
  while (j < m) push('miss', b[j++]);
  return ops;
}

export function diffHtml(given, expected) {
  return diffOps(given, expected).map(([kind, text]) => {
    const safe = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    if (kind === 'ok') return safe;
    return `<span class="d-${kind}">${safe.replace(/ /g, '␣')}</span>`;
  }).join('');
}
