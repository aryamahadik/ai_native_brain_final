# CiteChip.js — Inline provenance handle for every cited reference in the report

**Location:** `frontend/components/report/CiteChip.js` · **Subsystem:** Frontend · Report Renderer A (view, causal, evidence, charts shell, kpis) · **~47 lines** · **Next.js frontend** (runs in the browser as a React client component; `'use client'` directive present)

---

## What it is

`CiteChip` is the single, shared inline citation badge rendered wherever a reference ID such as `[F12]` or `[E4]` appears inside the report or the AI chat case file. It is the visual anchor that ties every claim in the report back to a verifiable KG node or telemetry record — making the hallucination firewall legible to the user. The component carries no styling of its own; it delegates entirely to the `rb-cite` CSS family in `report.css`, which defines two semantic tints: accent-blue for grounded KG facts (`F…`) and warning-amber for telemetry/metric evidence (`E…`). When an `onOpen` callback is provided, the chip becomes an interactive button that opens a `CitationDetailPanel` overlay so the user can inspect the underlying evidence span, node_id, and provenance without leaving the report.

---

## Where it sits

**Called by** (9 report block components + 1 legacy answer component):
- `frontend/components/report/blocks/CausalChain.js` — attaches chips to every swimlane event, DAG node ref, and supporting-evidence list.
- `frontend/components/report/blocks/EvidenceTable.js` — per-row chip keyed on `row.node_id` when present.
- `frontend/components/report/blocks/ProseBlock.js` — inline chips inside narrative paragraph tokens.
- `frontend/components/report/blocks/Caveats.js` — chips on caveat citations and block-level references.
- `frontend/components/report/blocks/RuledOut.js` — chips on ruled-out hypothesis evidence.
- `frontend/components/report/blocks/CoverageStrip.js` — chips on the integration coverage refs.
- `frontend/components/report/blocks/ActionBar.js` — chips on supporting evidence in action items.
- `frontend/components/report/blocks/ChartBlock.js` — chips alongside chart evidence references.
- `frontend/components/InvestigationAnswer.js` — a legacy local `CiteChip` variant in the older chat answer renderer; the `report/CiteChip.js` is the canonical replacement.

**Calls nothing** — this is a pure leaf UI component with no internal imports, hooks, or data fetching.

**Data flow context:**
1. `ReportView.js` receives an `onOpenCitation` prop from the parent page and wraps it in a stable `handleOpenCitation` callback (memoized with `useCallback`).
2. `ReportView` passes `onOpenCitation={handleOpenCitation}` down through `SectionBlock` and into each block component.
3. Each block extracts individual `refId` + optional `nodeId` values from the LLM-composed report spec and renders `<CiteChip refId="F12" nodeId={node_id} onOpen={onOpenCitation} />`.
4. When clicked, `CiteChip` calls `onOpen(nodeId || refId, refId)` — the parent resolves the `nodeId` to a `CitationDetailPanel` payload (a KG node with provenance, evidence span, source signal ID, and confidence).

**No DB tables, API endpoints, or SSE events are touched by this component directly.**

---

## Code walkthrough

### `'use client'` directive (line 1)

Marks this as a React Client Component in the Next.js 15 App Router. Required because the component attaches DOM event handlers (`onClick`, `onKeyDown`).

---

### Module-level JSDoc (lines 3–17)

The block-comment serves as both API documentation and a design contract. Key declarations:
- The `rb-cite` CSS family in `report.css` is explicitly named as **the single source of truth** for visual appearance — the component deliberately defines no inline styles or local CSS.
- The two-tint semantic system is stated: `--fact` (accent) for grounded KG facts, `--telemetry` (warning) for metric/telemetry evidence.
- The interaction contract is specified: `onOpen` receives `(nodeId || rawRef, refId)` — the parent decides resolution.
- Equivalence to `InvestigationAnswer`'s `.case-cite` is documented, establishing visual unity between the chat panel and the full report renderer.

---

### `export default function CiteChip({ refId, nodeId, onOpen, title })` (lines 18–47)

**Props:**
| Prop | Type | Description |
|------|------|-------------|
| `refId` | string \| number | The reference identifier, e.g. `"F12"` or `"E4"`. Required; if absent or empty, component renders `null`. |
| `nodeId` | string \| undefined | The KG `node_id` for the referenced entity or signal node. When provided, `onOpen` receives this as its first argument so the parent can fetch full node detail. |
| `onOpen` | function \| undefined | If present, makes the chip interactive. Called as `onOpen(nodeId || id, id)`. |
| `title` | string \| undefined | Tooltip text (HTML `title` attribute). Falls back to `id` itself. |

**Step 1 — Normalise and guard (lines 19–20):**
```js
const id = String(refId ?? '').trim();
if (!id) return null;
```
Coerces `refId` to a trimmed string. The `?? ''` ensures `null`/`undefined` become empty strings without conflating a legitimate `0`. Returns `null` early for empty IDs, preventing stray empty chips.

**Step 2 — Semantic kind classification (lines 21–22):**
```js
const kind = id.toUpperCase().startsWith('E') ? 'telemetry' : 'fact';
```
Single prefix-based dispatch: any ref whose ID begins with `E` (case-insensitive, hence `.toUpperCase()`) is classified as `telemetry`; everything else — `F…` for grounded KG facts, but also any future ref class — defaults to `fact`. This drives the CSS modifier (`rb-cite--telemetry` vs `rb-cite--fact`), which in turn applies the warning-amber vs accent-blue tint from design tokens.

The vocabulary is deliberately minimal: `E` = telemetry/metric evidence (measured numbers from `evidence_tools.py` M-lines); everything else = a grounded claim from the KG, carrying NLI-verified provenance. This matches the two-lane trust model of the read path.

**Step 3 — Interactivity flag (lines 23–24):**
```js
const clickable = !!onOpen;
const open = clickable ? () => onOpen(nodeId || id, id) : undefined;
```
`clickable` is derived entirely from whether `onOpen` was passed — no internal state. The `open` closure captures both `nodeId` (preferred, resolves to the KG node) and `id` (fallback raw ref string). The two-argument signature `onOpen(nodeIdOrRef, id)` lets the parent distinguish "I have a real node to look up" from "I only have a ref string."

**Step 4 — Render (lines 25–46):**

The rendered element is a single `<span>` with computed class string:
```js
`rb-cite rb-cite--${kind}${clickable ? ' rb-cite--click' : ''}`
```
This assembles up to three CSS classes: the base chip class, the semantic tint modifier, and — when interactive — the hover/focus affordance modifier. All visual behaviour (lift on hover, brightness bump, focus ring) is defined in `report.css`, not here.

**Accessibility attributes applied conditionally (lines 38–42):**
- `role="button"` — only when `clickable`, so non-interactive chips are plain inline text to screen readers.
- `tabIndex={0}` — keyboard-reachable only when interactive.
- `aria-label={`Open citation ${id}`}` — descriptive label for screen readers.
- `onKeyDown` handler — fires `open()` on `Enter` or `Space`, matching native button semantics, with `e.preventDefault()` to suppress scroll on Space.

**Rendered output:**
```jsx
<span ...>[{id}]</span>
```
The brackets `[…]` are rendered as literal text children, matching academic citation convention and matching the `.case-cite` style in `InvestigationAnswer.js`.

---

## Data in → Data out

**Inputs (props):**
| Prop | Example value | Source |
|------|--------------|--------|
| `refId` | `"F12"`, `"E4"` | LLM-composed report spec; each block extracts refs from its data shape |
| `nodeId` | `"#1:4372"` (ArcadeDB RID) | `EvidenceTable` row `node_id`, sourced from `kg_nodes` via `/api/investigate` SSE payload |
| `onOpen` | `handleOpenCitation` from `ReportView.js` | Passed through block component prop chain |
| `title` | `"Stripe charge F12"` or `undefined` | Optional from block; defaults to `id` |

**Output — rendered DOM:**

Non-interactive (no `onOpen`):
```html
<span class="rb-cite rb-cite--fact" title="F12">[F12]</span>
<span class="rb-cite rb-cite--telemetry" title="E4">[E4]</span>
```

Interactive (with `onOpen`):
```html
<span
  class="rb-cite rb-cite--fact rb-cite--click"
  role="button"
  tabindex="0"
  aria-label="Open citation F12"
  title="F12"
>[F12]</span>
```

**Side effect on click:** calls `onOpen(nodeId || "F12", "F12")` — parent (`ReportView` → page) opens a `CitationDetailPanel` overlay showing the KG node's provenance, evidence span, source signal ID, and confidence score. No state is mutated inside `CiteChip` itself.

---

## The moat

**Provenance made interactive, not decorative.** The hallucination firewall in the write path attaches a provenance receipt to every node and edge — source signal ID, exact text span, NLI score, confidence, which check passed. `CiteChip` is the surface that makes this receipt reachable from anywhere in the report with a single click. Without it, the KG's grounding infrastructure would be invisible to the PM reading the report: the answer would look exactly like a hallucinated LLM response. With it, every claim is a live link to the evidence chain.

**Semantic tinting as trust signaling.** The two-tint classification — accent-blue for NLI-verified KG facts (`F…`), warning-amber for telemetry/measured counts (`E…`) — communicates the epistemic status of each citation without a legend or tooltip. A PM can see at a glance whether a number is a measured event count from `evidence_tools.py` (amber) or a claim grounded in a KG node that passed the NLI gate (blue). This distinction directly reflects the read-path architecture: grounded facts and derived measurements are different kinds of evidence with different trust levels.

**Consistent identity across the product.** The comment explicitly documents that this component mirrors `InvestigationAnswer`'s `.case-cite`, ensuring that whether the user reads the live streaming investigation panel or the fully composed report, the citation chips look and behave identically. The CSS is shared from `report.css` and the `rb-cite` design token family — neither the chip nor the answer component owns the style. This makes the entire output feel like a single coherent case file, not two different UI layers stitched together.

**Zero styling in the component.** By deliberately defining no local styles and relying entirely on CSS custom properties (`--accent`, `--warning`, `--accent-weak`, `--warning-weak`, `--ring`, `--font-mono`, `--r-xs`, `--s-1`), the chip automatically adapts to dark/light themes and any future design-token updates without code changes. This keeps the rendering layer orthogonal to the design system.

**Keyboard accessibility at the leaf.** The `onKeyDown` Enter/Space handler and `role="button"` + `tabIndex` wiring mean every citation in the report is reachable and openable without a mouse. This matters for a PM audience who may be navigating a dense case file while referencing other tools.

**Why a competitor cannot trivially copy it:** The chip is trivial in isolation. The moat is the system it is the terminal leaf of: a KG where every node carries NLI-verified provenance, a read path that attaches `node_id`s to every cited claim in the LLM-composed report, and a `CitationDetailPanel` that can resolve those IDs to full evidence spans. A competitor copying the chip gets a styled badge; the grounding infrastructure behind `nodeId` is the 15-stage write path and 11-stage read path that the chip merely surfaces.

---

## Website angle

- **"Every answer is a trail of evidence, not a black box."** Each bracketed citation `[F12]` in the AI report is a live link to the exact KG node, NLI score, and source text that grounds the claim — click any chip to inspect the proof, not just read the conclusion.
- **"Two colors. Two trust levels."** Blue chips are KG facts; amber chips are measured event counts. The visual distinction makes the AI's epistemic confidence visible at a glance, turning a PM's natural skepticism of AI output into a verification workflow.
- **"One citation system across chat and report."** Whether the AI is streaming a live investigation timeline or rendering a full case file, citations look and behave identically — because both use the same component and the same design tokens.
