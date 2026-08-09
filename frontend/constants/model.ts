// THE chat model. There is no picker any more: every AI-chat turn runs DeepSeek V4 Flash 0731 on
// the PRIMARY gateway (DeepInfra — see PRIMARY_PROVIDER in app/api/aichat/route.ts, mirroring
// brain/provider.py). SINGLE-MODEL BRAIN (2026-08-09): FALLBACK_MODEL_IDS is empty — a failed turn
// retries the SAME model and never swaps provider/model (the nemotron family was removed).
//
// "max" is the real top rung on both gateways — probed live: the accepted enum is
// none · low · medium · high · xhigh · max. Fireworks hard-400s "minimal"/"adaptive"; DeepInfra
// accepts any string and ignores the invalid ones SILENTLY. Either way a level the provider does
// not honour is wrong, which is why the value is pinned here rather than guessed.
export const DEFAULT_MODEL_ID = "deepseek-v4-flash";
/* ⚠️ "max" — the user's explicit choice (2026-08-09): max thinking by default.
   VERIFIED what DeepInfra supports before pinning it: their own OpenAPI documents the
   reasoning_effort enum for reasoning models as
     ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
   and live probes on this exact model (deepseek-ai/DeepSeek-V4-Flash-0731) confirmed every
   rung is ACCEPTED (no 400) and the ladder is REAL on substantive prompts — measured
   reasoning chars: low≈3,186 · medium≈3,411 · high≈6,813 · xhigh≈5,139 · max≈6,480, i.e.
   max runs ≈2x the thinking of low. Tool calling is unaffected by the rung: the agentic
   loop emitted and executed a real tool call at "max" (stream opened in ~1.4s; the extra
   time is the thinking itself, which is exactly what the user asked for).
   KNOWN cost (deliberate): thinking streams BEFORE visible text, so a chat-length turn's
   first byte is ~19s at max vs ~0.5s at "none" — that is the price of max thinking on this
   provider right now, measured 2026-08-09 with the same buildModel path used in production. */
export const DEFAULT_REASONING_EFFORT = "max";
