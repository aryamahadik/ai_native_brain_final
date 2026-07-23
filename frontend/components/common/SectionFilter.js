'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   SectionFilter + TopBarSearch — the two controls that replaced the per-section
   left rails (My tasks, Inbox, Products, Launches, Team, Integrations, Reports).

   Both are generalised straight out of InitiativesPage, and they render the SAME
   markup and class names (.iv-filterbtn / .iv-filterpop*, now global in
   app/styles/app.css), so every section's filter control is pixel-identical to
   the Initiatives one by construction rather than by convention.

   A rail listed its filters as always-visible counted rows. That does not
   collapse into a dropdown one-for-one, so the shape here is deliberate:
     · rows    → the mutually-exclusive scopes a rail rendered as a group
                 (one active value at a time, opens a submenu)
     · toggles → the independent on/off flags
   `count` on an option is optional and renders as the muted number the rail used
   to show, so nothing is lost in the move.
   ───────────────────────────────────────────────────────────────────────────── */
import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAtmos, Icon, Switch } from '@/components/atmos-ui';

const POP_W = 268;   // keep in sync with .iv-filterpop width in app.css
const SUB_W = 240;

/* Portals a section-owned control into the breadcrumb bar's right-hand slot.
   The slot only exists while TopBar is mounted, so this renders nothing when the
   bar is absent (a self-layout section) instead of throwing. */
export function TopBarSearch({ value, onChange, placeholder = 'Search…', ariaLabel }) {
  const [slot, setSlot] = useState(null);
  useEffect(() => {
    // The bar mounts in the same commit as the page, so resolve the node after paint.
    setSlot(document.getElementById('atmos-topbar-slot'));
  }, []);
  if (!slot) return null;
  return createPortal(
    <div className="search topbar__search">
      <Icon name="search" size={14} />
      <input
        className="input"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel || placeholder}
      />
    </div>,
    slot,
  );
}

export default function SectionFilter({
  rows = [],       // [{ key, label, value, options:[{value,label,count}], onChange, allValue='all' }]
                   //   multi:true → `value` is an ARRAY, options toggle, submenu stays open
  toggles = [],    // [{ key, label, checked, onChange }]
  onReset,
  ariaLabel = 'Filter',
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const [sub, setSub] = useState(null);
  const [subPos, setSubPos] = useState({ top: 0, left: 0 });
  // submenu search text — only rendered for rows opting in with `search: true`
  const [find, setFind] = useState('');
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const rowRefs = useRef({});
  // The app shell applies `zoom`, and a position:fixed element inside a zoomed ancestor is
  // DOUBLE-ZOOMED — getBoundingClientRect() returns real viewport pixels but the fixed panel is
  // scaled again, landing nowhere near the trigger. Portal to the same unzoomed body host the
  // shared Menu uses; then fixed + raw rect coords agree.
  const { host } = useAtmos();

  const isOn = (r) => (r.multi ? (r.value || []).length > 0 : r.value !== (r.allValue ?? 'all'));
  /* A multi row contributes ONE per selected value, not one per row — otherwise picking six
     sources still reads "1" on the badge and the count stops meaning anything. */
  const active = rows.reduce((n, r) => n + (r.multi ? (r.value || []).length : (isOn(r) ? 1 : 0)), 0)
    + toggles.filter((t) => t.checked).length;

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, r.right - POP_W) });
  };
  const toggle = () => {
    if (open) { setOpen(false); setSub(null); return; }
    place();
    setOpen(true);
  };

  // Close on outside click / Escape. Scrolling RE-ANCHORS the panel instead of closing it.
  //
  // ANY click inside `#atmos-overlay-root` counts as INSIDE — every atmos-ui portalled overlay
  // lives there, including our own submenu. Without that whitelist, clicking an option closed the
  // whole popover before the value could commit.
  //
  // SCROLL: this panel is `position:fixed`, anchored to the trigger's rect, so it does NOT travel
  // with the page. The old handler therefore just closed on any scroll — which meant a long
  // submenu (Data lists all 18 sources) shut itself the moment you scrolled it. Now:
  //   · a scroll INSIDE the popover/submenu is ignored entirely (that is the list scrolling)
  //   · a page scroll re-anchors both panels to the trigger, so they track it
  //   · only when the trigger leaves the viewport does the panel close, because there is
  //     nothing left to anchor to
  useEffect(() => {
    if (!open) return undefined;
    const overlayHost = typeof document !== 'undefined'
      ? document.getElementById('atmos-overlay-root') : null;
    const onDown = (e) => {
      if (popRef.current?.contains(e.target)) return;
      if (btnRef.current?.contains(e.target)) return;
      if (overlayHost?.contains(e.target)) return;
      setOpen(false); setSub(null);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (sub) { setSub(null); return; }   // close the submenu first
      setOpen(false);
    };
    const onScroll = (e) => {
      // the panel's own lists scroll freely — never treat that as a page scroll
      if (e.target instanceof Node) {
        if (popRef.current?.contains(e.target)) return;
        if (overlayHost?.contains(e.target)) return;
      }
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const offscreen = r.bottom < 0 || r.top > window.innerHeight;
      if (offscreen) { setOpen(false); setSub(null); return; }
      setPos({ top: r.bottom + 6, left: Math.max(8, r.right - POP_W) });
      // keep an open submenu glued to its row
      if (sub) {
        const p = placeSub(sub);
        if (p) setSubPos(p);
      }
    };
    const onResize = () => { setOpen(false); setSub(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, sub]);

  // Submenu placement: vertical comes from the ROW (so it lines up with what you
  // clicked), horizontal from the PANEL. Anchoring horizontally to the row's own
  // rect put the submenu at `row.right + gap` — but the row sits INSET by the
  // panel's 12px padding, so the submenu landed ~7px ON TOP of the panel, covering
  // the row chevrons (and the mirrored left-flip case overlapped the panel's left
  // edge the same way). The panel rect is the true outer edge to clear.
  const placeSub = (key) => {
    const rect = rowRefs.current[key]?.getBoundingClientRect();
    if (!rect) return null;
    const gap = 6;
    const pop = popRef.current?.getBoundingClientRect();
    const rightEdge = pop ? pop.right : rect.right;
    const leftEdge = pop ? pop.left : rect.left;
    const roomRight = window.innerWidth - rightEdge;
    if (roomRight >= SUB_W + 16) return { top: rect.top, left: Math.max(8, rightEdge + gap) };
    // No room on the right → flip LEFT, anchored by the submenu's RIGHT edge (CSS `right`).
    // Positioning by `left: leftEdge - SUB_W` assumed the rendered width equals SUB_W — but the
    // panel is `min-width` CSS (220px+, grows with content), so the submenu floated ~26px shy of
    // the popover on Team/Reports/Data (whose Filter buttons sit near the viewport's right edge)
    // while Storage, with room on the right, sat flush. Right-anchoring is width-independent.
    return { top: rect.top, right: window.innerWidth - (leftEdge - gap) };
  };

  // Open a submenu anchored to its row, to the RIGHT of the popover when there is room.
  const openSub = (key) => {
    setFind('');   // a fresh submenu never inherits the previous one's search text
    if (!key) { setSub(null); return; }
    const p = placeSub(key);
    if (!p) return;
    setSubPos(p);
    setSub(key);
  };

  const reset = () => {
    rows.forEach((r) => (r.multi ? r.onClear?.() : r.onChange(r.allValue ?? 'all')));
    toggles.forEach((t) => { if (t.checked) t.onChange(false); });
    onReset?.();
    setSub(null);
  };

  const labelFor = (r) => {
    if (!r.multi) return r.options.find((o) => o.value === r.value)?.label ?? r.options[0]?.label ?? '';
    const sel = r.value || [];
    if (sel.length === 0) return r.emptyLabel || 'Any';
    if (sel.length === 1) return r.options.find((o) => o.value === sel[0])?.label ?? sel[0];
    return `${sel.length} selected`;
  };

  const popTree = (
    <div ref={popRef} className="iv-filterpop atmos-ui" role="dialog" aria-label={ariaLabel}
         style={{ position: 'fixed', top: pos.top, left: pos.left }}>
      <div className="iv-filterpop__hd">
        <span className="iv-filterpop__title">Filter</span>
        {active > 0 && (
          <button type="button" className="iv-filterpop__clear" onClick={reset}>Reset</button>
        )}
      </div>

      {rows.length > 0 && (
        <div className="iv-filterpop__grid">
          {rows.map((r) => (
            <button
              key={r.key}
              type="button"
              ref={(el) => { rowRefs.current[r.key] = el; }}
              className={`iv-filterpop__rowbtn${sub === r.key ? ' is-open' : ''}${isOn(r) ? ' is-on' : ''}`}
              onClick={(e) => { e.stopPropagation(); openSub(sub === r.key ? null : r.key); }}
              aria-haspopup="menu"
              aria-expanded={sub === r.key}
            >
              <span className="iv-filterpop__k">{r.label}</span>
              <span className="iv-filterpop__v">{labelFor(r)}</span>
              <span className="iv-filterpop__chev"><Icon name="chevDown" size={12} /></span>
            </button>
          ))}
        </div>
      )}

      {toggles.length > 0 && (
        <div className="iv-filterpop__group">
          <div className="iv-filterpop__caption">Show</div>
          {toggles.map((t) => (
            <label key={t.key} className="iv-filterpop__sw">
              <span>{t.label}</span>
              <Switch checked={!!t.checked} onChange={() => t.onChange(!t.checked)} aria-label={t.label} />
            </label>
          ))}
        </div>
      )}
    </div>
  );

  const subRow = sub && rows.find((r) => r.key === sub);
  /* `search: true` on a row filters its submenu options live by label. */
  const ql = find.trim().toLowerCase();
  const subOptions = subRow
    ? (subRow.search && ql
        ? subRow.options.filter((o) => String(o.label || '').toLowerCase().includes(ql))
        : subRow.options)
    : [];
  const subTree = subRow && (
    <div className="iv-filterpop__sub atmos-ui" role="menu"
         style={{ position: 'fixed', top: subPos.top,
                  ...(subPos.right != null ? { right: subPos.right } : { left: subPos.left }) }}>
      {subRow.search && (
        <div style={{ position: 'sticky', top: -6, zIndex: 1, margin: '-6px -6px 4px',
                      padding: 6, background: 'var(--over)', borderBottom: '1px solid var(--hairline)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px',
                        border: '1px solid var(--border)', borderRadius: 7,
                        background: 'var(--bg)', color: 'var(--text-3)' }}>
            <Icon name="search" size={12} />
            <input
              autoFocus
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder={subRow.searchPlaceholder || `Search ${String(subRow.label || '').toLowerCase()}s…`}
              aria-label={`Search ${subRow.label || 'options'}`}
              style={{ border: 'none', outline: 'none', background: 'transparent', font: 'inherit',
                       fontSize: 12, color: 'var(--text-strong)', width: '100%', minWidth: 0 }}
            />
          </div>
        </div>
      )}
      {subRow.search && ql && !subOptions.length && (
        <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-3)' }}>No matches</div>
      )}
      {subOptions.map((o) => {
        const sel = subRow.multi
          ? (subRow.value || []).includes(o.value)
          : subRow.value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            className={`iv-filterpop__opt${sel ? ' is-sel' : ''}`}
            /* MULTI keeps the submenu OPEN — picking 5 sources should be 5 clicks, not
               5 round-trips back through the parent row. SINGLE closes on commit. */
            onClick={() => { subRow.onChange(o.value); if (!subRow.multi) setSub(null); }}
          >
            <span>{o.label}</span>
            {o.count != null && !sel && <span className="iv-filterpop__n">{o.count}</span>}
            {sel && <Icon name="check" size={13} />}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`btn iv-filterbtn${active ? ' iv-filterbtn--on' : ''}`}
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Icon name="filter" size={14} />
        Filter
        {active > 0 && <span className="iv-filterbtn__n">{active}</span>}
      </button>
      {open && (host ? createPortal(popTree, host) : popTree)}
      {open && subTree && (host ? createPortal(subTree, host) : subTree)}
    </>
  );
}
