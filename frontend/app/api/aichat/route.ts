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
