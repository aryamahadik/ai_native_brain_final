# composer.py — R12 Report Composer: single entry point that turns an investigation result into a structured ReportSpec

**Location:** `brain/read/report/composer.py` · **Subsystem:** Read Path — Dynamic Report (R12) · **~127 lines** · **Process:** system python3, spawned by `/api/investigate` SSE endpoint via `brain.read.investigate_all`

---

## What it is

`composer.py` is the single public entry point of the R12 Report Composer — the deterministic, code-only final stage that converts a completed investigation `result` dict (the product of all R0–R11 reasoning stages) into a structured `ReportSpec` dict. It classifies the report archetype (incident vs. lookup), assembles a shared context object (`ctx`) that every downstream block and territory builder uses, and delegates section construction to `sections.py`. The output is a fully serializable `{archetype, coverage, sections}` dict that the frontend `ReportView.js` component renders without any further LLM calls. This stage contains no model invocations, no network I/O, and no randomness — it is a pure transformation of already-verified investigation artifacts.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py`, line 954, guarded by `config.SHIP_REPORT`. Invoked as the very last step before `em.final(result)` — after the NLI gate (R11), after `build_all_visualizations`, after the `[[CHART:]]` stripping pass. The call is wrapped in a `try/except` so a composer failure is non-fatal and never breaks the investigation delivery.

```python
# investigate_all.py (line 950–957)
try:
    if config.SHIP_REPORT:
        from .report.composer import compose as _compose_report
        result["report"] = _compose_report(result)
except Exception as _e:
    print("R12 report composer failed (non-fatal):", _e)
em.final(result)
```

**Calls into (immediate imports):**
- `brain/read/report/contract.py` — the shared helper API (`safe`, `_clean`, `conf_from_result`, `fmt_dt`, `block`, `section`, etc.)
- `brain/read/report/coverage.py` — `build_coverage(result)` → the 18-tool coverage strip
- `brain/read/report/sections.py` — `build_sections(result, ctx)` → the ordered, gated section list
- `brain/read/report/actions.py` — `build_actions(result)` → tool-aware action chips

**Downstream chain from sections.py:**
- Block builders: `blocks/verdict.py`, `blocks/kpis.py`, `blocks/timeline.py`, `blocks/causal.py`, `blocks/evidence.py`, `blocks/impact.py`, `blocks/ruled_out.py`
- Territory builders: `territories/eng.py`, `territories/observability.py`, `territories/analytics.py`, `territories/finance.py`, `territories/voice.py`
- Chart picker: `viz_select.py` → `pick_viz(data_shape, intent, territory, n_series, cardinality)`

**Consumed by (frontend):**
- `frontend/components/report/ReportView.js` — receives `report` prop, reads `report.sections`, renders each section via `SectionBlock.js` and the chart/block component registry. The `data-archetype` attribute on the root `<div>` is set from `report.archetype`.
- `frontend/app/report-preview/` — standalone preview route for development/testing

**Config gate:** `config.SHIP_REPORT` = `os.environ.get("READ_SHIP_REPORT", "0") not in ("0","false","")`. Default is OFF (the report dict is not wired into the wire format by default); flip to `READ_SHIP_REPORT=1` to include `result.report` in SSE final payloads.

---

## Code walkthrough

### Module docstring (lines 1–22)

The module header doubles as the `ctx` shape specification:

```python
"""
ctx shape (passed to every builder via sections.py):
  {
    "coverage": <coverage dict from coverage.build_coverage>,
    "scoped_tools": set(<integration names that contributed / are in the plan>),
    "deploy_markers": [{"at": ISO, "label": str}, ...],
    "conf": <confidence dict from contract.conf_from_result>,
    "primary": <integration_plan.primary or None>,
    "named_integration": <integration_plan.named_integration or None>,
    "actions": <{primary:[], section_actions:{}} from actions.build_actions>,
  }
"""
```

This is both documentation and the binding contract: every block builder and territory builder receives exactly this `ctx` shape.

---

### `_classify_archetype(result)` — lines 30–40

```python
def _classify_archetype(result):
    route = result.get("route")
    route = route.strip().lower() if isinstance(route, str) else ""
    if route == "lookup":
        return "lookup"
    return "incident"
```

Maps `result["route"]` to one of the AGENT_BRIEF's six archetype strings. The current read path emits `"investigation"` or `"lookup"` from the R0 router; `"investigation"` → `"incident"` (default). The other four archetypes (`trend`, `comparison`, `entity_profile`, `proactive`) are reserved for future routing expansions. The normalization (`strip().lower()`) ensures a stray trailing space or mixed-case string never falls through to the wrong archetype.

---

### `_scoped_tools(result)` — lines 43–75

```python
def _scoped_tools(result):
    plan = result.get("integration_plan") or {}
    tools = set()
    for it in C.safe(plan.get("integrations")):
        if isinstance(it, dict) and it.get("integration"):
            tools.add(it["integration"])
    for key in ("telemetry_tools", "error_tools", "change_tools", "voice_tools"):
        for t in C.safe(plan.get(key)):
            if t:
                tools.add(t)
    if plan.get("primary"):
        tools.add(plan["primary"])
    # Also honor anything that actually showed up in the assembled subgraph / timeline.
    sub = result.get("subgraph") or {}
    for n in C.safe(sub.get("nodes")):
        if isinstance(n, dict) and n.get("integration"):
            tools.add(n["integration"])
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict):
            continue
        src = e.get("source") or ""
        if not isinstance(src, str):
            continue
        head = src.split("/", 1)[0].strip()
        if head and head != "entity (agent-found)" and "(" not in head:
            tools.add(head)
    return tools
```

Builds the set of integration names actually in scope for this investigation from three independent grounded sources:

1. **`integration_plan.integrations[]`** — the R0 router's scored integration list; any entry with a non-null `integration` field is counted.
2. **`integration_plan.{telemetry,error,change,voice}_tools` + `primary`** — the four lane-tool lists plus the investigation's primary integration.
3. **`subgraph.nodes[].integration`** — what the graph retrieval actually found; a node that surfaced here was real, even if the plan didn't score it highly.
4. **`timeline[].source`** — source field is `"integration/stream"`; the function splits on the first `/`, filters out synthetic `"entity (agent-found)"` entries and any source with a `(` in it (which are agent-generated labels, not real integration names).

The `"(" not in head` guard is a cheap heuristic that prevents synthetic agent-added labels from polluting the scope set — a deliberate anti-hallucination measure ensuring only real integration names gate territory sections.

---

### `_deploy_markers(result)` — lines 78–99

```python
def _deploy_markers(result):
    plan = result.get("integration_plan") or {}
    change_tools = set(t for t in C.safe(plan.get("change_tools")) if t)
    if not change_tools:
        return []
    markers = []
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict) or not e.get("time"):
            continue
        src = e.get("source") or ""
        if not isinstance(src, str):
            continue
        head = src.split("/", 1)[0].strip()
        if head in change_tools:
            markers.append({"at": e.get("time"), "label": C._clean(e.get("label"))})
    return markers
```

Extracts deploy-marker annotation data for chart overlays. A timeline event qualifies as a deploy marker when its source integration (first segment of `"integration/stream"`) is in `integration_plan.change_tools`. Labels are passed through `C._clean` (the shared markdown sanitizer from `casefile.strip_md`) before surfacing. Returns `[]` if no change tools are in scope, which signals territory builders to omit the annotation overlay.

The `at` field is the raw ISO8601 timestamp; territory builders (specifically `observability.py`) use `fmt_dt` to format it for display in the encoding's `annotations` field.

---

### `compose(result) -> dict` — lines 102–126

The single public entry point. Pure and deterministic.

```python
def compose(result) -> dict:
    result = result or {}

    archetype = _classify_archetype(result)
    coverage = build_coverage(result)
    plan = result.get("integration_plan") or {}

    ctx = {
        "coverage": coverage,
        "scoped_tools": _scoped_tools(result),
        "deploy_markers": _deploy_markers(result),
        "conf": C.conf_from_result(result),
        "primary": plan.get("primary"),
        "named_integration": plan.get("named_integration"),
        "actions": build_actions(result),
    }

    sections = build_sections(result, ctx)

    return {
        "archetype": archetype,
        "coverage": coverage,
        "sections": sections,
    }
```

**Step-by-step:**

1. **Defensive null guard** — `result = result or {}` prevents AttributeErrors on a None input; the composer always returns a valid dict.
2. **Archetype classification** — delegates to `_classify_archetype`; sets the `data-archetype` attribute the frontend reads for CSS theming.
3. **Coverage computation** — `build_coverage(result)` is called exactly once here. It builds the 18-tool lit/dimmed chip list from three grounded sources (plan `scope_signals`, subgraph nodes, events by_source), in the fixed FIXED_INTEGRATIONS order. The result is placed in `ctx` so territory sections can reference it, and also returned directly in the top-level `ReportSpec`.
4. **`ctx` assembly** — the six fields every downstream builder will receive. `conf_from_result` maps `result.confidence` (high/medium/low/none) and `result.grounding.pass_rate` into a normalized confidence dict. `build_actions` computes tool-aware action chips once here; per-section chips are distributed by `sections.py` from `ctx["actions"]["section_actions"]`.
5. **Section construction** — `build_sections(result, ctx)` is the heavyweight call; it gates, orders, and builds all 14 section slots.
6. **Return** — the `{archetype, coverage, sections}` dict. `coverage` appears at top level (for the frontend's standalone coverage strip) and inside `ctx` (for section-level provenance resolution). No duplication of computation — `build_coverage` is called once.

---

## Data in → Data out

### Inputs

`compose(result)` receives the full investigation result dict, which includes:

| Field | Type | Used by |
|---|---|---|
| `result["route"]` | `"investigation"` or `"lookup"` | `_classify_archetype` |
| `result["integration_plan"]` | dict with `primary`, `named_integration`, `telemetry_tools`, `error_tools`, `change_tools`, `voice_tools`, `integrations[]` | `_scoped_tools`, `_deploy_markers`, `ctx` assembly |
| `result["subgraph"]["nodes"]` | list of `{id, type, label, integration, stream}` | `_scoped_tools` (scope fallback) |
| `result["timeline"]` | list of `{ref, time, source, label, id}` | `_scoped_tools` (scope fallback), `_deploy_markers` |
| `result["confidence"]` | `"high"/"medium"/"low"/"none"` | `conf_from_result` via `ctx["conf"]` |
| `result["grounding"]` | `{checked, entailed, pass_rate, root_cause_entailed, root_cause_score}` | `conf_from_result` via `ctx["conf"]` |
| `result["events"]` | full events dict with `total_events`, `by_source`, `version_breakdown`, etc. | `build_coverage` (events source index), `build_sections` gates |
| `result["evidence_chain"]` | list of `{claim, cite, node_id, entailed, nli_score, timestamp}` | `build_sections` evidence gate |
| `result["graph_chains"]` | list of `{from_ref, to_ref, hops:[...]}` | `build_sections` causal gate |
| `result["ruled_out"]`, `result["hypotheses"]` | lists | `build_sections` ruled-out gate |
| `result["missing_data"]`, `result["sub_questions"]` | strings/lists | `build_sections` appendix |

### Outputs

`compose(result)` returns a `ReportSpec` dict:

```python
{
    "archetype": "incident" | "lookup",
    "coverage": {
        "total_tools": 18,
        "contributed": [{"integration", "count", "streams": [str], "reasons": [str]}],
        "empty": [str],
        "trust_line": "Based on data from N of 18 connected sources."
    },
    "sections": [Section, ...]
}
```

Each `Section` carries:
```python
{
    "id": str,              # e.g. "verdict-sticky", "timeline", "territory-finance"
    "kind": str,            # verdict|prose|kpi_row|chart|causal_chain|evidence_table|...
    "title": str | None,
    "when": str | None,
    "layer": 1 | 2 | 3,    # progressive disclosure: visible / collapsed / toggle
    "reason": str,          # WHY this section exists for THIS query (auditability)
    "territory": str | None,
    "provenance": [str],    # integration names that fed it
    "confidence": {"level","score","why"} | None,
    "actions": [Action],
    "blocks": [Block, ...]
}
```

The result is written to `result["report"]` in `investigate_all.py` and emitted in the SSE final payload when `READ_SHIP_REPORT=1`.

---

## The moat

**Zero-LLM rendering pipeline.** The entire R12 composer, all 14 section slots, all block builders, and all territory builders are pure Python — no model calls, no network I/O, no randomness. The same investigation `result` produces a byte-identical `ReportSpec` every time. This is not a simplification but a deliberate design: the LLM reasoning has already happened in R0–R11, and the report is a structured, auditable projection of those verified artifacts. Competitors building report generation with LLMs face hallucination risk and latency cost on every report render; this approach has neither.

**Grounding firewall (O1 enforced structurally).** The AGENT_BRIEF's "no block without data → return None and the composer skips it" rule is enforced at two levels: `contract.section()` drops any section whose block list is entirely `None`, and `sections.py`'s territory loop has an explicit `if not t_blocks: continue` guard after calling each territory builder. A section can only exist if its builder found real data in `result` to populate it. No section is fabricated from thin air.

**Scope-gated territory sections.** The five territory sections (eng, observability, analytics, finance, voice) only render when the corresponding tool category is both in `integration_plan` AND appears in the computed `scoped_tools` set. A GitHub commit section never appears in an answer about a pure Mixpanel funnel issue. This cross-integration awareness is derived deterministically from the read path's own `integration_plan` (which is itself produced by the R0 router from the KG structure), not from keyword matching or LLM decisions.

**Deploy-marker annotations propagated structurally.** `_deploy_markers` extracts change-tool timeline events and passes them into `ctx["deploy_markers"]` as `{at, label}` pairs. Territory builders (observability, eng) embed these as chart `encoding.annotations` — so a time-series chart of error rates automatically shows a vertical marker at the exact moment the GitHub deploy happened. The correlation is drawn from grounded evidence (the timeline), not inferred by a model.

**Progressive disclosure contract enforced in one place.** `sections.py`'s `SECTION_LAYERS` map is the single source of truth for every section's default visibility. L1 (verdict/kpis/causal/actions) is what the analyst reads first; L2 (timeline/evidence/territories/impact/caveats/coverage) is one click away; L3 (appendix) is behind a quiet toggle. This contract is applied once in `layer_for(section_id)` and referenced by every `C.section()` call — no individual builder hardcodes a layer, so changes to the disclosure model require a one-line edit.

**Failure isolation.** The `try/except` wrapper in `investigate_all.py` means a runtime error in any block builder, territory builder, or the composer itself cannot corrupt or abort the investigation delivery. The `result` is still emitted with `em.final(result)` even if `result["report"]` is absent. This keeps a nascent render pipeline from becoming a production incident.

**Markdown sanitization at every boundary.** Every string that enters a section title, block title, reason, label, or KPI label passes through `C._clean`, which calls `casefile.strip_md` — the one shared sanitizer that strips bold (`**foo**`), italics, backticks, links, headers, fences, and strikethrough. LLM-generated topic names and narrative fragments often contain leaked markdown; the sanitizer ensures they never appear as raw symbols in the rendered report.

---

## Website angle

- **"AI reasoning that shows its work."** Every section in the Atmos report carries a machine-readable `reason` string explaining why that section exists for this specific query. Verdict → TL;DR → KPIs → causal chain → ruled-out theories → caveats — the report structure itself is evidence of disciplined reasoning, not a flat wall of text.

- **"18 data sources, one structured answer — with a trust score for each source."** The coverage strip names every connected tool, shows which ones contributed to this specific investigation (with signal counts and stream names), and renders a "Based on data from N of 18 connected sources" trust line. Users can see at a glance whether the answer drew from 2 tools or 14.

- **"Deploy markers meet error spikes — automatically."** When a GitHub deploy appears in the evidence timeline and Datadog shows an error spike, the observability chart renders an annotated vertical line at the deploy timestamp without any manual configuration. The connection is drawn from the knowledge graph's grounded timeline, not guessed.
