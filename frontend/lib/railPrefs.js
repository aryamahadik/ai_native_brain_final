'use client';
/* Master-rail layout preferences, shared by the rail itself (MasterPanel) and the place they are
   changed (Settings → Appearance → Layout).
 *
 * Kept in one module with an event, rather than each surface reading localStorage on mount, so the
 * toggle applies LIVE — flipping "fixed width" in Settings must lock the rail immediately, not on
 * the next reload. Same shape as lib/presence.js, which solves the identical two-surfaces-one-value
 * problem for status. */

const KEY_FIXED = 'masterRailFixed';
const EVT = 'atmos-rail-prefs-change';

/** The rail's standard width. Must match `defaultWidth` in MasterPanel's useResizable call and the
 *  `.side` default in app.css — when the width is locked, this is the width it locks to. */
export const RAIL_STANDARD_WIDTH = 216;

export function getRailFixed() {
  if (typeof window === 'undefined') return false;
  try { return localStorage.getItem(KEY_FIXED) === '1'; } catch { return false; }
}

export function setRailFixed(on) {
  try { localStorage.setItem(KEY_FIXED, on ? '1' : '0'); } catch { /* private mode */ }
  try { window.dispatchEvent(new CustomEvent(EVT, { detail: { fixed: !!on } })); } catch { /* ignore */ }
}

/** Subscribe to changes. Returns an unsubscribe. Also listens to `storage` so a second tab agrees. */
export function onRailFixed(cb) {
  if (typeof window === 'undefined') return () => {};
  const local = (e) => cb(!!(e.detail && e.detail.fixed));
  const cross = (e) => { if (e.key === KEY_FIXED) cb(e.newValue === '1'); };
  window.addEventListener(EVT, local);
  window.addEventListener('storage', cross);
  return () => {
    window.removeEventListener(EVT, local);
    window.removeEventListener('storage', cross);
  };
}
