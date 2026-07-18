"""Generate an RFC-5545 .ics calendar invite for a booked demo (renders in Google/Outlook/Apple).
Times are emitted in UTC (…Z) so every attendee's calendar localizes to their own timezone."""
import datetime


def _esc(s):
    return (str(s if s is not None else "")
            .replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n"))


def _fmt(dt):
    return dt.astimezone(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def build(*, uid, start, duration_min, summary, description, location, organizer_email, attendee_email):
    """start: a timezone-aware datetime. Returns the .ics text (CRLF line endings, per spec)."""
    end = start + datetime.timedelta(minutes=int(duration_min))
    now = datetime.datetime.now(datetime.timezone.utc)
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vernais//Demo//EN", "CALSCALE:GREGORIAN",
        "METHOD:REQUEST", "BEGIN:VEVENT",
        f"UID:{uid}", f"DTSTAMP:{_fmt(now)}", f"DTSTART:{_fmt(start)}", f"DTEND:{_fmt(end)}",
        f"SUMMARY:{_esc(summary)}", f"DESCRIPTION:{_esc(description)}", f"LOCATION:{_esc(location)}",
        f"ORGANIZER;CN=Vernais:mailto:{organizer_email}",
        f"ATTENDEE;CN={_esc(attendee_email)};RSVP=TRUE:mailto:{attendee_email}",
        "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR",
    ]
    return "\r\n".join(lines) + "\r\n"
