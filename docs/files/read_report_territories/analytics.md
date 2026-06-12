# analytics.py — analytics territory panel builder

**`brain/read/report/territories/analytics.py`** · subsystem: Read Path → R12 Report Composer → Territory Panels · ~319 lines · runs in **system python3** (spawned by the read-path investigator via `python3 -m brain.read.investigate_all`).

---

## What it is

`analytics.py` builds the **"User impact"** section of a post-investigation report. It translates the raw behavioral-telemetry numbers that the investigator's evidence agent already counted — event volumes by name, failure rates by version — into two grounded chart blocks: a **conversion funnel** (product view → add to cart → checkout → purchase) and a **version cohort** (the healthy release vs the regressed one). The panel only exists when Amplitude, Mixpanel, or PostHog was actually in scope for the investigation; if none of those tools contributed data, the function returns `None` and no "User impact" section ever appears in the report. Every number in every chart traces directly to `result.events`; nothing is computed, inferred, or estimated by this module.

---

## Where it sits

**Upstream callers:**

- `brain/read/report/sections.py` → `build_sections()` calls `analytics_build(result, ctx)` as part of the fixed territory loop (position 7c in the section order, after observability, before finance). The gate check (`_scoped(plan.get("telemetry_tools"))`) runs in `sections.py` before the builder is even invoked; the builder also re-checks internally via `_scoped_telemetry(ctx)`.
- `brain/read/report/composer.py` → `compose(result)` is the single entry point that builds `ctx`, calls `build_sections`, and returns the full `ReportSpec`. The `ctx` dict it constructs includes `scoped_tools` (a set derived from the integration plan and subgraph nodes), which is what `analytics.py` queries.

**Imports used by this file:**

- `brain/read/report/contract.py` — `safe()`, `chart_block()`, `section()`, `conf_from_result()`. Every chart and the containing section are assembled exclusively through these helpers, keeping JSON serialization and markdown sanitization consistent across all territory builders.
- `brain/read/report/viz_select.py` — `pick_viz()`. The pure, deterministic chart-type picker maps `(data_shape, intent, territory, cardinality)` to `(primary_chart_type, [alternatives])`. For `analytics` territory + `flow` intent + `[stage,count]` shape, the territory override fires and returns `"funnel"`.

**Downstream consumers:**

- `brain/read/report/sections.py` → `_territory_blocks()` unwraps the `Section` dict that `analytics.build()` returns, extracting the inner `blocks` list and feeding it to `contract.section()` as the `"territory-analytics"` section.
- The report JSON is consumed by the Next.js frontend (`frontend/components/report/`) where the chart blocks are rendered by `ChartBlock.js`; the `"funnel"` and `"grouped_bar"` / `"stacked_bar"` types are in the frontend's `RENDERABLE_CHARTS` set.

**DB tables / data fields read (indirectly via `result`):**

- `result.events.by_event_name` — list of `{key, count}` dicts; each key is an event name string from the behavioral telemetry tools.
- `result.events.version_breakdown` — list of `{version, failure_pct, total, failure, success, neutral}` dicts; produced by the investigator's measure/evidence stage.
- `result.evidence_chain` — list of `{cite, claim, ...}` dicts; scanned for the version failure-rate figure to attach a citation.
- `ctx.scoped_tools` — set of integration name strings; gates the entire panel.

---

## Code walkthrough

### Module-level constants

```python
_TELEMETRY = ("amplitude", "mixpanel", "posthog")
```
The three product-analytics integrations this panel speaks for. Stripe is explicitly excluded here even though the composer's telemetry-tools list can include it; the analytics panel's job is behavioral product data, not payments (the finance territory handles Stripe).

```python
_STAGES = (
    ("view",     "Product views",      ("product_view", "page_view", "view", "viewed", "browse")),
    ("add",      "Added to cart",      ("add_to_cart", "add to cart", "addtocart", "cart")),
    ("checkout", "Reached checkout",   ("checkout", "begin_checkout", "initiate")),
    ("success",  "Completed purchase", ("purchase", "charge.succeeded", "charge_succeeded",
                                        "order_completed", "order completed",
                                        "payment_succeeded", "succeeded", "completed")),
)
```
The canonical e-commerce conversion funnel encoded as `(stage_id, display_label, substring_cues)`. Order is funnel order (top → conversion). The cue lists cover the naming conventions of Amplitude, Mixpanel, and PostHog simultaneously — no per-integration branching. The broad cue `"view"` appears in multiple stage lists; the matching function walks stages in **reverse** (most specific first) to prevent "product_view" being stolen by the generic "view" cue in the wrong stage (see `_stage_for`).

---

### `_num(v)`

```python
def _num(v):
    if isinstance(v, bool): return None
    if isinstance(v, (int, float)): return v
    return None
```
A defensive numeric coercion used everywhere a field from `result.events` is read. Booleans are explicitly rejected (Python's `bool` is a subclass of `int`, so without the check `True` would return `1`). Returns `None` for strings, dicts, and other non-numeric types — callers treat `None` as "field missing, skip this row". Never raises.

---

### `_scoped_telemetry(ctx)`

```python
def _scoped_telemetry(ctx):
    scoped = (ctx or {}).get("scoped_tools") or set()
    return [t for t in _TELEMETRY if t in scoped]
```
Filters `_TELEMETRY` down to the tools that are actually in scope for this investigation. The return value is an ordered list (stable because `_TELEMETRY` is a tuple). Used both as the gate condition in `build()` and as the provenance label in the returned section's `reason` string.

---

### `_stage_for(name)`

```python
def _stage_for(name):
    key = str(name or "").strip().lower()
    if not key: return None
    for sid, _label, cues in reversed(_STAGES):
        for cue in cues:
            if cue in key:
                return sid
    return None
```
Maps a single raw event-name string to one of the four canonical stage IDs, or `None` if it matches nothing. The iteration is `reversed(_STAGES)`, meaning it tests `success` cues first, then `checkout`, then `add`, then `view`. This specificity ordering is the correctness guarantee: the event name `"checkout"` would match the `"view"` stage's `"view"` cue if tested in forward order (because `"checkout"` contains no `"view"` substring — this is fine), but the reverse walk ensures that any event name matching a more specific stage is assigned there first. String matching is substring (`cue in key`), lowercased, so naming variants like `"AddToCart"`, `"add_to_cart"`, and `"add to cart"` all map to `"add"`.

---

### `_funnel_stages(events)`

```python
def _funnel_stages(events):
    sums = {sid: 0 for sid, _l, _c in _STAGES}
    srcs = {sid: [] for sid, _l, _c in _STAGES}
    ...
    for row in contract.safe(events.get("by_event_name")):
        ...
        sid = _stage_for(row.get("key"))
        ...
        sums[sid] += cnt
        srcs[sid].append(str(row.get("key")))
    out = []
    for sid, _lbl, _c in _STAGES:
        if sums[sid] > 0:
            out.append({"stage": sid, "label": ..., "count": sums[sid], "sources": srcs[sid]})
    return out
```
Aggregates the raw `by_event_name` list into per-canonical-stage totals. Multiple raw event names can map to the same stage (e.g. `"purchase"` and `"order_completed"` both map to `"success"`); their counts are summed. The `sources` list on each output entry records which raw event keys contributed, preserving the audit trail. Output is in `_STAGES` declaration order (funnel order), and only stages with `count > 0` are included. Uses `contract.safe()` so a `None` `by_event_name` degrades to an empty list without raising.

---

### `_ordered_sequence(stages)`

```python
def _ordered_sequence(stages):
    return len(stages) >= 2
```
Returns `True` when the surviving stages list has at least two entries, meaning there is an ordered ladder with at least two rungs to draw as a funnel. The stages list already arrives in funnel order from `_funnel_stages`. The threshold of 2 is the minimum for a meaningful ordered comparison (a single-stage result has no "drop-off" to show).

---

### `_funnel_block(events, citations)`

The main chart-building function for the funnel half of the panel.

**Happy path (ordered funnel):**

1. Calls `_funnel_stages(events)` to build the stage list.
2. Calls `pick_viz("[stage,count]", "flow", "analytics", cardinality=len(stages))`. The `(analytics, flow)` territory override in `viz_select.TERRITORY_OVERRIDES` fires here and returns `primary="funnel"`. The frontend `RENDERABLE_CHARTS` set includes `"funnel"`, so no fallback is needed.
3. Calls `contract.chart_block("analytics-funnel", ...)` with:
   - `data_shape="[stage,count]"`
   - `data` dict containing `stages` (the `[[label,count], ...]` series), `steps` (stage ids), `labels`, and `counts` arrays — three representations so the frontend renderer can use whichever is most convenient.
   - `encoding={"x": "stage", "y": "count"}`
   - `title="Checkout conversion funnel"`
   - `reason=` a human explanation of why the funnel is being shown.

**O1 fallback (unordered bar):**

When `_ordered_sequence(stages)` is `False` (fewer than 2 stages with real data), the function falls back to a `[category,value]` bar chart instead of pretending a funnel exists. It calls `pick_viz("[category,value]", "ranking", "analytics", cardinality=len(stages))`, building a block with `id="analytics-stages"` and a `data.caption="ordered steps unavailable"` field that the frontend surfaces as a label. If `pick_viz` returns `None` (unknown shape), it hardcodes `primary="bar"` rather than returning `None` — the fallback has its own fallback, ensuring the block is never silently dropped on a path where real data exists.

---

### `_cohort_block(events, citations)`

Builds the version-cohort chart from `events.version_breakdown`.

**Parsing and validation:**

Iterates `version_breakdown` rows, accepting only those where `version`, `failure_pct`, and `total` are all present as real numbers (via `_num()`). Rows missing any of these three fields are skipped silently.

**Selection logic:**

```python
rows.sort(key=lambda r: (r["failure_pct"], r["version"]))
good = rows[0]   # lowest failure_pct
bad  = rows[-1]  # highest failure_pct
if good["version"] == bad["version"]:
    return None
```
After sorting ascending by `failure_pct` (with `version` label as a stable tie-breaker for determinism), `good` is the healthiest release and `bad` is the most regressed. If they resolve to the same version string, the block is suppressed (not meaningful to compare a version against itself). The sort is fully deterministic — same input always produces the same `good`/`bad` pair.

**Series construction:**

For each of `good` and `bad`, the three outcome columns (`failure`, `success`, `neutral`) are pulled via `_num()` and emitted as `[version, outcome, count]` cells, skipping any `None` values. This means the chart can render with as few as 2 cells (one version, one outcome type) if that is all the data carries.

**Chart type:**

Calls `pick_viz("[version,outcome,count]", "comparison", "analytics", cardinality=2)`. The decision matrix maps `("comparison", "[version,outcome,count]")` to `"grouped_bar"`. The `reason` string embeds the actual failure percentages of both versions:

```python
reason=("Behavioral outcomes split by release: %s (%.1f%% fail) vs %s (%.1f%% fail) ..."
        % (good["version"], good["failure_pct"], bad["version"], bad["failure_pct"]))
```

Returns `None` if fewer than 2 distinct versions exist, if `pick_viz` returns `None`, or if no cells are buildable.

---

### `build(result, ctx)` — the public entry point

```python
def build(result, ctx):
    result = result or {}
    telemetry = _scoped_telemetry(ctx)
    if not telemetry:
        return None   # gate: no behavioral telemetry tool in scope

    events = result.get("events") or {}
    if not events:
        return None
    ...
```

**Gate checks (two):**

1. `_scoped_telemetry(ctx)` is empty → no Amplitude/Mixpanel/PostHog in scope → return `None`. The investigation may have used Stripe or Sentry but this panel stays silent.
2. `result.events` is absent or empty → return `None`. No event data to speak for.

**Citation extraction:**

Before building blocks, the function scans `result.evidence_chain` for a citation whose `claim` field contains a failure-percentage figure matching one of the `version_breakdown` rows:

```python
vpcts = {round(_num(vb.get("failure_pct")), 1) for vb in ... if ...}
for e in contract.safe(result.get("evidence_chain")):
    claim = str(e.get("claim", ""))
    if any(("%.1f" % p) in claim for p in vpcts):
        citations.append(str(cite))
        break
```

This links the version-cohort chart back to the exact evidence chain entry that cited the failure rate (e.g., `"E4: v2.2.1v failed 95.7% of 188 version-tagged events"`). Only one citation is collected (the first matching one), and it is only attached if the exact `failure_pct` figure (to one decimal place) appears in an evidence chain claim — preventing a citation being attached to a number the evidence chain never mentioned.

**Block assembly:**

Calls `_funnel_block` then `_cohort_block`, collecting non-`None` results. If both return `None`, returns `None` (no section). Otherwise calls `contract.section()` to produce the wrapping section dict:

```python
return contract.section(
    "analytics", "territory",
    "User impact",
    blocks,
    reason=("Behavioral telemetry (%s) is in scope ..." % ", ".join(telemetry)),
    layer=2,
    territory="analytics",
    provenance=telemetry,
    confidence=contract.conf_from_result(result),
)
```

The `provenance` field is set to the list of scoped telemetry tool names (e.g., `["mixpanel", "amplitude"]`), not a generic claim. `layer=2` means the section renders as a collapsed accordion in the frontend — it is supporting detail behind the L1 `kpis`/`causal`/`actions` sections that lead the answer.

---

## Data in → Data out

**Inputs:**

| Source | Field | Type | Used by |
|---|---|---|---|
| `result.events` | `by_event_name` | `[{key: str, count: int}]` | `_funnel_stages` → funnel chart |
| `result.events` | `version_breakdown` | `[{version, failure_pct, total, failure, success, neutral}]` | `_cohort_block` |
| `result.evidence_chain` | `[{cite, claim, ...}]` | list of dicts | citation extraction |
| `ctx.scoped_tools` | set of integration names | `set[str]` | gate check |
| `ctx` (implicit) | `integration_plan.telemetry_tools` | list | gate (in `sections.py`) |

**Outputs:**

Returns one of:
- `None` — gate failed (no telemetry tool in scope, or no event data), or all blocks returned `None`.
- A `Section` dict (from `contract.section`) with shape:
  ```json
  {
    "id": "analytics",
    "kind": "territory",
    "title": "User impact",
    "layer": 2,
    "territory": "analytics",
    "provenance": ["mixpanel", "amplitude"],
    "confidence": {"level": "medium", "score": 0.82, "why": "..."},
    "blocks": [
      {
        "id": "analytics-funnel",
        "kind": "chart",
        "chart": {
          "type": "funnel",
          "alternatives": ["bar", "stacked_bar"],
          "data_shape": "[stage,count]",
          "data": {
            "stages": [["Product views", 1240], ["Added to cart", 318], ...],
            "steps": ["view", "add", "checkout", "success"],
            "labels": ["Product views", "Added to cart", ...],
            "counts": [1240, 318, ...]
          },
          "encoding": {"x": "stage", "y": "count"},
          "territory": "analytics"
        },
        "citations": ["E4"]
      },
      {
        "id": "analytics-cohort",
        "kind": "chart",
        "chart": {
          "type": "grouped_bar",
          "data_shape": "[version,outcome,count]",
          "data": {
            "cells": [["v2.1.0", "failure", 12], ["v2.1.0", "success", 98],
                       ["v2.2.1", "failure", 183], ["v2.2.1", "success", 5]],
            "good_version": "v2.1.0",
            "bad_version": "v2.2.1",
            "good_failure_pct": 10.9,
            "bad_failure_pct": 97.3
          }
        }
      }
    ]
  }
  ```
  The section dict is unwrapped by `sections.py` → `_territory_blocks()` before being re-wrapped in the standardized `"territory-analytics"` section.

---

## The moat

**Grounding without reinvention.** The funnel numbers come exclusively from `result.events.by_event_name`, which was itself counted by the evidence agent's receipt-carrying tool belt (`evidence_tools.py`) against real rows in ArcadeDB. `analytics.py` performs zero independent queries; it only re-shapes already-verified counts into chart data. This means there is no second source of truth to drift from, no rounding, and no recount.

**Honest degradation (O1 compliance).** The conversion funnel only renders when at least two canonical stages have non-zero data — it explicitly signals "ordered steps unavailable" and falls back to an unordered bar rather than drawing a misleading funnel with one step. The version cohort only renders when two distinct versions with real counts exist. When neither block can be grounded, the entire "User impact" section disappears from the report rather than displaying empty charts. This prevents the common failure mode of analytics dashboards that show zeroed-out charts or N/A tiles that look like data gaps rather than absences.

**Integration-scoped gating prevents cross-tool contamination.** The panel only fires when Amplitude, Mixpanel, or PostHog contributed to this specific investigation — Stripe is explicitly excluded from `_TELEMETRY` even though the composer may list it under telemetry tools. A checkout-failure investigation that only has Stripe data in scope will produce the finance territory panel, not a broken analytics panel with Stripe-count-derived fake funnel stages.

**Determinism.** No LLM, no network call, no `datetime.now()`, no randomness anywhere in this file. Given the same `result` and `ctx`, `build()` returns the byte-identical JSON every time. The version-cohort sort uses a two-key comparator `(failure_pct, version)` so ties resolve by version label rather than by Python dict-ordering luck. The citation extraction scans evidence chain in declaration order and stops at the first match. `pick_viz` is itself pure and deterministic (same inputs → same `(primary, alts)` always). This means the "User impact" section of a re-rendered report for the same investigation will always look identical.

**Multi-tool event vocabulary without per-integration branching.** The `_STAGES` cue lists were written to cover Amplitude, Mixpanel, and PostHog event naming conventions simultaneously (`"add_to_cart"`, `"add to cart"`, and `"addtocart"` all map to `"add"`; `"charge.succeeded"` and `"payment_succeeded"` both map to `"success"`). A new investigation over any combination of those three tools gets a funnel without any conditional logic.

**No invented causality.** This panel shows what happened to users (funnel drop-off volumes, version cohort failure rates) but makes no claim about why. The causal explanation lives in the `causal` and `verdict` sections built from the jury-verified evidence chain. This separation — grounded behavioral data here, derived causal reasoning elsewhere — is the hallucination firewall in practice.

---

## Website angle

- **"Atmos shows you the funnel inside the incident"** — when a checkout outage investigation completes, Atmos doesn't just name the broken component; it surfaces exactly where in the purchase funnel (view → add → checkout → purchase) users dropped off, with counts from your own Amplitude or Mixpanel data, automatically cross-referenced against the release version that regressed.

- **"Every chart is grounded, or it doesn't render"** — the analytics territory section only appears when behavioral telemetry was actually in scope, and every number in every chart traces to a specific event count or failure rate in the evidence chain. No placeholder charts, no zeroed tiles, no N/A states — if the data isn't there, the panel disappears cleanly.

- **"Release cohort analysis, zero setup"** — the version cohort chart automatically identifies the healthy release and the regressed one from the investigation's version breakdown, shows failure vs success counts side by side, and embeds the exact failure percentage in the chart caption — without the user configuring a single cohort rule or deployment marker.
