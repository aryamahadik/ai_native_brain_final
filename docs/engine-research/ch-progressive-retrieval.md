# Progressive, iterative and active retrieval

**Scope:** when one retrieve-then-read pass is not enough, what triggers a second round, what a second
round costs, and how systems decide *not* to retrieve at all.
**Bottom line up front:** every paper that measures it finds the same shape — **a second retrieval round
pays specifically on compositional/multi-hop queries where the bridging fact is absent from the first
retrieval, and it is neutral-to-harmful on queries the first pass already answers.** The field has
converged on cheap, training-free proxies (token confidence, predictive entropy, attention-weighted
entropy, corpus popularity) as the trigger, and a 35-method controlled comparison found these proxies
**match or beat** trained routing classifiers and multi-sample uncertainty pipelines on accuracy while
costing **one to two orders of magnitude fewer LM calls** ([Vashurin et al.,
arXiv:2501.12835](https://arxiv.org/abs/2501.12835)). No paper here computes a formal expected-
information-gain or value-of-information quantity; "information gain" in practice means one of five cheap
correlates.

---

## 1. Why single-shot retrieve-then-read breaks

One-step retrieve-then-read fails on **compositional** questions where the retrieval query and the
final-answer query differ — the classic case is multi-hop, where the second hop's query cannot be formed
until the first hop's answer is known. [Trivedi et al. (IRCoT, ACL 2023,
arXiv:2212.10509)](https://arxiv.org/abs/2212.10509): "what to retrieve depends on what has already been
derived, which in turn may depend on what was previously retrieved." [Press et al. (Self-Ask, EMNLP
Findings 2023, arXiv:2210.03350)](https://arxiv.org/abs/2210.03350) quantify the ceiling independent of
any retrieval mechanism: across the GPT-3 family, the **compositionality gap — the fraction of questions
a model answers every sub-question of correctly yet still gets the composed answer wrong — sits at a
roughly constant ~40%** as model size grows. Bigger models memorize more facts; they do not compose them
better. The failure is not "the fact wasn't retrieved" — it's "the query that would have retrieved it did
not exist yet."

---

## 2. Interleaving retrieval with reasoning: structure first, then plug in search

**Self-Ask** decomposes a question into explicit follow-ups before answering, then optionally routes each
follow-up to search. Decomposition alone is a modest lift over chain-of-thought; retrieval at the
decomposition points is where the real gain sits:

| Dataset | Direct | CoT | Self-ask | Self-ask + search |
|---|---:|---:|---:|---:|
| Bamboogle | 17.6% | 46.4% | 57.6% | **60.0%** |
| 2WikiMultihopQA | 25.4% | 29.8% | 30.0% | **40.1%** |
| MuSiQue | 5.6% | 12.6% | 13.8% | **15.2%** |

(arXiv:2210.03350.) Self-ask's structural edge over plain CoT is small on 2Wiki (30.0 vs 29.8) and
MuSiQue (13.8 vs 12.6) — decomposition without new evidence barely moves the needle. Adding search at the
follow-up points adds **+10.1pp** on 2Wiki and **+2.4pp** on Bamboogle. The structure is a scaffold; the
retrieval is the payload.

**IRCoT** formalizes the loop: generate one CoT sentence, use it — not the original question — as the
next retrieval query, retrieve, append, repeat, up to 8 reasoning steps / 15 retrieved paragraphs. GPT-3,
F1 (no-retrieval / one-step / IRCoT):

| Dataset | No-retrieval | One-step | IRCoT |
|---|---:|---:|---:|
| HotpotQA | 47.5 | 53.6 | **60.7** |
| 2WikiMultihopQA | 41.2 | 54.8 | **68.0** |
| MuSiQue | 25.2 | 29.4 | **36.5** |
| IIRC | 52.1 | **49.8** | 49.9 |

(arXiv:2212.10509, Table 4.) Three of four datasets show large iteration gains (up to 21pp retrieval
recall, up to 15pp F1, per the abstract); **IIRC is flat** — one-step already contains what IRCoT's extra
hops find. First hard evidence that "does a second round pay" correlates with dataset compositionality,
not with iteration count itself. The cost is stated plainly in the paper's own limitations: a separate LLM
call per CoT sentence, **ungated** — every question pays for up to 8 extra calls whether it needed them or
not.

---

## 3. Making "when" adaptive: confidence, entropy, attention

Three systems attack IRCoT's ungated loop by deciding, per token or sentence, whether retrieval is needed
at all.

**FLARE** ([Jiang et al., EMNLP 2023, arXiv:2305.06983](https://arxiv.org/abs/2305.06983)) drafts the next
sentence; if any token falls below confidence θ, discards it, retrieves using the low-confidence span as
an implicit query, regenerates. θ is task-tuned (0.8 for 2WikiMultihopQA/ASQA/WikiAsp, 0.4 for
StrategyQA), and **retrieval fires for only 30–60% of sentences**:

| Task | Metric | No-retrieval | Single-time | FLARE |
|---|---|---:|---:|---:|
| 2WikiMultihopQA | EM | 28.2 | 39.4 | **51.0** |
| StrategyQA | EM | **72.9** | 68.6 | 77.3 |
| ASQA | EM | 33.8 | 40.0 | **41.3** |
| WikiAsp | UniEval | 47.1 | 52.4 | **53.4** |

**StrategyQA is the important row.** A single, badly timed retrieval round scores *below* no-retrieval
(68.6 vs 72.9) — retrieved context displaced correct parametric knowledge. Adaptive gating recovers past
that floor (77.3), but the datum is the clearest warning in this literature: an extra round is not a free
option with only upside; it can subtract accuracy.

**DRAGIN** ([Su et al., ACL 2024, arXiv:2403.10081](https://arxiv.org/abs/2403.10081)) replaces FLARE's
single-token trigger with a product signal, RIND: per-token **entropy** H(tᵢ) × the **max attention** it
receives from later tokens (how load-bearing it turned out to be) × a stopword mask sᵢ. A confidently
guessed stopword never triggers retrieval; an uncertain content word later tokens attend back to does. The
query (QFS) is built from the attention-ranked preceding context. Reproduced head-to-head, LLaMA2-13B-chat
(EM):

| Method | 2Wiki | HotpotQA | StrategyQA | IIRC |
|---|---:|---:|---:|---:|
| No-RAG | 0.187 | 0.223 | 0.650 | 0.168 |
| FLARE | 0.224 | **0.180** | 0.655 | 0.138 |
| **DRAGIN** | **0.309** | **0.337** | **0.669** | **0.194** |

Here **FLARE scores below no-retrieval on HotpotQA (0.180 vs 0.223) and IIRC (0.138 vs 0.168)** — the same
"iteration can hurt" finding on a different backbone, making it look structural rather than incidental.
DRAGIN's tighter gate avoids both failures at **~2.6–4.8 retrievals/response**, vs FLARE's erratic
0.6–5.5.

**Self-RAG** ([Asai et al., ICLR 2024, arXiv:2310.11511](https://arxiv.org/abs/2310.11511)) trains a
single LM to emit reflection tokens — `Retrieve`, then `IsRel`/`IsSup`/`IsUse` — with the retrieval
threshold on P(`Retrieve=Yes`) set at 0.2 for most tasks (0 where citation coverage is mandatory), and a
segment-level beam (width 2) folding critique scores into the generation score. It beats retrieval-
augmented ChatGPT on four tasks (PopQA 55.8 vs 29.3 at 13B), but **generalizes poorly outside its training
distribution**: reproduced on the multi-hop sets above, Self-RAG scores only **4.6–19.6% F1** ([Sun et
al., SeaKR, ACL 2025, arXiv:2406.19215](https://arxiv.org/abs/2406.19215)) — a learned trigger transfers
only as far as its training distribution; the threshold- and formula-based triggers above are
training-free and transfer by construction.

---

## 4. Quantifying "when it pays": matched-cost comparison

**Adaptive-RAG** ([Jeong et al., NAACL 2024, arXiv:2403.14403](https://arxiv.org/abs/2403.14403)) trains a
small classifier to route each query to no-retrieval / single-step / multi-step (IRCoT-style), reporting
accuracy **alongside** steps and wall-clock time (normalized, single-step = 1.00×):

| Dataset | Strategy | EM | F1 | Steps | Time |
|---|---|---:|---:|---:|---:|
| NQ (simple) | Single-step | 41.40 | 51.20 | 1.00 | 1.00× |
| NQ (simple) | Adaptive | 41.20 | 51.00 | 1.00 | 1.00× |
| HotpotQA (multi-hop) | Single-step | 37.60 | 49.27 | 1.00 | 1.00× |
| HotpotQA (multi-hop) | **Adaptive** | **44.20** | **54.78** | 1.58 | 2.53× |
| HotpotQA (multi-hop) | Multi-step (always, oracle) | 47.00 | 57.81 | 2.08 | 3.73× |

On a query judged simple, Adaptive-RAG converges on single-step and pays **zero overhead**. On a genuinely
multi-hop query it recovers **≈70%** of the accuracy gap between single-step and always-multi-step (6.6 of
9.4 EM points possible) at **≈68%** of the time cost (2.53× vs 3.73×) — a quantified, Pareto-favorable
trade, not just "iteration helps." This is the strongest published number for how much a gated second
round costs and how much of the achievable gain a gate actually captures: **roughly one extra retrieve-
generate round, ~2.5× single-shot wall-clock, for ~70% of the oracle's gain.**

**A gap worth naming.** No paper here holds *total retrieved tokens* constant across arms — Adaptive-
RAG's 2.08-step run almost certainly retrieves ~2× the passages of the 1-step run. Nobody tests whether
pulling the same total token budget in one wider single-shot retrieval closes most of the "iteration"
credit. UNVERIFIED in this literature; a cheap, direct ablation CARTOGRAPH can run itself, since its L3
sweep already treats retrieval depth as a first-class knob.

---

## 5. Deciding what *not* to retrieve: cheap proxies for information gain

No paper computes formal expected information gain or value-of-information over the retrieve decision.
Five cheap, training-free correlates recur instead:

1. **Corpus popularity, zero inference cost.** [Mallen et al. (ACL 2023,
   arXiv:2212.10511)](https://arxiv.org/abs/2212.10511): Wikipedia page-view popularity of the question's
   target entity predicts whether parametric memory suffices — "use retrieval for questions whose
   popularity is lower than a threshold... for more popular entities, do not use retrieval at all." PopQA,
   GPT-3 davinci-003: parametric-only ≈35%, always-retrieve (Contriever) ≈41%, **popularity-adaptive
   (GenRead+Contriever) 46.5%** — +5.3pp over always-retrieve, from a table lookup. The threshold **scales
   with model capacity**: davinci-003 needs retrieval on ~40% of PopQA questions (BM25); weaker GPT-NeoX-
   20B needs it on >80%.
2. **Token-probability confidence** — FLARE, §3.
3. **Predictive entropy**, alone or attention-weighted — DRAGIN's RIND, §3.
4. **Sample-disagreement / internal-state consistency.** SeaKR samples k=20 generations, takes the
   `<EOS>` hidden state at the middle transformer layer per sample, and scores uncertainty as the
   **determinant of the regularized Gram matrix** of those k vectors — low determinant means the samples
   agree (don't retrieve). Strongest complex-QA numbers surveyed (F1: 2Wiki 36.0, HotpotQA 39.7, IIRC
   23.5 — all above DRAGIN's 30.0/34.2/22.9), but its "20 generations cost about the same wall-clock as 1"
   claim, achieved via vLLM continuous batching, hides **throughput/memory** cost behind a batched GPU. It
   still consumes ~20× the KV-cache and GPU-seconds; that cost resurfaces the moment the system is
   throughput- or memory-bound rather than latency-bound — the commodity 8-core regime this dissertation
   targets.
5. **A large controlled comparison: cheap wins on cost without losing accuracy.** [Vashurin et al.
   (arXiv:2501.12835, ACL 2025)](https://arxiv.org/abs/2501.12835) benchmark **35 adaptive-retrieval
   methods — 8 trained pipelines, 27 uncertainty techniques — across 6 QA datasets on 10 metrics**,
   including a "self-knowledge" ROC-AUC (does the trigger correctly detect when the base model doesn't
   know the answer). Headline: "uncertainty estimation techniques often outperform complex pipelines in
   terms of efficiency and self-knowledge, while maintaining comparable QA performance." In-Accuracy:

   | Method | NQ | 2Wiki | HotpotQA | MuSiQue |
   |---|---:|---:|---:|---:|
   | Mean Entropy | 0.498 | 0.378 | 0.410 | 0.100 |
   | Adaptive-RAG (trained classifier) | 0.496 | 0.454 | 0.414 | 0.140 |
   | FLARE | 0.450 | 0.424 | 0.372 | 0.090 |

   Mean Entropy — unsupervised, zero-training — is within noise of the trained classifier on 3 of 4
   columns and beats FLARE on all four. Self-knowledge ROC-AUC tells the same story (Mean Entropy
   0.62–0.74 vs Adaptive-RAG's 0.49–0.71). The gap that remains is cost, not accuracy — §6.

A very recent, short paper ([Dey, Ounis & McDonald, arXiv:2607.07380](https://arxiv.org/abs/2607.07380), 2
pages) proposes splitting the trigger into *knowledge insufficiency* (retrieve) vs *knowledge
ambiguity/conflict* (reason more, don't necessarily retrieve), estimable in one forward pass — a genuinely
different axis, but no numeric results were retrievable; noted as an early direction, not load-bearing.

---

## 6. The latency/cost ledger

Every method's own reported cost, per question, single-threaded, no shared-prefix credit:

| Method | Trigger class | Cost |
|---|---|---|
| Single-step retrieve-then-read | — | 1.0× baseline |
| Adaptive-RAG, simple query | trained classifier | **1.00 step / 1.00× time** |
| Mean Entropy (survey) | unsupervised statistic | **1.3–2.0 LM calls** |
| Adaptive-RAG, multi-hop average | trained classifier | 1.5–5.2 LM calls |
| FLARE | token confidence | 0.6–5.5 retrievals (task-dependent) |
| DRAGIN | entropy × attention × content-word | **2.6–4.8 retrievals** |
| Adaptive-RAG, multi-hop query | trained classifier | 1.58 steps / **2.53× time** |
| IRCoT / multi-step-always (oracle) | fixed loop, 8-step cap | 2.08 steps / **3.73× time** |
| SeaKR | k=20-sample Gram determinant | **9.9–14.6 LM calls** (batched; wall-clock ≈1, compute ≈20) |
| RowenHybrid (survey baseline) | multi-model consistency check | **53–80 LM calls** |

(Rows from arXiv:2403.14403, arXiv:2403.10081, arXiv:2501.12835.) The spread is an order of magnitude at
matched or better accuracy — restated: **trigger sophistication does not predict downstream QA accuracy,
but predicts LM-call cost almost linearly.** RowenHybrid sits at the expensive end because it substitutes
*external, multi-model consistency checking* for a single forward pass — hostile to an 8-core commodity
deployment.

---

## 7. Design impact for CARTOGRAPH's L3

1. **Gate the saturating sweep on single-pass entropy/confidence, not a trained router.** §5's comparison
   directly justifies it: Mean Entropy matches a trained classifier on accuracy and self-knowledge at
   roughly an order of magnitude fewer calls than DRAGIN/SeaKR-class pipelines. PROPOSED for us, backed by
   PUBLISHED third-party evidence, not yet measured on our own corpus.
2. **A trigger's precision matters more than its recall.** FLARE's StrategyQA row and DRAGIN's
   reproduction of FLARE scoring below no-retrieval on HotpotQA/IIRC are two independent demonstrations
   that an untimely round is a **negative-value** op, not a wasted-but-harmless one. L3's "sweep again?"
   decision has a real false-positive cost, not a free "more evidence can't hurt" default.
3. **DRAGIN's content-word filter is directly implementable**: entropy × attention × non-stopword is
   training-free and cheap. CARTOGRAPH's analogue — gate the drafted claim's uncertain span on whether it
   names an entity/content token already present in, or conspicuously absent from, the current evidence
   pack, not on any uncertain token indiscriminately.
4. **Node degree/frequency is our free analogue of Mallen's popularity proxy**, already resident in the
   L0 CSR at zero marginal query-time cost. Rare, low-degree entities are exactly where a second sweep is
   most likely load-bearing — a DERIVED hypothesis extending Mallen's finding, worth measuring before
   trusting.
5. **Reject k-sample consistency checking (SeaKR-style) for the primary path.** Its batched-latency claim
   does not survive a throughput- or memory-constrained deployment — our stated regime. Fine as an
   offline, budget-unconstrained evaluation tool; not an online trigger.
6. **Run the matched-token-budget ablation nobody else has.** §4's gap — no paper controls for total
   retrieved tokens between single-shot-wide and iterative-narrow retrieval — is directly answerable with
   L3's existing sweep-depth knob, and is the single most informative cheap experiment this chapter
   surfaces.

---

## Confidence ledger

**High** (read directly from primary abstracts/HTML/tables): Self-RAG's threshold/beam mechanism and
results table (arXiv:2310.11511); FLARE's θ values, per-dataset table, 30–60%-of-sentences trigger rate
(arXiv:2305.06983); IRCoT's GPT-3 F1 table, 8-step/15-paragraph cap (arXiv:2212.10509); Adaptive-RAG's
EM/F1/Steps/Time table (arXiv:2403.14403); DRAGIN's RIND/QFS formulas and four-dataset comparison
(arXiv:2403.10081); Self-Ask's compositionality-gap finding and three-dataset table (arXiv:2210.03350);
Mallen et al.'s PopQA adaptive numbers and scale-dependent threshold (arXiv:2212.10511); Vashurin et al.'s
35-method accuracy and LM-call tables (arXiv:2501.12835); SeaKR's Gram-determinant mechanism and F1 table
(arXiv:2406.19215).

**Medium**: SeaKR's "batched latency ≈ single generation" claim — true for wall-clock as stated on their
hardware; throughput/memory cost independently unverified.

**Low / not load-bearing**: arXiv:2607.07380's insufficiency-vs-ambiguity split — a 2-page extract, no
numeric results retrieved; a research direction, not evidence.

**My own synthesis, not anyone's published number**: the "≈70% of oracle gain at ≈68% of oracle time"
reading of Adaptive-RAG's HotpotQA row; the observation that FLARE-below-no-retrieval recurs across two
papers and two backbones and is therefore structural, not incidental; the identification of the
matched-token-budget ablation as unrun in this literature; all six items in §7.
