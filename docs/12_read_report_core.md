# Read Path · Dynamic Report — Composer & Contract

## Thesis

After eleven stages of knowledge-graph traversal, jury voting, hypothesis debate, and NLI grounding, the investigation result is a dense dict of verified artifacts — evidence chains, timeline events, graph chains, ruled-out hypotheses, measured event counts. The R12 Report Composer (`brain/read/report/`) is the subsystem that turns that artifact into a structured, deterministic, fully-renderable `ReportSpec` without making a single additional LLM call. It does this by treating report assembly as a pure code transformation: six modules — a top-level composer, a shared helper contract, a coverage strip builder, a section gating orchestrator, a chart-type picker, and an actions builder — form a strict pipeline where every section can only exist if grounded data was found for it, every confidence badge traces to the DeBERTa NLI pass-rate rather than an LLM label, every chart type is chosen by a deterministic four-level decision hierarchy, and every action chip targets a real timeline event or graph node. The result is a `{archetype, coverage, sections}` payload that the Next.js `CaseReport.js` component can render with zero further inference, giving PMs a progressive-disclosure case file — verdict, KPIs, timeline, causal chain, five territory panels, ruled-out hypotheses, 18-tool coverage strip, action chips — whose every visible element is a proof that grounded evidence exists, not a template filled with placeholders. This zero-LLM rendering pipeline is the moat: competitors building report generation with language models face hallucination risk, latency cost, and run-to-run variance at every render; this approach has none of those failure modes.

---

## Architecture & data flow

The subsystem is invoked as the very last step of `brain/read/investigate_all.py`, after the R11 NLI gate and visualization build, guarded by the `READ_SHIP_REPORT` env flag. A single `try/except` wrapper isolates the entire composer from the investigation delivery — a crash here is non-fatal.

```
investigate_all.py  →  compose(result)                      [composer.py]
                           │
                           ├── build_coverage(result)       [coverage.py]
                           │       ├── _plan_index          (integration_plan.integrations)
                           │       ├── _subgraph_index      (subgraph.nodes)
                           │       └── _events_source_index (events.by_source)
                           │
                           ├── build_actions(result)        [actions.py]
                           │       └── C.action()           [contract.py]
                           │
                           ├── ctx = {coverage, scoped_tools, deploy_markers, conf, primary, actions}
                           │
                           └── build_sections(result, ctx)  [sections.py]
                                   │
                                   ├── verdict_build        [blocks/verdict.py]
                                   ├── kpis_build           [blocks/kpis.py]
                                   ├── timeline_build       [blocks/timeline.py]
                                   ├── causal_build         [blocks/causal.py]
                                   ├── evidence_build       [blocks/evidence.py]
                                   ├── impact_build         [blocks/impact.py]
                                   │       └── pick_viz()   [viz_select.py]
                                   ├── ruled_out_build      [blocks/ruled_out.py]
                                   ├── eng_build            [territories/eng.py]
                                   ├── observability_build  [territories/observability.py]
                                   │       └── pick_viz()   [viz_select.py]
                                   ├── analytics_build      [territories/analytics.py]
                                   │       └── pick_viz()   [viz_select.py]
                                   ├── finance_build        [territories/finance.py]
                                   │       └── pick_viz()   [viz_select.py]
                                   └── voice_build          [territories/voice.py]
                                           └── pick_viz()   [viz_select.py]

                    Every builder calls contract.py helpers (block/section/kpi/chart_block/safe/fmt_dt/_clean)

result["report"] = {archetype, coverage, sections}
        │
        ▼
SSE final event  →  frontend CaseReport.js / ReportView.js
```

**Shared contracts:** all builders import `contract.py` as `C`. The `ctx` dict assembled in `composer.py` (shape declared in the module docstring) is the only way coverage, scoped_tools, deploy_markers, confidence, and actions reach section builders — no builder reaches back into `result` for those fields directly. `FIXED_INTEGRATIONS` in `coverage.py` and `TOOL_ORDER` in the frontend `CoverageStrip.js` are the backend/frontend halves of the same 18-tool strip contract. `RENDERABLE_CHARTS` in `viz_select.py` and `RENDERERS` in `ChartBlock.js` are the backend/frontend halves of the chart-type safety contract.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`composer.py`](files/read_report_core/composer.md) | Single public entry point — classifies archetype, assembles `ctx`, delegates to coverage/actions/sections, returns `ReportSpec` | Zero-LLM rendering pipeline; failure-isolated; scope-gated territory sections from grounded `integration_plan`, not keyword matching |
| [`contract.py`](files/read_report_core/contract.md) | Foundational helper library — `safe`, `_clean`, `fmt_dt`, `confidence`, `block`, `chart_block`, `kpi`, `action`, `section` factories | One contract, zero shape drift; `section() → None` gate is the structural anti-hallucination rule; confidence wired to NLI pass-rate not LLM self-label |
| [`coverage.py`](files/read_report_core/coverage.md) | Builds the 18-tool lit/dimmed chip strip and trust line from three grounded sources | `scope_signals > 0` gate prevents all-18-lit false confidence; `FIXED_INTEGRATIONS` order makes strip deterministic; O(18) cost at any corpus scale |
| [`sections.py`](files/read_report_core/sections.md) | Master orchestrator — `SECTION_LAYERS` progressive-disclosure contract, per-section data gates, territory scope intersection, ordered `[Section]` assembly | 14 sections, each with an explicit code gate and a `reason` audit string; territory sections require tool-scope AND grounded builder output (double gate) |
| [`viz_select.py`](files/read_report_core/viz_select.md) | Deterministic chart-type picker — `TERRITORY_OVERRIDES` → `DECISION_MATRIX` → shape default → cardinality guards | Pure function over compile-time tables; `RENDERABLE_CHARTS` frozenset prevents frontend rendering crashes; zero LLM cost per chart |
| [`actions.py`](files/read_report_core/actions.md) | Tool-aware action chips — "Create incident ticket", "Roll back deploy", "Open record", "Filter by {primary}" | Every chip is evidence-backed (rollback requires a real timeline event id); `_CHANGE_PREFERENCE` ordering encodes PM-workflow priority deterministically |

---

## Deep dive

### composer.py

`composer.py` is the single public entry point of R12. Its `compose(result)` function is called once, in `investigate_all.py` line 950–957, after all reasoning stages complete. It performs four deterministic steps: classify the archetype (`"investigation"` route → `"incident"`, `"lookup"` route → `"lookup"`), build coverage (called exactly once, placed in both `ctx` and the top-level `ReportSpec` to avoid double computation), assemble the `ctx` shared-context object, and call `build_sections`. The `ctx` dict — `{coverage, scoped_tools, deploy_markers, conf, primary, named_integration, actions}` — is the binding contract: every downstream builder receives exactly this shape, documented in the module docstring.

The cleverest detail is `_scoped_tools`: it builds the active integration set from four independent grounded sources (`integration_plan.integrations`, the four lane-tool lists, `subgraph.nodes[].integration`, and `timeline[].source` split on `/`). The `"(" not in head` guard on timeline sources filters out synthetic agent-generated labels so only real integration names gate territory sections. A corollary: `_deploy_markers` cross-references this same source parse against `integration_plan.change_tools` to extract `{at, label}` pairs for chart overlay annotations, passing them into `ctx["deploy_markers"]` so territory builders can embed deploy-marker vertical lines in time-series charts from grounded evidence — no separate model call.

The `try/except` in `investigate_all.py` is a deliberate failure-isolation boundary: a runtime error in any block builder, territory builder, or the composer itself cannot corrupt the investigation delivery. `result` is still emitted via `em.final(result)` even if `result["report"]` is absent. This keeps the report pipeline from becoming a production incident.

---

### contract.py

`contract.py` is the bottom of the R12 dependency graph: it imports nothing from the rest of the report package (only a lazy import of `casefile.strip_md`), and everything imports it. Its eight pure functions are the only path to creating any Block, Section, KPI, Action, or confidence dict that the frontend renders. The "LEAD owns it, nobody edits it" rule ensures the frontend always sees the same dict structure regardless of which builder produced a section.

The most defensible piece is the `section()` factory's nil-gate:

```python
real_blocks = [b for b in safe(blocks) if b is not None]
if not real_blocks:
    return None
```

Any builder that finds no data returns `None` for its block. `section()` filters them out; if nothing survives, the entire section returns `None`. This is the "O1: no block without data → no section" rule enforced in a single location. There is no way for a section to appear on screen unless a builder found real grounded data to put in it.

`conf_from_result` is the second critical function: it wires the confidence badge to `result["grounding"]["pass_rate"]` (the DeBERTa NLI gate measurement) and builds a human-readable `why` string: `"7 of 9 claims entailed by a cited source; root cause not directly entailed"`. The LLM's own `"high"` confidence label cannot produce a high-confidence badge if the NLI gate measured weak entailment — the badge reflects the measured grounding, not the model's self-assessment.

---

### coverage.py

`coverage.py` answers "which of the 18 connected tools actually contributed to this investigation?" for every result. It produces the `coverage` dict: `{total_tools: 18, contributed: [...], empty: [...], trust_line: "Based on data from N of 18 connected sources."}`. Three independent indexes are built from the result — `_plan_index` (reads `integration_plan.integrations[].scope_signals`), `_subgraph_index` (counts nodes per integration from the PCST-bounded subgraph), `_events_source_index` (sums `events.by_source` counts, splitting `"integration/stream"` on the first `/` to preserve slashes in stream names). The contributor set is the union of all three, with the critical gate: a plan entry only contributes when `scope_signals > 0`.

The `scope_signals > 0` gate is the module's key insight. The R3.2 investigation scores all 18 tools for every query — without this gate, every investigation would show all 18 chips lit, producing permanently misleading coverage displays. A tool is only lit when its records actually entered the investigation's scope. For each contributor, a three-tier priority cascade (plan `scope_signals` → subgraph node count → events count; same cascade for `streams` and `reasons`) ensures the richest, most semantically meaningful representation always wins while no tool goes dark from a single path miss. Output order is pinned to the `FIXED_INTEGRATIONS` tuple for a deterministic strip on every re-render. Cost is O(18) regardless of corpus size.

---

### sections.py

`sections.py` is the master orchestrator. Its single public function `build_sections(result, ctx)` defines, gates, and assembles all 14 section slots in a fixed order: `verdict-sticky → tldr → kpis → timeline → causal → evidence → territories(eng/observability/analytics/finance/voice) → impact → ruled_out → caveats → actions → coverage → appendix`. The `SECTION_LAYERS` dict is the single source of truth for progressive-disclosure levels: L1 (verdict, KPIs, causal, actions) renders immediately visible; L2 (timeline, evidence, territories, impact, caveats, coverage) collapses to accordions; L3 (appendix) sits behind a quiet toggle. Changing a section's prominence is a one-line edit here, no frontend change needed.

Each section has an explicit code gate. The causal section requires `graph_chains` with `>= 2` hops (or `>= 3` connected subgraph nodes as fallback) — not merely a hypothesis about causation. The timeline requires `>= 2` timed events. The five territory sections use `_scoped(tools)` — a set-intersection check between `integration_plan.{change,error,telemetry,voice}_tools` and the computed `scoped` set — so the engineering territory only opens when a change tool actually contributed, not just because GitHub is connected. Then a second gate: `if not t_blocks: continue` drops the section even when the tool scope is open if the builder found no grounded evidence. Every section carries a human-readable `reason` string (e.g., `"The evidence graph links the change to the failures."`) baked into the Section dict for frontend display and debugging. The `ruled_out_build` call is made twice (once to extract `ruled_out`-kind blocks, once for `caveats`-kind blocks) — deliberate, since the builder is pure and the alternative would require additional state threading.

---

### viz_select.py

`viz_select.py` provides `pick_viz(data_shape, intent, territory, n_series, cardinality) -> (primary, [alternatives])`, a pure function over three compile-time tables. The decision hierarchy has four levels applied in order: `TERRITORY_OVERRIDES` (highest; three `(territory,intent)` pairs that force signature charts — finance+composition → waterfall, analytics+flow → funnel, observability+trend → annotated_line), `DECISION_MATRIX` (~30 `(intent,data_shape)` pairs that choose the semantically best chart when the shape default is insufficient), shape default (first entry in the 8-shape `SHAPE_CHARTS` table), and cardinality guards (bar-like with `> 20` categories → treemap; multi-line with `> 7` series → small multiples).

The `RENDERABLE_CHARTS` frozenset of 12 chart type strings is the frontend-safety contract. After all four levels resolve a primary type, `_renderable_fallback` checks it against this frozenset; if it is not renderable (e.g., `waterfall` legitimately chosen by the finance override), the function cascades through the shape menu until a renderable type is found, with `"table"` as the ultimate fallback. The alternatives list (`block.chart.alternatives`) is the same shape menu filtered to renderable types excluding the primary — pre-computed at report build time so `ChartSwitcher` can offer instant user-swaps without any server round-trip. Same arguments always produce the same `(primary, alts)` tuple; zero LLM cost per chart.

---

### actions.py

`actions.py` builds interactive action chips grounded in the investigation's actual evidence. Its `build_actions(result)` returns `{primary: [Action], section_actions: {section_id: [Action]}}`. The primary bar always carries export and share chips; a "Create incident ticket" chip is added when `_first_change_tool` finds a change tool in scope (priority order: jira → linear → github → gitlab); a "Re-run investigation" chip appears only when `result["route"] == "investigation"` (suppressed on lookup and chat routes).

Section-level chips are each independently gated on real evidence. The "Roll back deploy" danger chip requires both an in-scope change tool AND at least one deploy-event in `result["timeline"]` with a real timestamp and id — the chip targets that event's id (`deploy_nodes[0]`), not a prose mention of a deploy. The "Open record" tertiary chip on the evidence section targets a real `node_id` from `result["evidence_chain"]`, with a scope guard that suppresses it if the node's integration is known and out of scope. The `_CHANGE_PREFERENCE` ordering is a deliberate product policy: when both jira and github are in scope, the incident-ticket chip always targets jira — the tool PMs actually use for incident management. All labels pass through `C._clean()` (markdown-stripping), and section IDs are hard-coupled to `sections.py`'s constants, documented explicitly in the source.

---

## Moats in this subsystem

- **Zero-LLM rendering pipeline.** The entire R12 stage — all six modules, all 12 block builders and territory builders they call — contains no model calls, no network I/O, and no randomness. Same investigation result always produces byte-identical `ReportSpec`. Competitors generating reports with LLMs face hallucination risk and latency on every render; this approach has neither. Proof: `investigate_all.py`'s `compose(result)` call has no `await`, no `llm.complete`, no HTTP request.

- **Structural anti-hallucination via `section() → None`.** A section can only appear on screen if `contract.section()` receives at least one non-`None` block. Builders return `None` when they find no grounded data. No section is ever fabricated from thin air. Proof: every visible section in the report corresponds to a gate function in `sections.py` that checked real data fields.

- **Confidence wired to NLI pass-rate, not LLM self-report.** `contract.conf_from_result` builds the confidence badge from `result["grounding"]["pass_rate"]` — the DeBERTa NLI measurement. The `why` field renders as `"7 of 9 claims entailed by a cited source"`, a verifiable audit trail. Proof: `conf_from_result` reads `grounding.checked` / `grounding.entailed`; it never reads `result["answer"]`.

- **Grounded-only coverage chips.** A chip is lit only when `scope_signals > 0` (plan path), or subgraph nodes were retrieved from that tool, or event counts exist for it. The investigation scores all 18 tools for every query — without the `scope_signals > 0` gate, all 18 would always light up. Proof: `coverage.py`'s contributor-set assembly explicitly excludes zero-signal plan entries.

- **Three-source coverage triangulation.** The same tool leaves traces in three places (plan, subgraph, events) representing different investigation pipeline stages. The explicit priority cascade (plan > subgraph > events) for count and streams means the richest representation always wins while no tool goes dark from a single path miss.

- **Double gate on territory sections.** A territory section requires (1) the corresponding tool category to intersect the computed `scoped_tools` set, AND (2) the builder to return at least one grounded block. Two orthogonal failures must both succeed to produce output. Proof: `sections.py` lines 292–297, `if not t_blocks: continue`.

- **Deterministic chart selection from compile-time tables.** `viz_select.pick_viz` is a pure function over `TERRITORY_OVERRIDES`, `DECISION_MATRIX`, `SHAPE_CHARTS`, and two cardinality guards. Zero variance run-to-run; zero LLM cost per chart. Proof: function has no `import random`, no `llm`, no network call.

- **Frontend-safety contract for chart types.** `RENDERABLE_CHARTS` (frozenset, 12 types) is kept in explicit sync with `ChartBlock.js`'s `RENDERERS` map. `_renderable_fallback` guarantees the frontend never receives a chart type it cannot draw. Proof: `"waterfall"` is in `SHAPE_CHARTS` but not in `RENDERABLE_CHARTS`; a finance waterfall primary falls through to a renderable type automatically.

- **Evidence-backed action chips.** Every chip targets a real artifact: rollback targets `deploy_nodes[0]["id"]` (a real timeline event id), open-record targets a real `node_id` from `evidence_chain`, filter targets the verified `integration_plan.primary`. No chip is emitted unless its grounding condition is met. Proof: `actions.py`'s `_deploy_markers` requires `timeline[].time` to be non-null before adding a deploy to the rollback target pool.

- **Single markdown sanitizer.** All user-visible strings across all six modules pass through `contract._clean` → `casefile.strip_md`. LLM-generated topic names and labels that arrive as `**Checkout Failures**` are stripped to `Checkout Failures` at the contract boundary. No individual builder applies its own stripping.

- **Scale invariance.** Coverage, section gating, chart selection, and action derivation are all O(fixed constants) over already-aggregated counts in the `result` dict. They never re-query the 917k-row signal corpus or traverse the KG at report-build time.

---

## For the website

- **"Reports built entirely from grounded evidence — no section appears without real data to back it."** Every section in an Atmos investigation report exists because a structural code gate checked for real evidence: a causal chain section requires a 2-hop KG evidence path; a timeline requires 2 timestamped events; a revenue section requires Stripe data in scope. The product never renders a template with placeholders or invented events. Proof point: a checkout investigation with no GitHub signals produces no "What changed" section — silence, not an empty box.

- **"18 sources, one structured answer — with a source-by-source trust breakdown."** Every investigation surfaces a live 18-tool coverage strip. Hover any lit chip to see the exact streams queried and why that tool ranked. The "Based on data from N of 18 connected sources" trust line is computed from verifiable evidence at the end of every investigation run — not a static claim about connected integrations.

- **"Confidence you can audit, not just a label."** The confidence badge on every report section traces to the fraction of claims the NLI gate actually verified against cited sources. `"7 of 9 claims entailed by a cited source; root cause not directly entailed"` is the exact human-readable string rendered in the report. A competitor shipping a "confidence: high" badge from an LLM's self-assessment cannot make this claim.

- **"Deploy markers meet error spikes — automatically."** When a GitHub deploy appears in the evidence timeline and Datadog shows an error spike, the observability territory chart renders an annotated vertical line at the exact deploy timestamp — with no manual configuration. The correlation is drawn from the KG's grounded timeline, not inferred by a model.

- **"Every action is evidence-backed."** The "Roll back deploy" button appears only when a real deploy event exists in the investigation timeline, and it targets that exact event's id. The "Create incident ticket" chip routes to the highest-priority tool your team actually uses (jira → linear → github). Zero invented CTAs.

- **"Same investigation, same report, every time."** The entire R12 report stage is pure Python over already-verified artifacts — no LLM call, no randomness, no network. Re-running the same investigation always produces the same sections, the same charts, the same action chips. The report is reproducible and auditable, not a stochastic UX.

- **"Every insight has a gate, not a template."** Unlike fixed report formats that render empty sections when data is missing, Atmos uses per-section data gates: `>= 2` graph hops for causality, `>= 2` timestamped events for a timeline, Stripe in scope for revenue impact. Absence is silence, not empty boxes. The proof point: absence of a "Causal chain" section is itself informative — it means no multi-hop evidence path was found, not that the feature is missing.
