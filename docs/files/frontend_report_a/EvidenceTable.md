# EvidenceTable.js — NLI-scored evidence rows with per-integration filtering

**Location:** `frontend/components/report/blocks/EvidenceTable.js` · **Subsystem:** Frontend · Report Renderer A (view, causal, evidence, charts shell, KPIs) · **~508 lines** · **Process:** Next.js frontend (browser, client component)

---

## What it is

`EvidenceTable` is the React component that renders the "evidence" block inside an AI investigation report — a tabular display of every fact the read-path Investigator retrieved, each row carrying the verbatim claim sentence, which SaaS integration it came from, its timestamp, an NLI entailment icon (✓ / ⚠ / ?), and the raw NLI score (0–1 to three decimal places). The user can filter rows by integration source with one-click pill toggles and sort ascending or descending by NLI score to surface the highest-confidence facts first. It renders in two fully separate layouts — a horizontal `<table>` for wide containers and a stacked card list for narrow containers (chat bubbles) — chosen automatically via a CSS container query so nothing clips or requires horizontal scrolling. Clicking any citation chip opens the full source node panel.

---

## Where it sits

**Upstream (who renders it):**
The `EvidenceTable` component is instantiated by the dynamic report block dispatcher in the Report Renderer A subsystem. Each investigation report is an LLM-composed sequence of typed blocks; a block with `type: "evidence_table"` is dispatched to this component. The parent passes two props: `block` (the parsed JSON block payload from the SSE stream) and `onOpenCitation` (a callback that opens the graph-node detail panel when a citation chip is clicked).

**Downstream (what it calls/uses):**
- `CiteChip` (`../CiteChip`) — renders each `[E-N]` citation reference as a tappable chip that fires `onOpenCitation(refId, nodeId)`.
- `intColor(integration)` from `@/components/viz/vizTheme` — maps an integration slug to its canonical brand color (used for the colored dot next to source names).
- `cleanLabel(text)` from `@/components/viz/vizTheme` — strips leaked markdown formatting (e.g. `**…**`) from LLM-generated strings before display.
- `Styles()` (inline `<style jsx global>`) — scoped CSS under the `rb-evtable*` namespace, applying Apple design tokens and the container-query responsive breakpoint.

**Data flow position:**
The evidence rows are assembled by the read-path synthesis stage (R10) and NLI-checked by the R11 DeBERTa-NLI gate before the block is serialised into the SSE stream. By the time this component receives a `block`, every row's `entail_icon` and `nli_score` are final read-only verdicts from the backend; this component only renders and filters, never recomputes.

---

## Code walkthrough

### Module-level constants

**`DEFAULT_COLUMNS` (lines 9–16)**
A fallback column spec used when the block JSON omits a `columns` array. The comment is explicit: *"never invent, fall back to the shape we know."* The six columns in order: `ref` (citation chip), `claim` (text sentence), `integration` (source tool), `timestamp` (when), `entail_icon` (NLI verdict glyph), `nli_score` (numeric score). In practice the real spec always ships `columns`, but the defensive fallback prevents a blank table on any malformed block.

```js
const DEFAULT_COLUMNS = [
  { key: 'ref',        label: 'Ref',    type: 'ref'         },
  { key: 'claim',      label: 'Claim',  type: 'text'        },
  { key: 'integration',label: 'Source', type: 'integration' },
  { key: 'timestamp',  label: 'When',   type: 'date'        },
  { key: 'entail_icon',label: 'Check',  type: 'icon'        },
  { key: 'nli_score',  label: 'Score',  type: 'score'       },
];
```

**`ENTAIL` lookup table (lines 21–28)**
Maps the three NLI verdict strings emitted by the backend (`confirms`, `correlates`, `insufficient`) to a `tone` CSS modifier class, a display glyph, and an accessible `label` string for `title`/`aria-label`. Any unknown value falls through to `insufficient` via `entailMeta`.

```js
const ENTAIL = {
  confirms:    { tone: 'confirms',    glyph: '✓', label: 'Entailed by source'         },
  correlates:  { tone: 'correlates',  glyph: '⚠', label: 'Correlated, not entailed'  },
  insufficient:{ tone: 'insufficient',glyph: '?', label: 'Insufficient support'       },
};
```

The three tones map to CSS color variables: `--success` (green), `--warning` (amber), `--ink-4` (muted grey). Both the icon cell and the NLI score number inherit this tone so the color is self-consistent across columns.

### Utility functions

**`entailMeta(icon)` (line 26–28)**
Lookup with safe fallback: `ENTAIL[icon] || ENTAIL.insufficient`. Called by every place that needs tone/glyph from a verdict string.

**`fmtScore(v)` (lines 31–34)**
Formats a 0–1 NLI float to exactly 3 decimal places (`Number(v).toFixed(3)`). Handles `null`, `undefined`, and `NaN` by returning an em-dash `'—'`. Uses tabular numerals (applied by CSS class `rb-tnum`) so decimal columns align vertically.

### Shared atom components (lines 38–93)

These three components are extracted so the wide-table path and the narrow-card path always render identically — *"the two never drift"* per the comment.

**`EntailBadge({ icon })` (lines 38–45)**
Renders `<span className="rb-entail rb-entail--{tone}">` containing the glyph. Adds `title` and `aria-label` for screen-reader accessibility. Used in both `Cell` (table path) and `EvidenceCard` (card path).

**`SourceTag({ integration })` (lines 47–55)**
Renders a 7 px colored circle (`intColor(integration)` fills its `background`) followed by the integration name run through `cleanLabel`. Returns a muted dash `—` when `integration` is null/empty.

**`ScoreText({ value, icon })` (lines 57–64)**
Applies the tone-derived CSS class `rb-evtable-score--{tone}` to the score span so the number is green/amber/grey in sync with the entail badge. Uses `fmtScore(value)` and the `rb-mono rb-tnum` font classes.

### `EvidenceCard({ row, onOpenCitation })` (lines 69–93)

The narrow-column layout for a single evidence row. Renders a `<li className="rb-evcard">` structured as:
1. **Header line** — `CiteChip` on the left, `EntailBadge` pushed to the right via `margin-left: auto`.
2. **Claim paragraph** — the cleaned claim text at `--ink-2` (primary content weight).
3. **Meta footer** — `SourceTag`, timestamp (monospaced `--ink-4`), a flex spacer, then "Score" label + `ScoreText`.

The card layout uses `flexbox` with `flex-direction: column` and `gap: var(--s-2)` throughout. `cleanLabel` is applied to the claim at render time — leaked markdown bold/italic from LLM output is stripped here.

### `EvidenceTable({ block, onOpenCitation })` — default export (lines 95–236)

The main component. Reads three fields from `block`:
- `block.rows` — array of evidence row objects.
- `block.columns` — optional column spec; falls back to `DEFAULT_COLUMNS`.
- `block.citations` — optional block-level citation list for the footer.

**Integration list derivation (lines 101–108)**
`useMemo` over `rows` to build a stable, insertion-ordered array of distinct non-null `integration` values. This drives the filter pill buttons.

```js
const integrations = useMemo(() => {
  const seen = [];
  for (const r of rows) {
    const it = r?.integration;
    if (it && !seen.includes(it)) seen.push(it);
  }
  return seen;
}, [rows]);
```

**Client state (lines 111–113)**
Two `useState` values:
- `filter` — `'all'` or a specific integration slug. Default `'all'`.
- `sortDir` — `null` (original order), `'desc'` (highest score first), or `'asc'` (lowest first).

**`visible` rows (lines 115–128)**
`useMemo` computes the filtered + sorted row array from `[rows, filter, sortDir]`. Filter is an equality check on `r?.integration`. Sort treats `null` / missing `nli_score` as `-1` so unscored rows sink to the bottom in descending mode. A shallow copy (`[...out]`) is made before sorting so the original `rows` prop is never mutated.

**Early return (line 130)**
`if (!rows.length) return null` — the component renders nothing when the block has no data, leaving no empty container in the report.

**`toggleSort` (lines 132–133)**
A three-state cycle: `null → 'desc' → 'asc' → null`. The `sortGlyph` (`↕`/`↓`/`↑`) reflects the current state on the Score column header.

**Rendered structure (lines 137–235)**
1. Optional `block.title` (`<h3 className="rb-title">`) and `block.reason` (`<p className="rb-reason">`), both sanitized by `cleanLabel`.
2. **Controls bar** — filter pills (`FilterPill` for "All" + one per integration) + a `visible.length of rows.length` count in tabular monospace at the right margin.
3. **Wide path** (`rb-evtable-scroll` + `rb-evtable-table`) — a standard `<table>` with a dynamic `<thead>` driven by the `columns` array. Only `score`-type columns are sortable; `aria-sort` attribute is set correctly for accessibility. Each `<tbody>` row dispatches to `Cell` per column.
4. **Narrow path** (`rb-evtable-cards`) — a `<ul role="list">` of `EvidenceCard` items over the same `visible` array. Hidden by default; CSS container query reveals it and hides the table when container width falls below 560 px.
5. **Block-level citations footer** — if `block.citations` is non-empty, renders a `rb-foot` div with a "Cited" label and a `CiteChip` per citation ref.

### `Cell({ col, row, onOpenCitation })` (lines 239–301)

Dispatches cell rendering on `col.type`:

| `col.type` | Rendered content |
|---|---|
| `'ref'` | `CiteChip` with `refId = row[col.key]` and `nodeId = row.node_id`; no chip if id is falsy |
| `'integration'` | Colored dot + cleaned name via `intColor`/`cleanLabel`; muted dash `—` if absent |
| `'date'` | Monospaced `--ink-4` timestamp string, or `'—'` if absent |
| `'icon'` | `EntailBadge` driven by `row[col.key]` |
| `'score'` | Right-aligned tabular mono score, tone-colored, reads `row.entail_icon` for the tone class regardless of which column key is `score` |
| default (`'text'`) | `cleanLabel(row[col.key])` as plain text in `rb-evtable-td--claim` |

The `score` cell reads `row?.entail_icon` directly (not `row[col.key]`) for the tone class — it needs the entail verdict regardless of which key holds the numeric value.

### `FilterPill({ active, onClick, dot, children })` (lines 306–318)

A `<button type="button">` with `aria-pressed={active}`. Adds `rb-evtable-pill is-active` when active. When `dot` (a color string) is provided, renders a 7 px filled circle before the label.

### `Styles()` (lines 324–507)

Inlined `<style jsx global>` delivering the full `rb-evtable*` CSS. Key design decisions visible in the CSS:

- **`container-type: inline-size`** on `.rb-evtable` — the responsive switch tracks the component's own rendered width, not the viewport, so the table↔card toggle works correctly inside both the full-page report and a narrow chat bubble.
- **`@container (max-width: 559px)`** — at 560 px and below, `.rb-evtable-scroll` (`display: none`) hides the table and `.rb-evtable-cards` (`display: flex`) shows the card list.
- **Score tinting:** `.rb-evtable-score--confirms { color: var(--success) }` / `--correlates { color: var(--warning) }` / `--insufficient { color: var(--ink-4) }` — the NLI verdict is color-coded on the number itself.
- **Claim column:** `min-width: 24ch; max-width: 54ch` — prevents the claim from being crushed by ref/source columns or growing unboundedly.
- **No outer box:** the table sits directly on the canvas using row hairlines only (`border-bottom: 1px solid var(--hairline)`), matching the report's no-card-shadow aesthetic.
- **Apple design tokens throughout:** `var(--s-*)` spacing, `var(--t-*)` type scale, `var(--r-pill)` border-radius, `var(--dur-1) var(--ease)` transitions — the component inherits the global theme automatically, including `prefers-reduced-motion` via the global `--dur-1` override the app applies.

---

## Data in → Data out

### Input props

| Prop | Shape | Notes |
|---|---|---|
| `block.rows` | `Array<{ ref, claim, integration, timestamp, entail_icon, nli_score, node_id }>` | One object per evidence row. `ref` = citation id (e.g. `"E-3"`), `entail_icon` ∈ `{confirms, correlates, insufficient}`, `nli_score` ∈ `[0, 1]`. |
| `block.columns` | `Array<{ key, label, type }>` | Optional; defaults to `DEFAULT_COLUMNS` if absent or empty. |
| `block.citations` | `Array<string>` | Optional block-level citation refs rendered in the footer. |
| `block.title` | `string` | Optional heading displayed above the controls. |
| `block.reason` | `string` | Optional explanatory sentence below the title. |
| `onOpenCitation` | `(refId, nodeId?) => void` | Callback from parent to open the source-node detail panel. |

### Output (rendered UI)

- Optional title/reason heading block.
- Filter pills for each distinct integration present in `block.rows`, plus "All".
- `N of M` row count (monospace, tabular numerals).
- **Wide (≥560 px):** HTML `<table>` with typed cells per column, sortable Score header (3-state toggle), per-row hover highlight.
- **Narrow (<560 px):** `<ul>` of stacked `EvidenceCard` items — [ref · check badge] / claim / [source · when · score].
- Block citations footer (if present).
- No network calls, no side effects. Pure render from props + local filter/sort state.

---

## The moat

**Hallucination firewall made visible.** Every row in this table is the output of the R11 DeBERTa-NLI gate: the backend rejected any row where the claim was not entailed by its source text. The `entail_icon` and `nli_score` columns make the grounding check public-facing — a PM reading the report can see exactly which facts scored ✓ (`confirms`), ⚠ (`correlates`), or `?` (`insufficient`). This is the anti-hallucination architecture exposed as UX, not hidden in engineering infra.

**Score-sortable confidence triage.** Sorting by NLI score descending instantly surfaces the highest-confidence evidence at the top. A user investigating a production incident can within one click separate "this fact is strongly entailed by source text" from "this is a loose correlation." No competitor showing an LLM answer in prose gives users this level of epistemic transparency.

**Cross-integration provenance in every row.** Each row carries its source integration (Stripe, Jira, GitHub, etc.) with a per-tool color dot. The filter pills let a user narrow the evidence table to, for example, only Stripe rows — isolating the payment signal from the support signal without re-running the investigation. This is only possible because the read path maintains cross-tool provenance from extraction all the way through synthesis; a single-tool analytics tool cannot offer it.

**Container-query responsive layout with zero drift.** The wide-table and narrow-card layouts share the same three atom components (`EntailBadge`, `SourceTag`, `ScoreText`) and the same filtered/sorted `visible` array. The CSS container query (not a viewport media query) means the correct layout is chosen based on the actual column width — whether the report is rendered in a full-page view or inside a narrow chat bubble. There is no JavaScript resize listener; no risk of the card layout showing stale data vs the table layout.

**Defensive rendering under LLM-generated content.** `cleanLabel` is applied at every text render site (title, reason, claim, column headers, integration names) to strip leaked markdown syntax from LLM output before it reaches the DOM. The `DEFAULT_COLUMNS` fallback and the `if (!rows.length) return null` guard mean a malformed or empty block produces no broken UI. `fmtScore` handles `null`/`NaN`/`undefined` scores without throwing.

---

## Website angle

- **"Every answer comes with a proof." (Headline)** — Atmos shows the evidence table alongside every investigation: each fact is NLI-scored against its source text, color-coded ✓/⚠/?, and filterable by integration. Users are never asked to take the AI's word for it.
- **"Cross-tool evidence, not a black box." (Feature claim)** — One click filters the evidence to Stripe, Jira, GitHub, or any other connected tool. The investigation's cross-integration provenance is preserved row by row, so a PM can trace a hypothesis back to the exact signal in the exact tool that supports it.
- **"Confidence you can sort." (Proof point)** — The NLI score column is sortable; the highest-grounded facts rise to the top. No other PM-facing AI investigation tool exposes the underlying entailment scores that separate a confirmed fact from a correlation.
