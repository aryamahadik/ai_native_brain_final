# voice.py — grounded customer-voice territory panel builder for the investigation report

**Location:** `brain/read/report/territories/voice.py` · **Subsystem:** Read Path → Report Composer → Territory Builders · **~314 lines** · **Process:** system python3 (read path; spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`voice.py` is the territory builder responsible for the "Voice of customer" section of the investigation report. It assembles up to three grounded blocks — a KPI headline row, a per-channel breakdown chart, and a cumulative-over-time curve — showing how loudly and from when customers and internal responders were talking about the incident across support and messaging tools (Zendesk, Intercom, Slack, Teams). The panel is gated on the intersection of the investigation's scoped voice tools and what actually appeared in the assembled subgraph; if no support signal survives that intersection, the function returns `None` and the section is suppressed entirely. Everything is computed from real fields of the `result` object — no LLM, no network call, no randomness.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections(result, ctx)`, in the territories block at position `"territory-voice"`, gated by `_scoped(plan.get("voice_tools"))` (requires that `integration_plan.voice_tools ∩ scoped_tools` is non-empty). The section wrapper is `contract.section("territory-voice", "chart", title="Voice of customer", layer=2)` — Layer 2 = collapsed accordion, one click away from the verdict.

**Calls:**
- `brain/read/report/contract.py` — `block()`, `chart_block()`, `conf_from_result()`, `fmt_dt()`, `kpi()`, `safe()` (pure helpers, zero side effects).
- `brain/read/report/viz_select.py` — `pick_viz()` (deterministic chart-type selector; called twice — once for the `[category,value]` by-source chart, once for the `[time,value]` over-time curve).

**Upstream data (fields of `result`):**
- `result["integration_plan"]["voice_tools"]` — the investigation's declared voice tool list; the outer gate.
- `result["subgraph"]["nodes"]` — signal nodes from the assembled evidence subgraph; filtered to `integration ∈ _VOICE_TOOLS`.
- `result["timeline"]` — ordered timeline events; voice rows supply the timestamp the subgraph nodes lack.
- `result["events"]["by_source"]` — analytics-layer source counts; consulted additively to fold in any voice tool that emitted analytics events but did not produce a signal node.
- `result["confidence"]` and `result["grounding"]` — the investigation's own confidence/NLI pass-rate, forwarded to all blocks.

**Context dependency (`ctx`):**
- `ctx["scoped_tools"]` — the set of integrations in scope (built by `composer._scoped_tools`); the gate intersects `plan.voice_tools` against this.
- `ctx["deploy_markers"]` — list of `{at, label}` dicts from change-tool timeline events; overlaid as annotations on the over-time curve.

**Downstream:** Returns `[Block]` (a list). `sections.py`'s `_territory_blocks()` normalizes this to a flat block list and wraps it in a `Section` dict. The section is serialized into `result["report"]["sections"]`, then rendered by the Next.js frontend's `CaseReport.js`.

---

## Code walkthrough

### Module docstring

Lines 1–27 document the grounding contract (O1/O8) at the top of the file rather than scattered across code. The key promises: every value traces to a real field of `result`; "First user report" = earliest voice signal with a real timestamp (none → no claim); `events.by_source` is additive and only contributes a voice source when the analytics layer also emitted one (avoids double-counting). Emitted blocks: `kpi_row` (always when voice signals exist) + `[category,value]` chart (by source) + `[time,value]` chart (≥2 timed points only).

---

### Module-level constant: `_VOICE_TOOLS`

```python
_VOICE_TOOLS = ("zendesk", "intercom", "slack", "teams")
```

The fixed set of support and messaging tools this panel speaks for. Used in two places: the signal-collection loop (filtering subgraph nodes and timeline rows) and the `events.by_source` additive fold. The investigation's gate already consulted `integration_plan.voice_tools`; this tuple is the fallback classifier when reading nodes and timeline rows that carry only an `integration` string.

---

### `_integration_of(source)` — integration name extractor

```python
def _integration_of(source):
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()
```

Splits an `"integration/stream"` composite key at the first slash and returns the left half. Handles `None`, non-string, and no-slash inputs without raising. Used consistently anywhere an integration name must be extracted from a `source` string (timeline events, `events.by_source` rows). The `maxsplit=1` ensures a stream name containing a slash (unlikely but possible) does not truncate the integration name.

---

### `_sort_key(iso)` — total order over heterogeneous timestamps

```python
def _sort_key(iso):
    if isinstance(iso, datetime):
        return (0, iso.isoformat())
    if isinstance(iso, date):
        return (0, datetime(iso.year, iso.month, iso.day).isoformat())
    s = str(iso).strip()
    norm = s.replace("Z", "+00:00").replace("T", " ").strip()
    for parser in (
        lambda v: datetime.fromisoformat(v),
        lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M:%S"),
        lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M"),
        lambda v: datetime.strptime(v, "%Y-%m-%d"),
    ):
        try:
            return (0, parser(norm).isoformat())
        except Exception:
            continue
    return (1, s)
```

Returns a 2-tuple `(rank, str)` that never raises and imposes a total, deterministic order over any mix of Python `datetime`/`date` objects, ISO 8601 strings (`Z`-terminated or not), and unparseable garbage. The `rank` field (0 = parseable, 1 = not) ensures parseable timestamps always sort before unparseable ones. Within rank 0, lexicographic sort over the `.isoformat()` output is equivalent to chronological order. The four-parser cascade handles the real-world variety of timestamp formats across 18 integrations without requiring callers to normalize first. Unparseable strings land last in a deterministic, lexicographic order (not an exception, not a silent `None`).

---

### `_has_time(t)` — non-empty timestamp check

```python
def _has_time(t):
    if t is None:
        return False
    if isinstance(t, str):
        return bool(t.strip())
    return True
```

Returns `True` when `t` is a non-None, non-blank value. Used as the guard before populating a signal's `time` field and before including it in the `timed` list for the over-time chart. The string branch trims whitespace so a blank `""` or `"  "` is treated as absent. Non-string truthy values (datetime objects, integers) pass through as present.

---

### `build(result, ctx)` — main entry point

**Signature:**
```python
def build(result, ctx):
    """Return [Block] | Block | None."""
```

#### Gate: voice_tools ∩ scope (lines 83–95)

```python
plan_voice = set(t for t in safe(plan.get("voice_tools")) if t)
gated_tools = plan_voice & set(scoped)
if not gated_tools:
    return None
```

Computes the set intersection of the investigation's declared voice tools and the scoped tools the composer resolved from the full investigation result. If the intersection is empty — meaning no voice tool both appeared in the plan AND contributed data — the panel does not exist. This is the first grounding gate: a voice section is only generated when the investigation actually engaged with a support tool.

#### Signal collection: subgraph nodes (lines 97–119)

```python
voice_signals = {}   # id -> {"id","integration","stream","source","time"}
for n in safe(sub.get("nodes")):
    if not isinstance(n, dict) or n.get("type") != "signal":
        continue
    integ = n.get("integration")
    if integ not in _VOICE_TOOLS:
        continue
    nid = n.get("id")
    ...
    voice_signals[nid] = {
        "id": nid,
        "integration": integ,
        "stream": stream,
        "source": f"{integ}/{stream}" if stream else integ,
        "time": None,   # filled from timeline below
    }
```

The primary signal source is `result["subgraph"]["nodes"]` — the nodes the jury + PPR traversal assembled as the evidence subgraph. Only signal-type nodes whose `integration` is in `_VOICE_TOOLS` are kept. Subgraph nodes carry integration/stream metadata but no clock; `time` is initialized to `None` and filled in the timeline pass below.

#### Signal collection: timeline rows (lines 121–148)

```python
for e in safe(result.get("timeline")):
    integ = _integration_of(e.get("source"))
    if integ not in _VOICE_TOOLS:
        continue
    eid = e.get("id")
    rec = voice_signals.get(eid) if eid else None
    if rec is None:
        rec = {...}
        key = eid or f"tl::{e.get('source')}::{e.get('time')}"
        voice_signals[key] = rec
    if _has_time(e.get("time")):
        rec["time"] = e.get("time")
    if e.get("ref"):
        rec["ref"] = e.get("ref")
```

The secondary source is `result["timeline"]`, which carries the timestamps the subgraph nodes lacked. The two sources are merged by signal id: a node already in `voice_signals` gets its `time` filled in; a timeline row with no prior node record is added with a synthetic key `"tl::{source}::{time}"` so a voice signal seen only in the timeline (with a timestamp but no surviving subgraph node) is still counted. The `ref` field (the F# / E# citation reference) is also captured here for downstream citation forwarding. This dual-source merge is the mechanism that lets the panel both count signals (from the subgraph) and place them on a timeline (from the ordered timeline rows) without double-counting.

#### Second grounding gate (lines 150–153)

```python
if not voice_signals:
    return None
```

The gate was open (a voice tool is scoped) but the assembled investigation surfaced no voice signal. Honest no-data: returns `None` rather than an empty section or placeholder text. This enforces the product-wide O1 contract ("no block without data").

#### By-source breakdown (lines 157–186)

```python
src_counter = Counter()
for s in signals:
    src_counter[s["source"]] += 1
```

Counts distinct voice signals per `"integration/stream"` key. Then folds in `events.by_source` rows — the analytics-layer event counts — for any voice source not already represented as a signal node:

```python
for row in safe(events.get("by_source")):
    key = row.get("key")
    if not key or _integration_of(key) not in _VOICE_TOOLS:
        continue
    if key in src_counter:
        continue  # already counted via signal nodes — don't double-count
    cnt = row.get("count")
    if isinstance(cnt, (int, float)) and not isinstance(cnt, bool) and cnt > 0:
        src_counter[key] = int(cnt)
```

The `isinstance(cnt, bool)` guard is the same pattern used in `kpis.py`: a Python `bool` passes `isinstance(bool, int)`, so a `True` status field would silently become count `1`. The guard rejects it. The `if key in src_counter: continue` line prevents double-counting a voice tool that emitted both subgraph signal nodes AND analytics events — the signal-node count is authoritative, the analytics row is additive only when the tool has no node representation.

The final `by_source` list is sorted descending by count (then ascending by source name as a deterministic tiebreak):

```python
by_source = [
    {"source": src, "integration": _integration_of(src), "count": cnt}
    for src, cnt in sorted(src_counter.items(), key=lambda kv: (-kv[1], kv[0]))
]
```

#### First report timestamp (lines 188–191)

```python
timed = [s for s in signals if _has_time(s.get("time"))]
timed.sort(key=lambda s: _sort_key(s.get("time")))
first_report = timed[0] if timed else None
```

Only voice signals that carry a real timestamp participate. Sorting is done via `_sort_key` (total order, never raises). `first_report` is `None` when no timed signal exists — the KPI tile for "First report" is only added when `first_report is not None`, so an investigation with no timed voice signals omits the date KPI rather than fabricating one.

#### Citations assembly (lines 193–200)

```python
citations = []
seen = set()
for s in sorted(signals, key=lambda x: _sort_key(x.get("time"))):
    ref = s.get("ref")
    if ref and ref not in seen:
        seen.add(ref)
        citations.append(str(ref))
```

Collects deduplicated F#/E# citation references from the voice signals, in chronological order (earliest first). Signals are sorted by `_sort_key` so citation order is deterministic and independent of dict iteration order. The `seen` set deduplicates cross-source citations. These citations are forwarded to all three blocks so the frontend can link each block back to the specific evidence entries it draws from.

#### Block 1: KPI row (lines 206–226)

```python
kpis = [kpi("Customer signals", total_signals, intent="bad")]
if len(by_source) > 0:
    kpis.append(kpi("Channels reporting", len(by_source), intent="neutral"))
if first_report is not None:
    kpis.append(kpi(
        "First report",
        fmt_dt(first_report.get("time")),
        unit=first_report.get("integration"),
        intent="warn",
    ))
blocks.append(block(
    "voice-kpis", "kpi_row",
    title="Customer voice",
    ...
    layer=2,
    kpis=kpis,
))
```

Three tiles, each conditional:
- `"Customer signals"` — always present (it is the `total_signals` sum across all voice channels); `intent="bad"` (customer noise is bad news for the product).
- `"Channels reporting"` — the number of distinct `integration/stream` sources; present only when `by_source` is non-empty.
- `"First report"` — the formatted date/time of the earliest timed voice signal, with the integration name as the `unit` (e.g. `"zendesk"`); present only when at least one timed signal was found. `fmt_dt()` formats it as `"May 22, 2026 · 14:32"` (date-first, per the report design spec); `intent="warn"` (an early first-report date is a warning sign that the incident was known before engineers noticed).

`layer=2` marks this block as collapsed-by-default in the frontend accordion.

#### Block 2: volume by source (lines 229–256)

```python
primary, alts = pick_viz(
    "[category,value]", "breakdown", "voice",
    n_series=1, cardinality=cardinality,
)
if not primary:
    primary, alts = "bar", ["column", "lollipop", "donut", "table"]
blocks.append(chart_block(
    "voice-by-source",
    type=primary,
    data={"series": by_source, "x_label": "Support channel", "y_label": "Signals"},
    data_shape="[category,value]",
    title="Where customers spoke up",
    ...
    encoding={"x": "source", "y": "count", "color": "integration"},
    territory="voice",
    ...
))
```

Calls `pick_viz` with data shape `[category,value]`, intent `"breakdown"`, territory `"voice"`. The decision matrix maps `("breakdown", "[category,value]")` → `"donut"` (per `viz_select.py`'s `DECISION_MATRIX`); no territory override exists for `(voice, breakdown)`. The cardinality guard in `pick_viz` then potentially swaps a bar-like chart to `"treemap"` if `cardinality > 20`, but `donut` is not bar-like so it passes through. The `renderable_fallback` step in `_order` ensures the frontend has a renderer for whatever primary type is returned. The `if not primary:` fallback (lines 237–238) guards the edge case where `pick_viz` returns `(None, [])` for an unknown shape — in practice this cannot happen for the known `[category,value]` shape, but the defensive fallback is explicit rather than silently omitting the chart.

`encoding` specifies `x="source"` (the full `integration/stream` string), `y="count"`, and `color="integration"` (so the frontend can color-code bars by tool when multiple streams from the same integration appear).

#### Block 3: volume over time (lines 259–309)

```python
if len(timed) >= 2:
    series = []
    for i, s in enumerate(timed, start=1):
        series.append({
            "time": s.get("time"),
            "value": i,   # cumulative count of voice signals
            "source": s.get("source"),
            "integration": s.get("integration"),
            "ref": s.get("ref"),
        })
    primary, alts = pick_viz(
        "[time,value]", "trend", "voice",
        n_series=1, cardinality=len(series),
    )
    if not primary:
        primary, alts = "line", ["area", "step", "column", "annotated_line"]
    annotations = []
    for m in safe(ctx.get("deploy_markers")):
        at = m.get("at")
        if not _has_time(at):
            continue
        annotations.append({"at": at, "label": m.get("label")})
    blocks.append(chart_block(
        "voice-over-time",
        type=primary,
        data={"series": series, "y_label": "Customer signals (cumulative)"},
        data_shape="[time,value]",
        title="When customers reported it",
        ...
        encoding={"x": "time", "y": "value", "color": "integration",
                  "annotations": annotations},
        territory="voice",
        ...
    ))
```

Gated on `len(timed) >= 2` — a single timed point does not make a meaningful curve; the by-source chart already shows that point's count. The series is a **cumulative** count: `value=i` where `i` is the enumeration index (1, 2, 3, …). This renders as a step-up curve showing the "customer voice rising over time" shape — the rate of rise near a deploy marker is the signal the PM cares about.

`pick_viz("[time,value]", "trend", "voice")` checks territory overrides first: `TERRITORY_OVERRIDES` has `("observability", "trend") → "annotated_line"` but no `("voice", "trend")` override, so it falls through to the decision matrix: `("trend", "[time,value]") → "annotated_line"`. This means the voice over-time curve will typically be an annotated line chart, which is the correct type for deploy-marker overlays.

The `annotations` list is built from `ctx["deploy_markers"]` (change-tool timeline events extracted by `composer._deploy_markers`). Each annotation carries an `at` (ISO timestamp) and a `label` (the event's cleaned text label). When a deploy happened during the voice-signal window, the chart will show a vertical marker — the PM can visually correlate "customer reports started rising after this deploy" without any inference from code.

#### Final gate (lines 311–313)

```python
if not blocks:
    return None
return blocks
```

A third gate, guarding the edge case where `by_source` was empty AND fewer than 2 timed signals existed — the KPI block would have been added but the two chart blocks skipped. In practice this path is nearly unreachable (KPI block is always added when `voice_signals` is non-empty and `total_signals > 0`), but the guard ensures the function never returns an empty list where `None` is expected.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Used for |
|---|---|---|---|
| `result["integration_plan"]` | `voice_tools` | `list[str]` | Outer gate (plan declaration) |
| `ctx["scoped_tools"]` | — | `set[str]` | Gate intersection (tools actually in scope) |
| `result["subgraph"]["nodes"]` | `type`, `integration`, `stream`, `id` | `dict` per node | Primary signal collection |
| `result["timeline"]` | `source`, `id`, `time`, `ref` | `dict` per event | Timestamp + citation enrichment + secondary signals |
| `result["events"]["by_source"]` | `key`, `count` | `list[dict]` | Additive analytics-layer voice counts (no double-count) |
| `result["confidence"]` | — | `str` | Confidence level forwarded to blocks |
| `result["grounding"]` | `pass_rate`, `checked`, `entailed` | `dict` | Grounding score forwarded to blocks |
| `ctx["deploy_markers"]` | `at`, `label` | `list[dict]` | Over-time chart deploy annotations |

### Output

`[Block]` — a list of 1–3 block dicts, or `None`.

**Block 1 — `voice-kpis` (always when voice signals exist):**
```json
{
  "id": "voice-kpis",
  "kind": "kpi_row",
  "title": "Customer voice",
  "reason": "How many customer/responder signals the investigation pulled from the support channels...",
  "citations": ["F3", "E7"],
  "confidence": {"level": "medium", "score": 0.62, "why": "..."},
  "layer": 2,
  "kpis": [
    {"label": "Customer signals", "value": 14, "intent": "bad"},
    {"label": "Channels reporting", "value": 2, "intent": "neutral"},
    {"label": "First report", "value": "May 20, 2026 · 09:14", "unit": "zendesk", "intent": "warn"}
  ]
}
```

**Block 2 — `voice-by-source` (when `by_source` non-empty):**
```json
{
  "id": "voice-by-source",
  "kind": "chart",
  "title": "Where customers spoke up",
  "chart": {
    "type": "donut",
    "alternatives": ["bar", "column", "lollipop", "table"],
    "data_shape": "[category,value]",
    "data": {
      "series": [
        {"source": "zendesk/tickets", "integration": "zendesk", "count": 9},
        {"source": "intercom/conversations", "integration": "intercom", "count": 5}
      ],
      "x_label": "Support channel",
      "y_label": "Signals"
    },
    "encoding": {"x": "source", "y": "count", "color": "integration"},
    "territory": "voice"
  }
}
```

**Block 3 — `voice-over-time` (when ≥2 timed signals):**
```json
{
  "id": "voice-over-time",
  "kind": "chart",
  "title": "When customers reported it",
  "chart": {
    "type": "annotated_line",
    "alternatives": ["area", "step", "column"],
    "data_shape": "[time,value]",
    "data": {
      "series": [
        {"time": "2026-05-20T09:14:00", "value": 1, "source": "zendesk/tickets", "integration": "zendesk"},
        {"time": "2026-05-20T11:02:00", "value": 2, "source": "intercom/conversations", "integration": "intercom"}
      ],
      "y_label": "Customer signals (cumulative)"
    },
    "encoding": {
      "x": "time", "y": "value", "color": "integration",
      "annotations": [{"at": "2026-05-20T09:00:00", "label": "Deploy v2.2.1"}]
    },
    "territory": "voice"
  }
}
```

`None` is returned (and the section suppressed) in three cases: (1) `plan.voice_tools ∩ scoped_tools` is empty, (2) no voice signal node or timeline row was assembled in the investigation, (3) all three block builders returned nothing (edge case).

---

## The moat

**Grounding lock: no voice signal counted that the investigation did not surface.** The signal collection exclusively reads `result["subgraph"]["nodes"]` (the jury+PPR survivors) and `result["timeline"]` (ordered timeline events). A voice tool's Zendesk tickets or Slack messages enter the count only if the Investigator's recall-and-jury pipeline deemed them relevant. This means the panel can never show a support-ticket count that is inflated by unrelated tickets or deflated by cherry-picking: the count is exactly the number of support signals the evidence pipeline surfaced for this incident.

**Dual-source merge without double-counting.** Subgraph nodes carry channel metadata but no clock; timeline rows carry the clock but may overlap with the same node. The merge keyed by signal id with a synthetic fallback key (`"tl::{source}::{time}"`) correctly unifies both sources into one dict without inflating the count. The `if key in src_counter: continue` guard in the `events.by_source` fold closes a second double-count path — the analytics-layer volume is additive only when a voice tool's data arrived via analytics events rather than as a signal node.

**"First report" = the first timestamp the investigation actually found, never estimated.** The `first_report` KPI tile only renders when `timed` is non-empty and `timed[0]["time"]` passed `_has_time`. There is no heuristic, no LLM inference, no "approximately" qualifier — if no voice signal carries a timestamp, the tile is absent. A PM who sees the first-report date can trace it to the specific Zendesk ticket or Slack message that the investigation surfaced.

**Deploy-marker overlay without re-deriving the deploy time.** The cumulative over-time curve overlays vertical deploy markers from `ctx["deploy_markers"]` — a list the composer built once from change-tool timeline events (GitHub, linear, etc.) and passes to every territory builder. The voice builder never queries a change tool directly; it receives the markers as part of the shared context. This means the same deploy timestamp annotates both the observability spike and the customer-voice curve — the PM sees "voice started rising immediately after this deploy" from two independent data streams with a consistent timestamp.

**`_sort_key` total order prevents silent nondeterminism.** Across 18 integrations, timestamps arrive in at least five formats (full ISO with timezone, bare ISO, space-separated, date-only, Python datetime objects). The four-parser cascade with a `(1, s)` fallback imposes a deterministic total order over any mix. The investigation's overall determinism goal (same query + same data → same answer) extends to the voice panel: the "first report" tile and the over-time series are always sorted identically, regardless of which order signals happened to arrive in the subgraph or timeline list.

**`isinstance(cnt, bool)` guard closes the Python bool-as-int trap.** The analytics-layer `by_source` fold explicitly rejects `bool` values before treating them as counts, mirroring the same defensive pattern in `kpis.py`. A `True`/`False` in a source-count field (which could appear if a schema emits a boolean where an integer is expected) cannot silently become a count of 1 or 0.

**Zero cost, pure determinism.** No LLM call, no network request, no randomness anywhere in the function. The entire panel builds from already-computed `result` fields in microseconds. The cost principle — cheap encoders on the bulk, LLMs only on the hard 5% — is satisfied trivially: the voice territory panel is pure dict manipulation, and it should remain that way.

**Honest no-data over misleading empty state.** Three independent gates (`gated_tools`, `voice_signals`, `blocks`) each return `None` rather than an empty section. A PM who does not see a "Voice of customer" section knows the investigation found no relevant support signals in scope — not that the data was blank. The absence of the section is itself informative.

---

## Website angle

- **"Customer reports, grounded to the exact tickets the AI read."** Atmos surfaces how many Zendesk, Intercom, and Slack signals were raised about the incident — and which channels carried the most volume — by counting only the support signals the Investigator assembled as evidence. No sampling, no keyword scans: the voice count is a direct output of the same jury-and-recall pipeline that built the root-cause case, so the PM knows the customer voice panel and the root-cause answer are looking at the same data.

- **"First customer report, dated — before engineering noticed."** The "First report" KPI tile shows the exact timestamp of the earliest timed support signal in the investigation's evidence set, labeled with the tool it came from. When that date precedes the alert or on-call page, PMs have the proof point for SLA discussions and retrospectives — surfaced automatically, not assembled manually by querying Zendesk then correlating with PagerDuty.

- **"Customer chatter rising against the deploy line."** The cumulative over-time chart overlays deploy markers from the change-tool timeline, so the PM sees in one chart whether support volume started rising before or after a specific deployment — without writing a query or joining tables across tools.
