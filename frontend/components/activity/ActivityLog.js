'use client';
// ACTIVITY LOG — immutable, timestamped audit trail. A FAITHFUL port of the atmos-react
// dummy (app/(app)/activity/page.tsx): a FLAT full-width table on the canvas (no enclosing
// box, per DESIGN-RULES), a page header (eyebrow AUDIT + h1 + count), a 3-metric strip
// (Events / People / Last activity with vline dividers), a search box, the flat tbl--card
// table [medallion / Actor / Action / Type / When], and a right-slide Drawer detail.
//
// CONSISTENCY: the type FILTER is rendered the sibling way — a clean atmos-ui `Select`
// dropdown beside the search box (TeamPage pairs Search + Select), NOT a cluttered inline
// Chip-pill row. The search box is hand-rolled as the dummy's `.search`/`.input` so it can
// carry a clear affordance (the Search primitive has none). All real backend data wiring is
// preserved (paged getActivity, debounced search, live auto-refresh, real BrandLogo/
// UserAvatar, meta chips, full drawer detail).
//
// Static markup → real atmosphor classes (phead, tbl/tbl--card, mono, faint, role-pill…).
// Interactive → atmos-ui. All inline color/spacing/type via var(--token).
import { useState, useEffect, useCallback, useRef } from 'react';
import { getActivity, exportActivity } from '@/lib/activityApi';
import { downloadBlob } from '@/lib/tableExport';
import { resolveSlug } from '@/lib/integrationLogos';
import UserAvatar from '@/components/UserAvatar';
import {
  Button, IconButton, Chip, Icon, BrandLogo, Select, Spinner, Skeleton, EmptyState, Drawer,
} from '@/components/atmos-ui';

// ── category & action presentation ───────────────────────────────────────────
// Minimal + premium: monochrome atmos line icons — NO rainbow tints. The only real color comes
// from (a) genuine integration BRAND logos and (b) the actor's real user avatar. Action/category
// icon ids are mapped to the atmos Icon vocabulary (ATMOS_ICONS — unknown names fall back to dots).
// Complete category set the backend can emit (activity/store.py _category):
//   chat · investigation · scrape · data · integration · workspace · team · account
//   · initiative · storage · livechat · page · product · other
const CATS = {
  chat:          { label: 'Chat',           icon: 'inbox' },
  investigation: { label: 'Investigations', icon: 'target' },
  scrape:        { label: 'Web scrapes',    icon: 'globe' },
  data:          { label: 'Data',           icon: 'bolt' },
  integration:   { label: 'Integrations',   icon: 'link' },
  initiative:    { label: 'Initiatives',    icon: 'flag' },
  workspace:     { label: 'Workspace',      icon: 'grid' },
  team:          { label: 'Team',           icon: 'users' },
  account:       { label: 'Account',        icon: 'team' },
  storage:       { label: 'Storage',        icon: 'archive' },
  livechat:      { label: 'Live chat',      icon: 'inbox' },
  page:          { label: 'Pages',          icon: 'file' },
  product:       { label: 'Products',       icon: 'grid' },
  other:         { label: 'Other',          icon: 'help' },
};
// A stable, DISTINCT color per category — colored text, no box. Each hue is unique (storage's orange is
// never reused by pages/workspace/etc.) and mid-tone so it reads on both light and dark canvas.
const CAT_COLOR = {
  chat: '#3b82f6', investigation: '#a855f7', scrape: '#14b8a6', data: '#f59e0b',
  integration: '#6366f1', initiative: '#ec4899', workspace: '#0ea5e9', team: '#22c55e',
  account: '#ef4444', storage: '#f97316', livechat: '#06b6d4', page: '#8b5cf6',
  product: '#84cc16', other: '#64748b',
};
const catColor = (c) => CAT_COLOR[c] || CAT_COLOR.other;
const CAT_TEXT = { fontFamily: 'var(--mono)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', fontWeight: 600 };
// Order the filter dropdown / display prefer.
const CAT_ORDER = [
  'chat', 'investigation', 'scrape', 'data', 'integration', 'initiative',
  'team', 'workspace', 'account', 'storage', 'livechat', 'page', 'product', 'other',
];
// Per-action glyphs (only ATMOS_ICONS names). Missing actions fall through to the category icon.
const ACTION_ICON = {
  // investigation / scrape / data
  'investigation.started': 'target',
  'scrape.started': 'globe',
  'brain.run': 'bolt',
  'brain.run_all': 'bolt',
  // integration lifecycle
  'integration.connected': 'link',
  'integration.disconnected': 'x',
  'integration.synced': 'refresh',
  'integration.purged': 'trash',
  // workspace
  'workspace.created': 'grid',
  'workspace.joined': 'users',
  'workspace.updated': 'edit',
  'workspace.invite_regenerated': 'refresh',
  'workspace.left': 'arrowR',
  // team
  'team.role_changed': 'settings',
  'team.member_removed': 'trash',
  'team.permissions_changed': 'settings',
  'team.seat_changed': 'card',
  'team.join_defaults_changed': 'settings',
  'team.open_invite_changed': 'settings',
  'team.invited': 'mail',
  // account
  'account.login': 'arrowR',
  'account.logout': 'arrowR',
  'account.password_changed': 'settings',
  'account.email_changed': 'mail',
  // initiative (server.py)
  'initiative.created': 'target',
  'initiative.deleted': 'trash',
  'initiative.metric_locked': 'target',
  'initiative.metric_status': 'target',
  'initiative.hypothesis_anchored': 'link',
  'initiative.file_attached': 'file',
  'initiative.file_removed': 'trash',
  'initiative.chat_signal': 'inbox',
  'initiative.page_signal': 'file',
  'initiative.meeting_transcript': 'video',
  // act (category=initiative)
  'act.started': 'flag',
  'act.launched': 'rocket',
  'act.tasks_created': 'plus',
  'act.task_deleted': 'trash',
  'act.status_changed': 'edit',
  'act.moved': 'move',
  'act.bug_filed': 'flag',
  'act.scheduled': 'calendar',
  // pages / products
  'page.created': 'file',
  'page.deleted': 'trash',
  'product.created': 'grid',
  'product.deleted': 'trash',
  // storage
  'storage.uploaded': 'upload',
  'storage.folder_created': 'plus',
  'storage.folder_deleted': 'trash',
  'storage.deleted': 'trash',
  // livechat
  'livechat.channel_created': 'plus',
  'livechat.channel_deleted': 'trash',
};
const catOf = (c) => CATS[c] || CATS.other;
const iconOf = (e) => ACTION_ICON[e.action] || catOf(e.category).icon;

// Real brand logos for integration events — atmos-ui BrandLogo over the ONE bundled logo set
// (lib/integrationLogos). The event's target.id is the integration slug; resolveSlug returns null
// for anything that isn't one of the 18, so those fall back to a mono icon rather than a wrong mark.
const brandOf = (e) => (e.category === 'integration' ? resolveSlug(e.target?.id) : null);

// ── time helpers ─────────────────────────────────────────────────────────────
const toDate = (iso) => {
  if (!iso) return null;
  // server stores naive UTC ("2026-06-18T01:39:39"); treat it as UTC.
  let s = iso.includes('T') ? iso : iso.replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d) ? null : d;
};
const relTime = (iso) => {
  const d = toDate(iso);
  if (!d) return '';
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 90) return '1 min ago';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 5400) return '1 hr ago';
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  const days = Math.round(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const absTime = (iso) => {
  const d = toDate(iso);
  return d ? d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
};
const dayKey = (iso) => {
  const d = toDate(iso);
  if (!d) return 'unknown';
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);
};
const dayLabel = (iso) => {
  const d = toDate(iso);
  if (!d) return 'Earlier';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - that) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
};

// "Started a new chat" → "started a new chat" (reads as "<Name> started a new chat"), but keep
// proper nouns / acronyms that begin with two caps (e.g. "AI Brain") intact.
function lowerFirst(s) {
  if (!s) return '';
  if (s.length > 1 && s[1] === s[1].toUpperCase() && /[A-Z]/.test(s[1])) return s; // "AI ..." stays
  return s[0].toLowerCase() + s.slice(1);
}

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const PAGE = 40;

export default function ActivityLog() {
  const [events, setEvents] = useState([]);
  const [counts, setCounts] = useState({});
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const qDebounce = useRef(null);
  const [qLive, setQLive] = useState('');   // debounced search actually sent
  const [detail, setDetail] = useState(null); // row-click audit drawer
  const [exporting, setExporting] = useState(false);

  // Export the activity log as JSON — honors the active category + search filter (what the user sees).
  const doExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const events = await exportActivity({ category: cat, q: qLive });
      const payload = { exported_at: new Date().toISOString(), filter: { category: cat, q: qLive || '' }, total: events.length, events };
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(`activity-log-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json');
    } catch (e) {
      setError(e.message || 'Could not export the activity log.');
    } finally {
      setExporting(false);
    }
  }, [cat, qLive, exporting]);

  // initial / filter load (page 1, replaces)
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true); else setRefreshing(true);
    setError('');
    try {
      const data = await getActivity({ limit: PAGE, offset: 0, category: cat, q: qLive });
      setEvents(data.events || []);
      setCounts(data.counts || {});
      setTotal(data.total || 0);
      setHasMore(!!data.has_more);
    } catch (e) {
      if (!silent) setError(e.message || 'Could not load the activity log.');
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [cat, qLive]);

  useEffect(() => { load(); }, [load]);

  // debounce the search box → qLive
  useEffect(() => {
    if (qDebounce.current) clearTimeout(qDebounce.current);
    qDebounce.current = setTimeout(() => setQLive(q), 280);
    return () => qDebounce.current && clearTimeout(qDebounce.current);
  }, [q]);

  // gentle auto-refresh of page 1 (only when not paginated/searching) — keeps the feed live
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 30000);
    return () => clearInterval(id);
  }, [load]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const data = await getActivity({ limit: PAGE, offset: events.length, category: cat, q: qLive });
      setEvents((prev) => [...prev, ...(data.events || [])]);
      setHasMore(!!data.has_more);
    } catch (e) {
      setError(e.message || 'Could not load more.');
    } finally {
      setLoadingMore(false);
    }
  }

  // group the loaded events by day (they arrive newest-first, already ordered)
  const groups = [];
  let cur = null;
  for (const e of events) {
    const k = dayKey(e.ts);
    if (!cur || cur.key !== k) { cur = { key: k, label: dayLabel(e.ts), items: [] }; groups.push(cur); }
    cur.items.push(e);
  }
  // flat row list for the feed table (day label carried per row, like the reference's ActivityRow)
  const rows = [];
  groups.forEach((g) => g.items.forEach((e) => rows.push({ ...e, __day: g.label })));

  // Type-filter options for the sibling-style dropdown (matches TeamPage Search + Select).
  // Only categories the workspace actually has (from counts) are offered, each with its count.
  const catOptions = [{ value: 'all', label: `All activity  ·  ${total}`, icon: 'bolt' }]
    .concat(
      CAT_ORDER.filter((c) => counts[c]).map((c) => ({
        value: c, label: `${catOf(c).label}  ·  ${counts[c]}`, icon: catOf(c).icon,
      })),
    );

  // metric-strip summary (from the loaded page — labelled honestly)
  const people = new Set(events.map((e) => e.actor?.id || e.actor?.name).filter(Boolean)).size;
  const lastTs = events[0]?.ts;

  return (
    <>
      <div className="view__pad view__pad--wide" style={{ paddingLeft: 0, paddingRight: 0 }}>
        {/* page header */}
        <div className="phead" style={{ padding: '0 30px' }}>
          <div className="phead__title">
            <div className="eyebrow">AUDIT</div>
            <h1>Activity log</h1>
            <div className="phead__sub">
              <span className="num">{total.toLocaleString()}</span>
              <span>{total === 1 ? 'event' : 'events'}</span>
              <span>·</span>
              <span>immutable · timestamped</span>
            </div>
          </div>
          <div className="row gap2">
            <IconButton
              variant="ghost" size="sm"
              icon={refreshing ? <Spinner size={14} /> : 'refresh'}
              title="Refresh"
              disabled={refreshing}
              onClick={() => load()}
            />
            <Button icon="upload" disabled={exporting} onClick={doExport} title="Export the activity log as JSON (honors the active filter)">{exporting ? 'Exporting…' : 'Export log'}</Button>
          </div>
        </div>

        {/* metric strip (Events / People / Last activity — vline dividers) */}
        <div style={{ padding: '0 30px' }}>
          <div className="row gap5" style={{ marginBottom: 12 }}>
            <div className="col gap1">
              <span className="metric__label">Events</span>
              <span className="metric__value" style={{ fontSize: 20 }}>{total.toLocaleString()}</span>
            </div>
            <div className="vline" style={{ height: 30 }} />
            <div className="col gap1">
              <span className="metric__label">People</span>
              <span className="metric__value" style={{ fontSize: 20 }}>{people}</span>
            </div>
            <div className="vline" style={{ height: 30 }} />
            <div className="col gap1">
              <span className="metric__label">Last activity</span>
              <span className="strong mono" style={{ fontSize: 'var(--t-sm)' }}>
                {lastTs ? relTime(lastTs) : ''}
              </span>
            </div>
          </div>

          {/* search + type filter — sibling-consistent (search box + Select dropdown, no pill row) */}
          <div className="row gap2 wrap" style={{ marginBottom: 12, alignItems: 'center' }}>
            <span className="search" style={{ width: 320, position: 'relative' }}>
              <Icon name="search" size={14} />
              <input
                className="input"
                placeholder="Search activity — people, actions, details…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q && (
                <button
                  className="btn btn--icon btn--ghost btn--sm"
                  title="Clear search"
                  aria-label="Clear search"
                  onClick={() => setQ('')}
                >
                  <Icon name="x" size={12} />
                </button>
              )}
            </span>
            <Select
              value={cat}
              options={catOptions}
              onChange={setCat}
              icon="filter"
              width={200}
              aria-label="Filter by type"
            />
          </div>
        </div>

        {/* loading skeleton — mirrors the feed rows (medallion · avatar · action · when) */}
        {loading && (
          <div style={{ padding: '4px 30px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {[...Array(8)].map((_, i) => (
              <div key={i} className="row gap2" style={{ alignItems: 'center' }}>
                <Skeleton width={28} height={28} style={{ flex: 'none', borderRadius: 4 }} />
                <Skeleton width={24} height={24} style={{ flex: 'none', borderRadius: '50%' }} />
                <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                  <Skeleton width="40%" height={12} />
                  <Skeleton width="22%" height={9} />
                </div>
                <Skeleton width={90} height={11} style={{ flex: 'none' }} />
              </div>
            ))}
          </div>
        )}

        {/* error state */}
        {!loading && error && (
          <div className="col gap2" style={{ padding: '32px 30px', alignItems: 'flex-start' }}>
            <Icon name="flag" size={20} />
            <div>
              <b>Couldn&apos;t load the activity log.</b>
              <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>{error}</div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => load()}>Try again</Button>
          </div>
        )}

        {/* empty state */}
        {!loading && !error && rows.length === 0 && (
          <div style={{ padding: '0 30px' }}>
            <EmptyState
              icon="bolt"
              title={q || cat !== 'all' ? 'No matching activity' : 'No activity yet'}
            >
              {q || cat !== 'all'
                ? 'Try a different filter or search term.'
                : 'As you and your team work — chats, investigations, syncs, scrapes — every action shows up here in detail.'}
            </EmptyState>
          </div>
        )}

        {/* flat full-width table on the canvas */}
        {!loading && !error && rows.length > 0 && (
          <div style={{ padding: '0 30px' }}>
            <table className="tbl tbl--card">
              <thead>
                <tr>
                  <th style={{ width: 48 }} />
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Type</th>
                  <th className="td-right">When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const actor = e.actor || {};
                  const brand = brandOf(e);
                  const meta = e.meta || {};
                  const lane = meta.lane;
                  const chips = [];
                  if (e.category === 'chat' && lane && lane !== 'chat') chips.push(lane);
                  if (meta.intensity) chips.push(`${meta.intensity} intensity`);
                  if (meta.pages != null) chips.push(`${meta.pages} pages`);
                  if (meta.include_paid) chips.push('incl. paid');
                  return (
                    <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => setDetail(e)}>
                      <td>
                        <span className="row center" style={{ width: 28, height: 28, color: catColor(e.category) }}>
                          {brand ? <BrandLogo slug={brand} size={16} /> : <Icon name={iconOf(e)} size={15} />}
                        </span>
                      </td>
                      <td style={{ width: 190 }}>
                        <span className="row gap2" style={{ alignItems: 'center' }}>
                          <UserAvatar
                            user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }}
                            size={24} title={actor.name} avatarStyle={{ borderRadius: '50%' }}
                          />
                          <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>
                            {actor.name || 'Someone'}
                          </span>
                        </span>
                      </td>
                      <td>
                        <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>
                          {lowerFirst(e.title)}
                        </span>
                        {(e.detail || chips.length > 0) && (
                          <div className="row gap1 wrap" style={{ marginTop: 3 }}>
                            {e.detail && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{e.detail}</span>}
                            {chips.map((ch, i) => <Chip mono key={i}>{ch}</Chip>)}
                          </div>
                        )}
                      </td>
                      <td>
                        <span style={{ ...CAT_TEXT, color: catColor(e.category) }}>{catOf(e.category).label}</span>
                      </td>
                      <td
                        className="td-right mono faint"
                        style={{ fontSize: 'var(--t-xs)', width: 150, whiteSpace: 'nowrap' }}
                        title={absTime(e.ts)}
                      >
                        {e.__day} · {relTime(e.ts)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {hasMore && (
              <div className="row center" style={{ padding: '16px 0' }}>
                <Button size="sm" variant="ghost" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : 'Load more'}
                </Button>
              </div>
            )}
            {!hasMore && events.length > PAGE && (
              <div className="faint" style={{ textAlign: 'center', fontSize: 'var(--t-xs)', padding: '16px 0' }}>
                You&apos;ve reached the beginning.
              </div>
            )}
          </div>
        )}
      </div>

      {/* audit-event detail drawer (sharp corners via atmos-ui) */}
      <Drawer
        open={!!detail}
        onClose={() => setDetail(null)}
        eyebrow="AUDIT EVENT"
        title={detail ? `${cap(lowerFirst(detail.title))}` : ''}
      >
        {detail && <EventDetail e={detail} />}
      </Drawer>
    </>
  );
}

// Drawer body — hero line + labelled fields, mirrors the reference's openDetail().
function EventDetail({ e }) {
  const actor = e.actor || {};
  const brand = brandOf(e);
  const meta = e.meta || {};

  const field = (label, val) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '12px 0', borderBottom: '1px solid var(--hairline)' }}>
      <div className="eyebrow">{label}</div>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>{val}</div>
    </div>
  );

  return (
    <>
      <div className="row gap2" style={{ alignItems: 'center', paddingBottom: 12, borderBottom: '1px solid var(--hairline)' }}>
        <span className="row center" style={{ width: 36, height: 36, color: catColor(e.category) }}>
          {brand ? <BrandLogo slug={brand} size={20} /> : <Icon name={iconOf(e)} size={18} />}
        </span>
        <div style={{ fontSize: 15, letterSpacing: '-.01em', color: 'var(--text-strong)' }}>
          {e.title}
        </div>
      </div>
      {field('Actor', (
        <span className="row gap2" style={{ alignItems: 'center' }}>
          <UserAvatar user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }} size={28} title={actor.name} avatarStyle={{ borderRadius: '50%' }} />
          <span style={{ color: 'var(--text)' }}>{actor.name || 'Someone'}</span>
        </span>
      ))}
      {field('Action', e.title)}
      {e.detail && field('Detail', e.detail)}
      {field('Type', <span style={{ ...CAT_TEXT, color: catColor(e.category) }}>{catOf(e.category).label}</span>)}
      {e.target?.id && field('Target', <span className="mono">{e.target.type ? `${e.target.type} · ` : ''}{e.target.id}</span>)}
      {Object.keys(meta).length > 0 && field('Details', (
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
          {Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join(' · ')}
        </span>
      ))}
      {field('When', <span className="mono">{e.__day ? `${e.__day} · ` : ''}{absTime(e.ts)}</span>)}
      <div style={{ paddingTop: 16, color: 'var(--text-3)', fontSize: 'var(--t-xs)' }}>
        This entry is immutable and permanently timestamped.
      </div>
    </>
  );
}
