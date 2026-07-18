"""Create a Google Calendar event with a UNIQUE Google Meet link for a booked demo.

Google mints the Meet link — you can't fabricate one — so on booking the server calls the Calendar API
`events.insert` with a `conferenceData.createRequest` (type hangoutsMeet, conferenceDataVersion=1). The
event has the prospect + host as attendees, so with sendUpdates=all Google emails BOTH a native calendar
invite with the "Join with Google Meet" button, and we read the generated Meet URL back for our own
branded confirmation.

Auth: a stored OAuth refresh token for the HOST account (GOOGLE_CALENDAR_REFRESH_TOKEN), obtained once via
`python3 -m demo.get_calendar_token`, reusing the existing Google Sign-In client (GOOGLE_CLIENT_ID/SECRET).
Raw httpx — no new dependency (mirrors auth/google.py). Config read at CALL TIME so a .env change is picked
up on the next request. FAILS SOFT: any missing config / API error returns None, so a booking never breaks
(demo/routes.py falls back to the .ics-only flow).
"""
import datetime
import os

import httpx

TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
CAL_API = "https://www.googleapis.com/calendar/v3"


def oauth_client():
    """The OAuth client (id, secret) used for the calendar refresh token. Prefers a DEDICATED calendar
    client (GOOGLE_CALENDAR_CLIENT_ID/SECRET — e.g. a 'Desktop app' client that needs no redirect-URI
    registration), else falls back to the Google Sign-In client. The token refresh MUST use the SAME
    client that minted the refresh token — get_calendar_token.py uses this exact precedence."""
    cid = (os.environ.get("GOOGLE_CALENDAR_CLIENT_ID", "").strip()
           or os.environ.get("GOOGLE_CLIENT_ID", "").strip())
    csec = (os.environ.get("GOOGLE_CALENDAR_CLIENT_SECRET", "").strip()
            or os.environ.get("GOOGLE_CLIENT_SECRET", "").strip())
    return cid, csec


def configured():
    """True only when the host refresh token + an OAuth client are all present."""
    cid, csec = oauth_client()
    return bool(os.environ.get("GOOGLE_CALENDAR_REFRESH_TOKEN", "").strip() and cid and csec)


def _access_token():
    """Exchange the long-lived refresh token for a short-lived access token. Raises on non-2xx."""
    cid, csec = oauth_client()
    data = {
        "grant_type": "refresh_token",
        "refresh_token": os.environ["GOOGLE_CALENDAR_REFRESH_TOKEN"].strip(),
        "client_id": cid,
        "client_secret": csec,
    }
    r = httpx.post(TOKEN_ENDPOINT, data=data, timeout=20)
    if r.status_code >= 400:
        # Never log the body — it can echo the refresh token / secret.
        raise RuntimeError(f"token refresh HTTP {r.status_code}")
    return r.json()["access_token"]


def create_meet_event(*, request_id, start, duration_min, prospect_name, prospect_email,
                      company="", summary=None, description=None):
    """Create the calendar event + Meet link. `start` is a tz-aware datetime.

    Returns {"meet_url", "event_id", "html_link"} on success, or None on ANY failure / missing config —
    the caller must treat None as "no Meet link, fall back". `request_id` (the demo-request uuid) is the
    idempotency key: retrying the same booking reuses the same conference instead of minting a new one.
    """
    if not configured():
        return None
    try:
        token = _access_token()
        cal_id = os.environ.get("DEMO_CALENDAR_ID", "primary").strip() or "primary"
        host = os.environ.get("DEMO_HOST_EMAIL", "").strip()
        end = start + datetime.timedelta(minutes=int(duration_min))

        attendees = [{"email": prospect_email, "displayName": prospect_name or prospect_email}]
        if host and host.lower() != (prospect_email or "").lower():
            attendees.append({"email": host, "organizer": True})

        body = {
            "summary": summary or "Vernais demo",
            "description": (description or
                            (f"Vernais product demo with {prospect_name or prospect_email}"
                             + (f" ({company})" if company else "") + ".")),
            "start": {"dateTime": start.astimezone(datetime.timezone.utc).isoformat()},
            "end": {"dateTime": end.astimezone(datetime.timezone.utc).isoformat()},
            "attendees": attendees,
            "conferenceData": {
                "createRequest": {
                    # Idempotency key: same request_id → Google returns the SAME conference on retry.
                    "requestId": f"vernais-demo-{request_id}",
                    "conferenceSolutionKey": {"type": "hangoutsMeet"},
                }
            },
            "reminders": {"useDefault": True},
        }
        r = httpx.post(
            f"{CAL_API}/calendars/{cal_id}/events",
            params={"conferenceDataVersion": 1, "sendUpdates": "all"},
            headers={"Authorization": f"Bearer {token}"},
            json=body,
            timeout=25,
        )
        if r.status_code >= 400:
            print(f"[demo.gcal] events.insert HTTP {r.status_code}")
            return None
        ev = r.json()

        meet_url = None
        for ep in (ev.get("conferenceData") or {}).get("entryPoints", []):
            if ep.get("entryPointType") == "video" and ep.get("uri"):
                meet_url = ep["uri"]
                break
        meet_url = meet_url or ev.get("hangoutLink")
        if not meet_url:
            print("[demo.gcal] event created but no Meet link returned")
            return None
        return {"meet_url": meet_url, "event_id": ev.get("id"), "html_link": ev.get("htmlLink")}
    except Exception as ex:
        print(f"[demo.gcal] create failed: {type(ex).__name__}")
        return None
