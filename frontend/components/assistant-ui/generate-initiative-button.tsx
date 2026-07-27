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
import { onInitiativesChanged } from "@/lib/initiativesApi";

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
  // TWO DEAD COMPARISONS, BOTH FIXED 2026-07-26 — this is why the dialog always offered ~3 issues
  // no matter what the investigation actually found:
  //
  //  1. `result.ruled_out` is a list of OBJECTS, not ids (brain/read/casefile.py `derive_ruled_out`
  //     returns {hypothesis, why, label, id, evidence_against, assessment}). `String({...})` is
  //     "[object Object]", so `ruledOut.has(id)` was NEVER true and the exclusion never fired.
  //     ⚠️ Do NOT "fix" this by simply reading `x.id`: derive_ruled_out emits an entry for EVERY
  //     non-primary hypothesis (labelled "ruled out" OR merely "unsupported by the current
  //     evidence"), so an id-only parse would collapse the list to exactly 1 every single time.
  //     Only a genuine `assessment === "ruled_out"` counts.
  //  2. The result key is `primary` (brain/read/agentic/tools.py + investigate_all.py). Only the
  //     PERSISTED INITIATIVE column is called `primary_hyp_id` (server.py maps it on the way in).
  //     Reading `primary_hyp_id` here always yielded "", so `isPrimary` was always false and the
  //     "the primary is always kept" guarantee below never applied — a winning hypothesis with an
  //     empty `evidence_for` was silently dropped.
  const ruledOut = new Set(
    (Array.isArray(result?.ruled_out) ? (result?.ruled_out as unknown[]) : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .filter((x) => String(x.assessment ?? "").toLowerCase() === "ruled_out")
      .map((x) => String(x.id ?? ""))
      .filter(Boolean),
  );
  const primaryId = String((result?.primary ?? result?.primary_hyp_id ?? "") as string).trim();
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
  { id: "separate", label: "Separate", desc: "One initiative per issue — each keeps its own evidence, hypothesis & solutions" },
  { id: "merge", label: "Merge into one", desc: "Treat every issue as a single combined problem" },
  { id: "custom", label: "Custom grouping", desc: "Group them yourself — merge the ones that share a root cause" },
];

/* WHICH MODE IS ACTUALLY RECOMMENDED — derived from THIS investigation's own output, not pinned to
   one row. "Recommended" used to be hardcoded on `separate`, so it advised splitting even when the
   investigation had found one root cause described three ways.

   The signal is already in the result: how much the hypothesis STATEMENTS overlap. Competing
   explanations of a single problem restate the same nouns (checkout, promo, v2.2.1); genuinely
   distinct problems don't. Deterministic Jaccard over content tokens — same investigation always
   gets the same advice, and it moves when the content does. */
const _STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "were", "be",
  "been", "that", "this", "these", "those", "with", "by", "at", "from", "as", "it", "its", "has",
  "have", "had", "not", "but", "after", "before", "during", "which", "when", "than", "then", "due",
  "causing", "caused", "cause", "likely", "may", "might", "some", "more", "most", "into",
]);

function _tokens(s: string): Set<string> {
  return new Set(
    (s || "").toLowerCase().match(/[a-z0-9][a-z0-9._-]{2,}/g)?.filter((w) => !_STOPWORDS.has(w)) ?? [],
  );
}

function recommendedMode(hyps: Hyp[]): SplitMode {
  if (hyps.length <= 1) return "merge";
  const sets = hyps.map((h) => _tokens(h.statement));
  const scores: number[] = [];
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      const a = sets[i];
      const b = sets[j];
      if (!a.size || !b.size) continue;
      let inter = 0;
      a.forEach((t) => { if (b.has(t)) inter += 1; });
      scores.push(inter / (a.size + b.size - inter));      // Jaccard
    }
  }
  if (!scores.length) return "separate";
  const mean = scores.reduce((x, y) => x + y, 0) / scores.length;
  // Calibrated on the shape of real R8 output: competing restatements of one root cause share most
  // of their content words; independent problems share almost none.
  if (mean >= 0.5) return "merge";                          // near-restatements of one problem
  if (mean >= 0.22) return "custom";                        // partly overlapping — let the PM group
  return "separate";                                        // genuinely distinct problems
}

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
  // the mode this INVESTIGATION's content recommends — also the pre-selected default, so the
  // common case stays one click
  const recommended = useMemo(() => recommendedMode(hyps), [hyps]);
  const [mode, setMode] = useState<SplitMode>(recommended);
  const [assign, setAssign] = useState<number[]>(() => hyps.map((_, i) => i + 1));
  // WHICH issues to create at all (the "select just one of many" ask). Everything on by default —
  // the previous behaviour — but any issue can now be dropped, so a PM who only cares about one of
  // five gets exactly one initiative instead of five.
  const [picked, setPicked] = useState<boolean[]>(() => hyps.map(() => true));
  const [products, setProducts] = useState<Product[] | null>(null);
  const [productId, setProductId] = useState<string>("");   // "" = no product
  const chosen = useMemo(() => hyps.filter((_, i) => picked[i]), [hyps, picked]);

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
    if (!chosen.length) return 0;
    if (!multi || mode === "merge") return 1;
    if (mode === "separate") return chosen.length;
    return new Set(hyps.map((_, i) => (picked[i] ? assign[i] || 1 : null)).filter((g) => g !== null)).size;
  }, [multi, mode, assign, picked, chosen.length, hyps]);

  const buildGroups = useCallback((): SplitGroup[] | null => {
    // `null` = "one initiative from the WHOLE result" (runCreate). That is only correct when the
    // user genuinely wants everything merged. When they DESELECTED issues, a null would hand the
    // backend the full unscoped result and quietly re-include what they just removed — so a
    // narrowed selection always goes down the split path, even at one group.
    const sel = hyps.map((h, i) => ({ h, i })).filter(({ i }) => picked[i]);
    if (!sel.length) return null;
    const narrowed = sel.length < hyps.length;
    if (!multi || (mode === "merge" && !narrowed)) return null;
    if (mode === "merge") {
      return [{ label: shortLabel(sel[0].h.statement), hyp_ids: sel.map(({ h }) => h.id) }];
    }
    if (mode === "separate") return sel.map(({ h }) => ({ label: shortLabel(h.statement), hyp_ids: [h.id] }));
    const buckets = new Map<number, string[]>();
    sel.forEach(({ h, i }) => {
      const g = assign[i] || 1;
      if (!buckets.has(g)) buckets.set(g, []);
      buckets.get(g)!.push(h.id);
    });
    const groups = [...buckets.values()].map((ids) => {
      const first = hyps.find((h) => h.id === ids[0]);
      return { label: first ? shortLabel(first.statement) : undefined, hyp_ids: ids };
    });
    if (!groups.length) return null;
    return groups.length === 1 && !narrowed ? null : groups;
  }, [multi, mode, assign, picked, hyps]);

  const commit = () => onConfirm(buildGroups(), productId || null);

  /* All chrome lives in `.aui-sf-*` (app/styles/aichat.css) — token-driven so it tracks the
     product's light/dark themes. The workspace ACCENT appears in exactly one place: the
     selected mode's radio + hairline tint. Numbers and the commit button use the product ink. */
  return (
    <div className="aui-split-form">
      <div className="aui-sf-head">
        <div className="aui-sf-head-l">
          <span className="aui-sf-ico"><LayersIcon size={14} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="aui-sf-title">
              {multi ? `${hyps.length} distinct issues in this investigation` : "Create an initiative"}
            </div>
            <div className="aui-sf-sub">
              {multi
                ? "Choose how to turn them into initiatives — each one keeps its own evidence, hypothesis & solutions."
                : "Built from this investigation's evidence, hypothesis & solutions."}
            </div>
          </div>
        </div>
        <button className="aui-sf-x" onClick={onCancel} aria-label="Cancel"><XIcon size={15} /></button>
      </div>

      {/* bounded so the dock never overtakes the composer; header + footer stay pinned */}
      <div className="aui-sf-body">
        {multi ? (
          <div className="aui-sf-modes" role="radiogroup" aria-label="How to create initiatives">
            {SPLIT_MODES.map((m) => {
              const on = mode === m.id;
              return (
                <button key={m.id} type="button" role="radio" aria-checked={on}
                  className={`aui-sf-mode${on ? " is-on" : ""}`} onClick={() => setMode(m.id)}>
                  <span className="aui-sf-radio">{on ? <i /> : null}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="aui-sf-mode-l">
                      {m.label}
                      {/* the tag follows THIS investigation's own content (see recommendedMode) —
                          it is not pinned to one row any more */}
                      {m.id === recommended ? <span className="aui-sf-tag">Recommended</span> : null}
                    </span>
                    <span className="aui-sf-mode-d">{m.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* the issues — accurate to the investigation's hypotheses. With more than one, each row is
            SELECTABLE so a PM can create just the one they care about instead of all of them. */}
        <div className={`aui-sf-issues${multi ? " aui-sf-issues--sep" : ""}`}>
          {hyps.map((h, i) => (
            <div className={`aui-sf-issue${multi && !picked[i] ? " is-off" : ""}`} key={h.id}>
              {multi ? (
                <input
                  type="checkbox"
                  className="aui-sf-pick"
                  checked={picked[i]}
                  aria-label={`Create an initiative for issue ${i + 1}`}
                  onChange={() => setPicked((p) => p.map((v, j) => (j === i ? !v : v)))}
                />
              ) : null}
              <span className="aui-sf-n">{i + 1}</span>
              <span className="aui-sf-txt">{shortLabel(h.statement, 130)}</span>
              <span className="aui-sf-ev">{h.evidence} evidence</span>
              {multi && mode === "custom" && picked[i] ? (
                <span className="aui-sf-selwrap">
                  <select className="aui-sf-sel" value={assign[i]} aria-label={`Group for issue ${i + 1}`}
                    onChange={(e) => { const v = Number(e.target.value); setAssign((a) => a.map((x, j) => (j === i ? v : x))); }}>
                    {hyps.map((_, g) => <option key={g} value={g + 1}>Group {g + 1}</option>)}
                  </select>
                </span>
              ) : null}
            </div>
          ))}
        </div>

        {/* product link — the created initiative(s) are added to this product by default */}
        <div className="aui-sf-prod">
          <span className="aui-sf-prod-l">Product</span>
          <span className="aui-sf-selwrap">
            <select className="aui-sf-sel" value={productId} aria-label="Link to a product"
              onChange={(e) => setProductId(e.target.value)}>
              <option value="">No product</option>
              {(products || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </span>
        </div>
      </div>

      <div className="aui-sf-foot">
        <span className="aui-sf-count">
          {groupCount === 0
            ? "Select at least one issue"
            : <>Creates <b>{groupCount}</b> {groupCount === 1 ? "initiative" : "initiatives"}</>}
        </span>
        <span className="aui-sf-acts">
          <button type="button" className="aui-sf-btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="aui-sf-btn aui-sf-btn--go" onClick={commit} disabled={groupCount === 0}>
            {groupCount <= 1 ? "Create initiative" : `Create ${groupCount} initiatives`}
          </button>
        </span>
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

  /* REGENERATE AFTER DELETE.
   *
   * The backend never blocked this: its guard is a LIVE query (`initiatives.find_by_thread`) and
   * deleting the row clears it, so a re-POST would have succeeded all along. The blocker was THIS
   * component's own state — once a build succeeded, `status` stayed "done" with `initiative` set,
   * and `handleClick` short-circuits that case into "open the initiative". The action bar for the
   * last message never unmounts, so the stale pair survived until the user switched threads and
   * back — which is exactly the workaround they had to discover.
   *
   * Reset on the same signal every tag-picker listens to. A deleted initiative should leave the
   * button offering to generate again, not pointing at a row that no longer exists.
   */
  useEffect(() => onInitiativesChanged((d: { reason?: string }) => {
    // ONLY on delete. The same channel fires on 'created' — and THIS button is what creates —
    // so reacting to every reason would wipe the just-built initiative the instant it appeared.
    if (d?.reason !== "deleted") return;
    setInitiative((prev) => {
      if (!prev) return prev;
      setStatus("idle");
      setError(null);
      setBuildStep(null);
      return null;
    });
  }), []);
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
    // ASK ONLY WHEN THERE IS SOMETHING TO ASK (2026-07-26). The dialog exists to decide how to
    // SPLIT several distinct issues; with one issue (or none) there is no split decision, and the
    // form was showing purely to ask for a product — a question the PM can answer on the initiative
    // itself. So a single-issue investigation now creates its ONE initiative straight away, no
    // popup. A workspace with exactly one product still gets that product linked, because there is
    // only one right answer; with several, the initiative is created unlinked rather than guessed.
    const hyps = hypsFromResult(result);
    if (hyps.length <= 1) {
      let productId: string | null = null;
      try {
        const list = (await listProducts()) as unknown;
        const ps = (Array.isArray(list) ? list : []).map((p) => String((p as Product).id)).filter(Boolean);
        if (ps.length === 1) [productId] = ps;
      } catch {
        /* no product link — never block the create on the product lookup */
      }
      if (controller.signal.aborted) return;
      runCreate(result, productId);
      return;
    }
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
