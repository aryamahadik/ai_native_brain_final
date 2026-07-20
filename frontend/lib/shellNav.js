'use client';

// Shared, in-memory route context for the shell TopBar.  Section pages can
// describe their current nested location (and the exact action that returns to
// the parent) without each page having to render a second, competing back bar.
import { useSyncExternalStore } from 'react';

const EMPTY = Object.freeze({ section: '', trail: [], back: null, onRoot: null });
let snapshot = EMPTY;
const listeners = new Set();

function emit(next) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export function setShellNav({ section, trail = [], back = null, onRoot = null } = {}) {
  emit({
    section: section || '',
    trail: (Array.isArray(trail) ? trail : []).filter((item) => item?.label),
    back: back?.label && typeof back?.onClick === 'function' ? back : null,
    onRoot: typeof onRoot === 'function' ? onRoot : null,
  });
}

export function clearShellNav(section = '') {
  if (!section || snapshot.section === section) emit(EMPTY);
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return snapshot;
}

/* Imperative read, for callers OUTSIDE React render (the shell's navigate handler).
   `onRoot` is the section's own "go back to my root view" action — the same one the root
   breadcrumb fires — so clicking an already-active sidebar item can reuse it instead of every
   section growing a second, parallel reset path. */
export function getShellNav() {
  return snapshot;
}

export function useShellNav(section) {
  const value = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
  return value.section === section ? value : EMPTY;
}
