# Multi-resolution graphs: coarsening, summarization and true level-of-detail

**Scope:** can we build a genuine LOD pyramid over a 2–3×10⁹-node KG on an 8-core / 24–64 GB / NVMe box, run 4–8-hop PPR-style retrieval in milliseconds, and lose no accuracy?

**Headline finding.** Exactly one graph-reduction operator has a *provable* relationship to the quantity we actually rank by (personalized PageRank), and it is **not** any of the coarsening algorithms the ML literature is built on. It is the **Schur complement** (block elimination / Kron reduction). Every other technique in this space — heavy-edge matching, Loukas' local-variation coarsening, Leiden communities, spectral sparsification — either preserves a *different* quantity (eigenvalues, cuts, modularity) or, at our edge density, is arithmetically inapplicable. Meanwhile the storage arithmetic says the graph topology is a non-problem (~20–46 GB compressed) and the **dense vectors are the real wall (9.2 TB at fp32)** — so LOD must be applied to the embedding index, not just to the graph.

---

## 1. The arithmetic that decides the architecture

Three budgets at n = 3×10⁹, computed from verified per-unit figures. Our current graph has 22,607 nodes / 111,047 edges (avg degree 4.9), so at 3×10⁹ nodes expect ~1.5–3×10¹⁰ edges.

| Asset | Per-unit cost (source) | At 3×10⁹ nodes |
|---|---|---|
| Topology, Boldi–Vigna/Zuckerli-class encoder | Enwiki-2013 (4.2M nodes, 101M edges): **Zuckerli 10.934 bpe**, WebGraph BV-HC 12.412 bpe; web graphs 1.245–3.4 bpe [Dubuisson 2026, Tables] | **~21–46 GB** [derived] — fits NVMe trivially, nearly fits 64 GB RAM |
| Topology, naïve 8-byte CSR | 8 B/edge + 8 B/node offset | ~264 GB [derived] — 5–6× worse |
| 768-d fp32 vectors (our EmbeddingGemma) | 3072 B/node | **9.2 TB** [derived] |
| Vectors, 32-byte PQ codes | 32 B/node | 96 GB [derived] |
| HyperLogLog neighbourhood counter | 74.5 GB for 10⁹ nodes at 9.37% relative error (m≈128, ⌈log log n⌉-bit registers) [Boldi–Rosa–Vigna 2010, §HyperANF] | **~224 GB** [derived] |
| All-Distances Sketch, k=64 | expected size k(1+ln n−ln k) ≈ **1,194 entries/node**; @6 B/entry [Cohen 2015] | **~21.5 TB** [derived] |
| All-Distances Sketch, k=16 | ≈ 321 entries/node, HIP CV = 1/√(2(k−1)) = **18.3%** | ~5.8 TB [derived] |

**Read that table again.** The graph is cheap. The *per-node sketches and per-node vectors* are what break — by 2–3 orders of magnitude. Any design that stores a sketch or a full-precision vector on every one of 3 billion fine nodes is dead on arrival on commodity hardware.

---

## 2. Coarsening: what is actually proven

**Loukas, "Graph reduction with spectral and cut guarantees"** (arXiv:1808.10650, JMLR) is the strongest guarantee in the coarsening literature. It replaces global spectral similarity with **restricted spectral approximation**: L_c and L are (R,ε)-similar if ‖x−x̃‖_L ≤ ε‖x‖_L for all x in a subspace R. Coarsening is nearly-linear — "O(N) and O(M) operations suffice to coarsen respectively a vector and a matrix L" per level. Measured: at **70% node reduction**, local-variation coarsening attains **2.6× smaller principal-eigenvalue error** than standard methods (3.9× if Kron reduction is excluded). Companion theory (Loukas & Vandergheynst, ICML 2018, arXiv:1802.07510) shows coarse eigenvectors alone give good spectral-clustering assignments *without refinement* — the first formal justification of a long-observed empirical fact.

Downstream, coarsening does pay: Huang et al. (KDD 2021, arXiv:2106.05150) reduce nodes **10×** with minimal GNN accuracy loss; GraphZoom (ICLR 2020, arXiv:1910.02370) reports **up to 40.8× speedup** on the full embedding pipeline *with improved* classification accuracy. Hashemi et al. (IJCAI 2024, arXiv:2402.03358) give the current taxonomy: sparsification / coarsening / condensation.

**The load-bearing negative result.** An arXiv API search across all metadata fields for papers mentioning both *coarsening* and *PageRank* returned **0 hits** (queried 2026-08-02); *graph reduction* AND *random walk* returned 2 hits, neither relevant. Caveat: arXiv's `all:` field indexes title/abstract/comments, not full text, and the classical aggregation–disaggregation literature is in SIAM journals — e.g. **De Sterck, Manteuffel, McCormick, Nguyen & Ruge, "Multilevel Adaptive Aggregation for Markov Chains, with Application to Web Ranking", SIAM J. Sci. Comput. 2008** (verified via dblp, doi:10.1137/070685142). But the conclusion stands: **nobody has published a bound on PPR error, or on relevance ordering, under heavy-edge/local-variation/spectral coarsening.** Restricted spectral approximation bounds the *action of L on a subspace*; PPR is a solve, not an eigenproblem, and the seed indicator e_s is precisely the kind of spiky vector least likely to sit in the preserved low-frequency subspace R. Treating a spectral guarantee as a PPR guarantee would be exactly the class of unstated-assumption error this codebase has been burned by before.

---

## 3. Schur complement: the one operator that is PPR-exact

For an undirected graph, π_s = α(I − (1−α)AD⁻¹)⁻¹e_s, and **D − (1−α)A is symmetric diagonally dominant** — so PPR is, up to diagonal scaling, an SDDM solve [derivation, not a citation]. Block elimination of an SDDM system onto a terminal set T is *exact*: the solution restricted to T equals the solution of the Schur-complement system SC(G,T) with the eliminated right-hand side folded in, and the eliminated coordinates are recovered by back-substitution. That is a level-of-detail pyramid with **zero approximation at the coarse level and exact refinement on demand** — precisely the "run PPR coarse, refine only the top communities" primitive the brief asks for.

Better, it has a combinatorial meaning. **Durfee, Gao, Goranci & Peng (arXiv:1804.04038), Theorem 3.1:** build H by, for every edge (u,v) of G, repeating ρ = O(log n·ε⁻²) times — simulate random walks from u and from v until each hits T at t₁, t₂; record combined walk length ℓ; add edge (t₁,t₂) with weight 1/(ρℓ). Then **L_H ≈_ε SC(G,T)** w.h.p. A coarse edge is *literally a multi-hop random walk of the fine graph*. That is why this — and not modularity clustering — is what a 4–8-hop question should be answered on: one coarse hop already **is** a multi-hop fine walk.

The catch, stated plainly: the sampled Schur complement has **up to ρm = Õ(m·ε⁻²) edges** — *more* than the input. It must be sparsified afterwards. Nearly-linear-time approximate Gaussian elimination for Laplacians exists (Kyng & Sachdeva, arXiv:1605.02353 — "the first nearly linear time solver for Laplacian systems based purely on random sampling, with no low-stretch trees, sparsifiers, or expanders"), and production RWR systems already use hierarchical block elimination: **BEAR** (SIGMOD 2015, doi:10.1145/2723372.2723716) and **BePI: Fast and Memory-Efficient Method for Billion-Scale Random Walk with Restart** (Jung, Park, Sael, Kang, SIGMOD 2017, doi:10.1145/3035918.3035950). *Bibliographic data verified; I could not open either paper this session, so treat their specific latency/memory claims as unverified.*

---

## 4. Sparsification: arithmetically inapplicable to our fine graph

Spielman & Srivastava (arXiv:0803.0929) produce a sparsifier with **O(n log n/ε²) edges** giving (1±ε) on all quadratic forms in nearly-linear time, sampling edges by effective resistance. Batson–Spielman–Srivastava improves this to O(n/ε²).

At n = 3×10⁹, ln n = 21.8. The target size n·ln n/ε² at ε = 0.1 is **6.5×10¹² edges** — roughly **200× more edges than our graph has** [derived]. Sparsification only helps when average degree exceeds log n/ε² ≈ 2,180 (ε=0.1) or ≈ 87 (ε=0.5); even the optimal O(n/ε²) bound needs degree > 100 at ε=0.1. Our KG sits at degree ~5–40. **Verdict: reject spectral sparsification on the fine graph.**

It becomes essential exactly one level up. SC(G,T) on |T| terminals is *dense* — which is what makes it expensive, and simultaneously what puts it above the break-even where sparsification is a huge win. The pairing is the design: **Schur complement makes the coarse level dense and exact; sparsification makes it small and ε-accurate.** Spanners are the cheap alternative when only reachability/stretch matters (e.g. Cen–Duan–Gu, arXiv:1911.12411, roundtrip (2k−1)-stretch with O(k·n^{1+1/k} log n) edges) but they give no PPR-mass guarantee and are the wrong tool here.

---

## 5. The community hierarchy: determinism beats modularity

GraphRAG (arXiv:2404.16130) builds hierarchical Leiden community summaries and distinguishes global (corpus-wide) from local (entity) search. Leiden itself is a real improvement: Louvain "may yield arbitrarily badly connected communities… in the worst case, communities may even be disconnected", with **up to 25% badly connected and up to 16% disconnected** in the authors' experiments; Leiden guarantees connected communities and converges to locally-optimal subsets, while running faster (Traag, Waltman & van Eck, *Sci. Rep.* 9:5233, 2019).

But **Hossain & Sarıyüce, "Core-based Hierarchies for Efficient GraphRAG" (arXiv:2603.05207)** prove that Leiden admits *exponentially many near-optimal partitions on sparse graphs*, making the resulting hierarchy **inherently non-reproducible**, and replace it with **k-core decomposition** — linear time, deterministic, density-aware — reporting improved answer comprehensiveness and diversity *with reduced token usage*. Given this codebase's hard determinism doctrine (§0k/§0l: identical query + identical KG ⇒ identical survivors), a modularity-optimising hierarchy is a latent reproducibility bug at the index layer. **This is the single most directly actionable paper in the set.**

Aggregation-style summarization is mature at scale: **SWeG** (Shin, Ghoting, Kim & Raghavan, WWW 2019) is "up to **5400×** faster than its competitors that give similarly compact representations", "scales to graphs with tens of billions of edges", and "combined with state-of-the-art compression methods achieves up to **3.4×** better compression". The Liu–Safavi–Dighe–Koutra survey (arXiv:1612.04883) fixes the taxonomy — grouping/aggregation, bit-compression (MDL), simplification/sparsification, influence-based — and records the useful query-side numbers: query-preserving summarization at **92% compression with 70% runtime reduction**; graph dedensification **up to 10× query speedup on high-degree nodes**; Riondato et al. building summaries **12,500× faster** than GraSS.

---

## 6. All-Distances Sketches: the right idea at the wrong level

**Cohen (arXiv:1306.3284, PODS 2014)** — verified specifics: expected bottom-k ADS size is **k + k(H_n − H_k) ≈ k(1 + ln n − ln k)**, bounded by k ln n; HIP estimators have coefficient of variation **≤ 1/√(2(k−1))** (about a factor-2 variance improvement over classic MinHash's 1/√(k−2), and essentially optimal against the 1/√(2k) lower bound); all-node construction is **O(k·m·log n)**. It answers d-neighbourhood cardinality, closeness centrality, closeness *similarity between two nodes' neighbourhoods*, distance distribution and timed influence — i.e. "how close is this node to my seed set" **in time linear in the sketch, not O(1)**, and with no traversal. That is the correct primitive.

At 3×10⁹ fine nodes it costs 5.8–21.5 TB (table above). **Reject at the fine level.** But the same sketch over a **coarse level of 10⁶ supernodes** at k=32 is ~363 entries/node ≈ 2.2 KB ⇒ **~2.2 GB, resident in RAM, at ~12.7% CV** [derived]; at 10⁵ supernodes it is ~174 MB [derived]. HyperLogLog behaves the same way: HyperANF processed a **1.41×10⁹-node / 6.64×10⁹-edge** AltaVista graph in **1.2 hours** on a 24-core / 128 GB workstation, and beat a 90-machine HADI cluster on a 2-billion-edge Kronecker graph (**2.25 min vs 30 min**) — but its 74.5 GB-per-10⁹-nodes register cost puts a per-fine-node counter on NVMe, not in RAM.

**So: sketches are a coarse-level asset.** They answer "does this community contain anything near my seeds, and roughly how much" *without touching the fine graph* — which is exactly the pruning decision an LOD pyramid needs, and exactly the enumeration/counting primitive that top-k retrieval fails at (cf. our BEAM `event_ordering` evidence recall of 3.0%).

---

## 7. Can we even build the pyramid on commodity hardware? Yes — measured

- **Semi-external multilevel clustering** (Akhremtsev, Sanders & Schulz, arXiv:1404.4887) on a machine that is essentially our target box (2× 8-core Xeon E5-2650v2, 128 GB, SSD): **uk-2007 (106M nodes / 3.3×10⁹ edges) in 435.1 s using 4.26 GB internal memory** (209.1 s parallel); **rgg31 (2.1×10⁹ nodes / 21.9×10⁹ edges) in 3,803 s using 34.40 GB** — ~16.4 B/node [derived]. *Adversarial note: rgg31 is a random geometric graph — near-planar, no hubs — far easier than a hub-heavy KG. uk-2007 is the honest analogue, and it needed only ~1.3 B/edge.*
- **TeraPart** (arXiv:2410.19119): **one trillion edges in under 8 minutes** on a single ~900 GiB machine (≈0.97 B/edge [derived]); 16 trillion edges on 128× 256 GiB in just under 10 minutes; up to **16× peak-memory reduction** from O(n) contraction buffers and on-the-fly compressed neighbourhood decoding. At our 3×10¹⁰ edges that projects to **~30 GB of RAM** [derived] — inside a 64 GB box.
- Earlier: 3.3×10⁹ edges partitioned in **<16 s on 512 cores** (arXiv:1404.4797) and in **~10 min on a single machine** (arXiv:1402.3281).
- Edge sparsification *before* coarsening buys **1.49× average speedup (up to 4×) for 1% quality loss** (arXiv:2504.17615).

Build feasibility is therefore not the risk. Query-time is: FORA answers a top-500 approximate single-source PPR query **within 1 second on a billion-edge Twitter graph** (arXiv:1908.10583). We need milliseconds at 30× the edges — a ~10⁴× gap that local push alone (O(1/(α·ε)), Andersen–Chung–Lang, FOCS 2006) does not close, because the cost migrates to *bulk hydration I/O*, which is what the pyramid must eliminate.

---

## 8. Concrete architecture for our stack

1. **Store topology outside ArcadeDB.** Keep ArcadeDB as the system of record; build an immutable, memory-mapped Boldi–Vigna/Zuckerli-class CSR of `kg_edges` on NVMe. 21–46 GB at 3×10⁹ nodes vs 264 GB naïve. This also sidesteps the standing no-index-on-`signal_clean` rule — the traversal structure stops being a SQL concern.
2. **Build the pyramid with k-core, not Leiden.** L≈3 levels: 3×10⁹ → ~10⁷ → ~10⁵ → ~10³. Deterministic and linear-time (arXiv:2603.05207), which our reproducibility doctrine requires. Use semi-external label propagation for the contraction passes (arXiv:1404.4887 / 2410.19119).
3. **Make each coarse level an approximate Schur complement, then sparsify it.** Coarse edges are then sampled multi-hop random walks of the fine graph (arXiv:1804.04038 Thm 3.1), so a 1-hop coarse traversal answers a 4–8-hop fine question. Sparsify with effective-resistance sampling *only here*, where the density break-even is met.
4. **Sketch only the coarse levels.** Bottom-k ADS (k=32) + HLL at 10⁵–10⁶ supernodes ⇒ 0.17–2.2 GB resident, giving O(sketch) "distance to seed set" and grounded cardinality without traversal.
5. **Apply LOD to the vector index too.** fp32 768-d only for coarse supernode centroids (10⁶ × 3 KB = 3 GB); PQ/binary codes for fine nodes (96 GB on NVMe), decompressed only for the ~10⁴ candidates that survive coarse pruning.
6. **Coarse = recall-safe candidate generation; fine = exact re-rank.** The honest form of "no accuracy loss": ε-spectral error perturbs PPR *values* and can flip near-ties, so never let the coarse level decide final order. Refine by exact back-substitution inside the selected communities.
7. **Replace the 0.3-weight 1-hop RRF graph leg** with a coarse-Schur multi-hop leg and re-sweep the fusion weights — our 1-hop expansion is the weakest of the three legs and coarse-level expansion is strictly more informative.

## 9. What breaks at 3×10⁹ that the papers do not say

- Almost all coarsening evaluation is at 10⁴–10⁷ nodes; Loukas' 2.6× eigenvalue win is measured on small graphs. **Nothing in the coarsening literature is validated at 10⁹.**
- Coarsening quality is reported as eigenvalue/cut/GNN-accuracy error. **No paper reports PPR ranking correlation (Kendall τ, recall@k) under coarsening.** That measurement is ours to make — and it is the only one that matters for retrieval.
- Every "billion-scale" partitioning result above is on web or geometric graphs. A KG with 10⁶-degree hubs (our `v2.2.1v`-style entities) will dominate the coarsening's memory and produce degenerate supernodes; a hub-splitting pre-pass is mandatory, and none of the cited systems evaluates one.
- Approximate Schur complement's Õ(m·ε⁻²) intermediate blow-up means a naïve ε=0.05 build materialises ~400× the edges *transiently*. Budget for it or stream it.
- The pyramid must be **incrementally maintainable** — our write path is streaming (§0aj). Dynamic Schur complements exist (arXiv:1804.04038, Õ(m^{4/5}ε⁻⁴) amortized) but that exponent is bad; a periodic rebuild plus an online-join level (the §4/§0aj pattern) is the realistic answer.

---

## Sources (all fetched and verified 2026-08-02)

**Coarsening**
- A. Loukas, *Graph reduction with spectral and cut guarantees* — https://arxiv.org/abs/1808.10650 (2018/JMLR)
- A. Loukas, P. Vandergheynst, *Spectrally approximating large graphs with smaller graphs* — https://arxiv.org/abs/1802.07510 (ICML 2018)
- Z. Huang, S. Zhang, C. Xi, T. Liu, M. Zhou, *Scaling Up Graph Neural Networks Via Graph Coarsening* — https://arxiv.org/abs/2106.05150 (KDD 2021)
- C. Deng, Z. Zhao, Y. Wang, Z. Zhang, Z. Feng, *GraphZoom* — https://arxiv.org/abs/1910.02370 (ICLR 2020)
- J. Chen, Y. Saad, Z. Zhang, *Graph coarsening: From scientific computing to machine learning* — https://arxiv.org/abs/2106.11863 (2021)
- M. Hashemi et al., *A Comprehensive Survey on Graph Reduction: Sparsification, Coarsening, and Condensation* — https://arxiv.org/abs/2402.03358 (IJCAI 2024)
- X. Wu, R.-H. Li, X. Li, K. Zhao, H. Qin, G. Wang, *Scalable Topology-Preserving Graph Coarsening* — https://arxiv.org/abs/2601.22943 (2026)

**Sparsification / Schur complement / solvers**
- D. Spielman, N. Srivastava, *Graph Sparsification by Effective Resistances* — https://arxiv.org/abs/0803.0929 (STOC 2008)
- R. Kyng, S. Sachdeva, *Approximate Gaussian Elimination for Laplacians* — https://arxiv.org/abs/1605.02353 (FOCS 2016)
- D. Durfee, Y. Gao, G. Goranci, R. Peng, *Fully Dynamic Effective Resistances* — https://arxiv.org/abs/1804.04038 (2018) — Theorem 3.1, Schur complement as a sum of random walks
- R. Cen, R. Duan, Y. Gu, *Roundtrip Spanners with (2k−1) Stretch* — https://arxiv.org/abs/1911.12411 (2019)

**Sketches**
- E. Cohen, *All-Distances Sketches, Revisited: HIP Estimators for Massive Graphs Analysis* — https://arxiv.org/abs/1306.3284 (PODS 2014)
- P. Boldi, M. Rosa, S. Vigna, *HyperANF* — https://arxiv.org/abs/1011.5599 (WWW 2011)

**Summarization / hierarchy**
- K. Shin, A. Ghoting, M. Kim, H. Raghavan, *SWeG: Lossless and Lossy Summarization of Web-Scale Graphs* — https://doi.org/10.1145/3308558.3313402 (WWW 2019)
- Y. Liu, T. Safavi, A. Dighe, D. Koutra, *Graph Summarization Methods and Applications: A Survey* — https://arxiv.org/abs/1612.04883 (2016/CSUR)
- V. Traag, L. Waltman, N. J. van Eck, *From Louvain to Leiden* — https://arxiv.org/abs/1810.08473 (Sci. Rep. 9:5233, 2019)
- J. Hossain, A. E. Sarıyüce, *Core-based Hierarchies for Efficient GraphRAG* — https://arxiv.org/abs/2603.05207 (2026)
- D. Edge et al., *From Local to Global: A Graph RAG Approach to Query-Focused Summarization* — https://arxiv.org/abs/2404.16130 (2024)

**Scale / systems**
- Y. Akhremtsev, P. Sanders, C. Schulz, *(Semi-)External Algorithms for Graph Partitioning and Clustering* — https://arxiv.org/abs/1404.4887 (2014)
- D. Salwasser, D. Seemaier, L. Gottesbüren, P. Sanders, *Tera-Scale Multilevel Graph Partitioning* — https://arxiv.org/abs/2410.19119 (2024)
- H. Meyerhenke, P. Sanders, C. Schulz, *Parallel Graph Partitioning for Complex Networks* — https://arxiv.org/abs/1404.4797 · *Partitioning Complex Networks via Size-constrained Clustering* — https://arxiv.org/abs/1402.3281
- L. Gottesbüren et al., *Linear-Time Multilevel Graph Partitioning via Edge Sparsification* — https://arxiv.org/abs/2504.17615 (2025)
- L. Gottesbüren, T. Heuer, P. Sanders, C. Schulz, D. Seemaier, *Deep Multilevel Graph Partitioning* — https://arxiv.org/abs/2105.02022 (2021)
- J. Dubuisson, *Community-Aware Vertex Ordering for Reference-Based Graph Compression* — https://arxiv.org/abs/2605.21510 (2026) — absolute bits-per-edge tables
- S. Wang et al., *Efficient Algorithms for Approximate Single-Source Personalized PageRank Queries* (FORA) — https://arxiv.org/abs/1908.10583 (2019)
- A. Lerer et al., *PyTorch-BigGraph* — https://arxiv.org/abs/1903.12287 (MLSys 2019)
- F. De Luca, I. Hossain, K. Gray, S. Kobourov, K. Börner, *Multi-level tree based approach for interactive graph visualization with semantic zoom* — https://arxiv.org/abs/1906.05996 (2019)

**Bibliographic-only (verified via dblp; full text not opened this session — treat their internal numbers as unverified)**
- R. Andersen, F. Chung, K. Lang, *Local Graph Partitioning using PageRank Vectors*, FOCS 2006, doi:10.1109/FOCS.2006.44
- K. Shin, J. Jung, L. Sael, U. Kang, *BEAR: Block Elimination Approach for Random Walk with Restart*, SIGMOD 2015, doi:10.1145/2723372.2723716
- J. Jung, N. Park, L. Sael, U. Kang, *BePI: Fast and Memory-Efficient Method for Billion-Scale Random Walk with Restart*, SIGMOD 2017, doi:10.1145/3035918.3035950
- H. De Sterck, T. Manteuffel, S. McCormick, Q. Nguyen, J. Ruge, *Multilevel Adaptive Aggregation for Markov Chains, with Application to Web Ranking*, SIAM J. Sci. Comput. 2008, doi:10.1137/070685142

**Method note.** The WebSearch budget for this session was already exhausted, so all discovery was done through the arXiv API, the dblp API and the Semantic Scholar Graph API, and every number above was pulled from the paper page or its rendered HTML rather than from a search snippet. Figures marked *[derived]* are my arithmetic on the cited per-unit numbers, not claims from any paper. One early fetch (a guessed SWeG PDF URL) returned a *different* paper (CROWN) — a reminder that a plausible-looking URL is not a citation; SWeG's numbers here come from its verified DOI record instead.
