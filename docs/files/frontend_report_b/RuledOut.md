# RuledOut.js — Accordion renderer for tested-and-discarded investigation theories

**Location:** `frontend/components/report/blocks/RuledOut.js` · **Subsystem:** Frontend · Report Renderer B (timeline, actions, ruled-out, caveats, coverage, prose) · **~304 lines** · **Process:** Next.js 15 frontend (browser client component, `'use client'`)

---

## What it is

`RuledOut` is the React block component that renders every hypothesis the AI investigator tested and discarded (or kept as "possible"/"likely") during an investigation. It receives a structured `block.items` array where each item is a theory the reasoning engine evaluated, and presents each as a collapsed-by-default accordion row with: the hypothesis text, a coloured assessment badge (`Ruled out` / `Possible` / `Likely`), an explanatory "why" paragraph, and two evidence lanes (`Supports` / `Counters`) rendered as clickable citation chips that link directly to the underlying KG source nodes.

For the product, this component makes Atmos's epistemic transparency visible: instead of hiding the investigation's dead ends, it surfaces every theory the engine explicitly falsified alongside the evidence that ruled it out, so a PM or engineer can audit the reasoning path — not just the conclusion.

---

## Where it sits

**Upstream:**
- `ReportView.js` holds the block `registry` map (`{ ruled_out: RuledOut, … }`). `SectionBlock.js` resolves the `kind: 'ruled_out'` discriminator against that registry and renders `<RuledOut block={…} onOpenCitation={…} />`.
- The `block` prop originates from the LLM-composed `ReportSpec` JSON (produced by `brain/read/synthesize.py` via the R10 cited-synthesis stage and serialised into the SSE stream at `/api/investigate`).
- The `block.items[*].evidence_for` / `evidence_against` arrays carry opaque ref-IDs (e.g. `"F12"`, `"E4"`) that originate from the KG node provenance ledger assembled in `casefile.py` and threaded through the synthesiser.

**Downstream / calls:**
- `CiteChip` (`../CiteChip.js`) — renders each `[F12]`-style citation handle. The `onOpen` callback is wired to `onOpenCitation`, which is passed all the way from `Investigation.js`/`CaseReport.js` and opens a `CitationDetailPanel` when a chip is clicked.
- `cleanLabel` from `@/components/viz/vizTheme` — strips leaked markdown (e.g. `**…**` from LLM-generated hypothesis text) before rendering.
- Inline `<RuledOutStyles>` component injects scoped CSS at render time (see below).

**Does not read any DB table or call any API** — it is a pure render transform over the structured `block` prop.

---

## Code walkthrough

### `ASSESSMENT` constant map (lines 33–37)

```js
const ASSESSMENT = {
  ruled_out: { label: 'Ruled out', tone: 'neutral', strike: true },
  possible:  { label: 'Possible',  tone: 'warning', strike: false },
  likely:    { label: 'Likely',    tone: 'neutral', strike: false },
};
```

Three-way vocabulary matching the exact string values the LLM synthesiser emits for `item.assessment`. Each entry carries:
- `label` — display string in sentence case (not ALL-CAPS per the design brief).
- `tone` — maps to the shared `.rb-pill--{tone}` CSS modifier class from `report.css`, ensuring assessment badges use the same colour family as every other confidence/status pill in the report.
- `strike` — boolean that drives a `textDecoration: 'line-through'` inline style on the badge; only `ruled_out` theories are visually struck through, distinguishing discarded hypotheses from still-live ones.

Any unknown `assessment` value causes `AssessmentBadge` to return `null` silently — defensive.

---

### `usePrefersReducedMotion()` hook (lines 39–50)

```js
function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}
```

Reads the OS/browser `prefers-reduced-motion` media query on mount and subscribes to changes. Returns a boolean. The result is passed as `reduced` into every `Item` so that all CSS transitions — the chevron rotation and the `grid-template-rows` height reveal — are killed (`transition: none`) when the user has requested less motion. Optional-chaining on `addEventListener` / `removeEventListener` guards against older browsers and SSR (no `window`). The empty dependency array means the subscription is set up once.

---

### `AssessmentBadge({ assessment })` (lines 52–64)

Takes the raw `assessment` string from the LLM output and resolves it to a `<span>` pill via the `ASSESSMENT` map. The `tone` selects the shared `.rb-pill--{tone}` CSS class; the `strike` boolean controls the single inline style (`textDecoration: 'line-through'`). The comment in the file explicitly calls out that inline `style` is used only for genuinely data-driven values — static styling lives in `report.css`. Returns `null` for any unknown assessment value rather than crashing.

---

### `EvidenceRow({ label, refs, tone, onOpenCitation })` (lines 70–85)

Renders a labelled row of citation chips for one evidence direction (either `evidence_for` or `evidence_against`). Key behaviour:

1. **Guard against empty / missing refs:** `Array.isArray(refs) ? refs.filter(Boolean) : []` — if the array is absent or all-nullish, returns `null` entirely, so the row label is never orphaned without chips beneath it.
2. **Tone dot colour:** `const dot = tone === 'against' ? 'var(--danger)' : 'var(--success)'` — the only inline style in this component, because the colour value is genuinely derived from the `tone` prop at runtime. A green dot precedes "Supports" chips; a red dot precedes "Counters" chips. This gives fast visual polarity without a second text pass.
3. **Label class:** `.rb-foot-label` reuses the shared report footer label style so the "Supports"/"Counters" micro-labels read consistently with the global "Sources" footer label below.
4. Each chip is rendered as `<CiteChip refId={refId} onOpen={onOpenCitation} />`. The `key` is `${refId}-${i}` to handle duplicate ref IDs across items.

---

### `Item({ item, index, reduced, onOpenCitation })` (lines 87–165)

The per-hypothesis accordion row. This is the main rendering unit.

**Defensive entry:** returns `null` immediately if `item` is falsy.

**Text preparation:**
```js
const hypothesis = cleanLabel(item.hypothesis) || `Hypothesis ${index + 1}`;
const why = cleanLabel(item.why);
```
`cleanLabel` strips any leaked markdown before rendering. The fallback `Hypothesis N` ensures a label always exists even if the LLM omitted the field.

**Body-presence check:**
```js
const hasBody =
  !!why ||
  (Array.isArray(item.evidence_for)  && item.evidence_for.length  > 0) ||
  (Array.isArray(item.evidence_against) && item.evidence_against.length > 0);
```
If there is nothing to show in the body (no reasoning text, no evidence chips), the accordion button is rendered `disabled` with `data-static='true'` and the chevron is replaced with a ghost placeholder. This prevents click handlers being attached to rows that have no expandable content.

**Accessibility wiring:**
- `aria-expanded={hasBody ? open : undefined}` — only set when the item is actually interactive.
- `aria-controls={hasBody ? bodyId : undefined}` — links the trigger to the reveal region.
- `id={bodyId}` on the reveal `<div>` with `role="region"` — completes the ARIA accordion pattern.

**Chevron animation:**
```js
style={{
  transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
  transition: reduced ? 'none' : 'transform var(--dur-2, 220ms) var(--ease-out)',
}}
```
Inline style because the rotation is data-driven by `open` state. Reduced-motion kills the transition.

**Height reveal via CSS grid:**
```js
style={{
  gridTemplateRows: open ? '1fr' : '0fr',
  transition: reduced ? 'none' : 'grid-template-rows var(--dur-3, 300ms) var(--ease-out)',
}}
```
The outer `.rb-ruled-reveal` div uses `display: grid`; its inner `.rb-ruled-reveal-clip` has `overflow: hidden`. Toggling `gridTemplateRows` between `0fr` and `1fr` animates the row open/closed without JavaScript measurement of element heights — a CSS-only height-reveal that avoids layout thrashing and works with `overflow: hidden` cleanly. Reduced-motion kills this transition too.

**Title muting:**
```js
<span className="rb-ruled-title rb-title" data-muted={isRuledOut ? 'true' : undefined}>
```
Only `ruled_out` items get the muted ink colour (`var(--ink-2)`) via the `data-muted` attribute. Possible/likely theories retain full ink weight, visually distinguishing discarded from still-open hypotheses.

**Body layout:**
- `{why ? <p className="rb-ruled-why rb-body">{why}</p> : null}` — renders the "why" reasoning prose using the shared `.rb-body` class (14px, `--ink-2`). The comment notes this fixes an old 16px size regression.
- `<EvidenceRow label="Supports" refs={item.evidence_for} tone="for" … />` — supporting citations in green.
- `<EvidenceRow label="Counters" refs={item.evidence_against} tone="against" … />` — countering citations in red.

---

### `RuledOut({ block, onOpenCitation })` — default export (lines 167–212)

The top-level block component.

**Items extraction with memoisation:**
```js
const items = useMemo(
  () => (Array.isArray(block?.items) ? block.items.filter(Boolean) : []),
  [block],
);
```
Optional-chains on `block?.items`, filters nullish entries, and memoises so the filtered array reference is stable across re-renders unless `block` changes.

**Empty-state stub:** if `items.length === 0`, renders a tagged stub div:
```js
<div className="rb-stub" data-kind="ruled_out">
  <span className="rb-stub-tag">ruled_out</span>
  <span className="rb-stub-title">no theories</span>
</div>
```
This follows the report's universal graceful-degradation pattern — every block type that receives missing/empty data renders a labelled placeholder rather than crashing or rendering nothing silently.

**Main render:**
- Mounts `<RuledOutStyles>` first (injects the scoped CSS).
- Wraps items in `.rb-ruled-list` (a flex column; hairlines between rows are drawn by the CSS, not by gap or margin).
- Maps `items` to `<Item>` components, passing `reduced` from `usePrefersReducedMotion`.
- Renders an optional `.rb-foot` citations footer: if `block.citations` is non-empty, a "Sources" label followed by `CiteChip` instances for each ref ID.

---

### `RuledOutStyles()` (lines 218–303)

A co-located style injector using `dangerouslySetInnerHTML` to emit a `<style>` block. All rules are namespaced under `.rb-ruled-out` so they also reach the `Item` and `EvidenceRow` children (the "ActionBar pattern" mentioned in the file's own comments). Key layout rules:

- **`.rb-ruled-list`** — `flex-direction: column`; rows sit directly in it.
- **`.rb-ruled-row + .rb-ruled-row`** — `border-top: 1px solid var(--hairline)` draws separators only between rows, not above the first. No bordered cards; no gap-as-box. The comment explicitly states this is a design decision.
- **`.rb-ruled-head`** — `display: flex; align-items: flex-start; gap: var(--s-3)`. Asymmetric padding (`var(--s-4)` vertical, `var(--s-1)` horizontal) — taller than wide for vertical breathing without boxiness. Flush-left so titles align with the rest of the report margin.
- **`.rb-ruled-title`** — `font-weight: 550` (between 500 and 600, uses CSS font-weight interpolation); `-webkit-line-clamp: 2` with `overflow: hidden` — wraps to 2 lines in a narrow column, never clips mid-word.
- **`.rb-ruled-reveal`** — `display: grid`; the inline `gridTemplateRows` toggle drives the height animation.
- **`.rb-ruled-reveal-clip`** — `overflow: hidden`; clips the inner content during the grid animation.
- **`.rb-ruled-body`** — left inset calculated as `calc(var(--s-1) + 14px + var(--s-3))` — precisely the header-left-padding + chevron-width + gap, so the body prose aligns under the title, not the chevron.
- **`.rb-ruled-ev`** — `display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2)` — citation chip rows wrap gracefully on narrow viewports.
- **`.rb-ruled-ev-dot`** — `width: 6px; height: 6px; border-radius: 50%` — the tone dot that echoes `var(--danger)` / `var(--success)`.

**Design system note:** All typography, badge colours, and footer label styles are deliberately delegated to the shared `report.css` `.rb-*` classes. The co-located `<style>` block owns only the block-unique accordion layout and rhythm — zero style duplication.

---

## Data in → Data out

### Inputs (props)

| Prop | Type | Description |
|------|------|-------------|
| `block` | Object | The `ruled_out` block from the LLM-composed `ReportSpec`. Expected shape: `{ kind: 'ruled_out', items: Item[], citations?: string[] }` |
| `block.items[*]` | Object | Per-theory shape: `{ hypothesis: string, assessment: 'ruled_out'\|'possible'\|'likely', why?: string, evidence_for?: string[], evidence_against?: string[] }` |
| `block.citations` | `string[]` | Block-level citation ref IDs for the `.rb-foot` footer |
| `onOpenCitation` | Function | `(nodeIdOrRef, refId) => void` — called when a `CiteChip` is clicked; opens the citation detail panel upstream |

### Outputs (rendered UI)

| Condition | Output |
|-----------|--------|
| `items.length === 0` | `.rb-stub` placeholder with `data-kind="ruled_out"` and text "no theories" |
| Non-empty items | `.rb-ruled-out` block: a `.rb-ruled-list` of accordion `.rb-ruled-row` items, each with a header (chevron + hypothesis text + assessment badge) and a `grid-template-rows`-animated body (why-prose + evidence chip rows) |
| `block.citations` non-empty | `.rb-foot` footer with "Sources" label and `CiteChip` instances |
| `item.hasBody === false` | Accordion header is rendered `disabled`, chevron replaced with ghost spacer |
| `item.assessment === 'ruled_out'` | Title text coloured `var(--ink-2)`; badge label struck through |

The component emits no API calls, no SSE events, and mutates no state beyond its own `open` per-item toggle.

---

## The moat

**1. Falsification is made explicit, not hidden.**
Most AI products show only the answer. Atmos surfaces every hypothesis the investigator generated and tested, including the ones that failed — along with the specific evidence that ruled them out. This directly fights a core hallucination failure mode: a model that silently discards counter-evidence to reach a confident wrong answer. By rendering `evidence_against` chips alongside `evidence_for` chips, the UI makes the investigator accountable: a PM can see exactly which signal contradicts a theory, click it, and read the source text in the KG.

**2. The LLM never fabricates the evidence chain — the chips are KG receipts.**
The `evidence_for` / `evidence_against` ref IDs (e.g. `"F12"`, `"E4"`) are injected into the `block` by `casefile.py`'s provenance ledger (built from NLI-verified, source-span-grounded KG node facts). They are not generated ad hoc by the synthesiser — the synthesiser can only reference IDs that already exist in the ledger. A click on `[F12]` opens the original signal text and its extraction receipt. This chain from hypothesis → counter-evidence → original source text is the grounding firewall made interactive.

**3. Three-way assessment vocabulary forces calibration.**
The `ASSESSMENT` map deliberately exposes `possible` and `likely` alongside `ruled_out`. This means the investigator cannot binary-classify every theory as "confirmed vs rejected" — theories with ambiguous evidence remain visually present and amber-flagged. An engineer reviewing the investigation sees the degree of certainty, not just the verdict.

**4. Pure defensive rendering — zero crash surface.**
Every data access is guarded (`block?.items`, `filter(Boolean)`, `cleanLabel` for markdown stripping, graceful empty-state stub, `null` returns on bad props). An LLM that emits a malformed `assessment` value simply shows no badge, not a broken component. This is critical because the `block` JSON is produced by a hosted LLM; its schema cannot be fully guaranteed at parse time.

**5. Accessibility and reduced-motion are first-class.**
`usePrefersReducedMotion` subscribes to the OS-level `prefers-reduced-motion` media query and kills all CSS transitions reactively — including on real-time changes (e.g. user toggles the setting while the panel is open). The full ARIA accordion pattern (`aria-expanded`, `aria-controls`, `role="region"`) is correctly implemented. This matters for enterprise PM audiences who may use assistive technology, and for accessibility compliance.

**6. CSS-only height animation — no layout thrashing.**
The `grid-template-rows: 0fr → 1fr` reveal pattern animates the accordion body open and closed without any JavaScript height measurement (`getBoundingClientRect`, `scrollHeight`). This is stable across dynamic content and avoids the reflow costs of JS-driven height animation — relevant as investigations can have many theories.

---

## Website angle

- **"Atmos shows its work — every theory it tested, and exactly why it rejected each one."**
  Proof point: the Ruled Out panel exposes every discarded hypothesis with the specific KG evidence that countered it, traceable back to the original source signal. PMs get full audit trails, not black-box verdicts.

- **"Counter-evidence is surfaced, not buried."**
  Proof point: each theory row shows both supporting and countering citation chips in colour-coded lanes. Click any chip to read the raw source text and its extraction provenance. Confidence is earned, not asserted.

- **"Zero fabrication risk in the evidence chain."**
  Proof point: the citation IDs rendered in `evidence_against` / `evidence_for` are provenance-ledger IDs assigned during NLI-verified KG writes — the synthesiser cannot invent a new one. Every `[F12]` chip is a pointer to a verified KG node, not a generated string.
