# Vanilla → React Conversion Plan

How to turn `frontend_map`'s vanilla UI into a real React component package — the shared
vocabulary that BOTH migration paths reuse. This is the step that fixes why page-by-page
failed: it replaces "the model must translate vanilla → React while also applying the design"
(two fused, guessy tasks) with "the model imports a component and passes props" (one easy task).

## Why this is the reliable part
Converting vanilla → React is a **deterministic translation**, not a design decision. Each
`ui.js` function has ONE correct JSX equivalent, and you can verify it by rendering the React
component next to the `frontend_map` original and diffing. No taste, no guessing, no per-page
variation. Contrast with "apply this design from a screenshot," which is open-ended and is
exactly where consistency collapsed.

## What gets converted
- **Components (`app/js/ui.js`) → React components.** Required in every path.
- **CSS classes (`atmosphor.css`, `views.css`, `act.css`) → ship as-is first**, imported globally,
  with each React component rendering the existing class names. (Optionally migrate to CSS Modules
  later — but do NOT rewrite the CSS during migration; that reintroduces drift. Reuse it verbatim.)
- **Pages (`app/js/views/*.js`)** → only under Path B (see README). Under Path A they stay as
  read-only reference.
- **`data.js`** → NOT converted. It's mock data. Real data comes from your product's API.

## Package structure
```
src/atmos-ui/
  tokens.css              # from design-contract/tokens.css, imported once
  styles/                 # atmosphor.css + views.css + act.css, imported once (reused verbatim)
  OverlayHost.tsx         # portal root at <body> + density zoom (build FIRST)
  primitives/             # Button, IconButton, Chip, Badge, StatusPill, Input, Textarea,
                          #   Select, Switch, Checkbox, Search, Avatar, AvatarStack,
                          #   BrandLogo, FileBadge, Presence
  overlays/               # Modal, Drawer, Menu, Select-popover, DatePicker, PersonCard,
                          #   FileViewer, Toast, Tooltip  (+ hooks: useModal/useMenu/useToast)
  surfaces/               # Card, Tile, TileGrid, DrailCard, MergedList, ExpandableRow
  data/                   # Table, ActTable, Gauge, Ring, Bars, Spark, Ladder, Cluster, KPIs
  nav/                    # AppShell, Sidebar, Subnav, Tabs, PhaseNav, SegmentedControl,
                          #   StepRail, SettingsNav, Metastrip, Breadcrumb
  composite/              # Kanban, ListView, TicketCard/Page, Gantt, WorkflowBuilder,
                          #   InboxItem, NotificationCard, MessageBubble, ChatComposer, LiveChatRow
  states/                 # EmptyState, Thinking, Spinner, Skeleton
  index.ts
```

## Translation rules (apply mechanically)
1. **HTML string → JSX.** `el('<div class="x">')` → `<div className="x">`. Keep the class names
   identical — the CSS is the source of truth.
2. **`esc()` disappears.** JSX escapes children by default; drop manual escaping. Never use
   `dangerouslySetInnerHTML` except for genuinely trusted static SVG.
3. **`w.icon('x', 16)` → `<Icon name="x" size={16} />`.** Port `icons.js` to an `<Icon>` component.
4. **Imperative singletons → hook + provider.** `UI.toast/modal/menu/personCard` are imperative.
   Provide BOTH: a declarative component (`<Modal open>…`) and an imperative hook for parity
   (`const toast = useToast(); toast("Saved", {kind:"success"})`). Back them with one
   `<OverlayHost>` context at the app root.
5. **Overlays portal to `<body>` + carry density zoom.** Reproduce the `ui.js` zoom math via
   `OverlayHost` (see catalog §Cross-cutting #2). This is the #1 thing that breaks if skipped.
6. **Global person-click** (`data-person`/`data-pname` capture listener) → an `<AtmosProvider>`
   effect, or an `onPersonClick` on `Avatar`/person elements that opens `PersonCard`. People
   never navigate.
7. **`dd`/`menu` option model** (`{label, sub, avatar|brand|dot|icon, selected, onClick}`) →
   the same prop shape; keep `itemVisual` priority (avatar ▸ brand ▸ dot ▸ icon) and auto-search ≥6.
8. **Controlled inputs.** `Select`/`Switch`/`Checkbox`/`Input` expose `value`/`checked` + `onChange`
   (no native `<select>`, ever).

## Build loop (one component at a time)
1. Pick the next component in tier order (tokens → OverlayHost → primitives → overlays → …).
2. Write it + a **Storybook story** covering every variant.
3. **Render-diff** it against the `frontend_map` original (screenshot the same states in both; the
   diff must be ~empty). This is your objective "pixel-correct" gate.
4. Lint: no raw hex/px (values must be token vars); no native `<select>`.
5. Only then move on. Get the primitives + overlays 100% right — everything downstream reuses them.

## Then: the migration itself (incremental hybrid)
Once the library exists, migrate screen by screen and decide **per screen** (this is what "mixed"
should do — you don't make a global A-vs-B bet):
- **Logic-heavy screen** → keep the product's existing React container/logic/routing, swap only its
  presentation to `atmos-ui` components. (Path A, locally.)
- **Presentational screen that `frontend_map` already covers** → rebuild it from the `frontend_map`
  view as reference onto `atmos-ui`, then wire your API. (Path B, locally.)
Both converge on the same component library, so consistency holds no matter which local choice you make.
Use the per-screen prompt template in [README.md](README.md).
