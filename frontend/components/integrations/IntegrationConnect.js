'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import FieldSelector from './FieldSelector';
import ConnectModal from './ConnectModal';
import {
  getCatalog, getIntegrationDetail, getStreamFields,
  saveStreamSelection, syncIntegration, getSyncStatus,
  connectIntegration, testConnection, disconnectIntegration, purgeIntegrationData,
} from '@/lib/integrationsApi';
import { listProducts, createProduct, setProductIntegration } from '@/lib/productsApi';
import {
  Button, IconButton, Chip, Select, BrandLogo, StatusPill, Tabs, Modal,
  Search, Input, Spinner, Skeleton, EmptyState, Icon, useMenu,
} from '@/components/atmos-ui';

const fmt = (n) => (n == null ? '' : n.toLocaleString());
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

// Tool/source brand mark — atmos BrandLogo (real colored favicon; letter fallback).
function Logo({ slug, name, lg }) {
  return <BrandLogo name={slug || name} size={lg ? 42 : 38} />;
}

function Toast({ msg, kind }) {
  if (!msg) return null;
  return <div >{msg}</div>;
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
      <p  >{body}</p>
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
    <div  onClick={() => onOpen(it.slug)}
         role="button" tabIndex={0} onKeyDown={onKey(() => onOpen(it.slug))}
         aria-label={`${conn ? 'Manage' : 'Connect'} ${it.name}`}>
      <div  >
        <div >
          <Logo slug={it.slug} name={it.name} />
          <div >
            <span >{it.name}</span>
            <span  >{(it.category || it.dlt_source || '').toUpperCase()}</span>
          </div>
        </div>
        {conn
          ? <span  title="Connected"><Icon name="check" size={13} /></span>
          : <span  title="Not connected">+</span>}
      </div>
      <p  >
        {it.description || `${it.stream_count} streams available.`}
      </p>
      <div  >
        <span  >{it.stream_count} streams · {fmt(it.raw_count)} rows</span>
        <span >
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

// ── landing: your connected integrations + an "Add integration" button ────────
function Catalog({ items, onOpen, onAdd, stats, onSyncAll, syncingAll }) {
  const connected = items.filter(isConnected);
  const groups = groupByCategory(connected,
    (a, b) => (b.raw_count || 0) - (a.raw_count || 0) || a.name.localeCompare(b.name));

  return (
    <div >
      <div >
        <div >
          <div >SETUP</div>
          <h1>Integrations</h1>
          <div >
            <span ><span  /><b >{stats.connected}</b>/{stats.total} connected</span>
            <span>·</span>
            <span><b >{fmt(stats.records)}</b> records</span>
            <span>·</span>
            <span><b >{stats.streams}</b> streams</span>
          </div>
        </div>
        <div >
          {connected.length > 0 && (
            <Button onClick={onSyncAll} disabled={syncingAll}
                    icon={syncingAll ? <Spinner size={14} /> : 'bolt'}
                    title="Sync every connected integration">
              {syncingAll ? 'Syncing…' : 'Sync all'}
            </Button>
          )}
          <Button variant="accent" pill icon="plus" onClick={onAdd}>Add integration</Button>
        </div>
      </div>

      {connected.length === 0 ? (
        <EmptyState icon="plug" title="No integrations connected yet">
          <p >Connect a tool to start syncing its data into the company brain.</p>
          <Button variant="accent" pill icon="plus" onClick={onAdd}>Add your first integration</Button>
        </EmptyState>
      ) : (
        groups.map(([cat, rows]) => (
          <section  key={cat}>
            <div  >
              <div >{cat}</div>
              <Chip mono>{rows.length}</Chip>
            </div>
            <div >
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
    <Modal open onClose={onClose} eyebrow="CATALOG" title="Add an integration" width={560}>
      <p  >Pick a tool to connect and sync into the company brain.</p>
      <Search value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${items.length} integrations…`} autoFocus  />
      {groups.length === 0 ? (
        <p  >No integrations match “{query}”.</p>
      ) : groups.map(([cat, rows]) => (
        <div key={cat}>
          <div  >{cat}</div>
          {rows.map((it) => {
            const conn = isConnected(it);
            return (
              <div key={it.slug}  role="button" tabIndex={0}
                   onClick={() => onPick(it.slug)} onKeyDown={onKey(() => onPick(it.slug))}>
                <Logo slug={it.slug} name={it.name} />
                <div  >
                  <span  >{it.name}</span>
                  <span  >{it.description || `${it.stream_count} streams`}</span>
                </div>
                {conn
                  ? <span  ><Icon name="check" size={12} /> Connected</span>
                  : <span >Connect <Icon name="arrowR" size={12} /></span>}
              </div>
            );
          })}
        </div>
      ))}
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
    <div >
      <span >{k}</span>
      <span >
        <span >{v}</span>
        {meta && <span  >{meta}</span>}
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
    <div >
      <div >
        {buckets.map((b, i) => {
          const h = b.rows > 0 ? Math.max(16, Math.round((b.rows / max) * 100)) : (b.runs > 0 ? 9 : 5);
          const cls = b.rows > 0 ? '' : (b.failed > 0 ? 'ig-bar--fail' : 'ig-bar--none');
          return <div key={i}  
                      title={`${dateShort(b.d.toISOString())} · ${b.rows} rows · ${b.runs} run${b.runs === 1 ? '' : 's'}`} />;
        })}
      </div>
      <div  >
        <span>{dateShort(buckets[0].d.toISOString())}</span><span>{dateShort(buckets[days - 1].d.toISOString())}</span>
      </div>
    </div>
  );
}

// recent sync runs (real) — flat hairline rows
function ActivityList({ runs }) {
  if (!runs || !runs.length) return <p  >No sync runs yet — hit “Sync now” to pull data.</p>;
  return (
    <div>
      {runs.slice(0, 8).map((r, i) => {
        const ok = r.status === 'ok' || r.status === 'success';
        return (
          <div  key={r.id || i} >
            <span  >
              <span  />
              <b >{r.status || 'run'}</b> · {fmt(r.records_total || 0)} loaded{r.dry_run ? ' · dry run' : ''}
            </span>
            <span  >{dateTime(r.started_at)}</span>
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
    <div >
      <div >
        <div >PRODUCTS FED</div>
        <div >
          {products && <Chip mono>{added.length} added</Chip>}
          <Button variant="primary" size="sm" icon="plus" onClick={() => setModal(true)}>Add product</Button>
        </div>
      </div>
      <p  >
        The products {integrationName} feeds. Enable a product and its investigations pull from {integrationName}; disable to pause it, or remove it from this integration.
      </p>

      {/* Added list — each product: enable/disable toggle + delete ─────────────── */}
      {!products ? (
        <div>{[...Array(2)].map((_, i) => <Skeleton key={i} height={56}  />)}</div>
      ) : added.length === 0 ? (
        <EmptyState icon="layers" title="No products added">
          <p>Click “Add product” to choose from your products (or create one). {integrationName}’s data will feed the ones you add.</p>
        </EmptyState>
      ) : (
        <div >
          {added.map((p) => {
            const on = statusOf(p) === 'enabled';
            return (
              <div key={p.id} >
                <span  >{initials(p.name)}</span>
                <div  >
                  <span  >{p.name}</span>
                  <span  >{on ? `${integrationName} feeds this product` : `Disabled — ${integrationName} paused`}</span>
                </div>
                <button  onClick={() => setStatus(p, on ? 'disabled' : 'enabled')}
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
      toast(`Created “${created.name}” — click Add to use it here`, 'ok');
    } catch (e) {
      toast(e.message || 'Could not create product', 'err');
    } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} eyebrow="PRODUCTS" title="Add a product" width={560}>
      <p  >Choose which products {integrationName}’s data feeds, or create a new one.</p>
      <div  >
        <Input placeholder="Create a new product…" value={draft} disabled={busy} autoFocus
               onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }}  />
        <Button variant="accent" onClick={create} disabled={busy || !draft.trim()}>{busy ? 'Adding…' : 'Create'}</Button>
      </div>
      <Search value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your products…"  />
      {rows.length === 0 ? (
        <p  >{(products || []).length === 0 ? 'No products yet — create one above.' : `No products match “${q}”.`}</p>
      ) : rows.map((p) => {
        const addedAlready = isAdded(p);
        return (
          <div key={p.id}  role="button" tabIndex={addedAlready ? -1 : 0} 
               onClick={() => { if (!addedAlready) onAdd(p); }} onKeyDown={onKey(() => { if (!addedAlready) onAdd(p); })}>
            <span  >{initials(p.name)}</span>
            <div  >
              <span  >{p.name}</span>
              <span  >{p.area || 'No area'}</span>
            </div>
            {addedAlready
              ? <span  ><Icon name="check" size={12} /> Added</span>
              : <span >Add <Icon name="plus" size={12} /></span>}
          </div>
        );
      })}
    </Modal>
  );
}

// header overflow "…" menu — atmos Menu popover
function OverflowMenu({ onEditCreds, onEditFields, onPurge }) {
  const openMenu = useMenu();
  const open = (e) => openMenu(e.currentTarget, [
    { label: 'Edit credentials', icon: 'edit', onClick: onEditCreds },
    { label: 'Edit field mapping', icon: 'link', onClick: onEditFields },
    { label: 'Purge synced data', icon: 'trash', danger: true, onClick: onPurge },
  ]);
  return <IconButton icon="dots" onClick={open} aria-label="More actions" title="More actions" />;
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
    <div >
      <div  onClick={onBack} role="button" tabIndex={0} onKeyDown={onKey(onBack)}><Icon name="chevLeft" size={13} /> All integrations</div>
      <Skeleton height={132}  />
      <div ><Skeleton height={420} /><Skeleton height={540} /></div>
    </div>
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
    ? <a key={label}  href={detail.docs_url} target="_blank" rel="noreferrer"><Icon name="file" size={14} /><span>{label}</span><Icon name="arrowR" size={12} /></a>
    : <button key={label}  onClick={() => toast('No documentation link for this source', 'err')}><Icon name="file" size={14} /><span>{label}</span><Icon name="arrowR" size={12} /></button>);

  return (
    <div >
      {/* ── header banner (`.dhead`) ────────────────────────────────────────── */}
      <div >
        <div  >
          <div  onClick={onBack} role="button" tabIndex={0} onKeyDown={onKey(onBack)}>
            <Icon name="chevLeft" size={13} /> All integrations
          </div>
          <div >
            {!connected ? (
              <>
                <Button variant="accent" size="sm" icon="plug" onClick={() => setShowConnect(true)}>Connect</Button>
                <Button size="sm" onClick={() => setShowConnect(true)}>Setup guide</Button>
              </>
            ) : (
              <>
                <Button variant="accent" size="sm" icon={syncing ? <Spinner size={14} /> : 'play'} onClick={doSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</Button>
                <Button size="sm" icon="activity" onClick={doTest} disabled={testing || !cinfo.has_credentials}>{testing ? 'Testing…' : 'Test sync'}</Button>
                <Button size="sm"  icon="clock" onClick={() => { setPaused((p) => !p); toast(paused ? 'Auto-sync resumed' : 'Auto-sync paused', 'ok'); }}>{paused ? 'Resume' : 'Pause'}</Button>
                <OverflowMenu
                  onEditCreds={() => setShowConnect(true)}
                  onEditFields={() => setTab('Field mapping')}
                  onPurge={() => setConfirm({ kind: 'purge' })}
                />
                <Button variant="ghost" size="sm"  onClick={() => setConfirm({ kind: 'disconnect' })} disabled={busyAction}>Disconnect</Button>
              </>
            )}
          </div>
        </div>

        <div >
          <div >
            <div >{(detail.category || titleCase(slug)).toUpperCase()}</div>
            <div  >
              <Logo slug={detail.slug} name={detail.name} lg />
              <span >{detail.name}</span>
              <StatusPill tone={connected ? 'ok' : 'off'}><span  />{connected ? 'Healthy' : 'Not connected'}</StatusPill>
            </div>
            <div >
              {detail.api_base_url && <span  >{detail.api_base_url}</span>}
              <Chip mono>{authLabel(detail.auth_type)}</Chip>
              <Chip mono>{detail.streams.length} streams</Chip>
              {(endpoint || detail.dlt_source) && <Chip mono>{detail.dlt_source}{endpoint}</Chip>}
            </div>
          </div>
          <div >
            <div ><span >Records</span><span  >{fmt(totalRecords)}</span></div>
            <div ><span >Streams</span><span >{enabledCount} / {detail.streams.length}</span></div>
            <div ><span >Uptime 30d</span><span >{uptime == null ? '' : `${uptime.toFixed(1)}%`}</span></div>
          </div>
        </div>
      </div>

      {/* ── tab bar ───────────────────────────────────────────────────────── */}
      <Tabs tabs={DETAIL_TABS.map((t) => ({ value: t, label: t }))} value={tab} onChange={setTab}  />

      {/* ── OVERVIEW ──────────────────────────────────────────────────────── */}
      {tab === 'Overview' && (
        <div >
          <div  >
            <div  >
              <div ><span >Last sync</span><span >{dateShort(cinfo.last_sync_at) || '—'}</span><span  >{cinfo.last_sync_at ? dateTime(cinfo.last_sync_at) : 'never synced'}</span></div>
              <div ><span >Events today</span><span >{fmt(eventsToday)}</span><span  >ingested</span></div>
              <div ><span >Uptime 30d</span><span >{uptime == null ? '—' : `${uptime.toFixed(1)}%`}</span><span  >availability</span></div>
              <div ><span >Sync state</span><span >{paused ? 'Paused' : 'Live'}</span><span  >{connected ? `auto-sync ${interval === 'off' ? 'manual' : interval}` : 'not connected'}</span></div>
            </div>

            <div >
              <div ><div >ABOUT THIS CONNECTION</div></div>
              <p  >{detail.description || 'No description provided for this source.'}</p>
              <div >
                <Fact2 k="Account" v={detail.api_base_url || ''} mono />
                <Fact2 k="DLT endpoint" v={endpoint || detail.dlt_source || ''} mono />
                <Fact2 k="Auth" v={authLabel(detail.auth_type)} meta={cinfo.has_credentials ? 'Installed' : 'Not installed'} />
                <Fact2 k="Last test" v={cinfo.last_test_status ? (cinfo.last_test_status === 'live' ? 'Live' : 'Failed') : ''} meta={cinfo.last_test_at ? dateShort(cinfo.last_test_at) : ''} />
                <Fact2 k="Streams" v={`${enabledCount} of ${detail.streams.length} enabled`} meta={`${fmt(totalRecords)} records`} />
                <Fact2 k="Plan" v={`${connectedCount ?? ''} of ∞ integrations`} />
              </div>
            </div>

            <div >
              <div >
                <div >SYNC ACTIVITY · 14D</div>
                <div >
                  <Select sm width={132} value={interval} onChange={setIntervalVal} placeholder="Manual"
                    options={[{ value: 'off', label: 'Manual' }, { value: '15m', label: 'Every 15 min' }, { value: '1h', label: 'Every hour' }, { value: '6h', label: 'Every 6 hours' }, { value: '24h', label: 'Daily' }]} />
                  <StatusPill tone={paused ? 'default' : 'ok'} ><Icon name="bolt" size={11} />{paused ? 'Paused' : 'Live'}</StatusPill>
                </div>
              </div>
              <SyncChart runs={runs} />
            </div>

            <div >
              <div ><div >RECENT ACTIVITY</div></div>
              <ActivityList runs={runs} />
            </div>
          </div>

          <div >
            <div >
              <span >QUICK ACTIONS</span>
              <button  onClick={doTest} disabled={!cinfo.has_credentials}><Icon name="activity" size={14} /><span>Send test event</span><Icon name="arrowR" size={12} /></button>
              <button  onClick={() => setTab('Field mapping')}><Icon name="link" size={14} /><span>Edit field mapping</span><Icon name="arrowR" size={12} /></button>
              <button  onClick={doSync} disabled={syncing}><Icon name="bolt" size={14} /><span>Sync now</span><Icon name="arrowR" size={12} /></button>
              <button  onClick={() => setTab('Logs')}><Icon name="activity" size={14} /><span>Live event stream</span><Icon name="arrowR" size={12} /></button>
            </div>
            <div >
              <span >PRODUCT ACCESS</span>
              <div  >
                <span ><span  />{accountHost || detail.name}</span>
                <span >{fmt(totalRecords)}</span>
              </div>
            </div>
            <div >
              <span >DOCUMENTATION</span>
              {docLink('Setup guide')}
              <button  onClick={() => setTab('Field mapping')}><Icon name="file" size={14} /><span>Field reference</span><Icon name="arrowR" size={12} /></button>
              {docLink('Troubleshooting')}
              {docLink('API reference')}
            </div>
          </div>
        </div>
      )}

      {/* ── FIELD MAPPING (`.ig-fm`) ──────────────────────────────────────── */}
      {tab === 'Field mapping' && (
        <div >
          <aside >
            <div ><span >STREAMS</span><Chip mono>{detail.streams.length}</Chip></div>
            <div >
              {detail.streams.map((st) => {
                const s = sel[st.stream] || {};
                const selFields = s.selected_fields;
                return (
                  <div key={st.stream} 
                       onClick={() => setActive(st.stream)} role="button" tabIndex={0}
                       onKeyDown={onKey(() => setActive(st.stream))} aria-label={`Configure ${st.display_name || st.stream} stream`}>
                    <button  onClick={(e) => { e.stopPropagation(); setStream(st.stream, { enabled: !s.enabled }); }} aria-label={`${s.enabled ? 'Disable' : 'Enable'} ${st.stream}`} aria-pressed={!!s.enabled} />
                    <div  >
                      <span  >{st.display_name || st.stream}</span>
                      <span  >{st.total_records ? `${fmt(st.total_records)} records · ${st.curated_field_count} fields` : `${st.curated_field_count} fields · not synced`}</span>
                    </div>
                    {s.enabled && <Chip mono>{selFields == null ? 'all' : selFields.length}</Chip>}
                  </div>
                );
              })}
            </div>
          </aside>

          <section >
            {loadingFields || !schema
              ? <div ><Skeleton height={40}  />{[...Array(8)].map((_, i) => <Skeleton key={i} height={32}  />)}</div>
              : <FieldSelector schema={{ ...schema, display_name: activeStream?.display_name }}
                               value={sel[active]?.selected_fields} onChange={onFieldChange} />}
            <div >
              <div  >
                <b >{activeStream?.display_name || active}</b> · {sel[active]?.enabled ? 'enabled' : 'disabled'} ·{' '}
                {sel[active]?.selected_fields == null ? 'all fields' : `${sel[active].selected_fields.length} fields`}
                {saved && <span >{saved === 'saving' ? 'Saving…' : '✓ Saved'}</span>}
              </div>
              <Button variant="accent" size="sm" onClick={doSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</Button>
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
        <EmptyState icon="file" title={tab}>
          <p >{tabBlurb[tab]}</p>
          <Chip mono >Coming soon</Chip>
        </EmptyState>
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
    </div>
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
    <div >
      {!catalog ? (
        <div >
          <Skeleton height={96}  />
          <div >{[...Array(9)].map((_, i) => <Skeleton key={i} height={158} />)}</div>
        </div>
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
