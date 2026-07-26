"use client";

/* "Generate initiative" — appears in the assistant action bar ONLY on a message that is
   an investigation answer (detected by the presence of an `investigation_step` tool-call
   part — the reliable signal the deep-investigation lane (route.ts `investigationResponse`)
   leaves behind; see base.tsx `cotGroupBy`, which routes that same tool name).

   WHY THIS RE-RUNS THE INVESTIGATION (read before "simplifying"): the backend endpoint
   this wires — `POST /api/initiatives` → `initiatives.create_from_investigation` — needs
   the investigation's full structured `result` (subgraph, hypotheses, events, tracking
   metric, …), not just the rendered answer text. The chat lane that produces this message
   (`app/api/aichat/route.ts investigationResponse`) calls `/api/investigate` with
   `ephemeral:true` specifically so NOTHING is persisted for the chat lane (no case file,
   no duplicate thread) — so that full result exists only transiently inside route.ts and
   is never sent to the browser (only the plain-text answer streams down). Rather than
   editing route.ts (out of scope here — another agent owns it) to smuggle the result out,
   this button re-issues the SAME investigation directly from the client (mirroring
   route.ts's own fetch+SSE-parse of `/api/investigate`) to obtain a fresh, real `result`
   object, then posts THAT to `/api/initiatives`. The backend's own extensive per-stage
   caching (README §0k/§0l) means a repeat of the same query is materially cheaper than a
   cold run, and the endpoint is idempotent per thread (`initiatives.find_by_thread`) — a
   second click (or a reload) that lands on "exists" is treated as success, not an error.

   BACKGROUND BUILD (D1): `POST /api/initiatives` now returns FAST — the row is persisted
   immediately and the heavy derivation (title/problem-statement/clustering/graph/solutions/
   report) runs server-side in the background. The returned (or "exists") initiative carries
   `build_status` ('pending'|'running'|'ready'|'failed'|'cancelled') + a short `build_step`
   label. This component treats that field as the SOLE source of truth — it never assumes
   "posted = done": it polls `getInitiative`/`getInitiativeBuildStatus` a few seconds apart
   until the status is terminal, and the SAME button becomes a cancel affordance
   (`cancelInitiativeBuild`) while a build is in flight. Because the poll re-derives its
   picture from the server on every tick (and a stale-status "exists" hit re-checks it too),
   the flow is correct even if this component unmounts/remounts mid-build (switching chat
   threads, navigating away and clicking again) — a re-click just re-observes whatever the
   server says is really happening, never a locally-remembered guess. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  unstable_defaultDirectiveFormatter,
  useAuiState,
} from "@assistant-ui/react";
import { useDockQuestion } from "@/components/aichat/dock-question-store";
import {
  AlertTriangleIcon,
  CircleStopIcon,
  ExternalLinkIcon,
  LayersIcon,
  Loader2Icon,
  RocketIcon,
  XIcon,
} from "lucide-react";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import {
  cancelInitiativeBuild,
  createInitiative,
  getInitiativeBuildStatus,
  splitInitiative,
} from "@/lib/initiativesApi";
import { listProducts } from "@/lib/productsApi";
import { setInitiativeBuilding } from "@/lib/initiativeBuildState";

/** How often the button re-checks the server while a build is pending/running. Gentle —
 *  this is a background job that can run for a while, not a value worth hammering. */
const BUILD_POLL_MS = 3500;

type BuildStatus = "pending" | "running" | "ready" | "failed" | "cancelled";

/** A build is "terminal-ready" for any status the server DOESN'T recognize as in-flight —
 *  covers both a real `ready` and a pre-D1/legacy initiative that never got a build_status
 *  at all (so this component degrades gracefully against an old or partially-deployed
 *  backend instead of polling forever). */
function isBuildDone(bs: unknown): bs is undefined | "ready" {
  return bs == null || bs === "ready";
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

// NOTE: the old `runInvestigationForResult` (which re-issued a full `/api/investigate` run to recover
// the structured result) has been REMOVED. The chat investigation now saves its full result
// server-side (server.py `_store_inv_result`, called from `_persist_turn` even for ephemeral chat
// runs), and `fetchCachedInvResult` below reads it back — so the button NEVER re-runs the multi-minute
// investigation. See `handleClick`: a cache miss surfaces a "re-run in chat" message, not a silent rebuild.

/** Read back the investigation's full structured result that the chat run saved server-side (keyed by
 *  the assistant message id, with a normalized-query fallback — server.py aichat_inv_cache). This is the
 *  ONLY way the button gets its result now; it maps that directly into an initiative instead of
 *  re-running the whole investigation. Returns the result on a hit, or null on a miss (an older message
 *  from before results were saved, or an expired entry). Never throws. */
async function fetchCachedInvResult(
  messageId: string | undefined,
  question: string,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (!messageId && !question) return null;
  try {
    const qs = question ? `?q=${encodeURIComponent(question)}` : "";
    const resp = await fetch(
      `${API_BASE}/api/investigation-result/${encodeURIComponent(messageId || "_")}${qs}`,
      { signal, cache: "no-store" },
    );
    if (!resp.ok) return null;
    const j = (await resp.json()) as { found?: boolean; result?: Record<string, unknown> };
    return j?.found && j.result && typeof j.result === "object" ? j.result : null;
  } catch {
    return null;
  }
}

/** The question this investigation answered, recovered from the nearest preceding user
 *  turn and stripped of its `:command[...]{name=...}` directive prefix (the slash-command
 *  chip syntax — see directive-text.tsx / route.ts `parseCommand`, same format). */
function useInvestigationQuestion(): string {
  return useAuiState((s) => {
    const idx = s.message.index;
    const msgs = s.thread.messages;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (!m || m.role !== "user") continue;
      const raw = (m.content ?? [])
        .filter(
          (p): p is { type: "text"; text: string } =>
            p.type === "text" && typeof (p as { text?: unknown }).text === "string",
        )
        .map((p) => p.text)
        .join(" ")
        .trim();
      if (!raw) continue;
      const segments = unstable_defaultDirectiveFormatter.parse(raw);
      const stripped = segments
        .map((seg) => (seg.kind === "text" ? seg.text : ""))
        .join("")
        .trim();
      return stripped || raw;
    }
    return "";
  });
}

// "invoking" = re-running the investigation client-side to get a fresh `result` (unchanged,
// pre-D1 behaviour — the client owns this part, see the header comment). "creating" = the
// POST is in flight (now fast — a beat, not a minute). "building" = the server has the row
// and is deriving it in the background; `buildStep`/`buildStatus` are re-read from the
// server on every poll tick, never assumed. "done"/"error" are terminal.
type Status = "idle" | "invoking" | "creating" | "building" | "done" | "error";

/* ── Multi-issue split (Claude-Code-style "I found N issues; how do you want them?" question) ──────
   The investigation often surfaces several distinct issues (hypotheses). Rather than silently folding
   all of them into ONE initiative, when there is more than one the button asks the user how to create
   them — separate / merge / custom-group — and routes each issue's OWN evidence + solutions into its own
   initiative (POST /api/initiatives/split). Research-backed shape: pre-select the RECOMMENDED default so
   the common case is one click, always offer a Cancel escape, and never over-ask (N≤1 skips the dialog). */
type Hyp = { id: string; statement: string; evidence: number };
type SplitGroup = { label?: string; hyp_ids: string[] };
type SplitMode = "separate" | "merge" | "custom";

function shortLabel(s: string, n = 64): string {
  s = (s || "").replace(/\s+/g, " ").trim();
  return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…";
}

/** The DISTINCT problems in an investigation result — NOT every competing hypothesis.
 *
 * A "why X?" investigation produces several COMPETING explanations of ONE problem (a primary +
 * alternatives + ruled-out ones). Treating each as its own initiative is what made every
 * investigation offer "3 initiatives". A hypothesis becomes a distinct issue ONLY when it is a real,
 * SUPPORTED, non-ruled-out problem, and near-duplicate statements are folded — so the count reflects
 * the REAL number of distinct problems the investigation found (1 for a single root cause, N for a
 * genuine "top N issues" query). The primary hypothesis is always kept. */
function hypsFromResult(result: Record<string, unknown> | null | undefined): Hyp[] {
  const raw = (result?.hypotheses as unknown[]) || [];
  const ruledOut = new Set(
    (Array.isArray(result?.ruled_out) ? (result?.ruled_out as unknown[]) : []).map((x) => String(x)),
  );
  const primaryId = String((result?.primary_hyp_id ?? "") as string).trim();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const seen = new Set<string>();
  const out: Hyp[] = [];
  for (const h of raw) {
    if (!h || typeof h !== "object") continue;
    const o = h as Record<string, unknown>;
    const id = String(o.id ?? "").trim();
    const statement = String(o.statement ?? o.text ?? "").trim();
    if (!id || !statement) continue;
    const f = Array.isArray(o.evidence_for) ? o.evidence_for : Array.isArray(o.for) ? o.for : [];
    const a = Array.isArray(o.evidence_against) ? o.evidence_against : Array.isArray(o.against) ? o.against : [];
    const assessment = String(o.assessment ?? o.status ?? "").toLowerCase();
    const isPrimary = id === primaryId;
    const isRuledOut = ruledOut.has(id) || assessment.includes("ruled") || assessment.includes("reject");
    // keep: the primary always; otherwise only a SUPPORTED, non-ruled-out hypothesis (a real distinct
    // problem, not a rejected or unsupported alternative)
    if (!isPrimary && (isRuledOut || f.length === 0)) continue;
    const key = norm(statement).slice(0, 80);
    if (key && seen.has(key)) continue;            // fold near-duplicate statements
    seen.add(key);
    out.push({ id, statement, evidence: f.length + a.length });
  }
  // Always surface at least the primary/first real hypothesis so a valid single-problem investigation
  // still creates ONE initiative (the split UI just won't offer a multi-way split).
  if (out.length === 0) {
    const first = (raw.find((h) => h && typeof h === "object" && String((h as Record<string, unknown>).id ?? "").trim()) ||
      null) as Record<string, unknown> | null;
    if (first) {
      const id = String(first.id ?? "").trim();
      const statement = String(first.statement ?? first.text ?? "").trim();
      if (id && statement) out.push({ id, statement, evidence: 0 });
    }
  }
  return out;
}

const SPLIT_MODES: { id: SplitMode; label: string; desc: string }[] = [
  { id: "separate", label: "Separate", desc: "One initiative per issue — each with its own evidence, hypothesis & solutions" },
  { id: "merge", label: "Merge into one", desc: "Treat all issues as a single initiative (one combined problem)" },
  { id: "custom", label: "Custom grouping", desc: "Group the issues yourself — merge the ones that share a root cause" },
];

type Product = { id: string; name: string };

/* THE SPLIT FORM — docked directly ABOVE the composer (via base.tsx <DockedQuestions/>), so the
   "how do you want to split this into initiatives?" question sits ON the text bar like Claude Code /
   GPT ask theirs, NOT a centered modal that covers the conversation. Self-contained draft state; the
   dock mounts it once, keyed by id. */
function SplitForm({
  hyps, onCancel, onConfirm,
}: {
  hyps: Hyp[];
  onCancel: () => void;
  onConfirm: (groups: SplitGroup[] | null, productId: string | null) => void; // null groups = one initiative
}) {
  const multi = hyps.length > 1;
  const [mode, setMode] = useState<SplitMode>("separate");
  const [assign, setAssign] = useState<number[]>(() => hyps.map((_, i) => i + 1));
  const [products, setProducts] = useState<Product[] | null>(null);
  const [productId, setProductId] = useState<string>("");   // "" = no product

  useEffect(() => {
    let alive = true;
    listProducts()
      .then((list: unknown) =>
        alive && setProducts(
          (Array.isArray(list) ? list : [])
            .map((p) => ({ id: String((p as Product).id), name: String((p as Product).name || "Untitled") }))
            .filter((p) => p.id),
        ),
      )
      .catch(() => alive && setProducts([]));
    return () => { alive = false; };
  }, []);

  const groupCount = useMemo(() => {
    if (!multi || mode === "merge") return 1;
    if (mode === "separate") return hyps.length;
    return new Set(assign).size;
  }, [multi, mode, assign, hyps.length]);

  const buildGroups = useCallback((): SplitGroup[] | null => {
    if (!multi || mode === "merge") return null;
    if (mode === "separate") return hyps.map((h) => ({ label: shortLabel(h.statement), hyp_ids: [h.id] }));
    const buckets = new Map<number, string[]>();
    hyps.forEach((h, i) => {
      const g = assign[i] || 1;
      if (!buckets.has(g)) buckets.set(g, []);
      buckets.get(g)!.push(h.id);
    });
    const groups = [...buckets.values()].map((ids) => {
      const first = hyps.find((h) => h.id === ids[0]);
      return { label: first ? shortLabel(first.statement) : undefined, hyp_ids: ids };
    });
    return groups.length <= 1 ? null : groups;
  }, [multi, mode, assign, hyps]);

  const muted = "var(--muted-foreground, #9a9aa2)";
  const border = "var(--border, rgba(255,255,255,.09))";
  const primary = "var(--primary, #6d6df0)";
  const commit = () => onConfirm(buildGroups(), productId || null);

  return (
    <div className="aui-split-form">
      {/* header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 11, alignItems: "center", minWidth: 0 }}>
          <span style={{ width: 28, height: 28, borderRadius: 9, display: "grid", placeItems: "center", flexShrink: 0,
            background: `color-mix(in oklab, ${primary} 16%, transparent)`, color: primary }}>
            <LayersIcon size={15} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 640, fontSize: 14 }}>
              {multi ? `I found ${hyps.length} issues in this investigation` : "Create an initiative"}
            </div>
            <div style={{ color: muted, fontSize: 12, marginTop: 1 }}>
              {multi
                ? "How should I create initiatives? Each gets its own evidence, hypothesis & solutions."
                : "From this investigation's evidence, hypothesis & solutions."}
            </div>
          </div>
        </div>
        <button onClick={onCancel} aria-label="Cancel"
          style={{ background: "transparent", border: "none", color: muted, cursor: "pointer", padding: 2, flexShrink: 0 }}>
          <XIcon size={17} />
        </button>
      </div>

      {/* the scrollable body (mode cards + issues + product) — kept bounded so the dock never
          overtakes the composer; the header + footer stay pinned. */}
      <div style={{ maxHeight: "38vh", overflowY: "auto", margin: "0 -2px", padding: "0 2px" }}>
        {/* mode cards — only when there is more than one issue */}
        {multi ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {SPLIT_MODES.map((m) => {
              const on = mode === m.id;
              return (
                <button key={m.id} onClick={() => setMode(m.id)}
                  style={{ textAlign: "left", display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 10px",
                    borderRadius: 9, cursor: "pointer", transition: "background .12s, border-color .12s",
                    border: `1px solid ${on ? primary : border}`,
                    background: on ? `color-mix(in oklab, ${primary} 11%, transparent)` : "transparent" }}>
                  <span style={{ marginTop: 1, width: 15, height: 15, borderRadius: 999, flexShrink: 0, display: "grid", placeItems: "center",
                    border: `2px solid ${on ? primary : muted}` }}>
                    {on ? <span style={{ width: 7, height: 7, borderRadius: 999, background: primary }} /> : null}
                  </span>
                  <span>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>
                      {m.label}
                      {m.id === "separate" ? <span style={{ color: primary, fontWeight: 600 }}> · recommended</span> : null}
                    </span>
                    <div style={{ color: muted, fontSize: 12, marginTop: 2, lineHeight: 1.4 }}>{m.desc}</div>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* the issues — accurate to the investigation's hypotheses */}
        <div style={{ marginTop: multi ? 12 : 2, display: "flex", flexDirection: "column", gap: 6 }}>
          {hyps.map((h, i) => (
            <div key={h.id} style={{ display: "flex", gap: 9, alignItems: "center", padding: "6px 9px",
              borderRadius: 8, background: "color-mix(in oklab, var(--foreground, #fff) 4%, transparent)" }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: primary, minWidth: 18,
                width: 18, height: 18, borderRadius: 6, display: "grid", placeItems: "center",
                background: `color-mix(in oklab, ${primary} 14%, transparent)` }}>{i + 1}</span>
              <span style={{ flex: 1, fontSize: 12.5, lineHeight: 1.4 }}>{shortLabel(h.statement, 130)}</span>
              <span style={{ fontSize: 10.5, color: muted, whiteSpace: "nowrap", fontWeight: 500 }}>{h.evidence} evidence</span>
              {multi && mode === "custom" ? (
                <select value={assign[i]}
                  onChange={(e) => { const v = Number(e.target.value); setAssign((a) => a.map((x, j) => (j === i ? v : x))); }}
                  style={{ background: "var(--background, #111)", color: "inherit", border: `1px solid ${border}`,
                    borderRadius: 7, fontSize: 11.5, padding: "3px 5px", cursor: "pointer" }}>
                  {hyps.map((_, g) => <option key={g} value={g + 1}>Group {g + 1}</option>)}
                </select>
              ) : null}
            </div>
          ))}
        </div>

        {/* product link — the created initiative(s) are added to this product by default */}
        <div style={{ marginTop: 13 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 6 }}>
            Link to a product
          </div>
          <select value={productId} onChange={(e) => setProductId(e.target.value)}
            style={{ width: "100%", padding: "9px 11px", borderRadius: 10, fontSize: 13, cursor: "pointer",
              background: "color-mix(in oklab, var(--foreground, #fff) 4%, transparent)", color: "inherit", border: `1px solid ${border}` }}>
            <option value="">No product</option>
            {(products || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>

      {/* footer */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 10, gap: 12 }}>
        <div style={{ color: muted, fontSize: 12 }}>
          → <b style={{ color: "var(--foreground, #ececef)" }}>{groupCount}</b> {groupCount === 1 ? "initiative" : "initiatives"}
        </div>
        <div style={{ display: "flex", gap: 7 }}>
          <button onClick={onCancel}
            style={{ padding: "7px 13px", borderRadius: 8, fontSize: 12.5, cursor: "pointer",
              background: "transparent", color: "inherit", border: `1px solid ${border}` }}>
            Cancel
          </button>
          <button onClick={commit}
            style={{ padding: "7px 15px", borderRadius: 8, fontSize: 12.5, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6,
              cursor: "pointer", background: primary, color: "var(--primary-foreground, #fff)", border: "none" }}>
            <RocketIcon size={14} />
            Create {groupCount === 1 ? "initiative" : `${groupCount} initiatives`}
          </button>
        </div>
      </div>
    </div>
  );
}

export function GenerateInitiativeButton() {
  const isInvestigation = useAuiState((s) =>
    s.message.role === "assistant" &&
    s.message.content.some((p) => p.type === "tool-call" && p.toolName === "investigation_step"),
  );
  const isRunning = useAuiState((s) => s.message.status?.type === "running");
  const messageId = useAuiState((s) => s.message.id);
  const remoteId = useAuiState(
    (s) => s.threads.threadItems.find((t) => t.id === s.threads.mainThreadId)?.remoteId,
  );
  const question = useInvestigationQuestion();

  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [initiative, setInitiative] = useState<{ id: string; name: string } | null>(null);
  const [buildStep, setBuildStep] = useState<string | null>(null);
  // when the investigation has >1 issue, this holds the result + issues for the "how to split?" question
  const [splitData, setSplitData] = useState<{ result: Record<string, unknown>; hyps: Hyp[] } | null>(null);
  const openDock = useDockQuestion((s) => s.open);
  const closeDock = useDockQuestion((s) => s.close);
  const abortRef = useRef<AbortController | null>(null);
  // Bumped on every cancel/unmount/new-build so an in-flight poll recognizes it's stale and
  // stops rescheduling itself instead of racing a fresher one.
  const pollGenRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPolling = useCallback(() => {
    pollGenRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      stopPolling();
    },
    [stopPolling],
  );

  // C1: report "am I actively building" up to the shared store so the surrounding
  // <ActionBarPrimitive.Root autohide=…> (AssistantActionBar in base.tsx) can force
  // itself visible for this message while a build the user started is in flight — see
  // lib/initiativeBuildState.ts for why this can't just be a prop. Cleared on unmount
  // (thread switch mid-build) so a stale entry can never force-pin an action bar that no
  // longer has a live GenerateInitiativeButton behind it.
  useEffect(() => {
    if (!messageId) return;
    // Also pin while the split dialog is open (splitData) — otherwise hovering off the action bar
    // would unmount this button and take the dialog (which it renders) down with it mid-decision.
    const active =
      status === "invoking" || status === "creating" || status === "building" || splitData !== null;
    setInitiativeBuilding(messageId, active);
    return () => setInitiativeBuilding(messageId, false);
  }, [messageId, status, splitData]);

  const openInitiative = useCallback((id: string) => {
    window.dispatchEvent(new CustomEvent("atmos-open-initiative", { detail: { id } }));
  }, []);

  /** Reads the server's CURRENT idea of the build (never a locally-cached guess) and applies
   *  it. Returns true once the status has become terminal (poll loop should stop). */
  const applyServerState = useCallback(
    (it: { id: string; name?: string; build_status?: BuildStatus; build_step?: string | null; build_error?: string | null }) => {
      const bs = it.build_status as BuildStatus | undefined;
      if (isBuildDone(bs)) {
        setInitiative({ id: it.id, name: it.name || "" });
        setBuildStep(null);
        setStatus("done");
        return true;
      }
      if (bs === "failed") {
        setInitiative({ id: it.id, name: it.name || "" });
        setError(it.build_error || "The initiative build failed.");
        setStatus("error");
        return true;
      }
      if (bs === "cancelled") {
        // A consistent, non-half-populated record — offer a clean retry rather than "opening"
        // a cancelled build.
        setInitiative(null);
        setBuildStep(null);
        setStatus("idle");
        return true;
      }
      // pending | running — still going.
      setInitiative({ id: it.id, name: it.name || "" });
      setBuildStep(it.build_step || null);
      setStatus("building");
      return false;
    },
    [],
  );

  const pollBuild = useCallback(
    (id: string) => {
      stopPolling();
      const gen = pollGenRef.current;
      let misses = 0;
      const tick = async () => {
        if (pollGenRef.current !== gen) return; // superseded (cancelled / unmounted / new build)
        try {
          const it = await getInitiativeBuildStatus(id);
          if (pollGenRef.current !== gen) return;
          misses = 0;
          const done = applyServerState(it);
          if (!done && pollGenRef.current === gen) {
            pollTimerRef.current = setTimeout(tick, BUILD_POLL_MS);
          }
        } catch (e) {
          if (pollGenRef.current !== gen) return;
          misses += 1;
          // A transient network hiccup shouldn't strand the user on "building" forever, but
          // one failed poll shouldn't flip to an error either — the server is still the
          // source of truth, so keep trying a few times before surfacing it.
          if (misses >= 4) {
            setError((e as { message?: string })?.message || "Lost track of the build.");
            setStatus("error");
            return;
          }
          pollTimerRef.current = setTimeout(tick, BUILD_POLL_MS);
        }
      };
      tick();
    },
    [applyServerState, stopPolling],
  );

  const handleCancel = useCallback(async () => {
    if (!initiative?.id) return;
    stopPolling();
    try {
      const it = await cancelInitiativeBuild(initiative.id);
      if (it) {
        applyServerState({ ...it, build_status: (it as { build_status?: BuildStatus }).build_status || "cancelled" });
      } else {
        setInitiative(null);
        setBuildStep(null);
        setStatus("idle");
      }
    } catch (e) {
      // Don't strand the UI in a phantom "building" state on a failed cancel — re-check what
      // the server actually thinks happened instead of guessing.
      setError((e as { message?: string })?.message || "Could not stop the build.");
      setStatus("error");
    }
  }, [initiative, applyServerState, stopPolling]);

  // Create ONE initiative from a result (the merge-all / single-issue path). Handles the idempotent
  // "exists" case + the build poll — unchanged from the original single-initiative flow.
  const runCreate = useCallback(async (result: Record<string, unknown>, productId: string | null = null) => {
    setStatus("creating");
    setError(null);
    try {
      const created = await createInitiative({ result, product_id: productId, thread_id: remoteId, message_id: messageId });
      const createdBs = (created as { build_status?: BuildStatus }).build_status;
      const done = applyServerState(created);
      if (!done) pollBuild(created.id);
      else if (isBuildDone(createdBs)) openInitiative(created.id);
    } catch (e) {
      const err = e as { code?: string; existing?: { id?: string; name?: string }; message?: string };
      if (err?.code === "exists" && err.existing?.id) {
        setStatus("building");
        setInitiative({ id: err.existing.id, name: err.existing.name || "" });
        pollBuild(err.existing.id);
        return;
      }
      setError(err?.message || "Could not create the initiative.");
      setStatus("error");
    }
  }, [remoteId, messageId, applyServerState, pollBuild, openInitiative]);

  // Divide the investigation into N initiatives (the split flow) — each group gets its own evidence +
  // hypothesis + solutions. Opens the first initiative on success.
  const runSplit = useCallback(async (result: Record<string, unknown>, groups: SplitGroup[], productId: string | null = null) => {
    setStatus("creating");
    setError(null);
    try {
      const inits = await splitInitiative({ result, groups, product_id: productId, thread_id: remoteId, message_id: messageId });
      const first = inits[0] as { id: string; name?: string } | undefined;
      if (first?.id) {
        setInitiative({ id: first.id, name: first.name || "" });
        setStatus("done");
        openInitiative(first.id);
      } else {
        setStatus("idle");
      }
    } catch (e) {
      setError((e as { message?: string })?.message || "Could not create the initiatives.");
      setStatus("error");
    }
  }, [remoteId, messageId, openInitiative]);

  const handleClick = useCallback(async () => {
    if (status === "building") {
      handleCancel();
      return;
    }
    if (status === "invoking" || status === "creating") return;
    if (status === "done" && initiative) {
      openInitiative(initiative.id);
      return;
    }
    if (!question) {
      setStatus("error");
      setError("Couldn't find the original question for this investigation.");
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("invoking");
    setError(null);
    // The chat investigation already ran and SAVED its full result server-side (keyed by the question).
    // Read that and map it directly — we NEVER re-run the investigation. On a miss (an older run from
    // before results were saved), tell the user to re-run it in chat instead of a silent rebuild.
    let result: Record<string, unknown> | null = null;
    try {
      result = await fetchCachedInvResult(messageId, question, controller.signal);
    } catch {
      result = null;
    }
    if (controller.signal.aborted) return;
    if (!result) {
      setStatus("error");
      setError(
        "This investigation's data wasn't saved (it's an older run). Re-run the investigation in " +
          "chat, then click Generate again — new runs are saved instantly, so Generate is immediate.",
      );
      return;
    }
    // ALWAYS ask before creating (Claude/GPT-style clarify-before-act): WHICH PRODUCT this initiative
    // belongs to, and — when there are MULTIPLE distinct issues — how to split them so each initiative
    // gets its OWN evidence + hypothesis + solutions. The docked form asks the product every time
    // (even a 0-hypothesis result), so an investigation is never silently filed under no product.
    const hyps = hypsFromResult(result);
    setStatus("idle");
    setSplitData({ result, hyps });
  }, [status, initiative, question, messageId, openInitiative, handleCancel, runCreate]);

  // The split question committed a choice: null groups = "merge into one" → normal create; N groups = split.
  const onSplitConfirm = useCallback(
    (groups: SplitGroup[] | null, productId: string | null) => {
      const data = splitData;
      if (!data) return;
      setSplitData(null);   // the docked question clears the INSTANT Create is clicked; the build runs on the button.
      if (!groups) runCreate(data.result, productId);
      else runSplit(data.result, groups, productId);
    },
    [splitData, runCreate, runSplit],
  );

  // Dock the split question ABOVE the composer (base.tsx <DockedQuestions/>) — the same premium
  // dock the scrape config + the investigation gate use, so EVERY AI→user question lives on the
  // text bar, never a centered modal over the conversation. Registered while splitData is set,
  // cleared on answer/cancel/unmount (the action bar is pinned meanwhile — see the effect above).
  const splitDockId = messageId ? `split-${messageId}` : "split-question";
  useEffect(() => {
    if (!splitData) return;
    openDock({
      id: splitDockId,
      render: () => (
        <SplitForm
          hyps={splitData.hyps}
          onCancel={() => setSplitData(null)}
          onConfirm={onSplitConfirm}
        />
      ),
    });
    return () => closeDock(splitDockId);
  }, [splitData, splitDockId, openDock, closeDock, onSplitConfirm]);

  if (!isInvestigation || isRunning) return null;

  let btn: React.ReactNode;
  if (status === "invoking" || status === "creating") {
    btn = (
      <TooltipIconButton tooltip="Generating the initiative from this investigation's saved data…" disabled>
        <Loader2Icon className="animate-spin" />
      </TooltipIconButton>
    );
  } else if (status === "building") {
    const step = buildStep ? ` — ${buildStep}` : "";
    btn = (
      <TooltipIconButton
        tooltip={`Building the initiative${step} (running in the background — feel free to navigate away). Click to stop.`}
        onClick={handleClick}
      >
        <CircleStopIcon />
      </TooltipIconButton>
    );
  } else if (status === "done" && initiative) {
    btn = (
      <TooltipIconButton
        tooltip={initiative.name ? `Open “${initiative.name}”` : "Open the initiative"}
        onClick={handleClick}
      >
        <ExternalLinkIcon />
      </TooltipIconButton>
    );
  } else if (status === "error") {
    btn = (
      <TooltipIconButton tooltip={`${error || "Could not create the initiative."} Click to retry.`} onClick={handleClick}>
        <AlertTriangleIcon />
      </TooltipIconButton>
    );
  } else {
    btn = (
      <TooltipIconButton tooltip="Generate initiative from this investigation" onClick={handleClick}>
        <RocketIcon />
      </TooltipIconButton>
    );
  }

  // The split question renders at the composer dock (registered by the effect above), not here —
  // so this component only owns the action-bar button.
  return btn;
}
