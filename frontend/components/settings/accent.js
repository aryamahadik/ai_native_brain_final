'use client';
// Accent color — frontend-only theming, wired to the SAME mechanism the app already
// uses for theme (a CSS custom property on <html> + a localStorage key, applied on
// mount so it survives a reload). Ported from the reference's settings ACCENT_COLORS
// palette (atmos-react app/(app)/settings/page.tsx AccentTheme.COLORS) — the reference
// itself notes there's no store-level accent port; this gives it a real one, scoped
// to this section only (no edits to app/styles/*.css or shared providers).
//
// --accent-2 is derived (10% lighter, mixed toward white) so hovers/gradients that
// key off it stay coherent; --accent-weak/--accent-line are soft alpha tints; --on-accent
// is auto-picked (near-white text vs near-black text) for contrast on solid accent fills.

export const ACCENT_COLORS = [
  // `def` marks the DEFAULT accent. It MUST match the design system's `--accent` in
  // app/styles/tokens.css (#ff6300) — they disagreed for a long time (this list defaulted to Blue
  // #2f74e0 while the stylesheet said orange), which is the root of every "why is this button blue?"
  // report: an inline custom property on <html> beats the stylesheet :root, so the moment anything
  // applied this default the WHOLE app turned blue. See applyAccent/getStoredAccent below.
  { name: 'Orange', hex: '#ff6300', def: true },
  { name: 'Amber', hex: '#f59e0b' }, { name: 'Gold', hex: '#d4a017' },
  { name: 'Yellow', hex: '#eab308' }, { name: 'Lime', hex: '#84cc16' },
  { name: 'Green', hex: '#22a55a' }, { name: 'Emerald', hex: '#10b981' },
  { name: 'Teal', hex: '#14b8a6' }, { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Sky', hex: '#0ea5e9' }, { name: 'Blue', hex: '#2f74e0' },
  { name: 'Indigo', hex: '#4f46e5' }, { name: 'Violet', hex: '#7c3aed' },
  { name: 'Purple', hex: '#9333ea' }, { name: 'Magenta', hex: '#c026d3' },
  { name: 'Pink', hex: '#ec4899' }, { name: 'Rose', hex: '#f43f5e' },
  { name: 'Red', hex: '#e23b2e' }, { name: 'Crimson', hex: '#c0223a' },
  { name: 'Maroon', hex: '#9b2c2c' }, { name: 'Brown', hex: '#92592f' },
  { name: 'Coral', hex: '#fb6f57' }, { name: 'Salmon', hex: '#f4836b' },
  { name: 'Olive', hex: '#7a801f' }, { name: 'Forest', hex: '#1f7a44' },
  { name: 'Mint', hex: '#3ec9a0' }, { name: 'Turquoise', hex: '#1ab7b0' },
  { name: 'Navy', hex: '#27428a' }, { name: 'Slate', hex: '#5a6b85' },
  { name: 'Steel', hex: '#5f7a9b' }, { name: 'Plum', hex: '#7e417a' },
  { name: 'Lavender', hex: '#9b87de' }, { name: 'Fuchsia', hex: '#d220a8' },
  { name: 'Charcoal', hex: '#3c3a37' },
];

export const DEFAULT_ACCENT = ACCENT_COLORS.find((c) => c.def)?.hex || '#2f74e0';
const STORAGE_KEY = 'atmos_accent';

function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : { r: 255, g: 99, b: 0 };
}
const mix = (a, b, t) => Math.round(a + (b - a) * t);
const toHex = (n) => n.toString(16).padStart(2, '0');

function deriveShades(hex) {
  const { r, g, b } = hexToRgb(hex);
  const light2 = `#${toHex(mix(r, 255, 0.16))}${toHex(mix(g, 255, 0.16))}${toHex(mix(b, 255, 0.16))}`;
  const weak = `rgba(${r}, ${g}, ${b}, .12)`;
  const line = `rgba(${r}, ${g}, ${b}, .28)`;
  // relative luminance → pick readable on-accent text
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const onAccent = lum > 0.62 ? '#1a1408' : '#ffffff';
  return { accent2: light2, weak, line, onAccent };
}

/* The old default was Blue, and `applyAccent` PERSISTED whatever it was handed — so the mount effect
   `applyAccent(getStoredAccent())` wrote blue to localStorage the first time anyone opened Settings,
   even though they never picked a colour. From then on the boot script re-applied it before paint and
   every accent-filled button in the product was blue. Two fixes: reading a default must never WRITE it
   (`persist:false`), and a legacy auto-stamped blue is migrated away below. */
const EXPLICIT_KEY = 'atmos_accent_explicit';   // set only when the USER picks a colour
const LEGACY_AUTO_ACCENT = '#2f74e0';           // the old `def:true` value, auto-persisted on read

/** Apply an accent hex to the document root. Persists ONLY for a real user choice. Frontend-only. */
export function applyAccent(hex, { persist = true } = {}) {
  if (typeof document === 'undefined' || !hex) return;
  const { accent2, weak, line, onAccent } = deriveShades(hex);
  const root = document.documentElement.style;
  root.setProperty('--accent', hex);
  root.setProperty('--accent-2', accent2);
  root.setProperty('--accent-weak', weak);
  root.setProperty('--accent-line', line);
  root.setProperty('--on-accent', onAccent);
  if (!persist) return;
  try {
    localStorage.setItem(STORAGE_KEY, hex);
    localStorage.setItem(EXPLICIT_KEY, '1');
  } catch { /* ignore */ }
}

/** Read the persisted accent (or the default) — call once on mount to re-apply after reload. */
export function getStoredAccent() {
  try {
    // MIGRATION: drop a blue that was auto-stamped by the old read-writes-default bug. Someone who
    // genuinely chose Blue carries the explicit marker and keeps it. Mirrors the pre-paint script in
    // app/layout.js, which runs the same migration a load earlier.
    if (localStorage.getItem(STORAGE_KEY) === LEGACY_AUTO_ACCENT && !localStorage.getItem(EXPLICIT_KEY)) {
      localStorage.removeItem(STORAGE_KEY);
    }
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_ACCENT;
  } catch { return DEFAULT_ACCENT; }
}

/** Clear back to the design system's default accent. */
