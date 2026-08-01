"use client";

/* The "attach a page" picker.
 *
 * A page is not a file on your disk — you do not remember its filename, you remember roughly what it
 * was called and where it sits. So this is a SEARCH surface, not a file dialog: everything the user
 * may see is loaded once, filtered as they type, and selectable with the keyboard alone. It is built
 * on the same cmdk `Command` + `Dialog` primitives the rest of the app uses (components/ui), so it
 * inherits the app's tokens, focus rings and dark/light behaviour rather than inventing a second
 * visual language inside the chat.
 *
 * MULTI-SELECT IS THE DEFAULT because the real request is almost never one page — it is "here is the
 * spec and the research doc, now answer". Selections survive typing (a filter that silently drops
 * what you already ticked is how people lose work), and the footer always states the count so the
 * primary action is never ambiguous.
 *
 * PRIVACY: the list comes from `/api/pages`, which filters through the store's own `_can_see`, and
 * the attach endpoint re-checks the same rule server-side — the ids in this component are client
 * input and are never trusted on their own.
 */

import { useEffect, useMemo, useRef, useState, type FC } from "react";
import { FileTextIcon, LoaderIcon, LockIcon, SearchIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { listAttachablePages } from "@/lib/chatFiles";
import { cn } from "@/lib/utils";

export type PickablePage = {
  id: string;
  title: string;
  icon?: string;
  parent_id?: string | null;
  visibility?: string;
  updated_at?: string;
};

/** A page's icon. The stored value is an emoji, `img:<url>` or `logo:<id>` (§0bt) — only the emoji
 *  can be shown inline here, and the other two fall back to a neutral glyph rather than printing
 *  their own raw string, which is what a naive render would do. */
const PageGlyph: FC<{ icon?: string; className?: string }> = ({ icon, className }) => {
  const emoji = icon && !icon.startsWith("img:") && !icon.startsWith("logo:") ? icon : "";
  if (emoji) {
    return (
      <span className={cn("shrink-0 text-base leading-none", className)} aria-hidden>
        {emoji}
      </span>
    );
  }
  return <FileTextIcon className={cn("size-4 shrink-0 opacity-60", className)} aria-hidden />;
};

/** "Updated 3 days ago" — relative, because on a page list the absolute date is noise and recency
 *  is the thing people actually scan for. */
function relTime(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return "just now";
  const m = s / 60;
  if (m < 60) return `${Math.round(m)}m ago`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)}h ago`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d ago`;
  const mo = d / 30;
  return mo < 12 ? `${Math.round(mo)}mo ago` : `${Math.round(mo / 12)}y ago`;
}

export type PagePickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with every page the user chose. */
  onAttach: (pages: PickablePage[]) => void;
};

export const PagePicker: FC<PagePickerProps> = ({ open, onOpenChange, onAttach }) => {
  const [pages, setPages] = useState<PickablePage[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, PickablePage>>({});
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Load once per opening. A page list changes rarely, but it changes — caching it across opens
  // would show a page the user just created as missing, which reads as a bug in Pages.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPages(null);
    setError("");
    setPicked({});
    setQuery("");
    listAttachablePages()
      .then((r) => {
        if (!alive) return;
        const list = Array.isArray(r?.pages) ? (r.pages as PickablePage[]) : [];
        setPages(list);
        if (!r?.ok && !list.length) setError("Could not load your pages.");
      })
      .catch(() => alive && setError("Could not load your pages."));
    return () => {
      alive = false;
    };
  }, [open]);

  // A breadcrumb makes two pages called "Notes" tellable apart, which is the single most common
  // reason a picker is frustrating. Built from parent_id, capped at one level: the full ancestry is
  // longer than the title and would push it out of view.
  const titleById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const p of pages || []) m[p.id] = p.title || "Untitled";
    return m;
  }, [pages]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = (pages || []).map((p) => ({
      ...p,
      title: (p.title || "").trim() || "Untitled",
      parentTitle: p.parent_id ? titleById[p.parent_id] || "" : "",
    }));
    const matched = q
      ? all.filter(
          (p) =>
            p.title.toLowerCase().includes(q) || p.parentTitle.toLowerCase().includes(q),
        )
      : all;
    // Anything already ticked stays visible even when the filter would hide it — otherwise a
    // selection silently disappears and the count in the footer stops matching the list.
    const shownIds = new Set(matched.map((p) => p.id));
    const stuck = all.filter((p) => picked[p.id] && !shownIds.has(p.id));
    return [...matched, ...stuck];
  }, [pages, query, picked, titleById]);

  const chosen = Object.values(picked);

  const toggle = (p: PickablePage) =>
    setPicked((prev) => {
      const next = { ...prev };
      if (next[p.id]) delete next[p.id];
      else next[p.id] = p;
      return next;
    });

  const commit = (list: PickablePage[]) => {
    if (!list.length) return;
    onAttach(list);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="aui-page-picker overflow-hidden p-0 sm:max-w-[560px]"
        onOpenAutoFocus={(e) => {
          // Focus the SEARCH box, not the dialog. The first thing anyone does here is type.
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">Attach pages</DialogTitle>

        <Command
          shouldFilter={false}
          className="[&_[cmdk-list]]:max-h-[min(60vh,420px)]"
          // Enter with nothing highlighted still submits what is ticked — a user who has picked
          // three pages and pressed Enter means "attach them", not "attach whatever the cursor is on".
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              commit(chosen);
            }
          }}
        >
          <div className="flex items-center gap-2 border-b px-3">
            <SearchIcon className="size-4 shrink-0 opacity-50" aria-hidden />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pages…"
              aria-label="Search pages"
              className="flex h-11 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
            />
          </div>

          <CommandList>
            {pages === null && !error ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <LoaderIcon className="size-4 animate-spin" aria-hidden />
                Loading your pages…
              </div>
            ) : error ? (
              <div className="py-10 text-center text-sm text-muted-foreground">{error}</div>
            ) : !rows.length ? (
              <CommandEmpty className="py-10 text-center text-sm text-muted-foreground">
                {query.trim()
                  ? `No page matches “${query.trim()}”.`
                  : "You have no pages yet. Create one in the Pages section."}
              </CommandEmpty>
            ) : (
              <CommandGroup className="p-1.5">
                {rows.map((p) => {
                  const on = !!picked[p.id];
                  return (
                    <CommandItem
                      key={p.id}
                      value={p.id}
                      onSelect={() => toggle(p)}
                      className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2"
                    >
                      <span
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
                          on
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-muted-foreground/35",
                        )}
                        aria-hidden
                      >
                        {on ? (
                          <svg viewBox="0 0 12 12" className="size-3" fill="none">
                            <path
                              d="M2.5 6.2 4.8 8.5 9.5 3.8"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </span>

                      <PageGlyph icon={p.icon} />

                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{p.title}</span>
                          {p.visibility === "private" ? (
                            <LockIcon className="size-3 shrink-0 opacity-45" aria-label="Private page" />
                          ) : null}
                        </span>
                        {p.parentTitle ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            in {p.parentTitle}
                          </span>
                        ) : null}
                      </span>

                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {relTime(p.updated_at)}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>

        <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5">
          <span className="text-xs text-muted-foreground">
            {chosen.length
              ? `${chosen.length} page${chosen.length > 1 ? "s" : ""} selected`
              : "Select the pages the AI should read"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!chosen.length}
              onClick={() => commit(chosen)}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity disabled:opacity-40"
            >
              {chosen.length > 1 ? `Attach ${chosen.length} pages` : "Attach page"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
