"""initiatives — per-workspace Initiative entities, created from a completed investigation.

Thin re-export of initiatives.store (matches the products / activity package style).
"""
from .store import (  # noqa: F401
    TYPES, CATEGORIES, IMPACTS, STAGES, CONFIDENCE,
    ensure_schema,
    create_from_investigation,
    derive_identify,
    list_initiatives,
    list_with_counts,
    get_initiative,
    find_by_thread,
    update_initiative,
    set_hypotheses,
    set_solutions,
    set_solutions_src,
    set_current_solution,
    set_decide_proceeded,
    remove_solution,
    dismiss_solution_signal,
    add_solution,
    attach_signal_to_solution,
    detach_signal_from_solution,
    apply_file_update,
    add_signal_hypothesis,
    bump_hypothesis_evidence,
    remove_signal,
    remove_signal_from_hypotheses,
    append_validate_graph_signal,
    remove_validate_graph_signal,
    delete_initiative,
)
from . import files  # noqa: F401 — per-initiative attached files stored as Notion-like pages
