"""End-to-end: run the REAL `brain.run_all` over a real corpus slice in a scratch database.

The per-change gates (tools/verify_all.py) prove each optimization preserved its own output.
This proves the 17 stages still compose — that a full rebuild completes, every stage drains to
`remaining: 0`, and the KG that comes out is populated and self-consistent.

It runs the production entry point (`python3 -m brain.run_all`) with BRAIN_DB pointed at a
throwaway database, so nothing touches a live workspace.

    python3 -m tools.e2e_scratch_run --rows 1200
    python3 -m tools.e2e_scratch_run --rows 1200 --keep     # leave the DB for inspection
"""
import argparse
import json
import os
import subprocess
import sys
import time

import httpx

from brain import config
from security.db_creds import get_arcade_auth
from tools.verify_drain_equivalence import build_scratch

SCRATCH = os.environ.get("E2E_DB", "scratch_e2e")


def _drop(name):
    try:
        return httpx.post(f"{config.ARCADE_URL}/api/v1/server", auth=get_arcade_auth(),
                          json={"command": f"drop database {name}"}, timeout=300).status_code < 400
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="atmos_kg")
    ap.add_argument("--rows", type=int, default=1200)
    ap.add_argument("--keep", action="store_true")
    ap.add_argument("--drop-only", action="store_true")
    args = ap.parse_args()

    if args.drop_only:
        print("dropped" if _drop(SCRATCH) else "nothing to drop"); return 0

    import tools.verify_drain_equivalence as vde
    vde.SCRATCH = SCRATCH
    os.environ["BRAIN_DB"] = SCRATCH
    config.ARCADE_DB = SCRATCH

    print(f"E2E · full brain.run_all · scratch={SCRATCH} · source={args.source}")
    print("=" * 78)
    n = build_scratch(args.source, args.rows)
    print(f"  cloned {n} integration_raw rows\n")

    env = {**os.environ, "BRAIN_DB": SCRATCH, "PYTHONUNBUFFERED": "1"}
    t0 = time.perf_counter()
    proc = subprocess.run([sys.executable, "-u", "-m", "brain.run_all"],
                          env=env, capture_output=True, text=True)
    dt = time.perf_counter() - t0
    if proc.returncode != 0:
        print("  run_all FAILED:\n" + (proc.stdout or "")[-3000:] + "\n" + (proc.stderr or "")[-3000:])
        if not args.keep:
            _drop(SCRATCH)
        return 1

    from brain import arcade
    st = arcade.query_on(SCRATCH, "SELECT state FROM brain_status WHERE id='current'")
    state = json.loads(st[0]["state"]) if st and isinstance(st[0].get("state"), str) else (st[0].get("state") if st else {})

    print(f"  run_all finished in {dt:.1f}s   error={state.get('error')}\n")
    print(f"  {'stage':<24}{'status':<10}{'remaining':>10}  stats")
    print("  " + "-" * 74)
    bad = []
    for s in state.get("stages", []):
        stats = s.get("stats") or {}
        rem = stats.get("remaining", "")
        if s.get("status") != "done":
            bad.append(f"{s['id']} status={s.get('status')}")
        if isinstance(rem, int) and rem > 0:
            bad.append(f"{s['id']} left {rem} rows")
        if stats.get("stalled"):
            bad.append(f"{s['id']} STALLED")
        keep = {k: v for k, v in stats.items()
                if k in ("scanned", "survivors", "near_dups", "semantic_dups", "written",
                         "embedded", "triples", "verified", "resolved", "nodes", "edges",
                         "topics", "batches")}
        print(f"  {s['id']:<24}{s.get('status',''):<10}{str(rem):>10}  "
              f"{json.dumps(keep, default=str)[:90]}")

    counts = state.get("counts") or {}
    print(f"\n  final KG counts: {json.dumps(counts)}")

    # The graph must actually be built, not merely 'done'.
    for k in ("signal_clean", "triples", "kg_nodes", "kg_edges"):
        if not counts.get(k):
            bad.append(f"counts.{k} is {counts.get(k)}")

    if not args.keep:
        _drop(SCRATCH)
        print(f"  dropped {SCRATCH}")

    print("\n" + ("FULL PIPELINE OK — all stages done, all drained, KG populated."
                  if not bad else "*** PROBLEMS: " + "; ".join(bad) + " ***"))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
