"""Mark case-file artifacts whose cited nodes no longer resolve.

    python3 -m tools.sweep_stale_casefiles [--apply] [--workspace <slug>]

WHY THIS EXISTS
---------------
`memory/freshness.check_freshness` already does exactly the right thing — but it is LAZY and
THREAD-SCOPED: it only runs when someone reopens the chat thread that owns the case file
(`memory/__init__.recall_context` -> `casefile.active_pin(thread_id)`). That is a sound design for
the read path and it is not being changed here.

The consequence is that a corpus REPLACEMENT leaves artifacts belonging to threads nobody has
revisited still advertising `is_active=true, stale=false` while none of their node ids resolve.
MEASURED on this workspace: 23 rows, 1,246 node ids, 0 resolving. Nothing is corrupt — they simply
have not been asked. This sweep asks them, once, for every artifact rather than one thread at a
time.

It reuses `freshness._present` and `freshness.FRESH_MAX_MISSING` verbatim, so a row is marked stale
here under EXACTLY the rule the lazy path would apply. No second definition of "stale" is
introduced — a divergent copy would be worse than the problem.

DRY RUN BY DEFAULT. Pass --apply to write.
"""
from __future__ import annotations

import argparse
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")


def _workspaces(only=None):
    """[(slug, db_name, kg_db_name)] — every workspace, or just the named one."""
    from brain import arcade
    rows = arcade.query_on("atmos_auth", "SELECT slug, db_name, kg_db_name FROM workspaces") or []
    out = []
    for r in rows:
        slug = str(r.get("slug") or "")
        if only and slug != only:
            continue
        if r.get("db_name") and r.get("kg_db_name"):
            out.append((slug, str(r["db_name"]), str(r["kg_db_name"])))
    return out


def sweep(db_name, kg_db_name, apply=False):
    """Return {scanned, stale, already_stale, unknown, skipped_no_ids}. Never raises."""
    from brain import arcade
    from memory import freshness, casefile          # noqa: F401 — casefile ensures the schema
    from auth import context as actx

    # The freshness helpers read through the ACTIVE workspace contextvars, exactly as they do in a
    # request — binding here is what keeps this sweep inside one tenant.
    actx.set_active(db_name, kg_db_name, None, None)

    stats = {"scanned": 0, "stale": 0, "already_stale": 0, "unknown": 0, "skipped_no_ids": 0}
    try:
        rows = arcade.query_on(
            db_name, "SELECT handle, version, stale FROM casefile_artifacts") or []
    except Exception as e:                                            # noqa: BLE001
        print(f"  ! {db_name}: could not read casefile_artifacts ({type(e).__name__}: {e})")
        return stats

    for r in rows:
        stats["scanned"] += 1
        if r.get("stale"):
            stats["already_stale"] += 1
            continue
        # READ THE IDS THROUGH THE SAME ACCESSOR THE LAZY PATH USES.
        #
        # `casefile_artifacts.node_ids` comes back from ArcadeDB as a JSON STRING, not a list, so a
        # raw `isinstance(..., list)` test silently reports every artifact as having no cited nodes
        # — which is exactly the wrong answer here (it would mark nothing, forever, and look
        # healthy doing it). `get_case_file` already does the parsing that `check_freshness`
        # relies on, so going through it makes divergence impossible.
        cf = casefile.get_case_file(r.get("handle"), int(r.get("version") or 1)) or {}
        nids = cf.get("node_ids") if isinstance(cf.get("node_ids"), list) else []
        if not nids:
            # No cited nodes means there is nothing that CAN go missing — 'fresh' by definition,
            # the same answer check_freshness gives.
            stats["skipped_no_ids"] += 1
            continue
        present, reachable = freshness._present(nids)                 # noqa: SLF001 — same rule
        if not reachable:
            # KG unreachable: NEVER falsely invalidate. The lazy path makes the same choice.
            stats["unknown"] += 1
            continue
        missing = [n for n in nids if n not in present]
        ratio = len(missing) / max(1, len(nids))
        if ratio > freshness.FRESH_MAX_MISSING:
            stats["stale"] += 1
            print(f"    stale  {r.get('handle')} v{r.get('version')}  "
                  f"{len(missing)}/{len(nids)} missing ({ratio:.0%})"
                  + ("" if apply else "   [dry run]"))
            if apply:
                try:
                    freshness.mark_stale(r.get("handle"), int(r.get("version") or 1))
                except Exception as e:                                # noqa: BLE001
                    print(f"    ! mark_stale failed: {type(e).__name__}: {e}")
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write the stale flag (default: dry run)")
    ap.add_argument("--workspace", default=None, help="only this workspace slug")
    args = ap.parse_args()

    wss = _workspaces(args.workspace)
    if not wss:
        print("no workspaces found")
        return 1
    print("=" * 72)
    print(f"case-file staleness sweep — {'APPLYING' if args.apply else 'DRY RUN'}")
    print("=" * 72)
    total = {"scanned": 0, "stale": 0, "already_stale": 0, "unknown": 0, "skipped_no_ids": 0}
    for slug, db, kg in wss:
        print(f"\n  workspace {slug}  (db={db}, kg={kg})")
        st = sweep(db, kg, apply=args.apply)
        for k, v in st.items():
            total[k] += v
        print(f"    scanned={st['scanned']} stale={st['stale']} already_stale={st['already_stale']} "
              f"unknown={st['unknown']} no_ids={st['skipped_no_ids']}")
    print("\n" + "=" * 72)
    print(f"TOTAL  scanned={total['scanned']}  newly stale={total['stale']}  "
          f"already stale={total['already_stale']}  unknown(KG down)={total['unknown']}  "
          f"no cited ids={total['skipped_no_ids']}")
    if not args.apply and total["stale"]:
        print("\n(dry run — re-run with --apply to write)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
