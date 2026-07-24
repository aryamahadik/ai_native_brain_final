"""NLI grounding verifier for Stage 2.V. Lazy singleton (DeBERTa-v3 MNLI, cached).

Checks whether a source sentence ENTAILS a verbalized triple — the anti-
hallucination gate. API (load-tested): clf(f"{premise}</s>{hypothesis}",
top_k=None) -> [{label: entailment|neutral|contradiction, score}].

Only TEXT-lane (T / H-body) relation triples need this; structured-lane facts are
already field-grounded and skip NLI (see stage2_v).
"""
from . import config
from .embedder import MODEL_LOAD_LOCK  # ONE shared load lock across all torch models (§0au meta-tensor race)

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


def entailment_score(premise, hypothesis):
    """Return P(entailment) of hypothesis given premise (0..1). Empty premise -> 0."""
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


def entailment_scores(pairs, batch_size=None):
    """Batched P(entailment) for [(premise, hypothesis)] — ONE padded forward pass per
    batch instead of N sequential pipeline calls (Phase 4: the answer gate ran ~40-60
    serial DeBERTa calls). Returns floats aligned with `pairs`; empty premise/hyp → 0.0."""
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
        res = [res]                          # single-input shape normalization
    for j, rows in enumerate(res):
        for d in (rows if isinstance(rows, list) else [rows]):
            if str(d.get("label", "")).lower() == "entailment":
                out[idx[j]] = float(d.get("score", 0.0))
                break
    return out


def verify_triple(source_text, subject, predicate, obj):
    """Return (verdict, entail_score) where verdict ∈ {verified, review, rejected}."""
    score = entailment_score(source_text, verbalize(subject, predicate, obj))
    if score >= config.NLI_ENTAIL_KEEP:
        return "verified", score
    if score >= config.NLI_REVIEW_LOW:
        return "review", score
    return "rejected", score
