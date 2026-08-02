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

   An avatar id is EITHER a generated character (`a1`…`a100`) OR an UPLOADED
   PHOTO (`ph:<32 hex>`, see isPhotoId/photoUrl below). Both flow through the
   same `id` prop, so every surface that already renders <Avatar id={u.avatar}>
   shows a user's real photo with no call-site change.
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

// Make the SVG COVER its container box (the square viewBox already includes the bg tile).
//
// `preserveAspectRatio="xMidYMid slice"` is load-bearing, not decoration. With the SVG default
// (`meet`) a box that is not perfectly square LETTERBOXES the artwork: the coloured background
// tile shrinks to the centred square and the container's own surface shows through as bars —
// which reads exactly as "the avatar lost its background" (a white pill in dark mode). A box goes
// non-square the moment a flex/grid parent squeezes it, a CSS rule overrides only one dimension,
// or a wrapper adds a border on one axis. `slice` makes the tile cover the box at ANY aspect ratio
// (the same contract as object-fit:cover on a photo), so the background can never disappear.
// At a true square — the overwhelming majority of surfaces — slice and meet render identically.
function fillSvg(svg) {
  return svg.replace(/<svg([^>]*)>/, (_m, attrs) =>
    '<svg' + attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '')
                 .replace(/\spreserveAspectRatio="[^"]*"/, '')
      + ' width="100%" height="100%" preserveAspectRatio="xMidYMid slice">');
}

// ── uploaded photos ─────────────────────────────────────────────────────────
// A user can upload a real picture instead of picking a generated character. The backend stores it
// on disk and hands back an opaque id `ph:<32 hex>`, which is written to the SAME `users.avatar` /
// `workspaces.logo` column the generated ids use — so the whole app keeps passing one `id` prop and
// needs no new plumbing. The generated picker is untouched: choosing `a42` simply replaces the id.
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
const PHOTO_RX = /^ph:[0-9a-f]{32}$/;

/** True when this id points at an uploaded photo rather than a generated character. */
export function isPhotoId(id) {
  return PHOTO_RX.test(String(id || ''));
}
/** The (session-gated) URL that serves an uploaded photo's bytes, or '' for a generated id. */
export function photoUrl(id) {
  return isPhotoId(id) ? `${API_BASE}/api/auth/photo/${String(id).slice(3)}` : '';
}

// The avatar's OWN tile gradient as CSS — painted on the box UNDER the artwork. It replaces the
// old flat `#fff`: if anything ever clips or fails to paint the SVG (a broken photo, a legacy id,
// an image still loading), what shows is the avatar's own colour rather than a white hole, in both
// themes. Fixed literal colours, exactly like the SVG tile: these pastels are light in dark mode too.
function tileStyle(id) {
  const i = indexOfId(id);
  if (i < 0) return { background: '#fff' };
  const { bg, rot } = specFor(i);
  return {
    backgroundColor: `#${bg[0]}`,
    backgroundImage: `linear-gradient(${rot}deg, #${bg[0]} 0%, #${bg[1]} 100%)`,
  };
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

/* ── THE AI's OWN MARK ─────────────────────────────────────────────────────────
   @Vernais is a real member row, so it flows through every people surface in the app: the Team
   table, the activity feed, profile cards, mention chips, calendar guests, settings. All of those
   render THIS component from the member's stored `avatar`, and the agent's was empty — so
   `resolveAvatarId` fell through to `avatarIdForSeed` and invented a HUMAN CARTOON FACE for the AI,
   deterministically, in every one of them. (Live chat looked right only because it has its own
   Avatar that short-circuits on the agent's user id; nothing outside that file knew.)

   Fixing it in the seed is not possible — this component is handed an avatar id, not a user id, so
   it cannot know who it is drawing. So the agent gets a RESERVED avatar id, stored on its row like
   anyone else's, and every existing call site renders the mark with no change at all.

   IT CANNOT BE WORN BY A PERSON. `auth/routes.py::_valid_avatar` accepts only `a1…a100` and
   `ph:<32 hex>`, so the profile endpoint rejects this id outright — a user cannot set it and
   masquerade as the AI. That allowlist is what makes a reserved id safe; do not loosen it. */
export const AGENT_AVATAR_ID = 'vernais';
export const AGENT_AVATAR_SRC = '/vernais-avatar.png';
export function isAgentAvatarId(id) { return id === AGENT_AVATAR_ID; }

export function avatarIdForSeed(seed) {
  return `a${(hashStr(seed) % AVATAR_COUNT) + 1}`;
}
export function resolveAvatarId(id, seed) {
  // An uploaded photo id passes straight through — it is a real, resolved identity, not a miss.
  if (indexOfId(id) >= 0 || isPhotoId(id) || isAgentAvatarId(id)) return id;
  return avatarIdForSeed(seed || id || 'user');
}
// the raw SVG string for an avatar — for places that build DOM directly (e.g. mention chips in contentEditable)
// A photo id has no SVG, so those callers get the seed-derived generated character instead of a crash.
export function avatarSvgString(id, seed) {
  const real = resolveAvatarId(id, seed);
  // The agent's mark is a PNG, not a generated SVG. Callers that need a URL must go through
  // `avatarImageUrl` FIRST; if one gets here anyway, give it a character rather than a crash — the
  // seed cannot resolve `vernais` to a spec and would render whatever specFor(-1) happens to be.
  if (isPhotoId(real) || isAgentAvatarId(real)) return svgFor(avatarIdForSeed(seed || id || 'user'));
  return svgFor(real);
}

/* The URL for an avatar that IS an image — an uploaded photo, or the agent's mark. Returns '' for a
   generated character, which has no URL and must be drawn as an SVG. Exists because the places that
   build a CSS `url(...)` (mention chips, database cells) already had a photo branch and would
   otherwise fall through to the generated-character path and draw a human face for the AI. */
export function avatarImageUrl(id, seed) {
  const real = resolveAvatarId(id, seed);
  if (isAgentAvatarId(real)) return AGENT_AVATAR_SRC;
  if (isPhotoId(real)) return photoUrl(real);
  return '';
}

/** An avatar. `id` = a1…a100 (generated character) OR `ph:<hex>` (an uploaded photo); anything
 *  else falls back to a seed-derived default. Renders inside a sized box that clips to its radius. */
export function Avatar({ id, seed, size = 40, rounded = true, className, style, title }) {
  const real = resolveAvatarId(id, seed);
  /* The AI's mark, ALWAYS a circle — every human avatar in this app is a rounded square, so the
     shape is what tells you at a glance that this is not a person, which is the one thing an agent's
     avatar has to communicate. `rounded` is deliberately ignored for the same reason. The asset
     already carries its own dark disc, so the box only needs the same colour underneath it for the
     moment before it loads. */
  if (isAgentAvatarId(real)) {
    return (
      <span
        className={className} role="img" aria-label={title || 'Vernais'} title={title || undefined}
        style={{
          display: 'inline-block', width: size, height: size, flex: 'none', lineHeight: 0,
          background: '#1a1a1e', overflow: 'hidden', ...style, borderRadius: '50%',
        }}
      >
        <img src={AGENT_AVATAR_SRC} alt="" draggable={false}
             style={{ display: 'block', width: '100%', height: '100%', borderRadius: 'inherit' }} />
      </span>
    );
  }
  const photo = isPhotoId(real);
  const box = {
    display: 'inline-block', width: size, height: size, flex: 'none', lineHeight: 0,
    // The avatar's own tile gradient + a subtle ring UNDER the artwork, so the background is
    // ALWAYS there — even mid-load, on a legacy/cached id, or if a photo fails to fetch. Placed
    // before ...style so a caller can still override the box (radius, position, etc.).
    ...tileStyle(photo ? avatarIdForSeed(seed || id || 'user') : real),
    boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.06)',
    borderRadius: rounded ? Math.round(size * 0.26) : 0, overflow: 'hidden', ...style,
  };
  if (photo) {
    return (
      <span className={className} role="img" aria-label={title || 'Avatar'} style={box}>
        {/* cover, exactly like the SVG's preserveAspectRatio=slice — a non-square photo is
            centre-cropped, never letterboxed onto a blank strip. */}
        <img src={photoUrl(real)} alt="" draggable={false}
             style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} />
      </span>
    );
  }
  return (
    <span
      className={className}
      role="img"
      aria-label={title || 'Avatar'}
      style={box}
      dangerouslySetInnerHTML={{ __html: svgFor(real) }}
    />
  );
}

export default Avatar;
