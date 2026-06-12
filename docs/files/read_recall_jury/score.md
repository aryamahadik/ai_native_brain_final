# score.py — deterministic ML relevance scorer that gates the Node-Jury

**`brain/read/score.py`** · subsystem: Read Path · Recall + Node-Jury · ~68 lines · runs in **system python3** (brain pipeline, spawned by `/api/investigate`)

---

## What it is

`score.py` is the single-responsibility module that assigns every PPR-recalled candidate node a deterministic relevance float before the expensive LLM jury sees it. It embeds the query vector exactly once per investigation (upstream, in `scope.py`) and then computes cosine similarity against each candidate's pre-stored EmbeddingGemma vector using pure NumPy — the same model, same vector space, same arithmetic every time. The result is a `{node_id: float}` map that the rest of R5 uses both as a pre-filter (candidates below `JURY_SCORE_FLOOR = 0.45` are provably unable to pass the reduce gate, so they are never sent to the jury at all) and as the primary dimension in the fused ranking that decides the order the jury meets candidates. The module also supports an optional cross-encoder path via `FlagEmbedding.FlagReranker`, with a thread-safe lazy-load and automatic cosine fallback if the library is absent or the call fails.

---

## Where it sits

**Upstream callers** (all in `brain/read/`):

| File | Call site | Purpose |
|---|---|---|
| `investigate_all.py` (main path) | line 412, 565 | Score R4-recalled pool before jury; re-score expansion candidates in the frontier loop |
| `reduce.py` | inside `_run()` | Score a fresh batch of candidates in the reduce/consensus wave |
| `bound.py` | inside its recall helper | Score candidates before PCST bounding |
| `tools.py` | integration lookup path | Score tool-scoped candidates |
| `critic.py` | critic agent re-score | Score new candidates surfaced by the critic agent |
| `investigate.py` | legacy investigate path | Same pattern |

**Downstream consumers of the returned `ml` dict:**

- `investigate_all.py` fused ranker: `ml.get(nid, 0.0)` is the cosine component of a three-signal fused score (`cosine + FUSE_PPR_WEIGHT × ppr + FUSE_TIME_WEIGHT × time_proximity`) used to rank-order candidates before the jury cascade.
- Pre-filter guard: `[nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]` — any node below 0.45 is excluded from the jury list (provably loss-free).
- `reduce.py` `_gate()`: `ml_score >= JURY_SCORE_FLOOR` is one of the three required conditions for a candidate to survive (`AND consensus AND evidence_span`).
- The `"score"` SSE stage card: `score.scorer_kind()` is reported to the frontend timeline so the user can see which scorer ran.

**Reads from:**

- `kg.cosine_to(query_emb, nid)` — `graph.KGSnapshot.cosine_to()`, which does `np.dot(a, qvec) / (norm(a) * norm(qvec))` over the node's pre-loaded `emb` array.
- `kg.node_text(nid, 512)` — for the cross-encoder path only; assembles node text up to 512 chars.
- `config.JURY_SCORER` / `config.JURY_SCORER_MODEL` / `config.JURY_SCORE_FLOOR`.

**Does NOT read or write any DB table** — it operates purely on the in-memory `KGSnapshot` and returns a plain Python dict.

---

## Code walkthrough

### Module-level state and the double-checked lock

```python
_reranker = None
_kind = None
_lock = threading.Lock()
```

Three module globals. `_reranker` holds the loaded `FlagReranker` instance (or `None` for the cosine path). `_kind` is `"cross-encoder"` or `"cosine"` and is the signal that initialization is complete. `_lock` is a standard `threading.Lock` used for the classic double-checked locking pattern — the check `if _kind is not None: return` appears both outside and inside the lock, so concurrent callers at startup don't each try to load the model.

### `_try_load_reranker()` — lazy, once-only scorer initialization

```python
def _try_load_reranker():
    global _reranker, _kind
    if _kind is not None:
        return
    with _lock:
        if _kind is not None:
            return
        if config.JURY_SCORER == "cross-encoder":
            try:
                from FlagEmbedding import FlagReranker
                _reranker = FlagReranker(config.JURY_SCORER_MODEL, use_fp16=False)
                _kind = "cross-encoder"
                return
            except Exception as e:
                print(f"[score] cross-encoder unavailable ({type(e).__name__}); "
                      f"using EmbeddingGemma cosine (deterministic)", flush=True)
        _kind = "cosine"
```

Called at the top of every public function. The outer `if _kind is not None` is the fast no-lock path (covers every call after the first). The inner check inside the lock handles the race where two threads both passed the outer check simultaneously.

When `config.JURY_SCORER == "cross-encoder"` (env `JURY_SCORER`), it attempts to import `FlagEmbedding.FlagReranker` and load `config.JURY_SCORER_MODEL` (default: `BAAI/bge-reranker-v2-m3`, a cached HuggingFace model). `use_fp16=False` avoids precision surprises on Apple MPS. If the import fails for any reason — library not installed, model not cached, CUDA/MPS error — the exception is caught, logged, and `_kind` is set to `"cosine"` (the default). This means the cosine path is always guaranteed to activate; the cross-encoder is purely opt-in.

When `config.JURY_SCORER` is anything other than `"cross-encoder"` (including the default `"cosine"`), the function skips the FlagEmbedding block entirely and directly sets `_kind = "cosine"`.

**Why `use_fp16=False`:** The sentence-transformers `CrossEncoder` head on `bge-reranker-v2-m3` was measured to produce ~0 score separation on the project's real data, making it useless as a gate. The `FlagEmbedding.FlagReranker` wrapper gives usable `[0, 1]` normalized scores. `use_fp16=False` keeps computation in full precision to avoid rounding artifacts on MPS.

### `scorer_kind()` — public scorer identity

```python
def scorer_kind():
    _try_load_reranker()
    return _kind
```

Returns the string `"cosine"` or `"cross-encoder"`. Consumed by `investigate_all.py` to populate the `"score"` SSE stage card detail (`"scorer": score.scorer_kind()`), surfacing the scorer identity to the frontend timeline.

### `score_nodes(query, query_emb, node_ids, kg)` — the main entry point

```python
def score_nodes(query, query_emb, node_ids, kg):
    _try_load_reranker()
    if not node_ids:
        return {}
    if _kind == "cross-encoder":
        pairs = [(query, kg.node_text(nid, 512)) for nid in node_ids]
        try:
            raw = _reranker.compute_score(pairs, normalize=True)
            raw = np.asarray(raw, dtype="float32").reshape(-1)
            return {nid: round(float(s), 4) for nid, s in zip(node_ids, raw)}
        except Exception as e:
            print(f"[score] reranker.compute_score failed ({e}); cosine fallback", flush=True)
    # cosine (default)
    return {nid: round(max(0.0, kg.cosine_to(query_emb, nid)), 4) for nid in node_ids}
```

**Parameters:**
- `query`: the raw query string (used by the cross-encoder path to form `(query, node_text)` pairs; ignored by cosine).
- `query_emb`: the 768-d numpy array embedded ONCE upstream by `scope.py`. The docstring is explicit: "reused so every node is scored against the SAME query vector → no per-call drift." If this were re-embedded inside this function, floating-point non-determinism across batches would introduce drift.
- `node_ids`: list of candidate node identifiers from the PPR recall pool.
- `kg`: a `KGSnapshot` instance with `cosine_to()` and `node_text()` methods.

**Empty guard:** returns `{}` immediately if `node_ids` is empty, avoiding unnecessary lock acquisition or numpy calls.

**Cross-encoder path (opt-in, `JURY_SCORER="cross-encoder"`):**
Builds a list of `(query_string, node_text_up_to_512_chars)` pairs. Calls `_reranker.compute_score(pairs, normalize=True)` to get a `[0, 1]` float per pair. Coerces to `float32` ndarray and reshapes to 1-D (handles both scalar and list return shapes from FlagReranker). Zips back to a `{nid: float}` dict, each value rounded to 4 decimal places. If `compute_score` raises for any reason, falls through to the cosine path with a printed warning — meaning the cross-encoder has a cosine safety net even after a successful load.

**Cosine path (default):**
```python
{nid: round(max(0.0, kg.cosine_to(query_emb, nid)), 4) for nid in node_ids}
```
Pure dict comprehension. `kg.cosine_to(query_emb, nid)` computes `np.dot(a, qvec) / (norm(a) * norm(qvec))` over the node's stored embedding array. `max(0.0, ...)` clamps negative cosines to zero (they indicate semantic opposition, not relevance, and the gate floor is 0.45 — a negative would always fail regardless). Each score is rounded to 4 decimal places for stable hashing and logging.

**What the cosine is computed over:** the node's stored `emb` vector, loaded from `atmos_kg` into the `KGSnapshot` at investigation start. For signal nodes this is the EmbeddingGemma-308M embedding of either the signal's `normalized_text` (narrative T/H routes) or its enriched `embed_text` (structured S routes, templated from `structured_fields`). For entity nodes it is the entity's canonical embedding. All vectors live in the same shared 768-d space — the same model instance embedded both the query (at scope time) and every node (at write-path time) — so cosines are meaningful across integrations.

**Measured separation on real data** (from the module docstring and `config.py`):
- Relevant checkout-incident nodes: cosine `0.55–0.68`
- Unrelated nodes: cosine `~0.28`
- `JURY_SCORE_FLOOR = 0.45` sits on the spec's `<0.45 = unrelated` line

---

## Data in → Data out

**Inputs:**

| Parameter | Type | Source |
|---|---|---|
| `query` | `str` | The investigation question from the user |
| `query_emb` | `np.ndarray` shape `(768,)` | Embedded once by `scope.py` using EmbeddingGemma-308M with `"Classification"` prompt |
| `node_ids` | `list[str]` | PPR-recalled candidate pool from `ppr.ppr_recall()` |
| `kg` | `graph.KGSnapshot` | In-memory snapshot of `atmos_kg` loaded at investigation start; provides `cosine_to()` and `node_text()` |

**Config consumed (all env-overridable):**

| Knob | Default | Role |
|---|---|---|
| `JURY_SCORER` | `"cosine"` | Selects the scorer; `"cross-encoder"` activates FlagReranker |
| `JURY_SCORER_MODEL` | `"BAAI/bge-reranker-v2-m3"` | Model path for the cross-encoder (cached) |
| `JURY_SCORE_FLOOR` | `0.45` | The floor used downstream by the pre-filter and reduce gate |

**Output:**

```python
{node_id: float}   # relevance score in [0.0, 1.0], rounded to 4 decimal places
                   # absent node_ids (no embedding, node not found) → 0.0 via max() clamp
```

The dict is consumed simultaneously by:
1. The pre-filter: `[nid for nid in node_ids if ml.get(nid, 0.0) >= 0.45]`
2. The fused ranker: `ml.get(nid, 0.0) + 0.35 × (ppr / ppr_max) + 0.10 × time_decay`
3. `reduce.py` gate: `ml_score >= JURY_SCORE_FLOOR` as one of three required conditions

---

## The moat

**Lock 0 — the reproducible gate.** The module docstring names the central design choice explicitly: "the float we threshold on is a MEASUREMENT, not an LLM's opinion." An LLM asked for a relevance score returns 0.83, then 0.71, then 0.40 for the same node across calls. A cosine over stored vectors is pure NumPy — it returns the identical float for the same node on every run, on every machine that loaded the same model. This is the foundation of the investigation's run-to-run stability: the set of nodes that pass the pre-filter floor is deterministic, so the jury sees the same candidates in the same ranked order every time the same query runs on the same KG state.

**Provably loss-free pre-filtering.** The `reduce.py` gate REQUIRES `ml_score >= JURY_SCORE_FLOOR` as a necessary (not sufficient) condition for survival. A node below the floor mathematically cannot survive the reduce pass regardless of what the jury says. Therefore scoring the whole pool cheaply and excluding sub-floor nodes from the jury is not an approximation — it produces the identical survivor set while eliminating a measured 30–50% of Mistral ministral-3b calls. This is the cost principle made concrete: cheap ML screening on the bulk (free NumPy) gates expensive LLM inference (paid API calls).

**One shared vector space = cross-integration relevance for free.** The query and every KG node were embedded by the same EmbeddingGemma-308M instance with the same `"Classification"` prompt. A Jira issue about a checkout bug and a Stripe failed charge both mentioning `v2.2.1` sit close to a "why are checkouts dropping?" query vector because the geometry reflects semantic proximity, not tool membership. No integration-specific similarity model or per-tool relevance heuristic is needed. The cross-integration linking emerges from the shared space.

**Cascade ordering.** Because the fused score uses `ml.get(nid, 0.0)` as its dominant term, the banded cascade (Phase 2) meets the semantically strongest candidates first. When the early-stop fires (a chunk adds fewer than `JURY_CASCADE_MIN_NEW` new survivors), the tail it skips is composed almost entirely of nodes the cosine scorer already identified as weak. This makes the early-stop empirically safe rather than speculative.

**Graceful cross-encoder degradation.** The sentence-transformers `CrossEncoder` head was measured to give ~0 score separation on the project's real data (noted in the module docstring). Rather than silently shipping broken scoring, the module uses the FlagEmbedding wrapper for the cross-encoder path and falls back to cosine at two independent points: once if the import fails, and once if `compute_score` raises at runtime. The default is the proven path; the upgrade path requires explicit opt-in.

**Known limitation.** The cosine floor of 0.45 is calibrated to the EmbeddingGemma cosine range (relevant ~0.55–0.68, unrelated ~0.28). If `JURY_SCORER` is switched to a true cross-encoder with a `[0, 1]` normalized output, the floor must be recalibrated — the config comment notes "Raise toward 0.6+ only if you switch to a true [0,1] cross-encoder." No such recalibration is automatic.

---

## Website angle

- **"Every answer starts with a measurement, not a guess."** Before any LLM reads a single record, a deterministic ML scorer assigns each candidate a reproducible relevance float using the same vector space that indexes all 18 integrations. The gate is a number, not an opinion — so the same question on the same data always surfaces the same evidence.

- **"Cut LLM costs 30–50% without losing a single finding."** Because the ML score is a necessary condition for survival, any node below the floor provably cannot pass the downstream jury gate. Atmos screens out those nodes for free — pure NumPy, no API calls — then sends only the viable candidates to the jury. The survivor set is mathematically identical; the API spend is not.

- **"Cross-tool relevance from geometry, not rules."** A Stripe failed charge and a GitHub commit both scored 0.63 against a checkout-incident query — not because a rule said "these tools are related," but because they share a 768-dimensional neighborhood with the query. The same scorer handles all 18 integrations without a line of per-integration code.
