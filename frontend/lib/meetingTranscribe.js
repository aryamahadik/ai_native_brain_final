// Per-participant browser speech-to-text for meeting captions/transcripts. Each participant transcribes
// THEIR OWN microphone locally via the Web Speech API (free, no infra, real speaker attribution), then
// publishes finalized utterances over the LiveKit data channel (live captions) + POSTs them to the
// backend buffer (the saved transcript). Chrome/Edge support it well; elsewhere it degrades gracefully
// (speechSupported() === false → the room still works, just no captions/transcript from that client).

export function speechSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

// createTranscriber({ onFinal(text), onInterim(text), lang }) → { start(), stop() } | null if unsupported.
// Continuous: auto-restarts when the engine ends (it stops on silence) until stop() is called. A
// permission/service-denied error stops permanently (no point retrying). Never throws.
export function createTranscriber({ onFinal, onInterim, lang = 'en-US' } = {}) {
  const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
  if (!SR) return null;

  let rec = null;
  let running = false;
  let stopped = false;

  const start = () => {
    if (running || stopped) return;
    try {
      rec = new SR();
    } catch {
      return;
    }
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;

    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = ((r[0] && r[0].transcript) || '').trim();
        if (!t) continue;
        if (r.isFinal) {
          if (onFinal) { try { onFinal(t); } catch { /* ignore */ } }
        } else {
          interim += t + ' ';
        }
      }
      const iv = interim.trim();
      if (iv && onInterim) { try { onInterim(iv); } catch { /* ignore */ } }
    };

    rec.onerror = (e) => {
      // not-allowed / service-not-allowed = the user denied the mic or the engine is unavailable → give up.
      // no-speech / aborted / network = transient → let onend restart.
      const err = e && e.error;
      if (err === 'not-allowed' || err === 'service-not-allowed') stopped = true;
    };

    rec.onend = () => {
      running = false;
      if (stopped) return;
      // restart to keep continuous capture alive (the engine ends itself on pauses)
      try { rec.start(); running = true; } catch { /* will retry on next tick */ }
    };

    try { rec.start(); running = true; } catch { running = false; }
  };

  const stop = () => {
    stopped = true;
    running = false;
    try { if (rec) { rec.onend = null; rec.stop(); } } catch { /* ignore */ }
    rec = null;
  };

  return { start, stop };
}

export default { speechSupported, createTranscriber };
