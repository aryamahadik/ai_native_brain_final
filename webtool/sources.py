"""SOURCE AUTHORITY — who is entitled to be believed about *this* claim.

This is the layer the web lane never had, and its absence is the measured root cause of the incident
that produced this file: a research turn about shipping rates read twelve pages, every one of them an
SEO affiliate site, and quoted an aggregator's *modelled* rate table as if it were a carrier's rate
card. No component in the pipeline could tell the difference, because nothing in the pipeline had any
concept of a source other than "how well does its title match the query".

MEASURED ON THE LIVE STACK, 2026-07-31 (all reproducible with tools/bench_websearch.py):
  · The cross-encoder reranker (cross-encoder/ms-marco-MiniLM-L-6-v2) is the LAST ranker before the
    read budget is spent. Given the real result pool for "cheapest shipping carrier for t-shirts small
    business 2026" it REORDERED the pool and returned a top-10 of 8 content farms and 0 primary
    sources. That is not a bug in the model — it is what the model is FOR. MS MARCO trains topical
    relevance, and a content farm's entire business is engineering its title to match a query. A
    relevance reranker therefore systematically *prefers* SEO content over the authoritative source,
    and it cannot be prompted out of it. Authority has to be a SEPARATE signal, computed here.
  · Query length decides whether authoritative sources are reachable AT ALL. "usps priority mail
    rates" (4 words) returned 5/7 primary-source results; "how much does it cost to ship a t-shirt
    with usps priority mail in 2026" (15 words) returned 0/10. See queryplan.py — ranking cannot
    recover a source that retrieval never surfaced.

THE CENTRAL IDEA — FIRST-PARTY vs THIRD-PARTY, not a reputation blocklist.
A blocklist of content farms cannot work: they are created faster than anyone can enumerate them, and
the failure generalises far beyond shipping. The durable, universal signal is *provenance relative to
the claim's subject*. If a question names FedEx, then fedex.com is the FIRST PARTY to FedEx's own
rates — nobody outranks the carrier on what the carrier charges. Every other domain is reporting
second-hand, however reputable it is. That single relation is computable from the query alone, needs
no network call, no list to maintain, and no vendor.

It deliberately does NOT mean "third-party is bad". A carrier is the worst possible source on whether
its own service is slow; Trustpilot and the BBB are the right sources for that, and a newspaper
investigating a company is worth more than the company's press page. So authority is scored PER CLAIM
KIND (see `claim_kind`): first-party wins for rates, specs, pricing, features and policy; independent
sources win for complaints, incidents, reputation and criticism. Getting that backwards would be its
own failure, so the two are kept explicitly apart.

DEGRADATION: pure-python, no network, no model, no optional dependency. Every function returns a
usable answer for input it has never seen (unknown domain → the neutral tier, never a guess).
"""
import re
from urllib.parse import urlparse

# ── tiers ────────────────────────────────────────────────────────────────────────────────────
# The score is a PRIOR on trustworthiness, combined with (not substituted for) topical relevance in
# search.rank_candidates. Values are spread widely on purpose: a 0.10 farm must not be able to
# out-rank a 1.00 primary source on relevance alone, which is exactly what happens today.
TIER_FIRST_PARTY = ("first_party", 1.00)   # the subject's own domain — the rate card, the changelog, the spec
TIER_OFFICIAL    = ("official",    0.95)   # government, standards bodies, regulators
TIER_REFERENCE   = ("reference",   0.85)   # encyclopedic / academic / primary research
TIER_NEWS        = ("news",        0.72)   # established newsrooms with editorial accountability
TIER_TRADE       = ("trade",       0.62)   # industry press, vendor engineering blogs
TIER_COMMUNITY   = ("community",   0.52)   # SO / GitHub / Reddit — high information value, ANECDOTAL authority
TIER_REVIEW      = ("review",      0.58)   # Trustpilot / BBB / G2 — weak on fact, STRONG on reputation claims
TIER_NEUTRAL     = ("neutral",     0.40)   # unknown domain: no evidence either way. The default.
TIER_AGGREGATOR  = ("aggregator",  0.26)   # comparison/affiliate sites that restate others' numbers
TIER_FARM        = ("content_farm", 0.10)  # keyword-engineered listicles

_OFFICIAL_TLD = (".gov", ".mil", ".gov.uk", ".europa.eu", ".int")
_ACADEMIC_TLD = (".edu", ".ac.uk", ".edu.au")

_REFERENCE = frozenset("""
wikipedia.org wikidata.org britannica.com arxiv.org pubmed.ncbi.nlm.nih.gov ncbi.nlm.nih.gov
nature.com science.org sciencedirect.com jstor.org acm.org ieee.org springer.com doi.org
plos.org bmj.com nejm.org thelancet.com semanticscholar.org rfc-editor.org ietf.org w3.org
iso.org unicode.org khronos.org ecma-international.org
""".split())

_NEWS = frozenset("""
reuters.com apnews.com bbc.com bbc.co.uk npr.org pbs.org ft.com wsj.com nytimes.com
washingtonpost.com theguardian.com economist.com bloomberg.com cnbc.com axios.com politico.com
theatlantic.com newyorker.com propublica.org apnews.com afp.com dw.com aljazeera.com
latimes.com chicagotribune.com usatoday.com time.com forbes.com fortune.com businessinsider.com
""".split())

_TRADE = frozenset("""
techcrunch.com theverge.com arstechnica.com wired.com zdnet.com infoworld.com theregister.com
venturebeat.com engadget.com anandtech.com tomshardware.com rtings.com consumerreports.org
supplychaindive.com freightwaves.com joc.com logisticsmgmt.com modernretail.co retaildive.com
""".split())

_COMMUNITY = frozenset("""
stackoverflow.com stackexchange.com superuser.com serverfault.com github.com gitlab.com
reddit.com news.ycombinator.com lobste.rs quora.com discourse.org
""".split())

_REVIEW = frozenset("""
trustpilot.com bbb.org sitejabber.com consumeraffairs.com g2.com capterra.com glassdoor.com
complaintsboard.com yelp.com pissedconsumer.com resellerratings.com
""".split())

# Aggregator/affiliate shapes. These are NOT a blocklist of bad actors — they are domains whose
# business model is restating other organisations' numbers, which is precisely the provenance
# distinction that failed. A number from here is second-hand BY CONSTRUCTION.
_AGGREGATOR_HINT = ("compare", "comparison", "vs-", "review", "bestof", "top10", "deals",
                    "coupon", "discount", "affiliate", "ratings")

# Listicle / affiliate title grammar. Measured against the real failing result set: these matched
# 8/8 of the content farms the reranker promoted, and 0/7 of the primary-source results.
_FARM_TITLE_RX = re.compile(
    r"(?i)^\s*(?:the\s+)?(?:\d+\s+)?"
    r"(?:best|top|cheapest|fastest|ultimate|complete|definitive|essential|easiest)\b"
    r".{0,80}?\b(?:guide|list|ways?|options?|tips?|in\s+20\d\d|for\s+20\d\d|20\d\d)\b")
_FARM_TITLE_ALT_RX = re.compile(
    r"(?i)\b(?:how much does it cost to|cheapest way to|best way to|complete guide to|"
    r"everything you need to know)\b")

# A generic keyword-stuffed domain ("atoship", "idshipthat", "thedigitalmerchant"): no brand, just
# the query's nouns glued together. Weak on its own — only ever used as a corroborating signal.
_STOPWORD_DOM = frozenset("the a an my your our best top cheap cheapest get go try app hq io co".split())


def registrable(host):
    """The registrable domain, well enough for our purposes ('www.fedex.com' -> 'fedex.com',
    'docs.aws.amazon.com' -> 'amazon.com'). Handles the common two-level public suffixes we actually
    meet; anything exotic simply keeps one extra label, which is harmless here because every consumer
    compares stems rather than requiring exact registry truth."""
    h = (host or "").lower().strip().rstrip(".")
    if h.startswith("www."):
        h = h[4:]
    parts = [p for p in h.split(".") if p]
    if len(parts) <= 2:
        return ".".join(parts)
    two = ".".join(parts[-2:])
    if two in ("co.uk", "com.au", "co.jp", "co.in", "com.br", "co.nz", "gov.uk", "ac.uk",
               "org.uk", "com.mx", "co.za", "com.sg", "ne.jp", "or.jp"):
        return ".".join(parts[-3:])
    return two


def _stem(host):
    """The brand token of a domain: 'fedex.com' -> 'fedex', 'postgresql.org' -> 'postgresql'."""
    reg = registrable(host)
    return reg.split(".")[0] if reg else ""


_ENTITY_STOP = frozenset("""
what who when where why how which is are was were the a an and or of for to in on at by with from
about into over after before does do did can could should would will shall may might must i you we
they it he she this that these those my our your their its as if then than so such but not no yes
much many more most less least best worst cheap cheapest fast fastest new latest current today
cost costs price prices rate rates compare comparison vs versus between among like unlike
small large big business company companies use using used get getting got make making made
""".split())

_TOKEN_RX = re.compile(r"[A-Za-z][A-Za-z0-9&'’\-\.]{1,}")


def query_entities(query):
    """The proper-noun-ish tokens a query is ABOUT — the candidate first parties.

    Deliberately crude and RECALL-oriented: it feeds a bonus, never a filter, so a false positive
    costs a small mis-ranking while a false negative costs the primary source entirely. Two signals,
    both cheap: a token that is capitalised mid-sentence, and any token that is not a stopword when
    the whole query is lowercase (users type 'fedex rates', not 'FedEx rates').

    Returns lowercase tokens with punctuation stripped, order-preserved, deduped.
    """
    q = query or ""
    toks = _TOKEN_RX.findall(q)
    if not toks:
        return []
    has_case = any(t[:1].isupper() for t in toks[1:])          # ignore the sentence-initial capital
    out, seen = [], set()
    for i, t in enumerate(toks):
        norm = re.sub(r"[^a-z0-9]", "", t.lower())
        if not norm or norm in _ENTITY_STOP or len(norm) < 2 or norm.isdigit():
            continue
        # With mixed case present, trust the capitalisation (skipping position 0). Without it, every
        # content word is a candidate — that is the all-lowercase query the user actually types.
        if has_case and i > 0 and not t[:1].isupper():
            continue
        if norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out


_LEFTOVER_MAX = 3      # chars a stem may have beyond the entities it consumed ('postgresql' - 'postgres')
_LEFTOVER_MIN_ENTITY = 6   # ...and only when the consumed entity is long enough to be distinctive


def is_first_party(url, entities):
    """Does this URL belong to one of the entities the query is about?

    NAIVE SUBSTRING MATCHING IS WRONG HERE, and dangerously so. The obvious rule — "the entity token
    appears in the domain stem" — grants first-party authority to `jiffylube.com` (oil changes) for a
    query about Jiffy Shirts, and to `apple-recipes.com` for a query about Apple's earnings. Both were
    caught by this module's own test. That is not a cosmetic mis-rank: the entity-confusion failure is
    already REAL on this stack (a live search for "Jiffy Shirts shipping delays complaints" returned
    jiffylube.com and jiffymix.com in the top 12), and handing those pages the maximum authority score
    would take an existing retrieval problem and promote it to the top of the evidence pack.

    So the rule is CONSUMPTION, not containment: peel query entities off the front of the stem and
    require what remains to be essentially nothing.
        jiffyshirts -> jiffy + shirts -> ""        first party      (both tokens are query entities)
        jiffylube   -> jiffy + "lube"              NOT first party  ('lube' is not in the query)
        applerecipes-> apple + "recipes"           NOT first party
        postgresql  -> postgres + "ql"             first party      (2 leftover chars, entity is long)
        upsell      -> ups + "ell"                 NOT first party  ('ups' is too short to bet on)
    The leftover allowance exists only for genuine name variants (postgres/postgresql, wiki/wikipedia)
    and is gated on a ≥6-character entity, because a 3-letter token like 'ups' collides with ordinary
    English far too often to extend any benefit of the doubt.
    """
    stem = _stem(urlparse(url or "").netloc)
    if not stem:
        return False
    s = re.sub(r"[^a-z0-9]", "", stem.lower())
    ents = [e for e in (entities or []) if e and len(e) >= 3]
    if not s or s in _STOPWORD_DOM or not ents:
        return False
    if s in ents:                                       # exact brand match — the common case
        return True

    rest, consumed, longest = s, 0, 0
    changed = True
    while changed and rest:
        changed = False
        for e in sorted(ents, key=len, reverse=True):   # longest-first so 'postgres' wins over 'post'
            if rest.startswith(e):
                rest = rest[len(e):]
                consumed += 1
                longest = max(longest, len(e))
                changed = True
                break
    if not consumed:
        return False
    if not rest:                                        # the stem is exactly the query's entities
        return True
    return len(rest) <= _LEFTOVER_MAX and longest >= _LEFTOVER_MIN_ENTITY


def _looks_like_farm(host, title, entities):
    """Corroborating signals for a keyword-engineered page. Requires TWO independent hits before it
    will label anything a farm, because a single signal has real false positives — a legitimate trade
    publication does write 'The 2026 Guide to …', and a real brand can own a short .app domain."""
    hits = []
    t = (title or "")
    if _FARM_TITLE_RX.search(t) or _FARM_TITLE_ALT_RX.search(t):
        hits.append("listicle-title")
    stem = re.sub(r"[^a-z0-9]", "", _stem(host).lower())
    if stem and len(stem) >= 8 and not any(stem == e or e in stem for e in (entities or [])):
        # A long, brandless, concatenated stem that is NOT one of the query's entities.
        if re.match(r"^(?:[a-z]{2,}){2,}$", stem) and sum(c in "aeiou" for c in stem) >= 3:
            hits.append("concatenated-stem")
    if any(h in host for h in _AGGREGATOR_HINT):
        hits.append("aggregator-token")
    tld = "." + host.rsplit(".", 1)[-1] if "." in host else ""
    if tld in (".app", ".io", ".co", ".shop", ".online", ".site", ".xyz") and "listicle-title" in hits:
        hits.append("commercial-tld")
    return (len(hits) >= 2), hits


def classify(url, query="", title="", entities=None):
    """Authority of ONE result. Returns
        {tier, score, first_party, reasons[]}

    `score` is a 0..1 prior. `tier` is a stable label the UI and the prompts can show the user, so a
    reader can see WHY a source was weighted — an authority score nobody can inspect is just another
    opaque ranker, and the point of this layer is that its reasoning is legible.
    """
    host = registrable(urlparse(url or "").netloc)
    if not host:
        return {"tier": TIER_NEUTRAL[0], "score": TIER_NEUTRAL[1], "first_party": False,
                "reasons": ["unparseable url"]}
    ents = entities if entities is not None else query_entities(query)
    reasons = []

    fp = is_first_party(url, ents)
    if fp:
        return {"tier": TIER_FIRST_PARTY[0], "score": TIER_FIRST_PARTY[1], "first_party": True,
                "reasons": [f"{host} is the subject's own domain"]}

    full = urlparse(url or "").netloc.lower()
    if any(full.endswith(t) or host.endswith(t) for t in _OFFICIAL_TLD):
        return {"tier": TIER_OFFICIAL[0], "score": TIER_OFFICIAL[1], "first_party": False,
                "reasons": ["government / official domain"]}
    if host in _REFERENCE or any(full.endswith(t) or host.endswith(t) for t in _ACADEMIC_TLD):
        return {"tier": TIER_REFERENCE[0], "score": TIER_REFERENCE[1], "first_party": False,
                "reasons": ["reference / academic source"]}
    if host in _NEWS:
        return {"tier": TIER_NEWS[0], "score": TIER_NEWS[1], "first_party": False,
                "reasons": ["established newsroom"]}
    if host in _REVIEW:
        return {"tier": TIER_REVIEW[0], "score": TIER_REVIEW[1], "first_party": False,
                "reasons": ["consumer-review platform (authoritative on REPUTATION, not on fact)"]}
    if host in _COMMUNITY:
        return {"tier": TIER_COMMUNITY[0], "score": TIER_COMMUNITY[1], "first_party": False,
                "reasons": ["community source — treat as anecdote unless corroborated"]}
    if host in _TRADE:
        return {"tier": TIER_TRADE[0], "score": TIER_TRADE[1], "first_party": False,
                "reasons": ["industry publication"]}

    farm, hits = _looks_like_farm(host, title, ents)
    if farm:
        return {"tier": TIER_FARM[0], "score": TIER_FARM[1], "first_party": False,
                "reasons": ["keyword-engineered page (" + ", ".join(hits) + ")"]}
    if any(h in host for h in _AGGREGATOR_HINT):
        return {"tier": TIER_AGGREGATOR[0], "score": TIER_AGGREGATOR[1], "first_party": False,
                "reasons": ["comparison/affiliate site — restates others' figures"]}
    if hits:
        reasons.append("weak farm signal: " + ", ".join(hits))
    return {"tier": TIER_NEUTRAL[0], "score": TIER_NEUTRAL[1], "first_party": False,
            "reasons": reasons or ["unrecognised domain — no authority evidence either way"]}


# ── what KIND of claim is being asked for ────────────────────────────────────────────────────
# This decides whether first-party authority is the right prior at all. Getting it backwards would
# make the company's own marketing page the top source on its own delivery failures.
_REPUTATION_RX = re.compile(
    r"(?i)\b(complaint|complaints|review|reviews|scam|fraud|lawsuit|sued|class action|"
    r"delay|delays|delayed|late|slow|bad|worst|problem|problems|issue|issues|"
    r"experience|reliability|trustworthy|legit|rip.?off|refund|customer service)\b")
_SPEC_RX = re.compile(
    r"(?i)\b(rate|rates|pricing|price|prices|cost|costs|fee|fees|surcharge|tariff|"
    r"spec|specs|specification|limit|limits|quota|sla|api|endpoint|version|changelog|"
    r"release notes|documentation|docs|policy|terms|dimension|weight)\b")
# STRONG news markers name an EVENT — something happened at a point in time. These outrank a spec
# word, because "US postal rate increase ANNOUNCEMENT 2026" is a news question that merely contains
# the word "rate". Getting that order wrong is not cosmetic: it mis-set the claim kind, which then
# suppressed the news carve-out in queryplan and cost that query 4 of its 5 authoritative sources on
# the benchmark. WEAK markers ("today", "this week") only break a tie — they attach to plenty of
# evergreen questions and must not hijack a genuine spec lookup.
_NEWS_STRONG_RX = re.compile(
    r"(?i)\b(news|announced|announces|announcement|unveiled|launch|launches|launched|"
    r"acquired|acquisition|merger|outage|breaking|recall|lawsuit filed|earnings|"
    r"released|release notes|changelog|shut down|discontinued)\b")
_NEWS_WEAK_RX = re.compile(
    r"(?i)\b(today|yesterday|this week|this month|right now|latest|current|recent|reported)\b")


def claim_kind(query):
    """Which authority prior applies: 'spec' · 'reputation' · 'news' · 'general'.

    Order matters and each position is deliberate:
      1. REPUTATION first. 'Jiffy shipping rates complaints' contains a spec word AND a reputation
         word, and there the user is asking about the complaints, not the rate card. When both fire,
         the independent source is the safer prior — over-trusting a company about itself is a worse
         failure than under-trusting it.
      2. STRONG NEWS beats spec, for the reason recorded above the regexes.
      3. SPEC.
      4. WEAK news, then general.
    """
    q = query or ""
    if _REPUTATION_RX.search(q):
        return "reputation"
    if _NEWS_STRONG_RX.search(q):
        return "news"
    if _SPEC_RX.search(q):
        return "spec"
    if _NEWS_WEAK_RX.search(q):
        return "news"
    return "general"


# Per-claim-kind multipliers applied to the tier score. A value > 1 means "this tier is unusually
# well placed to answer THIS kind of question"; < 1 means the opposite. Capped at 1.0 downstream.
_KIND_WEIGHT = {
    "spec":       {"first_party": 1.00, "official": 1.00, "reference": 0.95, "news": 0.80,
                   "trade": 0.85, "community": 0.70, "review": 0.45, "neutral": 0.55,
                   "aggregator": 0.40, "content_farm": 0.15},
    "reputation": {"first_party": 0.35, "official": 1.00, "reference": 0.75, "news": 1.00,
                   "trade": 0.90, "community": 0.95, "review": 1.00, "neutral": 0.60,
                   "aggregator": 0.55, "content_farm": 0.20},
    "news":       {"first_party": 0.90, "official": 1.00, "reference": 0.80, "news": 1.00,
                   "trade": 0.95, "community": 0.65, "review": 0.40, "neutral": 0.55,
                   "aggregator": 0.35, "content_farm": 0.15},
    "general":    {"first_party": 0.95, "official": 1.00, "reference": 1.00, "news": 0.90,
                   "trade": 0.85, "community": 0.75, "review": 0.60, "neutral": 0.60,
                   "aggregator": 0.45, "content_farm": 0.20},
}


def authority(url, query="", title="", entities=None, kind=None):
    """The number the ranker uses: tier prior × how well that tier suits THIS claim kind.

    Returns the full dict from `classify` plus `authority` (0..1) and `kind`, so every consumer can
    show its work rather than just its verdict.
    """
    c = classify(url, query=query, title=title, entities=entities)
    k = kind or claim_kind(query)
    w = _KIND_WEIGHT.get(k, _KIND_WEIGHT["general"]).get(c["tier"], 0.6)
    c["kind"] = k
    c["authority"] = round(min(1.0, c["score"] * w), 4)
    return c


def annotate(results, query, kind=None):
    """Attach authority to a whole result list IN PLACE and return it. One entity extraction for the
    batch — the per-result call would otherwise re-parse the query for every candidate."""
    ents = query_entities(query)
    k = kind or claim_kind(query)
    for r in results or []:
        a = authority(r.get("url", ""), query=query, title=r.get("title", ""), entities=ents, kind=k)
        r["authority"] = a["authority"]
        r["authority_tier"] = a["tier"]
        r["first_party"] = a["first_party"]
        r["authority_why"] = "; ".join(a["reasons"])[:180]
    return results


def blend_rank(results, query, kind=None, weight_authority=None, weight_relevance=None,
               guarantee_first_party=True):
    """Final ordering: topical relevance AND authority, plus a hard floor that no score can override.

    THE BLEND. `rerank_score` is a cross-encoder logit — unbounded, and its scale shifts per query —
    so it is min-max normalised across the pool before mixing. Without that, a query whose scores
    happen to sit in [4.1, 4.3] would let relevance swamp authority while another in [-8, 2] would do
    the reverse, and the weights would mean nothing.

    THE GUARANTEE, which is the part that actually fixes the incident. Blending alone is still a
    score, and a score can always be beaten: eight content farms with excellent title matches can
    outweigh one carrier page. The measured failure was 12/12 SEO pages and ZERO primary sources, so
    the fix has to be structural — if the pool contains a first-party source for this question, one
    is PROMOTED into the top `FIRST_PARTY_FLOOR` slots regardless of its relevance score. It is a
    floor, not a boost: it moves exactly as many results as needed and never reorders anything else.

    Does not apply to `reputation` questions. There the first party is the least reliable narrator
    about itself, and forcing the company's own page into a complaints investigation would be this
    fix causing the failure it was written to prevent.
    """
    rs = list(results or [])
    if not rs:
        return rs
    k = kind or claim_kind(query)
    annotate(rs, query, kind=k)

    scored = [r for r in rs if r.get("rerank_score") is not None]
    lo = min((r["rerank_score"] for r in scored), default=0.0)
    hi = max((r["rerank_score"] for r in scored), default=0.0)
    span = (hi - lo) or 1.0

    wa = _cfg("AUTHORITY_WEIGHT", 0.45) if weight_authority is None else weight_authority
    wr = _cfg("RELEVANCE_WEIGHT", 0.55) if weight_relevance is None else weight_relevance
    for i, r in enumerate(rs):
        raw = r.get("rerank_score")
        # No cross-encoder score (reranker off/failed, or below the scored pool) → fall back to the
        # candidate's existing rank so relevance still contributes rather than collapsing to 0.5.
        rel = ((raw - lo) / span) if raw is not None else max(0.0, 1.0 - i / max(1, len(rs)))
        r["relevance_norm"] = round(rel, 4)
        r["final_score"] = round(wr * rel + wa * float(r.get("authority") or 0.0), 4)

    ranked = sorted(rs, key=lambda r: -r.get("final_score", 0.0))

    if guarantee_first_party and k != "reputation":
        floor = int(_cfg("FIRST_PARTY_FLOOR", 1))
        if floor > 0 and not any(r.get("first_party") for r in ranked[:floor]):
            for i, r in enumerate(ranked):
                if r.get("first_party"):
                    r["promoted"] = "first-party floor: the subject's own source must be read"
                    ranked.insert(floor - 1, ranked.pop(i))
                    break
    return ranked


def _cfg(name, default):
    """Read a knob from webtool.config without importing it at module load — sources.py is imported
    by config-adjacent code and must stay dependency-free at import time."""
    try:
        from . import config
        return getattr(config, name, default)
    except Exception:                                          # noqa: BLE001
        return default


def primary_domains(query, results=None):
    """Domains that ARE the first party for this query — used by queryplan to issue a targeted
    `site:` lane so the primary source is RETRIEVED, not merely ranked once it happens to appear.
    Sourced from results we already have, so it costs nothing and can never invent a domain."""
    ents = query_entities(query)
    out, seen = [], set()
    for r in results or []:
        u = r.get("url") or ""
        if is_first_party(u, ents):
            d = registrable(urlparse(u).netloc)
            if d and d not in seen:
                seen.add(d)
                out.append(d)
    return out
