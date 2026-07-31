"""AI PAGE AUTHORING — extended markdown → validated page blocks.

WHY MARKDOWN AND NOT A JSON BLOCK SCHEMA. The block array is a typed document with several
id-graphs in it, and `pages/store.py::_clean_block` fails SILENTLY in the worst possible way: an
unrecognised `type` is coerced to `"paragraph"` and the else-branch then keeps only `text`, so a
model that writes `"heading1"` instead of `"heading_1"`, or `"todo"` instead of `"to_do"`, ships a
page of empty paragraphs with no error anywhere. A `database` whose `rows[].cells` are keyed by
column NAME instead of column ID loses every cell the same way (`_clean_block` :206-208). Asking a
model for JSON blocks means every one of those is one token away at all times.

Markdown removes the whole class: there is no type string for the model to misspell, because the
type is derived from syntax by code. `initiatives.files.markdown_to_blocks` already does exactly
this and is production-tested by the page-upload route and the meeting-transcript writer — so this
module DELEGATES to it and only adds what it does not cover, rather than forking a second parser
that would drift.

WHAT THE MODEL MAY AUTHOR — every block type whose content is a pure function of the text:

    paragraph · heading_1..3 · bulleted_list_item · numbered_list_item · to_do · toggle
    quote · callout · code · divider · table

WHAT IT MAY NOT, and why it is not a limitation we could lift by trying harder. Each of these is
defined by a reference to something that must ALREADY EXIST, and a model inventing one produces a
broken block that passes validation:

    spreadsheet     needs a real `page_sheets` row — and a block with `sheet_id: ""` MINTS one on
                    render (SheetBlock.js), so a hallucinated draft would write to the database
    storage_file    needs a real Storage item id
    subpage         needs a real `pg_…` id — a wrong one is a dead navigation target
    embed /
    initiative_view needs a real `ref_id`; `embed.meta` is an unvalidated passthrough
    image /
    bookmark        need a real URL — a hallucinated one is a hotlink, and bookmark unfurls on paint
    database        generatable in principle, but its prop-id/option-id/cell-id graph is the
                    easiest thing in the schema to corrupt; `pages/ai_table.py` exists precisely
                    because that needs the model to speak NAMES while code mints the IDS
    equation        `katex.min.css` is imported nowhere in this app — it renders wrong today
    table_of_contents / columns / synced
                    derived from the whole array, or dead types with no renderer at all

INLINE FORMATTING is markdown markers left IN the text (`**bold**`, `*italic*`, `` `code` ``,
`[label](url)`) — that is the editor's own native in-block format (see `inlineText.js`), so it
round-trips and renders without any conversion here.
"""

from __future__ import annotations

import re

from initiatives.files import markdown_to_blocks

# The AUTHORING GUIDE handed to the model. Kept next to the parser it describes so the two can
# never drift — a prompt that documents syntax the parser does not implement is the same silent
# failure this module exists to prevent.
PAGE_MARKDOWN_GUIDE = """\
Write the page as MARKDOWN. Structure comes from syntax — never write block types or JSON.

  # Heading            (also ## and ###; deeper levels collapse to ###)
  Plain paragraph text. A blank line starts a new paragraph.
  - bullet             (indent two spaces per level to nest)
  1. numbered item
  - [ ] open task      - [x] done task
  > a quote
  > [!NOTE] a callout  (also TIP, WARNING, IMPORTANT, SUCCESS, QUESTION)
  > [!TOGGLE] Summary  (a collapsible section; indent the lines under it)
  ```python            (a fenced code block; the language is optional)
  ---                  (a divider)
  | Col A | Col B |    (a table — a header row, then |---|---|, then rows)

Inline: **bold**, *italic*, `code`, [label](url).

Use real structure — headings, lists and tables — rather than one long paragraph. Do not invent
images, links to files, embedded databases, spreadsheets or references to other pages: anything
that points at something outside the page cannot be created this way.
"""

# `- [ ] task` / `* [x] task`. Must be tested BEFORE the plain-bullet rule, which also matches it.
_TODO = re.compile(r"^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$")
# GitHub alert syntax, which models already produce unprompted. Tested before the quote rule.
_CALLOUT = re.compile(r"^(\s*)>\s*\[!([A-Za-z]+)\]\s*(.*)$")
_BULLET = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_NUMBERED = re.compile(r"^(\s*)\d+[.)]\s+(.*)$")
_FENCE = re.compile(r"^\s*```")

# Callout kind → the icon stored on the block. `_clean_block` defaults to 💡, so an unknown kind
# is harmless; this only makes the common ones read correctly.
_CALLOUT_ICONS = {
    "note": "📝", "info": "💡", "tip": "💡", "hint": "💡",
    "warning": "⚠️", "caution": "⚠️", "danger": "🚨", "error": "🚨",
    "important": "❗", "success": "✅", "done": "✅", "check": "✅",
    "question": "❓", "quote": "💬", "bug": "🐞", "example": "🧪",
}

_INDENT_UNIT = 2      # spaces per nesting level, matching the guide
_MAX_DEPTH = 8        # `_clean_block` clamps to this
_MAX_BLOCKS = 4000    # same ceiling markdown_to_blocks enforces


def _depth(indent: str) -> int:
    """Leading whitespace → list nesting depth. A tab counts as one level."""
    n = indent.replace("\t", " " * _INDENT_UNIT)
    return max(0, min(_MAX_DEPTH, len(n) // _INDENT_UNIT))


def to_page_blocks(md: str, *, max_blocks: int = _MAX_BLOCKS) -> list[dict]:
    """Extended markdown → a block list ready for `pages.store.save_blocks`.

    Runs a line-level pre-pass for the constructs `markdown_to_blocks` does not know (task items,
    callouts, toggles, and list NESTING, which it flattens), and hands every other run of lines to
    it unchanged so paragraphs, headings, tables, code fences and dividers keep their tested
    behaviour. The buffer is flushed at every special line, so removing one can never fuse the
    paragraphs on either side of it.
    """
    out: list[dict] = []
    buf: list[str] = []
    in_fence = False

    def flush() -> None:
        """Hand the buffered run to the production parser."""
        nonlocal buf
        if buf and any(s.strip() for s in buf):
            out.extend(markdown_to_blocks("\n".join(buf)))
        buf = []

    for raw in str(md or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        # A fenced block is opaque: `- [ ]` inside code is code, not a task. Track the fence here
        # and buffer the whole thing so `markdown_to_blocks` owns it end to end.
        if _FENCE.match(raw):
            in_fence = not in_fence
            buf.append(raw)
            continue
        if in_fence:
            buf.append(raw)
            continue

        m = _TODO.match(raw)
        if m:
            flush()
            b = {"type": "to_do", "text": m.group(3).strip()[:8000],
                 "checked": m.group(2).lower() == "x"}
            d = _depth(m.group(1))
            if d:
                b["depth"] = d
            out.append(b)
            continue

        m = _CALLOUT.match(raw)
        if m:
            flush()
            kind = m.group(2).lower()
            text = m.group(3).strip()
            if kind == "toggle":
                out.append({"type": "toggle", "text": text[:8000], "collapsed": False})
            else:
                out.append({"type": "callout", "text": text[:8000],
                            "icon": _CALLOUT_ICONS.get(kind, "💡")})
            continue

        # Plain list items are re-handled here ONLY to carry depth — `markdown_to_blocks` matches
        # them with `^\s*` and drops the indentation, so nesting would be lost silently.
        m = _BULLET.match(raw)
        if m and _depth(m.group(1)) > 0:
            flush()
            out.append({"type": "bulleted_list_item", "text": m.group(2).strip()[:8000],
                        "depth": _depth(m.group(1))})
            continue
        m = _NUMBERED.match(raw)
        if m and _depth(m.group(1)) > 0:
            flush()
            out.append({"type": "numbered_list_item", "text": m.group(2).strip()[:8000],
                        "depth": _depth(m.group(1))})
            continue

        buf.append(raw)

        if len(out) >= max_blocks:
            break

    flush()
    if not out:
        out = [{"type": "paragraph", "text": ""}]
    return out[:max_blocks]


# Types this module can produce. Asserted by the tests against `pages.store.BLOCK_TYPES` so a
# rename over there fails loudly here instead of silently coercing to `paragraph`.
AUTHORABLE_TYPES = (
    "paragraph", "heading_1", "heading_2", "heading_3",
    "bulleted_list_item", "numbered_list_item", "to_do", "toggle",
    "quote", "callout", "code", "divider", "table",
)
