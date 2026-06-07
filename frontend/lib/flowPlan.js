/**
 * flowPlan.js — the PLAN ENGINE for the Woven Flow v2 investigation output (F1).
 *
 * Pure JS (no React, no CSS, no I/O). Given the RJR prose spine, the report
 * sections, and the raw `result`, it produces a single ORDERED list of render
 * items — interleaved prose beats and woven section visuals — that the
 * integrator (`components/InvestigationFlow.js`) paints top-to-bottom.
 *
 * Mental model (the brief's vision): the prose is the spine; each report section
 * that earns a visual is anchored AFTER the narrative beat that introduces it,
 * so the reader gets `prose → lead-in → small visual → prose → …`. One visual
 * per section, max, and only when it adds signal.
 *
 * ── EXPORTS (the contract in REPORT_WOVEN_FLOW_BRIEF.md) ────────────────────
 *
 *   buildFlowPlan({ prose, sections, result }) -> { items: [...] }
 *     items, in FINAL RENDER ORDER, are either:
 *       { type:'prose',  key, title, text, start, end }
 *         — one narrative beat. `start`/`end` are char offsets into the FULL
 *           (trimmed) prose, so the streaming typewriter can know when a beat
 *           has finished typing. `key` ∈ {lead,happened,impact,verdict}; `title`
 *           is the heading text (null for the lead).
 *       { type:'visual', sectionId, section, narration, block, revealAfter }
 *         — one woven section: the chosen `block` (from pickBestVisual), the
 *           grounded lead-in `narration` (left null here — F7 fills it via
 *           flowNarration unless flowNarration is importable; see below), and
 *           `revealAfter` = the char offset (the END of the anchoring beat)
 *           after which the visual reveals while streaming.
 *
 *   pickBestVisual(section) -> block | null
 *     For a section with multiple chart blocks, returns the single most
 *     MEANINGFUL chart — ranked by chart TYPE first (funnel > donut > cohort >
 *     column/table > time-series > long horizontal bar), then by datapoint count
 *     as a tie-break within a tier. Ranking by type (not raw datapoint count)
 *     keeps the woven chart compact/intuitive AND aligns it with the chart
 *     flowNarration describes for that section (the funnel for analytics, the
 *     outcome donut for impact). For a non-chart section returns its primary
 *     (first renderable) block. Returns null when nothing is worth showing as a
 *     visual (no blocks, or only a <=1-datapoint chart with no better sibling).
 *
 * ── PLACEMENT MAP (beat -> section ids, report order preserved within a beat) ─
 *     happened -> timeline (CHART only), causal, evidence
 *     impact   -> kpis, impact, territory-*
 *     verdict / last beat -> ruled-out, caveats, actions, coverage
 *     dropped (prose restates them) -> appendix, verdict-sticky,
 *                                      verdict-headline, tldr
 *   If a target beat is ABSENT, its sections cascade to the nearest PRESENT beat
 *   (a sensible neighbour, never lost). With NO markers at all, every section is
 *   woven after the single `lead` beat. With NO sections, items are prose-only.
 *
 * ── ROBUSTNESS (the brief's hard requirement) ───────────────────────────────
 *   - Never throws (every field `?.`-guarded; bad input degrades gracefully).
 *   - Never emits a visual with a null block AND null narration. Since F1 leaves
 *     narration null, a visual is emitted ONLY when pickBestVisual returns a
 *     block (the integrator then asks flowNarration for the lead-in; even if
 *     that returns null, the block itself is the payload — never an empty void).
 *   - No invented data: it only references blocks/sections that exist.
 *   - Cross-section chart de-dup: a chart that merely repeats one already shown
 *     (same title + same leading series, e.g. impact_top_errors == obs-top-errors)
 *     is dropped so the flow never shows the same picture twice.
 *
 * Verified against the fixture (frontend/.report-fixture.json) + RECON §1–§3.
 */

/* The exact marker grammar of `lib/parseCaseFile.js` /
   `InvestigationFlow.segmentCaseFile` — keep these IN SYNC so the plan's beat
   offsets are identical to the string the typewriter advances through. */
const BEAT_MARKERS = [
  { key: 'happened', title: 'What happened' },
  { key: 'impact', title: 'Measured impact' },
  { key: 'verdict', title: 'Verdict' },
];

/* The ONLY chart `type`s the frontend can actually draw (ChartBlock.js
   RENDERERS, mirrored from RECON §2.1). A backend type outside this set is
   rendered as a `table` by ChartBlock, so it's still showable — but we never
   PREFER a non-renderable type purely on datapoint count when a renderable
   sibling exists. */
const RENDERABLE_CHART_TYPES = new Set([
  'line', 'annotated_line', 'area', 'step',
  'bar', 'grouped_bar', 'stacked_bar', 'column',
  'donut', 'funnel', 'lollipop', 'table',
]);

/* ── per-type MEANINGFULNESS priority (the brief's rule 1/5/6 lever) ─────────
   When a section carries SEVERAL chart blocks, raw datapoint count is the wrong
   tiebreak: it picks the tallest, least-intuitive picture (an 8-row "top N"
   horizontal bar, or a 40-point time-series) over the compact, on-message one
   (a funnel / donut / cohort) — and it decouples the pick from what
   flowNarration writes about the section (narration anchors on the funnel for
   analytics, on the outcome donut for impact). So we rank by chart TYPE first
   and only use datapoint count to break ties WITHIN a tier.

   Tiers (higher wins):
     3  funnel              — a journey/drop-off story, the clearest single read
     2  donut               — a small categorical split (outcome, by-stream)
     1  grouped/stacked bar — a cohort (version × outcome), compact + comparative
     0  column · table      — neutral
    -1  line/annotated/area/step — a time-series: useful but tall; loses to a
                              compact categorical sibling when one exists
    -2  bar · lollipop      — a horizontal "top N": the LEAST intuitive and the
                              TALLEST (its height grows with row count), so it
                              loses to every compact sibling. Standalone (the
                              timeline beat has only a line; observability leads
                              with a bar) it is still shown — the tier only
                              decides BETWEEN a section's own charts. */
const CHART_TYPE_RANK = {
  funnel: 3,
  donut: 2,
  grouped_bar: 1,
  stacked_bar: 1,
  column: 0,
  table: 0,
  line: -1,
  annotated_line: -1,
  area: -1,
  step: -1,
  bar: -2,
  lollipop: -2,
};
function chartTypeRank(type) {
  const r = CHART_TYPE_RANK[type];
  return Number.isFinite(r) ? r : 0;
}

/* ── chart-spam suppression (brief rule 3, "no spam") ────────────────────────
   A live audit found tiny categorical donuts being woven even though their
   one-line lead-in ALREADY enumerates them in full: a donut for "Nine code
   changes (4 PRs / 3 issues / 2 commits)" (eng-by-stream, slices summing to 9)
   and one for "Customers raised it 6 times across 3 channels" (voice-by-source,
   slices summing to 6) add no signal the sentence didn't. A donut/pie whose
   ENTIRE signal is a handful of already-named buckets is pure spam — drop it.

   The rule (deliberately narrow so it can ONLY hit spam): type `donut`/`pie`
   with `<= SMALL_CATEGORICAL_SLICES` slices AND a small grand total
   (`<= SMALL_CATEGORICAL_TOTAL`). Keyed on donut/pie ONLY — never on `bar` —
   so the compact top-ERROR bar (a 2-row `bar` that flowNarration names) and the
   funnel / multi-version cohort / time-series line are all immune by type. The
   impact OUTCOME donut (failure 193 / neutral 112 / success 100, total 405) is
   immune by total — it is handled separately (cohort-preference when KPIs are
   present), not dropped here. Thresholds are intentionally generous below the
   405 outcome split and above the 9/6 enumerations so the band is unambiguous. */
const SMALL_CATEGORICAL_SLICES = 3;
const SMALL_CATEGORICAL_TOTAL = 20;
const SUPPRESSIBLE_CATEGORICAL_TYPES = new Set(['donut', 'pie']);

/* Sum the slice VALUES of a categorical chart across the documented donut data
   shapes (RECON §2.2 `toDonut`): `data.series` of `[label,value]` pairs OR of
   `{source|integration,count}` objects, or `data.rows[{label,value}]`. Returns
   a finite non-negative total, or null when no numeric slices are found (so a
   shape we can't sum is never mistaken for a "small" total → never suppressed). */
function categoricalTotal(chart) {
  const data = chart?.data;
  if (!data) return null;
  let total = 0;
  let counted = 0;
  const add = (v) => {
    const n = Number(v);
    if (Number.isFinite(n)) { total += n; counted += 1; }
  };
  const scan = (rows) => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      if (Array.isArray(r)) add(r[1]);
      else if (r && typeof r === 'object') add(r.count ?? r.value);
      else add(r);
    }
  };
  scan(data.series);
  scan(data.rows);
  if (!counted && Array.isArray(data.counts)) {
    for (const c of data.counts) add(c);
  }
  return counted ? total : null;
}

/* True when a chart block is a low-value categorical chart whose whole story is
   already the lead-in (brief rule 3): a donut/pie with <=3 slices AND a small
   total. Defensive — any missing/odd field makes it return false (keep). */
function isSpamCategorical(block) {
  const chart = block?.chart;
  if (!chart || !SUPPRESSIBLE_CATEGORICAL_TYPES.has(chart.type)) return false;
  const slices = chartDatapointCount(chart);
  if (!(slices >= 1 && slices <= SMALL_CATEGORICAL_SLICES)) return false;
  const total = categoricalTotal(chart);
  return Number.isFinite(total) && total <= SMALL_CATEGORICAL_TOTAL;
}

/* A territory drill-down's "cumulative count" line ("Change records (cumulative)"
   = 9 points, "Customer signals (cumulative)" = 6) just re-plots the lead-in's
   count — at those tiny point counts it's a flat ramp, not the spike the MAIN
   timeline shows. Treat such a small time-series as low-value, but ONLY for a
   territory-* section, so the primary `timeline` (40 points, the real spike) and
   `impact` are never touched. Defensive — any odd field → false (keep). */
const TRIVIAL_TIMESERIES_TYPES = new Set(['line', 'annotated_line', 'area', 'step']);
const TRIVIAL_TIMESERIES_MAX_POINTS = 12;
function isTrivialTimeSeries(block) {
  const chart = block?.chart;
  if (!chart || !TRIVIAL_TIMESERIES_TYPES.has(chart.type)) return false;
  const dp = chartDatapointCount(chart);
  return dp >= 1 && dp <= TRIVIAL_TIMESERIES_MAX_POINTS;
}

/* A chart not worth weaving (brief rule 3): a spam categorical (always), or — for
   a territory drill-down only (`allowTimeSeriesDrop`) — a trivial small cumulative
   time-series. Used at EVERY place a chart could surface so a dropped chart never
   re-appears through a fallback back-door. */
function isLowValueChart(block, { allowTimeSeriesDrop = false } = {}) {
  if (isSpamCategorical(block)) return true;
  if (allowTimeSeriesDrop && isTrivialTimeSeries(block)) return true;
  return false;
}

/* ── narration alignment (brief rules 2 & 6: the lead-in must introduce the
   SHOWN visual) ──────────────────────────────────────────────────────────────
   `lib/flowNarration.js` anchors a few sections' lead-ins on a SPECIFIC chart
   shape, so the pick here must match it or the prose describes a different
   picture than the one rendered. We encode that coupling as a per-section list
   of preferred chart predicates (first match wins); a section not listed is
   governed purely by the type-tier above (its narration is shape-agnostic).
     - territory-analytics: narration finds `chart.type==='funnel'` ("the
       customer journey … N stages") → prefer the funnel.
     - impact: outcome donut (`/outcome/` id or `type==='donut'`) vs the version
       cohort — order is CONDITIONAL on whether a `kpis` section is in the plan
       (see the `impact is SPECIAL` note + `impactPreds` below): cohort-first when
       KPIs are present (donut would duplicate them), donut-first otherwise.
     - territory-observability: narration names the top ERROR from the error
       bar/lollipop ("… surface X as the top error") → prefer that chart so the
       named error is the one shown. (It's a tiny 2-row bar here — height-safe —
       so the type-tier's bar-penalty must NOT override the narration.)
   Each predicate gets a real block and returns true/false; matching is by id
   substring + chart type, never by inventing data.

   `impact` is SPECIAL (live audit fix): its outcome donut (failure/neutral/
   success) DUPLICATES the `kpis` row, which shows the very same failed/neutral/
   success counts. So when a `kpis` section is also in the plan, we must NOT lead
   impact with the redundant donut — we lead with the version COHORT instead (the
   "grouped view … concentrated on v2.2.1v" the prose describes), a non-redundant
   complement to the KPI numbers. The two impact predicates are therefore named
   and REORDERED by `impactPreds(kpisPresent)`: cohort-first when KPIs are
   present, donut-first otherwise (a standalone impact, no KPI duplication). */
const IMPACT_DONUT_PRED = (b) => /outcome/i.test(String(b?.id || '')) || b?.chart?.type === 'donut';
const IMPACT_COHORT_PRED = (b) => /version|cohort|release/i.test(String(b?.id || ''))
  || b?.chart?.type === 'grouped_bar' || b?.chart?.type === 'stacked_bar';
function impactPreds(kpisPresent) {
  return kpisPresent
    ? [IMPACT_COHORT_PRED, IMPACT_DONUT_PRED]
    : [IMPACT_DONUT_PRED, IMPACT_COHORT_PRED];
}
const SECTION_PREFERRED_CHARTS = {
  'territory-analytics': [
    (b) => b?.chart?.type === 'funnel',
  ],
  impact: impactPreds(false), // default (no KPIs) order; impactPreds() overrides per-plan
  'territory-observability': [
    (b) => (/error/i.test(String(b?.id || '')) || /error/i.test(String(b?.title || '')))
      && (b?.chart?.type === 'bar' || b?.chart?.type === 'lollipop'),
  ],
};

/* Return the narration-aligned chart block for a section id from its chart
   blocks, or null if the section has no alignment rule / no rule matches a
   renderable chart. Honors the predicate order (first match wins). `options`
   may carry `{ kpisPresent }`, which reorders the `impact` section's predicates
   (cohort before the KPI-duplicating outcome donut) — every other section's
   alignment is unaffected. */
function preferredAlignedChart(sectionId, charts, options = {}) {
  const preds = sectionId === 'impact'
    ? impactPreds(!!options.kpisPresent)
    : SECTION_PREFERRED_CHARTS[sectionId];
  if (!preds || !Array.isArray(charts) || !charts.length) return null;
  for (const pred of preds) {
    const hit = charts.find((b) => {
      let ok = false;
      try { ok = !!pred(b); } catch { ok = false; }
      return ok && RENDERABLE_CHART_TYPES.has(b?.chart?.type);
    });
    if (hit) return hit;
  }
  return null;
}

/* Placement: which report section ids hang off which narrative beat, in the
   order the brief specifies. Report section order is preserved WITHIN a beat by
   walking the actual sections array (not this list) and bucketing by membership.
   territory-* is matched by id prefix, not listed explicitly. */
const BEAT_SECTION_IDS = {
  happened: ['timeline', 'causal', 'evidence'],
  impact: ['kpis', 'impact'], // territory-* handled via prefix
  verdict: ['ruled-out', 'caveats', 'actions', 'coverage'],
};

/* Sections the woven plan DROPS from the INLINE weave. The verdict prose
   restatements stay dropped (the lead spine already says them). `appendix` is
   handled SEPARATELY by the integrator — one compact collapsed tail at the very
   end (methodology / open questions) — so it's excluded from the inline stream
   here. `tldr` is NO LONGER dropped: it rides as a compact scannable strip right
   after the lead (see beatForSection). */
const DROPPED_SECTION_IDS = new Set([
  'appendix', 'verdict-sticky', 'verdict-headline',
]);

/* Order the three beats cascade through when a target beat is absent: a section
   bucketed to a missing beat falls to its nearest neighbour in this sequence
   (happened ↔ impact ↔ verdict). */
const BEAT_ORDER = ['happened', 'impact', 'verdict'];

/* Canonical order WITHIN a beat — the exact sequence the brief's placement map
   lists, which is NOT the raw report order (the brief deliberately puts the
   headline `impact` chart BEFORE the per-territory drill-downs, even though
   `impact` sits after the territories in the emitted report). Sections sort by
   this ordinal; any id not listed (a future section, or all `territory-*` which
   share one rank) keeps its relative REPORT order via a stable tiebreak. */
const SECTION_FLOW_ORDER = [
  // lead beat — the scannable summary, right after the lead prose
  'tldr',
  // happened beat
  'timeline', 'causal', 'evidence',
  // impact beat
  'kpis', 'impact',
  // (territory-* fall here, just after `impact`, via the prefix rank below)
  // verdict beat
  'ruled-out', 'caveats', 'actions', 'coverage',
];
const SECTION_FLOW_RANK = (() => {
  const m = {};
  SECTION_FLOW_ORDER.forEach((id, i) => { m[id] = i; });
  return m;
})();

/* Sort rank for a section id within its beat. Known ids use their listed slot;
   every `territory-*` shares the slot right after `impact` (so impact leads, the
   territories follow in report order); unknown ids sort last. */
function flowRank(id) {
  if (id in SECTION_FLOW_RANK) return SECTION_FLOW_RANK[id];
  if (id && id.startsWith('territory-')) return SECTION_FLOW_RANK.impact + 0.5;
  return SECTION_FLOW_ORDER.length + 1;
}

/* ── prose parsing ──────────────────────────────────────────────────────────
   Split the (trimmed) prose into ordered beats WITH char offsets. Mirrors
   parseCaseFile/segmentCaseFile exactly. `start`/`end` bracket the WHOLE beat
   (heading + body) so `end` is a clean "this beat finished typing" boundary for
   streaming reveal; `text` is the readable BODY (heading stripped, trimmed).
   No markers -> a single `lead` beat = the whole prose. */
function parseBeats(prose) {
  // Coerce defensively: a non-string `prose` (null/number/object) must not throw
  // on `.trim()` — treat anything that isn't a non-empty string as no prose.
  const t = (typeof prose === 'string' ? prose : '').trim();
  if (!t) return [];

  const positions = [];
  for (const m of BEAT_MARKERS) {
    let re;
    try {
      re = new RegExp(`^##\\s*${m.title.replace(/\s+/g, '\\s+')}\\s*$`, 'im');
    } catch {
      continue;
    }
    const match = re.exec(t);
    if (match) {
      positions.push({
        key: m.key,
        title: m.title,
        head: match.index,
        bodyStart: match.index + match[0].length,
      });
    }
  }

  // No headings at all -> one lead beat spanning the whole prose.
  if (!positions.length) {
    return [{ key: 'lead', title: null, start: 0, end: t.length, text: t }];
  }

  positions.sort((a, b) => a.head - b.head);
  const beats = [];

  // Everything before the first heading is the lead (if any).
  const leadText = t.slice(0, positions[0].head).trim();
  if (leadText) {
    beats.push({ key: 'lead', title: null, start: 0, end: positions[0].head, text: leadText });
  }

  for (let i = 0; i < positions.length; i += 1) {
    const start = positions[i].head;
    const end = i + 1 < positions.length ? positions[i + 1].head : t.length;
    const text = t.slice(positions[i].bodyStart, end).trim();
    beats.push({ key: positions[i].key, title: positions[i].title, start, end, text });
  }
  return beats;
}

/* ── chart datapoint counting ───────────────────────────────────────────────
   The "informativeness" proxy. Different builders carry their points under
   different keys (series / rows / cells / stages — see RECON §2.2), so count the
   first one that's a non-empty array. A cohort's `cells` are version×outcome
   triples; we count raw cells (more cells == richer cohort), which ranks a
   multi-version cohort above a 1-bar chart, matching the brief. */
function chartDatapointCount(chart) {
  const data = chart?.data;
  if (!data) return 0;
  for (const key of ['series', 'rows', 'cells', 'stages']) {
    const arr = data[key];
    if (Array.isArray(arr) && arr.length) return arr.length;
  }
  // funnel/labels-counts variant: {labels:[], counts:[]}.
  if (Array.isArray(data.counts) && data.counts.length) return data.counts.length;
  if (Array.isArray(data.labels) && data.labels.length) return data.labels.length;
  return 0;
}

/* A stable signature for a chart, used for cross-section de-dup. Two charts that
   share a (normalized) title AND the same leading data labels are the same
   picture (e.g. impact_top_errors vs obs-top-errors — both "Top errors",
   PromoValidationError first). Title alone is too weak (donuts reuse generic
   titles); the leading labels disambiguate. */
function chartSignature(block) {
  const chart = block?.chart;
  if (!chart) return null;
  const title = String(block?.title || '').trim().toLowerCase();
  const data = chart.data || {};

  // Pull the first few human labels however the data is shaped.
  const labels = [];
  const pushLabel = (v) => {
    if (v == null) return;
    const s = String(v).trim().toLowerCase();
    if (s) labels.push(s);
  };
  const rows = data.series || data.rows || data.cells || data.stages || [];
  if (Array.isArray(rows)) {
    for (let i = 0; i < rows.length && labels.length < 4; i += 1) {
      const r = rows[i];
      if (Array.isArray(r)) pushLabel(r[0]);
      else if (r && typeof r === 'object') {
        pushLabel(r.label ?? r.name ?? r.source ?? r.integration ?? r.version ?? r.time);
      } else pushLabel(r);
    }
  }
  if (!labels.length && Array.isArray(data.labels)) {
    for (let i = 0; i < data.labels.length && labels.length < 4; i += 1) pushLabel(data.labels[i]);
  }
  const labelSig = labels.join('|');
  if (!title && !labelSig) return null;
  // type guards against a coincidental title+label collision across kinds.
  return `${chart.type || '?'}::${title}::${labelSig}`;
}

/* ── pickBestVisual ─────────────────────────────────────────────────────────
   Inspect a section's BLOCKS (never trust section.kind — a territory/impact
   section is kind:"chart" but may lead with a kpi_row and trail with a prose
   gap-note; RECON trap #2). Strategy:
     1. If the section has chart blocks:
        -. SPAM FILTER (brief rule 3): drop low-value categorical charts whose
           whole story is already the lead-in — a donut/pie with <=3 slices AND a
           small total (eng-by-stream "9 changes", voice-by-source "6 times").
           A section with a RICHER sibling (its time-series line, funnel, cohort,
           top-error bar) then shows that instead; a section whose ONLY chart was
           spam falls through to its non-chart primary block (or null).
        0. If `flowNarration` anchors this section's lead-in on a SPECIFIC chart
           (SECTION_PREFERRED_CHARTS), pick THAT chart so the prose introduces
           the chart actually shown (brief rules 2 & 6) — provided it's >=2
           datapoints (still drop a degenerate one). For `impact`, the alignment
           honours `options.kpisPresent`: cohort-first (non-redundant with the
           KPI row) when a `kpis` section is in the plan, donut-first otherwise.
        a. Otherwise pick the single most MEANINGFUL chart: renderable first,
           then by chart-TYPE tier (funnel/donut/cohort over a long bar or a tall
           time-series — brief rule 1/5/6), then datapoint count, then order.
           Drop a lone chart that carries <=1 datapoint (no signal — brief rule 3).
     2. Otherwise return the section's PRIMARY block (first non-empty block),
        skipping a trailing prose gap-note when a real block exists.
     3. Return null when there's nothing worth showing.
   `options` (optional, defaults safe): `{ kpisPresent }` — passed by
   buildFlowPlan so the impact section can prefer the version cohort over the
   KPI-duplicating outcome donut. Returns a BLOCK (not a section). The caller
   strips title/reason so the woven lead-in introduces it (RECON trap #7). */
function pickBestVisual(section, options = {}) {
  const blocks = Array.isArray(section?.blocks) ? section.blocks.filter(Boolean) : [];
  if (!blocks.length) return null;

  const allCharts = blocks.filter((b) => b?.kind === 'chart' && b?.chart);
  // SPAM FILTER: remove low-value charts whose entire signal is already the
  // lead-in (rule 3) — a spam donut/pie always, plus (for a territory drill-down
  // ONLY) a trivial small cumulative line. Keep the filtered set; if it empties
  // (every chart was low-value) the section has no chart to weave and falls
  // through below. Territory scoping keeps the primary timeline/impact charts safe.
  const isTerritory = String(section?.id || '').startsWith('territory-');
  const lowValue = (b) => isLowValueChart(b, { allowTimeSeriesDrop: isTerritory });
  const charts = allCharts.filter((b) => !lowValue(b));
  if (charts.length) {
    // 0. Narration alignment: if the section's flowNarration lead-in is written
    //    about a specific chart shape, show exactly that chart (so prose and
    //    visual agree). Only honor it when the aligned chart carries real signal
    //    (>1 datapoint); otherwise fall through to the meaningfulness ranking.
    const aligned = preferredAlignedChart(String(section?.id || ''), charts, options);
    if (aligned && chartDatapointCount(aligned.chart) > 1) return aligned;

    // a. Rank, most significant factor first:
    //   1. renderable type            (a non-renderable falls back to `table`)
    //   2. MEANINGFULNESS type-tier   (funnel/donut/cohort outrank a long bar
    //                                   or a tall time-series — brief rule 1/5/6,
    //                                   and it aligns the pick with the chart
    //                                   flowNarration describes for the section)
    //   3. datapoint count            (tiebreak WITHIN a tier — richer wins)
    //   4. earlier-in-section          (final stable tiebreak)
    // The tier only ever decides BETWEEN a section's own chart blocks, so a
    // section with a single chart (e.g. the timeline `line`) is unaffected — it
    // is still the pick.
    let best = null;
    let bestScore = -Infinity;
    charts.forEach((b, i) => {
      const dp = chartDatapointCount(b.chart);
      const renderable = RENDERABLE_CHART_TYPES.has(b.chart.type) ? 1 : 0;
      const tier = chartTypeRank(b.chart.type); // -2 … 3
      // renderable dominates (×1e9); then tier (×1e5, offset so −2 stays > 0);
      // then datapoints (×10, capped well under the tier step); then earlier (−i).
      const score = renderable * 1e9
        + (tier + 10) * 1e5
        + Math.min(dp, 9999) * 10
        - i;
      if (score > bestScore) { bestScore = score; best = b; }
    });
    if (best) {
      const dp = chartDatapointCount(best.chart);
      // A single chart with <=1 datapoint adds no signal -> drop it. (If there
      // were several charts we still picked the richest; only suppress when even
      // the best is degenerate.)
      if (dp <= 1) return null;
      return best;
    }
  }

  // Non-chart section: the primary block. Prefer the first NON-prose block (a
  // kpi_row / table / causal_chain etc. is the visual; a trailing prose
  // gap-note is not) — but NEVER re-surface a chart the spam filter just dropped
  // (so a section whose only chart is a spam donut yields its kpi_row, or null,
  // not the donut by the back door). If the only block is prose, that prose IS
  // the section's content (e.g. an observability all-prose gap section) — but the
  // prose restatement sections are dropped upstream, so returning it here is safe
  // and lets a genuine prose-only section still be lead-in-only-able.
  const usable = (b) => b?.kind && b.kind !== 'prose' && !lowValue(b);
  const nonProse = blocks.find(usable);
  if (nonProse) return nonProse;
  // No usable non-prose block. Fall back to the first block that ISN'T a dropped
  // low-value chart (a lone prose gap-note, etc.); if every block is a dropped
  // chart, there is genuinely nothing to weave -> null (no void).
  return blocks.find((b) => !lowValue(b)) || null;
}

/* Map a section id to the beat that should ANCHOR it. territory-* -> impact.
   Unknown ids default to impact (the middle beat) so a future section still
   lands somewhere sensible. Dropped ids return null (filtered before this). */
function beatForSection(id) {
  if (!id) return null;
  if (id === 'tldr') return 'lead'; // the scannable summary rides after the lead prose
  if (id.startsWith('territory-')) return 'impact';
  for (const beat of BEAT_ORDER) {
    if (BEAT_SECTION_IDS[beat]?.includes(id)) return beat;
  }
  return 'impact';
}

/* When a beat is absent, find the nearest PRESENT beat to cascade its sections
   to. Walks outward in BEAT_ORDER from the target; falls back to the lead, then
   to the only beat that exists. `presentKeys` is the Set of beat keys actually
   parsed from the prose. */
function nearestPresentBeat(targetBeat, presentKeys, lastBeatKey) {
  if (presentKeys.has(targetBeat)) return targetBeat;
  const idx = BEAT_ORDER.indexOf(targetBeat);
  if (idx >= 0) {
    // expand outward: nearest neighbour first.
    for (let dist = 1; dist < BEAT_ORDER.length; dist += 1) {
      const before = BEAT_ORDER[idx - dist];
      const after = BEAT_ORDER[idx + dist];
      if (after && presentKeys.has(after)) return after;
      if (before && presentKeys.has(before)) return before;
    }
  }
  // No narrative beat present at all -> the lead (or whatever the last beat is).
  if (presentKeys.has('lead')) return 'lead';
  return lastBeatKey;
}

/* ── buildFlowPlan ──────────────────────────────────────────────────────────
   Compose the final ordered item list. See the module doc comment for the item
   shapes + placement rules. Always returns { items }, never throws. */
function buildFlowPlan(input) {
  // Default destructure only fires on `undefined` — guard an explicit `null` (or
  // any non-object) too, so the documented "never throws / always returns
  // { items }" contract holds for every input shape.
  const { prose, sections, result } = (input && typeof input === 'object') ? input : {};
  // eslint-disable-next-line no-unused-vars
  const _result = result; // reserved for parity with the contract; F7 narrates.

  const beats = parseBeats(prose);
  const sectionList = Array.isArray(sections) ? sections.filter((s) => s && s.id) : [];

  // Whether a `kpis` section is present in the plan (exists, not dropped, has a
  // block to render). When true, the impact section prefers the version COHORT
  // over its outcome donut, which would otherwise DUPLICATE the KPI row's
  // failed/neutral/success counts (live audit fix). Threaded into pickBestVisual.
  const kpisPresent = sectionList.some(
    (s) => s.id === 'kpis'
      && !DROPPED_SECTION_IDS.has(s.id)
      && Array.isArray(s.blocks) && s.blocks.some(Boolean),
  );
  const pickOpts = { kpisPresent };

  // ── No prose: weave every eligible section as visuals only (no beats). The
  //    order follows the brief's canonical flow sequence (flowRank), tiebroken
  //    by report order — same as the bucketed path, just with no prose between. ──
  if (!beats.length) {
    const items = [];
    const seenSig = new Set();
    const ordered = sectionList
      .map((section, idx) => ({ section, idx }))
      .filter(({ section }) => !DROPPED_SECTION_IDS.has(section.id))
      .sort((a, b) => (flowRank(a.section.id) - flowRank(b.section.id)) || (a.idx - b.idx));
    for (const { section } of ordered) {
      const block = pickBestVisual(section, pickOpts);
      if (!block) continue;
      const sig = block.kind === 'chart' ? chartSignature(block) : null;
      if (sig && seenSig.has(sig)) continue;
      if (sig) seenSig.add(sig);
      items.push({
        type: 'visual',
        sectionId: section.id,
        section,
        narration: null,
        block,
        revealAfter: 0,
      });
    }
    return { items };
  }

  // The keys of beats that actually exist (lead always counts if present).
  const presentKeys = new Set(beats.map((b) => b.key));
  const lastBeat = beats[beats.length - 1];
  const lastBeatKey = lastBeat.key;

  // ── Bucket each eligible section to the beat that will anchor it, cascading
  //    a missing target beat to the nearest present one. We record each
  //    section's REPORT index (`idx`) so the intra-beat sort can use it as a
  //    stable tiebreak for ids that share a flow rank (e.g. the territories). ──
  const buckets = {}; // beatKey -> [{ section, block, idx }]
  sectionList.forEach((section, idx) => {
    if (DROPPED_SECTION_IDS.has(section.id)) return;
    const block = pickBestVisual(section, pickOpts);
    if (!block) return; // no signal -> not woven (F1 leaves narration null,
                        //   so a block is required to emit a visual at all).
    let targetBeat = beatForSection(section.id);
    // The TL;DR rides right after the LEAD; if the prose has no lead beat it leads
    // the flow (the first beat). verdict-beat sections (ruled-out/caveats/actions/
    // coverage) ride the LAST beat when no explicit verdict heading exists — the
    // natural close. Otherwise cascade to the nearest present beat.
    if (targetBeat === 'lead') {
      targetBeat = presentKeys.has('lead') ? 'lead' : beats[0].key;
    } else if (targetBeat === 'verdict' && !presentKeys.has('verdict')) {
      targetBeat = lastBeatKey;
    } else {
      targetBeat = nearestPresentBeat(targetBeat, presentKeys, lastBeatKey);
    }
    (buckets[targetBeat] ||= []).push({ section, block, idx });
  });

  // Order a bucket by the brief's canonical intra-beat sequence (flowRank),
  // breaking ties by report order (idx) — a stable sort. This is what makes the
  // headline `impact` chart precede the per-territory drill-downs even though
  // `impact` is emitted after them in the raw report.
  const orderBucket = (arr) => (arr || [])
    .slice()
    .sort((a, b) => (flowRank(a.section.id) - flowRank(b.section.id)) || (a.idx - b.idx));

  // ── De-dup charts ACROSS sections (drop a chart that repeats one already
  //    queued, e.g. impact_top_errors == obs-top-errors). Walk buckets in the
  //    final render order of their beats so the FIRST occurrence wins. ──
  const seenSig = new Set();
  const dedupeBucket = (arr) => {
    if (!arr) return [];
    const out = [];
    for (const entry of arr) {
      const sig = entry.block.kind === 'chart' ? chartSignature(entry.block) : null;
      if (sig && seenSig.has(sig)) continue;
      if (sig) seenSig.add(sig);
      out.push(entry);
    }
    return out;
  };

  // ── Emit items in render order: for each beat (prose), then its visuals. ──
  const items = [];
  beats.forEach((beat) => {
    items.push({
      type: 'prose',
      key: beat.key,
      title: beat.title,
      text: beat.text,
      start: beat.start,
      end: beat.end,
    });
    const woven = dedupeBucket(orderBucket(buckets[beat.key]));
    for (const { section, block } of woven) {
      items.push({
        type: 'visual',
        sectionId: section.id,
        section,
        narration: null, // F7 fills via flowNarration; never both-null with a real block.
        block,
        revealAfter: beat.end,
      });
    }
  });

  // ── SAFETY NET: any eligible section bucketed to a beat that somehow isn't in
  //    `beats` (shouldn't happen — cascade guarantees a present key — but be
  //    defensive) is appended after the last beat so nothing is silently lost. ──
  const emittedSectionIds = new Set(
    items.filter((it) => it.type === 'visual').map((it) => it.sectionId),
  );
  const orphans = [];
  Object.values(buckets).forEach((arr) => {
    (arr || []).forEach((entry) => {
      if (!emittedSectionIds.has(entry.section.id)) orphans.push(entry);
    });
  });
  for (const { section, block } of dedupeBucket(orphans)) {
    if (emittedSectionIds.has(section.id)) continue;
    emittedSectionIds.add(section.id);
    items.push({
      type: 'visual',
      sectionId: section.id,
      section,
      narration: null,
      block,
      revealAfter: lastBeat.end,
    });
  }

  return { items };
}

export { buildFlowPlan, pickBestVisual };
