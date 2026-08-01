"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  listInitiatives,
  getInitiative,
  getClusterRecords,
  deleteInitiativeSignal,
  createInitiative,
  createInitiativeFromFiles,
  cancelInitiativeBuild,
  updateInitiative,
  deleteInitiative,
  onInitiativesChanged,
} from "@/lib/initiativesApi";
import { listProducts } from "@/lib/productsApi";
import teamApi from "@/lib/teamApi";
import { openUserProfile } from "@/lib/userProfile";
import UserAvatar from "@/components/UserAvatar";
import { Favicon as SiteFavicon } from "./ExternalSignals";
import HypothesesView from "./HypothesesView";
import DecideView from "./DecideView";
import FilesView from "./FilesView";
import MeasureView from "./MeasureView";
import ActivityTab from "./ActivityTab";
import ActTab from "@/components/act/ActTab";
import { openDataFilter, dataLinkProps, hasDataFilter, allSignalIds, clusterNodeIds, kgSignalIds } from "./dataLink";
import {
  Button,
  IconButton,
  BrandLogo,
  Chip,
  Select as AtmosSelect,
  Modal,
  Drawer,
  EmptyState,
  Icon as AtmosIcon,
  AvatarStack,
  Field,
  Label,
  Input,
  useMenu,
  useAtmos,
  PhaseNav,
} from "@/components/atmos-ui";
import SectionFilter from "@/components/common/SectionFilter";
import InfoPopover from "@/components/common/InfoPopover";
import ArcMeter from "./ArcMeter";
import { confirmDialog, toast } from "@/lib/notify";
import { clearShellNav, setShellNav } from "@/lib/shellNav";
import ForceGraph2D from "@/lib/forceGraphDynamic";
import "./initiatives.css";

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

const INT_LABEL = (s) =>
  (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

// Thin wrapper over the shared BrandLogo, kept so the slug/name/size call sites
// below read unchanged. It deliberately drops the old `iv-logo` class: that rule
// plates the mark on a white tile, and marks are backgroundless now.
function Logo({ slug, name, size = 20 }) {
  return <BrandLogo slug={slug} name={name} size={size} />;
}

/*
  Initiatives — every row is a REAL initiative created from a completed investigation (the "Generate
  initiative" button in chat). Bound to the product it was investigated for, owned by whoever ran the
  query, all fields derived from the investigation result (signals, confidence, impact, TC snapshot).
  Premium table on OUR theme (design-system tokens) — the screenshot was a data/layout reference only.
*/

// ── controlled vocab → display ────────────────────────────────────────────────
const TYPE_META = {
  // Icons chosen for semantic contrast — a triangular alert vs a bolt reads at a glance even
  // without the label, and the two glyphs will never be mistaken for each other.
  problem:     { label: "Problem",     tone: "rose",   icon: "alertTriangle" },
  opportunity: { label: "Opportunity", tone: "cobalt", icon: "zap" },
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
export const STAGES = ["identify", "validate", "decide", "act", "measure"];
/* The same five phases as TAB keys. `STAGES` is the DATA vocabulary (what `initiative.stage`
   holds and what `normStage` returns); the detail view's tab switch tests the CAPITALIZED form
   (`tab === "Identify"`). Index-aligned with STAGES, so `STAGES.indexOf(stage)` indexes both. */
const PHASE_TABS = ["Identify", "Validate", "Decide", "Act", "Measure"];
export const STAGE_META = {
  identify: { label: "Identify", color: "#5b6ee1" },
  validate: { label: "Validate", color: "#0e8a9b" },
  decide: { label: "Decide", color: "#7a5bd8" },
  act: { label: "Act", color: "#b8862f" },
  measure: { label: "Measure", color: "#2f9e6b" },
};
const LIFECYCLE_META = {
  in_progress: { label: "In progress", color: "var(--accent)" },
  tracking: { label: "Tracking", color: "var(--warn)" },
  shipped: { label: "Shipped", color: "var(--success)" },
  rolled_back: { label: "Rolled back", color: "var(--danger)" },
  paused: { label: "Paused", color: "var(--text-3)" },
};
const lifecycleMeta = (status) => LIFECYCLE_META[status] || LIFECYCLE_META.in_progress;
// small colorful icon per stage (mirrors InitiativeSidebar workflow icons)
const STAGE_ICON = {
  identify: "target",
  validate: "share",
  decide: "ai",
  act: "rocket",
  measure: "chart",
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
export const normStage = (s) => (STAGE_META[s] ? s : STAGE_ALIAS[s] || "identify");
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

// A manually-created initiative (no investigation behind it) carries no confidence at all —
// `confidence_pct` absent/null and `confidence` absent/null/"" or the explicit "none" band.
// Treat ALL of those shapes as "not yet assessed" rather than trusting any single sentinel.
function hasRealConfidence(it) {
  if (it?.confidence_pct != null) return true;
  const c = it?.confidence;
  return !!c && c !== "none";
}

// The DISPLAYED confidence = the materialized EFFECTIVE value (base + aligned-solution boost +
// post-evidence adjustment) the detail route computes and persists — so the LIST table shows the SAME
// number the detail page shows. The detail overwrites `confidence_pct` in-memory with this same
// effective value; the list only gets the base in `confidence_pct`, so the table must prefer
// `confidence_pct_effective` (falling back to base when no boost was ever materialized). This is the
// fix for the table showing an old/lower confidence than the initiative's own detail page.
function effConf(it) {
  return it?.confidence_pct_effective != null ? it.confidence_pct_effective : it?.confidence_pct;
}

// ── Dashboard "Focus" predicates — MUST mirror server.py `dashboard_overview` exactly, because the
//    dashboard KPI cards deep-link into this list and the row count the PM lands on has to equal the
//    number they just clicked. Two deliberate parity choices:
//      • the BASE `confidence_pct`, NOT effConf() — the backend never sees the effective (boosted)
//        value, so preferring it here would silently inflate the filtered list past the KPI;
//      • the two sets are NOT disjoint — the backend escalates on staleness alone, so a stale but
//        decision-ready initiative legitimately appears in both. Don't "fix" that by excluding it.
const isDecisionReady = (it) =>
  ["decide", "act", "measure"].includes(normStage(it?.stage)) ||
  (it?.confidence_pct ?? 0) >= 70 ||
  it?.confidence === "high";
const isEscalated = (it) =>
  (["high", "critical"].includes(String(it?.impact || "").toLowerCase()) && !isDecisionReady(it)) ||
  isInitiativeStale(it);

// (A legacy inline-SVG icon map `G` lived here — unread since this page moved to <Ic>. Removed.)
// Legacy glyph-key → real atmos-ui icon name (the file's call sites use k="search"/"plus"/…
// unchanged; this just routes through the installed Icon set instead of inline <svg>).
const IC_MAP = {
  search: "search",
  plus: "plus",
  download: "upload",
  chev: "chevDown",
  table: "grid",
  graph: "node",
  dots: "dots",
  check: "check",
  x: "x",
  trash: "trash",
  flag: "flag",
  external: "link",
  archive: "archive",
  bolt: "bolt",
  up: "arrowUp",
  down: "arrowDn",
  star: "star",
  dot: "dot",
  back: "chevLeft",
  spark: "ai",
  fit: "target",
  minus: "x",
  arrowR: "arrowR",
};
function Ic({ k, size = 16 }) {
  return <AtmosIcon name={IC_MAP[k] || k} size={size} />;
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

// A person avatar: resolves the owner/reporter/assignee to a real workspace-member snapshot, then
// renders the canonical <UserAvatar> — the same DiceBear art PLUS that user's LIVE presence dot and
// click-to-open-profile. A free-text owner (no resolvable user) safely renders a plain, dot-less avatar.
function Avatar({ name, avatar, size = 26, dotSize, person, members }) {
  const u = person ? resolvePerson(person, members) : null;
  return (
    <UserAvatar
      user={u || { name, avatar }}
      size={size}
      dotSize={dotSize}
      className="iv-user-av"
      title={name || u?.name}
      avatarStyle={{ borderRadius: "50%" }}
      showStatus
    />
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

// (The local <Select> wrapper was removed — FilterMenu now renders its own row-buttons + submenu.
//  Callers that still need a themed select use AtmosSelect directly.)

export default function InitiativesPage({ workspaceId, onNavigate, deepLink = null, onDeepLinkConsumed, onOpenChange, onSubChange, can = () => true }) {
  const [items, setItems] = useState(null); // null = loading
  const [counts, setCounts] = useState({ total: 0, stale: 0, archived: 0 });
  const [products, setProducts] = useState([]);
  const [members, setMembers] = useState([]); // workspace members → assignee picker
  const [error, setError] = useState(null);
  // The list has ONE view (the table) — the Table/Kanban switch and its state were removed.
  const [modal, setModal] = useState(false); // New initiative
  const [openId, setOpenId] = useState(null); // an open initiative DETAIL (master→detail)
  const [openTab, setOpenTab] = useState(null); // optional tab when opened via deep link (e.g. Launches → Measure)
  const [openTaskId, setOpenTaskId] = useState(null); // optional Act task to open (My tasks → Act ticket)
  const [navSeq, setNavSeq] = useState(0);            // bumped on every inbound URL signal (see below)
  const [openSolutionId, setOpenSolutionId] = useState(null); // optional Decide solution (/initiative/:id/decide/:sid)
  const [openHypId, setOpenHypId] = useState(null); // optional Validate hypothesis (/initiative/:id/validate/:hid)

  // filters
  const [fType, setFType] = useState("all");
  const [fProduct, setFProduct] = useState("all");
  const [fStage, setFStage] = useState("all");
  const [fOwner, setFOwner] = useState("all");
  const [fCategory, setFCategory] = useState(null);
  const [fImpact, setFImpact] = useState(null);
  const [fAccuracy, setFAccuracy] = useState("any");
  // 'all' | 'escalated' | 'decision_ready' — the dashboard KPI cards deep-link straight into this one.
  const [fFocus, setFFocus] = useState("all");
  const [hasValidation, setHasValidation] = useState(false);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false); // viewing the archived bin

  // ── list filter state (was the removed left rail; now driven by the Filter dropdown) ──
  const [sidebarStale, setSidebarStale] = useState(false); // stale filter derived from sidebar click
  const [sidebarNeedsVal, setSidebarNeedsVal] = useState(false); // needs-validation filter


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
      // Every inbound URL signal is a NEW navigation even when the ids are identical to the state
      // we already hold (browser Back from /act/TASK-9 to /act delivers taskId=undefined ≡ null).
      // The counter is what lets the detail view react to "the URL said so" rather than to a value
      // change it may never see.
      setNavSeq((n) => n + 1);
      setOpenSolutionId(deepLink.solutionId || null);
      setOpenHypId(deepLink.hypId || null);
      onDeepLinkConsumed?.();
    } else if (deepLink?.create) {
      setModal('manual');
      onDeepLinkConsumed?.();
    } else if (deepLink?.filter) {
      // Filter-only payload (a dashboard KPI card). Comes AFTER the .id branch so a payload that
      // carries both still opens the detail. The point of the deep link is that the row count MUST
      // equal the number the user just clicked, so every OTHER filter is cleared first — the page
      // stays mounted across section switches, so a leftover Stage/Owner/search from an earlier
      // visit would silently narrow the list below the KPI. showArchived in particular: the
      // dashboard counts non-archived items only.
      setOpenId(null);
      setShowArchived(false);
      setSearch(""); setFType("all"); setFProduct("all"); setFStage("all"); setFOwner("all");
      setFCategory(null); setFImpact(null); setFAccuracy("any");
      setHasValidation(false); setSidebarNeedsVal(false); setSidebarStale(false);
      setFFocus(["escalated", "decision_ready"].includes(deepLink.filter) ? deepLink.filter : "all");
      onDeepLinkConsumed?.();
    }
  }, [deepLink?.id, deepLink?.tab, deepLink?.taskId, deepLink?.solutionId, deepLink?.hypId, deepLink?.create, deepLink?.filter, onDeepLinkConsumed]);

  // Report the open initiative detail up to the shell so it can keep the URL (/initiative/:id) in
  // sync. onOpenChange is passed as a stable setter, so this fires only when openId actually changes.
  useEffect(() => { onOpenChange?.(openId); }, [openId, onOpenChange]);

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

  const ownerAvatarMap = useMemo(() => {
    const m = new Map();
    (members || []).forEach((u) => {
      const id = u.user_id || u.id;
      if (id) m.set(id, { avatar: u.avatar || "", email: u.email || u.name || "" });
    });
    return m;
  }, [members]);

  const owners = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => {
      const o = it.owner || {};
      const id = o.id || o.name;
      if (id && !m.has(id)) {
        const av = ownerAvatarMap.get(id) || {};
        m.set(id, { name: o.name || "Someone", avatar: av.avatar, email: av.email });
      }
    });
    return [...m.entries()].map(([id, v]) => ({ value: id, label: v.name, avatarSeed: v.email || v.name, avatarId: v.avatar }));
  }, [items, ownerAvatarMap]);

  // member options the owner-reassign picker offers, deduped by user id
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
  // (sbStaleCnt / sbNeedsValCnt removed — they only fed the old left-rail badges.)
  const filtered = useMemo(() => {
    let rows = (items || []).filter((it) =>
      showArchived ? it.archived : !it.archived,
    );
    const q = search.trim().toLowerCase();
    if (q)
      rows = rows.filter((it) =>
        `${it.name} ${it.product_name} ${it.owner?.name || ""} ${it.reporter?.name || ""}`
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
    if (fCategory) rows = rows.filter((it) => it.category === fCategory);
    if (fImpact) rows = rows.filter((it) => it.impact === fImpact);
    if (fFocus === "escalated") rows = rows.filter(isEscalated);
    else if (fFocus === "decision_ready") rows = rows.filter(isDecisionReady);
    // A not-yet-assessed initiative (confidence_pct absent) belongs in NONE of the accuracy
    // bands — it isn't "low", it's unmeasured — so every band excludes it explicitly.
    if (fAccuracy === "high")
      rows = rows.filter((it) => effConf(it) != null && effConf(it) >= 70);
    else if (fAccuracy === "mid")
      rows = rows.filter(
        (it) => effConf(it) != null && effConf(it) >= 50 && effConf(it) < 70,
      );
    else if (fAccuracy === "low")
      rows = rows.filter((it) => effConf(it) != null && effConf(it) < 50);
    if (hasValidation)
      rows = rows.filter((it) => it.source?.thread_id || hasRealConfidence(it));
    // sidebar-specific filters
    if (sidebarNeedsVal)
      rows = rows.filter((it) => !(it.source?.thread_id || hasRealConfidence(it)));
    if (sidebarStale) rows = rows.filter(isInitiativeStale);
    return rows;
  }, [
    items,
    search,
    fType,
    fProduct,
    fStage,
    fOwner,
    fCategory,
    fImpact,
    fAccuracy,
    fFocus,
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

  // an open initiative replaces the table with its full detail view
  if (openId) {
    return (
      <InitiativeDetail
        id={openId}
        initialTab={openTab}
        initialTaskId={openTaskId}
        navSeq={navSeq}
        initialSolutionId={openSolutionId}
        initialHypId={openHypId}
        onSubPathChange={onSubChange}
        onBack={() => {
          setOpenId(null);
          setOpenTab(null);
          setOpenTaskId(null);
          setOpenSolutionId(null);
          setOpenHypId(null);
          load();
        }}
        onNavigate={onNavigate}
        members={memberOpts}
        can={can}
        onInitiativeUpdated={(next) => {
          if (next?.id) patchItem(next.id, next);
          // Lifecycle/Measure writes affect ordering and counts as well as the visible row. Re-read the lean list
          // so the table never waits for the user to leave the detail page before reflecting a shipped/rollback.
          load();
        }}
      />
    );
  }

  if (items === null) {
    /* SAME SHELL AS THE LOADED LIST — the skeleton used to render a bare .phead as a direct
       .view__pad child, which triggered the :has(> .phead) one-card treatment (20px margin,
       different surface), then swapped to the .iv-panel structure on data → the whole page
       visibly jumped/flickered on every load. Identical structure = zero reflow on arrival. */
    return (
      <div className="iv-list-root" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div className="view">
          <div className="view__pad view__pad--wide">
            <div className="iv-panel">
              <div className="phead iv-panel__head">
                <div className="phead__title">
                  <h1>Initiatives</h1>
                </div>
              </div>
              <div className="iv-panel__body" style={{ padding: "0 22px 22px" }}>
                <div className="col gap2">
                  {[...Array(6)].map((_, i) => (
                    <div key={i} className="skeleton" style={{ height: 44 }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="iv-list-root" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      {/* The INITIATIVE search lives at the right end of the breadcrumb bar (outside the card),
          portalled into the bar's section slot. It filters THIS list only — it is not a global
          search — so it sits with the list it acts on while leaving the card to the table. */}
      <TopBarSearch value={search} onChange={setSearch} />
      {/* The section's own left rail (All initiatives / Needs validation / Stale / Archived /
          By stage …) was removed — every one of those was a FILTER, and filters now live in the
          panel's Filter dropdown. The master rail on the left of the app is the only navigation. */}

      {/* ── MAIN ── */}
      <div className="view">
        <div className="view__pad view__pad--wide">
          {/* ONE panel owns the whole listing — identity, view switch, filters, table — so it
              reads as a single premium surface instead of three loose blocks on the canvas. */}
          <div className="iv-panel">
          <div className="phead iv-panel__head">
            {/* Title leads; the section label sits UNDER it as a quiet caption. The old stacked
                "N active / N stale / N archived" sub-line is gone — those are all filter states,
                and every one of them is now reachable (and visibly counted) in the Filter
                dropdown, so repeating them here was redundant chrome above the table. */}
            <div className="phead__title">
              <h1>Initiatives</h1>
            </div>
            {/* Top-right action cluster: search, the collapsed Filter control, then the primary
                action — the same anatomy as the reference card. Buttons are the STANDARD outlined
                register (no accent fill, no pill) so the row reads as one set of controls. */}
            <div className="iv-panel__actions">
              <FilterMenu
                productOpts={productOpts}
                owners={owners}
                fProduct={fProduct} setFProduct={setFProduct}
                fStage={fStage} setFStage={setFStage}
                fOwner={fOwner} setFOwner={setFOwner}
                fType={fType} setFType={setFType}
                hasValidation={hasValidation} setHasValidation={setHasValidation}
                needsVal={sidebarNeedsVal} setNeedsVal={setSidebarNeedsVal}
                stale={sidebarStale} setStale={setSidebarStale}
                showArchived={showArchived} setShowArchived={setShowArchived}
                fFocus={fFocus} setFFocus={setFFocus}
              />
              <Button icon="plus" onClick={() => setModal('manual')}>
                New initiative
              </Button>
            </div>
          </div>

          {/* The filter row is gone — every filter now lives in the Filter dropdown above. Only the
              ARCHIVED scope chip remains, because it is a mode the list is IN, not a filter you set.
              The FOCUS chip joins it for the same reason: it usually arrives from a dashboard KPI
              click, so the user needs to SEE the scope they landed in and be able to drop it.
              Inline flex because .iv-panel__scope was authored for the single ARCHIVED chip and
              has no gap of its own; two chips can now share the row. */}
          {(showArchived || fFocus !== "all") && (
            <div className="iv-panel__scope" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {showArchived && (
                <Chip
                  accent
                  mono
                  onClose={() => setShowArchived(false)}
                >
                  ARCHIVED ({counts.archived})
                </Chip>
              )}
              {fFocus !== "all" && (
                <Chip accent mono onClose={() => setFFocus("all")}>
                  {fFocus === "escalated" ? "ESCALATED" : "DECISION-READY"} ({filtered.length})
                </Chip>
              )}
            </div>
          )}

          {error && (
            <div className="banner banner--danger" role="alert">
              {error}
            </div>
          )}

          {/* body */}
          <div className="iv-panel__body">
          <LTableView
            rows={filtered}
            products={productOpts}
            members={memberOpts}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onOpen={setOpenId}
          />

          {filtered.length === 0 && !showArchived && (
            <EmptyState
              icon="flag"
              title={
                items.length === 0
                  ? "No initiatives yet"
                  : "No initiatives match these filters"
              }
            >
              {items.length === 0
                ? 'Click "New initiative" to create your first one.'
                : "Adjust or clear the filters above."}
            </EmptyState>
          )}
          </div>{/* /iv-panel__body */}
          </div>{/* /iv-panel */}
        </div>
      </div>

      {modal === 'manual' && (
        <NewInitiativeModal
          products={productOpts}
          onClose={() => setModal(false)}
          onCreated={(created) => {
            setModal(false);
            load();
            // A document-driven create returns while the AI is still reading the files
            // (build_status 'running'), so OPEN it — the detail's existing build banner and
            // 3.5s poll are what show the analysis arriving. A plain manual create is born
            // 'ready' with nothing to watch, so it stays on the list exactly as before.
            if (created?.id && created.build_status && created.build_status !== "ready") {
              setOpenId(created.id);
            }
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
      {/* Impact reads as a GLYPH + colour (ascending signal bars), not a bare colour dot — the
          shape carries the meaning so the level survives greyscale and colour-blind viewing. */}
      <div className="iv-td iv-c-impact">
        <span className="iv-impact" style={{ color: im.color }}>
          <Ic k="priority" size={13} />
          {im.label}
        </span>
      </div>
      {/* Product is identified by its own mark (tinted product glyph), matching how the rest of
          the app shows a product, instead of an anonymous colour dot. */}
      <div className="iv-td iv-c-product">
        {it.product_name ? (
          <span className="iv-product">
            <span
              className="iv-product-mark"
              style={{ color: colorFor(it.product_id || it.product_name) }}
            >
              <Ic k="grid" size={12} />
            </span>
            <span className="iv-product-name">{it.product_name}</span>
          </span>
        ) : (
          <span className="iv-muted"></span>
        )}
      </div>
      {/* Stage is already a tinted pill — the dot inside it was redundant (the pill's own colour
          says the same thing twice), so it's gone. Matches the reference status pills. */}
      <div className="iv-td iv-c-stage">
        <span
          className="iv-stage"
          style={{ color: sm.color, background: `${sm.color}16` }}
        >
          {sm.label}
        </span>
      </div>
      <div className="iv-td iv-c-sig">{it.signals.toLocaleString()}</div>
      <div className="iv-td iv-c-conf">
        <ConfBar pct={effConf(it)} />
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
                          className="iv-product-mark"
                          style={{ color: colorFor(pid) }}
                        >
                          <Ic k="grid" size={12} />
                        </span>{" "}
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

// Fixed, resolution-independent column grid — one source of truth for BOTH the header and every
// row so the columns line up exactly at any width (the widths govern the whole <table> via <col>).
// SINGLE SOURCE OF TRUTH for the initiative list layout. Keep this array's length in step with
// LIThead and the row's <td> count — a mismatched colgroup breaks column alignment silently.
//
// The eight visible columns share ONE 97% budget (actions takes the remaining 3%). Each column
// is proportioned to what it actually contains: Initiative (the meaningful column) gets the most,
// then Product/Team/Updated for typical two-line content, and the compact glyph-tag cells
// (Type/Impact/Phase/Confidence) get equal slices so they all look aligned side by side.
//
// The old responsive scheme (multiple @media blocks with !important widths and display:none) was
// removed — it forced hides on classes shared with the legacy .iv-tr grid, silently vanishing
// Confidence at some viewports. There is now ONE layout that works at every width.
const LI_COLS = [
  ["initiative", "25%"],
  // The seven data columns are EQUAL (10% each = 70%). Equal widths are what make the row read as
  // a grid rather than a ragged list — every pill sits in an identically sized slot, so their
  // centres line up down the column and across the row.
  // Type is 12%, not 10%: "Opportunity" + its icon needs ~110px, and a 10% slice cannot hold that
  // at the table's 1080px floor. A clipped label is a bug; 2% of extra width is imperceptible when
  // the chip is centred in its column.
  ["type", "12%"],
  ["impact", "10%"],
  ["product", "10%"],
  ["phase", "10%"],
  ["confidence", "10%"],
  ["team", "10%"],
  ["updated", "10%"],
  ["actions", "3%"],
];
function LIColgroup() {
  return (
    <colgroup>
      {LI_COLS.map(([k, w]) => (
        <col key={k} className={`ini-col-${k}`} style={{ width: w }} />
      ))}
    </colgroup>
  );
}
function LIThead() {
  return (
    <thead>
      <tr>
        <th>Initiative</th>
        <th className="iv-c-type">Type</th>
        <th className="iv-c-impact">Impact</th>
        <th className="iv-c-prod">Product</th>
        <th className="iv-c-phase">Phase</th>
        <th className="iv-c-conf">Confidence</th>
        <th className="iv-c-team">Team</th>
        <th className="iv-c-updated">Updated</th>
        <th className="iv-c-actions" aria-label="Actions" />
      </tr>
    </thead>
  );
}
/* ── Filter dropdown ──────────────────────────────────────────────────────────
   Every list filter (product · stage · owner · type · has-validation) collapsed behind ONE
   control in the panel header, so the card shows a title row and a table and nothing else.
   The trigger carries a count of how many filters are actually narrowing the list, because a
   collapsed filter set is otherwise invisible — you could be staring at a filtered list with no
   indication why rows are missing.
   Positioned `fixed` from the trigger's rect (the same approach .iv-menu uses) so the panel's
   `overflow:hidden` can't clip it. */
/* Portals a section-owned control into the breadcrumb bar's right-hand slot (#atmos-topbar-slot).
   The slot only exists while TopBar is mounted, so this renders nothing if the bar is absent
   (e.g. a self-layout section) instead of throwing. */
function TopBarSearch({ value, onChange, placeholder = "Search initiatives…" }) {
  const [slot, setSlot] = useState(null);
  useEffect(() => {
    // The bar mounts in the same commit as the page, so resolve the node after paint.
    setSlot(document.getElementById("atmos-topbar-slot"));
  }, []);
  if (!slot) return null;
  return createPortal(
    <div className="search topbar__search">
      <Ic k="search" size={14} />
      <input
        className="input"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </div>,
    slot,
  );
}

function FilterMenu({
  productOpts, owners,
  fProduct, setFProduct, fStage, setFStage, fOwner, setFOwner,
  fType, setFType, hasValidation, setHasValidation,
  needsVal, setNeedsVal, stale, setStale, showArchived, setShowArchived,
  fFocus, setFFocus,
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const popRef = useRef(null);
  // The app shell applies `zoom`, and a position:fixed element inside a zoomed ancestor is
  // DOUBLE-ZOOMED — getBoundingClientRect() returns real viewport pixels, but the fixed panel is
  // then scaled again, so it lands nowhere near the trigger (the button looked like it did nothing).
  // Portal to the same unzoomed body host the shared Menu uses; then fixed + raw rect coords agree.
  const { host } = useAtmos();

  const active =
    (fProduct !== "all" ? 1 : 0) + (fStage !== "all" ? 1 : 0) +
    (fOwner !== "all" ? 1 : 0) + (fType !== "all" ? 1 : 0) + (hasValidation ? 1 : 0) +
    (needsVal ? 1 : 0) + (stale ? 1 : 0) + (showArchived ? 1 : 0) + (fFocus !== "all" ? 1 : 0);

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    // Anchor to the trigger's right edge. Width matches .iv-filterpop (see initiatives.css) — if
    // you change the popover width, change it here too so the alignment stays clean.
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, r.right - 268) });
  };
  const toggle = () => {
    if (open) { setOpen(false); return; }
    place();
    setOpen(true);
  };

  // Which submenu (Product/Stage/Owner/Type) is currently open. Only one at a time.
  const [sub, setSub] = useState(null);
  const [subPos, setSubPos] = useState({ top: 0, left: 0 });
  const rowRefs = useRef({});

  // Close on outside click / Escape; re-anchor on scroll or resize.
  //
  // ANY click inside `#atmos-overlay-root` counts as INSIDE — every atmos-ui portalled overlay
  // (menus, tooltips, our own submenus) lives there. Without this whitelist, clicking a Select
  // item closed the whole filter popover before the value could commit, which was the bug where
  // "selecting inner filters closes the drop-down".
  useEffect(() => {
    if (!open) return undefined;
    const overlayHost = typeof document !== "undefined"
      ? document.getElementById("atmos-overlay-root") : null;
    const onDown = (e) => {
      if (popRef.current?.contains(e.target)) return;
      if (btnRef.current?.contains(e.target)) return;
      if (overlayHost?.contains(e.target)) return;
      setOpen(false); setSub(null);
    };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (sub) { setSub(null); return; }   // close the submenu first
      setOpen(false);
    };
    const dismiss = () => { setOpen(false); setSub(null); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, sub]);

  // Open a submenu anchored to its row, flush against the POPOVER's outer edge (the row itself
  // sits inset by the panel padding, so anchoring to the row rect left a visible gap).
  const openSub = (key) => {
    const rect = rowRefs.current[key]?.getBoundingClientRect();
    if (!rect) return;
    // Try to the right; if there is no room, flip LEFT — anchored by the submenu's RIGHT edge
    // (CSS `right`), so it sits flush regardless of its actual rendered width (the CSS is
    // min-width, so a `left: edge - WIDTH` guess floated it short of the panel).
    const width = 240;
    const gap = 6;
    const pop = popRef.current?.getBoundingClientRect();
    const rightEdge = pop ? pop.right : rect.right;
    const leftEdge = pop ? pop.left : rect.left;
    const roomRight = window.innerWidth - rightEdge;
    if (roomRight >= width + 16) setSubPos({ top: rect.top, left: Math.max(8, rightEdge + gap) });
    else setSubPos({ top: rect.top, right: window.innerWidth - (leftEdge - gap) });
    setSub(key);
  };

  const clearAll = () => {
    setFProduct("all"); setFStage("all"); setFOwner("all"); setFType("all"); setFFocus("all");
    setHasValidation(false); setNeedsVal(false); setStale(false); setShowArchived(false);
  };

  const popTree = (
    <div ref={popRef} className="iv-filterpop atmos-ui" role="dialog" aria-label="Filter initiatives"
         style={{ position: "fixed", top: pos.top, left: pos.left }}>
      {/* Header: title + Clear all. Bigger and quieter than the old eyebrow so the popover reads
          like a small dialog, not a metadata caption. */}
      <div className="iv-filterpop__hd">
        <span className="iv-filterpop__title">Filter</span>
        {active > 0 && (
          <button type="button" className="iv-filterpop__clear" onClick={clearAll}>Reset</button>
        )}
      </div>

      {/* Each row is a BUTTON showing the current value on the right + a chevron; clicking opens
          a submenu (like Linear/Jira). The submenu commits and closes ONLY itself — the outer
          popover stays open so multiple filters can be tuned in one visit. */}
      <div className="iv-filterpop__grid">
        {(() => {
          const productLabel = fProduct === "all"
            ? "All products"
            : (productOpts.find(([id]) => id === fProduct)?.[1] || "All products");
          const stageLabel = fStage === "all" ? "All stages" : (STAGE_META[fStage]?.label || "All stages");
          const ownerLabel = fOwner === "all" ? "All owners" : (owners.find((o) => o.value === fOwner)?.label || "All owners");
          const typeLabel  = fType  === "all" ? "All types"  : (TYPE_META[fType]?.label || "All types");
          const focusLabel = fFocus === "escalated" ? "Escalated"
            : fFocus === "decision_ready" ? "Decision-ready"
            : "Everything";
          const showLabel = hasValidation ? "Has validation"
            : needsVal ? "Needs validation"
            : stale ? "Stale"
            : showArchived ? "Archived"
            : "Everything";
          const rows = [
            ["product", "Product", productLabel, fProduct !== "all"],
            ["stage",   "Stage",   stageLabel,   fStage !== "all"],
            ["owner",   "Owner",   ownerLabel,   fOwner !== "all"],
            ["type",    "Type",    typeLabel,    fType !== "all"],
            ["focus",   "Focus",   focusLabel,   fFocus !== "all"],
            ["show",    "Show",    showLabel,    showLabel !== "Everything"],
          ];
          return rows.map(([k, label, value, on]) => (
            <button
              key={k}
              type="button"
              ref={(el) => { rowRefs.current[k] = el; }}
              className={`iv-filterpop__rowbtn${sub === k ? " is-open" : ""}${on ? " is-on" : ""}`}
              onClick={(e) => { e.stopPropagation(); openSub(sub === k ? null : k); }}
              aria-haspopup="menu"
              aria-expanded={sub === k}
            >
              <span className="iv-filterpop__k">{label}</span>
              <span className="iv-filterpop__v">{value}</span>
              <span className="iv-filterpop__chev"><Ic k="chev" size={12} /></span>
            </button>
          ));
        })()}
      </div>

      {/* The old "Show" group of four toggle switches is gone — Show is now a plain SELECT
          row above (Everything / Has validation / Needs validation / Stale / Archived),
          matching the Product/Stage/Owner/Type rows. */}
    </div>
  );

  // The submenu — a single overlay that renders the option list for the currently open key.
  // Portalled through the same host as the outer popover.
  const subTree = sub && (
    <div className="iv-filterpop__sub atmos-ui" role="menu"
         style={{ position: "fixed", top: subPos.top,
                  ...(subPos.right != null ? { right: subPos.right } : { left: subPos.left }) }}>
      {(() => {
        const commit = (setter) => (val) => { setter(val); setSub(null); };
        if (sub === "product") {
          const opts = [{ value: "all", label: "All products" },
                        ...productOpts.map(([id, name]) => ({ value: id, label: name }))];
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${fProduct === o.value ? " is-sel" : ""}`}
              onClick={() => commit(setFProduct)(o.value)}>
              <span>{o.label}</span>
              {fProduct === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        if (sub === "stage") {
          const opts = [{ value: "all", label: "All stages" },
                        ...STAGES.map((st) => ({ value: st, label: STAGE_META[st].label }))];
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${fStage === o.value ? " is-sel" : ""}`}
              onClick={() => commit(setFStage)(o.value)}>
              <span>{o.label}</span>
              {fStage === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        if (sub === "owner") {
          const opts = [{ value: "all", label: "All owners" }, ...owners];
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${fOwner === o.value ? " is-sel" : ""}`}
              onClick={() => commit(setFOwner)(o.value)}>
              <span>{o.label}</span>
              {fOwner === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        if (sub === "type") {
          const opts = [{ value: "all", label: "All types" },
                        ...TYPES.map((t) => ({ value: t, label: TYPE_META[t].label }))];
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${fType === o.value ? " is-sel" : ""}`}
              onClick={() => commit(setFType)(o.value)}>
              <span>{o.label}</span>
              {fType === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        if (sub === "focus") {
          // The two dashboard KPI scopes, expressed as a normal filter row so the scope the user
          // arrived in is visible AND clearable (the deep link sets this same state).
          const opts = [
            { value: "all", label: "Everything" },
            { value: "escalated", label: "Escalated" },
            { value: "decision_ready", label: "Decision-ready" },
          ];
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${fFocus === o.value ? " is-sel" : ""}`}
              onClick={() => commit(setFFocus)(o.value)}>
              <span>{o.label}</span>
              {fFocus === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        if (sub === "show") {
          // ONE mutually-exclusive pick over the four old toggle flags — selecting an option
          // sets its flag and clears the rest (the parent still holds four booleans).
          const cur = hasValidation ? "has_validation"
            : needsVal ? "needs_validation"
            : stale ? "stale"
            : showArchived ? "archived" : "all";
          const opts = [
            { value: "all", label: "Everything" },
            { value: "has_validation", label: "Has validation" },
            { value: "needs_validation", label: "Needs validation" },
            { value: "stale", label: "Stale" },
            { value: "archived", label: "Archived" },
          ];
          const pick = (val) => {
            setHasValidation(val === "has_validation");
            setNeedsVal(val === "needs_validation");
            setStale(val === "stale");
            setShowArchived(val === "archived");
            setSub(null);
          };
          return opts.map((o) => (
            <button key={o.value} type="button"
              className={`iv-filterpop__opt${cur === o.value ? " is-sel" : ""}`}
              onClick={() => pick(o.value)}>
              <span>{o.label}</span>
              {cur === o.value && <Ic k="check" size={13} />}
            </button>
          ));
        }
        return null;
      })()}
    </div>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`btn iv-filterbtn${active ? " iv-filterbtn--on" : ""}`}
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Ic k="filter" size={14} />
        Filter
        {active > 0 && <span className="iv-filterbtn__n">{active}</span>}
      </button>
      {open && (host ? createPortal(popTree, host) : popTree)}
      {open && sub && (host ? createPortal(subTree, host) : subTree)}
    </>
  );
}

function LTableView({
  rows,
  products,
  members,
  onUpdate,
  onDelete,
  onOpen,
}) {
  // Archived initiatives are viewed via the sidebar's "Archived" filter — no inline bin here.
  return (
    <div className="iv-ltbl-scroll">
      <table className="tbl ini-tbl">
        <LIColgroup />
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
            />
          ))}
        </tbody>
      </table>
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
  dimmed = false,
}) {
  const openMenu = useMenu();
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const cm = CATEGORY_META[it.category] || CATEGORY_META.quality;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  const stage = normStage(it.stage);
  const sm = STAGE_META[stage];
  // Not-yet-assessed (manual initiatives, no investigation behind them) must stay DISTINCT
  // from a real 0% — `!= null` (not `||`) is the load-bearing check here.
  const pct =
    effConf(it) != null
      ? Math.max(0, Math.min(100, effConf(it)))
      : null;
  const confCls =
    pct == null ? "" : pct >= 70 ? " ini-conf__n--ready" : pct < 50 ? " ini-conf__n--low" : "";

  // Row ⋯ menu is deliberately MINIMAL: the row itself opens the initiative, stage
  // advancement happens inside the detail, and product binding lives in the popup /
  // detail — so only the destructive/archival actions remain here. `search:false`
  // keeps the Menu primitive's auto search box (≥6 items) from ever appearing.
  const openRowMenu = (e) => {
    e.stopPropagation();
    const items = [
      {
        label: it.archived ? "Unarchive" : "Archive",
        icon: "archive",
        onClick: () => onUpdate(it.id, { archived: !it.archived }),
      },
      {
        label: "Delete",
        icon: "trash",
        danger: true,
        onClick: () => onDelete(it.id),
      },
    ];
    openMenu(e.currentTarget, items, { search: false });
  };

  /* INLINE PRODUCT / IMPACT PICKERS (2026-07-26). Both cells were presentational only — the tag
     told you the value and gave you no way to change it, so re-filing an initiative meant opening
     it. `products` was ALREADY being passed into this row and never read; this is its consumer.

     · `e.stopPropagation()` is load-bearing — the whole <tr> has onClick={onOpen}, so without it
       every picker click would navigate away instead of opening the menu (same guard the actions
       cell already uses).
     · The Menu primitive auto-enables its search box at ≥6 items, so a long product list gets one
       for free and the 3 impacts don't.
     · `product_id: ""` (NOT null) is how the backend unbinds — `update_initiative_ep` filters out
       every None before it reaches the store, so null would be a silent no-op.
     · `product_name` rides along purely for the OPTIMISTIC local patch; the server re-derives it. */
  const openProductMenu = (e) => {
    e.stopPropagation();
    const items = products.map(([pid, pname]) => ({
      label: pname,
      dot: colorFor(pid || pname),
      selected: String(it.product_id || "") === String(pid),
      onClick: () => onUpdate(it.id, { product_id: pid, product_name: pname }),
    }));
    if (it.product_id) {
      items.push({ sep: true });
      items.push({
        label: "Remove from product",
        icon: "x",
        onClick: () => onUpdate(it.id, { product_id: "", product_name: "" }),
      });
    }
    if (!items.length) return;
    openMenu(e.currentTarget, items);
  };

  const openImpactMenu = (e) => {
    e.stopPropagation();
    openMenu(
      e.currentTarget,
      IMPACTS.map((k) => ({
        label: IMPACT_META[k].label,
        dot: IMPACT_META[k].color,
        selected: (it.impact || "medium") === k,
        onClick: () => onUpdate(it.id, { impact: k }),
      })),
      { search: false },
    );
  };

  return (
    <tr
      style={dimmed ? { opacity: 0.75 } : undefined}
      onClick={() => onOpen(it.id)}
    >
      {/* Initiative — name + code; compact layouts retain type/category/product as context. */}
      <td data-label="Initiative" className="ini-cell--initiative">
        <div className="ini-name">
          <span className="ini-name__t" title={it.name}>
            {it.name}
          </span>
          <span className="ini-name__m">
            {it.human_id && <span className="ent-code">{it.human_id}</span>}
            {isInitiativeStale(it) && (
              <span className="dot dot--warn" title="Stale" />
            )}
          </span>
          <span className="ini-name__compact" aria-label="Initiative context">
            {tm.label} · {cm.label} · {it.product_name || "Unbound"}
          </span>
        </div>
      </td>

      {/* Type — Problem (alert-triangle) or Opportunity (zap). Icon is TINTED by the tone token
          (rose/cobalt) so the meaning survives greyscale and colour-blind viewing.
          The tonal FILL is INLINE, atomic with the markup — a dev tab holding a stale global-CSS
          chunk kept rendering the old outlined chips; inline can't go stale separately. */}
      <td data-label="Type" className="iv-c-type">
        {(() => {
          const toneVar = tm.tone === 'cobalt' ? 'var(--info)' : 'var(--danger)';
          return (
            <span className={`iv-celltag iv-typetag iv-typetag--${tm.tone}`} title={tm.label}
              style={{
                color: toneVar,
                background: `color-mix(in srgb, ${toneVar} 14%, transparent)`,
                borderColor: `color-mix(in srgb, ${toneVar} 20%, transparent)`,
              }}>
              <Ic k={tm.icon} size={13} />
              <span className="iv-celltag__t">{tm.label}</span>
            </span>
          );
        })()}
      </td>

      {/* Impact — tonal wash + saturated icon; label pulled back to strong ink by the CSS.
          Wash inline for the same stale-chunk immunity. */}
      <td data-label="Impact" className="iv-c-impact" onClick={openImpactMenu}>
        <button type="button" className="iv-celltag iv-impacttag iv-celltag--pick"
          title="Change impact"
          style={{
            color: im.color,
            background: 'color-mix(in srgb, currentColor 13%, transparent)',
            borderColor: 'color-mix(in srgb, currentColor 19%, transparent)',
          }}>
          <Ic k="priority" size={13} />
          <span className="iv-celltag__t">{im.label}</span>
        </button>
      </td>

      {/* Product — the tinted product mark (same idiom the older grid table uses in
          .iv-product-mark), replacing the anonymous colour square. Clicking it re-files the
          initiative (see openProductMenu). */}
      <td data-label="Product" className="iv-c-prod" onClick={openProductMenu}>
        <button type="button" className="iv-celltag iv-celltag--pick"
          title={it.product_name ? `${it.product_name} — click to change` : 'Assign a product'}>
          {it.product_name ? (
            <>
              <span
                className="iv-product-mark"
                style={{ color: colorFor(it.product_id || it.product_name) }}
              >
                <Ic k="grid" size={12} />
              </span>
              <span className="iv-celltag__t">{it.product_name}</span>
            </>
          ) : (
            <span className="iv-celltag__t faint">Unknown product</span>
          )}
        </button>
      </td>

      {/* Phase — stage NAME only. The ladder bars used to sit above the label; per the reference
          they were removed so the column reads as one word rather than a chart + caption. */}
      <td data-label="Phase" className="iv-c-phase">
        <span className="iv-phasetag">
          {['shipped', 'rolled_back'].includes(it.lifecycle_status) ? 'Complete' : sm.label}
        </span>
      </td>

      {/* Confidence — score only (0.00 – 1.00). The horizontal progress bar sat next to the
          number and duplicated it as chart-chrome; the number carries the meaning cleanly. */}
      <td data-label="Confidence" className="iv-c-conf">
        {pct != null ? (
          <span className={`ini-conf__n${confCls}`}>
            {(pct / 100).toFixed(2)}
          </span>
        ) : (
          <span className="faint" title="Not yet assessed — no investigation behind this initiative yet">—</span>
        )}
      </td>

      {/* Team — owner (reassignable) + reporter (fixed; shown only when it differs from the owner).
          Avatar 20 → 28 px so the picture is readable at row height; the presence dot is fixed at
          7 px (the auto-scale would be 9 px on a 28 px avatar — a bit loud for a table row) so it
          reads as a fine indicator rather than a badge. */}
      <td data-label="Team" className="iv-c-team">
        <AvatarStack>
          {it.owner?.name && (
            <Avatar
              name={it.owner.name}
              person={it.owner}
              members={members}
              size={28}
              dotSize={7}
            />
          )}
          {it.reporter?.name && it.reporter?.id !== it.owner?.id && (
            <Avatar
              name={it.reporter.name}
              person={it.reporter}
              members={members}
              size={28}
              dotSize={7}
            />
          )}
        </AvatarStack>
      </td>

      {/* Updated */}
      <td data-label="Updated" className="iv-c-updated mono faint" style={{ fontSize: "var(--t-xs)" }}>
        {relTime(it.updated_at)}
      </td>

      {/* Action menu */}
      <td data-label="Actions" className="td-right ini-cell--actions" onClick={(e) => e.stopPropagation()}>
        <IconButton
          variant="ghost"
          size="sm"
          icon="dots"
          onClick={openRowMenu}
          aria-label="Actions"
        />
      </td>
    </tr>
  );
}

// ── New initiative — choose AI or manual first ───────────────────────────────
// ── New initiative (manual) ───────────────────────────────────────────────────
// Exported: the Products detail page opens this SAME popup in place (no redirect).
// `initialProductId` preselects that product; omitted → first product (unchanged).
// How many files one create can carry. Mirrors the server's INITIATIVE_DOC_MAX_FILES so the user is
// told here rather than having the extras silently dropped server-side.
const NEWINI_MAX_FILES = 12;
const _fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function NewInitiativeModal({ products, onClose, onCreated, initialProductId = null }) {
  const [name, setName] = useState("");
  const [productId, setProductId] = useState(initialProductId || products[0]?.[0] || "");
  const [type, setType] = useState("problem");
  const [impact, setImpact] = useState("medium");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  // ATTACHED DOCUMENTS. When this is non-empty the create goes to /api/initiatives/from-files and the
  // AI reads ONLY these files to fill the initiative. Empty → the original create call, unchanged.
  const [files, setFiles] = useState([]);
  const [drag, setDrag] = useState(false);
  const dragDepth = useRef(0);
  const fileRef = useRef(null);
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

  // De-duplicated by (name,size) so dropping the same file twice — or dropping then picking it — does
  // not send it to the extractor twice and double-count it in the evidence.
  const addFiles = (list) => {
    const picked = Array.from(list || []);
    if (!picked.length) return;
    setErr(null);
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const f of picked) {
        const k = `${f.name}:${f.size}`;
        if (seen.has(k) || next.length >= NEWINI_MAX_FILES) continue;
        seen.add(k);
        next.push(f);
      }
      if (next.length >= NEWINI_MAX_FILES && prev.length + picked.length > NEWINI_MAX_FILES) {
        setErr(`Up to ${NEWINI_MAX_FILES} files — the extras were not added.`);
      }
      return next;
    });
    if (fileRef.current) fileRef.current.value = "";
  };
  const removeFile = (i) => setFiles((prev) => prev.filter((_, ix) => ix !== i));

  // dragDepth counts enter/leave across DESCENDANTS — dragleave fires on every child boundary, so a
  // naive setDrag(false) flickers the overlay off while the pointer is still inside. Same pattern as
  // FilesView. Only a drag carrying FILES arms it, so dragging selected text over the modal is inert.
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const onDragEnter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDrag(true); };
  const onDragOver = (e) => { if (hasFiles(e)) e.preventDefault(); };
  const onDragLeave = (e) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDrag(false);
  };
  const onDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDrag(false);
    addFiles(e.dataTransfer?.files);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (files.length) {
        // DOCUMENT-DRIVEN CREATE. One multipart request carries the name AND every file, so this is a
        // single await — both call sites close the modal the instant onCreated fires, and a per-file
        // upload loop after that point would be running inside an unmounted component.
        // type/impact are applied server-side from the same form fields.
        const { initiative, skipped } = await createInitiativeFromFiles({
          name: name.trim(), files, product_id: productId || null, type, impact,
        });
        if (skipped?.length) {
          // Partial success is reported, never swallowed: the initiative WAS created from the files
          // that could be read, and the user needs to know which ones were not.
          toast(`Created — but ${skipped.length} file(s) could not be read: ` +
                skipped.map((s) => s.name).join(", "), { type: "error" });
        }
        onCreated(initiative);
        return;
      }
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
    <Modal
      open
      onClose={onClose}
      width={560}
      eyebrow=""
      title="Frame the problem"
      footer={
        <>
          <Button pill onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="accent"
            pill
            icon="plus"
            onClick={submit}
            disabled={!name.trim() || busy}
          >
            {busy
              ? (files.length ? "Reading documents…" : "Creating…")
              : (files.length ? `Create & analyse ${files.length} file${files.length > 1 ? "s" : ""}` : "Create initiative")}
          </Button>
        </>
      }
    >
      <form
        className={`iv-newini${drag ? " iv-newini--drag" : ""}`}
        onSubmit={submit}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {/* Product leads the form (under the modal title, above the name input) — a
            compact searchable picker, since a workspace can hold many products. */}
        <div className="iv-newini__field iv-newini__field--product">
          <span className="label">Product</span>
          <AtmosSelect
            value={productId}
            onChange={setProductId}
            aria-label="Product"
            placeholder="No product"
            search
            searchPlaceholder="Search products…"
            options={[
              { value: "", label: "No product" },
              ...products.map(([id, nm]) => ({ value: id, label: nm })),
            ]}
          />
        </div>

        <input
          ref={ref}
          className="iv-newini__title"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Reduce checkout abandonment"
          aria-label="Initiative name"
        />

        {/* Type + Impact side by side, as the app's standard dropdowns. */}
        <div className="iv-newini__row">
          <div className="iv-newini__field">
            <span className="label">Type</span>
            <AtmosSelect
              value={type}
              onChange={setType}
              aria-label="Type"
              options={TYPES.map((t) => ({
                value: t,
                label: TYPE_META[t].label,
                dot: t === "problem" ? "var(--danger)" : "var(--success)",
              }))}
            />
          </div>
          <div className="iv-newini__field">
            <span className="label">Impact</span>
            <AtmosSelect
              value={impact}
              onChange={setImpact}
              aria-label="Impact"
              options={IMPACTS.map((im) => ({
                value: im,
                label: IMPACT_META[im].label,
                dot: IMPACT_META[im].color,
              }))}
            />
          </div>
        </div>

        {/* ── ATTACH DOCUMENTS ────────────────────────────────────────────────────────────
            Optional. With no files this is inert and the create is exactly what it always was.
            With files, the AI reads ONLY these documents and fills the initiative in — the
            copy says that plainly, because the difference between "the AI searched your tools"
            and "the AI read these files" is the thing the user needs to know. */}
        <div className="iv-newini__docs">
          <div className="iv-newini__docshead">
            <span className="label">Attach documents</span>
            <span className="iv-newini__optional">optional</span>
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => addFiles(e.target.files)}
          />
          {files.length === 0 ? (
            <button
              type="button"
              className="iv-newini__drop"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              <AtmosIcon name="upload" size={18} />
              <span className="iv-newini__dropt">Drop files here, or click to browse</span>
              <span className="iv-newini__drops">
                The AI will read only what you attach — a PRD, a research summary, an incident
                write-up, a spreadsheet — and use it to draft the problem, hypotheses, solutions
                and a confidence score you can check against the exact passages it cites.
              </span>
            </button>
          ) : (
            <>
              <ul className="iv-newini__files">
                {files.map((f, i) => (
                  <li key={`${f.name}:${f.size}:${i}`} className="iv-newini__file">
                    <AtmosIcon name="file" size={15} className="iv-newini__fileico" />
                    <span className="iv-newini__filen" title={f.name}>{f.name}</span>
                    <span className="iv-newini__filesz">{_fmtBytes(f.size)}</span>
                    <IconButton
                      icon="x"
                      size="sm"
                      aria-label={`Remove ${f.name}`}
                      disabled={busy}
                      onClick={() => removeFile(i)}
                    />
                  </li>
                ))}
              </ul>
              <div className="iv-newini__docsfoot">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="plus"
                  type="button"
                  disabled={busy || files.length >= NEWINI_MAX_FILES}
                  onClick={() => fileRef.current?.click()}
                >
                  Add more
                </Button>
                <span className="iv-newini__hint">
                  The AI reads these and nothing else. Analysis runs in the background — you can
                  leave the page.
                </span>
              </div>
            </>
          )}
        </div>

        {err && (
          <div className="banner banner--danger" role="alert">
            {err}
          </div>
        )}
        {/* submit-on-Enter without a visible submit button */}
        <button type="submit" style={{ display: "none" }} aria-hidden="true" />
      </form>
    </Modal>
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
  "Files",
  "Activity",
];
// A tab arriving from the URL (/initiative/:id/<sub>) is untrusted: an unknown slug —
// a typo, or the now-removed "discussion" in a stored link — otherwise rendered a BLANK
// body with no nav item lit, and the sub-path writer echoed it straight back so the URL
// never self-corrected. Fall back to Overview instead.
const VALID_TABS = new Set(DETAIL_TABS);
const safeTab = (t) => (t && VALID_TABS.has(t) ? t : "Overview");

function InitiativeDetail({ id, onBack, onNavigate, members, initialTab = null, initialTaskId = null, initialSolutionId = null, initialHypId = null, navSeq = 0, onSubPathChange, can = () => true, onInitiativeUpdated }) {
  const [data, setData] = useState(null); // null = loading
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState(safeTab(initialTab)); // default to the Overview workspace pane (app2)
  // ONE universal search for the whole initiative (breadcrumb-bar slot, like My tasks).
  // It filters whatever stage is open — clusters, hypotheses, solutions, tasks, files —
  // replacing the per-stage search inputs that each stage used to grow.
  const [search, setSearch] = useState("");
  const [openCluster, setOpenCluster] = useState(null); // expanded cluster → its records table
  // Child views (hypothesis, solution and file readers) publish their leaf
  // route here. The fixed shell breadcrumb remains the one navigation system.
  const [nestedNav, setNestedNav] = useState(null);
  // The open leaf-entity id (task / solution / hypothesis) within the CURRENT tab, fed up from the
  // panes, so the shell can keep /initiative/:id/:tab/:entityId in the URL.
  /* The open entity INSIDE the current tab (an Act ticket, a Decide solution, a Validate hypothesis).
     Seeded from the inbound deep link so a hard-loaded /initiative/X/act/TASK-9 — and every browser
     Back/Forward, which re-delivers the same prop — drives the SAME state the URL is written from. */
  const [openEntityId, setOpenEntityId] = useState(initialTaskId || null);
  /* Re-sync the open entity from the URL on every inbound navigation (Back / Forward / deep link).
     Keyed on navSeq, not on the value, so a Back that clears the id closes the drawer even though
     `initialTaskId` was already null. */
  useEffect(() => { setOpenEntityId(initialTaskId || null); }, [navSeq]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Dynamic navigation to a hypothesis from another tab (e.g. Decide → Validate)
  const [dynamicInitHypId, setDynamicInitHypId] = useState(null);
  // Can the CURRENT user edit this initiative's workflow (generate/mark/decide/act/measure buttons)?
  // Owner/reporter of THIS initiative (data.is_owner) OR an elevated editor (initiative.edit_any).
  // Members without it should not SEE those mutating buttons (they 403 on click).
  const canEdit = !!data?.is_owner || can("initiative.edit_any");

  /* LOAD is keyed on the INITIATIVE ONLY. `initialTab` used to be a dependency, so a browser Back
     that merely changed the sub-tab (/act → /validate) blanked `data`, tore down every pane and
     refetched the whole initiative — the user saw skeletons for a navigation that needed no I/O. */
  useEffect(() => {
    let live = true;
    setData(null);
    setErr(null);
    setOpenCluster(null);
    setNestedNav(null);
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
  }, [id]);

  /* The tab follows the URL on its own — including a Back that only moves between tabs. navSeq
     makes an inbound signal re-apply even when `initialTab` is unchanged (the same reason
     openEntityId watches it), and no data is discarded. */
  useEffect(() => { setTab(safeTab(initialTab)); }, [id, initialTab, navSeq]);   // eslint-disable-line react-hooks/exhaustive-deps

  const onTabChange = useCallback((nextTab) => {
    setNestedNav(null);
    setOpenCluster(null);
    setOpenEntityId(null);   // leaving a tab drops its open entity → the URL entity segment clears
    setTab(nextTab);
  }, []);

  const handleGoToValidate = useCallback((hypId) => {
    setDynamicInitHypId(hypId);
    onTabChange("Validate");
  }, [onTabChange]);

  // Clear the dynamic navigation target when the user LEAVES Validate — NOT on a timer.
  //
  // This used to be `setTimeout(..., 150)`, which raced the Validate tab's own data fetch and made
  // the Decide → hypothesis deep-link fail every time: switching tabs MOUNTS HypothesesView fresh
  // with `hypsData` still null, so its open-effect finds no matching hypothesis and opens nothing;
  // 150ms later the id is wiped; when the fetch finally resolves (always much later than 150ms) the
  // effect re-runs with initialHypId === null and returns early. Net result: clicking a hypothesis
  // in Decide's alignment panel always landed on the plain hypothesis LIST.
  //
  // Holding the id until the tab changes is safe: HypothesesView's own `openedHypRef` guard stops a
  // hypothesis the user has since closed from re-opening, and leaving Validate unmounts that view,
  // so re-clicking the SAME hypothesis from Decide sets the prop fresh and opens it again.
  useEffect(() => {
    if (tab !== "Validate" && dynamicInitHypId) setDynamicInitHypId(null);
  }, [tab, dynamicInitHypId]);

  // Report the current sub-path (tab + optional open entity) UP so the shell keeps
  // /initiative/:id/:tab[/:entityId] in the URL. Tabs are lowercased for the URL.
  useEffect(() => {
    if (!onSubPathChange) return;
    onSubPathChange(tab ? tab.toLowerCase() + (openEntityId ? `/${openEntityId}` : '') : null);
  }, [tab, openEntityId, onSubPathChange]);

  const publishInitiative = useCallback((next) => {
    if (!next) return;
    setData(next);
    onInitiativeUpdated?.(next);
  }, [onInitiativeUpdated]);

  // Re-fetch the whole initiative (recomputes signal_clusters, header counts, confidence). Used after an
  // action that adds/changes a captured signal — e.g. a file upload — so the new signal shows in Identify
  // immediately instead of only on the next background poll.
  const reload = useCallback(() => getInitiative(id)
    .then((it) => { if (it) { setData(it); onInitiativeUpdated?.(it); } })
    .catch(() => {}), [id, onInitiativeUpdated]);

  /* D1 — a "Generate initiative" that was posted from chat now returns FAST and derives the
     heavy fields (title/problem-statement/clusters/graph/solutions/report) in the BACKGROUND
     (`data.build_status` ∈ pending|running|ready|failed|cancelled, `data.build_step` = a short
     human label). This effect is what makes "navigate away and come back" work: it re-derives
     everything from the SERVER on load (the `getInitiative(id)` effect above already does that
     unconditionally), and while the freshly-loaded record is still pending/running, it keeps
     polling a few seconds apart and republishing `data` — so re-opening this same initiative
     later, from anywhere, always shows the true current state, never a stale "it's building"
     the page merely remembered. Stops itself the moment the status turns terminal. */
  const updatedCb = useRef(onInitiativeUpdated);
  useEffect(() => { updatedCb.current = onInitiativeUpdated; });

  useEffect(() => {
    const bs = data?.build_status;
    if (!data || !(bs === "pending" || bs === "running")) return undefined;
    let live = true;
    let timer = null;
    const tick = () => {
      getInitiative(id).then((it) => {
        if (!live) return;
        setData(it);
        onInitiativeUpdated?.(it);
        const nbs = it?.build_status;
        if (nbs === "pending" || nbs === "running") timer = setTimeout(tick, 3500);
      }).catch(() => {
        if (live) timer = setTimeout(tick, 5000); // transient hiccup — the server stays the source of truth
      });
    };
    timer = setTimeout(tick, 3500);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [data?.build_status, id, onInitiativeUpdated]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* IDENTIFY FRESHNESS — a signal tagged from live-chat / a page / a meeting transcript is routed on a
     backend daemon thread, so it lands a moment AFTER the tag. Validate/Decide fetch their own fresh data
     each time they open, so they showed the new signal while Identify (which reads `signal_clusters` off
     the parent `data`, fetched once) lagged behind. This gentle poll refreshes `data` in-place (NEVER
     blanks to a skeleton — see the non-null setData) while the raw-signal views are open, so a new
     signal appears in Identify as soon as it's written — the same freshness the other tabs had. Pauses
     when the tab is hidden; only runs once the build is terminal (the build poll owns the building phase). */
  useEffect(() => {
    const bs = data?.build_status;
    const building = bs === "pending" || bs === "running";
    // POLL EVERY TAB, not just two. A signal tagged from Wire / Codex / a meeting transcript is
    // routed on the SERVER and lands on Validate, Decide and Measure as well — gating the refresh to
    // Identify/Overview is why those tabs needed a manual reload to show an update.
    // Act is excluded because ActTab owns its own 8s board poll; double-polling it would just
    // duplicate work.
    if (building || tab === "Act") return undefined;
    let live = true;
    let timer = null;
    const tick = () => {
      if (document.hidden) { timer = setTimeout(tick, 6000); return; }
      getInitiative(id).then((it) => {
        if (!live || !it) return;
        setData(it);                 // in-place refresh (no blank) → no "loading again and again" flash
        updatedCb.current?.(it);
        if (live) timer = setTimeout(tick, 5000);
      }).catch(() => { if (live) timer = setTimeout(tick, 6000); });
    };
    timer = setTimeout(tick, 4000);
    // An ATTACH elsewhere in the app refreshes this page at once instead of waiting for the tick —
    // the same channel the tag pickers listen on.
    // CLEAR THE PENDING TIMER FIRST. Calling tick() straight from the event started a SECOND
    // polling chain while the first was still scheduled, and each further event added another —
    // the chains multiply and the page ends up refetching a 240KB payload many times a second.
    const off = onInitiativesChanged(() => {
      if (!live) return;
      if (timer) { clearTimeout(timer); timer = null; }
      tick();
    });
    return () => { live = false; off(); if (timer) clearTimeout(timer); };
    // `onInitiativeUpdated` is deliberately NOT a dep: it is re-created by the parent on most
    // renders, and including it tore down and restarted the timer constantly (so the poll rarely
    // reached its own 5s tick). Read through a ref instead.
  }, [tab, id, data?.build_status]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const detailTrail = nestedNav?.trail || (openCluster ? [{ label: "Identify" }, { label: "Cluster records" }] : []);
    const detailBack = nestedNav?.back || (openCluster
      ? { label: "Identify", onClick: () => setOpenCluster(null) }
      : { label: "All initiatives", onClick: onBack });
    // The tab itself becomes a real breadcrumb while a detail is open.  That gives
    // the user both paths in the fixed top bar: click the tab to return to its list,
    // or use the explicit "Back to all hypotheses/solutions/files" action.
    // CLICKING THE CRUMB MUST CLOSE THE CHILD VIEW, not just clear the trail: the open
    // solution/hypothesis lives in DecideView/HypothesesView state (detailId/hypDetail),
    // reachable only through the back handler each child publishes. The old handler
    // called setNestedNav(null) alone — the crumb "did nothing" because the child view
    // stayed open and immediately re-published its trail.
    const tabCrumb = {
      label: tab,
      ...(nestedNav ? { onClick: () => { nestedNav.back?.onClick?.(); setNestedNav(null); } } : {}),
    };
    setShellNav({
      section: 'initiatives',
      trail: [{ label: data?.name || 'Initiative' }, ...(openCluster ? [] : [tabCrumb]), ...detailTrail],
      onRoot: onBack,
      back: detailBack,
    });
    return () => clearShellNav('initiatives');
  }, [data?.name, tab, onBack, openCluster, nestedNav]);

  /* PRODUCT / IMPACT from inside the initiative (the header crumb + chip). Same shape as
     `reassignOwner` below: write, then re-fetch the full detail so every derived field and flag
     stays consistent. `product_name` is only for the local echo — the server re-derives it — and
     an empty-string `product_id` is how an initiative is UNBOUND (a null is filtered out before it
     reaches the store, so it would be a silent no-op). */
  const [detailProducts, setDetailProducts] = useState([]);
  useEffect(() => {
    let alive = true;
    listProducts()
      .then((list) => {
        if (!alive) return;
        setDetailProducts(
          (Array.isArray(list) ? list : [])
            .map((p) => [String(p.id), String(p.name || "Untitled")])
            .filter(([pid]) => pid),
        );
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const updateMeta = useCallback(async (_iid, patch) => {
    try {
      await updateInitiative(id, patch);
      publishInitiative(await getInitiative(id));
    } catch (e) {
      toast(e.message || "Could not update the initiative.", { type: "error" });
    }
  }, [id, publishInitiative]);

  // Change the owner from INSIDE the initiative (the header Owner chip). Allowed for the owner / reporter /
  // admin; the server enforces the real gate (403). Re-fetch the full detail so all fields + flags stay fresh.
  const reassignOwner = async (owner) => {
    try {
      await updateInitiative(id, { owner });
      publishInitiative(await getInitiative(id));
      toast(`Owner changed to ${owner?.name || "the selected member"}.`);
    } catch (e) {
      toast(e.message || "Could not change the owner.", { type: "error" });
    }
  };

  return (
    <div className="atmos-ui iv-page iv-detail iv-detail--sidebar">
      <TopBarSearch value={search} onChange={setSearch} placeholder="Search this initiative…" />
      <div className="iv-detail-shell">
        {/* The 236px left rail is GONE (2026-07-22). It listed seven destinations under three
            group headings — Workspace›Overview, Workflow›the five phases, Attachments›Files —
            i.e. a whole column of navigation for ONE record, repeating the initiative's name
            and confidence that the header states directly below it.
            The five phases are a PIPELINE, not a menu, so they are a numbered stepper now
            (PhaseNav — the component that already exists for exactly this and was unused here),
            with the two plain views flanking it. See InitiativeNav below. */}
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
              {/* TOP ROW: the compact phase-nav box (top-left, sized to its buttons) + the
                  Files/Activity cluster (top-right). The identity/problem header no longer lives
                  in this row — it sits BELOW, and ONLY on the Overview tab. */}
              <InitiativeNav tab={tab} onTab={onTabChange}
                stageIdx={STAGES.indexOf(normStage(data.stage))}
                complete={['shipped', 'rolled_back'].includes(data.lifecycle_status)} />
              <BuildStatusBanner it={data} canEdit={canEdit} onUpdated={publishInitiative} />
              {tab === "Overview" && (
                <div className="iv-dhcard">
                  <DetailHeader it={data} products={detailProducts} onUpdate={canEdit ? updateMeta : undefined} />
                </div>
              )}
              <ClusterRecordsView
                iid={id}
                cluster={openCluster}
                isOwner={!!data.is_owner}
                onClose={() => setOpenCluster(null)}
                onDeleted={(fresh) => {
                  publishInitiative(fresh);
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
              {/* TOP ROW: the compact phase-nav box (top-left, sized to its buttons) + the
                  Files/Activity cluster (top-right). The identity/problem header no longer lives
                  in this row — it sits BELOW, and ONLY on the Overview tab. */}
              <InitiativeNav tab={tab} onTab={onTabChange}
                stageIdx={STAGES.indexOf(normStage(data.stage))}
                complete={['shipped', 'rolled_back'].includes(data.lifecycle_status)} />
              <BuildStatusBanner it={data} canEdit={canEdit} onUpdated={publishInitiative} />
              {tab === "Overview" && (
                <div className="iv-dhcard">
                  <DetailHeader it={data} products={detailProducts} onUpdate={canEdit ? updateMeta : undefined} />
                </div>
              )}
              <div className="iv-detail-body">
                {tab === "Overview" && (
                  <OverviewTab data={data} onGoToTab={onTabChange} />
                )}
                {tab === "Identify" && (
                  <IdentifyTab data={data} onOpenCluster={setOpenCluster} canEdit={canEdit} search={search} />
                )}
                {tab === "Validate" && <ValidateTab data={data} canEdit={canEdit} onNavigateDetail={setNestedNav} initialHypId={dynamicInitHypId || initialHypId} onOpenHypChange={setOpenEntityId} onInitiativeUpdated={publishInitiative} search={search} />}
                {tab === "Decide" && (
                  <DecideView
                    iid={id}
                    initiative={data}
                    search={search}
                    onGoToAct={() => onTabChange("Act")}
                    canEdit={canEdit}
                    onNavigateDetail={setNestedNav}
                    initialSolutionId={initialSolutionId}
                    onOpenSolutionChange={setOpenEntityId}
                    onInitiativeUpdated={publishInitiative}
                    onGoToValidate={handleGoToValidate}
                  />
                )}
                {tab === "Act" && (
                  <ActTab
                    data={data}
                    members={members}
                    search={search}
                    /* ONE source of truth for "which ticket is open". It used to be two: the URL was
                       written from `openEntityId` (set by ActTab on a click) while the drawer was
                       driven by `initialTaskId` (set ONLY from a deep link). A ticket opened by
                       CLICKING therefore never appeared in `initialTaskId`, so a browser Back that
                       cleared the id had nothing to clear — the URL went back to /act while the
                       drawer stayed open. Feeding `openEntityId` back down closes that loop. */
                    selectedTaskId={openEntityId}
                    onOpenTaskChange={setOpenEntityId}
                    onInitiativeUpdated={publishInitiative}
                    /* Ship it → the initiative has just advanced to the Measure stage, so land the PM
                       on the Measure pane (same idiom as Decide's onGoToAct above). Without this the
                       stage changed underneath them while Act stayed on screen, which read as "the
                       Ship button did nothing". */
                    onShipped={() => onTabChange("Measure")}
                    canEdit={canEdit}
                  />
                )}
                {tab === "Measure" && (
                  <MeasureView iid={id} data={data} onInitiativeUpdated={publishInitiative} can={can}
                    // MEASURE MUTATIONS ARE ELEVATED — mirror the backend EXACTLY.
                    // Every measure endpoint (lock/unlock/status/interval/reading) is gated by
                    // `require_any("launch.take_reading", "initiative.measure_act")`, neither of
                    // which is in DEFAULT_MEMBER_PERMS. `canEdit` is TRUE for the initiative's own
                    // reporter, so including it here rendered Lock / cadence / Take-a-reading /
                    // Done / Unlock to a plain member and every one of them 403'd — violating the
                    // invariant stated at `canEdit`'s own definition above ("Members without it
                    // should not SEE those mutating buttons"). Owning the ticket is not the same
                    // authority as writing its baseline.
                    canAct={can("launch.take_reading") || can("initiative.measure_act")} />
                )}
                {tab === "Files" && (
                  <FilesView iid={id} onInitiativeUpdated={publishInitiative} onReload={reload} onNavigateDetail={setNestedNav} search={search} />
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
function DhLadder({ stageIdx, complete = false }) {
  return (
    <span className="iv-ladder" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((idx) => (
        <i key={idx} className={complete || idx < stageIdx ? "done" : idx === stageIdx ? "cur" : ""} />
      ))}
    </span>
  );
}

/* ── THE INITIATIVE NAV ────────────────────────────────────────────────────────
   Replaces the left rail. One row, three parts, because the destinations are three
   different KINDS of thing and the rail flattened them into one undifferentiated list:

     Overview          a view of the whole record          — left
     the five phases   a sequential PIPELINE with progress  — dead centre
     Files · Activity  the attachment/audit views           — hard right

   The three parts are laid out on a 1fr/auto/1fr grid (`.iv-nav--split`), so the
   pipeline is centred on the ROW rather than on whatever is left over after the
   Overview button — which is what auto-margins would give. The separators are gone:
   with the three groups anchored to their own thirds, a hairline between them was
   drawing a line where the layout already says "different thing".

   Each phase carries its OWN glyph, not a numbered chip: five identical ticks told
   you a phase was done but never WHICH phase, so the icon did no work. */
const PHASE_ICONS = {
  Identify: 'search',   // find the problem
  Validate: 'target',   // hit the hypothesis (the same glyph an anchored hypothesis uses)
  Decide:   'flag',     // plant the call on one solution
  Act:      'bolt',     // ship it
  Measure:  'chart',    // watch the metric
};

function InitiativeNav({ tab, onTab, stageIdx, complete }) {
  /* TWO VOCABULARIES, and they are not the same list.
       STAGES  — the DATA stage, lowercase: "identify" … (what `initiative.stage` holds)
       PHASE_TABS — the TAB key, capitalized: "Identify" … (what `tab === "Identify"` tests)
     Driving this off STAGES rendered the labels lowercase AND handed onTab("identify"),
     which matches no branch — so every phase section silently rendered nothing. The tab key
     is the label and the value; the lowercase stage is only ever used to compute progress. */
  const phases = PHASE_TABS.map((label, i) => ({
    value: label,
    label,
    num: i + 1,
    icon: PHASE_ICONS[label],
    done: complete || i < stageIdx,
    // GREEN marks exactly one thing: the phase this initiative is actually ON. It is kept
    // separate from `state` so opening another tab doesn't move (or hide) the marker.
    current: !complete && i === stageIdx,
    state: tab === label ? 'active' : (complete || i < stageIdx) ? 'done' : i === stageIdx ? 'current' : '',
  }));
  /* NEW LAYOUT (2026-07-24) — no longer a single full-width row inside the header card:
       ┌ top-left ─────────────┐                        ┌ top-right ┐
       │ Overview · ①②③④⑤ phases │      (blank width)     │ Files·Act │
       └───────────────────────┘                        └───────────┘
     The pipeline lives in a COMPACT self-contained box sized to its own button list
     (`.iv-navbox`, height = the buttons, no vertical stretch); Files/Activity are two
     small quiet buttons pinned to the upper-right (`.iv-navaux`). Both boxes are the
     SAME height and sit on one flex row (`.iv-navbar`, space-between → the middle is
     deliberately empty). The identity/problem header (DetailHeader) is rendered by the
     caller BELOW this row and ONLY on the Overview tab. */
  return (
    <div className="iv-navbar">
      <nav className="iv-nav iv-navbox" aria-label="Initiative">
        <button type="button" className={`iv-nav__view${tab === 'Overview' ? ' is-on' : ''}`}
          aria-current={tab === 'Overview' ? 'page' : undefined} onClick={() => onTab('Overview')}>
          <AtmosIcon name="home" size={14} /><span>Overview</span>
        </button>
        <PhaseNav className="iv-nav__phases" phases={phases} value={tab} onChange={onTab} />
      </nav>
      <span className="iv-navaux">
        <button type="button" className={`iv-nav__view iv-nav__view--aux${tab === 'Files' ? ' is-on' : ''}`} title="Files"
          aria-current={tab === 'Files' ? 'page' : undefined} onClick={() => onTab('Files')}>
          <AtmosIcon name="file" size={14} /><span>Files</span>
        </button>
        <button type="button" className={`iv-nav__view iv-nav__view--aux${tab === 'Activity' ? ' is-on' : ''}`} title="Activity"
          aria-current={tab === 'Activity' ? 'page' : undefined} onClick={() => onTab('Activity')}>
          <AtmosIcon name="activity" size={14} /><span>Activity</span>
        </button>
      </span>
    </div>
  );
}

/* D1 — the background-build state banner. `it.build_status` is the ONLY thing this trusts
   (never "we just posted it, it must be done") — pending/running shows live progress + a Stop
   button that calls the cancel endpoint; failed/cancelled explain themselves; ready/undefined
   (a legacy record with no build_status at all) renders nothing. The polling that keeps
   `it` fresh lives in the caller (InitiativeDetail) so this stays a plain, stateless view
   except for its own "is the Stop click in flight" flag. */
function BuildStatusBanner({ it, canEdit, onUpdated }) {
  const [busy, setBusy] = useState(false);
  const bs = it?.build_status;
  if (!it || !bs || bs === "ready") return null;

  if (bs === "failed") {
    // A build can now come from EITHER an investigation or attached documents, and the retry
    // differs: one is regenerated from the chat thread, the other by re-attaching the files.
    // Telling a document-built initiative to "regenerate from the investigation in Chat" sends the
    // user somewhere that has nothing to do with their initiative. `source.thread_id` is what
    // distinguishes them — a document create has none.
    const fromChat = !!it?.source?.thread_id;
    return (
      <div className="banner banner--danger iv-build-banner" role="alert">
        <AtmosIcon name="alertTriangle" size={16} className="banner__i" />
        <span>
          This initiative's build failed{it.build_error ? `: ${it.build_error}` : "."} Some
          fields (problem statement, clusters, solutions) may be missing —{" "}
          {fromChat
            ? "regenerate it from the investigation in Chat to retry."
            : "create it again and re-attach the documents to retry."}
        </span>
      </div>
    );
  }
  if (bs === "cancelled") {
    return (
      <div className="banner iv-build-banner">
        <AtmosIcon name="info" size={16} className="banner__i" />
        <span>The build was stopped before it finished — some fields may be missing.</span>
      </div>
    );
  }

  // pending | running
  const stop = async () => {
    if (busy || !it.id) return;
    setBusy(true);
    try {
      const fresh = await cancelInitiativeBuild(it.id);
      onUpdated?.(fresh || { ...it, build_status: "cancelled" });
    } catch (e) {
      toast(e.message || "Could not stop the build.", { type: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="banner banner--accent iv-build-banner">
      <AtmosIcon name="refresh" size={16} className="banner__i spin" />
      <span>
        Building this initiative{it.build_step ? ` — ${it.build_step}` : "…"} This runs in the
        background — feel free to navigate away and come back.
      </span>
      {canEdit && (
        <Button size="sm" variant="ghost" className="banner__x" onClick={stop} disabled={busy}>
          {busy ? "Stopping…" : "Stop"}
        </Button>
      )}
    </div>
  );
}

/* The header is now IDENTITY ONLY (eyebrow + name).
   NOTE: the Owner chip used to be the ONE place an initiative's owner could be reassigned
   (menu → identity-confirm modal). Removing the Owner/Reporter chips removed that entry
   point with them, so the reassignment UI + its confirm modal are gone too — the backend
   route is untouched and a control can be re-added anywhere it's wanted. */
function DetailHeader({ it, products = [], onUpdate }) {
  const openMenu = useMenu();
  const tm = TYPE_META[it.type] || TYPE_META.problem;
  const im = IMPACT_META[it.impact] || IMPACT_META.medium;
  const iniCode =
    it.human_id || "INI-" + String(it.id || "").replace(/\D/g, "");
  const canEditMeta = typeof onUpdate === "function";

  /* Same inline pickers as the list row (2026-07-26) — the product crumb and the impact chip open
     a menu instead of being read-only text. Kept in the EYEBROW rather than reviving the old
     `type · product · impact` meta strip: that strip was removed on purpose because those facts
     live elsewhere, and re-adding it would undo that. This adds only the two the user asked to be
     changeable, on the crumb that was already showing product. */
  const openProductMenu = (e) => {
    if (!canEditMeta || !products.length) return;
    const items = products.map(([pid, pname]) => ({
      label: pname,
      dot: colorFor(pid || pname),
      selected: String(it.product_id || "") === String(pid),
      onClick: () => onUpdate(it.id, { product_id: pid, product_name: pname }),
    }));
    if (it.product_id) {
      items.push({ sep: true });
      items.push({
        label: "Remove from product",
        icon: "x",
        onClick: () => onUpdate(it.id, { product_id: "", product_name: "" }),
      });
    }
    openMenu(e.currentTarget, items);
  };
  const openImpactMenu = (e) => {
    if (!canEditMeta) return;
    openMenu(
      e.currentTarget,
      IMPACTS.map((k) => ({
        label: IMPACT_META[k].label,
        dot: IMPACT_META[k].color,
        selected: (it.impact || "medium") === k,
        onClick: () => onUpdate(it.id, { impact: k }),
      })),
      { search: false },
    );
  };

  return (
    <>
    <header className="iv-dh">
      {/* ── IDENTITY, and nothing else. The eyebrow carries PRODUCT → code → type → impact, then
          the name. The meta strip (type · product · impact), the Owner/Reporter chips and the
          four vitals cards (Signals · Confidence · Phase · Mode) were removed — every one of
          those facts is already on the phase tabs, the Overview rail or the list row. ── */}
      <div className="iv-dh-top">
        <div className="iv-dh-title-col">
          <div className="eyebrow iv-dh-eyebrow">
            {it.product_name || canEditMeta ? (
              <>
                <button type="button" className="iv-dh-prod iv-dh-pick" onClick={openProductMenu}
                  disabled={!canEditMeta || !products.length}
                  title={it.product_name ? `${it.product_name} — click to change` : "Assign a product"}>
                  {it.product_name || "Add product"}
                </button>
                <span className="iv-dh-eyebrow-sep" aria-hidden="true" />
              </>
            ) : null}
            <span className="iv-dh-code">{iniCode}</span>
            <span className="iv-dh-eyebrow-sep" aria-hidden="true" />
            {tm.label} initiative
            {canEditMeta ? (
              <>
                <span className="iv-dh-eyebrow-sep" aria-hidden="true" />
                <button type="button" className="iv-dh-pick iv-dh-impact" onClick={openImpactMenu}
                  style={{ color: im.color }} title="Change impact">
                  {im.label} impact
                </button>
              </>
            ) : null}
          </div>
          <div className="iv-dh-name">{it.name}</div>
        </div>
      </div>
    </header>
    </>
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
  // The "Statements" tab shows every NON-solution, NON-duplicate signal — statements AND noise (yapping) —
  // so a signal correctly classified as noise (e.g. a page whose only body is "hi") is reachable and renders
  // its grey "Noise" badge instead of silently vanishing from both tabs.
  const filtered = src.filter((s) =>
    wantSolution ? !!s.is_solution : (!s.is_solution && s.solution_kind !== "dupe"),
  );
  const count = wantSolution
    ? (cluster.solution_count ?? filtered.length)
    : (((cluster.statement_count || 0) + (cluster.noise_count || 0)) || filtered.length);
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

// The universal initiative search, applied to a captured-signal bucket: keep only the
// signals whose label/title/text matches, and let the count badge tell the filtered truth.
function filterSignalClusterBySearch(cluster, q) {
  if (!cluster || !q) return cluster;
  const needle = q.toLowerCase();
  const hit = (s) =>
    (s.label || s.title || s.text || "").toLowerCase().includes(needle);
  const src = cluster.signals || cluster.sample || [];
  const filtered = src.filter(hit);
  return { ...cluster, signals: filtered, sample: filtered, count: filtered.length, ids_total: filtered.length };
}

function IdentifyTab({ data, onOpenCluster, search = "" }) {
  // "Orphan signals" is the server's catch-all bucket for signals the clusterer could not group
  // (HDBSCAN noise / LLM-dropped / unembeddable — server.py `_cluster_dict("Orphan signals", …)`).
  // It is bookkeeping, not evidence, so it is dropped here — and dropped BEFORE the counts derive
  // from it, so the "Clusters" tally always matches what is actually on screen.
  const clusters = (data.clusters || []).filter(
    (c) => (c?.title || "").trim().toLowerCase() !== "orphan signals",
  );
  const total = data.signals_total || data.signals || 0;
  // phase = the data's ORIGIN — Pre (the investigation's own clusters, formed before this initiative
  // existed) vs Post (everything captured/tagged after creation: chat tags, transcripts, pages).
  // kind = within Post, whether a captured signal was AI-classified as an actionable solution/task
  // (flows to Validate) or a statement (stays here as context) — see filterSignalClusterByKind above.
  const [phase, setPhase] = useState("pre");
  const [kind, setKind] = useState("solution");
  const openInData = (c) => {
    // node_ids is the exact, complete member set — do NOT also AND an integration filter (a member with a
    // null/other integration would be silently dropped now that DataPage honors the integrations key).
    openDataFilter({
      tab: "signal",
      nodeIds: kgSignalIds(c.signal_ids || []),
      title: c.title || "Signal cluster",
    });
  };
  const sc = data.signal_clusters || [];
  const relatedBucket = sc.find((c) => c.related) || null;
  const unrelatedBucket = sc.find((c) => !c.related) || null;
  const soTot =
    (relatedBucket?.solution_count || 0) + (unrelatedBucket?.solution_count || 0);
  const stTot =
    (relatedBucket?.statement_count || 0) + (unrelatedBucket?.statement_count || 0) +
    (relatedBucket?.noise_count || 0) + (unrelatedBucket?.noise_count || 0);
  const q = search.trim().toLowerCase();
  const relatedF = filterSignalClusterBySearch(filterSignalClusterByKind(relatedBucket, kind), q);
  const unrelatedF = filterSignalClusterBySearch(filterSignalClusterByKind(unrelatedBucket, kind), q);
  const capTot = soTot + stTot;

  // keep stats counts; display ALL clusters (no filter tab). The universal search narrows
  // the PRE-phase cluster cards by title/keywords.
  const shownClusters = q
    ? clusters.filter((c) =>
        `${c.title || ""} ${(c.keywords || []).join(" ")}`.toLowerCase().includes(q))
    : clusters;
  const solutionClusters = clusters.filter((c) => c.kind !== "statement");
  const statementClusters = clusters.filter((c) => c.kind === "statement");

  // ── SIGNAL SUMMARY tiles → Data deep-links (exact backing signal ids per tile) ──
  const capturedFilter = { nodeIds: allSignalIds(data), title: "Captured signals" };
  const clustersFilter = { nodeIds: clusterNodeIds(clusters), title: "Clustered signals" };
  const validateFilter = { nodeIds: clusterNodeIds(solutionClusters), title: "Signals → Validate" };
  const statementsFilter = { nodeIds: clusterNodeIds(statementClusters), title: "Statement signals" };

  return (
    <div className="iv-idgrid">
      {/* ── main column ── */}
      <div className="iv-idmain">
        {/* The "AI PROBLEM STATEMENT" card (lead + Who/When/Impact + "Synthesized from N
            signals across M sources") was removed — Identify opens straight on the signal
            clusters, which are the evidence the statement was summarising. */}

        {/* ── Signal clusters — ONE panel. The head carries the title, the live count and the
            single Filter control; the Pre/Post + Solutions/Statements segmented pills that used
            to stack as TWO header bands now live inside that one dropdown (the platform
            SectionFilter pattern — same as Inbox/Team/My tasks). ── */}
        <section className="iv-idpanel">
          <div className="iv-idpanel-head">
            <div className="iv-idblock-head-l">
              <h3 className="iv-idblock-title">Signal clusters</h3>
              <span className="iv-idblock-n">
                {phase === "pre" ? clusters.length : capTot}
              </span>
              <span className="iv-idpanel-scope">
                {phase === "pre" ? "pre-initiative" : kind === "solution" ? "post · solutions & tasks" : "post · statements"}
              </span>
            </div>
            {/* Both controls are ONE group. `.iv-idpanel-head` is `justify-content:space-between`,
                so leaving them as two bare siblings would split the free width into TWO gaps and
                strand the Filter button in the middle of the header. */}
            <div className="iv-idpanel-ctl">
            <SectionFilter
              ariaLabel="Filter signal clusters"
              rows={[
                {
                  key: "phase",
                  label: "Phase",
                  value: phase,
                  onChange: setPhase,
                  allValue: "pre",
                  options: [
                    { value: "pre", label: "Pre-initiative creation", count: clusters.length },
                    { value: "post", label: "Post-initiative creation", count: capTot },
                  ],
                },
                ...(phase === "post"
                  ? [{
                      key: "kind",
                      label: "Captured as",
                      value: kind,
                      onChange: setKind,
                      allValue: "solution",
                      options: [
                        { value: "solution", label: "Solutions & tasks", count: soTot },
                        { value: "statement", label: "Statements", count: stTot },
                      ],
                    }]
                  : []),
              ]}
              onReset={() => { setPhase("pre"); setKind("solution"); }}
            />
            {/* SIGNAL SUMMARY — was a permanent right-rail card for four numbers. It is now one
                click behind this ⓘ, beside the Filter it matches (2026-07-23). Each row keeps the
                Data deep-link the card's cells had, so nothing became less reachable. */}
            <InfoPopover
              title="Signal summary"
              ariaLabel="Signal summary"
              items={[
                { key: "captured", label: "Captured", value: total.toLocaleString(),
                  ...(hasDataFilter(capturedFilter) ? { onClick: () => openDataFilter(capturedFilter) } : {}) },
                { key: "clusters", label: "Clusters", value: clusters.length,
                  ...(hasDataFilter(clustersFilter) ? { onClick: () => openDataFilter(clustersFilter) } : {}) },
                { key: "validate", label: "→ Validate", value: solutionClusters.length,
                  ...(hasDataFilter(validateFilter) ? { onClick: () => openDataFilter(validateFilter) } : {}) },
                { key: "statements", label: "Statements", value: statementClusters.length,
                  ...(hasDataFilter(statementsFilter) ? { onClick: () => openDataFilter(statementsFilter) } : {}) },
              ]}
            />
            </div>
          </div>

          {phase === "pre" ? (
            <>
              {clusters.length === 0 ? (
                <EmptyState icon="flag" title="No signal clusters yet">
                  Grouped signals appear here once an investigation with telemetry
                  produces them.
                </EmptyState>
              ) : shownClusters.length === 0 ? (
                <p className="iv-idbox-empty">No clusters match &ldquo;{search.trim()}&rdquo;.</p>
              ) : (
                <div className="iv-idcl-list">
                  {shownClusters.map((c, i) => (
                    <ClusterCard key={i} cluster={c} onOpen={openInData} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {sc.length === 0 ? (
                <EmptyState icon="target" title="Nothing captured yet">
                  Signals tagged from chat, meetings, files and pages after this
                  initiative was created will appear here.
                </EmptyState>
              ) : (
                <>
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

                  <div className="iv-idpanel-sec">
                    <div className="iv-idblock-head-l">
                      <h3 className="iv-idblock-title iv-idblock-title--sub">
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

                  <div className="iv-idpanel-sec">
                    <div className="iv-idblock-head-l">
                      <h3 className="iv-idblock-title iv-idblock-title--sub">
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
        </section>
      </div>

      {/* The right rail is gone with the SIGNAL SUMMARY card it existed to hold — the clusters
          now use the full width (see .iv-idgrid, which is single-column when there is no rail). */}
    </div>
  );
}

// Signal-source → display, ONE source of truth (chat tag · meeting transcript · uploaded file · tagged page).
/* icon names, not emoji — see ./signalIcons.js */
const SIG_GLYPH = { chat: "inbox", transcript: "mic", file: "file", page: "file", web_scrape: "globe", external: "globe" };
const SIG_NOUN = {
  chat: "Live-chat message",
  transcript: "Meeting transcript",
  file: "Uploaded file",
  page: "Tagged page",
  web_scrape: "What people are saying online",
  external: "What people are saying online",
};
const SIG_ROUTE = {
  chat: "Chat",
  transcript: "Meeting",
  file: "File",
  page: "Page",
  web_scrape: "Web",
  external: "Web",
};
const sigGlyph = (s) => SIG_GLYPH[s] || "inbox";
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
              <span className="iv-srcmix-item" key={i} title={`${m.label} ${m.count}`}>
                <span aria-hidden="true" className="row"><Ic k={m.glyph} size={14} /></span>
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
              <span className="iv-idcl-mlbl">Codex</span>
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
            <Button
              size="sm"
              iconRight="arrowR"
              onClick={() => onOpen(cluster)}
            >
              View all
            </Button>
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
        <Ic k={glyph} size={14} />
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
            <UserAvatar
              user={{ id: by.id, name: by.name, email: by.email, avatar: by.avatar }}
              size={16}
              avatarStyle={{ borderRadius: "50%" }}
              showStatus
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
  const srcTot = mix.reduce((a, m) => a + (m.total || m.count || 0), 0) || 1;
  const count = cluster.ids_total || cluster.count || 0;
  const canOpen = !!onOpen && count > 0;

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

  // One-line caption for the distribution bar below, derived from the cluster's own data:
  // how many sources the signals span + this card's TO-VALIDATE status. Keeps the multi-segment
  // bar from being an unexplained coloured strip.
  const srcCount = mix.length;
  const clusterDesc = srcCount
    ? `Signals across ${srcCount} source${srcCount === 1 ? "" : "s"}, grouped by integration — awaiting validation`
    : "Signals awaiting validation";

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

      {/* one-line caption so the distribution bar below isn't an unexplained coloured strip */}
      <div className="iv-idcl-desc">{clusterDesc}</div>

      {/* source bar (which integration the data came from) + compact chips below */}
      {mix.length > 0 && (
        <div className="iv-srcmix iv-idcl-mix">
          <div className="iv-srcmix-bar">
            {mix.map((m, i) => (
              <span
                key={i}
                style={{
                  width: `${((m.total || m.count || 0) / srcTot) * 100}%`,
                  background: fgSignalColor(m.integration),
                }}
                title={`${INT_LABEL(m.integration)} ${m.total || m.count || 0}`}
              />
            ))}
          </div>
          <div className="iv-srcmix-leg">
            {mix.map((m, i) => (
              /* A scraped source is not ONE source. Every crawled row carries
                 integration='web_scrape', so this legend showed a single generic mark for a crawl
                 that spanned dozens of sites. When the row carries its per-site breakdown
                 (initiatives/store.derive_identify), show those sites' REAL favicons instead. */
              Array.isArray(m.domains) && m.domains.length ? (
                <span
                  className="iv-srcmix-item iv-srcmix-item--web"
                  key={i}
                  title={`${m.domains.length} site${m.domains.length === 1 ? '' : 's'} · ${m.domains.map((d) => `${d.domain} ${d.total}`).join(' · ')}`}
                >
                  <span className="iv-srcmix-doms">
                    {m.domains.slice(0, 5).map((d) => (
                      <span className="iv-srcmix-dom" key={d.domain}>
                        <SiteFavicon domain={d.domain} size={13} />
                      </span>
                    ))}
                  </span>
                  {m.domains.length > 5 && <span className="iv-srcmix-more">+{m.domains.length - 5}</span>}
                  <b>{m.total || m.count || 0}</b>
                </span>
              ) : (
                <span className="iv-srcmix-item" key={i} title={`${INT_LABEL(m.integration)} ${m.total || m.count || 0}`}>
                  <Logo slug={m.integration} name={m.integration} size={14} />
                  <b>{m.total || m.count || 0}</b>
                </span>
              )
            ))}
          </div>
        </div>
      )}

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
            <Button
              size="sm"
              iconRight="arrowR"
              onClick={() => onOpen(cluster)}
            >
              View records
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

// ── Metric SET (north-star + supporting + external) → Overview cards. Reads
// data.tracking_metric.metric_set with a backward-compat shim (a lone tracking_metric → one
// north-star card). Prefers the latest LOCKED reading (value + delta_from_baseline) when tracked. ──
function initiativeMetrics(data) {
  const tm = (data && data.tracking_metric) || {};
  const mset = tm.metric_set && typeof tm.metric_set === "object" ? tm.metric_set : null;
  const measure = (data && data.measure) || {};
  const lockedById = {};
  const mArr = Array.isArray(measure.metrics) ? measure.metrics : [];
  mArr.forEach((s) => {
    if (s && s.slot_id) lockedById[s.slot_id] = s;
  });
  // legacy locked doc (pre-metric_set): synthesize the main slot from the mirror so the latest reading
  // + baseline delta show (not the stale candidate value) — mirrors the backend's own legacy synthesis.
  if (measure.locked && !mArr.length && (measure.metric || {}).metric_name) {
    lockedById.main = { slot_id: 'main', role: 'northstar', metric: measure.metric,
      baseline: measure.baseline || {}, snapshots: measure.snapshots || [] };
  }
  let defs;
  // METRIC_SET HAS TWO SHAPES AND THIS ONLY UNDERSTOOD THE OLD ONE.
  //
  // v2 (brain/read/metric.py) emits NAMED KEYS: {version:2, northstar, supporting:[], external}.
  // v3 (brain/read/metric_alloc.py — what the allocator actually ships today) emits an ordered
  // ARRAY: {version:3, slots:[{role:'northstar'|'supporting'|'external_web', ...}]}.
  // On a v3 payload every named key is undefined, so `defs` became [undefined] and filtered to []
  // — AND because `mset` is truthy the `tm.metric_name` fallback below was UNREACHABLE, so even
  // the north-star mirror that Decide renders correctly was dropped. Overview showed one "—".
  // That is why the metric appeared in Decide but nowhere on Overview, external slot included.
  if (mset && Array.isArray(mset.slots) && mset.slots.length) defs = mset.slots;
  else if (mset && (mset.northstar || mset.supporting || mset.external)) {
    defs = [mset.northstar, ...(mset.supporting || []), ...(mset.external ? [mset.external] : [])];
  } else if (tm.metric_name) defs = [{ ...tm, role: "northstar", slot_id: "main" }];
  else defs = [];
  return defs
    .filter((m) => m && m.metric_name)
    .map((m) => {
      // v3 names the external slot `external_web`; every check below (and the EYE label map)
      // knows only `external`, so an un-normalised slot would render as a generic "Metric",
      // lose its accent class and lose the awaiting-data state. Normalise once, here.
      const role = m.role === "external_web" ? "external" : (m.role || "northstar");
      const isPct = m.type === "rate" || m.type === "percentage";
      const lower = m.direction === "lower_better";
      const slot = lockedById[m.slot_id || "main"];
      const snaps = (slot && slot.snapshots) || [];
      const last = snaps[snaps.length - 1];
      let value = m.value_display, delta = m.delta_display, dir = m.delta_direction, ctx = role === "external" ? "this week" : "vs prior";
      if (last && last.value_display) {
        value = last.value_display;
        if (typeof last.delta_from_baseline === "number") {
          const d = last.delta_from_baseline;
          delta = isPct ? `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)}pp` : `${d > 0 ? "+" : ""}${d}`;
          dir = d === 0 ? "neutral" : lower ? (d < 0 ? "good" : "bad") : d > 0 ? "good" : "bad";
          ctx = "vs baseline";
        }
      }
      // trend series for the inline spark: baseline reading (if any) + every snapshot value
      const spark = [];
      const baseV = slot && slot.baseline ? Number(slot.baseline.value) : NaN;
      if (Number.isFinite(baseV)) spark.push(baseV);
      snaps.forEach((s) => { const v = Number(s && s.value); if (Number.isFinite(v)) spark.push(v); });
      const pending = role === "external" && m.value == null && !(last && last.value_display);
      return { role, slot_id: m.slot_id, name: m.metric_name,
        value: pending ? "—" : (value || "—"), delta, dir, ctx, external: role === "external", pending,
        definition: m.definition || "", spark, locked: !!slot, readings: snaps.length,
        lowerBetter: lower };
    });
}


function MetricStrip({ metrics }) {
  const EYE = { northstar: "North star", supporting: "Supporting", external: "External" };
  /* ONE divided panel (the vitals-row grammar), not a row of separate shadowed cards:
     role tag → readable metric NAME → value + a colored delta chip. The name used to be
     crushed into the uppercase eyebrow, which made a four-word metric unreadable. */
  const cell = (m, i) => (
    <div
      key={m.slot_id || i}
      title={m.definition}
      className={`iv-ov-metric${m.role === "northstar" ? " iv-ov-metric--ns" : ""}${m.external ? " iv-ov-metric--ext" : ""}${m.pending ? " iv-ov-metric--empty" : ""}`}
    >
      <span className="iv-ov-metric-role">{EYE[m.role] || "Metric"}</span>
      <span className="iv-ov-metric-name">{m.name}</span>
      <span className="iv-ov-metric-row">
        <span className="iv-ov-metric-v">{m.value}</span>
        {m.pending ? (
          <span className="iv-ov-metric-sub">Awaiting external data</span>
        ) : m.delta ? (
          <span className={`iv-ov-metric-d iv-ov-metric-d--${m.dir || "neutral"}`}>
            {String(m.delta).trim()}
            {m.ctx ? <i>{m.ctx}</i> : null}
          </span>
        ) : (
          <span className="iv-ov-metric-sub">
            {m.locked ? "Baseline locked — awaiting the next reading" : "At investigation time"}
          </span>
        )}
      </span>
    </div>
  );
  if (!metrics || !metrics.length) {
    return (
      <div className="iv-ov-metrics">
        {cell({ role: "northstar", name: "Tracking metric", value: "—", pending: false,
          definition: "", sub: true, slot_id: "empty" }, 0)}
      </div>
    );
  }
  return <div className="iv-ov-metrics">{metrics.map(cell)}</div>;
}

// ── Overview tab — mirrors frontend_map paneOverview layout (KPI row + main col + right rail) ──
function OverviewTab({ data, onGoToTab }) {
  // The metric SET (north-star + supporting + external) renders via <MetricStrip> / initiativeMetrics(data).

  // TC snapshot — Events measured (tcE) is surfaced in the rail's "flow so far" list.
  const tc = data.tc || {};
  const tcE = Number(tc.e || 0);

  // problem statement
  const ps = data.problem_statement || {};
  const hasProblem = ps.who || ps.what || ps.when || ps.impact;
  const problemLead = ps.what || [ps.who, ps.when, ps.impact].filter(Boolean).join(" · ");

  // current solution
  // `data.solutions` is a CACHE of built cards, and every solution-ledger mutation deliberately
  // empties it (store.attach_signal_to_solution and 7 siblings set solutions=[], solutions_v=0) so
  // a stale card set can never outlive the ledger. Decide reads the rebuilding ENDPOINT and is
  // fine; Overview reads this projection, so the moment a post-initiative signal attached to a
  // solution, Overview said "Solutions 0" while Decide showed 5. Fall back to `solutions_src` —
  // the ledger itself, which is never cleared and already carries id/human_id/statement, the only
  // fields read here (the count, and the `id` match for the current pick).
  const solutions = (data.solutions && data.solutions.length)
    ? data.solutions
    : (data.solutions_src || []);
  // the selected-solution flag on the row is `is_current` — `current` was never a field, so this
  // fallback silently found nothing whenever `current_solution_id` wasn't set.
  const currentSol = solutions.find((s) => s.id === data.current_solution_id)
    || solutions.find((s) => s.is_current || s.current);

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

  // ── Clickable → Data deep-links: map each number to its EXACT backing KG signal ids ──
  const allSig = allSignalIds(data);                            // union of cluster signal_ids (fallback: signals_list)
  const eventIds = kgSignalIds(data.event_signal_ids || []);    // the measured-event scope (exact, when captured)
  // "Events measured" → prefer the exact captured event ids; else fall back to the initiative's
  // integrations' TELEMETRY (route S = structured events; record signals like jira issues are route
  // H/T and drop out) so the number still opens the relevant event records in Data (older initiatives
  // never persisted the per-event id list — the investigation's scope cache had aged out).
  const eventIntegrations = (data.source_mix || [])
    .map((m) => m.integration)
    .filter(Boolean);
  const eventsFilter = eventIds.length
    ? { nodeIds: eventIds, title: "Events measured" }
    : eventIntegrations.length
      ? { integrations: eventIntegrations, route: "S", title: "Events measured" }
      : {};
  const signalsFilter = { nodeIds: allSig, title: "All signals" };
  // jump-to-pane (non-Data) affordance for the intra-initiative counts
  const navProps = (tab) => ({
    role: "button", tabIndex: 0, style: { cursor: "pointer" },
    onClick: () => onGoToTab(tab),
    onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onGoToTab(tab); } },
  });

  // (the hand-rolled arc gauge was replaced by the shared segmented ArcMeter, 2026-07-22)

  return (
    <div className="iv-ov">
      {/* ── Metric SET strip: north-star + supporting + external (derived during investigation) ── */}
      <MetricStrip metrics={initiativeMetrics(data)} />

      {/* The separate "What people are saying online" panel was REMOVED here (2026-07-26).
          Scraped web pages are ordinary `signal_clean` rows in the same KG as every other signal,
          so a parallel panel showed the same substrate twice — and that copy was never clustered,
          never counted in the source mix, and never validated. Those signals now join the unified
          set in Identify → Signal clusters (initiatives/store.py `_identify_fields`), where they
          cluster and get validated alongside Slack/GitHub/Sentry/… like anything else. */}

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
              /* A solution's text is `statement` — `title`/`t` DO NOT EXIST on these rows, so the
                 selected solution always rendered as the placeholder "Untitled solution". The real
                 shape is {id, human_id, statement, detail, support, origin, is_current,
                 from_hyp_id, attachments} (see initiatives.solutions), which is what is read below;
                 `detail` is the one-line rationale and `support` the evidence count. */
              <div className="iv-ov-solution">
                <div className="iv-ov-sol-head">
                  <span className="iv-ov-sol-t">
                    {currentSol.statement || currentSol.title || currentSol.t || "Untitled solution"}
                  </span>
                  <Chip mono accent>CURRENT</Chip>
                </div>
                {currentSol.detail && <p className="iv-ov-sol-detail">{currentSol.detail}</p>}
                <div className="iv-ov-sol-meta">
                  {currentSol.human_id && <span className="mono">{currentSol.human_id}</span>}
                  {currentSol.support != null && <span>·</span>}
                  {currentSol.support != null && (
                    <span>{currentSol.support} supporting</span>
                  )}
                  {currentSol.attachment_count ? <span>·</span> : null}
                  {currentSol.attachment_count ? (
                    <span>{currentSol.attachment_count} attached</span>
                  ) : null}
                  {currentSol.origin === "signal" && <span>·</span>}
                  {currentSol.origin === "signal" && <span>from a signal</span>}
                </div>
              </div>
            ) : (
              <p className="iv-ov-faint">No solution selected yet — head to Decide to pick the best path forward.</p>
            )}
          </div>

          {/* The "NEXT BEST ACTIONS" block was removed — its three lines were hardcoded
              copy, not derived from this initiative, so they read as real advice while
              saying the same thing on every record. The Act/Validate CTA pair went with
              it; both stages are one click away on the phase nav. */}
          </div>{/* /iv-ov-blockcard */}
        </div>

        {/* ── Right rail ── */}
        <div className="iv-ov-rail">
          {/* CONFIDENCE · THE FLOW SO FAR · TEAM — one card, thin internal dividers */}
          <div className="iv-ov-rail-card iv-ov-rail-combined">
            {/* CONFIDENCE */}
            <div className="iv-ov-rail-group iv-ov-rail-group--center">
              <span className="iv-eyebrow">CONFIDENCE</span>
              {data.confidence_pct != null ? (
                <ArcMeter value={data.confidence_pct} max={100} display={`${Math.round(data.confidence_pct)}%`} size={170} />
              ) : (
                <ArcMeter empty size={170} />
              )}
              <div className="iv-ov-rail-sub">{anchored} of {hypotheses.length} hypotheses anchored</div>
            </div>

            {/* THE FLOW SO FAR */}
            <div className="iv-ov-rail-group">
              <span className="iv-eyebrow">THE FLOW SO FAR</span>
              <div className="iv-ov-stats">
                <div className={`iv-ov-stat ${hasDataFilter(signalsFilter) ? "iv-datalink" : ""}`} {...dataLinkProps(signalsFilter)}>
                  <span className="iv-ov-stat-l">Signals <Ic k="arrowR" size={10} /></span>
                  <span className="iv-ov-stat-v">{totalSignals.toLocaleString()}</span>
                </div>
                {tcE > 0 && (
                  <div className={`iv-ov-stat ${hasDataFilter(eventsFilter) ? "iv-datalink" : ""}`} {...dataLinkProps(eventsFilter)}>
                    <span className="iv-ov-stat-l">Events measured <Ic k="arrowR" size={10} /></span>
                    <span className="iv-ov-stat-v">{tcE.toLocaleString()}</span>
                  </div>
                )}
                <div className="iv-ov-stat" {...navProps("Validate")}>
                  <span className="iv-ov-stat-l">Hypotheses <Ic k="arrowR" size={10} /></span>
                  <span className="iv-ov-stat-v">{hypotheses.length}</span>
                </div>
                <div className="iv-ov-stat" {...navProps("Validate")}>
                  <span className="iv-ov-stat-l">Correlations <Ic k="arrowR" size={10} /></span>
                  <span className="iv-ov-stat-v">{correlations.length}</span>
                </div>
                <div className="iv-ov-stat" {...navProps("Decide")}>
                  <span className="iv-ov-stat-l">Solutions <Ic k="arrowR" size={10} /></span>
                  <span className="iv-ov-stat-v">{solutions.length}</span>
                </div>
              </div>
            </div>

            {/* The TEAM group (Owner + Reporter) was removed here and from the detail header —
                the people on an initiative are shown on the list row's Team column. */}
          </div>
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
  // TWO DIFFERENT COUNTS, and the row must show the larger, meaningful one:
  //   dupe_count            — the SAME record captured twice from the SAME surface (source-scoped
  //                           by design; cross-source folding once HID a signal, so it stays scoped)
  //   solution_member_count — DISTINCT signals proposing the SAME intervention, across surfaces.
  // The second is what a PM means by "we heard this twice": one from live chat, one from a page.
  // Identify only ever had the first, so two identical proposals from two surfaces both showed ×1.
  const dupes = Math.max(1, Number(r.dupe_count) || 1);
  const group = Math.max(1, Number(r.solution_member_count) || 1);
  const n = Math.max(dupes, group);
  const dup =
    n > 1 ? (
      <span
        className="iv-rc-sol-dupe"
        title={
          group > 1
            ? `${group} signals across sources propose the same thing` +
              (dupes > 1 ? ` · ${dupes} identical copies folded in` : "")
            : `${dupes} identical signals folded in`
        }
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
      toast(e.message || "Could not delete", { type: "error" });
    } finally {
      setBusyDel(null);
    }
  };

  return (
    <div className="iv-records">
      <div className="iv-records-head">
        <button className="iv-back" onClick={onClose} type="button">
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
        <EmptyState icon="flag" title="No signals">
          {isSignal
            ? "No signals remain in this group."
            : "The full records for this cluster aren’t available (it may predate the data-capture build — regenerate the initiative)."}
        </EmptyState>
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
                        <Ic k={sigGlyph(r.source)} size={14} />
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
                          : ""}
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
                        {/* The record's OWN metadata — status / priority / assignee / … —
                            resolved per integration by the backend. This is what a PM reads
                            a signal for; it used to be invisible unless you opened the row. */}
                        <RecordMeta meta={r.meta} />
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
                      {/* the reference a PERSON quotes (AT-338 / ENG-220 / #126), not the
                          opaque API id that external_id holds (jira 10374, sentry 200004) */}
                      <span className="iv-recmono" title={r.external_id || ""}>
                        {r.ref || r.external_id || ""}
                      </span>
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
              <Button
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </Button>
              <Button
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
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

/* ── A record's own metadata, inline on the row ────────────────────────────────────────
   `meta` is {logical_field: value} resolved server-side from the per-integration catalog
   (jira → status/priority/assignee/type, sentry → status/severity, stripe → status/money…),
   so ONE component covers all 18 integrations with no per-tool branching here.
   `title` is skipped — it is already the row's label — and the list is capped so a record
   with a dozen fields can't push the row into a wall of text (the drawer has the rest). */
const META_SHOW = ["status", "priority", "severity", "assignee", "type", "author", "owner",
                   "user", "team", "version", "money", "category", "channel", "labels", "tags"];
// status words worth a colour: the outcome is the thing you scan a list for.
const META_TONE = {
  done: "ok", closed: "ok", resolved: "ok", succeeded: "ok", complete: "ok", completed: "ok",
  merged: "ok", active: "ok", current: "ok",
  failed: "bad", error: "bad", blocked: "bad", unresolved: "bad", canceled: "bad", cancelled: "bad",
  open: "warn", "in progress": "warn", pending: "warn", submitted: "warn", high: "warn",
  urgent: "bad", critical: "bad",
};
function RecordMeta({ meta }) {
  const entries = useMemo(() => {
    if (!meta || typeof meta !== "object") return [];
    const out = [];
    for (const k of META_SHOW) {
      const v = meta[k];
      if (v != null && String(v).trim() && k !== "title") out.push([k, String(v)]);
    }
    return out.slice(0, 4);
  }, [meta]);
  if (!entries.length) return null;
  return (
    <div className="iv-rc-meta">
      {entries.map(([k, v]) => {
        const tone = META_TONE[v.toLowerCase()] || "";
        return (
          <span key={k} className={`iv-rc-mchip${tone ? ` iv-rc-mchip--${tone}` : ""}`} title={`${k}: ${v}`}>
            <span className="iv-rc-mk">{k}</span>
            <span className="iv-rc-mv">{v.length > 26 ? `${v.slice(0, 26)}…` : v}</span>
          </span>
        );
      })}
    </div>
  );
}

function RecordDrawer({ row, onClose }) {
  return (
    <Drawer
      open
      onClose={onClose}
      eyebrow={`${INT_LABEL(row.integration)} · ${row.stream}`}
      title={row.label}
    >
      <div className="iv-drawer-content">
        <div className="iv-drawer-id">
          <Logo slug={row.integration} name={row.integration} size={22} />
        </div>
        {row.source_url && (
          <a
            href={row.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn--primary iv-drawer-open"
          >
            <Ic k="external" size={14} /> Open in {INT_LABEL(row.integration)}
          </a>
        )}
        {/* Fields arrive with the RESOLVED per-integration metadata first (flagged `logical`),
            then the raw payload leaves. They used to be the raw TOP-LEVEL structured_fields
            items, which for a jira issue is only {expand, self, id, key, fields} — i.e. a REST
            URL, an API header and one truncated JSON blob, and no status/priority anywhere. */}
        {(row.fields || []).some((f) => f.logical) && (
          <div className="iv-drawer-sec">
            <div className="iv-drawer-sec-lbl">Details</div>
            <div className="iv-kv">
              {row.fields.filter((f) => f.logical).map((f, i) => (
                <div className="iv-kv-row" key={`l${i}`}>
                  <span className="iv-kv-k">{f.k}</span>
                  <span className="iv-kv-v iv-kv-v--strong">{f.v}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {(row.fields || []).some((f) => !f.logical) && (
          <div className="iv-drawer-sec">
            <div className="iv-drawer-sec-lbl">All fields</div>
            <div className="iv-kv">
              {row.fields.filter((f) => !f.logical).map((f, i) => (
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
    </Drawer>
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
  const col =
    p >= threshold
      ? "var(--accent)"
      : p >= 45
        ? "var(--warning, var(--accent))"
        : "var(--ink-3)";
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
            <Ic k="ai" size={12} /> Root cause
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
            <Ic k={sigGlyph(node.source)} size={14} />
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

function ValidateTab({ data, canEdit = true, onNavigateDetail, initialHypId = null, onOpenHypChange, onInitiativeUpdated, search = "" }) {
  // The Validate tab is now a pure Hypotheses view — correlations are embedded
  // within each hypothesis detail. The old 3-subtab layout (Graph / Correlations /
  // Hypotheses) is replaced by a flat list → detail navigation.
  return <HypothesesView iid={data.id} data={data} canEdit={canEdit} onNavigateDetail={onNavigateDetail} initialHypId={initialHypId} onOpenHypChange={onOpenHypChange} onInitiativeUpdated={onInitiativeUpdated} search={search} />;
}
