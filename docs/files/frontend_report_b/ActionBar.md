# ActionBar.js — Tiered "Next steps" button strip for the report

**Location:** `frontend/components/report/blocks/ActionBar.js` · **Subsystem:** Frontend · Report Renderer B (timeline, actions, ruled-out, caveats, coverage, prose) · **~320 lines** · **Process:** Next.js frontend (browser, React 19 client component)

---

## What it is

ActionBar is the "Next steps" block rendered at the bottom of the LLM-composed investigation report. It takes a list of `Action` objects produced deterministically by the backend (`brain/read/report/actions.py`) and renders them as a visually tiered button strip — primary (accent fill), secondary (quiet outline), tertiary (ghost), and danger (red, 2-click confirm). Every button in this build is a grounded-but-not-yet-wired stub: clicking shows a brief inline note rather than executing a real API call, so the PM sees actionable next steps without a broken flow. Citation chips attached to the block are also rendered, linking back into the report's evidence panel via `CiteChip`.

---

## Where it sits

**Upstream — registered in `ReportView.js`:**
```js
const REGISTRY = {
  ...
  actions: ActionBar,
  ...
};
```
`ReportView` maps every block's `kind` field to its renderer; when the composer emits a block with `kind: "actions"`, `ReportView` instantiates `ActionBar` passing `{ block, onOpenCitation }`. The `block` payload originates from `brain/read/report/sections.py` line 364:
```python
blocks=[C.block("actions-list", "actions", title="Next steps",
                actions=primary_actions, layer=layer_for("actions"))]
```
Those `primary_actions` are produced by `brain/read/report/actions.py → build_actions(result)`, which reads `result.integration_plan`, `result.timeline`, `result.evidence_chain`, and `result.subgraph` to emit grounded, scoped `Action` dicts via `contract.action()`.

**Downstream:**
- Renders `ActionButton` per action — pure local React state, no callbacks upstream other than `onOpenCitation`.
- Renders `CiteChip` for each `block.citations` ref, which calls `onOpenCitation(nodeId, refId)` → parent's `CitationDetailPanel`.
- `ActionBarStyles` injects a single scoped `<style>` tag (co-located, idempotent).

**No DB reads, no API calls, no writes.** The component is purely presentational over the block payload it receives.

---

## Code walkthrough

### Module-level constants

#### `ICON_MAP` (lines 23–46)
A flat string→string lookup that normalises every semantic icon name an LLM or builder might emit to the small sprite vocabulary the app actually ships:

```js
const ICON_MAP = {
  ticket: 'message',
  download: 'download',
  export: 'download',
  share: 'share',
  rollback: 'warn',
  revert: 'warn',
  delete: 'trash',
  ...
};
```

Semantically aliases: `ticket→message`, `export→download`, `rollback/revert→warn`, `delete/trash→trash`, `open/external→external`, `add/create→plus`. This is the client-side defence against icon fragmentation — a backend that emits `"icon": "export"` and one that emits `"icon": "download"` produce the same sprite reference.

#### `TIER_ORDER` (line 62)
```js
const TIER_ORDER = { primary: 0, secondary: 1, tertiary: 2, danger: 3 };
```
Defines the canonical left-to-right render weight for action tiers. Used by the stable-sort in `ActionBar`.

---

### `iconFor(name)` (lines 48–52)
```js
function iconFor(name) {
  if (!name) return 'bolt';
  const key = String(name).toLowerCase();
  return ICON_MAP[key] || (key.startsWith('i-') ? key.slice(2) : 'bolt');
}
```
Resolves an icon name to a sprite symbol id:
1. Missing/null name → fallback `'bolt'` (always a valid glyph, never a broken `<use>`).
2. Lowercases the input and does a dictionary lookup in `ICON_MAP`.
3. If not in the map: strips a leading `'i-'` prefix if present (allows direct `i-foo` passthrough); otherwise falls back to `'bolt'`.

The fallback chain guarantees no unknown string ever produces a broken icon slot — a visible "bolt" glyph is the worst case.

---

### `tierClass(kind)` (lines 54–59)
```js
function tierClass(kind) {
  if (kind === 'primary')   return 'rb-act--primary';
  if (kind === 'danger')    return 'rb-act--danger';
  if (kind === 'tertiary')  return 'rb-act--tertiary';
  return 'rb-act--secondary';
}
```
Maps a tier string to the corresponding BEM modifier. All unrecognised or missing `kind` values fall through to `'rb-act--secondary'` — safe, quiet default.

---

### `Icon({ name })` (lines 64–71)
A thin wrapper that calls `iconFor(name)` and renders an SVG `<use>` reference:
```jsx
<svg className="rb-act-ic" aria-hidden="true">
  <use href={`#i-${sym}`} />
</svg>
```
`aria-hidden="true"` keeps the SVG out of the accessibility tree; the button's visible label carries the semantics.

---

### `ActionButton({ action })` (lines 73–133)
The per-action interactive unit. Two pieces of local state:

```js
const [notified, setNotified] = useState(false);  // "Not wired" note visible
const [armed,    setArmed]    = useState(false);   // danger button pre-confirm
```

**`fire()` callback (lines 83–89):**
```js
const fire = useCallback(() => {
  setNotified(true);
  setArmed(false);
  const t = setTimeout(() => setNotified(false), 2400);
  return () => clearTimeout(t);
}, []);
```
Pure stub. Sets `notified` for 2,400 ms then clears, showing the inline `"Not wired in this build"` note. Clears `armed` so a danger button resets after "firing".

**`onClick` callback (lines 91–109) — the 2-click confirm flow for danger actions:**
```js
const onClick = useCallback(() => {
  if (danger && !armed) {
    const ok =
      typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm(`${label}?\n\nThis is a preview...`)
        : false;
    if (ok) {
      fire();
    } else {
      setArmed(true);
      setTimeout(() => setArmed(false), 3500);
    }
    return;
  }
  fire();
}, [danger, armed, label, fire]);
```
For a `danger`-tier action on the first click:
1. Attempts `window.confirm()` (native browser dialog). If confirmed, calls `fire()` immediately.
2. If the user cancels OR `window.confirm` is unavailable (SSR, certain test environments), enters the inline `armed` state for 3,500 ms. In the `armed` state the button label changes to `"Confirm?"` and the button gains the `is-armed` CSS class (solid red fill + glow ring). A second click in that window calls `fire()`.
3. If neither click lands within 3,500 ms, `armed` auto-resets silently.

For non-danger actions, `onClick` calls `fire()` directly.

**`aria-pressed`** is set only on danger buttons (where `armed` is meaningful as a pressed/unpressed toggle). Non-danger buttons omit it — they are not toggle controls.

**Label and target rendering:**
```jsx
<span className="rb-act-label">{displayLabel}</span>
{action?.target
  ? <span className="rb-act-target">{cleanLabel(action.target)}</span>
  : null}
```
`displayLabel` is `"Confirm?"` when armed, otherwise the cleaned label. The `target` chip renders in a small mono badge alongside the label (e.g., the Jira integration name, a node id), providing tool/record context at a glance.

`title` on the button is `"${label} · ${action.target}"` when a target exists — the full string is always readable on hover even when the label ellipsizes.

---

### `ActionBar({ block, onOpenCitation })` (lines 135–180) — the default export

**Input guard:**
```js
const actions   = Array.isArray(block?.actions)   ? block.actions.filter(Boolean)   : [];
const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];
if (!actions.length) return null;
```
Returns nothing if the block has no actions — no empty container rendered.

**Stable tier sort (lines 142–149):**
```js
const ordered = actions
  .map((a, i) => ({ a, i }))
  .sort((x, y) => {
    const tx = TIER_ORDER[x.a?.kind] ?? 1;  // unknown kind defaults to secondary (1)
    const ty = TIER_ORDER[y.a?.kind] ?? 1;
    return tx - ty || x.i - y.i;            // tie-break by original index
  })
  .map(({ a }) => a);
```
Primary buttons always appear leftmost, danger rightmost, regardless of the order the backend emitted them. Within the same tier, original spec order is preserved (stable sort via index tie-break).

**Render:**
```jsx
<div className="rb-actions">
  {title || reason ? (
    <div className="rb-actions-head">
      {title ? <p className="rb-title">{title}</p> : null}
      {reason ? <p className="rb-reason">{reason}</p> : null}
    </div>
  ) : null}
  <div className="rb-actions-row">
    {ordered.map((a, i) => (
      <ActionButton key={a?.id || `${a?.kind || 'act'}-${i}`} action={a} />
    ))}
  </div>
  {citations.length ? (
    <div className="rb-actions-cites">
      {citations.map((ref) => (
        <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
      ))}
    </div>
  ) : null}
  <ActionBarStyles />
</div>
```
Title and reason (e.g., `"Next steps"` and a brief rationale) appear above the row if present. Citations appear below the button row. `ActionBarStyles` is inlined last.

---

### `ActionBarStyles()` (lines 184–319)
A `<style dangerouslySetInnerHTML>` component that injects all scoped CSS for the `.rb-actions` subtree. The comment in the source notes it is idempotent — if a second `ActionBar` block mounts in the same page, the identical style string is inserted again but has no effect.

Key visual decisions:
- **Base button** (`rb-act`): quiet ghost at rest — transparent background, no border, `--ink-2` text. Weight is added only by tier modifiers.
- **Primary** (`rb-act--primary`): `background: var(--accent); color: #fff` — the single filled, branded call-to-action.
- **Secondary** (`rb-act--secondary`): tint background on hover (`var(--sunken)`), no resting border.
- **Tertiary** (`rb-act--tertiary`): quietest, `--ink-3` text, same hover tint.
- **Danger** (`rb-act--danger`): red text + weak red hairline at rest; hover deepens fill + border; `is-armed` fills solid red with a glow ring (`box-shadow: 0 0 0 4px var(--danger-weak)`).
- **Hover lift/active press:** `translateY(-1px)` on hover, `translateY(0) scale(0.98)` on active — small physical affordance.
- **Reduced-motion:** `@media (prefers-reduced-motion: reduce)` strips all `transition` and `transform` rules, and disables the `rb-act-note-in` slide-in animation.
- **Overflow safety:** `rb-act-label` uses `overflow: hidden; text-overflow: ellipsis` so a long label truncates rather than overflows its column. The full text always survives in the `title` attribute.
- **Target chip** (`rb-act-target`): monospace, `color-mix(in srgb, currentColor 12%, transparent)` fill — inherits button foreground color so it automatically adapts across all tier variants.
- **The inline stub note** (`rb-act-note`): slides in from the left (`translateX(-4px)→0`) over `var(--dur-2)` and auto-dismisses after 2,400 ms.

All values use design-system CSS variables (`--accent`, `--danger`, `--sunken`, `--ink`, `--ink-2…4`, `--r-pill`, `--s-*`, `--t-*`, `--font-mono`, `--dur-*`, `--ease*`, `--ring`) — zero hardcoded colours, compatible with dark and light themes automatically.

---

## Data in → Data out

### Data in (props)

| Prop | Type | Description |
|---|---|---|
| `block` | `object` | The `"actions"` block from the report composer. Required fields: `block.actions[]` (array of Action objects), optional: `block.citations[]`, `block.title`, `block.reason` |
| `onOpenCitation` | `function` | Called with `(nodeIdOrRef, refId)` when a `CiteChip` is clicked — opens the parent's citation detail panel |

**Action object shape** (from `brain/read/report/contract.action()`):

| Field | Type | Values |
|---|---|---|
| `id` | `string` | Unique action id, e.g. `"act-create-incident"`, `"act-export"`, `"act-rollback"` |
| `label` | `string` | Display label, already `_clean()`-ed by backend |
| `kind` | `string` | `"primary"` / `"secondary"` / `"tertiary"` / `"danger"` |
| `target` | `string \| null` | Integration name, node id, or null |
| `icon` | `string \| null` | Semantic icon name resolved by `iconFor()` |

### Data out (rendered UI)

- A `div.rb-actions` containing:
  - Optional title/reason header
  - `div.rb-actions-row` with one `ActionButton` per action, sorted by tier weight
  - Optional `div.rb-actions-cites` with `CiteChip` handles per citation ref
  - Injected `<style>` block
- No return value, no state lifted, no API calls emitted

---

## The moat

**Grounded, tool-aware action generation.** The backend `actions.py` builder refuses to emit an action unless it can trace the target to a real field in `result` — specifically, a `change_tool` that appears in `integration_plan` AND in the live subgraph/timeline scope. A "Create incident ticket in Jira" button only appears when Jira is verifiably part of this investigation. A "Roll back deploy" danger button only appears when the timeline contains a real change-tool event. No LLM guess, no hardcoded tool list. `ActionBar.js` faithfully renders exactly what the grounded builder produced — neither adds nor invents.

**Hallucination prevention via scope gate.** The companion `_scoped_tools()` function in `actions.py` builds the allowed-tool universe from four independent sources (plan integrations, lane tool lists, subgraph nodes, timeline sources) and guards every emitted action against it. `ActionBar` then renders those actions without modification — so a PM never sees a "File ticket in Linear" CTA when Linear had no signals in the investigation. This closes a whole class of misleading UX.

**Destructive action safety.** The `danger` tier's 2-click confirm flow — native `window.confirm()` → fallback to 3,500 ms armed state with label mutation and visual ring — prevents accidental rollback triggers. Most frontends either omit the second confirmation or implement it globally; here it is fully self-contained per button, with an automatic disarm timeout so a mis-click doesn't leave the UI in a permanently armed state.

**Cost principle: zero LLM in the renderer.** The entire `ActionBar.js` file is pure client React — no fetch, no LLM, no async work. Execution cost is zero beyond a DOM render cycle. The expensive grounding work (scope computation, deploy-node detection, evidence-row linking) is done once in `build_actions()` on the server side and serialised into the block payload. The frontend only sorts and renders.

**Co-located, idempotent styling.** All CSS lives in `ActionBarStyles()` alongside the component — no external stylesheet dependency, no className collision risk with other report blocks. The identical `__html` string is safe to inject multiple times (idempotent by nature of duplicate `<style>` tags carrying the same rules). Apple design-token variables mean the entire component adapts to dark/light themes with zero extra code.

**Accessibility completeness.** `aria-hidden` on all decorative SVGs, `role="status"` on the transient stub note, `aria-pressed` on danger buttons (toggleable state), `focus-visible` ring via `var(--ring)`, `prefers-reduced-motion` respected. These are non-trivial to retrofit and distinguish a production-grade UI from a prototype.

---

## Website angle

- **"Grounded next steps, not guesses."** Every CTA the AI suggests — "Create incident in Jira", "Roll back deploy" — is derived from the investigation's own evidence scope, not a generic template. If Jira wasn't in this investigation, the button doesn't appear.

- **"Destructive actions are confirmed, not trusted."** The danger-tier two-click confirm (native dialog + fallback armed state with visual ring) means a rollback button in a PM report cannot be triggered by a wayward click — demonstrable in a live demo.

- **"Zero hallucination surface in the UI layer."** The action renderer is pure presentational code with no LLM calls, no async work, no invented data — it displays only what the grounded report builder produced. The cost is a single DOM render cycle.
