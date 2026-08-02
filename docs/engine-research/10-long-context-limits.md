# 10 — The real limits of long context, and what "unlimited context" can honestly mean

**Scope:** does a 1M–10M token window defeat retrieval? Where does retrieval win, measured? What size should our evidence pack be? What claim about "unlimited context" are we actually entitled to make?

**Method note:** every number below was pulled from the primary source during this session and is attributed. Where a figure was read off a chart rather than a table, or where I did the arithmetic myself, it is labelled. Nothing here is recalled from memory.

---

## 1. Advertised context ≠ effective context, and the gap is enormous

Two benchmarks define "effective context length" differently, and the disagreement is the single most decision-relevant fact in this whole area.

**RULER** ([Hsieh et al., arXiv:2404.06654](https://arxiv.org/abs/2404.06654)) sets the bar at Llama2-7B's 4K score — **85.6%** — aggregated over 13 synthetic tasks, and asks how far each model stays above it. 17 models, all claiming ≥32K:

| Model | Claimed | Effective | 4K | 32K | 64K | 128K |
|---|---|---|---|---|---|---|
| Gemini-1.5-Pro | 1M | >128K | 96.7 | 95.9 | 95.9 | 94.4 |
| GPT-4 | 128K | 64K | 96.6 | 93.2 | 87.0 | 81.2 |
| Llama3.1-70B | 128K | 64K | 96.5 | 94.8 | 88.4 | 66.6 |
| Qwen2-72B | 128K | 32K | 96.9 | 94.1 | 79.8 | 53.7 |
| Mixtral-8x22B | 64K | 32K | 95.6 | 90.9 | 84.7 | **31.7** |
| Mistral-v0.2-7B | 32K | 16K | 93.6 | 75.4 | 49.0 | **13.8** |
| DBRX | 32K | 8K | 95.1 | 63.1 | **2.4** | **0.0** |
| LWM-7B | **1M** | **<4K** | 82.3 | 69.1 | 68.1 | 65.0 |

RULER's own headline: *"only half of them can maintain satisfactory performance at the length of 32K."* Three models advertising 1M tokens have effective lengths of >128K, 64K, and **<4K** respectively — the advertised number carries essentially no information.

**NoLiMa** ([Modarressi et al., arXiv:2502.05167](https://arxiv.org/abs/2502.05167)) changes one variable: it removes literal lexical overlap between the question and the needle, forcing the model to infer a *latent* association. Effective length = the longest length holding ≥85% of the model's own short-context base score (base = max over 250/500/1K).

| Model | Base | Effective | 4K | 8K | 16K | 32K |
|---|---|---|---|---|---|---|
| GPT-4o | 99.3 | **8K** | 95.7 | 89.2 | 81.6 | 69.7 |
| Llama 3.3 70B | 97.3 | **2K** | 81.5 | 72.1 | 59.5 | 42.7 |
| Gemini 1.5 Pro | 92.6 | **2K** | 75.4 | 63.9 | 55.5 | 48.2 |
| Claude 3.5 Sonnet | 87.6 | **4K** | 77.6 | 61.7 | 45.7 | 29.8 |
| Jamba 1.5 Mini (SSM hybrid) | 92.4 | **<1K** | 70.8 | 62.2 | 52.7 | 43.6 |
| Command R+ | 90.9 | **<1K** | 66.3 | 39.5 | 21.3 | **7.4** |

*"At 32K, 11 models drop below 50% of their strong short-length baselines. Even GPT-4o … experiences a reduction from an almost-perfect baseline of 99.3% to 69.7%."*

**Gemini-1.5-Pro is >128K effective on RULER and 2K effective on NoLiMa.** Same model. The only material difference is whether the query's words literally appear next to the answer. That is not a benchmark quibble — it is the mechanism. NoLiMa attributes the decline to *"the increased difficulty the attention mechanism faces in longer contexts when literal matches are absent."*

NoLiMa-Hard shows reasoning models don't rescue it: GPT-o1 goes 99.9 base → 31.1 at 32K; DeepSeek R1-Distill-70B 99.9 → 20.7; o3-mini 98.8 → 18.9.

---

## 2. Needle-in-a-haystack is a broken instrument, and the vendors say so

- **HELMET** ([Yen et al., arXiv:2410.02694](https://arxiv.org/abs/2410.02694)), 59 models × 7 application-centric categories to 128K: *"synthetic tasks like NIAH do not reliably predict downstream performance"*, categories show *"low correlations with each other"*, and *"open-source models significantly lag behind closed ones when tasks require full-context reasoning … the gap widens as length increases."*
- **Google's own long-context docs** claim *"up to 99% accuracy in many cases"* on NIAH and then immediately undercut it: *"these tests consider the most basic setup, where you have a single needle … In cases where you might have multiple 'needles' … the model does not perform with the same accuracy."* Their stated remedy is telling: *"for 100 pieces of information to be retrieved, if you needed 99% performance, you would likely need to send 100 requests."* ([ai.google.dev/gemini-api/docs/long-context](https://ai.google.dev/gemini-api/docs/long-context))
- **Chroma's "Context Rot"** report (18 models: Claude Opus 4/Sonnet 4/3.7/3.5/Haiku 3.5, o3, GPT-4.1 family, GPT-4o, Gemini 2.5 Pro/Flash, 2.0 Flash, Qwen3-235B/32B/8B) isolates the variables: performance falls as needle–question semantic similarity drops; *"even a single distractor reduces performance relative to the baseline"*; and — counterintuitively — *"models perform better on shuffled haystacks than on logically structured ones."* Their LongMemEval condition compares 306 prompts at ~113k tokens against the same questions at ~300 tokens and finds a substantial gap for every model family. **Caveat: the exact per-model deltas live only in charts in that report; I could not extract them as numbers, so treat the direction as established and the magnitude as unquantified here.**
- RULER's failure analysis is the most alarming: at 128K, *"over 80% of Yi's output in the CWE task … is simply a string copied from the one-shot example"*, and *"model predictions sometimes are irrelevant to the question and can coincide with the answers of its no-context baseline."* **At sufficient length the model stops using the context and falls back to parametric knowledge — while still producing fluent, confident output.** For a system whose entire value proposition is grounding, that is the failure mode that matters.

---

## 3. Where multi-fact reasoning actually degrades (the key question)

Much earlier than anyone assumes.

- **Levy, Jacoby & Goldberg** ([arXiv:2402.14848](https://arxiv.org/abs/2402.14848)), "Same Task, More Tokens": holding the reasoning task *constant* and only padding the input, accuracy falls **from 0.92 to 0.68 by 3,000 tokens**, averaged across GPT-4, GPT-3.5, Gemini Pro, Mistral Medium and Mixtral 8x7B — with visible onset around 500 tokens. Three thousand tokens. Not 128K. (Per-model curves were read off figures and are approximate; the 0.92→0.68 aggregate is stated in text.)
- **RULER** separates task types and finds *"large degradation and distinct trends … in these non-retrieval tasks"* — multi-hop tracing (variable tracking) and aggregation degrade far faster than single-needle retrieval, with models *"incorrectly returning empty strings or variables from other chains."*
- **LongBench v2** ([Bai et al., arXiv:2412.15204](https://arxiv.org/abs/2412.15204)), 503 MCQs over 8k–2M words: human experts under a 15-minute limit score **53.7%**; the best model answering directly scores **50.1%**; o1-preview with extended reasoning reaches **57.7%**.

**This is the finding that governs our design.** We are building an engine for 4–8 hop questions. Multi-hop tracing and aggregation are precisely the two categories that collapse first and fastest, and they collapse at lengths two orders of magnitude below the advertised window.

---

## 4. What retrieval buys, measured — and the inverted U

**OP-RAG** ([Yu, Xu & Akkiraju, arXiv:2409.01666](https://arxiv.org/abs/2409.01666)) is the closest published analogue to our own LoCoMo sweep. On ∞Bench EN.QA:

| Method | F1 | Tokens |
|---|---|---|
| Llama3.1-70B, no RAG (full context) | 34.26 | 117K |
| GPT-4o, no RAG | 32.36 | 117K |
| Gemini-1.5-Pro, no RAG | 43.08 | 196K |
| **OP-RAG @ 48K (peak)** | **47.25** | **48K** |
| OP-RAG @ 24K | 45.45 | 24K |
| OP-RAG @ 16K | 44.43 | 16K |

On EN.MC, OP-RAG peaks at **88.65% using 24K tokens**, beating Gemini-1.5-Pro's **85.57% at 188K**. Their thesis, stated in the abstract: *"as the number of retrieved chunks increases, the answer quality initially rises, and then declines, forming an inverted U-shaped curve."*

**Our own LoCoMo depth sweep is the same curve** (§0bm): 30→80%, **60→85%**, 90→83%, 120→82%, full-context→82%. Peak in the middle, full context strictly worse than a well-sized pack. Two independent measurements on different corpora with different metrics producing the same shape is the reason to trust the shape. **Honest caveat: our own 85 vs 82 gap is close to the ±6pp run-to-run variance we measured on the rubric judge (§0bn), so the *shape* is the claim, not the 3-point delta.**

Counterweight, taken seriously: **Self-Route** ([Li et al., arXiv:2407.16833](https://arxiv.org/abs/2407.16833)) found that with sufficient resources **long context beats RAG on average**: Gemini-1.5-Pro LC 49.70 vs RAG 37.33; GPT-4o LC 48.67 vs RAG 32.60. Routing recovers most of it at a fraction of the cost — Self-Route 46.41 (Gemini) and 48.89 (GPT-4o), at **65% lower cost for Gemini-1.5-Pro** (38.39% of LC tokens) and 39% for GPT-4o. Roughly **63% of queries produce identical predictions either way**, and 76.78% / 57.36% / 74.10% of queries were judged answerable from retrieval alone. The lesson is not "RAG wins" — it is that a *weak* retriever loses to full context, and the delta is what your retriever's precision buys you. Ours measures nDCG@10 0.846 at 31 ms, which puts us in the regime where OP-RAG's result, not the naive-RAG result, applies.

**LOFT** ([Lee et al., arXiv:2406.13121](https://arxiv.org/abs/2406.13121)) is the strongest pro-long-context evidence: LCLMs *"rival state-of-the-art retrieval and RAG systems, despite never having been explicitly trained for these tasks"* — but *"still face challenges in areas like compositional reasoning that are required in SQL-like tasks."* Compositional reasoning over a corpus is exactly what a 4–8 hop KG query is.

---

## 5. Composition beats size

- **The Power of Noise** ([Cuconasu et al., arXiv:2401.14887](https://arxiv.org/abs/2401.14887)): *"the retriever's highest-scoring documents that are not directly relevant to the query … negatively impact the effectiveness of the LLM"*, while *"adding random documents in the prompt improves the LLM accuracy by up to 35%."* **Flag: this is a 2024 SIGIR result on then-current open models; I have not verified replication on frontier models, so treat the +35% as directionally interesting and unconfirmed for our setting.** The first half — near-miss distractors are the poison — is independently corroborated by Chroma's single-distractor result.
- **Lost in the Middle** ([Liu et al., arXiv:2307.03172](https://arxiv.org/abs/2307.03172)): *"performance is often highest when relevant information occurs at the beginning or end of the input context, and significantly degrades when models must access relevant information in the middle."*

Together these say: the enemy is *near-miss distractors and bad positioning*, not raw token count. That maps directly onto our fusion weights — the weighted-RRF sweep that killed uniform fusion (0.746 → 0.868 nDCG@10) was, in effect, a distractor-suppression exercise.

---

## 6. KV-cache and attention tricks: they buy throughput, not recall

| Method | Claimed result |
|---|---|
| StreamingLLM ([2309.17453](https://arxiv.org/abs/2309.17453)) | up to **22.2×** vs sliding-window recomputation; streams **4M+ tokens** |
| H2O ([2306.14048](https://arxiv.org/abs/2306.14048)) | 20% heavy hitters; up to **29×** throughput vs DeepSpeed/HF, 3× vs FlexGen; 1.9× latency |
| SnapKV ([2404.14469](https://arxiv.org/abs/2404.14469)) | **3.6×** generation speed, **8.2×** memory; 380K tokens on one A100-80GB |
| PyramidKV ([2406.02069](https://arxiv.org/abs/2406.02069)) | full performance at **12%** of KV cache; **+20.5** absolute on TREC at **0.7%** cache; **100% NIAH with 128 KV entries** |
| DuoAttention ([2410.10819](https://arxiv.org/abs/2410.10819)) | **2.55×** (MHA) / 1.67× (GQA) memory; 2.18×/1.50× decode; 1.73×/1.63× prefill; **3.3M context on one A100** |
| Quest ([2406.10774](https://arxiv.org/abs/2406.10774)) | **2.23×** self-attention, **7.03×** inference latency |
| KIVI ([2402.02750](https://arxiv.org/abs/2402.02750)) | 2-bit; **2.6×** peak memory, 4× batch, **2.35–3.47×** throughput |
| Cascading KV ([2406.17808](https://arxiv.org/abs/2406.17808)) | retrieval accuracy at 1M from a 65K cache; **6.8×** prefill latency vs flash attention |
| MInference ([2407.02490](https://arxiv.org/abs/2407.02490)) | up to **10×** prefill; baseline is *"30 minutes for an 8B LLM to process a prompt of 1M tokens on a single A100"* |

**Two adversarial observations.**

First: PyramidKV scoring **100% on NIAH while discarding 99.3% of the KV cache** is not evidence that long-context capability survives compression. It is evidence that NIAH is trivially satisfiable — exactly what HELMET, RULER and NoLiMa independently concluded. Most of this table validates on the instrument three benchmarks have declared uninformative. The one paper that benchmarks compression methods against each other in a common harness — *"KV Cache Compression, But What Must We Give in Return?"* ([Yuan et al., arXiv:2407.01527](https://arxiv.org/abs/2407.01527), 10+ methods × 7 task categories) — exists precisely because *"no existing work has comprehensively benchmarked these methods in a reasonably aligned environment."* I could not retrieve its per-task degradation numbers this session; **treat its specific findings as unverified here.**

Second, and decisive for us: **SCBench** ([Li et al., arXiv:2412.10319](https://arxiv.org/abs/2412.10319)) evaluates the full KV-cache lifecycle across 12 tasks and 8 models, including multi-turn reuse. Its conclusion: *"sub-O(n) memory methods suffer in multi-turn scenarios, while sparse encoding with O(n) memory and sub-O(n²) pre-filling computation perform robustly."* Our product is a multi-turn agent. Anything that throws state away — every eviction/compression method above — degrades on exactly our access pattern.

---

## 7. Sub-quadratic architectures do not repeal the recall bound

The theory is settled by **Arora et al.** ([arXiv:2402.18668](https://arxiv.org/abs/2402.18668)): *"we identify a key tradeoff between a model's state size and recall ability."* A fixed-size recurrent state is a lossy compression of everything seen; recall is bounded by its size. BASED buys 24× throughput over FlashAttention-2 at 1.3B params and +6.22 accuracy points over competing sub-quadratic models on recall-intensive tasks — but it *traverses* the frontier, it does not remove it.

The empirical corroboration is right there in the tables above: **Jamba 1.5 Mini, a Mamba–attention hybrid, has a NoLiMa effective length of <1K** despite a 92.4 base score. And SCBench explicitly names *"Gated Linear RNNs, Mamba-Attention hybrids"* among the sub-O(n) memory families that fail multi-turn.

Newer test-time-memory work — Mamba-2 ([2405.21060](https://arxiv.org/abs/2405.21060), 2–8× faster core layer), Titans ([2501.00663](https://arxiv.org/abs/2501.00663), *"effectively scale to larger than 2M context window size"*), ATLAS ([2505.23735](https://arxiv.org/abs/2505.23735), *"+80% accuracy in 10M context length"* on BABILong), and Nested Learning / HOPE ([Behrouz et al., NeurIPS 2025](https://research.google/blog/introducing-nested-learning-a-new-ml-paradigm-for-continual-learning/), beating Titans/Samba/Transformers on perplexity and NIAH variants) — is genuinely promising and worth tracking. But all of it is measured at research scale on synthetic long-context suites; none of it is a published result about grounding an answer in a specific record among billions. Infini-attention ([2404.07143](https://arxiv.org/abs/2404.07143)) claims 1M passkey retrieval and 500K book summarization with bounded memory; **I found no widely reproduced open implementation and mark it low-confidence.**

---

## 8. The economics, computed

Current list prices ([ai.google.dev/gemini-api/docs/pricing](https://ai.google.dev/gemini-api/docs/pricing)) — note the **>200k-token tier doubles the input rate**, which is itself an admission about where the cost curve bends:

- Gemini 3.1 Pro: **$2.00/M ≤200k, $4.00/M >200k** input; output $12/$18; caching $0.20/$0.40 + $4.50/hr storage.
- Gemini 2.5 Pro: $1.25/$2.50 input; caching $0.125/$0.25.

**My arithmetic** on Gemini 3.1 Pro: a 1M-token prompt costs **$4.00** in input alone; a 20k retrieved pack costs **$0.04**. That is **100×**, per query, before output tokens.

Anthropic prompt caching ([platform.claude.com](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)): 5-minute cache write **1.25×** base, 1-hour write **2×**, cache reads **0.1×**. With Claude Opus 5 at $5/MTok base, a 1M-token prompt is $5.00 cold, $6.25 to write, **$0.50 on a perfect cache hit** — still **5× the cost of a 20k pack at full price** ($0.10). And the decisive point: **the part of our prompt that varies per query is exactly the evidence pack**, so caching can only ever amortise the system prompt and tool schemas, never the retrieved evidence. Caching does not rescue full-context; it rescues the *stable prefix*, which retrieval also has.

Latency: MInference's measured baseline is **30 minutes to prefill 1M tokens on a single A100 for an 8B model**. Prefill attention is quadratic in sequence length; the 10× they achieve is a constant-factor win against an O(n²) term.

---

## 9. What specifically breaks at 3 billion nodes

**My extrapolation, clearly labelled as such.** At ~100 tokens per node, 3×10⁹ nodes ≈ **3×10¹¹ tokens**.

- A 1M-token window holds **0.00033%** of the graph. A 10M window holds 0.0033%.
- Reading the graph once at Gemini 3.1 Pro's >200k rate: 300,000 × $4.00 = **~$1.2M per query**.
- Prefilling it at MInference's measured rate: 300,000 × 30 min ≈ **17 years on one A100**.

Long context is not a competitor to a 3-billion-node index. It is not within six orders of magnitude of being one. **The window is the last 20–60k tokens of the pipeline, and nothing else.** The entire engineering problem is pack construction — which is where our nDCG, our PPR, and our fusion weights live.

---

## 10. The honest scientific claim we are entitled to make

> **"Effectively unlimited context" means the *corpus* we can ground an answer in is unbounded, not the *window* we hand the model.** We keep the model's input inside the regime where it demonstrably still reasons — empirically a few tens of thousands of tokens, since measured degradation on multi-fact reasoning begins by ~3,000 tokens (Levy et al.) and effective lengths under latent-association retrieval are 1K–8K for frontier models (NoLiMa) — and we do the unbounded part in the index. We do not claim the model reads 3 billion nodes. We claim it never has to.

What we may **not** say: that we "give the LLM unlimited context"; that bigger packs are better (the curve is inverted-U, ours and OP-RAG's both); that our retrieval is lossless. What we **may** say, with citations: that a well-sized retrieved pack beat full context on independent published benchmarks (OP-RAG 47.25 F1 @ 48K vs 34.26 @ 117K) and on our own (LoCoMo 85% @ top-60 vs 82% full-context), at ~100× lower input cost.

---

## 11. Concrete changes to our stack

1. **Fix pack size by measurement, not intuition, and re-sweep per task type.** Our 60 is a measured optimum on LoCoMo; OP-RAG's optima were 48K (EN.QA) and 24K (EN.MC). Different task, different peak. The sweep is the deliverable, not the number.
2. **Order the pack for position, not for score.** Lost-in-the-middle is real and unfixed. Put the highest-confidence evidence at the head *and* tail of the pack; bury filler in the middle. Cheap, zero-risk, measurable.
3. **Inject lexical bridges.** The RULER-vs-NoLiMa gap (>128K vs 2K, same model) says models are dramatically better when the query's literal tokens appear near the evidence. Our KG stores latent associations. Restating query terms adjacent to each evidence item is a free, testable win — and one nobody in our stack is currently doing.
4. **Prune near-miss distractors harder than low scorers.** Cuconasu and Chroma agree that the top-ranked-but-wrong item is the most damaging thing in the pack. A second-stage precision filter on the top-k is worth more than extending k.
5. **Do not adopt KV-cache compression as a memory strategy.** SCBench's finding — sub-O(n) memory fails multi-turn — directly targets our agent loop. If we ever self-host, query-aware *sparse attention* (Quest, MInference: O(n) memory, sub-O(n²) prefill) is the sanctioned family; eviction (H2O/SnapKV/PyramidKV) is not.
6. **Cache the prefix, never pretend it caches the evidence.** 0.1× on the system prompt and tool schemas is real money; it does nothing for a per-query pack.
7. **Route, don't dogmatise.** Self-Route recovered ~93% of long-context quality at 35% of the tokens. Escalating only when the pack is judged insufficient is measured, cheap, and already close to how our lanes work.
8. **Stop routing enumeration through top-k.** Our own BEAM result (event_ordering evidence recall 3.0%) and RULER's aggregation collapse are the same finding from two directions: ranked retrieval and long context both fail at exhaustive enumeration. Those queries need filter+scan, which our evidence belt already has.

---

## Confidence ledger

**High** (read directly from primary tables/abstracts): RULER effective-length table; NoLiMa table + 85%-of-base definition; Levy et al. 0.92→0.68 at 3,000 tokens; LongBench v2 53.7/50.1/57.7; OP-RAG F1/token table; Self-Route scores and cost percentages; all KV/attention speedup figures; Gemini and Anthropic list prices; MInference's 30-min/1M baseline; SCBench's sub-O(n) conclusion; Arora et al.'s state-size↔recall tradeoff.

**Medium**: Chroma "Context Rot" — direction firmly established across 18 models, magnitudes locked in charts I could not read numerically. Levy et al. per-model curves (figure-read). LOFT's per-length score deltas (HTML unavailable).

**Low / unverified — do not cite as settled**: Cuconasu's +35% random-document effect (2024 open models, replication on frontier models unknown). Infini-attention's claims (no widely reproduced open implementation found). Yuan et al. 2407.01527 per-task degradation numbers (full text not retrieved). Titans/ATLAS/HOPE long-context claims (research-scale, vendor-authored, synthetic suites).

**My own arithmetic, not anyone's published result**: the 3×10¹¹-token corpus estimate, the $1.2M-per-query figure, the ~17-A100-years prefill extrapolation, and the $4.00-vs-$0.04 per-query comparison.
