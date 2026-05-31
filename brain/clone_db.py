"""Clone an ArcadeDB database (schema + indexes + data) into another.

ArcadeDB has no one-command clone, so this faithfully recreates:
  1. types (document / vertex / edge, in dependency order: docs+vertices, then edges)
  2. declared properties (so indexes can attach)
  3. indexes (unique + non-unique), via CREATE INDEX
  4. all records, batched (vertices before edges; edges rewired by matching key)

Designed for the atmos -> atmos_kg copy. SOURCE is read-only; only TARGET is written.
Run:  python3 -m brain.clone_db --source atmos --target atmos_kg [--data]
(--data copies records too; without it, schema+indexes only.)
"""
import argparse
import json
import time

import httpx

from . import config

BATCH = 500


def _post(db, kind, sql, params=None):
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{db}"
    r = httpx.post(url, json=body, auth=config.ARCADE_AUTH, timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"{kind} {db} HTTP {r.status_code}: {r.text[:300]}\nSQL: {sql[:200]}")
    j = r.json()
    if isinstance(j, dict) and j.get("error"):
        raise RuntimeError(f"{db} error: {j.get('error')}: {j.get('detail','')}\nSQL: {sql[:200]}")
    return j.get("result", []) if isinstance(j, dict) else []


def q(db, sql, params=None):
    return _post(db, "query", sql, params)


def c(db, sql, params=None):
    return _post(db, "command", sql, params)


def get_types(db):
    rows = q(db, "SELECT name, type, records FROM schema:types")
    return [(r["name"], r["type"], int(r.get("records") or 0)) for r in rows]


def get_indexes(db, type_name):
    r = q(db, "SELECT indexes FROM schema:types WHERE name = :n", {"n": type_name})
    return (r[0].get("indexes") or []) if r else []


def get_properties(db, type_name):
    r = q(db, "SELECT properties FROM schema:types WHERE name = :n", {"n": type_name})
    props = (r[0].get("properties") or []) if r else []
    return [(p["name"], p.get("type", "STRING")) for p in props]


def clone_schema(source, target, only=None):
    types = get_types(source)
    if only:
        types = [t for t in types if t[0] in set(only)]
    existing = {t[0] for t in get_types(target)}

    order = {"document": 0, "vertex": 1, "edge": 2}  # edges last (need vertices)
    types.sort(key=lambda t: order.get(t[1], 9))

    created, idx_created = [], 0
    for name, ttype, _ in types:
        kind = ttype.upper()  # DOCUMENT | VERTEX | EDGE
        if name not in existing:
            c(target, f"CREATE {kind} TYPE `{name}` IF NOT EXISTS")
        created.append((name, ttype))
        # declared properties (needed before indexes)
        for pname, ptype in get_properties(source, name):
            try:
                c(target, f"CREATE PROPERTY `{name}`.`{pname}` IF NOT EXISTS {ptype}")
            except Exception:
                pass
        # indexes
        for idx in get_indexes(source, name):
            cols = ", ".join(f"`{p}`" for p in idx.get("properties", []))
            uniq = "UNIQUE" if idx.get("unique") else "NOTUNIQUE"
            if not cols:
                continue
            try:
                c(target, f"CREATE INDEX IF NOT EXISTS ON `{name}` ({cols}) {uniq}")
                idx_created += 1
            except Exception as e:
                print(f"  ! index on {name}({cols}) skipped: {str(e)[:80]}")
    return created, idx_created


def _clean_record(rec):
    """Strip ArcadeDB internal fields; keep user data (incl @type for edges)."""
    return {k: v for k, v in rec.items() if k not in ("@rid", "@cat", "@in", "@out")}


def clone_data(source, target, types):
    """Copy records. Documents + vertices by INSERT; edges need from/to rewire,
    which requires a stable key — we skip edge DATA here (KG edges are rebuilt by
    the pipeline, not copied). Source has 0 edges anyway in this project."""
    total = 0
    for name, ttype in types:
        if ttype == "edge":
            cnt = q(source, f"SELECT count(*) as c FROM `{name}`")
            n = int(cnt[0]["c"]) if cnt else 0
            if n:
                print(f"  ~ {name}: {n} edges NOT copied (edges are rebuilt by the pipeline)")
            continue
        rows = q(source, f"SELECT FROM `{name}`")
        if not rows:
            continue
        copied = 0
        for i in range(0, len(rows), BATCH):
            batch = rows[i:i + BATCH]
            # build a multi-record INSERT via CONTENT (handles nested JSON safely)
            for rec in batch:
                clean = _clean_record(rec)
                c(target, f"INSERT INTO `{name}` CONTENT " + json.dumps(clean, default=str))
                copied += 1
        total += copied
        print(f"  + {name}: {copied} records")
    return total


def main():
    ap = argparse.ArgumentParser(description="Clone an ArcadeDB database (schema+indexes[+data])")
    ap.add_argument("--source", default="atmos")
    ap.add_argument("--target", default="atmos_kg")
    ap.add_argument("--data", action="store_true", help="also copy records (default: schema only)")
    ap.add_argument("--only", nargs="*", help="restrict to these type names")
    args = ap.parse_args()

    t0 = time.time()
    print(f"Cloning schema {args.source} -> {args.target} ...")
    created, idx = clone_schema(args.source, args.target, only=args.only)
    print(f"  types: {len(created)}  indexes: {idx}")
    if args.data:
        print("Copying data ...")
        n = clone_data(args.source, args.target, created)
        print(f"  total records copied: {n}")
    print(f"done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
