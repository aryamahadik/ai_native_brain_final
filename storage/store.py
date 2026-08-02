"""storage.store — ArcadeDB client + schema + the workspace file registry (virtual file system).

Self-contained (loads .env so import order vs server.py never matters). Every read/write targets the
ACTIVE workspace's DB (auth.context contextvar), falling back to global atmos when unscoped — the
same pattern as activity.store / meetings.store.

TWO document types, NO indexes (reads scan + sort; the per-workspace registry is small and capped):
  • storage_folders — the folder tree. id · name · parent_id · kind · auto · icon · seq · created_at.
  • storage_items   — one registered file. id · name · ext · mime · file_kind · source · source_id ·
                      folder_id · size_bytes (VIRTUAL — reported size, no bytes on disk) · content_ref
                      (pointer to where the real content lives: an initiative file id, a page id, a
                      chat message id, a URL …) · preview (optional tiny text) · starred · deleted
                      (soft-delete) · created_by* (actor) · seq · created_at · updated_at · meta(json).

PROTOTYPE SAFETY: we NEVER write the original bytes. `size_bytes` is virtual; a hard cap
(STORAGE_PREVIEW_CAP) bounds the only inline text we keep (a preview), so the DB itself stays tiny.
"""
import os
import json
import time
import copy
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx

from brain import arcade   # pooled, keep-alive, retrying ArcadeDB client (see _arcade)
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover — storage is best-effort
    _ws_context = None

STORAGE_ENABLED = os.environ.get("STORAGE_ENABLED", "1") != "0"
_ITEMS = "storage_items"
_FOLDERS = "storage_folders"
_READ_CAP = int(os.environ.get("STORAGE_READ_CAP", "5000"))
_PREVIEW_CAP = int(os.environ.get("STORAGE_PREVIEW_CAP", "1200"))   # max chars of inline preview text
# Direct UPLOADS store their bytes (base64) so they can be viewed + downloaded. Capped so the prototype
# DB never bloats — a file over the cap is still indexed (metadata) but its bytes aren't kept (no
# download). Files registered from OTHER surfaces never carry bytes (their content lives in its source).
_BLOB_CAP = int(os.environ.get("STORAGE_BLOB_CAP", str(25 * 1024 * 1024)))   # 25 MB default

# ── usage-stats cache (see `stats`) ───────────────────────────────────────────
# Keyed on (workspace db, scope, generation). `_stats_gen` is bumped by `_touch_stats` on every write
# that can change a count or a size, so a mutation invalidates instantly and the meter is never stale
# after an upload. The TTL only bounds a change made outside this process.
_stats_cache = {}
_stats_gen = {}
_STATS_TTL = float(os.environ.get("STORAGE_STATS_TTL", "60"))
_STATS_CACHE_MAX = 64


def _touch_stats(target):
    """Invalidate the usage cache for one workspace. Called by every size/count-changing write."""
    try:
        _stats_gen[target] = _stats_gen.get(target, 0) + 1
    except Exception:
        pass

# ── source → the auto-created top-level system folder it lives under ──────────
# (name, kind, icon). `kind` doubles as the folder's stable slug so re-registration is idempotent.
SYSTEM_FOLDERS = {
    "recording":  ("Recordings",        "recordings", "i-play"),
    "initiative": ("Initiatives",       "initiatives", "i-star"),
    "report":     ("Reports",           "reports",     "i-chart"),
    "chat":       ("Chat attachments",  "chat",        "i-spark"),
    "page":       ("Pages",             "pages",       "i-file"),
    "scrape":     ("Web scrapes",       "scrapes",     "i-layers"),
    "transcript": ("Recordings",        "recordings",  "i-play"),
    "upload":     ("Uploads",           "uploads",     "i-upload"),
}

# coarse file_kind from an extension/mime (drives the icon + the usage breakdown)
_KIND_BY_EXT = {
    "pdf": "pdf", "doc": "doc", "docx": "doc", "txt": "doc", "md": "doc", "rtf": "doc", "odt": "doc",
    "csv": "sheet", "xls": "sheet", "xlsx": "sheet", "tsv": "sheet",
    "ppt": "slides", "pptx": "slides", "key": "slides",
    "png": "image", "jpg": "image", "jpeg": "image", "gif": "image", "webp": "image", "svg": "image", "heic": "image",
    "mp4": "video", "mov": "video", "webm": "video", "mkv": "video", "avi": "video",
    "mp3": "audio", "wav": "audio", "m4a": "audio", "aac": "audio", "ogg": "audio", "flac": "audio",
    "zip": "archive", "tar": "archive", "gz": "archive", "rar": "archive", "7z": "archive",
    "json": "code", "js": "code", "ts": "code", "py": "code", "html": "code", "css": "code", "xml": "code", "yaml": "code", "yml": "code",
}


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_user():
    try:
        return _ws_context.active_user() if _ws_context else None
    except Exception:
        return None


def _active_ws_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _arcade(sql, params, target, kind="query"):
    """One DB round-trip, through brain.arcade's POOLED keep-alive client.

    This used to be a bare `httpx.post(...)`, which opens a NEW TCP connection + HTTP Basic auth
    handshake for EVERY query and throws it away. brain/arcade.py's own header already documents that
    trap ("the old per-call httpx.post opened and tore down a TCP connection on EVERY call (~50ms
    wasted/call)") — that module was fixed long ago; these per-package copies never were. MEASURED, same
    query/same DB, bare vs pooled: 1 thread 48ms -> 2ms, 8 threads 869ms -> 34ms, 32 threads 4036ms ->
    59ms (69x). The handshakes pile up under concurrency, which is why a page-load burst of API calls
    crawled while each endpoint was fast on its own.
    Drop-in: `_post` returns `j.get("result", [])` — byte-identical to the old `r.json().get(...)` — and
    every caller here catches bare Exception, so ArcadeError vs HTTPStatusError changes nothing. Also
    inherits the transient-conflict retry for free."""
    return (arcade.command_on(target, sql, params) if kind == "command"
            else arcade.query_on(target, sql, params))


# ── schema (idempotent, tracked per target DB; no index) ──────────────────────
_ready = set()
_lock = threading.Lock()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_FOLDERS} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_ITEMS} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[storage] ensure_schema failed:", e)
    return target


def _ext_of(name):
    n = (name or "").strip()
    if "." in n and not n.endswith("."):
        return n.rsplit(".", 1)[1].lower()[:12]
    return ""


def _file_kind(ext, mime):
    if ext and ext in _KIND_BY_EXT:
        return _KIND_BY_EXT[ext]
    m = (mime or "").lower()
    for head, k in (("image/", "image"), ("video/", "video"), ("audio/", "audio"), ("text/", "doc")):
        if m.startswith(head):
            return k
    if "pdf" in m:
        return "pdf"
    if "sheet" in m or "excel" in m or "csv" in m:
        return "sheet"
    if "presentation" in m or "powerpoint" in m:
        return "slides"
    return "file"


def _actor():
    a = _active_user() or {}
    email = (a.get("email") or "").strip()
    return {
        "id": a.get("id") or a.get("user_id") or "",
        "name": (a.get("name") or "").strip() or (email.split("@")[0] if email else "Someone"),
        "email": email,
        "avatar": a.get("avatar") or "",
    }


# ── folders ───────────────────────────────────────────────────────────────────
def _find_folder(target, parent_id, name=None, kind=None):
    where = ["parent_id = :pid"]
    params = {"pid": parent_id or ""}
    # SYSTEM folders are keyed by their stable kind/slug (idempotent); USER folders are keyed by NAME
    # (so two differently-named user folders never collide — the multi-folder bug).
    if kind and kind != "user":
        where.append("kind = :k")
        params["k"] = kind
    elif name is not None:
        where.append("name = :nm")
        params["nm"] = name
    else:
        return None
    try:
        rows = _arcade(f"SELECT FROM {_FOLDERS} WHERE {' AND '.join(where)} LIMIT 1", params, target)
        return rows[0] if rows else None
    except Exception:
        return None


def ensure_folder(target, name, *, parent_id="", kind=None, auto=True, icon="i-folder"):
    """Idempotently get-or-create a folder. Keyed by (parent_id, kind) when a kind is given (so the
    system folders are stable), else by (parent_id, name). Returns the folder id."""
    ensure_schema(target)   # the folder/item TYPEs must exist before any folder SELECT/INSERT
    existing = _find_folder(target, parent_id, name=name, kind=kind)
    if existing:
        return existing.get("id")
    fid = "fld_" + uuid.uuid4().hex[:14]
    doc = {
        "id": fid, "name": (name or "Folder")[:160], "parent_id": parent_id or "",
        "kind": kind or "user", "auto": bool(auto), "icon": icon or "i-folder",
        "seq": int(time.time() * 1_000_000), "created_at": _now(),
    }
    try:
        _arcade(f"INSERT INTO {_FOLDERS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[storage] ensure_folder failed:", e)
        return ""
    return fid


def _system_folder(target, source):
    name, kind, icon = SYSTEM_FOLDERS.get(source, ("Uploads", "uploads", "i-upload"))
    return ensure_folder(target, name, parent_id="", kind=kind, auto=True, icon=icon)


def _resolve_folder_path(target, source, folder_path):
    """Resolve [<sub1>, <sub2>, …] under the source's system folder; auto-creating each level.
    Returns the leaf folder id (the system folder itself when folder_path is empty)."""
    parent = _system_folder(target, source)
    for seg in (folder_path or []):
        seg = (seg or "").strip()
        if not seg:
            continue
        parent = ensure_folder(target, seg, parent_id=parent, kind="user", auto=True, icon="i-folder")
    return parent


# ── register (the fire-and-forget write other packages call) ──────────────────
def _insert_item(target, doc):
    try:
        ensure_schema(target)
        _arcade(f"INSERT INTO {_ITEMS} CONTENT :doc", {"doc": doc}, target, kind="command")
        _touch_stats(target)   # a new file changes the usage meter — drop the cached total now
    except Exception as e:
        print("[storage] insert item failed:", e)


def register(name, *, source="upload", source_id="", size_bytes=0, mime="", content_ref="",
             preview="", folder_path=None, starred=False, meta=None, db=None, sync=False,
             content_b64=None, search_text=""):
    """Register ONE file in the workspace registry. FIRE-AND-FORGET (best-effort; resolves the actor +
    target DB in the caller's request context, then inserts on a daemon thread). Never raises.

    name        — display filename (carries the extension).
    source      — chat | initiative | report | recording | transcript | page | scrape | upload.
    source_id   — id of the underlying object (initiative file id, page id, chat msg id, meeting id …).
    size_bytes  — the file's REPORTED size (virtual; no bytes stored).
    content_ref — a pointer to where the real content lives (id / url / path-string). NOT bytes.
    preview     — optional tiny text snippet (hard-capped) for the Quick Look panel.
    folder_path — optional sub-folder names under the source's system folder (auto-created).

    Returns the item id when sync=True, else "" (the write is async).
    """
    if not STORAGE_ENABLED:
        return ""
    try:
        target = db or _active_db() or ARCADE_DB
        ext = _ext_of(name)
        actor = _actor()
        iid = "fil_" + uuid.uuid4().hex[:16]
        # Idempotency: a re-register of the same (source, source_id) updates rather than duplicates.
        if source_id:
            try:
                ensure_schema(target)
                _arcade(f"DELETE FROM {_ITEMS} WHERE source=:s AND source_id=:sid AND (deleted IS NULL OR deleted=false)",
                        {"s": source, "sid": str(source_id)}, target, kind="command")
            except Exception:
                pass
        folder_id = _resolve_folder_path(target, source, folder_path)
        # Decide ONCE what bytes we keep, so the stored blob and the `has_content` flag can never
        # disagree (see the note on those two keys below).
        _kept_b64 = (content_b64 if (isinstance(content_b64, str) and content_b64
                                     and len(content_b64) <= int(_BLOB_CAP * 1.4)) else "")
        doc = {
            "id": iid,
            "name": (name or "Untitled")[:240],
            "ext": ext,
            "mime": (mime or "")[:120],
            "file_kind": _file_kind(ext, mime),
            "source": source,
            "source_id": str(source_id or ""),
            "folder_id": folder_id or "",
            "size_bytes": max(0, int(size_bytes or 0)),
            "content_ref": str(content_ref or "")[:600],
            "preview": (preview or "")[:_PREVIEW_CAP],
            "starred": bool(starred),
            "deleted": False,
            "created_by": actor,
            "created_by_id": str((actor or {}).get("id") or ""),   # flat, for per-user (own-uploads) scoping
            "workspace_id": _active_ws_id(),
            "seq": int(time.time() * 1_000_000),
            "created_at": _now(),
            "updated_at": _now(),
            "meta": json.dumps(meta or {}),
            # the bytes (base64) ONLY for a direct upload under the cap → enables view + download.
            #
            # `has_content` MUST be computed from what we actually STORED, not from the argument. It
            # was `bool(content_b64)` — the pre-cap variable — so a file over the blob cap wrote an
            # EMPTY blob while advertising `has_content: true`. Everything downstream believes that
            # flag: `chat_attachment_get` copies it to `has_bytes`, the chat preview panel then emits
            # an <img>/<iframe> for it, and `storage_download` (having no bytes) falls through to its
            # "serve the text preview" branch — HTTP 200, `text/plain`, i.e. a BROKEN IMAGE rather
            # than an honest "no preview kept for this file".
            "content_b64": _kept_b64,
            "has_content": bool(_kept_b64),
            # full extracted text of the CONTENT (pdf/docx/…) — what makes search find words
            # INSIDE a document, not just its filename. Capped by the extractor.
            "search_text": (search_text or "")[:60000],
        }
        if sync:
            _insert_item(target, doc)
            return iid
        threading.Thread(target=_insert_item, args=(target, doc), daemon=True).start()
        return iid
    except Exception as e:
        print("[storage] register failed:", e)
        return ""


def register_for(db, name, **kw):
    """Register into a SPECIFIC workspace DB (e.g. a meeting recording into the meeting's own ws db)."""
    kw["db"] = db
    return register(name, **kw)


def unregister_source(source, source_id, *, db=None):
    """Soft-delete the registry item(s) for an underlying object that was deleted elsewhere."""
    if not STORAGE_ENABLED or not source_id:
        return
    target = db or _active_db() or ARCADE_DB
    try:
        ensure_schema(target)
        _arcade(f"UPDATE {_ITEMS} SET deleted=true, updated_at=:u WHERE source=:s AND source_id=:sid",
                {"u": _now(), "s": source, "sid": str(source_id)}, target, kind="command")
        _touch_stats(target)
    except Exception as e:
        print("[storage] unregister failed:", e)


# ── reads (for the Storage section) ───────────────────────────────────────────
def _shape_item(r):
    meta = r.get("meta")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {}
    cb = r.get("created_by") or {}
    if not isinstance(cb, dict):
        cb = {}
    return {
        "id": r.get("id"),
        "name": r.get("name") or "Untitled",
        "ext": r.get("ext") or "",
        "mime": r.get("mime") or "",
        "file_kind": r.get("file_kind") or "file",
        "source": r.get("source") or "upload",
        "source_id": r.get("source_id") or "",
        "folder_id": r.get("folder_id") or "",
        "size_bytes": int(r.get("size_bytes") or 0),
        "content_ref": r.get("content_ref") or "",
        "preview": r.get("preview") or "",
        "starred": bool(r.get("starred")),
        # `content_len` is what a PROJECTED read carries in place of the bytes themselves (see
        # _LIST_COLS). Accepting all three keeps this shaper correct for a projected row and for a
        # whole-document one, so no caller has to know which kind of row it is holding.
        "has_content": bool(r.get("has_content") or r.get("content_b64") or r.get("content_len")),
        "created_by": {"id": cb.get("id"), "name": cb.get("name"), "email": cb.get("email"), "avatar": cb.get("avatar") or ""},
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
        "meta": meta or {},
    }


# The METADATA columns — everything get_content returns EXCEPT `content_b64`. Projected explicitly
# (the initiatives/files.py _LIST_COLS pattern) because `SELECT FROM` pulls the WHOLE document, and
# `content_b64` is up to ~34 MB of base64 per row (STORAGE_BLOB_CAP × 4/3). A thumbnail request that
# hits the in-process raster cache needs NONE of those bytes, so reading them first turned a 60-tile
# grid into ~2 GB of pointless traffic. `created_by` is included because _forbidden_item reads the
# nested id for legacy rows that predate the flat `created_by_id`.
# `content_b64.length()` (not the column) is deliberate: `has_content` alone would be wrong for any
# row written before that flag existed, and _shape_item has always derived it as
# `has_content OR content_b64`. The length is computed server-side, so we learn "are there bytes"
# without shipping a single one of them.
_META_COLS = ("id, name, mime, ext, file_kind, source, content_ref, preview, "
              "workspace_id, created_by_id, created_by, deleted, has_content, "
              "content_b64.length() as content_len")

# The LIST columns — exactly the fields `_shape_item` reads, and nothing else.
#
# THIS IS WHY OPENING STORAGE PINNED A CORE. The listing used a bare `SELECT FROM`, which returns the
# WHOLE document — including `content_b64`, up to ~33 MB of base64 per row (_BLOB_CAP × 4/3). A page
# is 60 rows by default and up to 500, so a single visit to the section could ask the database to
# serialise, ship and JSON-parse a couple of GIGABYTES of file content, only for `_shape_item` to
# throw every byte of it away. The comment above `_META_COLS` already worked this out for thumbnails;
# the listing simply never adopted it. Measured on a small real workspace (49 rows, ~4 MB of files):
# 3,784,384 bytes of base64 and 0.331s for one page, against 0 bytes and 0.112s projected — and that
# gap grows in direct proportion to how large the files are.
#
# `seq` is here because it is the default sort key: ORDER BY a column that is not in the projection is
# not portable, and losing the sort silently would be worse than the cost of one integer.
_LIST_COLS = ("id, name, ext, mime, file_kind, source, source_id, folder_id, size_bytes, "
              "content_ref, preview, starred, has_content, created_by, created_at, updated_at, "
              "meta, seq, content_b64.length() as content_len")


def get_meta(item_id, target=None):
    """Fetch one item's METADATA only — the same shape as get_content but WITHOUT `content_b64`
    (plus `has_content`, so a caller can tell "row carries bytes" from "must ask a resolver").
    Returns None when the row doesn't exist."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT {_META_COLS} FROM {_ITEMS} WHERE id = :id LIMIT 1", {"id": item_id}, target)
        if not rows:
            return None
        r = rows[0]
        cb = r.get("created_by")
        owner_id = r.get("created_by_id") or ((cb or {}).get("id") if isinstance(cb, dict) else "") or ""
        return {
            "id": r.get("id"), "name": r.get("name") or "file", "mime": r.get("mime") or "",
            "ext": r.get("ext") or "", "file_kind": r.get("file_kind") or "file",
            "source": r.get("source") or "", "content_ref": r.get("content_ref") or "",
            "preview": r.get("preview") or "",
            "workspace_id": r.get("workspace_id") or "",
            "created_by": cb if isinstance(cb, dict) else {},
            "created_by_id": str(owner_id or ""),
            "has_content": bool(r.get("has_content") or int(r.get("content_len") or 0) > 0),
            "deleted": bool(r.get("deleted")),
        }
    except Exception:
        return None


def get_content(item_id, target=None):
    """Fetch one item WITH its stored bytes (for view/download). Returns {name,mime,ext,file_kind,source,
    content_ref,preview,content_b64,workspace_id,created_by_id,deleted} or None. Kept separate from
    get_item so list/detail reads stay light. The read already targets the ACTIVE workspace's DB
    (contextvar), so a cross-workspace item is invisible; `workspace_id` + `created_by_id` are surfaced
    for a defense-in-depth authz/ownership check at the route layer (SEC-036) WITHOUT a second get_item()
    read on the download path. Legacy rows with no `workspace_id`/flat `created_by_id` resolve as "" (the
    owner id falls back to the nested created_by.id; caller treats "" as active-scope — backward
    compatible, no migration)."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_ITEMS} WHERE id = :id LIMIT 1", {"id": item_id}, target)
        if not rows:
            return None
        r = rows[0]
        cb = r.get("created_by")
        owner_id = r.get("created_by_id") or ((cb or {}).get("id") if isinstance(cb, dict) else "") or ""
        return {
            "id": r.get("id"), "name": r.get("name") or "file", "mime": r.get("mime") or "",
            "ext": r.get("ext") or "", "file_kind": r.get("file_kind") or "file",
            "source": r.get("source") or "", "content_ref": r.get("content_ref") or "",
            "preview": r.get("preview") or "", "content_b64": r.get("content_b64") or "",
            "workspace_id": r.get("workspace_id") or "",
            "created_by_id": str(owner_id or ""),
            "deleted": bool(r.get("deleted")),
        }
    except Exception:
        return None


def _shape_folder(r):
    return {
        "id": r.get("id"),
        "name": r.get("name") or "Folder",
        "parent_id": r.get("parent_id") or "",
        "kind": r.get("kind") or "user",
        "auto": bool(r.get("auto")),
        "icon": r.get("icon") or "i-folder",
        "created_at": r.get("created_at"),
    }


def list_folders(target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_FOLDERS} ORDER BY seq ASC LIMIT {_READ_CAP}", None, target)
    except Exception as e:
        print("[storage] list_folders failed:", e)
        return []
    # cheap per-folder item counts in ONE group-by (drives the tile sub-labels)
    counts = {}
    try:
        for r in _arcade(f"SELECT folder_id, count(*) as c FROM {_ITEMS} "
                         f"WHERE (deleted IS NULL OR deleted=false) GROUP BY folder_id LIMIT 100000", None, target):
            counts[r.get("folder_id") or ""] = int(r.get("c") or 0)
    except Exception:
        pass
    return [{**_shape_folder(r), "count": counts.get(r.get("id"), 0)} for r in rows]


def list_items(*, folder_id=None, source=None, file_kind=None, starred=None, q=None,
                sort="recent", page=1, page_size=60, target=None, own_user_id=None, share_sources=None):
    """One page of (non-deleted) items, filtered + sorted. Returns {rows,total,page,total_pages,has_more}.
    own_user_id: when set, return that user's own uploads (per-user isolation for non-admins).
    share_sources: sources that are workspace-SHARED and visible to everyone (e.g. ['initiative']) — a
    non-admin sees their own uploads PLUS any file from these sources."""
    target = ensure_schema(target)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 60), 500))
    where = ["(deleted IS NULL OR deleted = false)"]
    params = {}
    if folder_id == "__root__":
        where.append("(folder_id IS NULL OR folder_id = '')")   # Home: loose files only (none in a folder)
    elif folder_id:
        where.append("folder_id = :fid")
        params["fid"] = folder_id
    if source and source != "all":
        where.append("source = :src")
        params["src"] = source
    if file_kind and file_kind != "all":
        where.append("file_kind = :fk")
        params["fk"] = file_kind
    if starred:
        where.append("starred = true")
    if own_user_id:
        _shared = [str(s) for s in (share_sources or []) if str(s).replace("_", "").isalnum()]
        if _shared:
            _lit = ", ".join(f"'{s}'" for s in _shared)
            where.append(f"(created_by_id = :own OR source IN [{_lit}])")   # own uploads + shared (initiative) files
        else:
            where.append("created_by_id = :own")
        params["own"] = str(own_user_id)
    term = (q or "").strip()
    if term:
        # Drive-grade matching: the query is TOKENIZED and every word must match SOMEWHERE in the
        # file (name · extension · preview snippet · full extracted content). A single
        # `%quarterly report%` substring only matched that exact word ORDER, so any multi-word
        # search looked dead. ArcadeDB LIKE is case-sensitive → lowercase both sides (§0aa); a row
        # missing `search_text` is safe — a method call on an absent property is simply no-match
        # (verified live), so legacy rows still match by name/preview until the backfill lands.
        words = [w for w in term.lower().split() if w][:6]
        for i, w in enumerate(words):
            params[f"q{i}"] = f"%{w}%"
            where.append(f"(name.toLowerCase() LIKE :q{i} OR ext.toLowerCase() LIKE :q{i}"
                         f" OR preview.toLowerCase() LIKE :q{i} OR search_text.toLowerCase() LIKE :q{i})")
    clause = " WHERE " + " AND ".join(where)
    order = {
        "recent": "seq DESC", "oldest": "seq ASC",
        "name": "name ASC", "name_desc": "name DESC",
        "size": "size_bytes DESC", "size_asc": "size_bytes ASC",
    }.get(sort, "seq DESC")

    total = 0
    try:
        cr = _arcade(f"SELECT count(*) as c FROM {_ITEMS}{clause}", params, target)
        total = int((cr[0] or {}).get("c", 0)) if cr else 0
    except Exception as e:
        print("[storage] count failed:", e)
    rows = []
    try:
        skip = (page - 1) * page_size
        rows = _arcade(
            f"SELECT {_LIST_COLS} FROM {_ITEMS}{clause} ORDER BY {order} SKIP :skip LIMIT :lim",
            {**params, "skip": skip, "lim": page_size}, target)
    except Exception as e:
        print("[storage] list_items failed:", e)
    total_pages = max(1, (total + page_size - 1) // page_size)
    return {
        "rows": [_shape_item(r) for r in rows],
        "total": total, "page": page, "page_size": page_size,
        "total_pages": total_pages, "has_more": page < total_pages,
    }


def get_item(item_id, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_ITEMS} WHERE id = :id LIMIT 1", {"id": item_id}, target)
        return _shape_item(rows[0]) if rows else None
    except Exception:
        return None


def duplicate_item(item_id, folder_id=None, target=None):
    """Copy ONE registry row (bytes included) as a new item — the backend for ⌘C/⌘V in Storage.

    Copies the RAW row rather than going through `register()` on purpose: register() is keyed for
    idempotent re-registration and would DELETE the original whenever (source, source_id) matched.
    The copy therefore drops `source_id` and is re-sourced as an `upload`, so it is a standalone
    file that can never collide with, or evict, the row it was copied from.
    """
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_ITEMS} WHERE id = :id LIMIT 1", {"id": item_id}, target)
        if not rows:
            return None
        src = dict(rows[0])
        src.pop("@rid", None); src.pop("@type", None); src.pop("@cat", None)
        iid = "fil_" + uuid.uuid4().hex[:16]
        now = _now()
        name = str(src.get("name") or "Untitled")
        stem, dot, ext = name.rpartition(".")
        copy_name = (f"{stem} (copy).{ext}" if dot else f"{name} (copy)")[:240]
        doc = {
            **src,
            "id": iid,
            "name": copy_name,
            "source": "upload",
            "source_id": "",                       # never inherit the idempotency key (see above)
            "folder_id": (folder_id if folder_id is not None else src.get("folder_id")) or "",
            "starred": False,
            "deleted": False,
            "created_by": _actor(),
            "created_by_id": str((_actor() or {}).get("id") or ""),
            "workspace_id": _active_ws_id(),
            "seq": int(time.time() * 1_000_000),
            "created_at": now,
            "updated_at": now,
        }
        _insert_item(target, doc)
        return get_item(iid, target)
    except Exception as e:
        print("[storage] duplicate failed:", e)
        return None


def usage_bytes(target=None):
    """Total virtual bytes used in this workspace (non-deleted)."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT sum(size_bytes) as s FROM {_ITEMS} WHERE (deleted IS NULL OR deleted=false)", None, target)
        return int((rows[0] or {}).get("s") or 0) if rows else 0
    except Exception:
        return 0


def stats(target=None, own_user_id=None):
    """Usage breakdown for the quota meter: total bytes + counts/bytes by source and by file_kind.
    own_user_id: when set, count ONLY that user's own uploads (per-user isolation for non-admins).

    CACHED, because this is a whole-table scan (up to 200,000 rows) that runs every time anyone opens
    Storage or the header meter refreshes — and its answer only changes when a file is written. The
    cache is keyed on a per-workspace GENERATION counter that every mutation bumps, so an upload or a
    delete invalidates it immediately rather than leaving the meter wrong for a TTL; the TTL is only a
    backstop for a change this process did not make (another worker, a direct DB edit).
    The key includes `own_user_id`: a member's own-uploads figure and the workspace total are
    different numbers, and serving one for the other would leak how much everyone else has stored."""
    target = ensure_schema(target)
    ck = (target, str(own_user_id or ""), _stats_gen.get(target, 0))
    hit = _stats_cache.get(ck)
    if hit and (time.time() - hit[0]) < _STATS_TTL:
        return copy.deepcopy(hit[1])          # a copy: callers mutate the dict they are handed
    out = {"total_bytes": 0, "total_items": 0, "by_source": {}, "by_kind": {}}
    try:
        _w = "(deleted IS NULL OR deleted=false)"
        _p = None
        if own_user_id:
            _w += " AND created_by_id = :own"
            _p = {"own": str(own_user_id)}
        rows = _arcade(
            f"SELECT source, file_kind, size_bytes FROM {_ITEMS} WHERE {_w} LIMIT 200000",
            _p, target)
        for r in rows:
            sz = int(r.get("size_bytes") or 0)
            out["total_bytes"] += sz
            out["total_items"] += 1
            s = r.get("source") or "upload"
            k = r.get("file_kind") or "file"
            bs = out["by_source"].setdefault(s, {"count": 0, "bytes": 0})
            bs["count"] += 1; bs["bytes"] += sz
            bk = out["by_kind"].setdefault(k, {"count": 0, "bytes": 0})
            bk["count"] += 1; bk["bytes"] += sz
    except Exception as e:
        print("[storage] stats failed:", e)
        return out                            # never cache a failure — it would stick for the whole TTL
    if len(_stats_cache) > _STATS_CACHE_MAX:  # a generation bump leaves the old key behind; don't grow forever
        _stats_cache.clear()
    _stats_cache[ck] = (time.time(), copy.deepcopy(out))
    return out


# ── mutations (rename / move / star / soft-delete; folder CRUD) ───────────────
def update_item(item_id, *, name=None, folder_id=None, starred=None, target=None):
    target = ensure_schema(target)
    sets, params = ["updated_at = :u"], {"u": _now(), "id": item_id}
    if name is not None:
        sets.append("name = :p_name"); params["p_name"] = name[:240]
    if folder_id is not None:
        sets.append("folder_id = :p_folder"); params["p_folder"] = folder_id
    if starred is not None:
        sets.append("starred = :p_star"); params["p_star"] = bool(starred)
    try:
        _arcade(f"UPDATE {_ITEMS} SET {', '.join(sets)} WHERE id = :id", params, target, kind="command")
        _touch_stats(target)   # a move changes the per-folder counts the meter reports
        return True
    except Exception as e:
        print("[storage] update_item failed:", e)
        return False


def delete_item(item_id, *, hard=False, target=None):
    target = ensure_schema(target)
    try:
        if hard:
            _arcade(f"DELETE FROM {_ITEMS} WHERE id = :id", {"id": item_id}, target, kind="command")
        else:
            _arcade(f"UPDATE {_ITEMS} SET deleted=true, updated_at=:u WHERE id = :id",
                    {"u": _now(), "id": item_id}, target, kind="command")
        _touch_stats(target)
        return True
    except Exception as e:
        print("[storage] delete_item failed:", e)
        return False


def create_folder(name, parent_id="", target=None):
    """Explicit user 'New folder' — ALWAYS inserts a fresh folder (never idempotent), so you can create
    as many as you like and rename each. (ensure_folder stays idempotent for the auto system folders.)"""
    target = ensure_schema(target)
    fid = "fld_" + uuid.uuid4().hex[:14]
    doc = {
        "id": fid, "name": (name or "Folder")[:160], "parent_id": parent_id or "",
        "kind": "user", "auto": False, "icon": "i-folder",
        "seq": int(time.time() * 1_000_000), "created_at": _now(),
    }
    try:
        _arcade(f"INSERT INTO {_FOLDERS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[storage] create_folder failed:", e)
        return ""
    return fid


def rename_folder(folder_id, name, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_FOLDERS} SET name = :p_name WHERE id = :id",
                {"p_name": (name or "Folder")[:160], "id": folder_id}, target, kind="command")
        return True
    except Exception as e:
        print("[storage] rename_folder failed:", e)
        return False


# ── search-text backfill (one-shot per DB per process) ───────────────────────
# Existing uploads predate content search — they carry bytes but no `search_text`, so a word
# inside an already-uploaded PDF/DOCX finds nothing. First time a workspace's storage is listed,
# a daemon thread extracts text for those rows (bounded batch; idempotent — rows get search_text
# set, even to '' when unsupported, so they are never re-scanned).
_backfilled = set()
_BACKFILL_MAX = int(os.environ.get("STORAGE_BACKFILL_MAX", "300"))


def backfill_search_text_async(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _backfilled:
        return
    _backfilled.add(target)
    threading.Thread(target=_backfill_search_text, args=(target,), daemon=True).start()


def _backfill_search_text(target):
    try:
        from . import extract
        import base64 as _b64
        rows = _arcade(
            f"SELECT id, name, mime, content_b64 FROM {_ITEMS} "
            f"WHERE has_content = true AND search_text IS NULL LIMIT {_BACKFILL_MAX}",
            None, target)
        done = 0
        for r in rows:
            try:
                raw = _b64.b64decode(r.get("content_b64") or "")
            except Exception:
                raw = b""
            text = extract.extract_text(raw, r.get("name") or "", r.get("mime") or "") if raw else ""
            _arcade(f"UPDATE {_ITEMS} SET search_text = :p_st WHERE id = :id",
                    {"p_st": text, "id": r.get("id")}, target, kind="command")
            done += 1
        if done:
            print(f"[storage] search-text backfill: {done} item(s) indexed in {target}")
    except Exception as e:                                       # noqa: BLE001
        print("[storage] search-text backfill failed:", e)


def delete_folder(folder_id, target=None):
    """Delete a folder (system or user). Its items are NOT deleted — they fall back to the root (folder_id
    cleared → they show under 'All files'); child folders move up to the root too. An auto system folder
    will re-create itself when new content of that kind next arrives."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_ITEMS} SET folder_id='' , updated_at=:u WHERE folder_id = :fid",
                {"u": _now(), "fid": folder_id}, target, kind="command")
        _arcade(f"UPDATE {_FOLDERS} SET parent_id='' WHERE parent_id = :fid", {"fid": folder_id}, target, kind="command")
        _arcade(f"DELETE FROM {_FOLDERS} WHERE id = :id", {"id": folder_id}, target, kind="command")
        return True
    except Exception as e:
        print("[storage] delete_folder failed:", e)
        return False
