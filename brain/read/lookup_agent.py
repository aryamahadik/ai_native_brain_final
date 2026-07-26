"""The data-lookup agent — an intelligent, TOOL-USING search agent over the 18 integrations.

Like a Claude / function-calling agent: for ANY natural-language request it reasons about
which tool + which combination of FILTERS to use (integration + keyword/topic + structured
fields like status/priority/assignee + time sort, single- or multi-integration), calls the
search tools, SEES the results, and REFINES (broaden, switch keyword→semantic, or look up a
field's real values) when a search comes back empty. Fast in the common case (one well-
composed search), agentic only when it needs to be. Falls back to a deterministic single
plan when there are no API keys.
"""
import json
import re
from datetime import datetime, timedelta, timezone

from .. import config
from . import llm, lookup_tools

_INTEGRATIONS = ("jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack",
                 "teams", "notion", "confluence", "figma", "gdrive", "stripe", "amplitude",
                 "mixpanel", "posthog", "datadog", "sentry")
_ALIAS_TOKENS = {"google drive": "gdrive", "g drive": "gdrive", "google docs": "gdrive",
                 "microsoft teams": "teams", "ms teams": "teams",
                 # spaced spellings of single-word tool names (users type "mix panel")
                 "mix panel": "mixpanel", "git hub": "github", "git lab": "gitlab",
                 "post hog": "posthog", "data dog": "datadog", "pager duty": "pagerduty",
                 "amplitude analytics": "amplitude", "google docs": "gdrive"}
_STOP = set((
    "the a an of for on in to is are was were and or me my our your give show list find get "
    "all latest recent newest last about regarding any kinds kind issue issues ticket tickets "
    "from across can you please with that this these those what which when how many number "
    "related they it its do does most top open closed opened unresolved active resolved done "
    "completed merged archived failed failing declined succeeded successful high low urgent "
    "critical blocker minor trivial priority severity pending today yesterday week month year").split())
_SYN_WORDS = {w for k in config.LOOKUP_INTEGRATION_SYNONYMS for w in k.split()}
_ALIAS_WORDS = {w for a in _ALIAS_TOKENS for w in a.split()}
# an EXPLICIT success/failure/abandon ask → the outcome-classification path owns it (even for a
# multi-tool query). A bare topic word ("error", "promo", "checkout") is a THEME, not this.
_EXPLICIT_OUTCOME_RX = re.compile(
    r"\b(success(ful|fully)?|succeed(ed|s)?|fail(ed|ing|ure|ures|s)?|abandon\w*|"
    r"convert(ed|s|ing)?|conversion)\b", re.I)
# "top N FROM EACH integration / from all 18 tools / per integration" → list N records PER integration
# (a grouped listing), NOT a global sample.
_PER_EACH_RX = re.compile(
    r"\bfrom\s+(all|each|every)\b|\bper\s+(integration|tool|source|connector|platform)\b|"
    r"\b(each|every|all)\s+(of\s+)?(the\s+)?(18|eighteen\s+)?"
    r"(integrations?|tools?|sources?|connectors?|platforms?)\b|"
    r"\beach\s+one\b|\ball\s+of\s+them\b|\ball\s+18\b|\bevery\s+one\b", re.I)

# logical fields each integration actually has (from the curated catalog) — used to add a
# deterministic field_filter ONLY for a field the NAMED tool supports (no false filters).
_HAS_FIELD = {integ: set(paths.keys()) for integ, paths in config.LOOKUP_FIELD_PATHS.items()}
_LATEST_RE = re.compile(r"\b(latest|recent|recently|newest|last|today|yesterday|current(?:ly)?|"
                        r"this (?:week|month|quarter|year)|past)\b", re.I)
_OLDEST_RE = re.compile(r"\b(oldest|earliest|initial|original|first ever)\b", re.I)
_TOPN_RE = re.compile(r"\b(?:top|first|last|latest|recent|newest)\s+(\d{1,3})\b", re.I)
# ENUMERATION intent — the user wants the actual RECORDS listed, not a count or a 5-row sample.
_LIST_RE = re.compile(
    r"\b(list|enumerate|spell out|"
    r"show me (the|all|those|them|each)|"
    r"what are (those|the|these|all|they)|"
    r"which (ones|of (them|those))|"
    r"name (the|them|all|each)|"
    r"give me (the|all|a list of|each)|"
    r"break (them|it) down into|"
    r"each (of (them|those))|"
    r"every (one|single))\b", re.I)
# LIMIT that comes BEFORE the noun ('3 latest', 'give me 3', 'only 3', '5 of them') — _TOPN_RE
# only catches 'latest 3'. group(1) or group(2) is the N.
_NUM_LIMIT_RE = re.compile(
    r"\b(?:give me|only|just|show me|get me|pull up|grab|fetch|return|limit to|max)\s+(\d{1,3})\b|"
    r"\b(\d{1,3})\s+(?:latest|recent|newest|oldest|most[\s-]?recent|of them|of those|results?|records?|rows?|items?|entries)\b",
    re.I)
# deterministic structured-filter vocabulary: (pattern, acceptable field names, value). The
# field resolves to whichever name the named integration actually has (priority OR severity).
_FIELD_VOCAB = [
    (re.compile(r"\bhigh[\s-]?(?:priority|severity|sev)\b|\b(urgent|critical|blocker|highest|"
                r"major|severe)\b|\bp[01]\b|\bsev-?1\b", re.I), ("priority", "severity"), "high"),
    (re.compile(r"\blow[\s-]?(?:priority|severity|sev)\b|\b(minor|trivial|lowest)\b|\bp[34]\b", re.I),
     ("priority", "severity"), "low"),
    (re.compile(r"\b(open|opened|unresolved|active|ongoing)\b", re.I), ("status",), "open"),
    (re.compile(r"\b(closed|resolved|done|completed|merged|archived)\b", re.I), ("status",), "closed"),
    (re.compile(r"\b(failed|failing|declined|unsuccessful)\b", re.I), ("status",), "failed"),
    (re.compile(r"\b(succeeded|successful|captured)\b", re.I), ("status",), "succeeded"),
]
_MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august",
           "september", "october", "november", "december")

_AGENT_SYSTEM = (
    "You are an INTELLIGENT DATA ANALYST and tool-using search agent over a company's 18 connected "
    "tools: jira, linear, github, gitlab, zendesk, intercom, slack, teams, notion, confluence, "
    "figma, gdrive, stripe, amplitude, mixpanel, posthog, datadog, sentry. You don't run one fixed "
    "query — you THINK about what the user actually wants, pick the right tool + the right "
    "combination of filters, read the result, and refine. Reason step by step, then emit ONE action "
    "as JSON.\n\n"

    "════ STEP 1 — READ THE INTENT (decide what KIND of answer is wanted) ════\n"
    "  • COUNT — 'how many / number of / count / total / what's the volume' → return a NUMBER. Use "
    "count_events / classify_events / breakdown_events and report the tool's count VERBATIM. Do NOT "
    "fetch or list the rows for a count — the number IS the answer (this is also how you stay fast "
    "at huge scale; see STEP 3).\n"
    "  • LIST / ENUMERATE — 'what are those / list them / show me the / which ones / name them / "
    "give me the X events' → return the ACTUAL RECORDS, as many as exist (up to ~50). NEVER return "
    "a tiny 5-row sample for an enumeration, and NEVER fall back to a whole-workspace inventory. "
    "For an outcome (successful/failed) FIRST classify_events to learn the matching event TYPES, "
    "THEN sample_events on that EXACT scope with a HIGH n (e.g. 50) to list the records. State the "
    "total and the type breakdown in words ('63 successful — Purchase 33, Add to Cart 30'), then "
    "the records follow.\n"
    "  • BREAKDOWN — 'break it down by / per version / by type / split by / grouped by' → "
    "breakdown_events {by:<field>}; report the grouped counts.\n"
    "  • DETAIL — 'tell me about / what happened in <one record>' → fetch that record.\n"
    "  • FIND / SEARCH — 'find / search / show me <subject>' → search_records / "
    "multi_integration_search with the subject as keywords or semantic_query.\n\n"

    "════ STEP 2 — USE YOUR MEMORY (resolve referents — this is what makes you feel intelligent) ════\n"
    "The Recent conversation above is your MEMORY, and you have TWO kinds of remembered results to "
    "point back at: (1) the prior INVESTIGATION's scoped events (the 'why is X happening' case "
    "file), and (2) the prior LOOKUP's rows (the last data search you ran). When the user says "
    "'those', 'them', 'the 63', 'those events', 'the mixpanel ones above', 'of those', 'from the "
    "investigation', 'from the above lookup' — they are pointing at one of these ALREADY-established "
    "sets. RESOLVE the pointer and REUSE that exact set: inherit the SAME TOOL, the SAME OUTCOME "
    "(successful/failed), and the SAME SCOPE, and report the SAME NUMBER you gave before — it is the "
    "same measured set, so NEVER recompute a different total.\n"
    "  • 'from the investigation / the report / of those (after a why-question)' → the investigation's "
    "scoped events. 'from the above lookup / the search / the results / the list' → the last lookup's "
    "rows. A bare 'those / of those' → whichever you most recently showed.\n"
    "  EXAMPLE: a prior turn said 'Mixpanel recorded 63 successful events'. 'what are those 63 "
    "events?' → ENUMERATE THE SUCCESSFUL MIXPANEL EVENTS (classify_events {integrations:[mixpanel], "
    "intent:success} to confirm types, then sample_events n:50). 'of those, how many are "
    "purchases?' → COUNT the Purchase subset of that SAME 63 (a number, no list). Neither means an "
    "all-18-tools inventory.\n"
    "  SHORT / FRAGMENT FOLLOW-UPS ALWAYS CONTINUE THE PRIOR TURN. 'and the failed ones?', 'what "
    "about amplitude?', 'just the latest 3', 'of those?', 'only successful', 'and stripe?' — a terse "
    "query with no explicit subject INHERITS the previous turn's tool + outcome + scope and changes "
    "ONLY what it names. NEVER treat a fragment as a brand-new standalone query or a whole-workspace "
    "inventory — that is the #1 way to feel forgetful.\n"
    "  If your fetched count differs from the referenced number (they said 63 but mixpanel has 90 "
    "overall — the investigation counted only the incident-scoped subset), keep the referenced "
    "number, list/count THAT set, and briefly note the difference; never silently contradict the "
    "earlier number, and never invent a number to match it.\n\n"

    "════ STEP 3 — SCALE DISCIPLINE (a tool may match MILLIONS of rows) ════\n"
    "You can NOT and must NOT pull millions of records into an answer or into context. Be smart:\n"
    "  • COUNT question → return the count NUMBER only (count_events / classify_events). A number "
    "scales to any size; never fetch the rows to count them.\n"
    "  • LIST question → fetch at most ~50 representative records PLUS the true total, and say "
    "'showing 50 of N'. Never try to enumerate more than the cap.\n"
    "  • FOLLOW-UP on a prior result → answer from the REMEMBERED, already-bounded set: a count → "
    "the number; a list → the capped records. You never re-scan the whole tool for a follow-up.\n\n"

    "════ OUTCOME WORDS (successful / failed / succeeded / declined / abandoned) ════\n"
    "The data almost never labels an event 'successful'. classify_events {filters, intent} "
    "DISCOVERS which concrete event types mean that outcome (mixpanel Purchase / Add-to-Cart / "
    "Sign-Up = success, Checkout-Failed = failure; stripe status=succeeded/failed) and counts them. "
    "NEVER text-search the word 'successful'. To LIST those events, sample_events on that scope.\n\n"

    "════ TOOLS ════ emit {\"thought\":\"...\",\"tool\":\"<name>\",\"args\":{...}} or, when you "
    "already have the records, {\"thought\":\"...\",\"finish\":true}:\n"
    "  • classify_events {\"filters\":{\"integrations\":[..],\"streams\":[..],\"pairs\":{k:v},\"not_pairs\":{k:v},\"has_keys\":[k],\"missing_keys\":[k],\"time_from\":..,\"time_to\":..},\"intent\":\"success|failure|both\"} — outcome questions.\n"
    "  • count_events {\"filters\":{...}} — EXACT DB count + receipt.\n"
    "  • breakdown_events {\"filters\":{...},\"by\":\"event_name|version|platform|<key>\"} — grouped counts.\n"
    "  • sample_events {\"filters\":{...},\"n\":50} — up to n FULL records. Use a HIGH n to LIST / "
    "enumerate; a small n (5) ONLY to peek at the keys before composing a real query.\n"
    "  • timeline_density {\"filters\":{...},\"bucket\":\"day|week\"} — counts per time bucket.\n"
    "  • field_index {\"integration\":\"mixpanel\"} — which keys hold event names / versions / outcomes per stream.\n"
    "  • search_records {\"integrations\":[..],\"keywords\":[..],\"semantic_query\":..,\"field_filters\":{..},\"stream\":..,\"since\":..,\"until\":..,\"sort\":\"latest|relevance\",\"limit\":N} — search ONE / a few named tools.\n"
    "  • multi_integration_search {same args} — fan OUT across MANY tools and merge. Use ONLY when "
    "NO single tool is named AND the user explicitly wants 'across tools / everywhere / all kinds'. "
    "NEVER use it for a question that referenced one tool or one prior result.\n"
    "  • distinct_field_values {integration, field} — a field's REAL values (find the exact "
    "status/type before filtering).\n"
    "  • list_streams {integration} — the streams + filterable fields of a tool.\n\n"

    "FRAME RULE: if the context has [EVIDENCE FRAME]{...} and the user references the prior "
    "investigation, COMPOSE filters as frame ∩ question — seed integrations + time window from the "
    "frame, add the question's own constraints.\n\n"

    "════ HOW TO SEARCH WELL ════\n"
    "• Compose ALL constraints into ONE call (integration + keyword/semantic + field_filters + "
    "since/until + sort). The REAL field/stream names for a named tool are listed under the request "
    "— use those exact names. Examples:\n"
    "  - 'top jira issues regarding DTF printing' → search_records {\"integrations\":[\"jira\"],\"semantic_query\":\"DTF printing\",\"sort\":\"relevance\"} — a TOPIC, so SEMANTIC (the issues describe DTF problems without the literal letters 'dtf', so a keyword would miss them).\n"
    "  - 'failed stripe charges last week' → search_records {\"integrations\":[\"stripe\"],\"stream\":\"charges\",\"field_filters\":{\"status\":\"failed\"},\"sort\":\"latest\"}\n"
    "  - 'how many tickets are in jira' → search_records {\"integrations\":[\"jira\"]} — the result's TOTAL is the count; NEVER put 'how many' into semantic_query.\n"
    "• ADVANCED FILTERS (use them to answer negation / presence questions precisely instead of "
    "over-counting): `not_pairs`={k:v} EXCLUDES rows matching k=v ('charges that are NOT refunded' → "
    "{\"integrations\":[\"stripe\"],\"not_pairs\":{\"status\":\"refunded\"}}); `has_keys`=[k] keeps only "
    "rows that HAVE that field ('tickets that are assigned' → {\"has_keys\":[\"assignee\"]}); "
    "`missing_keys`=[k] keeps only rows MISSING it ('unassigned tickets' → {\"missing_keys\":[\"assignee\"]}). "
    "Discover the real key name with field_index / distinct_field_values first.\n"
    "• ALWAYS set integrations to the tool the user named OR the tool the referent resolves to. "
    "NEVER put the whole question into semantic_query — extract only the topical subject, or omit it.\n"
    "• KEYWORD vs SEMANTIC: for a DESCRIPTIVE SUBJECT / TOPIC the records express in their own words "
    "('DTF printing', 'checkout failures', 'shipping delays'), use semantic_query + sort='relevance' — "
    "literal keywords MISS records that describe the topic without those exact words. Use keywords ONLY "
    "for an EXACT token (an ID, a version string like 'v2.2.1', an exact tag). When the user asks for a "
    "topic, NEVER return the whole tool unfiltered — semantic_query is REQUIRED.\n"
    "• Synonyms: tickets→zendesk/intercom/jira, PRs→github/gitlab, errors→sentry/datadog, "
    "docs→notion/confluence/gdrive, messages→slack/teams, payments/charges→stripe, "
    "analytics→amplitude/mixpanel/posthog, designs→figma.\n"
    "• If a search returns 0: REFINE — keywords→semantic_query, drop the narrowest filter, or "
    "distinct_field_values for the real value, then retry. Usually ONE good search is enough.\n"
    "• NUMBER RULE: report ONLY tool-returned counts, verbatim — never count rows yourself.\n\n"
    "Reply with ONLY JSON."
)

_SEARCH_ARGS = {"integrations", "keywords", "semantic_query", "field_filters", "stream",
                "since", "until", "sort", "limit", "offset"}
_MULTI_ARGS = {"keywords", "semantic_query", "field_filters", "integrations",
               "per_integration", "total_limit", "sort", "since", "until"}
_TOOLS = {"search_records", "multi_integration_search", "distinct_field_values", "list_streams",
          "count_events", "breakdown_events", "sample_events", "timeline_density", "classify_events",
          "field_index"}

_COUNT_RE = re.compile(r"\b(how many|number of|count of|total (?:number|count)|how much|"
                       r"count the|tally|how big)\b", re.I)


def _rel_window(q):
    """(since, until) ISO bounds from a relative time phrase ('today', 'last 7 days', 'last
    week/month', 'in May', 'since April'), else (None, None). Live-query time math — the lookup
    fetches CURRENT data, not a reproducible investigation, so now() is correct here."""
    now = datetime.now(timezone.utc)
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if re.search(r"\btoday\b", q):
        return day.isoformat(), None
    if re.search(r"\byesterday\b", q):
        return (day - timedelta(days=1)).isoformat(), day.isoformat()
    m = re.search(r"\b(?:last|past|previous)\s+(\d{1,4})\s+(day|week|month|year)s?\b", q)
    if m:
        mult = {"day": 1, "week": 7, "month": 30, "year": 365}[m.group(2)]
        return (now - timedelta(days=int(m.group(1)) * mult)).isoformat(), None
    for unit, days in (("week", 7), ("month", 30), ("quarter", 90), ("year", 365)):
        if re.search(rf"\b(?:last|past|this)\s+{unit}\b", q):
            return (now - timedelta(days=days)).isoformat(), None
    _mi = {name: i for i, name in enumerate(_MONTHS, 1)}
    _alt = "|".join(_MONTHS)

    def _mstart(i):
        yr = now.year if i <= now.month else now.year - 1
        return yr, datetime(yr, i, 1, tzinfo=timezone.utc)

    def _mend(i, yr):                                   # exclusive end = first day of the next month
        return datetime(yr + i // 12, i % 12 + 1, 1, tzinfo=timezone.utc)
    # month RANGE: "april to may", "from march through june", "jan - feb"
    rng = re.search(rf"\b(?:from\s+|between\s+)?({_alt})\s*(?:to|through|thru|till|until|and|[-–—])\s*({_alt})\b", q)
    if rng:
        i1, i2 = _mi[rng.group(1)], _mi[rng.group(2)]
        yr1, start = _mstart(i1)
        yr2, _ = _mstart(i2)
        return start.isoformat(), _mend(i2, yr2).isoformat()
    for name, i in _mi.items():                         # "in May" / "from April" / "during March"
        if re.search(rf"\b(?:in|during|for|from|of)\s+{name}\b", q):
            yr, start = _mstart(i)
            return start.isoformat(), _mend(i, yr).isoformat()
        if re.search(rf"\bsince\s+{name}\b", q):
            return _mstart(i)[1].isoformat(), None
    return None, None


def _field_hint(kg, named):
    """The REAL stream + filterable-field names for the named tool(s), injected into the prompt
    so the model composes stream/field_filters with names that actually exist — no guessing a
    'stream=errors' that doesn't exist and silently zeroes the search."""
    parts = []
    for i in named:
        streams = [s["stream"] for s in lookup_tools.list_streams(kg, i).get("streams", [])][:6]
        fields = sorted(_HAS_FIELD.get(i, ()))
        seg = i
        if streams:
            seg += " streams=[" + ", ".join(streams) + "]"
        if fields:
            seg += " fields=[" + ", ".join(fields) + "]"
        parts.append(seg)
    return ("\nFor the named tool(s), use these REAL stream + field names (exact; omit stream if "
            "unsure): " + " | ".join(parts)) if parts else ""


def _understand(query):
    """Deterministic read of the query → the FULL filter set: named tool(s), count intent, sort,
    top-N limit, time window, and structured field filters. Used to GUARD + ENRICH the LLM's tool
    args so a 2-5 filter request is composed reliably even when the model drops one. Pure (query-
    only); a field filter is added ONLY for a field a NAMED integration actually has (no false
    filters on tools that lack that field, e.g. 'failed' won't filter a slack message by status)."""
    q = (query or "").lower()
    ints = [s for s in _INTEGRATIONS if re.search(rf"\b{s}\b", q)]
    for alias, slug in _ALIAS_TOKENS.items():
        if alias in q and slug not in ints:
            ints.append(slug)
    syn = []
    for w, tools in config.LOOKUP_INTEGRATION_SYNONYMS.items():
        if re.search(rf"\b{re.escape(w)}\b", q):
            syn.extend(t for t in tools if t not in syn)
    is_count = bool(_COUNT_RE.search(q)) or q.strip().split()[:2] == ["how", "many"]
    sort = "oldest" if _OLDEST_RE.search(q) else ("latest" if _LATEST_RE.search(q) else None)
    m = _TOPN_RE.search(q)
    limit = int(m.group(1)) if m else None
    if limit is None:                                 # 'give me 3' / '3 latest' / 'only 5 of them'
        m2 = _NUM_LIMIT_RE.search(q)
        if m2:
            limit = int(m2.group(1) or m2.group(2))
    if limit is not None:
        limit = max(1, min(limit, config.LOOKUP_MAX_LIMIT))
    # the user wants the actual RECORDS when they ask to list/enumerate OR name an explicit count of them
    wants_list = bool(_LIST_RE.search(q)) or limit is not None
    if wants_list and limit is None:                  # enumeration with no explicit N → list MANY
        limit = config.LOOKUP_MAX_LIMIT
    since, until = _rel_window(q)
    fields = {}
    rel = ints or syn                                 # named tools, else the synonym-implied set
    if rel:                                           # only filter on fields those tool(s) HAVE
        avail = set().union(*(_HAS_FIELD.get(i, set()) for i in rel))
        for rx, flds, val in _FIELD_VOCAB:
            if not rx.search(q):
                continue
            fld = next((f for f in flds if f in avail), None)
            if fld and fld not in fields:
                fields[fld] = val
    from . import evidence_tools as _et
    outcome_intent = _et.detect_outcome_intent(q)
    return {"integrations": ints, "syn_integrations": syn, "is_count": is_count, "sort": sort,
            "limit": limit, "since": since, "until": until, "field_filters": fields,
            "outcome_intent": outcome_intent, "wants_list": wants_list}


def _detect_stream(kg, query, named):
    """If the query names a record type that is an ACTUAL stream of the (single) named tool — 'sentry
    issues' → sentry/issues, 'github commits' → github/commits, 'github pull requests' →
    github/pull_requests — return that stream so a count/list scopes to it DETERMINISTICALLY (no LLM
    lottery on whether to apply the stream → 'how many sentry issues' is 60 every run, not sometimes
    200). Singular/plural tolerant; prefers the most specific (multi-word) stream match."""
    if not named or len(named) != 1:
        return None
    ql = set(re.findall(r"[a-z]+", (query or "").lower()))

    def _present(t):
        return t in ql or t.rstrip("s") in ql or (t + "s") in ql
    best = None
    try:
        streams = lookup_tools.list_streams(kg, named[0]).get("streams", [])
    except Exception:
        return None
    for s in streams:
        st = (s.get("stream") or "").lower()
        toks = [t for t in re.split(r"[_\s]+", st) if t]
        if toks and all(_present(t) for t in toks):
            if best is None or len(toks) > best[1]:
                best = (st, len(toks))
    return best[0] if best else None


# record-type nouns + conversational fillers — NOT a topic. Dropped from the semantic subject so a
# plain 'latest 5 jira tickets' (no real subject) keeps its recency sort, while 'jira issues about DTF
# printing' still searches the real subject ('DTF printing').
_SUBJECT_NOISE = frozenset({
    "ticket", "tickets", "issue", "issues", "pr", "prs", "commit", "commits", "message", "messages",
    "page", "pages", "file", "files", "card", "cards", "pull", "request", "requests", "bug", "bugs",
    "story", "stories", "epic", "epics", "task", "tasks", "doc", "docs", "design", "designs",
    "tell", "give", "only", "just", "please", "want", "need", "top", "latest", "recent", "recently",
    "newest", "oldest", "regarding", "about", "can", "you", "your", "from", "with", "the", "for"})


def _guard_args(tool, args, query, u):
    """Apply the deterministic understanding to the model's tool args: a named integration is
    ALWAYS set, and any sort / top-N / time-window / field-filter the model MISSED is filled in
    (the model's explicit values always win — this only FILLS GAPS, never overrides). A count
    question never becomes a semantic search of the whole sentence."""
    args = dict(args or {})
    if tool == "search_records" and u["integrations"]:
        cur = [str(x).lower() for x in (args.get("integrations") or [])]
        if not (set(cur) & set(u["integrations"])):
            args["integrations"] = list(u["integrations"])
    if u["sort"] and not args.get("sort"):
        args["sort"] = u["sort"]
    if u["limit"] and not args.get("limit"):
        args["limit"] = u["limit"]
    if u["since"] and not args.get("since"):
        args["since"] = u["since"]
    if u["until"] and not args.get("until"):
        args["until"] = u["until"]
    if u["field_filters"]:                            # MERGE — fill the fields the model didn't set
        ff = dict(args.get("field_filters") or {})
        for k, v in u["field_filters"].items():
            ff.setdefault(k, v)
        args["field_filters"] = ff
    if u.get("wants_list"):                           # ENUMERATION → return MANY records, never a 5-row peek
        if tool == "sample_events" and int(args.get("n") or 0) < config.LOOKUP_MAX_LIMIT:
            args["n"] = config.LOOKUP_MAX_LIMIT
        elif tool in ("search_records", "multi_integration_search") and not args.get("limit"):
            args["limit"] = config.LOOKUP_MAX_LIMIT
    if u.get("stream"):                               # a named record-type that IS a real stream of the
        if tool == "search_records" and not args.get("stream"):   # single named tool → scope to it
            args["stream"] = u["stream"]
        elif tool in ("count_events", "breakdown_events", "sample_events", "classify_events"):
            f = dict(args.get("filters") or {})
            if not f.get("streams"):
                f["streams"] = [u["stream"]]
                args["filters"] = f
    # SUBJECT → SEMANTIC backstop: if the query is ABOUT a topic ('DTF printing') but the model left
    # out any keyword/semantic filter, search the subject SEMANTICALLY by relevance — NEVER return the
    # whole tool unfiltered for a topic question (literal keywords miss records that describe the topic
    # in their own words). Gap-fill only: a keyword/semantic the model DID set always wins.
    if tool in ("search_records", "multi_integration_search") and not u["is_count"]:
        # the SUBJECT is the topic words — drop record-type nouns (tickets/issues/PRs…) and conversational
        # fillers so 'latest 5 jira TICKETS' (no real subject) is NOT semantic-filtered, while
        # 'top jira issues about DTF PRINTING' is.
        subj = [t for t in _subject_terms(query, u) if t not in _SUBJECT_NOISE]
        if subj:                                      # the query is ABOUT a topic ('DTF printing')
            if not args.get("keywords") and not str(args.get("semantic_query") or "").strip():
                args["semantic_query"] = " ".join(subj)   # model dropped the subject → search it semantically
            if str(args.get("semantic_query") or "").strip():
                args["sort"] = "relevance"            # 'top issues regarding X' → MOST RELEVANT first
                                                      # (the engine only semantic-FILTERS under relevance sort)
    if u["is_count"]:
        sq = str(args.get("semantic_query") or "")
        if _COUNT_RE.search(sq) or len(sq.split()) >= 6:
            args.pop("semantic_query", None)          # never semantic-search the 'how many…' text
        args.setdefault("sort", "relevance")
    return args


def _count_answer(total, counts):
    if len(counts) <= 1:
        ix = next(iter(counts), None)
        noun = "record" if total == 1 else "records"
        return f"There {'is' if total == 1 else 'are'} **{total}** {(ix + ' ') if ix else ''}{noun} matching your request."
    by = ", ".join(f"{k}: {v}" for k, v in sorted(counts.items(), key=lambda x: -x[1]))
    return f"There are **{total}** records in total — by tool: {by}."


def _clean_args(args, allow):
    return {k: v for k, v in (args or {}).items() if k in allow and v not in (None, "")}


def _counts(records):
    c = {}
    for r in records:
        c[r["integration"]] = c.get(r["integration"], 0) + 1
    return c


def _sample(records, n=5):
    out = []
    for r in records[:n]:
        ff = r.get("fields") or {}
        out.append({"integration": r.get("integration"), "stream": r.get("stream"),
                    "external_id": r.get("external_id"), "label": (r.get("label") or "")[:220],
                    "timestamp": (r.get("timestamp") or "")[:10],
                    "fields": {k: ff[k] for k in ("status", "priority", "assignee", "severity", "type")
                               if k in ff}})
    return out


def _frame_from_context(context):
    """Parse the [EVIDENCE FRAME]{json} line the server appends (Phase 3). None if absent."""
    import json as _json
    i = (context or "").rfind("[EVIDENCE FRAME]")
    if i < 0:
        return None
    try:
        return _json.loads(context[i + len("[EVIDENCE FRAME]"):].strip().splitlines()[0])
    except Exception:
        return None


def _scope_desc(f):
    """Human scope phrase from a belt filter dict (for the pre-built answer)."""
    parts = []
    if f.get("integrations"):
        parts.append("in " + "/".join(f["integrations"]))
    if f.get("streams"):
        parts.append("/".join(f["streams"]))
    for k, v in (f.get("pairs") or {}).items():
        parts.append(f"{k}={v}")
    if f.get("time_from"):
        parts.append(f"since {str(f['time_from'])[:10]}")
    return (" " + ", ".join(parts)) if parts else ""


def _belt_result(tool, r, f):
    """Wrap an evidence-belt result (count/breakdown/classify/sample/timeline) into the lookup
    contract (compact_observation, full_result|None) with a pre-built `_answer` for aggregates."""
    if not isinstance(r, dict) or r.get("error"):
        return {"error": (r or {}).get("error", "tool error")}, None
    scope = _scope_desc(f)
    blank = {"records": [], "integration_counts": {}, "groups": [], "subgraph": {"nodes": [], "edges": []}}
    if tool == "count_events":
        n = r.get("value", 0)
        ints = f.get("integrations") or []
        counts = {ints[0]: n} if len(ints) == 1 else {}
        return ({"total": n}, {**blank, "total": n, "integration_counts": counts,
                "groups": [{"integration": k, "count": v} for k, v in counts.items()],
                "_answer": f"**{n:,}** record(s){scope}."})
    if tool == "breakdown_events":
        rows = r.get("rows", [])
        n = sum(c for _, c in rows)
        lst = ", ".join(f"{v} ({c})" for v, c in rows[:15])
        extra = f" (+{r.get('other_values', 0)} more value(s))" if r.get("other_values") else ""
        return ({"total": n}, {**blank, "total": n,
                "_answer": f"By {r.get('by')}{scope}: {lst}{extra}. Total {n:,}."})
    if tool == "classify_events":
        if "matched_count" in r:
            n = r["matched_count"]
            vals = ", ".join(f"{x['value']} ({x['count']})" for x in r.get("matched", [])[:10]) or "none"
            ans = f"**{n:,}** {r.get('intent')} record(s){scope} — {vals}."
        else:
            sc, fc = r.get("success_count", 0), r.get("failure_count", 0)
            n = sc + fc
            ans = f"{sc:,} successful, {fc:,} failed{scope}."
        return ({"total": n}, {**blank, "total": n, "_answer": ans, "outcome": r})
    if tool == "sample_events":
        recs = [{"id": x["signal_id"], "integration": x.get("integration"), "stream": x.get("stream"),
                 "label": (x.get("text") or "")[:80] or x["signal_id"][:12],
                 "external_id": x["signal_id"][:12], "timestamp": x.get("ts")}
                for x in r.get("rows", [])]
        return ({"total": len(recs)}, {**blank, "records": recs, "total": len(recs)})
    if tool == "timeline_density":
        rows = r.get("rows", [])
        n = sum(c for _, c in rows)
        lst = ", ".join(f"{b}: {c}" for b, c in rows[:24])
        return ({"total": n}, {**blank, "total": n,
                "_answer": f"Per {r.get('bucket')}{scope}: {lst}. Total {n:,}."})
    return {"total": 0}, None


def _run_tool(kg, tool, args):
    """Execute one search tool. Returns (compact_observation, full_result|None). Never raises."""
    try:
        if tool in ("count_events", "breakdown_events", "sample_events", "timeline_density", "classify_events"):
            from . import evidence_tools as _et
            f = args.get("filters") if isinstance(args.get("filters"), dict) else {
                k: v for k, v in (args or {}).items() if k in (
                    "integrations", "streams", "pairs", "text", "time_from", "time_to", "ids")}
            if not isinstance(f.get("pairs", {}), dict):
                f.pop("pairs", None)
            try:
                if tool == "count_events":
                    return _belt_result("count_events", _et.count(f), f)
                if tool == "breakdown_events":
                    return _belt_result("breakdown_events",
                                        _et.breakdown(f, by=str(args.get("by") or "event_name"),
                                                      top_n=args.get("top_n")), f)
                if tool == "sample_events":
                    return _belt_result("sample_events", _et.sample(f, n=args.get("n")), f)
                if tool == "classify_events":
                    return _belt_result("classify_events",
                                        _et.classify_events(f, intent=args.get("intent")), f)
                return _belt_result("timeline_density",
                                    _et.timeline_density(f, bucket=str(args.get("bucket") or "day")), f)
            except Exception as e:
                return {"error": f"evidence tool failed: {e}"}, None
        if tool == "field_index":
            from . import evidence_tools as _et
            integ = (args or {}).get("integration")
            view = {f"{i}/{st}": {d: ks for d, ks in v.items() if d != "keys" and ks}
                    for (i, st), v in _et.field_index().items() if (not integ or i == integ)}
            return {"pairs": view, "total": 0}, None     # schema info only — no records to rank
        if tool == "search_records":
            res = lookup_tools.search_records(kg, **_clean_args(args, _SEARCH_ARGS))
            recs = res["records"]
            return ({"tool": tool, "total": res["total"], "returned": len(recs),
                     "integration_counts": _counts(recs), "sample": _sample(recs)},
                    {"records": recs, "total": res["total"]})
        if tool == "multi_integration_search":
            res = lookup_tools.multi_integration_search(kg, **_clean_args(args, _MULTI_ARGS))
            total = sum(res["integration_counts"].values())
            return ({"tool": tool, "total": total, "integration_counts": res["integration_counts"],
                     "sample": _sample(res["merged"])},
                    {"records": res["merged"], "groups": res["groups"],
                     "integration_counts": res["integration_counts"], "total": total})
        if tool == "distinct_field_values":
            res = lookup_tools.distinct_field_values(kg, args.get("integration"), args.get("field"))
            return ({"tool": tool, "integration": args.get("integration"),
                     "field": res["field"], "values": res["values"][:12]}, None)
        if tool == "list_streams":
            res = lookup_tools.list_streams(kg, args.get("integration"))
            return ({"tool": tool, **res}, None)
    except Exception as e:  # a bad tool call must never crash the lookup
        return ({"tool": tool, "error": str(e)[:140]}, None)
    return ({"tool": tool, "error": "unknown tool"}, None)


def _next_action(query, context, transcript, hint=""):
    ctx = f"Recent conversation:\n{context}\n\n" if context else ""
    hist = ""
    for t in transcript:
        hist += (f"\n- {t['tool']}({json.dumps(t['args'], default=str)[:200]}) -> "
                 f"{json.dumps(t['observation'], default=str)[:500]}")
    user = (f"{ctx}USER REQUEST: {query}{hint}\n"
            + (f"\nSEARCHES SO FAR:{hist}\n\nNext action (JSON):" if hist else "\nFirst action (JSON):"))
    out = llm.complete_safe(user, model=config.LOOKUP_PLAN_MODEL, system=_AGENT_SYSTEM,
                            json_mode=True, max_tokens=1500, reasoning_effort="high", default=None)
    return out if isinstance(out, dict) else None


def _argstr(args):
    return ", ".join(f"{k}={v}" for k, v in (args or {}).items()
                     if v not in (None, "", [], {}))[:120]


def _subject_terms(query, understand):
    """The query's SUBJECT — content words minus integration names + the outcome word + stop
    words. Empty when the query is just '<tool> successful events' (no subject → whole tool)."""
    q = (query or "").lower()
    drop = set(_INTEGRATIONS) | set(understand.get("integrations") or []) | _STOP | {
        "successful", "success", "failed", "failure", "failing", "events", "event", "records",
        "record", "many", "show", "list", "count", "how", "get", "are", "were", "the"}
    return [t for t in re.findall(r"[a-z0-9][a-z0-9_-]{2,}", q) if t not in drop]


def _resolve_scope(kg, query, understand, context):
    """Scope for an outcome query → (integrations, member_ids_or_None, source).

    When the question has a SUBJECT (checkout, in the query or carried from the prior
    investigation), enter the RELEVANT TOPICS and return their member signal-ids so outcome
    classification sees ONLY those connected events (the user's 'go to the topic, look at its
    events' flow) — this is what stops a vague 'how many succeeded?' after a checkout
    investigation from counting unrelated sentry issue resolutions. With no subject (e.g.
    'mixpanel successful events') it scopes to the whole named tool."""
    from . import evidence_tools as _et
    named = list(understand.get("integrations") or understand.get("syn_integrations") or [])
    fr = _frame_from_context(context)
    subject = _subject_terms(query, understand)
    probe_terms = subject or (_subject_terms(fr["query"], understand) if fr and fr.get("query") else [])

    if probe_terms:                                   # subject present → topic-member precision
        probe = " ".join(probe_terms)
        try:
            member_ids, ints = [], []
            for t in _et.topics(probe, top_n=5).get("rows", []):
                for sid in _et.topic_members(t["id"], limit=300).get("ids", []):
                    member_ids.append(sid)
                    ig = (kg.get(sid) or {}).get("integration")
                    if ig and ig not in ints:
                        ints.append(ig)
            if named:                                 # honor a named tool: keep only its members
                member_ids = [s for s in member_ids if (kg.get(s) or {}).get("integration") in named]
                ints = [i for i in ints if i in named] or named
            if member_ids:
                return (ints or named), list(dict.fromkeys(member_ids)), \
                    f"topics for '{probe}'" + (" (prior investigation)" if not subject else "")
        except Exception:
            pass
    if named:
        return named, None, "named in query"
    # 'failed events across all tools / everywhere / every integration' → classify across all 18.
    if re.search(r"\b(all|across|every|any) (the )?(tools?|integrations?|sources?|platforms?)\b|"
                 r"\beverywhere\b|\ball of them\b|\bacross the board\b", (query or "").lower()):
        return list(_INTEGRATIONS), None, "all tools"
    if fr and fr.get("integrations"):
        return list(fr["integrations"]), None, "prior investigation scope"
    return [], None, None


def _outcome_answer(kg, query, em, scope, member_ids, source, intent, understand, context):
    """High-confidence semantic path: DISCOVER which event values mean success/failure for the
    scope (classify_events), COUNT them (grounded, no full traversal), confirm with a small
    sample — exactly the 'enter topic → see event types → classify → count' flow. When
    member_ids is set (topic-scoped) classification sees ONLY those connected events. Returns a
    lookup result dict, or None to fall through to the generic agent loop."""
    from . import evidence_tools as _et
    em.stage("plan", "Understanding what counts as " + (intent if intent != "both" else "success/failure"),
             "target", status="running",
             cot=(f"'{intent}' isn't a literal field — I'll look at the event types in "
                  f"{', '.join(scope)} ({source}) and classify which ones mean {intent}."))
    # scopes to classify: topic-member set (precise) OR one per named integration. The TIME window
    # (since/until) is pushed into the filters so the COUNT matches a time-scoped request ('purchases
    # in march' → count March only, not all-time) — and stays consistent with the listed records.
    _tw = {}
    if understand.get("since"):
        _tw["time_from"] = understand["since"]
    if understand.get("until"):
        _tw["time_to"] = understand["until"]
    if member_ids:
        scopes = [(None, {"ids": member_ids, **_tw})]
    else:
        scopes = [(ig, {"integrations": [ig], **_tw}) for ig in scope]
    # Outcome of EVENTS lives in the event NAME; outcome of ENTITIES (charges/issues/tickets)
    # lives in a status field. Default to event-NAME classification so 'successful events' (or a
    # vague 'how many succeeded?' after a checkout investigation) counts Purchase/Checkout-Failed
    # and NOT unrelated issue-tracker 'resolved'/'active' statuses. Only when the query names a
    # status-bearing entity do we count the status dim.
    q_low = (query or "").lower()
    entity_named = bool(re.search(
        r"\b(charges?|issues?|tickets?|invoices?|subscriptions?|incidents?|monitors?|"
        r"merge[_\s-]?requests?|pull[_\s-]?requests?|prs?|bugs?|disputes?|refunds?)\b", q_low))
    events_only = not entity_named
    # specific-term narrowing: "purchased events" → keep only Purchase-like values (not Sign Up);
    # "add to cart" → cart values; "page view" → page views. Generic "successful events" → no narrow.
    _TERMS = [("purchas", re.compile(r"purchas|order|bought|checkout complet", re.I)),
              ("add to cart", re.compile(r"add[\s_-]?to[\s_-]?cart|cart", re.I)),
              ("add_to_cart", re.compile(r"add[\s_-]?to[\s_-]?cart|cart", re.I)),
              ("sign up", re.compile(r"sign[\s_-]?up|register", re.I)),
              ("page view", re.compile(r"page[\s_-]?view|pageview", re.I))]
    ql = (query or "").lower()
    term_rx = next((rx for kw, rx in _TERMS if kw in ql), None)

    def _build_buckets(eo):
        b = {"success": [], "failure": [], "neutral": []}
        for label, flt in scopes:
            r = _et.classify_events(flt, intent=intent)
            for k in b:
                for x in r["buckets"].get(k, []):
                    if eo and x.get("dim") != "event_name":
                        continue
                    if term_rx and not term_rx.search(str(x.get("value", ""))):
                        continue                     # query named a specific event type → keep only it
                    b[k].append({**x, "integration": label})
        if intent == "both":
            s = sum(x["count"] for x in b["success"])
            f = sum(x["count"] for x in b["failure"])
            return b, s, f, [x["value"] for x in b["success"] + b["failure"]], s + f
        m = b[intent]
        return b, None, None, [x["value"] for x in m], sum(x["count"] for x in m)

    buckets_all, succ, fail, matched_vals, total = _build_buckets(events_only)
    # Status-dim fallback: a payment / issue scope (Stripe `charges`, Sentry issues) encodes the
    # outcome in a STATUS field, not the event NAME — so an event-NAME-only pass returns 0. Retry
    # once WITH the status dim before giving up (fixes "how many succeeded in stripe?" → 0).
    if total == 0 and events_only:
        buckets_all, succ, fail, matched_vals, total = _build_buckets(False)
    if total == 0:
        em.stage("plan", "Understanding the outcome", "target", status="done",
                 cot=f"No event types in {', '.join(scope)} classify as {intent}.")
        return None                              # honest: let the generic search try instead
    # confirmation sample → the REAL records whose value is one of the matched outcome values.
    # Honor the user's FULL request: push the TIME window into the query, collect generously, then
    # SORT (latest/oldest) and LIMIT to the asked N ('give me the 3 latest of them').
    matched_set = {str(v).lower() for v in matched_vals}
    succ_set = {str(x["value"]).lower() for x in buckets_all["success"]}   # to TAG each record's
    fail_set = {str(x["value"]).lower() for x in buckets_all["failure"]}   # outcome (esp. intent='both')
    _tf, _tt = understand.get("since"), understand.get("until")
    _collected = []
    base_filters = [{"ids": member_ids}] if member_ids else [{"integrations": [ig]} for ig in scope]
    for flt in base_filters:
        flt = dict(flt)
        if _tf:
            flt["time_from"] = _tf
        if _tt:
            flt["time_to"] = _tt
        for rec in _et.sample(flt, n=400).get("rows", []):
            vals = {str(v).lower() for v in (rec.get("fields") or {}).values()}
            if vals & matched_set:
                _lbl = next((str(v) for v in (rec.get("fields") or {}).values()
                             if str(v).lower() in matched_set), intent)
                _oc = ("success" if _lbl.lower() in succ_set else
                       "failure" if _lbl.lower() in fail_set else
                       (intent if intent != "both" else ""))
                _collected.append({"id": rec["signal_id"], "integration": rec.get("integration"),
                                   "stream": rec.get("stream"), "label": _lbl, "name": _lbl,
                                   "outcome": _oc, "external_id": rec["signal_id"][:12],
                                   "timestamp": rec.get("ts"), "time": rec.get("ts")})
    if understand.get("sort") in ("latest", "oldest"):      # 'most recent/latest' vs 'oldest/earliest'
        _collected.sort(key=lambda h: (h.get("timestamp") or ""),
                        reverse=(understand.get("sort") == "latest"))
    _limit = understand.get("limit") or config.LOOKUP_MAX_LIMIT
    hits = _collected[:_limit]                              # 'give me 3 latest' → exactly the 3 records
    # per-integration counts (from the FULL set when topic-scoped; from buckets when integration-scoped)
    if member_ids:
        from collections import Counter as _C
        counts = dict(_C(h["integration"] for h in _collected if h.get("integration")))
    else:
        counts = {ig: sum(x["count"] for x in (buckets_all["success"] + buckets_all["failure"]
                          if intent == "both" else buckets_all[intent]) if x["integration"] == ig)
                  for ig in scope}
    em.stage("plan", "Classifying event outcomes", "target", status="done",
             cot=(f"In {', '.join(scope)}: " + "; ".join(
                 f"{intent}=" + ", ".join(f"{x['value']}({x['count']})"
                 for x in (buckets_all[intent] if intent != 'both'
                           else buckets_all['success'] + buckets_all['failure'])[:8]))),
             detail={"buckets": {k: [(x["value"], x["count"]) for x in v] for k, v in buckets_all.items()},
                     "scope": scope, "source": source})
    # grounded answer (cites the discovered semantics so the count is auditable)
    def _names(b):
        return ", ".join(f"{x['value']} ({x['count']})" for x in b) or "none"
    _scope_txt = ", ".join(scope)
    if intent == "both":
        answer = (f"In {_scope_txt}, **{succ} successful** and **{fail} failed** events.\n\n"
                  f"Successful: {_names(buckets_all['success'])}.\nFailed: {_names(buckets_all['failure'])}.\n\n"
                  f"(Outcome was inferred by classifying the distinct event types — these tools don't "
                  f"label events 'successful'/'failed' directly.)")
    elif understand.get("wants_list") or understand.get("limit"):
        _sw = {"latest": "most-recent ", "oldest": "earliest "}.get(understand.get("sort"), "")
        _n = len(hits)
        _lead = (f"All **{total} {intent} events** in {_scope_txt} — {_names(buckets_all[intent])}. "
                 f"Listed below."
                 if _n >= total else
                 f"**{total} {intent} events** in {_scope_txt} — {_names(buckets_all[intent])}. "
                 f"Here are the **{_n}** {_sw}ones below.")
        answer = _lead
    else:
        # COUNT → the NUMBER + what the events are, plain text (no record dump even at huge scale).
        answer = (f"**{total} {intent} events** in {_scope_txt} — {_names(buckets_all[intent])}. "
                  f"(The data doesn't label events '{intent}'; I classified the event types that mean "
                  f"{intent} and counted those, rather than scanning every record.)")
    hit_objs = [_hit(r) for r in hits] if hits else []
    res = {"route": "lookup", "query": query, "answer": answer, "hits": hit_objs,
           "groups": _groups_with_records(hit_objs, counts),
           "integration_counts": {k: v for k, v in counts.items() if v}, "total": total,
           "subgraph": {"nodes": [kg.node_brief(r["id"]) for r in hits[:25] if r.get("id")], "edges": []},
           "evidence_chain": [], "timeline": [],
           "outcome": {"intent": intent, "scope": scope, "source": source,
                       "buckets": {k: [(x["value"], x["count"]) for x in v] for k, v in buckets_all.items()}}}
    _write_lookup_cache(_collected, query, intent=intent, scope=scope)   # remember for follow-ups
    em.answer_ready(res)
    em.final(res)
    return res


def _cache_db_tag():
    """The active workspace KG db (BRAIN_DB) folded into a single safe path component. Per-thread
    cache filenames are namespaced with it so two workspaces NEVER cross-read each other's cache
    even if a thread id collides (SEC-F010: thread ids are client-mintable, so the filename must
    carry the workspace). Matches the writers in investigate_all.py / chat_lookup.py exactly."""
    import os
    return re.sub(r"[^A-Za-z0-9_-]", "_", os.environ.get("BRAIN_DB") or "atmos_kg")[:80] or "atmos_kg"


def _prior_inv_events():
    """The scoped event records the LAST investigation in THIS thread measured (written to a
    per-thread cache by the runner, keyed on READ_THREAD_ID). The 'memory' a follow-up like 'what
    are those 63 successful events' reads back — so the answer is EXACTLY the investigation's set,
    not a fresh recompute that diverges (90 vs 63)."""
    import os
    tid = os.environ.get("READ_THREAD_ID")
    if not tid:
        return []
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(tid))[:80]
    # Read ONLY the workspace-namespaced file the runner writes (never the legacy flat name a
    # different workspace could have written under the same colliding thread id).
    path = os.path.join(os.path.expanduser("~/.cache/atmos_kg"), f"inv_events_{_cache_db_tag()}__{safe}.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return (json.load(fh) or {}).get("records") or []
    except Exception:
        return []


def _cache_path(kind):
    """Path of a per-thread event cache (kind='inv' = last investigation's scoped events;
    kind='lookup' = last data-lookup's result rows). Keyed on READ_THREAD_ID AND the active
    workspace db so memory is per chat thread AND per workspace (thread ids are client-mintable —
    the db tag is what actually isolates tenants). Returns None if no thread id."""
    import os
    tid = os.environ.get("READ_THREAD_ID")
    if not tid:
        return None
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(tid))[:80]
    return os.path.join(os.path.expanduser("~/.cache/atmos_kg"), f"{kind}_events_{_cache_db_tag()}__{safe}.json")


def _write_lookup_cache(records, query, intent=None, scope=None):
    """Persist THIS lookup's result rows (compact, capped) so a follow-up — 'from above lookup how
    many are X', 'of those the 3 latest' — recalls EXACTLY this set instead of recomputing a
    different number. Scale-safe: we keep the bounded result we showed (≤ a few hundred) + its
    counts, never the millions a tool might match. Best-effort; silent on failure."""
    import os
    path = _cache_path("lookup")
    if not path or not records:
        return
    rows = [{"id": r.get("id"), "integration": r.get("integration"), "stream": r.get("stream"),
             "name": r.get("name") or r.get("label"), "outcome": r.get("outcome") or (intent or ""),
             "version": r.get("version"), "actor": r.get("actor"),
             "time": r.get("time") or r.get("timestamp")} for r in records]
    blob = json.dumps({"query": query, "intent": intent, "scope": scope, "records": rows[:1000]},
                      default=str)
    # Write ONLY the workspace-namespaced path (SEC-F010/I011). The legacy FLAT
    # `lookup_events_<tid>.json` was a host-global, thread-keyed file that a colliding client-mintable
    # thread id in another workspace could cross-read — the dual-write is DROPPED so that leaky file no
    # longer exists. Every reader resolves the db-namespaced path; a miss safely recomputes.
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(blob)
    except Exception:
        pass


def _prior_lookup_events():
    """Rows from the LAST data-lookup in this thread (the lookup's own memory)."""
    path = _cache_path("lookup")
    if not path:
        return []
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return (json.load(fh) or {}).get("records") or []
    except Exception:
        return []


def _recall_prior_events(query):
    """The right remembered event set for a referent follow-up, and a label for it. The user can
    point at EITHER memory: 'from the above LOOKUP/SEARCH/RESULTS' → the lookup's rows; 'from the
    INVESTIGATION/REPORT' → the investigation's scoped events. Resolution order: (1) an explicit
    word wins; (2) an explicit NUMBER ('those 63') picks the memory that actually HAS a 63-bucket —
    so re-asking 'those 63' lands on the investigation even after the lookup cache was narrowed to
    33; (3) otherwise the MORE RECENTLY written cache (what they were just looking at)."""
    import os
    from collections import Counter
    q = (query or "").lower()
    inv, lk = _prior_inv_events(), _prior_lookup_events()
    wants_lookup = bool(re.search(r"\b(above |prior |last |that |the )?(lookup|search|results?|list)\b", q))
    wants_inv = bool(re.search(r"\b(investigation|report|analysis|findings?|diagnos\w*)\b", q))
    if wants_lookup and not wants_inv and lk:
        return lk, "the lookup above"
    if wants_inv and not wants_lookup and inv:
        return inv, "the investigation"
    # explicit number → the memory whose counts contain it (a bucket, a per-tool total, or the grand
    # total). 'those 63' → the investigation (mixpanel-success=63), not a 33-row lookup cache.
    def _has_count(recs, n):
        if not recs:
            return False
        io = Counter((r.get("integration"), r.get("outcome")) for r in recs)
        ic = Counter(r.get("integration") for r in recs)
        return n == len(recs) or n in set(io.values()) or n in set(ic.values())
    for m in re.finditer(r"\b(\d{2,6})\b", q):
        n = int(m.group(1))
        inv_has, lk_has = _has_count(inv, n), _has_count(lk, n)
        if inv_has and not lk_has:
            return inv, "the investigation"
        if lk_has and not inv_has:
            return lk, "the lookup above"
    # ambiguous → the most recently written cache (what they were just shown)
    def _mtime(kind):
        p = _cache_path(kind)
        try:
            return os.path.getmtime(p) if p else -1.0
        except Exception:
            return -1.0
    if lk and (not inv or _mtime("lookup") >= _mtime("inv")):
        return lk, "the lookup above"
    if inv:
        return inv, "the investigation"
    return lk, "the lookup above"


def _scope_for_cached(query, context, understand, records):
    """Which integration(s) the follow-up means, given the investigation's cached records: a NAMED
    tool wins; else 'those 63' → the integration whose outcome count is 63; else an integration
    named in the recent conversation; else all (the whole investigation)."""
    from collections import Counter
    named = [str(i).lower() for i in
             ((understand.get("integrations") or []) + (understand.get("syn_integrations") or []))]
    if named:
        return named
    intent = understand.get("outcome_intent")
    for m in re.finditer(r"\b(\d{2,5})\b", query or ""):     # 'those 63' → the bucket of size 63
        n = int(m.group(1))
        by_io = Counter((r.get("integration"), r.get("outcome")) for r in records)
        if intent in ("success", "failure"):                # '63 successes' → the tool with 63 of THAT outcome
            hit = [ig for (ig, oc), c in by_io.items() if ig and oc == intent and c == n]
            if hit:
                return [hit[0]]
        hit = ([ig for (ig, oc), c in by_io.items() if ig and c == n]
               or [ig for ig, c in Counter(r.get("integration") for r in records).items() if ig and c == n])
        if hit:
            return [hit[0]]
    # else the tool the CONVERSATION is about — search the prose ONLY, not the [EVIDENCE FRAME]
    # (which lists ALL tools and would otherwise pick whichever sorts last).
    cl = re.split(r"\[evidence frame\]|\[measured numbers|\[full prior investigation",
                  (context or "").lower())[0]
    ctx_cnt = Counter(re.findall(r"\b(" + "|".join(_INTEGRATIONS) + r")\b", cl))
    if ctx_cnt:
        return [ctx_cnt.most_common(1)[0][0]]                # the most-mentioned tool in the chat
    return []                                                # all → the whole investigation scope


def _answer_from_prior_events(kg, query, em, understand, context):
    """Answer a referent follow-up from REMEMBERED events — the last investigation's scoped set OR
    the last lookup's rows (whichever the user points at). Filters by integration / outcome / type
    / time, then either COUNTS (number + plain-text type breakdown) or LISTS (sorted + limited
    records). The number always matches what was reported because it's the SAME measured set, not a
    fresh recompute. Returns a lookup result, or None to fall through to a fresh search."""
    recs, mem_label = _recall_prior_events(query)
    if not recs:
        return None
    em.stage("plan", f"Recalling {mem_label}", "target", status="running",
             cot=f"Reading the exact events from {mem_label} in this thread, then filtering to "
                 "what you asked for — I report the count from that same set, not a fresh recompute.")
    scope = _scope_for_cached(query, context, understand, recs)
    intent = understand.get("outcome_intent")               # success | failure | both | None
    if intent is None:                                      # 'of those' inherits the prior turn's outcome
        _cl = re.split(r"\[evidence frame\]|\[measured numbers|\[full prior", (context or "").lower())[0]
        _s, _f = len(re.findall(r"success", _cl)), len(re.findall(r"\bfail|\berror|\bdeclin", _cl))
        intent = "success" if (_s and _s > _f) else ("failure" if (_f and _f > _s) else None)
    ql = (query or "").lower()
    _TERMS = [("purchas", re.compile(r"purchas|order|bought", re.I)),
              ("add to cart", re.compile(r"add[\s_-]?to[\s_-]?cart|cart", re.I)),
              ("sign up", re.compile(r"sign[\s_-]?up|register", re.I)),
              ("page view", re.compile(r"page[\s_-]?view|pageview", re.I))]
    term_rx = next((rx for kw, rx in _TERMS if kw in ql), None)
    _tf, _tt = (understand.get("since") or "")[:10], (understand.get("until") or "")[:10]

    def _ok(r):
        if scope and (r.get("integration") not in scope):
            return False
        if intent and intent != "both" and r.get("outcome") != intent:
            return False
        if term_rx and not term_rx.search(str(r.get("name") or "")):
            return False
        t10 = (r.get("time") or "")[:10]
        if _tf and t10 and t10 < _tf:
            return False
        if _tt and t10 and t10 > _tt:
            return False
        return True

    out = [r for r in recs if _ok(r)]
    if not out:
        return None                                          # nothing in the remembered set matched
    if understand.get("sort") in ("latest", "oldest"):
        out.sort(key=lambda r: (r.get("time") or ""), reverse=(understand.get("sort") == "latest"))
    total = len(out)
    shown = out[:(understand.get("limit") or config.LOOKUP_MAX_LIMIT)]
    hits = [{"id": r.get("id"), "label": str(r.get("name") or r.get("outcome") or "event"),
             "score": None, "integration": r.get("integration"), "stream": r.get("stream"),
             "external_id": str(r.get("id") or "")[:12], "timestamp": r.get("time")} for r in shown]
    hit_objs = [_hit(h) for h in hits]
    from collections import Counter
    counts = dict(Counter(r.get("integration") for r in out if r.get("integration")))
    # scope text = the explicit/resolved tool(s), else the tool(s) actually present in the matched
    # records (so it reads 'in mixpanel', not the awkward 'in the lookup above').
    scope_txt = (", ".join(scope) if scope
                 else ", ".join(counts.keys()) if counts else mem_label)
    intent_txt = (intent + " ") if (intent and intent != "both") else ""
    type_txt, _ = _type_breakdown(out, "name")              # 'Purchase (33), Add to Cart (30)'
    by_txt = (" — " + type_txt) if type_txt and len(out) > 1 else ""
    # COUNT intent (no enumeration asked) → state the NUMBER + what the events are, in plain text;
    # the records ride along in `groups` for the UI but the prose is a clean count, not a dump.
    # LIST intent → lead with the number + breakdown, then 'here are the N …' (records below).
    if understand.get("is_count") and not understand.get("wants_list") and not understand.get("limit"):
        answer = (f"From {mem_label}, there are **{total} {intent_txt}events** in {scope_txt}{by_txt}. "
                  f"(Counted from the exact set it measured, so this matches the number you were given.)")
    else:
        sort_txt = {"latest": "most-recent ", "oldest": "earliest "}.get(understand.get("sort"), "")
        if len(shown) >= total:
            answer = (f"From {mem_label}, all **{total} {intent_txt}events** in {scope_txt}{by_txt}. "
                      f"These are the exact records it measured (listed below).")
        else:
            answer = (f"From {mem_label}'s **{total} {intent_txt}events** in {scope_txt}{by_txt}, here "
                      f"are the **{len(shown)}** {sort_txt}ones (the exact records it measured, below).")
    res = {"route": "lookup", "query": query, "answer": answer, "hits": hit_objs,
           "groups": _groups_with_records(hit_objs, counts),
           "integration_counts": {k: v for k, v in counts.items() if v}, "total": total,
           "subgraph": {"nodes": [kg.node_brief(h["id"]) for h in hits[:25] if h.get("id")], "edges": []},
           "evidence_chain": [], "timeline": [],
           "outcome": {"intent": intent or "both", "scope": scope, "source": mem_label}}
    _write_lookup_cache(out, query, intent=intent, scope=scope)   # chain: 'of those…' refines THIS set
    em.stage("plan", f"Recalling {mem_label}", "target", status="done",
             cot=f"{total} matching event(s) from {mem_label} in {scope_txt}.")
    em.answer_ready(res)
    em.final(res)
    return res


def run(kg, query, em, context=""):
    """Entry point — the tool-using lookup agent (delegated to from investigate_all._lookup)."""
    if kg.looks_empty():
        res = {"route": "lookup", "query": query,
               "answer": "The knowledge graph looks empty or is mid-rebuild — no records to "
                         "search yet. Try again once the data pipeline has finished.",
               "hits": [], "groups": [], "integration_counts": {}, "total": 0,
               "subgraph": {"nodes": [], "edges": []}, "evidence_chain": [], "timeline": []}
        em.final(res)
        return res
    if not llm.have_keys():                      # no model → deterministic single-plan fallback
        return _run_heuristic(kg, query, em, context)

    em.stage("plan", "Planning the search", "target", status="running",
             cot="Working out which tools and filters to search the connected data with…")
    understand = _understand(query)
    understand["stream"] = _detect_stream(kg, query, understand.get("integrations"))
    # ── MEMORY fast path: a follow-up that POINTS AT a prior result — the investigation's scoped
    #    events OR the last lookup's rows ('what are those 63 successful events', 'list those failed
    #    events', 'of those give me the 3 oldest', 'from the above lookup how many are purchases') —
    #    is answered from the EXACT remembered set, so the number matches what was reported (63, not a
    #    fresh 90). COUNT referents get the number; LIST referents get the records. Falls through if
    #    no cache or nothing matched. _recall_prior_events picks lookup-vs-investigation memory.
    _refs_inv = bool(re.search(
        r"\bthose\b|\bthese\b|\bthem\b|\bof those\b|\babove\b|\bthe investigation\b|\bthe lookup\b|"
        r"from (the |that |the prior |the last |the above |your )?"
        r"(investigation|report|analysis|findings?|lookup|search|results?|list)|"
        r"you (found|measured|got|showed|reported|listed)", (query or "").lower()))
    if _refs_inv and (understand.get("wants_list") or understand.get("limit")
                      or understand.get("is_count") or understand.get("outcome_intent")):
        _pe = _answer_from_prior_events(kg, query, em, understand, context)
        if _pe is not None:
            return _pe
    # ── PER-EACH listing (deterministic): "latest top 2 FROM EACH of the 18 integrations / from all
    #    tools / per integration" wants N records PER integration (a grouped listing), NOT a global
    #    top-N sample (which would just show the 2 latest overall). Lists N per tool, every tool shown.
    if _PER_EACH_RX.search(query or "") and (understand.get("wants_list") or understand.get("limit")) \
            and not understand.get("is_count"):
        pe = _per_each_listing(kg, query, em, understand, context)
        if pe is not None:
            return pe
    # ── MULTI-INTEGRATION fast path (deterministic): the user named >=2 tools ("top jira tickets +
    #    amplitude events + zendesk tickets + total"). The free-form planner is non-deterministic about
    #    which tool / integration-set it picks (one run dropped jira and scanned the whole corpus →
    #    total 551 instead of 112), so for an explicit multi-tool ask we FORCE one
    #    multi_integration_search across EXACTLY the named tools → the SAME correct per-tool counts +
    #    grand total every run. The deterministic time-window / field-filters come from _understand; the
    #    theme keyword is extracted deterministically too (no LLM lottery on the tool choice). Runs
    #    BEFORE the outcome path so a THEME word like "error"/"promo" (which trips the failure detector)
    #    still gets the multi-tool breakdown; we defer to the outcome path ONLY for an EXPLICIT
    #    success/failure ask ("how many FAILED events in sentry and datadog").
    if len(understand.get("integrations") or []) >= 2 and not _EXPLICIT_OUTCOME_RX.search(query or ""):
        mi = _multi_integration_answer(kg, query, em, understand, context)
        if mi is not None:
            return mi
    # ── outcome-intent fast path: "successful/failed X" is a SEMANTIC question — the data
    #    doesn't label events that way, so DISCOVER which event types mean the asked outcome
    #    (scoped via named tool / prior-investigation frame / relevant topics) and count those,
    #    instead of a doomed text-match on the word "successful". Falls through if no scope or
    #    no event type classifies to the intent.
    if understand.get("outcome_intent"):
        scope, member_ids, source = _resolve_scope(kg, query, understand, context)
        if scope:
            oa = _outcome_answer(kg, query, em, scope, member_ids, source,
                                 understand["outcome_intent"], understand, context)
            if oa is not None:
                return oa
    hint = _field_hint(kg, understand["integrations"])
    transcript, best, tried = [], None, set()
    for _step in range(max(1, config.LOOKUP_AGENT_MAX_STEPS)):
        action = _next_action(query, context, transcript, hint)
        if not isinstance(action, dict):
            break
        if action.get("finish"):
            if best is not None:
                break
            action = {"tool": "search_records", "args": {"semantic_query": query, "sort": "relevance"}}
        tool = action.get("tool")
        args = action.get("args") if isinstance(action.get("args"), dict) else {}
        if tool not in _TOOLS:                   # invalid → force a broad search
            tool, args = "search_records", {"semantic_query": query, "sort": "relevance"}
        args = _guard_args(tool, args, query, understand)   # named tool always applied; count-safe
        sig = (tool, json.dumps(args, sort_keys=True, default=str))
        if sig in tried:                         # model repeating the same search → stop looping
            break
        tried.add(sig)
        obs, result = _run_tool(kg, tool, args)
        transcript.append({"thought": str(action.get("thought", ""))[:200], "tool": tool,
                           "args": args, "observation": obs})
        em.note(f"{tool}({_argstr(args)}) → {obs.get('total', obs.get('error', 0))} results")
        if result is not None and result.get("total", 0) > 0:
            best = result
            best["_tool"], best["_args"] = tool, args
            break                                # got the records — the agent composed the filters
    if best is None:                             # nothing matched ALL filters → relax to the HARD
        best = _fallback(kg, query, understand)  # constraints (honest), never an unfiltered grab
    # ENUMERATION backstop: for 'what are those / list the successful X', the agent usually
    # resolves the scope + count via classify_events — which returns a COUNT but NO records. The
    # user asked to SEE them, so enumerate the actual records from that resolved scope via the
    # outcome path (classify → sample → filter to the matching event types) instead of a bare count.
    if (understand.get("wants_list")
            and (understand.get("outcome_intent") or best.get("_tool") == "classify_events")
            and best.get("total", 0) > 0 and not best.get("records")):
        _flt = (best.get("_args") or {}).get("filters") or best.get("_args") or {}
        _scope = [str(i).lower() for i in (_flt.get("integrations") or []) if i]
        # intent from the agent's classify call (covers 'of those give me 3 oldest' where the query
        # has no literal outcome word — the outcome was carried by the referent the agent resolved).
        _intent = ((best.get("_args") or {}).get("intent")
                   or understand.get("outcome_intent") or "both")
        if _scope and _intent in ("success", "failure", "both"):
            try:
                _oa = _outcome_answer(kg, query, em, _scope, None, "the scope from your question",
                                      _intent, understand, context)
                if _oa is not None:
                    return _oa
            except Exception:
                pass
    # CLOSE the plan stage (it was emitted status='running') so the live timeline can advance
    # past it and the saved Thought dropdown doesn't spin on "Planning the search" forever.
    em.stage("plan", "Planning the search", "target", status="done", cot=(
        f"Composed the search: {best.get('_tool', 'search_records')}"
        f"({_argstr(best.get('_args') or {})})."),
        detail={"steps": [{"tool": t["tool"], "args": t["args"]} for t in transcript]})
    return _finalize(kg, query, em, best, context, transcript, understand)


def _fallback(kg, query, u):
    """When no composed search matched, relax to the user's HARD constraints (named integration
    + field_filters), dropping only the time window / narrow keywords — so the records still
    genuinely match the request's core, never an unfiltered grab dressed up as a match. Adds an
    honest note when the time window had to be dropped."""
    fb = {"sort": u["sort"] or "relevance", "limit": config.LOOKUP_DEFAULT_LIMIT}
    if u["integrations"]:
        fb["integrations"] = list(u["integrations"])
    if u["field_filters"]:
        fb["field_filters"] = dict(u["field_filters"])
    if not fb.get("integrations") and not fb.get("field_filters"):
        fb["semantic_query"] = query             # a truly open query → semantic recall is right
    _, best = _run_tool(kg, "search_records", fb)
    best = best or {"records": [], "total": 0}
    best["_tool"], best["_args"] = "search_records", fb
    if best.get("total") and (u["since"] or u["until"]):
        best["_relaxed_note"] = ("No records fell within the requested time window — showing the "
                                 "closest matching records instead.")
    return best


def _finalize(kg, query, em, best, context, transcript, understand=None):
    understand = understand or _understand(query)
    hits = list(best.get("records") or [])
    # Honor the user's SORT + LIMIT on EVERY lookup path — the agent's search/sample tools don't
    # sort, so 'give me the 3 oldest / 5 latest of them' applies here regardless of which tool ran.
    if understand.get("sort") in ("latest", "oldest"):
        def _ts(h):
            for k in ("timestamp", "ts", "created", "created_at", "time", "date"):
                v = h.get(k) if isinstance(h, dict) else None
                if v:
                    return str(v)
            return ""
        hits.sort(key=_ts, reverse=(understand.get("sort") == "latest"))
    hits = hits[:(understand.get("limit") or config.LOOKUP_MAX_LIMIT)]
    total = best.get("total", len(hits))
    groups = best.get("groups")
    if not groups:                              # single search_records: group only spans the page,
        groups = _group(hits)                   # so its true size is `total` (142), not 20 returned
        if groups and len({g["integration"] for g in groups}) == 1:
            groups[0]["count"] = total
    counts = best.get("integration_counts") or {g["integration"]: g["count"] for g in groups}
    # A pure COUNT ('how many jira tickets') keeps no records → don't render an empty record widget
    # that would read 'jira · 0 of 151'. The number lives in the text answer; the per-tool counts
    # still survive in `counts` for that answer. (Lists always carry records, so this never strips
    # a real enumeration.)
    if understand.get("is_count") and not any(g.get("records") for g in (groups or [])):
        groups = []
    em.stage("retrieve", "Retrieving matching records", "magnifying-glass", status="done",
             cot=(f"Found {total} matching record(s)"
                  + (f" across {len(counts)} tools." if len(counts) > 1 else ".")),
             detail={"hits": [_hit(r) for r in hits[:25]], "integration_counts": counts,
                     "total": total, "search": {"tool": best.get("_tool"), "args": best.get("_args")},
                     "steps": [{"tool": t["tool"], "args": t["args"]} for t in transcript]})
    # show a LOADING step while the cited summary is written (the slow part after the search),
    # so the timeline keeps a spinner during the wait instead of sitting on a finished-looking
    # timeline with no answer yet.
    em.stage("answer", "Writing the answer", "file-pen", status="running",
             cot=("Counting the matching records…" if understand["is_count"]
                  else "Summarizing the matching records into a concise, cited answer…"))
    answer = (best.get("_answer")                       # belt aggregate → pre-built grounded answer
              or (_count_answer(total, counts) if understand["is_count"]
                  else _summarize(query, hits, total, counts, context)))
    if best.get("_relaxed_note") and not understand["is_count"]:
        answer = best["_relaxed_note"] + "\n\n" + answer
    em.stage("answer", "Writing the answer", "file-pen", status="done", cot="Answer ready.")
    res = {"route": "lookup", "query": query, "answer": answer,
           "hits": [_hit(r) for r in hits], "groups": groups,
           "integration_counts": counts, "total": total,
           "subgraph": {"nodes": [kg.node_brief(r["id"]) for r in hits], "edges": []},
           "evidence_chain": [], "timeline": []}
    _write_lookup_cache(list(best.get("records") or []), query,        # remember for 'from above
                        intent=understand.get("outcome_intent"))       # lookup …' follow-ups
    em.answer_ready(res)   # let the frontend mount the answer LIVE once the timeline finishes
    em.final(res)
    return res


# ── deterministic single-plan fallback (no API keys) ─────────────────────────
def _heuristic_plan(query):
    q = (query or "").lower()
    u = _understand(query)
    ints, syn = list(u["integrations"]), list(u["syn_integrations"])
    sort = u["sort"] or "relevance"
    fan_out = bool(re.search(r"\b(all|every|across|various|each|everywhere)\b", q)) or (not ints and not syn)
    toks = re.findall(r"[a-z0-9][a-z0-9'\-]+", q)
    kws = [t for t in toks if t not in _STOP and t not in _INTEGRATIONS
           and t not in _SYN_WORDS and t not in _ALIAS_WORDS and len(t) > 2][:6]
    integrations = ints if ints else (syn if (syn and not fan_out) else ("all" if fan_out else (syn or [])))
    return {"integrations": integrations, "keywords": kws,
            "semantic_query": "" if u["is_count"] else query,
            "field_filters": u["field_filters"], "stream": None, "sort": sort, "fan_out": fan_out,
            "since": u["since"], "until": u["until"],
            "limit": u["limit"] or config.LOOKUP_DEFAULT_LIMIT}


def _execute(kg, plan):
    ints = plan.get("integrations")
    if plan.get("fan_out") or ints == "all":
        if isinstance(ints, list) and ints:
            int_list = ints
        elif ints == "all":
            int_list = None
        else:
            int_list = list(config.LOOKUP_ISSUE_INTEGRATIONS)
        res = lookup_tools.multi_integration_search(
            kg, keywords=plan.get("keywords"), semantic_query=plan.get("semantic_query"),
            field_filters=plan.get("field_filters"), integrations=int_list, sort=plan.get("sort"),
            since=plan.get("since"), until=plan.get("until"))
        return {"records": res["merged"], "groups": res["groups"],
                "integration_counts": res["integration_counts"],
                "total": sum(res["integration_counts"].values())}
    int_list = ints if isinstance(ints, list) else ([ints] if ints else None)
    res = lookup_tools.search_records(
        kg, integrations=int_list, keywords=plan.get("keywords"),
        semantic_query=plan.get("semantic_query"), field_filters=plan.get("field_filters"),
        stream=plan.get("stream"), since=plan.get("since"), until=plan.get("until"),
        sort=plan.get("sort"), limit=plan.get("limit"))
    groups = _group(res["records"])
    return {"records": res["records"], "groups": groups,
            "integration_counts": {g["integration"]: g["count"] for g in groups},
            "total": res["total"]}


# record-type / aggregation / ordering / month words that are NEVER a search theme (keywords are
# AND-matched in search_records, so any stray token over-filters — keep only true theme nouns).
_THEME_DROP = {
    "tickets", "ticket", "issues", "issue", "events", "event", "records", "record", "messages",
    "message", "comments", "comment", "files", "file", "pages", "page", "docs", "doc", "document",
    "documents", "cards", "card", "prs", "pull", "requests", "request", "threads", "thread",
    "conversations", "conversation", "incidents", "incident", "tasks", "task", "stories", "story",
    "epics", "epic", "channels", "channel", "rows", "items", "entries",
    "total", "totals", "sum", "top", "latest", "newest", "recent", "oldest", "earliest", "first",
    "last", "count", "counts", "number", "numbers", "give", "show", "tell", "list", "data", "point",
    "points", "within", "between", "also", "those", "them", "these", "all", "many", "much", "how",
    "what", "which", "and", "with", "from", "for", "the", "of", "on", "in", "me", "us", "our", "get",
    "want", "need", "please", "across", "various", "each", "any", "some", "more", "about", "regarding",
    "related", "relating", "concerning", "involving", "containing", "mentioning", "mention", "mentions",
    "named", "called", "titled", "grand", "given", "made", "send", "sent", "their", "there", "have",
    "has", "had", "are", "were", "was", "only", "just", "can", "could", "would", "you", "they", "this",
    "that", "month", "months", "year", "years", "day", "days", "week", "weeks", "date", "dates",
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
    "november", "december", "q1", "q2", "q3", "q4", "quarter"}


def _theme_keywords(query, understand):
    """The THEME noun(s) of a multi-tool query, deterministically: drop integration names, record-type
    words, aggregation/ordering words, month names and stop words. Keep at most 2 (AND-matched — extra
    tokens over-filter). Empty = no theme (count everything per tool)."""
    # NB: do NOT drop _SYN_WORDS here — words like "error"/"bug"/"crash" are integration synonyms but
    # also legitimate THEMES, and the tools are already explicitly named on this path, so the synonym
    # mapping is moot. Keep _ALIAS_WORDS (bare tool aliases like "gh") out of the theme.
    drop = (set(_INTEGRATIONS) | _STOP | _THEME_DROP | _ALIAS_WORDS
            | set(understand.get("integrations") or []))
    seen, kws = set(), []
    for t in re.findall(r"[a-z][a-z0-9_-]{2,}", (query or "").lower()):
        if t in drop or t in seen:
            continue
        seen.add(t)
        kws.append(t)
    return kws[:2]


def _multi_fetch(kg, ints, keywords, understand):
    """Per-tool FULL search across the named tools (bounded — named tools + theme/time, so a few
    hundred rows max). Returns (per-tool true counts, all matching records). The page cap is lifted
    here so the persisted scope is COMPLETE — a referent ('out of those how many from amplitude') then
    re-counts the real set (62), not a 5-row sample."""
    counts, recs = {}, []
    _cap = config.LOOKUP_MAX_LIMIT
    try:
        config.LOOKUP_MAX_LIMIT = max(_cap, 10000)
        for ig in ints:
            rr = lookup_tools.search_records(
                kg, integrations=[ig], keywords=keywords,
                field_filters=understand.get("field_filters") or None,
                since=understand.get("since"), until=understand.get("until"),
                sort=understand.get("sort") or "latest", limit=10000)
            counts[ig] = rr["total"]
            recs.extend(rr["records"])
    finally:
        config.LOOKUP_MAX_LIMIT = _cap
    return counts, recs


def _multi_integration_answer(kg, query, em, understand, context):
    """Deterministic multi-tool retrieval: one search across EXACTLY the named tools with the shared
    theme keywords + the deterministic time window / field filters. Renders per-tool counts + a
    grounded grand total, and persists the FULL matching set so follow-up referents are exact — never
    a corpus scan, same query → same answer."""
    from . import events as _events
    ints = list(dict.fromkeys(understand["integrations"]))
    kws = _theme_keywords(query, understand)
    win = " in the requested window" if (understand["since"] or understand["until"]) else ""
    em.stage("plan", "Planning the search", "target", status="running",
             cot=(f"Searching {', '.join(ints)} together"
                  + (f" for '{' '.join(kws)}'" if kws else "") + win + "."))
    try:
        counts, recs = _multi_fetch(kg, ints, kws or None, understand)
        # keywords are AND-matched, so a stray 2nd token ('grand' from 'grand total') zeroes it →
        # retry with the most-salient keyword, then drop the theme entirely (honestly labeled).
        if sum(counts.values()) == 0 and len(kws) > 1:
            counts, recs = _multi_fetch(kg, ints, kws[:1], understand)
        if sum(counts.values()) == 0 and kws:
            counts, recs = _multi_fetch(kg, ints, None, understand)
            if sum(counts.values()):
                em.note("Theme keyword matched no records — showing each tool's records instead.")
    except Exception:
        return None
    total = sum(counts.values())
    # display groups (search-record shape, capped sample) for the answer + the search detail
    by_ig = {}
    for r in recs:
        by_ig.setdefault(r.get("integration"), []).append(r)
    groups = [{"integration": ig, "count": counts.get(ig, 0),
               "records": by_ig.get(ig, [])[:config.LOOKUP_PER_INTEGRATION]}
              for ig in ints if counts.get(ig)]
    groups.sort(key=lambda g: -g["count"])
    args = {"integrations": ints, "keywords": kws or None, "since": understand.get("since"),
            "until": understand.get("until"), "field_filters": understand.get("field_filters") or None}
    args = {k: v for k, v in args.items() if v not in (None, "", {}, [])}
    best = {"records": recs[:config.LOOKUP_FANOUT_TOTAL], "groups": groups,
            "integration_counts": {ig: c for ig, c in counts.items() if c}, "total": total,
            "_tool": "multi_integration_search", "_args": args}
    em.stage("plan", "Planning the search", "target", status="done",
             cot=f"Searched {', '.join(ints)} → {total} matching record(s).",
             detail={"steps": [{"tool": "multi_integration_search", "args": args}]})
    res = _finalize(kg, query, em, best, context, [], understand)
    # the FULL set in the uniform shape the referent/memory layer filters on (integration/name/outcome)
    res["scope_records"] = [r for r in (_events._record(kg, x["id"]) for x in recs) if r]
    return res


def _per_each_listing(kg, query, em, understand, context):
    """Top-N records FROM EACH integration ('latest top 2 from all 18 integrations', '5 from each
    tool'). Lists N PER integration (not a global sample) — deterministic, grouped, every tool shown,
    with a grand total. Honors a named subset; otherwise spans every integration present."""
    from . import events as _events
    n = max(1, min(int(understand.get("limit") or 2), 20))
    named = list(dict.fromkeys(understand.get("integrations") or []))
    ints = named or sorted(lookup_tools._present_integrations(kg))
    sort = understand.get("sort") or "latest"
    em.stage("plan", "Planning the search", "target", status="running",
             cot=f"Pulling the {sort} {n} record(s) from each of {len(ints)} integration(s).")
    groups, recs_all, counts = [], [], {}
    _cap = config.LOOKUP_MAX_LIMIT
    try:
        config.LOOKUP_MAX_LIMIT = max(_cap, 10000)
        for ig in ints:
            try:
                rr = lookup_tools.search_records(
                    kg, integrations=[ig], field_filters=understand.get("field_filters") or None,
                    since=understand.get("since"), until=understand.get("until"), sort=sort, limit=n)
            except Exception:
                continue
            top = rr["records"][:n]
            counts[ig] = rr["total"]
            if top:
                groups.append({"integration": ig, "count": rr["total"], "records": top})
                recs_all.extend(top)
    finally:
        config.LOOKUP_MAX_LIMIT = _cap
    if not groups:
        return None
    groups.sort(key=lambda g: -g["count"])
    grand = sum(counts.values())
    # deterministic grouped listing (no LLM → exact, EVERY integration shown, never a global sample)
    lines = [f"**{sort.capitalize()} {n} record(s) from each of {len(groups)} integrations** "
             f"— {grand:,} records in total", ""]
    for g in groups:
        lines.append(f"**{g['integration']}** — {g['count']:,} total")
        for r in g["records"]:
            ext = f" ({r['external_id']})" if r.get("external_id") else ""
            dt = f" · {r['timestamp'][:10]}" if r.get("timestamp") else ""
            lines.append(f"- [{r['integration']}/{r.get('stream', '')}] {r.get('label', '')}{ext}{dt}")
        lines.append("")
    answer = "\n".join(lines).strip()
    args = {"integrations": ints if named else "all", "sort": sort, "per_integration": n}
    best = {"records": recs_all, "groups": groups,
            "integration_counts": {k: v for k, v in counts.items() if v}, "total": grand,
            "_tool": "search_records (per integration)", "_args": args, "_answer": answer}
    em.stage("plan", "Planning the search", "target", status="done",
             cot=f"Pulled the {sort} {n} from each of {len(groups)} integrations.",
             detail={"steps": [{"tool": "search_records", "args": args}]})
    res = _finalize(kg, query, em, best, context, [], understand)
    res["scope_records"] = [r for r in (_events._record(kg, x["id"]) for x in recs_all) if r]
    return res


def _relax(plan):
    p = dict(plan)
    if p.get("field_filters"):
        p["field_filters"] = {}
        return p
    if p.get("since") or p.get("until"):              # widen the time window before giving up
        p["since"] = p["until"] = None
        return p
    if p.get("keywords"):
        p["semantic_query"] = p.get("semantic_query") or " ".join(p["keywords"])
        p["keywords"] = []
        return p
    ints = p.get("integrations")
    if not (isinstance(ints, list) and ints) and not (p.get("fan_out") or ints == "all"):
        p["fan_out"] = True
        p["integrations"] = "all"
        return p
    return None


def _run_heuristic(kg, query, em, context=""):
    plan = _heuristic_plan(query)
    em.stage("plan", "Planning the search", "target",
             cot="Composing the search filters from your request.", detail={"plan": plan})
    out = _execute(kg, plan)
    relax = 0
    while out["total"] == 0 and relax < config.LOOKUP_AGENT_MAX_STEPS:
        relaxed = _relax(plan)
        if relaxed is None:
            break
        relax += 1
        plan = relaxed
        em.note(f"No matches yet — widening the search (step {relax}).")
        out = _execute(kg, plan)
    best = {"records": out["records"], "groups": out["groups"],
            "integration_counts": out["integration_counts"], "total": out["total"]}
    return _finalize(kg, query, em, best, context, [], _understand(query))


# ── shared helpers ───────────────────────────────────────────────────────────
def _group(records):
    counts = {}
    for r in records:
        counts[r["integration"]] = counts.get(r["integration"], 0) + 1
    return [{"integration": k, "count": v, "records": [r for r in records if r["integration"] == k]}
            for k, v in sorted(counts.items(), key=lambda x: -x[1])]


def _groups_with_records(hits, counts):
    """Groups in the shape the frontend LookupResults renders: each carries its TRUE per-tool
    `count` AND the `records` actually shown for that tool. WITHOUT the `records` key the UI sums
    `g.records.length` = 0 and renders '0 of 63 · 0 shown' (the bug). `hits` are _hit-shaped rows;
    `counts` is the true per-integration total (may exceed the shown rows → '50 of 63')."""
    by = {}
    for h in (hits or []):
        by.setdefault(h.get("integration"), []).append(h)
    out = [{"integration": ig, "count": c, "records": by.get(ig, [])}
           for ig, c in sorted(counts.items(), key=lambda x: -x[1]) if c]
    for ig, recs in by.items():                       # defensive: rows for a tool not in counts
        if ig not in counts:
            out.append({"integration": ig, "count": len(recs), "records": recs})
    return out


def _type_breakdown(records, name_key="name", top=8):
    """Plain-text event-TYPE breakdown — 'Purchase (33), Add to Cart (30)' — so the answer states
    the NUMBER and WHAT the events are (the user's ask) instead of a raw record dump. Counts by
    event name/label; collapses a long tail to '+N more'. Returns (text, Counter)."""
    from collections import Counter
    c = Counter(str(r.get(name_key) or r.get("label") or r.get("outcome") or "event").strip()
                for r in (records or []))
    parts = [f"{k} ({n})" for k, n in c.most_common(top)]
    extra = len(c) - top
    txt = ", ".join(parts) + (f", +{extra} more" if extra > 0 else "")
    return txt, c


def _hit(r):
    return {"id": r["id"], "label": r["label"], "score": r.get("score"),
            "integration": r["integration"], "stream": r.get("stream"),
            "external_id": r.get("external_id"), "timestamp": r.get("timestamp")}


def _template_answer(records, total, counts):
    if not records:
        return "No matching records found. Try a different tool, keyword, or filter."
    by = ", ".join(f"{v} {k}" for k, v in sorted(counts.items(), key=lambda x: -x[1]))
    head = f"Found {total} matching record(s)" + (f" across {by}." if by else ".")

    def _row(r):
        meta = (f"- [{r['integration']}]"
                + (f" ({r['external_id']})" if r.get("external_id") else "")
                + (f" · {r['timestamp'][:10]}" if r.get("timestamp") else ""))
        body = ((r.get("text") or "").strip() or (r.get("label") or "")).strip()
        return f"{meta}\n    {body[:config.LOOKUP_TEXT_PREVIEW]}" if body else meta
    rows = "\n".join(_row(r) for r in records[:15])
    return head + ("\n\n" + rows if rows else "")


def _summarize(query, records, total, counts, context):
    if not records:
        return "No records matched your request. Try a different tool, keyword, or filter."
    if not config.LOOKUP_SUMMARIZE:
        return _template_answer(records, total, counts)
    def _rec_line(r):
        head = (f"- [{r['integration']}/{r.get('stream', '')}]"
                + (f" ({r['external_id']})" if r.get("external_id") else "")
                + (f" · {r['timestamp'][:10]}" if r.get("timestamp") else ""))
        # feed the FULL record content (normalized_text, up to LOOKUP_TEXT_PREVIEW) — NOT just the
        # short title — so the model can reproduce real detail instead of an ~80-char stub.
        body = ((r.get("text") or "").strip() or (r.get("label") or "")).strip()
        title = (r.get("label") or "").strip()
        if title and body and not body.lower().startswith(title.lower()[:30]):
            body = f"{title} — {body}"
        return f"{head}\n    {body[:config.LOOKUP_TEXT_PREVIEW]}" if body else head
    lines = "\n".join(_rec_line(r) for r in records[:30])
    by = ", ".join(f"{k}:{v}" for k, v in sorted(counts.items(), key=lambda x: -x[1]))
    shown = len(records[:30])
    multi = len(counts) > 1
    ctx = (f"RECENT CONVERSATION (stay consistent with any numbers already established):\n"
           f"{context}\n\n") if context else ""
    return llm.complete_safe(
        f"{ctx}You are answering a data-retrieval request over the company's integrations.\n\n"
        f"AUTHORITATIVE COUNTS (computed by the database — the ONLY correct numbers to cite):\n"
        f"  - Total matching records: {total}\n"
        f"  - By tool: {by}\n\n"
        f"The records below are a SAMPLE (top few per tool) — NOT the full set: {total} match in "
        f"all, only {shown} are shown.\n\n"
        f"RULES:\n"
        f"- For ANY count, subtotal, or grand total, cite the AUTHORITATIVE COUNTS above VERBATIM. "
        f"NEVER count or sum the sample rows below (that undercounts to {shown}).\n"
        f"- List EACH sample record as its own bullet. Reproduce its content FAITHFULLY and IN FULL "
        f"from the record text below — do NOT shorten it to a stub, do NOT cut it off with '…', do "
        f"NOT paraphrase away the detail. Keep the integration, id, and date on each bullet.\n"
        f"- Use only real values from the data; never invent records, details, or numbers.\n\n"
        f"Request: {query}\n\nSAMPLE records (each record's FULL text is given — reproduce it):\n{lines}\n\n"
        + (f"Answer (lead with the per-tool counts ({by}) and the {total} grand total, then list each "
           f"example record per tool with its full text):" if multi
           else f"Answer (state the {total} total, then list each example record with its full text):"),
        model=config.SYNTH_MODEL, max_tokens=1100,
        default=_template_answer(records, total, counts))
