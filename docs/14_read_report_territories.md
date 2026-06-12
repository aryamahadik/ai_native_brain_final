# Read Path · Report Territories (per-domain framing)

## Thesis

The territory layer is the hallucination firewall's final enforcement point: five domain-specific
panel builders (`finance.py`, `analytics.py`, `observability.py`, `eng.py`, `voice.py`) each
accept the investigation's pre-verified `result` dict and produce a grounded, structured report
section — or return `None` and suppress the section entirely. Every number in every chart is
traced to a real field on a real row that the upstream KG-traversal + jury pipeline already
verified; no territory builder makes a DB query, calls an LLM, or introduces randomness. The
moat is layered: (1) each builder enforces at least two independent gates before emitting a
single block, (2) charts include only data that is already present and non-zero in the
pipeline's output, and (3) honest-gap prose blocks are emitted instead of fabricated visuals
whenever data is thin. The result is a PM-facing case report whose supporting charts are
structurally impossible to hallucinate — because the expensive, uncertain work (KG traversal,
jury scoring, NLI entailment, intelligent topic-scoped event classification) was done once,
upstream, and the territory layer is purely a deterministic, zero-cost reshaper of what the
pipeline already proved.

---

## Architecture & data flow

```
R10 cited synthesis → R11 DeBERTa-NLI gate
         │
         │  result dict (events / subgraph / timeline / evidence_chain /
         │               integration_plan / confidence / grounding)
         ▼
report/composer.py
  builds ctx:
    scoped_tools  = union of integration_plan tools ∩ subgraph nodes
    deploy_markers = change-tool timeline events (timestamps + labels)
         │
         ▼
report/sections.py  →  build_sections(result, ctx)
  ordered territory dispatch table:
    "territory-eng"           → territories/eng.py       build(result, ctx)
    "territory-observability" → territories/observability.py build(result, ctx)
    "territory-analytics"     → territories/analytics.py  build(result, ctx)
    "territory-finance"       → territories/finance.py    build(result, ctx)
    "territory-voice"         → territories/voice.py      build(result, ctx)
         │
         │  each builder returns  [Block] | Block | None
         │  _territory_blocks() unwraps panel dict → block list
         │  contract.section() wraps as Section (layer=2, accordion)
         ▼
ReportSpec  →  /api/investigate SSE stream
         │
         ▼
frontend/components/report/CaseReport.js
  ChartBlock.js renders: funnel / grouped_bar / annotated_line /
                         donut / bar / lollipop / waterfall / stacked_bar
```

**Shared infrastructure every builder imports:**
- `report/contract.py` — `safe()`, `_clean()`, `block()`, `chart_block()`, `kpi()`,
  `fmt_dt()`, `conf_from_result()`: the only path to serializable block dicts; enforces
  markdown-stripping and consistent JSON shape across all territories.
- `report/viz_select.py` — `pick_viz(data_shape, intent, territory, cardinality)`: a pure,
  deterministic lookup table that maps `(shape, intent, territory)` triples to a primary chart
  type and interchangeable alternatives; territory overrides (`observability+trend →
  annotated_line`, `analytics+flow → funnel`, `finance+composition → waterfall`) enforce
  domain-appropriate chart choices.

**Gate pattern** (uniform across all five builders):
1. Tool-in-scope gate: `plan.<domain>_tools ∩ ctx.scoped_tools` must be non-empty.
2. Real-data gate: at least one grounded non-zero value must exist in `result.events` (or the
   subgraph / timeline for eng/voice).
3. Per-block gate: every individual chart/KPI block builder returns `None` when its specific
   data is absent; `build()` returns `None` when zero blocks survived.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/read_report_territories/finance.md`](files/read_report_territories/finance.md) | Revenue impact panel (Stripe): failed-charge $ by decline reason + MRR waterfall | Two independent gates (`stripe in scope` AND real `_AMOUNT_FIELDS` present) make it structurally impossible to emit a dollar figure from an event count |
| [`files/read_report_territories/analytics.md`](files/read_report_territories/analytics.md) | User impact panel (Amplitude / Mixpanel / PostHog): conversion funnel + version cohort | Funnel stages built from a fixed cue-list covering all three tools' naming conventions simultaneously; cohort citations require the exact failure_pct figure to appear verbatim in an NLI-verified claim |
| [`files/read_report_territories/observability.md`](files/read_report_territories/observability.md) | Symptom/telemetry panel (Datadog / Sentry): failure-volume time-series + top errors + per-release cohort | `_MIN_BUCKETS=3` honesty gate prevents fabricated trends from sparse data; version-cohort citation requires both `failure_pct` AND `total` to appear in the same verified claim |
| [`files/read_report_territories/eng.md`](files/read_report_territories/eng.md) | Engineering & change panel (GitHub / GitLab / Jira / Linear): KPI + volume by stream + cumulative change over time | Double gate (`plan_change ∩ scoped`) prevents phantom change activity from plan/scope drift; cumulative time-series uses `_sort_key` total order over heterogeneous timestamp formats — never raises, never reorders |
| [`files/read_report_territories/voice.md`](files/read_report_territories/voice.md) | Customer voice panel (Zendesk / Intercom / Slack / Teams): KPI + by-channel breakdown + cumulative over time | Signal count equals exactly what the jury+PPR pipeline surfaced as evidence — no keyword scan, no sampling; dual-source merge (subgraph nodes + timeline) deduplicates by signal id without inflating counts |

---

## Deep dive

### finance.py

`finance.py` is the revenue-impact territory builder. It translates `result.events` Stripe data
into a failed-charge breakdown by decline reason and, when available, an MRR waterfall. The
hallucination firewall is implemented through two fully independent gates inside `build()`. Gate 1
checks whether `"stripe"` appears in `ctx.scoped_tools` (with a fallback to
`result.integration_plan.integrations` and `integration_plan.telemetry_tools` for partial results).
Gate 2 requires at least one of `_failed_charge_rows`, `_by_source_stripe_money`, or `_mrr_movements`
to return non-empty data after probing `_AMOUNT_FIELDS` — an explicit allowlist of twelve field
names (`amount_usd`, `amount_dollars`, `amount`, …, `amount_cents`) — with positive-only enforcement
and cents-to-dollars conversion. Crucially, the `_by_source_stripe_money` function documents in
code that "`count` is an event count, never dollars": a future maintainer who attempts to relax
this guard sees the design intent immediately.

The cleverest defensible detail is the `_num()` function's bool-rejection guard: Python's `bool`
is a subclass of `int`, so without `if isinstance(v, bool): return None`, a `True` status field
silently becomes 1 dollar and `False` becomes 0, seeding fake bars. This is closed at the type
level before any dollar aggregation. When failed-charge blocks render but no MRR movement data
exists, a prose block explicitly states: "the analyzed stripe data contains no subscription
movements (new / expansion / contraction / churn), only the failed-charge amounts above." The
PM sees an honest gap note, not a missing accordion section with no explanation.

Determinism is enforced by an `order` list in `_decline_breakdown_block` that captures
first-seen insertion order before sorting by `(-value, label)` — same events in, same bar order
out, regardless of Python dict iteration order across runtimes.

---

### analytics.py

`analytics.py` builds the "User impact" section when Amplitude, Mixpanel, or PostHog is in
scope. It produces two chart blocks: a conversion funnel (`[stage,count]` shape, `"funnel"` type
from `pick_viz`'s territory override for `(analytics, flow)`) and a version-cohort grouped bar
(`[version,outcome,count]`, `"grouped_bar"`). The funnel is assembled by `_funnel_stages()` from
`events.by_event_name` using a fixed `_STAGES` cue-list that covers all three tools'
naming conventions simultaneously — `"add_to_cart"`, `"add to cart"`, and `"addtocart"` all map
to the `"add"` stage without per-integration branching. Iteration runs `reversed(_STAGES)` (most
specific stage first) to prevent broad cues like `"view"` from stealing events that belong to
more specific stages.

The cohort block's most defensible detail is its citation mechanism: `build()` scans
`result.evidence_chain` for a claim whose text contains the exact `"%.1f"` formatted
`failure_pct` figure for one of the version-breakdown rows, then attaches that citation to the
chart block. The citation attaches only when the number appears verbatim in an NLI-verified
claim — preventing the block from citing evidence that never mentioned the failure rate. Version
cohort selection uses a `(failure_pct, version)` two-key sort for deterministic
`good`/`bad` version identification; if both sort keys resolve to the same version string, the
block is suppressed (not meaningful to compare a version against itself). The O1 fallback
in `_funnel_block` is equally deliberate: fewer than 2 non-zero stages → emit a `[category,value]`
bar with `data.caption="ordered steps unavailable"` rather than draw a misleading single-rung funnel.

---

### observability.py

`observability.py` is the symptom/telemetry panel for Datadog and Sentry. It emits up to three
blocks: a failure-volume time-series annotated with deploy markers (`"annotated_line"` type from
the `(observability, trend)` territory override), a top-errors horizontal bar
(`[entity,value]`, `"bar"`), and a per-release failure-rate cohort (`[version,outcome,count]`,
`"grouped_bar"`). The module's key guard is `_MIN_BUCKETS = 3`: `_failure_buckets()` groups
`events.sample_failures` by day using the pure `_day_bucket()` string-slice extractor (deliberately
avoiding `datetime.fromisoformat()` to eliminate timezone-handling exceptions). Fewer than 3 distinct
day-buckets means no time-series chart is drawn — instead, when other blocks succeed, a prose block
is appended stating the exact count of days found and the threshold of 3, as data-grounded text
rather than a generic disclaimer.

The most defensible mechanism is the chart-level citation system: `_cite_for_number()` walks
`result.evidence_chain` and attaches a citation label (e.g. "E5") to a block only when ALL of
the supplied numbers appear verbatim as substrings in the same verified claim. The cohort block
calls this with both `failure_pct` AND `total` — requiring two numbers to appear together prevents
accidental citation of a claim that mentions the same percentage in a different context. For the
top-errors bar, the top row's count must appear verbatim in a claim (e.g. "62" → "E5"). This
means every labeled chart bar in the observability panel can be pointed back to a specific
NLI-verified source sentence — a property no dashboard built from raw event queries can match.
Deploy markers from `ctx["deploy_markers"]` arrive pre-computed by `composer._deploy_markers()`
from the change-tool timeline; the observability builder never re-queries change tools, so the
marker timestamps are identical to those on the engineering panel.

---

### eng.py

`eng.py` is the "What changed" territory panel for GitHub, GitLab, Jira, and Linear. It builds
three blocks: a KPI row (total change records, tool count, first-change timestamp), a breakdown
chart of signal volume by `"integration/stream"` compound key (`"bar"` type, `color=integration`
encoding for multi-tool investigations), and a cumulative change-count curve over time with deploy
marker annotations (`"line"` or `"area"` type). The gate is a double intersection:
`plan_change ∩ scoped` — a change tool must appear in BOTH the investigation's LLM-generated plan
AND in the scoped-tools set the composer resolved from actual subgraph nodes. This prevents phantom
change activity when the plan mentioned a tool the investigation never actually entered.

Signal collection merges two sources: `result.subgraph.nodes` (which carry integration/stream
metadata but no clock) and `result.timeline` (which carries timestamps but may not have a node
for every row), unified by signal id with a synthetic `"tl::{source}::{time}"` fallback key for
timeline-only events. The cleverest technical detail is `_sort_key()` — a never-raising total
order over heterogeneous timestamps. It returns a `(priority, str)` tuple where `priority=0`
means parseable (four parsers tried in order: `fromisoformat`, then three `strptime` patterns
including Z-normalisation for ArcadeDB timestamps) and `priority=1` means unparseable (sorts last,
deterministically alphabetical). This means the cumulative curve is always monotonically ordered
regardless of timestamp format mix — it cannot silently reorder runs because of a `datetime`
parse exception on a dirty field.

The cumulative series `value=i` (running enumeration starting at 1) makes slope immediately
readable: a burst of commits just before a deploy marker is the signal the PM came to see. The
panel explicitly states it makes "zero DB calls" — all numbers derive from the `result` dict the
KG read path already produced with provenance.

---

### voice.py

`voice.py` builds the "Voice of customer" section for Zendesk, Intercom, Slack, and Teams. The
panel consists of a KPI row (total customer signals, channels reporting, first report date/time),
a by-channel breakdown chart (`[category,value]`, `"donut"` type), and a cumulative over-time
curve (`[time,value]`, `"annotated_line"` type) with deploy markers. Three independent gates guard
the function: `plan.voice_tools ∩ scoped_tools`, a non-empty `voice_signals` dict after collecting
from the subgraph and timeline, and a final `if not blocks: return None` terminal guard. The "first
report" KPI tile is present only when `timed` is non-empty and the earliest signal passed `_has_time`
— no heuristic, no approximation, no tile if no timestamp exists.

The dual-source merge is the most defensible data engineering in the file. Subgraph nodes (from the
jury+PPR pipeline) supply integration/stream metadata; timeline rows supply the clock. Merge
keyed by signal id; synthetic key `"tl::{source}::{time}"` handles timeline events with no matching
node (counted but not double-counted). The `events.by_source` fold is additive and contains an
explicit `if key in src_counter: continue` guard — a voice tool that emitted both subgraph signal
nodes and analytics events is counted once via the authoritative node count, not twice. The `bool`
guard in the analytics-layer fold closes the Python `True`-as-1 trap. The cumulative over-time
series uses the same `_sort_key` total-order approach as `eng.py` (four-parser cascade, `(1,s)`
fallback), so the customer-voice rise curve is always chronologically correct across the 18
integrations' heterogeneous timestamp formats.

The grounding lock is categorical: voice signal counts equal exactly the number of support signals
the jury+PPR pipeline surfaced as relevant evidence, not a keyword scan or a full-table count. A
PM reading "14 customer signals" can trace each one to a specific Zendesk ticket or Slack message
that the investigator assembled as evidence.

---

## Moats in this subsystem

- **No LLM, no network, no randomness in any territory builder.** All five files are pure Python
  deterministic transformers. Given identical `result` and `ctx`, every territory panel is
  byte-identical across runs. The investigation's prose carries minor Mistral variance; the
  structured chart data does not.

- **Dual-gate suppression over fabrication.** Every builder requires two independent gate
  conditions before emitting any block. Finance: Stripe in scope AND real dollar fields present.
  Analytics: telemetry tool in scope AND non-empty events. Observability: error tool in scope AND
  non-empty blocks. Eng: `plan_change ∩ scoped` non-empty AND non-empty signal collection. Voice:
  voice tool in scope AND non-empty `voice_signals`. A gated-but-empty investigation returns `None`
  cleanly.

- **`_AMOUNT_FIELDS` allowlist prevents count-as-dollars.** `finance.py` only reads money from a
  twelve-name allowlist; `_by_source_stripe_money` is documented as "count is an event count,
  never dollars." This is the most common hallucination in LLM analytics pipelines and is closed
  at the field-access layer.

- **`_MIN_BUCKETS=3` honest-trend gate.** `observability.py` will not draw a time-series from
  fewer than 3 day-buckets. The suppression emits explicit prose citing the exact count found and
  the threshold, grounded in real data.

- **Two-number verbatim citation match on chart blocks.** `observability.py`'s version-cohort
  citation requires both `failure_pct` AND `total` to appear together in the same NLI-verified
  claim. A chart block in Atmos can cite its data point back to a specific source sentence; that
  citation is grounded, not decorative.

- **`plan ∩ scoped` double gate prevents phantom cross-tool leakage.** `eng.py` and `voice.py`
  each enforce an intersection of the plan's declared tools and the composer's scoped tools. This
  is the same mechanism that blocks "a GitHub query landing on GitLab" — a change tool in the
  plan that the investigation never actually entered scope on produces zero panel, zero blocks.

- **`_sort_key` total order closes the timestamp-format trap.** Both `eng.py` and `voice.py` use
  a four-parser cascade returning a `(priority, str)` 2-tuple. Unparseable timestamps sort last,
  deterministically. Mixed ISO/UTC/date-only/datetime-object inputs from 18 integrations never
  reorder the cumulative curve or silently surface the wrong "first change" or "first report" date.

- **Dual-source merge without double-counting.** `voice.py` merges subgraph nodes (metadata) and
  timeline rows (timestamps) by signal id; the `events.by_source` additive fold skips keys
  already in the signal counter. No support tool is counted twice regardless of how many times it
  appears across the pipeline's output structures.

- **Zero marginal cost.** Every territory builder reads pre-aggregated dicts that the evidence
  analyst layer (`evidence_tools.py`) computed once with receipt-carrying SQL tools. The territory
  layer is O(n) over bounded sample lists with no model inference, no embeddings, and no DB
  round-trips. The cost principle — cheap encoders on the bulk, LLMs only on the hard 5% — is
  satisfied trivially at this layer.

---

## For the website

- **"Every chart in the report is grounded, or it doesn't exist."** The territory builders enforce
  at least two independent gates before emitting a single block. Stripe data with no dollar-amount
  fields produces no "Revenue impact" panel. A Sentry investigation with only one day of sampled
  failures produces no trend line — but names exactly why (1 day found, 3 needed). A voice tool in
  scope that the jury found no relevant signals for produces no customer-voice section. The absence
  of a section is itself informative.

- **"Real dollars, not event counts — automatically."** The finance panel reads charge amounts from
  an explicit twelve-field allowlist with positive-only enforcement and cents-to-dollars conversion.
  A `count` field on the same Stripe row can never be misread as a dollar figure. Each failed-charge
  bar shows both the dollar exposure and the number of charges, auditable to the source record.

- **"Decline-reason breakdown, zero SQL."** When Stripe failure rows carry decline codes, Atmos
  aggregates dollar exposure per reason and ranks by impact inside the investigation answer — no
  Stripe dashboard, no analyst required.

- **"Charts that admit when data is thin."** The observability panel enforces a minimum-bucket
  honesty gate: fewer than 3 days of sampled failures → no trend line, and a data-grounded prose
  explanation instead. A tool that never fabricates a trend is one a PM can trust in a post-mortem.

- **"The funnel inside the incident."** When a checkout investigation completes with Amplitude or
  Mixpanel in scope, the report surfaces exactly where in the purchase funnel users dropped off
  (view → add → checkout → purchase) with real event counts, cross-referenced against the release
  version that regressed — automatically, from the same evidence pipeline that built the root-cause case.

- **"Deploy markers auto-overlaid from your change tools."** Code pushes from GitHub or Linear appear
  as vertical annotation overlays on both the failure-volume time-series and the customer-voice
  over-time curve. The correlation between a code change and an error spike (or a support-ticket
  surge) is shown visually without manual dashboard alignment — because both panels derive their
  deploy marker timestamps from the same shared `ctx["deploy_markers"]` list built by the investigation's
  KG traversal.

- **"Customer reports grounded to exact tickets the AI read."** The voice panel counts only the
  support signals the jury+PPR pipeline surfaced as evidence. The "Customer signals" KPI and the
  "First report" timestamp are both traceable to specific Zendesk tickets or Slack messages in the
  investigation's evidence chain — not keyword scans or full-table aggregates.

- **"Change intelligence, not an activity feed."** The engineering panel shows only the GitHub/Jira/
  Linear change signals the investigation actually surfaced from the knowledge graph, volume-broken
  by stream type (commits vs PRs vs issues), on a cumulative time curve annotated with deploy
  markers. Every count carries the same citation references as the prose case file above it — zero
  divergence between the structured data and the cited answer.
