# report-preview/page.js — Dev harness for the RJR report renderer

**Location:** `frontend/app/report-preview/page.js` · **Subsystem:** Frontend · API Clients & Streaming · **~103 lines** · **Process:** Next.js 15 frontend (browser, React 19, `'use client'`)

---

## What it is

`/report-preview` is an isolated developer-verification page that renders the full `ReportView` and `InvestigationFlow` components against a static fixture (`frontend/.report-fixture.json`) so every visual block — KPI rows, timeline, causal chain, evidence table, chart blocks, ruled-out section, caveats — can be inspected in the browser without running a live investigation. It is **not linked in the product nav**; it exists purely as a build and regression surface. A query-string flag (`?lead=0`) switches between the two chat rendering modes so both code paths are checkable from one URL.

---

## Where it sits

```
browser → /report-preview?[lead=0]
              │
              ├── ReportView          (components/report/ReportView.js)
              │       └── SectionBlock / REGISTRY renderers
              │           (ProseBlock, KpiRow, TimelineBlock, CausalChain,
              │            EvidenceTable, RuledOut, Caveats, ActionBar,
              │            CoverageStrip, ChartBlock [lazy])
              │
              └── InvestigationFlow   (components/InvestigationFlow.js)
                      ├── receives: result, report, content, shown, citations
                      └── buildEvidenceCitations (lib/parseCaseFile.js)
                              └── reads: result.evidence_chain + result.timeline
```

**Fixture source:** `frontend/.report-fixture.json` — a static JSON snapshot of a real `ReportSpec` (shape: `{ archetype, sections: [...] }`) captured from a live RJR run. The fixture mirrors exactly what `POST /api/investigate` (SSE) ultimately writes to the `report` field of the investigation result before streaming it to the chat UI.

**No API calls, no ArcadeDB reads.** This page never touches the backend at runtime; it is a pure static-render verification surface.

---

## Code walkthrough

### Module-level imports and `PREVIEW_PROSE` constant (lines 1–26)

```js
import ReportView from '@/components/report/ReportView';
import InvestigationFlow from '@/components/InvestigationFlow';
import { buildEvidenceCitations } from '@/lib/parseCaseFile';
import fixture from '../../.report-fixture.json';
```

Four imports set up everything the page needs:

- `ReportView` — standalone full-width renderer used in the default (`?lead` absent) preview mode. It receives `{ report, result, leadWithProse, onOpenCitation }` and drives the entire block registry.
- `InvestigationFlow` — the woven prose+visuals component used in the `?lead=0` chat mode. It renders the RJR answer prose as the spine with real report blocks inline, constrained to the 720 px chat column.
- `buildEvidenceCitations(result)` — imported from `lib/parseCaseFile.js`; scans `result.evidence_chain` and `result.timeline` to build a `{ F1: { id, claim, node_id, timestamp }, E2: … }` citation map that `InvestigationFlow` turns into interactive `CiteChip` elements.
- `fixture` — imported directly as a JSON module; represents a frozen `ReportSpec` captured from a real pipeline run.

`PREVIEW_PROSE` (lines 17–26) is a hard-coded realistic RJR answer string used exclusively in `?lead=0` mode. It is grounded in the fixture's own content (`v2.2.1v`, promo-code, checkout) and shaped exactly like a real RJR answer: a lead sentence, `## What happened`, `## Measured impact`, `## Verdict`, with inline `(F#)` and `(E#)` citation markers that `InvestigationFlow` resolves to chips. This lets the woven-mode preview test the real citation-chip rendering path without a live investigation:

```js
const PREVIEW_PROSE = `Checkouts started dropping the moment v2.2.1v shipped — its refactored
promo-code validation began rejecting valid codes at the final step (F1), and the failure rate
climbed sharply across the affected releases.
...
## Verdict
The refactored promo-code validation in v2.2.1v is the grounded cause of the checkout failures (F1).`;
```

### `Boundary` error boundary (lines 28–44)

```js
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null, info: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { this.setState({ err, info }); console.error('REPORTVIEW ERROR', err, info); }
  render() {
    if (this.state.err) {
      return (
        <pre id="__rperr" style={{ ... }}>
          {String((this.state.err && this.state.err.stack) || this.state.err)}
          {'\n\n--- component stack ---'}
          {this.state.info && this.state.info.componentStack}
        </pre>
      );
    }
    return this.props.children;
  }
}
```

A React class-based error boundary that wraps the entire renderer tree. Any render-time exception inside `ReportView` or `InvestigationFlow` is caught here and displayed as a red `<pre id="__rperr">` block showing the full stack trace **and** the React component stack. The `id="__rperr"` attribute makes the error programmatically detectable by automated preview-screenshot tests. Without this boundary, a single malformed block in the fixture would crash the whole page silently.

### `ReportPreviewPage` — main component (lines 46–103)

#### SSR-safe `?lead=0` detection (lines 51–54)

```js
const [lead0, setLead0] = useState(false);
useEffect(() => {
  setLead0(new URLSearchParams(window.location.search).get('lead') === '0');
}, []);
```

`window` does not exist during server-side rendering. Reading `window.location.search` directly at module scope or inside the component body would cause a hydration mismatch (SSR renders `false`, client renders `true` → React reconciliation error). The fix: initialize to `false`, then read the param in a `useEffect` (client-only, after mount). The empty dependency array `[]` means this fires once on mount. Result: the SSR and first-paint agree on `false`; the effect corrects to the true value in the same tick before anything is visible.

#### Page header (lines 57–73)

```jsx
<div className="eyebrow">Dev preview{lead0 ? ' · chat mode (lead=0)' : ''}</div>
<h1>ReportView · fixture</h1>
<p>
  {(fixture?.sections?.length ?? 0)} sections · archetype "{fixture?.archetype}"
  {lead0 ? ' · leadWithProse=false' : ''}
</p>
```

Renders a status header that shows the fixture's `sections.length`, the `archetype` string (e.g. `"investigation"`) and the active mode. Uses optional chaining + nullish coalescing to be safe against an empty or missing fixture (the `.report-fixture.json` file is empty in the repo; a developer populates it locally from a real run).

#### Default mode — `ReportView` full-width (lines 92–99)

```jsx
<ReportView
  report={fixture}
  result={fixture}
  leadWithProse
  onOpenCitation={(x, ref) => console.log('cite', ref || x, '→', x)}
/>
```

Renders `ReportView` with `leadWithProse={true}` (the default standalone/full-width mode). Both `report` and `result` receive the fixture. `onOpenCitation` is wired to `console.log` so citation clicks are observable in DevTools without a live `CitationDetailPanel`. This exactly mirrors the props shape the production chat sends when it opens the full report view.

#### `?lead=0` mode — `InvestigationFlow` woven (lines 76–91)

```jsx
<div style={{ maxWidth: 720, margin: '0 auto' }}>
  <InvestigationFlow
    result={{ ...fixture, answer: PREVIEW_PROSE }}
    report={fixture}
    content={PREVIEW_PROSE}
    shown={PREVIEW_PROSE}
    typing={false}
    citations={buildEvidenceCitations(fixture)}
    onOpenCitation={(meta) => console.log('cite', meta)}
  />
</div>
```

Constrained to `maxWidth: 720` — the actual chat column width — so the preview is pixel-identical to what a user sees in the chat panel. Key prop details:

- `result={{ ...fixture, answer: PREVIEW_PROSE }}` — spreads the fixture (which has `evidence_chain`, `timeline`, `sections`) and overrides `answer` with the synthetic prose, giving `InvestigationFlow` both the prose spine and the full structured report.
- `citations={buildEvidenceCitations(fixture)}` — computed at render time from the fixture's `evidence_chain` + `timeline`. The result is a ref-keyed map (`{ F1: { id, claim, node_id, timestamp }, … }`) that `InvestigationFlow` uses to resolve inline `(F1)` markers into clickable `CiteChip` elements.
- `typing={false}` — disables the character-by-character reveal animation so the text is shown fully formed (correct for a static dev preview).

The entire subtree is wrapped in `<Boundary>` to catch any renderer failure and surface it as a structured error.

---

## Data in → Data out

### Inputs

| Source | Field | Role |
|---|---|---|
| `frontend/.report-fixture.json` | `sections[]` | Array of `ReportSpec` blocks fed to both renderers |
| `frontend/.report-fixture.json` | `archetype` | Displayed in header; controls `data-archetype` on `ReportView` |
| `frontend/.report-fixture.json` | `evidence_chain[].cite`, `.claim`, `.node_id`, `.timestamp` | Fed to `buildEvidenceCitations` → citation chip map |
| `frontend/.report-fixture.json` | `timeline[].ref`, `.time` | Fed to `buildEvidenceCitations` for timestamp lookup fallback |
| `PREVIEW_PROSE` (module constant) | prose string with `(F#)/(E#)` markers | The synthetic answer spine used in `?lead=0` mode |
| `window.location.search` | `?lead=0` | Switches between `ReportView` and `InvestigationFlow` |

### Outputs

| Output | Description |
|---|---|
| Rendered `ReportView` (default) | Full-width report with all REGISTRY blocks (prose, KPI row, timeline, causal chain, evidence table, charts, ruled-out, caveats, action bar, coverage strip) |
| Rendered `InvestigationFlow` (`?lead=0`) | 720 px-constrained woven prose+visuals view with live citation chips |
| `#__rperr` DOM node | On any render error: full stack trace + React component stack as a red `<pre>` |
| `console.log('cite', ...)` | Citation click events observable in DevTools |

---

## The moat

This page is not itself a product differentiator — it is the **verification harness that keeps the differentiators honest**.

The product's core moat is the hallucination firewall: every displayed fact in the report carries a provenance receipt (`(F1)`, `(E3)`) that links back to a specific signal node in the KG, an exact evidence span, and a confidence score. The citation chip system (`CiteChip`, `buildEvidenceCitations`) is the UI expression of that firewall. If citation chips break — wrong refs, missing timestamps, chip rendering failure on an edge-case archetype — the firewall is visually broken and users lose trust in grounded answers.

By providing a static fixture harness that exercises every renderer and every citation path without a live 45–60 s investigation, this page ensures:

1. **No silent renderer regressions.** Any change to `ReportView`, `SectionBlock`, or any block renderer that breaks rendering is caught immediately — the `Boundary` makes failures explicit (visible + DOM-queryable), not silently blank.
2. **Both chat modes are always checkable.** The `?lead=0` flag tests the exact `leadWithProse=false` code path (verdict/TL;DR suppressed, 720 px column, woven prose spine) which is the mode every user who asks a "why" question in chat actually sees. Without this, a regression in `InvestigationFlow`'s woven layout or citation chip rendering would only be caught by running a full 45 s investigation.
3. **SSR hydration safety.** The `useEffect`-gated `window.location.search` read prevents Next.js hydration mismatches — a class of subtle bug where the SSR-rendered HTML and the client-rendered output differ, causing React to discard the server render and flash. Getting this right is non-trivial in the Next.js 15 app-router model.
4. **Citation integrity.** `PREVIEW_PROSE` uses inline `(F1)` / `(E3)` markers grounded in the fixture's own `evidence_chain`, meaning the `buildEvidenceCitations` → chip rendering pipeline is exercised end-to-end with realistic citation keys, not toy data.

A competitor who simply wraps an LLM in a chat interface has no equivalent: they have no provenance receipts to verify, no citation chips to test, and no structural report schema to render. This harness exists because the architecture is genuinely complex and correctness matters.

---

## Website angle

- **"Every answer is a cited case file, not a chat message."** The report-preview harness demonstrates that each Atmos answer is structured data — sections with typed blocks (KPI row, causal chain, evidence table, timeline) and inline `(F#)` citations that trace back to specific KG nodes — not a blob of LLM text. The harness is evidence that the structure is real and testable.
- **"Grounded answers, verifiable in one URL."** The fixture-driven preview lets any engineer or stakeholder inspect the exact visual output of the investigator against a frozen real-world result (`v2.2.1v` / promo-code / checkout failure) without triggering a live run. That's only possible because provenance is a first-class object in the system, not an afterthought.
- **"Chat mode and full-report mode, both hardened."** The `?lead=0` toggle exposes the two rendering modes explicitly, showing that the product thoughtfully separates the concise woven-prose chat view (720 px, verdict suppressed) from the full-breakdown report view — a detail that signals mature product thinking around answer presentation rather than one-size-fits-all output.
