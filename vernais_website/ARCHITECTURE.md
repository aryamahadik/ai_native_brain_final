# Architecture

A Vite + React + TypeScript multi-page marketing site for **Vernais**. Pages are
self-contained feature folders wired together by a single **page registry**, so
adding a page touches one folder and one line.

## Tech stack

| Concern            | Choice                                                 |
| ------------------ | ------------------------------------------------------ |
| Build / dev server | Vite 6                                                 |
| UI                 | React 19                                               |
| Routing            | react-router-dom 6 (`BrowserRouter`)                   |
| Language           | TypeScript (strict)                                    |
| Lint / format      | ESLint 9 (flat config) + Prettier                      |
| Code splitting     | `React.lazy` per route + a stable `react-vendor` chunk |
| Resilience         | app-wide `ErrorBoundary` + a `path="*"` 404 route      |

## Directory layout

```
src/
  main.tsx                 # entry: mounts <App/> in <BrowserRouter>; loads global CSS
  app/
    App.tsx                # composition root: <ErrorBoundary><AppRoutes/></ErrorBoundary>
    routes.tsx             # builds <Routes> from the registry + 404 catch-all + nav hooks
  pages/
    registry.ts            # ⭐ single source of truth: every page + its nav/footer metadata
    home/                  # one folder per page — component + markup + css (+ optional init)
      HomePage.tsx
      home.markup.html     #   raw markup (imported ?raw), injected by PageShell
      home.css             #   page styles, scoped under .home-root
      initHome.ts          #   optional imperative glue, run from a useEffect
    ai-brain/  integrations/  pages/  live-chat/  virtual-meet/  tickets/
    external-scraping/  how-it-works/  workflow/  pricing/  docs/  team/
    contact/  security/  book-a-demo/  sign-in/  terms/  privacy/
    not-found/             # 404 page rendered by the router's path="*"
  components/              # shared, reusable UI
    SiteNav/               #   top nav (reads the registry for its links)
    Footer/                #   site footer (reads the registry for its columns)
    PageShell/             #   standard chrome for a markup page
    ErrorBoundary/         #   catches render/lazy-load failures -> reload prompt
    RouteFallback/         #   lightweight Suspense fallback while a route chunk loads
  lib/                     # shared, framework-level hooks + glue
    initMotion.ts          #   IntersectionObserver reveal/count-up machinery (all pages)
    useBodyBackground.ts   useScrollToTop.ts   useSpaLinks.ts
  styles/                  # global stylesheets
    tokens.css  placeholders.css  motion.css   #   loaded on every route (main.tsx)
    motion-graphics.css    #   home only — imported by HomePage so it code-splits
    legal.css              #   shared by /terms and /privacy
scripts/
  scope-css.mjs            # namespaces a raw stylesheet under a page-root class
public/
  assets/                  # committed static assets (served at /assets/...)
  _redirects               # SPA deep-link fallback for Netlify / Cloudflare Pages
```

**Rule of thumb:** page-specific code lives in `pages/<name>/`; anything reused by
two or more pages lives in `components/`, `lib/`, or `styles/`.

## The page system

Most pages are rendered from their original HTML/CSS by injecting the markup and
scoping the stylesheet — this keeps pages pixel-identical to their source while
still being real React routes.

- **Markup** is imported with Vite's `?raw` suffix and injected via
  `dangerouslySetInnerHTML` inside `PageShell`.
- **CSS is scoped** under a page-root class (`.home-root`, `.pricing-root`, …) by
  `scripts/scope-css.mjs`, so multiple full-page stylesheets — each defining
  `body`/`:root` — coexist without colliding. The scope script maps `:root`,
  `html`, and `body` onto the page-root class.
- **`PageShell`** provides the shared chrome for a markup page: the `SiteNav`, the
  scope-classed wrapper, an optional shared `Footer`, and a per-route body
  background.
- **Two pages are pure React JSX** (no markup injection): `book-a-demo` (an
  interactive calendar/time booking widget) and `sign-in` (a form). They render
  `SiteNav`/`Footer` directly instead of via `PageShell`.
- **Routing + nav + footer read from `registry.ts`.** The router maps it to
  `<Route>`s; `SiteNav` maps `nav` entries to links (`'main'` link or the
  `'product'` mega-menu); `Footer` maps `footer` entries to columns.
- **Resilience:** `App.tsx` wraps the routes in an `ErrorBoundary` (so a stale
  lazy-chunk after a deploy degrades to a reload prompt, not a blank screen), and
  `routes.tsx` adds a trailing `path="*"` that renders `not-found/`.

## Build strategy

- **Per-route code splitting:** registry entries are `React.lazy`, so each route
  ships its own JS + CSS chunk and loads on demand.
- **Stable vendor chunk:** `vite.config.ts` `manualChunks` groups React, react-dom,
  scheduler, and the router into a `react-vendor` chunk. It rarely changes, so
  returning visitors don't re-download React every time the app shell's hash
  changes. The app-shell entry chunk is ~9 KB as a result.
- **Home-only CSS:** `motion-graphics.css` (~116 KB) is imported from
  `HomePage.tsx`, not `main.tsx`, so it code-splits into the home chunk instead of
  loading on all 20 routes.

## Adding a new page (3 steps)

Say you want an `/about` page from a raw `about.html` + `about.css`.

**1. Create the folder** `src/pages/about/` with:

- `about.markup.html` — the `<body>` inner markup of the source page.
- `about.css` — scope the raw stylesheet first:
  ```bash
  npm run scope-css raw/about.css about-root src/pages/about/about.css
  ```
- `AboutPage.tsx`:
  ```tsx
  import markup from './about.markup.html?raw';
  import './about.css';
  import { PageShell } from '@/components/PageShell/PageShell';

  export function AboutPage() {
    return <PageShell rootClass="about-root" markup={markup} footer />;
  }
  ```
  (If the page needs imperative JS, add an `initAbout.ts` and call it from a
  `useEffect`, like `home/`.)

**2. Register it** in `src/pages/registry.ts`:

```ts
{
  path: '/about',
  label: 'About',
  nav: 'main',          // 'main' link or 'product' mega-menu (omit to hide from nav)
  footer: 'Company',    // footer column (omit to hide from footer)
  Component: page(() => import('./about/AboutPage'), 'AboutPage'),
},
```

**3. Add any referenced assets** under `public/assets/`.

Run `npm run verify` to confirm typecheck, lint, format, and build all pass.

## Conventions

- **Imports:** use the `@/` alias for cross-feature imports (`@/components/...`,
  `@/lib/...`); relative imports within the same feature folder.
- **File names:** page components `PascalCase.tsx`; markup `<name>.markup.html`;
  styles `<name>.css`; hooks `useThing.ts`; imperative glue `initThing.ts`.
- **CSS isolation:** page CSS is scoped by `scope-css`. The raw source stylesheets
  are not kept in the repo, so the scoped `*.css` files are the source of truth —
  edit them carefully (the `.<name>-root` prefix must stay on every selector), or
  re-derive from a raw file with `scope-css`. Shared component CSS (e.g.
  `SiteNav.css`) is namespaced by a unique class prefix instead.
- **Copy:** no dashes in visible text; numerals over words; see
  [CLAUDE.md](CLAUDE.md).

## Design reference

`docs/design-system.md` is the design source of truth — tokens, components,
motion, and a content→UI playbook. The live accent is **blue**, not the orange
some historical sections of that doc show (see [CLAUDE.md](CLAUDE.md)).
