// Streaming client for the NVIDIA-backed chat completion (/api/chat/complete).
// Parses the SSE stream and dispatches live reasoning + answer deltas. The model is
// picked in the UI; no Anthropic, no paid API (NVIDIA's free integrate endpoint).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function streamChat({ messages, model, threadId, deep = false, thinking = null, effort = null, forceLane = null, signal, onStart, onReasoning, onRouteThought, onContent, onStep, onRoute, onWidget, onElicit, onCitations, onMetric, onInvEvent, onModelUsed, onError, onDone }) {
  let finished = false;
  const finish = () => { if (!finished) { finished = true; onDone?.(); } };
  const aborted = () => signal?.aborted;

  let res;
  try {
    res = await fetch(`${API_BASE}/api/chat/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, model, thread_id: threadId || null, deep: !!deep, thinking, effort, force_lane: forceLane }),
      signal,                                  // user STOP button aborts the in-flight request
    });
  } catch (e) {
    if (aborted()) { finish(); return; }       // intentional stop — not an error
    onError?.(`Could not reach the backend — is server.py running? (${e.message})`);
    finish();
    return;
  }
  if (!res.ok || !res.body) {
    onError?.(`Backend returned HTTP ${res.status}`);
    finish();
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() ?? '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        let evt;
        try { evt = JSON.parse(payload); } catch { continue; }
        if (evt.type === 'start') onStart?.(evt);   // pass the WHOLE start event (carries is_code for the agent/code lane)
        else if (evt.type === 'reasoning') onReasoning?.(evt.delta);
        else if (evt.type === 'route_thought') onRouteThought?.(evt.delta);   // router's decision — shown before the timeline
        else if (evt.type === 'content') onContent?.(evt.delta);
        else if (evt.type === 'step') onStep?.(evt.step);
        else if (evt.type === 'route') onRoute?.(evt);   // router escalated (e.g. → investigation)
        else if (evt.type === 'widget') onWidget?.(evt.widget);   // model-authored dashboard (full payload, upsert by id)
        else if (evt.type === 'elicit') onElicit?.(evt.elicit);   // tappable option cards (full payload, single-use)
        else if (evt.type === 'citations') onCitations?.(evt.citations);   // ordered web citation set ([n] → lean source chips)
        else if (evt.type === 'metric_derived') onMetric?.(evt.metric);   // north-star metric from an in-loop deep_investigate
        else if (evt.type === 'inv_event') onInvEvent?.(evt.event);   // raw RJR event from the in-loop deep_investigate → rich view inline
        else if (evt.type === 'model_used') onModelUsed?.(evt);   // primary model unavailable → fallback attribution note
        else if (evt.type === 'error') onError?.(evt.message);
        else if (evt.type === 'done') finish();
      }
    }
  } catch (e) {
    if (!aborted()) onError?.(`Stream interrupted (${e.message})`);  // quiet on user STOP
  }
  finish();
}
