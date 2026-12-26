// Text to speech and (where the browser offers it) speech recognition.

const VOICE_TAG = { fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT',
                    en: 'en-GB', ru: 'ru-RU', pt: 'pt-PT' };

export function canSpeak() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speak(text, lang = 'fr') {
  if (!canSpeak() || !text) return;
  // strip the scaffolding we add to cards, it is not part of the word
  const clean = String(text)
    .replace(/\+\s*(Akk|Dat|Gen)\.?/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[…_]{2,}/g, ' ')
    .replace(/\s*\/\s*/g, ', ')
    .trim();
  if (!clean) return;
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = VOICE_TAG[lang] || lang;
  u.rate = 0.9;
  try {
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* some browsers refuse before a user gesture */ }
}

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

export function canListen() { return Boolean(SR); }

/** Resolves with the recognised text, or rejects. Caller shows the UI state. */
export function listen(lang = 'fr', { timeout = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!SR) return reject(new Error('no speech recognition'));
    const r = new SR();
    r.lang = VOICE_TAG[lang] || lang;
    r.interimResults = false;
    r.maxAlternatives = 3;
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; try { r.stop(); } catch {} reject(new Error('timeout')); } }, timeout);
    r.onresult = (e) => {
      if (done) return;
      done = true; clearTimeout(timer);
      resolve(Array.from(e.results[0]).map((a) => a.transcript.trim()));
    };
    r.onerror = (e) => { if (!done) { done = true; clearTimeout(timer); reject(new Error(e.error || 'speech error')); } };
    r.onend = () => { if (!done) { done = true; clearTimeout(timer); reject(new Error('no speech')); } };
    try { r.start(); } catch (e) { clearTimeout(timer); reject(e); }
  });
}
