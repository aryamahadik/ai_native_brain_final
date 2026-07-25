"""Measure the NLI grounding gate's encoding defect on REAL triples, and recalibrate.

brain/verifier.py builds its NLI input as ONE string:  f"{premise}</s>{hypothesis}".
But DeBERTa-v3's separator is "[SEP]"; "</s>" is NOT a special token and tokenizes to the four
literal characters ['<', '/', 's', '>']. The model therefore receives:
  - the wrong boundary marker (literal text where [SEP] belongs)
  - only ONE [SEP] (at the very end) instead of the pair form's two
  - NO token_type_ids separation (correct form: 0s for premise, 1s for hypothesis)
DeBERTa-v3-base-mnli-fever-anli was fine-tuned on proper PAIR encoding, so this is
out-of-distribution input to the one gate CLAUDE.md §7 calls non-negotiable.

Fixing the encoding CHANGES SCORES, so the thresholds calibrated on the broken encoding
(NLI_ENTAIL_KEEP=0.55, NLI_REVIEW_LOW=0.35) must be re-examined rather than assumed.

This script scores real corpus triples BOTH ways and reports:
  * score distribution shift
  * how many triples change verdict at the current thresholds
  * whether the correct encoding SEPARATES verified from rejected better (the thing that
    actually matters — a gate is only useful if entailed and unentailed claims land apart)
  * a control: deliberately FALSE hypotheses, which a working gate must score low

    python3 -m tools.measure_nli_encoding --limit 400
"""
import argparse
import random
import sys

import numpy as np

from brain import arcade, config


def _scores(tok, model, pairs, paired, bs=16):
    """P(entailment) for each pair. paired=True -> tok(p, h); False -> the f'{p}</s>{h}' form."""
    import torch
    ent_idx = [i for i, l in model.config.id2label.items()
               if str(l).lower().startswith("entail")][0]
    out = []
    for i in range(0, len(pairs), bs):
        chunk = pairs[i:i + bs]
        if paired:
            enc = tok([p for p, _ in chunk], [h for _, h in chunk],
                      padding=True, truncation=True, max_length=512, return_tensors="pt")
        else:
            enc = tok([f"{p}</s>{h}" for p, h in chunk],
                      padding=True, truncation=True, max_length=512, return_tensors="pt")
        enc = {k: v.to(model.device) for k, v in enc.items()}
        with torch.no_grad():
            logits = model(**enc).logits
        out += torch.softmax(logits, dim=-1)[:, ent_idx].cpu().tolist()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=400)
    args = ap.parse_args()

    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    print("NLI grounding-gate encoding measurement")
    print("=" * 78)
    tok = AutoTokenizer.from_pretrained(config.NLI_MODEL)
    model = AutoModelForSequenceClassification.from_pretrained(config.NLI_MODEL).eval()
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    model.to(dev)
    print(f"  model {config.NLI_MODEL} on {dev}")
    print(f"  sep_token={tok.sep_token!r}   '</s>' special? {'</s>' in tok.all_special_tokens}")

    # REAL text-lane triples with their REAL source text — exactly what stage 2.V scores.
    rows = arcade.query(
        "SELECT source_signal_id, subject_text, predicate, object_text, nli_score, status "
        "FROM candidate_triples WHERE lane <> 'S' AND lane <> 'H-header' "
        "AND subject_text IS NOT NULL AND object_text IS NOT NULL", row_limit=args.limit * 3)
    sig_ids = sorted({r["source_signal_id"] for r in rows if r.get("source_signal_id")})
    text = {}
    for off in range(0, len(sig_ids), 400):
        for s in arcade.query("SELECT signal_id, normalized_text FROM signal_clean "
                              "WHERE signal_id IN :ids", {"ids": sig_ids[off:off + 400]}):
            if s.get("normalized_text"):
                text[s["signal_id"]] = s["normalized_text"]

    pairs, meta = [], []
    for r in rows:
        p = (text.get(r.get("source_signal_id")) or "").strip()[:config.NLI_MAX_CHARS]
        h = f"{r.get('subject_text')} {str(r.get('predicate','')).replace('_',' ')} {r.get('object_text')}".strip()
        if p and h:
            pairs.append((p, h)); meta.append(r)
        if len(pairs) >= args.limit:
            break
    if not pairs:
        print("  SKIP — no text-lane triples with source text"); return 0
    print(f"  scoring {len(pairs)} REAL triples both ways...\n")

    broken = np.array(_scores(tok, model, pairs, paired=False))
    fixed = np.array(_scores(tok, model, pairs, paired=True))

    KEEP, LOW = config.NLI_ENTAIL_KEEP, config.NLI_REVIEW_LOW

    def verdict(s):
        return "verified" if s >= KEEP else ("review" if s >= LOW else "rejected")

    vb = [verdict(s) for s in broken]
    vf = [verdict(s) for s in fixed]
    flips = sum(1 for a, b in zip(vb, vf) if a != b)

    print(f"  {'':<26}{'BROKEN </s>':>14}{'CORRECT pair':>14}")
    print(f"  {'mean P(entail)':<26}{broken.mean():>14.4f}{fixed.mean():>14.4f}")
    print(f"  {'median':<26}{np.median(broken):>14.4f}{np.median(fixed):>14.4f}")
    print(f"  {'std':<26}{broken.std():>14.4f}{fixed.std():>14.4f}")
    for name, f in (("verified", "verified"), ("review", "review"), ("rejected", "rejected")):
        print(f"  {'-> ' + name:<26}{vb.count(f):>14}{vf.count(f):>14}")
    print(f"\n  verdict flips at current thresholds (KEEP={KEEP}, LOW={LOW}): "
          f"{flips}/{len(pairs)} ({100*flips/len(pairs):.1f}%)")
    print(f"  mean |delta| = {np.abs(fixed - broken).mean():.4f}   "
          f"max |delta| = {np.abs(fixed - broken).max():.4f}")

    # ── DISCRIMINATION CONTROL ────────────────────────────────────────────────────────────
    # The number that decides whether the fix is an improvement: a grounding gate must score a
    # TRUE claim high and a FALSE one low. Build negatives by pairing each premise with ANOTHER
    # triple's hypothesis — same distribution, but not entailed by that premise.
    rnd = random.Random(11)
    shuffled = [h for _, h in pairs]
    rnd.shuffle(shuffled)
    neg = [(p, h) for (p, _), h in zip(pairs, shuffled)]
    nb = np.array(_scores(tok, model, neg, paired=False))
    nf = np.array(_scores(tok, model, neg, paired=True))

    print(f"\n  CONTROL — mismatched (should score LOW):")
    print(f"  {'mean P(entail) on negatives':<26}{nb.mean():>14.4f}{nf.mean():>14.4f}")
    sep_b, sep_f = broken.mean() - nb.mean(), fixed.mean() - nf.mean()
    print(f"  {'SEPARATION (real - fake)':<26}{sep_b:>14.4f}{sep_f:>14.4f}   "
          f"<- higher is a better gate")

    # AUC: probability a real pair outranks a fake one. 0.5 = the gate is useless.
    def auc(pos, negv):
        allv = np.concatenate([pos, negv])
        order = allv.argsort()
        ranks = np.empty_like(order, dtype=float)
        ranks[order] = np.arange(1, len(allv) + 1)
        rp = ranks[:len(pos)].sum()
        return (rp - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(negv))

    ab, af = auc(broken, nb), auc(fixed, nf)
    print(f"  {'AUC (real vs fake)':<26}{ab:>14.4f}{af:>14.4f}   <- 0.5 = useless gate")

    print("\n  RECOMMENDED THRESHOLDS under the correct encoding")
    print("  (percentile-matched so the SAME PROPORTION of triples is kept as today —")
    print("   this preserves the pipeline's current strictness while fixing the input)")
    keep_pct = 100.0 * (broken >= KEEP).mean()
    low_pct = 100.0 * (broken >= LOW).mean()
    new_keep = float(np.percentile(fixed, 100 - keep_pct)) if keep_pct else KEEP
    new_low = float(np.percentile(fixed, 100 - low_pct)) if low_pct else LOW
    print(f"    today keeps {keep_pct:5.1f}% as 'verified'  -> NLI_ENTAIL_KEEP = {new_keep:.3f} "
          f"(was {KEEP})")
    print(f"    today keeps {low_pct:5.1f}% as '>= review'   -> NLI_REVIEW_LOW  = {new_low:.3f} "
          f"(was {LOW})")

    print("\n  VERDICT: " + (
        "the correct encoding SEPARATES BETTER — fix it." if af > ab else
        "no separation gain measured — fix the encoding for correctness, keep thresholds under review."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
