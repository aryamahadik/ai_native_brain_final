"""grounding.py — read-path GROUNDING check (Phase 5), pluggable + purpose-built.

The R11 answer gate asks "does the cited source actually SUPPORT this claim?" Generic
DeBERTa-MNLI entailment is a proxy; purpose-built detectors score support directly and catch
PARTIAL fabrications (a real sentence with one invented clause — e.g. correct facts + a made-up
"$50k lost revenue") that whole-sentence entailment waves through. One swappable function:

    score(premise, claim) -> float in [0,1]   # 1 = fully supported by the premise
    min_score()           -> the keep threshold for the active backend
    backend_name()        -> the active backend AFTER any fallback (for the thinking card)

Backends (config.READ_GROUNDING_BACKEND):
  • "nli"           DeBERTa-MNLI via brain.verifier (DEFAULT when TRAVERSAL_V2 off → identical
                    to today; the SAME model the WRITE path uses, never touched here).
  • "lettucedetect" KRLabsOrg LettuceDetect (cached): token-level grounding; score = the
                    fraction of the claim that is SUPPORTED. Catches partial fabrications.
  • "minicheck"     MiniCheck-Flan-T5 (download-on-demand, `minicheck` package).
  • "hhem"          Vectara HHEM-2.1-Open (download-on-demand, trust_remote_code).

Any backend whose package/model can't load FALLS BACK to "nli" (logged once) so the gate never
breaks. Lazy singleton, thread-safe, read-only. Never raises out of score().
"""
import sys
import threading

from .. import config, verifier

_backend = None     # resolved backend name (after fallback)
_impl = None        # callable(premise, claim) -> float
_lock = threading.Lock()


def _clip(s):
    return (s or "").strip()[:config.GROUNDING_MAX_CHARS]


# ── backends ──────────────────────────────────────────────────────────────────
def _nli_impl(premise, claim):
    return verifier.entailment_score(premise, claim)


def _load_lettucedetect():
    from lettucedetect.models.inference import HallucinationDetector
    det = HallucinationDetector(method="transformer", model_path=config.LETTUCE_MODEL)

    def _score(premise, claim):
        premise, claim = _clip(premise), (claim or "").strip()
        if not premise or not claim:
            return 0.0
        spans = det.predict(context=[premise], question=config.GROUNDING_QUESTION,
                            answer=claim, output_format="spans") or []
        if not spans:
            return 1.0
        # grounding = 1 − (fraction of the claim flagged as unsupported).
        hall = sum(max(0, int(s.get("end", 0)) - int(s.get("start", 0))) for s in spans)
        return max(0.0, 1.0 - hall / max(1, len(claim)))
    return _score


def _load_minicheck():
    from minicheck.minicheck import MiniCheck
    scorer = MiniCheck(model_name=config.MINICHECK_MODEL)

    def _score(premise, claim):
        premise, claim = _clip(premise), (claim or "").strip()
        if not premise or not claim:
            return 0.0
        _, probs, _, _ = scorer.score(docs=[premise], claims=[claim])
        return float(probs[0]) if probs else 0.0
    return _score


def _load_hhem():
    from transformers import AutoModelForSequenceClassification
    model = AutoModelForSequenceClassification.from_pretrained(
        config.HHEM_MODEL, trust_remote_code=True)

    def _score(premise, claim):
        premise, claim = _clip(premise), (claim or "").strip()
        if not premise or not claim:
            return 0.0
        return float(model.predict([(premise, claim)])[0])
    return _score


_LOADERS = {"lettucedetect": _load_lettucedetect, "minicheck": _load_minicheck, "hhem": _load_hhem}


def _ensure():
    global _backend, _impl
    if _impl is not None:
        return
    with _lock:
        if _impl is not None:
            return
        want = (config.READ_GROUNDING_BACKEND or "nli").strip().lower()
        if want == "nli" or want not in _LOADERS:
            _backend, _impl = "nli", _nli_impl
            return
        try:
            _impl = _LOADERS[want]()
            _backend = want
            print(f"[grounding] backend '{want}' loaded", file=sys.stderr, flush=True)
        except Exception as e:   # missing package / model / download → never break the gate
            print(f"[grounding] backend '{want}' unavailable ({type(e).__name__}: {e}); "
                  f"falling back to nli", file=sys.stderr, flush=True)
            _backend, _impl = "nli", _nli_impl


# ── public API ────────────────────────────────────────────────────────────────
def score(premise, claim):
    """Support of `claim` by `premise` in [0,1]. Empty → 0. Never raises (falls back to nli)."""
    _ensure()
    try:
        return float(_impl(premise, claim))
    except Exception:
        try:
            return float(_nli_impl(premise, claim))
        except Exception:
            return 0.0


def min_score():
    """Keep threshold for the active backend (nli reuses the existing read-path floor)."""
    _ensure()
    return (config.ANSWER_NLI_ENTAIL_MIN if _backend == "nli"
            else config.GROUNDING_MIN_SCORE)


def backend_name():
    _ensure()
    return _backend


if __name__ == "__main__":   # quick self load-test: python3 -m brain.read.grounding
    pairs = [
        ("Stripe logged 17 failed charges with a PromoValidationError on checkout v2.2.1.",
         "17 charges failed on v2.2.1 due to a promo validation error."),
        ("Stripe logged 17 failed charges with a promo error at checkout.",
         "The Kubernetes cluster ran out of disk space and crashed."),
        ("17 charges failed on checkout v2.2.1 with a promo error.",
         "17 charges failed on v2.2.1, costing the company $50,000 in lost revenue."),
    ]
    print("backend:", backend_name(), "| min_score:", min_score())
    for prem, claim in pairs:
        print(f"  {score(prem, claim):.2f}  <= {claim[:60]}")
