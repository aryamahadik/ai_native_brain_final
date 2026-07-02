"use client";
// Validate → Hypotheses — re-skinned onto atmos-ui (Path A: data/state/handlers
// UNCHANGED, only presentation swapped). Adopts app3's Validate design language:
// `.hyplist`/`.hyprow` merged hypothesis list, `.ini-conf` confidence, `.detail-grid`
// + `.detail-hero` detail, `.chain` mechanism, `.block-card`/`.block--box` sections,
// the `.ev-block`/`.ev-sec`/`.ev-seg` evidence box, `.corr-item` live correlations,
// `.hcard`/`.sol-why` solution clusters, and a Gauge + `.statgrid` right rail.
// Tools → BrandLogo · files → FileBadge · one accent (orange) = ready confidence /
// current-phase / the anchored CTA. Scoped under `.atmos-ui`.

import { useState, useEffect, useMemo, useRef } from "react";
import {
  getHypotheses,
  getEvidence,
  getInitiativeFile,
  anchorHypothesis,
  removeHypothesis,
  markEvidence,
} from "@/lib/initiativesApi";
import { toast, confirmDialog } from "@/lib/notify";
import {
  Button,
  Chip,
  BrandLogo,
  FileBadge,
  Gauge,
  Icon,
  MergedList,
  DrailCard,
  DrailSection,
  EmptyState,
  Skeleton,
} from "@/components/atmos-ui";
import "./hypotheses.css";

// ── colours (token-driven) ─────────────────────────────────────────────────────
// bands map to design tokens: high=success, medium=warn, low=muted.
const BAND = { high: "var(--success)", medium: "var(--warn)", low: "var(--text-3)" };
const STATUS_BADGE = {
  likely: { label: "Likely", color: "var(--success)" },
  possible: { label: "Possible", color: "var(--warn)" },
  unlikely: { label: "Unlikely", color: "var(--text-3)" },
};
const FACTOR_INFO = {
  "Evidence volume": "Number of signals backing this hypothesis",
  "Source diversity": "Signals from more integrations = higher score",
  "Grounding strength": "NLI entailment score on every extracted fact",
  "Outcome signal": "Failure/success outcomes in the evidence",
  "Internal corroboration": "How many independent signals agree",
  "Graph connectivity": "How tightly the evidence connects in the KG",
};

// ── icons ─────────────────────────────────────────────────────────────────────
const G = {
  back: (
    <path
      d="M19 12H5M11 6l-6 6 6 6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  anchor: (
    <g>
      <circle cx="12" cy="5" r="2.3" />
      <path
        d="M12 7.3V21M5.5 12.5a6.5 6.5 0 0013 0M5.5 12.5H3M18.5 12.5H21"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  ),
  check: (
    <path
      d="M5 12.5l4.2 4.2L19 6.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  spark: (
    <path
      d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"
      strokeLinejoin="round"
    />
  ),
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  chevU: (
    <path d="M18 15l-6-6-6 6" strokeLinecap="round" strokeLinejoin="round" />
  ),
  chevR: (
    <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
  ),
  grid: (
    <path
      d="M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v6H4zM14 15h6v6h-6z"
      strokeLinejoin="round"
    />
  ),
  clock: (
    <path
      d="M12 8v4l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  link: (
    <path
      d="M9 15l6-6M10.5 7l1.2-1.2a3.5 3.5 0 015 5L16.5 12M13.5 17l-1.2 1.2a3.5 3.5 0 01-5-5L8.5 12"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  share: (
    <g>
      <circle cx="18" cy="5" r="2.6" />
      <circle cx="6" cy="12" r="2.6" />
      <circle cx="18" cy="19" r="2.6" />
      <path d="M8.3 10.7l7.4-4.4M8.3 13.3l7.4 4.4" strokeLinecap="round" />
    </g>
  ),
  minus: <path d="M5 12h14" strokeLinecap="round" />,
  trash: (
    <path
      d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 13a1 1 0 001 1h6a1 1 0 001-1l1-13"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  dot: <circle cx="12" cy="12" r="3.2" />,
  unlink: (
    <path
      d="M10 14a4 4 0 005.66 0l3-3a4 4 0 00-5.66-5.66l-1.5 1.5M14 10a4 4 0 00-5.66 0l-3 3a4 4 0 005.66 5.66l1.5-1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg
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

const ATT_TAG = {
  meeting: "MEETING",
  transcript: "TRANSCRIPT",
  message: "MESSAGE",
  statement: "STATEMENT",
  file: "FILE",
  page: "STATEMENT",
};
const ATT_GLYPH = {
  meeting: "🎙️",
  transcript: "🎙️",
  message: "💬",
  statement: "📊",
  file: "📄",
  page: "📃",
};

// Tools/sources → BrandLogo (real colored favicon). Maps our integration slug to
// the brand name BrandLogo's domain map understands (gdrive → google drive).
const BRAND_NAME = { gdrive: "google drive" };
function Logo({ slug, name, size = 18 }) {
  return <BrandLogo name={BRAND_NAME[slug] || slug || name || "?"} size={size} />;
}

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
    label: sig.label,
    by: sig.by?.name || "Atmos",
    when: relT(sig.time),
    summary: sig.summary || sig.why || "",
    target_hid: sig.target_hid,
    fits_hypothesis: sig.fits_hypothesis,
    source: sig.source,
    _sig: sig,
  };
}

function attLead(att) {
  if (att.type === "file") {
    const ext = (att.label.split(".").pop() || "txt").toLowerCase();
    return <FileBadge ext={ext} size={22} />;
  }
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
  if (slug && att.by === "Atmos") return <Logo slug={slug} name={att.label} size={22} />;
  return (
    <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>
      {ATT_GLYPH[att.type] || "💬"}
    </span>
  );
}

function AttDetail({ att, pair, iid, onClose }) {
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

  return (
    <div className="att-detail">
      <div className="row between gap2" style={{ marginBottom: 10 }}>
        <span className="metric__label">{ATT_TAG[att.type] || "EVIDENCE"}</span>
        <Button variant="ghost" size="sm" icon="x" onClick={onClose}>
          Close
        </Button>
      </div>
      {att.type === "message" && (
        <div className="att-bubble">
          <div className="att-bubble__head">
            <span className="strong">{att.by}</span>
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
            <span>{pair?.src || att.source || "Initiative evidence"}</span>
          </div>
          <div className="att-state__row">
            <span className="att-state__k">Observed</span>
            <span className="num">
              {att.when}
              {pair?.records ? ` · across ${pair.records} records` : ""}
            </span>
          </div>
        </div>
      )}
      {loading && (
        <p className="faint" style={{ fontSize: "var(--t-xs)", marginTop: 10 }}>
          Loading full content…
        </p>
      )}
      {!loading && file?.blocks?.length > 0 && (
        <div className="col gap2" style={{ marginTop: 10 }}>
          {file.blocks.slice(0, 6).map((b, i) =>
            b?.text ? (
              <p
                key={i}
                style={{
                  fontSize: "var(--t-sm)",
                  lineHeight: 1.55,
                  color: "var(--text-2)",
                  margin: 0,
                }}
              >
                {b.text}
              </p>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}

function AttRow({ att, onOpen }) {
  return (
    <div className="att-row" role="button" tabIndex={0} onClick={() => onOpen(att)}>
      <span className="att-row__lead">{attLead(att)}</span>
      <span className="att-row__t">{att.label}</span>
      <span className="att-row__tag">{ATT_TAG[att.type] || "EVIDENCE"}</span>
      <span className="att-row__by">
        {att.by === "Atmos" ? `Atmos · ${att.when}` : `${att.by} · ${att.when}`}
      </span>
      <span className="att-row__go" aria-hidden="true">
        <Icon name="chevRight" size={13} />
      </span>
    </div>
  );
}

// ── ConfGauge — atmos Gauge (half-gauge confidence dial). value is R/10. ────────
function ConfGauge({ value, color, base, boost, threshold }) {
  const p = Math.max(0, Math.min(1, (value || 0) / 10));
  return (
    <div style={{ textAlign: "center" }}>
      <span className="eyebrow">CONFIDENCE</span>
      <Gauge
        value={p}
        size={150}
        stroke={9}
        label="R / 10"
        display={(value || 0).toFixed(1)}
        color={color}
      />
      {(base != null || threshold != null) && (
        <div className="faint" style={{ fontSize: "var(--t-xs)", marginTop: 2 }}>
          {base != null && boost != null
            ? `base ${base} + boost ${boost}`
            : base != null
              ? `base ${base}`
              : ""}
          {threshold != null ? ` · threshold ${threshold}` : ""}
        </div>
      )}
    </div>
  );
}

// ── FactorBar — one confidence factor row (app3 rlink + .bar treatment) ─────────
function FactorBar({ label, score, max }) {
  const pct = max ? Math.round((score / max) * 100) : 0;
  const fill = pct >= 70 ? "var(--accent)" : pct >= 40 ? "var(--warn)" : "var(--fill-2)";
  return (
    <div className="rlink" style={{ margin: "9px -4px 0", padding: "5px 4px" }}>
      <div
        className="row between"
        style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", marginBottom: 3 }}
      >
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

// ── Investigation evidence (correlation-style cards) ─────────────────────────
function InvEvidenceRow({ item, onOpen, active }) {
  const slug = item.integration_slug || item.integration;
  const tag =
    item.source === "telemetry"
      ? "TELEMETRY"
      : (item.stream || "FACT").toUpperCase().slice(0, 12);
  return (
    <div className="att-row" role="button" tabIndex={0} onClick={() => onOpen(item)}>
      <span className="att-row__lead">
        {slug ? (
          <Logo slug={slug} name={item.integration || item.label} size={22} />
        ) : (
          <span className="ent-code">[{item.ref}]</span>
        )}
      </span>
      <span className="att-row__t">{item.label || item.claim}</span>
      <span className="att-row__tag">{tag}</span>
      <span className="att-row__by">
        {item.integration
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

function InvEvidenceDetail({ item, onClose }) {
  if (!item) return null;
  const slug = item.integration_slug || item.integration;
  return (
    <div className="att-detail">
      <div className="row between gap2">
        <span className="row gap2" style={{ alignItems: "center" }}>
          <span className="ent-code">[{item.ref}]</span>
          {slug && <Logo slug={slug} name={item.integration} size={18} />}
        </span>
        <Button variant="ghost" size="sm" icon="x" onClick={onClose}>
          Close
        </Button>
      </div>
      <p
        style={{
          fontSize: "var(--t-sm)",
          lineHeight: 1.55,
          color: "var(--text)",
          margin: 0,
        }}
      >
        {item.claim}
      </p>
      {(item.integration || item.time) && (
        <div
          className="row gap3"
          style={{ fontFamily: "var(--mono)", fontSize: "var(--t-xs)", color: "var(--text-3)" }}
        >
          {item.integration && (
            <span>
              {item.integration}
              {item.stream ? ` / ${item.stream}` : ""}
            </span>
          )}
          {item.time && <span>{relT(item.time)}</span>}
        </div>
      )}
    </div>
  );
}

// ── EVIDENCE — one collapsible block. Two subsections (Pre-/Post-initiative), each a flat row
// list filtered by a Supporting-evidence/Counter-evidence toggle (target design: a single visible
// list per tab, not stacked expand/collapse cards). Investigation rows reuse InvEvidenceRow/
// InvEvidenceDetail; post-initiative rows reuse AttRow/AttDetail via sigToAttached — same click-a-
// row-to-open-detail interaction as the rest of this page, just laid out flat. ──────────────────
const POST_SRC_LABEL = { chat: "Chat", transcript: "Meeting", page: "Page", file: "File" };

function InvEvidenceRowList({ items }) {
  const [openItem, setOpenItem] = useState(null);
  if (!items.length)
    return (
      <p className="faint" style={{ fontSize: "var(--t-xs)" }}>
        None linked yet.
      </p>
    );
  return openItem ? (
    <InvEvidenceDetail item={openItem} onClose={() => setOpenItem(null)} />
  ) : (
    <div>
      {items.map((it) => (
        <InvEvidenceRow key={it.ref} item={it} active={false} onOpen={setOpenItem} />
      ))}
    </div>
  );
}

function PostEvidenceRowList({ items, iid }) {
  const [openItem, setOpenItem] = useState(null);
  // hooks run unconditionally (Rules of Hooks) — items can go non-empty → empty across a re-render
  // of this SAME mounted list, so useMemo must sit before any early return.
  const attached = useMemo(() => items.map(sigToAttached), [items]);
  if (!attached.length)
    return (
      <p className="faint" style={{ fontSize: "var(--t-xs)" }}>
        None linked yet.
      </p>
    );
  return openItem ? (
    <AttDetail
      att={openItem}
      pair={{ src: POST_SRC_LABEL[openItem.source] }}
      iid={iid}
      onClose={() => setOpenItem(null)}
    />
  ) : (
    <div>
      {attached.map((a) => (
        <AttRow key={a.id} att={a} onOpen={setOpenItem} />
      ))}
    </div>
  );
}

// One phase subsection ("Pre-initiative evidence" / "Post-initiative evidence"): a label + subtitle,
// a Supporting/Counter toggle with a count pill per tab, and the active tab's flat row list below.
function EvidenceRowSection({ label, sub, forItems, againstItems, RowList, rowListProps = {}, emptyWord }) {
  const hasAny = forItems.length > 0 || againstItems.length > 0;
  const [tab, setTab] = useState(forItems.length ? "for" : "against");
  if (!hasAny) {
    return (
      <div className="ev-sec">
        <div className="ev-sec__head">
          <span className="eyebrow">{label}</span>
          <span className="ev-sec__sub">{sub}</span>
        </div>
        <p className="ev-note">No {emptyWord} signals map to this hypothesis yet.</p>
      </div>
    );
  }
  const active = tab === "against" ? againstItems : forItems;
  return (
    <div className="ev-sec">
      <div className="ev-sec__head">
        <span className="eyebrow">{label}</span>
        <span className="ev-sec__sub">{sub}</span>
        <span className="grow" />
        <span className="seg seg--box ev-seg">
          <button
            type="button"
            className={`seg__item${tab === "for" ? " seg__item--active" : ""}`}
            onClick={() => setTab("for")}
          >
            Supporting evidence<span className="ev-seg__n">{forItems.length}</span>
          </button>
          <button
            type="button"
            className={`seg__item${tab === "against" ? " seg__item--active" : ""}`}
            onClick={() => setTab("against")}
          >
            Counter-evidence<span className="ev-seg__n">{againstItems.length}</span>
          </button>
        </span>
      </div>
      <RowList key={tab} items={active} {...rowListProps} />
    </div>
  );
}

function EvidenceBlock({ h, iid }) {
  const [open, setOpen] = useState(true);
  const invFor = h.investigation_evidence_for || [];
  const invAgainst = h.investigation_evidence_against || [];
  const postFor = h.post_evidence_for || [];
  const postAgainst = h.post_evidence_against || [];
  const total = invFor.length + invAgainst.length + postFor.length + postAgainst.length;
  if (!total) return null;

  return (
    <div className="block block--box ev-block">
      <div
        className="block__head ev-block__head"
        role="button"
        tabIndex={0}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="eyebrow">EVIDENCE</span>
        <span className="grow" />
        <Chip mono>{total} LINKED</Chip>
        <span className={`ev-block__chev${open ? " open" : ""}`} aria-hidden="true">
          <Icon name="chevDown" size={16} />
        </span>
      </div>
      {open && (
        <div className="ev-block__body">
          <EvidenceRowSection
            label="PRE-INITIATIVE EVIDENCE"
            sub="captured before the initiative existed"
            forItems={invFor}
            againstItems={invAgainst}
            RowList={InvEvidenceRowList}
            emptyWord="pre-initiative"
          />
          <EvidenceRowSection
            label="POST-INITIATIVE EVIDENCE"
            sub="captured after the initiative was created"
            forItems={postFor}
            againstItems={postAgainst}
            RowList={PostEvidenceRowList}
            rowListProps={{ iid }}
            emptyWord="post-initiative"
          />
          <p className="ev-note">
            A signal can back more than one hypothesis — those are tagged{" "}
            <b className="strong">SHARED</b>. Unlinking recomputes confidence.
          </p>
        </div>
      )}
    </div>
  );
}

function CausalChainSection({ steps, fallback }) {
  if (!steps?.length && !fallback) return null;
  const chain = steps?.length ? steps : [fallback].filter(Boolean);
  return (
    <div className="block--box">
      <div className="block__head">
        <span className="eyebrow">CAUSAL CHAIN</span>
      </div>
      <p
        className="faint"
        style={{ fontSize: "var(--t-xs)", margin: "-4px 0 12px", lineHeight: 1.5 }}
      >
        Because this happened → we believe this follows → this is what we think is going on.
      </p>
      <div className="chain">
        {chain.map((step, i) => (
          <span key={i} className="row" style={{ alignItems: "center", gap: 2 }}>
            {i > 0 && (
              <span className="chain__arrow" aria-hidden="true">
                <Icon name="arrowR" size={13} />
              </span>
            )}
            <span className="chain__node">{step}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function UnrelatedSection({ unrelated, iid, onEvidenceMarked }) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [marking, setMarking] = useState(null);
  const [localMarked, setLocalMarked] = useState({});

  if (!unrelated || unrelated.length === 0) return null;

  const SRC_GLYPH = { transcript: '🎙️', file: '📄', page: '📃' };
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
    <div className="block" style={{ marginTop: 8 }}>
      <div
        className="hyprow"
        role="button"
        tabIndex={0}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{ border: "1px solid var(--hairline)", borderRadius: "var(--r)", background: "var(--bg-elev)" }}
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
        <span className="hyprow__chev" aria-hidden="true">
          <Icon name={open ? "arrowUp" : "chevDown"} size={16} />
        </span>
      </div>

      {open && (
        <div className="col gap2" style={{ marginTop: 12 }}>
          <p className="faint" style={{ fontSize: "var(--t-xs)", margin: 0 }}>
            These signals scored below the hypothesis threshold. Mark one as evidence to route it
            into hypothesis scoring.
          </p>
          {unrelated.map((sig) => {
            const isExp = expandedId === sig.id;
            const glyph = SRC_GLYPH[sig.source] || '💬';
            const label = SRC_LABEL[sig.source] || 'Chat';
            const score = typeof sig.relation_score === 'number' ? sig.relation_score : null;
            const band = score == null ? 'var(--text-3)' : score >= 8 ? 'var(--success)' : score >= 5 ? 'var(--warn)' : 'var(--text-3)';
            const isMarked = localMarked[sig.id] || sig.marked;
            return (
              <div key={sig.id} className={`corr-item${isExp ? ' open' : ''}`}>
                <div className="corr-item__head">
                  <span
                    className="corr-item__l"
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedId(isExp ? null : sig.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <span className="corr-item__pair">
                      <span aria-hidden="true">{glyph}</span>
                      <span className="strong">{sig.label}</span>
                    </span>
                  </span>
                  <span className="corr-item__r">
                    {score != null && (
                      <span className="mono" style={{ fontSize: 'var(--t-xs)' }}>
                        R <span style={{ color: band }}>{score.toFixed(1)}</span>
                      </span>
                    )}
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
                    <span
                      className="corr-item__exp"
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedId(isExp ? null : sig.id)}
                      aria-hidden="true"
                      style={{ cursor: 'pointer' }}
                    >
                      <Icon name="chevDown" size={14} />
                    </span>
                  </span>
                </div>

                {isExp && (
                  <div className="corr-item__att" style={{ display: 'block' }}>
                    {sig.summary && (
                      <p
                        style={{
                          fontSize: 'var(--t-sm)',
                          lineHeight: 1.55,
                          color: 'var(--text-2)',
                          margin: '6px 0 0',
                        }}
                      >
                        {sig.summary}
                      </p>
                    )}
                    <div className="row gap5 wrap" style={{ marginTop: 10, alignItems: 'flex-start' }}>
                      <div className="col gap1" style={{ minWidth: 180 }}>
                        <span className="metric__label">SIGNAL DETAIL</span>
                        <div className="status" style={{ marginTop: 3 }}>
                          <span className="dot" /> {label}
                          {sig.by?.name ? ` · ${sig.by.name}` : ''}
                        </div>
                        {sig.time && (
                          <div className="status">
                            <span className="dot" /> Last seen {relT(sig.time)}
                          </div>
                        )}
                      </div>
                      {score != null && (
                        <div className="col gap1" style={{ minWidth: 180, flex: 1 }}>
                          <span className="metric__label">COVERAGE</span>
                          <p
                            style={{
                              fontSize: 'var(--t-sm)',
                              lineHeight: 1.5,
                              color: 'var(--text-2)',
                              margin: '3px 0 0',
                            }}
                          >
                            GLM relationship score {score.toFixed(1)}/10 — grounded in signal text vs
                            problem &amp; hypotheses.
                          </p>
                        </div>
                      )}
                    </div>
                    {sig.why && (
                      <div className="col gap1" style={{ marginTop: 10 }}>
                        <span className="metric__label">WHY IT MAY RELATE</span>
                        <p
                          style={{
                            fontSize: 'var(--t-sm)',
                            lineHeight: 1.5,
                            color: 'var(--text-2)',
                            margin: '3px 0 0',
                          }}
                        >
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
  onUnlink,
  unlinking,
  iid,
  sharedCount = 0,
}) {
  const [openAtt, setOpenAtt] = useState(null);
  const score =
    typeof sig.relation_score === "number" ? sig.relation_score : null;
  const band =
    score == null
      ? "var(--text-3)"
      : score >= 8
        ? "var(--success)"
        : score >= 5
          ? "var(--warn)"
          : "var(--text-3)";
  const verdict =
    score == null
      ? null
      : score >= 8
        ? "Strong relationship · safe to anchor"
        : score >= 5
          ? "Moderate relationship · corroborate before anchoring"
          : "Weak signal · directional only";
  const srcIcon =
    { page: "📃", file: "📄", transcript: "🎙️" }[sig.source] || "💬";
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

  return (
    <div className={`corr-item${open ? " open" : ""}`}>
      {/* collapsed header row */}
      <div className="corr-item__head">
        <span className="corr-item__exp" aria-hidden="true">
          <Icon name="chevDown" size={14} />
        </span>
        <span
          className="corr-item__l"
          role="button"
          tabIndex={0}
          onClick={onToggle}
          aria-expanded={open}
          style={{ cursor: "pointer" }}
        >
          <span className="corr-item__pair">
            <span className="strong">
              <span aria-hidden="true">{srcIcon}</span> {sig.label}
            </span>
            <span className="corr-item__link" aria-hidden="true">
              <Icon name="link" size={12} />
            </span>
            <span className="faint">{target}</span>
            {sharedCount > 1 && (
              <span
                className="corr-item__shared"
                title={`Also linked to ${sharedCount - 1} other hypothesis(es)`}
              >
                <span className="dot dot--info" /> SHARED ×{sharedCount}
              </span>
            )}
          </span>
          <span className="corr-item__meta">
            <span className="pill-flag pill-flag--accent">LIVE</span>
            {recordCount > 0 && <> · {recordCount} records</>}
            {attached.length > 0 && <> · {attached.length} attached</>}
            {sig.by?.name && (
              <>
                {" "}
                · {srcLabel} · {sig.by.name}
              </>
            )}
            {!recordCount && !attached.length && !sig.by?.name && <> · {srcLabel}</>}
          </span>
        </span>
        <span className="corr-item__r">
          {score != null && (
            <span className="mono" style={{ fontSize: "var(--t-xs)" }}>
              R <span style={{ color: band }}>{score.toFixed(1)}</span>
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon="link"
            onClick={(e) => {
              e.stopPropagation();
              onUnlink();
            }}
            disabled={unlinking}
            title="Unlink from this hypothesis"
          >
            {unlinking ? "…" : "Unlink"}
          </Button>
        </span>
      </div>

      {/* expanded body */}
      {open && (
        <div className="corr-item__att" style={{ display: "block" }}>
          {sig.why && (
            <div className="col gap1" style={{ paddingTop: 8 }}>
              <span className="metric__label">HOW THEY RELATE</span>
              <p
                style={{
                  fontSize: "var(--t-sm)",
                  lineHeight: 1.55,
                  color: "var(--text-2)",
                  margin: "3px 0 0",
                }}
              >
                {sig.why}
              </p>
            </div>
          )}
          <div className="row gap5 wrap" style={{ marginTop: 10, alignItems: "flex-start" }}>
            {sig.hypothesis_impact && (
              <div className="col gap1" style={{ minWidth: 180 }}>
                <span className="metric__label">MECHANISM</span>
                <div className="strong" style={{ fontSize: "var(--t-sm)", marginTop: 3 }}>
                  {sig.hypothesis_impact}
                </div>
              </div>
            )}
            <div className="col gap1" style={{ minWidth: 180, flex: 1 }}>
              <span className="metric__label">SIGNAL DETAIL</span>
              <div className="status" style={{ marginTop: 3 }}>
                <span className="dot" /> {srcLabel}
                {sig.by?.name ? ` · ${sig.by.name}` : ""}
              </div>
              {sig.time && (
                <div className="status">
                  <span className="dot" /> Last updated {relT(sig.time)}
                </div>
              )}
            </div>
          </div>
          {score != null && (
            <div className="col gap1" style={{ marginTop: 10 }}>
              <span className="metric__label">COVERAGE</span>
              <p
                style={{
                  fontSize: "var(--t-sm)",
                  lineHeight: 1.5,
                  color: "var(--text-2)",
                  margin: "3px 0 0",
                }}
              >
                GLM relationship score {score.toFixed(1)}/10 — grounded in the signal text vs the
                problem &amp; hypotheses, not inferred.
              </p>
            </div>
          )}
          {verdict && (
            <div
              className="status"
              style={{
                marginTop: 10,
                gap: 6,
                color: band,
                fontSize: "var(--t-xs)",
                fontWeight: 500,
              }}
            >
              <Icon name="check" size={13} /> {verdict}
            </div>
          )}
          {attached.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="corr-item__atth">
                <span className="metric__label">ATTACHED EVIDENCE · {attached.length}</span>
                <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
                  messages, transcripts &amp; statements — click any to open
                </span>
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
function HypList({ hyps, corsById, intro, onOpen }) {
  const anchored = hyps.filter((h) => h.anchored).length;
  // confidence band → app3 confidence class (ready ≥.7 = accent, low <.5 = muted)
  const confCls = (c) => (c >= 0.7 ? "ini-conf__n--ready" : c < 0.5 ? "ini-conf__n--low" : "");
  return (
    <div className="fade-in">
      <div className="block__head iv-vh-list-hdr">
        <h3 style={{ fontSize: "var(--t-subtitle)" }}>Hypotheses</h3>
        {hyps.length > 0 && <span className="tab__count">{hyps.length}</span>}
        <span className="grow" />
        {anchored > 0 && (
          <span className="faint" style={{ fontSize: "var(--t-xs)", marginRight: 8 }}>
            {anchored} anchored
          </span>
        )}
        <div className="iv-vh-list-actions">
          <Button size="sm" icon="share" onClick={() => toast("Signal graph coming soon")}>
            Signal graph
          </Button>
          <Button size="sm" icon="plus" onClick={() => toast("Add a hypothesis")}>
            Add
          </Button>
        </div>
      </div>
      <p className="faint" style={{ fontSize: "var(--t-xs)", margin: "-4px 0 14px" }}>
        Each hypothesis is a possible cause. Open one to see the signals that support or
        contradict it.
      </p>

      {hyps.length === 0 ? (
        <EmptyState icon="spark" title="No hypotheses yet">
          Run a &quot;why&quot; investigation in chat and generate this initiative from the results
          to populate hypotheses.
        </EmptyState>
      ) : (
        <MergedList className="hyplist">
          {hyps.map((h, i) => {
            const band = BAND[h.band] || BAND.low;
            const rScore = (h.confidence_pct || 0) / 10;
            const pct = h.confidence_pct || 0;
            const conf = pct / 100;
            const cors = corsById[h.human_id] || corsById[h.id] || [];
            const invForLen = h.investigation_evidence_for?.length;
            const invAgainstLen = h.investigation_evidence_against?.length;
            const invSup =
              invForLen != null ? invForLen : (h.evidence_count ?? 0);
            const invCtr =
              invAgainstLen != null ? invAgainstLen : (h.counter_count ?? 0);
            const liveCount = cors.length;
            const supCount =
              invSup > 0 || invCtr > 0
                ? invSup
                : cors.filter(
                    (c) =>
                      !String(c.hypothesis_impact || "")
                        .toLowerCase()
                        .startsWith("weak"),
                  ).length;
            const ctrCount =
              invSup > 0 || invCtr > 0
                ? invCtr
                : cors.filter((c) =>
                    String(c.hypothesis_impact || "")
                      .toLowerCase()
                      .startsWith("weak"),
                  ).length;
            return (
              <div
                key={h.id}
                className="hyprow"
                role="button"
                tabIndex={0}
                onClick={() => onOpen(h)}
              >
                <span className="hyprow__rank">
                  {h.anchored ? <Ic k="anchor" size={15} /> : `H${i + 1}`}
                </span>
                <div className="hyprow__main">
                  <div className="hyprow__t">{h.statement}</div>
                  <div className="hyprow__m">
                    <span className="ent-code">{h.human_id || h.id}</span>
                    {h.anchored && (
                      <Chip accent mono>
                        ANCHORED
                      </Chip>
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
                      </>
                    )}
                  </div>
                </div>
                <div className="hyprow__bar">
                  <span className="metric__label" style={{ display: "block", marginBottom: 3 }}>
                    confidence
                  </span>
                  <div className="bar">
                    <div
                      className="bar__fill"
                      style={{ width: `${pct}%`, background: band }}
                    />
                  </div>
                </div>
                <div className="hyprow__score">
                  <span className={`ini-conf__n ${confCls(conf)}`} style={{ fontSize: 20 }}>
                    {conf.toFixed(2)}
                  </span>
                  <span className="metric__label">R {rScore.toFixed(1)}</span>
                </div>
                <span className="hyprow__chev" aria-hidden="true">
                  <Icon name="chevRight" size={16} />
                </span>
              </div>
            );
          })}
        </MergedList>
      )}
    </div>
  );
}

// ── HypDetail — full hypothesis detail with embedded correlations ──────────────
function HypDetail({
  h,
  hyps,
  cors,
  corsById,
  validate,
  intro,
  iid,
  onBack,
  onHypsUpdate,
}) {
  const [openCorId, setOpenCorId] = useState(null);
  const [unlinking, setUnlinking] = useState(null);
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
  const statusBadge = STATUS_BADGE[h.status] || STATUS_BADGE.possible;
  const factors = validate?.confidence?.factors || [];
  const threshold = validate?.confidence?.threshold || intro?.threshold;

  const invFor = h.investigation_evidence_for || [];
  const invAgainst = h.investigation_evidence_against || [];
  const invSup = invFor.length;
  const invCtr = invAgainst.length;

  // Live correlations — chat, transcripts, pages tagged after initiative creation
  const isCounter = (c) => {
    const hi = String(c.hypothesis_impact || "").toLowerCase();
    return (
      hi.startsWith("weak") ||
      hi.includes("counter") ||
      hi.includes("against") ||
      hi.includes("contradicts")
    );
  };
  const signalSupporting = cors.filter((c) => !isCounter(c));
  const signalCounter = cors.filter((c) => isCounter(c));

  const supporting = signalSupporting;
  const counter = signalCounter;

  // anchor toggle
  const toggleAnchor = async () => {
    if (anchorBusy) return;
    setAnchorBusy(true);
    const next = !h.anchored;
    try {
      const res = await anchorHypothesis(iid, h.id, next);
      if (mounted.current && res) onHypsUpdate(res);
    } catch (e) {
      if (mounted.current)
        toast(e.message || "Could not update anchor", { tone: "error" });
    } finally {
      if (mounted.current) setAnchorBusy(false);
    }
  };

  // unlink a correlation from this hypothesis
  const unlink = async (sig) => {
    if (unlinking) return;
    setUnlinking(sig.id);
    try {
      await markEvidence(iid, sig.id, false);
      toast("Signal unlinked from this hypothesis.");
    } catch (e) {
      if (mounted.current)
        toast(e.message || "Could not unlink", { tone: "error" });
    } finally {
      if (mounted.current) setUnlinking(null);
    }
  };

  // mechanism chain (from h.mechanism field if set, else try to derive from statement)
  const mechanismSteps = h.mechanism
    ? h.mechanism
        .split(/\s*(?:→|\->|>)+\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
    : null;

  // one accent: an anchored hypothesis (the PM's committed cause) is the primary CTA.
  const anchorReady = h.anchored;
  return (
    <div className="fade-in">
      {/* back nav */}
      <Button
        variant="ghost"
        size="sm"
        icon="chevLeft"
        onClick={onBack}
        style={{ marginBottom: 14, paddingLeft: 6 }}
      >
        All hypotheses
      </Button>

      <div className="detail-grid">
        {/* ── LEFT main ── */}
        <div className="col" style={{ gap: 0 }}>
          {/* hypothesis header */}
          <div className="detail-hero">
            <div className="row gap2 wrap" style={{ marginBottom: 11 }}>
              <Chip mono className="ent-chip">
                {h.human_id || h.id}
              </Chip>
              <Chip
                mono
                style={{ color: statusBadge.color, borderColor: statusBadge.color }}
              >
                <span className="dot" style={{ background: statusBadge.color }} />
                {statusBadge.label.toUpperCase()}
              </Chip>
              {h.anchored && (
                <Chip accent mono>
                  <Ic k="anchor" size={11} /> ANCHORED
                </Chip>
              )}
              {h.origin === "investigation" && <Chip mono>FROM INVESTIGATION</Chip>}
            </div>
            <h2 style={{ fontSize: 23, lineHeight: 1.3 }}>{h.statement}</h2>
          </div>

          <div className="block-card">
            {/* PROPOSED MECHANISM — shown when h.mechanism is available */}
            {mechanismSteps && mechanismSteps.length > 1 && (
              <div className="block--box">
                <div className="block__head">
                  <span className="eyebrow">PROPOSED MECHANISM</span>
                </div>
                <div className="chain">
                  {mechanismSteps.map((step, i) => (
                    <span key={i} className="row" style={{ alignItems: "center", gap: 2 }}>
                      {i > 0 && (
                        <span className="chain__arrow" aria-hidden="true">
                          <Icon name="arrowR" size={13} />
                        </span>
                      )}
                      <span className="chain__node">{step}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* CAUSAL CHAIN — investigation reasoning */}
            <CausalChainSection
              steps={h.causal_chain}
              fallback={h.rationale || h.investigation_relates}
            />

            {/* EVIDENCE — one collapsible block, Pre-/Post-initiative each with a
                Supporting/Counter toggle over a flat row list. */}
            <EvidenceBlock h={h} iid={iid} />

            {/* LIVE CORRELATIONS — post-create signals */}
            <div className="block--box">
              <div className="block__head">
                <span className="eyebrow">LIVE CORRELATIONS</span>
              </div>
              <p
                className="faint"
                style={{ fontSize: "var(--t-xs)", margin: "-4px 0 10px", lineHeight: 1.5 }}
              >
                Chat messages, meeting transcripts, and tagged pages scored after this initiative
                was created.
              </p>
              <div className="metric__label" style={{ marginBottom: 10 }}>
                {supporting.length} proposed solution
                {supporting.length !== 1 ? "s" : ""}
              </div>
              {supporting.length === 0 ? (
                <p className="faint" style={{ fontSize: "var(--t-xs)", lineHeight: 1.5 }}>
                  No live signals are linked yet. Tag chat or attach transcripts — as they score
                  they appear here with attached evidence.
                </p>
              ) : (
                <div className="col gap2">
                  {supporting.map((item) => (
                    <CorCard
                      key={item.id}
                      sig={item}
                      open={openCorId === item.id}
                      onToggle={() =>
                        setOpenCorId(openCorId === item.id ? null : item.id)
                      }
                      onUnlink={() => unlink(item)}
                      unlinking={unlinking === item.id}
                      iid={iid}
                      sharedCount={sharedHypCount(item.id, hyps, corsById)}
                    />
                  ))}
                </div>
              )}
              {cors.length > 0 && (
                <p className="ev-note" style={{ marginTop: 12 }}>
                  A live signal can back more than one hypothesis — those are tagged{" "}
                  <b className="strong">SHARED</b>. Unlinking recomputes confidence.
                </p>
              )}
            </div>

            {/* LIVE COUNTER-SIGNALS */}
            {counter.length > 0 && (
              <div className="block--box">
                <div className="block__head">
                  <span className="eyebrow">LIVE COUNTER-SIGNALS</span>
                </div>
                <div className="metric__label" style={{ marginBottom: 10 }}>
                  {counter.length} signal{counter.length !== 1 ? "s" : ""}
                </div>
                <div className="col gap2">
                  {counter.map((item) => (
                    <CorCard
                      key={item.id}
                      sig={item}
                      open={openCorId === item.id}
                      onToggle={() =>
                        setOpenCorId(openCorId === item.id ? null : item.id)
                      }
                      onUnlink={() => unlink(item)}
                      unlinking={unlinking === item.id}
                      iid={iid}
                      sharedCount={sharedHypCount(item.id, hyps, corsById)}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* SOLUTION ALIGNMENT — solution/task clusters aligned to this hypothesis */}
            {(h.solution_clusters || []).length > 0 && (
              <div className="block--box">
                <div className="block__head">
                  <span className="eyebrow">SOLUTION CLUSTERS (LIVE)</span>
                </div>
                <div className="metric__label" style={{ marginBottom: 10 }}>
                  {h.solution_clusters.length} cluster
                  {h.solution_clusters.length !== 1 ? "s" : ""} from live signals
                </div>
                <div className="col gap2">
                  {h.solution_clusters.map((sc) => (
                    <div key={sc.cluster_id} className="hcard">
                      <div className="row between gap2">
                        <span className="hcard__t" style={{ fontSize: "var(--t-sm)" }}>
                          {sc.statement}
                        </span>
                        <span className="status">
                          <span className={`dot${sc.is_new ? " dot--accent" : " dot--success"}`} />
                          {sc.is_new ? "creates new" : "aligns"}
                        </span>
                      </div>
                      {sc.count > 0 && (
                        <div className="metric__label">
                          EFFORT M · {sc.count} SIGNAL{sc.count !== 1 ? "S" : ""}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── RIGHT rail ── */}
        <DrailCard>
          {/* confidence gauge */}
          <DrailSection>
            <ConfGauge
              value={rScore}
              color={band}
              base={h.confidence_base_pct}
              boost={h.confidence_boost}
              threshold={threshold}
            />
          </DrailSection>

          {/* confidence factors */}
          {factors.length > 0 && (
            <DrailSection>
              <span className="eyebrow">CONFIDENCE FACTORS</span>
              <div>
                {factors.map((f, i) => (
                  <FactorBar key={i} label={f.label} score={f.score} max={f.max} />
                ))}
              </div>
            </DrailSection>
          )}

          {/* evidence stats 2×2 grid */}
          <DrailSection>
            <span className="eyebrow">EVIDENCE</span>
            <div className="statgrid">
              <div className="col gap1">
                <span className="metric__label">INVEST · SUPPORT</span>
                <span className="metric__value" style={{ fontSize: 23 }}>
                  {invSup}
                </span>
              </div>
              <div className="col gap1">
                <span className="metric__label">INVEST · AGAINST</span>
                <span className="metric__value" style={{ fontSize: 23 }}>
                  {invCtr}
                </span>
              </div>
              <div className="col gap1">
                <span className="metric__label">LIVE · SUPPORT</span>
                <span className="metric__value" style={{ fontSize: 23 }}>
                  {supporting.length}
                </span>
              </div>
              <div className="col gap1">
                <span className="metric__label">LIVE · AGAINST</span>
                <span className="metric__value" style={{ fontSize: 23 }}>
                  {counter.length}
                </span>
              </div>
            </div>
          </DrailSection>

          {/* anchor button — accent when anchored (the one committed CTA) */}
          <Button
            variant={anchorReady ? "accent" : "primary"}
            size="lg"
            pill
            icon={h.anchored ? "check" : "target"}
            onClick={toggleAnchor}
            disabled={anchorBusy}
            style={{ width: "100%", justifyContent: "center" }}
          >
            {anchorBusy ? "…" : h.anchored ? "Anchored" : "Anchor hypothesis"}
          </Button>
        </DrailCard>
      </div>
    </div>
  );
}

// ── Main export ────────────────────────────────────────────────────────────────
export default function HypothesesView({ iid, data }) {
  const [hypsData, setHypsData] = useState(null);
  const [evidData, setEvidData] = useState(null);
  const [err, setErr] = useState(null);
  const [hypDetail, setHypDetail] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    setHypsData(null);
    setEvidData(null);
    setErr(null);
    Promise.all([getHypotheses(iid), getEvidence(iid)])
      .then(([h, e]) => {
        if (live) {
          setHypsData(h || {});
          setEvidData(e || {});
        }
      })
      .catch((e) => {
        if (live) setErr(e.message || "Could not load hypotheses");
      });
    return () => {
      live = false;
    };
  }, [iid]);

  // Group correlated signals by target_hid → {hid: [sig, ...]}
  const corsById = useMemo(() => {
    const sigs = evidData?.correlated?.signals || [];
    return sigs.reduce((map, s) => {
      const key = s.target_hid || "__none__";
      if (!map[key]) map[key] = [];
      map[key].push(s);
      return map;
    }, {});
  }, [evidData]);

  if (err) {
    return (
      <div className="atmos-ui iv-hyp">
        <EmptyState icon="help" title="Could not load hypotheses">
          {err}
        </EmptyState>
      </div>
    );
  }

  if (!hypsData || !evidData) {
    return (
      <div className="atmos-ui iv-hyp">
        <Skeleton height={28} width="40%" style={{ marginBottom: 16 }} />
        {[...Array(3)].map((_, i) => (
          <Skeleton key={i} height={64} style={{ marginBottom: 10 }} />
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
    const cors = corsById[currentH.human_id] || corsById[currentH.id] || [];
    return (
      <div className="atmos-ui iv-hyp">
        <HypDetail
          h={currentH}
          hyps={hyps}
          cors={cors}
          corsById={corsById}
          validate={validate}
          intro={intro}
          iid={iid}
          onBack={() => setHypDetail(null)}
          onHypsUpdate={(fresh) => {
            if (fresh && fresh.hypotheses) setHypsData(fresh);
          }}
        />
      </div>
    );
  }

  return (
    <div className="atmos-ui iv-hyp">
      <HypList
        hyps={hyps}
        corsById={corsById}
        intro={intro}
        onOpen={setHypDetail}
      />
      <UnrelatedSection
        unrelated={unrelated}
        iid={iid}
        onEvidenceMarked={(fresh) => {
          if (fresh && fresh.correlated) {
            setEvidData(fresh);
          }
        }}
      />
    </div>
  );
}
