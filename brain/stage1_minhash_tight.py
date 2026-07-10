"""Stage 1.2 · MinHash-LSH TIGHT (θ=0.90)  (canvas node: n-simhash)

Thin wrapper over the shared stage in brain/minhash_stage.py. Catches
near-identical records (verbatim reposts, re-synced copies) that survived the
Stage 1.1 byte-exact gate.

  in : pipeline_status='b1_done'   out: survivor -> 'b2_done'
  near-dup -> 'duplicate' (dedup_stage='minhash_tight', duplicate_of_raw_id)
  writes signal_dedup_index.minhash_sig_tight for text-bearing survivors

Scoped per (integration, stream); structured/no-text records pass through.
"""
import argparse
import json

from . import minhash_stage

THRESHOLD = 0.90
STATUS_IN = "b1_done"
STATUS_OUT = "b2_done"
DEDUP_STAGE = "minhash_tight"
SIG_COLUMN = "minhash_sig_tight"


def run(dry_run=False, do_reset=False, limit=None, incremental=False):
    return minhash_stage.run_stage(
        THRESHOLD, STATUS_IN, STATUS_OUT, DEDUP_STAGE, SIG_COLUMN,
        dry_run=dry_run, do_reset=do_reset, limit=limit, incremental=incremental,
    )


def main():
    ap = argparse.ArgumentParser(description="Stage 1.2 · MinHash-LSH tight (θ=0.90)")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="revert Stage-1.2 output first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows scanned")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
