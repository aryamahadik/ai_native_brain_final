// The 3 OpenRouter chat models the picker can switch between. ids must match the server's
// CHAT_MODELS keys (server.py /api/chat/complete). The server transparently falls back through
// the other two on a pre-content error, so any pick answers even if one provider is temporarily down.

// `primary` models show at the top of the picker; the rest live under the "More models" expander.
export const CHAT_MODELS = [
  { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', desc: 'OpenRouter · paid · 1M · thinking', primary: true },
  { id: 'nemotron-3-ultra', label: 'Nemotron 3 Ultra 550B (free)', desc: 'OpenRouter · NVIDIA · 1M · thinking', primary: true },
  { id: 'nemotron-3-super', label: 'Nemotron 3 Super 120B (free)', desc: 'OpenRouter · NVIDIA · 1M · thinking', primary: true },
];

// Reasoning-effort options shown in the model picker (UI only for now — not wired).
export const EFFORT_LEVELS = [
  { id: 'low', label: 'Low', badge: 'Default' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'max', label: 'Max', info: true },
];

// Default to the paid DeepSeek V4 Flash. If it errors before emitting content, the server's chat
// fallback chain walks through Nemotron 3 Ultra → Super so the turn still answers.
export const DEFAULT_MODEL = 'deepseek-v4-flash';
