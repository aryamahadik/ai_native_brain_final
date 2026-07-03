"use client";
/* ============================================================================
   Help & docs — ported from app/js/views/help.js
   Three columns: (subnav docs tree lives in the shell) → article with rich
   blocks → "on this page" rail. Block renderer supports headings (anchored),
   prose w/ inline code + xrefs, callouts, code (copy + light highlight), steps,
   API param tables, lists, cols, quotes. Uses real atmosphor classes verbatim;
   interactions (copy, helpful, ask, contact, TOC scroll-spy) go through React.
   ============================================================================ */
import {
  Fragment, useCallback, useEffect, useMemo, useState,
  type CSSProperties, type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import Icon from "@/components/Icon";
import { useToast } from "@/components/atmos-ui";
import {
  CATS, DOCS, ORDER, getDoc,
  type HelpDoc, type DocBlock, type CalloutKind,
} from "@/lib/data/help";

/* ── icons ────────────────────────────────────────────────────────────────────
   Ported from app/js/icons.js so the doc glyphs match the reference exactly.
   (The shared Icon.tsx set doesn't yet carry copy/clock/refresh/link — noted in
   the summary; these local paths are the source-of-truth glyphs help.js uses.) */
const ICON_PATHS: Record<string, ReactNode> = {
  chevRight: <path d="m9 6 6 6-6 6" />,
  chevLeft: <path d="m15 6-6 6 6 6" />,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  link: <><path d="M9 15 15 9" /><path d="M11 7l1-1a3.5 3.5 0 0 1 5 5l-1 1M13 17l-1 1a3.5 3.5 0 0 1-5-5l1-1" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  refresh: <><path d="M20 11a8 8 0 1 0-.7 4" /><path d="M20 4v5h-5" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></>,
  spark: <><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /><path d="M12 9a3 3 0 0 0 3 3 3 3 0 0 0-3 3 3 3 0 0 0-3-3 3 3 0 0 0 3-3z" /></>,
};
function DxIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }} aria-hidden>
      {ICON_PATHS[name] ?? null}
    </svg>
  );
}

/* ── helpers ──────────────────────────────────────────────────────────────────
   slug + inline markdown, but emitting React nodes instead of an HTML string so
   the xref links carry a real onClick (no innerHTML, no delegated listeners). */
const slug = (s: string) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

/** Renders inline markdown: `code`, **bold**, and [[id|label]] cross-refs. */
function Inline({ text, onGo }: { text: string; onGo: (id: string) => void }) {
  // Split on the three inline tokens, keeping the delimiters via capture groups.
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[\[[^\]|]+\|[^\]]+\]\])/g;
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) => {
        if (!p) return null;
        if (p.startsWith("`") && p.endsWith("`"))
          return <code key={i} className="dx-ic">{p.slice(1, -1)}</code>;
        if (p.startsWith("**") && p.endsWith("**"))
          return <strong key={i}>{p.slice(2, -2)}</strong>;
        const m = /^\[\[([^\]|]+)\|([^\]]+)\]\]$/.exec(p);
        if (m) {
          const [, id, lbl] = m;
          return (
            <a key={i} className="dx-xref" onClick={() => onGo(id)}>{lbl}</a>
          );
        }
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}

/* Light code highlighter — same token classes (tok-s/c/k/n) the reference emits. */
const CODE_RE =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#[^\n]*|\/\/[^\n]*)|\b(curl|const|let|var|function|return|await|async|import|from|export|new|if|else|true|false|null|GET|POST|PUT|DELETE|Bearer)\b|\b(\d+(?:\.\d+)?)\b/g;
function Highlight({ code }: { code: string }) {
  const out: ReactNode[] = [];
  let last = 0, m: RegExpExecArray | null, k = 0;
  const re = new RegExp(CODE_RE.source, "g");
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(<Fragment key={k++}>{code.slice(last, m.index)}</Fragment>);
    const cls = m[1] ? "tok-s" : m[2] ? "tok-c" : m[3] ? "tok-k" : "tok-n";
    out.push(<span key={k++} className={cls}>{m[0]}</span>);
    last = re.lastIndex;
  }
  if (last < code.length) out.push(<Fragment key={k++}>{code.slice(last)}</Fragment>);
  return <>{out}</>;
}

/* callout kind → glyph + inline style overrides, matching the reference `kinds`. */
const CALLOUT: Record<CalloutKind, { glyph: string; style?: CSSProperties }> = {
  info: { glyph: "ℹ️" },
  tip: { glyph: "💡" },
  warn: { glyph: "⚠️", style: { background: "var(--warn-weak)", borderColor: "color-mix(in srgb,var(--warn) 30%,transparent)" } },
  accent: { glyph: "◆", style: { background: "var(--accent-weak)", borderColor: "var(--accent-line)" } },
};

/* ── code block (owns its own copy state) ─────────────────────────────────────── */
function CodeCard({ lang, source }: { lang: string; source: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    try { void navigator.clipboard.writeText(source); } catch { /* clipboard blocked */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="dx-code">
      <div className="dx-code__bar">
        <span className="dx-code__lang">{lang}</span>
        <button className="dx-code__copy" onClick={copy}>
          <DxIcon name={copied ? "check" : "copy"} size={12} />{copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre><code><Highlight code={source} /></code></pre>
    </div>
  );
}

/* ── one block → JSX ──────────────────────────────────────────────────────────── */
function Block({ b, onGo }: { b: DocBlock; onGo: (id: string) => void }) {
  switch (b[0]) {
    case "h2": {
      const id = slug(b[1]);
      return (
        <h2 id={id}>
          {b[1]}
          <span className="dx-anchor" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            <DxIcon name="link" size={13} />
          </span>
        </h2>
      );
    }
    case "h3":
      return <h3>{b[1]}</h3>;
    case "p":
      return <p><Inline text={b[1]} onGo={onGo} /></p>;
    case "quote":
      return <div className="doc__quote"><Inline text={b[1]} onGo={onGo} /></div>;
    case "list":
      return (
        <ul className="dx-list">
          {b[1].map((i, k) => <li key={k}><Inline text={i} onGo={onGo} /></li>)}
        </ul>
      );
    case "cols":
      return (
        <div className="doc__cols">
          {b[1].map((c, k) => (
            <div key={k}>
              <div className="strong" style={{ fontSize: "var(--t-sm)", marginBottom: 4 }}>{c[0]}</div>
              <p style={{ fontSize: "var(--t-body)", margin: 0, color: "var(--text-2)", lineHeight: 1.6 }}>
                <Inline text={c[1]} onGo={onGo} />
              </p>
            </div>
          ))}
        </div>
      );
    case "callout": {
      const k = CALLOUT[b[1]] || CALLOUT.info;
      return (
        <div className="callout" style={k.style}>
          <span className="callout__i">{k.glyph}</span>
          <span><Inline text={b[2]} onGo={onGo} /></span>
        </div>
      );
    }
    case "steps":
      return (
        <div className="dx-steps">
          {b[1].map((s, k) => (
            <div className="dx-step" key={k}>
              <div className="dx-step__t"><Inline text={s[0]} onGo={onGo} /></div>
              <div className="dx-step__d"><Inline text={s[1]} onGo={onGo} /></div>
            </div>
          ))}
        </div>
      );
    case "params":
      return (
        <table className="dx-params">
          <thead>
            <tr><th style={{ width: "36%" }}>Field</th><th>Description</th></tr>
          </thead>
          <tbody>
            {b[1].map((p, k) => (
              <tr key={k}>
                <td>
                  <span className="dx-pname">{p[0]}</span>
                  {p[2] && <span className="dx-req">required</span>}
                  <span className="dx-ptype">{p[1]}</span>
                </td>
                <td><Inline text={p[3]} onGo={onGo} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "code":
      return <CodeCard lang={b[1]} source={b[2]} />;
    default:
      return null;
  }
}

/* ── page ─────────────────────────────────────────────────────────────────────── */
export default function HelpPage() {
  const toast = useToast();
  const router = useRouter();
  const [sel, setSel] = useState<string>("introduction");
  const [doc, setDocData] = useState<HelpDoc | null>(null);
  const [subEl, setSubEl] = useState<HTMLElement | null>(null);
  const [dq, setDq] = useState("");

  useEffect(() => { getDoc(sel).then(setDocData); }, [sel]);
  useEffect(() => { setSubEl(document.getElementById("subnav")); }, []);

  // Navigate to another doc (xref / pager / anchor). Unknown ids → toast, like the ref.
  const go = useCallback((id: string) => {
    if (DOCS[id]) {
      setSel(id);
      document.querySelector<HTMLElement>(".main")?.scrollTo({ top: 0 });
    } else {
      toast("Coming soon");
    }
  }, [toast]);

  const heads = useMemo(
    () => (doc?.blocks || [])
      .filter((b): b is ["h2", string] => b[0] === "h2")
      .map((b) => ({ id: slug(b[1]), label: b[1] })),
    [doc],
  );

  const idx = ORDER.indexOf(sel);
  const prevId = idx > 0 ? ORDER[idx - 1] : null;
  const nextId = idx >= 0 && idx < ORDER.length - 1 ? ORDER[idx + 1] : null;
  const prev = prevId ? DOCS[prevId] : null;
  const next = nextId ? DOCS[nextId] : null;

  // Scroll-spy for the "on this page" rail — highlights the section in view.
  const [activeHead, setActiveHead] = useState<string>("");
  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".main");
    if (!main || !heads.length) { setActiveHead(""); return; }
    const spy = () => {
      const mt = main.getBoundingClientRect().top;
      let cur = heads[0].id;
      heads.forEach((h) => {
        const el = document.getElementById(h.id);
        if (el && el.getBoundingClientRect().top - mt <= 110) cur = h.id;
      });
      setActiveHead(cur);
    };
    const onScroll = () => window.requestAnimationFrame(spy);
    main.addEventListener("scroll", onScroll);
    spy();
    return () => main.removeEventListener("scroll", onScroll);
  }, [heads]);

  const scrollTo = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (!doc) return null;

  return (
    <div className="view__pad view__pad--wide" style={{ paddingTop: 20 }}>
      {subEl && createPortal(
        <>
          <div className="subnav__head"><div className="subnav__title"><span className="subnav__sub">HELP</span><span className="subnav__t">Docs</span></div></div>
          <div className="subnav__body">
            <div className="search" style={{ margin: "0 0 8px" }}>
              <Icon name="search" size={14} />
              <input className="input" placeholder="Search docs…" value={dq} onChange={(e) => setDq(e.target.value)} />
            </div>
            {CATS.map((cat) => {
              const items = cat.items.filter((id) => !dq || DOCS[id].title.toLowerCase().includes(dq.toLowerCase()));
              if (!items.length) return null;
              return (
                <div key={cat.id}>
                  <div className="subnav__group">{cat.label}</div>
                  {items.map((id) => (
                    <div key={id} className={"subitem " + (sel === id ? "subitem--active" : "")} onClick={() => go(id)}>
                      <span className="subitem__main"><span className="subitem__t">{DOCS[id].title}</span></span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </>, subEl)}
      <div className="dx-grid">
        <article className="dx fade-in">
          <div className="dx-bc">
            <span className="dx-bc__c">Docs</span>
            <span className="dx-bc__sep"><DxIcon name="chevRight" size={11} /></span>
            <span className="dx-bc__c">{doc.cat}</span>
          </div>
          <h1>{doc.title}</h1>
          <p className="dx-lede"><Inline text={doc.lede} onGo={go} /></p>
          <div className="dx-meta">
            <span className="row"><DxIcon name="clock" size={12} />{doc.read} read</span>
            <span className="row"><DxIcon name="refresh" size={12} />Updated {doc.updated}</span>
          </div>

          {doc.blocks.map((b, i) => <Block key={i} b={b} onGo={go} />)}

          <div className="dx-helpful">
            <span>Was this page helpful?</span>
            <button className="btn btn--sm" onClick={() => toast("Thanks — glad it helped.", { kind: "accent" })}>
              <DxIcon name="check" size={13} />Yes
            </button>
            <button className="btn btn--sm" onClick={() => toast("Thanks — we’ll improve this page.", { kind: "accent" })}>
              No
            </button>
          </div>

          <div className="dx-pager">
            {prev ? (
              <div className="dx-pagecard" onClick={() => prevId && go(prevId)}>
                <span className="dx-pagecard__l"><DxIcon name="chevLeft" size={11} />Previous</span>
                <span className="dx-pagecard__t">{prev.title}</span>
              </div>
            ) : <span />}
            {next ? (
              <div className="dx-pagecard dx-pagecard--next" onClick={() => nextId && go(nextId)}>
                <span className="dx-pagecard__l">Next<DxIcon name="chevRight" size={11} /></span>
                <span className="dx-pagecard__t">{next.title}</span>
              </div>
            ) : <span />}
          </div>
        </article>

        <aside className="dx-rail">
          {heads.length > 0 && (
            <div className="dx-toc">
              <div className="dx-toc__h">On this page</div>
              {heads.map((h) => (
                <a key={h.id} className={h.id === activeHead ? "dx-toc--on" : undefined}
                  onClick={() => scrollTo(h.id)}>{h.label}</a>
              ))}
            </div>
          )}
          <div className="drail__card">
            <div className="strong" style={{ marginBottom: 4 }}>Still stuck?</div>
            <p className="faint" style={{ fontSize: "var(--t-xs)", marginBottom: 12, lineHeight: 1.5 }}>
              Ask Atmos, or reach a human — we reply in under an hour.
            </p>
            <button className="btn btn--accent btn--pill" onClick={() => router.push("/chat")}
              style={{ width: "100%", justifyContent: "center" }}>
              <DxIcon name="spark" size={14} />Ask Atmos
            </button>
            <button className="btn btn--pill" onClick={() => toast("Support chat opened")}
              style={{ width: "100%", justifyContent: "center", marginTop: 8 }}>
              Contact support
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
