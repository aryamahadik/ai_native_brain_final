# 10 — Learned & Neural Components at 3×10⁹ Nodes

**Scope:** where a learned model beats a hand-built index in retrieval, at 3 billion units, on 8 cores / 24–64 GB RAM / NVMe.

**Method note (read first).** The WebSearch budget for this session was exhausted before I issued a single query, so *all* evidence below comes from **24 direct WebFetch retrievals of primary sources** (arXiv abstract/HTML pages, official docs, model cards, project sites). Every number is tagged with its source. Numbers I derived myself are marked **[my arithmetic]** and show their inputs. Where I could not verify something I say so — three items are explicitly marked unverified (SOSD nanosecond tables, Cohere's billion-scale cost page, sbert's reranker hardware).

---

## 1. The storage arithmetic that kills multi-vector retrieval at 3B

This is the single most decisive fact in the whole topic, and it is arithmetic, not opinion.

ColBERTv2's own paper states the encoding exactly: **"4 bytes to capture up to 2³² centroids and 16 or 32 bytes (for b=1 or b=2) to encode the residual"**, i.e. **20 or 36 bytes per token vector**, versus ColBERT v1's 256 bytes. The MS MARCO index is **"16 GiB or 25 GiB when compressing embeddings to 1 or 2 bit(s) per dimension"** — a 6–10× reduction from ColBERT v1's 154 GiB (arXiv 2112.01488).

Scale that anchor. MS MARCO passage v1 is ~8.8M passages; 3×10⁹ units is **341×** larger.

| representation | bytes/node | 3×10⁹ total | fits 64 GB RAM? | fits 4 TB NVMe? |
|---|---:|---:|---|---|
| ColBERT b=2, ~64 tok/node | 2,304 | **6.9 TB** | no (108×) | no |
| ColBERT b=1, ~64 tok/node | 1,280 | **3.8 TB** | no (60×) | marginal |
| ColBERT b=1, ~25 tok/node¹ | 500 | **1.5 TB** | no (23×) | yes |
| fp32 768-d single vector | 3,072 | 9.2 TB | no | no |
| int8 768-d | 768 | 2.3 TB | no | yes |
| **binary 768-d** | 96 | **288 GB** | no (4.5×) | yes |
| **binary 256-d (MRL)** | 32 | **96 GB** | no (1.5×) | yes |
| **binary 128-d (MRL)** | 16 | **48 GB** | **yes** | yes |

¹ our `normalized_text` averages **89 characters** (measured, CLAUDE.md §0az) ≈ ~25 tokens. **[my arithmetic]**, from the verified 20/36 bytes-per-vector constant. Cross-check: 341 × 25 GiB = 8.5 TB, consistent with the top row.

**Verdict: ColBERT/PLAID is not affordable at 3×10⁹ nodes.** Even the most favourable assumption (short nodes, b=1) is 1.5 TB — 23× the entire RAM budget — and PLAID additionally needs its centroid list resident. PLAID's own paper reports it tested to **140M passages** with **"tens of milliseconds on a GPU and tens or just few hundreds of milliseconds on a CPU"** and **"7× on a GPU and 45× on a CPU"** speedup over vanilla ColBERTv2 (arXiv 2205.09707). 140M is 21× short of our target, and the CPU number is already in the hundreds of ms.

**And it may not even be worth it at small scale.** MacAvaney & Tonellotto's *A Reproducibility Study of PLAID* (arXiv 2404.14989) re-measured PLAID on an AMD Ryzen 9 5950X, single-threaded: PLAID's fastest setting is **73–80.5 ms/query** (MS MARCO RR@10 **0.394**), while **BM25 → ColBERTv2 re-ranking of n=200 runs at 9 ms/query** for RR@10 **0.373**. That is **+0.021 MRR for +64 ms** — about **0.33 MRR points per 10 ms**. Their conclusion: *"re-ranking lexical search results provides better efficiency-effectiveness trade-offs than PLAID in low-latency settings."* They also found PLAID's clusters are *"predominantly aligned with a single token"*, undercutting the claimed mechanism.

---

## 2. The compression stack that actually survives: MRL + binary + rescoring

This is where a learned component genuinely beats a hand-built one, and it is cheap.

**Matryoshka Representation Learning** (arXiv 2205.13147, Kusupati et al.) reports **"up to 14× smaller embedding size … at the same level of accuracy"** and **"up to 14× real-world speed-ups for large-scale retrieval"** on ImageNet-1K/4K. The Sentence-Transformers write-up measures the text case: at **8.3% of the embedding size (768→64 d)** a Matryoshka-trained model **preserves 98.37%** of performance versus **96.46%** for a normally-trained model truncated the same way. ⚠️ **Caveat: that is Spearman on STSBenchmark — a similarity task, not nDCG on retrieval.** Retention on retrieval is typically worse and must be re-measured on our own corpus.

**Quantization + rescoring** is the better-measured half (HuggingFace `embedding-quantization`, using mxbai-embed-large-v1, 1024-d, 250M embeddings):

| | memory | speedup | nDCG@10 | retention |
|---|---:|---:|---:|---|
| float32 | 953.67 GB | 1× | 54.39 | 100% |
| int8 | 238.41 GB (4×) | **3.66×** | 52.79 | **97%** |
| int8 + rescore ×4–5 | — | — | — | **99%** |
| binary | 29.80 GB (**32×**) | **24.76×** | 52.46 | 92.5% raw |
| binary + rescore ×4 | — | — | — | **96.45%** |

Qdrant's independent measurement agrees and adds the crucial failure mode: with **3× oversampling + rescoring**, recall is **0.9966** for OpenAI text-embedding-3-large (3072-d) and **0.9847** for 3-small (1536-d), but **"poorer results for small embeddings i.e. less than 1024 dimensions"** — Mistral Embed at 768-d drops to **0.9445**.

**This is a direct collision with MRL.** Our EmbeddingGemma is 768-d; truncating it to 128-d for the storage win in §1 puts us deep inside the regime Qdrant flags as unreliable for binary. **The measured, defensible configuration is: binary/int8 for the *first-pass scan*, then rescore the top-k with the full 768-d fp32 vector, which we keep on NVMe and read only for ~k candidates.** Binary-128d for the scan (48 GB, fits RAM) + fp32-768d on disk for rescore (9.2 TB — too big; use **int8-768d = 2.3 TB on NVMe**, rescoring only ~1000 candidates = 768 KB of reads/query). **[my arithmetic]**

---

## 3. Learned sparse (SPLADE): good quality, hostile to the inverted index

**SPLADE-v3** (arXiv 2403.06789, Lassance et al.) reports **">40 MRR@10"** on MS MARCO dev and **"improves by 2% the out-of-domain results"** on BEIR, and is *"statistically significantly more effective than both BM25 and SPLADE++, while comparing well to cross-encoder re-rankers."*

The catch is measured and structural. *Wacky Weights in Learned Sparse Representations and the Revenge of Score-at-a-Time Query Evaluation* (arXiv 2110.11540, Mackenzie, Trotman & Lin) finds that transformer-produced term weights **"greatly reduce the opportunities for skipping and early exiting optimizations that lie at the core of standard document-at-a-time techniques."** Their remedy is to abandon DaaT for score-at-a-time, tolerating **"an effectiveness loss of up to three percent"** to recover mean and tail latency.

**Implication for us:** our sparse leg is `bm25s`, which relies exactly on those skipping optimizations. Swapping BM25 → SPLADE would improve quality but degrade the one leg whose cost we currently control, and would expand the posting lists (SPLADE expands each document to hundreds of non-zero terms). At 3×10⁹ documents that is the wrong trade. **Reject SPLADE for first-pass; it is a reranker-class model at our scale.**

---

## 4. Reranking: where a learned model pays for itself, per millisecond

The sentence-transformers cross-encoder table (sbert.net, MS MARCO models) is the cleanest cost/quality ladder available:

| model | nDCG@10 TREC DL19 | MRR@10 MS MARCO dev | docs/sec |
|---|---:|---:|---:|
| ms-marco-TinyBERT-L2-v2 | 69.84 | 32.56 | **9000** |
| ms-marco-MiniLM-L2-v2 | 71.01 | 34.85 | 4100 |
| ms-marco-MiniLM-L4-v2 | 73.04 | 37.70 | 2500 |
| **ms-marco-MiniLM-L6-v2** | **74.30** | **39.01** | 1800 |
| ms-marco-MiniLM-L12-v2 | 74.31 | 39.02 | 960 |
| ms-marco-electra-base | 71.99 | 36.41 | 340 |

Two things jump out. **L6 → L12 doubles the cost for +0.01 nDCG@10 — literally free quality is exhausted at L6.** And L2 → L6 buys +4.46 nDCG@10 for a 5× throughput cost.

⚠️ **Unverified and load-bearing: the page I fetched does not state the hardware for "docs/sec".** These are conventionally GPU throughput figures. On an 8-core CPU with no GPU, expect 1–2 orders of magnitude lower — reranking 100 candidates with MiniLM-L6 plausibly costs **0.5–2 s**, not 55 ms. **Measure this on the target box before designing around it.** `bge-reranker-v2-m3` is **0.6B parameters** (XLM-RoBERTa base, model card) — roughly 27× MiniLM-L6 and firmly GPU-only for interactive latency.

**LLM listwise reranking is worse on cost.** RankGPT (arXiv 2304.09542, Sun et al.) shows *"properly instructed LLMs can deliver competitive, even superior results to state-of-the-art supervised methods"*, and distills a 440M model that beats a 3B supervised baseline on BEIR — but it needs sliding-window passes over the candidate list. FIRST (arXiv 2406.15657, Reddy et al.) recovers **"50% [faster] inference … with gains across the BEIR benchmark"** by reading only the first token's logits instead of generating the full permutation. A 2× saving on something that costs seconds is still seconds.

**Where the reranker pays vs a bigger candidate pool.** The PLAID reproduction answers this empirically: a *cheap lexical pool + a strong reranker* (9 ms) beat *expensive exhaustive late interaction* (73 ms) at low latency, and only lost at peak effectiveness — where the binding constraint was **recall of the lexical seed**, not the reranker. Their fix was LADR.

---

## 5. LADR: the strongest single validation of our existing graph leg

**Lexically-Accelerated Dense Retrieval** (arXiv 2307.16779, Kulkarni, MacAvaney, Goharian & Frieder) *"uses lexical retrieval techniques to seed a dense retrieval exploration that uses a document proximity graph."* Tuned to **~8 ms per query**, it achieves **"precision and recall that are on par with an exhaustive search"** and establishes *"a new dense retrieval effectiveness-efficiency Pareto frontier among approximate k nearest neighbor techniques."*

That is structurally identical to our current design (BM25 seeds + 1-hop graph expansion, fused by RRF) — and it is the configuration the PLAID reproduction says *"provides a Pareto frontier across all operational points."* **Our architecture is already the published best-known answer here; the work is scaling it, not replacing it.**

---

## 6. Learned indexes (RMI / ALEX / PGM): wrong tool for topology, plausible tool for CSR offsets

*Benchmarking Learned Indexes* (arXiv 2006.12804, Marcus, Kipf, van Renen et al.) states the finding with an important scope qualifier: learned index structures *"can indeed outperform non-learned indexes in **read-only in-memory workloads over a dense array**."* SOSD (arXiv 1911.13014, Kipf et al.) similarly reports only that *"learned models indeed often outperform state-of-the-art implementations."* ⚠️ **I could not verify the concrete nanosecond/MB tables** — `learned.systems/papers/sosd.pdf` returned an expired TLS certificate and the GitHub page carries no results. Treat all specific learned-index speedup figures as unverified here.

The counterweight is *Are Updatable Learned Indexes Ready?* (PVLDB 15(11):3004–3017, 2022; arXiv 2207.02900, Wongkham, Lu, Liu, Zhong, Lo & Wang), which exists precisely because the read-only caveat matters: it evaluates *"performance, memory space efficiency and robustness"* under updates, changing distributions and concurrency.

The **PGM-index** (Ferragina & Vinciguerra, PVLDB 13(8):1162–1175, 2020) is the interesting one for us: **O(n/B²) space** with high probability versus a B-tree's **O(n/B)**, same **O(log_B n)** worst-case predecessor time in the static case (degrading to **O(log²_B n)** dynamic).

**Does any of this apply to graph adjacency? [my analysis — no paper found measuring it, low confidence.]** RMI/ALEX/PGM index a *sorted key array*. A CSR graph is exactly two sorted monotone integer sequences: the **offset array** (strictly monotone, one entry per node) and the **per-node neighbour lists** (sortable). Both are textbook PGM targets. At our scale: 3×10⁹ nodes × 8 B offsets = **24 GB**; at 4.9 edges/node (our measured 111k edges / 22.6k nodes) that is **~14.7×10⁹ edges × 8 B = 118 GB** of neighbour IDs. **[my arithmetic]** Compressing those with PGM or classical Elias-Fano is real money.

**But:** (a) the win is on *offsets and IDs*, never on topology — no learned model predicts which nodes are adjacent; (b) our write path is append-heavy and streaming (§0aj), which is the regime the updatable-learned-index paper was written to question; (c) plain Elias-Fano gets most of the same compression with none of the model risk. **Verdict: investigate PGM/Elias-Fano on an immutable, periodically-rebuilt CSR snapshot. Do not put a learned index in the hot mutable path.** Note this lives in *our* on-disk CSR, not in ArcadeDB — the no-index rule on `signal_clean` is untouched.

---

## 7. GNN retrievers: no fair-comparison evidence they beat PPR

**The best evidence available says the opposite, and it comes from a GNN-adjacent paper.** SubgraphRAG — *Simple Is Effective: The Roles of Graphs and Large Language Models in Knowledge-Graph-Based Retrieval-Augmented Generation* (arXiv 2410.20724, Li, Miao & Li, ICLR 2025) — deliberately uses **a lightweight MLP with parallel triple scoring and directional distance encoding, not a GNN**, and states in its ablation that **"GNN variants often result in performance degradation compared to their MLP counterparts,"** hypothesising that *"the diffusion of semantic information introduces noise in triple selection."* Its measured numbers: **6 s (WebQSP) / 12 s (CWQ)** total retrieval wall-clock versus **RoG 948–2327 s** and **G-Retriever 672–1530 s** — *"one to two orders of magnitude faster"* — at triple recall **0.883**, entity recall **0.865**, and WebQSP Hit **89.80** / Macro-F1 **76.46** with GPT-4o.

**HippoRAG 2** (arXiv 2502.14802, Jiménez Gutiérrez, Shu, Qi, Zhou & Su) is **Personalized PageRank based** — it *"builds upon the Personalized PageRank algorithm used in HippoRAG"* — and beats every structure-heavy competitor: **59.8 avg F1** vs **GraphRAG 49.6**, **RAPTOR 48.8**, **LightRAG 6.6**, and **plain dense retrieval (NV-Embed-v2) 57.0**. Multi-hop Recall@5 **78.2%** vs HippoRAG's 63.8%. Its ablation says the win is in **linking, not propagation**: query-to-triple linking is worth **+12.5%** over NER-to-node, removing passage nodes costs **6.1 points** (87.1→81.0), while the LLM recognition-memory filter is worth only **0.7 points**.

⚠️ **Be adversarial about the counter-claims.** GNN-RAG (arXiv 2405.20139, Mavromatis & Karypis) reports beating baselines *"by 8.9–15.5% points at answer F1"* on multi-hop questions — but on WebQSP/CWQ, closed-vocabulary Freebase benchmarks, with no PPR baseline in the abstract. G-Retriever (arXiv 2402.07630, He, Tian, Sun, Chawla, Laurent, LeCun, Bresson & Hooi) frames retrieval as **Prize-Collecting Steiner Tree** optimization and claims it *"scales well with larger graph sizes"* — the abstract gives no scale figure. GFM-RAG (arXiv 2502.01113, Luo et al., NeurIPS 2025) is the most serious attempt at a *foundation* graph retriever: **8M parameters**, trained on **60 KGs / 14M triples / 700k documents**, first to generalise to unseen graphs without fine-tuning. **14M triples is 200× smaller than our 3×10⁹ target**, and query-time message passing is O(|E|) per layer unless confined to a pre-extracted subgraph — which is what PPR already does, more cheaply.

**Answer to the key question: no. There is no fair, same-benchmark, same-LLM, same-candidate-budget comparison in which a GNN retriever beats PPR plus a strong reranker.** The one paper that tested it directly (SubgraphRAG) found the GNN *hurt*. The PPR system (HippoRAG 2) leads the field. And note HippoRAG 2's honest margin over plain dense retrieval is only **+2.8 F1 average** — the graph earns its keep on multi-hop, not everywhere.

---

## 8. Learned traversal policies (RL over graphs): impressive deltas, tiny graphs, real cost

**Graph-R1** (arXiv 2507.21892, Luo, E, Chen, Lin, Guo, Xu, Kuang, Song, Wu, Zhu & Tuan; ICML 2026) models retrieval as *"multi-turn agent-environment interaction"* trained end-to-end with **GRPO**, which *"significantly outperforms REINFORCE++ and PPO."* Reported: **+49.9 F1 over GraphRAG on 2WikiMultiHopQA (16.02→65.04)**, **+30.91 over HippoRAG2 on HotpotQA**, **+5.32 avg F1 over Search-R1**. Efficiency: **2.3–2.5 retrieval turns**, **1200–1500 response tokens**, **7.0 s/query** (fastest among GraphRAG variants), construction at **5.69 s / 1K tokens** and **$2.81 / 1M tokens**.

**Adversarially:** a baseline scoring 16.02 F1 is not a baseline, it is a broken configuration — a +49.9 point "gain" over it means nothing. The +5.32 over Search-R1 is the only credible delta. **7.0 s/query and 1200–1500 generated tokens per query is 100–1000× our latency budget**, and the graph it was built on is **120,499 nodes / 98,073 edges** — **25,000× smaller than 3×10⁹**. Construction at $2.81/1M tokens across a 3B-node corpus is a capital expense, not a line item. **Verdict: reject for the hot path.** The transferable idea is the *reward shape* (train a cheap policy to decide expansion depth), not the agentic loop.

---

## 9. Query routing: the best measured ROI in this entire topic

**Adaptive-RAG** (arXiv 2403.14403) trains a **T5-Large (770M)** classifier on **400 labelled queries** to route by question complexity. Measured, averaged across all datasets (relative time, single-step = 1.00):

| LLM | method | F1 | steps | time |
|---|---|---:|---:|---:|
| FLAN-T5-XL (3B) | single-step | 44.31 | 1.00 | 1.00 |
| | **Adaptive-RAG** | **46.94** | 2.17 | **3.60** |
| | multi-step | 48.85 | 4.69 | 8.81 |
| FLAN-T5-XXL (11B) | single-step | 47.63 | 1.00 | 1.00 |
| | **Adaptive-RAG** | **48.62** | 1.35 | **2.00** |
| | multi-step | 50.09 | 2.13 | 3.80 |
| GPT-3.5-Turbo | single-step | 46.99 | 1.00 | 1.00 |
| | **Adaptive-RAG** | **50.91** | 1.03 | **1.46** |
| | multi-step | 50.87 | 2.81 | 3.33 |

Per-complexity cost: **no-retrieval 0.35 s (8.60% of queries), single-step 3.08 s (53.33%), multi-step 27.18 s (38.07%)** — an **78× cost spread** between the cheapest and most expensive lane.

**The headline is the GPT-3.5 row: Adaptive-RAG matches multi-step accuracy (50.91 vs 50.87) at 44% of the cost.** On FLAN-T5-XL it captures 58% of the available gain for 33% of the added cost. **[my arithmetic from their table]**

**And the classifier is bad — that is the important finding.** Reported accuracy is only **54.52% overall** (30.52% on no-retrieval, 66.28% single-step, 65.45% multi-step). Routing wins *anyway*, because the cost asymmetry (78×) dwarfs the misroute penalty. **A mediocre router beats no router.** We already have a pure-LLM router (§0q/§0r) with a decision cache and K-sample voting; this says the right move is to make it *cheaper and dumber*, not smarter — a 770M-class classifier at ~30 ms replacing a `reasoning_effort=high` LLM call at 3–5 s.

---

## 10. What specifically breaks at 3×10⁹

1. **Multi-vector storage** — 1.5–8.5 TB (§1). Dead.
2. **HNSW link structure, independent of vector compression.** hnswlib's layer-0 stores `M0 = 2M` neighbour IDs per node; at the common M=16 that is 32×4 B + 4 B = **132 B/node of pure links** → **~400 GB at 3×10⁹**, before a single embedding byte. **[my arithmetic from hnswlib's documented M0=2M default — verify against the target build.]** Our current index is 75 MB @ 24k nodes, which is ≈ exactly the fp32 vectors (24k × 768 × 4 = 73.7 MB), so the link overhead is not yet visible in our numbers. It becomes the dominant term long before 3B. This forces IVF/DiskANN-style partitioning regardless of what learned components we adopt.
3. **Query-time GNN message passing** — O(|E|) per layer over ~14.7×10⁹ edges is not a millisecond operation. Only subgraph-confined GNNs are viable, and PPR already produces that subgraph.
4. **Cross-encoder reranking on CPU** — at 3B nodes the candidate pool must grow to hold recall, but reranker cost is linear in pool size. This is the tension the PLAID reproduction identified; LADR-style graph expansion is the published resolution.
5. **BM25 posting lists** — SPLADE-style expansion multiplies non-zeros per document; at 3B documents this is the difference between a feasible and infeasible inverted index (§3).

---

## 11. Recommendations for our stack

| decision | action | evidence |
|---|---|---|
| ColBERT / PLAID | **reject** — 1.5–8.5 TB; and 9 ms rerank beat 73 ms PLAID for −0.021 MRR | 2112.01488, 2205.09707, 2404.14989 |
| SPLADE first-pass | **reject** — breaks skipping, inflates posting lists; keep `bm25s` | 2110.11540, 2403.06789 |
| **MRL truncation + binary scan + fp32/int8 rescore** | **adopt** — the only path that fits RAM | 2205.13147, HF quantization, Qdrant |
| **Cross-encoder rerank capped at MiniLM-L6, top-100** | **adopt**, but **measure CPU throughput first** — L12 is +0.01 nDCG for 2× cost | sbert table |
| LLM listwise rerank (RankGPT/FIRST) | **reject** for hot path; FIRST's 2× on seconds is still seconds | 2304.09542, 2406.15657 |
| **LADR-style lexical-seed + graph-expansion** | **already have it — keep and scale it**; it is the published Pareto frontier | 2307.16779, 2404.14989 |
| PGM / Elias-Fano on immutable CSR offsets + neighbour IDs | **investigate** — ~142 GB target; read-only snapshot only | PGM PVLDB 13(8), 2207.02900 |
| GNN retriever (GFM-RAG / GNN-RAG / G-Retriever) | **reject for now** — the one direct test found GNN *hurt*; PPR leads | 2410.20724, 2502.14802 |
| **Keep local-push PPR** | **adopt/keep** — HippoRAG 2 (PPR) is SOTA at 59.8 F1 | 2502.14802 |
| RL traversal policy (Graph-R1) | **reject** — 7 s/query, 120k-node graph | 2507.21892 |
| **Cheap learned query router** | **adopt** — 78× cost spread; a 54.5%-accurate classifier still wins | 2403.14403 |

**The one-line summary:** at 3×10⁹ nodes the learned components that pay are the *cheap* ones — Matryoshka + binary quantization (storage), a small cross-encoder on a tight candidate pool (quality), and a small routing classifier (cost avoidance). The *expensive* learned components — multi-vector late interaction, learned sparse first-pass, GNN retrievers, RL traversal — are all measured at 10⁵–10⁸ units and either do not fit, do not beat PPR on a fair test, or cost seconds per query.

---

## Sources (all fetched directly this session)

1. Santhanam, Khattab, Saad-Falcon, Potts, Zaharia — *ColBERTv2: Effective and Efficient Retrieval via Lightweight Late Interaction*, NAACL 2022 — https://arxiv.org/abs/2112.01488 (+ ar5iv HTML for storage tables)
2. Santhanam, Khattab, Potts, Zaharia — *PLAID: An Efficient Engine for Late Interaction Retrieval* — https://arxiv.org/abs/2205.09707
3. MacAvaney & Tonellotto — *A Reproducibility Study of PLAID* — https://arxiv.org/abs/2404.14989 (HTML)
4. Lassance, Déjean, Formal, Clinchant — *SPLADE-v3: New baselines for SPLADE* — https://arxiv.org/abs/2403.06789
5. Mackenzie, Trotman, Lin — *Wacky Weights in Learned Sparse Representations and the Revenge of Score-at-a-Time Query Evaluation* — https://arxiv.org/abs/2110.11540
6. Kusupati, Bhatt, Rege, Wallingford, Sinha, Ramanujan, Howard-Snyder, Chen, Kakade, Jain, Farhadi — *Matryoshka Representation Learning* — https://arxiv.org/abs/2205.13147
7. HuggingFace — *Binary and Scalar Embedding Quantization for Significantly Faster & Cheaper Retrieval* — https://huggingface.co/blog/embedding-quantization
8. HuggingFace / Sentence-Transformers — *Matryoshka Embedding Models* — https://huggingface.co/blog/matryoshka
9. Qdrant — *Binary Quantization* — https://qdrant.tech/articles/binary-quantization/
10. Marcus, Kipf, van Renen, Stoian, Misra, Kemper, Neumann, Kraska — *Benchmarking Learned Indexes* — https://arxiv.org/abs/2006.12804
11. Kipf, Marcus, van Renen, Stoian, Kemper, Kraska, Neumann — *SOSD: A Benchmark for Learned Indexes* — https://arxiv.org/abs/1911.13014
12. Wongkham, Lu, Liu, Zhong, Lo, Wang — *Are Updatable Learned Indexes Ready?*, PVLDB 15(11):3004–3017 — https://arxiv.org/abs/2207.02900
13. Ferragina & Vinciguerra — *The PGM-index: a fully-dynamic compressed learned index with provable worst-case bounds*, PVLDB 13(8):1162–1175 — https://pgm.di.unipi.it/
14. Li, Miao, Li — *Simple Is Effective: The Roles of Graphs and Large Language Models in Knowledge-Graph-Based Retrieval-Augmented Generation* (SubgraphRAG), ICLR 2025 — https://arxiv.org/abs/2410.20724 (HTML)
15. Jiménez Gutiérrez, Shu, Qi, Zhou, Su — *From RAG to Memory: Non-Parametric Continual Learning for Large Language Models* (HippoRAG 2) — https://arxiv.org/abs/2502.14802 (HTML)
16. Mavromatis & Karypis — *GNN-RAG: Graph Neural Retrieval for Large Language Model Reasoning* — https://arxiv.org/abs/2405.20139
17. He, Tian, Sun, Chawla, Laurent, LeCun, Bresson, Hooi — *G-Retriever: Retrieval-Augmented Generation for Textual Graph Understanding and Question Answering* — https://arxiv.org/abs/2402.07630
18. Luo, Zhao, Haffari, Phung, Gong, Pan — *GFM-RAG: Graph Foundation Model for Retrieval Augmented Generation*, NeurIPS 2025 — https://arxiv.org/abs/2502.01113
19. Luo, E, Chen, Lin, Guo, Xu, Kuang, Song, Wu, Zhu, Tuan — *Graph-R1: Towards Agentic GraphRAG Framework via End-to-end Reinforcement Learning*, ICML 2026 — https://arxiv.org/abs/2507.21892 (HTML)
20. Jeong, Baek, Cho, Hwang, Park — *Adaptive-RAG* — https://arxiv.org/abs/2403.14403 (HTML)
21. Sun, Yan, Ma, Wang, Ren, Chen, Yin, Ren — *Is ChatGPT Good at Search? Investigating Large Language Models as Re-Ranking Agents* (RankGPT) — https://arxiv.org/abs/2304.09542
22. Reddy, Doo, Xu, Sultan, Swain, Sil, Ji — *FIRST: Faster Improved Listwise Reranking with Single Token Decoding* — https://arxiv.org/abs/2406.15657
23. Kulkarni, MacAvaney, Goharian, Frieder — *Lexically-Accelerated Dense Retrieval* (LADR) — https://arxiv.org/abs/2307.16779
24. Sentence-Transformers — *Cross-Encoder Pretrained Models* — https://sbert.net/docs/cross_encoder/pretrained_models.html ; BAAI — *bge-reranker-v2-m3* model card — https://huggingface.co/BAAI/bge-reranker-v2-m3 ; BGE-M3 — https://github.com/FlagOpen/FlagEmbedding/tree/master/research/BGE_M3

**Could not verify (do not cite numbers for these):** SOSD's nanosecond/MB result tables (`learned.systems/papers/sosd.pdf` — expired TLS certificate); Cohere's int8/binary billion-scale cost page (returned page chrome only); the hardware behind sentence-transformers' "Docs/Sec" column.
