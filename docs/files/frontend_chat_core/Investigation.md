# Investigation.js — Live RJR pipeline renderer and cited-answer UI

**`frontend/components/Investigation.js`** · subsystem: Frontend · Chat & Investigation Core UI · ~1165 lines · Next.js frontend (browser, React 19)

---

## What it is

Investigation.js is the React component that renders the entire live investigation experience: the streaming "Thinking…" timeline while the RJR (Recall–Jury–Reason) pipeline runs, and the final grounded evidence panel after it finishes. It turns raw SSE stage events from `/api/investigate` into a real-time plan card timeline — one card per pipeline stage (decompose, scope, jury, hypothesize, debate, synthesize, and more) — that streams the model's chain-of-thought as it generates, collapses into a "Thought for Xs" box when done, and surfaces the cited evidence chain, event telemetry, hypotheses, ruled-out paths, and NLI grounding stats for the user to drill into. Every cited claim is a clickable inline expansion that fetches the source KG node's real payload without a page navigation.

---

## Where it sits

**Upstream callers:**
- `frontend/app/page.js` — the chat shell that drives the full investigation flow. It calls `runInvestigation` (from `lib/investigateStream.js`) on submit, accumulates `stages` and `result` state, and passes them as props to this component. It renders `<LiveThinking>` while streaming and `<RjrThinking>` in the history.
- `frontend/components/Investigation.css` — all styling (not documented here).

**Downstream calls this component makes:**
- `lib/investigateStream.js → fetchNode(nodeId)` — called inline when the user clicks a cited record to expand it. Hits `GET /api/graph/node/{id}` on the FastAPI server, which reads from the `atmos_kg` ArcadeDB graph.

**Exported API consumed by page.js:**
- Default export `Investigation` — used while actively streaming (live=true).
- `LiveThinking` — the open "Thinking… {elapsed}" dropdown with the streaming pipeline inside it.
- `RjrThinking` — the collapsed "Thought for Xs" box rendered in message history.
- `LiveVizBuilding` — parallel viz-stage timeline that starts after the cited answer typewriter finishes.
- `RjrDetails` — the grounded evidence panel (evidence chain, telemetry, hypotheses, ruled-out, subgraph, NLI stats).
- `isVizStage`, `filterVizStages`, `filterMainStages` — utility filters used by page.js to partition stage arrays.

**Data flow:**
```
SSE events (stage / progress / final)
  ↓  lib/investigateStream.js reader loop
  ↓  page.js onEvent accumulator
  ↓  Investigation.js props: stages[], result, live
     ├── RjrTimeline → StageCard (×N, one per stage)
     │     └── StageDetail (per-stage rich detail renderer)
     ├── LiveThinking wrapper (ticking elapsed timer)
     ├── RjrThinking wrapper (collapsed history view)
     ├── LiveVizBuilding (viz stages, post-answer)
     └── RjrDetails (evidence chain + telemetry + NLI stats)
           └── NodeDetailInline → fetchNode → /api/graph/node/{id}
```

---

## Code walkthrough

### Icon system (lines 10–58)

```js
const ICON_PATHS = { compass: ..., database: ..., split: ..., ... }
const STAGE_SPRITE = { target: 'i-target', database: 'i-db', ... }
```

`ICON_PATHS` is a static map from icon name strings to inline SVG path/shape elements (16×16 viewBox, monochrome, no external font dependency). `STAGE_SPRITE` maps a subset of those names to sprite `<use href>` ids for icons that also appear elsewhere in the product UI, so they reuse the mounted sprite sheet and don't duplicate SVG bytes.

`StageIcon({ name })` looks up `STAGE_SPRITE[name]` first and emits a sprite `<use>` if found; otherwise renders the bespoke inline path from `ICON_PATHS`, falling back to a minimal dot circle (`ICON_PATHS.default`). This guarantees the timeline never shows a broken icon regardless of what stage name the backend emits.

### Utility mark components (lines 62–80)

`Chev({ open })` — renders a chevron `<svg><use href="#i-chev-down" />` that rotates via CSS `.inv-chev.open`. Used by every collapsible disclosure.

`VerdictMark({ state, cls, title })` — renders `#i-check` / `#i-x` / `#i-minus` from the sprite sheet based on `state ∈ {ok, bad, *}`. Used by EvidenceItem (NLI grounding marks) and AgentTrace (grounded findings).

`CONF_CLASS = { high: 'ok', medium: 'warn', low: 'bad' }` — maps the investigation's three confidence tiers to CSS color classes. The `bad` low-confidence path is intentionally visible rather than hidden.

### Stage-partition utilities (lines 84–99)

```js
export function isVizStage(stage) {
  const k = stage?.stage || '';
  return k === 'visualize' || k.startsWith('viz_');
}
```

Viz stages (`viz_plan`, `viz_timeline`, `viz_flow`, `viz_impact`, `viz_graph`, `viz_theories`, `viz_ready`) stream AFTER the cited answer is delivered. They are separated from main pipeline stages so `RjrTimeline` and `LiveVizBuilding` can render independently without interleaving.

`filterMainStages` removes both the `route` stage (a silent routing decision, shown in its own tiny renderer) and all viz stages from the main pipeline display.

`VIZ_STAGE_ORDER` fixes a canonical sort for viz stages so a network reordering never scrambles the visual.

### Live-state helpers (lines 101–114)

`isThinkWaiting(stage)` — true when a `think` stage is still `running` and has no real chain-of-thought text yet (or only the placeholder string). Used to block the main pipeline reveal until thinking produces visible text, so the timeline doesn't jump ahead while the model is still forming its reasoning.

`shouldShowWaitMark(stages)` — returns true if the investigation hasn't yet passed the point where the route is known (i.e., no `decompose`, `retrieve`, or `think` stage seen). This prevents the timeline from showing "next up: Breaking down the question" before the routing decision fires, which would look like the UI knows the future.

### `useTypewriter` hook (lines 116–146)

```js
function useTypewriter(text, enabled, fresh = false) {
  const already = text && !fresh && _twDone.has(text);
  const shouldAnimate = enabled && !already;
  ...
  const step = Math.max(1, Math.ceil(total / 110));
  const id = setInterval(() => { i += step; setShown(tokens.slice(0, i).join('')); }, 22);
  ...
}
```

Word-by-word reveal at a fixed interval (22 ms per tick, stepping `ceil(tokens/110)` tokens per tick so any text completes in roughly 110 ticks ≈ 2.4 seconds regardless of length). The module-level `_twDone = new Set()` caches the text string of every animation that has completed; toggling a stage dropdown closed and open skips the reveal for text that already finished, preventing replay on user interaction.

Returns `{ shown, typing }`. The `typing` boolean drives cursor visibility.

`stageProseIdle` (lines 149–158) — checks whether both `cot` and `summary` typewriters have finished for the frontier card. Used to gate the "advance to next stage" logic, ensuring the user can read what just appeared before the next stage slides in.

### `MD` component (lines 161–175)

A minimal inline Markdown renderer: splits on `\n{2,}` for paragraphs and `**...**` for bold. Intentionally NOT a full Markdown parser — it renders only the two patterns the backend produces in `cot` and `summary` fields, avoiding a heavy dependency and preventing arbitrary HTML injection.

### `Bar` component (lines 177–180)

```js
function Bar({ value, max = 1 }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return <span className="inv-bar"><span className="inv-bar-fill" style={{ width: `${pct}%` }} /></span>;
}
```

Inline percentage bar clamped 0–100. Used in scope (cosine score bars), recall (per-subquestion coverage), and event breakdowns (event-name frequency).

### `EventBreakdown` (lines 183–264)

Renders the telemetry impact panel from the `events` stage detail:
- Header stats: total events, distinct actors, failed count (CSS `.bad`), succeeded count (CSS `.ok`), failure actor count.
- Version breakdown table: version / total / failed / succeeded / fail% — rows with `≥50%` failure rate are highlighted `.bad`.
- Top errors list (count per error message).
- Most-affected users chip list (actor + failure count).
- By-event-name bar chart (capped at 8 rows, proportional to `ev.total_events`).
- Sample failing events (up to 6) — each is an `ExpandableNode` that opens the source record inline.

This is the "Measured impact (telemetry)" section the user sees after a full investigation.

### `AgentTrace` (lines 271–308)

Renders the R8.5 evidence analyst agent's trace:
- `agent.summary` — free-text summary of what the agent concluded.
- `agent.findings` — grounded observations, each with a `VerdictMark(ok)` and optionally expandable `node_ids`.
- `agent.steps` — ordered exploration trace: each step shows a human-readable label from `TOOL_LABEL` (schema inspection / meaning search / record open / edge walk / path trace / event count) plus the input arguments.

`TOOL_LABEL` maps internal tool names to user-facing strings so the exploration trace reads as a narrative rather than an API dump.

### `StageDetail` (lines 311–469)

The per-stage detail renderer, dispatched by `stage.stage`:

| stage | what it renders |
|---|---|
| `events` | `EventBreakdown` |
| `agent` | `AgentTrace` |
| `route` | route name + reason string |
| `decompose` | ordered list of sub-questions |
| `scope` | topics entered (with cosine bars) + anchor entity chips + scope_size |
| `hypotheses_prelim` | preliminary hypothesis list (id + text) |
| `recall` | candidate count + per-subquestion top-N node chips (capped at 4 sub-questions × 4 nodes) |
| `score` | scorer name + candidate count + "(reproducible)" label |
| `jury` | funnel stats (judged → cleared ML → consensus → survivors) + survivor rows (ml score · label · per-vote verdict map · evidence span) |
| `hypothesize` | hypothesis list (id · statement · assessment badge · for/against signal ids) + timeline rows (time · source tag · label) |
| `debate` | PM lens paragraph, Engineer lens paragraph, counter-evidence, missing data |
| `synthesize` | confidence level + NLI grounding stats (entailed/checked/pass_rate%) |
| `viz_*` | planned views list, built panel type, ready visualizations chips |
| `retrieve` | hit rows (integration tag · label) |
| default | raw JSON `<pre>` if detail keys exist, otherwise nothing |

The jury renderer is the most structured — it shows the entire survivor funnel:
```js
<div className="inv-funnel">
  <span>{s.judged} judged</span><span>→ {s.passed_ml} cleared ML</span>
  <span>→ {s.passed_consensus} consensus</span><span className="inv-strong">→ {s.survivors} survivors</span>
</div>
```
Each survivor shows its ml score (the EmbeddingGemma cosine), per-vote verdict (e.g. `v0:relevant`), and the verbatim evidence span that locked the vote.

### `ThinkText` (lines 472–494)

Renders the `think` stage's chain-of-thought as flowing prose above the pipeline cards, NOT as a stage card. Uses `useTypewriter` with the `live && hasRealCot` gate; reports `stillActive` back to `RjrTimeline` via `onThinkBusy` so the pipeline card reveal is blocked while thinking is still generating. Strips the `THINK_PLACEHOLDER` string so the user never sees the internal fallback.

### `StageCard` (lines 496–568)

The main timeline card component, one instance per pipeline stage.

**Running state detection:**
```js
const running = stage.status === 'running' || (live && isFrontier && stage.status !== 'done');
```
Frontier cards are treated as running even before a `status=done` event arrives, so the spinner and streaming UI activate immediately.

**Chain-of-thought render strategy:**
```js
{stage.status === 'running' ? cot : (animate ? cotShown : cot)}
```
A running stage's `cot` is streamed directly (no typewriter reset on every SSE update — was the source of a visible stutter bug). Done stages play the typewriter reveal on first display, then skip it on subsequent renders (via `_twDone`).

**Summary sequencing:** the summary (a green-checked one-line conclusion) only appears after the `cot` typewriter reaches the end of the cot text (`cotComplete`), preventing the summary from racing ahead of the reasoning.

**Auto-scroll:** `cotRef.current.scrollTop = cotRef.current.scrollHeight` pins the COT box to the latest line while the stage is still running, so streaming text scrolls naturally.

**Progress bar:** if `stage.progress = { done, total }` is present (e.g. for the jury stage), a `Bar` with a `done/total` counter renders in the card header.

**Disclosure:** clicking the card header toggles `open`, which reveals `StageDetail`. Disabled when `hasDetail` is false (no gratuitous pointer cursor on detail-less cards).

### `EvidenceItem` (lines 570–585)

One claim in the evidence chain. Renders the NLI verdict mark (`ok` = entailed, `bad` = contradicted, `dim` = unchecked), the claim text, and a cite button. If `c.node_id` is present, the cite button is active and clicking it mounts a `NodeDetailInline` dropdown below the claim.

### `readableFields` (lines 590–606)

```js
const _SKIP_FIELD = /^(\$|uuid$|insert_id$|_id$|id$|object$|api_version$|livemode$|pending_webhooks$|content_hash$)/i;
function readableFields(obj, depth = 0, prefix = '', out = []) { ... }
```

Recursively walks a raw payload object (up to depth 2, cap 18 fields) and extracts human-readable key-value pairs, skipping internal/noise fields matching `_SKIP_FIELD`. Array values are joined up to 6 elements. String values are sliced at 120 chars. This powers the "real structured fields" view in `NodeDetailInline` for records that have no narrative text (Stripe charges, Amplitude events, etc.) — the user sees `user_id`, `event_type`, `version`, `amount`, `error` rather than a blank panel.

### `NodeDetailInline` (lines 609–668)

```js
function NodeDetailInline({ nodeId }) {
  const [data, setData] = useState(undefined);
  useEffect(() => {
    let alive = true;
    setData(undefined);
    fetchNode(nodeId).then((d) => { if (alive) setData(d || null); });
    return () => { alive = false; };
  }, [nodeId]);
  ...
}
```

Fetches a single KG node from `/api/graph/node/{id}` on mount (with a cleanup `alive` guard to prevent state updates after unmount). Renders:
- Node label (markdown-cleaned via `cleanLabel`).
- Metadata line: integration · stream · entity_type.
- `normalized_text` if the record has narrative content.
- Structured fields via `readableFields` for records without text.
- Up to 8 facts from `kg_node_facts` (predicate + value, underscore-humanized).
- Up to 8 neighbors (inbound + outbound, edge_type → label chips).

Loading state shows a spinner; `null` or error response shows "No detail available." This is intentionally designed as a non-blocking inline dropdown — it never navigates away from the investigation.

### `cleanLabel` (line 672)

```js
function cleanLabel(s) {
  return String(s || '').replace(/\*\*/g, '').replace(/__/g, '').trim().slice(0, 120);
}
```

Strips leaked markdown bold markers (`**...**`, `__...__`) from KG labels — a known backend artifact where LLM-generated topic names sometimes include them. Mirrored from the backend's `_node_label()` helper.

### `ExpandableNode` (lines 676–687)

A reusable button that, when clicked, mounts `NodeDetailInline` below itself as an inline dropdown. Used in: jury survivor sample_failures, subgraph node chips, evidence hits, and agent findings. The `id` prop gates the click handler; passing no id renders a disabled button with no expansion.

### `Section` (lines 689–700)

A collapsible disclosure section with a chevron toggle, title, and optional count badge. `defaultOpen` controls initial state. All sections in `RjrDetails` (Evidence chain, Measured impact, Graph exploration, Hypotheses, Ruled out, Missing data, Evidence graph) are wrapped in `Section` instances. The "Graph exploration" and "Hypotheses" sections default to closed to reduce visual noise.

### `PIPELINE` constant and `nextStepTitle` (lines 704–737)

```js
const PIPELINE = [
  ['think', 'Thinking'],
  ['load', 'Loading the knowledge graph'],
  ['decompose', 'Breaking down the question'],
  ['scope', 'Picking the relevant topics'],
  ['hypotheses_prelim', 'Forming candidate explanations'],
  ['recall', 'Recalling connected evidence'],
  ['score', 'Scoring relevance'],
  ['jury', 'Convening the node jury'],
  ['events', 'Scanning behavioral & payment events'],
  ['bound', 'Bounding the evidence subgraph'],
  ['hypothesize', 'Reasoning over the evidence'],
  ['agent', 'Exploring the graph with tools'],
  ['debate', 'Pressure-testing the verdict'],
  ['synthesize', 'Writing the cited answer'],
];
```

The canonical 14-stage investigation pipeline in execution order. `nextStepTitle(stages)` scans `PIPELINE` for the first key not yet in the seen-stages set and returns its human title as the "pending" ghost card. Special-cased: lookup routes (`plan`/`retrieve`) never show investigation stage suggestions; the `think` stage is skipped in the "up next" scan because it's covered by the LiveThinking header.

### `RjrTimeline` (lines 743–854)

The core timeline renderer. Central state: `revealed` (how many pipeline stage cards are currently shown), `frontierIdle` (whether the frontier card's typewriter has finished), `thinkBusy` (whether the think stage is still generating).

**Reveal strategy (live mode):**

In live mode, the OLD design used a sequential dwell queue — cards were revealed one at a time with a MIN_STAGE_MS=850ms dwell, waiting for each card's typewriter to complete before sliding in the next. This stalled the whole timeline behind any card with live streaming CoT (which, with real model reasoning, is most of them). The current design reveals stages immediately as their SSE events arrive:

```js
// Live: REAL-TIME — reveal stages the moment their events arrive
useEffect(() => {
  if (!live || blockReveal) return;
  if (pipelineLen > revealed) {
    setRevealed(pipelineLen);
    setFrontierIdle(false);
    revealedAtRef.current = Date.now();
  }
}, [live, blockReveal, pipelineLen, revealed]);
```

The 850ms minimum dwell is preserved only for the `tryAdvance` path (advancing past a frontier card), which is the non-live "done cards animating in" path. In live mode, the frontier card is always the latest received stage, streaming its own CoT directly.

**`blockReveal`:** true before any of `decompose`/`retrieve`/`think` has been seen (route unknown) or while `thinkBusy` is true. Prevents phantom stage reveals before the routing decision.

**`onFlowComplete` gate:** fires when all pipeline stages are revealed, the frontier is idle, and the last stage (if it's `synthesize`) is `done`. This is the signal to page.js that the investigation is complete and the cited answer should appear.

**"Up next" ghost card:** shown when `frontierIdle && revealed >= pipelineLen && nextStepTitle(visible) !== null`. Uses a spinner icon and `inv-title--pending` styling to indicate the step that is about to begin, giving the user a sense of forward progress.

Non-live mode (history rendering inside collapsed `RjrThinking`): `setRevealed(pipelineLen)` immediately so all cards appear without animation.

### `LiveVizBuilding` (lines 856–976)

An independent timeline for the visualization-building stages (`viz_plan`, `viz_timeline`, etc.) that activate after the cited answer typewriter finishes. Structurally identical to `RjrTimeline` but:
- Sorts stages by `VIZ_STAGE_ORDER` (network arrival order can differ from logical order).
- Has its own elapsed timer (200ms `setInterval`).
- Fires `onComplete` only when `viz_ready` stage is `done` AND all stages are revealed AND frontier is idle.
- Shows "Assembling visual summaries…" while `pipelineLen === 0` (waiting for first viz stage event).
- Has a collapsible `inv-viz-build-toggle` button so users can hide the tool timeline.

### `fmtSecs` (lines 978–984)

```js
function fmtSecs(s) {
  if (s < 1) return `${Math.round(s * 1000)}ms`;
  if (s < 60) return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return r ? `${m}m ${r}s` : `${m}m`;
}
```

Formats a float seconds value into human-readable form: sub-second → ms, <10s → one decimal, <60s → rounded, ≥60s → m+s. Used by both `LiveThinking` and `LiveVizBuilding` elapsed counters.

### `RjrThinking` (lines 988–1017)

The collapsed "Thought for Xs ▾" history view. Reads `investigation.thinkingSeconds` (precomputed) or falls back to `max(s.t)` across stages. Opens a disclosure containing a full non-live `RjrTimeline`, a saved viz stage section (if any), and `RjrDetails`. This is the component rendered in past messages in the chat history.

### `LiveThinking` (lines 1022–1055)

The open "Thinking… ▾" live view. Runs a 200ms elapsed timer. Passes `stages` through `filterMainStages` and renders `RjrTimeline` with `live=true`. Passes `hidePending={showWaitMark}` — while the route is unknown (no decompose/retrieve/think seen yet), the ghost "up next" card is suppressed and replaced by the `AtmosThinkingMark` animated logo instead.

### `RjrDetails` (lines 1059–1153)

The evidence panel rendered inside `RjrThinking`. Guards on `hasAny` — returns null if there is nothing substantive to show (no evidence chain, no events, no agent findings, no hypotheses, no subgraph). Renders:

1. **Confidence badge** — only if `result.confidence ≠ 'none'`, styled by `CONF_CLASS`.
2. **Evidence chain** (Section, default open) — `EvidenceItem` list with NLI verdict marks.
3. **Measured impact / telemetry** (Section, default open) — `EventBreakdown` from `result.events`.
4. **Graph exploration / agent** (Section, default closed) — `AgentTrace` from `result.agent`.
5. **Hypotheses considered** (Section, default closed) — hypothesis list with assessment badges.
6. **Ruled out** (Section, default closed) — list of `{ hypothesis, why }` pairs.
7. **What I'm not sure about** (Section, default closed) — `result.missing_data` + counter-evidence bullets.
8. **Evidence graph** (Section, default closed) — up to 40 `ExpandableNode` chips from `result.subgraph.nodes`.
9. **Matching records** (Section, default open) — for lookup route, list of `ExpandableNode` rows.
10. **NLI ground-check footer** — `entailed/checked claims` + optional caveat string.

### Default export `Investigation` (lines 1156–1164)

```js
export default function Investigation({ stages = [], result = null, live = false }) {
  const isChat = result && result.route === 'chat';
  if (isChat) return <div className="inv-chatreply"><MD text={result.answer} /></div>;
  return (
    <div className="investigation">
      <RjrTimeline stages={stages} live={live} />
    </div>
  );
}
```

The minimal active-streaming component used by page.js during a live run. Chat-route results render directly as `<MD>` prose (no timeline). Investigation/lookup routes render `RjrTimeline`. All post-completion rendering (the answer, the thinking box, the viz components) is handled by page.js using the named exports.

---

## Data in → Data out

**Props / inputs:**

| Component | Key props | Source |
|---|---|---|
| `Investigation` (default) | `stages[]`, `result`, `live` | page.js state from SSE accumulator |
| `LiveThinking` | `stages[]`, `startedAt`, `onFlowComplete` | page.js |
| `RjrThinking` | `investigation: { stages[], result, thinkingSeconds }` | page.js (prior message) |
| `LiveVizBuilding` | `stages[]`, `startedAt`, `onComplete`, `running` | page.js |
| `RjrDetails` | `result` | investigation result object |

**Stage object shape (from SSE `stage` events):**
```json
{
  "stage": "jury",
  "title": "Convening the node jury",
  "status": "running" | "done",
  "icon": "gavel",
  "t": 12.4,
  "cot": "Evaluating 144 candidate nodes against 4 hypotheses...",
  "summary": "37 survivors confirmed by consensus",
  "progress": { "done": 80, "total": 144 },
  "detail": { "stats": {...}, "survivors": [...] }
}
```

**Result object shape (from SSE `final` event, relevant to this file):**
```json
{
  "route": "investigation" | "lookup" | "chat",
  "confidence": "high" | "medium" | "low",
  "evidence_chain": [{ "claim": "...", "entailed": true, "nli_score": 0.87, "cite": "jira#AT-123", "node_id": "..." }],
  "events": { "total_events": 427, "failure_events": 287, "success_events": 92, ... },
  "agent": { "summary": "...", "findings": [...], "steps": [...] },
  "hypotheses": [{ "id": "H1", "statement": "...", "assessment": "supported" }],
  "ruled_out": [{ "hypothesis": "H2", "why": "no corroborating signal" }],
  "subgraph": { "nodes": [...], "edges": [...] },
  "grounding": { "entailed": 8, "checked": 11, "pass_rate": 0.73 },
  "caveat": "grounding weak: DeBERTa scores free prose near 0",
  "missing_data": "No Sentry data for the deploy window",
  "counter_evidence": [...]
}
```

**Inline node fetch — `fetchNode(nodeId)` response shape:**
```json
{
  "node": { "label": "...", "integration": "stripe", "stream": "charges", "entity_type": "..." },
  "source": { "normalized_text": "...", "payload": {...}, "structured_fields": {...} },
  "facts": [{ "predicate": "has_version", "value": "v2.2.1" }],
  "outbound": [{ "edge_type": "MENTIONS", "label": "promo-code SAVE20" }],
  "inbound": [{ "edge_type": "SHARED_ENTITY", "label": "checkout-service" }]
}
```

**Outputs:**
- Rendered investigation timeline (live or collapsed history).
- Inline node detail dropdowns on demand.
- `onFlowComplete` callback to page.js signaling the answer can be displayed.
- `onComplete` callback from `LiveVizBuilding` to page.js signaling viz panels are ready.

---

## The moat

**1. Transparent reasoning as a trust mechanism.** The timeline exposes every step the AI took — sub-question decomposition, which KG topics were entered and at what cosine score, how many candidates the jury evaluated, which were voted out and why, what counter-evidence was found and why it was weighed. This is not a UX flourish; it is the product's primary answer to "why should I trust this?" A conventional RAG chatbot returns an answer and maybe a citation list. This shows the entire reasoning chain, including hypotheses that were explicitly rejected and what data is acknowledged as missing. A PM can audit the investigation before acting on it.

**2. Grounding rendered at the claim level, not the document level.** Each evidence chain item carries its NLI verdict (`entailed` / `contradicted` / unchecked). `EvidenceItem` renders a per-claim `VerdictMark` with the raw `nli_score`. The user sees exactly which claims the DeBERTa NLI gate passed, not just a aggregate "grounded" badge. This makes the `caveat` field (e.g. "grounding weak: DeBERTa scores free prose near 0") transparent rather than hidden.

**3. Inline citation expansion without navigation.** `NodeDetailInline` fetches the actual source KG node — its raw text, its real structured payload fields (via `readableFields`), its extracted facts, and its graph neighbors — as an inline dropdown. The user can drill from "PromoValidationError in v2.2.1" in the evidence chain all the way to the Stripe charge payload or Sentry event body without leaving the investigation. Most analytics tools require a separate tab click and a context switch.

**4. Hallucination signals are surfaced, not suppressed.** The `ruled_out` section, `missing_data` field, `counter_evidence` list, and the "What I'm not sure about" section are all rendered in `RjrDetails`. The confidence badge is suppressed when `confidence === 'none'` (no evidence found). The NLI grounding footer shows the raw pass-rate. The system is designed to communicate uncertainty, not paper over it.

**5. Deterministic pipeline visibility prevents phantom results.** The `blockReveal` guard, `shouldShowWaitMark`, and `nextStepTitle` machinery ensure the live UI never shows a stage before its triggering event arrives and never suggests a "next step" inconsistent with the actual route taken. The `_twDone` cache prevents typewriter replays that would make historical results look actively-generated on every re-render. The component cannot be fooled into displaying investigation-stage suggestions during a lookup route.

**6. Scale-correct event telemetry.** `EventBreakdown` renders the `events` object produced by `events.intelligent_scan` — the TOPIC-FIRST event retrieval that was verified at 917k rows. The version breakdown table and per-actor failure chip list are grounded to actual event records, not estimated. The user gets "v2.2.1: 183 failed (99%)" derived from real field counts, not an LLM estimate.

**7. The cost is zero for the UI.** Every expensive computation (jury, PPR, NLI, EmbeddingGemma cosine) happens server-side in the system-python3 brain pipeline. The UI only renders what was computed. `fetchNode` is the only network call this component initiates, and it is lazy (only when a user explicitly clicks a citation). There is no client-side model inference.

---

## Website angle

- **"Every reasoning step, open to inspection" —** the live timeline shows the PM exactly how the AI reached its answer: which knowledge graph topics it entered, how many records the jury evaluated, which hypotheses were rejected and why, and what data was missing. Not a black box — a full audit trail.

- **"Click any cited claim to read the source in place" —** every citation in the investigation is a live link to the actual Stripe charge, Jira ticket, or Sentry event in the knowledge graph, expanding inline without leaving the answer. Proof point: a checkout-failure investigation shows PromoValidationError in v2.2.1, click it, see the raw Stripe payload and the connected Jira issue without switching tools.

- **"Uncertainty is first-class" —** the investigation explicitly names what it ruled out, what data was missing, and which claims failed the NLI grounding check. The confidence badge is suppressed when there is no evidence, not defaulted to "medium". This is what "no hallucination" looks like in a UI.
