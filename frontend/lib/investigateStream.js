// Real SSE client for the read-path Investigator (/api/investigate).
// Streams stage / progress / note / final events from the KG reasoner.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function runInvestigation({ query, context = '', threadId = null, forceRoute = null, productId = null, displayText = null, signal, onEvent, onError }) {
  let res;
  try {
    res = await fetch(`${API_BASE}/api/investigate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // product_id (optional): the product the PM picked for this investigation in chat.
      // display_text (optional): what the persisted user turn should read (the product NAME), so the
      // thread shows their selection instead of re-printing the original question.
      body: JSON.stringify({ query, context, thread_id: threadId, force_route: forceRoute,
                             product_id: productId, display_text: displayText }),
      signal,                                  // user STOP button aborts the in-flight investigation
    });
  } catch (e) {
    if (signal?.aborted) return;               // intentional stop — not an error
    onError?.(`Could not reach backend at ${API_BASE} — is server.py running? (${e.message})`);
    return;
  }
  if (!res.ok || !res.body) {
    onError?.(`Backend returned HTTP ${res.status}`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let sawTerminal = false;   // a clean run ends with final / done / error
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
        if (evt.type === 'final' || evt.type === 'done' || evt.type === 'error') sawTerminal = true;
        // A throw in one handler must NOT kill the whole reader loop (which would freeze the UI
        // mid-investigation while the backend keeps streaming). Isolate each dispatch.
        try { onEvent?.(evt); } catch (e) { console.error('investigation onEvent error:', e); }
      }
    }
  } catch (e) {
    if (signal?.aborted) return;               // user STOP — quiet
    throw e;
  }
  // The backend closed the stream without a terminal event — the investigator crashed or was
  // killed mid-run. Surface it so the UI stops the "Thinking…" timer instead of ticking forever.
  if (!sawTerminal && !signal?.aborted) {
    onError?.('The investigation stopped unexpectedly before finishing (the backend stream closed). It may have hit a model timeout — please try again.');
  }
}

// Fetch one KG node's full detail for inline citation expansion (read-only).
export async function fetchNode(nodeId) {
  try {
    const r = await fetch(`${API_BASE}/api/graph/node/${encodeURIComponent(nodeId)}`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
