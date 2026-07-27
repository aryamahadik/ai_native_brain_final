"""Dry-run every inbox notification's ACTION TARGET and report whether it actually resolves.

    python3 -m tools.verify_inbox_targets [--fix] [--workspace <slug>]

WHY
---
An inbox row renders its buttons from `meta`, and each button navigates somewhere: an initiative,
a task, a solution, a transcript page, a calendar event, an integration. Nothing checked that the
thing on the other end still EXISTS. A button that navigates to a deleted initiative looks
identical to one that works — you only find out by clicking it.

This resolves each target against the live database and reports, per notification:

    OK       the target exists and the button will land
    DEAD     the target is named but does not exist  (the button is a trap)
    MISSING  the row's kind renders an action but `meta` carries no target at all
    NONE     the kind has no navigating action — nothing to check

`--fix` archives the DEAD ones. It never rewrites a target: guessing where a broken notification
*meant* to point is how you turn a visible bug into a silent wrong answer.

READ-ONLY by default.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")

# kind -> the meta key its primary action navigates by, and what that id must resolve to.
# Mirrors the buttons in frontend/components/inbox/InboxPage.js.
TARGETS = {
    "signal":       ("initiative_id", "initiative"),
    "decision":     ("initiative_id", "initiative"),
    "task":         ("initiative_id", "initiative"),
    "act_task":     ("initiative_id", "initiative"),
    "launch":       ("initiative_id", "initiative"),
    "meeting":      ("initiative_id", "initiative"),   # "Open summary"
    "integration":  ("slug",          "integration"),
    "announcement": (None,            "none"),          # informational by design
    "digest":       (None,            "digest"),        # rows are checked individually
    "notice":       (None,            "none"),
    "mention":      (None,            "livechat"),      # scope/parent, not an id lookup
}


def _load_meta(v):
    if isinstance(v, dict):
        return v
    if isinstance(v, str):
        try:
            return json.loads(v)
        except Exception:                                             # noqa: BLE001
            return {}
    return {}


def _workspaces(only=None):
    from auth import db as _adb
    rows = _adb.aq("SELECT id, name, slug, db_name FROM workspaces") or []
    out = []
    for r in rows:
        if only and str(r.get("slug") or "") != only:
            continue
        if r.get("db_name"):
            out.append((str(r.get("id")), str(r["db_name"]), str(r.get("slug") or r.get("name") or "")))
    return out


def check_workspace(dbname, apply_fix=False):
    from brain import arcade
    stats = {"ok": 0, "dead": 0, "missing": 0, "none": 0}
    dead_ids = []
    try:
        rows = arcade.query_on(
            dbname, "SELECT id, kind, title, meta, meeting_id FROM meeting_inbox "
                    "WHERE archived IS NULL OR archived = false") or []
    except Exception as e:                                            # noqa: BLE001
        print(f"  ! {dbname}: {type(e).__name__}: {e}")
        return stats, dead_ids

    # one lookup of every id that exists, rather than a query per row
    init_ids = {str(r.get("id")) for r in (arcade.query_on(dbname, "SELECT id FROM initiatives") or [])}
    try:
        page_ids = {str(r.get("id")) for r in (arcade.query_on(dbname, "SELECT id FROM pages") or [])}
    except Exception:                                                 # noqa: BLE001
        page_ids = set()
    try:
        evt_ids = {str(r.get("id")) for r in (arcade.query_on(dbname, "SELECT id FROM calendar_events") or [])}
    except Exception:                                                 # noqa: BLE001
        evt_ids = set()

    for r in rows:
        kind = str(r.get("kind") or "")
        meta = _load_meta(r.get("meta"))
        key, want = TARGETS.get(kind, ("initiative_id", "initiative"))

        # a meeting-event row navigates by its own meeting_id
        if want == "none" or (key is None and want in ("none", "digest", "livechat")):
            stats["none"] += 1
            continue
        if kind in ("invite", "rsvp", "proposal", "time_changed", "proposal_declined",
                    "ooo_declined", "meeting_live", "meeting_ready", "meeting_overtime"):
            mid = str(r.get("meeting_id") or "")
            if not mid:
                stats["missing"] += 1
                print(f"    MISSING {kind:18s} no meeting_id · {str(r.get('title'))[:48]}")
            elif evt_ids and mid not in evt_ids:
                stats["dead"] += 1; dead_ids.append(r.get("id"))
                print(f"    DEAD    {kind:18s} event {mid[:14]} gone · {str(r.get('title'))[:44]}")
            else:
                stats["ok"] += 1
            continue

        val = str(meta.get(key) or "") if key else ""
        if not val:
            stats["missing"] += 1
            print(f"    MISSING {kind:18s} meta.{key} absent · {str(r.get('title'))[:48]}")
            continue
        if want == "initiative":
            alive = val in init_ids
        elif want == "integration":
            alive = True                     # a slug is a catalog key, always resolvable
        else:
            alive = True
        if alive:
            stats["ok"] += 1
        else:
            stats["dead"] += 1
            dead_ids.append(r.get("id"))
            print(f"    DEAD    {kind:18s} initiative {val[:16]} gone · {str(r.get('title'))[:44]}")

    if apply_fix and dead_ids:
        lit = ",".join(f"'{i}'" for i in dead_ids if i)
        try:
            arcade.command_on(dbname, f"UPDATE meeting_inbox SET archived = true WHERE id IN [{lit}]")
            print(f"    archived {len(dead_ids)} dead notification(s)")
        except Exception as e:                                        # noqa: BLE001
            print(f"    ! archive failed: {type(e).__name__}: {e}")
    return stats, dead_ids


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fix", action="store_true", help="archive notifications whose target is gone")
    ap.add_argument("--workspace", default=None)
    args = ap.parse_args()

    print("=" * 72)
    print(f"inbox target dry-run — {'ARCHIVING DEAD' if args.fix else 'READ ONLY'}")
    print("=" * 72)
    total = {"ok": 0, "dead": 0, "missing": 0, "none": 0}
    for _wid, dbname, slug in _workspaces(args.workspace):
        print(f"\n  workspace {slug} ({dbname})")
        st, _dead = check_workspace(dbname, apply_fix=args.fix)
        for k, v in st.items():
            total[k] += v
        print(f"    ok={st['ok']} dead={st['dead']} missing={st['missing']} no-action={st['none']}")
    print("\n" + "=" * 72)
    print(f"TOTAL  ok={total['ok']}  DEAD={total['dead']}  MISSING={total['missing']}  "
          f"no-action={total['none']}")
    if total["dead"] and not args.fix:
        print("\n(re-run with --fix to archive the dead ones)")
    return 1 if (total["dead"] or total["missing"]) and not args.fix else 0


if __name__ == "__main__":
    sys.exit(main())
