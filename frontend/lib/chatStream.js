// Real SSE client for the FastAPI backend (/api/chat).
// Parses text/event-stream and dispatches each event to onEvent.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function runChat({ messages, effort = 'med', threadId = null, attachments = [], onEvent, onError }) {
  let res;
  try {
    res = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, effort, thread_id: threadId, attachments }),
    });
  } catch (e) {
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
      onEvent?.(evt);
    }
  }
}
