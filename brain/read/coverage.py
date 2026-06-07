"""coverage.py — the Coverage Ledger + per-integration quota for Traversal V2 (Phase 1).

The deepest audited gap (A5: ~96-98% recall leak; A1: 5 sources dropped SILENTLY) is that
the read path has no coverage self-check. This makes coverage a first-class, deterministic,
MEASURED property: after the wide gather, prove every priority source/entity was reached —
or record the gap EXPLICITLY. Pure code, no LLM, never raises. Read-only.

  build_ledger(kg, candidate_ids, survivor_ids, plan) -> ledger dict (the falsifiable proof)
  per_integration_quota(kg, node_ids, ml, base_ids, quota, cap) -> jury ids (SUPERSET of base)

Both are additive and gated on config.TRAVERSAL_V2 at the call site; with the flag off they
are never invoked, so the frozen read path is byte-identical.
"""
from .. import config


def _integration_of(kg, sid):
    """The integration that produced a signal node (defensive across signal/node stores)."""
    return ((kg.signals.get(sid, {}) or {}).get("integration")
            or (kg.get(sid) or {}).get("integration"))


def _required_integrations(plan):
    """The priority tools the answer SHOULD cover, from integration_plan — deduped + ordered
    (named tool first, then change/error/telemetry/voice, then any ranked contributor)."""
    if not plan:
        return []
    req, seen = [], set()
    named = plan.get("named_integration")
    if named and named not in seen:
        seen.add(named); req.append(named)
    for key in ("change_tools", "error_tools", "telemetry_tools", "voice_tools"):
        for v in (plan.get(key) or []):
            if v and v not in seen:
                seen.add(v); req.append(v)
    for p in (plan.get("integrations") or []):
        v = p.get("integration") if isinstance(p, dict) else None
        if v and v not in seen:
            seen.add(v); req.append(v)
    return req


def build_ledger(kg, candidate_ids, survivor_ids, plan=None):
    """Per-integration coverage with an EXPLICIT gap list — the 'nothing relevant was
    silently dropped' record. Deterministic; tolerant of any missing input."""
    cand_by_int, surv_by_int = {}, {}
    for sid in (candidate_ids or []):
        ix = _integration_of(kg, sid)
        if ix:
            cand_by_int[ix] = cand_by_int.get(ix, 0) + 1
    surv_set = set(survivor_ids or [])
    for sid in surv_set:
        ix = _integration_of(kg, sid)
        if ix:
            surv_by_int[ix] = surv_by_int.get(ix, 0) + 1

    required = _required_integrations(plan)
    total_integrations = len({s.get("integration") for s in kg.signals.values()
                              if s.get("integration")}) or 18

    gaps = []
    for ix in required:
        c, s = cand_by_int.get(ix, 0), surv_by_int.get(ix, 0)
        if c == 0:
            gaps.append({"integration": ix, "kind": "no_candidates",
                         "note": "priority source — 0 candidates gathered"})
        elif s == 0:
            gaps.append({"integration": ix, "kind": "no_survivors",
                         "note": f"{c} candidate(s) gathered, none grounded"})

    return {
        "candidates_by_integration": dict(sorted(cand_by_int.items(), key=lambda kv: -kv[1])),
        "survivors_by_integration": dict(sorted(surv_by_int.items(), key=lambda kv: -kv[1])),
        "required_integrations": required,
        "diversity": len(surv_by_int),            # distinct INTEGRATIONS in the grounded answer
        # WS8 (audit #4c): DISTINCT findings — echoes of the same canned sentence across many
        # records are NOT independent corroboration; this is the honest "how many distinct things"
        # count behind the integration breadth.
        "distinct_content": _distinct_content(kg, surv_set),
        "candidate_diversity": len(cand_by_int),  # distinct sources gathered
        "integrations_total": total_integrations,
        "n_candidates": len(candidate_ids or []),
        "n_survivors": len(surv_set),
        "gaps": gaps,                             # EXPLICIT — assert_coverage requires a list
        "diversity_ok": len(gaps) == 0,
    }


def _distinct_content(kg, survivor_ids):
    """Count DISTINCT findings among survivors — dedupe near-identical text so an echoed canned
    sentence ('checkout success fell 92→61…') repeated across records counts ONCE, not N times.
    Coarse alnum fingerprint of the first chars; never raises."""
    seen = set()
    sigs = getattr(kg, "signals", {}) or {}
    for sid in (survivor_ids or []):
        s = sigs.get(sid, {}) or {}
        try:
            txt = (s.get("normalized_text") or kg.label(sid) or "").strip().lower()
        except Exception:
            txt = ""
        fp = "".join(ch for ch in txt if ch.isalnum())[:60]
        if fp:
            seen.add(fp)
    return len(seen)


def per_integration_quota(kg, node_ids, ml, base_ids, quota, cap):
    """Guarantee per-source representation in the jury pool: keep `base_ids`, then ADD each
    integration's top-`quota` candidates by ml score (anti-monopoly — a flooded telemetry
    source can't crowd out a thin narrative one). STRICT SUPERSET of base_ids (only adds);
    the reduce gate still decides survivors. Capped at `cap` total additions+base to bound
    jury cost. Returns ids in `node_ids` order (deterministic)."""
    base = set(base_ids or [])
    if not node_ids:
        return list(base_ids or [])
    by_int = {}
    for nid in node_ids:
        ix = _integration_of(kg, nid)
        if ix:
            by_int.setdefault(ix, []).append(nid)
    for ix in by_int:
        by_int[ix].sort(key=lambda n: -ml.get(n, 0.0))
    chosen = set(base)
    room = max(0, cap - len(chosen))
    for rank in range(max(0, quota)):
        if room <= 0:
            break
        for ids in by_int.values():
            if rank < len(ids):
                nid = ids[rank]
                if nid not in chosen:
                    chosen.add(nid)
                    room -= 1
                    if room <= 0:
                        break
    return [nid for nid in node_ids if nid in chosen]
