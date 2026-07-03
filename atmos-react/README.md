# atmos-react

The `frontend_map` Atmos UI, converted to a **Next.js (App Router) + React + TypeScript**
frontend you can wire to your backend. This is **Path B**: this app *replaces* the old
frontend; the reference vanilla SPA (`../app`) is kept only to convert screens from and to
render-diff against.

## Run it
```bash
cd atmos-react
npm install
npm run dev      # http://localhost:3000  →  redirects to /initiatives
```
Every route already renders (as a labeled placeholder), so the shell, nav, theme, and density
work on day one. You convert screens one at a time into real pages.

## How it's organized (so conversion can't go sideways)
```
app/
  layout.tsx            root: fonts + globals + <Providers>
  globals.css           imports the REAL design-system css, VERBATIM (styles/*)
  styles/               atmosphor.css · app.css · views.css · act.css · tokens.css  (copied from ../app/css)
  page.tsx              /  →  redirect to /initiatives
  (app)/                route group with the shell (sidebar + subnav + topbar)
    layout.tsx          wraps children in <AppShell>
    <section>/page.tsx  one per nav item — currently <PageStub>, convert these
    initiatives/[id]/…  detail routes
  auth/page.tsx         full-screen route (OUTSIDE the shell group)
components/
  atmos-ui.tsx          THE shared component library (Button, Select, Modal, Menu, Toast, …)
  Icon.tsx              app icon set (extend from ../app/js/icons.js as needed)
  providers.tsx         StoreProvider + AtmosProvider
  shell/                Sidebar · Topbar · AppShell  (faithful port of shell.js)
  PageStub.tsx          the placeholder every un-converted route renders
lib/
  nav.ts                sidebar nav (ported from shell.js NAV)
  store.tsx             theme + density state (ported from shell.js)
  data.ts               ← THE BACKEND SEAM. swap mock getters for fetch(). nothing else changes.
docs/                   the design contract (rules, catalog, tokens) — read before converting
```

## The two rules that keep it consistent
1. **Styling has ONE source:** the copied `styles/*.css` (real class names) + tokens. Never rewrite it.
   - Static markup / layout → use the **real atmosphor classes** (`.view__pad`, `.tbl`, `.drail`, `.phead`, …).
   - Interactive / stateful UI → import from **`atmos-ui`** (`<Button>`, `<Select>`, `<Modal>`, `<Menu>`, `useToast`).
2. **Backend lives only in `lib/data.ts`.** Components call typed getters; you swap their bodies for `fetch()`.

## Converting screens
Do it **one at a time**, verify each against the reference before the next. See
[docs/CONVERSION-GUIDE.md](docs/CONVERSION-GUIDE.md) and the per-screen checklist in
[SCREENS.md](SCREENS.md). The shell (`components/shell/*`) is the worked example of a faithful port.

## Honest status
Scaffold + shell + backend seam + shared library are in place and the app runs. The 22 screens
are **placeholders** to be converted in verified batches — this is deliberate: converting them all
in one shot is the big-bang that produces inconsistency. Also note this project hasn't been compiled
in the authoring environment — run `npm install` and fix any version-specific type nits (Next 15 / React 19).
