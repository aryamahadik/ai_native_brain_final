'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import './integrations.css';
import FieldSelector from './FieldSelector';
import ConnectModal from './ConnectModal';
import { EventsTab, LogsTab, WebhooksTab, PermissionsTab, SettingsTab, IgActions } from './DetailTabs';
import {
  getCatalog, getIntegrationDetail, getStreamFields,
  saveStreamSelection, syncIntegration, getSyncStatus,
  connectIntegration, testConnection, disconnectIntegration, purgeIntegrationData,
  getTemplateCatalog, loadTemplate, getTemplateStatus,
} from '@/lib/integrationsApi';
import { listProducts, createProduct, setProductIntegration } from '@/lib/productsApi';
import { ProductBanner, isProductBannerId } from '@/lib/productBanners';
import { resolveSlug } from '@/lib/integrationLogos';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import {
  Button, IconButton, Chip, Select, BrandLogo, StatusPill, Modal,
  Search, Input, Spinner, Skeleton, EmptyState, Icon, useMenu, useToast,
} from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';

const fmt = (n) => (n == null ? '' : n.toLocaleString());
const initials = (name) => (name || '?').slice(0, 2).toUpperCase();

/* ProductMark — a product's identity tile in the Products tab. It used to be a flat colour swatch with
   two letters ("WH" for Whoop), which reads as a placeholder rather than the product. Now, in order:
     1. the product's OWN banner art, if the owner picked one (original in-house art, deterministic);
     2. a bundled brand logo when the product name matches one of the 18 known marks;
     3. the coloured initials — unchanged last resort, so a product with neither still renders.
   Note we do NOT ship third-party trademarks that aren't already bundled: a product named after an
   external brand with no mark in lib/integrationLogos falls through to (1) or (3). */
function ProductMark({ product, size = 30 }) {
  const banner = (product && product.banner) || '';
  const box = { width: size, height: size, borderRadius: 'var(--r-lg)', overflow: 'hidden', flex: 'none' };
  if (banner && isProductBannerId(banner)) {
    return <span className="ig-pa__sw" style={{ ...box, background: 'transparent', padding: 0 }} aria-hidden="true">
      <ProductBanner id={banner} width={size} height={size} />
    </span>;
  }
  if (resolveSlug(product && product.name)) {
    return <span className="ig-pa__sw" style={{ ...box, background: 'var(--fill)' }} aria-hidden="true">
      <BrandLogo name={product.name} size={Math.round(size * 0.62)} />
    </span>;
  }
  return <span className="ig-pa__sw" style={{ background: product && product.color }}>{initials(product && product.name)}</span>;
}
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

// Tool/source brand mark — atmos BrandLogo (real colored favicon; letter fallback).
function Logo({ slug, name, lg }) {
  return <BrandLogo name={slug || name} size={lg ? 42 : 38} />;
}

// open something on Enter/Space (keyboard parity with onClick)
function onKey(fn) {
  return (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
}

// confirm dialog for destructive actions (purge / disconnect) — atmos Modal (sharp)
function ConfirmDialog({ title, body, confirmLabel, danger, busy, onConfirm, onCancel }) {
  return (
    <Modal open onClose={onCancel} eyebrow="CONFIRM" title={title}
      footer={<>
        <Button variant="ghost" pill onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'accent'} pill onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </Button>
      </>}
    >
      <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6 }}>{body}</p>
    </Modal>
  );
}

// ── Sample-dataset import: load a fully-built demo KG into THIS workspace (no AI-Brain re-run) ──
function TemplateDialog({ onClose, onDone, toast }) {
  const [info, setInfo] = useState(null);   // {templates, workspace_has_data, job}
  const [job, setJob] = useState(null);     // {state, done, total, stage, error}
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const poll = useRef(null);

  const tpl = info?.templates?.[0] || null;
  const running = job?.state === 'running' || busy;
  const pct = job?.total ? Math.min(100, Math.round(100 * (job.done || 0) / job.total)) : 0;

  useEffect(() => {
    let live = true;
    getTemplateCatalog().then((d) => { if (live) { setInfo(d); if (d.job) { setJob(d.job); if (d.job.state === 'running') startPoll(); } } })
      .catch((e) => live && setErr(e.message || 'Could not load templates'));
    return () => { live = false; if (poll.current) clearInterval(poll.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startPoll() {
    if (poll.current) clearInterval(poll.current);
    poll.current = setInterval(async () => {
      try {
        const s = await getTemplateStatus();
        setJob(s.job);
        if (!s.job || s.job.state === 'done' || s.job.state === 'error') {
          clearInterval(poll.current); poll.current = null; setBusy(false);
          if (s.job?.state === 'done') { toast(`Sample dataset loaded · ${fmt(s.job.result?.nodes || s.job.total || 0)} nodes`, 'ok'); onDone?.(); }
          if (s.job?.state === 'error') { setErr(s.job.error || 'Import failed'); }
        }
      } catch { /* keep polling through a transient hiccup */ }
    }, 1200);
  }

  // ONE PATH. The import always REPLACES the sample tables server-side, so there is no
  // "already has data" branch for the user to resolve and no force flag to re-try with — the
  // previous two-step (fail with 409, then press again to force) only ever led to the same place.
  async function doImport() {
    setErr(null); setBusy(true);
    try {
      const r = await loadTemplate(tpl?.name || 'whoop_demo', true);
      if (r.started || r.already_running) { setJob({ state: 'running', done: 0, total: r.total || tpl?.total_rows || 0, stage: 'starting' }); startPoll(); }
      else { setBusy(false); }
    } catch (e) {
      setBusy(false);
      setErr(e.message || 'Import failed'); toast(e.message || 'Import failed', 'err');
    }
  }

  const done = job?.state === 'done';
  const hasData = info?.workspace_has_data;

  return (
    <Modal open onClose={running ? undefined : onClose} eyebrow="SAMPLE DATA" title="Add a template dataset"
      footer={done ? (
        <Button variant="accent" pill onClick={onClose}>Done</Button>
      ) : (
        <>
          <Button variant="ghost" pill onClick={onClose} disabled={running}>Cancel</Button>
          <Button variant="accent" pill disabled={running || !tpl}
            icon={running ? <Spinner size={14} /> : "db"}
            onClick={() => doImport()}>
            {running ? 'Importing…' : (hasData || err ? 'Import anyway' : 'Import dataset')}
          </Button>
        </>
      )}
    >
      {!info ? <Skeleton height={120} /> : !tpl ? (
        <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>No template datasets are available on this server.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div className="strong" style={{ fontSize: 'var(--t-md)', marginBottom: 4 }}>{tpl.label}</div>
            <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6, margin: 0 }}>{tpl.description}</p>
          </div>
          <div className="row gap1" style={{ flexWrap: 'wrap' }}>
            {(tpl.tables || []).map((t) => (
              <Chip key={t.name} mono>{t.name.replace(/_/g, ' ')} · {fmt(t.count)}</Chip>
            ))}
          </div>
          <p className="faint" style={{ fontSize: 'var(--t-xs)', margin: 0 }}>
            Imports a fully-built knowledge graph ({fmt(tpl.total_rows)} rows) so you can try AI investigation
            immediately — the write-path pipeline is already run, nothing to compute.
          </p>
          {/* The old copy promised an APPEND, which could never work: the bundle carries its own
              keys and integration_raw.raw_id is uniquely indexed, so importing on top of existing
              rows failed with a duplicate-key error. It now REPLACES the pipeline, so the warning
              says what actually happens — and is honest that it is destructive. */}
          {hasData && !running && !done && (
            <div className="ig-tpl-warn">⚠️ This workspace already has knowledge-graph data.
              Importing <strong>replaces</strong> it with the sample. Your chat, initiatives,
              pages, calendar and connections are not touched. Takes a couple of minutes.</div>
          )}
          {(running || done) && (
            <div>
              <div className="ig-tpl-bar"><div className="ig-tpl-fill" style={{ width: `${done ? 100 : pct}%` }} /></div>
              <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 6 }}>
                {done ? `Loaded ${fmt(job?.result?.nodes || 0)} nodes · ${fmt(job?.result?.edges || 0)} edges`
                      : `${pct}% · ${(job?.stage || 'starting').replace(/_/g, ' ')}`}
              </div>
            </div>
          )}
          {err && !running && <div className="ig-tpl-err">{err}</div>}
        </div>
      )}
    </Modal>
  );
}

// curated category order (premium connector pages group, not just list); unknowns fall to the end alpha.
const CAT_ORDER = ['Analytics', 'Dev', 'Issue Tracking', 'Observability', 'Payments',
  'Support', 'Communication', 'Docs & Knowledge', 'Design'];
const catRank = (c) => { const i = CAT_ORDER.indexOf(c || ''); return i === -1 ? 99 : i; };
const isConnected = (it) => it.has_credentials || it.status === 'connected';

// ── one premium connector card (app3 `.ig-card`) ──────────────────────────────
function Card({ it, onOpen }) {
  const conn = isConnected(it);
  return (
    <div className="card card--pad ig-card" onClick={() => onOpen(it.slug)}
         role="button" tabIndex={0} onKeyDown={onKey(() => onOpen(it.slug))}
         aria-label={`${conn ? 'Manage' : 'Connect'} ${it.name}`}>
      <div className="row between" style={{ marginBottom: 10 }}>
        <div className="row gap3">
          <Logo slug={it.slug} name={it.name} />
          <div className="col gap1">
            <span className="strong">{it.name}</span>
            <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{(it.category || it.dlt_source || '').toUpperCase()}</span>
          </div>
        </div>
        {conn
          ? <span className="ig-tick" title="Connected"><Icon name="check" size={13} /></span>
          : <span className="ig-plus" title="Not connected"><Icon name="minus" size={13} /></span>}
      </div>
      <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.5, marginBottom: 12, minHeight: 38 }}>
        {it.description || `${it.stream_count} streams available.`}
      </p>
      <div className="row between" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 10 }}>
        <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{it.stream_count} streams · {fmt(it.raw_count)} rows</span>
        <span className={`ig-cta${conn ? ' ig-cta--manage' : ''}`}>
          {conn ? 'Manage' : 'Connect'} <Icon name="arrowR" size={11} />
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

// catalog scope: the subnav-selected category ('all' | 'connected' | a category name)
function scopeItems(items, cat) {
  if (cat === 'all' || !cat) return items;
  if (cat === 'connected') return items.filter(isConnected);
  return items.filter((it) => (it.category || 'Other').toLowerCase() === cat);
}

// ── landing: ALL integrations (connecting is the primary flow), grouped by
//    category, scoped by the subnav's category filter — with an "Add" button ──
function Catalog({ items, cat, onOpen, onAdd, onAddDataset, stats, onSyncAll, syncingAll, onRunBrain, cats = [], onCat, q, onQ }) {
  const connected = items.filter(isConnected);
  const needle = (q || '').trim().toLowerCase();
  const visible = scopeItems(items, cat).filter((it) => !needle
    || `${it.name || ''} ${it.slug || ''} ${it.category || ''}`.toLowerCase().includes(needle));
  const groups = groupByCategory(visible,
    (a, b) => (isConnected(b) - isConnected(a)) || a.name.localeCompare(b.name));

  return (
    <div className="view__pad view__pad--wide fade-in grow">
      <TopBarSearch value={q || ''} onChange={onQ} placeholder="Search integrations…" ariaLabel="Search integrations" />
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">SETUP</div>
          <h1>Integrations</h1>
          <div className="phead__sub">
            <span className="status"><span className="dot dot--success" /><b className="strong">{stats.connected}</b>/{stats.total} connected</span>
            <span>·</span>
            <span><b className="strong">{fmt(stats.records)}</b> records</span>
            <span>·</span>
            <span><b className="strong">{stats.streams}</b> streams</span>
          </div>
        </div>
        <div className="row gap2">
          {connected.length > 0 && (
            <Button onClick={onSyncAll} disabled={syncingAll}
                    icon={syncingAll ? <Spinner size={14} /> : 'bolt'}
                    title="Sync every connected integration">
              {syncingAll ? 'Syncing…' : 'Sync all'}
            </Button>
          )}
          {onRunBrain && (
            <Button icon="bolt" onClick={onRunBrain} title="Run the write-path pipeline">Run AI Brain</Button>
          )}
          {onAddDataset && (
            <Button icon="db" onClick={onAddDataset}
                    title="Load a fully-built sample knowledge graph — try AI investigation instantly">
              Add dataset
            </Button>
          )}
          <SectionFilter
            ariaLabel="Filter integrations"
            rows={[{ key: 'cat', label: 'Category', value: cat, onChange: onCat,
              options: cats.map((c) => ({ value: c.value, label: c.label, count: c.count })) }]}
            onReset={() => onCat && onCat('all')}
          />
          {/* the accent-filled pill shouted next to Sync all / Run AI Brain — standard register now */}
          <Button icon="plus" onClick={onAdd}>Add integration</Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon="plug" title="No integrations here">
          <p className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 12 }}>Nothing matches this filter yet.</p>
          <Button icon="plus" onClick={onAdd}>Add an integration</Button>
        </EmptyState>
      ) : (
        groups.map(([category, rows]) => (
          <section className="block" key={category}>
            <div className="block__head row between" style={{ marginBottom: 14 }}>
              <div className="eyebrow">{category}</div>
              <Chip mono>{rows.length}</Chip>
            </div>
            <div className="ig-grid">
              {rows.map((it) => <Card key={it.slug} it={it} onOpen={onOpen} />)}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

// ── add picker: searchable gallery of every integration (grouped) — atmos Modal ─
function AddPicker({ items, onPick, onClose }) {
  const [query, setQuery] = useState('');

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
    <Modal open onClose={onClose} eyebrow="CATALOG" title="Add an integration" width={560}
      className="modal--add-integration">
      <div className="ig-add-picker">
        <p className="faint ig-add-picker__intro">Pick a tool to connect and sync into the company brain.</p>
        <Search value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${items.length} integrations…`} autoFocus className="ig-add-picker__search" />
        <div className="ig-add-picker__results">
          {groups.length === 0 ? (
            <p className="faint" style={{ padding: '14px 2px' }}>No integrations match "{query}".</p>
          ) : groups.map(([cat, rows]) => (
            <section key={cat} className="ig-add-picker__group">
              <div className="eyebrow ig-add-picker__group-label">{cat}</div>
              {rows.map((it) => {
                const conn = isConnected(it);
                return (
                  <div key={it.slug} className="ig-prow" role="button" tabIndex={0}
                       onClick={() => onPick(it.slug)} onKeyDown={onKey(() => onPick(it.slug))}>
                    <Logo slug={it.slug} name={it.name} />
                    <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{it.name}</span>
                      <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{it.description || `${it.stream_count} streams`}</span>
                    </div>
                    {conn
                      ? <span className="status" style={{ fontSize: 'var(--t-xs)' }}><Icon name="check" size={12} /> Connected</span>
                      : <span className="ig-cta">Connect <Icon name="arrowR" size={12} /></span>}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// ── detail helpers: dates, tabs, overview cells, sync chart, activity ─────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parseTs = (ts) => { if (!ts) return null; const d = new Date(ts); return isNaN(d) ? null : d; };
const dateShort = (ts) => { const d = parseTs(ts); return d ? `${MON[d.getMonth()]} ${d.getDate()}` : ''; };
const dateTime = (ts) => { const d = parseTs(ts); if (!d) return ''; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; return `${MON[d.getMonth()]} ${d.getDate()}, ${h}:${String(d.getMinutes()).padStart(2, '0')} ${ap}`; };

const AUTH_LABEL = { oauth2: 'OAuth 2.0', oauth: 'OAuth 2.0', pat: 'Personal access token', api_key: 'API key',
  api_secret_key: 'API secret key', api_app_key: 'App + API key', basic_token: 'Basic auth', bearer: 'Bearer token' };
const authLabel = (t) => AUTH_LABEL[t] || titleCase(t);

const DETAIL_TABS = ['Overview', 'Events', 'Field mapping', 'Products', 'Webhooks', 'Logs', 'Permissions', 'Settings'];

// one row in the "About this connection" definition grid (`.tk-prop`)
function Fact2({ k, v, meta, mono }) {
  return (
    <div className="tk-prop">
      <span className="tk-prop__k">{k}</span>
      <span className="tk-prop__v">
        <span className={mono ? 'mono' : undefined}>{v}</span>
        {meta && <span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{meta}</span>}
      </span>
    </div>
  );
}

// 14-day sync-activity bars, bucketed from REAL sync_runs (rows loaded per day) — `.ig-chart`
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
      <div className="ig-chart__bars">
        {buckets.map((b, i) => {
          const h = b.rows > 0 ? Math.max(16, Math.round((b.rows / max) * 100)) : (b.runs > 0 ? 9 : 5);
          const cls = b.rows > 0 ? '' : (b.failed > 0 ? 'ig-bar--fail' : 'ig-bar--none');
          return <div key={i} className={`ig-bar ${cls}`} style={{ height: h + '%' }}
                      title={`${dateShort(b.d.toISOString())} · ${b.rows} rows · ${b.runs} run${b.runs === 1 ? '' : 's'}`} />;
        })}
      </div>
      <div className="row between mono faint" style={{ fontSize: 'var(--t-micro)', marginTop: 6 }}>
        <span>{dateShort(buckets[0].d.toISOString())}</span><span>{dateShort(buckets[days - 1].d.toISOString())}</span>
      </div>
    </div>
  );
}

// recent sync runs (real) — flat hairline rows
function ActivityList({ runs }) {
  if (!runs || !runs.length) return <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>No sync runs yet — hit "Sync now" to pull data.</p>;
  return (
    <div>
      {runs.slice(0, 8).map((r, i) => {
        const ok = r.status === 'ok' || r.status === 'success';
        return (
          <div className="row between" key={r.id || i} style={{ padding: '8px 0', borderBottom: '1px solid var(--hairline)' }}>
            <span className="row gap2" style={{ fontSize: 'var(--t-sm)' }}>
              <span className={`dot ${ok ? 'dot--success' : 'dot--danger'}`} />
              <b className="strong">{r.status || 'run'}</b> · {fmt(r.records_total || 0)} loaded{r.dry_run ? ' · dry run' : ''}
            </span>
            <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{dateTime(r.started_at)}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── Products tab: which workspace products THIS integration feeds ──────────────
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
      const msg = status === 'enabled' ? `Added "${p.name}" — ${integrationName} feeds it`
        : status === 'disabled' ? `Disabled "${p.name}" for ${integrationName}`
        : `Removed "${p.name}" from ${integrationName}`;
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
    <div className="ig-panel">
      <div className="block__head row between" style={{ marginBottom: 12 }}>
        <div className="eyebrow">PRODUCTS FED</div>
        <div className="row gap2">
          {products && <Chip mono>{added.length} added</Chip>}
          <Button variant="accent" size="sm" icon="plus" onClick={() => setModal(true)}>Add product</Button>
        </div>
      </div>
      {/* Added list — each product: enable/disable toggle + delete ─────────────── */}
      {!products ? (
        <div className="col gap2">{[...Array(2)].map((_, i) => <Skeleton key={i} height={56} />)}</div>
      ) : added.length === 0 ? (
        <EmptyState icon="layers" title="No products added">
          <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Click "Add product" to choose from your products (or create one). {integrationName}'s data will feed the ones you add.</p>
        </EmptyState>
      ) : (
        <div className="ig-pa-list">
          {added.map((p) => {
            const on = statusOf(p) === 'enabled';
            return (
              <div key={p.id} className={`ig-pa${on ? '' : ' ig-pa--off'}`}>
                <ProductMark product={p} />
                <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{p.name}</span>
                  <span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{on ? `${integrationName} feeds this product` : `Disabled — ${integrationName} paused`}</span>
                </div>
                <button className={`ig-toggle${on ? ' ig-toggle--on' : ''}`} onClick={() => setStatus(p, on ? 'disabled' : 'enabled')}
                        aria-pressed={on} title={on ? 'Disable (pause)' : 'Enable'}
                        aria-label={`${on ? 'Disable' : 'Enable'} ${integrationName} for ${p.name}`} />
                <IconButton variant="ghost" size="sm" icon="trash" onClick={() => setStatus(p, 'removed')} title="Remove from this integration"
                        aria-label={`Remove ${p.name} from ${integrationName}`} />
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

  const term = q.trim().toLowerCase();
  const rows = (products || []).filter((p) => !term || `${p.name} ${p.area || ''}`.toLowerCase().includes(term));

  async function create() {
    const name = draft.trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await onCreate(name);
      setDraft('');
      toast(`Created "${created.name}" — click Add to use it here`, 'ok');
    } catch (e) {
      toast(e.message || 'Could not create product', 'err');
    } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} eyebrow="PRODUCTS" title="Add a product" width={560}>
      <p className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 12 }}>Choose which products {integrationName}'s data feeds, or create a new one.</p>
      <div className="row gap2" style={{ marginBottom: 10 }}>
        <Input placeholder="Create a new product…" value={draft} disabled={busy} autoFocus
               onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} className="grow" />
        <Button variant="accent" onClick={create} disabled={busy || !draft.trim()}>{busy ? 'Adding…' : 'Create'}</Button>
      </div>
      <Search value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your products…" style={{ marginBottom: 12 }} />
      {rows.length === 0 ? (
        <p className="faint" style={{ padding: '10px 2px' }}>{(products || []).length === 0 ? 'No products yet — create one above.' : `No products match "${q}".`}</p>
      ) : rows.map((p) => {
        const addedAlready = isAdded(p);
        return (
          <div key={p.id} className="ig-prow" style={addedAlready ? { opacity: 0.5 } : undefined} role="button" tabIndex={addedAlready ? -1 : 0}
               onClick={() => { if (!addedAlready) onAdd(p); }} onKeyDown={onKey(() => { if (!addedAlready) onAdd(p); })}>
            <ProductMark product={p} />
            <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
              <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{p.name}</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{p.area || 'No area'}</span>
            </div>
            {addedAlready
              ? <span className="status" style={{ fontSize: 'var(--t-xs)' }}><Icon name="check" size={12} /> Added</span>
              : <span className="ig-cta">Add <Icon name="plus" size={12} /></span>}
          </div>
        );
      })}
    </Modal>
  );
}

// header overflow "…" menu — atmos Menu popover
/* Disconnect moved IN here. It was a standalone red "Disconnect" button sitting in the action
   row next to Sync/Test/Pause — the most destructive control on the page given the same weight
   and the same reach as the one you press every day. It belongs with the other rare, careful
   actions, at the bottom of the menu, marked danger. */
function OverflowMenu({ onEditCreds, onEditFields, onPurge, onDisconnect }) {
  const openMenu = useMenu();
  const open = (e) => openMenu(e.currentTarget, [
    { label: 'Edit credentials', icon: 'edit', onClick: onEditCreds },
    { label: 'Edit field mapping', icon: 'link', onClick: onEditFields },
    { sep: true },
    { label: 'Purge synced data', icon: 'trash', danger: true, onClick: onPurge },
    ...(onDisconnect ? [{ label: 'Disconnect', icon: 'plug', danger: true, onClick: onDisconnect }] : []),
  ]);
  return <IconButton size="sm" icon="dots" onClick={open} aria-label="More actions" title="More actions" />;
}

// ── detail: tabbed connection workspace (Overview · Field mapping · …) ─────────
function Detail({ slug, onBack, toast, connectedCount, initialTab, onTabChange }) {
  const [detail, setDetail] = useState(null);
  const [active, setActive] = useState(null);          // active stream name
  const [schema, setSchema] = useState(null);
  const [loadingFields, setLoadingFields] = useState(false);
  const [sel, setSel] = useState({});                  // stream -> {enabled, selected_fields}
  const [syncing, setSyncing] = useState(false);
  const [interval, setIntervalVal] = useState('off');
  const [saved, setSaved] = useState('');
  const saveTimer = useRef(null);
  const [tab, setTab] = useState(initialTab || 'Overview');          // active detail tab (initialTab = URL sub-slug)
  const [runs, setRuns] = useState([]);                // real sync_runs (activity + chart)
  const [paused, setPaused] = useState(false);
  // connection-lifecycle state
  const [showConnect, setShowConnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);   // purge / disconnect in flight
  const [confirm, setConfirm] = useState(null);          // {kind:'purge'|'disconnect'}

  useEffect(() => {
    setShellNav({
      section: 'integrations',
      trail: [{ label: detail?.name || titleCase(slug) }, { label: tab }],
      onRoot: onBack,
      back: { label: 'All integrations', onClick: onBack },
    });
    return () => clearShellNav('integrations');
  }, [detail?.name, slug, tab, onBack]);

  // Report the active detail sub-tab UP so the shell keeps /integrations/:slug/:tab in the URL.
  useEffect(() => { onTabChange?.(tab); }, [tab, onTabChange]);

  const applyDetail = useCallback((d) => {
    setDetail(d);
    const s0 = {};
    (d.streams || []).forEach((st) => { s0[st.stream] = st.selection || { enabled: st.default_selected, selected_fields: null }; });
    setSel(s0);
    // reflect the PERSISTED sync schedule/pause (Settings tab writes these; Overview now shows the truth)
    setIntervalVal(d.connection?.auto_sync_interval || 'off');
    setPaused(!!d.connection?.paused);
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
    <div className="ig-work">
      <div className="view__pad view__pad--wide grow">
        <Skeleton height={132} style={{ marginBottom: 16 }} />
        <div className="detail-grid"><Skeleton height={420} /><Skeleton height={540} /></div>
      </div>
    </div>
  );

  const enabledCount = Object.values(sel).filter((s) => s?.enabled).length;
  const activeStream = detail.streams.find((s) => s.stream === active);
  const cinfo = detail.connection || {};
  const connected = !!cinfo.has_credentials || cinfo.status === 'connected';
  const togglePause = () => { setPaused((p) => !p); toast(paused ? 'Auto-sync resumed' : 'Auto-sync paused', 'ok'); };
  // shared Sync/Test/Pause action props — the Overview header AND every ETL tab's toolbar use these
  const etlActions = connected
    ? { syncing, onSync: doSync, testing, onTest: doTest, hasCreds: !!cinfo.has_credentials, paused, onTogglePause: togglePause }
    : null;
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
    ? <a key={label} className="ig-rail" href={detail.docs_url} target="_blank" rel="noreferrer"><Icon name="file" size={14} /><span>{label}</span><Icon name="arrowR" size={12} /></a>
    : <button key={label} className="ig-rail" onClick={() => toast('No documentation link for this source', 'err')}><Icon name="file" size={14} /><span>{label}</span><Icon name="arrowR" size={12} /></button>);

  return (
    <div className="ig-work">
      <div className={`detail fade-in grow${tab === 'Field mapping' ? ' ig-detail--fm' : ''}`}>
      {/* ── NAV BOX ──────────────────────────────────────────────────────────
          The connection tabs as a compact rounded box in the top-left — matching the
          Initiatives phase-nav box. ALWAYS visible so navigation works on every tab; the
          identity + actions + vitals header below shows ONLY on Overview. */}
      <div className="ig-navrow">
        <nav className="ig-navbox" aria-label="Connection sections">
          {DETAIL_TABS.map((t) => (
            <button key={t} type="button"
              className={`ig-navtab${tab === t ? ' is-on' : ''}`}
              aria-current={tab === t ? 'page' : undefined}
              onClick={() => setTab(t)}>{t}</button>
          ))}
        </nav>
      </div>

      {/* ── HEADER CARD (Overview only) ──────────────────────────────────────
          WHO this is on the left, WHAT YOU CAN DO on the right, then the vitals strip. */}
      {tab === 'Overview' && (
      <div className="dhead">
        <div className="dhead__top">
          <div className="dhead__title">
            <div className="eyebrow">{(detail.category || titleCase(slug)).toUpperCase()}</div>
            <div className="row gap3" style={{ alignItems: 'center' }}>
              <Logo slug={detail.slug} name={detail.name} lg />
              <span className="dhead__name">{detail.name}</span>
              {/* no leading status dot — the pill's own tone carries the state (views.css `.status-pill--ok`) */}
              <StatusPill tone={connected ? 'ok' : 'off'}>{connected ? 'Healthy' : 'Not connected'}</StatusPill>
            </div>
            <div className="dhead__meta">
              {detail.api_base_url && <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{detail.api_base_url}</span>}
              <Chip mono>{authLabel(detail.auth_type)}</Chip>
              <Chip mono>{detail.streams.length} streams</Chip>
              {(endpoint || detail.dlt_source) && <Chip mono>{detail.dlt_source}{endpoint}</Chip>}
            </div>
          </div>
          <div className="ig-actions">
            {!connected ? (
              <>
                <Button variant="accent" size="sm" icon="plug" onClick={() => setShowConnect(true)}>Connect</Button>
                <Button size="sm" onClick={() => setShowConnect(true)}>Setup guide</Button>
              </>
            ) : (
              <>
                <IgActions {...etlActions} />
                <OverflowMenu
                  onEditCreds={() => setShowConnect(true)}
                  onEditFields={() => setTab('Field mapping')}
                  onPurge={() => setConfirm({ kind: 'purge' })}
                  onDisconnect={() => setConfirm({ kind: 'disconnect' })}
                />
              </>
            )}
          </div>
        </div>

        {/* THE VITALS — a full-width strip, not three numbers crushed into the header's
            right margin. These are the four facts you open a connection to check. */}
        <div className="ig-vitals">
          <div className="ig-vital"><span className="ig-vital__l">Records</span><span className="ig-vital__v ig-vital__v--accent">{fmt(totalRecords)}</span><span className="ig-vital__s">total ingested</span></div>
          <div className="ig-vital"><span className="ig-vital__l">Events today</span><span className="ig-vital__v">{fmt(eventsToday)}</span><span className="ig-vital__s">since midnight</span></div>
          <div className="ig-vital"><span className="ig-vital__l">Streams</span><span className="ig-vital__v">{enabledCount} <i>/ {detail.streams.length}</i></span><span className="ig-vital__s">enabled</span></div>
          <div className="ig-vital"><span className="ig-vital__l">Uptime 30d</span><span className="ig-vital__v">{uptime == null ? '—' : `${uptime.toFixed(1)}%`}</span><span className="ig-vital__s">{realRuns.length ? `${realRuns.length} runs` : 'no runs yet'}</span></div>
          <div className="ig-vital">
            <span className="ig-vital__l">Sync</span>
            <span className="ig-vital__v ig-vital__v--sm">{!connected ? 'Not connected' : paused ? 'Paused' : 'Live'}</span>
            <span className="ig-vital__s">{cinfo.last_sync_at ? `last ${rel(cinfo.last_sync_at)}` : 'never synced'}</span>
          </div>
        </div>

      </div>
      )}

      {/* ── OVERVIEW ──────────────────────────────────────────────────────── */}
      {tab === 'Overview' && (
        <div className="dbody ig-dbody">
        <div className="detail-grid">
          <div className="col ig-pagecard" style={{ gap: 0, minWidth: 0 }}>
            {/* The Overview KPI row lived here and is GONE. The header's vitals strip now carries
                the same measures full-width, and three of these four (Last sync, Uptime, Events
                today) were repeated verbatim a few hundred pixels below it — the page stated the
                connection's health twice before saying anything about it once. */}
            <div className="block">
              <div className="block__head"><div className="eyebrow">ABOUT THIS CONNECTION</div></div>
              <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.65, marginBottom: 14, maxWidth: 640 }}>{detail.description || 'No description provided for this source.'}</p>
              <div className="tk-props">
                <Fact2 k="Account" v={detail.api_base_url || ''} mono />
                <Fact2 k="DLT endpoint" v={endpoint || detail.dlt_source || ''} mono />
                <Fact2 k="Auth" v={authLabel(detail.auth_type)} meta={cinfo.has_credentials ? 'Installed' : 'Not installed'} />
                <Fact2 k="Last test" v={cinfo.last_test_status ? (cinfo.last_test_status === 'live' ? 'Live' : 'Failed') : ''} meta={cinfo.last_test_at ? dateShort(cinfo.last_test_at) : ''} />
                <Fact2 k="Streams" v={`${enabledCount} of ${detail.streams.length} enabled`} meta={`${fmt(totalRecords)} records`} />
                <Fact2 k="Plan" v={`${connectedCount ?? ''} of ∞ integrations`} />
              </div>
            </div>

            <div className="block">
              <div className="block__head row between">
                <div className="eyebrow">SYNC ACTIVITY · 14D</div>
                <div className="row gap2">
                  <Select sm width={132} value={interval} onChange={setIntervalVal} placeholder="Manual"
                    options={[{ value: 'off', label: 'Manual' }, { value: '15m', label: 'Every 15 min' }, { value: '1h', label: 'Every hour' }, { value: '6h', label: 'Every 6 hours' }, { value: '24h', label: 'Daily' }]} />
                  <StatusPill tone={paused ? 'default' : 'ok'} style={{ fontSize: 'var(--t-xs)' }}><Icon name="bolt" size={11} />{paused ? 'Paused' : 'Live'}</StatusPill>
                </div>
              </div>
              <SyncChart runs={runs} />
            </div>

            <div className="block">
              <div className="block__head"><div className="eyebrow">RECENT ACTIVITY</div></div>
              <ActivityList runs={runs} />
            </div>
          </div>

          <div className="drail drail--boxed">
            {/* The QUICK ACTIONS card is gone. It existed because the tabs were buried in a left
                rail, so "Edit field mapping" and "Live event stream" needed a shortcut — they are
                two of the eight tabs now sitting in plain sight at the top of the page. The other
                two (Sync now, Send test event) are the header's primary buttons. Every item on it
                was a second route to something already one click away. */}
            <div className="drail__card">
              <span className="eyebrow">PRODUCT ACCESS</span>
              <div className="tk-prop" style={{ minHeight: 34 }}>
                <span className="tk-prop__k"><span className="dot dot--accent" />{accountHost || detail.name}</span>
                <span className="tk-prop__v mono">{fmt(totalRecords)}</span>
              </div>
            </div>
            <div className="drail__card">
              <span className="eyebrow">DOCUMENTATION</span>
              {docLink('Setup guide')}
            </div>
          </div>
        </div>
        </div>
      )}

      {/* ── FIELD MAPPING (`.ig-fm`) ──────────────────────────────────────── */}
      {tab === 'Field mapping' && (
        <div className="dbody ig-dbody ig-dbody--fm">
        <div className="ig-fm">
          <aside className="ig-fm__rail">
            <div className="ig-fm__head"><span className="eyebrow">STREAMS</span><Chip mono>{detail.streams.length}</Chip></div>
            <div className="ig-fm__streams">
              {detail.streams.map((st) => {
                const s = sel[st.stream] || {};
                const selFields = s.selected_fields;
                return (
                  <div key={st.stream} className={`ig-stream${active === st.stream ? ' ig-stream--on' : ''}`}
                       onClick={() => setActive(st.stream)} role="button" tabIndex={0}
                       onKeyDown={onKey(() => setActive(st.stream))} aria-label={`Configure ${st.display_name || st.stream} stream`}>
                    <button className={`ig-toggle${s.enabled ? ' ig-toggle--on' : ''}`} onClick={(e) => { e.stopPropagation(); setStream(st.stream, { enabled: !s.enabled }); }} aria-label={`${s.enabled ? 'Disable' : 'Enable'} ${st.stream}`} aria-pressed={!!s.enabled} />
                    <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{st.display_name || st.stream}</span>
                      <span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{st.total_records ? `${fmt(st.total_records)} records · ${st.curated_field_count} fields` : `${st.curated_field_count} fields · not synced`}</span>
                    </div>
                    {s.enabled && <Chip mono>{selFields == null ? 'all' : selFields.length}</Chip>}
                  </div>
                );
              })}
            </div>
          </aside>

          <section className="ig-fm__main">
            {loadingFields || !schema
              ? <div className="col gap2" style={{ padding: 14 }}><Skeleton height={40} style={{ marginBottom: 8 }} />{[...Array(8)].map((_, i) => <Skeleton key={i} height={32} />)}</div>
              : <FieldSelector schema={{ ...schema, display_name: activeStream?.display_name }}
                               value={sel[active]?.selected_fields} onChange={onFieldChange} />}
            <div className="ig-syncbar">
              <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                <b className="strong">{activeStream?.display_name || active}</b> · {sel[active]?.enabled ? 'enabled' : 'disabled'} ·{' '}
                {sel[active]?.selected_fields == null ? 'all fields' : `${sel[active].selected_fields.length} fields`}
                {saved && <span className="ig-saved">{saved === 'saving' ? 'Saving…' : '✓ Saved'}</span>}
              </div>
              <Button variant="accent" size="sm" onClick={doSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</Button>
            </div>
          </section>
        </div>
        </div>
      )}

      {/* ── PRODUCTS — which workspace products this integration feeds ─────── */}
      {tab === 'Products' && (
        <div className="dbody ig-dbody">
          <ProductAccessTab slug={slug} integrationName={detail.name} toast={toast} />
        </div>
      )}

      {/* ── ETL tabs (Events · Logs · Webhooks · Permissions · Settings) ───── */}
      {tab === 'Events' && <EventsTab slug={slug} actions={etlActions} />}
      {tab === 'Logs' && <LogsTab runs={runs} actions={etlActions} />}
      {tab === 'Webhooks' && <WebhooksTab slug={slug} connected={connected} toast={toast} />}
      {tab === 'Permissions' && <PermissionsTab slug={slug} onTest={connected ? doTest : null} testing={testing} />}
      {tab === 'Settings' && (
        <SettingsTab slug={slug} detail={detail} streams={detail.streams} toast={toast}
          onSaved={() => { reload(); }}
          onDisconnect={() => setConfirm({ kind: 'disconnect' })}
          onPurge={() => setConfirm({ kind: 'purge' })} />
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
          body="Deletes all of this integration's synced records and knowledge-graph data. The connection (and credentials) stays — you can re-sync to pull fresh data."
          confirmLabel="Purge data" danger busy={busyAction}
          onConfirm={doPurge} onCancel={() => setConfirm(null)}
        />
      )}
      </div>
    </div>
  );
}

// local kind string ('ok'|'err'|'warn') → the shared atmos-ui toast's dot kind
const TOAST_KIND = { ok: 'success', err: 'danger', warn: 'warn' };

// ── root ────────────────────────────────────────────────────────────────────
// Detail sub-tab label ⇄ URL slug (labels have spaces/case; the URL wants a clean slug).
const TAB_SLUGS = { Overview: 'overview', Events: 'events', 'Field mapping': 'field-mapping', Products: 'products', Webhooks: 'webhooks', Logs: 'logs', Permissions: 'permissions', Settings: 'settings' };
const SLUG_TABS = { overview: 'Overview', events: 'Events', 'field-mapping': 'Field mapping', products: 'Products', webhooks: 'Webhooks', logs: 'Logs', permissions: 'Permissions', settings: 'Settings' };

export default function IntegrationConnect({ onRunBrain, deepLink, onConsumeDeepLink, onOpenChange, onSubChange }) {
  const [catalog, setCatalog] = useState(null);
  const [openSlug, setOpenSlug] = useState(null);
  const [pendingTab, setPendingTab] = useState(null);   // sub-tab from a /integrations/:slug/:tab deep-link
  // URL deep-link IN: open an integration (+ optional sub-tab) from /integrations/:slug[/:tab].
  useEffect(() => {
    if (deepLink?.slug) { setOpenSlug(deepLink.slug); setPendingTab(deepLink.tab || null); onConsumeDeepLink?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLink]);
  // Report the open integration slug UP so the shell keeps /integrations/:slug in the URL.
  useEffect(() => { onOpenChange?.(openSlug || null); }, [openSlug, onOpenChange]);
  const [cat, setCat] = useState('all');           // header Filter dropdown category
  const [igQ, setIgQ] = useState('');              // breadcrumb-bar search over the catalog
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);   // "Add dataset" (sample-KG import) dialog
  // shared atmos-ui toast — keeps the existing call sites' `(msg, 'ok'|'err'|'warn')` shape
  const atmosToast = useToast();
  const toast = useCallback((m, kind = 'ok') => atmosToast(m, { kind: TOAST_KIND[kind] || 'accent' }), [atmosToast]);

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

  // subnav categories: All / Connected / each real category present in the catalog, in curated order
  const cats = catalog ? [
    { value: 'all', icon: 'grid', label: 'All', count: catalog.integrations.length },
    { value: 'connected', icon: 'check', label: 'Connected', count: stats.connected },
    ...groupByCategory(catalog.integrations).map(([c, rows]) => ({ value: c.toLowerCase(), icon: 'layers', label: c, count: rows.length })),
  ] : [];

  return (
    // Bound the rail and detail pane to the space below the global shell bar.
    <div className="integration-connect-layout">
      {!catalog ? (
        <div className="view__pad view__pad--wide" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <Skeleton height={96} style={{ marginBottom: 20 }} />
          <div className="ig-grid">{[...Array(9)].map((_, i) => <Skeleton key={i} height={158} />)}</div>
        </div>
      ) : openSlug ? (
        <Detail key={openSlug} slug={openSlug} initialTab={pendingTab ? (SLUG_TABS[pendingTab] || null) : null} onTabChange={(label) => onSubChange?.(TAB_SLUGS[label] || null)} onBack={() => { setOpenSlug(null); getCatalog().then(setCatalog); }} toast={toast} connectedCount={stats.connected} />
      ) : (
        <div className="row ig-work">
          {/* The catalog's "SETUP · Categories" rail was removed (2026-07-21) — every row was a
              category FILTER, so it is now the header Filter dropdown, like Initiatives. The
              DETAIL views keep their rail: that one is tab navigation, not filters. */}
          <Catalog items={catalog.integrations} cat={cat} cats={cats} onCat={setCat} q={igQ} onQ={setIgQ} onOpen={(s) => { setPendingTab(null); setOpenSlug(s); }} onAdd={() => setPickerOpen(true)} onAddDataset={() => setTplOpen(true)} stats={stats}
                   onSyncAll={onSyncAll} syncingAll={syncingAll} onRunBrain={onRunBrain} />
        </div>
      )}
      {pickerOpen && (
        <AddPicker
          items={catalog.integrations}
          onPick={(slug) => { setPickerOpen(false); setPendingTab(null); setOpenSlug(slug); }}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {tplOpen && (
        <TemplateDialog
          toast={toast}
          onClose={() => setTplOpen(false)}
          onDone={() => { getCatalog().then(setCatalog).catch(() => {}); }}
        />
      )}
    </div>
  );
}
