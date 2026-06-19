'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { listInitiatives, getInitiative, createInitiative, updateInitiative, deleteInitiative } from '@/lib/initiativesApi';
import { listProducts } from '@/lib/productsApi';
import './initiatives.css';

// ── real brand logos (Iconify `logos:` set — the verified map the rest of the app uses) ──
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams', pagerduty: 'pagerduty', twilio: 'twilio',
  salesforce: 'salesforce', google: 'google-icon',
};
// web-source logos — used if a signal ever carries a scraped `domain` (none in investigations today)
const WEB_ICON = { 'reddit.com': 'reddit-icon', 'trustpilot.com': 'trustpilot', 'twitter.com': 'twitter', 'x.com': 'twitter' };
const INT_LABEL = (s) => (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function Logo({ slug, name, size = 20 }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (!icon || bad) {
    return <span className="iv-logo iv-logo--init" style={{ width: size, height: size }}>{(name || slug || '?')[0]?.toUpperCase()}</span>;
  }
  return (
    <span className="iv-logo" style={{ width: size, height: size }}>
      <img src={`https://api.iconify.design/logos:${icon}.svg`} alt="" loading="lazy" onError={() => setBad(true)} />
    </span>
  );
}

/*
  Initiatives — every row is a REAL initiative created from a completed investigation (the "Generate
  initiative" button in chat). Bound to the product it was investigated for, owned by whoever ran the
  query, all fields derived from the investigation result (signals, confidence, impact, TC snapshot).
  Premium table on OUR theme (design-system tokens) — the screenshot was a data/layout reference only.
*/

// ── controlled vocab → display ────────────────────────────────────────────────
const TYPE_META = {
  problem:     { label: 'Problem',     tone: 'rose' },
  opportunity: { label: 'Opportunity', tone: 'cobalt' },
};
const CATEGORY_META = {
  quick_fix:   { label: 'Quick fix',  icon: 'bolt' },
  cost_saving: { label: 'Cost saving', icon: 'down' },
  quality:     { label: 'Quality',    icon: 'star' },
  growth:      { label: 'Growth',     icon: 'up' },
  compliance:  { label: 'Compliance', icon: 'check' },
};
const IMPACT_META = {
  high:   { label: 'High',   color: '#c0492b' },
  medium: { label: 'Medium', color: '#b8862f' },
  low:    { label: 'Low',    color: '#8a8478' },
};
const STAGES = ['discovered', 'measured', 'validated', 'decided', 'acting', 'launched'];
const STAGE_META = {
  discovered: { label: 'Discovered', color: '#5b6ee1' },
  measured:   { label: 'Measured',   color: '#0e8a9b' },
  validated:  { label: 'Validated',  color: '#7a5bd8' },
  decided:    { label: 'Decided',    color: '#9b5bb0' },
  acting:     { label: 'Acting',     color: '#b8862f' },
  launched:   { label: 'Launched',   color: '#2f9e6b' },
};
const TYPES = ['problem', 'opportunity'];
const CATEGORIES = ['quick_fix', 'cost_saving', 'quality', 'growth', 'compliance'];
const IMPACTS = ['high', 'medium', 'low'];

const AV_COLORS = ['#1863dc', '#5b6ee1', '#0e8a9b', '#2f9e6b', '#b8862f', '#9b5bb0', '#3b7dd8', '#c0492b'];
const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const colorFor = (k) => AV_COLORS[hashOf(k || '?') % AV_COLORS.length];
const initialsOf = (n) => { const p = (n || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'; };

function relTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts.includes('Z') || ts.includes('+') ? ts : `${ts}Z`);
  if (isNaN(d)) return '—';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return `${Math.floor(s / 604800)}w ago`;
}

// ── inline icon set (stroke, currentColor) ────────────────────────────────────
const G = {
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" strokeLinecap="round" /></>,
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" strokeLinecap="round" strokeLinejoin="round" />,
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  table: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path d="M3.5 9.5h17M9.5 9.5v10" /></>,
  kanban: <><rect x="3.5" y="4.5" width="4.5" height="15" rx="1" /><rect x="9.75" y="4.5" width="4.5" height="10" rx="1" /><rect x="16" y="4.5" width="4.5" height="13" rx="1" /></>,
  graph: <><circle cx="6" cy="6.5" r="2.3" /><circle cx="18" cy="8.5" r="2.3" /><circle cx="9.5" cy="18" r="2.3" /><path d="M8 7.2l7.8 1M8 8l1.2 7.8" /></>,
  dots: <><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></>,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  x: <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m1 0v12a1 1 0 01-1 1H8a1 1 0 01-1-1V7" strokeLinecap="round" strokeLinejoin="round" />,
  flag: <><path d="M5 21V3.5" /><path d="M5 4.5h12l-2.2 3.3 2.2 3.3H5" strokeLinejoin="round" /></>,
  external: <path d="M14 4h6v6M20 4l-8.5 8.5M10 5H5v14h14v-5" strokeLinecap="round" strokeLinejoin="round" />,
  archive: <><rect x="3.5" y="4.5" width="17" height="4" rx="1" /><path d="M5.5 8.5V19h13V8.5M9.5 12h5" strokeLinecap="round" /></>,
  bolt: <path d="M13 3L4 14h6l-1 7 9-11h-6l1-7z" strokeLinejoin="round" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.7l5.9-.9z" strokeLinejoin="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
  back: <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" strokeLinejoin="round" />,
};
function Ic({ k, size = 16, fill = false }) {
  return (
    <svg className="iv-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

function Avatar({ name, size = 26 }) {
  const c = colorFor(name);
  return <span className="iv-avatar" style={{ width: size, height: size, background: `${c}1c`, color: c, borderColor: `${c}50` }}>{initialsOf(name)}</span>;
}

// confidence bar coloured by band (data colours kept per theme rule)
function ConfBar({ pct }) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const color = p >= 70 ? '#2f9e6b' : p >= 50 ? '#b8862f' : '#c0492b';
  return (
    <span className="iv-conf">
      <span className="iv-conf-track"><span className="iv-conf-fill" style={{ width: `${p}%`, background: color }} /></span>
      <span className="iv-conf-pct">{p}%</span>
    </span>
  );
}

// TC snapshot — three mini bars (I = internal signals, E = events measured, C = confidence%), each
// scaled to the trio's max so they're comparable. A real signal mix, not decoration.
function TcSnapshot({ tc }) {
  const i = Number(tc?.i || 0), e = Number(tc?.e || 0), c = Number(tc?.c || 0);
  const max = Math.max(1, i, e, c);
  const bars = [{ k: 'I', v: i, col: '#1863dc' }, { k: 'E', v: e, col: '#0e8a9b' }, { k: 'C', v: c, col: '#2f9e6b' }];
  return (
    <span className="iv-tc" title={`Internal signals ${i} · Events ${e} · Confidence ${c}%`}>
      {bars.map((b) => (
        <span key={b.k} className="iv-tc-col">
          <span className="iv-tc-num">{b.v > 999 ? `${Math.round(b.v / 100) / 10}k` : b.v}</span>
          <span className="iv-tc-bar"><span style={{ height: `${Math.max(8, (b.v / max) * 100)}%`, background: b.col }} /></span>
          <span className="iv-tc-lbl">{b.k}</span>
        </span>
      ))}
    </span>
  );
}

// ── a small themed select ─────────────────────────────────────────────────────
function Select({ value, onChange, options, label }) {
  return (
    <div className="iv-select">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <Ic k="chev" size={14} />
    </div>
  );
}

export default function InitiativesPage({ workspaceId, onNavigate }) {
  const [items, setItems] = useState(null);          // null = loading
  const [counts, setCounts] = useState({ total: 0, stale: 0, archived: 0 });
  const [products, setProducts] = useState([]);
  const [error, setError] = useState(null);
  const [view, setView] = useState('table');         // table | kanban | graph
  const [modal, setModal] = useState(false);         // New initiative
  const [openId, setOpenId] = useState(null);        // an open initiative DETAIL (master→detail)

  // filters
  const [fType, setFType] = useState('all');
  const [fProduct, setFProduct] = useState('all');
  const [fStage, setFStage] = useState('all');
  const [fOwner, setFOwner] = useState('all');
  const [fCategory, setFCategory] = useState(null);
  const [fImpact, setFImpact] = useState(null);
  const [fAccuracy, setFAccuracy] = useState('any');
  const [hasValidation, setHasValidation] = useState(false);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);   // viewing the archived bin

  const load = useCallback(() => {
    setError(null);
    listInitiatives()
      .then((r) => { setItems(r.items); setCounts(r.counts); })
      .catch((e) => { setItems([]); setError(e.message || 'Could not load initiatives'); });
    listProducts().then(setProducts).catch(() => setProducts([]));
  }, []);

  useEffect(() => { setItems(null); load(); }, [workspaceId, load]);

  const owners = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => { const o = it.owner || {}; const id = o.id || o.name; if (id && !m.has(id)) m.set(id, o.name || 'Someone'); });
    return [...m.entries()];
  }, [items]);

  const productOpts = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => { if (it.product_id) m.set(it.product_id, it.product_name || it.product_id); });
    products.forEach((p) => { if (p.id) m.set(p.id, p.name); });
    return [...m.entries()];
  }, [items, products]);

  const filtered = useMemo(() => {
    let rows = (items || []).filter((it) => (showArchived ? it.archived : !it.archived));
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((it) => `${it.name} ${it.product_name} ${it.owner?.name || ''}`.toLowerCase().includes(q));
    if (fType !== 'all') rows = rows.filter((it) => it.type === fType);
    if (fProduct !== 'all') rows = rows.filter((it) => it.product_id === fProduct);
    if (fStage !== 'all') rows = rows.filter((it) => it.stage === fStage);
    if (fOwner !== 'all') rows = rows.filter((it) => (it.owner?.id || it.owner?.name) === fOwner);
    if (fCategory) rows = rows.filter((it) => it.category === fCategory);
    if (fImpact) rows = rows.filter((it) => it.impact === fImpact);
    if (fAccuracy === 'high') rows = rows.filter((it) => (it.confidence_pct || 0) >= 70);
    else if (fAccuracy === 'mid') rows = rows.filter((it) => (it.confidence_pct || 0) >= 50 && (it.confidence_pct || 0) < 70);
    else if (fAccuracy === 'low') rows = rows.filter((it) => (it.confidence_pct || 0) < 50);
    if (hasValidation) rows = rows.filter((it) => it.source?.thread_id || it.confidence !== 'none');
    return rows;
  }, [items, search, fType, fProduct, fStage, fOwner, fCategory, fImpact, fAccuracy, hasValidation, showArchived]);

  const patchItem = (id, next) => setItems((xs) => (xs || []).map((x) => (x.id === id ? { ...x, ...next } : x)));

  const onUpdate = async (id, patch) => {
    const prev = items;
    patchItem(id, patch);
    try {
      const fresh = await updateInitiative(id, patch);
      patchItem(id, fresh);
      if ('archived' in patch) load();   // archive/unarchive → refresh the header counts
    } catch (e) { setItems(prev); setError(e.message || 'Could not update'); }
  };
  const onDelete = async (id) => {
    if (!window.confirm('Delete this initiative?')) return;
    const prev = items;
    setItems((xs) => (xs || []).filter((x) => x.id !== id));
    try { await deleteInitiative(id); load(); }
    catch (e) { setItems(prev); setError(e.message || 'Could not delete'); }
  };

  const exportCsv = () => {
    const cols = ['name', 'type', 'category', 'impact', 'product_name', 'stage', 'signals', 'confidence_pct', 'owner', 'updated_at'];
    const head = ['Name', 'Type', 'Category', 'Impact', 'Product', 'Stage', 'Signals', 'Confidence %', 'Owner', 'Updated'];
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [head.map(esc).join(',')];
    filtered.forEach((it) => lines.push(cols.map((c) => esc(c === 'owner' ? it.owner?.name : it[c])).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'initiatives.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  // an open initiative replaces the table with its full detail view
  if (openId) {
    return <InitiativeDetail id={openId} onBack={() => { setOpenId(null); load(); }} onNavigate={onNavigate} />;
  }

  if (items === null) {
    return <div className="iv-page"><div className="iv-skelrow" />{[...Array(6)].map((_, i) => <div key={i} className="iv-skel" />)}</div>;
  }

  return (
    <div className="iv-page">
      {/* ── header ── */}
      <header className="iv-head">
        <div className="iv-head-left">
          <div className="iv-eyebrow">Product operations</div>
          <h1 className="iv-title">Initiatives</h1>
          <div className="iv-sub">
            {showArchived ? (
              <>{filtered.length} archived · <button className="iv-sublink" onClick={() => setShowArchived(false)}>back to active</button></>
            ) : (
              <>
                {filtered.length} of {counts.total}
                {counts.stale > 0 && <> · <span className="iv-sub-stale">{counts.stale} stale</span></>}
                {counts.archived > 0 && <> · <button className="iv-sublink" onClick={() => setShowArchived(true)}>{counts.archived} archived</button></>}
              </>
            )}
          </div>
        </div>
        <div className="iv-head-right">
          <div className="iv-viewtog">
            {[['table', 'Table'], ['kanban', 'Kanban'], ['graph', 'Graph']].map(([k, l]) => (
              <button key={k} className={`iv-viewbtn${view === k ? ' on' : ''}`} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <button className="iv-btn" onClick={exportCsv}><Ic k="download" size={15} /> Export</button>
          <button className="iv-btn iv-btn--primary" onClick={() => setModal(true)}><Ic k="plus" size={15} /> New initiative</button>
        </div>
      </header>

      {/* ── filter row 1 ── */}
      <div className="iv-filters">
        <span className="iv-filters-lbl"><Ic k="dot" size={13} fill /> Filters</span>
        <div className="iv-chips">
          {[['all', 'All'], ['problem', 'Problem'], ['opportunity', 'Opportunity']].map(([k, l]) => (
            <button key={k} className={`iv-chip${fType === k ? ' on' : ''}`} onClick={() => setFType(k)}>{l}</button>
          ))}
        </div>
        <Select label="Product" value={fProduct} onChange={setFProduct}
          options={[{ value: 'all', label: 'All products' }, ...productOpts.map(([id, name]) => ({ value: id, label: name }))]} />
        <Select label="Stage" value={fStage} onChange={setFStage}
          options={[{ value: 'all', label: 'All stages' }, ...STAGES.map((s) => ({ value: s, label: STAGE_META[s].label }))]} />
        <Select label="Owner" value={fOwner} onChange={setFOwner}
          options={[{ value: 'all', label: 'All owners' }, ...owners.map(([id, name]) => ({ value: id, label: name }))]} />
        <div className="iv-spacer" />
        <div className="iv-search">
          <Ic k="search" size={15} />
          <input placeholder="Search initiatives" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button className={`iv-toggle${hasValidation ? ' on' : ''}`} onClick={() => setHasValidation((v) => !v)} role="switch" aria-checked={hasValidation}>
          <span className="iv-toggle-knob" /> Has validation
        </button>
      </div>

      {/* ── filter row 2 ── */}
      <div className="iv-filters iv-filters--sub">
        <span className="iv-filters-lbl2">Category</span>
        <div className="iv-chips">
          {CATEGORIES.map((c) => (
            <button key={c} className={`iv-chip${fCategory === c ? ' on' : ''}`} onClick={() => setFCategory(fCategory === c ? null : c)}>
              <Ic k={CATEGORY_META[c].icon} size={13} /> {CATEGORY_META[c].label}
            </button>
          ))}
        </div>
        <span className="iv-filters-lbl2">Impact</span>
        <div className="iv-chips">
          {IMPACTS.map((im) => (
            <button key={im} className={`iv-chip${fImpact === im ? ' on' : ''}`} onClick={() => setFImpact(fImpact === im ? null : im)}>
              <span className="iv-dot" style={{ background: IMPACT_META[im].color }} /> {IMPACT_META[im].label}
            </button>
          ))}
        </div>
        <span className="iv-filters-lbl2">Accuracy</span>
        <div className="iv-chips">
          {[['any', 'Any'], ['high', '≥70%'], ['mid', '50–69%'], ['low', '<50%']].map(([k, l]) => (
            <button key={k} className={`iv-chip${fAccuracy === k ? ' on' : ''}`} onClick={() => setFAccuracy(k)}>{l}</button>
          ))}
        </div>
      </div>

      {error && <div className="iv-error" role="alert">{error}</div>}

      {/* ── body ── */}
      {view === 'table' && <TableView rows={filtered} products={productOpts} onUpdate={onUpdate} onDelete={onDelete} onOpen={setOpenId} onOpenSource={(it) => onNavigate && it.source?.thread_id && onNavigate('chat')} />}
      {view === 'kanban' && <KanbanView rows={filtered} onOpen={setOpenId} />}
      {view === 'graph' && (
        <div className="iv-empty">
          <div className="iv-empty-ic"><Ic k="graph" size={22} /></div>
          <div className="iv-empty-title">Graph view</div>
          <p>A relationship graph of initiatives, products and shared signals is coming next. Use Table or Kanban for now.</p>
        </div>
      )}

      {view !== 'graph' && filtered.length === 0 && (
        <div className="iv-empty">
          <div className="iv-empty-ic"><Ic k="flag" size={22} /></div>
          <div className="iv-empty-title">{items.length === 0 ? 'No initiatives yet' : 'No initiatives match these filters'}</div>
          <p>{items.length === 0
            ? 'Run an investigation in chat, then click “Generate initiative” to create one from the findings — bound to its product, owned by you.'
            : 'Adjust or clear the filters above.'}</p>
        </div>
      )}

      {modal && <NewInitiativeModal products={productOpts} onClose={() => setModal(false)} onCreated={(it) => { setModal(false); load(); }} />}
    </div>
  );
}

// ── Table view ────────────────────────────────────────────────────────────────
function TableView({ rows, products, onUpdate, onDelete, onOpen, onOpenSource }) {
  if (!rows.length) return null;
  return (
    <div className="iv-tablewrap">
      <div className="iv-table">
        <div className="iv-tr iv-tr--head">
          <div className="iv-th iv-c-name">Name</div>
          <div className="iv-th iv-c-type">Type</div>
          <div className="iv-th iv-c-cat">Category</div>
          <div className="iv-th iv-c-impact">Impact</div>
          <div className="iv-th iv-c-product">Product</div>
          <div className="iv-th iv-c-stage">Stage</div>
          <div className="iv-th iv-c-sig">Signals</div>
          <div className="iv-th iv-c-conf">Confidence</div>
          <div className="iv-th iv-c-tc">TC snapshot</div>
          <div className="iv-th iv-c-owner">Owner</div>
          <div className="iv-th iv-c-upd">Updated</div>
          <div className="iv-th iv-c-menu" />
        </div>
        {rows.map((it) => <Row key={it.id} it={it} products={products} onUpdate={onUpdate} onDelete={onDelete} onOpen={onOpen} onOpenSource={onOpenSource} />)}
      </div>
    </div>
  );
}

function Row({ it, products = [], onUpdate, onDelete, onOpen, onOpenSource }) {
  const [menu, setMenu] = useState(false);
  const [menuView, setMenuView] = useState('main');   // 'main' | 'product'
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => {
      if ((menuRef.current && menuRef.current.contains(e.target)) || (btnRef.current && btnRef.current.contains(e.target))) return;
      setMenu(false);
    };
    const dismiss = () => setMenu(false);   // fixed menu doesn't follow the row → close on scroll/resize
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('scroll', dismiss, true); window.removeEventListener('resize', dismiss); };
  }, [menu]);
  // open the menu as a FIXED-positioned popover anchored to the ⋯ button, so the table's overflow
  // (the horizontal scroll container) can't clip it.
  const toggleMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 200) });
    setMenuView('main');
    setMenu((m) => !m);
  };
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const cm = CATEGORY_META[it.category] || CATEGORY_META.quality;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  const sm = STAGE_META[it.stage] || STAGE_META.discovered;
  const nextStage = STAGES[(STAGES.indexOf(it.stage) + 1) % STAGES.length];
  return (
    <div className="iv-tr">
      <div className="iv-td iv-c-name"><button className="iv-name iv-name-link" onClick={() => onOpen(it.id)} title="Open initiative">{it.name}</button></div>
      <div className="iv-td iv-c-type"><span className={`iv-pill iv-pill--${tm.tone}`}>{tm.label}</span></div>
      <div className="iv-td iv-c-cat"><span className="iv-cat"><Ic k={cm.icon} size={12} /> {cm.label}</span></div>
      <div className="iv-td iv-c-impact"><span className="iv-impact"><span className="iv-dot" style={{ background: im.color }} /> {im.label}</span></div>
      <div className="iv-td iv-c-product">{it.product_name ? <span className="iv-product"><span className="iv-product-dot" style={{ background: colorFor(it.product_id || it.product_name) }} /> {it.product_name}</span> : <span className="iv-muted">—</span>}</div>
      <div className="iv-td iv-c-stage"><span className="iv-stage" style={{ color: sm.color, background: `${sm.color}16` }}><span className="iv-dot" style={{ background: sm.color }} /> {sm.label}</span></div>
      <div className="iv-td iv-c-sig">{it.signals.toLocaleString()}</div>
      <div className="iv-td iv-c-conf"><ConfBar pct={it.confidence_pct} /></div>
      <div className="iv-td iv-c-tc"><TcSnapshot tc={it.tc} /></div>
      <div className="iv-td iv-c-owner"><span className="iv-owner"><Avatar name={it.owner?.name} size={26} /></span></div>
      <div className="iv-td iv-c-upd"><span className="iv-muted">{relTime(it.updated_at)}</span></div>
      <div className="iv-td iv-c-menu">
        <div className="iv-menuwrap">
          <button ref={btnRef} className="iv-iconbtn" onClick={toggleMenu} aria-label="Actions"><Ic k="dots" size={16} fill /></button>
          {menu && (
            <div ref={menuRef} className="iv-menu" role="menu" style={{ position: 'fixed', top: pos.top, left: pos.left, right: 'auto' }}>
              {menuView === 'product' ? (
                <>
                  <button className="iv-menu-back" onClick={() => setMenuView('main')}>‹ {it.product_id ? 'Change product' : 'Add to product'}</button>
                  <div className="iv-menu-list">
                    {products.length === 0 && <div className="iv-menu-empty">No products yet — create one in the Products section.</div>}
                    {products.map(([pid, pname]) => (
                      <button key={pid} className={pid === it.product_id ? 'iv-menu-on' : ''}
                        onClick={() => { setMenu(false); onUpdate(it.id, { product_id: pid, product_name: pname }); }}>
                        <span className="iv-product-dot" style={{ background: colorFor(pid) }} /> {pname}{pid === it.product_id ? ' ✓' : ''}
                      </button>
                    ))}
                    {it.product_id && <button className="iv-menu-danger" onClick={() => { setMenu(false); onUpdate(it.id, { product_id: '', product_name: '' }); }}>Remove from product</button>}
                  </div>
                </>
              ) : (
                <>
                  <button onClick={() => { setMenu(false); onOpen(it.id); }}>Open initiative</button>
                  {!it.archived && <button onClick={() => { setMenu(false); onUpdate(it.id, { stage: nextStage }); }}>Advance to {STAGE_META[nextStage].label}</button>}
                  <button onClick={() => setMenuView('product')}>{it.product_id ? 'Change product' : 'Add to product'}</button>
                  {it.source?.thread_id && <button onClick={() => { setMenu(false); onOpenSource(it); }}>Open source investigation</button>}
                  {it.archived
                    ? <button onClick={() => { setMenu(false); onUpdate(it.id, { archived: false }); }}>Unarchive</button>
                    : <button onClick={() => { setMenu(false); onUpdate(it.id, { archived: true }); }}>Archive</button>}
                  <button className="iv-menu-danger" onClick={() => { setMenu(false); onDelete(it.id); }}>Delete</button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Kanban view (group by stage) ──────────────────────────────────────────────
function KanbanView({ rows, onOpen }) {
  return (
    <div className="iv-kanban">
      {STAGES.map((st) => {
        const col = rows.filter((r) => r.stage === st);
        const sm = STAGE_META[st];
        return (
          <div className="iv-kcol" key={st}>
            <div className="iv-kcol-head"><span className="iv-dot" style={{ background: sm.color }} /> {sm.label} <span className="iv-kcol-n">{col.length}</span></div>
            <div className="iv-kcol-body">
              {col.map((it) => {
                const tm = TYPE_META[it.type] || TYPE_META.problem;
                return (
                  <div className="iv-kcard" key={it.id} role="button" tabIndex={0} onClick={() => onOpen(it.id)}
                       onKeyDown={(e) => { if (e.key === 'Enter') onOpen(it.id); }}>
                    <div className="iv-kcard-name">{it.name}</div>
                    <div className="iv-kcard-meta">
                      <span className={`iv-pill iv-pill--${tm.tone}`}>{tm.label}</span>
                      {it.product_name && <span className="iv-kcard-prod">{it.product_name}</span>}
                    </div>
                    <div className="iv-kcard-foot">
                      <ConfBar pct={it.confidence_pct} />
                      <Avatar name={it.owner?.name} size={22} />
                    </div>
                  </div>
                );
              })}
              {col.length === 0 && <div className="iv-kcol-empty">—</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── New initiative (manual) ───────────────────────────────────────────────────
function NewInitiativeModal({ products, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [productId, setProductId] = useState(products[0]?.[0] || '');
  const [type, setType] = useState('problem');
  const [impact, setImpact] = useState('medium');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setErr(null);
    try {
      // a manual initiative seeds a minimal real result (the title) — the owner is still server-derived,
      // and the user refines type/impact below + stage/category later.
      const created = await createInitiative({ result: { query: name.trim(), root_cause: name.trim() }, product_id: productId || null });
      if (type !== 'problem' || impact !== created.impact) await updateInitiative(created.id, { type, impact });
      onCreated(created);
    } catch (e2) { setErr(e2.message || 'Could not create initiative'); setBusy(false); }
  };

  return (
    <div className="iv-modal-overlay" onClick={onClose} role="presentation">
      <div className="iv-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="New initiative">
        <div className="iv-modal-head">
          <h3>New initiative</h3>
          <button className="iv-iconbtn" onClick={onClose} aria-label="Close"><Ic k="x" size={16} /></button>
        </div>
        <form className="iv-modal-body" onSubmit={submit}>
          <label className="iv-field">
            <span>Name</span>
            <input ref={ref} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Reduce checkout abandonment" />
          </label>
          <label className="iv-field">
            <span>Product</span>
            <div className="iv-select iv-select--block">
              <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">No product</option>
                {products.map(([id, nm]) => <option key={id} value={id}>{nm}</option>)}
              </select>
              <Ic k="chev" size={14} />
            </div>
          </label>
          <div className="iv-field-row">
            <label className="iv-field">
              <span>Type</span>
              <div className="iv-select iv-select--block">
                <select value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map((t) => <option key={t} value={t}>{TYPE_META[t].label}</option>)}</select>
                <Ic k="chev" size={14} />
              </div>
            </label>
            <label className="iv-field">
              <span>Impact</span>
              <div className="iv-select iv-select--block">
                <select value={impact} onChange={(e) => setImpact(e.target.value)}>{IMPACTS.map((im) => <option key={im} value={im}>{IMPACT_META[im].label}</option>)}</select>
                <Ic k="chev" size={14} />
              </div>
            </label>
          </div>
          {err && <div className="iv-error" role="alert">{err}</div>}
          <div className="iv-modal-foot">
            <button type="button" className="iv-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="iv-btn iv-btn--primary" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create initiative'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Initiative DETAIL — tabbed workspace (Identify built; the rest are placeholders) ───
const DETAIL_TABS = ['Overview', 'Identify', 'Validate', 'Decide', 'Act', 'Measure', 'Discussion', 'Files', 'Activity'];

function InitiativeDetail({ id, onBack }) {
  const [data, setData] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('Identify');   // Overview is empty for now → open on Identify

  useEffect(() => {
    let live = true;
    setData(null); setErr(null);
    getInitiative(id).then((it) => { if (live) setData(it); }).catch((e) => { if (live) setErr(e.message || 'Could not load the initiative'); });
    return () => { live = false; };
  }, [id]);

  return (
    <div className="iv-page iv-detail">
      <button className="iv-back" onClick={onBack}><Ic k="back" size={16} /> Initiatives</button>
      {err ? (
        <div className="iv-error" role="alert">{err}</div>
      ) : !data ? (
        <><div className="iv-skelrow" />{[...Array(4)].map((_, i) => <div key={i} className="iv-skel" />)}</>
      ) : (
        <>
          <DetailHeader it={data} />
          <nav className="iv-tabs2" role="tablist">
            {DETAIL_TABS.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={`iv-tab2${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>{t}</button>
            ))}
          </nav>
          <div className="iv-detail-body">
            {tab === 'Overview' && (
              <div className="iv-empty" style={{ padding: '70px 20px' }}>
                <div className="iv-empty-ic"><Ic k="dot" size={20} fill /></div>
                <div className="iv-empty-title">Overview</div>
                <p>A roll-up of this initiative will live here. For now, head to Identify.</p>
              </div>
            )}
            {tab === 'Identify' && <IdentifyTab data={data} />}
            {tab !== 'Overview' && tab !== 'Identify' && <ComingSoon label={tab} />}
          </div>
        </>
      )}
    </div>
  );
}

function DetailHeader({ it }) {
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const sm = STAGE_META[it.stage] || STAGE_META.discovered;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  return (
    <header className="iv-dh">
      <div className="iv-dh-status">
        {it.product_name
          ? <span className="iv-product"><span className="iv-product-dot" style={{ background: colorFor(it.product_id || it.product_name) }} /> <span>{it.product_name}</span></span>
          : <span className="iv-muted iv-product"><span className="iv-product-dot" style={{ background: 'var(--ink-4)' }} /> <span>Unknown product</span></span>}
        <span className={`iv-pill iv-pill--${tm.tone}`}>{tm.label}</span>
        <span className="iv-stage" style={{ color: sm.color, background: `${sm.color}16` }}><span className="iv-dot" style={{ background: sm.color }} /> {sm.label}</span>
      </div>
      <div className="iv-dh-row">
        <h1 className="iv-dh-title">{it.name}</h1>
        <div className="iv-dh-meta">
          <span className="iv-impact"><span className="iv-dot" style={{ background: im.color }} /> {im.label} impact</span>
          <ConfBar pct={it.confidence_pct} />
          <Avatar name={it.owner?.name} size={28} />
        </div>
      </div>
    </header>
  );
}

function IdentifyTab({ data }) {
  const ps = data.problem_statement || {};
  const clusters = data.clusters || [];
  const total = data.signals_total || data.signals || 0;
  const shown = (data.signals_list || []).length;
  const hasPs = ps.who || ps.what || ps.when || ps.impact;
  return (
    <div className="iv-identify">
      <div className="iv-id-eyebrow"><Ic k="spark" size={13} /> AI-drafted problem statement</div>
      {hasPs ? (
        <div className="iv-ps">
          {[['Who', ps.who], ['What', ps.what], ['When', ps.when], ['Impact', ps.impact]].filter(([, v]) => v).map(([k, v]) => (
            <div className="iv-ps-row" key={k}><span className="iv-ps-lbl">{k}</span><span className="iv-ps-val">{v}</span></div>
          ))}
        </div>
      ) : (
        <div className="iv-ps iv-ps--empty">No problem statement yet — this initiative was created before the Identify build. Generate a fresh one from chat to populate it.</div>
      )}

      <div className="iv-clusters-head">
        <h3 className="iv-clusters-title">Signal clusters</h3>
        <span className="iv-clusters-sub">{clusters.length} clusters · {total.toLocaleString()} signals{shown < total ? ` · ${shown} shown` : ''}</span>
      </div>
      {clusters.length === 0 ? (
        <div className="iv-empty" style={{ padding: '40px 20px' }}>
          <div className="iv-empty-ic"><Ic k="flag" size={20} /></div>
          <div className="iv-empty-title">No clusters yet</div>
          <p>Grouped signals appear here once an investigation with telemetry produces them.</p>
        </div>
      ) : (
        <div className="iv-clusters">{clusters.map((c, i) => <ClusterCard key={i} cluster={c} />)}</div>
      )}
    </div>
  );
}

function ClusterCard({ cluster }) {
  const mix = cluster.source_mix || [];
  const total = mix.reduce((a, m) => a + (m.count || 0), 0) || 1;
  return (
    <section className="iv-cluster">
      <div className="iv-cluster-head">
        <span className="iv-cluster-name">{cluster.title}</span>
        <span className="iv-cluster-n">{cluster.count} signals</span>
      </div>
      {mix.length > 0 && (
        <div className="iv-srcmix">
          <div className="iv-srcmix-bar">
            {mix.map((m, i) => <span key={i} style={{ width: `${((m.count || 0) / total) * 100}%`, background: colorFor(m.integration) }} title={`${INT_LABEL(m.integration)} ${m.count}`} />)}
          </div>
          <div className="iv-srcmix-leg">
            {mix.map((m, i) => (
              <span className="iv-srcmix-item" key={i}><Logo slug={m.integration} name={m.integration} size={16} /> {INT_LABEL(m.integration)} <b>{m.count}</b></span>
            ))}
          </div>
        </div>
      )}
      {(cluster.sample || []).length > 0 && (
        <div className="iv-sigs">{cluster.sample.map((s, i) => <SignalRow key={i} sig={s} />)}</div>
      )}
    </section>
  );
}

function SignalRow({ sig }) {
  const oc = sig.outcome === 'failure' ? '#c0492b' : sig.outcome === 'success' ? '#2f9e6b' : '#8a8478';
  return (
    <div className="iv-sig">
      <Logo slug={sig.integration} name={sig.integration} size={18} />
      <span className="iv-sig-label">{sig.label || sig.id}</span>
      <span className="iv-sig-meta">
        {sig.stream && <span className="iv-sig-stream">{sig.stream}</span>}
        {sig.outcome && <span className="iv-sig-dot" style={{ background: oc }} title={sig.outcome} />}
        {sig.time && <span className="iv-sig-time">{relTime(sig.time)}</span>}
      </span>
    </div>
  );
}

function ComingSoon({ label }) {
  return (
    <div className="iv-empty" style={{ padding: '70px 20px' }}>
      <div className="iv-empty-ic"><Ic k="dot" size={20} fill /></div>
      <div className="iv-empty-title">{label}</div>
      <p>The {label} stage is coming next — Identify is live, so work through the signal clusters there first.</p>
    </div>
  );
}
