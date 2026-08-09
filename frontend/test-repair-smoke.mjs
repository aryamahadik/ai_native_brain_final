// Live smoke test #2: FULL-CONTEXT repair. Simulates the route's repairToolCall with the
// conversation attached (analyze_data's measured output) and checks the rebuilt build_report
// input is a COMPLETE narrative grounded in those numbers. NOT part of the app — delete after.
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import fs from "node:fs";
import path from "node:path";

const env = {};
for (const line of fs
  .readFileSync(path.join(process.cwd(), "..", ".env"), "utf8")
  .split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}

const provider = createOpenAICompatible({
  name: "deepinfra",
  baseURL: "https://api.deepinfra.com/v1",
  apiKey: env.DEEPINFRA_API_KEY,
  transformRequestBody: (body) => ({ ...body, reasoning_effort: "low" }),
});
const model = provider.chatModel("deepseek-ai/DeepSeek-V4-Flash-0731");

const schema = {
  type: "object",
  properties: {
    attachment_id: { type: "string" },
    narrative: {
      type: "object",
      properties: {
        title: { type: "string" },
        subtitle: { type: "string" },
        summary: { type: "string" },
        takeaways: { type: "array", maxItems: 5, items: { type: "string" } },
        tiles: {
          type: "array",
          items: {
            type: "object",
            properties: {
              value: { type: "string" },
              label: { type: "string" },
              delta: { type: "string" },
              status: { enum: ["critical", "serious", "good", "warning"] },
            },
            required: ["value", "label"],
          },
        },
        chart1: {
          type: "object",
          properties: { title: { type: "string" }, sub: { type: "string" }, note: { type: "string" } },
          required: ["title"],
        },
        chart2: {
          type: "object",
          properties: { title: { type: "string" }, sub: { type: "string" }, note: { type: "string" } },
          required: ["title"],
        },
        quotes_negative: {
          type: "array",
          items: {
            type: "object",
            properties: { rating: { type: "number" }, text: { type: "string" }, meta: { type: "string" } },
            required: ["text"],
          },
        },
        quotes_positive: {
          type: "array",
          items: {
            type: "object",
            properties: { rating: { type: "number" }, text: { type: "string" }, meta: { type: "string" } },
            required: ["text"],
          },
        },
        recommendations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              tag: { type: "string" },
              severity: { enum: ["critical", "serious", "warning"] },
              body: { type: "string" },
            },
            required: ["title", "body"],
          },
        },
        caveats: { type: "string" },
        footer: { type: "string" },
      },
      required: ["title"],
    },
    themes: { type: "object", additionalProperties: { type: "string" } },
    cohorts: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
  },
  required: ["narrative"],
};

// Simulated conversation: user ask + analyze_data tool result with MEASURED numbers.
const chatContext = [
  {
    role: "user",
    content: "I attached the Jiffy Shirts review scrape (98 reviews from smartcustomer.com). What are people actually saying about Jiffy Shirts? Make a nice report.",
  },
  {
    role: "assistant",
    content: [
      { type: "text", text: "I'll measure the review corpus first, then render a report.\n\nCalling analyze_data…" },
      {
        type: "tool-call",
        toolCallId: "call_abc123",
        toolName: "analyze_data",
        input: JSON.stringify({ attachment_id: "fil_98review", themes: { fit: "fit and sizing", print: "print quality", shipping: "shipping time", customer_service: "customer service" } }),
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_abc123",
        toolName: "analyze_data",
        input: {},
        output: {
          type: "json",
          value: {
            ok: true,
            total: 98,
            sources: "smartcustomer.com · scraped 08 Aug 2026",
            rating: { avg: 4.1, prev: 4.4, delta: "-0.3" },
            distribution: { "5": 52, "4": 21, "3": 9, "2": 6, "1": 10 },
            themes: {
              fit: { count: 14, sentiment: "mixed", quote: "The XL fits like a tent" },
              print_quality: { count: 33, sentiment: "positive", quote: "The DTF print survived 20 washes" },
              shipping: { count: 12, sentiment: "negative", quote: "Took 9 days to arrive" },
              customer_service: { count: 9, sentiment: "negative", quote: "Got no reply to my email" },
            },
          },
        },
      },
    ],
  },
  // The malformed build_report call — truncated mid-narrative (the real failure)
  {
    role: "assistant",
    content: [
      { type: "text", text: "The corpus is measured — 98 reviews, 4.1 average. Now rendering the report." },
      {
        type: "tool-call",
        toolCallId: "call_def456",
        toolName: "build_report",
        input: '{"narrative":{"title":"What customers are actually saying about Jiffy Shirts"',
      },
    ],
  },
];

const brokenCall = chatContext[3].content[1];
const errorMessage =
  'AI_TypeValidationError: Type validation failed: Value: {"narrative":{"title":"What customers are actually saying about Jiffy Shirts" is invalid. Expected object at `narrative` (end of JSON reached before object closed).';

const repairInstruction = [
  `The assistant emitted a tool call that failed validation for tool "${brokenCall.toolName}".`,
  "It was TRUNCATED mid-JSON — you must COMPLETE/REBUILD the full input the assistant",
  "intended, using the conversation (especially analyze_data's measured findings).",
  "Quote only numbers and counts that actually appear in the conversation; never",
  "invent statistics.",
  "",
  `Validation error: ${errorMessage}`,
  "",
  `The tool's expected input JSON Schema:`,
  JSON.stringify(schema),
  "",
  `The assistant's INVALID input (may be truncated):`,
  brokenCall.input,
  "",
  `Reply with ONLY the repaired call as a single JSON object in exactly this shape:`,
  `{"toolName": "build_report", "input": { ...complete fixed arguments... }}`,
  `"input" must strictly match the JSON Schema above — fill EVERY narrative field`,
  `(subtitle, summary, takeaways, tiles, chart1, chart2, quotes, recommendations,`,
  `caveats, footer, ...) the conversation supports.`,
].join("\n");

const t0 = Date.now();
// Mirror route.ts sanitizeRepairMessages exactly (the real step messages end on the
// assistant's UNRESOLVED tool-call part — generateText rejects that conversation).
const resolved = new Set();
for (const m of chatContext) {
  if (m.role !== "tool" || !Array.isArray(m.content)) continue;
  for (const p of m.content) if (p.type === "tool-result" && p.toolCallId) resolved.add(p.toolCallId);
}
const sanitized = [];
for (const m of chatContext) {
  if (!Array.isArray(m.content)) { sanitized.push(m); continue; }
  const content = m.content.filter((p) => p.type !== "tool-call" || resolved.has(p.toolCallId));
  if (content.length === 0) continue;
  sanitized.push({ ...m, content });
}
const { text } = await generateText({
  model,
  maxRetries: 2,
  system:
    "You are repairing an invalid assistant tool call. Reply with ONLY one JSON " +
    "object and nothing else — no code fences, no commentary, no explanation.",
  messages: sanitized.concat([{ role: "user", content: repairInstruction }]),
});
const cleaned = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
console.log("--- REPAIRED OUTPUT (first 1800 chars) ---");
console.log(cleaned.slice(0, 1800));
console.log("--- VERIFICATION ---");
try {
  const repaired = JSON.parse(cleaned);
  const ok =
    repaired && typeof repaired === "object" && repaired.toolName === "build_report" &&
    typeof repaired.input === "object" && repaired.input !== null;
  const n = repaired?.input?.narrative ?? {};
  console.log("shape ok:", ok);
  console.log("title:", n.title);
  console.log("subtitle:", n.subtitle);
  console.log("summary:", n.summary ? `present (${n.summary.length} chars)` : "MISSING");
  console.log("takeaways:", n.takeaways?.length ?? 0);
  console.log("tiles:", n.tiles?.length ?? 0, n.tiles?.map((t) => t.value).join(" | "));
  console.log("chart1:", n.chart1?.title ?? "MISSING");
  console.log("chart2:", n.chart2?.title ?? "MISSING");
  console.log("quotes_negative:", n.quotes_negative?.length ?? 0);
  console.log("quotes_positive:", n.quotes_positive?.length ?? 0);
  console.log("recommendations:", n.recommendations?.length ?? 0);
  console.log("caveats:", n.caveats ? `present (${n.caveats.length} chars)` : "MISSING");
  console.log("footer:", n.footer ?? "MISSING");
  const all = JSON.stringify(repaired.input);
  console.log("------- grounded-number spot checks -------");
  for (const needle of ["98", "4.1", "33", "52"]) {
    console.log(`contains "${needle}":`, all.includes(needle));
  }
  const complete = n.subtitle && n.tiles?.length >= 3 && n.chart1?.title && n.chart2?.title &&
    n.quotes_negative?.length >= 1 && n.recommendations?.length >= 1 && n.caveats;
  console.log("COMPLETE NARRATIVE (all key fields filled):", complete);
  if (!complete) process.exitCode = 1;
} catch (e) {
  console.log("FAILED TO PARSE:", e.message);
  process.exitCode = 1;
}
console.log(`(repair call took ${((Date.now() - t0) / 1000).toFixed(1)}s)`);