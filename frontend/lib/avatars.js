'use client';

/* ============================================================================
   AVATARS — premium character avatars, rendered LOCALLY as SVG (no runtime
   network calls), deterministic per id.

   This is the NEW premium bundle (2026-07-04). The previous set mixed robots
   (bottts), emoji faces (fun-emoji) and a kiddie style (big-smile). Those are
   GONE. The new catalog is a curated set of 9 top-tier human-illustration
   styles, every avatar carrying a hand-picked skin tone from a full, evenly
   spaced range (light → deep) so the whole 100-id set is genuinely diverse,
   over subtle premium two-tone gradient tiles.

   Curated styles (all CC0 / free-for-commercial illustrated PEOPLE):
     • personas    — Draftbit          flat, modern, editorial
     • notionists  — Zoish             Notion-style hand-drawn
     • adventurer  — Lisa Wischofsky   warm illustrated
     • lorelei     — Lisa Wischofsky   elegant line art
     • micah        — Micah Lanier      clean flat
     • open-peeps  — Pablo Stanley     expressive hand-drawn
     • avataaars   — Pablo Stanley     classic vector
     • big-ears    — Pablo Stanley     soft & friendly
     • dylan        — DiceBear          bold modern
   See CREDITS below.

   Public API is UNCHANGED, so every caller (onboarding · settings · sidebar ·
   team · livechat · mentions) keeps working:
     AVATAR_IDS · AVATAR_COUNT · CREDITS
     <Avatar id seed size rounded />  → an SVG-in-<span> React element
     avatarIdForSeed(seed) · resolveAvatarId(id, seed) · avatarSvgString(id, seed)
   ============================================================================ */

import { createAvatar } from '@dicebear/core';
import {
  personas, notionists, adventurer, lorelei, micah, openPeeps, avataaars, bigEars, dylan,
  funEmoji, bigSmile,
} from '@dicebear/collection';

// One entry per style ACTUALLY used in STYLES below (the licence attribution surface).
export const CREDITS = [
  { style: 'micah',      author: 'Micah Lanier',    license: 'CC BY 4.0' },
  { style: 'fun-emoji',  author: 'Davis Uche',      license: 'CC0 1.0' },
  { style: 'adventurer', author: 'Lisa Wischofsky', license: 'CC BY 4.0' },
  { style: 'personas',   author: 'Draftbit',        license: 'CC0 1.0' },
  { style: 'avataaars',  author: 'Pablo Stanley',   license: 'Free for personal and commercial use' },
  { style: 'big-smile',  author: 'Ashley Seo',      license: 'CC BY 4.0' },
  { style: 'notionists', author: 'Zoish',           license: 'CC0 1.0' },
  { style: 'lorelei',    author: 'Lisa Wischofsky', license: 'CC0 1.0' },
];

// ── deterministic hash (for seed-derived defaults) ──────────────────────────
function hashStr(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// REALISTIC-FORWARD premium set: lead with the most person-like modern illustrated styles (the closest
// to a "real" avatar achievable procedurally — true photorealistic needs an external AI-face service).
// funEmoji/bigSmile stay in the mix as the Genmoji-style option.
// Premium, genmoji-forward set (2026-07-24). Leads with cohesive full-colour character styles, and
// gives the GENMOJI tier (funEmoji + bigSmile — Apple-genmoji-style rounded emoji faces) real weight
// since that is the look asked for; both are curated below to premium expressions only. `bigEars`
// (soft/childish) was dropped for `bigSmile`.
const STYLES = [
  { key: 'micah',      style: micah },         // clean modern flat colour people — the premium anchor
  { key: 'funEmoji',   style: funEmoji },      // GENMOJI — rounded emoji faces (curated: happy/cool only)
  { key: 'adventurer', style: adventurer },   // warm, detailed illustrated people
  { key: 'personas',   style: personas },      // modern flat editorial
  { key: 'avataaars',  style: avataaars },    // classic full-colour vector people
  { key: 'bigSmile',   style: bigSmile },      // GENMOJI-adjacent friendly faces (curated)
  { key: 'notionists', style: notionists },    // premium editorial line
  { key: 'lorelei',    style: lorelei },       // elegant line art
];

// Full, evenly-spaced human skin-tone range (hex without '#'), light → deep.
// One tone is forced per avatar so the WHOLE set spans every tone, not a random
// clump. Line-art styles (lorelei/notionists) simply ignore what they don't use.
const SKIN = [
  'f7d7bd', 'f0c19a', 'e7ac80', 'd9955f', 'c67d4a', 'a9663b', '8c5230', '6f3f26', '583019', '3f2415',
];

// Diverse, natural hair colours (+ a couple of stylish greys) — forced per avatar.
const HAIR = [
  '1a1512', '2c1b18', '3d2a1e', '4a312c', '6b4423', '7a4a2b', 'a55728', 'b58143',
  'c9873f', 'd9b382', 'c0392b', '8d8d8d', 'e8e1e1',
];

// Premium two-tone gradient tiles — a light → slightly-deeper shade of ONE hue
// family each, so the tile reads calm/expensive and the character carries the
// pop. 20 hues spanning the wheel.
const BG = [
  ['ffe3ec', 'ffbcd2'], ['ffd9e2', 'ff9fba'], ['ffe4d6', 'ffc0a4'], ['ffecd2', 'ffcf9c'],
  ['fff3cf', 'ffdd8a'], ['fbf4cb', 'f1e39a'], ['eaf6cf', 'cfeb9c'], ['d9f8e6', 'a9f0c6'],
  ['d0f4de', '9be6bd'], ['d0f4f6', '99e3ea'], ['d8edff', 'a7d3ff'], ['dde9ff', 'b0cbff'],
  ['e2e4ff', 'bfc4ff'], ['eadfff', 'cebcff'], ['f1ddff', 'd9b6ff'],
  ['f7ddfb', 'edbdf6'], ['ffddf2', 'ffb3e0'], ['e6ebf3', 'c8d2e2'], ['f0ebe3', 'dccfbf'],
  ['e6efe0', 'c8dcbc'],
];

// Diagonal gradient angles, decorrelated from bg/style so the grid stays lively.
const ROT = [20, 45, 70, 115, 135, 160, 200, 225, 315];

// Per-style diversity + a light curation to keep every face professional/premium:
//  • forced skin tone (skinColor / baseColor — styles use the key they support)
//  • forced hair colour where the style has hair
//  • trimmed a few "joke" variants (pacifier mouths, crying eyes, medical masks,
//    sad/angry moods) so a profile picture never reads as a gag.
// Each style receives ONLY the keys it actually supports (cross-style enum values
// would silently fall back to defaults — this keeps the curation intentional).
function styleOpts(key, skin, hair) {
  switch (key) {
    case 'personas':
      return {
        skinColor: [skin], hairColor: [hair],
        mouth: ['smile', 'bigSmile', 'smirk', 'lips'],
        hair: ['long', 'sideShave', 'shortCombover', 'curlyHighTop', 'bobCut', 'curly',
          'pigtails', 'curlyBun', 'buzzcut', 'bobBangs', 'cap', 'bunUndercut', 'fade',
          'beanie', 'straightBun', 'extraLong', 'shortComboverChops', 'mohawk'],
      };
    case 'adventurer':
      return {
        skinColor: [skin], hairColor: [hair],
        // friendly smiles/neutrals only — drops the tongue-out, sick, grimace & shout variants
        mouth: ['variant01', 'variant02', 'variant04', 'variant05', 'variant06', 'variant08',
          'variant09', 'variant10', 'variant19', 'variant20', 'variant21', 'variant22',
          'variant23', 'variant25', 'variant26', 'variant27', 'variant28', 'variant29', 'variant30'],
      };
    case 'avataaars':
      return {
        skinColor: [skin], hairColor: [hair],
        eyes: ['default', 'happy', 'side', 'squint', 'surprised', 'wink'],
        mouth: ['default', 'smile', 'serious', 'twinkle'],
      };
    case 'openPeeps':
      return {
        skinColor: [skin], maskProbability: 0,
        face: ['calm', 'smile', 'smileBig', 'smileLOL', 'smileTeethGap', 'cheeky',
          'lovingGrin1', 'lovingGrin2', 'serious', 'explaining', 'awe', 'blank'],
      };
    case 'micah':
      return { baseColor: [skin], hairColor: [hair] };
    case 'funEmoji':
      // GENMOJI tier — only friendly/cool expressions (drops sad/tearDrop/pissed/crying/sleep and
      // shout/drip/tongueOut/sick/faceMask, so a profile picture never reads as a gag or a frown).
      return {
        eyes: ['cute', 'wink', 'wink2', 'plain', 'glasses', 'love', 'stars', 'shades', 'closed', 'closed2'],
        mouth: ['lilSmile', 'cute', 'wideSmile', 'smileTeeth', 'smileLol', 'kissHeart', 'plain', 'shy'],
      };
    case 'bigSmile':
      // GENMOJI-adjacent — happy/cool expressions only (drops confused/sleepy/sad/angry + the sad/
      // unimpressed mouths).
      return {
        skinColor: [skin], hairColor: [hair],
        eyes: ['cheery', 'normal', 'starstruck', 'winking'],
        mouth: ['openedSmile', 'gapSmile', 'teethSmile', 'awkwardSmile', 'braces', 'kawaii'],
      };
    case 'dylan':
      return { skinColor: [skin], hairColor: [hair], mood: ['happy', 'neutral', 'superHappy', 'hopeful'] };
    case 'notionists':
      return {}; // elegant line art — variety comes from the seed
    default: // lorelei
      return { skinColor: [skin], hairColor: [hair] };
  }
}

// ── catalog ──────────────────────────────────────────────────────────────────
export const AVATAR_COUNT = 100;
export const AVATAR_IDS = Array.from({ length: AVATAR_COUNT }, (_, i) => `a${i + 1}`);

function indexOfId(id) {
  const m = /^a(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < AVATAR_COUNT ? n : -1;
}

// Coprime-ish multipliers vs each array length so a style's neighbours differ in
// skin, hair, background and angle — the 100 ids cycle through rich combinations.
function specFor(i) {
  const s = STYLES[i % STYLES.length];
  return {
    style: s.style,
    key: s.key,
    bg: BG[(i * 7) % BG.length],
    rot: ROT[(i * 4) % ROT.length],
    skin: SKIN[(i * 3) % SKIN.length],
    hair: HAIR[(i * 7) % HAIR.length],
    // distinct, high-entropy seed per id → a distinct character even within one style
    seed: `atmos::${s.key}::${i * 37 + 11}`,
  };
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
  const { style, key, bg, rot, skin, hair, seed } = specFor(i);
  let svg = createAvatar(style, {
    seed,
    ...styleOpts(key, skin, hair),
    backgroundColor: bg,
    backgroundType: ['gradientLinear'],
    backgroundRotation: [rot],
    radius: 0,
  }).toString();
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
        // Always-light surface + subtle ring UNDER the avatar SVG so it stays visible in dark mode even if
        // an avatar's own background rect is ever missing (legacy/cached ids) — the character never floats
        // on the near-black canvas. Fixed #fff (not a theme token): the avatars' pastel surfaces are light
        // in both themes. Placed before ...style so a caller can still override.
        background: '#fff', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.06)',
        borderRadius: rounded ? Math.round(size * 0.26) : 0, overflow: 'hidden', ...style,
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export default Avatar;
