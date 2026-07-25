"""Stage 1.3 · MinHash-LSH LOOSE (θ=0.70)  (canvas node: n-minhash)

Thin wrapper over the shared stage in brain/minhash_stage.py — same 3-word
shingles as the tight stage, queried at the looser 0.70 threshold. Catches the
70–90% verbatim-overlap band the tight gate left behind (partial reposts,
re-summarized alerts). Heavier rephrasing ("same bug worded very differently")
is intentionally deferred to the Stage 1.4 semantic gate; matching on word
3-shingles here keeps word order and avoids merging distinct records that merely
share this dataset's heavy domain vocabulary (checkout / promo / shipping).

  in : pipeline_status='b2_done'   out: survivor -> 'b3_done'
  near-dup -> 'duplicate' (dedup_stage='minhash_loose', duplicate_of_raw_id)
  writes signal_dedup_index.minhash_sig_loose for text-bearing survivors

Scoped per (integration, stream); structured/no-text records pass through.
"""
import argparse
import json

from . import minhash_stage

THRESHOLD = 0.70
STATUS_IN = "b2_done"
STATUS_OUT = "b3_done"
DEDUP_STAGE = "minhash_loose"
SIG_COLUMN = "minhash_sig_loose"


# Stage 1.2 (tight) stores a 128-perm signature over the SAME 3-word shingles for exactly these
# survivors. We used to fetch and reuse it; with the shared permutation array (minhash_stage._PERM)
# recomputing is CHEAPER than fetching, so the reuse path was deleted — see the REMOVED note in
# minhash_stage.py. Kept as a named constant only to document the equivalence.
REUSE_SIG_COLUMN = None


def run(dry_run=False, do_reset=False, limit=None, incremental=False):
    return minhash_stage.run_stage(
        THRESHOLD, STATUS_IN, STATUS_OUT, DEDUP_STAGE, SIG_COLUMN,
        dry_run=dry_run, do_reset=do_reset, limit=limit, incremental=incremental,
        reuse_sig_column=REUSE_SIG_COLUMN,
    )


def main():
    ap = argparse.ArgumentParser(description="Stage 1.3 · MinHash-LSH loose (θ=0.70)")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="revert Stage-1.3 output first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows scanned")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
