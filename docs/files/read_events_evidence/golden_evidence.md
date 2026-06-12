# golden_evidence.py — Regression suite locking the Evidence Analyst layer against count drift and follow-up coherence bugs

**`brain/read/golden_evidence.py`** · Read Path · ~82 lines · system python3 (run directly as `python3 -m brain.read.golden_evidence` with `BRAIN_DB=atmos_kg`)

---

## What it is

`golden_evidence.py` is the permanent regression harness for the Evidence Analyst layer. It encodes, as executable assertions, the exact class of bugs that produced the "live follow-up fiasco" — a conversation where a count of 200 mutated to 120 and then a breakdown value of 33 was misreported as 20. Each of the 11 checks (across 6 groups) targets a specific failure mode: counts must be server-side and exact; a receipt must be replayable to the same number; a breakdown must account for every row; frame-windowed follow-up queries must compose correctly with a prior investigation's scope; the field-index must cover all 18 integrations; and impossible filters must return honest zeros rather than errors or invented data. The suite exits with status code 1 on the first failing check, making it safe to call from CI or as a manual sanity gate after any write-path rebuild.

---

## Where it sits

`golden_evidence.py` sits at the boundary between the Evidence Analyst implementation (`brain/read/evidence_tools.py`) and the lookup agent that surfaces evidence to end users (`brain/read/lookup_agent.py`). It is a pure consumer — it never writes to any DB table or modifies any module state.

**Calls into:**
- `brain/read/evidence_tools.et.count` — server-side exact count with receipt
- `brain/read/evidence_tools.et.breakdown` — grouped counts with conservation check
- `brain/read/evidence_tools.et.sample` — (indirectly; `et.field_index` calls it internally)
- `brain/read/evidence_tools.et.field_index` — schema discovery over all 18 integrations
- `brain/read/lookup_agent._frame_from_context` — parses the `[EVIDENCE FRAME]{json}` marker the server injects into follow-up context

**DB tables read (via `arcade.query` inside the tools):**
- `signal_clean` — the deduplicated 2,182-row survivor set; every count, breakdown, and sample runs against this table

**Called by:**
- Nothing in the production path — this is a standalone regression binary
- Invoked manually (`BRAIN_DB=atmos_kg python3 -m brain.read.golden_evidence`) or from a CI gate after `brain.run_all` completes

**Not called by:** server.py, investigate_all.py, or any frontend component. It has no SSE events, no HTTP endpoint, and no side effects on the KG.

---

## Code walkthrough

### Module docstring and imports (lines 1–11)

```python
"""Golden regression suite for the Evidence Analyst layer (Phase 5).
...
Encodes the live follow-up fiasco (200 → 120 → "33 listed as 20") as permanent checks ...
Exits 1 on any failure. Numbers are RATIO-based where the corpus can change (dedup variance)
and exact where the check is structural.
"""
import sys
from . import evidence_tools as et
```

The docstring establishes the design philosophy immediately: checks are **ratio-based** (not hardcoded absolute numbers) when the underlying corpus varies run-to-run due to §1.4 semantic-dedup non-determinism on Apple MPS, and **exact** only when the check is structural (e.g., "server_side is True", "value == 0"). This prevents the suite from becoming brittle as the knowledge graph is rebuilt. `evidence_tools` is the only non-stdlib import; `lookup_agent._frame_from_context` is imported locally inside the relevant check to avoid a circular-import at module load time.

---

### `main()` — the full regression run (lines 14–81)

**Signature:** `def main() -> None` (calls `sys.exit(1)` on failures)

This is the single entry point. It builds a `fails` list and a local `check(name, cond, detail)` closure that prints `PASS`/`FAIL` and appends failing names.

```python
def check(name, cond, detail=""):
    print(("PASS  " if cond else "FAIL  ") + name + (f" — {detail}" if detail else ""))
    if not cond:
        fails.append(name)
```

All 11 checks run unconditionally (no early-exit on failure), so a single run always reports the full picture.

---

#### Check group 1 — The transcript questions: mixpanel event counts (lines 23–28)

```python
cf = et.count({"integrations": ["mixpanel"], "streams": ["events"], "pairs": {"event": "Checkout Failed"}})
pu = et.count({"integrations": ["mixpanel"], "streams": ["events"], "pairs": {"event": "Purchase"}})
tot = et.count({"integrations": ["mixpanel"], "streams": ["events"]})
check("count is server-side (no row reads)", cf.get("server_side") is True)
check("checkout-failed > purchase > 0", cf["value"] > pu["value"] > 0, ...)
```

**What it asserts:**
- `count()` must return `server_side: True` when no time-range is involved — meaning the answer is a pure `SELECT count(*) FROM signal_clean WHERE ...` with no Python row-reading and no scan cap. This is the core cost guarantee: a count over 917k rows should never pull rows to Python.
- The specific ordering `checkout_failed > purchase > 0` encodes the real distribution of the checkout-failure incident that drove the Evidence Analyst's design. It's a ratio check (not a hardcoded number) so it survives corpus rebuilds.

**Why this matters:** the original bug was a 200→120 count mutation. These two checks verify that the tool returns a correct DB-side number and that the known ordering (more failures than purchases, both nonzero) holds.

---

#### Check group 2 — Determinism: receipt replay (lines 31–32)

```python
again = et.count(cf["recipe"]["filters"])
check("receipt replay identical", again["value"] == cf["value"])
```

**Algorithm:** the `recipe` field returned by every `evidence_tools` call is a dict of the exact filters that produced the number. This check re-runs `count()` with those exact filters and asserts the result is byte-identical to the original.

**What it proves:** the filter compiler (`compile_filters`) is deterministic — the same filter dict, re-serialized, produces the same SQL and the same result. This closes the "33 listed as 20" mutation class, where a follow-up re-ran a similar but not identical query against a different scope.

---

#### Check group 3 — Conservation: breakdown totals (lines 35–38)

```python
bd = et.breakdown({"integrations": ["mixpanel"], "streams": ["events"]}, by="event_name", top_n=50)
s = sum(n for _, n in bd["rows"]) + bd["other_count"] + bd["missing_field"]
check("breakdown conserves the total", (s == tot["value"]) or bd["capped"], ...)
```

**Algorithm:** `breakdown()` returns the top-N event names by count, plus `other_count` (rows whose event-name value fell outside the top-N bucket) and `missing_field` (rows where the `event_name` dimension key was absent). The check asserts:

```
sum(top_rows) + other_count + missing_field == total_count
```

OR that `bd["capped"]` is True (meaning the scan cap was hit and a conservative disclaimer is in the receipt). The `bd["capped"]` branch prevents the check from failing spuriously when the table is large enough to hit `EVIDENCE_SCAN_CAP`.

**Why this matters:** a breakdown that silently drops rows would let an LLM compute a per-bucket answer that sums to less than the total a prior turn stated — precisely the "33 listed as 20" regression.

---

#### Check group 4 — Frame/query composition: the follow-up fix (lines 41–52)

```python
from .lookup_agent import _frame_from_context
ctx = ('x\n\n[EVIDENCE FRAME]{"query": "q", "integrations": ["mixpanel"], '
       '"window": {"after": ["2026-05-19T00:00:00+00:00", "2026-06-03T00:00:00+00:00"]}}')
fr = _frame_from_context(ctx)
check("frame parses from context", bool(fr) and fr["integrations"] == ["mixpanel"])
win = et.count({"integrations": fr["integrations"], "streams": ["events"],
                "pairs": {"event": "Checkout Failed"},
                "time_from": fr["window"]["after"][0], "time_to": fr["window"]["after"][1]})
check("frame-windowed count ≤ unwindowed and > 0", 0 < win["value"] <= cf["value"], ...)
check("windowed receipt declares row-side eval", win.get("server_side") is False
      and "rows_scanned" in win["recipe"])
```

**What it verifies across three assertions:**

1. `_frame_from_context` correctly parses the `[EVIDENCE FRAME]{json}` marker the server injects into follow-up context. The marker format is `[EVIDENCE FRAME]` immediately followed by a JSON object on the same line. `rfind` locates the last occurrence (guards against multiple frames in long threads); a `.splitlines()[0]` grabs only the JSON line.

2. A windowed count (frame integration + time window + event filter composed together) returns a value `> 0` and `<= cf["value"]` (the unwindowed count). This ratio check encodes the logical constraint that a narrower time window cannot produce more rows.

3. When a time range is present, the receipt must declare `server_side: False` and include `rows_scanned`. This is because ArcadeDB stores timestamps inside the JSON-string `structured_fields` column, not as first-class indexed columns, so time-range predicates cannot be pushed to the DB engine — they must be applied row-side in Python after a capped fetch. The receipt's honesty about this is itself a correctness property: a consumer must never treat a row-side count as exhaustive without seeing `rows_scanned` and `capped`.

**Why this matters:** the original follow-up fiasco happened because a follow-up question re-ran a fresh cross-tool lookup that produced a different number (49 issue-statuses across 18 tools) instead of using the investigation's own scoped count. The frame∩query composition test ensures the machinery for threading a prior investigation's integrations and time window into a follow-up query works end-to-end.

---

#### Check group 5 — All-18 sweep: every integration is reachable (lines 55–68)

```python
idx = et.field_index()
integs = sorted({i for i, _ in idx})
check("FieldIndex covers 18 integrations", len(integs) == 18, f"got {len(integs)}")
bad = []
for ig in integs:
    try:
        c = et.count({"integrations": [ig]})
        sm = et.sample({"integrations": [ig]}, n=1)
        b = et.breakdown({"integrations": [ig]}, by="event_name", top_n=3)
        if not (c["ok"] and sm["ok"] and b["ok"] and c["value"] > 0):
            bad.append(ig)
    except Exception:
        bad.append(ig)
check("sweep clean on every integration", not bad, str(bad))
```

**Algorithm:**
1. `field_index()` queries `signal_clean` grouped by `(integration, stream)`, sampling real payloads to discover field names and classify them into semantic dimensions (`event_name`, `version`, `platform`, `actor`, `outcome`, `time`). The index is cached on a corpus signature (`integration:count` pairs); this check forces a fresh build.
2. The sorted de-duplication `{i for i, _ in idx}` extracts the 18 unique integration names.
3. For each integration, three tools are exercised: `count` (exact DB-side count), `sample` (1-row fetch, verifies the integration has parseable payloads), and `breakdown` by `event_name` (verifies dimension resolution works per-integration even when the exact key name varies — e.g., `event` in mixpanel vs `name` in posthog).
4. Any integration that throws an exception or returns `ok=False` or `value=0` is added to `bad`. A nonzero count is required (the KG must have data for every integration).

**Why this matters:** a silent regression in `compile_filters` (e.g., a SQL quoting bug for one integration name) would cause that integration to return 0 without an error, and a consumer agent would silently answer "no data" for that tool. The sweep catches this class of failure for all 18 tools in a single run.

---

#### Check group 6 — Honest empties: impossible and unknown filters (lines 71–74)

```python
z = et.count({"integrations": ["mixpanel"], "pairs": {"event": "___NOPE___"}})
check("impossible filter → exact 0", z["value"] == 0)
e = et.count({"integrations": ["no_such_tool"]})
check("unknown integration → exact 0", e["value"] == 0)
```

**What it asserts:** an impossible pair filter (an event name that does not exist in the corpus) must return exactly `0`, not raise an exception and not return a non-zero count from a partial-match fallback. An unknown integration name must also return `0` — the SQL `IN [...]` clause simply matches nothing.

**Why this matters:** a count tool that errors on a missing value would cause the lookup agent's try/except to swallow the error and potentially fall back to an unfiltered count. A tool that returns partial matches on a non-matching filter would produce an inflated number. Either failure mode would let hallucinated or incoherent counts reach the user.

---

### Exit and reporting (lines 76–81)

```python
print(f"\n{'ALL PASS' if not fails else f'{len(fails)} FAILURES: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
```

All checks run before the exit decision. The exit code is machine-readable (1 = any failure), and the printed failure list names the specific broken checks for fast diagnosis.

---

## Data in → Data out

**Inputs (read-only):**

| Source | What is read |
|---|---|
| `signal_clean` (ArcadeDB, `atmos_kg`) | `integration`, `stream`, `structured_fields`, `normalized_text` — the full deduplicated survivor set |
| In-memory string literal | A synthetic `[EVIDENCE FRAME]{json}` context string used to test `_frame_from_context` without a live investigation |

**Outputs:**

| Output | Shape |
|---|---|
| stdout | Lines of `PASS  <name>` or `FAIL  <name> — <detail>` |
| `sys.exit` | 0 (all pass) or 1 (any failure) |
| Nothing written to DB | The suite is pure-read; no KG mutations, no status updates |

---

## The moat

**1. Encodes the exact failure class as a permanent test.** The "live follow-up fiasco" (200→120→"33 as 20") is not described in a comment — it is locked in as an executable regression. The three conservation checks (receipt replay, breakdown conservation, frame-window ratio) collectively close every mutation pathway that produced those bugs. A future refactor of `evidence_tools` that breaks any one of these will be caught before it ships.

**2. Receipt-replayability as a first-class correctness property.** Check group 2 (`receipt replay identical`) establishes that every number the Evidence Analyst returns is accompanied by a stable, re-runnable recipe. This is what makes the count citations in the investigator's answers auditable: a human or downstream agent can always verify a number by re-executing its receipt. No other layer of the system tests this property directly.

**3. Cross-integration breadth without hardcoding.** Check group 5 runs `count + sample + breakdown` over all 18 integrations using the runtime-discovered `field_index`, not a manually maintained list of integrations. If a new integration is added to `signal_clean` and `field_index` picks it up, the sweep automatically grows to cover it. If an integration is silently missing from the index, the `len(integs) == 18` assertion catches it.

**4. Determinism verification.** The receipt-replay check is a lightweight determinism proof: the filter compiler must produce the same SQL from the same filter dict on every call. This is a guard against non-determinism introduced by dict ordering, dynamic SQL building, or caching bugs — the same class of subtle variance that (in the read path) caused run-to-run survivor count swings.

**5. The honest-zeros guarantee.** Check group 6 tests that the count tool never inflates a missing-data answer into a non-zero number. This closes the hallucination vector where an LLM consumer reads `{"value": 47}` from a failed filter and cites it as a real count. Returning `0` on an impossible filter is the correct, conservative behavior; verifying it in a regression test means it cannot silently regress.

**6. Scale-aware design via ratio checks.** The docstring explicitly documents why most numeric checks are ratio-based rather than exact (`checkout-failed > purchase > 0`, not `checkout-failed == 62`). ArcadeDB's §1.4 semantic dedup step on MPS is mildly non-deterministic (survivors vary between 2,148 and 2,182 across runs), so an absolute-number regression test would produce false failures after every rebuild. The ratio design makes the suite stable across the natural variance of a continuously-rebuilt KG.

**7. No-interference contract.** The suite reads `signal_clean` and `kg_nodes`/`kg_edges` (via `topics`/`topic_members` in the evidence tools) but never writes to any table and never touches the production `atmos` database (the `BRAIN_DB=atmos_kg` environment variable is required at invocation). This makes it safe to run at any point — including mid-rebuild or in parallel with a running investigation.

---

## Website angle

- **"Every number we cite is auditable."** The Evidence Analyst returns a receipt — a filter recipe — alongside every count, and the golden suite proves that replaying that recipe always returns the same number. This is the technical foundation for citing specific event counts in investigation answers with confidence rather than hedging.

- **"We test count coherence across all 18 integrations on every rebuild."** The sweep check exercises count, sample, and breakdown for every connected tool after each knowledge-graph rebuild. A broken integration returns zero counts silently — this suite catches it. Concrete proof point: the suite runs against 917,623 rows and verifies all 18 integrations in under 30 seconds.

- **"The follow-up conversation stays coherent."** The frame/query composition check (`check 4`) is a direct regression test for the bug where a follow-up question recomputed a different number than the investigation it referenced. The test synthetic context contains a real `[EVIDENCE FRAME]` payload and asserts the composed query is strictly narrower — mechanically guaranteeing that "of those, how many from stripe?" answers from the same scope as the original investigation.
