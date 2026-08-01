'use client';
// Menu — the ONE dropdown/context-menu popover primitive. Verbatim port of
// `UI.menu(anchor, items, opts)` + `.menu` (atmosphor.css): sharp corners, self-
// zoom, flips left/up near the viewport edge, auto search box (forced or ≥6
// items), optional match-score column. Leading visual per `itemVisual` priority:
//   avatar (people) ▸ brand (tools/sources) ▸ colored dot (status) ▸ glyph icon.
//
// Item: { label, sub, avatar|brand|dot|icon, selected, danger, score, scoreBand,
//         scoreText, scoreTitle, hint, sep, head, disabled, onClick }.
// `sep` and `head` are structural rows, not choices: they cannot be picked, are never filtered out
// by the search box, and do not count towards the threshold that decides whether to show one.
//   score = 0-100 (drives the bar width). scoreText overrides the "N%" readout
//   (e.g. "8/10"); scoreTitle sets the score tooltip; hint sets the row tooltip.
//
// Use imperatively via useMenu(): const open = useMenu(); open(anchorEl, items, opts).
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  // An EMOJI leading visual — for menus whose items are user-chosen glyphs rather than UI icons
  // (a page template, a page's own icon). Sized to sit on the same 14px optical line as <Icon> so a
  // menu mixing the two does not look ragged.
  if (it.emoji) return <span className="menu__emoji" aria-hidden="true" style={{ fontSize: 14, lineHeight: 1, width: 14, textAlign: 'center' }}>{it.emoji}</span>;
  return null;
}

function MenuItem({ it, onPick }) {
  if (it.sep) return <div className="menu__sep" />;
  /* A GROUP HEADING — inert, like `sep`, but it names what follows. Needed the moment one menu holds
     two lists of the same shape: the meeting's audio picker stacks microphones over speakers, and
     both start with an entry called "System default", so without a heading the second list reads as
     a duplicate of the first. */
  if (it.head) return <div className="menu__head">{it.head}</div>;
  /* `disabled` is enforced here, not just styled. An item that LOOKS unavailable but still fires on
     click is worse than one that is simply absent — the caller has already decided the action cannot
     run (the page is locked, the AI is mid-request, the viewer cannot manage sharing), so the menu
     must not be the thing that lets it through. `pointer-events: none` also keeps the row from
     eating a click meant for the item behind it. */
  const off = !!it.disabled;
  const cls = ['menu__item', it.danger && 'menu__item--danger', it.selected && 'menu__item--on',
               off && 'menu__item--off'].filter(Boolean).join(' ');
  return (
    <div className={cls} aria-disabled={off || undefined}
         style={off ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
         onClick={off ? undefined : () => onPick(it)} title={it.hint || undefined}>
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
  const { density: providerDensity, host } = useAtmos();
  const resolvedZoom = zoom || providerDensity || 1;
  const [q, setQ] = useState('');
  const scored = items.some((it) => it && it.score != null);
  // useMenu builds a fresh `close` arrow on every provider render — via a ref it stays out of the
  // effect deps, so the listeners aren't torn down and re-added on unrelated re-renders.
  const closeRef = useRef(close);
  closeRef.current = close;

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
    // Esc closes the menu, and ONLY the menu: capture-phase so this runs before the bubble-phase Escape
    // of an enclosing Modal (both listen on document, so stopPropagation only wins from the earlier phase)
    // — otherwise Esc on a menu inside a modal would close the modal and leave the menu orphaned.
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current && closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    if (search && searchRef.current) setTimeout(() => searchRef.current && searchRef.current.focus(), 20);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      document.removeEventListener('keydown', onKey, true);
    };
    // `q` is a REAL dependency: filtering changes the menu's height, and a menu that was flipped up sits
    // bottom-pinned to that height — without re-positioning it detaches from its trigger as you type.
  }, [anchor, anchorRect, search, resolvedZoom, q]);

  const pick = (it) => { close && close(); it.onClick && it.onClick(); };
  const ql = q.toLowerCase();
  const rows = items.map((it, i) => {
    // structural rows carry no label to match against, so they are never filtered out by a query
    if (it.sep || it.head) return { it, i, show: true };
    const lbl = `${it.label} ${it.sub || ''}`.toLowerCase();
    return { it, i, show: !ql || lbl.indexOf(ql) > -1 };
  });

  const cls = ['menu', search && 'menu--search', scored && 'menu--scored'].filter(Boolean).join(' ');
  /* A structural row is not a choice, so it must not keep the menu looking populated. Filtering to
     nothing while a heading and a separator survived rendered two orphan labels where "No matches"
     belonged, and a heading whose whole group was filtered away introduced an empty group. So:
     decide the empty state on PICKABLE rows, and while a query is active keep a structural row only
     when a pickable row still follows it before the next structural one. */
  const shown = rows.filter((r) => r.show);
  const pickable = shown.filter((r) => !r.it.sep && !r.it.head);
  const visible = !ql ? shown : shown.filter((r, idx) => {
    if (!r.it.sep && !r.it.head) return true;
    const next = shown[idx + 1];
    return !!next && !next.it.sep && !next.it.head;
  });
  const body = pickable.length
    ? visible.map((r) => <MenuItem key={r.i} it={r.it} onPick={pick} />)
    : <div className="menu__empty">{q ? `No matches for “${q}”` : 'Nothing to choose'}</div>;

  const tree = (
    <>
      {/* --z-pop keeps the menu above EVERY app layer, including the floating meeting window
          (--z-float). It was `--z-modal + 2` (502), which the meeting overlay's 1200 buried: the
          green room's device dropdowns opened behind the window and were unreachable. Fallbacks
          preserve the original values if the tokens are ever absent. */}
      <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--z-pop, calc(var(--z-modal) + 1)) - 1)' }} onClick={close} />
      <div ref={ref} className={cls} style={{ zoom: resolvedZoom, zIndex: 'var(--z-pop, calc(var(--z-modal) + 2))', maxHeight: `calc((100vh - 16px) / ${resolvedZoom})` }}>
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

  // ALWAYS portal to the unzoomed body host — never render in place. A menu is `position:fixed` and
  // self-zooms to density; rendered inside the app shell (`.app{zoom:var(--zoom)}`) its effective zoom
  // would be density², so positionAnchored's divide-by-density lands it at density× too far right (at
  // density 1.19 a right-hand trigger threw its menu off-screen — the Act toolbar/board bug). Portaling
  // here makes the component correct wherever it is rendered, instead of relying on every call site
  // remembering to go through useMenu(). Measured in Chrome 145: fixed+zoom inside a zoomed ancestor is
  // double-zoomed; in the body host it is not. useMenu already renders inside `host`, so re-portaling
  // there is a no-op re-parent.
  return host ? createPortal(tree, host) : tree;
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
    // count only rows you could actually pick — separators and headings are not choices
    const search = opts.search != null ? opts.search : items.filter((i) => !i.sep && !i.head).length >= 6;
    // `self` is filled in below, before any close can fire — the guard drops the global on close so it
    // never closes an already-closed handle (a no-op that also pinned a stale provider closure forever).
    const self = {};
    const handle = pushOverlay(({ close }) => (
      <Menu anchor={el} anchorRect={rect} items={items} search={search} placeholder={opts.placeholder}
        close={() => { if (_openMenuHandle === self.handle) _openMenuHandle = null; close(); }}
        zoom={density} />
    ));
    self.handle = handle;
    _openMenuHandle = handle;
    return handle;
  };
}
