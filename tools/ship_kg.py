"""Build the KG on a FAST machine, ship it to the slow VPS.

WHY
---
The write path is a batch job — it does not need to run on the box serving your users. A
virtualized 2.0 GHz EPYC vCPU (no AVX512, no VNNI) is roughly 5-10x slower at transformer
inference than an M-series Mac's MPS, and while the brain runs it also starves the web app of
the 8 cores those 5-7 users are sharing.

Running the brain locally against the REMOTE database over an SSH tunnel is the obvious idea and
it is a TRAP: the pipeline issues thousands of DB round-trips, and every one would pay WAN
latency. Build against a LOCAL ArcadeDB (microsecond round-trips), then move the finished
database once, as a single file.

    # 1. build locally (fast)
    BRAIN_DB=ws_atmosphor_kg python3 -m brain.run_all

    # 2. back it up + pull the file out of the local container
    python3 -m tools.ship_kg backup --db ws_atmosphor_kg

    # 3. it prints the exact scp + restore commands for your VPS

VERIFIED on ArcadeDB 26.5: `BACKUP DATABASE` -> a zip under backups/<db>/, and
`restore database <name> <url>` restores it (note the argument ORDER — name first; the docs and
the obvious `restore database file://...` form both fail).

⚠️ SHIP ONLY THE KG DATABASE. `atmos_auth` holds users, sessions and workspace membership, and
`atmos` holds live chat — overwriting either on the VPS would destroy real state. This tool
refuses those names.
"""
import argparse
import json
import os
import re
import subprocess
import sys

import httpx

from brain import config
from security.db_creds import get_arcade_auth

# Databases that must NEVER be shipped over the top of a live server's copy.
_FORBIDDEN = {"atmos_auth", "atmos"}


def _srv(cmd, timeout=1800):
    r = httpx.post(f"{config.ARCADE_URL}/api/v1/server", auth=get_arcade_auth(),
                   json={"command": cmd}, timeout=timeout)
    return r.status_code, r.text


def _cmd(db, sql, timeout=1800):
    r = httpx.post(f"{config.ARCADE_URL}/api/v1/command/{db}", auth=get_arcade_auth(),
                   json={"command": sql, "language": "sql"}, timeout=timeout)
    return r.status_code, r.text


def _counts(db):
    out = {}
    for t in ("signal_clean", "candidate_triples", "kg_nodes", "kg_edges", "kg_node_facts"):
        try:
            r = httpx.post(f"{config.ARCADE_URL}/api/v1/query/{db}", auth=get_arcade_auth(),
                           json={"command": f"SELECT count(*) as c FROM {t}",
                                 "language": "sql", "limit": -1}, timeout=120)
            out[t] = r.json().get("result", [{}])[0].get("c")
        except Exception:
            out[t] = None
    return out


def backup(db, container, outdir):
    if db in _FORBIDDEN:
        print(f"REFUSED: {db} holds auth/chat state — shipping it would overwrite live data "
              f"on the server. Ship only the workspace KG (e.g. ws_<slug>_kg).")
        return 1

    print(f"source counts: {json.dumps(_counts(db))}")
    print(f"\n[1/3] BACKUP DATABASE on {db} ...")
    s, t = _cmd(db, "BACKUP DATABASE")
    if s >= 400:
        print(f"  failed: {t[:300]}"); return 1
    m = re.search(r'"backupFile":"([^"]+)"', t)
    if not m:
        print(f"  no backupFile in response: {t[:300]}"); return 1
    fn = m.group(1)
    remote_path = f"backups/{db}/{fn}"
    print(f"  -> {remote_path}")

    print(f"\n[2/3] copying out of container '{container}' ...")
    os.makedirs(outdir, exist_ok=True)
    local = os.path.join(outdir, fn)
    p = subprocess.run(["docker", "cp", f"{container}:/home/arcadedb/{remote_path}", local],
                       capture_output=True, text=True)
    if p.returncode != 0:
        print(f"  docker cp failed: {p.stderr[:300]}")
        print(f"  (if ArcadeDB is not in Docker, the file is already at "
              f"<arcadedb-home>/{remote_path})")
        return 1
    mb = os.path.getsize(local) / (1024 * 1024)
    print(f"  -> {local}  ({mb:.1f} MB)")

    print(f"\n[3/3] run these on your side to install it on the VPS:\n")
    print(f"  # copy the backup up")
    print(f"  scp {local} YOURUSER@YOUR_VPS:/tmp/{fn}\n")
    print(f"  # put it where the server can read it, then restore")
    print(f"  ssh YOURUSER@YOUR_VPS '\\")
    print(f"    docker cp /tmp/{fn} {container}:/home/arcadedb/backups/{db}/{fn} 2>/dev/null || \\")
    print(f"    docker exec -i {container} mkdir -p /home/arcadedb/backups/{db}'\n")
    print(f"  # drop the old copy and restore (RESTORE WILL NOT OVERWRITE AN EXISTING DB)")
    print(f"  ssh YOURUSER@YOUR_VPS \"curl -s -u root:\\$ARCADEDB_PASSWORD \\")
    print(f"    -X POST http://localhost:2480/api/v1/server \\")
    print(f"    -H 'Content-Type: application/json' \\")
    print(f"    -d '{{\\\"command\\\":\\\"drop database {db}\\\"}}'\"\n")
    print(f"  ssh YOURUSER@YOUR_VPS \"curl -s -u root:\\$ARCADEDB_PASSWORD \\")
    print(f"    -X POST http://localhost:2480/api/v1/server \\")
    print(f"    -H 'Content-Type: application/json' \\")
    print(f"    -d '{{\\\"command\\\":\\\"restore database {db} file://{remote_path}\\\"}}'\"\n")
    print(f"  # verify it landed (should match the source counts printed above)")
    print(f"  ssh YOURUSER@YOUR_VPS \"curl -s -u root:\\$ARCADEDB_PASSWORD \\")
    print(f"    -X POST http://localhost:2480/api/v1/query/{db} \\")
    print(f"    -H 'Content-Type: application/json' \\")
    print(f"    -d '{{\\\"command\\\":\\\"SELECT count(*) as c FROM kg_nodes\\\",\\\"language\\\":\\\"sql\\\"}}'\"")
    print(f"\nNOTE the restore argument order: `restore database <name> <url>` — name FIRST.")
    print(f"     `restore database file://...` fails with 'Usage: restore database <name> <url>'.")
    return 0


def restore(db, url):
    """Restore locally (used on the receiving side if you run this tool there)."""
    if db in _FORBIDDEN:
        print(f"REFUSED: {db} holds auth/chat state."); return 1
    print(f"dropping existing {db} (restore will not overwrite) ...")
    _srv(f"drop database {db}")
    s, t = _srv(f"restore database {db} {url}")
    print(f"restore -> HTTP {s} {t[:200]}")
    if s < 400:
        print(f"counts: {json.dumps(_counts(db))}")
    return 0 if s < 400 else 1


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="action", required=True)
    b = sub.add_parser("backup", help="back up a KG database and print the ship commands")
    b.add_argument("--db", required=True)
    b.add_argument("--container", default="arcadedb")
    b.add_argument("--outdir", default=os.path.expanduser("~/atmos_kg_backups"),
                   help="where to put the backup zip. Deliberately OUTSIDE the repo — these are hundreds of MB and one was accidentally committed once.")
    r = sub.add_parser("restore", help="restore a backup into THIS server")
    r.add_argument("--db", required=True)
    r.add_argument("--url", required=True, help="e.g. file://backups/<db>/<file>.zip")
    a = ap.parse_args()
    return backup(a.db, a.container, a.outdir) if a.action == "backup" else restore(a.db, a.url)


if __name__ == "__main__":
    sys.exit(main())
