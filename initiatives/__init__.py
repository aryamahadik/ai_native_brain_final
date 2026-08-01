"""initiatives — per-workspace Initiative entities, created from a completed investigation.

Thin re-export of initiatives.store (matches the products / activity package style).
"""
from .store import (  # noqa: F401
    TYPES, CATEGORIES, IMPACTS, STAGES, CONFIDENCE, BUILD_STATUSES,
    ensure_schema,
    create_from_investigation,
    create_pending,
    set_build_status,
    set_build_input,
    get_build_status,
    request_build_cancel,
    mark_build_cancelled,
    fail_build,
    finish_build,
    list_stale_builds,
    bump_build_attempt,
    derive_identify,
    signal_meta,
    list_initiatives,
    list_with_counts,
    get_initiative,
    find_by_thread,
    find_all_by_thread,
    update_initiative,
    set_post_routed_version,
    advance_stage,
    set_effective_confidence,
    refresh_identify,
    set_report,
    get_report,
    set_hypotheses,
    set_solutions,
    set_solutions_src,
    set_current_solution,
    # The MULTI-SELECT writer. It was defined in .store but never re-exported here, so
    # server.py's `initiatives.set_selected_solutions(iid, want)` in the /solutions/select-set
    # endpoint raised AttributeError — swallowed by that endpoint's blanket `except Exception:
    # return _err(e)`. The PM's solution set therefore NEVER persisted: the checkboxes cleared on
    # every reload ("the selected solution is gone") and Act only ever saw the single
    # current_solution_id ("only one solution goes to Act").
    set_selected_solutions,
    remove_solution,
    dismiss_solution_signal,
    add_solution,
    attach_signal_to_solution,
    detach_signal_from_solution,
    purge_post_creation_solution_artifacts,
    purge_post_creation_hypothesis_artifacts,
    record_post_hypothesis_evidence,
    promote_post_signal_hypothesis,
    demote_post_signal_hypothesis,
    apply_file_update,
    add_signal_hypothesis,
    remove_hypothesis,
    bump_hypothesis_evidence,
    remove_signal,
    remove_signal_from_hypotheses,
    append_validate_graph_signal,
    remove_validate_graph_signal,
    delete_initiative,
    lock_measure,
    unlock_measure,
    set_measure_status,
    add_measure_snapshot,
)
from . import context  # noqa: F401 — the initiative's own record as an optional LLM context block
from . import files  # noqa: F401 — per-initiative attached files stored as Notion-like pages
from . import from_docs  # noqa: F401 — attached documents → an investigation-shaped, grounded result
from . import launches  # noqa: F401 — DELIVERY → Launches aggregation (post-ship outcome metrics)
from .launches import build_launches  # noqa: F401
