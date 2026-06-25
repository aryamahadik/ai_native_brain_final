'use client';

/*
  Initiative → Measure. The 5th phase (Identify → Validate → Decide → Act → MEASURE).
  The North-Star tracking metric was DERIVED + COMPUTED during the investigation
  (brain/read/metric.py, the post-answer sidecar) and rides on the initiative as
  `tracking_metric` — with the FULL math: formula, numerator/denominator events, the window,
  the derivation reasoning, and the value computed AT investigation time (the natural
  baseline). This view shows that math, lets the PM LOCK it as the baseline, then tracks how
  the metric grows via readings (recompute the same recipe over a current window). OUR theme
  (design-system tokens, iv-ms-* classes).
*/

import { useState } from 'react';
import { lockMeasure, unlockMeasure, setMeasureStatus, takeMeasureReading } from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';

// ── inline icons (stroke, currentColor) ──
const G = {
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.4" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" strokeLinecap="round" /></>,
  up: <path d="M5 19V9m0 0l-3 3m3-3l3 3M12 19V5m0 0l-3 3m3-3l3 3M19 19v-6m0 0l-3 3m3-3l3 3" strokeLinecap="round" strokeLinejoin="round" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
  arrowDn: <path d="M12 5v14M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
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

const SUIT = {
  suitable:       { label: 'Suitable',       color: '#2f9e6b' },
  suggestive:     { label: 'Suggestive',     color: '#b8862f' },
  not_measurable: { label: 'Not measurable', color: '#8a8478' },
};
const CONF = { high: '#2f9e6b', medium: '#b8862f', low: '#8a8478' };
const STATUS_META = {
  tracking:    { label: 'Tracking',     color: '#3b7dd8' },
  shipped:     { label: 'Shipped',      color: '#2f9e6b' },
  rolled_back: { label: 'Rolled back',  color: '#c0492b' },
  paused:      { label: 'Paused',       color: '#8a8478' },
};

function fmtWindow(w) {
  const a = w && w.after;
  if (Array.isArray(a) && a.length === 2) {
    const d = (s) => (s || '').slice(0, 10);
    return `${d(a[0])} → ${d(a[1])}`;
  }
  return (w && w.source) || '—';
}

// ── receipt disclosure: the exact filter recipe behind a count ──
function Receipt({ side }) {
  const [open, setOpen] = useState(false);
  if (!side) return null;
  const r = side.recipe || {};
  return (
    <div className="iv-ms-receipt">
      <button className="iv-ms-receipt-btn" onClick={() => setOpen((o) => !o)}>
        <Ic k="receipt" size={13} /> {open ? 'Hide' : 'Show'} receipt
      </button>
      {open && (
        <div className="iv-ms-receipt-body">
          <div className="iv-ms-kv"><span>integration</span><b>{r.integration || side.integration}</b></div>
          <div className="iv-ms-kv"><span>field (dim)</span><b>{r.dim || side.dim}</b></div>
          <div className="iv-ms-kv"><span>method</span><b>{r.method || 'breakdown_sum'}</b></div>
          <div className="iv-ms-kv"><span>window</span><b>{Array.isArray(r.window) ? `${(r.window[0]||'').slice(0,10)} → ${(r.window[1]||'').slice(0,10)}` : 'corpus-wide'}</b></div>
          <div className="iv-ms-rows">
            {(side.rows || []).map((row, i) => (
              <span key={i} className="iv-ms-chip"><b>{row.value}</b> {row.count}</span>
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
  return (
    <div className="iv-ms-math">
      <div className="iv-ms-math-head">
        <div className="iv-ms-math-name">
          <Ic k="target" size={18} /> {metric.metric_name}
        </div>
        <div className={`iv-ms-bigval${lower ? ' lower' : ''}`}>
          <Ic k={lower ? 'arrowDn' : 'arrowUp'} size={18} />
          <span>{metric.value_display}</span>
        </div>
      </div>
      {metric.definition && <p className="iv-ms-def">{metric.definition}</p>}

      <div className="iv-ms-formula"><code>{metric.formula}</code></div>

      <div className="iv-ms-sides">
        <div className="iv-ms-side">
          <div className="iv-ms-side-top"><span>Numerator</span><b>{metric.numerator?.count}</b></div>
          <div className="iv-ms-side-ev">{(metric.numerator?.events || []).join(' + ')}</div>
          <Receipt side={metric.numerator} />
        </div>
        {metric.denominator ? (
          <div className="iv-ms-side">
            <div className="iv-ms-side-top"><span>Denominator</span><b>{metric.denominator?.count}</b></div>
            <div className="iv-ms-side-ev">{(metric.denominator?.events || []).join(' + ')}</div>
            <Receipt side={metric.denominator} />
          </div>
        ) : (
          <div className="iv-ms-side iv-ms-side--muted">
            <div className="iv-ms-side-top"><span>Type</span><b>count</b></div>
            <div className="iv-ms-side-ev">a volume metric (no denominator)</div>
          </div>
        )}
      </div>

      {metric.derivation_reasoning && (
        <div className="iv-ms-why">
          <div className="iv-ms-why-lbl">Why this metric</div>
          <p>{metric.derivation_reasoning}</p>
        </div>
      )}

      <div className="iv-ms-meta">
        <span className="iv-ms-badge" style={{ '--c': suit.color }}>{suit.label}</span>
        {conf && <span className="iv-ms-badge" style={{ '--c': CONF[conf] || '#8a8478' }}>{conf} confidence</span>}
        {typeof N === 'number' && <span className="iv-ms-tag">N = {N}</span>}
        {(metric.scope_integrations || []).map((s) => <span key={s} className="iv-ms-tag">{s}</span>)}
        <span className="iv-ms-tag">window: {fmtWindow(metric.window)}</span>
        {capped && <span className="iv-ms-tag iv-ms-tag--warn">sampled (cap)</span>}
        {metric.source === 'deterministic_fallback' && <span className="iv-ms-tag">auto-derived</span>}
      </div>
    </div>
  );
}

// ── readings trend (hand-rolled SVG; baseline anchor line + the snapshot series) ──
function Trend({ baseline, snapshots, metric }) {
  const pts = (snapshots || []).filter((s) => typeof s.value === 'number');
  if (!pts.length) return <div className="iv-ms-trend-empty">No readings yet — take one to start the growth line.</div>;
  const pct = metric?.type === 'rate' || metric?.type === 'percentage';
  const vals = pts.map((p) => p.value).concat(typeof baseline === 'number' ? [baseline] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 0.1; hi += Math.abs(hi) * 0.1 || 0.1; }
  const W = 640, H = 150, P = 28;
  const x = (i) => P + (pts.length === 1 ? (W - 2 * P) / 2 : (i / (pts.length - 1)) * (W - 2 * P));
  const y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const disp = (v) => (pct ? `${(v * 100).toFixed(1)}%` : `${v}`);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const lower = metric?.direction === 'lower_better';
  return (
    <svg className="iv-ms-trend" viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet">
      {typeof baseline === 'number' && (
        <>
          <line x1={P} x2={W - P} y1={y(baseline)} y2={y(baseline)} className="iv-ms-baseline" strokeDasharray="4 4" />
          <text x={W - P} y={y(baseline) - 5} textAnchor="end" className="iv-ms-axis">baseline {disp(baseline)}</text>
        </>
      )}
      <path d={line} className={`iv-ms-curve${lower ? ' lower' : ''}`} fill="none" />
      {pts.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.value)} r="3.4" className={`iv-ms-pt${lower ? ' lower' : ''}`} />
          {(i === pts.length - 1) && <text x={x(i)} y={y(p.value) - 8} textAnchor="middle" className="iv-ms-axis">{disp(p.value)}</text>}
        </g>
      ))}
    </svg>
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
      <div className="iv-ms">
        <div className="iv-ms-empty">
          <div className="iv-ms-empty-ic"><Ic k="target" size={22} /></div>
          <div className="iv-ms-empty-title">No tracking metric yet</div>
          <p>This investigation didn’t surface a measurable North-Star metric — there was no clean
            event funnel (e.g. an analytics conversion) to ground one. Re-run the investigation after
            connecting Amplitude/Mixpanel, or once more event data has synced.</p>
        </div>
      </div>
    );
  }

  const status = measure.status || 'tracking';
  const sm = STATUS_META[status] || STATUS_META.tracking;
  const baseline = measure.baseline || {};

  return (
    <div className="iv-ms">
      {/* header */}
      <div className="iv-ms-top">
        <div>
          <div className="iv-ms-eyebrow">North-Star metric · derived at investigation</div>
          <h3 className="iv-ms-title">{active.metric_name}</h3>
        </div>
        {locked
          ? <span className="iv-ms-status" style={{ '--c': sm.color }}><Ic k="dot" size={10} fill /> {sm.label}</span>
          : <span className="iv-ms-status iv-ms-status--cand"><Ic k="flask" size={13} /> Candidate</span>}
      </div>

      {/* the math */}
      <MathCard metric={active} />

      {/* lock / actions */}
      {!locked ? (
        <div className="iv-ms-lockbar">
          <div className="iv-ms-lockbar-text">
            <b>Lock this as the baseline.</b> The value computed at investigation time ({active.value_display})
            becomes the immutable baseline, and Measure starts tracking how it moves.
          </div>
          <button className="iv-ms-btn iv-ms-btn--primary" disabled={busy === 'lock'}
            onClick={() => run('lock', () => lockMeasure(iid))}>
            <Ic k="lock" size={15} /> {busy === 'lock' ? 'Locking…' : 'Lock as baseline'}
          </button>
        </div>
      ) : (
        <>
          {/* baseline + latest */}
          <div className="iv-ms-stats">
            <div className="iv-ms-stat">
              <div className="iv-ms-stat-lbl">Baseline (at investigation)</div>
              <div className="iv-ms-stat-val">{baseline.value_display || '—'}</div>
              <div className="iv-ms-stat-sub">locked {(baseline.locked_at || '').slice(0, 10)}</div>
            </div>
            {(() => {
              const snaps = measure.snapshots || [];
              const last = snaps[snaps.length - 1];
              if (!last) return (
                <div className="iv-ms-stat iv-ms-stat--muted">
                  <div className="iv-ms-stat-lbl">Latest reading</div>
                  <div className="iv-ms-stat-val">—</div>
                  <div className="iv-ms-stat-sub">no readings yet</div>
                </div>
              );
              const d = last.delta_from_baseline;
              const up = typeof d === 'number' && d > 0;
              const lower = active.direction === 'lower_better';
              const good = typeof d === 'number' && (lower ? d < 0 : d > 0);
              return (
                <div className="iv-ms-stat">
                  <div className="iv-ms-stat-lbl">Latest reading</div>
                  <div className="iv-ms-stat-val">{last.value_display || '—'}</div>
                  <div className="iv-ms-stat-sub" style={{ color: typeof d === 'number' ? (good ? '#2f9e6b' : '#c0492b') : undefined }}>
                    {typeof d === 'number'
                      ? `${up ? '+' : ''}${active.type === 'rate' || active.type === 'percentage' ? `${(d * 100).toFixed(1)}pp` : d} vs baseline`
                      : (last.at || '').slice(0, 10)}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* trend */}
          <div className="iv-ms-card">
            <div className="iv-ms-card-head">
              <span>Growth over time</span>
              <button className="iv-ms-btn" disabled={busy === 'read'}
                onClick={() => run('read', async () => {
                  const out = await takeMeasureReading(iid, { current: true });
                  if (out?.reading) toast(`Reading: ${out.reading.value_display}`, { type: 'success' });
                  return out;
                })}>
                <Ic k="refresh" size={14} /> {busy === 'read' ? 'Measuring…' : 'Take a reading'}
              </button>
            </div>
            <Trend baseline={baseline.value} snapshots={measure.snapshots} metric={active} />
          </div>

          {/* resolve */}
          <div className="iv-ms-resolve">
            <span className="iv-ms-resolve-lbl">Resolution</span>
            <div className="iv-ms-resolve-btns">
              {['shipped', 'rolled_back', 'tracking'].map((s) => (
                <button key={s} className={`iv-ms-pill${status === s ? ' on' : ''}`} disabled={busy === 's' + s}
                  style={status === s ? { '--c': (STATUS_META[s] || {}).color } : undefined}
                  onClick={() => run('s' + s, () => setMeasureStatus(iid, s))}>
                  {(STATUS_META[s] || {}).label || s}
                </button>
              ))}
            </div>
            <button className="iv-ms-unlock" disabled={busy === 'unlock'}
              onClick={async () => {
                if (await confirmDialog('Unlock the baseline? The derived metric stays, but the baseline + readings are cleared.')) {
                  run('unlock', () => unlockMeasure(iid));
                }
              }}>Unlock</button>
          </div>
        </>
      )}
    </div>
  );
}
