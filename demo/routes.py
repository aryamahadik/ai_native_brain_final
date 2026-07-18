"""POST /api/demo/request — the ONE backend the (static) Vernais marketing site talks to for book-a-demo.
Public + unauthenticated (no session cookie → not a CSRF vector), rate-limited. Records the request in
atmos_auth, emails the sales inbox, and emails the prospect a branded confirmation with a .ics invite.

Config (env): DEMO_REQUEST_TO (sales inbox), DEMO_MEETING_URL (the room link put in the invite; blank →
"we'll send the link"), DEMO_DURATION_MIN (default 30).
"""
import datetime
import os
import re

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from auth import db as authdb
from auth import store as authstore
from auth import email as mailer
from security.ratelimit import check as _rl_check
from . import ics as icsmod
from . import gcal

router = APIRouter()

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_TO = os.environ.get("DEMO_REQUEST_TO", "sales@atmosphor.com")        # sales copy lands here (self)
# Demo mail is sent FROM sales@ (not the global noreply@) so a prospect reply reaches sales. Falls back
# to AUTH_EMAIL_FROM if DEMO_EMAIL_FROM is unset.
_DEMO_FROM = (os.environ.get("DEMO_EMAIL_FROM", "").strip()
              or os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local"))
_MEETING_URL = os.environ.get("DEMO_MEETING_URL", "").strip()
_DURATION = int(os.environ.get("DEMO_DURATION_MIN", "30"))


class DemoReq(BaseModel):
    name: str
    email: str
    company: str = ""
    start_iso: str = ""       # absolute instant the prospect picked (ISO 8601, from the site)
    when_display: str = ""    # human string exactly as the site showed it
    message: str = ""


def _err(code, detail):
    return JSONResponse({"detail": detail}, status_code=code)


@router.post("/api/demo/request")
def demo_request(req: DemoReq, request: Request):
    ip = request.client.host if request and request.client else "unknown"
    _rl_check(f"demo:{ip}", 8, 3600)   # bound spam: 8/hour/ip (raises 429)

    name = (req.name or "").strip()[:200]
    email = (req.email or "").strip()[:320]
    company = (req.company or "").strip()[:200]
    message = (req.message or "").strip()[:2000]
    when = (req.when_display or "").strip()[:120]
    if not name or not _EMAIL_RE.match(email):
        return _err(400, "Please enter your name and a valid email.")
    # Anti-abuse: this endpoint sends an email TO `email` FROM a trusted, SPF/DKIM-aligned domain, so an
    # attacker could weaponize it to spam/phish a chosen victim. The per-IP cap above is bypassable via
    # proxies, so ALSO cap per RECIPIENT across all IPs — 3/day/recipient (raises 429).
    _rl_check(f"demo-email:{email.lower()}", 3, 86400)

    # parse the absolute instant for the calendar invite (skip the invite if it can't be parsed)
    start = None
    if req.start_iso:
        try:
            start = datetime.datetime.fromisoformat(req.start_iso.replace("Z", "+00:00"))
            if start.tzinfo is None:
                start = start.replace(tzinfo=datetime.timezone.utc)
        except Exception:
            start = None

    rid = authstore._uuid()

    # Mint a UNIQUE Google Meet link for this booking (when the Calendar host is configured). Google
    # emails BOTH parties a native calendar invite with the Meet button (sendUpdates=all); we read the
    # Meet URL back for our branded confirmation. Fails soft → meet is None → static/.ics fallback below.
    meet = gcal.create_meet_event(
        request_id=rid, start=start, duration_min=_DURATION,
        prospect_name=name, prospect_email=email, company=company,
    ) if start else None
    meet_url = (meet or {}).get("meet_url")
    meeting_url = meet_url or (_MEETING_URL or None)

    try:
        authdb.ac(
            "INSERT INTO demo_requests SET id=:id, name=:n, email=:e, company=:c, start_iso=:s, "
            "when_display=:w, message=:m, ip=:ip, created_at=:ts, meet_url=:mu, event_id=:ev",
            {"id": rid, "n": name, "e": email, "c": company, "s": req.start_iso or "",
             "w": when, "m": message, "ip": ip, "ts": authstore.now_iso(),
             "mu": meet_url or "", "ev": (meet or {}).get("event_id") or ""},
        )
    except Exception as ex:
        print(f"[demo] store failed: {type(ex).__name__}")

    # Attach OUR .ics ONLY when Google did NOT create the event — otherwise the prospect gets Google's
    # native invite AND ours (a duplicate calendar entry). Google's invite already carries the Meet link.
    ics_text = None
    if start and not meet:
        try:
            ics_text = icsmod.build(
                uid=f"{rid}@vernais.com", start=start, duration_min=_DURATION,
                summary="Vernais demo",
                description="Your Vernais product demo." + (f"\nJoin: {meeting_url}" if meeting_url else ""),
                location=(meeting_url or "Vernais"),
                organizer_email=_DEMO_FROM, attendee_email=email,
            )
        except Exception as ex:
            print(f"[demo] ics build failed: {type(ex).__name__}")

    # Notify sales + confirm to the prospect. Best-effort: a mail hiccup must never fail the booking.
    try:
        mailer.send_demo_notification(_TO, name, email, company, when or (req.start_iso or "soon"),
                                      message, from_addr=_DEMO_FROM)
    except Exception as ex:
        print(f"[demo] sales notify failed: {type(ex).__name__}")
    try:
        mailer.send_demo_confirmation(email, name, when or "your selected time", meeting_url,
                                      ics=ics_text, from_addr=_DEMO_FROM)
    except Exception as ex:
        print(f"[demo] confirm failed: {type(ex).__name__}")

    return JSONResponse({"ok": True})


def register(app):
    app.include_router(router)
