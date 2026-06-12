# coverage.py — builds the 18-tool coverage strip (lit/dimmed chips + trust line)

**`brain/read/report/coverage.py`** · Read Path · Dynamic Report subsystem · ~181 lines · runs in **system python3** (spawned by `/api/investigate` SSE endpoint; never in `.venv`)

---

## What it is

`coverage.py` answers the product question "which of the 18 connected tools actually contributed to this investigation?" for every investigation result. It produces a structured `coverage` dict that powers the tool-coverage strip rendered at the top of every report: lit (full-color) chips for sources that contributed evidence, dimmed chips for sources that were queried but returned nothing, and a plain-English trust line ("Based on data from N of 18 connected sources."). Everything is grounded — a source is only lit if it has real, traceable evidence in the investigation result; nothing is fabricated or inferred from the query alone.

---

## Where it sits

**Called by:** `brain/read/report/composer.py` — `compose(result)` calls `build_coverage(result)` as the very first step and places the returned dict in both `ctx["coverage"]` and the top-level `ReportSpec["coverage"]` key.

**Calls:** `brain/read/report/contract.safe()` — the shared nil-safe list helper used throughout the report package.

**Upstream data sources inside `result`:**
- `result["integration_plan"]["integrations"]` — the R3.2 scored search plan (`integration_plan.py`), each entry carrying `scope_signals` (count of scoped KG signals for that tool), `streams`, and `reasons`.
- `result["subgraph"]["nodes"]` — the PCST-bounded KG subgraph assembled from KG reads during R7; each node has an `integration` field.
- `result["events"]["by_source"]` — the event intelligence aggregation from `events.intelligent_scan` (§0k); each row has a `"integration/stream"` key and a `count`.

**Downstream consumers:**
- `composer.py` — passes the dict into `ctx` for section builders that need to know which tools are in scope (e.g., `scoped_tools` filtering).
- `brain/read/report/sections.py` → `blocks/` builders — the coverage dict is emitted as a `coverage_strip` block in the final `ReportSpec["sections"]`.
- **Frontend** `components/report/blocks/CoverageStrip.js` — renders the 18-chip grid, `rb-cov-chip--lit` vs `rb-cov-chip--dim` classes, integration-colored dots, tooltip with streams/reasons/count, and the `trust_line` caption. The frontend holds an identical `TOOL_ORDER` list as a hardened contract — the backend's `FIXED_INTEGRATIONS` tuple is the backend half of that same contract.

---

## Code walkthrough

### Module-level constants

```python
FIXED_INTEGRATIONS = (
    "jira", "linear", "github", "gitlab", "zendesk", "intercom",
    "slack", "teams", "notion", "confluence", "figma", "gdrive",
    "stripe", "amplitude", "mixpanel", "posthog", "datadog", "sentry",
)
_FIXED_SET = set(FIXED_INTEGRATIONS)
```

The 18-tool product roster, declared once in exact strip order. `_FIXED_SET` is the O(1) membership gate used by all three index builders to reject out-of-product nodes (e.g. entity nodes with no integration, or a hypothetical future KG entry from an unlisted source). Both tuple (for ordered iteration) and set (for lookup) forms are kept at module scope.

---

### `_coerce_int(value)`

```python
def _coerce_int(value):
    """Best-effort non-negative int; None/garbage → 0. Never raises."""
```

Converts a count value from any representation (int, float string like `"5.0"`, `None`, unexpected type) to a non-negative integer. Falls back through `int(value)` → `int(float(value))` → `0`. Returns `0` for negative values. Used by `_plan_index` to read `scope_signals` and by `_events_source_index` to read event counts — both fields can arrive as strings or floats depending on JSON serialization path.

---

### `_plan_index(result)`

```python
def _plan_index(result):
    """integration -> its integration_plan entry (only valid, known integrations)."""
    plan = (result or {}).get("integration_plan") or {}
    out = {}
    for entry in safe(plan.get("integrations")):
        if not isinstance(entry, dict):
            continue
        name = entry.get("integration")
        if isinstance(name, str) and name in _FIXED_SET:
            out[name] = entry
    return out
```

Reads `result["integration_plan"]["integrations"]` (the R3.2 scored plan list) and returns a dict mapping integration name → plan entry dict. Strict guards: skips non-dict entries, skips integrations not in `_FIXED_SET`. This is the richest data source — plan entries carry `scope_signals` (how many KG signals from that integration were in scope), `streams` (the top streams queried), and `reasons` (human-readable scoring reasons). A plan entry with `scope_signals == 0` is excluded from the contributor set (it means the investigation looked at that tool but found nothing relevant — it stays dimmed).

---

### `_subgraph_index(result)`

```python
def _subgraph_index(result):
    """integration -> {"count": #nodes, "streams": sorted set} from subgraph.nodes."""
```

Reads `result["subgraph"]["nodes"]` (the PCST-bounded KG subgraph assembled during R7) and counts how many KG nodes belong to each known integration, collecting the distinct streams seen. Returns `{name: {"count": int, "streams": sorted_list}}`. Entity nodes (which have no `integration` field) are silently skipped by the `name not in _FIXED_SET` guard. This fallback path fires when a tool contributed subgraph nodes but its plan entry has `scope_signals == 0` (can happen when nodes entered via cross-integration entity linking rather than direct topic scoping).

---

### `_events_source_index(result)`

```python
def _events_source_index(result):
    """integration -> {"count": summed, "streams": sorted} from events.by_source.

    Each by_source row has key "integration/stream" + a count. We split on the FIRST
    '/' so a stream that itself contains '/' is preserved.
    """
```

Reads `result["events"]["by_source"]` from the intelligent event scan output and aggregates by integration. Each row has a `key` in `"integration/stream"` format; the code splits on the **first** `/` only (`key.split("/", 1)`) so stream names containing slashes are preserved intact. Sums `count` values per integration using `_coerce_int`. Returns `{name: {"count": summed_int, "streams": sorted_list}}`. This is the third-priority data source — fires when a tool contributed measurable events to the investigation but neither its plan signals nor subgraph nodes are available (e.g. event-only lookups).

---

### `build_coverage(result) -> dict`

The single public function. Takes the full investigation `result` dict and returns the coverage spec.

**Step 1 — build three indexes:**
```python
plan = _plan_index(result)
sub = _subgraph_index(result)
evt = _events_source_index(result)
```

**Step 2 — determine the contributor set (three-source union with evidence gate):**
```python
contributors = set(sub) | set(evt)
for name, entry in plan.items():
    if _coerce_int(entry.get("scope_signals")) > 0:
        contributors.add(name)
```

The gate is critical: subgraph nodes and event counts are direct evidence of contribution — any presence qualifies. Plan entries are candidates that the investigation ranked, but they only count if `scope_signals > 0`; a tool with a plan score of 0 signals was evaluated and found irrelevant, so it stays dimmed. This prevents the investigation's exploratory scoping (which ranks all 18 tools) from accidentally lighting up every chip.

**Step 3 — build the `contributed` list in fixed strip order:**

Iterates `FIXED_INTEGRATIONS` (never the arbitrary contributor set order) so the output is deterministic and the frontend strip order is stable across runs:

```python
for name in FIXED_INTEGRATIONS:
    if name not in contributors:
        continue
```

For each contributor, three fields are resolved with a **priority cascade**:

**`count` (records displayed on the chip):**
1. `scope_signals` from plan (preferred — directly measures investigation relevance)
2. subgraph node count (fallback)
3. events `by_source` summed count (last resort)

**`streams` (which data streams within the tool contributed):**
1. Plan's declared `streams` list (richest — includes all scored streams)
2. Subgraph node streams (grounded from actual retrieved nodes)
3. Events streams, prefixed as `"integration/stream"` (e.g. `"stripe/charges"`) to give the chip tooltip a readable label

**`reasons` (why this tool is lit — shown in the chip tooltip):**
1. Plan's scored `reasons` list (human-readable explanation from the R3.2 intent scoring)
2. Grounded fallback when only subgraph evidence exists: `"N nodes in retrieved subgraph"`
3. Grounded fallback when only event evidence exists: `"N events in scope"`

This three-tier fallback ensures every lit chip always has a machine-readable explanation — the UI tooltip is never empty.

**Step 4 — build `empty` list and assemble output:**
```python
empty = [name for name in FIXED_INTEGRATIONS if name not in contributed_names]

return {
    "total_tools": len(FIXED_INTEGRATIONS),   # always 18
    "contributed": contributed,
    "empty": empty,
    "trust_line": (
        f"Based on data from {len(contributed)} of "
        f"{len(FIXED_INTEGRATIONS)} connected sources."
    ),
}
```

`empty` preserves the fixed order too (list comprehension over `FIXED_INTEGRATIONS`). `trust_line` is a pre-formatted prose sentence so the frontend renders it verbatim without recomputing the ratio — one authoritative string, not a formula the frontend might mis-render.

---

## Data in → Data out

**Inputs (all from the `result` dict produced by the investigation pipeline):**

| Field | Source module | Used for |
|---|---|---|
| `result["integration_plan"]["integrations"][*]["integration"]` | `integration_plan.py` R3.2 | Tool name key |
| `result["integration_plan"]["integrations"][*]["scope_signals"]` | `integration_plan.py` | Primary contributor gate + count |
| `result["integration_plan"]["integrations"][*]["streams"]` | `integration_plan.py` | Chip tooltip streams (priority 1) |
| `result["integration_plan"]["integrations"][*]["reasons"]` | `integration_plan.py` | Chip tooltip reasons (priority 1) |
| `result["subgraph"]["nodes"][*]["integration"]` | KG read R7 PCST | Fallback contributor + count |
| `result["subgraph"]["nodes"][*]["stream"]` | KG read R7 PCST | Fallback streams (priority 2) |
| `result["events"]["by_source"][*]["key"]` | `events.intelligent_scan` | Fallback contributor + streams (priority 3) |
| `result["events"]["by_source"][*]["count"]` | `events.intelligent_scan` | Fallback count (priority 3) |

**Output: a `coverage` dict**

```python
{
    "total_tools": 18,
    "contributed": [
        {
            "integration": "stripe",      # str, name from FIXED_INTEGRATIONS
            "count": 47,                  # int, number of scoped records
            "streams": ["stripe/charges", "stripe/events"],   # list[str]
            "reasons": ["checkout & revenue impact"],          # list[str]
        },
        # ... one entry per contributing tool, in FIXED_INTEGRATIONS order
    ],
    "empty": ["linear", "gitlab", "teams", ...],  # tools queried, no data
    "trust_line": "Based on data from 5 of 18 connected sources.",
}
```

This dict is consumed unchanged by `composer.py` (placed in `ReportSpec["coverage"]`), then serialized to JSON and sent to the frontend where `CoverageStrip.js` renders it.

---

## The moat

**Grounded-only lit state — no false confidence.** A chip is only lit when real evidence exists in the result: either `scope_signals > 0` (the investigation's own KG scope touched that tool's records), or subgraph nodes from that tool entered the PCST-bounded reasoning graph, or that tool's events were measured by the evidence agent. The investigation's R3.2 scoring plan ranks all 18 tools for every query — without the `scope_signals > 0` gate, every investigation would show all 18 chips lit (since all tools are scored). The gate kills that false signal. A competitor copying the chip UI without this gate produces permanently misleading coverage displays.

**Three-source triangulation with explicit priority.** The same tool can leave traces in three different places in the result (plan, subgraph, events), and they represent different stages of the investigation pipeline. The explicit priority cascade (plan > subgraph > events) for both `count` and `streams` means the richest, most semantically meaningful representation always wins, while the fallback sources prevent a tool from going dark just because one data path missed it. This is non-trivial: a cross-integration entity link can bring a tool into the subgraph without it ever appearing in the plan's `scope_signals`.

**Deterministic, LLM-free, never raises.** The entire module is pure dict/list code — no model call, no network, no randomness. Output order is pinned to `FIXED_INTEGRATIONS` regardless of dict insertion order or contributor discovery order, so the coverage strip is identical on every re-render of the same result. `_coerce_int` and `safe()` ensure garbage values from any serialization path collapse to safe defaults, never raising. This makes the module safe to call in the synthesis hot path without defensive try/except wrappers elsewhere.

**Honest "silent source" accounting.** By explicitly listing every non-contributing tool in `empty` (in fixed order), the product shows users which sources were queried and found nothing — not just which ones contributed. This is a trust signal: the system is admitting the limits of its evidence rather than hiding them. The pre-formatted `trust_line` string makes this ratio impossible to mis-render on the frontend.

**Scale invariance.** Because the module reads only pre-aggregated counts from the result (never re-queries the KG or the 917k-row signal corpus), its runtime is O(18) regardless of corpus size. The cost is constant whether the KG has 2,000 nodes or 2 million.

---

## Website angle

- **"See exactly which tools informed every answer."** Every investigation surfaces a live 18-tool coverage strip showing lit vs dimmed sources — not a generic disclaimer, but a tool-by-tool, stream-by-stream breakdown of where the evidence came from. Concrete proof: hover any lit chip to see the exact streams queried and why that tool ranked for this investigation.

- **"Grounded confidence, not decoration."** A tool chip only lights up when it contributed real evidence — KG-scoped signals, subgraph nodes, or measured event counts. The coverage display is a ground-truth audit trail of the investigation, not a marketing claim about connected integrations.

- **"18-source accountability in one glance."** The trust line ("Based on data from N of 18 connected sources") is computed from verifiable evidence at the end of every investigation run, giving PMs an instant read on evidence breadth before they act on a recommendation.
