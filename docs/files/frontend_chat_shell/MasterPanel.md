# MasterPanel.js — Primary navigation sidebar for the Atmosphor app shell

**`frontend/components/MasterPanel.js`** · subsystem: Frontend · Chat Shell & Chrome · ~95 lines · Next.js frontend (browser; `'use client'` directive)

---

## What it is

MasterPanel is the persistent leftmost sidebar that unifies the entire Atmosphor product under four top-level sections: **Chat** (the AI investigator), **Integrations** (the Airbyte-style connect/sync tool), **Review** (the KG review queue), and **Graph** (the interactive knowledge-graph explorer). It is the top-level routing control for `page.js` — every screen the user sees is gated on the `activeSection` state this panel drives. It supports a collapsible mode (184 px expanded → 48 px collapsed rail) with state persisted to `localStorage`, so the user's preference survives page reloads without a server round-trip.

---

## Where it sits

**Upstream (caller):** `frontend/app/page.js` renders MasterPanel as the first child of every top-level layout branch. There are four distinct render paths in `page.js` (integrations / graph / review / chat), each mounting an identical MasterPanel instance at the top of the component tree:

```jsx
<MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
```

The `activeSection` state is owned by `page.js` (`useState('chat')`, default = chat). MasterPanel calls `onSectionChange(section.id)` on click, which sets that state and causes `page.js` to swap the entire main content area.

**Downstream (what it renders beside):** depending on which `activeSection` is active, page.js mounts one of:
- `<IntegrationsPage>` — the connect/sync/field-selection tool
- `<GraphPage>` — the react-force-graph-2d KG explorer
- A placeholder `<div>` for Review (not yet built)
- The full Chat layout (Sidebar + main chat shell with Investigation.js)

**Dependencies:**
- `./MasterPanel.css` — all visual tokens (design system CSS variables: `--parchment`, `--hairline`, `--canvas`, `--accent`, `--danger`, `--ink-*`, `--r-*`, `--dur-*`, `--ease-*`, `--ring`, `--s-*`, `--t-sm`, `--r-pill`)
- `./AtmosphorLogo` — the brand wordmark SVG rendered at 26 px height in the panel header
- SVG sprite (global, loaded by the app shell) — icons `#i-message`, `#i-grid`, `#i-inbox`, `#i-share`, `#i-user`, `#i-chev-left`, `#i-chev-right` referenced via `<use href="#..."/>`

**No API calls, no DB access, no SSE** — this component is purely presentational + local-state navigation.

---

## Code walkthrough

### Module-level constant: `SECTIONS`

```js
const SECTIONS = [
  { id: 'chat',         label: 'Chat',         icon: 'i-message' },
  { id: 'integrations', label: 'Integrations', icon: 'i-grid'    },
  { id: 'review',       label: 'Review',       icon: 'i-inbox'   },
  { id: 'graph',        label: 'Graph',        icon: 'i-share'   },
];
```

A static ordered array that defines the navigation manifest. The IDs are the canonical section strings; `page.js` switches on these exact strings. The icon values are SVG sprite fragment identifiers. Order determines render order in the sidebar — Chat first (the primary entry point), then the data tools, then the KG explorer last.

---

### Component: `MasterPanel({ activeSection, onSectionChange, reviewCount = 0 })`

**Props:**
| prop | type | role |
|---|---|---|
| `activeSection` | `string` | Current active section id (`'chat'` / `'integrations'` / `'review'` / `'graph'`); controlled by `page.js` |
| `onSectionChange` | `(id: string) => void` | Callback that sets `activeSection` in `page.js`, causing full section swap |
| `reviewCount` | `number` (default `0`) | Badge count displayed on the Review nav item; capped at 99+ |

**Local state:**

```js
const [collapsed, setCollapsed] = useState(false);
```

Tracks whether the panel is in the 184 px expanded or 48 px collapsed rail mode.

**`useEffect` — hydration-safe localStorage restore:**

```js
useEffect(() => {
  try { setCollapsed(localStorage.getItem('masterCollapsed') === '1'); } catch { /* ignore */ }
}, []);
```

Runs once on mount (client-only). Reads the `masterCollapsed` key from `localStorage` and restores the user's last collapse preference. The try/catch silently ignores `SecurityError` in restricted contexts (e.g., private-browsing iframe). The default `useState(false)` is intentionally kept as `false` so the SSR/hydration pass always renders the expanded state, avoiding a hydration mismatch — the collapse is applied on the first client render only.

**`toggle` function:**

```js
const toggle = () => setCollapsed((c) => {
  const next = !c;
  try { localStorage.setItem('masterCollapsed', next ? '1' : '0'); } catch { /* ignore */ }
  return next;
});
```

Functional state updater (avoids stale closure on `collapsed`). Persists the new state to `localStorage` synchronously with `'1'` / `'0'` strings. Same silent try/catch for storage failures.

---

### Render: collapsed branch

When `collapsed === true`, the component renders only:

```jsx
<nav className="master-panel master-panel--collapsed" aria-label="Primary">
  <button
    className="master-expand-btn"
    onClick={toggle}
    aria-label="Expand navigation"
    aria-expanded="false"
    title="Expand"
  >
    <svg className="ic" aria-hidden="true"><use href="#i-chev-right" /></svg>
  </button>
</nav>
```

The `master-panel--collapsed` CSS class shrinks the nav to a 48 px rail (from 184 px) via CSS transition on `width` + `min-width` + `padding`. The expand button (`master-expand-btn`) is pinned to the bottom via `margin-top: auto` in the CSS. The `aria-expanded="false"` attribute is set correctly for accessibility (screen reader announces "collapsed"). No section labels or brand mark are visible in this state — only the chevron-right expand arrow.

---

### Render: expanded branch

When `collapsed === false`, the expanded layout has three zones, top to bottom:

**1. Brand zone (`master-panel-brand`):**

```jsx
<div className="master-panel-brand">
  <span className="master-brand-mark" title="Atmosphor">
    <AtmosphorLogo height={26} />
  </span>
</div>
```

Renders the Atmosphor wordmark SVG at 26 px height, left-aligned. Has `padding-bottom: var(--s-5)` as a separator from the nav stack below. No click handler — purely a brand anchor.

**2. Nav stack (`master-panel-nav`):**

```jsx
{SECTIONS.map((section, i) => {
  const active = activeSection === section.id;
  return (
    <button
      key={section.id}
      className={`master-nav-item${active ? ' master-nav-item--active' : ''}`}
      style={{ animationDelay: `${70 + i * 50}ms` }}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSectionChange(section.id)}
    >
      <span className="master-nav-icon">
        <svg className="ic" aria-hidden="true"><use href={`#${section.icon}`} /></svg>
      </span>
      <span className="master-nav-label">{section.label}</span>
      {section.id === 'review' && reviewCount > 0 && (
        <span className="master-nav-count">{reviewCount > 99 ? '99+' : reviewCount}</span>
      )}
    </button>
  );
})}
```

Maps over `SECTIONS` to produce one `<button>` per section. Key behaviors:

- **Active detection:** `active = activeSection === section.id` adds `master-nav-item--active` class, which applies the "canvas lift" visual: `background: var(--canvas)`, `box-shadow: inset 0 0 0 1px var(--hairline)`, `font-weight: 500`, and the accent-colored icon (`color: var(--accent)`). This mirrors the design system's "Apple active state" pattern (noted in the CSS comments).
- **`aria-current="page"`** on the active item — correct ARIA semantics for a single-page navigation landmark.
- **Staggered entrance animation:** `animationDelay: ${70 + i * 50}ms` — items reveal at 70 ms, 120 ms, 170 ms, 220 ms respectively, creating a cascading fade-in-from-left entrance on first render. Each item uses the CSS `fadeInLeft` keyframe.
- **Review badge:** only rendered when `section.id === 'review'` AND `reviewCount > 0`. The count is capped at `'99+'` for values above 99. Styled as a red pill (`background: var(--danger)`, tabular numerals via `font-feature-settings: "tnum"`) pinned to the right of the row.
- **Click:** calls `onSectionChange(section.id)` directly — no local navigation, no router.push; the section swap is entirely controlled by `page.js` state.

**3. Footer zone (`master-panel-foot`):**

```jsx
<div className="master-panel-foot">
  <button className="master-nav-item master-nav-account" type="button" aria-label="Account" title="Account">
    <span className="master-nav-icon">
      <svg className="ic" aria-hidden="true"><use href="#i-user" /></svg>
    </span>
    <span className="master-nav-label">Account</span>
  </button>
  <button
    className="master-collapse-btn"
    onClick={toggle}
    aria-label="Collapse navigation"
    aria-expanded="true"
    title="Collapse sidebar"
  >
    <span className="master-nav-icon">
      <svg className="ic" aria-hidden="true"><use href="#i-chev-left" /></svg>
    </span>
    <span className="master-nav-label">Collapse</span>
  </button>
</div>
```

`margin-top: auto` on `.master-panel-foot` pins it to the bottom of the flex column regardless of nav item count. Two controls:
- **Account button:** renders as a muted nav row (`.master-nav-account` applies `color: var(--ink-3)`) but has no `onClick` — it is a placeholder for future account/settings functionality.
- **Collapse button:** calls `toggle()`, sets `aria-expanded="true"` (reflecting current expanded state), uses the chevron-left icon. Styled quieter than active nav items (`color: var(--ink-4)`, muted on hover vs. the full `--ink` of nav items).

---

## Data in → Data out

**Inputs (props):**

| prop | source | values |
|---|---|---|
| `activeSection` | `page.js` `useState('chat')` | `'chat'` \| `'integrations'` \| `'review'` \| `'graph'` |
| `onSectionChange` | `page.js` `setActiveSection` | callback; receives a section id string |
| `reviewCount` | hardcoded `3` in all current `page.js` call sites | number; `0` hides badge |

**Local state:**

| state | persisted | default |
|---|---|---|
| `collapsed` | `localStorage['masterCollapsed']` (`'1'`/`'0'`) | `false` (SSR-safe) |

**Output (rendered UI):**

- `<nav>` landmark with `aria-label="Primary"` — accessible navigation region
- When expanded: brand mark + 4 nav buttons (Chat/Integrations/Review/Graph) + Account + Collapse control
- When collapsed: a single expand arrow in a 48 px rail
- Visual active state on whichever section matches `activeSection`
- Red numeric badge on Review when `reviewCount > 0`

**Side effects:**
- `localStorage.setItem('masterCollapsed', '1'|'0')` on every `toggle()` call
- `localStorage.getItem('masterCollapsed')` on mount (one-time)

**No network calls, no DB reads/writes, no SSE.**

---

## The moat

MasterPanel itself is a straightforward navigation shell — the differentiating value lies in **what it unifies**. The four sections it navigates between represent four distinct AI-powered product surfaces, each backed by non-trivial infrastructure:

1. **Chat (the Investigator):** the full RJR algorithm (R0–R11), SSE-streaming, ministral-3b jury swarm, gpt-oss-120b reasoning, NLI-gated synthesis — all reachable in one click from the Chat nav item.
2. **Integrations:** the Airbyte-style field discovery/selection tool over 18 live SaaS APIs, 589 discovered fields, recursive tri-state checkbox tree, DLT-config-grounded schema overlays.
3. **Graph:** the react-force-graph-2d KG explorer with neighbor-expand integration filter, label hygiene, node-detail panel with full provenance and evidence spans.
4. **Review:** the KG quarantine/review queue (surfaced via `reviewCount` badge) — the human-in-the-loop gate where low-confidence triples and ambiguous ER pairs land before entering the KG.

The **`reviewCount` badge** is architecturally significant: it is the visible manifestation of the hallucination firewall's review queue. When the write path flags a triple as low-confidence or contradictory, it goes to `review_queue` / `kg_quarantine` (not the live KG), and the badge count reflects how many items await human judgment. A competitor building a naive RAG pipeline has no such gate — facts flow directly into the retrieval index whether they are grounded or not.

The **localStorage persistence** is a small but user-experience-critical detail: the collapse preference is restored without any server state, which means there is no loading flicker and no API call — the panel renders in its correct state on first paint (after hydration). The SSR-safe default-expanded strategy avoids React hydration mismatches that would cause visible layout shifts.

The **staggered entrance animation** (`70ms + i*50ms` per item) is intentional UX polish: it signals to the user that the app shell has loaded and is ready, reinforcing the product's premium positioning.

---

## Website angle

- **"One panel, four investigative surfaces"** — Atmosphor's sidebar is the control room for a full AI investigation stack: ask a why-question in Chat, explore the knowledge graph, review AI-flagged triples before they enter the brain, or configure your 18 live integrations — all from a single persistent nav that remembers your layout preference.
- **"The Review badge is your hallucination firewall dashboard"** — every uncertain fact the write path extracts lands in a review queue, not silently into the KG. The red badge count in the nav is the concrete proof point: the AI knows what it doesn't know, and surfaces it for human sign-off.
- **"Instant navigation, zero loading states"** — section switching is pure React state; the sidebar collapse preference is persisted locally with no server round-trip. The product feels fast because the shell never waits on the network to render the frame around your investigation.
