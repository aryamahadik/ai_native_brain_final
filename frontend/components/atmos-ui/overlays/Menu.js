'use client';
import React, { useLayoutEffect, useRef, useState } from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import BrandLogo from '../primitives/BrandLogo';
import { useAtmos } from '../AtmosProvider';
import { positionAnchored } from '../overlayPosition';

// leading visual — avatar ▸ brand ▸ dot ▸ icon
export function ItemVisual({ it }) {
  if (!it) return null;
  if (it.avatar) return <Avatar name={it.avatar} size="sm" />;
  if (it.brand) return <BrandLogo name={it.brand} size={16} />;
  if (it.dot) return <span   />;
  if (it.icon) return <Icon name={it.icon} size={14} />;
  return null;
}

function MenuItem({ it, onPick }) {
  if (it.sep) return <div  />;
  const cls = ['menu__item', it.danger && 'menu__item--danger', it.selected && 'menu__item--on'].filter(Boolean).join(' ');
  return (
    <div  onClick={() => onPick(it)}>
      <ItemVisual it={it} />
      <span >{it.label}</span>
      {it.sub && <span >{it.sub}</span>}
      {it.score != null && (
        <span  title={`${it.score}% match for this ticket`}>
          <span ><span   /></span>
          <span >{it.score}<span >%</span></span>
        </span>
      )}
      {it.selected && <span ><Icon name="check" size={14} /></span>}
    </div>
  );
}

export function Menu({ anchorRect, items = [], search = false, placeholder = 'Search…', close, zoom = 1 }) {
  const ref = useRef(null);
  const searchRef = useRef(null);
  const [q, setQ] = useState('');
  const scored = items.some((it) => it && it.score != null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const { left, top } = positionAnchored(anchorRect, node, { z: zoom, gap: 4 });
    node.style.left = left + 'px';
    node.style.top = top + 'px';
    if (search && searchRef.current) setTimeout(() => searchRef.current && searchRef.current.focus(), 20);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (it) => { close && close(); it.onClick && it.onClick(); };
  const ql = q.toLowerCase();
  const rows = items.map((it, i) => {
    if (it.sep) return { it, i, show: true };
    const lbl = `${it.label} ${it.sub || ''}`.toLowerCase();
    return { it, i, show: !ql || lbl.indexOf(ql) > -1 };
  });

  const cls = ['menu', search && 'menu--search', scored && 'menu--scored'].filter(Boolean).join(' ');
  const body = rows.filter((r) => r.show).map((r) => <MenuItem key={r.i} it={r.it} onPick={pick} />);

  return (
    <>
      <div  onClick={close} />
      <div ref={ref}  >
        {search ? (
          <>
            <div >
              <Icon name="search" size={13} />
              <input ref={searchRef}  placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div >{body}</div>
          </>
        ) : (
          body
        )}
      </div>
    </>
  );
}

// imperative opener with ui.js parity (one menu at a time)
let _openMenuHandle = null;
export function useMenu() {
  const { pushOverlay, density } = useAtmos();
  return (anchor, items, opts = {}) => {
    if (_openMenuHandle) { _openMenuHandle.close(); _openMenuHandle = null; }
    const el = anchor && anchor.getBoundingClientRect ? anchor : anchor?.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const search = opts.search != null ? opts.search : items.filter((i) => !i.sep).length >= 6;
    const handle = pushOverlay(({ close }) => (
      <Menu anchorRect={rect} items={items} search={search} placeholder={opts.placeholder} close={close} zoom={density} />
    ));
    _openMenuHandle = handle;
    return handle;
  };
}
