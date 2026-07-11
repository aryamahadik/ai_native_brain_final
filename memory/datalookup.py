"""
memory.datalookup — pure, in-process, EXACT data lookup over the investigation's CACHED SCOPED events.

Why this exists: the investigator already did the expensive, smart, topic-based scoping
(events.intelligent_scan → the LLM selects the query's funnel topics, both success & failure sides)
and cached the resulting scoped event records to ~/.cache/atmos_kg/inv_events_<thread>.json — each
record carries {integration, name, outcome, version, time, actor, id}. So a chat follow-up asking
for ANY slice ("how many successful mixpanel events", "stripe events", "Purchase events on v2.2.1V")
is answered by FILTERING that bounded, already-scoped set. That makes the number:

  • CONSISTENT — it is the investigation's OWN measured set, so re-asking never regresses or
    over-counts (mixpanel success = 63, not a fresh corpus 90).
  • FUNNEL-SCOPED & RELEVANT — off-funnel events the investigation excluded (e.g. Sign Up for a
    checkout investigation) are simply not in the set, so they're correctly left out.
  • EXACT — a deterministic filter of the exact records; the number is computed, never generated.
  • INSTANT & SCALE-SAFE — the topics bounded millions → hundreds at investigation time; a follow-up
    filters the hundreds, never the corpus.
  • IN-PROCESS — pure JSON + Counter, no torch/embedder, runs in the chat server's .venv.

Returns a grounded block the chat model must state verbatim (the count is authoritative). Returns
None when the turn isn't a data lookup or there's no cached scope → the caller falls back to normal
chat / the static investigation context.
"""

import os
import re
import json
from pathlib import Path
from collections import Counter

CACHE_DIR = Path(os.path.expanduser("~/.cache/atmos_kg"))
MAX_LIST = int(os.environ.get("DATALOOKUP_MAX_LIST", "50"))

# Multi-tenant isolation (SEC F010/I011/I017/I021): the per-thread event cache is keyed by the ACTIVE
# workspace KG db, so workspace B can never read workspace A's cached scope on a colliding thread id.
# This runs IN the chat server, so the active db comes from the request's auth.context contextvar
# (mirrors memory/store.py). Falls back to atmos_kg when unscoped (AUTH_REQUIRED=0 / no request ctx).
try:
    from auth import context as _ws_context
except Exception:
    _ws_context = None


def _active_kg_db():
    try:
        return _ws_context.active_kg_db() if _ws_context else None
    except Exception:
        return None

# The 18 integrations (for naming a tool in the query). Matched against what's actually in scope.
INTEGRATIONS = ["amplitude", "mixpanel", "stripe", "posthog", "datadog", "sentry", "github",
                "gitlab", "jira", "zendesk", "slack", "teams", "confluence", "notion",
                "intercom", "figma", "gdrive", "linear"]

_COUNT_RX = re.compile(r"\b(how many|how much|number of|no\.? of|count|tally|total|sum of|sum)\b", re.I)
_LIST_RX = re.compile(r"\b(list|show me|show|what are|which (ones|events|records)|give me the|see the)\b", re.I)
_BREAKDOWN_RX = re.compile(r"\b(break ?down|broken down|by (integration|source|tool|type|version|event|outcome)|"
                           r"per (integration|source|tool|type|version|event))\b", re.I)
_EVENTS_RX = re.compile(r"\bevents?\b|\brecords?\b", re.I)
# nouns that mark a question as being about the user's telemetry DATA (so a dynamic/superlative
# phrasing routes to the GROUNDED engine instead of free-form chat that could fabricate)
_DATA_NOUN_RX = re.compile(
    r"\b(events?|records?|customers?|users?|actors?|versions?|purchases?|sign ?ups?|"
    r"checkouts?|carts?|charges?|failures?|errors?|successe?s?|sessions?|page ?views?|"
    r"transactions?|deploys?|incidents?|tickets?|issues?)\b", re.I)
# A "which one are which" / "break those down" / "by type/outcome" ask — a breakdown of the SCOPE by
# event type + outcome. Specific enough that a generic "which is better X or Y" does NOT match.
_WHICH_RX = re.compile(r"\bbreak ?(it|them|those|that)?\s*down\b|\bbroken down\b|"
                       r"\bby (type|outcome|status|event|version|integration|source)\b|"
                       r"\bwhich\b.*\bwhich\b|\bwhich (ones?|are|of (those|these|them))\b", re.I)


def _records(thread_id):
    """The thread's cached scoped event records (investigation first, then last lookup).

    Reads ONLY the db-namespaced path (`{kind}_{DBTAG}__{safe_tid}.json`, matching the writers in
    server.py / brain.read.investigate_all / brain.read.chat_lookup byte-for-byte). NEVER the legacy
    flat `{kind}_{tid}.json` — falling back to it would re-open the cross-tenant read (a colliding
    client-mintable thread id in workspace B could read workspace A's cached scope); a namespaced
    miss safely recomputes upstream instead."""
    safe_tid = re.sub(r"[^A-Za-z0-9_-]", "_", str(thread_id))[:80]
    DBTAG = re.sub(r"[^A-Za-z0-9_-]", "_", (_active_kg_db() or "atmos_kg"))[:80] or "atmos_kg"
    for kind in ("inv_events", "lookup_events"):
        p = CACHE_DIR / f"{kind}_{DBTAG}__{safe_tid}.json"
        if p.exists():
            try:
                recs = (json.load(open(p, encoding="utf-8")) or {}).get("records") or []
            except Exception:
                recs = []
            if recs:
                return recs, kind
    return [], None


def _outcome_intent(q):
    """The asked outcome FILTER, robust to ANY spelling of success — the stem `su?c+es+` matches
    success / sucess / succes(s)ful / sucessful / successsful, etc. Returns a single category only
    when the query asks to FILTER to it; a BREAKDOWN/CONTRAST ('which are successful and which are
    not', 'successful vs failed', 'by outcome', or 2+ outcome words listed) returns None so the
    caller shows the full split instead of narrowing to one side. Only EXPLICIT outcome words;
    event-type words like 'purchase' are matched by name, not here."""
    ql = q.lower()
    has_succ = bool(re.search(r"\bsu?c+es+\w*|\bsuccee?d\w*", ql))
    has_fail = bool(re.search(r"\bfail\w*|\berror\w*|\bdeclin\w*|\breject\w*|\bunsu?c+es+\w*|\bnot su?c+es+", ql))
    has_neut = bool(re.search(r"\bneutral\b", ql))
    # a breakdown / contrast — not a single-outcome filter
    if (has_succ + has_fail + has_neut) >= 2:
        return None
    if re.search(r"\bwhich (are|is)\b.*\bnot\b|\bvs\.?\b|\bversus\b|\bby outcome\b|"
                 r"\beach outcome\b|\bbreak\w* down\b", ql):
        return None
    if has_neut:
        return "neutral"
    if has_fail:   # failure before success so 'unsuccessful' reads as failure
        return "failure"
    if has_succ:
        return "success"
    return None


def _named_integrations(q, present):
    """Returns (in_scope, mentioned): integrations named in the query that ARE in the scoped set,
    and ALL integrations named (so the caller can flag one named but absent from this investigation)."""
    ql = q.lower()
    mentioned = [i for i in INTEGRATIONS if re.search(rf"\b{re.escape(i)}\b", ql)]
    return [i for i in mentioned if i in present], mentioned


def _named_versions(q, versions):
    ql = q.lower()
    return [v for v in versions if v and re.search(re.escape(str(v).lower()), ql)]


# generic words that are NOT specific event-types (an event can literally be named "event")
_GENERIC_NAMES = {"event", "events", "record", "records", "thing", "things", "item", "items"}


def _named_event_names(q, names):
    """Data-driven: match query phrases against the ACTUAL event names in the scoped set ('purchase'
    → 'Purchase', 'add to cart' → 'Add to Cart'). The generic words 'event(s)'/'record(s)' are
    stripped FIRST so a query saying 'events' never matches an event literally named 'event'.
    Word-boundary match, longest names first (most specific wins)."""
    ql = re.sub(r"\b(events?|records?)\b", " ", q.lower())
    hits = []
    for n in sorted((x for x in names if x), key=lambda s: -len(str(s))):
        nl = str(n).lower().strip()
        if nl in _GENERIC_NAMES or len(nl) < 3:
            continue
        if re.search(rf"\b{re.escape(nl)}\b", ql):
            hits.append(n)
    return hits


# FUNNEL THEMES — map a theme word the user says ('checkouts', 'carts', 'sign-ups') to the event
# NAMES that belong to that funnel, so "successful events ON CHECKOUTS" narrows to the checkout funnel
# (Purchase / Add to Cart / Checkout Failed), not every success. (trigger regex, label, name-keywords)
_FUNNEL_THEMES = [
    (r"\bcheck ?outs?\b|\bcarts?\b", "checkout/cart",
     ("checkout", "check out", "cart", "purchase", "charge", "order", "payment", "promo", "buy", "transaction")),
    (r"\bsign[- ]?ups?\b|\bregistrations?\b|\bonboard\w*\b", "sign-up",
     ("sign up", "signup", "sign-up", "register", "registration", "onboard", "account creat")),
    (r"\b(log[- ]?ins?|sign[- ]?ins?)\b", "login",
     ("log in", "login", "sign in", "signin", "authenticat")),
    (r"\brefunds?\b|\bchargebacks?\b", "refund", ("refund", "chargeback", "return")),
    (r"\bshipping\b|\bdeliver\w*\b|\bfulfil\w*\b", "shipping/delivery", ("ship", "deliver", "fulfil")),
]


def _theme_event_names(q, names):
    """Map a FUNNEL THEME in the query to the event NAMES in the scope that belong to it. Returns
    (names, label), or ([], None) if no theme word is present. Used ONLY when no exact event name was
    matched — so 'on checkouts' → the checkout funnel (Purchase / Add to Cart / Checkout Failed)."""
    ql = (q or "").lower()
    for trig, label, kws in _FUNNEL_THEMES:
        if re.search(trig, ql):
            sel = [n for n in names if n and any(k in str(n).lower() for k in kws)]
            if sel:
                return sel, label
    return [], None


def is_datalookup(query):
    """A turn worth answering from the scoped events: an explicit count/list/breakdown, or a
    dimension (integration / outcome / event-type) paired with 'events/records'."""
    q = query or ""
    from memory import dataquery
    has_count = bool(_COUNT_RX.search(q))
    has_list = bool(_LIST_RX.search(q))
    has_breakdown = bool(_BREAKDOWN_RX.search(q))
    has_which = bool(_WHICH_RX.search(q))
    has_events = bool(_EVENTS_RX.search(q))
    has_integration = any(re.search(rf"\b{i}\b", q.lower()) for i in INTEGRATIONS)
    has_dim = bool(_outcome_intent(q) or has_integration)
    has_noun = bool(_DATA_NOUN_RX.search(q))
    # an ordering/time/superlative/aggregation ask ("latest event by time", "which customer made the
    # most purchases", "failure rate", "did stripe or mixpanel have more failures") is a data question
    # when it's about events / a named tool / a data noun. Routing it to the GROUNDED engine (which
    # returns honest no-data when it can't) keeps it off the free-chat path that could fabricate.
    has_dynamic = dataquery.needs_dynamic(q) and (has_events or has_dim or has_noun)
    return (has_count or has_breakdown or has_which or has_dynamic
            or (has_list and has_events) or (has_dim and has_events))


def lookup(thread_id, query):
    """Answer a data-lookup follow-up from the thread's cached SCOPED events (in-process, instant),
    or None to fall through (no cache / not a data lookup). Authoritative `block`."""
    if not thread_id or not (query or "").strip() or not is_datalookup(query):
        return None
    recs, kind = _records(thread_id)
    if not recs:
        return None
    scope_label = "the investigation's scoped funnel events"
    # ordering/time/superlative/aggregation → the dynamic engine; else the flat filter
    from memory import dataquery
    if dataquery.needs_dynamic(query):
        return dataquery.answer_dynamic(recs, query, scope_label=scope_label, source=kind)
    return answer_over(recs, query, scope_label=scope_label, source=kind)


def answer_over(recs, query, scope_label="the scoped events", source="scoped"):
    """Filter a set of scoped event records by the query's dimensions (integration / outcome /
    event-name / version) → EXACT count + breakdowns + receipt. Shared by the in-process cache path
    (lookup) and the fresh funnel-scoped subprocess (chat_lookup) so both produce the identical,
    grounded answer. `recs` is already the relevant SCOPE — never the whole corpus."""
    if not recs:
        return None
    present_ints = {r.get("integration") for r in recs if r.get("integration")}
    names = {r.get("name") for r in recs if r.get("name")}
    versions = {r.get("version") for r in recs if r.get("version")}

    f_ints, mentioned_ints = _named_integrations(query, present_ints)
    f_out = _outcome_intent(query)
    f_names = _named_event_names(query, names)
    # no exact event name, but a FUNNEL THEME word ('on checkouts', 'cart', 'sign-ups') → narrow to
    # that funnel's event names in scope (so 'successful on checkouts' = the checkout funnel, not all).
    theme_label = None
    if not f_names:
        f_names, theme_label = _theme_event_names(query, names)
    f_vers = _named_versions(query, versions)

    # An integration named in the query but absent from THIS investigation's scope → honest 0,
    # never silently widened to the whole scope.
    if mentioned_ints and not f_ints:
        return {
            "count": 0, "recipe": "integration=" + "/".join(mentioned_ints), "scope_size": len(recs),
            "by_name": [], "by_integration": [], "by_outcome": {}, "records": [], "source": source,
            # the query names an integration this cached scope doesn't cover — signal the caller to
            # run a FRESH funnel-scoped lookup for it (e.g. "do the same for mixpanel" after a stripe
            # lookup) rather than answering a misleading 0.
            "miss": True,
            "block": ("[GROUNDED DATA LOOKUP] " + ", ".join(mentioned_ints) + " is not among the "
                      f"integrations in {scope_label} ({len(recs)} events; scope covers: "
                      f"{', '.join(sorted(present_ints))}). Say so plainly — there are 0 such "
                      "events in scope; do not invent a number."),
            "answer_text": (f"**{', '.join(mentioned_ints)}** isn't among the integrations in "
                            f"{scope_label} — there are **0** such events here. "
                            f"(Scope covers: {', '.join(sorted(present_ints))}.)"),
        }

    def keep(r):
        if f_ints and r.get("integration") not in f_ints:
            return False
        if f_out and r.get("outcome") != f_out:
            return False
        if f_names and r.get("name") not in f_names:
            return False
        if f_vers and r.get("version") not in f_vers:
            return False
        return True

    sel = [r for r in recs if keep(r)]

    # receipt — exactly which filter produced the number
    filt = []
    if f_ints:
        filt.append("integration=" + "/".join(f_ints))
    if f_out:
        filt.append("outcome=" + f_out)
    if f_names:
        filt.append((theme_label + "-related events") if theme_label
                    else ("event=" + "/".join(str(n) for n in f_names)))
    if f_vers:
        filt.append("version=" + "/".join(str(v) for v in f_vers))
    recipe = ", ".join(filt) if filt else "all events (no filter)"

    total = len(sel)

    # DYNAMIC RE-LOOKUP signal: the user filtered to an OUTCOME (e.g. failure) that is ENTIRELY ABSENT
    # from this cached scope — a strong sign the scope was built outcome-incomplete (e.g. a prior
    # "successful events" question that scoped only the success-side topics, so the failure side was
    # never cached). Rather than answer a misleading 0 against an incomplete set, flag a MISS so the
    # caller re-scopes FRESH from the conversation's context (integration + funnel) and filters that
    # COMPLETE scope. A legitimate 0 — the outcome IS present in scope but nothing matches the
    # integration/theme/version — is returned honestly below and never escalated.
    scope_outcomes = {r.get("outcome") for r in recs if r.get("outcome")}
    if f_out and total == 0 and f_out not in scope_outcomes:
        return {
            "count": 0, "recipe": recipe, "scope_size": len(recs), "by_name": [],
            "by_integration": [], "by_outcome": {}, "records": [], "source": source, "miss": True,
            "block": ("[GROUNDED DATA LOOKUP] The cached scope holds no " + f_out + " events at all "
                      "(it covers outcomes: " + ", ".join(sorted(scope_outcomes)) + "), so it can't "
                      "answer this — re-run a fresh lookup."),
            "answer_text": ("There are **0** matching events in the cached scope, but that scope "
                            "doesn't include " + f_out + " events — re-running a fresh lookup."),
        }

    by_name = Counter(r.get("name") for r in sel if r.get("name")).most_common(8)
    by_int = Counter(r.get("integration") for r in sel if r.get("integration")).most_common()
    by_out = Counter(r.get("outcome") for r in sel if r.get("outcome"))
    wants_list = bool(_LIST_RX.search(query)) and not bool(_COUNT_RX.search(query))
    # "which one are which" / "break it down" / "by type/outcome" → show the FULL split (type + outcome)
    wants_breakdown = bool(_WHICH_RX.search(query) or _BREAKDOWN_RX.search(query)) or wants_list

    # ── grounded block (the chat model states this verbatim) ──
    answer_phrase = f"{total} event{'s' if total != 1 else ''}" + (
        f" matching {recipe}" if recipe != "all events (no filter)" else "")
    lines = [
        "[GROUNDED DATA LOOKUP — these numbers are computed EXACTLY by filtering "
        f"{scope_label} ({len(recs)} events). State the Result and its breakdown EXACTLY. Do NOT: "
        "alter/round them, recompute, add events from outside this scope, or invent extra "
        "categories, sub-counts, or distinctions beyond those listed below — the scope ALREADY "
        "reflects the FULL question (e.g. these successes are already the in-funnel ones). This is "
        "the authoritative answer.]",
        f"Filter applied: {recipe}  (over {len(recs)} events in {scope_label})",
        f"Result: {answer_phrase}.",
    ]
    if total:
        if (not f_names or theme_label) and by_name:
            lines.append("By event type: " + ", ".join(f"{n} {c}" for n, c in by_name))
        if not f_ints and by_int:
            lines.append("By integration: " + ", ".join(f"{i} {c}" for i, c in by_int))
        if not f_out and by_out:
            lines.append("By outcome: " + ", ".join(f"{o} {c}" for o, c in by_out.most_common()))
    else:
        lines.append(f"No events in {scope_label} match that filter — say so plainly "
                     "(do not invent a number).")
    if wants_list and sel:
        lines.append(f"Records (first {min(MAX_LIST, total)} of {total}):")
        for r in sel[:MAX_LIST]:
            lines.append(f"  • [{r.get('integration')}] {r.get('name')} "
                         f"({r.get('outcome')}{', ' + str(r.get('version')) if r.get('version') else ''})")

    # ── clean, deterministic conversational answer (streamed VERBATIM — never via the LLM, so a
    # count question is 100% accurate and never embellished with hallucinated sub-counts) ──
    out_word = {"success": "successful", "failure": "failed", "neutral": "neutral"}.get(f_out, "")
    # a THEME match groups several event types ('checkout/cart-related'), so name the FUNNEL, not the
    # raw member list (which would wrongly read 'successful Checkout Failed events'); the actual
    # matched types are surfaced in the by-type breakdown below.
    subject = ((theme_label + "-related events") if theme_label
               else (("/".join(str(n) for n in f_names) + " events") if f_names else "events"))
    src = f" from {'/'.join(f_ints)}" if f_ints else ""
    ver = f" on {'/'.join(str(v) for v in f_vers)}" if f_vers else ""
    qual = (out_word + " ") if out_word else ""
    if total == 0:
        answer_text = f"There are **0** {qual}{subject}{src}{ver} in {scope_label}."
    else:
        answer_text = f"There {'is' if total == 1 else 'are'} **{total}** {qual}{subject}{src}{ver}."
        seg = []
        # by event type — when types vary, or the user explicitly asked to break it down. A THEME
        # match (checkout/cart) groups multiple types, so ALWAYS show the per-type split for it.
        if (not f_names or theme_label) and by_name and (len(by_name) > 1 or wants_breakdown):
            seg.append("By type: " + ", ".join(f"{n} ({c})" for n, c in by_name))
        # by outcome — whenever outcomes are MIXED (so success/failure/neutral is always surfaced),
        # or the user asked to break it down (then state it even when uniform → "all successful").
        if not f_out and by_out and (len(by_out) > 1 or wants_breakdown):
            _OW = {"success": "successful", "failure": "failed", "neutral": "neutral"}
            seg.append("By outcome: " + ", ".join(
                f"{_OW.get(o, o)} ({c})" for o, c in by_out.most_common()))
        if not seg and not f_ints and len(by_int) > 1:
            seg.append("By integration: " + ", ".join(f"{i} ({c})" for i, c in by_int))
        if seg:
            answer_text += " " + ". ".join(seg) + "."
        if wants_list:    # the user asked to SEE them — enumerate (capped)
            answer_text += "\n" + "\n".join(
                f"- [{r.get('integration')}] {r.get('name')} ({r.get('outcome')}"
                f"{', ' + str(r.get('version')) if r.get('version') else ''})" for r in sel[:MAX_LIST])
            if total > MAX_LIST:
                answer_text += f"\n…and {total - MAX_LIST} more."
    answer_text += f"\n\n_Source: {recipe} over {len(recs)} {source} events._"

    # operation timeline (mirrors the dynamic engine's steps) so the chat can show HOW it answered
    _bd = (", ".join(f"{n} ({c})" for n, c in by_name[:6]) if by_name else "")
    # steps carry a `kind` (→ timeline icon/tool label) + the count step carries STRUCTURED count/breakdown
    # so the chat renders the rich count card + a per-type bar breakdown, not just a text line.
    steps = [
        {"kind": "scope",  "title": "Reading the scoped events", "detail": f"{len(recs):,} events · {source}"},
        {"kind": "search", "title": "Filtering", "detail": recipe},
        {"kind": "lk_count", "title": "Counting & breaking down",
         "detail": f"{total} event{'s' if total != 1 else ''}" + (f" · {_bd}" if _bd else ""),
         "count": total, "count_label": "events",
         "breakdown": ([{"l": n, "v": c, "pct": None} for n, c in by_name] if by_name and len(by_name) > 1 else None)},
    ]
    return {
        "count": total,
        "recipe": recipe,
        "scope_size": len(recs),
        "by_name": by_name,
        "by_integration": by_int,
        "by_outcome": dict(by_out),
        "records": sel[:MAX_LIST] if wants_list else [],
        "source": source,
        "block": "\n".join(lines),
        "answer_text": answer_text,
        "steps": steps,
        # a 0 for a specific OUTCOME means the cached scope may be outcome-BIASED (e.g. a prior
        # "successful events" lookup scoped only the success side) — signal the caller to re-run a
        # FRESH complete lookup so the OTHER outcome is actually found, instead of a misleading 0.
        "retry_fresh": bool(f_out and total == 0),
    }
