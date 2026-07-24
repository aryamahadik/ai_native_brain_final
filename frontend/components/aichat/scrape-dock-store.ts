"use client";

import { create } from "zustand";

// The ONE pending AI-web-scrape config question, lifted out of the thread so it can be
// docked directly above the composer (Claude Code / Codex ask their question attached to
// the input, not buried in the transcript).
//
// zustand, and not a React context, for the same reason panel-store is: the tool card is
// registered globally through useAssistantToolUI, so the producer (a tool part somewhere
// in the message list) and the consumer (the composer footer) have no common ancestor to
// hang a provider on.
//
// `addResult` is what commits the answer back onto the tool part, which is what freezes
// the card and persists it into the thread — so the docked form stays the same
// human-in-the-loop step it was inline, only relocated.

export type ScrapeAsk = {
  /** the tool call id — a newer ask replaces an older one, and only its owner may clear it */
  id: string;
  query: string;
  /** STABLE wrapper around the part's addResult (see ScrapeConfigCard) */
  addResult: (result: unknown) => void;
};

type ScrapeAskState = {
  ask: ScrapeAsk | null;
  open: (ask: ScrapeAsk) => void;
  /** no-op unless `id` is still the docked ask — a stale unmount must not close a newer one */
  close: (id: string) => void;
};

export const useScrapeAsk = create<ScrapeAskState>((set) => ({
  ask: null,
  open: (ask) =>
    set((s) => (s.ask && s.ask.id === ask.id && s.ask.query === ask.query ? s : { ask })),
  close: (id) => set((s) => (s.ask && s.ask.id === id ? { ask: null } : s)),
}));
