"""/api/billing/* — plan catalog, account summary, MOCK plan selection, seat-type management.

Stripe is NOT wired yet: selecting a plan just sets it (a mock checkout) so feature limits + usage
can be tested end-to-end. The Phase-3 swap is `POST /api/billing/select` → a Stripe Checkout
redirect + a webhook that calls `store.set_plan` on `checkout.session.completed`.
"""
import os

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from auth import deps, store as auth_store, roles as roles_mod
from . import plans, entitlements as ent, store as bstore

router = APIRouter()


def _can_manage_billing(ctx):
    """Whether the caller holds billing.manage (owner-only by default) in the active workspace — via
    the NEW IAM model (the legacy auth.roles check let non-owners through in some configs)."""
    try:
        from iam import authz as _authz
        return "billing.manage" in _authz.effective_for_ctx(ctx)
    except Exception:
        return False


def _plan_account_for(ctx):
    """Resolve the only account a caller may purchase/manage a plan for.

    A verified corporate domain is one company account. We intentionally do not fall back to a
    member's personal user id: that would let an employee create a parallel billable tenant outside
    the company owner's controls.
    """
    state = auth_store.company_account_state(ctx["user_id"])
    kind = state.get("kind")
    if kind == "verification_required":
        return None, None, _err(403, "Verify your work email before setting up your company plan.")
    if kind == "company_member":
        return None, None, _err(403, "Your company owner manages plans and seats. Join their workspace with an invite code.")
    account_id = state.get("billing_owner_id") or ctx["user_id"]
    workspace_id = ctx.get("workspace_id")
    if not workspace_id:
        # Before a first workspace exists, the prospective individual/company owner is the only
        # principal who may select its plan. This is needed for the first secure setup step.
        return account_id, state, None
    workspace = auth_store.get_workspace_by_id(workspace_id)
    if not workspace or workspace.get("owner_id") != ctx["user_id"] or account_id != ctx["user_id"]:
        return None, None, _err(403, "Only the company or workspace owner can manage this plan.")
    if not _can_manage_billing(ctx):
        return None, None, _err(403, "You don't have permission to manage billing.")
    return account_id, state, None


def _is_production():
    # Fail closed: production if EITHER canonical env var says so (mirrors auth/email.py::_is_production
    # and security/db_creds.py). A cloud deploy that sets only ATMOS_ENV must be treated as production.
    return (os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")
            or os.environ.get("ENV", "").strip().lower() in ("production", "prod"))


def _mock_checkout_allowed():
    """The pre-Stripe mock (POST /api/billing/select sets a plan with NO payment / NO webhook verify)
    is a dev/test convenience. It MUST NEVER run in production — assigning e.g. 'enterprise' with no
    charge defeats every entitlement limit. Fail closed: refused whenever ATMOS_ENV/ENV is production,
    and gated by BILLING_MOCK_CHECKOUT (default on in non-prod so local end-to-end testing keeps
    working; set BILLING_MOCK_CHECKOUT=0 to disable). Real checkout must go through a Stripe Checkout
    session + a signature-verified webhook that calls store.set_plan (the Phase-3 swap)."""
    if _is_production():
        # Pre-Stripe testing on a real (production) deploy: explicit, off-by-default opt-in so the
        # plan picker applies immediately with NO payment. Turn OFF (unset / =0) the moment real
        # Stripe checkout is wired — while on, any billing.manage holder can self-assign any tier.
        return os.environ.get("BILLING_MOCK_CHECKOUT_PROD", "0") == "1"
    return os.environ.get("BILLING_MOCK_CHECKOUT", "1") == "1"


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
    # fresh=True: this pane is where usage is READ, so it must never show a cached snapshot.
    payload = ent.entitlements_payload(ctx["user_id"], fresh=True)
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
    # SECURITY: this is a payment-less mock. Never let it assign a plan in production — that would be a
    # complete billing/entitlement bypass (any billing.manage holder could grant themselves unlimited
    # 'enterprise'). Real plan changes must come from a signature-verified Stripe webhook (Phase-3 swap).
    if not _mock_checkout_allowed():
        return _err(403, "Plan changes require a completed checkout.")
    key = (req.plan or "").strip().lower()
    plan = plans.get(key)
    if plan is None or not plan.selectable:
        return _err(400, "That plan can't be selected.")
    account_id, state, denied = _plan_account_for(ctx)
    if denied:
        return denied
    # A FREE TRIAL IS NOT SELF-SERVICE. The trial pane hides the Change-plan button, but hiding a
    # button is not a control: this endpoint was still open, so a trial account could move ITSELF
    # onto another plan — including downgrading out of the capacity it was given, which is the one
    # thing a granted trial must not allow. A trial is ended by an admin (Change plan → Active), not
    # by the person holding it.
    _sub = bstore.get_subscription(account_id)
    if _sub and str(_sub.get("status") or "").lower() == "trialing":
        return _err(403, "You're on a free trial — your plan is managed for you. "
                         "Contact us to move onto a paid plan.")
    if state.get("kind") == "company_candidate":
        # This is the company-establishment commit: work-email proof was completed earlier, but
        # the global domain record is created only as this first selectable plan is purchased.
        company = auth_store.claim_company_for_verified_user(ctx["user_id"])
        if not company or company.get("owner_id") != ctx["user_id"]:
            return _err(409, "Another verified colleague established this company first. Join their workspace with an invite code.")
        account_id = ctx["user_id"]
    bstore.set_plan(account_id, key, status="active")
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
