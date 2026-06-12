# Read Path · Recall + Node-Jury + Bound (R3–R7)

## Thesis

The Recall + Node-Jury + Bound subsystem is the mechanism that makes Atmos's "why?" answer both honest and affordable. Starting from a knowledge graph of ~2,000+ signals across 18 integrations, it must deliver a reasoner roughly 30–50 grounded, connected facts in under a minute — without hallucinating connections, without missing the Stripe telemetry the topic system never topicized, and without spending a 120B-model budget on candidates that cannot quote their own evidence. The subsystem achieves this by chaining four architecturally distinct layers: a five-lens recall builder that opens the 71% of signals structurally excluded from topic membership (recall_universe); a trust-weighted Personalized PageRank engine that traverses entity edges across tool boundaries to rank ~200 structural candidates (ppr); a deterministic EmbeddingGemma cosine scorer that pre-filters the pool before any LLM inference (score); a Ministral-3B jury swarm of up to 600 micro-verdicts where every non-neutral stance requires a verbatim substring from the source record — a hallucination floor enforced in code, not in trust (jury + reduce); and a Prize-Collecting Steiner Tree step that stitches the ~30 survivors into a connected evidence chain, routing bridges through the most-trusted KG edges and guaranteeing that no jury-validated node is silently dropped (bound). The combined result is that the synthesis model reads dozens of provenance-backed facts connected by grounded entity edges rather than thousands of raw nodes — and the same query on the same KG snapshot produces the identical survivor set every time.

---

## Architecture & data flow

The subsystem sits between the scoping stage (R2/R3 topic cosine + anchor extraction in `scope.py`) and the reasoning stages (R8 hypothesize, R9 debate, R10 synthesis). All five modules are pure-read; nothing in this subsystem writes a byte to ArcadeDB or `signal_clean`.

```
scope.py (R2/R3)
  └─ scope_signals (topic set)
  └─ anchors (entities + signals from the query)
  └─ per_subq (per sub-question seeds)
  └─ query_emb (768-d EmbeddingGemma vector, embedded ONCE here)
        │
        ▼
recall_universe.py (R3 extension)
  ├─ lens_text     → global kNN cosine ≥ 0.45, k=200
  ├─ lens_reference→ regex literal IDs in query → substring scan
  ├─ lens_integration→ all signals for named tool(s)
  ├─ lens_entity   → 2-hop BFS on SHARED_ENTITY / MENTIONS / REL_ edges
  └─ lens_time     → densest-window timestamps ± 72 h
  → recall_universe (set ≤ 5,000; strict superset of scope_signals)
        │
        ▼
ppr.py  (R4 — ppr_recall)
  ├─ networkx.pagerank per sub-question, alpha=0.85,
  │    edge weight = trust / (1 + ln(1+deg))^PPR_HUB_PENALTY
  ├─ normalize-then-sum merge across sub-questions
  ├─ anchor guarantee (score 0.0 for disconnected anchors)
  └─ append recall_universe at score 0.0  (RECALL_WIDE=1)
  → pool [(node_id, merged_score)], ≤ 200 + wide nodes
        │
        ▼
score.py  (R5 pre-filter)
  ├─ cosine(query_emb, node_emb) via KGSnapshot.cosine_to()
  │    — same EmbeddingGemma model, same 768-d space, deterministic
  ├─ pre-filter: drop node_ids where ml_score < JURY_SCORE_FLOOR (0.45)
  └─ fused rank = ml + 0.35×ppr + 0.10×time_decay  (orders jury queue)
  → ml_scores {node_id: float}
        │
        ▼
jury.py  (R5 — banded cascade, ≤ 600 calls)
  ├─ build_user: per-node prompt (label + integration tag + ≤6 edge summaries + text ≤1200 chars)
  ├─ _SYSTEM: grounding lock ("confirm/refute REQUIRES verbatim evidence_span")
  ├─ llm.judge_batch: async fan-out over 3 Mistral keys,
  │    AIMD token buckets, per-vote seeds temp=0
  └─ _aggregate: grounded_relevant = relevant AND span validated;
       consensus = grounded_relevant / valid_votes;
       majority stance per hypothesis (strict >50%)
  → list[{id, consensus, stance, evidence_span, suggest_next}]
        │
        ▼
reduce.py  (R5 gate)
  ├─ gate: ml_score ≥ 0.45 AND consensus ≥ 2/3 AND span_grounded
  ├─ _dedup: greedy cosine dedup at 0.95 (same fact, different citations → one representative)
  ├─ _tally: hypothesis scoreboard (confirm − refute per hyp → ranked prior for R8)
  └─ suggest_next: aggregated frontier hints (≤ 12, order-preserving dedup)
  → survivors (~10–30 distinct grounded facts), hyp_tally, suggest_next, stats
        │
        ▼
ppr.py  (R6 — frontier expansion from survivors)
  ├─ accumulate neighbor scores weighted by survivor.ml_score × edge_trust
  ├─ frontier fidelity guard: signal nodes outside allowed_signals dropped
  └─ semantic nudge: embed(suggest_next hints) × 0.3 cosine bonus
  → frontier seeds for next PPR wave (≤ FRONTIER_WAVES=3)
        │
        ▼
bound.py  (R7 — PCST)
  ├─ terminals = all jury survivors (sacred, never capped)
  ├─ per-component Steiner tree (networkx approximation,
  │    weight="cost", cost = 1/trust)
  ├─ bridge cap: budget = max_nodes − |terminals|, floor = BOUND_MIN_BRIDGES (5)
  ├─ bridge rank = adj_prize desc, degree desc, node_id tiebreak (deterministic)
  └─ orphan pruning: iteratively remove bridges connecting < 2 selected nodes
  → bd {nodes, edges (with evidence_span + confidence), roles, stats}
        │
        ▼
R8 hypothesize · R9 debate · R10 synthesis
  (reason over ≤ 50 nodes + explicit edge provenance)
```

**Shared resources:** all five modules operate on the `KGSnapshot` (the in-memory serialized view of ArcadeDB `atmos_kg`, loaded once per investigation from a signature-validated pickle in `~/.cache/atmos_kg/`). The same 768-d EmbeddingGemma vectors embedded at write time are reused here — zero per-investigation model reloading for the cosine stages.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [recall_universe.py](files/read_recall_jury/recall_universe.md) | R3 extension — five independent lenses widen the topic-bounded candidate pool | Reaches the 71% of signals (structured telemetry) topology excludes from topics, with zero LLM calls and full determinism |
| [ppr.py](files/read_recall_jury/ppr.md) | R4 + R6 — Personalized PageRank recall + post-jury frontier expansion | Traverses SHARED_ENTITY / REL_ edges to surface cross-integration evidence a keyword search cannot find, with frontier fidelity to prevent topic drift |
| [score.py](files/read_recall_jury/score.md) | R5 pre-filter — deterministic EmbeddingGemma cosine scorer | Provably loss-free 30–50% reduction in jury calls before a single Mistral token is spent |
| [jury.py](files/read_recall_jury/jury.md) | R5 — Ministral-3B swarm, categorical stance, grounding lock | A juror that cannot quote the source verbatim cannot take a non-neutral position — hallucination floor in code |
| [reduce.py](files/read_recall_jury/reduce.md) | R5 gate — three-filter funnel: ML floor + consensus + span grounding | All three gates are arithmetic, not probabilistic; the survivor set is provably identical on the same data |
| [bound.py](files/read_recall_jury/bound.py.md) | R7 — Prize-Collecting Steiner Tree evidence chain | Adds only KG-grounded bridge nodes while guaranteeing every jury survivor is preserved |

---

## Deep dive

### recall_universe.py

`recall_universe.py` exists to solve a structural exclusion problem: the write-path topic assignment gate (`TOPIC_POPULATE_MIN_WORDS` / `TOPIC_POPULATE_MIN_TEXT_LEN`) deliberately rejects structured telemetry signals (Stripe charges, Amplitude events, PostHog logs) from topic membership to prevent noisy geometry-on-stubs. The correct decision for write-time quality becomes a reachability problem at read time — 71% of signals are invisible to a topic-bounded investigator no matter how relevant they are. The module unions five purely deterministic lenses into a set that is guaranteed to be a superset of the topic set: `_lens_text` (global cosine kNN at RECALL_TEXT_MIN_COSINE=0.45, k=200); `_lens_reference` (regex literal IDs — PR numbers, Jira keys, git SHAs — scanned as substrings); `_lens_integration` (all signals for named tools); `_lens_entity` (2-hop BFS on SHARED_ENTITY / MENTIONS / REL_ edges from anchor entities); and `_lens_time` (densest-contiguous-window timestamps ± 72 hours). Every over-cap sorts by `(-cosine_to_query, node_id)` — a Phase 3 determinism fix replacing set-iteration-order breaks that produced different candidates run-to-run.

The cleverest piece is `_densest_window`: instead of `[min(anchor_times), max(anchor_times)]`, it finds the shortest contiguous span covering `ceil(0.75 × n)` anchor timestamps (sliding-window minimum, O(n)). This means one stale cosine-close anchor from three months ago cannot stretch the window to flood the pool with thousands of unrelated background records. The final `_cap_by_cosine` always preserves the topic set in full before filling remaining slots — flag-off (`RECALL_WIDE=0`) reproduces the pre-wide path byte-identically.

### ppr.py

`ppr.py` runs Personalized PageRank from the R3 per-subquestion seeds (each subquestion has its own anchor set) and merges the results into one ~200-node candidate pool. The merge strategy is normalize-then-sum: each subquestion's scores are divided by their own maximum before summing, so a node that is top-ranked in two subquestions scores 2.0 — cross-cutting evidence (mentions both the deploy time and the promo error) naturally floats above single-subquestion evidence. The PPR graph's edge weights are `trust / (1 + ln(1 + degree))^PPR_HUB_PENALTY`, computed once at KG load, so a generic entity like `checkout-service` (degree ~300) does not overwhelm the walk. The `sorted(univ)` call when appending the wide-recall set is not cosmetic — Python set iteration order is non-deterministic, and this call ensures the pool order is identical run-to-run.

The post-jury `frontier` function (R6) expands from survivor nodes, weighting neighbor scores by `survivor.ml_score × edge_trust`. Its frontier fidelity guard (`if allowed_signals is not None and kg.is_signal(nbr) and nbr not in allowed_signals: continue`) enforces a hard design principle from the spec: expansion cannot leave the entered topic communities. Without it, a single MENTIONS edge from a survivor to a high-degree entity would pull in all ~300 signals connected to that entity — including Datadog monitors and Slack threads from unrelated features. Entity nodes are deliberately exempt from this guard because they are the cross-tool glue. A soft semantic nudge (0.3 × cosine to the embedded `suggest_next` hints from surviving jurors) steers the next PPR wave toward where the jury indicated evidence is concentrated, without hard-routing and without fabrication risk.

### score.py

`score.py` is a single-responsibility module: assign every PPR candidate a deterministic relevance float before any LLM sees it. The query vector is embedded exactly once upstream in `scope.py` and reused here — re-embedding per call would introduce floating-point drift. `score_nodes` computes `max(0.0, kg.cosine_to(query_emb, nid))` rounded to 4 decimal places for every candidate node, using the same shared 768-d EmbeddingGemma space that holds both write-time node embeddings and query-time vectors. Measured on real checkout-incident data: relevant nodes score 0.55–0.68, unrelated nodes 0.28 — placing the `JURY_SCORE_FLOOR = 0.45` calibration on the confirmed "unrelated" boundary. The pre-filter that drops sub-floor nodes before jury dispatch is provably loss-free: `reduce.py`'s gate requires `ml_score ≥ JURY_SCORE_FLOOR` as a necessary condition, so any node below the floor cannot survive regardless of jury verdict. The module also supports a `FlagEmbedding.FlagReranker` cross-encoder path (opt-in via `JURY_SCORER="cross-encoder"`), with a double-checked lock for thread-safe lazy init and two independent cosine fallback points — the standard sentence-transformers CrossEncoder head was measured to produce ~0 score separation on the project's real data and was not used.

### jury.py

`jury.py` implements the Node-Jury (R5): a swarm of Ministral-3B jurors that each read exactly one KG node in isolation and emit a categorical verdict. The system prompt's Rule 3 is the grounding lock: "Any 'confirm' or 'refute' REQUIRES an evidence_span: a short phrase copied VERBATIM — exact characters — from the NODE TEXT below. If you cannot copy such a quote, you MUST use 'neutral' and an empty evidence_span." This is enforced twice — once as a prompt instruction and once in `_grounded`, which independently validates the span as a case-insensitive whitespace-normalized substring of the actual node text. In `_aggregate`, any vote where the stance is non-neutral but the span fails `_grounded` is overridden to neutral before consensus is computed; the consensus itself is `grounded_relevant / valid_votes` where `grounded_relevant` counts only votes that were simultaneously `relevant=True` AND `is_grounded=True`. A node where all three jurors said "relevant" but none quoted anything scores 0.0 consensus and is rejected by `reduce`.

Each juror's system prompt limits context to one node, one question, and `≤6 edge summaries` capped at 280 max tokens per response — cheap, fast, parallelizable. When `JURY_VOTES > 1`, each vote uses a distinct seed (`LLM_SEED + v × JURY_VOTE_SEED_STRIDE`) so multiple votes are genuinely independent samples rather than identical copies of a fixed-seed call (a prior audit caught that 3 identical seeds produced 3 identical byte-for-byte votes, defeating the purpose of a jury). The async fan-out in `llm.judge_batch` runs across three independent Mistral API keys with per-key AIMD token buckets and a load-aware dispatcher, delivering zero 429s at ~590–607 calls per investigation.

### reduce.py

`reduce.py` is the model-free funnel that converts jury results into the grounded survivor set the reasoner actually sees. Its three-gate contract is exact and sequential: `ml_score ≥ JURY_SCORE_FLOOR (0.45)` — a measurement, not an opinion; `consensus ≥ JURY_CONSENSUS (2/3)` — a vote count; `span_grounded = True` — the receipt requirement. All three are arithmetic; the function contains no LLM calls and no randomness. The near-duplicate dedup step (`_dedup` at cosine ≥ 0.95) uses L2-normalized dot products and always makes the highest-ml_score node the cluster representative, preventing the same finding cited from a Jira comment + a Slack message + a Zendesk ticket from appearing as three independent pieces of corroboration. Surviving nodes are returned sorted descending by ml_score, each annotated with `brief` (citation anchor) and `verdict` (non-neutral stances only). The `_tally` scoreboard pre-computes `confirm − refute` per hypothesis across all survivors, giving R8 a ranked prior rather than asking the LLM to derive priorities from scratch.

The `ml_floor_exempt` rescue path (Phase 2) allows the caller to explicitly waive the ml-floor check for a set of top-K sub-floor nodes from the wide recall, giving the jury one chance to surface a signal that sits just below the cosine floor for the query embedding. The consensus and span gates still apply — the rescue path cannot introduce ungrounded nodes, it can only extend reach.

### bound.py

`bound.py` transforms the jury's flat ~30-node survivor set into a connected, walkable evidence subgraph via a Prize-Collecting Steiner Tree approximation. Survivors are terminals — the sacred invariant that closes a silent-drop bug in the prior design (which applied `ordered[:max_nodes]` before stitching, silently excluding low-ranked survivors). The entire `max_nodes=50` budget is allocated to Steiner bridges; a `BOUND_MIN_BRIDGES=5` floor guarantees at least five connectors even when terminals alone fill the budget. Per-component Steiner trees are run with `weight="cost"` where `cost = 1/trust`, and the trust ladder (`REFERENCES=1.0 > SHARED_ENTITY=0.9 > REL_=0.8 > MENTIONS=0.7 > SIMILAR_TO=0.5 > TEMPORAL_NEAR=0.4`) means the tree naturally routes through the most grounded available path — a `SHARED_ENTITY` bridge between a GitHub commit and a Stripe charge is preferred over a `TEMPORAL_NEAR` bridge between the same pair.

Bridge ranking uses `(-adj_prize, -degree, node_id_string)` as its sort key, with the string node ID as the final tiebreaker — making bridge selection deterministic regardless of Python's non-deterministic set iteration order. After ranking, orphan pruning iteratively removes bridges connecting fewer than two selected nodes (dangling stubs left by pruning their own neighbors), converging when no further removals fire. Every output node gets a role: `terminal`, `bridge`, or `off_graph` (survivors with no KG edges, kept for the reasoner but not stitched in). Every edge in the output carries `evidence_span` and `confidence`, giving downstream R8/R10 the full provenance chain rather than a flat node list.

---

## Moats in this subsystem

- **71% reachability without topic coverage.** `recall_universe`'s five-lens union finds structured telemetry (Stripe charges, Amplitude events) that the write-path topology correctly excludes from topics; no competing system based on topic-only scoping can surface this data without abandoning the topic quality gate. Proof: the lens_text path uses the same enriched 768-d vectors the write path computed — the geometry is already there; only the gate was keeping them out.

- **Cross-tool evidence linkage via entity graph, not vocabulary.** PPR walks `SHARED_ENTITY` and `REL_` edges; `v2.2.1` mentioned in a GitHub commit and `v2.2.1V` in an Amplitude event resolve to the same entity node (§2.ER) and are reachable from each other with zero vocabulary overlap. A purely vector-similarity system would score them as distant signals. Proof: the PCST step adds the version entity node as a bridge with `SHARED_ENTITY` edge and `confidence` — an explicit receipt, not an inferred link.

- **Hallucination floor by construction, not policy.** `_grounded` validates every non-neutral juror stance as a case-insensitive substring of the actual node text; `_aggregate` overrides non-grounded stances to neutral before the consensus fraction is computed. A juror that cannot quote its source cannot influence the verdict. Proof: a node where all three jurors said "relevant" but none produced a span scores `consensus=0.0` and fails the reduce gate.

- **Provably loss-free pre-filtering.** `reduce.py` requires `ml_score ≥ 0.45` as a necessary (not just sufficient) condition for survival, so dropping sub-floor nodes before jury dispatch is mathematically equivalent to jurying them and rejecting them all. Measured: 28–50% call reduction at zero change to the survivor set. Proof: the gate logic is `pass_ml AND pass_cons AND pass_span` — without `pass_ml`, the other two cannot save a node.

- **Run-to-run determinism across all five modules.** Every over-cap in recall_universe sorts by `(-cosine, sid)`; PPR's wide extension uses `sorted(univ)`; bridge ranking uses string node ID as tiebreaker; reduce's dedup sorts by ml_score; hypothesis cache stabilizes jury input. The collective result is that the same query on the same KG snapshot produces an identical survivor set after the first run (cache hit). Proof: the Phase 3 determinism audit closed five specific non-deterministic set-iteration paths, each independently capable of causing run-to-run survivor-count variance.

- **Survivors are sacred across budget constraints.** `bound.py` allocates the entire node budget to bridges, never to terminals — the jury's validated findings cannot be silently dropped by a capacity cap. Proof: the pre-Phase-3 `ordered[:max_nodes]` bug was an audit-proven regression; the `off_graph` category in the output explicitly preserves survivors that have no KG edges.

- **Cost discipline: 3B model on breadth, 120B on depth.** 590–607 Mistral-3B calls per investigation at ~37 RPS across three keys account for ~41s at near-zero per-call cost; the 120B gpt-oss model sees only the ~35 survivors. Sending 600 calls to a 120B model would be 20–40× more expensive and slower. Proof: Phase 2 measured 590–607 calls, 0× 429 errors, 41.8s jury time.

- **Frontier fidelity prevents hallucination by graph adjacency.** The `allowed_signals` guard in `ppr.frontier` prevents expansion from leaving the entered topic communities through a high-degree entity hop. Without it, a `checkout-service` entity (degree ~300) would admit Datadog monitors and Slack threads from unrelated features. Proof: this was measured, closed, and included in the anti-hallucination audit as a tested lock.

---

## For the website

**"Atmos reasons over your 18 tools' data as a single connected graph — even the records no topic could describe."**
The investigator's recall layer uses five independent graph lenses to reach structured telemetry (failed charges, funnel events, error spikes) that topic-based systems structurally exclude. Every candidate is reachable via an auditable path: entity edge traversal, timestamp window, cosine similarity, or literal reference — not an LLM guess.

**"The AI can only quote sources it can actually point to."**
Before any evidence reaches the synthesis model, each record must pass a three-gate funnel: a deterministic ML confidence floor, a 2/3 jury-consensus threshold, and a verbatim-span grounding lock enforced in code. A juror that cannot copy an exact phrase from the source text cannot render a non-neutral verdict. The result: every cited finding is traceable to a specific text span in the source integration.

**"Same question, same answer — every time."**
Temperature=0, per-vote fixed seeds, sorted recall pools, and a prelim-hypothesis cache make the survivor set byte-identical across re-runs on the same knowledge graph snapshot. There is no lucky-run variance in what gets reported to your PM.

**"600 cheap micro-verdicts, not one expensive guess over 2,000 records."**
The Node-Jury fans out 600 Ministral-3B calls across three API keys in parallel, spending ~42 seconds to collapse a 200-node candidate pool to ~35 grounded survivors. The 120B reasoning model sees only those survivors. The cost difference versus running the 120B model on every candidate is 20–40×.

**"Evidence chains, not evidence dumps."**
After the jury validates ~30 survivors, the Prize-Collecting Steiner Tree adds only the minimal set of KG-proven bridge nodes needed to connect them — paths routed through the most-trusted edge types (explicit cross-tool entity resolution and NLI-verified relation triples preferred over temporal proximity). Every bridge carries its own provenance receipt. The synthesizer reasons over a connected evidence chain, not a flat list.
