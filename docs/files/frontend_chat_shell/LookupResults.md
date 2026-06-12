# LookupResults.js — Grouped, clickable record browser for the data-lookup route

**Location:** `frontend/components/LookupResults.js` · **Subsystem:** Frontend · Chat Shell & Chrome · **~64 lines** (+ `LookupResults.css` ~146 lines) · **Process:** Next.js frontend (browser, React 19, `'use client'`)

---

## What it is

`LookupResults` is the purpose-built UI surface for the `lookup` route in the RJR (Recall → Jury → Reason) engine. When the R0 router classifies a chat query as a data-lookup (e.g. "show me failed stripe charges from last week" rather than "why are checkouts dropping?"), the backend returns a structured `result` object with records grouped by integration. This component renders those groups as a compact, scannable, Apple-list-style panel — one section per integration, one clickable row per record — that appears inline inside the chat message, directly above the prose answer. Clicking any row delegates to the same citation/node-detail panel used by the deep Investigator, so the PM can drill into the underlying KG signal without leaving the chat.

---

## Where it sits

### Upstream (what produces its data)

- **`brain/read/lookup_agent.py`** (system python3, pure read) builds the `result` object. The `_hit()` helper shapes each record: `{id, label, score, integration, stream, external_id, timestamp}`. The `_group()` function buckets records by `integration`, sorted descending by count. The final result payload is `{route: "lookup", answer, hits, groups, total, integration_counts}`. Groups contain `{integration, count, records[]}`.
- **`/api/investigate` SSE endpoint** (FastAPI `.venv`, `server.py`) streams SSE events including `answer_ready` and `final`. The `final` event carries `result` which is stored on the message's `investigation.result`.

### Downstream (what this component calls)

- **`onOpenRecord` prop callback** — on row click, passes `{id: r.external_id || r.id, claim: r.label, node_id: r.id, timestamp: r.timestamp}` up to `Message.js`, which forwards it to `onOpenCitation` in `page.js`. This opens the existing citation / KG-node detail panel (the same panel used by investigation citations), so the lookup record becomes a first-class drillable item.

### Mount point

`Message.js` renders `LookupResults` conditionally:

```js
{isRjr && message.investigation?.result?.route === 'lookup' && (
  <LookupResults
    result={message.investigation.result}
    onOpenRecord={(r) => onOpenCitation?.({
      id: r.external_id || r.id, claim: r.label, node_id: r.id, timestamp: r.timestamp,
    })}
  />
)}
```

It is placed between the `RjrThinking` stage-timeline block and the prose answer block (`InvestigationAnswer`), so the record list precedes the LLM-generated summary in reading order.

---

## Code walkthrough

### `fmtDate(ts)` — timestamp formatter (lines 5–12)

```js
function fmtDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}
```

Accepts any JS-parseable timestamp string or number. Formats it to locale-aware short form (e.g. "Jun 10, 2026") using `toLocaleDateString` with `month: 'short'`. Silently swallows any parse error — a missing or malformed timestamp produces an empty string rather than an exception or a broken `Invalid Date` string. This is important because `timestamp` is optional on lookup records; structured signals (route S) may not carry an event clock in `structured_fields`.

### `LookupResults({ result, onOpenRecord })` — default export (lines 16–64)

The single exported component. Takes two props:

| Prop | Type | Contract |
|---|---|---|
| `result` | object | The lookup result payload from the RJR engine. Must have `result.groups[]` and `result.total`. |
| `onOpenRecord` | function (optional) | Callback fired with the record object when a row is clicked. |

**Null guard (line 17–19):**

```js
const groups = result?.groups || [];
const total = result?.total || 0;
if (!groups.length) return null;
```

Returns `null` (renders nothing) if `groups` is empty. This is the defensive case for aggregate-only lookup results (count/breakdown/classify tools) where the backend returns `{records: [], groups: []}` with `total: N` — those results carry an `_answer` prose string but no row-level data to display, so the panel is suppressed entirely and only the prose answer is shown.

**Header area (lines 25–30):**

```js
<span className="lr-head-label">
  {total} record{total === 1 ? '' : 's'} across {tools} tool{tools === 1 ? '' : 's'}
</span>
{shown < total && <span className="lr-head-shown">{shown} shown</span>}
```

`tools` = `groups.length` (number of distinct integrations represented). `shown` = sum of `g.records.length` across all groups — the number actually rendered. The backend may return a truncated page of records (e.g. top 20 of 142 hits) while `total` reflects the true corpus count. When `shown < total`, a secondary "N shown" badge appears with a CSS `::before` dot separator, communicating clearly that the list is a sample not an exhaustive set.

**Per-integration group sections (lines 32–59):**

```js
{groups.map((g) => (
  <section key={g.integration} className="lr-group">
    <header className="lr-group-head">
      <span className="lr-int">{g.integration}</span>
      <span className="lr-count">{n < g.count ? `${n} of ${g.count}` : g.count}</span>
    </header>
    {(g.records || []).map((r) => { ... })}
  </section>
))}
```

Each group section uses `g.integration` as the React `key` (integrations are unique identifiers in the result). The group header shows:
- `g.integration` — the integration name (`stripe`, `mixpanel`, etc.) rendered uppercase via CSS (`text-transform: uppercase; letter-spacing: 0.06em`).
- Count label: `"N of M"` if the group shows fewer records than `g.count`, or just `g.count` if fully displayed. `g.count` is the backend's true count for that integration, which may exceed `g.records.length` when records were truncated at the search layer.

**Row buttons (lines 40–55):**

```js
<button
  key={r.id}
  type="button"
  className="lr-row"
  style={{ '--lr-i': Math.min(i, 18) }}
  onClick={() => onOpenRecord?.(r)}
  title={r.label}
>
  {r.external_id && <span className="lr-ext">{r.external_id}</span>}
  <span className="lr-label">{r.label}</span>
  {r.timestamp && <span className="lr-date">{fmtDate(r.timestamp)}</span>}
  <svg className="ic lr-chev" aria-hidden="true"><use href="#i-chev-right" /></svg>
</button>
```

Each record is a `<button>` (not an anchor) — correct semantic choice for an action that opens a panel rather than navigating. Key details:

- **`--lr-i` CSS custom property** — a per-row stagger index, capped at 18, driving the `animation-delay: calc(var(--lr-i, 0) * 22ms)` in CSS. Every row fades up with a staggered entrance (22 ms × row position), creating a cascade reveal. The cap at 18 prevents the tail rows of a long list from delaying beyond 396 ms — beyond that the animation would feel broken rather than polished.
- **`r.external_id`** — optional leading monospace identifier (e.g. a Stripe charge ID `ch_...` or a Jira ticket `AT-123`). Rendered in `font-family: var(--font-mono)` at 38% max-width with ellipsis. Only shown when present.
- **`r.label`** — the primary readable label, generated by the lookup agent from `normalized_text` or structured-field summaries. Flex `1`, truncated with ellipsis.
- **`r.timestamp`** — optional trailing date in `fmtDate()` format. `font-variant-numeric: tabular-nums` keeps dates pixel-aligned across rows.
- **Chevron icon** — `opacity: 0` at rest; transitions to `opacity: 1` + `translateX(0)` on `:hover`/`:focus-visible` via CSS. The CSS comment explicitly names this an "Apple disclosure cue" — it appears only when the row is interactive-targeted, avoiding clutter.
- **`onOpenRecord?.(r)`** — optional-chained, so the component is safe to render even without a callback (e.g. in a test harness or a context where node-detail is unavailable).

**Row-index tracking (lines 41–42):**

```js
let rowIndex = 0;
...
const i = rowIndex++;
```

A single mutable counter defined outside the `groups.map` loop, incremented inside the `records.map` loop. This gives each row a globally sequential index across all integration groups — so the stagger animation runs continuously across group boundaries rather than resetting to 0 for each integration's first row.

---

## Data in → Data out

### Input props

| Prop / Field | Type | Source |
|---|---|---|
| `result.groups[]` | Array | Built by `lookup_agent._group()` — records bucketed by `integration`, sorted desc by count |
| `result.groups[i].integration` | string | Integration name (e.g. `"stripe"`, `"mixpanel"`) |
| `result.groups[i].count` | number | True backend count for this integration (may exceed `records.length`) |
| `result.groups[i].records[]` | Array | Truncated page of record objects for this group |
| `result.total` | number | Total matching records across all integrations |
| `r.id` | string | KG signal node ID (React key + `node_id` for citation panel) |
| `r.external_id` | string \| undefined | Human-readable integration-native ID (charge ID, ticket key, signal prefix) |
| `r.label` | string | Readable description, ≤80 chars, from `normalized_text` or structured fields |
| `r.timestamp` | string \| undefined | ISO timestamp if available from `structured_fields` |
| `onOpenRecord` | function | Callback — called with the full record `r` on row click |

### Output

The component renders a self-contained `<div class="lookup-results">` DOM subtree. No state mutation, no network calls, no side effects beyond the `onOpenRecord` callback. The rendered panel communicates:
- Total record count + how many integrations matched.
- Whether the displayed rows are a truncated sample.
- One row per record with: integration-native ID (monospace), human label, date.
- On row click: fires `onOpenRecord(r)` → caller constructs `{id, claim, node_id, timestamp}` → opens the KG citation/node-detail panel.

---

## The moat

**1. Lookup is a distinct read route, not a degraded investigation.** The R0 router deliberately classifies factual data queries ("show me failed charges", "list open issues") away from the expensive R4–R11 investigation pipeline and into a fast evidence-tool path (`lookup_agent.py`). `LookupResults` is the purpose-built renderer for that route — it makes the distinction visible in the UI. A chat system with a single inference path either over-invests compute on simple lookups (slow + costly) or under-delivers on "why" questions (shallow answers). This component is the proof that both paths exist and are rendered correctly.

**2. Records carry provenance back to the KG.** Every row's click handler passes `node_id: r.id` (the KG signal node ID), which opens the same citation/node-detail panel used by the deep Investigator. The PM can tap a stripe charge row and see its full KG context: normalized text, structured fields, which entities it mentions, which topics it belongs to. This is only possible because the lookup result was built from `signal_clean` rows that were already written into the graph with full provenance — not a parallel query over raw data.

**3. Honest display of truncation.** The `shown < total` badge and the per-group `"N of M"` count communicate clearly when the frontend is showing a subset of the backend's true match count. Hiding truncation is a common source of PM confusion ("I see 12 charges but the AI said 53 — which is right?"). This component makes the accounting transparent at a glance.

**4. Cross-integration grouping is structurally enforced.** The backend `_group()` function buckets records by `integration`; this component renders those buckets as distinct visual sections. A PM asking "show me open incidents" gets one section per tool (sentry, datadog, jira, linear) — the cross-tool nature of the answer is made legible. This is a direct UI manifestation of the product's core capability (18-integration unified view) rather than a flat undifferentiated list.

**5. Zero-cost fast path.** The lookup route uses the evidence-tool belt (`evidence_tools.py`) — deterministic SQL over `signal_clean` with receipt-carrying filter recipes. No LLM call per record, no embedding scan, no graph traversal. `LookupResults` renders the output of that cheap path. The component itself is pure, stateless JSX — no fetch, no useEffect, no additional compute. The entire lookup → render round-trip is the cheapest path through the system, by design.

---

## Website angle

- **"Ask a question, get records — not just a paragraph."** Atmos answers both "why is X happening?" (deep investigation) and "show me X records" (instant data lookup) in the same chat interface. The lookup route returns a grouped, scannable record list across every connected tool — one panel, 18 integrations, no dashboard-hopping.

- **"Every record is a doorway."** Clicking any row in a lookup result opens the same KG node-detail panel as a cited investigation fact — you see the raw signal, its resolved entities, which topic it belongs to, and its provenance chain. Lookup is not a search result; it is an entry point into the knowledge graph.

- **"Honest counts, always."** When the backend finds 142 matching records but returns a top-20 page, the UI says "20 of 142 shown" — and within each integration group, the true count is displayed separately. No silent truncation, no inflated totals.
