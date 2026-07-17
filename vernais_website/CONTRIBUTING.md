# Contributing

This is the marketing website for **Vernais** (the product), made by **Atmosphor**
(the company). It is a Vite + React + TypeScript static SPA.

## Start here

- **[CLAUDE.md](CLAUDE.md)** — the canonical facts: brand, accent color, copy
  conventions, and the source of truth for pages. If any other doc conflicts with
  it, CLAUDE.md wins.
- **[ARCHITECTURE.md](ARCHITECTURE.md)** — how the app is structured and how to add
  a page. Read it before adding a page.
- **[docs/](docs/)** — the design system, the full site copy, and the
  motion-graphics build bible.

## The one rule before you push

Run `npm run verify` (typecheck, lint, format check, tests, build). It must be
green. CI runs the same checks on every pull request.

## Conventions

- Pages, routes, nav, and footer are all driven by
  [`src/pages/registry.ts`](src/pages/registry.ts). Add a page there once and it
  appears everywhere.
- No dashes in visible site copy; numerals, not words (see CLAUDE.md).
- The brand accent is blue, not orange (see CLAUDE.md).
- If you change a motion graphic, edit its source under `design/motion-card-briefs/`, then
  run `npm run sync-motion` and commit the regenerated `public/motion/`.
