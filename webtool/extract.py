"""MAIN-CONTENT EXTRACTION + PUBLICATION DATE for a fetched page — the bedrock the whole web lane
stands on. Replaces the regex `search._strip_html` as the PRIMARY path (it stays the fallback).

WHY THIS EXISTS (all measured on the live stack, 2026-07-31, before any change):
  · `_strip_html` drops <nav>/<header>/<footer> TAGS, but modern sites build chrome from <div>s — so the
    model's context routinely OPENED with a navigation menu. Measured on a real read of goshippo.com the
    first 400 chars were "API Solutions Pricing Partners Resources … Login App App overview …".
    Across 12 real pages: 16 nav-word hits in the first 600 chars vs trafilatura's 8, and trafilatura
    returned 21% fewer characters overall (208,494 -> 164,440) with tables preserved. On claude.com it was
    55% smaller — i.e. we were feeding ~16k characters of chrome to the model.
  · read_page returned NO DATE, ever (measured: date_in_payload_rate 0.000 over 30 reads). Yet a date was
    recoverable from the discarded HTML on 53% of pages via JSON-LD alone, and htmldate found one on
    12/12. A model cannot flag a stale number it was never told the date of.
  · 37.9% of successful reads hit the character cap and were truncated HEAD-ONLY — and methodology,
    disclaimers, footnotes and "these are estimates" caveats live at the BOTTOM of a page. That is the
    exact mechanism behind reading a modelled estimate as a live measured rate.

DESIGN
  · trafilatura is PRIMARY (favor_precision, tables kept), the regex stripper is the FALLBACK — chosen by
    a measured floor, not by faith: if trafilatura returns implausibly little for a page the regex path
    clearly parsed, we keep the regex text. Neither library is trusted blindly.
  · The date is CROSS-CHECKED, not taken from one source: explicit JSON-LD/OpenGraph metadata outranks
    htmldate's inference, and every candidate passes a sanity gate. htmldate returned 2019-01-01 for a
    2026 Claude docs page in testing (a copyright-line false positive) — so a date always ships with a
    `date_confidence` and its `date_source`, and callers must be able to say "undated".
  · Truncation is HEAD+TAIL, never head-only, so a page's closing caveats survive the cap. The codebase
    already uses this shape for conversation context (agent.py::_convo_context._clip).

Everything degrades: no trafilatura / no htmldate / a malformed page never raises, it just returns less.
"""
import json
import re
from datetime import datetime, timezone

try:
    import trafilatura
except Exception:                                    # pragma: no cover — degrade to the regex path
    trafilatura = None

try:
    from htmldate import find_date
except Exception:                                    # pragma: no cover
    find_date = None


# A trafilatura result shorter than this is treated as "the extractor missed the body" and we
# reconsider the regex text (some SPA/doc sites defeat precision mode).
_MIN_TRAFILATURA_CHARS = 240
# If trafilatura returns less than this FRACTION of the regex text while the regex text is long, the
# precision filter probably ate real content — keep the regex version instead.
_MIN_RATIO_VS_REGEX = 0.25
_REGEX_LONG = 3000

_JSONLD_RX = re.compile(r'(?is)<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>')
_META_DATE_RX = (
    re.compile(r'(?is)<meta[^>]+property=["\']article:published_time["\'][^>]*content=["\']([^"\']+)'),
    re.compile(r'(?is)<meta[^>]+property=["\']article:modified_time["\'][^>]*content=["\']([^"\']+)'),
    re.compile(r'(?is)<meta[^>]+name=["\'](?:pubdate|publishdate|date|dc\.date)["\'][^>]*content=["\']([^"\']+)'),
    re.compile(r'(?is)<meta[^>]+itemprop=["\']datePublished["\'][^>]*content=["\']([^"\']+)'),
)
_ISO_RX = re.compile(r"(\d{4})-(\d{2})-(\d{2})")


def _sane(dstr):
    """A date candidate is usable only if it parses AND lands in a plausible window. Rejects the classic
    false positives: a footer copyright year (1998), a templated 1970 epoch, and anything in the future
    (a scheduled-post field or a mis-parsed number). Returns 'YYYY-MM-DD' or None."""
    if not dstr:
        return None
    m = _ISO_RX.search(str(dstr))
    if not m:
        return None
    try:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        dt = datetime(y, mo, d, tzinfo=timezone.utc)
    except Exception:
        return None
    now = datetime.now(timezone.utc)
    if y < 2000 or dt > now:
        return None
    return f"{y:04d}-{mo:02d}-{d:02d}"


def _jsonld_dates(html):
    """datePublished / dateModified from JSON-LD — the single most reliable date signal on the modern web
    (measured present on 53% of real result pages) and the one the old pipeline threw away."""
    pub = mod = None
    for m in _JSONLD_RX.finditer(html or ""):
        blob = m.group(1)
        # Parse properly when we can; fall back to a regex scrape for the (common) malformed blob.
        try:
            data = json.loads(blob)
        except Exception:
            p = re.search(r'"datePublished"\s*:\s*"([^"]+)"', blob)
            q = re.search(r'"dateModified"\s*:\s*"([^"]+)"', blob)
            pub = pub or (p.group(1) if p else None)
            mod = mod or (q.group(1) if q else None)
            continue
        stack = [data]
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                pub = pub or node.get("datePublished")
                mod = mod or node.get("dateModified")
                stack.extend(v for v in node.values() if isinstance(v, (dict, list)))
            elif isinstance(node, list):
                stack.extend(v for v in node if isinstance(v, (dict, list)))
    return _sane(pub), _sane(mod)


def page_date(html, url=None):
    """Best-effort publication date with a RECEIPT. Returns (date|None, source, confidence).

    Order is by trustworthiness, not convenience: explicit machine-readable metadata the publisher wrote
    (JSON-LD, OpenGraph/meta) beats htmldate's heuristic inference over the rendered text. `high` means a
    publisher-declared field; `medium` means inferred. A caller that gets None MUST say "undated" rather
    than assume recency — that honesty is the whole point of returning the receipt."""
    html = html or ""
    pub, mod = _jsonld_dates(html)
    if pub:
        return pub, "json-ld:datePublished", "high"
    if mod:
        return mod, "json-ld:dateModified", "high"
    for rx in _META_DATE_RX:
        m = rx.search(html)
        if m:
            d = _sane(m.group(1))
            if d:
                return d, "meta", "high"
    if find_date is not None:
        try:
            d = _sane(find_date(html, original_date=False, url=url))
            if d:
                return d, "htmldate", "medium"
        except Exception:                            # noqa: BLE001 — never raise out of extraction
            pass
    return None, "none", "none"


def clip_head_tail(text, limit, head_frac=0.68):
    """Truncate to `limit` keeping the HEAD **and the TAIL**, with an explicit marker in the middle.

    Head-only truncation is what silently removed the "these figures are estimates / not live rates"
    disclaimer, the methodology note and the footnotes — they sit at the BOTTOM of an article. Measured:
    37.9% of successful reads exceeded the cap, so this was firing on more than a third of all evidence.
    The marker is deliberately loud so the model can SEE that material was removed rather than assume the
    page ended there."""
    text = text or ""
    if limit <= 0 or len(text) <= limit:
        return text
    head = int(limit * head_frac)
    tail = limit - head
    cut = len(text) - head - tail
    return (text[:head].rstrip()
            + f"\n\n[… {cut:,} characters omitted from the MIDDLE of this page …]\n\n"
            + text[-tail:].lstrip())


def extract(html, url=None, regex_fallback=None):
    """HTML -> {text, title, date, date_source, date_confidence, method, chars}.

    `regex_fallback` is the caller's existing stripper output (search._strip_html); passing it lets us
    choose the better of the two per page instead of trusting one extractor everywhere."""
    html = html or ""
    title, text, method = "", "", "none"

    if trafilatura is not None:
        try:
            text = trafilatura.extract(
                html, include_tables=True, include_comments=False,
                include_formatting=False, favor_precision=True, url=url) or ""
            method = "trafilatura"
        except Exception:                            # noqa: BLE001
            text = ""
        try:
            meta = trafilatura.extract_metadata(html, default_url=url)
            title = (getattr(meta, "title", "") or "").strip()
        except Exception:                            # noqa: BLE001
            title = ""

    fb = (regex_fallback or "").strip()
    # Prefer the regex text when trafilatura clearly under-extracted (precision mode can eat a doc page).
    if fb and (len(text) < _MIN_TRAFILATURA_CHARS
               or (len(fb) > _REGEX_LONG and len(text) < _MIN_RATIO_VS_REGEX * len(fb))):
        text, method = fb, ("regex-fallback" if text else "regex")

    if not title:
        m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
        if m:
            title = re.sub(r"\s+", " ", m.group(1)).strip()[:200]

    d, dsrc, dconf = page_date(html, url)
    return {"text": text or fb, "title": title, "date": d, "date_source": dsrc,
            "date_confidence": dconf, "method": method, "chars": len(text or fb)}
