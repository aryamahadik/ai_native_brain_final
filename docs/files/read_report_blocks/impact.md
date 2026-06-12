# impact.py — Impact charts builder: four grounded cuts of measured event data

**Location:** `brain/read/report/blocks/impact.py` · **Subsystem:** Read Path — Report Composer (R12), "impact" section block builder · **~313 lines** · **System python3** (spawned by `/api/investigate` SSE endpoint; runs as `python3 -m brain.read.investigate_all`).

---

## What it is

`impact.py` is the module that turns the investigation's already-measured event data into up to four grounded, renderable chart blocks: a version-cohort bar chart (failures vs successes by release version), an outcome-split donut, a top-event-names bar chart, and a top-error-messages bar chart. It is purely deterministic — no LLM call, no network call, no randomness — and it enforces a strict "no data, no chart" rule: every chart emitted traces every number back to a real field of `result.events`, and any chart whose source field is empty is silently skipped rather than rendered empty or with invented data. The module is the visual quantification layer of the investigation report: where the text sections tell the analyst *what* happened, this section shows *how much* and *which version*.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections()`, which checks `_has_impact_data(result)` as a gate before calling `impact_build(result, ctx)`. The `impact` section is placed at position 8 in the fixed section order (after territory-specific charts, before ruled-out), assigned layer 2 (collapsed accordion by default, one click to expand in the frontend).

**Calls:**
- `brain/read/report/contract.py` → `contract.safe()` (defensive list coercion), `contract.chart_block()` (standardized chart block dict constructor).
- `brain/read/report/viz_select.py` → `pick_viz()` (pure deterministic chart-type picker: data shape + intent + territory + cardinality → primary chart type + alternatives list).

**Upstream data source:** `result.events` — the dict produced by the evidence agent and intelligent event scan (stages R8, R8.5 in the RJR algorithm). Its sub-fields consumed are: `version_breakdown`, `by_outcome`, `by_event_name`, `top_errors`. Also reads `result.evidence_chain` for citation matching.

**Downstream consumers:**
- `sections.py` wraps the returned `[Block]` list in a `Section` dict (id=`"impact"`, kind=`"chart"`, title=`"Measured impact"`, layer=2, provenance from `plan.telemetry_tools`).
- The `Section` is serialized into the SSE `report_spec` event streamed to the frontend.
- The Next.js frontend `CaseReport.js` renders the section; `ChartBlock.js` renders each chart block, consulting `chart.type` and `chart.alternatives` to offer a swap menu.

**DB tables read:** none directly — all data was already aggregated by the evidence agent into `result.events`.

**Endpoint:** `/api/investigate` (SSE, spawns `investigate_all`).

---

## Code walkthrough

### Module-level constant

```python
_TOP_EVENTS = 8
```

The cap for the "most frequent events" bar chart. Wired to the AGENT_BRIEF's "top ~8" specification. Defined as a named constant rather than a magic number so it can be adjusted without hunting through the logic.

---

### `_num(v)` — safe numeric coercion

```python
def _num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None
```

A strict guard: returns the value only if it is a real `int` or `float`. It explicitly rejects Python `bool` values (`True`/`False`) first, because `bool` is a subclass of `int` in Python — without this guard, `True` would silently pass through as `1` and `False` as `0`, corrupting counts or percentages. Anything else (strings, `None`, dicts) returns `None`. This pattern is the primary defence against bad data shapes in `result.events` propagating into chart data.

---

### `_cite_for_number(result, *numbers)` — verbatim citation matching

```python
def _cite_for_number(result, *numbers):
    wanted = [str(n) for n in numbers if n is not None]
    if not wanted:
        return None
    for e in contract.safe(result.get("evidence_chain")):
        if not isinstance(e, dict):
            continue
        cite = e.get("cite")
        if not cite:
            continue
        claim = str(e.get("claim", ""))
        if all(w in claim for w in wanted):
            return str(cite)
    return None
```

Walks the investigation's `evidence_chain` (the list of `{cite, claim, ...}` dicts produced by R10 cited synthesis) and returns the **first** cite reference whose `claim` text literally contains **all** of the supplied number strings. This is the grounding rule for chart citations: a chart is only annotated with a footnote when the exact numeric values it displays appear verbatim in a verified evidence claim. The function never invents a citation — if no claim contains the numbers, it returns `None` and the chart renders without a citation rather than with a guessed one. The docstring explicitly notes this mirrors the same rule in `kpis.py`, so the citation standard is consistent across all data-driven blocks.

---

### `_version_cohort(result, events)` — failure vs success per release version

**Signature:** `_version_cohort(result, events) → Block | None`

This builder produces a grouped/stacked bar chart with version labels on one axis and failure/success counts on the other. Its job is to surface the "bad version" — the release that carries disproportionate failures.

**Step-by-step:**

1. `rows = contract.safe(events.get("version_breakdown"))` — retrieves the list of per-version dicts. `contract.safe()` guarantees a list even if the field is missing or `None`.

2. Iterates rows, applying `_num()` to `failure` and `success` fields. Rows where both are `None` (no numeric data at all) or where `version` is missing are skipped entirely — no chart entry for a row without a real number.

3. Builds `series` as `[version_label, outcome_label, count]` triples — the `"[version,outcome,count]"` data shape. This shape is the contract between the builder and `pick_viz` / the frontend renderer.

4. Tracks the worst version using a two-key sort: `(failure_pct, raw_failures)`. `failure_pct` is read from `r.get("failure_pct")` — a pre-computed percentage field set upstream by the evidence agent. Tie-broken by absolute failure count. The `worst` tuple accumulates as `(fpct_or_-1, failures_or_-1, version_label)`.

   ```python
   key = (fpct if fpct is not None else -1.0, fail if fail is not None else -1)
   if fail and (worst is None or key > worst[:2]):
       worst = (key[0], key[1], vlabel)
   ```

   Note the guard `if fail and ...`: a version with no failures is never the worst, regardless of `failure_pct`.

5. Attempts to find a citation for the worst version's `failure_pct` and `total` fields together (the fixture's case is "95.7% of 188 ..."):

   ```python
   cite = _cite_for_number(
       result, _num(bad_row.get("failure_pct")), _num(bad_row.get("total"))
   )
   ```

6. Calls `pick_viz("[version,outcome,count]", "comparison", None, n_series=2, cardinality=len(versions))`. The decision matrix maps `("comparison", "[version,outcome,count]")` → `"grouped_bar"` as the primary, with `["stacked_bar", "bar", "table"]` as alternatives (all filtered to the `RENDERABLE_CHARTS` set).

7. Builds the `reason` string dynamically: `"Failure vs success per release version — the cohort split; {bad_version} carries the failures."` — a machine-generated human-readable explanation of why this chart is in the report, citing the actual version label.

8. Returns a `contract.chart_block` with:
   - `id = "impact_version_cohort"`
   - `encoding.highlight = bad_version` — the frontend can call out the culprit version in a distinct color
   - `territory = None` (no territory override for this chart)
   - `layer = 2`
   - `citations = [cite]` if a citation was found, else `None`

Returns `None` if `rows` was empty or no row survived the numeric guards.

---

### `_outcome_donut(result, events)` — failure/success/neutral split

**Signature:** `_outcome_donut(result, events) → Block | None`

Builds a donut chart showing the proportion of analyzed events that ended in each outcome category.

1. Reads `events.get("by_outcome")` — a list of `{key, count, pct}` dicts where `key` is `"failure"`, `"success"`, or `"neutral"`.
2. Coerces `count` through `_num()`. Rows with `None` key or `None` count are skipped.
3. Builds `series` as `[category_string, count]` pairs — the `"[category,value]"` data shape.
4. Calls `pick_viz("[category,value]", "breakdown", None, cardinality=len(series))`. The matrix maps `("breakdown", "[category,value]")` → `"donut"`, with `["bar", "column", "lollipop", "table"]` as alternatives.
5. The docstring explicitly notes why no citation is attached: `by_outcome` carries event counts (e.g., 193 failures) while evidence claims may name a different figure (e.g., 164 actors who failed). Attaching the cite would create a false numeric link — so the donut renders without one rather than with an invented reference:

   ```python
   # by_outcome carries event counts (193 failures), not the actor figure E2 names,
   # so no citation is derivable here without inventing the link — leave it bare.
   ```

6. Returns `contract.chart_block` with id `"impact_outcome_split"`, no `territory`, `layer=2`.

---

### `_top_events(result, events)` — top event names by frequency

**Signature:** `_top_events(result, events) → Block | None`

Produces a horizontal bar chart of the most frequent event names.

1. Reads `events.get("by_event_name")` — a list of `{key, count}` dicts where `key` is the event name string.
2. Coerces `count` through `_num()`. Skips rows with missing key or count.
3. Builds `cleaned` as `(count, [name, count])` tuples (the raw count kept for sorting).
4. Sorts descending by count. Python's sort is stable, so events with equal counts preserve their original order — no randomness or arbitrary tiebreak.

   ```python
   cleaned.sort(key=lambda c: c[0], reverse=True)
   series = [pair for _, pair in cleaned[:_TOP_EVENTS]]
   ```

5. Caps at `_TOP_EVENTS = 8` entries. The cap is applied after sorting so only the 8 highest-frequency events appear.
6. Calls `pick_viz("[entity,value]", "ranking", None, cardinality=len(series))`. The matrix maps `("ranking", "[entity,value]")` → `"bar"`, with `["lollipop", "table"]` as renderable alternatives.
7. Sets `encoding = {"x": "value", "y": "entity", "orientation": "horizontal"}` — instructs the frontend to render as horizontal bars (event names on the Y axis, counts on the X axis).
8. No citation logic — the individual event-name counts are not typically individually cited in evidence claims.

Returns `None` if `rows` was empty or no row survived the guards.

---

### `_top_errors(result, events)` — top error messages by frequency

**Signature:** `_top_errors(result, events) → Block | None`

Produces a horizontal bar chart of the most frequently-occurring error messages.

1. Reads `events.get("top_errors")` — a list of `{message, count}` dicts.
2. Applies `_num()` to `count`, skips rows with missing `message` or count.
3. Builds and sorts `cleaned` descending by count (same stable-sort pattern as `_top_events`). Does NOT cap — all errors are shown (unlike event names which can be many).
4. Attempts a citation for the top error's count only:

   ```python
   top_msg, top_count = series[0][0], series[0][1]
   cite = _cite_for_number(result, top_count)
   ```

   This is a single-number match: if any evidence claim literally contains the top error's count (e.g., "appeared 62 times"), the cite is attached. Only the top error is checked, not every bar.

5. Calls `pick_viz("[entity,value]", "ranking", None, cardinality=len(series))` — same shape and intent as `_top_events`.
6. Sets `territory = "observability"` — this marks the chart as belonging to the observability domain, which matters for territory-override logic in `pick_viz` (though the `"ranking"` intent does not trigger the `("observability", "ranking")` override, so the territory here is metadata for the frontend panel rather than a chart-type override).
7. Builds `reason` dynamically: `f"The errors thrown during the failures — {top_msg} leads."` — names the leading error inline.

Returns `None` if `rows` was empty or no row survived the guards.

---

### `build(result, ctx)` — the public entry point

**Signature:** `build(result, ctx) → [Block] | None`

The only exported function, called by `sections.py`.

```python
def build(result, ctx):
    result = result or {}
    events = result.get("events") or {}

    has_any = (
        contract.safe(events.get("version_breakdown"))
        or contract.safe(events.get("by_event_name"))
        or contract.safe(events.get("top_errors"))
    )
    if not has_any:
        return None

    blocks = [
        _version_cohort(result, events),
        _outcome_donut(result, events),
        _top_events(result, events),
        _top_errors(result, events),
    ]
    blocks = [b for b in blocks if b is not None]
    return blocks or None
```

**Section gate:** checks that at least one of the three primary data sources (`version_breakdown`, `by_event_name`, `top_errors`) is non-empty. If none carry data, the whole builder returns `None` and `sections.py` emits no "impact" section at all. This mirrors the `_has_impact_data()` gate in `sections.py` (both check the same three fields), ensuring the section only appears when it has something grounded to show.

**Build and filter:** calls all four private builders in a fixed order. Each returns a `Block` or `None`. `None` returns are filtered out before returning the list. If after filtering nothing survives (e.g., `by_outcome` was the only non-empty field but `_outcome_donut` also returned `None`), returns `None` rather than an empty list — `sections.py` handles `None` consistently via `_as_blocks()`.

The fixed order (version cohort → outcome donut → top events → top errors) defines the visual sequence within the collapsed impact accordion in the frontend.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Used by |
|--------|-------|------|---------|
| `result.events` | `version_breakdown` | `[{version, failure, success, failure_pct, total}]` | `_version_cohort` |
| `result.events` | `by_outcome` | `[{key, count, pct}]` | `_outcome_donut` |
| `result.events` | `by_event_name` | `[{key, count}]` | `_top_events` |
| `result.events` | `top_errors` | `[{message, count}]` | `_top_errors` |
| `result.evidence_chain` | `[{cite, claim, ...}]` | list of dicts | `_cite_for_number` |
| `ctx` | (not read) | — | `build` ignores ctx entirely |

### Outputs

`build()` returns `[Block] | None`. Each `Block` has kind `"chart"` and the following shape (from `contract.chart_block`):

```json
{
  "id": "impact_version_cohort | impact_outcome_split | impact_top_events | impact_top_errors",
  "kind": "chart",
  "title": "<chart title string>",
  "reason": "<why this chart is in the report>",
  "citations": ["E4"] | [],
  "confidence": null,
  "layer": 2,
  "chart": {
    "type": "grouped_bar | donut | bar | bar",
    "alternatives": ["stacked_bar", "bar", "table", ...],
    "data_shape": "[version,outcome,count] | [category,value] | [entity,value] | [entity,value]",
    "data": {
      "series": [...],
      "versions": [...]   // version_cohort only
    },
    "encoding": {
      "x": "...", "y": "...", "color": "...",
      "highlight": "<bad_version>",   // version_cohort only
      "orientation": "horizontal"     // top_events + top_errors
    },
    "territory": null | "observability"
  }
}
```

The returned list is wrapped by `sections.py` into a `Section` dict (id=`"impact"`, layer=2) and serialized into the SSE `report_spec` payload delivered to the frontend.

---

## The moat

**Grounding over aesthetics.** The entire module refuses to emit a chart when its source field is empty or non-numeric. Every value in every series is traceable to a specific field of `result.events`, which is itself derived from real signal rows in the ArcadeDB KG via `evidence_tools`. A competitor building a "dashboard on top of SaaS data" can render any chart it likes — Atmos only renders charts backed by counted, verified signals with provenance receipts. The "no data, no chart" rule is enforced in three nested layers: the `build()` section gate (at least one of three fields must exist), each private builder's early-`None` return (the specific cut's source field must be non-empty after the `contract.safe()` call), and the `_num()` guard on every individual value (no bool/string/None silently becomes a bar height).

**Citation fidelity.** Charts are annotated with footnotes only when the exact numeric value displayed appears verbatim in a cited evidence claim. The `_cite_for_number()` function deliberately skips cases where the citation would be approximate or cross-domain (see the `_outcome_donut` comment: by_outcome's event count vs the evidence chain's actor count). This prevents the hallucination pattern of "this number is near that claim's number so I'll cite it" — the citation is a substring match on the raw claim text, not a semantic similarity.

**Determinism.** No LLM, no network call, no random seed, no `datetime.now()`. The same `result.events` dict always produces the same blocks in the same order with the same chart type. The sort in `_top_events` and `_top_errors` uses Python's stable sort on a deterministic key (count), so equal-count ties break by original order (which is itself deterministic from the evidence agent's aggregation). This is important for the investigation's reproducibility guarantee (same query + same KG → same report).

**The `bool` guard in `_num()`.** A subtle but critical correctness fix: Python's `isinstance(True, int)` returns `True`, meaning a boolean field value would silently become `1` or `0` and inflate/deflate counts. The explicit `isinstance(v, bool): return None` guard at the top of `_num()` closes this class of corruption. The identical guard appears in `kpis.py`, establishing a consistent defensive pattern across the block builders.

**Highlight encoding for the bad version.** The `_version_cohort` builder computes the worst version by a two-key ranking (`failure_pct` then raw failures) and passes it to `encoding.highlight`. This is not cosmetic — it tells the frontend exactly which bar to call out, derived from grounded data rather than a UI heuristic or LLM annotation. A "95.7% of 188 events" finding is not stated once in prose and forgotten; it is wired into the chart's visual encoding so the analyst cannot miss it.

**`viz_select.py` integration keeps the frontend honest.** `pick_viz` filters both the primary chart type and all alternatives through the `RENDERABLE_CHARTS` frozenset before returning. This means `impact.py` can never emit a `chart.type` the frontend has no renderer for, which would produce a silent blank panel. The alternative menu is similarly filtered, so the chart-switcher dropdown in `ChartBlock.js` only offers charts the UI can actually draw.

---

## Website angle

- **"Four grounded views of every incident's blast radius — version cohort, outcome split, top events, top errors — all drawn from evidence, none invented."** The proof point: every chart bar traces to a specific field of the investigation's measured event data; charts with no data are suppressed rather than rendered empty.

- **"The bad version is highlighted automatically."** The system ranks release versions by failure rate (not just raw count), flags the worst one in the chart encoding, and — when the figure appears verbatim in an evidence claim — attaches a citation footnote. No analyst has to manually correlate a version string to a failure spike across tools.

- **"Deterministic charts, not AI-generated dashboards."** The impact section is fully reproducible: same investigation data always yields the same charts in the same order with the same numeric values. There is no LLM involved in deciding what to draw or what numbers to use — the charts are a direct visual projection of the measured evidence.
