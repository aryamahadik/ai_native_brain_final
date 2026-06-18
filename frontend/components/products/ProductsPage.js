'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import './products.css';

/*
  Products — a PM workspace for the products of the company.
  Add a product, then everything orbits it:
    · Coverage      — which of the 18 integrations feed this product
    · Signals       — the internal signals (from connected tools) about it
    · Web signals   — external/scraped mentions from the open web
    · Initiatives   — the work shipping against it (a light board)

  UI-only for now. Data lives in component state (seeded + persisted to
  localStorage per workspace) so the platform looks fully built; the real
  wiring (coverage → KG, signals → atmos, web → scraper, initiatives → store)
  drops in later behind these same shapes. Whole-screen master-detail layout —
  deliberately NOT a centered chat column.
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
const uid = () => `p_${Math.random().toString(36).slice(2, 9)}`;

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

// ── Seed data — realistic so the platform reads as built (replaced by real wiring later). ──
function seedProducts() {
  return [
    {
      id: uid(), name: 'Checkout & Payments', area: 'Commerce', color: '#1863dc', status: 'active',
      owner: 'Arya Mahadik',
      description: 'The end-to-end purchase flow — cart, promo codes, payment and post-purchase.',
      coverage: ['stripe', 'mixpanel', 'amplitude', 'sentry', 'zendesk', 'jira', 'posthog'],
      signals: [
        { id: 's1', slug: 'sentry', title: 'PromoValidationError spike in checkout-service', type: 'error', when: '2h ago' },
        { id: 's2', slug: 'stripe', title: 'Failed charge: card_declined on a SAVE20 order', type: 'charge.failed', when: '3h ago' },
        { id: 's3', slug: 'mixpanel', title: 'Purchase events down 18% day-over-day', type: 'event', when: '5h ago' },
        { id: 's4', slug: 'zendesk', title: 'Ticket: “promo code won’t apply at checkout”', type: 'ticket', when: '6h ago' },
        { id: 's5', slug: 'jira', title: 'AT-355 — promo-code validation regression', type: 'issue', when: '1d ago' },
      ],
      web: [
        { id: 'w1', domain: 'reddit.com', title: 'Anyone else getting an error using promo codes on checkout?', sentiment: 'negative', date: 'Jun 16' },
        { id: 'w2', domain: 'trustpilot.com', title: 'Tried to redeem a discount, payment failed twice', sentiment: 'negative', date: 'Jun 15' },
        { id: 'w3', domain: 'x.com', title: 'Love the new one-tap checkout, so much faster', sentiment: 'positive', date: 'Jun 14' },
      ],
      initiatives: [
        { id: 'i1', title: 'Fix promo-code validation', status: 'in_progress', owner: 'Arya Mahadik', due: 'Jun 24', signals: 7 },
        { id: 'i2', title: 'Checkout funnel revamp', status: 'planned', owner: 'Mara Liu', due: 'Jul 02', signals: 3 },
        { id: 'i3', title: 'One-tap Apple Pay', status: 'shipped', owner: 'Devin Park', due: 'May 30', signals: 5 },
      ],
    },
    {
      id: uid(), name: 'Mobile App', area: 'Apps', color: '#5b6ee1', status: 'active',
      owner: 'Mara Liu',
      description: 'iOS & Android client — onboarding, navigation, push and offline.',
      coverage: ['amplitude', 'sentry', 'posthog', 'github', 'linear', 'slack'],
      signals: [
        { id: 's1', slug: 'sentry', title: 'NullPointer on Android cold-start (v4.2)', type: 'error', when: '4h ago' },
        { id: 's2', slug: 'amplitude', title: 'Onboarding completion up 6% after v4.2', type: 'event', when: '1d ago' },
        { id: 's3', slug: 'linear', title: 'MOB-118 — push notifications not arriving', type: 'issue', when: '2d ago' },
      ],
      web: [
        { id: 'w1', domain: 'apps.apple.com', title: '★★☆☆☆ App keeps crashing on launch since the update', sentiment: 'negative', date: 'Jun 13' },
        { id: 'w2', domain: 'play.google.com', title: '★★★★★ New onboarding is clean and quick', sentiment: 'positive', date: 'Jun 12' },
      ],
      initiatives: [
        { id: 'i1', title: 'Crash-free sessions to 99.5%', status: 'in_progress', owner: 'Devin Park', due: 'Jun 28', signals: 4 },
        { id: 'i2', title: 'Offline mode v1', status: 'planned', owner: 'Mara Liu', due: 'Jul 15', signals: 1 },
      ],
    },
    {
      id: uid(), name: 'Billing Portal', area: 'Revenue', color: '#0e8a9b', status: 'planning',
      owner: 'Devin Park',
      description: 'Self-serve plans, invoices and subscription management.',
      coverage: ['stripe', 'zendesk', 'intercom', 'notion'],
      signals: [
        { id: 's1', slug: 'stripe', title: 'Subscription churn flagged on the Pro plan', type: 'subscription', when: '8h ago' },
        { id: 's2', slug: 'intercom', title: 'Conversation: “how do I download my invoice?”', type: 'conversation', when: '1d ago' },
      ],
      web: [],
      initiatives: [
        { id: 'i1', title: 'Invoice PDF export', status: 'planned', owner: 'Devin Park', due: 'Jul 10', signals: 2 },
      ],
    },
  ];
}

export default function ProductsPage({ workspaceId }) {
  const storeKey = `atmos_products_${workspaceId || 'default'}`;
  const [products, setProducts] = useState(null);   // null until hydrated
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);          // {mode:'create'} | {mode:'edit', product}

  // Hydrate from localStorage (per workspace), else seed.
  useEffect(() => {
    let init;
    try {
      const raw = localStorage.getItem(storeKey);
      init = raw ? JSON.parse(raw) : null;
    } catch { init = null; }
    if (!init || !Array.isArray(init) || init.length === 0) init = seedProducts();
    setProducts(init);
    setSelectedId(init[0]?.id || null);
  }, [storeKey]);

  // Persist on change.
  useEffect(() => {
    if (!products) return;
    try { localStorage.setItem(storeKey, JSON.stringify(products)); } catch { /* ignore */ }
  }, [products, storeKey]);

  const update = useCallback((id, patch) => {
    setProducts((ps) => ps.map((p) => (p.id === id ? { ...p, ...(typeof patch === 'function' ? patch(p) : patch) } : p)));
  }, []);

  const selected = useMemo(() => (products || []).find((p) => p.id === selectedId) || null, [products, selectedId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products || [];
    return (products || []).filter((p) => `${p.name} ${p.area} ${p.description}`.toLowerCase().includes(q));
  }, [products, search]);

  function saveProduct(form) {
    if (modal?.mode === 'edit') {
      update(modal.product.id, { name: form.name, area: form.area, description: form.description, owner: form.owner, color: form.color, status: form.status });
    } else {
      const p = {
        id: uid(), name: form.name, area: form.area, description: form.description,
        owner: form.owner, color: form.color, status: form.status || 'planning',
        coverage: [], signals: [], web: [], initiatives: [],
      };
      setProducts((ps) => [p, ...(ps || [])]);
      setSelectedId(p.id);
      setTab('coverage');
    }
    setModal(null);
  }

  function deleteProduct(id) {
    if (!window.confirm('Delete this product? Its coverage, signals and initiatives view will be removed.')) return;
    setProducts((ps) => {
      const next = ps.filter((p) => p.id !== id);
      if (id === selectedId) setSelectedId(next[0]?.id || null);
      return next;
    });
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
        <div className="pr-rail-list">
          {filtered.map((p) => {
            const cov = p.coverage?.length || 0;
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
                  <span className="pr-rail-item-meta">{p.area} · {cov} integrations · {inits} initiatives</span>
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
            <p className="pr-blank-sub">Create a product to start mapping its coverage, signals and initiatives.</p>
            <button className="pr-btn pr-btn--primary" onClick={() => setModal({ mode: 'create' })}>
              <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> Add product
            </button>
          </div>
        ) : (
          <ProductDetail
            product={selected}
            tab={tab}
            onTab={setTab}
            onUpdate={(patch) => update(selected.id, patch)}
            onEdit={() => setModal({ mode: 'edit', product: selected })}
            onDelete={() => deleteProduct(selected.id)}
          />
        )}
      </main>

      {modal && <ProductModal mode={modal.mode} initial={modal.product} onSave={saveProduct} onClose={() => setModal(null)} />}
    </div>
  );
}

// ── Product detail (header + tabs + tab body) ──────────────────────────────────
function ProductDetail({ product, tab, onTab, onUpdate, onEdit, onDelete }) {
  const st = PRODUCT_STATUS[product.status] || PRODUCT_STATUS.planning;
  const TABS = [
    { key: 'overview',    label: 'Overview',    icon: 'i-grid' },
    { key: 'coverage',    label: 'Coverage',    icon: 'i-link',  count: product.coverage?.length },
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
            <span className="pr-head-metalabel">Coverage</span>
            <span className="pr-head-metaval">{product.coverage?.length || 0}<span className="pr-head-metasub">/{INTEGRATIONS.length}</span></span>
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
        {tab === 'coverage'    && <CoverageTab product={product} onUpdate={onUpdate} />}
        {tab === 'signals'     && <SignalsTab product={product} />}
        {tab === 'web'         && <WebTab product={product} />}
        {tab === 'initiatives' && <InitiativesTab product={product} onUpdate={onUpdate} />}
      </div>
    </>
  );
}

// ── Overview ───────────────────────────────────────────────────────────────────
function OverviewTab({ product, onTab }) {
  const cov = product.coverage?.length || 0;
  const pct = Math.round((cov / INTEGRATIONS.length) * 100);
  const kpis = [
    { label: 'Coverage', value: `${cov}/${INTEGRATIONS.length}`, hint: `${pct}% of integrations`, icon: 'i-link', tab: 'coverage' },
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

        <section className="pr-panel">
          <div className="pr-panel-head">
            <h3 className="pr-panel-title">Coverage</h3>
            <button className="pr-link" onClick={() => onTab('coverage')}>Manage <svg className="ic" aria-hidden="true"><use href="#i-arrow-right" /></svg></button>
          </div>
          <div className="pr-panel-body">
            <div className="pr-cov-ringrow">
              <Ring pct={pct} color={product.color} />
              <div className="pr-cov-ringtext">
                <div className="pr-cov-ringnum">{cov} <span>of {INTEGRATIONS.length}</span></div>
                <div className="pr-cov-ringlbl">integrations feeding this product</div>
              </div>
            </div>
            <div className="pr-cov-chips">
              {(product.coverage || []).slice(0, 10).map((s) => (
                <span key={s} className="pr-cov-chip"><Logo slug={s} name={INT_NAME[s]} size={16} /> {INT_NAME[s]}</span>
              ))}
              {cov === 0 && <span className="pr-mini-empty">No integrations linked yet.</span>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Ring({ pct, color }) {
  const r = 26, c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return (
    <svg className="pr-ring" viewBox="0 0 64 64" width="64" height="64">
      <circle cx="32" cy="32" r={r} fill="none" stroke="var(--hairline)" strokeWidth="7" />
      <circle cx="32" cy="32" r={r} fill="none" stroke={color || 'var(--accent)'} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={off} transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle" className="pr-ring-pct">{pct}%</text>
    </svg>
  );
}

// ── Coverage ────────────────────────────────────────────────────────────────────
function CoverageTab({ product, onUpdate }) {
  const linked = new Set(product.coverage || []);
  const toggle = (slug) => {
    onUpdate((p) => {
      const set = new Set(p.coverage || []);
      if (set.has(slug)) set.delete(slug); else set.add(slug);
      return { coverage: [...set] };
    });
  };
  const cov = linked.size;
  const pct = Math.round((cov / INTEGRATIONS.length) * 100);
  return (
    <div className="pr-pad">
      <div className="pr-section-intro">
        <div>
          <h3 className="pr-section-title">Integration coverage</h3>
          <p className="pr-section-sub">Pick the tools whose data should feed this product. Linked integrations contribute signals, the knowledge graph and metrics.</p>
        </div>
        <div className="pr-cov-summary">
          <Ring pct={pct} color={product.color} />
          <div><b>{cov}</b> of {INTEGRATIONS.length} linked</div>
        </div>
      </div>
      <div className="pr-intgrid">
        {INTEGRATIONS.map((it) => {
          const on = linked.has(it.slug);
          return (
            <button key={it.slug} className={`pr-int${on ? ' pr-int--on' : ''}`} onClick={() => toggle(it.slug)}
              style={on ? { borderColor: `${product.color}66`, background: `${product.color}0f` } : undefined}>
              <Logo slug={it.slug} name={it.name} size={26} />
              <span className="pr-int-name">{it.name}</span>
              <span className={`pr-int-state${on ? ' pr-int-state--on' : ''}`} style={on ? { color: product.color } : undefined}>
                {on ? (
                  <><svg className="ic" aria-hidden="true"><use href="#i-check" /></svg> Linked</>
                ) : (
                  <><svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> Link</>
                )}
              </span>
            </button>
          );
        })}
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

// ── Initiatives (light board) ──────────────────────────────────────────────────
function InitiativesTab({ product, onUpdate }) {
  const [adding, setAdding] = useState(null);   // column key being added to
  const [draft, setDraft] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { if (adding) inputRef.current?.focus(); }, [adding]);

  const add = (status) => {
    const title = draft.trim();
    if (!title) { setAdding(null); setDraft(''); return; }
    onUpdate((p) => ({
      initiatives: [...(p.initiatives || []), { id: `i_${Math.random().toString(36).slice(2, 8)}`, title, status, owner: product.owner || 'Unassigned', due: '—', signals: 0 }],
    }));
    setDraft(''); setAdding(null);
  };
  const remove = (id) => onUpdate((p) => ({ initiatives: (p.initiatives || []).filter((i) => i.id !== id) }));
  const move = (id, status) => onUpdate((p) => ({ initiatives: (p.initiatives || []).map((i) => (i.id === id ? { ...i, status } : i)) }));

  return (
    <div className="pr-pad">
      <div className="pr-section-intro">
        <div>
          <h3 className="pr-section-title">Initiatives</h3>
          <p className="pr-section-sub">The work shipping against this product, grouped by stage.</p>
        </div>
      </div>
      <div className="pr-board">
        {INIT_COLUMNS.map((col) => {
          const items = (product.initiatives || []).filter((i) => i.status === col.key);
          const nextStatus = INIT_COLUMNS[(INIT_COLUMNS.findIndex((c) => c.key === col.key) + 1) % INIT_COLUMNS.length].key;
          return (
            <div className="pr-col" key={col.key}>
              <div className="pr-col-head">
                <span className="pr-col-dot" style={{ background: col.color }} />
                <span className="pr-col-name">{col.label}</span>
                <span className="pr-col-count">{items.length}</span>
                <button className="pr-col-add" title="Add initiative" onClick={() => { setAdding(col.key); setDraft(''); }}>
                  <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
                </button>
              </div>
              <div className="pr-cards">
                {adding === col.key && (
                  <div className="pr-initcard pr-initcard--add">
                    <input ref={inputRef} className="pr-init-input" placeholder="Initiative title…" value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') add(col.key); if (e.key === 'Escape') { setAdding(null); setDraft(''); } }}
                      onBlur={() => add(col.key)} />
                  </div>
                )}
                {items.map((i) => (
                  <div className="pr-initcard" key={i.id}>
                    <div className="pr-initcard-top">
                      <span className="pr-initcard-title">{i.title}</span>
                      <button className="pr-initcard-x" title="Remove" onClick={() => remove(i.id)}>
                        <svg className="ic" aria-hidden="true"><use href="#i-x" /></svg>
                      </button>
                    </div>
                    <div className="pr-initcard-foot">
                      <span className="pr-initcard-owner"><Avatar name={i.owner} size={18} /> {i.owner}</span>
                      {i.signals > 0 && <span className="pr-initcard-sig"><svg className="ic" aria-hidden="true"><use href="#i-bolt" /></svg> {i.signals}</span>}
                      {i.due && i.due !== '—' && <span className="pr-initcard-due">due {i.due}</span>}
                    </div>
                    <button className="pr-initcard-move" onClick={() => move(i.id, nextStatus)}>
                      Move to {INIT_COLUMNS.find((c) => c.key === nextStatus).label} <svg className="ic" aria-hidden="true"><use href="#i-arrow-right" /></svg>
                    </button>
                  </div>
                ))}
                {items.length === 0 && adding !== col.key && <div className="pr-col-empty">Nothing here yet.</div>}
              </div>
            </div>
          );
        })}
      </div>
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
function ProductModal({ mode, initial, onSave, onClose }) {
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
          <div className="pr-modal-foot">
            <button type="button" className="pr-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="pr-btn pr-btn--primary" disabled={!name.trim()}>
              {mode === 'edit' ? 'Save changes' : 'Create product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
