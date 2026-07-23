import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
} from "ai";
import fs from "node:fs";
import path from "node:path";

// AI-chat backend for the ported assistant-ui section. The client
// (AssistantChatTransport) POSTs { messages, config: { modelName, reasoningEffort } };
// the model registry mirrors CHAT_MODELS in server.py (§0aw):
//   deepseek-v4-flash → Fireworks (paid, default) · nemotron ultra/super → OpenRouter :free.
export const maxDuration = 300;

type ProviderName = "fireworks" | "openrouter";

const CHAT_MODELS: Record<string, { provider: ProviderName; id: string }> = {
  "deepseek-v4-flash": {
    provider: "fireworks",
    id: "accounts/fireworks/models/deepseek-v4-flash",
  },
  "nemotron-3-ultra": {
    provider: "openrouter",
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
  },
  "nemotron-3-super": {
    provider: "openrouter",
    id: "nvidia/nemotron-3-super-120b-a12b:free",
  },
};
const DEFAULT_MODEL = "deepseek-v4-flash";

const PROVIDERS: Record<ProviderName, { baseURL: string; keyEnv: string }> = {
  fireworks: {
    baseURL: "https://api.fireworks.ai/inference/v1",
    keyEnv: "FIREWORKS_API_KEY",
  },
  openrouter: {
    baseURL: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
  },
};

// Both providers accept the OpenAI-style top-level `reasoning_effort` string
// (Fireworks' real enum: none·low·medium·high·xhigh·max — §0aw; OpenRouter maps it
// to reasoning.effort). The UI's effort picker sends low/medium/high.
const EFFORTS = new Set(["none", "low", "medium", "high", "xhigh", "max"]);

// The API keys live in the repo-root .env (the backend's env file). Next.js only
// loads frontend/.env*, so fall back to parsing the parent .env once per process.
let rootEnv: Record<string, string> | null = null;
function envKey(name: string): string | undefined {
  const direct = process.env[name];
  if (direct) return direct;
  if (!rootEnv) {
    rootEnv = {};
    for (const file of [
      path.join(process.cwd(), "..", ".env"),
      path.join(process.cwd(), ".env"),
    ]) {
      try {
        const raw = fs.readFileSync(file, "utf8");
        for (const line of raw.split("\n")) {
          const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
          if (m && !(m[1] in rootEnv)) {
            rootEnv[m[1]] = m[2].replace(/^["']|["']$/g, "");
          }
        }
        break; // first readable file wins
      } catch {
        /* keep looking */
      }
    }
  }
  return rootEnv[name];
}

/* ── HARDCODED CHAIN-OF-THOUGHT + TOOL-CALL DEMO ─────────────────────────────
   Typing exactly "tool" (or "tools" / "/tool" / "tool demo") streams a SCRIPTED
   turn through the real UI-message protocol, so the full assistant-ui pipeline
   fires exactly as it would with live tools:
     reasoning (streamed) → 3 consecutive tool calls (input streamed delta-by-delta,
     a visible RUNNING gap, then the result) → a short second reasoning → the final
     markdown answer.
   The frontend needs NOTHING special — base.tsx's GroupedParts already renders
   reasoning groups (collapsible "Thinking"), tool groups ("3 tool calls",
   collapsible) and per-call ToolFallback cards (args + result). This block is the
   scripted PRODUCER those components have been waiting for; delete it (and the
   trigger check in POST) once real tools are wired. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function lastUserText(messages: unknown[]): string {
  const last = [...(messages as { role?: string; parts?: { type?: string; text?: string }[] }[])]
    .reverse()
    .find((m) => m?.role === "user");
  return (last?.parts ?? [])
    .filter((p) => p?.type === "text")
    .map((p) => p.text ?? "")
    .join(" ")
    .trim();
}

const DEMO_TRIGGERS = new Set(["tool", "tools", "/tool", "tool demo"]);

function toolDemoResponse(messages: unknown[]) {
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      const messageId = `msg-${crypto.randomUUID()}`;
      writer.write({ type: "start", messageId });
      writer.write({ type: "start-step" });

      // helper: stream a string in word-sized deltas with pacing
      const streamDeltas = async (
        write: (delta: string) => void,
        text: string,
        ms: number,
      ) => {
        for (const chunk of text.split(/(?<=\s)/)) {
          write(chunk);
          await sleep(ms);
        }
      };

      /* helpers for the GPT-style interleaving below */
      const reason = async (id: string, text: string) => {
        writer.write({ type: "reasoning-start", id });
        await streamDeltas(
          (delta) => writer.write({ type: "reasoning-delta", id, delta }),
          text,
          24,
        );
        writer.write({ type: "reasoning-end", id });
        await sleep(150);
      };
      type Call = {
        name: string;
        input: Record<string, unknown>;
        output: Record<string, unknown>;
        runMs: number;
      };
      const runTool = async (call: Call) => {
        const toolCallId = `call-${crypto.randomUUID().slice(0, 8)}`;
        writer.write({ type: "tool-input-start", toolCallId, toolName: call.name });
        const json = JSON.stringify(call.input);
        for (let i = 0; i < json.length; i += 10) {
          writer.write({ type: "tool-input-delta", toolCallId, inputTextDelta: json.slice(i, i + 10) });
          await sleep(28);
        }
        writer.write({ type: "tool-input-available", toolCallId, toolName: call.name, input: call.input });
        await sleep(call.runMs); // visible "Calling …" RUNNING state
        writer.write({ type: "tool-output-available", toolCallId, output: call.output });
        await sleep(160);
      };

      /* GPT-style flow: every tool call follows ITS OWN reasoning step.
         ① reason → single geocode call (renders as a bare "Calling geocoding tool…" line)
         ② reason → TWO weather calls back-to-back (they collapse into "2 tool calls")
         ③ short closing reason → the final streamed answer. */
      await reason(
        "reasoning-1",
        "The user wants a Paris–Tokyo weather comparison. The weather tool needs coordinates, " +
          "so first resolve Paris with the geocoding tool.",
      );
      await runTool({
        name: "geocode_location",
        input: { location: "Paris, France" },
        output: { lat: 48.8566, lon: 2.3522, resolved: "Paris, Île-de-France, FR" },
        runMs: 800,
      });

      await reason(
        "reasoning-2",
        "Coordinates in hand — 48.8566, 2.3522. Tokyo's are well known, so fetch both cities' " +
          "current weather in parallel and then compare.",
      );
      await runTool({
        name: "get_weather",
        input: { lat: 48.8566, lon: 2.3522, unit: "celsius" },
        output: { temperature: 21, condition: "Partly cloudy", humidity: 58, wind_kmh: 14 },
        runMs: 900,
      });
      await runTool({
        name: "get_weather",
        input: { lat: 35.6762, lon: 139.6503, unit: "celsius", note: "Tokyo, JP" },
        output: { temperature: 27, condition: "Humid, light rain", humidity: 81, wind_kmh: 9 },
        runMs: 800,
      });

      await reason(
        "reasoning-3",
        "Both cities returned clean data. Paris is mild and dry, Tokyo warmer and humid — composing the comparison.",
      );

      /* ④ FINAL ANSWER — streamed markdown */
      const textId = "demo-text";
      writer.write({ type: "text-start", id: textId });
      await streamDeltas(
        (delta) => writer.write({ type: "text-delta", id: textId, delta }),
        "Here's the weather comparison from the tool calls above:\n\n" +
          "| City | Temp | Condition | Humidity | Wind |\n" +
          "|---|---|---|---|---|\n" +
          "| Paris | 21°C | Partly cloudy | 58% | 14 km/h |\n" +
          "| Tokyo | 27°C | Humid, light rain | 81% | 9 km/h |\n\n" +
          "**Paris** is the nicer pick today — mild, dry and breezy, while **Tokyo** is running warm and humid with light rain.\n\n" +
          "_(This is the hardcoded chain-of-thought + tool-UI demo turn — each tool call above followed its own reasoning step; expand any card for its parameters and result.)_",
        14,
      );
      writer.write({ type: "text-end", id: textId });

      writer.write({ type: "finish-step" });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

function missingKeyResponse(messages: unknown[], keyEnv: string) {
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      const messageId = `msg-${crypto.randomUUID()}`;
      const textId = "fallback-text";
      writer.write({ type: "start", messageId });
      writer.write({ type: "start-step" });
      writer.write({ type: "text-start", id: textId });
      writer.write({
        type: "text-delta",
        id: textId,
        delta: `The chat backend is running without ${keyEnv}. Add it to the repo-root .env to enable this model.`,
      });
      writer.write({ type: "text-end", id: textId });
      writer.write({ type: "finish-step" });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

// Session gate: the route spends provider credits, so it only serves signed-in users.
// The platform session is an httpOnly backend cookie this route can't decode — validate it
// by forwarding the Cookie header to the backend's /api/auth/me (same box in prod: Caddy
// routes /api/aichat here and everything else under /api/* to the backend).
const BACKEND_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
async function isAuthed(req: Request): Promise<boolean> {
  const cookie = req.headers.get("cookie") || "";
  if (!cookie.includes("atmos_session=")) return false;
  try {
    const r = await fetch(`${BACKEND_BASE}/api/auth/me`, {
      headers: { cookie },
      cache: "no-store",
    });
    return r.ok;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const { messages, system, config } = await req.json();

  if (!(await isAuthed(req))) {
    return new Response(JSON.stringify({ detail: "Not authenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Hardcoded chain-of-thought + tool-UI demo: typing "tool" streams the scripted turn.
  if (DEMO_TRIGGERS.has(lastUserText(messages).toLowerCase())) {
    return toolDemoResponse(messages);
  }

  const modelKey =
    typeof config?.modelName === "string" && config.modelName in CHAT_MODELS
      ? config.modelName
      : DEFAULT_MODEL;
  const model = CHAT_MODELS[modelKey];
  const providerInfo = PROVIDERS[model.provider];

  const apiKey = envKey(providerInfo.keyEnv);
  if (!apiKey) return missingKeyResponse(messages, providerInfo.keyEnv);

  const effort =
    typeof config?.reasoningEffort === "string" &&
    EFFORTS.has(config.reasoningEffort)
      ? config.reasoningEffort
      : undefined;

  const provider = createOpenAICompatible({
    name: model.provider,
    baseURL: providerInfo.baseURL,
    apiKey,
    includeUsage: true,
    // Inject the top-level `reasoning_effort` string both providers accept (§0aw).
    ...(effort
      ? {
          transformRequestBody: (body: Record<string, unknown>) => ({
            ...body,
            reasoning_effort: effort,
          }),
        }
      : {}),
  });

  const result = streamText({
    model: provider.chatModel(model.id),
    // the runtime's registered instructions (slash-command roster etc.) ride in as `system`
    system: typeof system === "string" && system.trim() ? system : undefined,
    messages: await convertToModelMessages(messages),
  });

  return result.toUIMessageStreamResponse({ sendReasoning: true });
}
