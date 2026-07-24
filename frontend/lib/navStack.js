'use client';

/* navStack — the app's real navigation stack, kept 1:1 with browser history.
 *
 * WHY: every in-app "Back" used to be a HARDCODED parent ("All initiatives", "All integrations"),
 * so going Products → an initiative → Back landed on the initiatives LIST, not on Products where
 * the user actually came from. And a hardcoded back can never agree with the browser's Back button.
 *
 * THE DESIGN: the browser IS the source of truth. This module never navigates by itself — `back()`
 * calls `window.history.back()`, and the shell's popstate handler restores the state. All this
 * module does is REMEMBER, for each browser history entry the shell created, what place it was
 * (section · detailId · sub · label) and WHERE we currently sit in that list. That is enough to
 * answer the only two questions a back button has:
 *     canBack()        – is there a previous in-app entry (vs. a hard-loaded deep link)?
 *     previousLabel()  – what is it called, so the button can say where it goes?
 * Because we never move the pointer ourselves, in-app Back and browser Back CANNOT diverge.
 *
 * OWNERSHIP: only app/AppShell.js calls `reset`/`record`/`syncToSeq` (it owns the URL⇆state sync).
 * Sections only ever use `back(fallback)` / `useNavStack()`.
 *
 * ADOPTING IT IN A SECTION — one line:
 *     import { back as navBack } from '@/lib/navStack';
 *     onBack={() => navBack(() => setOpen(null))}   // ← the old hardcoded action is now the FALLBACK
 * The fallback runs only when there is no previous in-app entry (someone opened the deep link
 * directly), which is exactly when the hardcoded parent is the right answer.
 */

import { useSyncExternalStore } from 'react';

const MAX = 60;   // plenty for a session; keeps the array from growing without bound

const EMPTY = Object.freeze({ canBack: false, previousLabel: '', depth: 0, entry: null });

let entries = [];   // [{ seq, path, section, detailId, sub, settingsCat, label }] — one per history entry
let index = -1;     // where we currently are in `entries`
let seq = 0;        // monotonic id stamped into each history entry, so popstate can locate itself
let snapshot = EMPTY;
const listeners = new Set();

function publish() {
  const prev = index > 0 ? entries[index - 1] : null;
  snapshot = {
    canBack: index > 0,
    previousLabel: (prev && prev.label) || '',
    depth: index + 1,
    entry: entries[index] || null,
  };
  listeners.forEach((l) => l());
}

function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function getSnapshot() { return snapshot; }
function getServerSnapshot() { return EMPTY; }

/* A fresh id for the history entry the shell is about to write. */
export function nextSeq() { seq += 1; return seq; }

/* Start a new stack (entering a workspace / switching workspace). `entry` becomes the bottom of
   the stack, so `canBack()` is false there — the shell can never send Back out of the app. */
export function reset(entry = null) {
  entries = entry ? [entry] : [];
  index = entries.length - 1;
  publish();
}

/* Mirror a history write. `mode` must match what the shell actually did:
   'push' → a new place (new entry, forward entries dropped) · 'replace' → same place, new details. */
export function record(entry, mode = 'push') {
  if (!entry) return;
  if (mode === 'replace' && index >= 0) {
    entries[index] = { ...entries[index], ...entry };
  } else {
    entries = entries.slice(0, index + 1);
    entries.push(entry);
    index = entries.length - 1;
    if (entries.length > MAX) {
      const drop = entries.length - MAX;
      entries = entries.slice(drop);
      index -= drop;
    }
  }
  publish();
}

/* Move the pointer to the entry the browser just traversed to (Back OR Forward). Returns false when
   that entry isn't ours — a pre-app entry, or history we lost across a reload — in which case we
   honestly report "no in-app history" rather than guessing, and the fallback parent takes over. */
export function syncToSeq(entrySeq) {
  const at = entrySeq == null ? -1 : entries.findIndex((e) => e && e.seq === entrySeq);
  if (at >= 0) {
    if (at !== index) { index = at; publish(); }
    return true;
  }
  reset(null);
  return false;
}

/* Rename the entry we are on (so `previousLabel` can read "Checkout promo failure" instead of
   "Initiatives" once the section knows the record's real name). */
export function labelEntry(label) {
  if (!label || index < 0 || !entries[index]) return;
  entries[index] = { ...entries[index], label: String(label) };
  publish();
}

export function canBack() { return index > 0; }
export function previousLabel() { return snapshot.previousLabel; }
export function currentEntry() { return entries[index] || null; }
/* The place Back would land on — so a caller that keeps its OWN in-section stack (Act's
   board → ticket → sub-ticket) can check whether the browser's previous entry is the same place
   before delegating to it, instead of assuming. */
export function previousEntry() { return index > 0 ? entries[index - 1] : null; }

/* THE in-app back action. Goes to the previous BROWSER entry (so the two can't disagree) and lets
   the shell's popstate handler restore the state. Returns true when it navigated.
   `fallback` runs only when there is no previous in-app entry (hard-loaded deep link). */
export function back(fallback) {
  if (index > 0) {
    try { window.history.back(); return true; } catch { /* fall through to the fallback */ }
  }
  if (typeof fallback === 'function') fallback();
  return false;
}

/* Reactive view of the stack, for a button that wants to hide itself / show where it goes. */
export function useNavStack() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { back, push: record, labelEntry, canBack: s.canBack, previousLabel: s.previousLabel, depth: s.depth };
}
