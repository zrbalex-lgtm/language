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
    .replace(/[\u00A0\u202F\u2009\u200A]/g, ' ')         // exotic spaces -> space
    .replace(/\s*([?!;:»])/g, '$1')                      // French space before punctuation
    .replace(/([«])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/[.]+$/, '')                                // a trailing full stop is not knowledge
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

/** Marks up the learner's answer against the expected one, letter by letter. */
export function diffHtml(given, expected) {
  const a = normalize(given), b = normalize(expected);
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(['ok', a[i]]); i++; j++;
    } else if (j < b.length && (i >= a.length || (a[i + 1] === b[j]))) {
      out.push(['miss', b[j]]); j++;
      if (i < a.length && a[i + 1] === b[j - 1]) i++;
    } else if (i < a.length && (j >= b.length || a[i] === b[j + 1])) {
      out.push(['extra', a[i]]); i++;
    } else {
      if (i < a.length) out.push(['extra', a[i++]]);
      if (j < b.length) out.push(['miss', b[j++]]);
    }
  }
  return out.map(([k, ch]) =>
    k === 'ok' ? ch.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))
               : `<span class="d-${k}">${ch === ' ' ? '␣' : ch}</span>`).join('');
}
