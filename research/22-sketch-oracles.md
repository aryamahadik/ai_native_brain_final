# 22 — Sketches as O(1) Relevance Oracles: the "answer without traversing" bet

> **Output path note.** The assigned path was literally `undefined/22-sketch-oracles.md` — the
> orchestrator's directory variable was unset. Written to `research/22-sketch-oracles.md`.
>
> **Method note.** 8 distinct web searches were run; the session's global WebSearch budget
> (200/200) was exhausted by prior work mid-task. Compensated by fetching and reading the
> **primary PDFs directly** (Cohen ADS, HyperANF, HubPPR, VLDB'20 2-hop labelling, Sarkar–Gordon,
> Cormode–Muthukrishnan). Every number below is transcribed from a paper I actually read; items I
> could not verify at source are marked **[low-confidence]**. Note the WebFetch summariser
> hallucinated on three of these PDFs (it glossed HIP as "Hypothesis Intersection Probability" — it
> is *Historic Inverse Probability* — and claimed 10 KB/node for HyperANF, contradicting the paper's
> own workstation claim). Do not trust PDF summarisation for numbers.

---

## 1. The verdict up front

**The bet fails, and it fails on arithmetic, not engineering.** There is no per-node sketch that
answers "how relevant is `v` to seed set `S`" in O(1) at 3×10⁹ nodes inside 24–64 GB without losing
the accuracy that motivates the whole exercise. Every rigorous sketch in the literature costs
**Θ(k · polylog n) bytes per node** with error decaying as **1/√k**, and at n = 3×10⁹ the polylog
term is 21.8 (natural log), not a constant you can wave away.

But the bet is *approximately right in a different shape*, and that shape is reachable: sketch the
**topic/summary layer** (~10⁶ nodes), not the base graph, and use per-node sketches as **one-sided
rejection filters over an ANN-generated candidate set** rather than as rankers over all nodes.
That configuration is the only one in this analysis where the numbers close — and we are already
most of the way to it.

## 2. The budget, stated once

Reserve 48 GB of a 64 GB box for the oracle (leaving adjacency, embeddings, OS, model):

```
48 × 10⁹ bytes ÷ 3 × 10⁹ nodes  =  16 bytes/node.   ← hard ceiling
```

Push everything to NVMe and the ceiling rises to ~1–2 TB (≈340–680 B/node) — but then each probe is
a random 4 KB page read (~80 µs) and a **full scan is 1–2 TB of I/O ≈ 250–500 s at 4 GB/s**. This is
the structural point the bet misses: *a sketch you must scan across 3×10⁹ nodes is a table scan, not
an oracle.* O(1) per node only produces a millisecond query if something else already told you
**which** ~10³ nodes to probe. Sketches do not remove the need for candidate generation; they only
remove expansion *after* it.

## 3. Family-by-family, with the arithmetic

### 3.1 All-Distances Sketches (Cohen, PODS'14, arXiv:1306.3284) — the most rigorous, the most expensive

Verified from the paper: bottom-k ADS expected size is **k + k(H_n − H_k) ≈ k(1 + ln n − ln k)**
entries (Lemma 2.2); k-partition is k·ln(n/k). Basic estimator CV first-order term **1/√(k−2)**;
the new **HIP estimators** give **CV ≤ 1/√(2(k−1))** — a factor-2 variance reduction, essentially
optimal against an asymptotic lower bound of 1/√(2k). Sketches for all nodes compute in *nearly
linear* time. Entry ≈ node id (4 B) + distance (1 B) = 5 B.

At n = 3×10⁹ (ln n = 21.82):

| k | HIP CV | entries/node | bytes/node | **total** |
|---|---|---|---|---|
| 1 | undefined | 21.8 | 109 | **327 GB** |
| 3 | 50.0% | 65 | 327 | **981 GB** |
| 20 | 16.2% | 396 | 1 982 | **5.9 TB** |
| 50 | 10.1% | 545+ | ~4 950 | **~15 TB** |

At the 16 B/node ceiling you cannot afford **k = 1**. To reach a respectable 10% CV you are ~300×
over budget. ADS is O(k log n) per node — it is *not* an O(1) structure and never claimed to be.

### 3.2 HyperANF / HyperLogLog (Boldi–Rosa–Vigna, WWW'11, arXiv:1011.5599)

Verified: each counter is m = 2^b registers of ⌈log log n⌉ bits; space
**(1+o(1))·m·log log(n/m) bits**, i.e. **O(n log log n)** total; relative standard deviation
**≤ β_m/√m ≤ 1.06/√m**; the paper assumes **m ≥ 64**. Union = **register-wise max**. Broadword
maximisation gives a w/k ≈ 13 speedup (~6× end-to-end; 90% of runtime is in maximisation).
Reported: HADI needed 90 machines and half an hour for a 2-billion-link Kronecker graph; HyperANF
does it in **under 15 minutes on a laptop**, with billion-node runs on a **128 GB workstation**.

At n = 3×10⁹, log₂(3×10⁹) = 31.5 → register width 5 bits:

| m | RSD | bytes/node | total |
|---|---|---|---|
| 64 (validity floor) | **13.2%** | 40 | **120 GB** |
| 256 (their web default, b=8) | 6.6% | 160 | **480 GB** |
| 25 (what 16 B buys) | 21.2% | 16 | 48 GB — **below the m≥64 floor** |

**120 GB is the cheapest valid configuration — 2.5× over budget.** And there is a deeper problem:
HyperANF estimates **|B(v,t)|**, the *cardinality* of the ball around v. It cannot tell you whether
a given seed is in that ball. **It is a census, not a relevance oracle.** Treating it as one is a
category error.

### 3.3 Random projection of the PPR matrix (Sarkar & Gordon, CMU/NIPS-W'09)

The most theoretically attractive result: because PPR in an **undirected** graph is
`v_i(j)/d(j) = α·L_α^{-1}(i,j)` and `L_α^{-1}` is PSD, every PPR entry is a **dot product** between
position vectors `χ_i = L_α^{-1/2}e_i`. Johnson–Lindenstrauss then compresses χ to
**O(log n / ε²) dimensions per node**, recovering PPR by dot product — a genuine O(1) oracle in form.

Two disqualifiers. **(a) Undirected only** — the paper states A is symmetric and uses random-walk
reversibility. Our KG is directed and typed (`causes`, `fixes`, `part_of`), and directionality is
load-bearing for causal retrieval. **(b) The ε² denominator.** With c·ln n/ε², ln n = 21.82:

| ε | dims | bytes/node (fp32 / int8) | total (int8) |
|---|---|---|---|
| 0.5 | 87 | 348 / 87 | **261 GB** |
| 0.1 | 2 182 | 8 728 / 2 182 | **6.5 TB** |
| — | 16 (the budget) | 16 | 48 GB → **ε = 1.17, i.e. 117% error** |

Build also requires solving O(log n/ε²) Laplacian systems — a multi-day distributed job at 3×10⁹.

### 3.4 HubPPR (Wang et al., PVLDB 10(3), 2016) — the empirical refutation

This is the state of the art in *indexed* PPR, and its measured numbers settle the argument.
Hardware: Xeon 2.4 GHz, **256 GB RAM**. Index sized at **5× the graph**, α = 0.2, ε = 0.5, δ = 1/n.

| dataset | n | m | index | preprocessing | query |
|---|---|---|---|---|---|
| UKWeb | 105.9 M | 3.7 B | **77.0 GB** | 62.7 K s (17.4 h) | **3.3 K ms** |
| Twitter | 41.7 M | 1.5 B | 29.8 GB | 41.1 K s | 3.3 K ms |
| Orkut | 3.1 M | 117.2 M | 4.7 GB | 6.5 K s | 30.8 ms |
| LJ | 4.8 M | 69.0 M | 1.5 GB | 1.9 K s | 9.1 ms |

At **105.9 M nodes — 28× smaller than our target — the best indexed PPR needs 77 GB and takes 3.3
seconds per query.** Naive extrapolation to 3×10⁹ gives a ~2.2 TB index and no improvement in
latency. Also note the index covers *selected hub nodes*, not all nodes, so it is not per-node O(1)
by construction. (For comparison, BEAR-Approx's index was **400× the graph** on DBLP with >24 h
preprocessing.) HubPPR's §5.5 "Elastic Adjustment" *does* allow the index to be grown/shrunk
incrementally — but that is index *resizing*, not maintenance under edge insertion.

### 3.5 Sketch-based reachability / 2-hop labelling (Peng et al., PVLDB 13(6), 2020)

The honest existence proof that O(1) graph oracles are real. Hardware: 20× Xeon 2.3 GHz,
**768 GB RAM**.

| dataset | \|V\| | \|E\| | P2H+ index | index time | query |
|---|---|---|---|---|---|
| Friendster | 68 M | 2.5 B | **117 GB** | 93 K s (25.8 h) | **0.34–0.48 µs** |
| Twitter(MPI) | 52 M | 2.0 B | 71 GB | 79 K s | 0.27–0.41 µs |
| Freebase | 14.4 M | 106 M | 94 GB | 54 K s | 241–729 µs |

**Sub-microsecond queries — genuinely O(1).** Cost: ~1.7 KB/node (117 GB ÷ 68 M), a 26-hour build,
and 768 GB of RAM. At 3×10⁹ that is ~5 TB. Theory agrees it will not get cheaper: optimal 2-hop
label size is O(n·m^{1/2}) and minimum-size 2-hop labelling is NP-hard. And it answers **binary
reachability**, not weighted relevance.

### 3.6 The theoretical floor (Thorup–Zwick)

(2k−1)-approximate distance oracles: **O(k·n^{1+1/k}) space, O(k) query**. Under the Erdős girth
conjecture, **Ω(n^{1+1/k})** space is necessary for stretch < 2k+1; for **stretch 3 the Ω(n²) bound
is unconditional**. Letting k → ∞ still leaves Ω(n). So: no sub-linear-in-n oracle exists at any
stretch. Our 16 B/node *is* Θ(n) with a tiny constant — we are already at the theoretical floor, and
it is the floor's **constant** that defeats us, which means no cleverness recovers it.

### 3.7 Count-Min / CountSketch (Cormode–Muthukrishnan)

Verified: width **w = ⌈e/ε⌉**, depth **d = ⌈ln(1/δ)⌉**, space *wd* words, update O(d),
point query `â_i = min_j count[j,h_j(i)]` with error **≤ ε‖a‖₁** w.p. 1−δ. Fully **linear /
turnstile** — supports negative updates and merges by addition.

This is the *only* family that composes over an arbitrary **weighted** seed set. But the error is
relative to ‖a‖₁, and a PPR vector has ‖a‖₁ = 1 while per-node mass at 3×10⁹ is ~1/n = 3.3×10⁻¹⁰.
Resolving that needs ε ≈ 10⁻¹⁰ → w = ⌈e/ε⌉ ≈ 2.7×10¹⁰ counters **per row**. **The L1 error floor is
~10³× the signal.** Count-Min cannot see the PPR tail at billion scale. Fundamental, not tunable.

### 3.8 node2vec / DeepWalk as implicit distance oracles

No approximation guarantee of any kind — the dot product approximates a co-occurrence statistic, not
a metric, and there is no principled seed-set composition (averaging seed vectors is folklore).
Documented failure modes **[moderate confidence, secondary sources]**: random-walk methods are biased
toward low powers of the adjacency matrix (short walks); in scale-free graphs mean shortest-path
grows logarithmically so distance stays a *local* feature; large inter-community distances blur
boundaries. 128-d fp32 = 512 B/node → **1.5 TB**. Product-quantised to 16 B/node it fits — and that
is precisely what our hnswlib leg already is, giving semantic similarity that must still be
*searched*, not *looked up*.

## 4. Two questions the literature answers cleanly

**Which sketches compose over a SEED SET?** A real taxonomy, and it is the most useful output here:

| family | composition | semantics | deletion |
|---|---|---|---|
| Count-Min / CountSketch / JL | **arbitrary weighted linear combination** | `sk(Σwᵢsᵢ) = Σwᵢ·sk(sᵢ)` | **yes** (turnstile) |
| MinHash / bottom-k / k-partition | **union only** (k smallest ranks of the union), O(k·\|S\|) | Jaccard, \|N_d(S)\| | no |
| HyperLogLog | **union only** (register-wise max) | \|N_d(S)\| | no |
| ADS | union of *coordinated* MinHash sketches | neighbourhood cardinality & similarity — **not** PPR(S→v) | no |
| 2-hop labels | \|S\| independent O(1) lookups | binary reachability | rebuild |
| node2vec | none principled | — | — |

Cohen's **coordination** requirement (all sketches share one permutation) is what makes cross-node
similarity estimable at all — it is not an implementation detail and it constrains any sharded build.

**Can sketches be maintained under edge insertion?** Locally, yes; usefully, **no**. Bottom-k, MinHash
and HLL are monotone and mergeable, so absorbing one element is O(1). But a *k-hop neighbourhood*
sketch is not local: inserting `(u,v)` changes `B(x,r)` for **every x that reaches u within r−1
hops**. At our measured density (111 K edges / 22.6 K nodes ≈ 4.9 avg degree) a 4-hop in-neighbourhood
is already ~4.9⁴ ≈ 576 nodes and 8-hop ~3.3×10⁵ — and through any hub it is a constant fraction of
the graph. **One edge insert dirties 10⁵–10⁸ sketches.** Deletions are strictly worse: max and min are
not invertible, so HLL and bottom-k cannot decrement at all. For our streaming write path
(`run_incremental`, continuous scrape ingest) this means a **rebuild cadence, not incremental
maintenance**.

## 5. What specifically breaks at 3×10⁹

1. **The log stops being a constant.** ln(3×10⁹) = 21.8 vs ln(22.6 K) = 10.0 — every O(k log n)
   sketch *doubles per node* on top of the 133 000× node growth.
2. **32-bit node IDs run out.** 3×10⁹ is 70% of 2³². Any growth forces 8-byte IDs, inflating every
   ADS entry, adjacency list and posting list by ~60%.
3. **PPR mass falls below every affordable ε.** 1/n = 3.3×10⁻¹⁰ (§3.7).
4. **The oracle's O(1) becomes an O(1) *disk IOP*.** 16 B/node × 3×10⁹ = 48 GB does not co-reside
   with adjacency + embeddings in 64 GB, so probes hit NVMe at ~80 µs. 10³ probes = 80 ms; 10⁶
   probes = 80 s. This single number decides feasibility more than any error bound.
5. **Build hardware.** HyperANF: 128 GB workstation. HubPPR: 256 GB, 17.4 h at 105.9 M. P2H+: 768 GB,
   25.8 h at 68 M. All are 1–2 orders above an 8-core/24–64 GB box.
6. **Our existing dense leg doesn't fit either.** EmbeddingGemma 768-d fp32 = 3 072 B/node → **9.2 TB**
   at 3×10⁹. PQ to 32–64 B/node gives 96–192 GB — still NVMe. The sketch question is downstream of
   this larger one.

## 6. The configuration where the numbers actually close

Sketch the **topic layer**, not the base graph. Our §1 two-layer design already produces it; at
3×10⁹ base nodes assume ~10⁶ topics (ln 10⁶ = 13.8):

```
bottom-k ADS, k = 50, over 10⁶ topics
  entries/node = 50 × (1 + 13.8 − 3.9) ≈ 545
  bytes/node   = 545 × 5 = 2 725
  TOTAL        = 2.7 GB          ← fits in RAM, comfortably
  HIP CV       = 1/√(2×49) = 10.1%
```

**2.7 GB for a rigorous 10%-CV, seed-set-composable relevance oracle over topics.** Then run bounded
Andersen–Chung–Lang local push *inside* the selected topics — and note ACL push is **O(1/(αε)),
independent of n**, so the base-layer traversal never grows with the graph. That undermines the
bet's own premise: traversal was never the thing that scales badly; **candidate generation** is, and
sketches do not fix that either. Our ANN + BM25 + RRF fusion (measured nDCG@10 0.846 @ 31 ms) is the
right instrument for that half, and it is already built.

## 7. Recommendation ranking

- **ADOPT** — bottom-k ADS (k = 50) over the topic layer: 2.7 GB, 10.1% CV, composes by union of
  coordinated sketches. The one place the theory and the budget agree.
- **ADOPT** — keep ACL local push for base expansion; O(1/αε) is n-independent and already correct.
- **ADAPT** — a 16 B/node *rejection* sketch (coordinated bottom-1 MinHash + a 5-bit HLL byte) applied
  **only to the ~10³ ANN candidates**, as a one-sided "certainly not in S's r-ball" filter. 48 GB
  mmap'd; probed 10³ times/query, never scanned. It prunes; it must not rank.
- **INVESTIGATE** — 2-hop labelling on the topic layer for exact reachability pruning (0.34 µs proven
  at 68 M/2.5 B; ~1.7 KB/node is affordable at 10⁶ topics = 1.7 GB).
- **REJECT** — HubPPR-style precomputed PPR (77 GB and 3.3 s at 105.9 M).
- **REJECT** — Count-Min for PPR values (ε‖a‖₁ floor ~10³× the signal).
- **REJECT** — full-graph ADS or HyperANF (327 GB – 18 TB; and HLL answers the wrong question).
- **REJECT** — node2vec/DeepWalk as a distance oracle (no guarantee; our dense leg is better calibrated).

## Sources

- Cohen, *All-Distances Sketches, Revisited: HIP Estimators for Massive Graphs Analysis* — arXiv:1306.3284 (read: §1–3, Lemma 2.2)
- Boldi, Rosa, Vigna, *HyperANF* — arXiv:1011.5599 (read: §3.1–3.4, Theorem 1)
- Wang, Tang, Xiao, Yang, Li, *HubPPR* — PVLDB 10(3) 205–216, `vldb.org/pvldb/vol10/p205-wang.pdf` (read: §7, Tables 2–4)
- Peng et al., *Answering Billion-Scale Label-Constrained Reachability Queries within Microsecond* — PVLDB 13(6) 812, `vldb.org/pvldb/vol13/p812-peng.pdf` (read: Tables 3–5)
- Sarkar & Gordon, *Random Walks with Random Projections* — `snap.stanford.edu/nipsgraphs2009/papers/sarkar-paper.pdf` (read: §1–3)
- Cormode & Muthukrishnan, *An Improved Data Stream Summary: The Count-Min Sketch* — `dimacs.rutgers.edu/~graham/pubs/papers/cm-full.pdf` (read: §2–4)
- Thorup & Zwick, *Approximate Distance Oracles* — `graal.ens-lyon.fr/~abenoit/reso05/papier/thorup-zwick.pdf` (search-surfaced; girth-conjecture bound **[moderate confidence]**)
