"""Stage 2.T · Lane T — text → grounded candidate triples (canvas node: n-gliner).

The heart of the KG build: extract typed entities + sanctioned relations from each
text signal, with provenance. (NLI verification is the next stage, 2.V — this stage
only proposes; nothing reaches the KG unverified.)

  READS : signal_clean WHERE route ∈ {T, H} (uses normalized_text)
  WRITES: candidate_triples — one MENTIONS row per entity (so every entity becomes a
          node even without a relation) + one row per relation triple; each carries
          source_signal_id + integration/stream + evidence + lane.
          Marks signal_clean.t_entities_extracted = true (idempotency).

Edge cases handled: empty/garbage text, signals with no entities or no relations,
duplicate entities/triples, over-long text (truncated by the extractor). Idempotent;
`--reset` clears Lane-T output.
"""
import argparse
import json
import uuid
from datetime import datetime, timezone

from . import arcade, config, entity_quality, er_matcher, extractor, drain

STATUS_ENTITY = "entities_extracted"     # the MENTIONS (entity) rows
STATUS_RELATION = "relation_extracted"   # the relation rows


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    arcade.command("DELETE FROM candidate_triples WHERE lane = 'T' OR lane = 'H-body'")
    arcade.command("UPDATE signal_clean REMOVE t_entities_extracted WHERE route = 'T' OR route = 'H'")


_INSERT_TRIPLE_SQL = (
    "INSERT INTO candidate_triples SET triple_id = :tid, source_signal_id = :sid, raw_id = :rid, "
    "integration = :i, stream = :s, lane = :lane, subject_text = :subt, subject_type = :subty, "
    "predicate = :pred, object_text = :objt, object_type = :objty, evidence_span = :ev, "
    "status = :st, created_at = :t")


def _mark_extracted(ids):
    """Collapse the per-signal idempotency markers into a few set-based UPDATEs."""
    for i in range(0, len(ids), 500):
        arcade.command("UPDATE signal_clean SET t_entities_extracted = true WHERE signal_id IN :ids",
                       {"ids": ids[i:i + 500]})


def _row(sid, rid, integ, strm, lane, subt, subty, pred, objt, objty, ev, status):
    return {"tid": str(uuid.uuid4()), "sid": sid, "rid": rid, "i": integ, "s": strm, "lane": lane,
            "subt": subt, "subty": subty, "pred": pred, "objt": objt, "objty": objty,
            "ev": ev, "st": status, "t": now_iso()}


def _fields(value):
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            return json.loads(value)
        except Exception:
            return {}
    return {}


def _allowed(etype, name, integration, structured_fields):
    return entity_quality.allow_text_entity(etype, name, integration, structured_fields)


def _literal_mention(text, name):
    """Require a text-NER entity to be visibly present in its source record.

    Mentions do not pass through the relation NLI gate: they become the graph's
    identity and connectivity backbone after entity resolution.  A lightweight
    normalized substring check therefore closes the remaining hallucination path
    at effectively zero cost.  Normalization makes case, punctuation, markdown,
    and snake_case harmless while the padded-token check prevents partial-word
    matches such as ``custom`` inside ``customer``.
    """
    source = er_matcher.normalize(text)
    candidate = er_matcher.normalize(name)
    if not source or not candidate:
        return False
    padded = f" {source} "
    return f" {candidate} " in padded or f" {candidate} s " in padded


def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT signal_id, raw_id, integration, stream, normalized_text, structured_fields, route FROM signal_clean "
        "WHERE (route = 'T' OR route = 'H') AND t_entities_extracted IS NULL "
        f"ORDER BY signal_id ASC LIMIT {cap}"
    )

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "processed": 0, "entities": 0, "relations": 0, "empty_signals": 0,
             "entity_candidates_dropped": 0, "entity_candidates_ungrounded": 0,
             "relation_candidates_dropped": 0}

    # PERF (2026-07-24): dedup identical normalized_text before NER. GLiNER2 is deterministic over
    # a given string, so running NER+RE once per DISTINCT text and fanning the result to duplicates
    # is BYTE-IDENTICAL (templated notifications / bot messages / repeated webhook bodies share text
    # at 15-40% rates). The per-row filters (_allowed / _literal_mention) still run per row against
    # that row's own integration + fields; only the model forward passes are deduped. res is treated
    # read-only per row (never mutated), so sharing one res object across duplicates is safe.
    _texts = [r.get("normalized_text") for r in rows]
    _uidx, _utexts = {}, []
    for _t in _texts:
        _k = _t if _t is not None else ""
        if _k not in _uidx:
            _uidx[_k] = len(_utexts)
            _utexts.append(_t)
    _ures = extractor.extract_many(_utexts)                                     # batched inference
    results = [_ures[_uidx[(_t if _t is not None else "")]] for _t in _texts]
    bw = None if dry_run else arcade.BatchWriter()
    marks = []
    for r, res in zip(rows, results):
        sid = r["signal_id"]
        lane = "H-body" if r.get("route") == "H" else "T"
        ev = (r.get("normalized_text") or "")[:300]
        fields = _fields(r.get("structured_fields"))
        stats["processed"] += 1
        entities = {}
        for etype, names in res["entities"].items():
            kept = []
            for name in names:
                if not _allowed(etype, name, r.get("integration"), fields):
                    continue
                if not _literal_mention(r.get("normalized_text") or "", name):
                    stats["entity_candidates_ungrounded"] += 1
                    continue
                kept.append(name)
            entities[etype] = kept
        triples = [
            tr for tr in res["triples"]
            if _allowed(tr["head_type"], tr["head"], r.get("integration"), fields)
            and _allowed(tr["tail_type"], tr["tail"], r.get("integration"), fields)
        ]
        n_ent = sum(len(v) for v in entities.values())
        n_rel = len(triples)
        stats["entity_candidates_dropped"] += sum(len(v) for v in res["entities"].values()) - n_ent
        stats["relation_candidates_dropped"] += len(res["triples"]) - n_rel
        stats["entities"] += n_ent
        stats["relations"] += n_rel
        if n_ent == 0 and n_rel == 0:
            stats["empty_signals"] += 1
        if dry_run:
            continue
        for etype, names in entities.items():
            for name in names:
                bw.add(_INSERT_TRIPLE_SQL, _row(sid, r.get("raw_id"), r.get("integration"),
                       r.get("stream"), lane, sid, "signal", "mentions", name, etype, ev, STATUS_ENTITY))
        for tr in triples:
            bw.add(_INSERT_TRIPLE_SQL, _row(sid, r.get("raw_id"), r.get("integration"), r.get("stream"),
                   lane, tr["head"], tr["head_type"], tr["predicate"], tr["tail"], tr["tail_type"],
                   ev, STATUS_RELATION))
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
        return arcade.count("SELECT count(*) as c FROM signal_clean WHERE (route = 'T' OR route = 'H') AND t_entities_extracted IS NULL")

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
                       batch_rows=1, label='stage2_t')

def main():
    ap = argparse.ArgumentParser(description="Stage 2.T · Lane T extraction (GLiNER2 NER + RE)")
    ap.add_argument("--dry-run", action="store_true", help="extract + count without writing")
    ap.add_argument("--reset", action="store_true", help="clear Lane-T output first")
    ap.add_argument("--limit", type=int, default=None, help="cap signals processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
