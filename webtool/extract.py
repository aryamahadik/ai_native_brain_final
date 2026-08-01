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


# ── QUERY-RELEVANT SELECTION — send the model the parts that bear on the question ────────────
# WHY, and why NOT an LLM. Pages reach the model as clean main-text already (trafilatura), but a
# whole page is still mostly irrelevant to any ONE question: a 60k-char rate card is 100 pages of
# zones when the question is about 1-lb residential ground, and 4 pages x 9k chars is ~9k tokens of
# which a small fraction is load-bearing. That dilution is not merely expensive — it is the measured
# "context rot" effect, where accuracy falls as irrelevant context grows.
#
# This codebase ALREADY has an LLM distiller (prompt.PAGE_DISTILL_SYSTEM + agent._distill) and it was
# deliberately taken OUT of the gather path: it cost one model call PER PAGE, made the answer depend
# on a weak worker model, and could silently drop a fact it misjudged. Extractive selection is the
# right primitive here — free, deterministic, reproducible, and it can only DROP text, never rewrite
# it, so a number it keeps is byte-identical to the page's.
#
# HEAD+TAIL, which this replaces for oversized pages, is a positional heuristic that knows nothing
# about the question: on the FedEx rate card it kept the table of contents and the international
# appendix while cutting the US ground tables in the middle.
_BLOCK_SPLIT = re.compile(r"\n\s*\n+")
_WORD = re.compile(r"[a-z0-9][a-z0-9\-\.]{1,}")
_NUMISH = re.compile(r"\d")

_SEL_STOP = frozenset("""
the a an is are was were be been being and or of for to in on at by with from into about as if then
so such there here what which who when where how can could shall should will would may might must
this that these those it its they them their you your we our us not no all any some each more most
""".split())


def _terms(query):
    """Content terms of the question, deduped, lowercase."""
    out, seen = [], set()
    for w in _WORD.findall((query or "").lower()):
        if len(w) < 3 or w in _SEL_STOP or w in seen:
            continue
        seen.add(w)
        out.append(w)
    return out


def relevant_windows(text, query, limit, head_chars=1200):
    """Keep the blocks of `text` that bear on `query`, within `limit` characters.

    ⚠️ MEASURED NEGATIVE ON TABULAR SOURCES — NOT WIRED INTO ANY LIVE PATH. Kept because the IDEA is
    right and the next attempt should start from what failed, not from scratch.
    Two attempts, both measured against blind `clip_head_tail` on the real FedEx rate card at a 9,000
    char budget:
      · term-overlap scoring      -> 531 rate cells vs head+tail's 604, and 16% fewer chars
      · + numeric-density scoring -> 531 cells, 0% fewer chars
    i.e. the "smart" selector was WORSE than the positional one at keeping the only content that
    answers a rate question, twice.
    ROOT CAUSE, and the thing to fix first: PDF-extracted tables carry almost no blank lines, so
    `_BLOCK_SPLIT` (on \n\n) returns ONE enormous block for the entire rate section. Selection can
    then only take it whole or drop it whole, and the head budget takes it whole — which is also why
    a prose question ("return policy") still pulled in 300 rate cells. No amount of scoring fixes a
    segmentation that has nothing to segment.
    A real version needs STRUCTURE-AWARE segmentation (line-run detection for table rows, heading
    boundaries, a layout-preserving PDF extractor) before any relevance scoring is meaningful.
    Until then the shipped path is: trafilatura main-text extraction (the big, measured token win vs
    raw HTML — 21% fewer chars overall, 55% on some pages, nav-word hits halved) + head+tail.

    Returns text in ORIGINAL DOCUMENT ORDER with explicit elision markers, because order carries
    meaning (a table's header must precede its rows) and a silent cut reads as "the page ended here".

    The opening `head_chars` are ALWAYS kept: a page's first paragraph is what identifies WHAT the
    document is (publisher, effective date, product), and a selector that drops it can hand the model
    a set of numbers with no idea whose they are — which is precisely the provenance failure the rest
    of this pipeline exists to prevent.

    Degrades to `clip_head_tail` when there is no usable query, so a caller can always pass one path.
    """
    text = text or ""
    if limit <= 0 or len(text) <= limit:
        return text
    terms = _terms(query)
    if not terms:
        return clip_head_tail(text, limit)

    blocks = [b for b in _BLOCK_SPLIT.split(text) if b.strip()]
    if len(blocks) < 3:
        return clip_head_tail(text, limit)

    tset = set(terms)
    # Is the QUESTION numeric? Rate/price/spec/weight/zone asks are answered by table rows; a
    # conceptual question is not, and should not have tables pulled in over prose.
    numeric_q = bool(re.search(
        r"(?i)\b(rate|rates|price|prices|pricing|cost|costs|fee|fees|surcharge|tariff|weight|"
        r"lb|lbs|oz|kg|zone|zones|dimension|dim|discount|percent|%|\$|cheap|expensive|compare)\b",
        query or ""))
    scored = []
    for i, b in enumerate(blocks):
        low = b.lower()
        hits = sum(1 for t in tset if t in low)
        # ⚠️ TERM OVERLAP ALONE IS WRONG FOR TABLES, and it was measured being wrong.
        # A rate table's rows are NUMBERS — "5  9.73  10.58  14.69" contains none of the question's
        # words, so a pure term scorer gives the actual answer a score of ZERO and keeps the prose
        # ABOUT rates instead. First cut of this function did exactly that: on the FedEx rate card it
        # preserved 531 rate cells where blind head+tail preserved 604, i.e. the "smart" selector was
        # WORSE than the positional one at keeping the only content that answers the question.
        # So a numerically-dense block scores on its DIGIT density even with no term hits. Gated on
        # the question actually being numeric (a rate/price/spec/weight/zone ask) so a prose question
        # is not flooded with tables it has no use for.
        digits = sum(c.isdigit() for c in b)
        ddens = digits / max(1, len(b))
        if hits:
            dens = hits / (1.0 + len(b) / 900.0)
            if _NUMISH.search(b):
                dens *= 1.25
        elif numeric_q and ddens >= 0.08:
            # A table row is ~10-25% digits; ordinary prose is under ~3%. Scored below any real term
            # match so a genuinely on-topic paragraph still outranks a random table.
            dens = min(0.9, ddens * 3.0)
        else:
            dens = 0.0
        scored.append((i, dens, b))

    keep, used = set(), 0
    # The head is context, charged against the budget like everything else.
    for i, _, b in scored:
        if used >= head_chars:
            break
        keep.add(i)
        used += len(b) + 2
    for i, sc, b in sorted(scored, key=lambda x: -x[1]):
        if sc <= 0 or i in keep:
            continue
        if used + len(b) + 2 > limit:
            continue
        keep.add(i)
        used += len(b) + 2
    if not keep:
        return clip_head_tail(text, limit)

    out, prev, dropped = [], -1, 0
    for i, _, b in scored:
        if i not in keep:
            dropped += len(b)
            continue
        if prev >= 0 and i != prev + 1:
            out.append(f"[… {dropped:,} characters of this page omitted as not relevant to the "
                       f"question — the page continues …]")
            dropped = 0
        out.append(b)
        prev = i
    if dropped:
        out.append(f"[… {dropped:,} characters omitted from the end of this page …]")
    return "\n\n".join(out)
