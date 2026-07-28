'use client';

/*
  Initiative → Measure. The 5th phase (Identify → Validate → Decide → Act → MEASURE).
  The North-Star tracking metric was DERIVED + COMPUTED during the investigation
  (brain/read/metric.py, the post-answer sidecar) and rides on the initiative as
  `tracking_metric` — with the FULL math: formula, numerator/denominator events, the window,
  the derivation reasoning, and the value computed AT investigation time (the natural
  baseline). This view shows that math, lets the PM LOCK it as the baseline, then tracks how
  the metric grows via readings (recompute the same recipe over a current window).

  Restyled onto the app3 "Measure pane" language (POST-SHIP outcome graphs): an eyebrow +
  title header carrying the SHIPPED action (other resolutions + Unlock sit behind the ⋯ beside
  it), then full-width outcome-graph cards (sparkline + baseline→current + IMPROVING/REGRESSING
  tag). The old Resolution row and the TARGET-vs-ACTUAL / VERDICT rail are gone — the graph
  already tells the baseline→current story and reveals the full math on hover. Data/logic
  unchanged.
*/

import { useState, useRef, useId } from 'react';
import {
  lockMeasure, unlockMeasure, setMeasureStatus, takeMeasureReading,
  setMeasureInterval, MEASURE_INTERVALS,
} from '@/lib/initiativesApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, Chip, EmptyState, Icon, Select } from '@/components/atmos-ui';
import { DataLink, hasDataFilter } from './dataLink';

const xs = { fontSize: 'var(--t-xs)' };

// A metric side (numerator/denominator) → its Data filter. The metric carries a breakdown RECIPE
// (integration + field dim + values + window), not signal ids, and /api/data has no field-value/window
// filter — so the honest drill is the source INTEGRATION('s) records. The scope banner shows the real count.
function metricSideFilter(side, metric, label) {
  if (!side) return {};
  const integ = (side.recipe && side.recipe.integration) || side.integration;
  const integs = integ ? [integ] : ((metric && metric.scope_integrations) || []);
  const filter = { title: label };
  if (integs.length) filter.integrations = integs.filter(Boolean);
  return filter;
}

// suitability / confidence / status → neutral ink tones (orange reserved for the hero + primary CTA)
const SUIT = {
  suitable:       { label: 'Suitable',       color: 'var(--success)' },
  suggestive:     { label: 'Suggestive',     color: 'var(--warn)' },
  not_measurable: { label: 'Not measurable', color: 'var(--text-3)' },
};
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
    <div style={{ marginTop: 6 }}>
      <button type="button" className="rlink__a" style={{ ...xs, background: 'none', border: 0, cursor: 'pointer', padding: 0, color: 'var(--text-2)' }} onClick={() => setOpen((o) => !o)}>
        <Icon name="doc" size={13} /> {open ? 'Hide' : 'Show'} receipt
      </button>
      {open && (
        <div className="col gap1" style={{ marginTop: 6, padding: '8px 10px', border: '1px solid var(--hairline)', borderRadius: 6 }}>
          <div className="row gap2" style={xs}><span className="metric__label">integration</span><b className="mono">{r.integration || side.integration}</b></div>
          <div className="row gap2" style={xs}><span className="metric__label">field (dim)</span><b className="mono">{r.dim || side.dim}</b></div>
          <div className="row gap2" style={xs}><span className="metric__label">method</span><b className="mono">{r.method || 'breakdown_sum'}</b></div>
          <div className="row gap2" style={xs}><span className="metric__label">window</span><b className="mono">{Array.isArray(r.window) ? `${(r.window[0]||'').slice(0,10)} → ${(r.window[1]||'').slice(0,10)}` : 'corpus-wide'}</b></div>
          <div className="row gap1 wrap" style={{ marginTop: 4 }}>
            {(side.rows || []).map((row, i) => (
              <Chip key={i} mono><b>{row.value}</b> {row.count}</Chip>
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
    <div className="block block--box">
      <div className="block__head"><span className="eyebrow">The math</span></div>
      <div className="row between" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
        <div className="row gap2" style={{ fontSize: 'var(--t-sm)' }}>
          <Icon name="target" size={18} /> {metric.metric_name}
        </div>
        <div className="row gap2">
          <Icon name={lower ? 'arrowDn' : 'arrowUp'} size={18} />
          <span className="num strong" style={{ fontSize: 20 }}>{metric.value_display}</span>
        </div>
      </div>
      {metric.definition && <p className="faint" style={xs}>{metric.definition}</p>}

      <div style={{ margin: '10px 0' }}><code className="mono" style={{ fontSize: 12, color: 'var(--text-2)' }}>{metric.formula}</code></div>

      <div className="kpis" style={{ marginTop: 4 }}>
        {(() => {
          const numFilter = metricSideFilter(metric.numerator, metric, `${metric.metric_name} · numerator`);
          const denFilter = metricSideFilter(metric.denominator, metric, `${metric.metric_name} · denominator`);
          return (
            <>
              <div className="kpi">
                <span className="kpi__l">Numerator</span>
                <span className="kpi__v">
                  {hasDataFilter(numFilter)
                    ? <DataLink filter={numFilter} className="iv-datalink--num">{metric.numerator?.count}</DataLink>
                    : metric.numerator?.count}
                </span>
                <div className="faint" style={xs}>{(metric.numerator?.events || []).join(' + ')}</div>
                <Receipt side={metric.numerator} />
              </div>
              {metric.denominator ? (
                <div className="kpi">
                  <span className="kpi__l">Denominator</span>
                  <span className="kpi__v">
                    {hasDataFilter(denFilter)
                      ? <DataLink filter={denFilter} className="iv-datalink--num">{metric.denominator?.count}</DataLink>
                      : metric.denominator?.count}
                  </span>
                  <div className="faint" style={xs}>{(metric.denominator?.events || []).join(' + ')}</div>
                  <Receipt side={metric.denominator} />
                </div>
              ) : (
                <div className="kpi">
                  <span className="kpi__l">Type</span>
                  <span className="kpi__v">count</span>
                  <div className="faint" style={xs}>a volume metric (no denominator)</div>
                </div>
              )}
            </>
          );
        })()}
      </div>

      {metric.derivation_reasoning && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--hairline)' }}>
          <div className="metric__label" style={{ marginBottom: 4 }}>Why this metric</div>
          <p style={{ fontSize: 'var(--t-sm)' }}>{metric.derivation_reasoning}</p>
        </div>
      )}

      <div className="row gap2 wrap" style={{ marginTop: 12 }}>
        <span className="chip chip--mono" style={{ color: suit.color, borderColor: suit.color }}>{suit.label}</span>
        {conf && <span className="chip chip--mono">{conf} confidence</span>}
        {typeof N === 'number' && <Chip mono>N = {N}</Chip>}
        {(metric.scope_integrations || []).map((s) => <Chip key={s} mono>{s}</Chip>)}
        {win && <Chip mono>window: {win}</Chip>}
        {capped && <Chip mono>sampled (cap)</Chip>}
        {metric.source === 'deterministic_fallback' && <Chip mono>auto-derived</Chip>}
      </div>
    </div>
  );
}

// ── interactive line sparkline. Hovering a point shows a COMPACT tooltip: the reading value + a
// SHORT metric summary (name · formula · meta) — like a normal chart hover, NOT the full math card. ──
function Sparkline({ values, color, format, labels, summary = null, w = 320, h = 78 }) {
  const max = Math.max(...values), min = Math.min(...values), rng = (max - min) || 1;
  const coords = values.map((v, i) => ({ x: values.length > 1 ? (i / (values.length - 1)) * w : w / 2, y: h - ((v - min) / rng) * (h - 3) - 1.5 }));
  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const data = values.map((v, i) => ({ x: coords[i].x / w, y: coords[i].y / h, v: format(v, i), l: labels[i] }));
  const ref = useRef(null);
  const gid = useId().replace(/:/g, '');            // unique per card; ids must not collide in one page
  const [hover, setHover] = useState(null);
  function move(clientX) {
    const el = ref.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    let idx = 0, best = Infinity;
    data.forEach((d, i) => { const g = Math.abs(d.x - frac); if (g < best) { best = g; idx = i; } });
    setHover(idx);
  }
  const p = hover != null ? data[hover] : null;
  const left = p ? `${p.x * 100}%` : '0';
  // keep the tip on-screen: flip its horizontal anchor near the edges
  const anchor = p ? (p.x > 0.72 ? 'end' : p.x < 0.28 ? 'start' : 'mid') : 'mid';
  // A point near the TOP of the chart has no room above it — the tip would escape the card, which
  // is exactly what a falling metric does at its baseline (the highest value, i.e. y near 0).
  const vpos = p && p.y < 0.42 ? 'below' : 'above';
  return (
    <div ref={ref} className={`spark${hover != null ? ' spark--on' : ''}`} onMouseMove={(e) => move(e.clientX)} onMouseLeave={() => setHover(null)}>
      {/* preserveAspectRatio="none" + a FIXED css height stops the chart scaling its own height with
          the card. The svg was `height:auto` over a 320x78 viewBox, so on the full-width north-star
          card (~1940px) it resolved to ~473px tall — and the stroke scaled with it, rendering a
          1.5px line at ~9px. `non-scaling-stroke` keeps the line exactly 1.5px at any width, which
          is the whole point of a sparkline: the SHAPE stretches, the ink does not. */}
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.16" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={`0,${h} ${pts} ${w},${h}`} fill={`url(#${gid})`} />
        <polyline points={pts} stroke={color} strokeWidth={1.5} strokeLinecap="round"
                  strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="spark__cross" style={{ left }} />
      <span className="spark__dot" style={{ left, top: p ? `${p.y * 100}%` : 0, background: color }} />
      <span className={`spark__tip spark__tip--${anchor} spark__tip--${vpos}`} style={{ left, top: p ? `${p.y * 100}%` : 0 }}>
        {p && (
          <>
            <span className="spark__tip-head"><b>{p.v}</b><span>{p.l}</span></span>
            {summary && summary.name ? <span className="spark__tip-name">{summary.name}</span> : null}
            {summary && summary.formula ? <code className="spark__tip-f">{summary.formula}</code> : null}
            {summary && summary.meta ? <span className="spark__tip-meta">{summary.meta}</span> : null}
          </>
        )}
      </span>
    </div>
  );
}

function Spark({ baseline, snapshots, metric, stroke }) {
  const raw = (snapshots || []).filter((s) => typeof s.value === 'number');
  const bval = typeof baseline?.value === 'number' ? baseline.value
    : (typeof baseline === 'number' ? baseline : null);
  /* THE BASELINE IS POINT ZERO OF THE SERIES. Plotting only the snapshots meant a metric with ONE
     reading had ONE point — and a single point draws no line at all, which is why this card showed
     an empty graph while the Launches card (whose server-built `series` already leads with the
     baseline) drew the green line correctly from the same data. It also mislabelled that lone
     reading "baseline", since the label rule assumes index 0 IS the baseline.
     Leading with it gives both: a real line from where the metric started to where it is now, and
     honest labels — baseline, reading 1, reading 2, latest.

     With nothing measured yet the baseline is duplicated so a flat line still draws. Both points
     are the same number, so that asserts no movement that did not happen. */
  const head = bval === null ? [] : [{ value: bval, at: baseline?.at, _isBaseline: true }];
  let pts = raw.length ? [...head, ...raw]
    : (head.length ? [...head, { ...head[0] }] : []);
  // A single point draws no line — duplicate it so the chart is never blank. (Reachable only for a
  // reading with no baseline; a locked metric always has one.)
  if (pts.length === 1) pts = [pts[0], { ...pts[0] }];
  if (!pts.length) return <div className="faint" style={{ ...xs, padding: '20px 0' }}>No readings yet — take one to start the growth line.</div>;
  const pct = metric?.type === 'rate' || metric?.type === 'percentage';
  const values = pts.map((p) => p.value);
  const disp = (v) => (pct ? `${(v * 100).toFixed(1)}%` : `${v}`);
  const labels = pts.map((p, i) => (i === 0 || p._isBaseline ? 'baseline'
    : i === pts.length - 1 ? 'latest' : `reading ${i}`));
  // The card owns the verdict; the line must agree with the tag beside it. Hardcoded green meant
  // a regressing metric drew a green line under a red "regressing" label.
  const col = stroke || 'var(--text-3)';
  // a SHORT hover summary of the metric — name · formula · a one-line meta (type · N · integrations · window)
  const N = metric?.suitability?.sample_size;
  const win = fmtWindow(metric?.window);
  const meta = [metric?.type || 'count', (typeof N === 'number' ? `N=${N}` : null),
    ...((metric?.scope_integrations) || []), (win ? win : null)].filter(Boolean).join(' · ');
  const summary = metric ? { name: metric.metric_name, formula: metric.formula, meta } : null;
  return <Sparkline values={values} color={col} format={disp} labels={labels} summary={summary} />;
}

// ── one outcome-graph card (the app3 `.lgraph` — metric + delta, sparkline, baseline→current, tag) ──

function OutcomeGraphCard({ active, baseline, measure }) {
  const lower = active.direction === 'lower_better';
  const pct = active.type === 'rate' || active.type === 'percentage';
  const snaps = measure.snapshots || [];
  const last = snaps[snaps.length - 1];
  const d = last && last.delta_from_baseline;
  /* The verdict is THREE-way and the backend already computed it, direction-aware. This used to be
     a two-way boolean (`good = lower ? d < 0 : d > 0`), so EQUALITY LOST: a reading that moved
     nothing scored `good = false` and rendered as a red "regressing" chip. That is how "no new
     data" reached the screen as a regression even after the reading itself was fixed — the server
     was sending `trend_vs_baseline: 'flat'` and `measured: false`, and nothing here read them. */
  const verdict = !last ? null
    : last.measured === false ? 'holding'
      : last.trend_vs_baseline || (typeof d === 'number'
        ? (d === 0 ? 'flat' : (((d < 0) === lower) ? 'improving' : 'worsening'))
        : null);
  const VCOL = { improving: 'var(--success)', worsening: 'var(--danger)' };
  const col = VCOL[verdict] || 'var(--text-3)';
  const VLABEL = {
    improving: 'improving', worsening: 'regressing', flat: 'no change',
    // A move that clears neither the confidence interval nor the practical threshold is its OWN
    // state. Collapsing it into improving/regressing is how noise gets reported as a result.
    inconclusive: 'not conclusive yet',
  };
  const HOLD_LABEL = {
    insufficient_data: 'not enough data',
    degenerate_denominator: 'incomplete population',
    stale_data: 'data has stopped',
    no_new_data: 'no new data',
  };
  const holdLabel = (last && HOLD_LABEL[last.status]) || 'no new data';
  const tagLabel = verdict === 'holding' ? holdLabel : VLABEL[verdict];
  // The receipt for the tag — why it says what it says. The server already wrote the sentence.
  const tagWhy = last && (last.status_detail || last.inconclusive_because) || '';
  const ciDisp = last && Array.isArray(last.ci) && pct
    ? `95% CI ${(last.ci[0] * 100).toFixed(1)}–${(last.ci[1] * 100).toFixed(1)}%` : '';
  // A hold measured nothing, so a delta against the baseline is not a result — showing it is what
  // made an unmeasured reading look like movement.
  const deltaDisp = (verdict !== 'holding' && typeof d === 'number')
    ? `${d > 0 ? '+' : ''}${pct ? `${(d * 100).toFixed(1)}%` : d}`
    : null;

  const shipDate = (baseline.locked_at || '').slice(0, 10);
  // With no reading at all there is no "latest" — printing the baseline on BOTH sides of the arrow
  // asserts a measurement that never happened, right beside the card's own "no readings" state.
  const hasReading = !!last && typeof last.value === 'number';
  const curDisp = hasReading ? (last.value_display || '') : '';
  return (
    <div className="lgraph">
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{active.metric_name}</div>
          <div className="lgraph__from mono">{shipDate ? `shipped ${shipDate}` : 'shipped'}</div>
        </div>
        {deltaDisp && (
          <span className="lgraph__delta" style={{ color: col }}>{deltaDisp}</span>
        )}
      </div>

      <div className="lgraph__chart">
        <Spark baseline={baseline.value} snapshots={measure.snapshots} metric={active} stroke={col} />
      </div>

      <div className="lgraph__foot">
        <span className="lgraph__base">
          {hasReading
            ? <>{baseline.value_display || ''} <Icon name="arrowR" size={11} /> <b className="strong">{curDisp}</b></>
            : <>baseline <b className="strong">{baseline.value_display || ''}</b></>}
          {ciDisp && <span className="faint" style={{ marginLeft: 6 }}>{ciDisp}</span>}
        </span>
        {tagLabel && (
          <span className="lgraph__tag" style={{ color: col }} title={tagWhy || undefined}>
            <span className="dot" style={{ background: col }} />{tagLabel}
          </span>
        )}
      </div>
    </div>
  );
}

// `external_web` is the role metric_alloc v3 emits; without it the external slot's eyebrow falls
// through to a generic 'Metric'.
const ROLE_EYE = { northstar: 'North star', supporting: 'Supporting', external: 'External',
                   external_web: 'External' };

// The metric SET as uniform slots: locked → measure.metrics (frozen def + baseline + snapshots);
// candidate → tracking_metric.metric_set (northstar + supporting + external); legacy → the lone metric.
function metricSetSlots(tm, measure) {
  if (measure && measure.locked && Array.isArray(measure.metrics) && measure.metrics.length) {
    return measure.metrics
      .filter((s) => s && (s.metric || {}).metric_name)
      .map((s) => ({ slot_id: s.slot_id || 'main', role: s.role || 'northstar',
        metric: s.metric || {}, baseline: s.baseline || {}, snapshots: s.snapshots || [] }));
  }
  // legacy locked doc (pre-metric_set): no measure.metrics — build the main slot from the mirror so
  // the frozen baseline + tracked readings render (mirrors the backend fallback in add_measure_snapshot).
  if (measure && measure.locked && (measure.metric || {}).metric_name) {
    return [{ slot_id: 'main', role: 'northstar', metric: measure.metric,
      baseline: measure.baseline || {}, snapshots: measure.snapshots || [] }];
  }
  const mset = tm && tm.metric_set && typeof tm.metric_set === 'object' ? tm.metric_set : null;
  // Same v2/v3 shape split as Overview: v3 ships an ordered `slots` ARRAY, v2 named keys. Reading
  // only the named keys yielded [undefined] AND made the bare-metric fallback unreachable (mset is
  // truthy), so an UNLOCKED initiative showed no candidate metrics at all. Unreached while locked,
  // which is why it stayed hidden.
  const defs = (mset && Array.isArray(mset.slots) && mset.slots.length)
    ? mset.slots
    : (mset && (mset.northstar || mset.supporting || mset.external)
        ? [mset.northstar, ...(mset.supporting || []), ...(mset.external ? [mset.external] : [])]
        : (tm && tm.metric_name ? [{ ...tm, role: 'northstar', slot_id: 'main' }] : []));
  return defs.filter((m) => m && m.metric_name)
    .map((m) => ({ slot_id: m.slot_id || 'main', role: m.role || 'northstar', metric: m, baseline: {}, snapshots: [] }));
}

// the external metric's receipt (source + keywords + corpus) — it has no signal_clean recipe
function ExternalDetail({ metric }) {
  const es = metric.external_source || {};
  return (
    <div className="col gap1" style={{ marginTop: 8, padding: '8px 10px', border: '1px solid var(--hairline)', borderRadius: 6 }}>
      <div className="row gap2" style={xs}><span className="metric__label">source</span><b className="mono">{es.tool || 'web scrape'}</b></div>
      <div className="row gap2" style={xs}><span className="metric__label">keywords</span><b className="mono">{(es.keywords || []).join(', ') || '—'}</b></div>
      {typeof es.corpus === 'number' && (
        <div className="row gap2" style={xs}><span className="metric__label">corpus</span><b className="mono">{es.corpus} items · {es.matched || 0} matched</b></div>
      )}
      {metric.derivation_reasoning && <p style={{ fontSize: 'var(--t-sm)' }}>{metric.derivation_reasoning}</p>}
    </div>
  );
}

// a compact supporting/external card (value + delta + expandable math)
function CompactMetric({ slot }) {
  const m = slot.metric || {};
  const [open, setOpen] = useState(false);
  const dir = m.delta_direction;
  const col = dir === 'good' ? 'var(--success)' : dir === 'bad' ? 'var(--danger)' : 'var(--text-3)';
  const external = slot.role === 'external';
  const awaiting = external && m.status === 'awaiting_data';
  return (
    <div className="block block--box" style={{ padding: 14 }}>
      <div className="row between" style={{ alignItems: 'baseline' }}>
        <span className="eyebrow">{ROLE_EYE[slot.role] || 'Metric'}</span>
        <span className="num strong" style={{ fontSize: 18 }}>{awaiting ? '—' : (m.value_display || '—')}</span>
      </div>
      <div className="strong" style={{ fontSize: 'var(--t-sm)', marginTop: 2 }}>{m.metric_name}</div>
      {awaiting ? (
        <p className="faint" style={{ ...xs, marginTop: 4 }}>Awaiting external data — scrape a source to populate.</p>
      ) : m.delta_display ? (
        <span className="chip chip--mono" style={{ color: col, borderColor: col, marginTop: 6 }}>{m.delta_display}</span>
      ) : null}
      <button type="button" className="rlink__a" style={{ ...xs, background: 'none', border: 0, cursor: 'pointer', padding: 0, marginTop: 8, color: 'var(--text-2)' }} onClick={() => setOpen((o) => !o)}>
        <Icon name="doc" size={13} /> {open ? 'Hide' : 'Show'} math
      </button>
      {open && (external ? <ExternalDetail metric={m} /> : <MathCard metric={m} />)}
    </div>
  );
}

export default function MeasureView({ iid, data, onInitiativeUpdated, can = () => true, canAct: canActProp }) {
  // Lock / take-reading / resolve / unlock are ELEVATED (measure_act). Members still SEE the metric
  // math + outcome graphs read-only; only the mutating controls are hidden (and backend-guarded).
  // owner/reporter of THIS initiative (via canActProp) OR the measure/launch permission
  const canAct = canActProp !== undefined ? canActProp : (can('initiative.measure_act') || can('launch.take_reading'));
  const [busy, setBusy] = useState('');
  const tm = (data && data.tracking_metric) || {};
  const measure = (data && data.measure) || {};
  const locked = !!measure.locked;
  const slots = metricSetSlots(tm, measure);
  const main = slots.find((s) => s.slot_id === 'main') || slots[0] || { metric: {}, baseline: {}, snapshots: [] };
  const rest = slots.filter((s) => s !== main);
  const active = main.metric || {};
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

  // ── empty: no investigation has run behind this initiative at all (manually created),
  // or one ran but didn't surface a measurable metric — the copy tells the PM which. ──
  if (!hasMetric) {
    const fromInvestigation = !!(data && data.source && data.source.thread_id);
    return (
      <div className="fade-in">
        <EmptyState icon="target" title="No tracking metric yet">
          {fromInvestigation
            ? "This investigation didn't surface a measurable North-Star metric — there was no clean event funnel (e.g. an analytics conversion) to ground one. Re-run the investigation after connecting Amplitude/Mixpanel, or once more event data has synced."
            : "This initiative was created manually, so there's no investigation to derive a metric from yet. Generate one from a \"why\" investigation in chat, or attach real signals as evidence — a North-Star metric appears once there's a grounded event funnel to measure."}
        </EmptyState>
      </div>
    );
  }

  const status = measure.status || 'tracking';
  const sm = STATUS_META[status] || STATUS_META.tracking;
  const baseline = main.baseline || {};

  // MONITORING is live once the initiative has SHIPPED to the Measure stage (Act → Ship). Before that the
  // metric is locked (baseline frozen at investigation time) but the continuous-reading daemon only reads
  // in the Measure stage — so pre-ship shows "Baseline locked", post-ship shows "Monitoring · live".
  const shipped = (data && data.stage) === 'measure';
  const monitoring = locked && shipped && !['paused', 'rolled_back'].includes(status);
  const lastReadingAt = slots.reduce((acc, s) => {
    for (const sn of (s.snapshots || [])) { if (sn && sn.at && sn.at > acc) acc = sn.at; }
    return acc;
  }, '');
  // Count the same population the cards PLOT. Counting every stored snapshot while Spark filters
  // to numeric values is what let the header say "8 readings" over cards showing none.
  const readingCount = slots.reduce(
    (n, s) => n + ((s.snapshots || []).filter((x) => x && typeof x.value === 'number').length), 0);
  const relTime = (iso) => {
    if (!iso) return '';
    const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (secs < 90) return 'just now';
    if (secs < 5400) return `${Math.round(secs / 60)}m ago`;
    if (secs < 129600) return `${Math.round(secs / 3600)}h ago`;
    return `${Math.round(secs / 86400)}d ago`;
  };

  const takeReading = () => run('reading', async () => {
    const out = await takeMeasureReading(iid, { current: true });
    if (out && out.ok === false) toast(out.error || 'Reading failed', { type: 'error' });
    return out;
  });

  /* Unlock is its own button beside Done — a rare, deliberate act, but shown directly rather than
     tucked behind an overflow. It clears the baseline + readings (the derived metric stays). */
  const unlockBaseline = async () => {
    if (await confirmDialog('Unlock the baseline? The derived metric stays, but the baseline + readings are cleared.')) {
      run('unlock', () => unlockMeasure(iid));
    }
  };

  /* READING CADENCE. How often the locked metrics are automatically re-read. Before this there
     was one deployment-wide env knob, so "how often is this measured?" had no per-initiative
     answer. 'manual' is a genuine option, not the absence of one — a metric that only moves after
     a deploy produces noise, not data, when polled on a timer. */
  const cadence = measure.interval || '1h';   // `measure` is already destructured at the top
  const changeCadence = (id) => run('interval', () => setMeasureInterval(iid, id));

  return (
    <div className="fade-in">
      {/* header — POST-SHIP eyebrow + Outcome graphs title + the Shipped action */}
      <div className="block__head">
        <div className="col gap1">
          <span className="eyebrow">
            {!locked
              ? `Tracking metrics · derived at investigation${slots.length > 1 ? ` · ${slots.length}` : ''}`
              : monitoring
                ? `Monitoring · live${readingCount ? ` · ${readingCount} reading${readingCount === 1 ? '' : 's'}` : ''}${lastReadingAt ? ` · last ${relTime(lastReadingAt)}` : ''}`
                : 'Baseline locked · monitors after ship'}
          </span>
          <h3>{locked ? 'Outcome graphs' : active.metric_name}</h3>
        </div>
        <span className="grow" />
        {!locked
          ? <span className="chip chip--mono"><Icon name="flask" size={13} /> Candidate</span>
          : canAct ? (
            <div className="row gap2" style={{ alignItems: 'center' }}>
              {/* CADENCE — shown once monitoring is armed (post-Ship), because before that a
                  schedule has nothing to read: readings taken before the fix shipped measure the
                  old world. The select is deliberately plain and quiet; it is a setting, not an
                  action, and should not compete with "Take a reading". */}
              {monitoring && (
                /* atmos-ui Select, NOT a native <select>. A native one renders its list with OS
                   chrome — it ignores the app's theme entirely, and inside the shell's
                   `.app{zoom}` its popup lands in the wrong place. The project bans it for
                   exactly this reason (see atmos-ui/primitives/Select.js); this was the one
                   place still using one. */
                <span className="row gap1" style={{ alignItems: 'center' }}
                  title="How often the locked metrics are automatically re-read">
                  <Select
                    sm
                    icon="clock"
                    className="ms-cadence"
                    value={cadence}
                    options={MEASURE_INTERVALS.map((o) => ({ value: o.id, label: o.label }))}
                    onChange={changeCadence}
                    aria-label="Reading cadence"
                    disabled={busy === 'interval'}
                  />
                </span>
              )}
              {/* The manual button stays available even on a timer — a PM who just shipped wants
                  a reading NOW, not at the next tick. */}
              {monitoring && (
                <Button variant="ghost" size="sm" pill icon="refresh" disabled={busy === 'reading'}
                  title="Recompute the metric set now and append a reading to the growth series"
                  onClick={takeReading}>
                  {busy === 'reading' ? 'Reading…' : 'Take a reading'}
                </Button>
              )}
              <Button
                variant={status === 'shipped' ? 'ghost' : 'accent'} size="sm" pill
                icon={status === 'shipped' ? 'check' : 'rocket'}
                disabled={busy === 'sshipped' || status === 'shipped'}
                title={status === 'shipped' ? 'Already marked done' : 'Mark this initiative done'}
                onClick={() => run('sshipped', () => setMeasureStatus(iid, 'shipped'))}>
                {busy === 'sshipped' ? 'Saving…' : 'Done'}
              </Button>
              <Button variant="ghost" size="sm" pill icon="unlock" disabled={busy === 'unlock'}
                title="Clears the baseline + readings (the derived metric stays)"
                onClick={unlockBaseline}>
                {busy === 'unlock' ? 'Unlocking…' : 'Unlock the baseline'}
              </Button>
            </div>
          )
          : <span className="status"><span className="dot" style={{ background: sm.color }} /> {sm.label}</span>}
      </div>

      {!locked ? (
        <>
          {/* the north-star math (candidate hero) */}
          <MathCard metric={active} />

          {/* supporting + external metrics (compact, expandable math) */}
          {rest.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 12 }}>
              {rest.map((s) => <CompactMetric key={s.slot_id} slot={s} />)}
            </div>
          )}

          {/* lock bar — locks the WHOLE set (admins/managers only) */}
          {canAct && (
            <div className="row between iv-me-lockbar">
              <div style={{ fontSize: 'var(--t-sm)', maxWidth: 460 }}>
                <b className="strong">Lock {slots.length > 1 ? `these ${slots.length} metrics` : 'this'} as the baseline.</b> The values computed at investigation time
                (north star {active.value_display}) become the immutable baselines, and Measure starts tracking how they move.
              </div>
              <Button variant="accent" pill icon="lock" disabled={busy === 'lock'}
                onClick={() => run('lock', () => lockMeasure(iid))}>
                {busy === 'lock' ? 'Locking…' : 'Lock as baseline'}
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="col" style={{ gap: 0 }}>
          <div className="block-card">
            <OutcomeGraphCard active={active} baseline={baseline} measure={{ snapshots: main.snapshots }} />
          </div>

          {/* supporting + external outcome graphs */}
          {rest.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginTop: 12 }}>
              {rest.map((s) => (
                <div key={s.slot_id} className="block-card">
                  <OutcomeGraphCard active={s.metric} baseline={s.baseline} measure={{ snapshots: s.snapshots }} />
                </div>
              ))}
            </div>
          )}

        {/* the math now lives in the growth-graph HOVER overlay (OutcomeGraphCard) — the standalone
            card was too chaotic. The graph above reveals the full formula/numerator/why on hover. */}
        </div>
      )}
    </div>
  );
}
