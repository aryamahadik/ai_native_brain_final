# Static assets

Everything under `public/` is served from the site root: Vite copies it into
`dist/` verbatim. Reference these with root-absolute paths, e.g.
`/assets/brand/vernais-logo.png`.

## Generated — do not hand-edit

- `brand/` (and the root-level `public/favicon-32.png`, `public/apple-touch-icon.png`)
  are produced by `scripts/build-brand-assets.py` from the masters in `design/brand`.
- `public/motion/` (a sibling of this folder, not under `assets/`) is produced by
  `scripts/sync-motion.mjs` from `design/motion-card-briefs/`. Run `npm run sync-motion` to
  refresh; CI checks it stays in sync.

## Hand-authored

`hero-bg/`, `team/`, `partners/`, `logos/`, `hiw/`, `compliance/`, `card-bg/`,
`art/`, and `og/` (the social-share card) are static imagery used by the pages.
