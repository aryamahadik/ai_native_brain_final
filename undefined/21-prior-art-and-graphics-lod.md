# 21 — Prior art & patent landscape: "level-of-detail / paged graph traversal"

**Verdict up front.** Roughly 85% of a "compressed page map + dynamic loading" graph engine is buffer-pool
engineering that predates all of us — some of it by forty years, most of the rest published between 2004 and
2019 with numbers we cannot beat by re-deriving it. The **patent risk is close to zero** on the graphics-LOD
half (the canonical patents expired in 2017; Epic never patented Nanite) and **non-zero but narrow** on two
active families that must be read by a lawyer, not by me. The genuinely novel surface is much smaller than
the pitch implies, and it is **not** "paging a graph" — it is *a monotonic retrieval-error bound over a
coarsening hierarchy, spent against an LLM token budget.* That specific thing I could not find in the
literature or the patent record. Everything else is table stakes.

---

## 1. The graph side: what is already solved, with numbers

**Compressed adjacency is a solved, published problem.** Boldi & Vigna's WebGraph (WWW 2004) compresses
WebBase — 118 M nodes, 1 G links — to **3.08 bits per link**, and its transpose to **2.89 bits per link**,
using gap-encoded successor lists, reference/copy-block compression against a previous list, interval runs,
and ζ codes tuned for power-law gaps. Brisaboa, Ladra & Navarro's **k²-trees** (SPIRE 2009) hit **3.3–5.3
bits/link** on web graphs (~20 bits/link on social graphs) *while remaining navigable*, delivering direct and
reverse neighbours at **2–15 µs per neighbour**. If our "compressed page map" does not beat ~3 bits/edge with
µs-scale neighbour access, it is a regression against 2009.

**Out-of-core graph processing on one box is a 2012–2017 literature, not an open problem.** GraphChi
(sharded, vertex-centric, shard must fit in RAM) and X-Stream (edge-centric, 3×|E| I/O) established a few
billion edges on a single machine; GridGraph reduced this to one read pass over edges; **FlashGraph (FAST
'15)** processed **billions of vertices and hundreds of billions of edges** on commodity SSD arrays "with
minimal performance loss" vs in-memory; **Mosaic (EuroSys '17)** processed a **trillion-edge** graph on a
single machine. These are *analytics* (BFS/PageRank/WCC sweeps), not sub-millisecond interactive traversal —
which is the gap we would actually be filling, and it is worth being precise about that in the talk.

**Locality-by-reordering is standard and its payoff is contested.** GOrder reports **31.5% average speedup
on unstructured datasets, 6.9% on structured**; RabbitOrder builds communities bottom-up and assigns ids by
DFS. VEBO reduces ordering cost **101× vs RCM and 1524× vs GOrder** — i.e. GOrder's own preprocessing is the
problem, and it only pays when the reordered graph is traversed many times. Lucia et al.'s *"When is Graph
Reordering an Optimization?"* (IISWC '18) exists precisely because the answer is "often not." Any claim that
our page layout gives a large win must be measured against a *reordered* baseline, or it is measuring the
baseline's bad layout.

**Hierarchical query acceleration on graphs is seventeen years old.** Contraction Hierarchies (Geisberger
et al., 2008) and Hub Labeling / 2-hop labeling (Abraham, Delling, Goldberg, Werneck) answer shortest-path
queries on continental road networks in **a fraction of a millisecond, visiting a few hundred nodes**, by
precomputing an importance hierarchy and shortcut edges. That *is* level-of-detail for graphs: coarse levels
answer without descending. Its limitation is the one we inherit — it is exact for a *metric* (distance), and
retrieval relevance is not a metric with a triangle inequality, which is why the transfer is non-trivial and
where the real research risk sits.

**The "billions on commodity hardware in milliseconds" existence proof already exists — for ANN, not
traversal.** DiskANN (Subramanya, Devvrit, Kadekodi, Krishnaswamy, Simhadri, **NeurIPS 2019**) indexes and
serves a **billion-point** database on a **single workstation with 64 GB RAM and an inexpensive SSD**,
serving **>5000 QPS at <3 ms mean latency and 95%+ 1-recall@1 on a 16-core machine**, where FAISS and
IVFOADC+G+P "plateau at around 50% 1-recall@1" at comparable memory. The mechanism is exactly the one we
would reinvent: quantized vectors resident in RAM steer the search, full vectors and adjacency live on SSD,
beam search bounds the number of dependent SSD round-trips. **This is both our strongest supporting citation
and our biggest "so what?" risk** — a hostile reviewer will say DiskANN did the hard part in 2019 and we are
adding multi-hop on top.

---

## 2. The graphics side, taken literally (this is the underused half)

The talk's analogy is stronger than the talk treats it. The actual algorithms:

- **Virtual texturing / MegaTexture / Sparse Virtual Textures.** Carmack's MegaTexture (id Tech 4/5, up to
  128,000 × 128,000 textures) and Sean Barrett's **GDC 2008** "Sparse Virtual Texture Memory" define the
  pattern: a **page-table indirection texture** mapping virtual tiles → physical cache slots, a small
  physical texture cache, and — the part that matters — a **feedback/readback pass** in which the renderer
  *reports which pages it needed* so the next frame's loads are demand-driven by real access, not predicted
  by a heuristic. Mip level selection happens in the shader; borders handle seams.
- **Precomputed visibility (PVS).** Teller & Séquin, **SIGGRAPH '91**: subdivide the model into cells,
  precompute cell-to-cell visibility through portals, and at runtime identify the observer's cell and fetch
  only the potentially-visible cells' contents from storage. Visibility is decided *offline over regions*,
  and the runtime is a table lookup.
- **View-dependent refinement.** Hoppe, **SIGGRAPH '97**: refine a progressive mesh against **view frustum,
  surface orientation, and screen-space geometric error**, with a precomputed vertex hierarchy, frame-rate
  regulation by amortizing refinement over frames, costing **<15% of frame time**.
- **Nanite** (Karis, Stubbe, Wihlidal, SIGGRAPH 2021 *Advances in Real-Time Rendering*). Clusters of **≤128
  triangles**; at each LOD level clusters are grouped into **groups of 8–32**, decimated to half the
  triangles, and re-split into **4–16** new clusters (a DAG, not a tree); clusters are packed into **128 KB
  pages by spatial locality and LOD level**; the **first page is always resident** so every mesh is always
  renderable. The error function is constructed so **a parent's error is always ≥ any child's**, which
  "ensures that LOD selection can be determined locally and independently (and in parallel) for each
  cluster" — the rule is simply *render a cluster if its parent's error exceeds a pixel and its own does
  not.* Culling is **two-pass HZB**: test against last frame's hierarchical depth buffer under the current
  transform, then re-test the occluded set against the current frame's HZB. Epic's own docs: clusters
  "connect perfectly without cracks to neighbouring clusters," and "data is streamed in on demand so that
  only visible detail needs to reside in memory." Seam-freedom comes from locking group boundary edges
  during decimation so adjacent groups agree.
- **Out-of-core point clouds.** Potree (Schütz) streams **597 billion points (~1.6 TB compressed)** in a
  *web browser* via an octree of subsampled resolutions; PotreeConverter's out-of-core build reaches **~6 M
  points/s (blue-noise) and ~9 M points/s (uniform random)** on modern SSDs.

### The five ideas that actually transfer to KG retrieval

1. **A monotonic error hierarchy makes the descent decision local, stateless, and parallel.** Nanite needs no
   global scheduler because the parent-error ≥ child-error invariant makes "stop here" provable from one
   node's own metadata. Our analogue: a coarse community node must carry a bound on how much relevance mass
   could be hiding beneath it. If that bound holds, a worker decides *descend / accept / prune* from the page
   it already has — no coordination, no global frontier priority queue. **This is the single highest-value
   transfer and I found no prior art applying it to retrieval.**
2. **The budget is the loop invariant, not `k`.** Nanite spends *pixels of error*; Hoppe regulates *frame
   time*. We should spend **evidence-pack tokens**, refining wherever marginal error-per-token is highest.
   Our current top-k + RRF has no such invariant.
3. **Seam-free transitions via locked shared boundaries.** Decimation locks edges shared between groups so
   neighbours agree. The graph analogue is exact and non-obvious: **edges cut by a partition boundary must be
   promoted/replicated into both coarse summaries**, or a coarse-level answer and a fine-level answer will
   disagree about connectivity — the retrieval equivalent of a crack.
4. **Feedback-driven paging beats predicted paging.** SVT's readback and Nanite's Load-Flatten feedback both
   drive next-frame loads from *last frame's actual misses*. Analogue: log the pages the previous hop's
   frontier touched and prefetch on that, per tenant, per query-shape.
5. **Temporal reprojection / "first page always resident."** Two-pass HZB assumes visibility persists between
   frames; the resident first page guarantees *something* is always renderable. Analogues: speculatively
   traverse against the *previous* query's frontier in a conversation (our follow-ups are highly correlated),
   and keep a resident top-level summary so every query has a guaranteed non-empty, bounded answer even on a
   cold cache.

---

## 3. Patent landscape

**Expired / free to use.**
- **US6108006** "Method and system for view-dependent refinement of progressive meshes" — Hoppe, Microsoft,
  filed 1997-04-03, granted 2000-08-22, **Expired – Lifetime, term ended 2017-04-03**. Its claims cover
  re-parameterizing a progressive mesh, building a vertex hierarchy, precomputing selective-refinement
  criteria, and runtime adaptive refinement using a screen-space deviation space `MAX(δ, εₙ·v̂)`. Companion
  **US6137492** (adaptive refinement) likewise expired. **The canonical screen-space-error LOD patents are
  public domain.**
- **3Dlabs texture virtual-memory family** — US6650333B1 (multi-pool texture memory management), US6677952B1
  (texture download DMA), **US7710425B1 (graphics memory management with invisible hardware-managed page
  faulting)**, priorities 1999-06-09 / 2000-06-09 → **all expired**. Hardware-managed texture page faulting is
  prior art, not property.
- **US9734598B2** "Engine for streaming virtual textures" (Microsoft, priority 2013-01-15, granted 2017) is
  listed **Expired – Fee Related** and in any case claims a *DMA decompression engine* writing JPEG/LZ77 into
  a sub-rectangle of a texture buffer — hardware, not our software page map.

**Active but narrow (read the claims, do not panic).**
- **US10872469B2** — Cesium GS, "subdividing large polygon mesh datasets into hierarchical subsets for
  level-of-detail use," priority 2019-03-22, **active to ~2040**. This is the closest live patent to
  "hierarchical LOD tiles with an error budget," and it is **narrowed on its face**: claim 1 requires
  "grouping triangles in a triangle mesh dataset **by material use** to create at least two different
  material groups," and a budget "comprising a **vertex count per tile of below 2¹⁶**." It does not claim
  screen-space-error LOD generally. A KG has no triangles and no materials.
- **US10726611B1** — Electronic Arts, "Dynamic texture mapping using megatextures," priority 2016-08-24,
  **active to 2036**. Claims blending two versions of a virtual object per-instance via blend maps stored in
  a megatexture. Despite the name, it is about *appearance blending*, not paging.
- **Primal Space Systems / Barry Jenkins family** — US9472019, US9171396B2, US10109103B2, EP2589023B1,
  priority **2010-06-30**, running to ~2030-31: **from-region visibility determination and delta-PVS-based
  content streaming.** This is the one family that literally claims *visibility-driven streaming of a scene
  to a client.* ⚠️ **I could not retrieve claim 1 (Google Patents returned HTTP 503), so its scope is
  UNVERIFIED.** From the family titles and abstracts it is framed around mesh polygons, viewcells and
  navigation cells, which should not read on graph pages — but if the talk says "we stream the graph based on
  what's visible from the query," this is the family a competent examiner or opponent will cite. **Get an FTO
  read before using visibility language publicly.**
- **US9734607B2** — Oracle, "Graph processing using a **mutable multilevel graph representation**," priority
  2014-09-10. ⚠️ **Scope UNVERIFIED (same 503).** The title is alarming; the snippet describes read-only and
  writable *levels* over vertex/edge tables, which reads as **MVCC/delta layering, not LOD coarsening**. Must
  be read before we use the phrase "multilevel graph."
- Graph-traversal patents generally (Cisco **US10437883B2**/US20170147708A1 "Efficient graph database
  traversal" — binary-encoded rather than string operations; **US11734076B2** — thread-to-operator allocation
  with buffer queues) are about encodings and execution scheduling, not paging.

**Negative results, which are the most useful findings here.**
- A Google Patents query for `"level of detail" "graph traversal" paging` returns **noise** — Nvidia
  trajectory selection, Intel DNN compute, Tableau's visualization VM, IBM search-result grouping. There is
  **no blocking family for level-of-detail graph traversal.**
- `"graph database" "buffer pool" prefetch page traversal` returned **two** results, one of which is an
  English-teaching system. **Paged/buffer-managed graph storage is not a patented space** — because it is
  ordinary database engineering with 40 years of prior art.
- **Epic Games holds essentially no LOD patents.** An assignee search for Epic Games + "level of detail"
  returns **2 results**, the detailed one being about uniquely identifying players in games. A targeted query
  for Epic + cluster-mesh-LOD-DAG returns **`total_num_results: 0`**. **Nanite is published and unpatented** —
  it is free prior art for us *and* defensive publication against anyone trying to patent the idea later.
- No patent found for **multi-resolution / level-of-detail knowledge-graph retrieval feeding an LLM**. The
  closest are Anzer/Gardner **US12008332B1 / US20250061291A1** (priority 2023-08-18) on LLM summarization
  with a controllable "level of abstraction" over *nested content items* — content summarization, not graph
  querying. **This is the open space.**
- Microsoft's **GraphRAG** (arXiv 2404.16130) is the strongest *published* prior art on the retrieval side:
  hierarchical Leiden communities, summaries-of-summaries, a resolution parameter γ to "choose the
  appropriate level of detail," and Global vs Local search. It is LOD for LLM context — but it is
  *pre-summarized offline by an LLM*, with no error bound and no paging. Our differentiator has to be the
  bound and the budget, not the hierarchy.

⚠️ **Methodological caveat:** keyword search on Google Patents is **not** a freedom-to-operate opinion. A real
clearance needs CPC-class sweeps (G06T 17/005 LOD, G06T 15/40 visibility, G06F 16/9024 graph databases,
G06F 12/08 buffer management), claim-chart reading, and counsel. Two of the four live families I flagged
could not be read this session.

---

## 4. The honest three-way split

| Component | Verdict |
|---|---|
| Page-granular storage, buffer pool, LRU-K/CLOCK eviction, pointer swizzling, mmap | **(a) Standard.** 1970s–80s DB engineering; LeanStore/Umbra are the modern reference (*not re-verified this session — the PDFs would not extract*). |
| CSR + delta/varint compressed adjacency | **(a) Standard.** Beaten by WebGraph (3.08 bits/link) and k²-trees (3.3–5.3 bits/link, 2–15 µs/neighbour) in 2004/2009. |
| Partition/reorder for page locality | **(a) Standard**, and only pays if amortized (GOrder 31.5%/6.9%; VEBO 101–1524× cheaper). |
| Coarse summary hierarchy over the graph | **(a) Standard.** Contraction Hierarchies (2008), hub labeling, GraphRAG communities. |
| Quantized vectors in RAM + full data on SSD, beam-bounded round trips | **(a) Standard.** DiskANN, NeurIPS 2019, on exactly our hardware envelope. |
| Feedback-driven demand paging from the previous frontier | **(a) Standard in graphics** (SVT 2008, Nanite Load-Flatten); **novel as applied to KG traversal**, cheap to build, easy to measure. |
| Screen-space-error-style LOD selection | **(a) Standard, and patent-free** — Hoppe's patents expired 2017. |
| **Monotonic relevance-error bound letting a coarse node be accepted without descending, with the bound reported in the answer** | **(b) Genuinely novel.** Not found in the retrieval literature or the patent record. This is the whole ballgame; it is also the hardest, because relevance is not a metric. |
| **Budget-driven refinement where the budget is LLM evidence-pack tokens** | **(b) Novel composition.** Direct transfer of Hoppe's frame-rate regulation / Nanite's pixel budget. Nobody has framed retrieval this way. |
| Seam/boundary-consistency between coarse and fine views (cut-edge promotion) | **(b) Novel as stated**; a direct steal of Nanite's locked group boundaries. |
| Visibility-driven *streaming* framing | **(c) Hazard.** Primal Space Systems family, priority 2010, live to ~2031 — **scope unverified.** Avoid the phrase publicly until cleared. |
| Material-grouped hierarchical LOD tiles | **(c) Cesium US10872469B2** — but inapplicable to us (no triangles, no materials). |
| "Mutable multilevel graph representation" | **(c) Oracle US9734607B2** — **unverified**; likely MVCC, not LOD. Do not adopt the phrase before reading it. |

---

## 5. What specifically breaks at 3 billion nodes

- **Arithmetic first, and it is the hardest constraint in the plan.** 3×10⁹ vectors × 768 dims × 4 B =
  **~9.2 TB raw**. DiskANN's trick is PQ-compressed vectors resident in RAM; even at an aggressive **32 B per
  vector that is ~96 GB — above the 64 GB ceiling**, before adjacency, page map, or BM25. Options are lower
  dimensionality (MRL/Matryoshka truncation), coarser PQ, or per-tenant sharding so no single index is 3 B.
  Our multi-tenant design (one DB pair per workspace) actually saves us here: **no tenant is 3 B; the
  *platform* is.** The talk should say that, or the number is indefensible.
- **32-bit id assumptions.** 3×10⁹ > 2³¹. hnswlib labels are 32-bit; bm25s builds in RAM. Both cap out well
  before 3 B and must be sharded, not scaled.
- **"4–8 hops" is meaningless without a pruning rule.** At average degree 10, an unpruned 8-hop neighbourhood
  is 10⁸ nodes — a third of the graph. So "8 hops in milliseconds" is either trivially true (aggressively
  pruned) or false. **This is exactly why the LOD/error-budget framing is the right pitch and the hop count is
  the wrong pitch.** Bound the *frontier width*, not the depth.
- **I/O shape, not I/O volume, is the wall.** 8 strictly dependent 4 KB NVMe reads ≈ sub-millisecond; a
  10,000-node frontier per hop is ~10⁴ reads per hop and lands in the tens of milliseconds even at high queue
  depth. (*Order-of-magnitude from device spec sheets, not measured this session — low confidence.*) The
  design consequence is that pages must be co-located so one read serves a whole cluster, which is exactly
  Nanite's "cluster into 128 KB pages by spatial locality."
- **Buffer-pool fragmentation across tenants.** N workspaces × a private page cache each is the wrong shape;
  a **shared, tenant-tagged buffer pool with per-tenant admission** is required, and it is a new place for an
  isolation leak — our current isolation is a single contextvar with no per-row scoping.
- **Build cost.** GOrder-class reordering and a coarsening hierarchy over 3 B nodes are offline jobs measured
  in hours; PotreeConverter's ~6–9 M points/s is a useful yardstick for what a tuned out-of-core hierarchy
  build actually achieves.
- **Accuracy must be proven, not asserted.** "No retrieval accuracy loss" is a *measurement*, and our current
  evidence (nDCG@10 0.846 at 31 ms on 22.6 k nodes) is five orders of magnitude away from the claim.

---

## Sources

Nanite: Karis/Stubbe/Wihlidal, *A Deep Dive into Nanite Virtualized Geometry*, SIGGRAPH 2021 Advances
(advances.realtimerendering.com/s2021/) · Epic UE docs · thecandidstartup.org Nanite pipeline analysis.
Virtual texturing: Barrett, GDC 2008 *Sparse Virtual Texture Memory* (silverspaceship.com/src/svt/) ·
MegaTexture (Wikipedia). Visibility: Teller & Séquin, SIGGRAPH '91. LOD: Hoppe, SIGGRAPH '97 +
**US6108006 (expired 2017-04-03)**, US6137492. Point clouds: Schütz et al., Potree / *Fast Out-of-Core Octree
Generation*, CGF 2020. Graph compression: Boldi & Vigna, WWW 2004; Brisaboa/Ladra/Navarro, SPIRE 2009.
Out-of-core graphs: FlashGraph FAST '15, GridGraph ATC '15, Mosaic EuroSys '17. Reordering: GOrder, VEBO,
Lucia IISWC '18. Hierarchies: Geisberger CH 2008; Abraham et al. Hub Labeling. ANN: DiskANN, NeurIPS 2019
(microsoft.com/research). Retrieval LOD: GraphRAG, arXiv 2404.16130. Patents: Google Patents —
US6108006, US6137492, US6650333B1, US6677952B1, US7710425B1, US9734598B2, US10726611B1, US10872469B2,
US10437883B2, US11734076B2, US9734607B2 (unverified), US9472019/US9171396B2/EP2589023B1 (unverified),
US12008332B1; plus assignee/keyword sweeps returning zero blocking families.
