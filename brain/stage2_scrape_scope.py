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


def _page_key(fields):
    """The DOCUMENT a scraped item came from — the unit admission is decided over.

    `source_page_key` is the identity url (pagination/tracking stripped); `source_url` is the
    fetched one and is the fallback when a row predates that field.
    """
    if not isinstance(fields, dict):
        return ""
    return str(fields.get("source_page_key") or fields.get("source_url") or "").strip()


def _stored_page_best():
    """{page_key: best relevance score} over rows this stage has ALREADY judged.

    ⚠️ THIS IS WHAT MAKES PAGE-LEVEL ADMISSION SURVIVE BATCHING. The batch query orders by
    `signal_id`, not by page, so one page's items routinely straddle a batch boundary. Deciding a
    page from only the rows in front of us would let the SAME page be admitted in one batch and
    quarantined in another — a verdict that depends on where the batch happened to be cut, which is
    exactly the kind of silent inconsistency this pipeline has been burned by before. Folding in the
    scores already on disk makes the verdict independent of the cut.
    """
    best = {}
    try:
        rows = arcade.query(
            "SELECT structured_fields, scrape_relevance_score FROM signal_clean "
            "WHERE integration='web_scrape' AND scrape_scope_status IS NOT NULL "
            f"LIMIT {int(config.SCRAPE_KG_PAGE_SCAN_CAP)}")
    except Exception:
        return best
    for r in (rows or []):
        page = _page_key(_fields(r.get("structured_fields")))
        if not page:
            continue
        try:
            s = float(r.get("scrape_relevance_score") or 0.0)
        except (TypeError, ValueError):
            continue
        if s > best.get(page, 0.0):
            best[page] = s
    return best


def _promote_page(page_best, threshold):
    """Re-admit rows quarantined as off-topic whose PAGE has since proven on-topic.

    The stage's watermark is `scrape_scope_status IS NULL`, so it never revisits a row it has
    already judged. Without this, a page whose clearing item arrived in a LATER batch would keep its
    earlier items quarantined forever. It also repairs rows judged under the old item-level rule, so
    the fix applies to data already in the graph with no reset and no re-scrape.
    """
    promoted = 0
    hot = {p for p, s in page_best.items() if s >= threshold}
    if not hot:
        return 0
    try:
        rows = arcade.query(
            "SELECT signal_id, structured_fields, scrape_relevance_score FROM signal_clean "
            "WHERE integration='web_scrape' AND scrape_scope_status='quarantined' "
            "AND scrape_scope_method='off_topic_semantic' "
            f"LIMIT {int(config.SCRAPE_KG_PAGE_SCAN_CAP)}")
    except Exception:
        return 0
    bw = arcade.BatchWriter()
    for r in (rows or []):
        if _page_key(_fields(r.get("structured_fields"))) not in hot:
            continue
        bw.add("UPDATE signal_clean SET scrape_scope_status='admitted', "
               "scrape_scope_method='page_topic_inherit' WHERE signal_id=:sid",
               {"sid": r["signal_id"]})
        try:
            arcade.command("DELETE FROM review_queue WHERE stage='scrape_scope' AND source_signal_id=:sid",
                           {"sid": r["signal_id"]})
        except Exception:
            pass
        promoted += 1
    bw.flush()
    return promoted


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
    # ⚠️ A DRY RUN MUST SCORE, OR IT LIES. This was gated on `not dry_run`, so `--dry-run` left every
    # score at 0.0 and reported the whole batch as off-topic — the one output an operator would read
    # before deciding whether the threshold is wrong, and it said "nothing is relevant" no matter
    # what the corpus held. The point of a dry run is to show what the real batch WOULD do, which is
    # exactly the thing the score decides; skipping it saves one embed call and forfeits the answer.
    qvec = {}
    if queries:
        qvec = {q: v for q, v in zip(queries, embedder.embed(queries, batch_size=config.EMBED_BATCH))}

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "admitted": 0, "quarantined": 0, "url_anchored": 0, "short_text": 0,
             "page_inherited": 0, "promoted": 0, "pages_admitted": 0, "pages_dropped": 0}

    # ── SCORE FIRST, DECIDE SECOND ────────────────────────────────────────────────────────────
    # ⚠️ THE UNIT OF THE DECISION IS THE PAGE, NOT THE ITEM — and that is the whole fix.
    # This gate exists to keep a genuinely off-topic page (a homonym, a publisher's marketing copy)
    # out of the graph. It was applying that judgement to each ITEM, and an item is usually one
    # comment: MEASURED on the live corpus, quarantined items had a median of 37 words against 95
    # for admitted ones, and "Thanks, Sarah!" (0.444) scored within 0.007 of a detailed
    # unauthorised-billing complaint (0.451). At that length the cosine is reading TEXT LENGTH, not
    # relevance, so no threshold can separate them — retuning the number would only move which
    # coin-flip we lose. A page is the unit the score can actually judge: 28 pages, 16 wholly
    # admitted, 3 wholly dropped, 9 mixed — and every one of those 9 was unambiguously on topic
    # (trustpilot.com/review/whoop.com, whoop.pissedconsumer.com/complaints, a reddit thread titled
    # "is it just me or does whoop ha[ve]..."). So: if any item on a page clears the bar, the page is
    # about the query and its other items are the same document; if NO item clears, the page is
    # dropped exactly as before. Same score, same threshold — only the unit changed. On the live
    # corpus this recovers 56 of 61 wrongly-dropped rows while still dropping all 3 off-topic pages.
    scored = []
    for row in rows:
        fields = _fields(row.get("structured_fields"))
        query = str(fields.get("query") or "").strip()
        words = len((row.get("normalized_text") or "").split())
        vec = _vector(row.get("embedding"))
        score = float(np.dot(vec, qvec[query])) if vec is not None and query in qvec else 0.0
        anchored = bool(fields.get("scrape_subject") and fields.get("scrape_subject_evidence"))
        scored.append((row, query, words, score, anchored, _page_key(fields)))

    threshold = config.SCRAPE_KG_RELEVANCE_COSINE
    page_best = {} if dry_run else _stored_page_best()
    for _row, _q, _w, score, _a, page in scored:
        if page and score > page_best.get(page, 0.0):
            page_best[page] = score
    batch_pages = {p for *_, p in scored if p}
    stats["pages_admitted"] = sum(1 for p in batch_pages if page_best.get(p, 0.0) >= threshold)
    stats["pages_dropped"] = len(batch_pages) - stats["pages_admitted"]

    bw = None if dry_run else arcade.BatchWriter()
    for row, query, words, score, anchored, page in scored:
        page_ok = bool(page) and page_best.get(page, 0.0) >= threshold
        if anchored:
            status, method = "admitted", "url_subject_anchor"
            stats["admitted"] += 1
            stats["url_anchored"] += 1
        elif words < config.SCRAPE_KG_MIN_WORDS:
            # The short-text floor stays a HARD floor, deliberately: it is not a relevance
            # judgement, it is "this is too small to be a record", so a page verdict cannot override
            # it. (It accounts for 2 of the 61 drops on the live corpus.)
            status, method = "quarantined", "insufficient_informative_text"
            stats["quarantined"] += 1
            stats["short_text"] += 1
        elif not query or score >= threshold:
            status, method = "admitted", "semantic_query_match" if query else "no_query"
            stats["admitted"] += 1
        elif page_ok:
            status, method = "admitted", "page_topic_inherit"
            stats["admitted"] += 1
            stats["page_inherited"] += 1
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
        # ⚠️ `promoted` COUNTS A DIFFERENT POPULATION AND IS REPORTED SEPARATELY, NOT NETTED OFF.
        # `quarantined` is what THIS batch held back; `_promote_page` repairs rows judged in an
        # EARLIER batch or under the old rule. Subtracting one from the other conflates them, and
        # since the repair set is usually the larger of the two it would drive this batch's count to
        # zero and SILENCE the warning below — reintroducing, in the very code meant to end it, the
        # under-report this stage exists to make audible.
        stats["promoted"] = _promote_page(page_best, threshold)

    # ⚠️ A DROP MUST BE AUDIBLE. Every held-back row is a scraped item the user watched arrive in the
    # Sources tab and will never find in the Data section, and the only trace it used to leave was a
    # `review_queue` row that NO endpoint and NO frontend file reads (101 of them had accumulated
    # unseen). Say it plainly, with the knob that changes it, so a wrong threshold is visible in the
    # log instead of being discovered as missing data weeks later.
    if not dry_run and stats["quarantined"]:
        off_topic = max(0, stats["quarantined"] - stats["short_text"])
        print(f"[scrape-scope] HELD BACK {stats['quarantined']} of {stats['scanned']} scraped "
              f"row(s) — they will NOT appear in the Data section "
              f"({stats['short_text']} too short, "
              f"{off_topic} below cosine {threshold} on a page where nothing cleared; "
              f"{stats['pages_dropped']} page(s) dropped whole). "
              f"Knob: BRAIN_SCRAPE_KG_RELEVANCE_COSINE.", flush=True)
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

    st = drain.drain(_fetch, _process, remaining=_remaining,
                     batch_rows=1, label='stage2_scrape_scope')

    # ── SELF-HEAL ─────────────────────────────────────────────────────────────────────────────
    # The drain above only visits rows with NO verdict yet, so with an empty watermark it does
    # nothing — and rows judged under the OLD item-level rule would stay wrongly quarantined
    # forever, waiting for an operator to remember `--reset`. A stage that needs a manual step to
    # become correct is a stage that stays incorrect. This repair is bounded (it runs only when
    # off-topic quarantines actually exist), idempotent (a promoted row no longer matches), and
    # needs no backfill, migration or re-scrape — the same contract `_existing_keys` chose.
    try:
        pending_repair = arcade.count(
            "SELECT count(*) as c FROM signal_clean WHERE integration='web_scrape' "
            "AND scrape_scope_status='quarantined' AND scrape_scope_method='off_topic_semantic'")
    except Exception:
        pending_repair = 0
    if pending_repair:
        promoted = _promote_page(_stored_page_best(), config.SCRAPE_KG_RELEVANCE_COSINE)
        if promoted:
            st = dict(st or {})
            st["repaired"] = promoted
            print(f"[scrape-scope] REPAIRED {promoted} row(s) held back by the old item-level rule "
                  f"— their page is on topic; they will now flow into the Data section.", flush=True)
    return st

def main():
    ap = argparse.ArgumentParser(description="Admit semantically relevant web-scrape signals to the KG")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--reset", action="store_true")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2))


if __name__ == "__main__":
    main()
