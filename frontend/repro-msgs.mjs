import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import fs from "node:fs";
const root = fs.readFileSync("../.env", "utf8").split("\n").reduce((a, l) => { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) a[m[1]] = m[2].trim(); return a; }, {});
const provider = createOpenAICompatible({ name: "deepinfra", baseURL: "https://api.deepinfra.com/v1", apiKey: root.DEEPINFRA_API_KEY });
const model = provider.chatModel("deepseek-ai/DeepSeek-V4-Flash-0731");
const msgs = [
  { role: "user", content: "hi" },
  { role: "assistant", content: [{ type: "text", text: "ok" }, { type: "tool-call", toolCallId: "c1", toolName: "foo", input: "{}" }] },
  { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "foo", input: {}, output: { ok: true } }] },
  { role: "user", content: "now what?" },
];
try {
  const r = await generateText({ model, messages: msgs, maxOutputTokens: 8 });
  console.log("OK:", r.text);
} catch (e) {
  console.log("ERR NAME:", e?.name);
  console.log("ERR MSG:", e?.message);
  console.log("CAUSE:", e?.cause?.message);
}
