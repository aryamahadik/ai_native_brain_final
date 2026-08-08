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
SCRAPER_INDUCTION_MIN_CHILDREN = int(os.getenv("SCRAPER_INDUCTION_MIN_CHILDREN", "2"))
# A field is a relative path that resolves on at least this share of the group's items. Below it
# the "group" is a coincidence of tag+class rather than a list of the same thing.
SCRAPER_INDUCTION_FIELD_SHARE = float(os.getenv("SCRAPER_INDUCTION_FIELD_SHARE", "0.6"))
SCRAPER_INDUCTION_MIN_REGULARITY = float(os.getenv("SCRAPER_INDUCTION_MIN_REGULARITY", "0.5"))
# Bound the walk. An exhausted infinite feed (P7) can carry thousands of items, and this runs on
# the page's critical path.
SCRAPER_INDUCTION_MAX_ELEMENTS = int(os.getenv("SCRAPER_INDUCTION_MAX_ELEMENTS", "60000"))
SCRAPER_INDUCTION_MAX_ITEMS = int(os.getenv("SCRAPER_INDUCTION_MAX_ITEMS", "2000"))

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
_MONTH_ALT = ("january|february|march|april|may|june|july|august|september|october|november|"
              "december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec")
_WORD_DATE_RX = re.compile(
    rf"\b(?:(?P<d1>\d{{1,2}})\s*(?:st|nd|rd|th)?\s+(?P<mon>{_MONTH_ALT})|"
    rf"(?P<mon2>{_MONTH_ALT})\s+(?P<d2>\d{{1,2}})\s*(?:st|nd|rd|th)?)"
    rf",?\s+(?P<y>\d{{4}})\b", re.I)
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


def _text(el) -> str:
    """Visible text of an element with script/style removed, whitespace collapsed.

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
            parent = getattr(node, "parent", None)
            skip = False
            while parent is not None and getattr(parent, "name", None):
                if parent.name in ("script", "style", "noscript", "template"):
                    skip = True
                    break
                parent = parent.parent
            if not skip:
                parts.append(str(node))
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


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
    downstream can tell a guess from a reading. Only the two forms that name their month are read.
    """
    s = str(s or "")
    m = _DATE_RX.search(s)
    if m:
        return m.group(0)
    m = _WORD_DATE_RX.search(s)
    if m:
        d = m.group("d1") or m.group("d2")
        mon, y = (m.group("mon") or m.group("mon2")), m.group("y")
        mi = _MONTHS.get(mon[:3].lower())
        if d and mi:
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


def _subject_props(root, scope_attr: str, prop_attr: str, depth: int = 0) -> dict:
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
    return props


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
        props = _subject_props(root, scope_attr, prop_attr)
        body = ""
        for k in _MD_BODY_PROPS:
            v = props.get(k)
            if isinstance(v, str) and len(v.strip()) >= 20:
                body = v.strip()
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
                break
        if rating is None:                       # a flat `ratingValue` with no wrapper
            rating = _num(props.get("ratingvalue"))
            best = best if best is not None else _num(props.get("bestrating"))
        date = ""
        for k in _MD_DATE_PROPS:
            v = props.get(k)
            if isinstance(v, str) and v.strip():
                date = v.strip()
                break
        out.append({"declared_type": declared, "title": title or None, "text": body,
                    "rating": rating, "best": best, "date": (date or "")[:10] or None})
    return out


def microdata_items(soup) -> list[dict]:
    return _semantic_items(soup, "itemscope", "itemtype", "itemprop") if SCRAPER_MICRODATA else []


def rdfa_items(soup) -> list[dict]:
    return _semantic_items(soup, "typeof", "typeof", "property") if SCRAPER_RDFA else []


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


def _rel_paths(item) -> dict:
    """{relative path -> element} for one item, keyed so the SAME slot in two items collides.

    The path is the chain of (tag, classes) from the item root down, plus the element's ordinal
    among its same-signature siblings — without that ordinal two `<p class="line">` in one item
    would occupy one slot and the second would be lost.
    """
    paths, stack = {}, [(item, ())]
    seen = 0
    while stack and seen < 400:
        node, prefix = stack.pop()
        groups: dict = defaultdict(int)
        for ch in node.find_all(True, recursive=False):
            if ch.name in _STRUCTURAL_TAGS:
                continue
            key = (ch.name, _classes(ch))
            nth = groups[key]
            groups[key] += 1
            path = prefix + ((ch.name, _classes(ch), nth),)
            paths.setdefault(path, ch)
            seen += 1
            stack.append((ch, path))
    return paths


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
    for parent in soup.find_all(True):
        if id(parent) not in ordinal:
            break                                       # past the truncation point
        kids = [c for c in parent.find_all(True, recursive=False)
                if c.name not in _STRUCTURAL_TAGS]
        if len(kids) < SCRAPER_INDUCTION_MIN_ITEMS:
            continue
        buckets: dict = defaultdict(list)
        for c in kids:
            buckets[_signature(c)].append(c)
        for sig, items in buckets.items():
            out.append((sig, items, parent))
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
    per_item = [_rel_paths(it) for it in items]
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
    order = list(common_paths)                       # _rel_paths inserts in document order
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
    leaf_top = max((med[p] for p in leaf), default=0)
    body_paths = [p for p in leaf
                  if p != date_path and med[p] >= max(SCRAPER_INDUCTION_MIN_TEXT, leaf_top * 0.5)]

    title_path = None
    cands = [p for p in leaf if p not in body_paths and p != date_path and 3 <= med[p] <= 160]
    # ⚠️ TWO RULES, AND NO "FIRST SHORT SLOT" FALLBACK. A heading tag is structural evidence; a
    # `title`/`headline`/`subject` class token is a soft but genuinely cross-site convention, which
    # is why it is allowed at all and why it ranks second. Beyond those we do NOT know which slot is
    # the title, and taking the first short one picks the AUTHOR on every forum layout there is.
    # `title` is provenance downstream (build_signals keeps it out of the semantic text on purpose),
    # so an absent one costs almost nothing and a wrong one is a small lie in the record.
    for pick in (lambda p: p[-1][0] in ("h1", "h2", "h3", "h4", "h5", "h6"),
                 lambda p: any(_TITLEISH.search(c) for c in p[-1][1])):
        hit = [p for p in cands if pick(p)]
        if hit:
            title_path = hit[0]
            break
    return title_path, date_path, body_paths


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
        if len(items) > SCRAPER_INDUCTION_MAX_ITEMS:
            # The old code sliced to the cap inside `_candidate_groups` and returned the slice as if
            # it were the page. Nothing downstream could tell a capped read from a complete one, so
            # the honest answer is to decline the PAGE — not just this group, because a list this
            # large IS the page's content and claiming some smaller sidebar list instead would be a
            # different way of answering the wrong question.
            if report is not None:
                report.append({"sig": sig, "ok": False, "n": len(items), "tag": sig[0],
                               "classes": "/".join(sig[1]) or "-", "data": "/".join(sig[2]) or "-",
                               "why": (f"{len(items)} items exceeds the {SCRAPER_INDUCTION_MAX_ITEMS}"
                                       f" cap — cannot be read completely")})
            return []
        accepted.append((stats["total_text"], len(items), sig, items))
    if not accepted:
        return []
    # THE PAGE'S CONTENT LIST IS ITS BIGGEST BLOCK OF TEXT. Two lists can both pass the floor (a
    # sidebar of related links beside the reviews); the one carrying the page's prose is the one
    # the reader came for.
    accepted.sort(key=lambda t: (t[0], t[1]), reverse=True)
    _total, _n, _sig, items = accepted[0]

    per_item = [_rel_paths(it) for it in items]
    counts = Counter()
    for p in per_item:
        counts.update(p.keys())
    common = [p for p in per_item[0] if counts[p] >= SCRAPER_INDUCTION_FIELD_SHARE * len(items)]
    for p in counts:                                  # slots absent from item 0 but common overall
        if p not in common and counts[p] >= SCRAPER_INDUCTION_FIELD_SHARE * len(items):
            common.append(p)
    title_path, date_path, body_paths = _assign_roles(items, per_item, common)

    glyph_best = _glyph_scale(items)
    out = []
    for it, paths in zip(items, per_item):
        body = _join_slots(_text(paths[p]) for p in body_paths if p in paths)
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
        rating, best = _rating_and_scale(it)
        if rating is not None and best is None:
            best = glyph_best                         # None when the glyphs cannot state it
        title = _text(paths[title_path]) if title_path and title_path in paths else ""
        date = ""
        if date_path and date_path in paths:
            el = paths[date_path]
            date = _iso_date(el.get("datetime") or "") or _iso_date(_text(el)) or ""
        out.append({"declared_type": None, "title": title or None, "text": body,
                    "rating": rating, "best": best, "date": date or None,
                    "scale_declared": best is not None})
    return out


# ══════════════════════════════════════════════════════════════════════════════════════════════════
def deterministic_items(soup, reader: str) -> list[dict]:
    """One reader by name. Raw field dicts — the CALLER maps types, derives sentiment, and applies
    the C1 contract, so the vocabulary and the contract that ship are the scraper's, not a copy."""
    if reader == "microdata":
        return microdata_items(soup)
    if reader == "rdfa":
        return rdfa_items(soup)
    if reader == "induction":
        return induce_items(soup)
    return []


READERS = ("microdata", "rdfa", "induction")
