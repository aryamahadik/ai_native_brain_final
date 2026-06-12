# measure.py — post-reasoning measurement pass that converts a verdict into exact, receipt-backed counts

**Location:** `brain/read/measure.py` · **Subsystem:** Read Path — Evidence Tools & Event Intelligence · **~120 lines** · **Process:** system python3 (spawned by `/api/investigate` SSE endpoint; pure read, never writes to the KG)

---

## What it is

`measure.py` is the "measure-then-write" engine that fires immediately after the R8 hypothesize stage names a trigger. It takes the reasoner's own trigger record, derives a precise time window from it (or falls back deterministically to survivor timestamps), then calls the `evidence_tools` receipt belt to produce exact, DB-backed counts for every integration the jury's survivors belong to. The result is a set of numbered M-lines — plain-English sentences such as "M2: stripe records in corpus = 47; in incident window = 31; in the equal window BEFORE the trigger = 12" — which are injected into the synthesis prompt so the cited answer is grounded in measured reality, not the model's arithmetic guesses.

---

## Where it sits

```
investigate_all.py (R8 completes)
        │
        ▼
measure.run(kg, r8, pack, survivors)          ← called at line ~772 in investigate_all.py
        │  reads: kg.signal_timestamp()       ← graph.py KG snapshot
        │  calls: evidence_tools.count()      ← signal_clean (ArcadeDB)
        │          evidence_tools.classify_events()
        │          evidence_tools.breakdown()
        │
        ▼  returns {lines, receipts, window}
investigate_all.py injects into evidence_pack["measured"]
        │
        ▼
synthesize.py (R10)  — receives pack["measured"] + pack["measure_window"]
        │  injects as "MEASURED COUNTS (M-lines…)" block into the gpt-oss synthesis prompt
        │
        ▼
cited answer / case file  ← final SSE event streamed to frontend
```

Downstream consumers:
- `synthesize.py`: the M-lines block is inserted directly into the gpt-oss-120b user prompt (lines 185–190 of synthesize.py), labeled as "exact, receipt-backed" so the model cites them verbatim.
- `investigate_all.py` Phase 3 evidence-frame builder: `pack["measure_window"]` and `pack["measure_receipts"]` are included in the persisted `evidence_frame` dict (the structured context injected into follow-up `/api/chat` calls), so follow-up questions about "how many in that window" can reference the same counts without re-running.
- The `"measure"` SSE stage card: `em.stage("measure", …)` shows the M-lines live in the frontend RJR timeline.

**DB tables read:** `signal_clean` (via `evidence_tools`). **No writes anywhere.**

**Config knobs** (all env-overridable via `brain/config.py`):
| Knob | Env var | Default |
|---|---|---|
| `MEASURE_WINDOW_PAD_H` | `READ_MEASURE_WINDOW_PAD_H` | 24 hours |
| `MEASURE_WINDOW_SPAN_D` | `READ_MEASURE_WINDOW_SPAN_D` | 14 days |
| `MEASURE_MAX_INTEGRATIONS` | `READ_MEASURE_MAX_INTEGRATIONS` | 6 |
| `EVIDENCE_AGENT` | `READ_EVIDENCE_AGENT` | 1 (on) |

---

## Code walkthrough

### `_trigger_ts(kg, r8, pack)` — extract the trigger's real event timestamp

```python
def _trigger_ts(kg, r8, pack):
    """Timestamp of the record R8 cited as trigger (ledger ref → pack fact → kg ts)."""
```

**Step-by-step:**

1. **Harvest ref strings from R8's ledger.** The ledger is the structured accountability record that R8 fills in; it may store the trigger reference under any of three keys: `"trigger"`, `"trigger_ref"`, or `"trigger_refs"`. The function normalises both scalar strings and lists:
   ```python
   for key in ("trigger", "trigger_ref", "trigger_refs"):
       v = led.get(key)
       if isinstance(v, str):
           refs.append(v)
       elif isinstance(v, list):
           refs += [x for x in v if isinstance(x, str)]
   ```

2. **Map refs to node IDs.** `pack["ref_to_id"]` is the evidence-pack's lookup table that maps the F-numbered citation labels (e.g. `"F12"`) to their underlying KG signal node IDs. The ref is `.strip().upper()`'d for case-insensitive matching.

3. **Retrieve the signal's real event timestamp.** For each resolved node ID it calls `kg.signal_timestamp(nid)` — the `graph.py` KG snapshot method that parses timestamps out of `structured_fields` at query time (never stored in the KG). Returns `(datetime, ref_label)` for the first ref that resolves to a timestamp, or `(None, None)` if none do.

**Key design choice:** timestamps are derived from `structured_fields` at query time (95.6% coverage across all 18 integrations per the CLAUDE.md §0d note). The KG intentionally stores no event clock — this is the "derive, never store" P2 principle.

---

### `run(kg, r8, pack, survivors, recall_window=None)` — the main measurement pass

```python
def run(kg, r8, pack, survivors, recall_window=None):
    """→ {lines: [str], receipts: [dict], window: {...}} — appended to the evidence pack."""
```

Returns a dict with three keys:
- `lines`: list of plain-English M-line strings (cited in the synthesis prompt)
- `receipts`: list of raw receipt dicts from `evidence_tools` (each carries its filter recipe, SQL, and whether counts were server-side exact vs row-side capped)
- `window`: dict describing the measurement window used (source, trigger_ts, after, before)

#### Step 1 — determine scope integrations

```python
integs = sorted({(kg.get(s.get("id")) or {}).get("integration")
                 for s in (survivors or []) if s.get("id")} - {None})
```

The integrations measured are **exactly the integrations whose signals survived the jury** — not all 18, not hardcoded. If no survivors have a resolvable integration the function emits `"M0: no survivor integrations in scope — nothing measured."` and returns early.

#### Step 2 — determine the measurement window (three tiers, descending priority)

**Tier 1 — trigger-derived (preferred).** If `_trigger_ts` found a timestamp, the window is:
- `after` = `[trigger - 24h, trigger + 14d]` (the incident window, configured by `MEASURE_WINDOW_PAD_H` / `MEASURE_WINDOW_SPAN_D`)
- `before` = `[trigger - 14d, trigger]` (the equal comparison window)
- `source` = `"trigger <F-ref>"` (auditable)

**Tier 2 — survivor-cluster fallback.** When R8's ledger carries no machine-readable trigger ref (the LLM described it in prose but didn't populate the ledger key), the densest temporal cluster of survivor timestamps acts as the trigger moment:
```python
stamps = sorted(t for t in (kg.signal_timestamp(s.get("id")) for s in survivors) if t is not None)
if len(stamps) >= 3:
    k = max(1, int(len(stamps) * 0.8))
    best = min(range(len(stamps) - k + 1), key=lambda i: stamps[i + k - 1] - stamps[i])
    ts, trig_ref = stamps[best], f"survivor cluster ({len(stamps)} stamped survivors)"
```
It uses a sliding-window minimum-span algorithm: `k = 80% of stamped survivors`, slide the window of size `k` across the sorted timestamps, pick the index `i` where the span `stamps[i+k-1] - stamps[i]` is smallest. The start of that window is the densest cluster's beginning — a robust, deterministic proxy for "when the incident happened" even when the LLM's ledger is empty.

**Tier 3 — recall window passthrough.** If the caller supplied a `recall_window` (the PPR/cosine recall bounds) and the first two tiers yielded nothing, use that as the measurement window (labeled "recall window (no trigger timestamp found)").

**Tier 4 — corpus-wide honest fallback.** If no window is available at all, `lo = hi = pre_lo = None` and the window source is `"none — corpus-wide (no trigger, no recall window)"`. Counts are still emitted (corpus totals) so the answer is not empty, but the window source is declared in the receipt.

#### Step 3 — per-integration measurement loop

Iterates over `integs[:MEASURE_MAX_INTEGRATIONS]` (default 6) to avoid runaway measurement on wide investigations. For each integration, three sub-steps run inside a try/except (a failure in one integration's counts doesn't abort the others):

**3a — raw corpus count + windowed counts:**
```python
total = et.count(base)                    # corpus total for this integration
after = et.count({**base, "time_from": lo.isoformat(), "time_to": hi.isoformat()})   # incident window
before = et.count({**base, "time_from": pre_lo.isoformat(), "time_to": lo.isoformat()})  # comparison window
```
Produces: `"M{n}: stripe records in corpus = 47; in incident window = 31; in the equal window BEFORE the trigger = 12."` The before/after pairing is the grounded evidence for "did this metric spike at incident time?"

**3b — outcome classification:**
```python
oc = et.classify_events({**base, **window_filter}, intent="both")
```
Calls `evidence_tools.classify_events` with `intent="both"` to discover which concrete event-name / status values mean success vs failure for this integration (the "outcome is DISCOVERED, not keyword-matched" principle from CLAUDE.md §0j). If either count is nonzero it appends an M-line like:
```
M4: stripe outcomes — 31 successful [succeeded(31)], 16 failed [payment_failed(12), card_declined(4)] (classified from event types, not labeled in data).
```
The `(classified from event types, not labeled in data)` parenthetical is deliberately included so the synthesis model understands the classification is semantic, not a literal database field.

**3c — dimensional breakdowns:**
```python
for dim in ("event_name", "version"):
    bd = et.breakdown({**base, **window_filter}, by=dim, top_n=6)
```
Runs `breakdown` for both `event_name` and `version` dimensions. If the breakdown returns rows it appends an M-line with the top-6 key=count pairs plus an overflow note if `other_values > 0`, and flags `CAPPED` if the scan hit `EVIDENCE_SCAN_CAP`. Example output:
```
M5: stripe by version in window: v2.2.1V=29, v2.2.0=2 [scanned 3200].
```

All three receipts per integration are appended to `out["receipts"]` so the evidence frame carries the full filter recipe for every number — the follow-up `/api/chat` endpoint can reconstruct the exact query that produced each count.

---

## Data in → Data out

**Inputs:**
| Parameter | Type | Source |
|---|---|---|
| `kg` | `GraphCache` object (graph.py) | KG snapshot loaded at investigate_all startup |
| `r8` | dict | R8 hypothesize output — contains `ledger` (trigger refs) and `evidence_pack` |
| `pack` | dict | evidence pack — contains `ref_to_id` mapping F-labels → signal node IDs |
| `survivors` | list[dict] | Jury-reduced list of signal nodes (each has `"id"` field) |
| `recall_window` | tuple or None | Optional (lo, hi) from PPR recall bounds |

**Reads from ArcadeDB** (via `evidence_tools`):
- `signal_clean` table: `integration`, `stream`, `signal_id`, `structured_fields` fields
- No KG table reads (KG timestamps come from the in-memory `GraphCache`)

**Outputs (`run` return dict):**

| Key | Type | Content |
|---|---|---|
| `lines` | list[str] | M-numbered plain-English sentences (injected into synthesis prompt) |
| `receipts` | list[dict] | Raw `evidence_tools` receipts: `{tool, value/rows, recipe, sql, capped, rows_scanned}` |
| `window` | dict | `{source, trigger_ts?, after: [iso, iso], before?: [iso, iso]}` |

**Downstream injection points:**
- `pack["measured"]` — the M-line strings, trimmed to 20 items, injected as a MEASURED COUNTS block into the gpt-oss synthesis user prompt
- `pack["measure_receipts"]` — stripped to `{tool, value, by, rows, recipe, sql}` keys, up to 40 items
- `pack["measure_window"]` — the window dict
- `r8["evidence_frame"]["window"]` + `r8["evidence_frame"]["measured"]` + `r8["evidence_frame"]["recipes"]` — persisted by investigate_all for follow-up `/api/chat` context injection

---

## The moat

**1. Numbers that cannot be hallucinated.** The synthesis model (gpt-oss-120b) frequently invents specific counts when answering "how many events failed?" without grounding. M-lines are DB counts with filter recipes — the model is told they are "exact, receipt-backed" and instructed to cite them verbatim. This closes the single most common failure mode in LLM-over-data systems: confident wrong arithmetic. A competitor using a vanilla RAG pipeline has no mechanism to enforce this; the model always recombines numbers from retrieved text.

**2. The comparison window — "did it spike?" without a human.** By computing both the incident window AND an equal-length window before the trigger, `measure.py` gives the synthesis model the raw material for a before/after comparison without any LLM interpretation. The model can say "stripe failures went from 2 in the pre-window to 31 in the incident window" because it has both numbers, grounded, from the same filter recipe applied to different time slices.

**3. Outcome semantics are DISCOVERED, not guessed.** The `classify_events(intent="both")` call uses `evidence_tools`' vocabulary-based resolver to discover which concrete values in this corpus mean success vs failure. The M-line parenthetical `"classified from event types, not labeled in data"` prevents the model from treating the classification as a raw field value and misquoting it. This is non-trivial: no two integrations agree on what a "success" looks like (Stripe uses `status=succeeded`; Mixpanel uses event name `Purchase`; Sentry uses `status=resolved`).

**4. Deterministic — zero LLM in this module.** `measure.py` contains no model calls whatsoever. It is pure tool composition over `evidence_tools` and the KG snapshot. The only non-determinism possible is from database row ordering, which does not affect aggregated counts. This makes the M-lines the same on every re-run for the same KG state — a prerequisite for reproducible investigations.

**5. Graceful degradation at every tier.** The four-tier window fallback (trigger → survivor cluster → recall window → corpus-wide) means the module always produces *something* rather than failing silently. The window source is always declared in the receipt, so the synthesis model and the human reader know exactly how the window was derived. Errors in individual integration counts are caught per-integration and labeled `"NOT measured (…)"` rather than aborting the whole pass.

**6. Scope is survivor-derived, not hardcoded.** The integrations measured are exactly the integrations of the jury's surviving signals — not a hardcoded list of all 18 tools. This means a narrow GitHub-only investigation doesn't spend time measuring Intercom, and a wide cross-tool incident automatically measures every relevant tool. The scope is auditable (visible in the evidence frame).

**7. The before/after window is the grounded "impact measurement" the PM actually needs.** The core product promise is "tell me what's happening and how bad it is." The M-lines directly answer "how bad": total corpus size (baseline), incident window count (scope), comparison window count (normal baseline). This is the numeric backbone of the case file's impact section.

---

## Website angle

- **"Every number in your investigation is a DB query, not a model guess."** Atmos measures counts, breakdowns, and success/failure rates directly from the corpus after reasoning identifies the incident window — every figure ships with its filter recipe so you can verify it.
- **"Before vs. after, automatically."** For each involved tool, Atmos computes an equal-length pre-incident comparison window alongside the incident window, giving PMs the "did it spike?" signal without writing a single SQL query.
- **"Cross-tool outcome semantics, resolved without configuration."** Whether "success" means `status=succeeded` in Stripe, event name `Purchase` in Mixpanel, or `resolved` in Sentry, Atmos discovers the mapping from your actual data and measures both sides — no per-integration setup required.
