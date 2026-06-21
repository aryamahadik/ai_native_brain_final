'use client';

/*
  EmbedBlock — link a real product entity inside a page (Notion "linked mention"): an INITIATIVE or a
  PRODUCT. The kind is fixed per block (set by the slash command, e.g. /initiative), so the picker is
  SCOPED to that one kind — no kind-switcher bar. Stored on the block as { kind, ref_id, label, meta }.
*/

import { useState, useEffect, useRef } from 'react';
import { listInitiatives } from '@/lib/initiativesApi';
import { listProducts } from '@/lib/productsApi';

const KINDS = [
  { id: 'initiative', label: 'Initiative', icon: '🎯' },
  { id: 'product', label: 'Product', icon: '📦' },
];
const kindMeta = (k) => KINDS.find((x) => x.id === k) || { id: k, label: k ? k[0].toUpperCase() + k.slice(1) : 'Item', icon: '🔗' };

async function fetchEntities(kind) {
  try {
    if (kind === 'initiative') return ((await listInitiatives()).items || []).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative', sub: i.stage || '' }));
    if (kind === 'product') return (await listProducts()).map((p) => ({ id: p.id, label: p.name || 'Untitled product' }));
  } catch { /* ignore */ }
  return [];
}

export default function EmbedBlock({ block, onChange }) {
  const kind = block.kind || 'initiative';
  const [picking, setPicking] = useState(!block.ref_id);
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const km = kindMeta(kind);

  useEffect(() => {
    if (!picking) return undefined;
    setItems(null);
    let alive = true;
    fetchEntities(kind).then((r) => { if (alive) setItems(r); });
    return () => { alive = false; };
  }, [picking, kind]);

  useEffect(() => {
    if (!picking) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target) && block.ref_id) setPicking(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [picking, block.ref_id]);

  const choose = (it) => { onChange(block.id, { kind, ref_id: it.id, label: it.label, meta: { sub: it.sub || '' } }); setPicking(false); };

  if (!picking && block.ref_id) {
    return (
      <button type="button" className="pg-embed-card" onClick={() => setPicking(true)} title="Change linked item">
        <span className="pg-embed-ic">{km.icon}</span>
        <span className="pg-embed-main">
          <span className="pg-embed-label">{block.label || 'Linked item'}</span>
          <span className="pg-embed-kind">{km.label}{block.meta && block.meta.sub ? ` · ${block.meta.sub}` : ''}</span>
        </span>
        <span className="pg-embed-arrow">↗</span>
      </button>
    );
  }

  const kl = km.label.toLowerCase();
  const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="pg-embed-pick" ref={ref}>
      <div className="pg-embed-pick-hd"><span className="pg-embed-ic">{km.icon}</span> Link {km.label.toLowerCase() === 'initiative' ? 'an' : 'a'} {kl}</div>
      <input className="pg-embed-search" autoFocus placeholder={`Search ${kl}s…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pg-embed-list">
        {items === null ? <div className="pg-embed-empty">Loading…</div>
          : filtered.length === 0 ? <div className="pg-embed-empty">No {kl}s to link yet.</div>
            : filtered.map((it) => (
              <button type="button" key={it.id} className="pg-embed-opt" onClick={() => choose(it)}>
                <span className="pg-embed-ic">{km.icon}</span>
                <span className="pg-embed-label">{it.label}</span>
                {it.sub ? <span className="pg-embed-kind">{it.sub}</span> : null}
              </button>
            ))}
      </div>
    </div>
  );
}
