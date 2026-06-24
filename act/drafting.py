"""act.drafting — draft the task list from the DECIDED initiative's chosen SOLUTION.

The Decide → Act handoff is the chosen solution (statement + detail + attachments). The incoming-data wire is
OPEN: this scaffold is deterministic + grounded (it references the real solution text, invents nothing) and
will get richer when the solution becomes "more structured." An `llm` callable can be injected later to
upgrade the draft without changing the contract.

Honesty: every drafted task carries a `rationale` ("Derived from the chosen solution") and a `dev_hours_meta`
with `source='heuristic'`, `n_similar=0` and a clear label — never a fake "based on N past tasks".
"""
import os
import re

ACT_BASE_HOURS = {"tech": 8, "design": 6, "nontech": 4}

_DESIGN_HINT = re.compile(r"\b(design|ui|ux|mockup|wireframe|layout|visual|prototype)\b", re.I)
_TECH_HINT = re.compile(r"\b(api|endpoint|bug|fix|deploy|service|code|schema|migration|query|backend|frontend|refactor|integration)\b", re.I)


def _trim(s, n=80):
    s = (s or "").strip()
    return (s[: n - 1] + "…") if len(s) > n else s


def _heur_hours(flow, n_integrations=0, is_likely=False):
    base = ACT_BASE_HOURS.get(flow, 6)
    if n_integrations >= 2:
        base = round(base * 1.5)
    if is_likely:
        base = round(base * 1.15)
    return int(base)


def _hours_meta(flow, n_integrations=0):
    h = _heur_hours(flow, n_integrations)
    return h, {"source": "heuristic", "n_similar": 0, "confidence": "low",
               "label": "Estimate — no similar past tasks yet"}


def draft_tasks(initiative, solution, *, llm=None):
    """Return a list of draft task dicts: {title, flow, rationale, dev_hours, dev_hours_meta, derived_from}.
    Deterministic + grounded. `llm` is an OPEN SEAM (unused in v1)."""
    stmt = (solution or {}).get("statement") or initiative.get("name") or "the chosen solution"
    detail = (solution or {}).get("detail") or ""
    snap = initiative.get("snapshot") if isinstance(initiative.get("snapshot"), dict) else {}
    integrations = snap.get("integrations") if isinstance(snap.get("integrations"), list) else []
    n_int = len(integrations)
    blob = f"{stmt} {detail}"
    wants_design = bool(_DESIGN_HINT.search(blob))
    is_tech = bool(_TECH_HINT.search(blob)) or n_int > 0

    short = _trim(stmt, 70)
    steps = []
    # 1. scope / spec (non-tech)
    h, m = _hours_meta("nontech")
    steps.append({"title": f"Scope & spec: {short}", "flow": "nontech",
                  "rationale": "Define acceptance criteria for the chosen solution before building.",
                  "dev_hours": h, "dev_hours_meta": m, "derived_from": "solution"})
    # 2. design (only if the solution touches UI/UX)
    if wants_design:
        h, m = _hours_meta("design")
        steps.append({"title": f"Design: {short}", "flow": "design",
                      "rationale": "The solution involves a UI/UX change.",
                      "dev_hours": h, "dev_hours_meta": m, "derived_from": "solution"})
    # 3. implement (tech)
    h, m = _hours_meta("tech", n_int)
    steps.append({"title": f"Implement: {short}", "flow": "tech",
                  "rationale": "Build the chosen solution" + (f" across {n_int} integration(s)." if n_int else "."),
                  "dev_hours": h, "dev_hours_meta": m, "derived_from": "solution"})
    # 4. tests / QA (tech)
    h, m = _hours_meta("tech")
    steps.append({"title": "Add tests & QA", "flow": "tech",
                  "rationale": "Cover the change with tests so the Verifying gate can confirm it.",
                  "dev_hours": h, "dev_hours_meta": m, "derived_from": "default"})
    # 5. deploy & verify (tech)
    h, m = _hours_meta("tech")
    steps.append({"title": "Deploy & verify", "flow": "tech",
                  "rationale": "Ship and watch the verify window (CI + error window).",
                  "dev_hours": h, "dev_hours_meta": m, "derived_from": "default"})
    # 6. comms / docs (non-tech)
    h, m = _hours_meta("nontech")
    steps.append({"title": "Update docs & communicate", "flow": "nontech",
                  "rationale": "Close the loop with stakeholders once shipped.",
                  "dev_hours": h, "dev_hours_meta": m, "derived_from": "default"})

    # set positions so the wizard keeps order
    for i, s in enumerate(steps):
        s["position_hint"] = i
    return {"tasks": steps, "from_solution": (solution or {}).get("id") or "",
            "note": "AI-suggested scaffold from your chosen solution — edit, add, or remove freely."}


# ── new-signal → proposed task (a signal attached to the chosen solution DURING Act) ──────────────────
_STOP = {"the", "and", "for", "with", "this", "that", "from", "into", "your", "you", "are", "was", "will",
         "task", "add", "new", "fix", "change", "update", "improve", "solution", "promo", "code", "codes",
         "before", "charge", "checkout", "validate", "server", "side"}


def _kw(s):
    return {w for w in re.findall(r"[a-z0-9]{3,}", (s or "").lower()) if w not in _STOP}


def is_duplicate(title, existing):
    """The AI dedup check the user asked for: does a near-identical task already exist? Returns the matching
    task_ref or ''. `existing` = [{title, ref}]. Keyword-Jaccard ≥0.5 (or strong subset) = duplicate."""
    a = _kw(title)
    if not a:
        return ""
    for et in existing:
        b = _kw(et.get("title"))
        if not b:
            continue
        inter = len(a & b)
        if inter == 0:
            continue
        union = len(a | b) or 1
        if inter / union >= 0.5 or (inter >= 2 and inter / len(a) >= 0.6):
            return et.get("ref") or ""
    return ""


def draft_from_signal(initiative, solution, attachment, *, llm=None):
    """Draft ONE actionable task from a signal attached to the chosen solution. Grounded in the signal's real
    text; flow auto-detected. `llm` is an OPEN SEAM (unused in v1)."""
    label = (attachment.get("label") or attachment.get("how") or "").strip()
    snap = initiative.get("snapshot") if isinstance(initiative.get("snapshot"), dict) else {}
    n_int = len(snap.get("integrations") or [])
    blob = f"{label} {(solution or {}).get('statement', '')}"
    flow = "tech" if _TECH_HINT.search(blob) else ("design" if _DESIGN_HINT.search(blob) else "nontech")
    h, m = _hours_meta(flow, n_int)
    base = label[:90] or "Address the new signal"
    title = base if base[:1].isupper() else base[:1].upper() + base[1:]
    return {"title": title[:200], "flow": flow, "dev_hours": h, "dev_hours_meta": m,
            "rationale": f"From a new signal attached to the solution: “{label[:120]}”",
            "from_signal_id": attachment.get("signal_id") or ""}
