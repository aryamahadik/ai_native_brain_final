"""P7c — DETERMINISTIC EXTRACTION BEYOND JSON-LD: microdata, RDFa Lite, and DOM induction.

WHY THIS EXISTS, MEASURED. P2's structured-first path reads schema.org JSON-LD and a hydration
payload, and it routes exactly **2 of the corpus's 10 static HTML fixtures** away from the model
(`jsonld` → 12 items, `nextdata` → 10 items, 0 model calls each). The other eight are ordinary
markup that is nonetheless **perfectly regular** — `<li class="review-item">` repeated ten times,
each holding an author, a star rating, a `<time>`, a title and a body, in the same relative
positions. A model call is both the cost and the ONLY nondeterminism in the extraction step, so
every page moved to a deterministic reader is cheaper AND reproducible.

THREE READERS, IN DESCENDING AUTHORITY. The ordering is not a preference, it is what each format
IS:

  1. **JSON-LD**            (P2, `ai_web_scraper.structured_items`) — a PUBLISHED CONTRACT: the
                            publisher stating, in a machine-readable block, what these objects mean.
  2. **Microdata**          (here) — the same schema.org vocabulary in the serialisation JSON-LD
                            replaced. Still the publisher DECLARING meaning, just in attributes.
  3. **RDFa Lite**          (here) — same again, different attribute names.
  4. **Hydration payload**  (P2) — an INFERENCE about a framework's internal shape. Below the
                            declared formats, above the DOM.
  5. **DOM induction**      (here) — an INFERENCE about markup we do not control. LAST RESORT,
                            behind a confidence floor. Where it is not confident it declines, and
                            the page falls through to the model: **a wrong deterministic answer is
                            worse than a paid correct one**, and this reader is the only one here
                            that can be confidently wrong.

WHAT THIS MODULE DOES NOT DO, DELIBERATELY.

  · **It does not enforce the C1 contract.** `ai_web_scraper` owns that, at the same boundary
    `structured_items` already uses (`_sanitize_item` + `_has_usable_text`). A second notion of
    "usable text" living here would drift from the first one, and the drift would be invisible:
    both halves would keep passing while they stopped agreeing. What this module guarantees is
    narrower and purely structural — it only ever assigns `text` from joined `get_text()` output
    and **skips the item outright when that is empty**, so it does not manufacture work for the
    C1 gate. `text` is a `str` by construction, never a dict, never None.
  · **It does not judge relevance.** `scope_keywords`/`scope_exclusions` mean the caller wants
    items filtered by MEANING, and no deterministic reader can do that. The caller defers.
  · **It imports nothing from `ai_web_scraper`.** That module calls `sys.exit(1)` at import when
    `selenium_driverless` is absent, so importing it here would make this module unimportable in
    exactly the place it most needs to be executed — a gate. stdlib + BeautifulSoup only.

Every item returned still goes through `ai_web_scraper._sanitize_item` at the call site. This is
untrusted page content either way, and a deterministic reader is not a trusted one.
"""
from __future__ import annotations

import os
import re
import unicodedata
from collections import Counter, defaultdict

# ── knobs ────────────────────────────────────────────────────────────────────────────────────────
_ON = lambda k, d="1": os.getenv(k, d) not in ("0", "", "false", "False")   # noqa: E731

SCRAPER_MICRODATA = _ON("SCRAPER_MICRODATA")
SCRAPER_RDFA = _ON("SCRAPER_RDFA")
SCRAPER_INDUCTION = _ON("SCRAPER_INDUCTION")

# Induction's confidence floor, expressed as four separate REQUIREMENTS rather than one weighted
# score, because every one of them traces to a specific thing in the fixture corpus that a naive
# "biggest repeating sibling group" reader claims and must not:
#   R1 count      — 4 `<meta>` tags in <head> are a repeating group.
#   R3 signature  — 6 unclassed `<p>` of consent-gate prose are a repeating group (consent_wall),
#                   and 4 unclassed `<a>` of site navigation are too (xhr_list, which declares
#                   `data-expect-items="0"`). A real list item carries a shared class or data-key;
#                   a run of bare prose or nav links does not.
#   R4 structure  — those same consent paragraphs are LEAF text. A real item nests an author, a
#                   date, a title and a body, so it has descendant elements.
#   R5 text       — a group of empty spacer divs is a repeating group with a signature.
SCRAPER_INDUCTION_MIN_ITEMS = int(os.getenv("SCRAPER_INDUCTION_MIN_ITEMS", "4"))
SCRAPER_INDUCTION_MIN_TEXT = int(os.getenv("SCRAPER_INDUCTION_MIN_TEXT", "40"))
# The floor on ONE SLOT, as opposed to the floor on a whole item above. See `_assign_roles`.
SCRAPER_INDUCTION_MIN_SLOT_TEXT = int(os.getenv("SCRAPER_INDUCTION_MIN_SLOT_TEXT", "16"))
SCRAPER_INDUCTION_MIN_CHILDREN = int(os.getenv("SCRAPER_INDUCTION_MIN_CHILDREN", "2"))
# A field is a relative path that resolves on at least this share of the group's items. Below it
# the "group" is a coincidence of tag+class rather than a list of the same thing.
SCRAPER_INDUCTION_FIELD_SHARE = float(os.getenv("SCRAPER_INDUCTION_FIELD_SHARE", "0.6"))
SCRAPER_INDUCTION_MIN_REGULARITY = float(os.getenv("SCRAPER_INDUCTION_MIN_REGULARITY", "0.5"))
# N5 — how many NAMED field slots one item may carry. Deliberately the caller's own effective cap
# (`_sanitize_item` keeps `SCRAPER_SCHEMA_MAX_FIELDS * 2` keys), so this reader can never hand over
# a payload the caller silently trims: a field dropped after the reader claimed it is exactly the
# silent-partial shape the rest of this module refuses.
SCRAPER_INDUCTION_MAX_FIELDS = int(os.getenv("SCRAPER_INDUCTION_MAX_FIELDS", "24"))
# Bound the walk. An exhausted infinite feed (P7) can carry thousands of items, and this runs on
# the page's critical path.
SCRAPER_INDUCTION_MAX_ELEMENTS = int(os.getenv("SCRAPER_INDUCTION_MAX_ELEMENTS", "60000"))
SCRAPER_INDUCTION_MAX_ITEMS = int(os.getenv("SCRAPER_INDUCTION_MAX_ITEMS", "2000"))
# ⚠️ THE CALLER'S OWN CAP, AND WHY THIS MODULE HAS TO KNOW ABOUT IT.
# `ai_web_scraper.deterministic_extract` ends both of its branches with `return
# out[:SCRAPER_MAX_ITEMS_PER_PAGE], reader` — it SLICES. So a list longer than that cap is handed
# back as a COMPLETE read: `page_type=structured_data`, no flag, nothing downstream able to tell.
# That is precisely the defect this module refuses to commit one layer down (a list past
# `SCRAPER_INDUCTION_MAX_ITEMS` DECLINES rather than returning its first N), reintroduced above it.
# MEASURED on real markup: iana.org's root zone database is 1595 TLD delegations and arrives as
# 500; pypi.org/classifiers is 895 and arrives as 500. Two thirds of one page and nearly half of
# the other, silently.
#
# So the readers here refuse to hand back anything the caller would truncate. The page then goes to
# the model, which is what happened before these readers existed and is always safe — a paid,
# complete answer instead of a free, confidently wrong one. It COSTS two of the corpus's biggest
# wins, and that is the correct trade rather than a regrettable one.
#
# The number is read from the caller's OWN environment variable with the caller's OWN default, so
# there is exactly one place to change it — and the gate asserts that default against the literal in
# `ai_web_scraper.py`, so the two drifting apart is caught immediately rather than becoming a silent
# truncation again. The real fix belongs upstream: make that slice a decline, after which this cap
# can be raised or removed and both pages become clean wins.
SCRAPER_CALLER_MAX_ITEMS = int(os.getenv("SCRAPER_MAX_ITEMS_PER_PAGE", "500"))
MAX_CLAIMABLE_ITEMS = min(SCRAPER_INDUCTION_MAX_ITEMS, SCRAPER_CALLER_MAX_ITEMS)

# Tags that are never a content list, whatever their signature says.
_STRUCTURAL_TAGS = frozenset({
    "html", "head", "body", "script", "style", "link", "meta", "title", "base", "noscript",
    "template", "option", "optgroup", "br", "hr", "wbr", "source", "track", "param",
    "col", "colgroup", "input", "select", "textarea", "label", "svg", "path", "g", "defs",
    "use", "circle", "rect", "polygon", "polyline", "ellipse", "line", "symbol", "picture",
})
# Regions that hold site chrome, never the page's content list.
_CHROME_ANCESTORS = frozenset({"head", "nav", "footer", "header", "aside", "form", "select",
                               "template", "noscript", "dialog"})
# ARIA landmark/widget roles that DECLARE a region to be something other than the page's content.
# This is a published contract, not a heuristic: `aria-modal="true"` means "everything outside this
# is inert", and `role="dialog"` names an overlay. A consent wall, a paywall, a newsletter popup and
# a cookie banner are all dialogs, and every one of them contains a tidy, perfectly regular list —
# consent_wall.html's four cookie-category cards pass every structural requirement below (4 items,
# a shared class, 4 descendant elements each, 409 chars of median text, regularity 1.00) and are
# still not the page's content. The page's own markup says so; nothing else here could.
_CHROME_ROLES = frozenset({"dialog", "alertdialog", "banner", "navigation", "complementary",
                           "contentinfo", "search", "menu", "menubar", "toolbar", "form",
                           "tablist", "tooltip", "alert", "status"})

# Attribute names that are DECLARED ratings. An allowlist, not a `data-*` sweep: `data-index` and
# `data-item-id` are integers on every fixture item in this corpus and would read as ratings.
_RATING_ATTRS = ("data-rating", "data-score", "data-stars", "data-star-rating",
                 "data-rating-value", "data-review-rating")
# "4 out of 5", "4/5", "4.5 of 5 stars" — the shape screen readers are given, which is also the
# only place many pages state the SCALE at all.
_OUT_OF_RX = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:out\s+of|/|of)\s*(\d+(?:[.,]\d+)?)", re.I)
_STAR_GLYPHS = "★☆⭐✩✪✫✬✭✮✯✰⭑⯪⯫"
_DATE_RX = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_MONTHS = {m: i for i, m in enumerate(
    ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}

# ⚠️ ONE TABLE DRIVES BOTH THE MATCHER AND THE READER, AND THAT IS THE WHOLE POINT.
# `_is_dateish` ("is this cell shaped like a date") and `_iso_date` ("what date is it") used to be
# built from two DIFFERENT vocabularies of month name, and the gap between them was not a missing
# feature — it was strictly worse than recognising nothing. MEASURED on a German ECB press list:
# `_is_dateish` passed 4 of 12 months (April, August, September, November — the four Germans spell
# as English does) while `_iso_date` read 0 of 12. So the `<dt>` run cleared the "this is a dated
# list" bar, the reader stopped calling it a glossary, and then no entry could be placed in time:
# every record came back `title=None, date=None`. Recognising a month name well enough to change a
# decision but not well enough to act on it is the one outcome worse than not recognising it.
# 4 of 12 is what caused that; 0 of 12 would merely have left it a glossary.
#
# So `_MONTH_ALT` below is GENERATED from `_MONTH_NAMES`, and every reader looks the month up in
# that same dict. A name the regex can match is therefore a name the lookup can resolve, by
# construction — the asymmetry cannot be reintroduced by adding a name to one and not the other.
#
# ⚠️ EXACT FULL-NAME LOOKUP, NEVER `name[:3]`. The old readers did `_MONTHS.get(mon[:3].lower())`,
# which is correct for English and silently WRONG the moment a second language is admitted:
# MEASURED across all 82 names below, exactly one 3-char prefix is ambiguous — French `juin` (June)
# and `juillet` (July) both truncate to `jui`, so a prefix lookup would read every French July as a
# June. One collision is enough; the whole-name key costs nothing.
#
# SCOPE, stated rather than implied: English, German (incl. Austrian `Jänner`), French, Spanish,
# Italian, Portuguese and Dutch — the languages this corpus's publishers actually use, ECB being
# the page that forced the issue. It is not all 24 EU languages. A name absent here is simply not
# recognised, which leaves that list a glossary — the honest failure, not the harmful one.
# MEASURED: across these 82 names there is NO cross-language conflict — no spelling means one month
# in one language and a different month in another — so the table needs no language context to be
# read, which is what lets a page in an unknown language still be read correctly.
_MONTH_NAMES: dict[str, int] = dict(_MONTHS)
_MONTH_NAMES["sept"] = 9
for _lang_months in (
        "january february march april may june july august september october november december",
        "januar februar märz april mai juni juli august september oktober november dezember",
        "jänner februar märz april mai juni juli august september oktober november dezember",
        "janvier février mars avril mai juin juillet août septembre octobre novembre décembre",
        "janvier février mars avril mai juin juillet aout septembre octobre novembre décembre",
        "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre",
        "enero febrero marzo abril mayo junio julio agosto setiembre octubre noviembre diciembre",
        "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre "
        "dicembre",
        "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro",
        "januari februari maart april mei juni juli augustus september oktober november december"):
    for _i, _name in enumerate(_lang_months.split(), 1):
        _MONTH_NAMES[_name] = _i

# ⚠️ LONGEST FIRST. Regex alternation is first-match-wins, so with `sep` ahead of `september` the
# engine matches the abbreviation and leaves `tember` for the next token to fail on. Backtracking
# rescues most cases here by accident; sorting makes it a property instead of an accident.
_MONTH_ALT = "|".join(re.escape(m) for m in sorted(_MONTH_NAMES, key=lambda m: (-len(m), m)))

# The three pieces of date SYNTAX that differ by language. Widening the vocabulary alone does not
# read a German date: `7. August 2026` carries an ORDINAL DOT the English pattern has no room for,
# which is the second half of the 4-of-12 defect above — `_DATEISH_RX` already allowed the dot and
# `_WORD_DATE_RX` did not, so even the four months both vocabularies shared parsed to None.
# Spanish and Portuguese write the connector out (`7 de agosto de 2026`); French ordinals are
# `1er`. Every one of these is shared by both patterns below, for the same reason the table is.
_DAY_ORD = r"(?:st|nd|rd|th|er|ère|ème|re|º|ª|°)?\.?"
_DAY_MON_SEP = r"\s+(?:de\s+|d['’]\s*|di\s+)?"
_MON_YEAR_SEP = r",?\s+(?:de\s+|del\s+)?"
_WORD_DATE_RX = re.compile(
    rf"\b(?:(?P<d1>\d{{1,2}}){_DAY_ORD}{_DAY_MON_SEP}(?P<mon>{_MONTH_ALT})|"
    rf"(?P<mon2>{_MONTH_ALT})\.?\s+(?P<d2>\d{{1,2}}){_DAY_ORD})"
    rf"{_MON_YEAR_SEP}(?P<y>\d{{4}})\b", re.I)


def _month_index(name) -> int | None:
    """A month name in any supported language → 1-12. None when it is not a month.

    NFC first so a decomposed `aoûat`-style sequence (`u` + combining circumflex, which some CMSs
    emit) agrees with the composed spelling in the table. A trailing `.` is an abbreviation mark,
    not part of the name.
    """
    t = unicodedata.normalize("NFC", str(name or "")).strip().rstrip(".").lower()
    return _MONTH_NAMES.get(t)
_RATINGISH = re.compile(r"(?:^|[-_ ])(star|stars|rating|rated|score)(?:$|[-_ ])", re.I)
_NUMERAL_WORDS = {w: i for i, w in enumerate(
    ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"))}
_TITLEISH = re.compile(r"(?:^|[-_ ])(title|headline|heading|subject|summary|name)(?:$|[-_ ])", re.I)
_BODYISH = re.compile(r"(?:^|[-_ ])(body|text|content|description|message|comment|review)(?:$|[-_ ])", re.I)


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# shared helpers
# ══════════════════════════════════════════════════════════════════════════════════════════════════
def _classes(el) -> tuple:
    c = el.get("class") or []
    if isinstance(c, str):
        c = c.split()
    return tuple(sorted(str(x) for x in c))


# ⚠️ A COMMENT IS NOT TEXT, AND `name is None` DOES NOT SAY SO. `bs4.Comment` is a subclass of
# `NavigableString`, so the "this is a text node" test every reader here relies on admits it — and
# with it the DOCTYPE and any processing instruction, all of which `html.parser` also hands back as
# `name is None` strings. MEASURED: Vue 3 SSR marks every fragment boundary with `<!--[-->` /
# `<!--]-->`, so all 49 items on nuxt.com/blog and all 11 on nuxt.com/docs read
# `"[ Nuxt 4.5 is our biggest release… ]"`, and that string is `normalized_text` — the KG's semantic
# input, embedded and NER'd. Every reader in this module goes through `_text`, so the defect was one
# line wide and as broad as the module.
#
# The rule is bs4's own class hierarchy rather than a scan for `<!--`: `PreformattedString` is
# exactly the set of "markup artifact, not content" strings (Comment, Doctype, Declaration,
# ProcessingInstruction and its XML subclass), so a future addition to that family is skipped by
# default — the safe direction.
#
# ⚠️ `CData` IS THE ONE EXEMPTION, AND IT IS CONTENT. It shares the same base, but
# `<description><![CDATA[<a href=…>Comments</a>]]></description>` is how RSS carries a body — every
# one of hn_rss's 30 entries is exactly that shape, and skipping it would empty their descriptions.
# A rule derived from the base class alone would have silently traded one defect for another.
_ARTIFACT_STRING_NAMES = frozenset({"Comment", "Doctype", "Declaration", "ProcessingInstruction",
                                    "XMLProcessingInstruction"})
try:                                                    # bs4 is the caller's parser, not an import
    from bs4.element import CData as _CData, PreformattedString as _PreformattedString
except Exception:                                                                # noqa: BLE001
    _CData = _PreformattedString = None


def _is_markup_artifact(node) -> bool:
    """A `name is None` node that is MARKUP rather than text: a comment, doctype or PI.

    The name-based fallback exists so this module keeps the import profile its docstring promises
    (stdlib only, duck-typed on the soup) — and so the fix cannot silently evaporate into "reads
    comments again" if that import ever fails, which is the failure mode it was written for.
    """
    if _PreformattedString is not None:
        return isinstance(node, _PreformattedString) and not isinstance(node, _CData)
    return any(c.__name__ in _ARTIFACT_STRING_NAMES for c in type(node).__mro__)


def _text(el) -> str:
    """Visible text of an element with script/style/comments removed, whitespace collapsed.

    ⚠️ `.decompose()` is NOT used — this runs on the caller's live soup, and destroying nodes here
    would silently change what every later reader (and `informative_page_text`) sees.
    """
    if el is None:
        return ""
    parts = []
    for node in el.descendants:
        if getattr(node, "name", None) in ("script", "style", "noscript", "template"):
            continue
        if getattr(node, "name", None) is None:
            if _is_markup_artifact(node):
                continue
            parent = getattr(node, "parent", None)
            skip = False
            while parent is not None and getattr(parent, "name", None):
                if parent.name in ("script", "style", "noscript", "template") \
                        or _is_decorative(parent):
                    skip = True
                    break
                parent = parent.parent
            if not skip:
                parts.append(str(node))
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


_ELLIPSIS = ("...", "…", ". . .")


def _slot_text(el) -> str:
    """`_text`, but restoring a value the PAGE truncated when the page also states the full one.

    ⚠️ THIS IS A READING, NOT A REPAIR, AND THE TEST IS DELIBERATELY NARROW. books.toscrape renders
    `<a title="A Light in the Attic">A Light in the ...</a>`, so the item's whole text was the site's
    own ellipsis — `"A Light in the ..."` — with the real title sitting on the element beside it. The
    attribute is only used when the visible text ENDS IN AN ELLIPSIS and the attribute STARTS WITH
    the visible stem and is LONGER: that conjunction is what makes it a continuation of this text
    rather than a tooltip, an image caption or a "Link to this section" label, none of which extend
    the string they sit on. Where it does not hold, the visible text is returned untouched.
    """
    t = _text(el)
    if not t or not t.endswith(_ELLIPSIS):
        return t
    stem = t.rstrip(". …").strip()
    if len(stem) < 8:
        return t
    for attr in ("title", "aria-label"):
        v = re.sub(r"\s+", " ", str(el.get(attr) or "")).strip()
        if len(v) > len(t) and v.startswith(stem):
            return v
    return t


def _is_decorative(el) -> bool:
    """An element whose text is ORNAMENT rather than content.

    Two rules, both narrow, and neither is a per-site or per-generator table:

    · `aria-hidden="true"` — a published WAI-ARIA contract meaning "remove this from the
      accessibility tree". The page is stating that the text is not part of what it says. This is
      the same evidence `_in_chrome` already trusts at the group level.
    · A PERMALINK ANCHOR: an in-page fragment link (`href="#…"`) whose entire visible text is a
      SINGLE non-alphanumeric character. MEASURED on docs.python.org's glossary, where Sphinx emits
      `<a class="headerlink" href="#term-0" title="Link to this term">¶</a>` after every term — 177
      of them — so the first glossary record read `">>> ¶ — The default Python prompt…"`, with a
      pilcrow inside the term. Every major documentation generator emits this (Sphinx and MkDocs a
      pilcrow, Docusaurus a hash, GitHub a link glyph), and keying on the SHAPE — fragment href, one
      character, not a letter or a digit — catches all of them without naming any. The single-char
      bound is what keeps it off real content: no sentence, word or number can match it.
    """
    try:
        if str(el.get("aria-hidden") or "").strip().lower() == "true":
            return True
        if el.name == "a" and str(el.get("href") or "").startswith("#"):
            t = el.get_text(strip=True)
            return len(t) == 1 and not t.isalnum()
    except (AttributeError, TypeError):
        return False
    return False


# An element written as LITERAL TEXT — `<Name …> … </Name>` with the two names matching — whose
# interior is `key=value` directives rather than sentences.
_ESCAPED_ELEMENT_RX = re.compile(r"^<\s*([A-Za-z][\w:.-]*)\b[^<>]*>(.*)</\s*\1\s*>$", re.S)
_DIRECTIVE_RX = re.compile(r"[A-Za-z_][\w.-]*\s*=\s*\S")
_MIN_DIRECTIVES = 2


def _is_unrendered_markup(text: str) -> bool:
    """The text is a TEMPLATE DIRECTIVE the page failed to render, not something the page says.

    ⚠️ A RENDERED PAGE NEVER SHOWS ITS OWN TAGS. When a wiki names an extension that is not
    installed, its parser gives up and HTML-ESCAPES the tag, so the directive arrives in the DOM as
    a visible text node — indistinguishable from prose to every reader here. MEASURED on
    fr.wikinews.org's front page: induction returned 7 items, one per day heading, and 6 of them read
    `<DynamicPageList> category=5 août 2026 suppresserrors=true stablepages=only … </DynamicPageList>`
    and nothing else. The boilerplate pass correctly declined to strip the shared phrase (removing it
    would have left nothing), so nothing downstream could have caught it: the fault is that this was
    read as content at all.

    ⚠️ THE 7th IS WHY THE MATCH IS ANCHORED, AND WHY THE CALLER REFUSES THE GROUP. Its text is the
    same directive followed by `→ Voir plus`, so it is NOT purely a directive and this returns False
    for it — correctly, because a rule that matched a directive ANYWHERE in a body would strip real
    prose that happens to quote one. Refusing per-ITEM would therefore have left that single item
    standing and reported fr.wikinews as a one-article page, which is worse than the seven. The
    group-level refusal at the call site is what makes the anchoring safe.

    The signal is STRUCTURAL and names no tag. This corpus already spans German, French, Japanese
    and Spanish wikis and the next one will use a different extension, so a name list would be
    obsolete on arrival. Two things have to hold together, and neither alone is enough:

    · the whole text is ONE element with a MATCHING closing name — prose that merely contains a `<`
      does not match, and the name back-reference is what makes it a tag rather than a comparison;
    · its interior is at least `_MIN_DIRECTIVES` `key=value` parameters — which is what separates a
      directive from a CODE SAMPLE. `<div class="card">Hello world</div>` in a documentation list is
      an element with matching names too, and its body is prose, so it is NOT flagged.

    A lone self-closing tag (`<references />`) is deliberately NOT matched. It would be easy to add
    and nothing measured needs it, while an item whose text is a single tag is exactly what a page
    teaching HTML publishes — an unmeasured rule that can refuse a real page is not worth having.
    """
    t = str(text or "").strip()
    if not (t.startswith("<") and t.endswith(">")):
        return False
    m = _ESCAPED_ELEMENT_RX.match(t)
    return bool(m) and len(_DIRECTIVE_RX.findall(m.group(2))) >= _MIN_DIRECTIVES


def _num(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        return float(str(v).strip().replace(",", "."))
    except (TypeError, ValueError):
        return None


def _median(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else 0


def _iso_date(s: str) -> str | None:
    """`YYYY-MM-DD`, `18 June 2026` or `June 18, 2026` → `2026-06-18`. None when unreadable.

    ⚠️ A PURELY NUMERIC `03/04/2026` IS DELIBERATELY REFUSED. It is 3 April in most of the world and
    4 March in the United States, the page does not say which, and a date that is wrong by a month
    is worse than a date that is absent — it lands in `structured_fields.date`, where nothing
    downstream can tell a guess from a reading. Only the forms that NAME their month are read.

    ⚠️ THE REFUSAL IS THE POINT, AND WIDENING THE VOCABULARY DOES NOT WIDEN IT. A month name is an
    unambiguous statement of which month is meant, in every language in `_MONTH_NAMES`; `05/08/2026`
    is not, in any of them. Adding languages adds names to read, never a numeric form to guess at,
    so `05/08/2026` and a year-less `Aug. 4` both still return None.
    """
    s = unicodedata.normalize("NFC", str(s or ""))
    m = _DATE_RX.search(s)
    if m:
        return m.group(0)
    m = _WORD_DATE_RX.search(s)
    if m:
        d = m.group("d1") or m.group("d2")
        mi = _month_index(m.group("mon") or m.group("mon2"))
        y = m.group("y")
        if d and mi and 1 <= int(d) <= 31:
            return f"{int(y):04d}-{mi:02d}-{int(d):02d}"
    return None


def _rating_and_scale(root):
    """(rating, best) read from ONE item's subtree, in descending authority. (None, None) if absent.

    ⚠️ THE SCALE IS THE HARD PART, and getting it wrong is worse than not reading a rating at all.
    `_sentiment_from_rating` normalises to 0-10 before applying its bands, so a rating of 2 read as
    "2 out of 2" becomes a POSITIVE sentiment for what the page shows as two stars out of five.
    Hence the ordering: an explicitly DECLARED maximum beats a counted one, and a counted one is
    only trusted by the caller when it is constant across the whole group (see `_glyph_scale`).
    """
    # 1. An aria-label / title that STATES both numbers — the publisher declaring the scale.
    for el in [root] + root.find_all(True, limit=400):
        for attr in ("aria-label", "title", "data-tooltip"):
            m = _OUT_OF_RX.search(str(el.get(attr) or ""))
            if m:
                r, b = _num(m.group(1)), _num(m.group(2))
                if r is not None and b:
                    return r, b
    # 2. A declared rating attribute, with a declared max beside it if there is one.
    for el in [root] + root.find_all(True, limit=400):
        for attr in _RATING_ATTRS:
            r = _num(el.get(attr))
            if r is None:
                continue
            for mx in ("data-rating-max", "data-max", "data-best", "data-out-of", "data-scale"):
                b = _num(el.get(mx))
                if b:
                    return r, b
            return r, None                      # max unknown — the caller resolves it
    # 3. A RATING SPELLED AS A CLASS TOKEN. Lowest authority here because a class is the author's
    # private spelling, and it is admitted at all because on a large family of templates it is the
    # ONLY place the rating is stated: books.toscrape renders every star rating as
    # `<p class="star-rating Three">` with five identical empty `<i>` elements, so there is no
    # number, no attribute and no glyph to count — `_glyph_scale` correctly returns None and the
    # page's 20 ratings were simply absent. The guard is that BOTH halves must be present on the
    # SAME element: a token that says this element is a rating, and a token that is an English
    # numeral. `class="rating one-line"` does not match (`one-line` is not `one`), and a numeral
    # token on an element that does not call itself a rating is never read.
    for el in [root] + root.find_all(True, limit=400):
        toks = _class_order(el)
        if not any(_RATINGISH.search(c) for c in toks):
            continue
        for c in toks:
            v = _NUMERAL_WORDS.get(str(c).strip().lower())
            if v is not None:
                return float(v), None           # the SCALE is still unstated — the caller hedges
    return None, None


def _glyph_total(root) -> int:
    """How many rating glyphs (filled AND empty) this item shows."""
    return sum(_text(root).count(g) for g in _STAR_GLYPHS)


def _glyph_scale(items) -> float | None:
    """The rating maximum implied by the glyph run, or None when the glyphs cannot state it.

    ⚠️ ONLY when the glyph count is CONSTANT across the whole group. A page that renders four
    filled stars for 4/5 and two for 2/5 gives counts that VARY, and reading the count as the
    maximum would turn a two-star review into "2 out of 2" — a perfect score. A page that renders
    ★★★★☆ shows five glyphs whatever the rating, and that five IS the scale.
    """
    counts = {_glyph_total(it) for it in items}
    if len(counts) == 1:
        n = counts.pop()
        if 3 <= n <= 10:
            return float(n)
    return None


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# READER 2/3 — MICRODATA and RDFa Lite. One walk, two attribute vocabularies.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# schema.org's own item types, keyed the way an `itemtype`/`typeof` writes them. Deliberately a
# SEPARATE, smaller map from `ai_web_scraper._JSONLD_ITEM_TYPES`: this module cannot import that
# one, and the CALLER maps the type string through the scraper's map so the vocabulary that ships
# is the scraper's. What is returned from here is the RAW declared type, lowercased.
_MD_BODY_PROPS = ("reviewbody", "articlebody", "text", "description", "commenttext")
_MD_TITLE_PROPS = ("name", "headline")
_MD_DATE_PROPS = ("datepublished", "datecreated", "dateposted", "uploaddate", "datemodified")
_MD_RATING_PROPS = ("reviewrating", "aggregaterating", "rating")


def _local_name(v: str) -> str:
    """`https://schema.org/Review` / `schema:Review` / `Review` → `review`."""
    s = str(v or "").strip()
    if not s:
        return ""
    s = s.split()[0]                                    # `typeof` may list several
    s = re.split(r"[/#]", s)[-1]
    s = s.split(":")[-1]
    return s.strip().lower()


def _prop_field_name(raw: str) -> str | None:
    """A declared schema.org property name → the field key it becomes. None when unusable.

    ⚠️ THE RAW NAME IS REQUIRED, NOT `_local_name`'s OUTPUT. `_local_name` lowercases, which destroys
    the camelCase boundary schema.org writes its property names on — `ratingCount` would become
    `ratingcount` rather than `rating_count`. `_field_name` already refuses that trap for the
    induction reader and says so in a comment; this is the same rule, applied to the reader that
    holds the STRONGEST evidence of all, so the two produce the same key for the same property.
    """
    segs = _token_segments(re.split(r"[/#]", str(raw or "").strip())[-1].split(":")[-1])
    if not segs or not all(re.fullmatch(r"[a-z0-9]+", s) for s in segs):
        return None
    return "_".join(segs)[:80]


# `%` and `&` are transliterated rather than dropped. MEASURED across the corpus's 33 distinct
# column names, exactly two fail a stricter rule, and both fail on punctuation the name needs:
# `% of world` and `Source (official or from the United Nations )`. Slugging the first to `of_world`
# would silently change what the column means, which is worse than either keeping or dropping it.
#
# ⚠️ `+` IS HERE BECAUSE ITS ABSENCE COLLIDED TWO COLUMNS ONTO ONE KEY. `\W+` → `_` then `.strip("_")`
# deletes a trailing symbol outright, so `C++` and `C` BOTH normalised to `c` — and the caller is
# `if not key or key in fields: continue`, so the second column was dropped with no record anywhere.
# `C#` survived only because `#` was already transliterated. A language-comparison table is the
# ordinary way to hit this; it is not observed on this corpus (see the collision sweep in the gate).
#
# ⚠️ `-` IS DELIBERATELY NOT ADDED, even though `C--` collides with `C` by the same mechanism.
# A hyphen is an ordinary word separator in a heading — `Objective-C`, `Add-on`, `Year-over-year` —
# so transliterating it would rewrite `objective_c` to `objective_minus_c` across the whole corpus
# to rescue a language essentially no page tabulates. `+` and `#` carry meaning IN the name and
# appear nowhere else; `-` carries meaning BETWEEN names. The rule is transliterate what the symbol
# says, and a hyphen says "new word", which `_` already records.
_LABEL_SYMBOLS = (("%", " pct "), ("#", " num "), ("&", " and "), ("+", " plus "))

# A trailing WIKI CITATION MARKER on a column heading — `Fläche in km² [ 6 ]`, `Ärzte [note 2]`.
# ⚠️ DELIBERATELY NARROW: only a bracket group whose entire content is a reference NUMBER (or the
# word `note`/`nb` and a number). `Price [USD]` and `Mass [kg]` keep their brackets, because there
# the bracket carries the column's UNIT and dropping it would silently change what the column means
# — the same trap `_LABEL_SYMBOLS` above records for `% of world`. Anchored at the end and applied
# repeatedly, since a heading may carry two markers.
_LABEL_CITE_RX = re.compile(r"\s*\[\s*(?:\d{1,3}|(?:note|nb)\s*\.?\s*\d{1,3})\s*\]\s*$", re.I)


def _label_field_name(label: str) -> str | None:
    """A `<th>` / `<dt>` label → a field key. Deliberately looser than `_prop_field_name`.

    The two are different KINDS of name and so get different rules. A schema.org property is drawn
    from a published vocabulary, so it is normalised INTO that vocabulary and refused when it does
    not fit. A column heading is the publisher's own prose — `Email Address`, `% of world` — and
    there is no vocabulary to check it against, so it is transliterated faithfully instead. Both
    land on the same key for the same word (`Email Address` → `email_address`), which is what keeps
    a consumer from having to learn a per-reader spelling.

    ⚠️ THE LABEL'S OWN LETTERS ARE KEPT, WHATEVER SCRIPT THEY ARE IN — THIS IS NOT ASCII.
    This used to filter to `[0-9a-zA-Z]`, which is not a transliteration but a deletion, and it
    failed in two directions at once. MEASURED on ja.wikipedia.org's 193-row country table: every
    heading is Japanese (`日本語名称`, `現地語名称`), every key came back `None`, and the caller's
    `if not key: continue` dropped the payload — **193 of 193 records carried `fields: None`** while
    their own `text` proved the columns had been read. The same page in German returned 207 of 207.
    A whole-page silent payload loss, invisible from anywhere downstream. In the other direction it
    quietly mangled Latin it *could* have kept: `Ärzte` → `rzte`, losing the first letter of the
    word, and `Größe` → `gr_e`.

    So there is ONE rule for every script: keep the letters and digits the publisher wrote, and
    replace runs of anything else with `_`. Not romanisation — romanising faithfully needs a
    per-script table and, for Japanese, a kanji-reading dictionary, none of which is available in a
    stdlib-only module; a half-romanisation that drops what it cannot map is exactly the deletion
    being removed here. The key stays stable (the same label always yields the same key) and stays
    machine-usable (it is a JSON object key, which is Unicode by definition).

    ⚠️ `.lower()`, NEVER `.casefold()`. Casefolding maps `ß` → `ss`, which makes `Straße` and
    `Strasse` the SAME key (MEASURED — and note it does NOT collide `Größe` with `Grosse`, because
    the umlaut still separates them, so the pair that looks like the obvious example is not one).
    The caller drops a key it has already seen, so a collision is a silent column loss of the very
    kind this docstring exists to record. Measured across both corpora, the rule below introduces
    no key collision that did not already exist.

    NFKC first, so two headings that differ only in compatibility form agree: `km²` → `km2`,
    full-width `Ａ` → `A`, the `ﬁ` ligature → `fi`. It leaves `ß` and every CJK character alone.
    """
    t = unicodedata.normalize("NFKC", str(label or "")).strip()
    while True:
        stripped = _LABEL_CITE_RX.sub("", t)
        if stripped == t or not stripped:
            break                      # a label that is ONLY a citation keeps it — else it vanishes
        t = stripped
    if not t:
        return None
    for sym, word in _LABEL_SYMBOLS:
        t = t.replace(sym, word)
    t = _CAMEL_RX.sub(r"_\1", t)
    return re.sub(r"\W+", "_", t, flags=re.UNICODE).strip("_").lower()[:80] or None


def _prop_value(el, subject_attr: str):
    """One property's value, by the HTML-microdata / RDFa rule for the element's own tag."""
    tag = el.name
    if tag == "meta":
        return str(el.get("content") or "").strip()
    if tag in ("audio", "embed", "iframe", "img", "source", "track", "video"):
        return str(el.get("src") or "").strip()
    if tag in ("a", "area", "link"):
        # RDFa uses `href`/`resource` as the value; microdata uses `href`. But for a title or a body
        # the TEXT is what a reader wants, so a URL-valued anchor still falls back to its text.
        return str(el.get("href") or el.get("resource") or "").strip() or _text(el)
    if tag == "object":
        return str(el.get("data") or "").strip()
    if tag in ("data", "meter"):
        return str(el.get("value") or "").strip() or _text(el)
    if tag == "time":
        return str(el.get("datetime") or "").strip() or _text(el)
    # RDFa allows `content` to override the text on ANY element; microdata only on <meta>.
    if subject_attr == "typeof" and el.get("content") is not None:
        return str(el.get("content")).strip()
    return _text(el)


def _subject_props(root, scope_attr: str, prop_attr: str, depth: int = 0,
                   raw_names: dict | None = None) -> dict:
    """The properties belonging to ONE subject, honouring nesting.

    A descendant that opens its OWN scope (`itemscope` / `typeof`) is a DIFFERENT subject: its
    properties belong to it, not to `root`. Getting that wrong is how `reviewRating`'s inner
    `ratingValue` ends up read as a property of the review, which happens to be harmless, and how a
    nested `Product`'s `name` overwrites the review's title, which is not.
    """
    props: dict = {}
    if depth > 3:
        return props
    for el in root.find_all(attrs={prop_attr: True}, limit=600):
        # nearest scope-opening ancestor, stopping at root
        anc, owner = el.parent, None
        while anc is not None and anc is not root:
            if anc.has_attr(scope_attr):
                owner = anc
                break
            anc = getattr(anc, "parent", None)
        if owner is not None:
            continue                                    # belongs to a nested subject
        for name in str(el.get(prop_attr) or "").split():
            key = _local_name(name)
            if not key:
                continue
            val = (_subject_props(el, scope_attr, prop_attr, depth + 1)
                   if el.has_attr(scope_attr) and depth < 3 else _prop_value(el, scope_attr))
            props.setdefault(key, val)                  # first wins, like the JSON-LD reader
            if raw_names is not None:
                raw_names.setdefault(key, name)         # the UN-lowercased name, for `fields`
    return props


def _declared_fields(props: dict, raw_names: dict, consumed: set) -> dict:
    """The subject's declared properties that are NOT already first-class, as a field payload.

    ⚠️ A DECLARED FORMAT MUST NOT PRODUCE LESS THAN AN INFERENCE, AND IT WAS PRODUCING NOTHING.
    `fields` came from exactly one reader — induction — so quotes.toscrape.com, which states
    `itemprop="author"` and `itemprop="keywords"` on every one of its ten records, had both
    DISCARDED here, while the same content read by guessing at class names yielded
    `{author, tag}`. That inverts this module's whole ordering: `itemprop` is the publisher naming
    a property in a standard vocabulary, which the induction reader's own comment calls "the
    strongest statement about a slot's meaning this module ever gets".

    Only the properties the item did not already surface are returned. `text`, `title`, `date` and
    `rating` are first-class columns, and repeating them here would ship the body twice — the caller
    clamps a field value at 4,000 characters, so a duplicated `reviewBody` is pure payload.
    A nested subject is skipped rather than flattened: its properties belong to a DIFFERENT subject
    (that is what `_subject_props` spends its recursion establishing), and hoisting them into this
    item's fields would undo it.
    """
    out: dict = {}
    for key, val in props.items():
        if key in consumed or isinstance(val, dict):
            continue
        name = _prop_field_name(raw_names.get(key) or key)
        if not name or name in out:
            continue
        v = re.sub(r"\s+", " ", str(val)).strip()
        if not v:
            continue
        out[name] = v
        if len(out) >= SCRAPER_INDUCTION_MAX_FIELDS:
            break
    return out


def _semantic_items(soup, scope_attr: str, type_attr: str, prop_attr: str) -> list[dict]:
    """Microdata (`itemscope`/`itemtype`/`itemprop`) or RDFa Lite (`typeof`/`typeof`/`property`)."""
    out, seen = [], set()
    # ⚠️ EVERY subject is considered, nested or not. The first version skipped subjects that sat
    # inside another subject — and that is THE standard review markup: `<main itemscope
    # itemtype=Product>` wrapping N `<article itemscope itemtype=Review>`. It read jsonld.html's
    # thirteen itemscopes and returned ZERO items, silently, on the exact page shape this reader
    # exists for. What actually keeps a sub-object out is the pair of filters below plus the
    # CALLER's type map: a `Rating` has no body prop, and `Product`/`Person` are not item types.
    for root in soup.find_all(attrs={scope_attr: True}, limit=SCRAPER_INDUCTION_MAX_ITEMS):
        declared = _local_name(root.get(type_attr))
        if not declared:
            continue
        raw_names: dict = {}
        props = _subject_props(root, scope_attr, prop_attr, raw_names=raw_names)
        consumed = set()
        body = ""
        for k in _MD_BODY_PROPS:
            v = props.get(k)
            if isinstance(v, str) and len(v.strip()) >= 20:
                body = v.strip()
                consumed.add(k)
                break
        if not body:
            continue                            # nothing renderable — never emit a ghost item
        # An outer subject of a recognised type that repeats an inner one's body would be the same
        # item twice. Keyed on the body because that is what `build_signals` hashes downstream.
        if body in seen:
            continue
        seen.add(body)
        title = ""
        for k in _MD_TITLE_PROPS:
            v = props.get(k)
            if isinstance(v, str) and v.strip():
                title = v.strip()
                consumed.add(k)
                break
        rating = best = None
        for k in _MD_RATING_PROPS:
            v = props.get(k)
            if isinstance(v, dict):
                rating = _num(v.get("ratingvalue"))
                best = _num(v.get("bestrating"))
            elif v is not None:
                rating = _num(v)
            if rating is not None:
                consumed.add(k)
                break
        if rating is None:                       # a flat `ratingValue` with no wrapper
            rating = _num(props.get("ratingvalue"))
            best = best if best is not None else _num(props.get("bestrating"))
            if rating is not None:
                consumed.update(("ratingvalue", "bestrating"))
        date = ""
        for k in _MD_DATE_PROPS:
            v = props.get(k)
            if isinstance(v, str) and v.strip():
                date = v.strip()
                consumed.add(k)
                break
        out.append({"declared_type": declared, "title": title or None, "text": body,
                    "rating": rating, "best": best, "date": (date or "")[:10] or None,
                    "fields": _declared_fields(props, raw_names, consumed) or None})
    return out


def microdata_items(soup) -> list[dict]:
    return _semantic_items(soup, "itemscope", "itemtype", "itemprop") if SCRAPER_MICRODATA else []


def rdfa_items(soup) -> list[dict]:
    return _semantic_items(soup, "typeof", "typeof", "property") if SCRAPER_RDFA else []


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# READERS 4a/4b/4c — SHAPES HTML AND RSS DECLARE FOR THEMSELVES: <table>, <dl>, and a syndication
# feed. Above DOM induction because none of them is an inference: `<th>` says "this column is named
# X", `<dt>`/`<dd>` says "this term means that", and an `<item>` in an RSS channel is an entry in a
# published syndication format. Below the schema.org readers because they declare STRUCTURE without
# declaring MEANING — a table row is a record, but the table never says a record of WHAT.
#
# ⚠️ ONE HONEST NOTE ABOUT WHERE THESE ACTUALLY SIT. `ai_web_scraper.deterministic_extract` owns the
# ladder and calls this module by three names — "microdata", "rdfa", "induction" — so the only rung
# these can reach today is the LAST one, below the hydration payload. That is one rung lower than
# their authority deserves. It is unobservable on every page measured (an RSS feed carries no
# framework payload; a page with both a data table and a payload is the same list twice), but it is
# a real discrepancy rather than a design, and it is why each reader is ALSO exposed under its own
# name in `deterministic_items` — so the owner of that ladder can promote them without touching
# anything here.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
SCRAPER_TABLE = _ON("SCRAPER_TABLE")
SCRAPER_DL = _ON("SCRAPER_DL")
SCRAPER_FEED = _ON("SCRAPER_FEED")

# A table is not data because it is a `<table>`. It is data because it NAMES ITS COLUMNS.
SCRAPER_TABLE_HEADERLESS = _ON("SCRAPER_TABLE_HEADERLESS")
# Wider than this with no header row is a spreadsheet dump or a layout scaffold, and neither is a
# shape the columns can describe themselves in.
SCRAPER_TABLE_HEADERLESS_MAX_COLS = int(os.getenv("SCRAPER_TABLE_HEADERLESS_MAX_COLS", "6"))
_KIND_AGREE = 0.9
SCRAPER_TABLE_MIN_COLS = int(os.getenv("SCRAPER_TABLE_MIN_COLS", "2"))
SCRAPER_TABLE_MAX_COLS = int(os.getenv("SCRAPER_TABLE_MAX_COLS", "60"))
# `role="presentation"`/`"none"` is the author stating outright that the element carries no semantics
# — the strongest possible signal that a table is scaffolding, and a published ARIA contract.
_PRESENTATION_ROLES = frozenset({"presentation", "none"})


def _span(cell, attr, cap) -> int:
    try:
        return max(1, min(int(str(cell.get(attr) or 1).strip()), cap))
    except (TypeError, ValueError):
        return 1


def _row_cells(tr) -> list:
    """A row's own cells. `recursive=False` so a nested table's cells never leak into its parent's
    row — a table containing a table is refused outright, but a malformed document can still put one
    somewhere this walk would otherwise reach."""
    direct = tr.find_all(["td", "th"], recursive=False)
    return direct if direct else tr.find_all(["td", "th"])


def _table_grid(table):
    """(grid, n_rows, width) — the HTML table model, honouring colspan AND rowspan.

    ⚠️ ROWSPAN IS RESOLVED, NOT REFUSED, AND THAT IS THE WHOLE POINT OF BUILDING A GRID. Reading
    rows as flat cell lists misaligns every row beneath a vertically-merged cell — the values shift
    one column left and land under the wrong header, which is a confidently wrong record rather than
    an absent one. The occupancy map is the standard fill: a cell claims `rowspan × colspan` slots,
    and later rows skip the slots already claimed.
    """
    grid: dict = {}
    rows = table.find_all("tr")
    if len(rows) > MAX_CLAIMABLE_ITEMS + 8:
        return {}, 0, 0                                   # bigger than we may honestly claim
    width = 0
    for r, tr in enumerate(rows):
        c = 0
        for cell in _row_cells(tr):
            while (r, c) in grid and c < SCRAPER_TABLE_MAX_COLS:
                c += 1
            if c >= SCRAPER_TABLE_MAX_COLS:
                break
            cs = _span(cell, "colspan", SCRAPER_TABLE_MAX_COLS - c)
            rs = _span(cell, "rowspan", 200)
            for dr in range(rs):
                for dc in range(cs):
                    grid[(r + dr, c + dc)] = cell
            c += cs
            width = max(width, c)
    return grid, len(rows), width


def _header_row(table, grid, n_rows, width):
    """(index of the row that names the columns, labels) or (None, []) when it names none.

    A `<thead>`'s last row first — that is the publisher saying so. Otherwise a first row made
    ENTIRELY of `<th>`. Nothing else counts: guessing that row 0 is a header because it looks bold
    is how a layout table becomes a record set.
    """
    head = table.find("thead")
    rows = table.find_all("tr")
    idx = None
    if head is not None:
        hrows = [r for r, tr in enumerate(rows) if tr.find_parent("thead") is head]
        if hrows:
            idx = hrows[-1]
    if idx is None and rows:
        first = _row_cells(rows[0])
        if first and all(c.name == "th" for c in first):
            idx = 0
    if idx is None:
        return None, []
    labels = []
    for c in range(width):
        cell = grid.get((idx, c))
        labels.append(_text(cell) if cell is not None else "")
    return idx, labels


_NUMERICISH_RX = re.compile(r"^[\s\d.,:;%+\-–—/$£€¥]*\d[\s\d.,:;%+\-–—/$£€¥]*$")


def _cell_kind(cell, text: str) -> str:
    """What KIND of value a cell holds. The deterministic stand-in for a column name."""
    if not text:
        return ""
    if cell.find("time", attrs={"datetime": True}) is not None or _iso_date(text):
        return "date"
    if _NUMERICISH_RX.match(text):
        return "num"
    links = cell.find_all("a", href=True)
    if len(links) == 1 and _text(links[0]) == text:
        return "link"
    return "text"


# A date's SHAPE, deliberately weaker than `_iso_date`'s reading: a month name beside a day, or a
# `YYYY-MM-DD`, with or without a year. `_iso_date` refuses `Aug. 4` and that refusal is RIGHT — the
# year is genuinely absent, and inventing one lands a wrong date in `structured_fields.date` where
# nothing downstream can tell a guess from a reading. But "is this cell shaped like a date" and "what
# date is it" are different questions, and only the first is needed to know that a COLUMN is a date
# column. Anchored, so a sentence that merely mentions a month is not a date.
#
# A LENGTH CEILING, so a sentence that merely opens with a date is not itself called one. 32 was
# chosen for English and still holds: MEASURED over every month name × every supported syntax, the
# longest readable date is `31 de septiembre de 2026` at 24 characters, so the ceiling has 8
# characters of headroom and admits no new prose.
_DATEISH_MAX_CHARS = 32
#
# ⚠️ BUILT FROM THE SAME `_MONTH_ALT` AND THE SAME SYNTAX PIECES AS `_WORD_DATE_RX`, so the ONE
# asymmetry between the two is the deliberate one above: the year is optional here and required
# there. Any other divergence is the 4-of-12 defect — a cell this function calls a date and
# `_iso_date` cannot read, which flips a list out of glossary mode and then leaves every entry
# undated. The invariant the gate pins: dateish AND a 4-digit year ⟹ `_iso_date` reads it.
_DATEISH_RX = re.compile(
    rf"^\W*(?:\d{{4}}-\d{{2}}-\d{{2}}|"
    rf"(?:{_MONTH_ALT})\.?\s+\d{{1,2}}{_DAY_ORD}|"
    rf"\d{{1,2}}{_DAY_ORD}{_DAY_MON_SEP}(?:{_MONTH_ALT}))"
    rf"(?:{_MON_YEAR_SEP}\d{{4}})?\W*$", re.I)


def _is_dateish(text: str) -> bool:
    """The cell is SHAPED like a date, whether or not a full date can be read out of it.

    NFC for the same reason `_iso_date` normalises: the two must agree on what a month name is, and
    a decomposed accent would make one of them disagree.
    """
    t = re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(text or ""))).strip()
    return bool(t) and len(t) <= _DATEISH_MAX_CHARS and bool(_DATEISH_RX.match(t))


# A `/YYYY/MM/DD/` or `/YYYY/MM/` path segment — the near-universal blog permalink convention.
_URL_DATE_RX = re.compile(r"/((?:19|20)\d{2})/(\d{1,2})(?:/(\d{1,2}))?(?=[/?#]|$)")
_PARTIAL_DATE_RX = re.compile(
    rf"^\W*(?:(?P<mon>{_MONTH_ALT})\.?\s+(?P<d>\d{{1,2}}){_DAY_ORD}|"
    rf"(?P<d2>\d{{1,2}}){_DAY_ORD}{_DAY_MON_SEP}(?P<mon2>{_MONTH_ALT}))\W*$", re.I)


def _date_from_row_url(text: str, cells) -> str | None:
    """A year-less cell date, completed from the row's OWN link when the two AGREE. Else None.

    ⚠️ THIS IS A READING OF TWO STATEMENTS, NOT A GUESS AT ONE, and that distinction is the only
    reason it is allowed to exist beside `_iso_date`'s refusal. `_iso_date` is handed `Aug. 4` and
    nothing else, so the year would have to be invented and it correctly declines. Here the row also
    contains `href="…/2026/07/16/Rust-1.97.1/"` — the publisher stating the full date in a second
    place — and the year is adopted ONLY when the month, and the day where the path gives one, match
    what the cell already says. So the page supplies every component; this function supplies none.

    MEASURED on blog.rust-lang.org's 384 archive rows: the URL date agrees with the cell on month
    AND day **384 times and disagrees 0 times**, which is what makes the corroboration a real check
    rather than a formality. A mismatch — a post written on New Year's Eve and published on the 1st
    — returns None and the date stays absent, which is the same answer as before this existed.
    """
    m = _PARTIAL_DATE_RX.match(re.sub(r"\s+", " ", str(text or "")).strip())
    if not m:
        return None
    # Exact whole-name lookup, not `[:3]` — see `_MONTH_NAMES`: French `juin`/`juillet` both
    # truncate to `jui`, so a prefix lookup here would corroborate a July cell against a June URL.
    mi = _month_index(m.group("mon") or m.group("mon2"))
    day = int(m.group("d") or m.group("d2"))
    if not mi or not 1 <= day <= 31:
        return None
    for _l, _v, c in cells:
        if c is None:
            continue
        for a in c.find_all("a", href=True):
            u = _URL_DATE_RX.search(str(a.get("href") or ""))
            if not u:
                continue
            url_month = int(u.group(2))
            url_day = int(u.group(3)) if u.group(3) else None
            if url_month == mi and (url_day is None or url_day == day):
                return f"{int(u.group(1)):04d}-{mi:02d}-{day:02d}"
    return None


def _date_columns(rows, width: int) -> set:
    """Which columns of an UNNAMED table are a date column, by agreement down the column.

    ⚠️ THIS IS A COLUMN-LEVEL JUDGEMENT AND THAT IS THE WHOLE POINT. One cell reading `Aug. 4` is
    weak evidence — it could be prose. Three hundred and eighty of them in the same column, and
    nothing else in that column, is the table describing itself, which is the same evidence
    `_headerless_is_data` already requires before it will read an unnamed table at all. So the
    agreement bar is the same `_KIND_AGREE`.

    MEASURED on blog.rust-lang.org: its archive is a bare 2-column `<table class="post-list">` whose
    first column is the post date. With no header row there is no label, so every one of the 384
    records read `"Aug. 4 · Enabling the next iteration of the borrow checker on nightly"` — a date
    fragment glued onto the title with no year and no name, `date` set on ONE record of 384, and 302
    of them carrying no year anywhere at all. A 2014 post read `"Jan. 9 · Announcing Rust 1.0
    Alpha"`.
    """
    out = set()
    for c in range(width):
        vals = [row[c][1] for row in rows if c < len(row) and row[c][2] is not None
                and row[c][1].strip()]
        if len(vals) < SCRAPER_INDUCTION_MIN_ITEMS:
            continue
        if sum(1 for v in vals if _is_dateish(v)) >= _KIND_AGREE * len(vals):
            out.add(c)
    # ⚠️ NEVER EVERY COLUMN. Moving a column out of the body is only sound while a body REMAINS;
    # a table whose every column is dateish (a schedule, a release calendar) would otherwise have
    # its text emptied, and `table_items` reads an empty body as "the shape is not understood" and
    # refuses the whole page. Declining is a safe outcome but a needless one, and it would be
    # caused by this function rather than by the page.
    return set() if len(out) >= width else out


def _headerless_is_data(table, grid, n_rows, width) -> tuple[bool, str]:
    """(readable, why not) for a table that names no columns.

    ⚠️ THE DEFAULT ANSWER IS STILL NO, AND THIS IS WHY IT IS NOT. `<table>` was the web's layout
    primitive for a decade, so "no header, therefore scaffolding" is right far more often than it is
    wrong — which is exactly why the refusal shipped, and why `hackernews` is kept as the control.
    But it is not ALWAYS right, and the cost of being wrong in that direction is measurable:
    blog.rust-lang.org publishes its entire archive as one `<table class="post-list">` of 397 bare
    `<tr>` — **384 posts** — and the whole page went to the model.

    A header row is the publisher NAMING the columns. Its deterministic stand-in is the columns
    naming THEMSELVES, by being the same kind of value all the way down, and the four requirements
    below are what a layout table cannot satisfy at once:

      · NO `<th>` ANYWHERE. A table with some `<th>` and no header row is a shape this reader does
        not understand, and guessing at it is what the refusal above exists to prevent.
      · PERFECTLY RECTANGULAR — every body row holds exactly `width` distinct cells, no `colspan`
        or `rowspan` in the element at all. Layout tables are built OUT of spans; a record table is
        a grid.
      · EVERY COLUMN IS ONE KIND — dates, or numbers, or links, or prose, agreeing on at least
        `_KIND_AGREE` of its non-empty cells. A layout table's cells are whatever the design needed
        in that corner.
      · THE COLUMNS DISAGREE WITH EACH OTHER. A record's columns are its different ATTRIBUTES, so
        they hold different kinds of value; a grid whose every column is the same kind is one list
        wrapped for display. MEASURED, and it is the requirement that was missing: with only
        "every column is one kind, and at least one of them is typed", nuxt.com's sponsor grid — a
        3-column `<table class="w-full">` of logo links — passed every other test and was claimed as
        4 records reading `"Vue Mastery · 64 Robots · Curotec"`. All-link is a logo wall, all-number
        is a calendar, all-prose is a layout scaffold; blog.rust-lang.org's archive is `text` beside
        `link`, and that disagreement is the whole evidence that the columns mean something.
    """
    if not SCRAPER_TABLE_HEADERLESS:
        return False, ("no <thead> and no all-<th> first row — the table names no columns, so it is "
                       "layout scaffolding rather than data")
    if table.find("th") is not None:
        return False, ("the table has <th> cells but no header row — a shape this reader will not "
                       "guess at")
    if not (SCRAPER_TABLE_MIN_COLS <= width <= SCRAPER_TABLE_HEADERLESS_MAX_COLS):
        return False, (f"{width} columns with no header row — outside the {SCRAPER_TABLE_MIN_COLS}"
                       f"-{SCRAPER_TABLE_HEADERLESS_MAX_COLS} range a self-describing grid occupies")
    for c in table.find_all(("td", "th")):
        if str(c.get("colspan") or "1").strip() not in ("1", "") \
                or str(c.get("rowspan") or "1").strip() not in ("1", ""):
            return False, ("the table spans cells and names no columns — layout scaffolding, not a "
                           "grid of records")
    cols: dict = defaultdict(list)
    body = 0
    for r in range(n_rows):
        cells = [grid.get((r, c)) for c in range(width)]
        if any(x is None for x in cells) or len({id(x) for x in cells}) != width:
            return False, "a row of the unnamed table does not fill every column"
        kinds = [_cell_kind(x, _text(x)) for x in cells]
        if not any(kinds):
            continue                                        # a spacer row, judged by `_table_rows`
        body += 1
        for c, k in enumerate(kinds):
            if k:
                cols[c].append(k)
    if body < SCRAPER_INDUCTION_MIN_ITEMS:
        return False, f"only {body} unnamed rows carry any value"
    dominant = []
    for c in range(width):
        ks = cols.get(c) or []
        if not ks:
            return False, f"column {c} is empty on every row"
        top, n = Counter(ks).most_common(1)[0]
        if n < _KIND_AGREE * len(ks):
            return False, (f"column {c} mixes {len(set(ks))} kinds of value ({top} on only "
                           f"{n / float(len(ks)):.0%} of its rows) — the columns describe nothing")
        dominant.append(top)
    if len(set(dominant)) < 2:
        return False, (f"every column holds the same kind of value ({dominant[0]}) — an unnamed "
                       f"grid of one kind is a layout wall, not a table of records")
    return True, ""


def _table_is_data(table, grid, n_rows, width) -> tuple[bool, str]:
    """(is a data table, why not). Every refusal here is a published contract, not a look."""
    if str(table.get("role") or "").strip().lower() in _PRESENTATION_ROLES:
        return False, 'the table declares role="presentation" — the author says it carries no data'
    if table.find("table") is not None:
        return False, "the table contains another table — a nesting this reader will not guess at"
    if width < SCRAPER_TABLE_MIN_COLS:
        return False, f"{width} column(s) — a single column is a list, not a table of records"
    chrome, why = _in_chrome(table)
    if chrome:
        return False, f"the table sits inside a region the page declares is chrome ({why})"
    hdr, labels = _header_row(table, grid, n_rows, width)
    if hdr is None:
        ok, why = _headerless_is_data(table, grid, n_rows, width)
        return (True, "") if ok else (False, why)
    named = sum(1 for x in labels if x.strip())
    if named < max(SCRAPER_TABLE_MIN_COLS, width * 0.5):
        return False, f"only {named} of {width} columns carry a name"
    # ⚠️ A COLUMN NAME IS A WORD, NOT A LETTER — and this is what separates a data table from a GRID
    # WIDGET. MEASURED on craigslist's homepage, whose only `<table>` is an event calendar: it has a
    # perfectly good all-`<th>` first row, and that row reads `S M T W T F S`. Every structural test
    # above passes, the cells are full of numbers, and reading it yields four records of nothing.
    # A calendar, a seating chart and a colour-swatch grid all label their axes with single
    # characters; a table OF RECORDS names its columns. Two substantive names is a low bar that no
    # axis-labelled grid clears and no real data table misses.
    if sum(1 for x in labels if len(x.strip()) >= 3) < 2:
        return False, (f"column names are single characters ({[x for x in labels][:8]}) — an "
                       f"axis-labelled grid widget, not a table of records")
    return True, ""


def _table_rows(table):
    """(labels, [ordered (label, value, cell) per body row]) or (None, []) when this is not data.

    ⚠️ A SECTION HEADING ROW REFUSES THE TABLE RATHER THAN BEING SKIPPED. A row that is one cell
    spanning the full width, or a second all-`<th>` row, is a SUB-HEADING: the table is several
    lists stacked in one element. Skipping those rows and returning the rest is the D5 defect —
    a partial read reported as a complete one — and there is no honest way to say which of the
    sections the page is "about". Under `_SECTION_TOLERANCE` of them the row is genuinely a stray
    (a totals line, a footnote), and it is dropped with the count DECLARED to the caller.
    """
    grid, n_rows, width = _table_grid(table)
    if not grid:
        return None, [], "the table is larger than this reader may claim completely"
    ok, why = _table_is_data(table, grid, n_rows, width)
    if not ok:
        return None, [], why
    hdr, labels = _header_row(table, grid, n_rows, width)
    if hdr is None:                          # `_table_is_data` admitted it on its columns' kinds
        hdr, labels = -1, [""] * width

    rows, dropped = [], 0
    for r in range(hdr + 1, n_rows):
        cells, seen = [], set()
        for c in range(width):
            cell = grid.get((r, c))
            if cell is None:
                cells.append((labels[c], "", None))
                continue
            if id(cell) in seen:                          # a colspan/rowspan continuation
                cells.append((labels[c], "", cell))
                continue
            seen.add(id(cell))
            cells.append((labels[c], _text(cell), cell))
        real = [x for x in cells if x[2] is not None]
        if not real:
            continue                                      # a spacer row, no cells at all
        if len(seen) <= 1 and width > 1:
            dropped += 1                                  # one cell across the row = a section head
            continue
        # ⚠️ AND A ROW WHOSE ONE FILLED CELL IS A HEADING IS A SECTION HEAD TOO. The span test above
        # only sees a heading that was MERGED across the row; the other way to write the same thing
        # is to leave the remaining cells empty, and then the row is structurally a record. MEASURED
        # on blog.rust-lang.org, whose archive interleaves 13 `<tr><td></td><td><h3>Posts in
        # 2026</h3></td></tr>` among its 384 posts: without this the reader claims 397 records, 13 of
        # which read "Posts in 2026" — the right shape and the wrong list, which is the one thing
        # this module may never do. `<h1>`-`<h6>` is the page declaring it, not an inference.
        filled = [x for x in cells if x[2] is not None and x[1].strip()]
        if len(filled) == 1 and width > 1 and filled[0][2].find(
                ("h1", "h2", "h3", "h4", "h5", "h6")) is not None:
            dropped += 1
            continue
        rows.append(cells)
    if dropped > max(2, len(rows) * 0.2):
        return None, [], (f"{dropped} of the body rows are full-width section headings — the "
                          f"element holds several tables stacked in one, not one list")
    return labels, rows, ""


def table_items(soup, report: list | None = None) -> list[dict]:
    """The page's data table, read as records. [] unless EXACTLY ONE table qualifies.

    ⚠️ "EXACTLY ONE" IS THE HONEST ANSWER TO "WHICH TABLE IS THE PAGE?", AND IT IS MEASURED. Pages
    routinely carry several qualifying tables and there is no reader-side way to know which one the
    caller wanted: peps.python.org publishes its index as ten tables sharing one header, PLUS a
    numerical index that REPEATS every row of them — so taking the biggest is a partial read,
    concatenating them all double-counts, and both answers look complete. Where the page's own
    markup does not single one out, the model gets the page.
    """
    if not SCRAPER_TABLE:
        return []
    qualifying = []
    for t in soup.find_all("table", limit=200):
        labels, rows, why = _table_rows(t)
        if labels is None or len(rows) < SCRAPER_INDUCTION_MIN_ITEMS:
            if report is not None:
                report.append({"reader": "table", "ok": False,
                               "why": why or f"only {len(rows)} body row(s)", "n": len(rows)})
            continue
        # ⚠️ EMPTINESS IS MEASURED PER CELL, NEVER PER ROW, AND GETTING THAT WRONG HID A PARTIAL
        # READ. The first version required a row to carry ~20 characters, which is a PROSE floor
        # applied to a format whose whole point is terseness: TIOBE's ranking rows read
        # `21 · Ada · 0.71%`. Three of that page's FOUR data tables were disqualified as "spacer
        # grids" for being short, exactly ONE survived, and `table_items` then reported the headline
        # top-20 as a complete read of a page that publishes fifty ranked languages — the D11 defect,
        # produced by the very filter meant to protect the "exactly one qualifies" rule from it. A
        # spacer grid is one whose CELLS ARE EMPTY, so that is what is measured.
        filled = sum(1 for row in rows for _l, v, c in row if c is not None and v.strip())
        total = sum(1 for row in rows for _l, _v, c in row if c is not None)
        if not total or filled / float(total) < 0.5:
            if report is not None:
                report.append({"reader": "table", "ok": False, "n": len(rows),
                               "why": (f"{filled} of {total} cells carry any text — a spacer grid, "
                                       f"not a table of records")})
            continue
        qualifying.append((labels, rows))
    if len(qualifying) != 1:
        if report is not None and qualifying:
            report.append({"reader": "table", "ok": False, "n": len(qualifying),
                           "why": (f"{len(qualifying)} tables qualify — the page does not say which "
                                   f"list it is, and picking one would be a partial read")})
        return []

    labels, rows = qualifying[0]
    width = max((len(r) for r in rows), default=0)
    named = any(l.strip() for l in labels)
    # ⚠️ THE DATE COLUMN IS ONLY HUNTED WHEN THE TABLE NAMES NOTHING. A named table's label is
    # already doing this job — it puts `Date: 2024-01-09` in the text AND, below, in `fields` —
    # so re-deriving it there would be guessing where the page has spoken.
    date_cols = set() if named else _date_columns(rows, width)
    out = []
    for row in rows:
        parts = [f"{l.strip()}: {v.strip()}" if l.strip() else v.strip()
                 for i, (l, v, c) in enumerate(row)
                 if c is not None and v.strip() and i not in date_cols]
        text = " · ".join(parts)
        if not text:
            # Same rule induction applies: an unreadable member means the shape is not understood,
            # and returning the others would be a short list called complete.
            if report is not None:
                report.append({"reader": "table", "ok": False, "n": len(rows),
                               "why": "a body row carries no readable cell"})
            return []
        # A `<th scope="row">` is the publisher NAMING the row — the only title here that is read
        # rather than guessed.
        title = None
        for l, v, c in row:
            if c is not None and c.name == "th" and v.strip():
                title = v.strip()
                break
        # ⚠️ WHERE A DATE COLUMN EXISTS IT IS THE ONLY PLACE THE RECORD'S DATE MAY COME FROM.
        # Scanning every cell reads a date out of PROSE: blog.rust-lang.org's row `Oct. 19 |
        # "Update on the October 15, 2018 incident on crates.io"` was dated **2018-10-15** — the
        # date of the incident the post discusses, taken from its title, while the column beside it
        # said the 19th. That was the single record of 384 that carried a date at all, so the one
        # date this reader produced for the page was the wrong one. Recognising the column is what
        # makes the fix available: the publisher put the record's date in a column, and a mention
        # inside another cell is a subject, not a timestamp.
        date = None
        scan = [(i, l, v, c) for i, (l, v, c) in enumerate(row) if c is not None
                and (not date_cols or i in date_cols)]
        for _i, l, v, c in scan:
            date = _iso_date(c.get("datetime") or "") or _iso_date(v)
            if date:
                break
        # `_iso_date`'s REFUSAL IS PRESERVED EXACTLY — the step below only reads a year the page
        # states somewhere else. `Aug. 4` alone stays unresolved; `Aug. 4` in a row whose own link
        # says `/2026/08/04/` is the publisher stating the same date twice, and it is adopted only
        # when the two AGREE. Where nothing corroborates it, absent remains the correct answer and
        # the value is still reported under its own key rather than glued onto the title.
        if date is None:
            for _i, l, v, c in scan:
                if v.strip():
                    date = _date_from_row_url(v, row)
                    if date:
                        break
        fields: dict = {}
        for i, (l, v, c) in enumerate(row):
            if c is None or not v.strip():
                continue
            key = "date" if i in date_cols else _label_field_name(l)
            if not key or key in fields:
                continue
            fields[key] = v.strip()
            if len(fields) >= SCRAPER_INDUCTION_MAX_FIELDS:
                break
        out.append({"declared_type": None, "title": title, "text": text,
                   "rating": None, "best": None, "date": date, "scale_declared": False,
                    "fields": fields or None})
    return out


# ── <dl> ─────────────────────────────────────────────────────────────────────────────────────────
def _dl_entries(dl) -> list:
    """[(terms, definitions)] in document order.

    A `<dt>` RUN followed by a `<dd>` RUN is ONE entry — that is the HTML rule, and it is what makes
    synonyms work: `<dt>colour</dt><dt>color</dt><dd>…</dd>` is one definition with two names, not
    two entries one of which has no body. The HTML 5.2 `<div>` wrapper is descended into, because
    the wrapper is presentational and the pairs inside it are the real structure.
    """
    kids = []
    for ch in dl.find_all(True, recursive=False):
        if ch.name == "div":
            kids.extend(ch.find_all(["dt", "dd"], recursive=False))
        elif ch.name in ("dt", "dd"):
            kids.append(ch)
    entries, terms, defs = [], [], []
    for el in kids:
        if el.name == "dt":
            if defs:                                       # a new term run closes the last entry
                entries.append((terms, defs))
                terms, defs = [], []
            terms.append(el)
        else:
            defs.append(el)
    if terms or defs:
        entries.append((terms, defs))
    return [(t, d) for t, d in entries if t and d]


def dl_items(soup, report: list | None = None) -> list[dict]:
    """A definition list read as term/definition records. [] unless EXACTLY ONE list qualifies.

    Same rule as `table_items`, for the same measured reason: a documentation page carries dozens of
    two-row `<dl>`s holding per-section metadata, and any one of them is a worse answer than none.
    """
    if not SCRAPER_DL:
        return []
    qualifying = []
    for dl in soup.find_all("dl", limit=400):
        chrome, why = _in_chrome(dl)
        entries = [] if chrome else _dl_entries(dl)
        if chrome or len(entries) < SCRAPER_INDUCTION_MIN_ITEMS:
            if report is not None:
                report.append({"reader": "dl", "ok": False, "n": len(entries),
                               "why": why or f"only {len(entries)} complete term/definition pair(s)"})
            continue
        lens = [len(_join_slots(_text(d) for d in defs)) for _t, defs in entries]
        if _median(lens) < SCRAPER_INDUCTION_MIN_TEXT:
            if report is not None:
                report.append({"reader": "dl", "ok": False, "n": len(entries),
                               "why": f"median definition {_median(lens)} chars — a label list, "
                                      f"not definitions"})
            continue
        qualifying.append(entries)
    if len(qualifying) != 1:
        if report is not None and qualifying:
            report.append({"reader": "dl", "ok": False, "n": len(qualifying),
                           "why": f"{len(qualifying)} definition lists qualify — the page does not "
                                  f"say which one it is"})
        return []

    if len(qualifying[0]) > MAX_CLAIMABLE_ITEMS:
        return []                       # see MAX_CLAIMABLE_ITEMS: the caller would truncate it
    terms_text = [_join_slots(_text(t) for t in ts) for ts, _d in qualifying[0]]
    # ⚠️ A `<dt>` RUN THAT IS DATES IS A DATED LIST, NOT A GLOSSARY — the SAME judgement `_date_columns`
    # makes for an unnamed table's date column, at the same `_KIND_AGREE` bar and for the same reason:
    # one date-shaped `<dt>` could be a glossary entry ABOUT a date, and a whole list of them is the
    # page describing itself. MEASURED on ecb.europa.eu/press: every one of its 10 entries came back
    # `title='7 August 2026'`, `date=None`, `fields={'term': '7 August 2026', 'definition': …}` — so
    # every record was titled with a date, none could be placed in time, and the payload claimed to be
    # a GLOSSARY, which is what `term`/`definition` mean. The real title sat mid-`text` behind the date.
    # A LIST-level decision, never a per-entry one: reading half a list as a glossary and half as a
    # diary would give one page two vocabularies.
    dated = [t for t in terms_text if _is_dateish(t)]
    is_dated = bool(terms_text) and len(dated) >= _KIND_AGREE * len(terms_text)
    out = []
    for (_terms, defs), term in zip(qualifying[0], terms_text):
        body = _join_slots(_text(d) for d in defs)
        if not body:
            return []
        if is_dated:
            # The date goes to `date` and NOT into `text` — D7's lesson, which moved 384 rust-lang
            # dates out of a title they had been glued to. `title` stays absent rather than guessed:
            # the entry's real name is somewhere inside the description, and picking a span out of it
            # would be an inference, not a reading.
            out.append({"declared_type": None, "title": None, "text": body,
                        "rating": None, "best": None, "date": _iso_date(term),
                        "scale_declared": False,
                        "fields": {k: v for k, v in (("date", term), ("description", body)) if v}
                                  or None})
            continue
        # ⚠️ THE FIELD KEYS ARE `term`/`definition`, NOT THE TERM ITSELF. Keying on the term would
        # give a 174-entry glossary 174 DIFFERENT field names, one per record — a payload no
        # consumer can index, and not what the format declares anyway. `<dt>` and `<dd>` name two
        # ROLES, the same two on every entry, and those are the names the page states.
        out.append({"declared_type": None, "title": term or None,
                    "text": (f"{term} — {body}" if term else body),
                    "rating": None, "best": None,
                    "date": _iso_date(body) if _DATE_RX.search(body) else None,
                    "scale_declared": False,
                    "fields": {k: v for k, v in (("term", term), ("definition", body)) if v}
                              or None})
    return out


# ── RSS / Atom ───────────────────────────────────────────────────────────────────────────────────
# ⚠️ TAG NAMES ARE LOWERCASED BY `html.parser`, so `<pubDate>` arrives as `pubdate` — matched in
# lower case throughout. The caller parses feeds with the same HTML parser it uses for pages, which
# is exactly how this reader will see them in production, so it is what is matched here.
_FEED_TITLE = ("title",)
_FEED_BODY = ("description", "content:encoded", "content", "summary", "subtitle")
_FEED_DATE = ("pubdate", "published", "updated", "dc:date", "date")


_MARKUPISH = re.compile(r"<(/?)(p|br|a|div|span|img|ul|ol|li|em|strong|b|i|h[1-6]|blockquote|pre|"
                        r"code|table|figure)\b[^>]*>", re.I)


def _feed_child(entry, names, reparse=None):
    """The first DIRECT child matching one of `names`. Direct only — an `<item>` may contain a
    nested `<source>` or `<media:group>` with its own `<title>`, and reading that would put another
    feed's name in this entry's text.

    ⚠️ AN RSS `<description>` CARRIES ESCAPED HTML, AND THAT IS THE FORMAT, NOT AN ANOMALY. The XML
    holds `&lt;p&gt;&lt;a href=…&gt;Comments&lt;/a&gt;&lt;/p&gt;`, so the parser correctly hands back
    a TEXT node that reads `<p><a href="https://lobste.rs/s/…">Comments</a></p>` — and that string
    went straight into `text`, i.e. into `normalized_text`, which is embedded and NER'd. MEASURED on
    lobste.rs's feed: every one of the 25 entries carried a full anchor tag. The markup is stripped
    by RE-PARSING it with the caller's own parser rather than by a regex, so a description
    containing a bare `<` in prose is mangled the same way the rest of the system would mangle it,
    not differently. Gated on the text actually looking like markup, so a plain-text description is
    passed through untouched.
    """
    for n in names:
        for ch in entry.find_all(n, recursive=False):
            v = _text(ch)
            if not v:
                continue
            if reparse is not None and _MARKUPISH.search(v):
                try:
                    v = _text(reparse(v, "html.parser"))
                except Exception:                                                # noqa: BLE001
                    pass                    # keep the raw text: noisy beats absent
            return v
    return ""


# The RSS/Atom elements that name a property of the ENTRY rather than carrying its body. A published
# vocabulary, so this is a fixed map like `_MD_*` above and not the loose slug a `<th>` gets — and it
# is deliberately short: `title`, the body and the date are already first-class columns, and `guid`,
# `id` and `comments` are plumbing rather than anything a reader of the entry wants.
_FEED_FIELDS = (("author", ("author", "dc:creator", "creator")),
                ("category", ("category",)))


def _feed_fields(entry) -> dict:
    """A syndication entry's declared per-entry properties.

    ⚠️ SEVERAL `<category>` ELEMENTS ARE ONE FIELD, JOINED — that is how RSS spells a tag list, and
    numbering them `category_2` would be a positional invention (the same rule `_assign_fields`
    applies to a repeated slot). Direct children only, for the reason `_feed_child` gives: a nested
    `<source>` carries ANOTHER feed's author, and reading it would attribute this entry to them.
    """
    out: dict = {}
    for name, tags in _FEED_FIELDS:
        vals = []
        for t in tags:
            for ch in entry.find_all(t, recursive=False):
                v = re.sub(r"\s+", " ", _text(ch)).strip()
                if v and v not in vals:
                    vals.append(v)
        if vals:
            out[name] = " · ".join(vals)
    return out


def feed_items(soup, report: list | None = None) -> list[dict]:
    """RSS `<item>` / Atom `<entry>` records. [] when the document is not a feed.

    A feed is a PUBLISHED SYNDICATION CONTRACT — the publisher handing over their list in a format
    written to be machine-read — so this needs no confidence floor beyond "is it actually a feed".
    """
    if not SCRAPER_FEED:
        return []
    rss, atom = soup.find("rss"), soup.find("feed")
    entries = []
    if rss is not None:
        entries = rss.find_all("item")
    elif atom is not None:
        entries = atom.find_all("entry")
    if not entries:
        # ⚠️ A `<channel>`/`<item>` run with no `<rss>` root is NOT accepted. An HTML page may
        # legitimately contain an element called `item` (a custom element, an Angular/Vue widget),
        # and reading those as syndication entries would claim an ordinary page as a feed.
        if report is not None:
            report.append({"reader": "feed", "ok": False, "n": 0,
                           "why": "no <rss> or <feed> root — this document is not a syndication feed"})
        return []
    if len(entries) > MAX_CLAIMABLE_ITEMS:
        return []
    # The caller's OWN BeautifulSoup class, so an escaped-HTML description is re-read by exactly the
    # parser the rest of the system uses. Taken off the object rather than imported: this module
    # deliberately constructs no parser of its own and must stay importable with nothing installed
    # beyond what the caller already had.
    reparse = getattr(soup, "__class__", None)
    if not callable(reparse):
        reparse = None
    out = []
    for e in entries:
        title = _feed_child(e, _FEED_TITLE, reparse)
        body = _feed_child(e, _FEED_BODY, reparse)
        text = _join_slots([title, body])                 # a feed usually repeats the title in the
        if not text:                                      # body; `_join_slots` states it once
            continue
        out.append({"declared_type": None, "title": title or None, "text": text,
                    "rating": None, "best": None,
                    "date": _iso_date(_feed_child(e, _FEED_DATE)), "scale_declared": False,
                    "fields": _feed_fields(e) or None})
    return out


def feed_link(soup) -> str:
    """The URL of a feed this HTML page ADVERTISES, or "".

    ⚠️ THIS RETURNS A URL AND NEVER AN ITEM, DELIBERATELY. `<link rel="alternate"
    type="application/rss+xml">` is a POINTER; reading it requires a second HTTP request, and this
    module does no I/O — it is executed by a gate with no network on purpose. Fabricating items from
    a pointer would be the worst kind of wrong answer available here. Exposed so the CALLER, which
    does have a fetcher, can follow it and hand the bytes back to `feed_items`.
    """
    for ln in soup.find_all("link", limit=200):
        rel = ln.get("rel") or []
        rel = " ".join(rel) if isinstance(rel, list) else str(rel)
        t = str(ln.get("type") or "").lower()
        if "alternate" in rel.lower() and ("rss" in t or "atom" in t) and ln.get("href"):
            return str(ln["href"]).strip()
    return ""


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# READER 5 — REPEATED-DOM-STRUCTURE INDUCTION. The general case, and the only one that can be wrong.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
def _in_chrome(el) -> tuple[bool, str]:
    """(is_chrome, why). Walks up looking for a region the page DECLARES is not its content."""
    anc, hops = el.parent, 0
    while anc is not None and getattr(anc, "name", None) and hops < 40:
        if anc.name in _CHROME_ANCESTORS:
            return True, f"<{anc.name}>"
        role = str(anc.get("role") or "").strip().lower()
        if role in _CHROME_ROLES:
            return True, f'role="{role}"'
        if str(anc.get("aria-modal") or "").strip().lower() == "true":
            return True, 'aria-modal="true"'
        if anc.has_attr("hidden") or str(anc.get("aria-hidden") or "").lower() == "true":
            return True, "hidden"
        anc, hops = anc.parent, hops + 1
    return False, ""


def _signature(el) -> tuple:
    """What makes two siblings 'the same kind of thing'.

    Tag plus class set, plus the NAMES (never the values) of any `data-*` attributes. The names are
    part of the signature because a list of `<div data-item-id=…>` with no class is still a
    declared list; the values are not, because they are exactly what differs between items.
    """
    data_keys = tuple(sorted(k for k in el.attrs if str(k).startswith("data-")))
    return (el.name, _classes(el), data_keys)


def _stable_classes(items, companions=None) -> frozenset:
    """The class tokens that name a COMPONENT, as opposed to one item's VALUE or STATE.

    ⚠️ THIS IS THE `_same_kind` FIX, ONE LEVEL DOWN, AND THE FRAGMENTATION IS AGAIN NOT
    HYPOTHETICAL. `_rel_paths` keys a slot on its EXACT class tuple, so a single per-item value class
    forges a fresh path for every distinct value and the shared-shape share collapses. MEASURED on
    real markup:
      · books.toscrape.com renders each rating as `<p class="star-rating Three">` / `Four` / `Five`.
        Twenty products, five rating values, six paths each (the `<p>` plus its five `<i>` stars) —
        30 of the page's 42 distinct paths were rating spellings, regularity **0.286**, DECLINED.
      · lobste.rs renders each topic tag as `<a class="tag tag_nix">` / `tag_editors` / `tag_video`,
        and a zero-comment link as `<a class="mobile_comments zero">`. Regularity **0.378**, DECLINED.
    Both pages are perfectly regular lists. What differs between their items is the DATA, and the
    data had been written into the key that is supposed to identify the SLOT.

    The test is the statistical one the rest of the module already uses: a token carried by at least
    `FIELD_SHARE` of the items is part of what the component IS (`star-rating`, `tag`, `story`,
    `details`); a token carried by fewer is what distinguishes one item from another (`Three`,
    `tag_nix`, `zero`, `negative_1`) and is dropped from the key.

    ⚠️ THE ASYMMETRY WITH `_same_kind` IS DELIBERATE. That one demands a strict subset, because a
    wrong merge THERE assembles a wrong LIST — items that were never one thing. A wrong merge here
    can only mislabel a FIELD SLOT inside items already agreed to be one list, and everything
    downstream (the regularity floor recomputed on the canonical paths, the container/leaf rule, the
    body threshold, `_join_slots`) still governs what is actually read. So the looser test is
    affordable here and is not affordable there.
    """
    seen: Counter = Counter()
    budget = SCRAPER_INDUCTION_MAX_ELEMENTS
    for i, it in enumerate(items):
        toks = set()
        # A companion root's OWN class is the only name it has (`<p class="blogsummary">` is a leaf),
        # so companions are counted as self+descendants where the item is counted as descendants —
        # the same asymmetry, and for the same reason, as `_item_paths`.
        roots = [(it, False)] + [(c, True) for c in (companions[i] if companions else [])]
        for root, with_self in roots:
            if with_self and root.name not in _STRUCTURAL_TAGS:
                toks.update(_classes(root))
            for el in root.find_all(True):
                budget -= 1
                if budget <= 0:
                    break
                if el.name not in _STRUCTURAL_TAGS:
                    toks.update(_classes(el))
        seen.update(toks)
        if budget <= 0:
            break
    # `max(2, …)` so a two-item group cannot make every token "stable" by arithmetic alone.
    need = max(2.0, SCRAPER_INDUCTION_FIELD_SHARE * len(items))
    return frozenset(t for t, k in seen.items() if k >= need)


def _rel_paths(item, stable: frozenset | None = None) -> dict:
    """{relative path -> element} for one item, keyed so the SAME slot in two items collides.

    The path is the chain of (tag, classes) from the item root down, plus the element's ordinal
    among its same-signature siblings — without that ordinal two `<p class="line">` in one item
    would occupy one slot and the second would be lost.

    `stable` (from `_stable_classes`) restricts the class half of each segment to the tokens that
    name the component, so a per-item value class does not forge its own slot. Passing None keeps
    the exact-class behaviour, which is what the caller wants when there is no group to learn a
    vocabulary from.

    ⚠️ CANONICALISING MAY ONLY RENAME A SLOT, NEVER MERGE TWO ELEMENTS INTO ONE. That is why the
    ordinal is computed on the CANONICAL key rather than the raw one: two siblings whose only
    difference was an unstable token still land on distinct ordinals, so neither is lost to
    `setdefault`. `_rel_paths` therefore returns the same NUMBER of slots either way — gated.
    """
    paths: dict = {}
    budget = [400]

    # ⚠️ TRUE PREORDER — DESCEND INTO A CHILD BEFORE MOVING TO ITS SIBLING. The previous walk used an
    # explicit LIFO stack that inserted ALL of a node's children before descending into any, and then
    # popped the LAST of them first, so subtrees were visited right-to-left. `_assign_roles`'s
    # docstring says "_rel_paths inserts in document order" and takes the FIRST matching slot as the
    # date and the title, and `_join_slots` assembles "in document order" — three consumers relying on
    # an ordering the walk did not provide. MEASURED on books.toscrape, whose card is
    # `<h3><a>title</a></h3>` followed by a price block containing a form: the `form > button` subtree
    # was reached BEFORE the heading, so an item read "Add to basket A Light in the …" — the action
    # control first and the title after it. Document order is what every consumer here already
    # assumes, so the walk now provides it rather than the comment claiming it does.
    def _walk(node, prefix, depth):
        if depth > 12:
            return
        groups: dict = defaultdict(int)
        for ch in node.find_all(True, recursive=False):
            if ch.name in _STRUCTURAL_TAGS:
                continue
            if budget[0] <= 0:
                return
            cls = _classes(ch)
            if stable is not None:
                cls = tuple(c for c in cls if c in stable)
            key = (ch.name, cls)
            nth = groups[key]
            groups[key] += 1
            path = prefix + ((ch.name, cls, nth),)
            paths.setdefault(path, ch)
            budget[0] -= 1
            _walk(ch, path, depth + 1)

    _walk(item, (), 0)
    return paths


def _item_paths(items, companions=None) -> list[dict]:
    """Every item's canonical slot map, learned from the group as a whole.

    ONE function so `_score_group` (which decides whether the group is regular enough to claim) and
    `induce_items` (which decides which slot holds the body) can never disagree about what the slots
    ARE. Two independent computations of the same thing is how a group passes a floor measured on
    one shape and is then read as another.

    `companions` (from `_companion_runs`) are the record's OTHER top-level elements — a card split
    across sibling elements rather than wrapped in one. They are folded into the SAME slot map, in
    document order, so every consumer downstream (`_assign_roles`, `_assign_fields`, `_join_slots`)
    sees one record and needs no knowledge that it had two roots.

    ⚠️ THE ASYMMETRY IS DELIBERATE AND IS WHAT MAKES THIS ZERO-REGRESSION. The item contributes its
    CHILDREN (`_rel_paths`, unchanged); a companion contributes ITSELF plus its children, because
    the companion is usually a leaf and its own class token is the only name it has. Walking the
    item as self+children too would add one path to every group on every page, which moves
    `_score_group`'s regularity denominator — a floor measured on one shape being re-measured on
    another, which is the failure this function exists to prevent.
    """
    stable = _stable_classes(items, companions)
    if not companions:
        return [_rel_paths(it, stable) for it in items]
    out = []
    for it, comps in zip(items, companions):
        paths = {}
        for el, is_root in _record_order(it, comps):
            if is_root:
                paths.update({p: e for p, e in _rel_paths(el, stable).items() if p not in paths})
                continue
            cls = tuple(c for c in _classes(el) if c in stable)
            key = ((el.name, cls, 0),)
            n = 0
            while key in paths:                     # never overwrite a slot the item already owns
                n += 1
                key = ((el.name, cls, n),)
            paths[key] = el
            for sub, sel in _rel_paths(el, stable).items():
                paths.setdefault(key + sub, sel)
        out.append(paths)
    return out


def _record_order(item, comps):
    """[(element, is_the_item)] for one record, in DOCUMENT order.

    `_join_slots` assembles body text in slot order and `_assign_fields` reports fields in slot
    order, and slot order is this walk's insertion order — so a summary rendered BEFORE its heading
    has to be walked before it, or the record reads backwards.
    """
    seq = [(item, True)] + [(c, False) for c in comps]
    pos = {}
    for i, (el, _r) in enumerate(seq):
        pos[i] = _doc_index(el)
    return [seq[i] for i in sorted(range(len(seq)), key=lambda i: pos[i])]


def _doc_index(el) -> int:
    """How many element siblings precede `el` under its parent. Enough to order one record's roots,
    which are siblings by construction (`_companion_runs` requires one parent)."""
    n = 0
    for sib in el.parent.find_all(True, recursive=False) if el.parent is not None else []:
        if sib is el:
            return n
        n += 1
    return n


def _companion_runs(items, min_items: int | None = None):
    """(companions, why_not) — the record's other top-level elements, or (None, reason).

    ⚠️ A RECORD IS NOT ALWAYS AN ELEMENT. `_sibling_buckets` finds runs of same-signature siblings
    and `induce_items` reads the winning run as the page's records — which is right when the card is
    wrapped, and reads HALF THE CARD when it is not. MEASURED on go.dev/blog/all, whose 273 posts are
    published as a flat alternating run under one `<div id="blogindex">`:

        <p class="blogtitle"><a>headline</a>, <span class="date">…</span><span class="author">…</span></p>
        <p class="blogsummary">…the summary…</p>          ← a SIBLING, not a descendant

    The reader claimed 273 items with the right COUNT and the wrong RECORD: **0 of 273 summaries
    appeared anywhere**, and the median item was 27 characters of truncated headline. No amount of
    slot work inside `p.blogtitle` can reach a sibling, so the boundary is what has to move.

    THE EVIDENCE IS THE PARTITION, AND IT IS THE `<dt>`/`<dd>` ARGUMENT WITHOUT THE TAG NAMES. The
    pairing is accepted only when the parent's children divide EXACTLY into equal-sized runs that
    strictly interleave — every consecutive chunk of K children contains exactly one element of each
    run, in the same order, with nothing left over. A parent that satisfies that is publishing one
    record per chunk; there is no second reading of it. Anything weaker (equal counts alone, or "the
    next sibling") pairs a list with the unrelated list beside it, so it is refused.

    ⚠️ THE INTERLEAVING EQUALITY IS A CHEAP EARLY EXIT, NOT THE LOAD-BEARING RULE — measured while
    trying to mutation-test it. On a two-column partition ANY positional irregularity necessarily
    puts an item into the COMPANION column, and the `_same_kind` column test below then refuses the
    page anyway; four separate probes were built and every one was caught by that rule instead. So
    the equality earns its place by giving the precise REASON (which the report carries), and what
    makes the pairing safe is the column test. Do not delete the column test on the grounds that the
    partition already checked the shape — it is the other way round.
    """
    need = SCRAPER_INDUCTION_MIN_ITEMS if min_items is None else min_items
    n = len(items)
    if n < need:
        return None, "too few items to establish a repeating record shape"
    parents = {id(it.parent) for it in items}
    if len(parents) != 1 or items[0].parent is None:
        return None, "the items do not share one parent, so there is no partition to read"
    parent = items[0].parent
    kids = [c for c in parent.find_all(True, recursive=False) if c.name not in _STRUCTURAL_TAGS]
    if len(kids) % n:
        return None, (f"the parent holds {len(kids)} children, which is not a whole number of "
                      f"{n}-item records")
    k = len(kids) // n
    if k < 2:
        return None, "the parent holds exactly the items — the record is already one element"
    if k > 6:
        return None, f"{k} elements per record is a container, not a split card"
    chunks = [kids[i * k:(i + 1) * k] for i in range(n)]
    # The item must occupy the SAME position in every chunk, and each chunk must hold exactly one
    # of it. That is the interleaving test stated as an equality, so a run that merely has the right
    # count cannot pass it.
    item_ids = {id(it) for it in items}
    slots = [[j for j, e in enumerate(ch) if id(e) in item_ids] for ch in chunks]
    if any(len(s) != 1 for s in slots) or len({s[0] for s in slots}) != 1:
        return None, "the items do not occupy one fixed position in every record"
    at = slots[0][0]
    if any(ch[at] is not it for ch, it in zip(chunks, items)):
        return None, "the items are not in document order within the partition"
    # Every companion column must itself be one KIND of thing, or the "partition" is a coincidence.
    for j in range(k):
        if j == at:
            continue
        col = [ch[j] for ch in chunks]
        sig0 = _signature(col[0])
        if not all(_same_kind(_signature(e), sig0) for e in col):
            return None, (f"column {j} of the partition holds more than one kind of element — "
                          f"the children repeat by accident, not by record")
        # ⚠️ THE COMPANION'S OWN TAG COUNTS. `_in_chrome` walks UP from an element, so a `<nav>` or
        # `<footer>` companion is not chrome by that test — its ANCESTORS are content. Folding a
        # `<nav>` into every record is exactly the thing the group-level rule exists to stop, so the
        # element itself is tested as well as the region it sits in.
        chrome, why = _in_chrome(col[0])
        if chrome or col[0].name in _CHROME_ANCESTORS:
            return None, ("a companion column sits in a region the page declares is chrome "
                          f"({why or '<' + col[0].name + '>'})")
    return [[e for j, e in enumerate(ch) if j != at] for ch in chunks], ""


def _same_kind(a, b) -> bool:
    """Are two sibling runs ONE list fragmented by a modifier, or two different lists?

    ⚠️ THIS IS THE D5 FIX, AND THE FRAGMENTATION IS NOT HYPOTHETICAL. `_signature` keys on the
    EXACT class tuple, so a single per-item state class splits one list into two buckets — and
    `induce_items` then took the bigger bucket and reported it as a complete read. MEASURED on real
    markup: lobsters.com renders 25 stories in one `<ol>`, 24 as `<li class="story">` and one as
    `<li class="story negative_1">` (a downvoted-score modifier). Induction returned **24 of 25**,
    with no cap and no signal. dev.to fragments the same way across feed batches.

    The rule is deliberately narrow, because over-merging is how a list of products absorbs the ads
    interleaved with it:
      · the TAG must match exactly — a different element is a different component;
      · the `data-*` attribute NAMES must match exactly — they are the component's declared
        interface, and a different set means a different component (the VALUES are what differs
        between items, which is why `_signature` never looks at them);
      · one class set must be the other PLUS a modifier — a strict subset. `col card` and `col ad`
        share `col` and neither contains the other, so they do NOT merge; `story` and
        `story negative_1` do.
    Whatever this admits is then re-verified structurally: the merged run has to pass the same shape
    floor as any other candidate, so a wrong merge is refused rather than silently claimed.
    """
    if a[0] != b[0] or a[2] != b[2]:
        return False
    ca, cb = set(a[1]), set(b[1])
    return ca == cb or ((ca & cb) and (ca <= cb or cb <= ca))


def _cluster_signature(sigs) -> tuple:
    """One representative signature for a merged cluster: the tag, the classes every fragment
    SHARES, and the data-keys (identical by construction). The shared classes are what the cluster
    is; the modifiers are what distinguished its fragments."""
    tag, data_keys = sigs[0][0], sigs[0][2]
    shared = set(sigs[0][1])
    for s in sigs[1:]:
        shared &= set(s[1])
    return (tag, tuple(sorted(shared)), data_keys)


def _sibling_buckets(soup):
    """(buckets, ordinal, truncated). Every run of same-signature element siblings, ANY size.

    ⚠️ THE FLOOR IS ON THE PARENT, NOT ON THE RUN. A bucket of one is kept when it sits among
    >= MIN_ITEMS siblings, because that single element is exactly the modifier-class fragment D5 is
    about — filtering it here (as the old `len(items) >= MIN_ITEMS` did) is what made the missing
    25th story invisible before anything could notice it was missing.

    `truncated` is a non-empty reason when the walk could not see the whole document. A reader that
    did not finish looking cannot honestly report a complete read.
    """
    out, ordinal, truncated = [], {}, ""
    budget = SCRAPER_INDUCTION_MAX_ELEMENTS
    for n, el in enumerate(soup.find_all(True)):
        ordinal[id(el)] = n
        budget -= 1
        if budget <= 0:
            truncated = (f"the document has more than {SCRAPER_INDUCTION_MAX_ELEMENTS} elements, so "
                         f"the scan could not see all of it")
            break
    small = []
    for parent in soup.find_all(True):
        if id(parent) not in ordinal:
            break                                       # past the truncation point
        kids = [c for c in parent.find_all(True, recursive=False)
                if c.name not in _STRUCTURAL_TAGS]
        if len(kids) < SCRAPER_INDUCTION_MIN_ITEMS:
            small.append(kids)                          # kept for the second pass below
            continue
        buckets: dict = defaultdict(list)
        for c in kids:
            buckets[_signature(c)].append(c)
        for sig, items in buckets.items():
            out.append((sig, items, parent))

    # ⚠️ SECOND PASS — A FRAGMENT MAY SIT UNDER A PARENT OF ITS OWN, AND THAT IS THE SAME D5 DEFECT
    # ONE LEVEL UP. The floor above skips a parent with too few children, which is cheap and right
    # for the COMMON case — but a list's odd-one-out is frequently lifted into its own wrapper
    # rather than left among its siblings, and then it is invisible before any merge can reach it.
    # MEASURED on real markup, twice, and at a scale the lobste.rs case did not reach:
    #   · svelte.dev/blog renders 103 posts — 70 `article.svelte-u4k2t` plus 32
    #     `article.feature.svelte-u4k2t` in one container, and the NEWEST post alone as
    #     `article.top.svelte-u4k2t` inside `div.container`. Induction read 102 and called it the
    #     page: the hero, which is the one post a reader most wants, was the one dropped.
    #   · bbc.com/news spreads 48 identical `IndexCardStyled` cards over three grid components,
    #     several holding only THREE cards, so a third of the page was never even collected.
    # The pass is deliberately NARROW: a small parent's child is admitted ONLY when its signature is
    # `_same_kind` as a run that ALREADY qualifies as a list on its own. So it can rejoin a fragment
    # to a list, and it can never assemble a list out of fragments — the anchor rule that refuses
    # lobste.rs's 25 lone bylines still holds, because a cluster of singletons has no qualifying run
    # to anchor on and is dropped before scoring.
    anchors = [sig for sig, items, _p in out if len(items) >= SCRAPER_INDUCTION_MIN_ITEMS]
    if anchors:
        claimed = {id(e) for _s, items, _p in out for e in items}
        for kids in small:
            for c in kids:
                if id(c) in claimed:
                    continue
                sig = _signature(c)
                if any(_same_kind(sig, a) for a in anchors):
                    out.append((sig, [c], c.parent))
    return out, ordinal, truncated


def _candidate_groups(soup):
    """(clusters, truncated). Every plausible content list, with same-kind fragments MERGED.

    A cluster is `(representative_signature, items_in_document_order, in_chrome_reason)`. Chrome
    buckets are kept as their own singleton clusters so that `_score_group` still REPORTS why they
    were refused — a page refused for the wrong reason is a page the next markup change is accepted
    for — but they never merge into a content cluster: a run that spans a dialog and the article is
    not one list, and letting it merge would move which element the chrome test reads.
    """
    buckets, ordinal, truncated = _sibling_buckets(soup)

    content, out = [], []
    for sig, items, _parent in buckets:
        chrome, why = _in_chrome(items[0])
        if chrome:
            out.append((sig, items, why))               # reported, never merged
        else:
            content.append((sig, items))

    clusters: list = []                                 # [[sigs], [items], biggest_single_run]
    for sig, items in content:
        for cl in clusters:
            if any(_same_kind(sig, s) for s in cl[0]):
                cl[0].append(sig)
                cl[1].extend(items)
                cl[2] = max(cl[2], len(items))
                break
        else:
            clusters.append([[sig], list(items), len(items)])

    # ⚠️ A CLUSTER MUST BE ANCHORED ON A RUN THAT ALREADY LOOKS LIKE A LIST. Merging exists to put a
    # modifier-class FRAGMENT back on the list it belongs to; it must not assemble a list out of
    # parts that were never one. MEASURED, and it is why this rule exists: lobsters renders one
    # `<div class="byline">` inside each of its 25 stories, so without an anchor the merge gathered
    # 25 single-instance bylines from 25 different parents into a tidy, perfectly regular "list" —
    # and induction claimed it, returning 25 items whose text was "via kevinc | caches Archive.org
    # Ghostarchive | 6 comments". The COUNT even matched the real story count, which is exactly what
    # makes that kind of wrong answer hard to see. Requiring one constituent run to reach MIN_ITEMS
    # on its own keeps the D5 merge (a 24-item run absorbing its 1-item fragment) and refuses this.
    clusters = [cl for cl in clusters if cl[2] >= SCRAPER_INDUCTION_MIN_ITEMS]

    for sigs, items, _anchor in clusters:
        uniq, seen = [], set()
        for it in items:                                # dedupe, then DOCUMENT order
            if id(it) not in seen:
                seen.add(id(it))
                uniq.append(it)
        uniq.sort(key=lambda e: ordinal.get(id(e), 1 << 30))
        out.append((_cluster_signature(sigs), uniq, ""))
    return out, truncated


def _score_group(sig, items) -> tuple[bool, str, dict]:
    """(accepted, why_not, stats). The confidence floor, as four auditable requirements."""
    tag, classes, data_keys = sig
    stats = {"n": len(items), "tag": tag,
             "classes": "/".join(classes) or "-", "data": ",".join(data_keys) or "-"}

    if tag in _STRUCTURAL_TAGS:
        return False, f"tag <{tag}> is never a content list", stats

    # R1 — COUNT. Enforced HERE rather than while collecting, because collection now keeps runs of
    # any size on purpose: a bucket of one is the modifier-class fragment `_same_kind` exists to
    # merge back in (D5), and dropping it at collection time is what made the missing item invisible
    # before anything could notice. The floor applies to the MERGED cluster, which is the thing that
    # would actually be claimed.
    if len(items) < SCRAPER_INDUCTION_MIN_ITEMS:
        return False, (f"only {len(items)} item(s) — a content list has at least "
                       f"{SCRAPER_INDUCTION_MIN_ITEMS}"), stats
    _chrome, _why = _in_chrome(items[0])
    if _chrome:
        return False, f"the group sits inside a region the page declares is chrome ({_why})", stats

    # R3 — a distinguishing SIGNATURE. Six unclassed <p> of consent-gate prose and four unclassed
    # <a> of navigation are both repeating groups; neither is a list of items, and neither carries
    # one. This single requirement is what keeps induction off consent_wall and xhr_list.
    if not classes and not data_keys:
        return False, "no shared class or data-attribute — a run of bare prose or links", stats

    # R4 — INTERNAL STRUCTURE. A real item nests an author, a date, a title, a body.
    kids = [len([c for c in it.find_all(True) if c.name not in _STRUCTURAL_TAGS]) for it in items]
    stats["median_children"] = _median(kids)
    if stats["median_children"] < SCRAPER_INDUCTION_MIN_CHILDREN:
        return False, (f"items are leaf text (median {stats['median_children']} descendant "
                       f"elements < {SCRAPER_INDUCTION_MIN_CHILDREN})"), stats

    # R5 — TEXT MASS. A run of empty spacer divs satisfies everything above.
    lens = [len(_text(it)) for it in items]
    stats["median_text"] = _median(lens)
    stats["total_text"] = sum(lens)
    if stats["median_text"] < SCRAPER_INDUCTION_MIN_TEXT:
        return False, (f"median item text {stats['median_text']} chars < "
                       f"{SCRAPER_INDUCTION_MIN_TEXT}"), stats
    if sum(1 for n in lens if n) / float(len(lens)) < 0.8:
        return False, "more than a fifth of the items carry no text at all", stats

    # R6 — REGULARITY. The items must actually be the same SHAPE, not merely the same tag+class.
    per_item = _item_paths(items)
    counts = Counter()
    for p in per_item:
        counts.update(p.keys())
    if not counts:
        return False, "items have no addressable inner structure", stats
    common = [p for p, c in counts.items() if c >= SCRAPER_INDUCTION_FIELD_SHARE * len(items)]
    stats["regularity"] = round(len(common) / float(len(counts)), 3)
    stats["fields"] = len(common)
    if stats["regularity"] < SCRAPER_INDUCTION_MIN_REGULARITY:
        return False, (f"item shapes disagree (only {stats['regularity']:.0%} of paths are "
                       f"common) — a tag+class coincidence, not a list"), stats
    return True, "", stats


# Elements that ARE an action rather than content. `_CHROME_ANCESTORS` already names `form` for the
# group-level test; this is the slot-level half of the same published contract.
_CONTROL_TAGS = frozenset({"button", "form", "input", "select", "textarea", "fieldset"})
_CONTROL_ROLES = frozenset({"button", "link", "checkbox", "radio", "switch", "menuitem", "tab",
                            "searchbox", "textbox", "slider", "spinbutton"})


def _is_control(path, per_item) -> bool:
    """Does this slot resolve to an interactive control on most of the items that carry it?

    Judged on the ELEMENTS, not on the path's class names: a `btn` class is a convention, whereas a
    `<button>` tag and `role="button"` are what HTML and WAI-ARIA say the thing IS. A `<form>`
    ANYWHERE in the path is enough — everything inside an action widget is part of that widget.
    """
    if any(tag in _CONTROL_TAGS for tag, _cls, _n in path):
        return True
    els = [pi[path] for pi in per_item if path in pi]
    if not els:
        return False
    hits = sum(1 for e in els
               if e.name in _CONTROL_TAGS
               or str(e.get("role") or "").strip().lower() in _CONTROL_ROLES)
    return hits >= 0.6 * len(els)


# ── N5: THE REST OF THE CARD ─────────────────────────────────────────────────────────────────────
# ⚠️ THE PENDULUM, AND WHY IT IS A NAMED FIELD RATHER THAN MORE BODY. D14 was the body swallowing
# the card's whole subtree ("Sergei Parfenov Sergei Parfenov Sergei Parfenov Follow Aug 7 … 9
# reactions"), and it was fixed by choosing the body from LEAF slots anchored on the longest leaf.
# That is correct and unchanged — but it left the OTHER leaves on the floor, and MEASURED across the
# real corpus that is most of the card:
#   · books.toscrape — the item became the site's own TRUNCATED anchor text ("A Light in the …") and
#     the price (£51.77) and stock line beside it were dropped. The model, which this reader
#     replaced, returned title + price + stock.
#   · go.dev/blog/all — 273 `<span class="author">` on the page, 0 in any item, on a run whose query
#     asked for authors.
# Concatenating them back into `text` reproduces D14 exactly. They are not body: a price is a FIELD,
# an author is a FIELD, and `_sanitize_item` already has a bounded, clamped home for exactly that
# (`fields`, the payload P3's prompt-driven path uses). So they go there, named.
#
# ⚠️ A NAME IS READ, NEVER POSITIONED. `field_1`/`slot_2` would be this module inventing a schema
# for markup it does not control, and a KG signal keyed on a position is worse than no signal. The
# name comes from the page's own declaration in descending authority — `itemprop` (schema.org, the
# publisher naming the property), a `data-*` attribute NAME (the component's declared interface,
# which `_signature` already trusts enough to key a group on), then a STABLE class token. Where none
# of those yields a name, the slot produces no field: under-reading is the cost this whole module is
# built to pay.
_GENERIC_DATA = frozenset({
    # Test/framework hooks and identity attributes. Every one of these names the ELEMENT rather than
    # what it holds, so it is a plausible-looking key over a value it does not describe.
    "data-testid", "data-test", "data-test-id", "data-cy", "data-qa", "data-automation-id",
    "data-id", "data-key", "data-index", "data-idx", "data-uid", "data-guid", "data-reactid",
    "data-react-root", "data-nosnippet", "data-turbo", "data-controller", "data-action",
    "data-target", "data-toggle", "data-track", "data-tracking", "data-analytics", "data-ga",
})
# ⚠️ AN ALLOWLIST, AND THE ALTERNATIVE WAS MEASURED AND ABANDONED. The first version of this rule
# went the other way — take the page's token, reject the ones that LOOK presentational (a digit, a
# `:` variant, a short list of layout words). On the corpus it produced, from dev.to alone:
#     fields = {"crayons_link": "Ali Assiri", "print_hidden": "Follow",
#               "prefix": "#", "tertiary": "3 min read"}
# Every one of those is a real, stable, digit-free class token, and every one of them names a
# DESIGN SYSTEM rather than a value. There is no structural test that separates `crayons-link` from
# `author`: both are one lowercase word the author chose. So the discriminator has to be the
# vocabulary itself, and refusing by default is what keeps this honest — a slot whose token says
# nothing we recognise produces NO field rather than a plausible-looking key over a value it does
# not describe.
#
# This is the same kind of evidence `_TITLEISH` and `_BODYISH` are already trusted for, and the
# same restraint: a soft but genuinely CROSS-SITE convention, never a per-site table. Nothing here
# names a site, a framework or a design system. Deliberately ABSENT: `text`/`body`/`content` (the
# body role owns those, and a second slot called `text` beside `text` is a trap), and `type`/`id`
# (generic enough to attach to anything).
_FIELD_VOCAB = frozenset({
    "author", "byline", "creator", "publisher", "source", "contributor", "editor",
    "price", "cost", "amount", "currency", "salary", "fee", "discount", "total", "subtotal",
    "rating", "score", "stars", "votes", "points", "likes", "reactions", "shares", "views",
    "comments", "replies", "count", "quantity", "downloads", "followers", "members",
    # `subtitle`/`tagline`/`caption` are deliberately ABSENT. They are title-adjacent, low-value as
    # a field, and MEASURED as an active liability: dev.to's byline element is
    # `class="crayons-link crayons-subtitle-2"`, so the vocabulary read the AUTHOR's name into a
    # field called `subtitle` on all 15 records. Where a design system spends a content word on a
    # layout role, the only defence is not to recognise the word.
    "summary", "excerpt", "abstract", "description", "quote",
    "title", "headline", "name", "username", "handle", "label", "term", "definition",
    "date", "published", "updated", "created", "modified", "timestamp", "deadline", "duration",
    "runtime", "time", "year", "month", "week", "day",
    "category", "topic", "tag", "tags", "keyword", "keywords", "genre", "subject", "series",
    "location", "address", "city", "country", "region", "venue", "place", "zip", "postcode",
    "status", "availability", "stock", "condition", "state", "phase", "stage",
    "sku", "isbn", "brand", "model", "version", "release", "edition", "volume", "issue",
    "language", "license", "size", "weight", "height", "width", "length", "distance", "speed",
    "email", "phone", "website", "company", "organisation", "organization", "department",
    "role", "job", "position", "level", "grade", "difficulty", "format",
    "artist", "album", "track", "director", "cast", "episode", "season", "chapter", "page",
    "calories", "ingredients", "servings", "temperature",
})
# ⚠️ SEGMENT EQUALITY ONLY — AN AFFIX MATCH WAS BUILT, MEASURED, AND DELETED. `blogsummary`,
# `postdate` and `productprice` are one word in the markup and two in the author's head, so matching
# a vocabulary word as a PREFIX or SUFFIX of a segment (with a ≥3-character remainder to stop
# `update` reading as a `date`) looks like an obvious win. Measured over the whole real corpus plus
# go.dev, it changed EXACTLY ONE field, and it was wrong: dev.to's byline carries
# `crayons-subtitle-2`, `subtitle` ends in `title`, and the remainder `sub` cleared the bound — so
# 15 records gained `fields = {"title": "Sergei Parfenov"}`, the author's name under the one key a
# consumer would trust least to be wrong. Every CORRECT field in the corpus (`price`, `availability`,
# `author`, `tag`) comes from exact segment equality. A rule whose only measured effect is its
# failure case does not ship.
_TOKEN_SPLIT_RX = re.compile(r"[-_. ]+")
_CAMEL_RX = re.compile(r"(?<=[a-z])([A-Z])")


def _class_order(el) -> tuple:
    """The element's class tokens in the AUTHOR'S order, not sorted.

    `_classes` sorts, because a signature must be order-independent — two elements whose class
    attributes differ only in order are the same component. A NAME is the opposite question: which
    of several tokens does the author consider the primary one, and the answer is the one they wrote
    first (`class="availability instock"`, `class="star-rating Three"`). Sorting that would pick
    `Three` as the name of a rating slot.
    """
    c = el.get("class") or []
    if isinstance(c, str):
        c = c.split()
    return tuple(str(x) for x in c)


def _token_segments(tok: str) -> list:
    """`index-module__JrUOsq__author` / `blogSummary` / `price_color` → comparable lowercase words.

    CSS modules emit `Component__local__hash`, so the LOCAL name is the last `__` part — the piece
    the author wrote, with the bundler's hash removed. MEASURED on nextjs.org/blog, every one of
    whose class tokens reads `index-module__JrUOsq__author`.
    """
    t = str(tok or "").strip()
    if "__" in t:
        parts = [s for s in t.split("__") if s]
        if parts:
            t = parts[-1]
    t = _CAMEL_RX.sub(r"_\1", t)
    return [s for s in _TOKEN_SPLIT_RX.split(t.lower()) if s]


def _name_from_token(tok: str) -> str | None:
    """One class/attribute token → the vocabulary word it names, or None.

    The returned name is the VOCABULARY word, not the site's spelling: `price_color`, `product-price`
    and `priceValue` all become `price`. A field key that means the same thing on every page is the
    difference between a payload a consumer can use and one it has to learn per site — and the
    normalisation is a reading, not a claim, because the page's own token contains the word.
    """
    for s in _token_segments(tok):
        if s in _FIELD_VOCAB:
            return s
    return None


def _field_name(el, stable) -> str | None:
    """This slot's name, read off the page. None when the page does not name it.

    `itemprop` is taken VERBATIM and the other two sources are not, because they are not the same
    kind of evidence: `itemprop` is the publisher naming a property in a standard vocabulary, which
    is the strongest statement about a slot's meaning this module ever gets. A `data-*` name and a
    class token are the author's private spellings, so they have to land in a word we recognise.
    """
    ip = str(el.get("itemprop") or "").split()
    if ip:
        # Split the RAW value, not `_local_name`'s output — that lowercases, which destroys the
        # camelCase boundary schema.org writes its property names on (`ratingCount` → `rating_count`,
        # not `ratingcount`).
        segs = _token_segments(re.split(r"[/#]", ip[0])[-1])
        if segs and all(re.fullmatch(r"[a-z]+", s) for s in segs):
            return "_".join(segs)
    for k in sorted(str(a) for a in el.attrs):
        if k.startswith("data-") and k not in _GENERIC_DATA:
            n = _name_from_token(k[5:])
            if n:
                return n
    for c in _class_order(el):
        if stable is not None and c not in stable:
            continue                # a per-item VALUE class (`Three`, `tag_nix`) names nothing
        n = _name_from_token(c)
        if n:
            return n
    return None


def _assign_fields(order, per_item, taken, stable):
    """[(name, [paths])] — the card's remaining named slots, in document order.

    ⚠️ A NAME CLAIMED BY SEVERAL SLOTS IS ONE FIELD ONLY WHEN THE SLOTS ARE ONE SLOT REPEATED. A
    card that renders three `<div class="author">` (nextjs.org/blog publishes 164 author chips across
    71 posts) has three slots and ONE field: numbering them `author`/`author_2` would be the
    positional invention this refuses one paragraph up, and dropping them would lose the very field
    the page repeats most, so they are joined by `_join_slots` — the same containment-aware join the
    body uses, so a fact rendered twice is stated once — in document order.

    But that is only safe because they are the SAME slot at different ordinals. Two STRUCTURALLY
    DIFFERENT slots that both resolve to one name (`price_color` and `price_old` → `price`) are
    ambiguous, and joining them would report a sale price and the price it replaced as one value.
    There is no reader-side way to know which the page means, so both are dropped.
    """
    ordered: list = []
    by_name: dict = {}
    shapes: dict = {}
    n_items = float(len(per_item)) or 1.0
    # ⚠️ A FIELD'S LEAF TEST IS ABOUT TEXT, NOT ABOUT CHILDREN, AND THE BODY'S IS NOT. The body must
    # never be a slot that CONTAINS other text slots — that is D14, and it is enforced on the plain
    # structural leaf. A field is a smaller claim, and the strict test costs real data: MEASURED on
    # books.toscrape, whose stock line is `<p class="instock availability"><i class="icon-ok"></i>In
    # stock</p>`. That decorative `<i>` makes the slot a structural container, so `availability` —
    # the second of the two fields the model used to return for this page — was dropped. A slot
    # whose only descendants are EMPTY is a leaf as far as text is concerned, and the D14 protection
    # is untouched because a slot holding another slot's text is still excluded.
    holds_text = {p for p in order
                  if sum(1 for pi in per_item if p in pi and _text(pi[p]))
                  >= SCRAPER_INDUCTION_FIELD_SHARE * n_items}
    field_leaf = [p for p in order
                  if not any(q != p and len(q) > len(p) and q[:len(p)] == p for q in holds_text)]
    for p in field_leaf:
        if p in taken:
            continue
        els = [pi[p] for pi in per_item if p in pi]
        if not els:
            continue
        # A slot that is empty on most items is a spacer or an icon, not a field the page carries.
        if sum(1 for e in els if _text(e)) < SCRAPER_INDUCTION_FIELD_SHARE * n_items:
            continue
        name = None
        for e in els[:8]:                      # the first items that carry the slot agree, or none
            name = _field_name(e, stable)
            if name:
                break
        if not name:
            continue
        shape = tuple((tag, cls) for tag, cls, _nth in p)     # the path with the ordinals dropped
        if name not in by_name:
            if len(ordered) >= SCRAPER_INDUCTION_MAX_FIELDS:
                continue
            by_name[name], shapes[name] = [], shape
            ordered.append(name)
        elif shapes[name] != shape:
            shapes[name] = None                               # ambiguous — resolved below
        by_name[name].append(p)
    return [(n, by_name[n]) for n in ordered if shapes[n] is not None]


def _assign_roles(items, per_item, common_paths):
    """Which relative path holds the title, the date, the body. By POSITION and TYPE, not by name.

    Descending authority, and the name-shaped hints are deliberately LAST:
      date  — a <time datetime=…> slot; else a slot whose text parses as a date in most items.
      title — a heading tag; else a `title`-ish class token; else the first SHORT slot in document
              order. A class token is a soft convention rather than a per-site table, which is why
              it is allowed at all, and why it ranks below the structural signal.
      body  — the slot(s) whose median text length is at least half the longest slot's. RELATIVE,
              not an absolute threshold: it is scale-free, and it is what separates a 300-char
              review body from the 34-char "42 of 47 people found this helpful" beneath it —
              chrome whose leaking into `normalized_text` is precisely the contamination that
              killed the line-range arm (§0ca P3a).
    """
    # ⚠️ AN INTERACTIVE CONTROL IS NOT CONTENT, AND HTML SAYS SO. `<button>`, `role="button"` and
    # anything inside a `<form>` are the page DECLARING an action widget — the same kind of published
    # contract as the `role="dialog"` rule that keeps induction off a consent wall, applied to a slot
    # instead of a group (`form` is already in `_CHROME_ANCESTORS` for the group test; this is the
    # missing half). MEASURED on books.toscrape: each card carries
    # `<form><button class="btn">Add to basket</button></form>`, and with the slot floor relaxed that
    # button became part of the item's `text` — chrome in `normalized_text`, which is D14 at card
    # scale. Excluded from ROLE ASSIGNMENT only: the slot still counts toward regularity, because it
    # genuinely is part of the item's shape.
    order = [p for p in common_paths if not _is_control(p, per_item)]
    med = {}
    for p in order:
        med[p] = _median([len(_text(pi[p])) for pi in per_item if p in pi])

    date_path = None
    for p in order:
        els = [pi[p] for pi in per_item if p in pi]
        if els and sum(1 for e in els if e.name == "time" and e.get("datetime")) >= 0.6 * len(els):
            date_path = p
            break
    if date_path is None:
        for p in order:
            els = [pi[p] for pi in per_item if p in pi]
            if els and sum(1 for e in els if _iso_date(_text(e))) >= 0.6 * len(els):
                date_path = p
                break

    # A CONTAINER IS NOT A FIELD. A slot that is the PREFIX of another common slot HOLDS those
    # slots; reading it yields all of their text glued together. Measured on `infinite.html`, whose
    # items carry no title at all: the first version picked `div.post-head` and produced the title
    # "quietwatt original poster 7 July 2026, 09:12" — the author, a badge and a timestamp,
    # confidently labelled as a headline.
    leaf = [p for p in order if not any(q != p and len(q) > len(p) and q[:len(p)] == p for q in order)]

    # ⚠️ THE SAME RULE HAS TO GOVERN THE BODY, AND IT DID NOT — THAT IS D14. The body was chosen
    # from ALL slots against a threshold anchored on the LONGEST slot, and the longest slot on any
    # card is the card's own outermost wrapper. Worse, the "don't double-count" filter below it
    # resolved every container/descendant pair by keeping the CONTAINER. So the body became the
    # whole subtree. MEASURED on dev.to: `text` came back as "Summer Bug Smash: Smash Stories 🐛🛹
    # Sergei Parfenov Sergei Parfenov Sergei Parfenov Follow Aug 7 <title> # devchallenge # python
    # 9 reactions Comments 4 comments 7 min read" — the author three times, the Follow button, the
    # tag chips and the reaction counts. That string is `normalized_text`, the KG's semantic input:
    # it is embedded, NER'd and topic-assigned, and it is the exact contamination that killed the
    # line-range arm (§0ca P3a) for a measured 8-15% saving. Anchoring on the longest LEAF instead
    # keeps the threshold scale-free without letting a wrapper set it.
    # ⚠️ THE ABSOLUTE FLOOR HERE IS ITS OWN KNOB, AND IT USED TO BE THE WRONG ONE. This test read
    # `SCRAPER_INDUCTION_MIN_TEXT` — a knob that means "an ITEM must carry 40 characters", a floor
    # enforced separately and correctly by R5 — and applied it to a single SLOT. That silently
    # demands the item be shaped like a REVIEW, with one long prose body, and it refused two pages
    # whose records are perfectly real and merely short:
    #   · books.toscrape.com — a product card is a title, a price and a stock line; its longest
    #     field is a 21-character title, so no slot could ever reach 40 and all 20 products were
    #     declined.
    #   · pypi.org/classifiers — 895 classifier rows whose one field is 37 characters. It missed by
    #     THREE, which is the clearest possible sign the number was measuring the wrong thing.
    # A content field is at least a short phrase; the interface labels this rule exists to keep out
    # are one or two words — `Follow` (6), `Copy` (4), `7 min read` (10), `9 reactions` (11). 16
    # sits between those populations rather than between prose and everything else, and the two
    # protections that actually stopped D14 are structural and unchanged: the candidates are LEAF
    # slots (never the card's own wrapper) and interactive controls are excluded outright.
    leaf_top = max((med[p] for p in leaf), default=0)
    body_paths = [p for p in leaf
                  if p != date_path
                  and med[p] >= max(SCRAPER_INDUCTION_MIN_SLOT_TEXT, leaf_top * 0.5)]

    title_path = None
    cands = [p for p in leaf if p not in body_paths and p != date_path and 3 <= med[p] <= 160]
    # ⚠️ THREE RULES, AND STILL NO "FIRST SHORT SLOT" FALLBACK. A heading tag is structural evidence;
    # a `title`/`headline`/`subject` class token is a soft but genuinely cross-site convention, which
    # is why it is allowed at all and why it ranks second. Beyond those we do NOT know which slot is
    # the title, and taking the first short one picks the AUTHOR on every forum layout there is.
    # `title` is provenance downstream (build_signals keeps it out of the semantic text on purpose),
    # so an absent one costs almost nothing and a wrong one is a small lie in the record.
    #
    # THE THIRD RULE IS THE ITEM'S OWN PERMALINK, and it is structural in exactly the way the first
    # two are — not "the first short slot" wearing a new name. An `<a href>` present on nearly every
    # item whose HREF is different on nearly every item is the page saying *this element identifies
    # this record*; requiring the TEXT to differ too is what separates a headline from the "Read
    # more" / "Follow" / "Comments" links that also carry per-item hrefs and always read the same.
    # MEASURED on go.dev/blog/all, whose record is `<a>headline</a>` + date + author with no heading
    # tag and no title-ish token anywhere: without this the headline — the single most identifying
    # string on the card — is the one thing the item does not carry once the summary becomes the
    # body. It ranks LAST so it can never displace a declared heading, and it is only ever offered
    # slots the body has already declined, so on books.toscrape (where the anchor IS the body) it
    # cannot fire at all.
    #
    # ⚠️ AND IT ONLY FIRES WHEN THE CARD HAS EXACTLY ONE SUCH ANCHOR — the docstring's warning about
    # picking the author was RIGHT, and the first version of this rule walked straight into it.
    # MEASURED on dev.to, whose card carries a per-item author link AND a per-item headline link,
    # both with distinct hrefs and distinct texts: the rule read `title: "Ali Assiri"`, i.e. the
    # author, on every one of the 15 records. When a card offers several links that each identify
    # something, none of them is unambiguously the record's own, and an absent title costs almost
    # nothing where a wrong one is a lie in the record.
    def _permalinks():
        # ⚠️ COUNTED OVER EVERY LEAF, NOT OVER `cands` — and that distinction is the whole rule.
        # dev.to's headline link is the BODY, so it is not a candidate; counting only candidates
        # left the author link as the sole permalink and the rule picked it. The question is how
        # many links IDENTIFY the record, not how many are still available to be a title.
        n = len(per_item)
        found = []
        for p in leaf:
            if p == date_path:
                continue
            els = [pi[p] for pi in per_item if p in pi]
            if len(els) < SCRAPER_INDUCTION_FIELD_SHARE * n:
                continue
            hrefs = {str(e.get("href") or "") for e in els if e.name == "a" and e.get("href")}
            texts = {_text(e) for e in els}
            if (len(hrefs) >= SCRAPER_INDUCTION_FIELD_SHARE * n
                    and len(texts) >= SCRAPER_INDUCTION_FIELD_SHARE * n):
                found.append(p)
        return found if len(found) == 1 else []

    def _permalink(p):
        return p in _permalinks()

    for pick in (lambda p: p[-1][0] in ("h1", "h2", "h3", "h4", "h5", "h6"),
                 lambda p: any(_TITLEISH.search(c) for c in p[-1][1]),
                 _permalink):
        hit = [p for p in cands if pick(p)]
        if hit:
            title_path = hit[0]
            break
    return title_path, date_path, body_paths, order


def _join_slots(texts) -> str:
    """Join the selected slots' text, NEVER stating the same characters twice.

    ⚠️ Real pages render the same fact in several slots for reasons that have nothing to do with
    meaning: an aria-only navigation link repeating the headline, an avatar `alt` repeating the
    byline, a profile-preview card repeating the author. Joining them blindly is where dev.to's
    "Sergei Parfenov Sergei Parfenov Sergei Parfenov" came from. Containment is checked in BOTH
    directions, so the fuller rendering of a fact REPLACES the shorter one rather than sitting next
    to it, and the result is still assembled in document order.
    """
    chunks: list = []
    for t in texts:
        t = (t or "").strip()
        if not t or any(t in c for c in chunks):
            continue
        chunks = [c for c in chunks if c not in t]
        chunks.append(t)
    return " ".join(chunks).strip()


def induce_items(soup, report: list | None = None) -> list[dict]:
    """The page's list, read out of its repeated DOM structure. [] when not confident."""
    if not SCRAPER_INDUCTION:
        return []
    groups, truncated = _candidate_groups(soup)
    if truncated:
        # ⚠️ EITHER THE WHOLE LIST OR NOTHING. We stopped looking before the end of the document, so
        # anything found might be a fragment — and a fragment reported as a complete read is the D5
        # defect. The model gets the page, which is what happened before this reader existed.
        if report is not None:
            report.append({"sig": None, "ok": False, "why": truncated, "n": 0, "tag": "-",
                           "classes": "-", "data": "-"})
        return []

    accepted = []
    for sig, items, _why_chrome in groups:
        ok, why, stats = _score_group(sig, items)
        if report is not None:
            report.append({"sig": sig, "ok": ok, "why": why, **stats})
        if not ok:
            continue
        if len(items) > MAX_CLAIMABLE_ITEMS:
            # The old code sliced to the cap inside `_candidate_groups` and returned the slice as if
            # it were the page. Nothing downstream could tell a capped read from a complete one, so
            # the honest answer is to decline the PAGE — not just this group, because a list this
            # large IS the page's content and claiming some smaller sidebar list instead would be a
            # different way of answering the wrong question.
            if report is not None:
                report.append({"sig": sig, "ok": False, "n": len(items), "tag": sig[0],
                               "classes": "/".join(sig[1]) or "-", "data": "/".join(sig[2]) or "-",
                               "why": (f"{len(items)} items exceeds the {MAX_CLAIMABLE_ITEMS} cap "
                                       f"— cannot be read completely")})
            return []
        accepted.append((stats["total_text"], len(items), sig, items))
    if not accepted:
        return []
    # THE PAGE'S CONTENT LIST IS ITS BIGGEST BLOCK OF TEXT. Two lists can both pass the floor (a
    # sidebar of related links beside the reviews); the one carrying the page's prose is the one
    # the reader came for.
    accepted.sort(key=lambda t: (t[0], t[1]), reverse=True)
    _total, _n, _sig, items = accepted[0]

    # ⚠️ THE PAIRING IS ATTEMPTED, THEN VERIFIED, AND A FAILURE COSTS NOTHING. The unpaired read is
    # today's behaviour, so the merged shape has to earn its place against the SAME regularity floor
    # any group does — otherwise a page whose partition happens to line up would be read on a shape
    # nothing ever measured.
    companions, why_pair = _companion_runs(items)
    if companions:
        merged = _item_paths(items, companions)
        _c = Counter()
        for p in merged:
            _c.update(p.keys())
        reg = (len([p for p, c in _c.items() if c >= SCRAPER_INDUCTION_FIELD_SHARE * len(items)])
               / float(len(_c))) if _c else 0.0
        if reg < SCRAPER_INDUCTION_MIN_REGULARITY:
            if report is not None:
                report.append({"sig": _sig, "ok": False, "n": len(items), "tag": _sig[0],
                               "classes": "/".join(_sig[1]) or "-", "data": "/".join(_sig[2]) or "-",
                               "why": (f"the sibling partition merges into a shape whose paths agree "
                                       f"only {reg:.0%} of the time — read unpaired instead")})
            companions = None
        elif report is not None:
            report.append({"sig": _sig, "ok": True, "n": len(items), "tag": _sig[0],
                           "classes": "/".join(_sig[1]) or "-", "data": "/".join(_sig[2]) or "-",
                           "why": (f"the record spans {len(companions[0]) + 1} sibling elements — "
                                   f"paired, regularity {reg:.0%}")})
    elif report is not None and why_pair:
        report.append({"sig": _sig, "ok": True, "n": len(items), "tag": _sig[0],
                       "classes": "/".join(_sig[1]) or "-", "data": "/".join(_sig[2]) or "-",
                       "why": f"read as one element per record ({why_pair})"})

    per_item = _item_paths(items, companions)
    counts = Counter()
    for p in per_item:
        counts.update(p.keys())
    common = [p for p in per_item[0] if counts[p] >= SCRAPER_INDUCTION_FIELD_SHARE * len(items)]
    for p in counts:                                  # slots absent from item 0 but common overall
        if p not in common and counts[p] >= SCRAPER_INDUCTION_FIELD_SHARE * len(items):
            common.append(p)
    title_path, date_path, body_paths, order = _assign_roles(items, per_item, common)
    field_specs = _assign_fields(order, per_item,
                                 set(body_paths) | {title_path, date_path}, _stable_classes(items, companions))

    glyph_best = _glyph_scale(items)
    out = []
    for it, paths in zip(items, per_item):
        title = _slot_text(paths[title_path]) if title_path and title_path in paths else ""
        body = _join_slots(_slot_text(paths[p]) for p in body_paths if p in paths)
        if not body and body_paths and title and all(p in paths for p in body_paths):
            # ⚠️ A SLOT THAT IS PRESENT AND BLANK IS NOT AN UNREADABLE SHAPE. The refusal below is
            # for an item MISSING the slot — then we do not know what this record is. Here the slot
            # resolved and the publisher left it empty, which is a fact about the page, not a fact
            # about our reading of it. MEASURED on go.dev/blog/all: 2 of 273 posts ship
            # `<p class="blogsummary">\n</p>`, and refusing on that returned NOTHING for a page whose
            # other 271 records are perfectly read — 273 records lost to 2 blank summaries.
            # The fallback is the TITLE slot, a single identified leaf: it is not the re-read of the
            # item's whole subtree that D14 was, and it cannot reach a wrapper, a control or chrome.
            body = title
        if not body:
            # ⚠️ NO BODY SLOT ON THIS ITEM MEANS THE GROUP'S SHAPE IS NOT UNDERSTOOD, so the whole
            # group is refused. The two things this replaced were each a way of being quietly wrong:
            # skipping the item returned a list SHORTER than the one on the page and called it
            # complete (D5 again, one item at a time), and the fallback it sat under re-read the
            # item's entire subtree — the author line, the rating glyphs and the "N people found
            # this helpful" chrome — which is D14 exactly. MEASURED across all three corpora (189
            # items) this path fired ZERO times, so refusing costs nothing observed and removes the
            # last route by which a whole card could reach `normalized_text`.
            if report is not None:
                report.append({"sig": _sig, "ok": False, "n": len(items), "tag": _sig[0],
                               "classes": "/".join(_sig[1]) or "-", "data": "/".join(_sig[2]) or "-",
                               "why": "an item has no readable body slot — the group's shape is "
                                      "not understood"})
            return []
        if _is_unrendered_markup(body):
            # ⚠️ THE GROUP IS REFUSED, NOT THE ITEM — the same rule the body refusal above states, for
            # the same reason: dropping the directive entries would return a list SHORTER than the one
            # on the page and call it complete, which is D5 one item at a time. A page whose repeated
            # shape holds template directives is a page whose content did not render, so there is no
            # list here to read; the model gets it, which is what happened before this reader existed.
            # ⚠️ HONEST COST: were a page to publish real records AND a directive block in ONE group,
            # this would decline the real ones too. That is the safe direction (declining is always
            # allowed; claiming wrongly never is), and it is not observed — MEASURED over all 84 pages
            # of both corpora it fires on exactly one, fr.wikinews.org. There, 6 of the 7 items are the
            # bare directive and the 7th appends `→ Voir plus`, which the anchored rule declines: per-
            # ITEM refusal would have kept that one and called the page a one-article list. Refusing
            # the group is what turns 7 wrong records into 0 rather than into 1.
            if report is not None:
                report.append({"sig": _sig, "ok": False, "n": len(items), "tag": _sig[0],
                               "classes": "/".join(_sig[1]) or "-", "data": "/".join(_sig[2]) or "-",
                               "why": "an item's text is an unrendered template directive, not "
                                      "content — the page's list did not render"})
            return []
        rating, best = _rating_and_scale(it)
        if rating is not None and best is None:
            best = glyph_best                         # None when the glyphs cannot state it
        date = ""
        if date_path and date_path in paths:
            el = paths[date_path]
            date = _iso_date(el.get("datetime") or "") or _iso_date(_text(el)) or ""
        fields = {}
        for _name, _ps in field_specs:
            v = _join_slots(_slot_text(paths[p]) for p in _ps if p in paths)
            if v:
                fields[_name] = v
        out.append({"declared_type": None, "title": title or None, "text": body,
                    "rating": rating, "best": best, "date": date or None,
                    "scale_declared": best is not None, "fields": fields or None})
    return out


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# The shape readers, in descending authority. `feed` first because a syndication document IS a
# published contract; then the two HTML structures that name their own parts; then the inference.
_SHAPE_CHAIN = (("feed", feed_items), ("table", table_items), ("dl", dl_items))


def shape_items(soup, report: list | None = None) -> tuple[list[dict], str]:
    """(items, the name of the reader that produced them) — ("", []) when none applies.

    The TRUE reader name, which `deterministic_items("induction")` cannot return: the ladder in
    `ai_web_scraper` knows three names for this module and labels everything from the last of them
    `induction`. Provenance matters (a `<th>`-named table is not an inference about markup), so the
    honest name is available here for anything that wants it — the gate grades per reader through
    this, and the ladder's owner can wire the names directly.
    """
    for name, fn in _SHAPE_CHAIN:
        try:
            got = fn(soup, report=report)
        except Exception:                                                        # noqa: BLE001
            continue                    # a reader that fails costs the SAVING, never the page
        if len(got) >= SCRAPER_INDUCTION_MIN_ITEMS:
            return got, name
    got = induce_items(soup, report=report)
    return (got, "induction") if got else ([], "")


def deterministic_items(soup, reader: str, report: list | None = None) -> list[dict]:
    """One reader by name. Raw field dicts — the CALLER maps types, derives sentiment, and applies
    the C1 contract, so the vocabulary and the contract that ship are the scraper's, not a copy.

    ⚠️ `"induction"` RUNS THE WHOLE SHAPE CHAIN, not only DOM induction, because that name is the
    only rung of the ladder these readers can reach from here (see the section header above). The
    individual names are honoured too, so the ladder's owner can promote each to its real rung —
    `feed` and `table` and `dl` all outrank the hydration payload they currently sit beneath.

    ⚠️ `report` IS N3, AND IT IS THE WHOLE POINT OF HAVING WRITTEN THOSE REASONS. Every reader below
    already produces an exact, per-group account of why it declined — *"no `<thead>` and no all-`<th>`
    first row"*, *"item shapes disagree (only 14% of paths are common)"*, *"an item has no readable
    body slot"* — and this function, the ONLY entry point `ai_web_scraper` calls, discarded all of
    it. A page that fell through to the model was therefore indistinguishable from a page with no
    records, so the one question worth asking of a 42-page run ("*why* did these 40% go to the
    model?") had no answer anywhere. Pass a list and it comes back filled; pass nothing and the
    behaviour is byte-identical to before.
    """
    if reader == "microdata":
        got = microdata_items(soup)
    elif reader == "rdfa":
        got = rdfa_items(soup)
    elif reader == "table":
        return table_items(soup, report=report)
    elif reader == "dl":
        return dl_items(soup, report=report)
    elif reader == "feed":
        return feed_items(soup, report=report)
    elif reader == "induction":
        return shape_items(soup, report=report)[0]
    else:
        return []
    if report is not None and not got:
        # These two walk attributes rather than shapes, so there is no per-group account to give:
        # either the page declares subjects in that vocabulary or it does not.
        report.append({"reader": reader, "ok": False, "n": 0,
                       "why": ("no schema.org subjects are declared in this vocabulary "
                               f"({'itemscope/itemtype' if reader == 'microdata' else 'typeof'})")})
    return got


READERS = ("microdata", "rdfa", "feed", "table", "dl", "induction")
