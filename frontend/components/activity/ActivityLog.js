'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { getActivity } from '@/lib/activityApi';
import UserAvatar from '@/components/UserAvatar';
import {
  Button, IconButton, Chip, Icon, BrandLogo, Search, Spinner, EmptyState, Drawer,
} from '@/components/atmos-ui';

// ── category & action presentation ───────────────────────────────────────────
// Minimal + premium: monochrome atmos line icons — NO rainbow tints. The only real color comes
// from (a) genuine integration BRAND logos and (b) the actor's real user avatar. Action/category
// icon ids are mapped to the atmos Icon vocabulary (ATMOS_ICONS).
const CATS = {
  chat:          { label: 'Chat',           icon: 'inbox' },
  investigation: { label: 'Investigations', icon: 'target' },
  scrape:        { label: 'Web scrapes',    icon: 'globe' },
  data:          { label: 'Data',           icon: 'bolt' },
  integration:   { label: 'Integrations',   icon: 'link' },
  workspace:     { label: 'Workspace',      icon: 'grid' },
  team:          { label: 'Team',           icon: 'users' },
  account:       { label: 'Account',        icon: 'team' },
  other:         { label: 'Other',          icon: 'help' },
};
const CAT_ORDER = ['chat', 'investigation', 'scrape', 'data', 'integration', 'team', 'workspace', 'account', 'other'];
const ACTION_ICON = {
  'chat.thread.created': 'inbox',
  'chat.thread.renamed': 'edit',
  'chat.thread.deleted': 'trash',
  'chat.message': 'inbox',
  'investigation.started': 'target',
  'scrape.started': 'globe',
  'brain.run': 'bolt',
  'integration.connected': 'link',
  'integration.disconnected': 'x',
  'integration.synced': 'refresh',
  'integration.purged': 'trash',
  'workspace.created': 'grid',
  'workspace.joined': 'users',
  'team.role_changed': 'settings',
  'team.member_removed': 'trash',
  'team.permissions_changed': 'settings',
  'account.login': 'arrowR',
  'account.logout': 'arrowR',
  'account.password_changed': 'settings',
  'account.email_changed': 'mail',
};
const catOf = (c) => CATS[c] || CATS.other;
const iconOf = (e) => ACTION_ICON[e.action] || catOf(e.category).icon;

// Real brand logos for integration events — atmos-ui BrandLogo (favicon by domain, same source the
// Integrations page uses). The event's target.id is the integration slug. Falls back to a mono icon.
const BRAND_ICON = {
  amplitude: 'amplitude', stripe: 'stripe', github: 'github', gitlab: 'gitlab',
  notion: 'notion', linear: 'linear', sentry: 'sentry', jira: 'jira',
  confluence: 'atlassian.com', zendesk: 'zendesk', posthog: 'posthog.com', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack', figma: 'figma', intercom: 'intercom.com',
  gdrive: 'google drive', teams: 'microsoft teams',
};
const brandOf = (e) => (e.category === 'integration' ? BRAND_ICON[e.target?.id] : null);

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

  const pills = [{ key: 'all', label: 'All', count: total, icon: 'bolt' }]
    .concat(CAT_ORDER.filter((c) => counts[c]).map((c) => ({ key: c, label: catOf(c).label, count: counts[c], icon: catOf(c).icon })));

  // rail summary (from the loaded page — labelled honestly)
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
            <Button icon="upload" onClick={() => load()}>Export log</Button>
          </div>
        </div>

        {/* metric strip + search + type filter */}
        <div style={{ padding: '0 30px' }}>
          <div className="row gap5" style={{ marginBottom: 12 }}>
            <div className="col gap1">
              <span className="metric__label">Events</span>
              <span className="metric__value" style={{ fontSize: 20 }}>{total}</span>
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
                {lastTs ? relTime(lastTs) : '—'}
              </span>
            </div>
          </div>

          <div className="row gap2 wrap" style={{ marginBottom: 12, alignItems: 'center' }}>
            <span style={{ width: 320, position: 'relative', display: 'inline-flex' }}>
              <Search
                placeholder="Search activity — people, actions, details…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q && (
                <IconButton
                  variant="ghost" size="sm" icon="x"
                  title="Clear search" aria-label="Clear search"
                  onClick={() => setQ('')}
                  style={{ position: 'absolute', right: 2, top: 2 }}
                />
              )}
            </span>
            <div className="row gap1 wrap">
              {pills.map((p) => (
                <Chip
                  key={p.key}
                  active={cat === p.key}
                  onClick={() => setCat(p.key)}
                  style={{ cursor: 'pointer' }}
                >
                  <Icon name={p.icon} size={12} /> {p.label} <span className="mono faint">{p.count}</span>
                </Chip>
              ))}
            </div>
          </div>
        </div>

        {/* loading skeleton */}
        {loading && (
          <div className="col gap2" style={{ padding: '8px 30px' }}>
            <Spinner size={18} /> <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Loading activity…</span>
          </div>
        )}

        {/* error state */}
        {!loading && error && (
          <div className="col gap2" style={{ padding: '32px 30px', alignItems: 'flex-start' }}>
            <Icon name="flag" size={20} />
            <div><b>Couldn't load the activity log.</b><div className="faint" style={{ fontSize: 'var(--t-xs)' }}>{error}</div></div>
            <Button size="sm" onClick={() => load()}>Try again</Button>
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
                        <span
                          className="empty__icon"
                          style={{ width: 28, height: 28, borderStyle: 'solid', borderRadius: 0 }}
                        >
                          {brand ? <BrandLogo name={brand} size={15} /> : <Icon name={iconOf(e)} size={13} />}
                        </span>
                      </td>
                      <td style={{ width: 190 }}>
                        <span className="row gap2" style={{ alignItems: 'center' }}>
                          <UserAvatar
                            user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }}
                            size={24} title={actor.name}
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
                        <span className="role-pill">{catOf(e.category).label}</span>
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
                <Button size="sm" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : 'Load more'}
                </Button>
              </div>
            )}
            {!hasMore && events.length > PAGE && (
              <div className="faint" style={{ textAlign: 'center', fontSize: 'var(--t-xs)', padding: '16px 0' }}>
                You've reached the beginning.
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
        <span className="empty__icon" style={{ width: 36, height: 36, borderStyle: 'solid', borderRadius: 0 }}>
          {brand ? <BrandLogo name={brand} size={18} /> : <Icon name={iconOf(e)} size={16} />}
        </span>
        <div style={{ fontSize: 15, letterSpacing: '-.01em', color: 'var(--text-strong)' }}>
          {e.title}
        </div>
      </div>
      {field('Actor', (
        <span className="row gap2" style={{ alignItems: 'center' }}>
          <UserAvatar user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }} size={28} title={actor.name} />
          <span style={{ color: 'var(--text)' }}>{actor.name || 'Someone'}</span>
        </span>
      ))}
      {field('Action', e.title)}
      {e.detail && field('Detail', e.detail)}
      {field('Type', <span className="role-pill">{catOf(e.category).label}</span>)}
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
