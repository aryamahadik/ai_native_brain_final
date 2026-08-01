"""EVIDENCE VERIFICATION — is this number what it looks like, and do the sources actually agree?

The web lane had no layer between "pages were read" and "the model writes the answer". Every failure
in the post-mortem that produced this file happened in that gap:

    "I read for extraction, not for understanding. I was hunting for numbers to paste into cells.
     I skipped methodology sections. I ignored disclaimers. ShipCompare literally said 'treat this
     as a comparison starting point, not a live rate feed' — I read that sentence and did exactly
     the opposite."
    "I never use tool outputs to challenge other tool outputs. I never reconcile contradictions."

Two distinct defects, and they need two distinct mechanisms.

① PROVENANCE — a number's TYPE is not visible in the number.
   "$8.42" reads identically whether it is a carrier's published rate, a blogger's average, or the
   output of somebody's linear model. The distinguishing information is almost always present on the
   page, in prose, and usually FAR from the figure — in a methodology note or a footer disclaimer.
   `provenance()` finds those sentences and attaches them to the page, so the caveat travels with the
   evidence instead of being silently dropped. (This is also why the head+tail truncation added to
   extract.py matters: head-only truncation was deleting the bottom of 37.9% of pages, which is
   exactly where disclaimers live. Detection here would be pointless if the text never survived.)

② CONFLICT — divergent figures across sources are the single most damaging input to an LLM.
   Published measurement: with one supporting passage models answer correctly 82.9-97.6% of the
   time; with two CONTRADICTORY passages and a naive prompt that collapses to 2.1-10%. The failure
   mode is not confusion, it is silent selection — the model picks the value matching its prior and
   reports it with no sign that anything disagreed. The same literature finds that explicitly telling
   a model to look for contradictions recovers most of the loss. So this module does both halves:
   it DETECTS divergence arithmetically, and it hands the model a structured conflict block it cannot
   read past.

DESIGN CONSTRAINTS
  · No model call, no network, no dependency. This runs on every read page in the hot path.
  · It never removes or rewrites evidence. It ANNOTATES. A detector that silently dropped a page
    would be a new way to lose the truth, and the point of this file is to stop losing it.
  · It never decides which conflicting source is right. It reports the conflict with each side's
    authority and date and lets the answer layer — and ultimately the reader — adjudicate. Silently
    resolving a conflict is the exact behaviour being fixed.
"""
import re
from collections import defaultdict

# ── ① provenance: what KIND of number is this page publishing? ───────────────────────────────
# Ordered strongest-signal-first. Each pattern is written to match the sentence a publisher writes
# when they are telling you not to trust the figure as authoritative.
_PROVENANCE_RX = (
    ("modelled", re.compile(
        r"(?i)\b(simplified (?:linear )?model|modell?ed|our model|this model|"
        r"algorithmic(?:ally)? (?:derived|generated)|calculated using|based on our (?:formula|calculation)|"
        r"illustrative|for illustration|hypothetical|simulated)\b")),
    ("estimate", re.compile(
        r"(?i)\b(estimate[sd]?|estimation|approximate(?:ly)?|roughly|around|about|ballpark|"
        r"average(?:s|d)?|typical(?:ly)?|indicative|starting point|rule of thumb)\b")),
    ("not_live", re.compile(
        r"(?i)\b(not (?:a )?(?:live|real[- ]time|actual|official) (?:rate|price|quote|feed|data)|"
        r"does not reflect|may not reflect|for (?:comparison|reference|informational) purposes|"
        r"subject to change|check with (?:the )?(?:carrier|provider|vendor)|"
        r"contact (?:us|sales) for (?:a )?(?:quote|pricing)|prices? (?:may )?vary|"
        r"your (?:actual )?(?:rate|price|cost) (?:may|will) (?:differ|vary))\b")),
    ("projection", re.compile(
        r"(?i)\b(projected|projection|forecast(?:ed)?|expected to|anticipated|"
        r"we (?:expect|predict)|outlook|guidance)\b")),
    ("dated", re.compile(
        r"(?i)\b(as of \w+ \d{4}|as of \d{4}|effective \w+ \d{1,2},? \d{4}|"
        r"last updated|rates? (?:shown|listed) (?:are|were) (?:from|as of))\b")),
    ("speculation", re.compile(
        r"(?i)\b(could|may|might|potentially|possibly|reportedly|rumou?red|allegedly|"
        r"is said to|appears to)\b")),
)

# Sentence splitter that will not break on "$1,234.56", "U.S.", "approx." or "Jan. 5".
_SENT_RX = re.compile(r"(?<=[.!?])\s+(?=[A-Z“\"(])")
_ABBR = re.compile(r"(?i)\b(?:u\.s|e\.g|i\.e|approx|est|inc|ltd|vs|no|fig|ch|pp|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\.$")


def sentences(text, limit=4000):
    """Rough sentence split, good enough to quote a caveat back to the model. Merges a fragment whose
    predecessor ended in a known abbreviation so "as of Jan. 2026 the rate is X" stays one sentence."""
    parts = _SENT_RX.split((text or "").strip())
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if out and _ABBR.search(out[-1]):
            out[-1] = out[-1] + " " + p
        else:
            out.append(p)
        if len(out) >= limit:
            break
    return out


# Words whose presence makes a sentence about FIGURES rather than about anything else. A page of
# prose containing "roughly" in a sentence about the weather is not publishing an estimate.
_FIGURE_NEAR = re.compile(r"(?i)(\$|£|€|\d[\d,]*\.?\d*\s*(?:%|percent|usd|eur|gbp|kg|lbs?|oz|days?|"
                          r"hours?|business days?|cents?)|\brate|\bprice|\bcost|\bfee|\bcharge)")


def provenance(text, max_flags=6):
    """What kind of figures is this page publishing? Returns {kinds:[...], notes:[{kind, sentence}]}.

    A flag is raised ONLY when the qualifying language sits in a sentence that also concerns money,
    rates or measured quantities. Without that gate the word "about" alone would mark every page on
    the web as an estimate, and a detector that fires everywhere carries no information.
    """
    notes, kinds = [], []
    for s in sentences(text or ""):
        if len(s) > 600 or not _FIGURE_NEAR.search(s):
            continue
        for kind, rx in _PROVENANCE_RX:
            if rx.search(s):
                if kind not in kinds:
                    kinds.append(kind)
                notes.append({"kind": kind, "sentence": re.sub(r"\s+", " ", s).strip()[:320]})
                break
        if len(notes) >= max_flags:
            break
    return {"kinds": kinds, "notes": notes}


# The kinds that must downgrade a figure from "fact" to "second-hand or approximate". `dated` and
# `speculation` are informative but do not by themselves mean the number is unusable.
_HARD_KINDS = ("modelled", "not_live", "projection")


def is_authoritative_figure(prov):
    """True when nothing on the page says its numbers are modelled, illustrative or not live."""
    return not any(k in (prov.get("kinds") or ()) for k in _HARD_KINDS)


# ── ② numeric claims + cross-source conflict ─────────────────────────────────────────────────
_NUM_RX = re.compile(r"""
    (?P<cur>[$£€])\s?(?P<curval>\d[\d,]*(?:\.\d+)?)          # $8.42
  | (?P<pctval>\d[\d,]*(?:\.\d+)?)\s?(?P<pct>%|percent\b)     # 24%
  | (?P<val>\d[\d,]*(?:\.\d+)?)\s?(?P<unit>
        usd|eur|gbp|dollars?|cents?|kg|kilograms?|lbs?|pounds?|oz|ounces?|
        business\ days?|days?|hours?|weeks?|months?|years?|minutes?)\b
""", re.X | re.I)

_UNIT_CLASS = {
    "usd": "money", "eur": "money", "gbp": "money", "dollar": "money", "dollars": "money",
    "cent": "money", "cents": "money", "$": "money", "£": "money", "€": "money",
    "%": "percent", "percent": "percent",
    "kg": "mass", "kilogram": "mass", "kilograms": "mass", "lb": "mass", "lbs": "mass",
    "pound": "mass", "pounds": "mass", "oz": "mass", "ounce": "mass", "ounces": "mass",
    "day": "duration", "days": "duration", "business day": "duration", "business days": "duration",
    "hour": "duration", "hours": "duration", "week": "duration", "weeks": "duration",
    "month": "duration", "months": "duration", "year": "duration", "years": "duration",
    "minute": "duration", "minutes": "duration",
}

_CTX_STOP = frozenset("""
the a an is are was were be to of for and or in on at with from by as it this that these those
you your we our they their he she i me my but if then so than there here what which who when where
how why all any some each more most other such no not only own same too very can will just
""".split())


def numeric_claims(text, url=None, max_claims=60, window=90):
    """Every figure on a page, with the words around it.

    The context window is what makes a figure comparable across sources — "$8.42" alone is not a
    claim about anything. Kept deliberately small (±90 chars) so the keyword overlap used for
    matching stays specific; a paragraph-sized window matches everything to everything.
    """
    out = []
    t = re.sub(r"[ \t]+", " ", text or "")
    for m in _NUM_RX.finditer(t):
        if m.group("cur"):
            raw, unit = m.group("curval"), m.group("cur")
        elif m.group("pct"):
            raw, unit = m.group("pctval"), "%"
        else:
            raw, unit = m.group("val"), (m.group("unit") or "").lower()
        try:
            val = float(raw.replace(",", ""))
        except ValueError:
            continue
        cls = _UNIT_CLASS.get(unit.lower().strip(), None)
        if cls is None:
            continue
        a, b = max(0, m.start() - window), min(len(t), m.end() + window)
        ctx = re.sub(r"\s+", " ", t[a:b]).strip()
        out.append({"value": val, "unit": unit.lower().strip(), "unit_class": cls,
                    "context": ctx, "url": url, "span": m.group(0).strip()})
        if len(out) >= max_claims:
            break
    return out


def _ctx_keys(ctx):
    """Content words of a claim's context, used to decide whether two figures are about the SAME
    thing. Numbers are excluded — otherwise two unrelated claims would 'match' on their own values."""
    ws = re.findall(r"[a-z][a-z\-]{2,}", (ctx or "").lower())
    return {w for w in ws if w not in _CTX_STOP}


def _same_subject(a, b, min_overlap=3):
    """Two claims concern the same subject when their contexts share enough distinctive words.

    A conservative threshold on purpose: a FALSE conflict is worse than a missed one. Telling a user
    that two sources disagree when they are discussing different things destroys trust in every real
    conflict the system reports, and the reader has no way to check.
    """
    ka, kb = _ctx_keys(a["context"]), _ctx_keys(b["context"])
    if not ka or not kb:
        return False
    return len(ka & kb) >= min_overlap


def _diverges(a, b, rel_tol=0.15):
    """Do two same-subject figures actually disagree? Relative difference beyond `rel_tol`.
    Percentages use an ABSOLUTE difference instead: 2% vs 4% is a doubling that a 15% relative
    test would wave through as agreement."""
    if a["unit_class"] != b["unit_class"]:
        return False
    x, y = a["value"], b["value"]
    if a["unit_class"] == "percent":
        return abs(x - y) >= 1.0
    hi = max(abs(x), abs(y))
    if hi == 0:
        return False
    return abs(x - y) / hi > rel_tol


def conflicts(pages, rel_tol=0.15, max_report=8, min_overlap=3):
    """Cross-source numeric disagreement.

    `pages` = [{url, title, text, authority?, authority_tier?, date?}]. Returns a list of conflicts,
    each naming both sides with their value, source, authority tier and date, so the answer layer can
    say "A says X (first-party, 2026-06) while B says Y (aggregator, undated)" — which is a genuinely
    useful sentence — instead of silently picking one.

    Only compares claims from DIFFERENT sources. Two figures on one page are usually a table's rows,
    not a contradiction.
    """
    claims = []
    for p in pages or []:
        for c in numeric_claims(p.get("text") or "", p.get("url")):
            c["title"] = p.get("title") or ""
            c["authority"] = p.get("authority")
            c["tier"] = p.get("authority_tier")
            c["date"] = p.get("date")
            claims.append(c)

    by_class = defaultdict(list)
    for c in claims:
        by_class[c["unit_class"]].append(c)

    seen, out = set(), []
    for cls, group in by_class.items():
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                if a["url"] == b["url"] or not a["url"] or not b["url"]:
                    continue
                if not _same_subject(a, b, min_overlap) or not _diverges(a, b, rel_tol):
                    continue
                key = (round(a["value"], 4), round(b["value"], 4), a["url"], b["url"])
                if key in seen:
                    continue
                seen.add(key)
                shared = sorted(_ctx_keys(a["context"]) & _ctx_keys(b["context"]))[:6]
                out.append({"unit_class": cls, "about": " ".join(shared), "a": a, "b": b,
                            "spread": abs(a["value"] - b["value"])})
            if len(out) >= max_report:
                break
    out.sort(key=lambda c: -c["spread"])
    return out[:max_report]


# ── the block the model is shown ─────────────────────────────────────────────────────────────
def evidence_notes(pages, conflict_list=None, max_chars=3000):
    """A compact, explicit EVIDENCE QUALITY block for the synthesis prompt.

    This exists because annotating the data structure is not enough — the model only acts on what is
    in its context, and the measured recovery from contradiction damage comes specifically from
    telling the model that conflicts exist and to address them. So the conflicts are stated in
    prose, up front, with both values, rather than left for the model to notice while reading eight
    pages of extracted text (which is precisely what it does not do).

    Returns "" when there is nothing to say — an empty quality block on a clean evidence set is
    noise, and noise trains the reader to skip the block that matters.
    """
    lines = []
    flagged = [(p, p.get("provenance") or {}) for p in (pages or [])]
    flagged = [(p, pr) for p, pr in flagged if pr.get("kinds")]
    if flagged:
        lines.append("FIGURE PROVENANCE — these sources qualify their own numbers. Do not report a "
                     "figure from them as a measured or official value; say what it is:")
        for p, pr in flagged[:6]:
            kinds = ", ".join(pr["kinds"])
            note = (pr.get("notes") or [{}])[0].get("sentence", "")
            lines.append(f"  · {p.get('url', '')} [{kinds}] — the page itself says: \"{note}\"")

    if conflict_list:
        lines.append("")
        lines.append("SOURCES DISAGREE — you MUST address each of these explicitly in the answer. "
                     "Give both figures with their sources; if one is more authoritative or more "
                     "recent, say which and why. Do NOT silently pick one:")
        for c in conflict_list[:6]:
            a, b = c["a"], c["b"]
            lines.append(
                f"  · on \"{c['about']}\": {a['span']} ({a.get('tier') or 'unknown'}"
                f"{', ' + a['date'] if a.get('date') else ', undated'}, {a['url']}) "
                f"vs {b['span']} ({b.get('tier') or 'unknown'}"
                f"{', ' + b['date'] if b.get('date') else ', undated'}, {b['url']})")

    if not lines:
        return ""
    return ("\n\n[EVIDENCE QUALITY — read before writing]\n" + "\n".join(lines))[:max_chars]


def unsupported_numbers(answer, pages, max_report=10):
    """Figures the ANSWER states that appear in NO source it read.

    This is the deterministic half of "remove unsupported precision". The reported failure was an
    answer carrying exact savings, exact order-mix percentages and exact annual totals that no page
    ever published — numbers that read as findings but were the model's own arithmetic or invention,
    with the assumptions never shown.

    ⚠️ AN UNMATCHED NUMBER IS NOT PROOF OF FABRICATION, and this must never be presented as if it
    were. A legitimately DERIVED figure ($10.20 + $2.00 = $12.20) is also absent from every source,
    and so is a correctly-rounded one. That is precisely why the finding is phrased as "show the
    arithmetic or name the assumption" rather than "this is wrong": the defect being fixed is
    unexplained precision, and both a fabricated number and an unexplained derivation are that.

    Matching is on the NUMERIC VALUE, not the string, so "$1,234.50" in the answer matches "1234.5"
    in a source. Small integers (<= `_TRIVIAL_MAX`) are ignored — "3 carriers", "2 lb", "top 5" are
    ordinary prose, and flagging them would bury the real findings in noise.
    """
    src = set()
    for p in pages or []:
        for c in numeric_claims(p.get("text") or "", p.get("url"), max_claims=4000):
            src.add(round(c["value"], 4))
    # Also accept any bare number in the source text — numeric_claims only keeps unit-bearing figures,
    # and a rate quoted as a plain number in a table cell is still a published figure.
    for p in pages or []:
        for m in re.finditer(r"\d[\d,]*(?:\.\d+)?", (p.get("text") or "")[:200000]):
            try:
                src.add(round(float(m.group(0).replace(",", "")), 4))
            except ValueError:
                pass

    # Scan EVERY number in the answer, not just unit-bearing ones. `_NUM_RX` requires a currency
    # symbol, a percent or a known unit — but "break-even is at 1,850 orders" and "37.5% of orders"
    # carry no such unit, and those bare counts are precisely the unexplained precision being hunted.
    # Caught by the module's own test: 1,850 was silently missed by the unit-bearing scan.
    text = answer or ""
    cite_spans = [(m.start(), m.end()) for m in re.finditer(r"\[\d{1,3}\]", text)]
    out, seen = [], set()
    for m in re.finditer(r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?![\w])", text):
        # A citation marker [12] is a number in the text but not a claim.
        if any(a <= m.start() < b for a, b in cite_spans):
            continue
        raw = m.group(1)
        try:
            val = float(raw.replace(",", ""))
        except ValueError:
            continue
        if val <= _TRIVIAL_MAX and float(val).is_integer():
            continue
        # A plain year is prose ("in 2026"), not a quantity claim.
        if float(val).is_integer() and 1900 <= val <= 2100 and "," not in raw and "." not in raw:
            continue
        key = round(val, 4)
        if key in src or key in seen:
            continue
        seen.add(key)
        a = max(0, m.start() - 70)
        out.append({"value": val, "span": m.group(0).strip(),
                    "context": re.sub(r"\s+", " ", (answer or "")[a:m.end() + 70]).strip()})
        if len(out) >= max_report:
            break
    return out


_TRIVIAL_MAX = 12       # "3 carriers", "top 5", "2 lb" — prose, not a claim


def assess(pages):
    """One call for the gather path: annotate each page with its provenance, compute cross-source
    conflicts, and return (pages, conflicts, notes_block). Never raises — a verification layer that
    can sink a completed search would trade a soft failure for a hard one."""
    try:
        for p in pages or []:
            p["provenance"] = provenance(p.get("text") or "")
            p["figures_authoritative"] = is_authoritative_figure(p["provenance"])
        cf = conflicts(pages)
        return pages, cf, evidence_notes(pages, cf)
    except Exception as e:                                    # noqa: BLE001
        print(f"[webtool.verify] assess failed ({type(e).__name__}: {str(e)[:120]}) — "
              f"evidence passes through unannotated", flush=True)
        return pages, [], ""
