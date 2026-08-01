"""HTML ARTIFACTS — a self-contained HTML document (markup + CSS + JS) stored on its own.

WHY A SEPARATE DOC TYPE, NOT A FIELD ON THE BLOCK. Exactly the three reasons `pages/sheets.py`
exists, and they bite harder here because an artifact is bigger than a workbook is small:
  · `store._maybe_snapshot` copies the WHOLE block array into `page_revisions` on every save — a
    200 KB document would be duplicated into every revision of the page;
  · `collab.Room.seed` makes only `text` a `Y.Text`; every other key is whole-value last-write-wins,
    so an inline document would ship in full over the websocket on each keystroke elsewhere;
  · it lands in the page-open payload for every reader.
So the BLOCK holds a reference — `{type: "html_artifact", artifact_id}` — and the bytes live here.

SECURITY. This module stores the document; it does NOT sanitise it, and it must not pretend to.
The rendering iframe is the entire boundary (see `HtmlArtifactFrame` on the client): opaque origin,
`sandbox="allow-scripts"` and nothing else, plus a `default-src 'none'` CSP. `admin/email_html.py`
already says the quiet part out loud — a regex scrub "cannot be a complete sanitiser, and pretending
otherwise is how people end up trusting one." The same rule holds here. Anything that renders one of
these documents OUTSIDE that iframe (an export, a PDF, a mail) must ESCAPE it, never inline it.

WORKSPACE SCOPING is inherited from `store._active_db()`, exactly like sheets and pages.
"""

import os
import threading
import uuid
from datetime import datetime, timezone

from . import store as _store
from .store import _arcade, _active_db, _active_workspace_id, _active_user, ARCADE_DB

_ARTIFACTS = "page_html_artifacts"

# A document over this is REFUSED, never truncated — half an HTML document is not a smaller
# document, it is a broken one (an unclosed <script> would swallow the rest of the page).
HTML_MAX_BYTES = int(os.environ.get("PAGES_HTML_MAX_BYTES", str(2 * 1024 * 1024)))
HTML_MAX_PER_PAGE = int(os.environ.get("PAGES_HTML_MAX_PER_PAGE", "20"))

_ready = set()
_lock = threading.Lock()


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_ARTIFACTS} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:                               # noqa: BLE001
            print("[pages.html] ensure_schema failed:", e)
    return target


def _author():
    u = _active_user() or {}
    return {"id": u.get("id") or u.get("user_id") or "", "name": u.get("name") or u.get("email") or ""}


def _row(aid, target):
    try:
        rows = _arcade(f"SELECT id, page_id, draft_id, title, html, rev, created_at, updated_at "
                       f"FROM {_ARTIFACTS} WHERE id=:aid LIMIT 1", {"aid": aid}, target)
        return rows[0] if rows else None
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] read failed:", e)
        return None


def _shape(r, with_html=True):
    out = {"id": r.get("id") or "", "page_id": r.get("page_id") or "",
           "draft_id": r.get("draft_id") or "", "title": r.get("title") or "",
           "rev": _store._int(r.get("rev")), "bytes": len((r.get("html") or "").encode("utf-8")),
           "created_at": r.get("created_at") or "", "updated_at": r.get("updated_at") or ""}
    if with_html:
        out["html"] = r.get("html") or ""
    return out


def _validate(html):
    """Reject what cannot be rendered, rather than storing it and failing later.

    A model writing a whole website routinely runs out of output tokens mid-document, and a
    TRUNCATED document is the worst case: an unterminated <script> or attribute swallows everything
    after it, so the artifact renders blank or wrong with no error anywhere. Requiring a closing
    </html> is a cheap, exact completeness check the model can satisfy every time."""
    s = (html or "").strip()
    if not s:
        return None, "empty document"
    if len(s.encode("utf-8")) > HTML_MAX_BYTES:
        return None, f"document too large (max {HTML_MAX_BYTES // 1024} KB)"
    low = s.lower()
    if "</html>" not in low:
        return None, "the document looks truncated — it has no closing </html> tag"
    return s, None


def create(html, title="", page_id="", draft_id="", target=None):
    """Store one document. Returns its shape (metadata + html) or {"error": …}.

    IDEMPOTENT ON `draft_id`: the chat re-drafts the same artifact on every revision, and each
    revision would otherwise leave an orphan row behind. A repeat draft UPDATES in place."""
    target = ensure_schema(target)
    body, err = _validate(html)
    if err:
        return {"error": err}
    now = _now()
    did = str(draft_id or "").strip()[:64]
    if did:
        try:
            rows = _arcade(f"SELECT id FROM {_ARTIFACTS} WHERE draft_id=:d LIMIT 1", {"d": did}, target) or []
        except Exception:                                    # noqa: BLE001
            rows = []
        if rows:
            aid = rows[0].get("id")
            # neutral param names — `:title`/`:html` are the §0z reserved-word/parse trap shape
            _arcade(f"UPDATE {_ARTIFACTS} SET html=:p_html, title=:p_title, rev=rev+1, updated_at=:p_now "
                    f"WHERE id=:p_id",
                    {"p_html": body, "p_title": str(title or "")[:200], "p_now": now, "p_id": aid},
                    target, kind="command")
            r = _row(aid, target)
            return _shape(r) if r else {"error": "update failed"}
    if page_id:
        try:
            n = _arcade(f"SELECT count(*) as c FROM {_ARTIFACTS} WHERE page_id=:pid", {"pid": page_id}, target)
            if n and _store._int(n[0].get("c")) >= HTML_MAX_PER_PAGE:
                return {"error": "too_many_artifacts"}
        except Exception:                                    # noqa: BLE001
            pass
    doc = {"id": f"ha_{uuid.uuid4().hex[:16]}", "page_id": str(page_id or ""), "draft_id": did,
           "workspace_id": _active_workspace_id(), "title": str(title or "")[:200],
           "html": body, "rev": 1, "created_at": now, "updated_at": now, "created_by": _author()}
    try:
        _arcade(f"INSERT INTO {_ARTIFACTS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] create failed:", e)
        return {"error": "create failed"}
    return _shape(doc)


def get(aid, target=None):
    """One artifact by id. Workspace-scoped by the target DB, like every other read here."""
    target = ensure_schema(target)
    r = _row(aid, target)
    return _shape(r) if r else None


def by_draft(draft_id, target=None):
    """The artifact a chat draft produced, if any — lets the chat card and panel re-find it after a
    reload without the client having kept anything."""
    did = str(draft_id or "").strip()
    if not did:
        return None
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT id, page_id, draft_id, title, html, rev, created_at, updated_at "
                       f"FROM {_ARTIFACTS} WHERE draft_id=:d LIMIT 1", {"d": did}, target) or []
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] by_draft failed:", e)
        return None
    return _shape(rows[0]) if rows else None


def attach_to_page(aid, page_id, target=None):
    """Bind an artifact to the page that now owns it, so the delete cascade can find it."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_ARTIFACTS} SET page_id=:p_pid WHERE id=:p_id",
                {"p_pid": str(page_id or ""), "p_id": aid}, target, kind="command")
        return True
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] attach failed:", e)
        return False


def clone_one(aid, dst_page_id, target=None):
    """Copy ONE artifact onto `dst_page_id` → the new id, or "" if it could not be copied.

    The block CLIPBOARD's counterpart to `clone_for_page`, and it exists for the same reason: an
    `html_artifact` block carries only a REFERENCE, and rows here are PAGE-SCOPED and cascade-deleted
    with their page (`delete_for_pages`). So copy/pasting the block between pages verbatim leaves the
    new page pointing at the SOURCE page's row — the copy renders an empty frame the moment the
    original page is deleted, and an edit to either writes through to both. Same contract as
    `sheets`: a copy gets its own document. Reuses `create`, so the per-page cap applies."""
    target = ensure_schema(target)
    src = get(aid, target)
    if not src:
        return ""
    made = create(src.get("html") or "", title=src.get("title") or "",
                  page_id=str(dst_page_id or ""), target=target)
    if not made or made.get("error"):
        return ""
    return made.get("id") or ""


def clone_for_page(src_page_id, dst_page_id, target=None):
    """Copy every artifact of `src_page_id` to `dst_page_id` → {old_id: new_id}.

    Page duplication re-mints block ids, but `artifact_id` is a REFERENCE: copying it verbatim
    would leave two pages pointing at ONE document, so editing the copy would write through to the
    original. `store.duplicate_page` remaps through this map — the same contract `sheets` has."""
    target = ensure_schema(target)
    mapping = {}
    try:
        rows = _arcade(f"SELECT id, title, html FROM {_ARTIFACTS} WHERE page_id=:pid",
                       {"pid": src_page_id}, target) or []
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] clone read failed:", e)
        return mapping
    now = _now()
    for r in rows[:HTML_MAX_PER_PAGE]:
        doc = {"id": f"ha_{uuid.uuid4().hex[:16]}", "page_id": dst_page_id, "draft_id": "",
               "workspace_id": _active_workspace_id(), "title": r.get("title") or "",
               "html": r.get("html") or "", "rev": 1, "created_at": now, "updated_at": now,
               "created_by": _author()}
        try:
            _arcade(f"INSERT INTO {_ARTIFACTS} CONTENT :doc", {"doc": doc}, target, kind="command")
            mapping[r.get("id")] = doc["id"]
        except Exception as e:                               # noqa: BLE001
            print("[pages.html] clone insert failed:", e)
    return mapping


def delete_for_pages(page_ids, target=None):
    """Cascade: a deleted page's artifacts go with it (they are unreachable otherwise)."""
    ids = [p for p in (page_ids or []) if p]
    if not ids:
        return
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_ARTIFACTS} WHERE page_id IN :p_ids", {"p_ids": ids}, target, kind="command")
    except Exception as e:                                   # noqa: BLE001
        print("[pages.html] cascade delete failed:", e)
