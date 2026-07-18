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

router = APIRouter()

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_TO = os.environ.get("DEMO_REQUEST_TO", "sales@atmosphor.com")
_FROM = os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local")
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
    try:
        authdb.ac(
            "INSERT INTO demo_requests SET id=:id, name=:n, email=:e, company=:c, start_iso=:s, "
            "when_display=:w, message=:m, ip=:ip, created_at=:ts",
            {"id": rid, "n": name, "e": email, "c": company, "s": req.start_iso or "",
             "w": when, "m": message, "ip": ip, "ts": authstore.now_iso()},
        )
    except Exception as ex:
        print(f"[demo] store failed: {type(ex).__name__}")

    ics_text = None
    if start:
        try:
            ics_text = icsmod.build(
                uid=f"{rid}@vernais.com", start=start, duration_min=_DURATION,
                summary="Vernais demo",
                description="Your Vernais product demo." + (f"\nJoin: {_MEETING_URL}" if _MEETING_URL else ""),
                location=(_MEETING_URL or "Vernais"),
                organizer_email=_FROM, attendee_email=email,
            )
        except Exception as ex:
            print(f"[demo] ics build failed: {type(ex).__name__}")

    # Notify sales + confirm to the prospect. Best-effort: a mail hiccup must never fail the booking.
    try:
        mailer.send_demo_notification(_TO, name, email, company, when or (req.start_iso or "soon"), message)
    except Exception as ex:
        print(f"[demo] sales notify failed: {type(ex).__name__}")
    try:
        mailer.send_demo_confirmation(email, name, when or "your selected time",
                                      _MEETING_URL or None, ics=ics_text)
    except Exception as ex:
        print(f"[demo] confirm failed: {type(ex).__name__}")

    return JSONResponse({"ok": True})


def register(app):
    app.include_router(router)
