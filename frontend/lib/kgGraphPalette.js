/** Hex palette + theme for KG canvas graphs (SVG/canvas cannot rely on CSS vars in paint). */

export const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];

export const ENTITY_COLORS = {
  person: '#e8835a', customer: '#e0a740', company: '#bd7d4c',
  product: '#5b9bd5', feature: '#52b86e', service: '#23b0a0',
  version: '#9d7fd6', bug: '#e8593f', incident: '#cf3b32',
  metric: '#36bccf', event: '#7d6cf2', file: '#9aa0a8', commit: '#8fa850',
  topic: '#f5a623', umbrella: '#f6c46a',
};

export const INTEGRATION_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 58%)`]),
);

export const TYPE_RING = {
  entity: '#1863dc',
  signal: '#1863dc',
  document: '#1d8a4e',
  metric: '#c47a2a',
  topic: '#f5a623',
  umbrella: '#f6c46a',
};

function hashHue(s) {
  let h = 0;
  for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

export function signalColor(integration) {
  if (!integration) return '#8a8680';
  return INTEGRATION_COLORS[integration] || `hsl(${hashHue(integration)} 47% 58%)`;
}

export function nodeRingColor(n) {
  if (n.node_type === 'entity') return ENTITY_COLORS[n.entity_type] || '#9aa0a6';
  if (n.node_type === 'topic' || n.node_type === 'umbrella') return ENTITY_COLORS[n.node_type];
  if (n.pmType) {
    const map = { entity: TYPE_RING.entity, signal: TYPE_RING.signal, document: TYPE_RING.document, metric: TYPE_RING.metric };
    return map[n.pmType] || TYPE_RING.signal;
  }
  return signalColor(n.integration);
}

/** Parse #rgb / #rrggbb → [r,g,b] (canvas can't use CSS color-mix in paint). */
function hx(hex) {
  let s = String(hex || '').trim().replace('#', '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  if (s.length !== 6) return [136, 136, 136];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}

/** Mix base toward tint by fraction t (0..1) → #rrggbb. Both must be hex. */
export function mixHex(base, tint, t) {
  const a = hx(base);
  const b = hx(tint);
  const m = (i) => Math.round(a[i] * (1 - t) + b[i] * t);
  return `#${[0, 1, 2].map((i) => m(i).toString(16).padStart(2, '0')).join('')}`;
}

export const KG_THEME = {
  dark: {
    isLight: false,
    canvas: '#0e1014',
    nodeFill: '#161920',
    label: '#e7e9ed',
    labelMuted: '#8c8e96',
    dimNode: 'rgba(140,142,150,0.16)',
    edgeMentions: 'rgba(140,142,150,0.14)',
    edgeShared: 'rgba(111,147,238,0.18)',
    edgeRel: 'rgba(86,184,110,0.22)',
    edgeBase: 'rgba(140,142,150,0.10)',
    edgeFocus: '#ff8a65',
    edgeFade: 'rgba(140,142,150,0.04)',
  },
  light: {
    isLight: true,
    canvas: '#f6f5f2',
    nodeFill: '#ffffff',
    label: '#1c1b18',
    labelMuted: '#6c6860',
    dimNode: 'rgba(120,120,130,0.14)',
    edgeMentions: 'rgba(90,86,78,0.14)',
    edgeShared: 'rgba(24,99,220,0.16)',
    edgeRel: 'rgba(29,138,78,0.22)',
    edgeBase: 'rgba(90,86,78,0.11)',
    edgeFocus: '#e07a52',
    edgeFade: 'rgba(90,86,78,0.06)',
  },
};

export function getKgTheme(name) {
  return KG_THEME[name] || KG_THEME.dark;
}

export function edgeColor(e, t) {
  const et = e.edge_type || '';
  if (et === 'MENTIONS') return t.edgeMentions;
  if (et === 'SHARED_ENTITY') return t.edgeShared;
  if (et.startsWith('REL_')) return t.edgeRel;
  return t.edgeBase;
}

export function cleanLabel(s) {
  return (s || '').replace(/\*\*/g, '').replace(/`/g, '').trim();
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMOJI_RX = /^[\s\p{Emoji_Presentation}\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u2600-\u27BF]+/u;

/** Human-readable canvas label — strips emoji prefixes and shortens UUIDs. */
export function displayLabel(s, max = 28) {
  let t = cleanLabel(s);
  // strip emoji ANYWHERE (EMOJI_RX only strips a leading prefix; Notion titles carry emoji icons
  // mid/end-string — 'product roadmap 🌟', 'team wiki 🎯' — that cluttered the graph labels).
  t = t.replace(EMOJI_RX, '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}️‍]/gu, '').replace(/\s{2,}/g, ' ').trim();
  if (!t && s) t = cleanLabel(s).slice(0, max);
  if (UUID_RX.test(t)) return t.slice(0, 8) + '…';
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > 10 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}

export function shortLabel(s, n = 22) {
  return displayLabel(s, n);
}
