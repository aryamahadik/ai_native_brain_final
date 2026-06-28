/** Build a post-ship outcome graph from a locked initiative measure (Launches grid). */

function formatMetricValue(v, metric) {
  if (metric?.type === 'rate' || metric?.type === 'percentage') return `${(v * 100).toFixed(1)}%`;
  if (typeof v === 'number' && Math.abs(v) >= 1000) return v.toLocaleString('en-US');
  return String(v);
}

export function buildMeasureGraph(init) {
  const measure = init?.measure || {};
  if (!measure.locked) return null;

  const metric = measure.metric || init.tracking_metric || {};
  if (!metric.metric_name) return null;

  const baselineVal = measure.baseline?.value ?? metric.value;
  const snaps = (measure.snapshots || []).filter((s) => typeof s.value === 'number');
  const series = [];
  if (typeof baselineVal === 'number') series.push(baselineVal);
  snaps.forEach((s) => series.push(s.value));

  if (series.length < 2) return null;

  const lowerBetter = metric.direction === 'lower_better';
  const current = series[series.length - 1];
  const base = series[0];
  const good = lowerBetter ? current < base : current > base;
  const deltaPct = base ? ((current - base) / base) * 100 : 0;

  const baselineDisp = measure.baseline?.display || metric.value_display || formatMetricValue(base, metric);
  const currentDisp = snaps.length
    ? (snaps[snaps.length - 1].display || formatMetricValue(current, metric))
    : baselineDisp;

  return {
    label: metric.metric_name,
    series,
    baseline: baselineDisp,
    current: currentDisp,
    delta: `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`,
    good,
    metric,
    shipped: measure.locked_at || init.updated_at || '',
  };
}

export function impactLabel(impact) {
  const m = { high: 'High', medium: 'Medium', low: 'Low' };
  return m[impact] || impact || '';
}

export function ownerKey(init) {
  const o = init?.owner || {};
  return o.id || o.name || '';
}
