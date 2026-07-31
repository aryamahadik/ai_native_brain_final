"use client";

/* THE DRAFTED-PAGE CARD — what `draft_page` / `export_page` render in the transcript.
 *
 * The draft is a PREVIEW, not a page: `draft_page` writes nothing, so the user can ask for as many
 * revisions as they like and there is never anything to clean up. Each revision is a fresh
 * `draft_page` call, so each gets its own card, and the newest one owns the side panel.
 *
 * WHY EXPORT IS A DISPATCHED TURN RATHER THAN A DIRECT FETCH. `backend-thread-adapter`'s
 * `update()` is a deliberate no-op, so a result committed with `addResult` alone never reaches the
 * database — the card would re-render as "not exported yet" after a reload, next to a page that
 * very much exists. Dispatching a hidden turn makes the model call `export_page`, whose tool result
 * is an ordinary persisted message part. The outcome survives a reload because it is part of the
 * conversation, which is also where it belongs.
 */

import { useEffect, useRef, useState, type FC } from "react";
import { useAui, type ToolCallMessagePartComponent } from "@assistant-ui/react";
import { FileTextIcon, Loader2Icon, ExternalLinkIcon, CheckIcon } from "lucide-react";

import { usePanel, type DraftBlock } from "@/components/aichat/panel-store";

type DraftResult = {
  ok?: boolean;
  title?: string;
  icon?: string;
  blocks?: DraftBlock[];
  markdown?: string;
  stats?: { blocks?: number; types?: string[] };
  error?: string;
};

/** A friendly name per block type, for the "what's in it" line. Only the types
 *  `pages/authoring.py` can produce — anything else falls back to its own name. */
const TYPE_LABEL: Record<string, [string, string]> = {
  heading_1: ["heading", "headings"],
  heading_2: ["heading", "headings"],
  heading_3: ["heading", "headings"],
  paragraph: ["paragraph", "paragraphs"],
  bulleted_list_item: ["bullet", "bullets"],
  numbered_list_item: ["list item", "list items"],
  to_do: ["task", "tasks"],
  toggle: ["toggle", "toggles"],
  quote: ["quote", "quotes"],
  callout: ["callout", "callouts"],
  code: ["code block", "code blocks"],
  divider: ["divider", "dividers"],
  table: ["table", "tables"],
};

function summarise(blocks: DraftBlock[]): string {
  const counts = new Map<string, number>();
  for (const b of blocks) {
    // headings of any level read as one thing to a person
    const key = b.type.startsWith("heading_") ? "heading_1" : b.type;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const parts: string[] = [];
  for (const [t, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (t === "paragraph" || t === "divider") continue;   // structural noise, not worth naming
    const [one, many] = TYPE_LABEL[t] || [t.replace(/_/g, " "), `${t.replace(/_/g, " ")}s`];
    parts.push(`${n} ${n === 1 ? one : many}`);
    if (parts.length === 3) break;
  }
  return parts.join(" · ");
}

export const PageDraftCard: ToolCallMessagePartComponent = ({ toolCallId, result, status }) => {
  const r = (result ?? {}) as DraftResult;
  const blocks = r.blocks ?? [];
  const aui = useAui();
  const openDraft = usePanel((s) => s.openPageDraft);
  const openId = usePanel((s) => s.pageDraftId);
  const [sent, setSent] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /* Open the preview automatically the FIRST time this draft resolves — the whole point is to see
     it — but only ever for this card. Guarded on `pageDraftId` so re-rendering an OLD card (a
     scroll, a reload, a later revision arriving) can never yank the panel back to a stale draft. */
  const announced = useRef(false);
  useEffect(() => {
    if (announced.current || !r.ok || !blocks.length) return;
    announced.current = true;
    openDraft({ id: toolCallId, title: r.title || "Untitled", icon: r.icon, blocks });
  }, [r.ok, r.title, r.icon, blocks, toolCallId, openDraft]);

  if (status?.type === "running" || (!result && status?.type !== "incomplete")) {
    return (
      <div className="aui-pgcard">
        <Loader2Icon className="size-3.5 animate-spin" />
        <span className="aui-pgcard-title">Writing the page…</span>
      </div>
    );
  }

  if (!r.ok) {
    return (
      <div className="aui-pgcard aui-pgcard--err">
        <FileTextIcon className="size-3.5" />
        <span className="aui-pgcard-title">Couldn’t draft the page</span>
        {r.error ? <span className="aui-pgcard-sub">{r.error}</span> : null}
      </div>
    );
  }

  const isOpen = openId === toolCallId;
  const exportIt = () => {
    if (!alive.current || sent) return;
    setSent(true);
    try {
      aui.thread().append({
        content: [{ type: "text", text: "Export that page to Pages now." }],
        runConfig: aui.composer().getState().runConfig,
        metadata: { custom: { hidden: true } },
      });
    } catch {
      setSent(false);   // append unavailable — let them try again rather than freeze the button
    }
  };

  return (
    <div className="aui-pgcard">
      <FileTextIcon className="size-3.5 aui-pgcard-ico" />
      <div className="aui-pgcard-main">
        <div className="aui-pgcard-title">
          {r.icon ? <span aria-hidden="true">{r.icon} </span> : null}
          {r.title || "Untitled"}
        </div>
        <div className="aui-pgcard-sub">
          Draft · {blocks.length} block{blocks.length === 1 ? "" : "s"}
          {summarise(blocks) ? ` · ${summarise(blocks)}` : ""}
        </div>
      </div>
      <button
        type="button"
        className="aui-pgcard-btn"
        onClick={() =>
          openDraft({ id: toolCallId, title: r.title || "Untitled", icon: r.icon, blocks })
        }
      >
        {isOpen ? "Preview" : "Preview"}
      </button>
      <button type="button" className="aui-pgcard-btn aui-pgcard-btn--go" onClick={exportIt} disabled={sent}>
        {sent ? <Loader2Icon className="size-3 animate-spin" /> : null}
        {sent ? "Exporting…" : "Export to Pages"}
      </button>
    </div>
  );
};

type ExportResult = { ok?: boolean; page?: { id?: string; title?: string; icon?: string }; error?: string };

export const PageExportCard: ToolCallMessagePartComponent = ({ result, status }) => {
  const r = (result ?? {}) as ExportResult;
  if (status?.type === "running" || (!result && status?.type !== "incomplete")) {
    return (
      <div className="aui-pgcard">
        <Loader2Icon className="size-3.5 animate-spin" />
        <span className="aui-pgcard-title">Creating the page…</span>
      </div>
    );
  }
  if (!r.ok) {
    return (
      <div className="aui-pgcard aui-pgcard--err">
        <FileTextIcon className="size-3.5" />
        <span className="aui-pgcard-title">Couldn’t create the page</span>
        {r.error ? <span className="aui-pgcard-sub">{r.error}</span> : null}
      </div>
    );
  }
  const pid = r.page?.id || "";
  return (
    <div className="aui-pgcard aui-pgcard--done">
      <CheckIcon className="size-3.5 aui-pgcard-ico" />
      <div className="aui-pgcard-main">
        <div className="aui-pgcard-title">
          {r.page?.icon ? <span aria-hidden="true">{r.page.icon} </span> : null}
          {r.page?.title || "Untitled"}
        </div>
        <div className="aui-pgcard-sub">Created in Pages</div>
      </div>
      {pid ? (
        // A real navigation, not a router push: the chat lives inside the app shell and the Pages
        // section is a different shell section, so the deep link is the reliable way in.
        <a className="aui-pgcard-btn aui-pgcard-btn--go" href={`/?section=pages&page=${encodeURIComponent(pid)}`}>
          Open page <ExternalLinkIcon className="size-3" />
        </a>
      ) : null}
    </div>
  );
};

export const PageToolUIs: FC = () => null;
