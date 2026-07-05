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

   ATMOSPHOR PORT: static surfaces use real atmosphor classes
   (.view/.phead/.ptile-grid/.ptile/.kpis/.tbl/.ladder/.pset-x/.set-x); the
   catalog rail is atmos-ui SubnavShell/SubnavGroup/SubItem, the New-product
   flow is an atmos-ui Modal-style dialog with Field/Input/Textarea/Select, and
   Button/IconButton/Chip/EmptyState/Skeleton/Tabs come from '@/components/atmos-ui'.
   All data-fetching / state / handlers below are UNCHANGED.
   ========================================================================== */

import { useState, useEffect, useMemo, useRef } from 'react';
import { listProducts, createProduct, updateProduct, deleteProduct as apiDeleteProduct } from '@/lib/productsApi';
import { listInitiatives } from '@/lib/initiativesApi';
import { teamApi } from '@/lib/teamApi';
import { authApi } from '@/lib/authApi';
import { confirmDialog } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { PRODUCT_BANNERS, PREMIUM_BANNERS, ProductBanner, isProductBannerId, isPremiumBannerId, premiumBannerName } from '@/lib/productBanners';
import {
  Button, IconButton, Select, Field, Input, Textarea, Search,
  SubnavShell, SubnavGroup, SubItem, Tabs,
  EmptyState, Skeleton, Icon, BrandLogo, Ladder,
} from '@/components/atmos-ui';
import './products.css';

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

function Avatar({ name, avatar, size = 24 }) {
  return <RealAvatar id={avatar} seed={name || '?'} size={size} rounded title={name} style={{ borderRadius: '50%' }} />;
}

// resolve a free-text product owner name → the matching workspace member's chosen avatar id (or '' → seed-fallback)
const ownerAvatarFor = (owner, team) =>
  (team || []).find((m) => (m.name || '').trim().toLowerCase() === (owner || '').trim().toLowerCase())?.avatar || '';

// Health = a neutral status marker with a state dot (success = healthy, warn = at-risk).
function HealthChip({ product }) {
  const isHealthy = (product.health || 'healthy') === 'healthy';
  return (
    <span className="status" style={{ fontSize: 'var(--t-xs)' }}>
      <span className={`dot dot--${isHealthy ? 'success' : 'warn'}`} />{healthOf(product).label}
    </span>
  );
}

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
  // A product with a chosen banner image renders it (filling the art area);
  // otherwise fall back to the generated art below.
  if (product && isProductBannerId(product.banner)) {
    return (
      <div className={`ptile__art${banner ? ' ptile__art--banner' : ''}`} aria-hidden="true">
        <ProductBanner id={product.banner} title={product.name}
          style={{ width: '100%', height: '100%', display: 'block' }} />
      </div>
    );
  }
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
    <div className={`ptile__art${banner ? ' ptile__art--banner' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 300 200" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">
        {els.map((e) => {
          const Tag = e.tag;
          return <Tag key={e.key} {...e.props} />;
        })}
      </svg>
    </div>
  );
}

/* ── Banner picker — a "Default art" option (id '') plus two labeled sections:
   PREMIUM (Codex-style frosted aurora meshes, featured first) and PATTERNS (the
   generated graphic set). Used in create + Settings. ── */
function BannerCell({ id, on, onChange, label }) {
  return (
    <button
      type="button"
      className={`pban-cell${on ? ' pban-cell--on' : ''}`}
      role="option" aria-selected={on}
      title={label || id} onClick={() => onChange(id)}
    >
      <ProductBanner id={id} />
      {on && <span className="pban-cell__check"><Icon name="check" size={11} /></span>}
    </button>
  );
}

function BannerPicker({ value, onChange }) {
  return (
    <div className="pban-picker">
      {/* Default (generated art) — id '' */}
      <div className="pban-grid" role="listbox" aria-label="Product banner">
        <button
          type="button"
          className={`pban-cell pban-cell--default${!isProductBannerId(value) ? ' pban-cell--on' : ''}`}
          role="option" aria-selected={!isProductBannerId(value)}
          onClick={() => onChange('')}
        >
          {!isProductBannerId(value) && <span className="pban-cell__check"><Icon name="check" size={11} /></span>}
          <Icon name="grid" size={16} />
          <span className="pban-cell__lbl">Default art</span>
        </button>
      </div>

      <div className="pban-section"><span className="pban-section__lbl">Premium</span><span className="pban-section__hint">frosted aurora</span></div>
      <div className="pban-grid" role="listbox" aria-label="Premium banners">
        {PREMIUM_BANNERS.map((id) => (
          <BannerCell key={id} id={id} on={value === id} onChange={onChange} label={premiumBannerName(id)} />
        ))}
      </div>

      <div className="pban-section"><span className="pban-section__lbl">Patterns</span></div>
      <div className="pban-grid" role="listbox" aria-label="Pattern banners">
        {PRODUCT_BANNERS.map((id) => (
          <BannerCell key={id} id={id} on={value === id} onChange={onChange} />
        ))}
      </div>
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

  // ── Contextual catalog rail (Health filters + Owners) — atmos Subnav ──
  const rail = (
    <SubnavShell
      sub="Catalog"
      title="Products"
      actions={<IconButton variant="ghost" size="sm" icon="plus" title="New product" onClick={() => setModal(true)} />}
    >
      <SubnavGroup>Health</SubnavGroup>
      <SubItem
        icon="grid" label="All products" badge={(products || []).length}
        active={isActive('all')}
        onClick={() => { setFilter({ type: 'all' }); setSel(null); }}
      />
      <SubItem
        icon="check" label="Healthy" badge={healthyCount}
        active={isActive('health', 'healthy')}
        onClick={() => { setFilter({ type: 'health', value: 'healthy' }); setSel(null); }}
      />
      <SubItem
        icon="flag" label="At risk" badge={atRiskCount}
        active={isActive('health', 'at_risk')}
        onClick={() => { setFilter({ type: 'health', value: 'at_risk' }); setSel(null); }}
      />
      {owners.length > 0 && (
        <>
          <SubnavGroup>Owners</SubnavGroup>
          {owners.map((o) => (
            <SubItem
              key={o.name} avatarId={o.avatar || ''} avatarSeed={o.name} label={o.name} badge={o.count}
              active={isActive('owner', o.name)}
              onClick={() => { setFilter({ type: 'owner', value: o.name }); setSel(null); }}
            />
          ))}
        </>
      )}
    </SubnavShell>
  );

  return (
    <div className="split" style={{ flex: 1, minHeight: 0 }}>
      {rail}
      <div className="view">
        <div className="view__pad view__pad--wide">
          {!products ? (
            <div className="ptile-grid">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="ptile">
                  <div style={{ height: 128 }}><Skeleton height="100%" /></div>
                  <div className="ptile__body"><Skeleton width="60%" /><Skeleton width="40%" /></div>
                </div>
              ))}
            </div>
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
              <div className="phead">
                <div className="phead__title">
                  <div className="eyebrow">CATALOG</div>
                  <h1>Products</h1>
                  <div className="phead__sub">
                    <span className="num">{products.length}</span><span>product{products.length === 1 ? '' : 's'}</span>
                    <span>·</span><span>{(inits || []).length} active initiative{(inits || []).length === 1 ? '' : 's'}</span>
                  </div>
                </div>
                <Button variant="accent" pill icon="plus" onClick={() => setModal(true)}>New product</Button>
              </div>
              {error && <div className="banner banner--danger" role="alert">{error}</div>}
              {products.length === 0 ? (
                <EmptyState icon="grid" title="No products yet">
                  <p className="faint">Add your first product — everything you investigate and ship orbits it.</p>
                  <Button variant="accent" pill icon="plus" onClick={() => setModal(true)}>Add product</Button>
                </EmptyState>
              ) : shown.length === 0 ? (
                <EmptyState icon="filter" title="Nothing here">
                  <p className="faint">No products match this filter.</p>
                  <Button onClick={() => setFilter({ type: 'all' })}>Clear filter</Button>
                </EmptyState>
              ) : (
                <div className="ptile-grid">
                  {shown.map((p) => {
                    const st = statsById[p.id] || { items: [], sig: 0, avg: 0 };
                    return (
                      <div key={p.id} className="ptile" role="button" tabIndex={0}
                        onClick={() => { setSel(p.id); setTab('overview'); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(p.id); setTab('overview'); } }}>
                        <ProductArt product={p} kind={artKindById[p.id]} />
                        <div className="ptile__body">
                          <div className="ptile__top">
                            <div className="col gap1" style={{ minWidth: 0 }}>
                              <span className="ptile__name">{p.name}</span>
                              <span className="ptile__tag"><span className="ent-code">{codeById[p.id]}</span> · {p.area || 'Product area'}</span>
                            </div>
                            <HealthChip product={p} />
                          </div>
                          <div className="ptile__foot">
                            <span className="row gap2">
                              <Avatar name={p.owner || 'Unassigned'} avatar={(owners.find((o) => o.name === (p.owner || '').trim()) || {}).avatar} size={20} />
                              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{(p.owner || 'Unassigned').split(' ')[0]}</span>
                            </span>
                            <span className="ptile__stats">
                              <b className="strong">{st.items.length}</b> init · <b className="strong">{fmtSig(st.sig)}</b> sig · <b className="strong">{st.avg.toFixed(2)}</b>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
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
      <button className="btn btn--sm btn--ghost" style={{ marginBottom: 14, paddingLeft: 6 }} onClick={onBack}>
        <Icon name="chevLeft" size={14} />All products
      </button>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">PRODUCT · {code || 'PRD'}</div>
          <h1>{product.name}</h1>
          <div className="phead__sub">
            <HealthChip product={product} />
            <span>·</span>
            <span className="row gap2"><Avatar name={product.owner || 'Unassigned'} avatar={ownerAvatarFor(product.owner, team)} size={20} /> owner {product.owner || 'Unassigned'}</span>
          </div>
          {product.description ? (
            <p className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 8, maxWidth: 560 }}>{product.description}</p>
          ) : null}
        </div>
        <Button variant="accent" pill icon="plus" onClick={() => onNavigate && onNavigate('initiatives')}>New initiative</Button>
      </div>

      <Tabs
        value={tab}
        onChange={onTab}
        tabs={[{ value: 'overview', label: 'Overview' }, { value: 'settings', label: 'Settings' }]}
      />

      {tab === 'settings'
        ? <SettingsTab product={product} code={code} team={team} onNavigate={onNavigate} onDelete={onDelete} onProductUpdated={onProductUpdated} />
        : <OverviewTab product={product} artKind={artKind} stats={stats} onOpenInitiative={onOpenInitiative} />}
    </>
  );
}

/* ── Overview — banner art · 4 KPIs · initiatives table (stage ladder + confidence) ── */
function OverviewTab({ product, artKind, stats, onOpenInitiative }) {
  const list = stats.items;
  return (
    <div>
      <div className="pdetail-hero">
        <ProductArt product={product} kind={artKind} banner />
      </div>
      <div className="kpis" style={{ margin: '18px 0' }}>
        <div className="kpi"><span className="kpi__l">Active initiatives</span><span className="kpi__v">{pad2(list.length)}</span></div>
        <div className="kpi"><span className="kpi__l">Captured signals</span><span className="kpi__v kpi__v--accent">{fmtSig(stats.sig)}</span></div>
        <div className="kpi"><span className="kpi__l">Avg confidence</span><span className="kpi__v">{stats.avg.toFixed(2)}</span></div>
        <div className="kpi"><span className="kpi__l">Decision-ready</span><span className="kpi__v">{pad2(stats.ready)}</span></div>
      </div>

      <section className="block">
        <div className="block__head">
          <h3 style={{ fontSize: 'var(--t-subtitle)' }}>Initiatives</h3>
          <span className="tab__count">{list.length}</span>
        </div>
        {list.length === 0 ? (
          <EmptyState icon="rocket" title="No active initiatives for this product yet">
            Run an investigation for this product in chat, then “Generate initiative” — it will appear here.
          </EmptyState>
        ) : (
          <div className="ini-box">
            <table className="ini-tbl">
              <tbody>
                {list.map((it) => {
                  const stageIdx = Math.max(0, STAGE_ORDER.indexOf(it.stage));
                  const stg = INITIATIVE_STAGE[it.stage] || INITIATIVE_STAGE.discovered;
                  const c = confPct(it);
                  const isProblem = String(it.type || '').toLowerCase() === 'problem';
                  return (
                    <tr key={it.id} style={{ cursor: 'pointer' }} onClick={() => onOpenInitiative && onOpenInitiative(it.id)}>
                      <td>
                        <div className="ini-name">
                          <span className="ini-name__t">{it.name}</span>
                          <span className="ini-name__m">
                            <span className={`dot dot--${isProblem ? 'danger' : 'info'}`} />
                            {it.type || 'Initiative'} · {stg.label}
                          </span>
                        </div>
                      </td>
                      <td style={{ width: 110 }}><Ladder done={stageIdx} total={STAGE_ORDER.length} current sm /></td>
                      <td className="td-right" style={{ width: 84 }}>
                        <span className={`ini-conf__n ${c >= 70 ? 'ini-conf__n--ready' : c < 50 ? 'ini-conf__n--low' : ''}`}>
                          {(c / 100).toFixed(2)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* ── Settings — feature nav (General · Signal sources · Members · Danger) + panes ── */
function PaneHead({ title, sub }) {
  return (
    <div className="pset-head">
      <h2>{title}</h2>
      {sub && <p className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 4, maxWidth: 580, lineHeight: 1.5 }}>{sub}</p>}
    </div>
  );
}

function SettingsTab({ product, code, team, onNavigate, onDelete, onProductUpdated }) {
  const [pane, setPane] = useState('general');
  const memberCount = (team ? team.length : 0) + ((product.owner && !(team || []).some((m) => (m.name || '').trim().toLowerCase() === product.owner.trim().toLowerCase())) ? 1 : 0);
  const PANES = [
    { value: 'general', label: 'General',        icon: 'settings' },
    { value: 'sources', label: 'Signal sources', icon: 'bolt',     badge: Object.keys(product.integrations || {}).length || undefined },
    { value: 'members', label: 'Members',        icon: 'users',    badge: memberCount || undefined },
    { value: 'danger',  label: 'Danger zone',    icon: 'flag',     danger: true },
  ];
  return (
    <div className="psettings">
      <nav className="pset-nav">
        <div className="pset-nav__group">Product settings</div>
        {PANES.map((p) => (
          <button
            key={p.value}
            className={`pset-item${pane === p.value ? ' pset-item--active' : ''}${p.danger ? ' pset-item--danger' : ''}`}
            onClick={() => setPane(p.value)}
          >
            <Icon name={p.icon} size={16} />
            <span className="pset-item__t">{p.label}</span>
            {p.badge != null ? <span className="pset-item__badge">{p.badge}</span> : null}
          </button>
        ))}
      </nav>
      <div className="pset-main">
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
  const [banner, setBanner] = useState(product.banner || '');
  const [description, setDescription] = useState(product.description || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setName(product.name || ''); setArea(product.area || ''); setOwner(product.owner || '');
    setHealth(product.health || 'healthy'); setStatus(product.status || 'planning');
    setBanner(product.banner || ''); setDescription(product.description || '');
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
      const u = await updateProduct(product.id, { name: name.trim(), area: area.trim(), owner: owner.trim(), health, status, banner, description: description.trim() });
      onProductUpdated && onProductUpdated(u);
      setSaved(true); setTimeout(() => setSaved(false), 1800);
    } catch (e) { setErr(e.message || 'Could not save changes'); }
    finally { setBusy(false); }
  };

  return (
    <div className="col gap4">
      <PaneHead title="General" sub="Identity and ownership for this product. Renaming it updates everywhere it’s referenced." />
      <div className="set-sec">
        <div className="set-sec__head"><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Details</h3></div>
        <Field label="Product name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="row gap3" style={{ marginTop: 12, alignItems: 'flex-start' }}>
          <Field label="Owner" className="grow">
            {ownerOpts.length
              ? <Select value={owner} onChange={setOwner} placeholder="Owner" options={ownerOpts} aria-label="Owner" />
              : <Input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Alberto Ruiz" />}
          </Field>
          <Field label="Health" className="grow">
            <Select value={health} onChange={setHealth} aria-label="Health"
              options={[{ value: 'healthy', label: 'Healthy', dot: 'var(--success)' }, { value: 'at_risk', label: 'At risk', dot: 'var(--warn)' }]} />
          </Field>
        </div>
        <div className="row gap3" style={{ marginTop: 12, alignItems: 'flex-start' }}>
          <Field label="Area" className="grow">
            <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Conversion & promo" />
          </Field>
          <Field label="Status" className="grow">
            <Select value={status} onChange={setStatus} aria-label="Status"
              options={Object.entries(PRODUCT_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
          </Field>
        </div>
        <Field label="Product banner">
          <BannerPicker value={banner} onChange={setBanner} />
        </Field>
        <Field label="Description">
          <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this product covers" />
        </Field>
        {err && <div className="banner banner--danger" role="alert">{err}</div>}
        <div className="row between" style={{ marginTop: 16, alignItems: 'center' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{code}</span>
          <Button variant="accent" pill icon={saved ? 'check' : undefined} onClick={save} disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : saved ? 'Saved' : 'Save changes'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SourcesPane({ product, onNavigate }) {
  const entries = Object.entries(product.integrations || {}); // [slug, 'enabled'|'disabled']
  return (
    <div className="col gap4">
      <PaneHead title="Signal sources" sub="Connected integrations feeding signals into this product. Coverage is managed on each integration." />
      <div className="set-sec">
        <div className="set-sec__head"><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Connected</h3></div>
        {entries.length === 0 ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '10px 0' }}>No integrations cover this product yet.</div>
        ) : entries.map(([slug, stv]) => (
          <div className="set-row" key={slug}>
            <div className="row gap3" style={{ minWidth: 0 }}>
              <span style={{ flex: 'none' }}><BrandLogo name={INT_NAME[slug] || slug} size={20} /></span>
              <div className="col gap1" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{INT_NAME[slug] || slug}</span>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{stv === 'enabled' ? 'Feeding signals' : 'Paused'}</span>
              </div>
            </div>
            <span className="chip">{stv === 'enabled' ? 'Enabled' : 'Disabled'}</span>
          </div>
        ))}
        <div style={{ marginTop: 14 }}>
          <Button pill icon="plus" onClick={() => onNavigate && onNavigate('integrations')}>Connect source</Button>
        </div>
      </div>
    </div>
  );
}

function MembersPane({ product, team, onNavigate }) {
  const ownerName = (product.owner || '').trim().toLowerCase();
  const rest = (team || []).filter((m) => (m.name || '').trim().toLowerCase() !== ownerName);
  return (
    <div className="col gap4">
      <PaneHead title="Members" sub="People with access to this product — its owner and the workspace team." />
      <div className="set-sec">
        <div className="set-sec__head"><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Team</h3></div>
        {product.owner ? (
          <div className="set-row">
            <div className="row gap3" style={{ minWidth: 0 }}>
              <Avatar name={product.owner} avatar={ownerAvatarFor(product.owner, team)} size={30} />
              <div className="col gap1" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{product.owner}</span>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Product owner</span>
              </div>
            </div>
            <span className="chip">Owner</span>
          </div>
        ) : null}
        {team === null ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '10px 0' }}>Loading team…</div>
        ) : rest.map((m) => (
          <div key={m.user_id} className="set-row">
            <div className="row gap3" style={{ minWidth: 0 }}>
              <Avatar name={m.name} avatar={m.avatar} size={30} />
              <div className="col gap1" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{m.name}{m.is_me ? ' (you)' : ''}</span>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{m.email}</span>
              </div>
            </div>
            <span className="chip">{roleLabel(m.role)}</span>
          </div>
        ))}
        <div style={{ marginTop: 14 }}>
          <Button pill icon="users" onClick={() => onNavigate && onNavigate('team')}>Add member</Button>
        </div>
      </div>
    </div>
  );
}

function DangerPane({ product, onDelete }) {
  return (
    <div className="col gap4">
      <PaneHead title="Danger zone" sub="Irreversible actions for this product." />
      <div className="card card--danger card--pad">
        <div className="row between" style={{ alignItems: 'center', gap: 16 }}>
          <div className="col gap1" style={{ minWidth: 0 }}>
            <span className="strong" style={{ color: 'var(--danger)' }}>Delete product</span>
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
              Removes {product.name} from the catalog. Linked initiatives are unlinked. This can’t be undone.
            </span>
          </div>
          <Button variant="danger" pill icon="trash" style={{ flex: 'none' }} onClick={onDelete}>Delete product</Button>
        </div>
      </div>
    </div>
  );
}

/* ── New-product modal (name · owner · health · description) ── */
function ProductModal({ busy, error, team, onSave, onClose }) {
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [owner, setOwner] = useState('');
  const [health, setHealth] = useState('healthy');
  const [banner, setBanner] = useState('');
  const [description, setDescription] = useState('');
  const nameRef = useRef(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Pre-fill the owner with the current signed-in user's name so the creator
  // is the default owner shown (backend also defaults owner→creator when blank).
  useEffect(() => {
    let alive = true;
    authApi.me()
      .then((s) => { const nm = s?.user?.name; if (alive && nm) setOwner((o) => (o.trim() ? o : nm)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const ownerOpts = useMemo(() => {
    const names = (team || []).map((m) => m.name).filter(Boolean);
    if (owner && !names.includes(owner)) names.unshift(owner); // keep the prefilled creator selectable
    return names.map((n) => ({ value: n, label: n }));
  }, [team, owner]);

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), area: area.trim(), owner: owner.trim(), health, status: 'active', banner, description: description.trim() });
  };

  // Self-contained atmos modal (`.scrim` + `.modal`, both position:fixed, sharp corners).
  return (
    <>
      <div className="scrim" onClick={onClose} role="presentation" />
      <div className="modal modal--product" role="dialog" aria-modal="true" aria-label="Add a product"
        style={{ width: 'min(600px, calc(100vw - 48px))', display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 48px)', minHeight: 'min(560px, calc(100vh - 48px))' }}>
        <div className="modal__head">
          <div>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 6 }}>NEW PRODUCT</div>
            <h2 style={{ fontSize: 21 }}>Add a product</h2>
          </div>
          <IconButton icon="x" variant="ghost" onClick={onClose} aria-label="Close" />
        </div>
        <form className="modal__body col gap4" onSubmit={submit}
          style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', gap: 18 }}>
          <Field label="Product name">
            <Input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Subscriptions" />
          </Field>
          <div className="row gap3">
            <Field label="Owner" className="grow">
              {ownerOpts.length
                ? <Select value={owner} onChange={setOwner} placeholder="Owner" options={ownerOpts} aria-label="Owner" />
                : <Input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Alberto Ruiz" />}
            </Field>
            <Field label="Health" className="grow">
              <Select value={health} onChange={setHealth} aria-label="Health"
                options={[{ value: 'healthy', label: 'Healthy', dot: 'var(--success)' }, { value: 'at_risk', label: 'At risk', dot: 'var(--warn)' }]} />
            </Field>
          </div>
          <Field label="Area">
            <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Conversion & promo" />
          </Field>
          <Field label="Banner">
            <BannerPicker value={banner} onChange={setBanner} />
          </Field>
          <Field label="Description">
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this product covers" />
          </Field>
          {error && <div className="banner banner--danger" role="alert" style={{ marginTop: -4 }}>{error}</div>}
          <div className="modal__foot" style={{ padding: 0, border: 'none' }}>
            <Button type="button" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="accent" pill disabled={!name.trim() || busy}>
              {busy ? 'Saving…' : 'Add product'}
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
