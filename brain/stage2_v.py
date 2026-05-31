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

from . import arcade, config, verifier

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


def _update(tid, status, conf, check, nli=None):
    sets = "status=:st, confidence=:c, check_passed=:chk, verified_at=:t"
    p = {"st": status, "c": conf, "chk": check, "t": now_iso(), "tid": tid}
    if nli is not None:
        sets += ", nli_score=:nli"
        p["nli"] = round(float(nli), 4)
    arcade.command(f"UPDATE candidate_triples SET {sets} WHERE triple_id=:tid", p)


def _queue_review(tid, sid, nli):
    try:
        arcade.command(
            "INSERT INTO review_queue SET review_id=:rid, stage='2.V', triple_id=:tid, "
            "source_signal_id=:sid, reason='borderline_nli', nli_score=:nli, created_at=:t",
            {"rid": str(uuid.uuid4()), "tid": tid, "sid": sid, "nli": round(float(nli), 4), "t": now_iso()},
        )
    except Exception:
        pass  # review_queue is a side-channel; never block the gate on it


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or 100000)
    rows = arcade.query(
        "SELECT triple_id, source_signal_id, lane, subject_text, predicate, object_text "
        f"FROM candidate_triples WHERE status='relation_extracted' ORDER BY source_signal_id ASC LIMIT {cap}"
    )

    # cache source text per signal (avoid re-querying for every triple of a signal)
    text_cache = {}

    def src_text(sid):
        if sid not in text_cache:
            r = arcade.query("SELECT normalized_text FROM signal_clean WHERE signal_id=:s", {"s": sid})
            text_cache[sid] = (r[0].get("normalized_text") if r else "") or ""
        return text_cache[sid]

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "field_grounded": 0, "nli_checked": 0,
             "verified": 0, "needs_review": 0, "rejected": 0}

    for r in rows:
        tid, sid, lane = r["triple_id"], r.get("source_signal_id"), r.get("lane")

        # structured-lane facts: field-grounded, auto-verify (no NLI)
        if lane in STRUCT_LANES:
            stats["field_grounded"] += 1
            stats["verified"] += 1
            if not dry_run:
                _update(tid, "verified", config.S_FACT_CONFIDENCE, "field_grounded")
            continue

        # text-lane relations: real NLI grounding
        stats["nli_checked"] += 1
        verdict, score = verifier.verify_triple(
            src_text(sid), r.get("subject_text"), r.get("predicate"), r.get("object_text"))
        if verdict == "verified":
            stats["verified"] += 1
            if not dry_run:
                _update(tid, "verified", round(score, 4), "nli_entailment", nli=score)
        elif verdict == "review":
            stats["needs_review"] += 1
            if not dry_run:
                _update(tid, "needs_review", round(score, 4), "nli_borderline", nli=score)
                _queue_review(tid, sid, score)
        else:
            stats["rejected"] += 1
            if not dry_run:
                _update(tid, "rejected", round(score, 4), "nli_not_entailed", nli=score)

    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 2.V · NLI fact-check gate")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="revert verify status first")
    ap.add_argument("--limit", type=int, default=None, help="cap triples processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
