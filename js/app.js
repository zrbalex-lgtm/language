// Screens, navigation and the daily plan.

import { api } from './api.js';
import { el, $, toast, store, shuffle, sample, fullTerm, fmtDuration, fmtDate,
         pluralRu, STATUS_LABEL, ERROR_LABEL } from './util.js';
import { Session } from './study.js';
import { buildItem, buildSession, buildMatch, buildCustom, EXERCISE } from './exercises.js';
import { parseList, detectSeparator, markInternalDuplicates, readFile, previewTable } from './importer.js';
import { initAI, aiReady, aiState, makeExample, listModels } from './ai.js';

const app = $('#app');
const nav = $('#nav');

const S = {
  learner: null,
  learners: [],
  course: null,           // the course the learner is working in right now
  courses: [],
  tree: [],
  plan: null,
  session: null,
  selectedSets: new Set(store.get('selectedSets', [])),
  dir: store.get('dir', 'toTarget')
};

// ------------------------------------------------------------ lesson scope
// The scope the learner works in is stored server-side as a list of sets
// (language.goal_sets), and every query — plan, deck, test, statistics —
// already respects it. A lesson is simply all the sets of one chapter, so
// picking lessons here needs no new storage.

/** The lessons of a course, with their sets, in the book's order. */
function lessonsOf(tree, courseId) {
  const byChapter = new Map();
  for (const r of tree) {
    if (courseId != null && String(r.course_id) !== String(courseId)) continue;
    const key = String(r.chapter_id);
    if (!byChapter.has(key)) {
      byChapter.set(key, { id: r.chapter_id, title: r.chapter_title,
                           pos: Number(r.chapter_pos), sets: [], total: 0 });
    }
    const ch = byChapter.get(key);
    ch.sets.push(r);
    ch.total += Number(r.total);
  }
  return [...byChapter.values()].sort((a, b) => a.pos - b.pos);
}

/** 'all' — every set of the lesson is in scope, 'some' — only a part, 'none'. */
function lessonState(lesson, chosen) {
  const n = lesson.sets.filter((s) => chosen.has(String(s.set_id))).length;
  return n === 0 ? 'none' : n === lesson.sets.length ? 'all' : 'some';
}

async function saveScope(setIds) {
  const { goal } = await api.goal(S.learner.id);
  await api.goalSave(S.learner.id, goal, setIds);
}

/** The sets the learner has actually pinned, straight from the tree. The plan's
 *  scope_set_ids is no good here: with no filter it lists the whole course. */
function chosenSets(tree) {
  return new Set(tree.filter((r) => r.in_goal).map((r) => String(r.set_id)));
}

/** Quick lesson chips. Tapping one narrows the whole programme to it. */
function lessonChips(tree, onDone) {
  const lessons = lessonsOf(tree, S.course?.id);
  if (lessons.length < 2) return null;          // nothing to choose between
  const chosen = chosenSets(tree);

  const apply = async (ids) => {
    await guard(async () => {
      await saveScope(ids);
      toast(ids.length ? 'Урок выбран' : 'Работаем по всему курсу');
      onDone();
    });
  };

  const box = el('div', { class: 'lesson-chips' },
    el('button', {
      class: 'chip' + (chosen.size ? '' : ' on'),
      onclick: () => apply([])
    }, 'Все уроки'));

  for (const ls of lessons) {
    const st = lessonState(ls, chosen);
    box.append(el('button', {
      class: 'chip' + (st === 'all' ? ' on' : st === 'some' ? ' part' : ''),
      title: st === 'some' ? 'Выбрана только часть наборов урока' : '',
      onclick: () => {
        const ids = new Set(chosen);
        const own = ls.sets.map((s) => String(s.set_id));
        // a lesson that is already fully in scope is switched off, anything
        // else (nothing or a part of it) is switched fully on
        if (st === 'all') own.forEach((id) => ids.delete(id));
        else own.forEach((id) => ids.add(id));
        apply([...ids]);
      }
    }, `${ls.title}${st === 'some' ? ' ·' : ''}`));
  }
  return box;
}

/** "Leçon 3" or "Leçon 1 + Leçon 3", for the line under the daily goal. */
function scopeLabel(tree) {
  const chosen = chosenSets(tree);
  if (!chosen.size) return null;
  const lessons = lessonsOf(tree, S.course?.id);
  const full = lessons.filter((ls) => lessonState(ls, chosen) === 'all');
  const partial = lessons.filter((ls) => lessonState(ls, chosen) === 'some');
  if (!partial.length && full.length) return full.map((l) => l.title).join(' + ');
  const parts = full.map((l) => l.title);
  for (const ls of partial) {
    const n = ls.sets.filter((s) => chosen.has(String(s.set_id))).length;
    parts.push(`${ls.title} (${n} из ${ls.sets.length})`);
  }
  return parts.join(' + ')
    || `${chosen.size} ${pluralRu(chosen.size, 'набор', 'набора', 'наборов')}`;
}

// ---------------------------------------------------------------- utilities
function screen(title, ...children) {
  app.innerHTML = '';
  app.scrollTop = 0;
  if (title) {
    app.append(el('div', { class: 'page-head' },
      el('h1', { text: title }),
      el('div', { class: 'head-chips' },
        S.course ? el('button', { class: 'chip', title: 'Сменить курс',
          onclick: () => renderCourses() }, S.course.title) : null,
        S.learner ? el('button', { class: 'chip', onclick: () => renderLogin() },
          `${S.learner.avatar || '🙂'} ${S.learner.name}`) : null)));
  }
  app.append(...children.filter(Boolean));
  return app;
}

function setNav(active) {
  // null hides the bar entirely: during a session the only way out is the ✕
  if (!S.learner || !active) { nav.classList.add('hidden'); return; }
  nav.classList.remove('hidden');
  nav.innerHTML = '';
  const items = [
    ['today', '📅', 'Сегодня', renderHome],
    ['library', '📚', 'Словари', renderLibrary],
    ['stats', '📊', 'Прогресс', renderStats],
    ['more', '⚙️', 'Ещё', renderMore]
  ];
  for (const [key, icon, label, fn] of items) {
    nav.append(el('button', { class: 'nav-btn' + (key === active ? ' on' : ''), onclick: fn },
      el('span', { class: 'nav-i', text: icon }), el('span', { class: 'nav-l', text: label })));
  }
}

function card(...children) { return el('div', { class: 'panel' }, ...children.filter(Boolean)); }

function bar(value, max, cls = '') {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return el('div', { class: 'meter ' + cls }, el('i', { style: `width:${pct}%` }));
}

async function guard(fn) {
  try { await fn(); }
  catch (e) {
    console.error(e);
    app.append(el('div', { class: 'error', text: 'Ошибка: ' + e.message }));
  }
}

// -------------------------------------------------------------------- login
async function renderLogin() {
  setNav(null);
  S.learner = null;
  const learners = (await api.learners()).filter((l) => !l.is_admin);  // Admin lives at admin.html
  S.learners = learners;
  const grid = el('div', { class: 'learner-grid' });
  for (const l of learners) {
    grid.append(el('button', { class: 'learner', onclick: () => pickLearner(l) },
      el('div', { class: 'avatar', text: l.avatar || '🙂' }),
      el('div', { class: 'lname', text: l.name }),
      l.has_pin ? el('div', { class: 'muted small', text: '🔒' }) : null));
  }
  grid.append(el('button', { class: 'learner add', onclick: () => addLearner() },
    el('div', { class: 'avatar', text: '＋' }),
    el('div', { class: 'lname', text: 'Добавить' })));

  screen(null,
    el('div', { class: 'hero' },
      el('h1', { text: 'Слова' }),
      el('p', { class: 'muted', text: 'Кто занимается?' })),
    grid,
    el('div', { class: 'centered muted small' },
      el('a', { href: 'classic.html', text: 'Старые карточки' })));
}

async function pickLearner(l) {
  if (l.has_pin) return askPin(l);
  await enterAs(l);
}

async function enterAs(l) {
  S.learner = l;
  store.set('learnerId', l.id);
  await initAI(l.id);          // AI calls are counted per learner
  S.courses = await api.courses();
  S.course = S.courses.find((c) => c.id === l.course_id) || null;
  // nothing chosen yet: ask which language this learner is working on
  if (!S.course) return renderCourses({ first: true });
  renderHome();
}

/** Course picker. Everything outside the library runs inside one course. */
async function renderCourses({ first = false } = {}) {
  setNav(null);
  if (!S.courses.length) S.courses = await api.courses();
  const grid = el('div', { class: 'course-grid' });
  for (const c of S.courses) {
    grid.append(el('button', { class: 'course-tile' + (S.course?.id === c.id ? ' on' : ''),
      onclick: () => chooseCourse(c) },
      el('div', { class: 'ct-title', text: c.title }),
      el('div', { class: 'ct-pair muted' }, `${c.source_label || c.source_lang} → ${c.target_label || c.target_lang}`),
      el('div', { class: 'ct-count muted small' },
        `${c.cards} ${pluralRu(Number(c.cards), 'слово', 'слова', 'слов')} · ${c.sets} ${pluralRu(Number(c.sets), 'набор', 'набора', 'наборов')}`)));
  }
  screen(null,
    el('div', { class: 'hero' },
      el('h1', { text: first ? 'Какой язык учим?' : 'Курс' }),
      el('p', { class: 'muted', text: first
        ? `${S.learner.name}, выбери курс — план дня и статистика будут только по нему.`
        : 'План дня, тест и статистика считаются внутри выбранного курса.' })),
    grid,
    el('div', { class: 'centered muted small',
      text: 'Новый курс появляется сам при импорте словаря с другой парой языков.' }),
    first ? null : el('button', { class: 'btn ghost wide', onclick: renderHome }, 'Назад'));
}

async function chooseCourse(c) {
  try {
    await api.learnerCourse(S.learner.id, c.id);
    S.learner.course_id = c.id;
    S.course = c;
    // a course switch invalidates a set selection made in the other course
    S.selectedSets.clear(); saveSel();
    toast(`Курс: ${c.title}`);
    renderHome();
  } catch (e) { toast(e.message, 'bad'); }
}

function askPin(l) {
  const input = el('input', { class: 'answer-input', type: 'password', inputmode: 'numeric',
    maxlength: 6, placeholder: '····' });
  const go = async () => {
    try {
      const ok = await api.learnerCheck(l.id, input.value.trim());
      if (!ok) { input.value = ''; input.classList.add('shake');
        setTimeout(() => input.classList.remove('shake'), 400); toast('Неверный PIN', 'bad'); return; }
      await enterAs(l);
    } catch (e) { toast(e.message, 'bad'); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  screen(null,
    el('div', { class: 'hero' },
      el('div', { class: 'avatar', text: l.avatar || '🙂' }),
      el('h1', { text: l.name }),
      el('p', { class: 'muted', text: 'Введи PIN' })),
    card(input,
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: renderLogin }, 'Назад'),
        el('button', { class: 'btn primary', onclick: go }, 'Войти'))));
  setTimeout(() => input.focus(), 50);
}

const AVATARS = ['🙂', '🦊', '🐱', '🐼', '🐸', '🦉', '🐙', '🦖', '🚀', '🎸', '⚽️', '🧑', '👧', '👦'];

function addLearner() {
  let avatar = '🙂';
  const name = el('input', { class: 'cell', placeholder: 'Имя', maxlength: 40 });
  const pin = el('input', { class: 'cell', inputmode: 'numeric', maxlength: 6,
    placeholder: 'PIN из 4–6 цифр (необязательно)' });
  const picker = el('div', { class: 'avatar-pick' });
  const paint = () => {
    picker.innerHTML = '';
    for (const a of AVATARS) {
      picker.append(el('button', { class: 'av' + (a === avatar ? ' on' : ''),
        onclick: () => { avatar = a; paint(); } }, a));
    }
  };
  paint();
  const save = async () => {
    if (!name.value.trim()) { name.focus(); return; }
    if (pin.value.trim() && !/^\d{4,6}$/.test(pin.value.trim())) {
      toast('PIN — от 4 до 6 цифр', 'bad'); return;
    }
    try {
      await api.learnerSave({ p_name: name.value.trim(), p_avatar: avatar,
        p_pin: pin.value.trim() || null });
      toast('Ученик добавлен');
      renderLogin();
    } catch (e) { toast(e.message, 'bad'); }
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  screen(null,
    el('div', { class: 'hero' }, el('h1', { text: 'Новый ученик' })),
    card(
      field('Имя', name),
      el('div', {}, el('span', { class: 'muted small', text: 'Аватарка' }), picker),
      field('PIN', pin),
      el('div', { class: 'muted small', text: 'PIN не обязателен — он только чтобы не заходить друг под друга.' }),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: renderLogin }, 'Отмена'),
        el('button', { class: 'btn primary', onclick: save }, 'Создать'))));
  setTimeout(() => name.focus(), 50);
}

// --------------------------------------------------------------------- home
async function renderHome() {
  setNav('today');
  screen('Сегодня', el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const [plan, tree] = await Promise.all([
      api.dailyPlan(S.learner.id), api.tree(S.learner.id)
    ]);
    S.plan = plan;
    S.tree = tree;
    const g = plan.goal, d = plan.done, a = plan.available;
    const minutes = Math.floor(d.seconds / 60);
    const statusLabel = {
      completed: ['✅ Задание дня выполнено', 'ok'],
      partial: ['🟡 Занимались, но норматив не набран', 'mid'],
      time_limit: ['⏱ Лимит времени исчерпан', 'mid'],
      not_completed: ['⬜ Задание дня ещё не выполнено', '']
    }[d.status] || ['', ''];

    if (plan.course) S.course = { ...(S.course || {}), ...plan.course };
    const lessons = scopeLabel(tree);
    const scope = plan.course
      ? (lessons ? `${plan.course.title} · ${lessons}` : `${plan.course.title} — весь курс`)
      : 'все курсы сразу';

    const steps = [
      ['1', 'Повторение', a.due, 'Карточки, у которых подошёл срок', () => startStudy({ mode: 'review' }), a.due > 0],
      ['2', 'Новые слова', Math.max(0, Math.min(g.new_per_day - d.new, a.new)), 'Знакомство и первые упражнения',
        () => startStudy({ mode: 'new', newLimit: Math.max(1, g.new_per_day - d.new) }), a.new > 0],
      ['3', 'Работа над ошибками', a.problematic, 'Слова, в которых регулярно ошибаешься',
        () => startStudy({ mode: 'mistakes' }), a.problematic > 0],
      ['4', 'Письменный тест дня', null, 'Объективная проверка — решает, выполнено ли задание',
        () => startDailyTest(), true]
    ];
    if (g.require_context) {
      steps.push(['5', 'Контекстные упражнения', g.context_count, 'Слово внутри предложения',
        () => startStudy({ mode: 'context', limit: g.context_count }), true]);
    }

    screen('Сегодня',
      card(
        el('div', { class: 'status-line ' + statusLabel[1], text: statusLabel[0] }),
        el('div', { class: 'goal-grid' },
          goalCell('Новые', d.new, g.new_per_day),
          goalCell('Повторения', d.reviews, g.min_reviews),
          goalCell('Время', minutes, g.max_minutes, 'мин')),
        el('div', { class: 'muted small' },
          `Цель: ${g.target_accuracy}% письменных ответов · объём: ${scope}`,
          plan.course ? el('button', { class: 'mini', onclick: () => renderCourses() }, 'сменить курс') : null),
        lessonChips(tree, renderHome),
        plan.exam ? el('div', { class: 'exam-note' },
          `📌 Экзамен ${fmtDate(plan.exam.date)} — осталось ${plan.exam.days_left} ${pluralRu(plan.exam.days_left, 'день', 'дня', 'дней')}, ` +
          `не освоено ${plan.exam.left_to_master} ${pluralRu(plan.exam.left_to_master, 'слово', 'слова', 'слов')}`) : null,
        plan.advice.reduce_new ? el('div', { class: 'advice' },
          `Накопилось ${a.due} карточек на повторение. Лучше взять сегодня меньше новых — около ${plan.advice.suggested_new}.`) : null),

      el('h2', { class: 'section', text: 'План на сегодня' }),
      ...steps.map(([n, title, count, sub, fn, enabled]) =>
        el('button', { class: 'step' + (enabled ? '' : ' off'), onclick: enabled ? fn : null, disabled: !enabled },
          el('div', { class: 'step-n', text: n }),
          el('div', { class: 'step-body' },
            el('div', { class: 'step-t' }, title,
              count !== null && count !== undefined ? el('span', { class: 'pill', text: String(count) }) : null),
            el('div', { class: 'step-s muted', text: sub })),
          el('div', { class: 'step-go', text: '›' }))),

      el('h2', { class: 'section', text: 'Свободная тренировка' }),
      el('div', { class: 'grid-btns' },
        el('button', { class: 'btn ghost', onclick: () => startStudy({ mode: 'flashcards' }) }, '🃏 Карточки'),
        el('button', { class: 'btn ghost', onclick: () => startStudy({ mode: 'write' }) }, '✍️ Письменно'),
        el('button', { class: 'btn ghost', onclick: () => startStudy({ mode: 'test' }) }, '📝 Тест'),
        el('button', { class: 'btn ghost', onclick: renderLibrary }, '📚 Выбрать наборы')),
      el('button', { class: 'btn ghost wide', onclick: renderCustom }, '⚙️ Своя тренировка'),

      d.first_result ? attemptsPanel(d, g) : null
    );
  });
}

function goalCell(label, value, target, unit = '') {
  const done = value >= target;
  return el('div', { class: 'goal-cell' + (done ? ' done' : '') },
    el('div', { class: 'goal-v' }, `${value}`, el('span', { class: 'muted', text: ` / ${target}${unit ? ' ' + unit : ''}` })),
    el('div', { class: 'goal-l muted', text: label }),
    bar(value, target));
}

function attemptsPanel(d, goal) {
  const f = d.first_result;
  const b = d.best_result || f;
  const improved = d.attempts > 1 && b.written_pct !== f.written_pct;
  const row = (r, label) => el('div', { class: 'attempt-row' },
    el('div', { class: 'attempt-l muted small', text: label }),
    el('div', { class: 'attempt-v' + (r.written_pct >= goal.target_accuracy ? ' ok' : '') },
      `${r.written_pct}%`),
    el('div', { class: 'muted small', text: `новые ${r.new_pct}% · контекст ${r.context_pct}%` }));

  return card(
    el('h3', { text: 'Тест дня' }),
    el('div', { class: 'muted small',
      text: `Попыток: ${d.attempts}. Первая сохраняется отдельно и не переписывается, ` +
            `остальные тоже записываются — зачёт идёт по лучшей.` }),
    row(f, '1-я попытка'),
    improved ? row(b, `лучшая (${b.n}-я)`) : null,
    b.written_pct < goal.target_accuracy
      ? el('div', { class: 'muted small',
          text: `До цели не хватает ${goal.target_accuracy - b.written_pct} %.` })
      : null);
}

// ------------------------------------------------------------------ library
async function renderLibrary() {
  setNav('library');
  screen('Словари', el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const all = await api.tree(S.learner.id);
    S.tree = all;
    // the library follows the active course; other courses are one tap away
    const rows = S.course ? all.filter((r) => r.course_id === S.course.id) : all;
    const courses = new Map();
    for (const r of rows) {
      if (!courses.has(r.course_id)) courses.set(r.course_id, { ...r, chapters: new Map() });
      const co = courses.get(r.course_id);
      if (!co.chapters.has(r.chapter_id)) co.chapters.set(r.chapter_id, { id: r.chapter_id, title: r.chapter_title, sets: [] });
      co.chapters.get(r.chapter_id).sets.push(r);
    }

    const body = el('div');
    for (const co of courses.values()) {
      const coNode = el('details', { class: 'course', open: true });
      coNode.append(el('summary', {},
        el('b', { text: co.course_title }),
        el('span', { class: 'muted small', text: ` ${co.source_label || co.source_lang} → ${co.target_label || co.target_lang}` })));
      for (const ch of co.chapters.values()) {
        const chNode = el('details', { class: 'chapter', open: courses.size === 1 });
        const chTotal = ch.sets.reduce((s, x) => s + Number(x.total), 0);
        const chMastered = ch.sets.reduce((s, x) => s + Number(x.mastered_cnt), 0);
        chNode.append(el('summary', {},
          el('b', { text: ch.title }),
          el('span', { class: 'muted small', text: ` ${chMastered}/${chTotal} освоено` }),
          el('button', { class: 'mini', onclick: (e) => { e.preventDefault(); e.stopPropagation();
            ch.sets.forEach((s) => S.selectedSets.add(s.set_id)); saveSel(); renderLibrary(); } }, 'выбрать всё')));
        for (const s of ch.sets) {
          chNode.append(setRow(s, co));
        }
        coNode.append(chNode);
      }
      body.append(coNode);
    }

    const n = S.selectedSets.size;
    const src = S.course?.source_label || 'родной';
    const tgt = S.course?.target_label || 'изучаемый';
    const others = S.courses.filter((c) => c.id !== S.course?.id);
    screen('Словари',
      el('div', { class: 'dir-switch' },
        el('span', { class: 'muted small', text: 'Спрашивать:' }),
        dirBtn('toTarget', `${src} → ${tgt}`),
        dirBtn('toSource', `${tgt} → ${src}`)),
      others.length ? el('div', { class: 'dir-switch' },
        el('span', { class: 'muted small', text: 'Другие курсы:' }),
        ...others.map((c) => el('button', { class: 'chip', onclick: () => chooseCourse(c) }, c.title))) : null,
      body,
      el('div', { class: 'sticky-bar' + (n ? '' : ' hidden') },
        el('div', { class: 'muted small', text: `${n} ${pluralRu(n, 'набор', 'набора', 'наборов')} выбрано` }),
        el('div', { class: 'row-btns' },
          el('button', { class: 'btn ghost', onclick: () => { S.selectedSets.clear(); saveSel(); renderLibrary(); } }, 'Сброс'),
          el('button', { class: 'btn ghost', onclick: () => startStudy({ mode: 'flashcards', sets: [...S.selectedSets] }) }, '🃏'),
          el('button', { class: 'btn ghost', onclick: () => startStudy({ mode: 'learn', sets: [...S.selectedSets] }) }, '🎓 Учить'),
          el('button', { class: 'btn primary', onclick: () => startStudy({ mode: 'write', sets: [...S.selectedSets] }) }, '✍️ Писать'))));
  });
}

function dirBtn(value, label) {
  return el('button', { class: 'chip' + (S.dir === value ? ' on' : ''),
    onclick: () => { S.dir = value; store.set('dir', value); renderLibrary(); } }, label);
}

function saveSel() { store.set('selectedSets', [...S.selectedSets]); }

function setRow(s, co) {
  const total = Number(s.total);
  const mastered = Number(s.mastered_cnt);
  const checked = S.selectedSets.has(s.set_id);
  const row = el('div', { class: 'set-row' + (checked ? ' on' : '') });
  row.append(
    el('label', { class: 'set-main' },
      el('input', { type: 'checkbox', checked, onchange: (e) => {
        if (e.target.checked) S.selectedSets.add(s.set_id); else S.selectedSets.delete(s.set_id);
        saveSel(); row.classList.toggle('on', e.target.checked);
        $('.sticky-bar')?.classList.toggle('hidden', S.selectedSets.size === 0);
      } }),
      el('div', { class: 'set-info' },
        el('div', { class: 'set-t', text: s.set_title }),
        el('div', { class: 'set-s muted small' },
          `${total} сл. · новых ${s.new_cnt} · освоено ${mastered}`,
          Number(s.due_cnt) ? el('span', { class: 'pill warn', text: `${s.due_cnt} на повтор` }) : null,
          Number(s.problematic_cnt) ? el('span', { class: 'pill bad', text: `${s.problematic_cnt} проблемных` }) : null),
        bar(mastered, total, 'thin'))),
    el('div', { class: 'set-actions' },
      el('button', { class: 'icon-btn', title: 'Тренировать', onclick: () => startStudy({ mode: 'learn', sets: [s.set_id] }) }, '▶'),
      el('button', { class: 'icon-btn', title: 'Редактировать', onclick: () => renderEditor(s, co) }, '✎'))
  );
  return row;
}

// ------------------------------------------------------------------- study
async function startStudy({ mode, sets = null, newLimit = null, limit = 40 }) {
  const setIds = sets ?? (S.plan?.scope_set_ids?.length ? S.plan.scope_set_ids : null);
  setNav(null);
  screen(null, el('div', { class: 'muted centered', text: 'Готовлю карточки…' }));
  await guard(async () => {
    let cards;
    if (mode === 'mistakes') {
      cards = await api.mistakes(S.learner.id, null, limit);
    } else {
      // 'new' asks the deck for new cards only. 'learn' mixes in everything
      // that is due, which is right for studying a set but wrong for the
      // "Новые слова" step of the daily plan — step 1 already does reviews.
      const deckMode = mode === 'review' ? 'review'
        : mode === 'new' ? 'new'
        : mode === 'learn' ? 'learn'
        : 'all';
      cards = await api.deck({
        p_learner_id: S.learner.id,
        p_set_ids: setIds,
        p_mode: deckMode,
        p_limit: Math.max(limit, 120),
        p_new_limit: newLimit ?? (mode === 'learn' || mode === 'new' ? 20 : 0)
      });
    }
    if (!cards.length) {
      screen('Пусто', card(el('p', { text: 'Для этого режима сейчас нет карточек.' }),
        el('button', { class: 'btn primary', onclick: renderHome }, 'На главную')));
      setNav('today');
      return;
    }
    // learning follows the deck order (easier words first); elsewhere mix it up
    const pool = ['learn', 'new', 'review'].includes(mode) ? cards : shuffle(cards);
    const items = buildSession(pool, {
      mode: mode === 'review' ? 'learn' : mode,
      dir: S.dir,
      limit: mode === 'context' ? limit : Math.min(pool.length, limit)
    });
    runSession({ cards: pool, items, mode, exam: mode === 'test' });
  });
}

// ------------------------------------------------------- custom training
// Which words to drill. Each filter runs over the whole deck in scope, so the
// screen can show how many words it would give before anything starts.
const WORD_SETS = [
  ['new_today', 'Начатые сегодня', (c) => c.is_new_today],
  ['due',       'Пора повторить',  (c) => c.is_due],
  ['seen',      'Все изученные',   (c) => !c.is_new],
  ['known',     'Освоенные',       (c) => c.status === 'consolidating' || c.status === 'mastered'],
  ['shaky',     'С ошибками',      (c) => c.status === 'problematic' || c.wrong_cnt > 0],
  ['untouched', 'Ещё не начатые',  (c) => c.is_new],
  ['all',       'Все слова',       () => true]
];

const COUNTS = [10, 20, 30, 50, 0];      // 0 — however many there are

async function renderCustom() {
  setNav('today');
  screen('Своя тренировка', el('div', { class: 'muted centered', text: 'Смотрю, что есть…' }));
  await guard(async () => {
    const deck = await api.deck({
      p_learner_id: S.learner.id,
      p_set_ids: S.plan?.scope_set_ids?.length ? S.plan.scope_set_ids : null,
      p_mode: 'all', p_limit: 2000, p_new_limit: -1
    });
    // the deck only learned is_new_today in a later migration
    const knowsToday = deck.some((c) => c.is_new_today !== undefined);
    const o = S.custom || (S.custom = { words: 'due', kinds: ['write'], count: 20 });
    if (!knowsToday && o.words === 'new_today') o.words = 'due';

    const poolFor = (keyName) => deck.filter(WORD_SETS.find((w) => w[0] === keyName)[2]);
    const draw = () => render();

    const render = () => {
      const pool = poolFor(o.words);
      const take = o.count === 0 ? pool.length : Math.min(o.count, pool.length);
      const kindsOk = o.kinds.length > 0;
      // matching needs at least two words it can tell apart
      const enough = take >= (o.kinds.length === 1 && o.kinds[0] === 'match' ? 2 : 1);

      screen('Своя тренировка',
        card(el('h3', { text: 'Какие слова' }),
          el('div', { class: 'lesson-chips' }, ...WORD_SETS.map(([k, label, fn]) => {
            const n = deck.filter(fn).length;
            const off = (k === 'new_today' && !knowsToday) || n === 0;
            return el('button', {
              class: 'chip' + (o.words === k ? ' on' : '') + (off ? ' off' : ''),
              disabled: off || null,
              onclick: () => { o.words = k; draw(); }
            }, `${label} · ${n}`);
          }))),

        card(el('h3', { text: 'Какие упражнения' }),
          el('div', { class: 'lesson-chips' }, ...Object.entries(EXERCISE).map(([k, x]) =>
            el('button', {
              class: 'chip' + (o.kinds.includes(k) ? ' on' : ''),
              onclick: () => {
                o.kinds = o.kinds.includes(k) ? o.kinds.filter((v) => v !== k) : [...o.kinds, k];
                draw();
              }
            }, x.label))),
          el('p', { class: 'muted small', text: o.kinds.length > 1
            ? 'Упражнения будут чередоваться.'
            : 'Отметь хотя бы одно; можно несколько — тогда они чередуются.' })),

        card(el('h3', { text: 'Сколько слов' }),
          el('div', { class: 'lesson-chips' }, ...COUNTS.map((n) =>
            el('button', {
              class: 'chip' + (o.count === n ? ' on' : ''),
              onclick: () => { o.count = n; draw(); }
            }, n === 0 ? 'сколько есть' : String(n)))),
          el('p', { class: 'muted small', text: 'Счёт идёт по словам: одно слово — один вопрос, '
            + 'а в парах пятёрка слов складывается в один раунд.' })),

        el('button', {
          class: 'btn primary wide', disabled: (!kindsOk || !enough) || null,
          onclick: () => startCustom({ cards: shuffle(pool).slice(0, take), kinds: o.kinds })
        }, !kindsOk ? 'Выбери упражнение'
           : !enough ? 'Таких слов сейчас нет'
           : `Начать · ${take} ${pluralRu(take, 'слово', 'слова', 'слов')}`),
        el('button', { class: 'btn ghost wide', onclick: renderHome }, 'Назад'));
    };
    render();
  });
}

async function startCustom({ cards, kinds }) {
  const items = buildCustom(cards, { dir: S.dir, limit: cards.length, kinds });
  if (!items.length) return toast('Из этих слов не получилось собрать упражнения');
  runSession({ cards, items, mode: 'custom', exam: false });
}

function runSession({ cards, items, mode, exam, onFinish }) {
  setNav(null);
  app.innerHTML = '';
  const host = el('section', { class: 'study' });
  app.append(host);
  S.session = new Session({
    cards, items, mode, exam, dir: S.dir, learnerId: S.learner.id, courseId: S.course?.id ?? null,
    onExit: () => { S.session = null; renderHome(); },
    onFinish: async (stats, seconds) => {
      if (onFinish) return onFinish(stats, seconds, S.session);
      app.append(el('div', { class: 'centered', style: 'padding:16px' },
        el('button', { class: 'btn primary wide', onclick: renderHome }, 'На главную')));
      setNav('today');
    }
  }).mount(host);
}

// --------------------------------------------------------- final daily test
async function startDailyTest() {
  setNav(null);
  screen(null, el('div', { class: 'muted centered', text: 'Собираю тест дня…' }));
  await guard(async () => {
    const g = S.plan.goal;
    const cards = await api.dailyTest(S.learner.id, 10);
    if (!cards.length) {
      screen('Тест дня', card(
        el('p', { text: 'Сегодня ещё нечего проверять — сначала позанимайся.' }),
        el('button', { class: 'btn primary', onclick: renderHome }, 'На главную')));
      setNav('today');
      return;
    }
    runDailyTest(cards, g);
  });
}

function runDailyTest(cards, goal, attemptNo = 1) {
  // written items for everything, plus the required number of context items
  const written = shuffle(cards).map((c) => buildItem(c, 3, cards, { dir: S.dir, mode: 'test' }));
  let items = written;
  if (goal.require_context && goal.context_count > 0) {
    const ctxCards = sample(cards, Math.min(goal.context_count, cards.length));
    items = items.concat(ctxCards.map((c) => buildItem(c, 4, cards, { dir: S.dir, mode: 'test' })));
  }
  runSession({
    cards, items, mode: 'test', exam: true,
    onFinish: async (stats, seconds, session) => {
      await guard(async () => {
        const res = await api.dailySubmit(S.learner.id, {
          written_total: stats.written_total, written_correct: stats.written_correct,
          new_total: stats.new_total, new_correct: stats.new_correct,
          context_total: stats.context_total, context_correct: stats.context_correct,
          seconds
        });
        renderTestResult(res, session, cards, goal, attemptNo);
      });
    }
  });
}

function renderTestResult(res, session, cards, goal, attemptNo) {
  setNav('today');
  const head = {
    completed: ['🎉', 'Задание дня выполнено', 'ok'],
    partial: ['🟡', 'Занятие проведено, но норматив знаний не достигнут', 'mid'],
    time_limit: ['⏱', 'Достигнут лимит времени', 'mid'],
    not_completed: ['⬜', 'Обязательные задания не выполнены', 'bad']
  }[res.status];

  const checkRow = (key, label) => {
    const c = res.checks[key];
    if (!c) return null;
    return el('div', { class: 'check ' + (c.ok ? 'ok' : 'bad') },
      el('span', { class: 'check-i', text: c.ok ? '✓' : '✗' }),
      el('span', { class: 'check-l', text: label }),
      el('span', { class: 'check-v muted', text: `${c.got} / ${c.need}` }));
  };

  screen('Результат теста',
    card(
      el('div', { class: 'big-emoji centered', text: head[0] }),
      el('div', { class: 'status-line ' + head[2], text: head[1] }),
      attemptNo > 1 ? el('div', { class: 'muted small centered',
        text: `Попытка ${attemptNo}. Результат первой попытки сохранён отдельно.` }) : null,
      el('div', { class: 'checks' },
        checkRow('new_cards', 'Новые карточки изучены'),
        checkRow('reviews', 'Обязательное повторение'),
        checkRow('written_new', 'Письменно по новым словам, %'),
        checkRow('written_all', 'Письменно по всему тесту, %'),
        goal.require_context ? checkRow('context', 'Контекстные ответы, %') : null)),

    session.missed.length ? card(
      el('h3', { text: `Ошибки: ${session.missed.length}` }),
      el('div', { class: 'miss-list' },
        ...session.missed.slice(0, 20).map((c) =>
          el('div', { class: 'miss' },
            el('b', { text: fullTerm(c) }),
            el('span', { class: 'muted', text: ' — ' + c.translation })))),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn primary', onclick: () => {
          runSession({ cards: session.missed, mode: 'write', exam: false,
            items: session.missed.map((c) => buildItem(c, 3, session.missed, { dir: S.dir, mode: 'learn' })),
            onFinish: () => {
              app.append(el('div', { class: 'centered', style: 'padding:16px' },
                el('button', { class: 'btn primary wide', onclick: () => runDailyTest(cards, goal, attemptNo + 1) },
                  'Пройти тест ещё раз')));
            } });
        } }, 'Работа над ошибками'),
        el('button', { class: 'btn ghost', onclick: () => runDailyTest(shuffle(cards), goal, attemptNo + 1) },
          'Пройти ещё раз'))) : null,

    el('div', { class: 'centered' },
      el('button', { class: 'btn ghost wide', onclick: renderHome }, 'На главную')));
}

// -------------------------------------------------------------------- stats
async function renderStats() {
  setNav('stats');
  screen('Прогресс', el('div', { class: 'muted centered', text: 'Считаю…' }));
  await guard(async () => {
    const [d, tree] = await Promise.all([api.dashboard(S.learner.id, 14), api.tree(S.learner.id)]);
    const st = d.statuses || {};
    const order = ['new', 'learning', 'learned', 'consolidating', 'mastered', 'problematic'];
    const total = order.reduce((s, k) => s + (st[k] || 0), 0);

    const maxAnswers = Math.max(1, ...d.days.map((x) => x.answers));
    const chart = el('div', { class: 'chart' });
    for (const day of d.days) {
      const h = Math.round((day.answers / maxAnswers) * 100);
      chart.append(el('div', { class: 'chart-col', title: `${day.day}: ${day.answers} ответов` },
        el('div', { class: 'chart-bar-wrap' },
          el('div', { class: 'chart-bar' + (day.status === 'completed' ? ' done' : ''),
            style: `height:${Math.max(h, day.answers ? 4 : 0)}%` })),
        el('div', { class: 'chart-x', text: new Date(day.day).getDate() })));
    }

    const errs = Object.entries(d.errors || {}).sort((a, b) => b[1] - a[1]);

    screen('Прогресс',
      card(
        el('div', { class: 'result-grid' },
          el('div', { class: 'stat' }, el('div', { class: 'stat-v', text: String(d.streak || 0) }),
            el('div', { class: 'stat-l', text: 'дней подряд' })),
          el('div', { class: 'stat' }, el('div', { class: 'stat-v', text: String(st.mastered || 0) }),
            el('div', { class: 'stat-l', text: 'освоено' })),
          el('div', { class: 'stat' }, el('div', { class: 'stat-v', text: String(d.totals.answers) }),
            el('div', { class: 'stat-l', text: 'ответов всего' })))),

      card(el('h3', { text: 'Состояние словаря' }),
        el('div', { class: 'stacked' },
          ...order.filter((k) => st[k]).map((k) =>
            el('i', { class: 'seg ' + k, style: `width:${(st[k] / total) * 100}%`, title: `${STATUS_LABEL[k]}: ${st[k]}` }))),
        el('div', { class: 'legend' },
          ...order.filter((k) => st[k]).map((k) =>
            el('span', { class: 'lg' }, el('i', { class: 'dot ' + k }), `${STATUS_LABEL[k]}: ${st[k]}`)))),

      card(el('h3', { text: 'Последние 14 дней' }), chart),

      errs.length ? card(el('h3', { text: 'Типы ошибок (30 дней)' }),
        el('div', { class: 'err-list' },
          ...errs.map(([k, n]) => el('button', { class: 'err-row',
            onclick: () => startMistakes([k]) },
            el('span', { text: ERROR_LABEL[k] || k }),
            el('span', { class: 'pill', text: String(n) })))),
        el('button', { class: 'btn ghost wide', onclick: () => startMistakes(null) }, 'Тренировать все ошибки')) : null,

      card(el('h3', { text: 'По наборам' }),
        el('div', { class: 'set-stats' },
          ...tree.filter((r) => Number(r.total) > 0).map((r) =>
            el('div', { class: 'set-stat' },
              el('div', { class: 'set-stat-t' }, r.set_title,
                el('span', { class: 'muted small', text: ` ${r.mastered_cnt}/${r.total}` })),
              bar(Number(r.mastered_cnt), Number(r.total), 'thin')))))
    );
  });
}

async function startMistakes(types) {
  setNav(null);
  screen(null, el('div', { class: 'muted centered', text: 'Собираю ошибки…' }));
  await guard(async () => {
    const cards = await api.mistakes(S.learner.id, types, 40);
    if (!cards.length) { toast('Таких ошибок нет'); return renderStats(); }
    runSession({ cards, mode: 'write', exam: false,
      items: cards.map((c) => buildItem(c, 3, cards, { dir: S.dir, mode: 'learn' })) });
  });
}

// --------------------------------------------------------------------- more
function renderMore() {
  setNav('more');
  screen('Ещё',
    card(
      el('button', { class: 'row-link', onclick: () => renderCourses() },
        `🌍 Курс${S.course ? ': ' + S.course.title : ''}`),
      el('button', { class: 'row-link', onclick: renderSettings }, '🎯 Цель дня и объём'),
      el('button', { class: 'row-link', onclick: renderImport }, '📥 Импорт словаря'),
      el('button', { class: 'row-link', onclick: renderAISettings }, '🤖 ИИ-проверка'),
      el('button', { class: 'row-link', onclick: renderLogin }, '👤 Сменить ученика')),
    card(
      el('h3', { text: 'О приложении' }),
      el('p', { class: 'muted small', text:
        'Карточка считается освоенной только после письменных проверок в разные дни, ' +
        'не раньше чем через неделю после первого изучения. Multiple choice и самооценка ' +
        'продвигают слово по интервалам гораздо слабее, чем письменный перевод.' }),
      el('a', { class: 'row-link', href: 'classic.html', text: '🃏 Старые карточки' })));
}

async function renderSettings() {
  setNav('more');
  screen('Цель дня', el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const [{ goal, set_ids }, tree] = await Promise.all([api.goal(S.learner.id), api.tree(S.learner.id)]);
    const chosen = new Set((set_ids || []).map(String));
    const open = new Set();                 // lessons expanded to their sets
    const num = (key, label, min, max, suffix = '') => {
      const inp = el('input', { class: 'num', type: 'number', min, max, value: goal[key] ?? 0,
        oninput: (e) => { goal[key] = Number(e.target.value); } });
      return el('label', { class: 'field' }, el('span', { text: label }), inp,
        suffix ? el('span', { class: 'muted small', text: suffix }) : null);
    };
    const ctxWrap = el('div', { class: goal.require_context ? '' : 'hidden' },
      num('context_count', 'Контекстных упражнений', 0, 20),
      num('context_min_correct', 'Из них верно минимум', 0, 20));

    // Grouped by lesson: one tick takes a whole lesson, the sets underneath are
    // there for a narrower choice.
    const setsBox = el('div', { class: 'sets-pick' });
    const renderSets = () => {
      setsBox.innerHTML = '';
      for (const ls of lessonsOf(tree, S.course?.id)) {
        const st = lessonState(ls, chosen);
        const key = String(ls.id);
        const list = el('div', { class: 'lesson-sets' + (open.has(key) ? '' : ' hidden') });
        for (const r of ls.sets) {
          list.append(el('label', { class: 'pick' },
            el('input', { type: 'checkbox', checked: chosen.has(String(r.set_id)),
              onchange: (e) => {
                if (e.target.checked) chosen.add(String(r.set_id));
                else chosen.delete(String(r.set_id));
                renderSets();
              } }),
            el('span', {}, r.set_title),
            el('span', { class: 'muted small', text: ` ${r.total}` })));
        }
        const lessonCb = el('input', { type: 'checkbox', checked: st === 'all',
          onchange: (e) => {
            const own = ls.sets.map((x) => String(x.set_id));
            if (e.target.checked) own.forEach((i) => chosen.add(i));
            else own.forEach((i) => chosen.delete(i));
            renderSets();
          } });
        lessonCb.indeterminate = st === 'some';   // only settable on the node
        setsBox.append(el('div', { class: 'lesson-pick' },
          el('div', { class: 'lesson-head' },
            el('label', { class: 'pick lesson' }, lessonCb, el('b', {}, ls.title),
              el('span', { class: 'muted small',
                text: ` ${ls.total} ${pluralRu(ls.total, 'слово', 'слова', 'слов')}` })),
            el('button', { class: 'mini',
              onclick: () => { open.has(key) ? open.delete(key) : open.add(key); renderSets(); } },
              open.has(key) ? 'свернуть' : `наборы (${ls.sets.length})`)),
          list));
      }
    };
    renderSets();

    screen('Цель дня',
      card(
        num('new_per_day', 'Новых карточек в день', 0, 200),
        num('min_reviews', 'Минимум повторений', 0, 300),
        num('target_accuracy', 'Целевая точность письма', 50, 100, '%'),
        num('max_minutes', 'Максимум времени', 5, 180, 'мин'),
        el('label', { class: 'field' }, el('span', { text: 'Контекстные упражнения' }),
          el('input', { type: 'checkbox', checked: goal.require_context,
            onchange: (e) => { goal.require_context = e.target.checked; ctxWrap.classList.toggle('hidden', !e.target.checked); } })),
        ctxWrap,
        el('label', { class: 'field' }, el('span', { text: 'Дата экзамена' }),
          el('input', { class: 'num', type: 'date', value: goal.exam_date || '',
            oninput: (e) => { goal.exam_date = e.target.value || null; } }))),

      card(
        el('h3', { text: 'Уроки к экзамену' }),
        el('div', { class: 'muted small',
          text: S.course
            ? `Отметь урок — и план, тест и статистика будут только по нему. Если ничего не отмечено, работает весь курс «${S.course.title}».`
            : 'Если ничего не отмечено — работает весь словарь.' }),
        el('div', { class: 'row-btns' },
          el('button', { class: 'mini', onclick: () => { chosen.clear(); renderSettings(); } }, 'снять всё')),
        setsBox),

      el('button', { class: 'btn primary wide', onclick: async () => {
        try {
          await api.goalSave(S.learner.id, goal, [...chosen].map(Number));
          toast('Сохранено');
          renderHome();
        } catch (e) { toast(e.message, 'bad'); }
      } }, 'Сохранить'));
  });
}

async function renderAISettings() {
  setNav('more');
  const st = aiState();
  const modelInput = el('input', { class: 'cell', value: st.model || '', list: 'ai-models',
    placeholder: 'например gemini-flash-latest' });
  const modelList = el('datalist', { id: 'ai-models' });
  const out = el('div');

  // the list of models depends on the key, so ask the server rather than guess
  const loadModels = async () => {
    try {
      const names = await listModels();
      modelList.innerHTML = '';
      for (const n of names) modelList.append(el('option', { value: n }));
      return names;
    } catch { return []; }
  };
  screen('ИИ-проверка',
    card(
      el('div', { class: 'status-line ' + (st.enabled ? 'ok' : ''),
        text: st.enabled ? '✅ ИИ подключён' : '⬜ Ключ Gemini не найден' }),
      el('p', { class: 'muted small', text:
        'Ключ лежит в Supabase (shared.api_keys, строка gemini) и в браузер не передаётся: ' +
        'запросы идут через серверную функцию lang-ai. Лимит — 300 обращений на ученика в день.' }),
      el('p', { class: 'muted small', text:
        'С ИИ проверяются составленные предложения — употребление слова, грамматика, порядок слов, ' +
        'спряжение, артикли — и генерируются примеры к карточкам. Без него контекстные упражнения ' +
        'работают на самопроверке.' }),
      el('label', { class: 'field col' }, el('span', { class: 'muted small', text: 'Модель' }),
        modelInput, modelList,
        el('span', { class: 'muted small',
          text: 'Если модель не отвечает, функция сама подберёт рабочую и запомнит её.' })),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: async (e) => {
          e.target.disabled = true;
          const names = await loadModels();
          e.target.disabled = false;
          toast(names.length ? `Доступно моделей: ${names.length}` : 'Список получить не удалось',
            names.length ? 'info' : 'bad');
          if (names.length && !modelInput.value.trim()) modelInput.value = names[0];
        } }, 'Список моделей'),
        el('button', { class: 'btn ghost', onclick: async () => {
          try {
            await api.aiSave(null, modelInput.value.trim(), null);
            await initAI(S.learner?.id);
            toast('Сохранено');
          } catch (e) { toast(e.message, 'bad'); }
        } }, 'Сохранить'),
        el('button', { class: 'btn primary', onclick: async () => {
          out.innerHTML = '';
          out.append(el('div', { class: 'muted', text: 'Проверяю…' }));
          try {
            const r = await makeExample(
              { term: 'maison', article: 'une', translation: 'ein Haus' },
              'Français', 'Deutsch');
            out.innerHTML = '';
            out.append(el('div', { class: 'feedback ok' },
              el('div', { class: 'fb-title', text: '✓ Работает' }),
              el('div', { text: r.example }),
              el('div', { class: 'muted small', text: r.translation })));
            await initAI(S.learner?.id);
            modelInput.value = aiState().model || modelInput.value;
          } catch (e) {
            out.innerHTML = '';
            out.append(el('div', { class: 'feedback bad' },
              el('div', { class: 'fb-title', text: '✗ Не получилось' }),
              el('div', { class: 'small', text: e.message })));
          }
        } }, 'Проверить связь')),
      out));
}

// ------------------------------------------------------------------ import
async function renderImport() {
  setNav('more');
  const tree = await api.tree(S.learner.id);
  const courses = [...new Map(tree.map((r) => [r.course_id, r])).values()];
  const state = {
    courseId: '', chapterId: '', setId: '',
    newCourse: '', srcLang: 'de', tgtLang: 'fr', srcLabel: 'Deutsch', tgtLabel: 'Français',
    newChapter: '', newSet: '', termColumn: 1, sep: '\t',
    splitArticles: true, splitAlts: true, rows: []
  };

  const area = el('textarea', { class: 'import-area', rows: 8,
    placeholder: 'eine Kantine\tune cantine\neine Turnhalle\tun gymnase\n…' });
  const fileInput = el('input', { type: 'file', accept: '.txt,.csv,.tsv,text/plain', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    area.value = await readFile(f);
    if (!state.newSet) { state.newSet = f.name.replace(/\.[^.]+$/, '').replace(/^\d+[_\s-]*/, '').replace(/_/g, ' '); setFields(); }
    doPreview();
  } });

  const previewBox = el('div', { class: 'preview-box' });
  const reportBox = el('div');

  // --- target selection -----------------------------------------------
  const courseSel = el('select', { class: 'cell', onchange: (e) => { state.courseId = e.target.value; refreshChapters(); } },
    el('option', { value: '', text: '＋ новый курс' }),
    ...courses.map((c) => el('option', { value: c.course_id, text: `${c.course_title} (${c.source_lang}→${c.target_lang})` })));
  const chapterSel = el('select', { class: 'cell', onchange: (e) => { state.chapterId = e.target.value; refreshSets(); } });
  const setSel = el('select', { class: 'cell', onchange: (e) => { state.setId = e.target.value; } });
  const newCourseBox = el('div', { class: 'sub-fields' },
    field('Название курса', el('input', { class: 'cell', placeholder: 'Français', oninput: (e) => state.newCourse = e.target.value })),
    field('Код родного языка', el('input', { class: 'cell', value: 'de', oninput: (e) => state.srcLang = e.target.value.trim().toLowerCase() })),
    field('Код изучаемого', el('input', { class: 'cell', value: 'fr', oninput: (e) => { state.tgtLang = e.target.value.trim().toLowerCase(); doPreview(); } })),
    field('Подпись родного', el('input', { class: 'cell', value: 'Deutsch', oninput: (e) => state.srcLabel = e.target.value })),
    field('Подпись изучаемого', el('input', { class: 'cell', value: 'Français', oninput: (e) => state.tgtLabel = e.target.value })));
  const newChapterIn = el('input', { class: 'cell', placeholder: 'Leçon 4', oninput: (e) => state.newChapter = e.target.value });
  const newSetIn = el('input', { class: 'cell', placeholder: 'Ma chambre', oninput: (e) => state.newSet = e.target.value });

  function setFields() { newSetIn.value = state.newSet; }

  function refreshChapters() {
    const isNew = !state.courseId;
    newCourseBox.classList.toggle('hidden', !isNew);
    chapterSel.innerHTML = '';
    chapterSel.append(el('option', { value: '', text: '＋ новая глава' }));
    if (!isNew) {
      const chs = [...new Map(tree.filter((r) => String(r.course_id) === String(state.courseId))
        .map((r) => [r.chapter_id, r])).values()];
      for (const c of chs) chapterSel.append(el('option', { value: c.chapter_id, text: c.chapter_title }));
      const co = courses.find((c) => String(c.course_id) === String(state.courseId));
      if (co) { state.tgtLang = co.target_lang; state.srcLang = co.source_lang; }
    }
    state.chapterId = '';
    refreshSets();
    doPreview();
  }
  function refreshSets() {
    setSel.innerHTML = '';
    setSel.append(el('option', { value: '', text: '＋ новый набор' }));
    if (state.chapterId) {
      for (const r of tree.filter((x) => String(x.chapter_id) === String(state.chapterId))) {
        setSel.append(el('option', { value: r.set_id, text: `${r.set_title} (${r.total})` }));
      }
    }
    state.setId = '';
  }

  // --- preview ---------------------------------------------------------
  function doPreview() {
    const text = area.value;
    if (!text.trim()) { previewBox.innerHTML = ''; state.rows = []; return; }
    state.sep = detectSeparator(text);
    const { rows, skipped } = parseList(text, {
      sep: state.sep, termColumn: state.termColumn, targetLang: state.tgtLang,
      splitArticles: state.splitArticles, splitAlts: state.splitAlts
    });
    const dups = markInternalDuplicates(rows);
    state.rows = rows;
    previewBox.innerHTML = '';
    previewBox.append(
      el('div', { class: 'muted small' },
        `Распознано строк: ${rows.length}` +
        (skipped ? ` · пропущено ${skipped}` : '') +
        (dups ? ` · повторов внутри файла: ${dups}` : '') +
        ` · разделитель: ${state.sep === '\t' ? 'Tab' : state.sep}`),
      previewTable(rows, { targetLabel: state.tgtLabel || 'Изучаемое', sourceLabel: state.srcLabel || 'Перевод' }));
  }

  area.addEventListener('input', () => doPreview());

  const submit = async (dryRun) => {
    const cards = state.rows.filter((r) => !r.removed && r.term && r.translation)
      .map((r) => ({
        term: r.term, translation: r.translation, article: r.article || null,
        alt_answers: r.alt_answers || [], alt_translations: r.alt_translations || [],
        example: r.example || null, example_translation: r.example_translation || null
      }));
    if (!cards.length) { toast('Нечего импортировать', 'bad'); return; }
    const payload = {
      course: state.courseId
        ? { id: Number(state.courseId) }
        : { title: state.newCourse.trim(), source_lang: state.srcLang, target_lang: state.tgtLang,
            source_label: state.srcLabel, target_label: state.tgtLabel },
      chapter: state.chapterId ? { id: Number(state.chapterId) } : { title: state.newChapter.trim() || 'Без главы' },
      set: state.setId ? { id: Number(state.setId) } : { title: state.newSet.trim() || 'Новый набор', category: null },
      dry_run: dryRun,
      cards
    };
    if (!state.courseId && !payload.course.title) { toast('Укажи название курса', 'bad'); return; }
    try {
      const res = await api.importCards(payload);
      reportBox.innerHTML = '';
      reportBox.append(el('div', { class: 'panel ' + (dryRun ? '' : 'ok-panel') },
        el('b', { text: dryRun ? 'Проверка' : 'Импорт выполнен' }),
        el('div', {}, `Будет добавлено: ${res.inserted}`),
        res.duplicates.length ? el('div', { class: 'muted small' },
          `Уже есть в этом наборе (${res.duplicates.length}): ` + res.duplicates.map((d) => d.term).slice(0, 15).join(', ')) : null,
        res.also_in_course.length ? el('div', { class: 'muted small' },
          `Встречается в других наборах курса (${res.also_in_course.length}): ` + res.also_in_course.map((d) => d.term).slice(0, 15).join(', ')) : null));
      if (!dryRun) { toast(`Добавлено ${res.inserted}`); area.value = ''; previewBox.innerHTML = ''; state.rows = []; }
    } catch (e) { toast(e.message, 'bad'); }
  };

  screen('Импорт словаря',
    card(
      el('h3', { text: '1. Данные' }),
      el('div', { class: 'muted small', text: 'TXT с табуляцией, CSV, TSV или просто вставь текст. Две колонки: родной язык и изучаемый.' }),
      el('div', { class: 'row-btns' }, fileInput),
      area,
      el('div', { class: 'row-btns wrap' },
        el('label', { class: 'pick' }, el('input', { type: 'radio', name: 'col', checked: true,
          onchange: () => { state.termColumn = 1; doPreview(); } }), 'Изучаемое слово — 2-я колонка'),
        el('label', { class: 'pick' }, el('input', { type: 'radio', name: 'col',
          onchange: () => { state.termColumn = 0; doPreview(); } }), '1-я колонка'),
        el('label', { class: 'pick' }, el('input', { type: 'checkbox', checked: true,
          onchange: (e) => { state.splitArticles = e.target.checked; doPreview(); } }), 'отделять артикль'),
        el('label', { class: 'pick' }, el('input', { type: 'checkbox', checked: true,
          onchange: (e) => { state.splitAlts = e.target.checked; doPreview(); } }), 'варианты через /'))),

    card(
      el('h3', { text: '2. Куда' }),
      field('Курс', courseSel), newCourseBox,
      field('Глава', chapterSel), field('Новая глава', newChapterIn),
      field('Набор', setSel), field('Новый набор', newSetIn)),

    card(el('h3', { text: '3. Проверка' }), previewBox),
    reportBox,
    el('div', { class: 'row-btns' },
      el('button', { class: 'btn ghost', onclick: () => submit(true) }, 'Проверить (без записи)'),
      el('button', { class: 'btn primary', onclick: () => submit(false) }, 'Импортировать')));

  refreshChapters();
}

function field(label, control) {
  return el('label', { class: 'field col' }, el('span', { class: 'muted small', text: label }), control);
}

// ------------------------------------------------------------------ editor
async function renderEditor(setInfo, course) {
  setNav('library');
  screen(setInfo.set_title, el('div', { class: 'muted centered', text: 'Загружаю…' }));
  await guard(async () => {
    const cards = await api.cardsOfSet(setInfo.set_id);
    const list = el('div', { class: 'editor' });

    const rowFor = (c) => {
      const row = el('div', { class: 'ed-row' });
      const inp = (key, ph, cls = '') => el('input', { class: 'cell ' + cls, value: c[key] ?? '',
        placeholder: ph, oninput: (e) => { c[key] = e.target.value; c._dirty = true; } });
      row.append(
        el('div', { class: 'ed-main' },
          inp('article', 'арт.', 'tiny'),
          inp('term', course.target_label || 'слово'),
          inp('translation', course.source_label || 'перевод')),
        el('div', { class: 'ed-extra' },
          inp('example', 'пример'),
          inp('example_translation', 'перевод примера')),
        el('div', { class: 'ed-actions' },
          aiReady() ? el('button', { class: 'icon-btn', title: 'Сгенерировать пример',
            onclick: async (e) => {
              e.target.textContent = '…';
              try {
                const r = await makeExample(c, course.target_label || course.target_lang,
                  course.source_label || course.source_lang);
                c.example = r.example; c.example_translation = r.translation; c._dirty = true;
                await api.exampleSave(c.id, r.example, r.translation);
                toast('Пример добавлен');
                renderEditor(setInfo, course);
              } catch (err) { toast(err.message, 'bad'); e.target.textContent = '✨'; }
            } }, '✨') : null,
          el('button', { class: 'icon-btn', title: 'Сохранить', onclick: async () => {
            try { await api.cardSave({ ...c, id: c.id, set_id: setInfo.set_id }); c._dirty = false; toast('Сохранено'); }
            catch (e) { toast(e.message, 'bad'); }
          } }, '💾'),
          el('button', { class: 'icon-btn', title: 'Удалить', onclick: async () => {
            if (!confirm(`Удалить «${c.term}»?`)) return;
            try { await api.cardDelete(c.id); row.remove(); } catch (e) { toast(e.message, 'bad'); }
          } }, '🗑')));
      return row;
    };

    for (const c of cards) list.append(rowFor(c));

    screen(setInfo.set_title,
      el('div', { class: 'muted small centered', text: `${cards.length} карточек · ${course.source_label} → ${course.target_label}` }),
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', onclick: async () => {
          const c = { term: 'nouveau', translation: 'новое', set_id: setInfo.set_id };
          const id = await api.cardSave(c);
          renderEditor(setInfo, course);
        } }, '＋ Карточка'),
        el('button', { class: 'btn ghost', onclick: async () => {
          const dirty = cards.filter((c) => c._dirty);
          for (const c of dirty) await api.cardSave({ ...c, id: c.id, set_id: setInfo.set_id });
          toast(`Сохранено: ${dirty.length}`);
        } }, '💾 Сохранить всё'),
        el('button', { class: 'btn ghost', onclick: renderLibrary }, '← Назад')),
      list);
  });
}

// --------------------------------------------------------------------- boot
(async function boot() {
  try {
    const learners = (await api.learners()).filter((l) => !l.is_admin);
    S.learners = learners;
    const saved = store.get('learnerId', null);
    const found = learners.find((l) => l.id === saved);
    if (found && !found.has_pin) return enterAs(found);
    renderLogin();
  } catch (e) {
    app.innerHTML = '';
    app.append(el('div', { class: 'error', text: 'Не удалось подключиться к базе: ' + e.message }));
  }
})();
