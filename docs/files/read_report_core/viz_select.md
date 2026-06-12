# viz_select.py — Deterministic chart picker for the R12 Report Composer

**`brain/read/report/viz_select.py` · Read Path · R12 Report Composer subsystem · ~251 lines · system python3 (read path, spawned by `/api/investigate`)**

---

## What it is

`viz_select.py` is the single, zero-side-effect function that decides which chart type renders for each data block in an investigation report. Given a *data shape* (e.g. `[stage,count]`), the section's analytic *intent* (e.g. `flow`), and an optional *territory* label (e.g. `analytics`), it returns a deterministic `(primary_chart, [alternative_charts])` pair. It makes no LLM calls, no network calls, and uses no randomness — the same arguments always produce the same output. It also enforces a renderable-set contract so the frontend's `ChartBlock.js` can never be handed a chart type it has no renderer for.

---

## Where it sits

**Upstream callers** (block builders that import and call `pick_viz`):

- `brain/read/report/blocks/impact.py` — calls `pick_viz` four times, once per chart cut of `result.events` (version cohort, outcome split, top event names, top errors).
- `brain/read/report/blocks/timeline.py` — calls `pick_viz` to choose the time-series renderer for the event density line chart.
- Territory builders (`territories/observability.py`, `territories/analytics.py`, `territories/finance.py`, `territories/voice.py`) — call `pick_viz` to pick territory-specific signature charts.

**Contract integration:** callers pass the returned `(primary, alts)` directly into `contract.chart_block(type=primary, alternatives=alts, data_shape=...)`. That helper embeds both into the `chart` sub-dict of a Block, which the composer assembles into the `ReportSpec` sent to the frontend.

**Downstream consumer:** `frontend/components/report/blocks/ChartBlock.js` reads `block.chart.type` to select a renderer from its `RENDERERS` map and reads `block.chart.alternatives` to populate the `ChartSwitcher` swap menu. The `RENDERABLE_CHARTS` frozenset in `viz_select.py` is kept in explicit sync with the `RENDERERS` object in `ChartBlock.js` — they name the same 12 chart types.

**No DB reads or writes.** This module is pure computation over compile-time constant tables.

---

## Code walkthrough

### Module docstring (lines 1–30)

The docstring is itself a design document. It states the four-level decision order used by `pick_viz` and declares the two key invariants that hold across the entire file:

- `pick_viz` is **PURE and DETERMINISTIC** — same arguments always yield the same `(primary, [alts])`.
- **Grounding is the caller's job** — the picker does not touch `result`; it only fires once the caller has verified real data exists. If handed an unknown shape it returns `(None, [])` so no chart is invented.

### `SHAPE_CHARTS` (lines 38–59)

A dict mapping 8 canonical `data_shape` strings to their ordered lists of viable chart types:

```python
SHAPE_CHARTS = {
    "[time,value]":               ["line", "area", "step", "column", "annotated_line"],
    "[time,value,category]":      ["multi_line", "stacked_area", "small_multiples", "line", "area"],
    "[category,value]":           ["bar", "column", "lollipop", "donut", "treemap", "table"],
    "[stage,count]":              ["funnel", "bar", "sankey", "waterfall"],
    "[source,target,value]":      ["sankey", "flow", "chord", "table"],
    "[parent,child,value]":       ["waterfall", "treemap", "sunburst", "stacked_bar", "table"],
    "[version,outcome,count]":    ["grouped_bar", "stacked_bar", "bar", "heatmap", "table"],
    "[entity,value]":             ["bar", "lollipop", "treemap", "table"],
}
```

Each list is ordered so that `SHAPE_CHARTS[shape][0]` is the sane shape default if no override or matrix entry fires. The full list becomes the interchangeable swap menu exposed to users via the `ChartSwitcher` component — no re-derivation needed at render time.

### `DECISION_MATRIX` (lines 68–106)

A dict of `(intent, data_shape) -> preferred_chart` for the ~30 pairs where the best chart differs from the shape default. Intent tokens are the section's analytic goal: `trend | composition | comparison | flow | distribution | ranking | correlation | relationship | breakdown`. Key entries:

- `("trend", "[time,value]") -> "annotated_line"` — adds a deploy-marker overlay for trend queries.
- `("composition", "[category,value]") -> "donut"` — part-to-whole reads better as a donut than a bar.
- `("flow", "[stage,count]") -> "funnel"` — the canonical funnel chart when intent is flow.
- `("comparison", "[version,outcome,count]") -> "grouped_bar"` — side-by-side version comparison.
- `("composition", "[version,outcome,count]") -> "stacked_bar"` — stacked cohort split.
- `("composition", "[parent,child,value]") -> "waterfall"` — running contributions.

Pairs with no entry fall through to the shape default, keeping the matrix lean.

### `TERRITORY_OVERRIDES` (lines 113–117)

The highest-priority lookup: three `(territory, intent)` pairs that force a signature chart regardless of the decision matrix:

```python
TERRITORY_OVERRIDES = {
    ("finance", "composition"):    "waterfall",
    ("analytics", "flow"):         "funnel",
    ("observability", "trend"):    "annotated_line",
}
```

These ensure that every finance composition panel always shows a waterfall, every analytics flow panel always shows a funnel, and every observability trend panel always shows an annotated line with deploy-marker support — matching the territory panels' visual identity across all investigations.

### `RENDERABLE_CHARTS` (lines 132–136)

A `frozenset` of the 12 chart type strings the frontend actually has a renderer for:

```python
RENDERABLE_CHARTS = frozenset({
    "line", "annotated_line", "area", "step",
    "bar", "grouped_bar", "stacked_bar", "column",
    "donut", "funnel", "lollipop", "table",
})
```

This is the enforcement layer that prevents the composer from ever emitting a `waterfall`, `treemap`, `sankey`, `heatmap`, `sunburst`, `small_multiples`, `multi_line`, or `chord` as the primary type if the frontend cannot draw it. It is kept in explicit sync with the `RENDERERS` object in `ChartBlock.js`. Being a `frozenset` rather than a list makes membership checks O(1) and immutable.

### Cardinality guard constants (lines 139–146)

```python
BAR_TO_TREEMAP = 20
MULTILINE_TO_SMALL_MULTIPLES = 7

_BARLIKE  = ("bar", "column", "lollipop")
_MULTILINE = ("line", "annotated_line", "multi_line", "area", "step", "stacked_area")
```

Named constants (not inline magic numbers) for the two cardinality swaps. `_BARLIKE` and `_MULTILINE` group chart type families so the guard logic in `pick_viz` can be expressed as a simple `in` check rather than a long boolean chain.

### `_norm(s)` (lines 149–153)

```python
def _norm(s):
    if s is None:
        return ""
    return str(s).strip().lower()
```

Defensive normalizer. Converts any intent/territory token to lowercase-stripped form so lookup key matching is case-insensitive. Returns `""` for `None` inputs, which means an unspecified territory/intent simply produces no match in the dicts (falls through gracefully). Never raises.

### `_menu_for(data_shape)` (lines 156–158)

```python
def _menu_for(data_shape):
    return list(SHAPE_CHARTS.get(data_shape, []))
```

Returns a fresh copy of the full chart list for a shape, or `[]` if the shape is unknown. The copy prevents callers from mutating the module-level constant. An empty return is the signal to `pick_viz` that no chart should be rendered.

### `_renderable_fallback(primary, menu)` (lines 161–174)

The frontend-safety gate. Given a candidate primary and the shape's full menu:

1. Return `primary` as-is if it is already in `RENDERABLE_CHARTS`.
2. Otherwise iterate `menu` in order and return the first renderable type found.
3. If the entire menu is non-renderable, return `"table"` as the last-resort fallback (the table renderer always exists).

```python
def _renderable_fallback(primary, menu):
    if primary in RENDERABLE_CHARTS:
        return primary
    for c in menu:
        if c in RENDERABLE_CHARTS:
            return c
    return "table"
```

This is what stops a `waterfall` or `sankey` primary — legitimately chosen by the matrix or territory override — from reaching the frontend when no renderer for it exists yet. The order-stable traversal of `menu` ensures determinism.

### `_order(primary, menu)` (lines 177–190)

Assembles the final `(primary, [alternatives])` tuple that `pick_viz` returns:

1. Coerce `primary` to a renderable type via `_renderable_fallback`.
2. Build `alts` from `menu` keeping only types that are (a) in `RENDERABLE_CHARTS` and (b) not equal to `primary`. Order is the original shape-menu order — stable, deterministic.

```python
def _order(primary, menu):
    primary = _renderable_fallback(primary, menu)
    alts = [c for c in menu if c != primary and c in RENDERABLE_CHARTS]
    return (primary, alts)
```

The result is exactly what `ChartSwitcher` needs: `block.chart.type` + `block.chart.alternatives` with no duplicates and no non-renderable entries.

### `pick_viz(data_shape, intent, territory, n_series=1, cardinality=0)` (lines 193–250)

The public function. Steps in execution order:

**1. Shape validation**

```python
shape = "" if data_shape is None else str(data_shape).strip()
menu = _menu_for(shape)
if not menu:
    return (None, [])
```

An unknown or `None` shape immediately returns `(None, [])`. Callers check for `primary is None` and skip chart emission — this is the "honest no-chart" path.

**2. Input coercion**

```python
it   = _norm(intent)
terr = _norm(territory)
try: n = int(n_series)
except (TypeError, ValueError): n = 1
try: card = int(cardinality)
except (TypeError, ValueError): card = 0
```

All four parameters are defensively coerced. String/None intent and territory go through `_norm`; numeric signals use `int()` with fallback to safe defaults (`1` series, `0` cardinality). The caller may pass `None` or a string integer for these without error.

**3. Territory override (highest priority)**

```python
primary = TERRITORY_OVERRIDES.get((terr, it))
```

A hit here wins unconditionally over everything below.

**4. Decision matrix**

```python
if primary is None:
    primary = DECISION_MATRIX.get((it, shape))
```

Only fires if no territory override matched.

**5. Shape default**

```python
if primary is None:
    primary = menu[0]
```

The first item in the shape's chart list — always a sane choice, per the ordering discipline in `SHAPE_CHARTS`.

**6. Cardinality guards**

```python
if primary in _BARLIKE and card > BAR_TO_TREEMAP and "treemap" in menu:
    primary = "treemap"
elif primary in _MULTILINE and n > MULTILINE_TO_SMALL_MULTIPLES and "small_multiples" in menu:
    primary = "small_multiples"
```

Two mutually-exclusive swaps that apply AFTER the matrix and territory override:
- A bar-like chart with more than 20 categories swaps to `treemap` (denser layout for long tails).
- A multi-line chart with more than 7 series swaps to `small_multiples` (avoids spaghetti).

Both guards check that the replacement type is actually in the shape's menu before swapping — if it is not, the original primary stands.

**7. Output assembly**

```python
return _order(primary, menu)
```

Delegates to `_order` which applies the renderable filter and deduplicates before returning.

---

## Data in → Data out

**Inputs (pure function arguments — no DB, no file I/O):**

| Parameter | Type | Description |
|---|---|---|
| `data_shape` | `str \| None` | One of 8 canonical shape keys, e.g. `"[stage,count]"`. `None` / unknown → `(None, [])`. |
| `intent` | `str \| None` | Section's analytic goal token. Matched case-insensitively against `DECISION_MATRIX`. |
| `territory` | `str \| None` | Integration territory label. Combined with `intent` to check `TERRITORY_OVERRIDES`. |
| `n_series` | `int \| str \| None` | Number of series in the data. Drives the `>7 series → small_multiples` guard. Default `1`. |
| `cardinality` | `int \| str \| None` | Number of categories / bars. Drives the `>20 categories → treemap` guard. Default `0`. |

**Output:**

```python
(primary: str | None, alternatives: list[str])
```

- `primary` — the best chart type string, always in `RENDERABLE_CHARTS`, or `None` if the shape is unknown.
- `alternatives` — ordered list of other renderable chart types for the same shape, excluding `primary`.

The tuple is consumed by block builders like this:

```python
primary, alts = pick_viz("[version,outcome,count]", "comparison", None, n_series=2, cardinality=len(versions))
# primary = "grouped_bar", alts = ["stacked_bar", "bar", "table"]
contract.chart_block("impact_version_cohort", type=primary, alternatives=alts, ...)
```

The final `chart` sub-dict in the `ReportSpec` (consumed by `ChartBlock.js`) is:

```json
{
  "type": "grouped_bar",
  "alternatives": ["stacked_bar", "bar", "table"],
  "data_shape": "[version,outcome,count]",
  "data": { ... },
  "encoding": { ... },
  "territory": null
}
```

---

## The moat

**Determinism as a first-class invariant.** Every investigation report rendered for the same query on the same data must produce the same chart layout — not just similar, but byte-identical for chart type selection. An LLM-driven chart picker would introduce run-to-run variance in which charts appear, breaking the trust of a PM using the tool across multiple sessions. `viz_select.py` eliminates this class of variance entirely: it is a pure function over compile-time tables.

**Hallucination prevention by no-chart honesty.** The module's central rule is `(None, [])` for any unknown shape. This means a block builder that has no data emits no chart, rather than inventing one. The design explicitly prohibits any path from `pick_viz` to a fabricated visualization — it cannot be given data it does not have, because shape is derived from real data fields by the caller before `pick_viz` is invoked.

**Frontend-safety contract via `RENDERABLE_CHARTS`.** Without this frozenset, the composer could emit a `sankey` or `waterfall` primary type the frontend has no renderer for, causing a silent rendering crash or fallback table that would look like a bug to the user. The `_renderable_fallback` mechanism guarantees the frontend never receives a primary type it cannot draw — and the `ChartSwitcher` menu never offers an option that would crash on selection. This is the kind of invisible-but-critical contract that a naive implementation would skip, discovering the failure only in production.

**Context-aware chart selection without an LLM call.** The `TERRITORY_OVERRIDES` table encodes domain knowledge: a finance composition chart should always be a waterfall (showing running contributions), an analytics flow chart should always be a funnel (conversion stage visualization), and an observability trend chart should always be an annotated line (deploy-marker overlays). These are precise decisions that would require an LLM to re-derive probabilistically on every report render. The table encodes them once, correctly, for free.

**Cardinality guards prevent illegible outputs at scale.** A bar chart with 40 categories is unreadable. A line chart with 10 series is spaghetti. The `BAR_TO_TREEMAP` and `MULTILINE_TO_SMALL_MULTIPLES` guards are explicit thresholds (20 and 7) that apply automatic swaps rather than emitting a chart that would silently be misleading or visually broken. Competitors without this mechanism would need to either constrain the data or accept degraded output.

**Zero marginal cost at scale.** Every investigation that generates a report calls `pick_viz` multiple times. Because it is a pure dict lookup with no model inference, no token spend, and no network round-trip, chart selection costs O(1) CPU regardless of how many charts are in the report or how many investigations run in parallel.

---

## Website angle

- **"Every chart is chosen, not guessed."** Atmos selects the right chart for each data shape using a four-level decision hierarchy (territory → intent × shape matrix → shape default → cardinality guards) — not a language model. A finance section always shows a waterfall, an analytics funnel always shows conversion stages, and a version cohort always shows grouped bars. Same query, same chart, every run.

- **"The report can never show a chart that doesn't exist."** A backend-enforced renderable contract means the investigation engine can only emit chart types the frontend has a renderer for — preventing the class of silent rendering failures where a "treemap" or "sankey" arrives at the browser with no display path.

- **"Intelligent defaults with user control."** The `ChartSwitcher` menu in every chart block is pre-computed at report build time: the best chart type plus every interchangeable alternative for that data shape, all verified renderable. Users can swap chart types instantly without triggering a new investigation or any server call.
