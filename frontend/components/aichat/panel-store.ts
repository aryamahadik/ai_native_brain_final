"use client";

import { create } from "zustand";

// Shared open/close state for the chat's ONE right-docked side panel. Two contents share
// the mount: the live web-scrape detail (logs / pages / items / stop) and the Grok-style
// source detail. Deliberately NOT persisted (unlike model-store): a live scrape id must not
// survive a reload, or a reopened tab would poll a job that is long gone.
//
// zustand rather than a React context because tool cards are registered globally via
// useAssistantToolUI and a non-React caller needs to be able to fire
// `usePanel.getState().openScrape(...)` straight from an event handler.

export type PanelKind = "scrape" | "sources";

export type PanelSource = {
  url: string;
  title: string;
  domain: string;
  snippet: string;
  index: number;
};

type PanelState = {
  open: boolean;
  kind: PanelKind | null;
  /** the backend's `ws<YYYYMMDDHHMMSS>` job id, when the panel is showing a scrape */
  scrapeId: string | null;
  /** what is being scraped — the panel title */
  query: string;
  /** seed URLs the scrape was started with (shown as its source list) */
  seeds: string[];
  sources: PanelSource[];
  activeUrl: string | null;
  openScrape: (query: string, scrapeId: string | null, seeds?: string[]) => void;
  openSources: (sources: PanelSource[], activeUrl?: string | null) => void;
  close: () => void;
};

export const usePanel = create<PanelState>((set) => ({
  open: false,
  kind: null,
  scrapeId: null,
  query: "",
  seeds: [],
  sources: [],
  activeUrl: null,
  openScrape: (query, scrapeId, seeds = []) =>
    set({ open: true, kind: "scrape", query, scrapeId, seeds }),
  openSources: (sources, activeUrl = null) =>
    set({ open: true, kind: "sources", sources, activeUrl }),
  // Only `open` flips. The payload is kept so the exit animation still has something to
  // render — the panel unmounts on the EXIT_MS timer, not the instant open goes false.
  close: () => set({ open: false }),
}));
