"""R0 — Router. Decide what KIND of request this is, so we don't over-graph a simple
lookup (research-proven: the graph HURTS simple fact-retrieval by 11-24 points, P7).

Three routes:
  • investigation — a diagnostic / causal / "why" question needing multi-hop reasoning
                    across tools  → the full RJR read path.
  • lookup        — a direct retrieval ("show / list / find / status of / how many")
                    → light semantic fetch + cited list, no hypotheses.
  • chat          — greeting / capability / off-data question → plain reply.

Mistral-Small, temperature=0 + fixed seed → the SAME query always routes the same way.
The route is CATEGORICAL (reproducible); the confidence float is advisory display only
and is NEVER gated on. A deterministic keyword heuristic backs the LLM up so routing
still works if the API is unavailable or returns junk.
"""
from .. import config
from . import llm

_SYSTEM = (
    "You are the request router for an AI investigator that reasons over a company's data "
    "from 18 SaaS tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, Teams, "
    "Notion, Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, Datadog, "
    "Sentry). Classify the user's latest request into EXACTLY one route. Reply with ONLY a "
    "JSON object — no prose.\n\n"
    "Routes:\n"
    "• \"investigation\" — a diagnostic or causal question that needs reasoning across signals "
    "to find a root cause: why is X happening, what caused Y, why did a metric move, why are "
    "users churning, what's behind the spike/drop, how did this break.\n"
    "• \"lookup\" — a direct retrieval answerable by listing matching records: show/list/find X, "
    "what is the status of X, how many X, when did X happen, who owns X.\n"
    "• \"chat\" — greeting, small talk, capability/meta question, anything NOT answerable "
    "from these 18 tools' data, OR a FOLLOW-UP already answerable from the Recent conversation "
    "/ a prior investigation in context. A diagnostic/\"why\" question about an OUT-OF-SCOPE "
    "domain (payroll, taxes, HR, hiring, legal, office logistics, or general world knowledge) "
    "is NOT answerable from this data → route \"chat\", never \"investigation\".\n\n"
    "MEMORY RULE (critical): if a prior investigation/answer is present in the Recent "
    "conversation and the latest request is a FOLLOW-UP that can be answered from it — e.g. "
    "'how many users were affected?', 'who was impacted?', 'what was the error?', 'tell me "
    "more', 'recap that', 'what did you find?', 'what about v2.2.0?' — route \"chat\". The "
    "responder answers from the conversation memory (it already has those grounded numbers); "
    "do NOT re-run a fresh lookup/investigation that could return a DIFFERENT, contradictory "
    "number. Only route \"lookup\"/\"investigation\" when the follow-up genuinely needs NEW "
    "data the prior turns don't already contain.\n\n"
    "Examples:\n"
    "Q: why are checkouts dropping? -> {\"route\":\"investigation\",\"reason\":\"causal why-question about a metric drop\",\"confidence\":0.95}\n"
    "Q: what caused the promo code failures last week? -> {\"route\":\"investigation\",\"reason\":\"root-cause question\",\"confidence\":0.96}\n"
    "Q: show me all open Sentry errors -> {\"route\":\"lookup\",\"reason\":\"direct list retrieval\",\"confidence\":0.95}\n"
    "Q: how many customers churned this month? -> {\"route\":\"lookup\",\"reason\":\"count retrieval\",\"confidence\":0.8}\n"
    "Q: what's the status of AT-355? -> {\"route\":\"lookup\",\"reason\":\"status lookup\",\"confidence\":0.97}\n"
    "Q (after an investigation about checkout): how many users were affected? -> {\"route\":\"chat\",\"reason\":\"follow-up answerable from the prior investigation in memory\",\"confidence\":0.9}\n"
    "Q (after an investigation): what can you tell me from the previous investigation? -> {\"route\":\"chat\",\"reason\":\"recap of prior findings from memory\",\"confidence\":0.95}\n"
    "Q: hi / what can you do? -> {\"route\":\"chat\",\"reason\":\"greeting or capability question\",\"confidence\":0.98}\n"
    "Q: why are payroll taxes wrong? -> {\"route\":\"chat\",\"reason\":\"out-of-scope domain, not covered by the 18 tools\",\"confidence\":0.9}"
)

# deterministic fallback — used only if the LLM is unavailable/unparseable
_INVESTIGATE_HINTS = ("why", "cause", "caused", "root cause", "reason", "drop", "dropping",
                      "spike", "spiking", "broke", "broken", "failing", "regress", "churn",
                      "diagnos", "what happened", "behind", "blame")
_LOOKUP_HINTS = ("show", "list", "find", "how many", "count", "status of", "when did",
                 "who owns", "give me", "fetch", "search for", "display")
_CHAT_HINTS = ("hi", "hello", "hey", "thanks", "thank you", "what can you do", "who are you",
               "help", "good morning", "good evening")


def _heuristic(query):
    q = (query or "").strip().lower()
    if not q:
        return "chat"
    if any(h in q for h in _CHAT_HINTS) and len(q.split()) <= 6:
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


def route(query, context=""):
    """Return {route, reason, confidence, via} for the query. Never raises."""
    ctx = f"Recent conversation:\n{context}\n\n" if context else ""
    user = f"{ctx}Latest request: {query}\nJSON:"
    out = llm.complete_safe(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=120, default=None)
    if isinstance(out, dict):
        r = str(out.get("route", "")).strip().lower()
        if r in ("investigation", "lookup", "chat"):
            return {"route": r, "reason": str(out.get("reason", ""))[:200],
                    "confidence": _f(out.get("confidence"), 0.7), "via": "llm"}
    # fallback
    r = _heuristic(query)
    return {"route": r, "reason": "keyword heuristic (LLM unavailable)",
            "confidence": 0.5, "via": "heuristic"}


if __name__ == "__main__":
    for q in ["why are checkouts dropping?",
              "show me all open Sentry errors",
              "hi",
              "what caused the promo code validation failures?",
              "how many failed Stripe charges last week?",
              "what's behind the spike in checkout errors?",
              ""]:
        print(f"{q!r:55s} -> {route(q)}")
