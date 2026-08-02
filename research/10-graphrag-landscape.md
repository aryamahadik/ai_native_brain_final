# GraphRAG algorithm landscape 2024–2026 — what actually improves answers

> **Path note.** The task specified `undefined/10-graphrag-landscape.md` (an uninterpolated variable).
> Written to `research/10-graphrag-landscape.md`, alongside the sibling `research/22-sketch-oracles.md`.
>
> **Method note.** The session's WebSearch budget was exhausted before this task began, so every source
> below was reached by direct WebFetch of a primary URL (arXiv API / abs / html / pdf, Microsoft Research
> blog, official docs) rather than by search. Two of the largest tables (the VLDB unified-framework study
> and PathRAG) were extracted **locally with `pdftotext`** rather than trusting a summarizer — see
> "A fabrication caught in flight" below for why that mattered.

---

## Headline

Across the only three **independent** reproductions that exist (VLDB'25 unified framework, GraphRAG-Bench,
and the HippoRAG 2 paper's own baseline table), the picture is consistent and unflattering to most of the
field: **entity-graph RAG loses to plain chunk RAG on factoid/multi-hop QA, and wins only on global,
sense-making, "summarize the corpus" questions — where it costs 100–400× more per query.** The one
technique that reliably buys accuracy at roughly vanilla-RAG query cost is **Personalized PageRank over a
graph whose nodes include the original passages** (HippoRAG 2), and the second is **hierarchical
summarization with no entity graph at all** (RAPTOR). Everything else in the 2024–2026 zoo is either a
cost-reduction of Microsoft GraphRAG or an LLM-judged win-rate paper with no ground-truth accuracy.

---

## 1. The three honest tables

### 1a. VLDB 2025, "In-depth Analysis of Graph-based RAG in a Unified Framework"
Zhou et al., CUHK-Shenzhen + Huawei Cloud, arXiv **2503.04338**, PVLDB 18(13):5623–5637. 12 methods
re-implemented in one framework, Llama-3-70B / GPT-4o-mini backbones, 350 Ascend 910B-3 NPUs. Table 5,
accuracy (%):

| Method | MultihopQA | PopQA | MusiqueQA | HotpotQA |
|---|---|---|---|---|
| **VanillaRAG** (baseline) | 50.63 | **60.83** | 17.23 | 50.78 |
| RAPTOR | **56.06** | **62.55** | **24.13** | **55.32** |
| HippoRAG | 53.76 | 59.90 | 17.00 | 50.32 |
| LGraphRAG (MS GraphRAG *local*) | 55.36 | 45.46 | **12.47** | **33.06** |
| HLightRAG (best LightRAG variant) | 50.31 | 41.24 | 11.00 | 35.65 |
| FastGraphRAG | 52.90 | 53.32 | 13.63 | 43.19 |
| DALK | 53.95 | 45.60 | 11.37 | 33.25 |
| ToG | 41.94 | 47.68 | 9.37 | — |
| G-retriever | 42.02 | 17.08 | 2.73 | — |

Microsoft GraphRAG's local search scores **33.06 on HotpotQA against VanillaRAG's 50.78** and **12.47 vs
17.23 on MuSiQue**. G-retriever *lowers* accuracy 14.17% below zero-shot on QuALITY while RAPTOR raises it
53.80%. The authors state it plainly: methods "which rely solely on graph structure, perform poorly on most
datasets," and "for specific QA tasks, retaining the original text chunks is crucial."

Per-query cost (Table 6, MultihopQA): VanillaRAG 2.35 s / 3,623 tokens; HippoRAG 3.46 s / 3,261; RAPTOR
3.18 s / 3,210; LGraphRAG 2.98 s / 6,155; **KGP 38.86 s / 13,872; ToG 69.74 s / 16,860**; G-retriever
101.16 s on ALCE.

Abstract/global QA is the inversion. GraphRAG *global* (GGraphRAG) wins 70–78% of head-to-head judgements
against VanillaRAG — and costs, on MultihopSum, **521.0 s and 353,889 tokens per query** vs VanillaRAG's
9.1 s / 1,680 (**57× time, 210× tokens**); on Agriculture, **712.3 s / 448,762 tokens**. The paper's verdict:
"around 9 minutes and consumes 300K tokens, making it impractical for real-world scenarios."

### 1b. GraphRAG-Bench — "When to use Graphs in RAG" (arXiv 2506.05690)
Independent benchmark, 20 textbooks / 16 disciplines, four task families:

| Task | RAG (w/ rerank) | Best GraphRAG | Δ |
|---|---|---|---|
| Fact retrieval | **60.92** | 60.14 (HippoRAG2) | **RAG wins** |
| Complex reasoning | 42.93 | **53.38** (HippoRAG2) | +10.5 |
| Contextual summarize | 51.30 | **64.40** (MS-GraphRAG) | +13.1 |
| Creative generation | 38.26 | **48.28** (HippoRAG2) | +10.0 |

Per-query prompt tokens: **Vanilla RAG ≈879 · HippoRAG2 1,008 · LightRAG 100,832 · MS-GraphRAG(global)
331,375.** That 331k independently corroborates the VLDB study's 353,889 to within 6% — two separate teams,
same order of magnitude. HippoRAG 2 delivering +10.5 points at **1.15× vanilla token cost** is the single
most important cost/benefit ratio in this whole literature.

### 1c. HippoRAG 2's own table (arXiv 2502.14802, "From RAG to Memory")
Llama-3.3-70B + NV-Embed-v2. Average F1 over NQ/PopQA/MuSiQue/2Wiki/HotpotQA/LV-Eval/NarrativeQA:
**HippoRAG 2 59.8 · NV-Embed-v2 (dense only) 57.0 · GTE-Qwen2-7B 54.9 · HippoRAG 53.1 · GraphRAG 49.6 ·
RAPTOR 48.8 · BM25 47.7 · LightRAG 6.6.** Passage recall@5: 78.2 vs 73.4 for dense-only.

Read that carefully: **the entire graph apparatus buys +2.8 F1 / +4.8 recall@5 over a strong dense
retriever.** That is the real, honestly-measured size of the GraphRAG prize on factoid multi-hop QA.
(LightRAG at 6.6 F1 is not a typo — it is optimized for long-form generation and collapses on short-answer
extraction. GraphRAG-Bench reaches the same conclusion by a different route.)

---

## 2. Cost taxonomy — what needs an LLM at index time

This is the axis that decides everything at 3B nodes.

| Index structure | LLM at index time? | Source |
|---|---|---|
| Passage graph (co-occurrence / shared-entity) | **None** | VLDB: "building PG incurs no token cost" |
| Noun-phrase entity graph (spaCy/NLTK) | **None** | MS docs: FastGraphRAG "noun phrases extracted using NLP libraries"; relations = "text unit co-occurrence" |
| Summary tree (RAPTOR) | 1 call per cluster | VLDB: trees are the cheapest LLM structure |
| Typed KG (entities + descriptions) | 1+ call per chunk | MS Standard: "LLM is prompted to extract named entities **and provide a description**" |
| Rich KG (TKG/RKG) | heaviest | VLDB: RKG needs **up to 40× more tokens than trees** |
| Community reports | 1 call **per community** | VLDB: HotpotQA alone yields **57,384 communities**; index cost ≈ the whole KG build cost |

LightRAG's paper gives the concrete community arithmetic on a 5.08M-token legal corpus: GraphRAG produces
**1,399 communities**, uses 610 level-2 reports × ~1,000 tokens = **610,000 tokens per global query**, and an
incremental update requires **1,399 × 2 × 5,000 tokens** to regenerate reports. Community summarization is
not a fixed cost — it is a cost that must be *re-paid* whenever the corpus changes.

**LazyGraphRAG** (Microsoft Research blog) is the field's own admission of this. Its claim — *"LazyGraphRAG
data indexing costs are identical to vector RAG and 0.1% of the costs of full GraphRAG"* and *"more than 700
times lower query cost"* than global search — is achieved by replacing LLM entity extraction with **NLP noun
phrases** and deferring all LLM use to query time under an explicit relevance-test budget (Z100_Lite / Z500 /
Z1500; Z500 = "4% of the query cost of GraphRAG global search"). **Verdict on the claim: mechanically
plausible and directionally corroborated** — the 100–400× per-query gap between global search and vanilla RAG
is independently measured twice. **But the benchmark is weak**: 5,590 AP news articles, 100 *synthetic*
queries, LLM-judged on comprehensiveness/diversity/empowerment, no ground-truth accuracy, and the 0.1% figure
compares against GraphRAG's own worst-case configuration. Treat "0.1%" as "we removed the LLM from indexing,"
not as a measured constant.

**DRIFT search** (MS blog) = HyDE-expanded primer over top-K community reports → follow-ups via local search
(2 iterations) → map-reduce. Beat local search **78% (comprehensiveness) / 81% (diversity)** on 5,000+ AP
articles, 50 queries. **No latency or cost numbers were published at all** — and it still requires the full
community-report index.

---

## 3. Benchmark honesty audit

**Honest (ground-truth metrics, strong baselines):**
- *HippoRAG 2* — benchmarks against NV-Embed-v2 (7B SOTA embedder), reports where it barely wins, and
  publishes an ablation that undercuts its own predecessor (below).
- *VLDB unified framework* and *GraphRAG-Bench* — both actively report that vanilla RAG wins on factoid tasks.
- *GFM-RAG* (2502.01113) — recall@2/@5 vs HippoRAG: HotpotQA 78.3/87.1 vs 60.5/77.7; MuSiQue 49.1/58.2 vs
  40.9/51.9; 2Wiki 90.8/95.6 vs 70.7/89.1. 8M-param GNN, 60 KGs / 14M triples / 700k docs, 14 h pretrain +
  5 h finetune on 8×A100. Latency 0.060–0.124 s vs IRCoT+HippoRAG 3.162–3.441 s (>30×).
- *RAPTOR* (2401.18059) — +20% absolute on QuALITY with GPT-4; and it survives independent reproduction,
  which almost nothing else here does.

**Weak-baseline or judge-only:**
- *PathRAG* (2502.14902). Extracted from the PDF myself: six datasets are **Legal, History, Biology, Mix
  (UltraDomain) + SQuALITY + SummScreen** — no HotpotQA, no MuSiQue, **no ground-truth QA metric at all**.
  Every headline number is a GPT-4o-mini win rate on comprehensiveness/diversity/logicality/relevance/
  coherence. Against LightRAG the wins are 53.6–63.4% — several dimensions within noise of a coin flip.
  Its token claim is real and modest: 14,438 vs LightRAG's 16,728 (**−13.7%**); PathRAG-lt 9,968 (−40.4%)
  at parity (50.56% win rate). Cost per query ≈ $0.002.
- *LightRAG* (2410.05779). Claims retrieval costs "**fewer than 100 tokens** … a single API call" — but that
  counts only the keyword-generation call, not the entity/relation context actually placed in the prompt.
  GraphRAG-Bench independently measures **100,832 tokens/query**. The paper's headline is measuring a
  different quantity than the number that matters.
- *Graph-R1* (2507.21892). Avg F1 57.82 vs HyperGraphRAG 29.40, GraphRAG 24.87, **StandardRAG 15.89**. That
  StandardRAG number is the tell: HotpotQA F1 of 21.10, where HippoRAG 2's setup measures **BM25 at 63.4**.
  Graph-R1 is an RL-*trained* Qwen2.5-7B compared against untrained baselines on the same backbone — an
  apples-to-oranges comparison. Its construction-cost table is usable as a *ratio*: 5.69 s / $2.81 per 1K
  tokens vs GraphRAG 8.04 s / $3.35 and HyperGraphRAG 6.76 s / $4.14 (≈16% cheaper than GraphRAG; **the
  absolute $ units look wrong by ~3 orders of magnitude — low confidence, use the ratio only**).
- *ToG* (2307.07697) claims SOTA on 6 of 9 datasets; the VLDB reproduction measures it at 41.94 accuracy on
  MultihopQA (VanillaRAG 50.63) and **69.74 s / 16,860 tokens per query**.
- *KAG* (2409.13731): +19.6% relative F1 on 2Wiki, +33.5% on HotpotQA, deployed at Ant Group — relative
  gains over an unstated baseline.
- *Youtu-GraphRAG* (2508.19855): "90.71% saving of token costs and 16.62% higher accuracy" — self-reported,
  no independent reproduction found.
- *SiReRAG* (2412.06206): honest and small — **+1.9% average F1**, up to 7.8% with reranking.
- *E²GraphRAG* (2505.24226): "up to 10× faster indexing than GraphRAG and 100× speedup over LightRAG in
  retrieval." Mechanism is the right one — spaCy for the entity graph, LLM only for the summary tree.

---

## 4. The minimal set of graph techniques that captures most of the gain

HippoRAG 2's own ablation (recall@5 averaged over MuSiQue/2Wiki/HotpotQA) is the cleanest decomposition
published:

| Variant | avg recall@5 |
|---|---|
| Full (query-to-**triple** linking) | **87.1** |
| NER-to-node linking (= original HippoRAG) | 74.6 (**−12.5**) |
| Query-to-node linking | 59.6 (−27.5) |
| **Without passage nodes in the graph** | 81.0 (**−6.1**) |
| Without recognition-memory triple filter | 74.7→73.0 (MuSiQue), 96.3→95.4 (HotpotQA) — ~1 pt |

Three things carry essentially all of it:

1. **Passages are first-class graph nodes**, PPR-seeded alongside entities (passage weight 0.05). Worth 6.1
   points, and it is the difference between "graph RAG" and "graph RAG that doesn't lose to vector search."
   The VLDB study reaches the identical conclusion from the other direction: every method that dropped
   original chunks (G-retriever, ToG, DALK) collapsed.
2. **Link the query to *triples/edges*, not to extracted entity names.** Worth 12.5 points over HippoRAG-1's
   NER-to-node, 27.5 over naive query-to-node. This is free — it is an embedding-target choice, not an
   algorithm.
3. **PPR from those seeds.** Cheap, deterministic, and the only ranking algorithm in the landscape whose cost
   is independent of graph size.

Not in the minimal set: community detection + community reports (huge cost, only pays on global questions),
n-ary hypergraphs, GNN rerankers, RL agents, iterative LLM traversal. The triple-filter is ~1 point and
costs an LLM call per candidate — reject.

---

## 5. What breaks at 3 billion nodes

Nearly all of this literature is measured at 10⁵–10⁷ tokens. Extrapolating structurally:

- **Community summarization is dead on arrival.** HotpotQA — a *small* corpus — produced **57,384
  communities**, each needing an LLM report. Linear scaling to 3B nodes implies 10⁷–10⁸ LLM calls, re-paid on
  every corpus change (LightRAG's 1,399 × 2 × 5,000-token update arithmetic). Global map-reduce search over
  all communities (353,889 tokens/query at 10⁴ communities) has no bounded form at 10⁹.
- **LLM entity extraction is dead on arrival.** ~1 call per 1,200-token chunk ⇒ ~10⁹ calls. Both Microsoft
  (FastGraphRAG) and Microsoft again (LazyGraphRAG) have already conceded this and moved to spaCy/NLTK noun
  phrases; E²GraphRAG and Youtu do the same. **Model-free extraction is not a downgrade — it is the
  consensus direction of travel in 2025–2026.**
- **RAPTOR's clustering breaks well before 10⁹.** The VLDB team had to replace Gaussian-Mixture clustering
  with K-means on their three largest datasets because GMM "fails to finish within two days" — at ~10⁵–10⁶
  chunks. (K-means RAPTOR scored comparably, so the *tree* survives; the *clusterer* does not.)
- **GNN retrievers (GFM-RAG) don't survive either.** Message passing is O(|E|) per query; 0.107 s on a
  HotpotQA-scale graph becomes hours at 3B nodes, and the model must be re-run per query, not memoized.
- **ACL local-push PPR survives unchanged.** O(1/(α·ε)) is a *global-size-independent* bound — it is already
  the correct primitive and we already have it.
- **Unverified at scale, flagged as such:** no paper found in this sweep measures any GraphRAG method above
  ~10⁷ tokens of corpus. Every scaling statement above is a structural argument from published per-unit
  costs, not a measured 10⁹-node datapoint. **No such datapoint appears to exist in the public literature.**

---

## 6. Concrete implications for our stack

Our current design is closer to the honest state of the art than most published systems, and the corrections
are small:

1. **Do not build community summaries or global map-reduce search.** The single most expensive idea in
   GraphRAG, the least defensible at 3B nodes, and the one Microsoft has itself been retreating from for two
   years. If global sense-making is ever needed, implement **CheapRAG's** shape instead — vector-filter
   communities before the LLM touches them (VLDB report a **100× token reduction** vs GGraphRAG on
   MultihopSum).
2. **Change one thing in the retrieval leg, cheaply: embed and index *edges/triples*, and link the query to
   those** rather than to entity labels. HippoRAG 2 measures **+12.5 recall@5** for exactly this swap. Our
   graph leg currently expands 1 hop from dense hits; a triple-level ANN target is a strictly better seed.
3. **Keep passages as PPR seeds and keep the fused chunk retriever authoritative.** Both independent
   reproductions say the graph-only systems lose. Our dense 1.0 / lexical 0.8 / graph 0.3 weighting is
   already the empirically-correct shape — the graph is a *nudge*, and the swept 0.3 is close in spirit to
   HippoRAG 2's 0.05 passage weight.
4. **Raise the graph leg's expected payoff honestly in planning: ~+3 F1 / +5 recall@5** over strong hybrid on
   factoid multi-hop, and **+10 to +13 points** on reasoning/summarization-shaped questions. Not 2×.
5. **All index-time structure must be model-free**: shared-entity edges, co-occurrence, temporal proximity,
   noun-phrase extraction. We already build the KG this way for most edge types; the rule should be explicit.
6. **A summary tree is the one LLM-touched structure worth considering** — RAPTOR is the best-performing
   method in the largest independent reproduction — but only over a bounded top layer, with K-means, never
   over 3B leaves.
7. **Chunking beats most graph work.** VanillaRAG on HotpotAll: **49.19 at 600-token chunks vs 27.55 at
   2,400** — a 21.6-point swing from a parameter with zero LLM cost, larger than any graph method's gain in
   that table. The VLDB team's L2 is "chunk quality is critical … human experts typically produce more
   effective chunking than approaches based solely on token length."

---

## 7. A fabrication caught in flight (method warning)

Asked to summarize the PathRAG PDF, the fetch summarizer returned a dataset list of "HotpotQA,
2WikiMultihopQA, MuSiQue, BAMBQA, StrategyQA, QAMPARI" and a win-rate table with no numbers in it. Local
`pdftotext` extraction shows the actual datasets are **Legal, History, Biology, Mix, SQuALITY, SummScreen**.
Four of six were invented, including a benchmark ("BAMBQA") that does not appear in the paper. Every table in
this report that carries specific numbers was either extracted locally from the PDF (VLDB unified framework,
PathRAG, LightRAG) or cross-checked against a second independent source (the 331k vs 353k global-search token
cost). Treat any un-cross-checked LLM summary of a numeric table as unreliable.

---

## Sources

- Edge et al., *From Local to Global: A Graph RAG Approach to Query-Focused Summarization*, arXiv 2404.16130 (v1 2024-04-24, v2 2025-02-19) — https://arxiv.org/abs/2404.16130
- Microsoft Research, *LazyGraphRAG: Setting a new standard for quality and cost* (2024) — https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/
- Microsoft Research, *Introducing DRIFT Search* — https://www.microsoft.com/en-us/research/blog/introducing-drift-search-combining-global-and-local-search-methods-to-improve-quality-and-efficiency/
- Microsoft GraphRAG docs, *Indexing Methods (Standard vs FastGraphRAG)* — https://microsoft.github.io/graphrag/index/methods/
- Zhou et al., *In-depth Analysis of Graph-based RAG in a Unified Framework*, arXiv 2503.04338 / PVLDB 18(13):5623–5637 — https://arxiv.org/abs/2503.04338 · code https://github.com/JayLZhou/GraphRAG
- Xiang et al., *When to use Graphs in RAG* (GraphRAG-Bench), arXiv 2506.05690 — https://arxiv.org/abs/2506.05690
- Jiménez Gutiérrez et al., *HippoRAG*, arXiv 2405.14831 — https://arxiv.org/abs/2405.14831
- Jiménez Gutiérrez et al., *From RAG to Memory* (HippoRAG 2), arXiv 2502.14802 — https://arxiv.org/abs/2502.14802
- Guo et al., *LightRAG: Simple and Fast Retrieval-Augmented Generation*, arXiv 2410.05779 — https://arxiv.org/abs/2410.05779
- Chen et al., *PathRAG: Pruning Graph-based RAG with Relational Paths*, arXiv 2502.14902 (v2 2025-11-17) — https://arxiv.org/abs/2502.14902
- Sarthi et al., *RAPTOR*, arXiv 2401.18059 — https://arxiv.org/abs/2401.18059
- Luo et al., *GFM-RAG: Graph Foundation Model for RAG*, arXiv 2502.01113 — https://arxiv.org/abs/2502.01113
- Luo et al., *Graph-R1: Agentic GraphRAG via End-to-end RL*, arXiv 2507.21892 — https://arxiv.org/abs/2507.21892
- Luo et al., *HyperGraphRAG*, arXiv 2503.21322 (NeurIPS 2025) — https://arxiv.org/abs/2503.21322
- Zhao et al., *E²GraphRAG*, arXiv 2505.24226 — https://arxiv.org/abs/2505.24226
- Dong et al., *Youtu-GraphRAG*, arXiv 2508.19855 — https://arxiv.org/abs/2508.19855
- Zhang et al., *SiReRAG*, arXiv 2412.06206 — https://arxiv.org/abs/2412.06206
- Liang et al., *KAG*, arXiv 2409.13731 — https://arxiv.org/abs/2409.13731
- Sun et al., *Think-on-Graph*, arXiv 2307.07697 — https://arxiv.org/abs/2307.07697
- Li, Miao & Li, *Simple Is Effective* (SubgraphRAG), arXiv 2410.20724 (ICLR 2025) — https://arxiv.org/abs/2410.20724
- He et al., *G-Retriever*, arXiv 2402.07630 — https://arxiv.org/abs/2402.07630
