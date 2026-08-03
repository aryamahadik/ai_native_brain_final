"""chat_artifacts — the AI chat's file-attachment pipeline: upload → extract → keep → preview.

`register(app)` mounts three routes:

    POST   /api/chat/attachment            multipart(file, thread_id) → the artifact record
    GET    /api/chat/attachment/{id}       the record again (after a reload, for the preview panel)
    DELETE /api/chat/attachment/{id}       drop it (the composer's "remove attachment")

WHY THIS EXISTS AS ITS OWN MODULE, next to the older `/api/chat/extract` in server.py:

  · `/api/chat/extract` answers ONE question — "what text is in this file?" — and keeps no bytes, so
    the chat could never show the file back to you. Every attachment was text-or-nothing.
  · The chat's models (deepseek-v4-flash, the nemotrons) are TEXT-ONLY. So the pipeline's real job is
    to turn ANY file into text the model can read, and to keep the original bytes so the UI can still
    render the actual document. That is two outputs, not one.
  · server.py is ~1.3 MB and edited concurrently; a self-contained module keeps the change to a single
    registration line there.

BYTES ARE KEPT IN THE EXISTING STORAGE REGISTRY, not in a new store. `storage.register(...,
content_b64=...)` already persists an upload's bytes (per-workspace, quota-metered, `STORAGE_BLOB_CAP`
= 25 MB) and `storage/api_routes.py` already serves them back with the right authorization:

    /api/storage/item/{id}/download?inline=1   the original bytes, untouched  → image + pdf + text
    /api/storage/item/{id}/preview             office → PDF (LibreOffice, disk-cached)
    /api/storage/item/{id}/thumbnail           a real first-page raster

So a chat attachment is a first-class file in the Storage section, it counts against the plan's
storage quota, its text is indexed for Storage search, and the preview panel gets pdf/office/image
rendering for free rather than growing a second, weaker copy of it.

ISOLATION comes from the same contextvar every other package uses (`auth.context.active_db()`), set
per-request by the ASGI AuthMiddleware — there is no per-row scoping here, and the middleware already
fails closed for a caller with no active workspace.

NEVER raises into the request: a file that cannot be parsed still becomes a valid attachment with
`has_text: false`, because "I attached a photo of a sunset" must not break the turn.
"""
import asyncio
import base64
import os

from fastapi import Body, File, Form, Request, UploadFile

# Upload guard. Deliberately the same numbers the rest of the chat upload path uses, read at call time
# so an operator's env change applies without editing this file.
MAX_BYTES = int(os.environ.get("CHAT_ATTACH_MAX_BYTES", str(25 * 1024 * 1024)))
# Storage keeps at most this much base64 (see storage.store._BLOB_CAP). A file over it is still
# attached and still readable by the model — it just has no byte-level preview.
BLOB_CAP = int(os.environ.get("STORAGE_BLOB_CAP", str(25 * 1024 * 1024)))

# How many extractions may be IN FLIGHT at once, process-wide.
#
# `run_in_threadpool` hands work to anyio's DEFAULT thread limiter — 40 slots shared by EVERY sync
# route in this app — and an extraction can hold its slot for up to CHAT_PPOCR_TIMEOUT (180s) while a
# PaddleOCR subprocess runs. Nothing else bounds this: the rate limit caps requests per minute, not
# concurrency, so one person dragging in 40 scanned PDFs could occupy the whole pool and stall every
# other synchronous endpoint in the product. It is also the wrong resource to spend: each extraction
# spawns a subprocess that loads OCR models, so running 40 at once is slower than running 4.
#
# An asyncio.Semaphore, NOT a threading one: waiters park on the event loop (free) instead of sitting
# on a pooled thread, so queueing costs no slot at all.
EXTRACT_CONCURRENCY = max(1, int(os.environ.get("CHAT_ATTACH_CONCURRENCY", "3")))
_extract_gate: "asyncio.Semaphore | None" = None


def _gate():
    """The concurrency gate, created lazily so it binds to the running loop (a Semaphore built at
    import time can attach to the wrong loop under reload/test harnesses)."""
    global _extract_gate
    if _extract_gate is None:
        _extract_gate = asyncio.Semaphore(EXTRACT_CONCURRENCY)
    return _extract_gate


# Set by server.py (see `register` there): a chat attachment in a thread that produced an initiative
# is ALSO routed to that initiative. Kept as a hook rather than an import because the routing lives in
# server.py and importing it here would be circular.
INITIATIVE_ROUTER = None


def set_initiative_router(fn):
    """Install the chat-attachment → initiative bridge. `fn(thread_id, filename, data, extracted)`
    returns a dict to attach to the response, or None. Never called if unset."""
    global INITIATIVE_ROUTER
    INITIATIVE_ROUTER = fn


def _active_db():
    try:
        from auth import context as _ctx
        return _ctx.active_db()
    except Exception:                                        # noqa: BLE001 — unscoped/dev
        return None


def _forbidden(request, row):
    """The per-USER ownership gate, identical to the one every other item-addressed Storage route
    enforces (`storage/api_routes._forbidden_item`, SEC-IDOR).

    The workspace contextvar already keeps one tenant out of another's database — but WITHIN a
    workspace, a member without `storage.view_all` may only touch their OWN files. A chat attachment
    is about as private as a file gets (it was uploaded into a personal conversation), so the id being
    guessable-by-enumeration must not be enough to read its extracted text or delete it. Reuses the
    shared helper rather than re-deriving the rule, so the two can never drift.

    Returns True when the caller must NOT see this row; the route then answers "not found" rather
    than "forbidden", so it does not confirm the id exists.
    """
    try:
        from storage import api_routes as _sr
        # `_forbidden_item` reads `created_by.id` / `created_by_id` and `source`.
        return _sr._forbidden_item(request, {
            "source": (row or {}).get("source") or "chat",
            "created_by": (row or {}).get("created_by") or {},
            "created_by_id": (row or {}).get("created_by_id") or "",
        })
    except Exception as e:                                   # noqa: BLE001
        # FAIL CLOSED. If the gate itself cannot be evaluated, refuse — the alternative is serving a
        # private file because an import blew up.
        print("[chat_artifacts] ownership check failed:", e)
        return True


def _ext_of(name):
    n = (name or "").strip()
    if "." not in n or n.endswith("."):
        return ""
    return n.rsplit(".", 1)[1].lower()[:12]


# The file families the preview panel renders differently. Mirrors components/common/fileRecord.js so
# the client never has to guess — one table, decided server-side where the real mime is known.
_IMAGE_EXT = {"png", "jpg", "jpeg", "jpe", "jfif", "gif", "bmp", "webp", "tif", "tiff",
              "heic", "heif", "avif", "ico"}
_OFFICE_EXT = {"doc", "docx", "rtf", "odt", "ppt", "pptx", "odp", "key", "xls", "xlsx", "ods"}
_AV_EXT = {"mp4": "video", "mov": "video", "webm": "video", "mkv": "video", "avi": "video",
           "mp3": "audio", "wav": "audio", "m4a": "audio", "aac": "audio", "ogg": "audio",
           "flac": "audio"}


def _preview_kind(ext, mime, extract_kind):
    """How the panel should RENDER this file (not how it was parsed).
    image | pdf | office | video | audio | text — 'text' is the universal fallback: every artifact has
    extracted text to show even when its bytes can't be rendered."""
    e, m = (ext or "").lower(), (mime or "").lower()
    if e in _IMAGE_EXT or m.startswith("image/"):
        # svg is never rendered as itself anywhere in this app (SEC-019: it can carry inline script,
        # and the storage download route refuses to serve it inline) — it shows as text.
        return "text" if (e == "svg" or m == "image/svg+xml") else "image"
    if e == "pdf" or "pdf" in m:
        return "pdf"
    if e in _OFFICE_EXT:
        return "office"
    if e in _AV_EXT:
        return _AV_EXT[e]
    if m.startswith("video/"):
        return "video"
    if m.startswith("audio/"):
        return "audio"
    if extract_kind == "image":
        return "image"
    return "text"


def _guess_mime(name, ext, res):
    """A mime for the STORED BYTES — which is NOT the extractor's mime.

    The extractor reports the mime of what it PRODUCED ('text/markdown' for a docx it converted). Serving
    the original bytes under that would be a lie: a .docx labelled text/markdown renders as mojibake in
    the browser instead of routing to the office→PDF preview. So the filename decides, and the extractor's
    mime is only borrowed when it actually read the bytes AS text (engine 'text' = raw UTF-8 decode).
    """
    import mimetypes
    guess = mimetypes.guess_type(name or "")[0]
    if guess:
        return guess
    if ext in _IMAGE_EXT:
        return f"image/{'jpeg' if ext in ('jpg', 'jpe', 'jfif') else ext}"
    if (res or {}).get("engine") == "text":
        return (res or {}).get("mime") or "text/plain"
    return "application/octet-stream"


def _record(item_id, name, mime, ext, size, res, kind):
    """The ONE response shape, shared by POST and GET so the composer chip and the reloaded preview
    panel read identical fields."""
    text = (res or {}).get("text") or ""
    return {
        "ok": True,
        "id": item_id,
        "name": name,
        "ext": ext,
        "mime": mime,
        "kind": kind,
        "size_bytes": int(size or 0),
        "text": text,
        "chars": len((res or {}).get("text") or ""),
        "truncated": bool((res or {}).get("truncated")),
        "engine": (res or {}).get("engine") or "",
        "has_text": bool(text.strip()),
        # Why there is no text, when there isn't. Shown in the panel instead of a blank pane, and it is
        # NOT an error: a photo with no writing in it is a perfectly good attachment.
        "note": "" if text.strip() else ((res or {}).get("error") or "no readable text in this file"),
        # WHY THE FAILURE IS A SEPARATE FLAG AND `ok` STAYS TRUE. `ok` means the UPLOAD succeeded, and
        # the adapter branches on it to decide whether it has an artifact at all — flipping it would
        # throw away the stored bytes and the preview for a file that is on disk and perfectly
        # previewable. But with only `ok` to look at, the composer rendered an unreadable attachment
        # as a completely healthy chip, so the ONLY channel that ever told the user extraction had
        # failed was the model's prose in the next turn. These three fields are what the chip needs to
        # say so at the moment it happens.
        #   · extract_ok    — did we get text out of it
        #   · note_kind     — whose problem it is: the server's, the file's, or nobody's
        #   · engines_missing — the operator's remedy, when that is the cause
        "extract_ok": bool(text.strip()),
        "note_kind": ("ok" if text.strip()
                      else "extractor_unavailable" if (res or {}).get("operator_error")
                      else "unreadable"),
        "engines_missing": (res or {}).get("engines_missing") or [],
        "has_bytes": bool(item_id) and int(size or 0) <= BLOB_CAP,
    }


def register(app):
    @app.post("/api/chat/attachment")
    async def chat_attachment_upload(request: Request,
                                     file: UploadFile = File(...),
                                     thread_id: str = Form(default="")):
        """Upload ONE chat attachment: read → extract text (PP-OCRv6 medium / MarkItDown / Kreuzberg /
        raw UTF-8, see chat_files) → keep the bytes in the workspace's Storage registry → return the
        record the composer needs.

        The extraction is BLOCKING (an OCR subprocess, a LibreOffice/parser call) so it runs in the
        threadpool — the event loop must stay free or every other chat turn stalls behind one upload.
        """
        from starlette.concurrency import run_in_threadpool
        import chat_files

        name = os.path.basename(getattr(file, "filename", "") or "attachment")
        ext = _ext_of(name)

        # THROTTLE FIRST, before a single byte is buffered. A caller already over the limit must not
        # still be able to make the server hold 25 MB in memory per request — that is the flood the
        # limit exists to stop. (Its own `chat_attach` scope, deliberately NOT the shared `extract`
        # bucket, which is 10/60s and is also spent by initiative and page uploads.)
        # Lazily imported and never fatal: a missing limiter must not disable attachments.
        try:
            from security.ratelimit import check as _rl_check
            from auth import context as _ctx
            who = _ctx.active_workspace_id() or _ctx.active_user() or "anon"
            _rl_check(f"chat_attach:{who}", int(os.environ.get("RL_CHAT_ATTACH_LIMIT", "30")), 60)
        except ImportError:
            pass

        # Bounded read: never buffer an unbounded body into memory (the +1 is what makes "exactly at
        # the cap" pass and "one byte over" fail, without reading the whole oversize body).
        try:
            data = await file.read(MAX_BYTES + 1)
        except Exception as e:                               # noqa: BLE001
            return {"ok": False, "name": name, "error": f"upload read failed: {type(e).__name__}"}
        if not data:
            return {"ok": False, "name": name, "error": "empty file"}
        if len(data) > MAX_BYTES:
            return {"ok": False, "name": name,
                    "error": f"file too large ({len(data) // (1024 * 1024)} MB · "
                             f"max {MAX_BYTES // (1024 * 1024)} MB)"}

        # IMAGES ARE READ LOCALLY, BY OCR ONLY (2026-08-02). This used to run a remote vision
        # description CONCURRENTLY with OCR and merge the two. That model is retired: it was a paid
        # call for a job PP-OCRv6 already does on-box, and it was the only step in the upload path
        # that sent user image bytes off the machine. `chat_files.extract_text` routes an image to
        # PaddleOCR itself, so there is nothing to overlap and nothing to merge.
        # To restore: name a `vision_model` in brain/provider.py, set CHAT_VISION_ENABLED=1, and
        # re-add the gather + `chat_vision.merge` here (the module is still on disk).
        async with _gate():                       # see EXTRACT_CONCURRENCY
            res = await run_in_threadpool(chat_files.extract_text, name, data)
        res = res or {}
        mime = _guess_mime(name, ext, res)
        kind = _preview_kind(ext, mime, res.get("kind"))

        # No description to fold in — `res["engine"]` is whatever chat_files used ("ppocr" for an
        # image it read, or the honest failure note when an image genuinely carries no text. That
        # note matters: OCR reports ABSENCE of characters, which is not the same as "nothing is in
        # this picture", and the system prompt tells the model to say so rather than guess).

        # KEEP THE BYTES. sync=True because we need the id back in THIS response — the composer must be
        # able to point its preview at a real item before the user sends. `search_text` is what makes
        # the file's CONTENTS findable in Storage search, and it is also how the preview panel gets the
        # extracted text back after a page reload (the bytes are never shipped for that).
        item_id = ""
        text = res.get("text") or ""

        def _persist():
            """base64-encode the bytes and INSERT the row.

            RUNS IN THE THREADPOOL, and that matters: this handler is `async def`, so anything it
            does inline runs ON THE EVENT LOOP. A 25 MB attachment means a ~33 MB base64 encode plus
            an INSERT of that string into ArcadeDB — hundreds of milliseconds to seconds of pure CPU
            and blocking socket I/O during which NOTHING else in the server progresses: not another
            chat's SSE stream, not a health check. The extraction above was already offloaded; this
            is the larger of the two costs.
            """
            import storage as _storage
            b64 = base64.b64encode(data).decode("ascii") if len(data) <= BLOB_CAP else ""
            return _storage.store.register(
                name, source="chat", size_bytes=len(data), mime=mime,
                # source_id EMPTY, deliberately. `register()` treats a truthy source_id as an
                # idempotency key and DELETEs any existing row that matches (store.py: "a re-register
                # of the same (source, source_id) updates rather than duplicates"). A key built from
                # (thread, filename) looks reasonable and is a data-loss bug here: attaching
                # `report.pdf` twice in one thread — two revisions, or the same file to two different
                # questions — would delete the first row out from under a message that still points a
                # preview URL at it. Every upload is its own artifact.
                source_id="",
                content_ref=f"chat_thread:{(thread_id or '').strip()}",
                preview=text[:600], search_text=text, content_b64=b64, sync=True,
                # CARRY THE REAL REASON. Without `note` the investigation lane (server.py) and the
                # panel both fall back to a generic "no text could be extracted" — so "this server
                # has no OCR engine installed" (operator fault, fixable) and "this photo has no
                # writing in it" (a fact about the file) were indistinguishable. Since the vision
                # description was retired every textless image lands here, so that mattered more.
                meta={"thread_id": (thread_id or "").strip(), "engine": res.get("engine") or "",
                      "chars": len(text), "kind": kind, "truncated": bool(res.get("truncated")),
                      "note": ("" if text.strip() else (res.get("error") or "")),
                      "operator_error": bool(res.get("operator_error")),
                      "engines_missing": res.get("engines_missing") or []},
            ) or ""

        try:
            item_id = await run_in_threadpool(_persist)
            # `register()` swallows its INSERT error and still returns the id it minted, so a truthy
            # id is NOT proof the row exists. Read it back: an id that resolves to nothing would
            # become a preview URL that 404s on click, which is worse than offering no preview.
            if item_id:
                import storage as _storage
                if not await run_in_threadpool(_storage.store.get_meta, item_id, _active_db()):
                    print("[chat_artifacts] storage row did not persist:", item_id)
                    item_id = ""
        except Exception as e:                               # noqa: BLE001 — the text still works
            print("[chat_artifacts] storage register failed:", e)
            item_id = ""

        out = _record(item_id, name, mime, ext, len(data), res, kind)

        # The investigation→initiative bridge: a file attached in a thread that produced an initiative
        # updates THAT initiative (read → freshness → apply → file it), the same flow a manual upload
        # in the Files tab runs. Best-effort and strictly additive — it can never fail the upload.
        #
        # KNOWN TRADE-OFF: that path registers its OWN Storage row (initiatives/files.py ~278), so a
        # file routed to an initiative ends up with two rows — this one (which holds the bytes and is
        # what the chat previews) and the initiative's metadata-only mirror — and its size is counted
        # twice against the storage quota. The older /api/chat/extract avoided this by skipping its
        # own registration when routing, but it also kept no bytes, which is exactly why the chat
        # could never show a file back. Keeping the preview is worth more than perfectly-attributed
        # quota in this one case; de-duplicating properly means teaching the initiative-file pipeline
        # to carry bytes, which is a change to that pipeline, not to the chat.
        if INITIATIVE_ROUTER and (thread_id or "").strip() and res.get("ok"):
            try:
                upd = await INITIATIVE_ROUTER(request, thread_id.strip(), name, data, res)
                if upd:
                    out["initiative_update"] = upd
            except Exception as e:                           # noqa: BLE001
                print("[chat_artifacts] initiative routing failed:", e)
        return out

    @app.get("/api/chat/attachment/{item_id}")
    def chat_attachment_get(request: Request, item_id: str):
        """The record again — what the preview panel asks for after a reload, when the browser no
        longer holds the File and the message only carries the artifact's id.

        Reads `search_text` with an EXPLICIT projection: `SELECT FROM storage_items` pulls the whole
        document including `content_b64`, which is up to ~34 MB of base64 per row. The panel needs the
        text, never the bytes (those come from the storage download route, streamed).
        """
        try:
            from brain import arcade as _arcade
            db = _active_db()
            sql = ("SELECT id, name, mime, ext, size_bytes, search_text, preview, meta, "
                   "has_content, deleted, source, created_by, created_by_id "
                   "FROM storage_items WHERE id = :id LIMIT 1")
            rows = (_arcade.query_on(db, sql, {"id": item_id}) if db
                    else _arcade.query(sql, {"id": item_id})) or []
        except Exception as e:                               # noqa: BLE001
            return {"ok": False, "id": item_id, "error": f"lookup failed: {type(e).__name__}"}
        if not rows or rows[0].get("deleted") or _forbidden(request, rows[0]):
            return {"ok": False, "id": item_id, "error": "not found"}
        r = rows[0]
        meta = r.get("meta")
        if isinstance(meta, str):
            import json as _json
            try:
                meta = _json.loads(meta)
            except Exception:                                # noqa: BLE001
                meta = {}
        meta = meta if isinstance(meta, dict) else {}
        text = r.get("search_text") or r.get("preview") or ""
        name = r.get("name") or "attachment"
        ext = r.get("ext") or _ext_of(name)
        # the mime was already resolved at upload time and stored on the row — never re-guess it here
        mime = r.get("mime") or ""
        out = _record(item_id, name, mime, ext, r.get("size_bytes"),
                      {"text": text, "engine": meta.get("engine"),
                       "truncated": meta.get("truncated"),
                       # replayed so a RELOADED attachment explains itself exactly as it did on upload
                       "error": meta.get("note") or None,
                       "operator_error": bool(meta.get("operator_error")),
                       "engines_missing": meta.get("engines_missing") or []},
                      meta.get("kind") or _preview_kind(ext, mime, None))
        out["has_bytes"] = bool(r.get("has_content"))
        # THE PANEL LABELS THIS "what the AI read", so it must not quietly show less than the model
        # got. The extractor caps text at CHAT_ATTACH_MAX_CHARS (120,000) but `storage.register`
        # hard-truncates `search_text` at 60,000, so a long document is HALVED on the way back.
        # `meta.chars` recorded the real length at upload time — report both and let the panel say so.
        full = int(meta.get("chars") or 0)
        out["chars"] = full or len(text)
        out["shown_chars"] = len(text)
        out["text_truncated"] = bool(full and len(text) < full)
        return out

    @app.delete("/api/chat/attachment/{item_id}")
    def chat_attachment_delete(request: Request, item_id: str):
        """Remove an attachment the user took back out of the composer. Soft-delete through the same
        Storage path the Storage section uses, so the row leaves the file list and stops counting
        against the quota. Best-effort: a failure here must never block the composer.

        Gated by the SAME ownership rule as the read: without it, a caller could soft-delete any
        workspace file by id — a destructive action reachable by enumeration.
        """
        try:
            import storage as _storage
            db = _active_db()
            row = _storage.store.get_meta(item_id, target=db) or {}
            if not row or _forbidden(request, row):
                return {"ok": False, "id": item_id, "error": "not found"}
            _storage.store.delete_item(item_id, target=db)
            return {"ok": True, "id": item_id}
        except Exception as e:                               # noqa: BLE001
            return {"ok": False, "id": item_id, "error": str(e)[:160]}

    # ── ATTACH A PAGE ────────────────────────────────────────────────────────────────────────────
    @app.post("/api/chat/attach-page")
    async def chat_attach_page(request: Request, body: dict = Body(...)):
        """Attach one of the workspace's PAGES to the chat, so the model can read it.

        THE WHOLE DESIGN IS THAT THIS PRODUCES AN ORDINARY ATTACHMENT. The page's blocks are rendered
        to markdown and stored through the SAME Storage row a file upload creates, with the same
        `source="chat"` and the same `_record` shape. Nothing downstream needs to learn about pages:
        the <attachment> envelope, the side-panel preview, the reload path, Storage search, and the
        investigation lane's `_attached_docs` all keep working because what they receive is what they
        have always received. A parallel "page attachment" concept would have meant touching every
        one of those, and every one of them is a place to forget.

        IT IS A SNAPSHOT, NOT A POINTER, and that is deliberate. A page is live and editable, so a
        pointer would let the evidence under a finished conversation change silently — the model
        answers about revision 7, someone edits, and the transcript now reads as though it answered
        about revision 9. The stored `rev` records exactly which version was read, and re-attaching
        gives you the current one.
        """
        from starlette.concurrency import run_in_threadpool
        from pages import render as _prender
        from pages import store as _pstore

        page_id = str((body or {}).get("page_id") or "").strip()
        thread_id = str((body or {}).get("thread_id") or "").strip()
        # WHICH generated document produced this page, when the attach came from the investigation
        # picker ticking an AI-written draft. Stored so the picker can tell "the page for that draft"
        # from "a page someone attached by hand", exactly rather than by matching titles.
        draft_id = str((body or {}).get("draft_id") or "").strip()[:64]
        if not page_id:
            return {"ok": False, "error": "page_id is required"}

        try:
            from security.ratelimit import check as _rl_check
            from auth import context as _ctx
            who = _ctx.active_workspace_id() or _ctx.active_user() or "anon"
            _rl_check(f"chat_attach:{who}", int(os.environ.get("RL_CHAT_ATTACH_LIMIT", "30")), 60)
        except ImportError:
            pass

        db = _active_db()

        # SECURITY, and it is load-bearing: the id comes from the CLIENT. `store.get_page` runs
        # `_can_see` internally and returns None for a page this user may not read (private, or
        # restricted to an audience they are not in), so a guessed or copied id cannot pull another
        # person's page into a chat that their teammates can then read. The workspace-DB contextvar
        # (§0x) keeps this inside one tenant; `_can_see` is what handles WITHIN a tenant.
        page = await run_in_threadpool(_pstore.get_page, page_id, db)
        if not page:
            return {"ok": False, "error": "page not found"}

        rendered = await run_in_threadpool(_prender.render_page, page, db)
        md = rendered.get("markdown") or ""
        title = (page.get("title") or "Untitled").strip() or "Untitled"
        name = f"{title}.md"
        data = md.encode("utf-8")

        # The shape `chat_files.extract_text` returns, so `_record` needs no special case. `engine`
        # is what the model is shown in `extracted_by=` — naming it "page" tells it this is the
        # page's own structured content, not a lossy OCR pass or a guess.
        res = {"ok": bool(md.strip()), "name": name, "text": md, "chars": len(md),
               "truncated": bool(rendered.get("truncated")), "mime": "text/markdown",
               "engine": "page", "kind": "page"}
        if not md.strip():
            res["error"] = "this page has no readable content yet"

        def _persist():
            import storage as _storage
            return _storage.store.register(
                name, source="chat", size_bytes=len(data), mime="text/markdown",
                source_id="",                       # every attach is its own artifact (see the upload path)
                content_ref=f"chat_thread:{thread_id}",
                preview=md[:600], search_text=md,
                content_b64=base64.b64encode(data).decode("ascii") if len(data) <= BLOB_CAP else "",
                sync=True,
                meta={"thread_id": thread_id, "engine": "page", "chars": len(md), "kind": "page",
                      "truncated": bool(rendered.get("truncated")),
                      # the receipt: WHICH page and WHICH revision this snapshot came from
                      "page_id": page_id, "page_rev": page.get("rev"), "draft_id": draft_id,
                      "page_icon": page.get("icon") or "", "page_title": title,
                      "page_blocks": rendered.get("blocks") or 0},
            ) or ""

        item_id = ""
        try:
            item_id = await run_in_threadpool(_persist)
            if item_id:
                import storage as _storage
                if not await run_in_threadpool(_storage.store.get_meta, item_id, db):
                    print("[chat_artifacts] page attachment did not persist:", item_id)
                    item_id = ""
        except Exception as e:                               # noqa: BLE001 — the text still works
            print("[chat_artifacts] page attach register failed:", e)

        out = _record(item_id, name, "text/markdown", "md", len(data), res, "page")
        out["page_id"] = page_id
        out["page_title"] = title
        out["page_icon"] = page.get("icon") or ""
        return out


    @app.post("/api/chat/attach-artifact")
    async def chat_attach_artifact(request: Request, body: dict = Body(...)):
        """Attach a web page the AI BUILT (`render_html`) to the chat as a readable document.

        WHY THIS IS NOT `attach-page`. A page attach runs the blocks through `pages/render.py`, and
        that renderer deliberately emits `[interactive web page: <title>]` for an html_artifact and
        nothing else — inlining the markup there would change every page attach and re-open the
        boundary that module exists to defend. So the artifact is attached directly: its HTML is run
        through the SAME extractor an uploaded .html file goes through, which yields the readable
        text without the markup ever being treated as a document to render.

        Everything else is `attach-page` line for line — the same Storage row, the same `source="chat"`,
        the same `_record` shape — so the envelope, the preview panel, the reload path and the
        investigation's `_attached_docs` all keep working with no knowledge that artifacts exist.
        """
        from starlette.concurrency import run_in_threadpool

        artifact_id = str((body or {}).get("artifact_id") or "").strip()
        thread_id = str((body or {}).get("thread_id") or "").strip()
        draft_id = str((body or {}).get("draft_id") or "").strip()[:64]
        title_in = str((body or {}).get("title") or "").strip()[:200]
        if not artifact_id:
            return {"ok": False, "error": "artifact_id is required"}

        # The same per-workspace `chat_attach` bucket the upload path uses — deliberately not the
        # shared `extract` one, which initiative and page uploads also spend. Never fatal.
        try:
            from security.ratelimit import check as _rl_check
            from auth import context as _ctx
            who = _ctx.active_workspace_id() or _ctx.active_user() or "anon"
            _rl_check(f"chat_attach:{who}", int(os.environ.get("RL_CHAT_ATTACH_LIMIT", "30")), 60)
        except ImportError:
            pass

        from pages import html_artifacts as _hart
        art = await run_in_threadpool(_hart.get, artifact_id)   # workspace-scoped by the active DB
        if not art or not art.get("html"):
            return {"ok": False, "error": "that document is no longer available — ask for it again"}

        title = (title_in or art.get("title") or "Untitled").strip()[:200] or "Untitled"
        name = f"{title}.html"
        data = str(art["html"]).encode("utf-8")

        import chat_files
        res = await run_in_threadpool(chat_files.extract_text, name, data)
        text = res.get("text") or ""

        db = _active_db()

        def _persist():
            import storage as _storage
            return _storage.store.register(
                name, source="chat", size_bytes=len(data), mime="text/html",
                source_id="",
                content_ref=f"chat_thread:{thread_id}",
                preview=text[:600], search_text=text,
                content_b64=base64.b64encode(data).decode("ascii") if len(data) <= BLOB_CAP else "",
                sync=True,
                meta={"thread_id": thread_id, "engine": res.get("engine") or "",
                      "chars": len(text), "kind": "text",
                      "truncated": bool(res.get("truncated")),
                      "artifact_id": artifact_id, "draft_id": draft_id},
            ) or ""

        item_id = ""
        try:
            item_id = await run_in_threadpool(_persist)
            if item_id:
                import storage as _storage
                if not await run_in_threadpool(_storage.store.get_meta, item_id, db):
                    print("[chat_artifacts] artifact attachment did not persist:", item_id)
                    item_id = ""
        except Exception as e:                               # noqa: BLE001 — the text still works
            print("[chat_artifacts] artifact attach register failed:", e)

        out = _record(item_id, name, "text/html", "html", len(data), res, "text")
        out["artifact_id"] = artifact_id
        return out
