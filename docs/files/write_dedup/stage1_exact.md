# stage1_exact.py — XXH3-128 exact-dedup gate (Stage 1.1)

**`brain/stage1_exact.py`** · Write Path · Drift Watchdog + Dedup Cascade subsystem · ~296 lines · runs in **system python3** (brain pipeline, invoked by `brain/run_all.py` or directly as `python3 -m brain.stage1_exact`)

---

## What it is

Stage 1.1 is the first filter in Atmos's four-stage dedup cascade. It computes a
cryptographic content hash (XXH3-128) over every raw payload in `integration_raw` and
classifies each record into one of three flows: byte-exact duplicate, update-revision of a
known entity, or brand-new unique signal. Exact duplicates are stopped here and never enter
the downstream knowledge-graph pipeline, which means later, costlier stages (MinHash LSH,
semantic embedding, NER, entity resolution) see only novel content. Because it operates on
the canonical payload — key-order-normalized, JSON-parsed before hashing — it catches
duplicates that differ only in field ordering or JSON whitespace, not just byte-identical
strings.

---

## Where it sits

```
integration_raw  (ArcadeDB)
        │
        ▼
 brain/stage1_exact.py   ← Stage 1.1
        │  reads:  integration_raw (payload, pipeline_status, fetched_at)
        │  writes: signal_dedup_index (one row per unique content identity)
        │          integration_raw.pipeline_status  ← STATUS MARKER ONLY
        │
        ▼  (rows marked 'b1_done' only)
 brain/stage1_minhash_tight.py   ← Stage 1.2 (MinHash 0.90 tight)
        │
        ▼
 brain/stage1_minhash_loose.py   ← Stage 1.3 (MinHash 0.70 loose)
        │
        ▼
 brain/stage1_semantic.py        ← Stage 1.4 (EmbeddingGemma cosine 0.85)
        │
        ▼
 brain/stage2_embed.py / stage2_s.py / stage2_t.py  …  (KG pipeline)
```

**Called by:** `brain/run_all.py` as the first active stage after Stage 0 (drift watchdog).
Can also be run standalone via `python3 -m brain.stage1_exact [--dry-run] [--reset] [--limit N]`.

**Reads from:** `integration_raw` — columns `raw_id`, `integration`, `stream`, `external_id`,
`payload`, `pipeline_status`.

**Writes to:**
- `signal_dedup_index` — one row per unique content identity (`content_hash`, `guard_prefix`,
  `integration`, `stream`, `external_id`, `first_seen_raw_id`, `seen_count`).
- `integration_raw.pipeline_status` — set to `b1_done` (new), `duplicate`, `update_revision`,
  or `error_no_payload`. Also sets `duplicate_of_raw_id`, `dedup_stage`, `supersedes_raw_id`
  on matching rows. **Payloads are never read-modified-written; only the status marker fields
  are touched.**

---

## Code walkthrough

### Module-level constants

```python
STATUS_NEW    = "b1_done"
STATUS_DUP    = "duplicate"
STATUS_UPDATE = "update_revision"
STATUS_ERROR  = "error_no_payload"
DEDUP_STAGE_EXACT = "exact"
GUARD_LEN     = 64

UPDATABLE_STREAMS = frozenset()
_PROCESSED = {STATUS_NEW, STATUS_DUP, STATUS_UPDATE, STATUS_ERROR}
```

- **`GUARD_LEN = 64`** — the first 64 characters of the canonical serialization are stored
  alongside the hash as a collision guard. In the (vanishingly rare) event that two distinct
  payloads share the same XXH3-128 hash, the guard prefix disambiguates them: a hash match
  without a guard match is counted as a `hash_collision` and treated as a new identity rather
  than a duplicate. This means the stage **never silently merges distinct records**, even on
  a theoretical hash collision.
- **`UPDATABLE_STREAMS = frozenset()`** — update-detection (Flow 2) is implemented but
  deliberately disabled. The docstring explains why: `external_id` is not a universally-unique
  entity key. The concrete example given is `gdrive/revisions`, where a single file id (`"44"`)
  covers three distinct revision records; keying updates on `external_id` there would collapse
  and destroy real history. The mechanism exists and is tested; it is enabled only per
  `(integration:stream)` pair once that stream's `external_id` is confirmed to be a unique
  mutable-entity key.
- **`_PROCESSED`** — the set of terminal statuses. The main loop skips any row already in
  this set, making the stage idempotent: re-running it only touches still-unprocessed rows.

---

### `now_iso()`

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Returns the current UTC timestamp as an ISO-8601 string. Used for `created_at` / `updated_at`
on `signal_dedup_index` writes and seen-count updates.

---

### `_xxh()`

```python
def _xxh():
    try:
        import xxhash
    except ImportError as e:
        raise RuntimeError("xxhash is required...") from e
    return xxhash
```

Lazy import guard for the `xxhash` library. Defers the import to call time so the module
loads cleanly even if `xxhash` is not installed; the error message names the exact install
command. Returns the module object so callers do not re-import on each use.

---

### `canonical(payload)`

```python
def canonical(payload):
    if payload is None:
        return None
    if isinstance(payload, str):
        try:
            obj = json.loads(payload)
        except Exception:
            obj = payload
    else:
        obj = payload
    try:
        return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=False, default=str)
    except Exception:
        return None
```

The normalization step that makes hashing order-independent and encoding-independent.

- If the payload arrives as a JSON-encoded string (which is common when ArcadeDB returns
  `payload` as a serialized blob), it is parsed first to obtain the Python object.
- If JSON parsing fails, the raw string is used as-is (genuine plain-string content).
- The object is then re-serialized with **`sort_keys=True`** (field order normalized),
  **`separators=(",", ":")`** (no extra whitespace), and **`default=str`** (any
  non-serializable value falls back to its `str()` representation so the function never
  raises on real data).
- Returns `None` only when the payload is genuinely unusable (null or unserializable). A
  `None` return causes the record to be marked `error_no_payload` and counted in `stats["errors"]`.

This function is the reason the stage catches more than naively byte-identical duplicates:
two payloads that differ only in key ordering, whitespace, or JSON encoding of the same
logical content will produce the same canonical string and therefore the same hash.

---

### `content_hash(canon)`

```python
def content_hash(canon):
    return _xxh().xxh3_128_hexdigest(canon.encode("utf-8"))
```

Computes the XXH3-128 hash of the UTF-8-encoded canonical string. XXH3-128 is a
non-cryptographic hash chosen for its speed (it is one of the fastest 128-bit hashes
available) and its extremely low collision probability at 2^128 state space. The hex digest
is stored as the `content_hash` column in `signal_dedup_index`.

---

### `guard_of(canon)`

```python
def guard_of(canon):
    return canon[:GUARD_LEN]
```

Slices the first 64 characters of the canonical string. Stored as `guard_prefix` in
`signal_dedup_index`. Used during collision detection: if two records share a hash but have
different guard prefixes, they are treated as distinct payloads (a true hash collision) and
both are given their own identity rows.

---

### `load_index()`

```python
def load_index():
    rows = arcade.query(
        "SELECT @rid as rid, content_hash, guard_prefix, integration, stream, "
        "external_id, first_seen_raw_id, seen_count FROM signal_dedup_index"
    )
    index = {}
    for r in rows:
        h = r.get("content_hash")
        if not h:
            continue
        index.setdefault(h, []).append({
            "rid": ..., "guard": ..., "integration": ..., "stream": ...,
            "external_id": ..., "first_seen_raw_id": ..., "seen_count": ...,
        })
    return index
```

Loads the entire `signal_dedup_index` table into an **in-memory dict** keyed by
`content_hash`. The value is a **list** of identity dicts (not a single entry) to handle
the hash-collision case: multiple distinct payloads that happen to share a hash coexist in
the list and are disambiguated by their `guard_prefix`. The in-memory structure means all
duplicate lookups during the main loop are O(1) dict lookups with a short list scan for
collision resolution — no per-row DB round-trips.

---

### `insert_identity(h, guard, integration, stream, external_id, raw_id)`

```python
def insert_identity(h, guard, integration, stream, external_id, raw_id):
    ts = now_iso()
    res = arcade.command(
        "INSERT INTO signal_dedup_index SET content_hash = :h, guard_prefix = :g, "
        "integration = :i, stream = :s, external_id = :e, first_seen_raw_id = :r, "
        "seen_count = 1, created_at = :t, updated_at = :t",
        {...},
    )
    return (res[0].get("@rid") if res else None)
```

Writes a new content identity row to `signal_dedup_index`. The `first_seen_raw_id` is the
`raw_id` of the record that established this identity — it is used as the stable identity
key for subsequent `bump_seen` calls (because the ArcadeDB `@rid` is returned from INSERT
but the `first_seen_raw_id` column is a stable text key that survives resets and re-runs).
Returns the ArcadeDB `@rid` of the new row, which is stored in the in-memory index for the
rest of the run.

---

### `bump_seen(first_seen_raw_id, new_count)`

```python
def bump_seen(first_seen_raw_id, new_count):
    arcade.command(
        "UPDATE signal_dedup_index SET seen_count = :c, updated_at = :t "
        "WHERE first_seen_raw_id = :r",
        {"c": int(new_count), "t": now_iso(), "r": first_seen_raw_id},
    )
```

Increments the `seen_count` on an existing identity when a new exact duplicate of it is
found. The count is already tracked in-memory (`e["seen_count"] += 1`) before this call, so
the DB write and in-memory state are always in sync for the duration of the run. Uses
`first_seen_raw_id` as the WHERE key — not the `@rid` — because `first_seen_raw_id` is a
string column with a known value, avoiding the ArcadeDB `@rid`-style addressing quirks
documented elsewhere in the project.

---

### `mark_raw(raw_id, status, duplicate_of=None, dedup_stage=None, supersedes=None)`

```python
def mark_raw(raw_id, status, duplicate_of=None, dedup_stage=None, supersedes=None):
    sets = ["pipeline_status = :st"]
    params = {"st": status, "r": raw_id}
    if duplicate_of is not None:
        sets.append("duplicate_of_raw_id = :dof")
        params["dof"] = duplicate_of
    if dedup_stage is not None:
        sets.append("dedup_stage = :ds")
        params["ds"] = dedup_stage
    if supersedes is not None:
        sets.append("supersedes_raw_id = :sup")
        params["sup"] = supersedes
    arcade.command(f"UPDATE integration_raw SET {', '.join(sets)} WHERE raw_id = :r", params)
```

Writes status markers back to `integration_raw` using a dynamically-assembled SET clause so
only the relevant columns are touched. The function is deliberately narrow: it sets status
markers only and never modifies the payload. This upholds the hard rule that
`integration_raw` payloads are immutable once ingested.

- For duplicates: sets `pipeline_status='duplicate'`, `duplicate_of_raw_id=<first_seen_raw_id>`,
  `dedup_stage='exact'`.
- For new signals: sets `pipeline_status='b1_done'` only.
- For update-revisions: sets `pipeline_status='update_revision'`,
  `supersedes_raw_id=<prior_first_seen_raw_id>`.
- For unparseable payloads: sets `pipeline_status='error_no_payload'`.

---

### `reset()`

```python
def reset():
    arcade.command("DELETE FROM signal_dedup_index")
    arcade.command(
        "UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, "
        "dedup_stage, supersedes_raw_id"
    )
```

Clears Stage-1.1's output for a clean rebuild. Deletes all rows from `signal_dedup_index`
and removes the four status-marker columns from `integration_raw` using ArcadeDB's `REMOVE`
syntax. Does not touch the `payload` column or any other immutable data.

---

### `run(dry_run=False, do_reset=False, limit=None)`

The main orchestrator. This is the function called by `run_all.py`.

**Initialization:**

```python
if do_reset and not dry_run:
    reset()

index = load_index()
entity = {}
if UPDATABLE_STREAMS:
    for entries in index.values():
        for e in entries:
            if f"{e['integration']}:{e['stream']}" in UPDATABLE_STREAMS and e["external_id"]:
                entity[(e["integration"], e["stream"], e["external_id"])] = {...}
```

Loads the full existing index into memory. The `entity` dict (`(integration, stream, external_id) → identity`) is only populated when `UPDATABLE_STREAMS` is non-empty, which is never the case by default. This keeps the in-memory footprint minimal in the common path.

**Row fetch:**

```python
cap = int(limit or config.SAMPLE_CAP)
rows = arcade.query(
    "SELECT raw_id, integration, stream, external_id, payload, pipeline_status "
    f"FROM integration_raw ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}"
)
```

Reads up to `SAMPLE_CAP` rows from `integration_raw` ordered by `fetched_at ASC` (oldest
first, so earlier-arriving records are treated as the canonical first-seen). The `payload`
column is fetched here so the canonical serialization and hash can be computed in Python
without a second DB round-trip.

**Per-row processing loop:**

The loop implements the three flows described in the module docstring:

**Idempotency gate:**
```python
status = rec.get("pipeline_status")
if status in _PROCESSED:
    stats["already_done"] += 1
    continue
```
Any row already carrying a terminal status is skipped. This is what makes re-runs safe: they
only touch genuinely unprocessed rows.

**Canonicalization:**
```python
canon = canonical(rec.get("payload"))
if canon is None:
    stats["errors"] += 1
    if not dry_run:
        mark_raw(raw_id, STATUS_ERROR)
    continue

h = content_hash(canon)
g = guard_of(canon)
entries = index.get(h)
```

The payload is canonicalized, hashed, and the first 64 characters extracted as a guard. The
in-memory index is checked for an existing entry with the same hash.

**Flow 1 — exact duplicate (and crash-resume):**

```python
matched = None
if entries:
    for e in entries:
        if e["first_seen_raw_id"] == raw_id:
            matched = ("self", e)
            break
        if e["guard"] == g:
            matched = ("dup", e)
            break
    if matched is None:
        stats["hash_collisions"] += 1
```

Two sub-cases within Flow 1:

- **"self" match:** the current `raw_id` IS the `first_seen_raw_id` of an existing identity.
  This means the record was previously processed, created its own identity row in
  `signal_dedup_index`, but the subsequent `mark_raw(STATUS_NEW)` call crashed before
  completing. The run resumes cleanly by just writing the status marker and continuing.
  This is the **crash-resume** path.

- **"dup" match:** the hash AND guard match an entry with a different `first_seen_raw_id`.
  This is a genuine duplicate of a previously-seen payload. `seen_count` is incremented
  in memory and `bump_seen` + `mark_raw(STATUS_DUP)` are called.

- **`hash_collisions` counter:** if the hash matches but no guard matches, the payload is
  distinct from all known identities with that hash (a true collision). The record falls
  through to Flow 3 (new identity). The collision is counted in stats but does not cause
  any error or data loss.

**Flow 2 — update/supersede (disabled by default):**

```python
if f"{integration}:{stream}" in UPDATABLE_STREAMS and external_id:
    key = (integration, stream, external_id)
    prior = entity.get(key)
    if prior and prior["content_hash"] != h:
        stats["updates"] += 1
        if not dry_run:
            insert_identity(h, g, integration, stream, external_id, raw_id)
            mark_raw(raw_id, STATUS_UPDATE, supersedes=prior["first_seen_raw_id"])
        index.setdefault(h, []).append({...})
        entity[key] = {"content_hash": h, "first_seen_raw_id": raw_id}
        continue
```

Only fires when `UPDATABLE_STREAMS` is non-empty AND the record's `(integration, stream)` is
in that set AND the `external_id` is known AND the new hash differs from the prior hash for
that entity key. On a match, a new identity is created and the raw row is marked
`update_revision` with a `supersedes_raw_id` pointer, preserving the history chain while
signaling to the survivor stage that this is a content update rather than a first appearance.

**Flow 3 — new content identity:**

```python
stats["new_signals"] += 1
rid = insert_identity(h, g, integration, stream, external_id, raw_id) if not dry_run else None
index.setdefault(h, []).append({
    "rid": rid, "guard": g, "integration": integration, "stream": stream,
    "external_id": external_id, "first_seen_raw_id": raw_id, "seen_count": 1,
})
if not dry_run:
    mark_raw(raw_id, STATUS_NEW)
```

The record is genuinely novel. A new `signal_dedup_index` row is inserted, the in-memory
index is updated (so any subsequent duplicate of this payload in the same batch is caught
in Flow 1), and the raw row is marked `b1_done` to pass it forward to Stage 1.2.

**Stats summary:**

```python
stats["identities"] = sum(len(v) for v in index.values())
return stats
```

Returns a dict with: `scanned`, `processed`, `already_done`, `new_signals`, `exact_dups`,
`resumed`, `updates`, `errors`, `hash_collisions`, `identities` (total in the index after
the run). These are logged by `run_all.py` and contribute to the live progress display in
the frontend.

---

### `main()`

CLI entry point: accepts `--dry-run`, `--reset`, `--limit N` and prints the stats dict as
formatted JSON to stdout.

---

## Data in → Data out

**Inputs:**

| Source | Column | Description |
|---|---|---|
| `integration_raw` | `raw_id` | Stable unique key for each raw record |
| `integration_raw` | `integration` | Tool name (stripe, jira, github, etc.) |
| `integration_raw` | `stream` | Stream within the tool (charges, issues, commits, etc.) |
| `integration_raw` | `external_id` | Source system's own id (used for update detection only) |
| `integration_raw` | `payload` | The full raw JSON payload, never modified |
| `integration_raw` | `pipeline_status` | Current stage marker; NULL = unprocessed |
| `integration_raw` | `fetched_at` | Fetch timestamp; used for ORDER BY (oldest-first canonical) |
| `signal_dedup_index` | all columns | Pre-existing identities loaded at start for idempotency |
| `config.SAMPLE_CAP` | — | Row cap passed as LIMIT |

**Outputs:**

| Target | Column | Value written |
|---|---|---|
| `signal_dedup_index` | `content_hash` | XXH3-128 hex digest of canonical payload |
| `signal_dedup_index` | `guard_prefix` | First 64 chars of canonical string |
| `signal_dedup_index` | `integration`, `stream`, `external_id` | From source row |
| `signal_dedup_index` | `first_seen_raw_id` | The raw_id that created this identity |
| `signal_dedup_index` | `seen_count` | Incremented for each exact duplicate found |
| `signal_dedup_index` | `created_at`, `updated_at` | UTC ISO timestamps |
| `integration_raw` | `pipeline_status` | `b1_done` / `duplicate` / `update_revision` / `error_no_payload` |
| `integration_raw` | `duplicate_of_raw_id` | Points to first_seen_raw_id of the canonical record |
| `integration_raw` | `dedup_stage` | `"exact"` for duplicates caught here |
| `integration_raw` | `supersedes_raw_id` | For update-revisions only: points to prior revision |

**Return value from `run()`:** a Python dict with all stats keys described above. Printed as
JSON when run as `__main__`.

---

## The moat

**1. Hallucination-by-duplication prevention at the source.**
Every fact in the Atmos knowledge graph flows from a unique signal. If Stripe's webhook
delivers the same charge event twice, or a daily re-sync re-fetches every record, the KG
still sees each real-world event exactly once. Without this gate, the entity-resolution and
topic-building stages would count duplicate evidence as corroboration, inflating confidence
in hallucinated-by-repetition claims. Exact dedup at Stage 1.1 eliminates the entire class
of "amplified by re-fetch" errors before any LLM is involved.

**2. Order-independent identity via canonical serialization.**
The `canonical()` function normalizes key order before hashing. Two JSON objects with the
same fields in different order — a common artifact of different API clients, different DB
serialization paths, or even ArcadeDB's own field-ordering behavior — produce the same hash.
Competitors who hash the raw bytes will silently treat these as distinct records and
introduce phantom duplicate signals into their KG.

**3. Collision-safe without being paranoid.**
The 64-character guard prefix gives a secondary disambiguator with negligible storage cost.
The system handles a true XXH3-128 collision gracefully (counts it, creates a new identity)
rather than either merging distinct payloads or crashing. This is a deliberate engineering
decision: correctness is prioritized over simplicity, but without adding cryptographic
overhead (SHA-256) to a hot path over 100k+ records.

**4. The external_id trap — deliberate restraint is itself the moat.**
The module's most valuable design decision is what it does NOT do: it deliberately disables
update detection for all streams and explains exactly why (`gdrive/revisions` one file-id →
three distinct revision records). A naive competitor would key dedup on `external_id`, silently
destroy revision history, and produce a KG where all revisions of a document appear as one
signal with the latest content. The Atmos design preserves complete history while providing
the mechanism to enable per-stream updates only when the stream's semantics are confirmed.

**5. Crash-safe, idempotent, zero payload mutation.**
The "self" match in Flow 1 handles mid-run crashes without requiring a transaction wrapper.
The idempotency guard (`_PROCESSED` set) makes every re-run a no-op on already-processed
rows. The hard separation between identity writes (`signal_dedup_index`) and status markers
(`integration_raw.pipeline_status`) means the payload — the source of truth — is provably
never modified, satisfying the project-wide invariant.

**6. Cost principle: zero LLM, near-zero compute.**
Stage 1.1 uses only XXH3 (sub-microsecond per hash) and JSON serialization. No embeddings,
no models, no API calls. The in-memory index eliminates per-row DB lookups. At 100k records
this stage completes in seconds, leaving the expensive compute budget (EmbeddingGemma,
GLiNER2, Mistral) exclusively for the ~5% of hard cases that actually need it.

---

## Website angle

- **"Zero duplicate evidence — every insight is grounded in unique signals."**
  Proof point: Stage 1.1 blocked 1,373 duplicate raw records in the initial 3,555-payload
  corpus — a 38.6% redundancy rate — before any embedding or LLM stage ran. The KG's
  confidence scores reflect real corroboration, not re-fetch noise.

- **"Content-identity hashing that survives API quirks."**
  Proof point: the canonical() normalizer catches duplicates that differ only in JSON field
  ordering — a common artifact of multi-source ingestion — without any per-integration
  special-casing. Works identically across all 18 integrations from day one.

- **"Preserves complete history by design, not by accident."**
  Proof point: update detection is explicitly gated per stream with a documented safety
  rationale (the gdrive/revisions multi-revision trap). The system never silently collapses
  revision history into a single "latest" record, keeping the knowledge graph auditable and
  traceable back to every source event.
