"""QUERY PLANNING — how many searches to run, and what shape each one takes.

Two independent failures live here, and both are measured on this stack rather than argued.

① QUERY LENGTH DECIDES WHETHER PRIMARY SOURCES ARE REACHABLE AT ALL.
   Live SearXNG, 2026-07-31, identical backend, same instant:
       "usps priority mail rates"                                    ( 4 words) -> 5/7  primary sources
       "how much does it cost to ship a t-shirt with usps ... 2026"  (15 words) -> 0/10 primary sources
       "shipping rates comparison usps ups fedex"                    ( 6 words) -> 0/11 content farms
       "what is the cheapest shipping carrier for a small t-shirt
        business in 2026 comparison"                                 (14 words) -> 6/10 content farms,
                                                                                  incl. FOUR FLIGHT-BOOKING
                                                                                  SITES ranked for "cheapest"
   A long natural-language query is scored by a keyword engine as a bag of common words, so the
   adjectives ("cheapest", "best", "small") dominate the entities, and the pages engineered around
   those adjectives — affiliate listicles — win. No amount of reranking recovers a primary source
   that was never retrieved. This is upstream of everything else in the lane.

   AND THE PROMPT WAS CAUSING IT. prompt.FRAME_SYSTEM instructs the planner to keep every entity in
   every query, re-anchor the subject in every query, and append HyDE noun-phrases to the literal
   query. Each rule is individually reasonable and their sum is a 15-word query. Anthropic's own
   published guidance for their research agent names long queries as a known agent failure mode and
   tells the model to keep them short — and states plainly that prompt steering alone is not
   sufficient, which is why `shape` below is a DETERMINISTIC post-processor over whatever the model
   returns, not another paragraph of instruction.

② MORE SEARCHING MAKES ANSWERS LESS FACTUAL.
   Published measurement across frontier models: as tool calls scale from 2 to 150, fact-check
   accuracy of citations falls ~42% while link-validity and topical relevance stay flat above 92% —
   i.e. the citations keep LOOKING fine while becoming wrong. The reported optimum is around seven
   searches, past which added search raises raw answer accuracy but degrades abstention (the agent
   answers things it should have declined).
   The current lane allows REGULAR_MAX_QUERIES=8 PER ROUND across WEB_MAX_ROUNDS=2 — sixteen searches
   — against REGULAR_READ_N=5 reads per round. It is built to search more than it reads, which is
   exactly the ratio the post-mortem identified: "I use breadth to hide shallowness."

   So the budget here is a NUMBER, capped on TOTAL searches across all rounds rather than per round,
   and it is scaled to the question rather than fixed. Reads are budgeted to MEET OR EXCEED searches.

This module is pure and offline: no model call, no network. It shapes and bounds; it never decides
what a query means — that stays with the planner LLM.
"""
import re

from . import config, sources

# ⚠️ WHAT I FIRST BELIEVED, AND WHAT MEASUREMENT ACTUALLY SHOWED — read before tuning this.
# The hypothesis was "shorter queries retrieve better sources", and compression alone DOES NOT
# deliver that. Running the shaper over 6 real questions against the live index moved the
# first-party hit rate from 0/57 to just 1/57. Length is real but it is a second-order effect.
#
# The decisive variable is whether the query NAMES THE ENTITY THAT OWNS THE ANSWER:
#     "cheapest shipping carrier small business 2026"   -> mean authority 0.24, 0/10 authoritative
#     "usps ups fedex ground shipping rates"            -> mean authority 0.99, 7/7 authoritative
#     "best way to ship t-shirts cheaply"               -> mean authority 0.30, 1/10
#     "usps priority mail flat rate dimensions"         -> mean authority 0.99, 7/7
# Same topic, same instant, same backend. You do not find the cheapest carrier by searching for the
# word "cheapest" — you find the carriers' rate cards and compare them. The superlative is the
# REASONING task; the entities are the RETRIEVAL task. Conflating the two is what returns a page of
# affiliate listicles, because a listicle is precisely a document optimised for the superlative.
# (Honest limit: on two further pairs whose noun form named vendors but whose answer lives in
# comparison articles — "salesforce hubspot pipedrive pricing", "postgres REINDEX CONCURRENTLY
# documentation" — the effect was flat and slightly negative. n is small. The entity-naming effect
# is large and repeatable; the adjective-dropping effect is supportive, not decisive.)
#
# So this module drops evaluative adjectives from the RETRIEVAL string only, and the heavier lift —
# expanding "shipping carrier" into "usps ups fedex" — belongs to the planner prompt, which has the
# world knowledge to name candidates. Both are needed; neither alone is sufficient.

# Evaluative / commercial framing. These are the user's INTENT, which the answer must honour — but as
# search terms they select for documents written to rank for them. Removed from the retrieval string,
# never from the question the model is answering.
_EVALUATIVE = frozenset("""
best worst cheapest cheap cheaper expensive affordable priciest top greatest finest leading
fastest quickest slowest easiest simplest hardest ultimate definitive essential perfect ideal
recommended popular favourite favorite must-have worth trending
""".split())

# Filler that carries no retrieval signal. Dropping these is safe because a keyword index does not
# score them anyway — but they DO dilute the weight of the tokens that matter. Deliberately EXCLUDES
# negations and comparatives that change meaning ('not', 'without', 'vs', 'before', 'after').
_FILLER = frozenset("""
a an the is are was were be been being am do does did doing done have has had having
i me my we our us you your he she it they them their this that these those
what which who whom whose when where why how
can could shall should will would may might must
of for to in on at by with from into onto about as if then so such there here
much many any some all each every other another
please tell show give find get me know need want like really just very quite
does it cost costs costing
""".split())

# Operators and shapes that must survive shaping untouched.
_OPERATOR_RX = re.compile(r'^(site:|filetype:|inurl:|intitle:|-|")')
_QUOTED_RX = re.compile(r'"[^"]+"')
_YEAR_RX = re.compile(r"^(19|20)\d\d$")


def shape(query, max_terms=None, keep_years=True, drop_evaluative=None):
    """Compress ONE query to its retrieval core, deterministically and losslessly for entities.

    Keeps, in original order: quoted phrases, search operators, negations, numbers/years, and every
    non-filler token — then truncates to `max_terms` content tokens. Order is preserved because
    keyword engines weight leading terms more, and the planner puts the subject first.

    `drop_evaluative` removes superlatives ("cheapest", "best") from the RETRIEVAL string only. The
    user's question keeps them — the model still has to answer which one IS cheapest — but searching
    for the word selects for documents engineered to rank for it. See the measurement above.

    It is deliberately conservative: it removes only words from two closed lists. It will not stem,
    synonymise, reorder or drop an unrecognised word, because a query shaper that "improves" the
    query by guessing is how a search silently starts answering a different question.
    """
    q = (query or "").strip()
    if not q:
        return ""
    cap = int(max_terms or config.QUERY_MAX_TERMS)
    drop_eval = config.QUERY_DROP_EVALUATIVE if drop_evaluative is None else drop_evaluative

    # Protect quoted phrases from tokenisation — they are an explicit user/planner instruction.
    holds = {}
    def _hold(m):
        k = f"\x00{len(holds)}\x00"
        holds[k] = m.group(0)
        return k
    q = _QUOTED_RX.sub(_hold, q)

    kept = []
    for tok in q.split():
        if tok in holds or _OPERATOR_RX.match(tok):
            kept.append(tok)
            continue
        bare = re.sub(r"[^\w'\-\.&]", "", tok)
        if not bare:
            continue
        low = bare.lower()
        if _YEAR_RX.match(bare):
            if keep_years:
                kept.append(bare)
            continue
        if low in _FILLER:
            continue
        if drop_eval and low in _EVALUATIVE:
            continue
        kept.append(bare)

    if len(kept) > cap:
        kept = kept[:cap]
    out = " ".join(holds.get(t, t) for t in kept).strip()
    # NEVER return empty. A query made entirely of filler and superlatives ("what is the best?")
    # would otherwise be shaped into nothing and search for "" — returning zero results and looking
    # exactly like a topic with no coverage. Falling back to the original is always safe.
    return out or (query or "").strip()


# ── how much search this question is worth ───────────────────────────────────────────────────
_MULTIPART_RX = re.compile(r"(?i)\b(and also|as well as|plus|then|compare|versus|\bvs\b|"
                           r"difference between|pros and cons|each of|all of)\b")
_ANALYTIC_RX = re.compile(r"(?i)\b(why|how does|how do|explain|analyz|analys|evaluat|assess|"
                          r"trade.?off|implication|root cause|investigat)\b")
_LOOKUP_RX = re.compile(r"(?i)^\s*(who|what|when|where|which)\b.{0,60}\??\s*$")


class Budget:
    """A HARD, numeric search budget for one turn — the ceiling the loop cannot argue with.

    Two separate ceilings matter and only one of them existed before:
      · `max_queries` is TOTAL across every round, not per round. Per-round caps multiply by the
        round count, which is how an "8 query" setting became a 16-search turn.
      · `target_reads` is set at or above `max_queries` on purpose. The failure being fixed is an
        agent that searched twenty times and read nothing carefully; a budget that does not force
        reading past searching does not fix it.
    """
    __slots__ = ("label", "max_queries", "max_rounds", "target_reads", "max_reads", "why")

    def __init__(self, label, max_queries, max_rounds, target_reads, max_reads, why=""):
        self.label = label
        self.max_queries = max_queries
        self.max_rounds = max_rounds
        self.target_reads = target_reads
        self.max_reads = max_reads
        self.why = why

    def as_dict(self):
        return {"label": self.label, "max_queries": self.max_queries, "max_rounds": self.max_rounds,
                "target_reads": self.target_reads, "max_reads": self.max_reads, "why": self.why}

    def __repr__(self):
        return (f"Budget({self.label} q<={self.max_queries} rounds<={self.max_rounds} "
                f"reads {self.target_reads}..{self.max_reads})")


def plan(query, context="", force_search=False):
    """Classify the question and return its Budget.

    Deliberately deterministic. Asking a model how much search it needs is asking the component with
    the documented bias toward over-searching to police itself; and the classification is easy enough
    that a regex tier does it without a model call or the latency of one.
    """
    q = (query or "").strip()
    words = len(q.split())
    ents = sources.query_entities(q)

    if not q:
        return Budget("minimal", 1, 1, 1, 2, "empty query")

    multipart = bool(_MULTIPART_RX.search(q))
    analytic = bool(_ANALYTIC_RX.search(q))
    lookup = bool(_LOOKUP_RX.match(q)) and words <= 10 and not multipart

    if lookup and not analytic:
        return Budget("simple", config.BUDGET_SIMPLE_QUERIES, 1,
                      config.BUDGET_SIMPLE_READS, config.BUDGET_SIMPLE_READS + 2,
                      "single factual lookup — one angle, verified by reading")
    if multipart or (analytic and (words >= 12 or len(ents) >= 3)):
        return Budget("complex", config.BUDGET_COMPLEX_QUERIES, config.BUDGET_COMPLEX_ROUNDS,
                      config.BUDGET_COMPLEX_READS, config.BUDGET_COMPLEX_READS + 4,
                      "multi-part or analytical — several angles, read deeply on each")
    return Budget("moderate", config.BUDGET_MODERATE_QUERIES, config.BUDGET_MODERATE_ROUNDS,
                  config.BUDGET_MODERATE_READS, config.BUDGET_MODERATE_READS + 3,
                  "focused question — a few angles, read the strongest sources")


def primary_lane(query, entities=None, max_lanes=None):
    """`site:`-scoped queries aimed at the first party. ⚠️ MEASURED USELESS — OFF BY DEFAULT.

    I built this expecting it to be the retrieval half of the authority fix, and it is not. Measured
    head-to-head over 8 queries (shaped query alone vs shaped query + up to 2 site: lanes), the
    evidence sets were IDENTICAL: authoritative 18 vs 18, first-party 13 vs 13, farms 0 vs 0. Not a
    small gain — no gain at all.

    The reason is obvious in hindsight and worth writing down so nobody rebuilds it. When the query
    names a real brand, the plain shaped query ALREADY surfaces that brand's own site (fedex.com,
    usps.com and anthropic.com were all reached without any lane), so the lane is redundant. When the
    query does not name a brand, there is no first party to target and the lane is noise. There is no
    regime in between where it wins.

    And it is actively harmful, because guessing `<token>.com` from query tokens INVENTS DOMAINS:
    "US postal rate increase announcement 2026" produced `site:postal.com` and `site:increase.com`,
    burning two of a seven-query budget on a common noun. A component that fabricates a domain has no
    place in a stack whose whole purpose is provenance.

    Kept, disabled, because the SOUND version of the idea is real: issue a site: lane only for a
    domain CONFIRMED to exist in round-1 results (see sources.primary_domains). That is grounded and
    cannot invent anything — but it is also, by the measurement above, unlikely to be worth the query.
    """
    q = (query or "").strip()
    if not q or sources.claim_kind(q) != "spec":
        return []
    ents = entities if entities is not None else sources.query_entities(q)
    cap = int(max_lanes if max_lanes is not None else config.PRIMARY_LANE_MAX)
    if cap <= 0:
        return []
    # Only entities that plausibly name an organisation: long enough to be a brand, and not a term
    # from the generic vocabulary of the question itself.
    generic = {"shipping", "rates", "rate", "pricing", "price", "cost", "costs", "carrier",
               "carriers", "business", "small", "delivery", "package", "parcel", "docs", "api"}
    brands = [e for e in ents if len(e) >= 3 and e not in generic][:cap]
    if not brands:
        return []
    topic = shape(q, max_terms=max(2, config.QUERY_MAX_TERMS - 2))
    topic_terms = [t for t in topic.split() if t.lower() not in {b.lower() for b in brands}]
    tail = " ".join(topic_terms[:3])
    out = []
    for b in brands:
        # A bare `site:` guess can 404 into nothing; the search engine simply returns no results,
        # which costs one query and never fabricates. That is an acceptable price for reaching the
        # rate card, and it is why this returns queries rather than asserting a URL.
        out.append(f"site:{b}.com {tail}".strip())
    return out


def apply(queries, query, budget=None, entities=None):
    """Shape and bound the planner's raw query list. Returns (queries, notes) — `notes` records what
    was changed so the trace can show the user that the system rewrote their search, rather than
    silently substituting a different question.
    """
    b = budget or plan(query)
    ents = entities if entities is not None else sources.query_entities(query)
    notes = []
    raw = [str(q).strip() for q in (queries or []) if str(q).strip()]

    # NEWS QUERIES ARE NOT SHAPED — measured, and it was a regression I introduced.
    # On the 22-query benchmark, shaping moved the `news` class DOWN from 9/10 authoritative sources
    # to 7/10 ("US postal rate increase announcement 2026" fell 4 -> 2), while every other class rose
    # or held. The mechanism is clear in hindsight: for a spec question the natural-language framing
    # is noise around the entity, but for a news question that framing IS the query — "announcement",
    # "latest", "release" are what select a recent story over an evergreen page, and the shaper reads
    # them as filler. Recency is the retrieval signal there, so the query is left alone.
    kind = sources.claim_kind(query)
    do_shape = config.QUERY_SHAPE and kind != "news"
    if config.QUERY_SHAPE and not do_shape:
        notes.append("news query — left unshaped (recency phrasing is the retrieval signal)")

    shaped, seen = [], set()
    for q in raw:
        s = shape(q) if do_shape else q
        if s != q:
            notes.append(f"shortened {len(q.split())}w -> {len(s.split())}w")
        key = s.lower()
        if key in seen:
            notes.append("dropped duplicate angle")
            continue
        seen.add(key)
        shaped.append(s)

    if config.PRIMARY_LANE:
        for pl in primary_lane(query, ents):
            if pl.lower() not in seen and len(shaped) < b.max_queries:
                seen.add(pl.lower())
                shaped.append(pl)
                notes.append(f"added primary-source lane: {pl}")

    if len(shaped) > b.max_queries:
        notes.append(f"budget: {len(shaped)} -> {b.max_queries} queries ({b.label})")
        shaped = shaped[: b.max_queries]
    return shaped, notes
