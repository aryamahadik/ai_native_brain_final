"""pages.sheets — the workbook store behind the Pages `spreadsheet` block (Univer, Apache-2.0).

WHY THE WORKBOOK LIVES IN ITS OWN DOC TYPE AND NOT IN THE BLOCK (the load-bearing decision):
a Univer workbook snapshot is a dense JSON blob — a few hundred KB is ordinary and a real sheet
reaches megabytes. The page block array is the wrong home for it, three times over:

  1. `store.save_blocks` snapshots the WHOLE block array into `page_revisions` on essentially every
     save (`_rev_bytes` measures it), bounded by REV_KEEP_MAX (200). An inline workbook would be
     re-persisted up to 200 times per sheet.
  2. `pages.collab` mirrors the block array into a Yjs CRDT and relays it to every open client, so a
     single cell keystroke would broadcast the entire workbook to everyone on the page.
  3. `get_page` hands the whole array to the editor on every page open — a page with three sheets
     would pay for all three before the first paint.

So the BLOCK stores only `sheet_id` — the same reference shape `subpage` and `storage_file` already
use — and the bytes live here, on their own debounce, with their own optimistic-concurrency rev.

The workbook is stored as a JSON **STRING**, not an embedded map. Univer snapshots are keyed by
numeric-string row/column indices (`{"0": {"0": {...}}}`) and nest arbitrarily deep; the codebase
already has the precedent (`signal_clean.structured_fields` is a JSON string for exactly this
reason). A string is opaque to the store's schema inference and round-trips byte-identically.

PERMISSIONS are not re-invented here: every read gates on the parent page's `store._can_see` and
every write on `store._can_edit`, so a sheet inherits its page's sharing/lock model exactly. A
sheet can never be reached without naming its page.

NO INDEXES (project rule, CLAUDE.md §0h) — reads are `WHERE id=:shid LIMIT 1` scans over a small
per-workspace doc type.
"""
import os
import json
import uuid
import threading
from datetime import datetime, timezone

from . import store as _store
from .store import _arcade, _active_db, _active_workspace_id, _active_user, ARCADE_DB

_SHEETS = "page_sheets"

# A workbook bigger than this is refused rather than silently truncated (a truncated workbook is a
# CORRUPT workbook — it would load as an empty grid and destroy the user's data on the next save).
SHEET_MAX_BYTES = int(os.environ.get("PAGES_SHEET_MAX_BYTES", str(6 * 1024 * 1024)))
SHEET_MAX_PER_PAGE = int(os.environ.get("PAGES_SHEET_MAX_PER_PAGE", "40"))

_ready = set()
_lock = threading.Lock()
_save_lock = threading.Lock()   # serialize workbook saves (rev read-modify-write), like store._save_lock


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
            _arcade(f"CREATE DOCUMENT TYPE {_SHEETS} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:  # pragma: no cover
            print("[pages.sheets] ensure_schema failed:", e)
    return target


def _page_row(pid, target):
    """The parent page's permission fields — the ONLY gate a sheet has."""
    try:
        rows = _arcade("SELECT visibility, owner, locked, collab, audience FROM pages WHERE id=:id LIMIT 1",
                       {"id": pid}, target)
        return rows[0] if rows else None
    except Exception:
        return None


def _sheet_row(sheet_id, target):
    try:
        rows = _arcade(f"SELECT id, page_id, title, workbook, rev, created_at, updated_at, created_by "
                       f"FROM {_SHEETS} WHERE id=:shid LIMIT 1", {"shid": sheet_id}, target)
        return rows[0] if rows else None
    except Exception as e:
        print("[pages.sheets] read failed:", e)
        return None


def _author():
    u = _active_user() or {}
    return {"id": u.get("id") or u.get("user_id") or "", "name": u.get("name") or u.get("email") or ""}


def _dump(workbook):
    """Serialize a workbook to the stored JSON string, or raise ValueError if it is too big / not a dict."""
    if not isinstance(workbook, dict):
        raise ValueError("workbook must be an object")
    s = json.dumps(workbook, ensure_ascii=False, separators=(",", ":"))
    if len(s.encode("utf-8")) > SHEET_MAX_BYTES:
        raise ValueError("sheet too large")
    return s


def _load(s):
    """Parse the stored workbook. Tolerates a row written as an embedded map by an older/other writer."""
    if isinstance(s, dict):
        return s
    if not isinstance(s, str) or not s.strip():
        return None
    try:
        v = json.loads(s)
        return v if isinstance(v, dict) else None
    except Exception:
        return None


def _shape(r, with_workbook=True):
    out = {"id": r.get("id") or "", "page_id": r.get("page_id") or "",
           "title": r.get("title") or "", "rev": _store._int(r.get("rev")),
           "created_at": r.get("created_at") or "", "updated_at": r.get("updated_at") or ""}
    if with_workbook:
        out["workbook"] = _load(r.get("workbook"))
    return out


# ── CRUD ─────────────────────────────────────────────────────────────────────────────────────────
def create_sheet(page_id, title="", workbook=None, target=None):
    """Mint an empty workbook for `page_id` and return its shape. The caller then writes the returned
    `id` onto the block as `sheet_id` — the block is what makes the sheet reachable."""
    target = ensure_schema(target)
    page = _page_row(page_id, target)
    if page is None:
        return None
    if not _store._can_see(page):
        return {"error": "forbidden"}
    if not _store._can_edit(page):
        return {"error": "read_only"}
    # bound how many sheets one page can hold (each is its own multi-MB document)
    try:
        n = _arcade(f"SELECT count(*) as c FROM {_SHEETS} WHERE page_id=:pid", {"pid": page_id}, target)
        if n and _store._int(n[0].get("c")) >= SHEET_MAX_PER_PAGE:
            return {"error": "too_many_sheets"}
    except Exception:
        pass
    try:
        wb = _dump(workbook if isinstance(workbook, dict) else {})
    except ValueError as e:
        return {"error": str(e)}
    now = _now()
    doc = {"id": f"sh_{uuid.uuid4().hex[:16]}", "page_id": page_id,
           "workspace_id": _active_workspace_id(), "title": str(title or "")[:200],
           "workbook": wb, "rev": 1, "created_at": now, "updated_at": now, "created_by": _author()}
    try:
        _arcade(f"INSERT INTO {_SHEETS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[pages.sheets] create failed:", e)
        return {"error": "create failed"}
    return _shape(doc)


def get_sheet(sheet_id, target=None):
    target = ensure_schema(target)
    r = _sheet_row(sheet_id, target)
    if not r:
        return None
    page = _page_row(r.get("page_id") or "", target)
    # A sheet whose page vanished is unreachable content, not public content — deny.
    if page is None or not _store._can_see(page):
        return {"error": "forbidden"}
    out = _shape(r)
    out["can_edit"] = bool(_store._can_edit(page))
    return out


def save_sheet(sheet_id, workbook, rev=None, title=None, target=None, system=False):
    """Persist a workbook snapshot. OPTIMISTIC CONCURRENCY, same contract as `store.save_blocks`: if
    `rev` is supplied and doesn't match the stored rev, REJECT with the current state so a slow
    autosave flush can never clobber a newer edit (two people in one sheet, or two tabs)."""
    target = ensure_schema(target)
    with _save_lock:
        r = _sheet_row(sheet_id, target)
        if not r:
            return {"ok": False, "error": "not_found"}
        if not system:
            page = _page_row(r.get("page_id") or "", target)
            if page is None or not _store._can_see(page):
                return {"ok": False, "error": "forbidden"}
            if bool(page.get("locked")):
                return {"ok": False, "error": "locked"}
            if not _store._can_edit(page):
                return {"ok": False, "error": "read_only"}
        cur_rev = _store._int(r.get("rev"))
        if rev is not None and _store._int(rev, -1) != cur_rev:
            return {"conflict": True, "rev": cur_rev, "workbook": _load(r.get("workbook")),
                    "title": r.get("title") or ""}
        try:
            wb = _dump(workbook)
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        new_rev = cur_rev + 1
        now = _now()
        sql = f"UPDATE {_SHEETS} SET workbook=:shwb, rev=:shrev, updated_at=:shup"
        params = {"shwb": wb, "shrev": new_rev, "shup": now, "shid": sheet_id}
        if title is not None:
            sql += ", title=:shtitle"
            params["shtitle"] = str(title or "")[:200]
        sql += " WHERE id=:shid"
        try:
            _arcade(sql, params, target, kind="command")
        except Exception as e:
            print("[pages.sheets] save failed:", e)
            return {"ok": False, "error": "save failed"}
        return {"ok": True, "rev": new_rev, "updated_at": now}


def rename_sheet(sheet_id, title, target=None):
    target = ensure_schema(target)
    r = _sheet_row(sheet_id, target)
    if not r:
        return {"ok": False, "error": "not_found"}
    page = _page_row(r.get("page_id") or "", target)
    if page is None or not _store._can_see(page):
        return {"ok": False, "error": "forbidden"}
    if not _store._can_edit(page):
        return {"ok": False, "error": "read_only"}
    try:
        _arcade(f"UPDATE {_SHEETS} SET title=:shtitle, updated_at=:shup WHERE id=:shid",
                {"shtitle": str(title or "")[:200], "shup": _now(), "shid": sheet_id}, target, kind="command")
    except Exception as e:
        print("[pages.sheets] rename failed:", e)
        return {"ok": False, "error": "save failed"}
    return {"ok": True, "title": str(title or "")[:200]}


# ── page-lifecycle hooks (called from store, lazily, to avoid a circular import) ──────────────────
def clone_for_page(src_page_id, dst_page_id, target=None):
    """Copy every sheet of `src_page_id` to `dst_page_id`, returning {old_sheet_id: new_sheet_id}.

    Page duplication re-mints block ids but the block's `sheet_id` is a REFERENCE — copying it
    verbatim would leave two pages editing ONE workbook, so the copy silently writes through to the
    original. `store.duplicate_page` remaps through this map instead."""
    target = ensure_schema(target)
    mapping = {}
    try:
        rows = _arcade(f"SELECT id, title, workbook FROM {_SHEETS} WHERE page_id=:pid",
                       {"pid": src_page_id}, target) or []
    except Exception as e:
        print("[pages.sheets] clone read failed:", e)
        return mapping
    now = _now()
    for r in rows[:SHEET_MAX_PER_PAGE]:
        old = r.get("id")
        if not old:
            continue
        doc = {"id": f"sh_{uuid.uuid4().hex[:16]}", "page_id": dst_page_id,
               "workspace_id": _active_workspace_id(), "title": r.get("title") or "",
               "workbook": r.get("workbook") if isinstance(r.get("workbook"), str) else "{}",
               "rev": 1, "created_at": now, "updated_at": now, "created_by": _author()}
        try:
            _arcade(f"INSERT INTO {_SHEETS} CONTENT :doc", {"doc": doc}, target, kind="command")
            mapping[old] = doc["id"]
        except Exception as e:
            print("[pages.sheets] clone failed:", e)
    return mapping


def delete_for_pages(page_ids, target=None):
    """Cascade: drop every workbook belonging to the deleted pages (store.delete_page already
    computed the subtree closure)."""
    if not page_ids:
        return
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_SHEETS} WHERE page_id IN :ids", {"ids": list(page_ids)}, target, kind="command")
    except Exception as e:
        print("[pages.sheets] cascade delete failed:", e)
