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
    <></>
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
    <div >
      <button  onClick={() => setOpen((o) => !o)}>
        <Ic k="receipt" size={13} /> {open ? 'Hide' : 'Show'} receipt
      </button>
      {open && (
        <div >
          <div ><span >integration</span><b >{r.integration || side.integration}</b></div>
          <div ><span >field (dim)</span><b >{r.dim || side.dim}</b></div>
          <div ><span >method</span><b >{r.method || 'breakdown_sum'}</b></div>
          <div ><span >window</span><b >{Array.isArray(r.window) ? `${(r.window[0]||'').slice(0,10)} → ${(r.window[1]||'').slice(0,10)}` : 'corpus-wide'}</b></div>
          <div >
            {(side.rows || []).map((row, i) => (
              <Chip key={i} mono ><b>{row.value}</b> {row.count}</Chip>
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
    <div >
      <span >The math</span>
      <div >
        <div >
          <Ic k="target" size={18} /> {metric.metric_name}
        </div>
        <div >
          <Ic k={lower ? 'arrowDn' : 'arrowUp'} size={18} />
          <span >{metric.value_display}</span>
        </div>
      </div>
      {metric.definition && <p >{metric.definition}</p>}

      <div ><code >{metric.formula}</code></div>

      <KPIs >
        <div >
          <span >Numerator</span>
          <span >{metric.numerator?.count}</span>
          <div >{(metric.numerator?.events || []).join(' + ')}</div>
          <Receipt side={metric.numerator} />
        </div>
        {metric.denominator ? (
          <div >
            <span >Denominator</span>
            <span >{metric.denominator?.count}</span>
            <div >{(metric.denominator?.events || []).join(' + ')}</div>
            <Receipt side={metric.denominator} />
          </div>
        ) : (
          <div >
            <span >Type</span>
            <span >count</span>
            <div >a volume metric (no denominator)</div>
          </div>
        )}
      </KPIs>

      {metric.derivation_reasoning && (
        <div >
          <div >Why this metric</div>
          <p>{metric.derivation_reasoning}</p>
        </div>
      )}

      <div >
        <span  >{suit.label}</span>
        {conf && <span  >{conf} confidence</span>}
        {typeof N === 'number' && <Chip mono >N = {N}</Chip>}
        {(metric.scope_integrations || []).map((s) => <Chip key={s} mono >{s}</Chip>)}
        {win && <Chip mono >window: {win}</Chip>}
        {capped && <Chip mono >sampled (cap)</Chip>}
        {metric.source === 'deterministic_fallback' && <Chip mono >auto-derived</Chip>}
      </div>
    </div>
  );
}

// ── outcome-graph sparkline (baseline anchor + the reading series), interactive crosshair ──
function Spark({ baseline, snapshots, metric, good }) {
  const pts = (snapshots || []).filter((s) => typeof s.value === 'number');
  const [hover, setHover] = useState(null);
  if (!pts.length) return <div >No readings yet — take one to start the growth line.</div>;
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
    <div  onMouseLeave={() => setHover(null)}>
      <></>
      {hover != null && pts[hover] && (
        <>
          <div   />
          <div  >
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
    <div >
      <div >
        <div >
          <div >{active.metric_name}</div>
          <div >{shipDate ? `shipped ${shipDate}` : 'shipped'}</div>
        </div>
        {deltaDisp && (
          <span  >{deltaDisp}</span>
        )}
      </div>

      <div >
        <Spark baseline={baseline.value} snapshots={measure.snapshots} metric={active} good={good} />
      </div>

      <div >
        <span >
          {baseline.value_display || ''}
          <Ic k="arrowR" size={11} />
          <b >{curDisp}</b>
        </span>
        {last && (
          <span  >
            <span   />{good ? 'improving' : 'regressing'}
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
      <div >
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
    <div >
      {/* header — POST-SHIP eyebrow + Outcome graphs title */}
      <div >
        <div >
          <span >{locked ? 'Post-ship' : 'North-star metric · derived at investigation'}</span>
          <h3>{locked ? 'Outcome graphs' : active.metric_name}</h3>
        </div>
        <span  />
        {locked
          ? <span  ><span   /> {sm.label}</span>
          : <span ><Ic k="flask" size={13} /> Candidate</span>}
      </div>
      {locked && (
        <p >
          The metric this initiative set out to move, tracked since ship. This rolls up into Launches.
        </p>
      )}

      {!locked ? (
        <>
          {/* the math (candidate) */}
          <MathCard metric={active} />

          {/* lock bar */}
          <div >
            <div >
              <b >Lock this as the baseline.</b> The value computed at investigation time ({active.value_display})
              becomes the immutable baseline, and Measure starts tracking how it moves.
            </div>
            <Button variant="accent" pill icon={<Ic k="lock" size={15} />} disabled={busy === 'lock'}
              onClick={() => run('lock', () => lockMeasure(iid))}>
              {busy === 'lock' ? 'Locking…' : 'Lock as baseline'}
            </Button>
          </div>
        </>
      ) : (
        <div >
          {/* main column */}
          <div >
            <div >
              <OutcomeGraphCard active={active} baseline={baseline} measure={measure} />
            </div>

            {/* take a reading */}
            <div >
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
            <div >
              <span >Resolution</span>
              <div >
                {['shipped', 'rolled_back', 'tracking'].map((s) => (
                  <Chip key={s} active={status === s}  role="button" tabIndex={0}
                    aria-disabled={busy === 's' + s}
                    onClick={() => busy === 's' + s ? null : run('s' + s, () => setMeasureStatus(iid, s))}>
                    {(STATUS_META[s] || {}).label || s}
                  </Chip>
                ))}
              </div>
              <Button variant="ghost" size="sm"  disabled={busy === 'unlock'}
                onClick={async () => {
                  if (await confirmDialog('Unlock the baseline? The derived metric stays, but the baseline + readings are cleared.')) {
                    run('unlock', () => unlockMeasure(iid));
                  }
                }}>Unlock</Button>
            </div>
          </div>

          {/* right rail — target vs actual + verdict */}
          <div >
            <div >
              <span >Target vs actual</span>
              <div >
                <div >
                  <span >Baseline (at investigation)</span>
                  <span >{(baseline.locked_at || '').slice(0, 10) ? `locked ${(baseline.locked_at || '').slice(0, 10)}` : 'locked'}</span>
                </div>
                <span >{baseline.value_display || ''}</span>
              </div>
              <div >
                <div >
                  <span >Latest reading</span>
                  <span >
                    {last ? (typeof d === 'number'
                      ? `${d > 0 ? '+' : ''}${active.type === 'rate' || active.type === 'percentage' ? `${(d * 100).toFixed(1)}pp` : d} vs baseline`
                      : (last.at || '').slice(0, 10)) : 'no readings yet'}
                  </span>
                </div>
                <span  >
                  {(last && last.value_display) || ''}
                </span>
              </div>
            </div>

            <div >
              <span >Verdict</span>
              <div >
                <span  />
                <span >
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
