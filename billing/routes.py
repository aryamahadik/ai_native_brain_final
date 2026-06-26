"""/api/billing/* — plan catalog, account summary, MOCK plan selection, seat-type management.

Stripe is NOT wired yet: selecting a plan just sets it (a mock checkout) so feature limits + usage
can be tested end-to-end. The Phase-3 swap is `POST /api/billing/select` → a Stripe Checkout
redirect + a webhook that calls `store.set_plan` on `checkout.session.completed`.
"""
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from auth import deps, store as auth_store, roles as roles_mod
from . import plans, entitlements as ent, store as bstore

router = APIRouter()


def _can_manage_billing(ctx):
    """Owner or a role holding manage_billing in the active workspace."""
    wid = ctx.get("workspace_id")
    if not wid:
        return False
    ws_row = auth_store.get_workspace_by_id(wid)
    if not ws_row:
        return False
    if ws_row.get("owner_id") == ctx["user_id"]:
        return True
    m = auth_store.get_membership(ctx["user_id"], wid)
    custom = auth_store.get_role_permissions(wid)
    return roles_mod.can(roles_mod.normalize_role((m or {}).get("role")), "manage_billing", custom)


def _err(status, detail):
    return JSONResponse({"detail": detail}, status_code=status)


class SelectPlanReq(BaseModel):
    plan: str


class SeatTypeReq(BaseModel):
    user_id: str
    seat_type: str   # 'chat' | 'power'


def _catalog():
    return [p.to_public() for p in plans.selectable_plans()]


@router.get("/api/billing/plans")
def list_plans(ctx=Depends(deps.require_user)):
    """The selectable tier catalog (drives the post-login picker + the upgrade modal)."""
    return JSONResponse({"plans": _catalog()})


@router.get("/api/billing/summary")
def summary(ctx=Depends(deps.require_user)):
    """Everything the Plan & usage pane needs: the account's plan + live usage + the full catalog."""
    payload = ent.entitlements_payload(ctx["user_id"])
    payload["catalog"] = _catalog()
    payload["can_manage_billing"] = _can_manage_billing(ctx)
    # A MEMBER (not the workspace owner) doesn't pick a plan — they hold a SEAT on the owner's plan.
    # Surface their seat + the workspace's plan (read-only) so their Billing shows the seat, not a picker.
    wid = ctx.get("workspace_id")
    if wid:
        ws_row = auth_store.get_workspace_by_id(wid)
        is_owner = bool(ws_row and ws_row.get("owner_id") == ctx["user_id"])
        payload["is_workspace_owner"] = is_owner
        if ws_row and not is_owner:
            # A seat member sees ONLY their own seat — never the owner's plan / seat count.
            payload["seat_type"] = bstore.get_seat_type(ctx["user_id"], wid)
            payload["can_use_chat"] = ent.can_use_chat(ctx["user_id"], wid)
            payload.pop("plan", None)
            payload.pop("usage", None)
            payload.pop("remaining", None)
            payload.pop("catalog", None)
    return JSONResponse(payload)


@router.post("/api/billing/select")
def select_plan(req: SelectPlanReq, ctx=Depends(deps.require_user)):
    """MOCK checkout: assign the chosen plan to the account (no payment). Returns the refreshed
    session payload so the frontend updates plan + entitlements immediately."""
    if not ent.billing_enabled():
        return _err(400, "Billing is not enabled.")
    if not _can_manage_billing(ctx):
        return _err(403, "You don't have permission to manage billing.")
    key = (req.plan or "").strip().lower()
    plan = plans.get(key)
    if plan is None or not plan.selectable:
        return _err(400, "That plan can't be selected.")
    bstore.set_plan(ctx["user_id"], key, status="active")
    # lazy import avoids an auth.routes <-> billing.routes import cycle
    from auth.routes import _session_payload
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


@router.post("/api/billing/members/seat-type")
def set_seat_type(req: SeatTypeReq, ctx=Depends(deps.require_user)):
    """Owner-only: set a member's seat type (chat vs power) in the ACTIVE workspace."""
    wid = ctx.get("workspace_id")
    if not wid:
        return _err(409, "No active workspace.")
    ws_row = auth_store.get_workspace_by_id(wid)
    if not ws_row:
        return _err(404, "Workspace not found.")
    if ws_row.get("owner_id") != ctx["user_id"]:
        return _err(403, "Only the workspace owner can change seat types.")
    st = (req.seat_type or "").strip().lower()
    if st not in ("chat", "power"):
        return _err(400, "Invalid seat type.")
    if auth_store.get_membership(req.user_id, wid) is None and ws_row.get("owner_id") != req.user_id:
        return _err(404, "That person isn't a member of this workspace.")
    bstore.set_seat_type(req.user_id, wid, st)
    return JSONResponse({"ok": True, "user_id": req.user_id, "seat_type": st})
