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
import json

from fastapi import Request
from pydantic import BaseModel

from . import analysis, render

MAX_BYTES = 32 * 1024 * 1024        # a JSON larger than this is not a review scrape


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


def _load(request: Request, item_id: str):
    """Stored bytes -> parsed JSON. Returns (data, error_string)."""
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
    try:
        return json.loads(raw.decode("utf-8", errors="replace")), None
    except json.JSONDecodeError as e:
        return None, (f"that file is not valid JSON ({e.msg} at line {e.lineno}). This pipeline "
                      f"reads a JSON list of records.")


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
        return {"ok": True,
                "artifact": {k: res[k] for k in ("id", "title", "bytes", "rev") if k in res},
                "bytes": len(html)}
