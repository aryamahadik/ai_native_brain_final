"""Stage 1.2 · MinHash-LSH TIGHT (θ=0.90)  (canvas node: n-simhash)

Near-dup gate over records that passed Stage 1.1 (pipeline_status='b1_done').

Scoped per (integration, stream): near-dups are collapsed only WITHIN the same
source stream — never across integrations. The same problem reported in Slack AND
Jira AND Zendesk must stay as separate signals so the KG can correlate them; that
cross-source linking is the read-path's job, not dedup's.

  READS : integration_raw (b1_done + already-committed b2_done survivors),
          signal_dedup_index
  WRITES: signal_dedup_index.minhash_sig_tight (for survivors)
          integration_raw.pipeline_status:
            survivor -> 'b2_done'
            near-dup  -> 'duplicate'  (+ dedup_stage='minhash_tight',
                                         duplicate_of_raw_id = survivor's raw_id)

Deterministic (earliest by fetched_at survives), crash-safe (existing b2_done
survivors are pre-seeded so a resumed run collapses against them), idempotent.
`--reset` reverts Stage-1.2 output back to 'b1_done'.
"""
import argparse
import json
from collections import defaultdict
from datetime import datetime, timezone

from . import arcade, config, minhash_stage, normalize

THRESHOLD = 0.90
DEDUP_STAGE = "minhash_tight"
STATUS_IN = "b1_done"
STATUS_SURVIVOR = "b2_done"
STATUS_DUP = "duplicate"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    """Revert Stage-1.2 output to b1_done (does not touch payloads or Stage 1.1)."""
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b1_done' WHERE pipeline_status = 'b2_done'")
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b1_done' WHERE dedup_stage = 'minhash_tight'")
    arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = 'minhash_tight'")
    arcade.command("UPDATE signal_dedup_index REMOVE minhash_sig_tight")


def _store_sig(raw_id, minhash):
    arcade.command(
        "UPDATE signal_dedup_index SET minhash_sig_tight = :sig, updated_at = :t "
        "WHERE first_seen_raw_id = :r",
        {"sig": json.dumps(minhash_stage.sig_to_list(minhash)), "t": now_iso(), "r": raw_id},
    )


def _mark_survivor(raw_id):
    arcade.command("UPDATE integration_raw SET pipeline_status = :s WHERE raw_id = :r",
                   {"s": STATUS_SURVIVOR, "r": raw_id})


def _mark_dup(raw_id, survivor_raw_id):
    arcade.command(
        "UPDATE integration_raw SET pipeline_status = :s, dedup_stage = :ds, "
        "duplicate_of_raw_id = :dof WHERE raw_id = :r",
        {"s": STATUS_DUP, "ds": DEDUP_STAGE, "dof": survivor_raw_id, "r": raw_id},
    )


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.SAMPLE_CAP)
    rows = arcade.query(
        "SELECT raw_id, integration, stream, payload, pipeline_status "
        "FROM integration_raw WHERE pipeline_status = 'b1_done' OR pipeline_status = 'b2_done' "
        f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}"
    )

    # group into (integration, stream) scopes, preserving fetched order
    scopes = defaultdict(list)
    for idx, r in enumerate(rows):
        scopes[(r.get("integration"), r.get("stream"))].append((idx, r))

    stats = {
        "dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
        "scopes": len(scopes), "survivors": 0, "near_dups": 0,
        "no_text_passthrough": 0, "kept_existing": 0,
    }
    minhash_cache = {}  # raw_id -> minhash, so survivors can store their signature

    for (integration, stream), members in scopes.items():
        items = []
        for order, r in members:
            text = normalize.normalized_text(r.get("payload"))
            pre = (r.get("pipeline_status") == STATUS_SURVIVOR)
            it = minhash_stage.make_item(r["raw_id"], order, text, preexisting_survivor=pre)
            items.append(it)
            minhash_cache[r["raw_id"]] = it["minhash"]

        verdicts = minhash_stage.assign_near_dups(items, THRESHOLD)

        for it in items:
            verdict, dup_of = verdicts[it["key"]]
            raw_id = it["key"]
            if verdict == "keep":
                stats["kept_existing"] += 1
                continue
            if verdict == "dup":
                stats["near_dups"] += 1
                if not dry_run:
                    _mark_dup(raw_id, dup_of)
                continue
            # survivor
            stats["survivors"] += 1
            if not it["has_text"]:
                stats["no_text_passthrough"] += 1
            if not dry_run:
                _mark_survivor(raw_id)
                if it["minhash"] is not None:
                    _store_sig(raw_id, it["minhash"])

    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 1.2 · MinHash-LSH tight (θ=0.90)")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="revert Stage-1.2 output first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows scanned")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
