"""HTTP surface for the insight pipeline.

    POST /api/insights/analyze   {attachment_id}                  -> probe + findings
    POST /api/insights/report    {attachment_id, narrative, ...}   -> a stored HTML artifact
    POST /api/insights/document  {attachment_id, title}             -> a full document artifact
    POST /api/insights/diagram   {attachment_id, title}             -> a source-driven architecture map

WHY TWO CALLS AND NOT ONE. The model has to SEE the measured numbers and the quality flags before
it can write an honest narrative — the audit step (which records matched which theme, and which
detractors matched nothing) is what turns a regex count into something quotable. One call would
force it to write the argument before reading the evidence.

⚠️ BOTH READ THE ORIGINAL STORED BYTES, never the model's copy. The chat attachment is capped at
120,000 chars before the model sees it; on the reference 148,786-char scrape that is 19.3% of the
file missing. Counting on the model's view would report a partial total as a whole one. Here the
file is complete, so `n_records` is the real n and the report can say so.

⚠️ `report` RE-MEASURES rather than trusting numbers passed in from the model. That is the whole
anti-drift property of the architecture: the chart data comes from the file every time, so a
narrative that quotes a number the data does not support is visible as a contradiction on the page
rather than silently rendered as truth.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import re

from fastapi import Request
from pydantic import BaseModel

from . import analysis, diagram, generic, render

MAX_BYTES = 32 * 1024 * 1024        # a review scrape larger than this is not a review scrape
# Models no longer pay this context cost: document rendering starts from original storage bytes.
# Keep a generous one-million-character source ceiling, then let `insights.document` enforce its
# separate 1.8 MB final-artifact ceiling with a visible notice if a pathological source exceeds it.
MAX_DOCUMENT_SOURCE_CHARS = 1_000_000
# Bounded extraction the MODEL sees when the user explicitly asks for a visual reproduction of a
# document ("create a visual html as it is"). The model authors a ~15 KB page, so 60k chars of
# source is far more than it can render and far under the chat budget.
MAX_DOCUMENT_TEXT_CHARS = 60_000
_RECORDISH = ("text", "review", "comment", "body", "content", "message",
              "rating", "stars", "score", "title", "summary")


class AnalyzeReq(BaseModel):
    attachment_id: str = ""
    themes: dict | None = None       # tuned lexicon, after reading the audit
    praise: dict | None = None
    cohorts: dict | None = None


class ReportReq(BaseModel):
    attachment_id: str = ""
    narrative: dict | None = None
    themes: dict | None = None
    praise: dict | None = None
    cohorts: dict | None = None
    title: str = ""
    draft_id: str = ""


class AttachmentProfileReq(BaseModel):
    """A tiny, server-derived description of one stored attachment.

    The chat route uses this before it gives a model any artifact-writing tool.  It deliberately
    contains metadata and counts only: attachment bodies are untrusted data and must never become
    a second prompt, nor be copied back through a model tool result.
    """
    attachment_id: str = ""


class DocumentReq(BaseModel):
    attachment_id: str = ""
    title: str = ""
    draft_id: str = ""


class DiagramReq(BaseModel):
    """Presentation-only request for a source-derived architecture diagram."""
    attachment_id: str = ""
    title: str = ""
    draft_id: str = ""


class DocumentTextReq(BaseModel):
    """Bounded extracted-text request for the model-authored visual-reproduction lane."""
    attachment_id: str = ""


_STRUCTURED_EXTS = {
    "json", "jsonl", "ndjson", "csv", "tsv", "tab", "xlsx", "xls", "xlsm", "ods", "numbers",
}
_DOCUMENT_EXTS = {
    "md", "markdown", "mdx", "txt", "rtf", "doc", "docx", "docm", "odt", "pdf", "html", "htm",
    "ppt", "pptx", "odp", "epub", "pages",
}


def _csv_records(text: str, *, delim: str | None = None) -> list[dict] | None:
    """Parse CSV/TSV into a list of dicts. Returns None if it does not look tabular."""
    sample = text[:4096]
    if not sample.strip():
        return None
    try:
        if delim is None:
            try:
                delim = csv.Sniffer().sniff(sample, delimiters=",\t;|").delimiter
            except csv.Error:
                delim = ","
        reader = csv.DictReader(io.StringIO(text), delimiter=delim)
        rows = [dict(r) for r in reader if any((v or "").strip() for v in r.values())]
        if not rows or not reader.fieldnames:
            return None
        return rows
    except Exception:                                        # noqa: BLE001
        return None


def _jsonl_records(text: str) -> list | None:
    """Line-delimited JSON → list. Any non-JSON line aborts (so a prose file is not misread)."""
    out: list = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        try:
            out.append(json.loads(s))
        except json.JSONDecodeError:
            return None
    return out if out and all(isinstance(x, (dict, list)) for x in out) else None


def _md_table_records(text: str) -> list[dict] | None:
    """First GitHub-flavoured markdown table → list of dicts (xlsx/docx via MarkItDown)."""
    lines = [ln.rstrip() for ln in text.splitlines()]
    start = -1
    for i, ln in enumerate(lines):
        if "|" in ln and i + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
            start = i
            break
    if start < 0:
        return None

    def cells(ln: str) -> list[str]:
        s = ln.strip().strip("|")
        return [c.strip() for c in s.split("|")]

    headers = cells(lines[start])
    if not headers:
        return None
    rows: list[dict] = []
    for ln in lines[start + 2:]:
        if "|" not in ln:
            if rows:
                break
            continue
        vals = cells(ln)
        if len(vals) < len(headers):
            vals += [""] * (len(headers) - len(vals))
        rows.append({headers[j]: vals[j] for j in range(len(headers))})
    return rows or None


def _parse_records(raw: bytes, *, name: str = "", ext: str = "", mime: str = "") -> tuple[object | None, str | None]:
    """Bytes → a record collection the probe/measure stages understand.

    Accepts JSON (array or {items|reviews|…}), JSONL, CSV/TSV, and a markdown table (what office
    extractors often emit). A single record-shaped object is wrapped as a one-element list so a
    lone review file still analyses. Unsupported binary formats fail with a clear export hint —
    never with a partial total presented as complete.
    """
    ext = (ext or "").lower().lstrip(".")
    if not ext and "." in (name or ""):
        ext = name.rsplit(".", 1)[-1].lower()
    text = raw.decode("utf-8", errors="replace").lstrip("\ufeff")

    # 1. JSON — the primary shape for scrape exports.
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            records, _ = analysis.load_records(data)
            if records:
                return data, None
            if any(k in data for k in _RECORDISH):
                return [data], None
            # A general data artifact can still faithfully show a mapping/configuration document.
            # It is not a review corpus, but making the user export/re-shape a valid JSON object
            # just to obtain a readable artifact is needless friction. `insights.generic` handles
            # the no-record case; the review-specific measure path is selected only when ratings
            # are actually present.
            return data, None
        if isinstance(data, list):
            return data, None
        return None, "that JSON is not a list of records"
    except json.JSONDecodeError:
        pass

    # 2. JSONL.  Do not try this on arbitrary prose: a document with a brace-heavy example is a
    # document, not an accidental data export.
    is_jsonl = ext in ("jsonl", "ndjson") or "jsonl" in (mime or "") or "ndjson" in (mime or "")
    jl = _jsonl_records(text) if is_jsonl else None
    if jl is not None:
        # Flatten a list-of-lists edge case into one list of dicts when every line is a dict.
        if all(isinstance(x, dict) for x in jl):
            return jl, None
        if len(jl) == 1 and isinstance(jl[0], list):
            return jl[0], None

    # 3. CSV / TSV — extension/MIME only.  The old comma-and-newline fallback turned the supplied
    # 60 KB Markdown guide into 985 imaginary CSV rows simply because prose contains commas.  This
    # parser is an authority for measured counts, so false positives are worse than a clear export
    # hint.
    if ext in ("tsv", "tab") or "tab-separated" in (mime or ""):
        rows = _csv_records(text, delim="\t")
        if rows:
            return rows, None
    if ext in ("csv",) or "csv" in (mime or ""):
        rows = _csv_records(text, delim=",")
        if rows:
            return rows, None
        rows = _csv_records(text, delim="\t")
        if rows:
            return rows, None

    # 4. Markdown table.  This is opt-in by source type; an ordinary `.md` is normally a
    # document-artifact request and the preflight routes it there before this function is reached.
    if ext in ("md", "markdown", "mdx") or "markdown" in (mime or ""):
        md = _md_table_records(text)
        if md:
            return md, None

    # 5. Office / PDF: try the shared extractor, then re-parse its text.
    if ext in ("xlsx", "xls", "xlsm", "ods", "docx", "odt", "pdf", "numbers"):
        try:
            from chat_files import extract_text as _extract
            # `chat_files.extract_text` takes exactly (filename, bytes).  Passing the old `mime=`
            # keyword raised TypeError and was swallowed by this broad safety boundary, making every
            # spreadsheet look unreadable even when extraction was available.
            got = _extract(name or f"file.{ext}", raw)
            if got and got.get("ok") and (got.get("text") or "").strip():
                body = str(got["text"])
                try:
                    return json.loads(body), None
                except json.JSONDecodeError:
                    pass
                jl2 = _jsonl_records(body)
                if jl2 and all(isinstance(x, dict) for x in jl2):
                    return jl2, None
                rows = _csv_records(body) or _md_table_records(body)
                if rows:
                    return rows, None
        except Exception:                                    # noqa: BLE001
            pass
        return None, (f"could not read tabular records from that .{ext} file — export it as "
                      f"CSV or JSON (a list of records) and attach that instead")

    return None, ("that file is not a list of records. Attach JSON, JSONL, or CSV "
                  "(or an export of your spreadsheet as CSV/JSON).")


def _source_ext(rec: dict) -> str:
    ext = str(rec.get("ext") or "").lower().lstrip(".")
    if not ext and "." in str(rec.get("name") or ""):
        ext = str(rec.get("name") or "").rsplit(".", 1)[-1].lower()
    return ext


def _load_source(request: Request, item_id: str):
    """Read one original stored attachment after the normal workspace/ownership checks.

    Keeping this beneath both the data and document endpoints is the reliability boundary: neither
    renderer ever relies on the model-visible attachment extraction (which is intentionally capped
    for context safety).  Return a small source descriptor, never expose raw bytes in an API result.
    """
    item_id = (item_id or "").strip()
    if not item_id:
        return None, "no attachment id was given"
    try:
        from storage import store as _store
        rec = _store.get_content(item_id)
    except Exception as e:                                   # noqa: BLE001
        return None, f"could not read the file ({type(e).__name__})"
    if not rec or rec.get("deleted"):
        return None, "that attachment was not found"

    # Defense in depth. The read is already scoped to the active workspace by the contextvar, so a
    # cross-tenant item is invisible; this is the WITHIN-workspace ownership check (SEC-036), and it
    # fails CLOSED — an unavailable guard denies rather than allows.
    try:
        from storage.api_routes import _forbidden_item
        if _forbidden_item(request, rec):
            return None, "that attachment was not found"
    except ImportError:
        pass
    except Exception:                                        # noqa: BLE001
        return None, "could not verify access to that attachment"

    b64 = rec.get("content_b64") or ""
    if not b64:
        return None, ("the original bytes for that file are not stored, so it cannot be analysed "
                      "(only files under the storage blob cap keep their contents)")
    try:
        raw = base64.b64decode(b64)
    except Exception:                                        # noqa: BLE001
        return None, "the stored bytes for that file are unreadable"
    if len(raw) > MAX_BYTES:
        return None, f"that file is {len(raw) // 1024 // 1024} MB — too large to analyse"
    return {
        "raw": raw,
        "name": str(rec.get("name") or ""),
        "ext": _source_ext(rec),
        "mime": str(rec.get("mime") or ""),
    }, None


def _load(request: Request, item_id: str):
    """Stored bytes → parsed record collection. Returns (data, error_string)."""
    source, err = _load_source(request, item_id)
    if err:
        return None, err
    return _parse_records(source["raw"], name=source["name"], ext=source["ext"], mime=source["mime"])


def _profile_source(source: dict) -> dict:
    """Classify an attachment by its declared format, then validate structured bytes.

    Do not inspect arbitrary body strings for words such as ``rating`` or ``text``.  Those appear
    in docs, code examples, and prompts.  File format tells us which bounded renderer may safely
    read the original; parse validation then tells us whether the claimed structured file is usable.
    """
    ext = str(source.get("ext") or "").lower().lstrip(".")
    mime = str(source.get("mime") or "").lower()
    out = {
        "name": str(source.get("name") or "attachment"),
        "ext": ext,
        "mime": mime,
        "bytes": len(source.get("raw") or b""),
    }
    # A known filename extension wins over a browser's occasionally generic/mistyped MIME value.
    # E.g. a `.md` sent as `application/json` is still a document, while `.csv` sent as
    # `text/plain` is still a structured export.
    if ext in _DOCUMENT_EXTS:
        return {"ok": True, "kind": "document", **out}
    structured = ext in _STRUCTURED_EXTS or "json" in mime or "csv" in mime or "spreadsheet" in mime
    if structured:
        data, error = _parse_records(source["raw"], name=out["name"], ext=ext, mime=mime)
        if error:
            return {"ok": False, "kind": "unsupported", **out, "error": error}
        records, _ = analysis.load_records(data)
        return {"ok": True, "kind": "records", **out, "record_count": len(records)}
    if "markdown" in mime or mime.startswith("text/"):
        return {"ok": True, "kind": "document", **out}
    return {
        "ok": False,
        "kind": "unsupported",
        **out,
        "error": "that attachment is not a supported document or structured-data format",
    }


def _measured_findings(data: object, *, themes: dict | None = None,
                       praise: dict | None = None, cohorts: dict | None = None) -> tuple[dict, dict]:
    """Choose the renderer from facts in the full attachment, never from the model's request.

    Star-rated corpora keep the specialised review evidence pipeline.  Other valid structured
    data uses the generic profiler rather than falling into a review template with empty cohorts.
    The returned probe remains useful to the model for any optional narrative direction.
    """
    probe = analysis.probe(data)
    if probe.get("n_rated"):
        findings = analysis.measure(data, themes=themes, praise=praise, cohorts=cohorts)
        findings["kind"] = "reviews"
    else:
        findings = generic.profile(data)
        findings["kind"] = "dataset"
    findings["quality_flags"] = probe.get("quality_flags") or []
    return probe, findings


def _document_source(source: dict) -> tuple[str | None, dict, str | None]:
    """Extract document text without routing it through the model-visible attachment cap."""
    raw = source.get("raw") or b""
    ext = str(source.get("ext") or "").lower().lstrip(".")
    name = str(source.get("name") or f"document.{ext or 'txt'}")

    # Markdown/plain text are already the highest-fidelity source.  Do not send them through an
    # office extractor that may shorten/reflow them; the document renderer has its own explicit,
    # much larger source/output guards and marks a cap visibly in the artifact.
    if ext in {"md", "markdown", "mdx", "txt", "log", "rst"}:
        text = raw.decode("utf-8", errors="replace")
        return text, {"source_truncated": False, "source_total_chars": len(text)}, None

    try:
        from chat_files import extract_text as _extract
        got = _extract(name, raw)
    except Exception as e:                                   # noqa: BLE001
        return None, {}, f"could not read the document ({type(e).__name__})"
    if not got or not got.get("ok") or not str(got.get("text") or "").strip():
        return None, {}, str((got or {}).get("error") or "could not extract readable text from that document")
    text = str(got["text"])
    # An extractor cap is honest only when it reaches the rendered page as a notice.  The original
    # character count is unavailable after a third-party extractor truncates, so leave it None
    # rather than invent a total.
    return text, {
        "source_truncated": bool(got.get("truncated")),
        "source_total_chars": None,
    }, None


def register(app):
    @app.post("/api/insights/attachment-profile")
    def insights_attachment_profile(request: Request, req: AttachmentProfileReq):
        """Return a bounded format classification for the chat artifact router.

        This endpoint intentionally returns no source text.  It is a preflight capability check,
        not a way to re-inject attachment contents into a model context.
        """
        source, err = _load_source(request, req.attachment_id)
        if err:
            return {"ok": False, "kind": "unsupported", "error": err}
        return _profile_source(source)

    @app.post("/api/insights/document-text")
    def insights_document_text(request: Request, req: DocumentTextReq):
        """Return a bounded text extraction of a stored document FOR THE MODEL-OWNED VISUAL LANE.

        This is the single deliberate exception to the attachment-profile "no source text" rule.
        The deterministic renderers (build_document / build_diagram) keep reading the original
        bytes server-side, so their preflight stays text-free. But a user who explicitly asks for
        a MODEL-AUTHORED visual reproduction ("create a visual html as it is") needs the real
        content: this lane extracts it, bounds it to MAX_DOCUMENT_TEXT_CHARS, and the chat route
        hands it to the model inside the LAST user message — never as tool instructions, never in
        a tool argument, and never persisted into the transcript.
        """
        source, err = _load_source(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        profile = _profile_source(source)
        if profile.get("kind") != "document":
            return {
                "ok": False,
                "error": "that attachment is structured data; use the data-artifact pipeline instead",
            }
        text, meta, err = _document_source(source)
        if err or text is None:
            return {"ok": False, "error": err or "could not read the document"}
        capped = text[:MAX_DOCUMENT_TEXT_CHARS]
        return {
            "ok": True,
            "name": source["name"],
            "text": capped,
            "source_truncated": bool(meta.get("source_truncated")) or len(capped) < len(text),
            "source_total_chars": meta.get("source_total_chars"),
            "chars": len(capped),
        }

    @app.post("/api/insights/document")
    def insights_document(request: Request, req: DocumentReq):
        """Render a stored document into one bounded, self-contained HTML artifact.

        The caller supplies presentation metadata only.  Source is loaded and rendered entirely
        here, which closes the timeout class where a model had to serialise a long document as a
        single native tool-call argument before any renderer could start.
        """
        source, err = _load_source(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        profile = _profile_source(source)
        if profile.get("kind") != "document":
            return {
                "ok": False,
                "error": "that attachment is structured data; use the data-artifact pipeline instead",
            }
        text, meta, err = _document_source(source)
        if err or text is None:
            return {"ok": False, "error": err or "could not read the document"}
        try:
            from . import document
            html, receipt = document.build_with_meta(
                text,
                filename=source["name"],
                title=req.title,
                source_truncated=bool(meta.get("source_truncated")),
                source_total_chars=meta.get("source_total_chars"),
                max_source_chars=MAX_DOCUMENT_SOURCE_CHARS,
            )
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] document render failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not render the document ({type(e).__name__})"}

        try:
            from pages import html_artifacts as _hart
            res = _hart.create(
                html,
                title=receipt.get("title") or req.title or "Document",
                draft_id=req.draft_id or "",
            )
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] document store failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not store the document ({type(e).__name__})"}
        if not res or res.get("error"):
            error = (res or {}).get("error") or "could not store the document"
            print(f"[insights] document store REJECTED: {error} | {len(html)} chars", flush=True)
            return {"ok": False, "error": error}
        art = {k: res[k] for k in ("id", "title", "bytes", "rev") if k in res}
        return {
            "ok": True,
            "artifact": art,
            "artifact_id": art.get("id"),
            "title": art.get("title") or receipt.get("title"),
            "bytes": art.get("bytes") if art.get("bytes") is not None else len(html.encode("utf-8")),
            # A receipt is useful for chat logs/debugging but intentionally has no source body.
            "receipt": receipt,
        }

    @app.post("/api/insights/diagram")
    def insights_diagram(request: Request, req: DiagramReq):
        """Render an architecture block diagram from the original stored document.

        This deliberately accepts no model-written SVG, blocks, or source copy.  The diagram
        renderer derives its lanes and labels from the attachment on this side of the trust
        boundary, which means the preview can begin immediately instead of waiting for a giant
        native tool-call argument to finish serialising.
        """
        source, err = _load_source(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        profile = _profile_source(source)
        if profile.get("kind") != "document":
            return {
                "ok": False,
                "error": "that attachment is structured data; use the data-artifact pipeline instead",
            }
        text, meta, err = _document_source(source)
        if err or text is None:
            return {"ok": False, "error": err or "could not read the document"}
        try:
            html, receipt = diagram.build_with_meta(
                text,
                filename=source["name"],
                title=req.title,
                source_truncated=bool(meta.get("source_truncated")),
                source_total_chars=meta.get("source_total_chars"),
                max_source_chars=MAX_DOCUMENT_SOURCE_CHARS,
            )
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] diagram render failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not render the architecture diagram ({type(e).__name__})"}
        try:
            from pages import html_artifacts as _hart
            res = _hart.create(
                html,
                title=receipt.get("title") or req.title or "Architecture map",
                draft_id=req.draft_id or "",
            )
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] diagram store failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not store the architecture diagram ({type(e).__name__})"}
        if not res or res.get("error"):
            error = (res or {}).get("error") or "could not store the architecture diagram"
            print(f"[insights] diagram store REJECTED: {error} | {len(html)} chars", flush=True)
            return {"ok": False, "error": error}
        art = {k: res[k] for k in ("id", "title", "bytes", "rev") if k in res}
        return {
            "ok": True,
            "artifact": art,
            "artifact_id": art.get("id"),
            "title": art.get("title") or receipt.get("title"),
            "bytes": art.get("bytes") if art.get("bytes") is not None else len(html.encode("utf-8")),
            "receipt": receipt,
        }

    @app.post("/api/insights/analyze")
    def insights_analyze(request: Request, req: AnalyzeReq):
        """Stage 1+3 — probe the schema, flag the data, and COUNT. No interpretation."""
        data, err = _load(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        try:
            p, f = _measured_findings(
                data, themes=req.themes, praise=req.praise, cohorts=req.cohorts,
            )
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] analyze failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"analysis failed ({type(e).__name__})"}
        return {"ok": True, "probe": p, "findings": f}

    @app.post("/api/insights/report")
    def insights_report(request: Request, req: ReportReq):
        """Stage 6 — merge findings (re-measured here) with the model's narrative and store it."""
        data, err = _load(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        if not isinstance(req.narrative, dict) or not req.narrative:
            return {"ok": False, "error": "no narrative was supplied"}
        try:
            _p, f = _measured_findings(
                data, themes=req.themes, praise=req.praise, cohorts=req.cohorts,
            )
            html = render.build(f, req.narrative) if f.get("kind") == "reviews" else generic.build(f, req.narrative)
        except ValueError as e:                              # unfilled placeholder — a real defect
            print(f"[insights] render rejected: {e}", flush=True)
            return {"ok": False, "error": str(e)}
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] render failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not build the report ({type(e).__name__})"}

        try:
            from pages import html_artifacts as _hart
            res = _hart.create(html, title=req.title or req.narrative.get("title") or "Insight report",
                               draft_id=req.draft_id or "")
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] store failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"could not store the report ({type(e).__name__})"}
        if not res or res.get("error"):
            e = (res or {}).get("error") or "could not store the report"
            print(f"[insights] store REJECTED: {e} | {len(html)} chars", flush=True)
            return {"ok": False, "error": e}

        # Metadata only — a 16 KB document must not ride back into the model's context, where it
        # would be replayed on every later turn of the conversation.
        # Flatten to the SAME shape `render_html` returns (`artifact_id` at the top level): the chat
        # card / auto-open / investigation gate all read `result.artifact_id`, and a nested
        # `artifact.id` alone left a successful store looking like a blank preview.
        art = {k: res[k] for k in ("id", "title", "bytes", "rev") if k in res}
        return {"ok": True,
                "artifact": art,
                "artifact_id": art.get("id"),
                "title": art.get("title"),
                "bytes": art.get("bytes") if art.get("bytes") is not None else len(html)}
