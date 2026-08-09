"""NLI grounding verifier for Stage 2.V. Lazy singleton (DeBERTa-v3 MNLI, cached).

Checks whether a source sentence ENTAILS a verbalized triple — the anti-
hallucination gate. API: clf({"text": premise, "text_pair": hypothesis}, top_k=None)
-> [{label: entailment|neutral|contradiction, score}].

The premise/hypothesis MUST be passed as a PAIR, not concatenated with a separator
string — see the _pair_input note below for the bug that fixed.

Only TEXT-lane (T / H-body) relation triples need this; structured-lane facts are
already field-grounded and skip NLI (see stage2_v).
"""
from . import config, model_cache
from .embedder import MODEL_LOAD_LOCK, _apply_thread_budget  # ONE shared load lock across all torch models (§0au meta-tensor race)

_pipe = None
_lock = MODEL_LOAD_LOCK   # serialize DeBERTa-NLI's load with EmbeddingGemma/GLiNER2 (background pre-warm safety)


def _device():
    """transformers pipeline device: torch.device('mps') / 0 (cuda) / -1 (cpu)."""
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


def get_pipe():
    global _pipe
    if _pipe is None:
        with _lock:
            if _pipe is None:
                try:
                    from transformers import pipeline
                except ImportError as e:  # pragma: no cover
                    raise RuntimeError("transformers required for Stage 2.V — pip install transformers") from e
                _apply_thread_budget()   # CPU thread budget, see embedder
                try:                              # GPU (MPS/CUDA) ~2-4× the old pinned CPU
                    _pipe = pipeline("text-classification", model=config.NLI_MODEL,
                                     top_k=None, device=_device())
                except Exception:
                    _pipe = pipeline("text-classification", model=config.NLI_MODEL,
                                     top_k=None, device=-1)
    return _pipe


def verbalize(subject, predicate, obj):
    """Triple -> natural-language hypothesis for NLI."""
    return f"{subject} {str(predicate).replace('_', ' ')} {obj}".strip()


# ── NLI PAIR ENCODING (fixed 2026-07-25) ─────────────────────────────────────────────────
# This gate used to build its input as ONE string: f"{premise}</s>{hypothesis}".
# But `</s>` is NOT a special token for DeBERTa-v3. VERIFIED against the cached tokenizer:
#   sep_token = '[SEP]';  all_special_tokens = ['[CLS]','[SEP]','[UNK]','[PAD]','[MASK]']
#   '</s>'  ->  ['▁<', '/', 's', '>']          (four literal characters)
# So the model received the wrong boundary marker, only ONE [SEP] (at the very end instead of
# the pair form's two), and NO token_type_ids separating premise from hypothesis (the correct
# encoding marks premise 0 / hypothesis 1). DeBERTa-v3-base-mnli-fever-anli was fine-tuned on
# proper PAIR encoding, so this fed out-of-distribution input to the ONE gate CLAUDE.md §7
# calls non-negotiable.
#
# The fix is to pass the pair as a pair. `transformers`' text-classification pipeline accepts
# {"text": premise, "text_pair": hypothesis} and encodes it correctly.
# NOTE: this CHANGES SCORES, so NLI_ENTAIL_KEEP / NLI_REVIEW_LOW were recalibrated against it
# (tools/measure_nli_encoding.py) rather than carried over blindly.
def _pair_input(premise, hypothesis):
    return {"text": premise, "text_pair": hypothesis}


# Which output label means "the premise SUPPORTS the hypothesis".
#
# This was hard-coded to "entailment", which is the generic-NLI convention and silently makes the
# gate return 0.0 for every pair under any model that does not use it — a total gate failure that
# looks like "nothing is entailed" rather than an error. Purpose-built grounding checkers are
# binary: MiniCheck exposes id2label {0:'0', 1:'1'} with 1 = supported.
#
# MEASURED before generalising (tools/compare_grounding_models, 300 real + 300 mismatched pairs
# from our own candidate_triples):
#     DeBERTa-v3-MNLI (current)      AUC 0.9627   balanced-acc 0.9333 @ threshold 0.313
#     MiniCheck-DeBERTa-v3-Large     AUC 0.9755   balanced-acc 0.9500 @ threshold 0.026
# i.e. a real but SMALL win: +1.7 balanced-accuracy points, not the +8-12 reported on
# LLM-AggreFact. That benchmark scores summary-vs-document; §2.V scores a short schema-guided
# triple against short normalized_text, and our gate is already at AUC 0.96 with little headroom.
#
# ⚠️ The default is therefore NOT flipped here. MiniCheck's optimal threshold is 0.026 against our
# NLI_ENTAIL_KEEP=0.55 — swapping the model without re-deriving the thresholds would reject nearly
# every true triple, and those thresholds gate what enters the KG. This change only makes the swap
# POSSIBLE; doing it is a calibration study, not a config edit.
_SUPPORTED = {"entailment", "entail", "supported", "support", "true", "1", "label_1"}


def _is_supported_label(label):
    return str(label or "").strip().lower() in _SUPPORTED


def entailment_score(premise, hypothesis):
    """Return P(supported) of hypothesis given premise (0..1). Empty premise -> 0."""
    premise = (premise or "").strip()[:config.NLI_MAX_CHARS]
    hypothesis = (hypothesis or "").strip()
    if not premise or not hypothesis:
        return 0.0
    out = get_pipe()(_pair_input(premise, hypothesis))
    rows = out[0] if (out and isinstance(out[0], list)) else out
    for d in rows:
        if _is_supported_label(d.get("label")):
            return float(d.get("score", 0.0))
    return 0.0


def entailment_scores(pairs, batch_size=None, max_chars=None):
    """Batched P(entailment) for [(premise, hypothesis)] — ONE padded forward pass per
    batch instead of N sequential pipeline calls (Phase 4: the answer gate ran ~40-60
    serial DeBERTa calls). Returns floats aligned with `pairs`; empty premise/hyp → 0.0.

    `max_chars` overrides the premise truncation for THIS call only. It exists because the
    two consumers score different shapes: §2.V scores one short triple against one short
    `normalized_text` (400 chars is right, and NLI_ENTAIL_KEEP/NLI_REVIEW_LOW were calibrated
    at exactly that truncation — do NOT raise the global), while the R11 answer gate scores a
    causal claim against the SET of records its hypothesis cites, which does not fit in 400
    chars. Defaulting to `config.NLI_MAX_CHARS` keeps every existing caller byte-identical.
    """
    if not pairs:
        return []
    bs = max(1, int(batch_size or config.NLI_BATCH))
    mc = max(1, int(max_chars or config.NLI_MAX_CHARS))
    out = [0.0] * len(pairs)
    inputs, idx = [], []
    for i, (p, h) in enumerate(pairs):
        p = (p or "").strip()[:mc]
        h = (h or "").strip()
        if p and h:
            inputs.append(_pair_input(p, h))   # proper pair encoding — see _pair_input
            idx.append(i)
    if not inputs:
        return out

    # ── CACHE (2026-07-25) ───────────────────────────────────────────────────────────────
    # The entailment score is a pure function of (model, premise, hypothesis). §2.V re-scores
    # every text-lane triple on every rebuild, over immutable source text. A hit returns the
    # model's own float verbatim, so it is identical to recomputing. The key includes the model
    # id AND the premise truncation, so changing either misses rather than reusing a score
    # computed from a different premise.
    ckey = {}
    if model_cache.enabled():
        for j, d in enumerate(inputs):
            ckey[j] = model_cache.key("nli", config.NLI_MODEL, str(mc),
                                      d["text"], d["text_pair"])
        hits = model_cache.get_many(list(ckey.values()))
        keep_in, keep_idx, keep_key = [], [], []
        for j, d in enumerate(inputs):
            got = hits.get(ckey[j])
            if isinstance(got, (int, float)):
                out[idx[j]] = float(got)
            else:
                keep_in.append(d); keep_idx.append(idx[j]); keep_key.append(ckey[j])
        inputs, idx = keep_in, keep_idx
        if not inputs:
            return out
        ckey = dict(enumerate(keep_key))

    # ── LENGTH BUCKETING (2026-07-25) ────────────────────────────────────────────────────
    # transformers' pipeline pads each batch to its longest member and does NOT sort. Stage
    # 2.V scores many hypotheses against the SAME premise, and premises vary from a one-line
    # slack message to a 400-char ticket body, so an unsorted batch pads nearly everything to
    # the longest premise in it. Sorting by (premise, total length) groups same-premise pairs
    # together AND similar lengths together.
    # OUTPUT-IDENTICAL: a classification score depends only on its own input pair, never on
    # what else is in the batch; the permutation is undone below via `idx`.
    order = sorted(range(len(inputs)),
                   key=lambda j: (inputs[j]["text"], len(inputs[j]["text"]) + len(inputs[j]["text_pair"])))
    inputs = [inputs[j] for j in order]
    idx = [idx[j] for j in order]
    ckey = {n: ckey[j] for n, j in enumerate(order)} if ckey else {}

    res = get_pipe()(inputs, batch_size=bs)
    if inputs and not isinstance(res[0], list):
        res = [res]                          # single-input shape normalization
    writes = []
    for j, rows in enumerate(res):
        for d in (rows if isinstance(rows, list) else [rows]):
            if _is_supported_label(d.get("label")):
                sc = float(d.get("score", 0.0))
                out[idx[j]] = sc
                if j in ckey:
                    writes.append((ckey[j], sc))
                break
    if writes and model_cache.enabled():
        model_cache.put_many(writes)
    return out


def verify_triple(source_text, subject, predicate, obj):
    """Return (verdict, entail_score) where verdict ∈ {verified, review, rejected}."""
    score = entailment_score(source_text, verbalize(subject, predicate, obj))
    if score >= config.NLI_ENTAIL_KEEP:
        return "verified", score
    if score >= config.NLI_REVIEW_LOW:
        return "review", score
    return "rejected", score
