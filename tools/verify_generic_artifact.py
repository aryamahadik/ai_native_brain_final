"""Fast contract checks for the generic structured-data artifact renderer.

Run with::

    python3 -m tools.verify_generic_artifact
"""
from __future__ import annotations

import sys

from insights.generic import build, profile


def check(label: str, condition: bool) -> None:
    if condition:
        print(f"PASS  {label}")
        return
    print(f"FAIL  {label}")
    raise SystemExit(1)


RAW = {
    "records": [
        {"status": "open", "team": "North", "amount": 12.5, "note": "normal"},
        {"status": "open", "team": "North", "amount": 20, "note": "<img src=x onerror=alert(1)>"},
        {"status": "closed", "team": "South", "amount": 8, "note": "done & reviewed"},
        {"status": "open", "team": "North", "amount": 11, "note": "final"},
    ]
}


def main() -> None:
    finding = profile(RAW)
    check("counts every record", finding["n_records"] == 4)
    check("discovers the shared record collection", finding["record_key"] == "records")
    check("discovers schema fields", finding["n_fields"] == 4)
    categories = {item["field"]: item for item in finding["categories"]}
    check("finds repeated status values", categories["status"]["values"][0] == {"label": "open", "count": 3})
    check("finds repeated team values", categories["team"]["values"][0] == {"label": "North", "count": 3})

    artifact = build(finding, {
        "title": "<Overview & safety>",
        "subtitle": "A <b>plain-text</b> subtitle",
        "summary": "A data-derived overview, never executable markup.",
        "takeaways": ["North owns most rows", "Check <script>alert(1)</script> is inert"],
    })
    low = artifact.lower()
    check("is a complete standalone document", artifact.startswith("<!doctype html>") and artifact.rstrip().endswith("</html>"))
    check("contains expected measured value", ">4<" in artifact and "records measured" in artifact)
    check("contains escaped source HTML", "&lt;img src=x onerror=alert(1)&gt;" in artifact)
    check("contains escaped narrative HTML", "&lt;overview &amp; safety&gt;" in low and "&lt;script&gt;alert(1)&lt;/script&gt;" in low)
    check("does not emit executable script tags", "<script" not in low)
    check("does not require external assets", "<link " not in low and "<img " not in low)
    print("\nGeneric artifact verifier passed.")


if __name__ == "__main__":
    main()
