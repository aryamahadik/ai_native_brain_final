"""Gate B — prove BATCHED dedup produces the SAME verdicts as a single-batch run.

This is the one change in the scale work that can silently corrupt the graph. Splitting the
dedup cascade into batches is only correct if a near-duplicate landing in batch 2 can still
collapse onto its survivor from batch 1. If the cross-batch seeding is wrong, the pipeline does
not crash — it just keeps duplicates, and every downstream count is quietly inflated.

So: run the full cascade twice over IDENTICAL data in an isolated scratch database — once as a
single batch, once with a deliberately tiny batch size — and assert the per-record verdict map
(pipeline_status + duplicate_of_raw_id) is identical.

    python3 -m tools.verify_drain_equivalence --rows 1200 --batch 200
    python3 -m tools.verify_drain_equivalence --rows 1200 --batch 200 --with-semantic
    python3 -m tools.verify_drain_equivalence --drop-only
"""
import argparse
import os
import sys

import httpx

from brain import config
from security.db_creds import get_arcade_auth

SCRATCH = os.environ.get("DRAIN_TEST_DB", "scratch_drain_test")


def _server(cmd):
    return httpx.post(f"{config.ARCADE_URL}/api/v1/server", auth=get_arcade_auth(),
                      json={"command": cmd}, timeout=300)


def drop_db():
    try:
        return _server(f"drop database {SCRATCH}").status_code < 400
    except Exception:
        return False


def build_scratch(source, rows_cap):
    """Clone a stratified slice of integration_raw (the pipeline's immutable INPUT)."""
    from brain import arcade
    drop_db()
    r = _server(f"create database {SCRATCH}")
    if r.status_code >= 400:
        raise SystemExit(f"create {SCRATCH} failed: {r.status_code} {r.text[:200]}")

    for ddl in ("CREATE DOCUMENT TYPE integration_raw IF NOT EXISTS",
                "CREATE PROPERTY integration_raw.raw_id IF NOT EXISTS STRING",
                "CREATE INDEX IF NOT EXISTS ON integration_raw (raw_id) UNIQUE"):
        arcade.command_on(SCRATCH, ddl)

    scopes = arcade.query_on(source, "SELECT integration, stream, count(*) as c "
                                     "FROM integration_raw GROUP BY integration, stream")
    per = max(1, rows_cap // max(1, len(scopes)))
    total = 0
    for s in scopes:
        src = arcade.query_on(
            source, "SELECT raw_id, integration, stream, external_id, payload, content_hash, "
                    "fetched_at FROM integration_raw WHERE integration=:i AND stream=:s "
                    "ORDER BY raw_id ASC", {"i": s.get("integration"), "s": s.get("stream")},
            row_limit=per)
        stmts = []
        for row in src:
            stmts.append(arcade.content_insert_sql("integration_raw", {
                k: row.get(k) for k in ("raw_id", "integration", "stream", "external_id",
                                        "payload", "content_hash", "fetched_at")}))
        for i in range(0, len(stmts), 200):
            arcade.script_on(SCRATCH, ";\n".join(stmts[i:i + 200]))
        total += len(src)
    return total


def verdicts():
    """The thing that must not change: every record's dedup outcome."""
    from brain import arcade
    out = {}
    for r in arcade.query_on(SCRATCH,
                             "SELECT raw_id, pipeline_status, dedup_stage, duplicate_of_raw_id "
                             "FROM integration_raw"):
        out[r.get("raw_id")] = (r.get("pipeline_status"), r.get("dedup_stage"),
                                r.get("duplicate_of_raw_id"))
    return out


def run_cascade(batch_rows, with_semantic):
    from brain import (config as cfg, stage1_exact, stage1_minhash_tight,
                       stage1_minhash_loose, stage1_semantic)
    cfg.BATCH_ROWS = batch_rows
    stats = {}
    stats["1.1"] = stage1_exact.run(do_reset=True)
    stats["1.2"] = stage1_minhash_tight.run(do_reset=True)
    stats["1.3"] = stage1_minhash_loose.run(do_reset=True)
    if with_semantic:
        stats["1.4"] = stage1_semantic.run(do_reset=True)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="atmos_kg")
    ap.add_argument("--rows", type=int, default=1200)
    ap.add_argument("--batch", type=int, default=200)
    ap.add_argument("--with-semantic", action="store_true",
                    help="also run §1.4 (loads EmbeddingGemma; slower)")
    ap.add_argument("--drop-only", action="store_true")
    args = ap.parse_args()

    if args.drop_only:
        print("dropped" if drop_db() else "nothing to drop"); return 0

    os.environ["BRAIN_DB"] = SCRATCH
    config.ARCADE_DB = SCRATCH

    print(f"Gate B · drain equivalence · scratch={SCRATCH}")
    print("=" * 76)
    n = build_scratch(args.source, args.rows)
    print(f"  cloned {n} integration_raw rows from {args.source}")

    from brain import schema
    schema.ensure_schema()

    big = max(n * 10, 100000)
    print(f"\n  [A] single batch  (BATCH_ROWS={big})")
    a_stats = run_cascade(big, args.with_semantic)
    a = verdicts()
    for k, v in a_stats.items():
        print(f"      {k}: batches={v.get('batches')} survivors={v.get('survivors')} "
              f"dups={v.get('near_dups', v.get('exact_dups', v.get('semantic_dups')))} "
              f"remaining={v.get('remaining')}")

    print(f"\n  [B] many batches  (BATCH_ROWS={args.batch})")
    b_stats = run_cascade(args.batch, args.with_semantic)
    b = verdicts()
    for k, v in b_stats.items():
        print(f"      {k}: batches={v.get('batches')} survivors={v.get('survivors')} "
              f"dups={v.get('near_dups', v.get('exact_dups', v.get('semantic_dups')))} "
              f"remaining={v.get('remaining')}")

    print("\n  comparing per-record verdicts...")
    diff = [k for k in set(a) | set(b) if a.get(k) != b.get(k)]
    multi = any((v.get("batches") or 0) > 1 for v in b_stats.values())
    left = [k for k, v in b_stats.items() if v.get("remaining")]
    stalled = [k for k, v in b_stats.items() if v.get("stalled")]

    print(f"    records compared            : {len(set(a) | set(b))}")
    print(f"    [{'PASS' if not diff else 'FAIL'}] verdicts identical         : "
          f"{len(set(a) | set(b)) - len(diff)} same, {len(diff)} different")
    print(f"    [{'PASS' if multi else 'WARN'}] batching actually exercised: "
          f"{ {k: v.get('batches') for k, v in b_stats.items()} }")
    print(f"    [{'PASS' if not left else 'FAIL'}] no stage left work behind  : "
          f"{left or 'all drained'}")
    print(f"    [{'PASS' if not stalled else 'FAIL'}] no stage stalled           : "
          f"{stalled or 'none'}")
    for k in diff[:8]:
        print(f"       {k}: single={a.get(k)}  batched={b.get(k)}")

    drop_db()
    print(f"\n  dropped {SCRATCH}")
    ok = not diff and not left and not stalled
    print("\n" + ("BATCHED == SINGLE-BATCH — draining is safe."
                  if ok else "*** DIVERGENCE — DO NOT SHIP ***"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
