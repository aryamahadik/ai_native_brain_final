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
export const DEFAULT_REASONING_EFFORT = "max";
