# stage2_er.py — Entity Resolution Matchmaker: the cross-integration linchpin

**`brain/stage2_er.py`** · Write Path · Stage 2.ER · ~315 lines · System python3 brain pipeline (`python3 -m brain.stage2_er` or invoked by `brain/run_all.py`)

---

## What it is

Stage 2.ER is the entity resolution (ER) matchmaker: it reads every typed entity mention extracted by Lanes S and T from `candidate_triples`, and decides for each mention whether to merge it into an existing canonical entity node in `kg_nodes`, mint a new one, or flag it as ambiguous for human review. Its core purpose is collapsing the same real-world object seen across multiple integrations — Stripe's `"Acme Corp"`, Zendesk's `"acme.com"`, and Jira's `"acme"` all pointing to one shared node — so that later KG-write edges (MENTIONS, SHARED_ENTITY, REL) connect across tools. Without this stage, each integration's signals are isolated islands; with it, a single resolved entity like `v2.2.1` or `promo-code` becomes the cross-integration glue that makes "why is checkout dropping?" answerable from 18 simultaneous sources.

The stage is deliberately conservative: a wrong merge (collapsing two genuinely different things into one node) is worse than a miss, because it would inject false cross-tool links into the graph and corrupt downstream reasoning. ER never forces a merge; it routes ambiguous cases to `review_queue` and still mints a node for the mention so evidence is never lost.

---

## Where it sits

**Called by:** `brain/run_all.py` at step `"2.ER_resolve"` (after Stage 2.V NLI fact-check, before `embed_nodes`). Also callable standalone: `python3 -m brain.stage2_er [--dry-run] [--reset] [--limit N]`.

**Reads:**
- `candidate_triples` — rows with `status='entities_extracted'` (mentions from Lane S/T NER pass) and `status='verified'` (relation triples that passed the NLI gate in Stage 2.V). Fetches `triple_id`, `source_signal_id`, `object_text`, `object_type` (for mentions rows), and `subject_text`/`subject_type`/`object_text`/`object_type` (for relation triples).
- `kg_nodes` — all existing `node_type='entity'` rows, loaded into in-memory indexes at startup to avoid a DB hit per mention.
- `entity_resolution_map` — prior run's mappings; pre-seeded into the in-memory embedding index so new mentions can vector-match against nodes minted in a previous run.

**Writes:**
- `kg_nodes` — new entity nodes (`node_type='entity'`, with `entity_type`, `label`, `canonical_key`, `aliases[]`, `embedding`, `source_count`, `provenance='stage2_er'`); also bumps `source_count` on existing matched nodes.
- `entity_resolution_map` — one row per resolved mention (`mention_text`, `mention_type`, `node_id`, `method`, `confidence`, `source_signal_id`).
- `candidate_triples` — back-fills `subject_node_id` and/or `object_node_id` on every resolved triple, and advances `status` from `'verified'` (or `'entities_extracted'`) to `'resolved'`.
- `review_queue` — one row per ambiguous embed-match (score between `ER_REVIEW_LOW=0.80` and `ER_EMBED_THRESHOLD=0.88`).

**Downstream consumer:** Stage 3 (`brain/stage3_kg.py`) reads `candidate_triples` WHERE `status='resolved'` and uses the back-filled `subject_node_id`/`object_node_id` to `CREATE EDGE` in ArcadeDB, materializing MENTIONS and REL edges between signal nodes and canonical entity nodes. The `entity_resolution_map` table is also surfaced by `server.py`'s `/api/graph/node/{id}` endpoint, which queries it to show which raw mention texts resolved to a given entity node in the KG Graph Explorer.

**Logic module:** `brain/er_matcher.py` (pure Python, no DB) provides all the normalization, key derivation, alias expansion, and strategy dispatch that `stage2_er.py` calls. The split keeps the matchmaking logic testable without a DB.

---

## Code walkthrough

### Module-level constants

```python
ENTITY_NODE_TYPES = set(config.ENTITY_NODE_TYPES)
EMBED_TYPES = {t for t, s in config.ER_TYPE_STRATEGY.items() if s == "embed"}
```

`ENTITY_NODE_TYPES` is the frozen set of entity types that become shared KG nodes: `{company, person, customer, product, feature, service, version, bug, incident, commit, event, metric, file}`. Types like `status`, `money`, `datetime` are `PROPERTY_TYPES` — they become facts on the signal node but never shared entity nodes, so a charge amount or a timestamp never spawns a useless singleton node. `EMBED_TYPES` is derived from the per-type strategy config and is `{incident, feature, service, product, metric}` — the descriptive, naturally language-bearing types that benefit from semantic similarity matching in addition to exact string equality.

---

### `reset()`

Idempotent teardown of all ER output. Three ArcadeDB operations:

1. `DELETE VERTEX FROM kg_nodes WHERE node_type = 'entity'` — entity nodes are a VERTEX type in ArcadeDB and require `DELETE VERTEX` (plain `DELETE FROM` is doc-only and would fail silently).
2. `DELETE FROM entity_resolution_map` — clears all resolution records.
3. Two-statement UPDATE on `candidate_triples`: first `SET status='verified' WHERE status='resolved'` (rolls back the status advance), then `REMOVE subject_node_id, object_node_id WHERE status='verified'` — ArcadeDB does not allow `SET` and `REMOVE` in a single `UPDATE`, so this is two statements. A `DELETE FROM review_queue WHERE stage='2.ER'` is wrapped in a try/except because the table may not exist yet on a fresh DB.

---

### `_load_entities()` → `(key_index, nodes)`

Pulls all existing entity nodes from `kg_nodes` into two in-memory dicts:

- `nodes: {node_id → record}` — the full row, used to call `_bump()` when a mention matches an existing node.
- `key_index: {canonical_or_alias_key → node_id}` — populated with `canonical_key` (primary lookup key, e.g. `"version::v2.2.1v"`) and every alias from the `aliases` JSON array field. Aliases are stored as a JSON string in ArcadeDB and are parsed with `json.loads`. The `setdefault` call on aliases means the first-seen node owns a given alias key — deliberate: alias keys are namespaced by type so cross-type collisions cannot happen.

Pre-loading into memory is the cost principle in action: one DB round-trip at startup rather than one per mention.

---

### `_collect_mentions()` → `list[dict]`

Two ArcadeDB queries that together enumerate every entity mention to resolve:

**Query 1 — mentions rows:**
```sql
SELECT triple_id, source_signal_id, object_text, object_type
FROM candidate_triples
WHERE predicate='mentions' AND status='entities_extracted'
```
These come from both Lane S (structured field values typed by the field map) and Lane T (GLiNER2 NER output). Only mentions whose `object_type` is in `ENTITY_NODE_TYPES` are collected; the signal node itself (the subject of a mentions triple) is never resolved here — it becomes a signal node in Stage 3.

**Query 2 — verified relation triples:**
```sql
SELECT triple_id, source_signal_id, subject_text, subject_type, object_text, object_type
FROM candidate_triples WHERE status='verified'
```
For each row, both the `subject` side and the `object` side may be ENTITY_NODE_TYPES and both get an entry. This ensures that relation triples like `(v2.2.1, affects, checkout-service)` have both nodes resolved before Stage 3 tries to create the edge.

Each entry carries a `role` field (`"subject"` or `"object"`) so `_backfill()` knows which column to update.

---

### `run(dry_run=False, do_reset=False, limit=None)` — the main orchestrator

**Step 1: Setup.**
After optional reset, calls `_load_entities()` and `_collect_mentions()`. `limit` truncates the mention list for testing.

**Step 2: Person first-name → full-name merge map.**
A single-pass pre-scan builds `person_first_map: {first_name → full_name}` for unambiguous first-name normalization:

```python
person_full = set()
for m in mentions:
    if m["type"] == "person":
        nn = er_matcher.normalize(m["name"])
        if nn and len(nn.split()) >= 2:
            person_full.add(nn)
first_to_full = {}
for full in person_full:
    first = full.split()[0]
    if first in first_to_full:
        first_to_full[first] = None   # ambiguous → don't merge
    else:
        first_to_full[first] = full
person_first_map = {k: v for k, v in first_to_full.items() if v}
```

This handles the "arya" / "Arya Mahadik" split: a bare single-token person name is rewritten to the full name only when exactly one full name starts with that token. If two people share a first name (`"john smith"` / `"john doe"`), `"john"` stays its own node — never force-merged.

**Step 3: Per-type embedding index pre-seed.**
For types in `EMBED_TYPES`, loads existing entity embeddings from `nodes` into `embed_index: {entity_type → [(node_id, np.array)]}`. This is critical for incremental runs: a node minted in a previous pipeline run is available for cosine matching against new mentions, not just nodes created in the current invocation.

**Step 4: Batch embed all distinct embed-type names.**
```python
embed_names = sorted({(m["type"], er_matcher.normalize(m["name"]))
                      for m in mentions
                      if m["type"] in EMBED_TYPES and not er_matcher.is_droppable(...)})
vecs = emb.embed([n for (_t, n) in embed_names])
name_vec = {(t, n): np.asarray(v) for (t, n), v in zip(embed_names, vecs)}
```
All embed-type names are deduplicated and batched into one `embedder.embed()` call using EmbeddingGemma-308M (768-d). This is a direct application of the cost principle: N distinct names → 1 batch inference call, not N calls.

**Step 5: `resolve_one(m)` — the per-mention resolver.**

This closure holds the full resolution logic. Steps in order:

1. **Drop guard.** If `etype not in ENTITY_NODE_TYPES` or `er_matcher.is_droppable(etype, name)` returns True, increment `stats["dropped"]` and return None. The `is_droppable` function in `er_matcher.py` rejects: empty names, names shorter than `ER_MIN_NAME_LEN=2` or longer than `ER_MAX_NAME_LEN=80`, names in `ER_STOPWORDS` (a curated set including generic words like `"customer"`, `"production"`, `"error"`, `"service"` that must never become shared nodes), pure-digit version mentions, and git branch names (`"main"`, `"master"`, `"staging"`) mis-typed as versions.

2. **Person first-name rewrite.** If `etype == "person"` and the normalized name has exactly one token that appears in `person_first_map`, the name is rewritten to the full name before any keying — so `"arya"` and `"Arya Mahadik"` share one node.

3. **Compute canonical key.** `ck = er_matcher.canonical_key(etype, name)` returns `f"{entity_type}::{normalize(name)}"` — always namespaced by type, so a `"checkout"` service node is distinct from a `"checkout"` product node.

4. **Exact / alias match (all strategies).** `er_matcher.match_exact_candidates(etype, name, key_index)` first tries the canonical key directly in `key_index`. For `alias` strategy types (person, company, customer), it also tries every alias key from `er_matcher.alias_keys()`:
   - Email address → local-part alias (same entity type only; links `"a.mahadik@acme.com"` ↔ `"A Mahadik"`).
   - Domain head → company/customer alias (e.g., `"acme.com"` → `"company::acme"`).
   - A person's email domain never emits a `company::` key — this is explicit in `er_matcher.alias_keys()` and prevents collapsing two different people from the same company into the company node.
   If a match is found, `_bump()` increments `source_count` on the matched node and returns the `node_id`.

5. **Embedding match (embed-strategy types only).** For descriptive entity types (`feature`, `service`, `product`, `incident`, `metric`), if the pre-computed vector is available and the embed index is non-empty, it does a linear cosine scan:
   ```python
   best_nid, best = None, 0.0
   for nid2, v2 in embed_index[etype]:
       sim = float(np.dot(v, v2))
       if sim > best:
           best, best_nid = sim, nid2
   ```
   (Vectors are unit-normalized at embedding time, so `np.dot` is cosine similarity.)
   - `sim >= ER_EMBED_THRESHOLD (0.88)` → merge: bump and return.
   - `ER_REVIEW_LOW (0.80) <= sim < 0.88` → ambiguous: queue to `review_queue` (the borderline case is preserved for inspection) and mint a new node (evidence not lost).
   - `sim < 0.80` → mint new node.

   The threshold of 0.88 is deliberately strict. The module docstring notes: "study showed near-dups need a high bar to avoid merging 'approval step' with 'escalation path'". Generic descriptive phrases cluster close in embedding space and would over-merge at a lower threshold.

6. **Mint new node (all non-matched paths).** `_new_node(bw, etype, name, ck, aliases, embedding)` inserts into `kg_nodes` via the `BatchWriter`. New nodes for embed-strategy types are immediately appended to `embed_index[etype]` so a later mention in the same run can match against them.

**Step 6: Main loop.** Iterates over all mentions, calls `resolve_one`, then for each resolved `node_id`:
- Calls `_map(bw, ...)` to write a row to `entity_resolution_map`.
- Calls `_backfill(bw, tid, role, nid)` to set `subject_node_id` or `object_node_id` on the `candidate_triples` row and advance its status to `'resolved'`.
- All three writes (`kg_nodes` INSERT or UPDATE, `entity_resolution_map` INSERT, `candidate_triples` UPDATE) are buffered through `BatchWriter(tolerant=True)` and flushed in batches of `KG_WRITE_BATCH=200` statements per ArcadeDB `sqlscript` round-trip.

**Step 7: Final flush and stats.**
`bw.flush()` drains the remaining buffer. Returns a `stats` dict with: `mentions`, `dropped`, `exact_merged`, `embed_merged`, `new_nodes`, `ambiguous`, `backfilled`, `errors`, `by_type` (resolved count per entity type), and `distinct_entity_nodes` (live count from `kg_nodes`).

---

### `_new_node(bw, entity_type, name, key, aliases, embedding)`

Buffers a single `INSERT INTO kg_nodes` via the `BatchWriter`. Notable: `aliases` is serialized with `json.dumps(sorted(aliases))` — sorted for determinism. `embedding` is serialized as `json.dumps(embedding)` if present (can be None for exact/alias-strategy types where no vector was computed). `provenance='stage2_er'` is hardcoded so the KG explorer can display the source of each entity node. Returns the freshly generated `uuid4` node ID synchronously (before the batch flushes) so subsequent statements in the same batch can reference it.

---

### `_bump(bw, nid, rec)`

Buffers `UPDATE kg_nodes SET source_count=:c WHERE node_id=:nid`. The count is incremented on the in-memory `rec` dict before buffering, so if the same node is matched multiple times within a batch, each bump sees the incremented value (not the stale DB value). The comment explains the ordering invariant: `_bump` is always buffered after the node's INSERT (if new) because `sqlscript` runs statements sequentially.

---

### `_map(bw, mention, etype, nid, method, conf, sid)`

Buffers an INSERT into `entity_resolution_map` with: `mention_text`, `mention_type`, `node_id`, `method` (the resolution strategy that matched: `"exact"`, `"alias"`, `"embed"`, or `"exact_norm"`), `confidence` (currently always `1.0` — the match thresholds are the gate, not a graded confidence), and `source_signal_id`. This table is the audit trail for every merge decision and the data source for the KG Explorer's "resolved-from mentions" panel.

---

### `_backfill(bw, tid, role, nid)`

```python
col = "subject_node_id" if role == "subject" else "object_node_id"
bw.add(f"UPDATE candidate_triples SET {col}=:nid, status='resolved' WHERE triple_id=:tid", ...)
```

The status advance to `'resolved'` is the handoff signal that Stage 3 reads: `WHERE status='resolved'` in `stage3_kg.py` is what pulls this triple into the graph-write pass.

---

### `_queue_review(m, score)`

Inserts into `review_queue` with `stage='2.ER'`, `reason='ambiguous_entity'`, the mention text/type, and the best-match cosine score. Wrapped in try/except because the table may not exist on a fresh DB. Only called when `ER_REVIEW_LOW <= score < ER_EMBED_THRESHOLD`.

---

### `er_matcher.py` — pure resolution logic

**`normalize(name)`** — lowercases, replaces `_` with space (so `"checkout_failed"` == `"Checkout Failed"`; this collapses the posthog snake_case vs mixpanel Title Case fragmentation), strips stray punctuation via regex `[^\w\s.@/-]`, and collapses whitespace.

**`is_droppable(entity_type, name)`** — the noise gate. Guards: empty after normalize; length outside `[ER_MIN_NAME_LEN, ER_MAX_NAME_LEN]` = `[2, 80]`; no letter or digit (`_HAS_ALNUM`); in `ER_STOPWORDS` (60+ manually curated generic terms); pure digit string for `ER_DROP_PURE_DIGIT_TYPES = {"version"}`; in `ER_VERSION_STOPWORDS = {"main", "master", "develop", "head", "staging", ...}` for version type. The stopword list includes both generic product terms (`"customer"`, `"production"`, `"service"`) and noise terms discovered from real ER review (`"wrong shirts"`, `"ai"`, `"sku"`). Critically, real entity names (person names, genuine PM concepts like `"approval step"`) are NOT in the stopword list — the list is kept conservative.

**`canonical_key(entity_type, name)`** — `f"{entity_type}::{normalize(name)}"`. The type namespace is load-bearing: without it, a `service::checkout` and a `product::checkout` would be the same key and get merged incorrectly.

**`alias_keys(entity_type, name)`** — generates extra lookup keys for alias-strategy types. Email parsing via `_EMAIL = re.compile(r"[\w.+-]+@([\w.-]+)")`:
- The email local-part (dots/underscores replaced with spaces) becomes a same-type alias.
- The domain head (e.g. `"acme"` from `"acme.com"`) becomes a `company::` or `customer::` alias, but NEVER a `person::` alias — preventing the worst false-merge (two people at the same company collapsing into the company node).
- A bare domain like `"acme.com"` (no `@`, contains `.`, no spaces, is `company`/`customer` type) also generates a domain-head alias.

**`strategy_for(entity_type)`** — returns the strategy string from `config.ER_TYPE_STRATEGY`. The full strategy map:
- `exact_id`: `commit` (SHA is a stable identifier; any deviation = different thing)
- `exact_norm`: `version`, `bug`, `event`, `file` (normalized string equality is sufficient; `v2.2.1v` == `V2.2.1V`)
- `alias`: `customer`, `company`, `person` (email/domain/name cross-forms)
- `embed`: `incident`, `feature`, `service`, `product`, `metric` (descriptive phrases need semantic similarity)

**`match_exact_candidates(entity_type, name, index)`** — tries canonical key, then alias keys (if strategy is `"alias"`). Returns the list of candidate node ids. (The thin single-hit wrapper `match_exact` was removed — it had no callers.)

---

## Data in → Data out

**Inputs:**

| Source | Fields consumed |
|---|---|
| `candidate_triples` (status `entities_extracted`) | `triple_id`, `source_signal_id`, `object_text`, `object_type` |
| `candidate_triples` (status `verified`) | `triple_id`, `source_signal_id`, `subject_text`, `subject_type`, `object_text`, `object_type` |
| `kg_nodes` (node_type `entity`) | `node_id`, `entity_type`, `label`, `canonical_key`, `aliases`, `embedding`, `source_count` |
| `entity_resolution_map` | `mention_text`, `mention_type`, `node_id`, `method` (for pre-seeding embed index only) |
| `config` knobs | `ENTITY_NODE_TYPES`, `PROPERTY_TYPES`, `ER_TYPE_STRATEGY`, `ER_EMBED_THRESHOLD=0.88`, `ER_REVIEW_LOW=0.80`, `ER_MIN_NAME_LEN=2`, `ER_MAX_NAME_LEN=80`, `ER_STOPWORDS`, `ER_DROP_PURE_DIGIT_TYPES`, `ER_VERSION_STOPWORDS` |

**Outputs:**

| Target | Fields written |
|---|---|
| `kg_nodes` (new entity nodes) | `node_id` (uuid4), `node_type='entity'`, `entity_type`, `label`, `canonical_key`, `aliases` (JSON array, sorted), `embedding` (JSON 768-d float array or null), `source_count=1`, `first_seen` (ISO UTC), `provenance='stage2_er'` |
| `kg_nodes` (existing, on match) | `source_count` bumped by 1 |
| `entity_resolution_map` | `map_id` (uuid4), `mention_text`, `mention_type`, `node_id`, `method`, `confidence=1.0`, `source_signal_id`, `created_at` |
| `candidate_triples` | `subject_node_id` and/or `object_node_id` back-filled; `status` advanced to `'resolved'` |
| `review_queue` | `review_id`, `stage='2.ER'`, `triple_id`, `reason='ambiguous_entity'`, `mention_text`, `mention_type`, `score`, `created_at` |

**Return value:** `stats` dict with keys `dry_run`, `reset`, `mentions`, `dropped`, `exact_merged`, `embed_merged`, `new_nodes`, `ambiguous`, `backfilled`, `errors`, `by_type`, `distinct_entity_nodes`.

---

## The moat

**Cross-integration linking would be impossible without this stage.** A Stripe charge mentioning `"Acme Corp"` and a Zendesk ticket mentioning `"acme.com"` live in separate `signal_clean` rows with no common field. The only way to know they are about the same customer is through entity resolution. Once resolved to one `kg_nodes` entity, both signals acquire a MENTIONS edge to that node, and Stage 3 materializes a SHARED_ENTITY edge between them — creating the graph link that the Personalized PageRank traversal can follow at query time. Without ER, the read path cannot trace "Stripe failures connected to Zendesk escalations" no matter how sophisticated its algorithms.

**Conservative-by-design prevents hallucinated cross-tool links.** The hardest failure mode in an ER system for a PM is a false merge: two different things — say `"checkout"` as a Stripe payment flow and `"checkout"` as a Git branch — collapsing into one node and creating fake connections across integrations. The defense is multi-layered here: (1) type-namespaced canonical keys so `service::checkout` ≠ `version::checkout`; (2) the large curated stopword list preventing generic terms from ever becoming shared nodes; (3) an embed threshold of 0.88 for descriptive types — measurably higher than the dangerous "near-dup" zone studied on real data; (4) separate git-branch stopwords for the version type; (5) pure-digit guards blocking GLiNER2 mis-extractions like `"2104"` being typed as a version. The design comment is explicit: "Wrong merges are worse than misses."

**Type-aware alias matching solves cross-form identity without over-merging.** Stripe stores a customer by `cus_xxxx` ID; Zendesk stores them by email `a@acme.com`; Jira might store them by name `"Arya Mahadik"`. All three forms collapse to the same entity via the alias-strategy's email-local-part and domain-head aliases. The critical constraint — a person's email domain never generates a `company::` key — is a single-line guard that prevents the worst class of false merge (all employees at one company merging into the company entity).

**Determinism within a run.** Mentions are processed in a stable order (collected from sorted DB queries, embed names sorted before batch inference). The embed index is built before the loop begins so a name seen early in the run does not have an advantage over the same name seen later (batch vectors are pre-computed). The `person_first_map` pre-scan runs before any resolution. The combination means two runs on the same data produce the same entity graph — a non-trivial property when 600+ signals are being processed across 18 integrations.

**Cost principle: one batch embedding call for the whole run.** All embed-type names are deduplicated and batched into a single `emb.embed([...])` call on EmbeddingGemma-308M (MPS-accelerated). The linear cosine scan over the embed index is pure NumPy — no model call per merge decision. The LLM is not involved in ER at all (the Mistral-Small adjudication mentioned in the CLAUDE.md spec is reserved for ambiguous-pair adjudication in a future pass and is not currently invoked here). This keeps ER fast enough to run over thousands of mentions in seconds.

**Provenance receipts on every node.** Every entity node carries `provenance='stage2_er'`; every resolution carries `method` and the originating `source_signal_id`. The `entity_resolution_map` table is surfaced directly in the KG Graph Explorer's node-detail panel as "resolved-from mentions", so a PM can click any entity node and see exactly which raw mention texts from which integrations collapsed into it — full auditability without reading any code.

---

## Website angle

- **"18 tools, one fact."** Atmos resolves the same customer, version, or bug mentioned across Stripe, Jira, Zendesk, and GitHub into a single canonical entity node — so when you ask "why is checkout failing?", the answer draws on corroborating signals from every tool at once, not one tool in isolation.

- **Grounded cross-tool linking, never guessed.** Every cross-integration connection in the knowledge graph is backed by a provenance receipt: the exact mention text, the source signal ID, and the resolution method (exact string match, alias, or measured semantic similarity above a calibrated threshold). Nothing is inferred or assumed — a link only exists if the evidence says so.

- **Conservative by design: a wrong link is worse than no link.** The ER engine uses type-namespaced keys, a curated stopword list vetted against real data from all 18 integrations, and a strict 0.88 cosine threshold for semantic matching — so generic terms like "production" or "checkout" never accidentally collapse unrelated signals into a single misleading node, and your PM's investigation is never sent down a false trail.
