"""Remove one web-scrape run from the KG without deleting its saved source file.

This is the inverse of :mod:`brain.ingest_scrape`, scoped by the immutable
``structured_fields.scrape_id`` receipt. It removes only derived records that came
from that scrape, repairs affected topic/member and entity/source counts, and keeps
pre-existing shared entities, topics, and connected SaaS evidence intact.

Usage:
    BRAIN_DB=ws_example_kg python3 -m brain.purge_scrape --target-db ws_example_kg --scrape-id ws... --dry-run
    BRAIN_DB=ws_example_kg python3 -m brain.purge_scrape --target-db ws_example_kg --scrape-id ws...
"""
import argparse
import json
import os
from collections import Counter

from . import arcade, config, run_incremental


def _chunks(values, n=400):
    for i in range(0, len(values), n):
        yield values[i:i + n]


def _ids(sql, params=None, key="id"):
    try:
        return [r[key] for r in arcade.query(sql, params) if r.get(key)]
    except Exception:
        return []


def _count(sql, params=None):
    try:
        return arcade.count(sql, params)
    except Exception:
        return 0


def _delete_where(table, where, ids, dry_run=False):
    """Delete in bounded parameterized batches; return the selected count."""
    total = 0
    for chunk in _chunks(ids):
        total += _count(f"SELECT count(*) AS c FROM {table} WHERE {where}", {"ids": chunk})
        if not dry_run:
            arcade.command(f"DELETE FROM {table} WHERE {where}", {"ids": chunk})
    return total


def _delete_vertices(ids, dry_run=False):
    total = 0
    for chunk in _chunks(ids):
        total += _count("SELECT count(*) AS c FROM kg_nodes WHERE node_id IN :ids", {"ids": chunk})
        if not dry_run:
            arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_id IN :ids", {"ids": chunk})
    return total


def _raw_ids_for_scrape(scrape_id, signal_raw_ids):
    """Find every raw receipt for a run, including interrupted/orphan writes."""
    raw_ids = {x for x in signal_raw_ids if x}
    try:
        rows = arcade.query(
            "SELECT raw_id, payload FROM integration_raw WHERE integration='web_scrape'"
        )
    except Exception:
        rows = []
    for row in rows:
        payload = row.get("payload")
        if isinstance(payload, str):
            try:
                payload = json.loads(payload)
            except Exception:
                payload = {}
        if isinstance(payload, dict) and str(payload.get("scrape_id") or "") == scrape_id:
            if row.get("raw_id"):
                raw_ids.add(row["raw_id"])
    return sorted(raw_ids)


def purge(scrape_id, dry_run=False, refresh_status=True):
    scrape_id = (scrape_id or "").strip()
    if not scrape_id:
        raise ValueError("scrape_id is required")
    receipt = f'%"scrape_id": "{scrape_id}"%'
    signal_ids = _ids(
        "SELECT signal_id AS id FROM signal_clean WHERE integration='web_scrape' "
        "AND structured_fields LIKE :receipt",
        {"receipt": receipt},
    )
    if not signal_ids:
        return {"scrape_id": scrape_id, "dry_run": dry_run, "signals": 0, "skipped": "no_matching_signals"}

    clean_raw_ids = _ids("SELECT raw_id AS id FROM signal_clean WHERE signal_id IN :ids", {"ids": signal_ids})
    raw_ids = _raw_ids_for_scrape(scrape_id, clean_raw_ids)
    entity_ids = _ids(
        "SELECT inV().node_id AS id FROM kg_edges WHERE edge_type='MENTIONS' "
        "AND outV().node_id IN :ids",
        {"ids": signal_ids},
    )
    topic_ids = _ids(
        "SELECT inV().node_id AS id FROM kg_edges WHERE edge_type='HAS_TOPIC' "
        "AND outV().node_id IN :ids",
        {"ids": signal_ids},
    )
    entity_ids = sorted(set(entity_ids))
    topic_ids = sorted(set(topic_ids))
    # ``source_count`` is incremented once per resolved mention.  Preserve its
    # pre-scrape value by subtracting this run's mappings; recomputing it from
    # all graph edges would silently alter unrelated historical entities.
    entity_source_before = {}
    removed_maps_by_entity = Counter()
    for chunk in _chunks(entity_ids):
        for row in arcade.query(
            "SELECT node_id, source_count FROM kg_nodes WHERE node_id IN :ids",
            {"ids": chunk},
        ):
            entity_source_before[row.get("node_id")] = int(row.get("source_count") or 0)
    for chunk in _chunks(signal_ids):
        for row in arcade.query(
            "SELECT node_id, count(*) AS c FROM entity_resolution_map "
            "WHERE source_signal_id IN :ids GROUP BY node_id",
            {"ids": chunk},
        ):
            if row.get("node_id"):
                removed_maps_by_entity[row["node_id"]] += int(row.get("c") or 0)

    stats = {
        "scrape_id": scrape_id, "database": config.ARCADE_DB, "dry_run": dry_run, "signals": len(signal_ids),
        "raw_records": len(raw_ids), "candidate_entities": len(entity_ids), "affected_topics": len(topic_ids),
        "edges": 0, "facts": 0, "triples": 0, "resolution_maps": 0, "reviews": 0,
        "signal_nodes": 0, "signal_clean": 0, "integration_raw": 0,
        "orphan_entities_removed": 0, "entity_source_counts_repaired": 0,
    }
    if dry_run:
        stats.update({
            "edges": _count("SELECT count(*) AS c FROM kg_edges WHERE outV().node_id IN :ids "
                            "OR inV().node_id IN :ids OR source_signal_id IN :ids", {"ids": signal_ids}),
            "facts": _count("SELECT count(*) AS c FROM kg_node_facts WHERE node_id IN :ids "
                            "OR source_signal_id IN :ids", {"ids": signal_ids}),
            "triples": _count("SELECT count(*) AS c FROM candidate_triples WHERE source_signal_id IN :ids", {"ids": signal_ids}),
            "resolution_maps": _count("SELECT count(*) AS c FROM entity_resolution_map WHERE source_signal_id IN :ids", {"ids": signal_ids}),
            "reviews": _count("SELECT count(*) AS c FROM review_queue WHERE source_signal_id IN :ids", {"ids": signal_ids}),
        })
        return stats

    # Delete dependent graph artifacts first, then the signal vertices / staging records.
    for chunk in _chunks(signal_ids):
        stats["edges"] += _count("SELECT count(*) AS c FROM kg_edges WHERE outV().node_id IN :ids "
                                   "OR inV().node_id IN :ids OR source_signal_id IN :ids", {"ids": chunk})
        arcade.command("DELETE FROM kg_edges WHERE outV().node_id IN :ids OR inV().node_id IN :ids "
                       "OR source_signal_id IN :ids", {"ids": chunk})
        stats["facts"] += _count("SELECT count(*) AS c FROM kg_node_facts WHERE node_id IN :ids "
                                   "OR source_signal_id IN :ids", {"ids": chunk})
        arcade.command("DELETE FROM kg_node_facts WHERE node_id IN :ids OR source_signal_id IN :ids", {"ids": chunk})
        stats["triples"] += _count("SELECT count(*) AS c FROM candidate_triples WHERE source_signal_id IN :ids", {"ids": chunk})
        arcade.command("DELETE FROM candidate_triples WHERE source_signal_id IN :ids", {"ids": chunk})
        stats["resolution_maps"] += _count("SELECT count(*) AS c FROM entity_resolution_map WHERE source_signal_id IN :ids", {"ids": chunk})
        arcade.command("DELETE FROM entity_resolution_map WHERE source_signal_id IN :ids", {"ids": chunk})
        stats["reviews"] += _count("SELECT count(*) AS c FROM review_queue WHERE source_signal_id IN :ids", {"ids": chunk})
        arcade.command("DELETE FROM review_queue WHERE source_signal_id IN :ids", {"ids": chunk})

    stats["signal_nodes"] = _delete_vertices(signal_ids)
    stats["signal_clean"] = _delete_where("signal_clean", "signal_id IN :ids", signal_ids)
    if raw_ids:
        stats["integration_raw"] = _delete_where("integration_raw", "raw_id IN :ids", raw_ids)

    # Preserve existing canonical entities, restoring their pre-scrape
    # source_count exactly.  New scrape-only entities have no residual mapping
    # or edges and are safely removed.
    for eid in entity_ids:
        mention_count = _count("SELECT count(*) AS c FROM kg_edges WHERE edge_type='MENTIONS' "
                               "AND inV().node_id=:e", {"e": eid})
        remaining_maps = _count("SELECT count(*) AS c FROM entity_resolution_map WHERE node_id=:e", {"e": eid})
        deg_rows = arcade.query("SELECT both().size() AS degree FROM kg_nodes WHERE node_id=:e", {"e": eid})
        degree = int((deg_rows[0].get("degree") if deg_rows else 0) or 0)
        if mention_count == 0 and remaining_maps == 0 and degree == 0:
            arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_id=:e", {"e": eid})
            stats["orphan_entities_removed"] += 1
        else:
            restored_count = max(1, entity_source_before.get(eid, 0) - removed_maps_by_entity[eid])
            arcade.command("UPDATE kg_nodes SET source_count=:c WHERE node_id=:e", {"c": restored_count, "e": eid})
            stats["entity_source_counts_repaired"] += 1

    # Online assignment never births topics, but its removed HAS_TOPIC edges change member counts.
    for tid in topic_ids:
        n = _count("SELECT count(*) AS c FROM kg_edges WHERE edge_type='HAS_TOPIC' "
                   "AND inV().node_id=:t", {"t": tid})
        arcade.command("UPDATE kg_nodes SET member_count=:n WHERE node_id=:t", {"n": n, "t": tid})

    if refresh_status:
        # No-op when all selected records are gone, but refreshes the visible incremental-status counts.
        stats["status_refresh"] = run_incremental.run_incremental()
    return stats


def main():
    ap = argparse.ArgumentParser(description="Remove one web-scrape run from the KG, preserving its source file")
    ap.add_argument("--scrape-id", required=True)
    ap.add_argument("--target-db", required=True,
                    help="explicit KG database to purge; must match BRAIN_DB")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-status-refresh", action="store_true")
    args = ap.parse_args()
    env_db = os.environ.get("BRAIN_DB", "").strip()
    if not env_db or env_db != args.target_db or config.ARCADE_DB != args.target_db:
        ap.error("set BRAIN_DB and --target-db to the same explicit workspace KG database")
    print(json.dumps(purge(args.scrape_id, dry_run=args.dry_run,
                           refresh_status=not args.no_status_refresh), indent=2, default=str))


if __name__ == "__main__":
    main()
