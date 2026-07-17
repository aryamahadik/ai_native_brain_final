# Atmosphor company site

The marketing site for **Atmosphor**, the company. It is deliberately tiny: three
sections (nav, mission, footer) on one page. The product site for **Vernais** is
the Vite + React app at the repo root and deploys separately.

## Why it is plain HTML

There is no router, no state, and one page, so there is no build step: open
`index.html` and it works. That also keeps it out of the root app's Vite build,
`tsc`, and ESLint. Prettier does format this folder, so run `npm run format`
from the repo root after editing.

## Structure

| File                    | What it holds                                 |
| ----------------------- | --------------------------------------------- |
| `index.html`            | All three sections                            |
| `styles.css`            | Nav, mission, footer                          |
| `assets/mission-bg.jpg` | Full-bleed hero art (the pink/teal marble)    |
| `assets/hero.mp4`       | Hero background video (not in git, see below) |

## The hero video

`assets/hero.mp4` (the `<video>` source in `index.html`) is ~69MB. It is
**intentionally not committed to git**: that is far too large for plain git and no
Git LFS is configured in this repo, so it is listed in the repo `.gitignore`. The
file lives on disk and ships with the folder on a manual static deploy.

Before launch, either re-encode it down to a few MB (a 69MB autoplay hero is a real
performance cost) or host it on a CDN and point the `<source>` at that URL.

## Shared chrome

The nav and footer are ported by hand from the Vernais site's `SiteNav` and
`Footer` components so the two properties read as one family: same glass bar,
same 56px height, same Instrument Serif wordmark, same black footer. Because
this is a separate deploy with no shared bundle, the values are copied rather
than imported. **If the Vernais chrome changes, mirror it here.**

## Before you deploy: confirm the Vernais URL

`https://vernais.ai` is a **placeholder**, used in two places (the nav link and
the footer link in `index.html`). Point both at the real Vernais domain before
this goes live:

```
grep -n 'vernais.ai' index.html
```

Note that the Vernais legal pages currently describe the product site as
"the atmosphor.com website", so decide which domain each property lands on.

## Local preview

```
python3 -m http.server 8000
# then open http://localhost:8000
```

Deploy the folder as-is to any static host.
