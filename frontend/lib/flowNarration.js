/**
 * lib/flowNarration.js — grounded, varied per-section lead-ins for the woven flow.
 *
 * PUBLIC API:
 *   narrateSection(section, result) -> string | null
 *
 * Returns a SHORT (<=1 sentence, at most two short clauses) lead-in that
 * connects the section's visual to the investigation, built ONLY from grounded
 * values that exist in the section's blocks / provenance / `result`. Returns
 * `null` when no lead-in is warranted (the prose already covers it, or the
 * section is self-evident, or nothing groundable is present).
 *
 * HARD RULES honored here:
 *  - No invented data: every number/name comes from the real block payload
 *    (kpis[].value, chart.data series/rows/cells/stages, evidence rows,
 *    causal dag nodes/edges, coverage, ruled_out items, caveats cards, actions)
 *    or `section.provenance` / `result.*`. Defensive `?.` everywhere.
 *  - Deterministic: no Date / Math.random / locale-sensitive sources. Variation
 *    comes from the DATA shape (singular vs plural, which tools, which fields),
 *    not from randomness — re-running on the same input yields the same string.
 *  - Frontend only; reads, never mutates.
 *
 * EXAMPLE OUTPUTS (shape, all grounded in the checkout fixture):
 *  - causal:    "Seven signals across GitHub, Linear, Datadog and Teams resolve
 *                to the same v2.2.1v — here's the chain."
 *  - territory-finance (with $):
 *                "Stripe logged $4,900.00 in failed charges across 12 declines."
 *  - territory-observability:
 *                "Datadog and Sentry surface PromoValidationError as the top
 *                 error — here's the telemetry."
 *  - evidence:  "Ten cited claims, seven confirmed by their source and three
 *                still thin."
 *  - ruled-out: "Two competing theories were tested — one dropped, one still
 *                open."
 */

/* ------------------------------------------------------------------ */
/* small grounded helpers (exported for reuse / testing)              */
/* ------------------------------------------------------------------ */

/** Brand-correct display names; anything else → Capitalized first letter. */
const INT_NAMES = {
  github: 'GitHub',
  gitlab: 'GitLab',
  posthog: 'PostHog',
  gdrive: 'Google Drive',
  datadog: 'Datadog',
  sentry: 'Sentry',
  amplitude: 'Amplitude',
  mixpanel: 'Mixpanel',
  zendesk: 'Zendesk',
  intercom: 'Intercom',
  stripe: 'Stripe',
  slack: 'Slack',
  teams: 'Teams',
  jira: 'Jira',
  linear: 'Linear',
  confluence: 'Confluence',
  notion: 'Notion',
  figma: 'Figma',
};

/** Pretty a tool/integration token. `"github"` -> `"GitHub"`, `"foo"` -> `"Foo"`. */
export function intName(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (INT_NAMES[s]) return INT_NAMES[s];
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Capitalize the first letter of a string (leaves the rest as-is). */
function cap(s) {
  const str = String(s || '');
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

/** Small-integer words for 0–12; larger numbers fall through to digits. */
const NUM_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
];

/** A readable count. ≤12 → word ("seven"); larger → grouped digits ("1,204"). */
export function countWord(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  const i = Math.round(v);
  if (i >= 0 && i <= 12) return NUM_WORDS[i];
  return i.toLocaleString('en-US');
}

/** Same as countWord but capitalized for sentence-start ("Seven", "1,204"). */
function countWordCap(n) {
  const w = countWord(n);
  return w == null ? null : cap(w);
}

/** Grouped integer ("1,204"); null if not finite. */
function groupNum(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : null;
}

/** Money in USD ("$4,900.00"); null if not a finite number. */
function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Pick "X" / "X" plural form. plural defaults to singular + "s". */
function plur(n, singular, pluralForm) {
  return Math.round(Number(n) || 0) === 1 ? singular : (pluralForm || singular + 's');
}

/** Join names like a person: ["a"] -> "a", ["a","b"] -> "a and b",
 *  ["a","b","c"] -> "a, b and c". Caps the list at `max` then "+N more". */
export function joinNames(list, max = 4) {
  const arr = (Array.isArray(list) ? list : []).filter(Boolean);
  if (arr.length === 0) return '';
  if (arr.length === 1) return arr[0];
  let shown = arr;
  let extra = 0;
  if (arr.length > max) {
    shown = arr.slice(0, max);
    extra = arr.length - max;
  }
  if (extra > 0) {
    return shown.join(', ') + ' and ' + extra + ' more';
  }
  if (shown.length === 2) return shown[0] + ' and ' + shown[1];
  return shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1];
}

/** Safe array. */
function arr(x) {
  return Array.isArray(x) ? x : [];
}

/** First block in `section` whose kind matches; else null. */
function blockOfKind(section, kind) {
  return arr(section?.blocks).find((b) => b?.kind === kind) || null;
}
/** All blocks of a kind. */
function blocksOfKind(section, kind) {
  return arr(section?.blocks).filter((b) => b?.kind === kind);
}

/** Tool/integration names for a section, prettified + de-duped, in order.
 *  Source priority: section.provenance, then any chart series integration. */
function toolsFor(section) {
  const seen = new Set();
  const out = [];
  const push = (raw) => {
    const k = String(raw || '').trim().toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(intName(k));
  };
  arr(section?.provenance).forEach(push);
  if (out.length === 0) {
    // fall back to integrations named inside the section's chart series/rows
    for (const b of arr(section?.blocks)) {
      const data = b?.chart?.data;
      arr(data?.series).forEach((s) => s && typeof s === 'object' && push(s.integration));
      arr(data?.rows).forEach((r) => r && typeof r === 'object' && push(r.integration));
    }
  }
  return out;
}

/** Count datapoints in a chart block's data (series/rows/cells/stages length). */
function chartLen(block) {
  const data = block?.chart?.data;
  if (!data) return 0;
  for (const key of ['series', 'rows', 'cells', 'stages']) {
    if (Array.isArray(data[key])) return data[key].length;
  }
  return 0;
}

/** A KPI tile's value by label substring (case-insensitive). */
function kpiVal(kpiRow, labelSub) {
  const want = String(labelSub || '').toLowerCase();
  const hit = arr(kpiRow?.kpis).find((k) => String(k?.label || '').toLowerCase().includes(want));
  return hit ? hit.value : undefined;
}

/** The label of the top (first / largest) categorical row in a chart. The
 *  catCharts renderers sort desc, but the data may not be pre-sorted — pick the
 *  max by value across the supported shapes. Returns { label, value } | null. */
function topCategory(block) {
  const data = block?.chart?.data;
  if (!data) return null;
  const rows = [];
  arr(data.rows).forEach((r) => {
    if (r && typeof r === 'object') rows.push({ label: r.label ?? r.version ?? r.name, value: Number(r.value ?? r.count ?? r.failures) });
  });
  arr(data.series).forEach((s) => {
    if (Array.isArray(s)) rows.push({ label: s[0], value: Number(s[1]) });
    else if (s && typeof s === 'object') rows.push({ label: s.label ?? s.name ?? s.source, value: Number(s.count ?? s.value) });
  });
  arr(data.stages).forEach((s) => {
    if (Array.isArray(s)) rows.push({ label: s[0], value: Number(s[1]) });
  });
  const clean = rows.filter((r) => r.label != null && Number.isFinite(r.value));
  if (!clean.length) return null;
  clean.sort((a, b) => b.value - a.value);
  return clean[0];
}

/* ------------------------------------------------------------------ */
/* per-section grounded sentence builders                             */
/*   each returns a string | null. They read ONLY real fields.        */
/* ------------------------------------------------------------------ */

/* kpis — the "at a glance" tile row. Lead with the failure picture if present. */
function narrateKpis(section) {
  const row = blockOfKind(section, 'kpi_row');
  if (!row) return null;
  const failed = kpiVal(row, 'failed');
  const analyzed = kpiVal(row, 'analyzed') ?? kpiVal(row, 'events');
  const actorsHit = kpiVal(row, 'hitting a failure') ?? kpiVal(row, 'affected');
  const f = Number(failed);
  const a = Number(analyzed);
  if (Number.isFinite(f) && f > 0 && Number.isFinite(a) && a > 0) {
    const usersClause = Number.isFinite(Number(actorsHit)) && Number(actorsHit) > 0
      ? `, hitting ${groupNum(actorsHit)} ${plur(actorsHit, 'user')}`
      : '';
    return `Of ${groupNum(a)} events analyzed, ${groupNum(f)} failed${usersClause}.`;
  }
  if (Number.isFinite(a) && a > 0) {
    return `${groupNum(a)} events analyzed across the affected window.`;
  }
  // last resort: count the tiles
  const n = arr(row.kpis).length;
  return n >= 2 ? `${countWordCap(n)} headline numbers from the analyzed window.` : null;
}

/* timeline — the chart-first event-volume view. Anchor on span + pivots. */
function narrateTimeline(section) {
  const tl = blockOfKind(section, 'timeline');
  const chart = blockOfKind(section, 'chart');
  const events = arr(tl?.events);
  const span = tl?.span;
  const n = span?.count ?? events.length ?? chartLen(chart);
  const deploy = arr(tl?.pivots).find((p) => p?.kind === 'change' || p?.kind === 'first_signal');
  if (Number.isFinite(Number(n)) && Number(n) >= 2) {
    if (deploy?.source) {
      const src = intName(String(deploy.source).split('/')[0]);
      return `Ordered, the ${groupNum(n)} timed signals pivot on the ${src} change.`;
    }
    if (span?.from && span?.to) {
      return `${countWordCap(n)} timed signals laid out from ${span.from} to ${span.to}.`;
    }
    return `The ${groupNum(n)} timed signals in order, oldest to newest.`;
  }
  return null;
}

/** Looks like a version / deploy / release tag (e.g. "v2.2.1v", "2.2.1",
 *  "release-42", "build 1.0"). These make the strongest "shared deploy" glue. */
function looksLikeVersion(label) {
  const s = String(label || '').trim();
  if (!s) return false;
  return /(^v?\d+\.\d+)|(\bv\d)|(\brelease\b)|(\bbuild\b)|(\bdeploy\b)/i.test(s);
}

/** Looks like a person name (two/three capitalized-or-lowercase words, no
 *  digits/symbols) — a weak "shared anchor" we should NOT frame as the glue. */
function looksLikePerson(label) {
  const s = String(label || '').trim();
  if (!s || /\d|[/@_#.]/.test(s)) return false;
  const words = s.split(/\s+/);
  return words.length >= 2 && words.length <= 3 && words.every((w) => /^[a-zA-Z]+$/.test(w));
}

/* causal — the compact relationship graphic. THE anti-repetition rule: do NOT
   restate signal text; instead say how many signals across which tools resolve
   to the shared anchor, and offer "here's the chain". Picks a MEANINGFUL anchor
   (a version/deploy like v2.2.1v) over an incidental one (a person name). */
function narrateCausal(section) {
  const cc = blockOfKind(section, 'causal_chain');
  if (!cc) return null;
  const nodes = arr(cc?.dag?.nodes);
  const edges = arr(cc?.dag?.edges);
  const signals = nodes.filter((nd) => nd?.type === 'signal');
  // non-signal nodes are candidate anchors (entities AND untyped glue like the
  // version node, which the backend may emit with type null) — exclude signals.
  const anchors = nodes
    .filter((nd) => nd && nd.type !== 'signal' && String(nd.label || '').trim())
    .map((nd) => String(nd.label).trim());

  // tool names from the signal nodes (these carry the integration)
  const tools = [];
  const seen = new Set();
  for (const s of signals) {
    const k = String(s?.integration || '').trim().toLowerCase();
    if (k && !seen.has(k)) { seen.add(k); tools.push(intName(k)); }
  }

  // Choose the best shared anchor: a version/deploy first; otherwise any anchor
  // that is NOT a person name. A person ("tom fischer") is never the deploy glue.
  const version = anchors.find(looksLikeVersion);
  const nonPerson = anchors.find((a) => !looksLikePerson(a));
  const sharedEntity = version || nonPerson || '';
  const nSig = signals.length;

  if (nSig >= 2 && tools.length >= 2) {
    if (sharedEntity) {
      const noun = looksLikeVersion(sharedEntity) ? `${sharedEntity} deploy` : sharedEntity;
      return `${countWordCap(nSig)} signals across ${joinNames(tools)} resolve to the same ${noun} — here's the chain.`;
    }
    return `${countWordCap(nSig)} signals across ${joinNames(tools)} link up — here's how they connect.`;
  }
  if (sharedEntity && tools.length >= 1) {
    const noun = looksLikeVersion(sharedEntity) ? `the ${sharedEntity} deploy` : sharedEntity;
    return `Signals from ${joinNames(tools)} all trace back to ${noun}.`;
  }
  if (tools.length >= 2 && nSig >= 2) {
    return `${countWordCap(nSig)} signals across ${joinNames(tools)} link up — here's how they connect.`;
  }
  if (edges.length >= 2) {
    return `${countWordCap(edges.length)} verified edges connect the change to the failures.`;
  }
  return null;
}

/* evidence — the cited-claim table. Say how many claims and the entailment
   split, WITHOUT restating any claim text (anti-repetition). */
function narrateEvidence(section) {
  const tbl = blockOfKind(section, 'evidence_table');
  const rows = arr(tbl?.rows);
  const n = rows.length;
  if (n < 1) return null;
  const confirms = rows.filter((r) => r?.entail_icon === 'confirms').length;
  const thin = rows.filter((r) => r?.entail_icon === 'insufficient').length;
  if (confirms > 0 && thin > 0) {
    return `${countWordCap(n)} cited ${plur(n, 'claim')} — ${countWord(confirms)} confirmed by ${plur(confirms, 'its source', 'their sources')}, ${countWord(thin)} still thin.`;
  }
  if (confirms > 0 && confirms === n) {
    return `All ${countWord(n)} cited ${plur(n, 'claim')} are confirmed by ${plur(n, 'its source', 'their sources')}.`;
  }
  if (confirms > 0) {
    return `${countWordCap(n)} cited ${plur(n, 'claim')}, ${countWord(confirms)} entailed by ${plur(confirms, 'its source', 'their sources')}.`;
  }
  return `${countWordCap(n)} cited ${plur(n, 'claim')}, each with its source.`;
}

/* impact — quantified who/what was affected. Anchor on the failure outcome or
   the regressing version if the cohort chart is present. */
function narrateImpact(section) {
  const charts = blocksOfKind(section, 'chart');
  if (!charts.length) return null;
  // outcome split donut → failure count; top events/errors → leading label.
  const outcome = charts.find((b) => /outcome/i.test(String(b?.id || '')) || b?.chart?.type === 'donut');
  const fail = outcome ? topCategoryValueFor(outcome, 'failure') : null;
  if (Number.isFinite(fail)) {
    return `The measured fallout: ${groupNum(fail)} failed ${plur(fail, 'event')} in the analyzed set.`;
  }
  const top = topCategory(charts[0]);
  if (top && top.label) {
    return `Quantifying the damage — "${cap(top.label)}" leads at ${groupNum(top.value)}.`;
  }
  return 'Charting who and what the regression actually hit.';
}

/* value of a specific category (e.g. "failure") in an outcome donut/bar. */
function topCategoryValueFor(block, wantLabelSub) {
  const data = block?.chart?.data;
  if (!data) return null;
  const want = String(wantLabelSub || '').toLowerCase();
  const rows = [];
  arr(data.series).forEach((s) => {
    if (Array.isArray(s)) rows.push({ label: s[0], value: Number(s[1]) });
    else if (s && typeof s === 'object') rows.push({ label: s.label ?? s.name ?? s.source, value: Number(s.count ?? s.value) });
  });
  arr(data.rows).forEach((r) => {
    if (r && typeof r === 'object') rows.push({ label: r.label ?? r.name, value: Number(r.value ?? r.count) });
  });
  const hit = rows.find((r) => String(r.label || '').toLowerCase().includes(want) && Number.isFinite(r.value));
  return hit ? hit.value : null;
}

/* ---- territories: each has its own voice (eng/obs/analytics/finance/voice) -- */

/* territory-eng — "what changed". Anchor on change-record count + tools. */
function narrateTerritoryEng(section) {
  const tools = toolsFor(section);
  const row = blockOfKind(section, 'kpi_row');
  const changes = kpiVal(row, 'change records') ?? kpiVal(row, 'change');
  const c = Number(changes);
  if (Number.isFinite(c) && c > 0) {
    const where = tools.length ? ` in ${joinNames(tools)}` : '';
    return `${countWordCap(c)} code and work-item ${plur(c, 'change')}${where} sit on the change side.`;
  }
  if (tools.length) {
    return `What shipped${tools.length === 1 ? '' : ' across'} ${joinNames(tools)}, on the change side.`;
  }
  return null;
}

/* territory-observability — telemetry. Anchor on the top error if present. */
function narrateTerritoryObservability(section) {
  const tools = toolsFor(section);
  const errChart = blocksOfKind(section, 'chart').find((b) => /error/i.test(String(b?.title || '')) || /error/i.test(String(b?.id || '')));
  const top = errChart ? topCategory(errChart) : null;
  if (top && top.label && tools.length) {
    return `${joinNames(tools)} ${plur(tools.length, 'surfaces', 'surface')} ${top.label} as the top error — here's the telemetry.`;
  }
  if (top && top.label) {
    return `${top.label} is the most frequent error in the telemetry.`;
  }
  if (tools.length) {
    return `Error and event telemetry from ${joinNames(tools)}.`;
  }
  return null;
}

/* territory-analytics — behavioral funnel / cohort. Anchor on the drop-off
   funnel or the regressing cohort. */
function narrateTerritoryAnalytics(section) {
  const tools = toolsFor(section);
  const funnel = blocksOfKind(section, 'chart').find((b) => b?.chart?.type === 'funnel');
  if (funnel) {
    const stages = arr(funnel?.chart?.data?.stages);
    if (stages.length >= 2) {
      const where = tools.length ? ` from ${joinNames(tools)}` : '';
      return `The customer journey${where} — ${countWord(stages.length)} ${plur(stages.length, 'stage')} from view to purchase, to see where users drop.`;
    }
  }
  if (tools.length) {
    return `How users behaved, measured in ${joinNames(tools)}.`;
  }
  return null;
}

/* territory-finance — $ impact. Anchor on the failed-charge dollar total. */
function narrateTerritoryFinance(section) {
  const tools = toolsFor(section);
  const stripe = tools.length ? joinNames(tools) : 'Stripe';
  // the failed-charge bar carries data.total (USD) + per-reason rows w/ counts.
  const failBar = blocksOfKind(section, 'chart').find(
    (b) => /failed/i.test(String(b?.title || '')) || /failed-charges/i.test(String(b?.id || '')),
  );
  const total = failBar?.chart?.data?.total;
  const reasonRows = arr(failBar?.chart?.data?.rows);
  const charges = reasonRows.reduce((sum, r) => sum + (Number(r?.count) || 0), 0);
  const m = money(total);
  if (m && charges > 0) {
    return `${stripe} logged ${m} in failed charges across ${groupNum(charges)} ${plur(charges, 'decline')}.`;
  }
  if (m) {
    return `${stripe} shows ${m} in failed charges.`;
  }
  // a generic charge-$ bar (no failures) — report the total if present.
  const anyChart = blocksOfKind(section, 'chart')[0];
  const anyTotal = money(anyChart?.chart?.data?.total);
  if (anyTotal) {
    return `${stripe} accounts for ${anyTotal} in charges in scope.`;
  }
  return tools.length ? `The dollar impact, from ${stripe}.` : null;
}

/* territory-voice — voice of customer. Anchor on customer-signal count + channels. */
function narrateTerritoryVoice(section) {
  const tools = toolsFor(section);
  const row = blockOfKind(section, 'kpi_row');
  const signals = kpiVal(row, 'customer signals') ?? kpiVal(row, 'signals');
  const channels = kpiVal(row, 'channels');
  const s = Number(signals);
  const c = Number(channels);
  if (Number.isFinite(s) && s > 0) {
    if (Number.isFinite(c) && c > 0) {
      return `Customers raised it ${groupNum(s)} ${plur(s, 'time')} across ${groupNum(c)} ${plur(c, 'channel')}.`;
    }
    const where = tools.length ? ` in ${joinNames(tools)}` : '';
    return `${countWordCap(s)} customer ${plur(s, 'signal')}${where} on this.`;
  }
  if (tools.length) {
    return `What customers said, from ${joinNames(tools)}.`;
  }
  return null;
}

/* ruled-out — discarded/competing theories. Say how many and the disposition. */
function narrateRuledOut(section) {
  const ro = blockOfKind(section, 'ruled_out');
  const items = arr(ro?.items);
  const n = items.length;
  if (n < 1) return null;
  const dropped = items.filter((it) => it?.assessment === 'ruled_out').length;
  const open = items.filter((it) => it?.assessment === 'possible').length;
  if (n === 1) {
    return dropped === 1
      ? 'One competing theory was tested and ruled out.'
      : 'One alternative theory was weighed and left open.';
  }
  if (dropped > 0 && open > 0) {
    return `${countWordCap(n)} competing theories were tested — ${countWord(dropped)} dropped, ${countWord(open)} still open.`;
  }
  if (dropped === n) {
    return `${countWordCap(n)} competing theories were tested and ruled out.`;
  }
  return `${countWordCap(n)} alternative ${plur(n, 'theory', 'theories')} were weighed against the evidence.`;
}

/* caveats — limits / gaps / counter-evidence. Anchor on the kinds present. */
function narrateCaveats(section) {
  const cv = blockOfKind(section, 'caveats');
  const cards = arr(cv?.cards);
  const n = cards.length;
  if (n < 1) return null;
  const hasCausal = cards.some((c) => c?.kind === 'causal');
  const counter = cards.filter((c) => c?.kind === 'counter_evidence').length;
  const missing = cards.some((c) => c?.kind === 'missing_data');
  if (hasCausal && counter > 0) {
    return `Where this stays honest: the cause is correlation, not entailment, with ${countWord(counter)} ${plur(counter, 'piece')} of counter-evidence.`;
  }
  if (missing && counter > 0) {
    return `${countWordCap(n)} ${plur(n, 'caveat')} — gaps in the data and ${countWord(counter)} counter-${plur(counter, 'signal')} worth weighing.`;
  }
  if (hasCausal) {
    return 'One caveat up front: the causal claim is correlation, not direct entailment.';
  }
  return `${countWordCap(n)} ${plur(n, 'caveat')} that keep this read honest.`;
}

/* actions — recommended next steps. Anchor on the primary action's target. */
function narrateActions(section) {
  const ab = blockOfKind(section, 'actions');
  const actions = arr(ab?.actions);
  const primary = actions.find((a) => a?.kind === 'primary');
  const n = actions.length;
  if (n < 1) return null;
  if (primary?.target) {
    return `Where to go next — starting with ${intName(primary.target)}.`;
  }
  if (primary?.label) {
    return `Recommended next ${plur(n, 'step')}, ${primary.label.charAt(0).toLowerCase() + primary.label.slice(1)} first.`;
  }
  return n >= 2 ? `${countWordCap(n)} concrete next ${plur(n, 'step')}.` : null;
}

/* coverage — which sources contributed. Anchor on contributed vs total. */
function narrateCoverage(section) {
  const cs = blockOfKind(section, 'coverage_strip');
  const cov = cs?.coverage;
  if (!cov) return null;
  const total = Number(cov.total_tools);
  const contributed = arr(cov.contributed).length;
  const empty = arr(cov.empty).length;
  if (Number.isFinite(total) && contributed > 0) {
    const gapClause = empty > 0 ? `; ${groupNum(empty)} stayed quiet` : '';
    return `Grounded in ${groupNum(contributed)} of ${groupNum(total)} connected ${plur(total, 'source')}${gapClause}.`;
  }
  if (cov.trust_line) {
    // trust_line is a grounded sentence already; surface it as-is.
    return String(cov.trust_line);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* dispatcher                                                          */
/* ------------------------------------------------------------------ */

/* route by stable section id first (handles territory-* + verdict/tldr etc.),
   then fall back to the section kind for any non-standard id. */
const BY_ID = {
  kpis: narrateKpis,
  timeline: narrateTimeline,
  causal: narrateCausal,
  evidence: narrateEvidence,
  impact: narrateImpact,
  'territory-eng': narrateTerritoryEng,
  'territory-observability': narrateTerritoryObservability,
  'territory-analytics': narrateTerritoryAnalytics,
  'territory-finance': narrateTerritoryFinance,
  'territory-voice': narrateTerritoryVoice,
  'ruled-out': narrateRuledOut,
  caveats: narrateCaveats,
  actions: narrateActions,
  coverage: narrateCoverage,
};

const BY_KIND = {
  kpi_row: narrateKpis,
  timeline: narrateTimeline,
  causal_chain: narrateCausal,
  evidence_table: narrateEvidence,
  ruled_out: narrateRuledOut,
  caveats: narrateCaveats,
  actions: narrateActions,
  coverage_strip: narrateCoverage,
};

/**
 * narrateSection(section, result) -> string | null
 * The single grounded lead-in for a woven section. `result` is the full
 * investigation object (optional; only read defensively for cross-cutting facts
 * — the fixture has no `result.*`, so the builders ground in the section).
 */
export function narrateSection(section, result) {
  if (!section || typeof section !== 'object') return null;

  // Sections whose content the prose already restates → never lead-in.
  // (placement plan also drops these, but guard here too.)
  const id = String(section.id || '');
  if (
    id === 'verdict-sticky' ||
    id === 'verdict-headline' ||
    id === 'tldr' ||
    id === 'appendix'
  ) {
    return null;
  }

  let fn = BY_ID[id];
  // territory-* with an unexpected suffix → route by the territory field/kind.
  if (!fn && id.startsWith('territory-')) {
    const terr = String(section.territory || id.slice('territory-'.length));
    fn =
      terr === 'eng' ? narrateTerritoryEng :
      terr === 'observability' ? narrateTerritoryObservability :
      terr === 'analytics' ? narrateTerritoryAnalytics :
      terr === 'finance' ? narrateTerritoryFinance :
      terr === 'voice' ? narrateTerritoryVoice :
      null;
  }
  if (!fn) fn = BY_KIND[section.kind];
  if (!fn) return null;

  try {
    const out = fn(section, result);
    if (out == null) return null;
    const s = String(out).trim();
    return s.length ? s : null;
  } catch (_e) {
    // Never let a narration failure break the flow.
    return null;
  }
}

export default narrateSection;
