# CLAUDE.md

Canonical facts for anyone (human or agent) working in this repo. If something
here conflicts with an older doc, this file wins.

## What this is

The marketing website for **Vernais**, the product. **Atmosphor** is the company
(Vernais is to Atmosphor as a product is to its maker). Vite 6 + React 19 +
TypeScript (strict), client-side routed. No backend — it's a static SPA.

## Source of truth

- **Pages, routes, nav, footer:** [`src/pages/registry.ts`](src/pages/registry.ts).
  Each entry has `path`, `label`, `Component`, and optional `nav` (`'main'` |
  `'product'`) and `footer` (column name). Add a page there once; it appears in the
  router, `SiteNav`, and `Footer`. (There is no `showInNav` field — that's an old
  doc.)
- **Architecture + "add a page":** [ARCHITECTURE.md](ARCHITECTURE.md).
- **Design system:** [`docs/design-system.md`](docs/design-system.md) (see the color
  caveat below).

## Brand color: accent is BLUE, not orange

The design doc contains historical sections that specify an orange accent
(`#ff6300`). The live site is **blue**. Use blue:

- `#3f7fb8` — accent text on light backgrounds
- `#a7d0ef` — accent text on dark backgrounds
- `#5b9bd5` — accent fills

Eyebrows, stat numbers, and bullets stay muted grey. Accent is rationed, never a
new color/class.

## Brand marks

The nav and footer wordmarks on both sites are **images, not text**. The shipped
lockups are **white ink**, because every brand surface is dark (nav is
`rgba(9, 9, 11, 0.92)` glass, footer is `#000`). Size them with `height`; width
follows the aspect. Nav is 24px, footer is 30px.

- Vernais site: `/assets/brand/vernais-logo.png`
- Atmosphor site: `sites/atmosphor/assets/atmosphor-logo.png`

The dark-ink masters live in [`design/brand/`](design/brand/README.md) and are never loaded by a
page (the atmosphor master is 1.4MB). Regenerate every derived file, including
favicons, with `python3 scripts/build-brand-assets.py`.

Atmosphor stays **text** on the Vernais site (hero eyebrow, legal entity, emails,
socials). Its logo is only used on `sites/atmosphor/`.

## Page rendering

- **18 pages inject raw HTML**: `import markup from './x.markup.html?raw'` rendered
  by `PageShell` via `dangerouslySetInnerHTML`.
- **2 pages are pure React JSX**: `book-a-demo` and `sign-in`.
- **CSS is scoped** under a `.<name>-root` class by `scripts/scope-css.mjs`. The
  raw source stylesheets are not in the repo, so the scoped `src/pages/*/*.css`
  files are the source of truth — hand-edit carefully (keep the `.<name>-root`
  prefix on every selector).

## Copy conventions

- **No dashes in visible text** — no em dash, en dash, or spaced hyphen. Use comma
  / colon / period / "to". Keep genuine compound hyphens (`real-time`,
  `AI-powered`, `end-to-end`).
- **Numerals**, not words: "40 tools", "18 connectors", "11 stages" (a customer has
  40 tools/sources; Vernais offers 18 connectors; the reasoning engine is 11
  stages — these are different, never phrase them as contradictory).
- Dead/placeholder CTAs point at `/book-a-demo`.

## Before you push

Run `npm run verify` (typecheck + lint + format check + build). It must be green.
