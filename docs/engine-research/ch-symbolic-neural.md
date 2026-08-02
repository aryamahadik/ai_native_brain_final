# Hybrid symbolic + neural retrieval

## 1. Two different things get called "neuro-symbolic," and the distinction is load-bearing

The literature under this banner splits into two families that behave nothing alike
computationally, and conflating them is the single most common way to misapply a
result. **Family A — logical query embedding**: train a neural encoder so that an
entire first-order query (a conjunction/disjunction/negation of edge-traversals) maps
to one region of a vector space, and answer by nearest-neighbor lookup in that space.
**Family B — rule mining**: run a symbolic search over the graph's actual edges to
discover explicit Horn-clause rules (`bornIn(x,y) ∧ locatedIn(y,z) ⇒ nationality(x,z)`),
each carrying a measured confidence, and apply them by literal instantiation. Family A
trades exactness for a trained index that answers in bounded time regardless of query
shape. Family B trades speed and generality for an auditable, falsifiable artifact —
the "no hallucination, every claim has a receipt" property CARTOGRAPH's L3
grounding gate already enforces for text. This chapter locates each family's real,
measured numbers against CARTOGRAPH's proven L2 (ACL push, `O(1/(αε))`, independent
of `n`) and L3 (postings + capture-recapture coverage), and asks whether either is
worth adding.

## 2. Logical query embedding: geometric operators over a shared vector space

**Hamilton, Ying, Leskovec**, *"Embedding Logical Queries on Knowledge Graphs"*
(GQE), NeurIPS 2018 (arXiv:1806.01445), is the founding result: represent each
existentially-quantified conjunctive query as a single point built by composing
learned geometric projection and intersection operators, one per edge/AND in the
query. The paper's central complexity claim is the reason this family exists at all:
answering has "a time complexity that is linear in the number of query variables,
compared to the exponential complexity required by a naive enumeration-based
approach." That exponential is not rhetorical — **Chandra & Merlin**, *"Optimal
Implementation of Conjunctive Queries in Relational Data Bases"*, STOC 1977, proved
conjunctive-query evaluation is **NP-complete in combined complexity** (query and data
both variable), a result every modern CQ-evaluation tutorial (e.g. arXiv:2506.17702)
still cites as the reason naive backtracking search over joins blows up with query
length. So the entire logical-query-embedding literature is, at bottom, a bet that
paying an offline training cost buys a query-time complexity class downgrade from
NP-hard-in-query-size to linear.

**Ren, Hu, Leskovec**, *"Query2box: Reasoning over Knowledge Graphs in Vector Space
using Box Embeddings"* (Q2B), ICLR 2020 (arXiv:2002.05969), replaces GQE's points with
axis-aligned hyper-rectangles (boxes), so intersection is literal geometric
intersection and each box's answer set is "everything inside it" — a much better fit
for the AND operator than a single point. Measured on FB15k (14,951 entities / 1,345
relations / 592,213 edges), FB15k-237 (14,505 / 237 / 310,079), and NELL995 (63,361 /
200 / 142,804), at embedding dimension **d=400**, trained on five query structures
(1p/2p/3p/2i/3i) and evaluated zero-shot on nine (adding ip/pi/2u/up): the paper
reports **up to 25% relative improvement** over GQE, consistent across every query
structure and dataset it tests. **The hard limit is structural, not a tuning gap**:
axis-aligned boxes have no way to represent a *complement* region, so Q2B simply
cannot answer a query containing negation.

**Ren & Leskovec**, *"Beta Embeddings for Multi-Hop Logical Reasoning in Knowledge
Graphs"* (BetaE), NeurIPS 2020 (arXiv:2010.11465), fixes exactly that gap by embedding
each entity/query as a product of Beta distributions (α, β per dimension), because Beta
distributions are closed under a probabilistic complement — negation becomes a real
operator for the first time. Measured on the same three KGs, 14 query structures now
(the 9 existential-positive types plus five negation types: `2in, 3in, inp, pin, pni`):
the paper reports **up to 25.4% relative improvement** over prior SOTA on the
existential-positive queries, with **9.4%, 5.0%, and 7.4% relative MRR gains** over the
strongest baseline on FB15k / FB15k-237 / NELL995 respectively. But the negation
queries are a different regime entirely — **average MRR on the five negation types is
11.8% (FB15k), 5.4% (FB15k-237), and 5.9% (NELL995)**, roughly an order of magnitude
below the same paper's own existential-positive averages on the easier query shapes
(single-hop `1p` alone reaches 65.1% MRR on FB15k). **Negation is the one operator this
whole family answers markedly worse than everything else it does**, and it is also the
operator CARTOGRAPH's L3 sweep needs most for exclusion-style questions ("which
sessions do NOT mention X").

## 3. Rule mining: exact, auditable, and computationally the opposite shape

**Galarraga, Teflioudi, Hose, Suchanek**, *"Fast Rule Mining in Ontological Knowledge
Bases with AMIE+"*, VLDB Journal 2015 (building on the WWW 2013 AMIE paper), searches
the space of Horn rules bottom-up under a **PCA confidence** score (a corrected
precision estimate that treats a missing fact as unknown rather than false — the
project's own "no hallucination" instinct, invented independently for rule mining a
decade earlier) with a default admission threshold of PCA confidence **0.1** and head
coverage **0.01**. The paper's headline speed claim, quoted directly: AMIE(+) "can be
up to **3 orders of magnitude faster**" than the prior ILP-style systems WARMR and
ALEPH. But "3 orders of magnitude faster than slow" still lands on a bad curve at
scale, measured on the project's own site (mpi-inf.mpg.de/.../amie/): YAGO2 (948,048
facts) mines in **28.19s** at default settings; YAGO2s (4.1M facts) takes **59.38
minutes**; DBpedia 2.0 (6.7M facts) **46.88 minutes**; DBpedia 3.8 (11.0M facts) **7
hours 6 minutes**; Wikidata-Dec2014 (11.3M facts, a comparable size to DBpedia 3.8)
only **25.50 minutes**. **The runtime does not track fact count alone** — DBpedia 3.8
and that Wikidata snapshot are within 3% of each other in raw fact count and 17× apart
in mining time — it tracks the *relation vocabulary* and rule-length search space, both
exponential in the max rule length (`maxad`, default 3). That is the opposite scaling
shape from CARTOGRAPH's measured ACL push, which stayed flat at **29,411 pushes (4.4%
of the `1/(αε)` bound)** while N grew 11×.

**Meilicke, Chekol, Ruffinelli, Stuckenschmidt**, *"Anytime Bottom-Up Rule Learning for
Knowledge Graph Completion"* (AnyBURL), IJCAI 2019 (arXiv:2004.04412), and its VLDB
Journal 2023 successor, take a sampling-based bottom-up search instead of AMIE's
exhaustive enumeration, and report link-prediction numbers directly comparable to
embeddings for the first time: **AnyBURL-23-1x reports Hits@1/Hits@10/MRR of
24.7/50.5/33.2 on FB15k-237, 46.0/57.9/49.9 on WN18RR, and 49.7/68.7/56.4 on
YAGO3-10** — competitive with, and on some metrics ahead of, the embedding methods it
is benchmarked against. The project's own documentation states "learning for 1000
seconds will yield good results on most datasets," and a separate report cites
**16 million rules mined from FB15k-237 in under 10 minutes** — genuinely fast at
that scale. **The cost shows up at the next scale up, not this one**: the largest
dataset the project tested, full Freebase, needed roughly **10,000 seconds (~3 hours)
of training and approximately 900 GB of RAM**, against "less than 16 GB" for
YAGO3-10-scale graphs that "run on a laptop." **900 GB of RAM to mine rules over one
graph at roughly Freebase's ~86M-entity scale is 14–37× the entire 24–64 GB budget this
dissertation is designing to** — rule mining at that scale is not a background
process that overlaps other work, it is the box.

## 4. Hybrid rule-guided embeddings: where the combination measurably wins

**Qu, Chen, Xhonneux, Bengio, Tang**, *"RNNLogic: Learning Logic Rules for Reasoning on
Knowledge Graphs"*, ICLR 2021 (arXiv:2010.04029), and **Sadeghian, Armandpour, Ding,
Wang**, *"DRUM: End-to-End Differentiable Rule Mining on Knowledge Graphs"*, NeurIPS
2019 (arXiv:1911.00055), sit between the two families: a neural generator proposes
candidate rules, a symbolic/differentiable scorer keeps only the ones that predict
held-out facts, and the surviving small rule set (RNNLogic reports **100 rules per
relation on FB15k-237, 200 on WN18RR**, and states results stay competitive with as
few as **10 rules per relation**) is applied deterministically at inference time.
Measured head-to-head, RNNLogic reaches **MRR 0.344 / Hits@1 25.2% / Hits@10 53.0% on
FB15k-237**, essentially matching RotatE's **0.338 / 24.1% / 53.3%** and clearly ahead
of the purely-differentiable rule learners Neural-LP (**0.237**) and DRUM (**0.238**)
on the same split. **This is the one place in the literature where a symbolic
artifact (a short, human-readable rule list) matches a black-box embedding on its own
accuracy metric while remaining auditable** — the join point CARTOGRAPH's design
should actually target, rather than either pure family.

## 5. The scale gap is not closed anywhere in the published record

**Ren, Dong, Leskovec et al.**, *"SMORE: Knowledge Graph Completion and Multi-hop
Reasoning in Massive Knowledge Graphs"*, KDD 2022 (arXiv:2110.14890), is the field's own
attempt to close this gap, and its scale is the honest ceiling to report: trained on
the **full Freebase (86M entities, 338M edges)**, described in the paper as "1,500×
larger than previously considered" multi-hop-reasoning KGs (i.e., prior work topped
out near NELL995's 63,361 entities). It needed only **2 GB of GPU memory for 400-dim
embeddings** at that scale via a **bidirectional rejection-sampling** scheme that gives
a square-root reduction in online training-sample generation cost, and achieved a
**2.2× training-throughput improvement** with near-linear speedup across GPUs. That is
a genuinely strong engineering result — and it is still **~35× short of the 3×10⁹-node
target this dissertation is designing for**, and no accuracy number at that 86M scale
is reported at all (the paper's contribution is throughput, not answer quality at
scale). **No published logical-query-embedding system has ever been measured for
recall or MRR anywhere near 3×10⁹ nodes.** Given this dissertation's own measured
result that a metric/triangle-inequality bound over embeddings is admissible but prunes
nothing (73–75% of the corpus scanned at 768, 256, 128, and 64 dimensions alike,
because the curse is in *intrinsic* dimensionality, not stored dimensionality), the
open question is whether Query2Box/BetaE-style AND-composition — which narrows a
high-dimensional box or Beta-product with every additional conjunct — degrades the
same way once the corpus has enough nodes for intrinsic dimensionality, not encoder
capacity, to dominate. **UNVERIFIED**: no paper measures this directly.

## 6. Constrained decoding: the cheapest symbolic win in this chapter, and the most misunderstood cost

A different symbolic layer sits entirely outside the "embed the query" framing:
constrain an LLM's token-by-token output to a formal grammar (SQL/SPARQL/Cypher) so
that invalid syntax is structurally unreachable, then let the constrained query run
through an exact executor. **Scholak, Schucher, Bahdanau**, *"PICARD: Parsing
Incrementally for Constrained Auto-Regressive Decoding from Language Models"*, EMNLP
2021 (arXiv:2109.05093), is the cleanest quantified case, on Spider (text-to-SQL):
adding constrained decoding to a fine-tuned T5-Base lifts exact-match **57.2%→65.8%
(+8.6pp)** and execution accuracy **57.9%→68.4% (+10.5pp)**; the *same* technique on
T5-3B lifts EM only **69.9%→74.1% (+4.2pp)** and EX **71.4%→76.3% (+4.9pp)** — roughly
half the gain. **The pattern that matters for design: constrained decoding buys the
most when the base model is weakest, and the gain shrinks, but does not vanish, as
model capacity grows** — it behaves like a floor under model quality, not a ceiling
raiser. On CoSQL (conversational text-to-SQL) the same T5-3B model gains **+3.1–3.2pp
question-match and +2.0–2.4pp interaction-match**. Graph-query-language equivalents are
younger and thinner in the record: **Chauhan, Raj et al.**, *"Mind the Query: A
Benchmark Dataset Towards Text2Cypher Task"*, EMNLP 2025 Industry Track, reports a
fine-tuned small seq2seq model reaching **87.1% exact match** on their own 27,529-pair,
11-graph Text2Cypher benchmark, beating unconstrained T5/GPT-2 baselines they compare
against — evidence the same lever transfers to graph query languages, though a clean
matched before/after delta specific to grammar-constrained decoding for SPARQL/Cypher
(as opposed to fine-tuning or schema-filtering) was **not found and is not claimed
here**. What is well established is that the mechanism is now essentially free at
inference time: open-source constrained-decoding engines (**XGrammar**, Microsoft's
**llguidance**) are reported at **roughly 40–50 microseconds of CPU overhead per
token** — three to four orders of magnitude below a single forward pass on any model
CARTOGRAPH would run — and a smaller live token vocabulary at each step can make
generation *faster*, not slower, since less needs sampling. **This is the rare
"at what cost" question in this chapter with a genuinely negligible answer.**

## 7. Verdict for CARTOGRAPH — where a symbolic layer earns its place, and where it does not

Three of the four sub-questions this chapter set out to answer point the same
direction. **(1) Full logical-query embedding (Query2Box/BetaE-style) should not
become CARTOGRAPH's multi-hop mechanism.** It requires fixed-vocabulary offline
training over the whole graph, has never been measured past 86M nodes (SMORE, §5), is
demonstrably an order of magnitude weaker on negation than on any other operator
(§2), and CARTOGRAPH's own already-proven ACL push already delivers the property this
family is chasing — bounded, `n`-independent traversal cost (`O(1/(αε))`, measured flat
at **29,411 pushes** across an 11× size range) — without retraining when L4's
append-only delta level changes. **(2) Full-graph rule mining (AMIE, AnyBURL) should
not run online or per-tenant at CARTOGRAPH's scale.** Its search cost is exponential in
rule length and near-independent of the ACL-push-style locality this system already
exploits; the ~900 GB RAM figure for Freebase-scale mining (§3) alone rules out running
it inside the 24–64 GB budget, and DBpedia 3.8 vs. a same-size Wikidata snapshot being
17× apart in mining time (§3) shows the cost is not even predictable from graph size
alone. **(3) Constrained decoding is a clear, cheap win and belongs at the one place
this dissertation already asks an LLM to emit anything structured** — L3's sweep-phase
query reformulation and any tool-call surface where the model must name a filter,
predicate, or probe. At ~40–50µs/token overhead (§6) against retrieval budgets already
measured in tens of milliseconds, the cost is not a design trade-off, it is close to
free, and it removes an entire class of failure (malformed probes) the neural leg
structurally cannot remove on its own. **(4) The RNNLogic/DRUM hybrid pattern (§4) is
the one shape worth adopting wholesale, not as a retrieval mechanism but as a
*confidence layer***: a small, auditable rule set scored against the actual graph is
exactly the kind of receipt L3's grounding gate already demands of text (MiniCheck-style
entailment), and nothing in the current architecture produces the graph-structural
equivalent — a rule saying "this predicate is implied by these two edges, verified on
N instances at confidence C" is a strictly stronger and cheaper-to-check claim than an
embedding's cosine score.

## 8. Open problems — candidate novel contributions

- **Delta-scoped rule mining.** AMIE and AnyBURL both re-mine the whole graph from
  scratch; nothing in the published record restricts rule search to the *neighborhood*
  of newly-inserted edges. CARTOGRAPH's L2 already computes exactly that neighborhood
  via ACL push at `O(1/(αε))` cost — using the push's touched-node set as the rule-search
  scope (rather than the whole graph) would turn AMIE's exponential-in-rule-length
  search into something bounded by the same locality bound already measured, but this
  combination has no precedent found in the rule-mining or ACL literatures separately.
- **A joint rule-confidence + NLI-grounding admission gate.** PCA confidence (rule
  mining, §3) and MiniCheck-style entailment scoring (L3's existing text grounding) are
  both "is this claim supported, measured against real evidence" scores, developed in
  disjoint literatures with no published work scoring them jointly for one evidence
  pack — an unexplored fusion, not merely an unbuilt one.
- **Constrained-decoding-to-symbolic-execution instead of learned logical-query
  embedding.** Rather than training a Query2Box/BetaE-style encoder to *approximate*
  multi-hop AND/OR/NOT queries (weak on negation, unverified past 86M nodes, §2/§5),
  have the LLM emit a grammar-constrained structured query (§6's near-zero-cost
  mechanism) that CARTOGRAPH's own ACL push then executes *exactly* — sidestepping both
  the negation weakness and the scale gap in one substitution, at the cost of losing
  the "answer without touching the graph" property embeddings offer. No paper found
  proposes replacing the neural query-embedding leg of this literature with a
  constrained-decode-then-symbolic-execute pipeline; it is assembled here from two
  separately-published, separately-measured mechanisms.
- **Whether AND-composition in box/Beta embedding space suffers the same
  intrinsic-dimensionality wall this dissertation already measured for flat vector
  search** (§5) is a testable, currently unanswered question — it would take re-running
  the triangle-inequality-bound experiment already built for flat retrieval, but scoped
  to a Query2Box-style composed region instead of a single query vector.
