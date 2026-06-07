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
    warning: t.warning,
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

/* Map an OUTCOME / status category label to its semantic tone so a slice or bar
   named "failure" is the danger red, "success" the green, "neutral" the warning
   amber — never an arbitrary palette index (the old bug: failure rendered blue,
   neutral red). Returns null for an unknown label so the caller falls back to the
   neutral categorical palette. Pure lookup on a normalized label; nothing invented. */
const FAIL_WORDS = ['fail', 'failed', 'failure', 'error', 'errored', 'rejected', 'broken', 'down', 'lost', 'churn', 'churned', 'abandoned', 'declined', 'dropped'];
const OK_WORDS = ['success', 'successful', 'succeeded', 'ok', 'passed', 'pass', 'completed', 'complete', 'healthy', 'resolved', 'recovered', 'active', 'retained'];
const WARN_WORDS = ['neutral', 'pending', 'partial', 'warning', 'warn', 'unknown', 'other', 'in_progress', 'in progress', 'open', 'unclassified'];
export function categoryColor(label, c) {
  const s = String(label || '').trim().toLowerCase();
  if (!s) return null;
  if (FAIL_WORDS.includes(s)) return c.fail;
  if (OK_WORDS.includes(s)) return c.success;
  if (WARN_WORDS.includes(s)) return c.warning || c.neutral;
  return null;
}

export function intColor(integration) {
  return INT_COLORS[integration] || 'hsl(212 47% 62%)';
}

/* ── Chart type scale ─────────────────────────────────────────────────────────
   recharts paints to SVG and can't read CSS custom properties at draw time, so —
   exactly like color via chartPalette — the chart type sizes are resolved to the
   app's scale ONCE here, and both chart files (lineCharts + catCharts) import this
   so axis ticks, axis labels, the legend and the tooltip read at one size across
   the whole report. A SUPPORTING visual must read SMALLER and lighter than a
   paragraph of body text (the redesign's #1 rule), so the chart furniture sits
   BELOW --t-2xs (11): ~10–10.5px ticks/labels/legend, still crisp at ~520px in
   dark + light. The tooltip (a hover-only popover, not part of the resting chart
   weight) keeps the readable --t-xs/--t-sm so the figure under the cursor is
   legible. Numerics carry tabular-nums wherever a figure appears so digits align
   in the narrow chat column. */
export const CHART_FONTS = {
  tick: 10.5,     // axis ticks — below --t-2xs so the chart reads quieter than body copy
  axisLabel: 10,  // the y-axis title (e.g. "Records") — quietest label on the chart
  legend: 10.5,   // legend entries — small + light, never competes with the prose
  tipLabel: 11,   // tooltip header (timestamp / category) — hover-only, kept legible
  tipBody: 12.5,  // tooltip value — the figure the reader hovers for, kept readable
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
