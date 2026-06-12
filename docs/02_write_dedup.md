# Write Path · Drift Watchdog + Dedup Cascade

## Thesis

Before any LLM, embedder, or knowledge-graph stage touches a single byte, five files run
a four-layer gauntlet that converts 3,555 raw SaaS payloads into 2,182 provably-unique,
semantically-distinct signals — and a parallel watchdog that fires before any of them do.
Stage 0 (drift watchdog) catches silently-breaking API schema changes and data-quality
degradations across all 18 integrations in pure Python with zero model cost, alerting
operators with exact field paths and severity levels before the pipeline consumes stale or
corrupt data. Then the dedup cascade runs: Stage 1.1 uses XXH3-128 content-identity hashing
on canonicalized JSON to stop byte-exact and field-order duplicates; Stages 1.2 and 1.3 run
MinHash-LSH at θ=0.90 and θ=0.70 on word 3-shingles to catch verbatim reposts and partial
rewrites; Stage 1.4 runs EmbeddingGemma-308M cosine comparison at θ=0.85 via per-scope HNSW
to collapse same-meaning paraphrases. Each stage only sees survivors of the previous, so
expensive GPU inference runs on an already-clean, already-near-dedup-free corpus rather than
on raw noise. The moat is the combination: the cascade is layered by cost (near-free → CPU →
MPS), scoped per `(integration, stream)` so cross-tool corroboration is never erased, guarded
by an external-ID identity lock that prevents distinct business objects from being collapsed
by text similarity, and fully traceable — every duplicate carries `dedup_stage` +
`duplicate_of_raw_id`, every survivor writes an immutable `signal_clean` row, and
`integration_raw` payloads are never mutated. The knowledge graph that follows is built on
genuinely independent evidence.

---

## Architecture & data flow

```
integration_raw (3,555 raw payloads — immutable throughout)
        │
        ▼
[Stage 0]  brain/stage0_drift.py
           GenSON schema diff (baseline vs current) + data-quality assertions
           per (integration, stream) pair — 20k-row sample cap
           WRITES: pipeline_alerts (schema_drift / data_quality, deduplicated by SHA-256 signature)
           ADVISORY: pipeline continues regardless of alert presence
        │
        ▼
[Stage 1.1]  brain/stage1_exact.py
             XXH3-128 on canonical(sort_keys=True) payload
             in-memory content-hash index; guard_prefix (64 chars) for collision safety
             WRITES: signal_dedup_index (content_hash, guard_prefix, seen_count)
                     integration_raw.pipeline_status → b1_done / duplicate / update_revision
        │  (only b1_done rows continue)
        ▼
[Stage 1.2]  brain/stage1_minhash_tight.py  →  brain/minhash_stage.run_stage(θ=0.90)
             MinHash-LSH on word 3-shingles; 128 permutations; scope per (integration, stream)
             two-pass: pre-insert ALL sigs → query in fetched_at order
             WRITES: integration_raw.pipeline_status → b2_done / duplicate
                     signal_dedup_index.minhash_sig_tight (128-int JSON array)
        │  (only b2_done rows continue)
        ▼
[Stage 1.3]  brain/stage1_minhash_loose.py  →  brain/minhash_stage.run_stage(θ=0.70)
             Same algorithm; wider net (70–90% Jaccard band)
             WRITES: integration_raw.pipeline_status → b3_done / duplicate
                     signal_dedup_index.minhash_sig_loose
        │  (only b3_done rows continue)
        ▼
[Stage 1.4]  brain/stage1_semantic.py
             EmbeddingGemma-308M (768-d, MPS); per-scope HNSW (cosine, M=16, ef_construction=200)
             fixed random_seed=100, set_num_threads(1); sort by (fetched_at, raw_id) → deterministic
             external-ID guard: distinct external_ids → never collapse
             WRITES: signal_clean (one row per survivor — THE authoritative table)
                     signal_dedup_index.semantic_embedding (768-d, 6 dp)
                     integration_raw.pipeline_status → clean / duplicate
        │
        ▼
signal_clean (2,182 unique survivors)
→ stage2_embed / stage_route / lane processors / stage3_kg / stage4_topics / brain/read/
```

**Shared DB tables across the subsystem:**

| Table | Role in this subsystem |
|---|---|
| `integration_raw` | Source of truth; payloads immutable; only status-marker columns written |
| `signal_dedup_index` | Accumulating audit ledger: content_hash, guard_prefix, seen_count, minhash_sig_tight, minhash_sig_loose, semantic_embedding |
| `signal_clean` | Sole output of Stage 1.4; read by every downstream stage |
| `pipeline_alerts` | Output of Stage 0; schema_drift + data_quality findings with SHA-256 dedup |
| `schema_fingerprints` | Input to Stage 0; stored baselines per (integration, stream) |

**Config knobs (all in `brain/config.py`):**
`SAMPLE_CAP` (20k) · `SCHEMA_DIFF_MAX_DEPTH` (6) · `MISSING_PCT_MAX` (5.0%) ·
`INVALID_PCT_MAX` (1.0%) · `SEMANTIC_THRESHOLD` (0.85) · `EMBED_DIM` (768) ·
`HNSW_M` (16) · `HNSW_EF_CONSTRUCTION` (200) · `DEDUP_EXTERNAL_ID_IDENTITY` (True) ·
`KG_WRITE_BATCH` (200, for BatchWriter flush cadence)

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/write_dedup/stage0_drift.md`](files/write_dedup/stage0_drift.md) | Schema-drift + data-quality watchdog over all 18 integration raw streams | Catches high-severity field removals and type changes with GenSON, zero LLM, zero false-positive duplicates (SHA-256 idempotency) |
| [`files/write_dedup/stage1_exact.md`](files/write_dedup/stage1_exact.md) | XXH3-128 exact-duplicate gate (Stage 1.1) | Canonical JSON serialization (`sort_keys=True`) catches field-ordering variants; collision-safe 64-char guard prefix; update detection deliberately disabled for streams where `external_id` is not a unique mutable-entity key |
| [`files/write_dedup/stage1_minhash_tight_loose.md`](files/write_dedup/stage1_minhash_tight_loose.md) | MinHash-LSH near-dup stages 1.2 (θ=0.90) and 1.3 (θ=0.70) | Two-pass within-batch pre-seed eliminates the single-pass ordering leak; cross-integration scope isolation keeps multi-tool corroboration intact |
| [`files/write_dedup/minhash_stage.md`](files/write_dedup/minhash_stage.md) | Shared MinHash-LSH algorithm core (word 3-shingles, 128 perms, exact-Jaccard confirmation, external-ID guard) | LSH proposal + exact-Jaccard confirmation + external-ID guard = zero false merges, fully auditable |
| [`files/write_dedup/stage1_semantic.md`](files/write_dedup/stage1_semantic.md) | Semantic paraphrase-dedup gate (Stage 1.4); writes `signal_clean` | Scoped HNSW with fixed random seed + single-threaded insertion = deterministic output; writes the one table every downstream stage reads |

---

## Deep dive

### stage0_drift.py — Schema watchdog before any data moves

Stage 0 runs first, reads only `integration_raw` and `schema_fingerprints`, and writes only
to `pipeline_alerts` — it never mutates anything the pipeline downstream will consume.
For each `(integration, stream)` pair it samples up to 20,000 rows, runs GenSON's
`SchemaBuilder` over their payloads to infer the current JSON Schema, and diffs it against
the stored baseline using a recursive `diff_schema()` that classifies findings into four
kinds: `field_added` and `type_widened` (low severity — backward-compatible); `field_removed`
and `type_changed` (high severity — can silently corrupt S-lane field mappings or entity
extraction). It also runs `assess_quality()` against five critical envelope fields
(`raw_id`, `integration`, `stream`, `content_hash`, `payload`) with thresholds of ≥5%
missing and ≥1% invalid.

The cleverest detail is `_object_props()` and `_items()`, which thread through JSON Schema's
`anyOf` branches to extract nested properties and array item schemas. Without this, any field
that is sometimes `null` (common in Jira `assignee`, `priority`, etc.) would appear as an
`anyOf: [null, {object, properties: {...}}]` node that a naive differ reads as empty
`properties` — generating a mass false-positive `field_removed` storm on every run.
Alert deduplication via SHA-256 content signature (over `{alert_type, scope, findings}` with
`sort_keys=True`) means re-running Stage 0 on the same data emits zero duplicate alert rows,
consistent with the pipeline's idempotency doctrine.

### stage1_exact.py — Content-identity hashing (Stage 1.1)

Stage 1.1 computes `XXH3-128(canonical(payload))` for every raw record, where
`canonical()` JSON-normalizes to `sort_keys=True, separators=(",",":")` before hashing.
This catches duplicates that differ only in JSON key order or whitespace — a common artifact
of multi-source ingestion across different API clients and ArcadeDB serialization paths.
The in-memory `content_hash → [identity entries]` dict means all duplicate lookups during
the main loop are O(1), with no per-row DB round-trips. A 64-character guard prefix stored
alongside each hash provides collision safety: if two distinct payloads share the same
XXH3-128 hash (theoretical), the guard mismatch causes both to receive independent identities
rather than silently merging.

The most defensible design decision is `UPDATABLE_STREAMS = frozenset()` — update detection
is built but deliberately disabled for all streams. The code explains exactly why: in
`gdrive/revisions`, a single `external_id` (`"44"`) covers three distinct revision records.
Enabling update detection there would destroy revision history. The mechanism is ready to
activate per stream once that stream's `external_id` semantics are confirmed as
mutable-entity unique. A crash-resume path ("self" match in Flow 1) handles mid-run
interruptions without transaction wrappers by recognizing when a record's `raw_id` IS the
`first_seen_raw_id` of an existing index entry.

### stage1_minhash_tight.py / stage1_minhash_loose.py — Near-dup gates (Stages 1.2 + 1.3)

These two thin 43-47 line files declare four constants each (threshold, status_in,
status_out, dedup_stage, sig_column) and delegate entirely to `minhash_stage.run_stage()`.
Stage 1.2 targets the ≥90% Jaccard band (verbatim reposts, re-synced copies); Stage 1.3
targets the 70–90% band (partial rewrites, lightly-edited duplicates). Heavier rephrasing
is left for Stage 1.4's EmbeddingGemma gate, because MinHash on word 3-shingles is
vocabulary-sensitive enough to avoid false merges on records that merely share domain terms
like "checkout / promo / shipping" without matching structure.

The shared core (`minhash_stage.py`) uses 128 MinHash permutations (standard error ~1%
on Jaccard estimates) over word 3-shingles (position-sensitive — not a bag of words).
The **two-pass fix** is the core correctness guarantee: all signatures are inserted into
the `MinHashLSH` index before any query is issued. In a naive single-pass approach, two
near-duplicates arriving in the same batch can both query before either is in the index
and both survive as spurious unique signals. Pre-seeding eliminates this ordering-dependent
leakage. Every LSH proposal is confirmed with `it["minhash"].jaccard(s_mh) >= threshold`
(exact computation) to eliminate band-collision false positives, and the
`DEDUP_EXTERNAL_ID_IDENTITY` guard (`config` default: `True`) means two records with
distinct non-empty `external_id` values are never collapsed even at 95% text overlap —
a guard that prevented the silent deletion of ~1,407 distinct records in the measured
failure mode before it was added.

All dedup is scoped per `(integration, stream)`. A "checkout failed" in Sentry and a
"checkout failed" in Jira are not collapsed — the read-path Investigator needs both as
separate signals to build cross-tool corroboration via `SHARED_ENTITY` and `TEMPORAL_NEAR`
edges. Structured records with fewer than 3 tokens produce an empty shingle set and pass
through unconditionally (they were already handled by Stage 1.1 content-hash dedup).
The `BatchWriter` flushes ~200 ArcadeDB UPDATE statements per HTTP round-trip; every
duplicate carries `dedup_stage` + `duplicate_of_raw_id` for full traceability.

### stage1_semantic.py — Semantic paraphrase gate + signal_clean writer (Stage 1.4)

Stage 1.4 embeds every text-bearing `b3_done` survivor with EmbeddingGemma-308M (768-d,
MPS, batch 64) in a single forward pass over the whole candidate set, then builds a
per-scope `hnswlib.Index(space="cosine")` with fixed `random_seed=100` and
`set_num_threads(1)`. Items are fed in `(fetched_at ASC, raw_id ASC)` order so the
earliest-ingested record always survives a tie. Query-time `ef = max(64, index_size)`
ensures full recall as the index grows. Any record whose nearest surviving neighbour
sits at cosine ≥ 0.85 AND shares an `(integration, stream)` AND does NOT have a distinct
`external_id` is collapsed as a semantic duplicate.

This gate catches what MinHash cannot: a Zendesk "promo discount is broken" and a Jira
"SAVE20 validation failure at checkout" embed at cosine ≥ 0.85 in EmbeddingGemma's shared
vector space because they describe the same event, yet share almost no word 3-shingles.
The "never collapse across integrations" scope rule is anti-intuitive but correct: if
Sentry and Datadog both fire an alert on `checkout-service`, both survive as independent
signals — that cross-tool co-occurrence is what gives the PPR-based Investigator confidence.
Every survivor from Stage 1.4 receives a `signal_clean` row (`signal_id` UUID4, `raw_id`
back-pointer, `normalized_text`, `structured_fields` as the full payload JSON string,
`revision=1`, `version_status='current'`), making `signal_clean` the one table every
downstream stage (lane processors, KG write, topics, read path) reads from. The fixed
random seed + sorted input feed makes this output byte-reproducible, a prerequisite for
the deterministic jury and hypothesis-cache layers.

---

## Moats in this subsystem

- **Cascade-by-cost.** Stages proceed from sub-microsecond (XXH3) → CPU-only (MinHash) →
  MPS GPU (EmbeddingGemma), each operating only on survivors of the prior stage. EmbeddingGemma
  never sees a byte-exact duplicate or a 90%-overlap repost — it runs on a corpus already
  cleaned by two free gates. This directly implements the cost principle: 0 LLM calls, model
  compute only where the cheaper stages fail.

- **Cross-integration scope isolation.** Every dedup stage scopes to `(integration, stream)`.
  The same incident surfacing in Sentry and Jira stays as two signals connected by KG edges
  downstream. Any global dedup would destroy the very multi-tool corroboration that makes
  root-cause analysis tractable.

- **External-ID identity guard (provenance lock).** Two Stripe charges with identical text
  (`ch_001` vs `ch_002`) are never collapsed. Two Jira issues with different keys are never
  collapsed. The `DEDUP_EXTERNAL_ID_IDENTITY` flag (default on) enforces the business-semantic
  rule: if the source system assigned a distinct ID, it is a distinct fact. Measured consequence:
  without the guard, 1,407 distinct records were silently deleted.

- **Two-pass MinHash within-batch correctness.** Pre-inserting all signatures before any query
  guarantees that two near-duplicates arriving in the same batch always see each other.
  Single-pass implementations have an ordering-dependent leak; this subsystem provably does not.

- **Deterministic semantic dedup output.** HNSW with `random_seed=100`, single-threaded
  insertion, and `(fetched_at, raw_id)` sort order means the same raw data always produces the
  same `signal_clean` set — a prerequisite for the downstream hypothesis cache and jury
  reproducibility.

- **anyOf / nullable trap resolved in Stage 0.** `_object_props()` threads through JSON Schema
  `anyOf` branches so fields that are sometimes null (common in Jira, Zendesk) are never
  falsely flagged as removed. Without this, a single field like `assignee` would generate a
  mass false-positive `field_removed` alert storm on every run.

- **Guard-prefix collision safety.** XXH3-128 gets a 64-character canonical-string prefix
  alongside every hash entry. A true collision (two distinct payloads sharing the same hash)
  is detected, counted, and safely handled as a new identity — never a silent merge.

- **Full, flat provenance on every duplicate.** `dedup_stage` (which gate) +
  `duplicate_of_raw_id` (which canonical survivor) on every marked row. The entire dedup
  decision is auditable and reversible via `--reset`. `integration_raw` payloads are never
  mutated — the hard pipeline invariant.

- **Zero-cost Schema observability.** Stage 0 uses only GenSON + pure Python — no Soda Core,
  no extra platform, no LLM. Alerts include exact field paths (`metadata.user.email`,
  `line_items.[].amount`), the worst severity, and whether the check ran on a sampled subset
  (declared, not hidden). SHA-256 content-signature idempotency means re-runs never inflate
  the alert count.

---

## For the website

- **"Every insight is grounded in unique signals — not in re-fetch noise."**
  Atmos blocks 1,373 duplicate raw records (38.6% redundancy rate) before a single model
  runs: byte-exact hashing, two MinHash LSH passes at 90% and 70% overlap, and a semantic
  embedding gate. The KG's confidence scores reflect genuine independent corroboration.

- **"Dedup that respects your data model."**
  Two Stripe charges, two Jira tickets, two Zendesk cases — even with nearly identical text,
  Atmos never merges records with distinct source IDs. The external-ID guard prevented the
  silent deletion of 1,400+ distinct records in measured testing. Event counts in root-cause
  reports are exact.

- **"Same incident, six tools — preserved, not flattened."**
  Dedup is scoped per integration and stream: a Sentry error and the Jira ticket written about
  it survive as separate signals connected by entity and temporal edges. That cross-tool
  multiplicity is what lets the Investigator trace the same incident across tools in a single
  investigation — a global dedup would erase it.

- **"Knows when your integrations change — before your data does."**
  A schema-drift watchdog scans all 18 connected tools before every pipeline run, fires
  severity-ranked alerts for field removals and type changes, and never re-alerts on the same
  finding. Built-in data observability with zero external tooling.

- **"Deterministic root-cause analysis — run it twice, get the same answer."**
  Fixed random seed, single-threaded HNSW construction, and sorted insertion order mean the
  clean-signal set is byte-reproducible. The same data always produces the same knowledge
  graph, which always produces the same jury survivors and hypothesis cache. PMs get
  reproducible reports, not different answers on different days.

- **"Built for 900k rows, not 3k."**
  The cascade processes records at sub-microsecond (XXH3) and CPU-only (MinHash) speeds before
  GPU inference runs. BatchWriter flushes 200 ArcadeDB statements per round-trip. Scale-verified
  at 917,623 rows; counts remain exact with pair-wise queries completing in 0.8–2.7 seconds.
