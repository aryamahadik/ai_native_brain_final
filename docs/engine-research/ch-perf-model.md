# Analytical performance modelling: from a 1e7-node measurement to a 3e9-node prediction

**Roofline tells you which resource a step is bound on; queueing theory tells you what a round trip to that
resource costs under contention; Little's Law converts one into the other; USL tells you when adding workers
stops helping; COST tells you when the whole exercise was pointless. Composed correctly, the four give a
latency equation with a handful of fittable constants whose *shape* is guaranteed by algorithm analysis, not
by curve-fitting three points and hoping.**

Scope note on method: WebSearch was exhausted this session; every number below is from a primary source
fetched by direct URL — the Roofline model (Williams, Waterman, Patterson, CACM'09), Little's Law and the
standard M/M/1 derivation (Wikipedia's transcriptions), Kingman's G/G/1 heavy-traffic approximation (1961, the
"VUT equation"), the Universal Scalability Law (Gunther, arXiv:0808.1431), "Scalability! But at what COST?"
(McSherry, Isard, Murray, HotOS'15 — the USENIX PDF 403'd; fetched from frankmcsherry.org instead), "Multi-Queue
SSD I/O Modeling & Its Implications for Data Structure Design" (Ransom, Lim, Mitzenmacher, Harvard,
arXiv:2507.06349, 2025), and BBHash (Limasset et al., SEA'17, arXiv:1702.03154) for the minimal-perfect-hash
constant used in §7. Numbers carried over from this session's own measurements (topology bits/edge, ACL push
counts, io_uring/libaio IOPS) are cited as such. Arithmetic combining a published constant with our own
measurement is marked **DERIVED**, arithmetic shown; anything not checked is marked **UNVERIFIED**.

---

## 1. Why a model, not a benchmark, is the deliverable at 3e9

You cannot rent a box and benchmark 2-3 billion nodes before deciding whether the architecture is sound — that
box is what you are trying to justify buying. The only honest route to a claim about 3e9 is: measure at a scale
you *can* run, know from complexity analysis which terms of the cost equation are provably independent of N and
which are not, and fit only the constants, never the exponent. A black-box power-law fit through a few points
spanning two-plus orders of magnitude cannot distinguish O(log N) from O(N^0.1) — both look flat over that
range, within measurement noise — and it has no mechanism to flag a regime change (working set stops fitting
RAM; a hub's degree crosses a bound an epsilon parameter assumed). A model with one term per pipeline stage,
each backed by a theorem about its own asymptotics, does not have that failure mode: the shape is fixed by the
theorem, only the constants are fit. §7 is the deliverable; §§2-6 establish the physics each term rests on.

## 2. Roofline: which resource each layer is bound on

Williams, Waterman and Patterson's formula: **attainable performance = min(π, β·I)**, π = peak compute, β =
peak memory bandwidth, I = *operational intensity* = ops per byte of memory traffic (I = W/Q). The **ridge
point**, I = π/β, is the intensity below which a kernel is bandwidth-bound no matter how much compute is added.

CARTOGRAPH's layers sit on opposite sides of that ridge. **L1 routing** (a beam of int8-centroid dot products,
resident and reused within a level) has comparatively high operational intensity — roughly compute-bound, a
cost set by beam width and dimensionality, not N. **L2 local push** (ACL over the resident CSR) is a pointer
chase — one comparison per handful of bytes dereferenced from an unpredictable location — operational intensity
far below any measured ridge point, so it is memory-latency-bound on a single query's dependent chain and
memory-bandwidth-bound in aggregate. (Parallelism consequences — work-stealing, NUMA placement — belong to a
separate chapter and are not re-derived here.) **L0/L3 payload confirmation** off NVMe is neither: it is bound
by the storage device's own service-time function, which §3 models. Treating "the graph" as one roofline number
would average these away — exactly the mistake that makes fitting the whole pipeline as a single curve unsafe.

## 3. Queueing models for the SSD round trip

A single in-flight request is well described by **M/M/1**: arrival rate λ, service rate μ, ρ = λ/μ. Mean time in
system **W = 1/(μ−λ)**; mean queue wait Wq = ρ/(μ−λ). Both blow up as ρ→1 (the denominator → 0) — the formal
statement that a device pushed past its saturation IOPS has unbounded queueing delay, not just an empirical
observation. M/M/1 assumes exponential service times, which real NVMe is not; **Kingman's** G/G/1 heavy-traffic
approximation (1961, the "VUT equation") is the standard fix:

**E(Wq) ≈ (ρ/(1−ρ)) · ((c_a² + c_s²)/2) · τ**

— Utilization × Variability × mean service Time. It states explicitly why variance matters *independent* of
load: at fixed ρ, higher variance in arrival or service times inflates delay proportionally, which a plain
average-IOPS provisioning model misses entirely.

Real NVMe breaks the constant-μ assumption a second way: **service time is itself a function of concurrency**.
Ransom, Lim and Mitzenmacher's 2025 MQSSD model (measured on a Samsung 990 PRO and two other drives, PCIe
3.0-5.0) fits setup/transfer costs as functions of thread count k rather than constants, and report directly:
setup cost for **writes drops ~30×** and for **reads ~700×** from k=1 to k=128; the random-vs-sequential
throughput penalty falls from **38-57× (writes) / 18-23× (reads) at k=1 to 5.0-7.8× / 1.3-1.5× at k=128**. Their
conclusion — concurrency, not per-request tuning, is the lever — is the device-side restatement of what Little's
Law says from the queueing side (§4).

**DERIVED, this session's own io_uring numbers against Little's Law (W = L/λ):** at QD1 (sync), λ ≈ 10,000 IOPS
⟹ W = 100 µs, consistent with this project's separately recorded "~150 µs at moderate QD." At QD128, λ ≈
1.5×10⁶ IOPS ⟹ W = 128/1.5×10⁶ ≈ **85.3 µs** — mean latency did *not* rise with a 128× increase in outstanding
requests; it stayed roughly flat while throughput rose ~150×. Constant-μ M/M/1 cannot produce that; it can only
trade latency for throughput along one fixed-μ curve. What happened is exactly MQSSD's prediction — effective
service rate rises with concurrency, up to the device's internal (channel/die) parallelism — so this session's
own benchmark and the published model corroborate each other from two independent directions. Engineering
consequence: provision with Kingman + a concurrency-dependent τ, and treat plain M/M/1 as a conservative lower
bound valid only in the low-QD, latency-bound regime a single query lives in before batching kicks in (§4).

## 4. Little's Law applied to the beam

Little's Law — **L = λW**, provably true for any stationary, ergodic system regardless of arrival or service
distribution — read in reverse tells you the concurrency a design must *supply* to reach a target throughput at
a known latency: how many outstanding SSD requests does one query generate, and how many concurrent queries
does the serving system need before the device queue is saturated rather than idling between dependent hops?

CARTOGRAPH's beam issues 4 sequential *levels* of confirmation, each dependent on the last — the serial critical
path, not parallelizable away. **Within** a level, the M active beam paths (this session's own measurement:
recall recovers to flat-level parity at beam M ≥ 3 with boundary replication) are independent; if F candidate
children per path are examined before commit, one level generates up to M×F concurrent outstanding requests.

**DERIVED — queries needed to saturate the device (Q\*):** with saturation queue depth QD_sat (128, this
session), **Q\* = QD_sat / (M·F)**. At M=3 and an illustrative F of 2-4, Q\* ≈ 128/6 to 128/12 ≈ **11 to 21
concurrent in-flight queries**. Below roughly a dozen, the system is latency-bound (§3's QD1 regime, ~400 µs of
pure SSD-bound critical path across 4 levels if none were RAM-resident) and adding beam width matters more than
queue depth; above it, the system is throughput-bound and Kingman's ρ/(1−ρ) starts to matter, its severity set
by §3's concurrency-dependent service time. This is the fittable artifact: QD_sat and F are measured per
device/design, M is already pinned by an independent recall measurement — deliberately not a single latency
number, since the correct regime depends on an operational fact (concurrent load), not an architectural one.

## 5. The COST discipline

McSherry, Isard, Murray (HotOS'15) proposed **COST** — the Configuration that Outperforms a Single Thread —
because distributed graph systems reported scale-up curves without ever stating what a competent single machine
did on the same input. Their PageRank measurement on twitter_rv: single-threaded laptop **300 s**; at 128 cores,
Spark **857 s**, Giraph **596 s**, GraphX **419 s**; only GraphLab (**249 s**) beat the laptop, and none did so
consistently across their workloads — "with 128× as many cores, none of the scalable systems consistently
out-perform a single thread at PageRank." On label propagation, their own single-threaded code went 153 s → 15 s
(union-find) → 8.0-8.7 s (adding Hilbert-curve ordering) — 17-19× from algorithm and layout alone, on the same
machine, beating most of the 128-core systems by adding zero hardware.

The discipline for CARTOGRAPH: a claim about 3×10⁹ nodes on one 8-core box only means something checked against
the best published single-machine numbers at feasible sizes — DiskANN (1×10⁹ points, 64 GB, <3 ms, 95%+
recall@1) and SPANN (~90% recall, ~1 ms, 32 GB) — not against a cluster nobody would run for this workload. This
session's own ACL-push measurement is a COST-style result in miniature: push count flat at ~29,411 (≈4.4% of
the 1/(αε) bound) across an 11× growth in N, projecting ~81,000 nodes touched (0.0027% of the corpus) at 3×10⁹.
A system whose absolute per-query cost does not grow with N beats, by construction, any system whose cost is
proportional to N — McSherry's point turned into an algorithmic guarantee rather than an engineering accident.
§7 leans on this directly.

## 6. Universal Scalability Law: when adding workers stops helping

Gunther's USL (arXiv:0808.1431): **C(N) = N / (1 + α(N−1) + βN(N−1))**. α is **contention** — serialized waiting
for a shared resource, Amdahl's term (β=0 recovers Amdahl exactly, C(N)=N/(1+α(N−1)), ceiling 1/α, never
declining). β is **coherency** — the cost of keeping distributed state consistent, point-to-point, as N grows —
and it is what Amdahl cannot express: with β>0, throughput **peaks and retrogrades**, actually falling at high
N, at **N_max = √((1−α)/β)**.

Mapped onto L4's namespace-per-tenant sharding: α is whatever is genuinely shared even under partitioning
(principally NVMe-controller contention, since every tenant's I/O eventually hits the same physical device); β
is any cross-shard coordination cost. The L4 design (immutable base + one delta level, one ranged GET per
tenant CSR, no shared mutable index across tenants) is a bet that β can be engineered to ≈0. **Illustrative,
not measured this session** — a mere β=0.0005 with α=0.02 already gives N_max = √(0.98/0.0005) ≈ **44 workers**
before retrograde onset, showing a coherency cost too small to notice in a two-machine test can dominate at
fleet scale, hence the argument for β≈0 by construction rather than by hoping a small measured β stays small. A
sharper failure mode: USL assumes symmetric contention across all N units, so a single **hot tenant** has its
own, locally larger α and can be past its own N_max while the fleet-average curve still looks healthy — fitting
USL per shard, not once for the fleet, is the correct (**PROPOSED**, unvalidated here) discipline.

## 7. The unified model — what to fit, at what scale

**T(N) = T_L1(M, b, d) + T_L2(1/αε, β_RAM) + T_L3(Kingman[k]) · [N > N\*] + T_synth**

- **T_L1** — beam M, branching b, pyramid depth d — a small constant independent of N inside the design's fixed
  4-level range.
- **T_L2** — the ACL push — has bytes-touched bounded by O(1/(αε)), independent of n and m (Andersen-Chung-Lang's
  own bound), confirmed flat over an 11× range this session. Its *latency* is conditional on RAM-residence
  (§2): a fast, N-independent constant only while N ≤ N\*, and ~1000× worse (100 ns → 100 µs, this project's
  prior figure) the instant it is not.
- **T_L3** — evidence-pack/leaf-posting reads off NVMe — governed by Kingman with concurrency-dependent service
  time (§3), a function of *operational concurrency* (§4's Q\*), not of N: reads per query are bounded by pack
  depth (~60), a design constant.
- **T_synth** — the bounded evidence pack — out of scope here, and N-independent by construction.

Every term is either flat in N or has a single, computable crossover. The one term that genuinely scales with N
is not latency — it is **memory footprint**, linear by construction and known in advance rather than discovered.

**DERIVED — the memory crossover N\*, the number that actually gates 3e9.** This session's own numbers: 13.60
bits/edge (best vertex ordering, Elias-Fano offsets) = 1.70 bytes/edge; average out-degree 2.76 → 2.76×1.70 =
**4.69 bytes/node** for topology. BBHash (Limasset et al., SEA'17) reports **3.7 bits/element at 10¹⁰ keys**,
built in <7 min on 8 threads with 5 GB RAM — both bit cost and build cost fit this project's commodity box —
giving 3.7/8 = **0.46 bytes/node**. Total **5.15 bytes/node**. Solving R = N\*·5.15 + C (C ≈ 1.8 GB fixed
centroid budget already on record) for N\* at the stated RAM range:

| RAM budget | N\* |
|---|---|
| 24 GB (low end) | (24×10⁹ − 1.8×10⁹)/5.15 ≈ **4.31×10⁹** |
| 64 GB (high end) | (64×10⁹ − 1.8×10⁹)/5.15 ≈ **12.07×10⁹** |

At 3×10⁹ nodes and the 24 GB floor, the design sits at 3/4.31 ≈ **70% of resident capacity** — real but not
enormous margin; at 64 GB the ceiling is ~4× the target. (Cross-check: 3×10⁹ × 5.15 bytes ≈ 15.46 GB of the
~26 GB topology budget already on record, leaving ~8.7 GB for leaf-posting caches and scratch — derived
independently here, not read off the stated total, so the agreement is a real consistency check.)

**Why this beats a black-box fit for a 300× extrapolation (1e7 → 3e9):** a curve through measurements at 10⁴-10⁶
nodes cannot distinguish flat from N^0.1 — the residuals are smaller than measurement noise — and cannot flag
N\*, the point where T_L2's *true* shape discontinuously changes. This model does not guess the shape: ACL's
bound proves T_L2's byte count is flat, roofline proves what happens either side of N\*, and BBHash plus this
session's gap-coding measurement produce N\* from five constants, not a trend line. **What still needs doing,
honestly:** this session's calibration points are a 22,607-node/111,047-edge graph (31-70 ms shipped retrieval)
and an ACL comparison across an 11× range at an unstated base N — neither is the 10⁷-node checkpoint this
chapter's brief assumes. The correct next step is exactly that checkpoint: refit T_L1's constant, T_L3's
Kingman parameters (τ(k), c_s²(k)) via an MQSSD-style device curve, and confirm αε holds inside its assumed
hub-cap regime, all at 10⁷ nodes, before trusting the 3×10⁹ number this formula produces on paper.

## 8. What breaks at 3e9 specifically

1. **The crossover is a cliff, not a slope** — 10% over the RAM budget is not 10% slower, it is the full ~1000×
   jump; provision to the low end of the table above, not the mean.
2. **Kingman is a mean, not a tail**, and its steady-state assumption is the first thing multi-tenant load
   violates — bursty, correlated arrivals (a dashboard-refresh storm across shards) will make mean-wait formulas
   under-predict p99/p999; a batch-arrival model or direct simulation is needed for a tail guarantee.
3. **QD-driven latency hiding has a physical ceiling** — §3's flat-latency result holds only up to the device's
   actual internal (channel/die) parallelism; past that, Kingman's ρ/(1−ρ) blow-up is real again.
4. **USL's homogeneity assumption breaks under one hot tenant or hub before the fleet average notices** — the
   aggregate curve can look linear while that shard is already past its own local N_max.
5. **A drifting degree distribution silently changes T_L2's constants** — ACL's bound is confirmed flat *for
   this data's hub structure*; a delta layer growing a new mega-hub raises the effective ε needed, showing up
   as push counts creeping up, not a step change — a monitoring requirement, not a one-time proof.

This chapter models *latency*, not *recall*; the LIMIT paper's dimensionality cliff (1,709,799 documents at
d=768 for a flat single-vector index) is an orthogonal, correctness-side constraint the hierarchical/hybrid
design sidesteps architecturally — not something this performance model addresses or needs to.

---

## Design rules this chapter derives

1. **Model each stage on its own roofline placement** (compute-ish L1, bandwidth/latency-bound L2,
   device-queueing-bound L3) — averaging into one number is what makes fitting the whole pipeline unsafe.
2. **Use Kingman with a concurrency-dependent service time, not vanilla M/M/1**, past the single-query regime —
   this session's own Little's-Law arithmetic on measured IOPS shows constant-μ M/M/1 cannot explain the data.
3. **Q\* = QD_sat/(M·F)** answers "how many concurrent queries before the device saturates" — below it, latency-
   bound and beam width dominates; above it, throughput-bound and queue depth dominates.
4. **Check every "handles 3e9 nodes" claim against the COST bar** — DiskANN, SPANN at feasible scale — not a
   hypothetical cluster; an N-independent per-query cost (this session's flat ACL push count) is a COST win by
   construction, not benchmark luck.
5. **Design for β≈0 by construction (shared-nothing tenancy)** rather than measuring a small β and hoping —
   N_max = √((1−α)/β) shows even a barely-measurable coherency tax caps scale-out hard.
6. **N\* = (RAM − centroid budget)/bytes-per-node is the number that gates 3e9**, not a latency curve — DERIVED
   here at ≈4.31×10⁹ (24 GB) to ≈12.07×10⁹ (64 GB) from this session's own compression measurement plus BBHash's
   published constant. Provision to this, and re-run the full fit at a genuine 10⁷-node checkpoint before
   trusting the 3×10⁹ extrapolation in production.
