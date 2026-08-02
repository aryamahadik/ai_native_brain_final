# Personalized PageRank / random walks / local clustering at billion scale

**Scope:** seed-driven relevance over 10⁹-node graphs in milliseconds, on 8-core / 24–64 GB / NVMe.
**Bottom line up front:** the ACL local-push cost bound is **O(1/(α·r_max)) — completely independent of n**
(Andersen, Chung & Lang, *Local Graph Partitioning using PageRank Vectors*, FOCS 2006, pp. 475–486; bound
restated in the [TKDE 2024 survey](https://arxiv.org/abs/2403.05198) §IV). So going from 10⁵ to 3×10⁹ does **not**
make the algorithm slower. It makes *fetching the adjacency lists* slower. **Our problem is a storage
access-path problem wearing an algorithms costume** — the same shape as [[project_kg_write_path_scale]]
(≈90% of projected 500k-row cost was DB access-path pathology, not model inference).

---

## 1. The honest state of the published evidence

The most important thing to say first: **no PPR paper with accuracy guarantees that I could find reports
wall-clock at 10⁹ nodes.** The PPR literature's "large" graph is Twitter at **41.7 M nodes / 1.47 B edges**
(SpeedPPR Table 1) and Friendster at **65.6 M / 1.8 B** (FIRM). That is 40–70× short of our node target.

Billion-*node* evidence exists only in the random-walk **systems** literature, which drops the ε-guarantee:
GraphWalker runs on **CrawlWeb = 3.5 B vertices / 128 B edges (540 GB CSR)**
([USENIX ATC '20](https://www.usenix.org/system/files/atc20-wang-rui.pdf), Table 1). Anyone quoting a
"billion-scale PPR" number is almost certainly quoting one of these two literatures and eliding which.

| System | Graph | Result | Hardware |
|---|---|---|---|
| FORA+ (KDD'17 T.3) | Twitter 41.7 M / 1.5 B | whole-graph SSPPR **103.1 s** (FORA 891.5 s, HubPPR 2.8 Ks, MC 4.6 Ks) | 1× Intel 2.6 GHz, 64 GB |
| FORA (KDD'17 abs.) | Twitter | top-500 SSPPR **< 5 s** | same |
| SpeedPPR (T.2) | Twitter | index **5.48 GB / 1256 s** vs FORA **47.8 GB / 19883 s** | Intel 2.0 GHz, 144 GB |
| PowerPush | Orkut 3.1 M / 234 M | **17× faster than BePI** | same |
| GraphWalker | CrawlWeb 3.5 B / 128 B | **10¹⁰ walks ≈ 1 hour**; 10⁹ walks **21.8 min** (GraFSoft > 24 h) | 1 box, **64 GB RAM**, 7×500 GB SATA SSD |
| GraphWalker | YahooWeb 1.4 B / 6.6 B | 10⁶ walks **17.8 s** vs DrunkardMob ~20 min (**70×**) | same |
| PPRGo (KDD'20) | MAG-Scholar-C 10.5 M / 133 M | preprocess+train+infer **< 2 min**, top-**k=32** per node | single machine |

**Adversarial notes.** (a) FORA's index is **12.6 GB at ε=0.5** (its own Table 4) but **47.8 GB at ε=0.1**
(SpeedPPR's Table 2) — index size scales ≈1/ε, so any "index is only 2× the graph" claim is ε-conditional.
(b) FORA's 103 s uses a 64 GB box for a 6.2 GB graph — everything resident. (c) GraphWalker's headline
speedups are against DrunkardMob/GraphChi, an *iteration-based* baseline whose measured I/O utilisation is
**3.1×10⁻⁶ to 0.032** (ToS'22 §2) — beating it is not evidence of absolute efficiency. (d) FIRM's O(1)
update costs **≈8× the memory of FORAsp+**, itself ≈2× the graph (SIGMOD'23 §7) — ~16× graph, unaffordable
at our scale.

---

## 2. Complexity map (all from the TKDE 2024 survey unless noted)

| Method | Bound |
|---|---|
| Forward Push (ACL) | `O(1/(α·r_max))` — **n-independent** |
| Backward Push | avg `O((m/n)/(α·r_max))` on directed; **no worst-case bound** |
| FORA | `O(min( (1/ε)·√(m·log(1/δ)/µ), log(1/δ)/(ε²µ) ))` |
| SpeedPPR | `O(m·log(log(1/δ)/(ε²µm)))`; index `O(m)`, **independent of ε** |
| BiPPR | avg `O((1/ε)·√((m/n)·log(1/δ)/µ))` |
| Undirected-BiPPR | `O((1/ε)·√(d(t)·log(1/δ)/µ))` |
| TopPPR | sublinear in n on power-law graphs when k=o(n); involves `k^¼·n^¾` and `gap_ρ` *(exact fraction placement lost in PDF extraction — verify before quoting)* |
| LazyForward (dyn.) | `O(1/ε)` + **`O(1)` per edge update** |
| LazyReverse (dyn.) | `O((m/n)/ε)` + **`O(1)` per edge update** |

**The ceiling is now proven.** [Jiang, Liu, Luo & Xiao, arXiv:2507.14462](https://arxiv.org/abs/2507.14462)
(PACMMOD 4(2)) tighten SSPPR-absolute-error to **O(1/ε²)** and prove a matching lower bound
**Ω(min(m, 1/ε²))**. Translation: *no future algorithm will rescue a badly chosen ε.* The only lever with
headroom left is **asking for less** — top-k instead of whole-graph, seeded instead of global.

---

## 3. The two knobs, in hop terms

- **α is the hop-depth dial.** SpeedPPR states "the expected length of an α-random walk is at most 1/α".
  So α=0.25 → ~4 hops (PPRGo's choice), α=0.15 → ~6.7 hops, α=0.10 → ~10 hops. For **4–8 hop questions,
  α ∈ [0.125, 0.25]** is the literal answer; there is no separate "hop limit" parameter to invent.
- **ε buys precision at linear cost.** With `1/(α·ε)` pushes:

| α | ε=1e-3 | ε=1e-4 | ε=1e-5 |
|---|---|---|---|
| 0.15 (≈6.7 hops) | 6,667 | 66,667 | 666,667 |
| 0.25 (≈4 hops) | 4,000 | 40,000 | 400,000 |

**A 3-billion-node PPR query touches ~10⁴–10⁵ nodes. That is the whole game.** LazyKG is already the right
shape; it just has to extend to the residual/reserve vectors themselves (§5).

- **Degree normalisation is why hubs don't hijack the frontier.** ACL pushes u only when `r(u)/d(u) > r_max`
  — a hub needs residual *proportional to its degree* before it fires. That rule is exactly what yields the
  `1/(α·r_max)` bound. But a firing hub still **costs d(u)**, and real KGs have brutal skew: EdgePush's
  IndoChina has max weight **178,448**, Spotify **2,878,970** on 3.85 B edges
  ([VLDB'22](https://arxiv.org/abs/2203.07937)). One such node in a wave eats the entire budget.

---

## 4. The I/O question, answered — and the premise needs correcting

**"Make each push wave one sequential SSD read" is the wrong target.** On modern NVMe, sequential is barely
faster than random. Haas & Leis, [PVLDB 16(9) 2023](https://vldb.org/pvldb/vol16/p2090-haas.pdf), on 8×
Samsung PM1733: **random 4 KB reads sustain ~6 GB/s vs 6.5 GB/s max sequential — only 8% slower**, at
**1.5 M IOPS per drive / 12.5 M for the array**, and 4 KB is the measured sweet-spot page size.

What actually kills you is **queue depth**: "flash random read latency is on the order of 100 µs… with
synchronous accesses this would result in a meagre **10k IOPS (40 MB/s)**", and they need **>100 concurrent
I/Os per device, ~3000 to saturate the array.** Our batched-DB-round-trip loop is a QD≈1 machine.

Our numbers, at α=0.15 / ε=1e-4 (66,667 pushes):

| adj-lists per 4 KB page | page reads | QD=1 @100 µs | QD≥128 @1.5 M IOPS | CPU @13k cyc/IO, 8 cores |
|---|---|---|---|---|
| 1 (no locality) | 66,667 | **6,667 ms** | 44.4 ms | 36.1 ms |
| 5 | 13,333 | 1,333 ms | 8.9 ms | 7.2 ms |
| **20 (reordered)** | **3,333** | 333 ms | **2.2 ms** | 1.8 ms |
| 50 | 1,333 | 133 ms | 0.9 ms | 0.7 ms |

**Queue depth alone is worth ~150×. Locality-preserving reordering is worth another ~20×.** The realistic
target is **5–20 ms**, which meets the brief. The recipe:

1. **The wave is the unit of I/O.** Pop the whole above-threshold frontier, sort by page offset, submit one
   `io_uring` batch of *hundreds* of 4 KB reads, process on completion. Never one node per round trip.
2. **Reorder so a wave lands on few pages.** WebGraph+LLP compresses WebBase (118 M nodes / 1 B links) to
   **3.08 bits/link** and LLP reorders **>600 M-node graphs in a few hours**
   ([Boldi–Vigna](https://arxiv.org/pdf/1011.5425)). At our density (4.91 edges/node) ~200 adjacency lists
   fit in a 4 KB page — a good ordering turns "1 list/page" into "20–50 lists/page". *Unmeasured for a
   SaaS KG; web-graph compression rates almost certainly do not transfer.*
3. **Co-locate degree with adjacency.** A dense `uint64` offset array is **24 GB at 3 B nodes** — it blows
   the RAM budget by itself. Use Elias-Fano offsets (~4.3 bits/node ≈ **1.6 GB**) or self-describing pages.
4. **Semi-external split** (FlashGraph's pattern): per-*node* state in RAM, per-*edge* data on NVMe. Ours is
   better than semi-external — the touched set is only ~10⁵ nodes, so even node state is sparse.

Storage at n=3e9, m≈14.7 B (our measured 4.91 edges/node): `uint32` targets **58.9 GB** + EF offsets
**1.6 GB** on NVMe, ~2 GB resident. Fits the brief. (Node ids fit `uint32` because 3e9 < 2³² = 4.29e9 —
at 5 B nodes this breaks and everything grows 25%.)

---

## 5. What actually breaks at 3 B nodes

1. **Dense residual/reserve vectors.** `float32[3e9] × 2 = 24 GB`. This, not the graph, is the first thing
   to explode. Must be an open-addressing hash over the touched set: 66,667 entries × 8 B × 2 vectors at
   50% load ≈ **2.1 MB**. Trivial — but only if it is never allocated densely.
2. **Hubs.** Degree normalisation bounds *when* a hub pushes, not *what it costs*.
3. **Monte-Carlo indices.** SpeedPPR's O(m) index is 5.48 GB at 1.47 B edges ≈ 30 bits/edge → **~56 GB at
   14.7 B edges**. Viable as an mmap'd artifact; fatal if treated as RAM.
4. **Index build time.** SpeedPPR built Twitter's index in 1,256 s; linear extrapolation to 14.7 B edges is
   **~3.5 hours**. Fine once, fatal per-ingest.
5. **Accuracy is *not* at risk from going to disk.** Push with a deterministic queue order and fixed
   (α, r_max) returns bit-identical output whether adjacency came from RAM or NVMe. **"No accuracy loss vs
   in-memory" is achievable by construction.** The risk comes from *approximating the graph* (hub pruning,
   edge sampling) — so instrument any such pruning against a full-push oracle, never assume it.

---

## 6. Incremental maintenance under continuous inserts

This is settled, and it is the single best result for us. [Zhang, Lofgren & Goel, KDD 2016
(arXiv:1603.07796)](https://arxiv.org/abs/1603.07796): both push variants maintain an **invariant between
the reserve and residual vectors**; on an edge update you *restore the invariant with a local edit, then
push only where the error threshold is now violated.* Bounds: reverse push over k updates
`O(k + k/(nε) + d̄/ε)`, forward push (undirected) `O(k + k/(nε) + 1/ε)` — i.e. **O(1) amortised per edge
update, plus the cost of computing the vector once.** Measured: their variant is **1.5–3.5× faster** than
Ohsaka et al., and forward push is **4.5–12× more storage-efficient** than Monte-Carlo maintenance with
**1.5–2.5× faster** edge updates.

The competing line maintains the *random-walk index* instead: Agenda (Mo & Luo, CIKM'21) uses lazy-update
with an inaccuracy tolerance; FIRM (SIGMOD'23) achieves **O(1) expected index-update time** and is "orders
of magnitude" faster than Agenda — but at **~8× FORAsp+ memory**. **Reject the index-maintenance line for
us and adopt invariant-restore push:** our KG ingest is append-mostly, and we cannot pay 16× graph memory.

---

## 7. Precomputation, ranked by speedup-per-byte

1. **Hub PPR vectors (Berkhin hub decomposition / HubRank / FastPPV).** Block residue at a chosen hub set,
   then linearly combine that hub's precomputed vector. ~10 k hubs × ~1 k non-zeros ≈ **80 MB** — and it
   directly kills the #1 tail-latency source. *No billion-scale measurement found → **investigate**, but the
   cost/benefit ratio is unmatched.*
2. **SpeedPPR+-style walk index.** O(m), **ε-independent** — the property FORA lacks. ~56 GB mmap'd at our
   scale for "an order of magnitude" (SpeedPPR §8.2).
3. **FORA+ index — reject.** Same idea, ε-dependent size (12.6 GB → 47.8 GB from ε=0.5 → 0.1), 16× slower
   to build than SpeedPPR's on the same graph.
4. **Top-k truncation (PPRGo).** Keep only the **k=32** largest entries per precomputed vector: "by looking
   at a very few nodes — e.g. 32 out of 12.4 million — we are able to capture the majority of the PageRank
   scores on average." This is how a precomputed vector store stays affordable.

---

## 8. Concrete changes to our stack

- **Do not run the push inner loop through ArcadeDB HTTP.** Materialise a read-only CSR snapshot on NVMe
  (`uint32` targets + Elias-Fano offsets, LLP/Gorder-reordered) and mmap it — *exactly the pattern our
  hnswlib index already uses*. ArcadeDB stays the system of record. This does not touch `signal_clean` and
  so does not go near the no-index rule.
- **Rewrite the push loop as wave → one deep `io_uring` batch.** Target QD ≥ 128. This is the ~150×.
- **Never allocate r/π densely.** Open-addressed hash over the touched set only.
- **Add a degree cap + hub vectors.** Cap per-push fan-out; for capped hubs substitute the precomputed
  vector. Gate this against a full-push oracle so §5.5 stays true.
- **Set α from the hop target** (α=0.15 for 6–7 hops), tune ε against nDCG@10 on our existing 757-label
  pooled judgement set from [[project_atmosr_three_benchmarks]] — we already have the instrument.
- **Keep local push as the graph leg of RRF.** At weight 0.3 (our swept value) it does not need ε=1e-5;
  ε≈1e-3–1e-4 is almost certainly enough, and that is a 10× budget difference.

**Unverified / low-confidence, flagged deliberately:** compression and reordering rates for a SaaS KG
(all published figures are web/social graphs); hub-vector benefit at 10⁹ (no measurement found); the exact
TopPPR bound; **"TeaPlus/Tea++" — I could not verify these exist.** The survey cites **TEA** (Yang, Xiao,
Wei, Bhowmick, Zhao & Li, *heat-kernel PageRank for local clustering*), which is a different quantity from
PPR. Do not cite TeaPlus/Tea++ without finding the paper first.
