// THE chat model. There is no picker any more: every AI-chat turn runs DeepSeek V4 Flash on
// Fireworks at MAX reasoning, and the two NVIDIA Nemotrons on OpenRouter exist only as the
// automatic fallback when Fireworks won't serve the turn (see FALLBACK_MODEL_IDS in
// app/api/aichat/route.ts).
//
// "max" is Fireworks' real top rung — probed live against deepseek-v4-flash: the accepted enum is
// none · low · medium · high · xhigh · max, and "minimal"/"adaptive" hard-400. Sending a level this
// provider rejects fails the WHOLE turn, which is why the value is pinned here rather than guessed.
export const DEFAULT_MODEL_ID = "deepseek-v4-flash";
export const DEFAULT_REASONING_EFFORT = "max";
