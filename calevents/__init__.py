"""calevents — per-workspace Calendar events (Google-Calendar-style).

Named `calevents` (not `calendar`) so it never shadows Python's stdlib `calendar`.
Workspace-scoped exactly like products.store / activity.store: every read/write targets the
ACTIVE workspace's DB via the auth.context contextvar, falling back to global `atmos` when
unscoped. No index (a personal calendar is small → scan+sort). NO activity logging (by design).
"""
from .store import (  # noqa: F401
    ensure_schema,
    list_events,
    get_event,
    create_event,
    update_event,
    add_guests,
    delete_event,
)
