"use client";
/* ============================================================================
   CHAT — AI workspace. The centerpiece is the agentic REASONING TIMELINE: every
   tool the agent invokes renders as one boxless step, one after another. Ported
   from app/js/views/chat.js.

   LAYOUT NOTE: the .chat / .chat__main / .chat__scroll flex chain each carry
   min-height:0 (in views.css) so the composer stays pinned at the bottom instead
   of overflowing below the viewport. The DOM below reproduces that chain exactly.
   ============================================================================ */
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Button, IconButton, Menu, Drawer, Card, Eyebrow, BrandLogo, FileBadge, useToast,
  type MenuItem,
} from "@/components/atmos-ui";
import {
  getThreads, lastCitations, KIND, LANES, MODELS, laneOf,
  CONNECTED_SOURCES, FOLLOWUPS, EMPTY_SUGGESTIONS,
  type ChatThread, type ChatMessage, type Step, type StepBadge, type StepOut, type CodeChip,
  type StepState, type Citation,
} from "@/lib/data/chat";

const favicon = (dom: string) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=64`;

/* ------------------------------------------------------- answer markdown ---- */
/** **bold** → strong; [n] → a clickable citation span. */
function AnswerText({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const parts = text.split(/(\*\*.+?\*\*|\[\d+\])/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => {
        const b = p.match(/^\*\*(.+?)\*\*$/);
        if (b) return <strong key={i}>{b[1]}</strong>;
        const c = p.match(/^\[(\d+)\]$/);
        if (c) return (
          <span key={i} className="cite" data-cite={c[1]} onClick={() => onCite(Number(c[1]))}>{c[1]}</span>
        );
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

/* ---------------------------------------------------------- step pieces ----- */
function Badges({ badge }: { badge?: StepBadge | StepBadge[] }) {
  if (!badge) return null;
  const arr = Array.isArray(badge) ? badge : [badge];
  return <>{arr.map((x, i) => <span key={i} className={`tbadge${x.tone ? " tbadge--" + x.tone : ""}`}>{x.txt}</span>)}</>;
}
const Chip = ({ chip }: { chip: CodeChip }) => (
  <span className="tcode">{chip.dot && <span className="tcode__dot" style={{ background: chip.dot }} />}{chip.txt}</span>
);
const RoHead = ({ icon, label }: { icon: string; label: string }) => (
  <div className="ro__h"><Icon name={icon} size={12} /><span>{label}</span></div>
);

/* the typed output box — each step kind shows its own kind of result. */
function OutBox({ o }: { o: StepOut }) {
  switch (o.type) {
    case "results": case "candidates":
      return (
        <div className="ro ro-results">
          {o.type === "results" && o.label && <RoHead icon="search" label={o.label} />}
          {o.items.map((r, i) => (
            <div key={i} className="ro-result">
              <img className="ro-fav" src={favicon(r.dom)} alt="" loading="lazy" />
              <span className="ro-result__t">{r.title}</span><span className="ro-result__u">{r.dom}</span>
            </div>
          ))}
        </div>
      );
    case "page":
      return (
        <div className="ro ro-page">
          <div className="ro-page__h"><img className="ro-fav" src={favicon(o.dom)} alt="" />{o.title || o.dom}<span className="ro-page__u">{o.dom}</span></div>
          <p className="ro-page__q">“{o.quote}”</p>
        </div>
      );
    case "filters":
      return <div className="ro ro-filters">{o.items.map((f, i) => <span key={i} className="ro-filter"><b>{f.k}</b>{f.v}</span>)}</div>;
    case "count":
      return <div className="ro ro-count"><b>{o.v}</b><span>{o.l}</span>{o.note && <em>{o.note}</em>}</div>;
    case "recall":
      return (
        <div className="ro ro-recall">
          {o.items.map((m, i) => (
            <div key={i} className="ro-msg"><span className="ro-msg__who">{m.who}</span><span className="ro-msg__t">{m.t}</span><span className="ro-msg__meta">{m.meta}</span></div>
          ))}
        </div>
      );
    case "matches":
      return (
        <div className="ro ro-matches">
          {o.items.map((m, i) => (
            <div key={i} className="ro-match">
              <span className="ro-match__f">{m.dot && <span className="tcode__dot" style={{ background: m.dot }} />}{m.file}</span>
              <code className="ro-match__c">{m.snip}</code>
            </div>
          ))}
        </div>
      );
    case "code":
      return (
        <div className="ro ro-code">
          <div className="ro-code__h">{o.dot && <span className="tcode__dot" style={{ background: o.dot }} />}{o.file}</div>
          <pre className="ro-code__b">{o.lines.map((l) => <span key={l.n}><span className="ro-code__ln">{l.n}</span>{l.t}{"\n"}</span>)}</pre>
        </div>
      );
    case "bash":
      return (
        <div className="ro ro-bash">
          <div className="ro-bash__cmd"><span className="ro-bash__p">$</span>{o.cmd}</div>
          {o.out && <div className="ro-bash__out">{o.out.map((l, i) => <div key={i}>{l}</div>)}</div>}
          {o.exit != null && <div className="ro-bash__exit">exit {o.exit}</div>}
        </div>
      );
    case "repo":
      return <div className="ro ro-repo"><Icon name="share" size={14} /><span className="ro-repo__n">{o.name}</span><span className="ro-repo__m">{o.meta}</span></div>;
    case "tree":
      return <div className="ro ro-tree">{o.items.map((t, i) => <div key={i} className="ro-tree__row"><Icon name="arrowR" size={12} /><code>{t}</code></div>)}</div>;
    case "plan":
      return <ol className="ro ro-plan">{o.items.map((p, i) => <li key={i}>{p}</li>)}</ol>;
    case "finding":
      return <div className="ro ro-finding"><Icon name="star" size={13} /><div><div className="ro-finding__t">{o.t}</div>{o.src && <div className="ro-finding__s">{o.src}</div>}</div></div>;
    case "ocr":
      return (
        <div className="ro ro-ocr">
          <RoHead icon="file" label={o.label || "Extracted blocks"} />
          <div className="ro-ocr__pages">{o.pages.map((pg, i) => <div key={i} className="ro-ocr__pg">{pg.map((wd, j) => <i key={j} style={{ width: `${wd}%` }} />)}</div>)}</div>
        </div>
      );
    case "bars":
      return (
        <div className="ro ro-barlist">
          {o.label && <RoHead icon="chart" label={o.label} />}
          {o.items.map((b, i) => <div key={i} className="ro-bar"><span>{b.l}</span><i style={{ width: `${b.pct}%` }} /><b>{b.v}</b></div>)}
        </div>
      );
    case "funnel":
      return <div className="ro ro-funnel"><span className="ro-funnel__a">{o.from}</span><Icon name="arrowR" size={14} /><span className="ro-funnel__b">{o.to}</span><span className="ro-funnel__l">{o.l || "nodes kept"}</span></div>;
    case "hyps":
      return (
        <div className="ro ro-hyps">
          {o.items.map((h, i) => (
            <div key={i} className="ro-hyp"><span className="ro-hyp__n">{i + 1}</span><span className="ro-hyp__t">{h.t}</span><span className={`ro-hyp__c ro-hyp__c--${h.tone || "muted"}`}>{h.c}</span></div>
          ))}
        </div>
      );
    case "claims":
      return (
        <div className="ro ro-claims">
          {o.items.map((c, i) => <div key={i} className={`ro-claim ro-claim--${c.ok ? "ok" : "hedge"}`}><Icon name={c.ok ? "check" : "flag"} size={12} /><span>{c.t}</span></div>)}
        </div>
      );
    case "checks":
      return <div className="ro ro-checks">{o.items.map((c, i) => <div key={i} className="ro-check"><Icon name="check" size={12} /><span>{c}</span></div>)}</div>;
    case "fact":
      return <div className="ro ro-fact"><Icon name="archive" size={13} /><div><div className="ro-fact__k">{o.k}</div><div className="ro-fact__v">{o.v}</div></div></div>;
    case "err":
      return <div className="ro ro-err"><Icon name="flag" size={13} /><div><div className="ro-err__m">{o.msg}</div>{o.note && <div className="ro-err__n">{o.note}</div>}</div></div>;
    default:
      return null;
  }
}

/* one reasoning step — a premium ink-filled glyph on a boxless rail. */
function StepRow({ s }: { s: Step }) {
  const st: StepState = s.state || "done";
  const k = KIND[s.kind];
  const soft = s.kind === "reason" || s.kind === "skill";
  const cls = ["tstep", `tstep--${st === "run" ? "run" : st === "err" ? "err" : st === "wait" ? "wait" : "done"}`];
  if (soft) cls.push("tstep--reason");
  return (
    <div className={cls.join(" ")} data-step>
      <div className="tstep__rail">
        <span className="tstep__dot">{st === "run" ? <span className="tspin" /> : <Icon name={k.icon} size={13} />}</span>
        <span className="tstep__line" />
      </div>
      <div className="tstep__body">
        <div className="tstep__top">
          <span className="tstep__name">{s.t}{s.chip && <> <Chip chip={s.chip} /></>}{s.sub && <span className="tstep__sub"> — {s.sub}</span>}</span>
          <span className="tstep__tool">{k.name}</span>
          <Badges badge={s.badge} />
          {s.confirm && <span className="tconfirm"><Icon name="clock" size={11} />{s.confirm}</span>}
          <span className="tstep__ms">{s.ms ? `${(s.ms / 1000).toFixed(1)}s` : ""}</span>
        </div>
        {s.d && <div className="tstep__detail">{s.d}</div>}
        {/* source favicon chips */}
        {s.srcs && <div className="tsrcs">{s.srcs.map((r, i) => <span key={i} className="tsrc"><img className="tsrc__fav" src={favicon(r.dom)} alt="" loading="lazy" />{r.dom}</span>)}</div>}
        {/* scope choices (elicit) */}
        {s.choices?.map((g, gi) => <div key={gi} className="tchoices">{g.map((c, ci) => <span key={ci} className={`tchoice${c.sel ? " tchoice--sel" : ""}`}>{c.label}</span>)}</div>)}
        {/* inline widget (KPIs + bars) */}
        {s.widget && (
          <div className="twidget">
            <div className="twidget__h"><Icon name="grid" size={12} />{s.widget.title}</div>
            {s.widget.kpis && <div className="tkpis">{s.widget.kpis.map((kp, i) => <div key={i} className="tkpi"><b>{kp.v}</b><span>{kp.l}</span></div>)}</div>}
            {s.widget.bars && <div className="tbars">{s.widget.bars.map((b, i) => <div key={i} className="tbar"><span>{b.l}</span><i style={{ width: `${b.pct}%` }} /><b>{b.v}</b></div>)}</div>}
          </div>
        )}
        {s.out && <OutBox o={s.out} />}
      </div>
    </div>
  );
}

/* the boxless reasoning timeline: transparent, no border, narrow. */
function Trace({ trace, open }: { trace: Step[]; open: boolean }) {
  const [expanded, setExpanded] = useState(open);
  const route = trace.find((s) => s.kind === "route");
  const steps = trace.filter((s) => s.kind !== "route");
  const total = steps.reduce((a, s) => a + (s.ms || 0), 0);
  return (
    <div className="trace" data-trace>
      <div className="trace__head" data-tracehead onClick={() => setExpanded((v) => !v)}>
        <span className="trace__logo"><Icon name="spark" size={15} /></span>
        <span className="trace__title">Reasoned across {steps.length} steps</span>
        <span className="trace__meta">{(total / 1000).toFixed(1)}S · {steps.length} STEPS</span>
        <Icon name="chevDown" size={14} />
      </div>
      {expanded && (
        <div className="trace__body" data-tracebody>
          {route && (
            <div className="trace__route">
              <Icon name="share" size={13} />
              <span>{route.t}{route.d && <> <span className="trace__route-d">{route.d}</span></>}</span>
            </div>
          )}
          {steps.map((s, i) => <StepRow key={i} s={s} />)}
        </div>
      )}
    </div>
  );
}

/* a paused turn keeps its trace LIVE (logo spinning) and shows no answer. */
function LiveTrace({ trace, liveLabel }: { trace: Step[]; liveLabel?: string }) {
  const route = trace.find((s) => s.kind === "route");
  const steps = trace.filter((s) => s.kind !== "route");
  return (
    <div className="trace trace--live" data-trace>
      <div className="trace__head" data-tracehead>
        <span className="trace__logo"><Icon name="spark" size={15} /></span>
        <span className="trace__title">{liveLabel || "Reasoning"}</span>
        <span className="thinking"><i /><i /><i /></span>
        <span className="trace__meta">LIVE</span>
        <Icon name="chevDown" size={14} />
      </div>
      <div className="trace__body" data-tracebody>
        {route && (
          <div className="trace__route"><Icon name="share" size={13} /><span>{route.t}{route.d && <> <span className="trace__route-d">{route.d}</span></>}</span></div>
        )}
        {steps.map((s, i) => <StepRow key={i} s={s} />)}
      </div>
    </div>
  );
}

/* one message: a user bubble or an agent answer + its trace + actions. */
function Message({ msg, onCite }: { msg: ChatMessage; onCite: (n: number) => void }) {
  const toast = useToast();
  if (msg.role === "user") {
    return (
      <div className="msg msg--user">
        {msg.attach && (
          <div className="msg__attach"><Icon name="file" size={14} />{msg.attach.name}<span className="msg__attach-sz">· {msg.attach.size}</span></div>
        )}
        <div className="msg__bubble">{msg.text}</div>
      </div>
    );
  }
  const actions: [string, string, string][] = [
    ["copy", "Copy", "file"], ["regen", "Regenerate", "spark"], ["up", "Good", "arrowUp"], ["down", "Bad", "arrowDn"],
  ];
  const actToast = (k: string) =>
    toast(k === "copy" ? "Answer copied" : k === "regen" ? "Regenerating…" : k === "up" ? "Thanks for the feedback" : "Noted — we’ll improve");
  return (
    <div className="msg msg--ai">
      <div className="msg__who"><span className="msg__avatar"><i /></span><span className="msg__name">Atmos</span></div>
      {msg.paused
        ? <LiveTrace trace={msg.trace || []} liveLabel={msg.liveLabel} />
        : (<>
            {msg.trace && <Trace trace={msg.trace} open={msg.open === true} />}
            <div className="msg__answer"><AnswerText text={msg.answer || ""} onCite={onCite} /></div>
            <div className="msg__actions">
              {actions.map(([k, title, icon]) => (
                <IconButton key={k} size="sm" title={title} data-act={k} onClick={() => actToast(k)}><Icon name={icon} size={14} /></IconButton>
              ))}
            </div>
          </>)}
    </div>
  );
}

/* the empty state (no thread selected / no messages). */
function EmptyChat({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div style={{ paddingTop: "8vh" }}>
      <div className="row gap3" style={{ marginBottom: 6 }}>
        <span className="msg__avatar" style={{ width: 30, height: 30 }}><i style={{ width: 12, height: 12 }} /></span>
        <h2 style={{ fontSize: 22 }}>Ask Atmos anything</h2>
      </div>
      <p className="lead" style={{ marginBottom: 4 }}>Every answer reasons across your connected sources and traces back to provenance.</p>
      <div className="suggest">
        {EMPTY_SUGGESTIONS.map((s) => (
          <div key={s.q} className="suggest__card" data-ask={s.q} onClick={() => onAsk(s.q)}>
            <div style={{ fontSize: "var(--t-sm)", color: "var(--text)", fontWeight: 500, lineHeight: 1.4 }}>{s.q}</div>
            <div className="tstep__tool" style={{ marginTop: 7 }}>{s.trail}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- right rail ------ */
function RailSection({ title, chip, children }: { title: string; chip?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="rail-sec" open>
      <summary className="rail-sec__h">
        <span className="rail-sec__hl"><span className="rail-sec__caret"><Icon name="chevDown" size={13} /></span><span className="eyebrow">{title}</span></span>
        {chip}
      </summary>
      <div className="rail-sec__body">{children}</div>
    </details>
  );
}

function Rail({ thread, collapsed, onCollapse, onCite, onAsk }: {
  thread: ChatThread; collapsed: boolean; onCollapse: () => void; onCite: (c: Citation) => void; onAsk: (q: string) => void;
}) {
  const toast = useToast();
  const cites = lastCitations(thread);
  return (
    <aside className="split__rail" id="chatrail" style={collapsed ? undefined : undefined}>
      <div className="rail-top">
        <Eyebrow>CONTEXT</Eyebrow>
        <IconButton size="sm" title="Collapse panel" onClick={onCollapse}><Icon name="chevRight" size={15} /></IconButton>
      </div>

      <RailSection title="CONNECTED SOURCES" chip={<span className="chip chip--mono">{CONNECTED_SOURCES.length}</span>}>
        {CONNECTED_SOURCES.map((s) => (
          <div key={s.name} className="src-row" data-source={s.name} title={`Open ${s.name} nodes in Data`}
            onClick={() => toast(`Open ${s.name} nodes in Data`)}
            style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 4px", margin: "0 -4px", borderRadius: "var(--r-sm)", cursor: "pointer" }}>
            <BrandLogo name={s.name} size={18} />
            <span style={{ fontSize: "var(--t-xs)", color: "var(--text)" }}>{s.name}</span>
            <span className="status none" style={{ marginLeft: "auto", fontSize: 9 }}><span className="dot dot--success" />{s.when}</span>
            <Icon name="arrowR" size={12} />
          </div>
        ))}
      </RailSection>

      {cites.length > 0 && (
        <RailSection title="PROVENANCE" chip={<span className="chip chip--mono">{cites.length}</span>}>
          {cites.map((c) => (
            <div key={c.n} className="tres" data-fileopen={c.src} onClick={() => onCite(c)} style={{ marginBottom: 6, cursor: "pointer" }}>
              <FileBadge ext={c.src.split(".").pop() || "txt"} size={22} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.src}</span>
              <span className="tres__d">{c.loc}</span>
            </div>
          ))}
        </RailSection>
      )}

      <RailSection title="SUGGESTED FOLLOW-UPS">
        {FOLLOWUPS.map((q) => (
          <div key={q} className="suggest__card" data-ask={q} onClick={() => onAsk(q)} style={{ marginBottom: 8 }}>
            <div className="row gap2" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)" }}><Icon name="arrowR" size={13} />{q}</div>
          </div>
        ))}
      </RailSection>
    </aside>
  );
}

/* ============================================================================
   PAGE
   ============================================================================ */
export default function ChatPage() {
  const params = useSearchParams();
  const threadId = params.get("t");
  const toast = useToast();

  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [lane, setLane] = useState("auto");
  const [model, setModel] = useState(MODELS[0]);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [draft, setDraft] = useState("");

  // overlays
  const [citation, setCitation] = useState<Citation | null>(null);
  const [laneAnchor, setLaneAnchor] = useState<HTMLElement | null>(null);
  const [modelAnchor, setModelAnchor] = useState<HTMLElement | null>(null);
  const [attachAnchor, setAttachAnchor] = useState<HTMLElement | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // load threads (backend seam). Swap getThreads() for a fetch.
  useEffect(() => { getThreads().then(setThreads); }, []);

  const thread = useMemo(
    () => threads.find((t) => t.id === threadId) || threads[0],
    [threads, threadId],
  );
  const hasMsgs = !!thread?.messages?.length;

  // auto-grow textarea (mirrors the reference composer).
  const grow = () => {
    const ta = taRef.current; if (!ta) return;
    ta.style.height = "auto"; ta.style.height = Math.min(160, ta.scrollHeight) + "px";
  };

  // in the static port, "send" simply surfaces the intended backend call.
  const send = (q?: string) => {
    const text = (q ?? draft).trim(); if (!text) return;
    setDraft(""); requestAnimationFrame(grow);
    toast("Reasoning across every connected source → POST /api/chat", { kind: "accent" });
  };

  const openCitation = (n: number) => {
    const c = lastCitations(thread).find((x) => x.n === n);
    if (c) setCitation(c);
  };

  const laneItems: MenuItem[] = LANES.map((l) => ({
    label: `${l.label} — ${l.desc}`, icon: l.icon, selected: l.k === lane,
    onClick: () => { setLane(l.k); toast(`Lane · ${l.label}`); },
  }));
  const modelItems: MenuItem[] = MODELS.map((m) => ({
    label: m, icon: m === model ? "check" : "spark", selected: m === model,
    onClick: () => { setModel(m); toast(`Model · ${m}`); },
  }));
  const attachItems: MenuItem[] = [
    { label: "Upload a file", icon: "upload", onClick: () => toast("Upload — OCR + judged as evidence") },
    { label: "Add from a source", icon: "layers", onClick: () => toast("Pick a connected source") },
    { label: "Paste a link", icon: "link", onClick: () => toast("Paste a URL to read") },
  ];

  if (!thread) return <div className="chat" />;

  return (
    <div className={`chat${railCollapsed ? " rail-collapsed" : ""}`}>
      <div className="chat__main">
        {railCollapsed && (
          <IconButton size="sm" className="rail-reopen" title="Show context panel" onClick={() => setRailCollapsed(false)}>
            <Icon name="chevLeft" size={15} />
          </IconButton>
        )}

        <div className="chat__scroll" id="chatscroll" ref={scrollRef}>
          <div className="chat__col" id="chatcol">
            {hasMsgs
              ? thread.messages.map((m, i) => <Message key={i} msg={m} onCite={openCitation} />)
              : <EmptyChat onAsk={send} />}
          </div>
        </div>

        <div className="chat__composer">
          <div className="composer">
            <div className="composer__box">
              <textarea
                id="composer" ref={taRef} rows={1} placeholder="Ask across every connected source…"
                value={draft}
                onChange={(e) => { setDraft(e.target.value); grow(); }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              />
              <div className="composer__bar">
                <IconButton size="sm" title="Attach" onClick={(e) => setAttachAnchor(e.currentTarget)}><Icon name="plus" size={15} /></IconButton>
                <Button size="sm" onClick={(e) => setLaneAnchor(e.currentTarget)}>
                  <Icon name={laneOf(lane).icon} size={13} />{laneOf(lane).label}<Icon name="chevDown" size={12} />
                </Button>
                <Button size="sm" variant="ghost" onClick={(e) => setModelAnchor(e.currentTarget)}>{model}<Icon name="chevDown" size={12} /></Button>
                <span className="grow" />
                <Button size="sm" variant="ghost" title="Generate an initiative from this conversation"
                  onClick={() => toast("Generating initiative from this conversation → POST /api/initiatives", { kind: "accent" })}>
                  <Icon name="star" size={13} />Generate initiative
                </Button>
                <IconButton size="sm" variant="accent" id="send" onClick={() => send()}><Icon name="arrowUp" size={15} /></IconButton>
              </div>
            </div>
          </div>
        </div>
      </div>

      <Rail thread={thread} collapsed={railCollapsed} onCollapse={() => setRailCollapsed(true)} onCite={setCitation} onAsk={send} />

      {/* composer menus */}
      <Menu anchorEl={laneAnchor} open={!!laneAnchor} onClose={() => setLaneAnchor(null)} items={laneItems} />
      <Menu anchorEl={modelAnchor} open={!!modelAnchor} onClose={() => setModelAnchor(null)} items={modelItems} />
      <Menu anchorEl={attachAnchor} open={!!attachAnchor} onClose={() => setAttachAnchor(null)} items={attachItems} />

      {/* citation drawer — clickable provenance opens the source. */}
      <Drawer open={!!citation} onClose={() => setCitation(null)}
        eyebrow={citation ? `CITATION [${citation.n}]` : ""} title={citation?.src}>
        {citation && (
          <div className="col gap4">
            <Card variant="fill" pad>
              <div className="eyebrow" style={{ marginBottom: 8 }}>EXTRACTED PASSAGE · {citation.loc}</div>
              <p style={{ fontSize: "var(--t-sm)", lineHeight: 1.6, color: "var(--text)" }}>
                “…liability of the Provider shall not exceed the fees paid in the preceding three (3) months…”
              </p>
            </Card>
            <div className="status"><span className="dot dot--success" />Grounded · matched to standard-terms floor</div>
            <Button pill onClick={() => toast(`Open ${citation.src} in Data`)}>Open in Data <Icon name="arrowR" size={13} /></Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
