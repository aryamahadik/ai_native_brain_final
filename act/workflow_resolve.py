"""act.workflow_resolve — THE missing link: initiative → product → governing WORKFLOW.

Until now the Act board ran on three hardcoded flows (act/flows.py) and completely ignored the
product's editable workflows (products.store). This module traverses the join chain that already
exists but was never followed:

    task.initiative_id → initiative.product_id → product.workflows

and resolves WHICH workflow governs a task's board (columns + legal transitions). It NEVER writes;
it's a pure read + fallback. When an initiative has no product (or the product has no workflows),
it falls back to the built-in flow rendered as a workflow (flows.builtin_workflow) — so a board with
no product looks and behaves EXACTLY as it did before this feature. Per-workspace safe (all store
reads resolve the active-db contextvar).

Binding rule (the "tag swap" semantics, §0 CLAUDE.md):
  • A workflow's `type` is its TAG (tech/design/nontech/bug/custom or any custom string).
  • Exactly one workflow per tag is `active`. The active workflow of a tag governs every task of
    that tag. Creating a custom workflow with an existing tag + marking it active = a SWAP.
  • A task binds to a workflow by explicit `workflow_id` first, else by matching its `flow`/tag to
    the active workflow of that type. A custom-tag workflow (no matching task flow) starts EMPTY.
"""
from . import flows, store


def _product_workflows(iid, target=None):
    """All workflows (active + inactive) governing this initiative's Act board = its BOUND product's set.
    An initiative NOT bound to a product returns None → resolve_board uses the workspace's built-in DEFAULT
    boards, independent of any product.

    Why NOT the old "first product" fallback: it returned list_products()[0].workflows for every unbound
    initiative, collapsing them all onto the most-recent product — so editing THAT product's workflow in
    Settings changed EVERY unbound initiative ("changing one workflow changes all"). Now editing a product
    only affects the initiatives actually assigned to it. To give an initiative a product's CUSTOM workflow,
    assign it to that product (Initiatives → ⋯ → Add to product)."""
    # RESOLVE THE TARGET DB FIRST. This was the ONE `store._arcade(...)` call in act/ that passed the
    # caller's raw `target` straight through instead of `store.ensure_schema(target)` like every other
    # store function. With target=None it fell through brain.arcade to that module's PROCESS DEFAULT
    # (config.ARCADE_DB = BRAIN_DB = 'atmos_kg'), which has no `initiatives` type → every call returned
    # HTTP 500 "Type with name 'initiatives' was not found". Because 500 was blanket-retryable, each call
    # burned the full backoff ladder. MEASURED on the live workspace: 6076ms → 9.1ms (668x), and
    # _cockpit() 5027ms → ~50ms — this single line was ~99% of the Act section's load time, on EVERY
    # load AND every 8s poll. It also meant the bound product's workflows NEVER resolved: resolve_board
    # silently fell back to the built-in boards, so custom/edited product workflows were invisible.
    try:
        rows = store._arcade("SELECT product_id FROM initiatives WHERE id=:id LIMIT 1",
                             {"id": iid}, store.ensure_schema(target))
    except Exception as e:                                          # noqa: BLE001 — fail-open to built-ins
        print("[act] workflow_resolve product lookup failed:", e)
        rows = []
    pid = (rows[0].get("product_id") if rows else "") or ""
    if not pid:
        return None
    try:
        import products
        return (products.get_product(pid, target) or {}).get("workflows") or None
    except Exception:
        return None


def _active(wfs):
    """The active workflows the board should offer. products.store._norm_workflows already enforces exactly
    ONE active workflow per binding key on every read (built-in types by type, custom by `custom:<tag>` so
    distinct custom tags each keep their own active board), so here we simply KEEP every active one — a
    second dedupe with a different key would silently drop distinct custom-tag boards (their type is all
    'custom'). Empty (all inactive) → fall back to the whole set so the board is never blank."""
    active = [w for w in wfs if w.get("active") is not False]
    return active or list(wfs)


_BUILTIN_TAGS = ("tech", "design", "nontech", "bug")


def _bindkey(w):
    """The swap key: built-in tags (tech/design/nontech/bug) bind one board each; any other tag (type
    'custom') binds per distinct tag. Mirrors products.store._dedupe_active + the frontend _bindKey."""
    t = (w.get("type") or "").lower()
    return t if t in _BUILTIN_TAGS else ("custom:" + (w.get("tag") or w.get("id") or "").lower())


def resolve_board(iid, target=None):
    """(all_workflows, active_board_workflows). `all_workflows` includes INACTIVE/superseded workflows so a
    task pinned to a swapped-out workflow can be re-bound to the active one of its tag (else it would stay
    stranded on the now-hidden official board). Both lists are non-empty."""
    allw = _product_workflows(iid, target)
    if allw:
        board = _active(allw)
        return allw, (board or allw)
    b = flows.builtin_workflows()
    return b, b


def board_workflows(iid, target=None):
    """The active workflows the Act board should offer — the product's active set, else the built-in flows."""
    return resolve_board(iid, target)[1]


def active_for_flow(wfs, flow):
    """The active workflow governing a given engine flow (tech/design/nontech). This is the board an
    AI-generated task of that flow lands on — the official one, or a custom workflow SWAPPED in for that tag.
    Custom-tag (type='custom') workflows are never returned here, so the AI never targets a manual board."""
    flow = (flow or "tech").lower()
    for w in wfs:
        if (w.get("type") or "").lower() == flow and w.get("active") is not False:
            return w
    for w in wfs:
        if (w.get("type") or "").lower() == flow:
            return w
    return None


def task_workflow_id(task, board_wfs, all_wfs=None):
    """Which ACTIVE board workflow governs this task (id). Rules, in order:
      1. an explicit workflow_id that is STILL an active board workflow → keep it.
      2. an explicit workflow_id that was SWAPPED OUT (now inactive) → follow the swap to the active
         workflow of the SAME tag (so existing tasks move onto the replacement board, not stay stranded).
      3. otherwise bind by the task's flow → the active workflow of that type.
    This is what makes a swap carry the existing tasks over instead of leaving them on the hidden official."""
    all_wfs = all_wfs if all_wfs is not None else board_wfs
    wid = (task.get("workflow_id") or "").strip()
    if wid:
        if any(w.get("id") == wid for w in board_wfs):
            return wid
        old = workflow_by_id(all_wfs, wid)
        if old:
            key = _bindkey(old)
            for w in board_wfs:
                if _bindkey(w) == key:
                    return w.get("id")
    flow = (task.get("flow") or "tech").lower()
    for w in board_wfs:
        if (w.get("type") or "").lower() == flow:
            return w.get("id")
    return board_wfs[0].get("id") if board_wfs else ""


def workflow_by_id(wfs, wid):
    for w in wfs:
        if w.get("id") == wid:
            return w
    return None


# a legacy act-enum status (todo/in_progress/…) → its coarse cat, used only when the OLD workflow is unknown.
_LEGACY_STATUS_ROLE = {"todo": "start", "in_progress": "active", "in_review": "review",
                       "merged": "merged", "verifying": "verifying", "approved": "active", "done": "done"}


def _old_cat_pos(old_wf, status):
    """The (cat, index-within-that-cat-band) of `status` in its OLD workflow — the anchor for preserving a
    task's column across a workflow change. Falls back to the legacy act-enum mapping when old_wf is unknown."""
    if old_wf and flows.wf_has_state(old_wf, status):
        s = flows.wf_state(old_wf, status)
        cat = s.get("cat") or "active"
        band = [x["id"] for x in (old_wf.get("stages") or []) if (x.get("cat") or "active") == cat]
        return cat, (band.index(status) if status in band else 0)
    role = _LEGACY_STATUS_ROLE.get(status)
    cat = {"start": "todo", "done": "done"}.get(role, "active") if role else "active"
    return cat, 0


def heal_status(new_wf, status, old_wf=None):
    """Map a task's status onto a VALID state of `new_wf`, PRESERVING its column. If already valid → keep.
    Otherwise land it on the SAME cat band (todo/active/done) at the same relative position — a task that was
    'In Progress' stays in an active column, never dumped back to the start. Only when the new workflow has no
    matching band do we fall back sensibly (todo→initial, done→last done, active→first non-initial)."""
    if flows.wf_has_state(new_wf, status):
        return status
    stages = new_wf.get("stages") or []
    if not stages:
        return flows.wf_initial(new_wf)
    cat, idx = _old_cat_pos(old_wf, status)
    band = [s for s in stages if (s.get("cat") or "active") == cat]
    if band:
        return band[min(idx, len(band) - 1)]["id"]
    if cat == "todo":
        return flows.wf_initial(new_wf)
    if cat == "done":
        done = [s for s in stages if s.get("cat") == "done"]
        return (done[-1] if done else stages[-1])["id"]
    init = flows.wf_initial(new_wf)                       # active band missing → first non-initial state
    for s in stages:
        if s["id"] != init:
            return s["id"]
    return init


def resolve_for_task(task, target=None):
    """The single workflow that governs THIS task's transitions/columns. Used by the engine.
    Falls back to the built-in flow (identical to pre-feature behavior) when unbound."""
    if not task:
        return flows.builtin_workflow("tech")
    iid = task.get("initiative_id")
    if iid:
        all_wfs, board = resolve_board(iid, target)
    else:
        board = flows.builtin_workflows()
        all_wfs = board
    wid = task_workflow_id(task, board, all_wfs)
    wf = workflow_by_id(board, wid)
    if wf:
        return wf
    return flows.builtin_workflow(task.get("flow") or "tech")
