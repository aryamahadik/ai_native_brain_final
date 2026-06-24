"""act.people — earliest-start computation + role-fit skill ranking.

Earliest-start is GROUNDED (real workload + real OOO) and never hallucinated. Skill ranking is role-prior +
Act-history (day-1 reality: a fresh workspace KG is empty, so role is the honest primary signal). The KG
attribution bonus is an OPEN SEAM (activates only when a workspace KG exists).
"""
import os

from . import store, scheduler, availability

ROLE_FLOW_FIT = {
    "tech": {"engineer": 1.0, "admin": 0.6, "manager": 0.5, "owner": 0.6, "viewer": 0.2},
    "design": {"engineer": 0.5, "manager": 0.5, "owner": 0.6, "admin": 0.5, "viewer": 0.2},
    "nontech": {"manager": 1.0, "owner": 0.9, "admin": 0.8, "engineer": 0.5, "viewer": 0.3},
}
_TITLE_HINT = {
    "tech": ("engineer", "developer", "dev", "swe", "backend", "frontend", "fullstack", "sde"),
    "design": ("design", "ux", "ui", "product design"),
    "nontech": ("manager", "pm", "product", "ops", "marketing", "lead", "analyst"),
}


def earliest_start(person_id, hours, target=None):
    """The earliest a person can START `hours` of new work, given their open Act workload + OOO/festivals.
    Grounded + fail-open. Returns the date, queued-after, and the OOO spans that push it."""
    hours = max(0.0, float(hours or 0))
    tasks = store.list_workspace_tasks(target)
    mine = [t for t in tasks
            if (t.get("assignee") or {}).get("id") == person_id
            and not (t.get("status") == "done" or "canceled" in (t.get("cross_flags") or []))]
    ends = [scheduler._parse((t.get("sched") or {}).get("planned_ends_at")) for t in mine]
    ends = [e for e in ends if e]
    now = scheduler._now_dt()
    free_from = max(ends + [now]) if ends else now
    busy = availability.build_people_busy([person_id], target).get(person_id, [])
    start = scheduler._next_working_start(free_from)
    end, skipped = scheduler.advance_hours(start, hours, busy)
    ooo = [(s, e, k) for (s, e, k) in skipped if k in ("ooo", "festival")]
    return {
        "person_id": person_id,
        "earliest_start": scheduler._fmt(start),
        "earliest_end": scheduler._fmt(end),
        "workload_tasks": len(mine),
        "queued_after": scheduler._fmt(free_from) if ends else "",
        "ooo_spans": [{"from": scheduler._fmt(scheduler._parse(s)), "to": scheduler._fmt(scheduler._parse(e)),
                       "kind": k} for (s, e, k) in ooo[:4]],
        "note": "Queued after current work" if ends else "Free now",
    }


def _role_fit(member, flow):
    role = (member.get("role") or "member").lower()
    title = (member.get("title") or "").lower()
    fit = ROLE_FLOW_FIT.get(flow, {}).get(role, 0.4)
    for kw in _TITLE_HINT.get(flow, ()):
        if kw in title:
            fit = max(fit, 0.9)
            break
    return round(fit, 2)


def rank_people(members, task, target=None):
    """Deterministic role-fit ranking (honest: 'ranked by role'). Returns members best→worst with a score +
    earliest-start hint. members = [{id,name,email,avatar,role,title}]; task = {flow, dev_hours}."""
    flow = task.get("flow") or "tech"
    hours = task.get("dev_hours") or 0
    out = []
    for m in members or []:
        fit = _role_fit(m, flow)
        es = earliest_start(m.get("id"), hours, target) if m.get("id") else {}
        out.append({
            "id": m.get("id"), "name": m.get("name"), "email": m.get("email"),
            "avatar": m.get("avatar"), "role": m.get("role"), "title": m.get("title"),
            "score": fit,
            "why": f"{(m.get('role') or 'member').title()} · role-fit {int(fit * 100)}% for {flow}",
            "earliest": es,
        })
    out.sort(key=lambda r: (-r["score"], r.get("name") or ""))
    return {"candidates": out, "basis": "role", "note": "Ranked by role-fit (no work history yet)."}
