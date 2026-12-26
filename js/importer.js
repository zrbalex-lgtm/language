// Bulk import of word lists: TXT with tabs, CSV, TSV, or text pasted straight
// into the box. Any language pair.

import { el, toast } from './util.js';

export const ARTICLE_SETS = {
  fr: ['le', 'la', 'les', 'un', 'une', 'des'],
  de: ['der', 'die', 'das', 'ein', 'eine'],
  es: ['el', 'la', 'los', 'las', 'un', 'una'],
  it: ['il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una'],
  en: []
};

const NOT_AN_ANSWER = new Set(['quelque chose', "quelqu'un", 'quelqu’un', 'qc', 'qn', 'etwas', 'jemanden', 'jemandem']);

export function detectSeparator(text) {
  const line = text.split(/\r?\n/).find((l) => l.trim()) || '';
  if (line.includes('\t')) return '\t';
  if ((line.match(/;/g) || []).length) return ';';
  if ((line.match(/,/g) || []).length) return ',';
  return '\t';
}

/** CSV-aware line splitter: quotes protect separators inside a field. */
function splitLine(line, sep) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function splitAlternatives(s) {
  if (!s.includes(' / ') || s.includes('(') || s.includes(')')) return [];
  const parts = s.split(' / ').map((p) => p.trim());
  if (parts.some((p) => p.length < 3 || NOT_AN_ANSWER.has(p.toLowerCase()))) return [];
  return parts;
}

function splitArticle(term, lang) {
  const list = ARTICLE_SETS[lang] || [];
  if (!list.length) return [null, term];
  if (/[?!.…]/.test(term) || term.includes(' / ') || term.includes(' : ')) return [null, term];
  const parts = term.split(' ');
  if (parts.length < 2) return [null, term];
  if (!list.includes(parts[0].toLowerCase())) return [null, term];
  if (parts[0][0] === parts[0][0].toUpperCase() && parts[0][0] !== parts[0][0].toLowerCase()) {
    return [null, term];                   // a capitalised first word starts a sentence
  }
  if (parts.length - 1 > 3) return [null, term];
  return [parts[0], parts.slice(1).join(' ')];
}

/**
 * @param text   raw pasted / uploaded content
 * @param opts   { sep, termColumn: 0|1, targetLang, splitArticles, splitAlts }
 * @returns { rows: [{term, translation, article, alt_answers, alt_translations, dup}], skipped }
 */
export function parseList(text, opts = {}) {
  const sep = opts.sep || detectSeparator(text);
  const termCol = opts.termColumn ?? 1;
  const lang = opts.targetLang || 'fr';
  const rows = [];
  const seen = new Set();
  let skipped = 0;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\uFEFF/g, '').trimEnd();
    if (!line.trim()) continue;
    const cells = splitLine(line, sep);
    if (cells.length < 2) { skipped++; continue; }
    const term = (cells[termCol] || '').trim();
    const translation = (cells[termCol === 0 ? 1 : 0] || '').trim();
    if (!term || !translation) { skipped++; continue; }

    let article = null, head = term;
    if (opts.splitArticles !== false) {
      [article, head] = splitArticle(term, lang);
      if (article && seen.has(head.toLowerCase())) { article = null; head = term; }
    }
    seen.add(head.toLowerCase());

    const row = { term: head, translation, article };
    if (opts.splitAlts !== false) {
      const a = splitAlternatives(term).filter((x) => x !== head);
      if (a.length) row.alt_answers = a;
      const t = splitAlternatives(translation).filter((x) => x !== translation);
      if (t.length) row.alt_translations = t;
    }
    // further columns, when the file has them: example, example translation
    if (cells.length > 2 && cells[2]) row.example = cells[2].trim();
    if (cells.length > 3 && cells[3]) row.example_translation = cells[3].trim();
    rows.push(row);
  }
  return { rows, skipped, sep };
}

/** Rows whose term repeats inside the file itself. */
export function markInternalDuplicates(rows) {
  const count = new Map();
  for (const r of rows) {
    const k = r.term.toLowerCase();
    count.set(k, (count.get(k) || 0) + 1);
  }
  let n = 0;
  for (const r of rows) {
    r.dupInFile = count.get(r.term.toLowerCase()) > 1;
    if (r.dupInFile) n++;
  }
  return n;
}

export function readFile(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Не удалось прочитать файл'));
    fr.readAsText(file, 'utf-8');
  });
}

/** Editable preview table. Returns a live array the caller reads on submit. */
export function previewTable(rows, { targetLabel = 'Слово', sourceLabel = 'Перевод' } = {}) {
  const table = el('table', { class: 'preview' });
  const head = el('tr', {},
    el('th', { text: '#' }), el('th', { text: 'Артикль' }),
    el('th', { text: targetLabel }), el('th', { text: sourceLabel }),
    el('th', { text: 'Ещё варианты' }), el('th', { text: '' }));
  table.append(el('thead', {}, head));
  const tbody = el('tbody');
  rows.forEach((r, i) => {
    const tr = el('tr', { class: r.dupInFile ? 'dup' : '' });
    const cell = (value, key, cls) => el('td', {},
      el('input', { class: 'cell ' + (cls || ''), value: value ?? '',
        oninput: (e) => { r[key] = e.target.value.trim() || null; } }));
    tr.append(
      el('td', { class: 'num', text: String(i + 1) }),
      cell(r.article, 'article', 'tiny'),
      cell(r.term, 'term'),
      cell(r.translation, 'translation'),
      el('td', {}, el('input', { class: 'cell small', value: (r.alt_answers || []).join(' | '),
        placeholder: 'через |',
        oninput: (e) => { r.alt_answers = e.target.value.split('|').map((s) => s.trim()).filter(Boolean); } })),
      el('td', {}, el('button', { class: 'icon-btn', title: 'Убрать строку',
        onclick: () => { r.removed = true; tr.classList.add('removed'); } }, '🗑'))
    );
    tbody.append(tr);
  });
  table.append(tbody);
  return table;
}
