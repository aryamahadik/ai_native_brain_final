"use client";
// Validate → Hypotheses — re-skinned onto atmos-ui (Path A: data/state/handlers
// UNCHANGED, only presentation swapped). Adopts app3's Validate design language:
// `.hyplist`/`.hyprow` merged hypothesis list, `.ini-conf` confidence, `.detail-grid`
// + `.detail-hero` detail, `.chain` mechanism, `.block-card`/`.block--box` sections,
// the `.ev-block`/`.ev-sec`/`.ev-seg` evidence box, `.corr-item` live correlations,
// `.hcard`/`.sol-why` solution clusters, and a Gauge + confidence-factors right rail.
// Tools → BrandLogo · files → FileThumb (their real content) · one accent (orange) = ready confidence /
// current-phase / the anchored CTA. Scoped under `.atmos-ui`.
// 2026-07-23: the rail's 2×2 EVIDENCE `.statgrid` became an ⓘ dropdown (InfoPopover), the list
// row's duplicate score column became one % beside the bar, and clicking an evidence row opens
// the app's right-hand <Drawer> instead of replacing the list in place.

// React is imported by NAME (not just its hooks) because the metadata grid below renders keyed
// <React.Fragment> pairs — the automatic JSX runtime does not put `React` in scope, so using it
// without this import compiles clean and then throws ReferenceError at render time.
import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  getHypotheses,
  getEvidence,
  getInitiativeFile,
  anchorHypothesis,
  removeHypothesis,
  markEvidence,
  getInitiative,
} from "@/lib/initiativesApi";
import { toast, confirmDialog } from "@/lib/notify";
import TagPill, { TagPills, tagHue } from "./TagPill";
import NodeDetailBody from "@/components/data/NodeDetailBody";
import { getGraphNode } from "@/lib/graphApi";
import { cleanLabel } from "@/lib/kgNode";
import {
  Button,
  Chip,
  BrandLogo,
  Icon,
  EmptyState,
  Skeleton,
  Drawer,
} from "@/components/atmos-ui";
import UserAvatar from "@/components/UserAvatar";
import SectionFilter from "@/components/common/SectionFilter";
import FileThumb from "@/components/common/FileThumb";
import { toFileItem } from "@/components/common/fileRecord";
import InfoPopover from "@/components/common/InfoPopover";
import ArcMeter from "./ArcMeter";
import { Favicon as SiteFavicon } from "./ExternalSignals";
import { dataLinkProps, hasDataFilter, allSignalIds, kgSignalIds, openDataFilter } from "./dataLink";

const xs = { fontSize: "var(--t-xs)" };
const BAND = { high: "var(--success)", medium: "var(--warn)", low: "var(--text-3)" };

// A confidence factor → its exact backing Data filter. The backend now stamps node_ids on the
// signal-backed factors; older initiatives fall back to the initiative's full scoped signal set.
const _FACTOR_FALLBACK = new Set(["evidence_volume", "internal_corroboration", "graph_connectivity"]);
function factorFilter(f, data) {
  if (!f) return {};
  let nodeIds = kgSignalIds(f.node_ids || []);
  if (!nodeIds.length && _FACTOR_FALLBACK.has(f.key)) nodeIds = allSignalIds(data);
  const filter = { title: f.label };
  if (nodeIds.length) filter.nodeIds = nodeIds;
  else if (f.key === "source_diversity") {
    const integs = (f.integrations || []).map((x) => (x && (x.slug || x)) || "").filter(Boolean);
    if (integs.length) filter.integrations = integs;
  }
  return filter;   // grounding_strength / outcome_signal resolve to no browsable set → stays inert
}
/* (STATUS_BADGE was deleted with the hero's status line — the band/status is carried by the
   confidence gauge and the row tags, so nothing referenced the map any more.) */
const FACTOR_INFO = {
  "Evidence volume": "Number of signals backing this hypothesis",
  "Source diversity": "Signals from more integrations = higher score",
  "Grounding strength": "NLI entailment score on every extracted fact",
  "Outcome signal": "Failure/success outcomes in the evidence",
  "Internal corroboration": "How many independent signals agree",
  "Graph connectivity": "How tightly the evidence connects in the KG",
};

// ── time helper ───────────────────────────────────────────────────────────────
function relT(ts) {
  if (!ts) return "";
  const d = new Date((ts || "").replace(" ", "T"));
  if (isNaN(d)) return "";
  const s = Math.max(1, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Semantic tone for a hypothesis STATUS tag — a state means something fixed, so it gets a fixed
// colour rather than the hashed one free-text tags use. Anything unlisted falls back to the hash.
// The FIRST FOUR are the statuses the server actually emits (`_hyp_cards`: Leading · Plausible ·
// Provisional · Ruled out) and none of them used to be here — so every real status fell through to the
// hash and "RULED OUT" rendered in whatever hue djb2('ruled out') produced. The rest are legacy keys,
// kept so a card stored under an older vocabulary still colours. Keys are lowercased at the call site.
// Decide's HYP_STATUS_TONE is the same map — the alignment panel renders this exact row.
const STATUS_TONE = {
  "ruled out": "danger",
  leading: "accent",
  plausible: "muted",
  provisional: "warn",
  validated: "success",
  supported: "success",
  confirmed: "success",
  rejected: "danger",
  refuted: "danger",
  invalidated: "danger",
  disproven: "danger",
  testing: "warn",
  pending: "warn",
  proposed: "muted",
  draft: "muted",
};

const ATT_TAG = {
  meeting: "MEETING",
  transcript: "TRANSCRIPT",
  message: "MESSAGE",
  statement: "STATEMENT",
  file: "FILE",
  page: "STATEMENT",
};
/* icon names, not emoji — see ./signalIcons.js */
const ATT_GLYPH = {
  meeting: "mic",
  transcript: "mic",
  message: "inbox",
  statement: "chart",
  file: "file",
  page: "file",
};

/* WHERE a post-initiative signal was captured (initiatives/files.py `_signal_source`). Declared here
   with the rest of the row vocabulary rather than beside the evidence lists further down, because the
   evidence ROW needs it too and one map is the point. */
const POST_SRC_LABEL = { chat: "Chat", transcript: "Meeting", page: "Page", file: "File" };

/* The intake classification, as a PM should read it. `solution_kind` is the classifier's own word
   (files.py `signal_clusters`) and 'yapping' is its internal name for content-free chatter — that word
   never belongs on screen. An empty kind means "not classified yet", not "nothing", so it renders no
   badge rather than a wrong one. */
const KIND_LABEL = { statement: "STATEMENT", solution: "SOLUTION", yapping: "NOISE", dupe: "DUPLICATE" };

function sigToAttached(sig) {
  const type =
    sig.source === "transcript"
      ? "transcript"
      : sig.source === "file"
        ? "file"
        : sig.source === "page"
          ? "statement"
          : "message";
  return {
    id: sig.id,
    type,
    label: sig.solution_kind === "solution" && sig.solution_statement
      ? sig.solution_statement
      : sig.label,
    by: sig.by?.name || "Vernais",
    when: relT(sig.time),
    summary: sig.summary || sig.why || "",
    target_hid: sig.target_hid,
    fits_hypothesis: sig.fits_hypothesis,
    source: sig.source,
    _sig: sig,
  };
}

/* An attached FILE shows its real content, not an extension badge. An initiative file keeps no
   raw bytes (initiatives/files.py) so there is nothing to rasterize — its content IS the
   extracted text the signal already carries, typeset on FileThumb's paper sheet. */
function attFileItem(att) {
  return toFileItem(
    { name: att.label },
    { id: "", has_content: false, preview: att.summary || att._sig?.excerpt || att._sig?.why || "" },
  );
}

function attLead(att) {
  if (att.type === "file") return <FileThumb it={attFileItem(att)} size={22} />;
  const slug =
    /datadog/i.test(att.label)
      ? "datadog"
      : /stripe/i.test(att.label)
        ? "stripe"
        : /sentry/i.test(att.label)
          ? "sentry"
          : /mixpanel/i.test(att.label)
            ? "mixpanel"
            : null;
  if (slug && att.by === "Vernais") return <BrandLogo slug={slug} name={att.label} size={22} />;
  return (
    <span aria-hidden="true" className="att-row__lead">
      <Icon name={ATT_GLYPH[att.type] || "inbox"} size={14} />
    </span>
  );
}

// `inDrawer` — rendered inside the right-hand <Drawer> (the Data-section pattern), which already
// supplies the title bar and its own close control, so the component's own header row + Close
// button would be a duplicate. Everything below the header is identical either way.
function AttDetail({ att, pair, iid, onClose, inDrawer = false }) {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!att?.id || !iid) return;
    let live = true;
    setLoading(true);
    getInitiativeFile(iid, att.id)
      .then((f) => {
        if (live) setFile(f);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [att?.id, iid]);

  const excerpt =
    file?.excerpt ||
    att.summary ||
    att._sig?.why ||
    att._sig?.summary ||
    "";
  const integration = att._sig?.integration || pair?.integration || "";
  const stream = att._sig?.stream || pair?.stream || "";
  const person = att._sig?.by || null;
  const sourceUrl = att._sig?.source_url || att._sig?.url || "";
  const tags = att._sig?.tags || att._sig?.labels || [];
  const relatedRecords = att._sig?.related_records || pair?.records || 0;
  // Resolve the underlying KG record ONCE here: the derived rows below need to know whether the
  // authoritative record is available so they can stand down instead of duplicating it.
  const kgId = att._sig?.node_id || att.node_id || att._sig?.id || att.id;
  const kg = useKgNode(kgId);

  return (
    <div className={`att-detail${inDrawer ? " att-detail--drawer" : ""}`}>
      {!inDrawer && (
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className="row gap2" style={{ alignItems: "center" }}>
            <span className="chip chip--mono">{ATT_TAG[att.type] || "EVIDENCE"}</span>
            {integration && <BrandLogo slug={integration} name={integration} size={16} />}
          </span>
          <Button variant="ghost" size="sm" icon="x" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
      {att.type === "message" && (
        <div className="att-bubble">
          <div className="att-bubble__head">
            <span className="row gap1" style={{ alignItems: "center" }}>
              {person?.name ? (
                <UserAvatar user={{ name: person.name, email: person.email, avatar: person.avatar, id: person.id }} size={20} />
              ) : null}
              <span className="strong">{att.by}</span>
            </span>
            <span className="att-bubble__time">{att.when}</span>
          </div>
          <div className="att-bubble__txt">{excerpt || att.label}</div>
        </div>
      )}
      {att.type === "transcript" && (
        <div className="att-script">
          <div className="att-turn">
            <span className="att-turn__sp">{att.by}</span>
            <span className="att-turn__tx">{excerpt || att.label}</span>
          </div>
        </div>
      )}
      {(att.type === "statement" || att.type === "file" || att.type === "page") && (
        <div className="att-state">
          <div className="att-state__row">
            <span className="att-state__k">Statement</span>
            <span className="strong">{att.label}</span>
          </div>
          <div className="att-state__row">
            <span className="att-state__k">Source</span>
            <span className="row gap1" style={{ alignItems: "center" }}>
              {integration && <BrandLogo slug={integration} name={integration} size={14} />}
              {pair?.src || att.source || "Initiative evidence"}
              {stream ? ` / ${stream}` : ""}
            </span>
          </div>
          <div className="att-state__row">
            <span className="att-state__k">Observed</span>
            <span className="num">
              {att.when}
              {relatedRecords > 0 ? ` · across ${relatedRecords} records` : ""}
            </span>
          </div>
          {person?.name && (
            <div className="att-state__row">
              <span className="att-state__k">By</span>
              <span className="row gap1" style={{ alignItems: "center" }}>
                <UserAvatar user={{ name: person.name, email: person.email, avatar: person.avatar, id: person.id }} size={18} />
                {person.name}
              </span>
            </div>
          )}
          {sourceUrl && (
            <div className="att-state__row">
              <span className="att-state__k">Link</span>
              <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="faint" style={{ ...xs, textDecoration: "underline" }}
                onClick={(e) => e.stopPropagation()}>
                {sourceUrl.length > 50 ? sourceUrl.slice(0, 50) + "…" : sourceUrl}
              </a>
            </div>
          )}
          {tags.length > 0 && (
            <div className="att-state__row">
              <span className="att-state__k">Tags</span>
              <TagPills tags={tags} limit={6} />
            </div>
          )}
        </div>
      )}
      {/* FULL METADATA — renders for EVERY evidence type, not just statement/file/page. Opening a
          message or a transcript used to show the quote and nothing else: no source, no author, no
          correlation receipt. This is the complete, grounded record for whatever was clicked. */}
      <EvidenceMeta att={att} file={file} pair={pair} person={person}
        integration={integration} stream={stream} sourceUrl={sourceUrl} tags={tags}
        relatedRecords={relatedRecords} hasRecord={kg.state === "ready"} />
      {/* the FULL underlying KG record, when this evidence IS a graph signal. A captured
          chat/transcript/page signal has an `if_…` id and no KG node — KgNodeMeta renders
          nothing for those, and EvidenceMeta above keeps its own rows in that case. */}
      <KgNodeMeta id={kgId} detail={kg.detail} state={kg.state} />
      {loading && (
        <p className="faint" style={{ ...xs, marginTop: 10 }}>
          Loading full content…
        </p>
      )}
      {!loading && file?.blocks?.length > 0 && (
        <div className="col gap2" style={{ marginTop: 12 }}>
          {file.blocks.slice(0, 6).map((b, i) =>
            b?.text ? (
              <p key={i} style={{ fontSize: "var(--t-sm)" }}>
                {b.text}
              </p>
            ) : null,
          )}
        </div>
      )}
      {excerpt && att.type !== "message" && att.type !== "transcript" && (
        <div className="col gap1" style={{ marginTop: 12 }}>
          <span className="metric__label" style={xs}>Full excerpt</span>
          <p style={{ fontSize: "var(--t-sm)", lineHeight: 1.5 }}>{excerpt}</p>
        </div>
      )}
    </div>
  );
}

function AttRow({ att, onOpen }) {
  const sig = att._sig || {};
  const person = att._sig?.by || null;
  const sourceUrl = att._sig?.source_url || att._sig?.url || "";
  const isFile = att.type === "file";
  const isPage = att.type === "page";
  const isStatement = att.type === "statement" || att.type === "message" || att.type === "transcript";
  // WHAT this is: the classifier's verdict once it has run, else the type derived from the source.
  // Never both — for a chat note they are the same fact in two words ("MESSAGE" / "STATEMENT"), and
  // `.att-row` is a flex row that cannot wrap, so a redundant chip is paid for out of the title.
  const whatTag = KIND_LABEL[sig.solution_kind] || ATT_TAG[att.type] || "EVIDENCE";
  // WHERE it came from. The type word collapses two different origins into one (a live-chat tag reads
  // MESSAGE, a tagged Page reads STATEMENT), so without this the row cannot tell you whether a
  // statement came out of chat, a meeting or a page. Dropped when it would repeat `whatTag` (a FILE).
  const srcTag = (POST_SRC_LABEL[att.source] || "").toUpperCase();
  // RELATEDNESS: the stored, deterministic verdict (`correlation.correlated`, flattened onto the signal
  // by files.py `signal_clusters`). Absent = never scored, which renders no badge rather than a guess.
  const related = typeof sig.correlated === "boolean" ? sig.correlated : null;
  return (
    <div className="att-row" role="button" tabIndex={0} onClick={() => onOpen(att)}>
      <span className="att-row__lead">{attLead(att)}</span>
      <span className="att-row__t">{att.label}</span>
      <span className="att-row__tag" style={{ "--tp-h": tagHue(whatTag) }}>{whatTag}</span>
      {srcTag && srcTag !== whatTag && <span className="att-row__tag">{srcTag}</span>}
      {related === true && (
        <span className="att-row__tag" title="Scored as related to this initiative">RELATED</span>
      )}
      {related === false && (
        // The one relatedness verdict that changes how the row should be read, so it is the one that
        // gets a colour. `--warn` inline (not a `--tp-h` hue) because this is a fixed meaning, not a
        // hashed free-text tag.
        <span
          className="att-row__tag"
          style={{ color: "var(--warn)", borderColor: "color-mix(in oklab, var(--warn) 45%, transparent)" }}
          title={sig.marked
            ? "Scored as unrelated — kept because it was marked as evidence by a PM"
            : "Scored as unrelated to this initiative"}
        >
          UNRELATED
        </span>
      )}
      <span className="att-row__by">
        <span className="row gap1" style={{ alignItems: "center", display: "inline-flex" }}>
          {person?.name ? (
            <UserAvatar user={{ name: person.name, email: person.email, avatar: person.avatar, id: person.id }} size={16} />
          ) : isStatement ? (
            <UserAvatar user={{ name: att.by }} size={16} />
          ) : null}
          {isFile ? (
            <>
              <FileThumb it={attFileItem(att)} size={14} />
              <span>{att.by}</span>
            </>
          ) : isPage ? (
            <><span className="chip chip--mono" style={{ ...xs, lineHeight: "14px" }}>PAGE</span><span>{att.by}</span></>
          ) : (
            <span>{att.by}</span>
          )}
          <span className="faint">· {att.when}</span>
        </span>
      </span>
      <span className="att-row__go" aria-hidden="true">
        <Icon name="chevRight" size={13} />
      </span>
    </div>
  );
}

// ── ConfGauge — the premium segmented ArcMeter (violet→gold ramp, threshold tick). value is R/10. ──
function ConfGauge({ value, color, base, boost, threshold }) {
  const capParts = [];
  if (base != null && boost != null) capParts.push(`base ${base} + boost ${boost}`);
  else if (base != null) capParts.push(`base ${base}`);
  if (threshold != null) capParts.push(`threshold ${threshold}`);
  return (
    <div style={{ textAlign: "center" }}>
      <span className="eyebrow">CONFIDENCE</span>
      <ArcMeter
        value={value || 0}
        max={10}
        threshold={threshold}
        label="R / 10"
        caption={capParts.join(" · ")}
      />
    </div>
  );
}

// ── FactorBar — one confidence factor row (app3 rlink + .bar treatment) ─────────
function FactorBar({ label, score, max, filter }) {
  const pct = max ? Math.round((score / max) * 100) : 0;
  // low bars must use a VISIBLE colour — var(--fill-2) is the .bar TRACK colour, so a low-score fill
  // was invisible (the "bar not filled from inside" bug). Grey (--text-3) contrasts the track.
  const fill = pct >= 70 ? "var(--accent)" : pct >= 40 ? "var(--warn)" : "var(--text-3)";
  const clickable = hasDataFilter(filter);
  const linkProps = clickable ? dataLinkProps(filter, { title: `View ${label} signals in the Data section` }) : {};
  return (
    <div
      className={`rlink ${clickable ? "iv-datalink" : ""}`}
      style={{ margin: "9px -4px 0", padding: "5px 4px" }}
      {...linkProps}
    >
      <div className="row between" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", marginBottom: 3 }}>
        <span title={FACTOR_INFO[label] || label}>{label}</span>
        <span className="mono">
          {score}/{max}
        </span>
      </div>
      <div className="bar">
        <div className="bar__fill" style={{ width: `${pct}%`, background: fill }} />
      </div>
    </div>
  );
}

/* ── KG NODE METADATA ─────────────────────────────────────────────────────────────
   The SAME complete node detail the validation graph shows when you click a node —
   rendered inline under a piece of evidence, for all 18 integrations.

   Evidence rows are projections of KG signals: the row shows a claim, an integration
   and a time, but the record BEHIND it (its full normalised text, every structured
   field, the raw source payload, its verified facts and its graph neighbours) was
   only reachable by leaving for the Data/Graph section and finding the node by hand.

   This reuses `NodeDetailBody` — the exact component the Data drawer and the
   validation-graph side sheet render — rather than re-deriving a second, drifting
   version of "evidence metadata". One component, one contract (`/api/graph/node/{id}`),
   so every integration is presented identically and a schema change lands everywhere.

   `id` must be a REAL KG node id: captured chat/transcript/page signals live in
   `initiative_files` with `if_…` ids and have no KG node, so kgSignalIds() filters
   them out and this renders nothing rather than firing a request that 404s. */
export function useKgNode(id) {
  const [detail, setDetail] = useState(null);
  // idle | loading | ready | empty | missing | error
  //  · empty   = no KG id was even requested (a captured `if_…` signal) → render NOTHING, correct.
  //  · missing = a REAL id was requested and the graph returned no node.
  // Those two were collapsed into "empty", so a stale evidence pointer — a record from an earlier
  // knowledge-graph build that no longer exists — rendered as complete silence: the row looked
  // clickable, you clicked it, and the side section stayed blank with no explanation. That is the
  // reported bug. They are now distinct so the UI can say which one happened.
  const [state, setState] = useState("idle");
  useEffect(() => {
    const nid = kgSignalIds([id])[0];
    if (!nid) { setState("empty"); setDetail(null); return undefined; }
    let alive = true;
    setState("loading");
    getGraphNode(nid)
      .then((d) => {
        if (!alive) return;
        if (d && d.node) { setDetail(d); setState("ready"); } else { setDetail(null); setState("missing"); }
      })
      .catch(() => { if (alive) setState("error"); });
    return () => { alive = false; };
  }, [id]);
  return { detail, state };
}

function KgNodeMeta({ id, detail: detailProp, state: stateProp }) {
  // the host may already have fetched (so it can drop its own duplicate rows); otherwise fetch here
  const own = useKgNode(detailProp === undefined ? id : null);
  const detail = detailProp === undefined ? own.detail : detailProp;
  const state = stateProp === undefined ? own.state : stateProp;

  // "missing"/"error" now fall THROUGH to the shell below and explain themselves; only a genuinely
  // un-requested record renders nothing.
  if (state === "empty" || state === "idle") return null;
  return (
    <div className="iv-kgmeta">
      <div className="iv-kgmeta__h">
        <span>Record details</span>
        {state === "ready" && (
          <button type="button" className="iv-kgmeta__open"
            onClick={() => openDataFilter({ nodeIds: kgSignalIds([id]), title: "Evidence record" })}>
            Open in Data <Icon name="arrowR" size={11} />
          </button>
        )}
      </div>
      {state === "missing" ? (
        <p className="faint" style={xs}>
          This record isn’t in the knowledge graph any more — it was cited by an earlier
          investigation, and the graph has been rebuilt since. The claim and its reference below are
          still exactly what that investigation recorded; re-run the investigation to restore the
          underlying record.
        </p>
      ) : state === "error" ? (
        <p className="faint" style={xs}>Could not load this record’s details.</p>
      ) : (
        <NodeDetailBody
          detail={detail}
          loading={state === "loading"}
          // a neighbour opens in the Data section — this panel is inline evidence, not a graph
          // explorer, so there is nowhere here to navigate "into".
          onNavigate={(n) => n && n.id && openDataFilter({ nodeIds: kgSignalIds([n.id]), title: cleanLabel(n.label) || "Record" })}
        />
      )}
    </div>
  );
}

/* ── EVIDENCE METADATA ────────────────────────────────────────────────────────────
   The complete, grounded record for one piece of evidence.

   Opening an evidence item used to show only a type-specific body — a chat message
   rendered its bubble, a transcript its turn — and the metadata rows existed ONLY in
   the statement/file/page branch. So for most evidence you could not see where it came
   from, who produced it, when, or why the system thinks it is related.

   Every row here is derived from data that already travels with the signal; nothing is
   invented, and a field with no value is omitted rather than shown as "unknown". The
   correlation block is the system's own receipt (score / rationale / model) — the same
   verdict Validate scored at ingest, surfaced instead of hidden. */
function EvidenceMeta({ att, file, pair, person, integration, stream, sourceUrl, tags, relatedRecords, hasRecord }) {
  const sig = att._sig || {};
  // files.py `signal_clusters` FLATTENS the correlation verdict onto the signal (relation_score / why /
  // correlated) and does NOT ship the nested `correlation` object this block was written against — so
  // for every post-initiative evidence row the whole relation receipt below silently rendered nothing,
  // even though the score and the rationale were sitting right there on the payload.
  const corr = sig.correlation || att.correlation || (
    (sig.relation_score != null || sig.why || typeof sig.correlated === "boolean")
      ? { score: sig.relation_score, why: sig.why, correlated: sig.correlated }
      : {}
  );
  const marked = sig.marked_evidence || null;
  const markedBy = sig.marked_by || (marked && marked.by) || null;
  const bytes = file?.size_bytes || sig.size_bytes || 0;
  const rows = [];
  const push = (k, v) => { if (v !== null && v !== undefined && v !== "" && v !== 0) rows.push([k, v]); };

  // When the underlying KG record is shown below, it is the AUTHORITATIVE source for type /
  // integration / stream / timing — repeating a thinner, derived copy of those here is what made
  // the panel look like two half-filled tables. Keep only what the KG record does NOT carry:
  // the initiative's own verdict (correlation), who marked it, tags, and the link.
  if (!hasRecord) {
    push("Type", ATT_TAG[att.type] || (att.type || "evidence").toUpperCase());
    push("Source", [pair?.src || att.source || sig.source || "", stream].filter(Boolean).join(" / "));
    push("Integration", integration || null);
    push("Observed", att.when || sig.time || file?.created_at || null);
    push("Records", relatedRecords > 0 ? `${relatedRecords} related record${relatedRecords === 1 ? "" : "s"}` : null);
    push("Size", bytes ? `${Math.max(1, Math.round(bytes / 1024))} KB` : null);
    push("Length", file?.chars ? `${file.chars.toLocaleString()} characters` : null);
  }
  push("Reference", att.ref ? `[${att.ref}]` : null);
  // The intake classification is an INITIATIVE-layer verdict — the KG record below carries no such
  // field — so unlike the rows above it is pushed whether or not the record loaded.
  push("Kind", KIND_LABEL[sig.solution_kind] || null);

  const hasAny = rows.length || person || markedBy || corr.score != null || tags.length || sourceUrl;
  if (!hasAny) return null;

  return (
    <div className="iv-evmeta">
      <div className="iv-evmeta__h">Evidence details</div>
      <div className="iv-evmeta__grid">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <span className="iv-evmeta__k">{k}</span>
            <span className="iv-evmeta__v">{v}</span>
          </React.Fragment>
        ))}
        {person?.name && (
          <>
            <span className="iv-evmeta__k">From</span>
            <span className="iv-evmeta__v">
              <span className="iv-evmeta__person">
                <UserAvatar user={{ id: person.id, name: person.name, email: person.email, avatar: person.avatar }} size={18} />
                <span>{person.name}</span>
                {person.email && <span className="faint">· {person.email}</span>}
              </span>
            </span>
          </>
        )}
        {markedBy?.name && (
          <>
            <span className="iv-evmeta__k">Marked by</span>
            <span className="iv-evmeta__v">
              <span className="iv-evmeta__person">
                <UserAvatar user={{ id: markedBy.id, name: markedBy.name, email: markedBy.email, avatar: markedBy.avatar }} size={18} />
                <span>{markedBy.name}</span>
              </span>
            </span>
          </>
        )}
        {corr.score != null && (
          <>
            <span className="iv-evmeta__k">Relation</span>
            <span className="iv-evmeta__v">
              <span className="mono">{corr.score}/10</span>
              {corr.correlated != null && (
                <TagPill tone={corr.correlated ? "success" : "muted"} style={{ marginLeft: 6 }}>
                  {corr.correlated ? "CORRELATED" : "NO CORRELATION"}
                </TagPill>
              )}
            </span>
          </>
        )}
        {corr.why && (
          <>
            <span className="iv-evmeta__k">Why</span>
            <span className="iv-evmeta__v">{corr.why}</span>
          </>
        )}
        {corr.model && (
          <>
            <span className="iv-evmeta__k">Scored by</span>
            <span className="iv-evmeta__v mono">
              {corr.model}{corr.cosine != null ? ` · cosine ${Number(corr.cosine).toFixed(2)}` : ""}
            </span>
          </>
        )}
        {tags.length > 0 && (
          <>
            <span className="iv-evmeta__k">Tags</span>
            <span className="iv-evmeta__v"><TagPills tags={tags} limit={10} /></span>
          </>
        )}
        {sourceUrl && (
          <>
            <span className="iv-evmeta__k">Link</span>
            <span className="iv-evmeta__v">
              <a href={sourceUrl} target="_blank" rel="noopener noreferrer"
                style={{ textDecoration: "underline" }} onClick={(e) => e.stopPropagation()}>
                {sourceUrl.length > 60 ? `${sourceUrl.slice(0, 60)}…` : sourceUrl}
              </a>
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// ── Investigation evidence (correlation-style cards) ─────────────────────────
function InvEvidenceRow({ item, onOpen }) {
  const slug = item.integration_slug || item.integration;
  // A WEB mention is from a SITE, not from an integration. Showing the generic `web_scrape` mark
  // would make every reddit/trustpilot/forum row look like the same source.
  const isWeb = item.source === "web" && !!item.domain;
  const tag = isWeb
    ? "WEB"
    : item.source === "telemetry"
      ? "TELEMETRY"
      : (item.stream || "FACT").toUpperCase().slice(0, 12);
  return (
    <div className="att-row" role="button" tabIndex={0} onClick={() => onOpen(item)}>
      <span className="att-row__lead">
        {isWeb ? (
          <SiteFavicon domain={item.domain} size={20} />
        ) : slug ? (
          <BrandLogo slug={slug} name={item.integration || item.label} size={22} />
        ) : (
          <span className="mono faint" style={xs}>[{item.ref}]</span>
        )}
      </span>
      <span className="att-row__t">{item.label || item.claim}</span>
      <span className="att-row__tag" style={{ "--tp-h": tagHue(tag) }}>{tag}</span>
      {/* A cited record whose node the KG can no longer resolve must NOT render identically to a
          live one — that is exactly what `resolved` is computed for on the backend, and it was
          being dropped before it reached here. `null` means the ref never had a node id (a
          telemetry aggregate), which is not an unresolved record. */}
      {item.resolved === false && (
        <TagPill tone="warn" title="This record is no longer in the knowledge graph — the initiative was built against an earlier graph.">
          MISSING
        </TagPill>
      )}
      <span className="att-row__by">
        {isWeb
          ? `${item.domain}${item.stream ? ` · ${item.stream}` : ""}`
          : item.integration
            ? `${item.integration}${item.stream ? ` · ${item.stream}` : ""}`
            : "Investigation"}
        {item.time ? ` · ${relT(item.time)}` : ""}
      </span>
      <span className="att-row__go" aria-hidden="true">
        <Icon name="chevRight" size={13} />
      </span>
    </div>
  );
}

function InvEvidenceDetail({ item, onClose, inDrawer = false }) {
  // hooks first — `item` is always set by the caller, but the early return must not sit above them
  const kgId = (item && (item.node_id || item.id)) || null;
  const kg = useKgNode(kgId);
  const hasRecord = kg.state === "ready";
  if (!item) return null;
  const slug = item.integration_slug || item.integration;
  const person = item.by || item.author || null;
  const sourceUrl = item.source_url || item.url || "";
  const tags = item.tags || item.labels || [];
  return (
    <div className={`att-detail${inDrawer ? " att-detail--drawer" : ""}`}>
      {!inDrawer && (
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className="row gap2">
            <span className="mono faint" style={xs}>[{item.ref}]</span>
            {slug && <BrandLogo slug={slug} name={item.integration} size={18} />}
          </span>
          <Button variant="ghost" size="sm" icon="x" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
      <p style={{ fontSize: "var(--t-sm)", lineHeight: 1.5 }}>{item.claim}</p>
      {/* THE VERBATIM SPAN. `_resolve_evidence_items` (server.py) already ships `quote` — the exact
          text the investigation cited — and it was never rendered, so a row whose KG record had
          since been rebuilt away showed a claim and nothing else. This is the actual evidence, and
          unlike the record lookup it can never go stale: it was frozen into the case file. */}
      {item.quote ? (
        <blockquote className="iv-evq">{item.quote}</blockquote>
      ) : null}
      <div className="att-state" style={{ marginTop: 10 }}>
        {/* the reference always shows — it is what the answer cited, record or no record */}
        {item.ref && (
          <div className="att-state__row">
            <span className="att-state__k">Reference</span>
            <span className="mono">[{item.ref}]</span>
          </div>
        )}
        {/* Source / Observed / Type are DERIVED from the thin evidence row. When the real KG record
            loads below it owns those facts authoritatively, so these stand down rather than
            printing a second, sparser copy of the same thing. */}
        {!hasRecord && (item.integration || item.stream) && (
          <div className="att-state__row">
            <span className="att-state__k">Source</span>
            <span>
              {slug && <BrandLogo slug={slug} name={item.integration} size={14} />}
              {" "}{item.integration}{item.stream ? ` / ${item.stream}` : ""}
            </span>
          </div>
        )}
        {!hasRecord && item.time && (
          <div className="att-state__row">
            <span className="att-state__k">Observed</span>
            <span>{relT(item.time)}</span>
          </div>
        )}
        {!hasRecord && item.type_label && (
          <div className="att-state__row">
            <span className="att-state__k">Type</span>
            <span className="chip chip--mono" style={xs}>{item.type_label}</span>
          </div>
        )}
        {item.confidence != null && (
          <div className="att-state__row">
            <span className="att-state__k">Confidence</span>
            <span>{Math.round(item.confidence * 100)}%</span>
          </div>
        )}
        {person?.name && (
          <div className="att-state__row">
            <span className="att-state__k">By</span>
            <span className="row gap1" style={{ alignItems: "center" }}>
              {person.avatar || person.name ? (
                <UserAvatar user={{ name: person.name, email: person.email, avatar: person.avatar, id: person.id }} size={18} />
              ) : null}
              {person.name}
            </span>
          </div>
        )}
        {sourceUrl && (
          <div className="att-state__row">
            <span className="att-state__k">Link</span>
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="faint" style={{ ...xs, textDecoration: "underline" }}
              onClick={(e) => e.stopPropagation()}>
              {sourceUrl.length > 50 ? sourceUrl.slice(0, 50) + "…" : sourceUrl}
            </a>
          </div>
        )}
        {!hasRecord && item.stream && (
          <div className="att-state__row">
            <span className="att-state__k">Stream</span>
            <span className="mono faint" style={xs}>{item.stream}</span>
          </div>
        )}
        {item.source && (
          <div className="att-state__row">
            <span className="att-state__k">Origin</span>
            <span>{item.source}</span>
          </div>
        )}
        {tags.length > 0 && (
          <div className="att-state__row">
            <span className="att-state__k">Tags</span>
            <TagPills tags={tags} limit={8} />
          </div>
        )}
      </div>
      {/* the FULL underlying record — same detail the validation graph shows for this node */}
      <KgNodeMeta id={kgId} detail={kg.detail} state={kg.state} />
    </div>
  );
}

// ── EVIDENCE — one collapsible block. Two subsections (Pre-/Post-initiative), each a flat row
// list filtered by a Supporting-evidence/Counter-evidence toggle (target design: a single visible
// list per tab, not stacked expand/collapse cards). Investigation rows reuse InvEvidenceRow/
// InvEvidenceDetail; post-initiative rows reuse AttRow/AttDetail via sigToAttached — same click-a-
// row-to-open-detail interaction as the rest of this page, just laid out flat. ──────────────────
// (POST_SRC_LABEL lives up beside ATT_TAG/ATT_GLYPH — the evidence ROW badges need it too.)

// Opening an evidence row now slides in the app's standard right-hand DRAWER (the same
// atmos-ui <Drawer> the Data section opens on a row click) instead of REPLACING the list in
// place. The old behaviour swapped the whole list for one detail, so the reader lost their
// position and the rest of the evidence disappeared while reading a single item; a drawer keeps
// the list on screen and Escape/scrim/✕ all return you to exactly where you were.
function InvEvidenceRowList({ items }) {
  const [openItem, setOpenItem] = useState(null);
  if (!items.length)
    return (
      <p className="faint" style={xs}>
        None linked yet.
      </p>
    );
  return (
    <>
      <div>
        {items.map((it) => (
          <InvEvidenceRow key={it.ref} item={it} onOpen={setOpenItem} />
        ))}
      </div>
      {openItem && (
        <Drawer
          /* KEY on the item: the Drawer closes over a 260ms slide-out and drops its scrim
             immediately, so the list underneath is clickable during the animation. Without a key
             React reuses the SAME DrawerContent instance — whose `closing` state is still true —
             and the newly-opened drawer renders off-screen, then its pending timer closes it. */
          key={openItem.ref || openItem.id}
          open
          floating
          onClose={() => setOpenItem(null)}
          eyebrow={[
            openItem.ref ? `[${openItem.ref}]` : "",
            openItem.source === "telemetry" ? "TELEMETRY" : (openItem.stream || "FACT").toUpperCase().slice(0, 16),
            openItem.integration ? String(openItem.integration).toUpperCase() : "",
          ].filter(Boolean).join(" · ")}
          title={openItem.label || openItem.claim || "Evidence"}
        >
          <InvEvidenceDetail item={openItem} inDrawer onClose={() => setOpenItem(null)} />
        </Drawer>
      )}
    </>
  );
}

function PostEvidenceRowList({ items, iid }) {
  const [openItem, setOpenItem] = useState(null);
  // hooks run unconditionally (Rules of Hooks) — items can go non-empty → empty across a re-render
  // of this SAME mounted list, so useMemo must sit before any early return.
  const attached = useMemo(() => items.map(sigToAttached), [items]);
  if (!attached.length)
    return (
      <p className="faint" style={xs}>
        None linked yet.
      </p>
    );
  return (
    <>
      <div>
        {attached.map((a) => (
          <AttRow key={a.id} att={a} onOpen={setOpenItem} />
        ))}
      </div>
      {openItem && (
        <Drawer
          key={openItem.id}   /* see the note in InvEvidenceRowList — reused closing=true instance */
          open
          floating
          onClose={() => setOpenItem(null)}
          eyebrow={[
            ATT_TAG[openItem.type] || "EVIDENCE",
            POST_SRC_LABEL[openItem.source] || "",
          ].filter(Boolean).join(" · ")}
          title={openItem.label || "Evidence"}
        >
          <AttDetail
            att={openItem}
            pair={{ src: POST_SRC_LABEL[openItem.source] }}
            iid={iid}
            inDrawer
            onClose={() => setOpenItem(null)}
          />
        </Drawer>
      )}
    </>
  );
}

// Proposed actions are deliberately rendered differently from evidence.  They
// route to a hypothesis/solution for human review, but they are not a causal
// claim and never contribute to confidence on their own.
function proposalInterventionKey(sig) {
  // IMPORTANT: destination solution/hypothesis is intentionally NOT part of
  // this key. Different actions may address the same solution (e.g. rollback
  // versus remove a promotion) and must remain separately reviewable.
  const action = String(sig?.solution_statement || sig?.label || sig?.id || "").toLowerCase();
  return action.replace(/[^a-z0-9]+/g, " ").trim() || String(sig?.id || "proposal");
}

function proposalTotals(items) {
  const actions = new Set((items || []).map(proposalInterventionKey));
  const signals = (items || []).reduce((n, item) => n + Math.max(1, Number(item?.dupe_count) || 1), 0);
  return { actions: actions.size, signals };
}

function PostProposalRowList({ items, iid }) {
  const [openSources, setOpenSources] = useState(new Set());
  const toggleSource = (key) => {
    setOpenSources((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  // Collapse repeated, same-intervention proposals into one compact row. The
  // count includes a signal's own deduplicated cluster count, so ×3 means three
  // captured records—not an arbitrary UI counter.
  const proposals = useMemo(() => {
    const groups = new Map();
    for (const sig of items) {
      const receipt = sig.post_evidence || {};
      const alignment = receipt.alignment || {};
      const key = proposalInterventionKey(sig);
      const n = Math.max(1, Number(sig.dupe_count) || 1);
      const prior = groups.get(key);
      if (prior) {
        prior.signalCount += n;
        prior.records.push({ sig, att: sigToAttached(sig) });
      } else {
        groups.set(key, {
          key, sig, att: sigToAttached(sig), receipt, alignment,
          signalCount: n, records: [{ sig, att: sigToAttached(sig) }],
        });
      }
    }
    return [...groups.values()];
  }, [items]);
  if (!proposals.length) return <p className="faint" style={xs}>No proposed solutions linked yet.</p>;
  return (
    <div>
      {proposals.map(({ key, sig, att, receipt, alignment, signalCount, records }) => {
        const completed = records.filter(({ sig: item }) => item.solution_review?.status === "accepted");
        const pending = records.length - completed.length;
        const review = completed[0]?.sig?.solution_review || sig.solution_review || {};
        const matchedSolution = alignment.matched_solution_human_id || receipt.solution_id || "linked solution";
        const matchedHypothesis = alignment.matched_hypothesis_human_id || receipt.hypothesis_id || "this hypothesis";
        const sourceOpen = openSources.has(key);
        return (
          <div key={key} style={{ borderTop: "1px solid var(--line)" }}>
            <div className="row" style={{ padding: "11px 0", gap: 10, alignItems: "flex-start" }}>
              <span className="chip chip--mono" style={{ ...xs, color: "var(--accent)", marginTop: 1 }}>PROPOSAL</span>
              <div className="col" style={{ gap: 4, minWidth: 0, flex: 1 }}>
                <div className="strong" style={{ fontSize: "var(--t-sm)", lineHeight: 1.4 }}>{sig.solution_statement || sig.label}</div>
                <div className="faint" style={{ ...xs, lineHeight: 1.4 }}>
                  Matches <b className="strong" style={{ color: "var(--text)" }}>{matchedSolution}</b>
                  {matchedHypothesis ? <> · {matchedHypothesis}</> : null}
                  {alignment.match_score != null ? ` · ${Math.round(Number(alignment.match_score) * 100)}% fit` : ""}
                  {` · ×${signalCount} signal${signalCount === 1 ? "" : "s"}`}
                </div>
              </div>
              <div className="col" style={{ alignItems: "flex-end", gap: 5, flexShrink: 0 }}>
                {pending > 0 ? (
                  <span className="chip chip--mono" style={{ ...xs, color: "var(--warn)" }}>{pending} TO REVIEW</span>
                ) : (
                  <span className="chip chip--mono" style={{ ...xs, color: "var(--success)" }}>TASK CREATED{review.task_ref ? ` · ${review.task_ref}` : ""}</span>
                )}
                <Button variant="ghost" size="sm"
                  iconRight={sourceOpen ? "chevDown" : "chevRight"}
                  onClick={() => toggleSource(key)}>
                  {sourceOpen ? "Hide source" : "Source"}
                </Button>
              </div>
            </div>
            {sourceOpen && (
              <div style={{ padding: "0 0 12px 0" }}>
                <AttDetail
                  att={att}
                  pair={{ src: POST_SRC_LABEL[att.source] }}
                  iid={iid}
                  onClose={() => toggleSource(key)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// One phase subsection ("Pre-initiative evidence" / "Post-initiative evidence"): a label + subtitle,
// a Supporting/Counter toggle with a count pill per tab, and the active tab's flat row list below.
function EvidenceRowSection({ label, sub, forItems, againstItems, proposalItems = [], RowList, ProposalRowList, rowListProps = {}, emptyWord }) {
  const hasAny = forItems.length > 0 || againstItems.length > 0 || proposalItems.length > 0;
  const [tab, setTab] = useState(forItems.length ? "for" : againstItems.length ? "against" : "proposals");
  if (!hasAny) {
    return (
      <div className="ev-sec">
        <div className="ev-sec__head">
          <span className="eyebrow">{label}</span>
          {sub && <span className="ev-sec__sub">{sub}</span>}
        </div>
        <p className="ev-note" style={{ marginTop: 9 }}>No {emptyWord} evidence or proposals map to this hypothesis yet.</p>
      </div>
    );
  }
  const active = tab === "against" ? againstItems : tab === "proposals" ? proposalItems : forItems;
  const proposalSummary = proposalTotals(proposalItems);
  return (
    <div className="ev-sec">
      <div className="ev-sec__head">
        <span className="eyebrow">{label}</span>
        {sub && <span className="ev-sec__sub">{sub}</span>}
        <span className="grow" />
        <span className="seg seg--box ev-seg">
          <button
            type="button"
            className={`seg__item ${tab === "for" ? "seg__item--active" : ""}`}
            onClick={() => setTab("for")}
          >
            Supporting evidence<span className="ev-seg__n">{forItems.length}</span>
          </button>
          <button
            type="button"
            className={`seg__item ${tab === "against" ? "seg__item--active" : ""}`}
            onClick={() => setTab("against")}
          >
            Counter-evidence<span className="ev-seg__n">{againstItems.length}</span>
          </button>
          {proposalItems.length > 0 && (
            <button
              type="button"
              className={`seg__item ${tab === "proposals" ? "seg__item--active" : ""}`}
            onClick={() => setTab("proposals")}
            >
              Proposed solutions<span className="ev-seg__n">{proposalSummary.actions}</span>
            </button>
          )}
        </span>
      </div>
      {tab === "proposals" && ProposalRowList
        ? <ProposalRowList key={tab} items={active} {...rowListProps} />
        : <RowList key={tab} items={active} {...rowListProps} />}
    </div>
  );
}

// The INVEST/LIVE × SUPPORT/AGAINST breakdown that used to fill a permanent 2×2 rail card, as
// InfoPopover rows. The two INVEST rows keep the Data deep-link the card's cells had (those rows
// carry a resolved KG node_id); LIVE rows are captured `if_…` signals with no KG record, so they
// stay inert exactly as the card's cells did.
function evidenceStats(h) {
  const invFor = h.investigation_evidence_for || [];
  const invAgainst = h.investigation_evidence_against || [];
  const hid = h.human_id || "Hypothesis";
  const forFilter = { nodeIds: kgSignalIds(invFor.map((i) => i && i.node_id)), title: `${hid} · supporting evidence` };
  const againstFilter = { nodeIds: kgSignalIds(invAgainst.map((i) => i && i.node_id)), title: `${hid} · counter-evidence` };
  const proposals = proposalTotals(h.post_solution_proposals || []).actions;
  return [
    { key: "is", label: "Investigation · support", value: invFor.length,
      ...(hasDataFilter(forFilter) ? { onClick: () => openDataFilter(forFilter) } : {}) },
    { key: "ia", label: "Investigation · against", value: invAgainst.length,
      ...(hasDataFilter(againstFilter) ? { onClick: () => openDataFilter(againstFilter) } : {}) },
    { key: "ls", label: "Live · support", value: (h.post_evidence_for || []).length },
    { key: "la", label: "Live · against", value: (h.post_evidence_against || []).length },
    ...(proposals > 0 ? [{ key: "pp", label: "Post · proposals", value: proposals }] : []),
  ];
}

function EvidenceBlock({ h, iid }) {
  // Collapsed by default — the evidence row list stays hidden behind the header disclosure
  // (chevron + "N EVIDENCE" count) until the user expands it.
  const [open, setOpen] = useState(false);
  const invFor = h.investigation_evidence_for || [];
  const invAgainst = h.investigation_evidence_against || [];
  const postFor = h.post_evidence_for || [];
  const postAgainst = h.post_evidence_against || [];
  const postProposals = h.post_solution_proposals || [];
  const evidenceTotal = invFor.length + invAgainst.length + postFor.length + postAgainst.length;
  const proposalSummary = proposalTotals(postProposals);
  if (!(evidenceTotal + proposalSummary.signals)) return null;

  return (
    <div className="block block--box ev-block">
      <div
        className="block__head ev-block__head"
        role="button"
        tabIndex={0}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <div className="col gap1"><span className="eyebrow">EVIDENCE</span></div>
        <span className="grow" />
        <Chip mono>{evidenceTotal} EVIDENCE</Chip>
        {proposalSummary.actions > 0 && <Chip mono accent>{proposalSummary.actions} PROPOSAL{proposalSummary.actions === 1 ? "" : "S"}</Chip>}
        {proposalSummary.signals > 0 && <Chip mono>×{proposalSummary.signals} SIGNAL{proposalSummary.signals === 1 ? "" : "S"}</Chip>}
        <span className={`ev-block__chev ${open ? "open" : ""}`} aria-hidden="true">
          <Icon name="chevDown" size={16} />
        </span>
      </div>
      {open && (
        <div className="ev-block__body">
          <EvidenceRowSection
            label="PRE-INITIATIVE EVIDENCE"
            forItems={invFor}
            againstItems={invAgainst}
            RowList={InvEvidenceRowList}
            emptyWord="pre-initiative"
          />
          <EvidenceRowSection
            label="POST-INITIATIVE EVIDENCE"
            forItems={postFor}
            againstItems={postAgainst}
            proposalItems={postProposals}
            RowList={PostEvidenceRowList}
            ProposalRowList={PostProposalRowList}
            rowListProps={{ iid }}
            emptyWord="post-initiative"
          />
        </div>
      )}
    </div>
  );
}

function CausalChainSection({ steps, fallback }) {
  if (!steps?.length && !fallback) return null;
  // A genuine multi-step chain renders as an EASY-TO-READ numbered bullet list (each step on its own
  // line: cause → mechanism → effect), with a thin connector down the rail so it still reads as a
  // chain. A single prose rationale reads better as flowing text than a squished one-item list.
  const isMultiStep = (steps?.length || 0) > 1;
  return (
    <div className="block block--box">
      <div className="block__head">
        <span className="eyebrow">CAUSAL CHAIN</span>
      </div>
      <p className="faint" style={{ ...xs, margin: "-4px 0 10px" }}>
        From cause, through mechanism, to the conclusion we believe follows.
      </p>
      {isMultiStep ? (
        <ol className="iv-causal-steps">
          {steps.map((step, i) => (
            <li key={i} className="iv-causal-step">
              <span className="iv-causal-step__n" aria-hidden="true">{i + 1}</span>
              <span className="iv-causal-step__t">{step}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p style={{ fontSize: "var(--t-sm)", margin: 0, lineHeight: 1.55 }}>
          {steps?.length ? steps[0] : fallback}
        </p>
      )}
    </div>
  );
}

function UnrelatedSection({ unrelated, iid, canEdit = true, onEvidenceMarked }) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [marking, setMarking] = useState(null);
  const [localMarked, setLocalMarked] = useState({});

  if (!unrelated || unrelated.length === 0) return null;

  const SRC_GLYPH = { transcript: 'mic', file: 'file', page: 'file' };   // icon names, not emoji
  const SRC_LABEL = { transcript: 'Meeting', file: 'File', page: 'Page' };

  const doMark = async (sig) => {
    if (marking) return;
    setMarking(sig.id);
    try {
      const fresh = await markEvidence(iid, sig.id, true);
      setLocalMarked((m) => ({ ...m, [sig.id]: true }));
      toast('Marked as evidence — it will appear under a hypothesis as it scores.');
      if (fresh && onEvidenceMarked) onEvidenceMarked(fresh);
    } catch (e) {
      toast(e.message || 'Could not mark as evidence', { tone: 'error' });
    } finally {
      setMarking(null);
    }
  };

  return (
    <div className="hyprow iv-unrelbox">
      <div
        className="row gap3"
        role="button"
        tabIndex={0}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{ cursor: "pointer", width: "100%" }}
      >
        <span className="hyprow__rank" aria-hidden="true">
          <Icon name="inbox" size={15} />
        </span>
        <div className="hyprow__main">
          <div className="hyprow__t" style={{ color: "var(--text-2)" }}>
            Unrelated signals
          </div>
          <div className="hyprow__m">
            <span>{unrelated.length} signals</span>
            <span>·</span>
            <span>don&apos;t map to any hypothesis yet</span>
          </div>
        </div>
        <Chip mono>
          <span className="dot" /> UNSORTED
        </Chip>
        <span aria-hidden="true">
          <Icon name={open ? "arrowUp" : "chevDown"} size={16} />
        </span>
      </div>

      {open && (
        <div className="col gap2" style={{ marginTop: 12 }}>
          <p className="faint" style={{ ...xs, margin: 0 }}>
            These signals scored below the hypothesis threshold. Mark one as evidence to route it
            into hypothesis scoring.
          </p>
          {unrelated.map((sig) => {
            const isExp = expandedId === sig.id;
            const glyph = SRC_GLYPH[sig.source] || 'inbox';
            const label = SRC_LABEL[sig.source] || 'Chat';
            const score = typeof sig.relation_score === 'number' ? sig.relation_score : null;
            const isMarked = localMarked[sig.id] || sig.marked;
            return (
              <div key={sig.id} className="hcard">
                <div className="row between">
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedId(isExp ? null : sig.id)}
                    style={{ cursor: "pointer", flex: 1, minWidth: 0 }}
                  >
                    <span className="row gap2">
                      <span aria-hidden="true" className="row"><Icon name={glyph} size={14} /></span>
                      <span className="hcard__t" style={{ fontSize: "var(--t-sm)" }}>{sig.label}</span>
                    </span>
                  </span>
                  <span className="row gap2">
                    {score != null && (
                      <span className="mono faint" style={xs}>
                        R <span className="strong">{score.toFixed(1)}</span>
                      </span>
                    )}
                    {canEdit && (
                      <Button
                        variant={isMarked ? 'accent' : 'default'}
                        size="sm"
                        icon={isMarked ? 'check' : 'plus'}
                        onClick={(e) => { e.stopPropagation(); doMark(sig); }}
                        disabled={!!marking || isMarked}
                        title={isMarked ? 'Already marked as evidence' : 'Mark as evidence for this initiative'}
                      >
                        {isMarked ? 'Evidence' : marking === sig.id ? '…' : 'Mark as evidence'}
                      </Button>
                    )}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedId(isExp ? null : sig.id)}
                      aria-hidden="true"
                      style={{ cursor: "pointer" }}
                    >
                      <Icon name="chevDown" size={14} />
                    </span>
                  </span>
                </div>

                {isExp && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--hairline)" }}>
                    {sig.summary && (
                      <p style={{ fontSize: "var(--t-sm)", marginBottom: 8 }}>
                        {sig.summary}
                      </p>
                    )}
                    <div className="row gap5" style={{ flexWrap: "wrap" }}>
                      <div className="col gap1">
                        <span className="metric__label">SIGNAL DETAIL</span>
                        <div className="faint" style={xs}>
                          <span className="dot" /> {label}
                          {sig.by?.name ? ` · ${sig.by.name}` : ''}
                        </div>
                        {sig.time && (
                          <div className="faint" style={xs}>
                            <span className="dot" /> Last seen {relT(sig.time)}
                          </div>
                        )}
                      </div>
                      {score != null && (
                        <div className="col gap1">
                          <span className="metric__label">COVERAGE</span>
                          <p className="faint" style={xs}>
                            GLM relationship score {score.toFixed(1)}/10 — grounded in signal text vs
                            problem &amp; hypotheses.
                          </p>
                        </div>
                      )}
                    </div>
                    {sig.why && (
                      <div className="col gap1" style={{ marginTop: 8 }}>
                        <span className="metric__label">WHY IT MAY RELATE</span>
                        <p style={{ fontSize: "var(--t-sm)" }}>
                          {sig.why}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function sharedHypCount(sigId, hyps, corsById) {
  let n = 0;
  for (const hyp of hyps) {
    const list = corsById[hyp.human_id] || corsById[hyp.id] || [];
    if (list.some((s) => s.id === sigId)) n += 1;
  }
  return n;
}

function CorCard({
  sig,
  open,
  onToggle,
  iid,
  sharedCount = 0,
}) {
  const [openAtt, setOpenAtt] = useState(null);
  const score =
    typeof sig.relation_score === "number" ? sig.relation_score : null;
  // band colour for the R-score pill + verdict tint (strong=success · moderate=warn · weak=muted)
  const band =
    score == null ? "var(--text-3)" : score >= 8 ? "var(--success)" : score >= 5 ? "var(--warn)" : "var(--text-3)";
  const verdict =
    score == null
      ? null
      : score >= 8
        ? "Strong relationship · safe to anchor"
        : score >= 5
          ? "Moderate relationship · corroborate before anchoring"
          : "Weak signal · directional only";
  const srcIcon =
    { page: "file", file: "file", transcript: "mic" }[sig.source] || "inbox";   // icon names
  const srcLabel =
    { page: "Page", file: "File", transcript: "Meeting" }[sig.source] || "Chat";
  const target =
    sig.target_label ||
    (sig.target_hid ? `Hypothesis ${sig.target_hid}` : "this initiative");
  const attached = useMemo(() => {
    if (Array.isArray(sig.attached) && sig.attached.length) return sig.attached;
    if (sig.attached_count > 0 || sig.label) return [sigToAttached(sig)];
    return [];
  }, [sig]);
  const recordCount = Math.max(sig.dupe_count || 1, sig.signal_count || 0);

  // meta chips (source · author · time · records · attached) — built once, rendered as clean dot-joined bits
  const meta = [
    srcLabel,
    sig.by?.name || null,
    sig.time ? relT(sig.time) : null,
    recordCount > 1 ? `${recordCount} records` : null,
    attached.length ? `${attached.length} attached` : null,
  ].filter(Boolean);

  return (
    <div className={`corr-item iv-cor ${open ? "open" : ""}`}>
      {/* collapsed header: quote → relates-to → meta, with a bordered R pill on the right */}
      <div className="iv-cor__head" role="button" tabIndex={0} onClick={onToggle} aria-expanded={open}>
        <span className="iv-cor__glyph" aria-hidden="true"><Icon name={srcIcon} size={14} /></span>
        <div className="iv-cor__mid">
          <div className="iv-cor__quote">{sig.label}</div>
          <div className="iv-cor__rel">
            <Icon name="arrowR" size={12} />
            <span className="iv-cor__rel-t" title={target}>{target}</span>
            {sharedCount > 1 && (
              <span className="iv-cor__shared" title={`Also linked to ${sharedCount - 1} other hypothesis(es)`}>
                <span className="dot" /> ×{sharedCount}
              </span>
            )}
          </div>
          <div className="iv-cor__meta">
            <span className="iv-cor__live">LIVE</span>
            {meta.map((m, i) => <span key={i} className="iv-cor__chip">{m}</span>)}
          </div>
        </div>
        <div className="iv-cor__right">
          {score != null && (
            <span className="iv-cor__score" style={{ color: band, borderColor: band }}>
              <b>{score.toFixed(1)}</b>
              <i>R / 10</i>
            </span>
          )}
          <span className="iv-cor__chev" aria-hidden="true"><Icon name="chevDown" size={15} /></span>
        </div>
      </div>

      {/* expanded body — clearly-labelled, well-spaced sections */}
      {open && (
        <div className="iv-cor__body">
          {sig.why && (
            <div className="iv-cor__sec">
              <span className="metric__label">How they relate</span>
              <p className="iv-cor__p">{sig.why}</p>
            </div>
          )}
          <div className="iv-cor__cols">
            {sig.hypothesis_impact && (
              <div className="iv-cor__sec">
                <span className="metric__label">Mechanism</span>
                <p className="iv-cor__p">{sig.hypothesis_impact}</p>
              </div>
            )}
            <div className="iv-cor__sec">
              <span className="metric__label">Signal detail</span>
              <p className="iv-cor__p iv-cor__muted">
                {srcLabel}
                {sig.by?.name ? ` · ${sig.by.name}` : ""}
                {sig.time ? ` · updated ${relT(sig.time)}` : ""}
              </p>
            </div>
          </div>
          {score != null && (
            <div className="iv-cor__sec">
              <span className="metric__label">Coverage</span>
              <p className="iv-cor__p iv-cor__muted">
                GLM relationship score {score.toFixed(1)}/10 — grounded in the signal text vs the
                problem &amp; hypotheses, not inferred.
              </p>
            </div>
          )}
          {verdict && (
            <div className="iv-cor__verdict" style={{ color: band }}>
              <Icon name="check" size={13} /> {verdict}
            </div>
          )}
          {attached.length > 0 && (
            <div className="iv-cor__att">
              <div className="iv-cor__att-head">
                <span className="metric__label">Attached evidence · {attached.length}</span>
                <span className="iv-cor__muted" style={xs}>click any to open</span>
              </div>
              {openAtt ? (
                <AttDetail
                  att={openAtt}
                  pair={{ src: srcLabel, records: sig.signal_count }}
                  iid={iid}
                  onClose={() => setOpenAtt(null)}
                />
              ) : (
                attached.map((a) => (
                  <AttRow key={a.id} att={a} onOpen={setOpenAtt} />
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── HypList — the list of hypotheses (default landing) ────────────────────────
function HypList({ hyps, onOpen, search = "" }) {
  const anchored = hyps.filter((h) => h.anchored).length;
  const provisional = hyps.filter((h) => h.provisional).length;
  // ONE filter dropdown (the platform SectionFilter), not scattered chips; the universal
  // initiative search (breadcrumb bar) narrows by statement/id on top of it.
  const [status, setStatus] = useState("all");
  const q = search.trim().toLowerCase();
  const shown = hyps.filter((h) =>
    (status === "anchored" ? h.anchored : status === "provisional" ? h.provisional : true) &&
    (!q || `${h.statement || ""} ${h.human_id || ""}`.toLowerCase().includes(q)),
  );
  // Highest-confidence hypothesis first (don't mutate the prop — spread then sort).
  const sortedHyps = [...shown].sort(
    (a, b) => (b.confidence_pct || 0) - (a.confidence_pct || 0),
  );
  return (
    <section className="iv-hyppanel">
      <div className="iv-hyppanel-head">
        <div className="iv-idblock-head-l">
          <h3 className="iv-idblock-title">Hypotheses</h3>
          {/* the count pill was removed on request — the list itself is the count, and the
              Filter control already reports how many each scope holds. */}
          {anchored > 0 && (
            <span className="iv-idpanel-scope">{anchored} anchored</span>
          )}
        </div>
        {hyps.length > 0 && (
          <SectionFilter
            ariaLabel="Filter hypotheses"
            rows={[
              {
                key: "status",
                label: "Status",
                value: status,
                onChange: setStatus,
                options: [
                  { value: "all", label: "All hypotheses", count: hyps.length },
                  { value: "anchored", label: "Anchored", count: anchored },
                  { value: "provisional", label: "Provisional", count: provisional },
                ],
              },
            ]}
            onReset={() => setStatus("all")}
          />
        )}
      </div>
      {hyps.length === 0 ? (
        <EmptyState icon="ai" title="No hypotheses yet">
          Run a &quot;why&quot; investigation in chat and generate this initiative from the results
          to populate hypotheses.
        </EmptyState>
      ) : sortedHyps.length === 0 ? (
        <p className="iv-idbox-empty">Nothing matches this filter.</p>
      ) : (
        <div className="hyplist">
          {sortedHyps.map((h, i) => {
            const band = BAND[h.band] || BAND.low;
            const pct = h.confidence_pct || 0;
            const conf = pct / 100;
            const invForLen = h.investigation_evidence_for?.length;
            const invAgainstLen = h.investigation_evidence_against?.length;
            const invSup =
              invForLen != null ? invForLen : (h.evidence_count ?? 0);
            const invCtr =
              invAgainstLen != null ? invAgainstLen : (h.counter_count ?? 0);
            const postSup = h.post_evidence_for?.length ?? h.post_evidence_for_n ?? 0;
            const postCtr = h.post_evidence_against?.length ?? h.post_evidence_against_n ?? 0;
            const proposalCount = h.post_solution_proposals?.length ?? h.post_solution_proposals_n ?? 0;
            const liveCount = postSup + postCtr;
            const supCount = invSup + postSup;
            const ctrCount = invCtr + postCtr;
            return (
              <div
                key={h.id}
                className="hyprow"
                role="button"
                tabIndex={0}
                onClick={() => onOpen(h)}
              >
                <span className="hyprow__rank">
                  {h.anchored ? <Icon name="target" size={15} /> : `H${(String(h.human_id || "").match(/-H(\d+)$/) || [])[1] || i + 1}`}
                </span>
                <div className="hyprow__main">
                  <div className="hyprow__t">{h.statement}</div>
                  <div className="hyprow__m">
                    <span className="ent-code">{h.human_id || h.id}</span>
                    {/* status tags carry a SEMANTIC colour (accent = anchored, warn = needs review)
                        so the state of a row is readable without parsing the words. */}
                    {h.anchored && <TagPill tone="accent">ANCHORED</TagPill>}
                    {h.provisional && <TagPill tone="warn">PROVISIONAL · REVIEW REQUIRED</TagPill>}
                    {h.status && !h.anchored && !h.provisional && (
                      <TagPill tone={STATUS_TONE[String(h.status).toLowerCase()] || undefined}>
                        {String(h.status).toUpperCase()}
                      </TagPill>
                    )}
                    {(h.tags || h.labels || []).length > 0 && (
                      <TagPills tags={h.tags || h.labels} limit={4} />
                    )}
                    {(supCount > 0 || ctrCount > 0 || liveCount > 0) && (
                      <>
                        <span>{supCount} supporting</span>
                        <span>·</span>
                        <span>{ctrCount} against</span>
                        {liveCount > 0 && (
                          <>
                            <span>·</span>
                            <span>{liveCount} live</span>
                          </>
                        )}
                        {proposalCount > 0 && (
                          <>
                            <span>·</span>
                            <span>{proposalCount} proposed solution{proposalCount !== 1 ? "s" : ""}</span>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {/* Confidence reads as ONE thing now: the bar with its percentage beside it.
                    The old second column (a 0.00 decimal + an "R 6.5" ten-point restatement of
                    the SAME number) said it twice more in two more units. */}
                <div className="hyprow__bar">
                  <span className="metric__label" style={{ display: "block", marginBottom: 3 }}>
                    confidence
                  </span>
                  <div className="hyprow__barrow">
                    <div className="bar">
                      <div className="bar__fill" style={{ width: `${conf * 100}%`, background: i === 0 ? "var(--accent)" : band }} />
                    </div>
                    <span className="hyprow__pct" style={i === 0 ? { color: "var(--accent)" } : null}>
                      {Math.round(pct)}%
                    </span>
                  </div>
                </div>
                {/* no trailing chevron — the whole row is the button, and the arrow only
                    repeated that in the one corner the confidence bar wants the room. */}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ── HypDetail — full hypothesis detail with embedded correlations ──────────────
function HypDetail({
  h,
  validate,
  intro,
  iid,
  data,
  canEdit = true,
  onHypsUpdate,
  onInitiativeUpdated,
}) {
  const [anchorBusy, setAnchorBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const band = BAND[h.band] || BAND.low;
  const rScore = (h.confidence_pct || 0) / 10;
  const factors = validate?.confidence?.factors || [];
  const threshold = validate?.confidence?.threshold || intro?.threshold;

  // (the INVEST/LIVE evidence tallies moved into the EVIDENCE block's ⓘ popover, which derives
  // them from the same `h` — they are no longer needed here.)

  // anchor toggle
  const toggleAnchor = async () => {
    if (anchorBusy) return;
    setAnchorBusy(true);
    const next = !h.anchored;
    try {
      const res = await anchorHypothesis(iid, h.id, next);
      if (mounted.current && res) {
        onHypsUpdate(res);
        // Anchor is a lifecycle transition (Identify → Validate); refresh the parent detail/list shell
        // from the authoritative initiative row rather than trying to re-create stage state in this view.
        if (next) onInitiativeUpdated?.(await getInitiative(iid));
      }
    } catch (e) {
      if (mounted.current)
        toast(e.message || "Could not update anchor", { tone: "error" });
    } finally {
      if (mounted.current) setAnchorBusy(false);
    }
  };

  // NOTE: there is deliberately no `h.mechanism` rendering here. R8's ordered mechanism reaches
  // this page as `h.causal_chain` — `_parse_causal_chain` returns the reasoner's mechanism VERBATIM
  // whenever it has more than one step — and `CausalChainSection` below renders it. A second block
  // reading `h.mechanism` existed here and had never rendered once (no backend card path sets that
  // key); it also split the value as a STRING while R8 emits an ARRAY of step objects, so the day
  // anyone "helpfully" added `mechanism` to the card projection it would have thrown TypeError and
  // taken the whole hypothesis view down. Render the chain once, from one field.
  return (
    <div className="fade-in">
      <div className="detail-grid">
        {/* ── LEFT main ── */}
        <div className="col" style={{ gap: 0 }}>
          {/* hypothesis header — the code, any flag that still asks the reader to act, then the
              statement as the display line */}
          <div className="detail-hero iv-hero">
            {/* Eyebrow trimmed on request: the accent rule before the code, the band status
                ("Leading") and the "Anchored" flag are gone. Neither was load-bearing here —
                confidence is the gauge in the rail, and the anchor state is the rail's CTA
                (which reads "Anchored" once set). The provisional warning stays: it is the one
                flag that asks the reader to DO something. */}
            <div className="iv-hero-eyerow">
              <span className="iv-hero-code iv-hero-code--bare">{h.human_id || h.id}</span>
              {h.provisional && <span className="iv-hero-flag iv-hero-flag--warn">Requires human anchor</span>}
              {h.origin === "investigation" && <span className="iv-hero-flag">From investigation</span>}
            </div>
            <h2 className="iv-hero-t">{h.statement}</h2>
          </div>

          <div className="block-card">
            {/* CAUSAL CHAIN — the investigation's ordered mechanism (see the note above) */}
            <CausalChainSection
              steps={h.causal_chain}
              fallback={h.rationale || h.investigation_relates}
            />

            {/* EVIDENCE — one collapsible block, Pre-/Post-initiative each with a
                Supporting/Counter toggle over a flat row list. */}
            <EvidenceBlock h={h} iid={iid} />

            {/* Post-creation statements are rendered once, above, in the typed
                Evidence block.  Actions are shown only in Decide for review,
                which prevents a reply from appearing as causal support here. */}
          </div>
        </div>

        {/* ── RIGHT rail ── */}
        <div className="drail">
          <div className="drail-card">
            {/* confidence gauge */}
            <div className="drail__card">
              <ConfGauge
                value={rScore}
                color={band}
                base={h.confidence_base_pct}
                boost={h.confidence_boost}
                threshold={threshold}
              />
            </div>

            {/* confidence factors */}
            {factors.length > 0 && (
              <div className="drail__card">
                <span className="eyebrow">CONFIDENCE FACTORS</span>
                <div>
                  {factors.map((f, i) => (
                    <FactorBar key={i} label={f.label} score={f.score} max={f.max} filter={factorFilter(f, data)} />
                  ))}
                </div>
              </div>
            )}

            {/* EVIDENCE — the 2×2 stat card (INVEST/LIVE × SUPPORT/AGAINST) that sat here is now
                just this ⓘ, which opens the same numbers as a dropdown. Rendered UNCONDITIONALLY,
                like the card it replaces: a hypothesis with no evidence yet still answers "how
                much evidence?" with 0s rather than offering nothing at all. */}
            <div className="drail__card drail__card--info">
              <span className="eyebrow">EVIDENCE</span>
              <InfoPopover title="Evidence" items={evidenceStats(h)} ariaLabel="Evidence breakdown" />
            </div>

          </div>

          {/* anchor button — accent when anchored (the one committed CTA) */}
          {canEdit && (
            <button
              className="btn btn--pill btn--lg btn--accent"
              style={{ width: "100%", justifyContent: "center" }}
              onClick={toggleAnchor}
              disabled={anchorBusy}
            >
              {anchorBusy ? "…" : h.anchored ? (<><Icon name="check" size={14} />Anchored</>) : "Anchor hypothesis"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main export ────────────────────────────────────────────────────────────────
export default function HypothesesView({ iid, data, canEdit = true, onNavigateDetail, initialHypId = null, onOpenHypChange, onInitiativeUpdated, search = "" }) {
  const [hypsData, setHypsData] = useState(null);
  const [evidData, setEvidData] = useState(null);
  const [err, setErr] = useState(null);
  const [hypDetail, setHypDetail] = useState(null);
  const mounted = useRef(true);
  const openedHypRef = useRef(null);   // deep-link: open a hypothesis once (/initiative/:id/validate/:hid)
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Blank to a skeleton ONLY when the initiative changes; keep prior data on an in-place reload so
  // Validate doesn't flash "loading" again and again while the same initiative is open (as new
  // chat/transcript/page signals stream in). Tracks the last-loaded id to decide.
  const loadedIid = useRef(null);
  useEffect(() => {
    let live = true;
    const firstForId = loadedIid.current !== iid;
    if (firstForId) {
      setHypsData(null);
      setEvidData(null);
    }
    setErr(null);
    Promise.all([getHypotheses(iid), getEvidence(iid)])
      .then(([h, e]) => {
        if (live) {
          loadedIid.current = iid;
          setHypsData(h || {});
          setEvidData(e || {});
        }
      })
      .catch((e) => {
        if (live && firstForId) setErr(e.message || "Could not load hypotheses");
      });
    return () => {
      live = false;
    };
  }, [iid]);

  useEffect(() => {
    if (!hypDetail) {
      onNavigateDetail?.(null);
      return undefined;
    }
    const label = hypDetail.human_id || hypDetail.id || 'Hypothesis';
    onNavigateDetail?.({
      trail: [{ label }],
      back: { label: 'All hypotheses', onClick: () => setHypDetail(null) },
    });
    return () => onNavigateDetail?.(null);
  }, [hypDetail?.id, hypDetail?.human_id, onNavigateDetail]);

  // URL deep-link: open a hypothesis from /initiative/:id/validate/:hid once hypotheses have loaded
  // (guarded so it doesn't re-open one the user has since closed).
  useEffect(() => {
    if (!initialHypId || openedHypRef.current === initialHypId) return;
    const h = (hypsData?.hypotheses || []).find((x) => x.id === initialHypId);
    if (h) { setHypDetail(h); openedHypRef.current = initialHypId; }
  }, [initialHypId, hypsData]);
  // Report the open hypothesis UP so the shell keeps /initiative/:id/validate/:hid in the URL.
  useEffect(() => { onOpenHypChange?.(hypDetail?.id || null); }, [hypDetail?.id, onOpenHypChange]);

  if (err) {
    return (
      <div className="fade-in">
        <EmptyState icon="help" title="Could not load hypotheses">
          {err}
        </EmptyState>
      </div>
    );
  }

  if (!hypsData || !evidData) {
    return (
      <div className="col gap3">
        <Skeleton height={28} width="40%" />
        {[...Array(3)].map((_, i) => (
          <Skeleton key={i} height={64} />
        ))}
      </div>
    );
  }

  const hyps = hypsData.hypotheses || [];
  const intro = hypsData.intro || {};
  const validate = data?.validate || {};
  const unrelated = evidData?.uncorrelated?.signals || [];

  if (hypDetail) {
    const currentH = hyps.find((h) => h.id === hypDetail.id) || hypDetail;
    return (
      <div className="fade-in">
        <HypDetail
          h={currentH}
          validate={validate}
          intro={intro}
          iid={iid}
          data={data}
          canEdit={canEdit}
          onHypsUpdate={(fresh) => {
            if (fresh && fresh.hypotheses) setHypsData(fresh);
          }}
          onInitiativeUpdated={onInitiativeUpdated}
        />
      </div>
    );
  }

  return (
    <div className="fade-in">
      <HypList
        hyps={hyps}
        intro={intro}
        onOpen={setHypDetail}
        search={search}
      />
      <UnrelatedSection
        unrelated={unrelated}
        iid={iid}
        canEdit={canEdit}
        onEvidenceMarked={(fresh) => {
          if (fresh && fresh.correlated) {
            setEvidData(fresh);
          }
        }}
      />
    </div>
  );
}
