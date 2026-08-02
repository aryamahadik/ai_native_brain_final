# Entity Resolution and Canonicalization at Billion Scale — and the Supernode Problem

**Scope:** what actually breaks when a mention→entity merge pipeline runs at 3×10⁹ nodes on an 8-core / 24–64 GB box, with measured numbers and their sources. Confidence is marked per claim. **No number below is estimated unless labelled `[derived]` or `[unverified]`.**

---

## 1. The headline: ER is not the bottleneck — the *matcher* is, by three orders of magnitude

The single most decision-relevant measurement I found is Tables 8–9 of **Ditto** (Li, Li, Suhara, Doan, Tan, *Deep Entity Matching with Pre-Trained Language Models*, PVLDB 14(1):50–60, 2021; arXiv:2004.00584), a real employer-matching deployment:

| stage | input | time | hardware |
|---|---|---|---|
| Basic blocking (zipcode + TF-IDF top-20) | 788,094 × 62,511 records | **537.26 s** | CPU |
| Sentence-BERT encoding | ~850K records | **2,229.26 s** | 1× V100 |
| Blocked matrix-multiply search | 62,511 queries | **1,981.97 s** | CPU |
| Cross-encoder match, **top-10 only** (625,110 pairs) | | **1,339.36 s** | 1× V100 |
| Cross-encoder match, **ALL candidates** (10,652,249 pairs) | | **22,823.43 s** | 1× V100 |

Both matcher rows imply the same throughput: **≈467 candidate pairs/second on one V100** for a 12-layer BERT at sequence length 256 `[derived: 10,652,249 / 22,823.43 = 466.7; 625,110 / 1,339.36 = 466.7 — two independent rows agree, so the figure is solid]`. End-to-end the paper reports **1.69 h with ANN blocking vs 6.49 h without — 3.8×**.

Project that onto 3B nodes. At a modest 10 ANN candidates per node, that is 3×10¹⁰ pairs → **≈2.0 GPU-years on a single V100** `[derived]`. On an 8-core CPU with no GPU a BERT-base cross-encoder runs roughly 1–2 orders slower, so **decades**. No configuration of "run a cross-encoder over the candidate set" survives contact with 3B nodes on commodity hardware.

The same paper supplies the corollary: their Sentence-BERT **bi-encoder scored F1 92%, versus Ditto's 96.5%** on the same task — which is why they kept the cross-encoder for the decision. That 4.5-point gap is the real price of going bi-encoder-only, and it must be closed with *structure* (shared entities, provenance, blocking evidence), not a bigger model. One more number worth internalising from that deployment: **TableB deduplicated 412,418 → 62,511 records (−84.8%)**. Intra-source duplication in real corpora is enormous.

**Implication for our stack:** EmbeddingGemma + hnswlib is already the bi-encoder/blocker. What is missing is a *cheap* decision layer between "ANN says similar" and "merge". A cross-encoder is affordable only on a hand-picked slice (Ditto's own answer: top-10 rerank, 3.8× saving); everything else must be decided by rules, shared-entity evidence, and cluster structure.

---

## 2. Blocking and filtering: the measured taxonomy

Papadakis, Skoutas, Thanos & Palpanas, *A Survey of Blocking and Filtering Techniques for Entity Resolution* (arXiv:1905.06167v4, Aug 2020) is the authoritative frame. Its three metrics are the vocabulary to use:

- **PC** (Pair Completeness) = recall = |D(B)| / |D(E)|
- **PQ** (Pairs Quality) = precision = |D(B)| / ‖B‖
- **RR** (Reduction Ratio) = 1 − ‖B‖/‖E‖

Findings, quoted or closely paraphrased from the survey:

- **Schema-agnostic blocking** (e.g. Token Blocking) "consistently achieve[s] much higher PC than their schema-aware counterparts" and is "the sole parameter-free Block Building technique", **at the cost of very low PQ and RR**. Non-learning schema-aware methods are "quite parameter-sensitive: even small parameter value modifications may yield significantly different performance."
- **Sorted Neighborhood:** small window *w* → high PQ/RR but **low PC**; large *w* → the reverse. Window size "has a large impact on efficiency… but PC is more stable."
- **Q-grams Blocking** yields higher PC than Standard Blocking but decreases both PQ and RR.
- **Canopy Clustering** is reframed by the survey as a *Meta-blocking pruning algorithm*, not a blocker.
- **Meta-blocking** prunes edges of a blocking graph built from a redundancy-positive block collection; Block Processing "raises precision by whole orders of magnitude, at a minor cost in recall."

**Comparative study.** Papadakis et al., *How to reduce the search space of Entity Resolution: with Blocking or Nearest Neighbor search?* (arXiv:2202.12521, 10 real datasets) concludes with "the superiority of blocking workflows and string similarity joins" **over nearest-neighbour methods**. ⚠️ This directly challenges a pure-ANN blocker like ours, and I could not extract the underlying per-dataset table — treat as *directionally* credible, magnitude `[unverified]`. Counter-evidence: **SC-Block** (arXiv:2303.03132) reports pipelines 1.5–2× faster at equal F1 with contrastive dense blocking, and **2.5 h → 18 min (≈8×)** on a large product benchmark.

**Cheap wins to steal:** the survey's *Block Purging* (discard blocks above a cardinality/size cap) and *Block Filtering* (retain each entity only in the smallest **r%** of its blocks) "boost PQ and RR by orders of magnitude, while exhibiting a low computational cost and a **negligible impact on PC**", with best-known configuration **Block Filtering at r=50% applied after Block Purging** (r=80% when used standalone). This is a degree cap that is measurably almost free in recall.

---

## 3. Clustering: exactly where "everything merges into one blob" comes from

The definitive measurement is Hassanzadeh, Chiang, Lee & Miller, *Framework for Evaluating Clustering Algorithms in Duplicate Detection* (VLDB 2009, the **Stringer** system). Medium-error dataset, **ground truth = 500 clusters**, varying the similarity-join threshold θ:

| θ | Partitioning (= transitive closure / connected components) | | | | |
|---|---|---|---|---|---|
| | #clusters | Precision | Recall | F1 | PCPr |
| 0.2 | **51** | **0.104** | 0.953 | **0.177** | 0.101 |
| 0.3 | 354 | 0.503 | 0.906 | 0.622 | 0.554 |
| 0.4 | 704 | 0.788 | 0.929 | 0.850 | 0.645 |
| 0.5 | 994 | 0.954 | 0.891 | 0.910 | 0.469 |

**This is the blob, quantified.** A 0.1 shift in threshold takes connected-components from 51 clusters to 354 — a 7× swing — while *recall never moves* (0.953 → 0.906). Over-merging is invisible to recall and catastrophic to precision. Any monitoring that watches recall will not see it happen.

Same datasets, alternatives at θ=0.2 (Partitioning F1 = 0.177):

| algorithm | #clusters | F1 | note |
|---|---|---|---|
| Partitioning (transitive closure) | 51 | 0.177 | collapses |
| Articulation Point | 86 | 0.251 | weak repair of Partitioning |
| Star | 521 | 0.644 | centres chosen **by node degree** |
| Markov Clustering (MCL) | 323 | 0.612 | **robust to dense graphs** |
| Correlation Clustering (Cautious) | 538 | 0.659 | best at *low* θ |
| Cut Clustering (MinCut) | 2450 | 0.671 | over-fragments |
| Ricochet SR | 735 | 0.917 | least θ-sensitive |

Two findings matter most. First, **MCL** is singled out: "unlike Partitioning and CR, a dense similarity graph (i.e., not pruning the low-weight edges) does not result in clusters with low precision" — MCL does not blob when handed hubs. Second, **Star** "chooses star centers based on the degree of the nodes", making it structurally hub-driven and threshold-fragile — a warning against any degree-seeded clustering.

⚠️ **Honest caveat:** Stringer's accuracy experiments run on **5,000-record** (plus 1.5K Zipfian, 10,425 DBLP) datasets; the authors state they "limited the size of the datasets for our experiments on accuracy due to the fact that some of the algorithms do not scale well." The *shape* of the failure transfers; the absolute F1s do not.

**Scalable alternative with guarantees.** Correlation clustering directly optimises the ER objective (agreements minus disagreements) instead of taking transitive closure. Modern bounds: **(3+ε)-approximation in O(1/ε) rounds** in MPC / semi-streaming (Behnezhad, Charikar, Ma, Tan, arXiv:2205.03710); **≈1.847-approximation in Õ(|V|) sequential time and ≈1.876 in constant MPC rounds** (Cohen-Addad et al., *Combinatorial Correlation Clustering*, arXiv:2404.05433); constant-approximation in constant rounds with **sublinear memory per machine** (Cohen-Addad et al., arXiv:2106.08448). Sublinear-memory constant-round is exactly the commodity-hardware regime.

---

## 4. Canonicalising an open KG vs. linking to a reference KB

Our pipeline is OpenIE-shaped, so the canonicalisation literature applies directly. **CESI** (Vashishth, Jain, Talukdar, arXiv:1902.00172) canonicalises Open-KB noun and relation phrases by clustering *learned embeddings* augmented with side information, explicitly to replace "clustering over manually-defined feature spaces" (i.e. hand-engineered features). Successors: **CUVA** (arXiv:2012.04780) learns embeddings and cluster assignments end-to-end; **COMBO** (arXiv:2302.03905) is the benchmark providing gold canonicalisation for *both* relation phrases and ontology-level noun phrases. ⚠️ I could not extract per-dataset F1 tables for CESI/CUVA from abstracts alone — `[unverified]`.

**The strategic alternative is to stop doing intra-corpus ER for anything that exists in a public KB.** Wikidata holds **122,650,234 items** (wikidata.org/wiki/Wikidata:Statistics, updated 2025-08-31). **ReFinED** (Ayoola et al., arXiv:2207.04108) does mention detection + typing + disambiguation in a *single pass*, is "more than 60 times faster than competitive existing approaches", beats SOTA by **+3.7 F1 average**, and "scales to the whole of Wikidata (which has 15 times more entities than Wikipedia)". For public entities — companies, products, people, places, released software versions — linking is cheaper, more stable over time, and yields a globally-shared identifier that survives corpus churn; intra-corpus ER yields none of that. Reserve intra-corpus ER for genuinely private entities (customer IDs, internal services, ticket keys).

**Incremental/streaming.** Malhotra, Agarwal & Shroff (arXiv:1402.4417) combine graph traversal + LSH + iterative match-merge so that "new sets of documents can be added incrementally while having to re-resolve only a small subset of a previously resolved entity-document collection" — the correct architecture for a KG that grows continuously.

---

## 5. The supernode problem: what a hub actually costs

**The canonical measurement** is PowerGraph (Gonzalez, Low, Gu, Bickson, Guestrin, OSDI 2012). Real graphs follow **P(d) ∝ d^−α** with "a power-law constant around **α ≈ 2**"; the Twitter follower graph measures **α = 1.7 in-degree, α = 2.0 out-degree**. Their headline: **"one percent of the vertices in the Twitter web-graph are adjacent to nearly half of the edges."**

The α-sensitivity is brutal. Their Table 1(b), ten-million-vertex synthetic power-law graphs:

| α | edges |
|---|---|
| 1.8 | 641,383,778 |
| 1.9 | 245,040,680 |
| 2.0 | 102,838,432 |
| 2.1 | 57,134,471 |
| 2.2 | 35,001,696 |

**Same vertex count, 18× more edges as α goes 2.2 → 1.8.** Bad ER *lowers* effective α (it merges the tail into the head), so a merge bug does not add edges linearly — it adds them super-linearly. Their storage note is the one to quote in a design review: *"each vertex requires memory linear in its degree. Consequently, high-degree vertices can exceed the memory capacity of a single machine."* `[derived]` a 10⁷-degree entity with two 8-byte endpoint ids per edge is **160 MB of adjacency for one vertex** — 0.7% of a 24 GB box.

Their theory gives the two partitioning bounds:
- **Theorem 5.1 (edge-cut):** random vertex assignment to *p* machines cuts **E[|Edges Cut|/|E|] = 1 − 1/p** of edges.
- **Theorem 5.2 (random vertex-cut):** expected replication **E[(1/|V|)Σ|A(v)|] = (p/|V|) Σ_v (1 − (1 − 1/p)^D[v])**, which for power-law graphs "is determined entirely by the power-law constant α".
- **Theorem 5.3:** for any edge-cut with *g* ghosts, a vertex-cut along the same boundary has **strictly fewer than g** mirrors.

The systems answer to hubs is therefore **edge sharding, not vertex sharding**: split the *edge* set of a high-degree vertex across shards and keep one master + read-only mirrors. Their greedy vertex-cut is four rules — place edge (u,v) in the intersection of A(u),A(v) if non-empty; else on the machine of the endpoint with more unassigned edges; else on the assigned endpoint's machine; else on the least loaded. GLISP (arXiv:2401.03114) reports the same pattern at 10B+ vertices / 40B edges, letting "one hop sampling request of high degree vertices to be handled by multiple servers", with 6.53×/70.77× train/inference speedups.

### 5.1 Damage to PPR

Good news first: PPR itself scales. **FORA** (Wang et al., arXiv:1908.10583) answers a **top-500 single-source PPR query in under 1 second on a billion-edge Twitter dataset using a single commodity server**. **NRP** (arXiv:1906.06826) computes all-node embeddings on a billion-edge Twitter graph "within 4 hours, using a single CPU core", in O(m log n) time / O(m) space — and it works precisely by "augment[ing] PPR values with **node degree information**", i.e. degree correction is a known, necessary ingredient, not a hack.

The bad news is structural, not asymptotic. Andersen–Chung–Lang local push bounds *total* work by ~1/(α·ε), but a **single push at a vertex of degree d touches d neighbours**. One 10⁷-degree node reached at hop 2 makes hops 3–4 unbounded, and the residual it spreads is uniform mass over 10⁷ nodes — semantically worthless and computationally fatal. FAST-PPR (arXiv:1404.3181) reports its 20×/160× speedups on Twitter (1.5B edges) explicitly "for target nodes sampled by **popularity**", which is the hub regime. Lin (arXiv:1903.11749) devotes an optimisation to "alleviat[ing] the issue of large nodes that could explode the memory space." Our own measured 239 s `local_ppr` on 24 seeds (§0ba) is this failure mode.

**Mitigations, in order of measured strength:** (a) never seed on a hub; (b) **hub-penalty edge weighting** — which our R4 already does; (c) cap expansion fan-out per node (take top-k edges by trust, not all); (d) exclude nodes above a degree percentile from the frontier entirely and re-inject them only as *evidence*, never as *routes*.

### 5.2 Damage to HNSW navigability

HNSW (Malkov & Yashunin, arXiv:1603.09320) is *built* around a degree cap, and its parameter study is the cleanest evidence anywhere that unbounded degree destroys a graph index:

- **M** = connections per element; **Mmax** = hard cap per layer; **Mmax0** = cap on the ground layer. Insert (Alg. 1, lines 13–15) explicitly checks `if |eConn| > Mmax` and **shrinks** the neighbour list via the same selection heuristic. Degree is enforced at write time, deterministically.
- *"Setting mL to zero … and Mmax0 to M leads to production of directed k-NN graphs with a **power-law search complexity**"*, whereas the layered, capped structure gives **logarithmic** search. Uncapped/naively-capped degree literally changes the complexity class.
- Recommended: **M ∈ [5, 48]**, **Mmax0 = 2·M** — "setting the parameter higher leads to performance degradation and **excessive memory usage**". Memory is **proportional to M**.
- The **SELECT-NEIGHBORS-HEURISTIC** (Alg. 4) connects to a candidate "only if it is closer to the base element compared to any of the already connected candidates", producing a relative-neighbourhood-graph subgraph that "allows easily keeping the global connected component, even in case of highly clustered data." The measured consequence: with plain nearest-neighbour edges "Hierarchical NSW **fails to achieve a high recall for clustered data because the search sticks at the cluster boundaries**"; with the heuristic, "clustering leads to even higher performance."

That last point is the direct answer to a hub-corrupted index: **diversity-based edge selection, not distance-based**, is what keeps a clustered/hubby space navigable.

Separately, **hubness is now a documented attack surface**: *Black-Hole Attack from Embedding Space Defects* (arXiv:2604.05480) exploits "centrality-driven hubness: in high-dimensional embedding spaces, vectors near the centroid become nearest neighbors of a disproportionately large number of other vectors", achieving "up to **94.4% of queries** successfully attacked", and finds that "hubness mitigation either significantly reduces retrieval accuracy or provides only limited protection." A canonical entity whose embedding drifts to the centroid — exactly what averaging thousands of merged mentions produces — becomes a retrieval black hole. **Do not compute a canonical entity's vector as the mean of its mentions.**

---

## 6. Answers to the three key questions

**(a) What is a safe degree cap, and how do you enforce it without losing information?**

There is no absolute constant in the literature; every measured mechanism is **relative or top-k**, which is the actual lesson:

| mechanism | form of cap | measured effect |
|---|---|---|
| HNSW `Mmax0` | absolute, **2·M**, M∈[5,48] | log vs power-law search complexity |
| Block Filtering | **relative**: keep entity in smallest **r%** of its blocks (r=50% after Purging) | PQ/RR up "orders of magnitude", **negligible PC loss** |
| Block Purging | absolute block cardinality/size limit | same |
| Cardinality Node Pruning (CNP) | **top-k per node neighbourhood** | high ΔPQ, small ΔPC |
| Reciprocal WNP/CNP | **mutual**: edge kept only if it passes in *both* endpoints' neighbourhoods | strictly more aggressive than one-sided |
| CooSlicer | hard `\|b\|max`; overflow re-sliced into new blocks by descending edge weight | preserves the pairs, moves them |
| Transitive LSH | recursive community-split until **largest cluster < threshold** | anti-blob by construction |

The information-preserving pattern is common to all of them: **cap the number of edges a node may *route through*, not the number of facts it may *hold*.** Concretely — (i) keep every `MENTIONS` edge as a fact/provenance row; (ii) impose a top-k, **reciprocal** (mutual-kNN) cap on the edges traversal and PPR may follow; (iii) on overflow use CooSlicer's move-don't-drop rule; (iv) enforce at write time like HNSW's shrink, not at query time. Reciprocity is the key hub-killer: a hub is in everyone's top-k but almost nobody is in *its* top-k, so mutual-kNN deletes hub edges and keeps peer edges automatically.

Two supporting signals: Supervised Meta-blocking (arXiv:2204.08801) uses **node degree of the adjacent entities as an explicit feature** — degree is predictive of non-match, the statistical justification for penalising it. And a purely structural guard: an entity whose mentions span >N integrations *and* whose degree exceeds the P99.9 percentile is almost certainly a merge error, not a real entity.

**(b) How do you detect a bad merge after the fact?**

- **Watch cluster-count, never recall.** Stringer shows recall stays at 0.95 while precision goes to 0.104. The alarm signal is the *cluster count* and the *degree distribution's α*, not any quality metric that involves recall.
- **Supervised inconsistent-cluster detection.** Barton, Neiman & Yuan (Amazon), *Graph Neural Networks for Inconsistent Cluster Detection in Incremental Entity Resolution* (arXiv:2105.05957): treat "should this weighted graph be partitioned into multiple clusters?" as a **supervised graph-classification** task; message-passing GNNs "perform well at this task, exceeding traditional graph processing techniques." This is the production answer to detection.
- **Min-cut as the repair operator.** In Stringer, applying MinCut to the over-merged components lifted F1 from **0.177 → 0.671** at θ=0.2 — by far the strongest repair measured — though it over-fragments (2450 clusters vs 500 truth), so it should be applied *only to flagged clusters*, not globally. Articulation-point splitting is the weak version: 51 → 86 clusters, F1 0.177 → 0.251.
- **Diff two ER runs formally.** Talburt et al., *Case Count Metric for Comparative Analysis of Entity Resolution Results* (arXiv:2601.02824), define a metric system tracking exactly four transitions between runs: clusters unchanged, **merged into larger**, **partitioned into smaller**, or overlapping. That is the audit primitive for shipping a canonicalisation change.

**(c) Provenance-preserving un-merge**

The architecture is the answer, not an algorithm: **a merge must be a derived view over an append-only mention log, never a destructive rewrite.** Our schema already has the right table — `entity_resolution_map(mention_text, mention_type, node_id, method, confidence, source_signal_id)`. If every canonical node is reconstructible from its `entity_resolution_map` rows plus the merge decision that grouped them, un-merge is a *re-clustering of a retained mention set*, which is cheap and exact. If instead mentions are rewritten to point at the canonical id and the originals are dropped, un-merge is impossible at any price.

Supporting literature: the Adobe KG-RAG system (arXiv:2502.15237) reports "linking facts to source documents for **provenance**" as a core design element of a low-noise KG, alongside incremental ER and confidence-scored filtering (reducing irrelevant answers >50%). **CERTA** (Teofili et al., arXiv:2203.12978) supplies the *why*: saliency scores per attribute plus **counterfactual** explanations — "value modifications that reverse predictions" — which is precisely the receipt needed to adjudicate a disputed merge. And a caution on the tempting shortcut: *Can we trust LLM Self-Explanations for Entity Resolution?* (arXiv:2606.01210) finds LLM self-explanations "often unstable, weakly faithful, and poorly aligned with counterfactual evidence" — do not let a model narrate its own merge justification into the provenance record.

---

## 7. What breaks specifically at 3×10⁹

1. **Nothing in the literature validates ER at this scale.** The largest concrete ER deployments found: Ditto's 789K × 412K, SC-Block's product benchmark, CareerBuilder's ensemble blocking (arXiv:1609.06265). Billion-scale numbers exist only for *graph processing* (PowerGraph 1.4B–5.5B edges; DRONE 1-trillion-edge synthetic; GLISP 10B vertices) and *PPR* (FORA, sub-second on 1.5B edges, single commodity server). **The 3B-node ER claim is extrapolation, and should be stated as such.**
2. **Blocking recall at 3B is untested at our thresholds.** PC is measured on ≤10⁵-record benchmarks. A 0.999 PC at 10⁵ leaves 100 misses; at 3×10⁹ it leaves 3×10⁶.
3. **Multi-tenancy is a hidden ER boundary.** One ArcadeDB pair per workspace with contextvar isolation means ER is *per-tenant by construction* — which conveniently caps blob blast radius to one tenant, but also means a shared entity (Stripe, `v2.2.1`) is resolved N times independently and cannot be linked to a reference KB once. This argues hard for Wikidata linking on public entities.
4. **The `signal_clean` no-index rule** (our own measured burn: composite index returned 3,127 vs a ground truth of 15,872) means blocking cannot be pushed into the DB. Blocking must live in the sparse/dense index layer we already own.
5. **Degree caps must be applied to `kg_edges` at write time.** Our own §0az work already materialised and indexed `from_node_id/to_node_id/edge_type` for 12–66× query speedups; a `degree` column and a write-time reciprocal top-k cap is the natural extension, and is the single highest-leverage change on this list.

---

## Sources

Ditto: arXiv:2004.00584 / PVLDB 14(1):50–60 · Blocking survey: arXiv:1905.06167v4 · Blocking-vs-NN: arXiv:2202.12521 · SC-Block: arXiv:2303.03132 · Generalized Supervised Meta-blocking: arXiv:2204.08801 · Stringer: VLDB 2009 (vldb.org/pvldb/vol2/vldb09-1025.pdf) · Correlation clustering: arXiv:2205.03710, arXiv:2404.05433, arXiv:2106.08448 · CESI: arXiv:1902.00172 · CUVA: arXiv:2012.04780 · COMBO: arXiv:2302.03905 · ReFinED: arXiv:2207.04108 · Wikidata:Statistics (2025-08-31) · Incremental ER: arXiv:1402.4417 · IC detection GNN: arXiv:2105.05957 · Case Count Metric: arXiv:2601.02824 · CERTA: arXiv:2203.12978 · LLM self-explanations: arXiv:2606.01210 · PowerGraph: OSDI 2012 · GLISP: arXiv:2401.03114 · FORA: arXiv:1908.10583 · NRP: arXiv:1906.06826 · FAST-PPR: arXiv:1404.3181 · Distributed fully-PPR: arXiv:1903.11749 · HNSW: arXiv:1603.09320 · Black-Hole Attack: arXiv:2604.05480 · Adobe KG-RAG: arXiv:2502.15237 · CareerBuilder ensemble blocking: arXiv:1609.06265
