"""actions.py — tool-aware Action chips for the report (primary + per-section).

OWNER: actions agent.

Reads `result.integration_plan` (primary, change_tools, error_tools, voice_tools,
telemetry_tools, named_integration) plus the assembled artifacts (evidence_chain,
timeline, graph_chains, subgraph) to propose GROUNDED, deterministic next steps and
maps them to `{primary:[Action], section_actions:{section_id:[Action]}}`.

Hard rules (per AGENT_BRIEF):
- Grounded only — every value traces to a real field of `result`. Nothing invented.
  When the data isn't there, the action is omitted (return None / skip).
- Deterministic — pure code, no LLM / network / randomness / Date.now().
- Tool-aware + scoped — only emit an action whose target tool is actually in scope
  (the same scope set the composer computes from integration_plan). A change action is
  only offered when there's a change tool to target.

Shapes come from contract.action(). The section IDs below match sections.py exactly.
"""

from . import contract as C

# Order of preference for the tool that should OWN a remediation/incident ticket.
# These are the "change_tools" candidates per the brief (work-item trackers).
_CHANGE_PREFERENCE = ("jira", "linear", "github", "gitlab")


def _scoped_tools(result):
    """The set of integration names in scope for THIS investigation.

    Mirrors composer._scoped_tools so "only emit actions whose target tool is scoped"
    is evaluated against the same universe: plan integrations + the four lane tool
    lists + primary + anything that actually surfaced in the subgraph / timeline.
    Pure, never raises.
    """
    result = result or {}
    plan = result.get("integration_plan") or {}
    tools = set()
    for it in C.safe(plan.get("integrations")):
        if isinstance(it, dict) and it.get("integration"):
            tools.add(it["integration"])
    for key in ("telemetry_tools", "error_tools", "change_tools", "voice_tools"):
        for t in C.safe(plan.get(key)):
            if t:
                tools.add(t)
    if plan.get("primary"):
        tools.add(plan["primary"])
    sub = result.get("subgraph") or {}
    for n in C.safe(sub.get("nodes")):
        if isinstance(n, dict) and n.get("integration"):
            tools.add(n["integration"])
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict):
            continue
        src = e.get("source") or ""
        if not isinstance(src, str):
            continue
        head = src.split("/", 1)[0].strip()
        if head and head != "entity (agent-found)" and "(" not in head:
            tools.add(head)
    return tools


def _first_change_tool(result, scoped):
    """First available, in-scope change tool (jira → linear → github → gitlab).

    Prefers integration_plan.change_tools (the read path's own classification), in the
    brief's stated priority; falls back to any change-preference tool that is scoped.
    Returns the tool name or None when no change tool is in scope (→ no change action).
    """
    plan = result.get("integration_plan") or {}
    declared = [t for t in C.safe(plan.get("change_tools")) if t]
    # Honor the brief's jira>linear>github ordering across the declared change tools.
    for cand in _CHANGE_PREFERENCE:
        if cand in declared and cand in scoped:
            return cand
    # Any other declared change tool that's in scope (still grounded — it's the plan's).
    for t in declared:
        if t in scoped:
            return t
    return None


def _deploy_markers(result, scoped):
    """Change-tool timeline events → [{at,label,id,source}] (grounded deploy nodes).

    A timeline event qualifies when its source integration ∈ change_tools AND that tool
    is in scope. These are the nodes a "Rollback" action targets. [] when none.
    """
    plan = result.get("integration_plan") or {}
    change_tools = set(t for t in C.safe(plan.get("change_tools")) if t and t in scoped)
    if not change_tools:
        return []
    out = []
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict) or not e.get("time"):
            continue
        src = e.get("source") or ""
        if not isinstance(src, str):
            continue
        head = src.split("/", 1)[0].strip()
        if head in change_tools:
            out.append({
                "at": e.get("time"),
                "label": C._clean(e.get("label")),
                "id": e.get("id"),
                "source": e.get("source"),
            })
    return out


def _first_evidence_record(result):
    """The first evidence_chain row that points at a real node (cite + node_id).

    Grounds the evidence-section "open record" tertiary action — without a node_id there
    is nothing to open, so this returns None and the action is skipped.
    """
    for row in C.safe(result.get("evidence_chain")):
        if isinstance(row, dict) and row.get("node_id") and row.get("cite"):
            return row
    return None


def build_actions(result) -> dict:
    """Return {primary:[Action], section_actions:{section_id:[Action]}}.

    Tool-aware from integration_plan; every emitted action is grounded in a real field of
    `result` and targets only an in-scope tool. Deterministic.
    """
    result = result or {}
    plan = result.get("integration_plan") or {}
    scoped = _scoped_tools(result)

    primary_actions = []
    section_actions = {}

    # ── PRIMARY — "Create incident ticket" in the first in-scope change tool ──────
    change_tool = _first_change_tool(result, scoped)
    if change_tool:
        primary_actions.append(C.action(
            "act-create-incident",
            f"Create incident ticket in {change_tool}",
            "primary", target=change_tool, icon="ticket",
        ))

    # ── SECONDARY — export / share / re-run (always grounded in this report) ─────
    # These act on the report artifact itself (no external tool target), so they are
    # always available regardless of scope.
    primary_actions.append(C.action(
        "act-export", "Export report", "secondary", target=None, icon="download"))
    primary_actions.append(C.action(
        "act-share", "Share report", "secondary", target=None, icon="share"))
    _route = result.get("route")
    if isinstance(_route, str) and _route.strip().lower() == "investigation":
        primary_actions.append(C.action(
            "act-rerun", "Re-run investigation", "secondary", target=None, icon="refresh"))

    # ── TERTIARY (per section) ──────────────────────────────────────────────────

    # Evidence section → "Open record" for the first cited, node-backed claim.
    ev_row = _first_evidence_record(result)
    if ev_row is not None:
        # Target the integration the cited node lives on, when we can resolve it from
        # the subgraph (keeps the action tool-aware + scope-checked); else target the id.
        node_id = ev_row.get("node_id")
        integration = None
        sub = result.get("subgraph") or {}
        for n in C.safe(sub.get("nodes")):
            if isinstance(n, dict) and n.get("id") == node_id and n.get("integration"):
                integration = n.get("integration")
                break
        # Only attach when the owning tool is in scope (or unknown → still openable by id).
        if integration is None or integration in scoped:
            section_actions["evidence"] = [C.action(
                "act-open-record",
                f"Open {ev_row.get('cite')} record",
                "tertiary", target=node_id, icon="external",
            )]

    # Timeline & Causal sections → "Rollback {change_tool}" (danger) on a deploy node,
    # only when there IS an in-scope change tool and a real change-tool timeline event.
    deploy_nodes = _deploy_markers(result, scoped)
    if change_tool and deploy_nodes:
        target_node = deploy_nodes[0]
        rollback = C.action(
            "act-rollback",
            f"Roll back {change_tool} deploy",
            "danger", target=target_node.get("id") or change_tool, icon="rotate-ccw",
        )
        section_actions["timeline"] = [rollback]
        # A distinct id for the causal section so the two chips don't collide downstream.
        section_actions["causal"] = [C.action(
            "act-rollback-causal",
            f"Roll back {change_tool} deploy",
            "danger", target=target_node.get("id") or change_tool, icon="rotate-ccw",
        )]

    # Coverage section → "Filter by {primary}" — narrow the strip to the lead tool,
    # only when that tool is in scope (it always is when present, but check anyway).
    primary_tool = plan.get("primary")
    if primary_tool and primary_tool in scoped:
        section_actions["coverage"] = [C.action(
            "act-filter-tool",
            f"Filter by {primary_tool}",
            "tertiary", target=primary_tool, icon="filter",
        )]

    return {"primary": primary_actions, "section_actions": section_actions}
