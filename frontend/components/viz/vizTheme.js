
export const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];

export const INT_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);

// Dark-theme defaults — used during SSR / before the document is measured.
// Mirror the design-system :root[data-theme="dark"] block so the first paint
// already matches; getComputedStyle then locks them to the live theme.
const FALLBACK = {
  accent: '#6f93ee',
  accentLine: '#243153',
  ink: '#f2f3f5',
  ink2: '#cdced4',
  ink3: '#9a9ba6',
  ink4: '#71727e',
  success: '#1d7a48',
  warning: '#b5781d',
  danger: '#b30000',
  canvas: '#0e1014',
  pearl: '#1a1d23',
  hairline: '#282b33',
  hairlineStrong: '#3a3e48',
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

export const CHART_FONTS = {
  tick: 11.5,     // axis ticks — a hair over --t-2xs for crispness in a 480px col
  axisLabel: 11,  // the y-axis title (e.g. "Records")
  legend: 12,     // legend entries (--t-xs)
  tipLabel: 11,   // tooltip header (timestamp / category)
  tipBody: 13,    // tooltip value (--t-sm) — the figure the reader is after
};
export const CHART_TNUM = 'tabular-nums';

/* Compact axis-number formatter (1.2k / 3.4M) so a busy y-axis stays legible and
   never overflows the slim left gutter in the narrow column. Integers under 1000
   pass through untouched; only large magnitudes are abbreviated. Pure formatting —
   the tooltip still shows the exact value. */
export function fmtCompact(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${trimZero(n / 1e9)}B`;
  if (abs >= 1e6) return `${trimZero(n / 1e6)}M`;
  if (abs >= 1e3) return `${trimZero(n / 1e3)}k`;
  return Number.isInteger(n) ? String(n) : String(trimZero(n));
}
function trimZero(n) {
  // one decimal place, but drop a trailing ".0" so 12.0k → 12k.
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/* Truncate a category label to a budget, word-aware-ish, with an ellipsis — used
   by axis tick formatters so a long entity/error name doesn't blow out the chart. */
export function truncLabel(s, max = 22) {
  const str = String(s ?? '');
  if (str.length <= max) return str;
  return `${str.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

export function cleanLabel(s) {
  // Full markdown strip (Phase 1 / FIX 4) — JS twin of backend casefile.strip_md:
  // fences, backticks, bold, italics, underline, strikethrough, links, line-start headers.
  return String(s || '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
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
