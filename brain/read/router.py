"""R0 — Router. Decide what KIND of request this is, so we don't over-graph a simple
lookup (research-proven: the graph HURTS simple fact-retrieval by 11-24 points, P7).

Three routes:
  • investigation — a diagnostic / causal / "why" question needing multi-hop reasoning
                    across tools  → the full RJR read path.
  • lookup        — a direct retrieval ("show / list / find / status of / how many")
                    → light semantic fetch + cited list, no hypotheses.
  • chat          — greeting / capability / off-data question → plain reply.

gpt-oss-120b at default temperature with HIGH reasoning effort — it reasons through
ambiguous / edge-case requests before committing to a route. The route is CATEGORICAL;
the confidence float is advisory display only and is NEVER gated on. A deterministic
keyword heuristic + safeguard overrides back the LLM up so routing still works (and
self-corrects common misroutes) if the API is unavailable or returns junk.
"""
import re

from .. import config
from . import llm

_SYSTEM = (
    "You are the REQUEST ROUTER for Atmosphor, an AI investigator that reasons over a company's "
    "data from 18 SaaS tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, Teams, "
    "Notion, Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, Datadog, "
    "Sentry). Your ONE job: read the user's LATEST message IN THE CONTEXT of the conversation so "
    "far, work out what they ACTUALLY want, and classify it into EXACTLY one route. Think it "
    "through like an intelligent assistant — do not pattern-match on a single keyword — then reply "
    "with ONLY a JSON object, no prose.\n\n"

    "THE THREE ROUTES\n"
    "• \"investigation\" — a DIAGNOSTIC / CAUSAL question that needs multi-hop reasoning ACROSS "
    "tools: why is X happening · what caused X · what's behind the drop/spike · how did X break · "
    "are there (major) issues/problems with X · diagnose or assess the severity/impact of "
    "something. The user wants to UNDERSTAND why → the full reasoning pipeline (slow, ~minutes). "
    "An explicit request to run/do a deep or full investigation also ALWAYS selects this route, even "
    "when the subject is framed as a descriptive topic inventory rather than a causal why-question.\n"
    "• \"lookup\" — a DIRECT DATA request answerable by FETCHING records and listing/counting them: "
    "show/list/find X · how many X · what is the status of X · when did X happen · who owns X · "
    "'what are those events' · 'list the failed charges' · 'break those down by tool'. Retrieval, "
    "not diagnosis (fast, seconds).\n"
    "• \"chat\" — (a) pure greeting / small-talk / capability ('hi', 'what can you do'); (b) a "
    "FOLLOW-UP answerable from the conversation MEMORY (a prior investigation's findings/numbers are "
    "already in context); (c) general knowledge / coding / writing / math with no workspace angle; "
    "(d) an out-of-scope domain (payroll, HR, taxes, weather); (e) a request to PERFORM AN ACTION — "
    "Atmosphor is READ-ONLY and cannot create/modify/delete/send/assign/close anything, so route "
    "chat to explain that and offer to look the data up instead.\n\n"

    "HOW TO THINK (be genuinely intelligent)\n"
    "1. STRIP THE PLEASANTRY. Many messages open with 'hi / hello / can you tell me' then ask the "
    "REAL question. Route on the substantive question, never the greeting — 'hi, are there issues "
    "with checkout?' is an investigation, not chat.\n"
    "2. USE THE CONVERSATION AS MEMORY. If a prior investigation/answer is in the Recent "
    "conversation and the latest message BUILDS ON it — 'how many users?', 'which version?', 'of "
    "those, how many in stripe?', 'are you sure?', 'what about v2.2.0?', 'recap that', 'what was "
    "the error?' — route \"chat\" so the responder answers from the grounded numbers ALREADY found. "
    "NEVER send such a follow-up to a fresh \"investigation\" that would recompute a DIFFERENT, "
    "contradictory answer. Route a follow-up to \"investigation\" ONLY when the user asks a "
    "genuinely NEW causal question.\n"
    "3. FOLLOW-UP THAT NEEDS SPECIFIC RECORDS → \"lookup\". If the prior turn gave a COUNT and the "
    "user now wants to SEE / LIST / ENUMERATE the actual records behind it ('what are those 63 "
    "events?', 'list them', 'show me those failed charges'), route \"lookup\" — it will resolve the "
    "referent (same tool + outcome the prior turn established) and fetch the records.\n"
    "4. DIAGNOSIS vs RETRIEVAL. 'why / what caused / what's wrong / what's behind' → investigation. "
    "'show / list / how many / what are / when / who' → lookup. If a message carries BOTH ('list "
    "the errors AND why they spike'), the CAUSAL intent wins → investigation.\n"
    "5. DATA vs CHAT. If answering plausibly needs the 18 tools' data, pick a DATA route — never "
    "dead-end a real workspace question to chat. Choose chat only when NO workspace data is needed "
    "(greeting, general knowledge, out-of-scope, an action request).\n"
    "6. WHEN TORN between investigation and lookup, prefer the cheaper \"lookup\" unless a clear "
    "causal/why intent is present. Gibberish / a lone random word / an empty message → \"chat\" "
    "(ask to clarify).\n\n"

    "Reply with ONLY: {\"route\":\"investigation|lookup|chat\",\"reason\":\"<one short clause>\","
    "\"confidence\":0.0-1.0}\n\n"

    "EXAMPLES\n"
    "Q: why are checkouts dropping? -> {\"route\":\"investigation\",\"reason\":\"causal why-question about a metric drop\",\"confidence\":0.96}\n"
    "Q: what caused the promo code failures last week? -> {\"route\":\"investigation\",\"reason\":\"root-cause question\",\"confidence\":0.96}\n"
    "Q: hi, are there any major issues with DTF printing? -> {\"route\":\"investigation\",\"reason\":\"greeting wrapper + diagnostic issue scan\",\"confidence\":0.92}\n"
    "Q: show me all open Sentry errors -> {\"route\":\"lookup\",\"reason\":\"direct list retrieval\",\"confidence\":0.95}\n"
    "Q: how many failed stripe charges last week? -> {\"route\":\"lookup\",\"reason\":\"scoped count retrieval\",\"confidence\":0.9}\n"
    "Q: what's the status of AT-355? -> {\"route\":\"lookup\",\"reason\":\"status lookup\",\"confidence\":0.97}\n"
    "Q (after a checkout investigation): how many users were affected? -> {\"route\":\"chat\",\"reason\":\"follow-up answerable from the prior investigation's numbers\",\"confidence\":0.93}\n"
    "Q (after an investigation): recap what you found / what about v2.2.0? -> {\"route\":\"chat\",\"reason\":\"recap/clarification from memory\",\"confidence\":0.93}\n"
    "Q (prior turn said '63 successful mixpanel events'): what are those events? -> {\"route\":\"lookup\",\"reason\":\"enumerate the specific records the prior count referenced\",\"confidence\":0.88}\n"
    "Q: hi / what can you do? -> {\"route\":\"chat\",\"reason\":\"greeting or capability question\",\"confidence\":0.98}\n"
    "Q: write python to reverse a list -> {\"route\":\"chat\",\"reason\":\"general coding, no workspace data\",\"confidence\":0.93}\n"
    "Q: close the AT-355 ticket -> {\"route\":\"chat\",\"reason\":\"action request — read-only; explain and offer a lookup\",\"confidence\":0.9}\n"
    "Q: asdfghjkl -> {\"route\":\"chat\",\"reason\":\"nonsense, ask to clarify\",\"confidence\":0.85}\n"
    "Q: why are payroll taxes wrong? -> {\"route\":\"chat\",\"reason\":\"out-of-scope domain\",\"confidence\":0.9}"
)

# Strip leading pleasantry / filler so "hi, are there issues with X?" routes on X.
_PREAMBLE_RE = re.compile(
    r"^(?:"
    r"(?:hi|hello|hey|yo|thanks|thank you|good morning|good evening|good afternoon)"
    r"(?=$|[\s,!.\-…?])"
    r"(?:\s+there)?[\s,!.\-]*"
    r")+"
    r"(?:"
    r"(?:(?:can|could|would)\s+(?:you|u)\s+)?"
    r"(?:(?:please|pls)\s+)?"
    r"(?:(?:you\s+)?(?:tell me|let me know|help me(?:\s+understand)?|explain)\s+)?"
    r")*",
    re.I,
)

# greetings may PREFIX-match ("hi there!"); request-words match EXACT ONLY — a query like
# "help me understand why X is failing" is a real investigation, not chitchat (Phase 3 fix:
# the old combined set made any "help …"/"thanks …" query a hard chat dead-end).
_GREETING_CHITCHAT = frozenset({
    "hi", "hello", "hey", "yo",
    "good morning", "good evening", "good afternoon",
})
_EXACT_CHITCHAT = frozenset({
    "thanks", "thank you", "help",
    "what can you do", "who are you", "how can you help",
})
_PURE_CHITCHAT = _GREETING_CHITCHAT | _EXACT_CHITCHAT   # back-compat alias

# deterministic fallback — used when LLM is unavailable/unparseable OR to override bad LLM chat routes
_INVESTIGATE_HINTS = (
    "why", "cause", "caused", "root cause", "reason", "drop", "dropping",
    "spike", "spiking", "broke", "broken", "failing", "regress", "churn",
    "diagnos", "what happened", "behind", "blame", "what's wrong", "what is wrong",
    "going wrong", "any issues", "any issue", "major issues", "major issue",
    "any problems", "any problem", "issues with", "issue with", "problems with",
    "problem with", "is there any", "are there any",
    "impacted", "affected", "impact of", "who is impacted", "how bad",
)
_LOOKUP_HINTS = (
    "show", "list", "find", "how many", "count", "status of", "when did",
    "who owns", "give me", "fetch", "search for", "display",
)


def _substantive_query(query):
    """Drop leading hi/hello/can-you-tell-me wrappers; route on the real question."""
    q = (query or "").strip()
    if not q:
        return ""
    prev = None
    while prev != q:
        prev = q
        q = _PREAMBLE_RE.sub("", q, count=1).strip()
    return q or (query or "").strip()


def _normalize_short(query):
    return re.sub(r"[^\w\s']", " ", (query or "").lower()).strip()


def _is_pure_chitchat(query):
    sub = _normalize_short(_substantive_query(query) or query)
    if not sub:
        return True
    if sub in _PURE_CHITCHAT:
        return True
    return any(sub == p or sub.startswith(p + " ") for p in _GREETING_CHITCHAT)


def _heuristic(query):
    sub = _substantive_query(query)
    q = sub.lower()
    if not q:
        return "chat"
    if _is_pure_chitchat(sub):
        return "chat"
    if any(h in q for h in _INVESTIGATE_HINTS):
        return "investigation"
    if any(h in q for h in _LOOKUP_HINTS):
        return "lookup"
    # a question mark with no lookup verb leans investigative; otherwise lookup
    return "investigation" if q.endswith("?") else "lookup"


def _f(v, default=None):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return default


def _safeguard_chat_override(query, llm_route, llm_reason):
    """LLM often misroutes 'hi, <real question>' to chat — override with heuristic."""
    if llm_route != "chat":
        return None
    if _is_pure_chitchat(query):
        return None
    sub = _substantive_query(query)
    if not sub or sub.lower() == (query or "").strip().lower():
        # no preamble stripped — if LLM said chat, trust it for non-greeting cases
        if len(sub.split()) <= 6 and any(sub.lower().startswith(p) for p in ("hi", "hello", "hey")):
            pass  # still might be greeting-heavy; fall through to heuristic
        else:
            return None
    h = _heuristic(query)
    if h == "chat":
        return None
    return {
        "route": h,
        "reason": f"greeting-wrapped workspace question (override chat: {llm_reason})"[:200],
        "confidence": 0.85,
        "via": "safeguard",
    }


_CAUSAL_HINTS = ("why", "cause", "caused", "root cause", "reason", "diagnos", "what's wrong",
                 "what is wrong", "going wrong", "what happened", "behind", "broke", "broken",
                 "failing", "drop", "dropping", "spike", "regress", "impact of")
_STRONG_LOOKUP = ("show me", "show ", "list ", "give me", "get me", "fetch", "pull up",
                  "find me", "find ", "search for", "display", "what are the", "latest ",
                  "recent ", "all the ", "all my", "how many", "which ")


def _safeguard_lookup_override(query, llm_route):
    """A retrieval-phrased ask ('give me / show / list / latest … tickets/issues/PRs') is a
    LOOKUP — a fast list fetch — even when it mentions 'issues/tickets', which the LLM tends to
    read as a diagnostic 'issues with X' and over-route to the slow investigation path (the
    cause of a 'data lookup' sitting minutes on 'Breaking down the question'). Override to
    lookup ONLY when there is NO causal/diagnostic word in the query."""
    if llm_route != "investigation":
        return None
    q = (_substantive_query(query) or query or "").lower()
    if any(h in q for h in _CAUSAL_HINTS):
        return None
    if any(h in q for h in _STRONG_LOOKUP):
        return {"route": "lookup",
                "reason": "retrieval-phrased list request (override investigation → lookup)",
                "confidence": 0.8, "via": "safeguard"}
    return None


def route(query, context="", on_reasoning=None):
    """Return {route, reason, confidence, via} for the query. Never raises."""
    if not (query or "").strip():
        return {"route": "chat", "reason": "empty query", "confidence": 1.0, "via": "heuristic"}
    substantive = _substantive_query(query)
    # When there's NO prior conversation the MEMORY RULE can't apply — say so explicitly,
    # else the LLM intermittently routes a fresh workspace question that merely PHRASES like
    # a follow-up ("who is impacted? / how many users?") to chat → returns no answer. This is
    # the run-to-run investigation→chat flip the determinism harness caught.
    ctx = (f"Recent conversation:\n{context}\n\n" if context else
           "Recent conversation: (none — this is a STANDALONE question. The MEMORY RULE does "
           "NOT apply: do not route a substantive workspace question to chat merely because it "
           "is phrased like a follow-up such as 'who is impacted?' or 'how many users?'. Route "
           "it on its own merits.)\n\n")
    user = (
        f"{ctx}Latest request (substantive): {substantive}\n"
        f"Original wording: {query}\nJSON:"
    )
    out = llm.complete_stream(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                              json_mode=True, max_tokens=config.ROUTER_MAX_TOKENS,
                              temperature=config.ROUTER_TEMP, reasoning_effort="high",
                              on_reasoning=on_reasoning, default=None)
    if isinstance(out, dict):
        r = str(out.get("route", "")).strip().lower()
        reason = str(out.get("reason", ""))[:200]
        if r in ("investigation", "lookup", "chat"):
            override = _safeguard_chat_override(query, r, reason)
            if override:
                return override
            override = _safeguard_lookup_override(query, r)
            if override:
                return override
            return {"route": r, "reason": reason,
                    "confidence": _f(out.get("confidence"), 0.7), "via": "llm"}
    # fallback
    r = _heuristic(query)
    return {"route": r, "reason": "keyword heuristic (LLM unavailable)",
            "confidence": 0.5, "via": "heuristic"}


if __name__ == "__main__":
    tests = [
        "why are checkouts dropping?",
        "show me all open Sentry errors",
        "hi",
        "what caused the promo code validation failures?",
        "how many failed Stripe charges last week?",
        "what's behind the spike in checkout errors?",
        "hi can u tell me is there any major issues wiht DTF printing ?",
        "are there any major issues with DTF printing?",
        "hello, what can you do?",
        "",
    ]
    for q in tests:
        print(f"{q!r:60s} -> {route(q)}")
