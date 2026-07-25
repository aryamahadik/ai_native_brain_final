"""Stage 2.V · FACT-CHECK (NLI grounding) — the anti-hallucination gate.

Decides which candidate triples are grounded enough to enter the KG.

  READS : candidate_triples WHERE status='relation_extracted' + signal_clean.normalized_text
  WRITES: candidate_triples.status -> verified | rejected | needs_review
          + nli_score + confidence + check_passed

Policy (cost-aware, all-18-friendly):
  - mentions rows (status='entities_extracted'): left as-is — they are not claims,
    just "this signal mentions entity X"; entity validity is handled at ER (2.ER).
  - structured-lane facts (lane S / H-header): field-grounded by construction
    (the field literally stated it) → auto-verified, confidence S_FACT_CONFIDENCE,
    NO NLI (don't burn compute on a stripe amount). check_passed='field_grounded'.
  - text-lane relations (lane T / H-body): real NLI against the source sentence.
    entail ≥ KEEP -> verified · between LOW..KEEP -> needs_review (+ review_queue)
    · < LOW -> rejected. check_passed='nli_entailment'.

Idempotent (only touches status='relation_extracted'); --reset reverts verified/
rejected/needs_review back to relation_extracted. Never mutates signal_clean.
"""
import argparse
import json
import uuid
from datetime import datetime, timezone

from . import arcade, config, verifier, drain

TEXT_LANES = ("T", "H-body")
STRUCT_LANES = ("S", "H-header")


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    arcade.command(
        "UPDATE candidate_triples SET status='relation_extracted' "
        "REMOVE nli_score, confidence, check_passed "
        "WHERE status='verified' OR status='rejected' OR status='needs_review'"
    )
    try:
        arcade.command("DELETE FROM review_queue WHERE stage='2.V'")
    except Exception:
        pass


def _update_stmt(tid, status, conf, check, nli=None):
    """Build the (sql, params) for a verdict write (buffered by a BatchWriter)."""
    sets = "status=:st, confidence=:c, check_passed=:chk, verified_at=:t"
    p = {"st": status, "c": conf, "chk": check, "t": now_iso(), "tid": tid}
    if nli is not None:
        sets += ", nli_score=:nli"
        p["nli"] = round(float(nli), 4)
    return f"UPDATE candidate_triples SET {sets} WHERE triple_id=:tid", p


def _queue_review(tid, sid, nli):
    try:
        arcade.command(
            "INSERT INTO review_queue SET review_id=:rid, stage='2.V', triple_id=:tid, "
            "source_signal_id=:sid, reason='borderline_nli', nli_score=:nli, created_at=:t",
            {"rid": str(uuid.uuid4()), "tid": tid, "sid": sid, "nli": round(float(nli), 4), "t": now_iso()},
        )
    except Exception:
        pass  # review_queue is a side-channel; never block the gate on it


def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT triple_id, source_signal_id, lane, subject_text, predicate, object_text "
        f"FROM candidate_triples WHERE status='relation_extracted' ORDER BY source_signal_id ASC LIMIT {cap}"
    )

    # bulk-prefetch source text for every text-lane signal in a few IN-list reads (was a
    # lazy per-signal SELECT; one read per ~500 signals now)
    text_cache = {}
    sids = sorted({r.get("source_signal_id") for r in rows
                   if r.get("lane") in TEXT_LANES and r.get("source_signal_id")})
    for i in range(0, len(sids), 500):
        for rr in arcade.query(
                "SELECT signal_id, normalized_text FROM signal_clean WHERE signal_id IN :ids",
                {"ids": sids[i:i + 500]}):
            text_cache[rr.get("signal_id")] = (rr.get("normalized_text") or "")

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "field_grounded": 0, "nli_checked": 0,
             "verified": 0, "needs_review": 0, "rejected": 0}

    bw = None if dry_run else arcade.BatchWriter()

    # PERF (2026-07-24): text-lane NLI is now BATCHED. The old loop called verifier.verify_triple
    # per triple → one padded DeBERTa forward pass at batch_size=1, run serially (badly under-uses
    # MPS). We collect all text-lane (premise, hypothesis) pairs and score them via the existing
    # verifier.entailment_scores(pairs, batch_size=NLI_BATCH) — ONE padded pass per batch. This is
    # BYTE-IDENTICAL: same DeBERTa model, same premise (NLI_MAX_CHARS-truncated inside), same
    # verbalized hypothesis, same NLI_ENTAIL_KEEP / NLI_REVIEW_LOW thresholds — only the batching of
    # forward passes changes. 5-10x faster on this co-dominant stage. Identical (premise,hypothesis)
    # pairs are additionally scored ONCE and fanned out (duplicate source sentences → duplicate
    # verbalized triples), a further multiplicative cut with zero effect on the verdict.
    text_rows = []
    for r in rows:
        tid, sid, lane = r["triple_id"], r.get("source_signal_id"), r.get("lane")
        # structured-lane facts: field-grounded, auto-verify (no NLI)
        if lane in STRUCT_LANES:
            stats["field_grounded"] += 1
            stats["verified"] += 1
            if not dry_run:
                bw.add(*_update_stmt(tid, "verified", config.S_FACT_CONFIDENCE, "field_grounded"))
            continue
        stats["nli_checked"] += 1
        text_rows.append(r)

    if text_rows:
        prems = [text_cache.get(r.get("source_signal_id"), "") for r in text_rows]
        hyps = [verifier.verbalize(r.get("subject_text"), r.get("predicate"), r.get("object_text"))
                for r in text_rows]
        # dedup identical (premise, hypothesis) → score once (entailment_scores truncates/strips
        # internally exactly as entailment_score did, so a shared score is exact for a shared pair).
        uniq_index, uniq_pairs = {}, []
        for pr, hy in zip(prems, hyps):
            key = (pr, hy)
            if key not in uniq_index:
                uniq_index[key] = len(uniq_pairs)
                uniq_pairs.append((pr, hy))
        uniq_scores = verifier.entailment_scores(uniq_pairs, batch_size=config.NLI_BATCH)
        for r, pr, hy in zip(text_rows, prems, hyps):
            score = uniq_scores[uniq_index[(pr, hy)]]
            tid, sid = r["triple_id"], r.get("source_signal_id")
            if score >= config.NLI_ENTAIL_KEEP:
                stats["verified"] += 1
                if not dry_run:
                    bw.add(*_update_stmt(tid, "verified", round(score, 4), "nli_entailment", nli=score))
            elif score >= config.NLI_REVIEW_LOW:
                stats["needs_review"] += 1
                if not dry_run:
                    bw.add(*_update_stmt(tid, "needs_review", round(score, 4), "nli_borderline", nli=score))
                    _queue_review(tid, sid, score)
            else:
                stats["rejected"] += 1
                if not dry_run:
                    bw.add(*_update_stmt(tid, "rejected", round(score, 4), "nli_not_entailed", nli=score))

    if not dry_run:
        bw.flush()
    return stats



# ── BATCH DRAIN (2026-07-25) ──────────────────────────────────────────────────────────────
# `run()` used to execute the body ONCE with `LIMIT SAMPLE_CAP` (20,000). run_all calls each
# stage exactly once, so above 20,000 pending rows the stage silently processed a PREFIX and
# reported success. The body below is unchanged and is now the per-BATCH unit; this wrapper
# repeats it until the watermark is drained, and reports `remaining` so an incomplete stage is
# visible instead of silent. See brain/drain.py.
def run(dry_run=False, do_reset=False, limit=None):
    if dry_run:
        # dry-run never advances the watermark, so draining would loop forever. One batch is
        # exactly what a dry run is for: inspect what the next batch would do.
        return _run_batch(dry_run=True, do_reset=do_reset, limit=limit)

    def _remaining():
        return arcade.count("SELECT count(*) as c FROM candidate_triples WHERE status='relation_extracted'")

    first = {"v": True}

    def _fetch(batch, is_first):
        # The body re-queries its own watermark, so the wrapper only needs to know whether any
        # work is left; the batch itself is fetched inside _run_batch.
        # do_reset MUST force the first pass: the reset happens inside _run_batch, so if we
        # short-circuited on an empty watermark here, `run(do_reset=True)` would silently skip
        # the reset entirely and leave stale output behind. (Caught by Gate B, which reported
        # batches=0 on the second run.)
        if is_first and do_reset:
            return [1]
        return [1] if _remaining() > 0 else []

    def _process(_rows, is_first):
        st = _run_batch(dry_run=False, do_reset=(do_reset and first["v"]), limit=limit)
        first["v"] = False
        return st

    return drain.drain(_fetch, _process, remaining=_remaining,
                       batch_rows=1, label='stage2_v')

def main():
    ap = argparse.ArgumentParser(description="Stage 2.V · NLI fact-check gate")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="revert verify status first")
    ap.add_argument("--limit", type=int, default=None, help="cap triples processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
