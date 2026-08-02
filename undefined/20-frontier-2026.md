# 20 — The 2025→2026 Frontier Scan: what everyone else will miss

**Scan window:** Oct 2025 → 2 Aug 2026. **Method:** arXiv listings (cs.IR/cs.DB/cs.CL), the SIGMOD 2026
accepted-paper list, the VecDB@VLDB2026 accepted-paper list, HuggingFace trending, Awesome-GraphRAG
commits, MSR blog, vendor blogs. Every number below carries its source. Anything I could not verify
from a primary source is marked **[low-confidence]**.

**The one-line summary:** the frontier moved *away* from "bigger index, bigger context" and *toward*
three things we already half-have — (1) **precision-bounded evidence packs** because attention
mathematically dilutes, (2) **query-time / relation-free graph construction** because LLM triple
extraction is the noise floor, and (3) **disk-native indexes with per-tenant structure** because
RAM is the only thing that does not scale to 3B. The single most dangerous result for us is a
*theoretical* one (LIMIT), and it says our dense leg has a hard ceiling that no better model fixes.

---

## A. Storage & index — what actually runs 3B on commodity iron

**1. OdinANN / PipeANN — USENIX FAST '26 (Feb 2026), artifact `MachineLearningSystem/26FAST-PipeANN`.**
`"<1ms in billion-scale vectors (top-10, 90% recall)"`, `"20K QPS"`, `"1.14x-2.02x of in-memory
graph-based index but >10x less memory usage"`. Search-only footprint `"~40GB per billion vectors"`;
with updates `"only <90GB"`. Needs `io_uring` (Linux ≥5.15) and ~700–900 GB SSD for SIFT-1B/SPACEV-1.4B.
Hard limit: `"less than 2B vectors to avoid integer overflow"`.
**Why this changes the design:** this is the existence proof that 1B vectors answer sub-millisecond on
one box — but 40 GB/B *exceeds our 24 GB floor*, and the 2B integer-overflow ceiling means a 3B-node
graph **must be sharded regardless of hardware**. Plan shards now, not later.

**2. SPFresh (billion-scale in-place update).** `2.41×` lower tail latency than DiskANN with `"only
10GB memory and 2 cores"`. **Why:** in-place update at 10 GB/2 cores is the profile our commodity
target actually has. Rebuild-based indexes are disqualified — our write path is streaming (§0aj).

**3. QVCache: A Query-Aware Vector Cache — arXiv 2602.02057 (Feb 2026).** `"sub-millisecond cache-hit
latency"`, `"reducing end-to-end query latency by up to 40-1000x"`, at a `"megabyte-scale memory
footprint"` **bounded independently of dataset size**, by exploiting *temporal-semantic locality*.
**Why:** this is LazyKG's missing sibling. LazyKG bounds memory by nodes-touched; QVCache bounds it by
*queries-repeated*. A PM workspace has extreme query repetition. Adding a semantic query cache in front
of the fused retriever is probably the cheapest large win available to us. Caveat: gains are zero on
workloads without repetition — measure our own query-repeat rate before building it.

**4. Curator — SIGMOD 2026 / arXiv 2601.01291v3 (multi-tenant variant 2401.07119).** Indexes each
tenant with a tenant-specific clustering tree encoded as **sub-trees of one shared clustering tree**:
`"search performance on par with per-tenant indexing, while maintaining memory consumption at the same
level as metadata filtering on a single, shared index"`. Filter variant: up to `20.9×` latency
reduction, `5.5%` build overhead, `4.3%` memory overhead.
**Why this changes the design:** we currently do **one ArcadeDB database pair per workspace** with
contextvar isolation. That is the "per-tenant index" arm — best latency, worst memory, and it does not
survive N workspaces × 3B nodes. Curator is the published answer to exactly our problem, and it costs
4.3% memory rather than a linear factor. This is the highest-value structural borrow in this scan.

**5. SIGMOD 2026 disk/layout cluster.** `GPS: Revisiting the Data Layout for Disk-based
High-Dimensional Vector Search` (Peiqi Yin et al.); `Efficient Index Layout and Search Strategy for
Large-scale High-dimensional Vector Similarity Search`; `SAQ: Pushing the Limits of Vector Quantization
through Code Adjustment and Dimension Segmentation`; `Through the Lens of Hubness: A Revisit on
Graph-Based Approximate Nearest Neighbor Search` (Mengzhao Wang et al.).
**Why:** the field's 2026 consensus is that **layout beats algorithm** on SSD. Our hnswlib index is an
in-memory structure with no layout story; at 3B it is the wrong primitive.

**6. VecDB@VLDB2026 (4 Sep 2026, Boston) — the sharpest single list in this scan.** Notable:
`In-Place Updates of a Graph Index for Streaming ANN` (Haike Xu, Simhadri, Bernstein, Chandramouli);
`JAG: Joint Attribute Graphs for Filtered Nearest Neighbor Search` (Xu, Blelloch, Dhulipala, Jayaram,
Łącki); `Stop Indexing at Full Precision: Revisiting Clustering for Vector Embeddings` (Kuffo, Boncz);
`Almost Navigable Graphs` (Avi, Musco); `Revisiting RaBitQ and TurboQuant` (Gao, Gou et al.);
`AgentTrace: Characterizing Locality in Billion-Scale Vector Search Workloads` (HPE + UCSD);
`Aggregate Recall Is Not Per-Slice Reliability: A Distribution-Free Coverage Contract for Embedding
Retrieval` (Sneiderman); `Multi-Vector Embeddings are Provably More Expressive than Single Vector
Embeddings` (Jayaram).
**Why:** "Aggregate Recall Is Not Per-Slice Reliability" is aimed straight at how *we* report numbers.
Our nDCG@10 0.846 is an aggregate over 12 queries; per-workspace reliability is unmeasured. Adopt a
coverage contract before quoting a global figure to anyone.

**7. LIGHTNE 2.0 (2302.07084) — 1.7B nodes / 124B edges, shared-memory CPU-only single machine, embedded
in ~30 min.** **Why:** billion-node graph *work* on one machine is established. What is NOT established
anywhere I could find is billion-node **4–8-hop traversal in milliseconds** — that gap is real and is
where our PPR/local-push bet lives.

---

## B. The result that could invalidate our dense leg

**8. On the Theoretical Limitations of Embedding-Based Retrieval — Weller, Boratko, Naim, Lee (Google
DeepMind), arXiv 2508.21038v2, Aug 2025, revised 12 Mar 2026.** The number of top-k document subsets a
single-vector embedding can return is **bounded by the embedding dimension**. They fit a critical-n
curve: `y = −10.53 + 4.03d + 0.052d² + 0.0037d³` (r² = 0.999), y = corpus size at which dimension d
breaks. On their LIMIT dataset (50k docs) — a *trivially simple* task — `E5-Mistral 7B (4096d)` gets
**Recall@100 = 8.3**, `Qwen3 Embed (4096d)` **7.3**, `Snowflake Arctic L` **7.6**. **BM25 gets
Recall@100 = 19.8**, beating every one of them.
**Why this changes the design — read this twice.** Plug d = 768 (EmbeddingGemma) into that cubic and
the representable-subset ceiling is *orders below* 3B nodes. **Our BM25 and graph legs are not
"nice-to-have diversity" — they are the mathematical escape hatch from a proven ceiling on the dense
leg.** Our own measured weights (dense 1.0 / BM25 0.8 / graph 0.3) are, in hindsight, under-weighting
lexical for exactly the LIMIT reason. Re-sweep BM25 weight at *corpus scale*, not at 22.6k nodes —
the ceiling is a function of n, so the optimum weights we measured at 22.6k **will not hold at 3B**.
This is the single most important item in this document.

**9. Multi-Vector Embeddings are Provably More Expressive than Single Vector Embeddings — Jayaram,
VecDB@VLDB2026.** The formal companion to (8). **Why:** the principled fix is multi-vector /
late-interaction, not a bigger single-vector model. `GEM: A Native Graph-based Index for Multi-Vector
Retrieval` (Yao Tian et al., SIGMOD 2026) and `MV-IVF` (Gowda, Dhulipala, Gottesbüren, Jayaram,
VecDB'26) are the two index designs to read before committing.

**10. Can Language Models Actually Retrieve In-Context? Drowning in Documents at Million Token Scale —
Gollapudi, Gupta, Singhal, Sewon Min, arXiv 2607.01538, 1 Jul 2026.** Introduces **BlockSearch**, a
0.6B LM retriever that length-generalizes `"up to 10 times beyond its training regime"`. Diagnoses the
failure as **attention dilution**: `"as the corpus grows, irrelevant documents dominate the softmax
denominator, reducing the normalized mass on the gold document even when its pre-softmax score stays
high."` At 1M tokens it matches dense retrieval on MS MARCO/NQ while being **7× smaller than MSA**, and
scores **3× higher on LIMIT**.
**Why:** this is the mechanism proof for "bounded evidence pack." Distractors do not merely waste
tokens — they *arithmetically suppress* the correct document's attention mass. Our §0bn measured curve
(LoCoMo 30→80%, 60→**85%**, 90→83%, 120→82%, full-context→82%) is this exact phenomenon observed
empirically. Precision > recall in the pack, and now we can cite why.

---

## C. Graph construction — the field turned against LLM-extracted triples

**11. LinearRAG: Linear Graph Retrieval Augmented Generation on Large-scale Corpora — Zhuang, Chen,
Xiao et al., arXiv 2510.10114v4 (ICLR'26).** `"existing graph-based RAG methods rely on unstable and
costly relation extraction... often producing noisy graphs with incorrect or inconsistent relations
that degrade retrieval quality."` Their answer is a **relation-free hierarchical "Tri-Graph"** using
only lightweight entity extraction + semantic linking; construction `"scales linearly with corpus size
and incurs no extra token consumption."`
**Why this changes the design:** we spend GLiNER2 + NLI verification per signal to produce typed
predicates. LinearRAG's claim is that at scale the *relation labels* are net-negative and only the
entity co-occurrence structure pays. Our SHARED_ENTITY edge is exactly their Tri-Graph; our REL_*
predicates are exactly what they discard. **Test it: ablate REL_* edges from the graph leg and
re-measure.** If nDCG is flat, we can delete a whole extraction stage at 3B scale.

**12. You Don't Need Pre-built Graphs for RAG / LogicRAG — Chen, Zhou, Zhang et al., arXiv
2508.06105v2 (AAAI'26 as LogicRAG).** Query-time DAG decomposition + graph pruning + context pruning,
**no pre-built graph at all**. **Why:** the strongest attack on our whole write path. It does *not*
invalidate us — our graph is also a product surface (Data/Validation views, initiatives, Act) and it
carries provenance a query-time DAG cannot — but it means "we built a KG" is not by itself a retrieval
advantage. Our justification must be provenance + multi-tenancy + reuse, not raw accuracy.

**13. Less is More: Denoising Knowledge Graphs For Retrieval Augmented Generation — Zheng, Yang, Li,
Shang, Chen, Xu, Luan, arXiv 2510.14271, 17 Oct 2025.** Denoising an LLM-built KG *improves* downstream
RAG. **[low-confidence on the exact deltas — the PDF's results tables did not extract.]**
**Why:** consistent with (11). Our NLI gate (§0az ⑥, AUC 0.9657) is already a denoiser and is
therefore load-bearing, not overhead.

**14. Knowledge-Graph Grounding Helps LLMs Only for Out-of-Training Knowledge — arXiv 2606.22419v2,
21 Jun 2026.** Graph grounding gave **no improvement on facts the model already knows (Δ ≤ 3.4)**, but
lifted out-of-training accuracy **from chance to ~100% (+68 to +79)** on synthetic novel facts, where
`"plain vector retrieval alone proved insufficient."`
**Why this changes the design — this is our strongest external validation.** Every public GraphRAG
benchmark measures knowledge the model has *already memorised*, which is why graph gains look tiny
(cf. GAAMA's +4.2pp below). Our corpus is *private company telemetry the model has never seen* — the
regime where the measured lift is +68 to +79. **Stop benchmarking on public QA sets to justify the
graph.** Build a private-corpus eval; that is where the graph's value is measurable.

**15. GraphInfer-Bench — arXiv 2606.11562, 10 Jun 2026.** `"Across every task, plain GNNs match or beat
the strongest LLM-based row, with the largest margin on community detection."` **Why:** do not put an
LLM in the graph-structure loop. Our Leiden/HDBSCAN topic layer is the right call; keep it.

**16. GAAMA: Graph Augmented Associative Memory for Agents — arXiv 2603.27910v2, 13 May 2026.** kNN +
**edge-type-aware Personalized PageRank** combined by an **additive scoring function**; LoCoMo-10
79.1% mean reward, **+4.2pp over a RAG baseline**. **Why:** independent convergence on our exact
architecture (weighted fusion of ANN + trust-weighted PPR). Also a calibration: on a *public* benchmark
the graph leg is worth ~4pp, matching our own +4.9 nDCG from weighting. Anyone promising more on public
data is selling something.

---

## D. Long context, memory, and the evaluation reckoning

**17. Cartridges: Lightweight and general-purpose long context representations via self-study —
Eyuboglu et al., arXiv 2506.06266.** Train a small KV cache offline per corpus; at inference load it.
Matches in-context learning with **38.6× less memory and 26.4× higher throughput**. **Why:** the
credible "effectively unlimited context" path *that is not retrieval*. For a 3B-node multi-tenant
system it is currently impractical (one cartridge per workspace per corpus version), but it is the
thing to watch — if cartridge training gets cheap, the read path changes shape.

**18. Lost in the Noise: How Reasoning Models Fail with Contextual Distractors — Lee, Jo, Seo, Lee,
Seo, arXiv 2601.07226, 13 Jan 2026.** Reasoning-tuned models still degrade with distractor volume.
**[low-confidence on exact deltas — tables did not extract.]** **Why:** more thinking does not repair a
dirty pack. Pack hygiene is upstream of model choice.

**19. MemDelta: Controlled Baselines and Hidden Confounds in Agent Memory Evaluation — Kuan Wang,
arXiv 2606.29914, 30 Jun 2026.** Finds three confounds across Mem0, MemPalace, Graphiti, MemGPT on
LoCoMo/LongMemEval: uncontrolled baselines, **architecture effects reported as memory gains**, and
task-specific overfitting.

**20. The LoCoMo audit (Penfield Labs, 2026).** **99 score-corrupting errors in 1,540 questions =
6.4%** wrong answer key (vs Northcutt et al. NeurIPS 2021 finding 3.3% across 10 major benchmarks);
**24 questions attribute statements to the wrong speaker**; the standard judge **accepted 62.81% of
intentionally wrong answers** (vague-but-on-topic answers passed ~2/3 of the time; specific factual
errors caught ~89%); **theoretical maximum ≈ 93.6%**; **56% of per-category system comparisons are
statistically indistinguishable from noise.**
**Why:** independent confirmation of our §0bj finding and our ±6pp judge-variance rule. **Any LoCoMo
delta under ~6 points is not a result.** Mem0's advertised **92.5** is *above the audited theoretical
maximum of 93.6 by 1.1 points* — i.e. it is at the ceiling of a benchmark whose ceiling is broken.

**21. LongMemEval is a context-window test, not a memory test.** Full corpus ~57.5M tokens across 500
questions, but **each question needs only ~115K tokens** — inside every frontier context window.
**Why:** our 98.8% Recall@15 there is real *as a retrieval measurement* and should be quoted as such,
never as evidence of "memory."

**22. Mem0 "State of AI Agent Memory 2026" (vendor).** Claims LoCoMo **92.5**, LongMemEval **94.4**,
BEAM-1M **64.1**, BEAM-10M **48.6**, at ~6,700–6,950 tokens/query. **Undisclosed: the LLM, the judge
model, the embedding model, the hardware, and any link to actual runs.** The 64.1→48.6 drop from 1M to
10M is attributed to scale with no methodology. **Adversarial read:** four numbers, zero reproducibility
surface, on two benchmarks now shown to be broken. Treat as marketing. (Our own BEAM-1M 72% pass is
subject to the identical objection until we publish the harness.)

**23. LazyGraphRAG — Microsoft Research.** `0.1%` of GraphRAG's indexing cost, `700×` cheaper global
queries, `"winning all 96 comparisons"` vs GPT-4o baselines at C2. **Why:** MSR itself abandoned
build-time community summarisation for **query-time** summarisation. Our §4 batch topic pass is the
thing LazyGraphRAG deleted. At 3B nodes, build-time summarisation of the whole graph is not affordable;
query-time is.

---

## E. What would INVALIDATE our design — the honest list

| Our commitment | Status after this scan |
|---|---|
| Hybrid dense+sparse+graph RRF | **Strengthened.** LIMIT (8) proves the dense leg has a dimension ceiling; BM25 beats 4096-d dense on it. GAAMA (16) independently rebuilt our shape. **But our fusion weights were tuned at 22.6k nodes and the ceiling is n-dependent — they will be wrong at 3B.** |
| Local-push PPR | **Safe and under-exploited.** kPAR answers top-1000 PPR on a **billion-edge Twitter graph in 42.4 ms**; TM-Hub on UKWeb (3.7B edges) in 6 s; FORA top-500 in <1 s on one commodity server. PPR is *not* the thing that breaks at 3B. |
| HNSW | **Invalidated at target scale.** In-memory hnswlib cannot hold 3B on 24–64 GB. Migration target is a disk-native graph index (OdinANN/SPFresh class) — accepting the FAST'26 40 GB/B and <2B-per-shard facts. |
| DiskANN family | **Safe.** It is the whole 2026 SSD frontier. |
| LLM-extracted triples | **Weakest link.** LinearRAG (11) and LogicRAG (12) both argue relation extraction is net-negative at scale; (14) says the graph pays only on out-of-training knowledge. **Ablate REL_* before scaling the extractor 100×.** |
| One DB pair per workspace | **Does not survive.** Curator (4) is the published fix at 4.3% memory overhead. |
| 768-d EmbeddingGemma | **Ceiling-bound by (8).** Re-embedding is a corpus-wide operation (§0au) — decide before 3B, not after. |

## F. What is HYPE

1. **Any LoCoMo score above ~85, from anyone, including us.** Ceiling is 93.6, judge accepts 62.81% of
   wrong answers, 6.4% of the key is wrong.
2. **"Trillion-scale" in vendor copy.** The Jan-2026 survey (2601.01937) uses "trillion-scale" as a
   *directional* claim with no benchmark; FAST'26's real artifact caps at **<2B vectors** on an integer.
3. **Long context replacing retrieval.** (10) shows the failure is *arithmetic* (softmax dilution), not
   a training-data gap. Kimi K3's 1M window does not change this.
4. **GraphRAG accuracy claims on public QA.** (14) shows the lift is ~0 on memorised knowledge; (16)
   measures +4.2pp. The honest pitch for a graph is provenance, freshness, and private data.
5. **"Agent memory" as a product category.** MemDelta (19) finds the reported gains are substantially
   architecture effects. The category has no uncontaminated benchmark as of Aug 2026.
6. **Reranker scaling.** `Drowning in Documents` (2411.11767) — reranker quality *degrades* past a
   document limit. More rerank ≠ better.

## G. What specifically breaks at 3 billion nodes

- **RAM, first and only.** At FAST'26's 40 GB/B, 3B vectors = 120 GB search-only — 2–5× our box.
  Quantization (SAQ, RaBitQ/TurboQuant, `Stop Indexing at Full Precision`) is not optional.
- **The 2B integer ceiling.** Sharding is forced by the artifact, not by preference.
- **Fusion weights.** They are a function of corpus size via the LIMIT critical-n curve. Re-sweep at
  each order of magnitude or the retriever silently degrades.
- **Build-time global passes.** Topic discovery, community summarisation, and full-corpus NLI all go
  from expensive to impossible. LazyGraphRAG's answer — defer to query time — is the only one measured.
- **Per-slice recall.** Aggregate nDCG hides per-workspace collapse; a 3B multi-tenant graph has
  thousands of slices and one aggregate number. Adopt a coverage contract (VecDB'26).
- **What does *not* break:** PPR (42.4 ms at 1B edges), LazyKG's touched-nodes memory bound, and
  BM25 — which is dimension-free and is precisely why it survives the LIMIT ceiling.
