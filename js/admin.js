// Admin: progress and history for each learner.
//
// Reached only by opening admin.html directly — the tile is hidden from the
// normal picker — and behind a PIN, which is set on first entry.
// Read-only apart from the daily goal.

import { api } from './api.js';
import { el, $, toast, store, fmtDuration, pluralRu, ERROR_LABEL } from './util.js';

const app = $('#app');

const S = {
  admin: null,          // the Admin learner row
  learners: [],         // the children
  who: null,            // the learner being looked at
  days: 30,
  overview: [],
  day: null             // the day drilled into
};

const DAY_STATUS = {
  completed: ['✅', 'Выполнено'],
  partial: ['🟡', 'Норматив не набран'],
  time_limit: ['⏱', 'Лимит времени'],
  not_completed: ['⬜', 'Не выполнено'],
  none: ['·', '—']
};

const MODE_LABEL = {
  learn: 'Учёба', review: 'Повторение', write: 'Письменно',
  test: 'Тест', mistakes: 'Ошибки', context: 'Контекст', daily: 'План дня'
};

const LEVEL_LABEL = { 1: 'Узнавание', 2: 'Вспоминание', 3: 'Письменно', 4: 'Контекст' };

const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('ru-RU',
  { day: 'numeric', month: 'short', weekday: 'short' });
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('ru-RU',
  { hour: '2-digit', minute: '2-digit' });
const mins = (sec) => `${Math.round((sec || 0) / 60)} мин`;

function screen(title, subtitle, ...children) {
  app.innerHTML = '';
  app.scrollTop = 0;
  app.append(el('div', { class: 'page-head' },
    el('div', {}, el('h1', { text: title }),
      subtitle ? el('div', { class: 'muted small', text: subtitle }) : null),
    S.admin ? el('div', { class: 'head-chips' },
      el('a', { class: 'chip', href: 'index.html', text: '← Тренажёр' })) : null));
  app.append(...children.filter(Boolean));
}

function card(...children) { return el('div', { class: 'panel' }, ...children.filter(Boolean)); }
function stat(value, label, cls = '') {
  return el('div', { class: 'stat ' + cls },
    el('div', { class: 'stat-v', text: String(value) }),
    el('div', { class: 'stat-l', text: label }));
}

async function guard(fn) {
  try { await fn(); }
  catch (e) { console.error(e); app.append(el('div', { class: 'error', text: 'Ошибка: ' + e.message })); }
}

// ----------------------------------------------------------------- the gate
async function renderGate() {
  const all = await api.adminLearners();
  // by slug, not "the first row with the flag": picking by flag once grabbed
  // a learner who was wrongly marked as admin and tried to rename them
  S.admin = all.find((l) => l.slug === 'admin') || all.find((l) => l.is_admin);
  S.learners = all.filter((l) => l.id !== S.admin?.id);

  if (!S.admin) {
    return screen('Статистика', null,
      card(el('p', { text: 'Аккаунт Admin не найден в базе.' })));
  }

  if (!S.admin.has_pin) return renderSetPin();

  const input = el('input', { class: 'answer-input', type: 'password', inputmode: 'numeric',
    maxlength: 6, placeholder: '····' });
  const go = async () => {
    try {
      const ok = await api.learnerCheck(S.admin.id, input.value.trim());
      if (!ok) {
        input.value = '';
        input.classList.add('shake');
        setTimeout(() => input.classList.remove('shake'), 400);
        return toast('Неверный PIN', 'bad');
      }
      store.set('adminOk', Date.now());
      renderLearners();
    } catch (e) { toast(e.message, 'bad'); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

  screen('Статистика', null,
    card(
      el('div', { class: 'centered', style: 'font-size:42px' }, '🛡'),
      el('div', { class: 'centered muted', text: 'Введите PIN администратора' }),
      input,
      el('button', { class: 'btn primary wide', onclick: go }, 'Войти')));
  setTimeout(() => input.focus(), 50);
}

function renderSetPin() {
  const a = el('input', { class: 'answer-input', type: 'password', inputmode: 'numeric',
    maxlength: 6, placeholder: 'новый PIN' });
  const b = el('input', { class: 'answer-input', type: 'password', inputmode: 'numeric',
    maxlength: 6, placeholder: 'ещё раз' });
  const save = async () => {
    const pin = a.value.trim();
    if (!/^\d{4,6}$/.test(pin)) return toast('PIN — от 4 до 6 цифр', 'bad');
    if (pin !== b.value.trim()) return toast('PIN не совпадает', 'bad');
    try {
      await api.learnerSave({ p_id: S.admin.id, p_pin: pin });   // name left alone
      toast('PIN установлен');
      store.set('adminOk', Date.now());
      renderLearners();
    } catch (e) { toast(e.message, 'bad'); }
  };
  screen('Статистика', null,
    card(
      el('div', { class: 'centered', style: 'font-size:42px' }, '🛡'),
      el('p', { class: 'muted small', text:
        'Эта страница открывается только по прямой ссылке и не видна в списке учеников. ' +
        'Задайте PIN — без него сюда сможет зайти кто угодно.' }),
      a, b,
      el('button', { class: 'btn primary wide', onclick: save }, 'Сохранить PIN')));
  setTimeout(() => a.focus(), 50);
}

// ------------------------------------------------------------ learner picker
function renderLearners() {
  const grid = el('div', { class: 'learner-grid' });
  for (const l of S.learners) {
    grid.append(el('button', { class: 'learner', onclick: () => openLearner(l) },
      el('div', { class: 'avatar', text: l.avatar || '🙂' }),
      el('div', { class: 'lname', text: l.name }),
      el('div', { class: 'muted small', text: l.course_title || 'курс не выбран' }),
      el('div', { class: 'muted small', text:
        l.last_active ? `был(а) ${fmtDay(String(l.last_active).slice(0, 10))}` : 'ещё не занимался' })));
  }
  screen('Статистика', 'Кого смотрим', grid);
}

async function openLearner(l) {
  S.who = l;
  S.day = null;
  await renderOverview();
}

// --------------------------------------------------------------- the history
async function renderOverview() {
  screen(S.who.name, 'Загружаю…');
  await guard(async () => {
    const rows = await api.adminOverview(S.who.id, S.days);
    S.overview = rows;
    const today = rows[0];
    const span = rows.filter((r) => r.answers > 0);
    const totals = span.reduce((t, r) => ({
      answers: t.answers + Number(r.answers),
      words: t.words + Number(r.words),
      newWords: t.newWords + Number(r.new_words),
      seconds: t.seconds + Number(r.seconds),
      // score counts a near miss as half an answer; older rows have no score
      score: t.score + Number(r.score ?? r.correct)
    }), { answers: 0, words: 0, newWords: 0, seconds: 0, score: 0 });

    const maxAnswers = Math.max(1, ...rows.map((r) => Number(r.answers)));
    const chart = el('div', { class: 'chart tall' });
    for (const r of rows.slice().reverse()) {
      const h = Math.round((Number(r.answers) / maxAnswers) * 100);
      chart.append(el('div', { class: 'chart-col', title:
        `${r.day}: ${r.answers} ответов, ${r.new_words} новых, ${mins(r.seconds)}`,
        onclick: () => openDay(r.day) },
        el('div', { class: 'chart-bar-wrap' },
          el('div', { class: 'chart-bar' + (r.status === 'completed' ? ' done' : ''),
            style: `height:${Math.max(h, Number(r.answers) ? 4 : 0)}%` })),
        el('div', { class: 'chart-x', text: String(new Date(r.day).getDate()) })));
    }

    const table = el('table', { class: 'hist' });
    table.append(el('thead', {}, el('tr', {},
      el('th', { text: 'День' }), el('th', { text: 'Слов' }), el('th', { text: 'Новых' }),
      el('th', { text: 'Ответов' }), el('th', { text: 'Точность' }),
      el('th', { text: 'Письм.' }), el('th', { text: 'Время' }),
      el('th', { text: 'Подходов' }), el('th', { text: 'Тест' }))));
    const tb = el('tbody');
    for (const r of rows) {
      const quiet = Number(r.answers) === 0;
      const st = DAY_STATUS[r.status] || DAY_STATUS.none;
      tb.append(el('tr', { class: quiet ? 'quiet' : '', onclick: () => !quiet && openDay(r.day) },
        el('td', { class: 'nowrap', text: fmtDay(r.day) }),
        el('td', { text: String(r.words) }),
        el('td', { class: Number(r.new_words) ? 'hi' : '', text: String(r.new_words) }),
        el('td', { text: String(r.answers) }),
        el('td', { class: accClass(r.accuracy, quiet), text: quiet ? '—' : r.accuracy + '%' }),
        el('td', { class: accClass(r.written_accuracy, quiet || !Number(r.written)),
          text: Number(r.written) ? r.written_accuracy + '%' : '—' }),
        el('td', { class: 'nowrap', text: Number(r.seconds) ? mins(r.seconds) : '—' }),
        el('td', { text: String(r.sessions) }),
        el('td', { class: 'nowrap', title: st[1],
          text: st[0] + (Number(r.attempts) ? ` ${r.best_written}%` : '') })));
    }
    table.append(tb);

    screen(S.who.name, `${S.who.course_title || 'курс не выбран'} · всего освоено ${S.who.mastered}`,
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: renderLearners }, '← Ученики'),
        el('button', { class: 'btn ghost', onclick: () => renderGoal() }, '🎯 Цель дня')),

      today ? card(
        el('h3', { text: 'Сегодня' }),
        el('div', { class: 'result-grid' },
          stat(today.words, 'слов пройдено'),
          stat(today.new_words, 'из них новых', 'hi'),
          stat(today.answers, 'ответов'),
          stat(mins(today.seconds), 'в программе'),
          stat(today.accuracy + '%', 'точность'),
          stat(today.sessions, 'подходов')),
        el('div', { class: 'muted small' },
          `Тест дня: ${(DAY_STATUS[today.status] || DAY_STATUS.none)[1]}` +
          (Number(today.attempts) ? `, попыток ${today.attempts}, лучшая ${today.best_written}%` : '')),
        Number(today.answers)
          ? el('button', { class: 'btn primary wide', onclick: () => openDay(today.day) },
              'Подробно за сегодня')
          : null) : null,

      card(
        el('h3', { text: `За ${S.days} ${pluralRu(S.days, 'день', 'дня', 'дней')}` }),
        el('div', { class: 'result-grid' },
          stat(span.length, pluralRu(span.length, 'активный день', 'активных дня', 'активных дней')),
          stat(totals.newWords, 'новых слов'),
          stat(totals.answers, 'ответов'),
          stat(fmtDuration(totals.seconds), 'всего времени'),
          stat(totals.answers ? Math.round(100 * totals.score / totals.answers) + '%' : '—', 'точность')),
        chart,
        el('div', { class: 'row-btns' },
          ...[7, 30, 90].map((d) => el('button',
            { class: 'chip' + (S.days === d ? ' on' : ''),
              onclick: () => { S.days = d; renderOverview(); } }, `${d} дн.`)))),

      card(el('h3', { text: 'По дням' }),
        el('div', { class: 'muted small', text: 'Нажми на день, чтобы увидеть подходы и все ответы.' }),
        el('div', { class: 'table-wrap' }, table)));
  });
}

function accClass(pct, quiet) {
  if (quiet) return 'muted';
  return Number(pct) >= 90 ? 'ok' : Number(pct) >= 70 ? '' : 'bad';
}

// ------------------------------------------------------------- one day
async function openDay(day) {
  S.day = day;
  screen(S.who.name, fmtDay(day), el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const [d, answers] = await Promise.all([
      api.adminDay(S.who.id, day),
      api.adminAnswers({ p_learner_id: S.who.id, p_day: day, p_limit: 500 })
    ]);
    const t = d.totals || {};
    const errs = Object.entries(d.errors || {}).sort((a, b) => b[1] - a[1]);

    const sessions = el('div', { class: 'sessions' });
    for (const s of d.sessions) {
      sessions.append(el('div', { class: 'sess' },
        el('div', { class: 'sess-mode', text: MODE_LABEL[s.mode] || s.mode }),
        el('div', { class: 'sess-time muted small',
          text: `${fmtTime(s.started_at)}–${s.ended_at ? fmtTime(s.ended_at) : '…'} · ${mins(s.seconds)}` }),
        el('div', { class: 'sess-nums small' },
          `${s.answers} отв. · ✓ ${s.correct}` + (s.minor ? ` · ≈ ${s.minor}` : '') + ` · ✗ ${s.wrong}`,
          Number(s.new_words) ? el('span', { class: 'pill', text: `${s.new_words} новых` }) : null),
        el('button', { class: 'mini', onclick: () => showAnswers(day, s.id) }, 'ответы')));
    }

    const newCards = el('div', { class: 'word-chips' });
    for (const c of d.new_cards) {
      newCards.append(el('span', { class: 'wchip' },
        el('b', { text: (c.article ? c.article + ' ' : '') + c.term }),
        el('span', { class: 'muted', text: ' — ' + c.translation })));
    }

    screen(S.who.name, fmtDay(day),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: renderOverview }, '← История'),
        el('button', { class: 'btn ghost', onclick: () => jumpDay(day, -1) }, '← день'),
        el('button', { class: 'btn ghost', onclick: () => jumpDay(day, 1) }, 'день →')),

      card(
        el('div', { class: 'result-grid' },
          stat(t.words || 0, 'слов пройдено'),
          stat(t.new_words || 0, 'из них новых', 'hi'),
          stat(t.answers || 0, 'ответов'),
          stat(mins(d.log?.seconds), 'в программе'),
          stat(t.answers ? Math.round(100 * (t.score ?? t.correct) / t.answers) + '%' : '—', 'точность'),
          stat(t.written ? Math.round(100 * (t.written_score ?? t.written_correct) / t.written) + '%' : '—', 'письменно')),
        t.first_answer ? el('div', { class: 'muted small',
          text: `Занимался с ${fmtTime(t.first_answer)} до ${fmtTime(t.last_answer)}` }) : null,
        d.log ? el('div', { class: 'muted small',
          text: `Тест дня: ${(DAY_STATUS[d.log.status] || DAY_STATUS.none)[1]}` +
                (d.log.attempts?.length
                  ? ` · попытки: ${d.log.attempts.map((a) => a.written_pct + '%').join(' → ')}` : '') }) : null),

      d.sessions.length ? card(el('h3', { text: `Подходы (${d.sessions.length})` }), sessions) : null,

      errs.length ? card(el('h3', { text: 'Ошибки по типам' }),
        el('div', { class: 'err-list' },
          ...errs.map(([k, n]) => el('div', { class: 'err-row' },
            el('span', { text: ERROR_LABEL[k] || k }), el('span', { class: 'pill', text: String(n) }))))) : null,

      d.new_cards.length ? card(
        el('h3', { text: `Новые слова (${d.new_cards.length})` }), newCards) : null,

      answersPanel(answers, day, null));
  });
}

function jumpDay(day, delta) {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + delta);
  const next = d.toISOString().slice(0, 10);
  if (next > new Date().toISOString().slice(0, 10)) return toast('Это ещё не наступило');
  openDay(next);
}

// --------------------------------------------------------- the answer log
function answersPanel(answers, day, sessionId) {
  const state = { onlyWrong: false, mode: null, level: null };
  const list = el('div', { class: 'answers-log' });

  const paint = () => {
    const rows = answers.filter((a) =>
      (!state.onlyWrong || a.result !== 'correct') &&
      (!state.mode || a.mode === state.mode) &&
      (!state.level || Number(a.level) === state.level));
    list.innerHTML = '';
    if (!rows.length) {
      list.append(el('div', { class: 'muted centered', text: 'Ничего не подходит под фильтр' }));
      return;
    }
    for (const a of rows) {
      const mark = a.result === 'correct' ? '✓' : a.result === 'minor' ? '≈' : '✗';
      list.append(el('div', { class: 'alog ' + a.result },
        el('div', { class: 'alog-mark', text: mark }),
        el('div', { class: 'alog-body' },
          el('div', { class: 'alog-word' },
            el('b', { text: (a.article ? a.article + ' ' : '') + a.term }),
            el('span', { class: 'muted', text: ' — ' + a.translation })),
          a.answer !== null && a.answer !== ''
            ? el('div', { class: 'alog-answer small' },
                'ответ: ', el('code', { text: a.answer }),
                a.result !== 'correct' && a.expected
                  ? el('span', { class: 'muted' }, ' · ждали: ', el('code', { text: a.expected }))
                  : null)
            : el('div', { class: 'muted small', text: a.objective ? 'без ответа' : 'самооценка' }),
          el('div', { class: 'alog-meta muted small' },
            `${fmtTime(a.at)} · ${LEVEL_LABEL[a.level] || a.level} · ${MODE_LABEL[a.mode] || a.mode}`,
            a.error_type ? ` · ${ERROR_LABEL[a.error_type] || a.error_type}` : '',
            a.objective ? '' : ' · самооценка'))));
    }
  };

  const chip = (label, active, onclick) =>
    el('button', { class: 'chip' + (active ? ' on' : ''), onclick: (e) => { onclick(); repaintChips(); paint(); } }, label);

  const chips = el('div', { class: 'row-btns wrap' });
  const repaintChips = () => {
    chips.innerHTML = '';
    chips.append(
      chip('Все', !state.onlyWrong, () => { state.onlyWrong = false; }),
      chip('Только ошибки', state.onlyWrong, () => { state.onlyWrong = true; }),
      ...[...new Set(answers.map((a) => a.mode))].map((m) =>
        chip(MODE_LABEL[m] || m, state.mode === m, () => { state.mode = state.mode === m ? null : m; })),
      // prefixed, because a level and a mode can carry the same word
      ...[...new Set(answers.map((a) => Number(a.level)))].sort().map((lv) =>
        chip(`ур. ${LEVEL_LABEL[lv] || lv}`, state.level === lv,
          () => { state.level = state.level === lv ? null : lv; })));
  };
  repaintChips();
  paint();

  return card(
    el('h3', { text: `Все ответы (${answers.length})` }),
    sessionId ? el('div', { class: 'muted small', text: 'Показан один подход.' }) : null,
    chips, list);
}

async function showAnswers(day, sessionId) {
  screen(S.who.name, fmtDay(day), el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const answers = await api.adminAnswers({
      p_learner_id: S.who.id, p_day: day, p_session: sessionId, p_limit: 500 });
    screen(S.who.name, fmtDay(day),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: () => openDay(day) }, '← Весь день')),
      answersPanel(answers, day, sessionId));
  });
}

// ------------------------------------------------------------- goal editing
async function renderGoal() {
  screen(S.who.name, 'Цель дня', el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const [{ goal, set_ids }, tree] = await Promise.all([
      api.goal(S.who.id), api.tree(S.who.id)]);
    const chosen = new Set(set_ids || []);
    const num = (key, label, min, max, suffix = '') =>
      el('label', { class: 'field' }, el('span', { text: label }),
        el('input', { class: 'num', type: 'number', min, max, value: goal[key] ?? 0,
          oninput: (e) => { goal[key] = Number(e.target.value); } }),
        suffix ? el('span', { class: 'muted small', text: suffix }) : null);

    const sets = el('div', { class: 'sets-pick' });
    for (const r of tree) {
      sets.append(el('label', { class: 'pick' },
        el('input', { type: 'checkbox', checked: chosen.has(r.set_id),
          onchange: (e) => { e.target.checked ? chosen.add(r.set_id) : chosen.delete(r.set_id); } }),
        el('span', {}, `${r.course_title} · ${r.chapter_title} · ${r.set_title}`),
        el('span', { class: 'muted small', text: ` ${r.total}` })));
    }

    screen(S.who.name, 'Цель дня',
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: renderOverview }, '← История')),
      card(
        num('new_per_day', 'Новых карточек в день', 0, 200),
        num('min_reviews', 'Минимум повторений', 0, 300),
        num('target_accuracy', 'Целевая точность письма', 50, 100, '%'),
        num('max_minutes', 'Максимум времени', 5, 180, 'мин'),
        el('label', { class: 'field' }, el('span', { text: 'Контекстные упражнения' }),
          el('input', { type: 'checkbox', checked: goal.require_context,
            onchange: (e) => { goal.require_context = e.target.checked; } })),
        num('context_count', 'Контекстных упражнений', 0, 20),
        num('context_min_correct', 'Из них верно минимум', 0, 20),
        el('label', { class: 'field' }, el('span', { text: 'Дата экзамена' }),
          el('input', { class: 'num', type: 'date', value: goal.exam_date || '',
            oninput: (e) => { goal.exam_date = e.target.value || null; } }))),
      card(el('h3', { text: 'Наборы к экзамену' }),
        el('div', { class: 'muted small', text: 'Пусто — работает весь активный курс ученика.' }),
        sets),
      el('button', { class: 'btn primary wide', onclick: async () => {
        try {
          await api.goalSave(S.who.id, goal, [...chosen]);
          toast('Сохранено');
          renderOverview();
        } catch (e) { toast(e.message, 'bad'); }
      } }, 'Сохранить'));
  });
}

// ---------------------------------------------------------------------- boot
guard(renderGate);
