# Brand masters

The original logo files, as supplied. **Dark ink on transparent, full resolution.**
Nothing in either site loads these directly, they are the masters the shipped
assets are derived from.

| File                        | Size        | Ink bbox                                     |
| --------------------------- | ----------- | -------------------------------------------- |
| `vernais-logo-master.png`   | 1218 x 353  | arc mark + `vernais`, 12px padding all round |
| `atmosphor-logo-master.png` | 4344 x 1448 | textured `A` + `Atmosphor`, ~400px padding   |

## Why the shipped assets differ

Every brand surface on both sites is dark (the nav is `rgba(9, 9, 11, 0.92)`
glass, the footer is `#000`). The masters are dark ink, so they are invisible
there. The shipped lockups are the same art with the ink recolored to pure white
and the baked-in padding trimmed, so CSS `height` controls the optical size
instead of the empty margin.

## Derived assets

| Shipped file                                                    | From             | Treatment                                    |
| --------------------------------------------------------------- | ---------------- | -------------------------------------------- |
| `public/assets/brand/vernais-logo.png`                          | vernais master   | trimmed, white ink, 1194 x 329               |
| `public/assets/brand/vernais-mark.png`                          | vernais master   | arc mark only (ink left of x=260), white     |
| `public/favicon-32.png`, `public/apple-touch-icon.png`          | vernais mark     | white mark on a `#09090b` rounded square     |
| `sites/atmosphor/assets/atmosphor-logo.png`                     | atmosphor master | trimmed, white ink, downscaled to 1200 x 251 |
| `sites/atmosphor/assets/atmosphor-mark.png`                     | atmosphor master | `A` mark only (ink left of x=986), white     |
| `sites/atmosphor/assets/favicon-32.png`, `apple-touch-icon.png` | atmosphor mark   | white mark on a `#09090b` rounded square     |

The atmosphor master is 1.4MB; the shipped lockup is 38KB. Do not point a page at
the master.

The icons sit on an opaque dark square on purpose: a bare white mark vanishes on a
light tab bar, and a bare dark mark vanishes on a dark one. The square reads on both.

## Regenerating

`scripts/build-brand-assets.py` rebuilds every derived file from the masters.
Needs Pillow (`pip install pillow`). It is a one-off, not part of `npm run verify`.

```sh
python3 scripts/build-brand-assets.py
```
