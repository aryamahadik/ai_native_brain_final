# TimelineBlock.js — Chronological incident-event renderer with pivot markers and deterministic capping

**Location:** `frontend/components/report/blocks/TimelineBlock.js` · **Subsystem:** Frontend · Report Renderer B (Timeline, Actions, Ruled-Out, Caveats, Coverage, Prose) · **~400 lines** · **Process:** Next.js frontend (browser; `'use client'`)

---

## What it is

`TimelineBlock` is the React component that renders the chronological incident timeline section inside the AI-generated investigation report. It receives a pre-sorted, pre-annotated array of timed events (each carrying a date label, source integration, event label, citation ref, and optional pivot role) and renders them as a vertical spine-and-dot timeline. Three special events — the **FIRST SIGNAL**, the **DEPLOY** (change/commit), and the **IMPACT** (first observed failure) — are visually promoted as named pivot markers, colored by integration. Because even a modest investigation can surface dozens of timed records, the component applies a deterministic 9-row cap with a "Show all N events" toggle so the default read is never a wall of data.

---

## Where it sits

**Upstream (data producer):**
- `brain/read/report/blocks/timeline.py` (`build(result, ctx)`) constructs the `block` dict with `kind="timeline"`, the `events[]` array (one row per timed signal, fields: `id`, `time`, `date_label`, `source`, `label`, `ref`, `integration`, `is_pivot`, `pivot`, `pivot_roles`), a `citations[]` array of unique `F#`/`E#` refs, a `pivots` summary, `span`, and `annotations` (deploy markers for a companion chart).
- The read path investigation (`brain/read/investigate_all.py`) builds `result["timeline"]` from the KG-traversal survivors (R4–R7), passes it through the report composer (`brain/read/report/composer.py`), and delivers it over the SSE `/api/investigate` stream.

**Mount point:**
- `ReportView.js` dispatches on `block.kind === "timeline"` → `TimelineBlock` via the `REGISTRY` map. The block arrives as the `block` prop. `ReportView` places the timeline section in the **breakdown** (behind the "Show the full breakdown" accordion toggle), not in the lead.
- `SectionBlock.js` wraps it in section chrome (title, disclosure) before calling the renderer.

**Downstream (what it calls):**
- `CiteChip` (`components/report/CiteChip.js`) — renders each `[F#]`/`[E#]` inline citation handle; on click it calls `onOpenCitation(nodeId || ref, ref)` to open the `CitationDetailPanel`.
- `intColor(integration)` / `withAlpha(color, alpha)` / `cleanLabel(s)` from `components/viz/vizTheme.js` — resolve integration color by name (golden-angle HSL from the INTEGRATIONS registry), produce alpha-blended tints for pivot halos, and strip markdown from event labels.
- No DB tables, no API endpoints, no additional fetches — the component is a pure renderer of the props it receives.

---

## Code walkthrough

### `PIVOT_LABEL` (lines 10–14)

```js
const PIVOT_LABEL = {
  first_signal: 'FIRST SIGNAL',
  change: 'DEPLOY',
  impact: 'IMPACT',
};
```

Maps the three backend-grounded pivot role strings to their display text. The comment in the source is load-bearing: the KG deliberately stores no deploy clock; the read path surfaces the change pivot (the first timed event from a change tool like github) as the deploy moment, so the label reads `DEPLOY` rather than `CHANGE`. This is a product choice: the word "deploy" communicates causality to a PM without requiring a separate deploy table.

### `DEFAULT_CAP` (line 19)

```js
const DEFAULT_CAP = 9;
```

A 9-row default view. The comment explains the rationale: 40 rows bury the answer. The cap is not arbitrary compression — it is a reading-flow design decision that ensures pivots always appear and context rows fill the gap. The value is a single constant, easily tuned.

### `truncLabel(s, max = 120)` (lines 23–29)

```js
function truncLabel(s, max = 120) {
  const t = cleanLabel(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}
```

Strips markdown from the label string (`cleanLabel` removes `**bold**`, backticks, headings, etc.) then truncates at 120 characters with word-boundary awareness: it finds the last space before the cut and uses it as the break point, but only if it is at least 60 % of the way through the allowed length (guarding against a label whose first word is very long forcing a nearly-empty truncation). Mirrors the KG graph explorer's `shortLabel` hygiene. Defensive against empty/null inputs since `cleanLabel` always returns a string.

### `usePrefersReducedMotion()` (lines 35–46)

```js
function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}
```

A hook that subscribes to the `(prefers-reduced-motion: reduce)` media query. Returns a boolean that the component uses to zero out animation delays and suppress the `rb-tl-in` keyframe. Guards against SSR (checks `typeof window === 'undefined'`) and uses optional chaining on `addEventListener` for environments without full MediaQueryList support. The listener is cleaned up on unmount.

### `selectSignificant(events, cap)` (lines 58–87)

This is the most algorithmically interesting piece. It answers the question: given N sorted events and a cap of 9, which 9 should be shown?

**Algorithm (deterministic, no randomness):**

1. Initialize a `Set` of indices to keep. Always add index `0` (first) and `n-1` (last) — the span endpoints a reader expects to bookend the timeline.
2. Walk all events and add any index where `ev.is_pivot === true` — every FIRST SIGNAL / DEPLOY / IMPACT row is kept unconditionally.
3. If `keep.size < cap`, compute `need = cap - keep.size` and fill the remaining budget with evenly-spaced indices using `Math.round((s * (n - 1)) / (need + 1))` for `s = 1..need`. This distributes context rows across the entire window rather than clustering them at one end.
4. Sort the kept indices ascending, then walk them: for each index, record a `gapBefore` flag if the previous kept index is not `idx - 1` (i.e., there are omitted events between the two kept rows).
5. Returns `{ shown: [{ ev, gapBefore, idx }], capped: true }`.

The result is a slice that: (a) always includes the narrative pivots the LLM reasoned around; (b) always spans the full time window (first and last); (c) fills remaining slots evenly so a reader gets a representative sample of the interval, not a front-loaded dump; (d) communicates omissions honestly via the `gapBefore` flag.

When `n <= cap`, every event is returned with `gapBefore: false` and `capped: false`.

### `TimelineBlock({ block, onOpenCitation })` (lines 89–221) — main component

**Props:**
- `block` — the `timeline` block object from the report composer: `{ kind, events[], citations[], title, reason, ... }`.
- `onOpenCitation` — callback `(nodeIdOrRef, ref)` passed down from `ReportView` → `SectionBlock` → here.

**State:**
- `showAll` — boolean, toggles between the capped view and the full event list.

**Derived state (memoized):**

```js
const events = useMemo(
  () => (Array.isArray(block?.events) ? block.events.filter(Boolean) : []),
  [block],
);
```

Null-safe extraction of the events array, filtering out any falsy entries.

```js
const { shown } = useMemo(
  () => (showAll
    ? { shown: events.map((ev, i) => ({ ev, gapBefore: false, idx: i })), capped: false }
    : selectSignificant(events, DEFAULT_CAP)),
  [events, showAll],
);
```

When `showAll` is false, runs `selectSignificant` to get the 9-row deterministic slice. When true, maps all events without gap markers. Both paths are memoized; re-computing only when `events` or `showAll` changes.

**Empty guard (lines 106–113):**
Returns a `rb-tl--empty` div with "No timed events." text rather than rendering a broken list when the block arrives with zero events.

**Row rendering (lines 120–184):**

Each `shown` entry renders as an `<li>` with two sub-divisions:

1. **`rb-tl-rail`** — the 18 px wide vertical spine column (CSS `position: relative`). Contains:
   - `rb-tl-spine` — a 1 px absolute line spanning the full row height (`top:0; bottom:0`) so abutting rows form one unbroken line regardless of row height. The last row's spine is short-stopped at 9 px (`rb-tl-spine--last`) so it does not trail below the final dot.
   - `rb-tl-skip` (conditional) — the `⋮` ellipsis rendered on the spine just above the dot when `gapBefore` is true, communicating "events omitted here" without overloading the row.
   - `rb-tl-dot` — a 9 px circle centered on the spine via `translateX(-50%)` (not a negative-margin size-dependent offset, so a 9 px regular dot and an 11 px pivot dot share the exact same center x — no sub-pixel drift). Colored by `intColor(ev.integration)`. Pivot dots are 11 px and receive a `box-shadow` halo: `0 0 0 4px <color at 0.20 alpha>, 0 0 0 2px var(--canvas)`.

2. **`rb-tl-body`** — the content column. Contains:
   - `rb-tl-meta` — a flex row with the `<time>` date label (monospace, tabular numerals, `rb-mono` class from report.css) and optionally the pivot badge. The badge is integration-colored text on a 12 % alpha tint background (`withAlpha(color, 0.12)`), uppercase, 9.5 px, 700 weight, letter-spaced — visually minimal but legible at a glance.
   - `rb-tl-line` — the event label text (`rb-tl-label`, wraps cleanly with `overflow-wrap: anywhere`) and the `CiteChip` inline citation. On pivot rows the label is promoted to `--ink` color and `font-weight: 500`.
   - `rb-tl-source` — the source integration/stream string (e.g. `github/commits`) in a quiet 2xs size, `--ink-3` color.

**Animation:** Each row has `animation: rb-tl-in var(--dur-3) var(--ease-out) both` with a per-row delay of `Math.min(i * 36ms, 540ms)`. The delay is zeroed when `usePrefersReducedMotion()` returns true, and a `@media (prefers-reduced-motion: reduce)` CSS block sets `animation: none` as a belt-and-suspenders fallback.

**Cap affordance (lines 189–208):**

```js
{events.length > DEFAULT_CAP ? (
  <button type="button" className="rb-tl-more" onClick={() => setShowAll(v => !v)} aria-expanded={showAll}>
    ...
    {isCapped ? `Show all ${events.length} events` : 'Show fewer'}
  </button>
) : null}
```

A chromeless button (no border, no background) styled as `rb-tl-more` — the report's shared quiet interactive-row idiom, matching the accordion/appendix toggles. The chevron SVG rotates 90° when expanded via an inline `transform` transition (suppressed under reduced motion). The label text reports the exact hidden count: `Show all N events` / `Show fewer`. Toggling is pure client state — no additional fetch.

**Footer citations (lines 210–217):**

```js
{citations.length ? (
  <div className="rb-foot">
    <span className="rb-foot-label">Sources</span>
    {citations.map(c => <CiteChip key={c} refId={c} onOpen={onOpenCitation} />)}
  </div>
) : null}
```

Renders the block-level citation list only when citations exist. Each `CiteChip` receives the raw ref ID (e.g. `F7`, `E2`) and the `onOpenCitation` callback. No citation footer is rendered for empty citation arrays.

### CSS (lines 224–399, `<style jsx>`)

Scoped styles via `styled-jsx`. Key layout and visual decisions documented inline in the source:

- **Grid layout:** each row is `grid-template-columns: 18px minmax(0, 1fr)` — a fixed 18 px rail and a fluid body column. `column-gap: var(--s-3)`. This ensures every date, marker, label, cite, and source aligns off one shared left edge.
- **Spine continuity:** `top:0; bottom:0` on `.rb-tl-spine` achieves seamless row-to-row connection at any row height; the last-row rule (`height: 9px`) terminates it cleanly.
- **Dot centering:** `transform: translateX(-50%)` (not margin) shared by all dot sizes keeps the center x pixel-identical regardless of dot diameter.
- **Gap rows:** `.rb-tl-row--gap` adds `padding-top: var(--s-3)` so the `⋮` skip marker has breathing room.
- **Pivot label:** 9.5 px / 700 weight / 0.06em letter-spacing / uppercase / `border-radius: var(--r-xs)` — intentionally minimal, uses color-and-tint-only for visual identity.
- **Cap toggle:** matches the report's `report-appendix-toggle` idiom (no chrome, hover changes `--ink-3` → `--ink`, focus-visible uses `var(--ring)`).
- **Animation:** `@keyframes rb-tl-in` fades in from `opacity:0; translateY(6px)` to `opacity:1; translateY(0)`. Per-row stagger is 36 ms, capped at 540 ms.

---

## Data in → Data out

### Input (`block` prop)

```json
{
  "kind": "timeline",
  "id": "timeline_events",
  "title": "Incident timeline",
  "events": [
    {
      "id": "<signal-id>",
      "time": "<ISO8601>",
      "date_label": "Jun 3, 2:14 AM",
      "source": "github/commits",
      "label": "cart bug fix — promo code path",
      "ref": "F7",
      "integration": "github",
      "is_pivot": true,
      "pivot": "change",
      "pivot_roles": ["change"]
    },
    ...
  ],
  "citations": ["F7", "F12", "E2"],
  "pivots": [...],
  "span": { "from": "...", "to": "...", "count": 14 },
  "confidence": 0.72
}
```

All `events` rows are pre-sorted oldest-to-newest by `brain/read/report/blocks/timeline.py`. Only rows with a parseable `time` field are included (untimed entity/agent rows are excluded by the backend gate).

### Output (rendered UI)

- A vertical spine-and-dot timeline list (`<ol class="rb-tl-list">`). Default: up to 9 rows (pivots + evenly-spaced context), each with: monospace date, optional integration-colored pivot badge, event label, inline `CiteChip` citation handle, and quiet source provenance line.
- A `⋮` marker on the spine above any row that follows an omitted gap.
- A "Show all N events" / "Show fewer" toggle button when event count exceeds 9.
- A footer "Sources" row of `CiteChip` handles when the block carries citations.
- Empty state: "No timed events." in muted text.

### `onOpenCitation` callback output

When a `CiteChip` is clicked, `onOpenCitation(nodeId || ref, ref)` fires, which in the parent chain opens a `CitationDetailPanel` showing the KG node's full signal text, source payload, and provenance.

---

## The moat

**Pivots are grounded, never inferred.** The three pivot roles (`first_signal`, `change`, `impact`) are assigned by `brain/read/report/blocks/timeline.py` by tracing directly to fields of the investigation result: the earliest timed event, the first event from `result.integration_plan.change_tools`, and the first event whose id appears in `result.events.sample_failures` (or whose integration is in `error_tools`). No LLM invented these labels. The frontend simply respects the `is_pivot`/`pivot` flags it receives — it cannot hallucinate a deploy event or an impact marker that the evidence does not support.

**Deterministic capping that preserves narrative structure.** The `selectSignificant` function guarantees pivot rows always survive the 9-row cap without any randomness: it seeds the `keep` set with all `is_pivot` rows and the endpoints, then fills remaining slots with evenly-spaced indices computed by integer rounding. The same event list always produces the same 9-row view. This matters because the pivots are the causal story — hiding a deploy event or the first-signal row would silently corrupt the narrative a PM reads.

**Gap honesty.** When rows are omitted, the component renders a visible `⋮` ellipsis on the spine at the exact position of the gap, not hidden compression. The "Show all N events" label reports the precise hidden count. A competitor that paginates or silently truncates loses the reader's trust the moment they notice the count is wrong.

**Integration color identity.** Each timeline dot and pivot badge is colored by `intColor(integration)` — a golden-angle HSL spread (137.508° step) across the 18 registered integrations. A reader can identify that a DEPLOY came from `github` and the IMPACT came from `sentry` at a glance, across every section of the report, because the color palette is shared with the KG graph explorer and all chart blocks. A generic timeline renderer has no such cross-section color contract.

**Markdown-clean labels.** `cleanLabel` (the JS twin of `backend casefile.strip_md`) strips LLM-generated markdown from event labels before rendering. Without this, labels like `**cart bug fix**` would render asterisks as literal characters — a known failure mode documented as "the letters not complete bug" in the KG graph explorer notes. The function is the same regex set used across the graph explorer, chart axes, and report prose, ensuring no stray markdown reaches any visible surface.

**Accessibility and reduced motion.** The component subscribes to `prefers-reduced-motion` via a proper media query listener (not a static SSR flag) and zeros out all stagger delays and the entrance keyframe. The toggle button uses `aria-expanded`, cite chips are keyboard-navigable (`tabIndex`, `onKeyDown` for Enter/Space), and the `<time>` element carries semantic meaning for screen readers.

**Cost and scale.** The component renders entirely from props delivered over the investigation SSE stream — no secondary fetches, no re-computation of event data at render time. The `selectSignificant` and `useMemo` dependencies are minimal. Expanding to "Show all" is a pure state flip, not a server round-trip.

---

## Website angle

- **"Every deploy, every failure, every signal — one timeline, zero guesswork."** The FIRST SIGNAL / DEPLOY / IMPACT pivots are derived directly from your real tools (GitHub commits, Sentry errors, etc.) and marked on the timeline automatically. The product shows what happened when across 18 integrations — a PM never has to stitch together a timeline by hand.
- **"The timeline only shows what it can prove."** Each event carries a clickable citation handle (`[F7]`, `[E2]`) that opens the exact KG node, source payload, and text span the event was drawn from. No inferred rows, no fabricated timestamps — every dot on the spine traces back to a real record.
- **"Smart capping, honest gaps."** When an investigation surfaces dozens of events, Atmos shows the pivotal slice first — always including the deploy and the first failure — and tells you exactly how many rows are hidden. A single click expands to the full chronology with no reload.
