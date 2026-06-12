# tools.py — pure graph toolbox the reasoner calls instead of an LLM

**`brain/read/tools.py`** · subsystem: Read Path — R8/R10 reasoning + detective enrichment · ~197 lines · system python3 (read-path subprocess, `python3 -m brain.read.investigate_all`)

---

## What it is

`tools.py` is the grounded, model-free toolbox that the R8 reasoner and detective dossier builder use to operate on the in-memory knowledge graph without ever calling a language model. It exposes seven pure functions — `timeline`, `find_path`, `compare`, `expand_node`, `explore_topic`, `search_integration`, `integration_overview`, `search_facts`, `neighbors`, and `rank_relevant` — that expose graph structure and chronological ordering to reasoning stages that must connect dots and propose hypotheses. Every operation is read-only over the KG loaded in memory; no bytes are written to any DB.

The module is the bridge between the opaque graph data structure (`brain/read/graph.py`) and the LLM-driven synthesis stages: the reasoner can ask "what came first?", "is there a path between these two nodes?", or "what do these two records have in common?" by calling cheap local code rather than an expensive hosted LLM call.

---

## Where it sits

**Called by:**
- `brain/read/detective.py` — imports `tools` directly; calls `tools.timeline` to build the chronological evidence pack, `tools.find_path` to construct multi-hop graph chains (deploy → version entity → failure signal) fed to the R10 synthesis dossier.
- `brain/read/hypothesize.py` and the R8.5 evidence agent — can call `explore_topic` / `rank_relevant` to re-seed from meaning when normal graph traversal finds no path.
- The `__main__` harness at the bottom of the file itself runs a full mini-pipeline (scope → PPR recall → jury → reduce) and calls `timeline` + `find_path` on the survivors for end-to-end smoke-testing.

**Calls into:**
- `brain/read/graph.py` (`KnowledgeGraph` object) — every function receives `kg` and calls `kg.is_signal`, `kg.signal_timestamp`, `kg.signals`, `kg.facts`, `kg.label`, `kg.get`, `kg.neighbors`, `kg.topk_entities`, `kg.topk_signals`, `kg.signals_for_integration`, `kg.g` (the underlying NetworkX directed graph).
- `brain/read/ppr.py` — `ppr_mod.run_ppr(kg, seeds, k)` runs Personalized PageRank from a seed dict over the KG; called by `explore_topic` and `rank_relevant`.
- `brain/read/graph.py:edge_trust` — imported inside `find_path` to select the best-trust edge when multiple edges link the same pair of nodes.
- `brain.embedder` — `embedder.embed([query])` runs EmbeddingGemma-308M (MPS-accelerated, 768-d) to get a query vector for semantic search in `explore_topic` and `search_facts`.
- `brain.config` — `config.AGENT_SEARCH_K` (default `10`) caps results per `search_integration` call.

**No DB I/O.** All graph data is already loaded into the in-memory `KnowledgeGraph` object before any of these functions run. No ArcadeDB queries are issued here.

---

## Code walkthrough

### Module docstring (lines 1–18)

The module opens with a precise capability inventory per function, ending with the design invariant that causality is **never asserted** here. The tools expose grounded structure and timing; a separate stage forms the hypothesis; a separate gate (DeBERTa-NLI) checks it before the answer ships.

---

### `timeline(kg, node_ids, limit=40)` — lines 23–39

```python
def timeline(kg, node_ids, limit=40):
    rows = []
    seen = set()
    for nid in node_ids:
        if nid in seen or not kg.is_signal(nid):
            continue
        seen.add(nid)
        ts = kg.signal_timestamp(nid)
        if ts is None:
            continue
        s = kg.signals.get(nid, {})
        rows.append({"id": nid, "ts": ts, "iso": ts.isoformat(),
                     "integration": s.get("integration"), "stream": s.get("stream"),
                     "label": kg.label(nid)})
    rows.sort(key=lambda r: r["ts"])
    return rows[:limit]
```

Filters `node_ids` to signals only (entities and topics carry no event clock), deduplicates by seen-set, and retrieves each signal's real event time via `kg.signal_timestamp`. That method (in `graph.py`) parses the timestamp at query time from `structured_fields` — it is never stored as a separate column in the KG, honoring the design principle that event timestamps are derived, not stored (95.6% coverage across all 18 integrations per CLAUDE.md §0d). Rows without a parseable timestamp are silently dropped, not errored. The surviving rows are sorted ascending by `datetime` object (not string, so timezone-aware comparison is correct), then capped at `limit` (default 40, overridden to `limit+20` by `detective.build_chronological_timeline` to give the caller slack). Return shape: list of `{id, ts (datetime), iso (str), integration, stream, label}`.

---

### `find_path(kg, a, b, max_hops=6)` — lines 42–66

```python
def find_path(kg, a, b, max_hops=6):
    import networkx as nx
    G = kg.g
    ...
    path = nx.shortest_path(G, a, b, weight="cost")
```

Runs `networkx.shortest_path` with `weight="cost"` over the full KG directed graph. "Cost" is the inverse of trust: edges with higher trust (e.g. `REFERENCES` = 1.0, `SHARED_ENTITY` = 0.9) have lower traversal cost and are preferred. This means the shortest path through the graph favors hard evidence links over weak inferred ones — a path via `SHARED_ENTITY` (both signals mention `v2.2.1`) beats a path via `TEMPORAL_NEAR` (they happened around the same time).

After finding the raw path, the function iterates each consecutive pair `(u, v)` and selects the **best-trust edge** between them (there can be multiple parallel edges of different types), using `edge_trust()` from `graph.py`:

```python
EDGE_TRUST = {
    "REFERENCES": 1.0, "SHARED_ENTITY": 0.9, "REL_": 0.8, "MENTIONS": 0.7,
    "SIMILAR_TO": 0.5, "TEMPORAL_NEAR": 0.4,
    "HAS_TOPIC": 0.3, "ENTITY_TOPIC": 0.3, "SUBTOPIC_OF": 0.2,
}
```

Each hop is returned with its `edge_type` and `evidence_span` (the exact text quoted from the source signal that grounds the edge). A path exceeding `max_hops=6` is discarded (returns `None`) to prevent spurious long chains. Return shape: `{path: [node_ids], hops: [{from, from_label, edge, evidence_span, to, to_label}], length: int}` or `None`.

---

### `compare(kg, a, b)` — lines 69–76

```python
def compare(kg, a, b):
    na = {nbr for nbr, _ in kg.neighbors(a)}
    nb = {nbr for nbr, _ in kg.neighbors(b)}
    shared = na & nb
    return [{"id": s, "label": kg.label(s), "type": kg.node_type(s),
             "entity_type": (kg.get(s) or {}).get("entity_type")}
            for s in shared]
```

Set-intersection of the one-hop neighbor sets of nodes `a` and `b`. The shared nodes are the entities, topics, or signals that both records connect to — the "common ground" between two apparently different incidents. For example, if a Stripe failed charge and a GitHub commit both have a neighbor entity `v2.2.1`, `compare` surfaces that entity. No embedding math; pure adjacency set intersection. Return shape: list of `{id, label, type, entity_type}`.

---

### `expand_node(kg, nid)` — lines 79–99

Progressive-disclosure detail fetch for a single node. Branches on node type:

- **Signal nodes:** returns `integration`, `stream`, the first 1200 chars of `normalized_text`, up to 20 flat (non-nested) key-value pairs from `structured_fields`, and the ISO timestamp from `kg.signal_timestamp`.
- **Entity nodes:** returns `entity_type` and `source_count` (how many signals resolved to this entity, a proxy for its importance).
- **All nodes:** up to 12 facts formatted as `"predicate value"` strings from `kg.facts`.

```python
out["structured_fields"] = {k: v for k, v in list(sf.items())[:20]
                            if not isinstance(v, (dict, list))}
```

Nested objects and arrays are intentionally stripped from the structured_fields slice — only scalar values are returned, preventing the response from ballooning with nested payloads. Text is hard-capped at 1200 chars. The reasoner calls this on-demand (progressive disclosure) rather than bulk-loading all signal text upfront.

---

### `search_integration(kg, query, integration, k=None)` — lines 102–109

Restricts semantic search to a single integration's signals. Resolves the integration name to its node set via `kg.signals_for_integration(ix)` (lowercased slug match), then delegates to `explore_topic` with that `restrict` set. Falls back to empty list if the integration has no signals. The `k` parameter defaults to `config.AGENT_SEARCH_K` (default 10). Used by the R8.5 evidence agent when a query is explicitly scoped to one tool (e.g. "in stripe, what happened?").

---

### `integration_overview(kg, integration, scope_signals=None)` — lines 112–127

Counts signals per stream for one integration, optionally intersected with a `scope_signals` set (the frontier from the current investigation). Uses `collections.Counter` over the `stream` field of each signal node. Returns:

```python
{
    "integration": ix,
    "total_signals": len(all_sigs),
    "scoped_signals": len(scoped),
    "top_streams": [{"stream": s, "count": c} for s, c in streams.most_common(8)],
}
```

The `scoped_signals` count gives the reasoner a quick answer to "how much of stripe's data is in scope for this investigation?" without iterating the full KG.

---

### `search_facts(kg, query, k=12)` — lines 130–143

Semantic entity search: embeds `query` with EmbeddingGemma, calls `kg.topk_entities(qv, k=k)` to get the top-k entity nodes by cosine similarity, then enriches each with up to 4 facts. Returns `{id, label, score (4dp), entity_type, facts: [str]}`. Used when the reasoner wants to find entities by meaning rather than by traversal (e.g. "what entity is associated with the promo validation error?").

---

### `explore_topic(kg, query, k=20, restrict=None)` — lines 146–157

The "disconnected-evidence escape hatch" described in the module docstring. Two-step:

1. **Dual seed:** embed `query`, then run both `kg.topk_entities` and `kg.topk_signals` to get the `k` nearest entities and `k` nearest signals by cosine. Merge into a `seeds` dict, taking the max cosine when a node appears in both lists (`max(seeds.get(nid, 0.0), max(0.0, c))`).
2. **PPR from seeds:** pass the seed dict to `ppr_mod.run_ppr(kg, seeds, k)`. PPR propagates relevance through the graph from the semantic entry points, surfacing strongly-connected neighbors even if they have no direct cosine similarity to the query.

The `restrict` set (used by `search_integration`) caps which signals can appear in step 1's topk_signals scan. Return: list of `{id, label, score (4dp), type}` ranked by PPR score. This function is the bridge between embedding space and graph structure — it re-enters the graph at semantically relevant nodes and then lets the topology do the rest.

---

### `neighbors(kg, nid, edge_type=None, limit=20)` — lines 160–168

Direct neighbor lookup with optional edge-type filter. `edge_type` can be a string or a list of strings (coerced to a list). Returns up to `limit` neighbors as `{id, label, edge, type}`. Early-exits as soon as `limit` is reached; never fully iterates the adjacency list beyond that point.

---

### `rank_relevant(kg, seeds, top_n=50)` — lines 171–172

One-liner: thin wrapper around `ppr_mod.run_ppr(kg, seeds, top_n)`. Lets callers pass a pre-built seed dict (e.g. from a previous jury stage) and get back PPR-ranked nodes without importing `ppr` directly.

---

### `__main__` harness (lines 175–197)

A full end-to-end smoke test that loads the live `atmos_kg`, runs the RJR pipeline on "why are checkouts dropping?", and then exercises `timeline` (prints the 12 oldest survivors) and `find_path` (prints the hop chain between the two highest-scored survivors). This is a developer diagnostic: it proves the tools work on real data and lets engineers inspect the evidence chain the reasoner would receive.

---

## Data in → Data out

| Direction | Data |
|---|---|
| **In — `kg` object** | In-memory `KnowledgeGraph`: `kg.g` (NetworkX DiGraph with `cost` edge weights), `kg.signals` dict (nid → signal row from `signal_clean`), `kg.facts` dict (nid → list of fact dicts), `kg.topk_entities/topk_signals` (cosine-indexed lookups over 768-d EmbeddingGemma vectors) |
| **In — `node_ids`** | Lists or sets of KG node IDs (string RIDs from ArcadeDB), typically the survivor set from the reduce stage or the bound subgraph from PCST |
| **In — `query` / `hint`** | Raw natural-language string; embedded on-demand by EmbeddingGemma for semantic functions |
| **Out — `timeline`** | `list[{id, ts, iso, integration, stream, label}]` oldest→newest, capped at `limit` |
| **Out — `find_path`** | `{path: [ids], hops: [{from, from_label, edge, evidence_span, to, to_label}], length}` or `None` |
| **Out — `compare`** | `list[{id, label, type, entity_type}]` — shared neighbors |
| **Out — `expand_node`** | `{id, type, label, facts, integration?, stream?, text?, structured_fields?, timestamp?}` |
| **Out — `explore_topic` / `search_integration`** | `list[{id, label, score, type}]` PPR-ranked |
| **Out — `search_facts`** | `list[{id, label, score, entity_type, facts}]` entity-cosine-ranked |
| **Out — `integration_overview`** | `{integration, total_signals, scoped_signals, top_streams}` |
| **Out — `neighbors`** | `list[{id, label, edge, type}]` up to `limit` |
| **Out — `rank_relevant`** | PPR ranked list from `ppr_mod.run_ppr` |

No ArcadeDB queries. No LLM calls. No writes of any kind.

---

## The moat

**No LLM inside any tool call.** Every function here is pure graph math or embedding cosine — the most expensive single operation is one EmbeddingGemma forward pass (768-d, ~10ms on MPS). A competing system that puts an LLM inside its "find path" or "get timeline" primitives would pay ~$0.01–0.10 per tool call at scale; this system pays near zero. When an investigation calls `explore_topic` four times to re-seed from different angles, that is four embedding lookups + four PPR traversals — microseconds of local compute.

**Grounding is structural, not linguistic.** `find_path` returns `evidence_span` — the exact text fragment from the original signal that established the edge. When the synthesis LLM writes "the v2.2.1 deploy is connected to the Stripe failures via a shared entity", it is citing a hop whose `evidence_span` is a literal quote from a GitHub commit message or a Jira issue body. The path is not inferred by the LLM from general knowledge; it is read from a verified edge in the KG. This is the difference between a hallucinated causal chain and an auditable one.

**Trust hierarchy prevents garbage paths.** `find_path` does not just return the shortest path; it returns the path that maximizes edge trust (`REFERENCES=1.0 > SHARED_ENTITY=0.9 > REL_=0.8 > MENTIONS=0.7 > SIMILAR_TO=0.5 > TEMPORAL_NEAR=0.4 > navigational 0.2–0.3`). A path through two `REFERENCES` edges (literal text citations) is cheaper than a path through `TEMPORAL_NEAR` (proximity only). This means the reasoner always sees the most-grounded route the graph can offer, not just the topologically shortest.

**`explore_topic` is the cross-integration escape hatch.** When two incidents are related but have no direct KG edge (because the write path has not yet materialized a `SIMILAR_TO` or `TEMPORAL_NEAR` edge for them), a pure graph traversal would miss the connection. `explore_topic` re-seeds from embedding space: it finds semantically close nodes (regardless of integration) and then PPR-propagates through the graph from those seeds. A Mixpanel event and a Stripe charge that both use the word "promo" will both land near the same embedding cluster and end up in each other's PPR neighborhood even if no explicit edge links them — delivering cross-tool evidence without hallucinating a connection.

**Deterministic, reproducible.** `timeline` sorts by Python `datetime` objects (not strings). `find_path` uses deterministic Dijkstra (NetworkX `shortest_path` with fixed weights). `compare` uses set intersection. `explore_topic`'s only non-deterministic element is EmbeddingGemma, which is deterministic on fixed weights. No sampling, no randomness. The reasoner that calls these tools gets the same answer every time on the same KG — contributing to the system-wide run-to-run determinism goal.

**Progressive disclosure keeps context windows lean.** `expand_node` returns at most 1200 chars of text, 20 scalar fields, and 12 facts. The reasoner calls it only when it decides it needs detail on a specific node — not as a bulk dump. A naive system would pre-load all 2,182 signal texts into the LLM context; this system lets the LLM pull exactly the records it decides matter, in the order it decides to look at them, spending tokens only on the evidence it actually uses.

**The `max_hops=6` cap in `find_path` prevents fabrication through long chains.** A 10-hop path through loosely-connected nodes could make anything "connected" to anything else. The 6-hop ceiling keeps the graph chains the synthesizer sees short enough to be auditable and long enough to span a real deploy→error→impact story (typically 2–4 hops).

---

## Website angle

- **"Every answer traces the evidence chain."** When Atmos tells you "the v2.2.1 deploy is tied to checkout failures", it is showing you the literal hop-by-hop path through your data — GitHub commit → shared entity `v2.2.1` → Stripe failed charge — each hop grounded by a quoted text span from your actual records. Not a language model's best guess. An auditable graph chain.

- **"Reasons across 18 tools for the cost of a search query."** The timeline, path-finding, and semantic re-seeding that power every root-cause answer run entirely on local graph math and a single 308M-parameter embedding model. No LLM is called inside any of these primitives. An investigation that traverses hundreds of nodes and produces a cited case file consumes the same compute as a few local similarity lookups.

- **"Cross-tool connections without rules."** `explore_topic` seeds from meaning, not integration boundaries — a Mixpanel promo event and a Stripe failed charge can surface as neighbors in the same investigation even if they share no explicit KG edge, because they live near the same point in embedding space and PPR propagates relevance through the graph from both. No integration-specific rules, no hardcoded joins.
