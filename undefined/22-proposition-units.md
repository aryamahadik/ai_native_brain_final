# 22 — The Retrieval Atom: Propositions vs Chunks vs Graph Nodes

**Bottom line up front.** The literature's headline claim — "propositions beat passages" — is real but *narrow*, and the narrow part is exactly where we sit. At 3B nodes the proposition route is not a tuning decision, it is a **6.2× index multiplier on top of a corpus that is already 30–100× over a 24–64 GB RAM budget**, plus a **$245k / ~174 GPU-day** construction bill. Every budget-controlled ablation in the field says the thing that actually moves retrieval is **context injection into small units**, not the units being small. That is buyable for ~free. Propositions are not.

---

## 1. What the proposition paper actually measured

*Dense X Retrieval: What Retrieval Granularity Should We Use?* (Chen, Wang, Chen, Yu, Ma, Zhao, Zhang, Yu — arXiv:2312.06648) built FactoidWiki from 6M English Wikipedia pages. Verified corpus statistics (Table 1):

| unit | count | avg length |
|---|---:|---:|
| passages | 41,393,528 | 58.5 words |
| sentences | 114,219,127 | 21.0 words |
| **propositions** | **256,885,003** | **11.2 words** |

That is a **6.21× unit multiplier** over passages, and a **1.19× total-text inflation** (2.42B → 2.88B words) because self-contained propositions must repeat the resolved subject.

Recall@5 / Recall@20 (passage → proposition):

| retriever | passage | proposition | delta |
|---|---|---|---|
| SimCSE (unsup.) | 28.8 / 44.3 | **41.1 / 58.9** | **+12.3 / +14.6** |
| Contriever (unsup.) | 42.5 / 63.8 | **50.1 / 70.0** | +7.6 / +6.2 |
| DPR (sup.) | 66.0 / 78.0 | 65.4 / 77.7 | **−0.6 / −0.3** |
| ANCE (sup.) | 70.7 / 81.4 | 69.9 / 81.1 | **−0.8 / −0.3** |
| TAS-B (sup.) | 64.2 / 77.9 | 63.8 / 78.6 | −0.4 / +0.7 |
| GTR (sup.) | 66.3 / 78.4 | 66.5 / 79.6 | +0.2 / +1.2 |

**This is the single most decision-relevant number in the whole topic.** Proposition indexing is a *crutch for weak or misaligned encoders*. Every supervised retriever gets ≈0 or negative benefit; the paper's own explanation is that they "overfitted to passage-level granularity." EmbeddingGemma-300M is a modern instruction-tuned encoder in the supervised class, and our measured nDCG@10 0.846 / MRR 0.903 on independently-judged qrels says it is already well-aligned to our unit. **The predicted proposition gain for our stack is close to zero, at 6.2× the index.**

**The budget-controlled result** (Table 3, EM at a *fixed retrieved-word budget* — the one experiment in this literature that does not confound granularity with token budget):

- Contriever: EM@100 11.1 → **16.5** (+5.4, +49% rel.); EM@500 22.4 → **26.1**
- DPR: EM@100 24.8 → **28.3**; EM@500 36.1 → **34.3** ← *propositions get **worse** as the budget grows*

At 100 words you fit ~9 propositions but only ~1.7 passages, so propositions win on packing density. At 500 words the passage retriever has room and the advantage inverts for the strongest retriever. **The proposition advantage is a small-budget phenomenon.** Since our whole design target is a *bounded* evidence pack, that is genuinely relevant — but our packs are ~32k tokens, i.e. firmly in the regime where the advantage has already inverted for DPR.

Construction: a **Flan-T5-large "Propositionizer"** distilled from 42,857 GPT-4 passage→proposition pairs. Stated index size: **"The plain index of FactoidWiki is approximately 768GB"**, split into 8 shards. (Arithmetic check: 256.9M × 768 × 4 B = 789 GB. Consistent — fp32 flat.) The paper's only scaling defence is a hand-wave: "efficient indexing techniques can enable sub-linear search times." No latency comparison is given. Limitations are candid: Wikipedia only, English only, 6 bi-encoder retrievers only.

---

## 2. Is a proposition a triple? Almost — and that "almost" is the whole argument

A proposition is a self-contained natural-language sentence with the subject resolved. A triple is `(s, p, o)` over a **closed predicate vocabulary**. Our `candidate_triples` (subject/predicate/object + `evidence_span` + NLI score) is already a proposition store *with a schema* — which means it is **lossier**: quantities, modality, time qualifiers and hedges that do not fit the 20-predicate vocabulary are dropped.

The measured consequence is decisive. HippoRAG 2 (*From RAG to Memory*, Jiménez Gutiérrez, Shu, Qi, Zhou, Su — arXiv:2502.14802) names it the **"concept-context tradeoff"** and fixes it by putting **passage nodes back into the triple graph** (phrase nodes + passage nodes + relation/synonym/context edges). F1:

| method | NQ | PopQA | MuSiQue | 2Wiki | HotpotQA | NarrativeQA |
|---|---|---|---|---|---|---|
| NV-Embed-v2 (plain dense passages) | 61.9 | 55.7 | 45.7 | 61.5 | 75.3 | 25.7 |
| **HippoRAG 2** (phrases **+** passages) | **63.3** | 56.2 | **48.6** | 71.0 | **75.5** | **25.9** |
| GraphRAG | 46.9 | 48.1 | 38.5 | 58.6 | 68.6 | 23.0 |
| RAPTOR | 50.7 | 56.2 | 28.9 | 52.1 | 69.5 | 21.4 |
| **LightRAG** (graph-only) | **16.6** | **2.4** | **1.6** | 11.6 | 2.4 | 3.7 |

Graph/triple-only retrieval **collapses** (LightRAG 1.6 F1 on MuSiQue vs 45.7 for plain dense passages). GraphRAG sits *below* a good dense passage retriever on 4 of 6. The paper attributes it to "LLM-generated noise into the retrieval corpora."

**Verdict: a triple store is not a substitute for a text index. It is a navigation layer.** Our architecture is already correct in shape — `kg_edges` for traversal, node text for scoring. The open question is only whether the *scoring* text should be the whole record.

---

## 3. Context injection is the real lever — and it is nearly free

These are the ablations that hold the unit constant and change only what the unit *knows*:

- **Anthropic Contextual Retrieval** (contextual embeddings + contextual BM25). Metric = 1 − recall@20. Failure rate 5.7% → **3.7% (−35%)** with contextual embeddings; → **2.9% (−49%)** adding contextual BM25; → **1.9% (−67%)** adding reranking. 800-token chunks, 50–100-token generated context, ~8k-token docs, **$1.02 per million document tokens** with prompt caching. They tested top-5/10/20 and found 20 best.
- **Late Chunking** (Günther, Mohr, Williams, Wang, Xiao — arXiv:2409.04701). Embed the *whole* document, pool *afterwards*. BEIR nDCG@10, 256-token chunks: **52.2 → 54.0 (+1.8)**; sentence boundaries 52.4 → 54.3; NFCorpus **23.46 → 29.98 (+6.52)**. **No LLM, no training, no extra storage.** Their small-scale probe put late chunking and LLM-written context at the *same* similarity (~0.85 vs ~0.63 naive). Gains grow with document length.
- **Contextual Document Embeddings** (Morris & Rush — arXiv:2410.02525) bakes neighbour context into the encoder itself; SOTA on MTEB without hard-negative mining. Same idea, moved into training.

**The arbitrage: late chunking delivers a meaningful slice of the contextual-retrieval benefit at zero marginal cost per record.** At 3B records that ratio is the entire decision. And note Anthropic's context is just *"where does this sit"* — it does not have to be LLM-written. We already hold `integration`, `stream`, `structured_fields`, entity labels, and a timestamp per signal. A **deterministic** context prefix should capture most of the 35% and costs nothing.

---

## 4. Semantic / agentic chunking does not work; hierarchy works a little

*Is Semantic Chunking Worth the Computational Cost?* (Qu, Tu, Bao — arXiv:2410.13070) compared fixed-size vs breakpoint-semantic vs clustering-semantic across 10 retrieval datasets and 5 RAGBench sets (stella_en_1.5B_v5, bge-large, all-mpnet), F1@5. **Fixed-size won 3/5 on evidence retrieval; answer-generation BERTScore differences were negligible.** Semantic chunking only helped on *artificially stitched* high-topic-diversity corpora. Conclusion, verbatim: *"the computational costs associated with semantic chunking are not justified by consistent performance gains."*

Chroma's token-level evaluation agrees and adds the mechanism: their `LLMSemanticChunker` got the **best recall (91.9%) and the worst precision (3.9%)** vs `ClusterSemantic` at 87.3% / **8.0%** — the LLM just made bigger chunks. Their headline negative: OpenAI's default 800/400 config "resulted in slightly below-average recall and the lowest scores across all other metrics."

RAPTOR (Sarthi, Abdullah, Tuli, Khanna, Goldie, Manning — arXiv:2401.18059) with a *fixed* UnifiedQA-3B reader: QuALITY 56.6 vs DPR 53.1; QASPER F1 36.70 vs 32.23; NarrativeQA ROUGE-L 30.87 vs 29.56. Real, modest. (The famous "+20% absolute on QuALITY" is with GPT-4, not a controlled retrieval ablation.) Summary compression ratio 0.28 → geometric tree overhead ≈ **+39% index**, linear build time and token cost, LLM per cluster. HippoRAG 2 shows it does not travel: RAPTOR 28.9 F1 on MuSiQue vs 48.6.

Hierarchical *retrieval* (document→passage, Liu et al., arXiv:2110.15439, "DHR") is the structurally cheap version of this and is what "parent-document / small-to-big" means in practice. Sentence-window retrieval has no rigorous published ablation I could verify — **treat it as folklore, low confidence.**

---

## 5. Controlling for token budget — including our own 16-point spread

Most papers confound unit size with retrieved-token budget. Chroma's table lets us de-confound it (text-embedding-3-large):

| config | tokens retrieved | recall | precision | IoU |
|---|---:|---:|---:|---:|
| n=5 × 800 (overlap 400) | ≤4,000 | 85.4 | 1.5 | 1.5 |
| n=5 × 400 (0) | 2,000 | 89.5 | 3.6 | 3.6 |
| **n=10 × 200 (0)** | **2,000** | **92.8** | **3.7** | **3.7** |
| n=5 × 200 (0) | 1,000 | 88.1 | 7.0 | 6.9 |

**At a matched ~2,000-token budget, ten 200-token units beat five 400-token units on recall (92.8 vs 89.5) and tie on precision.** And a 1,000-token budget of small units *out-recalls* a 4,000-token budget of large overlapping ones (88.1 vs 85.4) at **4.7× the precision**. Overlap is strictly bad for IoU.

**This reframes our own measurement.** We recorded a 16-point spread from chunk size alone with the optimum *inverting* between arms: fixed-top-30 wanted 1200 (57.4%), the saturation-sweep engine wanted 500 (61.7%). But 30 × 1200 = 36k tokens and 64 × 500 = 32k tokens — **both arms converged on the same budget by different routes.** The 16 points were mostly a *budget* effect wearing a *chunk-size* costume. The residual +4.3 at matched budget (61.7 vs 57.4, n=60, not significant) is the honest chunk-size effect, and it points the same way Chroma does: smaller units, more of them.

Our LoCoMo depth sweep is the cleanest budget curve we own: 30→80%, **60→85%**, 90→83%, 120→82%, full-context→82%. An inverted U with a peak, matching Chroma's "recall could reach a maximum before relevant information is diluted." *The Power of Noise* (arXiv:2401.14887) explains the downslope: high-scoring **non-answer-bearing** documents actively hurt, while *random* documents can help accuracy by up to 35%. Near-miss distractors are the enemy — which is precisely what 6.2× near-duplicate propositions from the same record would flood the top-k with.

LongRAG (Jiang, Ma, Chen — arXiv:2406.15319) runs the other way: 22M passages → **600K 4K-token units (36.7×)**, NQ answer recall@1 **71.69%** vs DPR ~52%, EM 62.7. **Be adversarial about this one**: it feeds ~30k tokens to the reader against a ~1k-word baseline. That is not a retrieval win, it is a bigger-context win, and it is useless for a *bounded, high-precision* evidence pack.

---

## 6. What breaks at 3 billion nodes

**Index size.** Verified anchor: 256.9M propositions → 768 GB fp32 flat index.

| granularity @ 3B records | units | fp32 768-d | int8 (4×) | binary (32×) |
|---|---:|---:|---:|---:|
| KG node (today) | 3.0B | 9.2 TB | 2.3 TB | **288 GB** |
| + late-chunked windows (~3×) | 9.0B | 27.6 TB | 6.9 TB | 864 GB |
| **propositions (6.21×)** | **18.6B** | **57.1 TB** | **14.3 TB** | **1.79 TB** |

Add the ANN graph itself: HNSW at M=16 is ~64–128 B/node of links → **384 GB for 3B nodes before a single vector**. DiskANN (Subramanya et al., NeurIPS'19) indexes **1B points on one workstation with 64 GB RAM + an SSD, >5,000 QPS, <3 ms mean, 95%+ recall@1** on 16 cores, where FAISS/IVFOADC+G+P "plateau at around 50% 1-recall@1". SPANN (Chen et al., arXiv:2111.08566) does 1B at **90% recall@1/@10 in ~1 ms on 32 GB**, 2× faster than DiskANN at equal recall. Scaling those ratios: 3B nodes ≈ **96–192 GB RAM**, already 1.5–8× past our envelope; 18.6B propositions ≈ **0.6–1.2 TB RAM**. Binary quantization (Qdrant: 32× compression, 0.98 recall@100 with 4× oversampling) is mandatory, not optional — and it still does not rescue the proposition route.

**Construction cost.** Anthropic's own figure, $1.02 per million document tokens *with* prompt caching. 3B records × ~80 tokens ≈ 240B tokens → **≈ $245,000** for one pass, and it must be re-run on every re-sync. The self-hosted route (Flan-T5-large over 3B records at a generous 200 rec/s/GPU) is **≈4,200 GPU-hours ≈ 174 GPU-days**. On an 8-core CPU box: never. This is exactly the wall Microsoft named when LazyGraphRAG shipped at **"0.1% of the costs of full GraphRAG"** with **"more than 700 times lower query cost"** than GraphRAG global search — by *deferring all LLM use to query time*.

**Five failure modes specific to us, beyond size:**
1. **Result-diversity collapse.** 6.2× units means the top-10 can be ten propositions from *one* record. Dense X hides this by crediting the parent passage. We would need dedup-to-parent *before* RRF, or our fused top-k degenerates.
2. **BM25 re-tuning.** avgdl drops 58.5 → 11.2 words. Our `KG_BM25_K1`/`_B` were tuned at record granularity; length normalisation and k1 saturation behave completely differently on 11-word docs. Postings count rises 6.2× while total tokens rise only 1.19×.
3. **Graph blow-up.** If propositions become *vertices*, |V| goes 3B → 18.6B and Andersen–Chung–Lang push cost (bounded by 1/(α·ε)) meets an exploded degree distribution. Propositions must be **index entries pointing at existing nodes**, never new vertices.
4. **Multi-tenancy.** Per-workspace DB pairs mean per-workspace ANN indices. A 6.2× fixed overhead is paid by every small tenant for a gain the supervised-retriever result says they will not get.
5. **Provenance.** Our no-hallucination contract needs a source span per claim. A proposition *is* a span — that is genuinely the one place the proposition unit is architecturally superior to a record.

---

## 7. Recommendation

1. **Keep the KG node as the retrieval TARGET** (dedup key, traversal anchor, provenance owner). Change the **scoring unit** to a capped set of sub-record windows and score the node as max-over-windows. This is parent-document retrieval, and it is the only design that buys proposition-like precision without multiplying the vector index by the number of windows *retrieved*.
2. **Ship late chunking first.** Free, no LLM, +1.8 nDCG@10 average on BEIR and +6.5 on the long-document set, and our records are exactly the long/structured shape where it helps.
3. **Add a deterministic context prefix** (integration · stream · date · entity labels, from `structured_fields`) instead of an LLM-written one. Anthropic's −35% failure came from *context*, not from *the LLM writing it*.
4. **Do not LLM-propositionize 3B records.** $245k / 174 GPU-days, for a gain that measured ≈0 on every supervised retriever.
5. **Keep triples as edges only.** LightRAG's 1.6 F1 on MuSiQue is the cost of forgetting this.
6. **Retrieve more, smaller.** Matched-budget evidence favours it (92.8 vs 89.5), and our own depth peak is ~60 units.
7. **Never quote a granularity number that is not matched on retrieved-token budget.** Our own 16-point spread was mostly budget, and so is LongRAG's headline.

---

### Sources

- [Dense X Retrieval: What Retrieval Granularity Should We Use? (arXiv:2312.06648)](https://arxiv.org/abs/2312.06648) · [ar5iv full text](https://ar5iv.labs.arxiv.org/html/2312.06648)
- [Anthropic — Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [Late Chunking (arXiv:2409.04701)](https://arxiv.org/html/2409.04701v3) · [Jina blog](https://jina.ai/news/late-chunking-in-long-context-embedding-models/)
- [Is Semantic Chunking Worth the Computational Cost? (arXiv:2410.13070)](https://arxiv.org/html/2410.13070v1)
- [Chroma — Evaluating Chunking Strategies for Retrieval](https://www.trychroma.com/research/evaluating-chunking)
- [RAPTOR (arXiv:2401.18059)](https://arxiv.org/html/2401.18059v1)
- [LongRAG (arXiv:2406.15319)](https://arxiv.org/html/2406.15319v2)
- [HippoRAG 2 / From RAG to Memory (arXiv:2502.14802)](https://arxiv.org/html/2502.14802v1)
- [The Power of Noise (arXiv:2401.14887)](https://arxiv.org/abs/2401.14887)
- [Contextual Document Embeddings (arXiv:2410.02525)](https://arxiv.org/abs/2410.02525)
- [Mix-of-Granularity (arXiv:2406.00456)](https://arxiv.org/abs/2406.00456)
- [Meta-Chunking (arXiv:2410.12788)](https://arxiv.org/abs/2410.12788)
- [Dense Hierarchical Retrieval (arXiv:2110.15439)](https://arxiv.org/abs/2110.15439)
- [DiskANN, NeurIPS'19](https://papers.nips.cc/paper/9527-rand-nsg-fast-accurate-billion-point-nearest-neighbor-search-on-a-single-node)
- [SPANN (arXiv:2111.08566)](https://arxiv.org/abs/2111.08566)
- [Qdrant — Quantization](https://qdrant.tech/documentation/guides/quantization/)
- [Microsoft Research — LazyGraphRAG](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/)
