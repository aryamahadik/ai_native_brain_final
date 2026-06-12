# timeline.py — Grounded incident timeline block builder

**Location:** `brain/read/report/blocks/timeline.py` · **Subsystem:** Read Path · Report Composer · Block Builders · ~276 lines · **Process:** system python3 (read path, spawned by `/api/investigate` SSE endpoint)

---

## What it is

`timeline.py` is the builder that converts the investigation's raw list of timed evidence events into two structured output blocks: a `timeline_events` block (an ordered, pivot-annotated event list) and a companion `timeline_chart` block (a cumulative annotated line chart). It is entirely grounded — every event row, pivot label, and chart data point traces back to a real field of the `result` object assembled by the RJR pipeline. The module enforces a hard gate: if fewer than two parseable timed events exist, it returns `None` and no timeline section is emitted, rather than rendering a sparse or fabricated view.

---

## Where it sits

**Upstream (callers):**
- `brain/read/report/sections.py` — imports `build` and calls it with `(result, ctx)` inside `build_sections()`; the returned `[timeline_block, chart_block]` list is wrapped into a `section(id="timeline", kind="timeline", layer=2)` and placed fifth in the fixed section order after `kpis` and before `causal`.
- `brain/read/report/composer.py` — builds `ctx` (including `deploy_markers`) and drives `build_sections`.

**Inputs from `result` (written by `brain/read/investigate_all.py`):**
- `result["timeline"]` — list of timed event dicts, each with `ref`, `time`, `source`, `label`, `id`; sourced from `pack.get("timeline")` which is the evidence pack assembled at R8. The contract timeline rows are built by `casefile.contract_timeline_rows` from cited F-refs.
- `result["integration_plan"]` — produced by `brain/read/integration_plan.py`; its `change_tools` (e.g. `["github"]`) and `error_tools` (e.g. `["datadog", "sentry"]`) fields drive the two non-trivial pivot lookups.
- `result["events"]["sample_failures"]` — a list of failure-event dicts each carrying an `id` field; used as the primary grounding for the IMPACT pivot.
- `result["confidence"]` and `result["grounding"]` — forwarded into the block's confidence field via `conf_from_result`.

**Inputs from `ctx` (built by `composer.py`):**
- `ctx["deploy_markers"]` — list of `{at, label}` dicts extracted from change-tool timeline events by `actions.build_actions`; these become the chart's annotation overlays.

**Downstream (consumers):**
- `brain/read/report/sections.py` — wraps the two blocks into the `timeline` section dict.
- `brain/read/report/composer.py` — emits the section as part of the final `ReportSpec` JSON.
- **`/api/investigate`** SSE endpoint in `server.py` — streams the composed report to the frontend.
- **`frontend/components/report/blocks/TimelineBlock.js`** — renders the `timeline_events` block: pivot-highlighted rows with integration-colored dots, date-first timestamps, citation chips, collapsible "Show all N events" toggle capped at 9 by default.
- **`frontend/components/report/charts/`** and `ChartBlock.js` — render the `timeline_chart` block as an annotated line with deploy-marker overlays.

**Sibling imports:**
- `brain/read/report/contract.py` — `block`, `chart_block`, `conf_from_result`, `fmt_dt`, `safe`.
- `brain/read/report/viz_select.py` — `pick_viz`.

---

## Code walkthrough

### Module docstring (lines 1–25)

The docstring is load-bearing specification, not just commentary. It names the three grounded narrative anchors the module is contracted to surface:

- **FIRST SIGNAL** — the earliest timed event in the sorted list.
- **CHANGE/DEPLOY** — the first timed event whose integration belongs to `integration_plan.change_tools`.
- **IMPACT** — the first observed failure event, resolved by two cascading strategies (known failure id first, then error/monitoring tool origin).

It also declares the gate (`≥2 timed events, else None`) and the "NEVER invents" invariant explicitly.

---

### `_integration_of(source)` (lines 35–39)

```python
def _integration_of(source):
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()
```

A pure string utility. Timeline events carry `source` in `"integration/stream"` format (e.g. `"github/commits"`). This function strips the stream half to yield just the integration name used for matching against `change_tools` and `error_tools`. Handles `None`, non-string, and missing-slash cases defensively (always returns `""`).

---

### `_sort_key(iso)` (lines 43–64)

```python
def _sort_key(iso):
    ...
    return (0, parser(norm).isoformat())
    ...
    return (1, s)  # unparseable strings sort last, deterministically
```

A total-order sort key over ISO8601 strings that never raises. Returns a tuple `(tier, canonical_string)`:
- **Tier 0**: parseable timestamps, normalized to `.isoformat()` so the lexicographic sort is equivalent to chronological sort.
- **Tier 1**: anything unparseable falls back to its raw string form, sorted after all real timestamps.

The normalization pipeline handles four formats in order:
1. `datetime.fromisoformat` (after replacing `Z→+00:00` and `T→space`)
2. `%Y-%m-%d %H:%M:%S`
3. `%Y-%m-%d %H:%M`
4. `%Y-%m-%d`

The function also handles `datetime` and `date` objects passed directly (from cases where upstream already parsed the timestamp). This is what makes the `sorted(timed, key=lambda e: _sort_key(e.get("time")))` call at line 94 deterministic even over heterogeneous timestamp formats from 18 different integrations.

---

### `build(result, ctx)` (lines 67–275) — the main entry point

**Signature:** `build(result, ctx) -> [timeline_block, chart_block] | None`

The entire function is one linear grounding pass. Every output value is derived from a real field of `result` or `ctx`.

#### Step 1 — Filter timed events (lines 73–87)

```python
raw_timeline = safe(result.get("timeline"))
timed = []
for e in raw_timeline:
    if not isinstance(e, dict):
        continue
    t = e.get("time")
    if t is None or (isinstance(t, str) and not t.strip()):
        continue
    timed.append(e)
```

The raw timeline list can contain entity/agent-found rows that are real but carry `time=None`. These are deliberately excluded here because they cannot be placed on a time axis. Only events with a non-empty `time` field survive. `safe()` from `contract.py` handles the case where `result["timeline"]` is `None`, returning `[]`.

#### Step 2 — Gate (line 89–91)

```python
if len(timed) < 2:
    return None
```

Hard gate: a single event cannot form a timeline. Returns `None` and the section composer in `sections.py` drops the entire section. This is the O1 "no data → no section" rule enforced at the builder level.

#### Step 3 — Sort oldest to newest (line 93–94)

```python
timed_sorted = sorted(timed, key=lambda e: _sort_key(e.get("time")))
```

Deterministic chronological order via `_sort_key`. Cross-integration timestamps in different formats all sort correctly.

#### Step 4 — Extract grounded pivots (lines 96–131)

```python
plan = result.get("integration_plan") or {}
change_tools = set(safe(plan.get("change_tools")))
error_tools = set(safe(plan.get("error_tools")))

failure_ids = {
    s.get("id")
    for s in safe(events.get("sample_failures"))
    if isinstance(s, dict) and s.get("id")
}
```

Three pivots are resolved, each strictly from `result`:

**FIRST SIGNAL** (line 110):
```python
first_signal_id = timed_sorted[0].get("id")
```
Trivially the first event after sorting. Always present when `len(timed) >= 2`.

**CHANGE/DEPLOY** (lines 112–118):
```python
if change_tools:
    for e in timed_sorted:
        if _integration_of(e.get("source")) in change_tools:
            change_pivot_id = e.get("id")
            break
```
The first timed event from a change tool (e.g. `github`, `linear`). `change_tools` comes from `integration_plan.py` which classifies integrations into `_CHANGES` vs `_ERRORS` vs `_TELEMETRY` sets. If no change tool appears in the timeline, `change_pivot_id` remains `None` and no DEPLOY pivot is emitted.

**IMPACT** (lines 121–131):
```python
if failure_ids:
    for e in timed_sorted:
        if e.get("id") in failure_ids:
            impact_pivot_id = e.get("id")
            break
if impact_pivot_id is None and error_tools:
    for e in timed_sorted:
        if _integration_of(e.get("source")) in error_tools:
            impact_pivot_id = e.get("id")
            break
```
Two-tier cascade: (1) strongest grounding — the timeline row's `id` matches a known failure in `events.sample_failures` (actual observed failure events from the evidence scan); (2) fallback — the first row from an error/monitoring tool (`datadog`, `sentry`). The fallback is weaker but still grounded in integration classification, not keyword matching.

#### Step 5 — Multi-role pivot map (lines 133–147)

```python
pivot_roles = {}
for pid, role in (
    (first_signal_id, "first_signal"),
    (change_pivot_id, "change"),
    (impact_pivot_id, "impact"),
):
    if pid is None:
        continue
    pivot_roles.setdefault(pid, [])
    if role not in pivot_roles[pid]:
        pivot_roles[pid].append(role)
```

One event can play multiple roles simultaneously: e.g. if the earliest event is also from a change tool, it gets both `"first_signal"` and `"change"` in its `pivot_roles` list. A plain `id -> single-role` dict would silently drop FIRST SIGNAL for such events; the list-valued map preserves all roles. The comment at line 134 explicitly documents this design decision.

#### Step 6 — Build event rows (lines 149–172)

```python
for e in timed_sorted:
    eid = e.get("id")
    ...
    events_out.append({
        "id": eid,
        "time": e.get("time"),
        "date_label": fmt_dt(e.get("time")),
        "source": source,
        "label": e.get("label"),
        "ref": ref,
        "integration": _integration_of(source),
        "is_pivot": bool(roles),
        "pivot": roles[0] if roles else None,
        "pivot_roles": roles,
    })
    if ref and ref not in seen_cites:
        seen_cites.add(ref)
        citations.append(str(ref))
```

Each output row carries the original `time` (for chart use) plus the human-readable `date_label` from `fmt_dt` (which formats as `"May 22, 2026 · 14:32"` per D2, omitting the clock when all time components are zero). Only real `F#`/`E#` refs become citations, deduplicated. `pivot` is the primary role (the first assigned); `pivot_roles` carries all roles so the frontend can render compound labels.

#### Step 7 — Deploy markers from ctx (lines 177–185)

```python
deploy_markers = []
for m in safe(ctx.get("deploy_markers")):
    ...
    deploy_markers.append({"at": at, "label": m.get("label")})
```

`ctx.deploy_markers` was already computed by `actions.build_actions` from the same change-tool timeline events. These pass through as chart annotations: vertical marker lines that overlay the cumulative event curve on the rendered chart.

#### Step 8 — Pivots summary (lines 187–206)

```python
_by_id = {ev["id"]: ev for ev in events_out}
pivots_summary = []
for pid, role in (
    (first_signal_id, "first_signal"),
    (change_pivot_id, "change"),
    (impact_pivot_id, "impact"),
):
    if pid is None:
        continue
    ev = _by_id.get(pid, {})
    pivots_summary.append({
        "kind": role,
        "id": pid,
        "ref": ev.get("ref"),
        "source": ev.get("source"),
        "date_label": ev.get("date_label", ""),
    })
```

A compact summary of the three pivots in canonical order for the block consumer. One entry per ROLE (not per event), so a dual-role event generates two summary rows — making FIRST SIGNAL always visible even when it coincides with a DEPLOY event.

#### Step 9 — Assemble the `timeline_block` (lines 208–225)

```python
timeline_block = block(
    "timeline_events",
    "timeline",
    title="Incident timeline",
    reason="The timed signals across tools, oldest to newest, "
           "pivoting on first signal, the deploy, and first impact.",
    citations=citations,
    confidence=conf,
    layer=1,
    events=events_out,
    pivots=pivots_summary,
    annotations=deploy_markers,
    data_shape="[time,value]",
    span={"from": span_first, "to": span_last, "count": len(events_out)},
)
```

Uses `contract.block()` which applies the shared markdown sanitizer (`casefile.strip_md`) to `title` and `reason`, coerces citations to strings, and merges the kind-specific payload (`events`, `pivots`, `annotations`, `span`) as top-level keys. `layer=1` here is the within-block layer; the section itself is rendered as `layer=2` (collapsed accordion in the disclosure contract).

#### Step 10 — Chart via `pick_viz` and companion series (lines 227–275)

```python
primary, alts = pick_viz(
    "[time,value]", "neutral", "context",
    n_series=1, cardinality=len(events_out),
)
if not primary:
    primary, alts = "annotated_line", ["line", "area", "step", "column"]
```

`pick_viz` is called with `data_shape="[time,value]"`, `intent="neutral"`, `territory="context"`. The territory `"context"` has no override in `TERRITORY_OVERRIDES`, and `"neutral"` has no entry in `DECISION_MATRIX` for `[time,value]`, so it falls through to the shape default: `"line"`. The explicit fallback at line 234 catches the `pick_viz` unknown-shape `(None, [])` path.

The chart series is a running cumulative count:
```python
series = []
for i, ev in enumerate(events_out, start=1):
    series.append({
        "time": ev["time"],
        "value": i,          # cumulative observed-event count (1-indexed, grounded)
        "label": ev["label"],
        "source": ev["source"],
        "ref": ev["ref"],
        "is_pivot": ev["is_pivot"],
        "pivot": ev["pivot"],
        "pivot_roles": ev["pivot_roles"],
    })
```

The `value` is the 1-indexed running count of real timeline rows — never a fabricated metric. The encoding carries `x="time"`, `y="value"`, `color="source"`, and `annotations=deploy_markers` so the frontend's annotated-line renderer overlays vertical deploy lines on the cumulative curve.

The final `chart_block` is assembled via `contract.chart_block()` and the function returns `[timeline_block, chart]`.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Notes |
|---|---|---|---|
| `result["timeline"]` | list of event dicts | `[{ref, time, source, label, id}]` | Events with `time=None` are silently excluded |
| `result["integration_plan"]["change_tools"]` | list of str | e.g. `["github"]` | Drives CHANGE/DEPLOY pivot lookup |
| `result["integration_plan"]["error_tools"]` | list of str | e.g. `["datadog", "sentry"]` | Drives IMPACT fallback pivot |
| `result["events"]["sample_failures"]` | list of dicts | each has `id` | Primary IMPACT grounding (strongest) |
| `result["confidence"]` | str | `high\|medium\|low\|none` | Forwarded to block confidence |
| `result["grounding"]` | dict | `{pass_rate, checked, entailed}` | Forwarded to block confidence |
| `ctx["deploy_markers"]` | list of dicts | `[{at: ISO, label: str}]` | Chart annotation overlays; can be `[]` |

### Outputs

**`timeline_block`** (kind `"timeline_events"`)
```
{
  id: "timeline_events",
  kind: "timeline",
  title: "Incident timeline",
  reason: str,
  citations: [str],            # F#/E# refs only, deduped
  confidence: {level, score, why},
  layer: 1,
  events: [{
    id, time, date_label,      # date_label = "May 22, 2026 · 14:32"
    source, label, ref,
    integration,               # head of source string
    is_pivot: bool,
    pivot: "first_signal"|"change"|"impact"|null,
    pivot_roles: [str],        # can hold multiple roles
  }],                          # sorted oldest→newest
  pivots: [{kind, id, ref, source, date_label}],   # one entry per ROLE
  annotations: [{at, label}],  # deploy markers
  data_shape: "[time,value]",
  span: {from, to, count},
}
```

**`chart_block`** (kind `"chart"`)
```
{
  id: "timeline_chart",
  kind: "chart",
  title: "Event volume over time",
  chart: {
    type: "line" (or "annotated_line" if pick_viz overrides),
    alternatives: ["area", "step", "column", ...],
    data_shape: "[time,value]",
    data: {
      series: [{time, value (cumulative int), label, source, ref,
                is_pivot, pivot, pivot_roles}],
      y_label: "Observed events (cumulative)",
    },
    encoding: {x: "time", y: "value", color: "source",
               annotations: [{at, label}]},
    territory: null,
  },
  ...
}
```

**Return value:** `[timeline_block, chart_block]` or `None` (gate fires when `len(timed) < 2`).

The section in `sections.py` wraps these into `section(id="timeline", layer=2)`, placing the timeline in the collapsed-accordion disclosure tier.

---

## The moat

**Grounding-first, never invents.** Every element of the timeline — each event row, each pivot, each chart point — traces to a real field of `result`. The three pivot labels (FIRST SIGNAL / DEPLOY / IMPACT) are not heuristic guesses or LLM outputs: each is resolved from the investigation's own data using a strict priority cascade. If a pivot cannot be grounded (no change-tool event in the timeline, no known failure ids), it is silently omitted, not approximated. The chart's y-axis is the running count of real timeline rows, not a fabricated metric. This means the rendered timeline is auditable end-to-end.

**Multi-role pivot map prevents silent data loss.** A plain `id → single-role` dict would silently drop FIRST SIGNAL for any event that is simultaneously the earliest event and the first deploy. The list-valued `pivot_roles` map means an analyst reading the rendered timeline sees all three narrative anchors even when two or more coincide on a single event. This is a subtle but consequential correctness property.

**Cross-integration timeline without hallucination.** All 18 integrations emit timestamps in different formats (`Z`-suffixed UTC, date-only, full ISO with offset, space-separated). `_sort_key` normalizes all of them into a total order without raising, ensuring a GitHub commit, a Stripe charge, and a Sentry error surface on the same chronological spine regardless of their source format. The fallback `(1, s)` for unparseable strings guarantees deterministic sort order even over malformed data.

**Separation of classification from rendering.** Which events are change events or error events is decided entirely by `integration_plan.py`'s static classification tables (`_CHANGES`, `_ERRORS`) — derived from the query's own scope, not from keyword-matching event labels. The timeline builder is a pure consumer of those decisions; it does not re-derive them. This prevents label-chasing bugs (e.g. an event labeled "deploy" from a non-change tool accidentally becoming a DEPLOY pivot).

**Hard gate prevents empty UI sections.** The `len(timed) < 2` gate means the frontend never renders a "Incident timeline" section with zero or one data point, which would be misleading. The gate is enforced in the builder, not delegated to the frontend or the section wrapper.

**No LLM, no network, no randomness, no wall-clock.** The entire build function is pure Python — no model call, no I/O, no `datetime.now()`. Same `result` + `ctx` always produces byte-identical output (determinism). This is load-bearing for the read path's correctness audit posture.

---

## Website angle

- **"Every incident, traced in one timeline — across all your tools."** The timeline automatically surfaces the FIRST SIGNAL, the DEPLOY that preceded it, and the IMPACT moment, all derived from the KG's cross-integration evidence. A Stripe charge failure, a GitHub commit, and a Sentry error land on the same chronological spine without any manual tagging.

- **"Nothing fabricated, everything cited."** Each timeline row carries a citation chip (F# / E# ref) linking directly to the source evidence. Pivots are resolved from actual failure event IDs and integration-plan classifications — if the deploy cannot be grounded, the DEPLOY label is not shown. This is the product's hallucination firewall visible in the UI: "if it's labeled, it's sourced."

- **"Instant chronological context, no analyst required."** The companion annotated line chart shows cumulative event activity over time with deploy markers overlaid, letting a PM see the activity spike around the change in seconds — without opening Datadog, GitHub, or Stripe separately.
