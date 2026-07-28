"""brain/textstyle.py — house style for AI-written prose.

WHY THIS IS CODE AND NOT JUST A PROMPT RULE
-------------------------------------------
Models reach for the em dash constantly, and asking them not to is exactly the shape of instruction
that does not stick: this project already measured it (CLAUDE.md §0ba — banned instructions are
endorsed 77-100% of the time under negation, which is why the reasoner prompt was rewritten with
zero negative rules). A style rule in the prompt raises the odds; it does not settle the question.
So the prompt asks positively for commas and colons, and this settles it on the way out.

WHAT IT TOUCHES
---------------
Only a dash used as PUNCTUATION between words: `--`, an em dash, or an en dash. Everything else is
left exactly as written, because the ways this could corrupt real output are all real:

  · CODE. Anything inside a ``` fence or `inline code` is untouched — `--flag`, `a--`, SQL
    comments and CSS custom properties all live there and all mean something.
  · NUMBER RANGES. "2024-2026" and "10-20%" use a hyphen, not a dash, and are not punctuation.
    An EN dash between digits ("10–20") is a range too, so it is preserved.
  · NEGATIVE NUMBERS, flags and identifiers outside code — `--verbose`, `x--`, `--token` — have no
    space before the dash or no space after, so the punctuation pattern never matches them.

The replacement is a comma when the dash is joining clauses, which is what an em dash is standing
in for nine times out of ten, and it reads naturally without rewriting the sentence.
"""
from __future__ import annotations

import re

# A dash acting as PUNCTUATION: surrounded by spaces (" — ", " -- ") or tight between two word
# characters ("word—word"). Both are the "aside" dash a model reaches for.
_SPACED = re.compile(r"\s+(?:--|[—–])\s+")
_TIGHT_EM = re.compile(r"(?<=[^\W\d_])—(?=[^\W\d_])")          # word—word, letters only
_TIGHT_DD = re.compile(r"(?<=[^\W\d_])--(?=[^\W\d_])")              # word--word, letters only
# Code that must not be rewritten: fenced blocks first (they can contain backticks), then inline.
_CODE = re.compile(r"```.*?```|~~~.*?~~~|`[^`\n]*`", re.S)


def _clean(seg: str) -> str:
    seg = _SPACED.sub(", ", seg)
    seg = _TIGHT_EM.sub(", ", seg)
    seg = _TIGHT_DD.sub(", ", seg)
    return seg


def strip_dashes(text):
    """Return `text` with punctuation dashes replaced by commas. Code spans are preserved verbatim.

    Never raises and never returns None for a string input — this sits on output paths where a
    formatting nicety must not be able to lose an answer.
    """
    if not text or not isinstance(text, str):
        return text
    try:
        out, last = [], 0
        for m in _CODE.finditer(text):
            out.append(_clean(text[last:m.start()]))
            out.append(m.group(0))                 # code, verbatim
            last = m.end()
        out.append(_clean(text[last:]))
        return "".join(out)
    except Exception:                                                 # noqa: BLE001
        return text


# The positive form of the same rule, for prompts. Positive because a "never use X" line is the
# instruction shape models comply with least; naming what TO use is what actually lands.
STYLE_RULE = (
    "PUNCTUATION: join clauses with commas, colons or separate sentences. "
    "Write \"the deploy landed at 14:02, errors spiked minutes later\", not a dash-joined aside."
)
