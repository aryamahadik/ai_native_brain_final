# Recon: identifying and reverse-engineering the "graph engine breakthrough" talk

**Status: company IDENTIFIED with high confidence.** Everything below separates (a) what I verified
from primary sources this session, (b) my own arithmetic, and (c) things I could not verify.

---

## 1. The identification

**Company: Evokoa (evokoa.com). Product: Polygres (polygres.com). Open-source engine: `pgGraph`
(github.com/Evokoa/pgGraph).**

Evidence chain, all fetched this session:

1. A Google search for the exact idiom `"path explosion" "graph database" hops` surfaced a **Founders,
   Inc.** LinkedIn post (`/posts/foundersinc_they-gave-frontier-models-a-1-billion-token-activity-7489067710601961472-yc0a`)
   whose snippet reads verbatim: *"Most graph databases can handle up to six hops, after which they
   will experience a problem known as path explosion … graph database to run on a …"* — i.e. the exact
   sentence in our transcript. This is the same talk.
2. Fetching that post returns the auto-transcript naming the product **Polygres**, with the URL rendered
   by the transcriber as **"polygraphs.com"**, the open-source line *"As of today, the engine behind our
   product is fully open source"*, and *"just one click"* to install.
3. `polygres.com` confirms: tagline **"A context window the size of your database."**, components
   **pgGraph** ("Multi-hop traversal, shortest paths, and relationship search over the tables you
   already have") and **pgContext** ("Ten ways to search, one engine"), links to
   `github.com/Evokoa/polygres-sdk`, `docs.evokoa.com/polygres`, and *"Built by Evokoa"*.
4. `github.com/Evokoa/pgGraph` — *"Open-source graph database superpowers for your existing Postgres
   data."* Rust + **pgrx**, PostgreSQL **14–18**, extension name `graph`, PGXN name `pgGraph`,
   v1.0.0. GitHub API: **775 stars, 68 forks, created 2026-05-13, last push 2026-08-02, repo 5,457 KB,
   6 open issues**, default branch `main`.

**On the garbled domain.** "colleagues.com / kolleeg.com" is ASR mangling of **polygres.com**
(`pol-ee-gres` → `kol-ee-gs`; p→k plosive substitution plus a dropped /r/). An independent transcriber
of the same talk produced "polygraphs.com". Note the two transcripts also disagree on details our brief
treats as data: ours says *"3x speed"* and *"16-inch laptop"*; the Founders Inc. transcript says
*"five time speed"* and *"16GB laptop"*. **Do not treat any number spoken in that talk as a
measurement.**

Ruled out with evidence: **HelixDB** (helix-db.com is "The Database for AI Memory", now explicitly
*"BUILT ON OBJECT STORAGE"* with gateway/writer/reader nodes and a cloud cache-SSD tier — a
cloud-first, not laptop-first, story; no Wikipedia/blockchain demos on the page). **Kùzu**, **TuringDB**
(explicitly *in-memory*, C++), **Memgraph** (in-memory), **PuppyGraph**, **Graphify Labs** (YC S26,
a code-KG builder, tree-sitter + Leiden, not a storage engine), **Cognee/Zep/Graphiti** (frameworks over
other people's engines). None matches "the engine behind our product is fully open source, as of today".

---

## 2. What the engine actually is (from the README, verbatim)

pgGraph is **not a graph database**. It self-describes as *"a cache-friendly graph execution layer for
data that already lives in your ordinary relational tables"* and *"a rebuildable graph index"*.
Postgres stays the source of truth. Four load-bearing mechanisms:

- **CSR adjacency.** It compiles relationships into *"compressed sparse row (CSR) edge stores"* where
  *"a node's neighbors are stored as a contiguous array slice"*, replacing recursive SQL joins with
  array indexing.
- **The traversal loop.** *"Once coordinate resolution occurs in SQL, the engine streams CSR neighbors,
  checking compact `u8` edge-label IDs, typed `FilterIndex` values, tenant bitmaps, active bits, and
  sync overlays."*
- **The "lightweight map" = an mmap'd artifact.** *"Persisted `.pggraph` artifacts are written
  atomically"* and the engine *"mapped immutable forward graph arrays and the resolution index
  read-only"*, so the OS page cache can *"share those physical pages across isolated PostgreSQL backends
  without copying the base graph into each backend's Rust heap."*
- **Path explosion is handled by truncation, not by algorithms.** *"explicit circuit breakers: depth
  limits, visited-node tracking, frontier limits, pagination, and strict OOM/memory safeguards."*

Polygres wraps this with **pgContext**: *"graph, vector, TSVector full-text, Fuzzy text, and hybrid
retrieval over the same data"*, where *"PostgreSQL remains the source of truth … including `tsvector`,
`pg_trgm`, and `pgvector`-backed retrieval"*, fused in one pass.

### Decoding the talk's metaphors

| Talk | Reality |
|---|---|
| "lightweight map that tells me WHERE the data is, not what's inside" | The `.pggraph` artifact: **topology only** — CSR offset array + neighbour array + `u8` labels + a resolution index. Properties and embeddings never enter it; they stay in Postgres heap / pgvector. This is textbook **semi-external memory**. |
| "arrange your data like a constant stream we call PAGES … compressed to fit inside the CPU cache" | mmap + the OS page cache. Contiguous CSR slices give sequential access and good cache-line utilisation with hardware prefetch. "Compressed to fit inside the CPU cache" is not a real mechanism; the real one is `u8` label IDs and dense ordinals shrinking bytes-touched-per-edge. |
| "video games use level of detail" | **There is no LOD.** Nothing in the README describes a coarsened/multi-resolution graph. It is demand paging. LOD would mean traversing a summarised graph first and refining — a genuinely different (and better) idea than what shipped. |
| "six hops in milliseconds" | Bounded BFS with a **frontier limit**. Milliseconds at 6 hops is achieved by *stopping*, not by *finishing*. |

---

## 3. Adversarial read

**What is genuinely novel:** the packaging. A Rust/pgrx extension that builds an immutable, mmap'd,
process-shared CSR *over tables you already have*, with **tenant bitmaps** in the inner loop
(multi-tenancy in the traversal, not bolted on) and **sync overlays** for post-artifact writes, is a real
engineering contribution and a genuinely good product wedge (no ETL, no second database, one query
plane). Being a Postgres extension means the artifact is shared across backends via the page cache —
that is a nice, non-obvious win.

**What is 40-year-old database engineering:** everything else. Buffer pool + page cache + CSR +
prefetching is not new. Kùzu (CIDR 2023) is a single-node, disk-based GDBMS with *"edges double indexed
and stored in CSR-based adjacency list indices"*, a buffer manager with *"fixed page sizes (4KB)"* and
*"GClock eviction"* — published three years earlier. FlashGraph (FAST'15 / arXiv 1408.0500) already
demonstrated *"a multicore server can process graphs with billions of vertices and hundreds of billions
of edges, utilizing commodity SSDs with minimal performance loss"* by keeping *"vertex state in memory
and edge lists on SSDs"*, hitting *"up to 80% of its in-memory implementation"*. The "500 GB on a
laptop" framing is semi-external memory rebranded.

**What they do not claim, which is the tell:**
- **Zero published benchmarks.** No latency, throughput, hardware, dataset, build time or memory figure
  appears in the README or the docs. The Wikipedia / TRON / Ford / 500 GB / 2-billion-node / "six hops
  in milliseconds" claims exist **only in the talk**. There is nothing to reproduce.
- **No stated scale limit** — no max nodes, edges, or artifact size.
- **No compression detail, no page-size detail** — despite "pages" being the pitch's centrepiece.
- **No vectors in the engine.** ANN is delegated to pgvector. The "graph-vector" story is composition,
  not integration.
- **No distributed story, no write-throughput story, no recall story.** An immutable artifact plus
  "sync overlays" means reads are served from a snapshot of unstated staleness.
- Licence is reported inconsistently — the repo page says Apache-2.0, the GitHub API returns
  `license: Other`. Worth checking before depending on it.

**The claim that should worry us most:** "path explosion solved". It is not solved; it is *bounded*.
Frontier limits + visited sets + pagination give you a fast, **incomplete** answer. Our project's
requirement is explicitly *"loses NO retrieval accuracy vs an in-memory system"* — truncated BFS is the
one design that silently violates exactly that, and nothing in their circuit-breaker list reports how
much was dropped. Compare the principled alternative: Kùzu attacks the same problem with **factorised
intermediate results, `ASP-Join` (accumulate-semijoin-probe) and multiway worst-case-optimal joins**,
which changes the asymptotics rather than cutting the frontier.

---

## 4. Where this design breaks at 3 billion nodes

All arithmetic below is **mine**, with assumptions stated. It is the part of the analysis that matters
for us, because essentially all published work — including Kùzu's own evaluation — is measured 2–4
orders of magnitude below our target.

1. **The resolution index is the first thing to break.** Mapping our 16-byte UUID node ids to dense
   ordinals for 3e9 nodes costs, naively, 3e9 × (16 B key + 8 B value) ≈ **72 GB** — more than the
   entire RAM budget, before a single edge is read. The fix is not a hash map: it is a **minimal perfect
   hash** (≈3 bits/key → 3e9 × 3/8 ≈ **1.1 GB**) or an mmap'd sorted key array with binary search. The
   README names "the resolution index" and says nothing about it. This is the single highest-risk
   undocumented component.
2. **u32 ordinals die at 4.295e9.** At 3B nodes we are at 70 % of the u32 ceiling with no headroom, and
   any edge array must already be u64-indexed (edges ≫ 4.29e9).
3. **Topology alone is ~174 GB.** 3e9 nodes × 8 B offsets = **24 GB**; at average degree 10 → 3e10 edges
   × 4 B targets = **120 GB**; plus 1 B label/edge = **30 GB**. So the founder's "500 GB" is
   arithmetically *coherent* for a graph this size — credit where due — but it also means the artifact
   is 8–20× RAM, i.e. every traversal is an NVMe random-read workload.
4. **"Six hops in milliseconds" cannot be a complete traversal.** At average degree 30, a 6-hop
   neighbourhood is 30⁶ = **7.29e8 nodes**. Even at an optimistic 1M random 4 KiB IOPS, touching that
   frontier is **~729 seconds**. Milliseconds at six hops therefore implies either a very selective
   seed set or aggressive frontier truncation. Both are fine — but they must be *measured*, not
   asserted.
5. **Rebuild cost.** An immutable artifact over 3e10 edges requires a full external sort per rebuild —
   hours — and the "sync overlay" grows unboundedly in between, degrading both correctness and the
   inner loop (every neighbour check consults the overlay).
6. **Postgres is the ceiling.** The traversal may be array-speed, but hydrating properties for the
   surviving nodes is ordinary Postgres tuple access over billion-row tables.
7. **Reality check on who has such graphs.** Sahu et al. (PVLDB 11(4):420–431, 2018; 89 participants
   across 22 products) found **20 participants with >1B-edge graphs**, 27 with >100M vertices, 17 with
   >1 TB uncompressed; from mailing lists, **42 users with 1–10B-edge graphs, 17 with 10–100B, 7 over
   100B**, with two confirming 4B and 30B edges. Crucially, **4 of the organisations with >1B-edge
   graphs have 1–10 employees** — billion-scale is not exotic — and *"scalability is unequivocally the
   most pressing challenge"*. Meanwhile Kùzu's own cyclic-query evaluation tops out at **LiveJournal,
   69M edges** (a 4-cycle at 10 % selectivity takes **531.88 s**, with two baselines timing out) on a
   machine with **2× Xeon E5-2670, 256 GB RAM, 64 GB buffer manager**. Our target has ~40× more *nodes*
   than that benchmark has *edges*.

---

## 5. What we should take, and what we should refuse

**Adopt — the immutable mmap'd CSR artifact.** This is the correct shape of "LazyKG done properly", and
it is the one idea in the talk that is real. Build a per-workspace `.kgtopo` artifact outside ArcadeDB:
dense ordinals, u64 offset array, u32/u64 neighbour array, `u8` edge-type array (we already have
`EDGE_TRUST` weights and materialised `kg_edges.from_node_id/to_node_id/edge_type` from the §0az work —
that is exactly the input). mmap read-only; let the OS page cache do the streaming. Our ACL local-push
PPR is *ideal* for this: it touches O(1/(αε)) nodes, so it is already a bounded-frontier algorithm and
maps onto CSR slices with no redesign.

**Adopt — a minimal perfect hash for node_id → ordinal.** ~1.1 GB at 3B nodes versus ~72 GB for a map.
This is the difference between fitting on the box and not.

**Adopt — topology/property separation, enforced.** Nothing but ordinals, offsets and 1-byte labels in
the hot array. Everything else (labels, `structured_fields`, embeddings) stays in ArcadeDB and is
hydrated only for survivors — which is what LazyKG already does, just less strictly.

**Adapt — their circuit breakers, but instrumented.** Depth/frontier/visited caps are necessary at 3B.
We must not adopt them silently: our §0ba coverage check (three independent retrievers + Chapman
capture–recapture + saturation + leakage) is exactly the instrument that turns "we truncated" into a
reported recall estimate. Truncation without that number is the failure mode this whole project exists
to avoid.

**Build the LOD they only talked about.** We already have half of it: the §1 two-layer graph (topic
layer over the entity/signal layer) *is* a level-of-detail pyramid. The real design is: run PPR on the
coarse topic graph (thousands of nodes, fits in L3), select topics, then descend into the fine CSR only
within that scope. That is genuine LOD and it is a much stronger answer to "path explosion" than a
frontier cap.

**Investigate — factorised / worst-case-optimal joins.** Kùzu's `ASP-Join` and multiway WCOJ operators
are the principled fix for many-hop blow-up. Relevant if we ever need cyclic pattern matching rather
than seed-and-expand retrieval.

**Reject — the vector half at 3B.** This is the number that should reset our plan: 3e9 × 768 dims ×
4 B = **9.2 TB** of float32 embeddings; even 1-byte-per-dim quantisation is **2.3 TB**, and holding a
32-byte PQ code per node in RAM is 96 GB — still over budget. **We must not embed all 3B nodes.** Embed
only retrieval entry points (topics + resolved entities, realistically 1–5 % of nodes), and reach the
rest by graph expansion. Our own §0bh measurement supports this: weighted RRF over dense+BM25+graph beat
dense-only on nDCG@10 (0.846 vs 0.811), so the graph leg is already carrying real recall.

**Reject — moving to Postgres.** Their no-ETL wedge is irrelevant to us; we already build the KG. And
their design does not solve our hard rule (no secondary indexes on `signal_clean`) — it *needs* indexes.

---

## 6. Verification status

**Verified this session:** the Founders Inc. post and its transcript; polygres.com copy; the pgGraph
README architecture quotes; GitHub API repo metadata; the Kùzu CIDR 2023 paper in full (read as PDF);
the FlashGraph and FreshDiskANN abstracts; the Sahu et al. survey (read as PDF, Tables 5–6);
helix-db.com landing copy.

**Not verified — treat as low confidence:** the exact number of the Founders Inc. talk's "500 GB",
"2 billion nodes", "six hops in milliseconds" (spoken claims only, no artefact); the Wikipedia and TRON
demos (mentioned in transcript, absent from repo/docs); pgGraph's licence (conflicting reports);
`.pggraph` binary layout, page size, compression and rebuild cost (undocumented). I also saw search
references to two 2026 papers, *"Samyama: A Unified Graph-Vector Database…"* and *"GraphLake: A
Purpose-Built Graph Compute Engine for Lakehouse"* — **I did not fetch either; do not cite them until
someone does.** The CIDR 2022 mmap-in-a-DBMS critique is relevant here but I did not fetch it this
session, so it is flagged rather than cited.

## Sources

- Founders, Inc. talk transcript — https://www.linkedin.com/posts/foundersinc_they-gave-frontier-models-a-1-billion-token-activity-7489067710601961472-yc0a — 2026
- Polygres — https://polygres.com — 2026
- pgGraph (Evokoa) — https://github.com/Evokoa/pgGraph — 2026
- Polygres docs — https://docs.evokoa.com/polygres — 2026
- HelixDB — https://www.helix-db.com/ — 2026
- Feng, Jin, Chen, Liu, Salihoğlu, *KÙZU Graph Database Management System*, CIDR 2023 — https://www.cidrdb.org/cidr2023/papers/p48-jin.pdf
- Zheng et al., *FlashGraph: Processing Billion-Node Graphs on an Array of Commodity SSDs*, FAST'15 — https://arxiv.org/abs/1408.0500
- Singh et al., *FreshDiskANN* — https://arxiv.org/abs/2105.09613 — 2021
- Sahu, Mhedhbi, Salihoğlu, Lin, Özsu, *The Ubiquity of Large Graphs and Surprising Challenges of Graph Processing*, PVLDB 11(4):420–431 — https://vldb.org/pvldb/vol11/p420-sahu.pdf — 2017/2018
