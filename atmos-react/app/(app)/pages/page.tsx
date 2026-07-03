"use client";
/* PAGES — Notion-grade docs (faithful port of app/js/views/pages.js).
   Main = the rendered document; the doc tree lives in the contextual subnav
   (see ./Subnav.tsx). Selection is shared via the `?p=<id>` search param.

   Real Notion feel: neutral grey callouts (color opt-in only, never forced
   orange), two-column / quote / toggle / emoji / checkbox blocks, drag handles
   on hover, and an editable-looking "type / for blocks" trailing row.

   Static markup → real atmosphor classes (doc, doc__row, callout, doc__quote,
   doc__toggle, doc__cols, doc__cb, check…). Interactive → atmos-ui (useToast).
   Inline color/spacing/type via var(--token); literal px kept as in the source. */
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar, Button, IconButton, Menu, useToast, type MenuItem } from "@/components/atmos-ui";
import { memberName } from "@/lib/data";
import {
  DEFAULT_PAGE,
  getPageDoc,
  type DocBlock,
  type PageDoc,
} from "@/lib/data/pages";

/* Each block sits in a hoverable row with a drag handle, EXCEPT structural
   blocks (divider / cols) which render edge-to-edge in the reference. */
function Row({ children }: { children: React.ReactNode }) {
  return (
    <div className="doc__row">
      <span className="doc__handle">
        <Icon name="dots" size={14} />
      </span>
      {children}
    </div>
  );
}

/* A single checklist item — toggles done/strikethrough on click (local state). */
function CheckBlock({ text, done }: { text: string; done: boolean }) {
  const [on, setOn] = useState(done);
  return (
    <Row>
      <div
        className="doc__cb"
        onClick={() => setOn((v) => !v)}
        style={{ cursor: "pointer" }}
      >
        <span className={`check${on ? " check--on" : ""}`} style={{ marginTop: "3px" }}>
          {on && <Icon name="check" size={11} />}
        </span>
        <span
          className="doc__cbtext"
          style={
            on
              ? { color: "var(--text-3)", textDecoration: "line-through" }
              : undefined
          }
        >
          {text}
        </span>
      </div>
    </Row>
  );
}

function Block({ block }: { block: DocBlock }) {
  switch (block.type) {
    case "h2":
      return (
        <Row>
          <h2>{block.text}</h2>
        </Row>
      );
    case "callout":
      return (
        <Row>
          {/* neutral by default; color is opt-in via `accent`, never forced */}
          <div className={`callout${block.accent ? " callout--accent" : ""}`}>
            <span className="callout__i">{block.emoji}</span>
            <span>{block.text}</span>
          </div>
        </Row>
      );
    case "quote":
      return (
        <Row>
          <div className="doc__quote">{block.text}</div>
        </Row>
      );
    case "divider":
      return <hr className="doc__divider" />;
    case "toggle":
      return (
        <Row>
          <details className="doc__toggle">
            <summary>
              <Icon name="chevRight" size={14} />
              {block.summary}
            </summary>
            <div className="doc__inner">{block.body}</div>
          </details>
        </Row>
      );
    case "cols":
      return (
        <div className="doc__cols">
          {block.cols.map((c, i) => (
            <div key={i}>
              <div
                className="strong"
                style={{ fontSize: "var(--t-sm)", marginBottom: "4px" }}
              >
                {c.head}
              </div>
              <p style={{ fontSize: "var(--t-body)", margin: 0, color: "var(--text-2)" }}>
                {c.body}
              </p>
            </div>
          ))}
        </div>
      );
    case "check":
      return <CheckBlock text={block.text} done={block.done} />;
    case "p":
    default:
      return (
        <Row>
          <p>{block.text}</p>
        </Row>
      );
  }
}

function Document() {
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const sel = params.get("p") || DEFAULT_PAGE;
  const [doc, setDoc] = useState<PageDoc | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreAnchor = useRef<HTMLElement | null>(null);

  const docMenu: MenuItem[] = [
    { label: "Copy link", icon: "link", onClick: () => toast("Page link copied", { kind: "success" }) },
    { label: "Duplicate", icon: "copy", onClick: () => toast("Page duplicated", { kind: "accent" }) },
    { label: "Export as PDF", icon: "upload", onClick: () => toast("Exporting page as PDF…", { kind: "accent" }) },
    { sep: true, label: "" },
    { label: "Delete page", icon: "trash", danger: true, onClick: () => toast("Delete page (prototype)", { kind: "danger" }) },
  ];

  useEffect(() => {
    // swap getPageDoc() body for fetch() to wire the backend
    let live = true;
    getPageDoc(sel).then((d) => live && setDoc(d));
    return () => {
      live = false;
    };
  }, [sel]);

  const blockCount = useMemo(() => doc?.blocks.length ?? 0, [doc]);
  if (!doc) return <div className="view__pad" style={{ paddingTop: "18px" }} />;

  return (
    <div className="view__pad" style={{ paddingTop: "18px" }}>
      <div className="doc fade-in">
        {/* meta row: crumb · edited-by · Share · overflow */}
        <div className="row gap2" style={{ marginBottom: "22px" }}>
          <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>
            {doc.crumb}
          </span>
          <span className="grow" />
          <span className="status" style={{ fontSize: "var(--t-xs)" }}>
            <Avatar name={memberName(doc.by)} size="sm" />
            edited {doc.when} ago
          </span>
          <Button variant="ghost" size="sm" onClick={() => toast("Share & permissions (prototype)")}>
            <Icon name="users" size={14} />
            Share
          </Button>
          <IconButton
            size="sm"
            aria-label="More"
            onClick={(e) => { moreAnchor.current = e.currentTarget; setMoreOpen((o) => !o); }}
          >
            <Icon name="dots" size={15} />
          </IconButton>
        </div>
        <Menu anchorEl={moreAnchor.current} open={moreOpen} onClose={() => setMoreOpen(false)} items={docMenu} />

        <div className="doc__icon">{doc.icon || "📄"}</div>
        <h1>{doc.title}</h1>

        <div className="row gap2" style={{ margin: "8px 0 24px" }}>
          <a
            className="chip chip--mono"
            href="/initiatives/i1"
            style={{ cursor: "pointer" }}
            onClick={(e) => { e.preventDefault(); router.push("/initiatives/i1"); }}
          >
            <Icon name="link" size={11} />
            LINKED · PROMO-CODE FAILURES
          </a>
          <span className="chip chip--mono">{blockCount} BLOCKS</span>
        </div>

        {doc.blocks.map((b, i) => (
          <Block key={i} block={b} />
        ))}

        {/* editable-looking trailing row (the Notion "type / for blocks" affordance) */}
        <div className="doc__row" style={{ marginTop: "10px" }}>
          <div
            className="row gap2 faint"
            style={{ fontSize: "var(--t-sm)", cursor: "text" }}
          >
            <span style={{ opacity: 0.6 }}>
              <Icon name="plus" size={14} />
            </span>
            Type / for blocks, or just write…
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PagesScreen() {
  return (
    <Suspense fallback={<div className="view__pad" style={{ paddingTop: "18px" }} />}>
      <Document />
    </Suspense>
  );
}
