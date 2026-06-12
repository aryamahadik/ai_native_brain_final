# Sidebar.js — Conversation history panel with model selector

**Location:** `frontend/components/Sidebar.js` · **Subsystem:** Frontend · Chat Shell · **~148 lines JS + ~272 lines CSS** · **Process:** Next.js frontend (browser, React 19 client component)

---

## What it is

`Sidebar` is the persistent left-rail panel of the Atmos chat shell. It renders the full list of past investigation threads grouped by recency (Today / This week / Earlier), provides a one-click "New chat" action, and hosts a footer model-picker that lets the user switch between `Atmos Medium` (mistral-medium-2505) and `Atmos Small` (mistral-small-2506) — the two final-synthesis models exposed to the product. It is a pure presentational component: all state (conversation list, current thread, model selection) is owned by the parent `App` page and handed down as props; `Sidebar` only emits callbacks.

---

## Where it sits

**Upstream (caller):** `frontend/app/page.js` (`App` component) renders `Sidebar` unconditionally as a sibling of `MasterPanel` and the `<main>` content area. `App` passes:
- `conversations` — list of threads fetched from the server via `lib/chatApi.listThreads()` (backed by ArcadeDB `atmos_kg` thread persistence).
- `currentConvId` — the active thread id, used to highlight the selected row.
- `onNewChat` / `onSelectConversation` / `onDeleteConversation` — handlers defined in `App` that clear/load/delete threads (via `lib/chatApi.deleteThread` + `lib/chatApi.getThreadMessages`).
- `collapsed` — boolean driven by `sidebarCollapsed` state in `App`, toggled by the hamburger button in the topbar.
- `model` / `onModelChange` / `models` — the currently selected synthesis model id, a setter, and the `MODELS` constant array (`[{id:'mistral-medium-2505', name:'Atmos Medium'}, {id:'mistral-small-2506', name:'Atmos Small'}]`).

**Downstream (what it drives):** Sidebar is fully controlled; it drives nothing directly. Its callbacks bubble up to `App` which:
- On `onNewChat` → resets `currentConvId`, clears `messages`, navigates to the empty chat screen.
- On `onSelectConversation(id)` → loads historical messages for that thread via `getThreadMessages`, re-hydrates `messages` state including past RJR investigation objects.
- On `onDeleteConversation(id)` → calls `deleteThread`, removes the entry from `conversations`.
- On `onModelChange(id)` → sets `model` in `App`, which flows to `ChatInput` and is included in the request payload sent to `/api/investigate` or `/api/chat`.

**CSS:** `Sidebar.css` co-located; pure design-token CSS (no Tailwind), dark+light theme via `html[data-theme]` attribute.

---

## Code walkthrough

### `groupConversations(convs)` — recency bucketing (lines 6–22)

```js
function groupConversations(convs) {
  const now = Date.now();
  const day = 86400000;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const groups = [
    { label: 'Today', items: [] },
    { label: 'This week', items: [] },
    { label: 'Earlier', items: [] },
  ];
  convs.forEach((c) => {
    if (c.createdAt >= startOfToday.getTime()) groups[0].items.push(c);
    else if (now - c.createdAt < 7 * day) groups[1].items.push(c);
    else groups[2].items.push(c);
  });
  return groups.filter((g) => g.items.length > 0);
}
```

Pure function. Takes the raw `conversations` array (each item has `id`, `title`, `createdAt` as ms epoch). Computes `startOfToday` (midnight of the current calendar day) and `7 * 86400000` (rolling 7-day window). Each conversation is placed into exactly one bucket:
- `Today` — `createdAt >= startOfToday` (calendar day, not rolling 24 h)
- `This week` — older than today but within 7 rolling days from `now`
- `Earlier` — everything else

Empty groups are filtered out so no blank section headings appear when there are no conversations yet. The buckets are ordered newest-first by convention (the caller, `App`, passes threads sorted by `updated_at`/`created_at` descending).

---

### `Sidebar` default export — main component (lines 24–148)

**Props signature:**
```js
export default function Sidebar({
  conversations = [],
  currentConvId,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  collapsed,
  model,
  onModelChange,
  models = [],
})
```

**Local state:**
- `showModelMenu` (boolean) — controls the model-picker popover visibility.
- `hoveredId` (string|null) — tracks the currently hovered conversation row, used to show the delete button only on hover or active rows.
- `modelMenuRef` (ref) — attached to the footer container for click-outside detection.

#### Click-outside listener for model menu (lines 39–46)

```js
useEffect(() => {
  if (!showModelMenu) return undefined;
  const onDown = (e) => {
    if (modelMenuRef.current && !modelMenuRef.current.contains(e.target)) setShowModelMenu(false);
  };
  document.addEventListener('mousedown', onDown);
  return () => document.removeEventListener('mousedown', onDown);
}, [showModelMenu]);
```

Registers a `mousedown` listener on `document` only while the menu is open; dismisses on any click outside `modelMenuRef`. Returns a cleanup function so the listener is removed when the menu closes or the component unmounts. The `mousedown` event (not `click`) is used so that clicks on the menu's own options close the menu before any state updates.

#### Model resolution (line 48)

```js
const selectedModel = models.find((m) => m.id === model) || models[0] || { name: 'Model' };
```

Three-level fallback: exact match by id → first entry → a static stub. This guards against a stale `model` value in localStorage not matching the current `MODELS` array.

#### Rendered structure

**Header (lines 53–58):** A `"Chats"` title and a `+` icon button that fires `onNewChat`. The button uses an SVG sprite `#i-plus` reference pattern (shared across the app) — no inline SVG bloat. Keyboard accessible via `aria-label`.

**Conversation scroll region (lines 60–102):** Conditionally renders either an empty-state prompt (`"No conversations yet. / Start chatting!"`) or the grouped list. Each group renders:
- A `sidebar-group-label` div with the bucket name (Today / This week / Earlier).
- Per-conversation `sidebar-conv-item` rows. Each row:
  - Is highlighted with `sidebar-conv-item--active` when `conv.id === currentConvId`.
  - Receives a staggered CSS entry animation via `animationDelay: \`${i * 30}ms\`` — 30 ms per item gives a cascading slide-in on first render.
  - Shows the `#i-message` SVG icon (accented in blue for the active item via CSS `.sidebar-conv-item--active .sidebar-conv-icon`).
  - Truncates the title with `text-overflow: ellipsis` (CSS).
  - Conditionally renders the trash-icon delete button:
    ```js
    const showDelete = active || hoveredId === conv.id;
    ```
    The button appears only when the row is active OR hovered, keeping the UI clean. The delete button calls `e.stopPropagation()` to prevent the row's `onClick` (select) from firing simultaneously.

**Footer — model selector (lines 104–145):** A button displaying a pulsing accent dot (`.sidebar-model-indicator::after` animates `pulseRing` at 2.4 s — a live-AI aesthetic), a two-line label stack (`"Model"` caption + selected model name), and a caret that rotates 180° via `sidebar-model-caret.is-open` CSS class when the menu is open.

The model menu popover (lines 121–144) renders when `showModelMenu` is true:
```jsx
<div className="sidebar-model-menu" role="listbox">
  {models.map((m) => {
    const active = m.id === model;
    return (
      <button key={m.id} role="option" aria-selected={active} ...
        onClick={() => { onModelChange(m.id); setShowModelMenu(false); }}
      >
        <span className={`sidebar-model-option-dot${active ? ' active' : ''}`} />
        <span className="sidebar-model-option-name">{m.name}</span>
        {active && <svg ...><use href="#i-check" /></svg>}
      </button>
    );
  })}
</div>
```

ARIA roles: `role="listbox"` on the container, `role="option"` + `aria-selected` on each item. The active item shows an accent-colored check icon and accent dot; inactive items show a muted dot. Selecting any option fires `onModelChange(m.id)` (propagates to `App` → passed to `ChatInput` → included in request payloads) and immediately closes the menu. The popover animates in via `scaleIn` from `transform-origin: bottom center`, opening upward since it is positioned `bottom: calc(100% + var(--s-1))`.

**Collapsed state (line 52):** When `collapsed` is true, the `aside` receives `sidebar--collapsed` class, which sets `width: 0; min-width: 0; opacity: 0; border-right: none` via CSS transition (`transition: width var(--transition-slow), ...`). The sidebar slides away without re-mounting — all conversation state is preserved.

---

## Data in → Data out

**Inputs (props):**

| Prop | Type | Source |
|---|---|---|
| `conversations` | `Array<{id, title, createdAt: ms}>` | `App` state, populated from `lib/chatApi.listThreads()` (ArcadeDB `atmos_kg` threads) |
| `currentConvId` | `string \| null` | `App` state — the active thread id |
| `onNewChat` | `() => void` | `App.handleNewChat` — clears messages + convId |
| `onSelectConversation` | `(id: string) => void` | `App.handleSelectConversation` — loads thread messages |
| `onDeleteConversation` | `(id: string) => void` | `App.handleDeleteConversation` — deletes from DB + local state |
| `collapsed` | `boolean` | `App.sidebarCollapsed` — toggled by topbar hamburger |
| `model` | `string` | `App.model` — current synthesis model id |
| `onModelChange` | `(id: string) => void` | `App.setModel` |
| `models` | `Array<{id, name}>` | `MODELS` constant in `page.js` |

**Outputs (rendered UI + callbacks fired):**

- Renders a full-height `<aside>` with conversation groups, new-chat button, and model picker.
- Fires `onNewChat()` when `+` is clicked.
- Fires `onSelectConversation(conv.id)` when any conversation row is clicked.
- Fires `onDeleteConversation(conv.id)` when the trash button is clicked (with `e.stopPropagation()` to avoid accidental selection).
- Fires `onModelChange(m.id)` when a model option is selected.
- No direct DB writes, no API calls, no side effects beyond the click-outside `document` listener.

---

## The moat

`Sidebar` is the UI surface where the chat shell's thread memory architecture becomes tangible to the user. The moat here is not in the component itself but in what it exposes: the `conversations` it lists are real, server-persisted investigation threads, not in-memory ephemera. When a user clicks a past thread:

1. `onSelectConversation` triggers `getThreadMessages`, which re-hydrates the full RJR investigation object (stages, result, grounded case file, measured event counts) from ArcadeDB persistence.
2. `buildContext` in `App` then reconstructs the investigation's anchor (up to 12,000 chars of the full answer + the `[MEASURED NUMBERS]` / `[EVIDENCE FRAME]` skeleton) into the follow-up context window.
3. The model selected in the Sidebar footer flows directly into the next request — switching from Atmos Medium to Atmos Small applies immediately, letting a PM trade synthesis quality for latency without leaving the chat.

The delete button's `stopPropagation` pattern ensures no accidental thread-loads when the user is trying to clean up history — a small but failure-preventing interaction detail. The `collapsed` CSS transition (width → 0) preserves all in-memory React state (current messages, streaming state, live investigation) so a sidebar toggle never interrupts an active investigation stream.

The 30 ms per-item stagger animation and the pulsing model-indicator dot serve a product signal: the "AI is live and the thread history is real" feeling reinforces that Atmos is not a demo with static answers, but a persistent reasoning engine with a traceable audit trail.

---

## Website angle

- **"Every investigation is saved and searchable.** Atmos persists the full case file — grounded evidence, ruled-out hypotheses, and measured event counts — so your team can revisit any past "why is X failing?" thread without re-running the analysis."
- **"Switch synthesis models in one click.** The model picker in the sidebar lets PMs and engineers dial between Atmos Medium (deeper reasoning) and Atmos Small (faster turnaround) mid-session, with zero configuration overhead."
- **"A chat shell that never forgets context.** Selecting a past thread automatically restores the full investigation anchor into the follow-up context window, so "tell me more about that" always answers from the original grounded numbers — not a fresh, potentially contradictory lookup."
