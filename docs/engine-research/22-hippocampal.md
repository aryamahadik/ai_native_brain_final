# 22 — Memory architecture from cognitive science, taken as engineering

**Verdict up front.** Three of the eight cognitive ideas survive translation into an algorithm we can
ship at 3B nodes. Five are framing. The three that survive are: (1) **fan-discounted edge weights**
(ACT-R's `S_ji = S − ln(fan_j)`, which is HippoRAG's "node specificity" under a different name) —
measured worth ~3-4 recall points; (2) **base-level activation as a node prior** (recency+frequency,
with a *measured environmental exponent* on email and headline corpora, and an O(1) closed form that
does not require storing an access history); (3) **complementary learning systems as a two-index
write path**, which is the only credible answer to "how do you add 10M nodes/day to an HNSW index you
cannot rebuild." The single most load-bearing finding is negative and formal: **spreading activation
and Personalized PageRank are the same algorithm**, so "add spreading activation" is not an available
upgrade — we already run it.

---

## 1. What HippoRAG's algorithm actually is

Strip the neuroscience and HippoRAG ([Gutiérrez, Shu, Gu, Yasunaga, Su, arXiv:2405.14831](https://arxiv.org/abs/2405.14831))
is four mechanical steps:

**Offline.** NER per passage → NER-primed OpenIE → triples → phrase nodes. Synonymy edges added
between nodes whose encoder cosine exceeds **τ = 0.8**. Each node gets a **node specificity**
`s_i = |P_i|^(-1)` where `P_i` is the set of passages the node was extracted from — *this is IDF*.

**Online.** NER the query → cosine-link query entities to nodes → run **PPR with damping 0.5**, seeded
with a uniform personalization vector over the query nodes and zero elsewhere → multiply the resulting
node distribution by the node→passage matrix to score passages. Node specificity multiplies the seed
probabilities before PPR.

The numbers (R@2 / R@5, ColBERTv2 retriever unless noted):

| | MuSiQue | 2Wiki | HotpotQA |
|---|---|---|---|
| ColBERTv2 baseline | 37.9 / 49.2 | 59.2 / 68.2 | **64.7 / 79.3** |
| HippoRAG | 40.9 / 51.9 (Contriever 41.0 / 52.1) | 70.7 / 89.1 (Contriever 71.5 / 89.5) | 60.5 / 77.7 |
| IRCoT + HippoRAG | 45.3 / 57.6 | 75.8 / 93.9 | 67.0 / 83.0 |

**Be adversarial about this table.** HippoRAG *loses to a plain dense retriever on HotpotQA*
(60.5 vs 64.7 R@2). The 20% headline gain is on 2Wiki, a synthetic multi-hop set built from Wikidata
templates where entity-chaining is the whole task. The mechanism helps exactly where the question is
an explicit entity chain and hurts where it is not — which matches Berthold's theorem in §2.

The ablations are the useful part, because they price each idea:

| ablation | MuSiQue R@2 | 2Wiki R@2 | HotpotQA R@2 |
|---|---|---|---|
| full | 40.9 | 70.7 | 60.5 |
| **w/o node specificity (IDF)** | 37.6 | 70.1 | 56.3 |
| w/o synonymy edges | 40.2 | 69.2 | 59.1 |
| **PPR → query nodes only** | 37.1 (R@5 **41.0**) | 59.1 (R@5 **61.4**) | 55.9 (R@5 66.2) |

PPR is load-bearing (R@5 collapses 52.1→41.0 and 89.5→61.4 without it). **IDF is the second-largest
term and costs nothing.** Synonymy edges are worth ~1-1.5 points, i.e. roughly noise.

**HippoRAG 2** ([arXiv:2502.14802](https://arxiv.org/abs/2502.14802)) adds passage nodes joined to
their phrases by a `contains` "context edge"; replaces NER→node linking with **query→triple** linking;
adds an LLM "recognition memory" filter over retrieved triples; and weights passage nodes in the reset
probability vector by **0.05**. F1 vs NV-Embed-v2: NQ 61.9→63.3, PopQA 55.7→56.2, MuSiQue 45.7→48.6,
2Wiki 61.5→**71.0**, HotpotQA 75.3→75.5, LV-Eval 9.8→12.9, NarrativeQA 25.7→25.9. Ablation on Recall@5
(multi-hop avg): full **87.1**, NER-to-node 74.6, w/o passage node 81.0, w/o filter 86.4. So the
*linking function* (query→triple, +12.5 avg) dominates everything else they added; the LLM filter is
worth 0.7. Note that on the simple-QA and discourse tasks the gain over a good embedder is ≤1.4 F1 —
the "continual learning" claim is not carried by those numbers, it is carried by 2Wiki again.

**The scale problem, in their own words:** HippoRAG's KGs are **91,729 / 42,694 / 82,157 nodes**
(MuSiQue / 2Wiki / HotpotQA). The paper states *"HippoRAG's scalability still calls for further
validation"* and that they have *"yet to empirically prove the efficiency and efficacy of our synthetic
hippocampal index as its size grows way beyond current benchmarks."* Our own 22.6k-node graph is the
same order. **3B nodes is 4.5 orders of magnitude past anything HippoRAG has been shown to work on.**
And the offline half is LLM-per-passage OpenIE: Microsoft's own LazyGraphRAG post states LazyGraphRAG's
*"data indexing costs are identical to vector RAG and 0.1% of the costs of full GraphRAG"* — i.e. the
first-party vendor of the LLM-built-KG approach is publicly reporting that its indexing cost is ~1000×
vector RAG. At 3B nodes, LLM-built KG construction is not a cost problem, it is a non-starter.
(Third-party dollar figures circulating for GraphRAG — "$1,544/M tokens", "$33,000 per pass" — are blog
sources; **low confidence, do not quote**.)

---

## 2. Is spreading activation formally equivalent to PPR? Yes — and it matters

This is the highest-value result in the topic, and it is proved, not analogized.

Berthold, Brandes, Kötter, Mader, Nagel & Thiel, *"Pure spreading activation is pointless"*, **CIKM '09**
(DOI 10.1145/1645953.1646264), define spreading activation as output/input/activation functions over a
weighted graph, with the prototypical input `in_v(o) = Σ_{u∈N(v)} o_u·w(u,v)`. They then show, verbatim:

> "pure linear activation spreading corresponds to power iteration with matrix W. From the
> Perron-Frobenius Lemma it is well known that power iteration converges to the unique (up to scaling)
> principal eigenvector of W… after a sufficient number of iterations, the activation vector will
> approach eigenvector centrality. While this may actually be a reasonable default answer, **it is not
> at all related to the query**."

Their fix is *accumulation*:

> "a* = Σ_{k=0}^∞ λ(k)·a(k) = (Σ_{k=0}^∞ λ(k)W^k) a(0) … choosing λ(k)=α^k … yields a variant of
> another well-known centrality index: **Katz' status** … **a\* = (I − αW)^(-1) a(0)**"

and they note "activation renewal" `a(k) = a(0) + W·a(k−1)` reduces to the λ(k)=1 case.

Now put PPR beside it. `π = (1−α)Wπ + α·e` ⇒ `π = α(I − (1−α)W)^(-1) e = α Σ_k (1−α)^k W^k e`.
**These are the same expression** up to the leading scalar and the renaming α ↔ (1−α). Andersen-Chung-Lang
local push — which we already run — is precisely a lazy, residual-thresholded evaluation of that
Neumann series. So:

- **We already implement spreading activation.** There is no new signal to add here.
- **Berthold's theorem explains a measured result we already have.** In our own retrieval sweep, the
  three worst weightings out of 36 all had graph weight g=1.0, and uniform RRF (0.746 nDCG@10) scored
  *below plain dense search* (0.811); the tuned weighting d=1.0/b=0.8/**g=0.3** reached 0.868. Pushing
  mass onto the structural leg pushes the ranking toward query-independent centrality. That is not a
  tuning accident; it is the theorem. **Do not "fix" weak graph contribution by raising g.**
- The real levers on the graph leg are therefore the *personalization vector* (what we seed) and the
  *edge weights* (what dilutes), not the leg's fusion weight.

**Caveat worth carrying:** spreading activation is not settled psychology either. Ratcliff & McKoon's
compound-cue theory (*Psychological Review*, 1988 "A retrieval theory of priming in memory"; 1992
"Retrieving information from memory: spreading-activation theories versus compound-cue theories")
argues priming arises from prime+target forming a *single compound retrieval cue* whose global
familiarity is assessed — no spreading at all. Buy the algebra; do not buy the metaphor.

---

## 3. ACT-R declarative retrieval: what we're actually missing

From the **ACT-R 7.x Reference Manual** (verbatim structure): `A_i = B_i + S_i + P_i + ε`.

**Base-level** `B_i = ln(Σ_{j=1}^n t_j^(-d)) + β_i`, where `t_j` is time since the j-th presentation and
`d` is decay (`:bll`). Critically, with `:ol t` the manual gives an **O(1) approximation that does not
require the reference history**:

> `B_i = ln(n/(1−d)) − d·ln(L) + β_i` — *n* presentations, *L* the chunk's lifetime.

**Spreading** `S_i = Σ_k Σ_j W_kj·S_ji` with `S_ji = S − ln(fan_ji)` and
`fan_ji = slots_j/slotsof_ji + 1` (`slots_j` = number of slots across DM where j is the value). This is
**IDF over graph fan-out.** `S_ji` may go negative as fan grows; the module warns and clamps to 0.

**Latency** `RT = F·e^(−f·A_i)`; retrieval failure `RT = F·e^(−f·τ)`. Defaults: `:mas` **nil**
(spreading is *off* by default), `:rt` 0.0, `:lf` 1.0, `:ans` nil, `:declarative-num-finsts` **4**,
`:declarative-finst-span` **3.0 s**.

**Is base-level a better node prior than degree?** For our corpus, yes, and the evidence is unusually
direct. Anderson & Schooler, *"Reflections of the Environment in Memory"*, **Psychological Science 2(6),
1991**, fit need-odds against real information streams. Their opening framing is a cache-admission
argument, verbatim: *"In any system responsible for managing a vast data base there must be failures of
retrieval. It is just too expensive to maintain access to an unbounded number of items… It would be
behaving optimally if it made most available those items that were most likely to be needed."*

Fitted log-log regressions (need odds of a word recurring on day 101):

| corpus | frequency | recency |
|---|---|---|
| NYT headlines | `log Odds = −5.26 + 1.28·log Freq` (R²≈0.99) | `log Odds = −1.95 − **0.73**·log Days` (R²=0.993) |
| parental speech | `log Odds = −5.07 + 1.19·log Freq` (R²=0.996) | `log Odds = −1.70 − **0.77**·log Utterances` (R²=0.984) |
| **electronic mail** | `log Odds = −4.88 + 1.13·log Freq` (R²=0.996) | (R²=0.986; OCR of the slope illegible — **unverified**) |

For contrast, Ebbinghaus retention is a *power*, not exponential, law: `log P = 3.862 − 0.126·log D`,
R² = 0.976 (an exponential fit is "anything but linear").

**Two things follow.** (a) One of the three corpora they fit is *email* — our workspace data is
literally this distribution, so the prior transfers with far less hand-waving than usual. (b) The
measured environmental recency exponent is **≈0.73–0.77**, not ACT-R's conventional lab-fit `d = 0.5`.
If we ship a base-level prior, ship `d ≈ 0.75` and treat 0.5 as the *lower* bound.

Degree, by contrast, is a structural statistic with no such warrant — and Berthold says iterating on
structure alone converges to exactly degree-like centrality, query-independently. Base-level is
orthogonal to structure: it is a *demand* estimate.

---

## 4. Does decay/forgetting measurably improve retrieval precision?

**Honest answer: no direct, isolated evidence found.** Be sceptical of anyone who says otherwise.

- Anderson & Schooler measure *need probability in an environment*, not retrieval precision of a system.
- MemoryBank (arXiv:2305.10250, AAAI 2024) explicitly borrows the Ebbinghaus curve, but I found **no
  ablation isolating the decay component**; its reported 0.716 correctness / 0.912 coherence is
  system-level.
- Zep (arXiv:2501.13956) reports DMR 94.8% vs MemGPT 93.4%, "up to 18.5%" LongMemEval improvement and
  "90%" latency reduction — a **vendor** paper, baselines are full-context, and DMR is small. Treat as
  low confidence. (Our own LongMemEval numbers already exceed the published field.)
- HippoRAG's ablations price IDF, PPR and synonymy — **none of them is decay.**

The defensible position: **decay is a resource-allocation policy, not a precision mechanism.** Its job
at 3B nodes is deciding what stays resident in RAM/ANN, i.e. it converts an impossible working set into
a possible one; the accuracy claim needs its own A/B on our own benchmark. There is a real precedent
for that framing in cognitive architectures: Derbinsky & Laird, *"Computationally Efficient Forgetting
via Base-Level Activation"* (ICCM 2012) and *"Effective and Efficient Management of Soar's Working
Memory via Base-Level Activation"* (AAAI Fall Symposium 2011), forget knowledge "not in active use (as
determined by base-level activation) [that] can likely be reconstructed if it becomes relevant" — the
explicit criterion is *reconstructability*, not irrelevance. (I could not verify their numeric results;
**unverified**.)

**One caution from our own data:** when we improved BEAM-1M recall, abstention collapsed 33.3% → 0.0%.
Changing what is in the pack changes precision-adjacent behaviour non-monotonically. Any decay change
must be measured on the full ability split, not on an aggregate.

---

## 5. CLS as a write-path spec (the part that's real engineering)

McClelland, McNaughton & O'Reilly, *Psychological Review* **102(3), 419-457, 1995**: a fast hippocampal
system "permits rapid learning of new items without disrupting" existing structure; a slow neocortical
system "learns slowly to discover the structure in ensembles of experiences"; interleaved replay
migrates the former into the latter. Writing new facts straight into the slow system causes catastrophic
interference. Kumaran, Hassabis & McClelland, *Trends in Cognitive Sciences* **20(7), 512-534, 2016**
update this with a directly usable rule: **"neocortical learning can be rapid for information that is
consistent with known structure"** (schema-consistent fast path), and replay of hippocampal traces can
itself support generalization.

Translated for a 3B-node store where HNSW cannot be rebuilt on write:

- **Hot episodic index**: last N hours of writes; small enough (10^5–10^6) for flat/exact search or a
  cheap rebuilt HNSW. Every query searches hot ∪ cold and merges by RRF (we already fuse three legs;
  this is a fourth arm, not new machinery).
- **Cold consolidated index**: quantized (IVF-PQ / DiskANN), rebuilt on a schedule. "Replay" is the
  consolidation job.
- **Schema-consistency admission rule** (the Kumaran/Hassabis/McClelland update, made concrete): a new
  triple whose (entity-type, predicate, entity-type) signature already exists and whose entities resolve
  to existing nodes is *schema-consistent* → incremental insert straight into cold. A novel signature or
  an unresolved entity stays hot until the next consolidation. This is implementable today against
  `candidate_triples.status` and `entity_resolution_map`.
- **Prioritized replay**: consolidate in order of base-level activation × novelty, not FIFO.

This is what HippoRAG 2's "non-parametric continual learning" gestures at and does not build.

---

## 6. Onboarding as an information problem: the operations we do not have

A human joining a company does six things. We implement roughly one and a half.

| human operation | retrieval primitive | do we have it? |
|---|---|---|
| "Who do I ask about checkout?" | **Expertise retrieval.** Balog, *Expertise Retrieval*, Foundations & Trends in IR; TREC Enterprise expert-finding task since 2005. Document-centric Model 2: `p(ca|q) ∝ Σ_d p(q|d)·p(d|ca)` — rank content, then propagate mass along authorship edges to **people**. | **No.** We have actor nodes (Slack/Jira/GitHub authors) and never rank them. This is a one-hop projection over an edge type we already store. Cheapest high-value gap. |
| "Follow the org chart / service ownership" | **Typed constrained traversal** — walk one edge label with a stopping rule, not a similarity walk. | **No.** RRF has no typed-path operator; PPR mixes all edge types under trust weights. |
| "Read the last month of #channel" | **Exhaustive time-bounded scan**, not top-k. | **No** — and we have already measured the cost: BEAM-1M `event_ordering` evidence recall **3.0%**, `instruction_following` **12.5%**. Top-k is the wrong primitive for completeness; that needs filter+scan, which our evidence belt has and the retriever does not call. |
| "Build a mental model of causality" | **Schema/gist layer** — hierarchical summaries (RAPTOR arXiv:2401.18059: recursive embed→cluster→summarize, +20% absolute on QuALITY with GPT-4; GraphRAG community summaries). | **Partial.** We have topics; we do not put an umbrella narrative in the evidence pack. |
| "I already read that thread" | **Retrieval refractory / novelty** — ACT-R *finsts*: 4 markers, 3.0 s span, requests can filter on recently-retrieved. | **No.** Follow-ups re-serve the same units. |
| "Ask a clarifying question" | Interactive disambiguation. | Chat lane only, never inside retrieval. |

---

## 7. Ranked recommendations

1. **Add fan-discounted edge weights** — `w_ij ← w_ij·(S − ln(fan_j))⁺`, or equivalently multiply seeds
   by `|P_i|^(-1)`. Measured worth in HippoRAG's own ablation: **+3.3 R@2 MuSiQue, +4.2 HotpotQA**.
   Free at query time, computable at index build. **Do this first.**
2. **Do not raise the graph fusion weight.** Berthold's theorem + our own 36-point sweep both say the
   graph leg is a nudge (g≈0.3), not a peer. Fix it via seeds and edge weights.
3. **Ship base-level activation as a node prior**, using the O(1) form `ln(n/(1−d)) − d·ln(L)` with
   **d ≈ 0.75** (Anderson & Schooler's measured environmental exponent, not the 0.5 lab default).
   Store two integers per node (`n`, `first_seen`); no history. Gate it behind an A/B on our own
   benchmark — precision benefit is **unproven**.
4. **Build expert-finding as a retrieval mode** (Balog Model 2 projection to actor nodes). It is the
   onboarding operation with the highest ratio of user value to implementation cost.
5. **Route completeness questions to filter+scan, not top-k.** Our own 3.0% number is the argument.
6. **Adopt CLS as the write-path architecture** (hot episodic + cold consolidated + schema-consistency
   admission). This is the only item here that is actually load-bearing at 3B nodes.
7. **Do not adopt LLM-per-passage OpenIE KG construction at scale.** HippoRAG's largest validated graph
   is 91,729 nodes; Microsoft reports full GraphRAG indexing at ~1000× vector RAG cost.

---

## Sources

- Gutiérrez, Shu, Gu, Yasunaga, Su — *HippoRAG: Neurobiologically Inspired Long-Term Memory for LLMs* — https://arxiv.org/abs/2405.14831
- Gutiérrez, Shu, Qi, Zhou, Su — *From RAG to Memory: Non-Parametric Continual Learning for LLMs (HippoRAG 2)* — https://arxiv.org/abs/2502.14802
- Berthold, Brandes, Kötter, Mader, Nagel, Thiel — *Pure spreading activation is pointless* — CIKM '09, DOI 10.1145/1645953.1646264 — https://kops.uni-konstanz.de/bitstream/handle/123456789/6036/Berthold18thACM2009.pdf
- *ACT-R 7.x Reference Manual* (activation, base-level, S_ji fan equation, latency, finsts) — http://act-r.psy.cmu.edu/wordpress/wp-content/themes/ACT-R/actr7.x/reference-manual.pdf
- Anderson & Schooler — *Reflections of the Environment in Memory* — Psychological Science 2(6), 1991
- McClelland, McNaughton & O'Reilly — Psychological Review 102(3), 419-457, 1995
- Kumaran, Hassabis & McClelland — Trends in Cognitive Sciences 20(7), 512-534, 2016
- Ratcliff & McKoon — Psychological Review, 1988 and 1992 (compound-cue vs spreading activation)
- Derbinsky & Laird — ICCM 2012; AAAI Fall Symposium 2011 (Soar base-level forgetting)
- Balog — *Expertise Retrieval*, Foundations and Trends in IR
- Sarthi et al. — *RAPTOR* — https://arxiv.org/abs/2401.18059
- Zhong et al. — *MemoryBank* — https://arxiv.org/abs/2305.10250
- Rasmussen et al. — *Zep* — https://arxiv.org/abs/2501.13956
- Microsoft Research — *LazyGraphRAG* — https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/
