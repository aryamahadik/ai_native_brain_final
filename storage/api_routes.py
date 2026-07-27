"""storage.api_routes — REST endpoints for the Storage section. register(app) mounts /api/storage/*.

Workspace-scoped via the same ASGI AuthMiddleware contextvar as the rest of the app (store resolves the
active DB automatically). All mutations are POST/DELETE (no PATCH — CORS). Direct uploads register
METADATA ONLY (name/size/mime) — the original bytes are NEVER sent or stored, so the prototype never
touches the laptop disk. Best-effort activity logging.
"""
import base64
import os
import re
import threading

from fastapi import Body, File, Form, UploadFile, Request
from fastapi.responses import Response, JSONResponse
from pydantic import BaseModel

from . import store
from . import extract as _extract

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

# ── CONTENT RESOLVERS ────────────────────────────────────────────────────────────────────────
# `store.register()` persists bytes only when a caller passes `content_b64`, and most producers
# don't have them handy — they register METADATA plus a `content_ref` pointing at where the real
# content lives. Nothing ever read that pointer back, so those rows were permanently unviewable:
# /thumbnail 404'd and /download fell through to a text snippet, which is what made most of the
# Storage section un-previewable.
#
# A resolver turns a (source, content_ref) back into real bytes on demand. server.py registers one
# for reports (it can re-render the PDF from the initiative id). Resolvers are best-effort and must
# never raise; a miss simply degrades to today's behaviour.
_CONTENT_RESOLVERS = {}


def register_content_resolver(source, fn):
    """fn(item_dict) -> (bytes, mime) | None. Called only when the row has no stored bytes."""
    _CONTENT_RESOLVERS[source] = fn


def _resolve_bytes(c):
    """Real bytes for a metadata-only row, or None. `c` is a get_content()-shaped dict."""
    fn = _CONTENT_RESOLVERS.get((c or {}).get("source") or "")
    if not fn or not (c or {}).get("content_ref"):
        return None
    try:
        got = fn(c)
    except Exception as e:                                          # never break a download
        print("[storage] content resolver failed:", e)
        return None
    if not got or not got[0]:
        return None
    return got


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


class DuplicateIn(BaseModel):
    # "" = the workspace root; omitted/None = keep the source's folder
    folder_id: str = None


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


# extension → the image type we will FORCE. Only formats every target browser renders natively;
# heic/avif are omitted on purpose (Chrome/Firefox do not decode heic, so an inline attempt would
# just show a broken image — those keep the attachment path and the server-rendered thumbnail).
_IMG_EXT_MIME = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp",
    ".ico": "image/x-icon",
}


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
    # EXTENSION fallback for images. The gate above is MIME-only, but a real upload frequently
    # arrives as `application/octet-stream` (or with no type at all) — the OS simply doesn't know —
    # and `_make_thumb` already classifies those by extension. The mismatch meant a perfectly good
    # .png/.jpg was refused inline and "previewed" as a download. We FORCE the media type from the
    # extension (never echo the uploaded one), exactly as the text branch does, so the SEC-019
    # guarantee is unchanged. `.svg` is deliberately ABSENT (it can carry inline script = stored
    # XSS) and is hard-blocked above regardless.
    for _sfx, _mt in _IMG_EXT_MIME.items():
        if n.endswith(_sfx):
            return True, _mt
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


# Origins allowed to FRAME an inline preview (the PDF/office iframe in FileViewer). Mirrors the
# server's env-driven CORS allowlist (ATMOS_CORS_ORIGINS + the same localhost dev defaults): in dev
# the app (:3000) and the API (:8000) are DIFFERENT origins — port counts — so the old bare
# `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` made every PDF/office iframe show
# "refused to connect" (the docx/pdf-preview-not-showing bug). In production the app + API share
# one origin (Caddy proxies /api/*), so 'self' already covers it and this list is extra-belt only.
_FRAME_DEFAULT = (
    "http://localhost:3000,http://127.0.0.1:3000,http://[::1]:3000,"
    "http://localhost:3001,http://127.0.0.1:3001,http://[::1]:3001,"
    "http://localhost:3007,http://127.0.0.1:3007,http://[::1]:3007,"
    "http://localhost:3011,http://127.0.0.1:3011,http://[::1]:3011"
)
# UNION, not replace: setting ATMOS_CORS_ORIGINS for production used to REPLACE the dev defaults, so the
# first deploy that set it silently broke every PDF/office iframe on any localhost port ("refused to
# connect"). Localhost origins are harmless in production (an attacker's page can't be served from the
# user's own localhost), so keeping both is strictly safer than a config-shaped outage.
_FRAME_ANCESTORS = "'self' " + " ".join(dict.fromkeys(
    o.strip() for o in (os.environ.get("ATMOS_CORS_ORIGINS", "") + "," + _FRAME_DEFAULT).split(",")
    if o.strip()))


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
        # <img>/<iframe> preview must be allowed to render from the app's own origins.
        # Set our OWN X-Frame-Options + CSP (the global middleware only adds its DENY / frame-ancestors
        # 'none' when absent, so ours win). `script-src 'none'` keeps the anti-XSS guarantee: images don't
        # execute, a PDF runs in the browser's own sandboxed viewer, and no page script can run.
        # X-Frame-Options stays for ancient browsers; every modern browser MUST ignore it when the CSP
        # carries frame-ancestors (the spec says so), so the allowlist below is what actually governs.
        h["X-Frame-Options"] = "SAMEORIGIN"
        h["Content-Security-Policy"] = f"frame-ancestors {_FRAME_ANCESTORS}; script-src 'none'; base-uri 'none'"
    return h


# ── THUMBNAILS — real-content previews for the Storage grid ───────────────────
# GET /api/storage/item/{id}/thumbnail renders a small raster of the file's ACTUAL content:
#   • image/*  → PIL: EXIF-rotated + converted to real sRGB (this is the "washed-out/colorless
#     photo" fix — CMYK/YCCK JPEGs and odd modes render wrong in <img>), LANCZOS-downscaled.
#   • pdf      → PyMuPDF first-page render.
# The response is ALWAYS a raster we freshly encoded ourselves — never the uploaded bytes
# re-served — so the SEC-019 posture holds by construction (svg or any other type can never
# pass through as itself). Video tiles don't need this endpoint: the frontend shows the first
# frame via <video preload="metadata"> against the existing inline download URL.
# px long edge. 1024 (was 640) because the tile is not the only consumer: the Storage inspector shows
# this same raster as a 230x150 hero, which at 2x DPR wants ~460px of real pixels for the WIDE side of
# a portrait image — 640 left it visibly soft. Still far below any full-size render.
# 1600 (was 1024, 2026-07-26): this raster is what EVERY surface except the full-screen viewer
# shows, and several of them are far bigger than a grid tile (the Storage inspector hero, a page
# file block, an initiative attachment card). At 2x DPR a 1024px long edge is already soft on a
# ~700px-wide block, which is the "low-res / not HD" half of the report. Knob so it can be tuned
# without a code change; the 40 MP decode ceiling below is the real DoS guard and is unchanged.
_THUMB_MAX = int(os.environ.get("STORAGE_THUMB_MAX", "1600"))
# Bounded in-process cache; upload bytes are immutable once written. Budgeted in BYTES, not entries:
# a 256-entry count cap says nothing about memory (a lossless PNG screenshot thumb is ~20x a photo
# JPEG), and a workspace over 256 files thrashed it — re-paying the decode/LibreOffice cost forever.
_THUMB_CACHE_BYTES = int(os.environ.get("STORAGE_THUMB_CACHE_BYTES", str(64 * 1024 * 1024)))
_thumb_cache = {}         # item_id -> (media_type, bytes) — SUCCESS only, never a negative
_thumb_cache_bytes = 0    # running total of the values above
# DoS guards on the raster path (a workspace member can upload ≤25MB of attacker-crafted bytes,
# then GET /thumbnail forces a full decode). A highly-compressible image or a huge PDF page must
# NOT be able to exhaust the shared uvicorn worker's memory/CPU:
#   • images — REFUSE before decode when header WxH exceeds the cap (Pillow allocs on header dims,
#     and its own DecompressionBombError only fires at 2×MAX_IMAGE_PIXELS ≈ 357M, far too high).
#   • pdf    — never UPSCALE (z capped at 1.0) and bound the output pixmap, so a 1×1-pt page can't
#     be blown up to a giant raster; the render already downscales a large page to fit _THUMB_MAX.
_THUMB_MAX_PIXELS = int(os.environ.get("STORAGE_THUMB_MAX_PIXELS", str(40_000_000)))   # 40 MP decode ceiling
# image extensions — the fallback when the stored mime is missing/octet-stream (HEIC & typeless
# drag-drop uploads carry no image/* mime, so file_kind='image' but _make_thumb would skip them).
_IMG_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tif", ".tiff")
# text-family — a file whose content IS text (txt/md/csv/json/log/code/…). It has no page to
# rasterize, so we TYPESET its first lines onto a paper sheet ourselves: same "show the real
# content" contract as the PDF first page. This is what a .json/.csv/.md attachment needs in
# surfaces that hold BYTES but no extracted text (live chat) — the Storage UI prefers its own
# cheap client-side sheet off the indexed `preview` and never hits this path.
_TEXT_EXT = (".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".xml",
             ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env", ".log", ".sql",
             ".js", ".jsx", ".ts", ".tsx", ".py", ".rb", ".go", ".rs", ".java", ".kt", ".c",
             ".h", ".cc", ".cpp", ".cs", ".php", ".sh", ".bash", ".zsh", ".css", ".scss",
             ".html", ".htm", ".svg", ".vue", ".svelte", ".r", ".m", ".pl", ".lua", ".diff", ".patch")
_TEXT_HEAD_BYTES = 24_000   # only the HEAD is ever read — a 25MB log can't be decoded whole
_TEXT_SHEET = (496, 640)    # portrait paper, under _THUMB_MAX on the long edge
_TEXT_MAX_LINES = 40
_TEXT_MAX_COLS = 300        # a minified 1-line json must not become 25k wrapped rows


def _is_text_file(name, mime):
    n = (name or "").lower()
    m = (mime or "").split(";", 1)[0].strip().lower()
    if n.endswith(_TEXT_EXT):
        return True
    return (m.startswith("text/")
            or m in ("application/json", "application/xml", "application/x-ndjson",
                     "application/javascript", "application/x-yaml", "application/yaml",
                     "application/sql", "application/x-sh", "image/svg+xml"))


def _text_font(px):
    """A real monospace TrueType at `px`, or PIL's bitmap default. Pillow's default font is a
    fixed ~11px bitmap that can't be sized, so a truetype is what makes the sheet look typeset."""
    from PIL import ImageFont
    for p in ("/System/Library/Fonts/Menlo.ttc",
              "/System/Library/Fonts/Supplemental/Courier New.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
              "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf"):
        try:
            return ImageFont.truetype(p, px)
        except Exception:                                        # noqa: BLE001
            continue
    try:
        return ImageFont.load_default()
    except Exception:                                            # noqa: BLE001
        return None


def _text_thumb(raw, name=""):
    """Text bytes → a paper-white sheet of the file's REAL first lines (PNG)."""
    from PIL import Image, ImageDraw
    txt = raw[:_TEXT_HEAD_BYTES].decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")
    txt = txt.replace("\t", "    ").replace("�", " ")
    if not txt.strip():
        return None
    w, h = _TEXT_SHEET
    pad, px, lh = 16, 11, 15
    font = _text_font(px)
    if font is None:
        return None
    img = Image.new("RGB", (w, h), "#ffffff")
    d = ImageDraw.Draw(img)
    # measure once on a wide sample — the font is monospace, so one advance sizes every column
    try:
        adv = max(1.0, d.textlength("0" * 20, font=font) / 20.0)
    except Exception:                                            # noqa: BLE001
        adv = px * 0.6
    cols = max(8, int((w - pad * 2) / adv))
    lines = []
    for src in txt.split("\n"):
        src = src[:_TEXT_MAX_COLS]
        if not src:
            lines.append("")
        while src and len(lines) < _TEXT_MAX_LINES:
            lines.append(src[:cols])
            src = src[cols:]
        if len(lines) >= _TEXT_MAX_LINES:
            break
    y = pad
    for ln in lines[:_TEXT_MAX_LINES]:
        d.text((pad, y), ln, font=font, fill="#3d3a34")
        y += lh
    import io
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return ("image/png", buf.getvalue())


def _pdf_thumb(pdf_raw):
    """First page of a PDF → PNG raster, bounded to _THUMB_MAX on the long edge."""
    import fitz  # PyMuPDF — available in the server's system python3.12
    doc = fitz.open(stream=pdf_raw, filetype="pdf")
    if doc.page_count < 1:
        return None
    page = doc.load_page(0)
    r = page.rect
    # render at up to 2x for crisp text, then the size is still bounded: never upscale a tiny
    # page into a giant raster; a large page downscales to fit _THUMB_MAX.
    z = min(2.0, _THUMB_MAX / max(r.width, r.height, 1.0))
    pix = page.get_pixmap(matrix=fitz.Matrix(z, z), colorspace=fitz.csRGB, alpha=False, annots=True)
    return ("image/png", pix.tobytes("png"))


def _decode_srgb(raw, want_format=False):
    """Image bytes → PIL image in REAL sRGB (RGB/RGBA), EXIF-rotated. THE washed-out-color fix:
    a Display-P3 iPhone photo / Adobe-RGB export / CMYK print JPEG carries an ICC profile; a bare
    mode-convert keeps the wide-gamut pixel VALUES but drops the profile, so the browser reads
    them as sRGB → visibly desaturated. The correct move (and what Drive does) is a colorimetric
    ImageCms conversion THROUGH the embedded profile into sRGB — then untagged output is exact.

    `want_format=True` returns (img, source_format) — the encoder needs to know whether the ORIGINAL
    was lossless (PNG/GIF/BMP/WEBP) so it doesn't re-encode a crisp screenshot as JPEG."""
    import io
    from PIL import Image, ImageCms, ImageOps
    img = Image.open(io.BytesIO(raw))
    src_fmt = (img.format or "").upper()
    _out = (lambda im: (im, src_fmt)) if want_format else (lambda im: im)
    # PRE-DECODE bomb guard: Image.open only reads the header, so img.size is known before
    # the full-frame allocation that exif_transpose/convert/thumbnail force. Refuse here.
    w, h = img.size
    if (w * h) > _THUMB_MAX_PIXELS:
        return (None, src_fmt) if want_format else None
    img = ImageOps.exif_transpose(img)   # honor camera rotation
    # 16-bit integer modes: scale to 8-bit faithfully (a bare convert('L') CLIPS at 255 → a
    # near-black/blown-white thumb)
    if img.mode in ("I", "I;16", "I;16B", "I;16L", "I;16N"):
        try:
            import numpy as np
            a = np.asarray(img, dtype=np.float32)
            img = Image.fromarray((a / 257.0).clip(0, 255).astype("uint8"), "L")
        except Exception:
            img = img.convert("L")
    icc = img.info.get("icc_profile")
    if img.mode == "P":
        img = img.convert("RGBA" if "transparency" in img.info else "RGB")
    elif img.mode == "LA":
        img = img.convert("RGBA")
    has_alpha = img.mode == "RGBA"
    out_mode = "RGBA" if has_alpha else "RGB"
    if icc and img.mode in ("RGB", "RGBA", "CMYK", "L"):
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            dst = ImageCms.createProfile("sRGB")
            # PERCEPTUAL + BLACKPOINTCOMPENSATION rather than RELATIVE_COLORIMETRIC. Perceptual
            # COMPRESSES an out-of-gamut colour instead of pinning it to the sRGB boundary, and BPC
            # stops shadows crushing to black in the same pass.
            #
            # ⚠️ HONEST LIMIT, MEASURED: this changes NOTHING for Display-P3 or AdobeRGB. Those are
            # matrix-shaper profiles with no perceptual table, so littlecms silently falls back to
            # colorimetric clipping whatever intent is requested — verified against the real
            # /System/Library/ColorSync/Profiles/Display P3.icc, where (230,20,60) still lands on
            # (251,0,51). It only helps profiles that CARRY a perceptual LUT (CMYK/output profiles,
            # many scanner profiles). The actual fix for a washed-out PREVIEW is not to re-encode
            # at all: `FileThumb` now points large image surfaces at the ORIGINAL bytes and lets the
            # browser colour-manage them. This raster remains what small tiles use.
            return _out(ImageCms.profileToProfile(
                img, src, dst,
                renderingIntent=ImageCms.Intent.PERCEPTUAL,
                outputMode=out_mode,
                flags=getattr(ImageCms, "FLAGS", {}).get("BLACKPOINTCOMPENSATION", 0)
                if isinstance(getattr(ImageCms, "FLAGS", None), dict) else 0))
        except Exception as e:                                   # noqa: BLE001
            print("[storage] icc→srgb convert failed (keeping the source profile):", e)
            # ⚠️ DO NOT silently drop the profile here. `img.convert()` keeps the wide-gamut pixel
            # VALUES and throws the profile away, so the browser reads P3/AdobeRGB numbers as sRGB
            # — which is precisely the washed-out image this whole function exists to prevent.
            # Any profile lcms rejects (ICC v4 variants, a truncated profile, an RGB profile left
            # on a mode-L image) used to land here. Carrying the ORIGINAL profile through means the
            # browser can still do the conversion itself; only if that also fails do we convert.
            try:
                out = _out(img.convert(out_mode))
                if isinstance(out, tuple):
                    out[0].info["icc_profile"] = icc
                else:
                    out.info["icc_profile"] = icc
                return out
            except Exception:                                    # noqa: BLE001
                pass
    return _out(img.convert(out_mode))


# Formats whose origin is LOSSLESS — a screenshot, a diagram, a chart, a UI mock. Re-encoding one
# as JPEG is what made those thumbnails read soft/washed in the inspector hero, so they stay PNG.
# Photographs (JPEG/HEIC/TIFF source) keep the JPEG branch — a lossless re-encode of a photo is
# ~20x the bytes for no visible gain, and the thumbnail cache is byte-budgeted.
_LOSSLESS_SRC = ("PNG", "GIF", "BMP", "WEBP", "ICO")


def _make_thumb(raw, mime, name="", item_id=""):
    """(media_type, bytes) thumbnail of the file's real content, or None when unsupported."""
    m = (mime or "").split(";", 1)[0].strip().lower()
    n = (name or "").lower()
    head = raw[:1024] if raw else b""
    # a conforming PDF starts with %PDF, but the spec tolerates leading junk and real-world files
    # carry it — so sniff the first block rather than byte 0.
    is_pdf_bytes = b"%PDF" in head
    # OOXML/ODF/iWork are ZIPs, legacy .doc/.xls/.ppt are OLE2 compound files, .rtf is its own
    # literal header. Nothing else can be handed to LibreOffice usefully.
    is_office_bytes = head.startswith((b"PK\x03\x04", b"\xd0\xcf\x11\xe0", b"{\\rtf"))
    try:
        # The branch below is chosen from the RESOLVED BYTES, not the filename alone. A row whose
        # content resolver hands back plain text (an initiative file: its blocks, not the original
        # upload) is still NAMED foo.pdf/foo.docx — the old name-only gate sent those into PyMuPDF
        # and, worse, into a full LibreOffice run, which failed and returned a glyph instead of
        # falling through to the text sheet that WOULD have shown the real content.
        if (m == "application/pdf" or n.endswith(".pdf")) and is_pdf_bytes:
            return _pdf_thumb(raw)
        # office documents (docx/xlsx/pptx/…): LibreOffice → PDF (disk-cached), first page.
        if _extract.is_office(name, m) and is_office_bytes:
            pdf = _extract.office_pdf(item_id, raw, name, m)
            return _pdf_thumb(pdf) if pdf else None
        # accept an image by mime OR by extension (an octet-stream/typeless PNG/JPEG still previews);
        # svg is hard-excluded (SEC-019) both by mime and by name.
        is_image = (m.startswith("image/") or n.endswith(_IMG_EXT))
        if is_image and m != "image/svg+xml" and not n.endswith(".svg"):
            import io
            from PIL import Image
            img, src_fmt = _decode_srgb(raw, want_format=True)
            if img is None:
                return None
            # UPSCALE-SAFE: `thumbnail()` only ever shrinks, so a small source is untouched.
            img.thumbnail((_THUMB_MAX, _THUMB_MAX), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            _icc = img.info.get("icc_profile")
            if img.mode == "RGBA" or src_fmt in _LOSSLESS_SRC:
                # A screenshot/diagram/chart stays LOSSLESS. PNG carries the profile via im.info.
                img.save(buf, "PNG", optimize=True)
                return ("image/png", buf.getvalue())
            # quality 92 + no chroma subsampling: this raster IS the preview in the grid AND the
            # inspector hero — keep color edges (reds especially) crisp instead of 4:2:0-smearing.
            # `icc_profile=` is REQUIRED here: Pillow's PNG plugin falls back to `im.info`, but the
            # JPEG plugin reads ONLY `encoderinfo` — so without this the JPEG branch shipped an
            # UNTAGGED raster while the PNG branch shipped a tagged one. An untagged wide-gamut
            # raster is rendered as sRGB by the browser, i.e. visibly flat: the same washed-out
            # result the colour management above exists to prevent, reintroduced at the last step.
            img.save(buf, "JPEG", quality=92, optimize=True, subsampling=0,
                     **({"icc_profile": _icc} if _icc else {}))
            return ("image/jpeg", buf.getvalue())
        # LAST — a text-family file typesets its own first lines. Deliberately after the image
        # branch so an svg (excluded there by SEC-019) lands here and shows its SOURCE rather
        # than a badge; we still only ever emit a raster WE encoded.
        if _is_text_file(name, m):
            return _text_thumb(raw, name)
    except Exception as e:                                       # noqa: BLE001
        print("[storage] thumbnail failed:", e)
    return None


def _thumb_cache_put(item_id, made):
    """Store a rendered thumbnail, evicting FIFO until the cache is back under its BYTE budget."""
    global _thumb_cache_bytes
    prev = _thumb_cache.pop(item_id, None)
    if prev:
        _thumb_cache_bytes -= len(prev[1])
    _thumb_cache[item_id] = made
    _thumb_cache_bytes += len(made[1])
    while _thumb_cache_bytes > _THUMB_CACHE_BYTES and len(_thumb_cache) > 1:
        k = next(iter(_thumb_cache))
        _thumb_cache_bytes -= len(_thumb_cache.pop(k)[1])


def _thumb_drop(item_id):
    global _thumb_cache_bytes
    prev = _thumb_cache.pop(item_id, None)
    if prev:
        _thumb_cache_bytes -= len(prev[1])


# A file with no renderable thumbnail (an archive, an audio clip, a row whose bytes live elsewhere)
# 404s — and that answer is just as stable as a 200. Without a Cache-Control the browser re-asked on
# every scroll and re-render, so the un-renderable files were the ones hammering the endpoint hardest.
# 5 min (not 1 day): a row CAN gain bytes/a resolver, and a short TTL lets that appear on its own.
def _thumb_404():
    return Response(status_code=404, headers={"Cache-Control": "private, max-age=300"})


def _office_preview_gate(request, item_id):
    """The shared authz + type gate for the office→PDF preview and its status probe. Returns the
    item's METADATA (no blob) when a converted preview is permissible, else None. Reads metadata
    only — the conversion is disk-cached, so the common case never needs the bytes at all."""
    meta = store.get_meta(item_id)
    if not meta or meta.get("deleted") or not meta.get("has_content"):
        return None
    if _forbidden_item(request, meta):                            # SEC-IDOR
        return None
    item_ws = meta.get("workspace_id") or ""
    active_ws = _active_ws_id()
    if item_ws and active_ws and item_ws != active_ws:            # SEC-036
        return None
    if not _extract.is_office(meta.get("name"), meta.get("mime")):
        return None
    return meta


def _office_pdf_for(item_id, meta):
    """The converted PDF for a gated item, or None. Tries the disk cache FIRST and only reads the
    stored blob when a real conversion has to run — the whole point of the metadata-first gate."""
    hit = _extract.cached_office_pdf(item_id)
    if hit:
        return hit
    c = store.get_content(item_id) or {}
    try:
        raw = base64.b64decode(c.get("content_b64") or "")
    except Exception:
        raw = b""
    return _extract.office_pdf(item_id, raw, meta.get("name"), meta.get("mime")) if raw else None


def _bg_index_office(iid, data, name, mime, target):
    """Index a legacy office file's text via the LibreOffice→PDF route, off-request. The target DB
    is captured in the request context (a bare thread inherits no contextvars — §0x rule)."""
    def run():
        try:
            text = _extract.extract_text(data, name, mime, allow_convert=True, item_id=iid)
            if text:
                store._arcade(f"UPDATE {store._ITEMS} SET search_text = :p_st WHERE id = :id",
                              {"p_st": text, "id": iid}, target, kind="command")
        except Exception as e:                                   # noqa: BLE001
            print("[storage] office bg index failed:", e)
    threading.Thread(target=run, daemon=True).start()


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
        store.backfill_search_text_async()   # one-shot: index EXISTING uploads' content for search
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
        # CONTENT text: what makes search find words INSIDE the document (pdf/docx/xlsx/pptx/
        # text — all fast, in-process parses). Legacy binary office (.doc/.ppt/.xls) needs the
        # LibreOffice convert → runs in the background right after (never blocks the upload).
        search_text = ""
        if content_b64:
            try:
                search_text = _extract.extract_text(data, name, mime, allow_convert=False)
            except Exception:
                search_text = ""
        preview = ""
        if mime.startswith("text/") or name.lower().endswith(_TEXT_EXT):
            try:
                preview = data[:1000].decode("utf-8", "ignore")
            except Exception:
                preview = ""
        if not preview and search_text:
            preview = search_text[:1000]   # real first-words snippet for the inspector/list row
        iid = store.register(name, source="upload", size_bytes=len(data), mime=mime, preview=preview,
                             content_b64=content_b64, sync=True, search_text=search_text)
        if content_b64 and not search_text and _extract.is_office(name, mime):
            # legacy office: index via the (slow) converted PDF off-request; also warms the
            # preview cache so the first thumbnail/preview open is instant.
            _bg_index_office(iid, data, name, mime, store._active_db() or store.ARCADE_DB)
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
        # shared initiative files) — the same boundary storage_list enforces. `c` already carries
        # `source` + `created_by_id` for exactly this check (see get_content's docstring), so no
        # second whole-document read is needed; 404 to avoid existence leakage.
        if _forbidden_item(request, c):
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
        # No stored bytes — but the row may carry a `content_ref` we can resolve back into the real
        # file (e.g. a report PDF re-rendered from its initiative). Try that before degrading.
        got = _resolve_bytes(c)
        if got:
            raw, rmime = got
            allow, forced = _inline_mode(rmime, c.get("name"))
            serve_inline = bool(inline) and allow
            return Response(content=raw, media_type=(forced if serve_inline and forced else rmime),
                            headers=_download_headers("inline" if serve_inline else "attachment", fname,
                                                      inline=serve_inline))
        # still nothing → this file lives in its source section; serve the available text preview.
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
        image/jpeg|png WE encoded — the uploaded bytes are never re-served (SEC-019).

        READ ORDER IS LOAD-BEARING. This used to open with store.get_content() — a whole-document
        read that drags `content_b64` (up to ~34 MB of base64) off ArcadeDB — and then a SECOND
        whole-document read via get_item(), BEFORE it ever consulted the raster cache. A 60-tile
        grid therefore performed 120 full-row reads even when every thumbnail was already cached,
        which is the dominant reason previews "sometimes fail to load": the responses take seconds,
        the browser's 6-connections-per-origin limit queues them, requests time out, and the client
        degrades to a glyph. Now: ONE metadata read → authz → cache → bytes only on a real miss."""
        meta = store.get_meta(item_id)
        if not meta or meta.get("deleted"):
            return _thumb_404()
        if not meta.get("has_content") and not _CONTENT_RESOLVERS.get(meta.get("source") or ""):
            return _thumb_404()                       # no bytes and nothing that can produce them
        if _forbidden_item(request, meta):            # meta carries source + created_by(+_id)
            return _thumb_404()
        item_ws = meta.get("workspace_id") or ""
        active_ws = _active_ws_id()
        if item_ws and active_ws and item_ws != active_ws:
            return _thumb_404()
        made = _thumb_cache.get(item_id)
        if made is None:
            mime = meta.get("mime")
            raw = b""
            if meta.get("has_content"):               # only NOW pay for the blob
                c = store.get_content(item_id) or {}
                try:
                    raw = base64.b64decode(c.get("content_b64") or "")
                except Exception:
                    raw = b""
            if not raw:                                # metadata-only row → ask the resolver
                got = _resolve_bytes(meta)
                if got:
                    raw, mime = got
            made = _make_thumb(raw, mime, meta.get("name"), item_id=item_id) if raw else None
            # Cache SUCCESS only. A failure here is very often TRANSIENT — LibreOffice not yet warm,
            # a momentary memory/CPU spike, a pdf renderer hiccup — and caching `("", b"")` made that
            # blip PERMANENT for the life of the process: the file showed a glyph forever and no
            # retry could ever fix it. A miss now simply re-tries on the next request.
            if made:
                _thumb_cache_put(item_id, made)
        if not made or not made[1]:
            return _thumb_404()
        mt, data = made
        return Response(content=data, media_type=mt, headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="thumbnail"',
            "Cache-Control": "private, max-age=86400, immutable",   # upload bytes never change
            "X-Frame-Options": "SAMEORIGIN",
            "Content-Security-Policy": f"frame-ancestors {_FRAME_ANCESTORS}; script-src 'none'; base-uri 'none'",
        })

    @app.get("/api/storage/item/{item_id}/preview")
    def storage_office_preview(request: Request, item_id: str):
        """An OFFICE document (docx/xlsx/pptx/doc/rtf/odt/…) rendered to PDF for the in-app
        viewer — the same LibreOffice conversion the thumbnail uses, disk-cached per item (the
        upload bytes are immutable). Same authz boundary as download (SEC-036 + SEC-IDOR, 404s
        everywhere); the response is a PDF WE generated — never the uploaded bytes re-served —
        with the same inline hardening headers (nosniff + script-src 'none'), so the SEC-019
        posture holds by construction."""
        meta = _office_preview_gate(request, item_id)
        if meta is None:
            return Response(status_code=404)
        pdf = _office_pdf_for(item_id, meta)
        if not pdf:
            return Response(status_code=404)
        fname = _safe_fname(meta.get("name")) + ".pdf"
        headers = _download_headers("inline", fname, inline=True)
        headers["Cache-Control"] = "private, max-age=86400, immutable"   # conversion is immutable
        return Response(content=pdf, media_type="application/pdf", headers=headers)

    @app.get("/api/storage/item/{item_id}/preview/status")
    def storage_office_preview_status(request: Request, item_id: str):
        """Is the converted-PDF preview available for this item? {ok, ready}.

        The viewer used to answer this by sending `HEAD` to /preview, on the belief that Starlette
        serves HEAD for a GET route. That is true of starlette.routing.Route but NOT of FastAPI's
        APIRoute, which only registers the methods it was given — so the probe got a router 405,
        `r.ok` was false, and EVERY office document reported "a rendered preview isn't available"
        even when LibreOffice converted it perfectly. A tiny JSON status route is the honest fix:
        it runs the same (disk-cached) conversion the iframe will hit, so the iframe's GET is then
        a cache hit, and it costs a few bytes instead of downloading the whole PDF twice."""
        meta = _office_preview_gate(request, item_id)
        if meta is None:
            return {"ok": True, "ready": False}       # 200 + ready:false — never a router-level error
        return {"ok": True, "ready": bool(_office_pdf_for(item_id, meta))}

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

    @app.post("/api/storage/item/{item_id}/duplicate")
    def storage_duplicate_item(request: Request, item_id: str, req: DuplicateIn = Body(default=DuplicateIn())):
        """Copy a file — the backend for ⌘C/⌘V in the Storage browser. Reuses the SAME per-user
        ownership gate as read/rename/delete, so a file the caller may not see cannot be copied."""
        it = store.get_item(item_id)
        if not it or _forbidden_item(request, it):   # per-user ownership gate (SEC-IDOR); 404 hides existence
            return {"ok": False, "error": "not_found"}
        copy = store.duplicate_item(item_id, folder_id=(req.folder_id if req.folder_id is not None else None))
        if not copy:
            return {"ok": False, "error": "copy_failed"}
        _log("storage.duplicated", title=f"Copied “{it.get('name')}”",
             target_type="storage_item", target_id=copy.get("id"), target_label=copy.get("name"))
        return {"ok": True, "item": copy}

    @app.delete("/api/storage/item/{item_id}")
    def storage_delete_item(request: Request, item_id: str):
        it = store.get_item(item_id)
        if not it or _forbidden_item(request, it):   # per-user ownership gate (SEC-IDOR); 404 hides existence
            return {"ok": False, "error": "not_found"}
        ok = store.delete_item(item_id)
        if ok and it:
            _extract.drop_cached_pdf(item_id)   # forget the converted preview
            _thumb_drop(item_id)
            _log("storage.deleted", title=f"Removed “{it.get('name')}”",
                 target_type="storage_item", target_id=item_id, target_label=it.get("name"))
        return {"ok": ok}
