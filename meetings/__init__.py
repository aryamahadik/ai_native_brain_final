"""meetings — in-app video meetings on LiveKit, layered on the per-workspace Calendar events.

Dependency-light: access tokens are JWTs (PyJWT), room admin + webhooks are plain HTTP — no LiveKit SDK.
Everything is env-gated: with LIVEKIT_URL/KEY/SECRET unset, `livekit.is_configured()` is False and the
join path returns a clean "video meetings aren't configured" error; the rest of the app is unaffected.
"""
from . import livekit  # noqa: F401
from . import store  # noqa: F401
from .store import (  # noqa: F401
    ensure_schema,
    set_meeting_state,
    set_rsvp,
    meeting_audience,
    notify,
    list_inbox,
    mark_inbox_read,
    inbox_unread_count,
    record_transcript,
    due_meeting_notifications,
    start_scheduler,
)
