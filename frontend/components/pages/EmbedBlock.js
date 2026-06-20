'use client';

/*
  EmbedBlock — attach/link another workspace entity inside a page (Notion "linked" mention/embed):
  an INITIATIVE, a PRODUCT, a live CHAT thread, or a TEAMMATE. Pick a kind → pick the entity (fetched
  lazily) → renders a compact card. Stored on the block as { kind, ref_id, label, meta }.
*/

import { useState, useEffect, useRef } from 'react';
import { listInitiatives } from '@/lib/initiativesApi';
import { listProducts } from '@/lib/productsApi';
import { listThreads } from '@/lib/chatThreadsApi';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

const KINDS = [
  { id: 'initiative', label: 'Initiative', icon: '🎯' },
  { id: 'product', label: 'Product', icon: '📦' },
  { id: 'chat', label: 'Live chat', icon: '💬' },
  { id: 'teammate', label: 'Teammate', icon: '👤' },
];
const kindMeta = (k) => KINDS.find((x) => x.id === k) || KINDS[0];

async function fetchEntities(kind) {
  try {
    if (kind === 'initiative') return ((await listInitiatives()).items || []).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative' }));
    if (kind === 'product') return (await listProducts()).map((p) => ({ id: p.id, label: p.name || 'Untitled product' }));
    if (kind === 'chat') return (await listThreads() || []).map((t) => ({ id: t.id, label: t.title || 'Untitled chat' }));
    if (kind === 'teammate') {
      const r = await fetch(`${API_BASE}/api/team`, { credentials: 'include' });
      const d = await r.json();
      return (d.members || []).map((m) => ({ id: m.user_id || m.id, label: m.name || m.email || 'Teammate', sub: m.role || '' }));
    }
  } catch { /* ignore */ }
  return [];
}

export default function EmbedBlock({ block, onChange }) {
  const [picking, setPicking] = useState(!block.ref_id);
  const [kind, setKind] = useState(block.kind || 'initiative');
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const ref = useRef(null);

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
    const km = kindMeta(block.kind);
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

  const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="pg-embed-pick" ref={ref}>
      <div className="pg-embed-kinds">
        {KINDS.map((k) => (
          <button type="button" key={k.id} className={`pg-embed-kind-btn${kind === k.id ? ' on' : ''}`} onClick={() => { setKind(k.id); setQ(''); }}>{k.icon} {k.label}</button>
        ))}
      </div>
      <input className="pg-embed-search" autoFocus placeholder={`Search ${kindMeta(kind).label.toLowerCase()}s…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pg-embed-list">
        {items === null ? <div className="pg-embed-empty">Loading…</div>
          : filtered.length === 0 ? <div className="pg-embed-empty">Nothing to link yet.</div>
            : filtered.map((it) => (
              <button type="button" key={it.id} className="pg-embed-opt" onClick={() => choose(it)}>
                <span className="pg-embed-ic">{kindMeta(kind).icon}</span>
                <span className="pg-embed-label">{it.label}</span>
                {it.sub ? <span className="pg-embed-kind">{it.sub}</span> : null}
              </button>
            ))}
      </div>
    </div>
  );
}
