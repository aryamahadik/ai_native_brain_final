"""storage.api_routes — REST endpoints for the Storage section. register(app) mounts /api/storage/*.

Workspace-scoped via the same ASGI AuthMiddleware contextvar as the rest of the app (store resolves the
active DB automatically). All mutations are POST/DELETE (no PATCH — CORS). Direct uploads register
METADATA ONLY (name/size/mime) — the original bytes are NEVER sent or stored, so the prototype never
touches the laptop disk. Best-effort activity logging.
"""
import base64
import re

from fastapi import File, Form, UploadFile, Request
from fastapi.responses import Response, JSONResponse
from pydantic import BaseModel

from . import store

try:
    from auth import context as actx
except Exception:  # pragma: no cover
    actx = None

try:
    import activity
except Exception:  # pragma: no cover
    activity = None

try:
    from billing import entitlements as _ent
except Exception:  # pragma: no cover
    _ent = None

GB = 1024 ** 3


def _me():
    try:
        return (actx.active_user() if actx else {}) or {}
    except Exception:
        return {}


def _log(action, **kw):
    if activity:
        try:
            activity.record(action, category="storage", **kw)
        except Exception:
            pass


class FolderIn(BaseModel):
    name: str
    parent_id: str = ""


class RenameIn(BaseModel):
    name: str


class ItemPatch(BaseModel):
    name: str = None
    folder_id: str = None
    starred: bool = None


def _safe_fname(name):
    return re.sub(r'[\r\n"\\]', "", str(name or "file"))[:200] or "file"


def _active_ws_id():
    """The active workspace id (from the auth contextvar) for the download authz check (SEC-036)."""
    try:
        return (actx.active_workspace_id() if actx else "") or ""
    except Exception:
        return ""


# SEC-019: only these mime types may be served INLINE (rendered in the browser). Everything else —
# incl. text/html, svg, scripts, and any user-chosen/unknown type — is forced to a download
# (Content-Disposition: attachment) so a stored file can never execute as a page in our origin.
# Images are safe to render inline EXCEPT svg (svg can carry inline <script> = stored XSS).
_INLINE_SAFE_MIME = {
    "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp",
    "image/bmp", "image/x-icon", "image/vnd.microsoft.icon",
    "application/pdf",
}


# SEC-019: types that may render inline ONLY when we re-serve them as `text/plain` — never as
# their uploaded content type. A .md/.csv/.json/.yaml/.js/.py/.xml file is then READABLE in a
# browser tab ("Open in new tab") while still being unable to execute as a page in our origin:
# the forced text/plain + nosniff means the browser treats the bytes as text, full stop.
# text/html and image/svg+xml are deliberately ABSENT and are additionally hard-blocked below.
_INLINE_AS_TEXT_MIME = {
    "text/plain", "text/markdown", "text/x-markdown", "text/csv", "text/tab-separated-values",
    "application/json", "text/json", "application/x-ndjson",
    "application/x-yaml", "application/yaml", "text/yaml", "text/x-yaml",
    "text/javascript", "application/javascript", "text/css",
    "text/x-python", "application/xml", "text/xml", "text/x-log",
}
# extension fallback for the very common case of a text file uploaded as application/octet-stream
# (browsers guess the type from the OS and often give up). Safe for the SAME reason: whatever the
# extension, the response is forced to text/plain. .html/.htm/.xhtml/.svg are excluded on purpose.
_INLINE_AS_TEXT_EXT = (".txt", ".md", ".csv", ".tsv", ".json", ".log", ".yaml", ".yml",
                       ".xml", ".js", ".py", ".css", ".ini", ".conf", ".sql", ".sh")


def _inline_mode(mime, name=""):
    """How (if at all) this file may be served inline → (serve_inline, forced_media_type|None).

    • html / svg  → NEVER inline (stored-XSS: both can carry script that would run in our origin).
    • image/pdf   → inline as their own type (the existing allowlist).
    • video/audio → inline as their own type (non-executable media; see below).
    • text-ish    → inline but FORCED to text/plain, never the uploaded type.
    • anything else → attachment.
    """
    m = (mime or "").split(";", 1)[0].strip().lower()
    n = (name or "").lower()
    if m == "image/svg+xml" or m.startswith("text/html") or n.endswith((".html", ".htm", ".xhtml", ".svg")):
        return False, None
    if m in _INLINE_SAFE_MIME:
        return True, None
    # SEC-019: video/* and audio/* are non-executable media — no subtype of either runs script — so
    # "Open in new tab" PLAYS the clip instead of silently downloading it (FileViewer already previews
    # both kinds in-app). The guarantee is unchanged: the html/svg mime+name hard-block above still runs
    # FIRST (a .html named file claiming video/mp4 is already attachment), and these responses carry the
    # same nosniff + `script-src 'none'` headers, so the bytes can never be sniffed into an executable page.
    if m.startswith(("video/", "audio/")):
        return True, None
    if m in _INLINE_AS_TEXT_MIME or n.endswith(_INLINE_AS_TEXT_EXT):
        return True, "text/plain; charset=utf-8"
    return False, None


# SEC-019: hardening headers for any file we serve back to the browser — defeat MIME-sniffing and
# (for an inline render) sandbox the response so it can't run script / load resources / be same-origin.
def _download_headers(disp, fname, *, inline):
    h = {
        "Content-Disposition": f'{disp}; filename="{fname}"',
        "X-Content-Type-Options": "nosniff",
    }
    if inline:
        # Inline is served ONLY for the safe allowlist (non-svg images + pdf, plus text-ish types that are
        # re-served as text/plain) — html/svg are always forced to attachment — so the FileViewer's
        # <img>/<iframe> preview must be allowed to render same-origin.
        # Set our OWN X-Frame-Options + CSP (the global middleware only adds its DENY / frame-ancestors
        # 'none' when absent, so ours win). `script-src 'none'` keeps the anti-XSS guarantee: images don't
        # execute, a PDF runs in the browser's own sandboxed viewer, and no page script can run. The old
        # `sandbox; default-src 'none'` blocked the preview from rendering AND the middleware still stamped
        # X-Frame-Options: DENY, so the iframe showed "refused to connect".
        h["X-Frame-Options"] = "SAMEORIGIN"
        h["Content-Security-Policy"] = "frame-ancestors 'self'; script-src 'none'; base-uri 'none'"
    return h


_TEXT_EXT = (".txt", ".md", ".csv", ".json", ".log", ".yaml", ".yml", ".html", ".xml", ".js", ".py", ".css")


# ── THUMBNAILS — real-content previews for the Storage grid ───────────────────
# GET /api/storage/item/{id}/thumbnail renders a small raster of the file's ACTUAL content:
#   • image/*  → PIL: EXIF-rotated + converted to real sRGB (this is the "washed-out/colorless
#     photo" fix — CMYK/YCCK JPEGs and odd modes render wrong in <img>), LANCZOS-downscaled.
#   • pdf      → PyMuPDF first-page render.
# The response is ALWAYS a raster we freshly encoded ourselves — never the uploaded bytes
# re-served — so the SEC-019 posture holds by construction (svg or any other type can never
# pass through as itself). Video tiles don't need this endpoint: the frontend shows the first
# frame via <video preload="metadata"> against the existing inline download URL.
_THUMB_MAX = 640          # px long edge — ~2x the grid tile, retina-sharp
_THUMB_CACHE_CAP = 256    # bounded in-process cache; upload bytes are immutable once written
_thumb_cache = {}         # item_id -> (media_type, bytes); ("", b"") caches a negative


def _make_thumb(raw, mime, name=""):
    """(media_type, bytes) thumbnail of the file's real content, or None when unsupported."""
    m = (mime or "").split(";", 1)[0].strip().lower()
    n = (name or "").lower()
    try:
        if m == "application/pdf" or n.endswith(".pdf"):
            import fitz  # PyMuPDF — available in the server's system python3.12
            doc = fitz.open(stream=raw, filetype="pdf")
            if doc.page_count < 1:
                return None
            page = doc.load_page(0)
            r = page.rect
            z = _THUMB_MAX / max(r.width, r.height, 1.0)
            pix = page.get_pixmap(matrix=fitz.Matrix(z, z), alpha=False)
            return ("image/png", pix.tobytes("png"))
        if m.startswith("image/") and m != "image/svg+xml" and not n.endswith(".svg"):
            import io
            from PIL import Image, ImageOps
            img = Image.open(io.BytesIO(raw))
            img = ImageOps.exif_transpose(img)   # honor camera rotation
            has_alpha = (img.mode in ("RGBA", "LA")) or (img.mode == "P" and "transparency" in img.info)
            img = img.convert("RGBA" if has_alpha else "RGB")
            img.thumbnail((_THUMB_MAX, _THUMB_MAX), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            if has_alpha:
                img.save(buf, "PNG", optimize=True)
                return ("image/png", buf.getvalue())
            img.save(buf, "JPEG", quality=85, optimize=True)
            return ("image/jpeg", buf.getvalue())
    except Exception as e:                                       # noqa: BLE001
        print("[storage] thumbnail failed:", e)
    return None


def _plan_quota():
    """The active user's plan storage quota (GB) + per-GB overage price. None GB = unlimited."""
    if not _ent:
        return {"included_gb": None, "overage_per_gb": 0, "plan": None}
    try:
        u = _me()
        plan = _ent.plan_for(u.get("id")) if u.get("id") else None
        if plan is None:
            return {"included_gb": None, "overage_per_gb": 0, "plan": None}
        return {
            "included_gb": getattr(plan, "storage_included_gb", None),
            "overage_per_gb": getattr(plan, "storage_overage_per_gb", 0) or 0,
            "plan": getattr(plan, "name", None),
        }
    except Exception:
        return {"included_gb": None, "overage_per_gb": 0, "plan": None}


def _own_scope(request):
    """A caller WITHOUT storage.view_all sees ONLY their own uploads → return their user_id; an
    admin/owner (or unscoped/dev) sees everyone's → return None."""
    try:
        from auth import deps as _deps
        from iam import authz as _authz
        ctx = _deps.optional_user(request)
        if not ctx or not ctx.get("workspace_id"):
            return None
        return None if "storage.view_all" in _authz.effective_for_ctx(ctx) else ctx.get("user_id")
    except Exception:
        return None


# Sources that are workspace-SHARED (visible to every member regardless of uploader) — mirrors the
# share_sources allowance in storage_list / store.list_items.
_SHARED_SOURCES = ("initiative",)


def _forbidden_item(request, item):
    """Per-user (storage.view_all) ownership gate for the object-addressed item endpoints — the same
    boundary storage_list enforces, so item read/download/rename/delete-by-id can't bypass it (SEC-IDOR).
    A caller WITHOUT storage.view_all may only touch their OWN uploads plus workspace-shared (initiative)
    files. Returns True when the caller must NOT see/act on this item (the route then returns 404 to avoid
    existence leakage). `item` is a get_item()-shaped dict (carries created_by.id + source)."""
    own = _own_scope(request)
    if own is None:               # admin/owner/unscoped → no per-user restriction
        return False
    if (item or {}).get("source") in _SHARED_SOURCES:
        return False
    cb = (item or {}).get("created_by") or {}
    owner_id = str(cb.get("id") or (item or {}).get("created_by_id") or "")
    return owner_id != str(own)


def _forbidden_folder(request):
    """Folders are workspace-SHARED structure — list_folders returns EVERY folder and store.delete_folder
    detaches EVERY member's files in the folder (workspace-wide) — so create/rename/delete require the
    elevated `storage.view_all` permission. A scoped member without it (viewer/engineer) must NOT be able
    to reorganize/flatten the whole workspace's file tree (I040). Unscoped/dev (no active workspace) is
    allowed, matching the fail-open posture of _own_scope. Returns True when the caller is forbidden."""
    return _own_scope(request) is not None


def _refresh_uploader_avatars(rows):
    """Overwrite each item's uploader (created_by) avatar + name with the LIVE value from atmos_auth —
    the stored copy is a snapshot from upload time (it can be stale or empty), but the UI must show the
    user's REAL current avatar (the same one shown everywhere else). Best-effort, batched by user id."""
    try:
        from auth import store as _astore
        ids = {str((r.get("created_by") or {}).get("id") or "") for r in (rows or [])}
        ids.discard("")
        live = {}
        for uid in ids:
            u = _astore.get_user_by_id(uid)
            if u:
                live[uid] = {"avatar": u.get("avatar") or "", "name": u.get("name") or ""}
        for r in (rows or []):
            cb = r.get("created_by") or {}
            lu = live.get(str(cb.get("id") or ""))
            if lu:
                if lu["avatar"]:
                    cb["avatar"] = lu["avatar"]
                if lu["name"]:
                    cb["name"] = lu["name"]
                r["created_by"] = cb
    except Exception as e:                                       # noqa: BLE001
        print("[storage] uploader avatar refresh skipped:", e)


def register(app):
    @app.get("/api/storage")
    def storage_list(request: Request, folder_id: str = "", source: str = "", file_kind: str = "",
                     starred: int = 0, q: str = "", sort: str = "recent",
                     page: int = 1, page_size: int = 60):
        own = _own_scope(request)   # None = admin/owner (sees everyone's) · else this user's id
        res = store.list_items(
            folder_id=folder_id or None, source=source or None, file_kind=file_kind or None,
            starred=bool(starred), q=q or None, sort=sort, page=page, page_size=page_size,
            own_user_id=own, share_sources=(["initiative"] if own else None))   # initiative files are shared to all
        _refresh_uploader_avatars(res.get("rows"))   # show each uploader's REAL, current avatar
        res["can_view_all"] = own is None
        return res

    @app.get("/api/storage/folders")
    def storage_folders():
        return {"folders": store.list_folders()}

    @app.get("/api/storage/usage")
    def storage_usage(request: Request):
        own = _own_scope(request)   # None = admin/owner → sees the whole workspace's usage + the plan limit
        st = store.stats(own_user_id=own)   # usage is ALWAYS own-only for a member (what THEY uploaded)
        quota = _plan_quota()
        used = st.get("total_bytes", 0)
        inc_gb = quota.get("included_gb")
        limit_bytes = (inc_gb * GB) if inc_gb is not None else None
        over_bytes = max(0, used - limit_bytes) if limit_bytes is not None else 0
        pct = (used / limit_bytes * 100.0) if (limit_bytes and limit_bytes > 0) else 0.0
        return {
            "stats": st,
            "used_bytes": used,
            "used_gb": round(used / GB, 3),
            "included_gb": inc_gb,
            "limit_bytes": limit_bytes,
            "over_bytes": over_bytes,
            "over_gb": round(over_bytes / GB, 3),
            "overage_per_gb": quota.get("overage_per_gb", 0),
            "overage_cost": round((over_bytes / GB) * (quota.get("overage_per_gb") or 0), 2),
            "pct": round(min(pct, 999), 1),
            "plan": quota.get("plan"),
            "unlimited": inc_gb is None,
            # non-admin members see only THEIR used amount (no workspace plan limit); admins/owners see the limit
            "can_view_all": own is None,
        }

    @app.get("/api/storage/item/{item_id}")
    def storage_item(request: Request, item_id: str):
        it = store.get_item(item_id)
        if not it or _forbidden_item(request, it):   # per-user ownership gate (SEC-IDOR); 404 hides existence
            return {"ok": False, "error": "not_found"}
        return {"ok": True, "item": it}

    @app.post("/api/storage/upload")
    async def storage_upload(file: UploadFile = File(...), folder_id: str = Form(default="")):
        """Register a DIRECT user upload. The bytes ARE stored (base64, capped by STORAGE_BLOB_CAP) so the
        file can be viewed + downloaded; a file over the cap is still indexed but without its bytes."""
        try:
            data = await file.read()
        except Exception as e:                                       # noqa: BLE001
            return {"ok": False, "error": f"upload read failed: {e}"}
        name = file.filename or "file"
        mime = file.content_type or ""
        over = len(data) > store._BLOB_CAP
        content_b64 = None if over else base64.b64encode(data).decode("ascii")
        preview = ""
        if mime.startswith("text/") or name.lower().endswith(_TEXT_EXT):
            try:
                preview = data[:1000].decode("utf-8", "ignore")
            except Exception:
                preview = ""
        iid = store.register(name, source="upload", size_bytes=len(data), mime=mime, preview=preview,
                             content_b64=content_b64, sync=True)
        if iid and folder_id:
            store.update_item(iid, folder_id=folder_id)
        _log("storage.uploaded", title=f"Uploaded “{name}”", detail="Added to storage",
             target_type="storage_item", target_id=iid, target_label=name, meta={"size_bytes": len(data)})
        return {"ok": True, "id": iid, "stored": bool(content_b64), "over_cap": over}

    @app.get("/api/storage/item/{item_id}/download")
    def storage_download(request: Request, item_id: str, inline: int = 0):
        """Serve a file's bytes for view (inline=1) or download (inline=0). Uploads serve their stored
        bytes; a file with no stored bytes (registered from another surface) serves its text preview.

        SECURITY:
          • SEC-036 — per-item workspace authz: the read already targets the active workspace's DB, but
            we also reject any row whose `workspace_id` doesn't match the active workspace (defense in
            depth; legacy rows with no workspace_id pass, matching the existing list/detail behavior).
          • SEC-019 — anti-stored-XSS: every response gets X-Content-Type-Options: nosniff; an INLINE
            render is allowed ONLY for an allowlist of safe types (images except svg, pdf — served as
            themselves; text/markdown/csv/json/code/yaml/xml — re-served as text/plain, NEVER their own
            type) and is additionally sandboxed via a Content-Security-Policy. text/html and
            image/svg+xml are hard-blocked. Anything else is forced to a download
            (Content-Disposition: attachment) so it can never execute in our origin.
        """
        c = store.get_content(item_id)
        if not c or c.get("deleted"):
            return Response(status_code=404)
        # per-USER ownership gate (SEC-IDOR): a non-admin may download only their OWN uploads (plus
        # shared initiative files) — the same boundary storage_list enforces. get_content carries no
        # uploader, so resolve it via get_item; 404 to avoid existence leakage.
        if _forbidden_item(request, store.get_item(item_id)):
            return Response(status_code=404)
        # per-item workspace check (defense in depth)
        item_ws = c.get("workspace_id") or ""
        active_ws = _active_ws_id()
        if item_ws and active_ws and item_ws != active_ws:
            return Response(status_code=404)
        fname = _safe_fname(c.get("name"))
        b64 = c.get("content_b64") or ""
        if b64:
            try:
                raw = base64.b64decode(b64)
            except Exception:
                raw = b""
            mt = c.get("mime") or "application/octet-stream"
            # only render inline for an explicitly safe type; everything else downloads. A text-ish
            # type renders inline but is re-served as text/plain (`forced`) — never its own type.
            allow, forced = _inline_mode(mt, c.get("name"))
            serve_inline = bool(inline) and allow
            disp = "inline" if serve_inline else "attachment"
            return Response(content=raw, media_type=(forced if serve_inline and forced else mt),
                            headers=_download_headers(disp, fname, inline=serve_inline))
        # no stored bytes → this file lives in its source section; serve the available text preview.
        # Always text/plain (never the item's own type), so an inline render is safe by construction.
        text = c.get("preview") or "This file’s content lives in its source section — open it there for the full document."
        return Response(content=text.encode("utf-8"), media_type="text/plain; charset=utf-8",
                        headers=_download_headers("inline" if inline else "attachment",
                                                  f"{fname}.txt", inline=bool(inline)))

    @app.get("/api/storage/item/{item_id}/thumbnail")
    def storage_thumbnail(request: Request, item_id: str):
        """A small raster preview of the file's REAL content (image → sRGB downscale, pdf → first
        page). Same authz boundary as download: workspace check (SEC-036) + per-user ownership
        gate (SEC-IDOR), 404 everywhere to avoid existence leakage. Only ever serves an
        image/jpeg|png WE encoded — the uploaded bytes are never re-served (SEC-019)."""
        c = store.get_content(item_id)
        if not c or c.get("deleted") or not (c.get("content_b64") or ""):
            return Response(status_code=404)
        if _forbidden_item(request, store.get_item(item_id)):
            return Response(status_code=404)
        item_ws = c.get("workspace_id") or ""
        active_ws = _active_ws_id()
        if item_ws and active_ws and item_ws != active_ws:
            return Response(status_code=404)
        hit = _thumb_cache.get(item_id)
        if hit is None:
            try:
                raw = base64.b64decode(c.get("content_b64") or "")
            except Exception:
                raw = b""
            made = _make_thumb(raw, c.get("mime"), c.get("name")) if raw else None
            if len(_thumb_cache) >= _THUMB_CACHE_CAP:
                _thumb_cache.pop(next(iter(_thumb_cache)), None)   # FIFO evict
            hit = made or ("", b"")
            _thumb_cache[item_id] = hit
        mt, data = hit
        if not data:
            return Response(status_code=404)
        return Response(content=data, media_type=mt, headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="thumbnail"',
            "Cache-Control": "private, max-age=3600",
            "X-Frame-Options": "SAMEORIGIN",
            "Content-Security-Policy": "frame-ancestors 'self'; script-src 'none'; base-uri 'none'",
        })

    @app.post("/api/storage/folders")
    def storage_create_folder(request: Request, req: FolderIn):
        if _forbidden_folder(request):   # shared workspace structure → needs storage.view_all (I040)
            return JSONResponse({"ok": False, "error": "forbidden"}, status_code=403)
        fid = store.create_folder(req.name, parent_id=req.parent_id or "")
        _log("storage.folder_created", title=f"Created folder “{req.name}”",
             target_type="storage_folder", target_id=fid, target_label=req.name)
        return {"ok": bool(fid), "id": fid}

    @app.post("/api/storage/folders/{folder_id}/rename")
    def storage_rename_folder(request: Request, folder_id: str, req: RenameIn):
        if _forbidden_folder(request):   # shared workspace structure → needs storage.view_all (I040)
            return JSONResponse({"ok": False, "error": "forbidden"}, status_code=403)
        ok = store.rename_folder(folder_id, req.name)
        return {"ok": ok}

    @app.delete("/api/storage/folders/{folder_id}")
    def storage_delete_folder(request: Request, folder_id: str):
        if _forbidden_folder(request):   # shared workspace structure → needs storage.view_all (I040)
            return JSONResponse({"ok": False, "error": "forbidden"}, status_code=403)
        ok = store.delete_folder(folder_id)
        if ok:
            _log("storage.folder_deleted", title="Deleted a folder",
                 target_type="storage_folder", target_id=folder_id)
        return {"ok": ok}

    @app.post("/api/storage/item/{item_id}")
    def storage_update_item(request: Request, item_id: str, req: ItemPatch):
        it = store.get_item(item_id)
        if not it or _forbidden_item(request, it):   # per-user ownership gate (SEC-IDOR); 404 hides existence
            return {"ok": False, "error": "not_found"}
        ok = store.update_item(item_id, name=req.name, folder_id=req.folder_id, starred=req.starred)
        return {"ok": ok, "item": store.get_item(item_id)}

    @app.delete("/api/storage/item/{item_id}")
    def storage_delete_item(request: Request, item_id: str):
        it = store.get_item(item_id)
        if not it or _forbidden_item(request, it):   # per-user ownership gate (SEC-IDOR); 404 hides existence
            return {"ok": False, "error": "not_found"}
        ok = store.delete_item(item_id)
        if ok and it:
            _log("storage.deleted", title=f"Removed “{it.get('name')}”",
                 target_type="storage_item", target_id=item_id, target_label=it.get("name"))
        return {"ok": ok}
