# Read Path · Report Blocks

## Thesis

The seven block builders in `brain/read/report/blocks/` are the surface where Atmos's entire anti-hallucination architecture becomes visible to the analyst. Each builder is a pure, deterministic function that converts the RJR pipeline's already-verified `result` dict into a specific, frontend-renderable report section — a verdict headline, a KPI tile row, a grounded incident timeline, a causal-chain DAG, an evidence table, a set of impact charts, and a caveats-plus-ruled-out honesty block. The critical moat is what these builders refuse to do: none calls an LLM, none reads the database, and none invents data. Every rendered tile, edge, timeline row, and bullet traces to a real field of `result` produced by the upstream pipeline (NLI-verified triple extraction, graph-grounded event aggregation, DeBERTa-gated synthesis). An investigation into a checkout regression surfaces the exact failure count, the precise version-to-failure correlation, the grounded causal path from a GitHub commit to a Stripe charge spike, and a mandatory amber card stating whether the root-cause sentence was verbatim-entailed or only corroborated by correlation — all without a single hallucinated sentence. This is the concrete, auditable proof of the hallucination firewall at the product's most visible layer.

---

## Architecture & data flow

The seven builders are orchestrated by `brain/read/report/sections.py` (called from `composer.py`), which applies a gate check per section and routes each builder's output into a named `Section` dict. The full `ReportSpec` is then streamed to the frontend via the `/api/investigate` SSE endpoint (spawned by the `.venv` FastAPI server). The frontend `CaseReport.js` renders each section from that spec.

```
POST /api/investigate   (server.py, .venv FastAPI)
  └── spawns: python3 -m brain.read.investigate_all
        └── RJR algorithm (R0–R11)
              └── result dict  ──────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                                              │
              brain/read/report/composer.py  compose(result)                                                                 │
                └── _scoped_tools() + _conf() + deploy_markers → ctx                                                         │
                └── build_sections(result, ctx)  [sections.py]                                                               │
                      │                                                                                                       │
                      ├─ 1. verdict_build(result, ctx)      → verdict-sticky section (L1, always visible)                    │
                      ├─ 2. verdict_build(result, ctx)      → tldr section (L1, always visible)                              │
                      ├─ 3. kpis_build(result, ctx)         → kpis section (L1)                                              │
                      ├─ 4. (territory charts)                                                                                │
                      ├─ 5. timeline_build(result, ctx)     → timeline section (L2 accordion)                                │
                      ├─ 6. causal_build(result, ctx)       → causal section (L2)                                            │
                      ├─ 7. evidence_build(result, ctx)     → evidence section (L2)                                          │
                      ├─ 8. impact_build(result, ctx)       → impact section (L2)                                            │
                      ├─ 9. ruled_out_build(result, ctx)    → ruled-out section (L2)                                         │
                      └─ 10. ruled_out_build(result, ctx)   → caveats section (L2)                                           │
                                                                                                                              │
              brain/read/report/contract.py  ◄─ imported by ALL builders (block/kpi/chart_block/safe/_clean/fmt_dt/conf_from_result)
              brain/read/report/viz_select.py ◄─ imported by impact.py + timeline.py (pick_viz)
                                                                                                                              │
              ReportSpec JSON  ──────────────────────────────────────────────────────────────────────────────────────────────
                └── SSE event report_spec → CaseReport.js (Next.js frontend)
```

**Shared upstream data sources (all pre-computed by the RJR pipeline before any builder runs):**

| result field | Populated by | Consumed by |
|---|---|---|
| `result.root_cause`, `result.answer` | R10 cited synthesis + casefile trailer | verdict, ruled_out |
| `result.evidence_chain` | R10 synthesis (cite/claim/entailed/nli_score) | verdict, kpis, impact, evidence |
| `result.hypotheses`, `result.ruled_out` | R8 hypothesize + R9 debate | ruled_out |
| `result.grounding` | R11 DeBERTa-NLI gate | verdict, ruled_out, kpis, evidence |
| `result.events` | R8.5 evidence agent (intelligent_scan) | kpis, impact, verdict, timeline |
| `result.timeline` | detective.py build_chronological_timeline | timeline, causal |
| `result.graph_chains` | detective.py build_graph_chains | causal |
| `result.subgraph` | viz.py PCST bound (R7) | causal, evidence |
| `result.integration_plan` | integration_plan.py | verdict, timeline |
| `result.counter_evidence`, `result.missing_data` | R10 / casefile | ruled_out |

**No builder reads from ArcadeDB.** All KG traversal is done upstream by the pipeline; the builders are pure transformers over the already-assembled `result` dict.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`causal.py`](files/read_report_blocks/causal.md) | Builds the "How it connects" DAG + swimlane section from `graph_chains` and the PCST subgraph | Every rendered edge is an NLI-verified KG relationship with a provenance span — no LLM, no invented structure |
| [`ruled_out.py`](files/read_report_blocks/ruled_out.md) | Builds the "Ruled out" accordion + mandatory "Caveats & gaps" honesty cards | The causal-ceiling card surfaces the DeBERTa entailment result in plain English and caps confidence at medium when the root cause is not verbatim-entailed |
| [`impact.py`](files/read_report_blocks/impact.md) | Builds up to four grounded charts (version cohort, outcome donut, top events, top errors) from `result.events` | "No data, no chart" enforced in three nested layers; citations attach only when the exact numeric value appears verbatim in an evidence claim |
| [`timeline.py`](files/read_report_blocks/timeline.md) | Converts timed evidence events into a pivot-annotated event list + companion cumulative line chart | Three narrative pivots (FIRST SIGNAL / DEPLOY / IMPACT) resolved from the investigation's own data via a strict priority cascade, never heuristic-guessed |
| [`verdict.py`](files/read_report_blocks/verdict.md) | Builds the prose verdict (root cause as headline) and the five-bullet TL;DR summary block | Double-intersection citation check (ref must be in hypothesis's `evidence_for` AND in the real `evidence_chain`) ensures the headline claim and its citations are structurally consistent |
| [`kpis.py`](files/read_report_blocks/kpis.md) | Builds the "Impact at a glance" KPI tile row (total / failed / success / actors / $ at risk) | Explicit `isinstance(v, bool) → None` guard closes the Python bool-as-int class of silent corruption; Stripe $ tile is integration-gated |
| [`evidence.py`](files/read_report_blocks/evidence.md) | Converts `evidence_chain` into a citable evidence table with per-claim NLI classification | Three-tier `confirms / correlates / insufficient` vocabulary using the jury's own `relevance_floor` as the "correlates" threshold, not a hardcoded constant |

---

## Deep dive

### `causal.py` — Evidence DAG + swimlane

`causal.py` takes the investigation's `graph_chains` (trust-weighted multi-hop paths from `detective.py`) and the PCST-bounded `subgraph` (from `viz.py`, R7), and produces two complementary structures: a directed acyclic graph of nodes and edges and a per-integration swimlane view on a shared ISO clock. Node metadata is assembled by a two-pass overlay: `subgraph.nodes` supplies KG structural metadata (`integration`, `stream`, `type`) while the `timeline` list adds real event timestamps and `F#`/`E#` citation refs.

The cleverest design decision is the anti-explosion guard in `_collect_dag`: subgraph edges are only included when both their endpoints are already in the DAG (i.e., brought in by a chain hop). The PCST subgraph can carry 200+ `SHARED_ENTITY` edges for a common entity like `v2.2.1`, but only the intra-DAG subset rides along — keeping the causal graph bounded and narrative-focused, not a dump of the full neighborhood. Edge visual encoding is epistemically honest: `SIMILAR_TO` (cosine similarity, weakest) renders dashed, `TEMPORAL_NEAR` (time co-occurrence) renders dotted, and `REFERENCES`/`SHARED_ENTITY`/`REL_*` (directly extracted and NLI-verified) render solid; opacity scales linearly with the stored NLI-grounded confidence score. If no ≥2-hop chain exists and fewer than 3 subgraph nodes are connected, the block returns `None` rather than rendering a thin single-edge "causal diagram" — honesty over padding.

### `ruled_out.py` — Honesty engine

`ruled_out.py` produces two outputs from a single `build()` call: the `ruled_out` accordion (theories the investigation weighed and discarded) and the `caveats` block (mandatory amber cards). The ruled-out accordion merges two upstream sources — `result.ruled_out` (simple `{hypothesis, why}` pairs) and `result.hypotheses` (richer `{statement, assessment, rationale, evidence_for, evidence_against}` from the R8/R9 PM-vs-Engineer debate) — into a single list keyed on lowercased hypothesis text. The `"possible"` assessment (not just `"ruled_out"`) is included so analysts see every alternative theory seriously considered, not only dead-on-arrival ones.

The caveats block is the hallucination firewall's user-visible proof. `_grounding_cards` reads `result.grounding` (from the R11 DeBERTa gate) and emits the non-negotiable causal-ceiling card: when `root_cause_entailed is False` (the common case — free-form causal reasoning rarely has verbatim textual support), an amber card explicitly states the confidence is capped at medium because the claim is supported by correlation, not entailment. The card's `detail` dict carries machine-readable `root_cause_score` so downstream tooling can consume it programmatically. The module never returns `None` for the caveats block — a safety-net card fires if all other sources are empty, ensuring the section is never structurally absent. Counter-evidence citation chips are validated against `result.evidence_chain` via regex `\b([FE]\d+)\b` before being surfaced, preventing dangling refs in the frontend.

### `impact.py` — Four grounded chart views

`impact.py` builds up to four charts from `result.events`: a `_version_cohort` grouped bar (failure vs success per release version), an `_outcome_donut` (outcome proportions), a `_top_events` horizontal bar (top 8 event names by frequency), and a `_top_errors` horizontal bar (top error messages). Each chart type is chosen via `viz_select.pick_viz`, which filters both primary and alternative types through a `RENDERABLE_CHARTS` frozenset — ensuring the frontend never receives a chart type it has no renderer for.

The cleverest element is the `_version_cohort` worst-version ranking: a two-key sort on `(failure_pct, raw_failures)` identifies the culprit release and passes it to `encoding.highlight`, so the frontend can call it out in a distinct color without any manual annotation. Citations attach only when the exact numeric value appears verbatim in an evidence claim via `_cite_for_number` — a substring match on claim text, not semantic similarity. The `_outcome_donut` deliberately carries no citation: `by_outcome` holds event counts (193 failures) while evidence claims may name actor counts (164 users) — attaching the cite would create a false numeric link. The `_num()` bool guard (`isinstance(v, bool) → None`) closes the Python bool-as-int corruption class for every value in every chart.

### `timeline.py` — Cross-integration incident timeline

`timeline.py` converts the raw `result.timeline` list into two blocks: a pivot-annotated event list sorted chronologically and a companion annotated cumulative line chart. The module handles timestamp heterogeneity from 18 integrations via `_sort_key`, which normalizes ISO 8601 strings (including `Z`-suffix UTC, date-only, full offset) to a total order via a tiered `(tier, canonical_string)` tuple — tier 0 for parseable timestamps, tier 1 for unparseable fallbacks, both deterministic.

The three narrative pivots — FIRST SIGNAL (earliest timed event), CHANGE/DEPLOY (first event from `integration_plan.change_tools`), and IMPACT (first known failure id from `events.sample_failures`, fallback: first event from `integration_plan.error_tools`) — are resolved from the investigation's own data via a strict priority cascade. A list-valued `pivot_roles` map (rather than a plain `id → single-role` dict) is the key correctness decision: when the earliest event is also from a change tool, both `"first_signal"` and `"change"` roles are preserved, preventing the silent data loss a single-role dict would cause. The hard gate (`len(timed) < 2 → None`) ensures the timeline section never renders with fewer than two data points.

### `verdict.py` — Detective's closing statement

`verdict.py` builds the two highest-visibility blocks in every report: the prose verdict (root cause as headline, 2–4-sentence narrative lead as body) and the five-bullet TL;DR (what / why / impact / status / next). The `_lead_paragraph` function extracts only the pre-`##`-header lead from the synthesized answer, cleaning it via `casefile.strip_md` plus its own `_MD_HDR` and `_LIST_MARK` regex passes to remove residual markdown artifacts that would otherwise render as `**v2.2.1 caused...` in the hero headline.

The double-intersection citation check in `_root_cause_citations` is the hallucination firewall at the report's most-read line: a ref only appears if it is both in the root-cause hypothesis's `evidence_for` list AND resolves to a real entry in `result.evidence_chain`. An LLM-invented citation that never made it into the evidence registry is silently dropped. The honest no-data path (`"No conclusive cause"` with `citations=[]`) guarantees the verdict is never fabricated when evidence is absent. The status bullet in the TL;DR always fires (it reads from `C.conf_from_result`, which always returns a dict), so the TL;DR block is never structurally empty.

### `kpis.py` — Headline metric tiles

`kpis.py` builds the "Impact at a glance" row of KPI tiles: total events analyzed, failed events with failure-rate delta badge, successful events, neutral events, distinct actors, actors hitting a failure, and optionally a "$ at risk" tile for Stripe-scoped investigations. `_failure_pct` uses a two-pass approach (prefer the upstream-computed `by_outcome.failure.pct` over re-dividing `failure_events / total_events`) to avoid denominator mismatch. `_dollars_at_risk` is gated on `"stripe" in ctx["scoped_tools"]` before scanning `sample_failures` for `amount_usd`/`amount`/`usd`/`value`/`revenue`/`dollars` fields in preference order, and a `found` flag ensures `total=0.0` from an all-None scan returns `None` rather than a misleading `$0.00` tile.

The `_num()` bool guard (`isinstance(v, bool) → None`) is the critical correctness fix: without it, a `status: True` field on a Stripe record would silently become `$1.00` at risk. The block's citation linkage uses exact-string matching (`str(fail_actors) in str(claim)`) rather than fuzzy comparison, so a "164" tile only gets a cite when the evidence claim literally says "164" — the same strict citation standard as the rest of the system.

### `evidence.py` — Per-claim NLI audit table

`evidence.py` converts `result.evidence_chain` into a six-column table: ref, claim, source integration, timestamp, entailment icon, and NLI score. The O1 grounding rule is enforced inline: claims without a `cite` field are silently dropped (a claim with no citation anchor has no source registry entry and cannot be a row in an auditable table). Integration attribution is resolved via a single upfront pass over `result.subgraph.nodes` into a `node_id → integration` dict, enabling per-row source badges across all 18 integrations.

The `_entail_icon` three-tier vocabulary (`confirms / correlates / insufficient`) is the design's most precise feature: the "correlates" band uses `result.events.relevance_floor` — the same threshold the R5 node-jury used during the investigation — rather than a hardcoded constant. This means the icon classification is self-consistent: a score that cleared the jury's gate shows `correlates`; a score that fell below it shows `insufficient`. A binary entailed/not-entailed label would hide the meaningful middle band of correlative evidence that informs PM decision-making without overclaiming.

---

## Moats in this subsystem

- **No LLM in any builder.** All seven files are pure Python over already-assembled data — zero model calls, zero network calls, zero randomness. Cost at 100k+ signals: microseconds per report.

- **No block without data.** Every builder returns `None` (and `sections.py` drops the section) when its source fields are empty. Empty sections never render; the system stays silent rather than padding with zeros or generic prose.

- **Every edge in the causal DAG is a provenance receipt.** `causal.py` only renders edges that came through `tools.find_path` (which traversed the NLI-verified KG) or the PCST subgraph — with an anti-explosion guard that removes any edge whose endpoints were not first brought in by a curated chain hop.

- **Causal ceiling is always surfaced.** `ruled_out.py`'s `_grounding_cards` emits an amber card whenever `result.grounding.root_cause_entailed is False`, explicitly capping confidence at medium. This is not optional or toggleable — the caveats block is the only builder that never returns `None`.

- **Citation chips are structurally validated before rendering.** Both `verdict.py` (`_root_cause_citations` intersects `evidence_for` with the real `evidence_chain` registry) and `ruled_out.py` (`_grounded_refs_in` regex-matches and then cross-checks against the evidence chain) enforce that no dangling `F#`/`E#` ref reaches the frontend.

- **Pivot labels are resolved from structured data, not keyword-matched labels.** `timeline.py` resolves DEPLOY from `integration_plan.change_tools` and IMPACT from known failure IDs in `events.sample_failures` — not by scanning event labels for words like "deploy" or "error." This prevents label-chasing bugs from a wrong integration's event appearing as a pivot.

- **The floor used for "correlates" is the jury's own floor.** `evidence.py`'s three-tier NLI icon uses `result.events.relevance_floor` (the same 0.45 threshold from `brain/config.py` that the R5 node-jury used), not a hardcoded constant. The icon classification is internally consistent with the jury's decisions.

- **Python bool-as-int class of corruption is closed.** Both `kpis.py` and `impact.py` carry an explicit `isinstance(v, bool) → None` guard in their `_num()` utility, preventing a `True` status field from silently becoming a `1` count or `$1.00` tile.

- **The `_version_cohort` worst-version is data-derived, not annotated.** The two-key sort `(failure_pct, raw_failures)` in `impact.py` identifies the culprit release and passes it directly to `encoding.highlight` — the frontend callout is grounded, not guessed by a UI heuristic.

- **Visual encoding in the causal DAG maps to epistemological strength.** Edge `style` (solid/dashed/dotted) and `opacity` (linear interpolation of NLI confidence score, clamped `[0.35, 1.0]`) encode how strongly each link is grounded — `REFERENCES`/`SHARED_ENTITY` solid, `SIMILAR_TO` dashed, `TEMPORAL_NEAR` dotted. A PM can read evidence strength from the diagram without reading the provenance JSON.

---

## For the website

- **"Every link in the causal chain is an evidence receipt, not a guess."** The "How it connects" diagram only renders edges that passed the write-path NLI verification gate — each carries the exact text span that grounds it. Competing tools that generate causal graphs with an LLM cannot offer this guarantee.

- **"Atmos tells you when it's not sure — and proves why."** The mandatory amber card in every investigation report states whether the root-cause sentence was verbatim-entailed or only correlation-supported, with a machine-readable entailment score. Confidence is structurally capped at medium when entailment fails. No other AI investigation tool exposes its epistemics at this level of specificity.

- **"The bad version is highlighted automatically."** The version-cohort chart ranks releases by failure rate (not raw count), identifies the culprit, and highlights it in the chart encoding — derived from grounded telemetry, not an LLM annotation.

- **"Stripe revenue risk, surfaced in the same screen as the root cause."** When a checkout investigation touches Stripe data, the "$ at risk" tile aggregates actual charge amounts from sampled failures — only when real dollar figures are present, never when they aren't. No SQL query required.

- **"Zero hallucination at the most-read line."** The verdict headline is the only line most PMs read. It passes a double-intersection citation check (ref in hypothesis evidence list AND in the evidence registry) and falls back to "No conclusive cause" rather than fabricating a root cause when evidence is absent.

- **"Ruled out is not a disclaimer — it's the audit trail."** Every investigation includes an expandable accordion listing the alternative theories the AI tested and discarded, with the reasoning and evidence refs. This is the literal output of the PM-vs-Engineer R9 debate stage, not a generated summary.

- **"Each evidence claim is NLI-checked and labelled confirms / correlates / insufficient."** The evidence table exposes DeBERTa's per-claim result in plain English using the same threshold the jury used — so the label is internally consistent, not a post-hoc overlay.

- **"Five bullet TL;DR that knows what it measured."** The TL;DR combines a narrative "why" with an exact measured failure count (from the evidence agent), the NLI-checked confidence level in plain English, and the specific tool to investigate next — all traceable to a real field, none generated by a language model.
