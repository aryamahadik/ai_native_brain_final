'use client';

/*
  BiDateRange — the global "when" control, on BOTH Explore and Dashboard.

  It emits `spec.date_range` ({field, from, to, grain}), never a hand-built `between` filter. That
  is the whole point: only the spec block gets the backend's PER-TABLE field resolution
  (bi/query.py::resolve_date_range), so one dashboard-wide range works across tiles that sit on
  different tables with different date columns. A client-assembled filter naming a field one table
  does not have raises `unknown field` -> HTTP 400 -> a blanked tile.

  `grain:'day'` on the wire is what makes the END DAY INCLUSIVE. The backend truncates both sides to
  a YYYY-MM-DD string before comparing, so '2026-07-28T23:04:18' is inside 2026-07-28; a raw ISO
  comparison would silently drop the last day. It also makes epoch-stored and ISO-stored fields
  behave identically, so nothing here has to branch on `date_format`.

  TIMEZONE, stated rather than hidden: presets are computed in the BROWSER's local time, while an
  ISO column stored with a Z suffix truncates to its UTC date. A row within a few hours of midnight
  can therefore land one day either side of the boundary. Real, small, and the honest fix (a
  workspace timezone) does not exist in the data model yet — so the popover says so.
*/

import { useLayoutEffect, useRef, useState } from 'react';
import { Icon, useAtmos, positionAnchored } from '@/components/atmos-ui';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export const RANGE_PRESETS = [
  ['all', 'All time'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['90d', 'Last 90 days'],
  ['mtd', 'This month'],
  ['lm', 'Last month'],
  ['qtd', 'This quarter'],
  ['ytd', 'Year to date'],
  ['custom', 'Custom range'],
];

export const EMPTY_RANGE = { preset: 'all', custom: null, field: '' };

/* LOCAL-time ISO day. Deliberately not toISOString(), which converts to UTC and would shift the
   whole range by a day for anyone west of Greenwich. */
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseIso = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/* preset id -> [fromISO, toISO] | null. Pure, so it is the same function the spec builder and the
   button label both read — a label that disagreed with the query would be worse than no label. */
export function resolveRange(preset, custom) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  // "last N days" INCLUDES today, so the window is N days wide, not N+1
  const back = (n) => { const d = new Date(t); d.setDate(d.getDate() - n + 1); return d; };
  switch (preset) {
    case '7d': return [iso(back(7)), iso(t)];
    case '30d': return [iso(back(30)), iso(t)];
    case '90d': return [iso(back(90)), iso(t)];
    case 'mtd': return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), iso(t)];
    case 'lm': {
      const s = new Date(t.getFullYear(), t.getMonth() - 1, 1);
      return [iso(s), iso(new Date(t.getFullYear(), t.getMonth(), 0))];   // day 0 = last of prev month
    }
    case 'qtd': return [iso(new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1)), iso(t)];
    case 'ytd': return [iso(new Date(t.getFullYear(), 0, 1)), iso(t)];
    case 'custom': return custom && custom[0] && custom[1] ? [custom[0], custom[1]] : null;
    default: return null;                                                 // 'all' — no filter at all
  }
}

/* The wire object, or null when the range is "all time". */
export function toDateRange(range) {
  const v = resolveRange(range?.preset, range?.custom);
  if (!v) return null;
  return { ...(range.field ? { field: range.field } : {}), from: v[0], to: v[1], grain: 'day' };
}

const pretty = (s) => {
  const d = parseIso(s);
  return d ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : s;
};

export function rangeLabel(range) {
  if (!range || range.preset === 'all') return 'All time';
  if (range.preset !== 'custom') {
    return (RANGE_PRESETS.find(([id]) => id === range.preset) || [null, 'All time'])[1];
  }
  const v = resolveRange('custom', range.custom);
  return v ? `${pretty(v[0])} – ${pretty(v[1])}` : 'Custom range';
}

/* Round-trip a saved/persisted `date_range` back into control state, so reopening a chart shows the
   dates it was saved with rather than an empty control over a filtered chart. A saved range is
   always concrete (`from`/`to`), so it comes back as 'custom' — the preset that produced it is not
   recoverable, and inventing one would silently re-relativise the chart. */
export function rangeFromSpec(dr) {
  if (!dr || (!dr.from && !dr.to)) return { ...EMPTY_RANGE };
  return { preset: 'custom', custom: [dr.from || dr.to, dr.to || dr.from], field: dr.field || '' };
}

/* ── the popover ─────────────────────────────────────────────────────────────────────────────── */
function MonthGrid({ view, from, to, hover, onPick, onHover }) {
  const y = view.getFullYear(); const mo = view.getMonth();
  const start = new Date(y, mo, 1).getDay();
  const days = new Date(y, mo + 1, 0).getDate();
  const today = iso(new Date());
  const end = to || hover || null;                       // live band while picking the second date
  const cells = [];
  for (let i = 0; i < start; i += 1) cells.push(<span key={`o${i}`} className="cal__d cal__d--out" />);
  for (let dn = 1; dn <= days; dn += 1) {
    const s = iso(new Date(y, mo, dn));
    const inBand = from && end && s >= (from < end ? from : end) && s <= (from < end ? end : from);
    const edge = s === from || s === to;
    const cls = ['cal__d', edge && 'is-sel', inBand && !edge && 'bi-cal__d--band', s === today && 'is-today']
      .filter(Boolean).join(' ');
    cells.push(
      <button key={dn} type="button" className={cls}
        onMouseEnter={() => onHover(s)} onClick={() => onPick(s)}>{dn}</button>,
    );
  }
  return (
    <div className="bi-cal__m">
      <div className="cal__title bi-cal__mt">{MON[mo]} {y}</div>
      <div className="cal__dow">{DOW.map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="cal__grid">{cells}</div>
    </div>
  );
}

function RangePopover({ anchor, anchorRect, range, onRange, close, zoom = 1 }) {
  const ref = useRef(null);
  const seed = parseIso(range?.custom?.[0]) || new Date();
  const [view, setView] = useState(new Date(seed.getFullYear(), seed.getMonth(), 1));
  const [draft, setDraft] = useState(() => (range?.preset === 'custom' && range.custom
    ? { from: range.custom[0], to: range.custom[1] } : { from: null, to: null }));
  const [hover, setHover] = useState(null);

  // anchored + self-zoomed, exactly like DatePicker: the overlay host sits OUTSIDE .app{zoom}, so a
  // popover that did not carry the density would render at the wrong scale and land off its trigger.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    let frame = null;
    const position = () => {
      const rect = anchor?.getBoundingClientRect?.() || anchorRect;
      if (!rect) return;
      const { left, top } = positionAnchored(rect, node, { z: zoom, gap: 4 });
      node.style.left = `${left}px`; node.style.top = `${top}px`;
    };
    position();
    const schedule = () => { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(position); };
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [anchor, anchorRect, zoom]);

  const applyPreset = (id) => {
    if (id === 'custom') { setDraft({ from: null, to: null }); return; }
    onRange({ ...range, preset: id, custom: null });
    close();
  };

  const pickDay = (s) => {
    if (!draft.from || draft.to) { setDraft({ from: s, to: null }); return; }
    const a = draft.from; const [lo, hi] = a <= s ? [a, s] : [s, a];
    setDraft({ from: lo, to: hi });
    onRange({ ...range, preset: 'custom', custom: [lo, hi] });
    close();
  };

  const nextView = new Date(view.getFullYear(), view.getMonth() + 1, 1);

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-modal) + 1)' }} onClick={close} />
      <div ref={ref} className="bi-rangepop" style={{ zoom, zIndex: 'calc(var(--z-modal) + 2)' }}>
        <div className="bi-rangepop__presets">
          {RANGE_PRESETS.map(([id, label]) => (
            <button key={id} type="button"
              className={(range?.preset || 'all') === id ? 'on' : undefined}
              onClick={() => applyPreset(id)}>{label}</button>
          ))}
        </div>
        <div className="bi-rangepop__cal">
          <div className="cal__head">
            <button type="button" className="cal__nav"
              onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}>
              <Icon name="chevLeft" size={15} />
            </button>
            <span className="bi-rangepop__hint">
              {draft.from && !draft.to ? 'Pick the end date' : 'Pick a start date'}
            </span>
            <button type="button" className="cal__nav"
              onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}>
              <Icon name="chevRight" size={15} />
            </button>
          </div>
          <div className="bi-cal__months" onMouseLeave={() => setHover(null)}>
            <MonthGrid view={view} from={draft.from} to={draft.to} hover={hover}
              onPick={pickDay} onHover={setHover} />
            <MonthGrid view={nextView} from={draft.from} to={draft.to} hover={hover}
              onPick={pickDay} onHover={setHover} />
          </div>
          <div className="bi-rangepop__foot">
            Dates use this browser&apos;s timezone.
            <button type="button" onClick={() => { onRange({ ...range, preset: 'all', custom: null }); close(); }}>
              Clear
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

let _openHandle = null;

export default function BiDateRange({ range, onRange, disabled, title }) {
  const { pushOverlay, density } = useAtmos();
  const isSet = range && range.preset !== 'all';
  const open = (e) => {
    if (disabled) return;
    const el = e.currentTarget;
    if (_openHandle) { _openHandle.close(); _openHandle = null; }
    const rect = el.getBoundingClientRect();
    _openHandle = pushOverlay(({ close }) => (
      <RangePopover anchor={el} anchorRect={rect} range={range || EMPTY_RANGE}
        onRange={onRange} close={close} zoom={density} />
    ));
  };
  return (
    <button type="button" className={`bi-range${isSet ? ' bi-range--on' : ''}`}
      onClick={open} disabled={disabled}
      title={title || (disabled ? 'This table has no date field to filter on' : 'Date range')}>
      <Icon name="calendar" size={13} />
      <span>{rangeLabel(range)}</span>
      <Icon name="chevDown" size={12} />
    </button>
  );
}
