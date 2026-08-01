"""pages.store — ArcadeDB store for user-authored NOTION-LIKE pages.

The Notion model, applied to our stack: a page is metadata + an ORDERED ARRAY OF TYPED BLOCKS (the same
flat `{id, type, text, …}` shape the initiatives file-pages already render, so one renderer serves both).
The block array is the SOURCE OF TRUTH (stored in ArcadeDB); vectors/AI search are a derived layer added
later — never the store. Per-workspace isolation via the auth.context contextvar, exactly like
initiatives.store. Two DOCUMENT types (no index — small per workspace):
  • `pages`        — one doc per page: id · workspace_id · owner · parent_id · title · icon · pos · archived · rev · ts
  • `page_blocks`  — one doc per page (id == page id): page_id · workspace_id · blocks[] · rev · updated_at

Save uses OPTIMISTIC CONCURRENCY (a monotonically-increasing `rev`): a stale full-array write is rejected
so a slow autosave flush can't clobber a newer edit. All writes are INSERT CONTENT / UPDATE SET with
NEUTRAL param names (avoid ArcadeDB reserved words / the `:name`,`order` SET traps).
"""
import os
import re
import json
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
ARCADE_AUTH = get_arcade_auth()  # fail-closed creds (no hardcoded default)

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_PAGES = "pages"
_BLOCKS = "page_blocks"
_COMMENTS = "page_comments"
_REVISIONS = "page_revisions"

# block types the editor + renderer support
BLOCK_TYPES = ("paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item",
               "numbered_list_item", "to_do", "toggle", "quote", "callout", "code", "divider",
               "table", "image", "bookmark", "database", "embed",
               "equation", "table_of_contents", "subpage", "synced", "columns",
               "initiative_view", "storage_file", "spreadsheet", "html_artifact")
_DB_PROP_TYPES = ("text", "number", "select", "status", "date", "checkbox", "url", "person", "multi_select",
                  "formula", "created_time", "last_edited_time", "email", "phone")
_EMBED_KINDS = ("initiative", "report", "chat", "teammate", "product", "launch", "meeting")
_TEXT_TYPES = ("paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item",
               "numbered_list_item", "to_do", "toggle", "quote", "callout", "code")
_MAX_BLOCKS = 5000

# version-history knobs — history is BOUNDED so the doc type stays small (project no-index rule).
REV_COALESCE_SEC = int(os.environ.get("PAGES_REV_COALESCE_SEC", "45"))  # same-author edits within this span collapse into 1 entry
REV_KEEP_MAX = int(os.environ.get("PAGES_REV_KEEP_MAX", "200"))         # keep at most N revisions/page
REV_KEEP_DAYS = int(os.environ.get("PAGES_REV_KEEP_DAYS", "30"))        # drop older than this…
REV_KEEP_MIN = int(os.environ.get("PAGES_REV_KEEP_MIN", "10"))         # …but always keep at least this many newest


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _active_user():
    try:
        return _ws_context.active_user() if _ws_context else None
    except Exception:
        return None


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


_ready = set()
_lock = threading.Lock()
_save_lock = threading.Lock()   # serialize block-array saves (rev read-modify-write)


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_PAGES} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_BLOCKS} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_COMMENTS} IF NOT EXISTS", None, target, kind="command")
            _arcade(f"CREATE DOCUMENT TYPE {_REVISIONS} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:  # pragma: no cover
            print("[pages] ensure_schema failed:", e)
    return target


def _int(v, d=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return d


def _initials(name):
    parts = (name or "?").strip().split()
    s = ((parts[0][:1] if parts else "") + (parts[1][:1] if len(parts) > 1 else "")).upper()
    return s or "?"


def _owner_fields():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": u.get("id") or u.get("user_id") or "", "name": display, "email": email,
            "avatar": u.get("avatar") or "", "initials": _initials(display)}


# ── block normalization (the SOURCE OF TRUTH shape; every block gets a stable id) ────────────────────
def _clean_block(b):
    if not isinstance(b, dict):
        return None
    t = b.get("type")
    if t not in BLOCK_TYPES:
        t = "paragraph"
    out = {"id": (str(b.get("id") or "").strip() or f"b_{uuid.uuid4().hex[:12]}")[:40], "type": t}
    depth = b.get("depth")
    if isinstance(depth, (int, float)) and depth > 0:
        out["depth"] = max(0, min(8, int(depth)))   # list / toggle nesting
    if t == "table":
        header = b.get("header") if isinstance(b.get("header"), list) else []
        rows = b.get("rows") if isinstance(b.get("rows"), list) else []
        out["header"] = [str(h)[:400] for h in header[:12]]
        out["rows"] = [[str(c)[:2000] for c in (r if isinstance(r, list) else [])[:12]] for r in rows[:300]]
    elif t == "database":
        # a Notion-like inline database: typed PROPERTIES (columns) + ROWS whose cells are keyed by prop id
        props = b.get("props") if isinstance(b.get("props"), list) else []
        cp = []
        for p in props[:40]:
            if not isinstance(p, dict):
                continue
            pt = p.get("type") if p.get("type") in _DB_PROP_TYPES else "text"
            cpp = {"id": (str(p.get("id") or "").strip() or f"c_{uuid.uuid4().hex[:8]}")[:40],
                   "name": str(p.get("name") or "Property")[:120], "type": pt}
            if pt in ("select", "status", "multi_select"):
                opts = p.get("options") if isinstance(p.get("options"), list) else []
                cpp["options"] = [{"id": (str(o.get("id") or "").strip() or f"o_{uuid.uuid4().hex[:6]}")[:40],
                                   "name": str(o.get("name") or "")[:80], "color": str(o.get("color") or "gray")[:16]}
                                  for o in opts[:50] if isinstance(o, dict)]
            if pt == "formula":
                cpp["formula"] = str(p.get("formula") or "")[:2000]
            if p.get("wrap"):
                cpp["wrap"] = True
            try:
                fz = int(p.get("width"))
                if 60 <= fz <= 1200:
                    cpp["width"] = fz
            except (TypeError, ValueError):
                pass
            cp.append(cpp)
        if not cp:
            cp = [{"id": "c_name", "name": "Name", "type": "text"}]
        out["props"] = cp
        valid_ids = {p["id"] for p in cp}
        rows = b.get("rows") if isinstance(b.get("rows"), list) else []
        cr = []
        for r in rows[:2000]:
            if not isinstance(r, dict):
                continue
            cells = r.get("cells") if isinstance(r.get("cells"), dict) else {}
            cleaned = {}
            for k, v in cells.items():
                if k not in valid_ids:
                    continue
                if isinstance(v, bool):
                    cleaned[k] = v
                elif isinstance(v, (int, float)):
                    cleaned[k] = v
                elif isinstance(v, list):
                    # person cells hold list-of-objects {id,name,avatar}; multi-select holds id strings
                    cl = []
                    for x in v[:50]:
                        if isinstance(x, dict):
                            cl.append({"id": str(x.get("id") or "")[:80], "name": str(x.get("name") or "")[:160],
                                       "avatar": str(x.get("avatar") or "")[:16]})
                        else:
                            cl.append(str(x)[:200])
                    cleaned[k] = cl
                else:
                    cleaned[k] = str(v or "")[:4000]
            row = {"id": (str(r.get("id") or "").strip() or f"r_{uuid.uuid4().hex[:10]}")[:40], "cells": cleaned}
            if r.get("created_at"):
                row["created_at"] = str(r.get("created_at"))[:40]
            if r.get("updated_at"):
                row["updated_at"] = str(r.get("updated_at"))[:40]
            cr.append(row)
        out["rows"] = cr
        out["dbtitle"] = str(b.get("dbtitle") or "")[:200]
        out["view"] = b.get("view") if b.get("view") in ("table", "board", "gallery", "list") else "table"
        # display/query config — filters · sorts · group · per-column aggregation · board grouping · freeze
        flt = b.get("filters") if isinstance(b.get("filters"), list) else []
        out["filters"] = [{"id": str(f.get("id") or "")[:40], "propId": str(f.get("propId") or "")[:40],
                           "op": str(f.get("op") or "")[:24], "value": (f.get("value") if not isinstance(f.get("value"), (dict,)) else "")}
                          for f in flt[:30] if isinstance(f, dict) and f.get("propId")]
        srt = b.get("sorts") if isinstance(b.get("sorts"), list) else []
        out["sorts"] = [{"propId": str(s.get("propId") or "")[:40], "dir": "desc" if s.get("dir") == "desc" else "asc"}
                        for s in srt[:8] if isinstance(s, dict) and s.get("propId")]
        if b.get("group"):
            out["group"] = str(b.get("group"))[:40]
        if b.get("boardGroup"):
            out["boardGroup"] = str(b.get("boardGroup"))[:40]
        if b.get("cardProp"):
            out["cardProp"] = str(b.get("cardProp"))[:40]
        calc = b.get("calc") if isinstance(b.get("calc"), dict) else {}
        out["calc"] = {str(k)[:40]: str(v)[:24] for k, v in list(calc.items())[:40]}
        try:
            fr = int(b.get("freeze"))
            if 0 <= fr <= 40:
                out["freeze"] = fr
        except (TypeError, ValueError):
            pass
    elif t == "embed":
        out["kind"] = b.get("kind") if b.get("kind") in _EMBED_KINDS else "initiative"
        out["ref_id"] = str(b.get("ref_id") or "")[:80]
        out["label"] = str(b.get("label") or "")[:300]
        out["meta"] = b.get("meta") if isinstance(b.get("meta"), dict) else {}
    elif t == "initiative_view":
        # a read-only LIVE dashboard of one initiative (renders aggregated counts-by-category fetched at
        # view time; stores ONLY the reference + a label snapshot — never any signal records)
        out["ref_id"] = str(b.get("ref_id") or "")[:80]
        out["label"] = str(b.get("label") or "")[:300]
    elif t == "storage_file":
        # a file attached FROM the Storage section — stores only the reference + light metadata (never the
        # bytes; the file lives in Storage). Viewable inline; "Open in Storage" deep-links to it.
        out["file_id"] = str(b.get("file_id") or "")[:80]
        out["name"] = str(b.get("name") or "")[:240]
        out["mime"] = str(b.get("mime") or "")[:120]
        out["file_kind"] = str(b.get("file_kind") or "")[:24]
        out["ext"] = str(b.get("ext") or "")[:16]
        out["source"] = str(b.get("source") or "")[:24]
        try:
            out["size_bytes"] = max(0, int(b.get("size_bytes") or 0))
        except (TypeError, ValueError):
            out["size_bytes"] = 0
    elif t == "spreadsheet":
        # A full Univer workbook. The block holds ONLY the reference + display chrome — the workbook
        # itself lives in `page_sheets` (pages/sheets.py explains why: revisions, the Yjs relay, and
        # the page-open payload would each carry the whole blob otherwise).
        out["sheet_id"] = str(b.get("sheet_id") or "")[:80]
        out["title"] = str(b.get("title") or "")[:200]
        try:
            h = int(b.get("height"))
            if 200 <= h <= 1600:
                out["height"] = h
        except (TypeError, ValueError):
            pass
    elif t == "divider":
        pass
    elif t == "equation":
        out["latex"] = str(b.get("latex") or "")[:4000]
    elif t == "table_of_contents":
        pass
    elif t == "subpage":
        out["page_id"] = str(b.get("page_id") or "")[:80]
        out["label"] = str(b.get("label") or "")[:300]
        out["icon"] = str(b.get("icon") or "")[:16]
    elif t == "synced":
        out["source_id"] = str(b.get("source_id") or "")[:80]
    elif t == "columns":
        pass
    elif t == "html_artifact":
        # A REFERENCE, never the document. The bytes live in `page_html_artifacts` (see
        # pages/html_artifacts.py for why: revisions copy the whole block array, and the Yjs relay
        # ships every non-`text` key as a whole value on each update).
        #
        # `""` and never None: `collab.Room.seed` SKIPS a None value, so the key would vanish from
        # the Y.Doc and then from the materialized array on the next snapshot — the block would
        # quietly lose its artifact and render as an empty frame.
        out["artifact_id"] = str(b.get("artifact_id") or "")[:64]
        out["title"] = str(b.get("title") or "")[:200]
        try:
            _h = int(b.get("height"))
            out["height"] = max(120, min(2000, _h))
        except (TypeError, ValueError):
            pass
    elif t == "image":
        out["url"] = str(b.get("url") or "")[:2000]
        out["caption"] = str(b.get("caption") or "")[:400]
    elif t == "bookmark":
        # A REAL link card, not a styled URL string: the unfurled page title/description/site plus the
        # favicon + preview image (GET /api/pages/unfurl fills them; every field is optional, so a
        # pre-existing bookmark — which only ever had url+title==url — still renders correctly).
        out["url"] = str(b.get("url") or "")[:2000]
        out["title"] = str(b.get("title") or "")[:300]
        out["description"] = str(b.get("description") or "")[:600]
        out["site"] = str(b.get("site") or "")[:200]
        out["favicon"] = str(b.get("favicon") or "")[:2000]
        out["image"] = str(b.get("image") or "")[:2000]
    else:   # text-bearing blocks
        out["text"] = str(b.get("text") or "")[:8000]
        if t == "to_do":
            out["checked"] = bool(b.get("checked"))
        if t == "toggle":
            out["collapsed"] = bool(b.get("collapsed"))
        if t == "code":
            out["language"] = str(b.get("language") or "")[:24]
        if t == "callout":
            out["icon"] = str(b.get("icon") or "💡")[:16]
        color = b.get("color")
        if isinstance(color, str) and color.strip():
            out["color"] = color.strip()[:24]   # text/highlight color token (e.g. "red", "bg-yellow")
    # COLUMN layout — blocks sharing a `row` id (and adjacent in the array) render side-by-side as columns,
    # each flexing to `span` of the row's width. Absent = a normal full-width block. Backward compatible.
    _row = b.get("row")
    if isinstance(_row, str) and _row.strip():
        out["row"] = _row.strip()[:48]
    # COLUMN within a row: blocks sharing the SAME (row, col) STACK vertically inside one column. Absent =
    # the block is its own single-block column (legacy). Must persist or stacking is lost on reload.
    _col = b.get("col")
    if isinstance(_col, str) and _col.strip():
        out["col"] = _col.strip()[:48]
    _span = b.get("span")
    if isinstance(_span, (int, float)) and not isinstance(_span, bool):
        out["span"] = max(1, min(12, round(float(_span))))
    # AI-PROVENANCE marker (e.g. "page_summary" / "page_actions"). The editor uses it to find the section
    # it generated last time so a re-run REPLACES it instead of stacking a second copy — which only works
    # if it survives a save, and this whitelist would otherwise drop it. A short opaque token, never shown.
    _ai = b.get("ai")
    if isinstance(_ai, str) and _ai.strip():
        out["ai"] = _ai.strip()[:32]
    # BACKGROUND TINT + ALIGNMENT. Both are set from the block menu / selection toolbar and both are
    # read back when the block renders (the editor applies them to the block body), but neither was
    # ever on this whitelist — so every save quietly dropped them and the formatting came back only
    # until the next reload. They are universal, not text-only: a table, an image or a callout can
    # carry a tint just as a paragraph can. Short opaque tokens, matched against the editor's own
    # palettes when rendered, so an unknown value is inert rather than injected anywhere.
    _bg = b.get("bg")
    if isinstance(_bg, str) and _bg.strip():
        out["bg"] = _bg.strip()[:24]
    _align = b.get("align")
    if _align in ("left", "center", "right"):
        out["align"] = _align
    return out


def normalize_blocks(blocks):
    out = []
    for b in (blocks or [])[:_MAX_BLOCKS]:
        cb = _clean_block(b)
        if cb:
            out.append(cb)
    if not out:
        out = [{"id": f"b_{uuid.uuid4().hex[:12]}", "type": "paragraph", "text": ""}]
    return out


# ── shaping ──────────────────────────────────────────────────────────────────────────────────────────
def _shape_page(r):
    return {
        "id": r.get("id"),
        "title": r.get("title") or "",
        "icon": r.get("icon") or "",
        "cover": r.get("cover") or "",
        "parent_id": r.get("parent_id") or None,
        "owner": r.get("owner") if isinstance(r.get("owner"), dict) else {},
        # whether the current user created this page → may change its visibility / delete it (the
        # frontend hides those controls for non-owners; the store enforces it server-side too).
        "can_manage": _is_owner(r),
        # 'public' = visible to the whole workspace; 'private' = only the owner; 'restricted' = only the
        # users in `audience` (+ the owner) — used for meeting-transcript pages (attendees only). Legacy
        # pages with no field were already workspace-visible → default 'public' (backward compatible).
        "visibility": r.get("visibility") if r.get("visibility") in ("public", "private", "restricted") else "public",
        "audience": [str(x) for x in r.get("audience")] if isinstance(r.get("audience"), list) else [],
        "layout": r.get("layout") if r.get("layout") in ("flow", "canvas") else "flow",  # block layout mode
        "locked": bool(r.get("locked")),        # page is read-only (edit-locked, owner freeze)
        # SHARING/EDIT model: a PUBLIC page is VIEW-ONLY for non-owners unless the owner turns on
        # collaborative editing (`collab`=True → "Workspace can edit · live collaboration"). Private = owner
        # only. `can_edit` is the effective edit permission for the CURRENT user (single source of truth the
        # frontend uses to go read-only). Legacy public pages have no `collab` field → view-only for others.
        "collab": bool(r.get("collab")),        # public page: workspace may EDIT together (live)
        "can_edit": _can_edit(r),               # may the ACTIVE user edit this page's blocks?
        "verified": bool(r.get("verified")),    # page marked verified/trusted
        "is_folder": bool(r.get("is_folder")),  # a container (folder), not a document
        "kind": r.get("kind") if r.get("kind") in ("page", "folder", "transcript", "initiatives") else ("folder" if r.get("is_folder") else "page"),
        "order": float(r.get("pos") or 0),
        "archived": bool(r.get("archived")),
        "rev": _int(r.get("rev")),
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


def _current_uid():
    u = _active_user() or {}
    return u.get("id") or u.get("user_id") or ""


def _can_see(r):
    """Security gate: a PRIVATE page is visible only to its owner; a RESTRICTED page only to its `audience`
    (+ the owner) — e.g. a meeting transcript visible to the meeting's attendees; PUBLIC pages to the whole
    workspace. Workspace isolation is already enforced by the per-workspace DB; this adds the per-user layer."""
    vis = r.get("visibility") if r.get("visibility") in ("public", "private", "restricted") else "public"
    if vis == "public":
        return True
    owner = r.get("owner") if isinstance(r.get("owner"), dict) else {}
    oid = owner.get("id") or ""
    uid = _current_uid()
    if vis == "restricted":
        # attendee-scoped: only audience user-ids (+ the owner/organizer) see it. Fail open ONLY when we
        # truly can't identify the user (auth off / single-user dev) — otherwise a non-attendee is hidden.
        if not uid:
            # unidentifiable caller: fail OPEN in dev/single-user, fail CLOSED in production.
            return os.environ.get("ATMOS_ENV", "").lower() not in ("production", "prod")
        aud = [str(x) for x in (r.get("audience") or [])]
        return (uid in aud) or (bool(oid) and oid == uid)
    # private — fail open ONLY when we truly can't identify the user (auth off / single-user dev).
    # If a user IS identified but the page has no owner id, FAIL CLOSED (deny) — never expose a
    # private page to an arbitrary identified user just because ownership is unattributed.
    if not uid:
        return os.environ.get("ATMOS_ENV", "").lower() not in ("production", "prod")
    if not oid:
        return False
    return oid == uid


def _is_owner(r):
    """True if the active user CREATED this page — the gate for changing visibility / deleting. Seeing &
    editing a public page is open to the workspace, but only the creator can change who can see it or
    delete it. Fails open when we can't attribute ownership (auth off / a legacy page with no owner id)."""
    owner = r.get("owner") if isinstance(r.get("owner"), dict) else {}
    oid = owner.get("id") or ""
    uid = _current_uid()
    # Fail open ONLY when the caller is unidentified (auth off / single-user dev). An identified
    # caller acting on a page with no owner id is NOT the creator → FAIL CLOSED (deny the
    # owner-only action: visibility change / delete / locked-write).
    if not uid:
        return os.environ.get("ATMOS_ENV", "").lower() not in ("production", "prod")
    if not oid:
        return False
    return oid == uid


def _can_edit(r):
    """Effective BLOCK-edit permission for the active user (the sharing model). The OWNER may always edit
    (unless the page is locked); a NON-owner may edit ONLY a PUBLIC page whose owner enabled collaborative
    editing (visibility='public' AND collab=True → the "Workspace can edit · live collaboration" level).
    A public page with collab off is VIEW-ONLY for others; private → owner only; restricted → owner only
    (attendees view a transcript, they don't co-edit it). `locked` freezes everyone, incl. the owner, until
    the owner unlocks it via metadata (which goes through _is_owner, not this gate — so unlock still works)."""
    if bool(r.get("locked")):
        return False
    if _is_owner(r):
        return True
    vis = r.get("visibility") if r.get("visibility") in ("public", "private", "restricted") else "public"
    return vis == "public" and bool(r.get("collab"))


def _descendant_ids(pid, target):
    """Every page id nested under `pid` (children, grandchildren, …) — BFS over parent_id. Used to
    cascade a folder's visibility to all of its contents."""
    out, frontier, seen = [], [pid], {pid}
    while frontier:
        try:
            rows = _arcade(f"SELECT id FROM {_PAGES} WHERE parent_id IN :ids", {"ids": frontier}, target)
        except Exception:
            break
        kids = [r.get("id") for r in rows if r.get("id") and r.get("id") not in seen]
        for k in kids:
            seen.add(k)
        out.extend(kids)
        frontier = kids
    return out


# ── CRUD ───────────────────────────────────────────────────────────────────────────────────────────
def create_page(title="", icon="", parent_id=None, visibility="private", is_folder=False, kind=None,
                target=None, audience=None, owner=None):
    target = ensure_schema(target)
    now = _now()
    pid = f"pg_{uuid.uuid4().hex[:12]}"
    vis = visibility if visibility in ("public", "private", "restricted") else "private"
    kind = kind if kind in ("page", "folder", "transcript", "initiatives") else ("folder" if is_folder else "page")
    # new pages sort to the top: order = -now-epoch-ish via a descending counter (use a large base − count)
    try:
        rows = _arcade(f"SELECT max(pos) as mx FROM {_PAGES}", None, target)
        mx = float((rows[0] or {}).get("mx") or 0) if rows else 0
    except Exception:
        mx = 0
    doc = {
        # owner may be passed explicitly (e.g. a meeting-transcript page created in a background thread with
        # no request context → set the organizer as owner); otherwise it's the active request user.
        "id": pid, "workspace_id": _active_workspace_id(),
        "owner": owner if isinstance(owner, dict) and owner.get("id") else _owner_fields(),
        "parent_id": (parent_id or None), "title": (title or "")[:300],
        # An icon is an EMOJI, or a reference: "img:<asset url>" for an uploaded logo, or
        # "logo:<workspace-logo-id>" for the company mark. 40 chars fitted an emoji and nothing
        # else — an asset path alone is ~34 and a longer id would have been silently truncated
        # into a broken reference, which renders as a blank icon with no error anywhere.
        "icon": (icon or "")[:200],
        "visibility": vis,
        "audience": [str(x) for x in audience][:300] if isinstance(audience, list) else [],
        "is_folder": bool(is_folder), "kind": kind,
        "pos": mx + 1.0, "archived": False, "rev": 0, "created_at": now, "updated_at": now,
    }
    _arcade(f"INSERT INTO {_PAGES} CONTENT :doc", {"doc": doc}, target, kind="command")
    seed = [{"id": f"b_{uuid.uuid4().hex[:12]}", "type": "paragraph", "text": ""}]
    bdoc = {"id": pid, "page_id": pid, "workspace_id": _active_workspace_id(), "blocks": seed,
            "rev": 0, "updated_at": now}
    _arcade(f"INSERT INTO {_BLOCKS} CONTENT :doc", {"doc": bdoc}, target, kind="command")
    page = _shape_page(doc)
    page["blocks"] = seed
    return page


def duplicate_page(pid, parent_id=None, target=None, _depth=0):
    """Copy a page (or a whole folder subtree) as a NEW page under `parent_id`.

    This is what ⌘C / ⌘V in the Pages rail resolves to — there is no "reference to the same page"
    concept here, so a paste is a real copy. Blocks are copied with FRESH block ids: a block id is
    the anchor for comments and for the version diff, so reusing one would tie the copy's history to
    the original. Comments and revisions are deliberately NOT copied — they are a record of what
    happened to the ORIGINAL document, and duplicating them would fabricate history.

    Recurses into children so duplicating a folder duplicates what is inside it. `_depth` is a
    cycle/runaway guard; parent_id is validated by the caller.
    """
    target = ensure_schema(target)
    if _depth > 12:
        return None
    src = get_page(pid, target)          # get_page enforces the private/visibility check
    if not src:
        return None
    title = src.get("title") or ""
    copy = create_page(
        title=(f"{title} (copy)" if _depth == 0 else title)[:300],
        icon=src.get("icon") or "",
        parent_id=parent_id,
        visibility=src.get("visibility") or "private",
        is_folder=bool(src.get("is_folder")),
        target=target,
    )
    if not copy:
        return None
    blocks = src.get("blocks") if isinstance(src.get("blocks"), list) else []
    if blocks:
        # A spreadsheet block's `sheet_id` is a REFERENCE to a row in `page_sheets`. Copying it
        # verbatim would leave the copy and the original editing ONE workbook — so clone the
        # workbooks first and remap through the returned {old: new} map. (Lazy import: pages.sheets
        # imports this module, so a top-level import here would be circular.)
        sheet_map = {}
        if any(isinstance(b, dict) and b.get("type") == "spreadsheet" and b.get("sheet_id") for b in blocks):
            try:
                from . import sheets as _sheets
                sheet_map = _sheets.clone_for_page(pid, copy["id"], target=target)
            except Exception as e:                            # never fail a duplicate over a sheet
                print("[pages] sheet clone failed:", e)
        # …and the SAME contract for an HTML artifact: `artifact_id` is a reference, so a verbatim
        # copy would leave two pages editing one document.
        html_map = {}
        if any(isinstance(b, dict) and b.get("type") == "html_artifact" and b.get("artifact_id") for b in blocks):
            try:
                from . import html_artifacts as _hart
                html_map = _hart.clone_for_page(pid, copy["id"], target=target)
            except Exception as e:                            # never fail a duplicate over an artifact
                print("[pages] html artifact clone failed:", e)
        fresh = []
        for b in blocks:
            if not isinstance(b, dict):
                continue
            nb = dict(b)
            nb["id"] = f"b_{uuid.uuid4().hex[:12]}"
            if nb.get("type") == "spreadsheet":
                # No clone (or a failed one) → drop the dangling reference rather than point the copy
                # at the original's live workbook. The block renders its "sheet unavailable" state.
                nb["sheet_id"] = sheet_map.get(nb.get("sheet_id") or "", "")
            elif nb.get("type") == "html_artifact":
                nb["artifact_id"] = html_map.get(nb.get("artifact_id") or "", "")
            fresh.append(nb)
        if fresh:
            save_blocks(copy["id"], fresh, rev=None, target=target, system=True)
            copy["blocks"] = fresh
    for kid in _arcade(f"SELECT id FROM {_PAGES} WHERE parent_id=:p", {"p": pid}, target) or []:
        kid_id = kid.get("id")
        if kid_id:
            duplicate_page(kid_id, parent_id=copy["id"], target=target, _depth=_depth + 1)
    return copy


_transcript_lock = threading.Lock()


def ensure_transcript_folder(target=None):
    """Find (or create) the per-workspace pinned 'Transcript' folder (kind='transcript'). Idempotent."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_PAGES} WHERE kind='transcript' AND (archived IS NULL OR archived=false) LIMIT 1", None, target)
        if rows:
            return _shape_page(rows[0])
    except Exception as e:
        print("[pages] transcript folder lookup failed:", e)
    with _transcript_lock:
        try:
            rows = _arcade(f"SELECT FROM {_PAGES} WHERE kind='transcript' AND (archived IS NULL OR archived=false) LIMIT 1", None, target)
            if rows:
                return _shape_page(rows[0])
        except Exception:
            pass
        return create_page(title="Transcript", icon="📁", parent_id=None, visibility="public",
                           is_folder=True, kind="transcript", target=target)


_initiatives_lock = threading.Lock()


def ensure_initiatives_folder(target=None):
    """Find (or create) the per-workspace pinned 'Initiatives' folder (kind='initiatives'). Idempotent.
    Holds the initiative dashboard pages the user maps from the Initiatives section."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_PAGES} WHERE kind='initiatives' AND (archived IS NULL OR archived=false) LIMIT 1", None, target)
        if rows:
            return _shape_page(rows[0])
    except Exception as e:
        print("[pages] initiatives folder lookup failed:", e)
    with _initiatives_lock:
        try:
            rows = _arcade(f"SELECT FROM {_PAGES} WHERE kind='initiatives' AND (archived IS NULL OR archived=false) LIMIT 1", None, target)
            if rows:
                return _shape_page(rows[0])
        except Exception:
            pass
        return create_page(title="Initiatives", icon="🎯", parent_id=None, visibility="public",
                           is_folder=True, kind="initiatives", target=target)


_date_folder_lock = threading.Lock()


def ensure_date_folder(date_str, target=None):
    """Find (or create) a 'YYYY-MM-DD' subfolder UNDER the pinned Transcript folder. Idempotent — so all
    the meetings on one day land in the same date folder (Transcript / <date> / <meeting page>). The date
    folder is a normal workspace-visible container; the meeting pages inside carry their own per-attendee
    'restricted' visibility, so a non-attendee sees the (possibly empty) date folder but not the pages."""
    target = ensure_schema(target)
    folder = ensure_transcript_folder(target=target)
    parent_id = (folder or {}).get("id")
    if not parent_id:
        return None
    date_str = (str(date_str or "").strip() or _now()[:10])[:32]

    def _find():
        try:
            rows = _arcade(
                f"SELECT FROM {_PAGES} WHERE parent_id=:p AND title=:t AND is_folder=true "
                f"AND (archived IS NULL OR archived=false) LIMIT 1",
                {"p": parent_id, "t": date_str}, target)
            return _shape_page(rows[0]) if rows else None
        except Exception as e:
            print("[pages] date folder lookup failed:", e)
            return None

    f = _find()
    if f:
        return f
    with _date_folder_lock:
        f = _find()
        if f:
            return f
        return create_page(title=date_str, icon="📅", parent_id=parent_id, visibility="public",
                           is_folder=True, kind="folder", target=target)


def list_pages(include_archived=False, target=None):
    target = ensure_schema(target)
    where = "" if include_archived else " WHERE (archived IS NULL OR archived = false)"
    try:
        rows = _arcade(f"SELECT FROM {_PAGES}{where} ORDER BY pos DESC", None, target)
        # SECURITY: drop private pages not owned by the current user
        return [_shape_page(r) for r in rows if _can_see(r)]
    except Exception as e:
        print("[pages] list failed:", e)
        return []


def get_page(pid, target=None):
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if not prows:
            return None
        if not _can_see(prows[0]):     # SECURITY: private page, not the owner → treat as not found
            return None
        page = _shape_page(prows[0])
        brows = _arcade(f"SELECT blocks, rev FROM {_BLOCKS} WHERE page_id=:id LIMIT 1", {"id": pid}, target)
        if brows:
            page["blocks"] = brows[0].get("blocks") if isinstance(brows[0].get("blocks"), list) else []
            page["rev"] = _int(brows[0].get("rev"))
        else:
            page["blocks"] = []
        return page
    except Exception as e:
        print("[pages] get failed:", e)
        return None


def update_page_meta(pid, patch, target=None):
    """Update title / icon / archived / order / parent_id (neutral params). Returns the fresh page meta."""
    target = ensure_schema(target)
    existing = None
    try:
        rows = _arcade(f"SELECT FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        existing = rows[0] if rows else None
    except Exception:
        existing = None
    if not existing:
        return None
    if not _can_see(existing):     # SECURITY: can't edit a private page you don't own
        return None
    # Only the CREATOR may change governance metadata. A public page remains collaboratively editable,
    # but a collaborator must not be able to re-scope it, mark it trusted, or lock its owner out.
    # Silently drop those keys for non-owners so the regular collaborative editing path stays intact.
    if not _is_owner(existing):
        # Governance keys AND destructive/structural keys are OWNER-ONLY. `archived` is a soft-delete
        # (list_pages hides archived rows) and `parent_id` re-homes the page — both must match delete_page's
        # _is_owner gate, so NOT even a collaborator may archive or move a page they don't own. The content
        # keys (title/icon/cover/order/layout) need EDIT permission — a view-only viewer can't touch them
        # either, but a "can edit" collaborator (public+collab) may.
        drop = {"visibility", "audience", "locked", "verified", "collab", "archived", "parent_id"}
        if not _can_edit(existing):
            drop |= {"title", "icon", "cover", "order", "layout"}
        patch = {k: v for k, v in patch.items() if k not in drop}
    sets, params = [], {"id": pid, "pgup": _now()}
    if "visibility" in patch:
        v = patch.get("visibility")
        sets.append("visibility=:pgvis"); params["pgvis"] = v if v in ("public", "private", "restricted") else "public"
    if "audience" in patch and isinstance(patch.get("audience"), list):
        sets.append("audience=:pgaud"); params["pgaud"] = [str(x) for x in patch.get("audience")][:300]
    if "layout" in patch:
        lv = patch.get("layout")
        sets.append("layout=:pglayout"); params["pglayout"] = lv if lv in ("flow", "canvas") else "flow"
    if "locked" in patch:
        sets.append("locked=:pglocked"); params["pglocked"] = bool(patch.get("locked"))
    if "collab" in patch:
        sets.append("collab=:pgcollab"); params["pgcollab"] = bool(patch.get("collab"))
    if "verified" in patch:
        sets.append("verified=:pgverif"); params["pgverif"] = bool(patch.get("verified"))
    if "title" in patch:
        sets.append("title=:pgtitle"); params["pgtitle"] = str(patch.get("title") or "")[:300]
    if "icon" in patch:
        sets.append("icon=:pgicon"); params["pgicon"] = str(patch.get("icon") or "")[:200]   # see create_page
    if "cover" in patch:
        sets.append("cover=:pgcover"); params["pgcover"] = str(patch.get("cover") or "")[:2000]
    if "archived" in patch:
        sets.append("archived=:pgarch"); params["pgarch"] = bool(patch.get("archived"))
    if "order" in patch:
        sets.append("pos=:pgpos"); params["pgpos"] = float(patch.get("order") or 0)
    if "parent_id" in patch:
        sets.append("parent_id=:pgparent"); params["pgparent"] = (patch.get("parent_id") or None)
    if not sets:
        return _shape_page(existing)
    sets.append("updated_at=:pgup")
    try:
        _arcade(f"UPDATE {_PAGES} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[pages] update_meta failed:", e)
        return _shape_page(existing)
    # CASCADE: changing a folder's visibility re-scopes everything inside it — a private folder makes
    # all its contents private, a public folder makes them public (owner-gated: 'visibility' is stripped
    # from a non-owner's patch above, so this only runs for the creator). A leaf page has no descendants.
    if "visibility" in patch:
        try:
            desc = _descendant_ids(pid, target)
            if desc:
                _arcade(f"UPDATE {_PAGES} SET visibility=:pgvis WHERE id IN :ids",
                        {"pgvis": params.get("pgvis"), "ids": desc}, target, kind="command")
        except Exception as e:
            print("[pages] visibility cascade failed:", e)
    rows = _arcade(f"SELECT FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
    return _shape_page(rows[0]) if rows else None


# ── version history: best-effort snapshot engine (a DERIVED layer over save_blocks) ──────────────────
def _rev_bytes(blocks):
    try:
        return len(json.dumps(blocks, ensure_ascii=False).encode("utf-8"))
    except Exception:
        return 0


def _parse_ts(s):
    try:
        return datetime.strptime(str(s), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _insert_revision(pid, blocks, rev, author, target, now=None):
    now = now or _now()
    doc = {"id": f"pr_{uuid.uuid4().hex[:12]}", "page_id": pid,
           "workspace_id": _active_workspace_id(), "rev": _int(rev),
           "blocks": blocks, "author": author or _owner_fields(),
           "size_bytes": _rev_bytes(blocks), "block_count": len(blocks or []),
           "created_at": now, "updated_at": now}   # created_at = checkpoint-session start; updated_at = latest edit in it
    _arcade(f"INSERT INTO {_REVISIONS} CONTENT :doc", {"doc": doc}, target, kind="command")
    return doc


def _prune_revisions(pid, target):
    """Bound growth: keep the newest REV_KEEP_MIN always; beyond that drop by count cap AND by age."""
    try:
        rows = _arcade(f"SELECT id, rev, created_at FROM {_REVISIONS} WHERE page_id=:id ORDER BY rev DESC", {"id": pid}, target)
    except Exception:
        return
    if len(rows) <= REV_KEEP_MIN:
        return
    cutoff = datetime.now(timezone.utc).timestamp() - REV_KEEP_DAYS * 86400
    drop = []
    for idx, r in enumerate(rows):
        if idx < REV_KEEP_MIN:
            continue                                   # always keep newest REV_KEEP_MIN
        if idx >= REV_KEEP_MAX:
            drop.append(r.get("id")); continue         # count cap
        ts = _parse_ts(r.get("created_at"))
        if ts and ts.timestamp() < cutoff:
            drop.append(r.get("id"))                   # age cap
    drop = [d for d in drop if d]
    if drop:                                           # reuse the proven `IN :ids` delete (see _descendant_ids cascade)
        _arcade(f"DELETE FROM {_REVISIONS} WHERE id IN :ids", {"ids": drop}, target, kind="command")


def _maybe_snapshot(pid, new_blocks, new_rev, old_blocks, target, author=None):
    """Snapshot policy. Best-effort; never raises into save_blocks.
    - MEANINGFUL-CHANGE gate: identical block array → no snapshot.
    - COALESCE rapid same-author edits: same author AND (now - entry.created_at) < REV_COALESCE_SEC →
      UPDATE the open entry in place (advances rev/blocks/updated_at, KEEPS created_at so a nonstop
      session still checkpoints every ~45s).
    - Else (author changed OR window elapsed) → new revision + prune.
    - BASELINE: a page created before this feature has no history → capture its PRIOR state first."""
    if old_blocks is not None and new_blocks == old_blocks:
        return
    author = author or _owner_fields()
    now = _now()
    try:
        last = _arcade(f"SELECT id, rev, author, created_at FROM {_REVISIONS} WHERE page_id=:id ORDER BY rev DESC LIMIT 1", {"id": pid}, target)
    except Exception:
        last = []
    last = last[0] if last else None
    if last is None and old_blocks:                    # origin point for a pre-existing page
        _insert_revision(pid, old_blocks, max(0, _int(new_rev) - 1), None, target, now)
        last = None
    if last is not None:
        la = last.get("author") if isinstance(last.get("author"), dict) else {}
        same_author = bool(author.get("id")) and author.get("id") == la.get("id")
        ts = _parse_ts(last.get("created_at"))
        age = (datetime.now(timezone.utc).timestamp() - ts.timestamp()) if ts else 1e9
        if same_author and age < REV_COALESCE_SEC:     # collapse the burst — neutral rv-prefixed params
            _arcade(f"UPDATE {_REVISIONS} SET blocks=:rvblk, rev=:rvrev, size_bytes=:rvsz, "
                    f"block_count=:rvbc, updated_at=:rvts WHERE id=:rvid",
                    {"rvblk": new_blocks, "rvrev": _int(new_rev), "rvsz": _rev_bytes(new_blocks),
                     "rvbc": len(new_blocks or []), "rvts": now, "rvid": last.get("id")}, target, kind="command")
            return
    _insert_revision(pid, new_blocks, new_rev, author, target, now)
    _prune_revisions(pid, target)


def save_blocks(pid, blocks, rev=None, target=None, system=False):
    """Persist the whole block array (the autosave target). OPTIMISTIC CONCURRENCY: if `rev` is given and
    doesn't match the stored rev, REJECT (return {"conflict":True, ...current...}) so a slow flush can't
    clobber a newer edit. On success the rev increments. Returns {ok, rev, blocks} | {conflict, rev, blocks}.
    `system=True` marks a TRUSTED server-side write (e.g. the meeting-transcript finalize, which runs in a
    background thread with no request user) and skips the per-user _can_see / locked gate — WITHOUT it a
    restricted transcript page's blocks silently fail to save in production (_can_see fails closed with no uid)."""
    target = ensure_schema(target)
    # SECURITY: refuse to write a private page the current user doesn't own; a locked page is fully
    # read-only, including for its owner, until that owner explicitly unlocks it via metadata.
    if not system:
        try:
            prows = _arcade(f"SELECT visibility, owner, locked, collab FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
            if prows and not _can_see(prows[0]):
                return {"ok": False, "error": "forbidden"}
            if prows and bool(prows[0].get("locked")):
                return {"ok": False, "error": "locked"}
            # SHARING gate: a PUBLIC page is view-only for non-owners unless the owner enabled collaborative
            # editing (public + collab). Private/restricted → owner only. The collab WS room writes with
            # system=True and bypasses this (the room already gated every joiner), so realtime co-editing on
            # a "can edit" page is unaffected; this rejects a stray REST write on a view-only/private page.
            if prows and not _can_edit(prows[0]):
                return {"ok": False, "error": "read_only"}
        except Exception:
            pass
    with _save_lock:
        try:
            brows = _arcade(f"SELECT blocks, rev FROM {_BLOCKS} WHERE page_id=:id LIMIT 1", {"id": pid}, target)
        except Exception as e:
            print("[pages] save read failed:", e)
            return {"ok": False, "error": "save failed"}   # generic to client; full error logged above
        cur_rev = _int(brows[0].get("rev")) if brows else 0
        if rev is not None and _int(rev, -1) != cur_rev:
            cur_blocks = brows[0].get("blocks") if (brows and isinstance(brows[0].get("blocks"), list)) else []
            return {"conflict": True, "rev": cur_rev, "blocks": cur_blocks}
        clean = normalize_blocks(blocks)
        new_rev = cur_rev + 1
        now = _now()
        try:
            if brows:
                _arcade(f"UPDATE {_BLOCKS} SET blocks=:pgblk, rev=:pgrev, updated_at=:pgup WHERE page_id=:id",
                        {"pgblk": clean, "pgrev": new_rev, "pgup": now, "id": pid}, target, kind="command")
            else:
                bdoc = {"id": pid, "page_id": pid, "workspace_id": _active_workspace_id(),
                        "blocks": clean, "rev": new_rev, "updated_at": now}
                _arcade(f"INSERT INTO {_BLOCKS} CONTENT :doc", {"doc": bdoc}, target, kind="command")
            # bump the page's updated_at so the list reflects recent activity
            _arcade(f"UPDATE {_PAGES} SET updated_at=:pgup, rev=:pgrev WHERE id=:id",
                    {"pgup": now, "pgrev": new_rev, "id": pid}, target, kind="command")
        except Exception as e:
            print("[pages] save_blocks failed:", e)
            return {"ok": False, "error": "save failed"}   # generic to client; full error logged above
        # ── version history: best-effort snapshot (never fails the save; history is a DERIVED layer) ──
        _old = None
        try:
            _old = brows[0].get("blocks") if (brows and isinstance(brows[0].get("blocks"), list)) else None
            _maybe_snapshot(pid, clean, new_rev, _old, target)
        except Exception as e:
            print("[pages] snapshot failed:", e)
        # ── anchored comments whose passage was fully deleted (best-effort, exactly like the snapshot:
        # a failure here must never fail a save). Gated on the content actually CHANGING so an idempotent
        # re-save costs nothing. This is the ONE chokepoint every writer funnels through (REST autosave,
        # the collab room's materialize, restore_revision), which is why it lives here and not in the UI.
        pruned = []
        if PRUNE_ORPHAN_COMMENTS and clean != _old:
            try:
                pruned = prune_orphan_comments(pid, clean, target)
            except Exception as e:
                print("[pages] prune_orphan_comments failed:", e)
        return {"ok": True, "rev": new_rev, "blocks": clean, "updated_at": now, "pruned_comments": pruned}


def _fresh_authors(rows):
    """Resolve each comment/revision `author` avatar to the CURRENT `users.avatar` at READ time, so
    the history and discussion never show the face an author had when they wrote it (auth/avatars.py).
    Best-effort — never raises; an unresolvable id keeps its stored snapshot."""
    try:
        from auth import avatars as _av
        _av.refresh_people(rows, keys=("author",))
    except Exception:                                                # noqa: BLE001
        pass
    return rows


def _shape_revision(r, with_blocks=False):
    out = {"id": r.get("id"), "page_id": r.get("page_id"), "rev": _int(r.get("rev")),
           "author": r.get("author") if isinstance(r.get("author"), dict) else {},
           "size_bytes": _int(r.get("size_bytes")), "block_count": _int(r.get("block_count")),
           "created_at": r.get("created_at"), "updated_at": r.get("updated_at") or r.get("created_at")}
    if with_blocks:
        out["blocks"] = r.get("blocks") if isinstance(r.get("blocks"), list) else []
    return out


def list_revisions(pid, target=None, limit=200):
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT visibility, owner, audience FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if prows and not _can_see(prows[0]):           # SECURITY: same gate as list_comments
            return []
        rows = _arcade(f"SELECT id, page_id, rev, author, size_bytes, block_count, created_at, updated_at "
                       f"FROM {_REVISIONS} WHERE page_id=:id ORDER BY rev DESC LIMIT {int(limit)}",
                       {"id": pid}, target)             # NOTE: no `blocks` — metadata only
        return _fresh_authors([_shape_revision(r) for r in rows])
    except Exception as e:
        print("[pages] list_revisions failed:", e)
        return []


def get_revision(pid, rev, target=None):
    """Accepts EITHER the revision doc id (pr_…) OR the numeric rev — robust to coalescing."""
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT visibility, owner, audience FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if prows and not _can_see(prows[0]):
            return None
        rows = _arcade(f"SELECT FROM {_REVISIONS} WHERE page_id=:id AND id=:rid LIMIT 1", {"id": pid, "rid": str(rev)}, target)
        if not rows:
            rn = _int(rev, -1)
            if rn >= 0:
                rows = _arcade(f"SELECT FROM {_REVISIONS} WHERE page_id=:id AND rev=:rn ORDER BY rev DESC LIMIT 1", {"id": pid, "rn": rn}, target)
        return _shape_revision(rows[0], with_blocks=True) if rows else None
    except Exception as e:
        print("[pages] get_revision failed:", e)
        return None


def restore_revision(pid, rev, target=None, system=False):
    """Restore = re-save an old revision's blocks as the NEW current rev → the restore is itself a
    revision (undoable). Reuses save_blocks' _can_see / locked / OCC gate (current rev read fresh inside)."""
    target = ensure_schema(target)
    snap = get_revision(pid, rev, target=target)       # _can_see enforced here
    if not snap:
        return {"ok": False, "error": "revision not found"}
    try:
        cur = _arcade(f"SELECT rev FROM {_BLOCKS} WHERE page_id=:id LIMIT 1", {"id": pid}, target)
        cur_rev = _int(cur[0].get("rev")) if cur else None
    except Exception:
        cur_rev = None
    res = save_blocks(pid, snap.get("blocks") or [], rev=cur_rev, target=target, system=system)
    if res.get("ok"):
        res["restored_from"] = snap.get("id"); res["restored_rev"] = snap.get("rev")
    return res


def delete_page(pid, target=None):
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT visibility, owner, kind FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if prows and not _can_see(prows[0]):     # SECURITY: can't delete a private page you don't own
            return False
        if prows and not _is_owner(prows[0]):    # only the CREATOR may delete (others can view/edit, not delete)
            return False
        if prows and prows[0].get("kind") in ("transcript", "initiatives"):
            return False                          # pinned system folders are not user-deletable (authoritative guard)
        # CASCADE. Deleting only this row orphaned every descendant: the child kept a parent_id
        # pointing at a page that no longer exists, so it vanished from the tree (which walks
        # parent links) while still coming back in search. The frontend already computed the
        # closure for its optimistic update but only ever called DELETE on the root id — so the
        # orphans were real rows in the DB. Delete the whole subtree here, server-side, where it
        # is authoritative for every caller (single delete, bulk delete, API).
        ids = [pid] + _descendant_ids(pid, target)
        _arcade(f"DELETE FROM {_PAGES} WHERE id IN :ids", {"ids": ids}, target, kind="command")
        _arcade(f"DELETE FROM {_BLOCKS} WHERE page_id IN :ids", {"ids": ids}, target, kind="command")
        _arcade(f"DELETE FROM {_COMMENTS} WHERE page_id IN :ids", {"ids": ids}, target, kind="command")
        _arcade(f"DELETE FROM {_REVISIONS} WHERE page_id IN :ids", {"ids": ids}, target, kind="command")
        # Workbooks live in their own doc type (pages/sheets.py) so they must be cascaded explicitly —
        # otherwise a deleted page leaves multi-MB orphans behind. Best-effort: never fail the delete.
        try:
            from . import sheets as _sheets       # lazy: pages.sheets imports this module
            _sheets.delete_for_pages(ids, target=target)
        except Exception as e:
            print("[pages] sheet cascade failed:", e)
        try:
            from . import html_artifacts as _hart
            _hart.delete_for_pages(ids, target=target)
        except Exception as e:
            print("[pages] html artifact cascade failed:", e)
        return True
    except Exception as e:
        print("[pages] delete failed:", e)
        return False


# ── COMMENTS (page-level + per-block discussion threads) ──────────────────────────────────────────────
def _author():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    return {"id": u.get("id") or u.get("user_id") or "", "name": name or (email.split("@")[0] if email else "Someone"), "email": email, "avatar": u.get("avatar") or ""}


def _shape_comment(r):
    return {
        "id": r.get("id"), "page_id": r.get("page_id"), "block_id": r.get("block_id") or "",
        "author": r.get("author") if isinstance(r.get("author"), dict) else {},
        "text": r.get("text") or "", "resolved": bool(r.get("resolved")),
        # ANCHORED COMMENTS: the exact snippet of block text the comment is pinned to (Notion/Docs-style
        # highlight anchor). Additive + schemaless; legacy comments with no field surface "".
        "anchor_quote": r.get("anchor_quote") or "",
        "created_at": r.get("created_at"), "updated_at": r.get("updated_at"),
    }


def list_comments(pid, target=None):
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT visibility, owner FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if prows and not _can_see(prows[0]):
            return []
        rows = _arcade(f"SELECT FROM {_COMMENTS} WHERE page_id=:id ORDER BY created_at ASC LIMIT 1000", {"id": pid}, target)
        return _fresh_authors([_shape_comment(r) for r in rows])
    except Exception as e:
        print("[pages] list_comments failed:", e)
        return []


def _comment_can_edit(page_row, comment_row):
    """A comment is editable/deletable by its AUTHOR or the page OWNER (and the caller must be able to
    see the page). Fail open only when the caller is unidentified (auth off / dev), matching _is_owner."""
    if page_row and not _can_see(page_row):
        return False
    uid = _current_uid()
    if not uid:
        return True   # unidentified caller (auth off) — preserve open-app behavior
    author = comment_row.get("author") if isinstance(comment_row.get("author"), dict) else {}
    aid = author.get("id") or ""
    if aid and aid == uid:
        return True
    return bool(page_row) and _is_owner(page_row)


def add_comment(pid, text, block_id="", quote="", target=None):
    target = ensure_schema(target)
    text = (text or "").strip()[:4000]
    if not text:
        return None
    # SECURITY: only someone who can SEE the page may comment on it.
    try:
        prows = _arcade(f"SELECT visibility, owner, audience FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if prows and not _can_see(prows[0]):
            return None
    except Exception:
        pass
    now = _now()
    # `anchor_quote` = the highlighted snippet the comment is pinned to (additive/schemaless; capped 600
    # so the doc stays small — the block_id already carries WHICH block, this carries WHERE within it).
    doc = {"id": f"cm_{uuid.uuid4().hex[:12]}", "page_id": pid, "workspace_id": _active_workspace_id(),
           "block_id": str(block_id or "")[:64], "anchor_quote": str(quote or "")[:600],
           "author": _author(), "text": text, "resolved": False,
           "created_at": now, "updated_at": now}
    try:
        _arcade(f"INSERT INTO {_COMMENTS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[pages] add_comment failed:", e)
        return None
    return _shape_comment(doc)


def update_comment(cid, patch, target=None):
    target = ensure_schema(target)
    # SECURITY: load the comment + its parent page; only the author or the page owner (who can see the
    # page) may edit it.
    try:
        crows = _arcade(f"SELECT FROM {_COMMENTS} WHERE id=:id LIMIT 1", {"id": cid}, target)
        if not crows:
            return None
        crow = crows[0]
        prows = _arcade(f"SELECT visibility, owner, audience FROM {_PAGES} WHERE id=:id LIMIT 1",
                        {"id": crow.get("page_id")}, target)
        prow = prows[0] if prows else {}
        if not _comment_can_edit(prow, crow):
            return None
    except Exception as e:
        print("[pages] update_comment authz failed:", e)
        return None
    sets, params = [], {"id": cid, "cup": _now()}
    if "resolved" in patch:
        sets.append("resolved=:cres"); params["cres"] = bool(patch.get("resolved"))
    if "text" in patch:
        sets.append("text=:ctext"); params["ctext"] = str(patch.get("text") or "")[:4000]
    if not sets:
        return None
    sets.append("updated_at=:cup")
    try:
        _arcade(f"UPDATE {_COMMENTS} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
        rows = _arcade(f"SELECT FROM {_COMMENTS} WHERE id=:id LIMIT 1", {"id": cid}, target)
        return _shape_comment(rows[0]) if rows else None
    except Exception as e:
        print("[pages] update_comment failed:", e)
        return None


def delete_comment(cid, target=None):
    target = ensure_schema(target)
    try:
        # SECURITY: only the comment author or the page owner (who can see the page) may delete it.
        crows = _arcade(f"SELECT FROM {_COMMENTS} WHERE id=:id LIMIT 1", {"id": cid}, target)
        if not crows:
            return False
        crow = crows[0]
        prows = _arcade(f"SELECT visibility, owner, audience FROM {_PAGES} WHERE id=:id LIMIT 1",
                        {"id": crow.get("page_id")}, target)
        prow = prows[0] if prows else {}
        if not _comment_can_edit(prow, crow):
            return False
        _arcade(f"DELETE FROM {_COMMENTS} WHERE id=:id", {"id": cid}, target, kind="command")
        return True
    except Exception as e:
        print("[pages] delete_comment failed:", e)
        return False


# ── ORPHANED ANCHORED COMMENTS: delete a comment only when 100% of its passage is gone ────────────────
# An anchored comment stores (block_id, anchor_quote) — a plain-text snippet, no offsets — and the panel
# re-locates it at render time. When the user deletes the text it was pinned to, the comment used to
# survive forever, silently pointing at a passage that no longer exists. This prunes it, but ONLY when
# the whole passage is gone: if ANY contiguous run of it still exists ANYWHERE on the page, the comment
# is kept (editing a typo, deleting half a sentence, or moving the text to another block must not delete
# a person's comment). Deliberately generous on the KEEP side — this destroys user data, so every
# ambiguous case (no anchor, unreadable blocks, a DB hiccup) keeps the comment.
_MARK_RES = [
    (r"\[([^\]]+)\]\([^)\s]+\)", r"\1"),   # [label](url) → label
    (r"\*\*(.+?)\*\*", r"\1"),
    (r"\*(.+?)\*", r"\1"),
    (r"`(.+?)`", r"\1"),
    (r"~~(.+?)~~", r"\1"),
]
# The shortest run of the quote that still counts as "part of it survives". A quote SHORTER than this
# must match in full (see the min() clamp in _anchor_survives).
COMMENT_MIN_FRAGMENT = int(os.environ.get("PAGES_COMMENT_MIN_FRAGMENT", "12"))
PRUNE_ORPHAN_COMMENTS = os.environ.get("PAGES_PRUNE_ORPHAN_COMMENTS", "1") != "0"


def _strip_marks(s):
    """Python mirror of frontend inlineText.js stripMarks — SAME patterns, SAME order, so the stored
    quote (which the editor already stripped) and this haystack normalize identically."""
    out = str(s or "")
    for pat, rep in _MARK_RES:
        out = re.sub(pat, rep, out)
    return out


def _norm_text(s):
    return re.sub(r"\s+", " ", _strip_marks(s)).strip().casefold()


def _page_text(blocks):
    """Every user-visible string on the page, normalized once. Harvesting EXTRA fields (captions, table
    cells, db cells…) only makes the keep side more generous, which is the safe direction."""
    parts = []
    for b in (blocks or []):
        if not isinstance(b, dict):
            continue
        for key in ("text", "caption", "label", "dbtitle", "latex", "title", "description"):
            v = b.get(key)
            if isinstance(v, str) and v:
                parts.append(v)
        if b.get("type") == "table":
            for row in (b.get("rows") or []):
                if isinstance(row, list):
                    parts.extend([str(c) for c in row if isinstance(c, str)])
            parts.extend([str(h) for h in (b.get("header") or []) if isinstance(h, str)])
        elif b.get("type") == "database":
            for row in (b.get("rows") or []):
                cells = row.get("cells") if isinstance(row, dict) else None
                if isinstance(cells, dict):
                    for v in cells.values():
                        if isinstance(v, str) and v:
                            parts.append(v)
    return _norm_text("\n".join(parts))


def _anchor_survives(quote, hay):
    """True when ANY part of `quote` is still on the page (→ keep the comment)."""
    q = _norm_text(quote)
    if not q:
        return True                     # an un-anchored / general comment is never content-pruned
    if q in hay:
        return True
    # How long a surviving run still counts as "part of it is there". For a quote SHORTER than the
    # floor there is no 12-char run to look for, and the old code answered that by demanding the
    # quote survive in FULL — so editing one character of a five-word highlight DELETED someone's
    # comment. The rule is "keep it while any of the text remains", so scale the window down for a
    # short quote instead of hard-failing.
    #
    # This only ever WIDENS the keep side (`min(12, …) <= min(len(q), 12)`), which is the safe
    # direction for an irreversible operation: nothing that is kept today can start being pruned.
    # A quote whose text is entirely gone still finds no run at any position → still pruned.
    w = min(COMMENT_MIN_FRAGMENT, max(1, (len(q) + 1) // 2))
    for i in range(len(q) - w + 1):
        if q[i:i + w] in hay:
            return True
    return False


def prune_orphan_comments(pid, blocks, target):
    """Delete the page's anchored comments whose passage is 100% gone. Returns the deleted ids.

    Deliberately does NOT go through delete_comment: its _comment_can_edit gate would refuse to remove
    another user's comment, but this is a CONTENT-derived prune (the caller already passed save_blocks'
    _can_see / _can_edit / locked gates), which matches how Google Docs drops a comment whose text was
    deleted."""
    rows = _arcade(f"SELECT id, anchor_quote FROM {_COMMENTS} WHERE page_id=:id LIMIT 1000", {"id": pid}, target)
    if not rows:
        return []
    hay = _page_text(blocks)
    if not hay:
        # NOTHING readable on the page. Genuine "the user emptied the page" and "the client sent a
        # partial/blank payload" are indistinguishable here, and one of them destroys every comment on
        # the page at once — so this case always KEEPS them. The comments come back into scope the
        # moment real text is saved again.
        return []
    gone = [r.get("id") for r in rows
            if r.get("id") and str(r.get("anchor_quote") or "").strip() and not _anchor_survives(r.get("anchor_quote"), hay)]
    for cid in gone:
        _arcade(f"DELETE FROM {_COMMENTS} WHERE id=:id", {"id": cid}, target, kind="command")
    return gone


def list_backlinks(pid, target=None):
    """Pages that LINK TO `pid` — via a `subpage` block (page_id) or a page @mention in any block's text
    (a `[[pid]]` token). Returns [{id,title,icon}] for the referencing pages."""
    target = ensure_schema(target)
    out = []
    try:
        rows = _arcade(f"SELECT page_id, blocks FROM {_BLOCKS} LIMIT 5000", None, target)
        page_meta = {}
        for r in rows:
            src = r.get("page_id")
            if not src or src == pid:
                continue
            blocks = r.get("blocks") if isinstance(r.get("blocks"), list) else []
            hit = False
            for b in blocks:
                if not isinstance(b, dict):
                    continue
                if b.get("type") == "subpage" and b.get("page_id") == pid:
                    hit = True; break
                if f"[[{pid}]]" in str(b.get("text") or ""):
                    hit = True; break
            if hit:
                page_meta[src] = True
        for src in page_meta:
            prows = _arcade(f"SELECT id, title, icon, visibility, owner FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": src}, target)
            if prows and _can_see(prows[0]):
                pr = prows[0]
                out.append({"id": pr.get("id"), "title": pr.get("title") or "Untitled", "icon": pr.get("icon") or ""})
    except Exception as e:
        print("[pages] list_backlinks failed:", e)
    return out
