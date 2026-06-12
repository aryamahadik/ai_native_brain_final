# finance.py — Stripe "$ impact" territory panel builder

**Location:** `brain/read/report/territories/finance.py` · **Subsystem:** R12 Report Composer → Territory layer · **~385 lines** · **Process:** system python3 read-path (spawned by `/api/investigate` SSE endpoint, pure read — never writes to any DB)

---

## What it is

`finance.py` is the revenue-impact territory panel builder for the R12 Report Composer. When a user asks an investigation question and Stripe is in scope, this module translates the investigation's `result.events` data into a grounded "$  impact" report section — showing failed-charge dollars by decline reason, per-stream charge amounts, and (when subscription movement data exists) an MRR waterfall. The module is strictly grounded: it will not produce a single dollar figure from anything other than an explicit numeric amount field on a real charge or source row. If Stripe is in scope but the event data carries no dollar amounts (e.g. the investigation retrieved charge *counts* but no `amount` fields), this module returns `None` and the entire section is suppressed rather than fabricated.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections()` — the fixed-order section builder that gates each territory on what tools are actually in scope. `finance_build` is the builder for the `"territory-finance"` section slot, gated on `"stripe" in scoped`.

**Calls into:**
- `brain/read/report/contract.py` — for `safe()`, `_clean()`, `block()`, and `chart_block()`, the shared helpers that produce consistent, JSON-serializable block dicts.
- `brain/read/report/viz_select.py` → `pick_viz()` — the pure, deterministic chart-type picker that maps a `(data_shape, intent, territory)` triple to a primary chart type and its interchangeable alternatives. For `(finance, composition)` this produces a `"waterfall"` territory override for the MRR block and a renderable fallback (`"bar"` or `"donut"`) for the failed-charge block.

**Upstream context supplied by `composer.py`:**
- `result.events` — the structured event-intelligence output from the investigation's evidence agent, carrying `sample_failures`, `by_source`, `mrr_movements`, and related sub-keys.
- `ctx.scoped_tools` — set of integration names confirmed in scope; used for the gate check.
- `result.integration_plan` — fallback for when `scoped_tools` was assembled without Stripe explicitly listed.

**Returns to `sections.py`:**
A panel wrapper dict `{"title": "$ impact", "blocks": [...], "territory": "stripe"}` or `None`. `sections.py`'s `_territory_blocks()` unwraps the inner `blocks` list and feeds it into a `C.section()` call with id `"territory-finance"`, layer 2 (collapsed accordion), title "Revenue impact", and provenance `["stripe"]`.

**No DB access, no network calls, no LLM, no randomness.** This module is purely a deterministic transformer from a pre-built result dict to a report-spec block list.

---

## Code walkthrough

### Module-level constants

```python
_STRIPE = "stripe"
```
The integration identity string. All gate checks and row-classification checks compare against this constant — no string literals elsewhere in the file.

```python
_AMOUNT_FIELDS = (
    "amount_usd", "amount_dollars", "amount",
    "value_usd", "value", "net", "gross", "revenue", "total_amount",
    "amount_cents", "amount_in_cents", "value_cents",
)
```
An ordered priority list of field names that carry a real money amount on a charge or failure row. Preference order matters: `amount_usd` beats the generic `amount` which beats `value`, which beats `net`/`gross`. The three `*_cents` suffixes are detected and divided by 100 to convert to dollars. The explicit enumeration prevents the module from accidentally treating an event-count field as money.

```python
_MRR_MOVE_FIELDS = (
    "new", "new_mrr", "expansion", "expansion_mrr", "contraction",
    "contraction_mrr", "churn", "churned", "churn_mrr", "reactivation",
    "reactivation_mrr", "downgrade", "upgrade",
)
_MRR_CONTAINER_KEYS = ("mrr_movements", "mrr_movement", "subscription_movements",
                       "mrr", "mrr_waterfall", "subscriptions")
```
Enumeration of subscription-movement bucket names (for the MRR waterfall) and the top-level container key names under which they might appear in `result.events`. The MRR waterfall is only emitted when at least one of these movement keys is present with a non-zero value.

---

### `_num(v)` — coerce to number or None

```python
def _num(v):
    if isinstance(v, bool): return None
    if isinstance(v, (int, float)): return v
    if isinstance(v, str):
        s = v.strip().replace(",", "")
        if s[:1] in "$€£": s = s[1:].strip()
        ...
        return float(s) if ("." in s or "e" in s.lower()) else int(s)
    return None
```

A defensive type coercer. Key design decisions:
- **Booleans are rejected first** (`True`/`False` are subclasses of `int` in Python; without this guard, `True` → 1 and `False` → 0, which would seed fake bars).
- **Currency symbols stripped:** `$49.00`, `€1200`, `£500` all parse cleanly.
- **Comma-thousands stripped:** `"4,900"` → `4900`.
- **Float vs int distinction:** uses presence of `.` or `e` to preserve the original type.
- Returns `None` on any failure — never raises, so a bad field never crashes the composer.

---

### `_amount(row)` — real dollar amount from a charge row, or None

```python
def _amount(row):
    if not isinstance(row, dict): return None
    for f in _AMOUNT_FIELDS:
        if f not in row: continue
        n = _num(row.get(f))
        if n is None or n <= 0: continue
        if f.endswith("cents"): n = n / 100.0
        return round(float(n), 2)
    return None
```

The core grounding function. Iterates `_AMOUNT_FIELDS` in priority order, calls `_num()`, and enforces:
- **Positive-only:** `n <= 0` → `None`. A zero or negative amount cannot represent a real charge for the "$ impact" story. This prevents a row where `amount=0` (e.g. a free trial) from being counted.
- **Cents conversion:** fields ending in `"cents"` are divided by 100.0 to normalize to dollars.
- **`round(..., 2)`:** ensures clean two-decimal dollar representation.

If no field in the priority list yields a clean positive number, returns `None` — the row is silently dropped from all downstream aggregation.

---

### `_is_stripe_money_row(row)` — identity + money dual gate

```python
def _is_stripe_money_row(row):
    if not isinstance(row, dict): return False
    if row.get("integration") != _STRIPE: return False
    return _amount(row) is not None
```

Both conditions must hold: the row must be a Stripe row (`integration == "stripe"`) AND carry a real money amount. This is the single filter applied to `sample_failures` rows before any aggregation.

---

### `_decline_reason(row)` — extract decline label with stable fallback

```python
def _decline_reason(row):
    for f in ("error", "decline_reason", "failure_reason", "failure_message",
              "failure_code", "outcome_reason"):
        lbl = contract._clean(row.get(f))
        if lbl: return lbl
    return "Unspecified"
```

Iterates a priority list of decline/error field names in preference order (most specific first: `error` beats `decline_reason` beats `failure_code`). Each candidate is run through `contract._clean()` to strip any LLM-leaked markdown. If no field yields a non-empty clean string, falls back to `"Unspecified"` — a stable bucket label rather than `None`, so amounts are never silently dropped from aggregation.

---

### `_failed_charge_rows(events)` — ground the failed-charge list

```python
def _failed_charge_rows(events):
    out = []
    for r in contract.safe(events.get("sample_failures")):
        if not _is_stripe_money_row(r): continue
        amt = _amount(r)
        out.append({"reason": _decline_reason(r), "amount": amt})
    return out
```

Walks `events.sample_failures` (the only per-row failure list in the contract). For each row that passes the `_is_stripe_money_row` gate, emits `{"reason": ..., "amount": ...}`. `contract.safe()` ensures a missing or null `sample_failures` key collapses to `[]` without error. The result is a clean list of `(reason, dollar_amount)` pairs for downstream aggregation.

---

### `_by_source_stripe_money(events)` — secondary source for richer fixtures

```python
def _by_source_stripe_money(events):
    out = []
    for r in contract.safe(events.get("by_source")):
        if not isinstance(r, dict): continue
        key = contract._clean(r.get("key"))
        if not key.startswith(_STRIPE + "/"): continue
        amt = _amount(r)
        if amt is None: continue
        out.append({"label": key, "amount": amt})
    return out
```

Handles the `events.by_source` list, which normally contains `{key, count, pct}` tuples — event *counts*, not dollars. This function only fires if a row additionally carries a real amount field (a richer future fixture shape). The `key.startswith("stripe/")` check limits to Stripe source streams. On the current checkout fixture where `by_source` carries only counts, this returns `[]` and has no effect. The docstring explicitly notes "count is an event count, never dollars" — the design decision is documented at the call site.

---

### `_mrr_movements(events)` — extract subscription-movement buckets

```python
def _mrr_movements(events):
    rows = []
    for ck in _MRR_CONTAINER_KEYS:
        cont = events.get(ck)
        if isinstance(cont, dict):
            for f in _MRR_MOVE_FIELDS:
                if f in cont:
                    n = _num(cont.get(f))
                    if n is not None and n != 0:
                        rows.append({"label": f.replace("_mrr", "").replace("_", " ").strip(),
                                     "amount": round(float(n), 2)})
        elif isinstance(cont, list):
            for item in cont:
                ...
                rows.append({"label": lbl, "amount": round(float(amt), 2)})
    return rows
```

Handles two container shapes:
1. **Dict container** (e.g. `mrr_movements: {"new": 12000, "churn": -3000}`): iterates `_MRR_MOVE_FIELDS` inside it, coerces each to a number, filters zero-values, and produces a `{"label", "amount"}` pair. Label cleanup: `"contraction_mrr"` → `"contraction"` (strips `_mrr` suffix and replaces underscores with spaces).
2. **List container** (e.g. `mrr_movements: [{"type": "new", "amount": 12000}, ...]`): iterates items, extracts `type`/`label`/`movement`/`name` for the label and `amount`/`mrr`/`value` for the value.

Both paths enforce `n != 0` — zero movements are silently excluded so a zero-value bucket never appears in the waterfall. Sign is preserved (contraction and churn are negative, feeding a proper waterfall chart).

Returns `[]` when none of the container keys exist in `events` — the checkout fixture case.

---

### `_decline_breakdown_block(failed_rows)` — the primary failed-charge chart

```python
def _decline_breakdown_block(failed_rows):
    if not failed_rows: return None
    agg = {}       # reason -> [dollars, count]
    order = []     # first-seen order for deterministic tie-breaks
    for r in failed_rows:
        reason = r["reason"]
        if reason not in agg:
            agg[reason] = [0.0, 0]
            order.append(reason)
        agg[reason][0] += r["amount"]
        agg[reason][1] += 1
    rows = [
        {"label": reason, "value": round(agg[reason][0], 2), "count": agg[reason][1]}
        for reason in order
    ]
    rows.sort(key=lambda x: (-x["value"], x["label"]))
    ...
    primary, alts = pick_viz("[category,value]", "composition", _STRIPE, ...)
```

The aggregation stage:
- **Two-pass design:** first pass builds `agg` (reason → `[dollar_sum, count]`) using `order` to track insertion order for deterministic tie-breaking; second pass produces the `rows` list and sorts.
- **Sort key:** `(-value, label)` — highest dollar impact first, then alphabetical label for ties. Deterministic across runs.
- Carries both `"value"` (dollars) and `"count"` (number of charges) per row so the chart label can be audited.
- `total` and `n_charges` are computed for the human-readable `reason` string (e.g. `"$4,900.00 across 3 failed charge(s), grouped by the decline reason on each stripe charge."`).
- `pick_viz("[category,value]", "composition", "stripe", ...)` → for `composition` intent with `[category,value]` shape, the decision matrix maps to `"donut"`, but since `"donut"` is in `RENDERABLE_CHARTS`, the primary is `"donut"` with alternatives `["bar", "column", "lollipop", "treemap", "table"]` (all filtered to renderable ones). The MRR waterfall uses `"[parent,child,value]"` with `composition` → territory override forces `"waterfall"`, but since `"waterfall"` is not in `RENDERABLE_CHARTS`, `_renderable_fallback` swaps it to the first renderable in the menu, which is `"stacked_bar"`.
- If `pick_viz` returns `(None, [])` (unknown shape), returns `None` — no chart rather than a broken one.

Emits a `chart_block` with id `"fin-failed-charges"`, `data_shape="[category,value]"`, title `"Failed-charge $ by decline reason"`, `data={"rows": rows, "total": total, "unit": "USD"}`, encoding `{x: "value", y: "label", color: "label"}`, `territory="stripe"`, `layer=2`.

---

### `_source_money_block(source_rows)` — per-stream charge amounts

```python
def _source_money_block(source_rows):
    if not source_rows: return None
    rows = [{"label": r["label"], "value": r["amount"]} for r in source_rows]
    rows.sort(key=lambda x: (-x["value"], x["label"]))
    total = round(sum(x["value"] for x in rows), 2)
    primary, alts = pick_viz("[category,value]", "composition", _STRIPE, ...)
```

Mirrors `_decline_breakdown_block` but for `by_source` rows that carry explicit amount fields. Uses the same `(-value, label)` sort, same `pick_viz` call, same `data_shape`. Emits chart id `"fin-source-money"`, title `"Charge $ by stripe stream"`. Returns `None` if `source_rows` is empty — which is the case on the current fixture since `by_source` carries only event counts.

---

### `_mrr_waterfall_block(moves)` — subscription MRR waterfall

```python
def _mrr_waterfall_block(moves):
    if not moves: return None
    net = round(sum(m["amount"] for m in moves), 2)
    primary, alts = pick_viz("[parent,child,value]", "composition", _STRIPE, ...)
    return contract.chart_block(
        "fin-mrr-waterfall",
        type=primary,
        data_shape="[parent,child,value]",
        title="MRR movement",
        reason=f"Subscription MRR movements; net ${net:,.2f}.",
        data={"steps": moves, "net": net, "unit": "USD"},
        encoding={"x": "label", "y": "amount", "color": "label"},
        territory=_STRIPE, layer=2,
    )
```

The territory override in `viz_select.TERRITORY_OVERRIDES` maps `("finance", "composition")` to `"waterfall"` — this is the block designed to trigger that override. Since `"waterfall"` is not in `RENDERABLE_CHARTS`, the `_renderable_fallback` swaps it to the first renderable chart in the `[parent,child,value]` menu: `"stacked_bar"`. The `data.steps` carries signed amounts (negative for churn/contraction) so the frontend can render a proper waterfall or stacked bar. `net` is the algebraic sum, explicitly labeled. Returns `None` when `moves` is empty — never an empty waterfall chart.

---

### `build(result, ctx)` — the public entry point and gate

```python
def build(result, ctx):
    result = result or {}
    ctx = ctx or {}
    events = result.get("events") or {}

    # Gate 1: stripe in scope
    scoped = set(ctx.get("scoped_tools") or set())
    if _STRIPE not in scoped:
        plan = result.get("integration_plan") or {}
        plan_ints = {
            contract._clean(i.get("integration"))
            for i in contract.safe(plan.get("integrations"))
            if isinstance(i, dict)
        }
        plan_ints |= set(contract.safe(plan.get("telemetry_tools")))
        if _STRIPE not in plan_ints:
            return None

    # Gate 2: real $ fields present
    failed_rows = _failed_charge_rows(events)
    source_rows = _by_source_stripe_money(events)
    moves = _mrr_movements(events)
    if not failed_rows and not source_rows and not moves:
        return None

    blocks = []
    db = _decline_breakdown_block(failed_rows)
    if db: blocks.append(db)

    sb = _source_money_block(source_rows)
    if sb: blocks.append(sb)

    wf = _mrr_waterfall_block(moves)
    if wf:
        blocks.append(wf)
    elif blocks:
        # Honest gap note
        blocks.append(contract.block(
            "fin-no-mrr", "prose",
            title="No MRR waterfall",
            reason="Honest gap note — no subscription-movement dollars in the data.",
            text=("No MRR waterfall is shown: the analyzed stripe data contains no "
                  "subscription movements (new / expansion / contraction / churn), "
                  "only the failed-charge amounts above."),
            layer=2,
        ))

    if not blocks:
        return None

    return {"title": "$ impact", "blocks": blocks, "territory": _STRIPE}
```

The two-gate structure is the hallucination firewall in action:

**Gate 1 — Stripe in scope:** Checks `ctx.scoped_tools` first. If Stripe is not in `scoped_tools`, falls back to `result.integration_plan.integrations` and `integration_plan.telemetry_tools`. This dual-path ensures the gate works even when the composer's `_scoped_tools()` function was assembled from a partially-formed result (the plan still records the intended scope). If Stripe is neither in `scoped_tools` nor in the plan, returns `None` immediately.

**Gate 2 — Real dollar amounts present:** After all three data extractions (`_failed_charge_rows`, `_by_source_stripe_money`, `_mrr_movements`) return empty, returns `None`. This is the O1 ground rule: a Stripe investigation that retrieved charge *counts* but no amount fields produces no "$ impact" panel — the event counts are not dollars and are never coerced into dollar bars.

**Honest gap note:** When `failed_rows` or `source_rows` produced blocks (i.e. some dollar content exists) but `moves` is empty (no MRR movement data), a prose block with id `"fin-no-mrr"` is appended. It explicitly tells the reader why the MRR waterfall is absent — "the analyzed stripe data contains no subscription movements" — rather than silently omitting it or, worse, fabricating it from the charge counts.

**Return shape:** `{"title": "$ impact", "blocks": [...], "territory": "stripe"}`. `sections.py`'s `_territory_blocks()` unwraps `blocks` from this wrapper and feeds them into a full `C.section()` call with the section id `"territory-finance"`, layer 2, title "Revenue impact", and provenance `["stripe"]`.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Role |
|---|---|---|---|
| `result.events` | `sample_failures` | `list[dict]` | Per-row Stripe failure records; each row is checked for `integration=="stripe"` and a positive amount field |
| `result.events` | `by_source` | `list[dict]` | Per-source aggregate rows; used only if a row carries an explicit amount field (not the `count` field) |
| `result.events` | `mrr_movements` / `mrr_movement` / `subscription_movements` / `mrr` / `mrr_waterfall` / `subscriptions` | `dict` or `list[dict]` | Subscription movement buckets for the MRR waterfall |
| `ctx.scoped_tools` | — | `set[str]` | Gate: is `"stripe"` in scope? |
| `result.integration_plan` | `integrations`, `telemetry_tools` | `list` | Fallback gate when `scoped_tools` was assembled without Stripe |
| `contract._clean(text)` | — | `str` | Markdown-stripped label for decline reasons and chart titles |
| `viz_select.pick_viz(...)` | — | `(str, list[str])` | Deterministic chart-type selection |

### Outputs

`build()` returns one of:

**`None`** — when Stripe is not in scope, or Stripe is in scope but no dollar-amount fields exist on any event row.

**Panel dict** (when grounded data is present):
```python
{
    "title": "$ impact",
    "territory": "stripe",
    "blocks": [
        # one or more of:
        {
            "id": "fin-failed-charges",
            "kind": "chart",
            "title": "Failed-charge $ by decline reason",
            "reason": "$4,900.00 across 3 failed charge(s), ...",
            "chart": {
                "type": "donut",           # or "bar" / "column" / "lollipop" / "table"
                "alternatives": ["bar", "column", "lollipop", "table"],
                "data_shape": "[category,value]",
                "data": {"rows": [{"label": "insufficient_funds", "value": 2400.00, "count": 1}, ...],
                         "total": 4900.00, "unit": "USD"},
                "encoding": {"x": "value", "y": "label", "color": "label"},
                "territory": "stripe"
            },
            "layer": 2
        },
        {
            "id": "fin-source-money",          # only if by_source carries amount fields
            ...
        },
        {
            "id": "fin-mrr-waterfall",          # only if MRR movement data exists
            "kind": "chart",
            "chart": {
                "type": "stacked_bar",          # waterfall override → renderable fallback
                "data": {"steps": [{"label": "new", "amount": 12000.0}, ...],
                         "net": 8500.00, "unit": "USD"},
                ...
            }
        },
        {
            "id": "fin-no-mrr",                # only when failed/source blocks rendered but no movements
            "kind": "prose",
            "title": "No MRR waterfall",
            "text": "No MRR waterfall is shown: ...",
            "layer": 2
        }
    ]
}
```

The wrapper dict is consumed by `sections.py`'s `_territory_blocks()`, which extracts `blocks` and feeds them into:
```python
C.section("territory-finance", "chart", title="Revenue impact",
          blocks=t_blocks, layer=2, territory="finance",
          reason="Failed-charge and decline data from Stripe.",
          provenance=["stripe"], confidence=conf)
```

---

## The moat

**No fabricated dollar figures.** The dominant failure mode in LLM-driven analytics is presenting event *counts* as dollar amounts when a `count` field and an `amount` field coexist on the same row. `finance.py` closes this at the type level: `_amount()` only reads from `_AMOUNT_FIELDS` (an explicit allowlist), enforces `n > 0`, converts cents to dollars, and the `_is_stripe_money_row` dual gate requires both `integration=="stripe"` AND a real amount. The `_by_source_stripe_money` function explicitly documents in its docstring: "``count`` is an event count, never dollars" — the design decision is recorded as a named invariant, not a comment, so any future maintainer who tries to loosen this gate sees the intent immediately.

**Honest omissions over silent gaps.** When the finance panel has charge-level data but no MRR movement data, it explicitly renders a prose block that says so: `"the analyzed stripe data contains no subscription movements (new / expansion / contraction / churn), only the failed-charge amounts above."` A competitor system would silently omit the waterfall or — worse — build one from charge counts. This system names the gap, which is auditable and PM-facing.

**Two independent gates prevent a scoped-but-empty hallucination.** Gate 1 (Stripe in scope) ensures the panel only appears for Stripe investigations. Gate 2 (real dollar fields) ensures that a Stripe investigation which retrieved only event counts — such as the checkout fixture — produces `None` from `build()`, suppressing the entire "Revenue impact" section. These are independent because a future investigation might scope Stripe but retrieve only event-name telemetry with no charge records; both gates must pass independently.

**Deterministic aggregation.** The `agg` dict in `_decline_breakdown_block` uses an explicit `order` list (first-seen insertion order) to seed the final `rows` list before sorting by `(-value, label)`. This ensures identical input → identical bar order across runs, regardless of dict iteration order in the Python runtime. No randomness, no LLM, no network — same events in, same chart out.

**Cost is zero beyond the read.** The entire module runs in pure Python with no model inference, no embeddings, no network calls. The investigation's evidence agent already did the expensive work of retrieving and classifying event rows. This module is O(n) over the number of failure rows in `sample_failures` with trivially cheap field lookups. At 100k+ events this remains fast because `sample_failures` is a bounded sample, not a full scan.

**Cross-integration grounding is preserved upstream.** The `result.events` dict this module reads was produced by `events.intelligent_scan`, which is TOPIC-FIRST and graph-grounded (survivor entity traversal, not a full cosine scan). By the time `finance.py` runs, the Stripe failure rows have already been filtered to those structurally tied to the incident's entities and topics. `finance.py` does not need to filter further — it trusts the upstream grounding and focuses solely on dollar-field fidelity.

---

## Website angle

- **"We show you real dollars, not event counts."** The "$ impact" panel in Atmos only appears when the investigation retrieved explicit charge amount fields from Stripe — and it explicitly calls out when subscription-movement data is absent rather than fabricating an MRR chart. Every dollar figure is traceable to a specific field on a specific charge record.

- **"No blank charts, no fabricated numbers."** The dual-gate design (`stripe in scope` AND `real dollar fields present`) means the revenue panel either appears with fully grounded data or disappears entirely with an honest explanation. A PM sees either accurate revenue impact or a clear statement of why it cannot be shown — never a misleading placeholder.

- **"Decline-reason breakdown, automatically."** When Stripe failure rows carry decline codes (`insufficient_funds`, `card_declined`, `do_not_honor`), Atmos aggregates the dollar exposure per reason and ranks by impact in a single investigation — no Stripe dashboard, no SQL query, no analyst required.
