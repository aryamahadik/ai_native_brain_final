'use client';
// AtmosProvider + OverlayHost — the foundation every atmos-ui overlay rides on.
//
// • Density: exposes {density,setDensity} (0.8 default, toggle .8/.9/1). The
//   density is applied by <AtmosRoot> to in-flow content and by the OverlayHost
//   to portaled overlays, so both render at the same zoom (the app 3/js/ui.js
//   trick: overlays live on <body> and carry their OWN zoom, so position:fixed
//   resolves against the true viewport — not the zoomed content box).
// • OverlayHost: a single portal node (`#atmos-overlay-root.atmos-ui`) appended
//   to <body>, OUTSIDE the zoomed app content. It carries the atmos scope class
//   (so overlays get tokens + verbatim styles) and mirrors density. Theme needs
//   no JS here — it is a child of <html data-theme>, and the scoped CSS keys off
//   `[data-theme="dark"] .atmos-ui`.
// • Generic overlay stack: pushOverlay(render) → {id, close}. Toast/Modal/Menu/
//   DatePicker/PersonCard (later units) each render through this one host.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

const AtmosCtx = createContext(null);

// toast kind → tone modifier + leading glyph (mirrors components/NotifyHost.js so both
// toast hosts look identical; an unknown kind falls back to the neutral accent tone).
const _TOAST_TONE = { success: ' toast--success', error: ' toast--error', danger: ' toast--error', warn: ' toast--warn' };
const _TOAST_ICON = { success: 'check', error: 'alertTriangle', danger: 'alertTriangle', warn: 'alertTriangle' };

export function useAtmos() {
  const ctx = useContext(AtmosCtx);
  if (!ctx) throw new Error('useAtmos must be used within <AtmosProvider>');
  return ctx;
}

let _oid = 0;
let _tid = 0;

// Adaptive app zoom — fit the whole app to the viewport so it reads well on any laptop/desktop.
// Baseline bumped +25% (2026-07-09) so the product reads comfortably at Chrome 100% zoom — what
// used to require the user manually running the browser at 125%. Small laptops sit at ~1.0 (was
// 0.8), larger monitors scale up toward 1.25 (was 1.0). Clamped to [1.0, 1.25]. Driven through the
// same density the overlays use, so anchored popovers stay pixel-consistent.
export function computeAutoZoom(w) {
  if (!w || w <= 1200) return 1;
  if (w >= 2000) return 1.25;
  return Math.round((1 + (w - 1200) * (0.25 / 800)) * 1000) / 1000; // 1.0@1200 → 1.25@2000
}

export function AtmosProvider({ children, density: densityProp = 1 }) {
  const [density, setDensityState] = useState(densityProp);
  const manualRef = useRef(false);
  // Density follows the viewport width (auto) until a manual density is explicitly chosen.
  const setDensity = useCallback((d) => { manualRef.current = true; setDensityState(d); }, []);
  useEffect(() => {
    const apply = () => { if (!manualRef.current) setDensityState(computeAutoZoom(window.innerWidth)); };
    apply();
    let t;
    const onResize = () => { clearTimeout(t); t = setTimeout(apply, 120); };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); clearTimeout(t); };
  }, []);
  const [overlays, setOverlays] = useState([]); // {id, render}
  const [toasts, setToasts] = useState([]); // {id, msg, kind}
  const [host, setHost] = useState(null);

  // theme is CSS-driven off <html data-theme>; we mirror it for consumers that
  // want to read/toggle it (e.g. a future theme switch).
  const [theme, setThemeState] = useState('dark');
  useEffect(() => {
    const read = () => setThemeState(document.documentElement.getAttribute('data-theme') || 'light');
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  const setTheme = useCallback((t) => {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('theme', t); } catch {}
    setThemeState(t);
  }, []);

  // create the single body-level overlay host once (client only)
  useEffect(() => {
    let node = document.getElementById('atmos-overlay-root');
    let owned = false;
    if (!node) {
      node = document.createElement('div');
      node.id = 'atmos-overlay-root';
      document.body.appendChild(node);
      owned = true;
    }
    // The host carries the atmos scope (tokens + styles) but is NOT zoomed — each
    // overlay sets its OWN zoom (the ui.js trick: overlays live on unzoomed <body>
    // so position:fixed resolves against the true viewport; the node self-zooms to
    // match density). Zooming the host too would double-zoom every overlay.
    node.className = 'atmos-ui';
    node.style.setProperty('--zoom', String(density));
    setHost(node);
    return () => { if (owned && node.parentNode) node.parentNode.removeChild(node); };
  }, []);

  // keep the host's density in sync
  useEffect(() => {
    if (host) host.style.setProperty('--zoom', String(density));
  }, [host, density]);

  /* FOLLOW NATIVE FULLSCREEN.
     While an element is fullscreen the browser paints only that element's subtree (the top layer)
     and hides the rest of the document. The overlay host lives on <body>, OUTSIDE any fullscreen
     element — so every Menu, Select and Toast rendered through it became invisible: the trigger
     depressed, the overlay mounted, and nothing appeared. (Found on the meeting window's Layout
     picker, which fullscreens `.mtg-room`; it is not specific to that surface.)
     Moving the host INTO the fullscreen element puts it back in the top layer. React portals hold a
     node reference, not a position, so the mounted subtree moves with it and nothing remounts.
     No-op until something actually goes fullscreen. */
  useEffect(() => {
    if (!host) return undefined;
    const reparent = () => {
      const target = document.fullscreenElement || document.body;
      if (host.parentNode !== target) target.appendChild(host);
    };
    reparent();
    document.addEventListener('fullscreenchange', reparent);
    return () => {
      document.removeEventListener('fullscreenchange', reparent);
      // never leave the host stranded inside an element that is about to disappear
      if (host.parentNode && host.parentNode !== document.body) document.body.appendChild(host);
    };
  }, [host]);

  const removeOverlay = useCallback((id) => {
    setOverlays((list) => list.filter((o) => o.id !== id));
  }, []);

  const pushOverlay = useCallback((render) => {
    const id = ++_oid;
    const close = () => removeOverlay(id);
    setOverlays((list) => [...list, { id, render, close }]);
    return { id, close };
  }, [removeOverlay]);

  // toast — `UI.toast(msg,{kind})`. One shared `.toast-wrap`, stacked, auto-dismiss.
  const toast = useCallback((msg, opts = {}) => {
    const id = ++_tid;
    setToasts((list) => [...list, { id, msg, kind: opts.kind || 'accent' }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), opts.ms || 2400);
    return id;
  }, []);

  const value = useMemo(
    () => ({ density, setDensity, theme, setTheme, pushOverlay, removeOverlay, toast, host, zoom: density }),
    [density, theme, setTheme, pushOverlay, removeOverlay, toast, host]
  );

  return (
    <AtmosCtx.Provider value={value}>
      {children}
      {host &&
        createPortal(
          <>
            {overlays.map((o) => (
              <React.Fragment key={o.id}>
                {typeof o.render === 'function' ? o.render({ close: o.close, id: o.id }) : o.render}
              </React.Fragment>
            ))}
            {toasts.length > 0 && (
              <div className="toast-wrap" style={{ zoom: density }}>
                {/* Same toast recipe as the app-level NotifyHost (bottom-right, tinted round
                    icon instead of the old left tone bar) so the two hosts are visually identical. */}
                {toasts.map((t) => (
                  <div key={t.id} className={`toast${_TOAST_TONE[t.kind] || ''}`}>
                    <span className="toast__ico" aria-hidden="true">
                      <Icon name={_TOAST_ICON[t.kind] || 'info'} size={13} />
                    </span>
                    <span className="toast__msg">{t.msg}</span>
                  </div>
                ))}
              </div>
            )}
          </>,
          host
        )}
    </AtmosCtx.Provider>
  );
}

export function useToast() {
  return useAtmos().toast;
}
