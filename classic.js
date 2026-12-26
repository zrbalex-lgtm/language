(() => {
  const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  const state = {
    learner: localStorage.getItem('lang.learner') || '',
    topic: '',
    dir: localStorage.getItem('lang.dir') || 'de',
    newPerSession: Number(localStorage.getItem('lang.new') ?? 20),
    mode: localStorage.getItem('lang.mode') || 'learn',
    kind: localStorage.getItem('lang.kind') || 'word',   // word | phrase | rektion
    deck: [],      // cards for the current session
    idx: 0,
    shownDir: 'de',
    counts: { known: 0, learning: 0, wrong: 0 },
    knownTotal: 0,
    totalCards: 0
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
    $('modeSelect').value = state.mode;
    $('kindSelect').value = state.kind;
    $('newSelect').classList.toggle('hidden', state.mode !== 'learn');
    await loadTopics();
    await loadDeck();
  }

  async function loadTopics() {
    try {
      const topics = await rpc('lang_topic_list', { p_kind: state.kind });
      const sel = $('topicSelect');
      const total = topics.reduce((s, t) => s + Number(t.words), 0);
      sel.innerHTML = `<option value="">Все темы (${total})</option>` +
        topics.map((t) => `<option value="${esc(t.topic)}">${esc(t.topic)} (${t.words})</option>`).join('');
      const saved = localStorage.getItem('lang.topic.' + state.kind) || '';
      sel.value = topics.some((t) => t.topic === saved) ? saved : '';
      state.topic = sel.value;
    } catch (e) { showError(e); }
  }

  // Modes:
  //   learn - words in rotation ("learning") that are due + N new words (most frequent first); known words are skipped
  //   all   - every word of the topic, including known ones
  //   known - only words marked as known (to re-check them)
  async function loadDeck() {
    $('error').classList.add('hidden');
    try {
      const cards = await rpc('lang_deck', { p_learner: state.learner, p_topic: state.topic || null, p_kind: state.kind });
      const now = Date.now();
      let deck;
      if (state.mode === 'all') {
        deck = cards;
      } else if (state.mode === 'known') {
        deck = cards.filter((c) => c.known);
      } else {
        const due = cards.filter((c) => !c.is_new && !c.known && new Date(c.due_at).getTime() <= now);
        const fresh = cards
          .filter((c) => c.is_new)
          .sort((a, b) => (a.freq_rank ?? 1e9) - (b.freq_rank ?? 1e9));
        deck = due.concat(state.newPerSession < 0 ? fresh : fresh.slice(0, state.newPerSession));
      }
      state.deck = shuffle(deck);
      state.idx = 0;
      state.counts = { known: 0, learning: 0, wrong: 0 };
      state.totalCards = cards.length;
      state.knownTotal = cards.filter((c) => c.known).length;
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
    setAnswerEnabled(true);
  }

  function updateStats() {
    const left = Math.max(state.deck.length - state.idx, 0);
    const k = state.counts;
    $('stats').textContent = `Осталось: ${left} · ✓ ${k.known} · ↻ ${k.learning} · ✗ ${k.wrong}` +
      ` · Знаю ${state.knownTotal} из ${state.totalCards}`;
  }

  // Buttons stay active even before flipping: a known word can be skipped right away
  function setAnswerEnabled(on) {
    for (const id of ['btnWrong', 'btnLearn', 'btnRight']) $(id).disabled = !on;
  }

  function flip() {
    const card = $('card');
    card.classList.toggle('flipped');
  }

  // result: 'known' | 'learning' | 'wrong'
  async function answer(result) {
    const c = state.deck[state.idx];
    if (!c) return;
    setAnswerEnabled(false);
    state.counts[result]++;
    if (result === 'known' && !c.known) state.knownTotal++;
    if (result !== 'known' && c.known) state.knownTotal--;
    c.known = result === 'known';
    // "Don't know" cards come back at the end of the current session
    if (result === 'wrong') state.deck.push(c);
    state.idx++;
    render();
    try {
      await rpc('lang_review', { p_learner: state.learner, p_word_id: c.id, p_result: result });
    } catch (e) { showError(e); }
  }

  function speak() {
    const c = state.deck[state.idx];
    if (!c || !('speechSynthesis' in window)) return;
    const text = germanText(c).replace(/\+\s*(Akk|Dat)\.?/g, '').replace(/[…\/]/g, ' ');
    const u = new SpeechSynthesisUtterance(text);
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
    localStorage.setItem('lang.topic.' + state.kind, state.topic);
    loadDeck();
  });

  $('dirSelect').addEventListener('change', (e) => {
    state.dir = e.target.value;
    localStorage.setItem('lang.dir', state.dir);
    render();
  });

  $('newSelect').addEventListener('change', (e) => {
    state.newPerSession = Number(e.target.value);
    localStorage.setItem('lang.new', String(state.newPerSession));
    loadDeck();
  });

  $('kindSelect').addEventListener('change', async (e) => {
    state.kind = e.target.value;
    localStorage.setItem('lang.kind', state.kind);
    await loadTopics();
    await loadDeck();
  });

  $('modeSelect').addEventListener('change', (e) => {
    state.mode = e.target.value;
    localStorage.setItem('lang.mode', state.mode);
    $('newSelect').classList.toggle('hidden', state.mode !== 'learn');
    loadDeck();
  });

  $('card').addEventListener('click', flip);
  $('speakBtn').addEventListener('click', (e) => { e.stopPropagation(); speak(); });
  $('btnRight').addEventListener('click', () => answer('known'));
  $('btnLearn').addEventListener('click', () => answer('learning'));
  $('btnWrong').addEventListener('click', () => answer('wrong'));
  $('btnAgain').addEventListener('click', () => loadDeck());

  // Keyboard: space = flip, ← don't know, ↓ learning, → know, S = speak
  document.addEventListener('keydown', (e) => {
    if ($('main').classList.contains('hidden') || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); flip(); }
    else if (e.code === 'ArrowRight' && !$('btnRight').disabled) answer('known');
    else if (e.code === 'ArrowDown' && !$('btnLearn').disabled) { e.preventDefault(); answer('learning'); }
    else if (e.code === 'ArrowLeft' && !$('btnWrong').disabled) answer('wrong');
    else if (e.code === 'KeyS') speak();
  });

  // ---------- Start ----------
  if (state.learner) showMain(); else showLogin();
})();
