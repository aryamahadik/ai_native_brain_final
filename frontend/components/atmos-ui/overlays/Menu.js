'use client';
// Menu — the ONE dropdown/context-menu popover primitive. Verbatim port of
// `UI.menu(anchor, items, opts)` + `.menu` (atmosphor.css): sharp corners, self-
// zoom, flips left/up near the viewport edge, auto search box (forced or ≥6
// items), optional match-score column. Leading visual per `itemVisual` priority:
//   avatar (people) ▸ brand (tools/sources) ▸ colored dot (status) ▸ glyph icon.
//
// Item: { label, sub, avatar|brand|dot|icon, selected, danger, score, scoreBand,
//         scoreText, scoreTitle, hint, sep, onClick }.
//   score = 0-100 (drives the bar width). scoreText overrides the "N%" readout
//   (e.g. "8/10"); scoreTitle sets the score tooltip; hint sets the row tooltip.
//
// Use imperatively via useMenu(): const open = useMenu(); open(anchorEl, items, opts).
import React, { useLayoutEffect, useRef, useState } from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import { Avatar as RealAvatar } from '@/lib/avatars';
import BrandLogo from '../primitives/BrandLogo';
import { useAtmos } from '../AtmosProvider';
import { positionAnchored } from '../overlayPosition';

// leading visual — real-user avatar ▸ (name-seed) avatar ▸ brand ▸ dot ▸ icon
export function ItemVisual({ it }) {
  if (!it) return null;
  // a REAL workspace user: render their chosen DiceBear avatar (aN id). Detect a user option by avatarId being
  // PRESENT (even '' / null) or an avatarSeed → RealAvatar seed-falls-back so an avatar-less member still shows an
  // avatar (never a blank), matching Subnav's SubItem. Non-user options (no avatarId + no avatarSeed) fall through.
  if (it.avatarId !== undefined || it.avatarSeed) return <RealAvatar id={it.avatarId} seed={it.avatarSeed || it.avatar || it.label} size={20} rounded style={{ borderRadius: '50%' }} />;
  if (it.avatar) return <Avatar name={it.avatar} size="sm" />;
  if (it.brand) return <BrandLogo name={it.brand} size={16} />;
  if (it.dot) return <span className="menu__dot" style={{ background: it.dot }} />;
  if (it.icon) return <Icon name={it.icon} size={14} />;
  return null;
}

function MenuItem({ it, onPick }) {
  if (it.sep) return <div className="menu__sep" />;
  const cls = ['menu__item', it.danger && 'menu__item--danger', it.selected && 'menu__item--on'].filter(Boolean).join(' ');
  return (
    <div className={cls} onClick={() => onPick(it)} title={it.hint || undefined}>
      <ItemVisual it={it} />
      <span className="menu__item-t">{it.label}</span>
      {it.sub && <span className="menu__item-sub">{it.sub}</span>}
      {it.score != null && (
        <span className={`menu__item-score menu__item-score--${it.scoreBand || 'mid'}`} title={it.scoreTitle || `${it.score}% match for this ticket`}>
          <span className="bar bar--thin menu__item-score-bar"><span className="bar__fill" style={{ width: `${it.score}%` }} /></span>
          <span className="menu__item-score-n">
            {it.scoreText != null ? it.scoreText : <>{it.score}<span className="menu__item-score-pct">%</span></>}
          </span>
        </span>
      )}
      {it.selected && <span className="menu__item-ck"><Icon name="check" size={14} /></span>}
    </div>
  );
}

export function Menu({ anchor, anchorRect, items = [], search = false, placeholder = 'Search…', close, zoom }) {
  const ref = useRef(null);
  const searchRef = useRef(null);
  const { density: providerDensity } = useAtmos();
  const resolvedZoom = zoom || providerDensity || 1;
  const [q, setQ] = useState('');
  const scored = items.some((it) => it && it.score != null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let frame = null;
    const position = () => {
      const rect = anchor?.getBoundingClientRect?.() || anchorRect;
      if (!rect) return;
      const { left, top } = positionAnchored(rect, node, { z: resolvedZoom, gap: 4 });
      node.style.left = left + 'px';
      node.style.top = top + 'px';
    };
    position();
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    // Anchors move when an app pane scrolls, the window is resized or browser zoom changes. Re-measuring
    // the live element keeps every menu (owner, assignee, selects, contextual menus) attached to its trigger.
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    if (search && searchRef.current) setTimeout(() => searchRef.current && searchRef.current.focus(), 20);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [anchor, anchorRect, search, resolvedZoom]);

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
      <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-modal) + 1)' }} onClick={close} />
      <div ref={ref} className={cls} style={{ zoom: resolvedZoom, zIndex: 'calc(var(--z-modal) + 2)', maxHeight: `calc((100vh - 16px) / ${resolvedZoom})` }}>
        {search ? (
          <>
            <div className="menu__search">
              <Icon name="search" size={13} />
              <input ref={searchRef} className="menu__sinput" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="menu__list">{body}</div>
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
      <Menu anchor={el} anchorRect={rect} items={items} search={search} placeholder={opts.placeholder} close={close} zoom={density} />
    ));
    _openMenuHandle = handle;
    return handle;
  };
}
