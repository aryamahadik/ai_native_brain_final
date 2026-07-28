"""Seed a small, realistic post-fix event slice so Measure readings have something to measure.

    python3 -m tools.seed_measure_demo --db atmos_kg            # seed
    python3 -m tools.seed_measure_demo --db atmos_kg --undo     # remove every seeded row
    python3 -m tools.seed_measure_demo --db atmos_kg --status   # what is seeded right now

WHY THIS EXISTS. The locked metrics count failure events against failure+success events in
posthog / mixpanel / amplitude. The corpus ends ~10 days before today and thins out at the end, so a
reading window lands on a handful of rows — which is exactly why the cards say "not enough data" and
"incomplete population". Those are the CORRECT answers (the system refusing to publish a rate it
cannot support), but they make it impossible to see the rest of the machinery work.

WHAT IT WRITES. Events dated across the last `--days` up to now, at a LOW failure rate — the story
is "the checkout bug was fixed", so the rate after the fix should be well below the locked baseline
(posthog 86.7%, mixpanel 62.9%, amplitude 68.6%). It writes BOTH sides, in volume, so a reading:
  · clears the sample floor          -> no longer "not enough data"
  · has a real success population    -> no longer "incomplete population"
  · moves far enough to be conclusive-> reads IMPROVING, with a confidence interval

It matches each integration's REAL field shape, discovered from the existing rows rather than
assumed — posthog keys its name on `event` and its clock on `timestamp`, mixpanel on `event` and
`properties.time`, amplitude on `event_type` and `event_time`. Getting that wrong would produce rows
the resolver silently ignores, which is indistinguishable from the seeding not working.

EVERY ROW IS TAGGED. `raw_id` and `external_id` both start with `_seedmeasure_`, and the payload
carries `"_seeded": true`, so `--undo` removes exactly what this wrote and nothing else. It never
touches integration_raw, kg_nodes, or any row it did not create.
"""
import argparse
import json
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from brain import arcade                                                  # noqa: E402

TAG = "_seedmeasure_"

# (integration, stream, name_key, ts_key, [failure events], [success events])
SHAPES = [
    ("posthog", "events", "event", "timestamp",
     ["checkout_failed", "sync_failed", "PaymentDeclinedError"],
     ["checkout_completed", "band_added_to_cart"]),
    ("mixpanel", "events", "event", "properties.time",
     ["Checkout Failed", "Sync Failed"],
     ["Checkout Completed", "Band Added to Cart"]),
    ("amplitude", "events", "event_type", "event_time",
     ["Checkout Failed", "Sync Failed"],
     ["Checkout Completed"]),
]


def _nest(key, value, base):
    """Write `value` at a dotted path so `properties.time` really is nested."""
    cur = base
    parts = key.split(".")
    for p in parts[:-1]:
        cur = cur.setdefault(p, {})
    cur[parts[-1]] = value
    return base


def seed(db, days, per_integration, fail_rate, seed_value):
    rnd = random.Random(seed_value)              # reproducible: re-running gives the same slice
    now = datetime.now(timezone.utc)
    written = 0
    for integ, stream, name_key, ts_key, fails, succs in SHAPES:
        docs = []
        for i in range(per_integration):
            # spread across the window, and stop an hour short of now so nothing is in the future
            at = now - timedelta(seconds=rnd.uniform(3600, days * 86400))
            is_fail = rnd.random() < fail_rate
            name = rnd.choice(fails if is_fail else succs)
            sf = {"_seeded": True, "distinct_id": f"u_seed_{rnd.randint(1000, 9999)}"}
            _nest(name_key, name, sf)
            _nest(ts_key, at.isoformat(), sf)
            rid = f"{TAG}{uuid.uuid4().hex[:12]}"
            docs.append({
                "signal_id": str(uuid.uuid5(uuid.NAMESPACE_URL, rid)),
                "raw_id": rid, "external_id": rid,
                "integration": integ, "stream": stream,
                "normalized_text": "", "embed_text": f"{integ} events. {name}",
                "structured_fields": json.dumps(sf),      # a JSON STRING, like every real row
                "route": "S", "route_confidence": 0.95, "route_reason": "seed:measure-demo",
                "s_fields_extracted": True, "is_split": False,
                "revision": 1, "version_status": "current",
                "created_at": at.isoformat(),
            })
        for d in docs:
            arcade.command_on(db, "INSERT INTO signal_clean CONTENT :doc", {"doc": d})
        written += len(docs)
        nf = sum(1 for d in docs
                 if json.loads(d["structured_fields"]).get(name_key.split(".")[0]) in fails)
        print(f"  {integ:10s} +{len(docs)} events over the last {days:.0f}d "
              f"({nf} failure / {len(docs) - nf} success -> {nf / max(len(docs), 1) * 100:.0f}%)")
    return written


def status(db):
    total = 0
    for integ, *_ in SHAPES:
        rows = arcade.query_on(
            db, "SELECT count(*) as c FROM signal_clean WHERE integration=:i AND raw_id LIKE :t",
            {"i": integ, "t": TAG + "%"}) or []
        c = int((rows[0] or {}).get("c") or 0) if rows else 0
        total += c
        print(f"  {integ:10s} {c} seeded rows")
    return total


def undo(db):
    res = arcade.command_on(db, "DELETE FROM signal_clean WHERE raw_id LIKE :t", {"t": TAG + "%"})
    print(f"  removed every seeded row ({res})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="atmos_kg", help="workspace KG database")
    ap.add_argument("--days", type=float, default=10.0)
    ap.add_argument("--per-integration", type=int, default=140)
    ap.add_argument("--fail-rate", type=float, default=0.18,
                    help="post-fix failure rate; the baselines are 0.63-0.87 so this reads as a fix")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--undo", action="store_true")
    ap.add_argument("--status", action="store_true")
    a = ap.parse_args()
    print(f"  db={a.db}")
    if a.undo:
        undo(a.db)
        return
    if a.status:
        print(f"  total {status(a.db)}")
        return
    n = seed(a.db, a.days, a.per_integration, a.fail_rate, a.seed)
    print(f"\n  seeded {n} events at a {int(a.fail_rate * 100)}% failure rate.")
    print("  Take a reading in the Measure tab — the rates should now MEASURE and read improving.")
    print(f"  Undo any time:  python3 -m tools.seed_measure_demo --db {a.db} --undo")


if __name__ == "__main__":
    main()
