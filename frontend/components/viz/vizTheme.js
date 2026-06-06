/** Shared palette + helpers for investigation diagrams.
 *
 *  Canvas (react-force-graph) and recharts can't read CSS custom properties at
 *  draw time, so we resolve the design tokens to concrete values from the live
 *  document and hand those to the renderers. Resolution is cached and refreshed
 *  whenever the theme flips (data-theme) so charts track --accent / --ink / the
 *  status colors exactly like the rest of the product, in both dark and light.
 */

export const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];

// Calm, cohesive categorical hues — golden-angle spread for maximum separation,
// held at one restrained saturation/lightness so no single source shouts. Color
// here only distinguishes sources; it never signals action (that stays --accent).
export const INT_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);

// Dark-theme defaults — used during SSR / before the document is measured.
// Mirror the design-system :root[data-theme="dark"] block so the first paint
// already matches; getComputedStyle then locks them to the live theme.
const FALLBACK = {
  accent: '#2997ff',
  accentLine: '#1d3a57',
  ink: '#f5f5f7',
  ink2: '#c7c7cc',
  ink3: '#98989d',
  ink4: '#6e6e73',
  success: '#1d8a4e',
  warning: '#b7791f',
  danger: '#d11b2b',
  canvas: '#161617',
  pearl: '#202022',
  hairline: '#2c2c2e',
  hairlineStrong: '#3a3a3c',
};

const TOKEN_VARS = {
  accent: '--accent',
  accentLine: '--accent-weak-line',
  ink: '--ink',
  ink2: '--ink-2',
  ink3: '--ink-3',
  ink4: '--ink-4',
  success: '--success',
  warning: '--warning',
  danger: '--danger',
  canvas: '--canvas',
  pearl: '--pearl',
  hairline: '--hairline',
  hairlineStrong: '--hairline-strong',
};

let _cache = null;
let _cacheTheme = null;

function currentTheme() {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') || 'dark';
}

/** Resolve the design tokens to concrete colors for the active theme (cached). */
export function readTokens() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return FALLBACK;
  const theme = currentTheme();
  if (_cache && _cacheTheme === theme) return _cache;
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const [key, varName] of Object.entries(TOKEN_VARS)) {
    const v = cs.getPropertyValue(varName).trim();
    out[key] = v || FALLBACK[key];
  }
  _cache = out;
  _cacheTheme = theme;
  return out;
}

/** Drop the cached resolution (call when the theme may have changed). */
export function refreshTokens() {
  _cache = null;
  _cacheTheme = null;
}

/** Translate a color to the same hue at a given alpha, for fills/halos/strokes. */
export function withAlpha(color, alpha) {
  const c = String(color || '').trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (c.startsWith('hsl(')) return c.replace(/^hsl\(/, 'hsla(').replace(/\)$/, ` / ${alpha})`);
  if (c.startsWith('rgb(')) return c.replace(/^rgb\(/, 'rgba(').replace(/\)$/, `, ${alpha})`);
  return c;
}

/** Token-resolved palette for recharts (re-read on each render so it tracks the theme). */
export function chartPalette() {
  const t = readTokens();
  return {
    accent: t.accent,
    fail: t.danger,
    success: t.success,
    neutral: t.ink4,
    grid: withAlpha(t.ink3, 0.16),
    text: t.ink2,
    axis: t.ink4,
    muted: t.ink3,
    panel: t.pearl,
    canvas: t.canvas,
    border: t.hairline,
  };
}

export function intColor(integration) {
  return INT_COLORS[integration] || 'hsl(212 47% 62%)';
}

export function cleanLabel(s) {
  return String(s || '').replace(/\*\*/g, '').trim();
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function edgeLabel(type) {
  return String(type || 'link').replace(/_/g, ' ').toLowerCase();
}
