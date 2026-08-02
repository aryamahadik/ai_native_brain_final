# 22 — Provenance, receipts and grounding verification at 3B nodes

**Bottom line.** Our invariant ("every node/edge/fact carries source id + exact span + confidence + which check passed; causal claims are derived, never stored") is *theoretically* the right design — it is the why-provenance/semiring model, and the "derive causality at query time" rule is exactly semiring-circuit evaluation. But our *encoding* of it does not survive 3 billion edges: measured against our own schema it costs **~440–520 bytes per edge (1.3–1.6 TB at 3B)**, and it can be compressed to **~12 bytes (≈36 GB), a 36–45× reduction, losslessly**, because a span is a pointer, not a copy. Separately, our NLI gate is the weakest link: generic NLI models score **61–65% balanced accuracy** on LLM-AggreFact where a **same-size (355M) MiniCheck-DeBERTa scores 72.6%** — 8–12 points free at identical cost.

---

## 1. Theory: what a receipt is allowed to be

Green/Karvounarakis/Tannen's **provenance semirings** (PODS 2007, ACM DL 10.1145/1265530.1265535 — full text not fetchable, framework corroborated from Grädel & Tannen arXiv:1712.01980 and Köhler/Ludäscher/Zinn arXiv:1309.2655, which states "game provenance is equivalent to the most general semiring of provenance polynomials **N[X]**") give the key structural fact: **provenance forms a lattice of homomorphic images**. `N[X]` (polynomials, positive-integer coefficients) is universal; **why-provenance / PosBool**, **lineage** (a flat set of contributing ids), **Viterbi/confidence**, **tropical/min-cost**, **counting** and **access-control** semirings are all *quotients* of it (Bourgaux/Ozaki/Peñaloza arXiv:2310.16472 studies exactly this for why-provenance, PosBool and lineage). Practically: **you may drop from `N[X]` to a cheaper semiring iff no downstream query needs the structure you dropped.** Our read path never needs multiplicities — it needs "which sources, how strongly". That is the **absorptive/idempotent** class Dannert/Grädel/Naaf/Tannen (arXiv:1910.07910) show is the well-behaved one for fixed-point computation. So compressing our per-edge receipt to (source, span-pointer, confidence, check) is *principled*, not a shortcut.

The "never store causality" rule maps onto **provenance circuits**: ProvSQL (Senellart et al.) stores provenance as a **DAG of gates with shared sub-circuits** rather than expanded polynomials, and Amarilli/Bourhis/Senellart (arXiv:1511.08723) build such circuits in **linear time** for treelike instances. A causal hypothesis is then a circuit *evaluation* under a chosen semiring at query time — which is literally what our R8/R10 does, minus the formalism.

The most directly transferable result is **Evergreen** (Lee, Han, Sen, Yeom, Cetintemel, Datta, arXiv:2604.26180): it uses **semiring provenance for first-order logic** to attach, to each verification verdict, "citations that identify a **minimal set of tuples** justifying the result", and reports **3.1× cost reduction at F1 0.94** (strong LLM) and **7.0× at F1 0.87** (weak LLM, beating an external baseline at 0.83). That is our "receipt" primitive, published, with numbers.

**W3C PROV-DM** (Recommendation, 30 Apr 2013) gives 3 types (Entity, Activity, Agent) and 7 core relations (`wasGeneratedBy`, `used`, `wasInformedBy`, `wasDerivedFrom`, `wasAttributedTo`, `wasAssociatedWith`, `actedOnBehalfOf`), with **bundles** for provenance-of-provenance. **Verdict: adopt the vocabulary for export/audit only.** Its RDF encodings (PROV-O) reify every annotation into extra triples; at 3B edges that is a multiplicative blowup on the hot path for interop we do not currently need.

---

## 2. What full provenance actually costs us — measured from our own schema

Our columns today (`brain/stage3_kg.py`, `stage2_v.py`): `evidence_span` (literal text, **capped at 300 chars**, `stage2_t.py:126`, `stage3_kg.py:139`), `source_signal_id` (**UUID5 string, 36 B**), `raw_id` (36 B), `confidence` (float), `nli_score` (float), `check_passed` (string, e.g. `'nli_entailment'` / `'field_grounded'`), `provenance` (string, `'stage3_kg'`), `created_at` (ISO string, ~27 B).

| field | today | packed | note |
|---|---|---|---|
| evidence_span | ≤300 B text | **4–6 B** | `(start:varint, len:varint)` into `signal_clean.normalized_text`; doc id = source id |
| source_signal_id | 36 B UUID str | **4 B** | u32 dictionary id (3B < 2³²); delta-encodes to ~1–2 B when edges are laid out grouped by source |
| raw_id | 36 B | **0 B** | functionally determined by signal id — join, don't store |
| confidence | 8–18 B | **1 B** | u8, resolution 1/255 = 0.004; thresholds are 0.45/0.55 |
| nli_score | 8–18 B | **1 B** | u8 |
| check_passed | ~16 B | **1 B** | u8 enum (4 values today) |
| provenance (stage) | ~11 B | folded | into the check byte |
| created_at | ~27 B | **0–4 B** | derived from the signal, or u32 epoch-min delta |
| **total** | **~440 B** (**~520 B** with schemaless key names) | **~12 B** | |

**3B edges: 1.31–1.56 TB → ~36 GB.** That is the single largest structural win available on this axis, it is **lossless** (the span text is recovered by one primary-key fetch of `signal_clean`, which our node-detail panel already does), and it is the classic why-provenance discipline: *a witness is a pointer into the input, not a copy of it.* Text duplication is the worst offender — a signal yielding 5 triples currently stores its sentence 6 times.

**Encoding techniques with evidence.** Dictionary + delta + bit-packing on the source-id column is standard columnar practice. For the inverse index ("every edge derived from signal S", which is what a receipt drill-down and a purge both need) use **Roaring bitmaps** — constant-time random access, native AND/OR on dense chunks, "often hundreds of times faster than run-length-encoded alternatives", shipped in Lucene, Elasticsearch, ClickHouse, Druid, Spark, Pinot (roaringbitmap.org; Lemire et al., CRoaring, arXiv:1709.07821 / SPE 48(4) 2018), and Wang et al. SIGMOD 2017 concluded "use Roaring… do not use other bitmap compression methods". Published provenance-compression results are more modest and domain-specific: **LESS** (arXiv:2411.17091) reports **5.24× disk reduction** and 11.5% memory on DARPA TC audit logs; **ProvLight** (arXiv:2307.10658) reports **2× less data transmitted, 5–7× less CPU, 2× less memory** vs ProvLake/DfAnalyzer; **COBRA** (arXiv:2007.05389) compresses by *abstraction* (deliberately coarsening granularity — the lossy option we should not need). **SMOKE** (Psallidas & Wu, arXiv:1801.07237) shows lineage capture can be pushed into physical operators with "orders of magnitude" lower overhead than prior systems while staying inside a **<150 ms** interactive budget — i.e. the capture cost is an implementation choice, not a law.

**Three things that break at 3B specifically.** (1) Provenance must be **inline with the edge record**, not a side table keyed by edge id — otherwise every receipt is a second random NVMe read (~80–100 µs); 60 receipts is still only ~6 ms, but doubling it for no reason is careless. (2) The **dictionary must be per-workspace**. A global signal-id dictionary would be a cross-tenant existence oracle, and our isolation is purely the contextvar-selected DB with no per-row scoping (§0x). (3) Our **no-secondary-index rule on `signal_clean` (§0h)** means the provenance→signal resolution must be by primary key or by a self-built Roaring posting list — never by asking ArcadeDB for an index.

---

## 3. The cheapest verifier that reliably catches an unsupported claim

All numbers from Tang/Laban/Durrett, **MiniCheck**, arXiv:2404.10774, EMNLP 2024 (LLM-AggreFact: 10 datasets, ~13K test instances), average **balanced accuracy**:

| model | size | BAcc | cost / 13K claims |
|---|---|---|---|
| GPT-4 | — | 75.3 | $107 (decomp. $212, decontext. $161) |
| **MiniCheck-FT5** | 770M | **74.7** | **$0.24** |
| Claude-3 Opus | — | 74.1 | $165 |
| MiniCheck-RoBERTa / DeBERTa | 355M | 72.7 / **72.6** | $0.20 |
| AlignScore (arXiv:2305.16739, 4.7M ex. from 7 tasks) | 355M | 70.4 | $0.20 |
| GPT-3.5 | — | 69.6 | — |
| SummaC-ZS / QAFactEval / DAE / SummaC-Conv | — | 67.9 / 66.5 / 64.9 / 62.1 | — |
| **FT5-ANLI-L / T5-NLI-Mixed (generic NLI — our band)** | — | **61.4 / 61.0** | — |

GPU cost computed at **$0.8/GPU-hr**; headline claim **400× cheaper than GPT-4 at GPT-4 accuracy**. Deriving throughput: $0.24 ÷ $0.8/hr = 0.30 GPU-hr for 13K ⟹ **~12 claims/s**; the 355M models ⟹ **~14 claims/s**. The repo (github.com/Liyan06/MiniCheck, Apache-2.0) reports the 29K test set in **30 min with prefix caching / 55 min without on a single A6000 48 GB** = **16.1 / 8.8 docs/s**, and ">500 docs/min" for both MiniCheck-Flan-T5-Large and Bespoke-MiniCheck-7B. **Licence trap: Bespoke-MiniCheck-7B is CC BY-NC 4.0 — unusable for a hosted multi-tenant product** (our §0bu doctrine); MiniCheck-FT5/RoBERTa/DeBERTa are the permissive option.

**CPU option.** Vectara **HHEM-2.1-Open** (model card): `google/flan-t5-base`, **Apache-2.0**, **unlimited context** (vs 512 tokens in 1.0), **<600 MB RAM at fp32**, **~1.5 s for a 2k-token input on a modern x86 CPU**; AggreFact-SOTA **76.55**, RAGTruth-Summ 64.42, RAGTruth-QA 74.28 BAcc — beating GPT-3.5 by 4.36–18.12 pts and GPT-4 by 0.17–2.64 pts *on those splits* (a different split from LLM-AggreFact — not directly comparable to 74.7). **Luna** (arXiv:2406.00975), DeBERTa-large 440M, reports **97% cost and 91% latency reduction vs GPT-3.5**. Extrapolating HHEM's 1.5 s/2k-token to our ≤300-char spans gives an **estimated 3–7 pairs/s/core, ~20–40 pairs/s on 6 of 8 cores — LOW CONFIDENCE, derived not measured; benchmark it on the real box.**

**Granularity is worth more than model size.** SummaC (Laban et al., arXiv:2111.09525) identifies "a mismatch in input granularity between NLI datasets (sentence-level) and inconsistency detection (document level)" and recovers to **74.4 BAcc** by splitting into sentence pairs. TRUE (Honovich et al., arXiv:2204.04991) independently finds large-scale NLI and QG-QA "strong and complementary". RefChecker (arXiv:2405.14486, 11K annotated claim-triplets from 2.1K responses, 7 models) shows **claim-triplet granularity beats response/sentence/sub-sentence**, outperforming prior methods by **6.8–26.1 pts** — that is our exact `(subject, predicate, object)` unit, which is a real advantage we already have. And AIS (Rashkin et al., arXiv:2112.12870) is the reason ordering matters: a claim must be **decontextualized (standalone) before attribution can be judged** — and decontextualization is not free (GPT-4 $107 → $161, a 50% surcharge), so build a deterministic one that substitutes KG entity labels for pronouns.

---

## 4. Index-time vs answer-time verification — the arithmetic settles it

**Full NLI over 3B edges is impossible.** At 12 claims/s/GPU: 3×10⁹ ÷ 12 = **7.9 GPU-years**. At an optimistic 500 claims/s across a fleet: **69 days**. At our estimated 20–40 pairs/s on 8 CPU cores: **2.4–4.8 years**. An answer, by contrast, cites 20–60 facts ⟹ **2–5 s**. Answer-time verification is roughly **eight orders of magnitude cheaper in aggregate**.

So: **index-time verification must be cheap and deterministic; answer-time verification is where the good model goes.** Our `stage2_v` already does the right thing (`check_passed='field_grounded'` with *no* NLI for the structured lane — "don't burn compute on a stripe amount"). The financial-triplet study (arXiv:2602.11886) confirms the cheap check earns its keep: **subject hallucination 65.2% → 1.6%** using regex/string matching against the source plus an LLM-as-judge — i.e. a *free string-containment test on the span* removes the dominant extraction error. Enforce that at write time for 100% of edges: **if `normalized_text[start:start+len]` does not literally contain the claimed evidence, reject the triple.** It costs a memcmp.

Neither replaces the other, because they catch different failures. Index-time cannot catch **composition** — two individually-verified facts combined into a false causal claim. MiniCheck's synthetic D2C data is built precisely to teach models to "recognize synthesis of information across sentences", and it chunks documents into `{D₁,D₂,D₃}` for that purpose. Answer-time cannot recover evidence the index filtered away. **Keep both; make the index gate deterministic and free, and spend the model budget at answer time.**

---

## 5. Making the citation *correct* rather than *plausible*

The gap is large and measured. **ALCE** (Gao, Yen, Yu, Chen, EMNLP 2023, arXiv:2305.14627): on ELI5 "even the best models lack complete citation support **50%** of the time". **LongBench-Cite** (LongCite, Zhang et al., arXiv:2409.02897) citation F1 / R / P / avg citation length in tokens: **GPT-4o 46.7 / 46.7 / 53.5 / 220**; Claude-3-Sonnet 55.1 / 52.0 / 67.8 / 132; GLM-4 47.1; **LongCite-8B 67.4 / 62.0 / 79.7 / 85**. Proprietary models cite **6+ sentences at a time** — coarse enough to be unfalsifiable. Critically, training for citation **also improved correctness by 16% / 28%** over LongSFT-8B/9B: fine-grained citation is not a tax on quality.

Four mechanisms, cheapest first:

1. **Closed citation vocabulary + verbatim span, enforced in code.** We already strip out-of-vocabulary `[F#]` refs; extend it so every citation must carry a span that exact-matches the source. MIRAGE (Qi et al., EMNLP 2024, arXiv:2406.13663) documents why: self-citing LLMs "struggle to match the required format, refer to **non-existent sources**, and fail to faithfully reflect LLMs' context usage".
2. **Platform-level citations.** Anthropic's Citations returns `cited_text` with document/char indices from sentence-chunked documents; **`cited_text` does not count toward output tokens, and is not counted toward input tokens when passed back**. **Custom content documents do no further chunking** — put one KG fact per content block and citation indices map 1:1 onto node ids, making a fabricated citation structurally impossible.
3. **Entailment gate on the composed claim** — MiniCheck-class, 12 claims/s, ~2–5 s per answer.
4. **Counterfactual attribution for the top claims.** **ContextCite** (Cohen-Wang, Shah, Georgiev, Madry, arXiv:2409.00729) trains a sparse linear surrogate from **32 context ablations** (32 already matches or beats leave-one-out, attention, gradient-norm and semantic-similarity baselines) and asks whether removing a source actually changes the output — the only test that distinguishes *used* from *plausible*. It surfaces an injected malicious source as the single most influential one **>95% of the time**. 32 extra forward passes is affordable for the 3–5 load-bearing claims of an investigation, not for all of them.

On paradigm choice, Saxena et al. (arXiv:2509.21557, NeurIPS 2025 LLM Eval workshop) find "a consistent trade-off between coverage and citation correctness, with **retrieval as the main driver** of attribution quality in both paradigms": post-hoc citation gives high coverage, competitive correctness, moderate latency; generation-time gives precision at the cost of coverage and speed. They recommend **post-hoc-first for high-stakes, generation-time for strict claim verification**. Given our nDCG@10 0.846 retrieval, the leverage is in the citation layer, not more recall.

---

## 6. Ranked actions

1. **Repack the provenance record to ~12 B** (span pointer, u32 dict source id, u8 confidence/nli/check). ~36 GB at 3B vs ~1.4 TB. Lossless. Per-workspace dictionary.
2. **Replace generic DeBERTa-MNLI with MiniCheck-DeBERTa/RoBERTa (355M, Apache-2.0):** 72.6 vs ~61 BAcc at identical size and cost. Highest accuracy-per-effort item in this whole document.
3. **Free deterministic index gate:** reject any triple whose `evidence_span` is not a literal substring of its source. Precedent: 65.2% → 1.6%.
4. **Never plan full-corpus NLI.** 3B edges = 7.9 GPU-years. Budget the model at answer time.
5. **Emit citations as verbatim spans against a closed id vocabulary**; adopt one-fact-per-content-block so citation indices *are* node ids.
6. **ContextCite (32 ablations) on the 3–5 load-bearing claims only** — the only test of "actually used".
7. **PROV vocabulary for export, not for storage.**
8. **Benchmark the verifier on the real 8-core box.** The CPU throughput figure above is derived from HHEM's published 1.5 s/2k-token and is the least trustworthy number here.
