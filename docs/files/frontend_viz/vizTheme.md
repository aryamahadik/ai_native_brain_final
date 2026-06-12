# vizTheme.js — Shared design-token resolver and chart utilities for investigation diagrams

**`frontend/components/viz/vizTheme.js` · Frontend · ~203 lines · Next.js frontend (browser + SSR)**

---

## What it is

`vizTheme.js` is the single source of truth for every color, font size, and formatting helper used by the investigation visualization layer — the timeline diagram, line charts, categorical charts, and the KG explorer. Because both `react-force-graph-2d` (Canvas API) and `recharts` (SVG) render outside the CSS cascade at draw time, they cannot read CSS custom properties directly. This module bridges that gap: it reads the live design tokens from `getComputedStyle` at render time, caches the result per theme, and hands concrete resolved values to every renderer. It also supplies the 18-integration categorical color palette, compact number formatting, axis label truncation, Markdown stripping, date formatting, and edge-label normalization — a complete shared utility belt so no chart file owns its own font or color constants.

---

## Where it sits

```
Investigation answer flow
  └── CaseReport.js / Investigation.js  (report renderer)
        ├── viz/TimelineDiagram.js   ──── imports: readTokens, withAlpha, intColor, cleanLabel, fmtTime, edgeLabel
        ├── viz/lineCharts.js        ──── imports: chartPalette, CHART_FONTS, CHART_TNUM, fmtCompact, truncLabel
        └── viz/catCharts.js         ──── imports: chartPalette, CHART_FONTS, CHART_TNUM, fmtCompact, truncLabel

GraphPage.js (KG explorer)
  └── lib/graphApi.js  (may reference INT_COLORS / intColor for node coloring)

app/page.js  (theme toggle)
  └── calls refreshTokens() when data-theme attribute flips
```

`vizTheme.js` has no upstream dependency on any backend module, DB table, or API endpoint. It is a pure frontend utility. Downstream consumers pass the resolved palette objects and formatter functions directly as props or inline constants into recharts `<CartesianGrid>`, `<XAxis>`, `<YAxis>`, `<Tooltip>`, `<Legend>` elements and into Canvas 2D draw calls inside `react-force-graph-2d` node/link paint callbacks.

---

## Code walkthrough

### `INTEGRATIONS` (lines 10–13)

```js
export const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];
```

A canonical ordered list of all 18 SaaS integration slugs. Serves as the index for `INT_COLORS` — the array position determines the hue. Any new integration added here automatically gets a slot in the palette without touching any other file.

---

### `INT_COLORS` (lines 18–20)

```js
export const INT_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);
```

Generates a `{ slug → hsl-string }` lookup for all 18 integrations in one expression.

**Algorithm — golden-angle hue spread:** Each integration's hue is `(i × 137.508) mod 360`. The constant `137.508°` is the golden angle (360° × (1 − 1/φ), where φ is the golden ratio). Using the golden angle as the step guarantees that consecutive hues never cluster — each new color lands maximally far from all prior ones in the hue circle regardless of how many integrations are present. This is the mathematically optimal strategy for perceptual separation with an unknown number of categories.

**Fixed saturation + lightness (47% / 62%):** All 18 colors share the same restrained saturation and mid-range lightness. The comment in the source articulates the intent: "color here only distinguishes sources; it never signals action (that stays `--accent`)." No single integration "shouts." The palette is cohesive in both dark and light themes because the HSL values sit in the mid-range where contrast ratios hold on both canvas colors.

---

### `FALLBACK` (lines 25–39)

```js
const FALLBACK = {
  accent: '#2997ff',
  accentLine: '#1d3a57',
  ink: '#f5f5f7',
  ...
  canvas: '#161617',
  pearl: '#202022',
  ...
};
```

A static object of 13 concrete hex values that mirror the design system's dark-theme CSS block (`[data-theme="dark"]`). Used in two situations: (1) during SSR before `document` is available, and (2) as a per-key fallback inside `readTokens()` if `getComputedStyle` returns an empty string for a variable (e.g., the CSS hasn't loaded yet on the first paint). This ensures charts never render with `undefined` or `""` as a color.

---

### `TOKEN_VARS` (lines 41–55)

```js
const TOKEN_VARS = {
  accent: '--accent',
  accentLine: '--accent-weak-line',
  ink: '--ink',
  ...
};
```

A static mapping from the module's internal key names to the CSS custom property names defined in the global design system. This decouples chart code from CSS variable naming: if the design system renames `--ink` to `--text-primary`, only `TOKEN_VARS` needs updating, not every chart file.

---

### `_cache` / `_cacheTheme` (lines 57–58)

```js
let _cache = null;
let _cacheTheme = null;
```

Module-level mutable state for the resolved token cache. `_cache` holds the last-resolved palette object; `_cacheTheme` holds the `data-theme` value at the time of that resolution. The cache is keyed on theme so a dark→light toggle automatically invalidates it.

---

### `currentTheme()` (lines 60–63)

```js
function currentTheme() {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') || 'dark';
}
```

SSR-safe theme reader. Returns `'dark'` when running on the server (no `document`). Reads the `data-theme` attribute on `<html>` — the single source of truth for the active theme in this application. Defaults to `'dark'` if the attribute is absent.

---

### `readTokens()` (lines 66–79)

```js
export function readTokens() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return FALLBACK;
  const theme = currentTheme();
  if (_cache && _cacheTheme === theme) return _cache;
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const [key, varName] of Object.entries(TOKEN_VARS)) {
    const v = cs.getPropertyValue(varName).trim();
    out[key] = v || FALLBACK[key];
  }
  _cache = out;
  _cacheTheme = theme;
  return out;
}
```

The core resolver. Steps:

1. **SSR guard:** returns `FALLBACK` immediately if not in a browser environment.
2. **Cache hit:** if `_cache` exists and the theme hasn't changed since it was built, returns the cached object without touching the DOM — zero cost on every recharts re-render.
3. **DOM read:** calls `getComputedStyle(document.documentElement)` once, then iterates `TOKEN_VARS` to extract each CSS variable's computed value. `getPropertyValue` returns an empty string if the variable is unset; the `|| FALLBACK[key]` guard ensures no empty strings escape.
4. **Cache write:** stores the resolved object and the current theme string, then returns.

This means every recharts render cycle calls `readTokens()`, but `getComputedStyle` is only invoked on the first render after a theme change — the common case is a direct object return from the cache.

---

### `refreshTokens()` (lines 82–85)

```js
export function refreshTokens() {
  _cache = null;
  _cacheTheme = null;
}
```

Cache invalidation hook. Called externally (from `app/page.js`) when the theme toggle fires, so the next `readTokens()` call re-reads from the DOM under the new theme. Simple two-line null-out — no dependency on any framework state.

---

### `withAlpha(color, alpha)` (lines 88–103)

```js
export function withAlpha(color, alpha) {
  const c = String(color || '').trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (c.startsWith('hsl(')) return c.replace(/^hsl\(/, 'hsla(').replace(/\)$/, ` / ${alpha})`);
  if (c.startsWith('rgb(')) return c.replace(/^rgb\(/, 'rgba(').replace(/\)$/, `, ${alpha})`);
  return c;
}
```

A color-format-aware alpha injector. Handles three color formats:

- **Hex (`#rrggbb` / `#rgb`):** expands 3-digit shorthand, then parses R/G/B channels and returns `rgba(r, g, b, alpha)`.
- **`hsl()`:** string-replaces to `hsla()` and injects the alpha using CSS Level 4 slash syntax (`hsla(h s% l% / alpha)`).
- **`rgb()`:** string-replaces to `rgba()` appending the alpha as the fourth argument.
- **Unknown format:** returns the color unchanged (safe fallback — at worst the fill is opaque, not broken).

Used for chart grid lines (`withAlpha(t.ink3, 0.16)`), halo fills around nodes in the timeline diagram, and any other translucent overlay derived from a design token. Because it consumes whatever `readTokens()` returns, the alpha-adjusted colors also track the live theme.

---

### `chartPalette()` (lines 106–121)

```js
export function chartPalette() {
  const t = readTokens();
  return {
    accent: t.accent,
    fail: t.danger,
    success: t.success,
    neutral: t.ink4,
    grid: withAlpha(t.ink3, 0.16),
    text: t.ink2,
    axis: t.ink4,
    muted: t.ink3,
    panel: t.pearl,
    canvas: t.canvas,
    border: t.hairline,
  };
}
```

Constructs the recharts-facing palette as a plain object by reading the current theme tokens and projecting them onto semantic chart roles. Key mappings:

- `fail` ← `--danger` (red): failure/error series.
- `success` ← `--success` (green): success series.
- `neutral` ← `--ink-4` (subdued): neutral/unknown series.
- `grid` ← `--ink-3` at 16% alpha: chart grid lines, subtle but visible.
- `text` / `axis` ← ink tiers for axis labels and tick text.
- `panel` / `canvas` ← surface colors for chart backgrounds.

Called on each render (not cached) so recharts picks up the correct colors immediately after a theme change without needing an external cache-bust step.

---

### `intColor(integration)` (lines 123–125)

```js
export function intColor(integration) {
  return INT_COLORS[integration] || 'hsl(212 47% 62%)';
}
```

Safe accessor for the integration palette. Falls back to a mid-blue hue (`hsl(212 47% 62%)`) for unknown slugs — matches the tonal family of the rest of the palette and never returns `undefined`.

---

### `CHART_FONTS` / `CHART_TNUM` (lines 135–142)

```js
export const CHART_FONTS = {
  tick: 11.5,
  axisLabel: 11,
  legend: 12,
  tipLabel: 11,
  tipBody: 13,
};
export const CHART_TNUM = 'tabular-nums';
```

Pinned font sizes for every recharts text element, aligned to the app's type scale (`--t-2xs`=11 / `--t-xs`=12 / `--t-sm`=13). The comment notes that `tick` is set to 11.5 — a half-point above `--t-2xs` — for crispness in the narrow 480 px chat column. `CHART_TNUM` is the CSS `font-variant-numeric: tabular-nums` value, applied to any element displaying a figure so digit columns align uniformly. Both constants are imported by `lineCharts.js` and `catCharts.js`, giving the entire chart surface a consistent typographic baseline from one file.

---

### `fmtCompact(v)` (lines 148–156) + `trimZero(n)` (lines 157–161)

```js
export function fmtCompact(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${trimZero(n / 1e9)}B`;
  if (abs >= 1e6) return `${trimZero(n / 1e6)}M`;
  if (abs >= 1e3) return `${trimZero(n / 1e3)}k`;
  return Number.isInteger(n) ? String(n) : String(trimZero(n));
}
function trimZero(n) {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}
```

Compact axis-tick formatter for large numbers in the narrow left-axis gutter. Tiers: ≥1B → `XB`, ≥1M → `XM`, ≥1k → `Xk`, below → integer or one-decimal. `trimZero` rounds to one decimal place and strips a trailing `.0` so `12.0k` renders as `12k` not `12.0k`. Non-finite inputs (NaN, Infinity from bad data) return `''` rather than crashing the axis. The comment explicitly notes that the tooltip still shows the exact value — the truncation is display-only.

---

### `truncLabel(s, max = 22)` (lines 165–169)

```js
export function truncLabel(s, max = 22) {
  const str = String(s ?? '');
  if (str.length <= max) return str;
  return `${str.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}
```

Hard-truncates a category label string to `max` characters (default 22) with a trailing ellipsis (`…`). `.trimEnd()` before the ellipsis avoids a trailing space followed by `…` on word-boundary cuts. `String(s ?? '')` guards against `null`/`undefined` inputs from the data layer. Used by categorical chart axis tick formatters to prevent long entity names (e.g. Sentry error messages, Zendesk ticket titles) from overflowing the fixed-width axis column.

---

### `cleanLabel(s)` (lines 171–184)

```js
export function cleanLabel(s) {
  return String(s || '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}
```

Full Markdown-strip pipeline, in order:

1. Code fences (` ``` ` with optional language tag)
2. Inline code backticks (strips delimiters, keeps content)
3. Bold `**text**`
4. Italic `*text*`
5. Underline `__text__`
6. Strikethrough `~~text~~`
7. Links `[text](url)` → `text`
8. Heading markers `#`–`######` at line start

The source comment identifies this as "Phase 1 / FIX 4 — JS twin of backend `casefile.strip_md`." This is a deliberate parity fix: the LLM topic-naming stage (Mistral-Small on umbrellas) occasionally emits Markdown-formatted names like `**Checkout & Cart Issues**`, which appeared as raw asterisks in the chart legend and axis labels. The backend strips on write; this JS twin strips at render time, providing defense-in-depth so no leaked Markdown ever reaches the DOM regardless of data path.

---

### `fmtTime(iso)` (lines 186–191)

```js
export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
```

Renders an ISO timestamp as a locale-aware short datetime (`"Jun 3, 09:42"`). Falls back to the raw string's first 16 characters (which covers `YYYY-MM-DDTHH:MM`) if `Date` parsing fails — so a partially-formatted timestamp degrades gracefully rather than showing `Invalid Date`.

---

### `fmtDate(iso)` (lines 193–198)

```js
export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
```

Date-only variant (`"Jun 3, 2026"`). Same guard pattern: invalid ISO falls back to the first 10 characters (`YYYY-MM-DD`). Used in chart axis labels and tooltip headers where the time component would be redundant (e.g., daily-bucket event charts).

---

### `edgeLabel(type)` (lines 200–202)

```js
export function edgeLabel(type) {
  return String(type || 'link').replace(/_/g, ' ').toLowerCase();
}
```

Normalizes ArcadeDB edge type strings (e.g. `SHARED_ENTITY`, `TEMPORAL_NEAR`, `HAS_TOPIC`) into human-readable labels by replacing underscores with spaces and lowercasing. The fallback `'link'` is used when an edge has no type field. Used in the timeline diagram's edge annotation and the KG explorer's node-detail panel.

---

## Data in → Data out

| Direction | Item | Description |
|---|---|---|
| **In** | `document.documentElement` (DOM) | Source of CSS custom property values via `getComputedStyle`; read once per theme change |
| **In** | `data-theme` attribute on `<html>` | `'dark'` or `'light'`; determines cache key |
| **In** | Color strings (hex / hsl / rgb) | Passed to `withAlpha()` from `readTokens()` output |
| **In** | Raw ISO 8601 strings | Passed to `fmtTime()` / `fmtDate()` from investigation event data |
| **In** | LLM-generated label strings | Passed to `cleanLabel()` — may contain Markdown |
| **In** | Numeric values (count / amount) | Passed to `fmtCompact()` from chart data series |
| **In** | Integration slug strings | Passed to `intColor()` from graph/chart renderers |
| **In** | ArcadeDB edge type strings | Passed to `edgeLabel()` from KG traversal results |
| **Out** | `readTokens()` → `{ accent, ink, danger, success, … }` | Plain object of 13 resolved CSS color strings |
| **Out** | `chartPalette()` → `{ accent, fail, success, grid, text, … }` | 11-key palette object for recharts elements |
| **Out** | `INT_COLORS` / `intColor(slug)` | Per-integration hsl color strings |
| **Out** | `CHART_FONTS` | Object of 5 font-size numbers (px) |
| **Out** | `CHART_TNUM` | `'tabular-nums'` string constant |
| **Out** | `withAlpha(color, alpha)` → CSS color string | Same hue at given opacity |
| **Out** | `fmtCompact(v)` → `'12k'` / `'3.4M'` | Abbreviated number string |
| **Out** | `truncLabel(s, max)` → truncated string | Label ≤ `max` chars with `…` |
| **Out** | `cleanLabel(s)` → plain text | Markdown-stripped string |
| **Out** | `fmtTime(iso)` / `fmtDate(iso)` → locale string | Human-readable date/time |
| **Out** | `edgeLabel(type)` → `'shared entity'` | Lowercase human-readable edge type |

No writes to any DB table or API endpoint. No side effects except the module-level `_cache` / `_cacheTheme` mutation.

---

## The moat

**Cross-renderer theme fidelity without a CSS cascade.** The fundamental challenge is that Canvas (react-force-graph-2d) and SVG (recharts) rendering engines are opaque to the browser's CSS cascade — they read numeric/string values at draw time, not computed styles. Naively hardcoding colors would break dark/light parity and diverge from the design system on every update. `vizTheme.js` solves this architecturally: a single `getComputedStyle` read at theme-change time bridges the CSS token layer into the rendering layer. The result is that every chart, every KG node, every grid line tracks the live design tokens exactly — dark/light mode is a first-class guarantee across the entire visualization surface, not a per-component patch.

**Golden-angle palette prevents perceptual collision at scale.** With 18 integrations, a naive equally-spaced hue wheel produces adjacent colors that are too close (360/18 = 20° steps, which pair-group perceptually). The golden-angle step (137.508°) is provably optimal for maximum perceived separation across any prefix of N categories. A chart showing Stripe, Sentry, and Datadog simultaneously will never have two bars that look the same color. This is especially important in the investigation timeline and KG explorer where multiple integrations appear side-by-side.

**JS-twin Markdown stripper prevents LLM bleed into the UI.** The `cleanLabel` function is explicitly the JavaScript parity of `backend/casefile.strip_md`. The LLM topic-naming stage (Mistral-Small) emits occasional Markdown-formatted strings. Without stripping, `**Checkout & Cart Issues**` appears as literal asterisks in chart legends — a subtle but jarring defect that would erode trust in a PM-facing product. The dual-strip (backend on write, frontend at render) is defense-in-depth: either layer can fail independently without corrupting what the user sees. This was tracked as "Phase 1 / FIX 4" and is documented in CLAUDE.md §0b as the "letters not complete" bug.

**Compact number formatter prevents axis overflow in constrained column width.** The investigation report renders in a ~480 px chat column. A y-axis tick value of `917623` would overflow the left gutter and overlap the chart area. `fmtCompact` keeps ticks to ≤4 characters (`917k`) while the full value stays in the tooltip. This is a deliberate trade-off: readability in the narrow column at the cost of axis precision, with the tooltip as the escape hatch for exact values.

**Single-file contract for all viz primitives.** By centralizing every color, font size, formatter, and label utility in one file, the product guarantees visual consistency across all investigation vizzes with zero per-component duplication. A designer updating `--accent` in the CSS updates every chart, legend, and axis label automatically. A backend rename of an edge type only requires updating `edgeLabel()` once. This reduces the surface area for regressions as the visualization layer grows.

---

## Website angle

- **"Dark and light mode, everywhere, for real" —** Atmos investigation charts track the live design system in real time — canvas, SVG, and DOM stay pixel-perfect in both themes because design tokens are resolved once and fed to every renderer. No hardcoded colors, no broken dark-mode charts.
- **"18 integrations, visually distinct at a glance" —** The golden-angle categorical palette guarantees maximum perceptual separation across all 18 data sources. When Stripe, Sentry, and Datadog appear on the same chart, every source is immediately distinguishable — the math, not guesswork, ensures no two sources look the same color.
- **"AI-safe labels" —** LLM-generated topic names are Markdown-stripped at both the backend write stage and the frontend render stage. Charts and timelines show clean, readable labels regardless of what the model emits — a two-layer guard against AI bleed into the product UI.
