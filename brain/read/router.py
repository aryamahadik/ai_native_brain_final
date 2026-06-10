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
    "You are the request router for an AI investigator that reasons over a company's data "
    "from 18 SaaS tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, Teams, "
    "Notion, Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, Datadog, "
    "Sentry). Classify the user's latest request into EXACTLY one route. Reply with ONLY a "
    "JSON object — no prose.\n\n"
    "GREETING WRAPPER RULE (critical): many messages start with \"hi/hello\" then ask a REAL "
    "workspace question. Strip the pleasantry mentally and route on the SUBSTANTIVE question. "
    "\"hi, are there any issues with DTF printing?\" is NOT chat — it is a diagnostic question "
    "about workspace data → route \"investigation\" (or \"lookup\" if it is purely list/count). "
    "Route \"chat\" ONLY when the message is PURE greeting/capability/small-talk with NO "
    "substantive workspace question, OR a memory follow-up, OR out-of-scope.\n\n"
    "Routes:\n"
    "• \"investigation\" — needs reasoning across signals: why/cause/root-cause questions; "
    "what's wrong / what's behind / how did X break; are there (major) issues/problems with X; "
    "diagnose or assess severity/impact of something in the connected tools.\n"
    "• \"lookup\" — direct retrieval answerable by listing matching records: show/list/find X, "
    "what is the status of X, how many X, when did X happen, who owns X.\n"
    "• \"chat\" — PURE greeting/small talk/capability with no workspace question, OR a FOLLOW-UP "
    "already answerable from Recent conversation / prior investigation in context, OR "
    "out-of-scope domain (payroll, taxes, HR, weather, general world knowledge).\n\n"
    "MEMORY RULE (critical): if a prior investigation/answer is present in the Recent "
    "conversation and the latest request is a FOLLOW-UP that can be answered from it — e.g. "
    "'how many users were affected?', 'who was impacted?', 'what was the error?', 'tell me "
    "more', 'recap that', 'what did you find?', 'what about v2.2.0?' — route \"chat\". The "
    "responder answers from the conversation memory (it already has those grounded numbers); "
    "do NOT re-run a fresh lookup/investigation that could return a DIFFERENT, contradictory "
    "number. Only route \"lookup\"/\"investigation\" when the follow-up genuinely needs NEW "
    "data the prior turns don't already contain.\n\n"
    "EDGE CASES & TIE-BREAKERS (be decisive):\n"
    "• Multi-intent ('list the errors AND tell me why'): if ANY causal/diagnostic intent is "
    "present → \"investigation\"; otherwise → \"lookup\".\n"
    "• A retrieval-phrased ask ('show me / give me / list the latest tickets/issues/PRs') is "
    "\"lookup\" even if it says 'issues' — a list fetch, not a diagnosis.\n"
    "• data-route vs chat: if the request plausibly concerns the 18 tools' data, PREFER the "
    "data route — do NOT dead-end a real workspace question to chat. Choose \"chat\" only when "
    "no workspace data is needed to answer.\n"
    "• General-knowledge / coding / math / 'explain X' with no workspace angle → \"chat\".\n"
    "• Gibberish, a lone random word, or an empty/near-empty message → \"chat\" (ask to clarify).\n"
    "• When genuinely torn between investigation and lookup, prefer the cheaper \"lookup\" "
    "unless a causal/why intent is clearly present.\n\n"
    "Examples:\n"
    "Q: why are checkouts dropping? -> {\"route\":\"investigation\",\"reason\":\"causal why-question about a metric drop\",\"confidence\":0.95}\n"
    "Q: what caused the promo code failures last week? -> {\"route\":\"investigation\",\"reason\":\"root-cause question\",\"confidence\":0.96}\n"
    "Q: are there any major issues with DTF printing? -> {\"route\":\"investigation\",\"reason\":\"diagnostic issue scan across workspace tools\",\"confidence\":0.93}\n"
    "Q: hi, can you tell me if there are any major issues with DTF printing? -> {\"route\":\"investigation\",\"reason\":\"greeting wrapper + diagnostic issue question\",\"confidence\":0.92}\n"
    "Q: show me all open Sentry errors -> {\"route\":\"lookup\",\"reason\":\"direct list retrieval\",\"confidence\":0.95}\n"
    "Q: how many customers churned this month? -> {\"route\":\"lookup\",\"reason\":\"count retrieval\",\"confidence\":0.8}\n"
    "Q: what's the status of AT-355? -> {\"route\":\"lookup\",\"reason\":\"status lookup\",\"confidence\":0.97}\n"
    "Q (after an investigation about checkout): how many users were affected? -> {\"route\":\"chat\",\"reason\":\"follow-up answerable from the prior investigation in memory\",\"confidence\":0.9}\n"
    "Q (after an investigation): what can you tell me from the previous investigation? -> {\"route\":\"chat\",\"reason\":\"recap of prior findings from memory\",\"confidence\":0.95}\n"
    "Q: hi / what can you do? -> {\"route\":\"chat\",\"reason\":\"pure greeting or capability question\",\"confidence\":0.98}\n"
    "Q: give me the latest 10 support tickets -> {\"route\":\"lookup\",\"reason\":\"retrieval-phrased list request\",\"confidence\":0.9}\n"
    "Q: write python to reverse a list -> {\"route\":\"chat\",\"reason\":\"general coding question, no workspace data needed\",\"confidence\":0.9}\n"
    "Q: asdfghjkl -> {\"route\":\"chat\",\"reason\":\"nonsensical input, ask to clarify\",\"confidence\":0.85}\n"
    "Q: why are payroll taxes wrong? -> {\"route\":\"chat\",\"reason\":\"out-of-scope domain, not covered by the 18 tools\",\"confidence\":0.9}"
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
