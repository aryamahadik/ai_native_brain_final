"""Web-scrape → signal_clean (dedup SKIPPED) → KG.

The scraper writes results to a JSON file on disk (a list of page objects, each
`{url, index, parent_url, data:{page_type, items:[{type,title,text,rating,sentiment,date,...}]}}`).
This module turns each scraped ITEM into a first-class signal and joins it into the knowledge
graph via the SAME incremental pipeline the synced integrations use — but it BYPASSES the §1.1–§1.4
dedup cascade entirely (per the product decision: scraped items are saved to signal_clean directly).

HOW dedup is skipped (no code change to the dedup stages): each item is written as
  • an integration_raw row with pipeline_status='clean'  → the dedup stages read 'raw'/'b*_done',
    so a 'clean' row is structurally invisible to them (it still yields a real raw_id + provenance)
  • a signal_clean row inserted DIRECTLY (embedding/route/markers NULL) → the incremental chain
    (embed → route → lanes → ER → KG) drains it by its own watermarks, one item at a time.

Identity/provenance a scraped item gets:
  integration='web_scrape' · stream=item type/page_type · external_id=sha1(url+title+text) (idempotent
  re-scrape) · normalized_text=title+"\\n"+text (routes T → NER → triples) · structured_fields=a JSON
  provenance receipt (source_url/domain/type/rating/sentiment/date/query/scrape_id/scraped_at).

Idempotent: items whose external_id already exists in signal_clean[web_scrape] are skipped (no
duplicate, no orphaning). Targets BRAIN_DB (the OWNER workspace's KG) — the server spawns this with
env BRAIN_DB=<owner kg_db>, exactly like brain_run/investigate.

Run:  python3 -m brain.ingest_scrape --scrape-file <path> [--scrape-id ID] [--query Q] [--no-chain]
"""
import argparse
import hashlib
import json
import os
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

from . import arcade, config, schema

INTEGRATION = "web_scrape"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _domain(url):
    try:
        return urlparse(url or "").netloc or ""
    except Exception:
        return ""


def _content_hash(url, title, text):
    h = hashlib.sha1(f"{url}\x1e{title}\x1e{(text or '')[:400]}".encode("utf-8", "ignore"))
    return "ws_" + h.hexdigest()[:24]


def build_signals(pages, scrape_id=None, query=None):
    """Flatten scrape pages → a list of signal dicts (integration/stream/external_id/
    normalized_text/structured_fields). Skips empty items. Deterministic external_ids."""
    out = []
    for pg in (pages if isinstance(pages, list) else []):
        if not isinstance(pg, dict):
            continue
        url = pg.get("url", "") or ""
        data = pg.get("data") or {}
        page_type = data.get("page_type") or "items"
        for it in (data.get("items") or []):
            if not isinstance(it, dict):
                continue
            title = (it.get("title") or "").strip()
            text = (it.get("text") or "").strip()
            body = (title + "\n" + text).strip() if (title or text) else ""
            if not body:
                continue
            stream = str(it.get("type") or page_type or "items")[:60]
            out.append({
                "integration": INTEGRATION,
                "stream": stream,
                "external_id": _content_hash(url, title, text),
                "normalized_text": body[:8000],
                "structured_fields": {
                    "source_url": url, "source_domain": _domain(url),
                    "item_type": it.get("type"), "page_type": page_type,
                    "rating": it.get("rating"), "scale": it.get("scale"),
                    "sentiment": it.get("sentiment"), "confidence": it.get("confidence"),
                    "date": it.get("date"), "time": it.get("time"),
                    "query": query, "scrape_id": scrape_id, "scraped_at": now_iso(),
                },
            })
    return out


def _existing_external_ids():
    try:
        rows = arcade.query(
            "SELECT external_id FROM signal_clean WHERE integration = :i",
            {"i": INTEGRATION})
        return {r.get("external_id") for r in rows if r.get("external_id")}
    except Exception:
        return set()


def ingest_signals(signals, dry_run=False):
    """Write NEW scraped signals straight into integration_raw(pipeline_status='clean') +
    signal_clean (dedup skipped). Returns stats. Idempotent: existing external_ids are skipped."""
    schema.ensure_schema()
    existing = _existing_external_ids()
    stats = {"candidates": len(signals), "already_present": 0, "inserted": 0, "dry_run": dry_run}

    seen_batch = set()
    bw = arcade.BatchWriter() if not dry_run else None
    for sig in signals:
        ext = sig["external_id"]
        if ext in existing or ext in seen_batch:
            stats["already_present"] += 1
            continue
        seen_batch.add(ext)
        raw_id = str(uuid.uuid4())
        signal_id = str(uuid.uuid4())
        sf = sig["structured_fields"]
        payload = {**{k: v for k, v in sig.items() if k != "structured_fields"}, **sf}
        stats["inserted"] += 1
        if dry_run:
            continue
        # 1) integration_raw @ pipeline_status='clean' → dedup never touches it (raw_id + provenance)
        bw.add("INSERT INTO integration_raw CONTENT " + json.dumps({
            "raw_id": raw_id, "integration": INTEGRATION, "stream": sig["stream"],
            "external_id": ext, "payload": payload,
            "content_hash": hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:32],
            "fetched_at": now_iso(), "pipeline_status": "clean", "dedup_stage": "scrape_skip",
        }, default=str))
        # 2) signal_clean DIRECTLY — embedding/route/markers NULL → the incremental chain drains it
        bw.add(
            "INSERT INTO signal_clean SET signal_id=:sid, raw_id=:rid, integration=:i, stream=:s, "
            "normalized_text=:nt, structured_fields=:sf, external_id=:e, revision=1, "
            "version_status='current', is_split=false, created_at=:t",
            {"sid": signal_id, "rid": raw_id, "i": INTEGRATION, "s": sig["stream"],
             "nt": sig["normalized_text"], "sf": json.dumps(sf, ensure_ascii=False, default=str),
             "e": ext, "t": now_iso()})
    if not dry_run:
        bw.flush()
    return stats


def ingest_scrape_file(path, scrape_id=None, query=None, run_chain=True, dry_run=False):
    """Load a scrape JSON file → build signals → ingest (dedup-skipped) → optionally run the
    incremental chain so they join the KG. All against BRAIN_DB (the owner workspace KG)."""
    with open(path, "r", encoding="utf-8") as f:
        pages = json.load(f)
    signals = build_signals(pages, scrape_id=scrape_id, query=query)
    stats = ingest_signals(signals, dry_run=dry_run)
    stats["pages"] = len(pages) if isinstance(pages, list) else 0
    stats["signals_built"] = len(signals)
    if run_chain and not dry_run and stats["inserted"] > 0:
        from . import run_incremental
        stats["chain"] = run_incremental.run_incremental()
    return stats


def main():
    ap = argparse.ArgumentParser(description="Web-scrape → signal_clean (dedup-skipped) → KG")
    ap.add_argument("--scrape-file", required=True, help="path to the scrape_<id>.json file")
    ap.add_argument("--scrape-id", default=None)
    ap.add_argument("--query", default=None)
    ap.add_argument("--no-chain", action="store_true", help="ingest only; skip the incremental KG chain")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    stats = ingest_scrape_file(args.scrape_file, scrape_id=args.scrape_id, query=args.query,
                               run_chain=not args.no_chain, dry_run=args.dry_run)
    print(json.dumps(stats, indent=2, default=str))


if __name__ == "__main__":
    main()
