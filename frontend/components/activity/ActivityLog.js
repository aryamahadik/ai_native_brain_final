'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import './activity.css';
import { getActivity } from '@/lib/activityApi';
import { Avatar } from '@/lib/avatars';
import UserAvatar from '@/components/UserAvatar';

// ── category & action presentation ───────────────────────────────────────────
// Minimal + premium: monochrome line icons (from the global #i-* sprite) — NO rainbow tints. The
// only real color comes from (a) genuine integration BRAND logos and (b) the actor's initials avatar.
const CATS = {
  chat:          { label: 'Chat',           icon: 'i-message' },
  investigation: { label: 'Investigations', icon: 'i-target' },
  scrape:        { label: 'Web scrapes',    icon: 'i-globe' },
  data:          { label: 'Data',           icon: 'i-bolt' },
  integration:   { label: 'Integrations',   icon: 'i-link' },
  workspace:     { label: 'Workspace',      icon: 'i-grid' },
  team:          { label: 'Team',           icon: 'i-users' },
  account:       { label: 'Account',        icon: 'i-user' },
  other:         { label: 'Other',          icon: 'i-info' },
};
const CAT_ORDER = ['chat', 'investigation', 'scrape', 'data', 'integration', 'team', 'workspace', 'account', 'other'];
const ACTION_ICON = {
  'chat.thread.created': 'i-message',
  'chat.thread.renamed': 'i-edit',
  'chat.thread.deleted': 'i-trash',
  'chat.message': 'i-message',
  'investigation.started': 'i-target',
  'scrape.started': 'i-globe',
  'brain.run': 'i-bolt',
  'integration.connected': 'i-link',
  'integration.disconnected': 'i-x',
  'integration.synced': 'i-refresh',
  'integration.purged': 'i-trash',
  'workspace.created': 'i-grid',
  'workspace.joined': 'i-users',
  'team.role_changed': 'i-sliders',
  'team.member_removed': 'i-trash',
  'team.permissions_changed': 'i-lock',
  'account.login': 'i-arrow-right',
  'account.logout': 'i-logout',
  'account.password_changed': 'i-lock',
  'account.email_changed': 'i-mail',
};
const catOf = (c) => CATS[c] || CATS.other;
const iconOf = (e) => ACTION_ICON[e.action] || catOf(e.category).icon;

// Real brand logos for integration events — Iconify `logos` set (full-colour SVGs, same source the
// Integrations page uses). The event's target.id is the integration slug. Falls back to a mono icon.
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams',
};
const brandOf = (e) => (e.category === 'integration' ? BRAND_ICON[e.target?.id] : null);

// ── avatars (match TeamPage palette — action-blue led, Cohere editorial) ─────
const AVATAR_COLORS = ['#1863dc', '#0e8a9b', '#2f9e6b', '#7a59c0', '#b8862f', '#3b7dd8', '#0d7a6a', '#9b5bb0'];
const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const avatarColor = (key) => AVATAR_COLORS[hashOf(key || '') % AVATAR_COLORS.length];
const initials = (name, email) => {
  const base = (name || email || '?').trim();
  const parts = base.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || base[0]?.toUpperCase() || '?';
};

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

  const pills = [{ key: 'all', label: 'All', count: total, icon: 'i-bolt' }]
    .concat(CAT_ORDER.filter((c) => counts[c]).map((c) => ({ key: c, label: catOf(c).label, count: counts[c], icon: catOf(c).icon })));

  // rail summary (from the loaded page — labelled honestly)
  const people = new Set(events.map((e) => e.actor?.id || e.actor?.name).filter(Boolean)).size;
  const lastTs = events[0]?.ts;

  return (
    <div className="act-page">
      {/* Header */}
      <div className="act-head">
        <div>
          <span className="act-eyebrow">Workspace</span>
          <h1 className="act-title">Activity log</h1>
          <p className="act-sub">
            A complete, time-stamped trail of everything happening in this workspace.
            {total ? <> · <b>{total.toLocaleString()}</b> {total === 1 ? 'event' : 'events'}</> : null}
          </p>
        </div>
        <button className={`act-refresh${refreshing ? ' act-refresh--spin' : ''}`} onClick={() => load()} title="Refresh">
          <svg className="ic" aria-hidden="true"><use href="#i-refresh" /></svg>
          <span>Refresh</span>
        </button>
      </div>

      {/* Search — full width */}
      <div className="act-search">
        <svg className="ic act-search-ic" aria-hidden="true"><use href="#i-search" /></svg>
        <input
          className="act-search-input"
          placeholder="Search activity — people, actions, details…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q && (
          <button className="act-search-clear" onClick={() => setQ('')} title="Clear" aria-label="Clear search">
            <svg className="ic" aria-hidden="true"><use href="#i-x" /></svg>
          </button>
        )}
      </div>

      {/* Full-width overview: the feed (main) + a summary / filter rail (like the Integrations overview) */}
      <div className="act-grid">
        <div className="act-main">
          {loading ? (
            <div className="act-feed">
              {[0, 1, 2, 3, 4, 5].map((i) => <div className="act-skel" key={i} style={{ animationDelay: `${i * 70}ms` }} />)}
            </div>
          ) : error ? (
            <div className="act-error">
              <svg className="ic" aria-hidden="true"><use href="#i-warn" /></svg>
              <div><b>Couldn’t load the activity log.</b><div className="act-error-msg">{error}</div></div>
              <button className="act-btn" onClick={() => load()}>Try again</button>
            </div>
          ) : events.length === 0 ? (
            <div className="act-empty">
              <div className="act-empty-ico"><svg className="ic" aria-hidden="true"><use href="#i-bolt" /></svg></div>
              <div className="act-empty-title">{q || cat !== 'all' ? 'No matching activity' : 'No activity yet'}</div>
              <div className="act-empty-sub">
                {q || cat !== 'all'
                  ? 'Try a different filter or search term.'
                  : 'As you and your team work — chats, investigations, syncs, scrapes — every action shows up here in detail.'}
              </div>
            </div>
          ) : (
            <div className="act-feed">
              {groups.map((g) => (
                <section className="act-day" key={g.key}>
                  <div className="act-day-head">
                    <span className="act-day-label">{g.label}</span>
                    <span className="act-day-rule" />
                    <span className="act-day-count">{g.items.length}</span>
                  </div>
                  <ol className="act-list">
                    {g.items.map((e) => <Row key={e.id} e={e} />)}
                  </ol>
                </section>
              ))}

              {hasMore && (
                <div className="act-more">
                  <button className="act-btn" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
              {!hasMore && events.length > PAGE && (
                <div className="act-end">You’ve reached the beginning.</div>
              )}
            </div>
          )}
        </div>

        {/* Right rail: summary + filter-by-type */}
        <aside className="act-aside">
          <div className="act-card act-card--dark">
            <div className="act-card-title">Overview</div>
            <div className="act-stats">
              <div className="act-stat">
                <div className="act-stat-v">{(total || 0).toLocaleString()}</div>
                <div className="act-stat-k">{total === 1 ? 'Event' : 'Events'}</div>
              </div>
              <div className="act-stat">
                <div className="act-stat-v">{people || 0}</div>
                <div className="act-stat-k">{people === 1 ? 'Person' : 'People'}</div>
              </div>
            </div>
            {lastTs && <div className="act-laststat">Last activity {relTime(lastTs)}</div>}
          </div>

          <div className="act-card">
            <div className="act-card-title">Filter by type</div>
            <div className="act-filters">
              {pills.map((p) => {
                const active = cat === p.key;
                return (
                  <button key={p.key} className={`act-filter${active ? ' act-filter--active' : ''}`} onClick={() => setCat(p.key)}>
                    <span className="act-filter-ico"><svg className="ic" aria-hidden="true"><use href={`#${p.icon}`} /></svg></span>
                    <span className="act-filter-label">{p.label}</span>
                    <span className="act-filter-count">{p.count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function BrandLogo({ icon }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return (
    <img className="act-node-img" src={`https://api.iconify.design/logos:${icon}.svg`}
         alt="" loading="lazy" onError={() => setBad(true)} />
  );
}

function Row({ e }) {
  const actor = e.actor || {};
  const ac = avatarColor(actor.email || actor.name);
  const lane = e.meta?.lane;
  const meta = e.meta || {};
  const brand = brandOf(e);
  // small contextual chips from meta (kept terse + lowercase — minimal, not loud)
  const chips = [];
  if (e.category === 'chat' && lane && lane !== 'chat') chips.push(lane);
  if (meta.intensity) chips.push(`${meta.intensity} intensity`);
  if (meta.pages != null) chips.push(`${meta.pages} pages`);
  if (meta.include_paid) chips.push('incl. paid');

  return (
    <li className="act-row">
      <div className="act-rail">
        {brand ? (
          <span className="act-node act-node--brand"><BrandLogo icon={brand} /></span>
        ) : (
          <span className="act-node act-node--icon">
            <svg className="ic" aria-hidden="true"><use href={`#${iconOf(e)}`} /></svg>
          </span>
        )}
      </div>
      <div className="act-body">
        <div className="act-line">
          <UserAvatar user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }}
            size={24} title={actor.name} className="act-avatar" style={{ borderRadius: '50%' }} />
          <span className="act-text">
            <b className="act-actor">{actor.name || 'Someone'}</b>{' '}
            <span className="act-action">{lowerFirst(e.title)}</span>
          </span>
          <span className="act-time" title={absTime(e.ts)}>{relTime(e.ts)}</span>
        </div>
        {(e.detail || chips.length > 0) && (
          <div className="act-detail">
            {e.detail && <span className="act-detail-text">{e.detail}</span>}
            {chips.map((ch, i) => <span className="act-chip" key={i}>{ch}</span>)}
          </div>
        )}
      </div>
    </li>
  );
}

// "Started a new chat" → "started a new chat" (reads as "<Name> started a new chat"), but keep
// proper nouns / acronyms that begin with two caps (e.g. "AI Brain") intact.
function lowerFirst(s) {
  if (!s) return '';
  if (s.length > 1 && s[1] === s[1].toUpperCase() && /[A-Z]/.test(s[1])) return s; // "AI ..." stays
  return s[0].toLowerCase() + s.slice(1);
}
