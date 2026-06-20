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
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = (os.environ.get("ARCADEDB_USER", "root"), os.environ.get("ARCADEDB_PASSWORD", "playwithdata"))

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_PAGES = "pages"
_BLOCKS = "page_blocks"

# block types the editor + renderer support
BLOCK_TYPES = ("paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item",
               "numbered_list_item", "to_do", "toggle", "quote", "callout", "code", "divider",
               "table", "image", "bookmark")
_TEXT_TYPES = ("paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item",
               "numbered_list_item", "to_do", "toggle", "quote", "callout", "code")
_MAX_BLOCKS = 5000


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
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    verb = "command" if kind == "command" else "query"
    r = httpx.post(f"{ARCADE_URL}/api/v1/{verb}/{target}", json=body, auth=ARCADE_AUTH, timeout=20)
    r.raise_for_status()
    return r.json().get("result", [])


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
    return {"id": u.get("id") or u.get("user_id") or "", "name": display, "email": email, "initials": _initials(display)}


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
    elif t == "divider":
        pass
    elif t == "image":
        out["url"] = str(b.get("url") or "")[:2000]
        out["caption"] = str(b.get("caption") or "")[:400]
    elif t == "bookmark":
        out["url"] = str(b.get("url") or "")[:2000]
        out["title"] = str(b.get("title") or "")[:300]
    else:   # text-bearing blocks
        out["text"] = str(b.get("text") or "")[:8000]
        if t == "to_do":
            out["checked"] = bool(b.get("checked"))
        if t == "toggle":
            out["collapsed"] = bool(b.get("collapsed"))
        if t == "code":
            out["language"] = str(b.get("language") or "")[:24]
        if t == "callout":
            out["icon"] = str(b.get("icon") or "💡")[:8]
        color = b.get("color")
        if isinstance(color, str) and color.strip():
            out["color"] = color.strip()[:24]   # text/highlight color token (e.g. "red", "bg-yellow")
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
        "order": float(r.get("pos") or 0),
        "archived": bool(r.get("archived")),
        "rev": _int(r.get("rev")),
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


# ── CRUD ───────────────────────────────────────────────────────────────────────────────────────────
def create_page(title="", icon="", parent_id=None, target=None):
    target = ensure_schema(target)
    now = _now()
    pid = f"pg_{uuid.uuid4().hex[:12]}"
    # new pages sort to the top: order = -now-epoch-ish via a descending counter (use a large base − count)
    try:
        rows = _arcade(f"SELECT max(pos) as mx FROM {_PAGES}", None, target)
        mx = float((rows[0] or {}).get("mx") or 0) if rows else 0
    except Exception:
        mx = 0
    doc = {
        "id": pid, "workspace_id": _active_workspace_id(), "owner": _owner_fields(),
        "parent_id": (parent_id or None), "title": (title or "")[:300], "icon": (icon or "")[:16],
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


def list_pages(include_archived=False, target=None):
    target = ensure_schema(target)
    where = "" if include_archived else " WHERE (archived IS NULL OR archived = false)"
    try:
        rows = _arcade(f"SELECT FROM {_PAGES}{where} ORDER BY pos DESC", None, target)
        return [_shape_page(r) for r in rows]
    except Exception as e:
        print("[pages] list failed:", e)
        return []


def get_page(pid, target=None):
    target = ensure_schema(target)
    try:
        prows = _arcade(f"SELECT FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
        if not prows:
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
    sets, params = [], {"id": pid, "pgup": _now()}
    if "title" in patch:
        sets.append("title=:pgtitle"); params["pgtitle"] = str(patch.get("title") or "")[:300]
    if "icon" in patch:
        sets.append("icon=:pgicon"); params["pgicon"] = str(patch.get("icon") or "")[:16]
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
    rows = _arcade(f"SELECT FROM {_PAGES} WHERE id=:id LIMIT 1", {"id": pid}, target)
    return _shape_page(rows[0]) if rows else None


def save_blocks(pid, blocks, rev=None, target=None):
    """Persist the whole block array (the autosave target). OPTIMISTIC CONCURRENCY: if `rev` is given and
    doesn't match the stored rev, REJECT (return {"conflict":True, ...current...}) so a slow flush can't
    clobber a newer edit. On success the rev increments. Returns {ok, rev, blocks} | {conflict, rev, blocks}."""
    target = ensure_schema(target)
    with _save_lock:
        try:
            brows = _arcade(f"SELECT blocks, rev FROM {_BLOCKS} WHERE page_id=:id LIMIT 1", {"id": pid}, target)
        except Exception as e:
            print("[pages] save read failed:", e)
            return {"ok": False, "error": str(e)}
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
            return {"ok": False, "error": str(e)}
        return {"ok": True, "rev": new_rev, "blocks": clean, "updated_at": now}


def delete_page(pid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_PAGES} WHERE id=:id", {"id": pid}, target, kind="command")
        _arcade(f"DELETE FROM {_BLOCKS} WHERE page_id=:id", {"id": pid}, target, kind="command")
        return True
    except Exception as e:
        print("[pages] delete failed:", e)
        return False
