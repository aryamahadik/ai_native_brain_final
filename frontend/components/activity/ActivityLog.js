'use client';
// Activity log — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only
// presentation swapped). Adopts app3's Activity design language: `.phead` header, `.eyebrow`,
// `.metric__*` stat block, atmos Search / Button / IconButton / Chip / EmptyState / Spinner,
// mono instruments, hairline timeline rows, real user Avatars (via UserAvatar) + integration
// BrandLogos. Structural layout containers (.act-*) kept in activity.css; visual element classes
// swapped to atmos. Scoped under `.atmos-ui`. One accent (orange) = the live "just now" nothing;
// active filter = `--fill-2` fill + ink (NOT orange).
import { useState, useEffect, useCallback, useRef } from 'react';
import './activity.css';
import { getActivity } from '@/lib/activityApi';
import UserAvatar from '@/components/UserAvatar';
import { Button, IconButton, Chip, Icon, Search, Spinner, EmptyState } from '@/components/atmos-ui';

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

  const pills = [{ key: 'all', label: 'All', count: total, icon: 'bolt' }]
    .concat(CAT_ORDER.filter((c) => counts[c]).map((c) => ({ key: c, label: catOf(c).label, count: counts[c], icon: catOf(c).icon })));

  // rail summary (from the loaded page — labelled honestly)
  const people = new Set(events.map((e) => e.actor?.id || e.actor?.name).filter(Boolean)).size;
  const lastTs = events[0]?.ts;

  return (
    <div className="atmos-ui act-page">
      {/* Header — .phead: neutral eyebrow, medium heading, mono sub-count */}
      <div className="act-head phead">
        <div className="phead__title">
          <div className="eyebrow">Workspace</div>
          <h1>Activity log</h1>
          <div className="phead__sub">
            <span>A complete, time-stamped trail of everything happening in this workspace.</span>
            {total ? <><span>·</span><span className="num">{total.toLocaleString()}</span><span>{total === 1 ? 'event' : 'events'}</span></> : null}
          </div>
        </div>
        <div className="row gap1 none">
          <IconButton
            variant="ghost" size="sm"
            icon={refreshing ? <Spinner size={14} /> : 'refresh'}
            title="Refresh"
            disabled={refreshing}
            onClick={() => load()}
          />
          <Button size="sm" icon="refresh" onClick={() => load()}>Refresh</Button>
        </div>
      </div>

      {/* Search — full width, atmos Search primitive */}
      <div className="act-search">
        <Search
          placeholder="Search activity — people, actions, details…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q && (
          <IconButton
            className="act-search-clear" variant="ghost" size="sm" icon="x"
            title="Clear" aria-label="Clear search" onClick={() => setQ('')}
          />
        )}
      </div>

      {/* Full-width overview: the feed (main) + a summary / filter rail */}
      <div className="act-grid">
        <div className="act-main">
          {loading ? (
            <div className="act-feed">
              {[0, 1, 2, 3, 4, 5].map((i) => <div className="act-skel skel" key={i} style={{ animationDelay: `${i * 70}ms` }} />)}
            </div>
          ) : error ? (
            <div className="act-error">
              <Icon name="flag" size={20} />
              <div><b>Couldn’t load the activity log.</b><div className="act-error-msg">{error}</div></div>
              <Button size="sm" className="none" onClick={() => load()}>Try again</Button>
            </div>
          ) : events.length === 0 ? (
            <EmptyState
              icon="bolt"
              title={q || cat !== 'all' ? 'No matching activity' : 'No activity yet'}
            >
              {q || cat !== 'all'
                ? 'Try a different filter or search term.'
                : 'As you and your team work — chats, investigations, syncs, scrapes — every action shows up here in detail.'}
            </EmptyState>
          ) : (
            <div className="act-feed">
              {groups.map((g) => (
                <section className="act-day" key={g.key}>
                  <div className="act-day-head">
                    <span className="act-day-label eyebrow">{g.label}</span>
                    <span className="act-day-rule" />
                    <span className="act-day-count mono faint">{g.items.length}</span>
                  </div>
                  <ol className="act-list">
                    {g.items.map((e) => <Row key={e.id} e={e} />)}
                  </ol>
                </section>
              ))}

              {hasMore && (
                <div className="act-more">
                  <Button size="sm" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </Button>
                </div>
              )}
              {!hasMore && events.length > PAGE && (
                <div className="act-end eyebrow">You’ve reached the beginning.</div>
              )}
            </div>
          )}
        </div>

        {/* Right rail: summary + filter-by-type */}
        <aside className="act-aside">
          <div className="act-card act-card--dark">
            <div className="act-card-title eyebrow">Overview</div>
            <div className="act-stats">
              <div className="act-stat metric">
                <div className="metric__value">{(total || 0).toLocaleString()}</div>
                <div className="metric__label">{total === 1 ? 'Event' : 'Events'}</div>
              </div>
              <div className="act-stat metric">
                <div className="metric__value">{people || 0}</div>
                <div className="metric__label">{people === 1 ? 'Person' : 'People'}</div>
              </div>
            </div>
            {lastTs && <div className="act-laststat faint">Last activity <span className="mono">{relTime(lastTs)}</span></div>}
          </div>

          <div className="act-card">
            <div className="act-card-title eyebrow">Filter by type</div>
            <div className="act-filters">
              {pills.map((p) => {
                const active = cat === p.key;
                return (
                  <button key={p.key} className={`act-filter${active ? ' act-filter--active' : ''}`} onClick={() => setCat(p.key)}>
                    <span className="act-filter-ico"><Icon name={p.icon} size={16} /></span>
                    <span className="act-filter-label">{p.label}</span>
                    <span className="act-filter-count mono">{p.count}</span>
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

// Real brand-logo tile (integration events) — Iconify colored SVG, falls back to nothing so the
// mono icon can render instead.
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
            <Icon name={iconOf(e)} size={16} />
          </span>
        )}
      </div>
      <div className="act-body">
        <div className="act-line">
          <UserAvatar user={{ id: actor.id, name: actor.name, email: actor.email, avatar: actor.avatar }}
            size={24} title={actor.name} className="act-avatar" style={{ borderRadius: '50%' }} />
          <span className="act-text">
            <b className="act-actor">{actor.name || 'Someone'}</b>{' '}
            <span className="act-action muted">{lowerFirst(e.title)}</span>
          </span>
          <span className="act-time mono faint" title={absTime(e.ts)}>{relTime(e.ts)}</span>
        </div>
        {(e.detail || chips.length > 0) && (
          <div className="act-detail">
            {e.detail && <span className="act-detail-text">{e.detail}</span>}
            {chips.map((ch, i) => <Chip mono key={i} className="act-chip">{ch}</Chip>)}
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
