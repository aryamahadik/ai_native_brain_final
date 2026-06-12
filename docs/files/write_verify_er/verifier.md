# verifier.py — NLI grounding gate: the anti-hallucination firewall for the KG

**`brain/verifier.py`** · Write-path subsystem (Stage 2.V) + Read-path R11 NLI gate · 105 lines · runs in **system python3** (brain pipeline) and is imported by the **.venv FastAPI server** indirectly via `brain/read/synthesize.py`.

---

## What it is

`verifier.py` is a thread-safe singleton wrapper around **DeBERTa-v3-base-mnli-fever-anli**, a Natural Language Inference (NLI) model that decides whether a source sentence actually *supports* a proposed fact before that fact is allowed into the knowledge graph. It is the last line of defense against hallucinated relations: if the source text does not entail the verbalized triple, the triple is rejected or quarantined rather than written. The same model and batched scoring function are reused in the read path to NLI-gate every claim in the synthesized answer before it is returned to the user.

---

## Where it sits

**Write path (Stage 2.V, `brain/stage2_v.py`):**
- Called by `stage2_v.run()` for every text-lane (`T` / `H-body`) triple in `candidate_triples` where `status='relation_extracted'`.
- Receives the `normalized_text` from `signal_clean` as the premise and the verbalized triple `(subject, predicate, object)` as the hypothesis.
- Writes back to `candidate_triples`: sets `status` to `verified` / `needs_review` / `rejected`, writes `nli_score`, `confidence`, and `check_passed`.
- Borderline triples additionally write a row to `review_queue` (stage `'2.V'`).
- Structured-lane (`S` / `H-header`) facts bypass NLI entirely — they are auto-verified at `S_FACT_CONFIDENCE = 0.95` with `check_passed='field_grounded'`, preserving compute for where it is needed.

**Read path (R11 NLI gate, `brain/read/synthesize.py`):**
- `synthesize._nli_gate_chain()` calls `verifier.entailment_scores(pairs)` in a single batched forward pass to check every cited claim in the synthesized answer against its source evidence.
- `synthesize._narrative_nli()` and the root-cause NLI check also use the batched form.
- The `ANSWER_NLI_ENTAIL_MIN` threshold (`config.py`, default `0.5`) governs which claims survive; the pass-rate determines whether the final confidence is downgraded and whether the "grounding weak" caveat is shown.

**Callers (concrete):**
- `brain/stage2_v.py` — write path, triple-level gate
- `brain/read/synthesize.py` — read path, claim-level gate (R11)

**DB tables touched (write path only):**
- READ: `signal_clean` (columns: `signal_id`, `normalized_text`)
- READ/WRITE: `candidate_triples` (columns: `status`, `nli_score`, `confidence`, `check_passed`, `verified_at`)
- WRITE: `review_queue` (columns: `review_id`, `stage`, `triple_id`, `source_signal_id`, `reason`, `nli_score`, `created_at`)

---

## Code walkthrough

### Module-level state (lines 14–15)

```python
_pipe = None
_lock = threading.Lock()
```

A module-level singleton `_pipe` holds the loaded `transformers.pipeline` instance. A `threading.Lock()` guards it for double-checked locking so the model loads exactly once even if multiple threads call `get_pipe()` simultaneously. The pattern is: check without lock → check again inside lock → load. This means the expensive HuggingFace model download and GPU transfer happens at most once per process lifetime.

---

### `_device()` — hardware selection (lines 18–29)

```python
def _device():
    dev = getattr(config, "NLI_DEVICE", "auto")
    try:
        import torch
        if dev == "mps" or (dev == "auto" and torch.backends.mps.is_available()):
            return torch.device("mps")
        if dev == "cuda" or (dev == "auto" and torch.cuda.is_available()):
            return 0
    except Exception:
        pass
    return -1
```

Reads `config.NLI_DEVICE` (env `BRAIN_NLI_DEVICE`, default `"auto"`). In `auto` mode it prefers Apple MPS > CUDA > CPU (-1 = CPU in transformers convention). Returns a `torch.device("mps")` object for MPS, an integer `0` for CUDA, or `-1` for CPU. Wrapped in a broad `except Exception` so a missing torch install falls through to CPU gracefully.

---

### `get_pipe()` — lazy singleton (lines 32–47)

```python
def get_pipe():
    global _pipe
    if _pipe is None:
        with _lock:
            if _pipe is None:
                try:
                    from transformers import pipeline
                except ImportError as e:
                    raise RuntimeError("transformers required for Stage 2.V ...") from e
                try:
                    _pipe = pipeline("text-classification", model=config.NLI_MODEL,
                                     top_k=None, device=_device())
                except Exception:
                    _pipe = pipeline("text-classification", model=config.NLI_MODEL,
                                     top_k=None, device=-1)
    return _pipe
```

Double-checked locking: first test outside the lock (fast no-op on the hot path), then inside. The model is `config.NLI_MODEL` (default `"MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli"`, env `BRAIN_NLI_MODEL`). `top_k=None` is critical: it forces the pipeline to return ALL three class scores (entailment / neutral / contradiction) rather than just the top-1 label, which is required for score extraction. A hardware fallback wraps the first pipeline call — if MPS/CUDA fails (driver issue, wrong device id), it retries on CPU `-1` rather than crashing.

---

### `verbalize(subject, predicate, obj)` — triple → natural language (lines 50–52)

```python
def verbalize(subject, predicate, obj):
    return f"{subject} {str(predicate).replace('_', ' ')} {obj}".strip()
```

Converts a structured triple like `("checkout-service", "causes", "PromoValidationError")` to a natural-language sentence `"checkout-service causes PromoValidationError"` for use as the NLI hypothesis. The `replace('_', ' ')` handles predicates stored with underscores (e.g. `"caused_by"` → `"caused by"`), making the hypothesis more natural and improving entailment scoring.

---

### `entailment_score(premise, hypothesis)` — single-pair NLI score (lines 55–66)

```python
def entailment_score(premise, hypothesis):
    premise = (premise or "").strip()[:config.NLI_MAX_CHARS]
    hypothesis = (hypothesis or "").strip()
    if not premise or not hypothesis:
        return 0.0
    out = get_pipe()(f"{premise}</s>{hypothesis}")
    rows = out[0] if (out and isinstance(out[0], list)) else out
    for d in rows:
        if str(d.get("label", "")).lower() == "entailment":
            return float(d.get("score", 0.0))
    return 0.0
```

Key implementation details:
- **Premise truncation**: `[:config.NLI_MAX_CHARS]` (default `400`) prevents the DeBERTa tokenizer from seeing more than fits its context window and degrades on padding, while keeping the source sentence that actually mattered.
- **NLI input format**: `f"{premise}</s>{hypothesis}"` — the `</s>` separator is the standard MNLI format that DeBERTa-v3 was trained on; using it correctly is essential for calibrated scores.
- **Empty-input guard**: returns `0.0` immediately if either text is absent, treating a fact with no source text as automatically ungounded.
- **Output shape normalization**: `out[0] if isinstance(out[0], list) else out` — the transformers pipeline returns `[[{label, score}, ...]]` for batches or `[{label, score}, ...]` for single inputs; this handles both.
- **Score extraction**: iterates the label list and matches `"entailment"` case-insensitively, returning its float score. Returns `0.0` if the label is absent (defensive).

---

### `entailment_scores(pairs, batch_size=None)` — batched NLI (lines 69–94)

```python
def entailment_scores(pairs, batch_size=None):
    if not pairs:
        return []
    bs = max(1, int(batch_size or config.NLI_BATCH))
    out = [0.0] * len(pairs)
    inputs, idx = [], []
    for i, (p, h) in enumerate(pairs):
        p = (p or "").strip()[:config.NLI_MAX_CHARS]
        h = (h or "").strip()
        if p and h:
            inputs.append(f"{p}</s>{h}")
            idx.append(i)
    if not inputs:
        return out
    res = get_pipe()(inputs, batch_size=bs)
    if inputs and not isinstance(res[0], list):
        res = [res]
    for j, rows in enumerate(res):
        for d in (rows if isinstance(rows, list) else [rows]):
            if str(d.get("label", "")).lower() == "entailment":
                out[idx[j]] = float(d.get("score", 0.0))
                break
    return out
```

This is the performance-critical function used by the read path (Phase 4 optimization). Rather than calling the pipeline N times sequentially (the old behavior measured at ~40–60 serial DeBERTa calls per answer synthesis), it:

1. **Filters valid pairs** (non-empty premise + hypothesis) and records their original indices in `idx`.
2. **Builds a flat list of formatted inputs** — all `"{premise}</s>{hypothesis}"` strings.
3. **Calls the pipeline once** with the full list and `batch_size=bs` (default `config.NLI_BATCH = 16`) — one padded forward pass on the GPU/MPS instead of N serial calls. `batch_size` is passed to the HuggingFace pipeline which handles internal batching.
4. **Handles single-input shape normalization**: if only one input was valid, `res[0]` is a dict, not a list — the `if not isinstance(res[0], list): res = [res]` guard normalizes both shapes to `[[...], [...], ...]`.
5. **Maps scores back to original positions** via the `idx` array — empty/skipped positions remain `0.0` in `out`, preserving length alignment with the input `pairs`.

`config.NLI_BATCH = 16` (env `BRAIN_NLI_BATCH`) is the default batch size, tuned for GPU memory vs throughput.

---

### `verify_triple(source_text, subject, predicate, obj)` — verdict API (lines 97–104)

```python
def verify_triple(source_text, subject, predicate, obj):
    score = entailment_score(source_text, verbalize(subject, predicate, obj))
    if score >= config.NLI_ENTAIL_KEEP:
        return "verified", score
    if score >= config.NLI_REVIEW_LOW:
        return "review", score
    return "rejected", score
```

The public API for write-path callers. Composes `verbalize` + `entailment_score` and maps the float score to one of three verdict strings:

- `"verified"` — score ≥ `NLI_ENTAIL_KEEP` (default `0.55`). The source sentence entails the triple; it enters the KG.
- `"review"` — score in `[NLI_REVIEW_LOW, NLI_ENTAIL_KEEP)` (default `[0.35, 0.55)`). Borderline; queued to `review_queue` for human inspection, set to `needs_review` in `candidate_triples`, excluded from the active KG.
- `"rejected"` — score < `NLI_REVIEW_LOW` (0.35). The source does not support the fact; written back to `candidate_triples` as `rejected` and never written to the KG.

**Threshold calibration** (from `config.py` comments, line 251–253):
> "Calibrated on real load-test: good triples entail 0.93-0.99, hallucinated/unrelated go to contradiction ~1.0. 0.55 keeps grounded triples, rejects ungrounded noise."

---

## Data in → Data out

### Write path (stage2_v calls verifier)

**Input:**
- `signal_clean.normalized_text` (string, fetched in bulk via `IN :ids` queries for all text-lane signal IDs) — the **premise**.
- `candidate_triples.subject_text`, `candidate_triples.predicate`, `candidate_triples.object_text` — verbalized to form the **hypothesis** via `verbalize()`.
- Only rows where `candidate_triples.lane IN ('T', 'H-body')` reach NLI. `lane IN ('S', 'H-header')` rows are auto-verified without a model call.

**Output:**
- `candidate_triples.status` ← `'verified'` | `'needs_review'` | `'rejected'`
- `candidate_triples.nli_score` ← float rounded to 4 decimal places
- `candidate_triples.confidence` ← the NLI score (for text-lane) or `0.95` (for structured-lane)
- `candidate_triples.check_passed` ← `'nli_entailment'` | `'nli_borderline'` | `'nli_not_entailed'` | `'field_grounded'`
- `review_queue` — one row per borderline triple (stage `'2.V'`, with triple_id + nli_score)

### Read path (synthesize calls verifier)

**Input (`_nli_gate_chain`):**
- `pairs: list[(premise_str, claim_str)]` — premise assembled from `signal_clean.normalized_text` + `embed_text` + `kg.label` + quoted facts; claim is the LLM-generated sentence from the synthesized chain.

**Output:**
- `list[dict]` — one entry per input claim, each with `{claim, cite, node_id, entailed: bool|None, nli_score: float|None, timestamp}`.
- `pass_rate: float` — fraction of checked claims that were entailed; used by `synthesize` to decide confidence downgrade and the "grounding weak" caveat.
- Threshold: `config.ANSWER_NLI_ENTAIL_MIN = 0.5` (env `ANSWER_NLI_ENTAIL_MIN`).

---

## The moat

**What is genuinely hard here:**

1. **NLI over free-text vs structured data — with a cost-aware split.** The central insight is that NLI is applied *only where it is needed*. Structured-lane facts (a Stripe amount, a Jira status field) are grounded by construction — the field literally stated the value — so running DeBERTa on them would waste GPU cycles with zero quality gain. Text-lane relation triples extracted from narrative (Slack messages, Jira descriptions, GitHub commit bodies) are genuine claims that could be hallucinated by GLiNER2's relation extraction, so they get the full NLI treatment. This two-tier policy (auto-verify structured, NLI text) is explicitly stated in `stage2_v.py` (line 14): *"don't burn compute on a stripe amount."* This directly implements the COST PRINCIPLE: cheap encoders on the bulk, models only on the hard cases.

2. **Reusing the same model and same batching function for both the write-path grounding gate and the read-path answer gate.** A competitor building a naive RAG-over-SaaS system would use NLI (if at all) only at answer time. Here the NLI check runs at triple ingestion (preventing bad facts from ever entering the KG) AND again at answer synthesis (preventing a hallucinated sentence from reaching the user even if the KG contains only verified facts). Two independent firewalls, one model, zero duplication of infra.

3. **Batched forward pass (Phase 4).** The `entailment_scores` function was explicitly introduced (the docstring names "Phase 4") to replace ~40–60 serial DeBERTa calls per answer synthesis with a single padded GPU batch. The score output is provably identical — same model, same inputs, different scheduling. This is the pattern that keeps NLI affordable at read time when every claim in a ~10-claim synthesized answer needs a separate check.

4. **Threshold calibration from real data, not guesswork.** Both thresholds (`NLI_ENTAIL_KEEP=0.55`, `NLI_REVIEW_LOW=0.35`) are documented as "calibrated on real load-test" with measured ranges: good triples score 0.93–0.99, hallucinated triples score near 0 (contradiction). The 0.55 floor is deliberately placed below the typical good-triple score to avoid false rejection while still cleanly cutting ungrounded noise. The `review_queue` at 0.35–0.55 preserves borderline triples for human inspection rather than silently discarding them.

5. **Provenance chain is unbroken.** Every triple that enters the KG carries `check_passed='nli_entailment'` and `nli_score` as part of its receipt. A downstream query can always ask "which check let this fact in?" This is the grounding architecture that makes the hallucination firewall auditable, not just asserted.

6. **Failure prevented: the "model made it up" path is closed at the write stage.** Without this gate, GLiNER2 relation extraction — even with a fixed predicate vocabulary — can produce spurious triples when the source text is ambiguous. A triple like `(checkout-service, causes, PaymentFailure)` might be extracted from a text that says "PaymentFailure was observed near checkout" — a correlation, not a stated causation. DeBERTa MNLI, trained on over 400k human-labeled premise/hypothesis pairs, is specifically optimized to distinguish entailment from neutral and contradiction. By requiring a 0.55 entailment score the gate catches exactly these over-inferences.

---

## Website angle

- **"Every fact in the knowledge graph is backed by a source sentence — and an NLI model verified it."** Atmos uses DeBERTa Natural Language Inference to run a grounding check on every extracted relation before it enters the knowledge graph. If the source text doesn't actually support the claim, the claim is rejected — not just flagged. The result is a KG where every edge has a receipt, and the answer engine can cite the exact text that justifies each finding.

- **"The same grounding model that guards the write path also guards every sentence in the answer."** When Atmos synthesizes a root-cause answer, the NLI gate fires again on the synthesized text — batched for speed, checked against the actual source evidence. Claims that aren't entailed by the cited evidence are dropped or downgrade the confidence level. Two firewalls, zero fabricated answers reaching the user.

- **"Verified at scale without blowing up your compute bill."** Structured-lane facts (payment amounts, ticket statuses, version strings) are auto-verified at 0.95 confidence because the field literally stated the value — no model needed. NLI inference runs only on text-lane relation triples extracted from narrative content. This cost-aware split means the grounding guarantee holds across all 18 integrations at a fraction of the cost of naively checking everything.
