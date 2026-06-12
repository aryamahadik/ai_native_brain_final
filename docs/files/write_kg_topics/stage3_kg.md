# stage3_kg.py — KG Write: resolved triples → traversable graph

**Location:** `brain/stage3_kg.py` · **Subsystem:** Write Path · KG Write (§3) · **~272 lines** · **System python3** (brain pipeline, invoked by `brain/run_all.py` or directly as `python3 -m brain.stage3_kg`).

---

## What it is

Stage 3 is the moment the brain becomes a graph. It reads every resolved, NLI-verified triple from `candidate_triples` and the ER-resolved entity nodes from `kg_nodes`, then materializes the traversable knowledge graph: signal nodes, four grounded edge types (`MENTIONS`, `REL_<predicate>`, `SHARED_ENTITY`, and entity-to-entity `REL_*`), and a `kg_node_facts` table that stores signal-local properties (amount, status, version) as receipted facts rather than polluting the shared entity space. The result is the Layer 1 data graph that the read-path Investigator traverses at query time to answer "why is X happening?" across all 18 integrations without reading raw records.

Every write is guarded: half-resolved triples (one NULL node id), self-edges, and duplicate (from, to, predicate) triples are all silently skipped via an in-memory seen-set. The stage is fully idempotent (`--reset` replays safely) and never touches `integration_raw`, `signal_clean`, or the live `atmos` database.

---

## Where it sits

**Upstream — what calls it:**
- `brain/run_all.py` invokes `stage3_kg.run(do_reset=True)` as stage `"3_kg_write"`, immediately after `embed_nodes` completes (entity node embeddings must be in place so the ER blocking in §2.ER is stable before this stage reads the results).
- Can also be run standalone: `python3 -m brain.stage3_kg [--dry-run] [--reset] [--limit N]`.

**Upstream — what it reads:**
- `signal_clean` — filters to rows where `t_entities_extracted=true OR s_fields_extracted=true` (only signals that produced extractable content become graph nodes).
- `candidate_triples` — reads all rows with `status='resolved' OR status='verified'` (the full output of §2.S + §2.T + §2.V + §2.ER).

**Downstream — what it writes:**
- `kg_nodes` (UPSERT, `node_type='signal'`) — one node per content-bearing signal.
- `kg_edges` (INSERT via ArcadeDB `CREATE EDGE ... FROM ... TO ...`) — `MENTIONS`, `REL_<predicate>`, `SHARED_ENTITY` edges, each with full provenance.
- `kg_node_facts` (INSERT) — signal-local properties (has_status, has_amount, has_version, etc.) and verified entity-to-entity triples with provenance receipts.
- `candidate_triples` — status updated `'resolved'` → `'written'` on completion.

**What reads its output:**
- `brain/stage4_topics.py` — consumes `kg_nodes` + `kg_edges` to discover and populate topic clusters.
- `brain/read/` — the entire read-path Investigator traverses `kg_nodes` + `kg_edges` at query time via Personalized PageRank and PCST-bounded subgraph extraction.
- `brain/stage3b_edges.py` — deferred weak-edge pass (`SIMILAR_TO`, `TEMPORAL_NEAR`, `REFERENCES`) that extends the backbone this stage lays down.
- `/api/graph*` endpoints in `server.py` — expose `kg_nodes` + `kg_edges` to the Graph Explorer frontend.

**Config constants consumed (from `brain/config.py`):**
- `KG_SIGNAL_LABEL_LEN = 120` — signal node label max chars.
- `KG_WRITE_BATCH = 200` — statements per ArcadeDB sqlscript batch round-trip.
- `KG_SHARED_ENTITY_MAX_FANOUT = 40` — threshold above which an entity is considered a hub and handled with the cross-integration backbone strategy rather than full pairwise expansion.
- `KG_SHARED_ENTITY_MAX_PER_ENTITY = 200` — absolute cap on `SHARED_ENTITY` edges materialized per entity.
- `ENTITY_NODE_TYPES` (frozenset) — the 13 entity types that become shared KG nodes (company, person, customer, product, feature, service, version, bug, incident, commit, event, metric, file). Everything else (status, money, datetime, external_id) becomes a `kg_node_fact`, not a node.

---

## Code walkthrough

### `now_iso()` (line 41)
```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```
Returns a UTC ISO-8601 timestamp. Used as `created_at` / `updated_at` / `valid_from` on every node and edge write, providing a temporal audit trail.

---

### `reset()` (lines 45–53)
```python
def reset():
    arcade.command("DELETE FROM kg_edges")
    arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_type='signal'")
    arcade.command("DELETE FROM kg_node_facts")
    arcade.command("UPDATE candidate_triples SET status='resolved' WHERE status='written'")
```
Idempotent teardown for a re-run. Deletes edges first (referential integrity), then deletes only `signal` nodes (entity nodes survive, since §2.ER wrote them and §3 should not destroy them on reset). Reverts `written` triples back to `resolved` so the main `run()` loop can reprocess them. Called only when `--reset` is passed and `dry_run=False`.

---

### `_signal_rows()` (lines 56–61)
```python
def _signal_rows():
    return arcade.query(
        "SELECT signal_id, integration, stream, normalized_text, route, embedding "
        "FROM signal_clean WHERE t_entities_extracted = true OR s_fields_extracted = true"
    )
```
Fetches only the signals that produced extractable content in §2.T or §2.S. Pure telemetry signals that were never sent through a lane (e.g. because they have neither text nor mapped fields) are deliberately excluded — this keeps the graph clean of contentless stub nodes that would add no traversal value.

---

### `_signal_upsert_stmt(r)` (lines 64–71)
```python
label = (r.get("normalized_text") or r.get("stream") or "signal")[:config.KG_SIGNAL_LABEL_LEN]
return (
    "UPDATE kg_nodes SET node_id=:nid, node_type='signal', label=:lbl, integration=:i, "
    "stream=:s, route=:rt, embedding=:emb, provenance='stage3_kg', created_at=:t, updated_at=:t "
    "UPSERT WHERE node_id=:nid",
    {...})
```
Builds an ArcadeDB UPSERT statement for a signal node. The `node_id` is the `signal_id` from `signal_clean` (stable across re-runs). The label is the first 120 chars of `normalized_text` (fallback to `stream` then the string `"signal"`). The 768-d `embedding` vector is carried onto the node so the read path can compute cosine similarity against query embeddings without a join back to `signal_clean`. `provenance='stage3_kg'` is baked in for auditability.

---

### `_edge_stmt(from_id, to_id, edge_type, predicate, evidence, conf, sig_id, raw_id, tid)` (lines 75–83)
```python
return (
    "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
    "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, "
    "predicate=:p, evidence_span=:ev, confidence=:c, source_signal_id=:sid, "
    "source_raw_id=:rid, triple_id=:tid, status='active', valid_from=:vf",
    {...})
```
Uses ArcadeDB's `CREATE EDGE ... FROM (SELECT ...) TO (SELECT ...)` syntax, which relies on the `node_id` unique index to locate the vertex records. The `evidence_span` is capped at 300 characters. Every edge carries: a UUID `edge_id`, the originating `source_signal_id` and `source_raw_id` (provenance back to the raw payload), the `triple_id` (provenance back to the verified extraction), and `status='active'` (leaving room for future `quarantined` states from the review queue).

---

### `_fact_stmt(node_id, predicate, value, value_type, sig_id, evidence, conf, check)` (lines 86–92)
```python
return (
    "INSERT INTO kg_node_facts SET fact_id=:fid, node_id=:nid, predicate=:p, value=:v, "
    "value_type=:vt, source_signal_id=:sid, evidence_span=:ev, confidence=:c, "
    "check_passed=:chk, created_at=:t",
    {...})
```
Writes a signal-local property (e.g. `has_status='failed'`, `has_amount='4900'`, `has_version='v2.2.1'`) as a fact on the signal node rather than as a shared entity. This is the enforcement of the `PROPERTY_TYPES` distinction from `config.py`: money amounts, datetimes, and status strings are not shared KG nodes because they do not meaningfully recur and connect signals across integrations. The `check_passed` field records whether verification was `field_grounded` (Lane S, deterministic) or `nli_entailment` (Lane T, DeBERTa-verified).

---

### `_hub_pairs(sigs, sig_integ)` (lines 95–113)
```python
def _hub_pairs(sigs, sig_integ):
    rep, extra = {}, []
    for s in sigs:
        ig = sig_integ.get(s) or "?"
        if ig not in rep:
            rep[ig] = s
        else:
            extra.append(s)
    reps = sorted(rep.values())
    pairs = [(reps[i], reps[j]) for i in range(len(reps)) for j in range(i + 1, len(reps))]
    if reps:
        anchor = reps[0]
        pairs.extend((anchor, s) for s in extra[:config.KG_SHARED_ENTITY_MAX_FANOUT])
    return pairs
```
Handles hub entities — those mentioned by more than `KG_SHARED_ENTITY_MAX_FANOUT` (40) distinct signals. The naive approach would create O(n²) `SHARED_ENTITY` edges for a common entity like `v2.2.1`, exploding the graph. This function applies a cross-integration backbone strategy: it elects ONE representative signal per integration (the first seen, sorted for determinism), connects every rep to every other rep (pairwise — bounded by number-of-integrations-choose-2, at most ~153 for 18 integrations), then hangs a capped number of same-integration extras off the first representative. Every integration that mentions the entity is thus reachable from every other integration's signal via a maximum of two hops. The remaining same-entity signals still co-connect via the shared entity node through `MENTIONS` edges. This preserves the critical cross-tool linking property while bounding graph density.

---

### `run(dry_run, do_reset, limit)` (lines 116–258) — main entry point

**Phase 0: setup (lines 116–124)**
```python
stats = {"dry_run": dry_run, "reset": bool(do_reset), "signal_nodes": 0, ...}
bw = None if dry_run else arcade.BatchWriter()
```
Initializes the stats dictionary and, in write mode, a `BatchWriter` that buffers up to 200 statements per ArcadeDB `sqlscript` round-trip (the single biggest KG-build speedup — one HTTP call per batch vs one per row).

**Phase 1: signal nodes (lines 127–139)**
```python
sig_rows = _signal_rows()
valid_signals = set()
sig_integ = {}
for r in sig_rows:
    valid_signals.add(r["signal_id"])
    sig_integ[r["signal_id"]] = r.get("integration")
    bw.add(*_signal_upsert_stmt(r))
bw.flush()    # flush signal nodes so the edge sub-SELECTs below resolve them
```
Materializes one signal node per content-bearing signal. The flush before edge creation is mandatory: ArcadeDB's `CREATE EDGE ... FROM (SELECT ...)` requires the vertex to already exist in the DB. `valid_signals` is a Python `set` used in the triple loop to skip triples whose source signal was not written as a node (defensive guard against orphaned triples from a partial prior run).

**Phase 2: triple loop — edges and facts (lines 141–221)**
```python
triples = arcade.query(
    "SELECT ... FROM candidate_triples WHERE status='resolved' OR status='verified'"
)
edge_seen = set()        # (from, to, predicate) dedup
ent_mentions = defaultdict(set)   # entity_node_id -> set(signal_id) for SHARED_ENTITY
```
Pulls all resolved/verified triples in a single query. Two data structures are initialized: `edge_seen` (a Python set of `(from, to, predicate)` tuples for in-memory dedup), and `ent_mentions` (a `defaultdict(set)` that accumulates which signals mention each entity, used to materialize `SHARED_ENTITY` edges in Phase 3).

**Inner helper `edge_once(f, t, etype, pred, ev, conf, sid, rid, tid)` (lines 152–165):**
```python
def edge_once(f, t, etype, pred, ev, conf, sid, rid, tid):
    if not f or not t: return False          # half-resolved → skip
    if f == t: stats["skipped_self"] += 1; return False  # self-edge → skip
    key = (f, t, pred)
    if key in edge_seen: stats["skipped_dup"] += 1; return False  # duplicate → skip
    edge_seen.add(key)
    if not dry_run: bw.add(*_edge_stmt(...))
    return True
```
Central guard against three classes of bad edges. All three are expected to occur in real extraction output and are handled cleanly with stats accounting rather than raising errors.

**Predicate sanitization (lines 172–173):**
```python
pred = " ".join((tr.get("predicate") or "").split()).replace(" ", "_") or "relates_to"
```
Collapses stray newlines and whitespace, then replaces spaces with underscores. This guards against `REL_has_status_` junk edge types from raw extraction output with trailing whitespace. Falls back to `relates_to` if the predicate is missing or blank entirely.

**MENTIONS routing (lines 181–189):**
For triples with `predicate='mentions'`, the object is always an entity node. If `object_node_id` is NULL (the entity was filtered as a stopword or failed ER), the triple is skipped with `skipped_half++`. Otherwise, a `MENTIONS` edge is written from signal to entity, and `ent_mentions[onid].add(sid)` accumulates the co-mention mapping for the SHARED_ENTITY pass.

**Signal-subject relation triples (lines 196–208):**
```python
if stype == "signal":
    bw.add(*_fact_stmt(sid, pred, tr.get("object_text"), otype, sid, ev, conf, ...))
    stats["signal_facts"] += 1
    if onid:
        if edge_once(sid, onid, "REL_" + pred, pred, ev, conf, sid, rid, tid):
            stats["entity_edges"] += 1
            ent_mentions[onid].add(sid)
```
When the subject of a relation triple is the signal itself (e.g. `signal --has_status--> 'failed'` from Lane S), the object becomes a fact on the signal node. If the object side also resolved to a real entity node (`onid` is set), a typed `REL_<predicate>` edge is also written AND the signal is registered in `ent_mentions` for the SHARED_ENTITY pass.

**Entity-subject relation triples (lines 211–221):**
```python
if snid and onid:
    if edge_once(snid, onid, "REL_" + pred, pred, ev, conf, sid, rid, tid):
        stats["entity_edges"] += 1
    bw.add(*_fact_stmt(snid, pred, tr.get("object_text"), otype, sid, ev, conf, ...))
    stats["entity_facts"] += 1
else:
    stats["skipped_half"] += 1
```
Entity-to-entity relations (e.g. `v2.2.1 --affects--> checkout`) require both sides to be ER-resolved. If either `snid` or `onid` is NULL, the triple is silently skipped (no dangling edge to a null node, ever). Note the fact is recorded independent of edge dedup: even if a parallel triple already made the same edge, the provenance receipt in `kg_node_facts` must not be lost.

**Phase 3: SHARED_ENTITY materialization (lines 223–250)**
```python
cap = config.KG_SHARED_ENTITY_MAX_PER_ENTITY
for ent_id, sigs in ent_mentions.items():
    sl = sorted(sigs)       # deterministic ordering
    if len(sl) < 2: continue
    if len(sl) <= config.KG_SHARED_ENTITY_MAX_FANOUT:
        pairs = [(sl[i], sl[j]) for i in range(len(sl)) for j in range(i + 1, len(sl))]
    else:
        pairs = _hub_pairs(sl, sig_integ)
        stats["hub_entities"] = stats.get("hub_entities", 0) + 1
    made = 0
    for a, b in pairs:
        if made >= cap: break
        key = (a, b, "shared_entity")
        if key in edge_seen: continue
        edge_seen.add(key)
        bw.add(*_edge_stmt(a, b, "SHARED_ENTITY", "shared_entity", ent_id, 1.0, None, None, None))
        stats["shared_entity_edges"] += 1
        made += 1
```
This is the emergent cross-integration linking pass. For every entity that appeared in the co-mention map, it generates `SHARED_ENTITY` edges between signals that co-mention it. Two strategies based on fan-out:
- **Small entity (≤ 40 signals):** full pairwise expansion, capped at 200 edges.
- **Hub entity (> 40 signals):** `_hub_pairs()` backbone strategy (one rep per integration, cross-connected).

`SHARED_ENTITY` edges carry `confidence=1.0` (the co-mention is a fact, not a model inference) and use `ent_id` as the `evidence_span` (the entity node id that grounds the co-mention). The `sorted(sigs)` before pairing ensures deterministic pair ordering across runs.

**Phase 4: finalize (lines 252–258)**
```python
bw.flush()
arcade.command("UPDATE candidate_triples SET status='written' WHERE status='resolved'")
stats["kg_nodes_total"] = arcade.count("SELECT count(*) as c FROM kg_nodes")
stats["kg_edges_total"] = arcade.count("SELECT count(*) as c FROM kg_edges")
stats["kg_facts_total"] = arcade.count("SELECT count(*) as c FROM kg_node_facts")
```
Final batch flush, triple status advancement, and three live DB count queries for monitoring output. The `verified` triples whose matching signal was never written (not in `valid_signals`) are NOT advanced to `written` — this is intentional; they remain `verified` so a future targeted rerun can catch them.

---

### `main()` (lines 261–267)
CLI entry point. Parses `--dry-run`, `--reset`, and `--limit` flags, calls `run()`, and prints the stats JSON. The `--limit` flag is useful for surgical debugging on a subset of signals.

---

## Data in → Data out

### Inputs

| Source | Columns / Condition | Used for |
|---|---|---|
| `signal_clean` | `signal_id, integration, stream, normalized_text, route, embedding` WHERE `t_entities_extracted=true OR s_fields_extracted=true` | Signal node writes; `sig_integ` map for hub strategy |
| `candidate_triples` | `triple_id, source_signal_id, source_raw_id, lane, subject_text, subject_type, subject_node_id, predicate, object_text, object_type, object_node_id, evidence_span, nli_score, confidence, check_passed` WHERE `status='resolved' OR status='verified'` | All edge and fact writes |
| `kg_nodes` (entity rows, pre-existing) | Referenced via `node_id` in ArcadeDB `CREATE EDGE ... FROM (SELECT ...)` | Edge endpoint resolution |
| `config.ENTITY_NODE_TYPES` | frozenset of 13 type strings | Determines node vs fact routing |

### Outputs

| Target | Operation | Shape |
|---|---|---|
| `kg_nodes` | UPSERT WHERE `node_id` | `node_type='signal'`, `label`, `integration`, `stream`, `route`, `embedding` (768-d), `provenance='stage3_kg'`, `created_at`, `updated_at` |
| `kg_edges` | INSERT (CREATE EDGE) | `edge_id` (UUID), `edge_type` ∈ {MENTIONS, REL_<pred>, SHARED_ENTITY}, `predicate`, `evidence_span` (≤300 chars), `confidence`, `source_signal_id`, `source_raw_id`, `triple_id`, `status='active'`, `valid_from` |
| `kg_node_facts` | INSERT | `fact_id` (UUID), `node_id`, `predicate`, `value`, `value_type`, `source_signal_id`, `evidence_span` (≤300 chars), `confidence`, `check_passed`, `created_at` |
| `candidate_triples` | UPDATE status `'resolved'` → `'written'` | Marks processed rows |

### Return value of `run()`
A Python dict with: `dry_run`, `reset`, `signal_nodes`, `mentions_edges`, `entity_edges`, `shared_entity_edges`, `signal_facts`, `entity_facts`, `skipped_half`, `skipped_self`, `skipped_dup`, `hub_entities` (if any), plus (in write mode) `kg_nodes_total`, `kg_edges_total`, `kg_facts_total`.

---

## The moat

**1. Grounding at every write, no exceptions.** Every edge carries `source_signal_id`, `source_raw_id`, `triple_id`, and the verbatim `evidence_span` (capped at 300 chars). Every fact carries `check_passed` (`field_grounded` for Lane S, `nli_entailment` for Lane T). Nothing enters the graph without a traceable receipt. This is not optional hygiene — it is what the read-path NLI gate and the case-file cited synthesis depend on to prevent the AI from hallucinating at query time.

**2. Meaningful nodes, not a node-per-value polluted graph.** The `ENTITY_NODE_TYPES` / `PROPERTY_TYPES` split in `config.py` (enforced here) means a `$4,900` charge amount, a `failed` status string, and a `2026-03-15` timestamp never become shared KG nodes. They become signal-local facts. A competitor naively extracting all values as nodes gets a graph where cosine similarity and PageRank are dominated by noise: every signal connects to `failed` and `usd`, making traversal useless. Here, shared nodes are genuinely recurring cross-integration anchors (a version string, a customer id, a service name).

**3. Cross-integration linking is emergent, not hand-coded.** `SHARED_ENTITY` edges are NOT written by any per-integration rule. They emerge automatically from ER: if §2.ER resolves a Stripe charge's `promo_code` and a Jira ticket's `discount-code` mention to the same canonical entity node, Stage 3 creates a `SHARED_ENTITY` edge between the Stripe signal and the Jira signal — grounded by the shared entity, not by a developer writing an integration-specific join rule. This scales to 18 integrations without 18×18 manual mapping tables, and it extends automatically as new integrations are added.

**4. Hub explosion is prevented without losing cross-tool links.** The previous design skipped hub entities entirely — which dropped precisely the most important cross-integration links (high-fan-out entities like `v2.2.1` and `checkout` are hubs because they ARE the incident's focal point, mentioned across all 13+ tools). The `_hub_pairs()` backbone strategy preserves full cross-tool reachability (every integration that mentions the entity connects to every other) while bounding the edge count to at most `integrations_count choose 2` (153 for 18 integrations) plus a capped same-tool tail — rather than O(n²) for n=hundreds of signals.

**5. Determinism across runs.** The `sorted(sigs)` call before pairwise or `_hub_pairs()` expansion, combined with the in-memory `edge_seen` set and the `UPDATE ... WHERE status='resolved'` final commit (never partial), ensures that two runs on the same input produce byte-identical edge sets. This matters because the read-path PPR traversal and jury results must be reproducible for the same data.

**6. BatchWriter keeps KG build cost sub-linear.** ArcadeDB's HTTP overhead at one TCP call per row would make writing 2,000+ signal nodes + tens of thousands of edges take minutes. The `BatchWriter` accumulates 200 statements per `sqlscript` batch (one HTTP round-trip), reducing the overhead by 200×. On a batch error it falls back to individual statement replay with error counting, so a single bad triple never silently drops the rest of the batch.

**7. The facts table is the provenance audit trail the read path uses for grounding.** `kg_node_facts` stores not just values but `check_passed`, `confidence`, and the exact `evidence_span`. When the read-path synthesizer cites a finding ("Stripe failed charges rose to 62 in this window"), the fact receipt is what allows the downstream NLI gate to verify that claim against the original source text — closing the hallucination loop end-to-end.

---

## Website angle

- **"Every connection in the brain is grounded."** Atmos never draws a line between two tools unless it can point to the exact signal, source text, and NLI-verified evidence that created it. Stage 3 is the enforcement layer: half-resolved triples are silently discarded, self-edges are skipped, and every edge written carries a receipt traceable to the raw API payload — so the AI can never fabricate a connection between a GitHub commit and a Stripe charge that doesn't exist in the data.

- **"Cross-tool linking happens automatically, at scale."** When the same version string or promo code appears in Stripe, Jira, Sentry, Amplitude, and Slack simultaneously, Stage 3 materializes the connections between all of them — no per-integration mapping rules, no hand-tuned joins. The `SHARED_ENTITY` pass discovers these links emergently from entity resolution, so adding a new integration extends the graph's cross-tool reach without any developer effort.

- **"The graph stays clean at enterprise scale."** The hub-backbone strategy and the `ENTITY_NODE_TYPES` / `PROPERTY_TYPES` split mean the graph does not degrade into a noise-dominated structure as data volume grows. Status strings and dollar amounts stay as facts on signal nodes, not as shared entities that dilute traversal signal; high-fan-out hub entities connect integrations efficiently (bounded by number-of-integrations, not number-of-signals), keeping PageRank and cosine ranking meaningful at 917k+ rows.
