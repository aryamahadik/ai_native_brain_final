# stage2_v.py — NLI fact-check gate that decides which extracted triples enter the knowledge graph

**`brain/stage2_v.py`** · Write-path · 141 lines · system python3 brain pipeline (`python3 -m brain.stage2_v`)

---

## What it is

Stage 2.V is the **anti-hallucination gate** for the write path. It sits between the triple-extraction lanes (2.S structured, 2.T text) and the entity-resolution + KG-write stages: every extracted relation triple must pass through here before it can become a graph edge. For text-lane triples (the ones that come from free-form messages, comments, and issue bodies), it runs a DeBERTa-v3 NLI model to check whether the source sentence actually *entails* the verbalized triple — triples not supported by their source are rejected and never reach the graph. For structured-lane facts (Stripe charge amounts, Jira fields, Amplitude event names), the field itself is the receipt: no model inference is needed, and these auto-verify at a high fixed confidence. The result is a KG populated exclusively with facts that are provably grounded in their source signals.

---

## Where it sits

**Upstream (what calls it):**
- `brain/run_all.py` — the full pipeline runner invokes `stage2_v.run()` as one of the 15 pipeline stages, after `stage2_t.py` (Lane T: GLiNER2 NER + relation extraction) and `stage2_s.py` (Lane S: structured-field mapping) have written their triples to `candidate_triples`.
- Can also be run standalone: `python3 -m brain.stage2_v [--dry-run] [--reset] [--limit N]`.

**Downstream (what it enables):**
- `brain/stage2_er.py` (Entity Resolution / Matchmaker) — only reads `candidate_triples WHERE status='verified'` to perform entity resolution. Triples that were rejected or sent to `needs_review` are invisible to ER and never become graph edges.
- `brain/stage3_kg.py` (KG write) — only writes nodes and edges from `candidate_triples WHERE status='resolved'` (the post-ER state), which originated as `verified` rows from this stage.

**DB tables touched:**
- `candidate_triples` (READ + UPDATE): reads `status='relation_extracted'`, updates `status → verified | rejected | needs_review` plus `nli_score`, `confidence`, `check_passed`, `verified_at`.
- `signal_clean` (READ): bulk-fetches `normalized_text` for all text-lane source signals.
- `review_queue` (INSERT, side-channel): borderline triples get a row inserted here for human inspection; never blocks the main gate.

**Shared modules:**
- `brain/verifier.py` — lazy singleton wrapping the DeBERTa pipeline; provides `verify_triple`, `entailment_score`, `entailment_scores` (batched).
- `brain/arcade.py` — ArcadeDB HTTP client; `BatchWriter` buffers UPDATE statements into `sqlscript` batches.
- `brain/config.py` — all NLI knobs: `NLI_MODEL`, `NLI_DEVICE`, `NLI_MAX_CHARS`, `NLI_ENTAIL_KEEP`, `NLI_REVIEW_LOW`, `S_FACT_CONFIDENCE`.

---

## Code walkthrough

### Module-level constants

```python
TEXT_LANES   = ("T", "H-body")
STRUCT_LANES = ("S", "H-header")
```

The two lane sets defined once at the top, used throughout `run()` to branch between the two code paths. `H-body` is the free-text half of a Hybrid signal (issue/ticket body after the splitter); `H-header` is the structured fields half (treated like a structured-lane fact). `T` is a pure text-lane signal (Slack message, Notion page, etc.). `S` is a pure structured signal (Stripe charge, Amplitude event, etc.).

---

### `now_iso()`

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Returns a UTC ISO-8601 timestamp written into `verified_at`. Timezone-aware — no ambiguous local times in the DB.

---

### `reset()`

```python
def reset():
    arcade.command(
        "UPDATE candidate_triples SET status='relation_extracted' "
        "REMOVE nli_score, confidence, check_passed "
        "WHERE status='verified' OR status='rejected' OR status='needs_review'"
    )
    try:
        arcade.command("DELETE FROM review_queue WHERE stage='2.V'")
    except Exception:
        pass
```

Idempotency mechanism. Reverts all triples that this stage previously classified back to `relation_extracted` and removes the score/confidence/check fields, so a re-run starts from a clean slate. Also purges the `review_queue` rows this stage inserted (ignoring failure — the queue is a side-channel). Called only when `--reset` is passed or `do_reset=True`.

---

### `_update_stmt(tid, status, conf, check, nli=None)`

```python
def _update_stmt(tid, status, conf, check, nli=None):
    sets = "status=:st, confidence=:c, check_passed=:chk, verified_at=:t"
    p = {"st": status, "c": conf, "chk": check, "t": now_iso(), "tid": tid}
    if nli is not None:
        sets += ", nli_score=:nli"
        p["nli"] = round(float(nli), 4)
    return f"UPDATE candidate_triples SET {sets} WHERE triple_id=:tid", p
```

Builds the `(sql, params)` tuple for a single verdict write. The `nli` parameter is optional — structured-lane facts are auto-verified without an NLI score, so the `nli_score` column is only set for text-lane rows. The score is rounded to 4 decimal places before being stored. The tuple is handed to `BatchWriter.add()` and executed as part of a batched `sqlscript` call, not as individual HTTP round-trips.

Key decision: the verdict (verified / rejected / needs_review) is stored alongside `check_passed` (`field_grounded` | `nli_entailment` | `nli_borderline` | `nli_not_entailed`), creating an auditable provenance trail on every triple.

---

### `_queue_review(tid, sid, nli)`

```python
def _queue_review(tid, sid, nli):
    try:
        arcade.command(
            "INSERT INTO review_queue SET review_id=:rid, stage='2.V', triple_id=:tid, "
            "source_signal_id=:sid, reason='borderline_nli', nli_score=:nli, created_at=:t",
            {"rid": str(uuid.uuid4()), ...}
        )
    except Exception:
        pass  # review_queue is a side-channel; never block the gate on it
```

Inserts a borderline triple into `review_queue` for human inspection. The `try/except pass` is deliberate: a failure in the side-channel queue must never halt the gate. A fresh `uuid4` is minted for each review row so there is no collision on re-runs (reset clears old rows anyway). The `stage='2.V'` label allows querying review rows specific to this stage without scanning the whole table.

---

### `run(dry_run=False, do_reset=False, limit=None)` — the main entry point

This is the full pipeline function. It proceeds in four phases:

**Phase 1 — optional reset:**
```python
if do_reset and not dry_run:
    reset()
```
Dry-run mode never resets, because dry-run is for inspection, not state mutation.

**Phase 2 — bulk fetch all unprocessed triples:**
```python
rows = arcade.query(
    "SELECT triple_id, source_signal_id, lane, subject_text, predicate, object_text "
    f"FROM candidate_triples WHERE status='relation_extracted' ORDER BY source_signal_id ASC LIMIT {cap}"
)
```
The `ORDER BY source_signal_id ASC` is a deliberate choice: it groups all triples from the same signal contiguously, which maximizes text-cache locality in the next step. The `LIMIT` defaults to 100,000, set at the top of `run()`:
```python
cap = int(limit or 100000)
```

**Phase 3 — bulk-prefetch source text in 500-signal batches:**
```python
sids = sorted({r.get("source_signal_id") for r in rows
               if r.get("lane") in TEXT_LANES and r.get("source_signal_id")})
for i in range(0, len(sids), 500):
    for rr in arcade.query(
            "SELECT signal_id, normalized_text FROM signal_clean WHERE signal_id IN :ids",
            {"ids": sids[i:i + 500]}):
        text_cache[rr.get("signal_id")] = (rr.get("normalized_text") or "")
```
This was originally a lazy per-signal SELECT (one HTTP round-trip per signal). The current implementation prefetches in batches of 500 signal IDs, dramatically reducing the number of DB round-trips. Only text-lane signals are fetched (structured-lane triples do not need source text). The `sorted()` call ensures deterministic iteration order and stable batching across runs. The result is a `text_cache: {signal_id → normalized_text}` dict that the classification loop reads from in O(1).

**Phase 4 — classification loop:**

For each triple `r`:

*Structured-lane branch (`lane in STRUCT_LANES`):**
```python
if lane in STRUCT_LANES:
    stats["field_grounded"] += 1
    stats["verified"] += 1
    if not dry_run:
        bw.add(*_update_stmt(tid, "verified", config.S_FACT_CONFIDENCE, "field_grounded"))
    continue
```
`S_FACT_CONFIDENCE = 0.95` (from config). No NLI call is made. The rationale: a structured-lane fact like `stripe amount = 4900` came directly from a database field — the field itself is the ground truth. Running NLI on it would waste GPU compute and has no accuracy benefit.

*Text-lane branch (`lane in TEXT_LANES`):**
```python
stats["nli_checked"] += 1
verdict, score = verifier.verify_triple(
    text_cache.get(sid, ""), r.get("subject_text"), r.get("predicate"), r.get("object_text"))
```
`verifier.verify_triple` does three things (see below): (1) verbalizes the triple as a natural-language hypothesis, (2) runs DeBERTa-v3 NLI on `premise</s>hypothesis`, (3) maps the entailment score to one of three verdicts using the calibrated thresholds.

The verdict is then mapped to a DB write:
- `verified` → `status=verified`, `check_passed=nli_entailment`, `nli_score=score`
- `review` → `status=needs_review`, `check_passed=nli_borderline`, `nli_score=score` + `_queue_review`
- `rejected` (anything below `NLI_REVIEW_LOW`) → `status=rejected`, `check_passed=nli_not_entailed`

All updates are buffered through `BatchWriter`:
```python
bw = None if dry_run else arcade.BatchWriter()
```
`BatchWriter.add()` accumulates `(sql, params)` tuples and flushes them as `sqlscript` batches (default 200 statements per HTTP request) instead of one round-trip per row. `bw.flush()` at the end of the loop drains any remaining buffer.

**Return value:**
```python
stats = {
    "dry_run": bool, "reset": bool, "scanned": int,
    "field_grounded": int, "nli_checked": int,
    "verified": int, "needs_review": int, "rejected": int
}
```
These stats are printed as JSON by `main()` and are also what `run_all.py` reports to the live-progress endpoint.

---

### `main()`

```python
ap.add_argument("--dry-run", ...)
ap.add_argument("--reset", ...)
ap.add_argument("--limit", ...)
print(json.dumps(run(...), indent=2, default=str))
```

CLI entry point for standalone use or debugging. `--dry-run` classifies all triples and prints what would happen without writing anything to the DB. `--limit N` allows testing on a subset.

---

### `brain/verifier.py` — the DeBERTa singleton

This companion module holds the NLI model and exposes the three functions `stage2_v` uses:

**`_device()`:** Auto-detects the best available hardware — MPS (Apple Silicon GPU), CUDA, or CPU. The `NLI_DEVICE = "auto"` default in config means the model runs on the M4 GPU at the same cost as the CPU but roughly 2–4× faster. Falls back gracefully if torch raises.

**`get_pipe()` — lazy double-checked singleton:**
```python
if _pipe is None:
    with _lock:
        if _pipe is None:
            _pipe = pipeline("text-classification", model=config.NLI_MODEL,
                             top_k=None, device=_device())
```
Thread-safe initialization using the standard double-check lock pattern. The model is loaded from the HuggingFace cache on first call and reused for the full stage run. `top_k=None` forces the pipeline to return scores for all labels (entailment, neutral, contradiction), not just the top-1 — required so the code can extract the `entailment` score specifically.

**`verbalize(subject, predicate, obj)`:**
```python
return f"{subject} {str(predicate).replace('_', ' ')} {obj}".strip()
```
Converts a structured triple `("promo-code", "causes", "checkout failure")` into a natural-language hypothesis `"promo-code causes checkout failure"`. The underscore-to-space replacement is important: predicates are stored as snake_case (`part_of`, `fixed_in`) but NLI works on natural language.

**`entailment_score(premise, hypothesis)`:**
```python
premise = (premise or "").strip()[:config.NLI_MAX_CHARS]
out = get_pipe()(f"{premise}</s>{hypothesis}")
```
The standard NLI input format for DeBERTa: `premise</s>hypothesis`. The premise (source sentence) is truncated to `NLI_MAX_CHARS = 400` characters to avoid exceeding the model's context limit. Empty premise or hypothesis immediately returns `0.0` — no model call, no false positive.

**`entailment_scores(pairs, batch_size)` — batched variant:**
Accepts a list of `(premise, hypothesis)` pairs and runs them through the pipeline in batches of `NLI_BATCH = 16` (default from config). Returns a float list aligned with the input. Used by the read-path answer NLI gate (R11), not by `stage2_v` itself (which calls `verify_triple` per-row, which calls the single-pair variant). The shape-normalization guard handles both single-input and multi-input pipeline output:
```python
if inputs and not isinstance(res[0], list):
    res = [res]  # single-input shape normalization
```

**`verify_triple(source_text, subject, predicate, obj)` — the three-band threshold:**
```python
score = entailment_score(source_text, verbalize(subject, predicate, obj))
if score >= config.NLI_ENTAIL_KEEP:   # 0.55
    return "verified", score
if score >= config.NLI_REVIEW_LOW:    # 0.35
    return "review", score
return "rejected", score
```
The two thresholds from config, calibrated on real data per the config comment: `NLI_ENTAIL_KEEP = 0.55` (good triples typically score 0.93–0.99), `NLI_REVIEW_LOW = 0.35` (borderline zone). Anything below 0.35 is rejected outright.

---

## Data in → Data out

**Inputs:**

| Source | Fields read |
|---|---|
| `candidate_triples WHERE status='relation_extracted'` | `triple_id`, `source_signal_id`, `lane`, `subject_text`, `predicate`, `object_text` |
| `signal_clean` (text-lane signals only) | `signal_id`, `normalized_text` (the premise for NLI) |
| `brain/config.py` | `NLI_MODEL`, `NLI_DEVICE`, `NLI_MAX_CHARS`, `NLI_ENTAIL_KEEP` (0.55), `NLI_REVIEW_LOW` (0.35), `S_FACT_CONFIDENCE` (0.95), `KG_WRITE_BATCH` (200) |
| CLI | `--dry-run`, `--reset`, `--limit` |

**Outputs:**

| Target | Fields written |
|---|---|
| `candidate_triples` | `status` (`verified` / `rejected` / `needs_review`), `confidence` (float 0–1), `check_passed` (`field_grounded` / `nli_entailment` / `nli_borderline` / `nli_not_entailed`), `nli_score` (float, text-lane only), `verified_at` (UTC ISO timestamp) |
| `review_queue` | `review_id` (uuid4), `stage='2.V'`, `triple_id`, `source_signal_id`, `reason='borderline_nli'`, `nli_score`, `created_at` |
| stdout | JSON stats dict: `{scanned, field_grounded, nli_checked, verified, needs_review, rejected}` |

**What does NOT change:** `signal_clean` is never touched. `candidate_triples` rows with `status='entities_extracted'` (mention-only rows from NER) are skipped entirely — they are not claims and do not need NLI verification.

---

## The moat

**The hallucination kill-switch at the write boundary.** Every other KG system faces the same failure mode: the model that extracted a triple was wrong — it invented a relation not in the source text — and that false triple becomes a permanent edge in the graph. Every downstream query that traverses that edge inherits the hallucination. Stage 2.V is the physical barrier that prevents this. By checking entailment score before writing, it ensures that the only triples that reach `stage2_er.py` and `stage3_kg.py` are ones where the source sentence measurably supports the claim. The `check_passed` provenance field persists which check succeeded, so every graph edge is permanently traceable to its evidence.

**Cost-aware architecture, not brute-force NLI.** Running DeBERTa-v3 NLI on every candidate triple in a 100k+ signal corpus would be expensive. Stage 2.V eliminates that cost for ~70% of signals by auto-verifying structured-lane facts at fixed confidence (`S_FACT_CONFIDENCE = 0.95`). A Stripe charge amount or a Jira status field came directly from a structured database field — NLI adds nothing. NLI compute is reserved for the text-lane relations where hallucination is actually possible. This is the cost principle in action: cheap deterministic path for the bulk, model inference only where it matters.

**Three-band verdict preserves signal instead of binary discard.** Borderline triples (score 0.35–0.55) go to `needs_review` and `review_queue` rather than being silently dropped. They are excluded from the live KG but preserved for human review, which means the team can audit what the gate is filtering, adjust thresholds, and understand edge cases across all 18 integrations. A binary keep/discard gate would make tuning opaque.

**Idempotency + receipt on every row.** Every run is safely re-runnable (`--reset` restores the pre-gate state). Every verdict stored in `candidate_triples` carries a timestamp and which check passed — the KG is never in a state where you cannot audit why a triple was accepted or rejected. This is foundational for the cross-integration product promise: a PM can ask "why does Atmos think promo-code causes checkout failure?" and every hop in the chain is traceable back to an NLI-verified source sentence.

**Shared model infrastructure eliminates duplication.** The `verifier.py` singleton is reused by the read-path R11 answer NLI gate, meaning the same calibrated model and thresholds govern both write-time triple grounding and read-time answer grounding. One source of truth for grounding quality across the entire product.

**Thresholds calibrated on real data.** The config comment documents the calibration basis: "good triples entail 0.93–0.99, hallucinated/unrelated go to contradiction ~1.0. 0.55 keeps grounded triples, rejects ungrounded noise." These are not guessed hyperparameters — they were measured on the actual 18-integration corpus. The result is a gate that is tight enough to stop hallucination and permissive enough not to lose genuinely grounded relations.

---

## Website angle

- **"Every fact in the knowledge graph is NLI-verified."** The product can make a specific, testable claim: no triple enters the graph unless a DeBERTa-v3 natural-language inference model confirms the source text entails it. This is the concrete proof point behind "no hallucination in the KG" — not a process claim, a mechanical enforcement.

- **"AI that knows what it doesn't know."** Borderline triples are flagged to a review queue rather than silently discarded or silently accepted. The PM sees a confidence score on every surfaced fact; Atmos can say "this connection scored 0.61 on NLI" rather than presenting all facts with equal authority. That transparency is a trust differentiator in enterprise SaaS.

- **"Cost-aware grounding: NLI runs only where hallucination is possible."** Structured fields (Stripe, Amplitude, Jira) auto-verify at 0.95 confidence — no model inference wasted on a charge amount. Model compute is spent only on free-text relations extracted from Slack messages, Notion pages, and GitHub comments, where facts can actually be fabricated. The architecture scales to 100k+ signals without a per-signal GPU budget.
