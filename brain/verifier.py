"""NLI grounding verifier for Stage 2.V. Lazy singleton (DeBERTa-v3 MNLI, cached).

Checks whether a source sentence ENTAILS a verbalized triple — the anti-
hallucination gate. API (load-tested): clf(f"{premise}</s>{hypothesis}",
top_k=None) -> [{label: entailment|neutral|contradiction, score}].

Only TEXT-lane (T / H-body) relation triples need this; structured-lane facts are
already field-grounded and skip NLI (see stage2_v).
"""
import threading

from . import config

_pipe = None
_lock = threading.Lock()


def get_pipe():
    global _pipe
    if _pipe is None:
        with _lock:
            if _pipe is None:
                try:
                    from transformers import pipeline
                except ImportError as e:  # pragma: no cover
                    raise RuntimeError("transformers required for Stage 2.V — pip install transformers") from e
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


def verify_triple(source_text, subject, predicate, obj):
    """Return (verdict, entail_score) where verdict ∈ {verified, review, rejected}."""
    score = entailment_score(source_text, verbalize(subject, predicate, obj))
    if score >= config.NLI_ENTAIL_KEEP:
        return "verified", score
    if score >= config.NLI_REVIEW_LOW:
        return "review", score
    return "rejected", score
