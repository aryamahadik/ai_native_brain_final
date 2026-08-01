"use client";

import { create } from "zustand";

// Shared open/close state for the chat's ONE right-docked side panel. Four contents share
// the mount: the live web-scrape detail (logs / pages / items / stop), the Grok-style
// source detail, a KG record detail (opened from an investigation citation — reuses the
// Data section's own NodeDetailBody so a citation and a Data-table row show the identical
// detail), and an ARTIFACT — an attached file, rendered as itself (image / pdf / office /
// media) alongside the exact text the model was given for it.
// Deliberately NOT persisted (unlike model-store): a live scrape id must not
// survive a reload, or a reopened tab would poll a job that is long gone.
//
// zustand rather than a React context because tool cards are registered globally via
// useAssistantToolUI and a non-React caller needs to be able to fire
// `usePanel.getState().openScrape(...)` straight from an event handler.

/* NOTE ON NAMING: "artifact" here means an UPLOADED FILE (it predates this) and "html" means a
   model-authored HTML document. Two different things — do not merge their payloads. */
export type PanelKind = "scrape" | "sources" | "record" | "artifact" | "page" | "html";

/** One block of a page the AI has DRAFTED but not created — the same shape `pages.store` holds,
 *  because the draft is normalized through the real validator server-side before it ever reaches
 *  the panel. So what renders here is exactly what "Export to Pages" will write. */
export type DraftBlock = {
  id: string;
  type: string;
  text?: string;
  checked?: boolean;
  collapsed?: boolean;
  language?: string;
  icon?: string;
  depth?: number;
  header?: string[];
  rows?: string[][];
};

export type PanelSource = {
  url: string;
  title: string;
  domain: string;
  snippet: string;
  index: number;
  /** true = the page was actually OPENED and read; false/undefined = only seen as a search snippet */
  read?: boolean;
  /** publication date, when the page declared or exposed one */
  date?: string | null;
  /** 'high' = publisher-declared (JSON-LD/meta); 'medium' = inferred, treat as approximate */
  dateConfidence?: string | null;
};

type PanelState = {
  open: boolean;
  kind: PanelKind | null;
  /** WHICH THREAD this panel belongs to. The panel is a single global (zustand) mount shared by every
   *  thread, and it carried no owner — so opening a preview in one conversation and switching to
   *  another left the FIRST thread's artifact docked beside the SECOND thread's messages, looking
   *  like it belonged there. `syncThread` closes it on a real switch. Null = opened before a thread
   *  was known; treated as belonging to whatever thread is active, so it is never closed spuriously. */
  ownerThreadId: string | null;
  /** the backend's `ws<YYYYMMDDHHMMSS>` job id, when the panel is showing a scrape */
  scrapeId: string | null;
  /** what is being scraped — the panel title */
  query: string;
  /** seed URLs the scrape was started with (shown as its source list) */
  seeds: string[];
  sources: PanelSource[];
  activeUrl: string | null;
  /** the kg_nodes.node_id of the record showing, when the panel is kind="record" */
  recordId: string | null;
  /** the citation's own label text — shown as the panel title while the fetch resolves */
  recordLabel: string;
  /** the storage item id of the attachment showing, when the panel is kind="artifact" */
  artifactId: string | null;
  /** name + mime carried from the chip, so the header is right before the fetch resolves */
  artifactName: string;
  artifactMime: string;
  /** the drafted page showing, when the panel is kind="page" */
  pageTitle: string;
  pageIcon: string;
  pageBlocks: DraftBlock[];
  /** which tool call this draft belongs to — lets a later revision REPLACE the open preview
   *  instead of stacking a second one the user has to close */
  pageDraftId: string;
  /** the rendered HTML document showing, when the panel is kind="html" */
  htmlDoc: string;
  htmlTitle: string;
  htmlDraftId: string;
  openScrape: (query: string, scrapeId: string | null, seeds?: string[]) => void;
  openSources: (sources: PanelSource[], activeUrl?: string | null) => void;
  openRecord: (nodeId: string, label?: string) => void;
  openArtifact: (id: string, name?: string, mime?: string) => void;
  openPageDraft: (d: { id: string; title: string; icon?: string; blocks: DraftBlock[] }) => void;
  openHtml: (d: { id: string; title: string; html: string }) => void;
  close: () => void;
  /** Called by the chat shell whenever the active thread changes. Closes a panel that belongs to a
   *  DIFFERENT thread; leaves an unowned or same-thread panel alone. */
  syncThread: (threadId: string | null) => void;
};

export const usePanel = create<PanelState>((set) => ({
  open: false,
  kind: null,
  scrapeId: null,
  query: "",
  seeds: [],
  sources: [],
  activeUrl: null,
  recordId: null,
  recordLabel: "",
  artifactId: null,
  artifactName: "",
  artifactMime: "",
  pageTitle: "",
  pageIcon: "",
  pageBlocks: [],
  pageDraftId: "",
  htmlDoc: "",
  htmlTitle: "",
  htmlDraftId: "",
  ownerThreadId: null,
  openScrape: (query, scrapeId, seeds = []) =>
    set({ open: true, kind: "scrape", query, scrapeId, seeds, ownerThreadId: activeThreadId }),
  openSources: (sources, activeUrl = null) =>
    set({ open: true, kind: "sources", sources, activeUrl, ownerThreadId: activeThreadId }),
  openRecord: (nodeId, label = "") =>
    set({ open: true, kind: "record", recordId: nodeId, recordLabel: label,
          ownerThreadId: activeThreadId }),
  openArtifact: (id, name = "", mime = "") =>
    set({ open: true, kind: "artifact", artifactId: id, artifactName: name, artifactMime: mime,
          ownerThreadId: activeThreadId }),
  openPageDraft: (d) =>
    set({ open: true, kind: "page", pageDraftId: d.id, pageTitle: d.title,
          pageIcon: d.icon || "", pageBlocks: d.blocks || [],
          ownerThreadId: activeThreadId }),
  openHtml: (d) =>
    set({ open: true, kind: "html", htmlDraftId: d.id, htmlTitle: d.title, htmlDoc: d.html,
          ownerThreadId: activeThreadId }),
  // Only `open` flips. The payload is kept so the exit animation still has something to
  // render — the panel unmounts on the EXIT_MS timer, not the instant open goes false.
  close: () => set({ open: false }),
  syncThread: (threadId) => {
    activeThreadId = threadId ?? null;
    const st = usePanel.getState();
    // Close ONLY a panel that demonstrably belongs to a different thread. An unowned panel
    // (opened before the thread id was known) is adopted rather than closed, so a legitimate
    // preview is never yanked away mid-look.
    if (st.open && st.ownerThreadId && st.ownerThreadId !== activeThreadId) {
      set({ open: false });
    } else if (st.open && !st.ownerThreadId) {
      set({ ownerThreadId: activeThreadId });
    }
  },
}));

/** The thread a panel opened from. Module-level rather than store state because every `openX` is
 *  called from non-React code paths (tool-UI callbacks, event handlers) that have no access to the
 *  chat's React context — the same reason this store is zustand and not a context in the first place. */
let activeThreadId: string | null = null;
