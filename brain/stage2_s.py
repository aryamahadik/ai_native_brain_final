"""Stage 2.S · Lane S — structured fields → candidate triples (deterministic).

The cheap, model-free half of extraction. Maps each S/H-header signal's
structured_fields to typed entities + facts via brain/s_mapper.py (field-name
rules grounded in the real shapes of all 18 integrations). Zero hallucination:
every triple comes from a literal field, recorded as evidence.

  READS : signal_clean WHERE route ∈ {S, H} (uses structured_fields)
  WRITES: candidate_triples — one `mentions` row per entity + one row per fact
          triple; lane = 'S' (route S) or 'H-header' (route H); evidence = field
          name; status = entities_extracted / relation_extracted.
          Marks signal_clean.s_fields_extracted = true (idempotency).

Edge cases: null/empty/string structured_fields, missing id, nested person
objects, list/tag fields, jira `fields.*` nesting — all handled in s_mapper.
Idempotent; `--reset` clears Lane-S output.
"""
import argparse
import json
import uuid
from datetime import datetime, timezone

from . import arcade, config, s_mapper, drain

STATUS_ENTITY = "entities_extracted"
STATUS_RELATION = "relation_extracted"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    arcade.command("DELETE FROM candidate_triples WHERE lane = 'S' OR lane = 'H-header'")
    arcade.command("UPDATE signal_clean REMOVE s_fields_extracted WHERE route = 'S' OR route = 'H'")


_INSERT_SQL = (
    "INSERT INTO candidate_triples SET triple_id = :tid, source_signal_id = :sid, raw_id = :rid, "
    "integration = :i, stream = :s, lane = :lane, subject_text = :subt, subject_type = :subty, "
    "predicate = :pred, object_text = :objt, object_type = :objty, evidence_span = :ev, "
    "status = :st, created_at = :t")


def _mark_extracted(ids):
    """Collapse the per-signal idempotency markers into a few set-based UPDATEs."""
    for i in range(0, len(ids), 500):
        arcade.command("UPDATE signal_clean SET s_fields_extracted = true WHERE signal_id IN :ids",
                       {"ids": ids[i:i + 500]})


def _row(sid, rid, integ, strm, lane, subt, subty, pred, objt, objty, ev, status):
    return {"tid": str(uuid.uuid4()), "sid": sid, "rid": rid, "i": integ, "s": strm, "lane": lane,
            "subt": subt, "subty": subty, "pred": pred, "objt": objt, "objty": objty,
            "ev": ev, "st": status, "t": now_iso()}


def _parse(sf):
    if isinstance(sf, dict):
        return sf
    if isinstance(sf, str):
        try:
            return json.loads(sf)
        except Exception:
            return {}
    return {}


def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT signal_id, raw_id, integration, stream, structured_fields, route FROM signal_clean "
        "WHERE (route = 'S' OR route = 'H') AND s_fields_extracted IS NULL "
        f"ORDER BY signal_id ASC LIMIT {cap}"
    )

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "processed": 0, "entities": 0, "relations": 0, "empty_signals": 0}

    bw = None if dry_run else arcade.BatchWriter()
    marks = []
    for r in rows:
        sid = r["signal_id"]
        lane = "H-header" if r.get("route") == "H" else "S"
        res = s_mapper.map_fields(r.get("integration"), r.get("stream"), _parse(r.get("structured_fields")))
        stats["processed"] += 1
        n_ent = sum(len(v) for v in res["entities"].values())
        n_rel = len(res["triples"])
        stats["entities"] += n_ent
        stats["relations"] += n_rel
        if n_ent == 0 and n_rel == 0:
            stats["empty_signals"] += 1
        if dry_run:
            continue
        for etype, names in res["entities"].items():
            for name in names:
                bw.add(_INSERT_SQL, _row(sid, r.get("raw_id"), r.get("integration"), r.get("stream"),
                       lane, sid, "signal", "mentions", name, etype, etype, STATUS_ENTITY))
        for tr in res["triples"]:
            bw.add(_INSERT_SQL, _row(sid, r.get("raw_id"), r.get("integration"), r.get("stream"),
                   lane, sid, "signal", tr["predicate"], tr["tail"], tr["tail_type"],
                   tr.get("evidence", ""), STATUS_RELATION))
        marks.append(sid)

    if not dry_run:
        bw.flush()
        _mark_extracted(marks)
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
        return arcade.count("SELECT count(*) as c FROM signal_clean WHERE (route = 'S' OR route = 'H') AND s_fields_extracted IS NULL")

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
                       batch_rows=1, label='stage2_s')

def main():
    ap = argparse.ArgumentParser(description="Stage 2.S · Lane S (deterministic field→triple)")
    ap.add_argument("--dry-run", action="store_true", help="map + count without writing")
    ap.add_argument("--reset", action="store_true", help="clear Lane-S output first")
    ap.add_argument("--limit", type=int, default=None, help="cap signals processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
