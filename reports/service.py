"""service.py — load an initiative, assemble its report, persist it.

The thin orchestration layer between the server endpoints and the pure `build.py`
assembler. All functions accept an explicit `target` (the workspace DB) so they work
from a background thread (outside the request contextvar) — pass the db resolved in the
request context; when None, initiatives.store resolves the active workspace itself.

`store=True` writes the assembled report onto the initiative via initiatives.set_report.

CONCURRENCY: a PER-INITIATIVE lock spans the WHOLE read-prior → build → persist sequence,
so two overlapping builds for the same initiative (e.g. the auto-build's narrative-enrich
thread vs. a user "Update report") can't read the same prior snapshot and clobber each
other's write. Each build reads the freshest prior under the lock — no lost update, and
the version advances correctly. (Distinct from initiatives.store._update_lock, which only
serializes the final DB write; this lock also covers the slow narrative LLM call.)
"""

import threading

import initiatives
from .build import build_report

_build_locks = {}
_build_locks_guard = threading.Lock()


def _lock_for(iid):
    with _build_locks_guard:
        lk = _build_locks.get(iid)
        if lk is None:
            lk = threading.Lock()
            _build_locks[iid] = lk
        return lk


def _load(iid, initiative=None, target=None):
    if isinstance(initiative, dict) and initiative.get("id"):
        return initiative
    try:
        return initiatives.get_initiative(iid, target=target, detail=True)
    except Exception as e:
        print("[reports.service] load initiative failed:", e)
        return None


def build_for_initiative(iid, initiative=None, frozen_result=None, target=None,
                         with_narrative=True, store=True, new_revision=False):
    """Assemble (and by default persist) the report for `iid`, atomically per-initiative.

    frozen_result — the completed investigation result (available only at create time).
                    On a later regenerate it's None and the FROZEN investigation half is
                    reused from the initiative's prior report.
    new_revision  — True only for an explicit user "Update report" (bumps the version).
    Returns the report dict, or None if the initiative can't be loaded.
    """
    if not iid:
        return None
    with _lock_for(iid):
        # NB: when `initiative` is passed we still trust it as the prior source ONLY for the
        # create-time sync build (no prior report yet); every other path passes initiative=None
        # so we re-read the freshest doc + its latest stored report under the lock.
        it = _load(iid, initiative, target)
        if not it:
            return None
        prior = it.get("report") if isinstance(it.get("report"), dict) else None
        report = build_report(it, frozen_result=frozen_result, prior_report=prior,
                              with_narrative=with_narrative, target=target, new_revision=new_revision)
        if store:
            try:
                fresh = initiatives.set_report(iid, report, target=target)
                if isinstance(fresh, dict) and isinstance(fresh.get("report"), dict):
                    return fresh["report"]
            except Exception as e:
                print("[reports.service] persist failed:", e)
        return report


def regenerate(iid, target=None, with_narrative=True):
    """"Update report" — rebuild the LIVE initiative sections (solutions/hypotheses/
    clusters/measure/…) from the CURRENT doc state while REUSING the frozen investigation
    half, bump the version, re-run the narrative, and persist. Returns the fresh report."""
    return build_for_initiative(iid, frozen_result=None, target=target,
                                with_narrative=with_narrative, store=True, new_revision=True)


def get_report(iid, target=None):
    """The stored report ({} if none). Cheap read (no build)."""
    try:
        return initiatives.get_report(iid, target=target) or {}
    except Exception as e:
        print("[reports.service] get_report failed:", e)
        return {}


def ensure_report(iid, target=None, frozen_result=None, with_narrative=True):
    """Return the stored report; if the initiative has none yet (background build not done,
    or a legacy initiative), build it lazily, persist, and return it. Never raises."""
    it = _load(iid, None, target)
    if not it:
        return None
    rep = it.get("report") if isinstance(it.get("report"), dict) else {}
    if (rep.get("spec") or {}).get("sections"):
        return rep
    return build_for_initiative(iid, initiative=it, frozen_result=frozen_result,
                                target=target, with_narrative=with_narrative, store=True)
