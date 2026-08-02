# Evaluation: building a defensible 3B-scale benchmark

## 1. Why the standard playbook does not survive contact with 3e9 nodes

Every IR evaluation protocol assumes someone can look at enough (query, candidate) pairs to
characterize the relevant set. TREC pooling gets away with this by pooling only the union of
top-k *submitted runs* for a few dozen *fixed topics*, not the whole corpus — and even that
degrades as corpora grow: Zobel (1998) documented recall underestimation and pooled-system
bias in TREC-3/4/5, and Buckley, Dimmick et al.'s *Information Retrieval* 2007 paper ("Bias
and the Limits of Pooling for Large Collections") showed the bias worsens as collection size
grows relative to fixed pool depth — a pool sized for a million-document collection favors
documents containing literal topic-title words once the collection is ten times larger,
because the judged sample shrinks toward a vanishing fraction of what is actually relevant.
CARTOGRAPH's corpus is roughly five orders of magnitude past the collections this literature
was tuned on. The honest finding, established below at a corpus 132,000x smaller than the
target, is that this is not a bigger version of the TREC problem — it is qualitatively
different, for three reasons this chapter takes in turn: (1) there is no external ground
truth, so held-out multi-hop questions must be *manufactured*, risking manufacturing their
own answer key into the system under test; (2) exhaustively judging every candidate for even
one query is already infeasible at our current, far smaller scale; (3) a single aggregate
number is not just imprecise here, it actively hides failure — our own BEAM-1M measurement
(design log §0bm) showed evidence recall for `knowledge_update` at 81.8% (retrieval was
*not* the problem) against a judged score of 41.7% for the same ability (generation was). An
aggregate spanning both would have hidden which stage needed the fix.

## 2. Manufacturing held-out multi-hop questions without leaking the answer key

The generic risk: if a question is written by reading the answer region and reverse-
engineering a path to it, the benchmark measures whether the system's retrieval happens to
retrace the writer's path, not whether it found the true relevant set. At 3e9 nodes this is
worse than at TREC scale because no human can review enough of the graph to notice a
trivially-answerable generated question. Three published pipelines solve overlapping pieces
of this and port directly onto a knowledge graph.

**Composition-graph construction (MuSiQue).** Trivedi et al. (TACL 2022, arXiv:2108.00573)
build 2-4-hop questions bottom-up from single-hop questions, keeping only pairs that are
genuinely *connected* — hop *n+1* critically depends on hop *n*'s output, not just a topical
link — via explicit filters against "disconnected reasoning" shortcuts. Measured payoff: a
single-hop model that pattern-matches instead of composing loses roughly 30 F1 points
relative to its score on datasets that permit shortcuts, and the human-machine gap triples
versus prior multi-hop sets. This is the right primitive here because CARTOGRAPH's graph is
already composed of typed, evidence-carrying edges (`REFERENCES`, `SHARED_ENTITY`,
`TEMPORAL_NEAR`, `REL_<predicate>`): walk a chain of 2-4 such edges, extract one atomic fact
per edge from the *signal text*, and compose only where hop *n*'s subject is hop *n+1*'s
literal anchor — MuSiQue's connectivity test, expressed over our own edge vocabulary.

**Temporal and provenance isolation (CRAG).** Meta's CRAG (Yang et al., NeurIPS 2024 D&B,
arXiv:2406.04744) is the closest precedent for a *proprietary*, *live-updating* corpus: it
builds a 2.6M-entity mock knowledge graph with deliberately similar-named "hard negative"
entities (signal-to-noise under 1/30) and 38 mock APIs instead of live web search, so an
answer cannot be traced to memorized live content, and it stamps every one of 4,409 QA pairs
with a `query_time` and a dynamism class — real-time (10%), fast-changing (13%, daily),
slow-changing (23%, yearly), static (54%) — so "correct" is only correct as of a stated
snapshot. This maps onto CARTOGRAPH's own doctrine that structure is derived, never mutated,
almost exactly: a held-out question should be answerable *only* against a stated CSR
snapshot, generated from data that entered the graph in the *preceding* snapshot, and
re-validated (never reused) whenever the immutable base layer is re-cut.

**Template → LLM → multi-judge verification (STaRK).** Wu et al. (NeurIPS 2024 D&B,
arXiv:2404.13207) instantiate relation templates over three real semi-structured knowledge
bases (1.03M entities / 3.9M relations Amazon; 1.87M / 19.9M academic; 129K / 8.1M
biomedical), have one LLM extract a gold answer's textual properties, two different LLMs fuse
relational and textual constraints into a question (explicitly to avoid single-model bias),
and — the step that matters most for an open-world graph — three independent LLM judges
re-check every non-gold candidate, keeping only what all three accept. Reported gold-label
accuracy: 86.6% / 98.9% / 92.3% across the three graphs; best hybrid retrieval still only
reached Hit@1 of 0.183-0.448 and Recall@20 of 34-55%. STaRK's filter trades answer-set recall
for precision (excluded unless all three judges agree), so its ground truth is a *lower
bound*, not exhaustive — exactly the asymmetry CARTOGRAPH's own coverage machinery already
assumes for retrieval sets (ch-coverage-theory.md §2-3), extended here to answer-set
construction rather than just retrieval-set auditing.

**Proposed protocol (synthesis).** Walk 2-4-hop chains over typed edges from a frozen prior
snapshot (MuSiQue's connectivity discipline); realize each hop's text from the *signal*
attached to the edge, not the node label, so lexical shortcuts through labels are structurally
harder; stamp every item with its snapshot id and a CRAG-style staleness class; certify the
answer set with three independent judges against the *current* snapshot (STaRK's filter). Run
a disconnected-reasoning check automatically — does a retriever given only the final hop's
text already answer above chance? — and discard any item that fails it, since manual review
does not scale here.

## 3. Pooled qrels at billion scale: decide what you refuse to pool

§0bh's benchmark already pools correctly at small scale — union the top-N from every
retriever, judge the pool independently, never trust a ranking produced by a judge sharing an
embedding with a contestant (§0bg's finding). That discipline does not change with scale.
What changes is what gets pooled at all.

**The arithmetic (derived, not measured).** §0bg's coverage probe on a 22,607-node graph
estimated 219-1,056 truly relevant records per query — roughly 1-5% selectivity. Scaling to
3e9 nodes is a ×132,703 factor. If selectivity held constant under a homothetic-growth null
model, a single query's relevant set would be `219 × 132,703 ≈ 29.1M` to
`1,056 × 132,703 ≈ 140.1M` records — a DERIVED estimate, sensitive to an assumption that is
probably false in the direction that saves the architecture: L4 is namespace-per-tenant, so a
typical query is scoped to one tenant's slice, which grows with that tenant's data, not the
global index. The arithmetic above is the right estimate only for the minority of queries
spanning the shared base layer; tenant-scoped queries look like today's measurement, not the
3e9-node extrapolation. Either way, a pool depth of k=200 caps recall@200 under 1% in the
shared-base regime by construction, regardless of retriever quality — the protocol must know
which regime a query is in.

**Two-tier answer.** (1) A small, fixed, *reused* **canary panel** (a few hundred queries,
stratified by hop-count, router intent, and scope) is pooled *fully* at k=200-500 across every
system variant under comparison — the only place exhaustive-style pooling happens, TREC's
reused-topic role kept deliberately small. (2) Everything else — production traffic, ad hoc
checks, regression runs — is not pooled at all; it is scored by the estimator in §4,
calibrated against the canary panel. The panel is the load-bearing artifact: every other
number in the system traces back to a finite, audited judgment set.

## 4. Sampling-based evaluation with statistical guarantees

**Lineage.** Aslam, Pavlu & Yilmaz's infAP (SIGIR 2006, ACM 10.1145/1148170.1148263) and
Yilmaz, Kanoulas & Aslam's follow-on sampling method for AP/NDCG (SIGIR 2008) replace
exhaustive pool-depth judging with a *stratified random sample* of the ranked list, reweighted
to an unbiased AP/NDCG estimate rather than the biased-low number "unjudged = irrelevant"
produces. Li & Kanoulas's active-sampling follow-on (arXiv:1709.01709, 2017) adapts the
sampling distribution toward document-query pairs with the highest system disagreement,
reporting Kendall-tau parity (τ≈0.9 with the fully-judged ranking) using roughly 30-50% fewer
judgments than static statAP/infAP sampling across the TREC tracks tested. The shared idea —
sample by rank-stratified or disagreement-weighted probability, reweight away the bias, report
the estimator's own uncertainty — is exactly what a system that never gets to fully pool
needs.

**The general form: prediction-powered inference.** Angelopoulos, Bates, Fannjiang, Jordan &
Zrnic (*Science* 382, 2023; arXiv:2301.09633) generalize this to any black-box predictor
standing in for exhaustive judgment, with a guarantee that matters here: the resulting `1-α`
confidence interval is valid *regardless of predictor quality*, because it never trusts the
predictor directly. It computes a naive estimate `θ̃ᶠ` on the large predicted set, measures the
predictor's own error on a small gold sample via a rectifier `Δ̂ = mean(f(X) − Y)`, and reports
`θ̂ᵖᵖ = θ̃ᶠ − Δ̂` with variance from the gold sample's residuals. A miscalibrated predictor does
not invalidate the interval — it widens it, because the rectifier's own variance grows; it
only fails if the predictor is not independent of the gold sample, or the gold sample is too
small to estimate the rectifier at all. Reported gains are large: matching a classical
interval's width needed 799 gold labels without prediction assistance versus 316 with it for
an AlphaFold structural-proteomics task (60% fewer), 449 versus 189 for galaxy-morphology
classification (58% fewer), smaller but real reductions (15-40%) for gene-expression and
deforestation tasks.

**RAG-specific instantiation: ARES.** Saad-Falcon, Khattab, Potts & Zaharia (NAACL 2024,
arXiv:2311.09476) apply PPI directly to RAG: a lightweight LLM judge scores context and
answer relevance on a large unlabeled set, the rectifier comes from a human-labeled
validation set, and the reported 95%-confidence "PPI range" is 6.2-11.9 percentage points
across cross-domain transfer experiments. Two numbers matter most here: judge accuracy against
human labels (context relevance 79.3-92.3%, answer relevance 78.5-97.2%, both above a
zero-shot GPT-3.5 judge at 59.6-85.2% and far above RAGAS at 15.0-77.8%), and the empirically
measured reliability floor — below roughly 100-150 gold-labeled examples the framework "cannot
meaningfully distinguish between the alternate RAG systems" being compared. That floor is a
concrete, measured minimum gold-sample size, and it is what should gate whether a CARTOGRAPH
evaluation slice (§5) is allowed a headline number at all.

**Applied here.** The MiniCheck/DeBERTa-NLI grounding judge already in the read path (design
log §0h, §0ba) plays ARES's role directly — it already scores entailment per (evidence, claim)
pair, so no new judge is needed, only recalibration as a PPI predictor. The canary panel from
§3, fully judged, is the gold sample; every production query's grounding score is the
unlabeled prediction; the rectifier is recomputed each time the canary panel is refreshed
(required whenever the base snapshot is re-cut, since a stale panel violates PPI's
independence assumption). The deliverable is not "recall is X%" but "recall is X% ± Y% at 95%
confidence, calibrated against N gold-judged canaries as of snapshot S" — and if N is below
the ARES-measured floor for that slice, the number is withheld, not rounded and shipped.

## 5. Per-slice reliability versus a comforting aggregate

Liang et al.'s HELM (2022, arXiv:2211.09110) made the general case: before HELM, models were
typically evaluated on only 17.9% of a now-standard 42-scenario, 7-metric set; HELM raised
realized coverage to 96.0% specifically because prominent models being compared "head to
head" often shared not a single scenario in common — the aggregate was not measuring the same
thing across systems. Our own BEAM-1M numbers (§0bm) are the retrieval-specific version:
evidence recall ranged from 3.0% (`event_ordering`) to 81.8% (`knowledge_update`) depending on
question shape, and the two abilities with the *strongest* retrieval (`knowledge_update`
81.8%, `contradiction_resolution` 58.9%) had the *weakest* judged scores (41.7%, 16.7%) — the
aggregate recall number and the aggregate quality number were each hiding the other half of
one failure. A protocol without mandatory per-slice reporting reproduces this at a scale where
nobody notices until production does.

**Proposed slices**, each tied to a distinct architectural regime that could fail
independently: hop-count (tagged by the §2 generator); entity degree (hub vs. tail, since
L2/L3's hub-discount and hub-cap logic is exactly the mechanism that could misbehave on one
side and not the other); scope (tenant-local vs. shared-base, per §3); router lane (the
planner's intents, design log §0bn — a strategy chosen for the wrong reason fails silently);
and snapshot age (answers whose entities entered the graph in the most recent incremental
delta vs. the immutable base, since that boundary is exactly where a staleness bug would
live). Each slice gets its own PPI interval from its own gold subsample; a slice under the
ARES-measured floor is reported `UNRELIABLE — n=<k>`, never folded into a corpus-wide number
that would smuggle its uncertainty into an unaudited headline figure.

## 6. The concrete protocol

Run once per base-snapshot re-cut, continuously against production traffic between re-cuts:

1. **Freeze** the prior snapshot; generate a stratified canary panel via §2's composition-graph
   pipeline, stratified across every §5 slice with a per-slice minimum set at the ARES
   reliability floor.
2. **Certify** the panel's answer sets against the *current* snapshot with three independent
   judges (STaRK), stamping each item with snapshot id and a CRAG-style staleness class.
3. **Pool exhaustively, once,** at k=200-500 on the canary panel only, across every system
   variant under comparison — the system's entire qrel set (§3).
4. **Estimate, not pool,** everything else: production and ad hoc queries scored by the
   resident grounding judge, corrected by the PPI rectifier from the current panel (§4),
   reported as an interval, refreshed whenever the panel is refreshed.
5. **Estimate coverage**, not just precision, via the existing three-leg capture-recapture
   check (ch-coverage-theory.md) on a sample of production queries, so an interval on recall
   exists even where the true relevant-set size is unknown.
6. **Report per slice**, always; mark under-sampled slices `UNRELIABLE` rather than averaging
   them away, and report the shared-base-layer and tenant-scoped regimes (§3) as separate
   rows, never blended.

## 7. Open problems

Two gaps remain, both PROPOSED-not-solved. First, PPI's coverage guarantee degrades to a
*wider* interval when the judge is noisy, but its proof requires the judge's errors to be
independent of the gold sample used to estimate the rectifier — it does not protect against a
judge whose errors *correlate with the quantity under measurement* (a grounding judge that is
systematically more lenient on exactly the query shapes the system is weakest at). Nothing in
§4 detects that; it would present as a rectifier that looks well-estimated but is quietly
biased, and catching it plausibly needs an adversarial audit of the judge against a
differently-sourced gold set — not attempted here. Second, the canary-panel refresh cost at
true 3e9 scale is unmeasured: §2's generation and §5's certification both require multiple LLM
calls per candidate, and while the panel is deliberately kept small (a few hundred items, not
a function of corpus size), the cost of re-certifying it against a freshly re-cut 3e9-node
base — re-walking composition chains, re-checking disconnected reasoning, re-running
three-judge verification — has not been measured beyond our own 22,607-node graph. No
published number exists for that pass at billion-node scale, because none of MuSiQue, CRAG,
or STaRK operate over a graph anywhere near this size.
