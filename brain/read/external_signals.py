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

Pure composition of `evidence_tools` (one source of truth for KG queries + the field vocab);
adds ZERO new SQL. Grounded: every number is a real count, every quote is a real scraped row
with its source URL. Never raises into the investigation — the caller wraps it, but this module
also degrades to an empty/`present:false` result on any error.
"""

from collections import Counter
import re

from . import evidence_tools as et

_FILTER = {"integrations": ["web_scrape"]}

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
    One tiny query; never raises."""
    try:
        from .. import arcade
        rows = arcade.query(
            "SELECT structured_fields FROM signal_clean WHERE integration='web_scrape' "
            "ORDER BY created_at DESC LIMIT 1") or []
        if not rows:
            return ""
        sf = rows[0].get("structured_fields")
        if isinstance(sf, str):
            import json
            sf = json.loads(sf or "{}")
        return str((sf or {}).get("scrape_id") or "")
    except Exception:
        return ""


def _scope_filter(scrape_id=None):
    """web_scrape rows, optionally narrowed to ONE scrape run. `pairs` is evidence_tools'
    exact-JSON-pair matcher, so this stays a bound, server-side filter (no row-side residual)."""
    if not scrape_id:
        return dict(_FILTER)
    return {"integrations": ["web_scrape"], "pairs": {"scrape_id": str(scrape_id)}}


def external_scan(query, focus_terms=None, window=None, max_quotes=12, scrape_id=None):
    """Scan the KG's web_scrape signals and return a grounded external-voice summary.

    `scrape_id` narrows the scan to ONE scrape run (see `latest_scrape_id`); None scans the whole
    scraped corpus (what an investigation launched WITH a fresh scrape wants).

    Returns {present, total, top_sources[], sentiment[], net_sentiment, themes[], quotes[],
             window, scrape_id, _node_ids[]}. `_node_ids` are the real signal ids so the caller
             can fold them into the evidence pack as NLI-gated facts."""
    empty = {"present": False, "total": 0, "top_sources": [], "sentiment": [],
             "net_sentiment": None, "themes": [], "quotes": [], "window": window,
             "scrape_id": scrape_id or "", "_node_ids": []}
    scope = _scope_filter(scrape_id)
    try:
        total = int((et.count(scope) or {}).get("value", 0) or 0)
    except Exception:
        return empty
    if not total and scrape_id:
        # The newest scrape's rows may not have drained into signal_clean yet (or carry no
        # scrape_id receipt on an older ingest). Fall back to the whole scraped corpus rather
        # than reporting "no external data" while the workspace clearly has some.
        scope = dict(_FILTER)
        scrape_id = None
        try:
            total = int((et.count(scope) or {}).get("value", 0) or 0)
        except Exception:
            return empty
    if not total:
        return empty

    try:
        dom_rows = (et.breakdown(scope, by="source_domain", top_n=10) or {}).get("rows", []) or []
    except Exception:
        dom_rows = []
    try:
        # pull a generous sample so themes + quotes have material; each row carries its
        # flattened structured_fields (source_url / source_domain / sentiment / rating / date).
        rows = (et.sample(scope, n=max(max_quotes * 3, 40)) or {}).get("rows", []) or []
    except Exception:
        rows = []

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
        "_node_ids": node_ids,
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
