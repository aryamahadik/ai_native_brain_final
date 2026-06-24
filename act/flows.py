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
