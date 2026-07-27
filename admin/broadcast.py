"""admin/broadcast.py — deliver a PLATFORM announcement into every user's workspace inbox.

WHY THIS EXISTS
---------------
`admin/store.create_announcement` wrote a row into the GLOBAL `atmos_auth.announcements` table and
stopped there. Nothing read it, so an announcement composed in the admin portal reached exactly
nobody. This is the delivery half.

THE ISOLATION RULE THIS OBEYS
-----------------------------
The inbox (`meeting_inbox`) is a PER-WORKSPACE doc type, resolved through the `auth.context`
contextvar like every other workspace-scoped read/write. A broadcast therefore cannot be one write;
it is one write per (workspace, member), each into THAT workspace's own database via an explicit
`target=`. Nothing here reads workspace CONTENT — it enumerates memberships from the global auth DB
and writes a notification carrying only the admin's own text. There is no path by which one
tenant's data can reach another.

WHAT IS DELIBERATELY NOT DONE
-----------------------------
* No email, no push — this is the in-app inbox only.
* The announcement BODY is stored and rendered as plain text. It is authored by a platform admin,
  but it is still rendered inside every tenant's UI, so it is never treated as markup.
* No "announce to one workspace" mode. The admin surface is platform-wide; a per-workspace message
  belongs to that workspace's own tooling, not to a global console.

Runs on a daemon thread: a platform with many workspaces would otherwise hold the admin's HTTP
request open for the whole fan-out.
"""
from __future__ import annotations

import os
import threading

# The inbox kind. `announcement` has its own template + hero in the inbox UI.
KIND = "announcement"
# The name every user sees on a platform announcement. Deliberately the product, not a person.
PLATFORM_SENDER = os.environ.get("PLATFORM_SENDER_NAME", "Vernais · Atmosphor")
# Bounds — a runaway fan-out is the one way this could hurt a live platform.
MAX_WORKSPACES = 2000
MAX_MEMBERS_PER_WS = 2000


def _rows():
    """[(workspace_id, db_name, name)] for every workspace. Global auth DB, no tenant content."""
    from auth import db as _adb
    rows = _adb.aq("SELECT id, name, db_name FROM workspaces") or []
    return [(str(r.get("id")), str(r.get("db_name") or ""), str(r.get("name") or ""))
            for r in rows if r.get("id") and r.get("db_name")][:MAX_WORKSPACES]


def deliver(announcement_id, *, title, body, level="info", actor=None):
    """Write ONE inbox notification per member, per workspace. Returns {workspaces, delivered}.

    Idempotent per (user, announcement): `notify` dedupes on `dedup_key`, so re-running a delivery —
    or an admin double-submitting — cannot post the same announcement twice to the same person.
    Never raises: a broadcast failing must not fail the admin's request or abort the remaining
    workspaces, so every workspace is attempted independently.
    """
    from auth import store as astore
    from meetings import store as mstore

    aid = str(announcement_id or "").strip()
    if not aid or not str(title or "").strip():
        return {"workspaces": 0, "delivered": 0}

    lvl = str(level or "info").strip().lower()
    if lvl not in ("info", "warn", "critical"):
        lvl = "info"
    # THE SENDER IS THE PLATFORM, NOT THE ADMIN WHO TYPED IT.
    #
    # Passing the acting admin through made every user's inbox read "Platform Admin" — the operator's
    # own display name, shown to every tenant on the platform. That is wrong twice: a platform
    # announcement speaks for Vernais, not for an individual; and it leaks which staff member sent
    # it to every customer, which is an operator-identity disclosure nobody asked for. WHO acted is
    # already recorded where it belongs — the admin audit log (`platform.announcement`).
    who = {"id": "", "name": PLATFORM_SENDER, "platform": True}

    ws, sent = 0, 0
    for wid, dbname, wname in _rows():
        ws += 1
        try:
            members = astore.list_members_with_users(wid) or []
        except Exception as e:                                        # noqa: BLE001
            print(f"[broadcast] members({wid}) failed: {type(e).__name__}: {e}")
            continue
        for mu in members[:MAX_MEMBERS_PER_WS]:
            uid = ((mu or {}).get("user") or {}).get("id")
            if not uid:
                continue
            try:
                mstore.notify(
                    str(uid), KIND,
                    title=str(title)[:200],
                    body=str(body or "")[:2000],
                    workspace_id=wid,
                    # THE IDEMPOTENCY KEY. Without it a redelivery would stack duplicates in every
                    # inbox on the platform — the largest blast radius of any write in this file.
                    dedup_key=f"announcement:{aid}",
                    target=dbname,          # explicit per-tenant DB; never the caller's context
                    actor=who,
                    meta={"announcement_id": aid, "level": lvl,
                          "workspace_name": wname, "platform": True},
                )
                sent += 1
            except Exception as e:                                    # noqa: BLE001
                print(f"[broadcast] notify({uid}@{wid}) failed: {type(e).__name__}: {e}")
    print(f"[broadcast] announcement {aid}: {sent} notification(s) across {ws} workspace(s)",
          flush=True)
    return {"workspaces": ws, "delivered": sent}


def deliver_async(announcement_id, *, title, body, level="info", actor=None):
    """Fan out off-request. The admin gets an immediate response; delivery continues behind it."""
    def _run():
        try:
            deliver(announcement_id, title=title, body=body, level=level, actor=actor)
        except Exception as e:                                        # noqa: BLE001
            print(f"[broadcast] delivery failed: {type(e).__name__}: {e}")
    threading.Thread(target=_run, name=f"announce-{announcement_id}", daemon=True).start()


def retract(announcement_id, *, target_all=True):
    """Remove an announcement's notifications everywhere (used when an admin deactivates/deletes it).

    An announcement that has been taken down should not keep sitting in inboxes — a retracted
    platform message is worse than one never sent. Never raises.
    """
    from brain import arcade
    aid = str(announcement_id or "").strip()
    if not aid:
        return {"removed": 0}
    removed = 0
    for _wid, dbname, _n in _rows():
        try:
            arcade.command_on(dbname,
                              "DELETE FROM meeting_inbox WHERE dedup_key = :dk",
                              {"dk": f"announcement:{aid}"})
            removed += 1
        except Exception as e:                                        # noqa: BLE001
            print(f"[broadcast] retract({dbname}) failed: {type(e).__name__}: {e}")
    return {"removed": removed}
