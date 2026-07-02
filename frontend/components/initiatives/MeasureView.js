'use client';

/*
  Initiative → Measure. The 5th phase (Identify → Validate → Decide → Act → MEASURE).
  The North-Star tracking metric was DERIVED + COMPUTED during the investigation
  (brain/read/metric.py, the post-answer sidecar) and rides on the initiative as
  `tracking_metric` — with the FULL math: formula, numerator/denominator events, the window,
  the derivation reasoning, and the value computed AT investigation time (the natural
  baseline). This view shows that math, lets the PM LOCK it as the baseline, then tracks how
  the metric grows via readings (recompute the same recipe over a current window).

  Restyled to the app2 "Measure pane" (POST-SHIP outcome graphs): an eyebrow + title header,
  an outcome-graph card (sparkline + baseline→current + IMPROVING/REGRESSING tag) in the main
  column, and a sticky right rail (TARGET vs ACTUAL + VERDICT). Data/logic unchanged.
*/

import { useState } from 'react';
import { lockMeasure, unlockMeasure, setMeasureStatus, takeMeasureReading } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, Chip, EmptyState, KPIs } from '@/components/atmos-ui';
import './measure.css';

// ── inline icons (stroke, currentColor) — kept for the domain-specific glyphs ──
const G = {
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.4" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" strokeLinecap="round" /></>,
  up: <path d="M5 19V9m0 0l-3 3m3-3l3 3M12 19V5m0 0l-3 3m3-3l3 3M19 19v-6m0 0l-3 3m3-3l3 3" strokeLinecap="round" strokeLinejoin="round" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
  arrowDn: <path d="M12 5v14M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  arrowR: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  refresh: <path d="M4 12a8 8 0 0114-5.3L21 9M20 12a8 8 0 01-14 5.3L3 15M21 4v5h-5M3 20v-5h5" strokeLinecap="round" strokeLinejoin="round" />,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  x: <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" strokeLinecap="round" strokeLinejoin="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
  flask: <path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3" strokeLinecap="round" strokeLinejoin="round" />,
};
function Ic({ k, size = 16, fill = false }) {
  return (
    <svg className="iv-ms-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

// suitability / confidence / status → neutral ink tones (orange reserved for the hero + primary CTA)
const SUIT = {
  suitable:       { label: 'Suitable',       color: 'var(--success)' },
  suggestive:     { label: 'Suggestive',     color: 'var(--warn)' },
  not_measurable: { label: 'Not measurable', color: 'var(--text-3)' },
};
const CONF = { high: 'var(--success)', medium: 'var(--warn)', low: 'var(--text-3)' };
const STATUS_META = {
  tracking:    { label: 'Tracking',     color: 'var(--text-2)' },
  shipped:     { label: 'Shipped',      color: 'var(--success)' },
  rolled_back: { label: 'Rolled back',  color: 'var(--danger)' },
  paused:      { label: 'Paused',       color: 'var(--text-3)' },
};

function fmtWindow(w) {
  const a = w && w.after;
  if (Array.isArray(a) && a.length === 2) {
    const d = (s) => (s || '').slice(0, 10);
    return `${d(a[0])} → ${d(a[1])}`;
  }
  return (w && w.source) || '';
}

// ── receipt disclosure: the exact filter recipe behind a count ──
function Receipt({ side }) {
  const [open, setOpen] = useState(false);
  if (!side) return null;
  const r = side.recipe || {};
  return (
    <div className="iv-ms-receipt">
      <button className="btn btn--ghost btn--sm iv-ms-receipt-btn" onClick={() => setOpen((o) => !o)}>
        <Ic k="receipt" size={13} /> {open ? 'Hide' : 'Show'} receipt
      </button>
      {open && (
        <div className="iv-ms-receipt-body">
          <div className="iv-ms-kv"><span className="mono faint">integration</span><b className="mono">{r.integration || side.integration}</b></div>
          <div className="iv-ms-kv"><span className="mono faint">field (dim)</span><b className="mono">{r.dim || side.dim}</b></div>
          <div className="iv-ms-kv"><span className="mono faint">method</span><b className="mono">{r.method || 'breakdown_sum'}</b></div>
          <div className="iv-ms-kv"><span className="mono faint">window</span><b className="mono">{Array.isArray(r.window) ? `${(r.window[0]||'').slice(0,10)} → ${(r.window[1]||'').slice(0,10)}` : 'corpus-wide'}</b></div>
          <div className="iv-ms-rows">
            {(side.rows || []).map((row, i) => (
              <Chip key={i} mono className="iv-ms-chip"><b>{row.value}</b> {row.count}</Chip>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── the "see the math" card (shared by the candidate + the locked metric) ──
function MathCard({ metric }) {
  if (!metric || !metric.metric_name) return null;
  const lower = metric.direction === 'lower_better';
  const suit = SUIT[metric?.suitability?.level] || SUIT.suggestive;
  const conf = metric.confidence || metric?.suitability?.confidence;
  const N = metric?.suitability?.sample_size;
  const capped = metric?.suitability?.capped;
  const win = fmtWindow(metric.window);
  return (
    <div className="iv-ms-math card">
      <span className="eyebrow">The math</span>
      <div className="iv-ms-math-head">
        <div className="iv-ms-math-name">
          <Ic k="target" size={18} /> {metric.metric_name}
        </div>
        <div className={`iv-ms-bigval${lower ? ' lower' : ''}`}>
          <Ic k={lower ? 'arrowDn' : 'arrowUp'} size={18} />
          <span className="num">{metric.value_display}</span>
        </div>
      </div>
      {metric.definition && <p className="iv-ms-def">{metric.definition}</p>}

      <div className="iv-ms-formula"><code className="mono">{metric.formula}</code></div>

      <KPIs className="iv-ms-sides">
        <div className="kpi iv-ms-side">
          <span className="kpi__l">Numerator</span>
          <span className="kpi__v num">{metric.numerator?.count}</span>
          <div className="iv-ms-side-ev">{(metric.numerator?.events || []).join(' + ')}</div>
          <Receipt side={metric.numerator} />
        </div>
        {metric.denominator ? (
          <div className="kpi iv-ms-side">
            <span className="kpi__l">Denominator</span>
            <span className="kpi__v num">{metric.denominator?.count}</span>
            <div className="iv-ms-side-ev">{(metric.denominator?.events || []).join(' + ')}</div>
            <Receipt side={metric.denominator} />
          </div>
        ) : (
          <div className="kpi iv-ms-side iv-ms-side--muted">
            <span className="kpi__l">Type</span>
            <span className="kpi__v">count</span>
            <div className="iv-ms-side-ev">a volume metric (no denominator)</div>
          </div>
        )}
      </KPIs>

      {metric.derivation_reasoning && (
        <div className="iv-ms-why">
          <div className="eyebrow iv-ms-why-lbl">Why this metric</div>
          <p>{metric.derivation_reasoning}</p>
        </div>
      )}

      <div className="iv-ms-meta">
        <span className="iv-ms-badge" style={{ '--c': suit.color }}>{suit.label}</span>
        {conf && <span className="iv-ms-badge" style={{ '--c': CONF[conf] || 'var(--text-3)' }}>{conf} confidence</span>}
        {typeof N === 'number' && <Chip mono className="iv-ms-tag">N = {N}</Chip>}
        {(metric.scope_integrations || []).map((s) => <Chip key={s} mono className="iv-ms-tag">{s}</Chip>)}
        {win && <Chip mono className="iv-ms-tag">window: {win}</Chip>}
        {capped && <Chip mono className="iv-ms-tag iv-ms-tag--warn">sampled (cap)</Chip>}
        {metric.source === 'deterministic_fallback' && <Chip mono className="iv-ms-tag">auto-derived</Chip>}
      </div>
    </div>
  );
}

// ── outcome-graph sparkline (baseline anchor + the reading series), interactive crosshair ──
function Spark({ baseline, snapshots, metric, good }) {
  const pts = (snapshots || []).filter((s) => typeof s.value === 'number');
  const [hover, setHover] = useState(null);
  if (!pts.length) return <div className="iv-ms-spark-empty">No readings yet — take one to start the growth line.</div>;
  const pct = metric?.type === 'rate' || metric?.type === 'percentage';
  const vals = pts.map((p) => p.value).concat(typeof baseline === 'number' ? [baseline] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 0.1; hi += Math.abs(hi) * 0.1 || 0.1; }
  const W = 320, H = 78, P = 10;
  const x = (i) => P + (pts.length === 1 ? (W - 2 * P) / 2 : (i / (pts.length - 1)) * (W - 2 * P));
  const y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const disp = (v) => (pct ? `${(v * 100).toFixed(1)}%` : `${v}`);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const labelFor = (i) => (i === 0 ? 'baseline' : i === pts.length - 1 ? 'latest' : `reading ${i + 1}`);
  return (
    <div className="iv-ms-spark" onMouseLeave={() => setHover(null)}>
      <svg className={`iv-ms-spark-svg${good ? ' good' : ' bad'}`} viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none">
        {typeof baseline === 'number' && (
          <line x1={P} x2={W - P} y1={y(baseline)} y2={y(baseline)} className="iv-ms-spark-base" strokeDasharray="3 3" />
        )}
        <path d={line} className="iv-ms-spark-curve" fill="none" />
        {pts.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={hover === i ? 3.6 : 2.6} className="iv-ms-spark-pt"
            onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover != null && pts[hover] && (
        <>
          <div className="iv-ms-spark-cross" style={{ left: `${(x(hover) / W) * 100}%` }} />
          <div className="iv-ms-spark-tip" style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(pts[hover].value) / H) * 100}%` }}>
            <b>{disp(pts[hover].value)}</b><span>{labelFor(hover)}</span>
          </div>
        </>
      )}
    </div>
  );
}

// ── one outcome-graph card (the app2 `.lgraph` — metric + delta, sparkline, baseline→current, tag) ──
function OutcomeGraphCard({ active, baseline, measure }) {
  const lower = active.direction === 'lower_better';
  const pct = active.type === 'rate' || active.type === 'percentage';
  const snaps = measure.snapshots || [];
  const last = snaps[snaps.length - 1];
  const d = last && last.delta_from_baseline;
  const good = typeof d === 'number' ? (lower ? d < 0 : d > 0) : true;
  const deltaDisp = typeof d === 'number'
    ? `${d > 0 ? '+' : ''}${pct ? `${(d * 100).toFixed(1)}%` : d}`
    : null;

  const shipDate = (baseline.locked_at || '').slice(0, 10);
  const curDisp = (last && last.value_display) || baseline.value_display || '';
  return (
    <div className="lgraph">
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{active.metric_name}</div>
          <div className="lgraph__from mono">{shipDate ? `shipped ${shipDate}` : 'shipped'}</div>
        </div>
        {deltaDisp && (
          <span className="lgraph__delta num" style={{ color: good ? 'var(--success)' : 'var(--warn)' }}>{deltaDisp}</span>
        )}
      </div>

      <div className="lgraph__chart">
        <Spark baseline={baseline.value} snapshots={measure.snapshots} metric={active} good={good} />
      </div>

      <div className="lgraph__foot">
        <span className="lgraph__base mono">
          {baseline.value_display || ''}
          <Ic k="arrowR" size={11} />
          <b className="strong">{curDisp}</b>
        </span>
        {last && (
          <span className="lgraph__tag" style={{ color: good ? 'var(--success)' : 'var(--warn)' }}>
            <span className="dot" style={{ background: good ? 'var(--success)' : 'var(--warn)' }} />{good ? 'improving' : 'regressing'}
          </span>
        )}
      </div>
    </div>
  );
}

export default function MeasureView({ iid, data, onInitiativeUpdated }) {
  const [busy, setBusy] = useState('');
  const tm = (data && data.tracking_metric) || {};
  const measure = (data && data.measure) || {};
  const locked = !!measure.locked;
  const active = locked ? (measure.metric || {}) : tm;
  const hasMetric = !!(active && active.metric_name);

  const run = async (label, fn) => {
    setBusy(label);
    try {
      const out = await fn();
      const next = out && out.initiative ? out.initiative : out;
      if (next && onInitiativeUpdated) onInitiativeUpdated(next);
      return out;
    } catch (e) {
      toast(e.message || 'Something went wrong', { type: 'error' });
    } finally {
      setBusy('');
    }
  };

  // ── empty: the investigation found no measurable metric ──
  if (!hasMetric) {
    return (
      <div className="atmos-ui iv-ms">
        <EmptyState icon="target" title="No tracking metric yet">
          This investigation didn’t surface a measurable North-Star metric — there was no clean
          event funnel (e.g. an analytics conversion) to ground one. Re-run the investigation after
          connecting Amplitude/Mixpanel, or once more event data has synced.
        </EmptyState>
      </div>
    );
  }

  const status = measure.status || 'tracking';
  const sm = STATUS_META[status] || STATUS_META.tracking;
  const baseline = measure.baseline || {};
  const lower = active.direction === 'lower_better';
  const snaps = measure.snapshots || [];
  const last = snaps[snaps.length - 1];
  const d = last && last.delta_from_baseline;
  const nBad = typeof d === 'number' && !(lower ? d < 0 : d > 0) ? 1 : 0;

  return (
    <div className="atmos-ui iv-ms">
      {/* header — POST-SHIP eyebrow + Outcome graphs title */}
      <div className="block__head iv-ms-head">
        <div className="col gap1">
          <span className="eyebrow">{locked ? 'Post-ship' : 'North-star metric · derived at investigation'}</span>
          <h3>{locked ? 'Outcome graphs' : active.metric_name}</h3>
        </div>
        <span className="grow" />
        {locked
          ? <span className="status-pill iv-ms-status" style={{ '--c': sm.color }}><span className="dot" style={{ background: sm.color }} /> {sm.label}</span>
          : <span className="status-pill iv-ms-status iv-ms-status--cand"><Ic k="flask" size={13} /> Candidate</span>}
      </div>
      {locked && (
        <p className="faint iv-ms-sub">
          The metric this initiative set out to move, tracked since ship. This rolls up into Launches.
        </p>
      )}

      {!locked ? (
        <>
          {/* the math (candidate) */}
          <MathCard metric={active} />

          {/* lock bar */}
          <div className="card iv-ms-lockbar">
            <div className="iv-ms-lockbar-text">
              <b className="strong">Lock this as the baseline.</b> The value computed at investigation time ({active.value_display})
              becomes the immutable baseline, and Measure starts tracking how it moves.
            </div>
            <Button variant="accent" pill icon={<Ic k="lock" size={15} />} disabled={busy === 'lock'}
              onClick={() => run('lock', () => lockMeasure(iid))}>
              {busy === 'lock' ? 'Locking…' : 'Lock as baseline'}
            </Button>
          </div>
        </>
      ) : (
        <div className="iv-ms-grid">
          {/* main column */}
          <div className="iv-ms-col">
            <div className="lgrid iv-ms-lgrid">
              <OutcomeGraphCard active={active} baseline={baseline} measure={measure} />
            </div>

            {/* take a reading */}
            <div className="iv-ms-actions">
              <Button icon={<Ic k="refresh" size={14} />} disabled={busy === 'read'}
                onClick={() => run('read', async () => {
                  const out = await takeMeasureReading(iid, { current: true });
                  if (out?.reading) toast(`Reading: ${out.reading.value_display}`, { type: 'success' });
                  return out;
                })}>
                {busy === 'read' ? 'Measuring…' : 'Take a reading'}
              </Button>
            </div>

            {/* the math (locked) */}
            <MathCard metric={active} />

            {/* resolve */}
            <div className="iv-ms-resolve">
              <span className="eyebrow iv-ms-resolve-lbl">Resolution</span>
              <div className="iv-ms-resolve-btns">
                {['shipped', 'rolled_back', 'tracking'].map((s) => (
                  <Chip key={s} active={status === s} className="iv-ms-pill" role="button" tabIndex={0}
                    aria-disabled={busy === 's' + s}
                    onClick={() => busy === 's' + s ? null : run('s' + s, () => setMeasureStatus(iid, s))}>
                    {(STATUS_META[s] || {}).label || s}
                  </Chip>
                ))}
              </div>
              <Button variant="ghost" size="sm" className="iv-ms-unlock" disabled={busy === 'unlock'}
                onClick={async () => {
                  if (await confirmDialog('Unlock the baseline? The derived metric stays, but the baseline + readings are cleared.')) {
                    run('unlock', () => unlockMeasure(iid));
                  }
                }}>Unlock</Button>
            </div>
          </div>

          {/* right rail — target vs actual + verdict */}
          <div className="drail drail--flat iv-ms-drail">
            <div className="drail__card iv-ms-drail-card">
              <span className="eyebrow">Target vs actual</span>
              <div className="tk__row iv-ms-tkrow">
                <div className="col iv-ms-tkrow-l">
                  <span className="iv-ms-tkrow-name">Baseline (at investigation)</span>
                  <span className="mono faint iv-ms-tkrow-goal">{(baseline.locked_at || '').slice(0, 10) ? `locked ${(baseline.locked_at || '').slice(0, 10)}` : 'locked'}</span>
                </div>
                <span className="num strong iv-ms-tkrow-val">{baseline.value_display || ''}</span>
              </div>
              <div className="tk__row iv-ms-tkrow iv-ms-tkrow--last">
                <div className="col iv-ms-tkrow-l">
                  <span className="iv-ms-tkrow-name">Latest reading</span>
                  <span className="mono faint iv-ms-tkrow-goal">
                    {last ? (typeof d === 'number'
                      ? `${d > 0 ? '+' : ''}${active.type === 'rate' || active.type === 'percentage' ? `${(d * 100).toFixed(1)}pp` : d} vs baseline`
                      : (last.at || '').slice(0, 10)) : 'no readings yet'}
                  </span>
                </div>
                <span className="num strong iv-ms-tkrow-val" style={{ color: last ? (nBad ? 'var(--danger)' : 'var(--success)') : undefined }}>
                  {(last && last.value_display) || ''}
                </span>
              </div>
            </div>

            <div className="drail__card iv-ms-drail-card">
              <span className="eyebrow">Verdict</span>
              <div className="iv-ms-verdict">
                <span className={`dot ${nBad ? 'dot--warn' : 'dot--success'} iv-ms-vdot`} />
                <span className="iv-ms-verdict-txt">
                  {!last
                    ? 'No readings yet — take one to see how the metric is moving.'
                    : nBad
                      ? '1 metric regressing — hold before closing.'
                      : 'Goal trending in the right direction. Holding for one more cycle before closing.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
