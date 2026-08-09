"""Focused regression checks for insights.document.

Run:
    python3 -m tools.verify_document_artifact
    python3 -m tools.verify_document_artifact /path/to/document.md
"""
from __future__ import annotations

from pathlib import Path
import sys

from insights import document


def _article(html: str) -> str:
    start = html.index("<article")
    end = html.index("</article>", start) + len("</article>")
    return html[start:end]


def _check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> None:
    sample = """# A thoughtful document

## Evidence table

| Signal | Count |
| --- | ---: |
| Support | 12 |
| Quality | 7 |

> This is a quoted source note with <b>untrusted HTML</b>.

### Implementation

~~~python
print("<untrusted>")
~~~

![Architecture sketch](https://example.invalid/image.png)
[Unsafe](javascript:alert(1))
<script>alert(1)</script>
"""
    html, meta = document.build_with_meta(sample, filename="thoughtful-document.md")
    body = _article(html)
    _check(meta["title"] == "A thoughtful document", "H1 title extraction failed")
    _check(html.rstrip().endswith("</html>"), "output is not a complete document")
    _check(meta["output_bytes"] == len(html.encode("utf-8")), "byte receipt is inaccurate")
    _check('href="#evidence-table"' in html, "TOC heading anchor is missing")
    _check("<table>" in body and "<blockquote>" in body and "<pre" in body, "Markdown blocks were not rendered")
    _check("&lt;script&gt;alert(1)&lt;/script&gt;" in body, "raw source HTML was not escaped")
    _check('href="javascript:' not in html.lower(), "unsafe link protocol escaped into href")
    _check("<img " not in body, "remote image was retained instead of made self-contained")
    _check("[Image omitted: Architecture sketch]" in body, "image replacement is missing")

    oversized = "# Long source\n\n" + ("<&> a long source token " * 70_000)
    bounded, bounded_meta = document.build_with_meta(
        oversized,
        filename="large.md",
        max_output_bytes=125_000,
    )
    _check(len(bounded.encode("utf-8")) <= 125_000, "output-size guard was not enforced")
    _check(bounded_meta["source_truncated"], "size-capped source was not marked truncated")
    _check("Source notice." in bounded, "size-capped source has no explicit in-document notice")

    # A one-line/minified Markdown payload with dense HTML-reserved punctuation used to send the
    # Markdown parser through repeated full-document binary-search retries.  It looked exactly like
    # a frozen HTML generation turn even though no model was involved.  It must choose the linear
    # safe fallback, remain a complete artifact, and preserve the hard storage byte contract.
    dense = "# Dense source\n\n" + ("&<>" * 400_000)
    dense_html, dense_meta = document.build_with_meta(
        dense,
        filename="dense.md",
        max_source_chars=1_000_000,
    )
    _check(dense_meta["parser"] == "safe_fallback", "dense long line bypasses the expensive Markdown parser")
    _check(dense_meta["source_truncated"], "dense long line is visibly source-capped")
    _check(dense_html.rstrip().endswith("</html>"), "dense long line still produces complete HTML")
    _check(len(dense_html.encode("utf-8")) <= document.MAX_OUTPUT_BYTES,
           "dense long line still respects the artifact byte cap")

    # Ordinary long documents should use the available artifact budget rather than stop at the
    # old 240k source window.  This is intentionally below the output ceiling: it proves that a
    # larger source is preserved when it fits, while the dense case above proves the hard cap.
    spacious = ("## Retained section\n\nA readable paragraph with normal Markdown content.\n\n" * 6_000)
    spacious_html, spacious_meta = document.build_with_meta(spacious, filename="spacious.md")
    _check(spacious_meta["rendered_source_chars"] == len(spacious),
           "ordinary long document is not stopped at the legacy 240k source cap")
    _check(not spacious_meta["source_truncated"],
           "ordinary long document stays complete when its artifact fits")
    _check(len(spacious_html.encode("utf-8")) <= document.MAX_OUTPUT_BYTES,
           "ordinary long document still respects the artifact byte cap")

    source = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
        "/Users/aryamahadik/Downloads/reviewinsightsONEFILE.md"
    )
    if source.is_file():
        original = source.read_text(encoding="utf-8", errors="replace")
        rendered, receipt = document.build_with_meta(original, filename=source.name)
        _check(receipt["source_chars"] == len(original), "real document source count changed")
        _check(not receipt["source_truncated"], "real document should fit default source guard")
        _check(rendered.rstrip().endswith("</html>"), "real document output is incomplete")
        print(
            f"real document: {receipt['title']!r}; {receipt['headings']} headings; "
            f"{receipt['toc_entries']} TOC entries; {receipt['output_bytes']:,} bytes"
        )
    else:
        print(f"real document skipped: {source}")

    print("verify_document_artifact: PASS")


if __name__ == "__main__":
    main()
