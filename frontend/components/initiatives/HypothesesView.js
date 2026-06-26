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
import { getHypotheses, anchorHypothesis, removeHypothesis } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';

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
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 13a1 1 0 001 1h6a1 1 0 001-1l1-13" strokeLinecap="round" strokeLinejoin="round" />,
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

function Card({ h, open, onToggle, onAnchor, onRemove, busy }) {
  const band = BAND_COLOR[h.band] || BAND_COLOR.low;
  const sols = h.solution_clusters || [];
  const hasMore = !!(h.rationale || h.evidence_count || h.counter_count || (h.statement_raw && h.statement_raw !== h.statement) || sols.length);
  return (
    <section className={`iv-hyp-card${open ? ' open' : ''}${h.anchored ? ' anchored' : ''}`}>
      <div className="iv-hyp-main">
        <div className="iv-hyp-l">
          <div className="iv-hyp-badges">
            {h.anchored && <span className="iv-hyp-badge"><Ic k="anchor" size={12} /> ANCHORED</span>}
            {h.origin === 'signal' && <span className="iv-hyp-badge iv-hyp-badge--ai" title="Suggested from a chat/meeting signal in Evidence"><Ic k="spark" size={11} /> AI-SUGGESTED</span>}
          </div>
          <div className="iv-hyp-headline">
            <span className="iv-hyp-id" title="Hypothesis ID">{h.human_id || h.id}</span>
            <p className="iv-hyp-stmt">{h.statement}</p>
          </div>
          <div className="iv-hyp-meta">
            <span className="iv-hyp-status" style={{ color: band }}><i style={{ background: band }} /> {h.status}</span>
            {h.evidence_count > 0 && <span className="iv-hyp-mi">{h.evidence_count} evidence</span>}
            {h.counter_count > 0 && <span className="iv-hyp-mi iv-hyp-mi--counter">{h.counter_count} counter</span>}
            {h.signal_count > 0 && <span className="iv-hyp-mi iv-hyp-mi--signal">{h.signal_count} signal{h.signal_count !== 1 ? 's' : ''}</span>}
            {sols.length > 0 && <span className="iv-hyp-mi iv-hyp-mi--sol" title="Solution clusters from Correlations that landed on this hypothesis"><Ic k="spark" size={11} /> {sols.length} solution{sols.length !== 1 ? 's' : ''}</span>}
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
          {h.confidence_boost > 0 && (
            <span className="iv-hyp-boost" title={`Base ${h.confidence_base_pct}% from the investigation + ${h.confidence_boost} from ${sols.length} aligned solution cluster${sols.length !== 1 ? 's' : ''}`}>
              <Ic k="spark" size={11} /> +{h.confidence_boost} from solutions
            </span>
          )}
          <div className="iv-hyp-actions">
            <button type="button" className={`iv-hyp-anchor${h.anchored ? ' on' : ''}`} onClick={onAnchor} disabled={busy}>
              <Ic k="anchor" size={13} /> {busy ? '…' : h.anchored ? 'Un-anchor' : 'Anchor'}
            </button>
            {h.origin === 'signal' && (
              <button type="button" className="iv-hyp-remove" onClick={onRemove} disabled={busy}
                title="Delete this AI-suggested hypothesis (the investigation's own can't be removed)" aria-label="Delete hypothesis">
                <Ic k="trash" size={13} />
              </button>
            )}
          </div>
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
          {sols.length > 0 && (
            <div className="iv-hyp-sec">
              <div className="iv-hyp-sec-lbl">Solution clusters that landed here</div>
              <div className="iv-hyp-sol-list">
                {sols.map((sc) => (
                  <div key={sc.cluster_id} className="iv-hyp-sol-row">
                    <span className={`iv-hyp-sol-tag${sc.is_new ? ' is-new' : ''}`}>{sc.is_new ? 'created this' : 'attached · confidence ↑'}</span>
                    <span className="iv-hyp-sol-stmt">{sc.statement}</span>
                    {sc.count > 1 && <span className="iv-hyp-sol-count">×{sc.count}</span>}
                  </div>
                ))}
              </div>
              <div className="iv-hyp-ev-note">Correlated solution clusters from Validate → Correlations. A fit attached to this hypothesis (raising its confidence); a novel one would create its own.</div>
            </div>
          )}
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

// ── Solution alignment flow board: shows, at a glance, each incoming SOLUTION cluster (from Correlations)
//    visually connected to the hypothesis it landed on — aligned (confidence ↑) or created new. Premium,
//    column-aligned, the answer to "did this solution come in and align to a hypothesis?". ──
const SRC_ICON = { chat: '💬', transcript: '🎙️', file: '📄' };

function SolutionFlow({ flow, hyps }) {
  if (!flow || !flow.length) return null;
  const byId = Object.fromEntries((hyps || []).map((h) => [h.id, h]));
  const aligned = flow.filter((f) => f.fit_hid && !f.is_new).length;
  const created = flow.filter((f) => f.is_new).length;
  const totalSig = flow.reduce((a, f) => a + (f.count || 0), 0);
  return (
    <div className="iv-hyp-flow">
      <div className="iv-hyp-flow-head">
        <span className="iv-hyp-flow-title"><Ic k="spark" size={15} /> Solution alignment</span>
        <span className="iv-hyp-flow-sub">
          {flow.length} solution cluster{flow.length !== 1 ? 's' : ''} · {totalSig} signal{totalSig !== 1 ? 's' : ''}
          {aligned ? ` · ${aligned} aligned to a hypothesis` : ''}{created ? ` · ${created} created new` : ''}
        </span>
      </div>
      <div className="iv-hyp-flow-cols">
        <span className="iv-hyp-flow-coltag">Incoming solutions</span>
        <span className="iv-hyp-flow-coltag iv-hyp-flow-coltag--r">Hypothesis it lands on</span>
      </div>
      <div className="iv-hyp-flow-rows">
        {flow.map((f) => {
          const h = byId[f.fit_hid];
          const band = h ? (BAND_COLOR[h.band] || BAND_COLOR.low) : (f.is_new ? '#5b54c9' : BAND_COLOR.low);
          return (
            <div key={f.cluster_id} className="iv-hyp-flow-row">
              <div className="iv-hyp-flow-sol">
                <span className="iv-hyp-flow-sol-ic" aria-hidden="true">{SRC_ICON[f.source] || '💬'}</span>
                <span className="iv-hyp-flow-sol-txt">
                  <span className="iv-hyp-flow-sol-stmt">{f.statement}</span>
                  <span className="iv-hyp-flow-sol-meta">{f.count} signal{f.count !== 1 ? 's' : ''}{f.member_count > 1 ? ` · ${f.member_count} merged` : ''}</span>
                </span>
                <span className="iv-hyp-flow-sol-x">×{f.count}</span>
              </div>
              <div className="iv-hyp-flow-conn">
                <span className={`iv-hyp-flow-rel${f.is_new ? ' is-new' : ''}`}>{f.is_new ? 'creates new' : 'aligns to'}</span>
                <span className="iv-hyp-flow-arrow" aria-hidden="true">→</span>
              </div>
              <div className="iv-hyp-flow-hyp" style={{ borderColor: `${band}66`, background: `${band}0d` }}>
                <span className="iv-hyp-flow-hyp-top">
                  <span className="iv-hyp-flow-hyp-id">{f.fit_hid || 'NEW'}</span>
                  {h && (
                    <span className="iv-hyp-flow-hyp-conf" style={{ color: band }} title={`${h.status} · confidence raised by this solution`}>
                      {h.confidence_pct}% <span className="iv-hyp-flow-up" aria-hidden="true">↑</span>
                    </span>
                  )}
                </span>
                <span className="iv-hyp-flow-hyp-stmt">{h ? h.statement : (f.fit_statement || (f.is_new ? 'A new hypothesis will be created' : 'a hypothesis'))}</span>
                {f.also_aligned_hid && (
                  <span className="iv-hyp-flow-also" title={f.also_aligned_statement}>+ also aligns to {f.also_aligned_hid}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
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

  const remove = async (h) => {
    if (busyId || h.origin !== 'signal') return;
    const ok = await confirmDialog(
      `Delete the AI-suggested hypothesis “${(h.statement || '').slice(0, 110)}”? This can't be undone.`,
      { title: 'Delete hypothesis?', confirmLabel: 'Delete', cancelLabel: 'Keep' });
    if (!ok) return;
    setBusyId(h.id);
    try {
      const res = await removeHypothesis(iid, h.id);
      if (mounted.current && res && res.ok) { setData(res); toast('Hypothesis deleted.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not delete the hypothesis.'); }
    finally { if (mounted.current) setBusyId(null); }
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
          <span className="iv-hyp-intro-meta"> · {intro.count} hypothes{intro.count === 1 ? 'is' : 'es'}{intro.anchored ? ` · ${intro.anchored} anchored` : ''}{intro.solution_clusters ? ` · ${intro.solution_clusters} solution cluster${intro.solution_clusters !== 1 ? 's' : ''} routed here` : ''}</span>
        )}
        {intro.overall_boost > 0 && (
          <span className="iv-hyp-intro-boost"> Confidence is now <b>{intro.overall}%</b> — the investigation’s {intro.overall_base}% verdict <b>+{intro.overall_boost}</b> from aligned solution clusters (more aligned solutions raise it, with diminishing returns, capped at {/* ceil */}95%).</span>
        )}
      </p>

      <SolutionFlow flow={data.solution_flow} hyps={hyps} />

      {hyps.length === 0 ? (
        <div className="iv-hyp-empty">
          <div className="iv-hyp-empty-ic"><Ic k="spark" size={20} /></div>
          <div className="iv-hyp-empty-title">No hypotheses to show</div>
          <p>{data.note || 'This investigation didn’t produce hypotheses — run a deeper “why” investigation in chat, then generate the initiative from its findings.'}</p>
        </div>
      ) : (
        <div className="iv-hyp-list">
          {hyps.map((h) => (
            <Card key={h.id} h={h} open={openId === h.id} busy={busyId === h.id} onRemove={() => remove(h)}
              onToggle={() => setOpenId(openId === h.id ? null : h.id)}
              onAnchor={() => toggleAnchor(h)} />
          ))}
        </div>
      )}
    </div>
  );
}
