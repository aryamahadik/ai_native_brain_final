# scope.py — Bounded graph entry: topic-scoped recall universe + preliminary hypotheses

**`brain/read/scope.py`** · Read Path / Investigator Orchestration · ~382 lines · system python3 (spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`scope.py` is the **entry gate** for every investigation. Before the Personalized PageRank
recall stage can traverse the knowledge graph, something must decide WHERE to enter and HOW
WIDE to open the door. This module does both: it embeds the query against every topic and
umbrella centroid to find the 2–3 most relevant topic clusters (R2 scope), then picks the
best seed nodes — anchor entities and anchor signals — that the PPR wave will spread from
(R3 anchors). It also runs the R3.5 preliminary-hypothesis step: a cheap LLM call that turns
the entered topics and anchors into 2–4 candidate explanations, which the Node-Jury (R5) then
confirms or refutes against the actual KG evidence. Critically, topics make traversal bounded
(the investigator never "sees" 100k+ nodes), while the hypothesis cache makes repeated runs
on the same data produce the same survivor set.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` — the main investigation orchestrator. The
`scope()` function is called immediately after R1 decompose, with the KG object and the
query plus sub-questions. `prelim_hypotheses()` is called a few lines later, once the topics
and anchors are known.

**Calls:**
- `brain/embedder.py` — `embedder.embed(texts)`: batches all embeddings in one call (query
  + all sub-questions).
- `brain/read/recall_universe.py` — `recall_universe.build()`: extends the topic-bounded
  set with up to 5 grounded lenses (entity-hop, time window, text kNN, literal refs,
  named-integration signals).
- `brain/read/llm.py` — `llm.complete_stream()`: the single LLM call in this module
  (hypothesis generation only).
- `brain/read/graph.py` (the KG object) — `kg.topk_topics()`, `kg.topk_entities()`,
  `kg.topk_signals()`, `kg.neighbors()`, `kg.signals_for_integration()`, `kg.label()`,
  `kg.is_signal()`, `kg.node_type()`.
- `brain/config.py` — reads `SCOPE_TOP_TOPICS` (3), `SCOPE_TOP_ANCHORS` (8),
  `SCOPE_MIN_TOPIC_COSINE` (0.35), `HYP_SAMPLES` (2), `HYP_MAX` (6),
  `HYP_DEDUP_COSINE` (0.86), `HYP_CACHE` (True), `INT_AMBIGUOUS`.

**Feeds into:**
- `investigate_all.py` consumes the returned `scope` dict: `query_emb`, `topics`,
  `scope_signal_ids`, `named_integration(s)`, `anchors`, `seeds`, `per_subq`,
  `recall_universe`, `lens_stats` — these drive R4 PPR and all downstream stages.
- The `prelim_hypotheses()` list is embedded in the jury prompt as stance targets; the
  jury classifies each candidate node as SUPPORTING / REFUTING / NEUTRAL with respect to
  one of these hypotheses.

**DB tables read (via the KG object):** `kg_nodes` (topic/umbrella/entity/signal nodes and
their 768-d embeddings), `kg_edges` (HAS_TOPIC, SUBTOPIC_OF, SHARED_ENTITY, MENTIONS,
REL_*). No writes anywhere in this module.

---

## Code walkthrough

### Module-level constants and cache helpers (lines 28–67)

```python
_HYP_CACHE_DIR = os.path.expanduser(os.environ.get("READ_HYP_CACHE_DIR", "~/.cache/atmos_kg"))
```

The hypothesis cache lives at `~/.cache/atmos_kg/hyp_<24-hex-chars>.json`. Three small
private functions manage it:

**`_hyp_cache_key(query, sig, model, k)`** — builds a 24-character SHA-256 prefix from the
normalized query text, a KG-state signature (node + edge + signal counts passed in from
`investigate_all`), the model name, and the sample count `k`. The KG signature is the
stability knob: adding data changes the signature, which forces a fresh hypothesis set.
Same query on the same data always hits the same key.

**`_hyp_cache_get(key)` / `_hyp_cache_put(key, hyps)`** — atomic read/write. The write uses
a PID-namespaced temp file + `os.replace()` so a crash mid-write never corrupts the cache
file. Both swallow all exceptions (the cache is a latency/determinism optimization, never
a hard dependency).

### Integration detection (lines 63–115)

The module maintains a hardcoded tuple of 18 integration slugs and a small alias map for
common multi-word names (`"google drive"` → `"gdrive"`, `"ms teams"` → `"teams"`).

**`_ambiguous_ok(slug, query, q_lower)`** — Three common-English slugs (`teams`, `linear`,
`notion` — from `config.INT_AMBIGUOUS`) are rejected as tool names UNLESS the query shows
tool-ish context. The three checks:
1. Preposition context: `re.search(r"\b(?:in|on|from|via|...)\s+{slug}\b", q_lower)`
2. Domain-noun context: `re.search(r"\b{slug}\s+(?:ticket|issue|board|channel|...)\b", q_lower)`
3. Capitalized mid-sentence in the raw (un-lowercased) query:
   `for m in re.finditer(r"\b{Cap}\b", query): if m.start() >= 2 and query[m.start()-2] not in ".!?\n"`

Without this guard, a query like "my team's linear thinking" would fire a Linear integration
anchor and suppress a cross-tool investigation.

**`_named_integrations(query, available=None)`** — returns ALL integrations the query names,
in the order they appear in the query string (position tracked by the first match offset).
Alias hits are resolved to their canonical slug and merged with a `min()` position. The
`available` guard drops any named tool that has zero records in the current corpus (so naming
a connected-but-empty tool doesn't corrupt scoping). Returns `[]` when nothing is named.

**`_named_integration(query)`** — back-compat single-tool view: returns the first entry of
`_named_integrations` or `None`.

### Embedding helper (line 118–119)

```python
def _embed(text):
    return embedder.embed([text])[0]
```

Thin wrapper for single-text embedding; the main `scope()` function bypasses this and
batch-embeds all texts in one call.

### KG helper utilities (lines 122–144)

**`_members(kg, topic_id)`** — returns all signal node IDs connected to a topic via a
`HAS_TOPIC` edge. Used to build the initial bounded universe.

**`_anchors_for(kg, qvec, restrict_sigs, k)`** — finds seed nodes for one sub-question.
Returns two ranked lists via KG cosine lookups:
- `ents = kg.topk_entities(qvec, k=k)` — global entity ranking (not restricted to a topic;
  entities are the cross-tool glue).
- `sigs = kg.topk_signals(qvec, k=k, restrict=restrict_sigs or None)` — signals restricted
  to the in-scope / named-integration set. If the restriction produces an empty result, it
  falls back to global signal ranking:
  ```python
  if not sigs and restrict_sigs:
      sigs = kg.topk_signals(qvec, k=k)
  ```
  This means a named integration with very different text from the query (e.g., a pure
  telemetry integration) still seeds the investigation rather than producing zero anchors.

**`_seed_dict(ents, sigs)`** — merges entity and signal anchors into a single PPR
personalization vector. Entities get a 1.1× multiplier because they are cross-tool glue
nodes:
```python
for nid, c in ents:
    seeds[nid] = max(seeds.get(nid, 0.0), max(0.0, c) * 1.1)
for nid, c in sigs:
    seeds[nid] = max(seeds.get(nid, 0.0), max(0.0, c))
```
Values are clamped-cosine weights (never negative). The `max()` merge means the same node
can appear in both lists; the higher weight wins.

### `scope(kg, query, sub_questions=None)` — the main entry function (lines 147–232)

This is the function `investigate_all` calls at R2/R3. Its return dict is the entire entry
frame for the investigation.

**Step 1 — Integration detection:**
```python
named_all = _named_integrations(query)
named_sigs_by_tool = {s: kg.signals_for_integration(s) for s in named_all}
named_list = [s for s in named_all if named_sigs_by_tool.get(s)]
named = named_list[0] if named_list else None   # back-compat single-tool view
```
Only tools with actual records in the corpus survive to `named_list`. A cross-tool query
like "did the github deploy cause the stripe failures?" yields `named_list = ["github", "stripe"]`.

**Step 2 — Batch embedding:**
```python
qs = list(sub_questions or []) or [query]
texts = [query] + [q for q in qs if q != query]
vecs = embedder.embed(texts)
qvec = vecs[0]
vec_of = {texts[i]: vecs[i] for i in range(len(texts))}
```
All sub-questions are embedded in a single `embedder.embed()` call, which runs on MPS/GPU
at batch 64. This avoids N sequential encode calls and keeps the query vector and each
sub-question vector consistent (same model pass, same normalisation).

**Step 3 — R2: topic entry:**
```python
ranked = kg.topk_topics(qvec, k=max(config.SCOPE_TOP_TOPICS * 3, 8))
topics = []
for tid, c in ranked:
    if c < floor:   # floor = SCOPE_MIN_TOPIC_COSINE = 0.35
        break
    n = kg.get(tid)
    topics.append({"id": tid, "label": ..., "cosine": round(c, 3), "node_type": ...})
    if len(topics) >= config.SCOPE_TOP_TOPICS:   # cap at 3
        break
```
The floor is 0.35 (spec's `<0.45 = unrelated` minus a small margin for topic-level
granularity). If no topic clears the floor, the best topic is entered anyway with a
`"below_floor": True` flag — the investigator always enters somewhere rather than
returning nothing, but the flag surfaces that the match was forced.

For umbrella-type topics, the code additionally pulls all their subtopics' members:
```python
if t["node_type"] == "umbrella":
    for sub_id, _e in kg.neighbors(t["id"], ["SUBTOPIC_OF"]):
        if kg.node_type(sub_id) == "topic":
            scope_signals.update(_members(kg, sub_id))
```
This means entering an umbrella like "Checkout & Cart Issues" automatically includes the
member signals of "Promo-code failure at checkout" and "Cart bug fix" subtopics.

**Step 4 — Named integration override:**
```python
named_sigs = set()
for s in named_list:
    named_sigs |= named_sigs_by_tool.get(s) or set()
if named_sigs:
    scope_signals = scope_signals | named_sigs
restrict_sigs = named_sigs or scope_signals
```
If the user names a tool, ALL of that tool's records are folded into scope, not just those
that happen to be in the top topics. For a cross-tool query naming two tools, the union of
both tools' signal sets is added. This prevents an investigation framed around "github and
stripe" from drifting into unrelated topics just because the KG's top cosine topic happens
to cover a third tool.

**Step 5 — R3: per-sub-question anchors:**
```python
per_subq = []
for q in qs:
    sv = vec_of.get(q, qvec)
    ents, sigs = _anchors_for(kg, sv, restrict_sigs, config.SCOPE_TOP_ANCHORS)
    per_subq.append({"q": q, "emb": sv, "seeds": _seed_dict(ents, sigs),
                     "entities": ents, "signals": sigs})
```
Each sub-question (produced by R1 decompose) gets its own seed dict. PPR in R4 runs one
wave per sub-question, so a decomposed query like ["What deploy touched checkout?", "When
did it start?", "Who is impacted?"] drives three independently-seeded traversals, then their
ranked candidate sets are unioned.

**Step 6 — Overall anchor dict (for display + global fallback):**
The overall query vector also runs through `_anchors_for`, producing a plain dict of
`entities` and `signals` (each with id, label, cosine) used for display in the frontend
timeline and as a fallback PPR seed.

**Step 7 — Recall universe:**
```python
universe, lens_stats = recall_universe.build(
    kg, query, qvec, scope_signals, named_list, anchors=anchors, per_subq=per_subq)
```
When `RECALL_WIDE=1` (default), this UNIONS five additional grounded lenses into the
candidate set: entity-hop neighborhood, time-window signals, global text kNN, literal-ref
matches, and named-integration signals. When `RECALL_WIDE=0`, `recall_universe.build()`
returns `scope_signals` unchanged — a provably byte-identical result with no additional
candidates.

**Return dict:**
```python
return {
    "query_emb": qvec,
    "topics": topics,
    "scope_signal_ids": scope_signals,
    "named_integration": named,         # back-compat: first named tool
    "named_integrations": named_list,   # ALL named tools, query order
    "anchors": anchors,
    "seeds": _seed_dict(o_ents, o_sigs),
    "per_subq": per_subq,
    "recall_universe": universe,
    "lens_stats": lens_stats,
}
```

### Preliminary hypothesis machinery (lines 236–359)

#### `_HYP_SYSTEM` prompt (lines 236–258)

The system prompt enforces four structural rules on the LLM output:
1. Each hypothesis names exactly ONE distinct cause — "never combine two unrelated causes
   with 'or'".
2. Hypotheses must be mutually exclusive and individually testable.
3. The LLM MAY reference specific versions, services, or entities from the context but MUST
   NOT invent names or numbers.
4. Must include at least one internal cause AND at least one genuine alternative (external
   or pre-existing).

The prompt ends with a worked example (checkout dropping → H1: v2.2.1v promo-code error /
H2: Stripe outage / H3: pre-existing fulfilment failure) to anchor the format.

#### `_HYP_LENSES` (lines 264–271)

Three deterministic framing nudges for multi-sample generation:
- `""` — neutral (sample 0, the original prompt)
- operational/vendor/external bias
- code/deploy/config/data-pipeline bias

These are deterministic by construction: a given lens index always yields the same nudge
string. Diversity comes from the framing, not from random seeds.

#### `_hyp_texts_dedup(texts)` (lines 273–295)

Deduplicates hypothesis texts by EmbeddingGemma cosine before merging samples. Threshold:
`config.HYP_DEDUP_COSINE` (0.86). First phrasing of a near-duplicate cluster wins. Falls
back to case-insensitive exact dedup if the embedding call fails. The function is fully
deterministic: the input list order is preserved and the cosine comparisons are against
`np.dot` (precomputed unit vectors from EmbeddingGemma).

#### `prelim_hypotheses(query, sub_questions, topic_labels, anchor_labels, on_reasoning=None, cache_sig="")` (lines 298–359)

The entry point for R3.5. Key steps:

**Cache lookup:**
```python
_ck = _hyp_cache_key(query, cache_sig, config.READ_ROUTER_MODEL, k) if cache_sig else None
if _ck and getattr(config, "HYP_CACHE", True):
    _cached = _hyp_cache_get(_ck)
    if _cached:
        return _cached
```
If `cache_sig` was passed (it always is in a real investigation run — it is the KG-state
signature from `kg.stats()`) and the cache file exists, return the cached list immediately.
This skips the ~14s LLM call entirely on repeat runs and, more importantly, guarantees the
jury sees identical stance targets on every run until data changes.

**Prompt assembly:**
```python
base = (f"Question: {query}\nSub-questions: {sq}\nRelevant topics: {tl}\n"
        f"Relevant entities: {al}")
```
Topic labels (up to 6) and anchor entity labels (up to 12) are injected. Sub-questions
(up to 5) provide the decomposed intent.

**Parallel multi-sample generation:**
```python
if k == 1:
    all_texts = _one(lenses[0], on_reasoning)
else:
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=k) as ex:
        futs = [ex.submit(_one, lens, on_reasoning if i == 0 else None)
                for i, lens in enumerate(lenses)]
        results = [f.result() for f in futs]
    all_texts = [t for sample in results for t in sample]
```
When `HYP_SAMPLES=2` (default), two LLM calls run concurrently — one neutral, one
operationally-biased. Only sample 0 forwards the `on_reasoning` callback (so only the
neutral sample streams its chain-of-thought to the frontend). Sample-0 phrasing appears
first in the union (the list comprehension preserves order), so if two samples produce the
same hypothesis in different words, the neutral phrasing wins.

Each `_one(lens, cb)` call runs `llm.complete_stream` with `json_mode=True`,
`max_tokens=320`, on `config.READ_ROUTER_MODEL` (gpt-oss-120b). It parses the `hypotheses`
list from the JSON output, filters any text shorter than 8 characters, and returns the text
strings only.

**Post-processing:**
```python
texts = _hyp_texts_dedup(all_texts)[:max(1, config.HYP_MAX)]
hyps = [{"id": f"H{i + 1}", "text": t} for i, t in enumerate(texts)]
```
The merged, deduped list is capped at `HYP_MAX` (6). IDs are assigned sequentially (H1,
H2, …).

**Deterministic fallback:**
If the LLM returns nothing (empty / parse failure), a hardcoded three-hypothesis frame is
substituted:
```python
hyps = [
    {"id": "H1", "text": f"A recent internal change (deploy/config/release) caused {q}."},
    {"id": "H2", "text": f"An external or third-party factor (provider/integration) caused {q}."},
    {"id": "H3", "text": f"A pre-existing or unrelated issue is being mistaken for {q}."},
]
```
The investigation never aborts due to a failed hypothesis call.

**Cache write:**
The result is persisted atomically before returning. Subsequent runs with the same
`(query, KG-sig)` skip the LLM entirely.

---

## Data in → Data out

### `scope(kg, query, sub_questions)`

| Parameter | Source |
|---|---|
| `kg` | `graph.load()` — KG snapshot loaded from ArcadeDB (or pickle cache) |
| `query` | Raw question string from the user |
| `sub_questions` | List of strings from R1 decompose; `None` falls back to `[query]` |

Returns a dict:

| Key | Type | Description |
|---|---|---|
| `query_emb` | `np.ndarray` (768-d) | EmbeddingGemma vector of the full query |
| `topics` | `list[dict]` | Each entered topic: `id, label, cosine, node_type, [below_floor]` |
| `scope_signal_ids` | `set[str]` | Signal IDs that are members of entered topics (+ named-tool signals) |
| `named_integration` | `str \| None` | First named tool in the query (back-compat) |
| `named_integrations` | `list[str]` | All named tools, in query order |
| `anchors` | `dict` | `entities` + `signals`, each a list of `{id, label, cosine}` |
| `seeds` | `dict[str, float]` | PPR personalization vector: `node_id → weight` |
| `per_subq` | `list[dict]` | Per sub-question: `q, emb, seeds, entities, signals` |
| `recall_universe` | `set[str]` | Full candidate pool (topic set ∪ wide lenses) |
| `lens_stats` | `dict` | Per-lens counts: `topic, text, entity, time, reference, integration, total, [capped]` |

### `prelim_hypotheses(query, sub_questions, topic_labels, anchor_labels, on_reasoning, cache_sig)`

| Parameter | Source |
|---|---|
| `topic_labels` | `[t["label"] for t in sc["topics"]]` |
| `anchor_labels` | `[a["label"] for a in sc["anchors"]["entities"]]` |
| `cache_sig` | KG stats string from `kg.stats()`, passed from `investigate_all` |
| `on_reasoning` | Optional callback — streams gpt-oss reasoning_content to the frontend |

Returns `list[dict]` where each dict has `"id"` (e.g. `"H1"`) and `"text"` (the candidate
explanation). Cached on disk keyed to `(query, KG-sig)`.

---

## The moat

**1. Bounded traversal is the prerequisite for every guarantee downstream.**
Without topic-scoped entry, a full KG traversal over 2,000+ signals (growing to 100k+) is
either computationally intractable or requires a cosine-over-everything scan that produces
uncontrollable scope creep. The topics layer (built by HDBSCAN + entity propagation in the
write path) compresses the entry point to 2–3 clusters. Everything downstream — PPR recall,
the jury, PCST bounding — works because the candidate pool is bounded at the gate. A
competitor building on top of a flat vector store cannot do this without rebuilding the
topic layer.

**2. Integration-name awareness closes the cross-tool hallucination gap.**
A naive cosine-only entry would route "why are stripe charges failing?" into whatever topic
happens to be semantically nearest the word "failing" — which might be a GitHub issue topic
on a codebase with many incident reports. The `_named_integrations` detector and the
subsequent `scope_signals = scope_signals | named_sigs` override guarantee that a named
tool always contributes its records to scope, regardless of topic affinity. The
`_ambiguous_ok` guard prevents false positives (common English words) from firing this
mechanism incorrectly — preventing the wrong integration from corrupting anchors and
injecting a bogus "scope caveat" confidence downgrade into the final answer.

**3. The hypothesis cache is the determinism fix.**
The root cause of 14↔38 run-to-run survivor swings was traced to preliminary hypothesis
non-determinism: gpt-oss-120b hosted on NVIDIA does not honour `seed` byte-identically at
`temp=0` due to provider-side batching. The jury anchors relevance to the hypothesis texts
— a slightly different hypothesis set re-scores a ~90%-identical candidate pool into a very
different consensus set. Caching on `(query, KG-state-signature)` makes every run after the
first BYTE-IDENTICAL in hypothesis content, which propagates determinism to the jury, the
survivor set, and the confidence level. The KG-sig component means the cache automatically
invalidates when new data is written — "same every time until new data is added".

**4. Multi-sample lens diversity widens hypothesis coverage without sacrificing determinism.**
Single-sample hypothesis generation is biased toward whichever cause family the LLM weights
most heavily given the topic/entity context. An operational failure (Stripe API outage) can
be missed if the LLM defaults to code-cause framing. The two parallel samples with different
deterministic framing lenses (neutral vs. operational-external) cover the hypothesis space
more completely, and the embedding-cosine dedup at 0.86 merges near-identical phrasings so
the jury sees diverse, non-redundant stance targets. All of this runs in parallel (one
`ThreadPoolExecutor` call) with zero added wall-clock latency over a single sample.

**5. Entity anchors as cross-tool glue, scored above signals.**
Entities are the cross-integration connective tissue in the KG: a `v2.2.1v` entity node is
pointed at by Stripe charges, GitHub commits, Jira issues, Sentry errors, Mixpanel events,
and Datadog monitors simultaneously. Giving entity anchors a 1.1× weight in the seed vector
means PPR spreads more aggressively through this cross-tool hub — precisely the mechanism
that surfaces the "promo-code failure on v2.2.1 correlates with the GitHub cart-fix commit"
story without any hardcoded cross-tool rules.

**6. Graceful degradation everywhere.**
- If no topic clears the cosine floor, the best topic is entered with a `below_floor` flag.
- If named-integration signal restriction produces no anchors, it falls back to global signal ranking.
- If the LLM hypothesis call fails or returns nothing, a deterministic three-part fallback frame is substituted.
- If the embedding call inside `_hyp_texts_dedup` fails, exact string dedup takes over.

None of these paths crash the investigation; each records what happened (via the flag or
fallback) so downstream stages and the final answer can be honest about evidence quality.

---

## Website angle

- **"Knows where to look — across all 18 tools, instantly."** The scope layer enters the
  knowledge graph through the 2–3 most relevant topic clusters in milliseconds, using
  EmbeddingGemma cosine against every topic centroid. If you name a specific tool in your
  question, every record from that tool is folded into scope — so "why are stripe charges
  failing?" never drifts into unrelated GitHub incident data.

- **"Same question, same answer — every time."** Run the same investigation twice on the
  same data: you get the identical hypothesis set, the identical jury survivors, and the
  same confidence level. A cryptographic cache keyed to the query plus the current state of
  the knowledge graph ensures the AI's entry frame is deterministic. New data changes the
  cache key; stale data never re-runs a fresh LLM call.

- **"Candidate causes before the evidence — then the evidence decides."** Before touching
  a single KG node, the system generates 2–4 specific, mutually exclusive root-cause
  hypotheses from your topic context and anchor entities (never invented — the prompt
  explicitly forbids names/versions not already in the data). The downstream jury then
  votes SUPPORT / REFUTE / NEUTRAL on each candidate for every retrieved node. The final
  answer names which hypothesis won — and which ones were disproven.
