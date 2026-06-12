# InvestigationFlow.js — Streaming woven answer: RJR prose spine with report visuals inline

**`frontend/components/InvestigationFlow.js`** · Frontend Chat & Investigation Core UI · ~522 lines · Next.js 15 / React 19 client component (browser only)

---

## What it is

`InvestigationFlow` is the primary answer renderer for a completed RJR (Recall–Jury–Reason) investigation. Instead of showing prose and charts as two separate panels, it weaves them into a single continuous reading experience: each section of the case-file prose (lead, "What happened", "Measured impact", "Verdict") is followed immediately by the report visuals that are contextually relevant to it. During streaming, each visual cluster fades in the moment its anchoring prose segment finishes typing — the charts appear exactly when the prose has just described what they show. The component also provides a quiet "Show the full breakdown" disclosure at the bottom for every remaining detail section not woven inline.

---

## Where it sits

**Callers:**
- `frontend/components/Message.js` — imports `InvestigationFlow` and renders it when `useFlow` is true (i.e., `isRjr && !!rjrResult?.report && route !== 'lookup'`). It passes `result` (the full investigation object), `report` (the composed `ReportSpec`), `content`/`shown` (the live-typed or full prose string), `typing` (boolean), `citations` (from `buildEvidenceCitations`), and `onOpenCitation`.
- `frontend/app/report-preview/page.js` — the dev/verify harness mounts `InvestigationFlow` with a fixture prose spine and the `.report-fixture.json` report when `?lead=0` is set, constrained to 720px so the preview exactly matches the chat column.

**Imports / dependencies:**
- `lib/parseCaseFile` — `tokenizeProse` (turns a prose string into a typed token stream: `text | bold | when | cite`) and `splitParagraphs` (splits on `\n{2,}`).
- `./report/SectionBlock` — the shared section shell used by `ReportView`; renders blocks via the REGISTRY and carries confidence pills, provenance chips, and collapsible accordion state.
- `./InvestigationAnswer.css` — shared `.case-*` typography rhythm (same as `InvestigationAnswer`).
- `./report/report.css` — report block CSS (`.rb-*`, `.report-*` classes).
- All ten block renderers from `./report/blocks/`: `ProseBlock`, `KpiRow`, `TimelineBlock`, `CausalChain`, `EvidenceTable`, `RuledOut`, `Caveats`, `ActionBar`, `CoverageStrip`, and `ChartBlock` (lazy-loaded via `next/dynamic`).

**Downstream:**
- Renders clickable citation chips (`CiteChip`) that call `onOpenCitation(meta)` → `CitationDetailPanel` in the chat shell.
- `SectionBlock` fires `forceOpen` (no accordion chrome) for woven visuals; the breakdown sections use the default collapsible behaviour from `SectionBlock`.

---

## Code walkthrough

### Module-level constants and lazy imports

```js
const ChartBlock = dynamic(() => import('./report/blocks/ChartBlock'), {
  ssr: false,
  loading: () => <div className="rb-stub" data-kind="chart">…</div>,
});
```
`ChartBlock` pulls in recharts and is lazy-loaded so the prose renders immediately on the first paint without blocking on the charting bundle. All other block renderers are statically imported.

```js
const REGISTRY = {
  prose: ProseBlock, kpi_row: KpiRow, timeline: TimelineBlock,
  chart: ChartBlock, causal_chain: CausalChain, evidence_table: EvidenceTable,
  ruled_out: RuledOut, caveats: Caveats, actions: ActionBar, coverage_strip: CoverageStrip,
};
```
The REGISTRY mirrors `ReportView`'s registry exactly. Any `block.kind` not present falls through to `SectionBlock`'s labeled stub (`rb-stub`), so the component never crashes on an unknown block kind.

```js
const PROSE_RESTATEMENT_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr']);
const ALWAYS_INLINE_IDS    = new Set(['kpis', 'impact', 'actions']);
```
Sections whose content is already expressed by the prose spine (`verdict-sticky`, `verdict-headline`, `tldr`) are suppressed entirely — they would be pure repetition. KPIs, impact, and actions are always woven inline and therefore excluded from the breakdown toggle.

```js
const STAGGER_MS    = 80;
const STAGGER_CAP_MS = 520;
```
History rendering staggers each woven visual cluster by 80 ms per index, capped at 520 ms total. This creates a calm cascading build without prolonged waiting.

---

### `segmentCaseFile(text)` — prose → ordered offset-bearing slices

```js
const SEGMENT_MARKERS = [
  { key: 'happened', title: 'What happened' },
  { key: 'impact',   title: 'Measured impact' },
  { key: 'verdict',  title: 'Verdict' },
];
```

For each marker, the function builds a regex `^##\s*<title>\s*$` (case-insensitive, multi-line) and calls `re.exec(t)` to find the heading's byte position. It records both `head` (the `##` line) and `bodyStart` (immediately after the heading newline). Positions are sorted by `head`.

The **lead** text before the first heading (if any) becomes a `{ key: 'lead', start: 0, end: positions[0].head }` segment. Each subsequent segment runs from its `head` to the next marker's `head` (or end of string), so the heading itself is included in the typed region — it types in together with its body.

If no markers are found, the entire text becomes a single `lead` segment and `hasSections: false` is returned, activating the robust fallback path in the plan builder.

Key difference from `parseCaseFile` in `lib/parseCaseFile.js`: this variant preserves `start`/`end` offsets into the full text string. Those offsets are required by the streaming reveal logic (`typedProse.slice(seg.start, Math.min(seg.end, typedLen))`), which `parseCaseFile` (which returns section text only) cannot support.

---

### `CiteChip({ id, citations, onOpenCitation })` — clickable evidence reference

Renders the `(F1)` / `(E3)` citation markers the RJR synthesis embeds in prose. It looks up `citations[id]` (built upstream by `buildEvidenceCitations` from `result.evidence_chain`). If the citation has a `node_id` AND `onOpenCitation` is provided, it becomes a keyboard-accessible button (role="button", tabIndex=0, Enter/Space handler). Chips are styled differently for fact refs (`F*` → `case-cite--fact`) vs telemetry/event refs (`E*` → `case-cite--telemetry`) via the `id.startsWith('E')` check.

---

### `RichParagraph({ text, citations, onOpenCitation })` — prose token → React nodes

Calls `tokenizeProse(text)` from `lib/parseCaseFile`, which uses four overlapping regex passes (with overlap detection) to produce a typed token stream:
- `text` → plain `<span>`
- `bold` (`**…**`) → `<strong>`
- `when` (date strings matching `MONTH d, YYYY [at HH:MM AM/PM UTC]`) → `<time className="case-when">`
- `cite` (`(F1)` paren form or bare `F1`/`E3`) → `<CiteChip>`

---

### `ProseSegment({ seg, visibleText, citations, onOpenCitation })` — segment → section DOM

Calls `splitParagraphs(visibleText)` (splits on `\n{2,}`, strips single newlines) then renders each paragraph as a `<RichParagraph>`. The segment key selects the wrapper:
- `lead` → `<div className="case-lead">` (no heading)
- `verdict` → `<section className="case-verdict">` with an `<h2>` and `case-verdict-body` inner div
- `happened` / `impact` / any other → `<section className="case-section">` with `<h2>` and `case-section-body`

This reuses the `InvestigationAnswer.css` `.case-*` classes so the prose typography is identical regardless of whether the full `InvestigationAnswer` component or `InvestigationFlow` renders it.

---

### `WovenVisual({ sections, registry, onOpenCitation, reduceMotion, staggerIndex })` — visual cluster

Renders one or more `SectionBlock` components with `forceOpen={true}` (no accordion chrome, no collapse toggle). The cluster is wrapped in a `div.iflow-visual` that carries either `iflow-visual--rise` (CSS animation class, with an inline `animationDelay` set to `Math.min(staggerIndex * 80, 520)` ms) or `iflow-visual--still` when `reduceMotion` is true. The `iflow-rise` keyframe is defined in the scoped `<style jsx>` below and moves from `opacity:0; transform:translateY(8px)` to `opacity:1; transform:translateY(0)` — an 8 px settle matching the report shell's own reveal.

The `forceOpen` prop on `SectionBlock` suppresses the collapsible state even for `layer:2` sections (which would otherwise default to collapsed), so woven visuals always appear fully open.

---

### `FullBreakdown({ sections, registry, onOpenCitation })` — remaining sections behind toggle

Renders all sections not placed inline (i.e., not in `placed`, not in `PROSE_RESTATEMENT_IDS`, not in `ALWAYS_INLINE_IDS`) using `SectionBlock` with their default disclosure state (collapsible for `layer:2`/`3`, open for `layer:1`). Sections get a `style={{ animationDelay: … }}` inline prop staggered at 80 ms each up to 900 ms. Wrapped in `BreakdownToggle`.

### `BreakdownToggle({ children })` — single quiet disclosure

Local state `[open, setOpen]`. Renders a `<button>` with class `report-appendix-toggle` (the same class used by `ReportView`'s appendix toggle, so visual language is identical). The chevron SVG uses `#i-chev-right` from the shared sprite. Body only mounts when `open` is true — no animation from the outside, sections inside animate via their own stagger.

---

### `InvestigationFlow` — main export

**Props:**
```js
{ result, report, content, shown, typing = false, citations, onOpenCitation }
```
- `result` — full investigation object (`result.answer` is the prose fallback when `content` is absent).
- `report` — the composed `ReportSpec` (`report.sections` is the section array).
- `content` — the full prose string (from the parent, which preprocesses citations).
- `shown` — the live-typed prefix during streaming (same length as `typedLen`).
- `typing` — true while the parent's typewriter is active.
- `citations` — `{ [ref]: { id, claim, node_id, timestamp } }` map from `buildEvidenceCitations`.
- `onOpenCitation` — callback invoked with the citation meta object.

**Step 1 — prose resolution:**
```js
const fullProse = (content ?? result?.answer ?? '') || '';
const typedProse = typing ? (shown ?? fullProse) : fullProse;
const typedLen = typedProse.length;
```
`fullProse` is the full string used for stable structural planning; `typedProse` / `typedLen` drive the streaming reveal.

**Step 2 — reduced-motion detection:**
```js
const reduceMotion = useMemo(
  () => typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  [],
);
```
Read once on mount; SSR-safe guard.

**Step 3 — section index:**
```js
const { byId, allSections } = useMemo(() => {
  const list = Array.isArray(report?.sections) ? report.sections.filter(Boolean) : [];
  const map = {};
  list.forEach((s) => { if (s?.id) map[s.id] = s; });
  return { byId: map, allSections: list };
}, [report]);
```
`byId` is a `{ [section.id]: section }` lookup. `allSections` preserves report order for the breakdown.

**Step 4 — plan computation (`useMemo` on `[fullProse, byId, allSections]`):**

This is the core logic. It runs once when the prose or report changes (not on every keystroke).

1. `segmentCaseFile(fullProse)` produces the ordered `segments` array with offsets.
2. A synthetic `timeSeriesSection` is built from the timeline section's first `chart` block only — so the time-series chart appears inline in the "What happened" zone while the full 40-event list stays in the breakdown.
3. `take(...ids)` is a closure over a `placed` Set. It finds sections by id (or the synthetic `flow-timeseries`), adds them to `placed`, and returns them. Calling `take` twice on the same id returns nothing on the second call — each section is placed at most once.
4. `hasImpactSeg` and `hasHappenedSeg` flags detect whether the prose contains dedicated `## Measured impact` / `## What happened` headings, enabling two separate anchor-matching strategies:
   - **Dedicated heading present:** the visual drops after its exact named segment.
   - **No dedicated heading:** fall back to regex matching on segment text:
     - `IMPACT_RE = /impact|measured|revenue|cost|\$|churn|failed|affected/i`
     - `HAPPENED_RE = /what happened|timeline|sequence|signal|began|deploy|started|first/i`
     - Verdict is explicitly excluded from receiving impact visuals (`seg.key !== 'verdict'`).
5. For each segment, the anchor rules decide which visual groups drop after it:
   - Impact anchor → `take('kpis', 'impact')` (KPI row then impact chart)
   - Happened anchor → `take('flow-timeseries')` (chart only, not the full event list)
   - Last segment → always `take('actions')`
6. **Robust fallback:** if after processing all segments `kpis`, `impact`, or `actions` are still unplaced (unknown prose structure), they are force-appended to the last segment's visual list (or to a synthetic segment if `woven` is empty). This guarantees the headline numbers are always visible regardless of LLM output variation.
7. `breakdown` is `allSections.filter(s => !PROSE_RESTATEMENT_IDS.has(s.id) && !ALWAYS_INLINE_IDS.has(s.id) && !placed.has(s.id))` — preserving report order, excluding anything already woven or suppressed.

**Step 5 — render:**

The empty-state guard:
```js
if (!fullProse && !allSections.length) return <div className="iflow-empty">No answer to display.</div>;
```

The streaming reveal predicate:
```js
const segDone = (seg) => !typing || typedLen >= (seg?.end ?? 0);
```
A visual cluster only renders when `typedLen` has passed the segment's `end` offset — meaning the prose for that segment has fully typed through.

The main render iterates `plan.woven`:
```js
{plan.woven.map(({ seg, visuals }, i) => {
  const visibleText = typing
    ? typedProse.slice(seg.start, Math.min(seg.end, typedLen))
    : seg.text;
  const revealVisuals = segDone(seg);
  …
  return (
    <div className="iflow-seg" key={…}>
      <ProseSegment seg={seg} visibleText={visibleText} … />
      {visuals.length > 0 && revealVisuals && (
        <WovenVisual sections={visuals} … />
      )}
    </div>
  );
})}
```
`visibleText` is sliced character-by-character from `typedProse` during streaming; when not streaming, it is simply `seg.text`. The `WovenVisual` only mounts (and thus only plays its entrance animation) once `revealVisuals` flips true.

After the woven segments, the streaming caret is shown while `typedLen < fullProse.length`:
```js
{typing && typedLen < fullProse.length && <span className="streaming-cursor" />}
```

The full breakdown mounts only after prose is complete:
```js
{(!typing || typedLen >= fullProse.length) && (
  <FullBreakdown sections={plan.breakdown} … />
)}
```

---

### Scoped CSS (`<style jsx>`)

Key rules:
- `.iflow` — `flex-direction:column; color:var(--ink)`.
- `.iflow-seg` — `flex-direction:column`; each segment owns its own prose + its visual.
- `.iflow :global(.iflow-visual)` — `margin-top:var(--s-6)` (32 px of air above each visual cluster); `.iflow :global(.iflow-visual > .report-section)` has `padding-top:0` so `SectionBlock`'s own top padding doesn't double up with the cluster margin.
- `.iflow-seg + .iflow-seg :global(.case-section)` / `.case-lead` — `margin-top:var(--s-6)` for symmetric 32 px above each prose segment that follows a visual, creating the cadence `prose → 32 → visual → 32 → prose`.
- `.iflow-seg:first-child :global(.case-lead)` — `margin-top:0` so there is no leading void at the top.
- `@keyframes iflow-rise` — `from { opacity:0; transform:translateY(8px) } to { opacity:1; transform:translateY(0) }`.
- `@media (prefers-reduced-motion: reduce)` — disables the animation on `.iflow-visual--rise`.

---

## Data in → Data out

**Inputs:**

| Prop | Type | Source |
|---|---|---|
| `result` | Investigation result object | `message.investigation.result` in `Message.js` |
| `result.answer` | string | RJR R10 synthesis prose (fallback when `content` absent) |
| `report` | ReportSpec | `rjrResult.report` — LLM-composed sections array |
| `report.sections[].id` | string | e.g. `'kpis'`, `'impact'`, `'timeline'`, `'actions'` |
| `report.sections[].blocks` | array | Block data for each renderer (kpi values, chart series, table rows, etc.) |
| `content` | string | Preprocessed prose from `Message.js` (`preprocessCitations(shown)`) |
| `shown` | string | Live-typed prefix during streaming (from `useTypewriter`) |
| `typing` | boolean | True while typewriter is active |
| `citations` | `{ [ref]: { id, claim, node_id, timestamp } }` | `buildEvidenceCitations(result)` from `lib/parseCaseFile` |
| `onOpenCitation` | `(meta) => void` | Bound in `Message.js` → `CitationDetailPanel` |

**Outputs (rendered UI):**

| Element | Condition |
|---|---|
| Prose segments with `case-*` typography, bold, time stamps, clickable citation chips | Always (per `plan.woven`) |
| KPI row + impact chart (woven inline after impact prose) | When `report.sections` contains `kpis` / `impact` |
| Time-series chart only (woven inline after "What happened") | When `report.sections.timeline` has a chart block |
| Action bar (woven after last prose segment) | When `report.sections.actions` exists |
| Streaming caret `<span class="streaming-cursor">` | While `typedLen < fullProse.length` |
| `FullBreakdown` toggle (remaining sections) | Once prose is fully typed |
| `iflow-empty` placeholder | When both prose and sections are absent |

---

## The moat

**Grounded, citation-threaded prose.** Every `(F1)` / `(E3)` token the RJR synthesis emits is traced back to a specific KG node via `buildEvidenceCitations` (which joins `result.evidence_chain` with `result.timeline`). The clickable chips give the PM the evidence behind every sentence — not a "sources" list at the bottom, but inline at the exact sentence where the claim appears. This is only possible because the RJR R10 synthesis was constrained to emit citations alongside claims, and the KG stores the exact `evidence_span` that made each node survive the jury.

**Structured-stream coherence.** The woven plan is computed once from `fullProse` (the complete answer) and cached in `useMemo`. During streaming, only the `visibleText` slice and `typedLen` comparisons change on each keypress — the plan never recomputes mid-stream. This means the structure is stable: a chart never jumps position as more text arrives, and the reveal predicate (`segDone`) is a simple integer comparison, not a layout effect.

**Robust by design against LLM output variance.** Real LLM answers vary in structure — the synthesis may or may not emit `## Measured impact` headings; the prose may discuss impact in the lead rather than a named section. The component handles this via two-tier anchor detection (named segment first, regex fallback second) and a hard fallback that pins KPIs and impact after the last segment if nothing else claimed them. The component explicitly documents: "It never crashes and always weaves at least the headline numbers + the impact chart."

**Prevents visual fragmentation.** Before this component, the answer and report were two separate panels — the PM had to scroll up to the prose and down to the charts, losing the causal thread. The woven layout makes the "why" and the "proof" spatially adjacent: the chart appears precisely where the prose says "event volume confirms the spike." This reduces the cognitive work of connecting prose claims to their evidence.

**Accessibility.** The reduced-motion check (`prefers-reduced-motion: reduce`) suppresses all entrance animations and stagger delays at the media-query level AND in the React class assignment (`iflow-visual--still` vs `--rise`), so the component is safe for users who experience motion discomfort. Citation chips are keyboard-navigable (tabIndex, Enter/Space handlers).

**Zero duplication architecture.** The component reuses `SectionBlock` (and its REGISTRY) directly from `ReportView` — there is no parallel renderer. The `forceOpen` prop tells `SectionBlock` to skip its accordion chrome; everything else (provenance chips, confidence pills, block dispatch) is identical. This means a fix to any block renderer (e.g., `ChartBlock`) automatically applies to both the standalone report view and the woven chat view.

**Cost-free rendering path.** The plan builder is a pure in-memory sort-and-filter over a small array (≤ ~20 sections). `ChartBlock` is lazy-loaded so the recharts bundle only parses after prose has painted. No additional network calls, no re-running any part of the RJR pipeline.

---

## Website angle

- **"Your investigation, not a report tab" — headline.** Proof point: the moment the AI finishes typing about the checkout drop, the impact chart and KPI row appear inline, in context. You read the why and see the proof in one scroll, not two.
- **Streaming-native design.** Charts fade in segment by segment as the AI types — not after it finishes. The UI is built around the RJR algorithm's structure (`## What happened` / `## Measured impact` / `## Verdict`) so the visual pacing matches the reasoning pacing.
- **Click any citation to inspect the evidence node.** Every `(F1)` in the prose is a live link to the underlying KG node — the exact signal, its text span, its confidence score, and which jury vote kept it. Investigators can audit every claim without leaving the answer.
