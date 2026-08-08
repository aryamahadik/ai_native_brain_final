// THE chat model. There is no picker any more: every AI-chat turn runs DeepSeek V4 Flash 0731 on
// the PRIMARY gateway (DeepInfra — see PRIMARY_PROVIDER in app/api/aichat/route.ts, mirroring
// brain/provider.py) at MAX reasoning, and the two NVIDIA Nemotrons on OpenRouter exist only as the
// automatic fallback when the primary won't serve the turn (see FALLBACK_MODEL_IDS there).
//
// "max" is the real top rung on both gateways — probed live: the accepted enum is
// none · low · medium · high · xhigh · max. Fireworks hard-400s "minimal"/"adaptive"; DeepInfra
// accepts any string and ignores the invalid ones SILENTLY. Either way a level the provider does
// not honour is wrong, which is why the value is pinned here rather than guessed.
export const DEFAULT_MODEL_ID = "deepseek-v4-flash";
/* ⚠️ LOW, NOT MAX — and this is a measured choice, not a downgrade.
   §0bx probed this exact provider+model and found the RUNGS ARE NOISE: low/medium/high/max produce
   overlapping, non-monotonic amounts of thinking, and ON-vs-OFF is the only control that reliably
   changes anything. So "max" bought no measurable quality — it only bought TOKENS. Measured on the
   real dashboard turn, reasoning alone was 19,319 characters, ~27% of the whole generation, on a
   request that was already taking 24 minutes and timing out before it could finish.
   Thinking is still ON, which is the part that matters. Set this back to "max" if a future model
   actually honours the ladder. */
export const DEFAULT_REASONING_EFFORT = "low";
