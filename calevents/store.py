"""calevents.store — ArcadeDB CRUD for per-workspace Calendar events.

A calendar event = {title, starts_at, ends_at, all_day, color, location, description, guests,
notifications, busy, visibility, recurrence, meet_link}. Stored per workspace (auth.context
contextvar → active DB, else global `atmos`). No index (calendars are small → scan+sort).

ArcadeDB gotchas honored (same as products/store, admin/audit):
  · column names avoid reserved words → `starts_at`/`ends_at` (NOT `start`/`end`), `recurrence`
    (NOT `repeat`); `title`/`location`/`description`/`color`/`busy`/`visibility` are safe.
  · UPDATE … SET uses NEUTRAL param names (`:p_title` etc.) — a placeholder literally named
    `:name`/`:desc` misparses / collides with the DESC keyword.
  · list-of-objects (guests/notifications) persist natively via SET (verified in the codebase).
  · create = INSERT … CONTENT :doc; update = UPDATE … SET; delete = DELETE … WHERE.
"""
import os
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

from brain import arcade          # pooled, keep-alive, retrying ArcadeDB client (see _arcade below)
from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_TYPE = "calendar_events"
_RECUR = ("none", "daily", "weekly", "monthly", "yearly")
_VIS = ("default", "public", "private")
_CAP = 2000  # safety cap on a workspace's events returned (a personal calendar is small)


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _active_user():
    try:
        return (_ws_context.active_user() if _ws_context else None) or {}
    except Exception:
        return {}


def _organizer_fields():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    return {"id": u.get("id") or u.get("user_id") or "", "name": name or (email.split("@")[0] if email else "Someone"),
            "email": email, "avatar": u.get("avatar") or ""}


def _current_uid():
    u = _active_user() or {}
    return str(u.get("id") or u.get("user_id") or "")


def _is_super_admin():
    """A platform super-admin (data god-mode) may read/manage any event — mirrors iam.core precedence."""
    try:
        from iam.core import is_platform_admin
        return is_platform_admin(_active_user() or {})
    except Exception:
        return False


def _event_uids(ev):
    """The user-ids granted access to an event: the organizer + every guest that is a workspace member."""
    org = ev.get("organizer") if isinstance(ev.get("organizer"), dict) else {}
    uids = {str(org.get("id") or "")}
    for g in (ev.get("guests") or []):
        if isinstance(g, dict) and g.get("user_id"):
            uids.add(str(g.get("user_id")))
    uids.discard("")
    return uids


def _can_see(ev):
    """Read gate: a PRIVATE event is visible only to its organizer + invited guests; default/public events
    are visible to the whole workspace (workspace isolation already scopes them). Fail OPEN only when the
    caller is unidentified (auth off / single-user dev), matching pages/store._can_see."""
    vis = ev.get("visibility") if ev.get("visibility") in _VIS else "default"
    if vis != "private":
        return True
    uid = _current_uid()
    if not uid:
        return os.environ.get("ATMOS_ENV", "").lower() not in ("production", "prod")
    if _is_super_admin():
        return True
    return uid in _event_uids(ev)


def _can_manage(ev):
    """Write gate (update/delete): only the ORGANIZER (or a platform super-admin) may change or delete an
    event. Fail OPEN only when the caller is unidentified (auth off / single-user dev / an internal automated
    flow with no request context), matching pages/store._is_owner. Act task→calendar mirror events
    (`from_task` set) are system-owned and edited only by the Act sync → allowed so re-assign mirroring works;
    they carry no confidential content (auto-synced busy blocks) and are read-only in the UI."""
    uid = _current_uid()
    if not uid:
        return True
    if _is_super_admin():
        return True
    if (ev.get("from_task") or "").strip():
        return True
    org = ev.get("organizer") if isinstance(ev.get("organizer"), dict) else {}
    return bool(org.get("id")) and str(org.get("id")) == uid


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _arcade(sql, params, target, kind="query"):
    """One DB round-trip, through brain.arcade's POOLED keep-alive client.

    This used to be a bare `httpx.post(...)`, which opens a NEW TCP connection + HTTP Basic auth
    handshake for EVERY query and throws it away. brain/arcade.py's own header already documents that
    trap ("the old per-call httpx.post opened and tore down a TCP connection on EVERY call (~50ms
    wasted/call)") — that module was fixed long ago; this copy never was. MEASURED, same query/same DB,
    bare vs pooled: 1 thread 48ms → 2ms, 8 threads 869ms → 34ms, 32 threads 4036ms → 59ms (69x). The
    handshakes pile up under concurrency, which is why a page-load burst of API calls crawled while each
    endpoint was fast on its own.
    Drop-in: `_post` returns `j.get("result", [])` — byte-identical to the old `r.json().get(...)` — and
    every caller here catches bare Exception, so ArcadeError vs HTTPStatusError changes nothing. Also
    inherits the transient-conflict retry for free."""
    return (arcade.command_on(target, sql, params) if kind == "command"
            else arcade.query_on(target, sql, params))


_ready = set()
_lock = threading.Lock()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[calevents] ensure_schema failed:", e)
    return target


# ── normalizers ─────────────────────────────────────────────────────────────────
def _clean_recur(v):
    return v if v in _RECUR else "none"


def _clean_vis(v):
    return v if v in _VIS else "default"


def _norm_guests(raw):
    """Guests are WORKSPACE MEMBERS — each keeps its `user_id` (the access-control key for meetings). An
    email/name-only guest still works (legacy / external), it just has no user_id."""
    out = []
    if isinstance(raw, list):
        for g in raw[:100]:
            if isinstance(g, dict):
                uid = str(g.get("user_id") or "").strip()[:80]
                email = (g.get("email") or "").strip()[:200]
                name = (g.get("name") or "").strip()[:160]
                avatar = str(g.get("avatar") or "").strip()[:16]   # keep the member's chosen avatar id if the picker sent it
                role = g.get("role") if g.get("role") in ("required", "guest") else "guest"
                if uid or email or name:
                    out.append({"user_id": uid, "email": email, "name": name, "role": role, "avatar": avatar})
            elif isinstance(g, str) and g.strip():
                out.append({"user_id": "", "email": g.strip()[:200], "name": "", "role": "guest"})
    return out


def _norm_attachments(raw):
    """Files attached while scheduling. Only the storage RECEIPT is kept here ({id,name,mime,size_bytes});
    the bytes live in the storage service (one blob store, not two). `id` is a storage_item id — the
    event-scoped download route resolves it and gates on the event's audience, so every attendee (not just
    the uploader) can open it."""
    out = []
    if isinstance(raw, list):
        for a in raw[:20]:
            if not isinstance(a, dict):
                continue
            aid = str(a.get("id") or "").strip()[:80]
            name = (a.get("name") or "").strip()[:200]
            if not aid or not name:
                continue
            try:
                size = max(0, int(a.get("size_bytes") or 0))
            except Exception:
                size = 0
            out.append({"id": aid, "name": name, "mime": (a.get("mime") or "").strip()[:120],
                        "size_bytes": size, "source": "storage"})
    return out


def _norm_notifications(raw):
    out = []
    if isinstance(raw, list):
        for n in raw[:10]:
            if not isinstance(n, dict):
                continue
            method = n.get("method") if n.get("method") in ("notification", "email") else "notification"
            try:
                minutes = max(0, min(40320, int(n.get("minutes", 30))))  # ≤ 4 weeks
            except Exception:
                minutes = 30
            out.append({"method": method, "minutes": minutes})
    return out


def _shape(r):
    return {
        "id": r.get("id"),
        "title": r.get("title") or "",
        "start": r.get("starts_at"),     # ISO; date-only string when all_day
        "end": r.get("ends_at"),
        "all_day": bool(r.get("all_day")),
        "color": r.get("color") or "#1a73e8",
        "location": r.get("location") or "",
        "description": r.get("description") or "",
        "guests": r.get("guests") if isinstance(r.get("guests"), list) else [],
        # legacy rows predate attachments (schemaless doc type → no migration); default to []
        "attachments": r.get("attachments") if isinstance(r.get("attachments"), list) else [],
        "notifications": r.get("notifications") if isinstance(r.get("notifications"), list) else [],
        "busy": r.get("busy") if isinstance(r.get("busy"), bool) else True,
        "out_of_office": bool(r.get("out_of_office")),
        "visibility": r.get("visibility") or "default",
        "recurrence": r.get("recurrence") or "none",
        "meet_link": r.get("meet_link") or "",
        # ── meeting fields (LiveKit video meeting layered on the event) ──
        "is_meeting": bool(r.get("is_meeting")),
        "from_task": r.get("from_task") or "",       # Act task→calendar mirror loop-guard (read-only event)
        "organizer": r.get("organizer") if isinstance(r.get("organizer"), dict) else {},
        "initiative_id": r.get("initiative_id") or "",
        "initiative_name": r.get("initiative_name") or "",
        "meeting_state": r.get("meeting_state") or "scheduled",
        "rsvps": r.get("rsvps") if isinstance(r.get("rsvps"), dict) else {},
        "proposals": r.get("proposals") if isinstance(r.get("proposals"), list) else [],   # attendee "propose a new time"
        "transcript_ref": r.get("transcript_ref") if isinstance(r.get("transcript_ref"), dict) else {},
        "started_at": r.get("started_at"),
        "ended_at": r.get("ended_at"),
        # why a meeting ended: '' (normal end) or 'not_started' (auto-closed — the organizer never started it
        # within the window). 'overtime_notified' = a live meeting was nudged that its scheduled time is up.
        "ended_reason": r.get("ended_reason") or "",
        "overtime_notified": bool(r.get("overtime_notified")),
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


def _fresh_people(events):
    """Resolve the organizer + every guest's avatar to the CURRENT `users.avatar` at READ time, so a
    calendar event never shows the face someone had when the event was created (auth/avatars.py).
    The organizer is a nested `{id,...}` person; guests are a flat list keyed on `user_id`. Batched
    (one lookup per shape), best-effort — never raises, unresolvable ids keep their snapshot."""
    rows = events if isinstance(events, (list, tuple)) else [events]
    try:
        from auth import avatars as _av
        _av.refresh_people(rows, keys=("organizer",))
        guests = [g for ev in rows if isinstance(ev, dict)
                  for g in (ev.get("guests") or []) if isinstance(g, dict)]
        _av.refresh_flat(guests, "user_id", "avatar", name_key="name")
    except Exception:                                                # noqa: BLE001
        pass
    return events


def _meet_code():
    a = uuid.uuid4().hex
    return f"https://meet.google.com/{a[:3]}-{a[3:7]}-{a[7:10]}"


# ── CRUD ────────────────────────────────────────────────────────────────────────
# Act mirrors an ASSIGNED task's scheduled window onto the assignee's calendar as a busy block
# (`act/calendar_sync.mirror_task_event`, marked `from_task`). Those blocks are HIDDEN from the
# calendar by default (2026-07-26, on request: a task's schedule is Act's business, not the
# calendar's). This is a READ filter, not a delete — the rows and the `from_task` link stay intact,
# so flipping `CALENDAR_SHOW_TASK_EVENTS=1` brings them straight back with nothing lost.
#
# SAFE because the availability/overlap engine does NOT read them: `calendar_sync.
# _person_calendar_intervals` explicitly SKIPS `from_task` events and surfaces the same commitments
# from the TASK model instead ("never doubled"). So who-is-double-booked keeps working unchanged.
CALENDAR_SHOW_TASK_EVENTS = os.environ.get("CALENDAR_SHOW_TASK_EVENTS", "0") not in ("0", "false", "")


def list_events(target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} ORDER BY starts_at ASC LIMIT {_CAP}", None, target)
        # SECURITY: drop PRIVATE events the caller doesn't organize / isn't invited to (per-user layer on
        # top of the per-workspace DB isolation). Shape first so guests/organizer are normalized for _can_see.
        out = [ev for ev in (_shape(r) for r in rows) if _can_see(ev)]
        if not CALENDAR_SHOW_TASK_EVENTS:
            out = [ev for ev in out if not (ev.get("from_task") or "").strip()]
        return _fresh_people(out)
    except Exception as e:
        print("[calevents] list failed:", e)
        return []


def get_event(eid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": eid}, target)
        return _fresh_people(_shape(rows[0])) if rows else None
    except Exception as e:
        print("[calevents] get failed:", e)
        return None


def _payload(data, want_meet):
    return {
        "title": (data.get("title") or "").strip()[:300],
        "starts_at": (data.get("start") or "").strip()[:40],
        "ends_at": (data.get("end") or "").strip()[:40],
        "all_day": bool(data.get("all_day")),
        "color": (data.get("color") or "#1a73e8").strip()[:16] or "#1a73e8",
        "location": (data.get("location") or "").strip()[:400],
        "description": (data.get("description") or "").strip()[:6000],
        "guests": _norm_guests(data.get("guests")),
        "attachments": _norm_attachments(data.get("attachments")),
        "notifications": _norm_notifications(data.get("notifications")),
        "busy": data.get("busy") if isinstance(data.get("busy"), bool) else True,
        "out_of_office": bool(data.get("out_of_office")),
        "visibility": _clean_vis(data.get("visibility")),
        "recurrence": _clean_recur(data.get("recurrence")),
        "meet_link": (data.get("meet_link") or "").strip()[:200] or (_meet_code() if want_meet else ""),
        "is_meeting": bool(data.get("is_meeting")),
        "initiative_id": (data.get("initiative_id") or "").strip()[:80],
        "initiative_name": (data.get("initiative_name") or "").strip()[:200],
        # loop-guard: set ONLY by the Act task→calendar mirror (act.calendar_sync). Non-empty ⇒ this event
        # is OWNED by an Act task → read-only in the calendar UI, never edited back into the task.
        "from_task": (data.get("from_task") or "").strip()[:80],
    }


def create_event(data, target=None):
    target = ensure_schema(target)
    now = _now()
    want_meet = bool(data.get("meet"))
    doc = {
        "id": data.get("id") or f"ev_{uuid.uuid4().hex[:12]}",
        "workspace_id": _active_workspace_id(),
        **_payload(data, want_meet),
        # meeting lifecycle: organizer = the creating member; scheduled until someone starts it
        "organizer": _organizer_fields(),
        "meeting_state": "scheduled",
        "rsvps": {},
        "notified": False,
        "created_at": now,
        "updated_at": now,
    }
    if not doc["title"]:
        doc["title"] = "(no title)"
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc)


def update_event(eid, data, target=None):
    target = ensure_schema(target)
    existing = get_event(eid, target)
    if not existing:
        return None
    if not _can_manage(existing):     # SECURITY: only the organizer (or super-admin) may edit an event
        return None
    # keep an existing meet link unless explicitly toggled (meet flag) or replaced
    want_meet = bool(data.get("meet")) or bool(existing.get("meet_link"))
    if data.get("meet") is False:
        want_meet = False
    # _payload rewrites EVERY column, so a caller that sends a partial payload (drag-reschedule, the Act
    # task→calendar mirror, proposal-accept …) would silently WIPE attachments. Carry the stored list
    # forward whenever the caller didn't speak about attachments at all; an explicit [] still clears them.
    data = {**data, "meet_link": data.get("meet_link", existing.get("meet_link"))}
    if "attachments" not in data:
        data["attachments"] = existing.get("attachments") or []
    p = _payload(data, want_meet)
    if not p["title"]:
        p["title"] = existing.get("title") or "(no title)"
    params = {
        "p_title": p["title"], "p_start": p["starts_at"], "p_end": p["ends_at"],
        "p_allday": p["all_day"], "p_color": p["color"], "p_loc": p["location"],
        "p_descr": p["description"], "p_guests": p["guests"], "p_notif": p["notifications"],
        "p_atts": p["attachments"],
        "p_busy": p["busy"], "p_vis": p["visibility"], "p_recur": p["recurrence"],
        "p_meet": p["meet_link"] if want_meet else "", "p_ismtg": p["is_meeting"],
        "p_ooo": p["out_of_office"],
        "p_initid": p["initiative_id"], "p_initnm": p["initiative_name"], "p_up": _now(), "id": eid,
    }
    # a RESCHEDULE re-arms the lifecycle announcements (the scheduler skips events already marked): a
    # changed START re-arms the "meeting ready" notice; a changed START or END re-arms the "scheduled time
    # is up" overtime nudge (so a moved meeting nudges again at its NEW end).
    set_renotify = ""
    if p["starts_at"] != (existing.get("start") or ""):
        set_renotify += ", notified=false"
    if p["starts_at"] != (existing.get("start") or "") or p["ends_at"] != (existing.get("end") or ""):
        set_renotify += ", overtime_notified=false"
    try:
        _arcade(
            f"UPDATE {_TYPE} SET title=:p_title, starts_at=:p_start, ends_at=:p_end, all_day=:p_allday, "
            f"color=:p_color, location=:p_loc, description=:p_descr, guests=:p_guests, "
            f"attachments=:p_atts, "
            f"notifications=:p_notif, busy=:p_busy, out_of_office=:p_ooo, visibility=:p_vis, recurrence=:p_recur, "
            f"meet_link=:p_meet, is_meeting=:p_ismtg, initiative_id=:p_initid, initiative_name=:p_initnm, "
            f"updated_at=:p_up{set_renotify} WHERE id=:id",
            params, target, kind="command",
        )
    except Exception as e:
        print("[calevents] update failed:", e)
        return existing
    return get_event(eid, target)


def add_guests(eid, guests, target=None):
    """Append workspace members to an event's guest list, touching NOTHING else.

    DELIBERATELY NOT `update_event`. That function rebuilds the row from `_payload`, which rewrites
    EVERY column — its own comment records that a partial payload silently wiped attachments, and it
    also re-arms `notified`/`overtime_notified` when the times look changed. Adding somebody to a
    meeting that is already running is not a reschedule and must not behave like one: no reminder
    should re-fire, no attachment should vanish, and the meeting's lifecycle state is none of this
    call's business. So this writes one column.

    Returns `(event, added_user_ids)`, or `(None, [])` when the event is missing or the caller is not
    allowed to manage it — the same authority `update_event` enforces, so an invite cannot become a
    back door into an event the caller could not otherwise edit.
    """
    target = ensure_schema(target)
    existing = get_event(eid, target)
    if not existing:
        return None, []
    if not _can_manage(existing):     # SECURITY: same gate as update_event — no back door
        return None, []

    merged = _norm_guests(existing.get("guests"))
    # Identity is the user_id where there is one, the lowercased email otherwise — the same fallback
    # `_norm_guests` documents, so a member added twice (or already invited when scheduled) is one row.
    seen = {(g.get("user_id") or (g.get("email") or "").lower()) for g in merged}
    seen.discard("")
    added = []
    for g in _norm_guests(guests):
        key = g.get("user_id") or (g.get("email") or "").lower()
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(g)
        if g.get("user_id"):
            added.append(g["user_id"])
    if not added:
        return existing, []            # nothing new — not an error, just a no-op

    # Re-normalise the MERGED list so the 100 cap and field truncation apply to the total, not to
    # each half. Neutral param names per the reserved-word trap (§0z/§0ab).
    try:
        _arcade(f"UPDATE {_TYPE} SET guests=:p_guests, updated_at=:p_up WHERE id=:id",
                {"p_guests": _norm_guests(merged), "p_up": _now(), "id": eid}, target, kind="command")
    except Exception as e:                                        # noqa: BLE001
        print("[calevents] add_guests failed:", e)
        return existing, []
    return get_event(eid, target), added


def delete_event(eid, target=None):
    target = ensure_schema(target)
    existing = get_event(eid, target)
    if existing and not _can_manage(existing):   # SECURITY: only the organizer (or super-admin) may delete
        return False
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:id", {"id": eid}, target, kind="command")
        return True
    except Exception as e:
        print("[calevents] delete failed:", e)
        return False
