// The NVIDIA-hosted open models the chat bar can switch between. ids must match the
// server's CHAT_MODELS keys (server.py /api/chat/complete).

export const CHAT_MODELS = [
  { id: 'gpt-oss-120b', label: 'GPT-OSS 120B' },
  { id: 'kimi-k2.6', label: 'Kimi K2.6' },
  { id: 'glm-5.1', label: 'GLM 5.1' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
  { id: 'minimax-m3', label: 'MiniMax M3' },
];

export const DEFAULT_MODEL = CHAT_MODELS[0].id;
