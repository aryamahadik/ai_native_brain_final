# 22 — The economics of a 3-billion-node knowledge graph: what it costs to build and to serve

> **Output path note.** The assigned path was literally `undefined/22-cost-model.md` — the
> orchestrator's directory variable was unset. Written to `research/22-cost-model.md`, beside
> `22-sketch-oracles.md`.
>
> **Method note.** The session's global **WebSearch budget was already exhausted (200/200) by prior
> work**, so the mandated 10 searches were impossible. Compensated by fetching **~25 primary
> sources directly** (vendor pricing pages, the GraphRAG paper HTML, TrendForce's price index,
> AWS/Vantage instance data, model cards). Every price below is transcribed from a page I fetched,
> with its as-of date. Derived figures were computed in a script and re-run after each correction.
> Items I could not verify at source are marked **[low-confidence]**.
>
> **Correction to my own draft.** My first pass computed the brief's hypothetical as **$90
> million**. It is **$90,000** — off by 1000×. 3×10⁹ records × 300 tok = 9×10¹¹ tokens = 900,000
> *million*-token units × $0.10. This inverts the conclusion, so it leads rather than hides.

---

## 1. Three premises in the brief that the arithmetic does not support

**(a) "Per-node LLM extraction is fatal *on price*." It is not — at 2026 token prices.** The full
build is **$30,600–$450,000** depending on model. Expensive, survivable once. The brief's own
worked example is $90,000.

**(b) The biggest lever is *not* index-time LLM calls in dollar terms.** Encoder-only vs
LLM-per-node is only **1.4×–117×** on money. It is **~1,330× on time**. Throughput is the binding
constraint; price is not.

**(c) "Embedding storage" is the right instinct with the wrong noun.** Embedding *compute* is
noise ($247–$18,000, one time). Embedding *bytes* are the largest recurring line in the system —
and in mid-2026 that is a DRAM story, not a model story.

---

## 2. The 2026 price sheet (all fetched, all dated)

| Input | Price | Source (fetched 2026-08-02) |
|---|---|---|
| OpenAI `text-embedding-3-small` / `-3-large` | **$0.02** / **$0.13** per M tok | developers.openai.com/api/docs/pricing |
| OpenAI `gpt-5-nano` | **$0.05 in / $0.40 out**; batch **$0.025 / $0.20** | ibid. |
| Google Gemini Embedding | **$0.15** per M tok | ai.google.dev/gemini-api/docs/pricing |
| Voyage `voyage-3-lite` / `-3` / `-3-large` | **$0.02 / $0.06 / $0.18** per M tok | docs.voyageai.com/docs/pricing |
| DeepInfra BGE-base / GTE-base / E5-base | **$0.005** per M tok | deepinfra.com/pricing |
| DeepInfra Mistral-Nemo | **$0.019 in / $0.03 out** | ibid. |
| DeepInfra A100-80GB / H100 | **$0.89** / **$2.20** per hr | ibid. |
| RunPod A100 PCIe / L40S / A40 | **$1.39 / $0.99 / $0.44** per hr | runpod.io/pricing |
| **DDR5 RDIMM 32GB module spot** | **$1,450–$1,850, avg $1,555** (upd. 2026-07-20) | trendforce.com/price |
| AWS `x2gd.16xlarge` (64 vCPU / 1024 GiB) | $5.344/hr OD, **$1.826/hr 3yr-RI** | instances.vantage.sh |
| AWS `i4i.4xlarge` (16 vCPU / 128 GiB / **3,750 GiB NVMe**) | $1.373/hr OD, **$0.635/hr 3yr-RI** | ibid. |
| EBS gp3 | **$0.08/GB-mo** (+3,000 IOPS & 125 MB/s free) | aws.amazon.com/ebs/pricing |
| S3 Standard / egress | **$0.023/GB-mo** / **$0.09/GB** | aws.amazon.com/s3/pricing |
| **Cloudflare R2** | **$0.015/GB-mo, egress $0** | developers.cloudflare.com/r2/pricing |
| Pinecone | **$0.33/GB-mo** + **$16–18 per M read units** | pinecone.io/pricing |

Cohere declined to publish token pricing on either its pricing page or its docs (both fetched); it
lists only Model Vault at **$4.00–$5.00/hr** for Embed 4. **[unverified for Cohere token rates.]**

**EmbeddingGemma-300M** (huggingface.co + developers.googleblog.com): 308M params = "roughly 100M
model parameters and 200M embedding parameters", 768-d with MRL to 512/256/128, 2K context,
"**less than 200MB of RAM with quantization**", "**<15ms embedding inference time (256 input
tokens) on EdgeTPU**". Our own measured figure (CLAUDE.md §0az) is **50 texts/s on 6 CPU threads,
82/s on MPS** — with 89-char inputs, so per-call overhead dominates, not FLOPs.

---

## 3. Build cost, 3×10⁹ nodes, one tenant

| Stage | Class | Low | High |
|---|---|---:|---:|
| Ingest / normalize / MinHash dedup / ER blocking | model-free | $0 | $0 |
| Embedding — self-hosted A100 (~278 GPU-h) **or** OpenAI 3-small @ T=300 | encoder | $247 | $18,000 |
| NER+RE, GLiNER2 encoder self-hosted (~2,780 GPU-h) | encoder | $2,474 | $2,474 |
| NLI grounding gate, DeBERTa self-hosted | encoder | $800 | $800 |
| Leiden / HDBSCAN community detection | model-free | $50 | $50 |
| Topic **naming**, LLM over ~10⁶ topics | LLM, *bounded unit* | $105 | $105 |
| HNSW + BM25 + CSR adjacency build | model-free | $173 | $173 |
| **TOTAL — encoder-only** | | **$3,849** | **$21,602** |
| *Alt:* generative triples per node, cheapest token price on earth | LLM/node | $30,600 | $450,000 |
| *Alt:* GraphRAG-shaped (prompt overhead + 1 gleaning round ≈ 10× input amp) | LLM/node | $198,000 | $405,000 |
| *Alt:* managed memory SaaS at list price (mem0 → Zep) | SaaS | $1,494,000 | $6,428,571 |

Embedding is **1–6%** of the encoder-only build. The dominant encoder line is GLiNER2 extraction,
and it is still under $2,500. **The whole graph can be built for the price of a used car.**

---

## 4. What actually kills per-node generation: wall-clock

The GraphRAG paper (arXiv:2404.16130v2, fetched) gives the only end-to-end anchor I could verify:
a **~1,000,000-token** podcast corpus (1,669 × 600-token chunks) indexed in **281 minutes** with
GPT-4-turbo, yielding **8,564 nodes and 20,691 edges**. That is **3,559 tok/min**, and it already
includes GraphRAG's default request concurrency.

Scale it to 3×10⁹ nodes × 300 tok = 9×10¹¹ tokens:

- **175,625 pipeline-days = 481 years.**
- To finish in 30 days you need **5,854×** that process's throughput.
- Equivalently: **347,222 input tok/s sustained = 20.8 M TPM, for a month.** Top public
  rate-limit tiers are single-digit M TPM. You are asking for roughly an order of magnitude more
  than any provider will sell you, continuously, for thirty days.

Against that, the encoder pipeline is **127 GPU-days + 4.5 CPU-days** — **12.7 days on ten GPUs
for $2,719**. So:

> **The token market prices generation ~10× above encoders but delivers it ~1,330× slower.**
> Per-node generation fails on *throughput and rate limits*, not on the invoice.

Three second-order effects turn the survivable invoice into an unsurvivable one anyway:
**re-runs** (every prompt edit, schema change or model upgrade re-pays the full $200k — ten
iterations is $2M), **streaming ingest** (you pay forever, not once), and **multi-tenancy**
(§8: ×1000).

---

## 5. Storage: the DRAM shock is the biggest single price in this document

Per-node footprint, three encodings:

| Config | B/node | Total |
|---|---:|---:|
| fp32 vector + HNSW + meta + adjacency + BM25 postings | 3,598 | **10.79 TB** |
| int8 vector + binary rerank | 1,390 | **4.17 TB** |
| PQ-96 + binary | 618 | **1.85 TB** |

Now price the 4.17 TB working set per month:

| Tier | $/GB-mo | 4.17 TB |
|---|---:|---:|
| Own DDR5 (\$1,555/32GB = **$48.59/GB**), amortized 36 mo | 1.350 | **$5,629** |
| AWS RAM, `x2gd` 3yr-RI | 1.302 | **$5,428** |
| AWS local NVMe, `i4i` 3yr-RI (bundled with 16 vCPU + 128 GiB) | 0.124 | **$515** |
| EBS gp3 | 0.080 | **$334** |
| S3 Standard | 0.023 | **$96** |
| **Cloudflare R2** (zero egress) | 0.015 | **$63** |
| Pinecone (storage only) | 0.330 | **$1,376** + read units |

**RAM is 16.3× EBS gp3 and 86.8× R2 per GB-month.** On capex, DDR5 at $48.59/GB against NVMe at
roughly $0.08/GB **[low-confidence — I could not fetch a live retail NVMe quote; diskprices.com
and serversdirect both failed to render]** is a ~**600×** gap.

This is not the historical ratio. TrendForce's own spot page shows the mechanism: DDR5 16Gb chips
at **$32.85–$67.00**, so a 32GB RDIMM needs 16 of them — $525–$1,072 of silicon before ECC, PCB
and margin. The module price is internally consistent, and it means the 2026 memory supercycle has
re-priced the single assumption most in-memory graph designs rest on.

**The whole-graph-in-RAM design is not merely inconvenient at 3×10⁹: it is 5.9× more expensive per
month than NVMe-resident and needs $202,000 of DIMMs up front.** LazyKG's "memory O(nodes touched)"
is not a nicety; it is the only affordable shape.

And this is where embeddings genuinely dominate. Embedding **compute** is $247–$18,000 once.
Embedding **bytes** at fp32 are 9.22 TB = **$447,805 of DDR5, permanently**. fp32 → PQ-96 is a
**32× cut** to $13,994, and EmbeddingGemma's MRL (768→128) hands us part of that for free, by
design. *That* is the lever the brief was reaching for.

---

## 6. Rebuild: cheap in dollars, catastrophic in availability

Our own measured rates: **ANN index build 71 s / 22,607 nodes = 318 node/s** (§0ba); **bm25s
2.6 s / 22,607 = 8,695 node/s** (§0bg).

- At our measured single-core HNSW rate: **109 core-days**.
- At the optimistic literature rate (~2,000 vec/s/core, 768-d, M=16): **52 h on 8 cores, 6.5 h on
  64**.
- Dollar cost of a 52-hour rebuild on `i8g.8xlarge` (32 vCPU, $2.7456/hr): **$143.**

A full rebuild costs a restaurant dinner and two days of having no index. **The rebuild constraint
is availability, not money** — the argument for immutable, mergeable segments (rebuild one at a
time, never the whole thing) rather than for a faster build. Our embed/model caches already convert
re-runs from 416.9 s to 21.5 s (19.4×, §0az); that doctrine has to extend to the index itself.

---

## 7. Serving: retrieval is a rounding error

On `i4i.4xlarge` at $1.373/hr, charging real core-seconds:

| Query shape | $/query | per M queries |
|---|---:|---:|
| 31 ms × 2 cores (our measured today, 22.6k nodes) | $1.5×10⁻⁶ | **$1** |
| 100 ms × 2 cores | $4.8×10⁻⁶ | **$5** |
| 200 ms × 4 cores (a defensible 3×10⁹ budget) | $1.9×10⁻⁵ | **$19** |

Then the answer:

| Answer | per M queries |
|---|---:|
| Mistral-Nemo, 8k pack | $167 |
| gpt-5-nano batch, 8k pack | $300 |
| gpt-5-nano, 8k pack | $600 |
| **frontier-class ($3/$15), 8k pack** | **$31,500** |
| frontier-class, **2k** pack | $13,500 |

**Retrieval is 0.061% of a frontier 8k-pack query.** Cutting the evidence pack 8k → 2k saves
**$18,000 per million queries — 3,776× the entire retrieval budget.**

The product consequence is stark. A $20 seat doing 1,000 queries/month:

| | seat cost | margin on $20 |
|---|---:|---:|
| gpt-5-nano, 8k pack | $0.62 | **96.9%** |
| frontier, 8k pack | $31.52 | **−57.6%** |
| frontier, **2k** pack | $13.52 | **+32.4%** |

**The evidence pack size *is* the P&L.** Every point of nDCG that lets us ship 2,000 tokens instead
of 8,000 is worth more than the entire retrieval engine's operating cost. Our nDCG@10 0.846 at
31 ms is not a latency achievement — it is a *token-reduction* achievement.

---

## 8. 1000 tenants — and the finding that indicts our current isolation model

**Regime A — 1000 tenants × 3×10⁶ nodes (3×10⁹ aggregate).** Identical data footprint. But the new
term is *fixed per-tenant overhead*, and ours is enormous: `deploy/docker-compose.yml` (§0az) gives
each ArcadeDB server **4 GB heap + 6 GB page cache = 10 GB**. One database *pair* per workspace.

- 10 GB × 1000 = **10 TB of RAM for zero user bytes** = **$485,900 of DDR5**, or $13,020/mo on AWS.
- 1000 databases inside **one** server process at ~200 MB resident: 200 GB → **$260/mo**.
- Segment-per-tenant inside **one shared index** at ~20 MB: 20 GB → **$26/mo**.

**That is a 500× swing driven entirely by process topology, not by data.** The contextvar-based
per-workspace-database model (cheap to build, genuinely safe) does not survive 1000 tenants on
commodity hardware unless the databases collapse into one process and the indexes become
tenant-tagged segments of a shared structure. This is the single most actionable finding here for
our stack.

**Regime B — 1000 tenants × 3×10⁹ nodes each (3×10¹² nodes).** 1.85 PB at PQ-96: **R2 $27,810/mo**,
or 494 × `i4i.4xlarge` 3yr-RI = **$229,179/mo**. Model-free build ≈ 1000× ($4M–$22M). LLM-per-node
build ≈ **$30.6 M at the cheapest token price in existence** — and 481,000 years of pipeline time.

---

## 9. Verifying the vendor claims

**LazyGraphRAG's "0.1%" — verified verbatim and arithmetically coherent.** The Microsoft Research
blog states exactly: *"LazyGraphRAG data indexing costs are identical to vector RAG and 0.1% of the
costs of full GraphRAG"*, plus *"more than 700 times lower query cost"* than GraphRAG global search,
and 4% of query cost at budget 500, measured on **5,590 AP news articles / 100 synthetic queries**.
It names **no models and no dollar figures**, so "0.1%" is a ratio between two unstated numbers.
Checking it: embedding-only ($4,500) ÷ GraphRAG-shaped-at-cheap-tokens ($198,000) = **2.3%**;
÷ a GPT-4-turbo-era baseline (~$10/M input) = **0.004%**. The claim sits inside that band. It is
*coherent*, not *reproducible* — the ratio is dominated by which extraction model you compare
against, which is precisely what they omit.

**The memory vendors' pricing is a public confession of their architecture.** Converting each
ingest price to $/M-tokens:

| Vendor | Basis | $/M tok | × gpt-5-nano input |
|---|---|---:|---:|
| Zep (overage) | $25/10k credits, 1 credit/350 B | **$28.57** | **571×** |
| supermemory (rich) | $0.010/1K SM tokens | $10.00 | 200× |
| supermemory | $0.005/1K SM tokens | $5.00 | 100× |
| mem0 Pro | $249 / 500k adds @ 300 tok | $1.66 | 33× |
| *raw gpt-5-nano input* | | *$0.05* | *1×* |

And Zep's page says outright: **"0 credits for retrieval, storage, threads, users."** They charge
only for ingestion. A vendor charging 571× raw input tokens at write time and **zero** at read time
is telling you, in public, that their cost is multi-call generative extraction on the write path
and that retrieval is genuinely near-free. That is an independent, market-priced confirmation of
this document's central claim.

Putting our 3×10⁹ build through their meters: **mem0 $1.49M · supermemory $4.5M · Zep $6.4M** —
against **$3,849–$21,602** self-hosted. **69×–1,670×.** That is the build-vs-buy argument, and it
is not close.

---

## 10. The law, and what breaks at 3×10⁹ specifically

> **Any stage whose unit of work is a NODE must be an encoder or pure code. Any stage that uses a
> generative LLM must have a unit of work that is a TOPIC, a COMMUNITY, or a QUERY — bounded at
> ~10⁶, never at 3×10⁹.**

Topic *naming* obeys this and costs **$105**. Per-node extraction violates it and costs 481 years.
This is the same shape as the §0ba/§0bc nested-budget defect class: a cost that is fine at the
tested scale and structurally impossible three orders of magnitude up.

**Must be model-free at 3×10⁹:** ingest, normalization, MinHash/LSH dedup, ER blocking + vector
matching (LLM only on the ambiguous ~1–5%), all four grounded edge types, Leiden/HDBSCAN, HNSW /
BM25 / CSR construction, PPR. **May use encoders:** embedding, GLiNER2 NER+RE, NLI verification.
**May use a generative LLM:** topic naming, query planning, final synthesis.

**What specifically breaks at 3×10⁹ that does not at 2.26×10⁴:**

1. **Rate limits become a wall, not a cost.** 20.8 M TPM sustained for a month is unpurchasable.
2. **DRAM re-prices the design.** At $48.59/GB, fp32 embeddings alone are $447,805 of DIMMs.
   Quantization stops being an optimization and becomes the entry ticket.
3. **Full rebuild becomes an outage.** 52 h–109 core-days. Segments, or nothing.
4. **Per-tenant fixed overhead outgrows per-tenant data.** 10 GB/tenant × 1000 = 10 TB of RAM
   serving zero bytes — a 500× penalty for a process-topology decision.
5. **Egress becomes a real line item.** At S3's $0.09/GB, moving 4.17 TB once costs $375; R2's
   zero-egress policy is worth more than its $0.008/GB-mo storage discount.
6. **Retrieval cost stays a rounding error and never becomes the problem.** It is $19/M queries at
   200 ms. The money was always in the tokens we hand the model.

---

### Confidence

**High:** every vendor price (fetched, dated), the GraphRAG 281 min / 1M tok anchor, the TrendForce
DDR5 quote (cross-checked against its own chip spot prices), the LazyGraphRAG wording, Zep's
zero-retrieval-charge policy, and all derived arithmetic (scripted, re-run after correction).

**Medium:** GLiNER2 at ~300 texts/s/GPU and EmbeddingGemma at ~3,000 short texts/s/GPU are
extrapolated from our MPS measurements (17.5 and 82 texts/s), not measured on an A100. The 10×
GraphRAG input amplification is estimated from prompt structure, not instrumented. Byte budgets
assume our current schema.

**Low:** retail NVMe at ~$0.08/GB (no live quote — re-derive the 600× RAM:NVMe capex ratio before
quoting it externally); Cohere token pricing (unpublished on every page I could reach); Modal's
"$15 for all of English Wikipedia" (no doc or token count given, so it cannot be converted to
$/M tokens).
