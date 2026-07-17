# Scripts

Build and maintenance tooling. None of these run as part of `npm run verify`; they
are invoked explicitly.

| Script                  | Run with                                | What it does                                                                                                                                                                                                           |
| ----------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sync-motion.mjs`       | `npm run sync-motion`                   | Publishes each `design/motion-card-briefs/<card>/<card>.html` graphic to `public/motion/<slot>.html`, retuning the `#fit` scaler for the embedded card. Run with `--check` to fail (no writes) on drift; CI does this. |
| `build-brand-assets.py` | `python3 scripts/build-brand-assets.py` | Rebuilds every shipped brand lockup, mark, and favicon (for both the Vernais app and `sites/atmosphor/`) from the dark-ink masters in `design/brand/`. Needs Python + Pillow (`pip install pillow`).                   |
| `scope-css.mjs`         | `npm run scope-css`                     | Historical: scopes a page stylesheet under its `.<name>-root` class. The raw source stylesheets are no longer in the repo, so the scoped `src/pages/*/*.css` files are now the source of truth — edit directly.        |
