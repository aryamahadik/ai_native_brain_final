# Context Compression and Token Reduction

## 1. Why this chapter, and what "safe" has to mean

CARTOGRAPH's cost model puts retrieval at 0.061% of per-query cost — the L0–L2 stack answers in tens
of milliseconds off a resident topology, and that cost barely moves with corpus size. The line item
that does scale is L3: the evidence pack handed to the answering LLM. Shrinking that pack from 8k to
2k tokens is worth roughly $18,000 per million queries — checkable independently: at $3/M input
tokens (a published mid-tier rate), a 6,000-token-per-query cut over 1M queries is 6×10⁹ tokens =
6,000M tokens × $3/M = **$18,000** (DERIVED arithmetic check; the $/token rate is an external
assumption, not a measurement).

The incentive is real. The question this chapter answers is narrower than "does compression preserve
accuracy": CARTOGRAPH's L3 pack is **provenance-carrying**. Every unit must remain traceable to a
node id and a literal source span, because the R10 closed-vocabulary citation contract and the R11
NLI gate both require a verbatim `evidence_span` — no span, no citation, and an unsupported
hypothesis is capped at "medium" rather than "high" confidence. A method benchmarked as
"accuracy-preserving" on a metric that never checks citations can silently destroy exactly the
property CARTOGRAPH depends on. That is the real risk, and the literature confirms it directly.

## 2. The compression toolkit, with real numbers

Five mechanisms are in active use, and the granularity each operates at is the decisive variable.

**Perplexity/entropy filtering (token/phrase level).** Selective Context (Li, 2023, arXiv 2304.12102)
uses a smaller causal LM's self-information to drop the least-informative tokens, phrases, or
sentences before the target LLM sees them. LLMLingua v1 (Jiang et al., EMNLP 2023, arXiv 2310.05736)
formalizes this with a **budget controller**, an **iterative token-level algorithm** modeling
interdependence between kept tokens, and instruction-tuning-based distribution alignment — **up to
20× compression with little performance loss** on GSM8K/BBH/ShareGPT/Arxiv-March23, and (Microsoft's
production write-up) 1.7–5.7× end-to-end latency acceleration with 20–30% shorter responses. Both
operate **below the sentence**, sometimes below the word — a kept fragment need not be a coherent
substring.

**Learned token classification.** LLMLingua-2 (Pan et al., ACL 2024 Findings, arXiv 2403.12968)
replaces causal-LM perplexity with a bidirectional encoder (XLM-RoBERTa-large/mBERT) trained by
**data distillation from a teacher LLM** to do keep/drop token classification. Across MeetingBank,
LongBench, ZeroScrolls, GSM8K, BBH: **3–6× faster** than prior compressors, **1.6–2.9×** end-to-end
latency improvement, **2–5×** compression ratios. Still a token-level decision.

**Query-aware coarse-to-fine + reordering.** LongLLMLingua (Jiang et al., arXiv 2310.06839) adds a
**coarse stage** scoring each candidate document by the perplexity of the question conditioned on it
(higher recall-at-budget than BM25/Gzip/SBERT in their own ablation), then **reorders** documents by
that score so the highest-relevance ones sit at the start of the context — a direct, measured
counter to position bias (§3–5 for why this matters). Their ablation isolates reordering's own
contribution at roughly 1–2 accuracy points on top of fine compression (NaturalQuestions, 2×
compression). Headline: up to **21.4%** improvement at **~4× fewer tokens** on NaturalQuestions/
GPT-3.5-Turbo, **94.0%** cost reduction on LooGLE, 1.4–2.6× latency acceleration, 2–6× compression.
Tellingly, it also ships a **subsequence recovery mechanism** — post-hoc string-matching the model's
output against the compressed prompt to restore original entity text via a prefix-tree lookup. That
patch exists because token-level compression breaks literal quotability of entities in the output; it
recovers only named entities the model happens to mention, not arbitrary evidence spans.

**Rewriting-based compression for RAG.** RECOMP (Xu, Shi, Choi, arXiv 2310.04408) trains an
**extractive** compressor (selects verbatim sentences) and an **abstractive** one (generates new
summary text present in no source), reporting a compression rate "as low as 6%" with minimal
end-task loss and selective augmentation (empty string when irrelevant). CompAct (EMNLP 2024, arXiv
2407.09014) generalizes to multi-hop QA with an **active/iterative** re-read-and-recompress strategy
so hop-3 information survives hop-1 compression, reporting **47×** compression on multi-hop
benchmarks. Only the extractive modes of either preserve a real, quotable span.

**Unified prune + rerank.** Provence (ICLR 2025, arXiv 2501.16214) formulates pruning as **sequence
labeling** jointly with reranking, dynamically deciding how much to prune per context rather than a
fixed ratio — "negligible to no drop" in answer quality. Architecturally the closest surveyed method
to a provenance-safe design (extractive by construction), but it evaluates answer quality, not
citation grounding — exactly the gap §3 quantifies.

**Non-textual (soft/embedding) compression.** Gist tokens (Mu, Li, Goodman, NeurIPS 2023, arXiv
2304.08467): up to **26×** compression, 40% FLOPs reduction. xRAG (NeurIPS 2024, arXiv 2405.13792)
fuses an already-computed dense-retrieval embedding into a single token, eliminating source text
entirely — **+10%** average across six tasks, **3.53×** FLOPs reduction, matching uncompressed text on
several datasets. REFRAG (Meta, arXiv 2509.01092) compresses chunks to embeddings for decoding:
**30.85×** time-to-first-token acceleration, **16×** context extension, "no loss in accuracy" — and
documents *why*: retrieved passages "often exhibit low semantic similarity due to diversity or
deduplication during re-ranking," yielding block-diagonal attention where most cross-passage compute
is wasted. **None of these three leave a textual surface.** Whatever accuracy they preserve, there is
no string left to cite — disqualifying for CARTOGRAPH's L3 regardless of benchmark favorability, a
gap that never surfaces because none of the cited benchmarks require attribution.

## 3. The central finding: accuracy survives, grounding does not

"Does compression that preserves answers also preserve grounding?" has been answered directly. Li,
Peng, and Chen ("Efficiency vs. Verifiability in Evidence-Aware RAG: Does Prompt Compression Preserve
Citation Grounding?", CustomNLP4U @ ACL 2026) run a controlled study — Self-RAG backbone,
LLMLingua-2 compressor, ASQA (citation-backed long-form QA, 948-instance dev split), varying only the
retention rate ρ ∈ {1.00, 0.80, 0.60, 0.40, 0.20} with question/instruction/retriever/generator/
decoding held fixed.

**Measured, ρ=1.00 → ρ=0.20:**

| metric | ρ=1.00 | ρ=0.20 | Δ |
|---|---:|---:|---:|
| RougeLsum | 35.34 | 33.15 | −2.19 |
| QA-F1 | 23.35 | 19.08 | −4.27 |
| Mauve | 73.88 | 59.96 | −13.92 |
| **citation_rec** | **50.10** | **10.95** | **−39.15** |
| **citation_prec** | **63.71** | **12.13** | **−51.58** |

Answer metrics move 2–4 points; citation grounding collapses **40–52 points** — an order of magnitude
larger, on the exact property CARTOGRAPH's answer contract needs. Their own framing: "answer-level
evaluation can substantially overestimate the reliability of compressed RAG in evidence-aware
scenarios." A compression method could pass every accuracy regression test and still silently ship
uncitable answers.

Their proposed fix costs something instructive. **Citation-aware hierarchical compression** keeps the
top-3 passages fully uncompressed and compresses the rest to 0.60, plus a fixed 4 high-priority
sentences/passage (lexical overlap + a digit bonus — deployable, not oracle). Result: RougeLsum 35.75
(up), citation_rec 49.80 (−0.30), citation_prec 62.55 (−1.16), length 29.29 vs 30.12. **Grounding is
almost fully recovered — at ~2.6% token reduction.** The only method shown to preserve citation
grounding under a citation-aware evaluation buys almost none of the savings that motivate compressing
in the first place. "Safe" and "compresses 4×" have not been shown to coexist for a citing system.

## 4. Why: a granularity mismatch with the provenance contract

Every method with a large reported ratio (LLMLingua's 2–20×, Gist's 26×, CompAct's 47×) operates
**below the unit a citation points at** — tokens (LLMLingua family) or whole documents collapsed into
a paragraph or embedding (RECOMP-abstractive, xRAG, REFRAG, Gist). A citation-grounding metric — or
CARTOGRAPH's R11 NLI gate — tests whether a claim's span is **literally present, verbatim**. Token
dropping leaves a subsequence, not a coherent quotable span, which is exactly why LongLLMLingua's own
authors bolted on post-hoc entity recovery. RECOMP-abstractive and every embedding method remove the
textual surface entirely — no span to check at all.

The results that survive well operate **at or above the citation unit**: RECOMP-extractive (whole
sentences), Provence (whole labeled spans, jointly reranked), and the CustomNLP4U fix (whole
promoted passages). Four independent lines converge: **compression is safe for a provenance-carrying
pack only when the unit of compression is no finer than the unit of citation.** CARTOGRAPH's L3 unit
is already the ~500-character extractive chunk from the saturating sweep — never a paraphrase, never
an embedding — so any further compression must be **unit selection/dropping**, never sub-unit
rewriting: decide which units survive a budget, never edit text inside a kept unit.

## 5. Position is not free either

Liu et al. ("Lost in the Middle", arXiv 2307.03172) show a U-shaped position-accuracy curve in
multi-document QA: best when the relevant document sits at the start or end, worse in the middle.
Multiple independent secondary summaries of the paper's tables converge on a **20–30-plus
percentage-point** drop moving the relevant passage to a mid-context position in a ~20-document
setting; we could not pull the primary table's exact per-position values this session, so treat the
magnitude qualitatively (secondary-corroborated, not primary-verified). LongLLMLingua's reordering is
a direct, measured, nearly-free response — ~1–2 points, no extra cost once relevance scores exist.

Chroma's "Context Rot" report (18 frontier models across Anthropic/OpenAI/Google/Alibaba families;
needle-in-haystack variants, LongMemEval at ~113k tokens, a repeated-words task) adds a
counter-intuitive finding: performance degrades unevenly as length grows even with an easy needle,
distractors compound non-uniformly, and — most relevant here — **models perform worse when the
surrounding context preserves logical coherence; shuffling the haystack improved performance** in
their tests. This is real tension with grouping CARTOGRAPH's pack by topic for readability. But
Chroma's finding was measured on synthetic distractor material, not a pack of pre-filtered,
deduplicated, genuinely relevant units — so applicability to L3 specifically is **not established**
and warrants a direct ablation rather than import as a rule.

## 6. Contradiction, redundancy, and a safety net

A compressed pack that collapses two conflicting evidence units into one is worse than either full
inclusion or omission. WikiContradict (NeurIPS 2024 D&B, arXiv 2406.13805) — 253 human-annotated
contradictory-passage instances, 5 LLMs, 3,500+ human judgments, plus an automated F=0.8 estimator
over 1,500+ answers from 7 LLMs — finds that when given two contradictory passages, **all** tested
models struggle to reflect the conflict accurately, especially implicit contradictions requiring
reasoning. A commonly-informally-cited accuracy contrast between single-passage and contradictory-pair
settings could not be traced to a primary source this session and is **UNVERIFIED** — omitted. The
qualitative finding stands on its own: a silent merge-or-drop of one side of a contradiction during
compression is actively dangerous, arguing for detect-then-preserve as a pre-compression gate, not a
post-hoc repair.

On redundancy: REFRAG's own rationale — retrieved passages "often exhibit low semantic similarity due
to diversity or deduplication during re-ranking" — describes their benchmark corpora post-rerank, not
a general law. No peer-reviewed benchmark measuring semantic deduplication of near-duplicate evidence
as a distinct lever (separate from token compression) was found — only informal write-ups. This is an
**open measurement gap**: if a retriever already reranks for diversity (as CARTOGRAPH's RRF-fused
dense+BM25+graph retrieval implicitly does — near-duplicates tend to share rank and get suppressed by
fusion), dedicated dedup may add little; if it doesn't, it is a second, unit-preserving lever worth
building. Should be measured on CARTOGRAPH's own retrieval output, not assumed.

A cheap safety net exists regardless: MiniCheck (Tang, Laban, Durrett, EMNLP 2024, arXiv 2404.10774),
a 770M-parameter sentence-level fact-checking model scored on LLM-AggreFact, reported to match
GPT-4-level grounding judgment at **400× lower cost**. This is exactly the model class CARTOGRAPH
already budgets for its R11 grounding step. Applied to compression specifically: re-verify surviving
units against the *original, uncompressed* source, cheaply enough per pack to run on every request —
turning "is this compressor safe" from an offline benchmark question into a per-query, self-auditing
gate.

## 7. Synthesis for CARTOGRAPH's L3

1. **Compress by dropping units, never by rewriting inside a unit.** The only regime shown (§3–4) to
   hold grounding near-baseline operates at or above the citation-unit boundary. L3's existing
   ~500-character extractive unit is the right granularity; "compression" there means which units
   survive a token budget, not how to shorten one.
2. **Spend the compression budget on retrieval depth, not on shrinking a fixed pack.** The literature's
   only safe method buys ~2.6% token reduction. The $18,000/M-query saving is better hunted by
   retrieving fewer, better-targeted units up front (a precision problem, L2's job) than by
   lossily re-encoding a fixed-size pack after the fact.
3. **Order matters and is nearly free.** Place highest-confidence units first, per LongLLMLingua's
   ~1–2-point reordering result; do not assume topic-coherent grouping is neutral — Chroma's
   coherence-hurts finding is a real warning to test directly on L3's own pack shape, not import
   blind.
4. **Verify after compressing, every time, cheaply.** A MiniCheck-class re-check of every surviving
   unit against its source (already budgeted in R11) converts a thin, literature-measured safety
   margin (§3) into an online, self-correcting gate against its worst failure mode: silent,
   undetectable citation loss.

## Open problems (candidate novel contributions)

- **No published work measures compression safety on a graph-structured, multi-hop provenance pack.**
  Every surveyed study (RECOMP, CompAct, Provence, the CustomNLP4U grounding study) uses flat passage
  retrieval. Whether CARTOGRAPH's citation-grounding collapse curve (§3) looks the same on a fused
  dense+BM25+graph pack with timeline and standing-instruction content is unmeasured anywhere.
- **The safe/large-compression frontier is empirically unestablished.** Large-ratio methods are
  unevaluated for grounding; the one grounding-evaluated method achieves ~1.03×. No paper reports a
  Pareto curve of ratio vs grounding loss at intermediate ratios (2×, 4×) with a citation-aware,
  unit-preserving method — a direct, buildable extension of the CustomNLP4U protocol.
- **Contradiction-aware compression as a first-class step** has no dedicated benchmark: WikiContradict
  measures generation-time handling, not whether a compression stage preserves both sides of a
  detected contradiction through to the pack. Proposed, unverified.
- **Semantic dedup's marginal value over an already-diversity-reranked set** is an open measurement
  (§6), not a settled fact — worth resolving on CARTOGRAPH's own corpus before building a dedicated
  stage.
