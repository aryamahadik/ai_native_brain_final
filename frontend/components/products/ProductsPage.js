'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { listProducts, createProduct, updateProduct, deleteProduct as apiDeleteProduct } from '@/lib/productsApi';
import { listInitiatives } from '@/lib/initiativesApi';
import './products.css';
import { confirmDialog } from '@/lib/notify';

// Initiative pipeline stages (mirrors the Initiatives section) — for the product's Initiatives tab.
const INITIATIVE_STAGE = {
  discovered: { label: 'Discovered', color: '#5b6ee1' },
  measured:   { label: 'Measured',   color: '#0e8a9b' },
  validated:  { label: 'Validated',  color: '#7a5bd8' },
  decided:    { label: 'Decided',    color: '#9b5bb0' },
  acting:     { label: 'Acting',     color: '#b8862f' },
  launched:   { label: 'Launched',   color: '#2f9e6b' },
};

/*
  Products — a PM workspace for the products of the company. A product is the CONTAINER that
  owns everything done for it; add a product, then everything orbits it:
    · Signals       — internal signals from connected tools (placeholder — wired in a later phase)
    · Web signals   — external/scraped mentions (placeholder — wired in a later phase)
    · Initiatives   — the work shipping against it (an in-session board — wired in a later phase)

  Products (create / edit / delete) are BACKEND-BACKED (lib/productsApi.js → /api/products,
  workspace-scoped). Which integrations feed a product (coverage) is now managed from the
  INTEGRATION side — each integration's Products tab — so there's no coverage tab here. The
  signals/web/initiatives tabs are still placeholders and show honest empty states until their
  wiring lands. Whole-screen master-detail layout — deliberately NOT a centered chat column.
*/

// ── Integration catalog (the 18) + full-color brand logos (Iconify `logos`). ──
const INTEGRATIONS = [
  { slug: 'stripe', name: 'Stripe' }, { slug: 'github', name: 'GitHub' },
  { slug: 'gitlab', name: 'GitLab' }, { slug: 'figma', name: 'Figma' },
  { slug: 'notion', name: 'Notion' }, { slug: 'linear', name: 'Linear' },
  { slug: 'intercom', name: 'Intercom' }, { slug: 'sentry', name: 'Sentry' },
  { slug: 'jira', name: 'Jira' }, { slug: 'confluence', name: 'Confluence' },
  { slug: 'zendesk', name: 'Zendesk' }, { slug: 'amplitude', name: 'Amplitude' },
  { slug: 'posthog', name: 'PostHog' }, { slug: 'mixpanel', name: 'Mixpanel' },
  { slug: 'datadog', name: 'Datadog' }, { slug: 'slack', name: 'Slack' },
  { slug: 'teams', name: 'Microsoft Teams' }, { slug: 'gdrive', name: 'Google Drive' },
];
const INT_NAME = Object.fromEntries(INTEGRATIONS.map((i) => [i.slug, i.name]));
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams',
};

const SWATCHES = ['#1863dc', '#5b6ee1', '#0e8a9b', '#2f9e6b', '#b8862f', '#9b5bb0', '#3b7dd8', '#cf5a7a'];
const PRODUCT_STATUS = {
  active:   { label: 'Active',   color: '#2f9e6b' },
  planning: { label: 'Planning', color: '#b8862f' },
  paused:   { label: 'Paused',   color: '#8a8478' },
};
const INIT_COLUMNS = [
  { key: 'planned',     label: 'Planned',     color: '#8a8478' },
  { key: 'in_progress', label: 'In progress', color: '#3b7dd8' },
  { key: 'shipped',     label: 'Shipped',     color: '#2f9e6b' },
];

const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const colorFor = (key) => SWATCHES[hashOf(key) % SWATCHES.length];
const initials = (n) => { const p = (n || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'; };

function Logo({ slug, name, size = 22 }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (!icon || bad) {
    return <span className="pr-logo pr-logo--init" style={{ width: size, height: size }}>{(name || slug || '?')[0]?.toUpperCase()}</span>;
  }
  return (
    <span className="pr-logo" style={{ width: size, height: size }}>
      <img src={`https://api.iconify.design/logos:${icon}.svg`} alt="" loading="lazy" onError={() => setBad(true)} />
    </span>
  );
}

function Avatar({ name, size = 24 }) {
  const c = colorFor(name || '?');
  return (
    <span className="pr-avatar" style={{ width: size, height: size, background: `${c}1f`, color: c, borderColor: `${c}55` }}>
      {initials(name)}
    </span>
  );
}


export default function ProductsPage({ workspaceId }) {
  const [products, setProducts] = useState(null);   // null until loaded from the backend
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);          // {mode:'create'} | {mode:'edit', product}
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  // Load this workspace's products from the backend; re-fetch when the workspace changes.
  useEffect(() => {
    let alive = true;
    setProducts(null); setSelectedId(null); setError(null);
    listProducts()
      .then((ps) => { if (!alive) return; setProducts(ps); setSelectedId(ps[0]?.id || null); })
      .catch((e) => { if (!alive) return; setProducts([]); setError(e.message || 'Could not load products'); });
    return () => { alive = false; };
  }, [workspaceId]);

  const selected = useMemo(() => (products || []).find((p) => p.id === selectedId) || null, [products, selectedId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products || [];
    return (products || []).filter((p) => `${p.name} ${p.area} ${p.description}`.toLowerCase().includes(q));
  }, [products, search]);

  async function saveProduct(form) {
    setSaving(true); setError(null);
    try {
      if (modal?.mode === 'edit') {
        const updated = await updateProduct(modal.product.id, form);
        setProducts((ps) => (ps || []).map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
      } else {
        const created = await createProduct(form);   // starts unlinked; coverage is managed per integration
        setProducts((ps) => [created, ...(ps || [])]);
        setSelectedId(created.id);
        setTab('overview');
      }
      setModal(null);
    } catch (e) {
      setError(e.message || 'Could not save the product');
    } finally {
      setSaving(false);
    }
  }

  async function deleteProduct(id) {
    if (!(await confirmDialog('Its coverage and the data filed under it are removed from this workspace.', { title: 'Delete product?', confirmLabel: 'Delete', danger: true }))) return;
    const prev = products;
    setProducts((ps) => {
      const next = (ps || []).filter((p) => p.id !== id);
      if (id === selectedId) setSelectedId(next[0]?.id || null);
      return next;
    });
    try {
      await apiDeleteProduct(id);
    } catch (e) {
      setProducts(prev);   // revert on failure
      setError(e.message || 'Could not delete the product');
    }
  }

  if (!products) return <div className="pr-page"><div className="pr-rail-skel" /></div>;

  return (
    <div className="pr-page">
      {/* ── Left rail: product navigator ── */}
      <aside className="pr-rail">
        <div className="pr-rail-head">
          <span className="eyebrow eyebrow--dot pr-rail-eyebrow">Catalog</span>
          <div className="pr-rail-titlerow">
            <div className="pr-rail-titlewrap">
              <h1 className="pr-rail-title">Products</h1>
              <span className="pr-rail-count">{products.length}</span>
            </div>
            <button className="pr-iconbtn pr-iconbtn--accent" title="Add product" onClick={() => setModal({ mode: 'create' })}>
              <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
            </button>
          </div>
        </div>
        <div className="pr-rail-search">
          <svg className="ic pr-rail-search-ic" aria-hidden="true"><use href="#i-search" /></svg>
          <input className="pr-rail-search-input" placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {error && !modal && (
          <div className="pr-rail-empty" style={{ color: '#cf5a7a' }} role="alert">{error}</div>
        )}
        <div className="pr-rail-list">
          {filtered.map((p) => {
            const inits = p.initiatives?.length || 0;
            const st = PRODUCT_STATUS[p.status] || PRODUCT_STATUS.planning;
            const active = p.id === selectedId;
            return (
              <button key={p.id} className={`pr-rail-item${active ? ' pr-rail-item--active' : ''}`} onClick={() => { setSelectedId(p.id); setTab('overview'); }}>
                <span className="pr-rail-swatch" style={{ background: p.color }} />
                <span className="pr-rail-item-body">
                  <span className="pr-rail-item-namerow">
                    <span className="pr-rail-item-name">{p.name}</span>
                    <span className="pr-rail-item-statusdot" style={{ background: st.color }} title={st.label} />
                  </span>
                  <span className="pr-rail-item-meta">{p.area} · {inits} initiatives</span>
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && <div className="pr-rail-empty">No products match “{search}”.</div>}
        </div>
      </aside>

      {/* ── Right: product detail ── */}
      <main className="pr-main">
        {!selected ? (
          <div className="pr-blank">
            <div className="pr-blank-icon"><svg className="ic" aria-hidden="true"><use href="#i-grid" /></svg></div>
            <h2 className="pr-blank-title">No product selected</h2>
            <p className="pr-blank-sub">Create a product to start tracking its signals and initiatives.</p>
            <button className="pr-btn pr-btn--primary" onClick={() => setModal({ mode: 'create' })}>
              <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> Add product
            </button>
          </div>
        ) : (
          <ProductDetail
            product={selected}
            tab={tab}
            onTab={setTab}
            onEdit={() => setModal({ mode: 'edit', product: selected })}
            onDelete={() => deleteProduct(selected.id)}
          />
        )}
      </main>

      {modal && <ProductModal mode={modal.mode} initial={modal.product} busy={saving} error={error} onSave={saveProduct} onClose={() => setModal(null)} />}
    </div>
  );
}

// ── Product detail (header + tabs + tab body) ──────────────────────────────────
function ProductDetail({ product, tab, onTab, onEdit, onDelete }) {
  const st = PRODUCT_STATUS[product.status] || PRODUCT_STATUS.planning;
  const TABS = [
    { key: 'overview',    label: 'Overview',    icon: 'i-grid' },
    { key: 'signals',     label: 'Signals',     icon: 'i-bolt',  count: product.signals?.length },
    { key: 'web',         label: 'Web signals', icon: 'i-globe', count: product.web?.length },
    { key: 'initiatives', label: 'Initiatives', icon: 'i-rocket', count: product.initiatives?.length },
  ];
  return (
    <>
      <header className="pr-head">
        <div className="pr-head-row">
          <div className="pr-head-id">
            <span className="pr-head-badge" style={{ background: `${product.color}1f`, color: product.color, borderColor: `${product.color}55` }}>
              {initials(product.name)}
            </span>
            <div className="pr-head-text">
              <div className="pr-head-eyebrowrow">
                <span className="eyebrow">{product.area || 'Uncategorized'}</span>
                <span className="pr-status" style={{ background: `${st.color}1a`, color: st.color }}>
                  <span className="pr-status-dot" style={{ background: st.color }} />{st.label}
                </span>
              </div>
              <h2 className="pr-head-title">{product.name}</h2>
              <p className="pr-head-desc">{product.description || 'No description yet.'}</p>
            </div>
          </div>
          <div className="pr-head-actions">
            <button className="pr-btn" onClick={onEdit}><svg className="ic" aria-hidden="true"><use href="#i-edit" /></svg> Edit</button>
            <button className="pr-iconbtn pr-iconbtn--danger" title="Delete product" onClick={onDelete}>
              <svg className="ic" aria-hidden="true"><use href="#i-trash" /></svg>
            </button>
          </div>
        </div>
        <div className="pr-head-meta">
          <span className="pr-head-metaitem">
            <span className="pr-head-metalabel">Owner</span>
            <span className="pr-head-owner"><Avatar name={product.owner} size={18} /> {product.owner || 'Unassigned'}</span>
          </span>
          <span className="pr-head-metaitem">
            <span className="pr-head-metalabel">Signals</span>
            <span className="pr-head-metaval">{product.signals?.length || 0}</span>
          </span>
          <span className="pr-head-metaitem">
            <span className="pr-head-metalabel">Initiatives</span>
            <span className="pr-head-metaval">{product.initiatives?.length || 0}</span>
          </span>
        </div>
      </header>

      <nav className="pr-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key}
            className={`pr-tab${tab === t.key ? ' pr-tab--active' : ''}`} onClick={() => onTab(t.key)}>
            <svg className="ic" aria-hidden="true"><use href={`#${t.icon}`} /></svg>
            <span>{t.label}</span>
            {typeof t.count === 'number' && t.count > 0 && <span className="pr-tab-count">{t.count}</span>}
          </button>
        ))}
      </nav>

      <div className="pr-tab-body">
        {tab === 'overview'    && <OverviewTab product={product} onTab={onTab} />}
        {tab === 'signals'     && <SignalsTab product={product} />}
        {tab === 'web'         && <WebTab product={product} />}
        {tab === 'initiatives' && <InitiativesTab product={product} />}
      </div>
    </>
  );
}

// ── Overview ───────────────────────────────────────────────────────────────────
function OverviewTab({ product, onTab }) {
  const kpis = [
    { label: 'Internal signals', value: product.signals?.length || 0, hint: 'from connected tools', icon: 'i-bolt', tab: 'signals' },
    { label: 'Web signals', value: product.web?.length || 0, hint: 'external mentions', icon: 'i-globe', tab: 'web' },
    { label: 'Initiatives', value: product.initiatives?.length || 0, hint: 'in flight', icon: 'i-rocket', tab: 'initiatives' },
  ];
  return (
    <div className="pr-pad">
      <div className="pr-statband">
        <div className="pr-statband-rail">
          <span className="eyebrow eyebrow--dot pr-statband-eyebrow">Snapshot</span>
        </div>
        <div className="pr-kpis">
          {kpis.map((k) => (
            <button key={k.label} className="pr-kpi" onClick={() => onTab(k.tab)}>
              <span className="pr-kpi-top">
                <span className="pr-kpi-ic"><svg className="ic" aria-hidden="true"><use href={`#${k.icon}`} /></svg></span>
                <span className="pr-kpi-label">{k.label}</span>
              </span>
              <span className="pr-kpi-value">{k.value}</span>
              <span className="pr-kpi-hint">{k.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="pr-cols">
        <section className="pr-panel">
          <div className="pr-panel-head">
            <h3 className="pr-panel-title">Recent signals</h3>
            <button className="pr-link" onClick={() => onTab('signals')}>View all <svg className="ic" aria-hidden="true"><use href="#i-arrow-right" /></svg></button>
          </div>
          <div className="pr-panel-body">
            {(product.signals || []).slice(0, 4).map((s) => (
              <div key={s.id} className="pr-mini-sig">
                <Logo slug={s.slug} name={INT_NAME[s.slug]} size={20} />
                <div className="pr-mini-sig-body">
                  <div className="pr-mini-sig-title">{s.title}</div>
                  <div className="pr-mini-sig-meta">{INT_NAME[s.slug]} · {s.type} · {s.when}</div>
                </div>
              </div>
            ))}
            {(product.signals || []).length === 0 && <div className="pr-mini-empty">No signals yet.</div>}
          </div>
        </section>

        <section className="pr-panel">
          <div className="pr-panel-head">
            <h3 className="pr-panel-title">Active initiatives</h3>
            <button className="pr-link" onClick={() => onTab('initiatives')}>View all <svg className="ic" aria-hidden="true"><use href="#i-arrow-right" /></svg></button>
          </div>
          <div className="pr-panel-body">
            {(product.initiatives || []).slice(0, 4).map((i) => {
              const col = INIT_COLUMNS.find((c) => c.key === i.status) || INIT_COLUMNS[0];
              return (
                <div key={i.id} className="pr-mini-init">
                  <span className="pr-mini-init-dot" style={{ background: col.color }} />
                  <div className="pr-mini-init-body">
                    <div className="pr-mini-init-title">{i.title}</div>
                    <div className="pr-mini-init-meta">{col.label} · {i.owner} · due {i.due}</div>
                  </div>
                </div>
              );
            })}
            {(product.initiatives || []).length === 0 && <div className="pr-mini-empty">No initiatives yet.</div>}
          </div>
        </section>
      </div>
    </div>
  );
}

// ── Signals (internal) ────────────────────────────────────────────────────────────
function SignalsTab({ product }) {
  const [q, setQ] = useState('');
  const rows = (product.signals || []).filter((s) => `${s.title} ${INT_NAME[s.slug]} ${s.type}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="pr-pad">
      <div className="pr-section-intro">
        <div>
          <h3 className="pr-section-title">Internal signals</h3>
          <p className="pr-section-sub">Events, errors, tickets and records from this product’s connected integrations.</p>
        </div>
        <div className="pr-inline-search">
          <svg className="ic" aria-hidden="true"><use href="#i-search" /></svg>
          <input placeholder="Filter signals" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {(product.signals || []).length === 0 ? (
        <EmptyState icon="i-bolt" title="No signals yet"
          sub="Once this product has integration coverage, signals from those tools will collect here." />
      ) : (
        <div className="pr-table">
          <div className="pr-tr pr-tr--head">
            <div className="pr-th pr-c-src">Source</div>
            <div className="pr-th pr-c-sig">Signal</div>
            <div className="pr-th pr-c-type">Type</div>
            <div className="pr-th pr-c-when">When</div>
          </div>
          {rows.map((s) => (
            <div key={s.id} className="pr-tr">
              <div className="pr-td pr-c-src"><Logo slug={s.slug} name={INT_NAME[s.slug]} size={20} /> <span>{INT_NAME[s.slug]}</span></div>
              <div className="pr-td pr-c-sig">{s.title}</div>
              <div className="pr-td pr-c-type"><span className="pr-typechip">{s.type}</span></div>
              <div className="pr-td pr-c-when">{s.when}</div>
            </div>
          ))}
          {rows.length === 0 && <div className="pr-mini-empty pr-pad-sm">No signals match “{q}”.</div>}
        </div>
      )}
    </div>
  );
}

// ── Web signals (external) ──────────────────────────────────────────────────────
const SENTIMENT = {
  positive: { label: 'Positive', color: '#2f9e6b' },
  neutral:  { label: 'Neutral',  color: '#8a8478' },
  negative: { label: 'Negative', color: '#cf5a7a' },
};
function WebTab({ product }) {
  return (
    <div className="pr-pad">
      <div className="pr-section-intro">
        <div>
          <h3 className="pr-section-title">External web signals</h3>
          <p className="pr-section-sub">Mentions from the open web — reviews, forums and social — captured by the scraper.</p>
        </div>
        <button className="pr-btn"><svg className="ic" aria-hidden="true"><use href="#i-globe" /></svg> Scrape the web</button>
      </div>

      {(product.web || []).length === 0 ? (
        <EmptyState icon="i-globe" title="No web signals yet"
          sub="Run a web scrape for this product to capture what people are saying about it online." />
      ) : (
        <div className="pr-webgrid">
          {product.web.map((w) => {
            const sent = SENTIMENT[w.sentiment] || SENTIMENT.neutral;
            return (
              <div key={w.id} className="pr-web">
                <div className="pr-web-top">
                  <span className="pr-web-fav"><img src={`https://www.google.com/s2/favicons?domain=${w.domain}&sz=64`} alt="" loading="lazy" /></span>
                  <span className="pr-web-domain">{w.domain}</span>
                  <span className="pr-web-sent" style={{ background: `${sent.color}1a`, color: sent.color }}>{sent.label}</span>
                </div>
                <div className="pr-web-title">{w.title}</div>
                <div className="pr-web-foot">
                  <span className="pr-web-date">{w.date}</span>
                  <svg className="ic pr-web-ext" aria-hidden="true"><use href="#i-external" /></svg>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Initiatives — the REAL initiatives generated from investigations for this product ──
function InitiativesTab({ product }) {
  const [items, setItems] = useState(null);   // null = loading
  useEffect(() => {
    let live = true;
    setItems(null);
    listInitiatives(product.id)
      .then((r) => { if (live) setItems((r.items || []).filter((it) => !it.archived)); })
      .catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [product.id]);

  return (
    <div className="pr-pad">
      <div className="pr-section-intro">
        <div>
          <h3 className="pr-section-title">Initiatives</h3>
          <p className="pr-section-sub">Initiatives generated from investigations run for this product.</p>
        </div>
      </div>
      {items === null ? (
        <div className="pr-panel-body">{[...Array(3)].map((_, i) => <div key={i} className="pr-rail-skel" style={{ height: 44, marginBottom: 8 }} />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon="i-rocket" title="No initiatives yet"
          sub="Run an investigation for this product in chat, then click “Generate initiative” to create one here." />
      ) : (
        <div className="pr-panel-body">
          {items.map((it) => {
            const st = INITIATIVE_STAGE[it.stage] || INITIATIVE_STAGE.discovered;
            return (
              <div key={it.id} className="pr-mini-init">
                <span className="pr-mini-init-dot" style={{ background: st.color }} />
                <div className="pr-mini-init-body">
                  <div className="pr-mini-init-title">{it.name}</div>
                  <div className="pr-mini-init-meta">{st.label} · {it.signals} signals · {it.confidence_pct}% · {it.owner?.name || 'Unassigned'} · {it.impact} impact</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EmptyState({ icon, title, sub }) {
  return (
    <div className="pr-empty">
      <div className="pr-empty-ic"><svg className="ic" aria-hidden="true"><use href={`#${icon}`} /></svg></div>
      <div className="pr-empty-title">{title}</div>
      <div className="pr-empty-sub">{sub}</div>
    </div>
  );
}

// ── Add / edit product modal ────────────────────────────────────────────────────
function ProductModal({ mode, initial, busy, error, onSave, onClose }) {
  const [name, setName] = useState(initial?.name || '');
  const [area, setArea] = useState(initial?.area || '');
  const [owner, setOwner] = useState(initial?.owner || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [status, setStatus] = useState(initial?.status || 'planning');
  const [color, setColor] = useState(initial?.color || SWATCHES[0]);
  const nameRef = useRef(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), area: area.trim(), owner: owner.trim(), description: description.trim(), status, color });
  };

  return (
    <div className="pr-modal-overlay" onClick={onClose} role="presentation">
      <div className="pr-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={mode === 'edit' ? 'Edit product' : 'Add product'}>
        <div className="pr-modal-head">
          <h3 className="pr-modal-title">{mode === 'edit' ? 'Edit product' : 'New product'}</h3>
          <button className="pr-iconbtn" onClick={onClose} aria-label="Close"><svg className="ic" aria-hidden="true"><use href="#i-x" /></svg></button>
        </div>
        <form className="pr-modal-body" onSubmit={submit}>
          <label className="pr-field">
            <span className="pr-field-label">Product name</span>
            <input ref={nameRef} className="pr-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Checkout & Payments" />
          </label>
          <div className="pr-field-row">
            <label className="pr-field">
              <span className="pr-field-label">Area</span>
              <input className="pr-input" value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Commerce" />
            </label>
            <label className="pr-field">
              <span className="pr-field-label">Owner</span>
              <input className="pr-input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Arya Mahadik" />
            </label>
          </div>
          <label className="pr-field">
            <span className="pr-field-label">Description</span>
            <textarea className="pr-input pr-textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this product?" />
          </label>
          <div className="pr-field-row">
            <label className="pr-field">
              <span className="pr-field-label">Status</span>
              <div className="pr-select-wrap">
                <select className="pr-input pr-select" value={status} onChange={(e) => setStatus(e.target.value)}>
                  {Object.entries(PRODUCT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <svg className="ic pr-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
              </div>
            </label>
            <div className="pr-field">
              <span className="pr-field-label">Color</span>
              <div className="pr-swatches">
                {SWATCHES.map((c) => (
                  <button type="button" key={c} className={`pr-swatch${color === c ? ' pr-swatch--on' : ''}`}
                    style={{ background: c }} onClick={() => setColor(c)} aria-label={`Color ${c}`}>
                    {color === c && <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m20 6-11 11-5-5" /></svg>}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {error && <div className="pr-modal-error" style={{ color: '#cf5a7a', fontSize: 13, padding: '0 2px' }} role="alert">{error}</div>}
          <div className="pr-modal-foot">
            <button type="button" className="pr-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="pr-btn pr-btn--primary" disabled={!name.trim() || busy}>
              {busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
