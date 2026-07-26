'use client';

/*
  EmbedBlock — link a real product entity inside a page (Notion "linked mention"): an INITIATIVE or a
  PRODUCT. The kind is fixed per block (set by the slash command, e.g. /initiative), so the picker is
  SCOPED to that one kind. Stored on the block as { kind, ref_id, label, meta }.

  EMPTY state  → a compact "link an entity" trigger row that opens a minimal FLOATING dropdown
                 (search box + recent list, the app's `.menu.menu--search` look).
  LINKED state → the tidy reference card; its ↗/Change affordance reopens the same dropdown.
*/

import { useState, useEffect, useRef } from 'react';
import { listInitiatives } from '@/lib/initiativesApi';
import { listProducts } from '@/lib/productsApi';
import { Icon } from '@/components/atmos-ui';
import Floating from './Floating';
import './pagePickers.css';

const KINDS = [
  { id: 'initiative', label: 'Initiative', icon: '🎯' },
  { id: 'product', label: 'Product', icon: '📦' },
];
const kindMeta = (k) => KINDS.find((x) => x.id === k) || { id: k, label: k ? k[0].toUpperCase() + k.slice(1) : 'Item', icon: '🔗' };

async function fetchEntities(kind) {
  try {
    if (kind === 'initiative') return ((await listInitiatives()).items || []).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative', code: i.human_id || '', sub: i.stage || '' }));
    if (kind === 'product') return (await listProducts()).map((p) => ({ id: p.id, label: p.name || 'Untitled product', sub: '' }));
  } catch { /* ignore */ }
  return [];
}

export default function EmbedBlock({ block, onChange, locked = false }) {
  const kind = block.kind || 'initiative';
  const km = kindMeta(kind);
  const [pick, setPick] = useState(null);   // DOMRect anchor while the dropdown is open, else null
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const trigRef = useRef(null);

  // load the list whenever the dropdown opens (fresh recent list each time)
  useEffect(() => {
    if (!pick) return undefined;
    setItems(null); setQ('');
    let alive = true;
    fetchEntities(kind).then((r) => { if (alive) setItems((r || []).slice(0, 40)); });
    return () => { alive = false; };
  }, [pick, kind]);

  // outside-click / Escape close (the menu is portaled → match by class; the trigger is ref-checked)
  useEffect(() => {
    if (!pick) return undefined;
    const h = (e) => {
      if (e.target.closest && e.target.closest('.pgp-menu')) return;
      if (trigRef.current && trigRef.current.contains(e.target)) return;
      setPick(null);
    };
    const k = (e) => { if (e.key === 'Escape') setPick(null); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [pick]);

  const open = () => { if (!locked) setPick(pick ? null : trigRef.current.getBoundingClientRect()); };
  const choose = (it) => {
    // the code rides in meta, NOT baked into `label` — label is persisted on the block and is also
    // what search/exports read, so prefixing it there would corrupt every stored reference.
    if (onChange && !locked) onChange(block.id, { kind, ref_id: it.id, label: it.label, meta: { sub: it.sub || '', code: it.code || '' } });
    setPick(null);
  };

  const kl = km.label.toLowerCase();
  const article = kl === 'initiative' ? 'an' : 'a';
  // a product has no code, so the chip and this extra search term are both conditional
  const filtered = (items || []).filter((it) => `${it.label} ${it.code || ''}`.toLowerCase().includes(q.toLowerCase()));

  const dropdown = pick ? (
    <Floating anchor={pick} className="menu menu--search pgp-menu" zIndex={260} gap={4} onDismiss={() => setPick(null)}>
      <div className="menu__search">
        <Icon name="search" size={13} />
        <input className="menu__sinput" autoFocus placeholder={`Search ${kl}s…`} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu__list">
        {items === null ? <div className="menu__empty">Loading…</div>
          : filtered.length === 0 ? <div className="menu__empty">{q ? `No ${kl}s match “${q}”.` : `No ${kl}s to link yet.`}</div>
            : filtered.map((it) => (
              <button type="button" key={it.id} className="menu__item pgp-item" onClick={() => choose(it)}>
                <span className="pgp-item-emoji">{km.icon}</span>
                <span className="pgp-item-t">
                  <span className="pgp-item-name">{it.code ? <span className="pgp-item-code">{it.code}</span> : null}{it.label}</span>
                  {it.sub ? <span className="pgp-item-sub">{it.sub}</span> : null}
                </span>
              </button>
            ))}
      </div>
    </Floating>
  ) : null;

  // ── LINKED — the reference card (unchanged look) ──
  if (block.ref_id) {
    return (
      <>
        <button
          type="button"
          ref={trigRef}
          className="row gap2 between"
          disabled={locked}
          style={{ margin: '6px 0', padding: '11px 14px', border: '1px solid var(--hairline)', borderRadius: 'var(--r)', background: 'var(--fill)', width: '100%', textAlign: 'left', cursor: locked ? 'default' : 'pointer' }}
          onClick={open}
          title={locked ? undefined : 'Change linked item'}
        >
          <span style={{ fontSize: 18, flex: 'none' }}>{km.icon}</span>
          <span className="col grow" style={{ minWidth: 0 }}>
            <span className="strong" style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{block.meta && block.meta.code ? <span className="pgp-item-code">{block.meta.code}</span> : null}{block.label || 'Linked item'}</span>
            <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{km.label}{block.meta && block.meta.sub ? ` · ${block.meta.sub}` : ''}</span>
          </span>
          <span className="faint">↗</span>
        </button>
        {dropdown}
      </>
    );
  }

  // ── EMPTY, read-only ──
  if (locked) return <div className="pgp-locked">No {kl} linked.</div>;

  // ── EMPTY — the "link an entity" trigger ──
  return (
    <>
      <button type="button" ref={trigRef} className="pgp-trigger" onClick={open} title={`Link ${article} ${kl}`}>
        <span className="pgp-trigger__ico">{km.icon}</span>
        <span className="pgp-trigger__t">
          <span className="pgp-trigger__title">Link {article} {kl}</span>
          <span className="pgp-trigger__hint">Embed a live reference to {article} {kl}</span>
        </span>
        <span className="pgp-trigger__cta"><Icon name="plus" size={13} /></span>
      </button>
      {dropdown}
    </>
  );
}
