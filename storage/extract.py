"""storage.extract — searchable text extraction + office→PDF preview conversion.

Two jobs, both fed by the ORIGINAL uploaded bytes (never mutated, never re-served raw):

  • extract_text(raw, name, mime)  → plain text for the search index (`storage_items.search_text`).
    PDF via PyMuPDF; docx/pptx/xlsx by reading the OOXML zip directly (stdlib only — no
    python-docx dependency); text-family by decoding. Capped (STORAGE_SEARCH_TEXT_CAP) and
    whitespace-normalized, so the DB row stays small and LIKE-searchable.

  • office_pdf(item_id, raw, name, mime) → the file rendered to a real PDF via LibreOffice
    headless (`soffice`), disk-cached per item id (upload bytes are immutable once written, so
    the cache never invalidates). This is what makes docx/xlsx/pptx preview like Google Drive:
    the viewer shows the converted PDF in the same iframe the native-PDF path uses, and the
    grid thumbnail rasterizes its first page. Conversion runs on demand (first preview), is
    bounded to STORAGE_OFFICE_CONCURRENCY parallel `soffice` processes (LibreOffice cold-starts
    ~2-4s; unbounded parallelism only fights for CPU, but a strict serial gate made a folder of
    office files take N × that) and uses a throwaway UserInstallation profile so it can never
    collide with a running desktop LibreOffice or another conversion's profile lock.

Everything is best-effort: any failure returns ''/None and the caller degrades (glyph tile,
text-preview fallback) — never an exception into a request.
"""
import html
import os
import re
import shutil
import subprocess
import tempfile
import threading
import zipfile
from io import BytesIO
from pathlib import Path

SEARCH_TEXT_CAP = int(os.environ.get("STORAGE_SEARCH_TEXT_CAP", "20000"))
# 30s, not 90: this runs on a request thread out of anyio's 40-slot pool, and a 90s ceiling meant a
# handful of pathological documents could park most of that pool while every other sync route in the
# app queued behind them. A document LibreOffice can't convert in 30s isn't going to preview usefully.
OFFICE_TIMEOUT = int(os.environ.get("STORAGE_OFFICE_TIMEOUT", "30"))
_CACHE_DIR = Path(os.environ.get("STORAGE_PREVIEW_CACHE",
                                 str(Path.home() / ".cache" / "atmos_storage" / "office_pdf")))

# extensions LibreOffice converts well; csv/txt/md are text-previewed already, images/pdf native.
OFFICE_EXTS = {"doc", "docx", "rtf", "odt", "ppt", "pptx", "odp", "key", "xls", "xlsx", "ods"}
_OFFICE_MIME_HINTS = ("officedocument", "msword", "ms-excel", "ms-powerpoint", "opendocument", "rtf")

_TEXT_EXTS = {"txt", "md", "csv", "tsv", "json", "log", "yaml", "yml", "xml", "js", "py",
              "css", "ini", "conf", "sql", "sh", "html", "htm"}

# A BOUNDED semaphore, not a single lock: LibreOffice cold-starts ~2-4s and parallel invocations do
# fight for CPU, but a strict serial gate meant a folder of N office files converted N-at-a-time —
# the browser gave up long before the queue drained, which is exactly the "preview fails to load"
# report. 2 concurrent conversions overlap the cold starts without thrashing; each still gets its own
# throwaway UserInstallation profile, so they cannot collide.
_soffice_slots = threading.BoundedSemaphore(max(1, int(os.environ.get("STORAGE_OFFICE_CONCURRENCY", "2"))))


def _ext_of(name):
    n = (name or "").strip().lower()
    return n.rsplit(".", 1)[1] if ("." in n and not n.endswith(".")) else ""


def is_office(name, mime=""):
    m = (mime or "").split(";", 1)[0].strip().lower()
    return _ext_of(name) in OFFICE_EXTS or any(h in m for h in _OFFICE_MIME_HINTS)


def _soffice_bin():
    p = os.environ.get("STORAGE_SOFFICE_BIN") or shutil.which("soffice")
    if p:
        return p
    for cand in ("/opt/homebrew/bin/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice"):
        if os.path.exists(cand):
            return cand
    return None


# ── text extraction (for search) ──────────────────────────────────────────────
_TAG_RX = re.compile(r"<[^>]+>")
_WS_RX = re.compile(r"[ \t\f\v]+")
_NL_RX = re.compile(r"\n{3,}")


def _clean(text, cap=SEARCH_TEXT_CAP):
    text = _WS_RX.sub(" ", text or "")
    text = _NL_RX.sub("\n\n", text)
    return text.strip()[:cap]


def _xml_text(xml_bytes, para_tags=("</w:p>", "</a:p>", "</text:p>")):
    """OOXML/ODF xml → plain text: paragraph closes become newlines, tags stripped, entities unescaped."""
    try:
        s = xml_bytes.decode("utf-8", "ignore")
    except Exception:
        return ""
    for t in para_tags:
        s = s.replace(t, t + "\n")
    return html.unescape(_TAG_RX.sub(" ", s))


def _docx_text(raw, cap):
    with zipfile.ZipFile(BytesIO(raw)) as z:
        names = [n for n in ("word/document.xml",) if n in z.namelist()]
        out = []
        for n in names:
            out.append(_xml_text(z.read(n)))
        return _clean("\n".join(out), cap)


def _pptx_text(raw, cap):
    with zipfile.ZipFile(BytesIO(raw)) as z:
        slides = sorted(n for n in z.namelist()
                        if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
        out = []
        for n in slides[:100]:
            out.append(_xml_text(z.read(n)))
            if sum(len(x) for x in out) > cap * 2:
                break
        return _clean("\n".join(out), cap)


def _xlsx_text(raw, cap):
    with zipfile.ZipFile(BytesIO(raw)) as z:
        if "xl/sharedStrings.xml" not in z.namelist():
            return ""
        return _clean(_xml_text(z.read("xl/sharedStrings.xml"), para_tags=("</si>",)), cap)


def _odf_text(raw, cap):
    with zipfile.ZipFile(BytesIO(raw)) as z:
        if "content.xml" not in z.namelist():
            return ""
        return _clean(_xml_text(z.read("content.xml")), cap)


def _pdf_text(raw, cap):
    import fitz  # PyMuPDF — present in the server's system python3.12
    out = []
    with fitz.open(stream=raw, filetype="pdf") as doc:
        for page in doc:
            out.append(page.get_text())
            if sum(len(x) for x in out) > cap * 2:
                break
    return _clean("\n".join(out), cap)


def extract_text(raw, name="", mime="", cap=SEARCH_TEXT_CAP, allow_convert=True, item_id=None):
    """Best-effort plain text of a file's content for the search index. '' when unsupported.
    allow_convert=False skips the slow LibreOffice route (legacy .doc/.ppt/.xls) so an upload
    request never blocks on a conversion — the caller re-indexes those in the background."""
    if not raw:
        return ""
    ext = _ext_of(name)
    m = (mime or "").split(";", 1)[0].strip().lower()
    try:
        if ext == "pdf" or m == "application/pdf":
            return _pdf_text(raw, cap)
        if ext == "docx":
            return _docx_text(raw, cap)
        if ext == "pptx":
            return _pptx_text(raw, cap)
        if ext == "xlsx":
            return _xlsx_text(raw, cap)
        if ext in ("odt", "odp", "ods"):
            return _odf_text(raw, cap)
        if ext in _TEXT_EXTS or m.startswith("text/"):
            return _clean(raw[: cap * 4].decode("utf-8", "ignore"), cap)
        # binary legacy office (doc/ppt/xls/rtf): converted PDF text, if a conversion exists/works
        if ext in OFFICE_EXTS and allow_convert:
            pdf = office_pdf(item_id, raw, name, m)
            if pdf:
                return _pdf_text(pdf, cap)
    except Exception as e:                                       # noqa: BLE001
        print("[storage] text extraction failed:", name, e)
    return ""


# ── office → PDF (for preview + thumbnail) ────────────────────────────────────
def cached_office_pdf(item_id):
    """The already-converted PDF bytes for an item, or None. Never converts."""
    if not item_id:
        return None
    p = _CACHE_DIR / f"{item_id}.pdf"
    try:
        return p.read_bytes() if p.exists() else None
    except Exception:
        return None


def office_pdf(item_id, raw, name="", mime=""):
    """Convert office bytes → PDF via LibreOffice headless. Disk-cached by item id (bytes are
    immutable). Returns PDF bytes or None. Safe to call from a request thread — bounded by
    OFFICE_TIMEOUT and by STORAGE_OFFICE_CONCURRENCY concurrent soffice processes."""
    hit = cached_office_pdf(item_id)
    if hit:
        return hit
    if not raw or not is_office(name, mime):
        return None
    bin_ = _soffice_bin()
    if not bin_:
        return None
    ext = _ext_of(name) or "docx"
    try:
        with _soffice_slots:
            # re-check the cache inside the gate (a concurrent request may have converted it)
            hit = cached_office_pdf(item_id)
            if hit:
                return hit
            with tempfile.TemporaryDirectory(prefix="atmos_office_") as td:
                src = Path(td) / f"input.{ext}"
                src.write_bytes(raw)
                profile = Path(td) / "lo_profile"
                cmd = [bin_, "--headless", "--norestore", "--invisible",
                       f"-env:UserInstallation=file://{profile}",
                       "--convert-to", "pdf", "--outdir", td, str(src)]
                r = subprocess.run(cmd, capture_output=True, timeout=OFFICE_TIMEOUT)
                out = Path(td) / "input.pdf"
                if r.returncode != 0 or not out.exists():
                    print("[storage] soffice convert failed:", name,
                          (r.stderr or b"")[:200].decode("utf-8", "ignore"))
                    return None
                pdf = out.read_bytes()
        if item_id and pdf:
            try:
                _CACHE_DIR.mkdir(parents=True, exist_ok=True)
                tmp = _CACHE_DIR / f".{item_id}.tmp"
                tmp.write_bytes(pdf)
                tmp.replace(_CACHE_DIR / f"{item_id}.pdf")   # atomic publish
            except Exception as e:                            # noqa: BLE001
                print("[storage] office pdf cache write failed:", e)
        return pdf
    except subprocess.TimeoutExpired:
        print("[storage] soffice convert timed out:", name)
        return None
    except Exception as e:                                       # noqa: BLE001
        print("[storage] office convert failed:", name, e)
        return None


def drop_cached_pdf(item_id):
    """Forget a deleted item's converted preview (best-effort)."""
    try:
        (_CACHE_DIR / f"{item_id}.pdf").unlink(missing_ok=True)
    except Exception:
        pass
