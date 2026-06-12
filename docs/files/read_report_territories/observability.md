# observability.py — Grounded symptom/telemetry panel builder for the R12 report

**`brain/read/report/territories/observability.py` · Read Path → R12 Report Composer → Territories · ~317 lines · system python3 (brain pipeline, read path — pure read, never writes)**

---

## What it is

`observability.py` is the "Symptom / telemetry" territory panel builder for the R12 Report Composer. When an investigation finds that Datadog or Sentry are in scope, this module builds a self-contained panel of up to three charts — a failure-volume time-series annotated with deploy markers, a top-errors horizontal bar, and a per-release failure-rate cohort bar — drawing every data point exclusively from `result.events`. It is the visual bridge between the investigation's raw event intelligence and the PM-readable report: it turns the structured output of `events.intelligent_scan` into a concrete "what broke, when, and which release is at fault" picture. Crucially, the module enforces the O1 honesty gate throughout — it would rather emit a written explanation of a missing chart than fabricate a trend from insufficient data.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections()` as part of the `territory_specs` dispatch table. The section builder gates this territory on `_scoped(plan.get("error_tools"))` (i.e., at least one of Datadog/Sentry must appear in `integration_plan.error_tools ∩ ctx.scoped_tools`). The entry point is `build(result, ctx)`.

**Calls into:**
- `brain/read/report/contract.py` — `safe()`, `_clean()`, `block()`, `chart_block()` (all pure dict helpers; no LLM, no I/O).
- `brain/read/report/viz_select.py` — `pick_viz()` (deterministic chart type selection based on data shape, intent, and territory).

**Upstream data sources:**
- `result["events"]` — output of the evidence/event intelligence stage (`brain/read/events.py` + `brain/read/evidence_tools.py`); specifically `sample_failures`, `top_errors`, `version_breakdown`.
- `result["evidence_chain"]` — the list of NLI-verified cited claims from R10 synthesis; used for grounded citation matching.
- `result["integration_plan"]` — the plan dict with `error_tools`, `change_tools`; provides the gate condition and the list of error tools that might extend beyond the canonical `{datadog, sentry}` floor.
- `ctx["deploy_markers"]` — computed by `composer.py`'s `_deploy_markers()` from the investigation's timeline events attributed to `change_tools`; rides along as annotation overlays on the time-series x-axis.
- `ctx["scoped_tools"]` — the set of integrations that actually contributed data; gates whether this territory fires at all.

**Output shape:** a panel dict `{"title": "Symptom / telemetry", "blocks": [...], "territory": "observability"}` (or `None` when gated out or no grounded data exists). `sections.py`'s `_territory_blocks()` unwraps this panel wrapper to extract the inner `blocks` list and assigns section id `territory-observability` at disclosure layer 2 (collapsed accordion) with provenance from `error_tools ∩ scoped`.

**Downstream:** the `ReportSpec` produced by `composer.compose()` flows to the frontend's `CaseReport.js` dynamic renderer, which renders the `territory-observability` section with its chart blocks.

---

## Code walkthrough

### Module-level constants

```python
_ERROR_TOOLS = ("datadog", "sentry")
_MIN_BUCKETS = 3
```

`_ERROR_TOOLS` is the canonical floor set for gating. Even if `integration_plan.error_tools` is missing or empty, the panel still gates correctly against these two integrations. `_MIN_BUCKETS = 3` is the O1 honesty threshold: fewer than 3 distinct day-buckets from `sample_failures` is not enough to draw a meaningful time-series trend, so the panel omits the chart and states why in prose instead.

---

### `_num(v)`

```python
def _num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None
```

Bool-safe numeric coercion. Returns the value if it is an `int` or `float`, `None` otherwise. Booleans are explicitly rejected first (Python's `bool` subclasses `int`, so without this guard `True` would pass as `1` and `False` as `0`, silently corrupting counts). Used throughout to validate chart data values — any non-numeric field from the events dict is treated as absent rather than zero, keeping the O1 honesty contract.

---

### `_cite_for_number(result, *numbers)`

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

Grounded citation lookup. Walks `result["evidence_chain"]` (the list of NLI-verified claim dicts, each with a `cite` label like "E4" or "E5" and a `claim` string) and returns the `cite` of the first entry whose `claim` string contains ALL of the stringified numbers as literal substrings.

This is the hallucination firewall at the chart level: a citation is attached to a data point ONLY when the exact number appears verbatim in a verified claim from the investigation's evidence chain. The top-errors block calls this with the leading error count; the cohort block calls it with the worst cohort's `failure_pct` AND its `total`. If neither match, the chart renders without a citation rather than guessing one.

---

### `_day_bucket(iso)`

```python
def _day_bucket(iso):
    if not iso or not isinstance(iso, str):
        return None
    s = iso.strip()
    if len(s) < 10:
        return None
    day = s[:10]
    if day[4] != "-" or day[7] != "-":
        return None
    if not (day[:4].isdigit() and day[5:7].isdigit() and day[8:10].isdigit()):
        return None
    return day
```

Pure string-slice day-key extractor. Takes any ISO-8601-ish timestamp and returns its `YYYY-MM-DD` prefix, or `None` if the value doesn't look like a date. Deliberately avoids `datetime.fromisoformat()` — all that's needed is a stable grouping key, and avoiding the parser eliminates timezone handling surprises and exceptions. The shape check (hyphens at positions 4 and 7, digits elsewhere) is cheap and reliable. A `None` return means the timestamp is not bucketable and is silently dropped from the trend; this is what keeps `_MIN_BUCKETS` an honest gate.

---

### `_failure_buckets(events)`

```python
def _failure_buckets(events):
    counts = {}
    for s in contract.safe(events.get("sample_failures")):
        if not isinstance(s, dict):
            continue
        day = _day_bucket(s.get("time"))
        if day is None:
            continue
        counts[day] = counts.get(day, 0) + 1
    return [{"t": d, "value": counts[d]} for d in sorted(counts)]
```

Groups `events["sample_failures"]` into `[{"t": "YYYY-MM-DD", "value": int}]` ordered by day. Each sampled failure event that carries a valid timestamp contributes to its day bucket; events without a bucketable timestamp are skipped. The sorted output is deterministic. The resulting list is the raw data for the time-series chart AND the authoritative `len()` that drives the `_MIN_BUCKETS` gate — so the gate is computed from exactly the same data that would populate the chart.

---

### `_time_series_block(events, ctx)`

```python
def _time_series_block(events, ctx):
    buckets = _failure_buckets(events)
    if len(buckets) < _MIN_BUCKETS:
        return None
    annotations = []
    for m in contract.safe((ctx or {}).get("deploy_markers")):
        if not isinstance(m, dict):
            continue
        at = m.get("at")
        if not at:
            continue
        annotations.append({"at": at, "label": contract._clean(m.get("label")) or "deploy"})
    primary, alts = pick_viz(
        "[time,value]", "trend", "observability",
        n_series=1, cardinality=len(buckets),
    )
    if primary is None:
        return None
    return contract.chart_block(
        "obs-failure-trend",
        type=primary,
        alternatives=alts,
        data_shape="[time,value]",
        title="Failure volume over time",
        reason="Sampled checkout failures bucketed by day, with deploy markers overlaid.",
        data={"series": buckets},
        encoding={"x": "t", "y": "value", "color": None, "annotations": annotations},
        territory="observability",
        layer=2,
    )
```

Builds the annotated failure-volume line chart. First applies the O1 gate (`len(buckets) < _MIN_BUCKETS → return None`). Then extracts deploy markers from `ctx["deploy_markers"]` — these are timeline events sourced from the investigation's change tools (GitHub, Linear, etc.) and land on the chart as vertical annotation overlays on the time axis, directly linking the symptom curve to the change that may have caused it. Labels are run through `contract._clean()` to strip any leaked markdown.

`pick_viz` is called with `data_shape="[time,value]"`, `intent="trend"`, `territory="observability"`. Per `viz_select.py`'s decision order, the `observability + trend` combination triggers a territory override that forces `primary = "annotated_line"` (the one chart type that natively supports marker overlays). Alternatives from the `[time,value]` shape chart come back as `["line", "area", "step", "column"]`. If `pick_viz` returns `None` (unknown shape), the block is suppressed rather than emitting a chart with no type.

The returned `chart_block` carries `encoding.annotations` (the deploy marker list) so the frontend knows to render the overlays.

---

### `_top_errors_block(events, result=None)`

```python
def _top_errors_block(events, result=None):
    rows = []
    for e in contract.safe(events.get("top_errors")):
        if not isinstance(e, dict):
            continue
        msg = contract._clean(e.get("message"))
        cnt = _num(e.get("count"))
        if not msg or cnt is None or cnt <= 0:
            continue
        rows.append({"label": msg, "value": cnt})
    if not rows:
        return None
    primary, alts = pick_viz(
        "[entity,value]", "ranking", "observability",
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None
    cite = _cite_for_number(result or {}, rows[0]["value"]) if rows else None
    return contract.chart_block(
        "obs-top-errors",
        type=primary,
        alternatives=alts,
        data_shape="[entity,value]",
        title="Top errors",
        reason="The error messages that occurred most often across the analyzed events.",
        data={"rows": rows},
        encoding={"x": "value", "y": "label", "color": None},
        territory="observability",
        citations=[cite] if cite else None,
        layer=2,
    )
```

Builds the top-errors horizontal bar. Reads `events["top_errors"]` (list of `{message, count}` dicts produced by `evidence_tools`), filters to rows with a real positive count and non-empty message, and strips markdown from error message strings via `_clean()`. The `[entity,value]` shape with `"ranking"` intent maps to `"bar"` (horizontal bar) as the primary type via `pick_viz`'s decision matrix, with alternatives `["lollipop", "treemap", "table"]`.

Citation: calls `_cite_for_number` with the top row's count. The comment names the concrete example: top error count 62 → "E5". If the exact figure appears verbatim in a verified claim, that citation label is attached to the chart block; otherwise `citations` is omitted.

---

### `_cohort_block(events, result=None)`

```python
def _cohort_block(events, result=None):
    rows = []
    for v in contract.safe(events.get("version_breakdown")):
        if not isinstance(v, dict):
            continue
        ver = contract._clean(v.get("version"))
        pct = _num(v.get("failure_pct"))
        if not ver or pct is None:
            continue
        row = {
            "version": ver,
            "failure_pct": pct,
            "failures": _num(v.get("failure")),
            "total": _num(v.get("total")),
            "classified_total": _num(v.get("classified_total")),
        }
        rows.append(row)
    if not rows:
        return None
    primary, alts = pick_viz(
        "[version,outcome,count]", "comparison", "observability",
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None
    cite = None
    worst = max(rows, key=lambda r: (r["failure_pct"] if r["failure_pct"] is not None else -1.0))
    if worst.get("failure_pct"):
        cite = _cite_for_number(result or {}, worst.get("failure_pct"), worst.get("total"))
    return contract.chart_block(
        "obs-version-cohort",
        type=primary,
        alternatives=alts,
        data_shape="[version,outcome,count]",
        title="Failure rate by release",
        reason="Failure percentage split by version cohort isolates the regressing release.",
        data={"rows": rows},
        encoding={"x": "version", "y": "failure_pct", "color": "version"},
        territory="observability",
        citations=[cite] if cite else None,
        layer=2,
    )
```

Builds the per-version failure rate cohort bar. Reads `events["version_breakdown"]` — each row contains `version`, `failure_pct`, `failure`, `total`, `classified_total`. Only rows with a valid version label AND a numeric `failure_pct` are kept; the supporting `failure` and `total` counts ride along in `data.rows` so the percentage is auditable (not floating). The `[version,outcome,count]` shape with `"comparison"` intent maps to `"grouped_bar"` as primary via `pick_viz`.

Citation logic: identifies the worst cohort (highest `failure_pct`) via `max()`, then calls `_cite_for_number` with BOTH its `failure_pct` AND its `total`. The comment gives the canonical example: "95.7% of 188" matching the evidence claim → "E4". Both numbers must appear verbatim in the same claim — a single number match could be coincidental; requiring both the percentage and the denominator ensures the citation is genuinely tied to this specific cohort finding.

---

### `build(result, ctx)` — the public entry point

```python
def build(result, ctx):
    result = result or {}
    ctx = ctx or {}
    scoped = ctx.get("scoped_tools") or set()

    plan = result.get("integration_plan") or {}
    error_tools = set(contract.safe(plan.get("error_tools"))) | set(_ERROR_TOOLS)
    if not (error_tools & set(scoped)):
        return None

    events = result.get("events") or {}
    blocks = []

    ts = _time_series_block(events, ctx)
    if ts is not None:
        blocks.append(ts)

    te = _top_errors_block(events, result)
    if te is not None:
        blocks.append(te)

    co = _cohort_block(events, result)
    if co is not None:
        blocks.append(co)

    if ts is None and blocks:
        n = len(_failure_buckets(events))
        blocks.append(contract.block(
            "obs-no-timeseries", "prose",
            title="No reliable time-series",
            reason="Honest gap note — the sampled failures lack enough timestamps to chart over time.",
            text=(
                f"A failure-volume trend was not drawn: only {n} day(s) of sampled "
                f"failures carry a timestamp, below the {_MIN_BUCKETS} needed to chart "
                "a reliable series. Top errors and the per-release failure rate below "
                "are shown instead."
            ),
            layer=2,
        ))

    if not blocks:
        return None

    return {
        "title": "Symptom / telemetry",
        "blocks": blocks,
        "territory": "observability",
    }
```

The gating and assembly logic:

**Gate:** unions `integration_plan.error_tools` (the plan's declared list, which may include integrations beyond Datadog and Sentry) with the module-level `_ERROR_TOOLS` canonical floor. Then checks whether this combined error-tool set intersects `ctx["scoped_tools"]`. If no error tool is in scope, returns `None` immediately and the territory section is suppressed entirely.

**Assembly order:** time-series → top errors → version cohort. Each sub-builder returns `None` if it cannot ground a chart, and `None` results are silently skipped.

**O1 honesty note:** after assembly, if the time-series block was suppressed (`ts is None`) but at least one other block succeeded, a `"prose"` block is appended with an explicit human-readable explanation: it cites the exact number of day-buckets found (`n`) and the threshold (`_MIN_BUCKETS = 3`). The message is templated from real data, not a generic disclaimer. This note is only emitted when there IS other grounded content to anchor it — if there are no blocks at all, the function returns `None` (the section disappears entirely rather than showing just a caveat).

**Return shape:** `{"title": "Symptom / telemetry", "blocks": [...], "territory": "observability"}`. This panel dict is unwrapped by `sections.py`'s `_territory_blocks()` to extract the inner blocks list.

---

## Data in → Data out

### Inputs

| Source | Field | How used |
|--------|-------|----------|
| `result["events"]["sample_failures"]` | `[{time, ...}]` | Day-bucketed into time-series; bucket count gates the trend chart |
| `result["events"]["top_errors"]` | `[{message, count}]` | Filtered and rendered as horizontal bar |
| `result["events"]["version_breakdown"]` | `[{version, failure_pct, failure, total, classified_total}]` | Rendered as cohort bar; worst cohort cited |
| `result["evidence_chain"]` | `[{cite, claim, ...}]` | Verbatim-number search for grounded chart citations |
| `result["integration_plan"]["error_tools"]` | `[str]` | Extends the gate set beyond the canonical floor |
| `ctx["scoped_tools"]` | `set(str)` | Gate: intersection with error_tools must be non-empty |
| `ctx["deploy_markers"]` | `[{at, label}]` | Annotation overlays on the time-series x-axis |

### Outputs

Panel dict (or `None`):
```python
{
    "title": "Symptom / telemetry",
    "territory": "observability",
    "blocks": [
        # chart block — obs-failure-trend (annotated_line, [time,value], deploy annotations)
        # chart block — obs-top-errors (bar/h-bar, [entity,value], optional citation)
        # chart block — obs-version-cohort (grouped_bar, [version,outcome,count], optional citation)
        # prose block — obs-no-timeseries (only when ts=None and other blocks present)
    ]
}
```

Each chart block shape (via `contract.chart_block`):
```python
{
    "id": "obs-failure-trend" | "obs-top-errors" | "obs-version-cohort",
    "kind": "chart",
    "title": str,
    "reason": str,
    "citations": [str] | [],
    "layer": 2,
    "chart": {
        "type": str,           # e.g. "annotated_line", "bar", "grouped_bar"
        "alternatives": [str], # interchangeable chart types from viz_select
        "data_shape": str,
        "data": {...},         # series/rows
        "encoding": {...},     # x/y/color/annotations
        "territory": "observability",
    }
}
```

---

## The moat

**Grounding at the chart level, not just the text level.** Most reporting tools show charts from raw event streams. This module builds charts only from data that has already survived the entire investigation pipeline — dedup → KG traversal → jury scoring → intelligent topic-scoped scan → classification — and attaches citations to individual chart data points only when the exact number appears verbatim in an NLI-verified claim from the evidence chain. A competitor showing a "top errors" bar has no way to say "this count of 62 is directly referenced in verified source E5"; Atmos can.

**The O1 honesty gate prevents fabricated trends.** The `_MIN_BUCKETS = 3` check is a meaningful epistemic guard: a single day of failures is not a trend, two days is ambiguous directionality. Rather than drawing a two-point line that implies movement, the module omits the chart and emits a specific, data-grounded explanation ("only 1 day of sampled failures carry a timestamp"). A reader cannot mistake a data gap for a stable baseline.

**Deploy marker correlation is automatic and cross-tool.** The time-series annotations come from `ctx["deploy_markers"]`, which `composer.py` derives from any `change_tools` timeline events in the investigation scope — GitHub pushes, Linear deployments, etc. The correlation between a code change and a failure spike is shown visually without the analyst manually overlaying two dashboards. This cross-tool linking is the direct payoff of the two-layer KG (change events and error events share the same investigation timeline because they resolved to the same entities in the KG).

**Version cohort citation requires two-number verbatim match.** Requiring both `failure_pct` AND `total` to appear in the same claim is a deliberate precision gate. It prevents the citation from accidentally attaching to a claim that happens to mention the same failure percentage in a different context (e.g., a global rate vs. a per-version rate). The frontend can display "95.7% of 188 → E4" as a first-class citation rather than a decorative footnote.

**Zero LLM, zero randomness.** The entire module is pure Python — no model calls, no network, no `random`. Given the same `result` dict, it produces byte-identical output every time. This matters for the UI: a PM refreshing the report or a test harness running the composer twice will see the same sections, the same chart types, the same citations. Non-determinism in chart rendering would erode trust faster than any single wrong number.

**Cost principle enforced by design.** The evidence data (`events.top_errors`, `events.version_breakdown`, `events.sample_failures`) was computed once by the evidence analyst layer using receipt-carrying SQL tools with declared filter recipes. This territory builder pays zero marginal cost — it reads pre-aggregated dicts, runs pure Python grouping and sorting, and delegates chart-type selection to a lookup table. The expensive work (KG traversal, jury scoring, event classification) happened upstream; the report builder reuses it.

---

## Website angle

- **"Your monitoring data, explained in context"** — Atmos surfaces the exact error messages and per-release failure rates from Datadog and Sentry inside the investigation answer, with citations tracing each figure to a specific verified claim — not a separate dashboard tab, but a grounded panel inside the causal case file.

- **"Charts that admit when data is thin"** — The observability panel enforces a minimum-bucket honesty gate: if sampled failures don't span at least 3 days, no trend line is drawn — instead the report says exactly why, and shows the error breakdown and version cohort it can ground instead. A tool that never fabricates a trend is a tool a PM can trust in a post-mortem.

- **"Deploy markers auto-overlaid from your change tools"** — Code pushes and deploys from GitHub or Linear appear as annotation overlays on the failure-volume time-series automatically, because the same investigation that found the errors also traversed the KG to find the correlated deployments. No manual dashboard alignment required.
