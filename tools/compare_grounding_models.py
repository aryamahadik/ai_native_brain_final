"""Does MiniCheck actually beat our DeBERTa-MNLI gate ON OUR CORPUS? Measure, do not adopt.

MiniCheck reports +8 to +12 points of balanced accuracy over generic NLI on LLM-AggreFact
(MiniCheck-DeBERTa 72.6 vs T5-NLI-Mixed 61.0 / FT5-ANLI-L 61.4, arXiv:2404.10774). That is someone
else's benchmark. §2.V scores SHORT schema-guided triples against a SHORT normalized_text — not
summary-vs-document, which is what LLM-AggreFact measures — so the transfer is an assumption.

This scores the SAME real triples with BOTH models and reports the only thing that matters for a
gate: does it put true claims and false claims further apart?

  positives: real text-lane candidate_triples with their real source text (what 2.V actually sees)
  negatives: the SAME premises paired with a MISMATCHED hypothesis from another record — a claim
             the source demonstrably does not support. A gate that cannot separate these is useless
             regardless of its score distribution.

Reported per model: AUC (P[real outranks fake]), separation (mean gap), and the threshold that
maximises balanced accuracy — because MiniCheck's scores are NOT on the same scale as an
entailment probability, so carrying NLI_ENTAIL_KEEP=0.55 across would be meaningless.

    python3 -m tools.compare_grounding_models --limit 400
"""
import argparse
import random
import sys

import numpy as np

from brain import arcade, config

CURRENT = config.NLI_MODEL
CANDIDATE = "lytang/MiniCheck-DeBERTa-v3-Large"


def _supported_index(model):
    """Which logit means 'the premise supports the hypothesis'.

    Generic NLI exposes an `entailment` label; MiniCheck is binary with id2label {0:'0', 1:'1'}
    where 1 is supported. Resolve from the model's own config rather than hard-coding a position,
    so a third model can be dropped in without editing this file.
    """
    id2 = {int(k): str(v).lower() for k, v in (model.config.id2label or {}).items()}
    for i, lab in id2.items():
        if lab in ("entailment", "entail"):
            return i
        if lab in ("supported", "support"):
            return i
    if set(id2.values()) <= {"0", "1"} and len(id2) == 2:
        return 1                      # MiniCheck convention: 1 = supported
    return max(id2)                   # last resort, reported by the caller


def _score(name, pairs, bs=16):
    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer
    tok = AutoTokenizer.from_pretrained(name)
    model = AutoModelForSequenceClassification.from_pretrained(name).eval()
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    model.to(dev)
    idx = _supported_index(model)
    print(f"    {name}  labels={model.config.id2label}  -> using index {idx} as SUPPORTED")
    out = []
    with torch.no_grad():
        for off in range(0, len(pairs), bs):
            chunk = pairs[off:off + bs]
            enc = tok([p for p, _ in chunk], [h for _, h in chunk],
                      return_tensors="pt", truncation=True, padding=True, max_length=512).to(dev)
            probs = torch.softmax(model(**enc).logits, dim=-1)[:, idx]
            out.extend(probs.float().cpu().tolist())
    del model
    return np.array(out)


def _auc(pos, neg):
    if not len(pos) or not len(neg):
        return float("nan")
    return float((pos[:, None] > neg[None, :]).mean() + 0.5 * (pos[:, None] == neg[None, :]).mean())


def _best_threshold(pos, neg):
    best = (0.0, 0.5)
    for t in np.unique(np.concatenate([pos, neg])):
        ba = 0.5 * ((pos >= t).mean() + (neg < t).mean())
        if ba > best[0]:
            best = (float(ba), float(t))
    return best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=400)
    args = ap.parse_args()

    rows = arcade.query(
        "SELECT source_signal_id, subject_text, predicate, object_text "
        "FROM candidate_triples WHERE lane <> 'S' AND lane <> 'H-header' "
        "AND subject_text IS NOT NULL AND object_text IS NOT NULL", row_limit=args.limit * 3)
    sig = sorted({r["source_signal_id"] for r in rows if r.get("source_signal_id")})
    text = {}
    for off in range(0, len(sig), 400):
        for s in arcade.query("SELECT signal_id, normalized_text FROM signal_clean "
                              "WHERE signal_id IN :ids", {"ids": sig[off:off + 400]}):
            if s.get("normalized_text"):
                text[s["signal_id"]] = s["normalized_text"]

    pos_pairs, hyps = [], []
    for r in rows:
        p = (text.get(r.get("source_signal_id")) or "").strip()[:config.NLI_MAX_CHARS]
        h = (f"{r.get('subject_text')} {str(r.get('predicate','')).replace('_',' ')} "
             f"{r.get('object_text')}").strip()
        if p and h:
            pos_pairs.append((p, h))
            hyps.append(h)
        if len(pos_pairs) >= args.limit:
            break
    if len(pos_pairs) < 40:
        print("SKIP — not enough text-lane triples with source text")
        return 0

    # negatives: same premises, hypothesis stolen from a DIFFERENT record (and not accidentally
    # the same string). Deterministic shuffle so the comparison is reproducible.
    rnd = random.Random(7)
    neg_pairs = []
    for i, (p, h) in enumerate(pos_pairs):
        for _ in range(8):
            j = rnd.randrange(len(hyps))
            if hyps[j] != h:
                neg_pairs.append((p, hyps[j]))
                break
    print(f"grounding-gate model comparison · {len(pos_pairs)} real / {len(neg_pairs)} mismatched\n")

    results = {}
    for name in (CURRENT, CANDIDATE):
        print(f"  scoring with {name} …")
        pos = _score(name, pos_pairs)
        neg = _score(name, neg_pairs)
        ba, thr = _best_threshold(pos, neg)
        results[name] = dict(auc=_auc(pos, neg), sep=float(pos.mean() - neg.mean()),
                             ba=ba, thr=thr, pos=pos, neg=neg)
        print()

    print(f"  {'model':<42}{'AUC':>8}{'separation':>13}{'best bal-acc':>14}{'@thr':>8}")
    print("  " + "-" * 85)
    for name, r in results.items():
        tag = " (current)" if name == CURRENT else " (candidate)"
        print(f"  {name[:40]:<42}{r['auc']:>8.4f}{r['sep']:>13.4f}{r['ba']:>14.4f}{r['thr']:>8.3f}"
              + tag)

    cur, cand = results[CURRENT], results[CANDIDATE]
    d_auc = cand["auc"] - cur["auc"]
    d_ba = cand["ba"] - cur["ba"]
    print(f"\n  delta: AUC {d_auc:+.4f}   balanced-accuracy {d_ba:+.4f}")
    print("\n  VERDICT: " + (
        "MiniCheck wins on OUR data — swap, and adopt its threshold above (NOT 0.55)."
        if (d_auc > 0.005 and d_ba > 0.005) else
        "no measurable win on our corpus — do NOT swap on someone else's benchmark."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
