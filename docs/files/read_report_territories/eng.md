# eng.py — Engineering & Change territory panel ("What changed")

**`brain/read/report/territories/eng.py`** · subsystem: Read Path → Report → Territories · ~311 lines · runs in **system python3** (brain read pipeline, spawned by `/api/investigate` SSE endpoint)

---

## What it is

`eng.py` is the "What changed" panel of the AI investigator's case report. Given the investigation's
knowledge-graph subgraph and timeline, it extracts every signal from a change/work-item tool
(GitHub, GitLab, Jira, Linear) that the investigator actually surfaced, then emits up to three
grounded blocks: a KPI headline (total change records, how many tools, when the first change
landed), a breakdown chart of change volume by stream (commits vs PRs vs issues vs releases), and
a cumulative-over-time curve annotated with deploy markers. It is the "change side" of the incident
spine — the structured counterpart to the observability panel's "symptom side" — and it is the only
place in the report where code activity and issue tracking are summarized on a shared clock with
deploy annotations.

---

## Where it sits

```
R10 cited synthesis → R11 NLI gate
                         │
               report/composer.py
                  builds ctx (scoped_tools, deploy_markers)
                         │
               report/sections.py
                  territory_specs loop → eng_build(result, ctx)
                         │
               territories/eng.py   ← THIS FILE
                         │
               report/contract.py   (block / chart_block / kpi / fmt_dt / conf_from_result / safe / _clean)
               report/viz_select.py (pick_viz — chart-type routing)
```

**Upstream:**
- `report/sections.py` imports `build as eng_build` and calls it as part of the ordered `territory_specs` list. It is positioned first in the detective order (change before symptom).
- `report/composer.py` builds the `ctx` dict, pre-computing `scoped_tools` (the tools in scope) and `deploy_markers` (change-tool timeline events) before passing both to every territory builder.
- `result` is the full investigation result dict as produced by the RJR pipeline (R0–R11): it carries `integration_plan`, `subgraph.nodes`, `timeline`, and confidence.

**Downstream:**
- Returns a list of `Block` dicts (or `None`) back to `sections.py`, which wraps them in a `Section` and adds them to the ordered report.
- The blocks are eventually serialised to SSE as part of the `/api/investigate` stream and rendered by the frontend `CaseReport.js` / `ImpactCharts` components.

**DB tables read:** none directly — all data comes from `result` (which was populated by the KG read path from `kg_nodes`, `kg_edges`, `kg_node_facts`, `signal_clean`).

---

## Code walkthrough

### Module-level constant: `_CHANGE_TOOLS`

```python
_CHANGE_TOOLS = ("jira", "linear", "github", "gitlab")
```

The canonical set of change/work-item integrations this panel handles. Used both as a safety-net
classifier when reading node/timeline integration strings and as documentation of the domain. The
actual gate uses `plan_change ∩ scoped` (from the investigation plan), not this constant directly;
this constant catches cases where the plan omits a tool that is present in the data.

---

### `_integration_of(source)` — parse integration slug

```python
def _integration_of(source):
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()
```

Splits an `"integration/stream"` compound string on the first `/` and returns the left half
(e.g. `"github"` from `"github/commits"`). Returns `""` on any non-string / falsy input rather
than raising, so callers get a safe empty string for set-membership tests.

---

### `_stream_of(source)` — parse stream slug

```python
def _stream_of(source):
    if not source or not isinstance(source, str) or "/" not in source:
        return None
    stream = source.split("/", 1)[1].strip()
    return stream or None
```

Symmetric to `_integration_of`: returns the right half of the compound string, or `None` if the
string has no `/` or the right half is blank. The `None` sentinel means "unknown stream" and lets
downstream code distinguish "no stream" from "empty string stream".

---

### `_sort_key(iso)` — total, never-raising ISO8601 order

```python
def _sort_key(iso):
    if isinstance(iso, datetime): return (0, iso.isoformat())
    if isinstance(iso, date): return (0, datetime(...).isoformat())
    s = str(iso).strip()
    norm = s.replace("Z", "+00:00").replace("T", " ").strip()
    for parser in (fromisoformat, "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try: return (0, parser(norm).isoformat())
        except: continue
    return (1, s)  # unparseable → sort last, deterministically
```

Returns a 2-tuple `(priority, string)` for Python's native `sort`. Priority `0` means
parseable/real; priority `1` means unparseable (sorts after all real timestamps). Four format
parsers are tried in order: `datetime.fromisoformat` (handles ISO 8601 with timezone offset),
then three `strptime` patterns covering the common DB timestamp formats. The `"Z"` → `"+00:00"`
normalisation handles the ArcadeDB/JSON timestamp convention. Unparseable strings still sort
deterministically relative to each other (alphabetically via the string tuple element), so
`timed.sort` never diverges across runs even on dirty data.

---

### `_has_time(t)` — truthiness for timestamps

```python
def _has_time(t):
    if t is None: return False
    if isinstance(t, str): return bool(t.strip())
    return True
```

Treats `None` and blank strings as "no timestamp". Non-string non-None values (e.g. a `datetime`
object) are considered present. Used before placing a signal on the time axis to avoid emitting
`null`/`""` time values into the cumulative series.

---

### `build(result, ctx)` — main entry point

```python
def build(result, ctx):
```

Returns `[Block]`, a single `Block`, or `None`. The function is structured as a linear gate
cascade: each section either populates state or returns `None` early.

#### Gate: `change_tools ∩ scope`

```python
plan_change = set(t for t in safe(plan.get("change_tools")) if t)
gated_tools = plan_change & set(scoped)
if not gated_tools:
    return None
```

`plan.change_tools` is the set of change tools the LLM-composed investigation plan declared it
would use. `scoped` (from `ctx["scoped_tools"]`) is the set of tools the investigation actually
entered scope on. Only tools in BOTH sets pass the gate. This double filter prevents the panel
from appearing when: (a) the investigation plan mentioned a change tool but scope never landed
there; or (b) a change tool is in scope but the plan didn't declare it (defensive against
plan/scope drift).

#### Signal collection (two-source union)

```python
change_signals = {}   # id -> {"id","integration","stream","source","time","ref"}
```

The dict is keyed by node id (or a synthetic `"tl::{source}::{time}"` key for timeline-only
events that lack a node id), which deduplicates signals that appear in both sources.

**Source 1 — subgraph nodes:**

```python
for n in safe(sub.get("nodes")):
    if n.get("type") != "signal": continue
    integ = n.get("integration")
    if integ not in gated_tools: continue
```

Iterates `result.subgraph.nodes`, keeps only `type=signal` nodes whose integration is in
`gated_tools`. Subgraph nodes carry integration and stream but no clock (timestamps are stored
in the timeline, not the node record), so `"time"` is initialised to `None` here and filled
from the timeline pass below.

**Source 2 — timeline rows:**

```python
for e in safe(result.get("timeline")):
    integ = _integration_of(e.get("source"))
    if integ not in gated_tools: continue
    eid = e.get("id")
    rec = change_signals.get(eid) if eid else None
    if rec is None:
        rec = {...}
        key = eid or f"tl::{e.get('source')}::{e.get('time')}"
        change_signals[key] = rec
    if _has_time(e.get("time")):
        rec["time"] = e.get("time")
    if e.get("ref"):
        rec["ref"] = e.get("ref")
```

Iterates `result.timeline` (the investigation's ordered event log). For signals already seen in
the subgraph, it back-fills `time` and `ref` (citation reference). For change-tool timeline
events not in the subgraph, it creates new records. The `tl::` synthetic key handles the edge
case where a timeline event has no node id (e.g. a summarised event injected by the reasoner)
— it still contributes to timing without colliding with real node ids.

**No-data exit:**

```python
if not change_signals:
    return None
```

An honest "nothing to show" return. The comment notes this is `O1` (the grounding contract
obligation): the coverage strip in the parent section still marks the tool as scoped; this
panel simply does not emit blocks. This is the hallucination firewall in action — no fabricated
change activity.

#### By-stream breakdown

```python
from collections import Counter
src_counter = Counter()
for s in signals:
    src_counter[s["source"]] += 1
by_stream = [
    {"source": src, "integration": ..., "stream": ..., "count": cnt}
    for src, cnt in sorted(src_counter.items(), key=lambda kv: (-kv[1], kv[0]))
]
total_changes = sum(r["count"] for r in by_stream)
```

Groups signals by their `"integration/stream"` compound key (e.g. `"github/commits"`,
`"jira/issues"`) and counts them. Sorted descending by count, then alphabetically by key for
determinism on ties. The `by_stream` list is both the chart series for block 2 and the source
of `total_changes` for the KPI.

#### First-change timestamp

```python
timed = [s for s in signals if _has_time(s.get("time"))]
timed.sort(key=lambda s: _sort_key(s.get("time")))
first_change = timed[0] if timed else None
```

Filters to only signals with a real timestamp, sorts via `_sort_key` (the never-raising total
order), and picks the earliest. `first_change` feeds the "First change" KPI tile and anchors
the time axis.

#### Citation list

```python
citations = []
seen = set()
for s in sorted(signals, key=lambda x: _sort_key(x.get("time"))):
    ref = s.get("ref")
    if ref and ref not in seen:
        seen.add(ref)
        citations.append(str(ref))
```

Deduplicates and time-orders citation references (F#/E# node ids carried by change signals).
Passed to every block's `citations` field so the frontend can render provenance links.

#### Block 1 — KPI row

```python
kpis = [kpi("Change records", total_changes, intent="neutral")]
if n_tools > 0:
    kpis.append(kpi("Change tools", n_tools, intent="neutral"))
if first_change is not None:
    kpis.append(kpi("First change", fmt_dt(first_change["time"]),
                    unit=first_change["integration"], intent="neutral"))
blocks.append(block("eng-kpis", "kpi_row", title="What changed", ...))
```

Emits a `kpi_row` block with 2–3 tiles. `intent="neutral"` on all tiles: the investigator
never colours change activity red/green without further context (a PR is not inherently bad).
`fmt_dt` formats the timestamp to a human-readable string. `unit=first_change["integration"]`
annotates the KPI tile with which tool the first change came from (e.g. "github").

#### Block 2 — Volume by stream (`[category,value]`)

```python
primary, alts = pick_viz("[category,value]", "breakdown", "eng",
                         n_series=1, cardinality=cardinality)
if not primary:
    primary, alts = "bar", ["column", "lollipop", "donut", "table"]
blocks.append(chart_block("eng-by-stream", type=primary, data={...},
    data_shape="[category,value]",
    encoding={"x": "stream", "y": "count", "color": "integration"}, ...))
```

Asks `pick_viz` to choose the best chart type for a categorical breakdown in the `"eng"`
territory. If `pick_viz` returns nothing (no rule matched), falls back to `"bar"` with
alternatives `["column", "lollipop", "donut", "table"]`. The `color: integration` encoding
lets the frontend colour bars by tool (GitHub blue, Jira purple, etc.) even when multiple
tools share the panel.

#### Block 3 — Cumulative change over time (`[time,value]`)

```python
if len(timed) >= 2:
    series = []
    for i, s in enumerate(timed, start=1):
        series.append({"time": s["time"], "value": i, "source": ..., "ref": ...})
```

The guard `len(timed) >= 2` ensures a meaningful curve — a single point is not a trend.
The cumulative count (`i`) is a running integer: 1 at the first signal, N at the last. This
makes the slope immediately readable: steep = burst of changes; flat = gap; rising near the
deploy marker = change cluster before the incident.

```python
annotations = []
for m in safe(ctx.get("deploy_markers")):
    at = m.get("at")
    if not _has_time(at): continue
    annotations.append({"at": at, "label": _clean(m.get("label")) or "deploy"})
```

Deploy markers from `ctx` (pre-computed by `composer._deploy_markers`) are attached as
`annotations` in the chart encoding. Each annotation has an `at` timestamp and a label (with
`_clean` stripping any leaked markdown). The frontend renders these as vertical reference lines
on the time axis. Empty `annotations` list → no overlay (no crash, no phantom lines).

```python
primary, alts = pick_viz("[time,value]", "trend", "eng", ...)
if not primary:
    primary, alts = "line", ["area", "step", "column", "annotated_line"]
```

Same `pick_viz` pattern: territory-aware chart-type selection with a safe fallback.

#### Terminal guard

```python
if not blocks:
    return None
return blocks
```

If the KPI block was the only one built (both charts skipped due to insufficient data), it is
still returned. `None` is only returned if even the KPI block was suppressed — which cannot
happen given the gate already passed and `total_changes > 0`.

---

## Data in → Data out

### Inputs

| Input | Source | Fields used |
|---|---|---|
| `result["integration_plan"]["change_tools"]` | RJR pipeline plan | set of tool slugs |
| `ctx["scoped_tools"]` | `composer.py` | set of tool slugs actually in scope |
| `result["subgraph"]["nodes"]` | KG traversal (PPR + PCST) | `id`, `type`, `integration`, `stream` |
| `result["timeline"]` | investigation timeline | `id`, `source`, `time`, `ref` |
| `ctx["deploy_markers"]` | `composer._deploy_markers()` | `at` (ISO timestamp), `label` |
| `result["confidence"]` | R11 NLI gate output | used by `conf_from_result` |

### Outputs

Returns `[Block]` or `None`.

| Block id | kind | key fields |
|---|---|---|
| `"eng-kpis"` | `kpi_row` | `kpis`: Change records (int), Change tools (int), First change (formatted date + integration unit) |
| `"eng-by-stream"` | `chart_block` | `type` (bar/column/…), `data.series`: `[{source,integration,stream,count}]`, `data_shape="[category,value]"`, `encoding.color=integration` |
| `"eng-over-time"` | `chart_block` | `type` (line/area/…), `data.series`: `[{time,value,source,integration,ref}]`, `data_shape="[time,value]"`, `encoding.annotations=[{at,label}]` |

All blocks carry `citations` (sorted F#/E# refs), `confidence` (from `conf_from_result`), and
`layer=2` (territory layer, not root section layer).

---

## The moat

**Grounding without a database query.** This panel emits zero DB calls. Every number it
reports — total changes, tool count, first-change date — is derived deterministically from
the `result` dict that the KG read path already produced with full provenance. There is no
secondary "how many commits were there?" query that could return a different number and
contradict the investigation. One source of truth, one count.

**The double-gate prevents scope drift.** The `plan_change ∩ scoped` intersection is a
concrete example of the cross-tool blindness prevention the platform was built to deliver: if
the investigation's LLM plan said "I'll look at GitHub" but the scope never entered a GitHub
topic, the panel does not appear — no phantom change activity. If GitHub was in scope but not
in the plan, same result. This is the same principle that prevents "a github query no longer
lands on Gitlab" (CLAUDE.md §0d integration-name awareness lock).

**Cumulative curve + deploy annotation is the "change side of the incident spine."** The
design explicitly pairs this panel with the observability panel (symptom side). Together they
give a PM the two axes of an incident: *what changed* (this panel) and *what broke* (obs
panel), both on a shared clock, with deploy markers bridging them. No competitor offering a
simple "show me recent commits" query can show this because the deploy marker is derived from
the same KG traversal that produced the error-spike signals — the two panels are structurally
linked, not co-incidentally juxtaposed.

**Zero LLM / zero network / full determinism.** The panel is described in its own module
docstring as "Deterministic: no LLM / network / randomness." Given identical `result` and
`ctx`, `build` always returns byte-identical blocks. This matters for the reliability audit
context: the investigation's summary prose may carry minor Mistral variance run-to-run, but
the structured data blocks (KPIs, charts) are stable.

**Honest no-data semantics.** Two separate `return None` exits ensure the panel is absent
rather than empty when there is genuinely nothing grounded. A change tool in scope that
surfaced no signals returns `None`; the coverage strip upstream still records the tool was
checked. This is the hallucination firewall: no invented change activity, no zero-padded charts.

**`_sort_key` total order** means the cumulative time series never produces a non-monotonic
curve even if the underlying data contains mixed-format timestamps, timezone-naive strings,
or `datetime` objects — four parsers are tried in order, and unparseable strings fall to a
deterministic last bucket rather than crashing the sort.

---

## Website angle

- **"The change side of every incident, automatically."** Atmos surfaces the code commits,
  PRs, and issues that the KG linked to the incident — with a deploy marker on the shared
  clock — without a human manually correlating GitHub with Jira. Proof point: the panel is
  gated on the investigation's own KG traversal, so every change record shown is one the
  evidence chain already touched.

- **"Structured intelligence, not a raw activity feed."** Unlike a simple "recent commits"
  widget, the Engineering panel shows only the change signals the investigation actually
  surfaced from the knowledge graph — scoped to the tools the query entered, volume broken
  down by stream type, and annotated with the deploy moment. The hallucination firewall
  (`plan_change ∩ scoped` gate + honest no-data return) ensures nothing appears unless it
  is grounded.

- **"Zero extra queries, full provenance."** The KPI numbers and chart data are derived
  deterministically from the investigation result — no secondary database calls, no risk of
  divergence from the cited case file. Every count carries the same citation references as the
  prose above it.
