"""PROBE + MEASURE — the machine-truth half of the insight pipeline.

    scrape.json
       ├─ probe()    schema + data-quality flags        ← never assume the schema
       ├─ (the model READS the records)
       └─ measure()  findings dict                      ← machine truth, never hand-edited

THE LOAD-BEARING IDEA IS THE SPLIT. `measure()` COUNTS and does not interpret; the model's
judgement lives in a separate `narrative` and the design lives in the template. So a number can
never be hand-typed into a report, and re-running the pipeline cannot silently drift from the data.

⚠️ THIS RUNS ON THE ORIGINAL BYTES, NOT ON WHAT THE MODEL WAS SHOWN. The chat attachment is capped
at CHAT_ATTACH_MAX_CHARS (120,000) before it reaches the model — measured on a real 148,786-char
scrape, that is 19.3% of the document the model never sees. Counting there would report a partial
total as a whole one. The caller hands us the stored bytes instead, so every count below is over the
complete file and `n_records` is the real n.

Two rules encoded here, both of which a hand-written analysis gets wrong:
  * COUNTING ALWAYS RUNS ON FULL TEXT. Slicing is for display only (see `blob`).
  * A cohort split on date frequently also splits by SOURCE. That is a confound, and it is
    surfaced in `confounds` rather than left for the reader to notice.
"""
from __future__ import annotations

import collections
import re
import statistics
from typing import Any

# ── Default lexicon ──────────────────────────────────────────────────────────────────────────────
# Regex tagging is a CONVENIENCE, NOT EVIDENCE. It is trustworthy only at a scale where every record
# has been read. `measure()` always returns a per-match audit and the detractors that matched
# NOTHING, because a theme count is extremely lexicon-sensitive — on the reference corpus a narrow
# support pattern scored 3 and a tuned one scored 6, and the misses ("customer service does not
# reply", "sent email twice") were the same failure in different words.
DEFAULT_THEMES: dict[str, str] = {
    "No human support / unanswered contact":
        r"\b(ai|bot|chatbot|chat ?bots?)\b|no one (has )?(respond|contact|repl)"
        r"|can'?t (talk|speak) (to|with)|actual person|access to a human|no phone"
        r"|(does ?n.t|do ?n.t|never|still ha ?ve ?n.t|have ?n.t|has ?n.t) ?.{0,25}"
        r"(repl|respond|answer|contact|hear)|sent email twice|emailed .{0,20}multiple times"
        r"|chat gets you nowhere|help desk is useless|no customer service"
        r"|ticket.{0,20}(no|never|still)",
    "Wrong, missing or swapped items":
        r"wrong (item|order|print|size)|missing|someone ?else'?s|did ?n.t receive"
        r"|did not receive|never (got|received)|incorrect|short.?ship|only got part",
    "Shipping later than promised":
        r"delay|late(r)? than|still not (here|shipped|arrived)|taking (a bit )?longer"
        r"|waited \d+ days|past the|weeks? (later|and)|slow(er)? (ship|deliver)|behind schedule",
    "Refund / credit disputes":
        r"refund|store credit|website credit|charge ?back|my bank|reimburse"
        r"|out (of )?money|partial(ly)? refund|lost \$",
    "Product / print quality":
        r"unusable|bad print|poor quality|defect|doubled|misprint|blurry|wonky|uneven"
        r"|cheap( |-)?looking|holes|not worth the price",
    "Price / minimums / fees":
        r"minimum|min(imum)? order|too expensive|too much|shipping cost|free shipping"
        r"|threshold|price(y|s are)",
}

DEFAULT_PRAISE: dict[str, str] = {
    "Speed / fast shipping": r"fast|quick|lightning|on time|same day|next day|timely|prompt",
    "Product quality": r"quality|perfect|vibrant|durable|held up|great product",
    "Support made it right": r"customer service|support|replaced|resolved|made it right|rectif",
    "Reliability / accuracy": r"reliab|accurate|correct|always|consistent|never let",
    "Selection / site UX": r"selection|variety|easy to (use|order|navigat)|website|app",
}

_RECORD_KEYS = ("items", "reviews", "results", "data", "records")
_YEAR = re.compile(r"(19|20)\d{2}")
# Text that reads negative regardless of the star rating attached to it.
_NEG = re.compile(
    r"\b(terrible|horrible|awful|worst|useless|scam|never (again|order)"
    r"|zero customer service|no one (has )?(contacted|responded)|refund"
    r"|unusable|disappointed|still (not|haven'?t))\b", re.I)


def g(d: Any, *names: str, default: Any = None) -> Any:
    """First present key from a list of likely names — the schema is never assumed."""
    for n in names:
        if isinstance(d, dict) and d.get(n) is not None:
            return d[n]
    return default


def blob(r: Any) -> str:
    """Full title + text, lowercased. NEVER sliced — this is what every count runs on."""
    return (f"{g(r, 'title', 'headline', default='')} "
            f"{g(r, 'text', 'body', 'content', 'review', default='')}").lower()


def domain(u: Any) -> str:
    try:
        return (str(u or "")).split("/")[2]
    except IndexError:
        return "(none)"


def year(r: Any) -> str | None:
    m = _YEAR.search(str(g(r, "date", "created_at", "published", default="")))
    return m.group(0) if m else None


def rating_of(r: Any) -> Any:
    v = g(r, "rating", "stars", "score")
    # bool is an int in Python — a `"rating": true` must never count as 1 star.
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def load_records(raw: Any) -> tuple[list, str]:
    """Locate the record list whatever key it hides under. Returns (records, key_used)."""
    if isinstance(raw, list):
        return raw, "(root array)"
    if not isinstance(raw, dict):
        return [], "(not a record collection)"
    for k in _RECORD_KEYS:
        if isinstance(raw.get(k), list) and raw[k]:
            return raw[k], k
    lists = [(k, v) for k, v in raw.items() if isinstance(v, list) and v]
    if not lists:
        return [], "(no list found)"
    k, v = max(lists, key=lambda kv: len(kv[1]))
    return v, k


# ── STAGE 1 — PROBE ──────────────────────────────────────────────────────────────────────────────
def probe(raw: Any) -> dict:
    """Ask the file to describe itself, and flag what would otherwise be trusted silently.

    Every flag returned here is a caveat that belongs in the finished report. They are returned as
    data (not printed) so the caller can put them in front of the model AND into the artifact.
    """
    records, key = load_records(raw)
    meta = ({k: v for k, v in raw.items() if not isinstance(v, (list, dict))}
            if isinstance(raw, dict) else {})

    fields = collections.Counter(k for i in records if isinstance(i, dict) for k in i)
    ratings = [rating_of(i) for i in records]
    rated = [r for r in ratings if r is not None]
    types = collections.Counter(str(g(i, "type", default="(untyped)")) for i in records)
    sources = collections.Counter(domain(g(i, "_url", "url", "source_url")) for i in records)

    out: dict[str, Any] = {
        "record_key": key,
        "n_records": len(records),
        "file_meta": {k: v for k, v in list(meta.items())[:20]},
        "fields": {k: n for k, n in fields.most_common()},
        "record_types": dict(types),
        "n_rated": len(rated),
        # normalised to the same integer buckets `measure()` uses, so probe and findings can never
        # disagree about the same file (see the hash(5)==hash(5.0) note there)
        "rating_distribution": {
            str(k): v for k, v in
            sorted(collections.Counter(int(round(r)) for r in rated).items(), reverse=True)},
        "mean_rating": round(statistics.mean(rated), 2) if rated else None,
        "sources": dict(sources.most_common()),
        "quality_flags": [],
    }

    flags: list[str] = out["quality_flags"]

    # 1. The file's own sentiment label contradicting its own star rating.
    #    ⚠️ Scrapers ship a `sentiment` field and it is routinely wrong — on the reference corpus a
    #    review titled "Zero Customer Service" was tagged positive. Default to discarding it.
    contradict = [i for i in records
                  if rating_of(i) is not None and g(i, "sentiment")
                  and ((rating_of(i) <= 2 and g(i, "sentiment") == "positive")
                       or (rating_of(i) >= 4 and g(i, "sentiment") == "negative"))]
    if contradict:
        flags.append(
            f"{len(contradict)} record(s) where the file's own `sentiment` contradicts the star "
            f"rating (e.g. {str(g(contradict[0], 'title'))[:60]!r} rated "
            f"{rating_of(contradict[0])}* but tagged {g(contradict[0], 'sentiment')!r}). The "
            f"sentiment field is DISCARDED; themes are re-coded from the text.")

    # 2. Label vs TEXT — catches what the rating check cannot.
    softlie = [i for i in records
               if (rating_of(i) or 0) >= 4
               and _NEG.search(f"{g(i, 'title', default='')} {g(i, 'text', default='')}")]
    if softlie:
        flags.append(
            f"{len(softlie)} record(s) rated 4-5* whose TEXT reads negative. Star ratings and "
            f"sentiment tags both lie; the text is the ground truth.")

    # 3. Source concentration inside a time cohort → a year-over-year read confounds time with
    #    platform. Reportable, but only if it is SAID.
    by_year: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    for i in records:
        y = year(i)
        if y:
            by_year[y][domain(g(i, "_url", "url"))] += 1
    for y, c in sorted(by_year.items()):
        top, n = c.most_common(1)[0]
        tot = sum(c.values())
        if tot >= 8 and n / tot > 0.7:
            flags.append(
                f"{y}: {n}/{tot} records come from a single source ({top}). Any year-over-year "
                f"comparison confounds TIME with PLATFORM — say so in the report body.")

    # 4. Templated / seeded blocks — a run of identical-shaped 5-stars on one date.
    for d in list(sources):
        sub = [i for i in records
               if domain(g(i, "_url", "url")) == d and rating_of(i) is not None]
        if len(sub) >= 8:
            rs = {rating_of(i) for i in sub}
            dates = {str(g(i, "date")) for i in sub}
            if rs <= {4.0, 5.0, 4, 5} and len(dates) <= 2:
                flags.append(
                    f"{d}: {len(sub)} records, all 4-5*, {len(dates)} distinct date(s). Looks "
                    f"templated or seeded. Keep for transparency, weight at ~zero.")

    # 5. Other top-level lists — a nested array is not automatically a duplicate of the flat one.
    if isinstance(raw, dict):
        for k, v in raw.items():
            if k == key or not isinstance(v, list) or not v:
                continue
            nested = [it for p in v if isinstance(p, dict)
                      for it in ((p.get("data") or {}).get("items") or [])]
            if nested:
                seen = {(g(i, "title"), str(g(i, "text", default=""))[:60]) for i in records}
                uniq = {(g(i, "title"), str(g(i, "text", default=""))[:60]) for i in nested} - seen
                flags.append(
                    f"key {k!r} holds {len(nested)} nested records, {len(uniq)} of which are NOT in "
                    f"the main list."
                    + (" That is unique content — do not ignore it." if uniq else
                       " They appear to be duplicates of the main list."))

    lens = [len(str(g(i, "text", "body", "content", default="") or "")) for i in records]
    if lens:
        out["text_len_max"] = max(lens)
        out["text_len_p90"] = sorted(lens)[int(len(lens) * 0.9) - 1] if len(lens) > 1 else max(lens)

    return out


# ── STAGE 3 — MEASURE ────────────────────────────────────────────────────────────────────────────
def measure(raw: Any, *, themes: dict | None = None, praise: dict | None = None,
            cohorts: dict | None = None, neg_max: float = 3.0) -> dict:
    """Turn records into findings. COUNTS ONLY — interpretation belongs in the narrative.

    `themes`/`praise` are regex lexicons; `cohorts` maps a label to a list of years. Every one is
    overridable so the model can TUNE after reading the audit, which is the step that makes a theme
    count trustworthy.
    """
    themes = themes or DEFAULT_THEMES
    praise = praise or DEFAULT_PRAISE

    records, _ = load_records(raw)
    revs = [r for r in records if rating_of(r) is not None]

    # ── cohorts ──────────────────────────────────────────────────────────────────────────────────
    if cohorts:
        groups = {name: [r for r in revs if year(r) in [str(y) for y in yrs]]
                  for name, yrs in cohorts.items()}
    else:
        years = sorted({y for y in (year(r) for r in revs) if y})
        if len(years) > 1:
            cut = years[-1]
            groups = {f"before {cut}": [r for r in revs if year(r) and year(r) < cut],
                      cut: [r for r in revs if year(r) == cut]}
        elif years:
            groups = {years[0]: [r for r in revs if year(r) == years[0]]}
        else:
            groups = {"all reviews": list(revs)}
    groups = {k: v for k, v in groups.items() if v}

    out: dict[str, Any] = {
        "n_records": len(records), "n_rated": len(revs),
        "cohorts": {}, "themes": {}, "praise": {}, "confounds": [], "quotes": {},
    }

    # ⚠️ Records silently dropped because their date would not parse. NEVER hide this — it is why
    #    cohort n's may not sum to n_rated, and an unexplained mismatch reads as a bug in the report.
    assigned = {id(r) for rs in groups.values() for r in rs}
    dropped = [r for r in revs if id(r) not in assigned]
    out["n_dropped_unparseable_date"] = len(dropped)
    out["dropped_date_examples"] = [str(g(r, "date")) for r in dropped[:5]]
    if dropped:
        out["confounds"].append(
            f"{len(dropped)} rated record(s) have no parseable date and are in NO cohort "
            f"(e.g. {', '.join(repr(str(g(r, 'date'))) for r in dropped[:3])}). Cohort n's do not "
            f"sum to n_rated — say which way you resolved it.")

    for name, rs in groups.items():
        vals = [rating_of(r) for r in rs]
        # ⚠️ BUCKET ON ONE NORMALISED KEY. Ratings arrive as 5.0 (float) but the chart asks for "5",
        # and in Python `hash(5) == hash(5.0)` — so `dist.get(5) + dist.get(5.0)` returns the SAME
        # count twice. Measured: a 30-record cohort reported a distribution summing to 60. A
        # doubled bar is not obviously wrong on screen, which is exactly why it needs the
        # reconciliation check below rather than an eyeball.
        dist = collections.Counter(int(round(v)) for v in vals)
        srcs = collections.Counter(domain(g(r, "_url", "url")) for r in rs)
        distribution = {str(k): dist.get(k, 0) for k in (5, 4, 3, 2, 1)}
        # A distribution that does not sum to n means a rating fell outside 1-5 or was double
        # counted. Surface it as data rather than shipping a chart whose bars disagree with its own n.
        if sum(distribution.values()) != len(rs):
            out["confounds"].append(
                f"cohort {name!r}: rating distribution sums to {sum(distribution.values())} but n is "
                f"{len(rs)} — ratings outside the 1-5 scale are not represented in the chart.")
        out["cohorts"][name] = {
            "n": len(rs),
            "mean": round(statistics.mean(vals), 2),
            "distribution": distribution,
            "pct_detractor": round(100 * sum(1 for v in vals if v <= 2) / len(rs)),
            "sources": dict(srcs),
        }
        top, n = srcs.most_common(1)[0]
        if len(rs) >= 8 and n / len(rs) > 0.7:
            out["confounds"].append(
                f"cohort {name!r}: {n}/{len(rs)} records from {top} — a comparison across cohorts "
                f"confounds time with platform.")

    # ── themes, counted on the detractors of the most recent cohort ──────────────────────────────
    latest = list(groups)[-1]
    negs = [r for r in groups[latest] if rating_of(r) <= neg_max]
    pos = [r for r in groups[latest] if rating_of(r) >= 4]
    out["latest_cohort"] = latest
    out["n_detractors"] = len(negs)
    out["n_promoters"] = len(pos)

    audit: dict[str, list] = {}
    for label, pat in themes.items():
        rx = re.compile(pat, re.I)
        hits = [r for r in negs if rx.search(blob(r))]
        out["themes"][label] = len(hits)
        # THE AUDIT IS NOT OPTIONAL OUTPUT. It is what lets the reader see WHICH substring matched,
        # which is the only way to tell a real theme from a lexicon artefact.
        audit[label] = [{"title": g(r, "title"), "matched": rx.search(blob(r)).group(0)}
                        for r in hits][:12]
    out["theme_audit"] = audit

    compiled = [re.compile(p, re.I) for p in themes.values()]
    unmatched = [str(g(r, "title")) for r in negs if not any(rx.search(blob(r)) for rx in compiled)]
    out["detractors_matching_no_theme"] = unmatched[:20]
    if unmatched:
        out["confounds"].append(
            f"{len(unmatched)} detractor(s) matched NO theme — the lexicon has a blind spot. Add a "
            f"theme or state the gap.")

    for label, pat in praise.items():
        rx = re.compile(pat, re.I)
        out["praise"][label] = sum(1 for r in pos if rx.search(blob(r)))

    out["themes"] = dict(sorted(out["themes"].items(), key=lambda kv: -kv[1]))
    out["praise"] = dict(sorted(out["praise"].items(), key=lambda kv: -kv[1]))

    # ── candidate quotes — longest first, FULL text, so the model chooses from real material ─────
    def cand(rs: list, k: int = 8) -> list[dict]:
        top = sorted(rs, key=lambda r: -len(str(g(r, "text", default=""))))[:k]
        return [{"rating": rating_of(r), "date": str(g(r, "date")),
                 "source": domain(g(r, "_url", "url")),
                 "title": g(r, "title"), "text": g(r, "text")} for r in top]

    out["quotes"]["negative_candidates"] = cand(negs)
    out["quotes"]["positive_candidates"] = cand(pos)
    return out
