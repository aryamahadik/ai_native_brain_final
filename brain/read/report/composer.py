"""composer.py — `compose(result) -> report dict` (the LEAD owns this).

The single public entry point of the R12 Report Composer. Deterministic, pure code, NO
LLM / network / randomness. Given an investigation `result`, it:

  1. classifies the report archetype (incident by default; lookup if route=='lookup'),
  2. builds `ctx` — the shared context every block / territory builder receives,
  3. returns the ReportSpec: {archetype, coverage, sections}.

`ctx` shape (passed to every builder via sections.py):
  {
    "coverage": <coverage dict from coverage.build_coverage>,
    "scoped_tools": set(<integration names that contributed / are in the plan>),
    "deploy_markers": [{"at": ISO, "label": str}, ...],   # change-tool timeline events
    "conf": <confidence dict from contract.conf_from_result>,
    "primary": <integration_plan.primary or None>,
    "named_integration": <integration_plan.named_integration or None>,
    "actions": <{primary:[], section_actions:{}} from actions.build_actions>,
  }

See AGENT_BRIEF.md for the full contract.
"""

from . import contract as C
from .coverage import build_coverage
from .sections import build_sections
from .actions import build_actions


def _classify_archetype(result):
    """Pick the report archetype. incident by default; lookup when route=='lookup'.

    (trend / comparison / entity_profile / proactive are reserved for future routing;
    the current read path emits 'investigation' or 'lookup'.)
    """
    route = result.get("route")
    route = route.strip().lower() if isinstance(route, str) else ""
    if route == "lookup":
        return "lookup"
    return "incident"


def _scoped_tools(result):
    """The set of integration names in scope — union of plan integrations + the lane
    tool lists + any integration seen on a subgraph node / timeline event.

    Used to gate territory sections (error_tools∩scope, 'stripe' scoped, …).
    """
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
    # Also honor anything that actually showed up in the assembled subgraph / timeline.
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
        # source is "integration/stream"
        head = src.split("/", 1)[0].strip()
        if head and head != "entity (agent-found)" and "(" not in head:
            tools.add(head)
    return tools


def _deploy_markers(result):
    """Change-tool timeline events → [{at, label}] for deploy-marker annotation overlays.

    A timeline event qualifies when its source integration ∈ integration_plan.change_tools.
    Returns [] if none (then territories add no annotation). Dates kept ISO here (the
    builders format with fmt_dt); also carries the human label.
    """
    plan = result.get("integration_plan") or {}
    change_tools = set(t for t in C.safe(plan.get("change_tools")) if t)
    if not change_tools:
        return []
    markers = []
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict) or not e.get("time"):
            continue
        src = e.get("source") or ""
        if not isinstance(src, str):
            continue
        head = src.split("/", 1)[0].strip()
        if head in change_tools:
            markers.append({"at": e.get("time"), "label": C._clean(e.get("label"))})
    return markers


def compose(result) -> dict:
    """Turn an investigation `result` into a ReportSpec dict. Pure & deterministic."""
    result = result or {}

    archetype = _classify_archetype(result)
    coverage = build_coverage(result)
    plan = result.get("integration_plan") or {}

    ctx = {
        "coverage": coverage,
        "scoped_tools": _scoped_tools(result),
        "deploy_markers": _deploy_markers(result),
        "conf": C.conf_from_result(result),
        "primary": plan.get("primary"),
        "named_integration": plan.get("named_integration"),
        "actions": build_actions(result),
    }

    sections = build_sections(result, ctx)

    return {
        "archetype": archetype,
        "coverage": coverage,
        "sections": sections,
    }
