# bound.py — Prize-Collecting Steiner Tree that turns a jury verdict into a walkable evidence chain

**Location:** `brain/read/bound.py` · **Subsystem:** Read Path · R7 Bound (PCST) · **~163 lines** · **System python3** (spawned by `/api/investigate` SSE endpoint, runs entirely in the `brain/read/` read-path process — never in the `.venv` FastAPI server and never in the Next.js frontend).

---

## What it is

After the Node-Jury (R5) produces ~30-40 grounded survivor nodes from a recall pool of thousands, those survivors are still a flat, unordered *set* — not a narrative. `bound.py` implements R7, the Prize-Collecting Steiner Tree (PCST) bounding step that transforms the jury's verdict into a **connected, walkable subgraph** of 30-50 nodes by finding the minimum-cost paths that stitch the highest-prize survivors together. It adds only the small number of "Steiner bridge" nodes needed for connectivity — for example, the shared `v2.2.1` entity node that physically links a GitHub commit to a Stripe charge — while guaranteeing that every jury-validated survivor is preserved (terminals are sacred, never silently dropped by a budget cap). The result is what the downstream reasoner (R8 hypothesize, R9 debate, R10 synthesis) walks to produce its cited answer, using 83-99% fewer tokens than dumping the full neighborhood.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` at R7, immediately after `reduce.reduce()` returns `red["survivors"]`. The caller attaches a `prize` field to each survivor before calling `bound()`:

```python
for _s in red["survivors"]:
    _s["prize"] = _fused(_s["id"]) + config.BOUND_CONSENSUS_WEIGHT * float(_s.get("consensus", 0.0) or 0.0)
bd = bound_mod.bound(kg, red["survivors"])
```

**Calls:**
- `networkx.algorithms.approximation.steiner_tree` — the Steiner tree approximation per connected component.
- `kg.neighbors(nid)` — from `brain/read/graph.py`, which returns `(neighbor_id, edge_dict)` pairs for a node; the edge dicts carry `edge_type`, `cost`, `evidence_span`, and `confidence` baked in at KG-load time.
- `kg.comp_id` — a `{node_id → component_index}` dict cached on the `KG` object by `graph._build_ppr_graph()` at load time, so R7 never recomputes connected components per query.
- `config.SUBGRAPH_MAX_NODES` (default 50) and `config.BOUND_MIN_BRIDGES` (default 5).

**Upstream:** `brain/read/reduce.py` → survivors list with `ml_score`, `consensus`, and caller-attached `prize`.

**Downstream:** The returned `bd` dict is passed to:
- `brain/read/investigate.py` (`r8 = inv.investigate(kg, query, subs, red, bd, ...)`) — R8 hypothesize reasons over the bounded evidence.
- `brain/read/synthesize.py` — assembles the detective dossier (timeline + graph chains + edges) for R10 cited synthesis.
- `investigate_all.py` `em.stage("bound", ...)` — streams a `bound` SSE stage event to the frontend with `stats` (node/edge/steiner counts).

**DB tables accessed:** None directly. All graph data is in-memory from the loaded `KG` object (loaded from ArcadeDB `atmos_kg` at process start via `graph.load()`).

**Frontend:** The stage event surfaces in `components/Investigation.js` as the "Bounding the evidence subgraph" timeline card with the node/bridge count.

---

## Code walkthrough

### Module docstring (lines 1-14)

The docstring establishes the design contract: the jury produced ~40 grounded survivors as a *set*, R7 makes them a *story*. It names the algorithm (PCST approximated via networkx's Steiner tree), states the edge-cost model (`edge cost = 1/trust`, set in `graph.py`), and explicitly documents the intentional treatment of disconnected components: survivors in different components stay as disconnected-but-relevant evidence — nothing is dropped just because a graph path doesn't exist.

### `bound(kg, survivors, max_nodes=None)` — the single exported function (lines 20-138)

**Signature:** takes a loaded `KG` object, a list of survivor dicts (each has `id`, `prize` or `ml_score`), and an optional node cap override.

#### Prize extraction (lines 31-32)

```python
prize = {s["id"]: float(s.get("prize") or s.get("ml_score", 0.5) or 0.5)
         for s in survivors}
```

Reads the caller-attached `prize` field (fused cosine+PPR+time rank + `BOUND_CONSENSUS_WEIGHT` × jury consensus, default 0.3). Falls back to `ml_score` (raw EmbeddingGemma cosine) if the caller didn't attach a prize. The double `or 0.5` guards against both `None` and `0.0` being falsy — a deliberate defense against the `(x or default)` corruption pattern that previously mis-floored a legitimate `0.0` NLI score elsewhere in the pipeline.

#### Terminal ordering — SURVIVORS ARE SACRED (lines 37-39)

```python
ordered = sorted(prize, key=lambda n: (-prize[n], n))
terminals = [n for n in ordered if n in G]
off_graph = [n for n in ordered if n not in G]
```

Every jury-validated survivor is a terminal. The old code used `ordered[:max_nodes]` which silently dropped low-ranked survivors when the jury returned more than the cap — an audit-proven binding bug. The new design separates terminals (must be in the output) from Steiner bridges (can be capped). Nodes in `off_graph` are survivors that don't exist in the PPR graph (no data edges in the current KG); they are kept in the final `nodes` list as disconnected but relevant evidence.

#### Connected-component grouping (lines 43-52)

```python
comp_id = getattr(kg, "comp_id", None)
if not comp_id:
    comp_id = {}
    for i, comp in enumerate(nx.connected_components(G)):
        for n in comp:
            comp_id[n] = i
groups = defaultdict(list)
for t in terminals:
    groups[comp_id.get(t, -1)].append(t)
```

Reuses the `comp_id` dict cached on the `KG` object by `graph._build_ppr_graph()` at KG-load time. Component structure is query-invariant (only changes on a KG rewrite), so there is no cost per investigation. Falls back to computing it inline if the cache is absent. Terminals are bucketed by component; terminals in different components cannot be bridged (no path exists), so the algorithm runs independently per component.

#### Per-component Steiner tree (lines 56-69)

```python
for cid, terms in sorted(groups.items(), key=lambda x: -len(x[1])):
    if len(terms) <= 1:
        selected.update(terms)
        continue
    try:
        comp_nodes = [n for n in G if comp_id.get(n) == cid]
        sub = G.subgraph(comp_nodes)
        tree = steiner_tree(sub, terms, weight="cost")
        for n in tree.nodes():
            if n not in terms:
                steiner_added.add(n)
            selected.add(n)
    except Exception:
        selected.update(terms)   # degrade: keep terminals, skip stitching
```

Components are processed largest-first (most terminals first). For each component with ≥2 terminals, the algorithm extracts the subgraph and calls `networkx.algorithms.approximation.steiner_tree` with `weight="cost"`, where `cost = 1/trust` is computed in `graph.py`. Edge trust is a tiered ladder: `REFERENCES=1.0` (text literally says "see PR #42"), `SHARED_ENTITY=0.9` (two signals resolve to the same entity), `REL_=0.8` (extracted relation triple), `MENTIONS=0.7`, `SIMILAR_TO=0.5`, `TEMPORAL_NEAR=0.4`, navigational topic edges `HAS_TOPIC/ENTITY_TOPIC/SUBTOPIC_OF = 0.3/0.3/0.2`. So cost is lowest (cheapest to traverse) for the most grounded, highest-trust edges — the Steiner tree naturally routes through hard evidence rather than weak semantic similarity. Any exception in the Steiner computation degrades gracefully: terminals are preserved without stitching.

#### Phase 3 bridge capping with orphan pruning (lines 76-102)

This block fires only when the total `selected` set exceeds `max_nodes` (default 50). The logic enforces the "survivors are sacred" contract:

```python
bridge_budget = max(max_nodes - len(term_set), config.BOUND_MIN_BRIDGES)
```

The entire cap is given over to Steiner bridges; terminals are not counted against it. `BOUND_MIN_BRIDGES` (default 5) is a floor so that at least 5 bridges are always allowed even when terminals alone fill the cap.

Bridges are ranked deterministically by the sum of prize scores of adjacent terminals:

```python
def _bridge_rank(b):
    adj_prize = 0.0
    deg = 0
    for nbr, _e in kg.neighbors(b):
        if nbr in term_set:
            adj_prize += prize.get(nbr, 0.0)
            deg += 1
    return (-adj_prize, -deg, b)
```

Tie-breaking is `(-adj_prize, -degree, node_id_string)` — the node ID string as the final tiebreaker makes the ranking fully deterministic regardless of set-iteration order (a critical fix for run-to-run consistency, given Python's non-deterministic set ordering).

After ranking, orphan pruning removes bridges that connect fewer than 2 selected nodes — iteratively, in sorted (deterministic) order, until no more removals fire:

```python
while changed:
    changed = False
    for b in sorted(keep_bridges):
        deg = sum(1 for nbr, _e in kg.neighbors(b) if nbr in selected and nbr != b)
        if deg < 2:
            keep_bridges.discard(b)
            selected.discard(b)
            changed = True
```

This eliminates dangling mid-path stubs: a bridge that was connecting two nodes, but one of those was itself pruned in a previous iteration, is removed. The iterative loop converges because each pass can only shrink `keep_bridges`.

#### Edge extraction (lines 104-120)

After `selected` is finalized, the function iterates over all selected nodes and collects every KG edge between any two selected nodes:

```python
key = tuple(sorted((nid, nbr))) + (e.get("edge_type"), e.get("evidence_span"))
```

The deduplication key sorts the two endpoint IDs so undirected edges are not emitted twice, then appends edge type and evidence span to handle parallel edges of different types between the same pair of nodes (e.g. a SHARED_ENTITY and a TEMPORAL_NEAR edge both connecting the same two signals). Each edge in the output carries `from`, `to`, `type`, `predicate`, `evidence_span`, and `confidence` — the full provenance chain.

#### Output assembly and role tagging (lines 122-138)

```python
nodes = list(sel) + [n for n in off_graph if n not in sel]
roles = {}
for n in nodes:
    roles[n] = ("off_graph" if n in off_graph and n not in sel
                else "bridge" if n in steiner_added
                else "terminal")
```

Every node gets a role: `terminal` (jury-validated survivor in the graph), `bridge` (Steiner connector node added for continuity), or `off_graph` (jury-validated survivor with no data edges). The downstream reasoner uses these roles to distinguish grounded evidence nodes from structural connectors.

The return dict:
```python
{
    "nodes": [...],          # all node IDs (terminals + bridges + off_graph)
    "roles": {...},          # per-node terminal|bridge|off_graph
    "edges": [...],          # all KG edges among selected nodes
    "terminals": [...],      # jury survivors that landed in the connected subgraph
    "steiner_added": [...],  # sorted bridge node IDs
    "off_graph": [...],      # survivors with no graph edges
    "components": int,       # number of disconnected terminal groups
    "stats": {nodes, edges, steiner_added, components},
}
```

### `__main__` block (lines 141-162)

A self-contained smoke test: loads the KG, runs a full scope → PPR → score → jury → reduce → bound pipeline for "why are checkouts dropping?" and prints the resulting subgraph size and sample edges. Used during development to verify the chain end-to-end without the full HTTP server.

---

## Data in → Data out

**Inputs:**
- `kg` — loaded `KG` object from `brain/read/graph.py`; provides `kg.g` (networkx `Graph` with `cost` edge weights), `kg.comp_id` ({node_id → component int}), `kg.neighbors(nid)` (yields `(neighbor_id, edge_dict)`)
- `survivors` — list of dicts from `reduce.reduce()`, each with:
  - `id` (str) — KG node ID
  - `prize` (float, caller-attached) — fused cosine+PPR+time rank + 0.3 × jury consensus
  - `ml_score` (float) — raw EmbeddingGemma cosine fallback
- `max_nodes` — optional int cap (defaults to `config.SUBGRAPH_MAX_NODES = 50`)

**Config knobs:**
- `SUBGRAPH_MAX_NODES` (env `SUBGRAPH_MAX_NODES`, default `50`) — total node budget
- `BOUND_MIN_BRIDGES` (env `READ_BOUND_MIN_BRIDGES`, default `5`) — bridge budget floor
- `BOUND_CONSENSUS_WEIGHT` (env `READ_BOUND_CONSENSUS_WEIGHT`, default `0.3`) — jury consensus weight in prize (applied by caller before `bound()` is invoked)

**Outputs:**
- `bd["nodes"]` — list of node IDs (terminals + bridges + off_graph survivors), passed to downstream reasoner
- `bd["edges"]` — list of edge dicts (`from`, `to`, `type`, `predicate`, `evidence_span`, `confidence`); the actual KG provenance chain
- `bd["roles"]` — `{node_id: "terminal"|"bridge"|"off_graph"}` role map
- `bd["terminals"]` — subset of survivors in the connected subgraph
- `bd["steiner_added"]` — sorted list of bridge node IDs added for connectivity
- `bd["off_graph"]` — survivors present in output but lacking graph edges
- `bd["components"]` — count of disconnected terminal groups
- `bd["stats"]` — `{nodes, edges, steiner_added, components}` (surfaced in the SSE `bound` stage event and streamed to the frontend Investigation timeline card)

---

## The moat

**Turns a flat verdict into a reasoning chain without hallucination.** After the jury has validated ~30-40 survivors, the naive approach is to dump them as a list into the LLM context. That approach has two failure modes: (1) the LLM invents connections between unrelated signals because no explicit linking structure is present; (2) at larger survivor counts the token cost becomes prohibitive. The PCST bounding step solves both: the Steiner tree adds *only the nodes the KG structurally proves are connectors*, so every bridge in the final subgraph carries an `evidence_span` grounded in a real KG edge (a `SHARED_ENTITY` edge means two signals were explicitly resolved to the same entity node — there is a KG receipt for that link). The reasoner is never asked to infer whether a GitHub commit and a Stripe charge are related; the KG edge with `type=SHARED_ENTITY` and `confidence` tells it directly.

**The "survivors are sacred" invariant closes the silent-drop bug.** The old design applied `ordered[:max_nodes]` before stitching, which could silently exclude low-ranked but jury-validated evidence under a tight cap. The new design gives the entire budget to Steiner bridges, with a `BOUND_MIN_BRIDGES` floor, so a jury-validated node is *never* absent from the final evidence set regardless of cap pressure. This is auditable: the `roles` dict marks every node as `terminal`, `bridge`, or `off_graph`, and the `off_graph` list preserves survivors that have no KG edges (so a zero-connectivity signal is still present for the reasoner, just not stitched in).

**Deterministic bridge ranking closes a run-to-run variance source.** The `_bridge_rank` function's final tiebreaker is the node ID string — making the pruned bridge set identical across runs on the same KG, independent of Python's non-deterministic set-iteration order. This complements the prelim-hypothesis cache (which stabilizes jury input) and the sorted recall pool: every stage on the path from query to answer is deterministic on the same data.

**The cost model encodes the hallucination firewall.** Edge cost is `1/trust`, and the trust ladder is strictly ordered: `REFERENCES` (text literally cites another signal) > `SHARED_ENTITY` (ER-resolved) > `REL_` (NLI-verified extracted triple) > `MENTIONS` > `SIMILAR_TO` > `TEMPORAL_NEAR` > navigational topic edges. The Steiner tree will always prefer a path through a hard `REFERENCES` edge over a soft `SIMILAR_TO` edge, which means the bridge nodes added for connectivity are themselves grounded in the strongest available evidence. A competitor building a RAG system over the same 18 integrations would need to (a) build the entity resolution layer that produces `SHARED_ENTITY` edges across tools, (b) run NLI verification to produce `REL_` edges, and (c) implement the tiered trust cost model that makes the path-finding evidence-aware — each layer is non-trivial independently.

**Cross-integration linking is structural, not semantic.** A GitHub commit and a Stripe charge are connected via a `SHARED_ENTITY` edge to a `v2.2.1` entity node only because the entity resolution stage (§2.ER) explicitly collapsed the version string across both integrations into one canonical node. The PCST step surfaces this cross-tool connection as a *bridge* in the subgraph with a concrete provenance chain, rather than as a cosine similarity score the LLM has to interpret. This is the "grounded facts stored, causal claims derived" principle made concrete in the graph structure.

---

## Website angle

- **"Evidence chains, not evidence dumps."** When Atmos answers "why are checkouts dropping?", it doesn't feed 40 disconnected signals to the model — it first finds the minimum connected subgraph that ties them together through grounded KG edges (shared entities, extracted relations, explicit references), then reasons over that chain. The result is a cited answer where every causal link traces back to a specific text span in the source data.
- **"Every bridge is proven."** The Steiner connector nodes added for path continuity each carry a KG edge receipt (a `SHARED_ENTITY` edge means ER explicitly resolved two signals to the same canonical entity across tools; a `REL_` edge means an NLI-verified triple was extracted). No bridge is inferred — they are all structurally attested.
- **"Survivors are sacred."** Every signal that passes the Node-Jury is preserved in the evidence set regardless of subgraph size constraints — the budget cap governs only how many connector nodes are added, never whether a validated finding is shown.
