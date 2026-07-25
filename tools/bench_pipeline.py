"""Build an isolated scratch database from a real corpus and time the write path on it.

Why a scratch DB: the only honest way to measure a pipeline change is to run the real stages
over real payloads, but the live workspace DBs are in use. This clones `integration_raw` (the
pipeline's immutable INPUT) into a throwaway database, runs the stages there, and drops it.

    python3 -m tools.bench_pipeline --source atmos_kg --stages 1.1,1.2,1.3,1.4
    python3 -m tools.bench_pipeline --source atmos_kg --rows 4000     # faster smoke run
    python3 -m tools.bench_pipeline --drop-only

Reports per-stage wall-clock AND the stage's own stats, so a speedup can never be confused
with a stage silently doing less work (the failure mode this whole effort is about).
"""
import argparse
import json
import os
import sys
import time

import httpx

from brain import config
from security.db_creds import get_arcade_auth

SCRATCH = os.environ.get("BENCH_DB", "scratch_bench")


def _server(method, path, **kw):
    return httpx.request(method, f"{config.ARCADE_URL}{path}", auth=get_arcade_auth(),
                         timeout=300, **kw)


def drop_db(name):
    try:
        r = _server("POST", "/api/v1/server", json={"command": f"drop database {name}"})
        return r.status_code < 400
    except Exception:
        return False


def create_db(name):
    drop_db(name)
    r = _server("POST", "/api/v1/server", json={"command": f"create database {name}"})
    if r.status_code >= 400:
        raise SystemExit(f"could not create {name}: {r.status_code} {r.text[:200]}")


def clone_raw(source, dest, rows_cap=None):
    """Copy integration_raw (the pipeline INPUT) from source -> dest, stratified by scope."""
    from brain import arcade
    scopes = arcade.query_on(
        source, "SELECT integration, stream, count(*) as c FROM integration_raw "
                "GROUP BY integration, stream")
    per = None
    if rows_cap:
        per = max(1, rows_cap // max(1, len(scopes)))

    arcade.command_on(dest, "CREATE DOCUMENT TYPE integration_raw IF NOT EXISTS")
    arcade.command_on(dest, "CREATE PROPERTY integration_raw.raw_id IF NOT EXISTS STRING")
    arcade.command_on(dest, "CREATE INDEX IF NOT EXISTS ON integration_raw (raw_id) UNIQUE")

    total = 0
    for s in scopes:
        rows = arcade.query_on(
            source,
            "SELECT raw_id, integration, stream, external_id, payload, content_hash, fetched_at "
            "FROM integration_raw WHERE integration = :i AND stream = :s ORDER BY raw_id ASC",
            {"i": s.get("integration"), "s": s.get("stream")}, row_limit=per)
        bw = arcade.BatchWriter(batch_size=200)
        for r in rows:
            bw.insert("integration_raw", {k: r.get(k) for k in
                                          ("raw_id", "integration", "stream", "external_id",
                                           "payload", "content_hash", "fetched_at")})
        bw.flush()
        total += len(rows)
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="atmos_kg")
    ap.add_argument("--rows", type=int, default=None, help="cap total cloned rows (stratified)")
    ap.add_argument("--stages", default="1.1,1.2,1.3,1.4")
    ap.add_argument("--keep", action="store_true", help="do not drop the scratch DB at the end")
    ap.add_argument("--drop-only", action="store_true")
    args = ap.parse_args()

    if args.drop_only:
        print("dropped" if drop_db(SCRATCH) else "nothing to drop")
        return 0

    # The brain reads its DB from config.ARCADE_DB, resolved at import. Point it at the scratch DB
    # BEFORE importing any stage module.
    os.environ["BRAIN_DB"] = SCRATCH
    config.ARCADE_DB = SCRATCH

    print(f"scratch bench · source={args.source} · db={SCRATCH}")
    print("=" * 78)
    create_db(SCRATCH)

    t0 = time.perf_counter()
    n = clone_raw(args.source, SCRATCH, args.rows)
    print(f"  cloned {n} integration_raw rows in {time.perf_counter() - t0:.1f}s")

    from brain import schema
    schema.ensure_schema()
    print("  schema ensured (incl. the new lookup indexes)\n")

    from brain import (stage1_exact, stage1_minhash_tight, stage1_minhash_loose,
                       stage1_semantic, stage2_embed, stage_route)
    available = {
        "1.1": ("§1.1 exact dedup", stage1_exact.run),
        "1.2": ("§1.2 minhash tight", stage1_minhash_tight.run),
        "1.3": ("§1.3 minhash loose", stage1_minhash_loose.run),
        "1.4": ("§1.4 semantic dedup", stage1_semantic.run),
        "2":   ("§2   embed", stage2_embed.run),
        "route": ("§1   routing", stage_route.run),
    }

    results, grand = [], 0.0
    for key in [s.strip() for s in args.stages.split(",") if s.strip()]:
        if key not in available:
            print(f"  (unknown stage {key}, skipped)"); continue
        label, fn = available[key]
        t = time.perf_counter()
        stats = fn()
        dt = time.perf_counter() - t
        grand += dt
        results.append((label, dt, stats))
        keep = {k: v for k, v in (stats or {}).items()
                if k in ("scanned", "processed", "survivors", "near_dups", "semantic_dups",
                         "exact_dups", "embedded", "written", "no_text_passthrough", "routed")}
        print(f"  {label:<24} {dt:8.1f}s   {json.dumps(keep)}")

    print("\n" + "-" * 78)
    print(f"  TOTAL {grand:.1f}s over {n} rows   ({grand / max(n, 1) * 1000:.2f} ms/row)")
    if not args.keep:
        drop_db(SCRATCH)
        print(f"  dropped {SCRATCH}")
    else:
        print(f"  kept {SCRATCH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
