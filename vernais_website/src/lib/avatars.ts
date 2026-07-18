/* Ported from the product's frontend/lib/avatars.js — the SVG-STRING half only (no JSX). Lets the
 * Vernais website render the EXACT same character avatar a user picked in the product, deterministic
 * per (id, seed), generated locally by @dicebear (no network). Loaded via dynamic import so anonymous
 * visitors never pay the bundle cost. Keep in sync with the product's catalog (9 styles, 100 ids). */
import { createAvatar } from '@dicebear/core';
import {
  personas,
  notionists,
  adventurer,
  lorelei,
  micah,
  openPeeps,
  avataaars,
  bigEars,
  dylan,
} from '@dicebear/collection';

function hashStr(s: string): number {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const STYLES: { key: string; style: any }[] = [
  { key: 'personas', style: personas },
  { key: 'notionists', style: notionists },
  { key: 'adventurer', style: adventurer },
  { key: 'micah', style: micah },
  { key: 'openPeeps', style: openPeeps },
  { key: 'lorelei', style: lorelei },
  { key: 'avataaars', style: avataaars },
  { key: 'bigEars', style: bigEars },
  { key: 'dylan', style: dylan },
];

const SKIN = [
  'f7d7bd',
  'f0c19a',
  'e7ac80',
  'd9955f',
  'c67d4a',
  'a9663b',
  '8c5230',
  '6f3f26',
  '583019',
  '3f2415',
];
const HAIR = [
  '1a1512',
  '2c1b18',
  '3d2a1e',
  '4a312c',
  '6b4423',
  '7a4a2b',
  'a55728',
  'b58143',
  'c9873f',
  'd9b382',
  'c0392b',
  '8d8d8d',
  'e8e1e1',
];
const BG: string[][] = [
  ['ffe3ec', 'ffbcd2'],
  ['ffd9e2', 'ff9fba'],
  ['ffe4d6', 'ffc0a4'],
  ['ffecd2', 'ffcf9c'],
  ['fff3cf', 'ffdd8a'],
  ['fbf4cb', 'f1e39a'],
  ['eaf6cf', 'cfeb9c'],
  ['d9f8e6', 'a9f0c6'],
  ['d0f4de', '9be6bd'],
  ['d0f4f6', '99e3ea'],
  ['d8edff', 'a7d3ff'],
  ['dde9ff', 'b0cbff'],
  ['e2e4ff', 'bfc4ff'],
  ['eadfff', 'cebcff'],
  ['f1ddff', 'd9b6ff'],
  ['f7ddfb', 'edbdf6'],
  ['ffddf2', 'ffb3e0'],
  ['e6ebf3', 'c8d2e2'],
  ['f0ebe3', 'dccfbf'],
  ['e6efe0', 'c8dcbc'],
];
const ROT = [20, 45, 70, 115, 135, 160, 200, 225, 315];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function styleOpts(key: string, skin: string, hair: string): Record<string, any> {
  switch (key) {
    case 'personas':
      return {
        skinColor: [skin],
        hairColor: [hair],
        mouth: ['smile', 'bigSmile', 'smirk', 'lips'],
        hair: [
          'long',
          'sideShave',
          'shortCombover',
          'curlyHighTop',
          'bobCut',
          'curly',
          'pigtails',
          'curlyBun',
          'buzzcut',
          'bobBangs',
          'cap',
          'bunUndercut',
          'fade',
          'beanie',
          'straightBun',
          'extraLong',
          'shortComboverChops',
          'mohawk',
        ],
      };
    case 'adventurer':
      return {
        skinColor: [skin],
        hairColor: [hair],
        mouth: [
          'variant01',
          'variant02',
          'variant04',
          'variant05',
          'variant06',
          'variant08',
          'variant09',
          'variant10',
          'variant19',
          'variant20',
          'variant21',
          'variant22',
          'variant23',
          'variant25',
          'variant26',
          'variant27',
          'variant28',
          'variant29',
          'variant30',
        ],
      };
    case 'avataaars':
      return {
        skinColor: [skin],
        hairColor: [hair],
        eyes: ['default', 'happy', 'side', 'squint', 'surprised', 'wink'],
        mouth: ['default', 'smile', 'serious', 'twinkle'],
      };
    case 'openPeeps':
      return {
        skinColor: [skin],
        maskProbability: 0,
        face: [
          'calm',
          'smile',
          'smileBig',
          'smileLOL',
          'smileTeethGap',
          'cheeky',
          'lovingGrin1',
          'lovingGrin2',
          'serious',
          'explaining',
          'awe',
          'blank',
        ],
      };
    case 'micah':
      return { baseColor: [skin], hairColor: [hair] };
    case 'dylan':
      return {
        skinColor: [skin],
        hairColor: [hair],
        mood: ['happy', 'neutral', 'superHappy', 'hopeful'],
      };
    case 'notionists':
      return {};
    default: // lorelei · bigEars
      return { skinColor: [skin], hairColor: [hair] };
  }
}

export const AVATAR_COUNT = 100;

function indexOfId(id: string): number {
  const m = /^a(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < AVATAR_COUNT ? n : -1;
}

function specFor(i: number) {
  const s = STYLES[i % STYLES.length];
  return {
    style: s.style,
    key: s.key,
    bg: BG[(i * 7) % BG.length],
    rot: ROT[(i * 4) % ROT.length],
    skin: SKIN[(i * 3) % SKIN.length],
    hair: HAIR[(i * 7) % HAIR.length],
    seed: `atmos::${s.key}::${i * 37 + 11}`,
  };
}

// DiceBear stamps fixed internal ids ("viewboxMask", …) — suffix them per avatar so multiple avatars
// on one page can't collide and break clipping.
function namespaceIds(svg: string, ns: string): string {
  const ids = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  let out = svg;
  ids.forEach((id) => {
    const nid = `${id}-${ns}`;
    out = out
      .split(`id="${id}"`)
      .join(`id="${nid}"`)
      .split(`url(#${id})`)
      .join(`url(#${nid})`)
      .split(`href="#${id}"`)
      .join(`href="#${nid}"`);
  });
  return out;
}

function fillSvg(svg: string): string {
  return svg.replace(
    /<svg([^>]*)>/,
    (_m, attrs) =>
      '<svg' +
      attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '') +
      ' width="100%" height="100%">',
  );
}

const _cache = new Map<string, string>();
function svgFor(id: string): string {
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

export function avatarIdForSeed(seed: string): string {
  return `a${(hashStr(seed) % AVATAR_COUNT) + 1}`;
}
export function resolveAvatarId(id: string | null | undefined, seed?: string): string {
  return indexOfId(id || '') >= 0 ? (id as string) : avatarIdForSeed(seed || id || 'user');
}
export function avatarSvgString(id: string | null | undefined, seed?: string): string {
  return svgFor(resolveAvatarId(id, seed));
}
