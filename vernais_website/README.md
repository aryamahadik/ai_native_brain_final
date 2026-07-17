# Vernais

Marketing site for **Vernais** (by **Atmosphor**). Vite + React + TypeScript,
multi-page and client-side routed, with each page as a self-contained feature
folder wired together by a single **page registry**.

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.

## Scripts

| Command             | Does                                                         |
| ------------------- | ------------------------------------------------------------ |
| `npm run dev`       | Dev server with HMR                                          |
| `npm run build`     | Typecheck, then production build                             |
| `npm run preview`   | Serve the production build locally                           |
| `npm run typecheck` | `tsc --noEmit`                                               |
| `npm run lint`      | ESLint                                                       |
| `npm run format`    | Prettier (write)                                             |
| `npm run verify`    | Typecheck + lint + format check + build (run before pushing) |

Static assets live in `public/assets/` (committed to the repo, so a fresh clone
builds with no extra setup).

## Pages

Every page, its route, and its nav/footer placement are defined in one place:
**[`src/pages/registry.ts`](src/pages/registry.ts)**. Add a page there once and it
appears in the router, the top nav, and the footer. A `path="*"` catch-all serves
the 404 page for any unmatched URL.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the page system and a step-by-step
"add a new page" guide.

## Deploying

The site is a static SPA. `npm run build` emits `dist/`. For client-side routing
to survive deep-link refreshes, the host must rewrite unknown paths to
`index.html`:

- **Netlify / Cloudflare Pages** — handled by the committed `public/_redirects`.
- **Vercel** — add a `vercel.json` rewrite of `/(.*)` → `/index.html`.
- **nginx / S3 / other** — configure a fallback to `/index.html` (or a `404.html`).

## Docs

- **[ARCHITECTURE.md](ARCHITECTURE.md)** — structure, the page system, the build
  strategy, and how to add a page. **Read this before adding a page.**
- **[CLAUDE.md](CLAUDE.md)** — canonical facts (brand, accent color, source of
  truth) for anyone (human or agent) working in this repo.
- **[docs/design-system.md](docs/design-system.md)** — the design source of
  truth (tokens, components, content→UI playbook). Note the accent is **blue**,
  not the orange some historical sections show (see CLAUDE.md).
- **[docs/website-content.md](docs/website-content.md)** — the full marketing copy,
  page by page.
- **[docs/motion-graphics.md](docs/motion-graphics.md)** — the motion-graphics build
  bible for the animated product mockups.
