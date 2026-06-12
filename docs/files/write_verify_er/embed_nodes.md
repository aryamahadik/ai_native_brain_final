# embed_nodes.py — Entity-node embedding backfill (Stage 2.ERb)

**`brain/embed_nodes.py`** · Write-path · 76 lines · system python3 brain pipeline (`python3 -m brain.embed_nodes` or invoked by `run_all.py`)

---

## What it is

Stage 2.ERb is a targeted backfill pass that ensures every entity node in `kg_nodes` carries a 768-d EmbeddingGemma vector — the same vector space used by signals, dedup, and entity resolution throughout the entire pipeline. The problem it solves: the Entity Resolution stage (2.ER) only computes embeddings for "embed-strategy" entity types (feature, service, product, metric, incident) because those are the types it resolves by cosine distance. Exact-matched types — person, version, customer, company, bug, event, file, commit — are resolved by string equality and therefore leave `kg_nodes.embedding = NULL`. Without this stage, those nodes are structurally invisible to §4 topic clustering (HDBSCAN), §3b weak-edge similarity comparisons, and the read-path's PPR retrieval and semantic search. This stage closes that gap in a single batched encode call, idempotently, at near-zero cost.

---

## Where it sits

**Upstream (what produces its input):**
- `stage2_er.py` (Stage 2.ER) mints all `kg_nodes` rows with `node_type='entity'`. Embed-strategy types get their `embedding` written during ER; all other types do not.

**Downstream (what consumes its output):**
- `stage3_kg.py` (Stage 3 KG write) — reads entity node embeddings when building `SIMILAR_TO` and other vector-based edges.
- `stage4_topics.py` (Stage 4 topics) — HDBSCAN clustering + topic population by nearest centroid both require every node to have a 768-d embedding in the shared vector space.
- `stage3b_edges.py` (Stage 3b deferred weak edges) — computes `TEMPORAL_NEAR` / `SIMILAR_TO` edges; entity embeddings feed the similarity pass.
- Read-path (`brain/read/`, §6 PPR recall and semantic retrieval) — entity node vectors are loaded into the shared cosine index; NULL vectors silently drop those nodes from retrieval.

**Invocation chain:**
```
run_all.py → PIPELINE["2.ERb_embed_nodes"] → embed_nodes.run(do_reset=False)
```
`do_reset=False` is deliberate: ER just minted fresh entity nodes with no embedding, so the backfill should fill NULLs, not re-embed everything.

**DB tables touched:**
- READS: `kg_nodes` (columns: `node_id`, `label`, `entity_type`; filter: `node_type='entity' AND embedding IS NULL`)
- WRITES: `kg_nodes.embedding` (768-d float vector stored as a JSON array of 6-decimal floats)

---

## Code walkthrough

### Module docstring (lines 1–16)

States the problem precisely: ER computes embeddings only for "embed strategy" types; exact-matched types leave `embedding = NULL`. Without this stage those nodes are invisible to topic clustering and read-path traversal. Documents the exact READ/WRITE targets.

---

### `_missing(reset)` (lines 23–25)

```python
def _missing(reset):
    where = "node_type='entity'" if reset else "node_type='entity' AND embedding IS NULL"
    return arcade.query(f"SELECT node_id, label, entity_type FROM kg_nodes WHERE {where}")
```

A single-responsibility helper that returns the set of entity nodes to process. The `reset` flag switches the WHERE clause between two behaviors:
- **Normal run** (`reset=False`): `AND embedding IS NULL` — fetch only nodes that have never been embedded. Already-embedded nodes (those ER wrote during cosine-matching) are untouched. This is both idempotency-safe and correct: ER's embed-type vectors were computed with the same normalization the backfill uses, so overwriting them would produce identical bits at extra cost.
- **Reset run** (`reset=True`): no NULL filter — re-embed all entity nodes. Used when the embedding model or normalization logic changes.

Returns a list of dicts with three fields: `node_id`, `label`, `entity_type`.

---

### `run(dry_run=False, do_reset=False, limit=None)` (lines 28–62)

The main entry point. Called directly by `run_all.py` with `do_reset=False`.

**Step 1 — fetch candidates (lines 29–32):**
```python
rows = _missing(do_reset)
if limit:
    rows = rows[: int(limit)]
```
Pulls all entity nodes with missing embeddings. The optional `limit` cap exists for development/debugging; production runs omit it.

**Step 2 — label guard (lines 34–35):**
```python
todo = [r for r in rows if (r.get("label") or "").strip()]
skipped = len(rows) - len(todo)
```
Filters out any node where `label` is NULL, empty, or whitespace-only. An entity node without a usable label string cannot produce a meaningful embedding — encoding an empty string would yield a vector dominated by the prompt prefix, not the entity itself. Such nodes are counted in `stats["skipped_no_label"]` and left with NULL embedding rather than polluting the vector space with noise.

**Step 3 — stats envelope (lines 37–39):**
```python
stats = {"dry_run": dry_run, "reset": bool(do_reset),
         "candidates": len(rows), "to_embed": len(todo),
         "skipped_no_label": skipped, "written": 0}
```
A receipt dict that will be returned and written to `brain_status` by `run_all.py`. Every number is grounded in the actual candidate set.

**Step 4 — dry-run / empty-set short-circuit (lines 41–42):**
```python
if dry_run or not todo:
    return stats
```
Returns immediately without loading the model if there's nothing to do. This ensures the model is never imported on a dry run, keeping the introspection path fast.

**Step 5 — deferred model import (lines 44–45):**
```python
from . import embedder as emb
from . import er_matcher
```
Imports are deferred to inside `run()` so that merely importing `embed_nodes` at the module level does not trigger the ~1 GB EmbeddingGemma weight load. This mirrors the pattern in `embedder.py` itself (`get_model()` loads lazily on first encode).

**Step 6 — label normalization (lines 47–49):**
```python
# normalize the label the SAME way ER does for its embed-type nodes, so all 706
# node vectors live in one consistent text space (else cos≈0.94 between a
# normalized ER node and a raw-label backfill node → splits topic clusters).
labels = [er_matcher.normalize(r["label"]) or r["label"].strip() for r in todo]
```
This is the critical correctness step. `er_matcher.normalize` lowercases, replaces underscores with spaces (so `checkout_failed` == `Checkout Failed`), strips stray punctuation, and collapses whitespace. Using the same normalization that ER applied when it computed the embed-type vectors ensures all entity node vectors sit in a consistent text space. The comment explains the consequence of skipping this: without matching normalization, a properly-normalized ER node and a raw-label backfill node would sit at cos≈0.94 rather than the expected ~1.0, effectively creating phantom duplicate clusters that split topic membership. The `or r["label"].strip()` fallback handles any label where `normalize` returns empty (e.g. pure-punctuation labels that normalize to whitespace).

**Step 7 — batched GPU encode (line 50):**
```python
vecs = emb.embed(labels)   # batched, MPS, L2-normalized 768-d
```
A single call to `embedder.embed()`, which:
- Loads EmbeddingGemma (google/embeddinggemma-300m, 768-d) lazily via the thread-safe singleton in `embedder.py`.
- Runs on MPS (Apple GPU) automatically (`EMBED_DEVICE=auto`), which is ~2× faster than CPU and produces numerically identical results (`cos=1.0` verified).
- Uses `batch_size=64` (config.EMBED_BATCH) by default.
- Returns L2-normalized float32 vectors as a numpy array of shape `[N, 768]`.
- Uses the `Classification` prompt (config.EMBED_PROMPT) — measured to give the cleanest cosine separation on this corpus (same-meaning ~0.84 vs different ~0.47).

**Step 8 — batched DB write (lines 52–57):**
```python
bw = arcade.BatchWriter()
for r, v in zip(todo, vecs):
    bw.add("UPDATE kg_nodes SET embedding = :emb WHERE node_id = :nid",
           {"emb": json.dumps([round(float(x), 6) for x in v]), "nid": r["node_id"]})
    stats["written"] += 1
bw.flush()
```
Uses `arcade.BatchWriter` to collapse per-row UPDATEs into ArcadeDB `sqlscript` batches (one HTTP round-trip per ~KG_WRITE_BATCH statements instead of one per row). The vector is serialized to JSON as a list of 6-decimal-place floats — `round(float(x), 6)` avoids float32 precision noise in the stored JSON while preserving full cosine accuracy at the 6th decimal. The `WHERE node_id = :nid` bind avoids any SQL injection surface.

**Step 9 — coverage stats (lines 59–62):**
```python
stats["entity_nodes_total"] = arcade.count("SELECT count(*) as c FROM kg_nodes WHERE node_type='entity'")
stats["entity_nodes_with_embedding"] = arcade.count(
    "SELECT count(*) as c FROM kg_nodes WHERE node_type='entity' AND embedding IS NOT NULL")
return stats
```
Appends a post-write coverage ratio to the stats dict. This becomes visible in the live pipeline progress panel (polled from `brain_status`) so the operator can confirm that the backfill reached 100% of entity nodes (minus any legitimately blank-label skips).

---

### `main()` (lines 65–71)

CLI entry point. Parses `--dry-run`, `--reset`, and `--limit` flags. Prints the returned stats dict as pretty-printed JSON. Allows the stage to be run standalone:
```
python3 -m brain.embed_nodes --dry-run
python3 -m brain.embed_nodes --reset
```

---

## Data in → Data out

**Inputs:**

| Source | Field | Description |
|---|---|---|
| `kg_nodes` | `node_id` | ArcadeDB vertex identifier |
| `kg_nodes` | `label` | Human-readable entity name (e.g. `"v2.2.1"`, `"Acme Corp"`) |
| `kg_nodes` | `entity_type` | Typed category (version, person, company, bug, event, file, commit, etc.) |
| `kg_nodes` filter | `node_type='entity' AND embedding IS NULL` | Targets only the exact-matched type nodes that ER left without a vector |
| `config.EMBED_MODEL` | — | `google/embeddinggemma-300m` (768-d, MPS) |
| `config.EMBED_PROMPT` | — | `"Classification"` (sentence-transformers prompt name) |
| `config.EMBED_BATCH` | — | `64` (batch size for MPS encode) |
| `er_matcher.normalize` | — | Same label normalization used during ER for embed-type nodes |

**Outputs:**

| Target | Field | Shape / Value |
|---|---|---|
| `kg_nodes` | `embedding` | JSON array of 768 float values, each rounded to 6 decimal places; L2-normalized |
| Return value (`stats`) | `candidates` | Count of entity nodes with NULL embedding before this stage |
| Return value (`stats`) | `to_embed` | Count of nodes with a usable label (candidates minus blank-label skips) |
| Return value (`stats`) | `skipped_no_label` | Count of nodes skipped due to blank/NULL label |
| Return value (`stats`) | `written` | Count of embedding rows actually written |
| Return value (`stats`) | `entity_nodes_total` | Total entity nodes in `kg_nodes` post-write |
| Return value (`stats`) | `entity_nodes_with_embedding` | Entity nodes with a non-NULL embedding post-write (coverage check) |

---

## The moat

**Keeps the shared vector space coherent across 18 integrations.** The entire KG's semantic reasoning — dedup, entity resolution, topic clustering, PPR traversal, and the read-path's cosine scoring — relies on all nodes living in ONE 768-d EmbeddingGemma vector space. A person node resolved by exact string match and a service node resolved by cosine distance are only comparable at inference time if they were embedded with the same model, the same prompt, and the same text normalization. Without this stage, entity types like `version`, `bug`, and `commit` — the nodes that most often serve as the structural cross-integration glue (v2.2.1 ties jira+github+stripe) — would be structurally invisible to clustering and retrieval. A competitor building a naive KG would likely miss this gap entirely, leaving their most important linking nodes unreachable from the graph's semantic layer.

**Prevents a subtle cluster-splitting hallucination.** The normalization step (`er_matcher.normalize` applied before encoding) is not cosmetic — the comment documents a measured consequence: cos≈0.94 between a normalized and a raw-label vector of the same entity. At that distance, HDBSCAN would treat them as neighbors but not the same point; topic clustering would split what should be a single coherent cluster into two near-duplicate fragments. That fragmentation would surface in the product as phantom duplicate topics, inflated topic counts, and cases where two queries about the same real-world entity land in different topics with different evidence sets. The normalization guard closes this.

**Near-zero cost at any scale.** The entire stage is a single batched encode call on the GPU — the same model already warm from §2 embedding. There are no LLM calls, no per-row round-trips to the DB (BatchWriter collapses writes), and no re-encoding of nodes that ER already embedded. At the measured 706 entity nodes in the live KG, this stage takes seconds. At 100k entity nodes it remains a single `model.encode()` call and a batched SQL write — O(N) with very small constants.

**Idempotency by design.** The `AND embedding IS NULL` filter means the stage is a true no-op on any node already vectorized, whether by ER or a prior run of this stage. A pipeline restart after a mid-run failure will only embed the nodes it hasn't yet reached. This is not an afterthought — it is enforced at the query level rather than relying on application logic to track state.

**Enables cross-integration topic membership for the highest-value entity types.** `version` nodes (e.g. `v2.2.1`) appear across jira, github, stripe, sentry, and datadog simultaneously. Without a vector, such a node can never sit near the "promo-code failure at checkout" topic centroid; with one, §4's entity-grounded topic population can correctly assign all signals mentioning that version to the same topic, making the KG's cross-integration diagnostic ability real rather than aspirational.

---

## Website angle

- **"One vector space, zero blind spots"** — Every entity the AI knows about — from a Stripe charge version tag to a GitHub commit author — lives in the same 768-dimensional space as every message, ticket, and event. That's what makes a cross-tool "why did checkout break?" answer possible: the graph has no invisible nodes.
- **"Grounded by construction, not by luck"** — The system applies the same normalization to every entity label before encoding, so `checkout_failed` (PostHog snake_case) and `Checkout Failed` (Mixpanel Title Case) resolve to the same point in the graph. Competitors using ad-hoc text pipelines silently create duplicate nodes that fragment evidence across tools.
- **"Full coverage confirmed at pipeline runtime"** — The stage returns a live coverage ratio (`entity_nodes_with_embedding / entity_nodes_total`) polled by the frontend. The operator sees 100% coverage before the topic and reasoning stages begin — no silent gaps in the knowledge graph.
