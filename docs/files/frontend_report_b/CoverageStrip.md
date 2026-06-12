# CoverageStrip.js — 18-tool source-coverage chip strip for investigation reports

**Location:** `frontend/components/report/blocks/CoverageStrip.js` · **Subsystem:** Frontend · Report Renderer B (Timeline, Actions, Ruled-Out, Caveats, Coverage, Prose) · **~236 lines** · **Process:** Next.js 15 frontend (browser, React 19, `'use client'`)

---

## What it is

CoverageStrip renders the "Data coverage" section at the bottom of every AI investigation report. It displays all 18 SaaS integrations as pill-shaped chips in a fixed, canonical order — chips for sources that actually contributed evidence are lit (colored dot, full ink, record count), while chips for sources that were queried but returned no useful data are dimmed (hollow dot, muted ink, no count). This gives the product manager an at-a-glance audit trail: not just WHAT the investigator found, but WHICH of the 18 connected tools it drew on and HOW MANY records each contributed. The strip is accompanied by a prose trust sentence (e.g. "Based on data from 14 of 18 connected sources.") and optional clickable citation handles linking to grounded source nodes.

---

## Where it sits

**Registered in two renderers:**
- `frontend/components/report/ReportView.js` — the primary live report renderer; registers `coverage_strip: CoverageStrip` in its block-type dispatch map (line 42).
- `frontend/components/InvestigationFlow.js` — also registers it (line 62), covering the older investigation-flow surface.

**Upstream data path (backend → frontend):**
1. `brain/read/report/coverage.py` · `build_coverage(result)` — a fully deterministic, LLM-free Python function that derives the coverage dict from three grounded sources inside the investigation `result`: `integration_plan.integrations[].scope_signals`, `subgraph.nodes[].integration`, and `events.by_source[].key`. Emits `{total_tools, contributed[], empty[], trust_line}`.
2. `brain/read/report/sections.py` — wraps `build_coverage` output into a `coverage_strip` block and attaches it as the always-present section 12 of the report.
3. `brain/read/report/composer.py` — builds the full `ReportSpec` containing `coverage`; the spec is serialized over the SSE stream from `/api/investigate`.
4. The frontend parses the SSE stream and passes each block's data as the `block` prop to the appropriate renderer — in this case `CoverageStrip`.

**Props received:**
- `block.coverage` — the `{total_tools, contributed[], empty[], trust_line}` dict from `build_coverage`.
- `block.citations` — optional array of citation ref IDs (e.g. `["F12", "E4"]`) to render as `CiteChip` handles.
- `onOpenCitation` — callback fired when the user clicks a `CiteChip`; parent resolves the ref to a `CitationDetailPanel` payload.

**Calls out to:**
- `intColor(slug)` from `frontend/components/viz/vizTheme.js` — returns the integration's canonical HSL color (golden-angle spread over 18 tools; fallback `hsl(212 47% 62%)`).
- `cleanLabel(s)` from `frontend/components/viz/vizTheme.js` — full markdown-strip helper (removes `**`, `*`, `` ` ``, `_`, `~~`, `[text](url)`, line-start `#` headers); prevents leaked LLM markdown from appearing in chip labels or tooltips.
- `CiteChip` from `frontend/components/report/CiteChip.js` — renders individual `[F12]` / `[E4]` citation handles with hover/focus/keyboard interaction.

---

## Code walkthrough

### `TOOL_ORDER` constant (lines 11–14)

```js
const TOOL_ORDER = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];
```

A local pin of the 18 integration slugs in the canonical product order. The comment is explicit: this order is the **contract**, not an accident of import — it decouples the strip's ordering guarantee from any future rearrangement in `vizTheme.INTEGRATIONS`. Every chip is rendered in this exact sequence regardless of which tools contributed.

### `NAME_OVERRIDES` and `toolName(slug)` (lines 18–28)

```js
const NAME_OVERRIDES = { github: 'GitHub', gitlab: 'GitLab', gdrive: 'Google Drive', posthog: 'PostHog' };
function toolName(slug) {
  const s = cleanLabel(slug);
  if (NAME_OVERRIDES[s]) return NAME_OVERRIDES[s];
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
```

First calls `cleanLabel` to strip any leaked markdown from the slug string. Then checks for the four integrations whose names a generic title-caser would mangle (capitalization or multi-word). Remaining slugs get a simple first-character uppercase. This is the sole display-name layer — no LLM, no lookup table beyond the four overrides.

### `contributedTitle(name, info)` (lines 32–39)

```js
function contributedTitle(name, info) {
  const lines = [`${name} · ${info?.count ?? 0}`];
  const streams = Array.isArray(info?.streams) ? info.streams.filter(Boolean) : [];
  if (streams.length) lines.push(`Streams: ${streams.map(cleanLabel).join(', ')}`);
  const reasons = Array.isArray(info?.reasons) ? info.reasons.filter(Boolean) : [];
  if (reasons.length) lines.push(`Why: ${reasons.map(cleanLabel).join(' · ')}`);
  return lines.join('\n');
}
```

Builds the multi-line tooltip string for a lit (contributed) chip. Three lines, all optional except the header:
1. `"<Name> · <count>"` — always present.
2. `"Streams: <stream1>, <stream2>…"` — shown when the backend reported which streams contributed (e.g. `jira/issues`, `github/commits`). `cleanLabel` is applied to every stream name.
3. `"Why: <reason1> · <reason2>…"` — shows the investigation plan's stated reasons why this integration was drawn on, or a grounded fallback like "12 nodes in retrieved subgraph". `cleanLabel` strips any markdown from reasons.

Defensive: every array access guards with `Array.isArray` and `.filter(Boolean)` — a null or malformed backend payload produces an empty tooltip section rather than crashing.

### `CoverageStrip({ block, onOpenCitation })` — main component (lines 41–235)

#### Data preparation (lines 42–63)

```js
const cov = block?.coverage || {};
const contributed = Array.isArray(cov.contributed) ? cov.contributed : [];
const empty = Array.isArray(cov.empty) ? cov.empty : [];
const citations = Array.isArray(block?.citations) ? block.citations : [];
```

Defensive extraction with array guards at every level.

```js
const byTool = new Map();
for (const c of contributed) {
  if (c?.integration) byTool.set(c.integration, c);
}
const emptySet = new Set(empty);
```

Builds two lookup structures: a `Map` from integration slug to its full contributed-info object (for O(1) chip resolution), and a `Set` of the explicitly-empty integrations (so a chip can distinguish "empty but queried" from "unknown").

```js
const extra = [
  ...contributed.map((c) => c?.integration),
  ...empty,
].filter((t) => t && !TOOL_ORDER.includes(t));
const tools = [...TOOL_ORDER, ...Array.from(new Set(extra))];
```

The "defensive overflow" guard: if the backend ever reports a contribution from a tool slug not in the pinned `TOOL_ORDER` (e.g. a newly added 19th integration), it is appended to the tail of the render list rather than silently dropped. This ensures real data is always visible even if `TOOL_ORDER` falls behind the backend's integration set.

```js
const litCount = tools.filter((t) => byTool.has(t)).length;
const trustLine = cleanLabel(cov.trust_line);
```

`litCount` counts how many of the resolved tool list have contributed data — used only as the fallback count when `trust_line` is absent. `cleanLabel` is applied to `trust_line` to prevent any leaked markdown in the backend's prose sentence.

#### Trust caption (lines 67–79)

```js
{trustLine ? (
  <p className="rb-cov-trust">{trustLine}</p>
) : (
  <p className="rb-cov-trust">
    <span className="rb-cov-count">{litCount}</span> of{' '}
    <span className="rb-cov-count">{cov.total_tools || tools.length}</span> sources returned data.
  </p>
)}
```

Preference hierarchy: if the backend's `trust_line` string is present (it normally is — `build_coverage` always emits one), render it verbatim as a single calm sentence. The comment in the code is explicit about not echoing "16/18" beside the trust sentence when it already states "16 of 18 connected sources." — that would print the same number twice. The fallback constructs a minimal count sentence from `litCount` and `cov.total_tools`.

#### Chip grid (lines 81–113)

```js
<div className="rb-cov-grid" role="list">
  {tools.map((slug, i) => {
    const info = byTool.get(slug);
    const lit = !!info;
    const name = toolName(slug);
    const isEmpty = !lit && emptySet.has(slug);
    const title = lit
      ? contributedTitle(name, info)
      : `${name} — queried, no data`;
    const delay = `${Math.min(i * 22, 360)}ms`;
    return (
      <span
        key={slug}
        role="listitem"
        className={`rb-cov-chip${lit ? ' rb-cov-chip--lit' : ' rb-cov-chip--dim'}`}
        data-empty={isEmpty ? '' : undefined}
        title={title}
        style={{ animationDelay: delay }}
      >
        <span className="rb-cov-dot"
          style={lit ? { background: intColor(slug) } : undefined}
          aria-hidden="true"
        />
        <span className="rb-cov-name">{name}</span>
        {lit ? <span className="rb-cov-num">{info.count ?? 0}</span> : null}
      </span>
    );
  })}
</div>
```

Each chip is resolved via `byTool.get(slug)`:
- **Lit chip** (`rb-cov-chip--lit`): colored dot via `intColor(slug)` (integration's canonical HSL), full-ink name, tabular-numeric record count from `info.count`. Tooltip from `contributedTitle`.
- **Dim chip** (`rb-cov-chip--dim`): hollow dot (transparent fill, 1px border, `--ink-4`), muted name (0.7 opacity, lighter color), no count. Tooltip: `"<Name> — queried, no data"`.

The `data-empty` attribute is set on dim chips that are explicitly in the `empty` set, enabling CSS targeting if needed.

**Stagger animation:** each chip gets `animationDelay: Math.min(i * 22, 360)ms` — a 22ms per-chip stagger capped at 360ms so the whole strip of 18 chips reveals in under two beats. The `rb-cov-pop` keyframe (`opacity: 0 → 1`, `translateY(4px) → 0`, `scale(0.985) → 1`) produces a gentle cascade pop-in. A `@media (prefers-reduced-motion: reduce)` block zeroes out both the animation and the hover transform for accessibility.

**Accessibility:** the wrapper is `role="list"`, each chip is `role="listitem"`, and the colored dot is `aria-hidden="true"` (it conveys no information independently of the label and color).

#### Citations row (lines 115–121)

```js
{citations.length ? (
  <div className="rb-cov-cites">
    {citations.map((ref) => (
      <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
    ))}
  </div>
) : null}
```

Conditionally renders a row of `CiteChip` handles below the chip grid. Each `CiteChip` receives the ref ID string and the `onOpenCitation` callback; clicking opens the `CitationDetailPanel` in the parent. `E…` refs are styled as telemetry/metric evidence; all others as grounded facts (per `CiteChip`'s own `kind` logic).

#### Scoped CSS (lines 123–233)

All styles are scoped via styled-jsx and never leak to other components. Key design choices:
- `.rb-cov-chip`: `height: 28px`, `border-radius: var(--r-pill)`, `background: color-mix(in srgb, var(--ink) 6%, transparent)` — a subtle tint fill, no heavy border, consistent with the shared report chip aesthetic.
- `.rb-cov-chip--dim`: `opacity: 0.7`, `background: color-mix(in srgb, var(--ink) 3%, transparent)` — a clearly dimmer step than lit chips so the contrast reads without any color coding.
- `.rb-cov-num`: `font-variant-numeric: tabular-nums` — digits align consistently across chips.
- Hover state: `translateY(-1px)` lift + slightly stronger tint background on both lit and dim variants.
- `@media (prefers-reduced-motion: reduce)`: both `animation: none` and `transform: none` on hover, fully respecting the OS accessibility preference.

---

## Data in → Data out

**Input (via `block` prop):**

| Field | Type | Source |
|---|---|---|
| `block.coverage.contributed` | `Array<{integration, count, streams[], reasons[]}>` | `brain/read/report/coverage.py · build_coverage()` |
| `block.coverage.empty` | `Array<string>` | same — FIXED_INTEGRATIONS minus contributors |
| `block.coverage.trust_line` | `string` | same — `"Based on data from N of 18 connected sources."` |
| `block.coverage.total_tools` | `number` | `18` (len of FIXED_INTEGRATIONS) |
| `block.citations` | `Array<string>` | report section builder in `sections.py` |
| `onOpenCitation` | `function(nodeId, refId)` | parent ReportView / InvestigationFlow |

**Output (rendered UI):**
- A prose trust sentence (or fallback count).
- A flexbox-wrap grid of 18 pill chips: lit (integration-colored dot + name + tabular count) or dim (hollow dot + muted name, no count), in canonical product order, stagger-animated.
- An optional row of `CiteChip` handles for inline citation navigation.
- No writes to any store, database, or global state — purely presentational.

---

## The moat

**Grounded-only provenance, made visible.** The coverage strip does not summarize which tools "seemed relevant" — it reports which ones have provably non-zero evidence in the investigation's `scope_signals`, retrieved `subgraph.nodes`, or `events.by_source`. The backend `build_coverage` explicitly guards: a plan entry with `scope_signals = 0` stays dimmed even if the integration was mentioned as a candidate. Every lit chip corresponds to a real, traceable count in the investigation result. This turns the strip into an honest audit trail rather than a decorative list of logos.

**The "queried but silent" distinction eliminates a class of hallucination.** Most AI investigation tools either hide the tools they didn't use (obscuring gaps) or claim coverage they can't prove. The dim chip class — "queried, no data" — explicitly shows which of the 18 were asked and returned nothing. A PM can immediately see whether a suspicious silence (e.g. Sentry is dim during an error investigation) is a real data gap worth investigating, rather than assuming all 18 contributed.

**Canonical, stable order prevents result-dependent reordering.** The `TOOL_ORDER` constant is pinned locally and independent of the backend. This means the strip's visual layout is constant across every investigation — the eye knows exactly where to look for Stripe or Sentry across hundreds of runs. The "defensive extra" pattern ensures a future 19th integration is surfaced rather than silently dropped, without breaking the existing 18.

**Staggered animation is accessibility-safe.** The 22ms-per-chip cascade with a 360ms hard cap keeps the animation feeling alive and sequential without exceeding a half-second; the `prefers-reduced-motion` guard completely disables both the reveal animation and the hover transform for users who need it. This is not cosmetic — it reflects a deliberate product decision that the tool be usable without motion.

**No LLM, no network, zero cost.** The entire coverage computation is a deterministic Python dict-traversal over already-computed investigation state. `cleanLabel` runs in JavaScript. `intColor` is a pure deterministic HSL formula (golden-angle, precomputed). The entire strip — backend build + frontend render — adds zero latency and zero API cost to every investigation.

**Cross-integration truthfulness at a glance.** The core product claim is that the investigator asks all 18 tools simultaneously and synthesizes across them. The strip is the visible proof of that claim — not a marketing assertion but a live, grounded readout derived from the actual retrieval. A PM can see in one second whether a cross-tool investigation actually crossed tools or silently collapsed to a single source.

---

## Website angle

- **"Atmos shows you exactly which of your 18 tools it drew on — and which stayed silent."** The coverage strip is the evidence: 18 chips, lit or dimmed, each with a grounded record count and tooltip showing streams and reasons. Not a claim — a live audit trail on every answer.
- **"Zero fabrication in the source attribution."** Every lit chip requires a non-zero `scope_signals` count or a real node in the retrieved subgraph. A tool with no relevant evidence stays dim — the investigator never inflates its own coverage.
- **"Built for the PM who wants to know WHERE the answer came from."** The "queried, no data" dim chip explicitly surfaces data gaps — a dim Sentry chip during an error spike is itself a signal worth acting on.
