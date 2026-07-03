# START HERE — Handover Instructions

You (the AI implementing the product) have been given the `app/` folder. This is the
**reference implementation and design source of truth** for the target UI. It is a complete,
self-contained vanilla-JS SPA (mock data, no backend). **Do NOT run it as the product and do NOT
copy its raw HTML-string/vanilla code into a React app.** Use it as the exact spec for how each
screen and component must look and behave, and reproduce it in the product's React/Next.js stack.

## ⛔ The one rule that prevents failure
**Do not implement everything at once. Do not do multiple screens in one pass.** Work through the
order below **one unit at a time**, and VERIFY each unit before starting the next. Bundling the
whole app into one request is what produces inconsistent, hallucinated output. Small, verified units
are what produce a faithful result.

## Read these first, in this order
1. `app/design-contract/README.md` — the strategy and the per-screen prompt template.
2. `app/design-contract/react-conversion-plan.md` — how to turn the vanilla components into a React package.
3. `app/design-contract/DESIGN-RULES.md` — the non-negotiable rules. Obey ALL of them, every unit.
4. `app/design-contract/component-catalog.md` — the component vocabulary. Compose from it; never invent.
5. `app/design-contract/tokens.css` + `tokens.json` — the ONLY allowed color/size/spacing values.

## Starter component library
`app/design-contract/atmos-ui.tsx` is a ready-to-use React port of the core components
(Button, Chip, Select, Modal, Drawer, Menu, Toast, Avatar, inputs, etc.), tokens-driven and
sharp-cornered. Copy it into the product (e.g. `src/atmos-ui.tsx`), import `tokens.css`, wrap the
app in `<AtmosProvider>` (+ optional `<AtmosApp>` for density). Build the remaining components
(Table, Kanban, Gauge/Spark, DatePicker, PersonCard, shell/nav, composite screens) into the SAME
file/folder, one at a time, each render-diffed against its `app/` reference before use.

## The reference source (what "same to same" means)
- Tokens / global rules: `app/css/atmosphor.css` (THE source of truth).
- Components: `app/js/ui.js` (`UI.modal/drawer/menu/dd/personCard/avatar/brandLogo/fileBadge/gauge/spark/...`).
- Per-screen layout & markup: `app/js/views/<screen>.js` + `app/css/views.css` (and `app/css/act.css` for the Act board).
- **IGNORE** the older token vocabulary — do not use `--ink/--canvas/--pearl` or anything outside `app/css/`. Only `atmosphor.css` tokens are valid.

## Order of work
1. **Set up tokens + density:** import `tokens.css` globally; add a root `zoom` density wrapper and an overlay portal host at `<body>` (see react-conversion-plan.md).
2. **Build the component library (`atmos-ui`) — ONE component at a time.** Order: OverlayHost → primitives (Button, Chip, Input, Select, Switch, Checkbox, Avatar, BrandLogo, FileBadge, Badge) → overlays (Modal, Drawer, Menu, DatePicker, PersonCard, FileViewer, Toast) → surfaces/lists/tables → nav/shell → data-viz → composite.
   - After each component: render it beside the `app/` original in the SAME states and confirm they match. Only then continue.
3. **Migrate screens — ONE screen at a time**, using the prompt template in README.md. For each screen: reproduce the `app/js/views/<screen>.js` layout using `atmos-ui` components + real product data. Verify against the reference before the next screen.

## Hard constraints (fail the unit if violated)
- Only `var(--token)` values for color/spacing/radius/type. **No raw hex, no raw px.**
- **No native `<select>`** — use the `Select`/`dd` component.
- **All popups/overlays: `border-radius: 0`** (sharp corners).
- Reuse the CSS **verbatim** — do not "clean up" or rewrite `atmosphor.css`/`views.css`.
- **Do not invent components.** If it's not in `component-catalog.md`, ask; don't create a bespoke card.
- Keep the product's data/logic; replace only presentation.

## Definition of done (per unit)
Render-diff against the `app/` reference is ~empty · lint passes (no raw values, no `<select>`) ·
every DESIGN-RULES.md rule holds. Then, and only then, move to the next unit.
