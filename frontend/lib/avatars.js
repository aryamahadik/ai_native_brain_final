'use client';

/* ============================================================================
   AVATARS — 100 high-quality character avatars, imported from DiceBear
   (https://dicebear.com, open-source). Rendered LOCALLY as SVG (no runtime
   network calls), deterministic per id. We spread 100 ids across several
   illustrated + flat-colorful styles so you get real variety — illustrated
   people AND playful flat characters/robots — each in a soft colored tile.

   Style credits (per DiceBear's collection licenses):
     • lorelei, notionists, open-peeps  — CC0 1.0
     • big-smile, bottts, avataaars      — Free for personal & commercial use (Pablo Stanley / Ashley Seo)
     • adventurer (Lisa Wischofsky), fun-emoji (Davis Uche) — CC BY 4.0
   See CREDITS below.

   Public API is UNCHANGED from the previous hand-built version, so every caller
   (onboarding · settings · sidebar) keeps working:
     AVATAR_IDS · AVATAR_COUNT
     <Avatar id seed size rounded />  → an SVG-in-<span> React element
     avatarIdForSeed(seed) · resolveAvatarId(id, seed)
   ============================================================================ */

import { createAvatar } from '@dicebear/core';
import {
  lorelei, notionists, openPeeps, bigSmile, bottts, avataaars, adventurer, funEmoji,
} from '@dicebear/collection';

export const CREDITS = [
  { style: 'lorelei',    author: 'Lisa Wischofsky', license: 'CC0 1.0' },
  { style: 'notionists', author: 'Zoish',           license: 'CC0 1.0' },
  { style: 'open-peeps', author: 'Pablo Stanley',   license: 'CC0 1.0' },
  { style: 'big-smile',  author: 'Ashley Seo',      license: 'Free for personal and commercial use' },
  { style: 'bottts',     author: 'Pablo Stanley',   license: 'Free for personal and commercial use' },
  { style: 'avataaars',  author: 'Pablo Stanley',   license: 'Free for personal and commercial use' },
  { style: 'adventurer', author: 'Lisa Wischofsky', license: 'CC BY 4.0' },
  { style: 'fun-emoji',  author: 'Davis Uche',      license: 'CC BY 4.0' },
];

// ── deterministic hash (for seed-derived defaults) ──────────────────────────
function hashStr(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Interleave illustrated + flat styles so neighbours in the picker look distinct.
const STYLES = [
  { key: 'lorelei',    style: lorelei },
  { key: 'bigSmile',   style: bigSmile },
  { key: 'notionists', style: notionists },
  { key: 'bottts',     style: bottts },
  { key: 'openPeeps',  style: openPeeps },
  { key: 'funEmoji',   style: funEmoji },
  { key: 'adventurer', style: adventurer },
  { key: 'avataaars',  style: avataaars },
];

// Soft, premium tile colours (hex without '#') — the character carries the pop.
const BG = [
  'ffd5dc', 'c0e8ff', 'd3f7e0', 'ffe9b3', 'e9d5ff', 'ffd8a8', 'b2f2bb', 'a5d8ff',
  'fcc2d7', 'c5f6fa', 'ffec99', 'd8f5a2', 'eebefa', 'bac8ff', 'ffc9c9', '96f2d7',
];

// ── catalog ──────────────────────────────────────────────────────────────────
export const AVATAR_COUNT = 100;
export const AVATAR_IDS = Array.from({ length: AVATAR_COUNT }, (_, i) => `a${i + 1}`);

function indexOfId(id) {
  const m = /^a(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < AVATAR_COUNT ? n : -1;
}

function specFor(i) {
  const s = STYLES[i % STYLES.length];
  const bg = BG[(i * 5) % BG.length];      // 5 ⟂ 16 → backgrounds decorrelate from style
  return { style: s.style, key: s.key, bg, seed: `${s.key}-${i}` };
}

// DiceBear stamps a fixed internal id ("viewboxMask", etc.); identical across
// instances → on a page with many avatars they'd collide and break clipping.
// Suffix every id (and its url(#…)/href="#…" references) with a per-avatar tag.
function namespaceIds(svg, ns) {
  const ids = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  let out = svg;
  ids.forEach((id) => {
    const nid = `${id}-${ns}`;
    out = out.split(`id="${id}"`).join(`id="${nid}"`)
             .split(`url(#${id})`).join(`url(#${nid})`)
             .split(`href="#${id}"`).join(`href="#${nid}"`);
  });
  return out;
}

// Make the SVG fill its container box (the square viewBox already includes the bg).
function fillSvg(svg) {
  return svg.replace(/<svg([^>]*)>/, (_m, attrs) =>
    '<svg' + attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '')
      + ' width="100%" height="100%">');
}

const _cache = new Map();
function svgFor(id) {
  const hit = _cache.get(id);
  if (hit) return hit;
  const i = indexOfId(id);
  const { style, bg, seed } = specFor(i);
  let svg = createAvatar(style, { seed, backgroundColor: [bg], backgroundType: ['solid'], radius: 0 }).toString();
  svg = fillSvg(namespaceIds(svg, id));
  _cache.set(id, svg);
  return svg;
}

export function avatarIdForSeed(seed) {
  return `a${(hashStr(seed) % AVATAR_COUNT) + 1}`;
}
export function resolveAvatarId(id, seed) {
  return indexOfId(id) >= 0 ? id : avatarIdForSeed(seed || id || 'user');
}
// the raw SVG string for an avatar — for places that build DOM directly (e.g. mention chips in contentEditable)
export function avatarSvgString(id, seed) {
  return svgFor(resolveAvatarId(id, seed));
}

/** A character avatar. `id` = a1…a100; falls back to a seed-derived default.
 *  Renders a DiceBear SVG inside a sized box; the box clips to its radius. */
export function Avatar({ id, seed, size = 40, rounded = true, className, style, title }) {
  const real = resolveAvatarId(id, seed);
  const svg = svgFor(real);
  return (
    <span
      className={className}
      role="img"
      aria-label={title || 'Avatar'}
      style={{
        display: 'inline-block', width: size, height: size, flex: 'none', lineHeight: 0,
        borderRadius: rounded ? Math.round(size * 0.26) : 0, overflow: 'hidden', ...style,
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export default Avatar;
