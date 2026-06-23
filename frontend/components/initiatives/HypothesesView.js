'use client';

/*
  Validate → Hypotheses sub-tab. GRABS the hypotheses the investigation itself produced (the R8 ledger:
  statement + assessment + cited evidence), lightly AI-touches each statement for readability (nothing
  invented — no fabricated numbers/causes), and shows a GROUNDED per-hypothesis confidence: the leading
  hypothesis carries the investigation's measured verdict confidence; the rest are derived from the
  investigation's own assessment + cited evidence balance. The PM can ANCHOR a hypothesis (pin it as a
  leading explanation — persists). Everything here comes from the investigation; we add no new analysis.

  Self-contained like CorrelationsView (own Ic/gauge), OUR theme (design-system tokens, iv-hyp-*).
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { getHypotheses, anchorHypothesis } from '@/lib/initiativesApi';

// ── data colours (kept hardcoded per the theme rule — band only) ──
const BAND_COLOR = { high: '#2f9e6b', medium: '#b8862f', low: '#8a8478' };
const VERDICT = {
  high: 'Strong support in the investigation · safe to anchor',
  medium: 'Plausible · corroborate before anchoring',
  low: 'Thin evidence · directional only',
};

// ── inline icons (stroke, currentColor) ──
const G = {
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  anchor: <g><circle cx="12" cy="5" r="2.3" /><path d="M12 7.3V21M5.5 12.5a6.5 6.5 0 0013 0M5.5 12.5H3M18.5 12.5H21" strokeLinecap="round" strokeLinejoin="round" /></g>,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  minus: <path d="M5 12h14" strokeLinecap="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg className="iv-hyp-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

// compact half-gauge, coloured by band (mirrors the Validate ConfGauge)
function HypGauge({ pct, color }) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = 44, cx = 54, cy = 52, circ = Math.PI * r;
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  return (
    <div className="iv-hyp-gauge">
      <svg viewBox="0 0 108 62" className="iv-hyp-gauge-svg" aria-hidden="true">
        <path d={d} className="iv-hyp-gauge-track" />
        <path d={d} className="iv-hyp-gauge-fill"
          style={{ stroke: color, strokeDasharray: circ, strokeDashoffset: circ * (1 - p / 100) }} />
      </svg>
      <div className="iv-hyp-gauge-cen">
        <span className="iv-hyp-gauge-num" style={{ color }}>{p}</span>
        <span className="iv-hyp-gauge-pct">%</span>
      </div>
      <div className="iv-hyp-gauge-cap">Confidence</div>
    </div>
  );
}

function Card({ h, open, onToggle, onAnchor, busy }) {
  const band = BAND_COLOR[h.band] || BAND_COLOR.low;
  const hasMore = !!(h.rationale || h.evidence_count || h.counter_count || (h.statement_raw && h.statement_raw !== h.statement));
  return (
    <section className={`iv-hyp-card${open ? ' open' : ''}${h.anchored ? ' anchored' : ''}`}>
      <div className="iv-hyp-main">
        <div className="iv-hyp-l">
          <div className="iv-hyp-badges">
            {h.anchored && <span className="iv-hyp-badge"><Ic k="anchor" size={12} /> ANCHORED</span>}
            {h.origin === 'signal' && <span className="iv-hyp-badge iv-hyp-badge--ai" title="Suggested from a chat/meeting signal in Evidence"><Ic k="spark" size={11} /> AI-SUGGESTED</span>}
          </div>
          <div className="iv-hyp-headline">
            <span className="iv-hyp-id">{h.id}</span>
            <p className="iv-hyp-stmt">{h.statement}</p>
          </div>
          <div className="iv-hyp-meta">
            <span className="iv-hyp-status" style={{ color: band }}><i style={{ background: band }} /> {h.status}</span>
            {h.evidence_count > 0 && <span className="iv-hyp-mi">{h.evidence_count} evidence</span>}
            {h.counter_count > 0 && <span className="iv-hyp-mi iv-hyp-mi--counter">{h.counter_count} counter</span>}
            {h.signal_count > 0 && <span className="iv-hyp-mi iv-hyp-mi--signal">{h.signal_count} signal{h.signal_count !== 1 ? 's' : ''}</span>}
            <span className="iv-hyp-mi iv-hyp-mi--assess">{h.assessment.replace('_', ' ')}</span>
            {h.primary && <span className="iv-hyp-mi iv-hyp-mi--primary">primary</span>}
          </div>
          {hasMore && (
            <button type="button" className="iv-hyp-expand" onClick={onToggle} aria-expanded={open}>
              {open ? 'Hide reasoning' : 'Why this & evidence'} <Ic k="chev" size={13} />
            </button>
          )}
        </div>

        <div className="iv-hyp-r">
          <HypGauge pct={h.confidence_pct} color={band} />
          <button type="button" className={`iv-hyp-anchor${h.anchored ? ' on' : ''}`} onClick={onAnchor} disabled={busy}>
            <Ic k="anchor" size={13} /> {busy ? '…' : h.anchored ? 'Un-anchor' : 'Anchor'}
          </button>
        </div>
      </div>

      {open && hasMore && (
        <div className="iv-hyp-body">
          {h.rationale && (
            <div className="iv-hyp-sec">
              <div className="iv-hyp-sec-lbl">Why the investigation rates it this way</div>
              <div className="iv-hyp-sec-body">{h.rationale}</div>
            </div>
          )}
          <div className="iv-hyp-sec">
            <div className="iv-hyp-sec-lbl">Evidence balance</div>
            <div className="iv-hyp-ev">
              <span className="iv-hyp-ev-pill iv-hyp-ev-pill--for"><Ic k="plus" size={12} /> {h.evidence_count} supporting</span>
              <span className="iv-hyp-ev-pill iv-hyp-ev-pill--against"><Ic k="minus" size={12} /> {h.counter_count} against</span>
              <span className="iv-hyp-ev-note">from the investigation’s cited evidence</span>
            </div>
          </div>
          {h.statement_raw && h.statement_raw !== h.statement && (
            <div className="iv-hyp-sec">
              <div className="iv-hyp-sec-lbl">As the investigation stated it</div>
              <div className="iv-hyp-sec-body iv-hyp-raw">{h.statement_raw}</div>
            </div>
          )}
          <div className="iv-hyp-verdict" style={{ color: band, borderColor: `${band}40`, background: `${band}10` }}>
            <Ic k="check" size={14} /> {VERDICT[h.band] || VERDICT.low}
          </div>
        </div>
      )}
    </section>
  );
}

export default function HypothesesView({ iid }) {
  const [data, setData] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const mounted = useRef(true);
  // set true in setup (not just useRef init) — React Strict Mode's mount→unmount→remount otherwise leaves it
  // false after the first cleanup, which would silently drop the anchor-toggle's setData on the re-mount.
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(() => {
    let live = true;
    setData(null); setErr(null);
    getHypotheses(iid)
      .then((d) => { if (live) setData(d || {}); })
      .catch((e) => { if (live) setErr(e.message || 'Could not load the hypotheses'); });
    return () => { live = false; };
  }, [iid]);

  useEffect(() => load(), [load]);

  const toggleAnchor = async (h) => {
    if (busyId) return;
    setBusyId(h.id);
    const next = !h.anchored;
    // optimistic — flips the card immediately so the anchor shows without a reload
    setData((d) => ({ ...d, hypotheses: (d.hypotheses || []).map((x) => x.id === h.id ? { ...x, anchored: next } : x) }));
    try {
      const res = await anchorHypothesis(iid, h.id, next);
      if (!mounted.current) return;
      if (res && res.ok) {
        // apply the server's fresh envelope (updated counts etc.) but FORCE the toggled card to `next` so a
        // stale/rebuilt response can never clobber the just-applied anchor (the bug: needing a reload to see it).
        setData((d) => {
          const base = (res.hypotheses ? res : d) || {};
          return { ...base, hypotheses: (base.hypotheses || []).map((x) => x.id === h.id ? { ...x, anchored: next } : x) };
        });
      } else {
        // server explicitly rejected → revert the optimistic flip
        setData((d) => ({ ...d, hypotheses: (d.hypotheses || []).map((x) => x.id === h.id ? { ...x, anchored: h.anchored } : x) }));
      }
    } catch {
      if (mounted.current) setData((d) => ({ ...d, hypotheses: (d.hypotheses || []).map((x) => x.id === h.id ? { ...x, anchored: h.anchored } : x) }));  // revert
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  if (err) return <div className="iv-hyp"><div className="iv-hyp-error" role="alert">{err}</div></div>;
  if (!data) {
    return (
      <div className="iv-hyp">
        <div className="iv-hyp-intro iv-hyp-intro--skel" />
        {[...Array(3)].map((_, i) => <div key={i} className="iv-hyp-skel" />)}
      </div>
    );
  }

  const hyps = data.hypotheses || [];
  const intro = data.intro || {};

  return (
    <div className="iv-hyp">
      <p className="iv-hyp-intro">
        The investigation’s own hypotheses, lightly refined for readability. Every confidence is
        <b> anchored to the investigation’s measured confidence</b> ({intro.overall != null ? `${intro.overall}%` : 'the verdict'})
        and scaled by each hypothesis’s strength — a low number means the investigation found <b>weak or split
        evidence</b>, not that a hypothesis is wrong. <b>Anchor</b> one to pin it as a leading explanation.
        {intro.count != null && (
          <span className="iv-hyp-intro-meta"> · {intro.count} hypothes{intro.count === 1 ? 'is' : 'es'}{intro.anchored ? ` · ${intro.anchored} anchored` : ''}</span>
        )}
      </p>

      {hyps.length === 0 ? (
        <div className="iv-hyp-empty">
          <div className="iv-hyp-empty-ic"><Ic k="spark" size={20} /></div>
          <div className="iv-hyp-empty-title">No hypotheses to show</div>
          <p>{data.note || 'This investigation didn’t produce hypotheses — run a deeper “why” investigation in chat, then generate the initiative from its findings.'}</p>
        </div>
      ) : (
        <div className="iv-hyp-list">
          {hyps.map((h) => (
            <Card key={h.id} h={h} open={openId === h.id} busy={busyId === h.id}
              onToggle={() => setOpenId(openId === h.id ? null : h.id)}
              onAnchor={() => toggleAnchor(h)} />
          ))}
        </div>
      )}
    </div>
  );
}
