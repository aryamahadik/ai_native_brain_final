# Attacking the accuracy claim: where recall silently leaks in CARTOGRAPH, and whether "no accuracy loss" is defensible at 3×10⁹ nodes

**Role:** hostile reviewer. The job is to stop this shipping with a claim it cannot support.
**Verdict up front:** *"no accuracy loss" is not defensible, is not currently falsifiable on the
harness we own, and — the part that should actually change the design — is the **wrong objective**,
because we have already measured a configuration with **more** recall scoring **three points worse**.

Every number below is labelled **PUBLISHED** (cited), **MEASURED** (ours, this session or in-repo),
**DERIVED** (my arithmetic, shown), **PROPOSED** (my idea), or **UNVERIFIED**.

---

## 0. Executive summary of the attack

| # | Leak | Status | Magnitude |
|---|---|---|---|
| **1** | The benchmark measures **recall-within-pool** and is structurally blind to a shared blind spot | MEASURED (in-repo comment) | Headline `Recall@20 = 0.397` may correspond to **≈0.163** true recall |
| **2** | The coverage certificate is **maximally confident exactly when the retrievers are maximally dependent** | DERIVED from in-repo code | Perfect dependence ⇒ reported coverage **100%** |
| **3** | Five independent truncations all cut at the **same structural point** — the high-degree shared entity | MEASURED (config + code) | 99.5% of SHARED_ENTITY edges dropped at K=100 |
| **4** | Routing beam is a **24–32 point recall cliff** gated on a runtime parameter latency pressure attacks | MEASURED (ours) | 0.887 → 0.567 if beam degrades to 1 |
| **5** | The shipped fusion is **recall-negative by 5.5% relative** — a deliberate, already-accepted loss | MEASURED (ours) | R@20 0.420 → 0.397 |
| **6** | The relevance **oracle is the dense retriever itself** (cosine at floor 0.45) | MEASURED (in-repo code) | Bias direction not even determinate |
| **7** | The delta level has **no L1 pyramid**, so recall on recent data is a different function than on base data | DERIVED from design | Time-varying, daily period |
| **8** | ER false-merge tolerance at 3e9 requires **p < 2×10⁻⁷**; evidence base is **n≈5 hand-picked pairs** | DERIVED | 7-order-of-magnitude extrapolation |
| **9** | Embedding drift: **no primary source exists** giving a measured number, anywhere | UNVERIFIED (searched) | Unbounded, no alarm |
| **10** | Compounded floor from **only the two stages we measured ourselves**: | DERIVED | **−16.2%**, all other stages assumed lossless |

**Compounded floor (DERIVED):** `0.887 × (0.397/0.420) = 0.8384` → **16.2% recall loss** against exact,
charging *nothing* for quantisation, hub caps, ε-truncation, ER error, staleness or drift. Under beam
collapse, `0.567 × 0.945 = 0.536` → **46.4% loss**.

**But** — and a hostile reviewer who presents one side is a bad reviewer — §11 gives the published
evidence that this may not matter much, and §12 explains why that is *worse* news, not better.

---

## 1. The claim is not well-formed: there are two "accuracies" and they point opposite ways

"No accuracy loss" silently conflates two different quantities:

- **(A) Index fidelity** — does the approximate index return the same node ids an exact scan would?
  Measurable, cheap (see §1.1), and *not what the product is judged on*.
- **(B) Answer sufficiency** — does the evidence pack contain what the answer needs?
  What the product is judged on, and **not monotone in (A)**.

The design document asserts (A) and the reader hears (B). They diverge, and we have already measured
the divergence in our own data.

### 1.1 An exact baseline is affordable, so there is no excuse for not having one (DERIVED)

The usual defence ("you can't compute ground truth at 3e9") is false for (A):

```
corpus            3e9 × 768 × 4 B            = 9.216 TB
batched scan      9.216 TB / 7 GB/s          = 21.9 min      (I/O, one pass serves all queries)
compute           2 × 200 × 3e9 × 768 FLOP   = 9.216e14 FLOP
                  @ 614 GFLOP/s (8 cores AVX-512 fp32, 40% of peak) = 25.0 min
                  ────────────────────────────────────────────────
                  batched exact top-k for a 200-query set ≈ 47 minutes
```

**So exact-ANN ground truth at 3e9 costs under an hour of one box, once per corpus cut.** Any claim of
"no accuracy loss" in sense (A) that is not accompanied by this measurement is a choice, not a
limitation. *(What is genuinely impossible is exhaustive **relevance** pooling at 3e9 — sense (B). That
distinction must be stated explicitly wherever the phrase appears.)*

### 1.2 We have already measured that maximising (A) *reduces* (B) — MEASURED (ours, LoCoMo)

| retrieval depth | 30 | **60** | 90 | 120 | **full context** |
|---|---|---|---|---|---|
| J-score | 80% | **85%** | 83% | 82% | **82%** |

A hypothetical **zero-loss** retriever — one that hands the model everything, i.e. recall = 1.0 by
construction — scores **82%**, which is **three points worse** than the lossy depth-60 configuration we
ship. This is not noise-adjacent hand-waving; it is the same monotone-decline shape an independent
primary source measures:

> **PUBLISHED** — *Toward Optimal Search and Retrieval for RAG* (arXiv:2411.07396): "Correctness on QA
> begins to plateau around 5–10 documents"; on ASQA with Mistral, QA correctness drops from **50.7%
> (gold only) to ~40–43%** with injected noise, and "adding noisy documents, **regardless of their noise
> percentile**, degrades correctness."

Our pack is depth **60** — six to twelve times past that paper's measured plateau, in the regime where
it measures an **8–10 point correctness loss from added material**.

**Therefore: the objective "no accuracy loss" is incoherent.** A system engineered to it would ship a
measurably worse product. The correct objective — as the retrieval chapter already argues — is
answer-sufficiency@k, and every "recall loss" in this document must be read as *risk to sufficiency*,
not as a cost to be driven to zero.

---

## 2. Leak 1 — the benchmark cannot see the leak (P0)

`tools/bench_retrieval.py`, lines 28–29, **our own file** (MEASURED):

> "Pool depth bounds recall. A relevant document **no retriever surfaced is invisible and counts against
> nobody**. Recall here is **recall-within-pool**."

The pool is the union of the arms under test. The consequence is structural, not a caveat:

1. **A blind spot shared by all arms is erased from the denominator.** It cannot lower any arm's score.
2. **Every CARTOGRAPH approximation is a shared-blind-spot generator by construction.** Routing beam,
   quantisation, hub caps and ε-truncation act on the *substrate all three legs draw from*. If they
   remove a node, no leg surfaces it, so it never enters the pool, so no arm is penalised.
3. Therefore **`nDCG@10 = 0.846` and `Recall@20 = 0.397` cannot detect the failures this chapter is
   about.** The harness will report "no accuracy loss" for an index that has lost 30% of the corpus, as
   long as the loss is uniform across legs. Which it will be.

### 2.1 What the headline recall number is probably worth (DERIVED)

Our own coverage probe on a real 200-candidate search reported **41% estimated recall, THIN**, and named
**61 unretrieved relevant ids** — i.e. the union of the retrievers found under half the estimated
population. Composing:

```
true recall ≈ recall-within-pool × pool-coverage-of-population
            ≈ 0.397 × 0.41
            = 0.163
```

**DERIVED, assumptions stated:** the two figures come from different query sets and different k, so this
is a magnitude estimate, not a measurement. But the direction is not in doubt, and the factor is ~2.4×.
And by §3 the 0.41 is *itself* optimistically biased, so **0.163 is an upper bound on true recall.**

**Gate G-A1 (PROPOSED):** the pooled harness must add a fourth, non-competing arm whose only job is to
enlarge the pool — exact scan over a sampled 1% shard, or a metadata/temporal filter scan that never
consults the dense leg. Without it, "no accuracy loss" is a statement about the harness, not the system.

---

## 3. Leak 2 — the coverage certificate is maximally confident when it is maximally wrong (P0)

This is the sharpest defect I found, and it is entirely in-repo.

### 3.1 The estimator is floored at its own largest capture set

`brain/read/agentic/probe.py::_chapman` (MEASURED):

```python
est = ((n1 + 1.0) * (n2 + 1.0) / (m + 1.0)) - 1.0
return max(est, float(max(n1, n2)))
```

Take two nets that are *the same net* — total dependence, `n1 = n2 = m = n`:

```
est = (n+1)² / (n+1) − 1 = n      →  max(n, n) = n
estimated_population = n
estimated_recall     = |held ∩ rel| / n  →  ≈ 1.0
verdict              = "coverage complete"
```

**Perfect dependence between retrievers produces a perfect coverage score.** The certificate's failure
mode is not "noisy" — it is *inverted*: the more correlated the nets, the more confident the report.

### 3.2 The nets are dependent, and the code says so

`brain/read/kg_worker.py:570–573` (MEASURED):

```python
# Seed from dense AND lexical. Seeding only from dense made the "independent" third net a
# derivative of the first — which also quietly violated the independence assumption the Chapman
# estimator in check_coverage relies on. An identifier query's right seed is the BM25 hit.
seed_ids = list(dict.fromkeys([nid for nid, _ in dense[:6]] + [nid for nid, _ in lex[:4]]))
```

The team spotted the independence violation and applied a fix that is **correct for retrieval and
strictly worse for the estimator**: the graph leg is now a deterministic function of the union of the
*other two* legs' top hits rather than of one. The comment claims the change addressed the estimator
issue. It did the opposite. Positive dependence inflates `m`, deflates `N̂`, and **inflates reported
coverage**.

**DERIVED sensitivity:** if a fraction δ of graph-net hits are seed-adjacent duplicates of dense/lexical
hits, `m` is inflated by ≈(1+δ) and reported coverage is overstated by ≈(1+δ). At δ=0.4, a reported
**41% ("THIN", keep sweeping)** is really ≈**29%**. Coverage error in this direction converts a
*continue* into a *stop*.

### 3.3 The robustness device selects the bias

```python
ests.sort(); est_pop = median(ests)      # over the 3 pairs {sem~lex, sem~graph, lex~graph}
```

With three nets there are three pairs. The graph net is derivative of *both* others, so **two of the
three pairs are dependence-corrupted** and both yield low `N̂`. Taking the **median of three where two
are corrupted deterministically selects a corrupted estimate.** To be conservative about coverage you
want the *largest* population estimate — `max(ests)`, the least-overlapping pair — not the median.

### 3.4 The relevance oracle is the dense retriever

`probe.py:322` filters the universe by `scores ≥ floor` where `floor = config.JURY_SCORE_FLOOR = 0.45`,
and `brain/read/score.py:51–68` shows the scorer's live path is:

```python
return {nid: round(max(0.0, kg.cosine_to(query_emb, nid)), 4) for nid in node_ids}
```

*(the cross-encoder branch is documented in §0d as having "collapsed to ~0 separation", so cosine is what
runs.)*

So **relevance is defined as EmbeddingGemma cosine to the query vector, and the semantic net retrieves
by EmbeddingGemma cosine to the query vector.** Consequences:

- Nearly every semantic-net member above the floor is "relevant" **by construction** — `n1` is inflated.
- A record that is relevant but *not* dense-similar — an identifier-only match, a graph-reachable record
  with different vocabulary — scores below floor and is **deleted from the relevant set**. The estimator
  is structurally blind to exactly the misses the lexical and graph legs exist to catch.
- Because `n1` inflation raises `N̂` while `m` inflation lowers it, **the bias direction is not
  determinate**, which disqualifies the output as a one-sided certificate regardless of magnitude.

This is the *same* trap §0bg already caught once ("the judge and one of the contestants share an
embedding") — still live, and now proposed for promotion to a **certificate**.

**Gate G-A2 (PROPOSED, kill criterion):** before any conformal or coverage guarantee ships, run the
degenerate test — feed `coverage()` three copies of one net and assert it returns `"unknown"`, not
`recall ≈ 1.0`. It currently returns the latter. Replace `max(est, max(n1,n2))` with a `None` on
`m/min(n1,n2) > τ` (dependence detected), switch the aggregate from median to max, and score relevance
with a function that is **not** the dense leg's own metric.

---

## 4. Leak 3 — five independent truncations, all at the same structural point (P0)

CLAUDE.md §2 states the product thesis: *"Entities are the cross-integration glue."* CLAUDE.md §5 gives
`SHARED_ENTITY` the top trust tier. The system then cuts that exact structure five times.

### 4.1 Write time — hard cap of 24 edges per entity (MEASURED, in-repo)

```
brain/config.py:430   KG_SHARED_ENTITY_MAX_FANOUT    = 40
brain/config.py:431   KG_SHARED_ENTITY_MAX_PER_ENTITY = 24   # cap direct edges; remaining evidence stays via MENTIONS
brain/stage3_kg.py:446  cap = config.KG_SHARED_ENTITY_MAX_PER_ENTITY
brain/stage3_kg.py:~490 for a, b in pairs:
                            if made >= cap: break
```

The cap gates **both** branches — the clique path (`len(sl) ≤ 40`) and the hub path (`_hub_pairs`). For
an entity mentioned by K signals (DERIVED):

| K (mentions) | complete clique | edges written | **dropped** |
|---:|---:|---:|---:|
| 8 | 28 | 24 | **14.3%** |
| 10 | 45 | 24 | **46.7%** |
| 20 | 190 | 24 | **87.4%** |
| 40 | 780 | 24 | **96.9%** |
| 100 | 4,950 | 24 | **99.52%** |
| 1,000 | 499,500 | 24 | **99.995%** |

**Truncation begins at K = 8.** Not at some exotic supernode — at eight mentions. And the retained 24 are
the lexicographically-smallest pairs of `sorted(signal_ids)` where `signal_id = uuid5(ns, raw_id)` — i.e.
a **content-independent hash sample**. Stable (good, §0az fixed that) but semantically arbitrary.

Also note: for K > 41 the edges cannot even span the mention set (a spanning tree needs K−1 ≥ 41 edges),
so **the SHARED_ENTITY subgraph of any hub entity is disconnected by construction.**

### 4.2 Read time — entities above 400 members are *deleted*, not down-weighted (MEASURED)

```
brain/config.py:1228  READ_EVENT_ENTITY_HUB_MAX = 400   # skip hub entities in event traversal
```

Not a discount — a skip. **An entity mentioned by more than 400 signals contributes zero.** By
construction the most important cross-tool entities (a product name, a service, a release version) are
exactly the ones above 400. This is the mechanism behind our own measured `event_ordering` evidence
recall of **3.0%**: ordering requires *every* mention of an event, and the entities that carry every
mention are precisely the ones the traversal refuses to enter.

### 4.3 The ACL bound is *vacuous* exactly at hubs (DERIVED)

ACL's guarantee is per-vertex: `|ppr(v) − apr(v)| ≤ ε · d(v)`, with support `O(1/(αε))`.
*(Form is standard from Andersen–Chung–Lang, FOCS 2006 — **UNVERIFIED by direct fetch**: the UCSD and
Project Euclid PDFs would not render to text through WebFetch. Cite from the original before publishing.)*

We can **recover our own ε from our own measurement.** We measured 29,411 pushes = 4.4% of the
`1/(αε)` bound:

```
1/(αε) = 29,411 / 0.044 = 668,432   →   αε = 1.496e-6   →   ε ≈ 9.97e-6 ≈ 1e-5   (at α = 0.15)
```

At ε = 1e-5 and a hub of degree 1e5, the *permitted error at that one vertex* is `ε·d(v) = 1.0` — the
entire probability mass. **The bound is not loose at hubs; it is empty.** At d(v)=1e4 it permits 0.1,
i.e. 10% of all mass at a single node.

### 4.4 A hub is a PPR *mass sink*, and the critical degree lands where our entities live (DERIVED)

Push from v distributes `(1−α)·r(v)/d(v)` to each neighbour u. For u to be expanded at all it needs
`r(u)/d(u) > ε`, so:

```
d(v)  <  (1−α)·r(v) / (ε · d(u))
```

At our derived ε ≈ 1e-5, α = 0.15:

| residual r(v) | d(u)=5 | d(u)=10 | d(u)=30 |
|---:|---:|---:|---:|
| 0.1 | 1,705 | **852** | 284 |
| 0.01 | 170 | **85** | 28 |
| 0.001 | 17 | **9** | 3 |

**Any entity above ~85–850 degree terminates the frontier.** Mass enters, is divided too finely to clear
ε, and the co-mentioning signals on the far side are never reached. That `READ_EVENT_ENTITY_HUB_MAX =
400` sits squarely inside this band strongly suggests it was empirically tuned against this exact
phenomenon without the mechanism being named.

### 4.5 The composite

| # | cut | where | effect at K=1,000 |
|---|---|---|---|
| 1 | `MAX_PER_ENTITY = 24` | write | 99.995% of shortcut edges gone |
| 2 | `_hub_pairs` star topology above 40 mentions | write | clique → star |
| 3 | `READ_EVENT_ENTITY_HUB_MAX = 400` | read | entity excluded entirely |
| 4 | ACL ε-truncation mass sink | read | frontier terminates at the entity node |
| 5 | **CARTOGRAPH's proposed "hub caps on BOTH sides"** | read | **a fifth cut, unmeasured** |

Cuts 1–4 exist today, **none of them is measured**, they **compound multiplicatively**, and the pooled
harness (§2) cannot see any of them. CARTOGRAPH proposes a fifth.

And the critical asymmetry: cuts 1–3 are *graph modifications*, not *estimate perturbations*. ACL's
guarantee applies to the graph you run it on. Cap the hubs and you compute an accurate PPR **of a
different graph**; the error against the true graph's PPR is **unbounded** and no amount of ε-tightening
touches it.

**Gate G-A3 (PROPOSED, kill criterion):** measure `nDCG@10` and evidence-recall on the current corpus at
`MAX_PER_ENTITY ∈ {24, 96, 384, ∞}` and `ENTITY_HUB_MAX ∈ {400, 4000, ∞}` against the *pool-augmented*
harness from G-A1. If retrieval quality is flat across that sweep, cuts 1–3 are free and this section is
refuted — publish that. If it is not flat, **CARTOGRAPH must not add a fifth cut** until the existing
four are budgeted. This is a one-day experiment gating the product's central claim.

---

## 5. Leak 4 — the routing beam is a 24–32 point cliff on a runtime parameter

MEASURED (ours): recall@10 **0.887** at m=8 on MRL-64 int8 centroids; multi-level routing loses **~8
recall points per level at beam M=1** and recovers to flat-level recall at **beam M ≥ 3** with boundary
replication.

Read that carefully. Beam ≥ 3 recovers to **0.887**, not to 1.0. So:

- **The floor is 11.3% loss, not zero**, in the very first stage, on our own measurement.
- The 4-level pyramid at beam 1 gives **0.887 − 4×0.08 = 0.567** (additive reading) or
  `0.887 × 0.92⁴ = 0.636` (multiplicative). **The beam floor is worth 25–32 recall points.**

The problem is not the number — it is that **the number is gated on a runtime parameter that latency
pressure directly attacks, and the failure is silent.** The retrieval synthesis proposes trialling
Adaptive Beam Search's `(1+γ)` rule. An adaptive beam under load *is* a beam that shrinks. A shrinking
beam here is a 25–32 point recall cliff with no error, no log line and no metric that moves — because
§2's harness cannot see it.

**Gate G-A4 (PROPOSED):** beam width must be a *reported* field on every query receipt, and any beam
below the configured floor must set an explicit `degraded: true` flag that propagates into the coverage
verdict. Adaptive beam must be gated behind the navigability result the index chapter already flags as
missing (no theory extends the 2/γ guarantee from flat greedy proximity graphs to a community-coarsened
hierarchy).

### 5.1 Boundary replication silently tightens the capacity ceiling (DERIVED / PROPOSED)

Boundary replication stores a near-boundary vector in ρ postings. The index chapter's fan-out rule caps
per-level fan-out at LIMIT's critical-n for the centroid dimension (**1,430 at d=64**). If replication
factor is ρ, the *effective* population per level is ρ×n, so **the capacity ceiling bites ρ× earlier** —
at ρ=2 the real max fan-out is ~715, not 1,430. Nobody has charged replication against the fan-out rule.
Also, imperfect dedup of replicated hits inflates `m` in §3's estimator, compounding leak 2.

---

## 6. Leak 5 — the shipped fusion is recall-negative, by our own measurement

From the retrieval benchmark (MEASURED, ours):

| arm | nDCG@10 | **Recall@20** | MRR |
|---|---:|---:|---:|
| dense only | 0.811 | **0.420** | 0.917 |
| weighted RRF (d=1.0, b=0.8, g=0.3) | **0.868** | **0.397** | 0.903 |

`0.397 / 0.420 = 0.9452` → the shipped configuration **discards 5.48% of relative recall** to buy ranking
quality. That is a defensible engineering trade for a 5–10 unit citing answer. It is *not* compatible
with a "no accuracy loss" claim, and it must be named as an accepted loss rather than left implicit.

Compounding note: this is the *only* stage where I can also refute the usual safety-net argument. Our own
measurement says **RRF fusion does not repair an approximate dense leg** (fused agreement tracks the dense
leg's). So the routing loss in §5 is **not** absorbed downstream — it passes straight through.

Weights are live in `brain/read/kg_worker.py:130–132` (`KG_FUSE_DENSE=1.0`, `_LEXICAL=0.8`, `_GRAPH=0.3`)
and duplicated in `brain/read/rag/retrieve.py:33–34`. Two copies of a load-bearing constant is its own
small hazard.

---

## 7. Leak 6 — quantisation, and the cost proposal that makes it terminal

**PUBLISHED.** RaBitQ (arXiv:2405.12497, SIGMOD): *"quantizes D-dimensional vectors into D-bit strings…
guarantees a sharp theoretical error bound."* Extended RaBitQ (arXiv:2409.09913): supports 3–9 bits/dim,
*"inherits the theoretical guarantees… achieves the asymptotic optimality in terms of the trade-off
between space and error bounds."* The repository README claims "high recall without reranking" in the
2–6 bit range; **no numeric recall table is published in the README, the abstract, or the author's blog
post — all three defer to the paper, and I could not extract the tables through the abstract page.**

Two objections:

1. **The guarantee is on the *distance estimate*, not on recall of the relevant population.** An error
   bound on `‖q−x‖` says the ranking is approximately preserved among the candidates you evaluate. It
   says nothing about a relevant record that routing never delivered to the leaf.
2. **The cost chapter proposes deleting the rerank tier** (replace the co-located full-precision vector
   with B=7 to take the sector 4× smaller, $3,240/mo → $810/mo). With rerank present, quantisation
   retention is ≈1.0 and this leak is closed. **Without rerank there is no correction stage, and the
   ">99% recall" figure is (a) unverified by me in primary form and (b) measured as *the index's own
   top-k*, on generic ANN benchmarks, not as coverage of a relevant population on a fused KG scorer.**

**Gate G-A5 (PROPOSED):** the B=7-without-rerank decision must be gated on the *pool-augmented* fused
`nDCG@10` and evidence-recall, not on published ANN recall. $2,490/month is not worth an unmeasured
retention term multiplied into §10's chain.

---

## 8. Leak 7 — the delta level has no pyramid, so recall is a function of the clock

CARTOGRAPH's L4 is "immutable base + ONE delta level", with the delta carrying "its own non-MPH hash
map". The L1 community pyramid — centroids, boundary replication, the whole routing structure — is built
**at base publication**. It follows that:

- **A record ingested after the last merge is not in the pyramid.** It is reachable by brute force over
  the delta, or by the lexical leg, or not at all — but *not by the same mechanism as base data*.
- Therefore **recall is a function of time-since-merge**, oscillating with a daily period, and the two
  populations (base, delta) have structurally different retention. No single recall number describes the
  system.
- This is the failure mode the freshness literature exists for: **PUBLISHED** — FreshDiskANN
  (arXiv:2105.09613) motivates itself precisely on "the current industry practice… is to periodically
  re-build these indices, which can be prohibitively expensive", and reports retaining **">95%
  5-recall@5"** over concurrent inserts/deletes at billion scale on a single workstation with an SSD.
  **SPFresh (SOSP'23 / arXiv:2410.14452)** states the same problem sharply: the secondary-index-plus-
  periodic-rebuild approach "has **high fluctuations of search latency and accuracy**". Neither abstract
  publishes the numeric recall trajectory, and neither PDF rendered to text for me — **the actual
  degradation curve is UNVERIFIED and should be extracted from the papers' figures before it is relied
  on.**

Note the direction of the analogy: FreshDiskANN's ">95%" is for a *unified* index that absorbs updates.
CARTOGRAPH's delta is a *separate structure with a different retrieval path*, which is the configuration
SPFresh names as fluctuating.

**Gate G-A6 (PROPOSED):** measure recall on a fixed query set at t = 0, ¼, ½, ¾ and 1 merge-periods after
a base publication, with the query set's gold answers drawn *only from records ingested after the merge*.
If that curve is not flat, the delta needs its own routing structure, and the "no accuracy loss" claim
needs a time qualifier.

---

## 9. Leak 8 — entity resolution: the exposure arithmetic, and a monitor that points the wrong way

The graph itself may be wrong, and no retrieval quality survives a wrong graph.

**Our merge rule (MEASURED, in-repo):** `brain/config.py:394` `ER_EMBED_THRESHOLD = 0.88` — canonical-key
exact match first, then **EmbeddingGemma cosine ≥ 0.88 merges two entities**. Our evidence that 0.88 is
safe is CLAUDE.md §6's table: five hand-picked pairs (0.91 same-thing-reworded, 0.64/0.65 related-distinct,
0.56, 0.30 unrelated). **n ≈ 5.**

**Exposure at scale (DERIVED).** Assume ANN-blocked candidate generation at k=10 neighbours per entity:

| entities E | candidate pairs evaluated | required per-pair FP rate for <100 false merges |
|---:|---:|---:|
| 1×10⁸ | 5.0×10⁸ | **p < 2.0×10⁻⁷** |
| 1×10⁹ | 5.0×10⁹ | **p < 2.0×10⁻⁸** |

We need a false-positive rate below ~10⁻⁷ and we have measured five pairs. That is a **seven-order-of-
magnitude extrapolation from n=5** on the decision that determines whether the graph is real.

**PUBLISHED context:** the field's largest measured ER evaluation (LargeEA) is at 1.88×10⁶ entities —
**1,596× short of 3×10⁹** — with Hits@1 already falling **83.9 → 52.8** across a decade of methods.

### 9.1 The cascade: one ER error can delete a correct entity from retrieval (DERIVED)

A false merge unions two mention sets, raising K. Given §4's thresholds, that can:

1. push K past 8 → truncation begins,
2. push K past 40 → clique becomes star (`_hub_pairs`),
3. push K past **400** → the entity is **skipped entirely** by `READ_EVENT_ENTITY_HUB_MAX`.

So a single false merge can take a legitimate, correctly-resolved entity and **remove it from event
traversal altogether.** The failure is silent, graph-structural, and invisible to §2's harness.

### 9.2 The monitor points the wrong way (confirming and sharpening the synthesis)

Our best compression ordering is hubs-first. A false merge *creates* a hub. Hubs-first ordering *exploits*
degree skew. Therefore **a supernode-corrupted graph plausibly compresses better**, and `13.60 bits/edge`
— the number the storage programme optimises and reports — **improves as the graph corrupts.** Any
dashboard that watches bits/edge as a health signal is instrumented backwards. Watch **conductance and the
degree tail**, and never quote bits/edge without an ER quality figure beside it.

---

## 10. Leak 9 — embedding drift has no measured number anywhere (UNVERIFIED, and that is the finding)

I searched for a primary source giving a measured retrieval-quality delta from an embedding model version
change or from corpus/query distribution drift. **Every result returned was SEO blog content** (appscale,
tmls.nyc, pithycyborg, tianpan.co, contentwave, levelop, ertas.ai, a GitHub monitor repo) — **not one
peer-reviewed or vendor-engineering primary source with a number.** I will not cite any of them.

So the honest statement is: **the size of this leak is unknown to the field, not merely to us.** What
makes it dangerous here specifically:

- The base is **immutable** and re-embedding 3×10⁹ vectors is a rebuild-class event, so drift accumulates
  between rebuilds by design.
- The **relevance oracle is the same embedding** (§3.4), so a drifting embedder drifts the judge in the
  same direction as the retriever — **the measured recall does not move while the true recall falls.**
  This is the one leak with *zero* error signal by construction.
- Every liveness dashboard stays green throughout.

**PROPOSED (candidate contribution, and the cheapest one in this document):** the canary-panel replay.
Keep a few-hundred-query panel with fixed gold ids; after every base republication, re-run retrieval and
compare against the incumbent's recall with a paired sign test. It costs one replay per rebuild, needs no
re-embedding of a held-out sample, and it is an *alarm* rather than an estimate. Refuse base promotion when
the 95% CI on panel recall excludes the incumbent.

---

## 11. Leak 10 — tenancy makes recall a function of the partition, not of the retriever

Two regimes with a **10³–10⁴×** difference in achievable recall, both of which the design serves:

- **Tenant-scoped** (~1e6-node namespace): relevant set 9,680–46,700, recall@60 = **0.13–0.62%**.
- **Shared base** (3e9): relevant set 29.1M–140.1M, recall@60 = **4.3e-7 to 2.1e-6**.

A single reported recall number that does not name its regime is meaningless. Worse, the *boundary
itself* is a recall mechanism: cross-tenant recall is **exactly zero by construction**, which is correct
for isolation and catastrophic if the planner mis-classifies the regime.

**PUBLISHED, and directly on point** — ACORN (arXiv:2403.04871) exists because filtered graph search
degrades badly when the predicate is selective; the mechanism reported in the practitioner literature
around it is that under low selectivity "the beam starves within a few hops, and recall collapses even at
ef=1000" *(that phrasing is from a third-party gist, **not** the paper — treat as illustrative, not
citable)*. The paper's own claim is 2–1,000× throughput at fixed recall, i.e. it fixes the *cost* of
filtered search, not the existence of the cliff.

**Additional attack:** L1 pyramid pooling. If tenants share a pyramid, tenant A's traversal uses tenant
B's vectors as waypoints — an ACORN-mechanism **timing side channel** and a correctness leak
simultaneously. The index synthesis already reaches this conclusion; I confirm it and add: **entity
resolution must also be namespace-scoped.** Today it is, incidentally, because the write path runs per
workspace DB (`BRAIN_DB=ws.kg_db`). CARTOGRAPH's "one immutable base with namespaces inside" **removes
that incidental protection**. If ER runs across the unified base, `"v2.2.1"` from tenant A merges with
`"v2.2.1"` from tenant B on an exact canonical-key match — **a cross-tenant edge inside a supposedly
isolated graph, created by the ER layer, entirely below the index partition.** This is a P0 design
question the L4 specification does not currently answer.

---

## 12. The compounded end-to-end estimate

### 12.1 The chain

| # | stage | retention r | basis |
|---|---|---|---|
| 0 | ER correctness | **?** | UNMEASURED — §9 |
| 1 | write-time SHARED_ENTITY cap (24/entity, from K=8) | **?** | UNMEASURED — §4.1 |
| 2 | delta staleness | **time-varying** | UNMEASURED — §8 |
| 3 | L1 routing, beam ≥ 3 | **0.887** | MEASURED (ours) |
| 4 | leaf quantisation **with** rerank | ≈1.0 | PUBLISHED (bound, not recall) |
| 4′ | leaf quantisation **without** rerank (cost proposal) | **?** | UNVERIFIED — §7 |
| 5 | ACL ε-truncation | **?** | bound vacuous at hubs — §4.3 |
| 6 | read-time hub cap (400) + proposed L2 caps | **?** | UNMEASURED — §4.2, §4.5 |
| 7 | fusion (weighted RRF vs dense-only R@20) | **0.9452** | MEASURED (ours) |
| 8 | pack depth 60 | selection, **not** loss | §1.2 |
| 9 | answer stage | ≈0.51 | MEASURED (BEAM: 81.8% ev-recall → 41.7% judged) |

### 12.2 The floor, charging nothing for the unknowns (DERIVED)

```
beam ≥ 3 :  0.887 × 0.9452 = 0.8384   →  16.2% recall loss
beam = 1, 4 levels, additive       :  0.567 × 0.9452 = 0.5360  →  46.4% loss
beam = 1, 4 levels, multiplicative :  0.636 × 0.9452 = 0.6006  →  39.9% loss
```

**"No accuracy loss" is false by 16.2 points from two of our own measurements, before a single unmeasured
stage is charged, and by 40–46 points if the beam degrades.**

Multiply in a plausible band for the unmeasured stages — even a benign 0.9 each for hub caps, ε-truncation
and ER — and the chain reaches `0.8384 × 0.9³ = 0.611`. I am not asserting 0.9; **I am asserting that six
of the nine stages have no number at all**, and that a chain with six unmeasured multiplicative terms
cannot carry a "no loss" claim in either direction.

### 12.3 The counter-case — and it is strong (honest reviewing)

**PUBLISHED, and it cuts against me.** *ANN Search: Recall What Matters* (Dimitropoulos & Mamoulis,
arXiv:2606.04522) argues Recall@k "overstates the difficulty of the task" and proposes 1/Ratio@k instead:
at high intrinsic dimensionality "an ANN algorithm can return points geometrically as close as the true
neighbors but carrying different identifiers, causing Recall@k to degrade while 1/Ratio@k remains high."
Their measurements:

- Image classification: "Label Precision@100 **barely changes as Recall drops to 0.4**"; normalised
  precision stayed above **0.943** at a 60-point recall reduction (MNIST, Fashion-MNIST, CIFAR-10, SVHN).
- **RAG: across five datasets, "answer quality remained stable even as Recall dropped to 0.4"** — variance
  under 5% by BERTScore F1, semantic similarity and LLM grading.
- Cost of chasing recall: at T=0.95, k=100, satisfying Recall required **9.36× more distance computations**.

**PUBLISHED, second corroboration.** *Toward Optimal Search and Retrieval for RAG* (arXiv:2411.07396):
lowering ANN recall 1.0 → 0.7 moved gold-document recall only 0.387 → 0.361 (ASQA) and 0.278 → 0.245 (NQ).

```
transfer coefficient = (6.72% relative gold loss) / (30% relative ANN loss) = 0.224
our 16.2% compounded loss  →  16.2% × 0.224 ≈ 3.6% relative gold-recall loss
```

**So a fair reviewer must concede: the 16.2% may translate to ~3.6%, which is small.**

### 12.4 Why the counter-case is worse news, not better

Both counter-sources measure **substitutable-evidence** workloads: image labels, ASQA/NQ single-hop
Wikipedia QA. Their mechanism is explicit — *another equally-close point with a different id is just as
good*. That is exactly the regime CARTOGRAPH is **not** in:

- The product's question is *"which deploy caused this?"* The answer is **one node** (`v2.2.1v`,
  `PromoValidationError`). A geometrically-nearby-but-different-id node is a **wrong answer**, not an
  equivalent one. `1/Ratio@k` would score that failure as a success.
- **Our own BEAM per-ability table is the proof.** On identity/enumeration abilities the transfer runs the
  *opposite* way from arXiv:2411.07396:

  | ability | evidence recall@30 | judged | transfer |
  |---|---:|---:|---|
  | knowledge_update | **81.8%** | 41.7% | evidence present, answer wrong |
  | contradiction_resolution | **58.9%** | 16.7% | evidence present, answer wrong |
  | event_ordering | **3.0%** | 10.0% | **retrieval genuinely fails** |

- **And LIMIT closes the loop.** PUBLISHED (arXiv:2508.21038v2), verified directly: on **LIMIT-small — 46
  documents** — Gemini Embed scores **recall@2 = 1.3%, recall@20 = 8.1%**; Promptriever Llama3 8B gets
  recall@2 = 2.1%. On full LIMIT (50,000 docs) the best model reaches **recall@10 = 6.8%**. Critical-n
  polynomial confirmed as `y = −10.5322 + 4.0309d + 0.0520d² + 0.0037d³` (R²=0.999).

  **Our measured `event_ordering` evidence recall of 3.0% and LIMIT's 2.0–6.8% are the same number.** That
  is not a coincidence and it should be the chapter's most alarming sentence: for the query class the
  product actually issues, **we are already inside LIMIT's broken regime at 22,607 nodes.** The dense leg
  is not approaching its ceiling at 3e9; it is *already past it* for enumeration queries at 46 documents.

**Conclusion of §12.** The two published counter-results and the LIMIT result are all true and not in
conflict. They partition the workload:

- **Substitutable queries** (find me something about X): recall leak is nearly free; §12.3 applies; the
  16.2% probably costs ~3.6% of gold recall and roughly nothing downstream.
- **Identity / enumeration / supersession queries** (which one, all of them, in order, which superseded
  which): recall leak is nearly **total loss**, and the dense leg cannot represent the answer set at any
  corpus size.

**We have never measured which fraction of production traffic is in which class.** That single unmeasured
split — not any component's retention — is the real accuracy risk in this design.

---

## 13. What specifically breaks at 3×10⁹ that does not break at 10⁶–10⁸

1. **The pooled harness stops being an approximation and becomes a fiction.** At 22,607 nodes a pool from
   3 retrievers plausibly covers most of the relevant set. At 3e9 with 29M–140M relevant records per
   shared-base query, the pool covers `O(10⁻⁶)`. Recall-within-pool and recall are then unrelated
   quantities that happen to share a name.
2. **Every published ANN result we lean on is at D ≈ 96–128, not 768.** DiskANN's billion-scale ">95%
   recall@1" is on SIFT1B/SPACEV1B/DEEP1B (100–128 dims). Our own measurement says the metric bound prunes
   nothing at 768, 256, 128 *or* 64 — "the curse is in the intrinsic dimension" — so **dimension reduction
   does not buy back the pruning that makes those results work.** The extrapolation from 1e9@128 to
   3e9@768 is 3× in n and 6× in d, and only the first is in-distribution.
3. **ER exposure grows quadratically-ish while our evidence base stays at n=5.** §9.
4. **Hub degree grows with the corpus, so §4's cuts bite harder every year at fixed thresholds.** The 24 /
   400 constants were tuned at ~2,000 signals. At 3e9 the mean shared-entity degree is orders larger; the
   fraction of the graph that is *entirely invisible* to event traversal grows monotonically and nothing
   reports it.
5. **The delta window contains more absolute records at fixed rate**, so §8's oscillating recall covers a
   larger population per period.
6. **No peer-reviewed graph-ANN or filtered-ANN result exists above 1e9 at all.** Everything past that is
   extrapolation, ours included.

---

## 14. Is "no accuracy loss" defensible? — the direct answer

**No, in three distinct senses, and the third is the one that should change the design.**

1. **Factually false as stated.** −16.2% from two of our own measurements with every other stage charged
   at zero; −40 to −46% under a beam degradation the design explicitly invites. (§5, §6, §12.2)
2. **Currently unfalsifiable on our instruments.** The harness measures recall-within-pool (§2) and the
   coverage certificate is inverted under dependence (§3). Neither can detect the losses in question. A
   claim that cannot be measured by the system making it is not a claim.
3. **The wrong objective.** Depth 60 beats full context by 3 points (MEASURED), and arXiv:2411.07396
   measures an 8–10 point correctness *drop* from added material past a 5–10 document plateau. Driving
   recall loss to zero would make the product worse.

**What can honestly be claimed instead (PROPOSED wording):**

> "Retrieval retention against exact top-k is measured at R (report it, with the beam width and the
> quantisation configuration named). Answer-sufficiency@60 is measured at S on a pooled, independently
> judged panel. Coverage of the relevant population is reported as an **upper bound** (Chao) and never as
> a stop authorisation. Recall for records ingested since the last base publication is reported
> separately."

Four numbers, each measurable, none of them zero. That survives review. "No accuracy loss" does not.

---

## 15. Gates and kill criteria (ordered by cost-to-falsify, cheapest first)

| gate | question | cost | kills |
|---|---|---|---|
| **G-A2** | Feed `coverage()` three copies of one net. Does it return `unknown` or `recall≈1.0`? | **1 hour** | The coverage certificate, today |
| **G-A3** | Sweep `MAX_PER_ENTITY ∈ {24,96,384,∞}` × `ENTITY_HUB_MAX ∈ {400,4000,∞}` on the current corpus | **1 day** | The proposed fifth hub cap |
| **G-A1** | Add a non-competing pool-enlarging arm (exact scan over a 1% shard). Does measured recall move? | **2 days** | Every recall number we have published |
| **G-A7** | Classify a week of production queries as substitutable vs identity/enumeration | **2 days** | Decides whether §12.3 or §12.4 governs — **highest information per day in this document** |
| **G-A4** | Report beam width per query; assert `degraded` flag fires | **1 day** | Silent beam collapse |
| **G-A5** | Fused `nDCG@10` + evidence recall under B=7 without rerank | **2 days** | A $2,490/month decision |
| **G-A6** | Recall vs time-since-merge, gold drawn only from post-merge records | **3 days** | The single-number recall claim |
| **G-A8** | Inject false merges at known rate; measure conductance, degree tail **and** bits/edge | **4 days** | The bits/edge health monitor (predicted to move the *wrong* way) |
| **G-A0** | Batched exact top-k ground truth at the 1e7 checkpoint (§1.1 arithmetic) | **1 day compute** | The excuse for having no baseline |

**G-A2 is one hour and it currently fails.** Nothing else should be argued about until it is run.

---

## 16. Sources actually fetched (and what would not render)

**Verified by direct fetch:**
- arXiv:2508.21038v2 — LIMIT. Critical-n polynomial `y = −10.5322 + 4.0309d + 0.0520d² + 0.0037d³`
  (R²=0.999); LIMIT-small (46 docs) recall@2 1.3–3.0%, recall@20 4.6–12.8%; full LIMIT (50k) recall@10
  2.0–6.8% across Qwen3/Gemini/GritLM-7B/Promptriever-Llama3-8B/E5-Mistral-7B.
- arXiv:2606.04522 — *ANN Search: Recall What Matters*, Dimitropoulos & Mamoulis. RAG answer quality
  stable to Recall 0.4 (<5% variance, five datasets); Label Precision@100 >0.943 at 60-point recall drop;
  9.36× extra distance computations to satisfy Recall at T=0.95, k=100.
- arXiv:2411.07396 — *Toward Optimal Search and Retrieval for RAG*. ANN recall 1.0→0.7 ⇒ gold recall
  0.387→0.361 (ASQA), 0.278→0.245 (NQ); correctness 50.7%→40–43% under noise injection; plateau at 5–10 docs.
- arXiv:2105.09613 — FreshDiskANN. ">95% 5-recall@5", billion points, single workstation + SSD.
- arXiv:2410.14452 — SPFresh/LIRE. "high fluctuations of search latency and accuracy" for secondary-index
  + periodic rebuild; 1% DRAM, <10% cores vs global rebuild at billion scale, 1% daily update rate.
- arXiv:2405.12497 (RaBitQ) and arXiv:2409.09913 (Extended RaBitQ) — abstracts only; **no numeric recall
  tables obtainable** from abstract, README or author blog post. All three defer to the paper body.
- arXiv:2403.04871 — ACORN. "2–1,000× higher throughput at a fixed recall"; no per-selectivity recall
  numbers on the abstract page.
- Wikipedia, *Perfect hash function*: MPH space lower bound **log₂e ≈ 1.44 bits/key**; the article does
  **not** state non-member behaviour (relevant to L0's MPH, which returns an in-range ordinal for a key
  that was never in the base — a correctness hazard the L0 spec should address explicitly).

**Would not render / not obtainable:**
- Andersen–Chung–Lang FOCS 2006 — both the UCSD and Project Euclid PDFs returned binary/compressed
  streams. The `|ppr(v) − apr(v)| ≤ ε·d(v)` form used in §4.3 is standard but **UNVERIFIED by direct
  fetch**; verify against the original before publication.
- SPFresh SOSP PDF and MRL (arXiv:2205.13147) numeric tables — figures only in the HTML; MRL's
  dimension-by-dimension accuracy table is not in text form. The only extractable MRL number was
  "MRL-AC 76.30% at expected dimensionality ~37 vs a 512-d baseline".
- Embedding-drift primary sources — **none exist in the reachable literature.** Ten searches returned
  only SEO blog content. Recorded as a genuine gap in the field, not a gap in this review.

**In-repo (MEASURED), file:line:**
- `tools/bench_retrieval.py:28-29` — recall-within-pool.
- `brain/read/agentic/probe.py:236-246` — `_chapman` with `max(est, max(n1,n2))` floor.
- `brain/read/agentic/probe.py:322,336` — relevance floor + median-over-pairs.
- `brain/read/score.py:51-68` — relevance oracle is `kg.cosine_to(query_emb, nid)`.
- `brain/read/kg_worker.py:570-573` — graph net seeded from dense[:6] + lex[:4], with the comment
  claiming this fixes the independence assumption.
- `brain/read/kg_worker.py:130-132` — fusion weights 1.0 / 0.8 / 0.3.
- `brain/config.py:394` — `ER_EMBED_THRESHOLD = 0.88`.
- `brain/config.py:430-431` — `KG_SHARED_ENTITY_MAX_FANOUT = 40`, `KG_SHARED_ENTITY_MAX_PER_ENTITY = 24`.
- `brain/config.py:673` — `JURY_SCORE_FLOOR = 0.45`.
- `brain/config.py:1228` — `READ_EVENT_ENTITY_HUB_MAX = 400`.
- `brain/stage3_kg.py:157-175, 446, ~485-492` — `_hub_pairs` star topology and the `made >= cap` write loop.
