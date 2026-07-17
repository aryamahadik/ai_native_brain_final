"""File-attachment text extraction for the AI chat.

Two-engine, never-break pipeline:

  • **PP-OCRv5** (PaddleOCR) — the OCR engine for the files that need real text recognition: IMAGES and
    SCANNED PDFs. PP-OCRv5 is lightweight (mobile det+rec models, CPU-friendly on Apple Silicon — "easy
    compute"), multilingual (100+ languages), and accurate. It runs in its OWN isolated venv via the
    `ppocr_extract.py` SUBPROCESS, so (a) PaddlePaddle can never clash with the brain's torch/transformers
    and (b) its model memory is released after each call (safe on a 16 GB machine).

  • **Kreuzberg (+ Tesseract)** — native, fast extraction for the document formats: CSV, XLSX/XLS, DOCX/
    DOC, PPTX/PPT, HTML, EPUB, TXT/MD and code. Tesseract is Kreuzberg's built-in OCR backend for any
    images embedded in those documents. Kreuzberg is also the universal recovery path if PP-OCRv5 is
    unavailable or fails. Plain UTF-8 decoding is the last resort.

Routing: a DIGITAL PDF is read natively by Kreuzberg first (fast, lossless); only a scanned/empty PDF
falls through to PP-OCRv5. Images always go to PP-OCRv5. Documents go straight to Kreuzberg. Both engines
are local + free (no cloud, P2-private).

NEVER raises to the caller — always returns {ok, name, text|error, …}. The chat must not break because a
file couldn't be parsed.
"""
import os
import sys
import tempfile
import subprocess
from security.subproc_env import untrusted_env

# Upload + extracted-text caps (env-overridable). ~4 chars/token ⇒ 120k chars ≈ 30k tokens, fits every model.
MAX_BYTES = int(os.environ.get("CHAT_ATTACH_MAX_BYTES", str(25 * 1024 * 1024)))   # 25 MB upload cap
MAX_CHARS = int(os.environ.get("CHAT_ATTACH_MAX_CHARS", str(120_000)))            # ~30k tokens cap

# Make Kreuzberg's Tesseract OCR backend functional: point TESSDATA_PREFIX at an installed tessdata dir
# (Kreuzberg's bundled binary otherwise looks for a build-time CI path that doesn't exist → OCR fails).
if not os.environ.get("TESSDATA_PREFIX"):
    for _td in ("/opt/homebrew/share/tessdata", "/usr/local/share/tessdata", "/usr/share/tessdata"):
        if os.path.isfile(os.path.join(_td, "eng.traineddata")):
            os.environ["TESSDATA_PREFIX"] = _td
            break

# ── PP-OCRv5 (isolated PaddleOCR venv + subprocess) ──────────────────────────────────────────────────
_PPOCR_VENV = os.path.expanduser(os.environ.get("CHAT_PPOCR_VENV", "~/.ppocr-venv"))
_PPOCR_PY = os.path.join(_PPOCR_VENV, "bin", "python")
_PPOCR_SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ppocr_extract.py")
_PPOCR_TIMEOUT = int(os.environ.get("CHAT_PPOCR_TIMEOUT", "180"))
# image extensions PP-OCRv5 owns; PDFs are handled with a native-first / OCR-fallback policy below.
_IMAGE_EXTS = {e.strip().lower() for e in os.environ.get(
    "CHAT_PPOCR_EXTS", ".png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.gif").split(",") if e.strip()}


def _ppocr_available():
    return os.path.isfile(_PPOCR_PY) and os.access(_PPOCR_PY, os.X_OK) and os.path.isfile(_PPOCR_SCRIPT)


def _as_plain_text(data):
    """If the bytes are really UTF-8 text (code, config, log, any odd extension), return them as a
    string — else None (binary). The last-resort fallback for files no engine could parse."""
    try:
        s = data.decode("utf-8")
    except UnicodeDecodeError:
        try:
            s = data.decode("utf-8", errors="ignore")
        except Exception:                                    # noqa: BLE001
            return None
    if not s.strip():
        return None
    sample = s[:4000]
    ctrl = sum(1 for c in sample if ord(c) < 9 or 13 < ord(c) < 32)   # reject binary masquerading as text
    if sample and ctrl / len(sample) > 0.05:
        return None
    return s.strip()


def _extract_ppocr(data, suffix):
    """Run PP-OCRv5 (isolated venv subprocess) on the bytes → (text, error). Never raises. Subprocess
    isolation keeps PaddlePaddle off the server process and frees its model memory on exit."""
    if not _ppocr_available():
        return "", "PP-OCRv5 not installed (its venv is missing)"
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(suffix=(suffix or ".png"), delete=False) as f:
            f.write(data)
            tmp = f.name
        # quiet Paddle's banner; force CPU (no CUDA on this Mac) so it never probes a missing GPU.
        env = untrusted_env(allow_names=("TESSDATA_PREFIX",), allow_prefixes=("CHAT_PPOCR_", "FLAGS_", "PADDLE"), extra={"FLAGS_use_mkldnn": os.environ.get("FLAGS_use_mkldnn", "1")})
        r = subprocess.run([_PPOCR_PY, _PPOCR_SCRIPT, tmp], capture_output=True, text=True,
                           timeout=_PPOCR_TIMEOUT, env=env)
        text = (r.stdout or "").strip()
        if text:
            return text, None
        return "", f"PP-OCRv5 found no text (exit {r.returncode}): {(r.stderr or '').strip()[-200:]}"
    except subprocess.TimeoutExpired:
        return "", f"PP-OCRv5 timed out after {_PPOCR_TIMEOUT}s"
    except Exception as e:                                    # noqa: BLE001 — never break the chat
        return "", f"{type(e).__name__}: {str(e)[:160]}"
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _extract_kreuzberg(data, suffix):
    """Kreuzberg (+ Tesseract) native extraction → (text, mime, error). Never raises. Handles CSV/XLSX/
    DOCX/PPTX/HTML/EPUB/… and is the universal fallback when PP-OCRv5 is unavailable or misses a file."""
    tmp = None
    try:
        import kreuzberg
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(data)
            tmp = f.name
        res = kreuzberg.extract_file_sync(tmp)
        return (res.content or "").strip(), getattr(res, "mime_type", None), None
    except ImportError:
        return "", None, "Kreuzberg not installed on the server"
    except Exception as e:                                    # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:160]}"
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


# MarkItDown (Microsoft) — converts Office / structured docs to CLEAN MARKDOWN (preserves tables, headings,
# lists), which is far better LLM context than Kreuzberg's flattened plain text. It's the PRIMARY layer for
# these structured types; Kreuzberg/plain remain the fallback (3-layer, type-adaptive).
_MARKITDOWN_EXTS = {e.strip().lower() for e in os.environ.get(
    "CHAT_MARKITDOWN_EXTS", ".docx,.doc,.pptx,.ppt,.xlsx,.xls,.html,.htm,.epub,.csv,.tsv,.json,.xml,.rtf,.odt,.md,.markdown"
).split(",") if e.strip()}
_md_engine = None


def _extract_markitdown(data, suffix):
    """MarkItDown → structured MARKDOWN (text, mime, error). Never raises. Lazy-loads + reuses one engine."""
    global _md_engine
    tmp = None
    try:
        from markitdown import MarkItDown
        if _md_engine is None:
            _md_engine = MarkItDown(enable_plugins=False)
        with tempfile.NamedTemporaryFile(suffix=(suffix or ".bin"), delete=False) as f:
            f.write(data)
            tmp = f.name
        res = _md_engine.convert(tmp)
        return (getattr(res, "text_content", "") or "").strip(), "text/markdown", None
    except ImportError:
        return "", None, "markitdown not installed on the server"
    except Exception as e:                                    # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:160]}"
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def extract_text(filename, data):
    """Extract plain text from an uploaded file's bytes.

    • image            → PP-OCRv5 (→ Kreuzberg/plain on failure)
    • pdf              → Kreuzberg native text first; if scanned/empty → PP-OCRv5
    • csv/xlsx/office/
      html/epub/text   → Kreuzberg (+ Tesseract) → plain UTF-8

    Returns {ok, name, text, chars, truncated, mime, engine} on success, or {ok:False, name, error} on
    failure. Never raises.
    """
    name = os.path.basename(filename or "attachment")
    if not data:
        return {"ok": False, "name": name, "error": "empty file"}
    if len(data) > MAX_BYTES:
        mb = len(data) // (1024 * 1024)
        return {"ok": False, "name": name,
                "error": f"file too large ({mb} MB · max {MAX_BYTES // (1024 * 1024)} MB)"}

    suffix = os.path.splitext(name)[1] or ""
    ext = suffix.lower()
    text, mime, engine, err = "", None, None, None

    if ext in _IMAGE_EXTS:
        # 1a) image → PP-OCRv5
        ptext, perr = _extract_ppocr(data, suffix)
        if ptext:
            text, engine, mime = ptext, "ppocrv5", "text/plain"
        else:
            err = perr
    elif ext == ".pdf":
        # 1b) PDF (3-layer): Kreuzberg native text (digital, lossless) → MarkItDown (structured md) →
        #     PP-OCRv5 (scanned/empty)
        ktext, kmime, kerr = _extract_kreuzberg(data, suffix)
        if ktext:
            text, engine, mime = ktext, "kreuzberg", (kmime or "application/pdf")
        if not text:
            mtext, _, merr = _extract_markitdown(data, suffix)
            if mtext:
                text, engine, mime = mtext, "markitdown", "text/markdown"
        if not text:
            ptext, perr = _extract_ppocr(data, suffix)
            if ptext:
                text, engine, mime = ptext, "ppocrv5", "text/plain"
            else:
                err = perr or kerr
    else:
        # 1c) structured documents (office/html/epub/csv/…) — 3-layer, MarkItDown FIRST for clean markdown
        #     (tables/headings preserved) → Kreuzberg (+ Tesseract) → plain UTF-8
        if ext in _MARKITDOWN_EXTS:
            mtext, _, merr = _extract_markitdown(data, suffix)
            if mtext:
                text, engine, mime = mtext, "markitdown", "text/markdown"
            else:
                err = merr
        if not text:
            ktext, kmime, kerr = _extract_kreuzberg(data, suffix)
            if ktext:
                text, engine, mime = ktext, "kreuzberg", (kmime or "text/plain")
            else:
                err = kerr or err

    # 2) universal recovery: anything still empty → Kreuzberg (for an image PP-OCR couldn't read), then plain
    if not text and ext in _IMAGE_EXTS:
        ktext, kmime, _ = _extract_kreuzberg(data, suffix)
        if ktext:
            text, engine, mime = ktext, "kreuzberg", (kmime or "text/plain")
    if not text:
        plain = _as_plain_text(data)
        if plain:
            text, engine, mime = plain, "text", (mime or "text/plain")

    if not text:
        return {"ok": False, "name": name, "error": err or "no extractable text"}

    truncated = len(text) > MAX_CHARS
    if truncated:
        text = text[:MAX_CHARS].rstrip()
    return {"ok": True, "name": name, "text": text, "chars": len(text),
            "truncated": truncated, "mime": mime, "engine": engine}


# manual probe: python chat_files.py <file>
if __name__ == "__main__":
    with open(sys.argv[1], "rb") as _f:
        _r = extract_text(sys.argv[1], _f.read())
    print({k: (v[:200] if isinstance(v, str) else v) for k, v in _r.items()})
