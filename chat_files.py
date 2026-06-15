"""File-attachment text extraction for the AI chat (Kreuzberg v4.x+).

Turns an uploaded document (PDF · DOCX · TXT · MD · CSV · XLSX · PPTX · HTML · images via OCR …)
into plain text the chat model can read. Kreuzberg is local + free + low-compute (a single abi3
wheel, no cloud), which is why it's the pick here over LlamaParse/LlamaParse-cloud.

NEVER raises to the caller — always returns a dict {ok, name, text|error, …}. The chat must not
break because a file couldn't be parsed.
"""
import os
import tempfile

# Upload + extracted-text caps (env-overridable). The char cap keeps a huge PDF from blowing the
# model's context window; ~4 chars/token ⇒ 120k chars ≈ 30k tokens, which fits every chat model.
MAX_BYTES = int(os.environ.get("CHAT_ATTACH_MAX_BYTES", str(25 * 1024 * 1024)))   # 25 MB upload cap
MAX_CHARS = int(os.environ.get("CHAT_ATTACH_MAX_CHARS", str(120_000)))            # ~30k tokens cap


def _as_plain_text(data):
    """If the bytes are really UTF-8 text (code, config, log, any odd extension), return them as a
    string — else None (binary). The fallback for files Kreuzberg can't sniff by extension."""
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
    # reject binary masquerading as text: too many NUL / control chars
    ctrl = sum(1 for c in sample if ord(c) < 9 or 13 < ord(c) < 32)
    if sample and ctrl / len(sample) > 0.05:
        return None
    return s.strip()


def extract_text(filename, data):
    """Extract plain text from an uploaded file's bytes via Kreuzberg, with a UTF-8 text fallback so
    ANY text-based file (code/config/unknown extension Kreuzberg can't sniff) still reads.

    Returns {ok, name, text, chars, truncated, mime} on success, or {ok:False, name, error} on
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
    text, mime, kerr = "", None, None
    tmp = None
    try:
        import kreuzberg
        # Write to a temp file with the original extension so Kreuzberg sniffs the right type
        # (extract_file_sync auto-detects mime from the file — more robust than guessing it here).
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(data)
            tmp = f.name
        res = kreuzberg.extract_file_sync(tmp)
        text = (res.content or "").strip()
        mime = getattr(res, "mime_type", None)
    except ImportError:
        kerr = "kreuzberg not installed on the server"
    except Exception as e:                                    # noqa: BLE001 — never break the chat
        kerr = f"{type(e).__name__}: {str(e)[:160]}"
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass

    # Fallback: Kreuzberg couldn't parse it (unknown extension / not a document) but it may be plain
    # UTF-8 text — read it directly. Covers code, config, logs, and any text file with an odd suffix.
    if not text:
        plain = _as_plain_text(data)
        if plain:
            text, mime = plain, (mime or "text/plain")
        else:
            return {"ok": False, "name": name,
                    "error": kerr or "no extractable text (a scanned image without OCR?)"}

    truncated = len(text) > MAX_CHARS
    if truncated:
        text = text[:MAX_CHARS].rstrip()
    return {"ok": True, "name": name, "text": text, "chars": len(text),
            "truncated": truncated, "mime": mime}
