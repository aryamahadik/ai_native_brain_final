# Breakthrough assessment — eight theory reads, ranked

**Assessor's verdict up front: ZERO of the eight is a genuine breakthrough.** Six are
already published, re-describe a decision the programme has already taken, or are
self-diagnosed dead. One (Read 1) is a real open problem whose resolution would change
nothing operationally. And the strongest-looking candidate — certified coverage, Reads 4
and 8 — is **not merely already published; it is REFUTED by a matching lower bound
published on 23 July 2026, ten days before this assessment.**

That refutation is the single most valuable output of the hunt, because it does not just
close a research direction — it invalidates a claim the shipped architecture currently
makes ("saturating evidence pack **with a coverage estimate**") and it re-points the
objective function of the whole engine. Per the brief's own standard, a well-sourced
"already published, here is the paper" outranks a speculative novelty claim. This is that
outcome, and it arrives with arithmetic.

Search channel: WebSearch + WebFetch against arXiv abstract/HTML pages. I re-verified every
load-bearing citation myself rather than trusting the reads. Where a read's negative search
result was wrong, I say so and name the paper it missed. Where I could not verify, I mark
UNVERIFIED.

---

## 0. The theorem that changes the programme

**Anthony, M. & Salehzadeh Nobari, K., "Finite-Sample Coverage Audits for High-Recall
Candidate Generation: Certification and Learning-Theoretic Design," arXiv:2607.21480,
submitted 23 July 2026.** Abstract fetched verbatim; title, authors and date confirmed from
the arXiv abstract page.

Two results, quoted from the abstract:

> "We first show that **no procedure using only labels from inside the candidate set can
> certify any non-trivial bound on the missed mass**: the audit must sample the excluded
> pool, the only region where unrecovered relevant items can lie."

> "Any valid audit that certifies fewer than m missed relevant items with high probability
> when none are present, **even if adaptive and permitted to label the entire included
> pool, must inspect on the order of N₀/m excluded-pool labels.**"

RAG retrieval is one of the paper's two named motivating applications. It does not discuss
graph retrieval or PPR — that is the only gap, and it is not a gap that helps us, because
the impossibility is distribution-free and therefore indifferent to how the candidate set
was produced.

### Why this lands directly on our system

`agentic/probe.py::check_coverage` estimates the relevant population by Chapman
capture-recapture over the **overlap of three retrieval legs** (ANN meaning / literal
lexical / graph PPR). Every label it consumes is an item that at least one leg retrieved —
i.e. every label is **inside the union candidate set**. By the first result, that procedure
**cannot certify any non-trivial bound on what all three legs jointly missed.** It is an
estimator under a model assumption, never a certificate, and the reads that proposed
wrapping it in anytime-valid machinery were fixing the wrong bug: an e-process repairs
*optional stopping*, not *unidentifiability of the unseen cell*.

Worse, the model assumption is **measured false in our own system, in the dangerous
direction.** §0bh measured that weighted-RRF fused agreement "tracks the dense leg's almost
exactly" — the legs are strongly *positively* dependent. Positive dependence makes Chapman
**underestimate** the true population, i.e. **overestimate** our coverage. The number the
system reports is biased optimistic, and no amount of sequential-testing rigour on top of it
changes that.

### The arithmetic, on our own numbers

N₀ = excluded pool ≈ 3e9 (target corpus, minus a pack of ~60). Cost to certify "fewer than
m relevant items missed" is Θ(N₀/m) audit labels:

| certify missed < m | audit labels required | is the certificate meaningful? |
|---|---:|---|
| m = 1 | 3.0e9 | yes — and unaffordable |
| m = 60 (comparable to what we return) | **5.0e7** | yes — and unaffordable |
| m = 1,000 | 3.0e6 | marginal — unaffordable |
| m = 1e6 | 3,000 | no |
| m = 2.91e6 (10% of the programme's own low-end relevant population R = 2.91e7) | **1,031** | **no — vacuous** |

**The affordable certificate and the meaningful certificate are separated by ≈48,500×**
(5.0e7 / 1.031e3). What ~1,000 labels buys you is a true, cheap, worthless sentence: *"we
missed fewer than 2.91 million relevant records"* — while returning 60. And the programme's
own answer-layer arithmetic already says recall@60 = 2.06e-6, so the honest certificate
would have to read *"we missed 99.9998% of the relevant population,"* which is correct and
is precisely why recall-certification is the wrong objective.

**Consequence, stated plainly: the coverage half of "saturating evidence pack with a
coverage estimate" cannot be upgraded to a guarantee by better statistics. It is blocked by
a theorem with a matching lower bound.** The correct move — which `attack-novelty.md`
already reached pragmatically ("recall@k is arithmetically dead, switch to
answer-sufficiency") — now has a proof behind it rather than a motivation. Answer-
sufficiency is an *included-pool* question and is therefore **not** blocked by this
impossibility. That is the whole reason the switch is sound.

---

## 1. Ranking

Scored on (a) novelty against verified prior art, (b) is the math real, (c) would it change
outcomes or re-describe them, (d) cost to validate.

| # | Read | Novel? | Math real? | Changes outcomes? | Cost to kill | Verdict |
|---|---|---|---|---|---|---|
| 1 | **8 + 4 — certified coverage / anytime-valid stopping** | **No — pre-empted 23 Jul 2026** | Yes (someone else's) | **Yes — negatively, decisively** | £0, already proved | **already-published + refuted** |
| 2 | **1 — graph escapes the curse where geometry fails** | Conjecture unpublished; **complementary half published and MISSED by the read** | Real but likely out of reach | Not as a theorem; **yes as an un-retired risk** | ~free (already computed) + 1 rewiring null | novel-but-fragile → **re-scope to risk measurement** |
| 3 | **5 — evidence pack as submodular maximisation** | Decomposition plausibly unstated; the phenomenon is published everywhere | Half real; the "proof obligation" is an experiment | Likely a clean **negative**; matters more now | ~200 judge calls | novel-but-fragile → expect dead-end |
| 4 | **3 — LIMIT composition across a hierarchy** | No — product-quantisation capacity argument is textbook | Sketch, by analogy | No — read's own conclusion is capacity never bound | one dimension re-sweep | **defensive clarification, correct** |
| 5 | **6 — query-log-driven layout** | No — SHP-2 (VLDB 2017) + Dhulipala (KDD 2016) | No theorem | Engineering only; premise likely dies | ~1 hour correlation test | **already-published** |
| 6 | **7 — retrieval query optimiser** | No — Bao is the published answer | No theorem | Re-describes the chosen architecture | n/a | **dead-end (as research)** |
| 7 | **2 — algebraic multigrid for PPR** | n/a | Correctly self-refuted | No | n/a | **dead-end, agreed** |

---

## 2. Per-candidate, harshly

### Read 8 + Read 4 — certified coverage. ALREADY-PUBLISHED AND REFUTED. #1 by value.

Both reads independently converged on the same object, and Read 8's version is strictly
better specified (it names the Foygel Barber et al. impossibility, and it correctly
distinguishes CRC's doubly-marginal expectation from LTT's training-conditional PAC form).
Both are now closed:

- **The central object is refuted.** Anthony-Nobari, above. Capture-recapture over retrieval
  legs is an included-pool procedure and provably certifies nothing.
- **Read 8's Part A — swap Conformal Risk Control for Learn-then-Test on the local-push ε —
  is a real but tiny delta, and it is also now published.** "Statistically Valid
  Hyperparameter Selection: From Tuning to Guarantees" (arXiv:2606.25601) applies LTT to
  hyperparameter selection with training-conditional (α,δ) risk-controlling guarantees. It
  does not name ANN/index tuning as an application, so "apply LTT to a retrieval index
  parameter instead of CRC" is an unclaimed *instance*. That is a workshop note, not a
  breakthrough, and the programme has already reinvented ConANN once (Horchidan, Zeiher,
  Boström & Carbone, PVLDB 19(1):29–42, 2026 — venue and authors confirmed) — this would be
  reinventing its sequel.
- **The hole Read 8 did not name is also published.** Our relevance labels come from an LLM
  judge with measured ±6pp run-to-run variance (§0bn). Conformal machinery assumes Y is
  observed exactly. There is a whole literature here: Einbinder et al., "Label Noise
  Robustness of Conformal Prediction" (arXiv:2209.14295, JMLR 25); Sesia et al., "Adaptive
  conformal classification with noisy labels" (JRSS-B). The useful directional result:
  **dispersive noise yields conservative coverage (safe); adversarial noise deflates
  coverage (unsafe).** So judge noise is survivable but must be argued, not ignored — and
  none of it is ours.

**One escape route I constructed and then killed, recorded so nobody re-derives it.** Since
the lower bound is over an unstructured excluded pool, I tried: define the audit universe as
the h-hop graph boundary B_h(S) of the retrieved set rather than the corpus, making the cost
Θ(|B_h|/m) with |B_h| growing ~N^0.65 (our measured touched-node scaling) instead of ~N.
**It fails.** The far field is still most of the excluded pool, and certifying it is empty
is itself an excluded-pool certification problem to which the same Θ(N₀/m) bound applies.
Partitioning the corpus relabels the cost; it does not escape it. The theorem explicitly
covers adaptive audits.

**What survives:** nothing as a research contribution. As an engineering action: stop
calling the number a coverage guarantee, keep it as a **declared-assumption estimator**
(which is what the receipts already say — §0ba: "the receipt always states the independence
assumption"), and cite the impossibility as the reason the objective is answer-sufficiency.

### Read 1 — why graph search escapes the curse. THE READ MISSED A PAPER, AND IT MATTERS.

The read's search did not find **Diwan, Gou, Musco, Musco & Suel, "Navigable Graphs for
High-Dimensional Nearest Neighbor Search: Constructions and Limits," arXiv:2405.18680**
(fetched and verified). Two theorems:

- **Theorem 1:** for *any* point set, *any* distance function, a navigable graph exists with
  average degree ≤ 2√(n ln n). **Dimension-independent.**
- **Theorem 2/4:** for random points in {−1,1}^d with d ≥ c·log n, **any** navigable graph
  requires average degree Ω(n^(1/2−δ)) — nearly matching.

This is the complementary half of the asymmetry the brief says nobody has explained, and it
inverts the framing. At n = 3e9 the lower bound is ≈ √n = **54,772 edges per node**; the
upper-bound construction is 2√(n ln n) ≈ **511,800**. Against a design degree of ~64 that is
a gap of **~856×** — and at ~13.6 bits/edge the lower-bound graph alone is ~1.6e14 edges.
Utterly infeasible in 8 GB.

**So the correct statement is not "graphs escape the curse."** It is: *on unstructured
high-dimensional data, graph navigation is provably as dead as metric pruning.* Our engine's
flat 29,411-push cost is therefore **entirely attributable to a property of the data**, not
to a generic virtue of the algorithm. The read's own intuition (community structure, not
Bubeck-et-al null geometry) is probably right, and Diwan et al. now *force* it: there is no
other candidate explanation left.

I also think the asymmetry is less mysterious than the brief frames it, and this should be
said before anyone spends months on the conductance theorem. Two ordinary reasons:

1. **∀ versus ∃.** Metric pruning must *certify exclusion* of an entire unvisited set — a
   ∀-statement requiring separation, which concentration of measure destroys (our measured
   median cluster radius 0.70–0.84 rad against π/2 max is exactly that destruction). Graph
   traversal needs only *one monotone-improving path to exist* — an ∃-statement, which
   concentration does not destroy. These are different quantifiers over the same geometry;
   there is no paradox in one failing while the other holds.
2. **Amortisation.** The kNN graph *is* precomputed metric search. The curse is paid once,
   offline, at build time, and reused. ACL's flat push count is a mass-conservation identity
   on a *given* graph — it is a work bound, not a quality bound, and it says nothing about
   whether the right nodes are among the 29,411.

**Re-scope: this is not a theorem to prove, it is a risk to measure, and it is the largest
un-retired risk in the architecture.** The entire cost model is conditional on community
structure that has never been measured *as the corpus scales and heterogenises* — more
workspaces, more integrations, scraped web text mixed with Jira tickets. If that structure
degrades, Diwan et al. Theorem 2 says the fallback costs √n degree, which is
architecture-fatal. The falsifier the read proposes is nearly free and is now
theory-predicted:

- **Free:** ACL's sweep-cut already computes minimum conductance. Log it across the existing
  11× growth series. Bounded away from 0 ⇒ structure holds.
- **~1 pass:** degree-preserving random rewiring null. Diwan et al. predict push stays cheap
  (mass conservation is structure-blind) while **recall collapses** from the measured 0.887.
  That dissociation is the proof that flatness rides on structure, and it is the number that
  should be tracked forever as a corpus-health metric.

### Read 5 — evidence pack as submodular maximisation. Expect a clean negative — which now matters more.

Anthony-Nobari forces the objective off recall and onto pack sufficiency, which promotes
U(S) from a side question to *the* question. So this read gained relevance in the last
hour. But the likely answer is negative and the read half-knows it:

- **Horel & Singer, NeurIPS 2016** (verified): F is ε-approximately submodular if
  (1−ε)f(S) ≤ F(S) ≤ (1+ε)f(S) for some submodular f; for **ε > n^(−1/2)** there is an
  **exponential query-complexity lower bound**. Our measured deviations are enormous —
  the depth sweep is unimodal (30→80%, 60→**85%**, 90→83%, 120→82%, full→82%), and adding a
  legitimate on-topic graph leg at equal weight made nDCG@10 *worse* than dense-only (0.746
  vs 0.811). This is not "nearly submodular."
- Therefore the expected outcome of the proposed experiment is: c is supermodular, U is
  difference-of-submodular, **no multiplicative approximation guarantee exists**, and only
  Iyer-Bilmes-style local monotonic improvement is available.

That is a useful negative — it kills the small published line of submodular ICL/RAG
selection papers as a source of guarantees for *our* objective — but it is a negative, it
costs ~200 judge calls, and greedy-then-cap-at-60 already ships. **Do it once, cheaply, to
close the question. Do not build a plan on it.** One methodological warning: at ±6pp judge
variance (§0bn), measuring the *sign of a second difference* needs paired, same-item designs
and many more repetitions than the read budgets, or it will measure noise — this programme
has already burned four iterations on exactly that (§0bn).

### Read 3 — LIMIT composition. Correct, useful, not novel, and self-terminating.

The sibling-vs-descendant distinction is right and worth writing down, because a naive
reading of LIMIT ("n* = 1.71e6 at d=768, therefore 3e9 is impossible") is a real trap and
someone will hit it. But the composition argument is the product-quantisation capacity
argument (K^M from M independent codebooks), which is textbook, and the read's own conclusion
is that **capacity was never the binding constraint** — the binding constraint is whether
unsupervised k-means yields separable partitions at high intrinsic dimension, which is a
different theorem and which our own measurements already answer (73–75% scanned, identical
at d = 768/256/128/64). Two paragraphs in the design doc. Nothing to build.

### Read 6 — query-log-driven layout. Already published; run the cheap test anyway.

SHP-2 (Kabiljo et al., VLDB 2017) is bisection over exactly this bipartite query×item
co-access graph, citing Dhulipala et al. (KDD 2016) for the technique, in production. The
read is right that neither does joint compression + single-machine page residency for a
PPR-traversed KG, and that is a genuine unmeasured Pareto question.

**But the premise probably dies on the read's own cheap test, for a reason it does not
state: local push traverses *edges*, so the touched set is a connected subgraph by
construction.** Query co-access is therefore close to structural adjacency almost by
definition, and Dhulipala's structural ordering already optimises that. Expect high
correlation and a dead premise.

Run the 1-hour correlation test regardless, because at 2–3e9 nodes in 8 GB the layout budget
is ~2.7 bytes/node and this is where the project lives or dies. **Highest engineering
value in the set, lowest scientific value.** Note also that `attack-novelty.md` §0.1 records
a **1.97× unreconciled spread** on the resident-footprint figure (17.27–34.0 GB) with two
chapters stating directly contradictory feasibility verdicts — that spreadsheet must be
reconciled before any layout measurement is interpretable, or the result will be compared
against a moving target.

### Read 7 — retrieval query optimiser. Re-describes the architecture.

No theorem. Both "grounding results" are cited from elsewhere. The operator algebra with 7
operators and brute-force enumeration is a switch statement with a cost model; the online
selection mechanism is Bao, published. The one genuinely distinctive observation — that
local push is a **corpus-size-invariant** operator, which no relational operator is, so the
optimal plan switches once at a size threshold and never switches back — is real and is
also exactly the architecture already chosen (route through the pyramid, then push). It
predicts the decision that has already been made. The read's own falsifier concedes that if
a richer classifier fails to beat a naive n > n*(d) threshold, the framing collapses to
"apply LIMIT's formula," which is one line of code. **Skip.**

### Read 2 — algebraic multigrid for PPR. Dead, and correctly self-diagnosed.

Two independent kills and both are right. Damped PPR is a strictly diagonally dominant
M-matrix contracting at rate α **independent of n** (‖(αW)^k‖_∞ ≤ α^k), so the size-dependent
rate degradation AMG exists to repair does not occur — confirmed by our own flat push count.
And the rigorous two-grid theory is stated in the A-energy norm, requiring SPD, equivalent
to reversibility of the walk, which a directionally heterogeneous trust-weighted KG does not
satisfy under any diagonal D. The read's own primary source (Treister & Yavneh 2011)
substitutes a runtime self-test for a proof in exactly this non-symmetric case. **Close it.**

---

## 3. The one thing to build the plan around

**Honest answer to "which candidate is a genuine breakthrough": zero.** Do not write a plan
around a novelty claim from this set; there isn't one that survives contact with the
literature.

**The plan should be built around the Read 8 refutation — as a constraint, not a
candidate — because it is the only item here that changes what the engine optimises.**
Concretely:

1. **Re-point the objective.** Recall-certification is provably unavailable at this scale
   (Anthony-Nobari, with the 48,500× affordable-vs-meaningful gap computed above).
   Answer-sufficiency is an included-pool question and is not blocked. Make that switch
   explicit in the architecture statement and cite the theorem as the reason.
2. **Downgrade the language, keep the tool.** `check_coverage` stays as a
   declared-assumption estimator. Its receipt must say it is an estimate under a positive-
   dependence-violating model, biased optimistic, and **not** a bound. It already states the
   independence assumption (§0ba) — that sentence is now load-bearing, not a courtesy.
3. **Spend the freed effort on the Read 1 measurement**, which is nearly free and retires the
   largest remaining architectural risk: log sweep-cut conductance across the growth series,
   and run the degree-preserving rewiring null once. Diwan et al. make the prediction sharp
   (push stays cheap, recall collapses), so the experiment is a genuine test rather than a
   fishing trip, and the conductance number becomes a permanent corpus-health metric that
   warns *before* the cost model breaks.
4. Close Reads 2 and 7. Run Read 6's 1-hour correlation test after the footprint spreadsheet
   is reconciled. Run Read 5 once, cheaply, with a paired design, expecting a negative.

**Why this and not the conductance theorem:** proving a local-conductance floor for kNN
graphs of community-structured point sets would be a genuine contribution to the ANN
literature and would change nothing about what we ship — the engine already exploits the
property whether or not it is proved. The Anthony-Nobari constraint changes what we ship
this month. Prefer the one that moves the artefact.

---

## 4. What I searched (so the claims are auditable)

Channel: WebSearch (US index) + WebFetch on arXiv abstract/HTML pages. Queries run:

- `conformal prediction noisy labels coverage guarantee degradation label noise` → Einbinder
  et al. arXiv:2209.14295 (JMLR 25); Sesia et al. JRSS-B; msesia/conformal-label-noise repo.
- `e-value anytime-valid sequential test stopping rule technology-assisted review recall
  estimation` → **arXiv:2607.21480 (the decisive hit)**; arXiv:2606.25601 (LTT for
  hyperparameter selection); TAR heuristic stopping arXiv:2106.09871; TOIS 38(4) adaptive-
  distribution TAR stopping.
- `"conductance" k-nearest-neighbor graph high-dimensional data expander local clustering
  guarantee` → **nothing on a conductance floor for kNN graphs. Read 1's negative search
  result reproduces.**
- `why graph-based nearest neighbor search succeeds high dimensions theory navigability
  intrinsic dimension explanation 2025 2026` → **arXiv:2405.18680 (Diwan/Gou/Musco/Musco/
  Suel), which Read 1 missed**; local-intrinsic-dimensionality benchmarking arXiv:1907.07387.
- `Horel Singer maximization approximately submodular functions exponential lower bound` →
  NeurIPS 2016 paper confirmed, ε-approximate definition and the ε > n^(−1/2) threshold
  confirmed.
- `arXiv ConANN conformal approximate nearest neighbor search recall guarantee VLDB` →
  Horchidan, Zeiher, Boström & Carbone, PVLDB 19(1):29–42 (2026) confirmed.

Fetched and read directly: arXiv:2607.21480 (HTML + abstract page — verbatim abstract,
authors, date); arXiv:2405.18680 (HTML — theorem statements); arXiv:2606.25601 (PDF —
summary only; **theorem text was not extractable from the PDF stream, so its precise
statements are UNVERIFIED** and it is cited only for the existence of LTT-for-hyperparameter
work).

**Known limits of this search.** No full-text search over ACM DL, IEEE Xplore, or arXiv
full text — only titles/abstracts/HTML. Every "not found" here is weaker evidence than
every "found". Two specific residual risks: (i) Read 1's conductance conjecture may exist
under vocabulary I did not guess (spectral gap / mixing time / Cheeger constant of
proximity graphs) and should be re-run against a full-text index before anyone claims it is
open; (ii) Anthony-Nobari is ten days old and unrefereed — its lower bound should be read in
full and checked, not taken from the abstract, before the architecture statement is rewritten
around it. **That full read is the single highest-value next hour of work in this programme.**
