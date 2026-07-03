"use client";
/* INBOX — notification center. Faithful port of app/js/views/inbox.js.
   Layout: left list column (.inbox-list-col) + centered reading pane (.nread).
   Each of the 8 notification kinds has its OWN reading template via the TYPES
   registry: a tinted medallion + a kind-specific hero card + kind-specific
   actions. List rows swipe LEFT = archive, RIGHT = delete (pointer drag over a
   .swipe wrapper). No archive button lives in the reading pane — swiping is the
   only archive path (see the swipe hint under the action bar).

   The active folder is shared with app/(app)/inbox/Subnav.tsx via the `folder`
   URL search param; the selected message is held in the `sel` param. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar, BrandLogo, Button, useToast } from "@/components/atmos-ui";
import { getInbox, type Notification, type NotificationKind } from "@/lib/data/inbox";
import { getInitiatives, memberName, type Initiative } from "@/lib/data";
import type { Folder } from "./Subnav";

/* iniCode — ported from initiatives.js: INI- + digits of the id. */
const iniCode = (it: Initiative) => "INI-" + String(it.id).replace(/\D/g, "");

/* ================= notification taxonomy (TYPES registry) ================= */
type Tint = "neutral" | "accent" | "warn" | "success" | "danger";
interface TypeDef {
  icon: string;
  label: string;
  tint: Tint;
  hero: (i: Notification) => ReactNode;
  actions: (i: Notification, act: Actions) => ReactNode;
}
/* per-kind interaction callbacks (the prototype toasts / navigations) */
interface Actions {
  toast: (msg: string, opts?: { kind?: "accent" | "success" | "warn" | "danger" }) => void;
  goto: (initId: string | null, phase: string) => void;
  nav: (href: string) => void;
  markAll: () => void;
}

/* ---- shared bits used across heroes ---- */
function StatTriplet({ rows }: { rows: { label: string; v: number; accent?: boolean }[] }) {
  return (
    <div className="row gap5 nstats">
      {rows.map((r, k) => (
        <div key={r.label} className="row gap5" style={{ alignItems: "flex-start" }}>
          {k ? <div className="vline" style={{ height: 38 }} /> : null}
          <div className="col gap1">
            <span className="metric__label">{r.label}</span>
            <span className={`metric__value ${r.accent ? "metric__value--accent" : ""}`} style={{ fontSize: 24 }}>{String(r.v)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* Semicircle confidence gauge — ported from UI.gauge(). */
function Gauge({ value, size = 120, label = "CONFIDENCE", display }:
  { value: number; size?: number; label?: string; display?: string }) {
  const sw = 9, r = (size - sw) / 2, cx = size / 2, cy = size / 2;
  const circ = Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  const col = v >= 0.66 ? "var(--accent)" : v >= 0.4 ? "var(--warn)" : "var(--text-3)";
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const h = Math.ceil(size / 2) + sw;
  const disp = display != null ? display : v.toFixed(2);
  return (
    <div className="gauge" style={{ width: size }}>
      <svg width={size} height={h} viewBox={`0 0 ${size} ${h}`}>
        <path d={arc} fill="none" stroke="var(--fill-2)" strokeWidth={sw} strokeLinecap="round" />
        <path d={arc} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - v)} style={{ transition: "stroke-dashoffset .6s var(--ease)" }} />
      </svg>
      <div className="gauge__num" style={{ top: "auto", bottom: 2, transform: "translateX(-50%)" }}>
        <div className="gauge__v">{disp}</div>
        <div className="gauge__l">{label}</div>
      </div>
    </div>
  );
}

/* Static line sparkline — ported from UI.spark() (non-interactive form). */
function Spark({ values, w = 180, h = 48, color = "var(--accent)" }:
  { values: number[]; w?: number; h?: number; color?: string }) {
  const max = Math.max(...values), min = Math.min(...values), rng = (max - min) || 1;
  const pts = values.map((v, i) => {
    const x = values.length > 1 ? (i / (values.length - 1)) * w : w / 2;
    const y = h - ((v - min) / rng) * (h - 3) - 1.5;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none">
      <polyline points={pts} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ---- source lead: face / brand logo / spark medallion ---- */
function SourceLead({ i }: { i: Notification }) {
  const from = i.from || "Atmos";
  if (i.who) return <Avatar name={memberName(i.who) || from} size="xs" />;
  if (/^(atmos|integrations|calendar)/i.test(from)) {
    if (i.tool) return <BrandLogo name={i.tool} size={18} />;
    return <span className="nmedal nmedal--xs nmedal--neutral"><Icon name="spark" size={12} /></span>;
  }
  return <Avatar name={from} size="xs" />;
}

/* ================= PER-KIND HERO CARDS ================= */
function NRow({ lead, text, right }: { lead?: ReactNode; text: ReactNode; right?: ReactNode }) {
  return (
    <div className="nrow">
      {lead != null && <span className="nrow__lead">{lead}</span>}
      <span className="nrow__t">{text}</span>
      {right}
    </div>
  );
}

function MeetingHero({ i }: { i: Notification }) {
  const m = i.meta || { dur: "—", actions: 0, signals: 0, decisions: 0 };
  const its = i.actionItems || [];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="eyebrow">CAPTURED FROM MEETING</span>
        <span className="status" style={{ fontSize: "var(--t-xs)" }}><Icon name="clock" size={13} />{m.dur}</span>
      </div>
      <StatTriplet rows={[
        { label: "Action items", v: m.actions },
        { label: "Signals", v: m.signals, accent: true },
        { label: "Decisions", v: m.decisions },
      ]} />
      {its.length > 0 && (
        <div className="nlist" style={{ marginTop: 14 }}>
          {its.map((a, k) => (
            <NRow key={k}
              lead={<Avatar name={memberName(a.who) || "A"} size="xs" />}
              text={a.t}
              right={a.routed
                ? <span className="chip chip--mono chip--ok">ROUTED</span>
                : <span className="chip chip--mono">OPEN</span>} />
          ))}
        </div>
      )}
    </div>
  );
}

function MentionHero({ i }: { i: Notification }) {
  return (
    <div className="card card--pad nhero nquote">
      <div className="row gap2" style={{ marginBottom: 8 }}>
        <Avatar name={memberName(i.who || "") || i.from} size="xs" />
        <div className="col gap1" style={{ gap: 1 }}>
          <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{i.from}</span>
          <span className="faint mono" style={{ fontSize: "var(--t-2xs)" }}>in #{i.thread || "thread"} · {i.when} ago</span>
        </div>
      </div>
      <p className="nquote__body">{i.quote || i.body}</p>
    </div>
  );
}

function SignalHero({ i }: { i: Notification }) {
  const conf = i.conf != null ? i.conf : 0.7;
  return (
    <div className="card card--pad nhero row gap5" style={{ alignItems: "center" }}>
      <Gauge value={conf} size={120} label="CONFIDENCE" display={conf.toFixed(2)} />
      <div className="col gap2" style={{ flex: 1 }}>
        <div className="col gap1">
          <span className="eyebrow">THRESHOLD</span>
          <span className="strong">Crossed {(i.threshold != null ? i.threshold : 0.7).toFixed(2)} — now {conf.toFixed(2)}</span>
        </div>
        {i.solution && (
          <div className="col gap1"><span className="eyebrow">SUBJECT</span><span>{i.solution}</span></div>
        )}
        {i.ready && (
          <span className="pill-flag pill-flag--accent"><Icon name="check" size={12} />Decision-ready</span>
        )}
      </div>
    </div>
  );
}

function DecisionHero({ i }: { i: Notification }) {
  const conf = i.conf != null ? i.conf : 0.75;
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="eyebrow">RECOMMENDED SOLUTION</span>
        <span className="chip chip--mono">{i.options || 1} CANDIDATES SCORED</span>
      </div>
      <div className="row between" style={{ alignItems: "center" }}>
        <div className="col gap1">
          <span className="strong" style={{ fontSize: 16 }}>{i.solution || "—"}</span>
          <span className="faint" style={{ fontSize: "var(--t-xs)" }}>Clears the decision bar — approve to generate Act tasks.</span>
        </div>
        <div className="col gap1" style={{ alignItems: "flex-end", flex: "none" }}>
          <span className="metric__value metric__value--accent" style={{ fontSize: 30 }}>{conf.toFixed(2)}</span>
          <span className="metric__label">CONFIDENCE</span>
        </div>
      </div>
    </div>
  );
}

function PropRow({ k, danger, children }: { k: string; danger?: boolean; children: ReactNode }) {
  return (
    <div className={`nprop ${danger ? "nprop--danger" : ""}`}>
      <span className="nprop__k">{k}</span>
      <span className="nprop__v row gap1" style={{ alignItems: "center" }}>{children}</span>
    </div>
  );
}
function TaskHero({ i }: { i: Notification }) {
  const b = i.blocker;
  return (
    <div className={`card card--pad nhero ${i.atrisk ? "nhero--risk" : ""}`}>
      {i.atrisk && (
        <div className="nbanner nbanner--risk"><Icon name="flag" size={13} />At risk — scheduled finish is past the committed date.</div>
      )}
      <div className="nprops">
        <PropRow k="Status"><span className="status-pill">{i.status || "—"}</span></PropRow>
        <PropRow k="Assignee">
          <Avatar name={memberName(i.assignee || "") || "A"} size="xs" />
          <span>{memberName(i.assignee || "") || i.assignee || "—"}</span>
        </PropRow>
        <PropRow k="Due"><span className="mono">{i.due || "—"}</span></PropRow>
        {b && (
          <PropRow k="Blocked by" danger>
            <span className="ent-code">{b.code}</span>
            <span>{b.name}</span>
            <span className="faint mono" style={{ fontSize: "var(--t-2xs)" }}>· {memberName(b.who) || b.who}</span>
          </PropRow>
        )}
      </div>
    </div>
  );
}

function LaunchHero({ i }: { i: Notification }) {
  const good = !!i.good;
  const col = good ? "var(--success)" : "var(--danger)";
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="eyebrow">POST-SHIP METRIC</span>
        <span className="pill-flag" style={{ color: col, background: `color-mix(in srgb,${col} 14%,transparent)` }}>
          <Icon name={good ? "arrowUp" : "arrowDn"} size={12} />{good ? "Improving" : "Regressing"}
        </span>
      </div>
      <div className="row between" style={{ alignItems: "flex-end" }}>
        <div className="col gap1">
          <span className="strong" style={{ fontSize: 15 }}>{i.metric || "Metric"}</span>
          <span className="metric__value" style={{ fontSize: 28, color: col }}>{i.delta || ""}</span>
        </div>
        <div style={{ flex: "none" }}><Spark values={i.series || [1, 2, 3]} w={180} h={48} color={col} /></div>
      </div>
    </div>
  );
}

const INTEGRATION_MAP: Record<string, { c: string; t: string }> = {
  error: { c: "var(--danger)", t: "Disconnected" },
  auth: { c: "var(--warn)", t: "Needs re-auth" },
  synced: { c: "var(--success)", t: "Healthy" },
};
function IntegrationHero({ i }: { i: Notification }) {
  const s = INTEGRATION_MAP[i.status || "error"] || INTEGRATION_MAP.error;
  return (
    <div className="card card--pad nhero row gap2" style={{ alignItems: "center" }}>
      <span className="nlogo"><BrandLogo name={i.tool || "Datadog"} size={30} /></span>
      <div className="col gap1" style={{ flex: 1 }}>
        <div className="row gap2" style={{ alignItems: "center" }}>
          <span className="strong">{i.tool || "Integration"}</span>
          <span className="pill-flag" style={{ color: s.c, background: `color-mix(in srgb,${s.c} 14%,transparent)` }}>
            <span className="dot" style={{ background: s.c }} />{s.t}
          </span>
        </div>
        <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{i.detail || ""}</span>
      </div>
    </div>
  );
}

function DigestHero({ i, act }: { i: Notification; act: Actions }) {
  const rows = i.stats || [];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 6 }}><span className="eyebrow">SINCE YOU WERE AWAY</span></div>
      <div className="nlist">
        {rows.map((s) => (
          <a key={s.label} className="nrow nrow--link"
            onClick={(e) => { e.preventDefault(); act.nav(s.route); }}
            style={{ cursor: "pointer" } as CSSProperties}>
            <span className={`metric__value ${s.accent ? "metric__value--accent" : ""}`} style={{ fontSize: 22, minWidth: 34, textAlign: "right" }}>{String(s.n)}</span>
            <span className="nrow__t">{s.label}</span>
            <Icon name="arrowR" size={13} />
          </a>
        ))}
      </div>
    </div>
  );
}

/* ---- the TYPES registry: one entry per kind (icon + tint + hero + actions) ---- */
const TYPES: Record<NotificationKind, TypeDef> = {
  meeting: {
    icon: "calendar", label: "Meeting", tint: "neutral",
    hero: (i) => <MeetingHero i={i} />,
    actions: (_i, act) => (<>
      <Button variant="accent" pill onClick={() => act.toast("Opening meeting summary (prototype)")}><Icon name="file" size={13} />Open summary</Button>
      <Button pill onClick={() => act.toast("transcript (prototype)")}>Transcript</Button>
      <Button pill onClick={() => act.toast("recording (prototype)")}><Icon name="eye" size={13} />Recording</Button>
    </>),
  },
  mention: {
    icon: "team", label: "Mention", tint: "neutral",
    hero: (i) => <MentionHero i={i} />,
    actions: (_i, act) => (<>
      <Button variant="accent" pill onClick={() => act.toast("Reply (prototype)")}><Icon name="share" size={13} />Reply</Button>
      <Button pill onClick={() => act.nav("/livechat")}>Open in Live chat <Icon name="arrowR" size={13} /></Button>
    </>),
  },
  signal: {
    icon: "target", label: "Signal", tint: "accent",
    hero: (i) => <SignalHero i={i} />,
    actions: (i, act) => (<>
      <Button variant="accent" pill onClick={() => act.goto(i.initiative, "Validate")}>Review evidence <Icon name="arrowR" size={13} /></Button>
      <Button pill onClick={() => act.toast("Snoozed until tomorrow")}>Snooze</Button>
    </>),
  },
  decision: {
    icon: "check", label: "Decision", tint: "accent",
    hero: (i) => <DecisionHero i={i} />,
    actions: (i, act) => (<>
      <Button variant="accent" pill onClick={() => act.toast("Approved · spinning up Act tasks", { kind: "success" })}><Icon name="check" size={13} />Approve &amp; plan</Button>
      <Button pill onClick={() => act.goto(i.initiative, "Decide")}>Compare candidates</Button>
    </>),
  },
  task: {
    icon: "flag", label: "Act task", tint: "warn",
    hero: (i) => <TaskHero i={i} />,
    actions: (i, act) => (<>
      <Button variant="accent" pill onClick={() => act.goto(i.initiative, "Act")}>Open ticket <Icon name="arrowR" size={13} /></Button>
      <Button pill onClick={() => act.nav("/tasks")}>My tasks</Button>
    </>),
  },
  launch: {
    icon: "rocket", label: "Launch", tint: "success",
    hero: (i) => <LaunchHero i={i} />,
    actions: (i, act) => (<>
      <Button variant="accent" pill onClick={() => act.goto(i.initiative, "Measure")}>Open in Measure <Icon name="arrowR" size={13} /></Button>
      <Button pill onClick={() => act.nav("/launches")}>All launches</Button>
    </>),
  },
  integration: {
    icon: "plug", label: "Integration", tint: "danger",
    hero: (i) => <IntegrationHero i={i} />,
    actions: (_i, act) => (<>
      <Button variant="accent" pill onClick={() => act.toast("reconnect (prototype)")}><Icon name="plug" size={13} />Reconnect</Button>
      <Button pill onClick={() => act.nav("/integrations")}>Manage integrations</Button>
    </>),
  },
  digest: {
    icon: "inbox", label: "Digest", tint: "neutral",
    hero: (i) => <DigestHeroWrap i={i} />,
    actions: (_i, act) => (<>
      <Button variant="accent" pill onClick={() => act.nav("/dashboard")}>Open dashboard <Icon name="arrowR" size={13} /></Button>
      <Button pill onClick={() => act.markAll()}>Mark all read</Button>
    </>),
  },
};
/* DigestHero needs the act callbacks; a tiny wrapper reaches them via context-free
   prop passed through the reading pane (see ReadingPane). */
function DigestHeroWrap({ i }: { i: Notification }) {
  const act = useDigestActions();
  return <DigestHero i={i} act={act} />;
}
/* digest hero rows navigate — expose the nav callback the pane already has. */
const DigestActionsCtx = createContext<Actions | null>(null);
function useDigestActions(): Actions {
  const a = useContext(DigestActionsCtx);
  if (!a) throw new Error("DigestHero used outside reading pane");
  return a;
}

const T = (kind: NotificationKind): TypeDef => TYPES[kind] || TYPES.meeting;

/* ================= READING PANE ================= */
function NotifHeader({ i, t }: { i: Notification; t: TypeDef }) {
  return (
    <div className="nhead">
      <span className={`nhead__medal nmedal nmedal--${t.tint}`}><Icon name={t.icon} size={20} /></span>
      <div className="nhead__main">
        <div className="row gap2" style={{ alignItems: "center" }}>
          <span className="eyebrow">{t.label.toUpperCase()}</span>
          {i.code && <span className="ent-code">{i.code}</span>}
          <span className="faint mono" style={{ fontSize: "var(--t-2xs)" }}>{i.when} ago</span>
        </div>
        <h1 className="nhead__title">{i.title}</h1>
        <div className="row gap2 nhead__src">
          <SourceLead i={i} />
          <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{i.body}</span>
        </div>
      </div>
    </div>
  );
}

function RoutedCard({ init, onOpen }: { init: Initiative; onOpen: () => void }) {
  return (
    <div className="card card--fill card--pad nrouted">
      <div className="row between">
        <div className="col gap1">
          <span className="eyebrow">ROUTED TO INITIATIVE</span>
          <span className="strong"><span className="ent-code">{iniCode(init)}</span> {init.name}</span>
        </div>
        <button className="btn btn--pill" onClick={onOpen}>Open <Icon name="arrowR" size={13} /></button>
      </div>
    </div>
  );
}

function ReadingPane({ i, init, act }:
  { i: Notification | undefined; init: Initiative | undefined; act: Actions }) {
  if (!i) {
    return (
      <div className="empty">
        <div className="empty__icon"><Icon name="inbox" size={22} /></div>
        <h3 style={{ fontSize: 16 }}>Inbox zero</h3>
        <p>Nothing selected in this folder.</p>
      </div>
    );
  }
  const t = T(i.kind);
  return (
    <DigestActionsCtx.Provider value={act}>
      <div className="fade-in nread">
        <NotifHeader i={i} t={t} />
        {t.hero(i)}
        {init && <RoutedCard init={init} onOpen={() => act.nav(`/initiatives/${init.id}`)} />}
        {i.tags && i.tags.length > 0 && (
          <div className="row gap2 nread__tags">
            {i.tags.map((tg) => <span key={tg} className="chip chip--mono">{tg.toUpperCase()}</span>)}
          </div>
        )}
        <div className="nread__foot">{t.actions(i, act)}</div>
        <div className="nread__hint faint">Swipe a message in the list ← archive · → delete</div>
      </div>
    </DigestActionsCtx.Provider>
  );
}

/* ================= LIST ROW (with swipe) ================= */
function ItemRow({ i, active, onSelect, onSwipe }:
  { i: Notification; active: boolean; onSelect: () => void; onSwipe: (action: "archive" | "delete") => void }) {
  const t = T(i.kind);
  const itemRef = useRef<HTMLDivElement>(null);
  const bgARef = useRef<HTMLDivElement>(null);
  const bgDRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ startX: 0, dx: 0, dragging: false });
  const TH = 92;

  const zoom = () => {
    if (typeof document === "undefined") return 1;
    const el = document.querySelector(".app");
    const z = el ? parseFloat(getComputedStyle(el).zoom as string) : 1;
    return z && !isNaN(z) ? z : 1;
  };

  const onDown = (e: React.PointerEvent) => {
    const item = itemRef.current!;
    drag.current = { startX: e.clientX, dx: 0, dragging: true };
    item.style.transition = "none";
    try { item.setPointerCapture(e.pointerId); } catch { /* noop */ }
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d.dragging) return;
    const item = itemRef.current!, bgA = bgARef.current!, bgD = bgDRef.current!;
    d.dx = (e.clientX - d.startX) / zoom();
    item.style.transform = `translateX(${d.dx}px)`;
    const a = Math.min(1, Math.abs(d.dx) / TH);
    if (d.dx < 0) { bgA.style.opacity = String(a); bgD.style.opacity = "0"; }
    else { bgD.style.opacity = String(a); bgA.style.opacity = "0"; }
  };
  const onEnd = () => {
    const d = drag.current; if (!d.dragging) return;
    d.dragging = false;
    const item = itemRef.current!, bgA = bgARef.current!, bgD = bgDRef.current!;
    item.style.transition = "";
    if (Math.abs(d.dx) < 6) { onSelect(); return; }
    if (d.dx < -TH) { item.style.transform = "translateX(-110%)"; setTimeout(() => onSwipe("archive"), 130); }
    else if (d.dx > TH) { item.style.transform = "translateX(110%)"; setTimeout(() => onSwipe("delete"), 130); }
    else { item.style.transform = "translateX(0)"; bgA.style.opacity = "0"; bgD.style.opacity = "0"; }
  };

  return (
    <div className="swipe" data-swipe={i.id}>
      <div ref={bgARef} className="swipe__bg swipe__bg--archive"><Icon name="archive" size={16} /><span>Archive</span></div>
      <div ref={bgDRef} className="swipe__bg swipe__bg--delete"><span>Delete</span><Icon name="trash" size={16} /></div>
      <div ref={itemRef}
        className={`inbox-item ${i.unread ? "inbox-item--unread" : ""} ${active ? "inbox-item--active" : ""}`}
        data-sel={i.id}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}>
        <span className={`inbox-item__icon nmedal nmedal--${t.tint}`}><Icon name={t.icon} size={15} /></span>
        <div className="inbox-item__body">
          <div className="inbox-item__top">
            {i.unread && <span className="dot dot--accent" />}
            <span className={`ntag ntag--${t.tint}`}>{t.label}</span>
            <span className="inbox-item__when">{i.when}</span>
          </div>
          <div className="inbox-item__t" style={{ marginTop: 3 }}>{i.title}</div>
          <div className="inbox-item__sub">{i.body}</div>
        </div>
      </div>
    </div>
  );
}

/* ================= FOLDERS (label lookup — mirrors inbox.js) ================= */
const FOLDER_LABEL: Record<string, string> = {
  all: "All", unread: "Unread", meeting: "Meetings", mention: "Mentions",
  signal: "Signals", decision: "Decisions", task: "Act tasks", launch: "Launches",
  integration: "Integrations", digest: "Digests",
};
const matches = (i: Notification, f: Folder) =>
  f === "all" ? true : f === "unread" ? i.unread : i.kind === f;

/* ================= PAGE ================= */
export default function Page() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const folder = (params.get("folder") as Folder) || "all";
  const selParam = params.get("sel");

  const [inbox, setInbox] = useState<Notification[]>([]);
  const [inits, setInits] = useState<Initiative[]>([]);
  const [q, setQ] = useState("");

  useEffect(() => { getInbox().then(setInbox); getInitiatives().then(setInits); }, []);

  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return inbox.filter((i) => {
      if (!matches(i, folder)) return false;
      if (!query) return true;
      return ((i.title || "") + " " + (i.body || "") + " " + (i.from || "") + " " + (i.code || ""))
        .toLowerCase().includes(query);
    });
  }, [inbox, folder, q]);

  const unread = useMemo(() => inbox.filter((i) => i.unread).length, [inbox]);
  const folderLabel = FOLDER_LABEL[folder] || "All";

  /* selection: URL param, else the first row in the folder */
  const selected = useMemo(() => {
    if (selParam && list.some((i) => i.id === selParam)) return selParam;
    return list.length ? list[0].id : null;
  }, [selParam, list]);
  const current = inbox.find((i) => i.id === selected);
  const currentInit = current?.initiative ? inits.find((x) => x.id === current.initiative) : undefined;

  const setSel = useCallback((id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("sel", id); else next.delete("sel");
    router.replace(`/inbox?${next.toString()}`, { scroll: false });
  }, [params, router]);

  const select = useCallback((id: string) => {
    setInbox((prev) => prev.map((x) => x.id === id ? { ...x, unread: false } : x));
    setSel(id);
  }, [setSel]);

  const doSwipe = useCallback((id: string, action: "archive" | "delete") => {
    const it = inbox.find((x) => x.id === id);
    setInbox((prev) => prev.filter((x) => x.id !== id));
    if (selected === id) {
      const rest = list.filter((x) => x.id !== id);
      setSel(rest[0]?.id ?? null);
    }
    if (it) toast(`${action === "archive" ? "Archived" : "Deleted"} · ${it.title}`, { kind: action === "archive" ? "success" : "danger" });
  }, [inbox, list, selected, setSel, toast]);

  const markAll = useCallback(() => {
    setInbox((prev) => prev.map((i) => ({ ...i, unread: false })));
    toast("All marked read", { kind: "success" });
  }, [toast]);

  /* per-kind action callbacks passed into every reading template */
  const act: Actions = useMemo(() => ({
    toast,
    nav: (href: string) => router.push(href),
    goto: (initId, phase) => { if (initId) router.push(`/initiatives/${initId}?phase=${phase}`); },
    markAll,
  }), [toast, router, markAll]);

  return (
    <div className="split inbox-split">
      <div className="inbox-list-col">
        <div className="row between inbox-list-col__head">
          <div className="col gap1">
            <span className="eyebrow">{folderLabel.toUpperCase()}</span>
            <h2 style={{ fontSize: 17 }} className="row gap2">
              Inbox{unread ? <span className="ntag ntag--accent" style={{ fontSize: "var(--t-2xs)" }}>{unread}</span> : null}
            </h2>
          </div>
          <button className="btn btn--sm" disabled={!unread} onClick={markAll}>
            <Icon name="check" size={13} />Mark all read
          </button>
        </div>
        <div className="inbox-list-col__search">
          <span className="input input--sm row gap2" style={{ alignItems: "center" }}>
            <Icon name="search" size={13} />
            <input placeholder="Search inbox" value={q} onChange={(e) => setQ(e.target.value)}
              style={{ border: 0, background: "none", outline: "none", flex: 1, color: "inherit", font: "inherit" }} />
          </span>
        </div>
        <div className="inbox-list-col__scroll">
          {list.length ? list.map((i) => (
            <ItemRow key={i.id} i={i} active={i.id === selected}
              onSelect={() => select(i.id)} onSwipe={(a) => doSwipe(i.id, a)} />
          )) : (
            <div className="empty" style={{ padding: "48px 24px" }}>
              <div className="empty__icon"><Icon name="inbox" size={20} /></div>
              <p>Nothing in {folderLabel.toLowerCase()}.</p>
            </div>
          )}
        </div>
      </div>
      <div className="split__main nread-wrap">
        <div className="nread-col">
          <ReadingPane i={current} init={currentInit} act={act} />
        </div>
      </div>
    </div>
  );
}
