"""R1 — Decompose. Break the investigation question into 3-5 diagnostic sub-questions.

This is THE single biggest accuracy lever (StepChain: decomposition alone +15.56 EM,
bigger than graph retrieval itself). A human analyst never attacks "why are checkouts
dropping?" head-on — they ask: what changed? what's the error signature? who/what is
impacted? when did it start? Each sub-question gets its OWN scope + PPR recall, so the
graph is searched from several angles in parallel.

Mistral-Small, temperature=0 + fixed seed → the SAME query always decomposes the same
way. The sub-questions are GROUNDED in the actual query (not a hardcoded template); a
deterministic template only backs them up if the LLM is unavailable.
"""
from .. import config
from . import llm

_SYSTEM = (
    "You are a senior product analyst breaking an investigation question into the smaller "
    "questions you'd actually chase across a company's 18 SaaS tools (Jira, Linear, GitHub, "
    "GitLab, Zendesk, Intercom, Slack, Teams, Notion, Confluence, Figma, Google Drive, Stripe, "
    "Amplitude, Mixpanel, PostHog, Datadog, Sentry — i.e. code, tickets, payments, product "
    "analytics, monitoring, docs, chat). Produce 3 to 5 SHORT, SPECIFIC, non-overlapping "
    "sub-questions that together would uncover the answer.\n\n"
    "GROUND every sub-question in the user's ACTUAL question — never invent facts, names, "
    "versions, or numbers. If the user NAMES a specific tool, service, entity, version, "
    "customer, metric, or feature, carry that exact term into the relevant sub-questions "
    "(do not generalize it away). If the question is VAGUE ('is everything ok?', 'what's "
    "going on?'), aim the sub-questions at the most likely failure surfaces (errors, recent "
    "changes, customer complaints, key metrics).\n\n"
    "Cover the angles that FIT the question (skip ones that don't apply — do not force all of "
    "them):\n"
    "  (1) TRIGGER / what changed — a deploy, release, config/flag change, migration, or "
    "third-party/provider change that could have started it.\n"
    "  (2) SYMPTOM / signature — the concrete error, failure, regression, or behavior, and "
    "where it shows up (Sentry/Datadog errors, failed Stripe charges, dropped funnel step).\n"
    "  (3) IMPACT / scope — who and how much: affected users/customers/accounts, counts, "
    "revenue at risk, and whether it is widespread or isolated to a segment/version/region.\n"
    "  (4) TIMELINE — when it began, what immediately preceded it, and whether it is ongoing, "
    "intermittent, worsening, or already resolved.\n"
    "  (5) CORROBORATION / alternatives — independent confirmation across a SECOND tool, plus "
    "a plausible alternative or external cause to rule out (so we don't fixate on one theory).\n\n"
    "For NON-CAUSAL diagnostic asks ('are there issues with X?', 'how healthy is Y?'), still "
    "decompose into: what is failing, how badly, since when, who's affected, and what changed.\n\n"
    "Reply with ONLY JSON: {\"sub_questions\": [\"...\", \"...\"]}.\n\n"
    "Example —\n"
    "Q: why are checkouts dropping?\n"
    "{\"sub_questions\": ["
    "\"What recent deploy, release, or config change touched checkout?\", "
    "\"What error or failure signature appears during checkout (Sentry/Datadog/Stripe)?\", "
    "\"Which customers, orders, or payments are affected and how many?\", "
    "\"When did the drop begin and what events immediately preceded it?\", "
    "\"Is the drop confined to one version, region, or payment method, or widespread?\"]}"
)


def _clean_list(items):
    out, seen = [], set()
    for x in items or []:
        s = str(x).strip().strip("-•* ").strip()
        if len(s) < 6:
            continue
        key = s.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(s if s.endswith("?") else s + "?")
    return out


def _fallback(query):
    q = (query or "the issue").strip().rstrip("?")
    return [
        f"What recent change, deploy, or release relates to {q}?",
        f"What error or failure signature is associated with {q}?",
        f"Who or what is impacted by {q}, and how much?",
        f"What is the timeline of events leading up to {q}?",
    ]


def decompose(query, context=""):
    """Return a list of 3-5 grounded sub-question strings. Never raises."""
    ctx = f"Recent conversation:\n{context}\n\n" if context else ""
    user = f"{ctx}Q: {query}\nJSON:"
    out = llm.complete_safe(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=256, default=None)
    subs = []
    if isinstance(out, dict):
        subs = _clean_list(out.get("sub_questions") or out.get("subquestions") or [])
    if len(subs) < 2:
        subs = _clean_list(_fallback(query))
    return subs[:5]


if __name__ == "__main__":
    import json
    for q in ["why are checkouts dropping?",
              "what caused the promo code validation failures?",
              "why are customers churning to ninja transfers?"]:
        print(f"\nQ: {q}")
        print(json.dumps(decompose(q), indent=2))
