(() => {
  const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  const state = {
    learner: localStorage.getItem('lang.learner') || '',
    topic: localStorage.getItem('lang.topic') || '',
    dir: localStorage.getItem('lang.dir') || 'de',
    newPerSession: Number(localStorage.getItem('lang.new') ?? 20),
    deck: [],      // cards for the current session
    idx: 0,
    shownDir: 'de',
    answered: 0,
    right: 0
  };

  // ---------- Supabase RPC ----------
  async function rpc(name, body = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
    return res.json();
  }

  function showError(e) {
    console.error(e);
    $('error').textContent = 'Ошибка: ' + (e.message || e);
    $('error').classList.remove('hidden');
  }

  // ---------- Helpers ----------
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // German word with colored article, e.g. "der Hund"
  function germanHtml(c) {
    return c.article ? `<span class="art-${c.article}">${c.article}</span> ${esc(c.de)}` : esc(c.de);
  }

  function germanText(c) {
    return c.article ? `${c.article} ${c.de}` : c.de;
  }

  // ---------- Screens ----------
  function showLogin() {
    $('login').classList.remove('hidden');
    $('main').classList.add('hidden');
    $('learnerInput').value = state.learner;
    $('learnerInput').focus();
  }

  async function showMain() {
    $('login').classList.add('hidden');
    $('main').classList.remove('hidden');
    $('switchLearner').textContent = '👤 ' + state.learner;
    $('dirSelect').value = state.dir;
    $('newSelect').value = String(state.newPerSession);
    await loadTopics();
    await loadDeck(false);
  }

  async function loadTopics() {
    try {
      const topics = await rpc('lang_topics');
      const sel = $('topicSelect');
      const total = topics.reduce((s, t) => s + Number(t.words), 0);
      sel.innerHTML = `<option value="">Все темы (${total})</option>` +
        topics.map((t) => `<option value="${esc(t.topic)}">${esc(t.topic)} (${t.words})</option>`).join('');
      sel.value = topics.some((t) => t.topic === state.topic) ? state.topic : '';
      state.topic = sel.value;
    } catch (e) { showError(e); }
  }

  // all=false: due reviews + N new words (most frequent first); all=true: every already seen card
  async function loadDeck(all) {
    $('error').classList.add('hidden');
    try {
      const cards = await rpc('lang_cards', { p_learner: state.learner, p_topic: state.topic || null });
      const now = Date.now();
      const seen = cards.filter((c) => !c.is_new);
      let deck;
      if (all) {
        deck = seen.length ? seen : cards.filter((c) => c.is_new).slice(0, state.newPerSession || 20);
      } else {
        const due = seen.filter((c) => new Date(c.due_at).getTime() <= now);
        const fresh = cards
          .filter((c) => c.is_new)
          .sort((a, b) => (a.freq_rank ?? 1e9) - (b.freq_rank ?? 1e9))
          .slice(0, state.newPerSession);
        deck = due.concat(fresh);
      }
      state.deck = shuffle(deck);
      state.idx = 0;
      state.answered = 0;
      state.right = 0;
      state.totalCards = cards.length;
      render();
    } catch (e) { showError(e); }
  }

  function render() {
    const card = $('card');
    card.classList.remove('flipped');
    const c = state.deck[state.idx];
    const finished = !c;

    $('done').classList.toggle('hidden', !finished);
    $('cardWrap').classList.toggle('hidden', finished);
    $('answerBtns').classList.toggle('hidden', finished);
    updateStats();
    if (finished) return;

    const dir = state.dir === 'mix' ? (Math.random() < 0.5 ? 'de' : 'ru') : state.dir;
    state.shownDir = dir;

    const front = card.querySelector('.front');
    const back = card.querySelector('.back');
    front.className = 'face front';
    back.className = 'face back';
    if (c.article) {
      // Article color frame only on the German side
      (dir === 'de' ? front : back).classList.add(c.article);
    }

    const extra = [];
    if (c.plural) extra.push(`мн.ч.: ${esc(c.plural)}`);
    if (c.example_de) extra.push(`<span class="ex">${esc(c.example_de)}</span>`);
    if (c.example_ru) extra.push(esc(c.example_ru));

    if (dir === 'de') {
      $('frontLabel').textContent = 'Deutsch';
      $('frontWord').innerHTML = germanHtml(c);
      $('backLabel').textContent = 'Русский';
      $('backWord').textContent = c.ru;
    } else {
      $('frontLabel').textContent = 'Русский';
      $('frontWord').textContent = c.ru;
      $('backLabel').textContent = 'Deutsch';
      $('backWord').innerHTML = germanHtml(c);
    }
    $('backExtra').innerHTML = extra.join('<br>');
    setAnswerEnabled(false);
  }

  function updateStats() {
    const left = Math.max(state.deck.length - state.idx, 0);
    $('stats').textContent = `Осталось: ${left} · Верно: ${state.right}/${state.answered} · Всего слов: ${state.totalCards ?? 0}`;
  }

  function setAnswerEnabled(on) {
    $('btnWrong').disabled = !on;
    $('btnRight').disabled = !on;
  }

  function flip() {
    const card = $('card');
    card.classList.toggle('flipped');
    // Answer only after the card was revealed once
    if (card.classList.contains('flipped')) setAnswerEnabled(true);
  }

  async function answer(correct) {
    const c = state.deck[state.idx];
    if (!c) return;
    setAnswerEnabled(false);
    state.answered++;
    if (correct) state.right++;
    // Wrong cards come back at the end of the current session
    else state.deck.push(c);
    state.idx++;
    render();
    try {
      await rpc('lang_review', { p_learner: state.learner, p_word_id: c.id, p_correct: correct });
    } catch (e) { showError(e); }
  }

  function speak() {
    const c = state.deck[state.idx];
    if (!c || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(germanText(c));
    u.lang = 'de-DE';
    u.rate = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  // ---------- Events ----------
  $('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('learnerInput').value.trim();
    if (!name) return;
    state.learner = name;
    localStorage.setItem('lang.learner', name);
    showMain();
  });

  $('switchLearner').addEventListener('click', showLogin);

  $('topicSelect').addEventListener('change', (e) => {
    state.topic = e.target.value;
    localStorage.setItem('lang.topic', state.topic);
    loadDeck(false);
  });

  $('dirSelect').addEventListener('change', (e) => {
    state.dir = e.target.value;
    localStorage.setItem('lang.dir', state.dir);
    render();
  });

  $('newSelect').addEventListener('change', (e) => {
    state.newPerSession = Number(e.target.value);
    localStorage.setItem('lang.new', String(state.newPerSession));
    loadDeck(false);
  });

  $('card').addEventListener('click', flip);
  $('speakBtn').addEventListener('click', (e) => { e.stopPropagation(); speak(); });
  $('btnRight').addEventListener('click', () => answer(true));
  $('btnWrong').addEventListener('click', () => answer(false));
  $('btnAgain').addEventListener('click', () => loadDeck(true));

  // Keyboard: space = flip, arrows = answer, S = speak
  document.addEventListener('keydown', (e) => {
    if ($('main').classList.contains('hidden') || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); flip(); }
    else if (e.code === 'ArrowRight' && !$('btnRight').disabled) answer(true);
    else if (e.code === 'ArrowLeft' && !$('btnWrong').disabled) answer(false);
    else if (e.code === 'KeyS') speak();
  });

  // ---------- Start ----------
  if (state.learner) showMain(); else showLogin();
})();
