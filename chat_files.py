r"""File-attachment text extraction for the AI chat.

Two-engine, never-break pipeline:

  • **PP-OCRv6 medium** (PaddleOCR) — the OCR engine for the files that need real text recognition:
    IMAGES and SCANNED PDFs. `medium` is the middle of PaddleOCR v6's tiny/small/medium tiers and is
    paddleocr 3.7's own default; it reads a code screenshot byte-perfectly where the previous v5-mobile
    pin mangled quote characters and dropped spaces (measurements in `ppocr_extract.py`'s docstring).
    Multilingual (100+ languages). It runs in its OWN isolated venv via the `ppocr_extract.py`
    SUBPROCESS, so (a) PaddlePaddle can never clash with the brain's torch/transformers and (b) its
    model memory is released after each call (safe on a 16 GB machine).

  • **Kreuzberg (+ Tesseract)** — native, fast extraction for the document formats: CSV, XLSX/XLS, DOCX/
    DOC, PPTX/PPT, HTML, EPUB, TXT/MD and code. Tesseract is Kreuzberg's built-in OCR backend for any
    images embedded in those documents. Kreuzberg is also the universal recovery path if PP-OCR is
    unavailable or fails. Plain UTF-8 decoding is the last resort.

  • **Two built-in readers** for formats neither engine handles, both dependency-free:
    OPENDOCUMENT (.odt/.ods/.odp) — MarkItDown answers `UnsupportedFormatException` for .ods/.odp
    and Kreuzberg covers only .odt, so a LibreOffice spreadsheet or deck failed outright; an ODF
    file is a ZIP holding `content.xml`, so it is read directly. RTF — nothing parsed it, so it fell
    to the raw-bytes fallback and the model was handed `{\rtf1\ansi\deff0 …}` as the document's
    contents, reported as a SUCCESS.

Routing (every branch degrades, never dead-ends):
  SOURCE CODE / config / logs → exact UTF-8 bytes, no engine at all (see `_CODE_EXTS`).
  IMAGE                       → PP-OCR → Kreuzberg → plain.
  PDF                         → Kreuzberg native text → MarkItDown → PP-OCR (scanned/thin).
  OPENDOCUMENT               → built-in ODF reader → MarkItDown → Kreuzberg → plain.
  RTF                         → built-in RTF reader → MarkItDown → Kreuzberg → plain.
  OFFICE / html / epub / csv… → MarkItDown (clean markdown) → Kreuzberg → plain.
  ANYTHING ELSE               → MarkItDown → Kreuzberg → plain UTF-8.
Both engines are local + free (no cloud, P2-private).

THE LAST RESORT IS GUARDED. `_as_plain_text` used to accept anything that survived
`decode(errors="ignore")` — which DELETES undecodable bytes, so a compressed archive came back as
the scraps of ASCII in its header and a `.numbers` file reached the model as
`PKgarbagenotreallyanumbersfile`, reported ok:true. A file we cannot read must SAY SO (see
`_human_error`, which names the format instead of relaying a parser exception): a wrong answer
presented as the document is worse than an honest failure.

NEVER raises to the caller — always returns {ok, name, text|error, …}. The chat must not break because a
file couldn't be parsed.
"""
import os
import re
import sys
import tempfile
import subprocess
from security.subproc_env import untrusted_env

# Upload + extracted-text caps (env-overridable). ~4 chars/token ⇒ 120k chars ≈ 30k tokens, fits every model.
MAX_BYTES = int(os.environ.get("CHAT_ATTACH_MAX_BYTES", str(25 * 1024 * 1024)))   # 25 MB upload cap
MAX_CHARS = int(os.environ.get("CHAT_ATTACH_MAX_CHARS", str(120_000)))            # ~30k tokens cap
# Below this many natively-extracted characters PER PDF PAGE, treat the PDF as partly SCANNED and OCR
# it as well (keeping whichever pass yields more text). A page of real prose is 1,500-3,000 chars, so
# 120 is far below any genuinely digital page and only fires on scans//image-only pages.
PDF_MIN_CHARS_PER_PAGE = int(os.environ.get("CHAT_PDF_MIN_CHARS_PER_PAGE", "120"))

# Make Kreuzberg's Tesseract OCR backend functional: point TESSDATA_PREFIX at an installed tessdata dir
# (Kreuzberg's bundled binary otherwise looks for a build-time CI path that doesn't exist → OCR fails).
if not os.environ.get("TESSDATA_PREFIX"):
    for _td in ("/opt/homebrew/share/tessdata", "/usr/local/share/tessdata", "/usr/share/tessdata"):
        if os.path.isfile(os.path.join(_td, "eng.traineddata")):
            os.environ["TESSDATA_PREFIX"] = _td
            break

# ── PP-OCRv6 medium (isolated PaddleOCR venv + subprocess) ──────────────────────────────────────────────────
_PPOCR_VENV = os.path.expanduser(os.environ.get("CHAT_PPOCR_VENV", "~/.ppocr-venv"))
_PPOCR_PY = os.path.join(_PPOCR_VENV, "bin", "python")
_PPOCR_SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ppocr_extract.py")
_PPOCR_TIMEOUT = int(os.environ.get("CHAT_PPOCR_TIMEOUT", "180"))
# image extensions PP-OCR owns; PDFs are handled with a native-first / OCR-fallback policy below.
# heic/heif/avif are what a phone or a modern Mac screenshot actually produces, and jfif is what
# Windows/Outlook renames a jpeg to — leaving them out sent real photos down the "no extractable
# text" path instead of the OCR path.
_IMAGE_EXTS = {e.strip().lower() for e in os.environ.get(
    "CHAT_PPOCR_EXTS",
    ".png,.jpg,.jpeg,.jpe,.jfif,.bmp,.tif,.tiff,.webp,.gif,.heic,.heif,.avif,.ico,.tga,.ppm,.pgm,.pbm"
).split(",") if e.strip()}

# SOURCE CODE / config / logs — read as EXACT UTF-8 bytes and never handed to an engine.
#
# This is a correctness fix, not just a speed one. A .py/.ts/.go file IS text: reading it verbatim is
# lossless and instant, while routing it through a document extractor risks reflowing or trimming
# lines — and in code, leading whitespace is semantic. (It also skips a subprocess/parser entirely,
# so a 200-file-worth-of-code paste-in costs nothing.) Anything not listed here still reaches
# `_as_plain_text` as the universal last resort, so an unknown extension is never lost — this set
# only decides what runs FIRST.
_CODE_EXTS = {e.strip().lower() for e in os.environ.get(
    "CHAT_CODE_EXTS",
    ".py,.pyi,.pyw,.js,.jsx,.mjs,.cjs,.ts,.tsx,.mts,.cts,.go,.rs,.rb,.php,.java,.kt,.kts,.scala,"
    ".c,.h,.cc,.cpp,.cxx,.hpp,.hh,.m,.mm,.swift,.cs,.fs,.vb,.dart,.lua,.pl,.pm,.r,.jl,.ex,.exs,"
    ".erl,.hs,.clj,.cljs,.elm,.zig,.nim,.v,.sol,.sql,.psql,.graphql,.gql,.proto,.thrift,"
    ".sh,.bash,.zsh,.fish,.ps1,.bat,.cmd,.awk,.sed,.vim,.el,"
    ".yaml,.yml,.toml,.ini,.cfg,.conf,.properties,.env,.editorconfig,.gitignore,.dockerignore,"
    ".dockerfile,.makefile,.mk,.cmake,.gradle,.bazel,.bzl,.tf,.tfvars,.hcl,.nix,"
    ".log,.txt,.text,.rst,.adoc,.tex,.bib,.diff,.patch,.lock,.jsonl,.ndjson,.tsv,.srt,.vtt,.ics"
).split(",") if e.strip()}

# Extensionless files that are still plain text by convention (Dockerfile, Makefile, .env, LICENSE…).
_CODE_BASENAMES = {"dockerfile", "makefile", "rakefile", "gemfile", "procfile", "brewfile",
                   "license", "licence", "notice", "readme", "changelog", "authors", "codeowners",
                   "vagrantfile", "jenkinsfile", "cmakelists.txt", ".env", ".gitignore", ".npmrc"}


def _ppocr_available():
    return os.path.isfile(_PPOCR_PY) and os.access(_PPOCR_PY, os.X_OK) and os.path.isfile(_PPOCR_SCRIPT)


def _as_plain_text(data):
    """If the bytes are really UTF-8 text (code, config, log, any odd extension), return them as a
    string — else None (binary). The last-resort fallback for files no engine could parse."""
    lossy = False
    try:
        s = data.decode("utf-8")
    except UnicodeDecodeError:
        try:
            s = data.decode("utf-8", errors="ignore")
            lossy = True
        except Exception:                                    # noqa: BLE001
            return None
    if not s.strip():
        return None
    sample = s[:4000]
    ctrl = sum(1 for c in sample if ord(c) < 9 or 13 < ord(c) < 32)   # reject binary masquerading as text
    if sample and ctrl / len(sample) > 0.05:
        return None
    # A LOSSY DECODE THAT KEPT ALMOST NOTHING IS A BINARY FILE, not a text file with a few bad bytes.
    # `errors="ignore"` DELETES the undecodable bytes, so a compressed archive survives as the scraps
    # of ASCII that happen to sit in its header — and those scraps passed the control-character check
    # above, because they contain no control characters. A `.numbers` file was reaching the model as
    # `PKgarbagenotreallyanumbersfile`, reported ok:true. Requiring most of the FILE to have survived
    # separates the two cases: a real text file loses a handful of bytes, an archive loses nearly all.
    if lossy and len(s) < len(data) * 0.60:
        return None
    # NOTE: there was also a "most characters must be letters/digits/punctuation" ratio here. It was
    # the wrong instrument and it REJECTED REAL FILES — measured: a note that is mostly emoji, and a
    # text file of mathematical notation (∀x∈ℝ: x²≥0 ∧ ∑ᵢ aᵢ ≤ ∞) both came back "not valid UTF-8
    # text". Emoji and math symbols are ordinary Unicode; only the two checks above describe binary,
    # and between them they still reject the archives this guard exists for.
    return s.strip()


# ── OPENDOCUMENT (.odt/.ods/.odp) ────────────────────────────────────────────────────────────────
# Neither engine handles these: MarkItDown answers `UnsupportedFormatException: no converter
# attempted a conversion` for .ods and .odp, and Kreuzberg only covers .odt. Since an OpenDocument
# file is just a ZIP with a `content.xml`, reading it directly is both cheaper and more reliable
# than adding `odfpy` — and it covers the text, spreadsheet AND presentation flavours in one path.
_ODF_EXTS = {".odt", ".ods", ".odp", ".odg", ".otp", ".ots", ".ott"}
# tag LOCAL names that end a line / separate a cell, so a spreadsheet keeps its rows and columns
# instead of collapsing into one run-on string
_ODF_BREAK = {"p", "h", "table-row", "list-item", "page", "frame", "title", "subtitle"}
_ODF_CELL = {"table-cell"}


def _extract_odf(data, suffix=""):
    """OpenDocument → text, straight from the archive's `content.xml`.

    Structure is preserved where it carries meaning: a paragraph/heading/row ends a line and a
    spreadsheet cell is tab-separated, so a table still reads as a table.
    """
    import io
    import zipfile
    import xml.etree.ElementTree as ET
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            names = set(z.namelist())
            if "content.xml" not in names:
                return "", None, "not an OpenDocument archive"
            xml = z.read("content.xml")
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:120]}"
    try:
        root = ET.fromstring(xml)
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"content.xml unreadable: {type(e).__name__}"

    out = []

    def local(t):
        return t.rsplit("}", 1)[-1] if "}" in t else t

    def walk(el):
        tag = local(el.tag)
        if el.text:
            out.append(el.text)
        for child in el:
            walk(child)
            if child.tail:
                out.append(child.tail)
        if tag in _ODF_BREAK:
            out.append("\n")
        elif tag in _ODF_CELL:
            out.append("\t")

    walk(root)
    # collapse the blank lines the walk produces for empty frames/rows, and strip the trailing tab
    # a row's last cell leaves behind
    lines = [ln.rstrip("\t ").strip() for ln in "".join(out).split("\n")]
    text = "\n".join(ln for ln in lines if ln)
    return (text, "text/plain", None) if text.strip() else ("", None, "no text in this document")


# ── RTF ──────────────────────────────────────────────────────────────────────────────────────────
# WORSE THAN A FAILURE BEFORE THIS. Nothing parsed .rtf, so it fell to the raw-bytes fallback and
# the model was handed `{\rtf1\ansi\deff0 {\fonttbl{\f0 Times;}}\f0\fs24 …` as "the file's
# contents" — control codes presented as a document, reported ok:true. RTF is plain ASCII with a
# small, well-defined control grammar, so unwrapping it needs no dependency.
_RTF_DESTINATIONS = ("fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "themedata",
                     "colorschememapping", "latentstyles", "datastore", "generator", "listtable",
                     "listoverridetable", "rsidtbl", "xmlnstbl", "mmathPr", "wgrffmtfilter")
_RTF_BREAK = {"par", "line", "sect", "page", "row", "cell", "nestcell", "nestrow"}
_RTF_TOKEN = re.compile(r"\\([a-zA-Z]+)(-?\d+)?[ ]?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|([^\\{}]+)")


def _extract_rtf(data, suffix=""):
    """RTF → plain text. Skips control DESTINATIONS whose contents are metadata (font/colour/style
    tables, embedded pictures), turns paragraph controls into newlines, and decodes `\\'xx` bytes."""
    try:
        src = data.decode("cp1252", errors="ignore") if isinstance(data, bytes) else str(data)
    except Exception:                                        # noqa: BLE001
        return "", None, "unreadable RTF"
    if "\\rtf" not in src[:512]:
        return "", None, "not an RTF document"
    out, raw = [], bytearray()
    depth, skip_to = 0, None                                 # `skip_to` = depth to stop skipping at

    def flush_raw():
        if raw:
            out.append(raw.decode("cp1252", errors="ignore"))
            raw.clear()

    for m in _RTF_TOKEN.finditer(src):
        word, _arg, hexb, sym, brace, text = m.groups()
        if brace == "{":
            depth += 1
            continue
        if brace == "}":
            depth -= 1
            if skip_to is not None and depth < skip_to:
                skip_to = None
            continue
        if skip_to is not None:
            continue
        if word:
            flush_raw()
            if word in _RTF_DESTINATIONS:
                skip_to = depth                              # drop this group entirely
            elif word in _RTF_BREAK:
                out.append("\t" if word in ("cell", "nestcell") else "\n")
            elif word in ("tab",):
                out.append("\t")
            continue
        if hexb:
            raw.append(int(hexb, 16))                        # a byte, not a character — buffer it
            continue
        if sym:
            flush_raw()
            if sym == "~":
                out.append(" ")
            elif sym in ("\\", "{", "}"):
                out.append(sym)
            continue
        if text:
            flush_raw()
            out.append(text)
    flush_raw()
    lines = [ln.rstrip("\t ").strip() for ln in "".join(out).split("\n")]
    txt = "\n".join(ln for ln in lines if ln)
    return (txt, "text/plain", None) if txt.strip() else ("", None, "no text in this RTF")


_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def _ppocr_reason(stderr):
    """A short, HUMAN reason from PP-OCR's stderr.

    The subprocess writes progress banners ("Creating model: …", "Model files already exist…") in ANSI
    colour, and the raw tail of that was being shown to the user as the explanation for an image with
    no text — leaking escape codes and a model path into the UI. Keep only a line that looks like a
    real error; otherwise say the honest, useful thing: there was no text to find.
    """
    lines = [_ANSI.sub("", ln).strip() for ln in (stderr or "").splitlines()]
    for ln in reversed(lines):
        if ln and not ln.startswith(("Creating model", "Model files", "W0", "I0", "[")) \
                and ("rror" in ln or "xception" in ln or "Traceback" in ln):
            return ln[:160]
    return ""


def _extract_ppocr(data, suffix):
    """Run PP-OCR (isolated venv subprocess) on the bytes → (text, error, ran). Never raises.
    Subprocess isolation keeps PaddlePaddle off the server process and frees its model memory on exit.

    `ran` is the third value and it carries real information: True means the OCR engine EXAMINED this
    image successfully. An empty result with ran=True is a VERDICT ("there is no writing here"), not a
    failure — and the caller must not let a weaker fallback engine overrule it (see the Tesseract note
    in `extract_text`). ran=False means we never got an answer: no venv, a crash, a timeout.
    """
    if not _ppocr_available():
        return "", "the OCR engine is not installed on this server", False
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
            return text, None, True
        why = _ppocr_reason(r.stderr)
        # An image with no writing in it is the COMMON case here, not a failure — say that, and only
        # name a real error when one actually occurred.
        if why:
            return "", f"OCR failed: {why}", False
        return "", "no text was found in this image", (r.returncode == 0)
    except subprocess.TimeoutExpired:
        return "", f"OCR timed out after {_PPOCR_TIMEOUT}s", False
    except Exception as e:                                    # noqa: BLE001 — never break the chat
        return "", f"{type(e).__name__}: {str(e)[:160]}", False
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _extract_kreuzberg(data, suffix):
    """Kreuzberg (+ Tesseract) native extraction → (text, mime, error). Never raises. Handles CSV/XLSX/
    DOCX/PPTX/HTML/EPUB/… and is the universal fallback when PP-OCR is unavailable or misses a file."""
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


# Extensions that mean "this really is a document/image/archive" and therefore outrank a text-ish
# filename stem. Built from the sets already declared above so it can never drift from them.
_DOC_EXTS = _MARKITDOWN_EXTS | _IMAGE_EXTS | {
    ".pdf", ".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".jar",
    ".mp3", ".mp4", ".wav", ".mov", ".m4a", ".avi", ".mkv", ".webm", ".flac", ".aac",
    ".exe", ".dll", ".so", ".dylib", ".bin", ".iso", ".dmg", ".pkg", ".woff", ".woff2", ".ttf", ".otf",
}


def _is_code_like(name, ext):
    """A file we should read as EXACT UTF-8 rather than hand to a document engine — by extension, or
    by a conventionally-extensionless basename (Dockerfile, Makefile, .env, LICENSE…).

    THE BASENAME RULE ONLY APPLIES WHEN THERE IS NO REAL EXTENSION. `README`, `LICENSE` and
    `CHANGELOG` are plain text — but `README.pdf`, `license.docx` and `CHANGELOG.md` are documents,
    and a stem-only match sent them down the raw-UTF-8 path, where a PDF's bytes fail the binary
    guard and the file ended up with NO extracted text at all. An extension, when the file has one,
    always wins.
    """
    if ext in _CODE_EXTS:
        return True
    base = os.path.basename(name or "").lower()
    if base in _CODE_BASENAMES:
        return True
    # A REAL DOCUMENT EXTENSION always wins over the stem: `README.pdf` is a PDF, not a readme — and
    # `.env.pdf` is a PDF too, which is why this is checked BEFORE the dotfile branch below rather
    # than after it. Anything else ('Dockerfile.prod', 'Makefile.local', '.env.production') is still
    # judged by its stem, because a suffix nobody recognises is not evidence of a binary format.
    if ext in _DOC_EXTS:
        return False
    # A leading-dot config file ('.env.production') has no extension in the meaningful sense — its
    # first segment IS the name.
    if base.startswith("."):
        return ("." + base[1:].split(".")[0]) in _CODE_BASENAMES
    return base.split(".")[0] in _CODE_BASENAMES


def _pdf_pages(data):
    """Page count of a PDF, or 0 when it can't be determined. Used ONLY to decide whether the natively
    extracted text is suspiciously thin (i.e. the PDF is partly scanned) — never to gate extraction.

    Counting the literal `/Type /Page` marker only works on an UNCOMPRESSED cross-reference: a PDF
    written with object streams (every modern producer — Word, Chrome print-to-PDF, most scanners)
    keeps those markers inside a compressed stream, so this returns 0. That is why the caller must
    treat 0 as "unknown" and fall back to a size-based test rather than to "not thin" — otherwise the
    partly-scanned-PDF path would silently never fire on exactly the files that need it.
    """
    try:
        return max(0, data.count(b"/Type /Page") + data.count(b"/Type/Page"))
    except Exception:                                        # noqa: BLE001
        return 0


# A scanned page is mostly image bytes, so a scanned PDF has a very high bytes-per-extracted-char
# ratio. 3000 is deliberately conservative: a text PDF runs in the tens, a 100 KB scan with a
# 30-char header runs in the thousands. Only used when the page count is unknown.
PDF_SCAN_BYTES_PER_CHAR = int(os.environ.get("CHAT_PDF_SCAN_BYTES_PER_CHAR", "3000"))


# Formats that are genuinely closed to us, so the reason can be stated plainly instead of relaying a
# parser's exception. Apple's iWork files are archives of IWA protobuf streams with no readable text
# part; the rest are containers, not documents.
_CLOSED_FORMATS = {
    ".numbers": "Apple Numbers", ".pages": "Apple Pages", ".key": "Apple Keynote",
    ".zip": "a ZIP archive", ".rar": "a RAR archive", ".7z": "a 7-Zip archive",
    ".tar": "a TAR archive", ".gz": "a gzip archive", ".tgz": "a gzip archive",
    ".dmg": "a disk image", ".exe": "an executable", ".bin": "a binary file",
    ".mp4": "a video", ".mov": "a video", ".mp3": "an audio file", ".wav": "an audio file",
}


def _human_error(err, ext):
    """A reason a person can act on. The engines raise their own jargon — MarkItDown answers an
    unreadable file with `UnsupportedFormatException: Could not convert stream to Markdown. No
    converter attempted a conversion…` — and that string is shown to the user AND handed to the
    model as the explanation for the attachment. Name the format instead."""
    closed = _CLOSED_FORMATS.get(ext or "")
    if closed:
        return (f"{closed} files store their content in a format that can't be read as text — "
                "export it as PDF, XLSX, DOCX or CSV and attach that instead")
    e = str(err or "")
    if "UnsupportedFormat" in e or "No converter attempted" in e:
        return (f"no text could be read from this {(ext or '').lstrip('.').upper() or 'file'} — "
                "it may be an unsupported format, empty, or password-protected")
    if "password" in e.lower() or "encrypt" in e.lower():
        return "this file appears to be password-protected"
    return e[:200] or "no extractable text"


def extract_text(filename, data):
    """Extract plain text from an uploaded file's bytes. See the module docstring for the routing table.

    Returns {ok, name, text, chars, truncated, mime, engine, kind} on success, or
    {ok:False, name, error, kind} on failure. Never raises.
    """
    name = os.path.basename(filename or "attachment")
    if not data:
        return {"ok": False, "name": name, "error": "empty file", "kind": "other"}
    if len(data) > MAX_BYTES:
        mb = len(data) // (1024 * 1024)
        return {"ok": False, "name": name, "kind": "other",
                "error": f"file too large ({mb} MB · max {MAX_BYTES // (1024 * 1024)} MB)"}

    suffix = os.path.splitext(name)[1] or ""
    ext = suffix.lower()
    text, mime, engine, err = "", None, None, None
    kind = "other"

    ocr_ran = False                    # did PP-OCR actually examine this image? (see the fallback below)
    if ext in _IMAGE_EXTS:
        # 1a) image → PP-OCR
        kind = "image"
        ptext, perr, ocr_ran = _extract_ppocr(data, suffix)
        if ptext:
            text, engine, mime = ptext, "ppocr", "text/plain"
        else:
            err = perr
    elif _is_code_like(name, ext):
        # 1b) SOURCE CODE / config / log → the exact bytes. Nothing can improve on this and an engine
        #     can only damage it (reflowed lines, stripped indentation). Falls through to the ladder
        #     below if the bytes turn out not to be text after all (a .log that is really binary).
        kind = "code"
        plain = _as_plain_text(data)
        if plain:
            text, engine, mime = plain, "text", "text/plain"
        else:
            err = "not valid UTF-8 text"
    elif ext == ".pdf":
        # 1c) PDF (3-layer): Kreuzberg native text (digital, lossless) → MarkItDown (structured md) →
        #     PP-OCR (scanned/empty).
        kind = "pdf"
        ktext, kmime, kerr = _extract_kreuzberg(data, suffix)
        if ktext:
            text, engine, mime = ktext, "kreuzberg", (kmime or "application/pdf")
        if not text:
            mtext, _, merr = _extract_markitdown(data, suffix)
            if mtext:
                text, engine, mime = mtext, "markitdown", "text/markdown"
        # A PDF is not all-or-nothing: a deck or report that is mostly SCANNED pages with one text
        # page yields a little native text, which used to end the ladder and silently drop everything
        # the scan contained. When the native yield is implausibly thin for the page count, OCR it too
        # and keep whichever result actually carries more of the document.
        _pages = _pdf_pages(data)
        _thin = (
            len(text) < _pages * PDF_MIN_CHARS_PER_PAGE if _pages > 0
            # page count unknown (compressed xref — see _pdf_pages): judge by density instead
            else len(text) * PDF_SCAN_BYTES_PER_CHAR < len(data)
        )
        if not text or _thin:
            ptext, perr, _ = _extract_ppocr(data, suffix)
            if ptext and len(ptext) > len(text):
                text, engine, mime = ptext, "ppocr", "text/plain"
            elif not text:
                err = perr or kerr
    else:
        # 1d) structured documents (office/html/epub/csv/…) — 3-layer, MarkItDown for clean markdown
        #     (tables/headings preserved) + Kreuzberg (+ Tesseract) → plain UTF-8.
        #     `_MARKITDOWN_EXTS` now decides ORDER, not eligibility: a listed type goes to MarkItDown
        #     first (it is the better renderer for Office), an UNKNOWN extension tries the more generic
        #     Kreuzberg first and MarkItDown second. Either way BOTH are attempted, so a type nobody
        #     enumerated (.msg, .zip, a bare mime-typed blob) still gets both real chances instead of
        #     dropping straight to raw-bytes decoding.
        kind = "doc"
        _order = ((_extract_markitdown, "markitdown", "text/markdown"),
                  (_extract_kreuzberg, "kreuzberg", "text/plain"))
        if ext not in _MARKITDOWN_EXTS:
            _order = tuple(reversed(_order))
        # FORMATS NEITHER ENGINE HANDLES CORRECTLY GO FIRST, and both engines still run after them
        # if they come back empty — so these are additive, never a new dead end.
        #   · OpenDocument — MarkItDown returns `UnsupportedFormatException` for .ods/.odp and
        #     Kreuzberg only covers .odt, so a spreadsheet or deck failed outright.
        #   · RTF — nothing parsed it, so it fell through to the raw-bytes fallback and the model was
        #     handed `{\rtf1\ansi\deff0 …}` as the document's contents, reported as a SUCCESS.
        if ext in _ODF_EXTS:
            _order = ((_extract_odf, "odf", "text/plain"),) + _order
        elif ext == ".rtf":
            _order = ((_extract_rtf, "rtf", "text/plain"),) + _order
        for _fn, _eng, _fallback_mime in _order:
            if text:
                break
            _t, _m, _e = _fn(data, suffix)
            if _t:
                text, engine, mime = _t, _eng, (_m or _fallback_mime)
            else:
                err = _e or err

    # 2) universal recovery: anything still empty → Kreuzberg, then plain UTF-8.
    #
    #    NOT WHEN PP-OCR ALREADY ANSWERED. Kreuzberg's image backend is TESSERACT, and on an image
    #    with no writing in it Tesseract does not return nothing — it returns shapes as words. A real
    #    photo in this repo produced `"Se Seen\nPet ites"`, which then reached the model as the file's
    #    contents. PP-OCRv6 correctly returned EMPTY for that same image, so the fallback was not
    #    rescuing a failure, it was overruling a correct verdict with a guess from a weaker engine.
    #    `ocr_ran` distinguishes the two: fall back only when PP-OCR never actually got to look
    #    (missing venv, crash, timeout), which is the case this path was written for.
    if not text and ext in _IMAGE_EXTS and not ocr_ran:
        ktext, kmime, _ = _extract_kreuzberg(data, suffix)
        if ktext:
            text, engine, mime = ktext, "kreuzberg", (kmime or "text/plain")
    if not text:
        plain = _as_plain_text(data)
        if plain:
            text, engine, mime = plain, "text", (mime or "text/plain")

    if not text:
        return {"ok": False, "name": name, "kind": kind, "error": _human_error(err, ext)}

    truncated = len(text) > MAX_CHARS
    if truncated:
        text = text[:MAX_CHARS].rstrip()
    return {"ok": True, "name": name, "text": text, "chars": len(text),
            "truncated": truncated, "mime": mime, "engine": engine, "kind": kind}


# manual probe: python chat_files.py <file>
if __name__ == "__main__":
    with open(sys.argv[1], "rb") as _f:
        _r = extract_text(sys.argv[1], _f.read())
    print({k: (v[:200] if isinstance(v, str) else v) for k, v in _r.items()})
