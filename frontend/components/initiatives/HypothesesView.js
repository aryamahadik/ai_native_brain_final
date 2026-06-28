"use client";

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

// ── colours ──────────────────────────────────────────────────────────────────
const BAND = { high: "#2f9e6b", medium: "#b8862f", low: "#8a8478" };
const STATUS_BADGE = {
  likely: { label: "Likely", color: "#2f9e6b" },
  possible: { label: "Possible", color: "#b8862f" },
  unlikely: { label: "Unlikely", color: "#8a8478" },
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
};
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

function Logo({ slug, name, size = 18 }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (!icon || bad) {
    return (
      <span
        className="iv-vh-att-logo iv-vh-att-logo--init"
        style={{ width: size, height: size }}
      >
        {(name || slug || "?")[0]?.toUpperCase()}
      </span>
    );
  }
  return (
    <span className="iv-vh-att-logo" style={{ width: size, height: size }}>
      <img
        src={`https://api.iconify.design/logos:${icon}.svg`}
        alt=""
        loading="lazy"
        onError={() => setBad(true)}
      />
    </span>
  );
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
    return (
      <span className="iv-vh-att-filebadge" aria-hidden="true">
        {ext.slice(0, 4).toUpperCase()}
      </span>
    );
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
    <span className="iv-vh-att-glyph" aria-hidden="true">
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
    <div className="iv-vh-att-detail">
      <div className="iv-vh-att-detail-head">
        <span className="iv-vh-att-detail-tag">{ATT_TAG[att.type] || "EVIDENCE"}</span>
        <button type="button" className="iv-vh-att-detail-close" onClick={onClose}>
          Close
        </button>
      </div>
      {att.type === "message" && (
        <div className="iv-vh-att-bubble">
          <div className="iv-vh-att-bubble-head">
            <span className="iv-vh-att-bubble-who">{att.by}</span>
            <span className="iv-vh-att-bubble-time">{att.when}</span>
          </div>
          <p className="iv-vh-att-bubble-txt">{excerpt || att.label}</p>
        </div>
      )}
      {att.type === "transcript" && (
        <div className="iv-vh-att-script">
          <div className="iv-vh-att-turn">
            <span className="iv-vh-att-turn-sp">{att.by}</span>
            <span className="iv-vh-att-turn-tx">{excerpt || att.label}</span>
          </div>
        </div>
      )}
      {(att.type === "statement" || att.type === "file" || att.type === "page") && (
        <div className="iv-vh-att-state">
          <div className="iv-vh-att-state-row">
            <span className="iv-vh-att-state-k">Statement</span>
            <span>{att.label}</span>
          </div>
          <div className="iv-vh-att-state-row">
            <span className="iv-vh-att-state-k">Source</span>
            <span>{pair?.src || att.source || "Initiative evidence"}</span>
          </div>
          <div className="iv-vh-att-state-row">
            <span className="iv-vh-att-state-k">Observed</span>
            <span>
              {att.when}
              {pair?.records ? ` · across ${pair.records} records` : ""}
            </span>
          </div>
        </div>
      )}
      {loading && <p className="iv-vh-att-loading">Loading full content…</p>}
      {!loading && file?.blocks?.length > 0 && (
        <div className="iv-vh-att-blocks">
          {file.blocks.slice(0, 6).map((b, i) =>
            b?.text ? (
              <p key={i} className="iv-vh-att-block-txt">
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
    <button type="button" className="iv-vh-att-row" onClick={() => onOpen(att)}>
      <span className="iv-vh-att-row-lead">{attLead(att)}</span>
      <span className="iv-vh-att-row-t">{att.label}</span>
      <span className="iv-vh-att-row-tag">{ATT_TAG[att.type] || "EVIDENCE"}</span>
      <span className="iv-vh-att-row-by">
        {att.by === "Atmos" ? `Atmos · ${att.when}` : `${att.by} · ${att.when}`}
      </span>
      <span className="iv-vh-att-row-go" aria-hidden="true">
        <Ic k="chevR" size={13} />
      </span>
    </button>
  );
}

// ── ConfGauge — semi-circle confidence dial ───────────────────────────────────
function ConfGauge({ value, color, base, boost, threshold }) {
  const r = 52,
    cx = 62,
    cy = 64,
    circ = Math.PI * r;
  const p = Math.max(0, Math.min(1, (value || 0) / 10));
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  return (
    <div className="iv-vh-gauge">
      <div className="iv-vh-gauge-eyebrow">CONFIDENCE</div>
      <div className="iv-vh-gauge-wrap">
        <svg
          viewBox="0 0 124 78"
          className="iv-vh-gauge-svg"
          aria-hidden="true"
        >
          <path
            d={d}
            stroke="var(--hairline-strong)"
            strokeWidth="9"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d={d}
            stroke={color}
            strokeWidth="9"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - p)}
          />
        </svg>
        <div className="iv-vh-gauge-cen">
          <span className="iv-vh-gauge-num" style={{ color }}>
            {(value || 0).toFixed(1)}
          </span>
          <span className="iv-vh-gauge-unit">R / 10</span>
        </div>
      </div>
      {(base != null || threshold != null) && (
        <div className="iv-vh-gauge-sub">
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

// ── FactorBar — one confidence factor row ─────────────────────────────────────
function FactorBar({ label, score, max }) {
  const pct = max ? Math.round((score / max) * 100) : 0;
  const color = pct >= 70 ? "#2f9e6b" : pct >= 40 ? "#b8862f" : "#8a8478";
  return (
    <div className="iv-vh-fac">
      <div className="iv-vh-fac-top">
        <span className="iv-vh-fac-lbl" title={FACTOR_INFO[label] || label}>
          {label}
        </span>
        <span className="iv-vh-fac-score" style={{ color }}>
          {score}/{max}
        </span>
      </div>
      <div className="iv-vh-fac-track">
        <span
          className="iv-vh-fac-fill"
          style={{ width: `${pct}%`, background: color }}
        />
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
    <button
      type="button"
      className={`iv-vh-att-row iv-vh-inv-att${active ? " iv-vh-inv-att--open" : ""}`}
      onClick={() => onOpen(item)}
    >
      <span className="iv-vh-att-row-lead">
        {slug ? (
          <Logo slug={slug} name={item.integration || item.label} size={22} />
        ) : (
          <span className="iv-vh-inv-ref iv-vh-inv-ref--fact">[{item.ref}]</span>
        )}
      </span>
      <span className="iv-vh-att-row-t">{item.label || item.claim}</span>
      <span className="iv-vh-att-row-tag">{tag}</span>
      <span className="iv-vh-att-row-by">
        {item.integration
          ? `${item.integration}${item.stream ? ` · ${item.stream}` : ""}`
          : "Investigation"}
        {item.time ? ` · ${relT(item.time)}` : ""}
      </span>
      <span className="iv-vh-att-row-go" aria-hidden="true">
        <Ic k="chevR" size={13} />
      </span>
    </button>
  );
}

function InvEvidenceDetail({ item, onClose }) {
  if (!item) return null;
  const slug = item.integration_slug || item.integration;
  return (
    <div className="iv-vh-inv-detail">
      <div className="iv-vh-inv-detail-hdr">
        <span className="iv-vh-inv-ref iv-vh-inv-ref--fact">[{item.ref}]</span>
        {slug && <Logo slug={slug} name={item.integration} size={18} />}
        <button type="button" className="iv-vh-inv-detail-x" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="iv-vh-inv-detail-claim">{item.claim}</p>
      {(item.integration || item.time) && (
        <div className="iv-vh-inv-meta">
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

function InvestEvidenceCard({
  items,
  kind,
  relates,
  assessment,
  defaultOpen = true,
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [openItem, setOpenItem] = useState(null);
  if (!items?.length) return null;

  const isCounter = kind === "against";
  const band = isCounter ? "#b8862f" : "#2f9e6b";
  const integrations = [
    ...new Set(items.map((i) => i.integration).filter(Boolean)),
  ];
  const streams = [...new Set(items.map((i) => i.stream).filter(Boolean))];
  const verdict = isCounter
    ? "Counter-evidence from the investigation — weakens this hypothesis"
    : "Grounded investigation cites — each row is a real signal from your connected data";

  return (
    <div
      className={`iv-vh-cor iv-vh-cor--invest${open ? " iv-vh-cor--open" : ""}${isCounter ? " iv-vh-cor--counter" : ""}`}
    >
      <div className="iv-vh-cor-head">
        <button
          type="button"
          className="iv-vh-cor-toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <span className="iv-vh-cor-chev" aria-hidden="true">
            {open ? <Ic k="chevU" size={13} /> : <Ic k="chev" size={13} />}
          </span>
          <span className="iv-vh-cor-pair">
            <span className="iv-vh-cor-label">
              {isCounter ? "Counter cites" : "Supporting cites"}
            </span>
            <span className="iv-vh-cor-linkic" aria-hidden="true">
              <Ic k="link" size={12} />
            </span>
            <span className="iv-vh-cor-target">
              {items.length} grounded fact{items.length !== 1 ? "s" : ""}
            </span>
          </span>
          <span className="iv-vh-cor-r" style={{ color: band }}>
            {items.length} cite{items.length !== 1 ? "s" : ""}
          </span>
        </button>
      </div>
      <div className="iv-vh-cor-meta">
        <span className="iv-vh-inv-badge">INVESTIGATION</span>
        <span>{items.length} attached</span>
        {integrations.length > 0 && (
          <span>· {integrations.slice(0, 4).join(" · ")}</span>
        )}
      </div>

      {open && (
        <div className="iv-vh-cor-body">
          {relates && (
            <div className="iv-vh-cor-sec iv-vh-cor-sec--wide">
              <div className="iv-vh-cor-seclbl">HOW THEY RELATE</div>
              <p className="iv-vh-cor-secbody">{relates}</p>
            </div>
          )}
          <div className="iv-vh-cor-2col">
            {assessment && (
              <div className="iv-vh-cor-sec">
                <div className="iv-vh-cor-seclbl">MECHANISM</div>
                <div className="iv-vh-cor-secbody">
                  <b>
                    {isCounter ? "weakens" : "strengthens"} · {assessment}
                  </b>
                </div>
              </div>
            )}
            <div className="iv-vh-cor-sec">
              <div className="iv-vh-cor-seclbl">SIGNAL DETAIL</div>
              <div className="iv-vh-cor-secbody">
                <div className="iv-vh-cor-detrow">
                  {integrations.slice(0, 3).map((slug) => (
                    <Logo key={slug} slug={slug} name={slug} size={14} />
                  ))}
                  {integrations.length > 0
                    ? ` ${integrations.length} integration${integrations.length !== 1 ? "s" : ""}`
                    : "Connected data"}
                  {streams.length > 0 && ` · ${streams.slice(0, 2).join(", ")}`}
                </div>
                <div className="iv-vh-cor-detrow">
                  <Ic k="clock" size={11} /> From investigation case file
                </div>
              </div>
            </div>
          </div>
          <div className="iv-vh-cor-sec">
            <div className="iv-vh-cor-seclbl">COVERAGE</div>
            <p className="iv-vh-cor-secbody">
              {items.length} cite{items.length !== 1 ? "s" : ""} the investigation
              linked to this hypothesis — grounded in real signals, not inferred at
              validate time.
            </p>
          </div>
          <div
            className="iv-vh-cor-verdict"
            style={{
              color: band,
              borderColor: `${band}40`,
              background: `${band}0e`,
            }}
          >
            <Ic k="check" size={13} /> {verdict}
          </div>

          <div className="iv-vh-mcor-attached">
            <div className="iv-vh-mcor-atth">
              <span className="iv-vh-mcor-atth-lbl">
                ATTACHED EVIDENCE · {items.length}
              </span>
              <span className="iv-vh-mcor-atth-sub">
                investigation signals — click any to open
              </span>
            </div>
            {openItem ? (
              <InvEvidenceDetail
                item={openItem}
                onClose={() => setOpenItem(null)}
              />
            ) : (
              items.map((it) => (
                <InvEvidenceRow
                  key={it.ref}
                  item={it}
                  active={openItem?.ref === it.ref}
                  onOpen={setOpenItem}
                />
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CausalChainSection({ steps, fallback }) {
  if (!steps?.length && !fallback) return null;
  const chain = steps?.length ? steps : [fallback].filter(Boolean);
  return (
    <div className="iv-vh-section iv-vh-causal">
      <div className="iv-vh-sec-lbl">CAUSAL CHAIN</div>
      <p className="iv-vh-sec-muted iv-vh-sec-muted--tight">
        Because this happened → we believe this follows → this is what we think
        is going on.
      </p>
      <div className="iv-vh-causal-chain">
        {chain.map((step, i) => (
          <span key={i} className="iv-vh-causal-step">
            <span className="iv-vh-causal-num">{i + 1}</span>
            <span className="iv-vh-causal-text">{step}</span>
            {i < chain.length - 1 && (
              <span className="iv-vh-mech-arrow" aria-hidden="true">→</span>
            )}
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
    <div className="iv-vh-unrelated">
      <button
        type="button"
        className={`iv-vh-un-toggle${open ? ' iv-vh-un-toggle--open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="iv-vh-un-left">
          <span className="iv-vh-un-dot" aria-hidden="true" />
          <span className="iv-vh-un-title">Unrelated signals</span>
          <span className="iv-vh-un-n">{unrelated.length}</span>
        </span>
        <span className="iv-vh-un-right">
          <span className="iv-vh-unrow-badge">UNSORTED</span>
          <span className="iv-vh-un-chev" aria-hidden="true">
            {open ? <Ic k="chevU" size={13} /> : <Ic k="chev" size={13} />}
          </span>
        </span>
      </button>

      {open && (
        <div className="iv-vh-un-list">
          <p className="iv-vh-un-sub">
            These signals scored below the hypothesis threshold. Mark one as evidence to route it into hypothesis scoring.
          </p>
          {unrelated.map((sig) => {
            const isExp = expandedId === sig.id;
            const glyph = SRC_GLYPH[sig.source] || '💬';
            const label = SRC_LABEL[sig.source] || 'Chat';
            const score = typeof sig.relation_score === 'number' ? sig.relation_score : null;
            const band = score == null ? '#8a8478' : score >= 8 ? '#2f9e6b' : score >= 5 ? '#b8862f' : '#8a8478';
            const isMarked = localMarked[sig.id] || sig.marked;
            return (
              <div key={sig.id} className={`iv-vh-unsig${isExp ? ' iv-vh-unsig--open' : ''}`}>
                <div className="iv-vh-unsig-head">
                  <button
                    type="button"
                    className="iv-vh-unsig-toggle"
                    onClick={() => setExpandedId(isExp ? null : sig.id)}
                    aria-expanded={isExp}
                  >
                    <span className="iv-vh-unsig-glyph" aria-hidden="true">{glyph}</span>
                    <span className="iv-vh-unsig-label">{sig.label}</span>
                    {score != null && (
                      <span className="iv-vh-unsig-r" style={{ color: band }}>R {score.toFixed(1)}</span>
                    )}
                    <span className="iv-vh-unsig-chev" aria-hidden="true">
                      {isExp ? <Ic k="chevU" size={12} /> : <Ic k="chev" size={12} />}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`iv-vh-mark-btn${isMarked ? ' iv-vh-mark-btn--done' : ''}`}
                    onClick={() => doMark(sig)}
                    disabled={!!marking || isMarked}
                    title={isMarked ? 'Already marked as evidence' : 'Mark as evidence for this initiative'}
                  >
                    {isMarked
                      ? <><Ic k="check" size={13} /> Evidence</>
                      : marking === sig.id
                        ? '…'
                        : <><Ic k="plus" size={13} /> Mark as evidence</>}
                  </button>
                </div>

                {isExp && (
                  <div className="iv-vh-unsig-body">
                    {sig.summary && <p className="iv-vh-unsig-sum">{sig.summary}</p>}
                    <div className="iv-vh-cor-2col" style={{ marginTop: 10 }}>
                      <div className="iv-vh-cor-sec">
                        <div className="iv-vh-cor-seclbl">SIGNAL DETAIL</div>
                        <div className="iv-vh-cor-secbody">
                          <div className="iv-vh-cor-detrow">
                            <Ic k="dot" size={10} fill />
                            {label}{sig.by?.name ? ` · ${sig.by.name}` : ''}
                          </div>
                          {sig.time && (
                            <div className="iv-vh-cor-detrow">
                              <Ic k="dot" size={10} fill /> Last seen {relT(sig.time)}
                            </div>
                          )}
                        </div>
                      </div>
                      {score != null && (
                        <div className="iv-vh-cor-sec">
                          <div className="iv-vh-cor-seclbl">COVERAGE</div>
                          <p className="iv-vh-cor-secbody">
                            GLM relationship score {score.toFixed(1)}/10 — grounded in signal text vs problem &amp; hypotheses.
                          </p>
                        </div>
                      )}
                    </div>
                    {sig.why && (
                      <div className="iv-vh-cor-sec" style={{ marginTop: 10 }}>
                        <div className="iv-vh-cor-seclbl">WHY IT MAY RELATE</div>
                        <p className="iv-vh-cor-secbody">{sig.why}</p>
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
      ? "#8a8478"
      : score >= 8
        ? "#2f9e6b"
        : score >= 5
          ? "#b8862f"
          : "#8a8478";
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
    <div
      className={`iv-vh-cor iv-vh-cor--live${open ? " iv-vh-cor--open" : ""}`}
    >
      {/* collapsed header row */}
      <div className="iv-vh-cor-head">
        <button
          type="button"
          className="iv-vh-cor-toggle"
          onClick={onToggle}
          aria-expanded={open}
        >
          <span className="iv-vh-cor-chev" aria-hidden="true">
            {open ? <Ic k="chevU" size={13} /> : <Ic k="chev" size={13} />}
          </span>
          <span className="iv-vh-cor-pair">
            <span className="iv-vh-cor-label">
              <span className="iv-vh-cor-icon" aria-hidden="true">
                {srcIcon}
              </span>{" "}
              {sig.label}
            </span>
            <span className="iv-vh-cor-linkic" aria-hidden="true">
              <Ic k="link" size={12} />
            </span>
            <span className="iv-vh-cor-target">{target}</span>
            {sharedCount > 1 && (
              <span
                className="iv-vh-mcor-shared"
                title={`Also linked to ${sharedCount - 1} other hypothesis(es)`}
              >
                <span className="iv-vh-mcor-shared-dot" /> SHARED ×{sharedCount}
              </span>
            )}
          </span>
          {score != null && (
            <span className="iv-vh-cor-r">
              R <span style={{ color: band }}>{score.toFixed(1)}</span>
            </span>
          )}
        </button>
        <button
          type="button"
          className="iv-vh-cor-unlink-btn"
          onClick={(e) => {
            e.stopPropagation();
            onUnlink();
          }}
          disabled={unlinking}
          title="Unlink from this hypothesis"
        >
          {unlinking ? "…" : "Unlink"}
        </button>
      </div>
      <div className="iv-vh-cor-meta">
        <span className="iv-vh-live-badge">LIVE</span>
        {recordCount > 0 && <span>{recordCount} records</span>}
        {attached.length > 0 && <span>· {attached.length} attached</span>}
        {sig.by?.name && (
          <span>
            · {srcLabel} · {sig.by.name}
          </span>
        )}
        {!recordCount && !attached.length && !sig.by?.name && (
          <span>{srcLabel}</span>
        )}
      </div>

      {/* expanded body */}
      {open && (
        <div className="iv-vh-cor-body">
          {sig.why && (
            <div className="iv-vh-cor-sec">
              <div className="iv-vh-cor-seclbl">HOW THEY RELATE</div>
              <p className="iv-vh-cor-secbody">{sig.why}</p>
            </div>
          )}
          <div className="iv-vh-cor-2col">
            {sig.hypothesis_impact && (
              <div className="iv-vh-cor-sec">
                <div className="iv-vh-cor-seclbl">MECHANISM</div>
                <div className="iv-vh-cor-secbody">
                  <b>{sig.hypothesis_impact}</b>
                </div>
              </div>
            )}
            <div className="iv-vh-cor-sec">
              <div className="iv-vh-cor-seclbl">SIGNAL DETAIL</div>
              <div className="iv-vh-cor-secbody">
                <div className="iv-vh-cor-detrow">
                  <Ic k="dot" size={11} fill /> {srcLabel}
                  {sig.by?.name ? ` · ${sig.by.name}` : ""}
                </div>
                {sig.time && (
                  <div className="iv-vh-cor-detrow">
                    <Ic k="dot" size={11} fill /> Last updated {relT(sig.time)}
                  </div>
                )}
              </div>
            </div>
          </div>
          {score != null && (
            <div className="iv-vh-cor-sec">
              <div className="iv-vh-cor-seclbl">COVERAGE</div>
              <p className="iv-vh-cor-secbody">
                GLM relationship score {score.toFixed(1)}/10 — grounded in the
                signal text vs the problem &amp; hypotheses, not inferred.
              </p>
            </div>
          )}
          {verdict && (
            <div
              className="iv-vh-cor-verdict"
              style={{
                color: band,
                borderColor: `${band}40`,
                background: `${band}0e`,
              }}
            >
              <Ic k="check" size={13} /> {verdict}
            </div>
          )}
          {attached.length > 0 && (
            <div className="iv-vh-mcor-attached">
              <div className="iv-vh-mcor-atth">
                <span className="iv-vh-mcor-atth-lbl">ATTACHED EVIDENCE · {attached.length}</span>
                <span className="iv-vh-mcor-atth-sub">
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
  return (
    <div className="iv-vh-list">
      <div className="iv-vh-list-hdr">
        <div className="iv-vh-list-hdrl">
          <h2 className="iv-vh-list-title">Hypotheses</h2>
          {hyps.length > 0 && (
            <span className="iv-vh-list-n">{hyps.length}</span>
          )}
          {anchored > 0 && (
            <span className="iv-vh-anchbadge">{anchored} anchored</span>
          )}
        </div>
      </div>
      <p className="iv-vh-list-sub">
        Each hypothesis is a possible cause. Open one to see the correlations
        that support or contradict it.
      </p>

      {hyps.length === 0 ? (
        <div className="iv-hyp-empty">
          <div className="iv-hyp-empty-ic">
            <Ic k="spark" size={20} />
          </div>
          <div className="iv-hyp-empty-title">No hypotheses yet</div>
          <p>
            Run a &quot;why&quot; investigation in chat and generate this
            initiative from the results to populate hypotheses.
          </p>
        </div>
      ) : (
        <div className="iv-vh-rows">
          {hyps.map((h, i) => {
            const band = BAND[h.band] || BAND.low;
            const rScore = (h.confidence_pct || 0) / 10;
            const pct = h.confidence_pct || 0;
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
              <button
                key={h.id}
                type="button"
                className={`iv-vh-row${h.anchored ? " iv-vh-row--anchored" : ""}`}
                onClick={() => onOpen(h)}
              >
                <div
                  className="iv-vh-row-icon"
                  style={{ color: h.anchored ? "#b8862f" : "var(--ink-4)" }}
                >
                  {h.anchored ? (
                    <Ic k="anchor" size={15} />
                  ) : (
                    <span className="iv-vh-row-hnum">H{i + 1}</span>
                  )}
                </div>
                <div className="iv-vh-row-body">
                  <div className="iv-vh-row-stmt">{h.statement}</div>
                  <div className="iv-vh-row-meta">
                    <span className="iv-vh-row-id">{h.human_id || h.id}</span>
                    {h.anchored && (
                      <span className="iv-vh-row-abadge">ANCHORED</span>
                    )}
                    {(supCount > 0 || ctrCount > 0 || liveCount > 0) && (
                      <span className="iv-vh-row-ev">
                        {supCount} supporting · {ctrCount} against
                        {liveCount > 0 && (
                          <span className="iv-vh-row-live">
                            · {liveCount} live
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
                <div className="iv-vh-row-right">
                  <div className="iv-vh-conf-block">
                    <span className="iv-vh-conf-lbl">CONFIDENCE</span>
                    <span className="iv-vh-conf-val" style={{ color: band }}>
                      {(pct / 100).toFixed(2)}
                    </span>
                    <div className="iv-vh-conf-bar">
                      <span
                        className="iv-vh-conf-fill"
                        style={{ width: `${pct}%`, background: band }}
                      />
                    </div>
                    <span className="iv-vh-conf-r" style={{ color: band }}>
                      R {rScore.toFixed(1)}
                    </span>
                  </div>
                </div>
                <span className="iv-vh-row-arr" aria-hidden="true">
                  <Ic k="chev" size={16} />
                </span>
              </button>
            );
          })}

          {/* Unrelated signals — now rendered as UnrelatedSection below HypList */}
        </div>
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

  return (
    <div className="iv-vh-detail">
      {/* back nav */}
      <button type="button" className="iv-vh-back" onClick={onBack}>
        <Ic k="back" size={15} /> All hypotheses
      </button>

      <div className="iv-vh-det-grid">
        {/* ── LEFT main ── */}
        <div className="iv-vh-det-main">
          {/* hypothesis header */}
          <div className="iv-vh-det-hdr">
            <div className="iv-vh-det-chips">
              <span className="iv-vh-det-id">{h.human_id || h.id}</span>
              <span
                className="iv-vh-det-status"
                style={{
                  color: statusBadge.color,
                  borderColor: `${statusBadge.color}55`,
                  background: `${statusBadge.color}14`,
                }}
              >
                <span
                  className="iv-vh-det-sdot"
                  style={{ background: statusBadge.color }}
                />
                {statusBadge.label.toUpperCase()}
              </span>
              {h.anchored && (
                <span className="iv-vh-det-anchored">
                  <Ic k="anchor" size={11} /> ANCHORED
                </span>
              )}
              {h.origin === "investigation" && (
                <span className="iv-vh-det-origin">FROM INVESTIGATION</span>
              )}
            </div>
            <h2 className="iv-vh-det-title">{h.statement}</h2>
          </div>

          {/* PROPOSED MECHANISM — shown when h.mechanism is available */}
          {mechanismSteps && mechanismSteps.length > 1 && (
            <div className="iv-vh-section iv-vh-mechanism">
              <div className="iv-vh-sec-lbl">PROPOSED MECHANISM</div>
              <div className="iv-vh-mech-chain">
                {mechanismSteps.map((step, i) => (
                  <span key={i} className="iv-vh-mech-step">
                    <span className="iv-vh-mech-chip">{step}</span>
                    {i < mechanismSteps.length - 1 && (
                      <span className="iv-vh-mech-arrow" aria-hidden="true">
                        →
                      </span>
                    )}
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

          {/* INVESTIGATION EVIDENCE — correlation-style cards */}
          {(invFor.length > 0 || invAgainst.length > 0) && (
            <div className="iv-vh-section">
              <div className="iv-vh-sec-lbl">INVESTIGATION EVIDENCE</div>
              <p className="iv-vh-sec-muted iv-vh-sec-muted--tight">
                Grounded cites from the investigation when this initiative was
                created — not from live chat or meetings.
              </p>
              <div className="iv-vh-sec-count">
                {invFor.length} supporting
                {invAgainst.length > 0
                  ? ` · ${invAgainst.length} against`
                  : ""}
              </div>
              <div className="iv-vh-cors">
                <InvestEvidenceCard
                  items={invFor}
                  kind="support"
                  relates={h.investigation_relates || h.rationale}
                  assessment={h.assessment || h.status}
                  defaultOpen
                />
                <InvestEvidenceCard
                  items={invAgainst}
                  kind="against"
                  relates={h.investigation_relates}
                  assessment={h.assessment}
                  defaultOpen={invAgainst.length > 0 && invFor.length === 0}
                />
              </div>
            </div>
          )}

          {/* LIVE CORRELATIONS — post-create signals */}
          <div className="iv-vh-section">
            <div className="iv-vh-sec-lbl">LIVE CORRELATIONS</div>
            <p className="iv-vh-sec-muted iv-vh-sec-muted--tight">
              Chat messages, meeting transcripts, and tagged pages scored after
              this initiative was created.
            </p>
            <div className="iv-vh-sec-count">
              {supporting.length} proposed solution
              {supporting.length !== 1 ? "s" : ""}
            </div>
            {supporting.length === 0 ? (
              <p className="iv-vh-sec-muted">
                No live signals are linked yet. Tag chat or attach transcripts —
                as they score they appear here with attached evidence.
              </p>
            ) : (
              <div className="iv-vh-cors">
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
              <p className="iv-vh-shared-note">
                A live signal can back more than one hypothesis — those are
                tagged <b>SHARED</b>. Unlinking recomputes confidence.
              </p>
            )}
          </div>

          {/* LIVE COUNTER-SIGNALS */}
          {counter.length > 0 && (
            <div className="iv-vh-section">
              <div className="iv-vh-sec-lbl">LIVE COUNTER-SIGNALS</div>
              <div className="iv-vh-sec-count">
                {counter.length} signal{counter.length !== 1 ? "s" : ""}
              </div>
              <div className="iv-vh-cors">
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

          {/* SOLUTION ALIGNMENT */}
          {(h.solution_clusters || []).length > 0 && (
            <div className="iv-vh-section">
              <div className="iv-vh-sec-lbl">SOLUTION CLUSTERS (LIVE)</div>
              <div className="iv-vh-sec-count">
                {h.solution_clusters.length} cluster
                {h.solution_clusters.length !== 1 ? "s" : ""} from live signals
              </div>
              <div className="iv-vh-sols">
                {h.solution_clusters.map((sc) => (
                  <div key={sc.cluster_id} className="iv-vh-sol">
                    <span className="iv-vh-sol-stmt">{sc.statement}</span>
                    <div className="iv-vh-sol-foot">
                      {sc.count > 0 && (
                        <span className="iv-vh-sol-meta">
                          EFFORT M · {sc.count} SIGNAL
                          {sc.count !== 1 ? "S" : ""}
                        </span>
                      )}
                      <span
                        className={`iv-vh-sol-verdict${sc.is_new ? " is-new" : ""}`}
                      >
                        <span className="iv-vh-sol-dot" />{" "}
                        {sc.is_new ? "creates new" : "aligns"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── RIGHT rail ── */}
        <aside className="iv-vh-det-rail">
          {/* confidence gauge */}
          <div className="iv-vh-rail-card">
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
            <div className="iv-vh-rail-card">
              <div className="iv-vh-rail-lbl">CONFIDENCE FACTORS</div>
              <div className="iv-vh-facs">
                {factors.map((f, i) => (
                  <FactorBar
                    key={i}
                    label={f.label}
                    score={f.score}
                    max={f.max}
                  />
                ))}
              </div>
            </div>
          )}

          {/* evidence stats 2×2 grid */}
          <div className="iv-vh-rail-card">
            <div className="iv-vh-rail-lbl">EVIDENCE</div>
            <div className="iv-vh-evgrid">
              <div className="iv-vh-evstat">
                <span className="iv-vh-evstat-l">INVEST · SUPPORT</span>
                <span className="iv-vh-evstat-v">{invSup}</span>
              </div>
              <div className="iv-vh-evstat">
                <span className="iv-vh-evstat-l">INVEST · AGAINST</span>
                <span className="iv-vh-evstat-v">{invCtr}</span>
              </div>
              <div className="iv-vh-evstat">
                <span className="iv-vh-evstat-l">LIVE · SUPPORT</span>
                <span className="iv-vh-evstat-v">{supporting.length}</span>
              </div>
              <div className="iv-vh-evstat">
                <span className="iv-vh-evstat-l">LIVE · AGAINST</span>
                <span className="iv-vh-evstat-v">{counter.length}</span>
              </div>
            </div>
          </div>

          {/* anchor button */}
          <button
            type="button"
            className={`iv-vh-anchor-btn${h.anchored ? " on" : ""}`}
            onClick={toggleAnchor}
            disabled={anchorBusy}
          >
            <Ic k={h.anchored ? "check" : "anchor"} size={15} />
            {anchorBusy ? "…" : h.anchored ? "Anchored" : "Anchor hypothesis"}
          </button>
        </aside>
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
      <div className="iv-hyp">
        <div className="iv-hyp-error" role="alert">
          {err}
        </div>
      </div>
    );
  }

  if (!hypsData || !evidData) {
    return (
      <div className="iv-hyp">
        <div className="iv-hyp-intro iv-hyp-intro--skel" />
        {[...Array(3)].map((_, i) => (
          <div key={i} className="iv-hyp-skel" />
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
    );
  }

  return (
    <>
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
    </>
  );
}
