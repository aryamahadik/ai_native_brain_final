"""act.flows — the THREE rigid flow state machines + cross-state flags.

No custom workflows. Exactly three flows, chosen per task:
  Tech    : todo → in_progress → in_review → merged → verifying → done
  Non-tech: todo → in_progress → done
  Design  : todo → in_progress → in_review → approved → done

Cross-state flags (orthogonal overlay on ANY flow, NOT status values):
  blocked · blocked_in_progress · canceled

`LEGAL[flow][from] = {allowed to-states}`. `transition()`/auto-bug live in act/engine.py; this module is
pure data + small pure helpers so the frontend (via /api/act/meta) and the engine read ONE source of truth.
"""

FLOWS = ("tech", "nontech", "design")
CROSS_FLAGS = ("blocked", "blocked_in_progress", "canceled")

# Ordered columns per flow (drives the board column-set + the wizard).
COLUMNS = {
    "tech":    ["todo", "in_progress", "in_review", "merged", "verifying", "done"],
    "nontech": ["todo", "in_progress", "done"],
    "design":  ["todo", "in_progress", "in_review", "approved", "done"],
}

# Human labels for each status.
STATUS_LABEL = {
    "todo": "To Do", "in_progress": "In Progress", "in_review": "In Review",
    "merged": "Merged", "verifying": "Verifying", "approved": "Approved", "done": "Done",
}

# Which transitions happen AUTOMATICALLY off incoming git/Sentry signals (the OPEN-SEAM intake), vs MANUAL.
# Tech's git-driven transitions are auto; everything else is a manual tap. (autostate is wired later.)
AUTO_TRANSITIONS = {
    "tech": {
        ("todo", "in_progress"): "git_branch",
        ("in_progress", "in_review"): "pr_open",
        ("in_review", "merged"): "pr_merge",
        ("merged", "verifying"): "engine",       # the engine opens the gate the moment a PR merges
        ("verifying", "done"): "gate_clear",
        ("verifying", "in_progress"): "bounce",
    },
}

LEGAL = {
    "tech": {
        "todo":        {"in_progress", "canceled"},
        "in_progress": {"in_review", "todo", "canceled"},
        "in_review":   {"merged", "in_progress", "canceled"},   # changes requested → back to in_progress
        "merged":      {"verifying"},                            # merge ≠ done
        "verifying":   {"done", "in_progress"},                  # gate clear → done; bounce → in_progress
        "done":        {"verifying"},                            # a late bug re-opens → verifying (never stays Done)
    },
    "nontech": {
        "todo":        {"in_progress", "canceled"},
        "in_progress": {"done", "todo", "canceled"},
        "done":        {"in_progress"},
    },
    "design": {
        "todo":        {"in_progress", "canceled"},
        "in_progress": {"in_review", "todo", "canceled"},
        "in_review":   {"approved", "in_progress", "canceled"},
        "approved":    {"done", "in_review"},
        "done":        {"approved"},
    },
}

# The status that counts as "actively being worked" (drives actual_hours accrual + the Gantt in-flight grow).
RUNNING = {"in_progress", "in_review", "merged", "verifying"}


def columns_for(flow):
    return COLUMNS.get(flow, COLUMNS["tech"])


def is_legal(flow, frm, to):
    return to in LEGAL.get(flow, {}).get(frm, set())


def is_auto(flow, frm, to):
    return (frm, to) in AUTO_TRANSITIONS.get(flow, {})


def terminal_for(flow):
    return "done"


def flow_spec():
    """Everything the frontend needs to render the three flows consistently."""
    return {
        "flows": list(FLOWS),
        "columns": COLUMNS,
        "status_label": STATUS_LABEL,
        "cross_flags": list(CROSS_FLAGS),
        "auto": {f: [list(k) for k in d.keys()] for f, d in AUTO_TRANSITIONS.items()},
    }


# ═══════════════════════════════════════════════════════════════════════════════════
# WORKFLOW BRIDGE — the product-editable "workflow" spec ⇄ the built-in act flows.
#
# A WORKFLOW is the board's rule set: `stages` (states) + `transitions` (directed arrows).
# The three built-in flows are exposed AS workflows so the board + engine consume ONE shape.
# Product-custom workflows (from the Settings canvas editor) use the identical shape.
#
# `role` ∈ start|active|review|merged|verifying|done|none — the SEMANTIC hook the engine keys
# on (never a literal id), so a custom workflow with no `verifying`/`merged` role simply gets
# no git/QA gate and behaves as a plain manual state machine (exactly what we want).
# ═══════════════════════════════════════════════════════════════════════════════════

# state → role for each built-in flow (reproduces the current engine behavior byte-for-byte).
BUILTIN_ROLES = {
    "tech":    {"todo": "start", "in_progress": "active", "in_review": "review",
                "merged": "merged", "verifying": "verifying", "done": "done"},
    "design":  {"todo": "start", "in_progress": "active", "in_review": "review",
                "approved": "active", "done": "done"},
    "nontech": {"todo": "start", "in_progress": "active", "done": "done"},
}
_BUILTIN_NAME = {"tech": "Engineering", "design": "Design", "nontech": "Content"}
_BUILTIN_ICON = {"tech": "layers", "design": "spark", "nontech": "file"}


def cat_for_role(role):
    return "todo" if role == "start" else ("done" if role == "done" else "active")


def builtin_workflow(flow):
    """The built-in flow rendered as a workflow dict (stages + transitions + roles + canvas coords).
    Its state ids ARE the act status enum, so existing tasks are valid without any migration."""
    flow = flow if flow in FLOWS else "nontech"
    cols = COLUMNS[flow]
    roles = BUILTIN_ROLES[flow]
    stages = []
    for i, c in enumerate(cols):
        role = roles.get(c, "active")
        nxt = sorted(d for d in LEGAL.get(flow, {}).get(c, set()) if d in cols)
        stages.append({"id": c, "name": STATUS_LABEL.get(c, c), "cat": cat_for_role(role),
                       "role": role, "x": 40 + i * 190, "y": 140, "next": nxt})
    transitions = []
    for c in cols:
        for d in sorted(LEGAL.get(flow, {}).get(c, set())):
            if d in cols:
                transitions.append({"id": f"{c}__{d}", "src": c, "dst": d, "auto": None})
    return {"id": f"builtin_{flow}", "name": _BUILTIN_NAME[flow], "type": flow,
            "icon": _BUILTIN_ICON[flow], "desc": "", "tag": _BUILTIN_NAME[flow],
            "official": True, "active": True, "builtin": True,
            "initial": cols[0], "stages": stages, "transitions": transitions}


def builtin_workflows():
    return [builtin_workflow(f) for f in FLOWS]


# ── workflow accessors (engine + resolver read these; never a literal status) ────
def wf_stages(wf):
    return wf.get("stages") or []


def wf_initial(wf):
    if wf.get("initial"):
        return wf["initial"]
    st = wf_stages(wf)
    return st[0]["id"] if st else "todo"


def wf_state(wf, sid):
    for s in wf_stages(wf):
        if s.get("id") == sid:
            return s
    return None


def wf_role(wf, sid):
    """Semantic role of a state. Explicit `role` wins; else derive (custom workflows): the initial
    state is `start`, a `cat=='done'` state is `done`, everything else is `active`."""
    s = wf_state(wf, sid)
    if not s:
        return "none"
    if s.get("role"):
        return s["role"]
    if sid == wf_initial(wf):
        return "start"
    if s.get("cat") == "done":
        return "done"
    return "active"


def wf_transitions(wf):
    t = wf.get("transitions")
    if isinstance(t, list) and t:
        return t
    # legacy workflow with only `next[]` → derive edges
    out = []
    for s in wf_stages(wf):
        for d in (s.get("next") or []):
            out.append({"id": f"{s['id']}__{d}", "src": s["id"], "dst": d, "auto": None})
    return out


def wf_is_legal(wf, frm, to):
    return any(e.get("src") == frm and e.get("dst") == to for e in wf_transitions(wf))


def wf_next_states(wf, frm):
    return [e["dst"] for e in wf_transitions(wf) if e.get("src") == frm]


def wf_done_states(wf):
    return {s["id"] for s in wf_stages(wf)
            if wf_role(wf, s["id"]) == "done" or s.get("cat") == "done"}


def wf_status_label(wf, sid):
    s = wf_state(wf, sid)
    return s["name"] if s else STATUS_LABEL.get(sid, sid)


def wf_has_state(wf, sid):
    return wf_state(wf, sid) is not None
