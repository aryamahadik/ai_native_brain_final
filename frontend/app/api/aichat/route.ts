import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  tool,
} from "ai";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";

// AI-chat backend for the ported assistant-ui section — the SINGLE-LLM router
// (Claude-Code style): one model owns the whole turn and routes by NATIVE tool
// calling; there is no pre-turn router. Lanes:
//   · chit-chat / general knowledge → no tools, direct answer
//   · workspace data → lookup_integration_data / lookup_platform_data /
//     search_scraped_data — fired by the model when it decides it needs them,
//     multi-step (agentic loop via stopWhen)
//   · live web → web_search (+ read_web_page) — OUR web stack (backend
//     /api/websearch + /api/webread → webtool SearXNG+DDG fused search and the
//     SSRF-guarded page reader); ambient for current/external facts, forced by
//     the :command[web search] chip
//   · :command[investigation] chip → the deep RJR investigation (backend
//     /api/investigate SSE), its live stage timeline translated into the chat's
//     chain-of-thought reasoning stream
//   · :command[ai webscraping] chip → source search + scrape kickoff
//     (backend /api/webscrape/*), rendered as real tool cards
// The model registry mirrors CHAT_MODELS in server.py (§0aw):
//   deepseek-v4-flash → Fireworks (paid, default) · nemotron ultra/super → OpenRouter :free.
export const maxDuration = 900;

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

/* ── backend access (workspace-scoped: the user's session cookie is forwarded) ── */
const BACKEND_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

async function backendJson(
  cookie: string,
  apiPath: string,
  init?: { method?: string; body?: unknown },
) {
  const r = await fetch(`${BACKEND_BASE}${apiPath}`, {
    method: init?.method ?? "GET",
    headers: {
      cookie,
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (!r.ok) {
    const text = (await r.text()).slice(0, 300);
    throw new Error(`backend ${r.status}: ${text}`);
  }
  return r.json();
}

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

/* ── message helpers ─────────────────────────────────────────────────────────── */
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

// `:command[label]{name=id}` — the blue chip the slash commands insert (assistant-ui
// directive syntax). investigation + ai-webscraping are LANES; web-search forces the
// web_search tool inside the normal loop; everything else falls through untouched.
function parseCommand(
  text: string,
): { mode: "investigation" | "webscrape" | "websearch"; query: string } | null {
  const m = text.match(/^:command\[([^\]\n]{1,120})\](?:\{name=([^}\n]{1,120})\})?\s*/u);
  if (!m) return null;
  const id = (m[2] || m[1] || "").toLowerCase().replace(/\s+/g, "-");
  const query = text.slice(m[0].length).trim();
  if (id === "investigation") return { mode: "investigation", query };
  if (id === "ai-webscraping") return { mode: "webscrape", query };
  if (id === "search" || id === "web-search") return { mode: "websearch", query };
  return null;
}

/* ── workspace data tools (the agentic loop's tool belt) ─────────────────────── */
function makeTools(cookie: string) {
  return {
    lookup_integration_data: tool({
      description:
        "Look up the workspace's CONNECTED-INTEGRATION data (the knowledge graph built from " +
        "Jira, Stripe, Sentry, Slack, Zendesk, Mixpanel, GitHub and other synced tools). " +
        "mode 'overview' → real totals + per-integration / per-type counts (use for 'what data " +
        "do we have'). mode 'search' → find matching records by keyword and filters. " +
        "Cite ONLY numbers and records returned by this tool — never invent workspace data.",
      inputSchema: z.object({
        mode: z.enum(["overview", "search"]).default("search"),
        query: z.string().optional().describe("keyword(s) matched against record labels"),
        integration: z
          .string()
          .optional()
          .describe("integration slug filter, e.g. jira, stripe, sentry, slack"),
        node_type: z.enum(["signal", "entity", "topic", "umbrella"]).optional(),
        entity_type: z
          .string()
          .optional()
          .describe("entity type filter, e.g. bug, version, customer, service"),
        limit: z.number().int().min(1).max(50).default(15),
      }),
      execute: async (input) => {
        if (input.mode === "overview") {
          const f = await backendJson(cookie, "/api/data/facets");
          return {
            totals: f.totals ?? {},
            integrations: f.integrations ?? [],
            node_types: f.node_types ?? [],
            entity_types: (f.entity_types ?? []).slice(0, 24),
          };
        }
        const p = new URLSearchParams({
          page: "1",
          page_size: String(input.limit ?? 15),
          sort: "label",
        });
        if (input.query) p.set("q", input.query);
        if (input.integration) p.set("integration", input.integration);
        if (input.node_type) p.set("node_type", input.node_type);
        if (input.entity_type) p.set("entity_type", input.entity_type);
        const d = await backendJson(cookie, `/api/data?${p.toString()}`);
        type Row = Record<string, unknown>;
        return {
          total_matching: d.total ?? 0,
          showing: (d.rows ?? []).length,
          rows: ((d.rows ?? []) as Row[]).map((r) => ({
            label: r.label,
            node_type: r.node_type,
            integration: r.integration,
            stream: r.stream,
            entity_type: r.entity_type,
            updated: r.created_at,
          })),
        };
      },
    }),

    lookup_platform_data: tool({
      description:
        "Look up PLATFORM data — the workspace's own objects: initiatives (problems/opportunities " +
        "with stage + confidence), products, team members, and the recent activity log. " +
        "Cite only what this tool returns.",
      inputSchema: z.object({
        entity: z.enum(["initiatives", "products", "team", "activity"]),
        query: z.string().optional().describe("optional keyword filter on names/titles"),
        limit: z.number().int().min(1).max(50).default(15),
      }),
      execute: async (input) => {
        const q = (input.query ?? "").toLowerCase();
        const lim = input.limit ?? 15;
        type Obj = Record<string, unknown>;
        const matches = (s: unknown) =>
          !q || String(s ?? "").toLowerCase().includes(q);
        if (input.entity === "initiatives") {
          const d = await backendJson(cookie, "/api/initiatives");
          const items = ((d.items ?? []) as Obj[])
            .filter((it) => matches(`${it.name} ${it.human_id} ${it.category}`))
            .slice(0, lim)
            .map((it) => ({
              id: it.id,
              code: it.human_id,
              name: it.name,
              type: it.type,
              category: it.category,
              stage: it.stage,
              impact: it.impact,
              confidence_pct: it.confidence_pct,
              owner: (it.owner as Obj | undefined)?.name,
              product: it.product_name,
              updated: it.updated_at,
            }));
          return { total: (d.items ?? []).length, showing: items.length, initiatives: items };
        }
        if (input.entity === "products") {
          const d = await backendJson(cookie, "/api/products");
          const items = ((d.products ?? []) as Obj[])
            .filter((it) => matches(it.name))
            .slice(0, lim)
            .map((it) => ({
              id: it.id,
              name: it.name,
              description: typeof it.description === "string" ? it.description.slice(0, 200) : undefined,
              owner: typeof it.owner === "object" ? (it.owner as Obj)?.name : it.owner,
              status: it.status,
            }));
          return { total: (d.products ?? []).length, showing: items.length, products: items };
        }
        if (input.entity === "team") {
          const d = await backendJson(cookie, "/api/team");
          const items = ((d.members ?? []) as Obj[])
            .filter((it) => matches(`${it.name} ${it.email}`))
            .slice(0, lim)
            .map((it) => ({
              name: it.name,
              email: it.email,
              seat: it.seat_type === "power" ? "Power seat" : "Max seat",
              owner: !!it.is_owner,
              joined: it.joined_at,
            }));
          return { total: (d.members ?? []).length, showing: items.length, members: items };
        }
        // activity
        const d = await backendJson(cookie, `/api/activity?limit=${lim}`);
        const items = ((d.events ?? []) as Obj[])
          .filter((it) => matches(`${it.title} ${it.detail}`))
          .slice(0, lim)
          .map((it) => ({
            title: it.title,
            detail: typeof it.detail === "string" ? it.detail.slice(0, 160) : undefined,
            actor: it.actor_name ?? (it.actor as Obj | undefined)?.name,
            category: it.category,
            at: it.created_at ?? it.at,
          }));
        return { showing: items.length, events: items };
      },
    }),

    search_scraped_data: tool({
      description:
        "Search the workspace's SCRAPED WEB corpus (reviews/forum posts/articles collected by " +
        "earlier AI web scrapes). Use for questions about external/scraped web data — 'what are " +
        "people saying', review sentiment, competitor mentions. Returns matching scraped items. " +
        "(Starting a NEW scrape is the /ai-webscraping command, not this tool.)",
      inputSchema: z.object({
        query: z.string().describe("keyword(s) to search the scraped items"),
        limit: z.number().int().min(1).max(30).default(10),
      }),
      execute: async (input) => {
        const p = new URLSearchParams({ q: input.query, limit: String(input.limit ?? 10) });
        const d = await backendJson(cookie, `/api/webscrape/lookup?${p.toString()}`);
        type Obj = Record<string, unknown>;
        const items = ((d.items ?? d.results ?? []) as Obj[]).map((it) => ({
          title: it.title,
          text: typeof it.text === "string" ? it.text.slice(0, 400) : undefined,
          url: it._url,
          kind: it.type,
          sentiment: it.sentiment,
          rating: it.rating,
          date: it.date,
        }));
        return { showing: items.length, items };
      },
    }),

    web_search: tool({
      description:
        "Search the LIVE public web (the platform's SearXNG + DuckDuckGo fused search). Use for " +
        "CURRENT or EXTERNAL facts — news, prices, releases, specs of external products/AI models, " +
        "weather, sports, 'is X down', anything about the outside world or newer than your " +
        "knowledge. Returns ranked results with snippets; chain read_web_page on the 1-3 most " +
        "promising URLs when a snippet isn't enough to answer accurately. NEVER use this for the " +
        "user's own workspace data or identity, and never when the user says not to search the web.",
      inputSchema: z.object({
        query: z.string().describe("the search query"),
        time_range: z
          .enum(["day", "week", "month", "year"])
          .optional()
          .describe("restrict to recent results — use day/week for news"),
        max_results: z.number().int().min(1).max(12).default(8),
      }),
      execute: async (input) => {
        const d = await backendJson(cookie, "/api/websearch", {
          method: "POST",
          body: input,
        });
        return {
          ok: !!d.ok,
          ...(d.error ? { error: d.error } : {}),
          results: d.results ?? [],
        };
      },
    }),

    read_web_page: tool({
      description:
        "Read the readable text of ONE public web page (use after web_search when a snippet isn't " +
        "enough). Returns the extracted article text. Read at most 3 pages per turn; if a page is " +
        "blocked or empty, fall back to the search snippets rather than retrying.",
      inputSchema: z.object({
        url: z.string().describe("absolute http(s) URL from a web_search result"),
        max_chars: z.number().int().min(500).max(20000).default(6000),
      }),
      execute: async (input) => {
        const d = await backendJson(cookie, "/api/webread", {
          method: "POST",
          body: input,
        });
        return {
          ok: !!d.ok,
          url: d.url,
          title: d.title,
          domain: d.domain,
          text: d.text,
          ...(d.error ? { error: d.error } : {}),
        };
      },
    }),
  };
}

// Server-side routing guidance appended to the client's system instructions.
const ROUTER_GUIDE = [
  "TOOL ROUTING (decide per turn, like a single-model router):",
  "· Chit-chat, timeless general knowledge, writing help → answer directly, NO tools.",
  "· Questions about the user's CONNECTED-TOOL data (Jira/Stripe/Sentry/… records, counts, 'our data') → lookup_integration_data (overview for totals, search for records).",
  "· Questions about initiatives, products, team members, recent activity → lookup_platform_data.",
  "· Questions about scraped web data / reviews / 'what are people saying' → search_scraped_data.",
  "· CURRENT/EXTERNAL facts — news, prices, releases, external product/AI-model specs, weather, sports, 'is X down now' → web_search (add time_range for recency), then read_web_page on the best 1-3 results if the snippets aren't enough. Cite web sources inline as markdown links, e.g. ([techcrunch.com](https://…)).",
  "· WEB DISCIPLINE: at most 1-2 searches and at most 2 page reads per turn. If a page is blocked or empty, DON'T retry it — use the search snippets. Once you have enough, STOP calling tools and WRITE the final answer. Every web turn MUST end with a written answer, never just the search cards.",
  "· NO NARRATION BETWEEN TOOLS: never write message text like 'Let me search…', 'Now let me read…', 'I'll check a source' between or before tool calls — that fragments the activity timeline. Call the tools silently (your private reasoning is fine), and put ALL prose into the SINGLE final answer at the very end.",
  "· NEVER web-search about the user themselves, their workspace data, or the conversation; if the user says don't search the web, answer from your own knowledge.",
  "· You may chain multiple tool calls (e.g. overview → targeted search, or web_search → read_web_page) before answering.",
  "GROUNDING: any number or record about the workspace MUST come from a tool result this turn, and any current/external claim from a web result. If a tool returns nothing, say so — never invent data.",
  "A leading `:command[...]` directive on other commands (e.g. translate) is the user's picked mode — honor it in your answer.",
].join("\n");

// Appended when the user sent the :command[web search] chip — an explicit lane
// constraint (§0r doctrine: honor a picked mode deterministically via directive).
const WEB_COMMAND_DIRECTIVE =
  "THE USER EXPLICITLY INVOKED THE WEB SEARCH COMMAND for this message: you MUST call web_search " +
  "before answering (then read_web_page if a snippet isn't enough), and answer from the results " +
  "with inline markdown source links. Do not answer from memory alone this turn.";

/* ═══ LANE: deep investigation (:command[investigation]) ══════════════════════
   Streams the backend's RJR investigation (SSE) and renders each stage as a
   COLLAPSIBLE timeline STEP — identical in style to the web-search steps — by
   synthesizing `investigation_step` tool-call chunks (registered as a standalone
   tool UI in base.tsx → routed inline into the chain-of-thought). The cited answer
   then streams as text below, at full width. Each stage:
     · first sighting → tool-input-start + tool-input-delta(JSON) → the step appears
       "running" (spinner + shimmering title). We stay in the input-streaming phase
       so we can heartbeat with EMPTY input-deltas (the jury goes quiet for ~40s and
       an idle HTTP response stream gets dropped — the backend sends keepalive
       comments, so every backend read lets us emit a keepalive delta on the open step).
     · done event → tool-input-available + tool-output-available({title,cot,detail})
       → the step flips to done (stage icon + done title + expandable cot). */
// Stages where the AI genuinely REASONS (narrative chain-of-thought worth surfacing).
// After such a stage's tool step we emit a REASONING block with its thinking, so the
// timeline reads like a Claude/GPT agent turn: [N tool calls] → [reasoning] → [N tool
// calls] → [reasoning] … The count restarts after each reasoning block (a reasoning part
// breaks the tool-group coalescing). Deterministic/stat stages (load/recall/score/jury/
// frontier/bound/events/measure) and the router/scope/agent (which emit summaries, not
// reasoning) stay as plain tool steps; synthesize is excluded — its output IS the answer.
const INV_REASONING_STAGES = new Set([
  "decompose", // breaking down the question
  "hypotheses_prelim", // forming candidate explanations
  "hypothesize", // testing candidate explanations
  "debate", // pressure-testing the verdict
]);

function investigationResponse(messages: unknown[], question: string, cookie: string) {
  const TOOL = "investigation_step";
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: `msg-${crypto.randomUUID()}` });
      writer.write({ type: "start-step" });

      type Obj = Record<string, unknown>;
      type Step = { id: string; done: boolean; title: string; icon: string; stage: string };
      const steps = new Map<string, Step>();
      // richest cot seen per stage (running cots stream the real reasoning) — used to
      // fill the reasoning block for a reasoning stage.
      const cotByStage = new Map<string, string>();
      let openId: string | null = null;
      let result: Obj | null = null;
      let errored = "";

      // emit a REASONING block (a collapsible "Reasoning" disclosure) with a stage's
      // AI thinking. Written synchronously after the stage's tool step, so grouping
      // renders it right after that stage's "N tool calls" group.
      const emitReasoning = (stage: string, thinking: string) => {
        const rid = `inv-reason-${stage}`;
        writer.write({ type: "reasoning-start", id: rid });
        writer.write({ type: "reasoning-delta", id: rid, delta: thinking });
        writer.write({ type: "reasoning-end", id: rid });
      };

      let lastWrite = Date.now();
      const wrote = () => {
        lastWrite = Date.now();
      };
      // keepalive on the currently-open (input-streaming) step; safe because we
      // haven't emitted tool-input-available for it yet.
      const keepalive = () => {
        if (openId) writer.write({ type: "tool-input-delta", toolCallId: openId, inputTextDelta: "" });
      };
      const heartbeat = () => {
        if (Date.now() - lastWrite > 8000 && openId) {
          keepalive();
          wrote();
        }
      };

      const openStep = (stage: string, title: string, icon: string): Step => {
        const id = `inv-${stage}`;
        const st: Step = { id, done: false, title, icon, stage };
        steps.set(stage, st);
        writer.write({ type: "tool-input-start", toolCallId: id, toolName: TOOL });
        writer.write({
          type: "tool-input-delta",
          toolCallId: id,
          inputTextDelta: JSON.stringify({ title, icon, stage }),
        });
        openId = id;
        return st;
      };
      const closeStep = (st: Step, doneTitle: string, cot: string, detail: Obj) => {
        if (st.done) return;
        st.done = true;
        writer.write({
          type: "tool-input-available",
          toolCallId: st.id,
          toolName: TOOL,
          input: { title: st.title, icon: st.icon, stage: st.stage },
        });
        writer.write({
          type: "tool-output-available",
          toolCallId: st.id,
          output: { ok: true, title: doneTitle, cot, detail },
        });
        if (openId === st.id) openId = null;
      };

      const handle = (ev: Obj): boolean => {
        if (ev.type === "stage") {
          const stage = String(ev.stage ?? "");
          if (!stage) return false;
          const title = String(ev.title ?? stage);
          const icon = String(ev.icon ?? "sparkles");
          const status = String(ev.status ?? "done");
          const cot = typeof ev.cot === "string" ? ev.cot.trim() : "";
          // keep the richest cot for this stage (running events stream the real reasoning)
          if (cot && cot.length > (cotByStage.get(stage)?.length ?? 0))
            cotByStage.set(stage, cot);
          let st = steps.get(stage);
          if (!st) st = openStep(stage, title, icon);
          if (status === "done") {
            const isReasoning = INV_REASONING_STAGES.has(stage);
            // a reasoning stage's card shows just the title (its thinking goes in the
            // reasoning block below the group); other stages show their result summary.
            closeStep(st, title, isReasoning ? "" : cot, (ev.detail as Obj) ?? {});
            if (isReasoning) {
              const thinking = cotByStage.get(stage) || cot;
              if (thinking) emitReasoning(stage, thinking);
            }
          } else {
            keepalive(); // intermediate running update → keep the stream warm
          }
          wrote();
        } else if (ev.type === "progress" || ev.type === "note") {
          keepalive(); // the jury/agent go quiet — keep the open step's stream alive
          wrote();
        } else if (ev.type === "answer_ready" || ev.type === "final") {
          result = (ev.result as Obj) ?? result;
          return true; // answer is ready — stop consuming (viz stages aren't needed)
        } else if (ev.type === "error") {
          errored = String(ev.message ?? "investigation error");
          return true;
        }
        return false;
      };

      try {
        const resp = await fetch(`${BACKEND_BASE}/api/investigate`, {
          method: "POST",
          headers: { cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ query: question, ephemeral: true }),
          cache: "no-store",
        });
        if (!resp.ok || !resp.body) throw new Error(`investigation failed (${resp.status})`);
        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        outer: while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          heartbeat(); // any backend frame (incl. keepalive comments) refreshes the client stream
          let idx;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data:")) continue;
              let ev: Obj;
              try {
                ev = JSON.parse(line.slice(5));
              } catch {
                continue;
              }
              if (handle(ev)) {
                try {
                  await reader.cancel();
                } catch {
                  /* ignore */
                }
                break outer;
              }
            }
          }
        }
      } catch (e) {
        errored = e instanceof Error ? e.message : "investigation failed";
      }

      // close any step still open so nothing spins forever
      for (const st of steps.values()) {
        if (!st.done) closeStep(st, st.title, "", {});
      }

      const res = result as Obj | null;
      let text: string;
      if (res && typeof res.answer === "string" && res.answer.trim()) {
        // strip the investigation's viz placeholder tokens (e.g. [[CHART:graph]]) —
        // the full investigation UI renders those as charts, but in chat they'd show
        // as literal noise.
        text = res.answer
          .replace(/\[\[[A-Z][A-Z_]*:[^\]]*\]\]/g, "")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        const conf = typeof res.confidence === "string" ? res.confidence : "";
        if (conf) text += `\n\n_Confidence: **${conf}**_`;
      } else if (errored) {
        text = `The investigation could not finish: ${errored}`;
      } else {
        text = "The investigation finished without a grounded answer — there may not be enough connected data for this question.";
      }
      const tid = "inv-answer";
      writer.write({ type: "text-start", id: tid });
      for (let i = 0; i < text.length; i += 120) {
        writer.write({ type: "text-delta", id: tid, delta: text.slice(i, i + 120) });
        await sleep(8);
      }
      writer.write({ type: "text-end", id: tid });
      writer.write({ type: "finish-step" });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/* ═══ LANE: AI web scraping (:command[ai webscraping]) ════════════════════════
   Real two-step kickoff rendered as tool cards: source search (SearXNG + quality
   filter) → scrape start (background). The scrape itself runs for minutes; the
   user queries results later via search_scraped_data. */
function webScrapeResponse(messages: unknown[], query: string, cookie: string) {
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: `msg-${crypto.randomUUID()}` });
      writer.write({ type: "start-step" });
      const rid = "scrape-reasoning";
      writer.write({ type: "reasoning-start", id: rid });
      writer.write({
        type: "reasoning-delta",
        id: rid,
        delta: `Setting up an AI web scrape for “${query}”. Finding quality public sources first, then starting the scrape in the background.`,
      });
      writer.write({ type: "reasoning-end", id: rid });

      type Obj = Record<string, unknown>;
      const emitText = async (text: string) => {
        const tid = "scrape-text";
        writer.write({ type: "text-start", id: tid });
        for (let i = 0; i < text.length; i += 100) {
          writer.write({ type: "text-delta", id: tid, delta: text.slice(i, i + 100) });
          await sleep(8);
        }
        writer.write({ type: "text-end", id: tid });
        writer.write({ type: "finish-step" });
        writer.write({ type: "finish" });
      };

      // ① SOURCE SEARCH — a real tool card
      const searchId = `call-${crypto.randomUUID().slice(0, 8)}`;
      const searchInput = { query, intensity: "med", max_pages: 5 };
      writer.write({ type: "tool-input-start", toolCallId: searchId, toolName: "web_scrape_search" });
      writer.write({
        type: "tool-input-available",
        toolCallId: searchId,
        toolName: "web_scrape_search",
        input: searchInput,
      });
      let search: Obj;
      try {
        search = await backendJson(cookie, "/api/webscrape/search", {
          method: "POST",
          body: { query, intensity: "med", keywords: [], max_pages: 5 },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "search failed";
        writer.write({ type: "tool-output-error", toolCallId: searchId, errorText: msg });
        await emitText(`I couldn't search for sources: ${msg}`);
        return;
      }
      const publicUrls = (search.public_urls ?? []) as string[];
      const paidSources = (search.paid_sources ?? []) as string[];
      writer.write({
        type: "tool-output-available",
        toolCallId: searchId,
        output: {
          ok: !!search.ok,
          public_sources: publicUrls.length,
          paid_sources_skipped: paidSources,
          sample_urls: publicUrls.slice(0, 6),
        },
      });
      if (!search.ok || publicUrls.length === 0) {
        await emitText(
          `I couldn't find scrapeable public sources for “${query}”${search.error ? ` (${search.error})` : ""}. Try a more specific topic.`,
        );
        return;
      }

      // ② START THE SCRAPE — background job on the backend
      const startId = `call-${crypto.randomUUID().slice(0, 8)}`;
      const startInput = { query, max_pages: 5, intensity: "med", include_paid: false };
      writer.write({ type: "tool-input-start", toolCallId: startId, toolName: "web_scrape_start" });
      writer.write({
        type: "tool-input-available",
        toolCallId: startId,
        toolName: "web_scrape_start",
        input: startInput,
      });
      let started: Obj;
      try {
        started = await backendJson(cookie, "/api/webscrape/start", {
          method: "POST",
          body: {
            query,
            max_pages: 5,
            intensity: "med",
            match_keywords: [],
            public_urls: publicUrls,
            include_paid: false,
          },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "start failed";
        writer.write({ type: "tool-output-error", toolCallId: startId, errorText: msg });
        await emitText(`Source search worked (${publicUrls.length} public sources) but the scrape could not start: ${msg}`);
        return;
      }
      writer.write({
        type: "tool-output-available",
        toolCallId: startId,
        output: { ok: !!started.ok, error: started.error },
      });

      if (started.ok) {
        await emitText(
          `🌐 **Web scrape started** for “${query}” across **${publicUrls.length} public sources**` +
            (paidSources.length
              ? ` (skipped ${paidSources.length} API-gated source${paidSources.length === 1 ? "" : "s"}: ${paidSources.slice(0, 4).join(", ")})`
              : "") +
            `.\n\nIt runs in the background for a few minutes — watch live progress in **Data → Scrapes**. ` +
            `Once items land, ask me things like _"what are people saying about ${query}?"_ and I'll search the scraped corpus.`,
        );
      } else {
        await emitText(
          `The scrape didn't start: ${started.error || "unknown error"}. ` +
            `If one is already running, check **Data → Scrapes** for its progress.`,
        );
      }
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/* ── HARDCODED CHAIN-OF-THOUGHT + TOOL-CALL DEMO (kept: type "tool") ─────────── */
const DEMO_TRIGGERS = new Set(["tool", "tools", "/tool", "tool demo"]);

function toolDemoResponse(messages: unknown[]) {
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      const messageId = `msg-${crypto.randomUUID()}`;
      writer.write({ type: "start", messageId });
      writer.write({ type: "start-step" });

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
        await sleep(call.runMs);
        writer.write({ type: "tool-output-available", toolCallId, output: call.output });
        await sleep(160);
      };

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

export async function POST(req: Request) {
  const { messages, system, config } = await req.json();

  if (!(await isAuthed(req))) {
    return new Response(JSON.stringify({ detail: "Not authenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const cookie = req.headers.get("cookie") || "";
  const text = lastUserText(messages);

  // Hardcoded chain-of-thought + tool-UI demo: typing "tool" streams the scripted turn.
  if (DEMO_TRIGGERS.has(text.toLowerCase())) {
    return toolDemoResponse(messages);
  }

  // Command lanes — the blue chips route deterministically (the deep engines).
  const cmd = parseCommand(text);
  if (cmd?.mode === "investigation") {
    if (!cmd.query) {
      return webOnlyText(messages, "Add the question after the chip — e.g. `investigation why are checkouts dropping?`");
    }
    return investigationResponse(messages, cmd.query, cookie);
  }
  if (cmd?.mode === "webscrape") {
    if (!cmd.query) {
      return webOnlyText(messages, "Add the topic after the chip — e.g. `ai webscraping jiffyshirts reviews`");
    }
    return webScrapeResponse(messages, cmd.query, cookie);
  }
  // web-search chip = a lane CONSTRAINT on the normal loop (the model must search first)
  const forcedWeb = cmd?.mode === "websearch";
  if (forcedWeb && !cmd?.query) {
    return webOnlyText(messages, "Add what to search after the chip — e.g. `web search latest OpenAI release`");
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

  // THE AGENTIC LOOP — one model, native tool calling, multi-step (Claude-Code style).
  // MAX_STEPS is the hard cap; on the FINAL allowed step we disable tools (prepareStep
  // → activeTools:[]) so the model MUST synthesize a text answer instead of stopping
  // mid-tool-call — which is what left a web-research turn with cards but NO answer.
  const MAX_STEPS = 10;
  const result = streamText({
    model: provider.chatModel(model.id),
    system: [
      typeof system === "string" && system.trim() ? system : "",
      ROUTER_GUIDE,
      forcedWeb ? WEB_COMMAND_DIRECTIVE : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    messages: await convertToModelMessages(messages),
    tools: makeTools(cookie),
    stopWhen: stepCountIs(MAX_STEPS),
    // Retry transient provider/network blips before the stream opens (the one-off
    // "network error" answer was a mid-turn Fireworks hiccup on a multi-tool turn).
    maxRetries: 3,
    // Force the final step to be a text synthesis, never another tool call.
    prepareStep: ({ stepNumber }) =>
      stepNumber >= MAX_STEPS - 1 ? { activeTools: [] } : {},
  });

  return result.toUIMessageStreamResponse({
    sendReasoning: true,
    // If the run still errors mid-stream, surface a readable line instead of the raw
    // "network error" (the model may already have streamed useful tool cards above).
    onError: (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      return /network|fetch failed|timeout|ECONNRESET|terminated/i.test(msg)
        ? "The model connection dropped mid-response — please send that again."
        : "Something went wrong generating the answer — please try again.";
    },
  });
}

// tiny helper: a plain one-shot text response (lane guardrails)
function webOnlyText(messages: unknown[], text: string) {
  const stream = createUIMessageStream({
    originalMessages: messages as never,
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: `msg-${crypto.randomUUID()}` });
      writer.write({ type: "start-step" });
      const tid = "hint-text";
      writer.write({ type: "text-start", id: tid });
      writer.write({ type: "text-delta", id: tid, delta: text });
      writer.write({ type: "text-end", id: tid });
      writer.write({ type: "finish-step" });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}
