# minhash_stage.py — Shared MinHash-LSH near-duplicate core for dedup stages 1.2 and 1.3

**`brain/minhash_stage.py`** · Write Path · Dedup Cascade · ~205 lines · system python3 brain pipeline

---

## What it is

`minhash_stage.py` is the shared engine behind two consecutive near-duplicate detection passes in the dedup cascade: Stage 1.2 (tight, θ=0.90) and Stage 1.3 (loose, θ=0.70). Given a batch of raw payloads that survived the byte-exact Stage 1.1 gate, it uses MinHash Locality-Sensitive Hashing (LSH) to catch records with 70–90%+ word-level text overlap — verbatim reposts, re-synced alert copies, and partial rewrites — and marks them as duplicates pointing to their earliest surviving ancestor. Deduplication is scoped strictly per `(integration, stream)` pair, so the same incident appearing in both Jira and Sentry is never collapsed: each tool's signal survives intact for the read path to correlate across integrations.

---

## Where it sits

**Called by:**
- `brain/stage1_minhash_tight.py` — thin wrapper, passes `threshold=0.90`, statuses `b1_done → b2_done`, column `minhash_sig_tight`
- `brain/stage1_minhash_loose.py` — thin wrapper, passes `threshold=0.70`, statuses `b2_done → b3_done`, column `minhash_sig_loose`
- `brain/stage1_semantic.py` — imports `minhash_stage.shingles()` directly to detect whether a record has enough text to embed at Stage 1.4

**Calls:**
- `brain.normalize.normalized_text()` — extracts lowercased, whitespace-collapsed human-written content from each raw payload (skips structural scaffolding, boilerplate category fields, and referenced-entity metadata)
- `brain.normalize.tokens()` — tokenizes normalized text into `[a-z0-9]+` words for shingling
- `brain.arcade.query()` — reads `integration_raw` rows at the incoming and already-committed-survivor statuses
- `brain.arcade.BatchWriter` — buffers all ArcadeDB `UPDATE` statements and flushes in batches (one HTTP round-trip per ~200 statements instead of one per row)
- `brain.config.DEDUP_EXTERNAL_ID_IDENTITY` — the business-identity guard flag
- `brain.config.SAMPLE_CAP` — row cap for the DB read (default 20,000)

**DB tables read/written:**
- `integration_raw` (read + write): `pipeline_status`, `dedup_stage`, `duplicate_of_raw_id`, `raw_id`, `integration`, `stream`, `external_id`, `payload`, `fetched_at`
- `signal_dedup_index` (write): `minhash_sig_tight` or `minhash_sig_loose` — the 128-integer MinHash signature vector, stored as a JSON array for crash-safe resume

**Pipeline position:** Stage 1.1 (exact XXH3 content-hash) → **Stage 1.2 (MinHash tight, 0.90) → Stage 1.3 (MinHash loose, 0.70)** → Stage 1.4 (semantic EmbeddingGemma, 0.85) → Stage 2 embed + route → lanes → KG write

---

## Code walkthrough

### Module-level constants

```python
NUM_PERM = 128
SHINGLE_K = 3
```

`NUM_PERM = 128` controls the number of MinHash permutations. More permutations → lower estimation variance for Jaccard similarity but more memory and compute per signature. 128 is a standard industry value giving ~1% estimation error at reasonable cost.

`SHINGLE_K = 3` means the shingling unit is a contiguous 3-word sequence ("word n-gram"). Word 3-shingles are position-sensitive — they capture local word order, not just a bag of words — so two records sharing only the same domain vocabulary (e.g. both mention "checkout" and "promo") but in different contexts will have low shingle overlap. This is the critical guard against false merges on a domain-heavy dataset.

---

### `now_iso()`

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Returns the current UTC time as an ISO-8601 string. Used only to timestamp the `updated_at` field when writing a MinHash signature to `signal_dedup_index`.

---

### `shingles(text)`

```python
def shingles(text):
    toks = normalize.tokens(text)
    if len(toks) < SHINGLE_K:
        return set()
    return {" ".join(toks[i:i + SHINGLE_K]) for i in range(len(toks) - SHINGLE_K + 1)}
```

Converts a normalized text string into its set of word 3-shingles. Steps:

1. `normalize.tokens(text)` applies `re.findall(r"[a-z0-9]+", text)` — strips punctuation, symbols, and whitespace, returning only alphanumeric word-tokens already lowercased by `normalized_text()`.
2. If fewer than 3 tokens exist, returns an empty set. Records with too few tokens have no shingle representation and are passed through as survivors (handled in `make_item` / `assign_near_dups`). This is correct: short structured records with minimal text were already handled by Stage 1.1 content-hash dedup.
3. Builds a Python set of all overlapping 3-token windows. Using a **set** (not list) is intentional: duplicate shingles don't inflate the Jaccard denominator, keeping the similarity estimate on the fraction of unique shared content.

This function is also imported by `stage1_semantic.py` to test whether a record has enough text for embedding (`len(shingles(text)) >= 1`).

---

### `build_minhash(shingle_set)`

```python
def build_minhash(shingle_set):
    m = MinHash(num_perm=NUM_PERM)
    for s in shingle_set:
        m.update(s.encode("utf-8"))
    return m
```

Builds a `datasketch.MinHash` object from a shingle set. Each shingle string is UTF-8 encoded and fed to `m.update()`, which hashes it into the 128 permutation slots using the datasketch internal hash function (MurmurHash3). The resulting `m.hashvalues` is a 128-integer array that is a compact sketch of the set — two sketches' Jaccard similarity can be estimated in O(num_perm) time rather than by computing the full set intersection.

---

### `sig_to_list(m)`

```python
def sig_to_list(m):
    return [int(x) for x in m.hashvalues]
```

Converts a `MinHash` object's `hashvalues` numpy array to a plain Python list of ints for JSON serialization into `signal_dedup_index`. This persisted signature is what enables crash-safe resume: on restart, already-committed survivors are re-loaded with their signatures and re-inserted into the LSH index before any new querying, so the dedup result is identical whether or not the run completed.

---

### `make_item(key, order, text, preexisting_survivor=False, external_id=None)`

```python
def make_item(key, order, text, preexisting_survivor=False, external_id=None):
    sh = shingles(text)
    has_text = len(sh) >= 1
    return {
        "key": key,
        "order": order,
        "minhash": build_minhash(sh) if has_text else None,
        "has_text": has_text,
        "preexisting_survivor": preexisting_survivor,
        "ext": str(external_id) if external_id not in (None, "") else None,
    }
```

Constructs the per-record dict that `assign_near_dups` operates on:

- `key` — `raw_id` (the ArcadeDB primary key for `integration_raw`)
- `order` — the row's fetch index (used for tie-breaking: among near-duplicates, the earliest-fetched record wins)
- `has_text` — whether the record produced at least one shingle; no-text records are not inserted into the LSH and pass through unconditionally
- `preexisting_survivor` — set to `True` when `pipeline_status` is already `status_out` (i.e., this record was committed as a survivor in a prior interrupted run). These records are seeded into the LSH index and the `survivors` dict before any new candidates are processed, making the run crash-safe and idempotent.
- `ext` — normalized `external_id` string (or `None`); used by the business-identity guard

---

### `assign_near_dups(items, threshold)` — the core algorithm

This is the central deduplication function. It takes a flat list of items within **one (integration, stream) scope** and assigns each a verdict.

**Pass 1 — Build the full index before any querying (the "2-pass fix"):**

```python
lsh = MinHashLSH(threshold=threshold, num_perm=NUM_PERM)
for it in items:
    if it["has_text"]:
        lsh.insert(it["key"], it["minhash"])
```

Every text-bearing record's signature is inserted into the LSH *before* any query. This is the critical correctness fix called out in the module docstring: if you insert-then-query in a single pass, two near-duplicates that arrive in the same batch can slip past each other depending on processing order (the second one queries before the first one is inserted). The 2-pass design means both see each other as candidates.

**Pass 2 — Assign verdicts in stable order:**

```python
for it in sorted(items, key=lambda x: (x["order"], x["key"])):
```

Items are sorted by `(order, key)` — fetch order first, then `raw_id` as a stable tiebreaker. This determinism guarantee means identical input always produces identical output regardless of query result ordering.

**Preexisting survivors are re-anchored unconditionally:**

```python
if it.get("preexisting_survivor"):
    survivors[key] = (it["order"], it["minhash"], it.get("ext"))
    result[key] = ("keep", None)
    continue
```

Already-committed survivors are placed directly into the `survivors` dict with verdict `"keep"` (skipped in the write loop). They act as fixed anchors for the new batch.

**No-text passthrough:**

```python
if not it["has_text"]:
    result[key] = ("survivor", None)
    survivors[key] = (it["order"], it["minhash"], it.get("ext"))
    continue
```

Records with no shingles cannot be meaningfully compared by MinHash and are passed through as survivors. Their content-hash dedup was handled at Stage 1.1.

**Candidate search with exact confirmation and the business-identity guard:**

```python
for cand in lsh.query(it["minhash"]):
    if cand == key or cand not in survivors:
        continue
    s_order, s_mh, s_ext = survivors[cand]
    if guard and it.get("ext") and s_ext and it["ext"] != s_ext:
        continue
    if s_mh is not None and it["minhash"].jaccard(s_mh) >= threshold:
        if best is None or s_order < best[0]:
            best = (s_order, cand)
```

Three guards are applied for every LSH candidate:

1. **Self-skip and survivor-only check** — only already-admitted survivors can absorb a duplicate. This prevents transitive over-merging: record C does not get collapsed onto record B (which itself was collapsed onto A) without a direct confirmed match to A.

2. **External-ID identity guard** (`DEDUP_EXTERNAL_ID_IDENTITY`, default ON):
   ```python
   if guard and it.get("ext") and s_ext and it["ext"] != s_ext:
       continue
   ```
   If both the candidate and the current record have non-empty, distinct `external_id` values, the match is rejected. Two Jira tickets with different keys are different business objects even if their text overlaps at 95% — one may be a follow-up, a related issue, or an update. Without this guard, the old text-only dedup deleted ~1,407 distinct records across integrations. The guard only fires when both sides have a non-null `external_id`; records with no `external_id` (analytics event streams, metric dumps) are still compared by text.

3. **Exact Jaccard confirmation** — `lsh.query()` returns *candidates* (hash-bucket collisions), not guaranteed near-duplicates. The true MinHash Jaccard similarity is computed directly to confirm the match meets the threshold. This eliminates LSH false-positives.

Among all confirmed matching survivors, the one with the smallest `order` (earliest fetch) wins as the canonical anchor.

**Verdict assignment:**

```python
if best is not None:
    result[key] = ("dup", best[1])
else:
    result[key] = ("survivor", None)
    survivors[key] = (it["order"], it["minhash"], it.get("ext"))
```

A record that matches a confirmed survivor is marked `"dup"` pointing to that survivor's key. Otherwise it becomes a survivor itself and is added to the `survivors` dict so future records in the same scope can match against it.

Returns `{key: (verdict, dup_of_key_or_None)}` where verdict ∈ `{"survivor", "dup", "keep"}`.

---

### `_reset(status_in, status_out, dedup_stage, sig_column)`

```python
def _reset(status_in, status_out, dedup_stage, sig_column):
    arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE pipeline_status = :so", ...)
    arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE dedup_stage = :ds", ...)
    arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = :ds", ...)
    arcade.command(f"UPDATE signal_dedup_index REMOVE {sig_column}")
```

Reverts all of one stage's output back to `status_in`, clears `dedup_stage` and `duplicate_of_raw_id` from previously marked duplicates, and removes the stored MinHash signatures from `signal_dedup_index`. The note `# sig_column is an internal constant, never user input -> safe to inline` documents why the f-string interpolation (which would otherwise be a SQL injection risk) is safe here.

---

### `run_stage(threshold, status_in, status_out, dedup_stage, sig_column, dry_run, do_reset, limit)`

The orchestration function that ties everything together. Called by `stage1_minhash_tight.run()` and `stage1_minhash_loose.run()` with their respective constants.

**Step 1 — Optional reset:**
```python
if do_reset and not dry_run:
    _reset(status_in, status_out, dedup_stage, sig_column)
```

**Step 2 — Load both new and already-committed records:**
```python
rows = arcade.query(
    "SELECT raw_id, integration, stream, external_id, payload, pipeline_status FROM integration_raw "
    "WHERE pipeline_status = :si OR pipeline_status = :so "
    f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}",
    {"si": status_in, "so": status_out},
)
```

Crucially, rows at *both* `status_in` (new) and `status_out` (already-committed survivors from a prior interrupted run) are loaded together. `fetched_at ASC, raw_id ASC` ordering preserves the original ingestion order for deterministic tie-breaking across runs. The cap is `config.SAMPLE_CAP` (default 20,000).

**Step 3 — Scope by (integration, stream):**
```python
scopes = defaultdict(list)
for idx, r in enumerate(rows):
    scopes[(r.get("integration"), r.get("stream"))].append((idx, r))
```

Near-duplicate detection is NEVER cross-integration. The same Sentry error and a Jira ticket about that error are separate signals with separate sources; collapsing them would destroy the cross-integration correlation the read path depends on. Scoping to `(integration, stream)` ensures that dedup only removes true redundancies (the same Slack message fetched twice, a Jira issue re-synced verbatim) while preserving multi-source signal diversity.

**Step 4 — Build items and run `assign_near_dups` per scope:**
```python
for members in scopes.values():
    items = []
    for order, r in members:
        text = normalize.normalized_text(r.get("payload"))
        pre = (r.get("pipeline_status") == status_out)
        items.append(make_item(r["raw_id"], order, text,
                               preexisting_survivor=pre,
                               external_id=r.get("external_id")))
    verdicts = assign_near_dups(items, threshold)
```

**Step 5 — Write results via `BatchWriter`:**
```python
bw = arcade.BatchWriter() if not dry_run else None
...
if verdict == "dup":
    bw.add("UPDATE integration_raw SET pipeline_status = 'duplicate', "
           "dedup_stage = :ds, duplicate_of_raw_id = :dof WHERE raw_id = :r", ...)
# survivor:
bw.add("UPDATE integration_raw SET pipeline_status = :s WHERE raw_id = :r", ...)
if it["minhash"] is not None:
    bw.add(f"UPDATE signal_dedup_index SET {sig_column} = :sig, updated_at = :t "
           "WHERE first_seen_raw_id = :r",
           {"sig": json.dumps(sig_to_list(it["minhash"])), ...})
```

Duplicates get `pipeline_status='duplicate'`, `dedup_stage` (which of the two MinHash stages caught them), and `duplicate_of_raw_id` (the canonical survivor they collapsed onto — fully traceable provenance). Survivors advance their status and have their 128-int signature persisted to `signal_dedup_index` for crash-safe resume. The `BatchWriter` flushes every ~200 statements in a single HTTP round-trip.

**Step 6 — Return stats dict:**
```python
return {
    "dry_run", "reset", "threshold", "scanned", "scopes",
    "survivors", "near_dups", "no_text_passthrough", "kept_existing"
}
```

The stats dict is printed as JSON by the CLI entry points and consumed by `run_all.py` for progress tracking.

---

## Data in → Data out

**Inputs:**
- `integration_raw` rows at `pipeline_status ∈ {status_in, status_out}` — fields: `raw_id`, `integration`, `stream`, `external_id`, `payload` (JSON), `fetched_at`
- `config.DEDUP_EXTERNAL_ID_IDENTITY` — bool, default `True`
- `config.SAMPLE_CAP` — int, default 20,000
- `threshold` — float, 0.90 (tight) or 0.70 (loose)

**Outputs:**
- `integration_raw` mutations:
  - Survivors: `pipeline_status` advanced to `status_out`
  - Near-duplicates: `pipeline_status = 'duplicate'`, `dedup_stage = 'minhash_tight'` or `'minhash_loose'`, `duplicate_of_raw_id = <raw_id of canonical survivor>`
- `signal_dedup_index` mutations:
  - `minhash_sig_tight` or `minhash_sig_loose` = JSON array of 128 ints (the MinHash signature)
  - `updated_at` = UTC ISO timestamp
- Return value (dict): `{dry_run, reset, threshold, scanned, scopes, survivors, near_dups, no_text_passthrough, kept_existing}`

---

## The moat

**1. The 2-pass batch fix eliminates within-batch leakage.** The naive single-pass approach (insert-then-query for each record in order) is non-deterministic: two near-duplicates in the same batch may or may not catch each other depending on which arrives first. By inserting ALL signatures before ANY query, the algorithm is order-independent and any pair of near-duplicates in the same scope is guaranteed to be compared. This correctness property is non-trivial and often missed in production dedup systems.

**2. The external-ID identity guard prevents a silent and severe data-quality failure.** Without it (the old text-only mode), ~1,407 distinct records were deleted because their texts happened to overlap above the threshold — two Jira tickets about related bugs, an original issue and its follow-up, two Zendesk tickets from the same customer about different problems. The guard enforces a business-semantic constraint: `external_id` is identity. Two records with distinct external IDs in the same integration are different objects by definition, regardless of text overlap. This is not a heuristic; it is correct-by-construction.

**3. Scoping to (integration, stream) is the cross-integration linking enabler.** A naive global dedup would collapse the same Sentry error and the Jira ticket written about it, destroying the `SHARED_ENTITY` and `TEMPORAL_NEAR` edges that the read path uses to reason across tools. The scope constraint ensures dedup removes only intra-tool redundancy, leaving cross-tool signal diversity intact for the KG to correlate.

**4. Confirmed match check eliminates LSH false-positives.** LSH candidate retrieval is approximate by design — the hash bucket collision guarantees candidates but not true matches. The explicit `it["minhash"].jaccard(s_mh) >= threshold` call after every LSH hit ensures only genuinely near-duplicate pairs are collapsed. This avoids false merges on records that happen to share shingles due to domain vocabulary density.

**5. The dedup cascade is layered by cost.** Stage 1.1 (XXH3 byte-exact, essentially free) → Stage 1.2 (MinHash tight 0.90, catches re-synced copies) → Stage 1.3 (MinHash loose 0.70, catches partial reposts) → Stage 1.4 (EmbeddingGemma semantic 0.85, catches rephrased duplicates). Each stage only processes survivors of the prior stage. The two MinHash stages together eliminate the bulk of textual near-duplicates at near-zero CPU cost (no GPU, no model inference), making EmbeddingGemma's more expensive cosine gate operate on a much smaller, already-cleaned corpus. This directly expresses the cost principle: cheap encoders on the bulk.

**6. Full traceability — every duplicate points to its canonical ancestor.** `duplicate_of_raw_id` + `dedup_stage` on every marked-duplicate row means the dedup decision is auditable and reversible. A user can reconstruct the full cluster of original records behind any surviving signal, supporting the hard rule that `integration_raw` payloads are never mutated.

**7. Crash-safe and idempotent by design.** The `--reset` flag and the preexisting-survivor seeding mean the stage can be interrupted and re-run to completion with identical results. This is production-grade reliability for a long-running pipeline stage.

---

## Website angle

- **"Every insight is built on clean signal — not 3,555 raw imports, but 2,182 unique ones."** Atmos runs a four-layer dedup cascade before any AI model touches your data: byte-exact hashing, two MinHash LSH passes at 90% and 70% overlap, and a semantic embedding gate — catching verbatim re-syncs, partial reposts, and paraphrased duplicates while preserving every cross-tool perspective on the same problem.

- **"Dedup that respects your data model."** The MinHash engine enforces a business-semantic guarantee: two records with distinct external IDs (two Jira tickets, two Zendesk tickets) are never collapsed by text similarity alone. This prevented the silent deletion of 1,400+ distinct records — a failure mode invisible in a simple line-count but catastrophic for root-cause accuracy.

- **"Cross-integration correlation requires cross-integration dedup hygiene."** Each dedup scope is strictly per integration and stream, so a Sentry error and the Jira ticket written about it are never collapsed into one. They survive as separate signals connected by entity and temporal edges — which is how Atmos traces the same incident across six tools in a single investigation.
