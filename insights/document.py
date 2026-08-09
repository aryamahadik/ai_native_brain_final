"""Deterministic, self-contained document artifacts.

This module deliberately keeps source text and presentation separate.  A caller gives it
Markdown or plain extracted text; it returns a complete HTML document without asking a model to
retype the source into a tool argument.  Raw source HTML is never trusted, remote images are
replaced with an accessible label, and every output is bounded before it can reach the artifact
store.

The public API is intentionally small:

    build(text, filename="", title="", ...) -> str
    build_with_meta(text, filename="", title="", ...) -> (html, metadata)
    extract_title(text, filename="") -> str

The renderer has no network, asset, or JavaScript dependency beyond the tiny theme-toggle script
embedded in its own template.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from html import escape as _escape
from html import unescape as _unescape
from pathlib import PurePath
import math
import re
from typing import Any
from urllib.parse import urlsplit


# Keep comfortably below pages.html_artifacts.MAX_BYTES (2 MiB), leaving room for its framing and
# any future in-memory handling.  The direct renderer can safely inspect a much larger source
# window than a model prompt: the output cap remains authoritative and the pathological-line
# fallback below avoids expensive parser behavior on hostile/minified content.
MAX_OUTPUT_BYTES = 1_800_000
DEFAULT_MAX_SOURCE_CHARS = 1_200_000
MAX_TOC_ENTRIES = 90
# `markdown-it` is excellent for ordinary documents, but a minified / OCR-corrupted line full of
# punctuation can make its inline parser disproportionately expensive.  The attachment renderer
# sits behind the chat's bounded backend request, so one pathological line must use the linear,
# safe fallback rather than turn a deterministic render into an apparent model timeout.
MAX_MARKDOWN_LINE_CHARS = 32_000
# At most this many full Markdown render passes may be spent fitting an artifact under its byte
# ceiling.  The old binary search could parse a one-megabyte source ~20 times.  A proportional
# shrink reaches the same bounded result in one or two passes for normal expansion, while this
# cap keeps a hostile document from consuming the request budget.
MAX_FIT_RENDER_PASSES = 6
# Rendering escapes ``&``, ``<`` and ``>``; leave explicit room for the document shell, headings,
# and Markdown markup before the first parser pass.  This avoids starting with a known 3-5x
# expansion and discovering the problem only after an expensive full render.
INITIAL_RENDER_HEADROOM = 0.72

_H1_RE = re.compile(r"(?m)^[ \t]{0,3}#[ \t]+(.+?)[ \t]*#*[ \t]*$")
_ATX_RE = re.compile(r"^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")
_FENCE_RE = re.compile(r"^[ \t]*((?:\x60){3,}|~{3,})")
_UL_RE = re.compile(r"^[ \t]*[-+*][ \t]+(.+)$")
_OL_RE = re.compile(r"^[ \t]*\d+[.)][ \t]+(.+)$")
_HR_RE = re.compile(r"^[ \t]*((?:[-*_][ \t]*){3,})$")
_HTML_OPEN_RE = re.compile(r"<(?=(?:/?[A-Za-z][^>]*>|!DOCTYPE\b|!--|\?))", re.I)
_WS_RE = re.compile(r"\s+")


@dataclass(frozen=True)
class DocumentMeta:
    """Receipt for callers that want to explain what was rendered."""

    title: str
    source_chars: int
    rendered_source_chars: int
    source_total_chars: int | None
    source_truncated: bool
    output_bytes: int
    parser: str
    headings: int
    toc_entries: int


@dataclass(frozen=True)
class _Heading:
    level: int
    label: str
    anchor: str


def _text(value: Any) -> str:
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="replace")
    text = str(value if value is not None else "")
    # A NUL is neither useful prose nor legal in an HTML document.  Normalize line endings so
    # source-count receipts and deterministic output do not depend on the uploader's platform.
    return text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")


def _clean_label(value: Any, *, limit: int = 180) -> str:
    """Convert a Markdown-ish inline label into safe plain text for titles and the TOC."""
    text = _text(value)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"[\x60*_~]", "", text)
    text = re.sub(r"<[^>]*>", "", text)
    text = _WS_RE.sub(" ", _unescape(text)).strip()
    if len(text) > limit:
        return text[: max(1, limit - 1)].rstrip() + "…"
    return text


def _filename_title(filename: str) -> str:
    name = PurePath(str(filename or "")).name.strip()
    if not name:
        return ""
    if "." in name and not name.startswith("."):
        name = name.rsplit(".", 1)[0]
    name = re.sub(r"[_-]+", " ", name).strip()
    return _clean_label(name, limit=120)


def _first_plain_line(source: str) -> str:
    for line in source.splitlines():
        candidate = line.strip()
        if not candidate:
            continue
        candidate = re.sub(r"^[#>*\-\d.)\s]+", "", candidate)
        candidate = _clean_label(candidate, limit=110)
        if candidate:
            return candidate
    return ""


def extract_title(text: Any, *, filename: str = "", title: str = "") -> str:
    """Choose a stable title from an override, a first H1, filename, then plain text.

    It intentionally does not guess a creative title: a deterministic artifact must never claim
    more than its supplied document says.
    """
    supplied = _clean_label(title, limit=180)
    if supplied:
        return supplied
    source = _text(text)
    match = _H1_RE.search(source)
    if match:
        found = _clean_label(match.group(1), limit=180)
        if found:
            return found
    from_filename = _filename_title(filename)
    if from_filename:
        return from_filename
    return _first_plain_line(source) or "Untitled document"


def _slug(label: str, used: dict[str, int]) -> str:
    bits: list[str] = []
    last_dash = False
    for char in _clean_label(label, limit=240).lower():
        if char.isalnum():
            bits.append(char)
            last_dash = False
        elif not last_dash:
            bits.append("-")
            last_dash = True
    base = "".join(bits).strip("-")[:72] or "section"
    count = used.get(base, 0) + 1
    used[base] = count
    return base if count == 1 else f"{base}-{count}"


def _neutralize_raw_html(source: str) -> str:
    """Make raw source tags literal before a Markdown renderer ever sees them.

    MarkdownIt is configured with html=False too.  This small defense-in-depth transform also
    protects the fallback and makes literal source snippets visibly honest rather than executable.
    """
    return _HTML_OPEN_RE.sub("&lt;", source)


def _safe_href(value: str) -> bool:
    href = (value or "").strip()
    if not href or href.startswith(("#", "/")):
        return True
    try:
        scheme = urlsplit(href).scheme.lower()
    except ValueError:
        return False
    return scheme in {"http", "https", "mailto", "tel"}


def _inline_token_text(token: Any) -> str:
    parts: list[str] = []
    children = getattr(token, "children", None) or []
    for child in children:
        kind = getattr(child, "type", "")
        if kind in {"text", "code_inline", "image"}:
            parts.append(str(getattr(child, "content", "") or ""))
        elif kind in {"softbreak", "hardbreak"}:
            parts.append(" ")
    return _clean_label("".join(parts) or getattr(token, "content", ""), limit=240)


def _render_markdown(source: str) -> tuple[str, list[_Heading], str, str]:
    """Render with markdown-it-py when installed, otherwise use a deliberately safe fallback."""
    # Do this BEFORE importing/parsing MarkdownIt.  A document with a giant minified line is still
    # readable as escaped text, and the fallback preserves headings/lists/tables around it without
    # turning one malformed line into a multi-second (or multi-minute) parser job.
    if any(len(line) > MAX_MARKDOWN_LINE_CHARS for line in source.splitlines()):
        return _render_fallback(source)
    try:
        from markdown_it import MarkdownIt
    except ImportError:
        return _render_fallback(source)

    try:
        md = MarkdownIt("commonmark", {"html": False, "linkify": False, "typographer": False})
        # Tables and strikethrough are common in office/document exports.  Enable only these
        # deterministic extensions, not plugins that may fetch, evaluate, or rewrite content.
        md.enable(["table", "strikethrough"])
        tokens = md.parse(_neutralize_raw_html(source))
    except Exception:
        return _render_fallback(source)

    h1_title = ""
    h1_start: int | None = None
    for index, token in enumerate(tokens):
        if getattr(token, "type", "") != "heading_open" or getattr(token, "tag", "") != "h1":
            continue
        if index + 1 < len(tokens) and getattr(tokens[index + 1], "type", "") == "inline":
            h1_title = _inline_token_text(tokens[index + 1])
        h1_start = index
        break

    # The shell owns the only page H1.  Dropping the first source H1 avoids a duplicated visual
    # title while retaining all substantive sections and preserving a correct heading hierarchy.
    if h1_start is not None:
        close = h1_start + 1
        while close < len(tokens):
            if getattr(tokens[close], "type", "") == "heading_close":
                close += 1
                break
            close += 1
        del tokens[h1_start:close]

    headings: list[_Heading] = []
    used: dict[str, int] = {}
    for index, token in enumerate(tokens):
        if getattr(token, "type", "") == "heading_open":
            tag = str(getattr(token, "tag", ""))
            if len(tag) == 2 and tag.startswith("h") and tag[1].isdigit():
                level = int(tag[1])
                label = ""
                if index + 1 < len(tokens) and getattr(tokens[index + 1], "type", "") == "inline":
                    label = _inline_token_text(tokens[index + 1])
                anchor = _slug(label or f"section {len(headings) + 1}", used)
                token.attrSet("id", anchor)
                headings.append(_Heading(level=level, label=label or "Untitled section", anchor=anchor))

        # Images are remote assets in many extracted Markdown files.  This artifact must remain
        # self-contained, so expose useful alt text instead of shipping a broken network request.
        for child in getattr(token, "children", None) or []:
            kind = getattr(child, "type", "")
            if kind == "image":
                alt = _inline_token_text(child) or str(getattr(child, "content", "") or "image")
                child.type = "text"
                child.tag = ""
                child.nesting = 0
                child.attrs = {}
                child.markup = ""
                child.children = None
                child.content = f"[Image omitted: {_clean_label(alt, limit=160) or 'image'}]"
            elif kind == "link_open":
                href = str(child.attrGet("href") or "")
                if not _safe_href(href):
                    child.attrSet("href", "#")
                    child.attrSet("title", "Unsafe link removed")
                child.attrSet("rel", "noreferrer noopener")

    try:
        body = md.renderer.render(tokens, md.options, {})
    except Exception:
        return _render_fallback(source)
    return body, headings, h1_title, "markdown_it"


def _is_table_separator(line: str) -> bool:
    cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell or "") for cell in cells)


def _table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _fallback_inline(value: str) -> str:
    """Escape plain fallback text, with only inline code styled after escaping."""
    escaped = _escape(value, quote=False)
    return re.sub(r"\x60([^\x60]+)\x60", r"<code>\1</code>", escaped)


def _render_fallback(source: str) -> tuple[str, list[_Heading], str, str]:
    """A compact, safe Markdown-shaped renderer for environments without markdown-it-py."""
    lines = _neutralize_raw_html(source).splitlines()
    out: list[str] = []
    headings: list[_Heading] = []
    used: dict[str, int] = {}
    first_h1 = ""
    index = 0

    def starts_block(position: int) -> bool:
        if position >= len(lines):
            return True
        line = lines[position]
        return (not line.strip() or bool(_ATX_RE.match(line)) or bool(_FENCE_RE.match(line))
                or line.lstrip().startswith(">") or bool(_UL_RE.match(line))
                or bool(_OL_RE.match(line)) or bool(_HR_RE.match(line))
                or (position + 1 < len(lines) and "|" in line and _is_table_separator(lines[position + 1])))

    while index < len(lines):
        line = lines[index]
        if not line.strip():
            index += 1
            continue

        fence = _FENCE_RE.match(line)
        if fence:
            marker = fence.group(1)
            language = line[line.find(marker) + len(marker):].strip()
            index += 1
            code: list[str] = []
            while index < len(lines) and not lines[index].lstrip().startswith(marker):
                code.append(lines[index])
                index += 1
            if index < len(lines):
                index += 1
            lang = _escape(language[:48], quote=True)
            label = f' data-language="{lang}"' if lang else ""
            out.append(f"<pre{label}><code>{_escape(chr(10).join(code), quote=False)}</code></pre>")
            continue

        heading = _ATX_RE.match(line)
        if heading:
            level = len(heading.group(1))
            label = _clean_label(heading.group(2), limit=240) or "Untitled section"
            index += 1
            if level == 1 and not first_h1:
                first_h1 = label
                continue
            anchor = _slug(label, used)
            headings.append(_Heading(level=level, label=label, anchor=anchor))
            out.append(f'<h{level} id="{_escape(anchor, quote=True)}">{_fallback_inline(heading.group(2))}</h{level}>')
            continue

        if index + 1 < len(lines) and "|" in line and _is_table_separator(lines[index + 1]):
            headers = _table_cells(line)
            index += 2
            rows: list[list[str]] = []
            while index < len(lines) and "|" in lines[index] and lines[index].strip():
                rows.append(_table_cells(lines[index]))
                index += 1
            header_html = "".join(f"<th>{_fallback_inline(cell)}</th>" for cell in headers)
            body_rows = []
            for row in rows:
                padded = row + [""] * max(0, len(headers) - len(row))
                body_rows.append("<tr>" + "".join(
                    f"<td>{_fallback_inline(padded[col])}</td>" for col in range(len(headers))) + "</tr>")
            out.append("<table><thead><tr>" + header_html + "</tr></thead><tbody>"
                       + "".join(body_rows) + "</tbody></table>")
            continue

        if line.lstrip().startswith(">"):
            quote: list[str] = []
            while index < len(lines) and lines[index].lstrip().startswith(">"):
                body = lines[index].lstrip()[1:]
                quote.append(body[1:] if body.startswith(" ") else body)
                index += 1
            out.append("<blockquote><p>" + "<br>".join(_fallback_inline(item) for item in quote)
                       + "</p></blockquote>")
            continue

        unordered = _UL_RE.match(line)
        ordered = _OL_RE.match(line)
        if unordered or ordered:
            pattern = _UL_RE if unordered else _OL_RE
            tag = "ul" if unordered else "ol"
            items: list[str] = []
            while index < len(lines):
                match = pattern.match(lines[index])
                if not match:
                    break
                items.append(f"<li>{_fallback_inline(match.group(1))}</li>")
                index += 1
            out.append(f"<{tag}>" + "".join(items) + f"</{tag}>")
            continue

        if _HR_RE.match(line):
            out.append("<hr>")
            index += 1
            continue

        paragraph: list[str] = [line.strip()]
        index += 1
        while index < len(lines) and not starts_block(index):
            paragraph.append(lines[index].strip())
            index += 1
        out.append("<p>" + "<br>".join(_fallback_inline(item) for item in paragraph) + "</p>")

    body = "\n".join(out) or "<p class=\"empty\">No extracted text was available for this document.</p>"
    return body, headings, first_h1, "safe_fallback"


def _toc_html(headings: list[_Heading]) -> tuple[str, int]:
    selected = [heading for heading in headings if heading.level in (2, 3)][:MAX_TOC_ENTRIES]
    if not selected:
        return "", 0
    base_level = min(heading.level for heading in selected)
    items = []
    for heading in selected:
        indent = max(0, min(1, heading.level - base_level))
        items.append(
            f'<li class="toc-depth-{indent}"><a href="#{_escape(heading.anchor, quote=True)}">'
            f'{_escape(heading.label, quote=False)}</a></li>')
    more = ""
    if len(headings) > len(selected):
        more = '<p class="toc-more">More sections remain in the document.</p>'
    return ('<nav class="toc-panel" aria-label="Table of contents"><p class="toc-kicker">On this page</p>'
            '<ol class="toc-list">' + "".join(items) + "</ol>" + more + "</nav>"), len(selected)


def _truncation_notice(*, supplied_chars: int, shown_chars: int, source_total_chars: int | None,
                       upstream_truncated: bool) -> str:
    pieces: list[str] = []
    if shown_chars < supplied_chars:
        pieces.append(
            f"This artifact shows the first {shown_chars:,} of {supplied_chars:,} extracted "
            "characters so the self-contained HTML stays within its size limit.")
    if upstream_truncated:
        if source_total_chars and source_total_chars > supplied_chars:
            pieces.append(
                f"The upstream extractor supplied {supplied_chars:,} of {source_total_chars:,} "
                "known source characters.")
        else:
            pieces.append("The upstream extractor marked this text as truncated before rendering.")
    if not pieces:
        return ""
    return ('<aside class="truncation" role="note"><span class="notice-mark" aria-hidden="true">!</span>'
            "<p><strong>Source notice.</strong> " + _escape(" ".join(pieces), quote=False)
            + "</p></aside>")


def _page(title: str, filename: str, source_chars: int, body: str, toc: str, notice: str) -> str:
    word_count = len(re.findall(r"\b[\w'-]+\b", _text(body)))
    minutes = max(1, math.ceil(word_count / 220))
    file_label = _escape(PurePath(str(filename or "")).name, quote=False)
    source_label = f"{source_chars:,} source characters"
    metadata = " · ".join(part for part in (file_label, source_label, f"~{minutes} min read") if part)
    values = {
        "TITLE": _escape(title, quote=False),
        "TITLE_ATTR": _escape(title, quote=True),
        "META": metadata,
        "TOC": toc,
        "NOTICE": notice,
        "BODY": body,
    }
    output = _TEMPLATE
    for key, value in values.items():
        output = output.replace("{{" + key + "}}", value)
    return output.rstrip() + "\n"


def _render_candidate(source: str, *, filename: str, title: str, source_total_chars: int | None,
                      upstream_truncated: bool, supplied_chars: int) -> tuple[str, DocumentMeta]:
    body, headings, extracted_h1, parser = _render_markdown(source)
    chosen_title = (_clean_label(title, limit=180) or extracted_h1
                    or _filename_title(filename) or _first_plain_line(source) or "Untitled document")
    notice = _truncation_notice(
        supplied_chars=supplied_chars,
        shown_chars=len(source),
        source_total_chars=source_total_chars,
        upstream_truncated=upstream_truncated,
    )
    toc, toc_entries = _toc_html(headings)
    output = _page(chosen_title, filename, len(source), body, toc, notice)
    meta = DocumentMeta(
        title=chosen_title,
        source_chars=supplied_chars,
        rendered_source_chars=len(source),
        source_total_chars=source_total_chars,
        source_truncated=upstream_truncated or len(source) < supplied_chars,
        output_bytes=len(output.encode("utf-8")),
        parser=parser,
        headings=len(headings),
        toc_entries=toc_entries,
    )
    return output, meta


def _initial_render_chars(source: str, requested_chars: int, max_output_bytes: int) -> int:
    """Choose a cheap, conservative first-pass source window.

    The final size guard below remains authoritative.  This estimate simply avoids making the
    Markdown parser render a source that is *obviously* too large because every reserved HTML
    character will expand.  It is intentionally byte-aware for non-ASCII text too.
    """
    requested = max(0, min(len(source), int(requested_chars)))
    if not requested:
        return 0
    piece = source[:requested]
    literal_bytes = len(piece.encode("utf-8"))
    # HTML escaping changes & -> &amp; (four extra bytes), < -> &lt; and > -> &gt; (three each).
    # Markdown may add a little more structure, which is why the final cap below still decides.
    escaped_estimate = (
        literal_bytes
        + piece.count("&") * 4
        + piece.count("<") * 3
        + piece.count(">") * 3
    )
    usable = max(8_192, int(max_output_bytes * INITIAL_RENDER_HEADROOM))
    if escaped_estimate <= usable:
        return requested
    scaled = int(requested * usable / max(1, escaped_estimate))
    return max(1, min(requested, scaled))


def _next_fit_chars(current_chars: int, output_bytes: int, max_output_bytes: int) -> int:
    """Proportionally shrink a source prefix after an oversized render.

    Keeping a safety margin prevents an expensive series of near-identical retries when Markdown
    markup adds a little overhead.  The caller still verifies the resulting bytes exactly.
    """
    if current_chars <= 0:
        return 0
    ratio = max_output_bytes / max(1, output_bytes)
    proposed = int(current_chars * ratio * 0.90)
    if proposed >= current_chars:
        proposed = current_chars - max(1, current_chars // 8)
    return max(0, proposed)


def build_with_meta(text: Any, *, filename: str = "", title: str = "", source_truncated: bool = False,
                    source_total_chars: int | None = None, max_output_bytes: int = MAX_OUTPUT_BYTES,
                    max_source_chars: int = DEFAULT_MAX_SOURCE_CHARS) -> tuple[str, dict[str, Any]]:
    """Turn Markdown or plain extracted text into bounded, self-contained HTML plus a receipt.

    source_truncated reports an earlier extractor cap.  source_total_chars is optional provenance
    for an extractor that knows the original character count.  The renderer never pretends that a
    partial source is complete; any cap produces an in-document notice as well as metadata.
    """
    if max_output_bytes <= 0:
        raise ValueError("max_output_bytes must be positive")
    if max_source_chars < 0:
        raise ValueError("max_source_chars must not be negative")

    original = _text(text)
    supplied_chars = len(original)
    try:
        total_chars = int(source_total_chars) if source_total_chars is not None else None
    except (TypeError, ValueError):
        total_chars = None
    if total_chars is not None:
        total_chars = max(total_chars, supplied_chars)

    requested_chars = min(supplied_chars, max_source_chars)
    initial_chars = _initial_render_chars(original, requested_chars, max_output_bytes)
    candidate, meta = _render_candidate(
        original[:initial_chars],
        filename=filename,
        title=title,
        source_total_chars=total_chars,
        upstream_truncated=bool(source_truncated),
        supplied_chars=supplied_chars,
    )
    if meta.output_bytes <= max_output_bytes:
        return candidate, asdict(meta)

    # A proportional retry is dramatically cheaper than repeatedly parsing the whole source via
    # binary search.  It also keeps the contract honest: every candidate is a complete document
    # with a visible source notice when its prefix is reduced.  The strict retry cap means a bad
    # file can never monopolize the chat request; an empty-shell fallback below is preferable to a
    # frozen UI and lets the user retry with a smaller export.
    displayed = initial_chars
    for _attempt in range(MAX_FIT_RENDER_PASSES):
        displayed = _next_fit_chars(displayed, meta.output_bytes, max_output_bytes)
        if displayed <= 0:
            break
        candidate, meta = _render_candidate(
            original[:displayed],
            filename=filename,
            title=title,
            source_total_chars=total_chars,
            upstream_truncated=bool(source_truncated),
            supplied_chars=supplied_chars,
        )
        if meta.output_bytes <= max_output_bytes:
            return candidate, asdict(meta)

    # Even an empty body carries a visible source notice and the complete document shell.  This is
    # intentionally a real HTML result rather than an exception: storage and the preview can still
    # complete, and the page tells the reader why no source body was safe to include.
    empty_html, empty_meta = _render_candidate(
        "",
        filename=filename,
        title=title,
        source_total_chars=total_chars,
        upstream_truncated=bool(source_truncated),
        supplied_chars=supplied_chars,
    )
    if empty_meta.output_bytes > max_output_bytes:
        raise ValueError(
            f"max_output_bytes={max_output_bytes} is too small for the document artifact shell "
            f"({empty_meta.output_bytes} bytes required)")
    return empty_html, asdict(empty_meta)


def build(text: Any, *, filename: str = "", title: str = "", source_truncated: bool = False,
          source_total_chars: int | None = None, max_output_bytes: int = MAX_OUTPUT_BYTES,
          max_source_chars: int = DEFAULT_MAX_SOURCE_CHARS) -> str:
    """Return one polished HTML document.  See build_with_meta for the rendering receipt."""
    rendered, _meta = build_with_meta(
        text,
        filename=filename,
        title=title,
        source_truncated=source_truncated,
        source_total_chars=source_total_chars,
        max_output_bytes=max_output_bytes,
        max_source_chars=max_source_chars,
    )
    return rendered


_TEMPLATE = """<!doctype html>
<html lang="en" data-theme="auto">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>{{TITLE_ATTR}}</title>
<style>
:root{
  color-scheme:light;
  --canvas:#f4f6fb;--surface:rgba(255,255,255,.88);--surface-solid:#fff;
  --ink:#192033;--muted:#65708a;--faint:#8d97ad;--line:#dbe1ed;
  --accent:#5b54e8;--accent-soft:#ebeaff;--accent-ink:#3932b4;
  --code:#151b2c;--code-ink:#e8ecf6;--quote:#eff3ff;--warn:#fff6d9;
  --shadow:0 18px 46px rgba(42,54,85,.10);--radius:20px;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    color-scheme:dark;--canvas:#10131b;--surface:rgba(23,28,40,.90);--surface-solid:#171c28;
    --ink:#f3f5fb;--muted:#aeb8ce;--faint:#7e899f;--line:#2b3447;
    --accent:#aaa7ff;--accent-soft:#2a294f;--accent-ink:#ceccff;
    --code:#090c13;--code-ink:#e8ecf6;--quote:#1d2740;--warn:#372f19;
    --shadow:0 18px 46px rgba(0,0,0,.25);
  }
}
:root[data-theme="dark"]{
  color-scheme:dark;--canvas:#10131b;--surface:rgba(23,28,40,.90);--surface-solid:#171c28;
  --ink:#f3f5fb;--muted:#aeb8ce;--faint:#7e899f;--line:#2b3447;
  --accent:#aaa7ff;--accent-soft:#2a294f;--accent-ink:#ceccff;
  --code:#090c13;--code-ink:#e8ecf6;--quote:#1d2740;--warn:#372f19;
  --shadow:0 18px 46px rgba(0,0,0,.25);
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--canvas);color:var(--ink);font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent-ink);text-decoration-color:color-mix(in srgb,var(--accent) 38%,transparent);text-underline-offset:3px}
a:hover{color:var(--accent)}
.page{max-width:1260px;margin:0 auto;padding:28px 24px 72px}
.masthead{position:relative;overflow:hidden;background:var(--surface);border:1px solid var(--line);border-radius:28px;padding:30px 34px 28px;box-shadow:var(--shadow);backdrop-filter:blur(14px)}
.masthead::after{content:"";position:absolute;width:330px;height:330px;border-radius:50%;right:-130px;top:-210px;background:radial-gradient(circle,var(--accent-soft),transparent 68%);pointer-events:none}
.masthead-top{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
.eyebrow{display:inline-flex;align-items:center;gap:8px;color:var(--accent-ink);font-size:11px;font-weight:750;letter-spacing:.105em;text-transform:uppercase}
.eyebrow::before{content:"";width:8px;height:8px;border-radius:999px;background:var(--accent);box-shadow:0 0 0 4px var(--accent-soft)}
h1{max-width:960px;font-size:clamp(2rem,5vw,3.72rem);line-height:1.05;letter-spacing:-.046em;margin:15px 0 13px;font-weight:760}
.doc-meta{margin:0;color:var(--muted);font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.theme-button{flex:0 0 auto;border:1px solid var(--line);border-radius:999px;background:var(--surface-solid);color:var(--ink);font:inherit;font-size:12px;font-weight:650;padding:9px 13px;cursor:pointer;box-shadow:0 4px 12px rgba(30,38,63,.06)}
.theme-button:hover{border-color:var(--accent);color:var(--accent-ink)}
.truncation{position:relative;display:flex;gap:11px;align-items:flex-start;margin:22px 0 0;padding:13px 15px;border:1px solid color-mix(in srgb,#d49f17 36%,var(--line));border-radius:13px;background:var(--warn);color:var(--ink);font-size:13px;line-height:1.55}
.truncation p{margin:0}.notice-mark{display:grid;place-items:center;flex:0 0 19px;width:19px;height:19px;border-radius:50%;background:#c68d12;color:#fff;font-size:12px;font-weight:800;line-height:1}
.layout{display:grid;grid-template-columns:minmax(190px,248px) minmax(0,1fr);gap:28px;align-items:start;margin-top:28px}
.toc-panel{position:sticky;top:20px;background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:18px 16px;box-shadow:0 10px 28px rgba(42,54,85,.055)}
.toc-kicker{margin:0 0 11px;color:var(--faint);font-size:10.5px;letter-spacing:.11em;text-transform:uppercase;font-weight:750}
.toc-list{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.toc-list li{line-height:1.3}.toc-list a{display:block;padding:6px 7px;border-radius:7px;color:var(--muted);font-size:12.5px;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.toc-list a:hover{background:var(--accent-soft);color:var(--accent-ink)}
.toc-depth-1 a{padding-left:18px;font-size:12px}
.toc-more{margin:11px 7px 0;color:var(--faint);font-size:11.5px;line-height:1.4}
.article{min-width:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:clamp(24px,4.5vw,58px);box-shadow:var(--shadow)}
.article > :first-child{margin-top:0}
.article h1,.article h2,.article h3,.article h4,.article h5,.article h6{scroll-margin-top:28px;color:var(--ink);letter-spacing:-.026em}
.article h1{font-size:2rem;margin:2.1em 0 .7em}.article h2{font-size:1.62rem;margin:2.2em 0 .72em;padding-top:.12em}
.article h3{font-size:1.22rem;margin:1.85em 0 .62em}.article h4{font-size:1.03rem;margin:1.55em 0 .52em}.article h5,.article h6{font-size:.93rem;margin:1.4em 0 .5em}
.article p,.article li{font-family:ui-serif,Georgia,Cambria,"Times New Roman",serif;font-size:1.08rem;line-height:1.78;color:var(--ink)}
.article p{margin:0 0 1.05em}.article ul,.article ol{margin:.55em 0 1.2em;padding-left:1.35em}.article li{padding-left:.25em;margin:.33em 0}.article li::marker{color:var(--accent);font-family:ui-sans-serif,sans-serif;font-weight:750}
.article strong{font-weight:730}.article em{color:var(--muted)}
.article hr{height:1px;border:0;background:var(--line);margin:2.2em 0}
.article blockquote{margin:1.6em 0;padding:1.15em 1.3em;border:1px solid color-mix(in srgb,var(--accent) 20%,var(--line));border-left:4px solid var(--accent);border-radius:0 14px 14px 0;background:var(--quote)}
.article blockquote p{margin:0;color:var(--ink)}
.article pre{position:relative;overflow:auto;margin:1.5em 0;padding:20px 22px;border-radius:14px;background:var(--code);color:var(--code-ink);box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
.article pre::before{content:attr(data-language);display:block;min-height:0;margin:0 0 10px;color:#9ba9c4;font:600 10px/1 ui-sans-serif,sans-serif;letter-spacing:.09em;text-transform:uppercase}
.article code{padding:.13em .37em;border-radius:5px;background:var(--accent-soft);color:var(--accent-ink);font:500 .86em/1.4 ui-monospace,SFMono-Regular,Consolas,monospace}
.article pre code{padding:0;background:transparent;color:inherit;font-size:.84rem;line-height:1.64;white-space:pre}
.article table{display:block;max-width:100%;overflow-x:auto;margin:1.55em 0;border:1px solid var(--line);border-radius:13px;border-spacing:0;border-collapse:separate;background:var(--surface-solid);font-size:.89rem}
.article th,.article td{padding:11px 13px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;white-space:normal}
.article th{position:sticky;top:0;background:var(--accent-soft);color:var(--accent-ink);font:700 11px/1.35 ui-sans-serif,sans-serif;letter-spacing:.055em;text-transform:uppercase}
.article td{color:var(--ink);font:400 .91rem/1.5 ui-sans-serif,sans-serif}.article tr:last-child td{border-bottom:0}
.empty{color:var(--muted)!important;font-family:ui-sans-serif,sans-serif!important}
.footer{margin-top:22px;color:var(--faint);font-size:11.5px;text-align:center}
@media (max-width:820px){.page{padding:14px 12px 42px}.masthead{border-radius:20px;padding:25px 22px}.masthead-top{gap:12px}.theme-button{padding:8px 10px}.layout{display:block;margin-top:15px}.toc-panel{position:relative;top:auto;margin:0 0 15px}.toc-list{grid-template-columns:1fr 1fr;column-gap:4px}.article{border-radius:18px;padding:25px 22px}.article p,.article li{font-size:1.02rem}.article h2{font-size:1.45rem}}
@media (max-width:500px){h1{font-size:2.15rem}.masthead-top{display:block}.theme-button{margin-top:17px}.toc-list{grid-template-columns:1fr}.truncation{font-size:12.5px}.article{padding:22px 18px}.article table{font-size:.82rem}.article th,.article td{padding:9px 10px}}
</style>
</head>
<body>
<main class="page">
  <header class="masthead">
    <div class="masthead-top">
      <div>
        <div class="eyebrow">Document artifact</div>
        <h1 id="top">{{TITLE}}</h1>
        <p class="doc-meta">{{META}}</p>
      </div>
      <button class="theme-button" id="theme-toggle" type="button" aria-label="Switch color theme">Switch theme</button>
    </div>
    {{NOTICE}}
  </header>
  <div class="layout">
    {{TOC}}
    <article class="article">{{BODY}}</article>
  </div>
  <p class="footer">Rendered deterministically from supplied extracted text. No external assets were loaded.</p>
</main>
<script>
(function(){
  var root=document.documentElement;
  var button=document.getElementById("theme-toggle");
  if(!button){return;}
  button.addEventListener("click",function(){
    var current=root.getAttribute("data-theme");
    var dark=current==="dark"||(current==="auto"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.setAttribute("data-theme",dark?"light":"dark");
  });
}());
</script>
</body>
</html>
"""
