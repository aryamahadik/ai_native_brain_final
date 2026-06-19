"""/api/billing/* — plan catalog, account summary, MOCK plan selection, seat-type management.

Stripe is NOT wired yet: selecting a plan just sets it (a mock checkout) so feature limits + usage
can be tested end-to-end. The Phase-3 swap is `POST /api/billing/select` → a Stripe Checkout
redirect + a webhook that calls `store.set_plan` on `checkout.session.completed`.
"""
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from auth import deps, store as auth_store
from . import plans, entitlements as ent, store as bstore

router = APIRouter()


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
    return JSONResponse(payload)


@router.post("/api/billing/select")
def select_plan(req: SelectPlanReq, ctx=Depends(deps.require_user)):
    """MOCK checkout: assign the chosen plan to the account (no payment). Returns the refreshed
    session payload so the frontend updates plan + entitlements immediately."""
    if not ent.billing_enabled():
        return _err(400, "Billing is not enabled.")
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
