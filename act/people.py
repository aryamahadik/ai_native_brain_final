"""act.people — earliest-start computation + role-fit skill ranking + AI profile-fit.

Earliest-start is GROUNDED (real workload + real OOO) and never hallucinated. Skill ranking is role-prior +
Act-history (day-1 reality: a fresh workspace KG is empty, so role is the honest primary signal). The KG
attribution bonus is an OPEN SEAM (activates only when a workspace KG exists).

AI PROFILE-FIT (`_ai_fit`): scores how well a person's SELF-WRITTEN profile (role/title/bio) matches THIS
task (title + description) as a 0-10 confidence, so a reporter/owner sees who's the best fit — the same
"relationship score /10" idea the Initiatives correlations use. It's a cheap cached LLM judge: temp=0 +
a sha1 disk cache keyed on (profile, task) is the determinism guard (hosted models aren't byte-reproducible
even at temp=0), and it degrades gracefully to the deterministic role-fit when there's no bio / the LLM is
unreachable — never blocking assignment.
"""

import os
import json
import hashlib
from concurrent.futures import ThreadPoolExecutor

from . import store, scheduler, availability

_FIT_CACHE_DIR = os.path.expanduser("~/.cache/atmos_kg")


def _norm(s):
    return " ".join((s or "").split()).strip()


def _mid(m):
    """Member id — teamApi rows carry `user_id`; normalized persons carry `id`. Accept either."""
    return m.get("id") or m.get("user_id")


def _profile_text(m):
    """The person's self-description for the AI judge: name · role · title · bio (whatever they've filled)."""
    parts = [m.get("name") or "", m.get("role") or "", m.get("title") or "", m.get("bio") or ""]
    return " · ".join(p for p in (_norm(x) for x in parts) if p)


def _task_text(task):
    parts = [task.get("title") or "", task.get("description") or "",
             (f"work type: {task.get('flow')}" if task.get("flow") else "")]
    return "\n".join(p for p in (_norm(x) for x in parts) if p)


_FIT_SYS = (
    "You rate how well a PERSON fits a work TASK, judging their self-written profile (role, title, bio) "
    "against the task's domain and the work it needs. Return ONLY JSON: "
    '{"score": <integer 0-10>, "reason": "<max 12 words, why they do or do not fit>"}. '
    "Scale: 9-10 = clear expert match (their stated skills/domain directly cover this work); "
    "6-8 = strong, has most of the needed background; 4-5 = partial or ADJACENT fit (some relevant context "
    "but not the core skill — e.g. a PM or founder on an engineering task understands the product but not "
    "the implementation); 2-3 = weak overlap; 0-1 = genuinely unrelated. Give partial credit for adjacent "
    "and leadership relevance — reserve 0-1 for truly irrelevant profiles, not merely non-specialist ones. "
    "Judge on substance, not seniority or wording; if the profile is thin, score around the middle, not zero."
)


def _fit_cache_path(profile_text, task_text):
    h = hashlib.sha1(f"v2||{profile_text[:1200]}||{task_text[:1600]}".encode("utf-8")).hexdigest()
    return os.path.join(_FIT_CACHE_DIR, f"actfit_{h}.json")


def _ai_fit(profile_text, task_text):
    """AI person→task fit as (score 0-10 float, reason str), or None to fall back to role-fit.
    Deterministic via a sha1 disk cache on (profile, task); the LLM is a cheap json judge (Mistral 3B)."""
    profile_text, task_text = _norm(profile_text), _norm(task_text)
    if len(profile_text) < 3 or len(task_text) < 5:
        return None
    path = _fit_cache_path(profile_text, task_text)
    try:
        with open(path) as f:
            c = json.load(f)
            return float(c["score"]), str(c.get("reason") or "")
    except Exception:
        pass
    try:
        from brain.read import llm
        from brain import config
        user = (f"PERSON PROFILE:\n{profile_text[:1200]}\n\n"
                f"TASK:\n{task_text[:1600]}\n\nHow well does this person fit this task?")
        obj = llm.complete_safe(user, model=config.JURY_MODEL, system=_FIT_SYS,
                                json_mode=True, max_tokens=160, default=None)
    except Exception:
        return None
    if not isinstance(obj, dict) or obj.get("score") is None:
        return None
    try:
        score = max(0.0, min(10.0, round(float(obj["score"]), 1)))
    except (TypeError, ValueError):
        return None
    reason = _norm(str(obj.get("reason") or ""))[:140]
    try:
        os.makedirs(_FIT_CACHE_DIR, exist_ok=True)
        with open(path, "w") as f:
            json.dump({"score": score, "reason": reason}, f)
    except Exception:
        pass
    return score, reason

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
    """Rank teammates best→worst for a task with an AI PROFILE-FIT score (0-10) + one-line reason, plus an
    earliest-start hint. members = [{id|user_id,name,email,avatar,role,title,bio}]; task = {flow,dev_hours,
    title,description}. Each candidate carries: `fit` (0-10, the headline confidence), `fit_reason`,
    `fit_basis` ('ai' when the profile was AI-judged against the task text, else 'role'), and `score` (the
    0-1 role-fit, kept for compatibility). AI-judged members are scored in parallel + cached; when a task has
    no text or a member has no bio/title we fall back to deterministic role-fit mapped onto the same 0-10
    scale, so ranking always works and never blocks assignment."""
    flow = task.get("flow") or "tech"
    hours = task.get("dev_hours") or 0
    members = members or []
    task_text = _task_text(task)
    # AI-score only when the task carries real TITLE/DESCRIPTION content (not just a bare flow) — otherwise
    # there's nothing to judge a profile against, so fall back to the honest role-fit.
    have_task_text = len(_norm((task.get("title") or "") + " " + (task.get("description") or ""))) >= 8

    # AI profile-fit — only members with a real self-description, judged against the task text, in parallel.
    ai_by_id = {}
    if have_task_text and members:
        def _score(m):
            has_desc = bool(_norm(m.get("title") or "") or _norm(m.get("bio") or ""))
            if not has_desc:
                return (_mid(m), None)
            return (_mid(m), _ai_fit(_profile_text(m), task_text))
        try:
            with ThreadPoolExecutor(max_workers=6) as ex:
                for mid, res in ex.map(_score, members):
                    if res:
                        ai_by_id[mid] = res
        except Exception:
            ai_by_id = {}

    out, any_ai = [], False
    for m in members:
        mid = _mid(m)
        role_fit = _role_fit(m, flow)                       # 0-1 deterministic prior
        # earliest-start / schedule is NO LONGER shown in the picker (it's AI-fit-only now), so skip the
        # per-member scheduling computation entirely — that N× calendar/schedule walk was the main source
        # of the "assignee/config dropdown is slow" latency. Left as {} for backward-compatible callers.
        es = {}
        ai = ai_by_id.get(mid)
        if ai:
            fit, reason, basis = ai[0], ai[1] or "Profile fits this task.", "ai"
            any_ai = True
        else:
            fit = round(role_fit * 10, 1)                   # map role-fit onto the same /10 scale
            reason = f"{(m.get('role') or 'Member').title()} · role fit for {flow} work"
            basis = "role"
        out.append({
            "id": mid, "name": m.get("name"), "email": m.get("email"),
            "avatar": m.get("avatar"), "role": m.get("role"), "title": m.get("title"),
            "score": role_fit,          # 0-1 role prior (kept for compatibility)
            "fit": fit,                 # 0-10 headline confidence (AI or role-mapped)
            "fit_reason": reason,
            "fit_basis": basis,
            "why": reason,
            "earliest": es,
        })
    out.sort(key=lambda r: (-(r.get("fit") or 0), r.get("name") or ""))
    return {
        "candidates": out,
        "basis": "ai" if any_ai else "role",
        "note": ("Ranked by AI profile-fit to this task."
                 if any_ai else "Ranked by role fit — add a profile bio for a sharper AI match."),
    }
