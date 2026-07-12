'use client';

/*
  EmbedBlock — link a real product entity inside a page (Notion "linked mention"): an INITIATIVE or a
  PRODUCT. The kind is fixed per block (set by the slash command, e.g. /initiative), so the picker is
  SCOPED to that one kind — no kind-switcher bar. Stored on the block as { kind, ref_id, label, meta }.
*/

import { useState, useEffect, useRef } from 'react';
import { listInitiatives } from '@/lib/initiativesApi';
import { listProducts } from '@/lib/productsApi';
import { Icon } from '@/components/atmos-ui';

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

export default function EmbedBlock({ block, onChange, locked = false }) {
  const kind = block.kind || 'initiative';
  const [picking, setPicking] = useState(!block.ref_id && !locked);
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

  const choose = (it) => { if (!onChange || locked) return; onChange(block.id, { kind, ref_id: it.id, label: it.label, meta: { sub: it.sub || '' } }); setPicking(false); };

  if (!picking && block.ref_id) {
    return (
      <button
        type="button"
        className="row gap2 between"
        disabled={locked}
        style={{ margin: '6px 0', padding: '11px 14px', border: '1px solid var(--hairline)', borderRadius: 'var(--r)', background: 'var(--fill)', width: '100%', textAlign: 'left', cursor: 'pointer' }}
        onClick={() => { if (!locked) setPicking(true); }}
        title="Change linked item"
      >
        <span style={{ fontSize: 18, flex: 'none' }}>{km.icon}</span>
        <span className="col grow" style={{ minWidth: 0 }}>
          <span className="strong" style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{block.label || 'Linked item'}</span>
          <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{km.label}{block.meta && block.meta.sub ? ` · ${block.meta.sub}` : ''}</span>
        </span>
        <span className="faint">↗</span>
      </button>
    );
  }

  if (locked) return <div className="card card--fill faint" style={{ margin: '6px 0', padding: 12 }}>No {km.label.toLowerCase()} linked.</div>;

  const kl = km.label.toLowerCase();
  const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card card--fill" style={{ margin: '6px 0', padding: 10 }} ref={ref}>
      <div className="row gap2 strong" style={{ padding: '2px 4px 8px', fontSize: 'var(--t-sm)' }}>
        <span>{km.icon}</span> Link {km.label.toLowerCase() === 'initiative' ? 'an' : 'a'} {kl}
      </div>
      <input className="input" style={{ width: '100%', marginBottom: 8 }} autoFocus placeholder={`Search ${kl}s…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="col gap1" style={{ maxHeight: 220, overflowY: 'auto' }}>
        {items === null ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>Loading…</div>
          : filtered.length === 0 ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>No {kl}s to link yet.</div>
            : filtered.map((it) => (
              <button type="button" key={it.id} className="menu__item" onClick={() => choose(it)}>
                <span>{km.icon}</span>
                <span className="menu__item-t">{it.label}</span>
                {it.sub ? <span className="menu__item-sub">{it.sub}</span> : null}
              </button>
            ))}
      </div>
    </div>
  );
}
