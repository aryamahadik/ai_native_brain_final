# reduce.py — Deterministic collapse funnel: jury output → grounded survivors

**`brain/read/reduce.py`** · Read Path · Recall + Node-Jury + Bound subsystem · ~165 lines · **system python3** (spawned by `/api/investigate` SSE endpoint)

---

## What it is

`reduce.py` is the final, model-free gate that transforms thousands of jury judgments into a small set of grounded, deduplicated facts that the reasoner actually sees. It applies two arithmetic filters in sequence — a reproducible ML-cosine floor and a juror-consensus threshold — and rejects any node whose evidence span is missing (the grounding lock). What survives is then cosine-deduplicated so the same finding stated four times appears only once, with the highest-scoring instance as the representative. The output is ~10–30 distinct grounded facts, a hypothesis scoreboard, and a deduped hint list for the frontier expansion stage.

---

## Where it sits

**Upstream callers:**
- `brain/read/investigate_all.py` — calls `reduce_mod.reduce(jr, ml, kg, hyps, trace=drop_trace, ml_floor_exempt=rescue_ids)` at R5 (after `jury.judge` and `score.score_nodes`), again after each banded-cascade wave at R6, and again after the optional critic fill at R7/R8.

**Upstream inputs it receives:**
- `jury_results` — list of per-node dicts from `jury.judge` (`consensus`, `votes`, `stance_counts`, `span_grounded`, `suggest_next`, `vote_errors`).
- `ml_scores` — `{node_id: float}` dict from `score.score_nodes` (EmbeddingGemma cosine against the query embedding; deterministic).
- `kg` — the `KnowledgeGraph` object from `graph.py` (supplies embeddings via `kg.get(id)["emb"]` and citation briefs via `kg.node_brief(id)`).
- `hypotheses` — list of `{id, text}` dicts from `scope.prelim_hypotheses` (the stance targets for the scoreboard).

**Downstream consumers:**
- `investigate_all.py` receives `red["survivors"]`, `red["hyp_tally"]`, `red["suggest_next"]`, and `red["stats"]`.
- `red["survivors"]` feeds R5.5 event scan (`events.intelligent_scan`), R6 frontier expansion (`ppr.frontier`), R7 PCST bound (`bound.bound`), R8 hypothesize, R8.5 evidence agent, R9 debate, R10 synthesis, R11 NLI gate, the no-data exit guard, and the final answer metadata.
- `red["hyp_tally"]` is forwarded in the R5 stage event detail and into synthesis.
- `red["suggest_next"]` seeds the R6 frontier walker.
- `red["stats"]` drives the R5 progress card (e.g. "144 judged → 33 passed ML → 12 distinct grounded survivors").

**Config knobs** (all env-overridable, nothing hardcoded):
- `JURY_SCORE_FLOOR` (default `0.45`) — the ml-score threshold.
- `JURY_CONSENSUS` (default `2/3 ≈ 0.667`) — minimum fraction of jurors that must agree.
- `READ_DEDUP_COSINE` (default `0.95`) — cosine threshold for folding near-duplicate survivors.

---

## Code walkthrough

### Module docstring (lines 1–16)

The docstring is itself a precise spec of the three-filter contract:

```
• ml_score ≥ floor      — reproducible confidence threshold from the DETERMINISTIC scorer
• consensus ≥ 2/3       — agreement COUNT over 3 LLM jurors (relevant AND grounded)
• span_grounded         — the survivor carries a real verbatim quote (its receipt)
```

It names the failure mode the funnel prevents: "the final AI hallucinates from 2000 nodes." The docstring is part of the design, not boilerplate.

---

### `_dedup(survivors, kg, thr=None)` (lines 24–49)

**Signature:** takes the list of gate-passing nodes, the KG object, and an optional cosine threshold override (falls back to `config.READ_DEDUP_COSINE = 0.95`).

**Algorithm — greedy single-pass representative selection:**

1. **Sort descending by `ml_score`** (tie-break by string `id`) so the strongest node always becomes the cluster representative, regardless of arrival order.
2. For each candidate, fetch its L2-normalized 768-d embedding from `kg.get(r["id"])["emb"]`.
3. Compare against every already-selected representative via `np.dot(emb, remb)` — because vectors are L2-normalized, dot product equals cosine similarity.
4. If the dot product hits the threshold (default 0.95), the candidate is folded into the first matching representative: `rep["dup_ids"].append(r["id"])` and `rep["dup_count"] += 1`. It is not added to `reps`.
5. If no representative matches, a **copy** of the survivor dict is made (`rep = dict(r)`) before attaching `dup_count=1` and `dup_ids=[]`. The comment explains the copy is critical: the originals are shared with the jury-results list, and `reduce()` is called multiple times across cascade waves; mutating in place would double-count `dup_count` on later waves.

The 0.95 threshold is intentionally high — it catches the same signal cited from two slightly different query angles (cosine ≈ 1.0 for near-verbatim evidence), without merging distinct facts that happen to be topically related (0.65–0.85). This is a compressor, not a topic merger.

---

### `_tally(survivors, hypotheses)` (lines 52–63)

**Signature:** takes the post-dedup survivors and the prelim hypotheses list.

Builds a scoreboard dict keyed by hypothesis ID. For each survivor, reads `s["stance_counts"]` — a `{hypothesis_id: {"confirm": N, "refute": N}}` dict accumulated by `jury._fold_votes` from the per-juror stances. Sums confirms and refutes across all survivors for each hypothesis. Computes `score = confirm − refute`.

The scoreboard quantifies which root-cause hypotheses the surviving evidence actually backs: a hypothesis with score +8 means 8 more grounded nodes confirmed it than refuted it. This feeds `R8 hypothesize` with a ranked starting list rather than forcing the LLM to derive priorities from scratch.

---

### `reduce(jury_results, ml_scores, kg, hypotheses, trace=None, ml_floor_exempt=None)` (lines 66–132)

**Signature:** the primary exported function. Optional `trace` dict (populated when the caller enables gap-G9 drop diagnostics) and optional `ml_floor_exempt` set (Phase 2 wide-recall rescue).

**Step 1 — Load config thresholds:**
```python
floor = config.JURY_SCORE_FLOOR   # 0.45
need  = config.JURY_CONSENSUS     # 2/3
exempt = ml_floor_exempt or set()
```

**Step 2 — Per-node gate loop** (lines 79–115):

For every node in `jury_results`:

- Count `stats["judged"]` and accumulate `stats["vote_errors"]`.
- Flag `all_votes_failed` if the node has no votes at all (429-storm or timeout).
- Attach `ml_score` from the `ml_scores` dict (`float(ml_scores.get(r["id"], 0.0))`), defaulting to 0 if the scorer never reached the node.
- Compute `rescued = r["id"] in exempt and ml < floor` — tracks Phase 2 sub-floor nodes that pass via the rescue path.
- Evaluate three boolean gates:
  - `pass_ml = (ml >= floor) or (r["id"] in exempt)` — the ML score gate, waived for rescue nodes.
  - `pass_cons = r.get("consensus", 0.0) >= need` — jury consensus fraction gate.
  - `pass_span = bool(r.get("span_grounded"))` — verbatim evidence span gate (the grounding lock).
- `survived = pass_ml and pass_cons and pass_span` — ALL THREE must be true.
- Survivors appended to `kept`; `rescued_subfloor` stat incremented when relevant.

**Trace path** (lines 98–106, zero-cost when `trace=None`):
When `trace` is a dict, each node gets a full per-gate record:
```python
trace[r["id"]] = {
    "judged": True, "recalled": True, "ml_score": ..., "passed_ml": ...,
    "rescued": ..., "consensus": ..., "passed_consensus": ...,
    "passed_span": ..., "survived": ...,
    "stage_dropped": "survived" | "jury_ml" | "jury_consensus" | "jury_span",
}
```
`stage_dropped` is the exact gate name where the node was rejected, enabling the G9 diagnostic to pinpoint whether volume loss is concentrated in the ML floor, consensus, or span-grounding stage.

**Step 3 — Dedup** (line 108):
```python
survivors = _dedup(kept, kg)
```
Near-duplicate trace entries are updated to `stage_dropped="dedup"` after the fact.

**Step 4 — Annotate survivors with citation briefs and winning stances** (lines 117–121):
```python
s["brief"] = kg.node_brief(s["id"])
nonneutral = {h: v for h, v in (s.get("stance") or {}).items() if v != "neutral"}
s["verdict"] = nonneutral
```
`node_brief` returns `{id, type, label, integration, stream}` — the minimal citation anchor the downstream synthesis needs. `verdict` strips neutral votes, leaving only the hypothesis alignments the node actively takes a position on.

**Step 5 — Tally hypotheses and collect frontier hints** (lines 123–130):
```python
hyp_tally = _tally(survivors, hypotheses)
hints = []
for s in survivors:
    hints.extend(s.get("suggest_next", []))
```
`suggest_next` is aggregated from all survivor hint lists (each juror's optional next-hop suggestion, deduplicated in `jury._fold_votes`). `list(dict.fromkeys(hints))[:12]` preserves first-seen order and caps at 12 to prevent frontier explosion.

**Return shape** (lines 127–132):
```python
{
    "survivors": sorted(survivors, key=lambda r: -r.get("ml_score", 0.0)),
    "hyp_tally": hyp_tally,
    "suggest_next": list(dict.fromkeys(hints))[:12],
    "stats": dict(stats),
}
```
Survivors are returned **sorted descending by ml_score** so downstream consumers see the strongest-evidence nodes first without an extra sort pass.

`stats` counter contains: `judged`, `vote_errors`, `all_votes_failed`, `passed_ml`, `passed_consensus`, `passed_span`, `survivors_pre_dedup`, `survivors`, `rescued_subfloor`.

---

### `__main__` block (lines 135–165)

An end-to-end smoke test that chains together `graph.load()` → `scope.scope()` → `scope.prelim_hypotheses()` → `ppr.ppr_recall()` → `score.score_nodes()` → `jury.judge()` → `reduce()`, printing the funnel stats, hypothesis scoreboard (sorted by score), and top-18 survivors with their ml scores, consensus fractions, dup counts, and verdict stances. Runs as `python3 -m brain.read.reduce`.

---

## Data in → Data out

### Inputs

| Parameter | Source | Shape |
|---|---|---|
| `jury_results` | `jury.judge()` | `list[dict]` — per node: `id`, `consensus` (float), `votes` (list), `stance_counts` ({hyp_id: {confirm, refute}}), `span_grounded` (bool), `suggest_next` (list[str]), `vote_errors` (int) |
| `ml_scores` | `score.score_nodes()` | `{node_id: float}` — EmbeddingGemma cosine against query embedding |
| `kg` | `graph.KnowledgeGraph` | In-memory graph object; `kg.get(id)["emb"]` = L2-normalized 768-d numpy vector; `kg.node_brief(id)` = citation dict |
| `hypotheses` | `scope.prelim_hypotheses()` | `list[{id, text}]` |
| `trace` | caller-controlled | `dict` or `None`; populated in-place if provided |
| `ml_floor_exempt` | `investigate_all` Phase 2 rescue path | `set[node_id]` or `None` |

### Outputs

| Key | Type | Consumer |
|---|---|---|
| `survivors` | `list[dict]` sorted desc by `ml_score` | R5.5 event scan, R6 frontier, R7 PCST bound, R8/R9/R10 reasoning, R11 NLI gate, final answer metadata |
| `survivors[i]["brief"]` | `{id, type, label, integration, stream}` | Synthesis citations |
| `survivors[i]["verdict"]` | `{hyp_id: stance}` (non-neutral only) | R8 hypothesize, R9 debate |
| `survivors[i]["dup_count"]` | `int` | Frequency signal in synthesis |
| `hyp_tally` | `{hyp_id: {text, confirm, refute, score}}` | R8 hypothesis ranking, R5 stage card detail |
| `suggest_next` | `list[str]` (max 12, order-preserving dedup) | R6 frontier expansion seeds |
| `stats` | `Counter → dict` | R5 progress stage event ("144 judged → 33 consensus → 12 survivors") |

---

## The moat

**The core product claim: "the AI reasons over dozens of grounded facts, not 2,000 raw nodes."** `reduce.py` is the mechanism that makes this true. Without it, the LLM synthesis stage would receive the full recall pool — the "hallucinate from a pile" failure mode named explicitly in the module docstring. Every competitor building RAG-based investigation tools faces this problem; most solve it with a single cosine-similarity threshold, which is gameable by confident-sounding but groundless text. The three-gate design in `reduce.py` is different in a specific way:

1. **The ML floor alone is not the gate.** The EmbeddingGemma cosine score (`ml_score`) is a fast, deterministic filter, but it measures textual similarity to the query, not whether the node is grounded. A node about "checkout payments" will score well for a checkout query regardless of whether it says anything factual. The consensus filter and span-grounding lock are what prevent confident-but-empty nodes from passing.

2. **The span-grounding lock is a receipt requirement.** `pass_span = bool(r.get("span_grounded"))` rejects any node where the jurors did not produce a verbatim quote from the actual node text. This is enforced by `jury._fold_votes`: a juror's vote counts as "grounded" only if the `evidence_span` field is non-empty. A node that the LLM jury rates "relevant" but cannot quote is treated as ungrounded and dropped. This directly prevents the failure mode where an LLM says "this seems relevant" without being able to point to the text that makes it relevant.

3. **The 2/3 consensus threshold makes the swarm robust to one bad juror.** With 3 ministral-3b jurors per node, one noisy or mistaken vote cannot push a borderline node through. `consensus = grounded_relevant / valid_votes`; a node needs at least 2 of 3 valid grounded-relevant votes to pass. This is a counts-based gate, not a probability — it does not compound errors.

4. **All three gates are arithmetic, not probabilistic.** No LLM is invoked in `reduce.py`. The funnel is deterministic: same jury results + same ml scores → same survivors, always. Combined with the prelim-hypothesis cache (which stabilizes the jury input), this makes run-to-run survivor sets identical on the same data.

5. **The dedup step closes the "same fact four times" amplification failure.** Without cosine dedup at 0.95, the same signal appearing in slightly different forms across the graph (a Jira comment + a Slack message + a Zendesk ticket all about `promo-code v2.2.1`) would each make it through the gate and each be cited in the synthesis. The LLM would over-weight repeated evidence as if it were independent corroboration. `_dedup` collapses these into one representative (highest ml_score wins) and attaches `dup_count` so the downstream model sees the frequency without seeing fabricated independence.

6. **The Phase 2 `ml_floor_exempt` rescue path preserves recall without lowering the floor globally.** When the banded cascade enables wide recall, the top-K sub-floor nodes are juried AND their ml-floor check is waived — but the consensus and span-grounding gates still apply. This means the rescue path cannot introduce ungrounded nodes; it only gives the jury a chance to surface a node that happened to sit just below the cosine floor for the query embedding.

7. **The hypothesis scoreboard converts surviving evidence into a ranked prior for R8.** Rather than asking the LLM to derive root-cause priorities from scratch over 30 node briefs, `_tally` pre-computes which hypotheses the survivors collectively confirm versus refute. R8 receives a hypothesis with `score=+8` already labeled as the dominant one. This reduces the reasoning burden on the generative model and makes the output more stable.

8. **The drop-trace is zero-cost when not needed.** `trace is None` is the default production path; the trace dict is only populated when the caller passes one for gap-G9 diagnostics. The `if trace is not None` check is evaluated at Python speed (a single pointer comparison) — no serialization, no logging, no overhead on normal runs.

---

## Website angle

- **"Thousands of data points, ~12 grounded facts."** Atmos' three-gate funnel (ML confidence + jury consensus + verbatim evidence lock) reduces a 2,000-node recall pool to a handful of provenance-backed signals before the AI sees any of it — so the final answer is reasoned, not retrieved.

- **"The AI can't hallucinate what it was never shown."** Every node that reaches the synthesizer must carry a verbatim quote from the source record as its ticket of admission. Nodes the jury found "plausible but unquotable" are rejected at the span-grounding gate — a concrete mechanism that no prompt-engineering workaround can replicate.

- **"Same query, same answer — every time."** The entire reduce stage is pure arithmetic: no LLM, no randomness, no network calls. Combined with the upstream determinism (temp=0 jury, prelim-hypothesis cache), the survivor set is provably stable across re-runs on the same data.
