'use client';
import React, { useLayoutEffect, useRef, useState } from 'react';
import Icon from '../Icon';
import { useAtmos } from '../AtmosProvider';
import { positionAnchored } from '../overlayPosition';

const CAL_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CAL_DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
function fmtDue(d) { const s = CAL_MON[d.getMonth()] + ' ' + d.getDate(); return d.getFullYear() === new Date().getFullYear() ? s : s + ', ' + d.getFullYear(); }
function parseDue(label) { if (!label) return null; const t = Date.parse(/\d{4}/.test(label) ? label : label + ' ' + new Date().getFullYear()); return isNaN(t) ? null : new Date(t); }
function sameDay(a, b) { return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

function DatePickerPopover({ anchorRect, value, onPick, allowClear = true, close, zoom = 1 }) {
  const ref = useRef(null);
  const sel = parseDue(value);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const seed = sel || today;
  const [view, setView] = useState(new Date(seed.getFullYear(), seed.getMonth(), 1));

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const { left, top } = positionAnchored(anchorRect, node, { z: zoom, gap: 4 });
    node.style.left = left + 'px';
    node.style.top = top + 'px';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (d) => { close && close(); onPick && onPick(fmtDue(d)); };
  const y = view.getFullYear(), mo = view.getMonth();
  const start = new Date(y, mo, 1).getDay(), days = new Date(y, mo + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < start; i++) cells.push(<button key={'o' + i}  tabIndex={-1} />);
  for (let dn = 1; dn <= days; dn++) {
    const dd = new Date(y, mo, dn);
    const cls = ['cal__d', sameDay(dd, sel) && 'is-sel', sameDay(dd, today) && 'is-today'].filter(Boolean).join(' ');
    cells.push(<button key={dn}  onClick={() => pick(new Date(y, mo, dn))}>{dn}</button>);
  }

  return (
    <>
      <div  onClick={close} />
      <div ref={ref}  >
        <div >
          <button  onClick={() => setView(new Date(y, mo - 1, 1))}><Icon name="chevLeft" size={15} /></button>
          <span >{CAL_MON[mo]} {y}</span>
          <button  onClick={() => setView(new Date(y, mo + 1, 1))}><Icon name="chevRight" size={15} /></button>
        </div>
        <div >{CAL_DOW.map((d, i) => <span key={i}>{d}</span>)}</div>
        <div >{cells}</div>
        <div >
          <button  onClick={() => pick(new Date())}>Today</button>
          {allowClear !== false && (
            <button  onClick={() => { close && close(); onPick && onPick(null); }}>Clear</button>
          )}
        </div>
      </div>
    </>
  );
}

let _openDateHandle = null;
export function useDatePicker() {
  const { pushOverlay, density } = useAtmos();
  return (anchor, opts = {}) => {
    if (_openDateHandle) { _openDateHandle.close(); _openDateHandle = null; }
    const el = anchor && anchor.getBoundingClientRect ? anchor : anchor?.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const handle = pushOverlay(({ close }) => (
      <DatePickerPopover anchorRect={rect} value={opts.value} onPick={opts.onPick} allowClear={opts.allowClear} close={close} zoom={density} />
    ));
    _openDateHandle = handle;
    return handle;
  };
}

export { DatePickerPopover };
