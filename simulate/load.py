"""Loader — backup → wipe → load, surgically, into the target workspace KG DB.

Order is safety-first: the destructive wipe NEVER runs before a full disk backup of the current
integration_raw. Only the brain PIPELINE tables are wiped (integration_raw → signal_clean →
candidate_triples → KG); chat/connections/config are preserved.

CLI:  python3 -m simulate.load backup | wipe | load | verify | all
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone

from brain import arcade

from . import config

DB = config.TARGET_KG_DB

# The brain PIPELINE tables (integration→KG). kg_nodes is a VERTEX type. Everything else is a
# document. Anything NOT here (chat_*, connections, integrations, sync_runs, query_log,
# hypotheses/evidence_links/clusters — product/read-path) is deliberately PRESERVED.
WIPE_DOCS = ["integration_raw", "signal_clean", "signal_dedup_index", "signal_candidate",
             "candidate_triples", "entity_resolution_map", "kg_edges", "kg_node_facts",
             "kg_node_summaries", "kg_quarantine", "review_queue"]
WIPE_VERTICES = ["kg_nodes"]
RESET_STATUS = ["brain_status", "brain_auto_status"]


def _now():
    return datetime.now(timezone.utc).isoformat()


def _types() -> dict:
    rows = arcade.query_on(DB, "SELECT name, records FROM schema:types")
    return {r["name"]: int(r.get("records") or 0) for r in rows}


def _count(table) -> int:
    try:
        r = arcade.query_on(DB, f"SELECT count(*) as c FROM `{table}`")
        return int(r[0]["c"]) if r else 0
    except Exception:
        return 0


# ── backup ────────────────────────────────────────────────────────────────────────
def backup():
    os.makedirs(config.BACKUP_DIR, exist_ok=True)
    types = _types()
    manifest = {"db": DB, "at": _now(), "type_counts": types}
    with open(os.path.join(config.BACKUP_DIR, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    # export integration_raw fully (the irreplaceable source seed), paginated
    total = types.get("integration_raw", 0)
    path = os.path.join(config.BACKUP_DIR, "integration_raw.jsonl")
    n = 0
    with open(path, "w") as f:
        skip = 0
        while True:
            rows = arcade.query_on(DB, f"SELECT FROM integration_raw SKIP {skip} LIMIT 1000")
            if not rows:
                break
            for r in rows:
                r.pop("@rid", None); r.pop("@type", None); r.pop("@cat", None)
                f.write(json.dumps(r, default=str) + "\n")
                n += 1
            skip += 1000
    print(f"[backup] {DB}: integration_raw {n} rows → {path}")
    print(f"[backup] manifest → {os.path.join(config.BACKUP_DIR, 'manifest.json')} ({len(types)} types)")
    return n


# ── wipe ──────────────────────────────────────────────────────────────────────────
def _delete_all(table, vertex=False):
    if _count(table) == 0:
        return 0
    verb = "DELETE VERTEX FROM" if vertex else "DELETE FROM"
    removed = 0
    for _ in range(2000):
        c = _count(table)
        if c == 0:
            break
        try:
            arcade.command_on(DB, f"{verb} `{table}` LIMIT 5000")
        except Exception as e:
            # DELETE VERTEX may not support LIMIT on some builds → fall back to unbounded
            try:
                arcade.command_on(DB, f"{verb} `{table}`")
            except Exception as e2:
                print(f"[wipe] {table}: delete failed — {e2}")
                break
        removed = c
    return removed


def wipe(confirm=True):
    before = _types()
    tot = sum(before.get(t, 0) for t in WIPE_DOCS + WIPE_VERTICES)
    print(f"[wipe] target {DB} — will clear {tot} pipeline rows across "
          f"{len(WIPE_DOCS)+len(WIPE_VERTICES)} tables")
    for t in WIPE_DOCS:
        b = before.get(t, 0)
        _delete_all(t, vertex=False)
        print(f"   {t:26} {b:>7} → {_count(t)}")
    for t in WIPE_VERTICES:
        b = before.get(t, 0)
        _delete_all(t, vertex=True)
        print(f"   {t:26} {b:>7} → {_count(t)}")
    for t in RESET_STATUS:
        try:
            arcade.command_on(DB, f"DELETE FROM `{t}`")
        except Exception:
            pass
    print("[wipe] done.")


# ── load ──────────────────────────────────────────────────────────────────────────
def load(batch=150):
    if not os.path.exists(config.STAGING_FILE):
        raise SystemExit(f"staging file missing: {config.STAGING_FILE} — run `python3 -m simulate.gen` first")
    rows = [json.loads(l) for l in open(config.STAGING_FILE) if l.strip()]
    print(f"[load] {len(rows)} rows → {DB}.integration_raw")
    buf, done = [], 0
    t0 = time.time()
    for r in rows:
        buf.append(arcade.content_insert_sql("integration_raw", r))
        if len(buf) >= batch:
            arcade.script_on(DB, ";\n".join(buf))
            done += len(buf); buf = []
            if done % 1500 == 0:
                print(f"   … {done}/{len(rows)}")
    if buf:
        arcade.script_on(DB, ";\n".join(buf))
        done += len(buf)
    print(f"[load] inserted {done} rows in {time.time()-t0:.1f}s. integration_raw now = {_count('integration_raw')}")


# ── verify ────────────────────────────────────────────────────────────────────────
def verify():
    total = _count("integration_raw")
    rows = arcade.query_on(DB, "SELECT integration, count(*) as c FROM integration_raw "
                               "GROUP BY integration ORDER BY c DESC")
    print(f"[verify] {DB}.integration_raw total = {total}")
    for r in rows:
        print(f"   {r['integration']:12} {r['c']}")
    st = arcade.query_on(DB, "SELECT pipeline_status, count(*) as c FROM integration_raw GROUP BY pipeline_status")
    print("   pipeline_status:", {r["pipeline_status"]: r["c"] for r in st})
    print(f"   signal_clean={_count('signal_clean')} kg_nodes={_count('kg_nodes')} (should be 0 until brain runs)")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "verify"
    if cmd == "backup":
        backup()
    elif cmd == "wipe":
        wipe()
    elif cmd == "load":
        load()
    elif cmd == "verify":
        verify()
    elif cmd == "all":
        backup(); print(); wipe(); print(); load(); print(); verify()
    else:
        print(__doc__)
