# Attack on Novelty — hostile review of the CARTOGRAPH claims

**Reviewer's position: this chapter exists to stop a wrong thing shipping.** I took every
item the synthesis flags as novel, unclaimed, or "no prior art found", and tried to find the
paper that already did it. I found one for most of them. Where I could not, I say so and I
say what I searched, because "I could not find it with DuckDuckGo" is not the same claim as
"it does not exist".

Search channel: WebFetch over DuckDuckGo HTML + primary sources (arXiv abstract pages,
ACM/VLDB/NeurIPS listings, author-hosted PDFs). **I did not have full-text search over ACM DL,
IEEE Xplore, or arXiv full text.** Every "SURVIVES" verdict below carries that caveat
explicitly and should be re-run against those indexes before anything is written up as new.

Legend: **PUBLISHED** = cite it, it is not ours. **DERIVED** = my arithmetic, shown.
**PROPOSED** = my claim, flagged as such. **UNVERIFIED** = I tried and failed.

---

## 0. The three attacks that do not need a citation

Before the prior-art table. These are the ones that would sink the dissertation in a viva
regardless of what the literature says, because they are internal.

### 0.1 The resident-footprint number is not one number, and the chapters draw opposite conclusions from it

Five figures for the same quantity are in circulation across the synthesis:

| source chapter | resident footprint at 3e9 | conclusion drawn |
|---|---|---|
| storage engine | **18.73 GB** (16.93 L0 + 1.80 L1) | "24 GB floor is comfortable, ~5.3 GB payload cache" |
| scale/tenancy/ops | **17.27 GB** | "re-baseline everything on this; 24 GB is comfortable, not marginal" |
| architecture statement (L0 header) | **~26 GB** | design assumption throughout |
| hardware chapter (second reader) | **28.4 GB** | retired by storage chapter as "unsourced placeholder" |
| index layer (bidirectional) | **34.0 GB** | "**3e9 does not fit below ~33 GB**" |

DERIVED: 34.0 / 17.27 = **1.97×** spread on the single number that decides whether the system
exists at the stated hardware target. Two chapters state *directly contradictory*
feasibility verdicts at the 24 GB rung. The hardware chapter independently derives a third
position (bidirectional needs ≥40 GB).

The root cause is named in the storage chapter's own open list and never resolved: *"Is
CARTOGRAPH's 13.60 bits/edge inclusive or exclusive of Elias-Fano offsets?"* Until someone
answers that one provenance question, **every capacity, cost, COGS, sharding and
feasibility claim in the dissertation is unfalsifiable** — not wrong, unfalsifiable, which
is worse. A reviewer will find this in ten minutes.

This is not a research gap. It is an unreconciled spreadsheet, and it is the single largest
defect in the whole programme.

### 0.2 The relevant-population figure disagrees with itself by 100–483×

The answer-layer chapter derives the per-query relevant population at 3e9 as **29.1M –
140.1M** records, and computes recall@60 = 2.06e-6 from it. Correct arithmetic: 60 / 2.91e7
= 2.06e-6. ✓

The novelty chapter then states recall is *"capped at 0.069% for k=200"*.

DERIVED: 0.069% = 6.9e-4. k/N = 6.9e-4 ⟹ **N ≈ 289,855**. Against the answer chapter's
2.91e7 the disagreement is **100×**; against 1.401e8 it is **483×**.

One of these is a slipped decimal. Which one matters enormously, because the entire
"recall@k is arithmetically dead, switch to answer-sufficiency" argument — the load-bearing
motivation for redesigning the evaluation — rests on the size of that number. At N ≈ 2.9e5
recall@200 is 0.069%, which is bad; at N = 1.4e8 it is 0.00014%, which is a different
category of statement. Fix it before it is quoted.

### 0.3 "No accuracy loss" is contradicted by our own measurements, in three places

The stated target is *"sub-100ms retrieval, no accuracy loss"*. Our own numbers:

- **8 recall points lost per pyramid level at beam M=1** (recovered only at M≥3 + boundary
  replication, i.e. at extra cost, not for free).
- **Uniform RRF fusion scores 0.746 nDCG@10 — BELOW dense-only at 0.811.** Adding the graph
  leg at equal weight made the system *worse* than not having it.
- **Dense-only still has the best Recall@20 (0.420) vs weighted fusion (0.397).** The shipped
  configuration trades −5.5% relative recall for +4.3% relative nDCG.

That is a defensible engineering trade. It is not "no accuracy loss". Either the target
sentence changes to "bounded, measured accuracy trade" or the measurements have to be
suppressed, and suppressing them is not available. Pick the first one now, in the abstract,
rather than being asked about it.

---

## 1. Prior-art table — what is already published

### 1.1 KILL: "capture-recapture + conformal risk control for coverage certification"

The synthesis calls this the flagship: *"No published work combines these literatures."*
There are at least **five** conformal-for-RAG papers, and the capture-recapture half is
**forty-four years old**.

**Conformal side — PUBLISHED:**

| paper | venue | id | what it certifies |
|---|---|---|---|
| C-RAG: Certified Generation Risks for Retrieval-Augmented Language Models — Kang, Gürel, Yu, Song, Li | **ICML 2024** | arXiv 2402.03181v5 | conformal risk analysis for RAG; upper confidence bound on generation risk; proves RAG attains **lower conformal risk than a single LLM** when retriever quality is non-trivial; guarantees under **test distribution shift**; 4 NLP datasets × 4 retrieval models |
| TRAQ: Trustworthy Retrieval Augmented Question Answering via Conformal Prediction | **NAACL 2024** | aclanthology 2024.naacl-long.210 | self-described **"first end-to-end statistical correctness guarantee for RAG"** |
| Principled Context Engineering for RAG: Statistical Guarantees via Conformal Prediction — Chakraborty et al. | arXiv | 2511.17908 | coverage-controlled context **reduction** (already in our reader set) |
| CONFLARE: CONFormal LArge language model REtrieval | arXiv | 2404.04287 | conformal retrieval adequacy |
| Response Quality Assessment for RAG via Conditional Conformal Factuality | **SIGIR 2025** | jescresswell.github.io/publication/2025-07-conformal-rag | conditional conformal factuality over retrieved evidence |

C-RAG in particular is not adjacent, it is the same object: a conformal risk bound on a RAG
pipeline, with distribution-shift robustness, at ICML.

**Capture-recapture side — PUBLISHED, and old:**

- *Methods for estimating the number of relevant documents in a collection*, **Information
  Processing & Management, 1982** (Elsevier PII 0306457382900589). Evaluates several
  statistical sampling methods for exactly this quantity. *(fetch 403'd at ScienceDirect;
  title/venue/year confirmed via search snippet — treat the internals as UNVERIFIED, the
  existence as confirmed.)*
- *Estimating the number of relevant documents in enormous collections* (ERIC EJ597600),
  which the index snippet quotes as using *"a variant of the statistical 'capture-recapture'
  method ... to estimate the total number of relevant documents"*.

**Verdict: DEAD on both halves and dead on the composition.** The remaining defensible
statement is narrow and should be written narrowly: *no one has applied conformal risk
control to the number of retrieval ROUNDS in a graph-scoped, multi-tenant retriever.* That
is a delta on C-RAG, not a new literature. Frame it that way or a reviewer will.

### 1.2 KILL: "certify when to stop retrieving" — there is an entire subfield with legal-admissibility standards

The synthesis never mentions technology-assisted review. TAR has been solving *exactly* the
retrieval-stopping-with-a-recall-guarantee problem for a decade, under a standard (court
admissibility) strictly harsher than ours.

| paper | venue | id | guarantee |
|---|---|---|---|
| **Certifying One-Phase Technology-Assisted Reviews** — Lewis, Yang, Frieder | **CIKM 2021** | arXiv 2108.12746 | *"the **first broadly applicable and statistically valid** sample-based stopping rules for one-phase TAR"*, from **quantile estimation** theory. Explicitly motivated by *"most stopping rules ... lack valid statistical guarantees, which has discouraged their use in some legal contexts."* Also shows larger sampling cost to reduce **excess** recall lowers total cost in almost all scenarios. |
| When to Stop Reviewing in TAR (Quant / QuantCI / "AutoStop") — Li & Kanoulas | **SIGIR 2020** | irlab.science.uva.nl/…/li-2020-stopreviewing.pdf | model-based estimation from survey research, hits a range of recall targets while cutting review cost |
| Stopping Methods for TAR Based on Point Processes — Stevenson, Bin-Hezam | **ACM TOIS** 10.1145/3631990 | arXiv 2312.03171 | inhomogeneous Poisson counting process + classifier; measured on **TREC Total Recall (290,099 emails, 34 topics)**, **TREC Legal (685,592 Enron emails)**, CLEF eHealth 2017-19, RCV1. At target recall 0.9 on CLEF2017: cost **0.281 → 0.152**, recall ≈1.0 |
| Early Recall Estimation and Stopping in TAR | ACM 10.1145/3774905.3795598 | — | recall estimation + stopping |
| Confidence-Based Stopping Methods for Systematic Reviews | arXiv 2606.15380 | — | — |

DERIVED scale gap: 3e9 / 685,592 = **4,376×**. That is the *only* crack. The methods are
established; the collection sizes are not ours.

**Verdict: DEAD.** Worse than dead — this literature contains the *better* answer to a
problem the synthesis identified. The answer chapter correctly notes the graph leg is a
deterministic function of the dense leg, making the three-list estimator a disguised
two-list estimator. Dependent capture lists bias capture probability **upward**, hence bias
N̂ **downward**, hence bias coverage **upward** — the certificate is optimistic exactly where
it matters. TAR sidesteps this entirely by estimating from a **known random sample**
(Horvitz-Thompson / quantile estimation), not from retriever agreement. **Recommendation:
delete the capture-recapture certificate and adopt a TAR-style sampled estimator.** It is
published, it is legally battle-tested, and it does not have the dependence pathology we
already know ours has.

### 1.3 KILL: "answer-sufficiency@k replaces recall@k"

**PUBLISHED.** Joren, Zhang, Ferng, Juan, Taly, Rashtchian, *Sufficient Context: A New Lens
on Retrieval Augmented Generation Systems*, arXiv **2411.06037v3** (ICLR 2025). Defines
"sufficient context", builds an autorater to classify it, stratifies model errors by it
(finding large models answer well when context is sufficient but **fail to abstain** when it
is not; small models hallucinate or abstain even *with* sufficient context), and ships a
selective-generation method improving correct-among-answered by **2–10%** on Gemini 1.5 Pro,
GPT-4o, Gemma 2.

The separate observation that recall is unmeasurable at web scale and precision must
substitute is standard IR from the 1990s and is not attributable to anyone here.

**Verdict: DEAD.** Cite 2411.06037 and inherit their autorater rather than reinventing the
metric.

### 1.4 KILL: "boundary replication at pyramid level boundaries"

**PUBLISHED.** Chen, Zhao, Wang, Li, Liu, Li, Yang, Wang, *SPANN: Highly-efficient
Billion-scale Approximate Nearest Neighbor Search*, **NeurIPS 2021**, arXiv 2111.08566.

SPANN does, verbatim: hierarchical balanced clustering to bound posting-list length;
*"augment the posting list by adding the points in the **closure** of the corresponding
clusters"*; **RNG rule** to select multiple representative clusters for a boundary vector so
two nearby posting lists do not duplicate each other; query-aware dynamic pruning of posting
lists at search time. Measured: **90% recall@1 and recall@10 in ~1 ms with only 32 GB
memory**, and **2× faster than DiskANN at the same 90% recall and same memory** on three
billion-scale datasets.

DERIVED, and uncomfortable: our L1 routing measurement is **recall@10 = 0.887 at m=8**.
SPANN's *end-to-end* recall@10 is **0.90** at 32 GB on 1e9 vectors. These are not the same
quantity (routing recall vs final recall) and I will not claim they are — but a reviewer
will ask why a routing stage that loses 11.3% is being presented as an advance over a
published end-to-end system that loses 10% including the leaf scan. Have that answer ready.

**Verdict: DEAD.** Boundary replication is SPANN's closure rule. Our contribution, if any, is
the *combination* with an explicit beam ≥3, and the 8-points-per-level measurement — which is
a measurement, not a mechanism.

### 1.5 KILL: "time-respecting ACL push / temporal validity in traversal"

**PUBLISHED**, three ways:

- Rozenshtein & Gionis, *Discovering dynamic communities in interaction networks* — Temporal
  PageRank, a generalisation of PageRank to time-stamped edge sequences via a **temporal
  random walk**. (users.ics.aalto.fi/gionis/temporal-pagerank.pdf)
- *Zebra: When Temporal Graph Neural Networks Meet Temporal Personalized PageRank*,
  **PVLDB vol. 16, p. 1332** — temporal PPR as the scoping primitive for continuous-time
  dynamic graphs.
- *Time-dependent Personalized PageRank for temporal networks: discrete and continuous
  scales*, arXiv 2407.06198 — allows the transition matrix, damping factor and
  personalization vector each to vary with time.

**Verdict: DEAD.** The specific claim that gating relaxations on validity-interval overlap
*preserves the O(1/(αε)) bound but perturbs the reached set, with unmeasured recall effect*
is a fair and honest open item — but it is a measurement on a published algorithm.

### 1.6 KILL: "the ACL frontier as a first-class scoping primitive that replaces global indexes"

The synthesis calls this *"the single most defensible novel contribution"*. It is dead at
two independent levels.

**At the principle level — PUBLISHED, 2007.** Database cracking is the canonical statement of
"never build the global index; build it incrementally, only over what queries actually touch,
as a side effect of query processing":

- Idreos, Kersten, Manegold, *Database Cracking*, **CIDR 2007** —
  *"on every range-selection query, the data is partitioned using the supplied predicates as
  pivots"*.
- *Updating a Cracked Database*, **SIGMOD 2007** (10.1145/1247480.1247527) —
  *"For each query, the data of interest is physically reclustered to speed-up future access"*.
- Idreos et al., *Merging What's Cracked, Cracking What's Merged: Adaptive Indexing in
  Main-Memory Column-Stores*, **PVLDB 4**, p. 586.
- Halim et al., *Stochastic Database Cracking*, **PVLDB 5**, p. 502.

**At the graph level — PUBLISHED, 2020.** Bojchevski, Gasteiger, Perozzi, Kapoor, Blais,
Rózemberczki, Lukasik, Günnemann, *Scaling Graph Neural Networks with Approximate PageRank*
(PPRGo), **KDD 2020**, arXiv 2007.01570. Approximate (push-based) PPR defines a bounded
neighbourhood that then scopes **all** downstream computation. Measured on **12.4M nodes /
173M edges / 2.8M features**: train from scratch and predict labels for every node in
**under 2 minutes on a single machine**.

And HippoRAG — already in our reader set — uses PPR as the retrieval scoping primitive.

DERIVED scale gap: 3e9 / 12.4e6 = **242×**. Again, scale is the only crack.

**Verdict: DEAD as a contribution, alive as an engineering decision.** The honest residual —
and it is worth writing down, but it is small — is that PPRGo scopes *one* downstream
consumer (a GNN), whereas CARTOGRAPH proposes routing *four* disjoint subsystems (temporal
validity, GDPR erasure closure, coverage estimation, planner statistics) through the same
frontier. I searched and did not find that specific multi-consumer framing. But it is an
application of a 2007 principle to a 2020 mechanism, and it should be described in exactly
those words, not as a new primitive.

### 1.7 KILL: "no cheap always-on embedding-drift alarm exists"

The synthesis states this **four separate times** across chapters, including *"No technique
exists in the surveyed literature"*. That is false, and it is the easiest claim in the
document to falsify.

**PUBLISHED.** Rabanser, Günnemann, Lipton, *Failing Loudly: An Empirical Study of Methods
for Detecting Dataset Shift*, **NeurIPS 2019**, arXiv 1810.11953. Frames shift detection as
two-sample hypothesis testing between source distribution p and target q; evaluates
dimensionality reduction + univariate and multivariate (kernel/MMD) tests; finds **BBSD**
(black-box shift detection on softmax outputs, univariate) and **UAE** (untrained
autoencoder, multivariate) strongest; also characterises shift by identifying representative
exemplars.

Productised and documented: MMD, Euclidean/cosine distance, share-of-drifted-components, and
clustering-based detection (Evidently AI's five-method taxonomy; AWS SageMaker JumpStart's
clustering-based embedding drift detection).

**None of these require re-embedding a held-out labelled sample.** They compare the
distribution of *incoming* embeddings against a stored reference sample — which is precisely
the "cheap always-on proxy statistic" the synthesis says does not exist. The proposed
candidates (centroid occupancy shift, query-to-nearest-centroid distance distribution) are
both instances of Rabanser's framework: a dimensionality reduction followed by a two-sample
test.

**Verdict: FALSE claim. Delete it from the open-problems list in all four chapters.** Implement
BBSD-style two-sample testing on the L1 centroid assignment histogram and move on. This one
was costing the programme credibility for no reason.

### 1.8 KILL: "contradiction-preserving compression / making detected contradictions undroppable"

**PUBLISHED**, and there is a small field:

- *Conflict-Aware RAG: Multi-Stage Learning with Conflict Signals*, **ACM**
  10.1145/3774904.3792289 — explicitly incorporates conflict signals into the pipeline.
- *Retrieval-Augmented Generation with Conflicting Evidence*, arXiv 2504.13079 — agents
  handling ambiguity and conflicting sources.
- *Tug-of-War between Knowledge: Exploring and Resolving Knowledge Conflicts in RALMs*,
  **LREC-COLING 2024** (2024.lrec-main.1466).
- *MAGIC: A Multi-Hop and Graph-Based Benchmark for Inter-Context Conflict*, **EMNLP Findings
  2025** (2025.findings-emnlp.466).
- *ICR: A Framework for Resolving Knowledge Conflicts in Retrieval*, Neurocomputing
  S0925231225028115.
- *Resolving Conflicting Evidence in Automated Fact-Checking*, arXiv 2505.17762.

**Verdict: mostly DEAD.** The genuinely unclaimed sliver — and it *is* a sliver — is that all
of the above study **generation-time** handling of conflicts already present in context,
while our claim is that a **compression stage must not silently drop one side of a detected
conflict**. That is a real distinction and MAGIC/WikiContradict do not test it. It is one
ablation, not a contribution.

### 1.9 KILL: "four-verb plan under grammar constraint, with an optimizer"

**PUBLISHED**, and the strongest instance has a 400× number attached:

- Patel, Jha, Guestrin, Zaharia, *Semantic Operators: A Declarative Model for Rich, AI-based
  Analytics Over Text Data* (LOTUS), **VLDB 2024/2025**, arXiv 2407.11418, PVLDB vol. 18
  p. 4171. Declarative semantic operators as analogues of relational operators; optimizations
  exploiting declarativity accelerate semantic filter/cluster/join **up to 400×** *while
  offering statistical accuracy guarantees*.
- *PlanRAG: Planning-Centric Retrieval-Augmented Generation* — **logical query trees (LQTs)**,
  explicitly inspired by database query planning (arXiv 2607.00508v2).
- *Retrieve-Plan-Generation*, **EMNLP 2024**, arXiv 2406.14979.
- *SEFRQO: Self-Evolving Fine-Tuned RAG Query Optimizer*, ACM 10.1145/3769826.
- PICARD (already in our set) for the grammar-constrained decoding half.

**Verdict: DEAD.** A four-verb algebra (rank/scan/push/count) under a PICARD-style grammar,
optimized against a live catalog, is LOTUS with a graph-traversal operator added. Say that.

### 1.10 KILL: "can the vector delta and the topology delta share one write path?"

Listed as open in both the index and novelty chapters. **PUBLISHED.**

Zhong, Mo, Luo, *LSM-VEC: A Large-Scale Disk-Based System for Dynamic Vector Search*, arXiv
**2505.17152** (v2, May 2026). *"the first system to integrate the LSM tree ... to support
efficient insertions and deletions in vector index."* Architecture: hierarchical proximity
graph **distributed across LSM-tree levels**, out-of-place updates, sampling-based
probabilistic search with adaptive neighbour selection, and **connectivity-aware graph
reordering to reduce I/O without global reconstruction**. Billion-scale; **>66.2% memory
footprint reduction**; lower query *and* update latency than disk-based ANN baselines.

It manages **both the vectors and the proximity-graph topology in one LSM write path** — the
exact question the synthesis calls unresolved. And its connectivity-aware reordering is the
maintenance-time analogue of our recursive-bisection ordering.

**Verdict: DEAD.** Read this paper before designing L4.

### 1.11 KILL: "namespace-per-tenant vs pooled index"

**PUBLISHED.** Jin, Wu, Hu, Maggs, Zhang, Zhuo, *Curator: Efficient Indexing for Multi-Tenant
Vector Databases*, arXiv **2401.07119**. States the tradeoff in the same terms we do
(*"a single, shared index among all tenants, or a per-tenant index"* — shared wins memory,
per-tenant wins performance) and resolves it with tenant-specific clustering trees encoded as
sub-trees of one shared structure: **search performance on par with per-tenant indexing at
the memory of shared-index metadata filtering**.

**Verdict: DEAD as an efficiency question — but this is the one place I found a real crack.**
Curator addresses **efficiency only; it does not discuss security or isolation at all.** Our
argument for per-namespace pyramids is *not* efficiency, it is that a pooled pyramid makes
tenant A's traversal depend on tenant B's vectors as waypoints — an ACORN-mechanism timing
and correctness leak. I found no paper treating cross-tenant leakage in a shared vector index
as a security property with a stated threat model. **That is a defensible contribution and it
is currently mis-framed in our own synthesis as a design choice rather than a security
result.** Reframe it, and cite Curator as the efficiency-optimal design your threat model
rejects.

### 1.12 KILL: "crypto-shredding across an immutable base and a mutable delta"

**PUBLISHED / prior-art exists**, though thinner:

- *SoK: Cryptographic Erasure on Public Ledgers: Application-Layer …*, **IACR ePrint
  2026/1109** — *"Public permissionless ledgers are append-only by design, yet are
  increasingly asked to host data subject to statutory erasure obligations (GDPR Art. 17,
  EDPB Guidelines 02/2025)."* A systematization-of-knowledge over exactly this problem.
- Cairn EHR ADR-0005, *Erasure — key-custody & crypto-shredding*, for
  *"a system whose first principle is append-only + immutable"*.
- A published implementation claiming *single-transaction atomic crypto-shred* reconciling
  GDPR erasure with a trigger-enforced append-only ledger
  (github.com/gusitllc/atomic-crypto-shred-immutable-ledger-zero-orphan-pii-proof).

**Verdict: not novel.** The atomicity-across-base-and-delta detail is real engineering but it
is an instance of a systematized problem, not an open one.

### 1.13 KILL: "fact_group_id as a retrieval unit"

**PUBLISHED.** Chen et al., *Dense X Retrieval: What Retrieval Granularity Should We Use?*,
**EMNLP 2024**, arXiv 2312.06648. Evaluates passages vs sentences vs **propositions** ("atomic
expressions ... each encapsulating a distinct factoid") and finds proposition-level retrieval
best on both passage retrieval and downstream open-domain QA.

**Verdict: DEAD as a concept.** The narrow surviving version — *grouping co-extracted triples
that share an extraction event, as a near-zero-cost hyperedge on rows we already write* — is
an implementation trick, not a finding, and its value is an ablation on our own harness.

---

## 2. The two claims where measurement contradicts the motivation

### 2.1 Ligra+ inverts the premise of the "decompression-aware prefetcher"

The synthesis proposes a decompression-aware graph prefetcher as a *"candidate novel
contribution at the L0/L1 boundary"*, motivated by the belief that Elias-Fano decode becomes
"a second DRAM-latency-class hop".

**PUBLISHED, and it measured the opposite.** Shun, Dhulipala, Blelloch, *Smaller and Faster:
Parallel Processing of Compressed Graphs with Ligra+*, **IEEE DCC 2015**, pp. 403–412
(jshun.csail.mit.edu/ligra+.pdf). Byte codes, byte codes with run-length encoding, and nibble
codes. Result: *"Ligra+ is able to represent graphs using about half of the space for the
uncompressed graphs on average. Furthermore, **Ligra+ is slightly faster than Ligra on
average** on a 40-core machine with hyper-threading."*

Decode is ALU work; traversal is memory-bound; on a wide machine the decode hides entirely
behind the stalls. If that transfers, the prefetcher's expected value is near zero.

**In fairness — and this is the honest defence, so take it:** Ligra+ ran on **40 cores with
hyper-threading**; CARTOGRAPH targets **8 cores**. DERIVED: the compute-to-memory-bandwidth
ratio available to hide decode is roughly **5× worse** on our target. And Ligra+'s codecs are
byte/nibble codes with *local* decode state, whereas Elias-Fano's `select` requires an
auxiliary directory lookup that is a genuine second random access, not arithmetic. So the
result challenges the premise without refuting it.

**Verdict: the microbenchmark must run BEFORE the design work, not after.** As currently
sequenced, the programme proposes to build a prefetcher for a problem a 2015 DCC paper
suggests may not exist on this class of structure.

### 2.2 The "L2-resident auxiliary index" idea is published, with a better mechanism

Flagged repeatedly as an open, high-value question. The *mechanism* is published, four
months ago, and it is better than what we proposed.

**PUBLISHED.** Zhang, Zhao, Xu, *C²: Cache-Conscious Succinct Tries with Adaptive Unary Path
Compression*, arXiv **2606.16104v1** [cs.DB], June 2026. Three techniques:

1. **Array-of-structs interleaving** — co-locate rank index blocks *with the bitvector*,
   because a rank query touches the target block immediately after its index. (This is
   strictly better than "make the aux index smaller so it fits L2": it removes the second
   access rather than making it cheaper.)
2. **Functional index** — sample the results of the *navigation function* (e.g. `Child(x)`)
   rather than intermediate select values, so **both rank and select indexes inline**.
3. Block-based overflow handling for extreme sparsity, restoring precision *"at no cost of
   additional cache misses"*.

Measured: LLC misses **66 → 49** (CoCo-trie, −26%), 82 → 78 (FST), 56 → 58 (Marisa, slight
increase). Latency **1.58×** (FST), 1.12× (CoCo), 1.42× (Marisa). Space overhead **≤4%** on
the bitvector redesign. Random accesses per child navigation reduced **from ≥3 to 2**.

**The crack, and it is real:** datasets are **0.47M–17.5M keys, 5 MB–586 MB**. DERIVED:
3e9 / 1.75e7 = **171×** short, and — decisively — at 586 MB the *entire structure* plausibly
fits a large LLC, which is exactly the regime where the "second DRAM tier" question cannot
manifest.

**Verdict: mechanism DEAD, measurement ALIVE.** Stop describing this as an open design
question and start describing it as an open *measurement*: does C²'s interleaving hold above
1e8 elements, where the aux directory no longer fits cache? Adopt C²'s interleaving as the
baseline; do not invent a smaller directory.

---

## 3. The existential objection: AtlasKV

**PUBLISHED.** *AtlasKV: Augmenting LLMs with Billion-Scale Knowledge Graphs in 20GB VRAM*,
arXiv **2510.17934** (HKUST-KnowComp; ICLR 2026 poster; github.com/HKUST-KnowComp/AtlasKV;
OpenReview 6i1jVAYbHs). Converts KG triples into Q-K-V data consumed directly by LLM
attention, with hierarchical pruning reducing complexity from linear to sub-linear —
**billion-scale KG access in 20 GB VRAM, explicitly without an external retriever and without
context retraining.**

This is not a competing retrieval system. It is a claim that the retrieval layer is
unnecessary at our scale and roughly our memory budget.

The dissertation currently motivates CARTOGRAPH on **retrieval quality**. Against AtlasKV that
motivation is weak, because AtlasKV bypasses the quantity being optimised. The defensible
motivations are all *systems* properties AtlasKV does not provide:

- **provenance and citation** — attention injection has no receipt;
- **per-tenant isolation** — a shared attention-injected KG cannot be namespaced per customer;
- **freshness** — VRAM-resident Q-K-V is not a base+delta write path;
- **erasure** — GDPR Art. 17 against an attention-injected corpus is unaddressed;
- **auditability** — no evidence pack, so no MiniCheck gate, no coverage receipt;
- **cost** — 20 GB VRAM is a GPU, permanently; ours is a commodity 8-core box.

**Recommendation: put this in the introduction, not the related work.** A reviewer who knows
AtlasKV and does not see it addressed in the first three pages will assume you do not know it.
UNVERIFIED: I did not read the AtlasKV full text, only the abstract and repo description —
its actual grounding quality, tenancy story and update path are unknown to me and should be
read before the introduction is written.

Also noted (already in our set, restated for completeness): **KIOXIA AiSAQ, 4.8e9 vectors on a
single Milvus server** — vendor, unaudited, hybrid cluster+graph. Do not cite as a result;
do cite as evidence that the ≥1e9 frontier is moving.

---

## 4. What actually survives

Four things. I attacked each and could not kill it. All four are **measurements or threat
models**, not mechanisms — which is itself the honest summary of this programme.

### 4.1 SURVIVES — ER false-merge rate → topology compressibility (and the perverse-monitor result)

Searched: entity resolution / record linkage error → downstream graph structure, degree
distribution, analytics, compressibility. Found **only vendor material** (TigerGraph on
"false merge supernode", Senzing, Neo4j, ModernData101, the Knowledge Graph Conference) —
all asserting that false merges cause downstream harm, **none measuring it** on graph-theoretic
properties.

The specific prediction is what makes this worth doing, and it is counterintuitive enough to
be publishable on its own: **hubs-first ordering exploits degree skew, so a supernode-corrupted
graph should compress BETTER.** If true, bits/edge — the metric we are using as a proxy for
graph health — *improves as the graph corrupts*, and the field's implicit monitor points the
wrong way.

Cost: ~4 days, no prerequisites, inject false merges at a controlled rate on our own corpus
and measure (bits/edge, conductance profile, degree tail, nDCG@10) jointly.
**UNVERIFIED caveat:** DDG-only. Re-run against ACM DL and arXiv full text under
"record linkage error propagation", "entity resolution quality downstream", "graph
compressibility community structure" before claiming priority.

### 4.2 SURVIVES — succinct auxiliary-index behaviour above 1e8 elements

C² (§2.2) supplies the mechanism at ≤1.75e7 keys. Partitioned Elias-Fano (Ottaviano &
Venturini, **SIGIR 2014**, Most Influential SIGIR 2014 paper) supplies compression at
web-collection scale but no cache-tier analysis. *(Note: my fetch of the Ottaviano PDF failed
with an SSL error, so its specific bits-per-posting and timing numbers are **UNVERIFIED**
here — the title/venue/claim come from the ACM listing and the author's page.)*

Nobody has measured EF `select` latency and LLC behaviour on a 3e9-element structure. This is
a half-day microbenchmark and it either confirms or retires a design assumption that three
chapters currently depend on.

### 4.3 SURVIVES — cross-tenant leakage in a shared vector index, as a security property

Curator (§1.11) settles the efficiency question and explicitly does not touch isolation. I
found no threat model for scope-expansion leakage in a pooled ANN index. Given the ACORN
mechanism, per-namespace pyramids are a *security* argument, and it should be written as one.

### 4.4 SURVIVES — iterative vs single-shot retrieval at matched total token budget

Consistent with the prior synthesis: absent across Self-RAG, FLARE, IRCoT, Adaptive-RAG,
DRAGIN, SeaKR and LOTUS/PlanRAG. We already own the single-shot arm (depth sweep 30→80%,
**60→85%**, 90→83%, 120→82%, full→82%). Running the iterative arm at equal tokens is cheap and
is a result for the field either way.

---

## 5. The evaluation instrument cannot see the effects being claimed

This is the attack I would lead with in a viva.

Own measurements: the judge carries **±6 pp** run-to-run variance; the LoCoMo baseline
re-measured **46.6 → 40.4** on *identical* questions; LoCoMo has **6.4% corrupted gold labels**
and a standard judge that accepts **62.81% of intentionally wrong answers**; mem0 scores
anywhere from **62.47% to 92.5%** on it depending on who runs it.

Against that, the headline retrieval result is **+3.2 pp precision@20** from adding BM25.

DERIVED power calculation. Read ±6 pp as ±2σ ⟹ σ ≈ 3 pp per arm. An unpaired comparison of
two single runs has σ_diff = 3√2 = **4.24 pp**. Effect z = 3.2 / 4.24 = **0.755**.
Power at α=0.05 two-sided = Φ(0.755 − 1.96) = Φ(−1.205) ≈ **0.114**.

**An unpaired, single-run measurement of our headline retrieval improvement has roughly 11%
statistical power.** It is right ~1 time in 9 by design. The team already found this the hard
way — four iterations tuned on n=2-per-ability noise — and correctly moved to paired
per-question comparison with an exact sign test. **That discipline must now be applied
retroactively to every number quoted in the dissertation**, and every unpaired figure must
either be re-measured paired or labelled as underpowered.

And the compounding problem: §1.1 proposes calibrating a **conformal guarantee** on this
instrument. A distribution-free guarantee calibrated against a judge with a 62.81% false-accept
rate is a valid guarantee **about the judge**, not about the system. State that limitation in
the same paragraph as the guarantee, or do not ship the guarantee.

---

## 6. Extrapolation exposure

Every headline constant is fit at **22,607 nodes**. DERIVED: 3e9 / 22,607 = **132,703×**, i.e.
**5.1 orders of magnitude**.

The specific danger is that the ordering heuristic's benefit is *known* to be
workload-dependent: Rabbit Order gives **3.68×** under neighbourhood sampling but **1.31×** on
full-graph analytics — a **2.81×** swing from workload alone, at fixed graph. Our 13.60
bits/edge was measured under one ordering on one workload on one 22.6k-node corpus, and
11.2 GB of the RAM budget is currently being *spent in advance* against an expected
recursive-bisection improvement on it.

Scale gaps to the nearest published anchor, for the record:

| our claim | nearest published anchor | anchor's scale | DERIVED gap |
|---|---|---|---|
| ACL frontier scopes downstream work | PPRGo, KDD 2020 | 12.4e6 nodes | **242×** |
| certified retrieval stopping | TAR / TREC Legal | 685,592 docs | **4,376×** |
| ER at scale | LargeEA | 1.88e6 entities | **1,596×** |
| succinct aux index locality | C², arXiv 2606.16104 | 1.75e7 keys | **171×** |
| billion-scale ANN | SPANN / DiskANN | 1e9 vectors, D=100–128 | **3×** on n, **~6×** on D |

The only claim in this table where we are within one order of magnitude of published work is
the ANN index — and there the dimensionality gap (768 vs 100–128) is larger than the count gap.

**The dissertation should state in the abstract: validated at 10^7, argued to 3e9 by
mechanism.** "Validated at 3e9" is not a claim this programme can make, and no further reading
will make it one.

---

## 7. What I would tell the committee

1. **Fix §0.1 before anything else.** A 1.97× disagreement on resident footprint, with two
   chapters stating opposite feasibility verdicts, is disqualifying and takes an afternoon.
2. **Retire five "novel" claims outright** and cite instead: conformal coverage (C-RAG, ICML
   2024), stopping certification (Lewis/Yang/Frieder CIKM 2021 + the TAR line), boundary
   replication (SPANN NeurIPS 2021), the scoping principle (database cracking CIDR 2007 +
   PPRGo KDD 2020), answer sufficiency (arXiv 2411.06037).
3. **Delete the embedding-drift open problem.** It is stated four times and it is false
   (Rabanser et al., NeurIPS 2019).
4. **Read LSM-VEC (arXiv 2505.17152) before designing L4**, and C² (arXiv 2606.16104) before
   designing the EF directory.
5. **Address AtlasKV in the introduction**, on systems grounds, not retrieval-quality grounds.
6. **Re-frame per-namespace tenancy as a security contribution**, since Curator has already
   settled the efficiency version and explicitly declines the security version.
7. **Reorder the experiment queue** so the two cheap decisive microbenchmarks — EF `select` at
   3e9, and injected-false-merge vs bits/edge — run before any further design. They are the
   only two items in the whole programme where the answer could invalidate work already done.
8. **Re-state the accuracy target honestly** (§0.3) and apply the paired-comparison discipline
   retroactively (§5).

**Net assessment.** After this pass, CARTOGRAPH is an *assembly and scale-out* contribution
with three or four genuine measurement contributions attached, not a new-mechanism
contribution. That is a perfectly respectable dissertation. It is not the one the synthesis
currently describes, and the gap between the two is where a hostile examiner will spend the
entire viva.
