# Agent Memory Systems: what they claim, what they actually do, how they are measured

**Scope of confidence.** Every number below was pulled from the primary source named next to it (arXiv abstract/HTML, vendor README, vendor blog, official docs) during this session. Where I could not retrieve a table I say so rather than paraphrasing it. Two things I could **not** verify and therefore do not quantify: OpenAI's ChatGPT memory mechanics (openai.com returned HTTP 403) and Memoripy (not fetched). Treat both as absent from this report, not as assessed.

---

## 1. The headline finding: the benchmark numbers do not reconcile, and the spread across *evaluators* exceeds the spread across *systems*

One system, LoCoMo, four measurements:

| Who measured Mem0 on LoCoMo | Score | Source |
|---|---|---|
| Mem0's own paper (Apr 2025), GPT-4o-mini judge+answerer | **66.88%** (Mem0), 68.44% (Mem0^g) | [arXiv 2504.19413](https://arxiv.org/abs/2504.19413) Table 1 |
| Memori Labs independent re-run (19 Mar 2026), GPT-4.1-mini answerer | **62.47%** | [memorilabs.ai](https://memorilabs.ai/blog/memori-locomo-paper-results/) |
| Mem0's own README (Apr 2026), new algorithm | **92.5** | [github.com/mem0ai/mem0](https://github.com/mem0ai/mem0) |

And the same for Zep: Mem0's paper scores Zep at **65.99%**; Zep's rebuttal re-runs itself at **75.14% ± 0.17**; Memori independently measures Zep at **79.09%**. That is a **13-point range on one system** with no architectural change.

The decisive number is the **ceiling**. Memori's independent run measures full-context (stuff the entire conversation in) at **87.52%** overall, with token cost 26,031 vs Memori's 1,294. Zep's critique independently puts LoCoMo full-context at **~73% J-score**, and notes it *beats* Mem0's own best (~68%). So two independent parties measured the no-memory-system ceiling at 73% and 87.5% respectively — and Mem0 now advertises **92.5**, above both. A compression layer that outscores full context by 5 points is not impossible (removing distractors is real, and our own §0bm measurement saw top-60 retrieval beat full-context 85% vs 82% on LoCoMo), but it is extraordinary and is published with no independent replication.

**Zep's specific allegations about how Mem0 ran Zep as a baseline** ([blog.getzep.com](https://blog.getzep.com/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory/)) are concrete and checkable, not vibes: (1) both dialogue participants were assigned the `user` role in a graph designed for one user; (2) timestamps were appended to message text instead of passed in Zep's `created_at` field — which disables the entire temporal machinery being benchmarked; (3) searches were issued sequentially rather than in parallel, inflating reported latency (0.778s vs Zep's measured p95 **0.632s**). Mem0's paper also reports Zep consuming **>600,000 tokens** per conversation against a ~26,000-token conversation — a figure that on its face indicates a misconfiguration, not a design.

**Practical rule: a published agent-memory score is mostly a report on the answer model and the judge.** Mem0's paper used GPT-4o-mini for both; Memori used GPT-4.1-mini; Eywa (below) used Claude Sonnet 4.6 and got 90.19% on LoCoMo C1–C4. LoCoMo itself is weak ground: Zep documents that **category 5 is unusable (missing ground truth)**, plus incorrect speaker attribution and ambiguous multi-answer questions; the dataset is ~26k tokens ([arXiv 2402.17753](https://arxiv.org/abs/2402.17753) describes 300 turns / up to 35 sessions), i.e. entirely inside a modern context window.

---

## 2. What the systems actually do

**Zep / Graphiti** ([arXiv 2501.13956](https://arxiv.org/abs/2501.13956), [github.com/getzep/graphiti](https://github.com/getzep/graphiti)) — the most architecturally serious design. Three tiers: an **episode subgraph** holding raw messages as a *non-lossy* store, a **semantic entity subgraph** of extracted entities/edges resolved against existing nodes, and a **community subgraph** of clustered summaries. **Bi-temporal**: `t_valid`/`t_invalid` (when the fact held) and `t'_created`/`t'_expired` (when the system learned it). Contradiction handling, quoted: *"an LLM to compare new edges against semantically related existing edges to identify potential contradictions... it invalidates the affected edges by setting their `t_invalid` to the `t_valid` of the invalidating edge."* Retrieval is hybrid semantic + BM25 + graph traversal. Published: DMR 94.8% vs MemGPT 93.4% (gpt-4-turbo); LongMemEval **63.8% @ 3.20s / 1.6k tokens** vs full-context 55.4% @ 31.3s / 115k tokens (gpt-4o-mini), and **71.2% vs 60.2%** on gpt-4o. Biggest per-type gains: single-session-preference 20.0→56.7%, temporal-reasoning 45.1→62.4%.

**Mem0** ([arXiv 2504.19413](https://arxiv.org/abs/2504.19413)) — extracts salient facts, then a second LLM phase decides ADD/UPDATE/DELETE/NOOP against retrieved similar memories. Measured p50 search latency **0.148s**, p95 **0.200s**; full-context p95 **17.117s** (the "91% lower p95" claim). **The critical development is that Mem0 abandoned this design.** The current README states: *"Single-pass ADD-only extraction—one LLM call, no UPDATE/DELETE. Memories accumulate; nothing is overwritten"*, with retrieval moved to *"semantic, BM25 keyword, and entity matching scored in parallel and fused"* plus time-aware re-ranking. The vendor that invented LLM-driven memory rewriting removed it and moved the intelligence into retrieval.

**MemGPT / Letta** ([arXiv 2310.08560](https://arxiv.org/abs/2310.08560)) — OS-style virtual context: main context (in-window) vs external context, with the *agent itself* calling tools to page data in and out. Letta V1 exposes core memory blocks / archival / recall; Letta V2's comparison table lists **"MemFS / git-tracked memory"** as the replacement — i.e. Letta is converging on a versioned filesystem, the same direction as Claude's memory tool.

**A-MEM** ([arXiv 2502.12110](https://arxiv.org/abs/2502.12110)) — Zettelkasten notes (contextual description + keywords + tags), links formed by similarity, and *"memory evolution"* where new memories trigger rewrites of existing notes' attributes. Concrete result: GPT-4o-mini multi-hop **45.85 F1** vs MemGPT 25.52 and the LoCoMo baseline 18.41, at **1,200–2,500 tokens/query vs 16,900**. Note that Mem0's own paper scores A-Mem at **48.38% overall — last place** — an illustration of point 1, not a verdict.

**MemOS** ([arXiv 2507.03724](https://arxiv.org/abs/2507.03724), [github](https://github.com/MemTensor/MemOS)) — MemCube as the unit, carrying *"metadata such as provenance and versioning"*, unifying plaintext / activation (KV) / parametric memory, with async ingestion (MemScheduler). README headline: LoCoMo **88.83**, LongMemEval **89.20**, HaluMem **80.91**, BEAM-10M **56.75**, "35.24% token savings". I could not retrieve the per-question-type table or the baseline comparison; treat these as unbroken-out vendor figures.

**cognee** ([github](https://github.com/topoteretes/cognee)) — remember/recall/forget/improve over pluggable graph (Neo4j/Neptune/Postgres) + vector (pgvector/LanceDB/Kuzu/Qdrant/...) stores. BEAM **0.79 @100K** and **0.67 @10M** vs "previous SOTA 0.735 / 0.641", baseline ~0.33. To their credit the README calls this *"a directional signal rather than a definitive measure."* ⚠️ Low confidence on the comparison: cognee's cited 0.641 prior-SOTA at 10M matches Mem0's published **BEAM(1M) = 64.1** while Mem0's own BEAM(10M) is **48.6** — the length buckets appear crossed. I could not resolve this.

**supermemory** ([supermemory.ai/research](https://supermemory.ai/research)) — publishes LongMemEval_s (500 questions) as **Recall@5 86% / @10 91% / @15 95%**, at ~190/450/720 mean tokens. **This is a different quantity from everyone else's headline**: it measures whether retrieval surfaced the annotated evidence, not whether the answer was right. Per-category @15: Knowledge Update 99%, Multi-session 93%, Temporal 91%, Preference 90%. Recall is the honest metric to publish (it's deterministic, no judge), and directly comparable to our own measured **98.8% Recall@15** — but it is not an accuracy claim and must not be quoted as one.

**LangMem** ([conceptual guide](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/)) — a taxonomy more than an engine: semantic (collections vs single-doc profiles), episodic, procedural; hot-path ("conscious") vs background ("subconscious") formation; recall = semantic similarity × importance × strength (recency/frequency). No published limits or latencies.

**Claude memory tool** ([platform.claude.com](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)) — deliberately the *least* clever design in the field, and worth studying for that reason. Six commands (`view`/`create`/`str_replace`/`insert`/`delete`/`rename`) over a `/memories` directory, executed **client-side** by your application. No embeddings, no graph, no extraction pipeline; contradiction handling is "the agent edits the file". Pairs with context editing and server-side compaction. Anthropic publishes **no benchmark numbers** for it.

**Titans / Nested Learning** ([arXiv 2501.00663](https://arxiv.org/abs/2501.00663); [Google Research, NeurIPS 2025](https://research.google/blog/introducing-nested-learning-a-new-ml-paradigm-for-continual-learning/)) — a different category entirely: memory *in the weights*, learned at test time with surprise-driven writes, scaling past 2M context; HOPE adds a Continuum Memory System of modules updating at different frequencies. Not competitive with, and not measured against, retrieval-based agent memory. Irrelevant to a 3B-node engine on commodity hardware.

---

## 3. The hard part — update and contradiction — is measured, and everyone fails it

This is the most important table in the report. **HaluMem** ([arXiv 2511.03506](https://arxiv.org/abs/2511.03506), ~15k memory points, 3.5k questions, 1.5k–2.6k turns, >1M tokens) is the first operation-level evaluation, splitting extraction / updating / QA:

| System | Extraction recall | Update accuracy | Update **omission** | QA accuracy | QA hallucination |
|---|---|---|---|---|---|
| MemOS | 74.07% (F1 79.70) | **62.11%** | 37.48% | 67.23% | 15.17% |
| Mem0 | ~43% (F1 57–58) | **25.50%** | 74.02% | 53.02% | 19.17% |
| Memobase | 14.55% (F1 25.13) | **5.20%** | 94.25% | — | — |

Read those omission columns again. The *best* system silently drops **37%** of required updates; Mem0 drops **74%**; Memobase drops **94%**. Hallucination rates during update are near zero (0.42–0.55%) — these systems don't invent updates, they **fail to perform them**. The paper's conclusion is that hallucinations *"generate and accumulate... during the extraction and updating stages"* and propagate downstream, with **extraction as the critical bottleneck**.

That is the real state of the art on knowledge update, and it is bad. Every vendor's LoCoMo/LongMemEval headline is measured on a benchmark that barely tests this (Zep: LoCoMo *"lacks questions designed to test knowledge updates"* entirely).

---

## 4. What is load-bearing vs. what is decoration

**Load-bearing (each backed by a measurement, not an argument):**

1. **Keeping the raw episode and indexing derived facts as *additional keys*, not as replacements.** LongMemEval ([arXiv 2410.10813](https://arxiv.org/abs/2410.10813)) measured this directly: round-level decomposition beats whole-session storage, but *"aggressive compression to isolated facts caused overall performance degradation"*; multi-key indexing (original value + extracted facts) gave **+9.4% recall@5–10 and +5.4% accuracy**. Graphiti's non-lossy episode subgraph is the same principle. Our `signal_clean` + `kg_node_facts` split is already this shape.
2. **Getting LLM calls out of the hot path.** Zep's production post ([scaling 30x](https://blog.getzep.com/scaling-agent-memory-zep-30x/)) reports episode processing **60s → 4s (92%)** and LLM token spend cut 50% by replacing LLM calls with **Shannon entropy for density scoring, TF-IDF for dedup, and LSH for similarity**. Eywa ([arXiv 2605.30771](https://arxiv.org/abs/2605.30771), May 2026) makes it a design rule — *"a deterministic multi-route read path with zero LLM calls inside retrieval"* — and reports LoCoMo C1–C4 **90.19%**, LongMemEval-S **88.2% retrieval sufficiency**, BEAM **81.45% mean nugget**.
3. **Hybrid retrieval (dense + BM25 + graph), fused.** Independently converged on by Graphiti, Mem0's new algorithm, Memori, and us. Nobody who has measured it has walked it back.
4. **Retrieval depth has a sharp knee, and it is low.** Zep's 50-experiment sweep on LoCoMo: 5/2 → **69.62% @ 347 tokens**; 15/5 → **77.06% @ 756**; 20/20 → **80.06% @ 1,378**; 30/30 → **80.32% @ 1,997**. Going 5/2→20/20 buys **+10.4 points at 4× tokens**; 20/20→30/30 buys **+0.26**. This matches our own measured LoCoMo curve (30→60 helps, 90+ degrades) from two different directions.
5. **Separating retrieval-sufficiency from answer accuracy** (Eywa; supermemory's Recall@k). It is the only way to know whether a failure is retrieval or generation — and per HaluMem it is usually neither, it's *extraction*.

**Decoration, or at least unproven:**

- **LLM-driven UPDATE/DELETE of stored memory.** Mem0 built it, published it as the contribution, and then **shipped ADD-only**. HaluMem shows why: update accuracy 5–62%, omission 37–94%. Rewriting is where memory goes to die.
- **A-MEM's "memory evolution"** (LLM rewriting historical notes' attributes) is the same mechanism, never ablated.
- **Community/cluster summaries.** Graphiti has them; MemOS and cognee have analogues; **no one publishes an ablation showing they move LongMemEval or BEAM.** They are inherited from GraphRAG, whose own use case (global sensemaking over a static corpus) is not agent memory.
- **Parametric/activation memory tiers** (MemOS) — genuinely interesting, entirely unmeasured on these benchmarks.
- **LLM-mediated bi-temporal invalidation** at scale: it requires a similarity search *plus an LLM comparison per new edge*. Correct at 10⁴ edges, arithmetically impossible at 10⁹.

---

## 5. What breaks at 3 billion nodes

**The entire published agent-memory literature stops 3–4 orders of magnitude below our target.** The largest explicit memory-item count I found anywhere is HaluMem's **~15k memory points**. BEAM's biggest bucket is **10M tokens** (~10⁵ units). LongMemEval-M is **500 sessions / ~1.5M tokens**. LoCoMo is 26k tokens. **Nobody has published a memory system evaluated above ~10⁶ stored items, and nobody in this field publishes bytes/node, RAM/node, or index build time at all.** For a 2–3B-node engine on 24–64 GB, the literature is silent on precisely the quantities that decide feasibility.

Four things break concretely:

1. **Per-item LLM extraction.** Mem0 = one LLM call per turn; Graphiti = extraction + entity resolution + contradiction comparison per episode. At 3×10⁹ nodes this is not a cost problem, it is an impossibility. Zep hit the wall at "millions of hourly requests" with LLM spend at **3–5× provisioned capacity** and cascading rate-limit failures. Our GLiNER2 + NLI encoder path (§11 cost principle: cheap encoders on the bulk, LLM on the hard ~5%) is the only shape that survives — and HaluMem says extraction quality is the dominant term, so cheap-and-accurate extraction is the highest-leverage thing we own.
2. **One database serving graph + vector + BM25.** Zep's post-mortem names this as bottleneck #1 and reports splitting retrieval onto dedicated infrastructure, taking **graph search P95 600ms → 150ms** and **65ms P75 at scale**, while avoiding an estimated **$50K/month** OpenSearch bill. We are currently running exactly the configuration they abandoned (ArcadeDB doing graph, and hnswlib/bm25s alongside). Our separation is already partly right (HNSW and BM25 are out-of-DB, memory-mapped) — the remaining risk is ArcadeDB as the graph/adjacency layer at 10⁹ edges, which is the thing to load-test next, not the retrievers.
3. **Contradiction detection as a similarity search per write.** Graphiti's invalidation is O(new edges) × (ANN query + LLM call). The unclaimed alternative is deterministic: same `(subject, predicate)` with a different object and a later `t_valid` ⇒ supersede, with an encoder-scored NLI check only on the ambiguous residue. **No one has published an ablation of deterministic vs LLM contradiction detection.** That is a genuine, cheap, publishable white space and it is directly on our path.
4. **Community detection over the whole graph.** Leiden over 3B nodes is a batch job measured in machine-days, and Graphiti's own README contrasts itself with GraphRAG precisely on batch recomputation. If communities are decoration (§4), this is a large cost we can simply decline to pay — keep the incremental online topic-join we already have and skip global re-clustering.

**Unclaimed white space, ranked by value to us:** (a) any benchmark at >10⁶ memory items — BEAM at 10M tokens is the current frontier and it is not close; (b) published bytes-per-node / RAM-per-node / recall-at-scale curves for a KG memory engine; (c) deterministic, LLM-free invalidation measured against the LLM version on HaluMem's update split; (d) provenance-grounded evaluation (Eywa's separation of evidence → belief → retrieval → answer) applied to a graph at scale. Our stack — immutable `integration_raw`, receipts on every fact, encoders on the bulk, local-push PPR, LazyKG hydration, zero LLM calls in the read path — is already the architecture the two most credible 2026 papers (Eywa; the typed-memory work at [arXiv 2605.25869](https://arxiv.org/abs/2605.25869)) argue for. **What we lack is not a technique; it is a measurement nobody in this field has published.**
