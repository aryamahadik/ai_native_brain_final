// Client for the context-meter + prompt-registry endpoints (Claude-style token meter).
// Live token counts come from the server (Mistral tokenizer); the meter re-scales per model.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function fetchModelMeta() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/models`);
    if (!r.ok) return null;
    return await r.json();           // { models:[{id,label,thinks,context,reserve}], default, tokenizer }
  } catch { return null; }
}

export async function fetchTokenMeter(messages, model, threadId) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, model, thread_id: threadId || null }),
    });
    if (!r.ok) return null;
    return await r.json();           // { used, context, reserve, usable, free, pct, categories:[...] }
  } catch { return null; }
}

export async function fetchPrompts() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/prompts`);
    if (!r.ok) return null;
    return await r.json();           // { prompts:[{name,scope,tokens,chars,preview,text}], total_tokens }
  } catch { return null; }
}

// 1313 -> "1.3k", 1048576 -> "1M", 983293 -> "983k"
export function fmtTokens(n) {
  n = Number(n) || 0;
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 100_000 || n % 1_000 === 0 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return String(n);
}
