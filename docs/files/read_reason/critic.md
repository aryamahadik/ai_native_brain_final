# critic.py — Completeness critic: grounded gap-fill for uncovered anchors and integrations

**`brain/read/critic.py`** · Read path · 83 lines · system python3 (spawned by `/api/investigate` SSE endpoint via `investigate_all.py`)

---

## What it is

The completeness critic is a flag-gated (default off) post-jury safety layer that checks whether the survivor set returned by the main RJR pipeline has left any named anchor entity or priority integration entirely unrepresented. When it finds a gap — an entity mentioned in the query whose neighborhood has zero survivors, or a tool the system was told to investigate that contributed no evidence — it pulls candidate signals for those specific gaps and runs them through the **exact same jury→reduce gate** as the main pipeline. Nothing enters the final evidence set without passing the ml-score floor, consensus threshold, and verbatim `evidence_span` grounding lock. The critic is purely additive: it can only add more grounded records, never remove or re-score existing survivors.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py`, Phase 6, immediately after the PCST bound step (R7) and before R8 hypothesize. Guarded by `config.READ_CRITIC` (env `READ_CRITIC`, default `"0"`). Called as:

```python
crit = critic.fill_gaps(kg, query, red["survivors"], hyps, ml, sc, int_plan,
                        on_round=lambda r: em.progress("critic", r, config.CRITIC_MAX_ROUNDS))
```

**Calls into:**
- `brain/read/score.py` — `score_nodes(query, query_emb, cand, kg)` for EmbeddingGemma cosine pre-filtering
- `brain/read/jury.py` — `judge(kg, cand, query, hyps)` for the ministral-3b swarm vote
- `brain/read/reduce.py` — `reduce(jury_results, ml, kg, hyps)` for the grounding-locked reduce gate
- `brain/read/lookup_tools.py` — `search_records(kg, integrations=[...], semantic_query=query, ...)` for integration-gap candidate retrieval
- `brain/read/graph.py` KG object — `.neighbors(eid)`, `.is_signal(nid)`, `.get(nid)` for entity-gap neighbor traversal

**Upstream data flow:** receives the in-memory KG snapshot, the current `red["survivors"]` list (post-reduce, post-PCST), the `scope` dict (which carries `anchors.entities`), and `int_plan` (which carries `integrations` — the priority tools for this query). Reads no DB tables directly.

**Downstream:** `fill_gaps` returns `{"added": [...], "rounds": int, "gaps_remaining": [...]}`. The caller in `investigate_all.py` appends `crit["added"]` to `red["survivors"]` and re-runs the bound step on the enlarged set before handing off to R8 hypothesize and beyond. The SSE timeline card emitted is `"critic"` with a `magnifying-glass` icon and a CoT summary line.

---

## Code walkthrough

### Module-level docstring (lines 1–10)

The docstring declares the entire behavioral contract up front:
- **Phase 6, flag-gated** (`config.READ_CRITIC`, default off).
- **Trigger condition:** anchor entity or priority integration with ZERO survivor representation.
- **Candidate source:** the same recall lenses already used in PPR (graph neighbors for entity gaps; semantic `lookup_tools.search_records` for integration gaps).
- **Gate:** same jury→reduce as the main pipeline — not a shortcut path.
- **Loop discipline:** loop-until-dry (K consecutive rounds add nothing new).
- **Purely additive** — never mutates or re-scores existing survivors.
- **Frontier fidelity respected** — integration pulls stay within scope ∪ the named tool; entity pulls are always allowed as cross-tool glue (matching the PPR frontier rule in `ppr.py`).

### `coverage_gaps(kg, survivors, scope, int_plan)` (lines 15–28)

**Purpose:** identify which anchors and priority integrations are absent from the current survivor set.

```python
def coverage_gaps(kg, survivors, scope, int_plan):
    surv_ids = {s["id"] for s in survivors}
    surv_ints = {(kg.get(s["id"]) or {}).get("integration") for s in survivors} - {None}
    gaps = []
    for e in (scope.get("anchors", {}).get("entities") or [])[:8]:
        eid = e.get("id")
        if eid and not ({n for n, _x in kg.neighbors(eid)} & surv_ids):
            gaps.append({"kind": "entity", "id": eid, "label": e.get("label")})
    for p in (int_plan.get("integrations") or [])[:5]:
        ix = p.get("integration")
        if ix and ix not in surv_ints:
            gaps.append({"kind": "integration", "id": ix, "label": ix})
    return gaps
```

**Step by step:**
1. Build `surv_ids` — the set of node IDs already in the survivor list.
2. Build `surv_ints` — the set of integration names (e.g. `"stripe"`, `"github"`) that appear in at least one survivor, derived from the KG node metadata via `kg.get(id).get("integration")`. The `- {None}` strips nodes that have no integration field (topic/entity nodes).
3. **Entity gap check:** iterate over the first 8 anchor entities from `scope["anchors"]["entities"]`. For each, call `kg.neighbors(eid)` which returns `(neighbor_id, edge_dict)` pairs. If the intersection of all neighbor IDs with `surv_ids` is empty, the entity has no neighbors already surfaced → gap. Cap of 8 prevents runaway gap lists on dense queries.
4. **Integration gap check:** iterate over the first 5 entries in `int_plan["integrations"]`. If that integration name is not in `surv_ints` → gap. Cap of 5.
5. Returns a list of `{"kind": "entity"|"integration", "id": ..., "label": ...}` dicts.

**Key design:** checking "does any neighbor of this entity node appear in survivors?" (graph-hop test) is more precise than checking "does any survivor mention this entity's label text?" — it uses the resolved entity graph structure.

### `_gap_candidates(kg, query, gap, scope, exclude)` (lines 31–41)

**Purpose:** given a single gap, pull a small set of candidate signal IDs (no LLM, no jury yet — just retrieval).

```python
def _gap_candidates(kg, query, gap, scope, exclude):
    if gap["kind"] == "entity":
        out = [n for n, _e in kg.neighbors(gap["id"]) if kg.is_signal(n) and n not in exclude]
    else:  # integration gap
        r = lookup_tools.search_records(kg, integrations=[gap["id"]], semantic_query=query,
                                        sort="relevance", limit=config.CRITIC_GAP_PULL_K)
        out = [rec["id"] for rec in r["records"] if rec["id"] not in exclude]
    return out[:config.CRITIC_GAP_PULL_K]
```

**Entity gap path:** calls `kg.neighbors(gap["id"])` and filters to nodes where `kg.is_signal(n)` is true (node_type == "signal"). This gives the direct MENTIONS-edge signals connected to that entity in the KG. Comment in the code: "entities are cross-tool glue — always allowed past scope, mirroring frontier fidelity at ppr.py."

**Integration gap path:** calls `lookup_tools.search_records` with `integrations=[gap["id"]]` (restricts to that tool) and `semantic_query=query` (relevance-ordered) and `sort="relevance"`. This is a semantic search over that integration's records using the same embedding space. `limit=config.CRITIC_GAP_PULL_K` caps the pull.

**Both paths:** filter out `exclude` (already-seen IDs) before capping at `CRITIC_GAP_PULL_K` (default 12). This is the raw candidate list before any scoring or jury — cheap retrieval, not grounded yet.

### `fill_gaps(kg, query, survivors, hyps, ml, scope, int_plan, on_round=None)` (lines 44–82)

**Purpose:** the main loop — repeatedly find gaps, pull candidates for them, score→jury→reduce, accumulate grounded survivors until dry.

**Signature:** returns `{"added": list, "rounds": int, "gaps_remaining": list}`.

**Initialization:**
```python
seen = {s["id"] for s in survivors}
added, rounds, dry = [], 0, 0
```
`seen` is the master exclusion set (starts with all existing survivors, grows with each addition). `dry` counts consecutive rounds that added nothing new.

**Loop guard:**
```python
while rounds < config.CRITIC_MAX_ROUNDS and dry < config.CRITIC_STOP_DRY_ROUNDS:
```
`CRITIC_MAX_ROUNDS` (default 3) is a hard ceiling. `CRITIC_STOP_DRY_ROUNDS` (default 2) is the early-stop condition: 2 consecutive rounds with zero new grounded survivors stops the loop. Together these prevent runaway cost on queries where every gap candidate fails the jury.

**Per-round steps:**

1. **Re-compute gaps** against `survivors + added` (the current merged set). This means if round 1 fills a stripe gap, round 2 no longer sees stripe as a gap:
   ```python
   gaps = coverage_gaps(kg, survivors + added, scope, int_plan)
   if not gaps:
       break
   ```

2. **Gather candidates** for all gaps in this round:
   ```python
   cand = []
   for g in gaps:
       cand.extend(_gap_candidates(kg, query, g, scope, seen))
   cand = [c for c in dict.fromkeys(cand) if c not in seen]
   ```
   `dict.fromkeys(cand)` deduplicates while preserving order (a candidate might be pulled by two different gaps). Final filter against `seen` is redundant safety.

3. **EmbeddingGemma pre-filter** (cheap, same as the main pipeline):
   ```python
   new_ml = score.score_nodes(query, scope["query_emb"], cand, kg)
   ml.update(new_ml)
   cand = [c for c in cand if new_ml.get(c, 0.0) >= config.JURY_SCORE_FLOOR]
   ```
   Scores each candidate via EmbeddingGemma cosine against the query embedding. Updates the shared `ml` dict (so these scores are available downstream to reduce). Drops anything below `JURY_SCORE_FLOOR` (0.45) before spending any jury budget — this is the cheap pre-filter that prevents sending noise to the ministral-3b swarm.

4. **Jury + reduce** (same gate as the main R5 pipeline):
   ```python
   red = reduce_mod.reduce(jury.judge(kg, cand, query, hyps), ml, kg, hyps)
   fresh = [s for s in red["survivors"] if s["id"] not in seen]
   ```
   `jury.judge` runs the ministral-3b swarm votes with temp=0 and fixed seeds. `reduce_mod.reduce` applies the three-part gate: `ml >= floor AND ≥2/3 consensus AND verbatim evidence_span present`. Only nodes passing all three are "survivors" from the critic's perspective. `fresh` is filtered to exclude already-seen IDs.

5. **Accumulate or increment dry counter:**
   ```python
   if fresh:
       added.extend(fresh)
       seen.update(s["id"] for s in fresh)
       dry = 0
   else:
       dry += 1
   ```
   New survivors reset `dry` to 0 (the loop continues looking for more gaps). No new survivors increments `dry` toward the stop threshold.

6. **Progress callback** (`on_round`) fires each iteration — used by `investigate_all.py` to emit a progress tick on the SSE `"critic"` stage card.

**Return value:**
```python
return {"added": added, "rounds": rounds,
        "gaps_remaining": coverage_gaps(kg, survivors + added, scope, int_plan)}
```
`gaps_remaining` is the final gap check after all rounds — surfaced in the SSE detail payload so the frontend and caller can see which gaps (if any) could not be filled despite the critic's best effort.

---

## Data in → Data out

**Inputs:**

| Name | Type | Source |
|---|---|---|
| `kg` | `KnowledgeGraph` in-memory snapshot | Loaded from ArcadeDB `atmos_kg`, cached pickle |
| `query` | `str` | Original user question |
| `survivors` | `list[dict]` | Post-PCST `red["survivors"]` from main pipeline |
| `hyps` | `list[str]` | Prelim hypotheses from `scope.prelim_hypotheses` (cached on KG sig) |
| `ml` | `dict[str, float]` | Shared EmbeddingGemma ml-score map (mutated in-place by the call) |
| `scope` | `dict` | Contains `scope["anchors"]["entities"]` and `scope["query_emb"]` |
| `int_plan` | `dict` | Contains `int_plan["integrations"]` — priority tools for this query |
| `on_round` | `callable` or `None` | Progress callback for SSE emitter |

**Config knobs** (all env-overridable):

| Knob | Default | Meaning |
|---|---|---|
| `READ_CRITIC` | `"0"` (off) | Feature flag — set `"1"` to enable |
| `CRITIC_MAX_ROUNDS` | `3` | Hard ceiling on gap-fill iterations |
| `CRITIC_STOP_DRY_ROUNDS` | `2` | Consecutive empty rounds before early stop |
| `CRITIC_GAP_PULL_K` | `12` | Max candidates pulled per gap |

**Outputs:**

| Field | Type | Meaning |
|---|---|---|
| `added` | `list[dict]` | Newly grounded survivors (same shape as main `red["survivors"]`) |
| `rounds` | `int` | How many loop iterations ran |
| `gaps_remaining` | `list[dict]` | Gaps that still have zero coverage after all rounds |

The caller (`investigate_all.py`) merges `added` into the survivor list, re-runs the bound step, and emits an SSE `"critic"` stage card with `{"added": N, "rounds": N, "gaps_remaining": [...]}` in its detail payload.

---

## The moat

**1. Grounding is non-negotiable, even in the gap-fill path.** A naive completeness check would simply inject signals from uncovered integrations into the evidence set. The critic instead forces every candidate through the full jury→reduce gate: EmbeddingGemma ml-score floor, ministral-3b consensus, and verbatim `evidence_span` grounding lock. A signal with zero textual evidence for the query cannot enter, even if it comes from a tool the query named. This closes the "well, it's from the right tool" hallucination vector.

**2. Coverage blindness is a real failure mode the investigator would otherwise have.** Without the critic, the PPR-based recall can legitimately miss an anchor entity with sparse KG connections, or a small integration (intercom, figma) whose signals landed below the frontier cutoff. A PM asking "why are Intercom tickets spiking?" who gets a beautifully cited case file with zero Intercom evidence has been confidently misled. The critic's existence makes that case detectable (SSE `gaps_remaining`) and recoverable (the gap-fill loop).

**3. Entity-as-glue vs integration-as-scope — two different retrieval strategies for two different gap types.** Entity gaps use KG graph traversal (MENTIONS edges from the entity node) — the cheapest and highest-precision path, because the KG's entity resolution stage already collapsed cross-tool mentions into a single canonical node. Integration gaps use semantic search (`lookup_tools.search_records`) restricted to that tool — because there is no single entity node to traverse from; the signal space must be queried. This two-mode design avoids both false precision (semantic search for an entity that has a clear graph neighbor) and false economy (graph traversal for a tool with no entity overlap).

**4. Loop-until-dry with hard ceilings keeps cost bounded.** The ministral-3b jury is fast but not free at scale. `CRITIC_MAX_ROUNDS=3` and `CRITIC_STOP_DRY_ROUNDS=2` mean the worst-case jury budget is 3 × 12 = 36 additional candidates across at most 3 rounds. The EmbeddingGemma pre-filter (floor 0.45) further reduces the proportion that reaches the jury. This is the cost principle applied to the critic: cheap cosine filter first, LLM jury only on what passes.

**5. Purely additive = no regression risk.** The critic cannot lower confidence, change a hypothesis, or evict an existing survivor. It can only add grounded evidence. This makes it safe to enable and safe to disable (the `READ_CRITIC=0` default) without affecting baseline results — a critical property for a system where determinism and regression-freedom are first-class requirements.

**6. `gaps_remaining` surfaces honest uncertainty.** After all rounds, if some anchor entity or integration still has no grounded representation, that fact is returned in the payload and emitted on the SSE stage card. The reasoning stages that follow (R8 hypothesize, R9 debate) can therefore reason over a situation where, say, "the Figma integration has no grounded signals for this query" — which is a meaningful signal in itself, not a silent absence.

---

## Website angle

- **"No blind spots" coverage guarantee** — Atmos audits its own evidence after every investigation: if a tool you named or an entity in your question has no supporting signals in the answer, the system actively searches for grounded records to fill that gap before drawing conclusions — and tells you when it cannot.
- **Every gap-fill record passes the same grounding gate as the main investigation** — there is no "shortcut evidence" injected to satisfy a coverage check; the ministral-3b jury and verbatim-span grounding lock apply identically, so the critic can only add, never fabricate.
- **Transparent incompleteness** — when a gap cannot be filled (no grounded records exist), the system surfaces that fact rather than silently omitting it from the answer, giving PMs an honest signal about what the data does and does not support.
