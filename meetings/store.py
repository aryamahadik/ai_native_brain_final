"""meetings.store — meeting state + RSVPs + audience on the calendar_events doc, plus an inbox
(notifications) doc type and transcript routing helpers. Per-workspace via auth.context (same pattern as
calevents/store, products/store). No indexes (small per workspace → scan+sort).

The meeting IS a calendar event; meeting-specific fields are additive columns on `calendar_events`:
  meeting_state (scheduled|live|ended) · rsvps {user_id: accepted|declined|pending} · audience [user_id]
  · notified (bool, for the scheduler) · transcript_ref {kind, target_id} · organizer {id,name}
Inbox notifications live in `meeting_inbox`.
"""
import os
import time
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone, timedelta

import httpx

from brain import arcade   # pooled, keep-alive, retrying ArcadeDB client (see _arcade)
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

# how early (and how late) a scheduled meeting is announced as "ready to start" in the inbox
MEETING_READY_LEAD_MIN = int(os.environ.get("MEETING_READY_LEAD_MIN", "5"))
MEETING_READY_GRACE_MIN = int(os.environ.get("MEETING_READY_GRACE_MIN", "30"))
MEETING_SCHEDULER = os.environ.get("MEETING_SCHEDULER", "1") == "1"
MEETING_SCHEDULER_INTERVAL = int(os.environ.get("MEETING_SCHEDULER_INTERVAL", "30"))
MEETING_OVERTIME_NOTIFY = os.environ.get("MEETING_OVERTIME_NOTIFY", "1") == "1"   # nudge live meetings past their end
# Auto-close a NEVER-STARTED meeting only once it has DEFINITELY passed in EVERY timezone.
# This margin exists for LEGACY rows. They carry only a naive-local time which is compared here as UTC,
# so a future local meeting can look already-past for users behind UTC — which used to mark it "ended"
# before it even started. A margin >= the largest UTC offset (UTC-12) guarantees it is genuinely over
# for any attendee first. Events written since the timezone fix carry a real instant (`starts_at_utc`,
# preferred by `_ev_start`/`_ev_end`), for which no margin is needed at all — but the two kinds of row
# coexist, so the guard stays until no naive-only events remain.
MEETING_EXPIRE_SAFETY_HOURS = int(os.environ.get("MEETING_EXPIRE_SAFETY_HOURS", "14"))
# How long after its SCHEDULED end a meeting still marked `live` is treated as abandoned (everyone left
# without anyone finalizing / the tab crashed) so the transcript safety-net sweep can close it and file
# what was captured. Deliberately MINUTES, not the 14h expire margin — that margin exists so a
# never-started meeting isn't closed early, and reusing it here would defeat the recovery entirely. The
# gate is on `ends_at` (not `starts_at`) and additionally requires captured captions, so a genuinely
# long-running meeting is never closed by it (it still has live participants writing new captions, and a
# rejoin flips the state back to live).
MEETING_STALE_LIVE_MIN = int(os.environ.get("MEETING_STALE_LIVE_MIN", "20"))
_AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")

try:
    from auth import context as _ws_context
except Exception:   # pragma: no cover
    _ws_context = None

_EVT = "calendar_events"
_INBOX = "meeting_inbox"
_BUFFER = "meeting_transcript_buffer"   # live caption utterances accumulated during a recorded meeting
_STATES = ("scheduled", "live", "ended")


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


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _arcade(sql, params, target, kind="query"):
    """One DB round-trip, through brain.arcade's POOLED keep-alive client.

    This used to be a bare `httpx.post(...)`, which opens a NEW TCP connection + HTTP Basic auth
    handshake for EVERY query and throws it away. brain/arcade.py's own header already documents that
    trap ("the old per-call httpx.post opened and tore down a TCP connection on EVERY call (~50ms
    wasted/call)") — that module was fixed long ago; these per-package copies never were. MEASURED, same
    query/same DB, bare vs pooled: 1 thread 48ms -> 2ms, 8 threads 869ms -> 34ms, 32 threads 4036ms ->
    59ms (69x). The handshakes pile up under concurrency, which is why a page-load burst of API calls
    crawled while each endpoint was fast on its own.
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
            _arcade(f"CREATE DOCUMENT TYPE {_EVT} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_INBOX} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_BUFFER} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[meetings] ensure_schema failed:", e)
    return target


# ── event helpers (raw doc, includes the meeting columns calevents._shape drops) ──
def get_event_raw(eid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_EVT} WHERE id=:id LIMIT 1", {"id": eid}, target)
        return rows[0] if rows else None
    except Exception as e:
        print("[meetings] get_event_raw failed:", e)
        return None


def _guest_user_ids(ev):
    out = []
    for g in (ev.get("guests") or []):
        if isinstance(g, dict) and g.get("user_id"):
            out.append(str(g["user_id"]))
    return out


def meeting_audience(ev):
    """The people who may join + see a meeting's restricted artifacts: organizer + member guests."""
    ids = set(_guest_user_ids(ev))
    org = ev.get("organizer") if isinstance(ev.get("organizer"), dict) else {}
    if org.get("id"):
        ids.add(str(org["id"]))
    return sorted(ids)


def set_meeting_state(eid, state, target=None):
    if state not in _STATES:
        return False
    target = ensure_schema(target)
    try:
        params = {"s": state, "u": _now(), "id": eid}
        extra = ", started_at=:st" if state == "live" else (", ended_at=:et" if state == "ended" else "")
        if state == "live":
            params["st"] = _now()
        elif state == "ended":
            params["et"] = _now()
        _arcade(f"UPDATE {_EVT} SET meeting_state=:s, updated_at=:u{extra} WHERE id=:id",
                params, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] set_meeting_state failed:", e)
        return False


def set_recording(eid, on, target=None):
    """Organizer toggles whether this meeting's transcript is RECORDED + saved. Stored on the event so
    every participant's client can reflect the consent state (the 'Recording' pill)."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_EVT} SET transcript_recording=:r, updated_at=:u WHERE id=:id",
                {"r": bool(on), "u": _now(), "id": eid}, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] set_recording failed:", e)
        return False


# ── transcript capture buffer (live caption utterances; assembled into the transcript on finalize) ──
def append_caption(eid, speaker_id, speaker_name, text, target=None):
    """Append one finalized utterance to the meeting's transcript buffer (one row per utterance, ordered by
    a microsecond seq). Each participant's browser transcribes its OWN speech → real speaker attribution."""
    text = (text or "").strip()
    if not text:
        return False
    target = ensure_schema(target)
    doc = {"id": f"cap_{uuid.uuid4().hex[:12]}", "event_id": eid, "workspace_id": _active_workspace_id(),
           "speaker_id": str(speaker_id or ""), "speaker_name": (speaker_name or "Speaker")[:120],
           "text": text[:2000], "seq": int(time.time() * 1_000_000), "created_at": _now()}
    try:
        _arcade(f"INSERT INTO {_BUFFER} CONTENT :doc", {"doc": doc}, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] append_caption failed:", e)
        return False


def transcript_buffer_count(eid, target=None, after_seq=0):
    """How many caption utterances were captured for a meeting (cheap existence check for finalize).
    `after_seq` counts only utterances captured AFTER an earlier routing watermark — that is what makes a
    SECOND recording window in the same meeting visible to finalize instead of being swallowed by the
    transcript_ref idempotency guard."""
    target = ensure_schema(target)
    try:
        if after_seq:
            rows = _arcade(f"SELECT count(*) as c FROM {_BUFFER} WHERE event_id=:e AND seq>:s",
                           {"e": eid, "s": int(after_seq)}, target)
        else:
            rows = _arcade(f"SELECT count(*) as c FROM {_BUFFER} WHERE event_id=:e", {"e": eid}, target)
        return int(rows[0].get("c")) if rows else 0
    except Exception:
        return 0


def transcript_buffer(eid, target=None, after_seq=0):
    """The ordered list of captured utterances for a meeting → [{speaker_id, speaker_name, text, seq}].
    `after_seq` returns only what a previous routing pass did NOT already file (multi-window meetings)."""
    target = ensure_schema(target)
    try:
        if after_seq:
            rows = _arcade(f"SELECT FROM {_BUFFER} WHERE event_id=:e AND seq>:s ORDER BY seq ASC LIMIT 20000",
                           {"e": eid, "s": int(after_seq)}, target)
        else:
            rows = _arcade(f"SELECT FROM {_BUFFER} WHERE event_id=:e ORDER BY seq ASC LIMIT 20000",
                           {"e": eid}, target)
        return [{"speaker_id": r.get("speaker_id") or "", "speaker_name": r.get("speaker_name") or "Speaker",
                 "text": r.get("text") or "", "seq": r.get("seq")} for r in rows if (r.get("text") or "").strip()]
    except Exception as e:
        print("[meetings] transcript_buffer failed:", e)
        return []


def set_rsvp(eid, user_id, status, target=None):
    if status not in ("accepted", "declined", "maybe", "pending"):
        return None
    target = ensure_schema(target)
    ev = get_event_raw(eid, target)
    if not ev:
        return None
    rsvps = ev.get("rsvps") if isinstance(ev.get("rsvps"), dict) else {}
    rsvps[str(user_id)] = status
    try:
        _arcade(f"UPDATE {_EVT} SET rsvps=:r, updated_at=:u WHERE id=:id",
                {"r": rsvps, "u": _now(), "id": eid}, target, kind="command")
    except Exception as e:
        print("[meetings] set_rsvp failed:", e)
    return rsvps


def add_proposal(eid, by_uid, by_name, start, end, tz="", target=None):
    """An ATTENDEE proposes a new time. Appends a pending proposal to the event's `proposals` list.

    `tz` is the PROPOSER's timezone, and it has to be stored with the proposal: `start`/`end` are
    their local wall clock, so without the zone the organizer's accept would resolve "3pm" on the
    wrong clock — the same ambiguity the event times themselves used to carry."""
    target = ensure_schema(target)
    ev = get_event_raw(eid, target)
    if not ev:
        return None
    props = ev.get("proposals") if isinstance(ev.get("proposals"), list) else []
    for old in props:                       # a guest's NEW proposal supersedes their own prior pending one
        if str(old.get("by")) == str(by_uid) and old.get("status") == "pending":
            old["status"] = "superseded"
    p = {"id": f"pr_{uuid.uuid4().hex[:10]}", "by": str(by_uid), "by_name": (by_name or "A guest")[:120],
         "start": start, "end": end, "tz": str(tz or "")[:64], "status": "pending", "created_at": _now()}
    props.append(p)
    try:
        _arcade(f"UPDATE {_EVT} SET proposals=:p, updated_at=:u WHERE id=:id",
                {"p": props, "u": _now(), "id": eid}, target, kind="command")
    except Exception as e:
        print("[meetings] add_proposal failed:", e)
        return None
    return p


def set_proposal_status(eid, pid, status, target=None):
    """Organizer accepts/declines a proposal. Returns the updated proposal (or None)."""
    if status not in ("accepted", "declined", "pending"):
        return None
    target = ensure_schema(target)
    ev = get_event_raw(eid, target)
    if not ev:
        return None
    props = ev.get("proposals") if isinstance(ev.get("proposals"), list) else []
    found = None
    for p in props:
        if str(p.get("id")) == str(pid):
            p["status"] = status
            found = p
    if not found:
        return None
    try:
        _arcade(f"UPDATE {_EVT} SET proposals=:p, updated_at=:u WHERE id=:id",
                {"p": props, "u": _now(), "id": eid}, target, kind="command")
    except Exception as e:
        print("[meetings] set_proposal_status failed:", e)
        return None
    return found


def mark_notified(eid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_EVT} SET notified=true WHERE id=:id", {"id": eid}, target, kind="command")
    except Exception as e:
        print("[meetings] mark_notified failed:", e)


# ── inbox / notifications ──────────────────────────────────────────────────────
def notify(user_id, kind, *, meeting_id="", title="", body="", workspace_id=None, dedup_key=None, target=None, actor=None, meta=None):
    """Fire-and-forget inbox notification for a single workspace member. Deduped per (user, dedup_key) — or
    (user, meeting, kind) when no dedup_key — so a re-tick doesn't double-post. The scheduler passes a
    start-time-aware dedup_key so a RESCHEDULED meeting re-announces (a new start = a new notification).
    `actor` = {id, name} of the person who triggered it (a guest who RSVP'd, the person who started the
    meeting…) so the inbox can show their avatar; falls back to the meeting organizer at read time."""
    if not user_id:
        return
    target = ensure_schema(target)
    wid = workspace_id if workspace_id is not None else _active_workspace_id()
    dk = dedup_key or (f"{kind}:{meeting_id}" if meeting_id else None)
    try:
        if dk:
            dup = _arcade(f"SELECT count(*) as c FROM {_INBOX} WHERE user_id=:u AND dedup_key=:dk",
                          {"u": str(user_id), "dk": dk}, target)
            if dup and dup[0].get("c"):
                return
        doc = {"id": f"nb_{uuid.uuid4().hex[:12]}", "workspace_id": wid, "user_id": str(user_id),
               "kind": kind, "meeting_id": meeting_id, "dedup_key": dk or "", "title": (title or "")[:300],
               "body": (body or "")[:600], "read": False, "created_at": _now()}
        if isinstance(actor, dict) and (actor.get("id") or actor.get("name")):
            doc["actor"] = {"id": str(actor.get("id") or ""), "name": (actor.get("name") or "")[:120]}
        if isinstance(meta, dict) and meta:
            doc["meta"] = meta
        _arcade(f"INSERT INTO {_INBOX} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[meetings] notify failed:", e)


def list_inbox(user_id, limit=80, target=None, archived=False):
    target = ensure_schema(target)
    try:
        cond = "archived=true" if archived else "(archived IS NULL OR archived=false)"
        rows = _arcade(f"SELECT FROM {_INBOX} WHERE user_id=:u AND {cond} "
                       f"ORDER BY created_at DESC LIMIT {int(limit)}",
                       {"u": str(user_id)}, target)
        return [_inbox_row(r) for r in rows]
    except Exception as e:
        print("[meetings] list_inbox failed:", e)
        return []


def _inbox_row(r):
    meta = r.get("meta") if isinstance(r.get("meta"), dict) else {}
    return {"id": r.get("id"), "kind": r.get("kind"), "meeting_id": r.get("meeting_id"),
            "title": r.get("title") or "", "body": r.get("body") or "",
            "read": bool(r.get("read")), "archived": bool(r.get("archived")),
            "created_at": r.get("created_at"),
            "actor": r.get("actor") if isinstance(r.get("actor"), dict) else None,
            "meta": meta}


def inbox_unread_count(user_id, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT count(*) as c FROM {_INBOX} WHERE user_id=:u "
                       f"AND (read IS NULL OR read=false) AND (archived IS NULL OR archived=false)",
                       {"u": str(user_id)}, target)
        return int(rows[0].get("c")) if rows else 0
    except Exception:
        return 0


def mark_inbox_read(user_id, ids=None, target=None):
    target = ensure_schema(target)
    try:
        if ids:
            capped = list(ids[:200])
            params = {"u": str(user_id)}
            keys = []
            for n, i in enumerate(capped):
                k = f"id{n}"
                params[k] = str(i)
                keys.append(f":{k}")
            inlist = ", ".join(keys)
            _arcade(f"UPDATE {_INBOX} SET read=true WHERE user_id=:u AND id IN [{inlist}]",
                    params, target, kind="command")
        else:
            _arcade(f"UPDATE {_INBOX} SET read=true WHERE user_id=:u", {"u": str(user_id)}, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] mark_inbox_read failed:", e)
        return False


def mark_inbox_unread(user_id, ids, target=None):
    target = ensure_schema(target)
    if not ids:
        return False
    try:
        capped = list(ids[:200])
        params = {"u": str(user_id)}
        keys = []
        for n, i in enumerate(capped):
            k = f"id{n}"
            params[k] = str(i)
            keys.append(f":{k}")
        inlist = ", ".join(keys)
        _arcade(f"UPDATE {_INBOX} SET read=false WHERE user_id=:u AND id IN [{inlist}]",
                params, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] mark_inbox_unread failed:", e)
        return False


def archive_inbox(user_id, ids, target=None):
    target = ensure_schema(target)
    if not ids:
        return False
    try:
        capped = list(ids[:200])
        params = {"u": str(user_id)}
        keys = []
        for n, i in enumerate(capped):
            k = f"id{n}"
            params[k] = str(i)
            keys.append(f":{k}")
        inlist = ", ".join(keys)
        _arcade(f"UPDATE {_INBOX} SET archived=true WHERE user_id=:u AND id IN [{inlist}]",
                params, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] archive_inbox failed:", e)
        return False


def unarchive_inbox(user_id, ids, target=None):
    target = ensure_schema(target)
    if not ids:
        return False
    try:
        capped = list(ids[:200])
        params = {"u": str(user_id)}
        keys = []
        for n, i in enumerate(capped):
            k = f"id{n}"
            params[k] = str(i)
            keys.append(f":{k}")
        inlist = ", ".join(keys)
        _arcade(f"UPDATE {_INBOX} SET archived=false WHERE user_id=:u AND id IN [{inlist}]",
                params, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] unarchive_inbox failed:", e)
        return False


def delete_inbox(user_id, ids, target=None):
    target = ensure_schema(target)
    if not ids:
        return False
    try:
        capped = list(ids[:200])
        params = {"u": str(user_id)}
        keys = []
        for n, i in enumerate(capped):
            k = f"id{n}"
            params[k] = str(i)
            keys.append(f":{k}")
        inlist = ", ".join(keys)
        _arcade(f"DELETE FROM {_INBOX} WHERE user_id=:u AND id IN [{inlist}]",
                params, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] delete_inbox failed:", e)
        return False


# ── transcript routing receipt (the actual content lands in initiatives.files or pages) ──
def record_transcript(eid, kind, target_id, target=None, routed_seq=0, page_id=""):
    """Stamp the meeting with where its transcript went (kind ∈ initiative|page) for the UI + idempotency.
    `routed_seq` is the HIGHEST caption seq this pass filed — a later recording window in the same meeting
    produces higher seqs, so finalize can tell "already routed" apart from "there is new speech to file".

    `page_id` is the TRANSCRIPT PAGE, always, regardless of `kind`. The transcript is written to a page
    even when the meeting is linked to an initiative — but `target_id` then holds the INITIATIVE id, and
    the inbox's "Transcript" button fed that straight to the page opener, which opened nothing. Carrying
    the page id separately is what makes that button land on the actual transcript."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_EVT} SET transcript_ref=:r, updated_at=:u WHERE id=:id",
                {"r": {"kind": kind, "target_id": target_id, "page_id": str(page_id or ""),
                       "at": _now(), "routed_seq": int(routed_seq or 0)}, "u": _now(), "id": eid},
                target, kind="command")
    except Exception as e:
        print("[meetings] record_transcript failed:", e)


def mark_expired(eid, target=None):
    """Auto-close a meeting the organizer NEVER started within its window → ended (reason 'not_started') so
    the calendar shows it done/grey and the 'waiting to start' UI resolves. Idempotent."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_EVT} SET meeting_state='ended', ended_reason='not_started', ended_at=:t, updated_at=:t WHERE id=:id",
                {"t": _now(), "id": eid}, target, kind="command")
        return True
    except Exception as e:
        print("[meetings] mark_expired failed:", e)
        return False


def mark_overtime_notified(eid, target=None):
    """Mark that a LIVE meeting has been nudged 'scheduled time is up' (one-time; re-armed on reschedule)."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_EVT} SET overtime_notified=true, updated_at=:t WHERE id=:id",
                {"t": _now(), "id": eid}, target, kind="command")
    except Exception as e:
        print("[meetings] mark_overtime_notified failed:", e)


# ── scheduler: meetings whose start time is in the announce window and not yet notified ──
def _parse_iso(s):
    """Parse an event start (ISO datetime, possibly with Z / milliseconds, or a date-only string) → an
    aware UTC datetime, or None."""
    if not s:
        return None
    s = str(s).strip()
    try:
        if len(s) == 10:                                  # YYYY-MM-DD (all-day; handled by caller anyway)
            return datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _ev_start(ev):
    """An event's real START instant.

    PREFER `starts_at_utc`. `starts_at` is a NAIVE wall-clock string with no zone on it, and
    `_parse_iso` stamps UTC onto a naive value — so for an organizer in New York this read a 2pm
    meeting as 2pm UTC and every reminder, auto-close and overtime nudge fired hours out. The UTC
    column (calevents.store._instants) is the same moment for everyone; the naive one is the
    fallback for all-day events and for rows written before it existed, where the old behaviour is
    the best available guess and is left exactly as it was."""
    return _parse_iso(ev.get("starts_at_utc")) or _parse_iso(ev.get("starts_at"))


def _ev_end(ev):
    """An event's real END instant — same rule as `_ev_start`, falling back to the start."""
    return (_parse_iso(ev.get("ends_at_utc")) or _parse_iso(ev.get("ends_at"))
            or _ev_start(ev))


def is_stale_live(ev, minutes=None):
    """True when an event still flagged `live` is past its scheduled end by MEETING_STALE_LIVE_MIN — i.e.
    everyone left (or crashed out) and nothing ever closed it. The transcript sweep uses this to recover a
    meeting that ended by attrition, which is the ONLY way a meeting ends when nobody presses End for all."""
    if (ev.get("meeting_state") or "scheduled") != "live":
        return False
    en = _ev_end(ev)
    if not en:
        return False
    grace = MEETING_STALE_LIVE_MIN if minutes is None else int(minutes)
    return datetime.now(timezone.utc) > en + timedelta(minutes=grace)


def due_meeting_notifications(target):
    """For ONE workspace db (`target`): meetings starting within the announce window that haven't been
    notified yet. Returns [{event, audience}] — the scheduler posts the inbox notifications + marks them.
    A 'meeting' = an event flagged is_meeting (or one that carries member guests)."""
    try:
        target = ensure_schema(target)
        rows = _arcade(f"SELECT FROM {_EVT} WHERE (notified IS NULL OR notified=false) LIMIT 2000", None, target)
    except Exception as e:
        print("[meetings] due scan failed:", e)
        return []
    now = datetime.now(timezone.utc)
    lo = now - timedelta(minutes=MEETING_READY_GRACE_MIN)
    hi = now + timedelta(minutes=MEETING_READY_LEAD_MIN)
    out = []
    for ev in rows:
        if not (ev.get("is_meeting") or _guest_user_ids(ev)):
            continue
        if ev.get("all_day"):
            continue
        st = _ev_start(ev)
        if not st or st < lo or st > hi:
            continue
        out.append({"event": ev, "audience": meeting_audience(ev)})
    return out


def _is_single_meeting(ev):
    """A timed, non-recurring video meeting — the only kind we auto-close / nudge (a recurring base event
    has no per-occurrence model, so flipping its state would wrongly kill the whole series)."""
    if not (ev.get("is_meeting") or _guest_user_ids(ev)):
        return False
    if ev.get("all_day"):
        return False
    return (ev.get("recurrence") or "none") == "none"


def due_meeting_lifecycle(target):
    """For ONE workspace db: meetings whose SCHEDULED end has passed. Returns:
      expire   = [eid, …]            — never started + window fully closed → auto-close as ended/not_started
      overtime = [{event, audience}] — LIVE + past its scheduled end + not yet nudged → one-time 'time's up'
    The meeting KEEPS GOING when live (we only nudge); only a never-started meeting is closed."""
    try:
        target = ensure_schema(target)
        rows = _arcade(f"SELECT FROM {_EVT} LIMIT 4000", None, target)
    except Exception as e:
        print("[meetings] lifecycle scan failed:", e)
        return {"expire": [], "overtime": []}
    now = datetime.now(timezone.utc)
    expire, overtime = [], []
    for ev in rows:
        if (ev.get("meeting_state") or "scheduled") == "ended":
            continue
        if not _is_single_meeting(ev):
            continue
        en = _ev_end(ev)
        if not en:
            continue
        if (ev.get("meeting_state") or "scheduled") == "live":
            if MEETING_OVERTIME_NOTIFY and now > en and not ev.get("overtime_notified"):
                overtime.append({"event": ev, "audience": meeting_audience(ev)})
        else:                                   # scheduled / never started → expire ONLY once it has truly
            #                                     passed in every timezone (naive-local-vs-UTC safety margin),
            #                                     so a meeting is NEVER marked "ended" before it starts
            if now > en + timedelta(hours=MEETING_EXPIRE_SAFETY_HOURS):
                expire.append(ev.get("id"))
    return {"expire": expire, "overtime": overtime}


# ── background scheduler: announce meetings "ready to start" into the inbox ──────
def list_all_workspaces():
    """[{id, db_name}] from the global auth DB — so the scheduler can scan every workspace's calendar."""
    try:
        rows = _arcade("SELECT id, db_name FROM workspaces LIMIT 5000", None, _AUTH_DB)
        return [{"id": r.get("id"), "db_name": r.get("db_name")} for r in rows if r.get("db_name")]
    except Exception as e:
        print("[meetings] list_all_workspaces failed:", e)
        return []


_sched_started = False
_sched_lock = threading.Lock()


def _scheduler_tick():
    for ws in list_all_workspaces():
        db, wid = ws["db_name"], ws["id"]
        try:
            due = due_meeting_notifications(db)
        except Exception as e:
            print(f"[meetings] scheduler scan {db} failed:", e)
            continue
        for d in due:
            ev = d["event"]
            eid = ev.get("id")
            title = ev.get("title") or "Meeting"
            dk = f"meeting_ready:{eid}:{ev.get('starts_at')}"   # start-aware → a reschedule re-announces
            for uid in d["audience"]:
                notify(uid, "meeting_ready", meeting_id=eid, dedup_key=dk,
                       title=f"“{title}” is ready to start", body="Tap to join the video call.",
                       workspace_id=wid, target=db)
            mark_notified(eid, target=db)
        # lifecycle: auto-close never-started meetings + nudge live meetings past their scheduled end
        try:
            lc = due_meeting_lifecycle(db)
        except Exception as e:
            print(f"[meetings] lifecycle {db} failed:", e)
            lc = {"expire": [], "overtime": []}
        for eid in lc["expire"]:
            mark_expired(eid, target=db)
        for d in lc["overtime"]:
            ev = d["event"]
            eid = ev.get("id")
            title = ev.get("title") or "Meeting"
            dk = f"overtime:{eid}:{ev.get('ends_at')}"          # end-aware → a reschedule re-arms the nudge
            for uid in d["audience"]:
                notify(uid, "meeting_overtime", meeting_id=eid, dedup_key=dk,
                       title="Scheduled time is up",
                       body=f"“{title}” has reached its scheduled end. Wrap up or keep going.",
                       workspace_id=wid, target=db)
            mark_overtime_notified(eid, target=db)


def _scheduler_loop():
    while True:
        try:
            _scheduler_tick()
        except Exception as e:
            print("[meetings] scheduler tick failed:", e)
        time.sleep(max(10, MEETING_SCHEDULER_INTERVAL))


def start_scheduler():
    """Start the meeting-ready announcer once per process (idempotent). No-op if MEETING_SCHEDULER=0."""
    global _sched_started
    if not MEETING_SCHEDULER:
        return
    with _sched_lock:
        if _sched_started:
            return
        _sched_started = True
    t = threading.Thread(target=_scheduler_loop, name="meeting-scheduler", daemon=True)
    t.start()
    print("[meetings] scheduler started (interval", MEETING_SCHEDULER_INTERVAL, "s)")
