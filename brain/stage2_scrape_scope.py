"""Semantic admission gate for web-scrape records, after content-only embedding.

The scraper preserves every page it collected in the Sources UI. The KG is stricter:
a page is admitted only when its informative text is semantically aligned with the
user's scrape intent, or its URL explicitly proves a named domain target. This makes
retrieval broad without allowing a homonym or a publisher name to contaminate graph
relationships.
"""
import argparse
import json
import uuid

import numpy as np

from . import arcade, config, embedder, drain


def _fields(value):
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            return json.loads(value)
        except Exception:
            return {}
    return {}


def _vector(value):
    try:
        v = json.loads(value) if isinstance(value, str) else value
        a = np.asarray(v, dtype="float32")
        return a if a.size == config.EMBED_DIM else None
    except Exception:
        return None


def _review(sid, reason, score):
    try:
        arcade.command(
            "INSERT INTO review_queue SET review_id=:rid, stage='scrape_scope', source_signal_id=:sid, "
            "reason=:reason, score=:score",
            {"rid": str(uuid.uuid4()), "sid": sid, "reason": reason, "score": round(float(score), 4)},
        )
    except Exception:
        pass


def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        arcade.command("UPDATE signal_clean REMOVE scrape_scope_status, scrape_relevance_score, scrape_scope_method "
                       "WHERE integration='web_scrape'")
        try:
            arcade.command("DELETE FROM review_queue WHERE stage='scrape_scope'")
        except Exception:
            pass
    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT signal_id, normalized_text, structured_fields, embedding FROM signal_clean "
        "WHERE integration='web_scrape' AND embedding IS NOT NULL AND scrape_scope_status IS NULL "
        f"ORDER BY signal_id ASC LIMIT {cap}"
    )
    queries = sorted({str(_fields(r.get("structured_fields")).get("query") or "").strip()
                      for r in rows if str(_fields(r.get("structured_fields")).get("query") or "").strip()})
    qvec = {}
    if queries and not dry_run:
        qvec = {q: v for q, v in zip(queries, embedder.embed(queries, batch_size=config.EMBED_BATCH))}

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "admitted": 0, "quarantined": 0, "url_anchored": 0, "short_text": 0}
    bw = None if dry_run else arcade.BatchWriter()
    for row in rows:
        fields = _fields(row.get("structured_fields"))
        query = str(fields.get("query") or "").strip()
        words = len((row.get("normalized_text") or "").split())
        vec = _vector(row.get("embedding"))
        score = float(np.dot(vec, qvec[query])) if vec is not None and query in qvec else 0.0
        anchored = bool(fields.get("scrape_subject") and fields.get("scrape_subject_evidence"))
        if anchored:
            status, method = "admitted", "url_subject_anchor"
            stats["admitted"] += 1
            stats["url_anchored"] += 1
        elif words < config.SCRAPE_KG_MIN_WORDS:
            status, method = "quarantined", "insufficient_informative_text"
            stats["quarantined"] += 1
            stats["short_text"] += 1
        elif not query or score >= config.SCRAPE_KG_RELEVANCE_COSINE:
            status, method = "admitted", "semantic_query_match" if query else "no_query"
            stats["admitted"] += 1
        else:
            status, method = "quarantined", "off_topic_semantic"
            stats["quarantined"] += 1
        if not dry_run:
            bw.add("UPDATE signal_clean SET scrape_scope_status=:st, scrape_relevance_score=:score, "
                   "scrape_scope_method=:method WHERE signal_id=:sid",
                   {"st": status, "score": round(score, 4), "method": method, "sid": row["signal_id"]})
            if status == "quarantined":
                _review(row["signal_id"], method, score)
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
        return arcade.count("SELECT count(*) as c FROM signal_clean WHERE integration='web_scrape' AND embedding IS NOT NULL AND scrape_scope_status IS NULL")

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
                       batch_rows=1, label='stage2_scrape_scope')

def main():
    ap = argparse.ArgumentParser(description="Admit semantically relevant web-scrape signals to the KG")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--reset", action="store_true")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2))


if __name__ == "__main__":
    main()
