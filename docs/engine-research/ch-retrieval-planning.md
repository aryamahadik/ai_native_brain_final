# Retrieval planning as query optimisation

## 1. The analogy, stated precisely

A relational optimiser takes a declarative query, a **statistics catalog**
(histograms, NDVs, cardinalities), and a **cost model** over physical operators (seq
scan, index scan, hash join), and returns the plan with the lowest *estimated* cost —
not the true-optimal plan, which would require executing every candidate. A retrieval
pipeline answering "why are checkouts dropping?" does the identical job with worse
tools: decide which physical operators to run (dense ANN scan, BM25/postings scan,
one-hop graph expansion, fusion, rerank), in what order, over what scope, and when to
stop — under a latency budget, without ever being told the true relevant set. The DB
literature's honest answer to "how do you do this well" is: **maintain statistics,
estimate cardinality, cost a small number of candidate plans, and close the loop from
observed execution.** Measured against that four-part checklist, CARTOGRAPH's planner
(§0bn: one cheap classification call routes each query to one of eight strategies,
feeding `corpus.py`'s postings scan, `retrieve.py`'s saturating sweep, or both) gets
**one part right** — a small, curated set of physical strategies chosen by a cheap
up-front decision, structurally the Bao pattern (§4) — and is missing the other three.
This chapter maps the pieces operator by operator and states what each missing part
would look like.

## 2. Operators, and the statistics catalog that doesn't exist

| DB operator | Retrieval operator | CARTOGRAPH module |
|---|---|---|
| seq scan | exhaustive postings scan | `corpus.py` |
| index scan (exact) | ANN routing, community pyramid | L1 hierarchical routing |
| index scan (approximate) | ACL local push, one-hop expansion | L2, resident CSR |
| predicate filter | field/type/time filter push-down | `compile_filters` (§0h) |
| UNION / bushy join | multi-leg fusion (dense+sparse+graph) | weighted RRF (§0bh) |
| TOP-N, early termination | saturating sweep, stop-on-no-new-evidence | `retrieve.py::sweep()` |
| ANALYZE | — | **does not exist** |

The last row is the concrete gap. An optimiser consults per-column histograms and
distinct-value counts collected **once, cheaply, off the query path** and reused for
every later plan choice. CARTOGRAPH has no analogous artifact: the hub-share cap that
stops a high-degree entity dominating traversal (§0ba), and the fusion weights `d=1.0
b=0.8 g=0.3` (§0bh), are each **measured once**, as point estimates on one corpus
snapshot — not a live, per-workspace statistics table the planner consults before
choosing a strategy. §0h's evidence belt already contains the right primitive in
miniature — *"sample to learn keys, then COUNT"* is a two-phase execute pattern (cheap
statistics pass, then the real query) identical in shape to `ANALYZE` followed by a
costed plan — but it runs per-query inside `evidence_tools`, not as a standing catalog.
A real catalog for a 3×10⁹-node graph needs, at minimum: per-edge-type degree
histograms, per-(integration, stream) row counts (the shape §0h's `field_index`
already computes and now caches, §0bc), and a decay/refresh policy, because the
corpus is never static (§0aj's streaming write path means any catalog goes stale
continuously, unlike a warehouse's nightly `ANALYZE`).

## 3. Cardinality estimation for retrieval *is* query performance prediction

IR has a subfield for "how good will this query's results be, estimated before or
after retrieval" — **query performance prediction (QPP)** — and it is an active,
unsolved, cross-modal program, not a finished import: **Poesina, Ionescu & Mothe**,
*"iQPP"* (arXiv:2302.10126), extended to text-to-image in *"PQPP"* (arXiv:2406.04746,
+Costache, Chifu) and to video in *"VQPP"* (arXiv:2602.17814, +Lutu) — three
benchmarks across three years because QPP does not transfer cleanly across modalities.
Applied to agentic RAG specifically, **Tian, Fang, Ganguly, Meng & Macdonald**, *"Am I
on the Right Track? What Can Predicted Query Performance Tell Us about the Search
Behaviour of Agentic RAG"* (arXiv:2507.10411), study Search-R1 and R1-Searcher and
report QPP estimates of the model's self-generated queries are *"positively correlated
with the quality of the final answer"* — a **post-hoc diagnostic**, not yet a
pre-execution signal driving plan choice the way an estimated row count drives join
order (no coefficient is given in what was extracted — flagged, not over-quoted).

DERIVED from our own measurements: this is why CARTOGRAPH's cardinality problem is
structurally harder than a relational one. A WHERE clause's selectivity is a property
of a finite, enumerable value distribution a histogram represents compactly. A top-*k*
similarity query's "selectivity" is a property of *intrinsic* dimensionality, and our
own metric/triangle-inequality bound — admissible, yet pruning **nothing**, scanning
73–75% of the corpus at 768-, 256-, 128- and 64-dimensional embeddings alike — shows
that bucketing the *ambient* dimension never recovers selectivity, because the curse
lives in the intrinsic one. That is a histogram built on the wrong column: not merely
imprecise, but confidently wrong regardless of bucketing scheme. **LIMIT**'s cubic
capacity bound (arXiv:2508.21038v2: `n = -10.53 + 4.03d + 0.052d² + 0.0037d³`, giving
1,709,799 documents at `d=768`) states the same fact as a capacity theorem: past that
`n`, one 768-d vector per document cannot even *represent* enough distinct top-*k*
combinations to be selective, so no estimator built on that representation has a
signal to estimate. At 3×10⁹ nodes we sit 1,755× past that ceiling. Our multi-level
routing numbers behave exactly like an under-provisioned selectivity estimate would:
beam=1 loses ≈8 recall points per pyramid level, and beam≥3 with boundary replication
recovers flat-level recall — a hand-tuned safety margin standing in for a cardinality
estimate we do not have, the way a DB planner pads a join order when confidence is low.

## 4. Cost-based plan selection: Neo, Bao, and which shape we are

Learned query optimisation split into two philosophies. **Marcus et al.**, *"Neo: A
Learned Query Optimizer"* (arXiv:1904.03711, VLDB 2019), learns a value function over
the *entire* plan space via deep RL, *"bootstraps its query optimization model from
existing optimizers and continues to learn from incoming queries,"* reaching parity
with, and sometimes surpassing, commercial optimisers — at the cost of a large,
continuously-retrained model tracking a combinatorial plan space. **Marcus et al.**,
*"Bao: Learning to Steer Query Optimizers"* (arXiv:2004.03814, SIGMOD 2021, published
as *"Bao: Making Learned Query Optimization Practical"*), took the opposite bet: don't
learn the plan space, learn to pick among a small, hand-curated set of "hint" arms via
a contextual bandit, reporting it learns *"an order of magnitude faster … than
previous approaches"* while improving execution time **including tail latency**, and —
because the arm set always includes the default plan — it degrades gracefully rather
than catastrophically when wrong.

CARTOGRAPH's planner is Bao-shaped, not Neo-shaped, for three deployment-specific
reasons. **Latency**: a full plan-space search pays inference cost proportional to the
space searched; a bandit over eight named intents is one classification call.
**Non-stationarity**: §0aj's streaming write path means the KG is never fixed enough
for a value function to converge against — a small named arm set stays valid as the
corpus grows because the *operators* don't change, only their statistics do (§2).
**Auditability**: a PM asking "why did you look there" needs *"classified as an
enumerate-intent, dispatched to the postings scan"* — legible in a way a continuous
learned cost function is not.

What we have *not* built is Bao's other half: a **bandit that learns arm weights from
observed reward**. §0bh's fusion weights (`d=1.0 b=0.8 g=0.3`, a 36-point offline sweep
against judged data) apply Bao's arm-weight idea exactly once, by hand, off the query
path — not a standing bandit updating from live outcomes. **Exqutor: Extended Query
Optimizer for Vector-augmented Analytical Queries** (Kim, Lim, An, Sen, Park,
arXiv:2512.09695, accepted ICDE 2026) makes the missing decision concrete for the
vector-DB setting our L0–L3 stack most resembles: it chooses between **exact
cardinality when a vector index (HNSW/IVF) already carries the statistic** and
**sampling-based estimation with adaptive sample size otherwise**, reporting up to
four orders of magnitude improvement integrated into pgvector, VBASE and DuckDB. That
maps onto our own L1-vs-L3 choice — L1 approximate routing is the "index scan," fast
but carrying no exact cardinality; L3's saturating sweep is the "seq scan," exact but
expensive — and today it is chosen by *classified intent*, never a pilot estimate the
way Exqutor's sampling mode produces one first. **PROPOSED**: run a cheap pilot pass
(the coverage/saturation probe already built for §0ba's capture-recapture check)
*before* selecting L1-only vs. escalating to L3, turning intent-based dispatch into a
genuinely cost-based one.

## 5. Multi-strategy routing: what the literature's routers actually buy

**Jeong et al.**, *"Adaptive-RAG: Learning to Adapt Retrieval-Augmented Large Language
Models Through Question Complexity"* (arXiv:2403.14403, ACL 2024), is the closest
published analogue to §0bn's eight-intent planner: a small classifier, trained on
auto-collected labels from actual model outcomes, routes each query to **no-retrieval
/ single-step / multi-step iterative**. Its own reported numbers are the honest,
useful part: on SQuAD the adaptive router scores EM 27.80 / F1 39.80 against a
single-step baseline's EM 28.80 / F1 40.80, and on TriviaQA 52.00 / 60.30 against
56.00 / 64.70 — the router does *not* strictly dominate the best fixed strategy on
easy queries; it trades a little peak accuracy there for a large efficiency win on the
multi-step sets (MuSiQue, HotpotQA, 2WikiMultiHopQA), where it substantially
outperforms single-step while staying cheaper than always running multi-step. That is
precisely an optimiser choosing a plan under a cost *budget* rather than the
true-optimal plan — the exhaustively-costed alternative usually wins per-query, the
budgeted heuristic wins in expectation across the workload. Our own planner should be
read the same way and has not yet been benchmarked that way: §0bn's BEAM-1M uplift
(recall 42.5%→66.5%, judged 40.4%→52.4%, p=0.0175) is a workload-level win; whether
the planner *loses* on some easy-intent slice the way Adaptive-RAG's router does on
SQuAD is, honestly, **UNVERIFIED** — no per-intent regression table exists in what we
measured.

**Asai, Wu, Wang, Sil & Hajishirzi**, *"Self-RAG"* (arXiv:2310.11511), and **Jiang et
al.**, *"Active Retrieval Augmented Generation"* / FLARE (arXiv:2305.06983), make the
retrieval decision **per generation step**, not per query — reflection tokens and
low-confidence-triggered lookahead retrieval — the retrieval analogue of *adaptive
re-optimization mid-execution*, a plan that changes shape from runtime feedback rather
than being chosen once. §0bh's saturating sweep (stop mining when nothing new
surfaces) is already this kind of mid-plan adaptive *stopping* rule. What we have not
built is mid-plan *switching*: nothing lets a query abandon a graph-hop expansion for
lexical-only mid-sweep the way FLARE decides, sentence by sentence, that retrieval is
no longer needed. §0bf's fast-lane-vs-investigation choice is the coarsest version of
this decision, and it is made by a **human clicking a button**, not the system
estimating cost/benefit — the largest missing piece of "when to escalate" in the stack.

## 6. Rewriting and decomposition: unsound transformations, measured

A DB rewrite rule — predicate pushdown, join reordering — is applied because it is
*provably equivalence-preserving*: the rewritten query returns the identical result
set, so applying it is never a bet. An LLM query rewrite (HyDE, multi-query expansion,
decomposition) carries **no such guarantee**, and the literature now states the
failure mode precisely. **Weller, Lo, Wadden, Lawrie, Van Durme, Cohan & Soldaini**,
*"When do Generative Query and Document Expansions Fail?"* (arXiv:2309.08541), ran
**eleven** expansion techniques across **twelve** datasets and **twenty-four**
retrieval models and found *"a strong negative correlation between retriever
performance and gains from expansion"* — expansion helps weak retrievers and *harms*
strong ones, because generated text adds recall-helping information alongside noise
that manufactures false positives once the base retriever already discriminates well.
A second, independent study — *"LLM-based Query Expansion Fails for Unfamiliar and
Ambiguous Queries"* (arXiv:2505.12694) — puts numbers on the harm: Query2Doc against
Contriever drops nDCG@10 by **-14.10%** on MS MARCO, **-10.02%** on BioASQ; AmbigDocs
Recall@100 falls **-25.52%** on high-ambiguity queries versus **-17.00%** on low, and
TREC Web with E5-base-v2 shows the same ambiguity-graded pattern (**-19.36%** high vs.
**-7.95%** low). Where expansion *does* help — **Lei, El Mezouar, Noei & Zou**, *"Never
Come Up Empty: Adaptive HyDE Retrieval for Improving LLM Developer Support"*
(arXiv:2507.16754), Stack-Overflow code QA, HyDE with full-answer retrieval scores a
mean 6.11 versus 4.81 without — the paper's own multi-model check finds the benefit
vanishes on the strongest model tested (Qwen3-8B: "no significant benefit"), consistent
with Weller et al.'s negative-correlation finding, not contradicting it.

The three studies triangulate on one conclusion: **a query rewrite is a plan
alternative to be *costed*, never a transformation *assumed* beneficial and applied
unconditionally.** CARTOGRAPH's own §0bn 12-agent research fleet reached the identical
verdict by direct measurement and rejected HyDE/multi-query/query-rewriting before
building the planner — this section supplies the *reason*, in DB terms, that the
rejection generalises rather than being one benchmark's artifact. The same lesson
recurs a layer down, inside fusion rather than rewriting: §0bh's **uniform-weight RRF**
across three legs — treating dense, lexical and one-hop-graph as equally trustworthy
without a cost basis — scored **0.746 nDCG@10, *worse* than dense alone at 0.811**, a
naive bushy join losing to a single-relation scan. It was repaired only by
**cost-weighting** the legs from an offline sweep against judged data (`d=1.0 b=0.8
g=0.3` → 0.868) — Bao's exact pattern of learning arm weights from observed reward
rather than assuming an extra leg helps by default. **Deep Reinforced Query
Reformulation for Information Retrieval** (Wang, Macdonald & Ounis, arXiv:2007.07987)
shows the missing closed loop has precedent in classic IR: a reformulation policy
trained with QPP *as the reward signal*, rather than applied unconditionally — the
piece our planner still lacks (§4, §7).

## 7. What breaks at 3×10⁹, specifically

None of the cited routers or optimisers has been evaluated at this scale — Neo and Bao
run on relational warehouses orders of magnitude below 3×10⁹ join-graph tuples, and
Adaptive-RAG's corpora are Wikipedia-scale, not billion-node KGs. Three things get
worse specifically at 3×10⁹, not merely "at scale" in the abstract:

1. **The missing statistics catalog (§2) stops being a nicety and becomes
   load-bearing.** At sizes this project has measured, hand-tuned constants survived
   because a human could sanity-check them against a visible-enough graph. At 3×10⁹
   nodes nobody inspects the corpus by eye; a stale or absent catalog fails silently
   in exactly the shape §0ba/§0bc/§0az documented repeatedly — a nested budget or an
   un-warmed cache producing a *plausible* wrong answer, not a crash.
2. **LIMIT's capacity ceiling (§3) is 1,755× behind us, not a future risk.** Any
   estimator built on ambient-dimension bucketing of a single embedding is already
   meaningless at our scale; L1's routing must be trusted as an approximate *index*,
   never a cardinality oracle — a future embedding upgrade cannot fix this, per
   LIMIT's cubic bound.
3. **The fast-lane/investigation choice (§5) is manual and does not scale with query
   volume.** A human clicking a button is fine at single-workspace, low-QPS scale; it
   is not a plan for many tenants (§4x's namespace-per-tenant design) at once, where
   escalation needs to be automatic, cost-based, and auditable — the same reasoning
   that makes Bao's arm choice preferable to Neo's opaque value function.

## 8. Open problems — candidate novel contributions

- **A live statistics catalog for a streaming KG** — per-edge-type degree histograms
  and per-(integration, stream) cardinalities, refreshed incrementally as §0aj's
  streaming write path lands new signals, read by the planner in O(1) instead of
  encoded as hand-tuned constants. No cited work builds this for a graph this shape;
  the single highest-leverage gap found here.
- **A pilot-cardinality gate between L1 and L3** (§4) — adapting Exqutor's
  index-vs-sampling decision to gate the routing-vs-exhaustive-scan choice per query,
  rather than dispatching on classified intent alone. Unbuilt; the saturation probe it
  would reuse already exists (§0ba).
- **A Bao-style bandit over the eight named intents, closing the loop from judged
  outcome** — today's fusion weights and hub caps are frozen from one offline sweep; a
  live bandit updating from §0bh-style judged feedback, precedented by Wang et al.'s
  QPP-as-reward reformulation policy, has never been built for a strategy-routing
  layer at this scale.
- **A per-intent regression table for the planner**, mirroring what Adaptive-RAG's own
  paper reports (§5) — whether our router costs accuracy on any easy-intent slice the
  way theirs does on SQuAD/TriviaQA is presently unmeasured, and is the natural first
  benchmark before claiming the planner strictly dominates a single fixed strategy.
