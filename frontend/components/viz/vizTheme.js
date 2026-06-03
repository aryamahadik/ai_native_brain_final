/** Shared palette + helpers for investigation diagrams. */
export const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];

export const INT_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${(i * 137.508) % 360}, 58%, 58%)`]),
);

export const CHART = {
  fail: '#c45b5b',
  success: '#87a965',
  neutral: '#888479',
  accent: '#cc785c',
  grid: 'rgba(255,249,237,0.08)',
  text: '#f4f3ee',
  muted: '#b3afa6',
  panel: '#262624',
  canvas: '#1a1917',
};

export function intColor(integration) {
  return INT_COLORS[integration] || 'hsl(28, 40%, 55%)';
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
