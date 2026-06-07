# R4 — Grounding, Citation & Anti-Hallucination Research

**Role in the redesign:** The read path currently produces answers with only 23% claim-entailment
(audit finding G4) and silently asserts causal claims the graph does not entail (G4, G6).
This document surveys the best available techniques for:

1. Decomposing LLM output into verifiable per-claim units
2. Attributing each claim to a specific graph node / evidence span
3. Gating causal assertions ("X caused Y") behind explicit entailment checks
4. Abstaining honestly when the evidence doesn't support a claim
5. Replacing the current generic DeBERTa-MNLI verifier with a purpose-built grounding model

All techniques below are assessed for adaptation to our specific stack:
Mistral-Small / Mistral-Medium synthesis → 50-node bounded subgraph →
DeBERTa-NLI gate (R11). The goal is zero un-grounded causal claims in the output.

---

## Architecture Context (from 00_pipeline_map.md)

The current grounding problem lives at three stages:

| Stage | Current behaviour | Gap |
|-------|-------------------|-----|
| R8 hypothesize | Mistral-Medium proposes hypotheses from F#/E# refs | Refs are cited by *number* but the model is not forced to quote the span |
| R10 synthesize | Mistral-Medium writes narrative, attaches evidence_chain list | Chain built post-hoc; causal language not constrained |
| R11 NLI gate | DeBERTa-MNLI checks root-cause sentence against all F/E facts | 23% pass rate; aggregate telemetry can never entail aggregate claims |

The redesign must fix all three without changing the write path or the graph schema.

---

## Ranked Recommendations

### #1 — MiniCheck-FT5 as the Grounding Verifier (replaces DeBERTa-MNLI in R11)

**Paper:** "MiniCheck: Efficient Fact-Checking of LLMs on Grounding Documents"
— Liyan Tang et al., EMNLP 2024
**URL:** https://arxiv.org/abs/2404.10774 · GitHub: https://github.com/Liyan06/MiniCheck

**How it works.**
MiniCheck is a purpose-built binary claim verifier (document, claim) → supported/unsupported.
Three model variants are available: MiniCheck-Rbta (RoBERTa-large, 355M), MiniCheck-Dbta
(DeBERTa-large, 355M), and MiniCheck-FT5 (Flan-T5-large, 770M). All trained on GPT-4-generated
synthetic data that introduces realistic, multi-fact errors. On the unified LLM-AggreFact
benchmark (10 datasets, ~13k examples):

| Model | Balanced Accuracy |
|-------|-------------------|
| DeBERTa-MNLI (our current R11) | ~61–63% |
| MiniCheck-Rbta | 72.7% |
| MiniCheck-Dbta | 72.6% |
| MiniCheck-FT5 | 74.7% |
| GPT-4 | 75.3% |
| Bespoke-MiniCheck-7B | SOTA regardless of size |

MiniCheck-FT5 matches GPT-4 at 400× lower cost. It checks *multiple facts per sentence*
simultaneously — no per-claim decomposition required at inference time. Drop-in replacement:
call `minicheck.score(docs=[node_text], claims=[sentence])`.

**Why it fits our design.**
- Current R11 uses DeBERTa-MNLI (generic MNLI training; not grounding-specific). Swap is
  a one-line model change in `brain/read/synthesize.py::_nli_gate_chain()`.
- MiniCheck checks a *claim against a document* — exactly our use case: each evidence_chain
  sentence vs the source signal's `normalized_text`.
- Handles the aggregate-claim problem better than MNLI: trained on realistic LLM outputs
  including aggregate statistics, not just NLI sentence pairs.
- Runs on CPU/MPS (same footprint as current DeBERTa). Already aligned with the COST
  PRINCIPLE: cheap encoder on the bulk, no LLM per claim.

**Concrete adaptation to our read path.**
Replace `verifier.entailment_score(premise, claim)` in `synthesize.py` (line ~192) with
`minicheck.score(docs=[premise], claims=[claim])[0]`. Keep the same `ANSWER_NLI_ENTAIL_MIN`
threshold but now it measures true grounding probability, not generic MNLI entailment.
For aggregate E-ref claims (e.g. "211 events tagged v2.2.1"), the premise should be the
*aggregated event summary* produced by R5.5, not a single event record.

**Trade-offs.**
- 770M parameters, needs ~1.5GB RAM. MPS-compatible.
- Not causal-aware: it verifies "can this claim be read off the source?", not "is this
  causal claim logically defensible?". Still needs a separate causal-assertion gate (see #3).
- Bespoke-MiniCheck-7B is more accurate but 10× larger — use FT5 for the bulk, 7B only
  for the final root-cause sentence.

---

### #2 — FActScore-style Atomic Claim Decomposition before NLI Gate

**Paper:** "FActScore: Fine-grained Atomic Evaluation of Factual Precision in Long Form
Text Generation" — Min et al., EMNLP 2023
**URL:** https://aclanthology.org/2023.emnlp-main.741 · GitHub: https://github.com/shmsw25/FActScore

**How it works.**
FActScore breaks a long-form output into short, context-independent *atomic claims* (e.g.
"checkout success rate fell from 91% to 61%" → two atoms: "checkout success rate was 91%"
and "checkout success rate fell to 61%"). Each atom is then verified independently against
a knowledge source. The score = fraction of atoms supported. This prevents a single complex
sentence from masking a hallucinated sub-claim inside an otherwise-correct sentence.

The verification pipeline: (a) LLM decomposes the paragraph into atoms (Mistral-Small can
do this at temp=0 with a simple prompt), (b) each atom is checked against its cited evidence
node with MiniCheck, (c) atoms that fail become explicit `ungrounded_claims` in the output.

**Why it fits our design.**
- Our R10 synthesize output already has evidence_chain with F# cites. The problem is that
  a chain entry like "The v2.2.1 deploy caused the promo validation failure rate to spike [F3]"
  is *one sentence* with *two atoms*: (atom1) "v2.2.1 was deployed" (verifiable from F3) and
  (atom2) "the deploy caused the spike" (not verifiable — correlation only). Claim decomposition
  exposes the un-entailed atom.
- Mistral-Small at temp=0 is a reliable atomic decomposer — costs ~100 tokens per chain entry,
  runs in parallel with the main synthesis.
- VERISCORE (ACL Findings 2024) extends FActScore to handle "unverifiable" claims — atoms
  that are subjective or refer to future state are flagged separately from hallucinated ones.

**Concrete adaptation.**
Add a `decompose_claims(sentence, cited_node_text)` step before R11:

```
For each sentence in evidence_chain:
  atoms = mistral_small(f"Break into minimal atomic claims: {sentence}", temp=0, seed=0)
  for atom in atoms:
    if "caus" in atom or "led to" in atom or "result" in atom:
      → causal_gate(atom, cited_node_text)  # see #3
    else:
      → minicheck(docs=[cited_node_text], claims=[atom])
  grounded_fraction = supported / total
  if grounded_fraction < ATOM_GROUNDING_FLOOR (0.67):
      mark sentence as partially_ungrounded
      strip causal language → rephrase as "correlates with" / "preceded by"
```

**Trade-offs.**
- Adds ~100–200 tokens of Mistral-Small overhead per chain sentence (6–12 sentences typical).
  At 15 chain entries that is at most ~2000 tokens — cheap.
- Decomposition quality depends on Mistral-Small consistency. Use the fixed `seed=0, temp=0`
  already standard in our pipeline.
- Over-decomposition (splitting "from 91% to 61%" into two useless atoms) can be filtered by
  requiring atoms to be ≥8 words.

---

### #3 — Causal-Claim Gate: Explicit "Correlation ≠ Causation" Enforcement

**Paper:** "LLM Cannot Discover Causality, and Should Be Restricted to Non-Decisional Support
in Causal Discovery" — 2025
**URL:** https://arxiv.org/abs/2506.00844

**Why this is the most important finding for our design.**
The paper proves that LLM autoregressive training captures word-order correlations, not causal
mechanisms. Key failure mode: *post hoc ergo propter hoc* — models assume temporal precedence
implies causation. This is exactly the bug in our R10 output ("the v2.2.1 deploy *caused*
the checkout failure") when all our graph actually stores is `TEMPORAL_NEAR` and
`SHARED_ENTITY(v2.2.1)` edges.

The paper recommends LLMs be **restricted to non-decisional support** in causal pipelines:
they may identify candidate mechanisms from correlated evidence, but must not determine
edge existence or direction. This maps directly to our §7 "hallucination firewall":
causality is a query-time *hypothesis*, not a stored or asserted fact.

**Concrete adaptation.**
Add a `_causal_assertion_gate()` function called on every sentence containing causal language
before it enters the evidence_chain:

```python
CAUSAL_PHRASES = ["caused", "led to", "resulted in", "due to", "because of",
                  "triggered", "drove", "produced", "induced"]

def _causal_assertion_gate(sentence: str, evidence_pack: list[str]) -> tuple[str, str]:
    """
    Returns (safe_sentence, confidence_cap).
    Rewrites causal language to correlational unless the evidence_pack contains
    a literal quote supporting the causal link.
    """
    has_causal = any(p in sentence.lower() for p in CAUSAL_PHRASES)
    if not has_causal:
        return sentence, "high"

    # Check: does any evidence span contain a direct causal statement?
    for evidence in evidence_pack:
        if minicheck.score(docs=[evidence], claims=[sentence])[0] > 0.75:
            # The evidence literally says this caused that → keep causal language
            return sentence, "medium"  # still cap at medium per CLAUDE.md §0d

    # No evidence entails the causal claim → rewrite
    safe = re.sub(
        r'\b(caused|led to|resulted in|due to|because of|triggered|drove)\b',
        'correlates with', sentence, flags=re.I
    )
    return safe, "low_causal"  # flag for caveat generation
```

This implements the CLAUDE.md §7 firewall in code: the model *proposes* causal hypotheses
(R8) but R10 is not allowed to *assert* them without a literal entailing span.
Causality language that passes the gate is downgraded to "correlates with / precedes / 
is associated with" and flagged in the `counter_evidence` field.

**Integration point:** `synthesize.py` just before `_nli_gate_chain()` — iterate
`evidence_chain` entries through `_causal_assertion_gate()`, then pass survivors to MiniCheck.

---

### #4 — GRACE-style Evidence-Sufficiency Check before Synthesis (Abstention Gate)

**Paper:** "GRACE: Reinforcement Learning for Grounded Response and Abstention under
Contextual Evidence" — Zhao et al., 2025
**URL:** https://arxiv.org/abs/2601.04525 · GitHub: https://github.com/YiboZhao624/Grace

**How it works.**
GRACE uses a multi-stage gated reward: (1) format check, (2) path selection (evidence path
vs. llm-knowledge path), (3) content accuracy. The path selection reward teaches models to
assess *evidence sufficiency* before answering — if the retrieved context doesn't contain
enough to answer, the model picks the `<llm>` path and explicitly disclaims.

The GRACE insight directly applicable without RL training: **before R8 hypothesize**, check
whether the survivors + event_scan together constitute *sufficient evidence* to support the
query's intent. If survivors < `EVIDENCE_MIN_GROUNDED` (e.g. 8) AND event_scan is None,
the investigation should return an honest "insufficient evidence" result rather than
reasoning over a thin set and producing confident-but-ungrounded hypotheses.

**Concrete adaptation (inference-time, no RL required).**
Add `_evidence_sufficiency_check()` between R7 (bound) and R8 (hypothesize):

```python
EVIDENCE_MIN_GROUNDED = 6   # minimum grounded survivors before synthesis
EVIDENCE_MIN_TELEMETRY = 3  # minimum telemetry events for quantitative claims

def _evidence_sufficiency_check(survivors, event_scan, query) -> dict:
    n_grounded = sum(1 for s in survivors if s.get("consensus", 0) >= 0.67)
    has_telemetry = event_scan is not None and event_scan.get("total_events", 0) >= EVIDENCE_MIN_TELEMETRY
    if n_grounded < EVIDENCE_MIN_GROUNDED and not has_telemetry:
        return {
            "sufficient": False,
            "reason": f"Only {n_grounded} grounded signals found; cannot support a confident root-cause claim.",
            "recommendation": "Expand scope (RECALL_WIDE=1) or rephrase query."
        }
    return {"sufficient": True}
```

If `sufficient=False`, skip R8/R9/R10 entirely and return the GRACE `<llm>` analogue:
an honest "I found X signals but they are insufficient to identify a root cause with
confidence" message with the signals listed. This is the "no-data exit" from CLAUDE.md §0d
but now quantitatively defined.

**Trade-offs.**
- Full GRACE training requires RL (DAPO). The inference-time version above is a heuristic
  that captures the intent without the reward structure.
- The threshold `EVIDENCE_MIN_GROUNDED=6` needs tuning on our dataset (start conservative).
- GRACE baselines show that simple prompting ("if you don't have enough evidence, say so")
  degrades abstention performance — the check should be *code-enforced*, not prompt-instructed.

---

### #5 — Self-RAG Reflection Tokens: Per-Sentence Grounding at Generation Time

**Paper:** "Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection"
— Asai et al., ICLR 2024
**URL:** https://arxiv.org/abs/2310.11511 · GitHub: https://github.com/AkariAsai/self-rag

**How it works.**
Self-RAG inserts *reflection tokens* between generated sentences. The key token for us:
`[ISSUP]` — after generating a sentence, the model assesses whether the sentence is
"fully supported", "partially supported", or "not supported" by the retrieved passage.
`[ISREL]` assesses whether a retrieved passage is even relevant before using it.
Sentences marked `[ISSUP:not_supported]` trigger re-generation or retrieval.

Self-RAG requires fine-tuning to emit these tokens. However, the *prompting analogue*
works with any instruction-tuned LLM: in the R10 synthesis prompt, instruct the model
to emit a grounding tag after each sentence:

```
After each sentence in your narrative, append one of:
  [GROUNDED: F3]    — this sentence is directly stated in F3
  [INFERRED: F3,F5] — this follows from F3 and F5 combined
  [CAUSAL: F3]      — this is a causal claim; I'm stating it as hypothesis only
  [UNVERIFIED]      — I cannot point to a specific F/E reference
```

Rules enforced in post-processing (code):
- `[UNVERIFIED]` → strip sentence from final narrative, add to `missing_data`
- `[CAUSAL: ...]` → run `_causal_assertion_gate()` on the sentence (see #3)
- `[GROUNDED: ...]` → run MiniCheck against that F-fact's text
- `[INFERRED: ...]` → run MiniCheck with combined premises, accept if ≥0.55

**Why it fits our design.**
- No fine-tuning required — implemented as a structured output instruction to Mistral-Medium.
- Directly addresses audit finding G4: the model is now responsible for declaring each
  sentence's evidentiary status at generation time, not post-hoc.
- Mistral-Medium at temp=0, seed=0 is already instruction-following; adding tag constraints
  is well within its capability for 30-fact evidence packs.
- Integrates with existing `SYNTH_MANDATORY_ANCHORS` logic in `synthesize.py` — anchor hits
  can be cross-checked against `[GROUNDED]` tags.

**Concrete prompt addition for R10 (`synthesize.py`).**
Add to the synthesis system prompt (after the existing evidence pack instructions):

```
GROUNDING DISCIPLINE:
After every sentence that makes a factual or causal claim, append a grounding tag:
  [GROUNDED:F#] if the sentence is directly stated in fact F#
  [INFERRED:F#,E#] if the sentence follows from combining multiple facts
  [CAUSAL:F#] if the sentence implies X caused Y — you MUST state it as a hypothesis
  [UNVERIFIED] if you cannot point to a specific F# or E# reference

Sentences tagged [UNVERIFIED] will be removed. Be conservative.
```

**Trade-offs.**
- Adds 3–5 tokens per sentence. On a 900-token narrative that is ~30 extra tokens — negligible.
- Mistral-Medium may occasionally emit malformed tags. Fallback: if a sentence has no tag
  and contains causal language, force `[CAUSAL]` treatment.
- The ISREL analogue (filtering retrieved passages before use) maps to R5c reduce — the
  jury already does this, so no additional work needed there.

---

### #6 — ProgRAG Progressive Path Verification for Multi-Hop Reasoning

**Paper:** "ProgRAG: Hallucination-Resistant Progressive Retrieval and Reasoning over
Knowledge Graphs" — Nov 2025
**URL:** https://arxiv.org/abs/2511.10240

**How it works.**
ProgRAG decomposes complex questions into ordered sub-questions, builds partial reasoning
paths one hop at a time, and applies *uncertainty-aware pruning* at each hop. At each step:
(1) semantic retrieval selects candidate triples, (2) the LLM ranks them via CoT, (3) if
the LLM's uncertainty (aleatoric uncertainty > 1.55 threshold) is high, the system requests
more evidence before proceeding. Final answer is produced only when the full path is built.

The key anti-hallucination mechanism: **the LLM never decides unilaterally whether to continue
or stop** — that decision is made by a *measured uncertainty score*, not the model's
self-report. This avoids the "premature termination" and "unnecessary continuation" failure
modes documented in our audit (G2: 3/51 commits surfaced).

**Concrete adaptation to our R8.5 agent.**
The existing agent (ReAct, up to 8 steps) already approximates this. The ProgRAG improvement:
add an uncertainty gate to the agent's tool loop. After each `search_integration()` or
`neighbors()` call:

```python
def _uncertainty_gate(finding: str, query_emb, KG) -> float:
    """Returns aleatoric uncertainty proxy: 1 - max_cosine_in_finding"""
    node_ids = extract_node_ids(finding)
    if not node_ids:
        return 1.0  # high uncertainty: no nodes found
    cosines = [KG.cosine(query_emb, KG.node_emb(nid)) for nid in node_ids]
    return 1.0 - max(cosines) if cosines else 1.0

AU_THRESHOLD = 0.55  # continue searching if uncertainty > this
```

If `uncertainty_gate() > AU_THRESHOLD`, the agent *must* call another search tool before
using `finish`. This prevents the agent from synthesizing a path with only weak-cosine
nodes — exactly the case where GitHub commits were under-retrieved.

**Trade-offs.**
- Full ProgRAG uses a fine-tuned GNN for uncertainty; our proxy (1 - max cosine) is coarser
  but zero-cost and calibrated to our embedding space.
- The 1.55 threshold in ProgRAG is aleatoric uncertainty (evidential models); our cosine
  proxy needs its own calibration (start at 0.55, the SCOPE floor).
- Integration with existing agent.py: add the gate inside `explore()` at agent.py line ~350
  in the ReAct loop, checking after each non-finish tool call.

---

### #7 — HALT-RAG Ensemble NLI + Lexical Signals for Calibrated Abstention

**Paper:** "HALT-RAG: A Task-Adaptable Framework for Hallucination Detection with Calibrated
NLI Ensembles and Abstention" — Sep 2025
**URL:** https://arxiv.org/abs/2509.07475

**How it works.**
HALT-RAG combines two frozen NLI models (RoBERTa-large-MNLI + DeBERTa-v3-large) with
lightweight lexical features (ROUGE-L, Jaccard, length ratios) via a task-specific
meta-classifier. Text is chunked in non-overlapping 320-token windows. The meta-classifier
outputs a calibrated probability (Platt scaling for SVC, isotonic regression for LR).
An abstention threshold is set to maintain precision ≥ 0.70. Achieved F1 = 0.9786 on QA.

**Relevance to our R11 NLI gate.**
HALT-RAG's insight: *ensemble* NLI + lexical is significantly more calibrated than any
single NLI model. Our current single DeBERTa-MNLI gate is the weakest point of the pipeline.
A HALT-RAG-style ensemble would give calibrated probabilities, enabling *per-claim confidence
bands* rather than binary pass/fail.

**Concrete adaptation.**
Replace the R11 single-model call with a two-model ensemble + lexical features:

```python
def _ensemble_entailment(premise: str, claim: str) -> float:
    # Model 1: MiniCheck-FT5 (grounding-specific)
    mc_score = minicheck.score(docs=[premise], claims=[claim])[0]
    # Model 2: DeBERTa-v3-large MNLI (current model)
    db_score = verifier.entailment_score(premise, claim)
    # Lexical signal
    rouge = rouge_l(premise, claim)
    # Simple logistic blend (no retraining needed, tune alpha/beta)
    alpha, beta, gamma = 0.5, 0.3, 0.2
    return alpha * mc_score + beta * db_score + gamma * rouge
```

Use the blended score in place of `verifier.entailment_score()` in `_nli_gate_chain()`.
With calibrated probabilities: scores 0.45–0.55 → `uncertain` (flag but don't strip),
scores < 0.45 → `ungrounded` (strip or rewrite), scores > 0.55 → `grounded`.

**Trade-offs.**
- Adds one MiniCheck inference per chain entry (same latency as an extra NLI pass — fast).
- The lexical component (ROUGE-L) is trivially cheap.
- Full HALT-RAG meta-classifier requires a labeled training set; our adaptation uses a
  fixed linear blend, which is less adaptive but requires zero annotation.

---

### #8 — ALCE / Fine-Grained Grounded Citations (FRONT)

**Paper 1:** "Enabling Large Language Models to Generate Text with Citations"
(the ALCE benchmark) — Gao et al., EMNLP 2023
**URL:** https://arxiv.org/abs/2305.14627

**Paper 2:** "Learning Fine-Grained Grounded Citations for Attributed Large Language Models"
(FRONT framework) — ACL Findings 2024
**URL:** https://arxiv.org/abs/2408.04568

**How ALCE works.**
ALCE defines the task: given a query + retrieved passages, generate an answer where every
sentence cites the specific passage(s) that support it. Metrics: citation recall (fraction
of sentences that have at least one correct citation), citation precision (fraction of
cited passages that actually support the sentence), and correctness. Key finding: even the
best models (2023) lacked complete citation support 50% of the time on ELI5.

FRONT extends ALCE by requiring models to cite *supporting quotes* (specific spans), not
just document identifiers. LLaMA-2-7B trained with FRONT improved citation quality by
14.21% on ALCE. The critical insight: when the model must quote the span, it cannot
fabricate a citation — the quote acts as a *verifiable ground truth*.

**Adaptation without fine-tuning (inference-time prompt).**
Add to the R10 synthesis prompt:

```
CITATION FORMAT: After each factual sentence, write the citation as:
  [F3: "exact quote from F3 that supports this sentence"]
The quoted text MUST be a substring of the F3 evidence text. If you cannot find
an exact supporting quote, write [F3: INFERRED] instead.
```

Post-processing: run `claim in evidence_text` substring check (already done in jury.py
lines 64–74 for evidence_span). If the quoted string is NOT a real substring of F#'s
`normalized_text`, replace with `[F3: INFERRED]` and flag for the `ungrounded_claims` list.
This is the verbatim-quote grounding lock from CLAUDE.md §0d applied to the synthesis stage.

**Why this is a high-leverage change.**
The jury (R5b) already enforces verbatim spans *for each node's jury vote*. The synthesis
stage (R10) currently does NOT enforce this — citations are F-numbers but the model can
attach the wrong number or hallucinate the connection. Quote-anchored citations close that gap.

---

## Summary Table

| # | Technique | Fixes Audit Gap | Complexity | Model/Cost | Recommended Priority |
|---|-----------|-----------------|------------|------------|---------------------|
| 1 | MiniCheck-FT5 drop-in verifier | G4 (23% entailment) | Low — one-line swap | 770M, MPS | **Implement first** |
| 2 | FActScore atomic decomposition | G4 (hidden sub-claims) | Medium — Mistral-Small call | ~100 tok/sentence | **Implement with #1** |
| 3 | Causal-assertion gate | G4, G6 (causal hallucination) | Low — regex + MiniCheck | Negligible | **Implement with #1** |
| 4 | Evidence sufficiency check (GRACE) | G4 (thin evidence → false confidence) | Low — code only | Zero | **Implement first** |
| 5 | Self-RAG reflection tags in R10 prompt | G4, G6 (per-sentence grounding) | Medium — prompt + post-proc | ~30 extra tok | **Implement with #1** |
| 6 | ProgRAG uncertainty gate in agent | G2 (GitHub commits under-retrieved) | Medium — agent loop change | Cosine only | Implement in Phase 2 |
| 7 | HALT-RAG ensemble NLI | G4 (calibrated confidence) | Low — blended scoring | MiniCheck + DeBERTa | Implement with #1 |
| 8 | ALCE quote-anchored citations | G4 (citation precision) | Low — prompt + substr check | ~15 tok/citation | **Implement with #1** |

---

## Recommended Implementation Order (Phase 1 — Fix Grounding)

**Step 1:** Swap DeBERTa-MNLI for MiniCheck-FT5 in R11 (`synthesize.py` + `brain/verifier.py`).
Use MiniCheck's `score()` API. Keep the same `ANSWER_NLI_ENTAIL_MIN` knob.
Expected: claim entailment rises from 23% toward 70%+.

**Step 2:** Add evidence sufficiency check between R7 and R8 (`investigate_all.py` around
line 280). Gate: `n_grounded_survivors < 6 AND event_scan is None` → early honest exit.

**Step 3:** Add causal-assertion gate + atomic decomposition to R10 synthesis prompt
and post-process `evidence_chain` entries before NLI check. This is the most direct fix
for the "root cause not entailed" finding.

**Step 4:** Add Self-RAG reflection tags to the R10 synthesis system prompt. Post-process
to strip `[UNVERIFIED]` sentences and reroute `[CAUSAL]` sentences through the causal gate.

**Step 5:** Add quote-anchored citation format to R10 synthesis prompt. Apply substring
check (reuse jury.py logic).

**Step 6 (Phase 2):** Add uncertainty gate to R8.5 agent tool loop. This improves under-reach
(G2, G8) rather than grounding per se.

**Step 7 (Phase 2):** Add HALT-RAG ensemble blend in `_nli_gate_chain()` for calibrated
per-sentence confidence bands instead of binary pass/fail.

---

## Key Causal-Claim Policy (derived from research)

Based on the findings from [2506.00844] and the Corr2Cause benchmark results (GPT-4 F1 = 29.08
on causal inference, barely above random), we enforce the following policy throughout the
read path, consistent with CLAUDE.md §7:

| Evidence in graph | Permitted assertion | Confidence cap |
|-------------------|---------------------|----------------|
| Literal text: "X caused Y" (REFERENCES/MENTIONS) | "X caused Y" | medium (per CLAUDE.md §0d) |
| SHARED_ENTITY(v2.2.1) + TEMPORAL_NEAR | "X correlates with / preceded Y" | medium |
| SIMILAR_TO only | "X is semantically related to Y" | low |
| No graph edge between X and Y | Must not assert connection | abstain |

The causal-assertion gate (#3 above) encodes this policy in code. The R8 hypothesize
stage produces *hypotheses*, not assertions — this distinction must be preserved in R10
synthesis by enforcing the `[CAUSAL]` tag treatment.

---

## Citations

1. MiniCheck (EMNLP 2024) — https://arxiv.org/abs/2404.10774 | https://github.com/Liyan06/MiniCheck
2. FActScore (EMNLP 2023) — https://aclanthology.org/2023.emnlp-main.741 | https://github.com/shmsw25/FActScore
3. LLM Cannot Discover Causality (2025) — https://arxiv.org/abs/2506.00844
4. GRACE (2025) — https://arxiv.org/abs/2601.04525 | https://github.com/YiboZhao624/Grace
5. Self-RAG (ICLR 2024) — https://arxiv.org/abs/2310.11511 | https://github.com/AkariAsai/self-rag
6. ProgRAG (2025) — https://arxiv.org/abs/2511.10240
7. HALT-RAG (2025) — https://arxiv.org/abs/2509.07475
8. ALCE benchmark (EMNLP 2023) — https://arxiv.org/abs/2305.14627
9. FRONT fine-grained citations (ACL Findings 2024) — https://arxiv.org/abs/2408.04568
10. RAGAS faithfulness framework (EACL 2024) — https://arxiv.org/abs/2309.15217
11. VeriScore / verifiable claims (ACL Findings 2024) — https://arxiv.org/abs/2406.19276
12. eTracer claim-level grounding (2025) — https://arxiv.org/abs/2601.03669
13. PaperTrail claim-evidence interface (2026) — https://arxiv.org/abs/2602.21045
14. Follow the Path KG reasoning (2025) — https://arxiv.org/abs/2505.11140
15. CoT-RAG (2025) — https://arxiv.org/abs/2504.13534
16. C2-Cite contextual citation (2026) — https://arxiv.org/abs/2602.00004

---

*Written by R4-grounding-citation research agent, 2026-06-06.*
*All file:line references point to the live codebase as mapped in 00_pipeline_map.md.*
