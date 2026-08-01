"""Gate: AI-chat file attachments actually extract, IN THE INTERPRETER THE SERVER RUNS.

    python3 -m tools.verify_chat_extraction

WHY THIS FILE EXISTS, and why it is shaped the way it is.

PDF and Excel attachments were broken in production for the whole life of the feature, and no gate
noticed, because of three compounding properties that this file is specifically built to not have:

  1. THE WRONG INTERPRETER. The project convention `python3 -m tools.verify_*` resolves to whatever
     `python3` is on PATH — on the developer's machine that is a system 3.12 with markitdown,
     pdfminer, openpyxl and the rest pip-installed by hand. The server runs `venv/bin/python`, which
     had NONE of them. Every measurement was taken in an environment no user has ever used.
     → STEP 0 below RE-EXECS into the server interpreter and prints which one it used. A gate that
       can be passed by running it the wrong way is not a gate.

  2. SOURCE-STRING ASSERTIONS. The dominant check in the newer gates is a substring over file text
     (`"output: 'mathml'" in EXPORT`). That form is environment-independent BY CONSTRUCTION, so it
     is structurally incapable of catching a missing dependency: the source said "kreuzberg" the
     whole time and kreuzberg was never installed.
     → Every format check here is POSITIVE and END-TO-END: real bytes in, `ok is True` and a unique
       marker present in the extracted text. Never `res['ok'] is not None`, never a source grep.

  3. AN EPHEMERAL MEASUREMENT. CLAUDE.md §0bp recorded "21/21 readable" from a scratchpad script that
     was never committed and ran under the system python.
     → The corpus is BUILT HERE, from bytes written by this file, so the number is reproducible by
       anyone and belongs to a named interpreter.

The gate reports a MISSING ENGINE differently from a GENUINE EXTRACTION FAILURE. A box with no OCR
cannot read a photograph, and that is an operator fact, not a code defect — it is reported as SKIP
with the remedy. A format that should work in the current environment and does not is a FAIL.
"""
import io
import json
import os
import re
import subprocess
import sys
import zipfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ── STEP 0: run in the interpreter the SERVER uses, not the one that launched us ─────────────────
def _server_python():
    """The interpreter the deployed server actually runs (deploy/atmos-backend.service ExecStart).

    ⚠️ DO NOT `realpath` THE RESULT, and do not compare interpreters by realpath. A venv's
    `bin/python` is a SYMLINK to the base interpreter, so `realpath('.venv/bin/python')` and
    `realpath(system python3)` are THE SAME FILE — comparing them finds no difference, the re-exec
    never fires, and the gate quietly runs in the system environment, which is the exact failure it
    was written to make impossible. (Caught by this gate reporting 57/57 while printing
    `/Library/Frameworks/…/python3` as its interpreter.)

    A venv is identified by `sys.prefix`, not by which binary the symlink points at.
    """
    for env_dir in (os.environ.get("ATMOS_VERIFY_VENV"),
                    os.path.join(REPO, "venv"),                    # produced by deploy/setup.sh
                    os.path.join(REPO, ".venv")):                  # local dev
        if not env_dir:
            continue
        exe = os.path.join(env_dir, "bin", "python")
        if os.path.isfile(exe) and os.access(exe, os.X_OK):
            return env_dir, exe
    explicit = os.environ.get("ATMOS_VERIFY_PYTHON")
    if explicit and os.path.isfile(explicit):
        return None, explicit
    return None, None


if os.environ.get("_ATMOS_VERIFY_REEXEC") != "1":
    _env_dir, _target = _server_python()
    # `sys.prefix` IS the venv directory when running inside one, and the base install otherwise.
    _already_there = (_env_dir and os.path.realpath(sys.prefix) == os.path.realpath(_env_dir))
    if _target and not _already_there:
        os.environ["_ATMOS_VERIFY_REEXEC"] = "1"
        sys.exit(subprocess.call([_target, "-m", "tools.verify_chat_extraction"] + sys.argv[1:],
                                 cwd=REPO, env=os.environ))

sys.path.insert(0, REPO)
import chat_files                                                   # noqa: E402

PASS, FAIL, SKIP = [], [], []


def ok(label, cond, detail=""):
    (PASS if cond else FAIL).append(label)
    print(f"  {'ok  ' if cond else 'FAIL'}  {label}" + (f"   — {detail}" if detail and not cond else ""))
    return bool(cond)


def skip(label, why):
    SKIP.append(label)
    print(f"  skip  {label}   — {why}")


# ── the corpus: every file is generated here, each carrying a unique marker ───────────────────────
def _docx(paras):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="xml" ContentType="application/xml"/><Override '
                   'PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-'
                   'officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/'
                   '2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        body = "".join(f'<w:p><w:r><w:t xml:space="preserve">{p}</w:t></w:r></w:p>' for p in paras)
        z.writestr("word/document.xml",
                   '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                   f'<w:body>{body}</w:body></w:document>')
    return b.getvalue()


def _odf(kind, inner, mimetype):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("mimetype", mimetype)
        z.writestr("content.xml",
                   '<office:document-content '
                   'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
                   'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
                   'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
                   'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0">'
                   f'<office:body><office:{kind}>{inner}</office:{kind}></office:body>'
                   '</office:document-content>')
    return b.getvalue()


def _pdf_digital(lines):
    """A valid, uncompressed PDF whose text is a real content stream (i.e. a DIGITAL pdf: it must be
    read losslessly, never OCR'd)."""
    content = "BT /F1 11 Tf 40 750 Td 13 TL\n" + "".join(
        "({}) Tj T*\n".format(ln.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)"))
        for ln in lines) + "ET"
    cb = content.encode("latin-1")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font "
            b"<< /F1 5 0 R >> >> /Contents 4 0 R >>",
            b"<< /Length " + str(len(cb)).encode() + b" >>\nstream\n" + cb + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = bytearray(b"%PDF-1.4\n"), []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs)+1}\n".encode() + b"0000000000 65535 f \n"
    for off in offs:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n".encode()
    return bytes(out)


def _xlsx(rows, sheet="Sheet1"):
    """A real .xlsx, with its strings in the SHARED STRING TABLE — the shape that matters, because a
    reader that ignores sharedStrings.xml returns a grid of integers, which looks like data."""
    strings, sdata = [], []
    for r in rows:
        cells = []
        for c in r:
            if isinstance(c, str):
                if c not in strings:
                    strings.append(c)
                cells.append(f'<c t="s"><v>{strings.index(c)}</v></c>')
            else:
                cells.append(f"<c><v>{c}</v></c>")
        sdata.append("<row>" + "".join(cells) + "</row>")
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="xml" ContentType="application/xml"/><Override '
                   'PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-'
                   'officedocument.spreadsheetml.sheet.main+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/'
                   '2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml",
                   '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                   f'<sheets><sheet name="{sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/'
                   '2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
                   '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/'
                   '2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
        z.writestr("xl/sharedStrings.xml",
                   '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   f'count="{len(strings)}" uniqueCount="{len(strings)}">'
                   + "".join(f"<si><t>{s}</t></si>" for s in strings) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml",
                   '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   "<sheetData>" + "".join(sdata) + "</sheetData></worksheet>")
    return b.getvalue()


def _pptx(slides):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="xml" ContentType="application/xml"/></Types>')
        for i, text in enumerate(slides, 1):
            z.writestr(f"ppt/slides/slide{i}.xml",
                       '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
                       'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld>'
                       f'<p:spTree><p:sp><p:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p>'
                       "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>")
    return b.getvalue()


def _sqlite(marker):
    import sqlite3
    import tempfile
    p = tempfile.mktemp(suffix=".db")
    c = sqlite3.connect(p)
    c.execute("CREATE TABLE metrics (name TEXT, value TEXT)")
    c.execute("INSERT INTO metrics VALUES (?,?)", ("marker", marker))
    c.commit()
    c.close()
    d = open(p, "rb").read()
    os.unlink(p)
    return d


def _zip(marker):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("inner.txt", f"archive member {marker}\n")
    return b.getvalue()


def _eml(marker):
    from email.message import EmailMessage
    m = EmailMessage()
    m["Subject"], m["From"], m["To"] = "Quarterly", "a@example.com", "b@example.com"
    m.set_content(f"Mail body {marker} — please review.")
    return m.as_bytes()


def _image(fmt, text):
    try:
        from PIL import Image, ImageDraw
    except Exception:                                             # noqa: BLE001
        return None
    im = Image.new("RGB", (1100, 220), "white")
    ImageDraw.Draw(im).text((25, 90), text, fill="black")
    b = io.BytesIO()
    im.save(b, format=fmt)
    return b.getvalue()


M = "ZQXJ"          # marker prefix — a token no engine could invent


def corpus():
    """(filename, bytes, marker, needs) — `needs` is the engine class required, or "" for none."""
    c = [
        ("note.txt", f"Quarterly note.\n{M}TXT revenue rose 12%.\n".encode(), f"{M}TXT", ""),
        ("readme.md", f"# Heading\n\n{M}MD body\n\n- one\n- two\n".encode(), f"{M}MD", ""),
        ("app.py", f"def main():\n    # {M}PY\n    return 42\n".encode(), f"{M}PY", ""),
        ("data.json", json.dumps({"marker": f"{M}JSON"}).encode(), f"{M}JSON", ""),
        ("conf.yaml", f"marker: {M}YAML\nport: 8080\n".encode(), f"{M}YAML", ""),
        ("table.csv", f"name,value\nmarker,{M}CSV\n".encode(), f"{M}CSV", ""),
        ("table.tsv", f"name\tvalue\nmarker\t{M}TSV\n".encode(), f"{M}TSV", ""),
        ("feed.xml", f"<root><marker>{M}XML</marker></root>".encode(), f"{M}XML", ""),
        ("page.html", f"<html><body><h1>T</h1><p>{M}HTML</p></body></html>".encode(), f"{M}HTML", ""),
        ("logo.svg", f'<svg xmlns="http://www.w3.org/2000/svg"><text>{M}SVG</text></svg>'.encode(),
         f"{M}SVG", ""),
        ("run.log", f"2026-07-31 INFO {M}LOG started\n".encode(), f"{M}LOG", ""),
        ("nb.ipynb", json.dumps({"cells": [{"cell_type": "markdown", "metadata": {},
                                            "source": [f"# Analysis {M}IPYNB\n"]}],
                                 "metadata": {}, "nbformat": 4, "nbformat_minor": 5}).encode(),
         f"{M}IPYNB", ""),
        ("memo.rtf", ("{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times;}}{\\info{\\author Meta}}"
                      f"\\f0\\fs24 Memo body {M}RTF here.\\par}}").encode(), f"{M}RTF", ""),
        ("report.docx", _docx(["Executive summary", f"Findings {M}DOCX confirmed.", "Next steps"]),
         f"{M}DOCX", ""),
        ("book.xlsx", _xlsx([["name", "value"], ["marker", f"{M}XLSX"], ["alpha", 10]]), f"{M}XLSX", ""),
        ("book.xlsm", _xlsx([["name", "value"], ["marker", f"{M}XLSM"]]), f"{M}XLSM", ""),
        ("deck.pptx", _pptx(["Roadmap", f"Deck body {M}PPTX"]), f"{M}PPTX", ""),
        ("letter.odt", _odf("text", f"<text:p>Body {M}ODT here</text:p>",
                            "application/vnd.oasis.opendocument.text"), f"{M}ODT", ""),
        ("sheet.ods", _odf("spreadsheet",
                           "<table:table><table:table-row><table:table-cell><text:p>marker</text:p>"
                           f"</table:table-cell><table:table-cell><text:p>{M}ODS</text:p>"
                           "</table:table-cell></table:table-row></table:table>",
                           "application/vnd.oasis.opendocument.spreadsheet"), f"{M}ODS", ""),
        ("slides.odp", _odf("presentation", f'<draw:page><text:p>Slide {M}ODP</text:p></draw:page>',
                            "application/vnd.oasis.opendocument.presentation"), f"{M}ODP", ""),
        ("store.db", _sqlite(f"{M}DB"), f"{M}DB", ""),
        ("mail.eml", _eml(f"{M}EML"), f"{M}EML", "doc"),
        ("bundle.zip", _zip(f"{M}ZIP"), f"{M}ZIP", "doc"),
        ("cv.pdf", _pdf_digital([f"CURRICULUM VITAE {M}PDF", "Experience: Product Manager",
                                 "Skills: SQL, Python, analytics", "Education: BSc"]), f"{M}PDF", "pdf"),
    ]
    for fmt, ext in (("PNG", "png"), ("JPEG", "jpg"), ("GIF", "gif"), ("WEBP", "webp"),
                     ("BMP", "bmp"), ("TIFF", "tiff")):
        b = _image(fmt, "INVOICE TOTAL 4900 USD")
        if b:
            # OCR text is compared LOOSELY on purpose — see `_ocr_hit`.
            c.append((f"scan.{ext}", b, "INVOICE TOTAL 4900", "ocr"))
    return c


def _ocr_hit(text, want):
    """Did OCR read this? Compared on ALPHANUMERICS ONLY, and per-token.

    An exact-match assertion here would be measuring the FONT, not the pipeline: on a synthetic
    1-pixel render PP-OCR reliably reads the words and still confuses `Q`→`O` and `_`→space in a
    nonsense token. Digits and real words survive, so the check is that most of the expected tokens
    came back — enough to prove the image was decoded and recognised, without failing the gate for
    character-level noise that says nothing about the code.
    """
    got = re.sub(r"[^A-Z0-9]+", " ", (text or "").upper())
    toks = [t for t in re.sub(r"[^A-Z0-9]+", " ", want.upper()).split() if t]
    return sum(1 for t in toks if t in got.split()) >= max(1, len(toks) - 1)


def main():
    print(f"\nverify_chat_extraction — interpreter: {sys.executable}")
    st = chat_files.engine_status()
    print(f"engines: {json.dumps(st)}")
    missing = chat_files.missing_engines()
    if missing:
        print(f"MISSING: {missing}")
    print()

    # ── GATE 1: every format extracts, end to end ────────────────────────────────────────────────
    print("G1  formats extract (real bytes → ok:True + marker present)")
    for name, data, marker, needs in corpus():
        res = chat_files.extract_text(name, data)
        text = res.get("text") or ""
        if not res.get("ok"):
            # a MISSING ENGINE is an operator fact, not a code defect — report it as such
            if res.get("operator_error") or (needs == "ocr" and not st.get("ocr")):
                skip(f"{name}", f"engine unavailable: {res.get('error')}")
                continue
            ok(f"{name}", False, str(res.get("error"))[:110])
            continue
        hit = _ocr_hit(text, marker) if needs == "ocr" else (marker in text)
        ok(f"{name:<14} via {res.get('engine') or '-':<11}", hit,
           f"marker {marker!r} absent from {len(text)}c: {text[:70]!r}")

    # ── GATE 2: a file we cannot read FAILS HONESTLY — never invents, never leaks ────────────────
    print("\nG2  unreadable input fails honestly (no fabricated 'contents')")
    r = chat_files.extract_text("keynote.numbers", b"PK\x03\x04" + os.urandom(700))
    ok("Apple Numbers is refused, not decoded into scraps", not r.get("ok"), str(r)[:90])

    pdf = _pdf_digital(["hello"])
    saved = (chat_files._extract_kreuzberg, chat_files._extract_markitdown,
             chat_files._extract_pypdf, chat_files._extract_ppocr)
    chat_files._extract_kreuzberg = lambda d, s: ("", None, "Kreuzberg not installed on the server")
    chat_files._extract_markitdown = lambda d, s: ("", None, "markitdown not installed on the server")
    chat_files._extract_pypdf = lambda d, s: ("", None, "pypdf not installed on the server")
    chat_files._extract_ppocr = lambda d, s: ("", "the OCR engine is not installed", False)
    try:
        r = chat_files.extract_text("cv.pdf", pdf)
        # THE REGRESSION THIS PINS: a PDF's source is largely ASCII, so it passed every guard in
        # `_as_plain_text` and was returned as ok:true with engine="text" — the one label the system
        # prompt defines as "read byte-for-byte, quote it exactly". 724 characters of `%PDF-1.4
        # /Type /Catalog …` were being handed to the model as the document's contents.
        ok("a PDF with no engine never returns its own source as text",
           (not r.get("ok")) and "%PDF" not in (r.get("text") or ""), str(r)[:110])
        r2 = chat_files.extract_text("memo.rtf", b"{\\rtf1\\ansi\\deff0 hi\\par}")
        ok("RTF control codes never reach the model as the document",
           "\\rtf1" not in (r2.get("text") or ""), str(r2)[:90])
    finally:
        (chat_files._extract_kreuzberg, chat_files._extract_markitdown,
         chat_files._extract_pypdf, chat_files._extract_ppocr) = saved

    # text-ish documents must STILL use the raw-bytes fallback — it is correct for them
    for n, b, mk in (("t.csv", b"a,b\n1,ZQXJC\n", "ZQXJC"), ("t.json", b'{"m":"ZQXJJ"}', "ZQXJJ")):
        r = chat_files.extract_text(n, b)
        ok(f"{n} still falls back to raw text", r.get("ok") and mk in (r.get("text") or ""))

    # ── GATE 3: an empty server blames ITSELF, not the user's file ───────────────────────────────
    print("\nG3  a missing engine is reported as an operator fault, not a bad file")
    BARE = {k: False for k in st}
    BARE["builtin"] = True
    FULL = {k: True for k in st}
    ok("bare server + pdf  → names the missing engines",
       chat_files._blocking_engines("pdf", ".pdf", BARE) == ["markitdown", "kreuzberg", "pypdf"])
    ok("full server + pdf  → blames the file, not the install",
       chat_files._blocking_engines("pdf", ".pdf", FULL) == [])
    ok("bare server + xlsx → a built-in reader covers it, so never blame a package",
       chat_files._blocking_engines("doc", ".xlsx", BARE) == [])
    ok("Apple Numbers      → never blamed on a missing package",
       chat_files._blocking_engines("doc", ".numbers", BARE) == [])
    ok("bare server + png  → names OCR",
       chat_files._blocking_engines("image", ".png", BARE) == ["ocr"])

    # ── GATE 4: the PDF page count, which decides whether a digital PDF gets needlessly OCR'd ────
    print("\nG4  PDF page count (a wrong count sends digital PDFs to OCR)")
    ok("a 1-page PDF counts as 1, not 2", chat_files._pdf_pages(_pdf_digital(["x"])) == 1)
    ok("the /Pages tree node is not a page", chat_files._pdf_pages(b"/Type /Pages") == 0)
    ok("3 pages count as 3",
       chat_files._pdf_pages(b"/Type /Pages" + b"/Type /Page" * 3) == 3)
    big = _pdf_digital([f"Line {i}: " + "prose about checkout reliability. " * 3 for i in range(40)])
    r = chat_files.extract_text("real.pdf", big)
    ok("a realistic digital PDF is NOT sent to OCR", r.get("ok") and r.get("engine") != "ppocr",
       f"engine={r.get('engine')}")

    # ── GATE 5: requirements.txt covers what the extraction path imports ─────────────────────────
    print("\nG5  requirements.txt declares every engine the code depends on")
    reqs = open(os.path.join(REPO, "requirements.txt")).read().lower()
    # Deliberately NOT shipped — both are real engines the code will use if present, but neither may
    # be a dependency of a hosted product: kreuzberg is Elastic-2.0 (restricts offering the software
    # as a managed service) and PyMuPDF is AGPL-or-commercial. chat_files must therefore never NEED
    # them, which G1 proves by passing without kreuzberg installed.
    OPTIONAL = {"kreuzberg", "fitz"}
    for pkg, why in (("markitdown", "Office/HTML/EPUB/CSV renderer"),
                     ("pdfminer", "PDF text"), ("pypdf", "permissive PDF floor"),
                     ("openpyxl", "xlsx"), ("python-pptx", "pptx"), ("mammoth", "docx"),
                     ("xlrd", "legacy xls"), ("olefile", "outlook msg"), ("pandas", "spreadsheets"),
                     ("pillow", "image decode before OCR")):
        ok(f"requirements.txt pins {pkg}  ({why})", pkg in reqs)
    ok("markitdown pins the Office EXTRAS, not the bare package "
       "(bare markitdown cannot read docx/xlsx/pptx/pdf)",
       bool(re.search(r"markitdown\[[^\]]*docx[^\]]*\]", reqs))
       and "xlsx" in (re.search(r"markitdown\[([^\]]*)\]", reqs) or re.match("", "")).group(1)
       if re.search(r"markitdown\[([^\]]*)\]", reqs) else False)
    ok("kreuzberg is NOT a shipped dependency (Elastic-2.0, hosted-service restriction)",
       not re.search(r"(?m)^\s*kreuzberg[=<>]", reqs))
    ok("the code still works without the optional engines",
       all(chat_files.extract_text(n, d).get("ok")
           for n, d, _, needs in corpus() if needs == "" and n.endswith((".docx", ".xlsx", ".pptx"))))
    print(f"      (optional, used-if-present: {', '.join(sorted(OPTIONAL))})")

    # ── result ──────────────────────────────────────────────────────────────────────────────────
    print(f"\n{'=' * 72}")
    print(f"{len(PASS)} passed · {len(FAIL)} failed · {len(SKIP)} skipped   [{sys.executable}]")
    if SKIP:
        print("skipped = an engine is not installed HERE; install it or accept the gap:")
        for s in SKIP:
            print(f"   · {s}")
    if FAIL:
        print("\nFAILED:")
        for f in FAIL:
            print(f"   · {f}")
    print("=" * 72)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
