// The platform's chat models (mirrors CHAT_MODELS in server.py):
//   deepseek-v4-flash → Fireworks (paid, default) · nemotron ultra/super → OpenRouter :free.
// Each entry carries the provider's ORIGINAL-COLOR brand mark (ModelLogo) and
// `efforts: true` for the Low/Med/High thinking picker; the selection is forwarded
// to /api/aichat as `config.modelName` / `config.reasoningEffort`.
import { ModelLogo } from "@/components/assistant-ui/model-logo";

export function docsModelOptions() {
  return [
    {
      id: "deepseek-v4-flash",
      name: "DeepSeek V4 Flash",
      description: "Fireworks · fast + caches",
      icon: <ModelLogo id="deepseek-v4-flash" />,
      efforts: true,
    },
    {
      id: "nemotron-3-ultra",
      name: "Nemotron 3 Ultra 550B",
      description: "OpenRouter · free",
      icon: <ModelLogo id="nemotron-3-ultra" />,
      efforts: true,
    },
    {
      id: "nemotron-3-super",
      name: "Nemotron 3 Super 120B",
      description: "OpenRouter · free",
      icon: <ModelLogo id="nemotron-3-super" />,
      efforts: true,
    },
  ];
}
