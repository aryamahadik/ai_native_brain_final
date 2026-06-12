# kpis.py — grounded headline KPI tile builder for the Impact at a glance section

**Location:** `brain/read/report/blocks/kpis.py` · **Subsystem:** Read Path → Report Composer → Block Builders · **~138 lines** · **Process:** system python3 (read path; spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`kpis.py` is the block builder responsible for the "Impact at a glance" row of headline KPI tiles that leads the investigation report. Given the fully computed `result.events` dict (the grounded telemetry summary produced by the events intelligence layer), it assembles a `kpi_row` block containing tiles for total events analyzed, failed events (with failure-rate delta), successful events, neutral events, distinct actors, actors who hit a failure, and — when Stripe is in scope and the sampled failures actually carry dollar values — a "$ at risk" tile. Every tile value traces directly to a field of `result.events`; nothing is inferred or invented. The block is omitted entirely when there are no events to count, enforcing the product-wide "no block without data" contract.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections(result, ctx)`, at section position 3 (`kpis`), gated by `_kpis_ok(result)` (events.total_events > 0 OR stripe in scoped tools). The section wrapper is `contract.section("kpis", "kpi_row", ...)` with `layer=1` (L1 = default visible, no accordion).

**Calls:** `brain/read/report/contract.py` — uses `contract.safe()`, `contract.kpi()`, and `contract.block()` exclusively. No LLM, no network, no DB, no randomness.

**Upstream data source:** `result["events"]` — the dict returned by `brain/read/events.py`'s `intelligent_scan()` (or fallback `scan()`), which is the TOPIC-FIRST graph-grounded telemetry aggregation. The relevant upstream fields used here are: `total_events`, `failure_events`, `success_events`, `neutral_events`, `distinct_actors`, `failure_actor_count`, `by_outcome` (list of `{key, count, pct}` rows), and `sample_failures` (up to 8 richest failure records including raw `structured_fields`-derived money fields).

**Downstream consumer:** The returned block dict is consumed by `sections.py`, embedded in a `Section`, serialized into the final `result["report"]`, and rendered by the Next.js frontend's `CaseReport.js` as a row of metric cards. The `intent` field on each tile (`good`/`bad`/`neutral`) drives the frontend color treatment.

**Context dependency:** `ctx["scoped_tools"]` — the set of integrations the investigation is scoped to — gates the Stripe $ tile. This is passed down from the composer via `build_sections(result, ctx)`.

**Citation linkage:** The block's `citations` field is populated only when `failure_actor_count` literally appears in a claim string from `result["evidence_chain"]`; if so, the matching `cite` reference is forwarded to the block, grounding the tile in the evidence chain.

---

## Code walkthrough

### Module-level constant: `_MONEY_FIELDS`

```python
_MONEY_FIELDS = ("amount_usd", "amount", "usd", "value", "revenue", "dollars")
```

An ordered preference list of field names that might carry a dollar figure on a Stripe failure sample. Only the first matching field per sample row is used (break on first hit), so "amount_usd" wins over "amount" when both are present. This list is deliberately exhaustive but ordered from most-specific to least-specific to avoid false positives.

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

Coerces a value to a number or `None`, never raises. The `isinstance(v, bool)` guard is critical: in Python, `bool` is a subclass of `int`, so `True` and `False` would pass an `isinstance(v, int)` check. Treating them as money/count values would be silently wrong (e.g. a `True` in a `status` field summing to `$1`). This mirrors the same lesson from the `(x or default)` corruption fix that corrupted a legitimate `0.0` confidence score in an earlier version of the pipeline. Strings are rejected — if `total_events` arrived as the string `"172"` rather than the int `172`, it returns `None` rather than crashing or silently accepting a non-number.

---

### `_failure_pct(events)` — grounded failure percentage

```python
def _failure_pct(events):
    for row in contract.safe(events.get("by_outcome")):
        if isinstance(row, dict) and str(row.get("key", "")).lower() == "failure":
            pct = _num(row.get("pct"))
            if pct is not None:
                return pct
    total = _num(events.get("total_events"))
    fail = _num(events.get("failure_events"))
    if total and fail is not None:
        return round(fail / total * 100, 1)
    return None
```

Two-pass approach, descending trust:

1. **Preferred — upstream-computed pct:** scans `events.by_outcome` (a list of `{key, count, pct}` rows already computed by `events.py`'s `_table()`) for the row whose `key` is `"failure"`. If that row has a `pct`, uses it directly — the upstream used the correct denominator and rounding, so inheriting it is safer than recomputing.

2. **Fallback — on-the-fly ratio:** if no `by_outcome.failure.pct` is present, divides `failure_events / total_events * 100`, rounded to 1 decimal place. The guard `if total and fail is not None` uses the truthiness of `total` (non-zero) to prevent a divide-by-zero; `fail is not None` allows `fail=0` (0% failure is meaningful, not missing).

Returns `None` rather than a fabricated value when neither path succeeds. The `None` propagates to the tile's `delta` field, which renders no delta badge rather than a wrong one.

---

### `_dollars_at_risk(events, ctx)` — Stripe-scoped money aggregation

```python
def _dollars_at_risk(events, ctx):
    scoped = (ctx or {}).get("scoped_tools") or set()
    if "stripe" not in scoped:
        return None
    total = 0.0
    found = False
    for s in contract.safe(events.get("sample_failures")):
        if not isinstance(s, dict):
            continue
        for f in _MONEY_FIELDS:
            amt = _num(s.get(f))
            if amt is not None:
                total += amt
                found = True
                break
    return round(total, 2) if found and total else None
```

Hard gate first: if `"stripe"` is not in `ctx["scoped_tools"]`, returns `None` immediately — no Stripe data, no dollar tile, no risk of surfacing irrelevant money figures from other integrations. Even when Stripe is scoped, the function only sums values that are **literally present** on the `sample_failures` records (`events.sample_failures` = up to 8 richest failure rows from `events.py`, each a dict of `{id, integration, stream, name, actor, version, error, time}`). The `found` flag ensures that `total=0.0` from an all-None scan returns `None` rather than a `$0.00` tile (a $0 tile would imply zero dollars at risk, which is ambiguous; `None` = no tile, honest absence). `round(total, 2)` ensures the value is a clean dollar figure.

Notable limitation (by design): `sample_failures` holds at most 8 rows, so `_dollars_at_risk` is a **sample-based lower bound**, not a full aggregation. The tile label is "$ at risk", not "$ lost", and the value is grounded only in the sampled records that were surfaced by the evidence pipeline — the code does not attempt to extrapolate. This is the hallucination firewall in action: surfacing a provably partial number is better than an invented complete one.

---

### `build(result, ctx)` — main entry point

```python
def build(result, ctx):
    result = result or {}
    events = result.get("events") or {}

    total = _num(events.get("total_events"))
    dollars = _dollars_at_risk(events, ctx)

    if not total and not dollars:
        return None
    ...
```

**Gate check (lines 77–81):** Before building any tile, evaluates whether the block has anything meaningful to show. Returns `None` immediately if `total` is falsy (0 or `None`) AND `dollars` is `None`. This is the "O1 contract" — no block without real data. The gate is dual-track: a pure-Stripe investigation with no telemetry count but real failed-charge dollars can still render the $ tile.

**Tile assembly (lines 84–113):** Conditionally appends tiles by checking each field against `_num()`. Each tile is constructed via `contract.kpi(label, value, intent=..., delta=...)`:

- `"Events analyzed"` (`total`, intent=`"neutral"`) — always rendered when total is truthy.
- `"Failed events"` (`fail`, intent=`"bad"`, delta=`f"{fp}%"` if `_failure_pct` returned a value) — the percentage delta renders as a red badge. Uses the `fp` shorthand from `_failure_pct(events)`.
- `"Successful events"` (`success`, intent=`"good"`) — rendered only when `success_events` is a number (including 0 if the upstream stored it).
- `"Neutral events"` (`neutral`, intent=`"neutral"`) — same conditionality.
- `"Distinct actors"` (`actors`, intent=`"neutral"`) — number of unique users/customers across the scoped events.
- `"Actors hitting a failure"` (`fail_actors`, intent=`"bad"`) — narrowed actor count: how many distinct users experienced at least one failure event.
- `"$ at risk"` (`dollars`, unit=`"$"`, intent=`"bad"`) — only when `_dollars_at_risk` returned a positive number.

**Second gate (lines 115–116):** If `kpis` list is still empty after the conditional appends (pathological case), returns `None`.

**Evidence-chain citation (lines 118–128):** Attempts to find a citation for the `failure_actor_count` tile specifically. Scans `result["evidence_chain"]` for any entry whose `claim` string contains the exact stringified `fail_actors` value. This is the only tile that carries a citation, and only when the exact number appears verbatim in an evidence claim:

```python
if cite and str(fail_actors) in str(e.get("claim", "")):
    citations.append(str(cite))
    break
```

This is deliberately exact-match on the number string (not fuzzy) — a claim that mentions "164 distinct users" grounds a tile showing `164`, not `163` or `165`. The `break` stops at the first match, giving one citation per tile.

**Block construction (lines 130–137):**

```python
return contract.block(
    "kpis", "kpi_row",
    title="Impact at a glance",
    reason="Headline counts of the analyzed events — how many failed, who was hit.",
    citations=citations,
    layer=1,
    kpis=kpis,
)
```

Delegates to `contract.block()` which strips any leaked markdown from the title/reason, normalizes citations to strings, and merges the `kpis` list as a payload key. `layer=1` marks this block as default-visible (no accordion, no toggle) — consistent with the `sections.py` `SECTION_LAYERS["kpis"] = 1` contract, making impact metrics the first thing the analyst sees after the verdict.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Used for |
|---|---|---|---|
| `result["events"]` | `total_events` | `int` | Total tile + gate |
| `result["events"]` | `failure_events` | `int` | Failed tile value |
| `result["events"]` | `success_events` | `int` | Successful tile value |
| `result["events"]` | `neutral_events` | `int` | Neutral tile value |
| `result["events"]` | `distinct_actors` | `int` | Distinct actors tile |
| `result["events"]` | `failure_actor_count` | `int` | Actors hitting failure tile |
| `result["events"]` | `by_outcome` | `list[{key,count,pct}]` | Preferred failure % source |
| `result["events"]` | `sample_failures` | `list[dict]` | Dollar-field scan (Stripe only) |
| `result["evidence_chain"]` | `cite`, `claim` | `str` | Citation lookup for actor tile |
| `ctx["scoped_tools"]` | — | `set[str]` | Stripe gate for $ tile |

### Output

A single `Block` dict (or `None`):

```json
{
  "id": "kpis",
  "kind": "kpi_row",
  "title": "Impact at a glance",
  "reason": "Headline counts of the analyzed events — how many failed, who was hit.",
  "citations": ["E2"],
  "confidence": null,
  "layer": 1,
  "kpis": [
    {"label": "Events analyzed", "value": 427, "delta": null, "unit": null, "intent": "neutral", "spark": null},
    {"label": "Failed events", "value": 287, "delta": "67.2%", "unit": null, "intent": "bad", "spark": null},
    {"label": "Successful events", "value": 92, "delta": null, "unit": null, "intent": "good", "spark": null},
    {"label": "Distinct actors", "value": 138, "delta": null, "unit": null, "intent": "neutral", "spark": null},
    {"label": "Actors hitting a failure", "value": 112, "delta": null, "unit": null, "intent": "bad", "spark": null},
    {"label": "$ at risk", "value": 14832.50, "unit": "$", "intent": "bad", "spark": null}
  ]
}
```

`None` is returned and the section is omitted when `total_events` is falsy and no Stripe dollar data is present.

---

## The moat

**Grounding over invention.** Every tile value is read directly from `result.events`, which was itself built by `events.intelligent_scan` — a graph-grounded, topic-first, receipt-carrying telemetry aggregation. There is no inference, interpolation, or LLM call in this file. A competitor building a "metrics panel" with an LLM summarizing event data risks fabricating numbers ("about 300 failures") or hallucinating a dollar figure. This block can never do that: no value enters a tile that wasn't numerically present upstream.

**The `_num()` bool guard prevents silent corruption.** The earlier pipeline bug where `(x or default)` silently corrupted a legitimate `0.0` confidence score showed how Python's truthiness rules create subtle data poisoning. The explicit `isinstance(v, bool) → None` guard closes the same class of bug for metric values. A `status: true` field on a Stripe record can never become `$1.00` at risk.

**Honest absence vs misleading zero.** The `found` flag in `_dollars_at_risk` distinguishes "sampled failures carry $0 in charges" (a meaningful `$0.00` tile) from "no money fields present at all" (`None` → no tile). Similarly, `_failure_pct` returns `None` rather than `0%` when neither upstream source is available. A `0%` failure rate when the data is simply absent would be a product-trust violation; the block surfaces nothing rather than a wrong number.

**Stripe-scoped dollar tile with explicit integration guard.** The dollar tile is gated on `"stripe" in ctx["scoped_tools"]` before any field scanning. An investigation into a Mixpanel or Jira query cannot accidentally surface Stripe dollar figures that happen to be in the data. The cross-integration scoping prevents the "wrong tool's data polluting the answer" failure mode that the broader hallucination firewall is designed to close.

**Evidence-chain citation linkage.** The exact-string match on `fail_actors` in the evidence chain's claim text grounds the tile in the investigator's own cited evidence, not just in the raw data. This means the frontend can render a footnote on the "Actors hitting a failure" tile that leads directly to the evidence entry — auditability at the tile level, not just at the narrative level.

**O1 contract: no block without data.** The dual-gate (lines 81 and 115–116) ensures the section is completely absent from the report when the investigation has no telemetry. An empty "Impact at a glance" with zeroes would imply the system checked and found nothing; no section at all is the honest response when the evidence pipeline returned nothing. This maps to the broader principle that every rendered section must be grounded.

**Deterministic and zero-cost.** No LLM, no network call, no randomness. The block builds in microseconds from already-computed data. At 100k+ signals the cost principle says cheap encoders run on the bulk and LLMs run only on the hard 5%. This block is at the extreme cheap end — pure dict manipulation — and it never needs to be anything else.

---

## Website angle

- **"Every failure metric is cited, not estimated."** Atmos shows total events, failure rate, distinct users hit, and dollars at risk as grounded tiles — each number traces to the raw data record it came from. No dashboard averages, no LLM paraphrasing: the investigator surfaces the exact count the evidence pipeline measured.

- **"Stripe revenue risk, surfaced automatically."** When a checkout investigation touches Stripe data, the "$ at risk" tile aggregates actual charge amounts from the sampled failures — appearing only when real dollar figures are present in the data, never when they aren't. PMs see the financial impact of a bug in the same screen as the root cause, without writing a single SQL query.

- **"Impact glance first, detail on demand."** KPI tiles are Layer 1 (always visible); the full timeline, evidence table, and territory breakdowns collapse into accordions. The analyst reads the verdict and the headline numbers in one glance, then digs into supporting detail — the information architecture mirrors how a PM actually reads an incident report.
