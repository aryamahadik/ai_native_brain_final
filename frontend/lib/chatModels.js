// The NVIDIA-hosted open models the chat bar can switch between. ids must match the
// server's CHAT_MODELS keys (server.py /api/chat/complete).

// `primary` models show at the top of the picker; the rest live under the "More models" expander.
export const CHAT_MODELS = [
  { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', desc: 'Most efficient for everyday tasks', primary: true },
  { id: 'glm-5.1', label: 'GLM 5.1', desc: 'Balanced for general use', primary: true },
  { id: 'kimi-k2.6', label: 'Kimi K2.6', desc: 'Most capable for complex tasks' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', desc: 'Fastest for quick answers' },
  { id: 'minimax-m3', label: 'MiniMax M3', desc: 'Largest context for long inputs' },
  { id: 'step-3.7-flash', label: 'Step 3.7 Flash', desc: '256K context · fast reasoning' },
  { id: 'gemma-4-31b', label: 'Gemma 4 31B (free)', desc: 'OpenRouter · Google · thinking + effort' },
  { id: 'nemotron-3-super', label: 'Nemotron 3 Super 120B (free)', desc: 'OpenRouter · NVIDIA · 1M · thinking', primary: true },
  { id: 'laguna-xs2', label: 'Laguna XS.2 (free)', desc: 'OpenRouter · Poolside · 256K · thinking' },
];

// Reasoning-effort options shown in the model picker (UI only for now — not wired).
export const EFFORT_LEVELS = [
  { id: 'low', label: 'Low', badge: 'Default' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'max', label: 'Max', info: true },
];

// Default to the working OpenRouter Nemotron: NVIDIA's `integrate.api.nvidia.com` endpoint (which serves
// gpt-oss/kimi/glm/minimax/step) is currently unreliable, so a new user gets a model that answers. The
// server ALSO transparently remaps any saved nvidia-provider pick onto Nemotron while NVIDIA is down
// (server.py _resolve_chat_model), so existing users' chats work too.
export const DEFAULT_MODEL = 'nemotron-3-super';
