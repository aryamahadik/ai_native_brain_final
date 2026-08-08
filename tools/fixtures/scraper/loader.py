"""The scraper fixture corpus: one loader, one expectation table, no magic numbers.

    python3 -m tools.fixtures.scraper.loader              # print the table
    python3 -m tools.fixtures.scraper.loader --regenerate # emit a paste-ready _DECLARED block

WHAT THIS IS FOR. Phase 0 of the scraper rebuild gates behaviour against a fixed corpus of saved
pages. Every later phase asks the same question — "how many items should this page yield, and does
it paginate?" — and the wrong way to answer it is to write `assert len(items) == 12` in each test.
That number then lives in N places, means nothing to a reader, and rots silently the first time
somebody edits a fixture. Here it lives once, next to the file it describes, WITH THE RULE THAT
PRODUCED IT.

HOW ROT IS PREVENTED, and why the table is frozen rather than derived on the fly. `_DECLARED` is a
hand-frozen snapshot; `derive()` re-parses the real bytes; `verify_expectations()` compares them.
Deriving at import time instead would be VACUOUS — the table would agree with the parse by
construction, and could never fail. (This repo has been bitten by exactly that shape: a check that
passes because it compares a thing to itself. See CLAUDE.md §0bw.)

The counts are not bare integers either: each carries the NAME OF THE RULE that counted it
(`items_rule`), so "12" reads as "12 elements matching [data-item]". If a fixture is edited such
that a different rule wins, that is reported as a failure even when the count is unchanged — the
page now means something different to a scraper.

⚠️ PARSER CHOICE IS LOAD-BEARING. ai_web_scraper.py parses with `BeautifulSoup(html,
"html.parser")` at every one of its three call sites (lines 723, 760, 1258). Parsers disagree about
malformed markup — lxml silently repairs some things html.parser does not, and vice versa — so a
loader on a different parser would describe a document the scraper never sees, and the expectation
table would be a confident description of the wrong thing. PARSER is pinned to match, and a gate
should assert that pin against the scraper source rather than trusting this comment.

⚠️ THIS MODULE MUST NEVER IMPORT ai_web_scraper. That module calls sys.exit(1) at import time when
selenium_driverless is absent (ai_web_scraper.py:32-37), so importing it would take the whole gate
down with an exit code that looks like a test failure. Nothing here needs it: fixtures are bytes on
disk, and the expectations are properties of those bytes.

NO NETWORK, NO BROWSER, NO DB. The fixtures are literal example.com / RFC-2606 URLs that are never
resolved, so nothing here can touch DNS.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

DIR = Path(__file__).resolve().parent

# Must equal what ai_web_scraper.py uses. See the module docstring.
PARSER = "html.parser"

# `expected_items` is deliberately tri-state:
#   int      → asserted
#   None     → deliberately NOT asserted (the page has no item list: a consent wall, a block page)
#   PENDING  → never frozen. Reported as a FAILURE, not skipped, so an unfrozen row can never be
#              mistaken for a passing one.
PENDING = "PENDING"


class FixtureMissing(FileNotFoundError):
    """Raised by load()/load_soup()/load_json() for a fixture that is not on disk.

    The TABLE path (FIXTURES, verify_expectations, __main__) never raises — a corpus that is still
    being written reports MISSING and keeps going. Direct loads raise by default because a caller
    asking for bytes wants a named error at the point of the mistake, not a None that fails three
    frames later. Pass missing_ok=True for the soft form.
    """


# ══════════════════════════════════════════════════════════════════════════════════════════════
# THE FROZEN TABLE
#
# `kind`, `notes` and the file list are authored by hand. Every measurable field is FROZEN FROM A
# REAL PARSE (`--regenerate`), never guessed — a guessed expectation is worse than none, because it
# looks like knowledge.
#
# Fields
#   path                  file name inside this directory
#   kind                  static | loadmore | infinite | virtualised | structured | consent |
#                         blocked | headers
#   expected_items        items THIS PAGE represents (int | None | PENDING). None = the page has no
#                         item list at all, which is a real answer for a consent wall or a block.
#   items_rule            which rule produced it: 'declared' (the fixture's own data-expect-items),
#                         'jsonld-itemlist', 'nextdata', 'responses', or a DOM rule from _DOM_RULES
#   dom_items             how many item elements are actually IN THE DOM right now
#   dom_rule              which _DOM_RULES entry produced dom_items
#   total_items           items in the WHOLE collection, when the page states one. THE GAP BETWEEN
#                         expected_items AND total_items IS THE POINT OF THIS CORPUS: loadmore
#                         renders 10 of 34, infinite 10 of 60, virtualised 5 of 40. A scraper that
#                         reports expected_items and calls the page done is the bug being hunted.
#   pagination_shape      the fixture's own data-pagination-shape — what kind of page this is
#   jsonld_items          entries the JSON-LD ItemList ACTUALLY carries, independent of the DOM
#   jsonld_declared       that list's self-reported numberOfItems. Separate from jsonld_items on
#                         purpose: they can disagree, and reporting max() of the two hid a deleted
#                         entry completely. A disagreement is now a reported failure.
#   nextdata_items        rows in the __NEXT_DATA__ hydration payload, independent of the DOM
#   http_status           status this fixture is pretending to have returned (from the header file)
#   header_link_next      the next URL advertised in the Link header, which a DOM-only crawler
#                         cannot see. On the headers fixture itself this is a COUNT of such URLs.
#   has_next_anchor       a real next-page link exists (rel=next, or a "Next"-labelled <a href>)
#   has_loadmore_control  a JS control that appends to THIS page (no usable href)
#   has_jsonld            at least one <script type="application/ld+json"> that PARSES
#   has_nextdata          a <script id="__NEXT_DATA__"> that PARSES
#   has_consent_control   an accept/agree button — the thing that gates the real content
#   has_block_signal      bot-wall markers (Cloudflare interstitial, "Access denied", …)
#
# has_consent_control / has_block_signal exist so the consent and blocked fixtures — whose
# expected_items is legitimately None — still carry a positive assertion. Without them those two
# rows would be checked for nothing at all while printing "ok".
# ══════════════════════════════════════════════════════════════════════════════════════════════
_DECLARED: dict[str, dict] = {
    'static_page1': {
        "path": 'static_page1.html', "kind": 'static',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 28, "pagination_shape": 'static-query-param',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": 'https://reviews.example.com/atlas-studio-headphones/reviews?page=2',
        "has_next_anchor": True, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'Page 1 of a plain <a href> paginated list. The baseline every other kind is measured against.',
    },
    'static_page2': {
        "path": 'static_page2.html', "kind": 'static',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 28, "pagination_shape": 'static-query-param',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": 'https://reviews.example.com/atlas-studio-headphones/reviews?page=3',
        "has_next_anchor": True, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'Page 2. Middle of the chain: must carry BOTH a prev and a next link without the crawler walking backwards forever.',
    },
    'static_page3': {
        "path": 'static_page3.html', "kind": 'static',
        "expected_items": 8, "items_rule": 'declared',
        "dom_items": 8, "dom_rule": 'data-item-id',
        "total_items": 28, "pagination_shape": 'static-query-param-last',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'Last page. has_next_anchor must be False — this is the termination condition, and a crawler that misreads it either stops early or loops.',
    },
    'loadmore': {
        "path": 'loadmore.html', "kind": 'loadmore',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 34, "pagination_shape": 'load-more-button',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": True,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": "A 'Load more' button with no usable href. Maps to the scraper's `load_more` pagination type: there is no next URL to resolve, so a link-following crawler sees one page and calls it complete.",
    },
    'infinite': {
        "path": 'infinite.html', "kind": 'infinite',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 60, "pagination_shape": 'infinite-scroll',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": "Scroll-triggered append: no button and no link. The scraper's `infinite_scroll` type — nothing in the static HTML reveals the rest of the list.",
    },
    'virtualised': {
        "path": 'virtualised.html', "kind": 'virtualised',
        "expected_items": 5, "items_rule": 'declared',
        "dom_items": 5, "dom_rule": 'data-item-id',
        "total_items": 40, "pagination_shape": 'virtualised-window',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'Windowed list: the DOM holds a 5-row window of a 40-item list, and the window starts at index 14 — so items exist BOTH above and below it and neither end of the list is reachable by scrolling one direction. expected_items is the window; total_items is the truth. A scraper reading the DOM reports 5 with no error anywhere, which is the failure this fixture exists to catch.',
    },
    'jsonld': {
        "path": 'jsonld.html', "kind": 'structured',
        "expected_items": 12, "items_rule": 'declared',
        "dom_items": 12, "dom_rule": 'data-item-id',
        "total_items": 12, "pagination_shape": 'single-page-structured-data',
        "jsonld_items": 12, "jsonld_declared": 12, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": True, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'schema.org ItemList in <script type=application/ld+json>. The full truth is in the payload, free and exact, without an LLM touching the markup.',
    },
    'nextdata': {
        "path": 'nextdata.html', "kind": 'structured',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 26, "pagination_shape": 'hydration-payload-cursor',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": 10,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": True,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'Next.js __NEXT_DATA__ hydration payload — same shape of win as jsonld, different carrier, and very common on the commercial pages this scraper targets.',
    },
    'consent_wall': {
        "path": 'consent_wall.html', "kind": 'consent',
        "expected_items": None, "items_rule": 'n/a',
        "dom_items": 0, "dom_rule": 'none',
        "total_items": None, "pagination_shape": 'consent-interstitial',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": True, "has_block_signal": False,
        "notes": 'Cookie/consent interstitial over the real content. Extracting from it yields fluent text about cookie policy — a success-shaped failure, which is the worst kind. expected_items is None: there is no item list to get right.',
    },
    'blocked_cloudflare': {
        "path": 'blocked_cloudflare.html', "kind": 'blocked',
        "expected_items": None, "items_rule": 'n/a',
        "dom_items": 0, "dom_rule": 'none',
        "total_items": None, "pagination_shape": 'bot-interstitial',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 403, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": True,
        "notes": "Bot interstitial. Must be DETECTED, never extracted: the run has to report 'we were blocked', not zero items, or a wall reads as an empty site.",
    },
    'loadmore_live': {
        "path": 'loadmore_live.html', "kind": 'loadmore',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 30, "pagination_shape": 'load-more-button-live',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": True,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "dynamic": {'interaction': 'click-more', 'dom_at_load': 10, 'dom_at_exhaustion': 30, 'unique_ids_total': 30, 'max_live_nodes': 30, 'productive_rounds': 2, 'terminates_by': 'control-removed'},
        "notes": 'The LIVE twin of loadmore.html. Same shape, but the button WORKS: click appends 10, click again appends 10 more, and then the control is REMOVED. Proves a click loop reaches 30 of 30 and stops on its own.',
    },
    'infinite_live': {
        "path": 'infinite_live.html', "kind": 'infinite',
        "expected_items": 10, "items_rule": 'declared',
        "dom_items": 10, "dom_rule": 'data-item-id',
        "total_items": 40, "pagination_shape": 'infinite-scroll-live',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "dynamic": {'interaction': 'scroll', 'dom_at_load': 10, 'dom_at_exhaustion': 40, 'unique_ids_total': 40, 'max_live_nodes': 40, 'productive_rounds': 3, 'terminates_by': 'sentinel-removed'},
        "notes": 'The LIVE twin of infinite.html. An IntersectionObserver on a sentinel appends 10 replies per pass to 40, then disconnects and removes the sentinel. No button and no link exist at any point, so scrolling is the only route.',
    },
    'virtualised_live': {
        "path": 'virtualised_live.html', "kind": 'virtualised',
        "expected_items": 8, "items_rule": 'declared',
        "dom_items": 8, "dom_rule": 'data-item-id',
        "total_items": 50, "pagination_shape": 'virtualised-window-live',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "dynamic": {'interaction': 'scroll-recycle', 'dom_at_load': 8, 'dom_at_exhaustion': 8, 'unique_ids_total': 50, 'max_live_nodes': 8, 'productive_rounds': None, 'terminates_by': 'scroll-bottom'},
        "notes": 'A working react-window RECYCLER: exactly 8 row elements exist for the life of the page and scrolling REWRITES their data-item-id from a 50-entry backing array. Nothing is ever appended, so reading once at the end of a scroll returns the last window and loses 42 items with no error. The only correct strategy is to accumulate by id at every step, and dynamic.max_live_nodes is what proves a harvester did.',
    },
    'xhr_list': {
        "path": 'xhr_list.html', "kind": 'loadmore',
        "expected_items": 0, "items_rule": 'declared',
        "dom_items": 0, "dom_rule": 'none',
        "total_items": 25, "pagination_shape": 'xhr-cursor-live',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "dynamic": {'interaction': 'fetch-cursor', 'dom_at_load': 0, 'dom_at_exhaustion': 25, 'unique_ids_total': 25, 'max_live_nodes': 25, 'productive_rounds': 1, 'terminates_by': 'cursor-null'},
        "notes": 'A client-rendered list: ZERO items in the served markup, page 1 from an inline bootstrap and page 2 from the sibling file xhr_page2.json named by that payload. The case where finding the ENDPOINT beats driving the UI — one read of that file returns 13 items and a null cursor. kind is loadmore because it is an XHR-fed list; there is no button.',
    },
    'loadmore_exhausted': {
        "path": 'loadmore_exhausted.html', "kind": 'loadmore',
        "expected_items": 12, "items_rule": 'declared',
        "dom_items": 12, "dom_rule": 'data-item-id',
        "total_items": 12, "pagination_shape": 'load-more-button-exhausted',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": 200, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": True,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "dynamic": {'interaction': 'click-more', 'dom_at_load': 12, 'dom_at_exhaustion': 12, 'unique_ids_total': 12, 'max_live_nodes': 12, 'productive_rounds': 0, 'terminates_by': 'no-new-items'},
        "notes": 'THE TERMINATION FIXTURE. The collection is already complete at 12 and the control is STILL THERE: clicking it appends nothing and the button is neither removed nor permanently disabled. A click loop that stops when the button disappears spins here forever; only one that stops when a round produced no new items terminates. Every other fixture proves a loop can go; this one proves it can stop.',
    },
    'rel_next_headers': {
        "path": 'rel_next_headers.json', "kind": 'headers',
        "expected_items": 10, "items_rule": 'responses',
        "dom_items": None, "dom_rule": 'n/a',
        "total_items": None, "pagination_shape": 'link-header',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": None, "header_link_next": 2,
        "has_next_anchor": True, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": True,
        "notes": 'Not HTML: a captured HTTP response-header set carrying Link: <…>; rel="next". Pagination that exists ONLY in the headers, so a DOM-only crawler cannot see it. has_next_anchor is derived from the Link header here.',
    },
    'live_headers': {
        "path": 'live_headers.json', "kind": 'headers',
        "expected_items": 6, "items_rule": 'responses',
        "dom_items": None, "dom_rule": 'n/a',
        "total_items": None, "pagination_shape": 'link-header',
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": None, "header_link_next": None,
        "has_next_anchor": False, "has_loadmore_control": False,
        "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "has_block_signal": False,
        "notes": 'The HTTP layer of the five dynamic fixtures plus the xhr_page2.json sidecar, in the same shape as rel_next_headers.json. A SECOND capture rather than more rows in the first, because that one is a frozen answer key other gates already parse. Its content is a negative result: six plain 200s, no Link header on any of them, so nothing at the HTTP layer reveals any of the missing items.',
    },
}

_ASSERTED_FIELDS = ("kind", "expected_items", "items_rule", "dom_items", "dom_rule",
                    "total_items", "pagination_shape",
                    "jsonld_items", "jsonld_declared", "nextdata_items",
                    "http_status", "header_link_next",
                    "has_next_anchor", "has_loadmore_control", "has_jsonld", "has_nextdata",
                    "has_consent_control", "has_block_signal")


# ── loading ───────────────────────────────────────────────────────────────────────────────────
def path_for(name: str) -> Path:
    if name not in _DECLARED:
        raise KeyError(f"unknown fixture {name!r}; known: {', '.join(sorted(_DECLARED))}")
    return DIR / _DECLARED[name]["path"]


def exists(name: str) -> bool:
    return path_for(name).is_file()


def load(name: str, missing_ok: bool = False):
    """Raw fixture text. utf-8, explicit — a fixture read under the platform default encoding is a
    different document on a different machine."""
    p = path_for(name)
    if not p.is_file():
        if missing_ok:
            return None
        raise FixtureMissing(f"fixture {name!r} not on disk: {p}")
    return p.read_text(encoding="utf-8")


def load_soup(name: str, missing_ok: bool = False):
    """Parsed with the SAME parser ai_web_scraper uses. See the module docstring."""
    html = load(name, missing_ok=missing_ok)
    if html is None:
        return None
    from bs4 import BeautifulSoup  # imported lazily so `--help`/table paths work without bs4
    return BeautifulSoup(html, PARSER)


def load_json(name: str, missing_ok: bool = False):
    raw = load(name, missing_ok=missing_ok)
    if raw is None:
        return None
    return json.loads(raw)


def present_names() -> list[str]:
    return [n for n in _DECLARED if exists(n)]


def missing_names() -> list[str]:
    return [n for n in _DECLARED if not exists(n)]


# ── derivation: read the bytes, do not guess ──────────────────────────────────────────────────
_WS = re.compile(r"\s+")


def _txt(el) -> str:
    return _WS.sub(" ", el.get_text(" ", strip=True)).strip()


def _classes(el) -> set:
    c = el.get("class") or []
    return {str(x).lower() for x in c}


def _has_class(el, token: str) -> bool:
    return token in _classes(el)


def _usable_href(el) -> bool:
    """A link a crawler could actually follow. '#' and 'javascript:' are controls wearing an <a>."""
    href = (el.get("href") or "").strip()
    if not href or href == "#":
        return False
    return not href.lower().startswith(("javascript:", "#"))


_NEXT_LABEL = re.compile(r"^(next|next\s*page|older|older\s*posts?|more\s*results?|"
                         r"›|»|→|>|>>|load\s*next)$", re.I)
_MORE_LABEL = re.compile(r"(load\s*more|show\s*more|view\s*more|see\s*more|more\s*items?|"
                         r"load\s*additional)", re.I)
_CONSENT_LABEL = re.compile(r"(accept|agree|consent|got\s*it|allow\s*all|i\s*understand|"
                            r"continue\s*to\s*site)", re.I)
# ⚠️ Specific interstitial phrases ONLY. A bare "blocked" or "cloudflare" would fire on a customer
# review saying "my account was blocked" or a footer crediting a CDN — and these fixtures are
# review prose end to end, so a loose marker turns a healthy page into a false "we were blocked".
# That failure is worse than missing a wall: it makes the corpus lie about the clean fixtures.
_BLOCK_MARKERS = ("just a moment", "checking your browser", "cf-browser-verification",
                  "attention required", "access denied", "enable javascript and cookies",
                  "cf_chl", "__cf_chl", "cf-ray", "cloudflare ray", "verify you are human",
                  "please turn javascript on", "403 forbidden", "error 1015", "error 1020",
                  "ddos protection by", "performance & security by cloudflare",
                  "unusual traffic", "are you a robot", "request blocked")


def _json_scripts(soup, mime: str):
    for s in soup.find_all("script"):
        if (s.get("type") or "").strip().lower() == mime:
            raw = s.string or s.get_text() or ""
            try:
                yield json.loads(raw)
            except Exception:                                             # noqa: BLE001
                continue                                # a script that does not parse is not data


def _walk_jsonld(node):
    if isinstance(node, list):
        for x in node:
            yield from _walk_jsonld(x)
    elif isinstance(node, dict):
        yield node
        for v in node.values():
            yield from _walk_jsonld(v)


def _jsonld_count(soup):
    """How many entries the ItemList ACTUALLY contains.

    ⚠️ `len(itemListElement)` is the truth; `numberOfItems` beside it is only a claim, and the two
    can disagree. An earlier version returned max() of the two — which MASKED a deleted entry
    outright (11 real elements under a numberOfItems of 12 still reported 12), caught by mutation
    testing rather than by reading. They are now measured separately and their disagreement is
    reported, because a payload contradicting itself is exactly the rot worth surfacing.
    """
    best = None
    for doc in _json_scripts(soup, "application/ld+json"):
        for node in _walk_jsonld(doc):
            t = node.get("@type")
            types = {t} if isinstance(t, str) else set(t or [])
            if "ItemList" in types:
                els = node.get("itemListElement")
                if isinstance(els, list) and els:
                    best = max(best or 0, len(els))
    return best


def _jsonld_declared(soup):
    """The ItemList's self-reported `numberOfItems`, independent of how many entries it carries."""
    best = None
    for doc in _json_scripts(soup, "application/ld+json"):
        for node in _walk_jsonld(doc):
            t = node.get("@type")
            types = {t} if isinstance(t, str) else set(t or [])
            if "ItemList" in types and isinstance(node.get("numberOfItems"), int):
                best = max(best or 0, node["numberOfItems"])
    return best


def _nextdata_obj(soup):
    tag = soup.find("script", id="__NEXT_DATA__")
    if tag is None:
        return None
    try:
        return json.loads(tag.string or tag.get_text() or "")
    except Exception:                                                     # noqa: BLE001
        return None


def _nextdata_count(soup):
    """The largest list-of-objects in the hydration payload. Documented heuristic, not magic: a
    Next.js page carries its rendered collection as exactly that, and the count is frozen with the
    rule name so a reader can audit what was counted."""
    obj = _nextdata_obj(soup)
    if obj is None:
        return None
    best = None
    stack = [obj]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            stack.extend(cur.values())
        elif isinstance(cur, list):
            if cur and all(isinstance(x, dict) for x in cur):
                best = max(best or 0, len(cur))
            stack.extend(x for x in cur if isinstance(x, (dict, list)))
    return best


def _int_attr(soup, attr):
    el = soup.find(attrs={attr: True})
    if el is None:
        return None
    v = str(el.get(attr)).strip()
    return int(v) if v.lstrip("-").isdigit() else None


def _declared_items(soup):
    """The fixture's own statement of how many items THIS PAGE represents.

    The corpus convention is `<body data-fixture=… data-expect-items="10" …>`. This is highest
    precedence: the author knows what the page means, and for a virtualised or load-more list no
    amount of DOM counting can recover it.

    ⚠️ A COLLECTION TOTAL IS NOT A PAGE COUNT, and conflating them is the easy mistake here.
    static_page1 carries `data-total-reviews="28"` (28 reviews across the whole paginated set) and
    `data-expect-items="10"` (10 on this page); loadmore carries `data-total-items="34"` against 10
    in the DOM. Reading any `data-total*` attribute as the page count would have frozen 28 as
    "static_page1 yields 28 items" — a wrong number that looks authoritative and would then be the
    thing every later phase measured itself against. Totals are captured separately, as
    `total_items`.
    """
    for attr in ("data-expect-items", "data-expected-items"):
        n = _int_attr(soup, attr)
        if n is not None:
            return n
    for key in ("fixture:expected-items", "fixture:items", "fixture-expected-items"):
        tag = soup.find("meta", attrs={"name": key})
        if tag and str(tag.get("content", "")).strip().lstrip("-").isdigit():
            return int(str(tag.get("content")).strip())
    return None


def _declared_total(soup):
    """Items in the whole collection, when the page states one. `expected_items` is this page;
    `total_items` is everything the collection holds — the gap is what pagination has to close."""
    for attr in ("data-total-items", "data-total-reviews", "data-total", "data-item-count"):
        n = _int_attr(soup, attr)
        if n is not None:
            return n
    return None


# DOM rules, in precedence order. First non-zero wins; the winner's NAME is frozen alongside the
# count so "12" always reads as "12 of <thing>".
_DOM_RULES = (
    # the corpus convention: every item element carries data-item-id
    ("data-item-id", lambda s: len(s.select("[data-item-id]"))),
    ("data-item", lambda s: len(s.select("[data-item]")) or
                            len(s.select('[data-testid="item"]')) or
                            len(s.select("[data-product]"))),
    ("article", lambda s: len(s.find_all("article"))),
    ("class-item", lambda s: len([e for e in s.find_all(True) if _has_class(e, "item")])),
    # "review-item", "product-item", … — a class ENDING in -item, which is how real pages name rows
    ("class-*-item", lambda s: len([e for e in s.find_all(True)
                                    if any(c.endswith("-item") for c in _classes(e))])),
    ("class-product", lambda s: len([e for e in s.find_all(True) if _has_class(e, "product")])),
    ("class-card", lambda s: len([e for e in s.find_all(True) if _has_class(e, "card")])),
    ("class-result", lambda s: len([e for e in s.find_all(True) if _has_class(e, "result")])),
    ("li-in-list", lambda s: sum(
        len(c.find_all("li")) for c in s.select("#items,.items,[data-items],.list,.results,.grid"))),
    ("tbody-tr", lambda s: len(s.select("tbody tr"))),
)


# ── the DYNAMIC half: what the page becomes once JavaScript has run ───────────────────────────
# Every field above describes a fixture AS BYTES, which is the whole truth for the ten original
# fixtures and only HALF the truth for the five P7 ones. `loadmore_live` is 10 items on disk and 30
# after two clicks; `virtualised_live` is 8 nodes on disk and 8 nodes forever, while 50 distinct
# items pass through them. Freezing only the static side would describe those pages as if they were
# `loadmore.html` — a confident description of the wrong thing.
#
# So a dynamic fixture carries a SECOND declaration on <body>, frozen here as `dynamic` and
# measured independently by browser_selftest.py in a real headless Chromium. Two measurements of
# one truth, taken by different machinery: a bs4 parse of the declaration, and a browser actually
# clicking the button.
#
# WHY THIS IS NOT IN _ASSERTED_FIELDS. A row with no `dynamic` key must stay silently valid — the
# ten static fixtures have no dynamic behaviour to declare, and adding the field to _ASSERTED_FIELDS
# would report all ten as unfrozen (PENDING) forever. It is checked in its own block instead, and
# ONLY the asymmetry is an error: declared-but-not-derived, or derived-but-not-declared.
#
#   interaction        what a browser must DO to exhaust the page. Selects the driver in
#                      browser_selftest._DRIVERS, so an unknown value fails loudly there.
#   dom_at_load        item nodes in the SERVED markup (mirrors data-expect-items — restated here
#                      so the dynamic contract reads as a complete before/after on its own)
#   dom_at_exhaustion  item nodes present once the page is exhausted. NOT the same as the number of
#                      items obtained: on a recycler it stays at the window size forever.
#   unique_ids_total   distinct data-item-id values seen across the whole session. THE number a
#                      correct harvester must end up with.
#   max_live_nodes     the most item nodes that ever exist simultaneously. This is the ONLY field
#                      that distinguishes "appended 50" from "recycled 8 nodes across 50 items";
#                      every other measurement is identical between them.
#   productive_rounds  interaction rounds that yield at least one NEW id. 0 for the exhausted
#                      fixture — its control still works, and still returns nothing.
#                      None where it is driver-dependent rather than a property of the page
#                      (a recycler's round count is a function of the scroll step size).
#   terminates_by      how a loop learns it is finished: control-removed | sentinel-removed |
#                      no-new-items | cursor-null | scroll-bottom
_DYNAMIC_FIELDS = ("interaction", "dom_at_load", "dom_at_exhaustion", "unique_ids_total",
                   "max_live_nodes", "productive_rounds", "terminates_by")

_DYNAMIC_ATTRS = {
    "interaction": ("data-interaction", str),
    "dom_at_load": ("data-expect-items", int),
    "dom_at_exhaustion": ("data-dom-at-exhaustion", int),
    "unique_ids_total": ("data-total-items", int),
    "max_live_nodes": ("data-max-live-nodes", int),
    "productive_rounds": ("data-productive-rounds", int),
    "terminates_by": ("data-terminates-by", str),
}


def _derive_dynamic(soup):
    """Read the dynamic contract off <body>, or None for a page that declares none.

    ⚠️ Read from the BODY TAG DIRECTLY, not through _int_attr — that helper takes the first element
    in the WHOLE document carrying the attribute, and these fixtures also put data-* on inner
    scroll containers (`data-row-height`, `data-item-count`). A document-wide search would happily
    freeze a scroller's geometry as the page's item contract.
    """
    b = soup.find("body")
    if b is None or not (b.get("data-interaction") or "").strip():
        return None
    out = {}
    for key, (attr, typ) in _DYNAMIC_ATTRS.items():
        raw = (b.get(attr) or "").strip()
        if typ is int:
            out[key] = int(raw) if raw.lstrip("-").isdigit() else None
        else:
            out[key] = raw or None
    return out


def _dom_items(soup):
    for rule, fn in _DOM_RULES:
        try:
            n = fn(soup)
        except Exception:                                                 # noqa: BLE001
            continue
        if n:
            return n, rule
    return 0, "none"


_HEADER_CACHE: dict | None = None

# Every HTTP-capture fixture, in read order. There is more than one on purpose: rel_next_headers
# is FROZEN GROUND TRUTH that other gates already parse directly (tools/verify_scraper.py G16 and
# tools/scraper_e2e.py both open it by name), and appending to an answer key to make room for new
# work is how an answer key stops being trustworthy. New fixture families bring their own capture;
# the loader reads them all. Names must not collide — a `file` described twice is a failure, not a
# last-one-wins.
_HTTP_CAPTURES = ("rel_next_headers", "live_headers")


def _capture_responses(name: str) -> list[dict]:
    p = DIR / _DECLARED[name]["path"]
    try:
        doc = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
    except Exception:                                                     # noqa: BLE001
        return []
    return [r for r in doc.get("responses", []) if isinstance(r, dict)]


def http_for(filename: str) -> dict:
    """The HTTP response the named fixture FILE is pretending to have arrived with.

    The capture files record status + headers + the extracted Link rel=next per fixture. It
    matters because pagination does not only live in markup: RFC 8288 lets a response advertise a
    next page in a header while the body advertises none, and a DOM-only crawler cannot see it.
    Fixtures are files, so without this the whole HTTP layer would be invisible to every gate.
    """
    global _HEADER_CACHE
    if _HEADER_CACHE is None:
        _HEADER_CACHE = {}
        for cap in _HTTP_CAPTURES:
            for r in _capture_responses(cap):
                # First writer wins, and a collision is reported by verify_expectations rather
                # than silently resolved here — two files disagreeing about one response is
                # exactly the drift these captures exist to expose.
                _HEADER_CACHE.setdefault(r.get("file"), r)
    return _HEADER_CACHE.get(filename, {})


def derive(name: str) -> dict | None:
    """Re-measure a fixture from its real bytes. Returns None when the file is not on disk."""
    global _HEADER_CACHE
    _HEADER_CACHE = None                       # never serve a cached map across a refresh
    p = path_for(name)
    if not p.is_file():
        return None
    kind = _DECLARED[name]["kind"]

    if p.suffix.lower() == ".json":
        return _derive_headers(p)

    soup = load_soup(name)
    text = _txt(soup).lower()
    raw_lower = load(name).lower()
    http = http_for(p.name)

    dom_n, dom_rule = _dom_items(soup)

    body = soup.find("body")
    fixture_tag = (body.get("data-fixture") if body else None) or ""
    shape = (body.get("data-pagination-shape") if body else None) or ""

    meta_n = _declared_items(soup)
    total_n = _declared_total(soup)
    jsonld_n = _jsonld_count(soup)
    nextdata_n = _nextdata_count(soup)
    if meta_n is not None:
        items, rule = meta_n, "declared"
    elif kind == "structured" and jsonld_n:
        items, rule = jsonld_n, "jsonld-itemlist"
    elif kind == "structured" and nextdata_n:
        items, rule = nextdata_n, "nextdata"
    else:
        items, rule = dom_n, dom_rule

    # a page with no item list at all asserts None rather than a meaningless 0
    if kind in ("consent", "blocked") and not items:
        items, rule = None, "n/a"

    next_anchor = bool(soup.find("link", rel=lambda v: v and "next" in
                                 [str(x).lower() for x in (v if isinstance(v, list) else [v])]))
    if not next_anchor:
        for a in soup.find_all("a"):
            rel = [str(x).lower() for x in (a.get("rel") or [])]
            if "next" in rel and _usable_href(a):
                next_anchor = True
                break
            if _usable_href(a) and _NEXT_LABEL.match(_txt(a)):
                next_anchor = True
                break

    loadmore = bool(soup.select("[data-load-more],[data-loadmore]"))
    if not loadmore:
        for el in soup.find_all(["button", "a", "div", "span"]):
            if not _MORE_LABEL.search(_txt(el)):
                continue
            if el.name == "a" and _usable_href(el):
                continue                     # a real link is next_page, not load_more
            if el.find(["button", "a"]):
                continue                     # count the control, not a wrapper around it
            loadmore = True
            break

    consent = False
    for el in soup.find_all(["button", "a"]):
        t = _txt(el)
        if t and _CONSENT_LABEL.search(t) and len(t) <= 40:
            consent = True
            break

    blocked = any(m in raw_lower or m in text for m in _BLOCK_MARKERS)

    return {
        "kind": kind,
        "expected_items": items, "items_rule": rule,
        "dom_items": dom_n, "dom_rule": dom_rule,
        "total_items": total_n, "pagination_shape": shape,
        # Frozen SEPARATELY from expected_items on purpose. On jsonld the declaration, the payload
        # and the DOM all say 12 — but coupling them with an assertion would forbid the very case
        # a structured fixture is for (a payload that holds MORE than the DOM renders). Freezing
        # each independently catches a fixture edited on one side only, without assuming they agree.
        "jsonld_items": jsonld_n, "jsonld_declared": _jsonld_declared(soup),
        "nextdata_items": nextdata_n,
        # The HTTP half. Frozen, NOT asserted equal to has_next_anchor: a header may advertise a
        # next page the body does not (that asymmetry is the reason the header fixture exists), so
        # coupling them would forbid the case the corpus is meant to cover.
        "http_status": http.get("status"), "header_link_next": http.get("link_next"),
        "has_next_anchor": next_anchor, "has_loadmore_control": loadmore,
        "has_jsonld": any(True for _ in _json_scripts(soup, "application/ld+json")),
        "has_nextdata": _nextdata_obj(soup) is not None,
        "has_consent_control": consent, "has_block_signal": blocked,
        # None for every static fixture; a dict for the five that only mean something once a
        # browser has run them. See _DYNAMIC_FIELDS.
        "dynamic": _derive_dynamic(soup),
        "fixture_tag": fixture_tag,
    }


_LINK_NEXT = re.compile(r'<[^>]*>\s*;\s*[^,]*rel\s*=\s*"?\'?next', re.I)
_LINK_ENTRY = re.compile(r'<([^>]*)>\s*;\s*([^,]*)')


def _link_header_next(value):
    """Extract the rel="next" target from an RFC 8288 Link header. None when there is no next.

    Deliberately a real parse rather than a substring test: a header carries several relations
    (`prev`, `canonical`, `next`) in one comma-separated line, and "contains the word next" would
    happily return the URL of the PREVIOUS page.
    """
    if not value:
        return None
    for url, params in _LINK_ENTRY.findall(value):
        for part in params.split(";"):
            k, _, v = part.partition("=")
            if k.strip().lower() == "rel" and v.strip().strip('"\'').lower() == "next":
                return url.strip()
    return None


def _derive_headers(p: Path) -> dict:
    """The header fixture. Pagination can live entirely in `Link: <…>; rel="next"`, invisible to a
    DOM-only crawler — so it gets the same table row as the HTML pages."""
    raw = p.read_text(encoding="utf-8")
    try:
        doc = json.loads(raw)
    except Exception:                                                     # noqa: BLE001
        doc = {}
    flat = []

    def _collect(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if isinstance(v, str):
                    flat.append(f"{k}: {v}")
                else:
                    _collect(v)
        elif isinstance(node, list):
            for x in node:
                _collect(x)
        elif isinstance(node, str):
            flat.append(node)

    _collect(doc)
    blob = "\n".join(flat)
    resp = [r for r in doc.get("responses", []) if isinstance(r, dict)]
    return {
        "kind": "headers",
        # `expected_items` is the number of RESPONSES described, which is the only count this file
        # has of its own. The per-fixture expect_items it carries belong to the HTML fixtures and
        # are cross-checked against them in verify_expectations, not double-counted here.
        "expected_items": len(resp) or None, "items_rule": "responses",
        "dom_items": None, "dom_rule": "n/a",
        "total_items": None, "pagination_shape": "link-header",
        "jsonld_items": None, "jsonld_declared": None, "nextdata_items": None,
        "http_status": None,
        "header_link_next": sum(1 for r in resp if r.get("link_next")) or None,
        "has_next_anchor": bool(_LINK_NEXT.search(blob)) or bool(_LINK_NEXT.search(raw)),
        "has_loadmore_control": False, "has_jsonld": False, "has_nextdata": False,
        "has_consent_control": False, "dynamic": None,
        # true because this file DESCRIBES a blocked response (403 + CF-Mitigated), which is a
        # property of the corpus it documents, not of the file being a wall itself.
        "has_block_signal": any(int(r.get("status") or 0) >= 400 or r.get("headers", {}).get(
            "CF-Mitigated") for r in resp),
        "fixture_tag": "",
    }


# ── the public table ──────────────────────────────────────────────────────────────────────────
def _entry(name: str) -> dict:
    d = dict(_DECLARED[name])
    p = path_for(name)
    d["name"] = name
    d["path"] = str(p)
    d["present"] = p.is_file()
    if d["present"]:
        b = p.read_bytes()
        d["bytes"] = len(b)
        d["sha256"] = hashlib.sha256(b).hexdigest()[:12]
    else:
        d["bytes"] = 0
        d["sha256"] = ""
        d["status"] = "MISSING"
    return d


FIXTURES: dict[str, dict] = {n: _entry(n) for n in _DECLARED}


def refresh() -> dict:
    """Rebuild FIXTURES from disk. The other worker may still be writing the corpus, and a module
    imported before a file landed must be able to see it without a reimport."""
    FIXTURES.clear()
    FIXTURES.update({n: _entry(n) for n in _DECLARED})
    return FIXTURES


def verify_expectations() -> tuple[int, list[str]]:
    """Re-parse every present fixture and check the frozen declarations still hold.

    Returns (passed, failures). A MISSING fixture is a failure — a corpus that quietly shrinks is
    the rot this function exists to catch. An unfrozen (PENDING) field is a failure too, so a row
    that has never been measured can never be mistaken for one that passes.
    """
    refresh()
    passed, failures = 0, []
    for name in _DECLARED:
        row = FIXTURES[name]
        if not row["present"]:
            failures.append(f"{name}: MISSING ({row['path']})")
            continue
        try:
            got = derive(name)
        except Exception as e:                                            # noqa: BLE001
            failures.append(f"{name}: derivation raised {type(e).__name__}: {e}")
            continue
        # Self-consistency: the file states which fixture it is. Catches a fixture copied into
        # another's filename — the counts would then be internally consistent and simply describe
        # the wrong page.
        tag = got.get("fixture_tag") or ""
        if tag and tag != name:
            failures.append(f"{name}: file declares data-fixture={tag!r} — wrong file under this "
                            f"name?")
        else:
            passed += 1

        # An ItemList that contradicts its own numberOfItems. Caught here rather than by taking
        # max() of the two, which silently hid a deleted entry.
        jl, jd = got.get("jsonld_items"), got.get("jsonld_declared")
        if jl is not None and jd is not None:
            if jl != jd:
                failures.append(f"{name}: JSON-LD carries {jl} itemListElement entries but claims "
                                f"numberOfItems={jd} — the payload contradicts itself")
            else:
                passed += 1

        for field in _ASSERTED_FIELDS:
            want = _DECLARED[name].get(field, PENDING)
            if want is PENDING or want == PENDING:
                failures.append(f"{name}.{field}: never frozen (derived {got[field]!r}) "
                                f"— run --regenerate")
                continue
            if got[field] != want:
                failures.append(f"{name}.{field}: declared {want!r}, fixture now yields "
                                f"{got[field]!r}")
                continue
            passed += 1

        # ── the dynamic contract ───────────────────────────────────────────────────────────────
        # Deliberately NOT in _ASSERTED_FIELDS: a static fixture has no dynamic behaviour, and a
        # missing key there must stay silently valid rather than reporting ten permanent PENDINGs.
        # What IS an error is the ASYMMETRY — a file that grew a data-interaction without being
        # re-frozen, or a frozen block whose file no longer declares one.
        # Default None, NOT PENDING: a static row legitimately has no `dynamic` key, and defaulting
        # to PENDING would report all ten of them as unfrozen forever. A row that GAINS dynamic
        # behaviour without being re-frozen is still caught — by the asymmetry branch below, which
        # is the case that actually matters.
        want_dyn = _DECLARED[name].get("dynamic", None)
        got_dyn = got.get("dynamic")
        if want_dyn is PENDING or want_dyn == PENDING:
            failures.append(f"{name}.dynamic: never frozen (derived {got_dyn!r}) "
                            f"— run --regenerate")
        elif want_dyn is None and got_dyn is None:
            pass                                     # a static fixture: nothing to say, correctly
        elif want_dyn is None:
            failures.append(f"{name}.dynamic: the file now declares a dynamic contract "
                            f"({got_dyn!r}) that the table does not — run --regenerate")
        elif got_dyn is None:
            failures.append(f"{name}.dynamic: declared {want_dyn!r} but the file no longer "
                            f"carries data-interaction — the fixture stopped being dynamic")
        else:
            for f in _DYNAMIC_FIELDS:
                if got_dyn.get(f) != want_dyn.get(f):
                    failures.append(f"{name}.dynamic.{f}: declared {want_dyn.get(f)!r}, fixture "
                                    f"now declares {got_dyn.get(f)!r}")
                else:
                    passed += 1
            # Internal coherence of the contract itself, which no single field can catch.
            # A page cannot end with more nodes than ever existed at once, and it cannot show
            # more items simultaneously than the collection holds.
            if (got_dyn.get("dom_at_exhaustion") or 0) > (got_dyn.get("max_live_nodes") or 0):
                failures.append(f"{name}.dynamic: ends with {got_dyn['dom_at_exhaustion']} nodes "
                                f"but claims a peak of {got_dyn['max_live_nodes']}")
            elif (got_dyn.get("max_live_nodes") or 0) > (got_dyn.get("unique_ids_total") or 0):
                failures.append(f"{name}.dynamic: claims {got_dyn['max_live_nodes']} simultaneous "
                                f"nodes for a collection of {got_dyn['unique_ids_total']}")
            else:
                passed += 1

    # ── cross-file: the header captures state expect_items for every HTML fixture ──────────────
    # Two files, written independently, asserting the same truth. An edit to one side is caught
    # even if that side is internally consistent — which a single-file check can never do.
    by_file = {v["path"]: k for k, v in _DECLARED.items()}
    seen, described_files = set(), {}
    for cap in _HTTP_CAPTURES:
        if not exists(cap):
            continue
        try:
            responses = json.loads(load(cap)).get("responses", [])
        except Exception as e:                                            # noqa: BLE001
            failures.append(f"{cap}: unreadable ({type(e).__name__}: {e})")
            responses = []
        for r in responses:
            fn = r.get("file")
            # One response, one description. http_for() resolves a collision first-writer-wins,
            # so without this a second capture could silently override the frozen answer key.
            if fn in described_files:
                failures.append(f"{cap}: describes {fn!r}, which {described_files[fn]} already "
                                f"describes — two captures cannot own one response")
                continue
            described_files[fn] = cap
            fx = by_file.get(fn)
            if fx is None:
                # A SIDECAR — a real file in this directory that is deliberately not a corpus row
                # (xhr_page2.json; see its own _note). Describing it is right; inventing a
                # filename is not, so anything not on disk is still an error.
                if (DIR / str(fn)).is_file():
                    passed += 1
                else:
                    failures.append(f"{cap}: describes {fn!r}, which is neither a corpus fixture "
                                    f"nor a file in this directory")
                continue
            seen.add(fx)
            if not exists(fx):
                continue
            got = derive(fx) or {}
            # the header capture writes 0 where the loader records None ("no item list here")
            want, have = (r.get("expect_items") or 0), (got.get("expected_items") or 0)
            if want != have:
                failures.append(f"{fx}: header capture says expect_items={want}, the file itself "
                                f"yields {have} — the two fixtures disagree")
            else:
                passed += 1

            # The `Link:` header is the RAW evidence; `link_next` is somebody's extraction of it.
            # A later phase testing a Link-header PARSER would be graded against that extraction,
            # so if the two ever drift the parser is being marked against an answer key that does
            # not match its own input. Re-extract and compare.
            declared_next = r.get("link_next")
            actual_next = _link_header_next(r.get("headers", {}).get("Link"))
            if declared_next != actual_next:
                failures.append(f"{fx}: Link header advertises rel=next {actual_next!r} but the "
                                f"capture's link_next says {declared_next!r}")
            else:
                passed += 1

    for fx in _DECLARED:
        if fx not in _HTTP_CAPTURES and fx not in seen and exists(fx):
            failures.append(f"{fx}: present on disk but absent from every HTTP capture "
                            f"({', '.join(_HTTP_CAPTURES)}) — its HTTP layer is undescribed")

    passed, failures = _xhr_endpoint_check(passed, failures)
    return passed, failures


# ── the XHR endpoint, and its file-URL mirror ─────────────────────────────────────────────────
# xhr_list.html reads its second page from the SIBLING FILE xhr_page2.json, and carries an inline
# mirror of that file because — MEASURED in headless Chromium — fetch() never resolves a file: URL
# and XMLHttpRequest only does so behind --allow-file-access-from-files. Two copies of one payload
# is exactly the drift this corpus exists to catch, so the duplication is turned into a CHECKED
# INVARIANT here rather than left as a comment asking people to be careful. (Same treatment as
# jsonld.html's DOM-vs-payload pair; see README.)
_XHR_PAGE = "xhr_page2.json"


def _script_json(soup, el_id):
    tag = soup.find("script", id=el_id)
    if tag is None:
        return None
    try:
        return json.loads(tag.string or tag.get_text() or "")
    except Exception:                                                     # noqa: BLE001
        return None


def _xhr_endpoint_check(passed: int, failures: list) -> tuple[int, list]:
    if not exists("xhr_list"):
        return passed, failures
    soup = load_soup("xhr_list")
    body = soup.find("body")
    boot = _script_json(soup, "qa-bootstrap")
    mirror = _script_json(soup, "qa-page2-mirror")
    endpoint_p = DIR / _XHR_PAGE

    if boot is None or mirror is None:
        failures.append("xhr_list: the bootstrap and/or the page-2 mirror payload does not parse "
                        "— the page cannot render its own list")
        return passed, failures
    if not endpoint_p.is_file():
        failures.append(f"xhr_list: names the endpoint {_XHR_PAGE!r}, which is not on disk")
        return passed, failures
    try:
        endpoint = json.loads(endpoint_p.read_text(encoding="utf-8"))
    except Exception as e:                                                # noqa: BLE001
        failures.append(f"{_XHR_PAGE}: unreadable ({type(e).__name__}: {e})")
        return passed, failures

    named = (boot.get("next") or "").strip()
    declared = ((body.get("data-endpoint") if body else "") or "").strip()
    for label, val in (("the bootstrap payload's `next`", named),
                       ("<body data-endpoint>", declared)):
        if val == _XHR_PAGE:
            passed += 1
        else:
            failures.append(f"xhr_list: {label} says {val!r}, but the endpoint file is "
                            f"{_XHR_PAGE!r}")

    if mirror.get("items") == endpoint.get("items"):
        passed += 1
    else:
        failures.append(f"xhr_list: the inline page-2 mirror and {_XHR_PAGE} have DRIFTED "
                        f"({len(mirror.get('items') or [])} vs "
                        f"{len(endpoint.get('items') or [])} items) — the browser would render a "
                        f"different list depending on whether the real request was permitted")

    # TERMINATION, declared in the data rather than in a comment: page 1 advertises a cursor,
    # page 2 does not. A cursor-following loop stops after exactly one hop.
    if boot.get("nextCursor") and endpoint.get("nextCursor") is None:
        passed += 1
    else:
        failures.append(f"xhr_list: the cursor chain does not terminate cleanly "
                        f"(page1 nextCursor={boot.get('nextCursor')!r}, "
                        f"page2 nextCursor={endpoint.get('nextCursor')!r})")

    ids = [i.get("id") for i in (boot.get("items") or []) + (endpoint.get("items") or [])]
    total = int((body.get("data-total-items") or 0) if body else 0)
    if len(ids) == total and len(set(ids)) == total:
        passed += 1
    else:
        failures.append(f"xhr_list: bootstrap + endpoint carry {len(ids)} items "
                        f"({len(set(ids))} distinct) against a declared total of {total}")
    return passed, failures


# ── __main__ ──────────────────────────────────────────────────────────────────────────────────
def _regenerate() -> str:
    out = ["_DECLARED: dict[str, dict] = {"]
    for name, dec in _DECLARED.items():
        got = derive(name)
        if got is None:
            out.append(f"    # {name}: MISSING — left unfrozen")
            got = {f: dec.get(f, PENDING) for f in _ASSERTED_FIELDS}
        out.append(f"    {name!r}: {{")
        out.append(f"        \"path\": {dec['path']!r}, \"kind\": {got['kind']!r},")
        out.append(f"        \"expected_items\": {got['expected_items']!r}, "
                   f"\"items_rule\": {got['items_rule']!r},")
        out.append(f"        \"dom_items\": {got['dom_items']!r}, "
                   f"\"dom_rule\": {got['dom_rule']!r},")
        out.append(f"        \"total_items\": {got['total_items']!r}, "
                   f"\"pagination_shape\": {got['pagination_shape']!r},")
        out.append(f"        \"jsonld_items\": {got['jsonld_items']!r}, "
                   f"\"jsonld_declared\": {got['jsonld_declared']!r}, "
                   f"\"nextdata_items\": {got['nextdata_items']!r},")
        out.append(f"        \"http_status\": {got['http_status']!r}, "
                   f"\"header_link_next\": {got['header_link_next']!r},")
        out.append(f"        \"has_next_anchor\": {got['has_next_anchor']!r}, "
                   f"\"has_loadmore_control\": {got['has_loadmore_control']!r},")
        out.append(f"        \"has_jsonld\": {got['has_jsonld']!r}, "
                   f"\"has_nextdata\": {got['has_nextdata']!r},")
        out.append(f"        \"has_consent_control\": {got['has_consent_control']!r}, "
                   f"\"has_block_signal\": {got['has_block_signal']!r},")
        # Emitted only where there is one. A `"dynamic": None` line on all ten static rows would be
        # noise; its ABSENCE is what verify_expectations reads as "this page declares no dynamic
        # behaviour", and the asymmetry check makes that unambiguous either way.
        dyn = got.get("dynamic")
        if dyn is not None:
            out.append("        \"dynamic\": {" + ", ".join(
                f"{f!r}: {dyn.get(f)!r}" for f in _DYNAMIC_FIELDS) + "},")
        out.append(f"        \"notes\": {dec['notes']!r},")
        out.append("    },")
    out.append("}")
    return "\n".join(out)


def _fmt(v) -> str:
    if v is PENDING or v == PENDING:
        return "PEND"
    if v is None:
        return "-"
    if v is True:
        return "yes"
    if v is False:
        return "no"
    return str(v)


def main(argv: list[str]) -> int:
    refresh()
    try:
        import bs4
        bs4v = bs4.__version__
    except Exception:                                                     # noqa: BLE001
        bs4v = "MISSING"

    if "--regenerate" in argv:
        print(_regenerate())
        return 0

    print("scraper fixture corpus")
    print(f"  dir         {DIR}")
    # A measurement belongs to an interpreter (CLAUDE.md §0bu) — say which one produced this table.
    print(f"  python      {sys.executable}")
    print(f"  sys.prefix  {sys.prefix}")
    print(f"  parser      {PARSER}   (must match ai_web_scraper.py)   bs4 {bs4v}")
    print()

    hdr = ("fixture", "kind", "items", "rule", "dom", "total", "shape", "next", "more",
           "ld", "nxt", "cns", "blk", "bytes", "state")
    w = (19, 11, 5, 13, 4, 5, 24, 4, 4, 4, 4, 4, 4, 6, 7)
    print("  ".join(h.ljust(x) for h, x in zip(hdr, w)))
    print("  ".join("─" * x for x in w))

    n_present = 0
    for name in _DECLARED:
        row = FIXTURES[name]
        got = derive(name) if row["present"] else None
        if row["present"]:
            n_present += 1
        src = got or _DECLARED[name]
        state = "ok"
        if not row["present"]:
            state = "MISSING"
        elif (any(_DECLARED[name].get(f, PENDING) == PENDING for f in _ASSERTED_FIELDS)
              or _DECLARED[name].get("dynamic", None) == PENDING):
            state = "PENDING"
        elif (any(got[f] != _DECLARED[name][f] for f in _ASSERTED_FIELDS)
              or got.get("dynamic") != _DECLARED[name].get("dynamic", None)):
            state = "DRIFT"
        cells = (name, src.get("kind", "?"), _fmt(src.get("expected_items")),
                 _fmt(src.get("items_rule")), _fmt(src.get("dom_items")),
                 _fmt(src.get("total_items")), _fmt(src.get("pagination_shape")),
                 _fmt(src.get("has_next_anchor")), _fmt(src.get("has_loadmore_control")),
                 _fmt(src.get("has_jsonld")), _fmt(src.get("has_nextdata")),
                 _fmt(src.get("has_consent_control")), _fmt(src.get("has_block_signal")),
                 str(row["bytes"] or "-"), state)
        print("  ".join(str(c)[:x].ljust(x) for c, x in zip(cells, w)))

    print("\n  values above are DERIVED from the files on disk "
          "(declared values shown only for a missing fixture)")
    print(f"  {n_present}/{len(_DECLARED)} fixtures present")

    passed, failures = verify_expectations()
    print("\n" + "=" * 74)
    print(f"verify_expectations: {passed} passed, {len(failures)} failed")
    for f in failures:
        print(f"  ✗ {f}")
    if failures:
        pend = sum(1 for f in failures if "never frozen" in f)
        miss = sum(1 for f in failures if "MISSING" in f)
        if pend or miss:
            print(f"\n  ({miss} missing fixture(s), {pend} unfrozen field(s)) — once the corpus is "
                  f"complete, run:\n      python3 -m tools.fixtures.scraper.loader --regenerate\n"
                  f"  and paste the block over _DECLARED.")
    return 1 if failures else 0


if __name__ == "__main__":
    if __package__ is None:                    # allow `python3 tools/fixtures/scraper/loader.py`
        sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    raise SystemExit(main(sys.argv[1:]))
