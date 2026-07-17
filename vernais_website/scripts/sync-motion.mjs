#!/usr/bin/env node
/* Publish the built motion-card graphics into `public/motion/` so the pages can
   embed them.

   Each brief folder in `design/motion-card-briefs/` holds one self-contained graphic:
   `<slot>__<name>/<slot>__<name>.html`, all CSS and JS inline. This copies each
   to `public/motion/<slot>.html` (the slot id is what `data-slot` in the page
   markup keys on) and retunes one thing on the way: the `#fit` scaler.

   Every graphic was authored to stand alone in a browser window, so it fits its
   stage with:
       Math.min(ZOOM, (innerWidth - M) / SW, (innerHeight - M) / SH)
   The ZOOM cap stops the stage blowing up past its design size on a big monitor,
   and M keeps it off the window edge. Embedded, the viewport IS the card's inner
   white box, so both instead inset the stage inside its own frame and leave it
   floating in a gutter. Rewrite to a plain contain-fit against the box:
       Math.min(innerWidth / SW, innerHeight / SH)
   The graphic then fills the card edge-to-edge. Nothing else is touched, and the
   brief folders stay the source of truth: edit the graphic there and re-run.

   Usage: node scripts/sync-motion.mjs [--check]
     --check  exit non-zero if any output is missing or stale (no writes)
*/
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';

const BRIEFS = 'design/motion-card-briefs';
const OUT_DIR = join('public', 'motion');
const check = process.argv.includes('--check');

/* The stage scaler, as authored. Tolerates the two whitespace variants in use
   and captures the divisors, which are either the SW/SH consts or literals. */
const FIT_RE =
  /Math\.min\(\s*ZOOM\s*,\s*\(\s*window\.innerWidth\s*-\s*\d+\s*\)\s*\/\s*([A-Za-z0-9_.]+)\s*,\s*\(\s*window\.innerHeight\s*-\s*\d+\s*\)\s*\/\s*([A-Za-z0-9_.]+)\s*\)/;

/* Normalizes the frame regardless of per-file quirks:
   - the stage is centered by a flex body, so the scale must pivot on the center;
   - the page background is dropped. Standalone, it's the backdrop the stage sits on;
     embedded, it's a cream box painted over the card's art photo wherever the stage
     doesn't reach. The stage keeps its own background, so only the surround goes. */
const EMBED_CSS =
  '<style id="vph-embed">html,body{margin:0;padding:0;height:100%;overflow:hidden;' +
  'background:transparent!important}#fit{transform-origin:center center}</style>';

/* The stage's own background is two different things across the set:
   - a full-app card's stage IS the product screen (`background:var(--main-bg)`), or a
     panel/receipt surface (a near-white solid). That's the UI itself: it keeps its fill,
     else the app canvas would show the card's art photo straight through it.
   - a scene card's stage is a decorative cream wash with the artifact floating on it.
     Standalone that reads as a backdrop; embedded it's an extra slab sitting between the
     graphic and the card's art photo. Those go transparent so the artifact sits on the
     photo. None of them carry a stage shadow or border, so nothing is left behind. */
const STAGE_RE = /(\.stage\s*\{)([^}]*)(\})/;
const CREAM_SLAB = /^#(efece6|f7f5f1)$/i;

/** Split a declaration list on top-level `;` (gradients carry commas and parens). */
function splitDecls(body) {
  const out = [];
  let buf = '';
  let depth = 0;
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ';' && depth === 0) {
      out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  out.push(buf);
  return out;
}

function stripStageBackdrop(src) {
  let stripped = false;
  const out = src.replace(STAGE_RE, (whole, open, body, close) => {
    let changed = false;
    const decls = splitDecls(body).map((d) => {
      const m = /^(\s*)background\s*:([\s\S]*)$/.exec(d);
      if (!m) return d;
      const value = m[2].trim();
      const decorative =
        !value.includes('var(') && (/gradient/i.test(value) || CREAM_SLAB.test(value));
      if (!decorative) return d;
      changed = true;
      return `${m[1]}background:transparent`;
    });
    if (!changed) return whole;
    stripped = true;
    return open + decls.join(';') + close;
  });
  return [out, stripped];
}

function transform(src, slot) {
  if (!FIT_RE.test(src)) throw new Error(`${slot}: no #fit scaler found`);
  let out = src.replace(
    FIT_RE,
    (_m, sw, sh) => `Math.min(window.innerWidth/${sw},window.innerHeight/${sh})`,
  );
  const [next, stripped] = stripStageBackdrop(out);
  out = next;
  if (!out.includes('</head>')) throw new Error(`${slot}: no </head>`);
  return [out.replace('</head>', `${EMBED_CSS}\n</head>`), stripped];
}

const folders = readdirSync(BRIEFS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
  .map((d) => d.name)
  .sort();

if (!check) mkdirSync(OUT_DIR, { recursive: true });

const written = [];
const skipped = [];
const stale = [];
const kept = [];

for (const folder of folders) {
  const slot = folder.split('__')[0];
  const src = join(BRIEFS, folder, `${folder}.html`);
  if (!existsSync(src)) {
    skipped.push(folder);
    continue;
  }
  const out = join(OUT_DIR, `${slot}.html`);
  const [next, stripped] = transform(readFileSync(src, 'utf8'), slot);
  if (!stripped) kept.push(slot);
  if (check) {
    if (!existsSync(out) || readFileSync(out, 'utf8') !== next) stale.push(basename(out));
    continue;
  }
  writeFileSync(out, next);
  written.push(slot);
}

if (check) {
  if (stale.length) {
    console.error(`stale or missing (run npm run sync-motion): ${stale.join(', ')}`);
    process.exit(1);
  }
  console.log(`motion: ${folders.length - skipped.length} graphics up to date`);
} else {
  console.log(`motion: wrote ${written.length} graphics to ${OUT_DIR}`);
  console.log(
    `motion: dropped the backdrop slab on ${written.length - kept.length}; ` +
      `${kept.length} keep their stage fill (it is the product screen, not a backdrop)`,
  );
  if (skipped.length) console.log(`motion: no graphic built yet for ${skipped.join(', ')}`);
}
