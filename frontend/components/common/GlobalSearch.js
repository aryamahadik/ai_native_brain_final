'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   GlobalSearch — one universal search over EVERY workspace entity, rendered in
   the breadcrumb bar's right-hand slot (the same place every section search now
   lives, so the bar always means the same thing).

   It drives the existing, previously-unused `lib/searchApi.searchAll` →
   `GET /api/search`, which already fans out across initiatives, products, tasks,
   pages, data nodes, team, storage, reports and integrations server-side and
   returns grouped hits with a `deep_link`. Selecting a hit calls the shell's
   `openEntity(section, deep_link)` — the same navigation every in-app jump uses,
   so deep links land on the right record instead of just the right section.
   ───────────────────────────────────────────────────────────────────────────── */
import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Spinner } from '@/components/atmos-ui';
import { searchAll } from '@/lib/searchApi';

export default function GlobalSearch({ onOpenEntity, onNavigate, placeholder = 'Search everything…' }) {
  const [slot, setSlot] = useState(null);
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => { setSlot(document.getElementById('atmos-topbar-slot')); }, []);

  // Debounced fetch. Every in-flight request is aborted when a newer keystroke lands, so a slow
  // early query can never overwrite the results of a later one.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setGroups([]); setBusy(false); return undefined; }
    setBusy(true);
    const t = setTimeout(async () => {
      abortRef.current?.abort();
      const ctl = new AbortController();
      abortRef.current = ctl;
      const d = await searchAll(term, { limit: 6, signal: ctl.signal });
      if (ctl.signal.aborted) return;
      setGroups(d.groups || []);
      setActive(0);
      setBusy(false);
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // flatten for keyboard traversal
  const flat = [];
  groups.forEach((g) => (g.items || []).forEach((it) => flat.push({ ...it, section: g.section, entity: g.entity })));

  const go = useCallback((hit) => {
    if (!hit) return;
    setOpen(false); setQ(''); setGroups([]);
    if (hit.deep_link && onOpenEntity) onOpenEntity(hit.section, hit.deep_link, hit);
    else onNavigate?.(hit.section || 'dashboard');
  }, [onOpenEntity, onNavigate]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKey = (e) => {
    if (e.key === 'Escape') { setOpen(false); e.currentTarget.blur(); return; }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + flat.length) % flat.length); }
    else if (e.key === 'Enter') { e.preventDefault(); go(flat[active]); }
  };

  if (!slot) return null;

  let idx = -1;
  return createPortal(
    <div className="gsearch" ref={boxRef}>
      <div className="search topbar__search">
        <Icon name="search" size={14} />
        <input
          className="input"
          placeholder={placeholder}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          aria-label="Search everything"
          role="combobox"
          aria-expanded={open}
        />
        {busy && <span className="gsearch__spin"><Spinner size={13} /></span>}
      </div>

      {open && q.trim().length >= 2 && (
        <div className="gsearch__pop" role="listbox">
          {!busy && flat.length === 0 && (
            <div className="gsearch__empty">No matches for &ldquo;{q.trim()}&rdquo;</div>
          )}
          {groups.map((g) => (
            <div className="gsearch__grp" key={`${g.entity}-${g.label}`}>
              <div className="gsearch__gt">{g.label}</div>
              {(g.items || []).map((it) => {
                idx += 1;
                const i = idx;
                return (
                  <button
                    key={`${g.entity}-${it.id}`}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`gsearch__hit${i === active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go({ ...it, section: g.section, entity: g.entity })}
                  >
                    <span className="gsearch__t">{it.title}</span>
                    {it.subtitle && <span className="gsearch__s">{it.subtitle}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>,
    slot,
  );
}
