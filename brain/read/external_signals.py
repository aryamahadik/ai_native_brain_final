"""External web-signal scan for the investigation — "what people are saying online".

When the PM runs an investigation WITH external web data (the pre-investigation scrape
wizard), the scraped pages are ingested into the workspace KG as `integration='web_scrape'`
signal_clean rows BEFORE the investigation runs. This module is the dedicated read-path pass
that traverses ONLY those web_scrape signals and folds a grounded external-voice summary into
the investigation + case file + initiative.

Why a DEDICATED pass rather than relying on the normal recall/PPR: freshly-ingested web_scrape
signals may be untopiced / frontier-locked-out of the RJR traversal (topic geometry-join or a
shared-entity is required to be reachable, and the frontier-fidelity lock keeps expansion inside
the entered topics). So "green ingest" (rows written) does NOT guarantee the investigation sees
them. This pass reads them straight from signal_clean by integration, so it works the moment the
rows land — independent of jury/PPR survival.

ONE SCOPED READ, THEN PURE PYTHON (rewritten 2026-07-26). This used to compose
`evidence_tools.count` + `.breakdown(by="source_domain")` + `.sample()`. That reads well but was
MEASURED at **177s per scan** on a corpus of 8 rows — because `source_domain` is not a column, so
the breakdown resolves the dimension through `field_index()`, which samples every
(integration,stream) pair in the workspace (§0ba: 33.5s warm, 127s cold). The underlying SQL is
nothing: `SELECT count(*) … WHERE integration='web_scrape'` measures **2.5s**. Paying two minutes
of field-index work to summarise a few hundred scraped rows was never a good trade, and it became
untenable once this scan started running on EVERY investigation rather than only the opt-in ones.

So the scan now issues ONE bounded, scoped SELECT and derives the count, the domain breakdown, the
sentiment split, the themes and the quotes from those rows in Python. That is not a divergence from
the evidence_tools contract: nothing here uses the shared analytics vocabulary (no outcome
classification, no LOOKUP_FIELD_PATHS) — it reads one integration's own rows and flattens that
integration's own JSON, which this module already did for sentiment/rating/url. A scrape corpus is
small by construction, so the whole thing fits comfortably in memory.

Grounded: every number is a real row count, every quote is a real scraped row with its source URL.
Never raises into the investigation — the caller wraps it, but this module also degrades to an
empty/`present:false` result on any error.
"""

from collections import Counter
import json
import os
import re

_FILTER = {"integrations": ["web_scrape"]}

# A scrape produces at most a few hundred usable items; this is a safety bound, not a sample.
_MAX_ROWS = 4000

# How many scraped signal ids may ride into the caller (and from there into a stored initiative
# document). Sized to the CORPUS, not to the rendered quote list — see the note on `_node_ids` in
# `external_scan`'s return. Bounded because the list is persisted; reported when it truncates.
_NODE_IDS_MAX = int(os.environ.get("READ_EXTERNAL_NODE_IDS_MAX", "4000"))

# How much of the scraped corpus must actually mention the question before it counts as being ABOUT
# it. A share, not a single hit — see `is_relevant`.
_REL_MIN_SHARE = float(os.environ.get("READ_EXTERNAL_MIN_SHARE", "0.15"))
_REL_MIN_ROWS = int(os.environ.get("READ_EXTERNAL_MIN_ROWS", "3"))

# scraped items carry an item-level sentiment from the extractor; normalize the vocab
_NEG = {"negative", "neg", "bad", "critical", "angry", "frustrated", "1", "2"}
_POS = {"positive", "pos", "good", "happy", "praise", "5", "4"}

_STOP = {
    "the", "and", "for", "are", "but", "not", "you", "all", "any", "can", "her", "was", "one",
    "our", "out", "day", "get", "has", "him", "his", "how", "man", "new", "now", "old", "see",
    "two", "way", "who", "boy", "did", "its", "let", "put", "say", "she", "too", "use", "with",
    "this", "that", "have", "from", "they", "will", "your", "what", "when", "them", "then",
    "than", "into", "just", "like", "some", "more", "very", "also", "been", "were", "which",
    "their", "there", "about", "would", "could", "should", "people", "really",
}


def _host(url):
    if not url:
        return ""
    try:
        from urllib.parse import urlparse
        return (urlparse(url).netloc or "").replace("www.", "")
    except Exception:
        return ""


def _sentiment_of(fields, text):
    s = str((fields or {}).get("sentiment") or "").strip().lower()
    if s in _NEG:
        return "negative"
    if s in _POS:
        return "positive"
    # a numeric star rating (structured_fields.rating) is a reliable fallback signal
    try:
        r = float((fields or {}).get("rating"))
        scale = float((fields or {}).get("scale") or 5) or 5
        if r <= scale * 0.4:
            return "negative"
        if r >= scale * 0.8:
            return "positive"
    except (TypeError, ValueError):
        pass
    return s or "neutral"


def _themes(focus_terms, quotes):
    """Group the scraped voices under the query's own focus terms (grounded — the terms come
    from the investigation's decomposition, not invented), each with volume, dominant sentiment
    and up to 2 representative quotes. Falls back to the loudest keywords in the corpus."""
    terms = []
    seen = set()
    for t in (focus_terms or []):
        for w in re.findall(r"[a-z0-9][a-z0-9\-]{2,}", str(t).lower()):
            if w in _STOP or w in seen:
                continue
            seen.add(w)
            terms.append(w)
    # if the query gave us few usable terms, mine the corpus itself for the loudest words
    if len(terms) < 3:
        wc = Counter()
        for q in quotes:
            for w in re.findall(r"[a-z0-9][a-z0-9\-]{3,}", (q.get("quote") or "").lower()):
                if w not in _STOP:
                    wc[w] += 1
        terms += [w for w, _ in wc.most_common(6) if w not in seen]

    themes = []
    for term in terms[:8]:
        hits = [q for q in quotes if term in (q.get("quote") or "").lower()
                or term in (q.get("title") or "").lower()]
        if len(hits) < 2:
            continue
        sc = Counter(q.get("sentiment") or "neutral" for q in hits)
        dominant = sc.most_common(1)[0][0]
        themes.append({
            "label": term,
            "volume": len(hits),
            "sentiment": dominant,
            "quotes": [{"quote": h["quote"], "url": h["url"], "domain": h["domain"],
                        "title": h.get("title"), "sentiment": h.get("sentiment")}
                       for h in hits[:2]],
        })
        if len(themes) >= 5:
            break
    themes.sort(key=lambda t: t["volume"], reverse=True)
    return themes


def latest_scrape_id():
    """The `scrape_id` of the most recently ingested web_scrape signal, or ''.

    This is what makes "every investigation also checks the last scrape" possible without the run
    having to be launched WITH a scrape: the newest scraped corpus is the one the PM most recently
    cared about, and scoping to it keeps an old, unrelated crawl from bleeding into the answer.

    Reads the SAME cached corpus fetch the scan itself uses (rows come back newest-first), so
    "which scrape?" costs nothing on top of the one read it was going to do anyway — it was a
    second unindexed ORDER BY over the whole of signal_clean. Never raises."""
    try:
        rows = _fetch_rows(None)
        return str((rows[0]["fields"].get("scrape_id") or "")) if rows else ""
    except Exception:
        return ""


def _scope_filter(scrape_id=None):
    """The equivalent evidence_tools filter — kept as the RECEIPT for what was read (it is what a
    reader would run to reproduce these numbers), not as the execution path."""
    if not scrape_id:
        return dict(_FILTER)
    return {"integrations": ["web_scrape"], "pairs": {"scrape_id": str(scrape_id)}}


_ROWS_CACHE: dict = {}


def _fetch_rows(scrape_id=None):
    """The scraped corpus, once, as `[{signal_id, text, fields}]`.

    ONE bounded SELECT (measured 2.5s) instead of the count+breakdown+sample trio that cost 177s —
    see the module header. `structured_fields` is a JSON STRING in ArcadeDB (§0h), so it is parsed
    here; the scrape ingest writes `source_url` / `source_domain` / `sentiment` / `rating` / `date`
    into it (brain/ingest_scrape.py). Memoised per (db, scrape_id) because a single investigation
    asks for relevance and then for the scan itself. Never raises."""
    from .. import arcade
    db = os.environ.get("BRAIN_DB") or ""
    key = (db, str(scrape_id or ""))
    if key in _ROWS_CACHE:
        return _ROWS_CACHE[key]
    # A scoped read is a SUBSET of the unscoped one. `latest_scrape_id` always warms the unscoped
    # corpus first, so when that is already cached AND complete (under the cap, i.e. not truncated)
    # the scoped set is just a filter over it — no second full scan of signal_clean.
    whole = _ROWS_CACHE.get((db, ""))
    if scrape_id and whole is not None and len(whole) < _MAX_ROWS:
        sub = [r for r in whole if str(r["fields"].get("scrape_id") or "") == str(scrape_id)]
        _ROWS_CACHE[key] = sub
        return sub
    sql = ("SELECT signal_id, normalized_text, structured_fields FROM signal_clean "
           "WHERE integration='web_scrape'")
    params = {}
    if scrape_id:
        # the same exact-JSON-pair shape evidence_tools uses, bound (never string-escaped)
        sql += " AND structured_fields LIKE :sid"
        params["sid"] = f'%"scrape_id": "{scrape_id}"%'
    sql += f" ORDER BY created_at DESC LIMIT {_MAX_ROWS}"
    out = []
    try:
        for r in (arcade.query(sql, params or None) or []):
            sf = r.get("structured_fields")
            if isinstance(sf, str):
                try:
                    sf = json.loads(sf or "{}")
                except Exception:
                    sf = {}
            out.append({"signal_id": r.get("signal_id"),
                        "text": (r.get("normalized_text") or "").strip(),
                        "fields": sf if isinstance(sf, dict) else {}})
    except Exception:
        out = []
    _ROWS_CACHE[key] = out
    return out


def _relevance_terms(query, focus_terms):
    """The terms that decide whether a scraped corpus is about this question.

    THE QUERY'S OWN WORDS COME FIRST and are never crowded out. An earlier version pooled the query
    with the hypothesis STATEMENTS and kept the 6 longest words overall — so a hypothesis full of
    long jargon ("PromoValidationError", "checkout-service") pushed the actual subject ("checkout",
    "refund") out of the list entirely, and the gate then tested for words the PM never said.
    Hypothesis terms are still used, but only to FILL the remaining slots."""
    def _words(src):
        return [w for w in re.findall(r"[a-z][a-z0-9\-]{4,}", str(src).lower()) if w not in _STOP]

    seen, terms = set(), []
    for w in _words(query):                       # the question itself — in its own order
        if w not in seen:
            seen.add(w)
            terms.append(w)
    extra = []
    for src in (focus_terms or []):               # hypotheses fill what's left, longest-first
        for w in _words(src):
            if w not in seen:
                seen.add(w)
                extra.append(w)
    extra.sort(key=len, reverse=True)
    # Match on a crude STEM, not the literal token: the PM types "why are CHECKOUTS dropping" while
    # the scraped text says "checkout". Substring containment is directional — "checkout" is found
    # inside "checkouts" but not the reverse — so without this a correctly-scoped corpus was judged
    # off-topic on nothing but a plural. Trailing "s"/"es" only; nothing here needs real stemming.
    out = []
    for t in (terms + extra)[:8]:
        if len(t) > 5 and t.endswith("es"):
            out.append(t[:-2])
        elif len(t) > 4 and t.endswith("s"):
            out.append(t[:-1])
        else:
            out.append(t)
    return out


def is_relevant(query, focus_terms=None, scrape_id=None):
    """Does the scraped corpus actually say anything about THIS question?

    The default-on scan reads whatever the LAST scrape collected — which may have been crawled for
    a completely different question. Folding wrist-sensor reviews into a checkout investigation
    would be worse than not reading them at all: `summary_line` goes verbatim into the R10 prompt,
    so irrelevant chatter becomes something the cited answer can reach for.

    Kept as the yes/no form of `relevant_rows` — see there for the rule and why it is a ROW filter
    rather than a corpus-level pass/fail."""
    return bool(relevant_rows(_fetch_rows(scrape_id), query, focus_terms))


def relevant_rows(rows, query, focus_terms=None, min_rows=None):
    """The subset of a scraped corpus that is actually ABOUT this question.

    ROW-LEVEL, not corpus-level, and that distinction is the whole fix. A crawl of Shopify
    marketing pages contains "checkout", "conversion" and "customers", so ANY corpus-level rule
    that admits the corpus then admits ALL of it — which is how **434 mentions of e-commerce
    marketing copy** ended up presented as external evidence for a payments investigation. Filtering
    rows means a mixed crawl contributes exactly the rows that mention the subject and nothing else:
    the counts, sources, themes and quotes are all drawn from those rows, so the number the PM reads
    is the number of genuinely relevant mentions.

    A handful of matches is required (`_REL_MIN_ROWS`) so one incidental word can't make a whole
    unrelated crawl "external evidence". No usable query terms → everything passes (there is nothing
    to filter ON, and silently dropping the corpus would be worse than including it)."""
    rows = rows or []
    terms = _relevance_terms(query, focus_terms)
    if not terms:
        return list(rows)
    hits = []
    for r in rows:
        hay = (r["text"] + " " + json.dumps(r["fields"], default=str)).lower()
        if any(t in hay for t in terms):
            hits.append(r)
    # `min_rows` overrides the corpus-admission floor. That floor exists so one incidental word
    # cannot make a whole unrelated crawl "external evidence" — a rule about whether to ADMIT a
    # corpus. A caller that only ever counts the matched rows (the external METRIC) is not admitting
    # anything, so the floor there discards real mentions instead of protecting from fake ones:
    # measured on this graph, 2 genuine cart-abandonment articles were zeroed by a floor of 3.
    floor = _REL_MIN_ROWS if min_rows is None else max(0, int(min_rows))
    return hits if len(hits) >= min(floor, len(rows)) else []


def external_scan(query, focus_terms=None, window=None, max_quotes=12, scrape_id=None,
                  require_relevance=False, min_relevant_rows=None):
    """Scan the KG's web_scrape signals and return a grounded external-voice summary.

    `scrape_id` narrows the scan to ONE scrape run (see `latest_scrape_id`); None scans the whole
    scraped corpus (what an investigation launched WITH a fresh scrape wants).

    `require_relevance` gates the whole scan on `is_relevant` — used by the DEFAULT path (every run
    reads the last scrape), where the corpus was not necessarily collected for this question. A run
    launched WITH its own fresh scrape passes False: that crawl was commissioned for this very
    investigation, so it is relevant by construction.

    Returns {present, total, top_sources[], sentiment[], net_sentiment, themes[], quotes[],
             window, scrape_id, _node_ids[]}. `_node_ids` are the real signal ids so the caller
             can fold them into the evidence pack as NLI-gated facts."""
    empty = {"present": False, "total": 0, "top_sources": [], "sentiment": [],
             "net_sentiment": None, "themes": [], "quotes": [], "window": window,
             "scrape_id": scrape_id or "", "_node_ids": []}
    rows = _fetch_rows(scrape_id)
    if not rows and scrape_id:
        # The newest scrape's rows may not have drained into signal_clean yet (or carry no
        # scrape_id receipt on an older ingest). Fall back to the whole scraped corpus rather
        # than reporting "no external data" while the workspace clearly has some. This runs BEFORE
        # the relevance filter, so an un-drained scrape is never mislabelled "off topic".
        scrape_id = None
        rows = _fetch_rows(None)
    if not rows:
        return empty
    # `_fetch_rows` is BOUNDED at _MAX_ROWS. When the fetch came back full, the row count is a floor,
    # not the corpus size — and `summary_line` puts this number verbatim into the R10 prompt as a
    # grounded total, so it must not silently understate. A plain COUNT is cheap (measured 2.5s; it
    # is NOT the field-index path that cost 177s), so ask the DB for the real number in that case.
    capped = len(rows) >= _MAX_ROWS
    if require_relevance:
        # Narrow to the rows that actually mention this question BEFORE anything is counted, so the
        # totals/sources/themes/quotes all describe the relevant slice rather than the whole crawl.
        rows = relevant_rows(rows, query, focus_terms, min_rows=min_relevant_rows)
        if not rows:
            return {**empty, "skipped": "off_topic"}
    total = len(rows)
    if capped and not require_relevance:
        try:
            from .. import arcade
            _sql = "SELECT count(*) as c FROM signal_clean WHERE integration='web_scrape'"
            _p = {}
            if scrape_id:
                _sql += " AND structured_fields LIKE :sid"
                _p["sid"] = f'%"scrape_id": "{scrape_id}"%'
            total = max(total, int((arcade.query(_sql, _p or None) or [{}])[0].get("c") or 0))
        except Exception:
            pass                                     # keep the row count rather than fail the scan

    # the domain breakdown, from the rows themselves — this is what used to cost ~2 minutes by
    # going through evidence_tools' field-index dimension resolution
    dom_c = Counter()
    for r in rows:
        d = (r["fields"].get("source_domain") or _host(r["fields"].get("source_url") or ""))
        if d:
            dom_c[d] += 1
    dom_rows = dom_c.most_common(10)

    quotes, node_ids, sent_c = [], [], Counter()
    for r in rows:
        f = r.get("fields") or {}
        text = (r.get("text") or "").strip()
        if not text:
            continue
        url = f.get("source_url") or f.get("_url") or ""
        senti = _sentiment_of(f, text)
        sent_c[senti] += 1
        quotes.append({
            "title": (f.get("source_item_title") or "")[:140] or None,
            "quote": text[:300],
            "url": url,
            "domain": f.get("source_domain") or _host(url),
            # the row's signal id, so a quote can deep-link to its own KG record like every other
            # evidence row (the ids otherwise live only in a separate, non-index-aligned list)
            "signal_id": r.get("signal_id"),
            "sentiment": senti,
            "rating": f.get("rating"),
            "date": f.get("date"),
        })
        if r.get("signal_id"):
            node_ids.append(r["signal_id"])

    neg = sent_c.get("negative", 0)
    pos = sent_c.get("positive", 0)
    rated = neg + pos
    net = None
    if rated:
        net = {"negative": neg, "positive": pos, "neutral": sent_c.get("neutral", 0),
               "net_pct": round(100.0 * (pos - neg) / rated), "rated": rated}

    themes = _themes(focus_terms, quotes)

    return {
        "present": True,
        "total": total,
        "top_sources": [{"host": h, "count": c} for h, c in dom_rows if h],
        "sentiment": [{"label": s, "count": c} for s, c in sent_c.most_common()],
        "net_sentiment": net,
        "themes": themes,
        "quotes": quotes[:max_quotes],
        "window": window,
        "scrape_id": scrape_id or "",       # which crawl this read (a receipt, like every other number)
        # `total` is the corpus size; the splits below are computed over the rows actually read.
        # `capped` says when those differ — no silent truncation, same contract as evidence_tools.
        "analyzed": len(rows),
        "capped": bool(capped),
        # the evidence_tools filter that reproduces these numbers — the receipt every other
        # grounded count in this codebase carries
        "recipe": _scope_filter(scrape_id),
        # EVERY relevant scraped signal id — NOT a display-sized slice.
        #
        # This used to be `node_ids[: max(max_quotes * 4, 60)]`, i.e. 60 ids, because the list was
        # once only the provenance behind the rendered QUOTES. It is now the sole channel by which
        # scraped signals reach the initiative: `initiatives.store.derive_identify` unions exactly
        # this list into the clustering substrate. Capping it at 60 meant a 600-row crawl
        # contributed 60 signals to Identify and silently dropped the rest — "clusters built from
        # every signal" was false for any crawl bigger than a rounding error.
        #
        # A cap still exists (`_NODE_IDS_MAX`) because an unbounded list rides into a stored
        # document, but it is set at the corpus scale rather than the quote scale, and — like every
        # other count in this module — it REPORTS when it truncates instead of hiding it.
        "_node_ids": node_ids[:_NODE_IDS_MAX],
        "node_ids_total": len(node_ids),
        "node_ids_capped": len(node_ids) > _NODE_IDS_MAX,
    }


def summary_line(ext):
    """A compact grounded line folded into the R10 synthesis prompt so the cited answer can
    reference the external voice (like the measured M-lines). Returns '' when nothing present."""
    if not ext or not ext.get("present") or not ext.get("total"):
        return ""
    total = ext["total"]
    srcs = ext.get("top_sources") or []
    src_txt = ", ".join(f"{s['host']} ({s['count']})" for s in srcs[:4])
    parts = [f"EXTERNAL WEB SIGNAL — {total} scraped external mention(s)"
             + (f" across {len(srcs)} sites (top: {src_txt})" if src_txt else "") + "."]
    net = ext.get("net_sentiment")
    if net:
        parts.append(f"Sentiment of the {net['rated']} rated: {net['negative']} negative / "
                     f"{net['positive']} positive (net {net['net_pct']}%).")
    themes = ext.get("themes") or []
    if themes:
        parts.append("Recurring themes: "
                     + "; ".join(f"{t['label']} ({t['volume']}, {t['sentiment']})" for t in themes[:4]) + ".")
    for q in (ext.get("quotes") or [])[:2]:
        if q.get("quote"):
            parts.append(f"Verbatim [{q.get('domain') or 'web'}]: \"{q['quote'][:160]}\"")
    return " ".join(parts)
