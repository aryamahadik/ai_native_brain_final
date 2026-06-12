# Message.js — Chat message renderer and investigation display core

**Location:** `frontend/components/Message.js` · **Subsystem:** Frontend · Chat & Investigation Core UI · **~509 lines** · **Process:** Next.js frontend (browser; `.venv` FastAPI server delivers data via SSE/REST)

---

## What it is

`Message.js` is the single React component that renders every entry in the AI chat thread — both user turns and AI responses. For AI responses it is far more than a text bubble: it is the gating layer that decides which of four rendering modes to activate (live investigation with timeline, lookup results, raw-markdown investigation with inline LLM-placed charts, or plain chat reply), plays the animated reveal sequence (block-by-block fade-up + chart-element build-in), and wires clickable citation chips into the answer text so every cited fact is one click away from the source signal. It is the visual contract between the 45-60 second RJR reasoning engine and the end user.

---

## Where it sits

**Upstream (caller):** `app/page.js` — maps `messages` state array and renders one `<Message>` per entry. Passes props: `message` (full message object including `investigation.result`, `content`, `citations`, `animate`, `attachments`), `index`, `isLast`, `isStreaming`, `onOpenCitation` (opens `CitationDetailPanel`), `liveVizBuilding` (in-progress viz build state), `onVizTimelineComplete`, `onAnswerTypingChange`.

**Downstream (what Message renders):**
- `components/Timeline.js` — inside `InlineInvestigation` for expanded chain-of-thought toggle
- `components/Investigation.js` → `RjrThinking`, `LiveVizBuilding` — live reasoning progress cards
- `components/InvestigationViz.js` → `InvestigationViz`, `VizPanel` — chart panel renderer
- `components/InvestigationAnswer.js` — legacy answer renderer (non-investigation RJR path)
- `components/InvestigationFlow.js` — woven prose+report flow (legacy; not used when `isInvestigation`)
- `components/LookupResults.js` — lookup-route result table
- `components/report/ReportView.js` — lazy-loaded structured report renderer (R12, via `next/dynamic`)
- `lib/parseCaseFile.js` → `buildEvidenceCitations` — builds the `{ cite_id → { claim, node_id, timestamp } }` map from `result.evidence_chain` and `result.timeline`
- `react-markdown` + `remark-gfm` + `react-syntax-highlighter` (Prism/vscDarkPlus) — markdown+GFM+code rendering
- `Message.css`, `InvestigationViz.css` — all layout, animation keyframes (`ch-pop`, `ch-edge`, `ch-rise`, `ch-grow`, `ch-draw`, `ans-fade-up`, `chart-make`, `write-caret-blink`)

**Data touched (read-only):**
- `message.investigation.result` — the full RJR result object: `route`, `report`, `charts`, `visualizations`, `evidence_chain`, `timeline`, `cotText`, `thinkingSeconds`
- `message.content` — the AI prose answer text (markdown, may contain `[[CHART:ref]]` markers)
- `message.citations` — map of citation objects for `CitationChip`
- `message.attachments` — file attachment metadata (name, size, kind) for user turns
- `message.animate`, `message.id`, `message.isError`, `message.tokensPerSecond`

---

## Code walkthrough

### Imports and lazy load (lines 1–20)

`ReportView` is loaded via `next/dynamic` with `ssr: false` so recharts is never server-rendered. All other components are static imports. `buildEvidenceCitations` from `lib/parseCaseFile` is the only lib import — it constructs the citation lookup map used by `CitationChip`.

---

### `preprocessCitations(md)` (lines 24–28)

Transforms raw markdown before passing it to `ReactMarkdown`. Two replacements:
1. `]\s*[` → `] [` — normalizes adjacent citation brackets to have a space separator so `[1][2]` does not confuse the renderer.
2. `[(e?\d+)]` → `` `[$1]` `` — wraps citation references in backticks, causing ReactMarkdown to route them through the `code` component override, where they are intercepted by the `CITATION_RE` regex and rendered as `CitationChip` instead of inline code.

```js
const CITATION_RE = /^\[(e?\d+)\]$/;
out = out.replace(/\[(e?\d+)\]/g, '`[$1]`');
```

This is the bridge between the LLM's bracket citation syntax and the interactive citation chip UI.

---

### `fmtThinkingTime(seconds)` (lines 30–36)

Formats a raw elapsed-seconds float into human-readable duration: `<1s → Xms`, `<10s → X.Xs`, `<60s → Xs`, `≥60s → Xm Ys`. Used in the "Thought for 1m 23s" toggle label on `InlineInvestigation`.

---

### `isMeaningful(inv)` (lines 38–40)

Guard that returns true only if the investigation object has either a `cotText` (chain-of-thought text) or a `route` string. Prevents rendering an empty collapse toggle for chat messages that have no reasoning to show.

---

### `useTypewriter(text, enabled, messageId)` — module-level `_answerTwDone` Set (lines 43–84)

A custom React hook that animates the AI answer text in word-by-word reveal. Key design decisions:

- **Module-level `_answerTwDone` Set:** persists across re-renders. Once a `messageId` completes its animation, it is added to this Set. Any subsequent render of that message (e.g. thread restore, re-mount) gets the full text immediately — animation runs exactly once per message, never on history replay.
- **Token splitting:** `src.split(/(\s+)/)` splits on whitespace boundaries (preserving the whitespace tokens). This keeps markdown structure intact (headings, bullets, code spans do not break mid-word).
- **Adaptive step size:** `step = Math.max(1, Math.ceil(total / 200))`. For a long 600-token answer, step = 3 (three tokens per interval tick) so the reveal completes in ~200 ticks × 30ms = ~6 seconds regardless of answer length. Short answers reveal slower word-by-word.
- **Interval:** 30ms per tick → ~33 fps, smooth without being distracting.
- **Disabled path:** if `!enabled` or already done, skips directly to showing the full text; hook still returns `{ shown, typing }` with the same shape.

```js
const step = Math.max(1, Math.ceil(total / 200));
const id = setInterval(() => {
  i += step;
  if (i >= total) { setShown(src); setTyping(false); ... }
  else { setShown(tokens.slice(0, i).join('')); }
}, 30);
```

---

### `fmtSize(bytes)` (lines 86–91)

Simple file-size formatter for attachment chips: B / KB / MB. Only shown when `a.size > 0`.

---

### `CitationChip({ id, citations, onOpenCitation })` (lines 93–110)

Renders a single inline citation reference. Strips the `e` prefix from evidence citations (so `e5` → displays as `5`). If `citations[id]` resolves to a full citation object AND `onOpenCitation` is provided, the chip becomes a button that fires `onOpenCitation(citation)` — opening the `CitationDetailPanel` modal with the source signal's claim, node_id, and timestamp. Keyboard accessible (`Enter`/`Space`). Non-resolving citations still render as inert styled chips.

---

### `CodeBlock({ language, value })` (lines 112–145)

Renders a syntax-highlighted code block with a copy button. Uses Prism/vscDarkPlus via `react-syntax-highlighter`. The header row shows the language label and a "Copy/Copied!" button with a 2s reset. Hard-coded dark theme (`#0d1117` background) matching GitHub's dark code style, font `var(--font-mono)`, 12.5px, 1.6 line-height. Trailing newline stripped (`value.replace(/\n$/, '')`).

---

### `CopyBtn({ text })` (lines 147–163)

Icon-only copy button (SVG sprite `#i-copy` → `#i-check` on success). Used in the message action bar. 2s reset. Uses `navigator.clipboard?.writeText` with optional chaining — silently degrades if clipboard API is unavailable.

---

### `InlineInvestigation({ investigation })` (lines 165–190)

Collapsible "Thought for X" toggle above an AI message. Renders only for `showInvestigation` path (non-RJR messages with a meaningful investigation). On expand, renders `<Timeline>` with `cotText`, `routeInfo` (route/tools/integrations/reason), `cotStreaming: false`. The chevron rotates 180° on open via CSS class `investigation-toggle--open`.

---

### `splitAnswerBlocks(content)` (lines 197–207) and `_revealDone` Set (line 208)

Splits the full LLM answer markdown into ordered reveal-blocks for `InvestigationMarkdown`. Algorithm:
1. Split the raw content on `[[CHART:ref]]` markers using a capturing regex — `String.split` with a capturing group preserves the delimiters as array entries.
2. Chart-marker entries become `{ kind: 'chart', ref }` blocks.
3. Text segments are further split on `\n{2,}` (blank lines) into paragraph blocks `{ kind: 'md', value }`, keeping tables and lists whole (they do not contain double-newlines internally).

This structure drives the sequential reveal: charts appear at the exact position the model placed them in the answer, interleaved with prose paragraphs.

`_revealDone` is a module-level Set (same pattern as `_answerTwDone`) — ensures the block reveal animation fires once per message and is skipped on re-render.

---

### `revealChart(root)` (lines 219–255) and animation constants

The graph-generation animation engine. Called via `requestAnimationFrame` on the chart's DOM root after `VizPanel` has painted. Guarded by:
- `_chartRevealed` (WeakSet) — runs once per DOM node, never re-fires on state changes
- `window.matchMedia('(prefers-reduced-motion: reduce)')` — skips all animation for accessibility

Then applies staggered CSS animations to discovered DOM elements within `root`:

| Selector | Animation | Timing |
|---|---|---|
| `.iviz-flow-node` | `ch-pop` (scale .82→1, spring) | 44ms, 80ms stagger per node |
| `.iviz-flow-connector-line/label/arrow` | `ch-edge` (fade in) | 50ms, 50ms stagger |
| `.iviz-tlt-row` | `ch-edge` (fade) | 40ms, 45ms stagger per row, max 40 |
| `.iviz-hyp-card` | `ch-rise` (translateY 12px→0) | 52ms, 90ms stagger |
| `.iviz-kpi-row > *, .iviz-chart-panel` | `ch-rise` | 50ms, 70ms stagger |
| `svg rect` | `ch-grow` (scaleY 0→1 from bottom, fill-box) | 50ms, 40ms stagger |
| `svg circle, ellipse` | `ch-pop` | 42ms, 45ms stagger |
| `svg path, line, polyline` | `ch-draw` (stroke-dashoffset L→0) | 55ms, 40ms stagger |

`getTotalLength()` is called on each SVG path to set `stroke-dasharray` and `stroke-dashoffset` — this is the "line drawing" effect. The `try/catch` silently skips elements not yet laid out. The `.chart-making` CSS class (opacity fade from 0 over 0.52s) masks the initial un-animated state, preventing a flash-then-hide on first paint.

Animation easing constants:
```js
const _CH_EASE   = 'cubic-bezier(.16,1,.3,1)';   // smooth decelerate
const _CH_SPRING = 'cubic-bezier(.34,1.56,.64,1)'; // overshoot spring
```

---

### `InlineChart({ viz, animate })` (lines 257–274)

Renders a single chart from the RJR result's `charts` map. Wraps `VizPanel` in a `<figure>` with a `ref`. On mount, fires `revealChart(ref.current)` via `requestAnimationFrame` when `animate` is true. Strips `**` from the title (`String(viz.title).replace(/\*\*/g, '')`) — catches LLM markdown leaking into chart titles.

---

### `InvestigationMarkdown({ content, charts, components, animate, messageId })` (lines 276–310)

The sequential block reveal renderer. Core logic:

1. `blocks = useMemo(() => splitAnswerBlocks(content), [content])` — memoized split.
2. `already` — true if `messageId` is in `_revealDone` OR `animate` is false. If already done, all blocks are shown immediately.
3. `revealed` state starts at `0` (or `blocks.length` if already done). Each `useEffect` tick reveals the next block after a delay:
   - First block: 60ms
   - Chart block: 460ms (longer — gives `VizPanel` time to paint before the `revealChart` RAF fires)
   - Markdown block: 190ms
4. Renders `blocks.slice(0, revealed)`: chart blocks become `<InlineChart>`, markdown blocks become `<ReactMarkdown>` wrapped in `<div className="ans-block ans-block--in">` (the `--in` class triggers the `ans-fade-up` CSS keyframe).
5. While `writing` (reveal in progress), appends `<span className="write-caret">` — the blinking write cursor.

For chat messages (no charts), `charts` is `null` — chart blocks simply render nothing, making the same component safe for plain chat replies.

---

### `Message` default export — render logic (lines 312–509)

The main component. Props: `message`, `index`, `isLast`, `isStreaming`, `onOpenCitation`, `liveVizBuilding`, `onVizTimelineComplete`, `onAnswerTypingChange`.

**Entry-delay stagger:** `delay = Math.min(index * 30, 120)` — messages 0-4 stagger in 30ms apart; beyond index 4 all animate at 120ms. Applied as `style={{ animationDelay }}` on the wrapper, driving the `fadeUp` CSS animation.

**Markdown `components` map (memoized on `[message.citations, onOpenCitation]`):**

The `code` renderer is the critical interception point:
```js
code: ({ className, children }) => {
  const trimmed = text.trim();
  const cite = trimmed.match(CITATION_RE);
  if (cite) return <CitationChip id={cite[1]} citations={message.citations} onOpenCitation={onOpenCitation} />;
  const match = /language-(\w+)/.exec(className || '');
  const multiline = text.includes('\n');
  if (match || multiline) return <CodeBlock language={match?.[1]} value={text} />;
  return <code className="inline-code">{children}</code>;
},
```
Priority: citation → fenced code block → inline code.

All other elements (`p`, `h1-h3`, `ul`, `ol`, `li`, `blockquote`, `a`, `table`, `strong`, `em`, `hr`) get scoped CSS class names from the `md-*` namespace. `table` is wrapped in `md-table-wrap` for horizontal scroll on mobile. Links force `target="_blank" rel="noopener noreferrer"`.

**Route detection flags:**

```js
const isRjr      = !isStreaming && message.investigation?.kind === 'rjr';
const hasReport   = isRjr && !!rjrResult?.report;
const useFlow     = hasReport && rjrResult?.route !== 'lookup';
const isInvestigation = isRjr && rjrResult?.route !== 'lookup';
```

- `isRjr`: message carries a completed RJR result
- `isInvestigation`: RJR + non-lookup route → use `InvestigationMarkdown` with inline charts
- `useFlow`: legacy woven flow (only when a structured `report` object exists AND not lookup) — coexists with but is separate from the raw markdown path
- Lookup route (`rjrResult?.route === 'lookup'`) renders `LookupResults` instead

**Citation map build:**
```js
const rjrCitations = useMemo(
  () => (isRjr ? buildEvidenceCitations(rjrResult) : null),
  [isRjr, rjrResult],
);
```
`buildEvidenceCitations` walks `result.evidence_chain` (array of `{ cite, claim, node_id, timestamp }`) and `result.timeline` (array of `{ ref, time }`) to build a flat map. This is passed as `message.citations` into the `components` map so `CitationChip` can resolve any `[F1]`/`[E2]` reference in the answer text.

**`onOpenReportCitation` adapter (memoized):** bridges the `ReportView`'s `(nodeIdOrRef, ref)` signature to `CitationDetailPanel`'s expected citation object shape. Falls back to `{ id: ref, node_id: nodeIdOrRef }` if the citation is not in the evidence map.

**Typewriter and viz gate:**
```js
const animate = !isUser && !isStreaming && !!message.animate;
const { shown, typing } = useTypewriter(message.content || '', animate, message.id);
const vizGate = liveVizBuilding ? liveVizBuilding.complete : true;
const showGraphs = isRjr && !typing && vizGate && message.investigation?.result?.visualizations?.length > 0;
```
- `animate` is only true for the newest message (set by `page.js` at push time).
- `vizGate`: charts/viz panels are withheld until the `liveVizBuilding` animation sequence completes (or is absent). This prevents charts from appearing before the animated "building" progress sequence finishes.
- `showGraphs`: gate for the legacy `InvestigationViz` panel — only shows after typing is done and viz gate is open.

**`onAnswerTypingChange` effect:** fires `onAnswerTypingChange(typing)` whenever `typing` changes for RJR messages. `page.js` uses this to block the viz timeline from starting until the answer text has finished revealing.

**AI bubble render tree (simplified order):**
1. `showInvestigation` → `<InlineInvestigation>` (collapsed CoT for non-RJR)
2. `isRjr && !liveVizBuilding?.running` → `<RjrThinking>` (static investigation stage summary)
3. `isRjr && route === 'lookup'` → `<LookupResults>`
4. `message-content` div:
   - `isInvestigation` → `<InvestigationMarkdown>` (raw markdown + inline charts)
   - `isRjr` (non-investigation) → `<InvestigationAnswer>` (legacy citation-tokenized prose)
   - else (chat/plain) → `<InvestigationMarkdown charts={null}>` (same block reveal, no charts)
   - `isStreaming` → `<span className="streaming-cursor">`
5. `isRjr && !typing && liveVizBuilding?.running` → `<LiveVizBuilding>` (progress animation)
6. `!isInvestigation && !useFlow && showGraphs` → `<InvestigationViz>` (legacy multi-panel charts)

**Actions bar (AI messages only, non-streaming):**
- `<CopyBtn>` (copies `message.content`)
- `message.tokensPerSecond` stat badge (when present)
- Thumbs-up / thumbs-down feedback buttons (rendered, not yet wired to a backend endpoint)
- Actions row is `opacity:0` by default; made visible on `message-wrapper--ai:hover` or when `isLast` (`.message-actions--visible`)

**User bubble render tree:**
- `message.attachments?.length > 0` → renders attachment chips (icon + name + size)
- `message.content && content !== '(see attached files)'` → renders the user text

---

## Data in → Data out

**Inputs (props):**

| Prop | Shape | Source |
|---|---|---|
| `message.role` | `'user'` \| `'assistant'` | `page.js` messages state |
| `message.content` | `string` (markdown, may have `[[CHART:ref]]`) | SSE answer stream or loaded thread row |
| `message.investigation` | `{ kind:'rjr', result, cotText, thinkingSeconds, route, tools, integrations, reason }` | parsed from `/api/investigate` SSE result |
| `message.investigation.result.evidence_chain` | `[{ cite, claim, node_id, timestamp }]` | RJR R10 synthesis output |
| `message.investigation.result.timeline` | `[{ ref, time, ... }]` | RJR casefile contract rows |
| `message.investigation.result.charts` | `{ ref: VizSpec }` | RJR R8/visualization output |
| `message.investigation.result.visualizations` | `VizSpec[]` | legacy multi-panel charts |
| `message.citations` | `{ id: { claim, node_id, timestamp } }` | built by `buildEvidenceCitations` |
| `message.animate` | `boolean` | set `true` only on first push in `page.js` |
| `message.id` | `string` | stable per-message id for animation dedup |
| `message.attachments` | `[{ kind, name, size }]` | user file upload metadata |
| `liveVizBuilding` | `{ running, complete, stages, startedAt }` \| `null` | `page.js` liveViz state |

**Outputs (rendered UI):**

- User turn: styled bubble with pre-wrap text and file attachment chips
- AI turn (investigation): sequential block-reveal markdown answer with inline charts that build-in element-by-element; clickable citation chips that open `CitationDetailPanel`; optional collapsed CoT timeline; optional lookup table; optional legacy viz panels
- AI turn (streaming): placeholder bubble with blinking cursor
- Events: `onOpenCitation(citationObj)` — fires when user clicks a citation chip; `onAnswerTypingChange(bool)` — fires when typewriter starts/stops; `onVizTimelineComplete()` — fires when `LiveVizBuilding` completes

---

## The moat

**Grounding at the glass pane.** The citation chip system is not decorative — every `[F1]`, `[E2]` marker in the LLM's answer text is intercepted at render time, looked up against the `evidence_chain` built from KG node IDs and exact evidence spans, and made clickable to the source signal's CitationDetailPanel. This means the UI enforces the hallucination firewall physically: a claim with no entry in `evidence_chain` renders as an inert chip, not a clickable one. The user can see at a glance which sentences are grounded vs orphaned.

**One-shot animation, never replayed.** Both `_answerTwDone` and `_revealDone` are module-level persistent Sets keyed on stable message IDs. History restores and re-renders never trigger the typewriter or block-reveal again. This is a non-trivial correctness property: without it, thread history would "retype" on every scroll, breaking the mental model that animations signal new information.

**LLM-placed charts, not template slots.** The `splitAnswerBlocks` / `[[CHART:ref]]` mechanism lets the model decide WHERE in its answer each visualization appears. The frontend does not impose a fixed template (timeline always first, charts at the bottom). The LLM places a `[[CHART:funnel]]` marker exactly where the funnel chart is most relevant to the prose. This requires the model to know the chart exists (it is given the chart data at synthesis time) AND the renderer to faithfully interleave prose and data at the model's chosen positions — a tighter model-UI contract than any fixed-slot report.

**Chart element animation tied to actual DOM shape.** `revealChart` does not animate pre-defined element classes — it queries the actual rendered DOM (`querySelectorAll('svg rect')`, `svg path`, etc.) and applies per-element stagger. `getTotalLength()` on SVG paths enables true stroke-draw animation rather than a fade. This works across all chart types (bar, line, flow, timeline table, hypothesis cards) without the animation layer knowing which chart type was rendered. The WeakSet guard ensures this fires once per DOM node lifecycle, not per React render.

**Viz gate prevents jarring simultaneous reveals.** The `vizGate` and `showGraphs` interlock ensures charts do not appear until: (a) the typewriter has finished revealing the answer text, AND (b) the `LiveVizBuilding` animation sequence has completed. Without this gate, a fast KG traversal result would pop charts onto the screen mid-sentence — a professional UX detail that distinguishes a product from a prototype.

**Route-aware rendering with zero regression.** The four render paths (investigation / lookup / RJR-no-report / chat) are gated by strict boolean logic that falls back cleanly: the `isInvestigation` / `isRjr` / lookup flags ensure that adding a new result shape in the backend (e.g., a `report` field) does not break the existing markdown path. Lookup results, chat messages, and streaming placeholders all route through the same component without if/else spaghetti.

---

## Website angle

- **"Every claim is one click from its source."** The citation chip system is the UI face of the hallucination firewall — demonstrate by clicking `[F3]` in an investigation answer and watching the exact source signal and evidence span open in a panel. No other AI product over SaaS data does this at the UI level.

- **"Charts appear exactly where the AI chose to put them."** The `[[CHART:ref]]` inline placement mechanism means the model's written narrative and its data visualizations are woven together at the model's chosen positions, not slotted into a fixed report template. Show a screenshot where a funnel chart appears mid-paragraph, surrounded by the prose that references it.

- **"Animations that build your data in, not just fade it in."** The `revealChart` engine draws SVG lines stroke-by-stroke, grows bars from their baseline, and stagger-pops flow-graph nodes — tied to the actual rendered chart DOM, not a canned transition. This is the visual proof that the data is real and being constructed, not pre-loaded.
