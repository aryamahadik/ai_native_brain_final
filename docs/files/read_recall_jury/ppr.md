# ppr.py — Personalized PageRank recall engine and consensus frontier expansion

**`brain/read/ppr.py`** · Read Path · Recall + Node-Jury + Bound subsystem · ~133 lines · runs in **system python3** (spawned by `POST /api/investigate` → `investigate_all`)

---

## What it is

`ppr.py` is the graph-traversal recall engine that converts scoped seed nodes (per-sub-question anchors from R3) into a ~200-node candidate pool for the Node-Jury (R5). It runs Personalized PageRank independently over each sub-question's seed set, normalizes and sums the per-sub-question rank vectors into a single merged pool, and guarantees that literal anchors are always included even if PPR ranked them low. After the jury filters that pool to a survivor set, the `frontier` function (R6) expands from those survivors along trust-weighted edges — with a semantic nudge from the jurors' own `suggest_next` hints — to seed the next PPR wave. Everything here is fully deterministic given the loaded graph and seeds: no LLM call, no randomness.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` — the R4 stage calls `ppr_recall(kg, scope)` after R3 delivers `scope["per_subq"]`; the R6 stage calls `frontier(kg, survivors, suggest_next=...)` after R5 reduces the pool to jury survivors.

**Calls:** `networkx.pagerank` (the only heavy computation), `brain.embedder.embed` (for the optional semantic frontier nudge), `brain.read.graph.edge_trust` (shared edge-weight lookup), and `brain.config` for all numeric knobs.

**Upstream:** `brain/read/scope.py` builds the `scope` dict containing `per_subq` (list of `{q, seeds}` dicts) and `recall_universe` (the wide-recall signal universe); `brain/read/graph.py` provides the `KG` object with its pre-built `networkx.Graph` (`kg.g`, trust-weighted + hub-penalized).

**Downstream:** the `pool` returned by `ppr_recall` is passed directly to `brain/read/jury.py` (R5) as the candidate set. The seed dict returned by `frontier` re-enters `ppr_recall` for the next expansion wave (up to `FRONTIER_WAVES=3`).

**KG tables read (indirectly, via `graph.KG`):** `kg_nodes`, `kg_edges` (status=active), `kg_node_facts`, `signal_clean`. No DB access inside `ppr.py` itself — it operates entirely on the in-memory `KG` object.

---

## Code walkthrough

### Module docstring (lines 1–21)

The module documents two distinct roles and their relationship:

- **R4 RECALL** — PPR from per-sub-question anchor seeds, merged into one candidate pool. Acknowledged as the "cheap-execution layer (HippoRAG 2)," with the known weakness explicitly named: ranking by connectivity, blind to meaning. That weakness is intentional — it is exactly what R5 (the Node-Jury) is designed to fix.
- **R6 FRONTIER** — post-jury expansion from survivors, trust-weighted, optionally nudged by jurors' `suggest_next` consensus hints. Escapes local optima; recovers nodes the first PPR wave missed.

The claim "Everything here is deterministic given the graph + seeds" is a design invariant. No LLM, no randomness.

---

### `run_ppr(kg, seeds, top_n)` (lines 28–42)

```python
def run_ppr(kg, seeds, top_n):
    """Personalized PageRank from `seeds` (node→weight). Returns [(node_id, score)]."""
```

**Step by step:**

1. **Build the personalization dict.** Filters `seeds` to nodes actually in `kg.g` with positive weight:
   ```python
   pers = {n: float(w) for n, w in (seeds or {}).items() if n in G and w and w > 0}
   ```
   This guard is essential: anchors are derived from cosine top-k over topics/entities, and some anchor IDs may be topic nodes that are deliberately excluded from the PPR graph (which contains only signal and entity nodes per `graph._PPR_EDGE_OK`).

2. **No-seed graceful degrade.** If `pers` is empty or sums to zero, returns the seeds themselves sorted by weight (no PPR crash on an empty personalization vector):
   ```python
   return sorted(((n, float(w)) for n, w in (seeds or {}).items() if w),
                 key=lambda x: -x[1])[:top_n]
   ```

3. **networkx.pagerank call:**
   ```python
   pr = nx.pagerank(G, alpha=config.PPR_ALPHA, personalization=pers,
                    weight="weight", max_iter=300, tol=1.0e-7)
   ```
   - `alpha=0.85` — restart probability. At each step there is a 15% chance of teleporting back to the seed distribution. This is the standard PPR damping factor; it bounds how far the walk can drift from the seeds.
   - `weight="weight"` — uses the pre-computed edge weights on `kg.g`. These weights are `edge_trust(edge_type) / (1 + ln(1 + degree))^PPR_HUB_PENALTY` (built in `graph._build_ppr_graph`). The trust ladder is: `REFERENCES=1.0 > SHARED_ENTITY=0.9 > REL_=0.8 > MENTIONS=0.7`. Hub-penalty divides by `(1+ln(deg))^1.0` so a generic entity mentioned by 200 signals (e.g. "checkout-service") does not overwhelm the walk — it can be entered but carries less random-walk mass per step.
   - `max_iter=300, tol=1e-7` — power iteration convergence criteria; typical KG sizes (2–3k nodes, 13k edges) converge in a fraction of this.

4. **PowerIterationFailedConvergence fallback** — returns the personalization dict sorted by weight. Practically never triggered at this graph scale but the guard exists.

5. **Returns** `sorted(pr.items(), key=lambda x: -x[1])[:top_n]` — descending by PageRank score, capped at `top_n`.

---

### `ppr_recall(kg, scope, top_n=None)` (lines 45–75)

```python
def ppr_recall(kg, scope, top_n=None):
    """Run PPR per sub-question and merge into one candidate pool."""
```

**Step by step:**

1. **Per-sub-question PPR.** Iterates over `scope["per_subq"]` — each entry is `{q: str, seeds: {node_id: weight}}`. For each, calls `run_ppr(kg, sq["seeds"], top_n)`.

2. **Normalize then sum** (the merge strategy):
   ```python
   mx = max((s for _, s in ranked), default=0.0) or 1.0
   for nid, s in ranked:
       agg[nid] = agg.get(nid, 0.0) + (s / mx)   # per-subq normalized, then summed
   ```
   Each sub-question's scores are divided by their own max before being added. This means a node that is top-1 in sub-question A AND top-1 in sub-question B scores 2.0, while a node that is top-1 in only one scores 1.0. Nodes relevant to multiple sub-questions naturally float up — which is exactly the desired behavior for cross-cutting evidence (e.g., a signal that both "mentions the deploy time" and "mentions the promo error" is more likely to be root-cause evidence).

3. **Anchor guarantee.** After the merge, ensures every literal anchor node from `scope["seeds"]` is in the pool even if PPR ranked it zero (e.g., a disconnected anchor):
   ```python
   for nid, w in (scope.get("seeds") or {}).items():
       if nid in kg.g and nid not in agg:
           agg[nid] = 0.0
   ```
   Score 0.0 means it won't float to the top but it will not be silently dropped.

4. **Sort + cap:**
   ```python
   pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]
   ```
   `top_n` defaults to `config.PPR_TOP_N = 200`.

5. **WIDE recall extension** (flag-gated, `config.RECALL_WIDE`):
   ```python
   if config.RECALL_WIDE:
       univ = (scope or {}).get("recall_universe") or set()
       have = {nid for nid, _ in pool}
       pool = pool + [(nid, 0.0) for nid in sorted(univ) if nid in kg.g and nid not in have]
   ```
   When the wide-recall flag is on, the entire `recall_universe` from scope (a lens-diversified signal set pre-computed in R3) is appended at score 0.0. The `sorted(univ)` call is load-bearing: it makes the order of additions deterministic regardless of Python set iteration order. These nodes are rank-neutral — the cosine pre-filter and reduce gate in R5 decide whether any of them survive. When the flag is off, the pool is exactly `[:top_n]`.

6. **Returns** `(pool, per_preview)`:
   - `pool` — `[(node_id, merged_score)]`, length ≤ `top_n` (+ wide nodes if enabled).
   - `per_preview` — list of `{q, top: [{id, label, score}]}` for the top 6 nodes per sub-question, used for observability (logged in the investigation timeline).

---

### `frontier(kg, survivors, suggest_next=None, exclude=None, k=None, allowed_signals=None)` (lines 78–113)

```python
def frontier(kg, survivors, suggest_next=None, exclude=None, k=None, allowed_signals=None):
    """R6 — consensus expansion from the jury survivors."""
```

**Step by step:**

1. **Accumulate neighbor scores.** For each survivor, iterates over its neighbors via `kg.neighbors(sid)`:
   ```python
   score[nbr] = score.get(nbr, 0.0) + rel * graph.edge_trust(e.get("edge_type", ""))
   ```
   where `rel = float(s.get("ml_score", 0.5) or 0.5)` — the survivor's own EmbeddingGemma cosine score from R5. A survivor with a high cosine score (strong relevance) contributes more weight to its neighbors than a marginal survivor. `edge_trust` applies the ladder (REFERENCES=1.0, SHARED_ENTITY=0.9, etc.) so a `SHARED_ENTITY` neighbor gets a stronger pull than a `MENTIONS` neighbor.

2. **Frontier fidelity guard:**
   ```python
   if allowed_signals is not None and kg.is_signal(nbr) and nbr not in allowed_signals:
       continue   # frontier fidelity — don't leave the relevant topic communities
   ```
   Signal nodes outside the `allowed_signals` set (the set of signals in the entered topic communities) are silently dropped. Entity nodes are always allowed — they are the cross-tool glue and may legitimately span topics. This guard implements the design principle from the spec: expansion must stop when it leaves the relevant topic communities. Without it, a single MENTIONS edge from a survivor to a generic entity (e.g., "checkout-service") would pull in all ~300 signals that mention that entity, including completely off-topic ones.

3. **Semantic nudge from `suggest_next` hints.** The jury's output includes a `suggest_next` list — free-text hints the jurors emit about where to look next (consensus, not one greedy walker). If hints are present:
   ```python
   hv = embedder.embed([" ; ".join(hints[:20])])[0]
   for nid in list(score.keys()):
       score[nid] += 0.3 * max(0.0, kg.cosine_to(hv, nid))
   ```
   The hints are joined and embedded with EmbeddingGemma; each candidate's score gets a `0.3 × cosine(hint_vector, node_vector)` bonus. The `0.3` weight keeps this a soft nudge — the structural neighbor score still dominates. Nodes that are both structurally connected to survivors AND semantically close to the jurors' suggested direction get the largest boost. This is wrapped in a `try/except` so an embedder failure never kills R6.

4. **Sort, cap, normalize:**
   ```python
   top = sorted(score.items(), key=lambda x: -x[1])[:k]
   mx = top[0][1] if top else 1.0
   return {nid: (sc / mx) for nid, sc in top}
   ```
   Returns a dict `{node_id: normalized_weight}` (max = 1.0) of the top `k` frontier nodes not already in `exclude`. This dict is passed directly as `seeds` to the next call of `run_ppr`, blending naturally with cosine-derived seeds.

---

### `__main__` block (lines 116–132)

A standalone diagnostic runner: loads the full KG, scopes to a hardcoded checkout query, runs `ppr_recall`, and prints the top 15 merged candidates with their node types and labels, plus a node-type mix breakdown. Used during development to sanity-check that the candidate pool is a reasonable mix of signals and entities rather than all one type.

---

## Data in → Data out

### Inputs

| Source | Fields used |
|---|---|
| `scope["per_subq"]` | `q` (string), `seeds` (dict `{node_id: float}`) — one entry per sub-question |
| `scope["seeds"]` | global anchor seed dict (guarantees inclusion in pool) |
| `scope["recall_universe"]` | set of signal node IDs for wide-recall extension (RECALL_WIDE flag) |
| `kg.g` | `networkx.Graph` — trust-weighted, hub-penalized PPR graph (signal + entity nodes only) |
| `kg.neighbors(sid)` | adjacency list `[(neighbor_id, edge_dict)]` |
| `kg.is_signal(nid)` | bool — used in frontier fidelity guard |
| `kg.cosine_to(hv, nid)` | cosine between hint embedding and node embedding |
| `survivors` | list of `{id, ml_score}` dicts from R5 |
| `suggest_next` | list of string hints from jury output |
| `allowed_signals` | set of signal IDs in the entered topic communities (from scope) |
| `exclude` | set of already-seen node IDs (prevents re-seeding known nodes) |

### Config knobs (all env-overridable)

| Knob | Default | Role |
|---|---|---|
| `PPR_ALPHA` | 0.85 | PageRank restart/damping probability |
| `PPR_TOP_N` | 200 | Candidate pool size |
| `PPR_HUB_PENALTY` | 1.0 | Hub-degree dampening exponent |
| `FRONTIER_TOP_K` | 6 | Number of frontier next-hop seeds |
| `FRONTIER_WAVES` | 3 | Max R4→R6 expansion loops (in investigate_all) |
| `RECALL_WIDE` | off | Append recall_universe at score 0.0 |
| `FRONTIER_STAY_IN_SCOPE` | on | Enable frontier fidelity signal filtering |

### Outputs

**`ppr_recall` returns:**
- `pool`: `list[(node_id: str, merged_score: float)]` — up to 200 nodes (+ wide nodes at 0.0), sorted descending. Consumed by `jury.py` as the candidate set.
- `per_preview`: `list[{q: str, top: list[{id, label, score}]}]` — top 6 per sub-question, for timeline observability.

**`frontier` returns:**
- `dict{node_id: str → normalized_weight: float}` — up to `FRONTIER_TOP_K` nodes, weights in (0, 1]. Fed back to `run_ppr` as `seeds` for the next wave.

---

## The moat

**Structure-over-vocabulary cross-tool recall.** PPR traverses relationship edges (SHARED_ENTITY, REL_, MENTIONS), not text similarity. A jira ticket, a github commit, a stripe charge, and a mixpanel event can share the entity node `v2.2.1` or `promo-code` and thus form a tight connected cluster — even though their raw text looks nothing alike. A competitor system based purely on semantic similarity would see "PromoValidationError" (sentry) as distant from "SAVE20 promo order" (stripe) and miss the connection. PPR surfaces it naturally because the Entity Resolution stage already collapsed both mentions to one node, and PPR follows the edges from there. This is the cross-integration linking moat: the graph structure substitutes for vocabulary overlap.

**Determinism at zero LLM cost.** The entire R4 stage — from seeds to 200 candidates — is one pure-numpy + networkx operation, no LLM call, no randomness. It runs in under a second and produces the same output on the same graph every time. The `sorted(univ)` call in the wide-recall extension is a deliberately placed determinism lock: Python sets have non-deterministic iteration order, so appending in sorted order guarantees the pool is identical run-to-run even with the flag on. This is not a cosmetic fix — it closes a latent source of survivor-count variance that would have been nearly impossible to diagnose.

**Frontier fidelity prevents hallucination by expansion.** Without the `allowed_signals` guard, the frontier expansion starting from a promo-code failure survivor would hop through the `checkout-service` entity node (degree ~300) and pull in unrelated Datadog monitors, Slack channel updates, and Sentry events about unrelated services — all structurally reachable but semantically off-topic. The guard enforces the spec principle: "stop when you leave the relevant topic communities." An investigation about checkout cannot drift into a different narrative through graph connectivity alone. This failure mode was measured and closed; the guard is tested in the anti-hallucination audit.

**Hub-penalty bakes the damping into the graph permanently.** A generic high-degree entity like "checkout-service" (connected to hundreds of signals) would otherwise dominate PPR — every investigation touching checkout would pool all checkout-related signals, many irrelevant. The weight `base / (1+ln(deg))^PPR_HUB_PENALTY` is computed once at KG load time and stored on every edge in `kg.g`. The read path never recomputes it and the weight is audit-transparent (visible in `graph._build_ppr_graph`).

**The acknowledged weakness is the product's strength elsewhere.** The module docstring explicitly states: "~50% of its failures come from this step ranking by connectivity, blind to meaning." This honest acknowledgment is structural — it is exactly why the Node-Jury (R5) exists as a second, meaning-aware filter. PPR handles recall (cheap, structural, deterministic); the jury handles precision (meaning-aware, LLM). Neither is used for both. This two-layer design is what lets the system scale: 200 structural candidates → jury on those 200 → 30-40 survivors → reasoner reads 30-40, not 2,000.

**Soft hypothesis-steering without hard routing.** The `suggest_next` semantic nudge in `frontier` is a subtle but important design choice. Rather than letting the jury's hints redirect the investigation by routing to a new query or a new tool, the system uses them to slightly reweight the graph expansion. The 0.3 multiplier keeps structural connectivity dominant while letting the jury's collective signal (3 independent jurors on 200 nodes) steer the next wave toward where the evidence is concentrated. This is opinion-as-soft-prior rather than opinion-as-hard-rule — hallucination-safe because the graph edges still do the work.

---

## Website angle

- **"Finds the connection a keyword search never would."** PPR traverses entity relationships across all 18 connected tools — a promo-code entity shared between Stripe, Sentry, and Jira surfaces in every investigation touching that incident, regardless of how each tool phrases it. The concrete proof: `v2.2.1` mentioned in a GitHub commit resolves to the same node as `v2.2.1V` in an Amplitude event, and PPR surfaces both in the same 200-node candidate pool, unprompted.

- **"200 structural candidates in under a second, then precision filtering — not 2,000 candidates and an LLM reading all of them."** The cost principle is demonstrable: R4 (PPR) costs zero LLM tokens and runs in <1s; R5 (jury on 200 candidates) uses 590–607 Mistral calls; R10 (synthesis) reads ~35 survivors. A naive retrieval system that runs the LLM on every candidate would spend 10–30× more compute with worse precision.

- **"Expansion that stays in scope."** The frontier fidelity guard is a product differentiator: when a PM asks "why are checkouts dropping?", the investigation expands from survivors strictly within the checkout/promo-code topic communities. It cannot drift into a Datadog infrastructure alert or a Slack thread about an unrelated feature via accidental graph adjacency. This is auditable — every frontier node can be traced back to a survivor and an edge type.
