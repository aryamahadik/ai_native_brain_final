# Timeline.js — Router chain-of-thought + route decision rail

**`frontend/components/Timeline.js`** · subsystem: Frontend · Chat Shell & Chrome · ~134 lines · Next.js frontend (browser, React 19, `'use client'`)

---

## What it is

Timeline.js is the live "pre-answer" display shown in the chat window while the Investigator router
is deciding what to do with a user message — before the full investigation timeline or chat answer
arrives. It renders two sequential steps as a quiet vertical rail: first the router's raw
chain-of-thought reasoning (streamed token by token), then a resolved "Route" row that names which
engine was chosen (`atmos_investigation`, `integration_lookup`, `chit_chat`, or `web_search`),
which tools and integrations are involved, and the router's own plain-English reason. It also
renders a `ConnectBanner` warning when required integrations are not yet connected, with a "Skip &
continue" escape hatch. For the product, this gives users an auditable window into exactly how the
AI decided to answer their question — before the answer itself arrives.

---

## Where it sits

**Upstream — what feeds it:**

- `app/page.js` (the main chat shell) holds two React state variables `cotText: string` and
  `routeInfo: object` that drive Timeline's props. These are populated as the SSE stream from
  `POST /api/investigate` delivers router events:
  - `cotText` accumulates the router's `reasoning_content` tokens (the gpt-oss-120b live inner
    monologue) via `setCotText`.
  - `routeInfo` is set once the route decision event arrives, carrying `route`, `tools`,
    `integrations`, and `reason`.
- Timeline is mounted at line 896 of `page.js` inside the condition
  `(isThinking || isPaused) && !isStreaming && !liveInv` — meaning it is visible only during the
  pre-route window: after the user sends a message but before the full investigation stage cascade
  (`liveInv`) begins.
- `app/page.js` resets `cotText` and `routeInfo` to `('')` / `(null)` in `resetTransientUI()` at
  the start of every new turn (line 364–365).

**Also used in `Message.js` (historical view):**

- `Message.js` renders a collapsed `<InlineInvestigation>` toggle on completed assistant messages
  that have a stored `investigation.cotText` or `investigation.route`. When expanded, it mounts
  `<Timeline cotStreaming={false} ...>` with the same props to replay the routing summary
  from the saved message object (line 182–185). This makes the router's reasoning permanently
  accessible for every past investigation in the thread.

**Downstream — what it renders:**

- Timeline is a pure presentational component; it writes nothing to state, triggers no API calls,
  and holds no refs. Its only callback prop is `onSkipConnects` (passed through to
  `ConnectBanner`), which calls back into `page.js` to continue an investigation that was paused
  waiting for integration connections.

**CSS:** `./Timeline.css` (co-located; imported unconditionally at the top of the file).

---

## Code walkthrough

### Module-level constants

```js
const ROUTE_META = {
  chit_chat:            { label: 'Chit-chat',               kind: 'thought',  tagKind: 'muted'  },
  integration_lookup:   { label: 'Integration data lookup', kind: 'records',  tagKind: 'active' },
  atmos_investigation:  { label: 'Atmos investigation',     kind: 'atmos',    tagKind: 'active' },
  web_search:           { label: 'Web search',              kind: 'web',      tagKind: 'active' },
};
```

Maps each possible router decision string to a display label, an icon `kind`, and a CSS tag variant
(`muted` for chit-chat, `active` for all data/intelligence routes). Any unrecognized route string
falls back to `{ label: routeInfo.route, kind: 'thought', tagKind: 'muted' }`.

```js
const TOOL_LABEL = {
  integration_lookup: 'integration lookup',
  atmos_investigation: 'KG investigation',
  web_search: 'web search',
};
```

Human-readable labels for the tool badges shown in the route row. If a tool name is not in the
map, the raw string is shown unchanged.

```js
const KIND_SPRITE = {
  thought: 'i-spark',
  web:     'i-globe',
  records: 'i-db',
  check:   'i-check',
};
```

Maps icon kind strings to SVG sprite `<use>` IDs. The `atmos` kind is deliberately absent —
see the `Icon` component below for why.

---

### `Icon({ kind, status })` — node glyph renderer

Renders the left-gutter node for each timeline row. Accepts two props:

- `kind`: one of `'thought'`, `'web'`, `'records'`, `'atmos'`, `'check'` — determines the icon
  and its color class.
- `status`: `'running'`, `'done'`, `'idle'`, `'error'`, `'skipped'` — determines the animation
  state.

**Logic (in order):**

1. **`status === 'running'`** → returns `<span className="tl-icon tl-spinner" />`: a CSS-only
   ring spinner (`border-top-color: var(--accent); animation: spin 0.7s linear infinite`). No
   SVG needed; the animation communicates "in progress" without any icon shape.

2. **`kind === 'atmos'`** → returns a bespoke inline SVG: a solid dot (the KG node) surrounded by
   two counter-rotated ellipses at ±60° (an orbit / molecule glyph). This is intentionally
   hand-crafted because no generic sprite (`i-db`, `i-globe`, etc.) conveys the "knowledge graph
   traversal" meaning. The opacity values (0.75, 0.5) give the two rings a depth hierarchy.

3. **Sprite lookup** → `KIND_SPRITE[kind]` — if found, renders `<svg><use href={`#${spriteId}`}/></svg>`
   referring to the global sprite sheet. If `kind` is unknown (no entry in `KIND_SPRITE` and not
   `'atmos'`), falls back to `<span className="tl-dot" />`: a plain 7px idle circle with a border.

CSS state classes follow the pattern `tl-icon--${kind} tl-icon--${status}`. Active-route icons
(`web`, `records`, `atmos`) get `color: var(--accent)` when done, plus a `box-shadow: 0 0 0 3px
var(--accent-weak)` halo — the "landed" visual confirmation. Thought/idle icons stay in `var(--ink-3)`.

---

### `ConnectBanner({ prompts, onSkip, isPaused })` — integration gate banner

Renders a warning panel above the timeline rows when the investigation requires integrations that
are not yet connected.

- Returns `null` if `prompts` is empty or missing.
- Renders a card with `border-left: 2px solid var(--warning)` (amber).
- **Title** switches between `'Investigation paused — integrations required'` (when `isPaused`)
  and `'Some integrations not connected'` (when merely informational).
- **Chips** — one `<span className="tl-connect-chip">` per prompt object. Each chip shows
  `p.name` (the integration slug) and, if present, `p.reason` (a sub-label explaining why that
  integration is needed, in smaller `var(--ink-3)` text).
- **Skip button** — rendered only when `onSkip` is provided. Clicking calls `onSkip()`, which
  wires back to `page.js` to continue the investigation with whatever data is available.

Currently `page.js` always passes `connectPrompts={[]}` (line 896), so the banner is structurally
present but does not render in the current deployment. The props interface is fully wired for when
real integration-pausing logic is plumbed through.

---

### `cleanCot(text)` — trailing-route-line stripper

```js
function cleanCot(text) {
  return (text || '').replace(/\n?ROUTE:[^\n]*$/i, '').trimEnd();
}
```

The gpt-oss-120b router appends a literal `ROUTE: <decision>` line at the end of its reasoning
output (e.g. `ROUTE: atmos_investigation`). This line is the machine-readable routing decision
that `page.js` parses into the structured `routeInfo` object and renders separately as the Route
row. `cleanCot` strips it from the prose so it does not appear twice — once in the CoT body and
once in the Route node. The regex anchors to end-of-string (`$`) and is case-insensitive.

---

### `Timeline({ cotText, cotStreaming, routeInfo, connectPrompts, onSkipConnects, isPaused })` — main export

Default export. Props:

| prop | type | default | meaning |
|---|---|---|---|
| `cotText` | `string` | `''` | Raw reasoning text from the router's `reasoning_content` stream. May contain a trailing `ROUTE:` line. |
| `cotStreaming` | `bool` | `false` | `true` while tokens are still arriving; triggers the running spinner on the CoT node. |
| `routeInfo` | `object\|null` | `null` | Structured route decision: `{ route, tools[], integrations[], reason }`. |
| `connectPrompts` | `array` | `[]` | List of `{ name, reason }` objects for required but missing integrations. |
| `onSkipConnects` | `fn\|null` | `null` | Callback for the "Skip & continue" button. |
| `isPaused` | `bool` | `false` | When `true`, changes the banner title and applies `tl-connect--paused` class. |

**Render flow:**

```js
const cot = cleanCot(cotText);
const lines = cot.split('\n').map((l) => l.trim()).filter(Boolean);
const hasAnything = cotText || routeInfo;
```

1. Strip the `ROUTE:` trailer from the raw text.
2. Split into non-empty, whitespace-trimmed lines for paragraph rendering.
3. `hasAnything` determines whether to show the idle state or real content.

**Idle / pre-data state (`!hasAnything`):**
Renders a single `tl-row--running` row with a spinner and the label `"Thinking…"`. This is what
the user sees in the window between pressing send and the first reasoning token arriving.

**CoT row (when `cotText` is present):**

```jsx
<div className={`tl-row tl-row--${cotStreaming ? 'running' : 'done'}`}>
  <div className="tl-gutter">
    <Icon kind="thought" status={cotStreaming ? 'running' : 'done'} />
    {routeInfo && <span className="tl-line" />}   {/* hairline rail to next row */}
  </div>
  <div className="tl-body">
    <div className="tl-header"><span className="tl-label">Chain of thought</span></div>
    {lines.length > 0 && (
      <div className="tl-cot-body">
        {lines.map((l, i) => <p key={i} className="tl-cot-para">{l}</p>)}
      </div>
    )}
  </div>
</div>
```

- Row state class (`running`/`done`) controls label colour: running = `var(--ink-2)` (subdued),
  done = `var(--ink)` (full weight).
- The `tl-line` hairline connector is rendered **only** when `routeInfo` is also present, so the
  visual rail thread exists only when there is a second row to connect to.
- Each paragraph line animates in with `tlStep` (opacity 0→1 + translateY 4px→0) and staggered
  delays: nth-child(2) = 0.03s, nth-child(3) = 0.06s, nth-child(4) = 0.09s, nth-child(≥5) = 0.12s.

**Route row (when `routeInfo` is present):**

```jsx
const meta = ROUTE_META[routeInfo.route] || { label: routeInfo.route, kind: 'thought', tagKind: 'muted' };
// ...
<span className="tl-label">Route — {meta.label}</span>
{(routeInfo.tools || []).map((t) => (
  <span key={t} className={`tl-tag tl-tag--${meta.tagKind}`}>{TOOL_LABEL[t] || t}</span>
))}
{(routeInfo.tools || []).length === 0 && <span className="tl-tag tl-tag--muted">no tools</span>}
// ...
{(routeInfo.integrations || []).length > 0 && (
  <div className="tl-int-row">
    {routeInfo.integrations.map((s) => <span key={s} className="tl-int-chip">{s}</span>)}
  </div>
)}
{routeInfo.reason && <div className="tl-sublabel">{routeInfo.reason}</div>}
```

- Row is always `tl-row--done` (the route decision is final by the time it renders).
- `meta.kind` drives both the icon (via `Icon`) and the tag colour: `tagKind: 'active'` → accent
  background/colour badge for investigation/lookup/search routes; `tagKind: 'muted'` → grey for
  chit-chat / unknown.
- Tools render as individual uppercase pill badges, one per tool string.
- Integrations render as monospace chips in `var(--font-mono)` and lowercase — visually scannable
  slug list (e.g. `stripe`, `jira`, `mixpanel`).
- `routeInfo.reason` is the router's plain-English justification shown as smaller `var(--ink-3)` sub-label.
- Route row trails the CoT row with `animation-delay: 0.06s` (CSS `tl-row + tl-row` rule), giving
  a staggered reveal.

---

## Data in → Data out

**Inputs (props):**

| prop | source | shape |
|---|---|---|
| `cotText` | `page.js` `cotText` state, set from `reasoning_content` tokens in the SSE stream | raw string, may end with `\nROUTE: <decision>` |
| `cotStreaming` | `page.js` `isThinking` state | boolean |
| `routeInfo` | `page.js` `routeInfo` state, set from the SSE router event | `{ route: string, tools: string[], integrations: string[], reason: string }` or `null` |
| `connectPrompts` | `page.js` (currently always `[]`) | `Array<{ name: string, reason?: string }>` |
| `onSkipConnects` | `page.js` callback | function or null |
| `isPaused` | `page.js` `isPaused` state | boolean |

**Outputs:**

Timeline is pure render. It produces no state changes, no API calls, and no side effects. Output
is a React subtree (`<div className="tl-container">`) containing:

- Zero or one `ConnectBanner` (conditional on `connectPrompts`).
- One or two `.tl-row` divs: a CoT row (with the streamed reasoning paragraphs) and/or a Route
  row (with the decision, tool badges, integration chips, and reason sub-label).
- The `onSkipConnects` callback is the sole output channel, invoked if the user clicks "Skip &
  continue".

**In `Message.js` historical mode:** same prop shapes, `cotStreaming={false}`, `cotText` and route
fields sourced from `message.investigation` (the persisted investigation result object stored on
completed assistant messages).

---

## The moat

**Transparent AI routing as a trust layer.** Most AI chat products hide routing decisions entirely.
Timeline surfaces the router's real chain-of-thought — the exact tokens gpt-oss-120b emitted while
deciding whether the question is a chit-chat, a data lookup, or a full KG investigation — as a
first-class UI artifact. This makes the system auditable: a PM who asks "why did this route to a
lookup and not an investigation?" can read the router's own words. A competitor copying the UI
without the backend reasoning layer (R0 in the RJR algorithm, which emits structured `routeInfo`
and live `reasoning_content` via the SSE stream) gets an empty timeline.

**Route-decision permanence.** Because `Message.js` stores and re-renders Timeline from the
investigation's persisted `cotText` and `route` fields, the routing rationale survives thread
navigation. Every past answer in the thread carries a collapsible "Chain of thought / Route" toggle
showing exactly how that message was handled. This is not cosmetic — it closes an entire class of
PM confusion where a follow-up routes differently from the first question, and the user has no way
to understand why.

**Integration scope visibility.** The `routeInfo.integrations` array names exactly which of the 18
SaaS integrations the router decided to pull data from. Rendering these as monospace chips makes
the answer's data provenance visible before the answer itself arrives — the user knows the system
is going to stripe + jira, not guessing from 18 tools blindly.

**`cleanCot` as grounding hygiene.** The `ROUTE: <decision>` marker is a machine-readable tag that
the backend needs to emit for structured parsing. Without `cleanCot`, it leaks raw into the
reasoning prose, exposing implementation internals. The regex strip is a deliberate seam between
the structured decision path and the user-facing narrative.

**Reduced-motion respect.** All animations (`tlStep`, `spin`) are disabled under
`prefers-reduced-motion: reduce`. This is correct accessibility practice and signals engineering
maturity — a signal that the system is built for real PM workloads, not a demo.

---

## Website angle

- **"See how the AI thinks, not just what it says"** — Timeline shows the router's real chain-of-thought and routing decision before the answer arrives. Every investigation answer in the thread carries a permanent, collapsible audit trail of how the AI decided to answer that exact question.
- **"Data provenance before the answer"** — the integration chips name exactly which tools (stripe, jira, mixpanel…) the system queried. Users know where the answer is coming from before they read a word of it — a concrete trust signal no generic chatbot interface provides.
- **"45-60 second investigations, with live transparency"** — the spinner + streaming CoT paragraphs give users real-time confidence the system is working, not hung, while the deep KG traversal runs. Staggered paragraph reveal and the animated route node land the decision with weight when it arrives.
