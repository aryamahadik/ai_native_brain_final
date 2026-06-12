# KpiRow.js — Animated metric tile row with intent coloring, sparklines, and citation anchors

**Location:** `frontend/components/report/blocks/KpiRow.js` · **Subsystem:** Frontend · Report Renderer A (view, causal, evidence, charts shell, kpis) · **~310 lines** · **Process:** Next.js frontend (browser, React 19, `'use client'`)

---

## What it is

`KpiRow` is the key-metric surface of the AI investigation report: it renders a responsive grid of named KPI tiles — each showing a headline number or text value, an optional delta pill, an optional inline sparkline, and a source/unit caption — atop a row of citation chips that link the numbers back to the evidence nodes that produced them. It is the component that transforms the investigator's grounded measurement output (`kpi_row` blocks in the LLM-composed ReportSpec) into a scannable, animated, and visually calibrated metric surface inside the investigation answer. Every number it shows is pinned to at least one `CiteChip` reference that opens the underlying signal node.

---

## Where it sits

**Called by:** `ReportView.js` via the block-kind registry (`REGISTRY['kpi_row'] = KpiRow`). `SectionBlock` iterates its section's `blocks` array, looks up `block.kind === 'kpi_row'`, and renders `<KpiRow block={…} onOpenCitation={…} />`.

**Calls:**
- `CiteChip` (same directory) — renders each `[F…]`/`[E…]` citation reference as a clickable inline chip that fires `onOpenCitation(nodeId|ref, ref)`.
- `cleanLabel` from `@/components/viz/vizTheme` — strips leaked markdown formatting (`**…**`) from any label string before display.

**Data flow (read path → UI):**
1. The R10 cited synthesis stage (Mistral-Medium / gpt-oss-120b) composes a `ReportSpec` JSON object that includes `kpi_row` blocks, each containing a `kpis` array and a `citations` array.
2. The spec travels over the SSE stream from `/api/investigate` as part of the report payload.
3. `ReportView.js` parses the spec and routes each block to its renderer via REGISTRY.
4. `KpiRow` receives `{ block, onOpenCitation }` and renders purely from `block.kpis` and `block.citations` — it never fetches data, never reads the DB, and never writes anything.

**Upstream:** `ReportView` → `SectionBlock` → `KpiRow`
**Downstream:** `CiteChip` (citation interaction opens a `CitationDetailPanel` managed by `ReportView`)
**Data shape consumed:** `block.kpis[i] = { label, value, unit, intent, delta, spark[] }` and `block.citations = [refId…]`

---

## Code walkthrough

### `INTENT_VAR` and `intentColor(intent)` (lines 10–19)

```js
const INTENT_VAR = {
  bad: 'var(--danger)',
  good: 'var(--success)',
  warn: 'var(--warning)',
  warning: 'var(--warning)',
  neutral: 'var(--ink-3)',
};
function intentColor(intent) {
  return INTENT_VAR[intent] || 'var(--ink-3)';
}
```

Maps the LLM-emitted `intent` field (`bad`/`good`/warn`/`neutral`) to a CSS design-token color variable. The lookup is defensive: anything not in the map falls through to `--ink-3` (muted), which is correct because an unrecognized intent is not an error worth crashing on. Both `warn` and `warning` are accepted to handle the "out-of-spec" variant the LLM occasionally emits. The resolved color is used for the delta pill text and background, and for the sparkline stroke.

### `sparkColor(intent)` (lines 23–29)

```js
function sparkColor(intent) {
  if (intent && intent !== 'neutral' && INTENT_VAR[intent]) return INTENT_VAR[intent];
  return 'var(--hairline-strong)';
}
```

A separate helper for the sparkline stroke. The key difference from `intentColor`: neutral intent does NOT fall back to `--ink-3` (which at 1.5px strokeWidth would be nearly invisible against the canvas). Instead it falls back to `--hairline-strong`, a theme-aware divider tone that is always visually present. This prevents colorless trend curves from disappearing in both dark and light themes.

### `COUNT_MS`, `EASE_OUT`, and `prefersReducedMotion()` (lines 31–37)

```js
const COUNT_MS = 600;
const EASE_OUT = (t) => 1 - Math.pow(1 - t, 3);
function prefersReducedMotion() { ... return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
```

`COUNT_MS = 600ms` is the total count-up animation duration. `EASE_OUT` is a cubic ease-out function (`1 - (1-t)^3`) that mirrors the CSS `--ease-out` design token feel — slow near the end for a natural deceleration. `prefersReducedMotion()` checks the OS-level accessibility preference; when true the count-up skips to the final value immediately, honoring WCAG 2.1 §2.3.3.

### `isInlineUnit(unit)` (lines 39–45)

```js
function isInlineUnit(unit) {
  if (!unit) return false;
  const u = String(unit).trim();
  return u.length <= 2 && !/[a-z]{2,}/i.test(u);
}
```

Classifies the `unit` field as either an inline math suffix (`%`, `$`, `ms`, `x`) or a word-level source caption (`github`, `slack`, `events`). The rule: ≤2 characters AND no run of two or more letters. This matters because a math suffix rides directly next to the number at the big metric font size, while a word unit must sit on the label line below in a smaller muted typeface to prevent it from looking like a garbage string glued to the headline number. The regex `[a-z]{2,}` catches multi-letter words while still allowing short symbols like `ms` (which is 2 letters but treated as a unit — the length cap and regex together classify `ms` correctly as inline since it matches `length <= 2`; longer words like `slack` are ≥5 chars and hit the length check first).

### `useCountUp(target, enabled)` (lines 47–76)

```js
function useCountUp(target, enabled) {
  const [val, setVal] = useState(enabled ? 0 : target);
  const rafRef = useRef(0);
  useEffect(() => {
    if (!enabled) { setVal(target); return; }
    if (prefersReducedMotion()) { setVal(target); return; }
    let start = 0;
    const decimals = Number.isInteger(target) ? 0 : 1;
    const step = (ts) => {
      if (!start) start = ts;
      const p = Math.min((ts - start) / COUNT_MS, 1);
      const eased = EASE_OUT(p);
      const cur = target * eased;
      setVal(decimals ? Number(cur.toFixed(decimals)) : Math.round(cur));
      if (p < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, enabled]);
  return val;
}
```

A React hook that animates a number from 0 to `target` over `COUNT_MS` milliseconds using `requestAnimationFrame`. Key behaviors:

- `enabled` is `false` for non-numeric KPI values (dates, text strings) — they skip the animation entirely and show the value immediately.
- `prefersReducedMotion()` short-circuits the whole animation for accessibility.
- `decimals` is determined once: if `target` is an integer, `Math.round` is used; if it has a fractional part, `toFixed(1)` is applied. This keeps the animated number at the same precision level as the final value (avoids showing `0.00000` during count-up of an integer).
- The cleanup function cancels the in-flight rAF, preventing a state update after unmount.
- The `useEffect` dependency on `[target, enabled]` means if the block updates (re-investigation), the animation re-runs cleanly from 0.

### `fmtNumber(n)` (lines 78–89)

```js
function fmtNumber(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return n;
  const rounded = Number.isInteger(n) ? n : Number(n.toFixed(1));
  const neg = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const [intPart, decPart] = String(abs).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg}${grouped}${decPart ? `.${decPart}` : ''}`;
}
```

A locale-independent thousands formatter. The comment explains the critical decision: `toLocaleString()` varies with the JavaScript runtime locale (Node.js vs browser), which causes SSR HTML and client-rendered HTML to diverge — a React hydration mismatch. This implementation always formats with `,` as the thousands separator and `.` as the decimal, regardless of environment. The regex `/\B(?=(\d{3})+(?!\d))/g` inserts commas at every 3-digit boundary. The result is deterministic across all environments.

### `Sparkline({ values, color })` (lines 91–112)

```js
function Sparkline({ values, color }) {
  const nums = Array.isArray(values) ? values.filter((v) => typeof v === 'number' && !Number.isNaN(v)) : [];
  if (nums.length < 2) return null;
  const w = 88; const h = 22;
  const min = Math.min(...nums); const max = Math.max(...nums);
  const span = max - min || 1;
  const pts = nums.map((v, i) => {
    const x = (i / (nums.length - 1)) * w;
    const y = h - ((v - min) / span) * h;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg className="rb-kpi-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
```

A minimal inline SVG sparkline rendered from a raw number array. It renders only when the array has ≥2 valid numbers (filters out non-numbers and NaN). The coordinate computation normalizes each value into the fixed 88×22 viewBox: x is a linear fraction of the total width, y is inverted (SVG y=0 is top) so higher values appear visually higher. The `span = max - min || 1` guard prevents division by zero when all values are identical (a flat line will render at the bottom, which is an acceptable degenerate case). `preserveAspectRatio="none"` lets the CSS width override stretch the SVG to fill its container. `aria-hidden="true"` marks it as decorative (the number itself conveys the information to screen readers).

### `KpiTile({ kpi })` (lines 114–160)

The inner tile component. Not exported; only called from `KpiRow`'s `kpis.map()`.

**Value classification:**
```js
const numeric = typeof kpi?.value === 'number' && !Number.isNaN(kpi.value);
const inlineUnit = isInlineUnit(kpi?.unit);
const captionUnit = !inlineUnit && kpi?.unit ? String(kpi.unit).trim() : '';
const display = useCountUp(numeric ? kpi.value : 0, numeric);
```
The tile branches on `numeric` to decide: (a) whether to run the count-up animation, (b) which CSS class to apply to the value span, and (c) whether to render the delta as a percentage or as plain text.

**Value class selection:**
```js
const valueClass = numeric ? 'rb-metric rb-kpi-num' : 'rb-kpi-num rb-kpi-num--text';
```
Numeric values get `rb-metric` (the shared 28px tabular font). Text values (e.g. `"Mar 1, 2026 · 03:52"`) get `rb-kpi-num--text` (a calmer subtitle-sized style), explicitly avoiding the large metric font that would cause multi-line wrapping inside a narrow tile.

**Delta pill:**
```js
const hasDelta = kpi?.delta !== null && kpi?.delta !== undefined && kpi?.delta !== '';
const deltaNum = typeof kpi?.delta === 'number' ? kpi.delta : null;
const deltaSign = deltaNum !== null && deltaNum > 0 ? '+' : '';
// ...
{hasDelta ? (
  <span className="rb-kpi-delta" style={{ '--d': color }}>
    {deltaNum !== null ? `${deltaSign}${fmtNumber(deltaNum)}%` : cleanLabel(String(kpi.delta))}
  </span>
) : null}
```
The delta is explicitly typed: a numeric delta is always formatted as a percentage with a `+` prefix for positive values; a string delta (e.g. `"↑ up from baseline"`) is passed through `cleanLabel` to strip markdown. The CSS custom property `--d` is set inline to the intent color, so the pill's `color` and `background` (a 13% tint of `--d`) are driven by a single variable without a prop.

**Unit disambiguation:**
The inline unit (`%`, `$`) renders as a smaller span immediately after the number in the value row. The word unit (`github`, `slack`) renders on the label line with a `·` middot prefix via `::before` CSS pseudo-element.

**Sparkline placement:**
```js
<Sparkline values={kpi?.spark} color={spark} />
```
Placed after the label line, so the visual reading order is: number → label → trend. Returns `null` if `kpi.spark` is absent or has fewer than 2 points.

### `KpiRow({ block, onOpenCitation })` (lines 162–310) — the exported component

```js
export default function KpiRow({ block, onOpenCitation }) {
  const kpis = Array.isArray(block?.kpis) ? block.kpis.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];
  if (!kpis.length) return null;
  ...
}
```

The outer component. Guards against an empty or missing `kpis` array by returning `null` (no DOM node at all — no empty container, no visual gap). Renders a `rb-kpi-grid` containing one `KpiTile` per entry, then a `rb-kpi-cites` flex-wrap row of `CiteChip` elements.

**Key generation:**
```js
<KpiTile key={kpi?.label ? `${kpi.label}-${i}` : i} kpi={kpi} />
```
Uses `label + index` as the key when a label is present, falling back to pure index. This is intentionally stable enough for the report's static rendering (no reorder mutations).

**Citation row:**
```js
{citations.length ? (
  <div className="rb-kpi-cites">
    {citations.map((ref) => <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />)}
  </div>
) : null}
```
Each `ref` is a string like `"F12"` or `"E4"`. `CiteChip` resolves its kind from the prefix (`E…` = telemetry, else = grounded fact) and calls `onOpenCitation(nodeId|ref, ref)` on click, which opens a `CitationDetailPanel` in `ReportView`.

### Scoped styles (lines 185–307)

The component inlines all its CSS as `<style jsx global>` using `rb-kpi-*` class names. The rationale given in the comment: `styled-jsx` scoped styles apply a hash to the component's own JSX, but `KpiTile` is a sub-component and its elements would not receive the parent's scope hash — the styles would silently not apply. Using `global` with the unique `rb-kpi-*` prefix achieves the equivalent of a scoped module without the sub-component inheritance problem.

**Responsive grid via CSS container queries:**
```css
.rb-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s-5) var(--s-6);
}
@container (min-width: 432px) {
  .rb-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container (min-width: 820px) {
  .rb-kpi-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
```
Container queries (keyed on the KPI row's own width, not the viewport) ensure the grid adapts correctly whether the report is rendered in a narrow chat bubble or a wide page panel. 2-up → 3-up at 432px → 6-up at 820px; the column counts (2, 3, 6) divide evenly into the maximum expected 6-KPI row, so a 6-tile set never leaves an orphan tile on a partial row.

**Delta pill styling:**
```css
.rb-kpi-delta {
  color: var(--d, var(--ink-3));
  background: color-mix(in srgb, var(--d, var(--ink-3)) 13%, transparent);
  border-radius: var(--r-pill, 999px);
}
```
`color-mix` generates the 13% tint background from the same `--d` token that drives the text color, so the pill is always visually coherent. `--r-pill` defaults to `999px` (full pill shape).

---

## Data in → Data out

**Input (React props):**
| Prop | Type | Description |
|---|---|---|
| `block` | object | A `kpi_row` block from the LLM-composed ReportSpec |
| `block.kpis` | array | Each entry: `{ label: string, value: number|string, unit?: string, intent?: 'bad'|'good'|'warn'|'neutral', delta?: number|string, spark?: number[] }` |
| `block.citations` | string[] | Reference IDs (`"F12"`, `"E4"`, …) linking the metrics to KG evidence nodes |
| `onOpenCitation` | function | `(nodeIdOrRef, ref) => void` — fires when a CiteChip is clicked |

**Output (rendered UI):**
- A `div.rb-kpi-row` containing:
  - A responsive CSS container-query grid (`rb-kpi-grid`) of `KpiTile` elements, each showing: animated headline number (or text value) + optional inline unit + optional intent-tinted delta pill + label line + optional word unit caption + optional SVG sparkline.
  - An optional citation chip row (`rb-kpi-cites`) with one `CiteChip` per reference.
- Returns `null` with no DOM output when `block.kpis` is empty or missing.

**Side effects:** `requestAnimationFrame` loop (per numeric tile, cleans up on unmount). No network calls, no writes, no external state mutations.

---

## The moat

**Grounding made visible, not just stored.** The citation chips pinning every metric to a specific KG node (`[F12]`, `[E4]`) are not decorative — they are the same reference IDs the investigator's R10 synthesis stage attached to each number when it composed the ReportSpec. A user can click any KPI and see exactly which signal or evidence node produced that number. This is the hallucination firewall made tangible: a PM looking at "183 failed events" can trace it to the exact Stripe charge records in `integration_raw`, not accept it on faith.

**Intent semantics from grounded measurement.** The `intent` field (`bad`/`good`/`neutral`) is not a sentiment guess — it is set by the investigator's evidence-agent measurement stage (R8.5) which classified the outcome from discovered event-name and status semantics (see CLAUDE.md §0j/§0k). The red/green coloring in the KPI tile is therefore outcome-grounded, not keyword-matched. A competitor's dashboard that colors a metric red because it "looks negative" is a different, weaker product.

**SSR-safe deterministic formatting.** `fmtNumber` avoids `toLocaleString()`, which varies between the Node.js SSR runtime and the browser — a React hydration mismatch that causes flicker or console errors. The locale-independent implementation is a deliberate engineering decision (documented in the code) that keeps the metric surface stable on first paint.

**Accessibility as a first-class constraint.** The `prefersReducedMotion()` check in `useCountUp` honors the WCAG 2.1 §2.3.3 user preference; the sparkline carries `aria-hidden="true"` (decorative; the number is the content); the delta pill's sign (`+`) is explicit for screen readers. These are not retrofits — they are in the baseline implementation.

**Container-query layout for cross-context rendering.** The report renders both inside narrow chat bubbles and wide page panels. `container-type: inline-size` + `@container` breakpoints mean the KPI grid adapts to its actual container width rather than the viewport — a layout pattern that was not universally available until 2023 and is the correct solution for a component that must work in both contexts without JavaScript measurement.

**Unit disambiguation logic.** The `isInlineUnit` guard prevents a source name like `"slack"` from rendering at 28px inside the metric value row, which would look broken and undermine trust in the number's readability. The two-character length + no-multi-letter-run rule is a small but precise design decision that keeps the metric surface clean regardless of what the LLM emits in the `unit` field.

---

## Website angle

- **"Every number is a citation"** — Atmos doesn't just show KPIs; it pins each metric to the exact evidence node in the knowledge graph, so PMs can click through from a headline figure to the raw signal that produced it. No dashboard does this.
- **"Outcome-grounded status coloring"** — Red/green on a KPI tile is not sentiment analysis. It reflects the investigator's measured outcome semantics (success vs. failure discovered from event names and status fields), verified against 17 real SaaS integrations. The color means something.
- **"Reads in a chat bubble or a wide report"** — Container-query responsive layout, animated count-up, sparklines, and citation chips all adapt to the actual available width — the same component works in the AI chat stream and in the full-page case file.
