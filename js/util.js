// Small DOM and data helpers shared by every screen.

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function shuffle(a) {
  const out = a.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function sample(arr, n) {
  return shuffle(arr).slice(0, n);
}

export function pluralRu(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function fmtDuration(sec) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} мин`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
}

export function fmtDate(d) {
  return new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

// The whole term as the learner should write it, article included.
export function fullTerm(card) {
  return card.article ? `${card.article} ${card.term}` : card.term;
}

export const STATUS_LABEL = {
  new: 'Новое',
  learning: 'Учится',
  learned: 'Выучено',
  consolidating: 'Закрепляется',
  mastered: 'Освоено',
  needs_review: 'На повторение',
  problematic: 'Проблемное'
};

export const ERROR_LABEL = {
  unknown: 'Не знает слово',
  article: 'Артикль',
  gender: 'Род',
  spelling: 'Правописание',
  accent: 'Акценты',
  apostrophe: 'Апостроф',
  preposition: 'Предлог',
  conjugation: 'Спряжение',
  usage: 'Употребление в предложении'
};

/** What an answer is worth. A near miss earns half a point: it is not a clean
 *  answer, but it is not the same as not knowing the word either. */
export const SCORE = { correct: 1, minor: 0.5, wrong: 0, skip: 0 };
export const scoreOf = (result) => SCORE[result] ?? 0;

/** 27.5 -> "27,5", 27 -> "27" */
export const fmtPoints = (n) => (Number.isInteger(n)
  ? String(n)
  : (Math.round(n * 10) / 10).toFixed(1).replace('.', ','));

export function toast(msg, kind = 'info') {
  let box = $('#toasts');
  if (!box) {
    box = el('div', { id: 'toasts' });
    document.body.append(box);
  }
  const t = el('div', { class: `toast ${kind}`, text: msg });
  box.append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3100);
}

export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem('lang2.' + key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('lang2.' + key, JSON.stringify(value)); } catch { /* private mode */ }
  },
  del(key) {
    try { localStorage.removeItem('lang2.' + key); } catch { /* ignore */ }
  }
};
