"""R3.2 — Integration search plan: rank which of the 18 tools to dig into for this query.

Deterministic (no LLM): keyword intent + scope signal density + semantic match per
integration. Fed to the agent stage, events context, and the scope timeline card so the
investigator knows WHERE to search deeper before burning tool calls globally.
"""
import re
from collections import Counter, defaultdict

from .. import config

INTEGRATIONS = (
    "jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack", "teams",
    "notion", "confluence", "figma", "gdrive", "stripe", "amplitude", "mixpanel",
    "posthog", "datadog", "sentry",
)

# (regex on query+sub-questions, integrations in priority order, human reason)
_INTENT_RULES = (
    (r"deploy|release|commit|merge|pull request|\bpr\b|hotfix|rollback|tag|v\d+\.\d+",
     ("github", "gitlab", "linear"), "deploy / release trail"),
    (r"error|exception|stack|crash|\b500\b|bug|alert|monitor|spike|outage|incident",
     ("sentry", "datadog", "github", "gitlab"), "errors & monitoring"),
    (r"checkout|payment|charge|stripe|promo|cart|conversion|order|revenue|billing",
     ("stripe", "amplitude", "mixpanel", "posthog", "zendesk"), "checkout & revenue impact"),
    (r"customer|ticket|support|complaint|feedback|chat|abandon",
     ("zendesk", "intercom", "slack", "teams"), "customer voice"),
    (r"metric|funnel|event|users|affected|impact|how many|count|rate|drop",
     ("amplitude", "mixpanel", "posthog", "stripe"), "behavioral telemetry"),
    (r"issue|ticket|story|task|backlog|sprint",
     ("jira", "linear", "github", "gitlab"), "work tracking"),
    (r"doc|postmortem|runbook|wiki|page|spec",
     ("confluence", "notion", "gdrive"), "documentation"),
    (r"design|figma|ui|ux|component",
     ("figma", "notion"), "design artifacts"),
)

_TELEMETRY = frozenset({"amplitude", "mixpanel", "posthog", "stripe"})
_ERRORS = frozenset({"sentry", "datadog"})
_CHANGES = frozenset({"github", "gitlab", "linear"})


def _top_streams(kg, integration, scope_signals, limit=4):
    ctr = Counter()
    pool = kg.signals_for_integration(integration) & (scope_signals or set())
    if len(pool) < 3:
        pool = kg.signals_for_integration(integration)
    for sid in pool:
        s = kg.signals.get(sid) or {}
        st = s.get("stream") or "unknown"
        ctr[f"{integration}/{st}"] += 1
    return [k for k, _ in ctr.most_common(limit)]


def plan_integrations(kg, query, query_emb, scope_result, sub_questions=None):
    """Return ranked integration search plan for this investigation."""
    scores = Counter()
    reasons = defaultdict(list)
    scope_signals = scope_result.get("scope_signal_ids") or set()
    named = scope_result.get("named_integration")
    # Phase 3: boost EVERY named tool (slight query-order decay), not just the first
    # one a hardcoded tuple happened to match.
    named_list = (scope_result.get("named_integrations")
                  or ([named] if named else []))
    for pos, n in enumerate(named_list):
        scores[n] += 4.0 - min(pos, 3) * 0.5
        reasons[n].append("named in the question")

    # density of scoped signals per integration
    int_in_scope = Counter()
    for sid in scope_signals:
        ix = (kg.get(sid) or {}).get("integration")
        if ix:
            int_in_scope[ix] += 1
    for ix, cnt in int_in_scope.most_common(12):
        scores[ix] += min(2.5, cnt / max(len(scope_signals), 1) * 8.0)
        if cnt >= 5:
            reasons[ix].append(f"{cnt} records in scoped topics")

    blob = " ".join([query or ""] + list(sub_questions or []))
    for pattern, ints, reason in _INTENT_RULES:
        if re.search(pattern, blob, re.I):
            for rank, ix in enumerate(ints):
                scores[ix] += 2.2 - rank * 0.35
                reasons[ix].append(reason)

    # semantic: query vs best signals per integration (within scope when possible)
    if query_emb is not None:
        for ix in INTEGRATIONS:
            sigs = kg.signals_for_integration(ix)
            if not sigs:
                continue
            scoped = sigs & scope_signals
            pool = scoped if len(scoped) >= 4 else sigs
            ranked = kg.topk_signals(query_emb, k=min(6, len(pool)), restrict=pool)
            if not ranked:
                continue
            avg = sum(c for _, c in ranked) / len(ranked)
            scores[ix] += avg * 2.5
            if avg >= config.SCOPE_MIN_TOPIC_COSINE:
                reasons[ix].append(f"semantic fit ({avg:.2f})")

    ranked = sorted(scores.items(), key=lambda x: -x[1])
    integrations = []
    for ix, sc in ranked:
        if sc < 0.45:
            continue
        integrations.append({
            "integration": ix,
            "score": round(sc, 2),
            "reasons": list(dict.fromkeys(reasons[ix]))[:4],
            "scope_signals": int_in_scope.get(ix, 0),
            "streams": _top_streams(kg, ix, scope_signals),
        })
        if len(integrations) >= config.INTEGRATION_PLAN_TOP:
            break

    primary = integrations[0]["integration"] if integrations else named
    return {
        "primary": primary,
        "named_integration": named,
        "integrations": integrations,
        "telemetry_tools": [p["integration"] for p in integrations if p["integration"] in _TELEMETRY][:4],
        "error_tools": [p["integration"] for p in integrations if p["integration"] in _ERRORS][:3],
        "change_tools": [p["integration"] for p in integrations if p["integration"] in _CHANGES][:3],
        "voice_tools": [p["integration"] for p in integrations
                        if p["integration"] in ("zendesk", "intercom", "slack", "teams")][:3],
    }


def format_plan_cot(plan):
    """One-line human summary for the timeline card."""
    if not plan or not plan.get("integrations"):
        return "No integration priority map — will search globally."
    top = plan["integrations"][:4]
    parts = [f"{p['integration']} ({', '.join(p['reasons'][:2]) or 'in scope'})" for p in top]
    return "Search priority: " + " → ".join(parts) + "."
