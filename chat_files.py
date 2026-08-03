r"""File-attachment text extraction for the AI chat.

⚠️ THE LESSON THIS MODULE WAS BUILT ON. For the whole life of the feature, PDFs and spreadsheets
were unreadable in production, and the code in this file was never the reason: `requirements.txt`
listed NONE of the engines, so the deployed environment had no document extraction at all, while
every measurement was taken in a developer's system python where the packages had been installed by
hand. The failure then dressed itself up as the user's fault — a missing package was reported as
"the OCR engine is not installed on this server", the model was handed that sentence and told to
"describe what you can from the filename", and a user who attached `cv_arya.pdf` was told it was
"a CV/resume for someone named Arya". Three rules came out of that, and the design below is mostly
their consequence:

  1. AN ENGINE THAT CAN GO MISSING MUST NOT BE THE ONLY WAY TO READ A FORMAT (hence the built-in
     readers — see the FLOOR below).
  2. AN EMPTY SERVER MUST BLAME ITSELF, NOT THE FILE (`engine_status`, `_blocking_engines`,
     `_best_error`).
  3. A MEASUREMENT BELONGS TO AN INTERPRETER. `tools/verify_chat_extraction.py` re-execs into the
     server's venv before it asserts anything.

THE LADDER, best renderer first, and every layer optional except the last:

  • **MarkItDown** (MIT) — PRIMARY for Office/HTML/EPUB/CSV/JSON/ZIP/EML. It emits MARKDOWN, so a
    spreadsheet keeps its table shape and a document keeps its headings, which is far better model
    context than flattened text. Shipped WITH its Office extras — bare `markitdown` cannot read
    docx/xlsx/pptx/pdf at all, so the extras are the dependency, not a nicety.

  • **Kreuzberg** — used when present, NEVER shipped: it is Elastic-2.0, which restricts offering
    the software as part of a hosted service, and this is a hosted multi-tenant product. Nothing
    depends on it; `verify_chat_extraction` proves the corpus passes without it.

  • **THE FLOOR — built-in, dependency-free readers.** Word, PowerPoint, Excel, OpenDocument and
    RTF are all ZIP+XML or plain grammar, and SQLite is self-describing, so they are parsed here
    with nothing but the standard library. This is what makes "a pip install went wrong" degrade
    into "slightly plainer text" instead of "your spreadsheet is unreadable".

  • **pypdf** (BSD-3) — the permissive floor under PDF, so a digital PDF is never sent to OCR just
    because a nicer engine is absent. OCR of a text PDF is the worst outcome available: ~30s of
    compute that replaces exact, selectable text with a recognition guess.

  • **PP-OCRv6 medium** (PaddleOCR, Apache-2.0) — for the files that genuinely need recognition:
    IMAGES and SCANNED PDFs. Runs in its OWN venv via the `ppocr_extract.py` SUBPROCESS, so
    PaddlePaddle can never clash with the brain's torch and its model memory is freed on exit.
    ~1.3 GB installed, so `deploy/setup.sh` provisions it non-fatally: without it images and scans
    report the absence honestly — and since 2026-08-02 there is no other image path, so an image
    is simply unreadable without it (the remote vision description was retired).

Routing — every branch degrades, none dead-ends:
  SOURCE CODE / config / logs → exact UTF-8 bytes, no engine at all (`_CODE_EXTS`). Lossless, and an
                                extractor could only damage it: in code, indentation is semantic.
  IMAGE                       → normalise via Pillow → PP-OCR → Kreuzberg (only if OCR never looked)
  PDF                         → Kreuzberg → MarkItDown → pypdf → PP-OCR (only if scanned/thin)
  OOXML (docx/xlsx/pptx)      → MarkItDown → Kreuzberg → BUILT-IN OOXML reader
  OPENDOCUMENT / RTF / SQLite → BUILT-IN reader first → MarkItDown → Kreuzberg
  OFFICE / html / epub / csv… → MarkItDown → Kreuzberg
  ANYTHING ELSE               → Kreuzberg → MarkItDown → plain UTF-8

THE LAST RESORT IS GUARDED, TWICE OVER. `_as_plain_text` accepts only what is really text — a lossy
decode that kept almost nothing is an archive, not a text file with a few bad bytes. And it is not
offered at all for a BINARY CONTAINER (`_BINARY_CONTAINER_EXTS`): a PDF's own source is largely
ASCII, so it passed every content guard and was returned as ok:true with `engine="text"` — the one
label the system prompt defines as "read byte-for-byte, quote it exactly". Measured: 724 characters
of `%PDF-1.4 /Type /Catalog …` handed to the model as the document's contents. A wrong answer
presented as the document is worse than an honest failure.

NEVER raises to the caller — always returns {ok, name, text|error, …}. The chat must not break
because a file couldn't be parsed.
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


# ── OOXML (.docx / .pptx / .xlsx / .xlsm) — DEPENDENCY-FREE ─────────────────────────────────────
# Word, PowerPoint and Excel files are ZIP archives of XML, exactly like the OpenDocument formats
# above — so they can be read with nothing but the standard library.
#
# WHY THIS EXISTS, when MarkItDown already handles them and renders them better: because the whole
# pipeline was resting on two third-party engines, and when they were absent EVERY Office document
# failed. MEASURED in the environment the server actually runs in: .odt/.ods/.odp survived (they had
# the built-in reader above) while .docx/.xlsx/.pptx/.epub all returned "Kreuzberg not installed".
# The formats a PM attaches most were the ones with no floor under them. This is that floor: it is
# NOT the preferred renderer (MarkItDown's markdown keeps tables and headings far better, and still
# runs first), it is the guarantee that a spreadsheet is never unreadable because of a pip install.
_OOXML_EXTS = {".docx", ".docm", ".dotx", ".pptx", ".pptm", ".potx", ".xlsx", ".xlsm", ".xltx"}


def _lname(tag):
    """Local XML tag name — OOXML parts each carry their own namespace, and matching on the local
    name means one reader works across Word/PowerPoint/Excel and across producer quirks."""
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _ooxml_para_text(el):
    """Concatenate the text runs under one paragraph element (`w:p` / `a:p`), honouring the explicit
    tab and line-break elements so indentation and multi-line shapes survive."""
    out = []
    for node in el.iter():
        n = _lname(node.tag)
        if n == "t" and node.text:
            out.append(node.text)
        elif n == "tab":
            out.append("\t")
        elif n in ("br", "cr"):
            out.append("\n")
    return "".join(out).strip()


def _extract_ooxml(data, suffix=""):
    """Word/PowerPoint/Excel → text, straight from the archive. Never raises."""
    import io
    import zipfile
    import xml.etree.ElementTree as ET

    ext = (suffix or "").lower()
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"not a readable OOXML archive ({type(e).__name__})"

    def xml_of(part):
        try:
            return ET.fromstring(z.read(part))
        except Exception:                                    # noqa: BLE001
            return None

    names = set(z.namelist())
    lines = []
    try:
        if ext.startswith(".doc") or ext.startswith(".dot"):
            # WORD. Body order is preserved by walking the body's children; a table row is emitted as
            # tab-separated cells so it still reads as a table.
            root = xml_of("word/document.xml")
            if root is None:
                return "", None, "no word/document.xml in this archive"
            for el in root.iter():
                n = _lname(el.tag)
                if n == "p" and not _in_table(el, root):
                    t = _ooxml_para_text(el)
                    if t:
                        lines.append(t)
                elif n == "tr":
                    cells = [_ooxml_para_text(c) for c in el if _lname(c.tag) == "tc"]
                    row = "\t".join(c for c in cells)
                    if row.strip():
                        lines.append(row)
        elif ext.startswith(".ppt") or ext.startswith(".pot"):
            # POWERPOINT. Slides are separate parts and `slide10` must not sort before `slide2`, so
            # they are ordered by their trailing NUMBER, not lexically.
            slides = sorted(
                (n for n in names if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[-1]).group(1)),
            )
            for i, part in enumerate(slides, 1):
                root = xml_of(part)
                if root is None:
                    continue
                body = [t for el in root.iter() if _lname(el.tag) == "p"
                        for t in (_ooxml_para_text(el),) if t]
                if body:
                    lines.append(f"## Slide {i}")
                    lines.extend(body)
        else:
            # EXCEL. Values live in the sheet parts, but a string CELL holds an INDEX into the shared
            # string table — reading the sheet alone yields a grid of integers, which is worse than
            # failing because it looks like data. So the shared strings are resolved first.
            shared = []
            si_root = xml_of("xl/sharedStrings.xml") if "xl/sharedStrings.xml" in names else None
            if si_root is not None:
                for si in si_root:
                    shared.append("".join(t.text or "" for t in si.iter()
                                          if _lname(t.tag) == "t"))
            sheet_names = []
            wb = xml_of("xl/workbook.xml") if "xl/workbook.xml" in names else None
            if wb is not None:
                sheet_names = [s.get("name") or "" for s in wb.iter()
                               if _lname(s.tag) == "sheet"]
            parts = sorted(
                (n for n in names if re.match(r"xl/worksheets/sheet\d+\.xml$", n)),
                key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[-1]).group(1)),
            )
            for i, part in enumerate(parts):
                root = xml_of(part)
                if root is None:
                    continue
                rows = []
                for row in (el for el in root.iter() if _lname(el.tag) == "row"):
                    cells = []
                    for c in (el for el in row if _lname(el.tag) == "c"):
                        typ = c.get("t")
                        val = ""
                        for ch in c.iter():
                            ln = _lname(ch.tag)
                            if ln == "v" and ch.text is not None:
                                val = ch.text
                                break
                            if ln == "t" and ch.text:          # inline string
                                val = ch.text
                                typ = None
                                break
                        if typ == "s":
                            try:
                                val = shared[int(val)]
                            except (ValueError, IndexError):
                                pass
                        cells.append(val)
                    while cells and not cells[-1]:
                        cells.pop()
                    if cells:
                        rows.append("\t".join(cells))
                if rows:
                    label = sheet_names[i] if i < len(sheet_names) else f"Sheet{i + 1}"
                    lines.append(f"## {label}")
                    lines.extend(rows)
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:120]}"
    finally:
        try:
            z.close()
        except Exception:                                    # noqa: BLE001
            pass

    text = "\n".join(lines).strip()
    return (text, "text/plain", None) if text else ("", None, "no text in this document")


def _in_table(el, root):
    """True when a Word paragraph sits inside a table cell — those are emitted by the row handler, so
    letting the paragraph handler emit them too would print every cell twice (once alone, once in its
    row). ElementTree has no parent pointer, hence the one-time ancestor map."""
    parents = getattr(_in_table, "_cache", {}).get(id(root))
    if parents is None:
        parents = {id(c): p for p in root.iter() for c in p}
        cache = getattr(_in_table, "_cache", {})
        cache.clear()                                        # only ever one document in flight
        cache[id(root)] = parents
        _in_table._cache = cache
    node = parents.get(id(el))
    while node is not None:
        if _lname(node.tag) == "tc":
            return True
        node = parents.get(id(node))
    return False


# ── SQLite (.db/.sqlite) — DEPENDENCY-FREE ──────────────────────────────────────────────────────
# ChatGPT accepts a database file and answers questions about it; we returned "no text could be read
# from this DB". A SQLite file is self-describing, so its schema and a sample of every table can be
# rendered without any third-party package. Bounded on purpose: this is CONTEXT for a model, not an
# export — the schema plus a few rows is what makes the file answerable.
_SQLITE_MAGIC = b"SQLite format 3\x00"
_SQLITE_EXTS = {".db", ".sqlite", ".sqlite3", ".db3"}
SQLITE_MAX_TABLES = int(os.environ.get("CHAT_SQLITE_MAX_TABLES", "40"))
SQLITE_MAX_ROWS = int(os.environ.get("CHAT_SQLITE_MAX_ROWS", "20"))


def _extract_sqlite(data, suffix=""):
    """SQLite database → schema + a bounded sample of each table. Never raises."""
    if not data.startswith(_SQLITE_MAGIC):
        return "", None, "not a SQLite database"
    import sqlite3
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".sqlite", delete=False) as f:
            f.write(data)
            tmp = f.name
        # read-only URI: a malformed or hostile file must never be written back to or journalled.
        con = sqlite3.connect(f"file:{tmp}?mode=ro", uri=True)
        con.text_factory = lambda b: b.decode("utf-8", errors="replace")
        cur = con.cursor()
        cur.execute("SELECT name, sql FROM sqlite_master WHERE type='table' "
                    "AND name NOT LIKE 'sqlite_%' ORDER BY name")
        tables = cur.fetchall()[:SQLITE_MAX_TABLES]
        if not tables:
            con.close()
            return "", None, "this database has no tables"
        out = [f"SQLite database — {len(tables)} table(s)"]
        for name, ddl in tables:
            out.append(f"\n## {name}")
            if ddl:
                out.append(str(ddl).strip())
            try:
                cur.execute(f'SELECT COUNT(*) FROM "{name}"')
                out.append(f"rows: {cur.fetchone()[0]}")
                cur.execute(f'SELECT * FROM "{name}" LIMIT {SQLITE_MAX_ROWS}')
                cols = [d[0] for d in (cur.description or [])]
                if cols:
                    out.append("\t".join(cols))
                for r in cur.fetchall():
                    out.append("\t".join("" if v is None else str(v) for v in r))
            except sqlite3.Error as e:
                out.append(f"(table unreadable: {e})")
        con.close()
        text = "\n".join(out).strip()
        return (text, "text/plain", None) if text else ("", None, "no readable tables")
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:120]}"
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


# ── pypdf: a third, permissive PDF text layer ───────────────────────────────────────────────────
def _extract_pypdf(data, suffix=""):
    """PDF → embedded text via pypdf (BSD-3). Never raises.

    A third native layer before OCR is considered, because OCR of a DIGITAL pdf is the worst outcome
    available: it is ~30s of compute that replaces exact, selectable text with a recognition guess.
    """
    try:
        import io
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        if getattr(reader, "is_encrypted", False):
            try:
                reader.decrypt("")                           # many PDFs are "encrypted" with no password
            except Exception:                                # noqa: BLE001
                return "", None, "this PDF is password-protected"
        pages = [(p.extract_text() or "") for p in reader.pages]
        text = "\n".join(pages).strip()
        return (text, "application/pdf", None) if text else ("", None, "no embedded text in this PDF")
    except ImportError:
        return "", None, "pypdf not installed on the server"
    except Exception as e:                                   # noqa: BLE001
        return "", None, f"{type(e).__name__}: {str(e)[:120]}"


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


def engine_status():
    """Which extraction engines THIS interpreter can actually use.

    Exists because the failure this module suffered was invisible: the code was correct and the
    environment was empty, and nothing anywhere reported the difference. A server with no document
    engines installed answered every PDF and spreadsheet with a message about the file. Call this at
    startup, or from a health endpoint, and the operator problem is visible before a user finds it.
    """
    import importlib.util

    def _has(mod):
        try:
            return importlib.util.find_spec(mod) is not None
        except Exception:                                    # noqa: BLE001 — a broken install is a miss
            return False

    return {
        "markitdown": _has("markitdown"),   # primary for Office/HTML/EPUB/CSV → clean markdown
        "kreuzberg": _has("kreuzberg"),     # secondary, broad-format native extraction
        "pypdf": _has("pypdf"),             # permissive PDF text layer
        "pdfminer": _has("pdfminer"),       # what MarkItDown's PDF path uses underneath
        "openpyxl": _has("openpyxl"),       # what MarkItDown's xlsx path uses underneath
        "pillow": _has("PIL"),              # image decode/normalise before OCR
        "ocr": _ppocr_available(),          # PP-OCRv6 in its isolated venv (images, scanned PDFs)
        "builtin": True,                    # ODF/RTF/OOXML/SQLite/plain — always available
    }


def missing_engines():
    """The engines that are absent — the operator-facing half of `engine_status`."""
    return sorted(k for k, v in engine_status().items() if not v and k != "builtin")


# Image containers PP-OCR cannot decode on its own. PaddleOCR reads images through OpenCV, which has
# no GIF decoder at all and no HEIC/AVIF decoder without extra codecs — MEASURED: a GIF carrying
# plainly legible text returned NOTHING, and the file was reported to the user as "no text was found
# in this image", which is a lie about the picture rather than about the decoder. Pillow opens all of
# them, so the bytes are re-encoded to a plain RGB PNG first. PNG is lossless from already-decoded
# pixels, so a format that was already working is handed pixel-identical input.
_HEIF_READY: "bool | None" = None


def _register_heif() -> bool:
    """Teach Pillow to decode HEIC/HEIF/AVIF, once. Returns whether the decoder is available.

    `_IMAGE_EXT` (here and in chat_artifacts) DECLARES heic/heif/avif as image types, but Pillow
    ships no decoder for them — so an iPhone photo routed into OCR, failed to open, and came back
    "no text was found in this image". That reads as a fact about the picture when it is really a
    missing dependency, which is exactly the confusion `operator_error` exists to prevent.
    No-op and harmless when pillow-heif is not installed."""
    global _HEIF_READY
    if _HEIF_READY is None:
        try:
            import pillow_heif                               # noqa: PLC0415
            pillow_heif.register_heif_opener()
            _HEIF_READY = True
        except Exception:                                    # noqa: BLE001
            _HEIF_READY = False
    return _HEIF_READY


def _normalize_image_for_ocr(data, suffix):
    """(bytes, suffix) → (bytes, suffix) that PP-OCR can definitely decode. Never raises."""
    try:
        import io
        from PIL import Image
    except Exception:                                        # noqa: BLE001 — no Pillow: send as-is
        return data, suffix
    _register_heif()                                         # before any Image.open of a .heic/.avif
    try:
        im = Image.open(io.BytesIO(data))
        try:
            im.seek(0)                                       # animated GIF / multi-page TIFF: first frame
        except Exception:                                    # noqa: BLE001
            pass
        if im.mode not in ("RGB", "L"):
            im = im.convert("RGB")
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        return buf.getvalue(), ".png"
    except Exception:                                        # noqa: BLE001 — unreadable by Pillow: send
        return data, suffix                                  # the original and let the engine try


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
    if (suffix or "").lower() in _IMAGE_EXTS:
        data, suffix = _normalize_image_for_ocr(data, suffix)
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


# Document extensions whose RAW BYTES are the document — a .csv or .json IS its text, so the
# last-resort plain decode is the correct answer for them, not a leak.
_TEXTISH_DOC_EXTS = {".html", ".htm", ".csv", ".tsv", ".json", ".xml", ".md", ".markdown"}

# Containers whose raw bytes must NEVER be handed to the model as "the contents". Everything a
# parser owns: PDFs, Office/OpenDocument archives, images, media, archives, databases — and RTF,
# whose raw form (`{\rtf1\ansi\deff0 …}`) reaching the model as a document is a bug this module
# already fixed once. See the guard in `extract_text` step 2 for what this prevents.
_BINARY_CONTAINER_EXTS = (
    _DOC_EXTS | _ODF_EXTS | _OOXML_EXTS | _SQLITE_EXTS | {".rtf"}
) - _TEXTISH_DOC_EXTS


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


_PDF_PAGE_RX = re.compile(rb"/Type\s*/Page(?![sA-Za-z])")


def _pdf_pages(data):
    """Page count of a PDF, or 0 when it can't be determined. Used ONLY to decide whether the natively
    extracted text is suspiciously thin (i.e. the PDF is partly scanned) — never to gate extraction.

    Counting the literal `/Type /Page` marker only works on an UNCOMPRESSED cross-reference: a PDF
    written with object streams (every modern producer — Word, Chrome print-to-PDF, most scanners)
    keeps those markers inside a compressed stream, so this returns 0. That is why the caller must
    treat 0 as "unknown" and fall back to a size-based test rather than to "not thin" — otherwise the
    partly-scanned-PDF path would silently never fire on exactly the files that need it.

    ⚠️ THE MARKER MUST NOT MATCH `/Type /Pages`. A substring count did, because "/Type /Pages"
    CONTAINS "/Type /Page" — so the page-tree node was counted as a page and every PDF came back one
    page too many (MEASURED: a real 1-page PDF returned 2). That inflates the `_thin` threshold by a
    whole page, so a short but perfectly digital PDF looked scanned and was sent to OCR — 31 SECONDS
    of needless work on a file whose text had already been extracted losslessly. The negative
    lookahead is what separates the page from the tree that holds it.
    """
    try:
        return len(_PDF_PAGE_RX.findall(data))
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
    # `.zip` was here and should NOT have been: MarkItDown reads an archive's members and returns
    # their text (MEASURED: 141 chars, marker intact). Listing it as closed meant a ZIP that failed
    # only because an engine was missing was reported as a format we can never read — sending the
    # operator to the wrong problem, which is the whole failure mode this module just spent a
    # release fixing. It also read badly: "a ZIP archive files store their content in…".
    ".rar": "a RAR archive", ".7z": "a 7-Zip archive",
    ".tar": "a TAR archive", ".gz": "a gzip archive", ".tgz": "a gzip archive",
    ".dmg": "a disk image", ".exe": "an executable", ".bin": "a binary file",
    ".mp4": "a video", ".mov": "a video", ".mp3": "an audio file", ".wav": "an audio file",
}


def _best_error(*errs):
    """Pick the most INFORMATIVE reason from a ladder of attempts.

    THE WHOLE BUG REPORT IS THIS FUNCTION'S ABSENCE. Every ladder in `extract_text` used to keep the
    LAST error (`err = _e or err`, `err = perr or kerr`), so whichever engine happened to run last
    wrote the explanation — and the engines that run last are the optional ones, whose failure
    message is "… not installed on this server". A real, specific parse failure was therefore
    routinely overwritten by a note about a package: a corrupt spreadsheet reported "Kreuzberg not
    installed", and the user's PDF reported "the OCR engine is not installed" while Kreuzberg's
    actual reason was discarded.

    A missing engine is still worth saying when it is ALL we have — it just must never outrank an
    engine that actually looked at the file and had something specific to say.
    """
    real = [e for e in errs if e and "not installed" not in str(e).lower()]
    return real[0] if real else next((e for e in errs if e), None)


# Pre-2007 binary Office (OLE compound files, not ZIP+XML). No shipped engine decodes these:
# MarkItDown 0.1.6 has no `.doc`/`.ppt` converter at all, despite both appearing in
# `_MARKITDOWN_EXTS` — which only ever decided ORDER, never capability. `.xls` is deliberately NOT
# here: markitdown's `xls` extra (pandas + xlrd) does read it, and both are shipped.
_LEGACY_OFFICE = {".doc", ".dot", ".ppt", ".pps", ".pot"}


def _human_error(err, ext):
    """A reason a person can act on. The engines raise their own jargon — MarkItDown answers an
    unreadable file with `UnsupportedFormatException: Could not convert stream to Markdown. No
    converter attempted a conversion…` — and that string is shown to the user AND handed to the
    model as the explanation for the attachment. Name the format instead."""
    closed = _CLOSED_FORMATS.get(ext or "")
    if closed:
        return (f"{closed} files store their content in a format that can't be read as text — "
                "export it as PDF, XLSX, DOCX or CSV and attach that instead")
    # LEGACY BINARY OFFICE (pre-2007). These are OLE compound files, not the ZIP+XML that every
    # modern reader understands, and no shipped engine decodes them: MarkItDown 0.1.6's converter set
    # has no `.doc`/`.ppt` converter at all (despite both appearing in `_MARKITDOWN_EXTS`, which only
    # ever decided ORDER). The remedy is one step in Word/PowerPoint, so say that instead of
    # returning a parser's "unsupported format" — which reads as "we are broken" for a file the user
    # can fix in five seconds.
    if ext in _LEGACY_OFFICE:
        newer = {"doc": "DOCX", "dot": "DOCX", "ppt": "PPTX", "pps": "PPTX", "pot": "PPTX"}.get(
            (ext or "").lstrip("."), "the modern format")
        return (f"{(ext or '').lstrip('.').upper()} is the pre-2007 binary Office format, which this "
                f"server cannot read — open it and 'Save As' {newer} (or PDF), then attach that")
    e = str(err or "")
    if "UnsupportedFormat" in e or "No converter attempted" in e:
        return (f"no text could be read from this {(ext or '').lstrip('.').upper() or 'file'} — "
                "it may be an unsupported format, empty, or password-protected")
    if "password" in e.lower() or "encrypt" in e.lower():
        return "this file appears to be password-protected"
    return e[:200] or "no extractable text"


def _blocking_engines(kind, ext, st):
    """The engines whose ABSENCE actually explains this failure — `[]` when the file is simply
    unreadable and no install would change that.

    The distinction has to be this careful or the cure repeats the disease. Reporting "install
    something" for an Apple Numbers file is exactly as misleading as reporting "your file is
    unreadable" for an empty server: both send the reader to the wrong problem. So a format a
    BUILT-IN reader already covers (OOXML, OpenDocument, RTF, SQLite) can never be blamed on a
    missing package, and a `_CLOSED_FORMATS` entry never can either.
    """
    if ext in _CLOSED_FORMATS:
        return []
    if kind == "image":
        return [] if st.get("ocr") else ["ocr"]
    if kind == "pdf":
        cands = ("markitdown", "kreuzberg", "pypdf")
        return [] if any(st.get(e) for e in cands) else [e for e in cands if not st.get(e)]
    if kind == "doc":
        if ext in _OOXML_EXTS or ext in _ODF_EXTS or ext in _SQLITE_EXTS or ext == ".rtf":
            return []                                        # a built-in reader covers it
        cands = ("markitdown", "kreuzberg")
        return [] if any(st.get(e) for e in cands) else [e for e in cands if not st.get(e)]
    return []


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
        # 1c) PDF (4-layer): Kreuzberg native text (digital, lossless) → MarkItDown (structured md) →
        #     pypdf (permissive, no heavy engine) → PP-OCR (scanned/empty).
        kind = "pdf"
        ktext, kmime, kerr = _extract_kreuzberg(data, suffix)
        if ktext:
            text, engine, mime = ktext, "kreuzberg", (kmime or "application/pdf")
        if not text:
            mtext, _, merr = _extract_markitdown(data, suffix)
            if mtext:
                text, engine, mime = mtext, "markitdown", "text/markdown"
        if not text:
            # THE FLOOR UNDER PDF. Both engines above are optional third-party installs, and when
            # they were absent a digital PDF fell all the way through to OCR — which is the single
            # worst outcome available: ~30s of compute that replaces exact, selectable text with a
            # recognition guess. pypdf is BSD-3 and reads the embedded text directly.
            ytext, _, yerr = _extract_pypdf(data, suffix)
            if ytext:
                text, engine, mime = ytext, "pypdf", "application/pdf"
            else:
                kerr = _best_error(kerr, merr, yerr)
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
                err = _best_error(kerr, perr)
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
        elif ext in _SQLITE_EXTS:
            # A database is self-describing; nothing else in the ladder can read one, and MarkItDown
            # answers it with `UnsupportedFormatException`.
            _order = ((_extract_sqlite, "sqlite", "text/plain"),) + _order
        # THE FLOOR UNDER OFFICE. Appended LAST on purpose: MarkItDown renders a spreadsheet or a deck
        # far better than a raw XML walk (it keeps tables as markdown tables), so it must keep winning
        # when it is installed. This only catches the case that actually broke — every .docx/.xlsx/
        # .pptx failing outright because a pip package was missing.
        if ext in _OOXML_EXTS:
            _order = _order + ((_extract_ooxml, "ooxml", "text/plain"),)
        for _fn, _eng, _fallback_mime in _order:
            if text:
                break
            _t, _m, _e = _fn(data, suffix)
            if _t:
                text, engine, mime = _t, _eng, (_m or _fallback_mime)
            else:
                err = _best_error(err, _e)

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
    if not text and ext not in _BINARY_CONTAINER_EXTS:
        # ⚠️ NEVER FOR A BINARY CONTAINER. A PDF's own source is largely ASCII, so it decodes cleanly,
        # carries no control characters and loses nothing to `errors="ignore"` — it sails through
        # every guard in `_as_plain_text` and was returned as ok:true with `engine="text"`, which is
        # the one label the system prompt defines as "read byte-for-byte, quote it exactly". MEASURED
        # on a server with no PDF engine: 724 characters of `%PDF-1.4 /Type /Catalog …` presented to
        # the model as the document's contents. This is the same defect §0bp fixed for `.numbers`,
        # but that fix went into the ROUTING branch (`_is_code_like`) and this is the universal
        # step-2 last resort, which no extension check had ever guarded.
        # The fallback still runs for everything it was written for: unknown extensions, no extension
        # at all, and the text-ish document types (.csv/.json/.html/.md) where the raw bytes ARE the
        # document.
        plain = _as_plain_text(data)
        if plain:
            text, engine, mime = plain, "text", (mime or "text/plain")

    if not text:
        # AN EMPTY SERVER MUST NOT LOOK LIKE AN UNREADABLE FILE. This is the failure that produced the
        # bug report: every engine was absent, the PDF branch's `err = perr or kerr` let PP-OCR's
        # "the OCR engine is not installed" WIN over Kreuzberg's "Kreuzberg not installed", and the
        # user was told their document was the problem — while the model, handed the same sentence,
        # explained the file to them from its filename. A missing engine is an OPERATOR fault with a
        # one-line remedy, and it is reported as one, separately from the file's own error.
        out = {"ok": False, "name": name, "kind": kind, "error": _human_error(err, ext)}
        _blocked = _blocking_engines(kind, ext, engine_status())
        if _blocked:
            out["engines_missing"] = _blocked
            out["operator_error"] = True
            out["error"] = (
                "this server has no engine installed that can read this file type "
                f"(missing: {', '.join(_blocked)}) — run "
                "`pip install -r requirements.txt` on the server, then re-attach")
        return out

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
