# R12 Report Composer — Backend Build Brief (the shared contract)

You are building ONE module of the **R12 Report Composer**: a NEW, deterministic, code-only
read-path stage that turns the existing investigation `result` into a structured **ReportSpec**.
This brief is the contract every agent builds against — obey it exactly so the modules integrate.

## Hard rules (non-negotiable)
- **Grounded only (O1).** Every block is built from REAL fields of the `result` object. **No block
  without data** → return `None` and the composer skips it. NEVER invent a number, a series, an
  axis label, a citation, or an edge. If a field is missing/empty, the block does not render.
- **Deterministic, NO LLM (O8/P3).** Pure Python over the already-verified artifacts. Same input →
  identical ReportSpec shape. No network calls, no model calls, no randomness, no `Date.now()`.
- **Do NOT change the core investigation logic.** You only ADD files under `brain/read/report/`.
  The only edit to an existing file is a tiny additive hook in `investigate_all.py` (the LEAD does
  that, not the builders).
- **Edit ONLY your assigned file(s).** Never edit another agent's file or `contract.py` (the LEAD
  owns it). Import helpers from `contract.py`; don't redefine shapes.
- **Test against the real fixture:** `/tmp/atmos_report_fixture.json` — a complete real result for
  "why are checkouts dropping?". Load it, run your builder, assert it returns valid blocks/None.

## The INPUT — the real `result` object (verified shapes, from the fixture)
Top-level keys (all present on an investigation result):
`route, query, sub_questions[str], topics[{id,label,cosine,node_type}], answer(str, the narrative),
root_cause(str|None), confidence("high"|"medium"|"low"|"none"), evidence_chain[], ruled_out[],
missing_data(str), counter_evidence[str], caveat(str|None), hypotheses[], timeline[], graph_chains[],
subgraph{nodes[],edges[]}, grounding{}, events{}, integration_plan{}, visualizations[], agent{},
stage_digests[], stats{}`

Nested shapes (REAL — build to these exactly):
- `events{}` = `total_events:int, distinct_actors:int, failure_events:int, success_events:int,
  neutral_events:int, failure_actor_count:int, relevance_floor:float,
  by_event_name:[{key,count,pct}], by_source:[{key,count,pct}], by_outcome:[{key,count,pct}],
  version_breakdown:[{version,total,classified_total,failure,success,neutral,failure_pct,failure_pct_classified}],
  top_errors:[{message,count}], top_affected_actors:[{actor,failures}],
  sample_failures:[{id,integration,stream,name,actor,version,error,time}],
  scope:{candidates_scored,rejected_off_story,survivor_count,focus_terms[],priority_integrations[]}}`
- `integration_plan{}` = `primary:str, named_integration:str|None,
  telemetry_tools:[str], error_tools:[str], change_tools:[str], voice_tools:[str],
  integrations:[{integration,score,reasons[str],scope_signals:int,streams[str]}]`
- `timeline[]` = `{ref:str|None, time:ISO8601, source:"integration/stream", label, id}`
- `graph_chains[]` = `{from_ref,to_ref,from_time,to_time,text, hops:[{from,from_label,edge,evidence_span,to,to_label}]}`
  (edge values: `REFERENCES, SHARED_ENTITY, SIMILAR_TO, TEMPORAL_NEAR, REL_<predicate>`)
- `subgraph` = `{nodes:[{id,type:"signal"|"entity",label,integration,stream}], edges:[{from,to,type,predicate,evidence_span,confidence}]}`
- `evidence_chain[]` = `{claim,cite:"F#"|"E#",node_id,entailed:bool,nli_score:float,timestamp:ISO}`
- `grounding{}` = `{checked,entailed,pass_rate,root_cause_entailed:bool,root_cause_score:float}`
- `hypotheses[]` = `{id,statement,evidence_for[ref],evidence_against[ref],assessment:"likely"|"possible"|"ruled_out",rationale}`
- `ruled_out[]` = `{hypothesis,why}`
- `visualizations[]` = `[{id,type:"timeline"|"flow"|"impact"|"graph"|"hypotheses",title,reason,data}]`
- `agent{}` = `{summary,findings[],steps:[{tool,input,thought}]}`
- `stage_digests[]` = `{stage,summary}` ; `stats{}` = `{candidates,survivors,judged,scorer}`

The 18 integrations (fixed order for the coverage strip):
`jira, linear, github, gitlab, zendesk, intercom, slack, teams, notion, confluence, figma, gdrive,
stripe, amplitude, mixpanel, posthog, datadog, sentry`.

## The OUTPUT — `ReportSpec` (what the composer returns; built via `contract.py` helpers)
```python
report = {
  "archetype": "incident",            # incident|lookup|trend|comparison|entity_profile|proactive
  "coverage": {                       # built by coverage.py
    "total_tools": 18,
    "contributed": [{"integration","count","streams":[str],"reasons":[str]}],   # lit chips
    "empty": [str],                                                              # dimmed chips
    "trust_line": "Based on data from 11 of 18 connected sources."
  },
  "sections": [ Section, ... ]        # ordered; built by sections.py from the block builders
}
Section = {
  "id": str, "kind": str,             # see section kinds below
  "title": str, "when": str|None,     # date-first label where relevant ("May 22, 2026")
  "layer": 1|2|3,                     # progressive disclosure
  "reason": str,                      # WHY this section exists for THIS query (auditability)
  "territory": str|None,              # observability|analytics|finance|voice|eng|context|None
  "provenance": [str],                # integration names contributing
  "confidence": {"level","score","why"} | None,
  "actions": [Action],
  "blocks": [Block, ...]              # ≥1 block, else the section is dropped
}
Block = {
  "id": str, "kind": str,             # prose|kpi_row|chart|graph|timeline|causal_chain|
                                      #   evidence_table|coverage_strip|ruled_out|caveats|actions
  "title": str|None, "reason": str|None,
  "citations": [str],                 # ["F3","E1"] refs into the registry
  "confidence": {"level","score"}|None,
  "layer": 1|2|3,
  ...kind-specific payload...         # e.g. chart: {chart:{...}}, kpi_row:{kpis:[...]}, etc.
}
# kind=="chart" payload:
"chart": {
  "type": "funnel",                                  # pick_viz primary
  "alternatives": ["bar","sankey","waterfall"],      # the interchangeable menu
  "data_shape": "[stage,count]",
  "data": { ...grounded series... },
  "encoding": {"x","y","color","annotations":[{"at":ISO,"label"}]},  # deploy markers
  "territory": str|None
}
Action = {"id","label","kind":"primary"|"secondary"|"tertiary"|"danger","target":str|None,"icon":str|None}
```

## `contract.py` HELPER API (the LEAD writes this first; everyone imports it)
```python
def section(id, kind, title, blocks, *, reason="", when=None, layer=1, territory=None,
            provenance=None, confidence=None, actions=None) -> dict|None   # None if no blocks
def block(id, kind, *, title=None, reason=None, citations=None, confidence=None, layer=2, **payload) -> dict
def chart_block(id, *, type, data, data_shape, title=None, reason=None, alternatives=None,
                encoding=None, territory=None, citations=None, confidence=None, layer=2) -> dict
def kpi(label, value, *, delta=None, unit=None, intent="neutral", spark=None) -> dict
def confidence(level, score=None, why=None) -> dict      # level: high|medium|low|unverifiable
def action(id, label, kind, *, target=None, icon=None) -> dict
def conf_from_result(result) -> dict   # maps result.confidence + grounding → confidence dict
def fmt_dt(iso) -> str                  # "May 22, 2026 · 14:32" (date first, per D2). Never raises.
def safe(seq) -> list                   # [] if None
```
Builders call these so all shapes are consistent and JSON-serializable.

## FILE PLAN (one owner per file — edit only yours)
| File | Owner builds | Returns |
|---|---|---|
| `contract.py` | **LEAD** — the helper API above + the dataclass-free dict builders | helpers |
| `composer.py` | **LEAD** — `compose(result) -> report dict`: archetype → coverage → ordered sections (calls every builder, drops None) | report |
| `sections.py` | **LEAD** — section gating + order (calls block builders, wraps in `section()`) | [Section] |
| `coverage.py` | coverage agent | the `coverage` dict (lit/dimmed/trust_line) |
| `viz_select.py` | viz agent | `pick_viz(data_shape,intent,territory,n_series=1,cardinality=0) -> (primary,[alts])` + the decision matrix + the data_shape→[charts] interchangeability map |
| `actions.py` | actions agent | `build_actions(result) -> {primary:[],section_actions:{section_id:[...]}}` tool-aware from integration_plan |
| `blocks/verdict.py` | verdict agent | verdict + tldr blocks (root_cause, narrative lead, confidence) |
| `blocks/kpis.py` | kpis agent | kpi_row block from `events` (+ failed-$ if stripe) |
| `blocks/timeline.py` | timeline agent | timeline block (date-first, pivots FIRST SIGNAL/CHANGE/IMPACT) from `timeline[]` |
| `blocks/causal.py` | causal agent | causal_chain block (swimlane lanes + DAG nodes/edges) from `graph_chains` + `subgraph` |
| `blocks/evidence.py` | evidence agent | evidence_table block from `evidence_chain` (+ entailment icon) |
| `blocks/impact.py` | impact agent | impact charts (version_breakdown bars, by_event_name, outcome donut, top_errors) from `events` |
| `blocks/ruled_out.py` | ruled_out agent | ruled_out + caveats blocks (`ruled_out`,`hypotheses`,`missing_data`,`caveat`,`grounding`,`counter_evidence`) |
| `territories/observability.py` | obs agent | territory panel: error/event time-series + top_errors + version cohort + DEPLOY MARKER, gated on error_tools∩scope |
| `territories/analytics.py` | analytics agent | territory panel: funnel (ordered by_event_name) + version cohort, gated on telemetry_tools∩scope |
| `territories/finance.py` | finance agent | territory panel: failed-charge $ bars / decline breakdown, gated on 'stripe' scoped |
| `territories/voice.py` | voice agent | territory panel: ticket/message volume + by_source breakdown, gated on voice_tools∩scope |

Every block/territory builder signature: `build(result, ctx) -> Block | [Block] | None` where
`ctx` carries `{coverage, scoped_tools, deploy_markers:[{at,label}]}` (the LEAD builds `ctx` and
passes it). `deploy_markers` = change-tool timeline events (for annotation overlays) — derive from
`timeline[]`/`graph_chains` where source ∈ change_tools; `[]` if none (then no annotation).

## Section order + gating (sections.py — D2 detective order)
```
0 verdict(sticky)   always         5 causal        graph_chains w/ ≥2 hops OR subgraph ≥3 connected
1 verdict(headline) always         6 evidence      len(evidence_chain) ≥ 1
2 tldr              always         7 territories   one per territory w/ scoped data (obs/analytics/finance/voice)
3 kpis              events.total_events>0 OR $    8 impact     events has version_breakdown|by_event_name|top_errors
4 timeline          ≥2 timed events  9 ruled_out   len(ruled_out)≥1 OR ≥2 hypotheses
                                   10 caveats       always (honest)
                                   11 actions       always
                                   12 coverage      always
                                   13 appendix      always (collapsed, layer 3)
```
Order is fixed (verdict → tldr → kpis → timeline → causal → evidence → territories → impact →
ruled_out → caveats → actions → coverage → appendix). Each Section carries a `reason` string.

## pick_viz (viz_select.py) — deterministic
Territory override first (finance composition→waterfall; analytics flow→funnel; observability
trend→annotated line+deploy marker), else decision matrix by (intent,data_shape), else cardinality
guards (bar→treemap if >20; multi-line→small-multiples if n>7). ALWAYS return `(primary,[alts])`.
data_shapes: `[time,value]`,`[time,value,category]`,`[category,value]`,`[stage,count]`,
`[source,target,value]`,`[parent,child,value]`,`[version,outcome,count]`,`[entity,value]`.
The interchangeability map (`SHAPE_CHARTS`): e.g. `[stage,count]→["funnel","bar","sankey","waterfall"]`,
`[category,value]→["bar","column","lollipop","donut","treemap","table"]`,
`[time,value]→["line","area","step","column","annotated_line"]`. The block stores both primary+alts.

## How to test your builder (every agent does this)
```python
import json; r=json.load(open('/tmp/atmos_report_fixture.json'))
out = build(r, ctx_stub)          # ctx_stub = {"coverage":{}, "scoped_tools":set(...), "deploy_markers":[]}
assert out is None or isinstance(out, (dict,list))   # valid Block/Blocks/None
# print json.dumps(out) to confirm it's serializable + grounded (every number traces to r)
```
The fixture's real values you can rely on: root_cause about "v2.2.1v promo-code validation",
confidence="medium", events.total_events=405/failure_events=193, version_breakdown has v2.2.0 (0%
fail) vs v2.2.1V (high fail) — the cohort split; top_errors=[{"PromoValidationError",62}];
integration_plan.primary="amplitude", change_tools=["github"], error_tools=["datadog","sentry"].

## The composer streams nothing new
The LEAD adds `result["report"] = compose(result)` right before `em.final(result)` in
`investigate_all.py` (after `build_all_visualizations`). No new SSE events — the frontend renders
`result.report` from the final result and animates the detective reveal client-side. Keep the
composer fast (pure code) so it adds negligible latency.
