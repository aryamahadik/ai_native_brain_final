"""Regression checks for the bounded attachment → HTML artifact flow.

No database, browser, or model credentials are required.  These tests deliberately exercise the
same format boundary that used to send a Markdown guide down a comma-sniffed CSV/review path.

Run with::

    python3 -m tools.verify_attachment_artifact_pipeline
"""
from __future__ import annotations

import json
from pathlib import Path

from insights import document, generic
from insights.api_routes import _measured_findings, _parse_records, _profile_source


DOWNLOADS = Path("/Users/aryamahadik/Downloads")


def check(label: str, condition: bool) -> None:
    if not condition:
        raise AssertionError(label)
    print(f"PASS  {label}")


def source(raw: bytes, name: str, ext: str, mime: str) -> dict:
    return {"raw": raw, "name": name, "ext": ext, "mime": mime}


def main() -> None:
    # This deliberately contains the old data-detector vocabulary plus commas and newlines.  It
    # must remain a document even if the real Downloads fixture is unavailable in CI.
    markdown = b"""# Attachment design\n\nA prose guide, with commas, and a JSON example:\n\n```json\n{\"rating\": 1, \"text\": \"not a record export\"}\n```\n\n## Complete source\n\nKeep every section readable.\n"""
    p = _profile_source(source(markdown, "guide.md", "md", "text/markdown"))
    mislabeled = _profile_source(source(markdown, "guide.md", "md", "application/json"))
    parsed, error = _parse_records(markdown, name="guide.md", ext="md", mime="text/markdown")
    check("Markdown is classified as a document", p.get("ok") and p.get("kind") == "document")
    check("known document extension wins over a bad MIME label", mislabeled.get("kind") == "document")
    check("Markdown is never comma-sniffed as records", parsed is None and error)
    rendered, receipt = document.build_with_meta(markdown.decode(), filename="guide.md")
    check("document renderer creates complete HTML", rendered.startswith("<!doctype html>") and rendered.rstrip().endswith("</html>"))
    check("document renderer retains headings", "Complete source" in rendered and receipt["headings"] >= 1)

    raw_json = json.dumps({
        "items": [
            {"status": "open", "team": "North", "amount": 12},
            {"status": "open", "team": "North", "amount": 18},
            {"status": "closed", "team": "South", "amount": 5},
        ]
    }).encode()
    p = _profile_source(source(raw_json, "tickets.json", "json", "application/json"))
    parsed, error = _parse_records(raw_json, name="tickets.json", ext="json", mime="application/json")
    check("JSON is classified as structured records", p.get("ok") and p.get("kind") == "records" and not error)
    probe, findings = _measured_findings(parsed)
    check("unrated records choose the generic data renderer", findings.get("kind") == "dataset" and probe["n_records"] == 3)
    generic_html = generic.build(findings, {"title": "Ticket overview", "summary": "All rows are measured."})
    check("generic data renderer creates complete HTML", generic_html.startswith("<!doctype html>") and generic_html.rstrip().endswith("</html>"))

    # The supplied fixtures prove the actual sizes/shapes reported in the bug; skip only when this
    # verifier runs somewhere without the user's Downloads directory.
    guide = DOWNLOADS / "reviewinsightsONEFILE.md"
    scrape = DOWNLOADS / "Web scrape · jiffy shirts.json"
    if guide.is_file() and scrape.is_file():
        guide_raw = guide.read_bytes()
        scrape_raw = scrape.read_bytes()
        guide_profile = _profile_source(source(guide_raw, guide.name, "md", "text/markdown"))
        scrape_profile = _profile_source(source(scrape_raw, scrape.name, "json", "application/json"))
        scrape_data, scrape_error = _parse_records(scrape_raw, name=scrape.name, ext="json", mime="application/json")
        _, scrape_findings = _measured_findings(scrape_data)
        check("supplied 60 KB Markdown stays a document", guide_profile.get("kind") == "document")
        check("supplied 149 KB JSON stays complete structured data", scrape_profile.get("record_count") == 98 and not scrape_error)
        check("supplied review scrape retains its specialised evidence renderer", scrape_findings.get("kind") == "reviews")
    else:
        print("SKIP  supplied Downloads fixtures are unavailable")

    print("\nAttachment artifact pipeline verifier passed.")


if __name__ == "__main__":
    main()
