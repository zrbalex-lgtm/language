// The session runner: renders one exercise at a time, grades the answer,
// reports it to the scheduler and keeps the session statistics.

import { api } from './api.js';
import { el, $, shuffle, fullTerm, toast, store, pluralRu, scoreOf, fmtPoints } from './util.js';
import { checkAnswer, SPECIAL_CHARS, diffHtml, normalize } from './check.js';
import { buildSession, buildItem, LEVEL_NAME } from './exercises.js';
import { speak, canSpeak, canListen, listen } from './speech.js';
import { aiReady, judgeSentence, makeExample } from './ai.js';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
      (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

export class Session {
  /**
   * @param {object} o
   *   cards, mode, dir, learnerId, title,
   *   exam     — strict grading, no hints, first answer is the one that counts
   *   limit    — how many cards to take
   *   onFinish(stats)
   *   onExit()
   */
  constructor(o) {
    this.o = o;
    this.learnerId = o.learnerId;
    this.mode = o.mode || 'learn';
    this.exam = Boolean(o.exam);
    this.dir = o.dir || 'toTarget';
    this.sessionId = uuid();
    this.cards = o.cards || [];
    this.items = o.items || buildSession(this.cards, { mode: this.mode, dir: this.dir, limit: o.limit || 40 });
    this.idx = 0;
    this.answeredCards = new Set();
    this.stats = {
      // correct/minor/wrong count answers; points sums what they are worth
      total: 0, points: 0, correct: 0, minor: 0, wrong: 0,
      written_total: 0, written_correct: 0,
      new_total: 0, new_correct: 0,
      context_total: 0, context_correct: 0,
      errors: {}
    };
    this.missed = [];          // cards answered wrongly, for the work-on-mistakes round
    this.seconds = 0;
    this.root = null;
  }

  // ---------------------------------------------------------------- lifecycle
  mount(root) {
    this.root = root;
    root.innerHTML = '';
    this.head = el('div', { class: 'study-head' });
    this.body = el('div', { class: 'study-body' });
    this.foot = el('div', { class: 'study-foot' });
    root.append(this.head, this.body, this.foot);
    this.renderHead();
    this.render();
    this.startClock();
    // open the session so the admin view can show when and for how long
    if (this.learnerId) {
      api.sessionStart(this.sessionId, this.learnerId, this.exam ? 'test' : this.mode,
        this.o.courseId ?? null).catch(() => {});
    }
    this.keyHandler = (e) => this.onKey(e);
    document.addEventListener('keydown', this.keyHandler);
    return this;
  }

  destroy() {
    clearInterval(this.clock);
    document.removeEventListener('keydown', this.keyHandler);
    this.flushTime();
  }

  startClock() {
    this.clock = setInterval(() => {
      this.seconds += 1;
      this.renderHead();
      if (this.seconds % 30 === 0) this.flushTime();
    }, 1000);
  }

  async flushTime() {
    const unsent = this.seconds - (this.sentSeconds || 0);
    if (unsent < 5 || !this.learnerId) return;
    this.sentSeconds = this.seconds;
    try {
      const r = await api.tick(this.learnerId, unsent, this.sessionId);
      if (r?.reached && !this.limitWarned) {
        this.limitWarned = true;
        toast('Дневной лимит времени достигнут. Можно закончить на сегодня.', 'warn');
      }
    } catch { /* time tracking is best effort */ }
  }

  // -------------------------------------------------------------------- chrome
  renderHead() {
    const done = Math.min(this.idx, this.items.length);
    const pct = this.items.length ? Math.round((done / this.items.length) * 100) : 0;
    const mm = String(Math.floor(this.seconds / 60)).padStart(2, '0');
    const ss = String(this.seconds % 60).padStart(2, '0');
    this.head.innerHTML = '';
    this.head.append(
      el('button', { class: 'icon-btn', title: 'Выйти', onclick: () => this.exit() }, '✕'),
      el('div', { class: 'progress' }, el('i', { style: `width:${pct}%` })),
      el('div', { class: 'study-meta' },
        el('span', { class: 'ok', text: `✓ ${this.stats.correct}` }),
        this.stats.minor ? el('span', { class: 'mid', text: `≈ ${this.stats.minor}` }) : null,
        el('span', { class: 'bad', text: `✗ ${this.stats.wrong}` }),
        el('span', { class: 'muted', text: `${mm}:${ss}` }))
    );
  }

  exit() {
    this.destroy();
    this.o.onExit?.(this.stats);
  }

  onKey(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
      if (e.key === 'Enter') { e.preventDefault(); this.primary?.(); }
      return;
    }
    if (e.key === 'Enter' || e.code === 'Space') { e.preventDefault(); this.primary?.(); }
    if (/^[1-4]$/.test(e.key) && this.optionKeys) {
      e.preventDefault();
      this.optionKeys[Number(e.key) - 1]?.();
    }
  }

  // --------------------------------------------------------------------- flow
  current() { return this.items[this.idx]; }

  next() {
    this.idx++;
    this.render();
  }

  /** A card that was missed comes back later in the same session. */
  requeue(item) {
    const copy = { ...item, requeued: true };
    const at = Math.min(this.items.length, this.idx + 4 + Math.floor(Math.random() * 4));
    this.items.splice(at, 0, copy);
  }

  async record(item, result, { answer = null, errorType = null, objective = null } = {}) {
    const card = item.card;
    const level = item.level || 1;
    const isObjective = objective === null ? Boolean(item.objective) : objective;

    const points = scoreOf(result);
    this.stats.total++;
    this.stats.points += points;
    if (result === 'correct') this.stats.correct++;
    else if (result === 'minor') this.stats.minor++;
    else if (result === 'wrong') this.stats.wrong++;
    if (errorType) this.stats.errors[errorType] = (this.stats.errors[errorType] || 0) + 1;
    if (result !== 'correct' && card?.id && !this.missed.some((c) => c.id === card.id)) {
      this.missed.push(card);
    }

    // Only objective written work counts towards the daily accuracy figures.
    if (level === 3 && isObjective) {
      this.stats.written_total++;
      this.stats.written_correct += points;
      if (card?.is_new || card?.is_new_today) {
        this.stats.new_total++;
        this.stats.new_correct += points;
      }
    }
    if (level === 4) {
      this.stats.context_total++;
      this.stats.context_correct += points;
    }

    this.renderHead();
    if (!card?.id || !this.learnerId) return;
    try {
      await api.answer({
        p_learner_id: this.learnerId,
        p_card_id: card.id,
        p_level: level,
        p_mode: this.exam ? 'test' : this.mode,
        p_result: result,
        p_objective: isObjective,
        p_error_type: errorType,
        p_answer: answer,
        p_expected: item.answer || fullTerm(card),
        p_session: this.sessionId
      });
    } catch (e) {
      console.error(e);
      toast('Ответ не сохранился: ' + e.message, 'bad');
    }
  }

  // ------------------------------------------------------------------ render
  render() {
    this.primary = null;
    this.optionKeys = null;
    this.body.innerHTML = '';
    this.foot.innerHTML = '';
    this.renderHead();

    const item = this.current();
    if (!item) return this.finish();

    const r = {
      intro: () => this.viewIntro(item),
      flashcard: () => this.viewFlashcard(item),
      choice: () => this.viewChoice(item),
      match: () => this.viewMatch(item),
      recall: () => this.viewRecall(item),
      write: () => this.viewWrite(item),
      cloze: () => this.viewWrite(item),
      translate: () => this.viewWrite(item),
      compose: () => this.viewCompose(item)
    }[item.type];
    if (r) r(); else this.next();
  }

  langOf(item) { return item.dir === 'toTarget' ? item.card?.target_lang : item.card?.source_lang; }

  badge(item) {
    const c = item.card;
    return el('div', { class: 'study-tags' },
      el('span', { class: 'tag', text: LEVEL_NAME[item.level] || '' }),
      c?.set_title ? el('span', { class: 'tag ghost', text: c.set_title }) : null,
      item.requeued ? el('span', { class: 'tag warn', text: 'повтор' }) : null);
  }

  /** IPA from the textbook. Only ever shown with the answer, never with the
   *  prompt, where it would give the spelling away. */
  ipa(card) {
    return card?.transcription
      ? el('div', { class: 'ipa', text: `[${card.transcription}]` })
      : null;
  }

  speakBtn(text, lang) {
    if (!canSpeak()) return null;
    return el('button', { class: 'icon-btn speak', title: 'Произнести',
      onclick: (e) => { e.stopPropagation(); speak(text, lang); } }, '🔊');
  }

  // ---- new word preview
  viewIntro(item) {
    const c = item.card;
    this.body.append(
      this.badge(item),
      el('div', { class: 'card-face intro' },
        el('div', { class: 'label', text: 'Новое слово' }),
        el('div', { class: 'word big' }, fullTerm(c), this.speakBtn(fullTerm(c), c.target_lang)),
        this.ipa(c),
        el('div', { class: 'word-sub', text: c.translation }),
        c.plural ? el('div', { class: 'muted small', text: 'мн. ч.: ' + c.plural }) : null,
        c.example ? el('div', { class: 'example', text: c.example }) : null,
        c.example_translation ? el('div', { class: 'example muted', text: c.example_translation }) : null)
    );
    this.primary = () => this.next();
    this.foot.append(el('button', { class: 'btn primary wide', onclick: () => this.next() }, 'Дальше'));
  }

  // ---- flash card, graded by the learner
  viewFlashcard(item) {
    const c = item.card;
    const front = item.dir === 'toTarget' ? c.translation : fullTerm(c);
    const back = item.dir === 'toTarget' ? fullTerm(c) : c.translation;
    let flipped = false;
    const face = el('div', { class: 'card-face flip', onclick: () => { flipped = !flipped; paint(); } });
    const paint = () => {
      face.innerHTML = '';
      face.append(
        el('div', { class: 'label', text: flipped ? 'Ответ' : 'Вопрос' }),
        el('div', { class: 'word big' }, flipped ? back : front,
          flipped ? this.speakBtn(back, c.target_lang) : null),
        flipped ? this.ipa(c) : null,
        flipped && c.plural ? el('div', { class: 'muted small', text: 'мн. ч.: ' + c.plural }) : null,
        flipped && c.example ? el('div', { class: 'example', text: c.example }) : null,
        !flipped ? el('div', { class: 'hint muted', text: 'нажми, чтобы перевернуть' }) : null);
    };
    paint();
    this.body.append(this.badge(item), face);
    this.primary = () => { flipped = !flipped; paint(); };
    const answer = async (result) => {
      await this.record(item, result, { objective: false,
        errorType: result === 'wrong' ? 'unknown' : null });
      if (result === 'wrong') this.requeue(item);
      this.next();
    };
    this.foot.append(el('div', { class: 'answers three' },
      el('button', { class: 'btn bad', onclick: () => answer('wrong') }, '✗ Не знаю'),
      el('button', { class: 'btn mid', onclick: () => answer('minor') }, '↻ Учу'),
      el('button', { class: 'btn ok', onclick: () => answer('correct') }, '✓ Знаю')));
  }

  // ---- multiple choice
  viewChoice(item) {
    const c = item.card;
    this.body.append(
      this.badge(item),
      el('div', { class: 'prompt' }, item.prompt,
        item.dir === 'toSource' ? this.speakBtn(item.prompt, c.target_lang) : null));
    const box = el('div', { class: 'options' });
    const pick = async (btn, value) => {
      if (box.dataset.done) return;
      box.dataset.done = '1';
      const ok = value === item.answer;
      btn.classList.add(ok ? 'ok' : 'bad');
      if (!ok) {
        Array.from(box.children).find((b) => b.dataset.value === item.answer)?.classList.add('ok');
      }
      await this.record(item, ok ? 'correct' : 'wrong',
        { answer: value, errorType: ok ? null : 'unknown' });
      if (!ok) this.requeue(item);
      if (item.dir === 'toTarget') speak(item.answer, c.target_lang);
      this.showNext(ok ? 700 : 0);
    };
    this.optionKeys = [];
    item.options.forEach((opt) => {
      const b = el('button', { class: 'option', dataset: { value: opt },
        onclick: () => pick(b, opt) }, opt);
      this.optionKeys.push(() => pick(b, opt));
      box.append(b);
    });
    this.body.append(box);
  }

  // ---- matching pairs
  viewMatch(item) {
    this.body.append(el('div', { class: 'study-tags' }, el('span', { class: 'tag', text: 'Соедини пары' })));
    const grid = el('div', { class: 'match' });
    const leftCol = el('div', { class: 'match-col' });
    const rightCol = el('div', { class: 'match-col' });
    let selected = null;
    let left = 0;
    const total = item.pairs.length;

    const finishIfDone = () => { if (left >= total) this.showNext(500); };

    item.pairs.forEach((p) => {
      const b = el('button', { class: 'match-item', dataset: { id: p.id },
        onclick: () => {
          if (b.disabled) return;
          leftCol.querySelectorAll('.sel').forEach((x) => x.classList.remove('sel'));
          b.classList.add('sel'); selected = p;
        } }, p.left);
      leftCol.append(b);
    });
    item.rights.forEach((r) => {
      const b = el('button', { class: 'match-item', dataset: { id: r.id },
        onclick: async () => {
          if (b.disabled || !selected) return;
          const pair = selected;
          const leftBtn = leftCol.querySelector(`[data-id="${pair.id}"]`);
          // the id is what counts, but an item reading exactly like the right
          // answer is accepted too: the learner cannot tell two apart
          const hit = r.id === pair.id
            || normalize(r.text).toLowerCase() === normalize(pair.right).toLowerCase();
          if (hit) {
            b.disabled = true; leftBtn.disabled = true;
            b.classList.add('ok'); leftBtn.classList.add('ok'); leftBtn.classList.remove('sel');
            left++;
            selected = null;
            await this.record({ card: pair.card, level: 1, objective: true, answer: pair.right },
              'correct', { answer: r.text });
            finishIfDone();
          } else {
            b.classList.add('bad'); leftBtn.classList.add('bad');
            setTimeout(() => { b.classList.remove('bad'); leftBtn.classList.remove('bad', 'sel'); }, 500);
            selected = null;
            await this.record({ card: pair.card, level: 1, objective: true, answer: pair.right },
              'wrong', { answer: r.text, errorType: 'unknown' });
          }
        } }, r.text);
      rightCol.append(b);
    });
    grid.append(leftCol, rightCol);
    this.body.append(grid);
    this.foot.append(el('button', { class: 'btn ghost wide', onclick: () => this.next() }, 'Пропустить'));
  }

  // ---- active recall, graded by the learner (optionally spoken)
  viewRecall(item) {
    const c = item.card;
    this.body.append(
      this.badge(item),
      el('div', { class: 'prompt' }, item.prompt),
      el('div', { class: 'muted small centered', text: 'Скажи или вспомни ответ, потом проверь себя.' }));
    const reveal = el('div', { class: 'card-face reveal hidden' });
    this.body.append(reveal);

    const heard = el('div', { class: 'heard muted small centered' });
    if (canListen() && item.dir === 'toTarget') {
      const mic = el('button', { class: 'btn ghost', onclick: async () => {
        mic.textContent = '🎙 Слушаю…'; mic.disabled = true;
        try {
          const alts = await listen(c.target_lang);
          heard.textContent = 'Услышано: ' + alts[0];
          const res = checkAnswer(alts[0], [item.answer, c.term, ...(c.alt_answers || [])],
            { lang: c.target_lang, mode: 'learn' });
          show(res.result === 'wrong' ? null : res.result);
        } catch (e) {
          heard.textContent = 'Не расслышал, проверь себя сам.';
          show(null);
        }
        mic.textContent = '🎤 Сказать вслух'; mic.disabled = false;
      } }, '🎤 Сказать вслух');
      this.body.append(el('div', { class: 'centered' }, mic), heard);
    }

    const show = (suggest) => {
      reveal.classList.remove('hidden');
      reveal.innerHTML = '';
      reveal.append(
        el('div', { class: 'label', text: 'Правильный ответ' }),
        el('div', { class: 'word big' }, item.answer, this.speakBtn(item.answer, c.target_lang)),
        item.dir === 'toTarget' ? this.ipa(c) : null);
      this.foot.innerHTML = '';
      this.foot.append(el('div', { class: 'answers two' },
        el('button', { class: 'btn bad', onclick: () => grade('wrong') }, 'Не вспомнил'),
        el('button', { class: 'btn ok', onclick: () => grade('correct') }, 'Вспомнил')));
      if (suggest === 'minor') toast('Почти — проверь написание', 'warn');
      this.primary = null;
      if (item.dir === 'toTarget') speak(item.answer, c.target_lang);
    };

    const grade = async (result) => {
      await this.record(item, result, { objective: false,
        errorType: result === 'wrong' ? 'unknown' : null });
      if (result === 'wrong') this.requeue(item);
      this.next();
    };

    this.primary = () => show(null);
    this.foot.append(el('button', { class: 'btn primary wide', onclick: () => show(null) }, 'Показать ответ'));
  }

  // ---- written answer (level 3, and cloze / sentence translation at level 4)
  viewWrite(item) {
    const c = item.card;
    const lang = item.dir === 'toTarget' ? c.target_lang : c.source_lang;
    const label = item.dir === 'toTarget' ? (c.target_label || c.target_lang) : (c.source_label || c.source_lang);

    this.body.append(this.badge(item));
    if (item.type === 'cloze') {
      this.body.append(
        el('div', { class: 'prompt small-prompt', text: item.sentence }),
        el('div', { class: 'muted centered', text: item.prompt }));
    } else if (item.type === 'translate') {
      this.body.append(
        el('div', { class: 'muted small centered', text: 'Переведи предложение' }),
        el('div', { class: 'prompt small-prompt', text: item.prompt }));
    } else {
      this.body.append(
        el('div', { class: 'prompt' }, item.prompt,
          item.dir === 'toSource' ? this.speakBtn(item.prompt, c.target_lang) : null));
    }

    const input = el('input', { class: 'answer-input', type: 'text', autocomplete: 'off',
      autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
      placeholder: `Напиши на ${label}`, lang });
    const feedback = el('div', { class: 'feedback hidden' });
    const pad = this.charPad(input, lang);
    this.body.append(input, pad, feedback);
    setTimeout(() => input.focus(), 30);

    let graded = false;
    const lockInput = () => {
      input.disabled = true;
      pad.classList.add('hidden');   // its field is locked; the retry field brings its own
    };
    const submit = async () => {
      if (graded) return;
      const value = input.value.trim();
      if (!value) { input.focus(); return; }
      graded = true;
      lockInput();
      const res = checkAnswer(value, item.accepted || [item.answer],
        { lang, mode: this.exam ? 'exam' : 'learn' });
      this.showFeedback(feedback, res, value, item);
      await this.record(item, res.result, { answer: value, errorType: res.errorType });
      if (res.result !== 'correct' && !this.exam) this.requeue(item);
      if (item.dir === 'toTarget') speak(res.expected, c.target_lang);

      this.foot.innerHTML = '';
      // In learning mode a near miss has to be written out correctly before moving on.
      if (res.result === 'minor' && !this.exam) {
        const retry = el('input', { class: 'answer-input', type: 'text', autocomplete: 'off',
          spellcheck: 'false', placeholder: 'Напиши правильно', lang });
        feedback.append(retry, this.charPad(retry, lang));
        setTimeout(() => retry.focus(), 30);
        const done = () => {
          const ok = checkAnswer(retry.value, item.accepted || [item.answer], { lang, mode: 'exam' });
          if (ok.result === 'correct') { this.next(); }
          else { retry.classList.add('shake'); setTimeout(() => retry.classList.remove('shake'), 400); }
        };
        this.primary = done;
        this.foot.append(el('button', { class: 'btn primary wide', onclick: done }, 'Проверить и дальше'));
      } else {
        this.primary = () => this.next();
        this.foot.append(el('button', { class: 'btn primary wide', onclick: () => this.next() }, 'Дальше'));
      }
    };

    this.primary = submit;
    this.foot.append(
      el('div', { class: 'answers two' },
        el('button', { class: 'btn ghost', onclick: async () => {
          if (graded) return;
          graded = true; lockInput();
          const res = { result: 'wrong', errorType: 'unknown', expected: item.answer, hint: null };
          this.showFeedback(feedback, res, '', item);
          await this.record(item, 'wrong', { answer: '', errorType: 'unknown' });
          if (!this.exam) this.requeue(item);
          this.foot.innerHTML = '';
          this.primary = () => this.next();
          this.foot.append(el('button', { class: 'btn primary wide', onclick: () => this.next() }, 'Дальше'));
        } }, 'Не знаю'),
        el('button', { class: 'btn primary', onclick: submit }, 'Проверить')));
  }

  showFeedback(box, res, given, item) {
    box.classList.remove('hidden');
    box.className = 'feedback ' + (res.result === 'correct' ? 'ok' : res.result === 'minor' ? 'mid' : 'bad');
    box.innerHTML = '';
    const title = res.result === 'correct' ? '✓ Верно'
      : res.result === 'minor' ? '≈ Почти — ½ балла' : '✗ Неверно';
    box.append(el('div', { class: 'fb-title', text: title }));
    if (res.result !== 'correct') {
      box.append(el('div', { class: 'fb-expected' },
        el('span', { class: 'muted', text: 'Правильно: ' }), el('b', { text: res.expected })));
      if (given) {
        // a letter-by-letter diff only helps when the answer was close;
        // for a completely different word it is just noise
        box.append(res.result === 'minor'
          ? el('div', { class: 'fb-diff', html: 'Исправление: ' + diffHtml(given, res.expected) })
          : el('div', { class: 'muted small' }, 'Ты написал: ', el('b', { text: given })));
      }
      if (res.hint) box.append(el('div', { class: 'fb-hint', text: res.hint }));
      if (this.exam && res.errorType) {
        box.append(el('div', { class: 'muted small',
          text: res.result === 'minor'
            ? 'Засчитано полбалла: первая попытка в тесте решающая.'
            : 'Ошибка засчитана: первая попытка в тесте решающая.' }));
      }
    }
    const c = item.card;
    if (item.dir === 'toTarget' && c?.transcription) box.append(this.ipa(c));
    if (c?.plural) box.append(el('div', { class: 'muted small', text: 'мн. ч.: ' + c.plural }));
    if (c?.example && item.type !== 'cloze') {
      box.append(el('div', { class: 'example small', text: c.example }));
    }
  }

  /** Accent keys for the language being written. The set is fixed, so it
   *  never tells the learner which letter this particular answer needs. */
  charPad(input, lang) {
    const chars = SPECIAL_CHARS[lang] || [];
    if (!chars.length) return el('span');
    const pad = el('div', { class: 'charpad' });
    for (const ch of chars) {
      pad.append(el('button', { class: 'charkey', type: 'button', onclick: (e) => {
        e.preventDefault();
        const s = input.selectionStart ?? input.value.length;
        const t = input.selectionEnd ?? s;
        input.value = input.value.slice(0, s) + ch + input.value.slice(t);
        input.focus();
        input.setSelectionRange(s + ch.length, s + ch.length);
      } }, ch));
    }
    return pad;
  }

  // ---- build your own sentence (AI-checked when available)
  viewCompose(item) {
    const c = item.card;
    const lang = c.target_lang;
    this.body.append(
      this.badge(item),
      el('div', { class: 'muted small centered', text: 'Составь предложение со словом' }),
      el('div', { class: 'prompt' }, item.hintWord, this.speakBtn(item.hintWord, lang)),
      el('div', { class: 'muted small centered', text: c.translation }));
    const input = el('textarea', { class: 'answer-input area', rows: 3,
      placeholder: 'Твоё предложение…', lang, spellcheck: 'false' });
    const feedback = el('div', { class: 'feedback hidden' });
    this.body.append(input, this.charPad(input, lang), feedback);
    setTimeout(() => input.focus(), 30);

    const finishWith = async (result, errorType, hint, corrected, objective) => {
      feedback.classList.remove('hidden');
      feedback.className = 'feedback ' + (result === 'correct' ? 'ok' : result === 'minor' ? 'mid' : 'bad');
      feedback.innerHTML = '';
      feedback.append(el('div', { class: 'fb-title',
        text: result === 'correct' ? '✓ Хорошо'
          : result === 'minor' ? '≈ Нужно поправить — ½ балла' : '✗ Не засчитано' }));
      if (hint) feedback.append(el('div', { class: 'fb-hint', text: hint }));
      if (corrected) feedback.append(el('div', { class: 'fb-expected' },
        el('span', { class: 'muted', text: 'Исправленный вариант: ' }), el('b', { text: corrected })));
      await this.record(item, result, { answer: input.value.trim(), errorType, objective });
      this.foot.innerHTML = '';
      this.primary = () => this.next();
      this.foot.append(el('button', { class: 'btn primary wide', onclick: () => this.next() }, 'Дальше'));
    };

    const submit = async () => {
      const value = input.value.trim();
      if (!value) { input.focus(); return; }
      input.disabled = true;
      // the word itself has to be in there, whoever does the grading
      const used = value.toLowerCase().includes(c.term.toLowerCase().split(' ')[0]);
      if (!used) {
        return finishWith('wrong', 'usage', `В предложении нет слова «${item.hintWord}».`, null, true);
      }
      if (aiReady()) {
        this.foot.innerHTML = '';
        this.foot.append(el('div', { class: 'muted centered', text: 'Проверяю…' }));
        try {
          const r = await judgeSentence({ sentence: value, card: c,
            targetLabel: c.target_label || c.target_lang });
          return finishWith(r.result, r.errorType,
            r.unsure ? (r.hint ? r.hint + ' (проверь сам)' : 'Не уверен — проверь сам.') : r.hint,
            r.corrected, !r.unsure);
        } catch (e) {
          toast('ИИ недоступен, проверь себя сам', 'warn');
        }
      }
      // no AI: the learner judges their own sentence
      this.foot.innerHTML = '';
      this.foot.append(el('div', { class: 'answers two' },
        el('button', { class: 'btn bad', onclick: () => finishWith('wrong', 'usage', null, null, false) }, 'Не получилось'),
        el('button', { class: 'btn ok', onclick: () => finishWith('correct', null, null, null, false) }, 'Всё верно')));
      feedback.classList.remove('hidden');
      feedback.className = 'feedback mid';
      feedback.innerHTML = '';
      feedback.append(el('div', { class: 'fb-hint',
        text: 'Сравни с примерами из учебника и оцени себя честно.' }));
    };

    this.primary = submit;
    this.foot.append(el('button', { class: 'btn primary wide', onclick: submit }, 'Проверить'));
  }

  showNext(delay = 0) {
    this.primary = () => this.next();
    if (delay) {
      setTimeout(() => { if (this.current() === this.items[this.idx]) this.next(); }, delay);
    } else {
      this.foot.innerHTML = '';
      this.foot.append(el('button', { class: 'btn primary wide', onclick: () => this.next() }, 'Дальше'));
    }
  }

  // ------------------------------------------------------------------ finish
  finish() {
    this.destroy();
    const s = this.stats;
    const acc = s.total ? Math.round((s.points / s.total) * 100) : 0;
    this.body.innerHTML = '';
    this.foot.innerHTML = '';
    this.body.append(
      el('div', { class: 'done' },
        el('div', { class: 'big-emoji', text: acc >= 90 ? '🎉' : acc >= 70 ? '👍' : '💪' }),
        el('h2', { text: 'Готово' }),
        el('div', { class: 'result-grid' },
          stat('Ответов', s.total),
          stat('Баллы', `${fmtPoints(s.points)} из ${s.total} (${acc}%)`),
          stat('Верно', s.correct),
          s.minor ? stat('Почти (½ балла)', s.minor) : null,
          stat('Ошибок', s.wrong),
          s.written_total ? stat('Письменно',
            `${fmtPoints(s.written_correct)}/${s.written_total}`) : null),
        el('div', { class: 'muted', text: `Время: ${Math.floor(this.seconds / 60)} ${pluralRu(Math.floor(this.seconds / 60), 'минута', 'минуты', 'минут')}` }))
    );
    this.o.onFinish?.(this.stats, this.seconds);
  }
}

function stat(label, value) {
  return el('div', { class: 'stat' },
    el('div', { class: 'stat-v', text: String(value) }),
    el('div', { class: 'stat-l', text: label }));
}
