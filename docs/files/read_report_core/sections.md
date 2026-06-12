# sections.py — Section gating, ordering, and assembly for the R12 Report Composer

**Location:** `brain/read/report/sections.py` · **Subsystem:** Read Path · Dynamic Report Composer (R12) · **~400 lines** · **Process:** system python3 (brain read pipeline, spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`sections.py` is the master orchestrator and gating engine for the dynamic case-file report. It defines the single authoritative disclosure contract (which sections appear at what progressive-disclosure layer), evaluates per-section data gates, assembles all block-builder and territory-builder outputs into a deterministic ordered `[Section]` list, and hands that list to the frontend renderer. No LLM is involved at any point — the file is pure deterministic Python code, making it the layer that converts raw investigation results into a structured, grounded, presentation-ready report with zero hallucination risk. It is the central switchboard between the 12 specialized block and territory builders and the final `ReportSpec` delivered to the UI.

---

## Where it sits

**Called by:** `brain/read/report/composer.py` — specifically `build_sections(result, ctx)` is the one call in `composer.compose()`. The `composer` builds `ctx` (coverage, scoped_tools, deploy_markers, conf, actions) and passes both `result` (the full R0–R11 investigation output dict) and `ctx` into `build_sections`.

**Calls out to (block builders):**
- `brain/read/report/blocks/verdict.py` (`verdict_build`)
- `brain/read/report/blocks/kpis.py` (`kpis_build`)
- `brain/read/report/blocks/timeline.py` (`timeline_build`)
- `brain/read/report/blocks/causal.py` (`causal_build`)
- `brain/read/report/blocks/evidence.py` (`evidence_build`)
- `brain/read/report/blocks/impact.py` (`impact_build`)
- `brain/read/report/blocks/ruled_out.py` (`ruled_out_build`)

**Calls out to (territory builders):**
- `brain/read/report/territories/eng.py` (`eng_build`)
- `brain/read/report/territories/observability.py` (`observability_build`)
- `brain/read/report/territories/analytics.py` (`analytics_build`)
- `brain/read/report/territories/finance.py` (`finance_build`)
- `brain/read/report/territories/voice.py` (`voice_build`)

**Calls out to (helpers):**
- `brain/read/report/contract.py` — `C.section()`, `C.block()`, `C.safe()` shared helpers

**Downstream:** The `[Section]` list returned here is embedded by `composer.py` as `report["sections"]` inside the `ReportSpec` dict, which is serialized into the SSE stream by `brain/read/investigate_all.py` and rendered on the frontend by `components/CaseReport.js` (via `lib/investigateStream.js`).

**DB / data dependency:** Purely in-memory. It reads from the `result` dict (populated by the R0–R11 RJR pipeline stages: `timeline`, `graph_chains`, `subgraph`, `events`, `evidence_chain`, `ruled_out`, `hypotheses`, `sub_questions`, `missing_data`, `integration_plan`) and from `ctx` (built by `composer.py` from coverage and actions modules).

---

## Code walkthrough

### Module-level docstring and design contract (lines 1–15)

The module docstring states the FIXED section order explicitly:

```
verdict(sticky) → verdict(headline) → tldr → kpis → timeline → causal → evidence →
territories(obs/analytics/finance/voice) → impact → ruled_out → caveats → actions →
coverage → appendix
```

It declares the file's core invariant: "Pure code, deterministic, no LLM." This is a hard architectural commitment — any output variance is a bug, not a feature.

---

### `SECTION_LAYERS` dict and `_DEFAULT_LAYER` (lines 19–62)

```python
SECTION_LAYERS = {
    # L1 — default visible
    "verdict-sticky": 1,
    "verdict-headline": 1,
    "tldr": 1,
    "kpis": 1,
    "causal": 1,
    "actions": 1,
    # L2 — collapsed accordion
    "timeline": 2,
    "evidence": 2,
    "territory-eng": 2,
    ...
    # L3 — toggle group
    "appendix": 3,
}
_DEFAULT_LAYER = 2
```

This dict IS the progressive-disclosure contract between the Python backend and the React frontend. L1 sections render immediately visible, L2 sections render as collapsed accordions (one click to expand), and L3 sections render behind a quiet toggle button. The contract is centralized here rather than scattered across individual builders so changing a section's prominence requires editing exactly one line in exactly one file. The inline comment explains a deliberate design decision: the `timeline` section is L2 even though it contains the pivotal temporal evidence, because at 40+ timed events it dominated the viewport when it was L1 inline. Keeping it collapsed is a presentation trade-off, not a data trade-off — the timed events themselves are unchanged.

The comment on `verdict-sticky` / `tldr` (lines 33–35) notes that their L1 designation is "moot" in the chat context because `leadWithProse=false` on the frontend already suppresses them after `InvestigationAnswer` has shown the prose. The layer is kept at L1 for the standalone report preview.

---

### `layer_for(section_id)` (lines 65–71)

```python
def layer_for(section_id):
    return SECTION_LAYERS.get(section_id, _DEFAULT_LAYER)
```

A single-lookup helper. Every `C.section()` call in `build_sections` passes `layer=layer_for(sid)` rather than a hardcoded integer. This means the call sites are stable and the contract is changeable in exactly one place. Unknown section IDs fall back to L2 (safe "semi-important" middle), which is the correct default for any future section added before its layer is explicitly assigned.

---

### Block-builder and territory-builder imports (lines 74–88)

All 7 block builders and 5 territory builders are imported at module level with alias names (`verdict_build`, `kpis_build`, etc.). This is a flat, readable dispatch table — no registry, no dynamic import, no plugin system. The import order matches the section order in `build_sections`, making the file scannable top-to-bottom as a spec.

---

### `_as_blocks(out)` (lines 91–97)

```python
def _as_blocks(out):
    if out is None:
        return []
    if isinstance(out, list):
        return [b for b in out if b is not None]
    return [out]
```

Normalizes any block-builder return into a clean `[Block]`. Block builders are allowed to return a single `Block` dict, a `[Block]` list, or `None` (meaning "nothing to show"). This helper absorbs all three cases so `build_sections` never crashes on a missing field or an empty-handed builder.

---

### `_territory_blocks(out)` (lines 100–120)

A more complex normalizer for territory builders, because the five territory builders do not share a return shape:

- `voice.py` returns `[Block]` already
- `observability.py` and `finance.py` return a panel-wrapper dict `{"title", "blocks", "territory"}`
- `analytics.py` returns a Section dict from `contract.section` (which carries a `"blocks"` key)

```python
if isinstance(out, dict) and isinstance(out.get("blocks"), list):
    # panel/section wrapper → its grounded inner blocks
    return [b for b in out["blocks"] if b is not None]
return [out]
```

The key insight here is that a Section/panel dict is NOT itself a `Block` — feeding it whole into another `C.section()` call would yield a block with no `id`/`kind`/`chart`. So the function unwraps any dict that carries a `"blocks"` inner list, discarding the outer wrapper shape and keeping only the grounded blocks. This prevents a class of subtle rendering bugs where a section wrapper ends up embedded as a raw dict block.

---

### `_timed_event_count(result)` (lines 123–126)

```python
def _timed_event_count(result):
    return sum(1 for e in C.safe(result.get("timeline"))
               if isinstance(e, dict) and e.get("time"))
```

Counts only timeline events that carry a real `"time"` field. The timeline section is only shown when `>= 2` such events exist. Events without timestamps are not counted — an evidence item with no timestamp cannot pin a regression in time, so it does not contribute to the temporal section gate. Uses `C.safe()` to handle a missing or `None` `timeline` field without raising.

---

### `_causal_ok(result)` (lines 129–146)

```python
def _causal_ok(result):
    for ch in C.safe(result.get("graph_chains")):
        if isinstance(ch, dict) and len(C.safe(ch.get("hops"))) >= 2:
            return True
    sub = result.get("subgraph") or {}
    edges = C.safe(sub.get("edges"))
    ...
    return len(connected) >= 3
```

Two-path gate for the causal chain section:

1. **Primary path:** a `graph_chain` with `>= 2` hops. A two-hop chain is the minimum structure that shows A → B → C, i.e., a change that connects to a symptom through an intermediate entity. A single-hop chain (`A → B`) would be trivially implied by any MENTIONS edge and is not sufficiently structural to warrant a dedicated "How it connects" section.

2. **Fallback path:** the raw `subgraph` has `>= 3` connected nodes (i.e., at least 3 distinct node IDs appear in the edge list). This handles the case where graph chains were not computed but a meaningful subgraph was returned by the PCST bounding stage (R7).

The function builds a `connected` set by walking `subgraph.edges` and unioning all `"from"` and `"to"` node IDs — a clean, allocation-efficient way to count reachable nodes without building an adjacency matrix.

---

### `_has_impact_data(result)` (lines 149–153)

```python
def _has_impact_data(result):
    ev = result.get("events") or {}
    return bool(C.safe(ev.get("version_breakdown")) or C.safe(ev.get("by_event_name"))
                or C.safe(ev.get("top_errors")))
```

The impact section is gated on whether the `events` object contains at least one of: `version_breakdown` (a version-bucketed failure count, used for deploy correlation), `by_event_name` (per-event-type aggregation), or `top_errors` (ranked error messages). These are the three structured dimensions the `impact_build` block can render as charts; if none exist, there is nothing to render and the section is dropped.

---

### `_kpis_ok(result)` (lines 156–172)

```python
def _kpis_ok(result):
    ev = result.get("events") or {}
    total = ev.get("total_events")
    if isinstance(total, bool):
        total = 0
    elif not isinstance(total, (int, float)):
        try:
            total = float(total)
        except (TypeError, ValueError):
            total = 0
    if total > 0:
        return True
    return "stripe" in (result.get("_ctx_scoped_tools") or set())
```

Two-path gate with a defensive coercion block:

1. **Primary:** `events.total_events > 0`. The defensive coercion handles the case where the field is a `bool` (Python's `True > 0` would be `True`, which is correct but semantically wrong) or a stray string, both of which would cause a silent wrong result on a raw `> 0` comparison. The comment links this back to a known `(x or default)` bug that corrupted legit `0.0` values in an earlier version.

2. **Fallback:** Stripe is in scope even with zero event count. Stripe charge-level data (failed charges, revenue impact) always warrants headline KPI numbers even when no event telemetry was retrieved.

---

### `build_sections(result, ctx)` (lines 175–400) — the main function

This is the only public function. It builds the ordered, gated `[Section]` list.

**Setup (lines 177–185):**
```python
result = result or {}
ctx = ctx or {}
scoped = ctx.get("scoped_tools") or set()
deploy_markers = ctx.get("deploy_markers") or []
conf = ctx.get("conf")
plan = result.get("integration_plan") or {}
sect_acts = (ctx.get("actions") or {}).get("section_actions", {})
```

Extracts the key context objects once. `scoped` is the set of integration names that actually contributed to this investigation (e.g., `{"stripe", "github", "jira"}`). `plan` is the `integration_plan` dict from the investigation result, which carries `primary`, `change_tools`, `error_tools`, `telemetry_tools`, `voice_tools` — the per-territory tool lists. `sect_acts` is a dict keyed by section ID that carries per-section CTA action objects.

**Local `add(sec)` helper (lines 189–191):**
A one-liner that skips `None` sections (from a builder that returned nothing grounded). Keeps the sequence of `add()` calls below clean.

**Section 0 — Verdict (lines 194–217):**
```python
vblocks = _as_blocks(verdict_build(result, ctx))
verdict_blocks = [b for b in vblocks if (b or {}).get("role") != "tldr"]
tldr_blocks = [b for b in vblocks if (b or {}).get("role") == "tldr"]
```

`verdict_build` emits two kinds of blocks in a single call: a `role=verdict` prose block (the hero line + narrative) and a `role=tldr` bullet block. Rather than calling the builder twice (wasting computation) or building two separate sections from two separate builders, `build_sections` calls the builder once and then partitions the output by `role`. The verdict prose goes into the `verdict-sticky` section; the TL;DR bullets go into the `tldr` section below. The comment notes that an older design "dumped BOTH into three sections, so the answer rendered three times" — this partition was the fix.

**Section 1 — TL;DR (lines 211–217):**
Emitted only when `tldr_blocks` is non-empty (the `verdict_build` actually produced bullet content).

**Section 3 — KPIs (lines 219–228):**
Gated on `_kpis_ok(result)`. The `provenance` is set to `plan.get("telemetry_tools")` — the list of analytics/telemetry integrations that fed the event counts. This provenance is surfaced by the frontend as a tooltip or badge showing which integrations the numbers came from.

**Section 4 — Timeline (lines 230–237):**
Gated on `_timed_event_count(result) >= 2`.

**Section 5 — Causal chain (lines 239–247):**
Gated on `_causal_ok(result)`. The `reason` string passed to `C.section()` is: `"The evidence graph links the change to the failures."` This `reason` is carried in the Section dict for auditability — the frontend can display it to explain why the section exists.

**Section 6 — Evidence (lines 249–257):**
Gated on `len(C.safe(result.get("evidence_chain"))) >= 1`. The `reason`: `"Each claim is shown with its source and entailment check."` — explicitly referencing the NLI grounding check.

**Sections 7 — Territories (lines 259–319):**

The five territory sections are driven by a `territory_specs` list of 5-tuples:
```python
territory_specs = [
    ("territory-eng", "eng", "What changed",
     eng_build, _scoped(plan.get("change_tools")),
     "Code and work-item changes from the change tools in scope.",
     C.safe(plan.get("change_tools"))),
    ("territory-observability", "observability", "Observability",
     observability_build, _scoped(plan.get("error_tools")),
     ...),
    ("territory-analytics", "analytics", "Product analytics",
     analytics_build, _scoped(plan.get("telemetry_tools")),
     ...),
    ("territory-finance", "finance", "Revenue impact",
     finance_build, "stripe" in scoped,
     "Failed-charge and decline data from Stripe.",
     ["stripe"]),
    ("territory-voice", "voice", "Voice of customer",
     voice_build, _scoped(plan.get("voice_tools")),
     ...),
]
```

Each tuple carries: `(section_id, territory_tag, title, builder_fn, gate_boolean, reason_string, prov_tools_list)`.

The gate for each territory is computed via `_scoped(tools)`:
```python
def _scoped(tools):
    return bool(set(C.safe(tools)) & set(scoped))
```

This is a set-intersection check: the territory only opens if at least one of its designated tools is present in the active scope. `change_tools` (typically `github`, `jira`, `linear`) must intersect `scoped`; `error_tools` (typically `datadog`, `sentry`) must intersect `scoped`; and so on. Finance is a special case: `"stripe" in scoped` is a direct membership check, not an intersection, since finance is always exactly Stripe.

The territory loop (lines 292–319) has an additional guard: even when the gate is open, if the builder returns no grounded blocks (`not t_blocks`), the section is not added:
```python
if not t_blocks:
    # Gate was open but the builder found nothing grounded → no section (O1).
    continue
```

This is a second-level data gate (O1 = "grounded output exists") layered on top of the tool-scope gate. A tool being in scope does not guarantee the investigation recovered evidence from it; if the builder produces nothing, the section is silently dropped rather than emitting an empty section.

The metadata-preservation block (lines 305–313) handles the case where a territory builder returned a panel/section wrapper dict instead of raw blocks:
```python
if isinstance(out, dict):
    t_title = out.get("title") or title
    t_prov = out.get("provenance")
    if out.get("confidence") is not None:
        t_conf = out.get("confidence")
```

The wrapper's title, provenance, and confidence are honored and passed through to `C.section()`. The `observability` and `finance` builders use this pattern to attach their own provenance metadata to the section (e.g., the specific Sentry/Datadog integrations that fed the data).

When a builder does not supply its own provenance, the fallback grounded provenance is the intersection of `prov_tools` with `scoped`:
```python
if not t_prov:
    t_prov = [t for t in prov_tools if t in scoped]
```

This ensures every section's provenance list is grounded: it names only the integrations that were actually in scope for this investigation, never a static list of "these tools theoretically could have contributed."

**Section 8 — Impact (lines 321–329):**
Gated on `_has_impact_data(result)`.

**Section 9 — Ruled out (lines 331–344):**
Gate: `len(ruled_out) >= 1 OR len(hypotheses) >= 2`. If multiple hypotheses were considered, the ruled-out section shows which ones were discarded and why — proving the conclusion was tested against alternatives.

A critical filter is applied here:
```python
ro_blocks = [b for b in _as_blocks(ruled_out_build(result, ctx))
             if b and b.get("kind") != "caveats"]
```

`ruled_out_build` emits BOTH a `ruled_out`-kind block AND a `caveats`-kind block in a single call. This line filters out the caveats block, which is routed instead to the caveats section below. Without this filter, the caveats block would leak into the ruled-out section.

**Section 10 — Caveats (lines 346–356):**
Always emitted (no data gate). Reuses the `ruled_out_build` call output, but takes only the `kind == "caveats"` blocks:
```python
cav_blocks = [b for b in _as_blocks(ruled_out_build(result, ctx))
              if b and b.get("kind") == "caveats"]
```

Note: `ruled_out_build` is called a second time here. This is intentional and not a bug — the builder is pure and cheap, and the alternative (storing the result of the first call) would require additional state threading. The `reason` string: `"Stating the limits and missing data keeps the report honest."` — an explicit honesty commitment baked into the section metadata.

**Section 11 — Actions (lines 358–369):**
Gated on `primary_actions` being non-empty. Actions are pre-built by `composer.py` via `actions.build_actions()` and passed in through `ctx`. The block is constructed inline here rather than via a dedicated builder:
```python
blocks=[C.block("actions-list", "actions", title="Next steps",
                actions=primary_actions, layer=layer_for("actions"))]
```

**Section 12 — Coverage (lines 371–382):**
Gated on `cov.get("trust_line") or cov.get("contributed") or cov.get("empty")` — shown whenever the coverage object has any content to display. The coverage block is constructed inline. The `reason`: `"Showing which of the 18 sources contributed grounds the answer."` — making the 18-integration scope visible to the user.

**Section 13 — Appendix (lines 383–399):**
Always emitted (no data gate), at L3. Builds blocks for `missing_data` and `sub_questions` if present:

```python
if result.get("missing_data"):
    appendix_blocks.append(C.block(
        "appendix-missing", "prose", title="What we could not see",
        text=str(result.get("missing_data")), layer=_appendix_layer))
if C.safe(result.get("sub_questions")):
    appendix_blocks.append(C.block(
        "appendix-subq", "prose", title="Sub-questions investigated",
        items=[str(s) for s in C.safe(result.get("sub_questions"))], layer=_appendix_layer))
```

The appendix can be empty-blocks but the section is always added (the frontend renders an empty appendix toggle gracefully). `str()` coercion on items is a safety guard against any non-string sub-question entry.

---

## Data in → Data out

**Inputs:**

| Source | Key fields consumed |
|--------|-------------------|
| `result` dict (R0–R11 output) | `timeline` (list of event dicts w/ optional `time`), `graph_chains` (list of chain dicts w/ `hops`), `subgraph` (dict w/ `edges`), `events` (dict w/ `total_events`, `version_breakdown`, `by_event_name`, `top_errors`), `evidence_chain` (list), `ruled_out` (list), `hypotheses` (list), `sub_questions` (list), `missing_data` (str), `integration_plan` (dict w/ `primary`, `change_tools`, `error_tools`, `telemetry_tools`, `voice_tools`), `_ctx_scoped_tools` (set), `route` (str) |
| `ctx` dict (built by `composer.py`) | `scoped_tools` (set of integration names), `deploy_markers` (list), `conf` (confidence dict), `coverage` (dict w/ `trust_line`, `contributed`, `empty`), `actions` (dict w/ `primary`, `section_actions`) |

**Outputs:**

`[Section]` — a list of Section dicts, each with shape (defined in `contract.py`):
```python
{
  "id": str,               # e.g. "kpis", "territory-finance"
  "kind": str,             # e.g. "kpi_row", "causal_chain", "chart"
  "title": str,
  "blocks": [Block],       # flat list of renderable Block dicts
  "layer": int,            # 1 | 2 | 3 (progressive-disclosure level)
  "territory": str | None, # "eng" | "observability" | ... (territory tag)
  "reason": str,           # WHY this section exists for this query
  "provenance": list | None, # integration names that fed it
  "confidence": dict | None,
  "actions": list | None,
}
```

Maximum section count: 14 (verdict-sticky + tldr + kpis + timeline + causal + evidence + 5 territories + impact + ruled-out + caveats + actions + coverage + appendix). Minimum: 2 (verdict-sticky + appendix always emit; caveats always emits but may have no blocks).

---

## The moat

**Determinism as a first-class property.** The file is declared "pure code, deterministic, no LLM" in its own docstring. Every section that appears in a report is predictable from the input data — a given `result` dict always produces the same ordered section list. This is not an accident; it is the explicit design choice that makes the report trustworthy and auditable. Hallucination in reports is often caused not by the LLM but by structural non-determinism in the compositor that surfaces ungrounded sections on some runs and not others. This file eliminates that class of failure entirely.

**Data-gated sections prevent empty or misleading output.** Each section has an explicit, code-checked gate. The causal chain section only appears when there are `>= 2` hops of graph evidence — not when there is merely a hypothesis about causation. The timeline only appears with `>= 2` timestamped events. The finance section only appears when Stripe is in scope. A competitor building a simpler "always render all sections" report would produce confidently empty sections ("Revenue impact: no data") that mislead users into thinking no Stripe data exists when it was never in scope. Here, absence is silence, not empty boxes.

**Grounded provenance on every section.** Every section carries a `provenance` list naming the exact integrations that fed it. The fallback provenance computation (`[t for t in prov_tools if t in scoped]`) ensures this is never a static claim — it is the intersection of what the territory could theoretically cover and what actually appeared in this investigation. A PM reading the revenue section sees "Stripe" next to it because Stripe data was actually retrieved and grounded, not because the product claimed to integrate with Stripe.

**The `reason` field makes the report self-auditing.** Every section carries a human-readable `reason` string explaining why it exists for this query. This is surfaced in the UI and enables a PM to challenge any section ("why is this here?") and get a code-level answer. It also serves as a paper trail for debugging: when a section appears unexpectedly, the `reason` and the gate function are the first places to check.

**The progressive-disclosure contract prevents cognitive overload at scale.** At 40+ timeline events, rendering the full timeline inline made the answer unreadable. The L2 assignment for `timeline` folds it into a collapsed accordion. This is not a UI preference sprinkled across components; it is a single-source-of-truth table in this file. The frontend renders the `layer` field generically — changing `timeline` from L2 to L1 is a one-line edit here, no frontend change needed.

**Territory isolation kills cross-tool signal bleed.** The `_scoped(tools)` intersection guard means the engineering territory only opens when at least one change tool (github, jira, linear) contributed to this specific investigation — not because they are connected integrations. A checkout investigation that happened to have Sentry errors but no github signals will not render an empty "What changed" section claiming code changes were analyzed. The double gate (tool-scope check PLUS builder-output check) means even when a tool is in scope, if the builder found no grounded evidence from it, the section is silently dropped.

**The block-type normalizers prevent rendering corruption.** The `_territory_blocks()` function addresses a real class of bug: the five territory builders return different shapes (bare `Block`, `[Block]`, panel wrapper dict, section wrapper dict). Without normalization, a section-wrapper dict passed directly as a `Block` would appear as a raw dict with no `kind`/`id`, causing the frontend to silently drop it or render garbage. The unwrap logic (`isinstance(out, dict) and isinstance(out.get("blocks"), list)`) is the minimal, correct fix.

---

## Website angle

- **"Every insight has a gate, not a template."** Unlike fixed report formats that render empty sections when data is missing, Atmos only shows a section when the underlying graph evidence passes a structural check — 2 graph hops for causality, 2 timestamped events for a timeline, Stripe in scope for revenue impact. The proof point: a causal chain section that exists always reflects a real A→B→C evidence path in the knowledge graph.

- **"14 sections, one source of truth for what you see."** The entire progressive-disclosure contract — what is visible by default, what is collapsed, what is behind a toggle — lives in a 20-line table in `sections.py`. Product managers and engineers can audit exactly why any section appeared in a report by reading the gate function and the `reason` field on the section. There is no hidden rendering logic.

- **"Cross-tool context without cross-tool noise."** Territory sections (engineering changes, observability errors, revenue impact, product analytics, voice of customer) only open when the relevant integrations contributed to the current investigation. A Stripe outage investigation surfaces the finance territory; a code regression investigation surfaces the engineering territory. The PM never sees irrelevant empty sections from tools that were not part of the incident.
