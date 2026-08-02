# 22 — Dynamic graph storage: staying fast while the graph is written continuously

**Question:** our KG grows on every integration sync and every scrape. What storage structure absorbs
continuous writes without a rebuild, at 2–3B nodes, on 24–64 GB RAM + NVMe, without losing k-hop
retrieval quality? All numbers below are from primary sources and are cited inline.

---

## 1. The literature is unanimous on one thing, and it is bad news

Every peer-reviewed dynamic graph store is an **in-memory** design measured on a machine with 1–3
orders of magnitude more RAM than we have. Aspen's headline result — the 3.5B-vertex Hyperlink2012
graph — ran on a *72-core, 1 TB RAM* Dell R930 (Aspen §7, Experimental Setup). Its memory table is the
single most important number in this entire literature for us:

| Graph (Aspen Table 1) | Vertices | Edges | Flat snapshot | Aspen (diff-encoded) |
|---|---|---|---|---|
| Twitter | 41.6 M | 2.41 B | 0.62 GB | 9.42 GB |
| ClueWeb | 978 M | 74.7 B | 14.5 GB | 200 GB |
| Hyperlink2014 | 1.72 B | 124 B | 25.6 GB | 363 GB |
| **Hyperlink2012** | **3.56 B** | **225.8 B** | **53.1 GB** | **702 GB** |

Derived: Aspen stores **3.11 bytes/edge** at Hyperlink2012 scale — genuinely excellent, ~4.7–11.3×
better than uncompressed functional trees (Aspen §7.1). And it still needs 702 GB. Worse, the *flat
snapshot* — just the array of per-vertex tree pointers, no edges at all — is **53.1 GB ≈ 14.9
bytes/vertex**. At our 3B-node target that array alone is ~45 GB, and even a bare 8-byte vertex→offset
array is 24 GB. **The vertex index does not fit in a 24 GB box before a single edge is stored.** That is
the binding constraint, and no compression scheme in this literature addresses it.

For contrast, Stinger self-reports 313 GB for a 268M-vertex / 2.15B-edge RMAT graph = **145
bytes/edge** (quoted in Aspen §7.5). At our scale that is multiple terabytes. Stinger is out.

**Consequence #1:** a monolithic 3B-node structure must be NVMe-resident with a bounded memory-resident
index. **Consequence #2 (higher leverage):** our stack is already *one ArcadeDB database pair per
workspace*. 3B is the **aggregate**; the per-tenant working set is orders of magnitude smaller. The
right architecture is per-tenant graphs that each fit an in-memory-class structure, with cold tenants
paged off NVMe — not one 3B-node global structure. This reframing is worth more than any data-structure
choice below.

---

## 2. The design space, and what it actually costs

Four families, all measured independently by the SIGMOD'25 evaluation paper *Revisiting the Design of
In-Memory Dynamic Graph Storage* (Su et al., arXiv:2502.10959, "DGS-eval" below), which is the only
source here with no system to sell.

**(a) Copy-on-write functional trees — Aspen.** Per-vertex compressed purely-functional tree (C-tree):
chunking (expected chunk size b = 2⁸) + difference encoding of neighbour ids. Single writer,
lock-free multi-reader, strict serializability, snapshot = a root pointer. **~1400 lines of C++**
(Aspen §6) — the only system in this survey that is honestly implementable at our budget.

**(b) Segmented sorted blocks + fine-grained MVCC — Sortledton, Teseo, GTX.** Neighbourhood split into
sorted blocks (|B| = 128–256 optimal; Teseo blocks hold up to 512 edges) indexed by a skip list or
B+-tree/PMA, with per-edge version timestamps and 2PL.

**(c) Per-vertex append log — LiveGraph.** Transactional Edge Log: contiguous, doubling, two timestamps
per edge. Scans are purely sequential; searches are not (unsorted).

**(d) Delta/base (main + delta) — LLAMA, GraphOne, Teseo's ROS/WOS.** A read-optimised base plus a
write-optimised delta merged periodically. This is the SAP-HANA main/delta pattern and the LSM pattern.

### Verified numbers

**Update throughput** (Sortledton VLDB'22 §7.2/§7.4, 56 threads, graph500-24): Sortledton **4.8 M**
checked edge insertions/s, Teseo **3.1 M**, "most other systems achieve less than 500 thousand";
GraphOne 3.4 M *unchecked*. DGS-eval Table 7 (32 threads, single updates, M edges/s) on `lj`: Sortledton
3.45, Teseo 3.40, LiveGraph 3.02, AdjList 2.43, **Aspen 0.20**. Aspen's per-update CoW is 15× worse —
but Aspen wins decisively on batches (DGS-eval §6.3: "Aspen outperforms the other methods when the batch
size exceeds 2⁸"). Aspen batch throughput (Table 6): 2.29e7 edges/s at batch 10⁵, 4.31e8 at batch 2e9;
peak **442 M updates/s** on com-Orkut, **105 M/s** on Hyperlink2012.

**Read slowdown vs static CSR — the number vendors under-report.** Sortledton's abstract claims **1.22×
CSR**. DGS-eval Table 5 (PageRank, seconds) measures, on the same class of workload:

| Dataset | CSR | AdjLst | LiveGraph | Aspen | Teseo | Sortledton |
|---|---|---|---|---|---|---|
| lj | 4.66 | 9.00 | 11.88 | 13.72 | 13.19 | 13.06 |
| ldbc | 20.57 | 28.79 | 34.19 | 44.28 | 90.68 | 48.09 |
| g5 | 20.98 | 29.20 | 55.73 | 43.19 | 38.51 | 48.30 |

DGS-eval's verdict: "**CSR achieves a significant speedup, ranging from 1.2–53.7×, over the best
segmented methods**." Teseo independently measures its own sequential-scan gap to CSR at **≈50%**, rising
to **7×** when logical-identifier translation is required (Teseo §7.4).

**Memory vs CSR — the sharpest contradiction in the field.** Sortledton's paper reports 18 GB vs a
CSR 8.3 GB (**2.1×**) on graph500-24. DGS-eval Table 9 measures RSS with version information:

| | CSR | Aspen | LiveGraph | Teseo | Sortledton |
|---|---|---|---|---|---|
| lj | 0.67 | 3.58 | 6.24 | **30.98** | 4.31 |
| wk | 0.98 | 8.18 | 13.09 | **86.08** | 7.12 |
| tw | 4.11 | 20.20 | 31.98 | **OOM** | 22.04 |

"Aspen consumes **3.3–11.0×** more memory than CSR… the most optimal [fine-grained method] consumes
**4.1–8.9×** more memory than CSR… because 1) they maintain version information for each element, and
2) they leave empty slots in neighbor indexes." Teseo OOM'd on three of eight datasets. **Treat every
published memory-overhead claim as measured without the versioning that production requires.**

---

## 3. Be adversarial: the field's own credibility audit

Teseo's §8 "Remarks" is the most valuable paragraph in this literature, because it re-measures
competitors' published claims on one harness:

> "Stinger claims a throughput of 1.6M edges/sec, LLAMA 5.6M edges/sec, whereas GraphOne 40–50M
> edges/sec. Our measurements … place Stinger at 80k edges/sec, LLAMA at 260k edges/sec, and GraphOne
> at 2.56M edges/sec, all at 5% w.r.t. above results."

**20×, 21×, and ~16× discrepancies.** Teseo also shows GraphOne's headline rate depends on *not* checking
whether an edge exists: "If we were to match the semantics of the other systems … the throughput would
only be **5 edges/sec**." And Teseo itself published an errata (PVLDB 14(11) p2271) correcting a driver
bug that inflated all completion times by ~1 s. GTX (arXiv:2405.01418) reports Sortledton throughput
"degrades to less than 11%" switching from random to timestamp-ordered inserts, and that Teseo
"encountered deadlocks" in concurrent update+analytics runs. **Rule: only trust cross-measured numbers.**

---

## 4. Delta + base, and why an LSM is the wrong shape for k-hop

The definitive cost model is Luo & Carey, *LSM-based Storage Techniques: A Survey* (arXiv:1812.07527),
Table 1, with size ratio T, levels L = ⌈log_T(N/(B·P) · T/(T+1))⌉:

| Policy | Write | Point lookup (zero/non-zero) | **Short range** | Long range | Space amp |
|---|---|---|---|---|---|
| Leveling | O(T·L/B) | O(L·e^(−M/N)) / O(1) | **O(L)** | O(s/B) | O((T+1)/T) |
| Tiering | O(L/B) | O(T·L·e^(−M/N)) / O(1) | **O(T·L)** | O(T·s/B) | O(T) |

**An adjacency-list read is a short range query.** So a tiered LSM multiplies *every hop of every
traversal* by T (typically 10), and inflates space by O(T). A 4–8 hop query is 4–8 short range queries
per frontier node. With L≈4–5 at our scale, leveling costs ~5 page reads per adjacency and tiering ~50.
On commodity NVMe (~80 µs QD1, but 500k–1M IOPS at depth — general hardware figures, low confidence),
per-hop latency is **IOPS-bound, not latency-bound**: cost ≈ (frontier × I/Os per adjacency) / IOPS.
A 1000-node frontier at 5 I/Os each is 5k I/Os ≈ 10 ms at 500k IOPS; at tiering's 50 I/Os it is 100 ms.
**Leveling or single-delta only; never tiering. And the traversal engine must issue thousands of
concurrent reads asynchronously**, or the QD1 latency dominates and the budget is blown.

The graph-specific evidence against many delta levels is brutal. LLAMA creates a delta level per batch;
Teseo measured **~80–90 delta levels** after two hours and "a difference of up to **9× for a complete
scan** of the graphs between the scenarios with no deltas and when the deltas were created". LLAMA's
delta footprint provided "only up to **four hours** of usage in our configuration", and "the authors
suggest merging all deltas together and **rebuilding the whole database** from time to time" — precisely
the failure mode this brief exists to avoid. Sortledton's mixed insert/delete experiment: Teseo 11 min,
Sortledton 14 min, LiveGraph 135 min, Stinger 6 h 40 m, GraphOne >10 h, **LLAMA OOM**.

The correct reading: **one delta level, merged eagerly**, is the HANA/Teseo-ROS-WOS shape and gives read
amplification of exactly **2** (base + delta) per adjacency, forever. This is a design choice, not a
tuning knob, and it is the single most important one in this document.

---

## 5. Snapshots and MVCC: coarse-grained wins for our workload

Our read workload is a **long-running investigation traversal**, concurrent with a batch write pipeline.
Two models exist:

- **Fine-grained (per-edge timestamps + 2PL)** — Sortledton, Teseo, LiveGraph, GTX. DGS-eval §6.2.1:
  "G2PL causes a **2.0–5.7× slowdown in scan operations**, while Aspen's performance remains unaffected."
  §6.2.3: with 31 readers and 1 writer, write throughput falls to **31.75–46.58%** of the reader-free
  rate. Plus the 4.1–8.9× CSR memory above. LiveGraph's two timestamps per edge "triples the memory
  consumption and hurts the scan performance" (Sortledton §1).
- **Coarse-grained CoW/epoch (single writer, many readers)** — Aspen, LLAMA. A snapshot is a root
  pointer; readers are never blocked or delayed; strict serializability. Cost: per-*single*-update
  throughput is 15× worse, and insert latency is 100–300 µs (DGS-eval Fig 16) — irrelevant when writes
  arrive as batches, which ours do.

**Verdict: coarse-grained epoch snapshots.** A batch-written KG serving long analytical readers is
exactly Aspen's design point, and the measured penalty of fine-grained MVCC (scans 2–5.7× slower,
memory 4–9× CSR) is paid on the operation we care about most. Reference-counted / epoch reclamation of
retired base segments gives an investigation a stable graph for its whole lifetime for free.

---

## 6. Vertex ordering under churn — the honest answer

**No published streaming system does Gorder-style locality reordering online.** Terrace states the
problem directly: they randomly relabel static graphs "to model the dynamic streaming graph setting"
because "reordering is more difficult in streaming graphs because **a good ordering may change with the
stream of edges**". DGS-eval notes "existing methods incrementally assign vertex IDs from 0", i.e.
arrival order. Teseo keeps a *sort* order (a PMA keyed by vertex id) — not a locality order — and pays
"up to 7×" for translating external to dense logical identifiers.

The measured consequence of losing locality is real but bounded: DGS-eval Table 4 shows segmented
indexes incur more L1/L2/LLC and DTLB misses and ~1.5–10× more instructions than continuous storage on
ScanNbr; and Table 8 shows scans **saturate memory bandwidth** (56–58 GB/s of a 60 GB/s ceiling at 16–32
threads). Locality is the whole game for scans.

**Proposal (design, not literature — mark as unverified):** do not reorder online. The compactor
already rewrites a base segment; make that the reordering opportunity. Apply a locality permutation
*within* the segment being rewritten, publish the new id→slot map with the new epoch, and never touch
segments not being compacted. This converts "periodic offline recompaction" into a property of a
mechanism we need anyway, and keeps the hot delta unordered and cheap.

---

## 7. What to build in ~2k lines

Aspen's C-tree is **~1400 lines** and is the existence proof that this is tractable. Sortledton
explicitly justifies itself over Teseo on the grounds that Teseo "imposes a significantly more complex
design than us … without demonstrating advantages in performance". GTX's four block states +
consolidation worker + cooperative GC is not a 2k-line artifact.

**Recommended shape for our stack** (per workspace, layered over ArcadeDB as the system of record):

1. **Base**: immutable, sorted, delta-encoded CSR segments on NVMe, `mmap`'d, no per-edge versioning.
   Budget ~3–4 bytes/edge (Aspen's measured rate), segment ≈ a few MB (Teseo's "fat" leaves are MBs, not
   4 KB pages, precisely to make scans sequential).
2. **Delta**: per-vertex sorted block list in RAM, |B| = 256 (the measured optimum in both Sortledton
   and DGS-eval), plus a tombstone set. Bounded to a fixed fraction of base; exceeding it triggers merge.
3. **Read path**: two-way merge of base + delta. Read amplification is 2, always.
4. **Concurrency**: single writer, epoch/CoW snapshots, reference-counted segment retirement. No
   per-edge timestamps.
5. **Compactor**: background segment rewrite; carries the optional locality permutation.
6. **Vertex index**: a dense dynamic array where ids are dense (DGS-eval §6.1.1 measured a dynamic array
   at **2.6×** the search throughput of a hash table and **two orders of magnitude** over an AVL tree,
   and 4× on scans) — but this array is the 24–45 GB item at 3B nodes, so it must be per-tenant and/or
   paged.

**Do not build:** tiered LSM (T× on every hop), per-edge MVCC (2–5.7× scan slowdown, 4–9× CSR memory),
multi-level snapshot deltas (9× scan slowdown at 80 levels, rebuild required), Stinger-style linked
blocks (145 bytes/edge).

**Do not regress what works.** Our measured nDCG@10 0.846 at 31 ms comes from a *fused* dense+BM25+graph
retriever; the graph leg is weighted 0.3. Storage churn threatens the ANN and BM25 indexes at least as
much as the adjacency — neither hnswlib nor bm25s absorbs deletes gracefully — and that is out of scope
here but is the same base+delta problem in a different index. Solve it once, the same way.
