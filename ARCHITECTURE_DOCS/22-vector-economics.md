# 22 — Storing 3 Billion Embeddings: the honest bytes-vs-recall curve

**Scope.** 3×10⁹ nodes, EmbeddingGemma-300M 768-d, commodity box (8-core, 24–64 GB RAM, NVMe).
Every number below is either extracted from a primary source (cited) or computed here from stated
inputs. Arithmetic is decimal-input / binary-output (GiB = 2³⁰).

---

## 1. The one number that decides the whole design

3×10⁹ × 768 × 4 B = **8,583 GiB ≈ 8.4 TiB** of float32.

That is not a memory problem, it is an *architecture* problem — and the vectors are not even the
worst part. **The HNSW graph alone, with no vectors at all, does not fit.** For hnswlib at M=16 the
per-node cost is `2·M·4 + 4` (level-0 links) + 8 (label) + 8 (linkLists ptr) + ~4.5 (expected upper
levels at mult=1/ln M) ≈ **153 B/node → 426 GiB at 3×10⁹**. At M=32 it is 783 GiB.

> **Finding 1 (highest confidence, pure arithmetic).** Our current `hnswlib` + resident-vectors
> design is architecturally dead at 3×10⁹ *regardless of which quantizer we pick*. 426 GiB of pure
> adjacency on a 64 GB box is a 6.7× overshoot before a single dimension is stored. The question is
> therefore never "which compression fits in RAM" — it is "what stays in RAM as a **router**, and
> what streams from NVMe."

---

## 2. Bytes/vector and measured recall retention

Retention = quality kept vs the same model's float32, on a *retrieval* metric (nDCG@10 or
Recall@k), not an aggregate benchmark mean. Storage is the flat vector payload at 3×10⁹, excluding
any index.

| Representation | B/vec | Total @3e9 | Measured retention | Source of the retention number |
|---|---:|---:|---|---|
| float32 768-d | 3072 | **8583 GiB** | 100% (baseline) | — |
| float16 / bf16 | 1536 | 4292 GiB | ~100% *(no primary measurement found)* | low confidence |
| int8 SQ (+8 B scale) | 776 | 2168 GiB | **90.8%–100%**, model-dependent | HF blog, MTEB Retrieval NDCG@10 |
| int8 SQ + 4–5× rescore | 776 | 2168 GiB | **~99%** | HF blog, explicit |
| E-RaBitQ 7-bit | 682 | 1905 GiB | **>99% without any rerank** | Extended RaBitQ §5.2.2 |
| E-RaBitQ 5-bit | 490 | 1369 GiB | **>95% without any rerank** | Extended RaBitQ §5.2.2 |
| E-RaBitQ 4-bit | 394 | 1101 GiB | **>90% without rerank** | Extended RaBitQ §5.2.2 |
| E-RaBitQ 3-bit | 298 | 833 GiB | **>95% on OpenAI text embeddings** | Extended RaBitQ §5.2.2 |
| PQ m=192×8bit | 192 | 536 GiB | data-dependent; **<60% on MSong even with rerank** | RaBitQ §1, §5.2.1 |
| PQ/OPQ m=32 (DiskANN) | 32 | 89 GiB | 95%+ 1-recall@1 *with full-precision rerank from SSD* | DiskANN abstract |
| **1-bit RaBitQ / BQ** | **106** | **296 GiB** | **74.8% – 96.5% depending on the model** | HF blog table |
| 1-bit + rescore | 106 | 296 GiB | 96.45% (mxbai-1024d); **90% @138M needs 200 rescores** | HF blog / Elastic BBQ |
| MRL-256 float32 | 1024 | 2861 GiB | **92.3%** (EmbeddingGemma retrieval) | arXiv:2509.20354, verified below |
| MRL-256 int8 | 264 | 738 GiB | ~92% × ~99% ≈ **91%** *(composed, unmeasured)* | low confidence |
| MRL-256 1-bit | 42 | **117 GiB** | *unmeasured for this model* | low confidence |
| MRL-128 1-bit | 26 | **73 GiB** | *unmeasured; ≤82.6% ceiling* | low confidence |
| **no vectors (BM25 only)** | **0** | **0 GiB** | **68.8%** of our own fused nDCG@10 | our `tools/bench_retrieval.py` |

**The extreme is worth stating plainly.** Our own pooled, independently-judged benchmark (§0bh)
measured BM25-only at nDCG@10 **0.597** against weighted-RRF fusion at **0.868** — i.e. dropping
*every vector byte* costs 31% of ranking quality, not 90%. Dense-only was 0.811. Any compression
that lands below ~0.60 effective quality is strictly worse than deleting the vector store.

---

## 3. What the vendor numbers omit — three adversarial findings

### 3.1 Binary-quantization retention is model-dependent, and 768-d is the danger zone

The Hugging Face / mixedbread study (MTEB retrieval subset, 15 benchmarks, k=100, rescore ×4)
measured, as NDCG@10:

| model | dim | fp32 | int8 | binary |
|---|---:|---:|---:|---:|
| mxbai-embed-large-v1 | 1024 | 54.39 | 52.79 (97%) | 52.46 (**96.45%**) |
| Cohere-embed-english-v3.0 | 1024 | 55.0 | 55.0 (**100%**) | 52.3 (94.6%) |
| nomic-embed-text-v1.5 | 768 | 53.01 | — | 46.49 (87.7%) |
| **e5-base-v2** | **768** | 50.77 | 47.54 (94.7%) | **37.96 (74.77%)** |
| all-MiniLM-L6-v2 | 384 | 41.66 | 37.82 (90.8%) | 39.07 (93.8%) |

The blog's own summary row says "binary ≈ 96%". That is the **best** case. e5-base-v2 — a 768-d
model, the same width as EmbeddingGemma — lost **a quarter of its NDCG@10**, which the authors
attribute to *dimension collapse* (the model only uses a subspace of the latent space, and binarising
collapses it further). They conclude, correctly, that "quantization doesn't universally work with all
embedding models."

> **Finding 2.** EmbeddingGemma has **no published binary-quantization retention number**. Given that
> the two 768-d models in the only public comparison scored 87.7% and 74.8%, assuming ~96% for our
> stack is unjustified. This must be measured on our own corpus before any 1-bit design is committed.
> Note RaBitQ is *not* naive sign-bit BQ — its random rotation is specifically designed to defeat
> this failure mode — so the honest position is "RaBitQ probably fixes it, unverified for this model."

### 3.2 Binary recall collapses with corpus size — the vendor demos are all small

| source | N | dim | oversample / rerank | recall |
|---|---:|---:|---|---|
| Qdrant | 100K | 1536 | 3× | 0.9847 |
| Qdrant | 1M | 1536 | 3× | 0.9826 |
| Qdrant | 1M | 3072 | 3× | 0.9966 |
| **Elastic BBQ** | **138M** | **1024** | k=10, ef=20, **no rerank** | **45%** |
| **Elastic BBQ** | **138M** | **1024** | ef=100, **rerank 50** | **70%** (18 ms, 452 QPS) |
| **Elastic BBQ** | **138M** | **1024** | ef=1000, **rerank 200** | **90%** (42.5 ms, 168 QPS) |

Elastic's config label is `k-num_candidates-rerank`, where rerank is "the number of candidates to
rerank … then rescore the top k values with the raw float32 vectors."

> **Finding 3 (the most decision-relevant).** Between 1M and 138M vectors the rerank depth needed for
> ~90%+ recall goes from **3×** to **20×** (200 rescores for k=10), and latency goes 18 ms → 42.5 ms.
> Hamming space has only 1025 distinct distances for a 1024-d code; as N grows the top-k ties
> explode, so the *shortlist* degrades even though per-vector error is unchanged. Extrapolating
> Qdrant's 3× result to 3×10⁹ — a further 22× jump — is not defensible. Plan for a rerank depth in
> the **200–1000** range, and treat any citation of "0.98 recall with 3× oversampling" as a
> measurement on a corpus 3,000× smaller than ours.

### 3.3 EmbeddingGemma's MRL headline hides the retrieval column

EmbeddingGemma explicitly supports MRL truncation 768 → 512 → 256 → 128 (arXiv:2509.20354 §3;
"EmbeddingGemma provides d = 768 dimensional embeddings, additionally supporting 512, 256, and 128
dimensional embeddings via MRL"). The paper and model card advertise Mean(Task). The paper's Table 5
also carries the seven per-task-type columns. **I recovered the column mapping and verified it
arithmetically**: the mean of the seven task-type values reproduces the printed Mean(TaskType) at all
four dimensions (768: 65.11 vs printed 65.1; 512: 64.59/64.6; 256: 64.01/64.0; 128: 62.69/62.7).

| dim | Mean(Task) | retention | **MTEB(eng,v2) Retrieval** | **retention** |
|---:|---:|---:|---:|---:|
| 768 | 69.67 | 100% | **55.7** | **100%** |
| 512 | 69.18 | 99.3% | **54.0** | **96.9%** |
| 256 | 68.37 | 98.1% | **51.4** | **92.3%** |
| 128 | 66.66 | 95.7% | **46.0** | **82.6%** |

> **Finding 4.** The advertised "-1.3 points at 256-d" is an average over classification, clustering,
> STS and summarisation — tasks that are insensitive to truncation. **Retrieval, the only task we
> run, degrades 3× faster.** 256-d costs 7.7% of retrieval quality (not 1.9%); 128-d costs **17.4%**
> and is disqualified. 512-d at 96.9% is the only genuinely cheap truncation. MRL is a real 3× byte
> win at 256-d, but it must be booked at its retrieval price, and it *stacks multiplicatively* with
> quantisation loss — the HF authors estimate MRL-to-128 plus binary at "~10% reduction in quality,"
> which for us would compound on top of the 17.4% already lost.

---

## 4. RabitQ and Extended RaBitQ — the strongest result in the literature

RaBitQ (Gao & Long, SIGMOD'24, arXiv:2405.12497) quantises a D-dim vector to a D-bit string with an
**unbiased** distance estimator carrying a rigorous O(1/√D) error bound — the property PQ lacks. The
paper's motivating failure is that PQ "has no more than 60% recall even with re-ranking" on MSong,
and that PQx4fs/OPQx4fs show ~100% *maximum* relative error even on datasets where they do well,
versus ≤40% for RaBitQ. Because the bound is rigorous, the rerank set is chosen *by the bound*
rather than by a hand-tuned candidate count — the paper's central practical claim, since it observes
that the PQ rerank hyper-parameter "can vary largely across different datasets."

Extended RaBitQ (arXiv:2409.09913, SIGMOD'25) generalises this to B bits/dim with asymptotically
optimal space-vs-error. Its headline measurements, on IVF, K=100:

- **4-bit → >90%, 5-bit → >95%, 7-bit → >99% recall on all tested datasets, with NO reranking**
  (i.e. no raw-vector fetch at all).
- On the **OpenAI text-embedding datasets specifically** (1536-d and 3072-d, the closest public
  analogue to our workload) **3-bit suffices for >95% recall.**
- Scale check on **MSMARCO, 113,520,750 × 1024-d**: raw vectors **433.47 GB**, RaBitQ-4 **56.94 GB**
  at >95% recall without reranking — a 7.6× reduction *measured at 100M scale*, not extrapolated.
- Quantisation cost is not a bottleneck: 10⁶ × 3072-d at B=5 takes 64.6 s on 48 cores; the 113M-row
  MSMARCO set at B=9 took ~2 hours (vs >1 day to build the IVF index).

> **Finding 5.** Extended RaBitQ at **3–4 bits** is the best-supported operating point for text
> embeddings, and it is a *different design* from binary+rescore: it removes the raw-vector fetch
> from the critical path entirely. At 3 bits, 3×10⁹ × 768-d = **833 GiB** — still NVMe-resident, but
> it makes the *posting-list scan* cheap without a rerank round-trip.

---

## 5. The rerank budget: NVMe is not the bottleneck, and this is the good news

A 768-d float32 vector is 3072 B — it fits in **one 4 KiB page**. Assuming ~100 µs random-read
latency at queue depth 32 (conservative for consumer NVMe; ~500K IOPS):

| rerank depth | round-trips @QD32 | wall time | bytes read |
|---:|---:|---:|---:|
| 50 | 2 | 0.20 ms | 0.20 MiB |
| 200 (Elastic's 90%-recall setting) | 7 | **0.70 ms** | 0.78 MiB |
| 400 (HF's ×4 multiplier at k=100) | 13 | 1.30 ms | 1.56 MiB |
| 1000 | 32 | 3.20 ms | 3.91 MiB |
| 4000 | 125 | 12.50 ms | 15.6 MiB |

> **Finding 6.** Full-precision rescoring of 200–400 candidates costs **under 1.5 ms of NVMe**. Against
> our own measured 31 ms retrieval and a 45–450 s investigation, **the rerank is free.** Every design
> that trades "more rerank" for "fewer resident bytes" is a good trade for us. This is precisely
> DiskANN's insight: it keeps 32-byte PQ codes in RAM and stores each node's full-precision vector
> **on the same 4 KiB sector as its adjacency list**, so the rerank data arrives as a side-effect of
> the graph traversal at zero extra I/O. It hits 95%+ 1-recall@1 at <5 ms and >5000 QPS on 1×10⁹
> 128-d points with **64 GB RAM** and a commodity SSD, holding disk round-trips under ten (beam width
> 2–8). SPANN (NeurIPS'21) reaches 90% recall@1 and recall@10 in **~1 ms with 32 GB** on SIFT1B and
> SPACEV1B (60 GB on DEEP1B), roughly 2× faster than DiskANN at equal memory.

---

## 6. What actually fits — and the only viable architecture

Nothing flat fits. At 75% headroom, 3×10⁹ × 768-d needs ≤ 19/48/192 GB for a 24/64/256 GB box:

- 24 GB: **nothing**, at any bit rate, including 1-bit (296 GiB).
- 64 GB: **nothing** flat. MRL-128 + 1-bit is 73 GiB — over budget, and capped at 82.6% retrieval.
- 256 GB: MRL-256 + 1-bit (117 GiB) or DiskANN-style 32-B PQ (89 GiB) fit — but only as *shortlisters*.

So the resident structure must be a **router over partitions**, not a per-vector index. Sizing a
SPANN-style centroid set (postings on NVMe, centroids in RAM):

| centroid ratio | #centroids | fp32 768-d | int8 MRL-256 | avg posting len |
|---:|---:|---:|---:|---:|
| 12% (SPANN paper) | 360 M | 1030 GiB | 88.5 GiB | 8 |
| 3% | 90 M | 257 GiB | 22.1 GiB | 33 |
| **1%** | **30 M** | 85.8 GiB | **7.4 GiB** | **100** |
| 0.3% | 9 M | 25.7 GiB | 2.2 GiB | 333 |

> **Finding 7 — the recommended shape.** A **1% centroid ratio with int8 MRL-256 centroids costs
> 7.4 GiB of RAM** and leaves the full 768-d payload on NVMe. That fits a **24 GB** box with room for
> the BM25 postings, the graph adjacency, and the LLM. SPANN's own ratio (12%) is tuned for 128-d
> byte vectors; at 768-d we must trade centroid count for posting length, which is exactly what the
> cheap rerank budget in §5 pays for.

**Recommended stack for 3×10⁹:**
1. **Router in RAM:** ~1% IVF centroids as int8 MRL-256 (7.4 GiB). Retrieval retention at 256-d is
   92.3% — acceptable for *routing*, because routing errors are recoverable by nprobe, unlike
   final-ranking errors.
2. **Postings on NVMe:** Extended RaBitQ at 3–4 bits (833–1101 GiB), giving >90–95% recall on
   OpenAI-class text embeddings **without a rerank round-trip**.
3. **Optional rescore:** full float32 co-located on the same 4 KiB page as the node's adjacency
   (DiskANN's trick), 200–400 deep, ~0.7–1.3 ms.
4. **Keep BM25.** It is 0 vector bytes and our own measurement puts it at 68.8% of fused quality
   standalone; more importantly it recovers identifiers/versions/error-classes that survive
   quantisation badly. Under aggressive compression the lexical leg's relative value *rises*.
5. **Do not truncate below 512-d for the final scoring stage.** 256-d is a router; 128-d is not
   usable at 82.6% retrieval retention.

**What breaks at 3×10⁹ specifically:** (a) HNSW adjacency exceeds RAM 6.7× before vectors;
(b) Hamming-space tie explosion pushes binary rerank depth from 3× to ≥20× (measured 1M→138M);
(c) our per-workspace DB-pair isolation means the router must be *shardable by tenant*, or one
resident router serves 3×10⁹ across all tenants and the contextvar isolation becomes a per-posting
filter — a design change, not a tuning knob; (d) index BUILD becomes the wall — SPANN/DiskANN report
>1 day for 10⁹ IVF construction, and 3×10⁹ demands incremental, resumable partitioning.

**Explicitly unmeasured (do not ship on faith):** EmbeddingGemma under 1-bit or RaBitQ at any bit
rate; MRL-256 stacked with quantisation; and any of the above at >10⁸ rows on our hardware. The
cheapest decisive experiment is Extended RaBitQ at B=3,4,5 on 10⁷ of our own nodes, scored with the
existing `tools/bench_retrieval.py` pooled qrels — that reuses the one judge in this codebase whose
labels do not come from the retriever.

---

## Sources

- Gao & Long, *RaBitQ: Quantizing High-Dimensional Vectors with a Theoretical Error Bound for ANN Search*, SIGMOD'24 — arXiv:2405.12497 (full PDF extracted)
- Gao, Gou, Xu, Yang, Long, Wong, *Practical and Asymptotically Optimal Quantization…* (Extended RaBitQ), SIGMOD'25 — arXiv:2409.09913 (full PDF extracted)
- Google DeepMind, *EmbeddingGemma: Powerful and Lightweight Text Representations* — arXiv:2509.20354 (full PDF extracted; Table 5 column mapping verified arithmetically) + HF model card `google/embeddinggemma-300m`
- Shakir, Aarsen, Lee, *Binary and Scalar Embedding Quantization for Significantly Faster & Cheaper Retrieval*, HF Blog, 2024-03-22
- Qdrant, *Enhance Search Efficiency with Binary Quantization* (DBpedia/OpenAI benchmarks)
- Elastic Search Labs, *Better Binary Quantization (BBQ) in Lucene and Elasticsearch* (138M × 1024-d)
- Elastic Search Labs, *RaBitQ Binary Quantization 101*
- Chen et al., *SPANN: Highly-efficient Billion-scale ANN Search*, NeurIPS 2021 — arXiv:2111.08566
- Subramanya et al., *DiskANN: Fast Accurate Billion-point Nearest Neighbor Search on a Single Node*, NeurIPS 2019
- Sun, Simcha, Dopson, Guo, Kumar, *SOAR: Improved Indexing for ANN Search*, NeurIPS 2023 — arXiv:2404.00774
- Kusupati et al., *Matryoshka Representation Learning* — arXiv:2205.13147
- Guo et al., *Accelerating Large-Scale Inference with Anisotropic Vector Quantization* (ScaNN) — arXiv:1908.10396
- In-house: `tools/bench_retrieval.py` pooled-qrel results, CLAUDE.md §0bh/§0bg

*Method note: 6 web searches were run before the session's search budget was exhausted; the
remainder of the evidence was gathered by fetching ~15 primary sources directly (arXiv PDFs
extracted locally with PyMuPDF) rather than via search snippets.*
