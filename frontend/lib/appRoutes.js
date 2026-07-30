// Section ↔ URL mapping for the app shell.
//
// The shell (app/AppShell.js) keeps `activeSection` + the open-detail id as its render source of
// truth exactly as before; these pure helpers only PROJECT that state onto a real URL and READ it
// back on a hard load / browser back-forward. Every section — and every deep-linkable detail inside
// it — is a directly-loadable URL. Keep this in sync with SECTION_PERM in AppShell.js and NAV_GROUPS
// in components/MasterPanel.js.

// The 19 nav sections.
export const SECTIONS = [
  'dashboard', 'chat', 'tasks', 'inbox', 'products', 'initiatives', 'launches', 'livechat',
  'pages', 'calendar', 'data', 'reports', 'team', 'activity', 'integrations', 'storage',
  'billing', 'settings', 'help',
  // BI (native charts + dashboards). Flat: the open chart/dashboard lives in component state, not
  // in the URL, so there is no deep-linkable detail segment.
  'bi',
];

// Sections with NO deep-linkable detail — a flat /<id> URL is the whole story.
// (tasks/inbox deep-link into other sections; the rest are single views.)
const FLAT = new Set(['dashboard', 'chat', 'tasks', 'inbox', 'launches', 'team', 'activity', 'bi']);

// Sections whose head segment is /<section>/:id (+ optional /<section>/:id/:sub). initiatives is the
// one exception: its list is /initiatives but its detail is the singular /initiative/:id/:sub.
const DETAIL = new Set([
  'products', 'reports', 'pages', 'storage', 'livechat', 'calendar', 'data', 'help', 'integrations',
]);

// state → pathname.
//   detailId    – the open detail (product/report/page/file/conversation/event/node/doc/slug/initiative)
//   sub         – a nested sub-tab of that detail (initiative tab, integration tab, product 'settings')
//   settingsCat – the active Settings pane (settings section only)
export function pathForState({ section, detailId, sub, settingsCat } = {}) {
  if (!section) return '/dashboard';
  if (section === 'billing') return '/settings/billing';
  if (section === 'settings') {
    return settingsCat && settingsCat !== 'profile' ? `/settings/${settingsCat}` : '/settings';
  }
  if (section === 'initiatives') {
    if (!detailId) return '/initiatives';
    const b = `/initiative/${encodeURIComponent(detailId)}`;
    // `sub` may be a multi-segment path — e.g. 'act/TASK-9', 'decide/SOL-3' — so append it RAW.
    return sub ? `${b}/${sub}` : b;
  }
  if (DETAIL.has(section)) {
    const base = `/${section}`;
    if (!detailId) return base;
    const b = `${base}/${encodeURIComponent(detailId)}`;
    return sub ? `${b}/${sub}` : b;
  }
  if (FLAT.has(section)) return `/${section}`;
  return '/dashboard';
}

// pathname → { section, detailId?, sub?, settingsCat? }. Returns null for a path that maps to no
// known section (the caller then leaves the current section untouched). Query/hash are ignored.
export function stateFromPath(pathname) {
  const clean = String(pathname || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  const parts = clean.split('/').filter(Boolean);         // [] for '/'
  if (parts.length === 0) return { section: 'dashboard' };  // root → the app's default landing
  const head = parts[0];
  const seg = (i) => (parts[i] ? decodeURIComponent(parts[i]) : null);
  // sub = everything after /section/:id, joined — so /initiative/:id/act/:taskId → sub 'act/TASK-9'.
  const restSub = parts.slice(2).length ? parts.slice(2).map((p) => decodeURIComponent(p)).join('/') : null;
  if (head === 'initiative') return { section: 'initiatives', detailId: seg(1), sub: restSub };
  if (head === 'initiatives') return { section: 'initiatives' };
  if (head === 'settings') {
    const cat = parts[1] || 'profile';
    if (cat === 'billing') return { section: 'billing' };
    return { section: 'settings', settingsCat: cat };
  }
  if (DETAIL.has(head)) return { section: head, detailId: seg(1), sub: restSub };
  if (FLAT.has(head)) return { section: head };
  return null;                                            // unknown path → don't force a section
}

// Convenience for hydration-safe init.
export function sectionForPath(pathname) {
  const t = stateFromPath(pathname);
  return t && t.section ? t.section : 'dashboard';
}
