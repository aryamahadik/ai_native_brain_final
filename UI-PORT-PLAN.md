# UI Port Plan — `atmos-react` (design) → `frontend/` (real product)

Phase 0 recon output. **No code is written until this plan is approved.**

---

## ⭐ CURRENT SESSION (2026-07-03) — ADOPT + FINISH

The detached "wave port" (Phase-1 foundation + Waves 1-4, commits `811d0ab..5985410`) was built on top
of the branch but never merged. **This session:** user chose *adopt + finish*.
- **`ui-port` fast-forwarded `4c06c57 → 5985410`.** The atmos-react port is now LIVE.
- **Verified:** `next build` = 24 pages, exit 0. `next dev` :3000 → 200 (6347 modules, clean).
  Stack up: ArcadeDB :2480 · backend :8000 (auth-gated) · frontend :3000. No broken CSS imports.

### Remaining work (this session)
1. ✅ Adopt (fast-forward) + baseline build/run.
2. ✅ **Audit** — 21-agent read-only fidelity + crash audit. Worst: calendar(38), shell(58), data(58),
   initiatives(58), chat(62). Root causes: (a) the port MISSED re-authoring some stub components left
   by the CSS-strip (return null / `<></>` / blank className) — real crashes/blanks; (b) invented class
   names not in the copied CSS (calendar); (c) target-only feature surfaces with no CSS.
3. ✅ **Foundation (shared, serial):** Icon glyphs (back/minus/dot/fit) · `app/styles/additions.css`
   (legacy-token compat shim + banner/callout--danger/dot--muted/swatch/tbl__row--active/menu__group/
   atmosphor-mark) wired into globals.css · **shell wrapper restored** in `app/page.js` (`.app` density-zoom
   root + `.main`/`.view` + chat keep-alive display toggle — all were stripped/blank).
4. ✅ **Wave A (crash stubs + SVG-viz tail)** — 17/17 restored from `dfe9406^` originals. Each created a
   scoped CSS file where its companion CSS was deleted.
5. ✅ **Server-fix checkpoint** — TWO bugs found + fixed: (a) two competing `next dev` on :3000 corrupted
   `.next` → 500 (killed both, cleaned, one clean server); (b) `*/`-in-comment premature-close in
   `EvidenceGraph.css` + `catCharts.css` broke cssnano build. **Now: `next build` 24/24 green · :3000 → 200
   · app renders, no error overlay.**
6. ✅ **Wave B (section fidelity)** — 17/17 sections fixed vs reference. Calendar authored a 481-line
   scoped `calendar.css` (195 selectors) + aligned core-grid classes; initiatives spliced the full
   pre-strip detail tail + a scoped `initiatives.css`; every section got its scoped CSS.
7. ✅ **Cleanup wave** — static scan caught 7 files the waves missed/left blank (viz/EvidenceGraph,
   HypothesisBoard, ImpactCharts, TimelineDiagram, InvestigationViz, products/art, InitiativesPage list).
   All restored from `dfe9406^`; missing `ImpactCharts.css` created; InitiativesPage `Logo` helper restored.
8. ✅ **Verified:** `next build` 24/24 green · **ZERO render stubs** across all components (blank-className /
   `<></>` / `return null`-first all eliminated) · all CSS imports resolve · no `*/`-in-comment bugs ·
   :3000 clean (200, single listener, no error overlay).
9. ⬜ **Runtime browser smoke** — BLOCKED this session: Chrome extension not connected + no headless
   browser installed. Substituted comprehensive static runtime-safety scans (stubs + build + imports).
   App is live on :3000 for manual click-through.

### Recurring gotchas (documented for future waves)
- **`*/` inside a CSS comment's prose** → premature comment close → cssnano build failure for the WHOLE app
  (hit 3× this session: EvidenceGraph.css, catCharts.css, livechat.css). ALWAYS full-build after CSS-authoring
  + scan comments. Agents authoring CSS must be told: never put `*/` in comment text.
- **Two `next dev` on :3000** → shared `.next` corruption (routes-manifest ENOENT) → 500. Run ONE server;
  build in isolation with the dev server stopped (`rm -rf .next && next build`).
- **The wave port MISSED re-authoring several stub components** (helpers buried in big files + util/viz files
  the CSS-strip had blanked). Static stub-scan (`<tag  >` / `<></>` / `return null`-first) is the reliable
  finder — run it after every wave.

⚠️ GOTCHA (recurring): agents authoring CSS comments can drop a literal `*/` in prose → premature comment
close → cssnano build failure. ALWAYS full-build after a CSS-authoring wave; scan new CSS for `*/` in comments.

Method note: the strip's pre-strip originals live at `dfe9406^`; restoring className/JSX from there +
the legacy-token bridge is the faithful, low-risk restoration path.

### Reference ↔ target file map (per section)
- shell/nav: `components/shell/*` + `lib/nav.ts` → `app/page.js`, `MasterPanel.js`, `TopBar.js`
- dashboard → `dashboard/DashboardPage.js` · inbox `inbox/{page,Subnav}` → `inbox/InboxPage.js`
- pages `pages/{page,Subnav}` → `pages/*` (16) · products `products/{page,Subnav,[id]}` → `products/{ProductsPage,WorkflowsEditor,art}.js`
- integrations `integrations/{page,Subnav}` → `integrations/*` + `IntegrationsPage.js`
- livechat `livechat/{page,Subnav}` → `livechat/*` (13) · data `data/{page,Subnav,Graph,*.ts}` → `data/*` (7) + `GraphPage.js`
- initiatives `initiatives/{page,Subnav,[id]}` → `initiatives/*` (9) · tasks `tasks/{page,Subnav}`+`TicketDetail`+`CreateTaskModal` → `tasks/MyTasksPage.js` + `act/*`
- chat `chat/{page,Subnav}` → `chat/*` (6) + `Investigation*.js` · calendar `calendar/{page,Subnav}` → `calendar/*` (12)
- settings `settings/{page,Subnav}` → `settings/SettingsPage.js` · activity → `activity/ActivityLog.js` · billing → `billing/PlanSelection.js`
- launches → `launches/*` (4) · team → `team/TeamPage.js` · reports → `reports/*` (2) + `report/*` · help → `help/HelpPage.js`
- storage (target-only, no ref) → `storage/*` (2) · auth/onboarding `app/auth/page.tsx` → `auth/*`

---

## 0. The two codebases (paths filled in)

| | Path | What it is |
|---|---|---|
| **TARGET** | `frontend/` (backend at repo root, API on `:8000`) | The REAL product. Next.js **App Router + React 19 + JavaScript**. Live backend, auth, workspaces, data, routing, business logic — all working. |
| **REFERENCE** | `atmos-react/` | Fully-designed **Next.js + React 19 + TypeScript** implementation of the SAME product on the "Atmosphor" design system. ~20 real screens, a 926-line shared `atmos-ui.tsx`, a done shell + per-section subnavs, the design-system CSS verbatim, and a typed `lib/data/*` mock seam. **The design source of truth.** |

### Current TARGET base state (verified — critical)
The frontend is at commit **`dfe9406` "Strip all CSS, styling, and visual UI (raw redesign base)"**:
- **0 CSS files, 0 bytes.** No `globals.css`, no design-system CSS.
- **All `className` attributes stripped** from components (16 JS-referenced load-bearing classes kept, e.g. `cw-thread`, `menu`, `pcard`, `lc-picker`). All inline `style={}` stripped.
- Rendering of **icons, avatars (`lib/avatars` `Avatar` → `return null`), workspace logos, charts/force-graph is neutralized**.
- **BUT** every component's **data flow, state, handlers, props, and the API layer are 100% intact and compile.** It's bare unstyled markup with live wiring.

➡️ This means the port is *not* "restyle legacy CSS" — it's **"re-author each screen's markup + classes from the reference, using the ported design system + shared components, keeping the existing data/handlers."** No legacy CSS/classes to conflict with — a clean install.

---

## 1. Architecture reconciliations — **DECISIONS NEEDED (my recommendation in bold)**

These 4 choices shape everything. I recommend defaults; flag any you want changed.

1. **Language: keep JS, port `.tsx` → `.jsx`.** **Recommended.** The whole `frontend/` is `.js`; adopting TS app-wide is a large, orthogonal change. Port atmos-react's TSX by stripping type annotations. *(Alt: migrate frontend to TS — bigger, not advised now.)*

2. **Routing: keep the single-page `activeSection` shell.** **Recommended.** `frontend/app/page.js` is a single stateful orchestrator (auth gate → workspace gate → `shell(content)`, sections switched by `activeSection`, content keyed by `activeWorkspaceId`, persistent Chat, window-event deep-links). atmos-react uses app-router routes — but its **screen designs** map cleanly onto frontend's **section components**. We adopt atmos-react's *shell design + per-screen layouts*, NOT its routing. *(Alt: convert to app-router — would rewrite auth/workspace/deeplink plumbing; not advised.)*

3. **One `atmos-ui` library.** There are two today: `frontend/components/atmos-ui/*` (60 exports, correct structure, but **stubbed bodies + no CSS**) and `atmos-react/components/atmos-ui.tsx` (926 lines, **complete + styled**). **Recommended: make `frontend/components/atmos-ui/` the single source of truth by porting atmos-react's real implementations into it** (keeping frontend's export surface + import path `@/components/atmos-ui`, splitting the single file into the existing folders). *(Alt: drop-in a single `atmos-ui.jsx` copy — simpler but abandons the existing granular structure.)*

4. **Avatar canonical impl.** Two exist: `lib/avatars.js` (local deterministic **SVG**, id `a1…a100`, offline) vs atmos-react's `Avatar` (remote `api.dicebear.com` URL, name-seeded). **Recommended: keep `lib/avatars.js` (offline, no network dependency — right for a real product); un-stub it and have the atmos-ui `<Avatar>` delegate to it**, preserving the `data-pname` PersonCard hook. *(Alt: use remote DiceBear like the reference — adds a network dependency per avatar.)*

**Also confirmed (no decision needed):** theme = `data-theme` on `<html>` (dark default, tri-synced via `localStorage.theme`) — both apps already do this. Density = atmos-ui `zoom` (`0.8` default) with `positionAnchored` overlay math — both already do this. My earlier-in-session CSS restyle was discarded by the reset; nothing to reconcile there.

---

## 2. Phase 1 — Foundation / shared layer (port FIRST, in this order)

The shared layer everything composes from. Port + verify each before screens.

| # | Unit | Source (`atmos-react/`) | Target (`frontend/`) | Notes |
|---|---|---|---|---|
| 1.1 | **Design-system CSS** (verbatim) | `app/styles/{atmosphor,app,views,act,tokens}.css` | `frontend/app/styles/*` + import in `globals.css` | Copy verbatim (never rewrite). Add the legacy token bridge on `:root` (proven pattern). Tokens + base + all real classes (`.view__pad`,`.tbl`,`.phead`,`.drail`,`.kpis`,`.subnav*`,`.nav-*`, act `.tkt-*`/`.kb-*`). |
| 1.2 | **globals.css + layout** | `app/globals.css`, `app/layout.tsx` | `frontend/app/globals.css`, `app/layout.js` | Import styles/*, fonts (Inter + IBM Plex Mono). Keep frontend's pre-hydration `themeInit` + `import '@/lib/apiFetch'` (auth cookie — **must not drop**). |
| 1.3 | **Icon** | `components/Icon.tsx` (~70 glyphs) | un-stub `frontend/components/…/Icon` + `atmos-ui/Icon.js` | Reconcile MasterPanel's `'i-spark'` ids vs atmos-ui `'spark'` names → one map. |
| 1.4 | **Avatar / logos** | (keep frontend's) | un-stub `lib/avatars.js` (`return null`), `lib/workspaceLogos.js` | Decision #4. atmos-ui `<Avatar>` delegates to `lib/avatars`. |
| 1.5 | **atmos-ui library** | `components/atmos-ui.tsx` | populate `frontend/components/atmos-ui/*` | Decision #3. Primitives (Button/Chip/Input/Select/Switch/Checkbox/Avatar/BrandLogo/FileBadge/Segmented/Tabs/Ladder…), overlays (Menu/Select/Modal/Drawer/DatePicker/Tooltip), providers (AtmosProvider/useToast, FileViewer, PersonCard), data-viz (Gauge/Ring/Bars/Spark/KPIs), nav (Subnav/Metastrip/PhaseNav/StepRail/SettingsNav/Breadcrumb), surfaces (Card/Tile/MergedList/DrailCard), tables (Table/ActTable), states (EmptyState/Thinking/Spinner/Skeleton). |
| 1.6 | **App shell** | `components/shell/{AppShell,Sidebar,Topbar}.tsx` + `SUBNAV` registry | re-skin `components/MasterPanel.js`, `TopBar.js`, `WorkspaceTransition.js` | Keep frontend's real wiring (workspace switcher, auth account/presence, collapse, deep-links); adopt atmos-react's shell **design** (`.side`/`.brand`/`.ws`/`.nav-*`/`.acct`, `.topbar`, `.subnav`). Subnav slot rendered by frontend's shell. |
| 1.7 | **Shared Act components** | `components/{CreateTaskModal,TicketDetail}.tsx` | `frontend/components/act/*` | Used by Tasks + Initiatives Act pane — port together, wire to `actApi`. |
| 1.8 | **Pipeline proof** | — | ONE screen end-to-end (**recommend `reports`** — static, low-risk) | Validates tokens + atmos-ui + shell + data-wiring together before scaling. |

---

## 3. Mapping table — every TARGET section ↔ REFERENCE counterpart

Tags: **(A) MATCH** = port directly · **(B) REF-ONLY** = ref has UI target lacks · **(C) TARGET-ONLY** = build last, no ref design.

| TARGET section | mounted component | data client(s) | REFERENCE counterpart | tag | notes |
|---|---|---|---|---|---|
| **reports** | `reports/ReportsPage.js` | static `reportsData` | `reports/page.tsx` | **A** | static both sides → easiest. Pipeline-proof screen. |
| **help** | `help/HelpPage.js` | static | `help/page.tsx` | **A** | 3-col doc reader; static. |
| **team** | `team/TeamPage.js` | `teamApi`,`workspaceApi` | `team/page.tsx` | **A** | KPI strip + members table + invite modal. |
| **activity** | `activity/ActivityLog.js` | `activityApi` | `activity/page.tsx` | **A** | feed table + audit drawer. |
| **launches** | `launches/LaunchesPage.js` | `launchesApi` | `launches/page.tsx` | **A** | metric-card grid + sparklines. |
| **dashboard** | `dashboard/DashboardPage.js` | `dashboardApi` | `dashboard/page.tsx` | **A** | KPI strip + panel grid + charts. |
| **billing** | `settings/SettingsPage.js` (pane) | `billingApi` | `billing/page.tsx` | **A** | ⚠ frontend billing = a Settings pane; port billing layout INTO SettingsPage. |
| **inbox** | `inbox/InboxPage.js` | `meetingsApi`,`livechatApi` | `inbox/page.tsx` (+`Subnav`) | **A** | split rail + reading pane; has subnav. |
| **pages** | `pages/PagesPage.js` | `pagesApi` | `pages/page.tsx` (+`Subnav`) | **A** | Notion editor; subnav = page tree. |
| **products** | `products/ProductsPage.js` | `productsApi` | `products/page.tsx` + `products/[id]` | **A** | tile grid → detail tabs (Overview/Settings). |
| **integrations** | `IntegrationsPage.js` (root) + `integrations/*` | `chatApi`,`integrationsApi` | `integrations/page.tsx` (+`Subnav` w/ `apps`) | **A** | catalog → detail workspace; Connect&Sync sub-UI = **C** (below). |
| **livechat** | `livechat/LiveChatPage.js` | `livechatApi`,`livechatSocket` | `livechat/page.tsx` (+`Subnav`) | **A** | split thread + details rail; WS live seam. |
| **data** | `data/DataPage.js` (+`DataGraphView`) | `dataApi`/`graphApi` | `data/page.tsx` + `data/Graph.tsx` | **A** | table ↔ cluster-graph ↔ explorer; drawers. |
| **initiatives** | `initiatives/InitiativesPage.js` (+ 8 subviews) | `initiativesApi`,`graphApi` | `initiatives/page.tsx` + `initiatives/[id]` | **A** | list (table/kanban) → phase-rail detail (1840-line ref). Heaviest. |
| **tasks** (My tasks) | `tasks/MyTasksPage.js` | `actApi` | `tasks/page.tsx` (+`Subnav`) | **A** | Act board; shares `CreateTaskModal`/`TicketDetail` w/ initiatives. |
| **chat** | `chat/ChatWorkspace.js` (+ ChatView…) | `chatComplete`,`chatThreadsApi`,`investigateStream` | `chat/page.tsx` (+`Subnav`) | **A** | reasoning-timeline chat design; persistent mount + SSE. |
| **calendar** | `calendar/CalendarPage.js` (+ many) | `calendarApi`,`meetingsApi` | `calendar/page.tsx` (+`Subnav`) | **A** | month/week/day + mini-cal subnav + scheduler. |
| **settings** | `settings/SettingsPage.js` | `authApi`,`workspaceApi`,`billingApi` | `settings/page.tsx` (+`Subnav`) | **A** | left pane-nav + tabbed panes + save bar. |
| **shell** (MasterPanel/TopBar/WorkspaceTransition) | — | — | `components/shell/*` | **A** | Phase 1.6. |
| **auth (sign-in)** | `auth/AuthFlow.js` | `authApi` | `app/auth/page.tsx` | **A** | brand-split sign-in. |
| **graph/KG** (embedded in Data) | `GraphPage.js`/`data/DataGraphView.js` | `graphApi` | `data/Graph.tsx` | **A** | port as Data's explorer mode. |
| **storage** | `storage/StoragePage.js` | `storageApi` | *(none)* | **C** | no ref design → build last from design language (mirror settings/billing patterns). |
| **investigation** (in Chat) | `Investigation.js`,`InvestigationViz.js`,`CitationDetailPanel.js` | `investigateStream` | *(none — chat.tsx has reasoning timeline only)* | **C** | RJR plan-card timeline + cited case-file + viz — no exact ref; use chat.tsx's timeline styling as the language, build last. |
| **onboarding / workspace-select / profile-setup** | `auth/{Onboarding,WorkspaceSelect,ProfileSetup}.js` | `authApi`,`workspaceApi` | *(atmos-react `/auth` is sign-in only)* | **C** | ref lacks these flows → build from `.auth__*` + `.choice` design language. |
| **Connect & Sync sub-UI** | `integrations/{IntegrationConnect,ConnectModal,FieldSelector}.js` | `integrationsApi` | *(ref integrations detail exists but not the field-tree)* | **B/C** | port from ref integrations detail where it maps; field-tree selector built in the design language. |
| **ScrapeDock / MeetingRoom / MeetingHost / AccountModal** | `chat/ScrapeDock.js`, `calendar/MeetingRoom.js`,`MeetingHost.js`, `auth/AccountModal.js` | various | *(none)* | **C** | target-only feature surfaces → build last. |

**B bucket is essentially empty** — the TARGET is a *superset* of the REFERENCE (it adds storage, investigation, onboarding, connect&sync, scrape, meeting rooms). So the work is **~18 MATCH screens + a Phase-4 TARGET-ONLY tail**, not reference features we're missing.

---

## 4. Phased execution + recommended screen order

- **Phase 1 — Foundation** (§2): CSS + tokens → Icon/Avatar un-stub → atmos-ui library → shell → shared Act components → prove with `reports`. *Nothing downstream starts until 1.1–1.7 are solid.*
- **Phase 2 — MATCH screens, one at a time**, simplest→hardest so the pattern is proven before the hard ones:
  1. **Static/low:** reports ✱(proof) → help
  2. **Low-med tables/cards:** team → activity → launches → dashboard → billing(pane)
  3. **Medium:** inbox → pages → products (+ detail) → integrations (catalog+detail) → livechat
  4. **High:** data (+ graph/explorer) → tasks (+ shared Act) → initiatives (+ detail, shares Act) → chat → calendar → settings
- **Phase 3 — REF-ONLY:** none (fold any partial-map bits into their host screen).
- **Phase 4 — TARGET-ONLY, LAST** (design language now fully established): storage → onboarding/workspace-select/profile-setup → Connect&Sync field-tree → investigation UI (in chat) → ScrapeDock / MeetingRoom / MeetingHost / AccountModal.

Each screen: replace bare markup with the reference layout composed from `atmos-ui` + real atmosphor classes, wired to the **existing** data client + handlers → verify in browser (renders, interactions, existing functionality intact, no console errors) → commit atomically → tick the checklist below.

---

## 5. Data-wiring seams to PRESERVE (do not rewrite backend/logic)

- `import '@/lib/apiFetch'` in `app/page.js` — sends the session cookie. **Load-bearing; keep.**
- The `app/page.js` gate order + `shell()` + `activeSection`/`activeWorkspaceId` keying + window-event deep-links (`atmos-open-*`) + `initiativeDeepLink` etc.
- **Chat stays persistently mounted** (`display:none` when inactive) — never naively unmount (kills in-flight SSE).
- Live seams: SSE `POST /api/chat/complete` (`chatComplete.js`), SSE `POST /api/investigate` (`investigateStream.js`), WS `/api/livechat/ws` (`livechatSocket.js`).
- Every screen calls its existing `lib/*Api.js` client (full inventory captured in recon). Wire the ported UI to these; add no new data logic.
- `settings` + `billing` share `settings/SettingsPage.js` (differ by `initialCategory`).
- Two static sections (`reports`, `help`) have no backend — safe to reskin freely.

---

## 6. Verification / Definition of Done (per screen + overall)

- Visual + behavioral parity with the atmos-react screen (structure, spacing, density, states: hover/active/disabled/empty/loading/error).
- Built from **atmos-ui + tokens + real atmosphor classes** — no bespoke duplication, no raw hex/px (token vars only), **no native `<select>`**, popups `border-radius:0`.
- Wired to the TARGET's real data/handlers; all existing functionality still works.
- `npm run build` clean; runs in the browser; no console errors.
- This checklist row ticked.

**Screen checklist:** ☐ reports ☐ help ☐ team ☐ activity ☐ launches ☐ dashboard ☐ billing ☐ inbox ☐ pages ☐ products ☐ products/detail ☐ integrations ☐ livechat ☐ data ☐ data/graph ☐ tasks ☐ initiatives ☐ initiatives/detail ☐ chat ☐ calendar ☐ settings ☐ auth ☐ shell ☐ **[C]** storage ☐ onboarding ☐ connect&sync ☐ investigation ☐ scrape/meeting/account

---

## 7. Open questions for approval
1. Confirm the 4 reconciliation decisions in §1 (JS-not-TS · keep single-page shell · one atmos-ui in `frontend/components/atmos-ui/` · keep local `lib/avatars`). Change any?
2. OK to bring atmos-react's `styles/*.css` in **verbatim** (the reference's own rule — never rewrite it)?
3. Screen priority order in §4 acceptable, or is there a section you want first (e.g. initiatives, since it's the flagship)?
4. Verification depth: is `npm run build` + my inspection enough per screen, or do you want a browser screenshot check each (needs the authed app running)?
5. Commit style: one atomic commit per screen on a `ui-port` branch — OK?
