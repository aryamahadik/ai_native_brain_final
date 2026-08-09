"""Focused checks for the source-driven architecture-diagram artifact renderer."""
from __future__ import annotations

from pathlib import Path

from insights import diagram


def check(label: str, ok: bool) -> None:
    if not ok:
        raise AssertionError(label)
    print(f"PASS  {label}")


def main() -> None:
    source = """# Vernais KG master plan

## A9 · Data ingestion

- Connect the 18 SaaS integrations and normalize incoming records.

## A1 · Deduplicate signals

Keep one trustworthy source record per event.

## A2 · Embed and route

Route structured and narrative records through the write path.

## Knowledge graph & receipts

Store resolved entities, relations and evidence receipts in ArcadeDB.

## B1 · Scope the investigation

Identify anchors and relevant topics for a PM question.

## B4 · Recall and jury

Retrieve evidence, score it, and apply the Node Jury.

## B7 · Cited answer

Synthesize the final answer with evidence links.
"""
    html, meta = diagram.build_with_meta(source, filename="MASTER-PLAN-v8.md")
    check("complete HTML document", html.startswith("<!doctype html>") and html.rstrip().endswith("</html>"))
    check("title comes from source", "Vernais KG master plan" in html and meta["title"] == "Vernais KG master plan")
    check("write path becomes mapped layer", "Write path" in html and "A1 · Deduplicate signals" in html)
    check("read path becomes mapped layer", "Read &amp; investigation" in html and "B4 · Recall and jury" in html)
    hostile = diagram.build("# <script>alert(1)</script>\n\n## A1 · Safe")
    check("source labels cannot inject executable markup", "<script" not in hostile.lower())
    check("bounded artifact", meta["output_bytes"] < diagram.MAX_OUTPUT_BYTES and meta["nodes"] >= 6)

    # The reported failing attachment is available in local development. Keep this optional so the
    # regression test remains portable, but when it exists prove we prefer the named architecture
    # stages over the document's long editorial pass log.
    master = Path("/Users/aryamahadik/Downloads/MASTER-PLAN-v8.md")
    if master.is_file():
        actual, actual_meta = diagram.build_with_meta(master.read_text(errors="replace"), filename=master.name)
        for lane in ("Sources &amp; ingestion", "Write path", "Knowledge graph &amp; trust", "Read &amp; investigation", "Answers &amp; actions"):
            check(f"actual master plan includes {lane}", lane in actual)
        check("actual master plan includes A1–A9 write architecture", "A1 · Provenance" in actual and "A9 · Multi-format ingestion" in actual)
        check("actual master plan includes B1–B8 read architecture", "B1 · Question" in actual and "B8 · Evaluation" in actual)
        actual_groups = dict(diagram._group(diagram._extract_nodes(master.read_text(errors="replace"))))
        check("actual master plan does not duplicate later references to A9/B1", len(actual_groups["Sources & ingestion"]) == 1 and len(actual_groups["Read & investigation"]) == 7)
        check("actual master plan remains bounded", actual_meta["nodes"] <= diagram.MAX_NODES and actual_meta["output_bytes"] < diagram.MAX_OUTPUT_BYTES)
    else:
        print("SKIP  MASTER-PLAN-v8.md fixture is unavailable")
    print("\nArchitecture diagram verifier passed.")


if __name__ == "__main__":
    main()
