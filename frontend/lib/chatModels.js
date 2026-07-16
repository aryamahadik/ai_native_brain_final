// The 3 chat models the picker can switch between. ids must match the server's CHAT_MODELS keys
// (server.py /api/chat/complete). DeepSeek (the primary) is served by FIREWORKS; the two Nemotrons
// are the OpenRouter fallbacks. The server transparently falls back through the other two on a
// pre-content error, so any pick answers even if one provider is temporarily down.

// `primary` models show at the top of the picker; the rest live under the "More models" expander.
export const CHAT_MODELS = [
  { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', desc: 'Fireworks · paid · 1M · thinking', primary: true },
  { id: 'nemotron-3-ultra', label: 'Nemotron 3 Ultra 550B (free)', desc: 'OpenRouter · NVIDIA · 1M · thinking', primary: true },
  { id: 'nemotron-3-super', label: 'Nemotron 3 Super 120B (free)', desc: 'OpenRouter · NVIDIA · 1M · thinking', primary: true },
];

// Reasoning-effort options the picker CAN show. The rungs a given model actually offers come from the
// SERVER (`/api/chat/models` → caps.levels), and this list is only the label/order lookup — a rung the
// server doesn't list is never rendered. That matters: the two providers have DIFFERENT ladders.
//   • DeepSeek (Fireworks): low · medium · high · xhigh · max  — NO 'minimal' (Fireworks hard-400s it).
//   • Nemotron ×2 (OpenRouter): all six, incl. 'minimal'.
// Server-side truth: server.py `THINKING_CAPS` / `_FIREWORKS_EFFORTS` / `_OPENROUTER_EFFORTS` — keep the
// ids here in sync (an id not in THINKING_CAPS[model].levels is filtered by _apply_thinking and falls
// back to that model's default level, so a stale id degrades safely rather than erroring).
//
// Measured live per provider (reasoning chars on one fixed prompt):
//   Fireworks/deepseek — none 0 · low 1450 · medium 1388 · high 1222 · xhigh 1649 · max 2009. The ENDS
//     of the scale are what move: xhigh/max climb clearly, while low/medium/high sit within noise of
//     each other. OFF is exact (0).
//   OpenRouter/nemotron — `effort` is inert there, so the server maps each rung to a reasoning TOKEN
//     BUDGET (`reasoning.max_tokens`), which those models honor. See server.py `_EFFORT_BUDGET`.
export const EFFORT_LEVELS = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High', badge: 'Default' },
  { id: 'xhigh', label: 'X-High' },
  { id: 'max', label: 'Max', info: true },
];

// FALLBACK capability — used when /api/chat/models hasn't answered yet (or at all).
//
// THE BUG THIS FIXES ("only 3 options and I can't turn thinking off"): the meta is fetched ONCE on
// mount with no retry (`fetchModelMeta().then(d => d && setModelMeta(d))`), and `fetchModelMeta`
// swallows every failure into `null`. So a single miss — the dev server hot-reloading mid-fetch (it
// watches the whole repo and reloads constantly), a 401 during boot, any blip — left `models`
// undefined FOREVER, and ChatView's old default was `{can_off:false, levels:[], always_on:true}`:
// a picker with NO toggle and NO effort levels that claimed the model "always reasons". A failed
// network call silently removed the controls rather than degrading to them.
// This mirrors the DEFAULT model (DeepSeek on Fireworks) — every value probed live against the API.
// It deliberately OMITS 'minimal': Fireworks hard-400s that rung, so a blind fallback listing it could
// offer the user a level that fails. The Nemotron fallbacks do support 'minimal' and advertise it via
// the server's caps, which still WIN whenever the meta arrives; this only covers the gap.
export const FALLBACK_THINKING = {
  can_off: true,
  levels: ['low', 'medium', 'high', 'xhigh', 'max'],
  always_on: false,
  default_on: true,
  default_level: 'high',
};

// Default to the paid DeepSeek V4 Flash on Fireworks. If it errors before emitting content, the
// server's chat fallback chain walks through Nemotron 3 Ultra → Super (OpenRouter) so the turn
// still answers — the fallback provider is deliberately different from the primary's.
export const DEFAULT_MODEL = 'deepseek-v4-flash';
