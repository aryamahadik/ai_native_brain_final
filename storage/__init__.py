"""storage — the workspace file registry + virtual file system.

A CENTRAL, per-workspace registry of EVERY user file across the app (chat attachments, files added
to initiatives, pages, exported reports, meeting recordings, scraped sources, direct uploads). The
Storage section (Setup → Storage) browses it like a premium Finder; billing meters its total size
against the plan's storage quota.

PROTOTYPE-SAFE BY DESIGN: this layer stores only METADATA + a small reference (and an optional tiny
preview) — never the original bytes. `size_bytes` is the file's REPORTED size, tracked virtually, so
the quota accounting is real while the laptop disk is never touched.

Other packages register a file with the fire-and-forget `storage.register(...)` (best-effort, never
raises into a request), exactly like `activity.record(...)`.
"""
from . import store  # noqa: F401

register = store.register
register_for = store.register_for
unregister_source = store.unregister_source

__all__ = ["store", "register", "register_for", "unregister_source"]
