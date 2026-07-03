# Atmosphor Component Catalog

The reusable UI vocabulary of `frontend_map`, mapped to the React components you will
port **once** and then reuse on every migrated screen. This is the single most important
artifact for consistency: during migration the model must **compose from this catalog**,
never invent a new bordered card, button, or list.

**How to read an entry:** `ComponentName` — *source of truth* → what it is · key props/variants · the rule that must not be broken.
Source = a `UI.*` function in [`ui.js`](../js/ui.js) (copy its behavior) or a CSS class family in [`atmosphor.css`](../css/atmosphor.css) / `views.css` / `act.css` (copy its styles). Every component consumes the variables in `tokens.css` — no raw hex/px.

---

## ⚠️ Cross-cutting rules (apply to EVERY component)

1. **Density zoom.** The app shell (`.app`) renders at `zoom: var(--zoom, .8)` (80% default, toggle 80/90/100). Port this as a root density wrapper. It has a consequence ↓
2. **Overlays mount at the root, not inside the zoomed content.** `modal`, `drawer`, `menu`, `datePicker`, `personCard`, `fileViewer` mount on `document.body` and set their *own* zoom, so `position:fixed` resolves against the true viewport. In React: render overlays through a **portal** to `document.body`, and apply the density zoom to the portal node. Skipping this = off-screen / mis-centered popovers (a bug already fixed once here — don't reintroduce it).
3. **Sharp corners on all overlays.** Every popup/overlay *container* — modal, drawer, menu, dropdown popover, calendar, person card, tooltip, toast — uses `border-radius: 0`. Inner hover rows may still round.
4. **Universal hover contrast.** Rows on the grey canvas/panels hover to white (`--hover`). Rows *inside* white surfaces hover to grey (`--hover-2`). Implement by scoping `--hover: var(--hover-2)` on white-surface containers (see the selector list in `tokens.css` / atmosphor.css) — then every `:hover{background:var(--hover)}` stays visible automatically.
5. **Instruments are mono.** IDs, counts, timestamps, codes, eyebrows, any verifiable number → `--mono` (IBM Plex Mono), often uppercase with letter-spacing, often bracketed. Prose → `--sans` (Inter).
6. **One accent.** Orange (`--accent`) marks the single most important thing per context. Everything else is ink/neutral. See DESIGN-RULES §Orange discipline.
7. **Headings are medium (500), never bold**, with tight negative tracking.

---

## Tier 1 — Primitives (port these first; everything else composes them)

- **`Button`** — CSS `.btn` → 30px tall, radius `--r` (7px), border `--border`, bg `--over`. Variants: `primary` (`.btn--primary`, `--ink-panel` bg / white text), `accent` (`--accent` bg — the one CTA), `ghost` (transparent, recedes), `danger` (`--danger` text + `--danger-weak`). Sizes: `sm` (26px), `lg` (36px). `pill` (radius `--r-pill`) for human-facing/primary flows; box (default) for dense operator surfaces. **Two registers — see DESIGN-RULES §Buttons.**
- **`IconButton`** — `.btn--icon` → 30×30 circular icon-only button. Pair with `ghost` for toolbar/close actions.
- **`SegmentedControl`** — `.seg` / `.seg__item` (+ `.seg--box`) → pill track, active item goes solid `--ink-panel`. Use for view switches (Board/List/Table).
- **`Chip`** — `.chip` (+ `--mono`, `--active` solid ink, `--accent` weak) → filter/selectable tag, radius `--r-pill`, has `.chip__x` close. Distinct from status.
- **`StatusPill` / `PillFlag` / `Label` / `TaskChip`** — `.status-pill` (neutral state), `.pill-flag` (+`--accent`), `.lbl` (tiny mono label), `.tchip` (Act board, colored via `--tc` + `color-mix`). Small, uppercase-ish state markers.
- **`Badge`** — `.nav-item__badge` / `.subitem__badge` (+`--accent`) → count bubble, mono micro.
- **`Input` / `Textarea`** — `.input` / `.textarea` / `.field` (+ `.label`) → 32px, radius `--r`, bg `--field`; focus = `--accent` border + `--accent-weak` ring. Wrap in `.field` (label + control, gap 6px).
- **`Search`** — `.search` → input with leading icon (padding-left 30px).
- **`Switch`** — `.switch` → 34×20 track, thumb translates 14px, on = `--accent`.
- **`Checkbox`** — `.check` (+`--on`) → 16×16, radius `--r-xs`, on = `--accent` + white check. Ink, not orange, for doc checkboxes.
- **`Avatar`** — `UI.avatar(name)` → DiceBear 'micah' seeded by name, colored bg, initials fallback (`.avatar__ini` under `.avatar__img`). Sizes `--xs/--sm/(base 24)/--lg/--xl`. `AvatarStack` overlaps −7px. Carries `data-pname` so the global person-click handler works.
- **`BrandLogo`** — `UI.brandLogo(name)` → real favicon (Google s2) via domain map, letter fallback. Use for tools/sources/sites (never a grey glyph).
- **`FileBadge`** — `UI.fileBadge(ext)` → colored file-type badge (pdf red, csv green, doc blue…).
- **`Presence`** — `.pres--online/away/dnd/offline` → 8px status dot (success/warn/danger/text-3).

## Tier 2 — Overlays (portal to body + density zoom + sharp corners)

- **`Modal`** — `UI.modal({eyebrow,title,body,foot,onMount})` / `.modal` → centered dialog, `1.5px solid --frame`, radius 0, `--shadow-modal`, spring-in. Has `__head`/`__body`/`__foot`. Esc + scrim close. **Every "+" / create action opens a fill-in modal.**
- **`Drawer`** — `UI.drawer({title,eyebrow,body,wide})` / `.drawer` (+`--wide`) → right slide-in, `border-left` hairline. Edge-anchored → **must** body-mount + self-zoom.
- **`Menu` / context menu** — `UI.menu(anchor, items, {search})` / `.menu` → the ONE dropdown/popover primitive. Items take `{label, sub, avatar|brand|dot|icon, selected, danger, score, onClick, sep}`. Auto search box. Leading visual resolved by `itemVisual` (avatar ▸ brand ▸ dot ▸ icon). Flips up/left near viewport edges.
- **`Select` / `Dropdown`** — `UI.dd({value, options:[{value,label,avatar|brand|dot|icon,sub}], onChange, placeholder, search})` / `.dd` → **the only select in the app; native `<select>` is banned.** Renders a button that opens a `Menu`; shows the selected option's visual on the trigger (`.dd__lead`); auto search when ≥6 options. In React expose a controlled `value`/`onChange`.
- **`DatePicker`** — `UI.datePicker(anchor,{value,onPick,allowClear})` / `.cal` → month-grid popover, Today/Clear, sharp corners.
- **`PersonCard`** — `UI.personCard(anchor, member)` / `.pcard` → sharp-corner profile popover (avatar, presence, email, role, tz, Message/Copy-email). **Clicking any person opens this — NEVER navigates** (bound globally via `data-person`/`data-pname` capture listener).
- **`FileViewer`** — `UI.fileViewer({name,ext,size,by})` / `.fileviewer` → full-screen viewer routed by type (pdf/doc→pages, csv/xls→table, img→frame, json/md→code). Every file reference anywhere is clickable → opens this.
- **`Toast`** — `UI.toast(msg,{kind})` / `.toast` → transient bottom notice, colored dot, sharp corners.
- **`Tooltip`** — `.spark__tip` style → `--text-strong` bg, `bg` text, sharp corners.

## Tier 3 — Surfaces & the "merged list" rule

- **`Card`** — `.card` (+ `--fill`, `--frame` dashed, `--panel` ink, `--danger`, `--pad`) → base surface, radius `--r`, border `--hairline`. **Flat by default** (minimal shadow).
- **`Tile` / `TileGrid`** — `.ptile` / `.ptile-grid` (auto-fill minmax(290px)) → media tile (art + body), radius `--r-lg`, hover lifts. Grids stay grids (see below).
- **`DrailCard`** (right-rail) — `.drail` / `.drail__card` (+`--flat`, `--boxed`) → sticky 322px detail rail; flat drops border/padding, boxed forces white bg.
- **`MergedList`** — `.hyplist` / `.sol-list` / `.cluster-list` pattern → **a homogeneous vertical list of the same repeated row renders as ONE box with hairline dividers, not separate floating cards.** Wrapper: `border 1px --hairline; radius --r; overflow hidden`; rows: `border-top 1px --hairline`. This is a hard rule — see DESIGN-RULES §Lists.
- **`ExpandableRow`** — `.route-card` / `.corr-item` / `.sol-block` → row with a chevron that rotates 180° on `.open`, revealing a nested `--bg-elev` detail region.
- **`AttachmentRow`** — `.att-row` → file/evidence row (badge + title + mono tag), hairline-divided, opens FileViewer.

## Tier 4 — Tables

- **`Table`** — `.tbl` (+ `--flush` edge-to-edge, `--mini` compact) → hairline rows (NO zebra), mono uppercase micro headers (`--text-3`), mono for IDs/regions/timestamps, status as a colored dot, row hover. Used by Reports/Team/Activity/Billing/Initiatives.
- **`ActTable`** — `.atbl` → framed variant for the Act board list; right-align via `.ar`.

## Tier 5 — Navigation & shell

- **`AppShell`** — `.app` (density zoom) → `.side` (248px sidebar, collapses to 64px) + `.subnav` (236px contextual rail) + `.main` (only scrolling region) + `.topbar` (52px sticky). Fixed-height shell; sidebars/topbar never scroll.
- **`Sidebar` / `NavItem`** — `.side` / `.nav-group` / `.nav-item` (+`--active` = `--fill-2` bg + ink, **no** left-marker line) with `.brand` top and `.acct` (presence ring) bottom.
- **`Subnav`** — `UI.subnavShell({title,sub,actions,body,foot})` + `UI.subItem({label,icon,avatar,meta,badge,active})` / `.subnav` / `.subitem`.
- **`Tabs`** — `.tabs` / `.tab` (+`--active` accent underline) with `.tab__count`.
- **`PhaseNav`** — `.phasenav` / `.phasetab` (done/current/active, numbered `__i`) → initiative phase stepper.
- **`SegmentedControl`** — see Tier 1.
- **`StepRail`** — `.steprail` / `.step` (dot + line, done/current) → vertical progress.
- **`SettingsNav`** — `.pset-nav` / `.pset-item` (+`--active`, `--danger`) → sticky local nav for settings/product-detail.
- **`Metastrip`** — `.metastrip` (`.ms__code` mono accent w/ tick, `.ms__type` + dot, `.ms__bars` impact, `.ms__owner`) → the detail-header spec strip. Replaces old chip rows.
- **`Breadcrumb`** — `.crumb` / `.crumb__link`.

## Tier 6 — Data viz (SVG, from ui.js)

- **`Gauge`** — `UI.gauge(value,{label,display,color})` / `.gauge` → half-gauge (confidence), accent arc.
- **`Ring`** — `UI.ring(value)` → small progress ring.
- **`Bars`** — `UI.bars(values,{highlight})` → mini bar sparkline.
- **`Spark`** — `UI.spark(values,{interactive,labels,format})` / `.spark` → line sparkline; interactive adds crosshair + dot + tooltip tracking the line.
- **`Ladder`** — `UI.ladder(done,total,current)` / `.ladder` → segmented step-ladder progress.
- **`Cluster`** — `.cluster` / `.cluster-list` → labeled bar-chart rows (Identify signal clusters).

## Tier 7 — Composite / domain (compose the above; heavy screens)

- **`KanbanBoard`** — `.kb` / `.kb-col` / `.kb-card` → columns + draggable cards (Act board, My Tasks). Card = mono id + title + labels + foot.
- **`ListView`** — `.lst` / `.lst-row` / `.lst-group` → grouped list w/ fixed columns (title/assignee/priority/status/est/due).
- **`TicketCard` / `TicketPage`** — `.act-ticket` (sticky sidebar) / `.tkpage` (full detail, editable title, `__grid` main+332px rail).
- **`Gantt`** — `.gantt` (rows/bars, done/blocked states) → timeline (per Act spec; see act.css).
- **`WorkflowBuilder`** — `.wfm-*` (list/states) + `.wfc-*` (node canvas, ports) → customizable typed workflows.
- **`InboxItem` / `NotificationCard`** — `.inbox-item` (+unread/active, swipe archive/delete) · `.nmedal` (tinted medallion) · `.ntag` · `.nread` (centered reading pane). 8 notification types each with own template (see inbox.js).
- **`MessageBubble` / `ChatComposer` / `Reaction`** — `.msg` (user bubble vs agent answer) · `.chat__composer` (needs `min-height:0` up the flex chain) · `.react` (+`--me`, `--add`).
- **`LiveChatRow`** — `.lc-row` (+active) → Slack-style list row (avatar/hash + name + last msg + time + unread badge).
- **`KPIs`** — `.kpis` / `kpi()` → metrics in ONE hairline-separated frame divided by `border-left`, NOT a box per metric. Hero number gets `--accent`; deltas `.delta--up/--down` (color=good/bad).

## Tier 8 — States

- **`EmptyState`** — `.empty` (dashed-frame icon + muted text).
- **`Thinking`** — `.thinking` (bobbing accent dots — the "agent thinking" state).
- **`Spinner`** — `.spin`. · **`Skeleton`** — `.skel` (shimmer).

---

## Do-NOT-invent list
The user has explicitly rejected bespoke boxy cards. Before building anything new, find it above. Specifically **do not** create custom bordered metric/solution/team cards — express metrics through `KPIs`, impact through `.tk__row` hairline rows, tasks through flat `.xrow`, sections through `block()` with a hairline top divider + strong ink label. Reuse `Card`, `Table`, `Chip`, `MergedList`, `DrailCard`, `Metastrip`. (See DESIGN-RULES §Don't invent components.)
