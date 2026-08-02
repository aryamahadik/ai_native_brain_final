# Chapter: Cost and Energy at 3B, 2026 Prices

## 1. Scope and method

This chapter prices CARTOGRAPH at three tenant scales — 1e6 nodes (a real single-workspace
company-brain, roughly the size of our own live KG), 1e8 nodes (a large multi-year enterprise
corpus), and 3e9 nodes (the design ceiling) — against 2026 market rates for DRAM, NVMe, object
storage, and GPU-hours, then derives energy per query and the RAM/NVMe crossover from our own
measured architecture facts rather than from vendor marketing. Every number below is tagged:
**PUBLISHED** (a sourced quote, listed at the end), **DERIVED** (our arithmetic, shown in full),
or **ASSUMPTION** (a stated modeling choice, e.g. a TCO multiplier, that a reader can swap out).
Nothing here is invented; where a number could not be pinned to a 2026 source it is marked
**UNVERIFIED** and excluded from the final totals.

## 2. The 2026 price environment: the AI boom is inflating its own substrate

Before pricing anything, one fact reframes the whole chapter: **DRAM and enterprise NAND are
both in an acute, AI-driven shortage in 2026.** Server DDR5 RDIMM contract prices rose
55–120% quarter-over-quarter in Q1 2026 as HBM production for AI accelerators cannibalized
standard-DRAM fab capacity — one tracker cites a 93–98% RDIMM contract spike and UK retail
kits up 344% (PUBLISHED, memorymarket.com / ServNet UK / Alibaba Electronics industry pricing
reports, retrieved 2026). Enterprise NVMe is reported at "up to 16x the cost per TB of nearline
HDD," attributed to the same AI-driven NAND demand shock (PUBLISHED, DatacenterDisk Enterprise
Storage Price Index Q1 2026). **The irony is direct and worth stating plainly: the same
industry-wide AI buildout that makes a system like CARTOGRAPH necessary is simultaneously the
reason its own RAM and flash cost more, right now, than they would in a normal year.** Every
$/GB figure in this chapter is a 2026 snapshot inside that shortage, not a stable long-run
number — the sensitivity section returns to this.

## 3. $/GB-month reference prices (2026)

| Medium | Basis | Price | Source (PUBLISHED) |
|---|---|---|---|
| DRAM | Cloud, memory-optimized on-demand (AWS r7g, us-east-1) | **$4.85/GB-month** | r7g.12xlarge $2.5704/hr = $1,850.69/mo ÷ 384 GiB = $4.82; r7g.large $78.18/mo ÷ 16 GiB = $4.89 (economize.cloud / cloud-bench.com, 2026) |
| DRAM | Raw component, 128GB DDR5 RDIMM | **$17.6/GB one-time** (mid of $2,100–$2,400) | memorymarket.com, 2026, "80–120% increase vs. previous quarter" |
| NVMe | Cloud, local-NVMe instance (AWS i4i.xlarge, bundled w/ 4 vCPU + 32GB RAM) | **≈$0.27/GB-month** | $0.343–0.362/hr ($250–264/mo) ÷ 937 GB (economize.cloud / cloudpricer.io, 2026) |
| NVMe | Raw enterprise drive, 15.36TB U.2 | **$0.547/GB one-time** | Kioxia KCMYXRUG15T3, $8,400 (serversupply.com, 2026) |
| Object storage | AWS S3 Standard, us-east-1 | **$0.023/GB-month** | aws.amazon.com/s3/pricing, corroborated by infratally.com / cloudforecast.io, 2026 |
| GPU | H100, on-demand, budget/neo-cloud | **≈$2.00/hr** | consensus of $1.38 (CloudZero), $1.49–6.98 (Intuition Labs), $0.80–7.97 (GPU Tracker), $2.69 (Jarvis Labs), 2026 |
| GPU | H100, on-demand, hyperscaler | **≈$7.50/hr** | CloudZero, explicit AWS on-demand quote, 2026 |
| Electricity | US industrial average | **8.7¢/kWh** | EIA, April 2026 (via MFG Calcs / YCharts EIA series) |

Two derived floors matter more than the raw component prices: amortizing a component over a
36-month refresh (**ASSUMPTION**, standard server depreciation window) gives DRAM capital-only
$17.6/36 = **$0.489/GB-month**, and NVMe capital-only $0.547/36 = **$0.0152/GB-month**. A
second **ASSUMPTION** — a 3x "loaded TCO" multiplier over raw component cost, the common
industry rule of thumb for chassis, power, cooling, redundancy and ops labor over a server's
life — turns these into a *self-hosted* estimate of **$1.5/GB-month DRAM** and
**$0.046/GB-month NVMe**. That multiplier is not sourced from a 2026 benchmark and should be
treated as the weakest number in this chapter; everything downstream is reported as a
cloud-rental figure (the number a reader can actually go pay today) with the self-hosted
estimate as a secondary bookend.

## 4. The embedding job: a rounding error at every scale we tested

CARTOGRAPH's one recurring GPU cost is the initial (and incremental) embedding pass. Two
independent paths converge on the same order of magnitude, which is the useful finding here.

**Path A — self-hosted GPU-hours (DERIVED).** No 2026 benchmark exists for our specific
308M-parameter embedding model's A100 throughput, so this is bridged from two real numbers: a
PUBLISHED general range of 5,000–25,000 embeddings/sec for embedding models on an A100
(enterprisecontextmanagement.com, 2026, likely representative of smaller/faster models than
ours), and our own measured 82 texts/sec on an Apple M-series GPU via MPS (already established
this session). Scaling MPS→A100 by the FP16 compute ratio (A100 ≈156 TFLOPS dense vs. an
M-series GPU in the low single-digit TFLOPS, discounted for the memory-bandwidth-bound nature of
short-sequence batches — **ASSUMPTION**, ~20–30x not the full ~34–68x compute ratio) gives
**≈1,500–3,000 embeddings/sec**, sitting below the general range as expected for a larger model.
At 3e9 nodes that is 1.0–2.0M seconds of GPU time, i.e. **278–417 H100-hours**, costing
**$556–$3,125** at $2–$7.50/hr.

**Path B — commercial embedding API (DERIVED from PUBLISHED prices).** OpenAI
text-embedding-3-small: $0.02 per million tokens (2026). Our own corpus stat
(`normalized_text` averages 89 characters, ≈20–30 tokens) sets a realistic low end; a mixed
corpus with longer documents (tickets, wiki pages) pushes the average toward 100–500
tokens/node. At 3e9 nodes: 25 tok/doc → $1,500; 100 tok/doc → $6,000; 500 tok/doc → $30,000.

Both paths land in the **hundreds to tens of thousands of dollars for the entire 3-billion-node
corpus** — under $0.00001–$0.00028/node either way. Against the storage bill computed below
(thousands of dollars *per month*), a one-time embedding job is noise. This also means
CARTOGRAPH's own streaming/incremental design (only new or changed nodes are re-embedded, not
the whole corpus) is optimizing a cost line that was already small; its real value is latency
and pipeline correctness, not COGS.

## 5. Sizing the resident structures (DERIVED, scaled from our own established anchors)

We do not re-derive bits/edge or the RAM footprint — both are already measured this session
(13.60 gap-bits/edge best ordering, ~26GB topology RAM and 1.8GB MRL-64 centroid RAM at 3e9
nodes). We add one new component: a minimal perfect hash over vertex IDs. RecSplit achieves
**1.61 bits/key** in practice, 1.44 bits/key theoretical (PUBLISHED, arXiv:2212.09562 /
SIAM RecSplit paper), giving ≈0.6GB at 3e9 keys. Scaling all three RAM components linearly
with N (topology and centroid count both scale near-linearly with node count for a fixed
average degree and fixed pyramid branching factor — **ASSUMPTION**) and fixing NVMe payload at
4KB/node (the L0 page size the architecture already targets, holding the full-precision vector
+ RaBitQ postings + text pointer co-located):

| Tier | N | RAM (topology+centroids+MPH) | NVMe payload (4KB/node) |
|---|---|---|---|
| Small | 1e6 | ≈10 MB | ≈4 GB |
| Large | 1e8 | ≈0.95 GB | ≈400 GB |
| Whale | 3e9 | ≈28.4 GB | ≈12 TB |

The ratio is the whole story: at 3e9 nodes, **payload outweighs resident topology 420:1 in
bytes.** That ratio is what makes the RAM/NVMe placement decision below almost mechanical.

## 6. Energy per query: retrieval vs. an LLM call

**LLM reference point (PUBLISHED).** Google reports a median Gemini Apps text prompt costing
0.24 Wh (864 J) as of May 2025, split accelerator 0.14 Wh (58%), host CPU+DRAM 0.06 Wh (25%),
remainder ≈0.04 Wh cooling/overhead — a 33x improvement over May 2024 on Google's own
TPU stack. This is explicitly a *floor*: it is Google's most-optimized infrastructure serving a
short, non-reasoning prompt, not a multi-turn agentic tool-calling session of the kind this
project's own investigation pipeline runs (45–600+ seconds, dozens of model calls) — that would
cost a multiple of 864 J, UNVERIFIED here because no comparable 2026 measurement was found.

**CARTOGRAPH retrieval (DERIVED, engineering estimate, wide error bars).** No multi-tenant QPS
benchmark exists for this session, so the estimate is built system-level rather than from a
fabricated pJ/bit figure: an 8-core commodity retrieval box under sustained load draws roughly
150–250W (typical 1U/2U server envelope — **ASSUMPTION**, not vendor-quoted this session).
Exploiting the io_uring QD≥128 concurrency the L2 layer already uses, and the 31ms single-query
latency measured this session, a sustained throughput of 200–1,000 concurrent QPS per box is
plausible (**ASSUMPTION** — the untested part of this estimate). That gives
**200W / 500 QPS ≈ 0.4 J/query**, with a stated range of 0.15–1.3 J across the assumption bounds.

**Ratio:** CARTOGRAPH's retrieval step costs roughly **three to four orders of magnitude less
energy** than the single median LLM call it feeds evidence into (864 J vs. ~0.2–1 J).
Practically: energy optimization effort belongs in the LLM synthesis call, not in the retrieval
path — retrieval is already a rounding error on the energy ledger, the same shape as its cost
finding in §4.

## 7. The RAM/NVMe crossover — a touch-count argument, not a $/GB curve

The naive framing — "at what $/GB does RAM beat NVMe?" — has no single answer because the two
media are not interchangeable at the same touch rate. The right variable is **touches per
query**, and CARTOGRAPH's own architecture already gives us both operands.

- **Topology** is touched on every hop of every traversal. At 3e9 nodes the ACL local push is
  already established to touch ≈81,000 nodes per query (projected, this session). Even an
  optimistic io_uring random-4K NVMe read at ~75μs/op — itself the already-established "only
  8% slower than sequential" figure — costs 81,000 × 75μs ≈ **6.1 seconds**, a 60x blowout of
  a 100ms budget. A RAM touch at ~100ns costs 81,000 × 100ns ≈ **8.1ms**. There is no price at
  which NVMe-resident topology is viable at this touch rate; RAM residency for topology is not
  a cost optimization, it is the only thing that keeps the query inside its SLA.
- **Payload** is touched only at the tail: the L3 pack depth this project measured as optimal
  (§0bm, ~60 units) means ≈60 NVMe reads per query, ≈60 × 75–150μs ≈ **4.5–9ms** — comfortably
  inside a 100ms budget even stacked on top of the topology walk. Moving payload into RAM would
  buy single-digit milliseconds at **18x (cloud, $4.85 vs. $0.27) to 33x (self-hosted TCO,
  $1.5 vs. $0.046) the storage cost** — DERIVED from §3 — and at 3e9 nodes that is the
  difference between a $3,240/month and a $58,200/month line item for one tenant (12TB × $0.27
  vs. 12TB × $4.85).

So the crossover is not continuous, it is **bimodal, and it is set by touch-count-per-query
relative to the query's latency budget, not by $/GB alone.** Below roughly a few hundred touches
per query at NVMe's ~100μs class latency, NVMe wins on cost with no latency penalty that
matters; above roughly 10,000+ touches per query, only RAM keeps the query inside a 100ms
budget regardless of price. CARTOGRAPH's topology (tens of thousands of touches/query) and
payload (tens of touches/query) sit on opposite sides of that line by roughly three orders of
magnitude — which is exactly why the architecture keeps one in RAM and the other on NVMe, and
this section is the economic proof of that design choice rather than a proposal to change it.

## 8. Total COGS per tenant per month (spreadsheet-grade)

Infra = RAM rent + NVMe rent (cloud-rental basis, §3); self-host column applies the loaded-TCO
figures ($1.5/GB-mo RAM, $0.046/GB-mo NVMe) as the lower bookend. Embedding is amortized over 12
months as a conservative "full annual re-embed" case — the streaming/incremental design (§0aj
of the parent architecture) means most months cost far less than this line, so it is an upper
bound, not a typical month.

| Tier | N | Infra/mo (cloud) | Infra/mo (self-host) | One-time embed (range) | Embed amortized/mo (÷12) | **Total COGS/mo (cloud)** |
|---|---|---:|---:|---:|---:|---:|
| Small | 1e6 | $1.13 | $0.21 | $0.28–$10 | $0.02–$0.83 | **≈$1.15–$1.96** |
| Large | 1e8 | $113 | $21 | $28–$1,000 | $2.3–$83 | **≈$115–$196** |
| Whale | 3e9 | $3,378 | $643 | $556–$30,000 | $46–$2,500 | **≈$3,424–$5,878** |

Adding S3-class durability (a periodic base snapshot at NVMe-payload size, §2's L4 layer):
+$0.09/mo (1e6), +$9.2/mo (1e8), +$276/mo (3e9) — a rounding error at every tier.

**Reading the table.** At 1e6 nodes — the size of a real live company workspace measured this
session — CARTOGRAPH's marginal infrastructure cost is *pocket change*, which validates dense
multi-tenant packing: hundreds of such tenants share one host's fixed costs, not the ~$10/GB-mo
DRAM they'd individually be billed for a dedicated instance. At 3e9 nodes the number that
dominates is NVMe payload rent (**$3,240 of the $3,378 cloud total, 96%**) — not RAM
(**$137.7, 4%**), not GPU-hours (embedding amortized to $46–$2,500/mo), not object storage.
**The dominant cost line at the design ceiling is exactly the one the architecture chose to put
on the cheap medium.**

## 9. Sensitivity: what would break this model

Three assumptions carry the most risk, in order:

1. **The 2026 DRAM/NAND shortage (§2) may not persist.** If component prices revert toward
   pre-2026 baselines (UNVERIFIED here — no 2024/2025 comparison point was pinned this session),
   every $/GB-month figure in §3 falls, and the RAM/NVMe cost ratio narrows — which only
   *reinforces* §7's conclusion, since it makes the already-cheap NVMe leg cheaper still without
   changing the touch-count argument for keeping topology in RAM.
2. **GPU pricing has 10–23x vendor variance** (PUBLISHED, multiple 2026 sources agree on this
   spread) — the $2/hr anchor used throughout is the low-to-mid end of a real, wide market; a
   reader forced onto a hyperscaler pays up to 3.75x more for the (already negligible) embedding
   line, which does not change §8's conclusion that GPU cost is not the bottleneck at any tier.
3. **The 0.4 J/query CARTOGRAPH energy estimate (§6) rests on an untested QPS-per-box
   assumption.** Even a 10x error in either direction leaves the retrieval-vs-LLM-call ratio at
   two to five orders of magnitude — the qualitative conclusion (LLM synthesis dominates the
   energy ledger, not retrieval) is robust to this uncertainty; the specific joule figure is
   not, and should not be quoted outside this chapter without a real power meter on real
   hardware.

## Sources (PUBLISHED, retrieved 2026)

AWS EC2 r7g pricing — cloud-bench.com, economize.cloud, instances.vantage.sh. AWS EC2 i4i
pricing — cloudpricer.io, economize.cloud, instances.vantage.sh. AWS S3 Standard pricing —
aws.amazon.com/s3/pricing, cross-checked infratally.com, cloudforecast.io, cloudzero.com.
DDR5 RDIMM 2026 pricing — memorymarket.com, corroborated servnetuk.com, electronics.alibaba.com.
Enterprise NVMe 15.36TB pricing — serversupply.com; shortage context — datacenterdisk.com
Enterprise Storage Price Index Q1 2026. H100 on-demand pricing — cloudzero.com/blog/h100-gpu-cost,
opslyft.com, intuitionlabs.ai, gputracker.dev, jarvislabs.ai. US industrial electricity —
EIA Electric Power Monthly (via mfgcalcs / ycharts EIA series), April 2026, 8.7¢/kWh. Data
center PUE — axis-intelligence.com, industry-average PUE 1.56. Gemini per-prompt energy —
Google, May 2025 measurement (via DataCenterDynamics coverage), 0.24 Wh median text prompt.
Embedding API pricing — OpenAI text-embedding-3-small $0.02/M tok, Voyage AI $0.010–0.06/M tok,
Cohere embed-v4 $0.10/M tok (via costgoat.com, docs.voyageai.com pricing pages). Minimal perfect
hashing — RecSplit, arXiv:2212.09562 ("High Performance Construction of RecSplit Based Minimal
Perfect Hash Functions"), 1.6127 bits/key measured; SIAM RecSplit paper, 1.44 bits/key
theoretical minimum.
