'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import './integrations.css';
import FieldSelector from './FieldSelector';
import ConnectModal from './ConnectModal';
import {
  getCatalog, getIntegrationDetail, getStreamFields,
  saveStreamSelection, syncIntegration, getSyncStatus,
  connectIntegration, testConnection, disconnectIntegration, purgeIntegrationData,
} from '@/lib/integrationsApi';
import { listProducts, createProduct, setProductIntegration } from '@/lib/productsApi';

const fmt = (n) => (n == null ? '—' : n.toLocaleString());
const initials = (name) => (name || '?').slice(0, 2).toUpperCase();
const titleCase = (s) => (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// relative time for "last sync / last test" — small, dependency-free.
function rel(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  if (isNaN(d)) return null;
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Full-color brand logos via Iconify's `logos` set (SVGPorn) — reliable, covers all 18
// (incl. amplitude/slack/teams which Simple Icons dropped). Initials tile is the offline fallback.
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams',
};
function Logo({ slug, name, lg }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  const cls = `ig-logo${lg ? ' ig-logo--lg' : ''}`;
  if (!icon || bad) return <div className={`${cls} ig-logo--init`}>{initials(name)}</div>;
  return (
    <div className={`${cls} ig-logo--brand`}>
      <img src={`https://api.iconify.design/logos:${icon}.svg`} alt={`${name} logo`} loading="lazy" onError={() => setBad(true)} />
    </div>
  );
}

function StatusPill({ status }) {
  const label = { active: 'Connected', connected: 'Connected', configured: 'Configured',
    not_connected: 'Not connected' }[status] || titleCase(status) || 'Not connected';
  return <span className={`ig-pill ig-pill--${status || 'not_connected'}`}>{label}</span>;
}

function Toast({ msg, kind }) {
  if (!msg) return null;
  return <div className={`ig-toast ig-toast--${kind || 'ok'}`}>{msg}</div>;
}

// open something on Enter/Space (keyboard parity with onClick)
function onKey(fn) {
  return (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
}

// confirm dialog for destructive actions (purge / disconnect)
function ConfirmDialog({ title, body, confirmLabel, danger, busy, onConfirm, onCancel }) {
  return (
    <div className="ig-modal-overlay" onClick={onCancel} role="presentation">
      <div className="ig-modal ig-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="ig-modal-head"><div className="ig-modal-title">{title}</div></div>
        <div className="ig-modal-body"><p className="ig-confirm-body">{body}</p>
          <div className="ig-modal-foot">
            <div style={{ flex: 1 }} />
            <button className="ig-btn" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className={`ig-btn ${danger ? 'ig-btn--danger' : 'ig-btn--primary'}`} onClick={onConfirm} disabled={busy}>
              {busy ? 'Working…' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── small inline icons (stroke, currentColor — no emoji) ─────────────────────
const Ico = {
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" strokeLinecap="round" /></>,
  arrow: <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  sync: <path d="M21 12a9 9 0 11-2.64-6.36M21 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />,
  bolt: <path d="M13 3L4 14h6l-1 7 9-11h-6l1-7z" strokeLinejoin="round" />,
  plug: <path d="M9 3v6m6-6v6M7 9h10v3a5 5 0 01-10 0V9zm5 8v4" strokeLinecap="round" strokeLinejoin="round" />,
  pulse: <path d="M3 12h4l2 6 4-14 2 8h6" strokeLinecap="round" strokeLinejoin="round" />,
  play: <path d="M8 5l11 7-11 7V5z" strokeLinejoin="round" />,
  pause: <path d="M9 5v14M15 5v14" strokeLinecap="round" />,
  doc: <path d="M7 3h7l4 4v14H7V3zM14 3v4h4" strokeLinejoin="round" strokeLinecap="round" />,
  link: <path d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1m-1 8a5 5 0 01-7 0l-2-2a5 5 0 017-7l1 1" strokeLinecap="round" strokeLinejoin="round" />,
  unlink: <path d="M7 8l-3 3a4.5 4.5 0 006 6l1-1m3-3l3-3a4.5 4.5 0 00-6-6l-1 1M5 4l15 15" strokeLinecap="round" strokeLinejoin="round" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m1 0v12a1 1 0 01-1 1H8a1 1 0 01-1-1V7" strokeLinecap="round" strokeLinejoin="round" />,
};
function I({ name, size = 15 }) {
  return <svg className="ig-ic" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.9" aria-hidden="true">{Ico[name]}</svg>;
}

// curated category order (premium connector pages group, not just list); unknowns fall to the end alpha.
const CAT_ORDER = ['Analytics', 'Dev', 'Issue Tracking', 'Observability', 'Payments',
  'Support', 'Communication', 'Docs & Knowledge', 'Design'];
const catRank = (c) => { const i = CAT_ORDER.indexOf(c || ''); return i === -1 ? 99 : i; };
const isConnected = (it) => it.has_credentials || it.status === 'connected';

// ── one premium connector card ───────────────────────────────────────────────
function Card({ it, onOpen }) {
  const conn = isConnected(it);
  return (
    <div className={`ig-card ${conn ? 'ig-card--on' : ''}`} onClick={() => onOpen(it.slug)}
         role="button" tabIndex={0} onKeyDown={onKey(() => onOpen(it.slug))}
         aria-label={`${conn ? 'Manage' : 'Connect'} ${it.name}`}>
      <div className="ig-card-top">
        <Logo slug={it.slug} name={it.name} />
        <div className="ig-card-id">
          <div className="ig-card-name">{it.name}</div>
          <div className="ig-card-cat">{it.category || it.dlt_source}</div>
        </div>
        {conn
          ? <span className="ig-card-tick" title="Connected"><I name="check" size={12} /></span>
          : <span className="ig-card-add" title="Not connected">+</span>}
      </div>
      <div className="ig-card-desc">{it.description || `${it.stream_count} streams available.`}</div>
      <div className="ig-card-foot">
        <div className="ig-card-meta">
          <span>{it.stream_count} streams</span>
          <span className="ig-card-dotsep">·</span>
          <span>{fmt(it.raw_count)} records</span>
        </div>
        <span className={`ig-card-cta ${conn ? 'ig-card-cta--manage' : ''}`}>
          {conn ? 'Manage' : 'Connect'}<I name="arrow" size={13} />
        </span>
      </div>
    </div>
  );
}

// group a list of integrations into ordered [category, rows] pairs
function groupByCategory(list, sortRows) {
  const byCat = {};
  list.forEach((it) => { const c = it.category || 'Other'; (byCat[c] ||= []).push(it); });
  return Object.keys(byCat)
    .sort((a, b) => catRank(a) - catRank(b) || a.localeCompare(b))
    .map((c) => [c, sortRows ? byCat[c].sort(sortRows) : byCat[c]]);
}

// ── landing: your connected integrations + an "Add integration" button ────────
function Catalog({ items, onOpen, onAdd, stats, onSyncAll, syncingAll }) {
  const connected = items.filter(isConnected);
  const groups = groupByCategory(connected,
    (a, b) => (b.raw_count || 0) - (a.raw_count || 0) || a.name.localeCompare(b.name));

  return (
    <>
      <div className="ig-landhead">
        <div className="ig-statline" aria-hidden="true">
          <span className="ig-sm"><b>{stats.connected}</b><i>/{stats.total}</i> connected</span>
          <span className="ig-sm-dot">·</span>
          <span className="ig-sm"><b>{fmt(stats.records)}</b> records</span>
          <span className="ig-sm-dot">·</span>
          <span className="ig-sm"><b>{stats.streams}</b> streams</span>
        </div>
        <div className="ig-landhead-btns">
          {connected.length > 0 && (
            <button className="ig-btn ig-syncall" onClick={onSyncAll} disabled={syncingAll}
                    title="Sync every connected integration">
              <span className={syncingAll ? 'ig-spin' : undefined}><I name="sync" /></span>
              {syncingAll ? 'Syncing…' : 'Sync all'}
            </button>
          )}
          <button className="ig-btn ig-btn--primary ig-addbtn" onClick={onAdd}>
            <I name="plus" /> Add integration
          </button>
        </div>
      </div>

      {connected.length === 0 ? (
        <div className="ig-empty ig-empty--cta">
          <div className="ig-empty-title">No integrations connected yet</div>
          <p>Connect a tool to start syncing its data into the company brain.</p>
          <button className="ig-btn ig-btn--primary" onClick={onAdd}><I name="plus" /> Add your first integration</button>
        </div>
      ) : (
        groups.map(([cat, rows]) => (
          <section className="ig-catsec" key={cat}>
            <div className="ig-cathead">
              <span className="ig-cathead-name">{cat}</span>
              <span className="ig-cathead-n">{rows.length}</span>
            </div>
            <div className="ig-grid">
              {rows.map((it) => <Card key={it.slug} it={it} onOpen={onOpen} />)}
            </div>
          </section>
        ))
      )}
    </>
  );
}

// ── add picker: searchable gallery of every integration (grouped) ─────────────
function AddPicker({ items, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const matches = (it) => !q
    || (it.name || '').toLowerCase().includes(q)
    || (it.slug || '').toLowerCase().includes(q)
    || (it.category || '').toLowerCase().includes(q)
    || (it.description || '').toLowerCase().includes(q);

  // available-first within each category so "add" surfaces what's not connected yet
  const groups = groupByCategory(items.filter(matches),
    (a, b) => (isConnected(a) - isConnected(b)) || a.name.localeCompare(b.name));

  return (
    <div className="ig-modal-overlay" onClick={onClose} role="presentation">
      <div className="ig-modal ig-modal--picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Add an integration">
        <div className="ig-modal-head">
          <div>
            <div className="ig-modal-title">Add an integration</div>
            <div className="ig-modal-sub">Pick a tool to connect and sync into the company brain.</div>
          </div>
          <button className="ig-modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="ig-picker-search">
          <div className="ig-search-wrap">
            <span className="ig-search-ico"><I name="search" size={16} /></span>
            <input ref={inputRef} className="ig-search-in" placeholder="Search 18 integrations…" value={query}
                   onChange={(e) => setQuery(e.target.value)} aria-label="Search integrations" />
            {query && <button className="ig-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
          </div>
        </div>
        <div className="ig-picker-body">
          {groups.length === 0 ? (
            <div className="ig-empty">No integrations match “{query}”.</div>
          ) : groups.map(([cat, rows]) => (
            <div className="ig-picker-group" key={cat}>
              <div className="ig-picker-cat">{cat}</div>
              {rows.map((it) => {
                const conn = isConnected(it);
                return (
                  <button key={it.slug} className="ig-picker-row" onClick={() => onPick(it.slug)}>
                    <Logo slug={it.slug} name={it.name} />
                    <div className="ig-picker-row-id">
                      <div className="ig-picker-row-name">{it.name}</div>
                      <div className="ig-picker-row-desc">{it.description || `${it.stream_count} streams`}</div>
                    </div>
                    {conn
                      ? <span className="ig-picker-tag"><I name="check" size={12} /> Connected</span>
                      : <span className="ig-picker-cta">Connect <I name="arrow" size={13} /></span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── detail helpers: dates, tabs, overview cells, sync chart, activity ─────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parseTs = (ts) => { if (!ts) return null; const d = new Date(ts); return isNaN(d) ? null : d; };
const dateShort = (ts) => { const d = parseTs(ts); return d ? `${MON[d.getMonth()]} ${d.getDate()}` : '—'; };
const dateTime = (ts) => { const d = parseTs(ts); if (!d) return ''; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; return `${MON[d.getMonth()]} ${d.getDate()}, ${h}:${String(d.getMinutes()).padStart(2, '0')} ${ap}`; };

const AUTH_LABEL = { oauth2: 'OAuth 2.0', oauth: 'OAuth 2.0', pat: 'Personal access token', api_key: 'API key',
  api_secret_key: 'API secret key', api_app_key: 'App + API key', basic_token: 'Basic auth', bearer: 'Bearer token' };
const authLabel = (t) => AUTH_LABEL[t] || titleCase(t);

const DETAIL_TABS = ['Overview', 'Events', 'Field mapping', 'Products', 'Webhooks', 'Logs', 'Permissions', 'Settings'];

// one big stat cell in the overview row
function Stat({ k, v, sub }) {
  return (
    <div className="ig-ov-stat">
      <div className="ig-ov-k">{k}</div>
      <div className="ig-ov-v">{v}</div>
      <div className="ig-ov-sub">{sub}</div>
    </div>
  );
}

// one row in the "About this connection" definition grid
function Fact2({ k, v, meta, mono }) {
  return (
    <div className="ig-f2">
      <span className="ig-f2-k">{k}</span>
      <span className={`ig-f2-v ${mono ? 'ig-f2-v--mono' : ''}`}>{v}{meta && <span className="ig-f2-meta">{meta}</span>}</span>
    </div>
  );
}

// 14-day sync-activity bars, bucketed from REAL sync_runs (rows loaded per day)
function SyncChart({ runs }) {
  const days = 14;
  const now = new Date();
  const buckets = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(now); d.setDate(now.getDate() - i); buckets.push({ d, rows: 0, runs: 0, failed: 0 }); }
  const key = (dt) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  const idx = {}; buckets.forEach((b, i) => { idx[key(b.d)] = i; });
  (runs || []).forEach((r) => {
    const d = parseTs(r.started_at); if (!d) return;
    const i = idx[key(d)]; if (i == null) return;
    buckets[i].runs++; buckets[i].rows += (r.records_total || 0);
    if (r.status === 'failed' || r.status === 'error') buckets[i].failed++;
  });
  const max = Math.max(1, ...buckets.map((b) => b.rows));
  return (
    <div className="ig-chart">
      <div className="ig-chart-bars">
        {buckets.map((b, i) => {
          const h = b.rows > 0 ? Math.max(16, Math.round((b.rows / max) * 100)) : (b.runs > 0 ? 9 : 5);
          const cls = b.rows > 0 ? 'ok' : (b.failed > 0 ? 'fail' : 'empty');
          return <div key={i} className={`ig-bar ig-bar--${cls}`} style={{ height: `${h}%` }}
                      title={`${dateShort(b.d.toISOString())} · ${b.rows} rows · ${b.runs} run${b.runs === 1 ? '' : 's'}`} />;
        })}
      </div>
      <div className="ig-chart-axis"><span>{dateShort(buckets[0].d.toISOString())}</span><span>{dateShort(buckets[days - 1].d.toISOString())}</span></div>
    </div>
  );
}

// recent sync runs (real)
function ActivityList({ runs }) {
  if (!runs || !runs.length) return <div className="ig-act-empty">No sync runs yet — hit “Sync now” to pull data.</div>;
  return (
    <div className="ig-acts">
      {runs.slice(0, 8).map((r, i) => {
        const ok = r.status === 'ok' || r.status === 'success';
        return (
          <div className="ig-act" key={r.id || i}>
            <span className={`ig-act-dot ig-act-dot--${ok ? 'ok' : 'fail'}`} />
            <span className="ig-act-text"><b>{r.status || 'run'}</b> · {fmt(r.records_total || 0)} loaded{r.dry_run ? ' · dry run' : ''}</span>
            <span className="ig-act-time">{dateTime(r.started_at)}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── Products tab: which workspace products THIS integration feeds ──────────────
// (1) the ADDED list — products this integration feeds. Each added product can be ENABLED/DISABLED
// (a toggle: enabled feeds its investigations, disabled pauses it but keeps it in the list) and
// DELETED (removed from this integration — you'd add it again). (2) "Add product" opens a POPUP
// (like the Add-integration picker) where you pick from your already-created products or create a
// new one. Same product↔integration coverage map as the Products section's Coverage tab.
function ProductAccessTab({ slug, integrationName, toast }) {
  const [products, setProducts] = useState(null);   // null = loading
  const [modal, setModal] = useState(false);        // "Add product" popup open

  useEffect(() => {
    let live = true;
    listProducts().then((ps) => { if (live) setProducts(ps); })
      .catch((e) => { if (live) { setProducts([]); toast(e.message || 'Could not load products', 'err'); } });
    return () => { live = false; };
  }, [toast]);

  const statusOf = (p) => (p.integrations || {})[slug];   // 'enabled' | 'disabled' | undefined
  const isAdded = (p) => statusOf(p) === 'enabled' || statusOf(p) === 'disabled';
  const added = (products || []).filter(isAdded);

  // optimistic status change. status ∈ 'enabled' | 'disabled' | 'removed'
  async function setStatus(p, status) {
    const prevMap = p.integrations || {};
    const optimistic = { ...prevMap };
    if (status === 'removed') delete optimistic[slug]; else optimistic[slug] = status;
    setProducts((ps) => ps.map((x) => (x.id === p.id ? { ...x, integrations: optimistic } : x)));
    try {
      const fresh = await setProductIntegration(p.id, slug, status);
      setProducts((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...fresh } : x)));
      const msg = status === 'enabled' ? `Added “${p.name}” — ${integrationName} feeds it`
        : status === 'disabled' ? `Disabled “${p.name}” for ${integrationName}`
        : `Removed “${p.name}” from ${integrationName}`;
      toast(msg, 'ok');
    } catch (e) {
      setProducts((ps) => ps.map((x) => (x.id === p.id ? { ...x, integrations: prevMap } : x)));
      toast(e.message || 'Could not update', 'err');
    }
  }

  // create a new product (starts unlinked) and prepend it; returns the created product
  async function createNew(name) {
    const created = await createProduct({ name });
    setProducts((ps) => [created, ...(ps || [])]);
    return created;
  }

  return (
    <div className="ig-pa">
      <div className="ig-pa-head">
        <div>
          <h3 className="ig-serif ig-pa-title">Products</h3>
          <p className="ig-pa-sub">The products {integrationName} feeds. Enable a product and its investigations pull from {integrationName}; disable to pause it, or delete to remove it from this integration.</p>
        </div>
        <div className="ig-pa-headright">
          {products && <span className="ig-pa-count">{added.length} added</span>}
          <button className="ig-btn ig-btn--dark" onClick={() => setModal(true)}><I name="plus" size={13} /> Add product</button>
        </div>
      </div>

      {/* Added list — each product: enable/disable toggle + delete ─────────────── */}
      {!products ? (
        <div className="ig-pa-list">{[...Array(2)].map((_, i) => <div key={i} className="ig-skel" style={{ height: 56, marginBottom: 8, borderRadius: 12 }} />)}</div>
      ) : added.length === 0 ? (
        <div className="ig-tabph" style={{ minHeight: 200 }}>
          <div className="ig-tabph-ic"><I name="doc" size={22} /></div>
          <div className="ig-tabph-title">No products added</div>
          <p>Click “Add product” to choose from your products (or create one). {integrationName}’s data will feed the ones you add.</p>
        </div>
      ) : (
        <div className="ig-pa-list">
          {added.map((p) => {
            const on = statusOf(p) === 'enabled';
            return (
              <div key={p.id} className={`ig-pa-row ${on ? 'on' : 'off'}`}>
                <span className="ig-pa-swatch" style={{ background: p.color || '#1863dc' }}>{initials(p.name)}</span>
                <div className="ig-pa-info">
                  <div className="ig-pa-name">{p.name}</div>
                  <div className="ig-pa-meta">{on ? `${integrationName} feeds this product` : `Disabled — ${integrationName} paused`}</div>
                </div>
                <div className="ig-pa-actions">
                  <button className={`ig-toggle ${on ? 'on' : ''}`} onClick={() => setStatus(p, on ? 'disabled' : 'enabled')}
                          aria-pressed={on} title={on ? 'Disable (pause)' : 'Enable'}
                          aria-label={`${on ? 'Disable' : 'Enable'} ${integrationName} for ${p.name}`} />
                  <button className="ig-pa-del" onClick={() => setStatus(p, 'removed')} title="Remove from this integration"
                          aria-label={`Remove ${p.name} from ${integrationName}`}><I name="trash" size={14} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal && (
        <AddProductModal
          products={products || []} integrationName={integrationName}
          isAdded={isAdded} onAdd={(p) => setStatus(p, 'enabled')} onCreate={createNew}
          onClose={() => setModal(false)} toast={toast}
        />
      )}
    </div>
  );
}

// ── "Add product" popup — pick from your products or create a new one ──────────
function AddProductModal({ products, integrationName, isAdded, onAdd, onCreate, onClose, toast }) {
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const term = q.trim().toLowerCase();
  const rows = (products || []).filter((p) => !term || `${p.name} ${p.area || ''}`.toLowerCase().includes(term));

  async function create() {
    const name = draft.trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await onCreate(name);
      setDraft('');
      toast(`Created “${created.name}” — click Add to use it here`, 'ok');
    } catch (e) {
      toast(e.message || 'Could not create product', 'err');
    } finally { setBusy(false); }
  }

  return (
    <div className="ig-modal-overlay" onClick={onClose} role="presentation">
      <div className="ig-modal ig-modal--picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Add a product">
        <div className="ig-modal-head">
          <div>
            <div className="ig-modal-title">Add a product</div>
            <div className="ig-modal-sub">Choose which products {integrationName}’s data feeds, or create a new one.</div>
          </div>
          <button className="ig-modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="ig-picker-search">
          <div className="ig-pa-add" style={{ marginBottom: 10 }}>
            <input ref={inputRef} className="ig-pa-input" placeholder="Create a new product…" value={draft} disabled={busy}
                   onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
            <button className="ig-btn ig-btn--primary" onClick={create} disabled={busy || !draft.trim()}>{busy ? 'Adding…' : 'Create'}</button>
          </div>
          <div className="ig-search-wrap">
            <span className="ig-search-ico"><I name="search" size={16} /></span>
            <input className="ig-search-in" placeholder="Search your products…" value={q}
                   onChange={(e) => setQ(e.target.value)} aria-label="Search products" />
            {q && <button className="ig-search-clear" onClick={() => setQ('')} aria-label="Clear search">×</button>}
          </div>
        </div>
        <div className="ig-picker-body">
          {rows.length === 0 ? (
            <div className="ig-empty">{(products || []).length === 0 ? 'No products yet — create one above.' : `No products match “${q}”.`}</div>
          ) : rows.map((p) => {
            const addedAlready = isAdded(p);
            return (
              <button key={p.id} className="ig-picker-row" onClick={() => { if (!addedAlready) onAdd(p); }} disabled={addedAlready}>
                <span className="ig-pa-swatch" style={{ background: p.color || '#1863dc' }}>{initials(p.name)}</span>
                <div className="ig-picker-row-id">
                  <div className="ig-picker-row-name">{p.name}</div>
                  <div className="ig-picker-row-desc">{p.area || 'No area'}</div>
                </div>
                {addedAlready
                  ? <span className="ig-picker-tag"><I name="check" size={12} /> Added</span>
                  : <span className="ig-picker-cta">Add <I name="plus" size={13} /></span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── detail: tabbed connection workspace (Overview · Field mapping · …) ─────────
function Detail({ slug, onBack, toast, connectedCount }) {
  const [detail, setDetail] = useState(null);
  const [active, setActive] = useState(null);          // active stream name
  const [schema, setSchema] = useState(null);
  const [loadingFields, setLoadingFields] = useState(false);
  const [sel, setSel] = useState({});                  // stream -> {enabled, selected_fields}
  const [syncing, setSyncing] = useState(false);
  const [interval, setIntervalVal] = useState('off');
  const [saved, setSaved] = useState('');
  const saveTimer = useRef(null);
  const [tab, setTab] = useState('Overview');          // active detail tab
  const [runs, setRuns] = useState([]);                // real sync_runs (activity + chart)
  const [menuOpen, setMenuOpen] = useState(false);     // header "…" overflow
  const [paused, setPaused] = useState(false);
  // connection-lifecycle state
  const [showConnect, setShowConnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);   // purge / disconnect in flight
  const [confirm, setConfirm] = useState(null);          // {kind:'purge'|'disconnect'}

  const applyDetail = useCallback((d) => {
    setDetail(d);
    const s0 = {};
    (d.streams || []).forEach((st) => { s0[st.stream] = st.selection || { enabled: st.default_selected, selected_fields: null }; });
    setSel(s0);
    setActive((prev) => prev || ((d.streams || []).find((s) => s.total_records > 0) || d.streams?.[0])?.stream || null);
  }, []);

  const reload = useCallback(() => getIntegrationDetail(slug).then(applyDetail).catch(() => {}), [slug, applyDetail]);
  const loadRuns = useCallback(() => { getSyncStatus(slug).then((r) => setRuns(r.runs || [])).catch(() => {}); }, [slug]);

  useEffect(() => {
    let live = true;
    getIntegrationDetail(slug).then((d) => { if (live) applyDetail(d); });
    loadRuns();
    return () => { live = false; };
  }, [slug, applyDetail, loadRuns]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    setLoadingFields(true);
    getStreamFields(slug, active).then((s) => { if (live) { setSchema(s); setLoadingFields(false); } })
      .catch(() => { if (live) setLoadingFields(false); });
    return () => { live = false; };
  }, [slug, active]);

  const persist = useCallback((stream, next) => {
    clearTimeout(saveTimer.current);
    setSaved('saving');
    saveTimer.current = setTimeout(() => {
      saveStreamSelection(slug, stream, {
        enabled: next.enabled, selected_fields: next.selected_fields, sync_mode: next.sync_mode,
      }).then(() => { setSaved('saved'); setTimeout(() => setSaved(''), 1800); })
        .catch(() => setSaved(''));
    }, 400);
  }, [slug]);

  const setStream = useCallback((stream, patch) => {
    setSel((prev) => {
      const next = { ...prev[stream], ...patch };
      persist(stream, next);
      return { ...prev, [stream]: next };
    });
  }, [persist]);

  const onFieldChange = useCallback((paths) => {
    if (!active) return;
    setStream(active, { selected_fields: paths });
  }, [active, setStream]);

  const doSync = useCallback(async () => {
    setSyncing(true);
    try {
      const r = await syncIntegration(slug, { dry_run: false });
      const src = (r.per_stream || []).map((p) => p.source).find(Boolean);
      toast(`Synced ${fmt(r.records_total)} records across ${r.streams_synced} streams${src ? ` · ${src}` : ''}`, 'ok');
      await reload();
      loadRuns();
    } catch { toast('Sync failed — check the connection', 'err'); }
    setSyncing(false);
  }, [slug, toast, reload, loadRuns]);

  const doConnect = useCallback(async (credentials) => {
    setConnecting(true);
    try {
      await connectIntegration(slug, credentials);
      setShowConnect(false);
      toast('Connected ✓ — now test or sync', 'ok');
      await reload();
    } catch { toast('Connect failed', 'err'); }
    setConnecting(false);
  }, [slug, toast, reload]);

  const doTest = useCallback(async () => {
    setTesting(true);
    try {
      const r = await testConnection(slug);
      toast(r.live ? `Live ✓ — ${r.message || 'connection ok'}` : (r.message || 'Connection not live'), r.live ? 'ok' : 'err');
      await reload();
    } catch { toast('Test failed', 'err'); }
    setTesting(false);
  }, [slug, toast, reload]);

  const doDisconnect = useCallback(async () => {
    setBusyAction(true);
    try {
      await disconnectIntegration(slug);
      setConfirm(null);
      toast('Disconnected', 'ok');
      await reload();
    } catch { toast('Disconnect failed', 'err'); }
    setBusyAction(false);
  }, [slug, toast, reload]);

  const doPurge = useCallback(async () => {
    setBusyAction(true);
    try {
      const r = await purgeIntegrationData(slug);
      setConfirm(null);
      toast(r.ok ? `Purged ${fmt(r.total_deleted ?? 0)} records — connection kept` : (r.error || 'Purge failed'), r.ok ? 'ok' : 'err');
      await reload();
    } catch { toast('Purge failed', 'err'); }
    setBusyAction(false);
  }, [slug, toast, reload]);

  if (!detail) return (
    <>
      <button className="ig-back" onClick={onBack}><I name="arrow" size={13} /> All integrations</button>
      <div className="ig-skel" style={{ height: 132, marginBottom: 20, borderRadius: 16 }} />
      <div className="ig-dbody"><div className="ig-skel" style={{ height: 420 }} /><div className="ig-skel" style={{ height: 540 }} /></div>
    </>
  );

  const enabledCount = Object.values(sel).filter((s) => s?.enabled).length;
  const activeStream = detail.streams.find((s) => s.stream === active);
  const cinfo = detail.connection || {};
  const connected = !!cinfo.has_credentials || cinfo.status === 'connected';
  const totalRecords = detail.streams.reduce((a, s) => a + (s.total_records || 0), 0);
  // honest overview metrics — derived from REAL sync_runs, never fabricated
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const realRuns = runs.filter((r) => !r.dry_run);
  const eventsToday = realRuns.filter((r) => { const d = parseTs(r.started_at); return d && d >= today0; }).reduce((a, r) => a + (r.records_total || 0), 0);
  const uptime = realRuns.length ? (realRuns.filter((r) => r.status !== 'failed' && r.status !== 'error').length / realRuns.length) * 100 : null;
  const endpoint = (activeStream && activeStream.endpoint) || (detail.streams.find((s) => s.endpoint)?.endpoint) || '';
  let accountHost = detail.api_base_url || '';
  try { accountHost = new URL(detail.api_base_url).host; } catch { /* keep raw */ }
  const tabBlurb = {
    Events: 'Live and historical events ingested from this source.',
    Products: 'Which products in your workspace this integration feeds.',
    Webhooks: 'Inbound webhooks and delivery history for real-time sync.',
    Logs: 'Detailed sync and API request logs.',
    Permissions: 'OAuth scopes and access this connection holds.',
    Settings: 'Connection name, sync behaviour and advanced options.',
  };
  const docLink = (label) => (detail.docs_url
    ? <a key={label} className="ig-rail-item" href={detail.docs_url} target="_blank" rel="noreferrer"><I name="doc" size={14} /> {label}</a>
    : <button key={label} className="ig-rail-item" onClick={() => toast('No documentation link for this source', 'err')}><I name="doc" size={14} /> {label}</button>);

  return (
    <>
      <button className="ig-back" onClick={onBack}><span className="ig-back-arr"><I name="arrow" size={13} /></span> All integrations</button>

      {/* ── header banner ─────────────────────────────────────────────────── */}
      <header className="ig-dh">
        <div className="ig-dh-crumb">Integrations · {detail.category || titleCase(slug)}</div>
        {detail.api_base_url && <div className="ig-dh-url">{detail.api_base_url}</div>}
        <div className="ig-dh-bar">
          <div className="ig-dh-id">
            <Logo slug={detail.slug} name={detail.name} lg />
            <h2 className="ig-dh-name">{detail.name}</h2>
            <span className={`ig-health ig-health--${connected ? 'ok' : 'off'}`}>{connected ? 'Healthy' : 'Not connected'}</span>
          </div>
          <div className="ig-dh-actions">
            {!connected ? (
              <>
                <button className="ig-btn ig-btn--dark" onClick={() => setShowConnect(true)}><I name="plug" /> Connect</button>
                <button className="ig-btn" onClick={() => setShowConnect(true)}>Setup guide</button>
              </>
            ) : (
              <>
                <button className="ig-btn" onClick={doTest} disabled={testing || !cinfo.has_credentials}><I name="pulse" />{testing ? 'Testing…' : 'Test sync'}</button>
                <button className="ig-btn ig-btn--dark" onClick={doSync} disabled={syncing}>{syncing ? <span className="ig-spin" /> : <I name="play" />}{syncing ? 'Syncing…' : 'Sync now'}</button>
                <button className={`ig-btn ${paused ? 'ig-btn--on' : ''}`} onClick={() => { setPaused((p) => !p); toast(paused ? 'Auto-sync resumed' : 'Auto-sync paused', 'ok'); }}><I name="pause" />{paused ? 'Resume' : 'Pause'}</button>
                <div className="ig-menu-wrap">
                  <button className="ig-btn ig-btn--icon" onClick={() => setMenuOpen((o) => !o)} aria-label="More actions">⋯</button>
                  {menuOpen && (
                    <div className="ig-menu" onMouseLeave={() => setMenuOpen(false)}>
                      <button onClick={() => { setMenuOpen(false); setShowConnect(true); }}>Edit credentials</button>
                      <button onClick={() => { setMenuOpen(false); setTab('Field mapping'); }}>Edit field mapping</button>
                      <button className="ig-menu-danger" onClick={() => { setMenuOpen(false); setConfirm({ kind: 'purge' }); }}>Purge synced data</button>
                    </div>
                  )}
                </div>
                <button className="ig-btn ig-btn--dangerlink" onClick={() => setConfirm({ kind: 'disconnect' })} disabled={busyAction}>Disconnect</button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ── tab bar ───────────────────────────────────────────────────────── */}
      <nav className="ig-tabs2" role="tablist">
        {DETAIL_TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t}
                  className={`ig-tab2 ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>

      {/* ── OVERVIEW ──────────────────────────────────────────────────────── */}
      {tab === 'Overview' && (
        <div className="ig-ov">
          <div className="ig-ov-stats">
            <Stat k="Last sync" v={dateShort(cinfo.last_sync_at)} sub={cinfo.last_sync_at ? dateTime(cinfo.last_sync_at) : 'never synced'} />
            <Stat k="Events today" v={fmt(eventsToday)} sub="ingested" />
            <Stat k="Uptime 30d" v={uptime == null ? '—' : `${uptime.toFixed(2)}%`} sub="availability" />
            <Stat k="Latency p95" v="—" sub="response time" />
            <div className="ig-ov-stat ig-ov-stat--freq">
              <div className="ig-ov-k">Sync frequency</div>
              <div className="ig-ov-freqrow">
                <select className="ig-select" value={interval} onChange={(e) => setIntervalVal(e.target.value)}>
                  <option value="off">Manual</option>
                  <option value="15m">Every 15 min</option>
                  <option value="1h">Every hour</option>
                  <option value="6h">Every 6 hours</option>
                  <option value="24h">Daily</option>
                </select>
                <span className={`ig-live ${paused ? 'ig-live--off' : ''}`}><I name="bolt" size={11} />{paused ? 'Paused' : 'Live'}</span>
              </div>
            </div>
          </div>

          <div className="ig-ov-grid">
            <div className="ig-ov-main">
              <section className="ig-card2">
                <h3 className="ig-serif">About this connection</h3>
                <p className="ig-ov-desc">{detail.description || 'No description provided for this source.'}</p>
                <div className="ig-ov-facts">
                  <Fact2 k="Account" v={detail.api_base_url || '—'} mono />
                  <Fact2 k="DLT endpoint" v={endpoint || detail.dlt_source || '—'} mono />
                  <Fact2 k="Auth" v={authLabel(detail.auth_type)} meta={cinfo.has_credentials ? 'Installed' : 'Not installed'} />
                  <Fact2 k="Last test" v={cinfo.last_test_status ? (cinfo.last_test_status === 'live' ? 'Live' : 'Failed') : '—'} meta={cinfo.last_test_at ? dateShort(cinfo.last_test_at) : ''} />
                  <Fact2 k="Streams" v={`${enabledCount} of ${detail.streams.length} enabled`} meta={`${fmt(totalRecords)} records`} />
                  <Fact2 k="Plan" v={`${connectedCount ?? '—'} of ∞ integrations`} />
                </div>
              </section>

              <section className="ig-card2">
                <div className="ig-ov-cardhead">
                  <h3 className="ig-serif">Sync activity · 14d</h3>
                  <span className="ig-ov-note">Rows loaded from real sync runs</span>
                </div>
                <SyncChart runs={runs} />
              </section>

              <section className="ig-card2">
                <h3 className="ig-serif">Recent activity</h3>
                <ActivityList runs={runs} />
              </section>
            </div>

            <aside className="ig-ov-rail">
              <div className="ig-rail-group">
                <div className="ig-rail-title">Quick actions</div>
                <button className="ig-rail-item" onClick={doTest} disabled={!cinfo.has_credentials}><I name="pulse" size={14} /> Send test event</button>
                <button className="ig-rail-item" onClick={() => setTab('Field mapping')}><I name="link" size={14} /> Edit field mapping</button>
                <button className="ig-rail-item" onClick={doSync} disabled={syncing}><I name="bolt" size={14} /> Sync now</button>
                <button className="ig-rail-item" onClick={() => setTab('Logs')}><I name="pulse" size={14} /> Live event stream</button>
              </div>
              <div className="ig-rail-group">
                <div className="ig-rail-title">Product access</div>
                <div className="ig-rail-row"><span className="ig-rail-dot" /> <span className="ig-rail-row-name">{accountHost || detail.name}</span><span className="ig-rail-n">{fmt(totalRecords)}</span></div>
              </div>
              <div className="ig-rail-group">
                <div className="ig-rail-title">Documentation</div>
                {docLink('Setup guide')}
                <button className="ig-rail-item" onClick={() => setTab('Field mapping')}><I name="doc" size={14} /> Field reference</button>
                {docLink('Troubleshooting')}
                {docLink('API reference')}
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* ── FIELD MAPPING ─────────────────────────────────────────────────── */}
      {tab === 'Field mapping' && (
        <div className="ig-dbody">
          <aside className="ig-sidebar">
            <div className="ig-panel">
              <h3>Streams <span className="ig-panel-n">{detail.streams.length}</span></h3>
              <div className="ig-streams">
                {detail.streams.map((st) => {
                  const s = sel[st.stream] || {};
                  const selFields = s.selected_fields;
                  return (
                    <div key={st.stream} className={`ig-stream-row ${active === st.stream ? 'active' : ''}`}
                         onClick={() => setActive(st.stream)} role="button" tabIndex={0}
                         onKeyDown={onKey(() => setActive(st.stream))} aria-label={`Configure ${st.display_name || st.stream} stream`}>
                      <button className={`ig-toggle ${s.enabled ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); setStream(st.stream, { enabled: !s.enabled }); }} aria-label={`${s.enabled ? 'Disable' : 'Enable'} ${st.stream}`} aria-pressed={!!s.enabled} />
                      <div className="ig-stream-info">
                        <div className="ig-stream-name">{st.display_name || st.stream}</div>
                        <div className="ig-stream-sub">{st.total_records ? `${fmt(st.total_records)} records · ${st.curated_field_count} fields` : `${st.curated_field_count} fields · not synced`}</div>
                      </div>
                      {s.enabled && <span className="ig-stream-sel">{selFields == null ? 'all' : selFields.length}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>

          <section className="ig-fieldpanel">
            {loadingFields || !schema
              ? <div style={{ padding: 24 }}><div className="ig-skel" style={{ height: 40, marginBottom: 10 }} />{[...Array(8)].map((_, i) => <div key={i} className="ig-skel" style={{ height: 32, marginBottom: 6 }} />)}</div>
              : <FieldSelector schema={{ ...schema, display_name: activeStream?.display_name }}
                               value={sel[active]?.selected_fields} onChange={onFieldChange} />}
            <div className="ig-syncbar">
              <div className="ig-syncbar-info">
                <b>{activeStream?.display_name || active}</b> · {sel[active]?.enabled ? 'enabled' : 'disabled'} ·{' '}
                {sel[active]?.selected_fields == null ? 'all fields' : `${sel[active].selected_fields.length} fields`}
                {saved && <span className={`ig-saved ${saved === 'saved' ? 'show' : ''}`} style={{ marginLeft: 10 }}>{saved === 'saving' ? 'Saving…' : '✓ Saved'}</span>}
              </div>
              <button className="ig-btn ig-btn--primary" onClick={doSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
            </div>
          </section>
        </div>
      )}

      {/* ── PRODUCTS — which workspace products this integration feeds ─────── */}
      {tab === 'Products' && (
        <ProductAccessTab slug={slug} integrationName={detail.name} toast={toast} />
      )}

      {/* ── other tabs: scaffolded placeholders ───────────────────────────── */}
      {tab !== 'Overview' && tab !== 'Field mapping' && tab !== 'Products' && (
        <div className="ig-tabph">
          <div className="ig-tabph-ic"><I name="doc" size={22} /></div>
          <div className="ig-tabph-title">{tab}</div>
          <p>{tabBlurb[tab]}</p>
          <span className="ig-tabph-soon">Coming soon</span>
        </div>
      )}

      {showConnect && (
        <ConnectModal
          name={detail.name} slug={slug} authType={detail.auth_type}
          authFields={detail.auth_fields} docsUrl={detail.docs_url}
          busy={connecting} onSubmit={doConnect} onClose={() => setShowConnect(false)}
        />
      )}
      {confirm?.kind === 'disconnect' && (
        <ConfirmDialog
          title={`Disconnect ${detail.name}?`}
          body="This removes the connection and its stream selections. Synced data is not deleted — use Purge for that."
          confirmLabel="Disconnect" busy={busyAction}
          onConfirm={doDisconnect} onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'purge' && (
        <ConfirmDialog
          title={`Purge ${detail.name} data?`}
          body="Deletes all of this integration’s synced records and knowledge-graph data. The connection (and credentials) stays — you can re-sync to pull fresh data."
          confirmLabel="Purge data" danger busy={busyAction}
          onConfirm={doPurge} onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}

// ── root ────────────────────────────────────────────────────────────────────
export default function IntegrationConnect() {
  const [catalog, setCatalog] = useState(null);
  const [openSlug, setOpenSlug] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [toastKind, setToastKind] = useState('ok');
  const toast = useCallback((m, kind = 'ok') => { setToastMsg(m); setToastKind(kind); setTimeout(() => setToastMsg(''), 2600); }, []);

  // SYNC ALL — one click syncs every connected integration (sequentially, with live progress) so the user
  // doesn't have to open each one. Mirrors the per-integration doSync (real, dry_run:false), then refreshes.
  const [syncingAll, setSyncingAll] = useState(false);
  const onSyncAll = useCallback(async () => {
    const connected = (catalog?.integrations || []).filter((i) => i.has_credentials || i.status === 'connected');
    if (!connected.length) { toast('No connected integrations to sync.', 'warn'); return; }
    setSyncingAll(true);
    let ok = 0, fail = 0, records = 0;
    for (let n = 0; n < connected.length; n++) {
      const it = connected[n];
      toast(`Syncing ${it.name}… (${n + 1}/${connected.length})`, 'ok');
      try { const r = await syncIntegration(it.slug, { dry_run: false }); ok += 1; records += (r.records_total || 0); }
      catch { fail += 1; }
    }
    try { setCatalog(await getCatalog()); } catch { /* keep the current data on a refresh hiccup */ }
    setSyncingAll(false);
    toast(`Synced ${ok}/${connected.length} · ${fmt(records)} records${fail ? ` · ${fail} failed` : ''}`, fail ? 'warn' : 'ok');
  }, [catalog, toast]);

  useEffect(() => { getCatalog().then(setCatalog).catch(() => setCatalog({ integrations: [] })); }, []);

  const stats = catalog ? {
    // REAL connected = the integration has credentials (status 'connected'), not just seed data
    connected: catalog.integrations.filter((i) => i.has_credentials || i.status === 'connected').length,
    records: catalog.integrations.reduce((a, i) => a + (i.raw_count || 0), 0),
    streams: catalog.integrations.reduce((a, i) => a + (i.stream_count || 0), 0),
    total: catalog.integrations.length,
  } : { connected: 0, records: 0, streams: 0, total: 0 };

  return (
    <div className="ig-root">
      {!catalog ? (
        <>
          <div className="ig-skel" style={{ height: 96, marginBottom: 22, borderRadius: 16 }} />
          <div className="ig-grid">{[...Array(9)].map((_, i) => <div key={i} className="ig-skel" style={{ height: 158, borderRadius: 16 }} />)}</div>
        </>
      ) : openSlug ? (
        <Detail slug={openSlug} onBack={() => { setOpenSlug(null); getCatalog().then(setCatalog); }} toast={toast} connectedCount={stats.connected} />
      ) : (
        <Catalog items={catalog.integrations} onOpen={setOpenSlug} onAdd={() => setPickerOpen(true)} stats={stats}
                 onSyncAll={onSyncAll} syncingAll={syncingAll} />
      )}
      {pickerOpen && (
        <AddPicker
          items={catalog.integrations}
          onPick={(slug) => { setPickerOpen(false); setOpenSlug(slug); }}
          onClose={() => setPickerOpen(false)}
        />
      )}
      <Toast msg={toastMsg} kind={toastKind} />
    </div>
  );
}
