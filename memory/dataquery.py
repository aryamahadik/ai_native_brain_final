"""
memory.dataquery — DYNAMIC, grounded query engine over the scoped event records.

The rigid `datalookup.answer_over` only filters + counts. This module gives the data lookup the
freedom an LLM analyst has: it translates ANY natural-language question ("what's the latest
successful mixpanel event by time", "the 5 most recent failures", "earliest checkout error",
"which versions had failures", "how many distinct customers") into a STRUCTURED QUERY PLAN, then
a DETERMINISTIC engine runs that plan over the real records. The model decides the operations; the
engine computes the numbers/records — so the answer is 100% grounded (never confabulated) yet can
adapt to any query shape (filter · time-range · sort · latest/earliest · top-N · breakdown ·
distinct · time-span), composing with the conversation context the caller already resolved.

Same return shape as `datalookup.answer_over` (answer_text/block/count/recipe/scope_size) so it's a
drop-in for both the in-process cache path and the fresh subprocess path. The plan is CACHED on
(query, scope-vocab) so re-asking is byte-identical (no regression). LLM planner with a deterministic
heuristic fallback, so it never breaks even if the model is unavailable.
"""

import os
import re
import json
import hashlib
from pathlib import Path
from collections import Counter

CACHE_DIR = Path(os.path.expanduser("~/.cache/atmos_kg"))
MAX_LIST = int(os.environ.get("DATALOOKUP_MAX_LIST", "50"))
_NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
_PLAN_MODEL = os.environ.get("DATAQUERY_PLAN_MODEL", "openai/gpt-oss-120b")

_OUT_WORD = {"success": "successful", "failure": "failed", "neutral": "neutral"}
_VALID_OPS = {"count", "list", "latest", "earliest", "breakdown", "distinct", "time_span", "rate",
              "exists", "compare"}
# existence / presence ("does mixpanel have add-to-cart events?", "is there any X?", "do we have Y?")
_EXISTS_RX = re.compile(
    r"\bis there\b|\bare there\b|\bare any\b|\bdo we have\b|\bhave we\b|"
    r"\b(does|do|did)\b[^?]*\b(have|has|contain|include|track|capture|log)\b|"
    r"\b(if|whether)\b[^?]*\bhave\b|"               # "if mixpanel have add-to-cart events"
    r"\bhas\b[^?]*\b(events?|records?|any)\b|\bany\b[^?]*\b(events?|records?)\b|"
    r"\bhave\b[^?]*\b(events?|records?)\b\??\s*$", re.I)   # "...have add to cart events?"
_VALID_FIELDS = {"integration", "name", "outcome", "version", "actor", "stream", "time"}
# 'day'/'month' are DERIVED from time (for "busiest day", "which day had the most failures")
_GROUPABLE = {"integration", "name", "outcome", "version", "actor", "stream", "day", "month"}

# Ordering / temporal / superlative / aggregation intent → this query needs the dynamic engine, not
# the flat filter. (A plain count/breakdown stays on the cheaper deterministic path.)
_DYNAMIC_RX = re.compile(
    r"\b(latest|most recent|recent|newest|new(?:est)?|oldest|earliest|first|last|"
    r"by time|over time|chronolog\w*|sort\w*|order(?:ed)?\s+by|"
    r"top\s+\d+|first\s+\d+|last\s+\d+|\d+\s+most|most\s+\w+|least\s+\w+|"
    r"highest|lowest|biggest|largest|smallest|max(?:imum)?|min(?:imum)?|"
    r"distinct|unique|how many (?:distinct|unique|different)|"
    r"which\s+(?:version|customer|actor|user|day|date|time|account)s?\b|"
    r"per\s+(?:actor|customer|user|day|version|integration)|"
    r"rate|percent\w*|proportion|ratio|\bshare\b|busiest|"
    r"\b(?:more|fewer|less)\s+(?:\w+\s+){0,2}(?:failures?|errors?|events?|success\w*|purchases?|"
    r"records?|incidents?|issues?|tickets?|charges?)\b|\b(?:more|fewer|less)\s+than\b|"
    r"compare|comparison|versus|\bvs\.?\b|"
    # time references: relative windows, month names, years, quarters
    r"last\s+(?:week|month|quarter|year|\d+\s*(?:days?|weeks?|months?))|past\s+\d+|"
    r"this\s+(?:week|month|quarter|year)|\bin\s+\d{4}\b|\bq[1-4]\b|\bon\s+\d{4}-\d\d|"
    r"\b(january|february|march|april|may|june|july|august|september|october|november|december)\b|"
    # distinct PEOPLE ("how many people / users / customers")
    r"\b(?:how many|number of|count of)\s+(?:distinct\s+|unique\s+)?(?:people|users?|customers?|"
    r"accounts?|persons?|visitors?|actors?)\b|"
    r"date range|time span|time range|when (?:was|did|were|is)|what time|timeline|trend)\b", re.I)


def needs_dynamic(query):
    """Does this question need ordering/time/selection/aggregation/existence (vs a flat count)?"""
    return bool(_DYNAMIC_RX.search(query or "") or _EXISTS_RX.search(query or ""))


def _norm(q):
    return re.sub(r"\s+", " ", (q or "").strip().lower())


def _vocab(recs):
    """The distinct field values present in the scope — the planner grounds filters to these."""
    def vals(f, cap=40):
        c = Counter(r.get(f) for r in recs if r.get(f))
        return [k for k, _ in c.most_common(cap)]
    return {
        "integration": vals("integration"),
        "name": vals("name"),
        "outcome": vals("outcome"),
        "version": vals("version"),
    }


# ── PLAN: LLM translates the question → structured plan (cached; heuristic fallback) ───────────
def _plan_llm(query, recs, vocab):
    key = os.environ.get("NVIDIA_API_KEY", "")
    if not key:
        return None
    try:
        import httpx
    except Exception:
        return None
    sample = next((r for r in recs if r.get("time")), recs[0]) if recs else {}
    sys = (
        "You translate a question about event records into a JSON QUERY PLAN that a deterministic "
        "engine runs. Think like a data analyst picking operations. Output ONLY one JSON object.\n\n"
        "Each record has: integration, name (event type), outcome (success|failure|neutral), "
        "version, actor, time (ISO timestamp 'YYYY-MM-DDTHH:MM:SS'), stream.\n\n"
        "Plan schema (include only the keys you need):\n"
        "{\n"
        '  "filters": {"integration":[...],"name":[...],"outcome":[...],"version":[...],"actor":[...]},\n'
        '  "time": {"after":"YYYY-MM-DD"|null,"before":"YYYY-MM-DD"|null,"last":"14d"|"7d"|"1m"|null},\n'
        '  "operation": "count"|"list"|"latest"|"earliest"|"breakdown"|"distinct"|"time_span"|"rate"|"exists",\n'
        '  "group_by": "name"|"outcome"|"integration"|"version"|"actor"|null,\n'
        '  "sort_by": "time"|"name"|"outcome"|null,\n'
        '  "order": "desc"|"asc",\n'
        '  "limit": <int>|null,\n'
        '  "field": "actor"|"version"|"name"|"integration"|"time"\n'
        "}\n\n"
        "Rules:\n"
        "- 'how many PEOPLE / users / customers / accounts' → operation 'distinct', field 'actor' "
        "(count of DISTINCT actors, not events).\n"
        "- a MONTH or date ('in April', 'April month', 'last month', 'on 2026-04-15', 'in 2026') → set "
        "time.after / time.before. INFER THE YEAR from the data window given below (e.g. 'April' with "
        "2026 data → after '2026-04-01', before '2026-04-30').\n"
        "- OUTCOME PRECEDENCE (CRITICAL): if the user states an explicit outcome — 'successful', "
        "'failed', 'passed', 'errored', 'unsuccessful' — that is filters.outcome and it ALWAYS WINS. Do "
        "NOT also set a name filter that contradicts it. 'successful checkout events' = "
        "filters.outcome=success over the checkout funnel (whose SUCCESS events are Purchase, Add to "
        "Cart) — DO NOT set name=Checkout Failed (that's a failure-only event → 0). 'failed checkout "
        "events' = outcome=failure. Only set a name filter when the user names a SPECIFIC event.\n"
        "- 'checkout' / 'checkout drop' / 'checkout funnel' / 'the checkouts' ALONE = the checkout "
        "FUNNEL (the records are already funnel-scoped) — set NO name filter, just the outcome. Map a "
        "behavioral phrase using the EVENT→OUTCOME map below: 'abandoned cart' / 'cart abandonment' / "
        "'dropped off at checkout' (a FAILURE term, no explicit success) → outcome=failure (the funnel's "
        "failure side: Checkout Failed/Error/checkout_failed). 'bought' / 'converted' / 'purchased' = "
        "Purchase / charge events. 'signed up' = Sign Up. 'added to cart' = Add to Cart.\n"
        "- COMPARISON of two DIFFERENT groups ('how many signed up vs how many bought', 'X versus Y', "
        "'signups compared to purchases', 'did add-to-carts go up before vs after the deploy') → "
        "operation 'compare' with sides=[{\"label\":\"...\",\"filters\":{...},\"metric\":\"count\"|"
        "\"distinct_people\",\"time\":{\"after\":..,\"before\":..}}, ...]. EACH side has its OWN "
        "filters (e.g. side1 name=Sign Up, side2 name=Purchase). 'Before vs after the v2.2.1V "
        "release/deploy' → compare by VERSION: side1 filters.version=[the older version, e.g. v2.2.0] "
        "label 'before', side2 filters.version=[v2.2.1V] label 'after' (same event filter on both, "
        "e.g. name=Add to Cart). A time before/after split → put time.after/before on each side.\n"
        "- existence 'does X have Y / is there any Y / do we have Y' → operation 'exists' (filter to "
        "X and Y; the engine answers Yes with the count, or No).\n"
        "- count: 'how many/total/number of'. breakdown: '... by type/outcome/version/...' (set group_by).\n"
        "- 'what/which is the latest|most recent|newest' (asks for ONE) → operation 'latest', limit 1. "
        "'the N latest/most recent' → operation 'latest', limit N. 'last by time' → 'latest'.\n"
        "- 'what/which is the earliest|oldest|first' → operation 'earliest', limit 1.\n"
        "- show/list/top-N/which ones (asks to enumerate several) → operation 'list' (sort_by time desc "
        "unless asked); set limit to the N asked.\n"
        "- distinct/unique/how-many-distinct/which versions|customers → 'distinct' (set field).\n"
        "- date range / time span / from-when-to-when → 'time_span'.\n"
        "- 'which X has the most/least Y', 'busiest day', 'top customer/version', 'which event type "
        "fails most' → operation 'breakdown', group_by = X (use 'day' or 'month' for time buckets; "
        "'actor' for customer/user), limit 1 for a single winner. 'did stripe or mixpanel have more "
        "failures' → breakdown group_by 'integration' (+ outcome filter).\n"
        "- group_by may be: name, outcome, integration, version, actor, day, month.\n"
        "- 'failure rate / success rate / what percent/percentage/proportion of X are Y' → operation "
        "'rate' with filters set to the SUBSET condition (e.g. outcome=failure) — the engine divides "
        "by the same set without that one condition.\n"
        "- relative time 'last week/2 weeks/30 days/last month' → time.last '7d'/'14d'/'30d'/'1m' "
        "(anchored to the most recent event; do NOT invent absolute dates).\n"
        "- 'the latest/newest/current version' (not a literal version) → filters.version ['@latest']; "
        "'the earliest/oldest version' → ['@earliest'] (the engine resolves it).\n"
        "- successful/failed/neutral → filters.outcome. a tool (stripe/mixpanel/...) → filters.integration.\n"
        "- Map the user's words to the REAL values in scope below (e.g. 'purchases'→'Purchase'). "
        "If a value isn't present, still include it — the engine returns 0 honestly.\n"
        "- Omit a filter key to not filter on it.")
    times = sorted(r["time"] for r in recs if r.get("time"))
    span = f"{times[0][:10]} to {times[-1][:10]}" if times else "unknown"
    name_out = {}   # event name → dominant outcome (so the planner can map behavioral phrases)
    for n in vocab["name"]:
        oc = Counter(r.get("outcome") for r in recs if r.get("name") == n)
        if oc:
            name_out[n] = oc.most_common(1)[0][0]
    user = (f"Scope vocab — integrations: {vocab['integration']}\n"
            f"event names: {vocab['name']}\noutcomes: {vocab['outcome']}\n"
            f"versions: {vocab['version']}\nData time window: {span}\n"
            f"EVENT→OUTCOME: {json.dumps(name_out)}\n\n"
            f"Sample record: {json.dumps(sample, default=str)}\n\n"
            f"Question: {query}\n\nJSON plan:")
    body = {"model": _PLAN_MODEL, "temperature": 0, "top_p": 1.0, "max_tokens": 700,
            "stream": False, "reasoning_effort": "low",
            "messages": [{"role": "system", "content": sys}, {"role": "user", "content": user}]}
    try:
        with httpx.Client(timeout=httpx.Timeout(connect=10.0, read=45.0, write=10.0, pool=10.0)) as c:
            r = c.post(_NVIDIA_URL, headers={"Authorization": f"Bearer {key}",
                                             "Content-Type": "application/json"}, json=body)
        if r.status_code != 200:
            return None
        content = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    except Exception:
        return None
    m = re.search(r"\{.*\}", content, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


def _plan_heuristic(query, recs, vocab):
    """Deterministic fallback plan (no LLM) — covers the common dynamic shapes from keywords."""
    from memory import datalookup as DL
    ql = (query or "").lower()
    present = set(vocab["integration"])
    f_int, _ = DL._named_integrations(query, present)
    f_out = DL._outcome_intent(query)
    f_names = DL._named_event_names(query, set(vocab["name"]))
    f_vers = DL._named_versions(query, set(vocab["version"]))
    filters = {}
    if f_int:
        filters["integration"] = f_int
    if f_out:
        filters["outcome"] = [f_out]
    if f_names:
        filters["name"] = list(f_names)
    if f_vers:
        filters["version"] = list(f_vers)
    # EXISTENCE about a SPECIFIC event type that isn't in scope → filter to it so the answer is an
    # honest "No" (0), not "Yes, <all events>". (Known types already matched above via f_names.)
    if not f_names and _EXISTS_RX.search(ql):
        m = re.search(r"\b(?:have|there|any|contain|include|track|capture|log)\s+(?:any\s+)?"
                      r"([a-z][a-z0-9 /\-]{2,}?)\s+(?:events?|records?)\b", ql)
        if m:
            cand = m.group(1).strip()
            vocab_lc = [str(n).lower() for n in vocab.get("name", [])]
            if cand not in ("some", "more", "the", "new", "such", "these", "those") \
                    and not any(cand in n or n in cand for n in vocab_lc):
                filters["name"] = [cand]   # absent type → matches no record → 0 → honest "No"
    # behavioral phrase → the GROUNDED events that represent it (outcome-aware)
    if not f_names:
        name_out = {}   # event name → its dominant outcome
        for n in vocab.get("name", []):
            oc = Counter(r.get("outcome") for r in recs if r.get("name") == n)
            name_out[n] = oc.most_common(1)[0][0] if oc else None
        nl = {n: str(n).lower() for n in name_out}
        # an explicit outcome WINS — never force a failure-name map when the user asked for success
        if re.search(r"\babandon\w*\b", ql) and f_out != "success":
            # cart abandonment = people who did NOT complete checkout → the checkout-FAILURE events
            fn = [n for n in name_out if name_out[n] == "failure"
                  and re.search(r"checkout|cart|promo", nl[n])]
            if not fn:
                fn = [n for n in name_out if name_out[n] == "failure"]
            if fn:
                filters["name"] = fn
        elif re.search(r"\b(bought|buy|purchas\w*|converted?|conversion)\b", ql):
            pn = [n for n in name_out if re.search(r"purchase|charge", nl[n])]
            if pn:
                filters["name"] = pn
        elif re.search(r"\bcart\b", ql):   # "cart" alone (added to cart)
            cn = [n for n in name_out if "cart" in nl[n]]
            if cn:
                filters["name"] = cn
        elif re.search(r"\b(signed?[ -]?up|registrations?|new users?)\b", ql):
            sn = [n for n in name_out if "sign" in nl[n]]
            if sn:
                filters["name"] = sn
    # a MONTH name → a time window (the year is inferred from the data's own timestamps)
    _MONTHS = {"january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
               "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12}
    _LASTDAY = {1: 31, 2: 28, 3: 31, 4: 30, 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31}
    time_filter = None
    _mon = re.search(r"\b(" + "|".join(_MONTHS) + r")\b", ql)
    if _mon:
        mn = _MONTHS[_mon.group(1)]
        yrs = sorted({r["time"][:4] for r in recs if r.get("time")})
        yr = yrs[-1] if yrs else "2026"
        time_filter = {"after": f"{yr}-{mn:02d}-01", "before": f"{yr}-{mn:02d}-{_LASTDAY[mn]:02d}"}
    # "how many PEOPLE / users / customers" → distinct actors
    people = bool(re.search(r"\b(?:how many|number of|count of)\s+(?:distinct\s+|unique\s+)?"
                            r"(?:people|users?|customers?|accounts?|persons?|visitors?|actors?)\b", ql))
    # how many N asked (top 5 / latest 3 / 5 most recent)
    mnum = re.search(r"\b(?:top|latest|last|first|recent|newest|oldest)\s+(\d+)\b", ql) or \
        re.search(r"\b(\d+)\s+(?:most recent|latest|newest|oldest|earliest)\b", ql)
    limit = int(mnum.group(1)) if mnum else None
    if people:
        op = "distinct"
    elif _EXISTS_RX.search(ql):
        op = "exists"
    elif re.search(r"\b(rate|percent\w*|proportion|ratio|\bshare\b)\b", ql):
        op = "rate"
    elif re.search(r"\b(latest|most recent|newest|recent|last)\b", ql) and "first" not in ql:
        op = "latest"
    elif re.search(r"\b(earliest|oldest|first)\b", ql):
        op = "earliest"
    elif re.search(r"\b(distinct|unique|how many (?:distinct|unique|different))\b", ql):
        op = "distinct"
    elif re.search(r"\b(date range|time span|time range|from when|timeline)\b", ql):
        op = "time_span"
    elif re.search(r"\bbusiest\b|\bwhich (day|date)\b|\b(most|least|highest|top) \w*\s*(per |by )?(day|date)\b", ql):
        op = "breakdown"; limit = 1
    elif re.search(r"\bwhich (\w+ )?(customer|version|user|actor|event type|integration|tool)\b.*\b(most|least|highest|top|biggest)\b"
                   r"|\bwho (made|had|did) the most\b|\b(most|biggest) (failures|errors|purchases|events)\b", ql):
        op = "breakdown"; limit = limit or 1
    elif re.search(r"\b(break ?down|broken down|by (type|outcome|version|integration|status|event|day|customer|actor))\b", ql):
        op = "breakdown"
    elif re.search(r"\b(list|show|which ones|top \d+)\b", ql):
        op = "list"
    else:
        op = "count"
    group_by = None
    if op == "breakdown":
        if re.search(r"\bday|date|busiest\b", ql):
            group_by = "day"
        elif re.search(r"\b(customer|user|actor)\b", ql):
            group_by = "actor"
        elif re.search(r"\boutcome|status|success|fail\b", ql):
            group_by = "outcome"
        elif re.search(r"\bversion", ql):
            group_by = "version"
        elif re.search(r"\bintegration|tool|source", ql):
            group_by = "integration"
        else:
            group_by = "name"
    field = None
    if op == "distinct":
        if people or re.search(r"\b(customer|actor|user|account|people|person|visitor)", ql):
            field = "actor"
        elif re.search(r"\bversion", ql):
            field = "version"
        elif re.search(r"\bintegration|tool|source", ql):
            field = "integration"
        else:
            field = "name"
    plan_out = {"filters": filters, "operation": op, "limit": limit, "field": field,
                "group_by": group_by, "sort_by": "time", "order": "desc"}
    if time_filter:
        plan_out["time"] = time_filter
    return plan_out


def plan(query, recs):
    """Get a validated plan (cached on query+scope-vocab). LLM first, heuristic fallback."""
    vocab = _vocab(recs)
    sig = hashlib.sha1((_norm(query) + "|" + json.dumps(vocab, sort_keys=True, default=str)
                        ).encode("utf-8")).hexdigest()[:16]
    cpath = CACHE_DIR / f"dqplan_{sig}.json"
    if cpath.exists():
        try:
            return _validate(json.loads(cpath.read_text(encoding="utf-8")), recs)
        except Exception:
            pass
    p = _plan_llm(query, recs, vocab)
    if not _validate(p, recs):
        p = _plan_heuristic(query, recs, vocab)
    p = _validate(p, recs)
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cpath.write_text(json.dumps(p, default=str), encoding="utf-8")
    except Exception:
        pass
    return p


def _validate(p, recs):
    """Coerce a raw plan to the sanctioned shape (whitelist ops/fields) or return None if unusable."""
    if not isinstance(p, dict):
        return None
    op = p.get("operation")
    if op not in _VALID_OPS:
        op = "count"
    out = {"operation": op}
    f = p.get("filters") or {}
    filt = {}
    if isinstance(f, dict):
        for k in ("integration", "name", "outcome", "version", "actor", "stream"):
            v = f.get(k)
            if v in (None, "", []):
                continue
            filt[k] = v if isinstance(v, list) else [v]
    out["filters"] = filt
    t = p.get("time") or {}
    if isinstance(t, dict) and (t.get("after") or t.get("before") or t.get("last")):
        out["time"] = {"after": t.get("after") or None, "before": t.get("before") or None,
                       "last": t.get("last") or None}
    gb = p.get("group_by")
    out["group_by"] = gb if gb in _GROUPABLE else None
    sb = p.get("sort_by")
    out["sort_by"] = sb if sb in _VALID_FIELDS else "time"
    out["order"] = "asc" if p.get("order") == "asc" else "desc"
    lim = p.get("limit")
    out["limit"] = lim if isinstance(lim, int) and lim > 0 else None
    fld = p.get("field")
    out["field"] = fld if fld in _VALID_FIELDS else None
    # compare: two+ sides, each its own filters + metric (count|distinct_people)
    sides = p.get("sides")
    if isinstance(sides, list) and sides:
        clean = []
        for s in sides:
            if not isinstance(s, dict):
                continue
            sf = {}
            for k in ("integration", "name", "outcome", "version", "actor", "stream"):
                v = (s.get("filters") or {}).get(k)
                if v not in (None, "", []):
                    sf[k] = v if isinstance(v, list) else [v]
            metric = "distinct_people" if str(s.get("metric", "")).lower() in (
                "distinct_people", "distinct_actor", "people", "distinct") else "count"
            st = s.get("time") or {}
            side_time = {"after": st.get("after") or None, "before": st.get("before") or None} \
                if isinstance(st, dict) and (st.get("after") or st.get("before")) else None
            clean.append({"label": str(s.get("label") or "")[:60], "filters": sf,
                          "metric": metric, "time": side_time})
        if clean:
            out["sides"] = clean
    return out


# ── EXECUTE: deterministic engine over the records ────────────────────────────────────────────
def _date_prefix(s):
    return str(s)[:10] if s else None


def _match(r, plan):
    for k, vals in (plan.get("filters") or {}).items():
        if r.get(k) not in vals:
            return False
    t = plan.get("time")
    if t:
        rt = r.get("time")
        if not rt:
            return False
        if t.get("after") and _date_prefix(rt) < _date_prefix(t["after"]):
            return False
        if t.get("before") and _date_prefix(rt) > _date_prefix(t["before"]):
            return False
    return True


def _resolve_dynamic_filters(plan, recs):
    """Resolve query-relative values the LLM can't compute: a relative time window ('last 2 weeks'
    → time.last '14d') anchored to the scope's MOST RECENT event, and a '@latest'/'@earliest'
    version sentinel → the version on the newest/oldest record."""
    import datetime
    t = plan.get("time") or {}
    last = t.get("last")
    if last:
        m = re.match(r"(\d+)\s*([dwmy])", str(last).lower())
        if m:
            days = int(m.group(1)) * {"d": 1, "w": 7, "m": 30, "y": 365}[m.group(2)]
            mx = max((r["time"] for r in recs if r.get("time")), default=None)
            if mx:
                try:
                    after = (datetime.date.fromisoformat(mx[:10]) -
                             datetime.timedelta(days=days)).isoformat()
                    t = {"after": after, "before": t.get("before")}
                    plan["time"] = t
                except Exception:
                    pass
    # RESOLVE a NAME vs OUTCOME contradiction. If the user explicitly asked outcome=X (e.g. SUCCESSFUL)
    # but the name filter is for events that are NEVER X (e.g. name=Checkout Failed, always failure),
    # the EXPLICIT OUTCOME is the real intent ("successful checkout events" = the success side of the
    # checkout funnel, NOT successful-Checkout-Failed=0). Drop the contradicting name → keep the outcome
    # over the (already funnel-scoped) records.
    f = plan.get("filters") or {}
    if f.get("name") and f.get("outcome"):
        want = {str(x) for x in f["outcome"]}
        name_outs = {r.get("outcome") for r in recs if r.get("name") in f["name"]}
        if name_outs and not (name_outs & want):
            # mutate in place so render() (which reads the same plan object) reflects the cleaned filter
            plan["filters"] = {k: v for k, v in f.items() if k != "name"}
    vfilt = (plan.get("filters") or {}).get("version")
    if vfilt and any(str(v).lower() in ("@latest", "@newest", "@current", "@earliest", "@oldest")
                     for v in vfilt):
        newest = "@latest" in [str(v).lower() for v in vfilt] or "@newest" in [str(v).lower() for v in vfilt] \
            or "@current" in [str(v).lower() for v in vfilt]
        timed = [r for r in recs if r.get("time") and r.get("version")]
        if timed:
            pick = (max if newest else min)(timed, key=lambda r: r["time"])
            plan["filters"]["version"] = [pick["version"]]
    return plan


def _elsewhere(plan, recs, people):
    """When a TIME-filtered count is 0, compute the same filter WITHOUT the time window → so the answer
    can say 'none in April; N overall, concentrated in <months>' instead of a bare 0."""
    if not plan.get("time"):
        return None
    p2 = {k: v for k, v in plan.items() if k != "time"}
    sel2 = [r for r in recs if _match(r, p2)]
    if not sel2:
        return None
    n = len({r.get("actor") for r in sel2 if r.get("actor")}) if people else len(sel2)
    months = sorted({(r["time"] or "")[:7] for r in sel2 if r.get("time")})
    return {"n": n, "span": (f"{months[0]} to {months[-1]}" if len(months) > 1 else (months[0] if months else None))}


def execute(plan, recs):
    plan = _resolve_dynamic_filters(plan, recs)
    sel = [r for r in recs if _match(r, plan)]
    op = plan["operation"]
    if op == "compare" and plan.get("sides"):
        out = []
        for s in plan["sides"]:
            sp = {"filters": s.get("filters") or {}, "time": s.get("time") or plan.get("time")}
            ssel = [r for r in recs if _match(r, sp)]
            if s.get("metric") == "distinct_people":
                val, unit = len({r.get("actor") for r in ssel if r.get("actor")}), "people"
            else:
                val, unit = len(ssel), "events"
            out.append({"label": s.get("label") or "?", "value": val, "unit": unit})
        return {"op": "compare", "sides": out}
    if op == "rate":
        filt = plan.get("filters") or {}
        rate_dim = "outcome" if "outcome" in filt else ("name" if "name" in filt else None)
        base = {k: v for k, v in filt.items() if k != rate_dim}
        base_plan = {"filters": base, "time": plan.get("time")}
        denom = [r for r in recs if _match(r, base_plan)]
        return {"op": "rate", "numer": len(sel), "denom": len(denom),
                "pct": (100.0 * len(sel) / len(denom)) if denom else 0.0, "rate_dim": rate_dim}
    if op == "breakdown":
        gb = plan.get("group_by") or "name"
        keyfn = (lambda r: (r.get("time") or "")[:10]) if gb == "day" else \
                (lambda r: (r.get("time") or "")[:7]) if gb == "month" else \
                (lambda r: r.get(gb))
        counts = Counter(keyfn(r) for r in sel if keyfn(r))
        lim = plan.get("limit")
        return {"op": "breakdown", "total": len(sel), "group_by": gb, "n_groups": len(counts),
                "limit": lim, "groups": counts.most_common(lim) if lim else counts.most_common()}
    if op in ("latest", "earliest"):
        timed = [r for r in sel if r.get("time")]
        timed.sort(key=lambda r: r["time"], reverse=(op == "latest"))
        n = plan.get("limit") or 1
        return {"op": op, "total": len(sel), "records": timed[:n],
                "missing_time": len(sel) - len(timed)}
    if op == "list":
        sb = plan.get("sort_by") or "time"
        s2 = sorted(sel, key=lambda r: (r.get(sb) is None, r.get(sb) or ""),
                    reverse=(plan.get("order") != "asc"))
        n = plan.get("limit") or MAX_LIST
        return {"op": "list", "total": len(sel), "records": s2[:n]}
    if op == "distinct":
        fld = plan.get("field") or "name"
        c = Counter(r.get(fld) for r in sel if r.get(fld) is not None)
        return {"op": "distinct", "field": fld, "total": len(sel), "n_distinct": len(c),
                "values": c.most_common(MAX_LIST),
                "elsewhere": _elsewhere(plan, recs, fld == "actor") if not c else None}
    if op == "time_span":
        times = sorted(r["time"] for r in sel if r.get("time"))
        return {"op": "time_span", "total": len(sel),
                "min": times[0] if times else None, "max": times[-1] if times else None}
    if op == "exists":
        bn = Counter(r.get("name") for r in sel if r.get("name")).most_common(6)
        return {"op": "exists", "total": len(sel), "present": len(sel) > 0, "by_name": bn,
                "elsewhere": _elsewhere(plan, recs, False) if not sel else None}
    # count (default)
    return {"op": "count", "total": len(sel),
            "elsewhere": _elsewhere(plan, recs, False) if not sel else None}


# ── RENDER: grounded natural answer from the engine output ─────────────────────────────────────
def _fmt_time(t):
    if not t:
        return "unknown time"
    s = str(t).replace("T", " ")
    return s[:16]   # YYYY-MM-DD HH:MM


def _recipe(plan):
    bits = []
    for k, vals in (plan.get("filters") or {}).items():
        bits.append(f"{k}=" + "/".join(str(v) for v in vals))
    t = plan.get("time")
    if t:
        if t.get("after"):
            bits.append(f"after {t['after']}")
        if t.get("before"):
            bits.append(f"before {t['before']}")
    return ", ".join(bits) if bits else "all events (no filter)"


def _time_phrase(plan):
    t = plan.get("time") or {}
    a, b = t.get("after"), t.get("before")
    if a and b:
        return f" between {a} and {b}"
    if a:
        return f" after {a}"
    if b:
        return f" before {b}"
    return ""


def _elsewhere_note(result):
    e = result.get("elsewhere")
    if not e or not e.get("n"):
        return ""
    where = f", in {e['span']}" if e.get("span") else ""
    return f" (None in this window — but there are **{e['n']}** overall{where}.)"


def _subject(plan):
    f = plan.get("filters") or {}
    out = f.get("outcome")
    name = f.get("name")
    ig = f.get("integration")
    qual = (_OUT_WORD.get(out[0], out[0]) + " ") if out and len(out) == 1 else ""
    subj = ("/".join(str(n) for n in name) + " events") if name else "events"
    src = (" from " + "/".join(str(i) for i in ig)) if ig else ""
    return qual, subj, src


def _one_line(r):
    bits = [f"**{r.get('name')}**"]
    if r.get("time"):
        bits.append(f"on **{_fmt_time(r.get('time'))}**")
    tail = []
    if r.get("outcome"):
        tail.append(_OUT_WORD.get(r.get("outcome"), r.get("outcome")))
    if r.get("version"):
        tail.append(str(r.get("version")))
    if r.get("integration"):
        tail.append(str(r.get("integration")))
    s = " ".join(bits)
    if tail:
        s += " (" + ", ".join(tail) + ")"
    if r.get("actor"):
        s += f" — {r.get('actor')}"
    return s


def render(plan, result, query, scope_label, source, scope_size):
    op = result["op"]
    recipe = _recipe(plan)
    qual, subj, src = _subject(plan)
    src_line = f"\n\n_Source: {op} · {recipe} over {scope_size} {source} events._"

    if op in ("latest", "earliest"):
        word = "most recent" if op == "latest" else "earliest"
        recs = result["records"]
        if not recs:
            miss = result.get("missing_time", 0)
            extra = (f" ({result['total']} match the filter but none carry a timestamp)"
                     if miss and result["total"] else "")
            return _pack(0, recipe, scope_size, source,
                         f"I couldn't find a {word} {qual}{subj}{src} with a timestamp{extra}.", op)
        if len(recs) == 1:
            txt = f"The {word} {qual}event{src} was {_one_line(recs[0])}."
        else:
            head = f"The {len(recs)} {word} {qual}events{src}:"
            txt = head + "\n" + "\n".join(f"- {_one_line(r)}" for r in recs)
        return _pack(result["total"], recipe, scope_size, source, txt, op,
                     records=recs, src_line=src_line)

    if op == "list":
        recs = result["records"]
        total = result["total"]
        if not recs:
            return _pack(0, recipe, scope_size, source,
                         f"There are **0** {qual}{subj}{src}.", op)
        head = f"Here {'is' if total == 1 else 'are'} **{total}** {qual}{subj}{src}"
        head += (f" (showing {len(recs)}):" if total > len(recs) else ":")
        txt = head + "\n" + "\n".join(f"- {_one_line(r)}" for r in recs)
        return _pack(total, recipe, scope_size, source, txt, op, records=recs, src_line=src_line)

    if op == "distinct":
        fld = result["field"]
        nd = result["n_distinct"]
        vals = result["values"]
        tph = _time_phrase(plan)
        if fld == "actor":   # "how many people …" — distinct people, the natural reading
            txt = (f"There {'is' if nd == 1 else 'are'} **{nd}** distinct "
                   f"{'person' if nd == 1 else 'people'} with {qual}{subj}{src}{tph}.")
            if nd == 0:
                txt += _elsewhere_note(result)
            return _pack(nd, recipe, scope_size, source, txt, op, src_line=src_line)
        label = {"version": "versions", "name": "event types",
                 "integration": "integrations"}.get(fld, fld + " values")
        txt = f"There {'is' if nd == 1 else 'are'} **{nd}** distinct {label} among the {qual}{subj}{src}{tph}."
        if vals:
            txt += " " + ", ".join(f"{v} ({c})" for v, c in vals[:12]) + "."
        return _pack(nd, recipe, scope_size, source, txt, op, src_line=src_line)

    if op == "time_span":
        if not result.get("min"):
            return _pack(0, recipe, scope_size, source,
                         f"No {qual}{subj}{src} carry a timestamp.", op)
        txt = (f"The {result['total']} {qual}{subj}{src} span **{_fmt_time(result['min'])}** to "
               f"**{_fmt_time(result['max'])}**.")
        return _pack(result["total"], recipe, scope_size, source, txt, op, src_line=src_line)

    if op == "breakdown":
        gb = result["group_by"]
        total = result["total"]
        groups = result["groups"]
        disp = [(_OUT_WORD.get(k, k) if gb == "outcome" else k, c) for k, c in groups]
        gb_word = {"actor": "customer", "name": "event type", "day": "day",
                   "month": "month"}.get(gb, gb)
        # "which X has the most ..." (limit 1) → name the winner directly
        if result.get("limit") == 1 and disp:
            k0, c0 = disp[0]
            txt = (f"The {gb_word} with the most {qual}{subj}{src} is **{k0}** "
                   f"({c0} of {total}).")
            return _pack(total, recipe, scope_size, source, txt, op, src_line=src_line)
        txt = f"There {'is' if total == 1 else 'are'} **{total}** {qual}{subj}{src}."
        if groups:
            shown = disp[:15]
            txt += f" By {gb_word}: " + ", ".join(f"{k} ({c})" for k, c in shown)
            if result.get("n_groups", len(disp)) > len(shown):
                txt += f", …(+{result['n_groups'] - len(shown)} more)"
            txt += "."
        return _pack(total, recipe, scope_size, source, txt, op, src_line=src_line)

    if op == "exists":
        total = result["total"]
        if total:
            txt = f"Yes — there {'is' if total == 1 else 'are'} **{total}** {qual}{subj}{src}."
            bn = result.get("by_name") or []
            if not (plan.get("filters") or {}).get("name") and len(bn) > 1:
                txt += " By type: " + ", ".join(f"{n} ({c})" for n, c in bn) + "."
        else:
            txt = f"No — there are **0** {qual}{subj}{src}{_time_phrase(plan)}.{_elsewhere_note(result)}"
        return _pack(total, recipe, scope_size, source, txt, op, src_line=src_line)

    if op == "rate":
        numer, denom, pct = result["numer"], result["denom"], result["pct"]
        if not denom:
            return _pack(0, recipe, scope_size, source,
                         f"There are no {subj}{src} to compute a rate over.", op, src_line=src_line)
        txt = (f"**{pct:.1f}%** of {subj}{src} are {qual.strip() or 'matching'} "
               f"(**{numer}** of {denom}).")
        return _pack(numer, recipe, scope_size, source, txt, op, src_line=src_line)

    if op == "compare":
        sides = result.get("sides") or []
        parts = [f"**{s['value']}** {s['unit']} {s['label']}".strip() for s in sides]
        txt = " vs ".join(parts) + f"{_time_phrase(plan)}."
        # transparent recipe: each side's own filter
        def _sr(s):
            f = s.get("filters") or {}
            return s.get("label") or "/".join("=".join((k, "/".join(map(str, v)))) for k, v in f.items())
        recipe = "compare " + " | ".join(_sr(s) for s in (plan.get("sides") or []))
        src_line = f"\n\n_Source: compare over {scope_size} {source} events._"
        nums = [s for s in sides if isinstance(s.get("value"), int)]
        if len(nums) >= 2:
            hi = max(nums, key=lambda s: s["value"])
            lo = min(nums, key=lambda s: s["value"])
            if hi["value"] != lo["value"]:
                txt += f" {str(hi['label']).strip().capitalize()} is higher (by {hi['value'] - lo['value']})."
        total = sum(s.get("value", 0) for s in sides)
        return _pack(total, recipe, scope_size, source, txt, op, src_line=src_line)

    # count
    total = result["total"]
    txt = f"There {'is' if total == 1 else 'are'} **{total}** {qual}{subj}{src}{_time_phrase(plan)}."
    if total == 0:
        txt += _elsewhere_note(result)
    return _pack(total, recipe, scope_size, source, txt, op, src_line=src_line)


def _pack(count, recipe, scope_size, source, answer_text, op, records=None, src_line=None):
    if src_line is None:
        src_line = f"\n\n_Source: {op} · {recipe} over {scope_size} {source} events._"
    return {
        "count": count, "recipe": recipe, "scope_size": scope_size, "source": source,
        "operation": op, "records": records or [],
        "answer_text": answer_text + src_line,
        "block": ("[GROUNDED DYNAMIC LOOKUP — computed EXACTLY by a deterministic engine over "
                  f"{scope_size} {source} events (operation={op}, {recipe}). State it verbatim; do "
                  "not alter, recompute, or invent.]\n" + answer_text),
    }


def _plan_summary(p):
    """Human-readable one-liner of the PLAN the model chose — the 'how it's executing' line."""
    bits = [f"operation **{p['operation']}**"]
    f = _recipe(p)
    if f != "all events (no filter)":
        bits.append("filter " + f)
    if p.get("group_by"):
        bits.append("group by " + p["group_by"])
    if p["operation"] in ("latest", "earliest", "list"):
        bits.append("sort time " + ("↑" if p.get("order") == "asc" else "↓"))
        if p.get("limit"):
            bits.append(f"take {p['limit']}")
    if p.get("field"):
        bits.append("field " + p["field"])
    return " · ".join(bits)


def _result_summary(result):
    op = result.get("op")
    if op in ("latest", "earliest"):
        return (f"selected the {op} of {result['total']} matching event"
                f"{'s' if result['total'] != 1 else ''}") if result.get("records") else \
               "no timestamped match"
    if op == "count":
        return f"counted {result['total']}"
    if op == "breakdown":
        return f"grouped {result['total']} into {result.get('n_groups', len(result['groups']))} buckets"
    if op == "distinct":
        return f"{result['n_distinct']} distinct {result['field']} values"
    if op == "rate":
        return f"{result['pct']:.1f}% ({result['numer']}/{result['denom']})"
    if op == "time_span":
        return "computed the earliest & latest timestamps"
    if op == "list":
        return f"listed {min(len(result.get('records', [])), result['total'])} of {result['total']}"
    return str(result.get("total", ""))


def answer_dynamic(recs, query, scope_label="the scoped events", source="scoped", on_step=None):
    """Drop-in for datalookup.answer_over for ordering/temporal/aggregation queries: plan → execute →
    render. Returns the same shape (answer_text/block/count/recipe/scope_size). None if no records.
    on_step(key, title, detail) — optional callback so the caller can stream a live operation timeline
    ('how the model is executing': the chosen PLAN, then the EXECUTE result)."""
    if not recs:
        return None
    # parity with answer_over: an integration named in the query but absent from THIS scope → signal
    # the caller to re-scope freshly (don't answer a misleading 0 against the wrong cached set).
    from memory import datalookup as DL
    present = {r.get("integration") for r in recs if r.get("integration")}
    in_scope, mentioned = DL._named_integrations(query, present)
    if mentioned and not in_scope:
        return {"count": 0, "miss": True, "recipe": "integration=" + "/".join(mentioned),
                "scope_size": len(recs), "records": [], "source": source, "operation": "count",
                "answer_text": (f"**{', '.join(mentioned)}** isn't among the integrations in "
                                f"{scope_label} (covers: {', '.join(sorted(present))})."),
                "block": ""}
    steps = [{"kind": "scope", "title": "Reading the scoped events", "detail": f"{len(recs):,} events · {source}"}]

    def _s(key, title, detail):
        steps.append({"kind": key or "step", "title": title, "detail": detail})   # carry the KIND (icon/tool label)
        if on_step:
            on_step(key, title, detail)

    p = plan(query, recs)
    _s("plan", "Planning the query", _plan_summary(p))
    result = execute(p, recs)
    # parity with answer_over: the plan filtered to an OUTCOME entirely ABSENT from this cached scope
    # (an outcome-incomplete scope) → signal the caller to re-scope FRESH instead of a misleading 0.
    _pout = [str(x) for x in ((p.get("filters") or {}).get("outcome") or [])]
    if _pout and result.get("total", 0) == 0:
        _scope_out = {r.get("outcome") for r in recs if r.get("outcome")}
        if not (set(_pout) & _scope_out):
            return {"count": 0, "miss": True, "recipe": _recipe(p), "scope_size": len(recs),
                    "records": [], "source": source, "operation": p.get("operation", "count"),
                    "answer_text": ("The cached scope holds no " + "/".join(_pout) + " events — "
                                    "re-running a fresh lookup."), "block": ""}
    _s("exec", "Executing over the records", _result_summary(result))
    out = render(p, result, query, scope_label, source, len(recs))
    if out is not None:
        out["steps"] = steps   # for the instant (cached) path to render the same timeline
    return out
