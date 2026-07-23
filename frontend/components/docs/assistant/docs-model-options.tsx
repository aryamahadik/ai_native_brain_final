// The platform's chat models (mirrors CHAT_MODELS in server.py):
//   deepseek-v4-flash → Fireworks (paid, default) · nemotron ultra/super → OpenRouter :free.
// Each entry carries the provider's ORIGINAL-COLOR brand mark (ModelLogo) and its REAL
// reasoning-effort ladder; the selection is forwarded to /api/aichat as
// `config.modelName` / `config.reasoningEffort`.
//
// The two providers do NOT accept the same ladder (measured against the live APIs):
//   · Fireworks (deepseek) — top-level `reasoning_effort` string, enum
//     none·low·medium·high·xhigh·max. "minimal" is REJECTED with a 400, so it is NOT offered.
//   · OpenRouter (nemotron) — maps the same string onto `reasoning.effort` and additionally
//     accepts "minimal". "none" turns reasoning off entirely on all three models.
// Offering a level the provider rejects would 400 the whole turn — hence per-model lists.
import { ModelLogo } from "@/components/assistant-ui/model-logo";

const FIREWORKS_EFFORTS = [
  { id: "none", name: "Off" },
  { id: "low", name: "Low" },
  { id: "medium", name: "Med" },
  { id: "high", name: "High" },
  { id: "xhigh", name: "X-High" },
  { id: "max", name: "Max" },
];

const OPENROUTER_EFFORTS = [
  { id: "none", name: "Off" },
  { id: "minimal", name: "Min" },
  { id: "low", name: "Low" },
  { id: "medium", name: "Med" },
  { id: "high", name: "High" },
  { id: "xhigh", name: "X-High" },
  { id: "max", name: "Max" },
];

export function docsModelOptions() {
  return [
    {
      id: "deepseek-v4-flash",
      name: "DeepSeek V4 Flash",
      description: "Fireworks · fast + caches",
      icon: <ModelLogo id="deepseek-v4-flash" />,
      efforts: FIREWORKS_EFFORTS,
    },
    {
      id: "nemotron-3-ultra",
      name: "Nemotron 3 Ultra 550B",
      description: "OpenRouter · free",
      icon: <ModelLogo id="nemotron-3-ultra" />,
      efforts: OPENROUTER_EFFORTS,
    },
    {
      id: "nemotron-3-super",
      name: "Nemotron 3 Super 120B",
      description: "OpenRouter · free",
      icon: <ModelLogo id="nemotron-3-super" />,
      efforts: OPENROUTER_EFFORTS,
    },
  ];
}
