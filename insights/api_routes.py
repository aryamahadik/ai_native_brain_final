"""HTTP surface for the insight pipeline.

    POST /api/insights/analyze   {attachment_id}                  -> probe + findings
    POST /api/insights/report    {attachment_id, narrative, ...}   -> a stored HTML artifact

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

from . import analysis, render

MAX_BYTES = 32 * 1024 * 1024        # a review scrape larger than this is not a review scrape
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
            return None, ("that JSON has no list of records (expected a top-level array, or a key "
                          "like items/reviews/results/data/records)")
        if isinstance(data, list):
            return data, None
        return None, "that JSON is not a list of records"
    except json.JSONDecodeError:
        pass

    # 2. JSONL
    jl = _jsonl_records(text)
    if jl is not None:
        # Flatten a list-of-lists edge case into one list of dicts when every line is a dict.
        if all(isinstance(x, dict) for x in jl):
            return jl, None
        if len(jl) == 1 and isinstance(jl[0], list):
            return jl[0], None

    # 3. CSV / TSV — by extension first, then a light sniff.
    if ext in ("tsv", "tab") or "tab-separated" in (mime or ""):
        rows = _csv_records(text, delim="\t")
        if rows:
            return rows, None
    if ext in ("csv",) or "csv" in (mime or "") or (
            text.count(",") >= 2 and "\n" in text and not text.lstrip().startswith("<")):
        rows = _csv_records(text, delim=",")
        if rows:
            return rows, None
        rows = _csv_records(text, delim="\t")
        if rows:
            return rows, None

    # 4. Markdown table (xlsx/docx text extractors).
    md = _md_table_records(text)
    if md:
        return md, None

    # 5. Office / PDF: try the shared extractor, then re-parse its text.
    if ext in ("xlsx", "xls", "ods", "docx", "odt", "pdf", "numbers"):
        try:
            from chat_files import extract_text as _extract
            got = _extract(name or f"file.{ext}", raw, mime=mime or "")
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


def _load(request: Request, item_id: str):
    """Stored bytes → parsed record collection. Returns (data, error_string)."""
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
    return _parse_records(raw, name=str(rec.get("name") or ""),
                          ext=str(rec.get("ext") or ""), mime=str(rec.get("mime") or ""))


def register(app):
    @app.post("/api/insights/analyze")
    def insights_analyze(request: Request, req: AnalyzeReq):
        """Stage 1+3 — probe the schema, flag the data, and COUNT. No interpretation."""
        data, err = _load(request, req.attachment_id)
        if err:
            return {"ok": False, "error": err}
        try:
            p = analysis.probe(data)
            f = analysis.measure(data, themes=req.themes, praise=req.praise, cohorts=req.cohorts)
        except Exception as e:                               # noqa: BLE001
            print(f"[insights] analyze failed: {type(e).__name__}: {e}", flush=True)
            return {"ok": False, "error": f"analysis failed ({type(e).__name__})"}
        f["quality_flags"] = p.get("quality_flags") or []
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
            p = analysis.probe(data)
            f = analysis.measure(data, themes=req.themes, praise=req.praise, cohorts=req.cohorts)
            f["quality_flags"] = p.get("quality_flags") or []
            html = render.build(f, req.narrative)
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
