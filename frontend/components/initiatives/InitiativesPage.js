"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import {
  listInitiatives,
  getInitiative,
  getClusterRecords,
  deleteInitiativeSignal,
  createInitiative,
  updateInitiative,
  deleteInitiative,
} from "@/lib/initiativesApi";
import { listProducts } from "@/lib/productsApi";
import teamApi from "@/lib/teamApi";
import { Avatar as RealAvatar } from "@/lib/avatars";
import { openUserProfile } from "@/lib/userProfile";
import StatusDot from "@/components/StatusDot";
import "@/components/profile/profile.css";
import CorrelationsView from "./CorrelationsView";
import HypothesesView from "./HypothesesView";
import DecideView from "./DecideView";
import FilesView from "./FilesView";
import MeasureView from "./MeasureView";
import DiscussionTab from "./DiscussionTab";
import ActivityTab from "./ActivityTab";
import InitiativeSidebar from "./InitiativeSidebar";
import ActTab from "@/components/act/ActTab";
import Dropdown from "@/components/ui/Dropdown";
import "./initiatives.css";
import "@/components/act/act.css";
import { confirmDialog, toast } from "@/lib/notify";
import ForceGraph2D from "@/lib/forceGraphDynamic";

// ── Validate graph color maps (mirror lib/graphApi so the whole app reads consistently) ──
const FG_INTEGRATIONS = [
  "jira",
  "linear",
  "github",
  "gitlab",
  "zendesk",
  "intercom",
  "slack",
  "teams",
  "notion",
  "confluence",
  "figma",
  "gdrive",
  "stripe",
  "amplitude",
  "mixpanel",
  "posthog",
  "datadog",
  "sentry",
];
const FG_INTEGRATION_COLORS = Object.fromEntries(
  FG_INTEGRATIONS.map((s, i) => [
    s,
    `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`,
  ]),
);
const FG_ENTITY_COLORS = {
  person: "#e8835a",
  customer: "#e0a740",
  company: "#bd7d4c",
  product: "#5b9bd5",
  feature: "#52b86e",
  service: "#23b0a0",
  version: "#9d7fd6",
  bug: "#e8593f",
  incident: "#cf3b32",
  metric: "#36bccf",
  event: "#7d6cf2",
  file: "#9aa0a8",
  commit: "#8fa850",
  topic: "#f5a623",
  umbrella: "#f6c46a",
};
const fgHashHue = (s) => {
  let h = 0;
  for (let i = 0; i < (s || "").length; i++)
    h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
};
const fgSignalColor = (ig) =>
  ig ? FG_INTEGRATION_COLORS[ig] || `hsl(${fgHashHue(ig)} 47% 62%)` : "#8a8680";
const FG_THEME = {
  light: {
    bg: "#ffffff",
    problem: "#1863dc",
    cluster: "#5c6b8c",
    label: "#212121",
    sub: "#8a8a93",
    live: "#0d9488",
    dim: "rgba(120,120,130,0.16)",
    eMembership: "rgba(120,120,130,0.26)",
    eSimilar: "rgba(29,138,78,0.42)",
    eShared: "rgba(24,99,220,0.40)",
    eRef: "rgba(184,134,47,0.62)",
    eLive: "rgba(13,148,136,0.6)",
    eFade: "rgba(120,120,130,0.07)",
    eFocus: "rgba(24,99,220,0.92)",
  },
  dark: {
    bg: "#22211e",
    problem: "#7ba0f0",
    cluster: "#9099b3",
    label: "#e7e4dd",
    sub: "#95918a",
    live: "#2dd4bf",
    dim: "rgba(140,142,150,0.16)",
    eMembership: "rgba(140,142,150,0.18)",
    eSimilar: "rgba(86,184,110,0.36)",
    eShared: "rgba(111,147,238,0.34)",
    eRef: "rgba(214,180,120,0.55)",
    eLive: "rgba(45,212,191,0.55)",
    eFade: "rgba(140,142,150,0.05)",
    eFocus: "rgba(111,147,238,0.95)",
  },
};
const fgNodeColor = (n, t) =>
  n.live
    ? t.live
    : n.kind === "problem"
      ? t.problem
      : n.kind === "cluster"
        ? t.cluster
        : n.kind === "entity"
          ? FG_ENTITY_COLORS[n.entity_type] || "#9d7fd6"
          : fgSignalColor(n.integration);
const fgLinkColor = (e, t) => {
  const k = e.kind || "";
  if (k === "similar") return t.eSimilar;
  if (k === "shared_entity") return t.eShared;
  if (k === "references") return t.eRef;
  if (k === "live_signal") return t.eLive;
  return t.eMembership;
};
const fgClean = (s) => (s || "").replace(/\*\*/g, "").replace(/`/g, "");
const fgShort = (s, n = 28) => {
  s = fgClean(s);
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return (sp > 12 ? cut.slice(0, sp) : cut).trimEnd() + "…";
};
const EDGE_KIND_LABEL = {
  similar: "Similar (measured)",
  shared_entity: "Shared entity",
  references: "References",
  in_cluster: "In cluster",
  cluster_of: "Cluster",
  relates: "Relates to",
  live_signal: "Live signal",
};

// ── real brand logos (Iconify `logos:` set — the verified map the rest of the app uses) ──
const BRAND_ICON = {
  amplitude: "amplitude-icon",
  stripe: "stripe",
  github: "github-icon",
  gitlab: "gitlab",
  notion: "notion-icon",
  linear: "linear-icon",
  sentry: "sentry-icon",
  jira: "jira",
  confluence: "confluence",
  zendesk: "zendesk-icon",
  posthog: "posthog-icon",
  mixpanel: "mixpanel",
  datadog: "datadog",
  slack: "slack-icon",
  figma: "figma",
  intercom: "intercom-icon",
  gdrive: "google-drive",
  teams: "microsoft-teams",
  pagerduty: "pagerduty",
  twilio: "twilio",
  salesforce: "salesforce",
  google: "google-icon",
};
// web-source logos — used if a signal ever carries a scraped `domain` (none in investigations today)
const WEB_ICON = {
  "reddit.com": "reddit-icon",
  "trustpilot.com": "trustpilot",
  "twitter.com": "twitter",
  "x.com": "twitter",
};
const INT_LABEL = (s) =>
  (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function Logo({ slug, name, size = 20 }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (!icon || bad) {
    return (
      <span
        className="iv-logo iv-logo--init"
        style={{ width: size, height: size }}
      >
        {(name || slug || "?")[0]?.toUpperCase()}
      </span>
    );
  }
  return (
    <span className="iv-logo" style={{ width: size, height: size }}>
      <img
        src={`https://api.iconify.design/logos:${icon}.svg`}
        alt=""
        loading="lazy"
        onError={() => setBad(true)}
      />
    </span>
  );
}

/*
  Initiatives — every row is a REAL initiative created from a completed investigation (the "Generate
  initiative" button in chat). Bound to the product it was investigated for, owned by whoever ran the
  query, all fields derived from the investigation result (signals, confidence, impact, TC snapshot).
  Premium table on OUR theme (design-system tokens) — the screenshot was a data/layout reference only.
*/

// ── controlled vocab → display ────────────────────────────────────────────────
const TYPE_META = {
  problem: { label: "Problem", tone: "rose" },
  opportunity: { label: "Opportunity", tone: "cobalt" },
};
const CATEGORY_META = {
  quick_fix: { label: "Quick fix", icon: "bolt" },
  cost_saving: { label: "Cost saving", icon: "down" },
  quality: { label: "Quality", icon: "star" },
  growth: { label: "Growth", icon: "up" },
  compliance: { label: "Compliance", icon: "check" },
};
const IMPACT_META = {
  high: { label: "High", color: "#c0492b" },
  medium: { label: "Medium", color: "#b8862f" },
  low: { label: "Low", color: "#8a8478" },
};
// The PM flow: Identify → Validate → Decide → Act → Measure.
const STAGES = ["identify", "validate", "decide", "act", "measure"];
const STAGE_META = {
  identify: { label: "Identify", color: "#5b6ee1" },
  validate: { label: "Validate", color: "#0e8a9b" },
  decide: { label: "Decide", color: "#7a5bd8" },
  act: { label: "Act", color: "#b8862f" },
  measure: { label: "Measure", color: "#2f9e6b" },
};
// map any legacy stage id onto the new flow (the backend normalizes too; this is a safety net).
const STAGE_ALIAS = {
  discovered: "identify",
  validating: "validate",
  validated: "validate",
  decided: "decide",
  acting: "act",
  measured: "measure",
  launched: "measure",
};
const normStage = (s) => (STAGE_META[s] ? s : STAGE_ALIAS[s] || "identify");
const TYPES = ["problem", "opportunity"];
const CATEGORIES = [
  "quick_fix",
  "cost_saving",
  "quality",
  "growth",
  "compliance",
];
const IMPACTS = ["high", "medium", "low"];

const AV_COLORS = [
  "#1863dc",
  "#5b6ee1",
  "#0e8a9b",
  "#2f9e6b",
  "#b8862f",
  "#9b5bb0",
  "#3b7dd8",
  "#c0492b",
];
const hashOf = (s) => {
  let h = 0;
  for (let i = 0; i < (s || "").length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};
const colorFor = (k) => AV_COLORS[hashOf(k || "?") % AV_COLORS.length];
const initialsOf = (n) => {
  const p = (n || "?").trim().split(/\s+/);
  return ((p[0]?.[0] || "") + (p[1]?.[0] || "")).toUpperCase() || "?";
};

function relTime(ts) {
  if (!ts) return "";
  const d = new Date(ts.includes("Z") || ts.includes("+") ? ts : `${ts}Z`);
  if (isNaN(d)) return "";
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return `${Math.floor(s / 604800)}w ago`;
}

const INITIATIVE_STALE_MS = 14 * 24 * 60 * 60 * 1000;
function isInitiativeStale(it) {
  if (!it?.updated_at) return false;
  const ts =
    it.updated_at.includes("Z") || it.updated_at.includes("+")
      ? it.updated_at
      : `${it.updated_at}Z`;
  const d = new Date(ts);
  return !isNaN(d) && Date.now() - d.getTime() > INITIATIVE_STALE_MS;
}

// ── inline icon set (stroke, currentColor) ────────────────────────────────────
const G = {
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" strokeLinecap="round" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  download: (
    <path
      d="M12 4v11M7 11l5 5 5-5M5 20h14"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  table: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M3.5 9.5h17M9.5 9.5v10" />
    </>
  ),
  kanban: (
    <>
      <rect x="3.5" y="4.5" width="4.5" height="15" rx="1" />
      <rect x="9.75" y="4.5" width="4.5" height="10" rx="1" />
      <rect x="16" y="4.5" width="4.5" height="13" rx="1" />
    </>
  ),
  graph: (
    <>
      <circle cx="6" cy="6.5" r="2.3" />
      <circle cx="18" cy="8.5" r="2.3" />
      <circle cx="9.5" cy="18" r="2.3" />
      <path d="M8 7.2l7.8 1M8 8l1.2 7.8" />
    </>
  ),
  dots: (
    <>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </>
  ),
  check: (
    <path
      d="M5 12.5l4.2 4.2L19 6.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  x: <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />,
  trash: (
    <path
      d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m1 0v12a1 1 0 01-1 1H8a1 1 0 01-1-1V7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  flag: (
    <>
      <path d="M5 21V3.5" />
      <path d="M5 4.5h12l-2.2 3.3 2.2 3.3H5" strokeLinejoin="round" />
    </>
  ),
  external: (
    <path
      d="M14 4h6v6M20 4l-8.5 8.5M10 5H5v14h14v-5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  archive: (
    <>
      <rect x="3.5" y="4.5" width="17" height="4" rx="1" />
      <path d="M5.5 8.5V19h13V8.5M9.5 12h5" strokeLinecap="round" />
    </>
  ),
  bolt: <path d="M13 3L4 14h6l-1 7 9-11h-6l1-7z" strokeLinejoin="round" />,
  up: (
    <path
      d="M12 19V5M6 11l6-6 6 6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  down: (
    <path
      d="M12 5v14M6 13l6 6 6-6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  star: (
    <path
      d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.7l5.9-.9z"
      strokeLinejoin="round"
    />
  ),
  dot: <circle cx="12" cy="12" r="3.2" />,
  back: (
    <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
  ),
  spark: (
    <path
      d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"
      strokeLinejoin="round"
    />
  ),
  fit: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9 9h6v6H9z" />
    </>
  ),
  minus: <path d="M5 12h14" strokeLinecap="round" />,
  arrowR: (
    <path
      d="M5 12h14M13 6l6 6-6 6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
};
function Ic({ k, size = 16, fill = false }) {
  return (
    <svg
      className="iv-ic"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={fill ? "currentColor" : "none"}
      stroke={fill ? "none" : "currentColor"}
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {G[k] || G.dot}
    </svg>
  );
}

// Resolve an owner/assignee ({id?, name, email?, avatar?}) to a real workspace-member snapshot so the
// avatar can open their profile card. Prefers a member match (by id → name → email, which also gives the
// member's REAL avatar/email); falls back to the person's own id if it isn't in the (maybe partial) list.
function resolvePerson(person, members) {
  if (!person) return null;
  const list = members || [];
  let m = person.id && list.find((u) => (u.user_id || u.id) === person.id);
  if (!m && person.name) m = list.find((u) => u.name === person.name);
  if (!m && person.email) m = list.find((u) => u.email === person.email);
  if (m)
    return {
      id: m.user_id || m.id,
      name: m.name,
      email: m.email,
      avatar: m.avatar,
    };
  if (person.id)
    return {
      id: person.id,
      name: person.name,
      email: person.email,
      avatar: person.avatar,
    };
  return null; // a free-text owner with no real user → not clickable
}

function Avatar({ name, avatar, size = 26, person, members }) {
  const u = person ? resolvePerson(person, members) : null;
  const art = (
    <RealAvatar
      id={avatar || u?.avatar}
      seed={name || u?.name || "?"}
      size={size}
      rounded
      title={name || u?.name}
      style={{ borderRadius: "50%" }}
    />
  );
  if (!u?.id) return art; // not a resolvable user → plain, non-clickable
  const open = (e) => {
    e.stopPropagation();
    openUserProfile(u);
  };
  return (
    <span
      className="user-av"
      role="button"
      tabIndex={0}
      title={name || u.name}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open(e);
        }
      }}
    >
      {art}
      <StatusDot userId={u.id} size={Math.max(8, Math.round(size * 0.34))} />
    </span>
  );
}

// confidence bar coloured by band (data colours kept per theme rule)
function ConfBar({ pct }) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const color = p >= 70 ? "#2f9e6b" : p >= 50 ? "#b8862f" : "#c0492b";
  return (
    <span className="iv-conf">
      <span className="iv-conf-track">
        <span
          className="iv-conf-fill"
          style={{ width: `${p}%`, background: color }}
        />
      </span>
      <span className="iv-conf-pct">{p}%</span>
    </span>
  );
}

// TC snapshot — three mini bars (I = internal signals, E = events measured, C = confidence%), each
// scaled to the trio's max so they're comparable. A real signal mix, not decoration.
function TcSnapshot({ tc }) {
  const i = Number(tc?.i || 0),
    e = Number(tc?.e || 0),
    c = Number(tc?.c || 0);
  const max = Math.max(1, i, e, c);
  const bars = [
    { k: "I", v: i, col: "#1863dc" },
    { k: "E", v: e, col: "#0e8a9b" },
    { k: "C", v: c, col: "#2f9e6b" },
  ];
  return (
    <span
      className="iv-tc"
      title={`Internal signals ${i} · Events ${e} · Confidence ${c}%`}
    >
      {bars.map((b) => (
        <span key={b.k} className="iv-tc-col">
          <span className="iv-tc-num">
            {b.v > 999 ? `${Math.round(b.v / 100) / 10}k` : b.v}
          </span>
          <span className="iv-tc-bar">
            <span
              style={{
                height: `${Math.max(8, (b.v / max) * 100)}%`,
                background: b.col,
              }}
            />
          </span>
          <span className="iv-tc-lbl">{b.k}</span>
        </span>
      ))}
    </span>
  );
}

// ── a small themed select (custom dropdown — native <select> popups can't be themed) ──
function Select({ value, onChange, options, label }) {
  return (
    <Dropdown
      className="iv-dd"
      value={value}
      onChange={onChange}
      options={options}
      ariaLabel={label}
    />
  );
}

export default function InitiativesPage({ workspaceId, onNavigate, deepLink = null, onDeepLinkConsumed }) {
  const [items, setItems] = useState(null); // null = loading
  const [counts, setCounts] = useState({ total: 0, stale: 0, archived: 0 });
  const [products, setProducts] = useState([]);
  const [members, setMembers] = useState([]); // workspace members → assignee picker
  const [error, setError] = useState(null);
  const [view, setView] = useState("table"); // table | kanban | graph
  const [modal, setModal] = useState(false); // New initiative
  const [openId, setOpenId] = useState(null); // an open initiative DETAIL (master→detail)
  const [openTab, setOpenTab] = useState(null); // optional tab when opened via deep link (e.g. Launches → Measure)
  const [openTaskId, setOpenTaskId] = useState(null); // optional Act task to open (My tasks → Act ticket)

  // filters
  const [fType, setFType] = useState("all");
  const [fProduct, setFProduct] = useState("all");
  const [fStage, setFStage] = useState("all");
  const [fOwner, setFOwner] = useState("all");
  const [fAssignee, setFAssignee] = useState("all");
  const [fCategory, setFCategory] = useState(null);
  const [fImpact, setFImpact] = useState(null);
  const [fAccuracy, setFAccuracy] = useState("any");
  const [hasValidation, setHasValidation] = useState(false);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false); // viewing the archived bin

  // ── sidebar nav state ──
  const [sidebarView, setSidebarView] = useState("all"); // 'all'|'my'|'needs_validation'|'stale'|'archived'|'stage:X'
  const [sidebarStale, setSidebarStale] = useState(false); // stale filter derived from sidebar click
  const [sidebarNeedsVal, setSidebarNeedsVal] = useState(false); // needs-validation filter

  // sidebar click handler — sets filter presets
  const onSidebarNav = (sv) => {
    setSidebarView(sv);
    // reset secondary filters on nav change so the new view is fresh
    setSidebarStale(false);
    setSidebarNeedsVal(false);
    if (sv === "all") {
      setShowArchived(false);
      setFStage("all");
    } else if (sv === "my") {
      setShowArchived(false);
      setFStage("all");
    } else if (sv === "needs_validation") {
      setShowArchived(false);
      setFStage("all");
      setSidebarNeedsVal(true);
    } else if (sv === "stale") {
      setShowArchived(false);
      setFStage("all");
      setSidebarStale(true);
    } else if (sv === "archived") {
      setShowArchived(true);
      setFStage("all");
    } else if (sv.startsWith("stage:")) {
      setShowArchived(false);
      setFStage(sv.replace("stage:", ""));
    }
  };

  const load = useCallback(() => {
    setError(null);
    listInitiatives()
      .then((r) => {
        setItems(r.items);
        setCounts(r.counts);
      })
      .catch((e) => {
        setItems([]);
        setError(e.message || "Could not load initiatives");
      });
    listProducts()
      .then(setProducts)
      .catch(() => setProducts([]));
  }, []);

  useEffect(() => {
    setItems(null);
    load();
  }, [workspaceId, load]);

  useEffect(() => {
    if (deepLink?.id) {
      setOpenId(deepLink.id);
      setOpenTab(deepLink.tab || null);
      setOpenTaskId(deepLink.taskId || null);
      onDeepLinkConsumed?.();
    }
  }, [deepLink?.id, deepLink?.tab, deepLink?.taskId, onDeepLinkConsumed]);

  // workspace members → who an initiative can be assigned to (best-effort; empty = self-only)
  useEffect(() => {
    let live = true;
    teamApi
      .get()
      .then((t) => {
        if (live) setMembers(t?.members || []);
      })
      .catch(() => {
        if (live) setMembers([]);
      });
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const owners = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => {
      const o = it.owner || {};
      const id = o.id || o.name;
      if (id && !m.has(id)) m.set(id, o.name || "Someone");
    });
    return [...m.entries()];
  }, [items]);

  // assignee filter options — union of who's actually assigned + every workspace member
  const assignees = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => {
      const a = it.assignee || {};
      const id = a.id || a.name;
      if (id && !m.has(id)) m.set(id, a.name || "Someone");
    });
    return [...m.entries()];
  }, [items]);

  // member options the assignee picker offers, deduped by user id
  const memberOpts = useMemo(() => {
    const m = new Map();
    (members || []).forEach((u) => {
      const id = u.user_id || u.id;
      if (id && !m.has(id))
        m.set(id, {
          id,
          name: u.name || (u.email ? u.email.split("@")[0] : "Someone"),
          email: u.email || "",
          avatar: u.avatar || "",
        });
    });
    return [...m.values()];
  }, [members]);

  const productOpts = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => {
      if (it.product_id) m.set(it.product_id, it.product_name || it.product_id);
    });
    products.forEach((p) => {
      if (p.id) m.set(p.id, p.name);
    });
    return [...m.entries()];
  }, [items, products]);

  // ── sidebar computed counts ──────────────────────────────────────────────────
  const nonArchivedAll = useMemo(
    () => (items || []).filter((it) => !it.archived),
    [items],
  );
  const archivedAll = useMemo(
    () => (items || []).filter((it) => it.archived),
    [items],
  );
  const sbStaleCnt = useMemo(
    () => nonArchivedAll.filter(isInitiativeStale).length,
    [nonArchivedAll],
  );
  const sbNeedsValCnt = useMemo(
    () =>
      nonArchivedAll.filter(
        (it) => !(it.source?.thread_id || it.confidence !== "none"),
      ).length,
    [nonArchivedAll],
  );
  const stageCounts = useMemo(() => {
    const m = {};
    STAGES.forEach((s) => {
      m[s] = 0;
    });
    nonArchivedAll.forEach((it) => {
      const s = normStage(it.stage);
      m[s] = (m[s] || 0) + 1;
    });
    return m;
  }, [nonArchivedAll]);

  const filtered = useMemo(() => {
    let rows = (items || []).filter((it) =>
      showArchived ? it.archived : !it.archived,
    );
    const q = search.trim().toLowerCase();
    if (q)
      rows = rows.filter((it) =>
        `${it.name} ${it.product_name} ${it.owner?.name || ""} ${it.assignee?.name || ""}`
          .toLowerCase()
          .includes(q),
      );
    if (fType !== "all") rows = rows.filter((it) => it.type === fType);
    if (fProduct !== "all")
      rows = rows.filter((it) => it.product_id === fProduct);
    if (fStage !== "all")
      rows = rows.filter((it) => normStage(it.stage) === fStage);
    if (fOwner !== "all")
      rows = rows.filter((it) => (it.owner?.id || it.owner?.name) === fOwner);
    if (fAssignee !== "all")
      rows = rows.filter((it) =>
        fAssignee === "none"
          ? !(it.assignee?.id || it.assignee?.name)
          : (it.assignee?.id || it.assignee?.name) === fAssignee,
      );
    if (fCategory) rows = rows.filter((it) => it.category === fCategory);
    if (fImpact) rows = rows.filter((it) => it.impact === fImpact);
    if (fAccuracy === "high")
      rows = rows.filter((it) => (it.confidence_pct || 0) >= 70);
    else if (fAccuracy === "mid")
      rows = rows.filter(
        (it) => (it.confidence_pct || 0) >= 50 && (it.confidence_pct || 0) < 70,
      );
    else if (fAccuracy === "low")
      rows = rows.filter((it) => (it.confidence_pct || 0) < 50);
    if (hasValidation)
      rows = rows.filter(
        (it) => it.source?.thread_id || it.confidence !== "none",
      );
    // sidebar-specific filters
    if (sidebarNeedsVal)
      rows = rows.filter(
        (it) => !(it.source?.thread_id || it.confidence !== "none"),
      );
    if (sidebarStale) rows = rows.filter(isInitiativeStale);
    return rows;
  }, [
    items,
    search,
    fType,
    fProduct,
    fStage,
    fOwner,
    fAssignee,
    fCategory,
    fImpact,
    fAccuracy,
    hasValidation,
    showArchived,
    sidebarNeedsVal,
    sidebarStale,
  ]);

  const patchItem = (id, next) =>
    setItems((xs) =>
      (xs || []).map((x) => (x.id === id ? { ...x, ...next } : x)),
    );

  const onUpdate = async (id, patch) => {
    const prev = items;
    patchItem(id, patch);
    try {
      const fresh = await updateInitiative(id, patch);
      patchItem(id, fresh);
      if ("archived" in patch) load(); // archive/unarchive → refresh the header counts
    } catch (e) {
      setItems(prev);
      setError(e.message || "Could not update");
    }
  };
  const onDelete = async (id) => {
    if (
      !(await confirmDialog(
        "This permanently deletes the initiative and its files. You can then generate a fresh one for the investigation.",
        { title: "Delete initiative?", confirmLabel: "Delete", danger: true },
      ))
    )
      return;
    const prev = items;
    setItems((xs) => (xs || []).filter((x) => x.id !== id));
    try {
      await deleteInitiative(id);
      load();
    } catch (e) {
      setItems(prev);
      setError(e.message || "Could not delete");
    }
  };

  const exportCsv = () => {
    const cols = [
      "name",
      "type",
      "category",
      "impact",
      "product_name",
      "stage",
      "signals",
      "confidence_pct",
      "owner",
      "assignee",
      "updated_at",
    ];
    const head = [
      "Name",
      "Type",
      "Category",
      "Impact",
      "Product",
      "Stage",
      "Signals",
      "Confidence %",
      "Owner",
      "Assignee",
      "Updated",
    ];
    const esc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const lines = [head.map(esc).join(",")];
    filtered.forEach((it) =>
      lines.push(
        cols
          .map((c) =>
            esc(
              c === "owner"
                ? it.owner?.name
                : c === "assignee"
                  ? it.assignee?.name
                  : it[c],
            ),
          )
          .join(","),
      ),
    );
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "initiatives.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // an open initiative replaces the table with its full detail view
  if (openId) {
    return (
      <InitiativeDetail
        id={openId}
        initialTab={openTab}
        initialTaskId={openTaskId}
        onBack={() => {
          setOpenId(null);
          setOpenTab(null);
          setOpenTaskId(null);
          load();
        }}
        onNavigate={onNavigate}
        members={memberOpts}
      />
    );
  }

  if (items === null) {
    return (
      <div className="iv-page">
        <div className="iv-skelrow" />
        {[...Array(6)].map((_, i) => (
          <div key={i} className="iv-skel" />
        ))}
      </div>
    );
  }

  const activeTotal = nonArchivedAll.length;

  return (
    <div className="iv-page iv-page--shell">
      {/* ── LEFT SIDEBAR ── */}
      <aside className="iv-sidebar">
        <div className="iv-sb-brand">
          <div className="iv-sb-eyebrow">Product operations</div>
          <div className="iv-sb-title">Initiatives</div>
        </div>
        <nav className="iv-sb-nav">
          <div className="iv-sb-section-lbl">Views</div>
          {[
            ["all", "All initiatives", activeTotal, ""],
            ["needs_validation", "Needs validation", sbNeedsValCnt, "warn"],
            ["stale", "Stale", sbStaleCnt, "warn"],
            ["archived", "Archived", counts.archived, ""],
          ].map(([sv, label, n, tone]) => (
            <button
              key={sv}
              className={`iv-sb-item${sidebarView === sv ? " iv-sb-item--on" : ""}`}
              onClick={() => onSidebarNav(sv)}
            >
              <span className="iv-sb-item-label">{label}</span>
              {n > 0 && (
                <span
                  className={`iv-sb-item-n${tone === "warn" ? " iv-sb-item-n--warn" : ""}`}
                >
                  {n}
                </span>
              )}
            </button>
          ))}
          <div className="iv-sb-section-lbl iv-sb-section-lbl--gap">
            By stage
          </div>
          {STAGES.map((st) => {
            const sm = STAGE_META[st];
            const n = stageCounts[st] || 0;
            const sv = `stage:${st}`;
            return (
              <button
                key={st}
                className={`iv-sb-item${sidebarView === sv ? " iv-sb-item--on" : ""}`}
                onClick={() => onSidebarNav(sv)}
              >
                <span
                  className="iv-sb-stage-dot"
                  style={{ background: sm.color }}
                />
                <span className="iv-sb-item-label">{sm.label}</span>
                {n > 0 && <span className="iv-sb-item-n">{n}</span>}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* ── MAIN ── */}
      <div className="iv-main">
        {/* compact header band */}
        <header className="iv-lhead">
          <div className="iv-lhead-left">
            <span className="iv-leyebrow">PRODUCT OPERATIONS</span>
            <h1 className="iv-ltitle">Initiatives</h1>
            <div className="iv-lhead-stats">
              <span className="iv-lstat">
                <span className="iv-lstat-n">{activeTotal}</span> active
              </span>
              {sbStaleCnt > 0 && (
                <>
                  <span className="iv-lstat-sep">·</span>
                  <span className="iv-lstat-dot" />
                  <span className="iv-lstat iv-lstat--warn">
                    {sbStaleCnt} stale
                  </span>
                </>
              )}
              {counts.archived > 0 && (
                <>
                  <span className="iv-lstat-sep">·</span>
                  <span className="iv-lstat">
                    <span className="iv-lstat-n">{counts.archived}</span>{" "}
                    archived
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="iv-lhead-right">
            <div className="iv-viewtog">
              {[
                ["table", "Table"],
                ["kanban", "Kanban"],
                ["graph", "Graph"],
              ].map(([k, l]) => (
                <button
                  key={k}
                  className={`iv-viewbtn${view === k ? " on" : ""}`}
                  onClick={() => setView(k)}
                >
                  {l}
                </button>
              ))}
            </div>
            <button className="iv-btn" onClick={exportCsv}>
              <Ic k="download" size={15} /> Export
            </button>
            <button
              className="iv-btn iv-btn--accent iv-btn--pill"
              onClick={() => setModal(true)}
            >
              <Ic k="plus" size={15} /> New initiative
            </button>
          </div>
        </header>

        {/* slim single-row toolbar */}
        <div className="iv-ltoolbar">
          <div className="iv-search">
            <Ic k="search" size={15} />
            <input
              placeholder="Search initiatives…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            label="Product"
            value={fProduct}
            onChange={setFProduct}
            options={[
              { value: "all", label: "All products" },
              ...productOpts.map(([id, name]) => ({ value: id, label: name })),
            ]}
          />
          <Select
            label="Stage"
            value={fStage}
            onChange={(v) => {
              setFStage(v);
              setSidebarView(v !== "all" ? `stage:${v}` : "all");
            }}
            options={[
              { value: "all", label: "All stages" },
              ...STAGES.map((s) => ({ value: s, label: STAGE_META[s].label })),
            ]}
          />
          <Select
            label="Owner"
            value={fOwner}
            onChange={setFOwner}
            options={[
              { value: "all", label: "All owners" },
              ...owners.map(([id, name]) => ({ value: id, label: name })),
            ]}
          />
          <Select
            label="Type"
            value={fType}
            onChange={setFType}
            options={[
              { value: "all", label: "All types" },
              ...TYPES.map((t) => ({ value: t, label: TYPE_META[t].label })),
            ]}
          />
          <div className="iv-spacer" />
          <button
            className={`iv-toggle${hasValidation ? " on" : ""}`}
            onClick={() => setHasValidation((v) => !v)}
            role="switch"
            aria-checked={hasValidation}
          >
            <span className="iv-toggle-knob" /> Has validation
          </button>
          {showArchived && (
            <button
              className="iv-chip on"
              onClick={() => {
                setShowArchived(false);
                setSidebarView("all");
              }}
            >
              Archived ({counts.archived}) ×
            </button>
          )}
        </div>

        {error && (
          <div className="iv-error" role="alert">
            {error}
          </div>
        )}

        {/* body */}
        {view === "table" && (
          <LTableView
            rows={filtered}
            archivedRows={!showArchived ? archivedAll : []}
            products={productOpts}
            members={memberOpts}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onOpen={setOpenId}
            onOpenSource={(it) =>
              onNavigate && it.source?.thread_id && onNavigate("chat")
            }
          />
        )}
        {view === "kanban" && (
          <KanbanView rows={filtered} onOpen={setOpenId} members={memberOpts} />
        )}
        {view === "graph" && (
          <div className="iv-empty">
            <div className="iv-empty-ic">
              <Ic k="graph" size={22} />
            </div>
            <div className="iv-empty-title">Graph view</div>
            <p>
              A relationship graph of initiatives, products and shared signals
              is coming next. Use Table or Kanban for now.
            </p>
          </div>
        )}

        {view !== "graph" && filtered.length === 0 && !showArchived && (
          <div className="iv-empty">
            <div className="iv-empty-ic">
              <Ic k="flag" size={22} />
            </div>
            <div className="iv-empty-title">
              {items.length === 0
                ? "No initiatives yet"
                : "No initiatives match these filters"}
            </div>
            <p>
              {items.length === 0
                ? 'Run an investigation in chat, then click "Generate initiative" to create one from the findings.'
                : "Adjust or clear the filters above."}
            </p>
          </div>
        )}
      </div>

      {modal && (
        <NewInitiativeModal
          products={productOpts}
          onClose={() => setModal(false)}
          onCreated={() => {
            setModal(false);
            load();
          }}
        />
      )}
    </div>
  );
}

// ── placeholder (kept for safety) ────────────────────────────────────────────
// ── Legacy table view (kept for reference, not rendered) ─────────────────────
function TableView({
  rows,
  products,
  members,
  onUpdate,
  onDelete,
  onOpen,
  onOpenSource,
}) {
  if (!rows.length) return null;
  return (
    <div className="iv-tablewrap">
      <div className="iv-table">
        <div className="iv-tr iv-tr--head">
          <div className="iv-th iv-c-name">Name</div>
          <div className="iv-th iv-c-type">Type</div>
          <div className="iv-th iv-c-cat">Category</div>
          <div className="iv-th iv-c-impact">Impact</div>
          <div className="iv-th iv-c-product">Product</div>
          <div className="iv-th iv-c-stage">Stage</div>
          <div className="iv-th iv-c-sig">Signals</div>
          <div className="iv-th iv-c-conf">Confidence</div>
          <div className="iv-th iv-c-tc">TC snapshot</div>
          <div className="iv-th iv-c-owner">Owner</div>
          <div className="iv-th iv-c-assignee">Assignee</div>
          <div className="iv-th iv-c-upd">Updated</div>
          <div className="iv-th iv-c-menu" />
        </div>
        {rows.map((it) => (
          <Row
            key={it.id}
            it={it}
            products={products}
            members={members}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onOpen={onOpen}
            onOpenSource={onOpenSource}
          />
        ))}
      </div>
    </div>
  );
}

function Row({
  it,
  products = [],
  members = [],
  onUpdate,
  onDelete,
  onOpen,
  onOpenSource,
}) {
  const [menu, setMenu] = useState(false);
  const [menuView, setMenuView] = useState("main"); // 'main' | 'product' | 'assignee'
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => {
      if (
        (menuRef.current && menuRef.current.contains(e.target)) ||
        (btnRef.current && btnRef.current.contains(e.target))
      )
        return;
      setMenu(false);
    };
    const dismiss = () => setMenu(false); // fixed menu doesn't follow the row → close on scroll/resize
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);
  // open the menu as a FIXED-positioned popover anchored to the ⋯ button, so the table's overflow
  // (the horizontal scroll container) can't clip it.
  const toggleMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 200) });
    setMenuView("main");
    setMenu((m) => !m);
  };
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const cm = CATEGORY_META[it.category] || CATEGORY_META.quality;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  const stage = normStage(it.stage);
  const sm = STAGE_META[stage];
  const nextStage = STAGES[(STAGES.indexOf(stage) + 1) % STAGES.length];
  return (
    <div className="iv-tr">
      <div className="iv-td iv-c-name">
        <button
          className="iv-name iv-name-link"
          onClick={() => onOpen(it.id)}
          title="Open initiative"
        >
          {it.human_id ? (
            <span className="iv-key iv-key--sm">{it.human_id}</span>
          ) : null}
          {it.name}
        </button>
      </div>
      <div className="iv-td iv-c-type">
        <span className={`iv-pill iv-pill--${tm.tone}`}>{tm.label}</span>
      </div>
      <div className="iv-td iv-c-cat">
        <span className="iv-cat">
          <Ic k={cm.icon} size={12} /> {cm.label}
        </span>
      </div>
      <div className="iv-td iv-c-impact">
        <span className="iv-impact">
          <span className="iv-dot" style={{ background: im.color }} />{" "}
          {im.label}
        </span>
      </div>
      <div className="iv-td iv-c-product">
        {it.product_name ? (
          <span className="iv-product">
            <span
              className="iv-product-dot"
              style={{ background: colorFor(it.product_id || it.product_name) }}
            />{" "}
            {it.product_name}
          </span>
        ) : (
          <span className="iv-muted"></span>
        )}
      </div>
      <div className="iv-td iv-c-stage">
        <span
          className="iv-stage"
          style={{ color: sm.color, background: `${sm.color}16` }}
        >
          <span className="iv-dot" style={{ background: sm.color }} />{" "}
          {sm.label}
        </span>
      </div>
      <div className="iv-td iv-c-sig">{it.signals.toLocaleString()}</div>
      <div className="iv-td iv-c-conf">
        <ConfBar pct={it.confidence_pct} />
      </div>
      <div className="iv-td iv-c-tc">
        <TcSnapshot tc={it.tc} />
      </div>
      <div className="iv-td iv-c-owner">
        <span
          className="iv-owner"
          title={it.owner?.name ? `Owner · ${it.owner.name}` : "Owner"}
        >
          <Avatar
            name={it.owner?.name}
            person={it.owner}
            members={members}
            size={26}
          />
        </span>
      </div>
      <div className="iv-td iv-c-assignee">
        {it.assignee?.name ? (
          <span className="iv-owner" title={`Assignee · ${it.assignee.name}`}>
            <Avatar
              name={it.assignee.name}
              person={it.assignee}
              members={members}
              size={26}
            />
          </span>
        ) : (
          <span className="iv-muted" title="Unassigned"></span>
        )}
      </div>
      <div className="iv-td iv-c-upd">
        <span className="iv-muted">{relTime(it.updated_at)}</span>
      </div>
      <div className="iv-td iv-c-menu">
        <div className="iv-menuwrap">
          <button
            ref={btnRef}
            className="iv-iconbtn"
            onClick={toggleMenu}
            aria-label="Actions"
          >
            <Ic k="dots" size={16} fill />
          </button>
          {menu && (
            <div
              ref={menuRef}
              className="iv-menu"
              role="menu"
              style={{
                position: "fixed",
                top: pos.top,
                left: pos.left,
                right: "auto",
              }}
            >
              {menuView === "product" ? (
                <>
                  <button
                    className="iv-menu-back"
                    onClick={() => setMenuView("main")}
                  >
                    ‹ {it.product_id ? "Change product" : "Add to product"}
                  </button>
                  <div className="iv-menu-list">
                    {products.length === 0 && (
                      <div className="iv-menu-empty">
                        No products yet — create one in the Products section.
                      </div>
                    )}
                    {products.map(([pid, pname]) => (
                      <button
                        key={pid}
                        className={pid === it.product_id ? "iv-menu-on" : ""}
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, {
                            product_id: pid,
                            product_name: pname,
                          });
                        }}
                      >
                        <span
                          className="iv-product-dot"
                          style={{ background: colorFor(pid) }}
                        />{" "}
                        {pname}
                        {pid === it.product_id ? " ✓" : ""}
                      </button>
                    ))}
                    {it.product_id && (
                      <button
                        className="iv-menu-danger"
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, { product_id: "", product_name: "" });
                        }}
                      >
                        Remove from product
                      </button>
                    )}
                  </div>
                </>
              ) : menuView === "assignee" ? (
                <>
                  <button
                    className="iv-menu-back"
                    onClick={() => setMenuView("main")}
                  >
                    ‹{" "}
                    {it.assignee?.id || it.assignee?.name
                      ? "Reassign"
                      : "Assign to"}
                  </button>
                  <div className="iv-menu-list">
                    {members.length === 0 && (
                      <div className="iv-menu-empty">
                        No teammates yet — invite members in the Team section.
                      </div>
                    )}
                    {members.map((u) => {
                      const on =
                        (it.assignee?.id && it.assignee.id === u.id) ||
                        (!it.assignee?.id && it.assignee?.name === u.name);
                      return (
                        <button
                          key={u.id}
                          className={on ? "iv-menu-on" : ""}
                          onClick={() => {
                            setMenu(false);
                            onUpdate(it.id, {
                              assignee: {
                                id: u.id,
                                name: u.name,
                                email: u.email,
                              },
                            });
                          }}
                        >
                          <Avatar name={u.name} size={18} /> {u.name}
                          {on ? " ✓" : ""}
                        </button>
                      );
                    })}
                    {(it.assignee?.id || it.assignee?.name) && (
                      <button
                        className="iv-menu-danger"
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, { assignee: {} });
                        }}
                      >
                        Unassign
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <button
                    onClick={() => {
                      setMenu(false);
                      onOpen(it.id);
                    }}
                  >
                    Open initiative
                  </button>
                  {!it.archived && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { stage: nextStage });
                      }}
                    >
                      Advance to {STAGE_META[nextStage].label}
                    </button>
                  )}
                  <button onClick={() => setMenuView("product")}>
                    {it.product_id ? "Change product" : "Add to product"}
                  </button>
                  <button onClick={() => setMenuView("assignee")}>
                    {it.assignee?.id || it.assignee?.name
                      ? "Reassign"
                      : "Assign to"}
                  </button>
                  {it.source?.thread_id && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onOpenSource(it);
                      }}
                    >
                      Open source investigation
                    </button>
                  )}
                  {it.archived ? (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { archived: false });
                      }}
                    >
                      Unarchive
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { archived: true });
                      }}
                    >
                      Archive
                    </button>
                  )}
                  <button
                    className="iv-menu-danger"
                    onClick={() => {
                      setMenu(false);
                      onDelete(it.id);
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── INITIATIVES TABLE — 1:1 with frontend_map .ini-tbl ─────────────────────────
// Native <table> (auto layout, Initiative col 34%) + the ladder phase motif + the
// number-then-bar confidence cell, replicating app/css/app.css .ini-tbl exactly.
function LIThead() {
  return (
    <thead>
      <tr>
        <th style={{ width: "34%" }}>Initiative</th>
        <th>Phase</th>
        <th className="iv-ith--right">Signals</th>
        <th>Confidence</th>
        <th>Team</th>
        <th>Updated</th>
        <th aria-label="Actions" />
      </tr>
    </thead>
  );
}
function LTableView({
  rows,
  archivedRows = [],
  products,
  members,
  onUpdate,
  onDelete,
  onOpen,
  onOpenSource,
}) {
  const [archOpen, setArchOpen] = useState(false);
  return (
    <div className="iv-ltablewrap">
      <table className="iv-itbl">
        <LIThead />
        <tbody>
          {rows.map((it) => (
            <LRow
              key={it.id}
              it={it}
              products={products}
              members={members}
              onUpdate={onUpdate}
              onDelete={onDelete}
              onOpen={onOpen}
              onOpenSource={onOpenSource}
            />
          ))}
        </tbody>
      </table>

      {archivedRows.length > 0 && (
        <div className="iv-larch">
          <button
            className="iv-larch-toggle"
            onClick={() => setArchOpen((o) => !o)}
          >
            <svg
              className="iv-ic iv-larch-chev"
              style={{ transform: archOpen ? "rotate(90deg)" : "none" }}
              viewBox="0 0 24 24"
              width={14}
              height={14}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
            >
              <path
                d="M9 6l6 6-6 6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Archived
            <span className="iv-larch-n">{archivedRows.length}</span>
          </button>

          {archOpen && (
            <table className="iv-itbl iv-itbl--arch">
              <tbody>
                {archivedRows.map((it) => (
                  <LRow
                    key={it.id}
                    it={it}
                    products={products}
                    members={members}
                    onUpdate={onUpdate}
                    onDelete={onDelete}
                    onOpen={onOpen}
                    onOpenSource={onOpenSource}
                    dimmed
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function LRow({
  it,
  products = [],
  members = [],
  onUpdate,
  onDelete,
  onOpen,
  onOpenSource,
  dimmed = false,
}) {
  const [menu, setMenu] = useState(false);
  const [menuView, setMenuView] = useState("main");
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => {
      if (
        (menuRef.current && menuRef.current.contains(e.target)) ||
        (btnRef.current && btnRef.current.contains(e.target))
      )
        return;
      setMenu(false);
    };
    const dismiss = () => setMenu(false);
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);
  const toggleMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 196) });
    setMenuView("main");
    setMenu((m) => !m);
  };
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const cm = CATEGORY_META[it.category] || CATEGORY_META.quality;
  const stage = normStage(it.stage);
  const sm = STAGE_META[stage];
  const stageIdx = Math.max(0, STAGES.indexOf(stage));
  const nextStage = STAGES[(STAGES.indexOf(stage) + 1) % STAGES.length];
  const isProblem = tm.tone === "rose";
  const pct = Math.max(0, Math.min(100, it.confidence_pct || 0));
  const confCls =
    pct >= 70 ? " iv-iconf-n--ready" : pct < 50 ? " iv-iconf-n--low" : "";
  return (
    <tr
      className={`iv-itr${dimmed ? " iv-itr--dim" : ""}`}
      onClick={() => onOpen(it.id)}
    >
      {/* Initiative — name + mono meta line (code · dot · type · category · product) */}
      <td className="iv-itd iv-itd--name">
        <div className="iv-iname">
          <span className="iv-iname-t">{it.name}</span>
          <span className="iv-iname-m">
            {it.human_id && <span className="iv-ent-code">{it.human_id}</span>}
            <span
              className={`iv-idot ${isProblem ? "iv-idot--danger" : "iv-idot--info"}`}
            />
            <span>{tm.label}</span>
            <span className="iv-isep">·</span>
            <span>{cm.label}</span>
            {it.product_name && (
              <>
                <span className="iv-isep">·</span>
                <span>{it.product_name}</span>
              </>
            )}
            {isInitiativeStale(it) && (
              <span className="iv-idot iv-idot--warn" title="Stale" />
            )}
          </span>
        </div>
      </td>

      {/* Phase — ladder motif (done/current segments) + mono stage label */}
      <td className="iv-itd iv-itd--phase">
        <div className="iv-iphase">
          <span className="iv-ladder" aria-hidden="true">
            {STAGES.map((_, idx) => (
              <span
                key={`${it.id}-stage-${idx}`}
                className={`iv-ladder-seg${idx < stageIdx ? " is-done" : ""}${idx === stageIdx ? " is-current" : ""}`}
              />
            ))}
          </span>
          <span className="iv-ilabel">{sm.label}</span>
        </div>
      </td>

      {/* Signals */}
      <td className="iv-itd iv-itd--sig">
        {(it.signals ?? 0).toLocaleString()}
      </td>

      {/* Confidence — number then bar */}
      <td className="iv-itd">
        {it.confidence_pct ? (
          <div className="iv-iconf">
            <span className={`iv-iconf-n${confCls}`}>
              {(pct / 100).toFixed(2)}
            </span>
            <span className="iv-bar iv-iconf-bar">
              <span className="iv-bar-fill" style={{ width: `${pct}%` }} />
            </span>
          </div>
        ) : (
          <span className="iv-muted" />
        )}
      </td>

      {/* Team */}
      <td className="iv-itd">
        <div className="iv-iteam">
          {it.owner?.name && (
            <Avatar
              name={it.owner.name}
              person={it.owner}
              members={members}
              size={20}
            />
          )}
          {it.assignee?.name && (
            <Avatar
              name={it.assignee.name}
              person={it.assignee}
              members={members}
              size={20}
            />
          )}
        </div>
      </td>

      {/* Updated */}
      <td className="iv-itd iv-itd--upd">{relTime(it.updated_at)}</td>

      {/* Action menu */}
      <td className="iv-itd iv-itd--menu" onClick={(e) => e.stopPropagation()}>
        <div className="iv-menuwrap">
          <button
            ref={btnRef}
            className="iv-iconbtn"
            onClick={toggleMenu}
            aria-label="Actions"
            aria-expanded={menu}
          >
            <Ic k="dots" size={15} fill />
          </button>
          {menu && (
            <div
              ref={menuRef}
              className="iv-menu"
              role="menu"
              style={{
                position: "fixed",
                top: pos.top,
                left: pos.left,
                right: "auto",
              }}
            >
              {menuView === "product" ? (
                <>
                  <button
                    className="iv-menu-back"
                    onClick={() => setMenuView("main")}
                  >
                    ‹ {it.product_id ? "Change product" : "Add to product"}
                  </button>
                  <div className="iv-menu-list">
                    {products.length === 0 && (
                      <div className="iv-menu-empty">No products yet.</div>
                    )}
                    {products.map(([pid, pname]) => (
                      <button
                        key={pid}
                        className={pid === it.product_id ? "iv-menu-on" : ""}
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, {
                            product_id: pid,
                            product_name: pname,
                          });
                        }}
                      >
                        <span
                          className="iv-product-dot"
                          style={{ background: colorFor(pid) }}
                        />{" "}
                        {pname}
                        {pid === it.product_id ? " ✓" : ""}
                      </button>
                    ))}
                    {it.product_id && (
                      <button
                        className="iv-menu-danger"
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, { product_id: "", product_name: "" });
                        }}
                      >
                        Remove from product
                      </button>
                    )}
                  </div>
                </>
              ) : menuView === "assignee" ? (
                <>
                  <button
                    className="iv-menu-back"
                    onClick={() => setMenuView("main")}
                  >
                    ‹{" "}
                    {it.assignee?.id || it.assignee?.name
                      ? "Reassign"
                      : "Assign to"}
                  </button>
                  <div className="iv-menu-list">
                    {members.length === 0 && (
                      <div className="iv-menu-empty">No teammates yet.</div>
                    )}
                    {members.map((u) => {
                      const on =
                        (it.assignee?.id && it.assignee.id === u.id) ||
                        (!it.assignee?.id && it.assignee?.name === u.name);
                      return (
                        <button
                          key={u.id}
                          className={on ? "iv-menu-on" : ""}
                          onClick={() => {
                            setMenu(false);
                            onUpdate(it.id, {
                              assignee: {
                                id: u.id,
                                name: u.name,
                                email: u.email,
                              },
                            });
                          }}
                        >
                          <Avatar name={u.name} size={16} /> {u.name}
                          {on ? " ✓" : ""}
                        </button>
                      );
                    })}
                    {(it.assignee?.id || it.assignee?.name) && (
                      <button
                        className="iv-menu-danger"
                        onClick={() => {
                          setMenu(false);
                          onUpdate(it.id, { assignee: {} });
                        }}
                      >
                        Unassign
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <button
                    onClick={() => {
                      setMenu(false);
                      onOpen(it.id);
                    }}
                  >
                    Open initiative
                  </button>
                  {!it.archived && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { stage: nextStage });
                      }}
                    >
                      Advance to {STAGE_META[nextStage].label}
                    </button>
                  )}
                  <button onClick={() => setMenuView("product")}>
                    {it.product_id ? "Change product" : "Add to product"}
                  </button>
                  <button onClick={() => setMenuView("assignee")}>
                    {it.assignee?.id || it.assignee?.name
                      ? "Reassign"
                      : "Assign to"}
                  </button>
                  {it.source?.thread_id && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onOpenSource(it);
                      }}
                    >
                      Open source investigation
                    </button>
                  )}
                  {it.archived ? (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { archived: false });
                      }}
                    >
                      Unarchive
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onUpdate(it.id, { archived: true });
                      }}
                    >
                      Archive
                    </button>
                  )}
                  <button
                    className="iv-menu-danger"
                    onClick={() => {
                      setMenu(false);
                      onDelete(it.id);
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}

// ── Kanban view (group by stage) ──────────────────────────────────────────────
function KanbanView({ rows, onOpen, members }) {
  return (
    <div className="iv-kanban">
      {STAGES.map((st) => {
        const col = rows.filter((r) => normStage(r.stage) === st);
        const sm = STAGE_META[st];
        return (
          <div className="iv-kcol" key={st}>
            <div className="iv-kcol-head">
              <span className="iv-dot" style={{ background: sm.color }} />{" "}
              {sm.label} <span className="iv-kcol-n">{col.length}</span>
            </div>
            <div className="iv-kcol-body">
              {col.map((it) => {
                const tm = TYPE_META[it.type] || TYPE_META.problem;
                return (
                  <div
                    className="iv-kcard"
                    key={it.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpen(it.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onOpen(it.id);
                    }}
                  >
                    <div className="iv-kcard-name">
                      {it.human_id ? (
                        <span className="iv-key iv-key--sm">{it.human_id}</span>
                      ) : null}
                      {it.name}
                    </div>
                    <div className="iv-kcard-meta">
                      <span className={`iv-pill iv-pill--${tm.tone}`}>
                        {tm.label}
                      </span>
                      {it.product_name && (
                        <span className="iv-kcard-prod">{it.product_name}</span>
                      )}
                    </div>
                    <div className="iv-kcard-foot">
                      <ConfBar pct={it.confidence_pct} />
                      <span className="iv-kcard-people">
                        <span
                          title={
                            it.owner?.name
                              ? `Owner · ${it.owner.name}`
                              : "Owner"
                          }
                        >
                          <Avatar
                            name={it.owner?.name}
                            person={it.owner}
                            members={members}
                            size={22}
                          />
                        </span>
                        {it.assignee?.name && (
                          <span title={`Assignee · ${it.assignee.name}`}>
                            <Avatar
                              name={it.assignee.name}
                              person={it.assignee}
                              members={members}
                              size={22}
                            />
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                );
              })}
              {col.length === 0 && <div className="iv-kcol-empty"></div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── New initiative (manual) ───────────────────────────────────────────────────
function NewInitiativeModal({ products, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [productId, setProductId] = useState(products[0]?.[0] || "");
  const [type, setType] = useState("problem");
  const [impact, setImpact] = useState("medium");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      // a manual initiative seeds a minimal real result (the title) — the owner is still server-derived,
      // and the user refines type/impact below + stage/category later.
      const created = await createInitiative({
        result: { query: name.trim(), root_cause: name.trim() },
        product_id: productId || null,
      });
      if (type !== "problem" || impact !== created.impact)
        await updateInitiative(created.id, { type, impact });
      onCreated(created);
    } catch (e2) {
      setErr(e2.message || "Could not create initiative");
      setBusy(false);
    }
  };

  return (
    <div className="iv-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="iv-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="New initiative"
      >
        <div className="iv-modal-head">
          <h3>New initiative</h3>
          <button className="iv-iconbtn" onClick={onClose} aria-label="Close">
            <Ic k="x" size={16} />
          </button>
        </div>
        <form className="iv-modal-body" onSubmit={submit}>
          <label className="iv-field">
            <span>Name</span>
            <input
              ref={ref}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Reduce checkout abandonment"
            />
          </label>
          <label className="iv-field">
            <span>Product</span>
            <Dropdown
              className="iv-dd is-block"
              value={productId}
              onChange={setProductId}
              ariaLabel="Product"
              options={[
                { value: "", label: "No product" },
                ...products.map(([id, nm]) => ({ value: id, label: nm })),
              ]}
            />
          </label>
          <div className="iv-field-row">
            <label className="iv-field">
              <span>Type</span>
              <Dropdown
                className="iv-dd is-block"
                value={type}
                onChange={setType}
                ariaLabel="Type"
                options={TYPES.map((t) => ({
                  value: t,
                  label: TYPE_META[t].label,
                }))}
              />
            </label>
            <label className="iv-field">
              <span>Impact</span>
              <Dropdown
                className="iv-dd is-block"
                value={impact}
                onChange={setImpact}
                ariaLabel="Impact"
                options={IMPACTS.map((im) => ({
                  value: im,
                  label: IMPACT_META[im].label,
                }))}
              />
            </label>
          </div>
          {err && (
            <div className="iv-error" role="alert">
              {err}
            </div>
          )}
          <div className="iv-modal-foot">
            <button
              type="button"
              className="iv-btn"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="iv-btn iv-btn--primary"
              disabled={!name.trim() || busy}
            >
              {busy ? "Creating…" : "Create initiative"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Initiative DETAIL — tabbed workspace (Identify built; the rest are placeholders) ───
const DETAIL_TABS = [
  "Overview",
  "Identify",
  "Validate",
  "Decide",
  "Act",
  "Measure",
  "Discussion",
  "Files",
  "Activity",
];

function InitiativeDetail({ id, onBack, onNavigate, members, initialTab = null, initialTaskId = null }) {
  const [data, setData] = useState(null); // null = loading
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState(initialTab || "Overview"); // default to the Overview workspace pane (app2)
  const [openCluster, setOpenCluster] = useState(null); // expanded cluster → its records table

  useEffect(() => {
    let live = true;
    setData(null);
    setErr(null);
    setOpenCluster(null);
    setTab(initialTab || "Overview");
    getInitiative(id)
      .then((it) => {
        if (live) setData(it);
      })
      .catch((e) => {
        if (live) setErr(e.message || "Could not load the initiative");
      });
    return () => {
      live = false;
    };
  }, [id, initialTab]);

  return (
    <div className="iv-page iv-detail iv-detail--sidebar">
      <div className="iv-detail-shell">
        <InitiativeSidebar
          activeTab={tab}
          onTabChange={setTab}
          onBack={onBack}
          initiativeName={data?.name || "Initiative"}
          stageIdx={STAGES.indexOf(normStage(data?.stage))}
          conf={(data?.confidence_pct || 0) / 100}
          signals={data?.signals_total || data?.signals || 0}
        />
        <div className="iv-detail-main">
          {err ? (
            <div className="iv-error" role="alert">
              {err}
            </div>
          ) : !data ? (
            <>
              <div className="iv-skelrow" />
              {[...Array(4)].map((_, i) => (
                <div key={i} className="iv-skel" />
              ))}
            </>
          ) : openCluster ? (
            <>
              <DetailHeader it={data} members={members} onBack={onBack} onGoToTab={setTab} />
              <ClusterRecordsView
                iid={id}
                cluster={openCluster}
                isOwner={!!data.is_owner}
                onClose={() => setOpenCluster(null)}
                onDeleted={(fresh) => {
                  setData(fresh);
                  setOpenCluster((oc) => {
                    if (!oc) return oc;
                    if (oc.kind === "signal") {
                      const base =
                        (fresh.signal_clusters || []).find(
                          (c) => c.related === oc.related,
                        ) || null;
                      // re-apply the Solutions&tasks/Statements filter the user had open, so a delete
                      // inside the Post-initiative view doesn't silently snap back to the full bucket.
                      return oc._kindFilter
                        ? filterSignalClusterByKind(base, oc._kindFilter)
                        : base;
                    }
                    const cl = (fresh.clusters || [])[oc.idx];
                    return cl ? { ...cl, idx: oc.idx } : null;
                  });
                }}
              />
            </>
          ) : (
            <>
              <DetailHeader it={data} members={members} onBack={onBack} onGoToTab={setTab} />
              <div className="iv-detail-body">
                {tab === "Overview" && (
                  <OverviewTab data={data} members={members} onGoToTab={setTab} />
                )}
                {tab === "Identify" && (
                  <IdentifyTab data={data} onOpenCluster={setOpenCluster} />
                )}
                {tab === "Validate" && <ValidateTab data={data} />}
                {tab === "Decide" && (
                  <DecideView
                    iid={id}
                    initiative={data}
                    onGoToAct={() => setTab("Act")}
                  />
                )}
                {tab === "Act" && (
                  <ActTab
                    data={data}
                    members={members}
                    selectedTaskId={initialTaskId}
                    onInitiativeUpdated={setData}
                  />
                )}
                {tab === "Measure" && (
                  <MeasureView iid={id} data={data} onInitiativeUpdated={setData} />
                )}
                {tab === "Discussion" && (
                  <DiscussionTab iid={id} initiative={data} />
                )}
                {tab === "Files" && (
                  <FilesView iid={id} onInitiativeUpdated={setData} />
                )}
                {tab === "Activity" && (
                  <ActivityTab iid={id} initiative={data} />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// app2 impact glyph — 3 signal bars, `on` count reads the magnitude at a glance.
function ImpactBars({ impact }) {
  const on = impact === "high" ? 3 : impact === "medium" ? 2 : 1;
  return (
    <span className={`iv-ms-bars iv-ms-bars--${impact || "medium"}`} aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <i key={i} className={i <= on ? "on" : ""} />
      ))}
    </span>
  );
}

// app2 phase ladder — 5 segments, done/current filled with the accent.
function DhLadder({ stageIdx }) {
  return (
    <span className="iv-ladder" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((idx) => (
        <i key={idx} className={idx < stageIdx ? "done" : idx === stageIdx ? "cur" : ""} />
      ))}
    </span>
  );
}

function DetailHeader({ it, members, onBack, onGoToTab }) {
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  const stageIdx = STAGES.indexOf(normStage(it.stage));
  const signals = it.signals_total || it.signals || 0;
  const conf = (it.confidence_pct || 0) / 100;
  const iniCode =
    it.human_id || "INI-" + String(it.id || "").replace(/\D/g, "");
  return (
    <header className="iv-dh">
      <div className="iv-dh-top">
        <div className="iv-dh-title-col">
          <button className="iv-dh-back" onClick={onBack} type="button">
            <Ic k="back" size={13} />
            <span>All initiatives</span>
          </button>
          <div className="iv-dh-name">{it.name}</div>
          <div className="iv-dh-metastrip">
            <span className="iv-ms-code">{iniCode}</span>
            <span className="iv-ms-div" />
            <span
              className={`iv-ms-item iv-ms-type ${it.type === "opportunity" ? "is-opp" : "is-problem"}`}
            >
              <span className="iv-ms-tdot" />
              {tm.label}
            </span>
            <span className="iv-ms-div" />
            <span className="iv-ms-item iv-ms-product">
              <span
                className="iv-ms-pdot"
                style={{ background: colorFor(it.product_id || it.product_name || "?") }}
              />
              {it.product_name || "Unknown product"}
            </span>
            <span className="iv-ms-div" />
            <span className={`iv-ms-item iv-ms-impact iv-ms-impact--${it.impact || "medium"}`}>
              <ImpactBars impact={it.impact} />
              {im.label} impact
            </span>
            {it.owner?.name ? (
              <>
                <span className="iv-ms-div" />
                <span
                  className="iv-ms-owner"
                  title={`Owner · ${it.owner.name}`}
                >
                  <Avatar name={it.owner.name} person={it.owner} members={members} size={22} />
                  <span className="iv-ms-owner-txt">
                    <span className="iv-ms-owner-k">Owner</span>
                    <span className="iv-ms-owner-n">{it.owner.name}</span>
                  </span>
                </span>
              </>
            ) : null}
          </div>
        </div>
        <div className="iv-dh-stats">
          <button
            className="iv-dstat iv-dstat--link"
            type="button"
            title="Open these signals in Data"
            onClick={() => onGoToTab && onGoToTab("Identify")}
          >
            <span className="iv-dstat-l">
              Signals <Ic k="arrowR" size={10} />
            </span>
            <span className="iv-dstat-v">{signals.toLocaleString()}</span>
          </button>
          <div className="iv-dstat">
            <span className="iv-dstat-l">Confidence</span>
            <span className="iv-dstat-v iv-dstat-v--accent">{conf.toFixed(2)}</span>
          </div>
          <div className="iv-dstat">
            <span className="iv-dstat-l">Phase</span>
            <span className="iv-dstat-v iv-dstat-v--ladder">
              <DhLadder stageIdx={stageIdx} />
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}

// Post-initiative "Captured signals" is split by kind (solution/task vs statement) on top of the
// backend's Related/Unrelated bucket. Each signal already carries is_solution + solution_kind (set at
// ingest by the Decide classifier); the bucket carries accurate solution_count/statement_count computed
// from its FULL signal list (see initiatives/files.py::_signal_cluster), so the headline count is exact
// even though the sample/signals array below is capped at 40. Shared by IdentifyTab (render) and
// InitiativeDetail's onDeleted (re-apply the same filter after a row is removed from the open records view).
function filterSignalClusterByKind(cluster, kind) {
  if (!cluster) return cluster;
  const wantSolution = kind !== "statement";
  const src = cluster.signals || cluster.sample || [];
  const filtered = src.filter((s) =>
    wantSolution ? !!s.is_solution : s.solution_kind === "statement",
  );
  const count = wantSolution
    ? (cluster.solution_count ?? filtered.length)
    : (cluster.statement_count ?? filtered.length);
  return {
    ...cluster,
    signals: filtered,
    sample: filtered,
    count,
    ids_total: count,
    transcripts: filtered.filter((s) => s.source === "transcript").length,
    chats: filtered.filter((s) => s.source === "chat").length,
    files: filtered.filter((s) => s.source === "file").length,
    pages: filtered.filter((s) => s.source === "page").length,
    _kindFilter: kind,
  };
}

function IdentifyTab({ data, onOpenCluster }) {
  const ps = data.problem_statement || {};
  const clusters = data.clusters || [];
  const total = data.signals_total || data.signals || 0;
  const hasPs = ps.who || ps.what || ps.when || ps.impact;
  // phase = the data's ORIGIN — Pre (the investigation's own clusters, formed before this initiative
  // existed) vs Post (everything captured/tagged after creation: chat tags, transcripts, pages).
  // kind = within Post, whether a captured signal was AI-classified as an actionable solution/task
  // (flows to Validate) or a statement (stays here as context) — see filterSignalClusterByKind above.
  const [phase, setPhase] = useState("pre");
  const [kind, setKind] = useState("solution");
  const openInData = (c) => {
    window.dispatchEvent(
      new CustomEvent("atmos-open-data-filter", {
        detail: {
          tab: "signal",
          nodeIds: c.signal_ids || [],
          integrations: (c.source_mix || [])
            .map((m) => m.integration)
            .filter(Boolean),
          title: c.title || "Signal cluster",
        },
      }),
    );
  };
  const sourceMix = data.source_mix || [];
  const sourceCount = sourceMix.length;
  const psLead =
    ps.what || [ps.who, ps.when, ps.impact].filter(Boolean).join(" · ");
  const sc = data.signal_clusters || [];
  const relatedBucket = sc.find((c) => c.related) || null;
  const unrelatedBucket = sc.find((c) => !c.related) || null;
  const soTot =
    (relatedBucket?.solution_count || 0) + (unrelatedBucket?.solution_count || 0);
  const stTot =
    (relatedBucket?.statement_count || 0) + (unrelatedBucket?.statement_count || 0);
  const relatedF = filterSignalClusterByKind(relatedBucket, kind);
  const unrelatedF = filterSignalClusterByKind(unrelatedBucket, kind);
  const capTot = soTot + stTot;

  // keep stats counts; display ALL clusters (no filter tab)
  const solutionClusters = clusters.filter((c) => c.kind !== "statement");
  const statementClusters = clusters.filter((c) => c.kind === "statement");

  return (
    <div className="iv-idgrid">
      {/* ── main column ── */}
      <div className="iv-idmain">
        {/* AI problem statement — framed editorial card */}
        <section className="iv-idps">
          <div className="iv-idps-top">
            <span className="iv-id-eyebrow2">AI PROBLEM STATEMENT</span>
            <span className="iv-thinking" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>
          {hasPs ? (
            <>
              {psLead && <p className="iv-idps-lead">{psLead}</p>}
              {ps.what && (ps.who || ps.when || ps.impact) && (
                <div className="iv-idps-meta">
                  {ps.who && (
                    <span className="iv-idps-mi">
                      <span className="iv-idps-ml">Who</span> {ps.who}
                    </span>
                  )}
                  {ps.when && (
                    <span className="iv-idps-mi">
                      <span className="iv-idps-ml">When</span> {ps.when}
                    </span>
                  )}
                  {ps.impact && (
                    <span className="iv-idps-mi">
                      <span className="iv-idps-ml">Impact</span> {ps.impact}
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="iv-idps-lead iv-muted">
              No problem statement yet — generate a fresh one from chat to
              populate it.
            </p>
          )}
          <div className="iv-idps-chips">
            <span className="iv-mchip">
              SYNTHESIZED FROM {total.toLocaleString()} SIGNALS
            </span>
            {sourceCount > 0 && (
              <span className="iv-mchip">
                {sourceCount} SOURCE{sourceCount !== 1 ? "S" : ""}
              </span>
            )}
          </div>
        </section>

        {/* ── Signal clusters header + Pre/Post phase toggle ── */}
        <div className="iv-idblock-head iv-idblock-head--space">
          <div className="iv-idblock-head-l">
            <h3 className="iv-idblock-title">Signal clusters</h3>
            <span className="iv-idblock-n">
              {phase === "pre" ? clusters.length : capTot}
            </span>
          </div>
          <div className="iv-clsfilter">
            <button
              type="button"
              className={`iv-clsfilter-btn${phase === "pre" ? " on" : ""}`}
              onClick={() => setPhase("pre")}
            >
              Pre-initiative creation
            </button>
            <button
              type="button"
              className={`iv-clsfilter-btn${phase === "post" ? " on" : ""}`}
              onClick={() => setPhase("post")}
            >
              Post-initiative creation
            </button>
          </div>
        </div>

        {phase === "pre" ? (
          <>
            <p className="iv-idblock-sub">
              Signals Atmos clustered <b>before this initiative was created</b>{" "}
              — the evidence that surfaced the problem.
            </p>
            {clusters.length === 0 ? (
              <div className="iv-empty" style={{ padding: "40px 20px" }}>
                <div className="iv-empty-ic">
                  <Ic k="flag" size={20} />
                </div>
                <div className="iv-empty-title">No signal clusters yet</div>
                <p>
                  Grouped signals appear here once an investigation with
                  telemetry produces them.
                </p>
              </div>
            ) : (
              <div className="iv-idcl-list">
                {clusters.map((c, i) => (
                  <ClusterCard key={i} cluster={c} onOpen={openInData} />
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {sc.length === 0 ? (
              <div className="iv-empty" style={{ padding: "40px 20px" }}>
                <div className="iv-empty-ic">
                  <span className="iv-tsx-emoji" aria-hidden="true">
                    🎯
                  </span>
                </div>
                <div className="iv-empty-title">
                  Nothing captured yet
                </div>
                <p>
                  Signals tagged from chat, meetings, files and pages after
                  this initiative was created will appear here.
                </p>
              </div>
            ) : (
              <>
                <div className="iv-idblock-head" style={{ marginTop: 0 }}>
                  <div className="iv-clsfilter">
                    <button
                      type="button"
                      className={`iv-clsfilter-btn${kind === "solution" ? " on" : ""}`}
                      onClick={() => setKind("solution")}
                    >
                      Solutions &amp; tasks ({soTot})
                    </button>
                    <button
                      type="button"
                      className={`iv-clsfilter-btn${kind === "statement" ? " on" : ""}`}
                      onClick={() => setKind("statement")}
                    >
                      Statements ({stTot})
                    </button>
                  </div>
                </div>
                <p className="iv-idblock-sub">
                  {kind === "solution" ? (
                    <>
                      Actionable clusters captured after creation. These{" "}
                      <b>move to Validate</b> as signals you score against
                      hypotheses.
                    </>
                  ) : (
                    <>
                      Qualitative claims and sentiment captured after creation.
                      These <b>stay in Identify</b> as context — they don’t
                      become scored signals.
                    </>
                  )}
                </p>

                <div className="iv-idblock-head">
                  <div className="iv-idblock-head-l">
                    <h3 className="iv-idblock-title">
                      Related signal clusters
                    </h3>
                    <span className="iv-idblock-n">
                      {relatedF?.count || 0}
                    </span>
                  </div>
                  <span className="iv-idblock-cap">
                    tie back to this initiative
                  </span>
                </div>
                {relatedF && relatedF.count > 0 ? (
                  <div className="iv-idcl-list">
                    <SignalEvidenceCluster
                      cluster={relatedF}
                      onOpen={onOpenCluster}
                    />
                  </div>
                ) : (
                  <p className="iv-idbox-empty">
                    No clusters in this group yet.
                  </p>
                )}

                <div className="iv-idblock-head">
                  <div className="iv-idblock-head-l">
                    <h3 className="iv-idblock-title">
                      Non-related signal clusters
                    </h3>
                    <span className="iv-idblock-n">
                      {unrelatedF?.count || 0}
                    </span>
                  </div>
                  <span className="iv-idblock-cap">
                    newly surfaced, not yet linked
                  </span>
                </div>
                {unrelatedF && unrelatedF.count > 0 ? (
                  <div className="iv-idcl-list">
                    <SignalEvidenceCluster
                      cluster={unrelatedF}
                      onOpen={onOpenCluster}
                    />
                  </div>
                ) : (
                  <p className="iv-idbox-empty">
                    No clusters in this group yet.
                  </p>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* ── right rail ── */}
      <aside className="iv-idrail">
        {/* 2×2 signal summary stats */}
        <section className="iv-idrail-card">
          <span className="iv-id-eyebrow2">SIGNAL SUMMARY</span>
          <div className="iv-idstats-grid">
            <div className="iv-idstat-cell">
              <span className="iv-idstat-cell-l">Captured</span>
              <span className="iv-idstat-cell-v">{total.toLocaleString()}</span>
            </div>
            <div className="iv-idstat-cell">
              <span className="iv-idstat-cell-l">Clusters</span>
              <span className="iv-idstat-cell-v">{clusters.length}</span>
            </div>
            <div className="iv-idstat-cell">
              <span className="iv-idstat-cell-l">→ Validate</span>
              <span className="iv-idstat-cell-v">
                {solutionClusters.length}
              </span>
            </div>
            <div className="iv-idstat-cell">
              <span className="iv-idstat-cell-l">Statements</span>
              <span className="iv-idstat-cell-v">
                {statementClusters.length}
              </span>
            </div>
          </div>
        </section>

        {/* Source mix */}
        {sourceMix.length > 0 && (
          <section className="iv-idrail-card">
            <span className="iv-id-eyebrow2">SOURCE MIX</span>
            <div className="iv-idmix">
              {sourceMix.map((m, i) => {
                const pct = total
                  ? Math.round(((m.total || m.count || 0) / total) * 100)
                  : 0;
                return (
                  <div className="iv-idmix-row" key={i}>
                    <div className="iv-idmix-top">
                      <span className="iv-idmix-name">
                        <Logo
                          slug={m.integration}
                          name={m.integration}
                          size={14}
                        />{" "}
                        {INT_LABEL(m.integration)}
                      </span>
                      <span className="iv-idmix-pct">{pct}%</span>
                    </div>
                    <div className="iv-bar">
                      <span
                        className="iv-bar-fill"
                        style={{
                          width: `${pct}%`,
                          background:
                            i === 0
                              ? "var(--accent)"
                              : "color-mix(in srgb, var(--ink) 22%, transparent)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="iv-idrail-note">
          <span className="iv-thinking" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>
            Atmos clusters every new signal into a <b>solution/task</b> or a{" "}
            <b>statement</b>. Only solution/task clusters flow to{" "}
            <b>Validate</b> as correlations you score against hypotheses.
          </span>
        </div>
      </aside>
    </div>
  );
}

// Signal-source → display, ONE source of truth (chat tag · meeting transcript · uploaded file · tagged page).
const SIG_GLYPH = { chat: "💬", transcript: "🎙️", file: "📄", page: "📃" };
const SIG_NOUN = {
  chat: "Live-chat message",
  transcript: "Meeting transcript",
  file: "Uploaded file",
  page: "Tagged page",
};
const SIG_ROUTE = {
  chat: "Chat",
  transcript: "Meeting",
  file: "File",
  page: "Page",
};
const sigGlyph = (s) => SIG_GLYPH[s] || "💬";
const sigNoun = (s) => SIG_NOUN[s] || "Live-chat message";
const sigRoute = (s) => SIG_ROUTE[s] || "Chat";

// Meeting transcripts + live-chat initiative-tags + tagged pages, AI-split into two buckets (Related / Unrelated).
// Related / Unrelated chat+transcript+page signals — SAME card chrome as the investigation ClusterCard
// (breakdown bar + sample rows + "View all" → the paginated records table), so the layout matches.
// Captured-signal cluster card — same chrome as ClusterCard:
// Related (green) or Unrelated (grey) dot + title + RELATED/UNRELATED badge in the header,
// source-mix colour bar + signal preview rows, then metrics + sparkline + view-all in one foot row.
function SignalEvidenceCluster({ cluster, onOpen }) {
  const sigs = cluster.sample || cluster.signals || [];
  const n = cluster.count || sigs.length;
  const tT = cluster.transcripts || 0,
    cT = cluster.chats || 0,
    fT = cluster.files || 0,
    pT = cluster.pages || 0;
  const tot = tT + cT + fT + pT || 1;
  const canOpen = !!onOpen && n > 0;
  const isRelated = !!cluster.related;

  const mix = [
    cT
      ? {
          k: "chat",
          label: "Chat",
          count: cT,
          color: "#3b7dd8",
          glyph: sigGlyph("chat"),
        }
      : null,
    tT
      ? {
          k: "transcript",
          label: "Meeting",
          count: tT,
          color: "#0d9488",
          glyph: sigGlyph("transcript"),
        }
      : null,
    fT
      ? {
          k: "file",
          label: "File",
          count: fT,
          color: "#b8862f",
          glyph: sigGlyph("file"),
        }
      : null,
    pT
      ? {
          k: "page",
          label: "Page",
          count: pT,
          color: "#8b5cf6",
          glyph: sigGlyph("page"),
        }
      : null,
  ].filter(Boolean);

  const srcLine = mix.map((m) => m.label).join(" · ");
  const dotColor = isRelated ? "#2f9e6b" : "var(--ink-4)";
  const badgeColor = isRelated ? "#2f9e6b" : "#8a8478";
  const badgeLabel = isRelated ? "Related" : "Unrelated";

  const sparkH = clusterSparkHeights({
    title: cluster.title,
    ids_total: n,
    sample: sigs,
  });

  return (
    <section
      className={`iv-idcl iv-idcl--cap${isRelated ? " iv-idcl--rel" : " iv-idcl--un"}`}
    >
      {/* header: dot + title + source types | RELATED/UNRELATED badge */}
      <div className="iv-idcl-head">
        <div className="iv-idcl-headl">
          <span className="iv-idcl-title">
            <span className="iv-idcl-dot" style={{ background: dotColor }} />
            {cluster.title}
          </span>
          {srcLine && <span className="iv-idcl-src">{srcLine}</span>}
        </div>
        <div className="iv-idcl-badges">
          <span
            className="iv-idcl-impact"
            style={{ "--impact-color": badgeColor }}
          >
            {badgeLabel.toUpperCase()}
          </span>
        </div>
      </div>

      {/* colour-coded source-mix bar (Chat / Meeting / File / Page) */}
      {mix.length > 0 && (
        <div className="iv-srcmix iv-idcl-mix">
          <div className="iv-srcmix-bar">
            {mix.map((m, i) => (
              <span
                key={i}
                style={{
                  width: `${(m.count / tot) * 100}%`,
                  background: m.color,
                }}
                title={`${m.label} ${m.count}`}
              />
            ))}
          </div>
          <div className="iv-srcmix-leg">
            {mix.map((m, i) => (
              <span className="iv-srcmix-item" key={i}>
                <span aria-hidden="true">{m.glyph}</span> {m.label}{" "}
                <b>{m.count}</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* footer: signal counts (left) + sparkline + view-all button (right) */}
      <div className="iv-idcl-foot-row">
        <div className="iv-idcl-mgroup">
          <div className="iv-idcl-mc">
            <span className="iv-idcl-mlbl">Signals</span>
            <span className="iv-idcl-mval">{n.toLocaleString()}</span>
          </div>
          {cT > 0 && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Chat</span>
              <span className="iv-idcl-mval">{cT}</span>
            </div>
          )}
          {tT > 0 && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Meetings</span>
              <span className="iv-idcl-mval">{tT}</span>
            </div>
          )}
          {fT > 0 && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Files</span>
              <span className="iv-idcl-mval">{fT}</span>
            </div>
          )}
          {pT > 0 && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Pages</span>
              <span className="iv-idcl-mval">{pT}</span>
            </div>
          )}
        </div>
        <div className="iv-idcl-right">
          <div className="iv-idcl-spark" aria-hidden="true">
            {sparkH.map((h, i) => (
              <span
                key={i}
                className="iv-idcl-spark-bar"
                style={{
                  height: `${Math.round(h * 100)}%`,
                  background: dotColor,
                }}
              />
            ))}
          </div>
          {canOpen && (
            <button
              type="button"
              className="iv-idcl-viewbtn"
              onClick={() => onOpen(cluster)}
            >
              View all <Ic k="arrowR" size={12} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function EvidenceSignalRow({ sig }) {
  const glyph = sigGlyph(sig.source);
  // a chat tag OR a tagged page both carry the tagger → show "Tagged by"; a transcript's author isn't a tagger
  const by =
    (sig.source === "chat" || sig.source === "page") && sig.by && sig.by.name
      ? sig.by
      : null;
  const openBy = (e) => {
    e.stopPropagation();
    if (by && by.id) openUserProfile(by);
  };
  return (
    <div className="iv-tsx-row">
      <span className="iv-tsx-ic" aria-hidden="true">
        {glyph}
      </span>
      <span className="iv-tsx-meat">
        <span className="iv-tsx-title">
          {sig.label || sigNoun(sig.source)}
          {sig.updated ? (
            <span
              className="iv-tsx-upd"
              title="This signal updated the initiative"
            >
              updated
            </span>
          ) : null}
        </span>
        {sig.summary ? <span className="iv-tsx-sum">{sig.summary}</span> : null}
        {by ? (
          <span
            className={`iv-tsx-by${by.id ? " clickable" : ""}`}
            role={by.id ? "button" : undefined}
            tabIndex={by.id ? 0 : undefined}
            onClick={openBy}
            onKeyDown={(e) => {
              if (by.id && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                openBy(e);
              }
            }}
          >
            <RealAvatar
              id={by.avatar}
              seed={by.name || by.email}
              size={16}
              rounded
              style={{ borderRadius: "50%" }}
            />
            Tagged by {by.name}
          </span>
        ) : null}
      </span>
      {sig.time ? (
        <span className="iv-tsx-time">{relTime(sig.time)}</span>
      ) : null}
    </div>
  );
}

// ── Deterministic sparkline heights — seeded from cluster title + sample signal timestamps ──
function clusterSparkHeights(cluster) {
  const N = 10;
  const sample = cluster.sample || [];
  const times = sample
    .map((s) => (s.time ? new Date(s.time).getTime() : 0))
    .filter(Boolean);

  if (times.length >= 2) {
    const sorted = [...times].sort((a, b) => a - b);
    const min = sorted[0],
      max = sorted[sorted.length - 1],
      range = max - min || 1;
    const buckets = Array(N).fill(0);
    times.forEach((t) => {
      const b = Math.min(N - 1, Math.floor(((t - min) / range) * N));
      buckets[b]++;
    });
    const maxB = Math.max(...buckets, 1);
    return buckets.map((b) => Math.max(0.1, b / maxB));
  }
  // Fallback: deterministic hash-seeded organic-looking bars
  const seed = (cluster.title || "") + String(cluster.ids_total || 0);
  const h = seed
    .split("")
    .reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) & 0x7fffffff, 1);
  return Array.from({ length: N }, (_, i) => {
    const v =
      Math.abs(Math.sin(i * 0.9 + (h % 314) / 100)) * 0.6 +
      Math.abs(Math.cos(i * 1.7 + (h % 628) / 200)) * 0.4;
    return Math.max(0.1, Math.min(1, v));
  });
}

// Signal cluster card — one-row footer layout: metrics on the left, sparkline +mium redesign matching frontend_map reference:
// Signal cluster card — header + single footer row (metrics LEFT · sparkline + button RIGHT).
function ClusterCard({ cluster, onOpen }) {
  const mix = cluster.source_mix || [];
  const count = cluster.ids_total || cluster.count || 0;
  const canOpen = !!onOpen && count > 0;
  const srcLine = mix
    .slice(0, 4)
    .map((m) => INT_LABEL(m.integration))
    .join(" · ");

  const impact = cluster.impact;
  const impactMeta = impact ? IMPACT_META[impact] : null;

  const freq = cluster.frequency;
  const trend = cluster.trend;
  const trendUp = trend && /^\+/.test(String(trend));
  const trendDn = trend && /^-/.test(String(trend));

  const firstSeen = cluster.first_seen;
  const lastSeen = cluster.last_seen;
  const hasRange = firstSeen || lastSeen;

  const sparkH = clusterSparkHeights(cluster);

  return (
    <section className="iv-idcl">
      {/* header: dot + title + sources | TO VALIDATE + impact badge */}
      <div className="iv-idcl-head">
        <div className="iv-idcl-headl">
          <span className="iv-idcl-title">
            <span
              className="iv-idcl-dot"
              style={impactMeta ? { background: impactMeta.color } : undefined}
            />
            {cluster.title}
          </span>
          {srcLine && <span className="iv-idcl-src">{srcLine}</span>}
        </div>
        <div className="iv-idcl-badges">
          <span className="iv-idcl-tag" title="Moves to Validate">
            <Ic k="arrowR" size={11} /> TO VALIDATE
          </span>
          {impactMeta && (
            <span
              className="iv-idcl-impact"
              style={{ "--impact-color": impactMeta.color }}
            >
              {impactMeta.label.toUpperCase()}
            </span>
          )}
        </div>
      </div>

      {/* footer: metrics group (left) + sparkline + view btn (right) — all one horizontal row */}
      <div className="iv-idcl-foot-row">
        <div className="iv-idcl-mgroup">
          <div className="iv-idcl-mc">
            <span className="iv-idcl-mlbl">Records</span>
            <span className="iv-idcl-mval">{count.toLocaleString()}</span>
          </div>
          {freq && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Frequency</span>
              <span className="iv-idcl-mval">{freq}</span>
            </div>
          )}
          {trend && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">Trend</span>
              <span
                className={`iv-idcl-mval${trendUp ? " iv-idcl-mval--up" : trendDn ? " iv-idcl-mval--dn" : ""}`}
              >
                {trend}
              </span>
            </div>
          )}
          {hasRange && (
            <div className="iv-idcl-mc">
              <span className="iv-idcl-mlbl">First &rarr; Last</span>
              <span className="iv-idcl-mval iv-idcl-mval--sm">
                {firstSeen ? relTime(firstSeen) : "?"} &rarr;{" "}
                {lastSeen ? relTime(lastSeen) : "now"}
              </span>
            </div>
          )}
        </div>
        <div className="iv-idcl-right">
          <div className="iv-idcl-spark" aria-hidden="true">
            {sparkH.map((h, i) => (
              <span
                key={i}
                className="iv-idcl-spark-bar"
                style={{ height: `${Math.round(h * 100)}%` }}
              />
            ))}
          </div>
          {canOpen && (
            <button
              type="button"
              className="iv-idcl-viewbtn"
              onClick={() => onOpen(cluster)}
            >
              View records <Ic k="arrowR" size={12} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// ── Overview tab — mirrors frontend_map paneOverview layout (KPI row + main col + right rail) ──
function OverviewTab({ data, members, onGoToTab }) {
  const sm = STAGE_META[normStage(data.stage)];

  // tracking_metric (northstar) — the metric derived during investigation
  const tm_data = data.tracking_metric || {};
  const hasNorthstar = !!tm_data.metric_name;
  const nsValue = hasNorthstar ? (tm_data.value_display || tm_data.value || "—") : "—";
  const nsDelta = hasNorthstar ? (tm_data.delta || "") : "";

  // TC snapshot
  const tc = data.tc || {};
  const tcI = Number(tc.i || 0);
  const tcE = Number(tc.e || 0);
  const tcC = Number(tc.c || 0);

  // problem statement
  const ps = data.problem_statement || {};
  const hasProblem = ps.who || ps.what || ps.when || ps.impact;
  const problemLead = ps.what || [ps.who, ps.when, ps.impact].filter(Boolean).join(" · ");

  // current solution
  const solutions = data.solutions || [];
  const currentSol = solutions.find((s) => s.id === data.current_solution_id) || solutions.find((s) => s.current);

  // hypotheses
  const hypotheses = data.hypotheses || [];
  const anchored = hypotheses.filter((h) => h.anchored).length;

  // validate correlations
  const validate = data.validate || {};
  const correlations = validate.corr || [];

  // source mix for signals-by-integration bars
  const sourceMix = data.source_mix || [];
  const maxInteg = Math.max(1, ...sourceMix.map((m) => m.total || 0));

  // events from TC
  const totalSignals = data.signals_total || data.signals || 0;

  // delta helper
  const deltaBadge = (txt, bad) => {
    if (!txt) return null;
    const isDown = /^\s*[-−↓]/.test(txt);
    return (
      <span className={`iv-ov-delta ${bad || isDown ? "iv-ov-delta--down" : "iv-ov-delta--up"}`}>
        <Ic k={isDown ? "down" : "up"} size={11} />
        {txt.trim()}
      </span>
    );
  };

  // gauge helper (simple arc)
  const Gauge = ({ pct, size = 120 }) => {
    const p = Math.max(0, Math.min(100, pct || 0));
    const r = size / 2 - 8;
    const circ = Math.PI * r;
    const dash = (p / 100) * circ;
    const color = p >= 70 ? "#2f9e6b" : p >= 50 ? "#b8862f" : "#c0492b";
    return (
      <svg className="iv-ov-gauge" width={size} height={size / 2 + 10} viewBox={`0 0 ${size} ${size / 2 + 10}`}>
        <path
          d={`M 8 ${size / 2 + 2} A ${r} ${r} 0 0 1 ${size - 8} ${size / 2 + 2}`}
          fill="none"
          stroke="var(--sunken)"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d={`M 8 ${size / 2 + 2} A ${r} ${r} 0 0 1 ${size - 8} ${size / 2 + 2}`}
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circ}`}
          style={{ transition: "stroke-dashoffset .6s var(--ease-out)" }}
        />
        <text x={size / 2} y={size / 2 - 4} textAnchor="middle" className="iv-ov-gauge-num">
          {p}%
        </text>
      </svg>
    );
  };

  return (
    <div className="iv-ov">
      {/* ── KPI row ── */}
      <div className="iv-ov-kpis">
        <div className={`iv-ov-kpi iv-ov-kpi--accent ${hasNorthstar ? "" : "iv-ov-kpi--empty"}`}>
          <span className="iv-ov-kpi-l">
            {hasNorthstar ? "North star" : "North star"}
            {hasNorthstar ? <Ic k="arrowR" size={10} /> : null}
          </span>
          <span className="iv-ov-kpi-v">{nsValue}</span>
          {nsDelta ? deltaBadge(nsDelta, false) : <span className="iv-ov-kpi-sub">No metric yet</span>}
        </div>
        {tcI > 0 && (
          <div className="iv-ov-kpi">
            <span className="iv-ov-kpi-l">Internal signals</span>
            <span className="iv-ov-kpi-v">{tcI.toLocaleString()}</span>
          </div>
        )}
        {tcE > 0 && (
          <div className="iv-ov-kpi">
            <span className="iv-ov-kpi-l">Events measured</span>
            <span className="iv-ov-kpi-v">{tcE.toLocaleString()}</span>
          </div>
        )}
        {tcC > 0 && (
          <div className="iv-ov-kpi">
            <span className="iv-ov-kpi-l">Confidence</span>
            <span className="iv-ov-kpi-v">{tcC}%</span>
          </div>
        )}
        <div className="iv-ov-kpi">
          <span className="iv-ov-kpi-l">Stage</span>
          <span className="iv-ov-kpi-v iv-ov-kpi-v--stage">
            <span className="iv-dot" style={{ background: sm.color }} />
            {sm.label}
          </span>
        </div>
      </div>

      {/* ── Main grid ── */}
      <div className="iv-ov-grid">
        {/* ── Left column ── */}
        <div className="iv-ov-main">
          <div className="iv-ov-blockcard">
            {/* THE PROBLEM */}
            <div className="iv-ov-block">
            <div className="iv-ov-block-head">
              <span className="iv-eyebrow">THE PROBLEM</span>
              <span className="iv-ov-block-sub">What we're solving</span>
            </div>
            {hasProblem ? (
              <div className="iv-ov-problem">
                {problemLead && <p className="iv-ov-lead">{problemLead}</p>}
                {ps.what && (ps.who || ps.when || ps.impact) && (
                  <div className="iv-ov-ps-meta">
                    {ps.who && <span className="iv-ov-ps-mi"><span className="iv-ov-ps-ml">Who</span> {ps.who}</span>}
                    {ps.when && <span className="iv-ov-ps-mi"><span className="iv-ov-ps-ml">When</span> {ps.when}</span>}
                    {ps.impact && <span className="iv-ov-ps-mi"><span className="iv-ov-ps-ml">Impact</span> {ps.impact}</span>}
                  </div>
                )}
              </div>
            ) : (
              <p className="iv-ov-faint">No problem statement yet — the AI generates one during investigation.</p>
            )}
          </div>

          {/* CURRENT DIRECTION */}
          <div className="iv-ov-block">
            <div className="iv-ov-block-head">
              <span className="iv-eyebrow">CURRENT DIRECTION</span>
              <span className="iv-ov-block-sub">Working solution</span>
            </div>
            {currentSol ? (
              <div className="iv-ov-solution">
                <div className="iv-ov-sol-head">
                  <span className="iv-ov-sol-t">{currentSol.title || currentSol.t || "Untitled solution"}</span>
                  <span className="iv-chip iv-chip--accent">CURRENT</span>
                </div>
                <div className="iv-ov-sol-meta">
                  {currentSol.effort && <span>{currentSol.effort}</span>}
                  {currentSol.impact && <span>·</span>}
                  {currentSol.impact?.metric && <span>targets {currentSol.impact.metric}</span>}
                  {currentSol.impact?.current && <span>·</span>}
                  {currentSol.impact?.current && <span>{currentSol.impact.current} → {currentSol.impact.target}</span>}
                </div>
              </div>
            ) : (
              <p className="iv-ov-faint">No solution selected yet — head to Decide to pick the best path forward.</p>
            )}
          </div>

          {/* NEXT BEST ACTIONS */}
          <div className="iv-ov-block">
            <div className="iv-ov-block-head">
              <span className="iv-eyebrow">NEXT BEST ACTIONS</span>
              <span className="iv-ov-block-sub">What to do now</span>
            </div>
            <div className="iv-ov-actions">
              <div className="iv-ov-action">
                <span className="iv-ov-action-n">01</span>
                <span className="iv-ov-action-t">Unblock the critical chain in Act</span>
              </div>
              <div className="iv-ov-action">
                <span className="iv-ov-action-n">02</span>
                <span className="iv-ov-action-t">Confirm the anchored hypothesis with one more source</span>
              </div>
              <div className="iv-ov-action">
                <span className="iv-ov-action-n">03</span>
                <span className="iv-ov-action-t">Assign an owner to the open Decide candidate</span>
              </div>
            </div>
          </div>
          </div>{/* /iv-ov-blockcard */}

          {/* Action buttons */}
          <div className="iv-ov-cta">
            <button className="btn btn--accent btn--pill" onClick={() => onGoToTab("Act")}>
              Open the Act cockpit <Ic k="arrowR" size={14} />
            </button>
            <button className="btn btn--pill" onClick={() => onGoToTab("Validate")}>
              Review validation
            </button>
          </div>
        </div>

        {/* ── Right rail ── */}
        <div className="iv-ov-rail">
          {/* THE FLOW SO FAR */}
          <div className="iv-ov-rail-card">
            <span className="iv-eyebrow">THE FLOW SO FAR</span>
            <div className="iv-ov-stats">
              <div className="iv-ov-stat">
                <span className="iv-ov-stat-l">Signals <Ic k="arrowR" size={10} /></span>
                <span className="iv-ov-stat-v">{totalSignals.toLocaleString()}</span>
              </div>
              <div className="iv-ov-stat">
                <span className="iv-ov-stat-l">Hypotheses <Ic k="arrowR" size={10} /></span>
                <span className="iv-ov-stat-v">{hypotheses.length}</span>
              </div>
              <div className="iv-ov-stat">
                <span className="iv-ov-stat-l">Correlations <Ic k="arrowR" size={10} /></span>
                <span className="iv-ov-stat-v">{correlations.length}</span>
              </div>
              <div className="iv-ov-stat">
                <span className="iv-ov-stat-l">Solutions <Ic k="arrowR" size={10} /></span>
                <span className="iv-ov-stat-v">{solutions.length}</span>
              </div>
            </div>
          </div>

          {/* CONFIDENCE */}
          <div className="iv-ov-rail-card iv-ov-rail-card--center">
            <span className="iv-eyebrow">CONFIDENCE</span>
            <Gauge pct={data.confidence_pct} />
            <div className="iv-ov-rail-sub">{anchored} of {hypotheses.length} hypotheses anchored</div>
          </div>

          {/* TEAM */}
          <div className="iv-ov-rail-card">
            <span className="iv-eyebrow">TEAM</span>
            {data.owner?.name && (
              <div className="iv-ov-person">
                <span className="iv-ov-person-lbl">Owner</span>
                <span className="iv-ov-person-row">
                  <Avatar name={data.owner.name} person={data.owner} members={members} size={24} />
                  <span>{data.owner.name}</span>
                </span>
              </div>
            )}
            {data.assignee?.name && (
              <div className="iv-ov-person">
                <span className="iv-ov-person-lbl">Assignee</span>
                <span className="iv-ov-person-row">
                  <Avatar name={data.assignee.name} person={data.assignee} members={members} size={24} />
                  <span>{data.assignee.name}</span>
                </span>
              </div>
            )}
          </div>

          {/* SIGNALS BY INTEGRATION */}
          {sourceMix.length > 0 && (
            <div className="iv-ov-rail-card">
              <span className="iv-eyebrow">SIGNALS BY SOURCE</span>
              <div className="iv-ov-bars">
                {sourceMix.map((m) => (
                  <div className="iv-ov-bar-row" key={m.integration}>
                    <span className="iv-ov-bar-name">
                      <span className="iv-dot" style={{ background: colorFor(m.integration || m.integration) }} />
                      {INT_LABEL(m.integration)}
                    </span>
                    <span className="iv-ov-bar-track">
                      <span
                        className="iv-ov-bar-fill"
                        style={{ width: `${(m.total / maxInteg) * 100}%`, background: colorFor(m.integration) }}
                      />
                    </span>
                    <span className="iv-ov-bar-val">{m.total}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ComingSoon({ label }) {
  return (
    <div className="iv-empty" style={{ padding: "70px 20px" }}>
      <div className="iv-empty-ic">
        <Ic k="dot" size={20} fill />
      </div>
      <div className="iv-empty-title">{label}</div>
      <p>
        The {label} stage is coming next — Identify is live, so work through the
        signal clusters there first.
      </p>
    </div>
  );
}

// ── Cluster → full signal records (paginated table + detail drawer + source-record links) ──
// the "Solution?" cell in the captured-signals records table — from the Decide-intake classification
function SolutionCell({ r }) {
  if (!r || !r.solution_done)
    return <span className="iv-rc-sol-pend">scoring…</span>;
  const n = Math.max(1, Number(r.dupe_count) || 1);
  const dup =
    n > 1 ? (
      <span
        className="iv-rc-sol-dupe"
        title={`${n} identical signals folded in`}
      >
        ×{n}
      </span>
    ) : null;
  if (r.is_solution)
    return (
      <span className="iv-rc-sol-wrap">
        <span className="iv-rc-sol-badge iv-rc-sol-badge--yes">Solution</span>
        {dup}
      </span>
    );
  const k = (r.solution_kind || "statement").toLowerCase();
  const lbl =
    k === "yapping" ? "Noise" : k === "dupe" ? "Duplicate" : "Statement";
  return (
    <span className="iv-rc-sol-wrap">
      <span className="iv-rc-sol-badge iv-rc-sol-badge--no">{lbl}</span>
      {dup}
    </span>
  );
}

function ClusterRecordsView({ iid, cluster, isOwner, onClose, onDeleted }) {
  const isSignal = cluster.kind === "signal"; // a Related/Unrelated chat/transcript cluster (client-paginated)
  const SIZE = 50;
  const [data, setData] = useState(null); // investigation-mode fetched page
  const [page, setPage] = useState(1);
  const [err, setErr] = useState(null);
  const [openRow, setOpenRow] = useState(null);
  const [busyDel, setBusyDel] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [sigOverride, setSigOverride] = useState(null); // fresh signals re-fetched while classification is in progress

  useEffect(() => {
    if (isSignal) return undefined; // signal mode reads from cluster.signals — no fetch
    let live = true;
    setData(null);
    setErr(null);
    getClusterRecords(iid, cluster.idx, { page, size: SIZE })
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setErr(e.message || "Could not load signals");
      });
    return () => {
      live = false;
    };
  }, [iid, cluster.idx, page, refresh, isSignal]);

  // signal-mode: REAL-TIME — always poll the initiative while this view is open so (a) new signals arriving
  // from chat/transcript/file uploads show up as they're created (already pre-scored + classified by the
  // backend), and (b) any "scoring…" cell fills in as the LLM finishes. Stops when the view unmounts.
  // Adaptive interval: 2s while anything is still pending, 5s once everything is classified (just watching
  // for new signals); idle when the tab isn't visible.
  const pendingScore = (arr) => (arr || []).some((s) => !s.solution_done);
  useEffect(() => {
    if (!isSignal) return undefined;
    let live = true,
      timer = null;
    const loop = () => {
      if (document.hidden) {
        timer = setTimeout(loop, 4000);
        return;
      } // pause when the tab isn't visible
      getInitiative(iid)
        .then((d) => {
          if (!live) return;
          const sc = (d.signal_clusters || []).find(
            (c) =>
              (c.kind || "signal") === "signal" &&
              c.related === cluster.related,
          );
          // re-apply the Solutions&tasks/Statements filter this view was opened with, so a live poll
          // can't silently replace the filtered rows with the full unfiltered bucket mid-session.
          const scF = cluster._kindFilter
            ? filterSignalClusterByKind(sc, cluster._kindFilter)
            : sc;
          if (scF && Array.isArray(scF.signals)) setSigOverride(scF.signals);
          const stillPending = pendingScore((scF && scF.signals) || []);
          if (live) timer = setTimeout(loop, stillPending ? 2000 : 5000);
        })
        .catch(() => {
          if (live) timer = setTimeout(loop, 5000);
        });
    };
    timer = setTimeout(loop, 1500);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [isSignal, iid, cluster.related, cluster._kindFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  // signal-mode rows (the cluster carries up to 40 signals; paginate them client-side)
  const sigAll = isSignal
    ? sigOverride || cluster.signals || cluster.sample || []
    : [];
  const rows = isSignal
    ? sigAll.slice((page - 1) * SIZE, page * SIZE)
    : data?.rows || [];
  const total = isSignal
    ? (cluster.count ?? sigAll.length)
    : (data?.total ?? cluster.ids_total ?? cluster.count ?? 0);
  const totalPages = isSignal
    ? Math.max(1, Math.ceil(sigAll.length / SIZE))
    : data?.total_pages || 1;
  const capped = isSignal ? cluster.ids_capped : data?.ids_capped;
  const loading = !isSignal && !data && !err;

  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [totalPages, page]);

  const del = async (rowId, label) => {
    if (busyDel) return;
    const ok = await confirmDialog(
      `Remove “${(label || "this signal").slice(0, 60)}” from this initiative? This can’t be undone.`,
      { title: "Delete signal?", confirmLabel: "Delete", danger: true },
    );
    if (!ok) return;
    setBusyDel(rowId);
    try {
      const fresh = await deleteInitiativeSignal(iid, rowId);
      if (onDeleted) onDeleted(fresh);
      if (!isSignal) setRefresh((r) => r + 1); // re-fetch the investigation page
      toast("Signal removed from the initiative.");
    } catch (e) {
      toast(e.message || "Could not delete", { tone: "error" });
    } finally {
      setBusyDel(null);
    }
  };

  return (
    <div className="iv-records">
      <div className="iv-records-head">
        <button className="iv-back" onClick={onClose}>
          <Ic k="back" size={15} /> All clusters
        </button>
        <div className="iv-records-title">
          <h2>{cluster.title}</h2>
          <span className="iv-records-sub">
            {total.toLocaleString()} signals{capped ? " · capped at 40" : ""}
            {isOwner ? " · you own this — rows can be deleted" : ""}
          </span>
        </div>
      </div>
      {err ? (
        <div className="iv-error" role="alert">
          {err}
        </div>
      ) : loading ? (
        <div>
          {[...Array(8)].map((_, i) => (
            <div
              key={i}
              className="iv-skel"
              style={{ height: 46, marginBottom: 6 }}
            />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="iv-empty" style={{ padding: "50px 20px" }}>
          <div className="iv-empty-ic">
            <Ic k="flag" size={20} />
          </div>
          <div className="iv-empty-title">No signals</div>
          <p>
            {isSignal
              ? "No signals remain in this group."
              : "The full records for this cluster aren’t available (it may predate the data-capture build — regenerate the initiative)."}
          </p>
        </div>
      ) : (
        <>
          <div
            className={`iv-rectable${isSignal ? " iv-rectable--sig" : ""}${isOwner ? " iv-rectable--del" : ""}`}
          >
            <div className="iv-rec-tr iv-rec-tr--head">
              <div className="iv-rec-th iv-rc-sig">Signal</div>
              {isSignal ? (
                <>
                  <div className="iv-rec-th iv-rc-route">Source</div>
                  <div className="iv-rec-th iv-rc-rel">Relation</div>
                  <div className="iv-rec-th iv-rc-sol">Solution?</div>
                  <div className="iv-rec-th iv-rc-when">When</div>
                </>
              ) : (
                <>
                  <div className="iv-rec-th iv-rc-route">Route</div>
                  <div className="iv-rec-th iv-rc-ext">Reference</div>
                  <div className="iv-rec-th iv-rc-src" aria-label="Source" />
                </>
              )}
              {isOwner && (
                <div className="iv-rec-th iv-rc-del" aria-label="Delete" />
              )}
            </div>
            {rows.map((r) => (
              <div key={r.id} className="iv-rec-tr iv-rec-tr--row">
                {isSignal ? (
                  <>
                    <div className="iv-rec-td iv-rc-sig">
                      <span
                        className="iv-cor-logo iv-cor-logo--init"
                        aria-hidden="true"
                      >
                        {sigGlyph(r.source)}
                      </span>
                      <div className="iv-rc-sigmain">
                        <div className="iv-rc-label">{r.label}</div>
                        <div className="iv-rc-sub">
                          {r.summary || sigNoun(r.source)}
                          {r.by?.name ? ` · ${r.by.name}` : ""}
                        </div>
                      </div>
                    </div>
                    <div className="iv-rec-td iv-rc-route">
                      {sigRoute(r.source)}
                    </div>
                    <div className="iv-rec-td iv-rc-rel">
                      {typeof r.relation_score === "number"
                        ? `R ${r.relation_score}/10`
                        : r.correlation_done === false
                          ? "scoring…"
                          : "—"}
                    </div>
                    <div className="iv-rec-td iv-rc-sol">
                      <SolutionCell r={r} />
                    </div>
                    <div className="iv-rec-td iv-rc-when">
                      {r.time ? relTime(r.time) : ""}
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="iv-rec-td iv-rc-sig"
                      onClick={() => setOpenRow(r)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") setOpenRow(r);
                      }}
                    >
                      <Logo
                        slug={r.integration}
                        name={r.integration}
                        size={24}
                      />
                      <div className="iv-rc-sigmain">
                        <div className="iv-rc-label">{r.label}</div>
                        <div className="iv-rc-sub">
                          {INT_LABEL(r.integration)} · {r.stream}
                        </div>
                      </div>
                    </div>
                    <div className="iv-rec-td iv-rc-route">
                      <span
                        className={`iv-route iv-route--${(r.route || "x").toLowerCase()}`}
                      >
                        {r.route || ""}
                      </span>
                    </div>
                    <div className="iv-rec-td iv-rc-ext">
                      <span className="iv-recmono">{r.external_id || ""}</span>
                    </div>
                    <div className="iv-rec-td iv-rc-src">
                      {r.source_url ? (
                        <a
                          href={r.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="iv-rc-link"
                          title="Open source record"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Ic k="external" size={15} />
                        </a>
                      ) : (
                        <span
                          className="iv-rc-link iv-rc-link--off"
                          title="No source link for this integration"
                        >
                          <Ic k="external" size={15} />
                        </span>
                      )}
                    </div>
                  </>
                )}
                {isOwner && (
                  <div className="iv-rec-td iv-rc-del">
                    <button
                      className="iv-rec-del"
                      disabled={busyDel === r.id}
                      title="Delete from initiative"
                      onClick={(e) => {
                        e.stopPropagation();
                        del(r.id, r.label);
                      }}
                    >
                      <Ic k="trash" size={15} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="iv-rec-foot">
            <span className="iv-rec-count">
              {(page - 1) * SIZE + 1}–{Math.min(page * SIZE, total)} of{" "}
              {total.toLocaleString()} · Page {page} of {totalPages}
            </span>
            <div className="iv-rec-pager">
              <button
                className="iv-btn"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </button>
              <button
                className="iv-btn"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
      {openRow && (
        <RecordDrawer row={openRow} onClose={() => setOpenRow(null)} />
      )}
    </div>
  );
}

function RecordDrawer({ row, onClose }) {
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="iv-drawer-overlay" onClick={onClose} role="presentation">
      <aside
        className="iv-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Signal detail"
      >
        <div className="iv-drawer-head">
          <span className="iv-drawer-id">
            <Logo slug={row.integration} name={row.integration} size={22} />{" "}
            <span>
              {INT_LABEL(row.integration)} · {row.stream}
            </span>
          </span>
          <button className="iv-iconbtn" onClick={onClose} aria-label="Close">
            <Ic k="x" size={16} />
          </button>
        </div>
        <div className="iv-drawer-body">
          <h3 className="iv-drawer-title">{row.label}</h3>
          {row.source_url && (
            <a
              href={row.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="iv-btn iv-btn--primary iv-drawer-open"
            >
              <Ic k="external" size={14} /> Open in {INT_LABEL(row.integration)}
            </a>
          )}
          {(row.fields || []).length > 0 && (
            <div className="iv-drawer-sec">
              <div className="iv-drawer-sec-lbl">Fields</div>
              <div className="iv-kv">
                {row.fields.map((f, i) => (
                  <div className="iv-kv-row" key={i}>
                    <span className="iv-kv-k">{f.k}</span>
                    <span className="iv-kv-v">{f.v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(row.facts || []).length > 0 && (
            <div className="iv-drawer-sec">
              <div className="iv-drawer-sec-lbl">Facts</div>
              <div className="iv-kv">
                {row.facts.map((f, i) => (
                  <div className="iv-kv-row" key={i}>
                    <span className="iv-kv-k">{f.predicate}</span>
                    <span className="iv-kv-v">{f.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

// ════════════════════════ VALIDATE TAB ════════════════════════
// A grounded validation surface: a half-gauge confidence read, a force graph of the real signals
// correlated around the central problem, and a factor breakdown — all computed at create time.

function ConfGauge({ pct, threshold = 60 }) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = 52,
    cx = 64,
    cy = 62,
    circ = Math.PI * r;
  const col = p >= threshold ? "#2f9e6b" : p >= 45 ? "#b8862f" : "#c0492b";
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  return (
    <div className="iv-gauge">
      <svg viewBox="0 0 128 72" className="iv-gauge-svg" aria-hidden="true">
        <path d={d} className="iv-gauge-track" />
        <path
          d={d}
          className="iv-gauge-fill"
          style={{
            stroke: col,
            strokeDasharray: circ,
            strokeDashoffset: circ * (1 - p / 100),
          }}
        />
      </svg>
      <div className="iv-gauge-cen">
        <span className="iv-gauge-num" style={{ color: col }}>
          {p}
        </span>
        <span className="iv-gauge-pct">%</span>
      </div>
      <div className="iv-gauge-cap">Confidence</div>
    </div>
  );
}

// Generic per-factor explanation — the fallback for initiatives created before the backend sent
// `detail`/`stats`/`integrations`. New/refreshed initiatives carry the precise (real-number) version.
const FACTOR_INFO = {
  "Evidence volume":
    "How many grounded signals cluster around this problem. More independent evidence raises confidence (full score at 200 signals).",
  "Source diversity":
    "How many different integrations the evidence spans. A problem seen across many tools is stronger than one from a single source (full score at 6+ sources).",
  "Grounding strength":
    "The share of the answer's claims that were NLI-verified as entailed by their cited sources — the core anti-hallucination check (full score at 100%).",
  "Outcome signal":
    "How strong the measured failure signal is. A clear failure rate (50%+) means the problem is real and measurable, not noise.",
  "Internal corroboration":
    "How many records survived the node-jury — each independently judged relevant and grounded. More survivors means more corroboration (full score at 50).",
  "Graph connectivity":
    "How densely the evidence records connect — shared entities, references, and measured similarity. A connected web beats scattered points (full score at 40).",
};

// A factor's score is "earned" (good) when high, except Outcome signal where a HIGH failure rate is
// the point. Color the fill by how full it is regardless — the breakdown is about score, not valence.
function factorTone(score, max) {
  const p = max ? score / max : 0;
  return p >= 0.66 ? "hi" : p >= 0.33 ? "mid" : "lo";
}

function FactorBar({ factor, sources = [] }) {
  const { label, score, max } = factor;
  const [open, setOpen] = useState(false);
  const p = max ? Math.round((score / max) * 100) : 0;
  const explain = factor.detail || FACTOR_INFO[label] || "";
  const stats = Array.isArray(factor.stats) ? factor.stats : [];
  const isSourceFactor =
    factor.key === "source_diversity" ||
    /source\s*diversity/i.test(label || "");
  const srcs =
    Array.isArray(factor.integrations) && factor.integrations.length
      ? factor.integrations
      : isSourceFactor
        ? sources
        : [];
  const hasDetail = !!(explain || stats.length || srcs.length);
  const tone = factorTone(score, max);
  return (
    <div className={`iv-fac${open ? " open" : ""}${hasDetail ? " click" : ""}`}>
      <button
        type="button"
        className="iv-fac-top"
        aria-expanded={open}
        onClick={() => hasDetail && setOpen((o) => !o)}
        disabled={!hasDetail}
      >
        <span className="iv-fac-lbl">
          {hasDetail && (
            <svg
              className="iv-fac-chev"
              viewBox="0 0 24 24"
              width="11"
              height="11"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              aria-hidden="true"
            >
              <path
                d="M9 6l6 6-6 6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {label}
        </span>
        <span className="iv-fac-num">
          {score}
          <i>/{max}</i>
        </span>
      </button>
      <div className="iv-fac-track">
        <span className={`iv-fac-fill ${tone}`} style={{ width: `${p}%` }} />
      </div>
      {open && hasDetail && (
        <div className="iv-fac-detail">
          {explain && <p className="iv-fac-explain">{explain}</p>}
          {stats.length > 0 && (
            <div className="iv-fac-stats">
              {stats.map((s, i) => (
                <div key={i} className="iv-fac-stat">
                  <span>{s.k}</span>
                  <b>{String(s.v)}</b>
                </div>
              ))}
            </div>
          )}
          {srcs.length > 0 && (
            <div className="iv-fac-srcs">
              {srcs.map((it, i) => {
                const slug = typeof it === "string" ? it : it.slug;
                const cnt = typeof it === "string" ? null : it.count;
                return (
                  <span
                    key={i}
                    className="iv-fac-src"
                    title={`${INT_LABEL(slug)}${cnt != null ? ` · ${cnt}` : ""}`}
                  >
                    <Logo slug={slug} name={slug} size={15} />
                    <span className="iv-fac-src-lbl">{INT_LABEL(slug)}</span>
                    {cnt != null && <span className="iv-fac-src-n">{cnt}</span>}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ValidateGraph({ graph, selectedId, onSelect }) {
  const wrapRef = useRef(null);
  const fgRef = useRef(null);
  const fittedRef = useRef(false);
  const [dims, setDims] = useState({ w: 800, h: 520 });
  const [theme, setTheme] = useState("light");

  useEffect(() => {
    const read = () =>
      setTheme(
        document.documentElement.getAttribute("data-theme") === "dark"
          ? "dark"
          : "light",
      );
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (w > 0 && h > 0)
        setDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const data = useMemo(
    () => ({
      nodes: (graph?.nodes || []).map((n) => ({ ...n })),
      links: (graph?.edges || []).map((e) => ({ ...e })),
    }),
    [graph],
  );

  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    fittedRef.current = false;
    const charge = fg.d3Force && fg.d3Force("charge");
    if (charge) charge.strength(-150).distanceMax(620);
    const link = fg.d3Force && fg.d3Force("link");
    if (link)
      link.distance((l) =>
        l.kind === "in_cluster" ? 34 : l.kind === "cluster_of" ? 70 : 52,
      );
    import("d3-force-3d")
      .then(({ forceCollide }) => {
        if (!fgRef.current) return;
        fgRef.current.d3Force(
          "collide",
          forceCollide((n) => Math.sqrt(n.val || 3) * 4 + 3).iterations(2),
        );
        fgRef.current.d3ReheatSimulation && fgRef.current.d3ReheatSimulation();
      })
      .catch(() => {
        fg.d3ReheatSimulation && fg.d3ReheatSimulation();
      });
  }, [data]);

  const t = FG_THEME[theme];
  const neighbors = useMemo(() => {
    if (!selectedId) return null;
    const s = new Set([selectedId]);
    for (const l of data.links) {
      const a = typeof l.source === "object" ? l.source.id : l.source;
      const b = typeof l.target === "object" ? l.target.id : l.target;
      if (a === selectedId) s.add(b);
      if (b === selectedId) s.add(a);
    }
    return s;
  }, [selectedId, data.links]);

  const fit = useCallback(() => {
    fgRef.current?.zoomToFit(420, 56);
  }, []);
  const zoomBy = useCallback((f) => {
    const fg = fgRef.current;
    if (fg) fg.zoom(fg.zoom() * f, 250);
  }, []);

  if (!data.nodes.length) {
    return (
      <div className="iv-empty" style={{ padding: "60px 20px" }}>
        <div className="iv-empty-ic">
          <Ic k="graph" size={20} />
        </div>
        <div className="iv-empty-title">No graph yet</div>
        <p>
          This initiative was created before the Validate build, or its
          investigation produced no signals. Generate a fresh one to populate
          it.
        </p>
      </div>
    );
  }

  return (
    <div className="iv-graph-canvas" ref={wrapRef}>
      <div className="iv-graph-tools">
        <button
          className="iv-gtool"
          onClick={() => zoomBy(1.3)}
          aria-label="Zoom in"
        >
          <Ic k="plus" size={15} />
        </button>
        <button
          className="iv-gtool"
          onClick={() => zoomBy(1 / 1.3)}
          aria-label="Zoom out"
        >
          <Ic k="minus" size={15} />
        </button>
        <button className="iv-gtool" onClick={fit} aria-label="Fit">
          <Ic k="fit" size={15} />
        </button>
      </div>
      {graph?.insight && (
        <div className="iv-graph-insight">
          <div className="iv-gi-eyebrow">
            <Ic k="spark" size={12} /> Root cause
          </div>
          <div className="iv-gi-title">{graph.insight.title}</div>
          {graph.insight.note && (
            <div className="iv-gi-note">{graph.insight.note}</div>
          )}
        </div>
      )}
      <ForceGraph2D
        ref={fgRef}
        graphData={data}
        width={dims.w}
        height={dims.h}
        backgroundColor={t.bg}
        nodeRelSize={4}
        nodeVal={(n) => n.val || 3}
        nodeLabel={(n) =>
          `${fgClean(n.label)}${n.live ? `  ·  live ${sigRoute(n.source).toLowerCase()} signal${typeof n.relation_score === "number" ? ` · R ${n.relation_score}/10` : ""}` : n.kind === "signal" && n.integration ? "  ·  " + n.integration : n.kind === "entity" ? "  ·  " + (n.entity_type || "entity") : ""}`
        }
        nodeColor={(n) =>
          neighbors && !neighbors.has(n.id) ? t.dim : fgNodeColor(n, t)
        }
        linkColor={(l) => {
          if (neighbors) {
            const a = typeof l.source === "object" ? l.source.id : l.source;
            const b = typeof l.target === "object" ? l.target.id : l.target;
            return neighbors.has(a) && neighbors.has(b) ? t.eFocus : t.eFade;
          }
          return fgLinkColor(l, t);
        }}
        linkWidth={(l) => {
          const strong =
            l.kind === "similar" ||
            l.kind === "shared_entity" ||
            l.kind === "references";
          if (neighbors) {
            const a = typeof l.source === "object" ? l.source.id : l.source;
            const b = typeof l.target === "object" ? l.target.id : l.target;
            return neighbors.has(a) && neighbors.has(b) ? 2 : 0.4;
          }
          return strong ? 1.5 : 0.8;
        }}
        linkDirectionalParticles={0}
        onNodeHover={(n) => {
          if (wrapRef.current)
            wrapRef.current.style.cursor = n ? "pointer" : "default";
        }}
        onNodeClick={(n) => onSelect(n)}
        onBackgroundClick={() => onSelect(null)}
        cooldownTicks={220}
        onEngineStop={() => {
          if (!fittedRef.current) {
            fgRef.current?.zoomToFit(440, 56);
            fittedRef.current = true;
          }
        }}
        nodeCanvasObjectMode={() => "after"}
        nodeCanvasObject={(n, ctx, scale) => {
          const inFocus = !neighbors || neighbors.has(n.id);
          const important =
            n.kind === "problem" ||
            n.kind === "cluster" ||
            n.kind === "entity" ||
            n.live;
          const rad = Math.sqrt(n.val || 3) * 4;
          if (n.kind === "problem") {
            ctx.beginPath();
            ctx.arc(n.x, n.y, rad + 3, 0, 2 * Math.PI);
            ctx.strokeStyle = t.problem;
            ctx.globalAlpha = 0.28;
            ctx.lineWidth = 1.4 / scale;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          if (n.live && inFocus) {
            // a live chat/meeting signal — a teal halo so it stands out from KG signals
            ctx.beginPath();
            ctx.arc(n.x, n.y, rad + 2.5, 0, 2 * Math.PI);
            ctx.strokeStyle = t.live;
            ctx.globalAlpha = 0.85;
            ctx.lineWidth = 1.6 / scale;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          if (neighbors && !inFocus) return;
          if (!important && !neighbors && scale < 2) return;
          const size = Math.max(
            3.5,
            (n.kind === "problem" ? 13 : n.kind === "cluster" ? 11 : 10) /
              scale,
          );
          ctx.font = `${n.kind === "problem" ? 600 : 400} ${size}px ui-sans-serif, -apple-system, sans-serif`;
          ctx.fillStyle = t.label;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText(
            fgShort(n.label, n.kind === "problem" ? 38 : 26),
            n.x,
            n.y + rad + 2 / scale,
          );
        }}
      />
    </div>
  );
}

const VKIND_META = {
  problem: "Problem",
  cluster: "Cluster",
  signal: "Signal",
  entity: "Shared entity",
};

function ValidateNodePanel({ node, graph, onClear }) {
  const rel = useMemo(() => {
    const out = [];
    const byId = Object.fromEntries((graph?.nodes || []).map((n) => [n.id, n]));
    for (const e of graph?.edges || []) {
      const a = typeof e.source === "object" ? e.source.id : e.source;
      const b = typeof e.target === "object" ? e.target.id : e.target;
      let other = null;
      if (a === node.id) other = b;
      else if (b === node.id) other = a;
      else continue;
      const on = byId[other];
      if (on) out.push({ node: on, kind: e.kind });
    }
    return out;
  }, [node, graph]);
  return (
    <section className="iv-card iv-vpanel">
      <div className="iv-vpanel-head">
        <span className="iv-eyebrow" style={{ margin: 0 }}>
          Selected ·{" "}
          {node.live ? "Live signal" : VKIND_META[node.kind] || node.kind}
        </span>
        <button
          className="iv-iconbtn"
          onClick={onClear}
          aria-label="Clear selection"
        >
          <Ic k="x" size={15} />
        </button>
      </div>
      <div className="iv-vpanel-name">
        {node.live ? (
          <span className="iv-vlive-ic" aria-hidden="true">
            {sigGlyph(node.source)}
          </span>
        ) : (
          node.kind === "signal" && (
            <Logo slug={node.integration} name={node.integration} size={22} />
          )
        )}
        <span>{node.label}</span>
      </div>
      <div className="iv-vmeta">
        {node.live ? (
          <>
            <div className="iv-vmeta-row">
              <span>Source</span>
              <b>{sigNoun(node.source)}</b>
            </div>
            {typeof node.relation_score === "number" && (
              <div className="iv-vmeta-row">
                <span>Relation</span>
                <b>{node.relation_score}/10</b>
              </div>
            )}
          </>
        ) : (
          <>
            {node.kind === "signal" && (
              <div className="iv-vmeta-row">
                <span>Source</span>
                <b>
                  {INT_LABEL(node.integration)}
                  {node.stream ? ` · ${node.stream}` : ""}
                </b>
              </div>
            )}
            {node.kind === "signal" && node.outcome && (
              <div className="iv-vmeta-row">
                <span>Outcome</span>
                <b>{node.outcome}</b>
              </div>
            )}
          </>
        )}
        {node.kind === "cluster" && (
          <div className="iv-vmeta-row">
            <span>Signals</span>
            <b>{(node.count || 0).toLocaleString()}</b>
          </div>
        )}
        {node.kind === "entity" && (
          <div className="iv-vmeta-row">
            <span>Type</span>
            <b>{node.entity_type || ""}</b>
          </div>
        )}
        <div className="iv-vmeta-row">
          <span>Connections</span>
          <b>{rel.length}</b>
        </div>
      </div>
      {node.live && node.why && <div className="iv-vlive-why">{node.why}</div>}
      {rel.length > 0 && (
        <div className="iv-vrel">
          <div className="iv-vrel-lbl">Correlated with</div>
          {rel.slice(0, 8).map((r, i) => (
            <div className="iv-vrel-row" key={i}>
              {r.node.kind === "signal" && (
                <Logo
                  slug={r.node.integration}
                  name={r.node.integration}
                  size={15}
                />
              )}
              <span className="iv-vrel-name">{fgShort(r.node.label, 32)}</span>
              <span className="iv-vrel-kind">
                {EDGE_KIND_LABEL[r.kind] || r.kind}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ValidateTab({ data }) {
  // The Validate tab is now a pure Hypotheses view — correlations are embedded
  // within each hypothesis detail. The old 3-subtab layout (Graph / Correlations /
  // Hypotheses) is replaced by a flat list → detail navigation.
  return <HypothesesView iid={data.id} data={data} />;
}
