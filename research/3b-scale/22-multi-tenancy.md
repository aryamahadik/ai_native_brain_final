# 22 — Multi-tenant isolation and index economics at 3 billion nodes

> ⚠️ The task specified the output path `undefined/22-multi-tenancy.md` — a broken template variable.
> Written here instead. Every number below is either measured on our own stack (marked **MEASURED**)
> or carries its primary source. Vendor claims are flagged as such.

---

## 1. The measurement that decides the architecture

Before reading any paper I measured what our current model — one ArcadeDB **database pair per workspace** —
actually costs. On the live container, `ws_epic_kg` contains **0 `kg_nodes`** and still occupies:

| **MEASURED** (docker `arcadedb`, 16 DBs resident) | value |
|---|---|
| Empty workspace pair on disk (`ws_epic` + `ws_epic_kg`) | **47 MB + 50 MB = 97 MB** |
| Files on disk for that pair | **271 + 244 = 515** |
| Open file descriptors, whole process / 16 DBs | **3,066 → ~192 fds per DB, ~384 per tenant** |
| A populated pair (`ws_atmosphor`) | 336 MB, 512 files |
| `atmos_kg` (22,607 nodes, 12,956 signals) | **7.74 GB** |

That 97 MB / 515 files is a **schema-clone floor paid per tenant before a single node exists**
(`auth/workspaces.py::_provision_blank_dbs` clones ~87 types). Extrapolated:

| tenants | empty-schema disk | files | file descriptors |
|---|---|---|---|
| 1,000 | 0.10 TB | 0.52 M | 0.38 M |
| 10,000 | **0.97 TB** | 5.15 M | 3.84 M |
| 100,000 | **9.70 TB** | 51.5 M | 38.4 M |

**The fd ceiling is the hard wall.** At the container's `ulimit -n` of 1,048,576 the model dies at
**~2,730 tenants**; on a host with the common 65,536 default it dies at **170**. Nothing about node
count enters this — it is pure per-tenant fixed cost.

This lands exactly where the industry lands. Qdrant's docs cap **1,000 collections per Cloud cluster**
and state it is "not recommended to create more than a thousand dedicated Shards per cluster"
([Qdrant multitenancy](https://qdrant.tech/documentation/manage-data/multitenancy/)). Pinecone caps
**namespaces per index at 100,000** (Standard/Enterprise), 1,000 on Builder
([Pinecone limits](https://docs.pinecone.io/reference/api/database-limits)). The gap between those two
numbers is the whole answer: **~1,000 is the ceiling for a *dedicated physical partition*; ~100,000 is
the ceiling for a *logical namespace* inside a shared physical store.** Our DB-pair is a dedicated
physical partition. **Budget for 1,000 tenants, not 10,000.**

---

## 2. Why filtered-ANN cannot replace per-tenant partitioning (the γ = 1/s_min trap)

The obvious alternative — one shared index, `tenant_id` as a filter — collides with a fact the
filtered-ANN literature states explicitly but that is easy to miss.

**ACORN** ([arXiv:2403.04871](https://arxiv.org/abs/2403.04871), SIGMOD'24) reports 2–10× higher QPS than
Filtered-DiskANN/NHQ on prior benchmarks and ">1,000× at scale on a 25-million-vector dataset". But its
core parameter is defined as **γ = 1/s_min**, where s_min is the minimum predicate selectivity to serve,
and the paper says plainly that "**ACORN's indexing time and space footprint increase proportionally to
γ**", with the runtime rule: *"if the estimated predicate selectivity of a given query is greater than
1/γ, search the ACORN-γ index, otherwise pre-filter."*

The tested selectivities were **0.069–0.26** (γ = 12 for LAION, γ = 80 for TripClick). Tenant selectivity
is 1/T. At 1,000 tenants s = 0.001 — **69× below the lowest selectivity ACORN evaluated**; at 10,000
tenants, 690× below. Serving that from the graph would require γ ≈ T, i.e. a 1,000–10,000× blow-up of an
index that at γ = 12 is already "at most 1.3× larger than HNSW". **ACORN's own cost model routes
tenant-scoped queries to pre-filtering.** So does the shape of the design space: the ETH Zurich FANNS
survey ([Iff et al., 2025](http://htor.inf.ethz.ch/publications/img/2025_iff_fanns_benchmark.pdf)) puts
it in one sentence — *"Pre-filtering is most efficient when selectivity is low… graph traversal with
in-filtering may fail due to a sparsely connected or disconnected graph."*

That survey is also the strongest available warning about betting on these algorithms at scale. On a
**2.7 M × 4,096-d** corpus — trivially small next to 3 B — **4 of 7 methods needed source patches to run
at all** (int32 overflows in UNG, CAPS, NHQ-KGraph; Filtered-DiskANN exceeded node memory by storing two
index copies), and **Filtered-DiskANN, CAPS and UNG "fail to reach more than 25% recall"** on it despite
working at 100 K. Build time "increased by roughly an order of magnitude" for a 27× data increase *while
using 9× more threads* — i.e. **super-linear build cost**, confirmed by my own measurement below.

**Conclusion: at 3 B nodes across many tenants, the tenant boundary must be a partition, not a predicate.**

---

## 3. The counter-example, and why it does not apply to us

**Curator** ([arXiv:2401.07119](https://arxiv.org/abs/2401.07119)) is the best paper on this exact
question, and its headline numbers are the ones to quote: on YFCC100M/CLIP, **per-tenant indexing is
37.2× faster than metadata filtering but consumes 10.1× more memory**; Curator itself uses **7.9–8.7×
less memory than separate HNSW** while being only 3.3–4.7× slower than PT-HNSW, and **32.9–54.6× faster
than metadata filtering** (1,000 tenants on YFCC100M, 100 on a 2.3 M arXiv set, Xeon Gold 5215/256 GB).

**Be adversarial about applying it.** Curator's memory win comes overwhelmingly from *de-duplicating
vectors shared across tenants* — in YFCC100M "each vector is accessible to around 10 tenants… some
shared among up to 100". Our tenants are **strictly disjoint workspaces**; no signal is shared. The 10.1×
duplication tax **does not exist for us**. What does exist for us is the fixed per-index overhead —
the 97 MB / 515 files / 384 fds measured above — which Curator does not model at all. So Curator's
conclusion ("shared tree, per-tenant subtrees") is right for *overlapping* tenancy; for *disjoint*
tenancy the correct read is the opposite: **per-tenant indexing is nearly free in bytes and expensive
only in file/handle/process overhead** — an engineering problem, not an algorithmic one.

---

## 4. What actually fits: the 3 B arithmetic on 24–64 GB

**MEASURED**, hnswlib 0.8, 768-d, M=32, ef_construction=200, cosine, on this box:
**index file = 3,348 bytes/vector** (1 K and 20 K both, so it is exact) = 3,072 B raw fp32 + **276 B of
graph**. Build rate **528 vec/s at N=1 K falling to 166 vec/s at N=20 K** single-threaded — the drop is
the super-linear build cost the FANNS survey saw. *(Rate is low-confidence: this machine runs the
FastAPI server + Next dev server and CLAUDE.md §0aq/§0as/§0bm document load-average 20–97 corrupting
wall-clock here. The bytes/vector figure is deterministic and trustworthy.)*

| footprint | 1 B nodes | 3 B nodes |
|---|---|---|
| flat HNSW (fp32 + graph) | 3.35 TB | **10.04 TB** |
| fp32 vectors alone | 3.07 TB | 9.22 TB |
| int8 SQ vectors | 0.77 TB | 2.30 TB |
| 1-bit binary codes | 0.096 TB | **0.288 TB** |
| HNSW edges alone | 0.28 TB | 0.83 TB |
| KG edges as CSR @ **4.91 edges/node MEASURED** (111,047/22,607) | 0.028 TB | **0.083 TB** |
| embeddings in our current **JSON-6dp** encoding (§0az: 7,964 B/vec) | 8.0 TB | **23.9 TB** |

Two conclusions fall straight out.

**(a) HNSW is disqualified at 3 B on this hardware, and not marginally.** 24 GB RAM holds **7.2 M**
flat-HNSW vectors (0.24 % of 3 B); even edges-only is 0.83 TB, 13–35× the RAM budget. 64 GB holds 19 M.
Even 256 GB holds 76 M. Only **binary codes fit**: 24 GB → 250 M codes, 64 GB → 667 M. This is precisely
why turbopuffer chose **SPFresh** (centroid-based) over HNSW — their architecture doc says a centroid
index "works well for object storage as it minimizes roundtrips and write-amplification, compared to
graph-based indexes like HNSW or DiskANN" ([turbopuffer architecture](https://turbopuffer.com/docs/architecture)).
A 3 M-centroid index over 3 B vectors is 288 MB binary / 9.2 GB fp32 — that fits in 24 GB. **The
centroid/IVF family is forced, not chosen.**

**(b) Fix `BRAIN_VECTOR_FORMAT` before anything else.** §0az measured JSON-6dp at 7,964 B/vector vs
base64-float32 at 4,100 B — and the default is still `json`. That is a **2.6× storage tax = 14.7 TB of
pure waste at 3 B nodes**, and the flip is already implemented and reversible on a live DB.

**(c) The KG graph itself is not the problem.** 14.7 B edges as CSR is **83 GB** — one NVMe drive.
Vectors are ~110× the graph. Any "3 B node" cost conversation is a *vector* cost conversation.

---

## 5. Object storage, and the k-hop problem nobody in the vector literature has

turbopuffer's published numbers (1 M × 768-d):

| | cold | warm |
|---|---|---|
| vector search p90 ([blog](https://turbopuffer.com/blog/turbopuffer)) | **444 ms** | **10 ms** |
| vector search p50 ([architecture doc](https://turbopuffer.com/docs/architecture)) | **874 ms** | **14 ms** |
| BM25 1 M docs p90 | 285 ms | 18 ms |
| write p50, 500 kB batch | — | 165 ms |

**Adversarial note:** the marketing blog quotes 444 ms **p90** while the architecture doc quotes 874 ms
**p50** for a nominally comparable workload — a 2× discrepancy in the same vendor's own docs. Their
stated roundtrip cost is also internally inconsistent (~100 ms/roundtrip in the architecture doc, "~250 ms
p90 for <1 MB requests" in the blog). Treat cold as **0.4–0.9 s**, not 444 ms. The scale claims
(4 T+ documents, 25 k+ QPS, Cursor "95 % cost reduction") are unaudited vendor marketing.

**The part that matters for us and that no vector-DB benchmark covers:** a cold *vector* query costs a
**fixed 3–4 roundtrips** because SPFresh is a 2-level index. A **4–8-hop graph traversal is 4–8
sequential, data-dependent reads**. At 100 ms/roundtrip that is **0.4–0.8 s of pure round-trip latency**,
and on S3 Standard (50–150 ms+) it is 0.4–1.2 s. Hop count multiplies where vector search does not.

Two escapes, and we should take the second:

1. **S3 Express One Zone** — AWS states consistent single-digit-millisecond first-byte latency, **up to
   10× faster than S3 Standard**, 2 M reads/s per directory bucket
   ([AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-express-performance.html)). 8 hops ×
   ~7 ms ≈ 56 ms — viable, at a storage premium.
2. **Never traverse on object storage.** At 4.91 edges/node a **1 M-node tenant's entire CSR adjacency is
   27.6 MB** — one ranged GET, then all 8 hops run at RAM speed. **One roundtrip regardless of hop
   count.** The adjacency is 1/110th the size of the vectors; ship it whole, page the vectors.

That is the single most important design consequence in this document.

---

## 6. Cost model — $/month per billion nodes

Using turbopuffer's published $/TB-month tiers (RAM+3×SSD $3,600 · RAM-cache+3×SSD $1,600 · 3×SSD $600 ·
S3+SSD-cache $70 · S3-only $20) applied to the footprints above, cross-checked against our own
**i4i.8xlarge** figure (32 vCPU, 256 GiB, **2 × 3,750 GB NVMe**, 3-yr RI **$1.270/hr = $927/mo → $124/TB-month
all-in including compute**; [AWS i4i](https://aws.amazon.com/ec2/instance-types/i4i/),
[Vantage](https://instances.vantage.sh/aws/ec2/i4i.8xlarge)):

| per **1 B nodes** | fp32+HNSW (3.35 TB) | int8+CSR (0.80 TB) | binary+CSR (0.12 TB) |
|---|---|---|---|
| All-RAM (today's model) | **$12,054** | $2,864 | $445 |
| RAM cache + 3×SSD | $5,357 | $1,273 | $198 |
| 3× NVMe | $2,009 | $477 | $74 |
| **S3 + NVMe cache** | $234 | **$56** | **$9** |
| S3 cold only | $67 | $16 | $2 |
| own i4i 3-yr RI, 3 copies | $1,246 | $296 | $46 |
| **S3 Vectors @ $0.06/GB-mo** | $201 | $48 | $7 |

**S3 Vectors** ([AWS pricing](https://aws.amazon.com/s3/pricing/)): **$0.06/GB-month**, **$2.50/M queries**,
PUT $0.20/GB, data-processed $0.004→$0.0004/TB by tier. Limits
([AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)): **2 B vectors/index,
10,000 indexes/bucket, 10,000 buckets/region, ≤4,096 dims, 2 KB filterable metadata, 1,000 write-req/s/index**,
and a stated **100 ms lowest *warm* latency** — AWS positions it for "infrequent query workloads". It is
**exactly a cold-tenant tier and nothing else**: 100 ms warm is 3× our current 31 ms p50 budget.

**Headline: 3 B nodes, int8, S3+NVMe cache ≈ $170/month of storage** vs **≈ $8,600/month all-RAM** — a
**50× spread** driven entirely by tier and quantization, not by algorithm.

---

## 7. What actually prevents cross-tenant leakage

Our current guarantee is **a contextvar**. CLAUDE.md §0x records that this has already failed in
production-shaped ways: every subprocess (`investigate_all`, `chat_lookup`, `brain.run_all`,
`deep_investigate`, `kg_worker`) had to be individually patched to pass `BRAIN_DB=_active_kg_db_name()`
because *"investigations read the GLOBAL KG — the biggest leak"*; the webhook receiver had to capture
`kg_db` at enable time; `activity`'s daemon thread had to re-bind it. A contextvar is a **convention that
fails open on every new execution context** — thread, subprocess, daemon, unauthenticated webhook.

A namespace model is strictly stronger, and this is the under-appreciated security argument for it:
**when the tenant id is part of the physical object key, a query that does not name a tenant cannot
address any bytes at all.** Pinecone describes namespaces as "hard partitions on your data"; Qdrant's
`is_tenant: true` co-locates a tenant's vectors so the tenant is a *storage layout* property, not only a
predicate. Mis-addressing then becomes a *wrong file open* — auditable, loggable, testable — rather than
a mis-evaluated boolean, which is silent and returns plausible results.

Three hardening rules that follow:

- **Per-tenant DEK on each segment.** A mis-routed read fails with a decrypt error instead of returning
  another tenant's data. Converts a silent leak into a crash. Cheap; do it.
- **Never post-filter for tenancy.** Post-filtering returns candidates *before* the predicate is applied;
  any bug or early-return leaks. In-filtering/pre-filtering enforce at the node.
- **Recall loss is tenant-dependent and silent.** With a shared filtered index, a tenant whose vectors sit
  in a sparse graph region gets systematically worse recall than a large tenant, and nothing reports it.
  With per-tenant segments, recall is measurable per tenant. This is an accuracy argument for partitioning
  that is usually framed as a performance argument.

---

## 8. Recommendation

Move from **database-per-tenant** to **namespace-per-tenant over a shared, tiered store** — the model
Pinecone, turbopuffer and Qdrant-1.16 tiered multitenancy all converged on independently:

1. **Tenant = an object-storage key prefix**, not an ArcadeDB database. Kills the 97 MB / 515-file /
   384-fd floor; raises the ceiling from ~1,000 to ~100,000 tenants (Pinecone's demonstrated number).
2. **Tiering: RAM (binary codes + centroids) → NVMe (int8 + CSR) → S3 (fp32 + cold segments).**
   The residency unit is a *tenant segment*, not a global index.
3. **Wake a cold tenant with ONE ranged GET of its CSR adjacency + centroid head** (27.6 MB per 1 M
   nodes), then traverse in RAM. Budget 0.4–0.9 s cold, ~10–30 ms warm.
4. **Keep per-tenant indexes for large tenants, share a segment for small ones** — Qdrant's tiered model,
   promotion threshold **~20,000 points**, dedicated shards capped at 1,000.
5. **Flip `BRAIN_VECTOR_FORMAT` to base64 now** (2.6×, already built, reversible).
6. **Do not adopt Filtered-DiskANN, ACORN or CAPS for tenancy.** Their own cost models route
   tenant-selectivity queries to pre-filtering, and three of them fail below 25 % recall at 2.7 M vectors.

**Open, and honestly unmeasured:** actual cold-wake latency for *our* traversal on S3 (never tested);
whether ArcadeDB can serve a namespace model at all, or whether the KG must move to a custom
segment format; and the per-tenant BM25 (`bm25s`) build cost, which I did not measure.
