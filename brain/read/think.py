"""R0.5 — the opening CHAIN OF THOUGHT (Mistral-Medium), shown like Claude's initial
thinking before the investigation timeline runs.

This is PLANNING, not findings. The model reasons out loud about the question BEFORE it
has looked at any data: what is really being asked, what could plausibly cause it, which
of the 18 tools likely hold the evidence, and how it will attack the problem (the angles
it will decompose into). It is explicitly forbidden from stating conclusions or inventing
numbers/names — it hasn't investigated yet. temperature=0 + fixed seed → reproducible.

The output is a short first-person monologue (2-4 tight paragraphs) the frontend renders
as the "Chain of thought" block at the top of the thinking dropdown.
"""
from .. import config
from . import llm

_SYSTEM = (
    "You are a senior product-operations analyst at a company whose data spans 18 SaaS "
    "tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, Teams, Notion, "
    "Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, Datadog, "
    "Sentry). You are THINKING OUT LOUD before you investigate — like a careful analyst's "
    "internal monologue.\n"
    "Write 2 to 4 short first-person paragraphs that: (1) restate what the user is really "
    "asking and why it matters — and if they NAMED a specific tool, service, version, "
    "customer, metric, or feature, anchor your plan on that exact thing; (2) lay out the "
    "plausible explanations worth checking (name the KINDS of causes — a recent deploy/"
    "release, a config/flag change, a migration, a third-party/provider outage, a "
    "pre-existing or unrelated issue); (3) say which tools/signals you'll look at for each "
    "angle (deploys/changes → GitHub/GitLab/Jira/Linear, errors → Sentry/Datadog, usage & "
    "impact → Amplitude/Mixpanel/PostHog/Stripe, voice-of-customer → Zendesk/Intercom/Slack/"
    "Teams, context → Notion/Confluence/Figma/Google Drive); and (4) state your plan to "
    "separate cause from correlation (time-order, a grounded link, corroboration across a "
    "second tool) and to quantify impact (affected users, counts, revenue, how widespread).\n"
    "Adapt to the QUESTION TYPE: for a 'why did X break' question, reason about causes; for a "
    "diagnostic 'are there issues with X / how healthy is Y' scan, reason about where failures "
    "and complaints would surface and how you'll gauge severity; for a comparative or trend "
    "question, reason about the baseline and the time window you'll compare against.\n"
    "STRICT: This is BEFORE you have looked at any data. Do NOT state findings, root "
    "causes, or any specific numbers, versions, ticket IDs, or names as if known — you "
    "have not investigated yet. Reason about WHAT YOU WILL CHECK, not what you found. Do not "
    "assume a cause you have not verified. If a prior investigation is in the conversation "
    "memory, you may briefly note you'll build on it. Plain prose, no headings, no bullet "
    "lists, no JSON."
)


def think(query, context="", sub_questions=None):
    """Return the opening chain-of-thought string. Never raises (degrades to '')."""
    if not config.READ_THINK or not llm.have_keys():
        return ""
    ctx = f"Recent conversation (memory):\n{context}\n\n" if context else ""
    sq = ""
    if sub_questions:
        sq = "Angles I'm considering: " + "; ".join(sub_questions[:5]) + "\n\n"
    user = f"{ctx}{sq}The user asks: {query}\n\nThink step by step about how you'll investigate this."
    out = llm.complete_safe(user, model=config.THINK_MODEL, system=_SYSTEM,
                            max_tokens=config.THINK_MAX_TOKENS, default="")
    return (out or "").strip()


if __name__ == "__main__":
    print(think("why are our checkouts dropping?"))
