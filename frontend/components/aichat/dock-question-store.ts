"use client";

import { create } from "zustand";
import type { ReactNode } from "react";

// The ONE pending "AI is asking you something" question, lifted out of the thread so it can be
// docked directly above the composer (Claude Code / Codex / GPT put the thing you must answer
// against the input, not buried in the transcript where a streaming reply scrolls it away).
//
// This is the GENERIC version of the old scrape-only dock: ANY producer — a parked tool card
// (scrape config, the pre-investigation external-data gate) OR a plain React component that has
// no tool part at all (the "how do you want to split this into initiatives?" question the
// Generate-initiative button raises) — registers a `render(close)` here and it appears at the
// dock. One question shows at a time; a newer one replaces an older.
//
// zustand, and not a React context, because the producer (a message-list tool part, or an
// action-bar button) and the consumer (the composer footer) have no common ancestor to hang a
// provider on — and the store must survive the producer scrolling out of / unmounting from the
// message list while its question is still open at the dock.

export type DockQuestion = {
  /** unique id (a tool-call id, or a synthetic key) — a newer ask replaces an older one, and
   *  only its owner may clear it (a stale unmount must not close a newer one). */
  id: string;
  /** what to render at the dock. `close` clears THIS question (id-guarded). The form owns its
   *  own draft state — it is mounted once at the dock, keyed by id, so a new question starts clean. */
  render: (close: () => void) => ReactNode;
};

type DockState = {
  q: DockQuestion | null;
  open: (q: DockQuestion) => void;
  /** no-op unless `id` is still the docked question — a stale unmount must not close a newer one */
  close: (id: string) => void;
};

export const useDockQuestion = create<DockState>((set) => ({
  q: null,
  open: (q) => set((s) => (s.q && s.q.id === q.id ? s : { q })),
  close: (id) => set((s) => (s.q && s.q.id === id ? { q: null } : s)),
}));
