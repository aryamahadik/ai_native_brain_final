"""act.availability — per-person busy / OOO / festival intervals for the scheduler.

NET-NEW multi-day availability (the existing calendar code is single-day / whole-workspace). Best-effort
+ FAIL-OPEN: any read error returns empty so the scheduler NEVER breaks — a missing calendar just means
the schedule is computed off working-days + weekends only (which is the documented fallback).

Reads `calendar_events` directly (same DB as everything else, via the active-db contextvar). An event is a
busy block for a person when it is OUT-OF-OFFICE and the person is its organizer or a guest. A FESTIVAL /
holiday (out-of-office + all_day, no specific person — materialized per the admin Festival panel later) is a
busy block for EVERYONE. The festival/region wire is an OPEN SEAM: when region rows exist they scope here;
until then all all_day OOO events count as festivals for all people.
"""
import os
import httpx

from brain import arcade   # pooled, keep-alive ArcadeDB client
from pathlib import Path
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()
_CAL = "calendar_events"
_CAP = int(os.environ.get("ACT_AVAIL_CAP", "4000"))

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None


def _active_db():
    try:
        return (_ws_context.active_db() if _ws_context else None) or ARCADE_DB
    except Exception:
        return ARCADE_DB


def _http_query(sql, target=None):
    """Raw SELECT against the active (or given) workspace DB → list of rows. Fail-open → []."""
    target = target or _active_db()
    try:
        # Pooled keep-alive client — a bare httpx.post reconnects (TCP + auth handshake) on EVERY call;
        # measured 69x slower under concurrency. Same return shape, still fail-open. See calevents/store.
        return arcade.query_on(target, sql)
    except Exception:
        return []


def _ev_person_ids(ev):
    ids = set()
    org = ev.get("organizer") if isinstance(ev.get("organizer"), dict) else {}
    if org.get("id"):
        ids.add(org["id"])
    for g in (ev.get("guests") or []):
        if isinstance(g, dict) and (g.get("id") or g.get("user_id")):
            ids.add(g.get("id") or g.get("user_id"))
    return ids


def build_people_busy(person_ids=None, target=None):
    """Return {person_id: [(starts_at, ends_at, kind)]} for the given people (None = everyone seen). kind ∈
    {ooo, festival}. Festivals (all_day OOO with no person) apply to every requested person. Fail-open → {}."""
    target = target or _active_db()
    wanted = set(person_ids or [])
    out = {}
    try:
        # Pooled client (see _http_query) — not a per-call httpx.post, which reconnects every time.
        rows = arcade.query_on(
            target,
            f"SELECT starts_at,ends_at,all_day,out_of_office,organizer,guests,is_holiday "
            f"FROM {_CAL} WHERE out_of_office=true LIMIT {_CAP}",
        )
    except Exception:
        return {}
    festivals = []
    for ev in rows:
        s, e = (ev.get("starts_at") or "").strip(), (ev.get("ends_at") or "").strip()
        if not s:
            continue
        if not e:
            e = s
        pids = _ev_person_ids(ev)
        is_fest = bool(ev.get("is_holiday")) or (ev.get("all_day") and not pids)
        if is_fest:
            festivals.append((s, e, "festival"))
            continue
        for pid in pids:
            if wanted and pid not in wanted:
                continue
            out.setdefault(pid, []).append((s, e, "ooo"))
    # festivals apply to everyone requested (or everyone seen if no filter)
    targets = wanted or set(out.keys())
    for pid in targets:
        out.setdefault(pid, []).extend(festivals)
    return out


def region_warning(person_ids, target=None):
    """Safeguard #1: if there are NO festival rows at all, warn (don't silently miscompute). Returns a
    short message or '' . The region wire is open — for now it's workspace-wide."""
    busy = build_people_busy(person_ids, target)
    has_fest = any(k == "festival" for ivals in busy.values() for (_, _, k) in ivals)
    if has_fest:
        return ""
    region = os.environ.get("ACT_DEFAULT_REGION", "your region")
    return f"No festival calendar set for {region} — schedule uses working-days + weekends only."
