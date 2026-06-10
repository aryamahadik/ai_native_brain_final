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

# logical fields each integration actually has (from the curated catalog) — used to add a
# deterministic field_filter ONLY for a field the NAMED tool supports (no false filters).
_HAS_FIELD = {integ: set(paths.keys()) for integ, paths in config.LOOKUP_FIELD_PATHS.items()}
_LATEST_RE = re.compile(r"\b(latest|recent|recently|newest|last|today|yesterday|current(?:ly)?|"
                        r"this (?:week|month|quarter|year)|past)\b", re.I)
_OLDEST_RE = re.compile(r"\b(oldest|earliest|initial|original|first ever)\b", re.I)
_TOPN_RE = re.compile(r"\b(?:top|first|last|latest|recent|newest)\s+(\d{1,3})\b", re.I)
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
    "You are a precise DATA-SEARCH agent over a company's 18 connected tools: jira, linear, "
    "github, gitlab, zendesk, intercom, slack, teams, notion, confluence, figma, gdrive, "
    "stripe, amplitude, mixpanel, posthog, datadog, sentry. You fetch the records the user "
    "asks for by calling search tools with the RIGHT combination of filters. Think, then emit "
    "ONE action as JSON.\n\n"
    "ACTIONS — emit {\"thought\":\"...\",\"tool\":\"<name>\",\"args\":{...}} or, when you have "
    "the records, {\"thought\":\"...\",\"finish\":true}:\n"
    "  • count_events {\"filters\":{\"integrations\":[..],\"streams\":[..],\"pairs\":{key:value},\"time_from\":\"...\",\"time_to\":\"...\"}} -> EXACT DB count + receipt.\n"
    "  • classify_events {\"filters\":{...},\"intent\":\"success|failure|both\"} -> for 'successful/failed' questions: DISCOVERS which event types mean that outcome (Purchase=success, Checkout Failed=failure) and counts them. USE THIS for outcome words — never text-search 'successful'.\n"
    "  • breakdown_events {\"filters\":{...},\"by\":\"event_name|version|platform|<key>\"} -> grouped counts.\n"
    "  • sample_events {\"filters\":{...},\"n\":5} -> a few full records (learn the real keys/values first).\n"
    "  • timeline_density {\"filters\":{...},\"bucket\":\"day|week\"} -> counts per time bucket.\n"
    "  • field_index {\"integration\":\"mixpanel\"} -> which keys hold event names/versions/outcomes per stream.\n"
    "FRAME RULE: if the context contains [EVIDENCE FRAME]{...} and the user references the prior "
    "investigation ('of those', 'from the investigation', 'how many of them'), COMPOSE filters as "
    "frame ∩ question: seed integrations/time window from the frame, add the question's own "
    "constraints as pairs (discover exact key/value via field_index or sample_events first when "
    "unsure). For counting questions ALWAYS prefer count_events/breakdown_events over listing. "
    "NUMBER RULE: report ONLY tool-returned counts, verbatim — never count rows yourself.\n"
    "1. search_records — search ONE or a few named tools. args:\n"
    "   • integrations: [slug,...] the tool(s) the user named (omit = all)\n"
    "   • keywords: [term,...] literal words that MUST appear in the record text (lowercase, "
    "ANDed) — use for a concrete subject, e.g. ['dtf'] or ['login','fail']\n"
    "   • semantic_query: a topic phrase for meaning-based search when the subject is conceptual\n"
    "   • field_filters: {field: value} structured filters — status, priority, assignee, "
    "author, labels, severity, type (values matched loosely: status 'open' also matches a "
    "tool's 'In Progress'/'Todo')\n"
    "   • stream: a record type if named — issues, tickets, pull_requests, commits, charges, "
    "events, messages, pages, files…\n"
    "   • since / until: ISO date bounds for a time range\n"
    "   • sort: 'latest' when the user wants recent/newest/latest; else 'relevance'\n"
    "   • limit: how many (default 20; honor 'top 5')\n"
    "2. multi_integration_search — fan OUT across MANY tools and merge. Same args. Use when no "
    "single tool is named, or the user says 'across tools / everywhere / all kinds / any'.\n"
    "3. distinct_field_values — {integration, field}: list a field's REAL values. Use to find "
    "the exact status/priority/type value before filtering if a guess returns nothing.\n"
    "4. list_streams — {integration}: the streams + filterable fields of a tool.\n\n"
    "HOW TO SEARCH WELL:\n"
    "• Compose ALL constraints into ONE search — combine 2-5 filters at once (integration + "
    "keywords/semantic + one or more field_filters + since/until + sort). The REAL field names "
    "for any named tool are listed under the request — use those exact names. Examples:\n"
    "  - 'latest jira tickets on DTF printing' → search_records {\"integrations\":[\"jira\"],"
    "\"keywords\":[\"dtf\"],\"sort\":\"latest\"}\n"
    "  - 'open high-priority bugs in linear' → search_records {\"integrations\":[\"linear\"],"
    "\"semantic_query\":\"bug\",\"field_filters\":{\"status\":\"open\",\"priority\":\"high\"}}\n"
    "  - 'all latest issues/tickets about checkout across tools' → multi_integration_search "
    "{\"keywords\":[\"checkout\"],\"sort\":\"latest\"}\n"
    "  - 'failed stripe charges last week' → search_records {\"integrations\":[\"stripe\"],"
    "\"stream\":\"charges\",\"field_filters\":{\"status\":\"failed\"},\"sort\":\"latest\"}\n"
    "  - 'how many tickets are in jira' → search_records {\"integrations\":[\"jira\"]} — the "
    "result's TOTAL is the count; NEVER put 'how many' into semantic_query.\n"
    "  - 'how many open bugs across all tools' → multi_integration_search {\"semantic_query\":"
    "\"bug\",\"field_filters\":{\"status\":\"open\"}}.\n"
    "• ALWAYS set integrations to the tool the user named ('in jira', 'jira tickets', 'from "
    "stripe'). NEVER put the whole question into semantic_query — extract only the topical "
    "subject (e.g. 'dtf'), or omit it for a plain count/list.\n"
    "• Synonyms: tickets→zendesk/intercom/jira, PRs→github/gitlab, errors→sentry/datadog, "
    "docs→notion/confluence/gdrive, messages→slack/teams, payments/charges→stripe, "
    "analytics→amplitude/mixpanel/posthog, designs→figma.\n"
    "• If a search returns 0: REFINE — move keywords→semantic_query (a literal word may not "
    "match), drop the narrowest filter, or call distinct_field_values to find the real value, "
    "then search again. Usually ONE good search is enough.\n\n"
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
    for i, name in enumerate(_MONTHS, 1):              # "in May" / "since April" → that month
        if re.search(rf"\b(?:in|during|for)\s+{name}\b", q):
            yr = now.year if i <= now.month else now.year - 1
            start = datetime(yr, i, 1, tzinfo=timezone.utc)
            end = datetime(yr + i // 12, i % 12 + 1, 1, tzinfo=timezone.utc)
            return start.isoformat(), end.isoformat()
        if re.search(rf"\bsince\s+{name}\b", q):
            yr = now.year if i <= now.month else now.year - 1
            return datetime(yr, i, 1, tzinfo=timezone.utc).isoformat(), None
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
    limit = max(1, min(int(m.group(1)), config.LOOKUP_MAX_LIMIT)) if m else None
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
            "outcome_intent": outcome_intent}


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
                    "external_id": r.get("external_id"), "label": (r.get("label") or "")[:60],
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
                            json_mode=True, max_tokens=360, default=None)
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
    # scopes to classify: topic-member set (precise) OR one per named integration
    if member_ids:
        scopes = [(None, {"ids": member_ids})]
    else:
        scopes = [(ig, {"integrations": [ig]}) for ig in scope]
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

    buckets_all = {"success": [], "failure": [], "neutral": []}
    for label, flt in scopes:
        r = _et.classify_events(flt, intent=intent)
        for k in buckets_all:
            for x in r["buckets"].get(k, []):
                if events_only and x.get("dim") != "event_name":
                    continue
                if term_rx and not term_rx.search(str(x.get("value", ""))):
                    continue                         # query named a specific event type → keep only it
                buckets_all[k].append({**x, "integration": label})
    if intent == "both":
        succ = sum(x["count"] for x in buckets_all["success"])
        fail = sum(x["count"] for x in buckets_all["failure"])
        matched_vals = [x["value"] for x in buckets_all["success"] + buckets_all["failure"]]
        total = succ + fail
    else:
        matched = buckets_all[intent]
        matched_vals = [x["value"] for x in matched]
        total = sum(x["count"] for x in matched)
    if total == 0:
        em.stage("plan", "Understanding the outcome", "target", status="done",
                 cot=f"No event types in {', '.join(scope)} classify as {intent}.")
        return None                              # honest: let the generic search try instead
    # confirmation sample: real records whose value is one of the matched values
    matched_set = {str(v).lower() for v in matched_vals}
    hits = []
    sample_filters = [{"ids": member_ids}] if member_ids else [{"integrations": [ig]} for ig in scope]
    for flt in sample_filters:
        for rec in _et.sample(flt, n=160).get("rows", []):
            vals = {str(v).lower() for v in (rec.get("fields") or {}).values()}
            if vals & matched_set:
                hits.append({"id": rec["signal_id"], "integration": rec.get("integration"),
                             "stream": rec.get("stream"),
                             "label": next((str(v) for v in (rec.get("fields") or {}).values()
                                            if str(v).lower() in matched_set), intent),
                             "external_id": rec["signal_id"][:12], "timestamp": rec.get("ts")})
            if len(hits) >= config.LOOKUP_MAX_LIMIT:
                break
    # per-integration counts (from hits when topic-scoped; from buckets when integration-scoped)
    if member_ids:
        from collections import Counter as _C
        counts = dict(_C(h["integration"] for h in hits if h.get("integration")))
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
    if intent == "both":
        answer = (f"In {', '.join(scope)}, **{succ} successful** and **{fail} failed** events.\n\n"
                  f"Successful: {_names(buckets_all['success'])}.\nFailed: {_names(buckets_all['failure'])}.\n\n"
                  f"(Outcome was inferred by classifying the distinct event types — these tools don't "
                  f"label events 'successful'/'failed' directly.)")
    else:
        answer = (f"**{total} {intent} events** in {', '.join(scope)} "
                  f"({source}).\n\nClassified as {intent}: {_names(buckets_all[intent])}.\n"
                  f"(The data doesn't label events '{intent}' — I identified the event types that mean "
                  f"{intent} and counted those, rather than scanning every record.)")
    res = {"route": "lookup", "query": query, "answer": answer,
           "hits": [_hit(r) for r in hits] if hits else [],
           "groups": [{"integration": ig, "count": c} for ig, c in counts.items() if c],
           "integration_counts": {k: v for k, v in counts.items() if v}, "total": total,
           "subgraph": {"nodes": [kg.node_brief(r["id"]) for r in hits[:25] if r.get("id")], "edges": []},
           "evidence_chain": [], "timeline": [],
           "outcome": {"intent": intent, "scope": scope, "source": source,
                       "buckets": {k: [(x["value"], x["count"]) for x in v] for k, v in buckets_all.items()}}}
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
    hits = (best.get("records") or [])[:config.LOOKUP_MAX_LIMIT]
    total = best.get("total", len(hits))
    groups = best.get("groups")
    if not groups:                              # single search_records: group only spans the page,
        groups = _group(hits)                   # so its true size is `total` (142), not 20 returned
        if groups and len({g["integration"] for g in groups}) == 1:
            groups[0]["count"] = total
    counts = best.get("integration_counts") or {g["integration"]: g["count"] for g in groups}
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


def _hit(r):
    return {"id": r["id"], "label": r["label"], "score": r.get("score"),
            "integration": r["integration"], "stream": r.get("stream"),
            "external_id": r.get("external_id"), "timestamp": r.get("timestamp")}


def _template_answer(records, total, counts):
    if not records:
        return "No matching records found. Try a different tool, keyword, or filter."
    by = ", ".join(f"{v} {k}" for k, v in sorted(counts.items(), key=lambda x: -x[1]))
    head = f"Found {total} matching record(s)" + (f" across {by}." if by else ".")
    rows = "\n".join(f"- [{r['integration']}] {r['label']}"
                     + (f" ({r['external_id']})" if r.get("external_id") else "")
                     for r in records[:15])
    return head + ("\n\n" + rows if rows else "")


def _summarize(query, records, total, counts, context):
    if not records:
        return "No records matched your request. Try a different tool, keyword, or filter."
    if not config.LOOKUP_SUMMARIZE:
        return _template_answer(records, total, counts)
    lines = "\n".join(
        f"- [{r['integration']}/{r.get('stream', '')}] {r['label']}"
        + (f" ({r['external_id']})" if r.get("external_id") else "")
        + (f" · {r['timestamp'][:10]}" if r.get("timestamp") else "")
        for r in records[:30])
    by = ", ".join(f"{k}:{v}" for k, v in sorted(counts.items(), key=lambda x: -x[1]))
    ctx = (f"RECENT CONVERSATION (stay consistent with any numbers already established):\n"
           f"{context}\n\n") if context else ""
    return llm.complete_safe(
        f"{ctx}Summarize these records for the user's request. Be concise; group by tool; cite "
        f"integrations; state the count ({total} total — by tool: {by}). Use ONLY these records "
        f"— never invent records or numbers.\n\nRequest: {query}\n\nRecords:\n{lines}\n\nAnswer:",
        model=config.SYNTH_MODEL, max_tokens=500,
        default=_template_answer(records, total, counts))
