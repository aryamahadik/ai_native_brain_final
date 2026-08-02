# GPU acceleration for graph traversal and ANN — an honest verdict for a commodity box

## 1. Two different questions wearing one label

"Should CARTOGRAPH use a GPU" is really two unrelated questions. (a) Does a GPU help the **online
query path** — the single-query, sub-100ms, latency-bound walk that answers one user's request
right now? (b) Does a GPU help **offline batch work** — index construction, periodic full-graph
recompute, bulk re-embedding — where the workload is throughput-bound and can run for minutes
without anyone waiting? The GPU graph-systems literature is almost entirely about (b) dressed up
to look like it answers (a): every headline number below is a batch or many-query-concurrent
number, never a single dependent pointer-chasing walk over a graph that does not fit in the
accelerator's own memory. That gap is the whole chapter.

## 2. Graph traversal on GPU: the published numbers

**PUBLISHED.** Gunrock (Wang et al., "Gunrock: GPU Graph Analytics," arXiv:1701.01170, the TOPC
extension of the PPoPP'16 paper) is the reference high-level GPU graph-analytics library. Measured
on a single NVIDIA K40c (12 GB GDDR5) against nine real graphs of 3M–23.9M vertices and
85.7M–577.1M edges, it reports geometric-mean speedups of **8.8× over Galois and 22.5× over
Medusa on BFS**, **2.16× over Galois on PageRank**, and **1.75× over Galois / 341× over the Boost
Graph Library on connected components** — i.e. it beats a well-tuned *CPU* shared-memory library
(Galois) by only 1.75–8.8×, not by orders of magnitude, on graphs two to three orders of magnitude
smaller than our target.

**PUBLISHED, vendor blog — read skeptically.** NVIDIA's own "Tackling Large Graphs with RAPIDS
cuGraph and CUDA Unified Memory" (Medium/RAPIDS-AI) reports PageRank on a 41.7M-vertex,
1.47-billion-edge Twitter graph (26 GB on disk) at **8.7 GTEPS** on a V100, 24 iterations at
0.17s/iteration (V100) vs 0.25s/iteration (P100), using unified-memory oversubscription because the
graph exceeds the article's own stated ceiling of "**~500M edges on a 32GB GPU**" without UVM. The
same post states that "beyond 2B edges per GPU, cuGraph will hit the 32-bit integer limit" and
describes the oversubscription penalty only as "a small performance penalty" — no number is given.
That vagueness is itself a finding: the vendor is willing to publish the win (8.7 GTEPS) and not
the cost of the mechanism that made it possible.

**PUBLISHED, vendor blog, newer architecture.** NVIDIA's 2024 "Revolutionizing Graph Analytics:
Next-Gen Architecture with NVIDIA cuGraph Acceleration" reports up to **137× speedup and ~50× cost
reduction vs CPU TigerGraph** on an 8×A100 40GB (2-node, 320 GB HBM2 aggregate) cluster, largest
tested graph 17.06M vertices / 523M edges. The CPU baseline's exact core count and RAM are not
disclosed in the material we could retrieve — a classic vendor-benchmark gap; treat the 137×
figure as an upper bound achieved against an unspecified, possibly memory-starved, CPU competitor,
not as a controlled comparison. Both cuGraph results also top out two to four orders of magnitude
below 3×10⁹ nodes, and both need multiple datacenter GPUs, not the single commodity card this
engine targets.

## 3. Derived: does our topology even fit in a GPU's memory?

Our own measured corpus (§ established this session) has average out-degree 2.76 at N = 3×10⁹
nodes, giving **≈8.28×10⁹ directed edges**. Three facts collide here:

1. **N = 3×10⁹ already exceeds `INT32_MAX` (2,147,483,647).** No 32-bit vertex-id fast path
   applies; every framework surveyed above must fall back to 64-bit ids for us.
2. **8.28×10⁹ edges is 4.14× past cuGraph's own stated 2B-edge/GPU 32-bit-integer ceiling**, and
   16.5× past its practical "~500M edges on 32GB without UVM" ceiling.
3. GPU graph frameworks store the CSR **uncompressed and word-aligned** for coalesced, warp-regular
   access — the opposite design choice from our own gap-coded, Elias-Fano-offset topology (13.60
   bits/edge measured this session).

**DERIVED (mine).** A naive but representative GPU-framework CSR at this scale, forced to 64-bit
ids by point 1–2 above: neighbor array = 8.28×10⁹ × 8 B ≈ **66.24 GB**; offset array =
(3×10⁹+1) × 8 B ≈ **24 GB**; topology alone ≈ **90.24 GB** — already **3.5× larger than our own
compressed, CPU-resident topology (~26 GB)** for the identical graph. Add the auxiliary arrays any
BFS/PageRank/SSSP kernel needs (a rank vector, a previous-rank buffer, an out-degree array — three
more N-length fp32/int32 arrays at ~12 GB each) and the working set is **≈126 GB**. Against real
single-GPU ceilings this is:

| GPU | VRAM | oversubscription needed for topology alone | for topology + working arrays |
|---|---:|---:|---:|
| RTX 4090 (commodity, ours) | 24 GB (Wikipedia, GDDR6X, 1008 GB/s, PCIe4 x16) | 3.76× | 5.25× |
| H100 SXM (largest single datacenter card) | 80 GB (NVIDIA, HBM3, 3.35 TB/s, NVLink 900 GB/s) | 1.13× | 1.58× |

Not even the biggest single GPU on the market holds this graph's *topology alone* in its native
GPU-framework representation, let alone the working arrays a traversal needs. A commodity 24 GB
card needs to oversubscribe itself 3.76–5.25×, which is exactly the regime the next section shows
is dominated by PCIe, not by GPU compute.

## 4. Unified memory: the escape hatch, and its price

**PUBLISHED.** The out-of-core GPU graph literature (EMOGI, Subway, Grus, and HyTGraph, arXiv:
2208.14935) exists specifically because billion-edge graphs routinely exceed single-GPU VRAM. On
an 11 GB RTX 2080Ti, HyTGraph's own test graphs run **58 GB max (Friendster-SNAP, 65.6M vertices /
3.61B edges) and 55 GB (UK-2007, 105.1M vertices / 3.31B edges)** — every tested graph oversubscribes
the GPU **5.0–5.3×**, and this is at 27× *fewer vertices* and roughly comparable edge count to our
3×10⁹-node target. HyTGraph reports **up to 10.27× speedup vs Subway** (average 4.61×), **1.10–6.53×
vs EMOGI** (average 1.74×), and average 2.37× vs Grus — but these are all comparisons *between
out-of-core GPU systems*, not against an in-memory ideal. The paper states plainly why the ceiling
is structural: on PCIe 3.0 it measures **16 GB/s theoretical, 12.3 GB/s achieved in practice**,
and concludes "the bandwidth gap between GPU memory and PCIe is still very large" even accounting
for newer generations.

**DERIVED (mine), and it is the load-bearing number of this chapter.** PCI-SIG's own bandwidth
table (via Wikipedia's PCIe article) gives PCIe 4.0 ×16 = **31.508 GB/s per direction** (63.016 GB/s
bidirectional) and PCIe 5.0 ×16 = **63.015 GB/s per direction**. Against on-die HBM bandwidth —
H100 SXM's 3.35 TB/s, RTX 4090's 1008 GB/s — the ratio is **≈53× (H100/PCIe5)** to **≈32×
(RTX 4090/PCIe4)**. This is the GPU-side mirror of the mmap-eviction collapse we already measured
for CPU/NVMe (CIDR'22): the instant a working set exceeds the fast local memory, the effective
bandwidth drops by roughly one and a half orders of magnitude, independent of vendor or generation.

That derived ratio is independently confirmed by a **measurement**, not just arithmetic. GGNN
(Groh et al., "GGNN: Graph-based GPU Nearest Neighbor Search," arXiv:1912.01059) reports, on
DEEP1B on 8×V100, an in-VRAM compute-only query cost of **7.2–27.6 µs** but states that once a
query must be served **out of GPU memory**, host-to-device bandwidth imposes a floor of
**233 µs/query** — a **32× slowdown**, landing almost exactly on the 32–53× ratio derived above.
Two independent measurements (a graph system's PCIe throughput and an ANN system's out-of-memory
query floor) converge on the same order-of-magnitude number. This is not a tunable engineering
inconvenience; it is a property of the interconnect.

## 5. GPU ANN: the same wall, one order of magnitude later

**PUBLISHED.** CAGRA (arXiv:2308.15136) reports graph-construction **2.2–27× faster than HNSW**,
large-batch throughput at 90–95% recall **33–77× faster than HNSW and 3.8–8.8× faster than SOTA
GPU implementations**, and single-query throughput at 95% recall **3.4–53× faster than HNSW**. The
abstract does not state GPU memory requirements or whether the index must be fully VRAM-resident;
NVIDIA's own cuVS documentation for CAGRA is explicit elsewhere that the graph and dataset are
expected to live in GPU memory, which is consistent with every other result in this chapter.

**PUBLISHED.** GGNN's own numbers show the VRAM wall arrives *before* the LLM-scale corpora we
actually care about. Its billion-scale indexes need **152 GiB (SIFT1B, 128 shards) and 90 GiB
(DEEP1B, 32 shards)**, both requiring **8×V100** — an entire small GPU server, not the single
commodity card this engine targets — purely because a single V100 (16 or 32 GB) cannot hold a
1-billion-point index. Query throughput on that 8-GPU cluster is **16k–23k QPS on SIFT1B** and up to
**139k QPS on DEEP1B** (compute-only) — genuinely fast, but achieved at a hardware cost of roughly
128–256 GB of aggregate HBM, i.e. 5–10 commodity GPUs' worth of memory for one billion-point index.

**PUBLISHED, 2025 preprint.** FlashANNS (arXiv:2507.10070) exists precisely because billion-scale
ANN still does not comfortably fit GPU (or even host) memory: it reports **2.3–5.9× throughput vs
SOTA with one SSD, 2.7–12.2× with multiple SSDs**, at ≥95% recall@10, by overlapping SSD reads with
GPU compute — i.e. the state of the art in 2025 for GPU-accelerated billion-scale ANN is a
**GPU-driven asynchronous NVMe I/O engine**, structurally the same idea as our own L0/L2 design,
just with the orchestrator moved onto the GPU. And NDSEARCH (arXiv:2312.03141) reports that
in-storage/near-data compute beats a GPU baseline outright on ANNS — **up to 14.6× over GPU**
alongside 31.7× over CPU — meaning at the ANN research frontier, "put it on the GPU" is not even
the fastest known answer; "keep it off both the GPU and the CPU, in the SSD's own compute" is.

**DERIVED (mine).** Our own L1 design is int8 MRL-64 centroids, **1.8 GB total** — this is the one
sub-component of CARTOGRAPH small enough to sit natively, with 10–40× headroom, in *any* GPU
including an $150-class 8 GB consumer card. It never hits the VRAM wall the rest of this chapter
describes. Whether that matters is a separate question, taken up next.

## 6. Why the online query itself is the wrong shape for a GPU

Our own measured ACL local push stays **flat at 29,411 pushes** regardless of N, projecting to
**≈81,000 nodes touched at 3×10⁹ — 0.0027% of the corpus** per query. At a generous few tens of
bytes of state per touched node plus its (avg 2.76) compressed neighbor list, the *entire* per-query
working set is on the order of a few hundred KB to low single-digit MB — comfortably inside a
single commodity 8-core CPU's 32–64 MB L3 cache, requiring zero PCIe traffic and zero kernel
launches. ACL push is also inherently **sequential and data-dependent**: which node is pushed next
depends on the residual state left by the previous push, which is precisely the workload shape
(low occupancy, irregular, dependent, tiny) that the entire Gunrock/HyTGraph lineage exists to
struggle with, never the embarrassingly-parallel, whole-graph BFS/PageRank frontier sweep those
systems showcase.

**PUBLISHED, vendor documentation/community-measured — not a peer-reviewed benchmark, cited with
that caveat.** NVIDIA's own TensorRT performance docs put per-kernel launch overhead at **roughly
5–15 µs of host time**; NVIDIA developer-forum threads and blog posts corroborate a **5–20 µs**
common case, with one forum report of **~175 µs** under contention. A local-push style traversal
that needs even a modest number of synchronized frontier waves (tens, in a graph this sparse) would
pay **hundreds of microseconds of pure launch overhead** before a single edge is examined — on a
workload whose entire useful compute, on a CPU, plausibly completes in a similar or smaller amount
of wall-clock time, cache-resident, with none of that overhead. Sending our shipped hybrid retrieval
path (measured this session at **31 ms end-to-end, nDCG@10 0.846**) to a GPU would add a PCIe round
trip and a kernel-launch tax to a workload that is already fast *because* it barely touches memory
in the first place — the GPU has nothing to parallelize against.

## 7. Where a GPU legitimately pays for itself here

Two places, both offline/batch, both consistent with the published numbers rather than fighting
them:

- **L1 pyramid construction.** CAGRA/GGNN's construction speedups (2.2–27× over CPU HNSW) are
  measured in exactly the regime that applies: a long-running, throughput-bound, whole-corpus batch
  job, and our centroid set (1.8 GB) fits any GPU with room to spare. This is a real, evidence-backed,
  low-risk optional accelerator for a periodic reindex job — never for the online path.
- **Periodic whole-graph analytics**, if CARTOGRAPH ever adds an offline community-detection or
  PageRank-style prior recompute at the L1 level. cuGraph's 8.7 GTEPS is a plausible number for that
  *if* run overnight, tolerant of the UVM-oversubscription penalty (§4), because nobody is waiting
  on it at sub-100ms.

Both are **PROPOSED**, not built, and both are explicitly scoped away from anything a user request
touches.

## 8. Verdict

For the online path, no. The topology does not fit a commodity GPU (§3: 3.76–5.25× oversubscribed
on 24 GB even before working arrays), the escape hatch (unified memory) is bandwidth-capped at
roughly 1/32 to 1/53 of on-die speed the instant it engages (§4, derived and independently confirmed
by GGNN's measured 32× DEEP1B slowdown), the published GPU-ANN wins that do beat CPU need an entire
multi-GPU cluster (5–10 commodity cards' worth of HBM) to reach billion scale (§5), and our own
online workload is a sparse, sequential, cache-resident 81,000-node walk that a GPU's SIMT model
is structurally the wrong tool for (§6) — while our existing CPU-only path already delivers 31 ms
end-to-end on the box we have, with no GPU at all. Adding a GPU to the online query path would
introduce a PCIe hop and a kernel-launch tax to buy nothing; the workload that would make it worth
its keep (whole-graph, throughput-bound, VRAM-resident) is not the workload CARTOGRAPH runs per
query. Keep the GPU **out of the request path entirely**; keep it on the table only as an optional,
low-risk accelerator for periodic offline pyramid reconstruction, where the published construction
numbers (§7) are real and the latency budget is minutes, not milliseconds.
