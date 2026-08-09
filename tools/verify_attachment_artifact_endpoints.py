"""Exercise the new attachment artifact endpoint handlers without a database.

Storage/auth are deliberately not mocked inside production code.  This verifier replaces only the
private source loader and artifact writer at the handler boundary so it can prove endpoint routing,
full-file render selection, and metadata-only responses deterministically.
"""
from __future__ import annotations

import json

from fastapi import FastAPI

from insights import api_routes
from insights.api_routes import AttachmentProfileReq, DiagramReq, DocumentReq, ReportReq
from pages import html_artifacts


def check(label: str, condition: bool) -> None:
    if not condition:
        raise AssertionError(label)
    print(f"PASS  {label}")


def endpoint(app: FastAPI, path: str):
    for route in app.routes:
        if getattr(route, "path", None) == path:
            return route.endpoint
    raise AssertionError(f"missing {path}")


def main() -> None:
    app = FastAPI()
    api_routes.register(app)
    profile_ep = endpoint(app, "/api/insights/attachment-profile")
    document_ep = endpoint(app, "/api/insights/document")
    diagram_ep = endpoint(app, "/api/insights/diagram")
    report_ep = endpoint(app, "/api/insights/report")

    old_load_source = api_routes._load_source
    old_create = html_artifacts.create
    stored: list[dict] = []

    def fake_create(html: str, title: str = "", draft_id: str = "", **_unused):
        stored.append({"html": html, "title": title, "draft_id": draft_id})
        return {"id": f"ha_test_{len(stored)}", "title": title, "bytes": len(html.encode()), "rev": 1}

    try:
        html_artifacts.create = fake_create

        markdown = b"# Full guide\n\n## Why it matters\n\nA complete source with **detail**.\n"
        api_routes._load_source = lambda _request, _item: ({
            "raw": markdown, "name": "guide.md", "ext": "md", "mime": "text/markdown",
        }, None)
        p = profile_ep(None, AttachmentProfileReq(attachment_id="fil_test"))
        check("profile endpoint returns document without source bytes", p["ok"] and p["kind"] == "document" and "raw" not in p)
        d = document_ep(None, DocumentReq(attachment_id="fil_test", title="Reader guide", draft_id="doc:one"))
        check("document endpoint returns artifact metadata", d["ok"] and d["artifact_id"] == "ha_test_1" and "html" not in d)
        check("document endpoint stores a full source-derived HTML page", stored[-1]["html"].startswith("<!doctype html>") and "Why it matters" in stored[-1]["html"])
        check("document endpoint honors its stable revision key", stored[-1]["draft_id"] == "doc:one")
        d = diagram_ep(None, DiagramReq(attachment_id="fil_test", title="System map", draft_id="diagram:one"))
        check("diagram endpoint returns artifact metadata", d["ok"] and d["artifact_id"] == "ha_test_2" and "html" not in d)
        check("diagram endpoint stores an SVG architecture map", "architecture-svg" in stored[-1]["html"] and "System map" in stored[-1]["html"])
        check("diagram endpoint honors its stable revision key", stored[-1]["draft_id"] == "diagram:one")

        data = json.dumps({"items": [
            {"status": "open", "team": "North"},
            {"status": "open", "team": "North"},
            {"status": "closed", "team": "South"},
        ]}).encode()
        api_routes._load_source = lambda _request, _item: ({
            "raw": data, "name": "tickets.json", "ext": "json", "mime": "application/json",
        }, None)
        p = profile_ep(None, AttachmentProfileReq(attachment_id="fil_test"))
        check("profile endpoint routes JSON to records", p["ok"] and p["kind"] == "records" and p["record_count"] == 3)
        r = report_ep(None, ReportReq(
            attachment_id="fil_test", title="Ticket overview", draft_id="data:one",
            narrative={"title": "Ticket overview", "summary": "Measured directly from the file."},
        ))
        check("generic report endpoint returns artifact metadata", r["ok"] and r["artifact_id"] == "ha_test_3" and "html" not in r)
        check("generic report endpoint stores a complete page", stored[-1]["html"].startswith("<!doctype html>") and "Ticket overview" in stored[-1]["html"])
    finally:
        api_routes._load_source = old_load_source
        html_artifacts.create = old_create

    print("\nAttachment artifact endpoint verifier passed.")


if __name__ == "__main__":
    main()
