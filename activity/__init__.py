"""
activity — the workspace Activity Log.

A single, durable, per-workspace audit trail of every important thing a user does:
new chats, questions asked, investigations, web scrapes, integration connect/sync/purge,
AI-Brain runs, team & workspace changes, account sign-in/out. Each event records WHO did
WHAT, WHEN, against WHICH target, with a human title + detail.

Design (mirrors memory/store.py for DB + isolation):
- Events live in the ACTIVE workspace's DB (`activity_events` DOCUMENT type), resolved from the
  auth.context contextvar — so a workspace's log only ever shows that workspace's activity.
- `record(...)` is FIRE-AND-FORGET and NEVER raises into the request path: it resolves the actor +
  target DB SYNCHRONOUSLY (so the request's contextvars are read while still set), builds the row,
  then does the actual HTTP insert on a daemon thread → zero added latency on hot paths (chat
  streaming, etc.), and contextvar-independent inside the thread.
- `recent(...)` reads the active workspace's log for the UI (`GET /api/activity`).

No indexes are created (the project's ArcadeDB index caveats); reads sort by `seq` (a microsecond
monotonic key) and page with SKIP/LIMIT, which run as a plain scan+sort — safe.
"""
from .store import record, record_for, recent, ensure_schema, CATEGORY_OF  # noqa: F401

__all__ = ["record", "record_for", "recent", "ensure_schema", "CATEGORY_OF"]
