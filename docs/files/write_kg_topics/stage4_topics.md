# stage4_topics.py — Two-phase topic discovery and grounded cross-integration topic population

**Location:** `brain/stage4_topics.py` · **Subsystem:** Write Path — §4 Topics layer · **~758 lines** · **System python3** (brain pipeline; has torch / MPS; invoked by `brain/run_all.py` and the "Run AI Brain" button via `POST /api/brain/run`)

---

## What it is

Stage 4 is the navigational scaffolding layer of the knowledge graph. It takes the raw Signal and Entity nodes already written to `kg_nodes` and groups them into a two-level topic hierarchy (leaf topics and umbrella topics) so the read-path Investigator can enter the graph through two or three topic nodes instead of scanning thousands of signals directly. Topic discovery is math-first: HDBSCAN clustering over shared 768-d EmbeddingGemma vectors means that a GitHub commit about "checkout" and a Jira issue about "cart" land in the same cluster for free, without any integration-specific rules. The LLM only names what the math found — it never decides what groups together. Every membership edge (`HAS_TOPIC`) carries a `method` receipt (cluster / entity / geometry) and, for geometry edges, the exact cosine score, making every assignment auditable and reversible.

---

## Where it sits

**Upstream (reads):**
- `signal_clean` — `signal_id`, `route` (S/H/T), `normalized_text`, `embed_text` (enriched structured field summary), `structured_fields`, `integration`, `stream`
- `kg_nodes` (signal + entity nodes) — `node_id`, `node_type`, `integration`, `embedding` (768-d float array)
- `kg_edges` (MENTIONS edges) — used to derive which entities a signal references and to build entity→topic vote distributions

**Downstream (writes):**
- `kg_nodes` — inserts `node_type='topic'` and `node_type='umbrella'` rows with `label`, `keywords[]`, `embedding` (centroid), `member_count`, `provenance='stage4_topics'`
- `kg_edges` — inserts three new edge types:
  - `HAS_TOPIC` (signal → topic): stores `method` ∈ {cluster, entity, geometry} and `score` (cosine, geometry only)
  - `SUBTOPIC_OF` (leaf topic → umbrella)
  - `ENTITY_TOPIC` (entity → its dominant topic)

**Called by:** `brain/run_all.py` (stage 4 in the full pipeline); also directly via `python3 -m brain.stage4_topics [--dry-run] [--reset]`.

**Called from the read path:** `brain/read/scope.py` queries topic nodes by embedding similarity to the decomposed query to find the 2–3 entry topics; `brain/read/ppr.py` uses HAS_TOPIC + SUBTOPIC_OF edges as navigational weights (trust weight 0.3 in `config.EDGE_TRUST`). `brain/read/events.py` enumerates topics whose members match an event funnel. The KG Explorer frontend (`/api/graph`) also surfaces topic nodes with their member counts, keywords, and neighbors.

---

## Code walkthrough

### Module-level constants

```python
STOP = set("the a an and or of to in for on at is are was ... customer customers user users ...".split())
```
A broad English stopword list extended with domain-generic noise words (`report`, `issue`, `bug`, `customer`, `user`, `need`, `can`, `still`, `also`). Used in both the c-TF-IDF keyword extractor and the candidate-phrase extractor so that high-frequency but meaningless words don't dominate topic labels.

```python
ENTITY_TOPIC_TYPES = {"feature", "service", "product", "bug", "incident",
                      "version", "metric", "customer", "commit", "event", "file"}
```
Only entities of these concrete, descriptive types are allowed to cast "votes" that pull an unplaced signal into a topic. `person` and `company` are excluded because a person who touched a checkout bug is not meaningfully "about" checkout — their mention is incidental. This prevents broad social entities from being the mechanism by which unrelated signals land together.

---

### `reset()`

Deletes all three topic-related edge types (`HAS_TOPIC`, `SUBTOPIC_OF`, `ENTITY_TOPIC`) and all topic/umbrella vertex rows from `kg_nodes`. Called unconditionally at the top of every real (non-dry-run) `run()` call. This is the idempotency guarantee: re-running stage 4 always produces a fresh topic layer from the current KG state.

---

### `_load_routes_text(route, text, etext)` — signal metadata loader

```python
for r in arcade.query("SELECT signal_id, route, normalized_text, embed_text FROM signal_clean"):
```
Loads three maps keyed by `signal_id`:
- `route`: S / H / T routing decision from stage 2
- `text`: the human-language `normalized_text` (empty for most S-route signals)
- `etext`: `embed_text` if present, else falls back to `normalized_text` — this is the field-summary sentence that stage 2 enrichment built for structured signals ("stripe charges. failed, 4900, acme.com, SAVE20 promo order"). The population geometry gate for structured signals reads `etext` so a charge with a rich field summary can reach the geometry floor even though its `normalized_text` is sparse.

---

### `_load_text_signals(route, text)` — discovery substrate

Queries `kg_nodes WHERE node_type='signal' AND embedding IS NOT NULL`, keeps only route T and H signals with at least `TOPIC_MIN_TEXT_LEN` (10) chars of `normalized_text` and a valid 768-d embedding. Returns parallel arrays: `ids`, `Xn` (L2-normalized float32 matrix), `txt` (texts), `integ` (integrations). This is the substrate on which HDBSCAN discovers topics — only signals with real narrative text seed the clusters.

---

### `_load_all_signals(route)` — population substrate

Same query but returns every signal regardless of route. Used in Phase 2 to try to attach structured (S-route) telemetry signals to the topics discovered in Phase 1. Returns `ids`, `Xn`, `integ`, `rts` (routes).

---

### `_cluster(Xn)` — HDBSCAN for text signals

```python
cl = hdbscan.HDBSCAN(min_cluster_size=config.TOPIC_MIN_CLUSTER_SIZE,   # default 8
                     min_samples=config.TOPIC_MIN_SAMPLES,               # default 2
                     cluster_selection_epsilon=config.TOPIC_CLUSTER_EPSILON,  # default 0.18
                     metric="euclidean", cluster_selection_method="eom")
return cl.fit_predict(Xn)
```
EOM (excess of mass) mode: finds variable-density clusters without needing a pre-specified number. `min_cluster_size=8` was tuned upward from 5 after observing that smaller values shattered each theme into ~20 micro-leaves, preventing cross-integration signals from sharing a leaf. `cluster_selection_epsilon=0.18` merges near-duplicate micro-themes. Points that don't fit any cluster get label `-1` (noise); these are rescued later by geometry if their cosine to the nearest centroid exceeds `TOPIC_NOISE_RESCUE_COSINE` (0.56). The note in the code flags that this HDBSCAN build does not accept `random_state` (raises TypeError); determinism is achieved through the always-reset idempotency + the fixed input matrix.

---

### `_cluster_structured(Xn)` — HDBSCAN for structured self-clustering

Same algorithm but with `TOPIC_STRUCT_MIN_CLUSTER_SIZE` (default 20) — a larger minimum so routine telemetry that doesn't reach a text topic self-organizes into a small number of behavioral buckets ("Amplitude · Checkout Failed Events", "Stripe · Failed Charges") rather than dozens of micro-clusters.

---

### `_keywords(texts, n=None)` — c-TF-IDF keyword extraction

Lightweight term-frequency pass across a cluster's texts. For each text, counts unique unigrams (regex `[a-z][a-z0-9-]{2,}`, minimum 3 chars, deduplicated within each document to suppress a single noisy text from dominating). Also counts bigrams from filtered tokens. Ranks by `-(count + 1 if bigram else 0)` — bigrams get a +1 bonus so they appear above equally-frequent unigrams, producing more distinctive labels. Returns the top `n` (default `TOPIC_LABEL_KEYWORDS` = 6) terms. This is the free, model-free label used as a fallback if the ML namer fails.

---

### `_umbrellas(leaf_ids, centroids, threshold=None)` — complete-linkage umbrella merge

```python
thr = config.TOPIC_UMBRELLA_COSINE   # default 0.55
for i in range(n):          # leaves arrive sorted largest-first
    for g in groups:
        if all(sim[i][j] >= thr for j in g):   # COMPLETE linkage: every pair must be ≥ thr
            g.append(i); placed = True; break
    if not placed:
        groups.append([i])
groups of size ≥ 2 → umbrella
```
Complete-linkage (every new leaf must be ≥ `thr` to every existing group member) was chosen after single-linkage chained the dense embedding space into one giant blob. The 0.55 threshold matches the spec's "sibling/umbrella" cosine band. Groups of size 1 stay as standalone leaf topics with no umbrella; they still get named and connected to signals. Returns `{cluster_id: umbrella_index}` and umbrella count.

---

### `_clean_name(s)` — markdown stripper

```python
s = re.sub(r"[*`_#]+", "", s)
s = re.sub(r"^(topic|title|name)\s*[:\-]\s*", "", s, flags=re.I)
```
Strips bold markers (`**...**`), backticks, underscores, heading markers, surrounding quotes, and a leading "Topic:" / "Title:" prefix from any LLM-generated name. This was added after the UI showed topic names like `**Checkout Failures**` with incomplete-looking rendering ("letters not complete" artifact).

---

### `_label_from_keywords(keywords)` — keyword fallback label

Prefers multi-word bigrams from the c-TF-IDF output, takes the first two; joins with " · " and title-cases. Returns `"topic"` for empty input. Used only when the ML namer returns nothing.

---

### `_candidate_phrases(texts, max_terms=400)` — phrase extraction for ML naming

Extracts 1-, 2-, and 3-gram phrases from up to 600 member texts. Filters: tokens must be ≥3 chars, first and last tokens of an n-gram must not be stopwords, and the entire n-gram must not be all stopwords. Ranks by `-(count + 2 if multiword else 0)` — multiword phrases get a stronger bonus because they are more specific names. Returns up to `max_terms` (400) candidates for the embedding scorer. This is the phrase pool the ML namer selects from — every candidate is a real phrase from the data, guaranteeing zero hallucination in the name.

---

### `_embed_name_topics(named)` — KeyBERT-style ML topic namer

The central naming engine. Takes a list of `{tnid, centroid, texts}` dicts. For each topic, calls `_candidate_phrases` to build the phrase pool. All phrases across all topics are embedded in ONE batched `embedder.embed(phrases, batch_size=64)` call on MPS — fast, no per-topic API round-trip. Then for each topic:

1. **Score** every candidate phrase by `float(phrase_embedding @ topic_centroid)` — the phrase whose MEANING is geometrically closest to the cluster's center.
2. **Primary** = top-ranked phrase.
3. **Secondary** = next phrase that adds at least one new word (deduplication by word-set intersection).
4. **Polarity guard**: if ≥30% of member texts contain a problem word (from `_PROBLEM_WORDS`: "fail", "error", "crash", "outage", "drop", "abandon", "refund"…) the topic is problem-dominated. If neither primary nor secondary contains a problem word, the highest-ranked problem-containing phrase is injected as secondary. This ensures a checkout-failure cluster is never named "Checkout Success" just because that phrase appeared in some signals.
5. Final name = `"Primary · Secondary"` title-cased, max 80 chars.

The entire pass degrades gracefully: any exception in embedding returns `{}` and the keyword fallback takes over.

---

### `_struct_topic_label(sids, sig_fields, sig_integ)` — field-derived label for event/charge clusters

For structured self-clusters, looks at the real `structured_fields` of each member and counts the dominant `event`, `event_type`, `status`, `outcome`, or `action` value plus the dominant integration and stream. If one event value holds ≥55% share, uses it as the precise name: `"Amplitude · Checkout Failed Events"`. Otherwise falls back to tool + record-type: `"Stripe · Charges"`. Max 80 chars. This is used in preference to the ML namer for structured topics because field values are more exact than embedding-proximity phrases.

---

### `_finalize_name(raw, fallback_kw, used)` — global uniqueness enforcer

Takes the raw ML / field / keyword name. Calls `_clean_name` on it, falls back to `_label_from_keywords` if empty. Then checks against `used` (a set of lowercase names seen so far). If there is a collision, first tries to append a distinguishing keyword from the fallback list; if that still collides, appends `(2)`, `(3)`, etc. Returns the unique name and adds it to `used`. Called in largest-to-smallest topic order so the biggest topic gets the cleanest name on collision.

---

### `run(dry_run=False, do_reset=False, limit=None)` — main orchestrator

**Initialization:** Calls `reset()` on real runs (idempotency). Loads `route/text/etext` maps. Loads the text-signal matrix (`ids`, `Xn`, `txt`, `integ`) for Phase 1. Sets up the `stats` return dict.

---

**Phase 1 — Discover topics from text-bearing (T/H) signals**

```python
labels = _cluster(Xn)
clusters = defaultdict(list)
for i, l in enumerate(labels): clusters[int(l)].append(i)
```

Runs HDBSCAN; assigns points to integer cluster IDs (−1 = noise). Computes L2-normalized cluster centroids:

```python
v = Xn[clusters[c]].mean(axis=0); centroids[c] = v / (np.linalg.norm(v) + 1e-9)
```

Calls `_umbrellas` to merge nearby leaf centroids into umbrella groups (cosine ≥ 0.55).

If `dry_run=True`, returns the cluster statistics (size, integrations, keywords) without writing anything to the DB.

**Umbrella nodes (1a):** For each umbrella group, computes a mean-of-leaf-centroids centroid, calls `_new_topic("umbrella", ...)` to insert into `kg_nodes`, and caches keywords, texts, and centroid for the deferred naming pass.

**Leaf topic nodes + cluster HAS_TOPIC (1b):** For each leaf cluster (sorted largest first), calls `_new_topic("topic", ...)`, writes a `SUBTOPIC_OF` edge if the leaf belongs to an umbrella, and writes a `HAS_TOPIC` edge with `method="cluster"` for every member signal. Builds the `Cmat` matrix (K × 768, leaf centroids in order) for the `nearest()` closure, and the `leaf_order` list so `nearest()` returns a `tnid` directly.

Also loads `sig_fields` and `sig_integ` (structured_fields + stream per signal) for the structured-topic field namer.

---

**Grounding maps**

```python
for m in arcade.query(
    "SELECT outV().node_id as sig, inV().node_id as ent, inV().entity_type as ent_type "
    "FROM kg_edges WHERE edge_type='MENTIONS' LIMIT 200000"):
```

Builds two maps: `ent_type[ent_id] = entity_type` and `sig_entities[sig_id] = [ent_id, ...]`. Note the ArcadeDB-specific `outV().node_id` / `inV().node_id` syntax (direct `out.x` / `in.x` silently returns null in ArcadeDB SQL, per the documented quirk).

`ent_distributions()` (inner function): tallies, for each entity in `ENTITY_TOPIC_TYPES`, a `Counter(topic_node_id → vote_count)` by walking the current `sig_topic` map. Called twice: once before geometry (entity pass a1) and once after (entity pass a2), so entities gain evidence from geometry-placed signals for the second pass.

`_confident_topic(counter)` — the hub guard: the dominant topic must hold ≥60% of an entity's total votes. A hub entity like `v2.2.1` that is mentioned across checkout, cart, AND promo signals will have its votes spread, so its share on any one topic falls below 0.60 → rejected. An entity exclusively associated with one failure type (e.g. `SAVE20 promo code`) passes. Returns `None` for rejected entities.

---

**Phase 2 — Populate every other signal (grounded, descending trust)**

Loads the full signal matrix (`all_ids`, `allXn`, `all_rt`).

**a1 — Entity pass (first):**

```python
def entity_pass(dist):
    for sid in all_ids:
        if sid in sig_topic: continue
        agg = Counter()
        for e in sig_entities.get(sid, []):
            agg.update(dist.get(e, {}))    # aggregate all entity vote distributions
        dom = _confident_topic(agg)        # hub guard applied to the aggregate
        if dom:
            _edge(sid, dom, "HAS_TOPIC", method="entity")
```

For each unplaced signal, aggregates the topic-vote Counters of ALL entities it mentions, then applies `_confident_topic` to the aggregate. This means a Stripe charge that mentions `v2.2.1` + `promo-code` + `checkout-service` accumulates votes from all three entities; if the aggregate concentrates ≥60% on the checkout topic, it joins. The hub guard still applies to the aggregate so a single spread-out entity can't drag a signal to a wrong bucket.

**b — Geometry pass:**

```python
for sid in all_ids:
    if sid in sig_topic: continue
    k = idx[sid]
    if all_rt[k] in ("T", "H"):
        nt = (text.get(sid) or "").strip()
        if len(nt) < config.TOPIC_POPULATE_MIN_TEXT_LEN or _wc(nt) < config.TOPIC_POPULATE_MIN_WORDS:
            continue      # content gate: refuse stubs
        floor = config.TOPIC_NOISE_RESCUE_COSINE    # 0.56
    else:                                            # route S
        if _wc(etext.get(sid)) < config.TOPIC_STRUCT_MIN_WORDS:
            continue
        floor = config.TOPIC_STRUCT_GEOMETRY_COSINE  # 0.60
    tnid, cos = nearest(allXn[k])
    if tnid and cos >= floor:
        _edge(sid, tnid, "HAS_TOPIC", method="geometry", score=cos)
```

Two-tier gate:
- T/H signals: `normalized_text` must be ≥12 chars AND ≥3 words. Floor = 0.56. HDBSCAN noise-outcasts rejoin here if they're genuinely close to a cluster.
- S signals: `embed_text` must be ≥3 words (rejects single-word stubs like "events" or "users"). Floor = 0.60 — higher because structured embeddings are enriched field summaries, and 0.60 was measured to admit meaningful event types ("Checkout Error" cosine ~0.63–0.65 to checkout topic) while excluding routine telemetry ("View Product", "pageview" at 0.40–0.48).

Critical distinction: the content gate for T/H signals keys on `normalized_text`, NOT `embed_text`. A structured signal whose `normalized_text` is sparse but whose `embed_text` is a rich field summary must not pass via the T/H gate — its field-summary embedding sits near the dense data centroid and would trivially clear the floor. Structured signals can only reach a text topic via the entity mechanism (a1/a2) or via the separate S-gate using `embed_text`.

**a2 — Entity pass (second):**

Called again after geometry, because geometry-placed signals now contribute their entities to `ent_distributions()`, allowing entities to gain clearer vote concentrations for a second wave of entity-grounded placements.

**c — Structured self-clustering:**

```python
struct_pool = [sid for sid in all_ids
               if all_rt[idx[sid]] == "S" and sid not in sig_topic
               and _wc(etext.get(sid)) >= config.TOPIC_STRUCT_MIN_WORDS]
if len(struct_pool) >= config.TOPIC_STRUCT_MIN_CLUSTER_SIZE:
    SX = np.asarray([allXn[idx[s]] for s in struct_pool], dtype="float32")
    slabels = _cluster_structured(SX)
```

Route-S signals that did not reach any text topic are self-clustered with `_cluster_structured` (min_cluster_size=20). For each cluster, inserts a new `topic` node, captures `_struct_topic_label` (dominant event/status field + integration), and writes `HAS_TOPIC` with `method="cluster"`. These are pure behavioral clusters of structured records: "Mixpanel · Checkout Failed Events", "Stripe · Failed Charges".

---

**Deferred naming pass**

Names are assigned after ALL members are attached — ensuring that the ML namer sees the full cluster content, including events and charges that joined via entity/geometry/self-cluster. This is important because naming before population could mislabel an incident cluster "Checkout Success" based on early T/H signals alone, before the failure-signal evidence was attached.

```python
order = sorted(topic_kw.keys(), key=lambda tn: -topic_members.get(tn, 0))
for tn in order:
    raw = struct_label.get(tn) or ml_names.get(tn)   # priority: field label > ML name > keyword
    final = _finalize_name(raw, topic_kw.get(tn, []), used_names)
    arcade.command("UPDATE kg_nodes SET label=:l WHERE node_id=:n", {"l": final, "n": tn})
```

Naming priority: (1) field-derived exact label (structured topics), (2) embedding-based ML name (text/umbrella topics), (3) c-TF-IDF keyword label (fallback). All names cleaned, globally-unique enforced by `_finalize_name`.

---

**ENTITY_TOPIC edges**

```python
if config.TOPIC_ENTITY_PROPAGATE:
    for e, c in ent_distributions().items():
        dom = _confident_topic(c)
        if dom:
            _edge(e, dom, "ENTITY_TOPIC")
```

After population, writes a direct `ENTITY_TOPIC` edge from each entity node to its dominant topic. These edges let the read path navigate directly from an entity (e.g., `promo-code SAVE20`) to its topic, supporting direct entity-anchored scope without traversing all signal-level `MENTIONS` edges first.

---

**Final member count update**

```python
for tnid, n in topic_members.items():
    _set_member_count(tnid, n)
for u, leaves in umb_members.items():
    _set_member_count(umb_node[u], sum(topic_members.get(topic_node[c], 0) for c in leaves))
```

Updates `member_count` to reflect the total from all three placement mechanisms (cluster + entity + geometry). Umbrella count = sum over its leaf topics' final counts.

---

### `main()` — CLI entry point

Parses `--dry-run`, `--reset`, `--limit` and calls `run()`, printing the stats dict as JSON. Supports `python3 -m brain.stage4_topics --dry-run` for iteration without writing.

---

## Data in → Data out

### Inputs

| Source | Fields consumed |
|---|---|
| `signal_clean` | `signal_id`, `route`, `normalized_text`, `embed_text`, `structured_fields`, `integration`, `stream` |
| `kg_nodes` (signal) | `node_id`, `node_type='signal'`, `integration`, `embedding` (768-d JSON array) |
| `kg_nodes` (entity) | `node_id`, `node_type='entity'`, `entity_type`, `embedding` |
| `kg_edges` | `edge_type='MENTIONS'`, `outV().node_id` (signal), `inV().node_id` (entity), `inV().entity_type` |

### Outputs

| Target | Fields written |
|---|---|
| `kg_nodes` (topic/umbrella) | `node_id` (UUID), `node_type` ∈ {'topic','umbrella'}, `label` (≤80 chars, unique), `keywords` (JSON array, ≤6 terms), `embedding` (centroid, 768-d JSON), `member_count` (final actual count), `provenance='stage4_topics'`, `created_at` |
| `kg_edges` (HAS_TOPIC) | `edge_id`, `edge_type='HAS_TOPIC'`, `from`=signal node, `to`=topic node, `method` ∈ {cluster, entity, geometry}, `score` (float cosine, geometry only), `status='active'`, `valid_from` |
| `kg_edges` (SUBTOPIC_OF) | `edge_type='SUBTOPIC_OF'`, leaf topic → umbrella node |
| `kg_edges` (ENTITY_TOPIC) | `edge_type='ENTITY_TOPIC'`, entity node → dominant topic node |

### Return value (`run()`)

```python
{
  "dry_run": bool, "reset": bool,
  "text_signals": int,      # T/H signals fed into HDBSCAN
  "leaf_topics": int,       # HDBSCAN leaf clusters discovered
  "umbrellas": int,         # complete-linkage umbrella groups
  "noise": int,             # HDBSCAN -1 points (rescued via geometry if ≥0.56)
  "struct_topics": int,     # route-S self-clusters
  "has_topic_cluster": int, # HAS_TOPIC edges from HDBSCAN assignment
  "has_topic_entity": int,  # HAS_TOPIC edges from entity grounding
  "has_topic_geometry": int,# HAS_TOPIC edges from cosine geometry
  "entity_topic_edges": int,# ENTITY_TOPIC edges written
  "signals_total": int,     # total signals across all 18 integrations
  "signals_with_topic": int,
  "coverage_pct": float,
  "topic_nodes_total": int, # final count of topic+umbrella nodes
  "by_topic": [{"size", "integrations", "keywords", "label", "umbrella"}, ...]
}
```

---

## The moat

**Cross-integration topics for free.** All 18 integrations' signals were already embedded into one shared 768-d EmbeddingGemma space in stage 2. Stage 4 clusters that space — no integration-specific rules are needed for a GitHub commit about "cart" and a Jira issue about "checkout" to land in the same cluster. A competitor solving this with keyword matching or integration-siloed embeddings would need hand-authored cross-tool rules for every topic.

**The hallucination firewall at the membership level.** Three design choices work together to ensure no signal is placed in a topic that doesn't genuinely match it: (1) HDBSCAN's noise label means a signal that doesn't belong to any cluster stays out; (2) the content gate (`TOPIC_POPULATE_MIN_WORDS=3`, `TOPIC_POPULATE_MIN_TEXT_LEN=12`) blocks sparse structured stubs from passing the geometry check — their embeddings are noise relative to the dense text centroid; (3) the entity hub guard (60% vote concentration) blocks a widely-used entity like `v2.2.1` from force-assigning unrelated signals to a single topic. Every edge stores a `method` receipt and a `score` for geometry edges — every membership is auditable.

**Named by meaning, not frequency.** The KeyBERT-style ML namer (candidate phrases scored by `phrase_embedding @ topic_centroid`) finds the phrase that is geometrically closest to the cluster's meaning. This directly prevents the documented failure mode where a checkout-failure cluster was labeled "Checkout Success" because the word "success" appeared frequently even though the cluster content was about the rate falling. The polarity guard (`_PROBLEM_WORDS`, 30% problem-dominance threshold) provides an additional failsafe. The LLM only names what the math found and is never the source of grouping decisions.

**Cost principle: LLM excluded from grouping entirely.** HDBSCAN, cosine arithmetic, and EmbeddingGemma (CPU/MPS, near-free) do all the grouping, hierarchizing, and scoring work. The LLM contributes only to the label of topics that the ML namer couldn't confidently name — a tiny fraction, batched. At 100k+ signals the cost structure stays flat; grouping cost is O(n · 768) BLAS operations, not O(n) API calls.

**Deferred naming is a correctness guarantee.** All membership assignment happens before any topic is named. This prevents a label based on early-arriving signals from being "wrong" once later signals (events, charges) join — which was the actual root cause of the "Checkout Success" mislabeling. The deferred pass names topics on their complete content.

**Structured telemetry and narrative text co-topic.** The two-tier geometry gate (0.56 floor for T/H, 0.60 for S with a ≥3-word content check) plus entity grounding means that structured Stripe charges and Amplitude events about a checkout failure land in the same topic as the Jira issues and Slack messages discussing it. This is the graph property the read path exploits: an investigation into checkout failures traverses the topic and finds corroborating evidence from every layer — not just text signals.

**Idempotent + auditable re-runs.** The always-reset design means running stage 4 again on updated data produces a completely fresh, internally consistent topic layer. No stale assignments accumulate from prior runs. The stats return (with per-topic sizes, integration counts, coverage_pct) gives immediate quantitative feedback on clustering quality.

---

## Website angle

- **"Your 18 tools, one knowledge map."** The AI automatically groups Stripe charges, Jira issues, GitHub commits, and Slack messages about the same incident into a single topic — no manual tagging, no integration-specific rules. It uses shared meaning (EmbeddingGemma geometry) and real entity connections, so a "checkout failures" topic contains corroborating evidence from every tool at once.

- **"Every answer has a receipt."** Each topic membership edge stores how and why a signal was placed — cluster assignment, entity grounding, or cosine score. Nothing is invented: a signal that doesn't belong stays out (HDBSCAN noise), and an entity that touches too many topics is blocked from forcing a wrong assignment.

- **"Scale without cost blowup."** Topic discovery is pure math (HDBSCAN + cosine on pre-built embeddings). The LLM only names the topics — one batched call for all names, not one call per signal. This structure costs the same at 100k signals as at 2k.
