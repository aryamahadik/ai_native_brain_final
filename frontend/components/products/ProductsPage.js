'use client';

/* ============================================================================
   PRODUCTS — the portfolio, mapped 1:1 from the app-2 prototype design.
   ----------------------------------------------------------------------------
   GRID (default): "CATALOG · Products · N products · M active initiatives" +
   art TILES — generative art top half, name + PRD-code + area, health chip,
   owner avatar and per-product initiative stats on the bottom half.
   Click a tile → full-page DETAIL: "← All products", `PRODUCT · PRD-N`, the
   product name, health · owner, description, a "New initiative" button, and
   TWO tabs — Overview (banner art + Active initiatives / Captured signals /
   Avg confidence / Decision-ready KPIs + the initiatives table) and Settings
   (General · Signal sources · Members · Danger zone). The per-product
   WORKFLOWS editor lives in the main Settings hub (Settings → Workspace →
   Workflows — components/products/WorkflowsEditor.js).

   Everything is REAL: products CRUD via /api/products (incl. the `health`
   field), stats + the table from the product's real initiatives
   (listInitiatives), members from /api/team, sources from the product's
   integrations coverage map.
   ========================================================================== */

import { useState, useEffect, useMemo, useRef } from 'react';
import { listProducts, createProduct, updateProduct, deleteProduct as apiDeleteProduct } from '@/lib/productsApi';
import { listInitiatives } from '@/lib/initiativesApi';
import { teamApi } from '@/lib/teamApi';
import './products.css';
import { confirmDialog } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Avatar as RealAvatar } from '@/lib/avatars';

// Initiative pipeline stages (mirrors the Initiatives section) — order = the ladder.
const INITIATIVE_STAGE = {
  discovered: { label: 'Discovered', color: '#5b6ee1' },
  measured:   { label: 'Measured',   color: '#0e8a9b' },
  validated:  { label: 'Validated',  color: '#7a5bd8' },
  decided:    { label: 'Decided',    color: '#9b5bb0' },
  acting:     { label: 'Acting',     color: '#b8862f' },
  launched:   { label: 'Launched',   color: '#2f9e6b' },
};
const STAGE_ORDER = Object.keys(INITIATIVE_STAGE);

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
const HEALTH = {
  healthy: { label: 'healthy', color: '#2f9e6b' },
  at_risk: { label: 'at risk', color: '#b8862f' },
};
const PRODUCT_STATUS = {
  active:   { label: 'Active' },
  planning: { label: 'Planning' },
  paused:   { label: 'Paused' },
};

const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const pad2 = (n) => String(n).padStart(2, '0');
const fmtSig = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const roleLabel = (r) => (r ? r.charAt(0).toUpperCase() + r.slice(1) : 'Member');
const confPct = (it) => (it.confidence_pct != null ? it.confidence_pct : Math.round((it.confidence || 0) * 100));
const healthOf = (p) => HEALTH[p.health] || HEALTH.healthy;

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

function Avatar({ name, avatar, size = 24 }) {
  return <RealAvatar id={avatar} seed={name || '?'} size={size} rounded title={name} style={{ borderRadius: '50%' }} />;
}

function HealthChip({ product }) {
  const h = healthOf(product);
  return <span className="pr-health"><span className="pr-health-dot" style={{ background: h.color }} />{h.label}</span>;
}

/* ── Generative tile art — deterministic isometric black-&-orange illustrations that mirror the
      Atmosphor prototype exactly: funnel · beam+vial · puck · globe · cubes+trend · heat-diamond.
      One `kind` (0-5) per product, assigned by catalog order (PRO-1 = funnel …). Fill/stroke are
      CSS vars so the art tracks light/dark. viewBox 300×200, centered (meet). ── */
// shared SVG paint (CSS vars → theme-aware)
const A = {
  ink:   { fill: 'var(--pr-ink)' },
  ink2:  { fill: 'var(--pr-ink)', opacity: 0.82 },
  ink3:  { fill: 'var(--pr-ink)', opacity: 0.6 },
  face:  { fill: 'var(--pr-face)', stroke: 'var(--pr-ink)', strokeOpacity: 0.55, strokeWidth: 1 },
  dot:   { fill: 'var(--pr-faint)' },
  or:    { fill: 'var(--pr-orange)' },
  orS:   { fill: 'none', stroke: 'var(--pr-orange)', strokeLinecap: 'round', strokeLinejoin: 'round' },
  inkS:  { fill: 'none', stroke: 'var(--pr-ink)', strokeLinecap: 'round', strokeOpacity: 0.5 },
};
// deterministic little PRNG for the funnel scatter
function lcg(seed) { let s = (seed || 1) >>> 0; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }
// iso cuboid → three visible face polygons (top/left/right) given the front-bottom corner
const RX = [0.9, 0.42]; const RY = [-0.9, 0.42];
function isoBox(px, py, w, d, h) {
  const F = [px, py], R = [px + w * RX[0], py + w * RX[1]];
  const B = [R[0] + d * RY[0], R[1] + d * RY[1]], L = [px + d * RY[0], py + d * RY[1]];
  const up = (p) => [p[0], p[1] - h];
  const j = (a) => a.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  return { top: j([up(F), up(R), up(B), up(L)]), right: j([F, R, up(R), up(F)]), left: j([F, L, up(L), up(F)]) };
}

function ProductArt({ product, kind, banner = false }) {
  const k = (kind == null ? hashOf(product.id || product.name) % 6 : kind);
  const els = [];
  const push = (i, tag, props) => els.push({ tag, key: i, props });

  if (k === 0) {                                   // ── funnel (Checkout) ──
    push('ft', 'polygon', { points: '150,30 224,66 150,102 76,66', style: A.face });
    const rnd = lcg(hashOf(product.id || product.name || 'f'));
    for (let i = 0; i < 15; i++) {
      let u, v, g = 0; do { u = rnd() * 2 - 1; v = rnd() * 2 - 1; g++; } while (Math.abs(u) + Math.abs(v) > 0.9 && g < 8);
      push(`d${i}`, 'circle', { cx: 150 + u * 66, cy: 66 + v * 30, r: 1.7, style: A.dot });
    }
    push('fl', 'polygon', { points: '76,66 150,102 150,158', style: A.ink });
    push('fr', 'polygon', { points: '224,66 150,102 150,158', style: A.ink2 });
    push('ol', 'line', { x1: 150, y1: 150, x2: 150, y2: 179, style: { ...A.orS, strokeWidth: 2.4 } });
    push('on', 'rect', { x: 145, y: 178, width: 10, height: 10, rx: 2, transform: 'rotate(45 150 183)', style: A.or });
    push('ob', 'line', { x1: 62, y1: 186, x2: 238, y2: 186, style: { ...A.orS, strokeWidth: 1.4, strokeDasharray: '2 5', opacity: 0.5 } });
  } else if (k === 1) {                            // ── beam + vial (Onboarding) ──
    const b = isoBox(52, 122, 118, 30, 22);
    push('bt', 'polygon', { points: b.top, style: A.ink3 });
    push('bl', 'polygon', { points: b.left, style: A.ink });
    push('br', 'polygon', { points: b.right, style: A.ink2 });
    push('pl', 'line', { x1: 62, y1: 106, x2: 62, y2: 82, style: { ...A.orS, strokeWidth: 2 } });
    push('pf', 'polygon', { points: '62,82 78,88 62,94', style: A.or });
    push('vo', 'path', { d: 'M228 68 L228 138 Q228 150 239 150 Q250 150 250 138 L250 68', style: { ...A.inkS, strokeWidth: 2, strokeOpacity: 0.6 } });
    push('vr', 'line', { x1: 224, y1: 68, x2: 254, y2: 68, style: { ...A.inkS, strokeWidth: 2, strokeOpacity: 0.6 } });
    push('vf', 'path', { d: 'M230 110 L230 138 Q230 148 239 148 Q248 148 248 138 L248 110 Z', style: A.or });
    push('vm', 'ellipse', { cx: 239, cy: 110, rx: 9, ry: 2.6, style: { fill: 'var(--pr-orange)', opacity: 0.7 } });
  } else if (k === 2) {                            // ── puck (Billing) ──
    const cx = 150, ty = 100, by = 116, rx = 36, ry = 13;
    push('sh', 'ellipse', { cx, cy: 150, rx: 46, ry: 8, style: { fill: 'var(--pr-ink)', opacity: 0.07 } });
    push('pb', 'ellipse', { cx, cy: by, rx, ry, style: { fill: 'var(--pr-orange)', opacity: 0.55 } });
    push('ps', 'path', { d: `M${cx - rx} ${ty} L${cx - rx} ${by} A${rx} ${ry} 0 0 0 ${cx + rx} ${by} L${cx + rx} ${ty} Z`, style: { fill: 'var(--pr-orange)', opacity: 0.82 } });
    push('pt', 'ellipse', { cx, cy: ty, rx, ry, style: A.or });
    push('ph', 'ellipse', { cx: cx - 8, cy: ty - 2, rx: rx * 0.5, ry: ry * 0.4, style: { fill: '#fff', opacity: 0.2 } });
  } else if (k === 3) {                            // ── globe (Mobile App) ──
    const cx = 150, cy = 100, R = 60;
    push('g', 'circle', { cx, cy, r: R, style: { ...A.inkS, strokeWidth: 1.4, strokeOpacity: 0.55 } });
    [18, 38, 54].forEach((rx, i) => push(`m${i}`, 'ellipse', { cx, cy, rx, ry: R, style: { ...A.inkS, strokeWidth: 1, strokeOpacity: 0.36 } }));
    push('ax', 'line', { x1: cx, y1: cy - R, x2: cx, y2: cy + R, style: { ...A.inkS, strokeWidth: 1, strokeOpacity: 0.3 } });
    [[0, R, 13], [-27, 52, 10], [27, 52, 10], [-47, 33, 7], [47, 33, 7]].forEach(([dy, rx, ry], i) =>
      push(`l${i}`, 'ellipse', { cx, cy: cy + dy, rx, ry, style: { ...A.inkS, strokeWidth: 1, strokeOpacity: 0.36 } }));
    push('or', 'circle', { cx: 185, cy: 76, r: 8, style: { fill: 'none', stroke: 'var(--pr-orange)', strokeOpacity: 0.45, strokeWidth: 1.5 } });
    push('od', 'circle', { cx: 185, cy: 76, r: 4.5, style: A.or });
  } else if (k === 4) {                            // ── cubes + trend (Cart API) ──
    push('base', 'line', { x1: 34, y1: 164, x2: 266, y2: 164, style: { stroke: 'var(--pr-orange)', opacity: 0.32, strokeWidth: 1.4, strokeDasharray: '2 5' } });
    const hs = [26, 32, 30, 40, 46];
    for (let i = 0; i < 5; i++) {
      const b = isoBox(48 + i * 46, 160, 20, 16, hs[i]);
      push(`bl${i}`, 'polygon', { points: b.left, style: A.ink });
      push(`br${i}`, 'polygon', { points: b.right, style: A.ink2 });
      push(`bt${i}`, 'polygon', { points: b.top, style: A.ink3 });
    }
    push('tl', 'polyline', { points: '52,150 98,140 144,130 190,110 240,84', style: { ...A.orS, strokeWidth: 2.6 } });
    push('te', 'circle', { cx: 240, cy: 84, r: 4.6, style: A.or });
  } else {                                          // ── heat diamond (Analytics) ──
    const S = 22, ox = 150, oy = 44, GX = [0.9, 0.5], GY = [-0.9, 0.5], n = 6;
    const pt = (i, j) => `${(ox + i * GX[0] * S + j * GY[0] * S).toFixed(1)},${(oy + i * GX[1] * S + j * GY[1] * S).toFixed(1)}`;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const p = `${pt(i, j)} ${pt(i + 1, j)} ${pt(i + 1, j + 1)} ${pt(i, j + 1)}`;
      const noise = 0.5 + (hashOf(`${i}h${j}`) % 26) / 100;
      push(`c${i}-${j}`, 'polygon', { points: p, style: { fill: 'var(--pr-ink)', opacity: noise, stroke: 'var(--pr-art)', strokeWidth: 1 } });
      const heat = Math.max(0, 1 - Math.hypot(i + 0.5 - 3, j + 0.5 - 3) / 2.4);
      if (heat > 0.12) push(`o${i}-${j}`, 'polygon', { points: p, style: { fill: 'var(--pr-orange)', opacity: heat, stroke: 'var(--pr-art)', strokeWidth: 1 } });
    }
  }

  return (
    <div className={banner ? 'pr-art pr-art--banner' : 'pr-art'} aria-hidden="true">
      <svg viewBox="0 0 300 200" preserveAspectRatio="xMidYMid meet">
        {els.map(({ tag: T, key, props }) => {
          const P = { key, ...props };
          if (T === 'circle') return <circle {...P} />;
          if (T === 'ellipse') return <ellipse {...P} />;
          if (T === 'rect') return <rect {...P} />;
          if (T === 'line') return <line {...P} />;
          if (T === 'polyline') return <polyline {...P} />;
          if (T === 'path') return <path {...P} />;
          return <polygon {...P} />;
        })}
      </svg>
    </div>
  );
}

export default function ProductsPage({ workspaceId, workspaceName, theme, onToggleTheme, onNavigate, onOpenInitiative }) {
  const [products, setProducts] = useState(null);    // null until loaded
  const [inits, setInits] = useState(null);          // ALL live initiatives (per-product stats)
  const [team, setTeam] = useState(null);            // workspace members (owner picker + Members pane)
  const [sel, setSel] = useState(null);              // selected product id → detail; null → grid
  const [tab, setTab] = useState('overview');
  const [modal, setModal] = useState(false);         // New-product modal
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState({ type: 'all' });  // catalog rail: all | health:<h> | owner:<name>

  useEffect(() => {
    let alive = true;
    setProducts(null); setInits(null); setSel(null); setError(null); setFilter({ type: 'all' });
    listProducts()
      .then((ps) => { if (alive) setProducts(ps); })
      .catch((e) => { if (!alive) return; setProducts([]); setError(e.message || 'Could not load products'); });
    listInitiatives()
      .then((r) => { if (alive) setInits((r.items || []).filter((it) => !it.archived)); })
      .catch(() => { if (alive) setInits([]); });
    teamApi.get()
      .then((d) => { if (alive) setTeam(d.members || []); })
      .catch(() => { if (alive) setTeam([]); });
    return () => { alive = false; };
  }, [workspaceId]);

  // Catalog order (oldest first) drives BOTH the stable PRO-N code AND the deterministic art kind
  // (PRO-1 → funnel, PRO-2 → beam+vial, …) so the grid renders exactly like the reference.
  const { codeById, artKindById } = useMemo(() => {
    const ordered = [...(products || [])].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const code = {}, art = {};
    ordered.forEach((p, i) => { code[p.id] = `PRO-${i + 1}`; art[p.id] = i % 6; });
    return { codeById: code, artKindById: art };
  }, [products]);

  // Per-product initiative stats (the tile footer + the Overview KPIs).
  const statsById = useMemo(() => {
    const m = {};
    (products || []).forEach((p) => { m[p.id] = { items: [], sig: 0, avg: 0, ready: 0 }; });
    (inits || []).forEach((it) => {
      const s = m[it.product_id]; if (!s) return;
      s.items.push(it); s.sig += it.signals || 0;
      if (confPct(it) >= 70) s.ready += 1;
    });
    Object.values(m).forEach((s) => { s.avg = s.items.length ? s.items.reduce((a, i) => a + confPct(i), 0) / s.items.length / 100 : 0; });
    return m;
  }, [products, inits]);

  // Owners rail — unique owners in catalog order, with their product counts + avatar.
  const owners = useMemo(() => {
    const ordered = [...(products || [])].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const map = new Map();
    ordered.forEach((p) => {
      const nm = (p.owner || '').trim(); if (!nm) return;
      const e = map.get(nm) || { name: nm, count: 0, avatar: null };
      e.count += 1;
      if (!e.avatar) { const m = (team || []).find((t) => (t.name || '').trim().toLowerCase() === nm.toLowerCase()); e.avatar = m ? m.avatar : null; }
      map.set(nm, e);
    });
    return [...map.values()];
  }, [products, team]);

  const healthyCount = (products || []).filter((p) => (p.health || 'healthy') === 'healthy').length;
  const atRiskCount = (products || []).filter((p) => (p.health || 'healthy') === 'at_risk').length;

  const shown = useMemo(() => {
    const list = products || [];
    if (filter.type === 'health') return list.filter((p) => (p.health || 'healthy') === filter.value);
    if (filter.type === 'owner') return list.filter((p) => (p.owner || '').trim() === filter.value);
    return list;
  }, [products, filter]);

  const selected = useMemo(() => (products || []).find((p) => p.id === sel) || null, [products, sel]);
  const isActive = (type, value) => filter.type === type && (value === undefined || filter.value === value);

  async function saveNew(form) {
    setSaving(true); setError(null);
    try {
      const created = await createProduct(form);
      setProducts((ps) => [created, ...(ps || [])]);
      setModal(false);
      setSel(created.id); setTab('overview');
    } catch (e) { setError(e.message || 'Could not create the product'); }
    finally { setSaving(false); }
  }

  async function removeProduct(p) {
    const n = (statsById[p.id]?.items || []).length;
    const ok = await confirmDialog(
      `This removes ${p.name} from the catalog${n ? `. Its ${n} active initiative${n > 1 ? 's are' : ' is'} unlinked` : ''}. This can’t be undone.`,
      { title: `Delete ${p.name}?`, confirmLabel: 'Delete product', danger: true },
    );
    if (!ok) return;
    const prev = products;
    setProducts((ps) => (ps || []).filter((x) => x.id !== p.id));
    setSel(null);
    try { await apiDeleteProduct(p.id); }
    catch (e) { setProducts(prev); setError(e.message || 'Could not delete the product'); }
  }

  // ── Middle catalog rail (Health filters + Owners) ──
  const rail = (
    <aside className="pr-rail">
      <div className="pr-rail-head">
        <div className="pr-rail-eyebrow">Catalog</div>
        <div className="pr-rail-titlerow">
          <span className="pr-rail-title">Products</span>
          <button className="pr-rail-add" onClick={() => setModal(true)} aria-label="New product">
            <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
          </button>
        </div>
      </div>
      <div className="pr-rail-scroll">
        <div className="pr-rail-group">
          <div className="pr-rail-glabel">Health</div>
          <button className={`pr-rail-item${isActive('all') ? ' pr-rail-item--active' : ''}`} onClick={() => { setFilter({ type: 'all' }); setSel(null); }}>
            <svg className="ic" aria-hidden="true"><use href="#i-grid" /></svg>
            <span className="pr-rail-lbl">All products</span>
            <span className="pr-rail-count">{(products || []).length}</span>
          </button>
          <button className={`pr-rail-item pr-rail-ico--green${isActive('health', 'healthy') ? ' pr-rail-item--active' : ''}`} onClick={() => { setFilter({ type: 'health', value: 'healthy' }); setSel(null); }}>
            <svg className="ic" aria-hidden="true"><use href="#i-check" /></svg>
            <span className="pr-rail-lbl">Healthy</span>
            <span className="pr-rail-count">{healthyCount}</span>
          </button>
          <button className={`pr-rail-item pr-rail-ico--orange${isActive('health', 'at_risk') ? ' pr-rail-item--active' : ''}`} onClick={() => { setFilter({ type: 'health', value: 'at_risk' }); setSel(null); }}>
            <svg className="ic" aria-hidden="true"><use href="#i-flag" /></svg>
            <span className="pr-rail-lbl">At risk</span>
            <span className="pr-rail-count">{atRiskCount}</span>
          </button>
        </div>
        {owners.length > 0 && (
          <div className="pr-rail-group">
            <div className="pr-rail-glabel">Owners</div>
            {owners.map((o) => (
              <button key={o.name} className={`pr-rail-item${isActive('owner', o.name) ? ' pr-rail-item--active' : ''}`} onClick={() => { setFilter({ type: 'owner', value: o.name }); setSel(null); }}>
                <span className="pr-rail-avatar"><Avatar name={o.name} avatar={o.avatar} size={18} /></span>
                <span className="pr-rail-lbl">{o.name}</span>
                <span className="pr-rail-count">{o.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );

  // ── Command bar (breadcrumb + search + quick-add + bell + zoom + theme) ──
  const topbar = (
    <header className="pr-topbar">
      <div className="pr-crumb">
        {selected ? (
          <>
            <button className="pr-crumb-link" onClick={() => { setSel(null); setTab('overview'); }}>{workspaceName || 'Workspace'}</button>
            <svg className="ic" aria-hidden="true"><use href="#i-chev-right" /></svg>
            <button className="pr-crumb-link" onClick={() => { setSel(null); setTab('overview'); }}>Products</button>
            <svg className="ic" aria-hidden="true"><use href="#i-chev-right" /></svg>
            <span className="pr-crumb-cur">{selected.name}</span>
          </>
        ) : (
          <>
            <span className="pr-crumb-ws">{workspaceName || 'Workspace'}</span>
            <svg className="ic" aria-hidden="true"><use href="#i-chev-right" /></svg>
            <span className="pr-crumb-cur">Products</span>
          </>
        )}
      </div>
      <div className="pr-topactions">
        <div className="pr-topsearch">
          <svg className="ic" aria-hidden="true"><use href="#i-search" /></svg>
          <input type="text" placeholder="Search or jump to…" aria-label="Search or jump to" />
          <span className="pr-kbd">⌘K</span>
        </div>
        <button className="pr-topbtn" type="button" aria-label="Quick add" onClick={() => setModal(true)}>
          <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
        </button>
        <button className="pr-topbtn" type="button" aria-label="Notifications">
          <svg className="ic" aria-hidden="true"><use href="#i-bell" /></svg>
        </button>
        <span className="pr-zoom">100%</span>
        <button className="pr-topbtn" type="button" aria-label="Toggle theme" onClick={onToggleTheme}>
          <svg className="ic" aria-hidden="true"><use href={theme === 'dark' ? '#i-sun' : '#i-moon'} /></svg>
        </button>
      </div>
    </header>
  );

  return (
    <div className="pr-shell">
      {rail}
      <div className="pr-main">
        {topbar}
        <div className="pr-scroll">
          <div className="pr-scroll-inner">
            {!products ? (
              <div className="pr-grid">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="pr-tile pr-tile--skel"><div className="pr-art" /></div>)}</div>
            ) : selected ? (
              <ProductDetail
                product={selected}
                code={codeById[selected.id]}
                artKind={artKindById[selected.id]}
                stats={statsById[selected.id] || { items: [], sig: 0, avg: 0, ready: 0 }}
                team={team}
                tab={tab}
                onTab={setTab}
                onBack={() => { setSel(null); setTab('overview'); }}
                onNavigate={onNavigate}
                onOpenInitiative={onOpenInitiative}
                onProductUpdated={(u) => setProducts((ps) => (ps || []).map((p) => (p.id === u.id ? { ...p, ...u } : p)))}
                onDelete={() => removeProduct(selected)}
              />
            ) : (
              <>
                <div className="pr-phead">
                  <div className="pr-phead-text">
                    <div className="pr-eyebrow">Catalog</div>
                    <h1 className="pr-h1">Products</h1>
                    <div className="pr-psub">
                      <span className="pr-num">{products.length}</span><span>product{products.length === 1 ? '' : 's'}</span>
                      <span>·</span><span>{(inits || []).length} active initiative{(inits || []).length === 1 ? '' : 's'}</span>
                    </div>
                  </div>
                  <button className="pr-btn pr-btn--primary" onClick={() => setModal(true)}>
                    <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> New product
                  </button>
                </div>
                {error && <div className="pr-error" role="alert">{error}</div>}
                {products.length === 0 ? (
                  <div className="pr-blank">
                    <div className="pr-blank-icon"><svg className="ic" aria-hidden="true"><use href="#i-grid" /></svg></div>
                    <h2 className="pr-blank-title">No products yet</h2>
                    <p className="pr-blank-sub">Add your first product — everything you investigate and ship orbits it.</p>
                    <button className="pr-btn pr-btn--primary" onClick={() => setModal(true)}>
                      <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> Add product
                    </button>
                  </div>
                ) : shown.length === 0 ? (
                  <div className="pr-blank">
                    <div className="pr-blank-icon"><svg className="ic" aria-hidden="true"><use href="#i-filter" /></svg></div>
                    <h2 className="pr-blank-title">Nothing here</h2>
                    <p className="pr-blank-sub">No products match this filter.</p>
                    <button className="pr-btn" onClick={() => setFilter({ type: 'all' })}>Clear filter</button>
                  </div>
                ) : (
                  <div className="pr-grid">
                    {shown.map((p) => {
                      const st = statsById[p.id] || { items: [], sig: 0, avg: 0 };
                      return (
                        <button key={p.id} className="pr-tile" onClick={() => { setSel(p.id); setTab('overview'); }}>
                          <ProductArt product={p} kind={artKindById[p.id]} />
                          <div className="pr-tile-body">
                            <div className="pr-tile-top">
                              <span className="pr-tile-name">{p.name}</span>
                              <HealthChip product={p} />
                            </div>
                            <div className="pr-tile-tag"><span className="pr-code">{codeById[p.id]}</span> · {p.area || 'Product area'}</div>
                            <div className="pr-tile-foot">
                              <span className="pr-tile-owner">
                                <Avatar name={p.owner || '—'} avatar={(owners.find((o) => o.name === (p.owner || '').trim()) || {}).avatar} size={20} />
                                <span>{(p.owner || 'Unassigned').split(' ')[0]}</span>
                              </span>
                              <span className="pr-tile-stats">
                                <b>{st.items.length}</b> init · <b>{fmtSig(st.sig)}</b> sig · <b>{st.avg.toFixed(2)}</b>
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {modal && (
        <ProductModal busy={saving} error={error} team={team} onSave={saveNew} onClose={() => { setModal(false); setError(null); }} />
      )}
    </div>
  );
}

/* ── Detail — back · PRD header · health/owner · New initiative · Overview|Settings ── */
function ProductDetail({ product, code, artKind, stats, team, tab, onTab, onBack, onNavigate, onOpenInitiative, onProductUpdated, onDelete }) {
  return (
    <>
      <button className="pr-back" onClick={onBack}>
        <svg className="ic" aria-hidden="true"><use href="#i-chev-left" /></svg> All products
      </button>
      <div className="pr-phead">
        <div className="pr-phead-text">
          <div className="pr-eyebrow">PRODUCT · {code || 'PRD'}</div>
          <h1 className="pr-h1">{product.name}</h1>
          <div className="pr-psub">
            <HealthChip product={product} />
            <span>·</span>
            <span className="pr-ownerrow"><Avatar name={product.owner || '—'} size={20} /> owner {product.owner || 'Unassigned'}</span>
          </div>
          {product.description ? <p className="pr-desc">{product.description}</p> : null}
        </div>
        <button className="pr-btn pr-btn--primary pr-btn--pill" onClick={() => onNavigate && onNavigate('initiatives')}>
          <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> New initiative
        </button>
      </div>

      <nav className="pr-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'overview'} className={`pr-tab${tab === 'overview' ? ' pr-tab--active' : ''}`} onClick={() => onTab('overview')}>
          Overview
        </button>
        <button role="tab" aria-selected={tab === 'settings'} className={`pr-tab${tab === 'settings' ? ' pr-tab--active' : ''}`} onClick={() => onTab('settings')}>
          <svg className="ic" aria-hidden="true"><use href="#i-sliders" /></svg> Settings
        </button>
      </nav>

      {tab === 'settings'
        ? <SettingsTab product={product} code={code} team={team} onNavigate={onNavigate} onDelete={onDelete} onProductUpdated={onProductUpdated} />
        : <OverviewTab product={product} artKind={artKind} stats={stats} onOpenInitiative={onOpenInitiative} />}
    </>
  );
}

/* ── Overview — banner art · 4 KPIs · initiatives table (stage ladder + confidence) ── */
function Ladder({ idx }) {
  return (
    <span className="pr-ladder" aria-hidden="true">
      {STAGE_ORDER.map((s, i) => <span key={s} className={`pr-ladder-seg${i <= idx ? ' on' : ''}`} />)}
    </span>
  );
}

function OverviewTab({ product, artKind, stats, onOpenInitiative }) {
  const list = stats.items;
  return (
    <div className="pr-ovwrap">
      <ProductArt product={product} kind={artKind} banner />
      <div className="pr-kpis">
        <div className="pr-kpi"><span className="pr-kpi-l">Active initiatives</span><span className="pr-kpi-v">{pad2(list.length)}</span></div>
        <div className="pr-kpi"><span className="pr-kpi-l">Captured signals</span><span className="pr-kpi-v pr-kpi-v--accent">{fmtSig(stats.sig)}</span></div>
        <div className="pr-kpi"><span className="pr-kpi-l">Avg confidence</span><span className="pr-kpi-v">{stats.avg.toFixed(2)}</span></div>
        <div className="pr-kpi"><span className="pr-kpi-l">Decision-ready</span><span className="pr-kpi-v">{pad2(stats.ready)}</span></div>
      </div>

      <section className="pr-block">
        <div className="pr-block-head">
          <h3 className="pr-block-title">Initiatives</h3>
          <span className="pr-count">{list.length}</span>
        </div>
        {list.length === 0 ? (
          <div className="pr-empty">
            <div className="pr-empty-ic"><svg className="ic" aria-hidden="true"><use href="#i-rocket" /></svg></div>
            <div className="pr-empty-title">No active initiatives for this product yet</div>
            <div className="pr-empty-sub">Run an investigation for this product in chat, then “Generate initiative” — it will appear here.</div>
          </div>
        ) : (
          <div className="pr-initbl">
            {list.map((it) => {
              const stageIdx = Math.max(0, STAGE_ORDER.indexOf(it.stage));
              const stg = INITIATIVE_STAGE[it.stage] || INITIATIVE_STAGE.discovered;
              const c = confPct(it);
              const isProblem = String(it.type || '').toLowerCase() === 'problem';
              return (
                <button key={it.id} className="pr-inirow" onClick={() => onOpenInitiative && onOpenInitiative(it.id)}>
                  <span className="pr-inirow-main">
                    <span className="pr-inirow-name">{it.name}</span>
                    <span className="pr-inirow-meta">
                      <span className="pr-typedot" style={{ background: isProblem ? '#cf5a7a' : '#3b7dd8' }} />
                      {it.type || 'Initiative'} · {stg.label}
                    </span>
                  </span>
                  <Ladder idx={stageIdx} />
                  <span className={`pr-conf${c >= 70 ? ' pr-conf--ready' : c < 50 ? ' pr-conf--low' : ''}`}>{(c / 100).toFixed(2)}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/* ── Settings — feature nav (General · Workflows · Signal sources · Members · Danger) + panes ── */
function PaneHead({ title, sub }) {
  return <div className="pr-set-head"><h2 className="pr-set-title">{title}</h2>{sub && <p className="pr-set-sub">{sub}</p>}</div>;
}

function SettingsTab({ product, code, team, onNavigate, onDelete, onProductUpdated }) {
  const [pane, setPane] = useState('general');
  const memberCount = (team ? team.length : 0) + ((product.owner && !(team || []).some((m) => (m.name || '').trim().toLowerCase() === product.owner.trim().toLowerCase())) ? 1 : 0);
  const PANES = [
    { key: 'general',   label: 'General',        icon: 'i-sliders' },
    { key: 'sources',   label: 'Signal sources', icon: 'i-bolt',   count: Object.keys(product.integrations || {}).length || undefined },
    { key: 'members',   label: 'Members',        icon: 'i-users',  count: memberCount || undefined },
    { key: 'danger',    label: 'Danger zone',    icon: 'i-warn',   danger: true },
  ];
  return (
    <div className="pr-set">
      <nav className="pr-set-nav">
        <div className="pr-set-navgroup">Product settings</div>
        {PANES.map((p) => (
          <button key={p.key} className={`pr-set-item${pane === p.key ? ' pr-set-item--active' : ''}${p.danger ? ' pr-set-item--danger' : ''}`} onClick={() => setPane(p.key)}>
            <svg className="ic" aria-hidden="true"><use href={`#${p.icon}`} /></svg>
            <span className="pr-set-item-t">{p.label}</span>
            {p.count ? <span className="pr-set-item-badge">{p.count}</span> : null}
          </button>
        ))}
      </nav>
      <div className="pr-set-main">
        {pane === 'general'   && <GeneralPane product={product} code={code} team={team} onProductUpdated={onProductUpdated} />}
        {pane === 'sources'   && <SourcesPane product={product} onNavigate={onNavigate} />}
        {pane === 'members'   && <MembersPane product={product} team={team} onNavigate={onNavigate} />}
        {pane === 'danger'    && <DangerPane product={product} onDelete={onDelete} />}
      </div>
    </div>
  );
}

function GeneralPane({ product, code, team, onProductUpdated }) {
  const [name, setName] = useState(product.name || '');
  const [area, setArea] = useState(product.area || '');
  const [owner, setOwner] = useState(product.owner || '');
  const [health, setHealth] = useState(product.health || 'healthy');
  const [status, setStatus] = useState(product.status || 'planning');
  const [color, setColor] = useState(product.color || SWATCHES[0]);
  const [description, setDescription] = useState(product.description || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setName(product.name || ''); setArea(product.area || ''); setOwner(product.owner || '');
    setHealth(product.health || 'healthy'); setStatus(product.status || 'planning');
    setColor(product.color || SWATCHES[0]); setDescription(product.description || '');
  }, [product.id]); // eslint-disable-line

  const ownerOpts = useMemo(() => {
    const names = (team || []).map((m) => m.name).filter(Boolean);
    if (owner && !names.includes(owner)) names.unshift(owner);
    return names.map((n) => ({ value: n, label: n }));
  }, [team, owner]);

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true); setErr('');
    try {
      const u = await updateProduct(product.id, { name: name.trim(), area: area.trim(), owner: owner.trim(), health, status, color, description: description.trim() });
      onProductUpdated && onProductUpdated(u);
      setSaved(true); setTimeout(() => setSaved(false), 1800);
    } catch (e) { setErr(e.message || 'Could not save changes'); }
    finally { setBusy(false); }
  };

  return (
    <div className="pr-set-pane">
      <PaneHead title="General" sub="Identity and ownership for this product. Renaming it updates everywhere it’s referenced." />
      <div className="pr-set-card">
        <label className="pr-field"><span className="pr-field-label">Product name</span>
          <input className="pr-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="pr-field-row">
          <label className="pr-field"><span className="pr-field-label">Owner</span>
            {ownerOpts.length
              ? <Dropdown className="pr-dd" value={owner} onChange={setOwner} ariaLabel="Owner" options={ownerOpts} />
              : <input className="pr-input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Alberto Ruiz" />}
          </label>
          <label className="pr-field"><span className="pr-field-label">Health</span>
            <Dropdown className="pr-dd" value={health} onChange={setHealth} ariaLabel="Health"
              options={[{ value: 'healthy', label: 'Healthy' }, { value: 'at_risk', label: 'At risk' }]} /></label>
        </div>
        <div className="pr-field-row">
          <label className="pr-field"><span className="pr-field-label">Area</span>
            <input className="pr-input" value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Conversion & promo" /></label>
          <label className="pr-field"><span className="pr-field-label">Status</span>
            <Dropdown className="pr-dd" value={status} onChange={setStatus} ariaLabel="Status"
              options={Object.entries(PRODUCT_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} /></label>
        </div>
        <div className="pr-field"><span className="pr-field-label">Color</span>
          <div className="pr-swatches">
            {SWATCHES.map((c) => (
              <button type="button" key={c} className={`pr-swatch${color === c ? ' pr-swatch--on' : ''}`}
                style={{ background: c }} onClick={() => setColor(c)} aria-label={`Color ${c}`}>
                {color === c && <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m20 6-11 11-5-5" /></svg>}
              </button>
            ))}
          </div>
        </div>
        <label className="pr-field"><span className="pr-field-label">Description</span>
          <textarea className="pr-input pr-textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this product covers" /></label>
        {err && <div className="pr-error" role="alert">{err}</div>}
        <div className="pr-set-cardfoot">
          <span className="pr-code">{code}</span>
          <button className="pr-btn pr-btn--primary" onClick={save} disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : saved ? 'Saved ✓' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SourcesPane({ product, onNavigate }) {
  const entries = Object.entries(product.integrations || {}); // [slug, 'enabled'|'disabled']
  return (
    <div className="pr-set-pane">
      <PaneHead title="Signal sources" sub="Connected integrations feeding signals into this product. Coverage is managed on each integration." />
      <div className="pr-set-card">
        {entries.length === 0 ? (
          <div className="pr-empty-sub" style={{ padding: '8px 0' }}>No integrations cover this product yet.</div>
        ) : entries.map(([slug, stv]) => (
          <div key={slug} className="pr-listrow">
            <div className="pr-listrow-l">
              <Logo slug={slug} name={INT_NAME[slug]} size={22} />
              <div className="pr-listrow-txt">
                <span className="pr-listrow-name">{INT_NAME[slug] || slug}</span>
                <span className="pr-listrow-sub">{stv === 'enabled' ? 'Feeding signals' : 'Paused'}</span>
              </div>
            </div>
            <span className={`pr-src-chip pr-src-chip--${stv === 'enabled' ? 'on' : 'off'}`}>{stv === 'enabled' ? 'Enabled' : 'Disabled'}</span>
          </div>
        ))}
        <div className="pr-set-cardfoot"><span />
          <button className="pr-btn" onClick={() => onNavigate && onNavigate('integrations')}>
            <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg> Connect source
          </button>
        </div>
      </div>
    </div>
  );
}

function MembersPane({ product, team, onNavigate }) {
  const ownerName = (product.owner || '').trim().toLowerCase();
  const rest = (team || []).filter((m) => (m.name || '').trim().toLowerCase() !== ownerName);
  return (
    <div className="pr-set-pane">
      <PaneHead title="Members" sub="People with access to this product — its owner and the workspace team." />
      <div className="pr-set-card">
        {product.owner ? (
          <div className="pr-listrow">
            <div className="pr-listrow-l">
              <Avatar name={product.owner} size={30} />
              <div className="pr-listrow-txt"><span className="pr-listrow-name">{product.owner}</span><span className="pr-listrow-sub">Product owner</span></div>
            </div>
            <span className="pr-src-chip pr-src-chip--on">Owner</span>
          </div>
        ) : null}
        {team === null ? (
          <div className="pr-empty-sub" style={{ padding: '8px 0' }}>Loading team…</div>
        ) : rest.map((m) => (
          <div key={m.user_id} className="pr-listrow">
            <div className="pr-listrow-l">
              <Avatar name={m.name} avatar={m.avatar} size={30} />
              <div className="pr-listrow-txt">
                <span className="pr-listrow-name">{m.name}{m.is_me ? ' (you)' : ''}</span>
                <span className="pr-listrow-sub">{m.email}</span>
              </div>
            </div>
            <span className="pr-src-chip">{roleLabel(m.role)}</span>
          </div>
        ))}
        <div className="pr-set-cardfoot"><span />
          <button className="pr-btn" onClick={() => onNavigate && onNavigate('team')}>
            <svg className="ic" aria-hidden="true"><use href="#i-users" /></svg> Add member
          </button>
        </div>
      </div>
    </div>
  );
}

function DangerPane({ product, onDelete }) {
  return (
    <div className="pr-set-pane">
      <PaneHead title="Danger zone" sub="Irreversible actions for this product." />
      <div className="pr-danger-card">
        <div className="pr-danger-txt">
          <span className="pr-danger-title">Delete product</span>
          <span className="pr-danger-sub">Removes {product.name} from the catalog. Linked initiatives are unlinked. This can’t be undone.</span>
        </div>
        <button className="pr-btn pr-btn--danger" onClick={onDelete}>
          <svg className="ic" aria-hidden="true"><use href="#i-trash" /></svg> Delete product
        </button>
      </div>
    </div>
  );
}

/* ── New-product modal (name · owner · health · color · description) ── */
function ProductModal({ busy, error, team, onSave, onClose }) {
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [owner, setOwner] = useState('');
  const [health, setHealth] = useState('healthy');
  const [color, setColor] = useState(SWATCHES[0]);
  const [description, setDescription] = useState('');
  const nameRef = useRef(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ownerOpts = (team || []).map((m) => ({ value: m.name, label: m.name }));

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), area: area.trim(), owner: owner.trim(), health, color, status: 'active', description: description.trim() });
  };

  return (
    <div className="pr-modal-overlay" onClick={onClose} role="presentation">
      <div className="pr-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Add a product">
        <div className="pr-modal-head">
          <div>
            <div className="pr-eyebrow">NEW PRODUCT</div>
            <h3 className="pr-modal-title">Add a product</h3>
          </div>
          <button className="pr-iconbtn" onClick={onClose} aria-label="Close"><svg className="ic" aria-hidden="true"><use href="#i-x" /></svg></button>
        </div>
        <form className="pr-modal-body" onSubmit={submit}>
          <label className="pr-field">
            <span className="pr-field-label">Product name</span>
            <input ref={nameRef} className="pr-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Subscriptions" />
          </label>
          <div className="pr-field-row">
            <label className="pr-field"><span className="pr-field-label">Owner</span>
              {ownerOpts.length
                ? <Dropdown className="pr-dd" value={owner || ownerOpts[0]?.value} onChange={setOwner} ariaLabel="Owner" options={ownerOpts} />
                : <input className="pr-input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Alberto Ruiz" />}
            </label>
            <label className="pr-field"><span className="pr-field-label">Health</span>
              <Dropdown className="pr-dd" value={health} onChange={setHealth} ariaLabel="Health"
                options={[{ value: 'healthy', label: 'Healthy' }, { value: 'at_risk', label: 'At risk' }]} /></label>
          </div>
          <div className="pr-field-row">
            <label className="pr-field"><span className="pr-field-label">Area</span>
              <input className="pr-input" value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Conversion & promo" /></label>
            <div className="pr-field"><span className="pr-field-label">Color</span>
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
          <label className="pr-field">
            <span className="pr-field-label">Description</span>
            <textarea className="pr-input pr-textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this product covers" />
          </label>
          {error && <div className="pr-error" role="alert">{error}</div>}
          <div className="pr-modal-foot">
            <button type="button" className="pr-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="pr-btn pr-btn--primary" disabled={!name.trim() || busy}>
              {busy ? 'Saving…' : 'Add product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
