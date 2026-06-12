# graph.py — In-memory KG read layer and singleton loader

**Location:** `brain/read/graph.py` · **Subsystem:** Read Path — KG Access · **~612 lines** · Runs in **system python3** (brain read pipeline, spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`graph.py` is the single in-memory representation of the entire `atmos_kg` knowledge graph for the duration of one investigation. It loads `kg_nodes`, `kg_edges`, `kg_node_facts`, and `signal_clean` from ArcadeDB once at startup, decodes every 768-d embedding into a NumPy matrix, builds the edge-trust-weighted NetworkX graph for Personalized PageRank, and exposes a uniform set of accessors — cosine top-k, neighbor traversal, signal timestamps, node text — that every downstream read-stage consumes without issuing a single additional DB query. A validated pickle snapshot (`~/.cache/atmos_kg/`) brings reload time from ~3.5 s to ~0.2 s, auto-invalidating the moment the write path rebuilds the KG.

---

## Where it sits

**Upstream (what produces the data):** The write-path stages `brain/stage3_kg.py` (KG write) and `brain/stage4_topics.py` (topics) populate `kg_nodes`, `kg_edges`, `kg_node_facts`; `brain/stage2_embed.py` + `brain/run_all.py` populate `signal_clean`. This file is PURE READ — it never writes a byte.

**Downstream (every read-path stage calls `graph.load()`):**
- `brain/read/scope.py` — R2/R3 topic scoping: calls `kg.topk_topics()` + `kg.signals_for_integration()`
- `brain/read/ppr.py` — R4 Personalized PageRank: uses `kg.g` (the pre-built NetworkX graph) + `kg.adj` + `kg.comp_id`
- `brain/read/jury.py` — R5 node jury: calls `kg.node_text()` / `kg.node_context()` per candidate + `kg.cosine_to()`
- `brain/read/score.py` — cosine scoring: calls `kg.cosine_to()` per candidate
- `brain/read/reduce.py` — R5-reduce: traverses `kg.adj`, `kg.edges`, `kg.nodes`
- `brain/read/bound.py` — R7 PCST bound: uses `kg.g` edge costs + `kg.comp_id`
- `brain/read/investigate.py` — orchestrator: calls `graph.load()` and threads `kg` through every stage
- `brain/read/events.py` — intelligent event scan: uses `kg.neighbors()`, `kg.signals_for_integration()`, `kg.signal_timestamp()`
- `brain/read/agent.py` — evidence agent: `graph.load()` for integration-plan + fact lookup
- `brain/read/tools.py` — standalone tool calls: `graph.load()` + `edge_trust()`

**DB tables read:** `kg_nodes`, `kg_edges` (status=active), `kg_node_facts`, `signal_clean`

**Config knobs used:** `EMBED_DIM` (768), `PPR_HUB_PENALTY` (1.0), `PPR_ADMIT_WEAK_EDGES` (default off), `EDGE_TRUST` dict, `EDGE_TRUST_DEFAULT` (0.5), `JURY_NODE_TEXT_MAX` (1200 chars), `READ_KG_CACHE` (default on), `KG_CACHE_DIR` (`~/.cache/atmos_kg/`)

---

## Code walkthrough

### Module-level constants and helpers (lines 29–128)

**`_PPR_EDGE_OK(et)` (lines 29–34)**

Decides which edge types enter the PPR graph. Hard-admits `MENTIONS` and `SHARED_ENTITY` (the two highest-trust structural edges) and anything beginning with `REL_` (extracted relation triples). `REFERENCES`, `SIMILAR_TO`, and `TEMPORAL_NEAR` are gated behind `config.PPR_ADMIT_WEAK_EDGES` (default off), so the frozen read path is identical even when those deferred §3b edges land in `kg_edges`. `HAS_TOPIC`/`SUBTOPIC_OF` are intentionally excluded — topics scope entry but are not traversed by PPR.

**Timestamp priority table (lines 37–64)**

A 35-entry priority list `_TS_PRIORITY_HUMAN` covers every creation/event timestamp field name across all 18 integrations: `created`, `event_time`, `client_event_time`, `ts` (Slack), `dateCreated` (Sentry), `createdTime` (GDrive), `authored_date` / `committed_date` (GitHub), `triggered_at`, `detected_at`, `completed_at`, etc. Modification times (`updated_at`, `last_modified`, `last_edited_time`) appear at the end as a last resort — creation/event time always wins.

`_canon_key(k)` (line 43) strips separators and lowercases: `"created_at"` / `"createdAt"` / `"createdat"` all become `"createdat"`, so one priority entry covers every casing variant. The priority list is then canonicalized at import time into `_TS_PRIORITY` (a deduped list) and `_TS_SET` (a set for O(1) membership). This is the mechanism behind the "95.6% timestamp coverage across all 18 integrations" claim.

**`_to_dt(value)` (lines 67–97)**

Parses any scalar timestamp value into an aware UTC `datetime`. Handles three cases:
1. Numeric epoch: if `abs(v) > 1e11` it's milliseconds and is divided by 1000; sanity-checked against the window `9.46e8 ≤ v ≤ 4.10e9` (~2000–2099) to reject zero, negative, or absurd values.
2. ISO-8601 string: appends `+00:00` if it ends with `Z`, then uses `datetime.fromisoformat`; naïve datetimes get `tzinfo=timezone.utc`.
3. Any other type returns `None`.

**`_is_epochish(s)` (lines 100–105):** checks whether a string is a bare number (possibly with leading sign or a decimal point) — used to dispatch Slack `ts` values like `"1717123456.789"` into the epoch branch of `_to_dt`.

**`_norm(mat)` (lines 108–114):** L2-normalizes rows of a float32 matrix. Vectors are already normalized on write, so this is a defensive guard for any that arrive un-normalized.

**`_fetch_all(select_sql, order_field, batch=2000)` (lines 117–128):** Paginates ArcadeDB SELECT results using `ORDER BY … SKIP … LIMIT 2000`. Without this, ArcadeDB silently truncates large result sets. The `order_field` must be a stable unique column to avoid page-boundary duplicates or gaps.

---

### `class KG` (lines 131–483)

The loaded graph object. One instance per investigation process.

**`__init__` (lines 134–147)**

Declares the core in-memory structures:
- `self.nodes` — `{node_id: props_dict}`, with `emb: np.ndarray|None` replacing the raw `embedding` field.
- `self.edges` — flat list of edge dicts (with `from_id`/`to_id` added).
- `self.adj` — `{node_id: [(neighbor_id, edge_idx)]}`, **bidirectional** (each edge appears in both endpoints' lists) so traversal and neighbor lookup are O(degree).
- `self.facts` — `{node_id: [fact_dict, …]}` from `kg_node_facts`.
- `self.signals` — `{signal_id: signal_clean_row}` with `structured_fields` pre-parsed from JSON string.
- `self._ts_cache` — per-signal timestamp cache (avoids re-parsing on every access).
- `self.g` — NetworkX `Graph` for PPR (only signal + entity nodes, edge-trust-weighted + hub-penalized).
- `self.comp_id` — `{node_id: component_index}`, query-invariant, pre-computed at load for R7 PCST bridge detection.
- `self.topic_ids / topic_mat`, `entity_ids / entity_mat`, `signal_ids / signal_mat` — three parallel NumPy matrices for O(N) cosine top-k (no per-query DB round-trip).
- `self.stats` — diagnostic dict: `nodes`, `edges`, `facts`, `signals`, `ppr_nodes`, `ppr_edges`.

**`load()` (lines 150–166)**

Calls the five private loaders in order, then checks `looks_empty()` (line 159). If nodes or edges are zero — meaning the KG hasn't been built yet, or the write path is mid-rebuild — a warning is emitted to stderr so the investigation can diagnose "no evidence" as a pipeline state rather than a genuine data gap. Returns `self`.

**`looks_empty()` (lines 168–171):** returns `True` when `nodes == 0` OR `edges == 0`. Used by callers to distinguish a truly empty corpus from a query that finds no evidence.

**`_emb(raw)` (lines 173–189)**

ArcadeDB returns the 768-d vector as a **JSON string** (`"[-0.19, …]"`), not a native array. This method handles `None` → `None`, string → `json.loads`, list → `np.asarray(dtype=float32)`, shape-check against `config.EMBED_DIM`. Any failure returns `None` (never crashes the load).

**`_load_nodes()` (lines 191–203)**

Fetches all columns needed for runtime use (node_id, node_type, entity_type, label, integration, stream, route, keywords, member_count, canonical_key, aliases, source_count, embedding) from `kg_nodes` via `_fetch_all`. Replaces the raw `embedding` field with the decoded `np.ndarray` (stored as `emb`). Also seeds `self.adj[nid] = []` for every node (so neighbor lookups never KeyError).

**`_load_edges()` (lines 205–218)**

Fetches active edges using the ArcadeDB-specific `outV().node_id AS from_id` / `inV().node_id AS to_id` syntax (the CLAUDE.md gotcha: `out.x`/`in.x` silently return null; must use `outV()`/`inV()` functions). Drops dangling edges (endpoints not in `self.nodes`). Appends each edge to `self.edges` and records both directions in `self.adj` for O(1) undirected traversal.

**`_load_facts()` (lines 221–226)**

Fetches `kg_node_facts` (predicate, value, evidence_span, confidence, check_passed, source_signal_id). Groups into `self.facts[node_id]` list. Used by `node_text()` and `node_context()` to surface grounded facts alongside signal text.

**`_load_signals()` (lines 229–242)**

Fetches all rows from `signal_clean` including `normalized_text`, `embed_text` (the enriched sentence for structured stubs), and `structured_fields` (stored as a JSON string in ArcadeDB → parsed to dict here). This is the source of truth for both node text construction and timestamp extraction.

**`_build_matrices()` (lines 244–264)**

Builds three cosine-search matrices by node type. Each type is gathered from `self.nodes` where `emb is not None`, stacked into a float32 matrix, and L2-normalized. Umbrellas (`node_type == "umbrella"`) are folded into the topic matrix (appended to `topic_ids` and vstacked), making them entry-point candidates for R2 scope alongside leaf topics. Empty types get zero-row matrices of shape `(0, 768)`.

**`_build_ppr_graph()` (lines 266–307)**

Constructs the weighted NetworkX `Graph` used by Personalized PageRank (R4):

1. Adds a node for every `signal` and `entity` (topics are excluded — they scope, they don't traverse).
2. Iterates all edges, applies `_PPR_EDGE_OK`, and accumulates raw degree `deg[node_id]` for the hub penalty.
3. Computes edge weight: `w = edge_trust(et) / ((1 + ln(1 + hub)) ^ PPR_HUB_PENALTY)` where `hub = max(deg[f], deg[t])`. This damps edges that touch a high-degree hub node (a version tag like `v2.2.1` touched by 200 signals would otherwise dominate PPR). Parallel edges accumulate weight additively.
4. Adds inverse-weight `cost` to each edge: `cost = 1/w` (or 100 when w≤0). Used by R7 PCST for Steiner-tree bounding.
5. Pre-computes connected components via `nx.connected_components(g)` and stores `self.comp_id` — this is query-invariant (same KG, same components) so it is computed once at load and reused by R7 without recomputation.

**`edge_trust(edge_type)` mapping (config.py lines 571–576):**
```
REFERENCES: 1.0   SHARED_ENTITY: 0.9   REL_*: 0.8   MENTIONS: 0.7
SIMILAR_TO: 0.5   TEMPORAL_NEAR: 0.4
HAS_TOPIC: 0.3    ENTITY_TOPIC: 0.3    SUBTOPIC_OF: 0.2
```

---

### Accessor methods (lines 309–483)

**`get(nid)`, `node_type(nid)`, `is_signal(nid)`, `is_entity(nid)` (lines 310–318)**

Thin O(1) dict lookups. Used pervasively by PPR, jury, scope, and bound stages.

**`neighbors(nid, edge_types=None)` (lines 323–334)**

Returns `[(neighbor_id, edge_dict), …]` from `self.adj`. The optional `edge_types` filter supports exact match OR `"REL_"` prefix-match in one pass, so callers can ask for all extracted relation edges without knowing individual predicate names. Bidirectional adjacency means this works regardless of which direction the edge was written.

**`label(nid)` (lines 336–349)**

For signal nodes: prefers `normalized_text` (natural language, ≥8 chars) over `embed_text` (templated field dump) over the bare ArcadeDB `label` field (which is just the stream name like `"events"` or `"users"` — useless for citations). The chosen text is cleaned (markdown stripped) and word-boundary clipped to 90 chars. For non-signal nodes: returns `_clean(label)`. This is the text that appears in anchor lists, citations, and the node-detail panel.

**`signals_for_integration(integration)` (lines 351–357)**

Returns the `set` of signal node_ids for a given integration name (case-insensitive). Built lazily on first call: iterates `self.signals` once and groups into `self._sig_by_int`. Used by scope (R2 integration-anchor seeding) and events (intelligent scan per-integration).

**`node_text(nid, max_chars=None)` (lines 359–386)**

The text a juror reads for a candidate node. Three branches by `node_type`:
- **signal**: `[integration/stream] normalized_text  predicate value; …` (facts phrase appended if present). Falls back to `embed_text` → `label` if `normalized_text` is <8 chars.
- **entity**: `entity_type: label  predicate value; …` (facts phrase appended).
- **topic/umbrella**: `label. keywords: kw1, kw2, …` (up to 8 keywords).

All results are clipped to `JURY_NODE_TEXT_MAX` (default 1200 chars) at word boundaries.

**`_facts_phrase(nid, limit=6)` (lines 388–395)**

Formats up to 6 `kg_node_facts` rows for a node into a semicolon-separated phrase like `"has status failed; has version v2.2.1; reported by acme.com"`. Predicates have underscores replaced with spaces for readability.

**`node_context(nid, max_neighbors=8)` (lines 397–416)**

Richer dict for a juror that also includes the node's strongest edges, sorted by `edge_trust` descending. Each edge is rendered as `"EDGE_TYPE → neighbor_label"`. Returns keys: `id`, `type`, `entity_type`, `label`, `integration`, `stream`, `text`, `edges`.

**`node_brief(nid)` (lines 418–428)**

Minimal citation-friendly dict: `{id, type, label, integration, stream}` for signals; `{id, type, entity_type, label}` for entities; `{id, type, label}` for others. Used in case-file construction.

**`structured_fields(signal_id)` (line 430–431)**

Returns the pre-parsed `structured_fields` dict for a signal (already decoded from JSON during `_load_signals`). Used by `signal_timestamp` and the evidence agent.

**`signal_timestamp(signal_id)` (lines 434–449)**

Derives the real event timestamp at query time from `structured_fields`. Never stored in the KG (P2 design principle). Steps:
1. Check `self._ts_cache` — return immediately on hit.
2. Call `_collect_scalars(sf, scalars, depth=0, max_depth=2)` to BFS-collect all scalar values whose canonicalized key is in `_TS_SET`, stopping at depth 2 (creation time lives near the root, not deep in nested arrays).
3. Walk `_TS_PRIORITY` (35 keys, creation/event first, modification last) and call `_to_dt` on the first matching key that returns a non-None value.
4. Cache and return.

This single method achieves 95.6% timestamp coverage across all 18 integrations by knowing field names, not by storing clocks.

**`_topk(qvec, ids, mat, k, restrict=None)` (lines 452–467)**

Core cosine top-k via numpy matrix-vector multiply. Normalizes the query vector, computes `mat @ q` (all similarities in one BLAS call), argsorts descending, and walks the ranked list respecting the optional `restrict` set. Returns `[(node_id, float_score), …]` of length ≤ k. O(N) with N = number of nodes in the matrix.

**`topk_topics(qvec, k=5)`, `topk_entities(qvec, k=10)`, `topk_signals(qvec, k=10)` (lines 469–476)**

Public wrappers over `_topk` for the three precomputed matrices. Used by scope (R2/R3) for entry-point discovery and by ER-blocking in the write path.

**`cosine_to(qvec, nid)` (lines 478–483)**

Point cosine between a query vector and a single node's embedding. Used by the jury scorer (R5) to compute the deterministic `ml` score per candidate.

---

### Module-level helpers (lines 486–521)

**`edge_trust(edge_type)` (lines 487–493)**

Looks up the trust weight for an edge type from `config.EDGE_TRUST`. Handles the `REL_*` family via prefix match. Falls back to `config.EDGE_TRUST_DEFAULT` (0.5). Used by `_build_ppr_graph` for weighting and by `node_context` for neighbor sorting.

**`_clean(s)` (lines 496–499)**

Strips leaked LLM markdown from labels: removes `**` and `__`. Same hygiene logic as the frontend `cleanLabel` — the "letters not complete" bug from topic names like `**Checkout Issues**` is killed server-side here.

**`_clip(s, n)` (lines 502–504)**

Word-boundary clip: `s[:n].rsplit(" ", 1)[0] + "…"`. Never cuts mid-word.

**`_collect_scalars(obj, out, depth, max_depth)` (lines 507–521)**

BFS-ish shallow traversal of a nested dict. Shallow keys are collected first (creation time lives at the root of Stripe/Jira payloads). Nested dicts are queued and visited at the next depth level; lists yield up to 3 child dicts. Only keys in `_TS_SET` are harvested (no spurious field capture). Stops at `max_depth=2` to avoid traversing deeply nested arrays.

---

### Singleton cache (lines 525–611)

**`_signature()` (lines 530–542)**

Computes a cheap 4-tuple `(kg_node_count, active_edge_count, fact_count, signal_count)` by issuing four `SELECT count(*) FROM …` queries. Any write-path rebuild changes at least one of these counts, invalidating the cached snapshot automatically.

**`_cache_path()` (lines 545–550)**

Constructs the pickle path as `{KG_CACHE_DIR}/kg_{BRAIN_DB}_v{_CACHE_SCHEMA}.pkl`. `_CACHE_SCHEMA = 1` is a manual bump guard: if the pickled `KG` object's internal shape changes (new fields, matrix layout changes), incrementing this constant forces a full reload across all workers without needing to delete the file manually.

**`_load_cached(sig)` (lines 553–566)**

Reads and unpickles the snapshot; validates `blob["sig"] == sig` (the 4-tuple); returns `None` on mismatch, missing file, or any unpickle error (corrupt/partial file → falls back to full load with a warning, never crashes).

**`_save_cache(kg, sig)` (lines 569–578)**

Atomic write: `tempfile.mkstemp` → `pickle.dump` → `os.replace`. Readers never see a partial file. Uses `pickle.HIGHEST_PROTOCOL` for maximum serialization speed.

**`load(reload=False)` (lines 581–604)**

The public entry point called by every downstream stage. Pattern:
1. Return the in-process singleton `_KG` immediately if already loaded.
2. If `READ_KG_CACHE` is on: compute signature, check cache, return snapshot on hit; on miss: full `KG().load()` + `_save_cache`.
3. If cache is off: always `KG().load()`.

Measured improvement: ~3.5 s full load → ~0.2 s cache hit (21× speedup), cost flat as corpus grows.

---

## Data in → Data out

**Inputs (DB reads at load time):**

| Table | Fields consumed |
|---|---|
| `kg_nodes` | node_id, node_type, entity_type, label, integration, stream, route, keywords, member_count, canonical_key, aliases, source_count, embedding (768-d JSON string) |
| `kg_edges` | edge_id, edge_type, predicate, confidence, evidence_span, source_signal_id, status, outV().node_id, inV().node_id (status=active only) |
| `kg_node_facts` | node_id, predicate, value, evidence_span, confidence, check_passed, source_signal_id |
| `signal_clean` | signal_id, normalized_text, embed_text, structured_fields (JSON string), integration, stream, route, external_id |

**Outputs (runtime accessors):**

| Accessor | Return shape |
|---|---|
| `kg.nodes` | `{node_id: {…, emb: np.ndarray\|None}}` |
| `kg.edges` | `[{edge_type, from_id, to_id, confidence, evidence_span, …}]` |
| `kg.adj` | `{node_id: [(neighbor_id, edge_idx)]}` |
| `kg.facts` | `{node_id: [{predicate, value, evidence_span, confidence, …}]}` |
| `kg.signals` | `{signal_id: {normalized_text, embed_text, structured_fields: dict, …}}` |
| `kg.g` | `networkx.Graph` (signal+entity nodes, trust×hub-penalized weights, inverse-weight costs) |
| `kg.comp_id` | `{node_id: int}` connected-component index |
| `kg.topic_mat / entity_mat / signal_mat` | `np.ndarray float32 shape (N, 768)` L2-normalized |
| `topk_topics/entities/signals(qvec, k)` | `[(node_id, float), …]` |
| `cosine_to(qvec, nid)` | `float` |
| `signal_timestamp(signal_id)` | `datetime (UTC, aware) \| None` |
| `node_text(nid)` | `str` ≤ JURY_NODE_TEXT_MAX chars |
| `node_context(nid)` | `{id, type, entity_type, label, integration, stream, text, edges: [str]}` |
| `node_brief(nid)` | `{id, type, label, [integration, stream, entity_type]}` |
| `neighbors(nid, edge_types=None)` | `[(neighbor_id, edge_dict), …]` |
| `signals_for_integration(integration)` | `set[signal_id]` |
| `kg.stats` | `{nodes, edges, facts, signals, ppr_nodes, ppr_edges}` |

---

## The moat

**1. One load, zero re-fetches, sub-second access.** The `_KG` singleton pattern means a single `KG().load()` call pays the ArcadeDB round-trip cost once per investigation process. Every subsequent stage — scope, PPR, jury, bound, events — operates on in-memory NumPy matrices and Python dicts with no network I/O. The pickle cache further collapses that one-time cost from 3.5 s to 0.2 s, and the cost stays flat as the corpus grows (the snapshot size is bounded by the KG, not the raw signal count).

**2. Timestamps derived, never stored.** `signal_timestamp()` parses the real event time from `structured_fields` at query time. This is not a convenience shortcut — it is an architectural decision (P2): storing a clock in the KG would require write-path consensus on which of 35 field names to canonicalize per integration, creating a fragile ETL contract. By deferring to query time with a 35-entry priority table and separator-insensitive canonicalization, the system achieves 95.6% timestamp coverage across all 18 integrations without a single hardcoded per-integration branch. Temporal reasoning (event clustering, `TEMPORAL_NEAR` edge creation, timeline construction) is grounded in the real field values without polluting the KG schema.

**3. Hub penalty prevents hub-node PPR dominance.** A version tag like `v2.2.1` may be mentioned by 183 signals. Without the hub penalty, PPR seeded near that entity would flood back through all 183 neighbors regardless of query relevance. The formula `w = trust / (1 + ln(1 + hub))^PPR_HUB_PENALTY` damps every edge touching a high-degree node proportionally to its log-degree, preserving the structural signal of the connection while preventing a single over-connected node from hijacking the ranked recall set.

**4. Edge-trust hierarchy reflects grounding confidence.** The trust weights (`REFERENCES: 1.0`, `SHARED_ENTITY: 0.9`, `REL_*: 0.8`, `MENTIONS: 0.7`, `SIMILAR_TO: 0.5`, `TEMPORAL_NEAR: 0.4`) are not arbitrary — they mirror the hallucination firewall design: hard evidence (literal reference / resolved entity) outweighs inferred similarity. PPR propagation weighted by these values means the ranked recall naturally surfaces the most grounded paths first. The `PPR_ADMIT_WEAK_EDGES` flag (default off) means the read path is identical and deterministic whether or not `SIMILAR_TO`/`TEMPORAL_NEAR` edges have been materialized in the KG.

**5. Snapshot cache is signature-validated and write-atomic.** The signature is four `count(*)` queries — the cheapest possible KG fingerprint. Any write-path rebuild changes at least one count, so the cache is always fresh without polling, expiry timers, or manual invalidation. The atomic `tempfile + os.replace` write means no reader ever sees a partial pickle. The `_CACHE_SCHEMA` version constant handles structural changes to the `KG` object without file-management overhead.

**6. `looks_empty()` prevents silent false-negatives.** An investigation that finds "no evidence" is indistinguishable from a KG that was never built — until this check. By surfacing a named warning when nodes or edges are zero, the system gives the operator a diagnosable failure mode ("Is atmos_kg built and not mid-rebuild?") rather than a confusingly empty investigation result.

**7. Three-matrix cosine search in one shared vector space.** Topics, entities, and signals are all embedded in the same 768-d EmbeddingGemma space and stored in three separate normalized matrices. A single `mat @ q` call (NumPy BLAS) scans the entire node type in O(N) time with no per-query DB round-trips, index tuning, or approximate-NN approximation errors. Cross-integration linking is free: a GitHub commit and a Jira issue that share vocabulary land near each other in the matrix regardless of their source tool.

---

## Website angle

- **"The entire knowledge graph in memory — zero round-trips during an investigation."** Every query over 18 SaaS tools completes with a single DB load at startup; the investigation engine then runs cosine search, PageRank, and neighbor traversal entirely in memory. The pickle cache makes the amortized cost 0.2 seconds flat.
- **"Event timestamps derived from 35 field names — never stored, always accurate."** Rather than trying to normalize timestamps at ingest time across 18 different APIs, Atmos reads the real field values at query time using a canonicalized priority list that covers every casing variant (jira `created`, stripe epoch, Slack `ts`, GitHub `committed_date`, …). This is why Atmos can build a timeline spanning Stripe charges, Jira issues, and GitHub commits without a custom ETL mapping per tool.
- **"Grounding-weighted graph traversal — the most trusted evidence surfaces first."** Edge weights encode evidence quality: a literal cross-tool reference (`REFERENCES: 1.0`) outweighs a shared entity match (`SHARED_ENTITY: 0.9`), which outweighs an NLP-extracted relation (`REL_*: 0.8`), which outweighs embedding similarity (`SIMILAR_TO: 0.5`). PageRank propagates through this trust hierarchy, so the root-cause chain the model reasons over is ranked by how well each link is grounded — not just how many times a node appears.
