"""/api/admin/* — the company back-office API.

Every endpoint is gated by a platform-admin session (admin/deps) and the relevant permission; every
mutation writes an immutable audit event with the actor, target, before/after, and reason. The router
is mounted in server.py BEFORE the auth middleware add so it sits inside the same gate/CORS ordering.
Admin data is GLOBAL (atmos_auth) — never workspace-scoped.
"""
import os
import secrets
import threading
import time

from fastapi import APIRouter, Request, Depends
from fastapi.responses import JSONResponse, RedirectResponse, HTMLResponse
from pydantic import BaseModel

from auth import deps as auth_deps, store as auth_store, security as auth_sec, email as auth_email, access_codes as acodes
from billing import plans as plans_mod
from security.ratelimit import rate_limit
from . import deps, store, metrics, audit, operations, roles as admin_roles

router = APIRouter()

# SEC-036-admin: mutating admin endpoints are rate-limited per client IP (in addition to the
# session/permission gate) to blunt scripted abuse / credential-stuffing-style hammering of the
# back-office. Generous enough that legitimate console use is never throttled.
_ADMIN_MUTATE_RL = Depends(rate_limit("admin_mutate", limit=60, window=60))
# SEC-016/017: impersonation is high-value — a much tighter limit + short session/token TTL.
_ADMIN_IMPERSONATE_RL = Depends(rate_limit("admin_impersonate", limit=10, window=60))
_IMPERSONATE_TTL = int(os.environ.get("ADMIN_IMPERSONATE_TTL", "120"))  # seconds (token AND session)


def _err(status, detail):
    return JSONResponse({"detail": detail}, status_code=status)


def _audit(admin, request, action, **kw):
    ip, ua = deps.client_meta(request)
    audit.record(action, actor=admin, ip=ip, ua=ua, **kw)


def _target_label(user_id):
    u = auth_store.get_user_by_id(user_id) or {}
    return u.get("email") or user_id


def _guard_target_admin(admin, target_id, *, action="modify"):
    """A non-super admin can't act on ANOTHER admin's account (protects fellow admins)."""
    if admin["admin_role"] == "super_admin":
        return None
    t = auth_store.get_user_by_id(target_id) or {}
    if t.get("is_admin") and t.get("id") != admin["id"]:
        return _err(403, f"Only a Super Admin can {action} another admin's account.")
    return None


def _guard_billing_target(admin, target_id):
    """Billing/limit/discount mutations: keep the fellow-admin guard AND forbid SELF-dealing (an admin
    can't grant themselves a discount, credit, plan, or limit boost — use the normal flow / CLI)."""
    g = _guard_target_admin(admin, target_id, action="change billing for")
    if g:
        return g
    if target_id == admin["id"]:
        return _err(400, "You can't change your own plan, discounts, credits, or limits here.")
    return None


def _billing_account_target(user_id):
    """Return the sole account eligible for a billing/quota mutation, or a clear refusal.

    A person seated in a company is manageable as a *user* (profile, access, sessions, status,
    notes), but is never a billing principal. Do not silently redirect a member-level quota request
    to the owner: it hides a high-impact company change behind an employee's row. The admin must
    open the company-owner row in Usage & Quotas to change shared plan/usage controls.
    """
    state = auth_store.company_account_state(user_id)
    company = state.get("company") or {}
    if company and company.get("owner_id") != user_id:
        return None, _err(409, "This user is bound to company-wide quotas. Manage plan, limits, credits, and discounts from the company owner in Usage & Quotas.")
    return user_id, None


# ── request models ───────────────────────────────────────────────────────────
class ProfileReq(BaseModel):
    name: str | None = None
    email: str | None = None
    email_verified: bool | None = None


class StatusReq(BaseModel):
    status: str                 # active | suspended | banned
    reason: str | None = None
    days: int | None = None     # suspension length (suspended only)


class DeleteReq(BaseModel):
    confirm: str | None = None  # must equal the user's email
    reason: str | None = None


class PlanReq(BaseModel):
    plan: str
    status: str | None = "active"
    trial_days: int | None = None
    reason: str | None = None


class DiscountReq(BaseModel):
    type: str = "percent"       # percent | fixed
    value: float = 0
    duration: str = "forever"   # forever | once | months
    months: int | None = None
    label: str | None = None
    reason: str | None = None


class LimitsReq(BaseModel):
    max_workspaces: int | str | None = "__keep__"
    max_seats: int | str | None = "__keep__"
    signals_per_day: int | str | None = "__keep__"
    reason: str | None = None


class FeaturesReq(BaseModel):
    scraping: str | None = None
    custom_integrations: bool | None = None
    sso: bool | None = None
    reason: str | None = None


class CreditReq(BaseModel):
    amount_cents: int
    reason: str | None = None


class NoteReq(BaseModel):
    body: str


class TagsReq(BaseModel):
    tags: list[str]


class BulkUserReq(BaseModel):
    user_ids: list[str]
    action: str                 # suspend | activate | ban | add_tag | remove_tag | verify_email
    value: str | None = None    # the tag for add_tag/remove_tag
    reason: str | None = None


class AdminReq(BaseModel):
    is_admin: bool
    admin_role: str | None = "support"


class PlanOverrideReq(BaseModel):
    patch: dict


class AnnouncementReq(BaseModel):
    title: str
    body: str | None = ""
    level: str | None = "info"
    active: bool | None = True


class AudienceReq(BaseModel):
    audience: dict | None = None


class TemplateReq(BaseModel):
    id: str | None = None
    name: str
    subject: str | None = ""
    html: str


class TemplatePreviewReq(BaseModel):
    html: str


class RecipientsReq(BaseModel):
    audience: dict | None = None
    q: str | None = None
    page: int | None = 1
    page_size: int | None = 50


class CampaignReq(BaseModel):
    subject: str
    body: str
    heading: str | None = None
    sender: str | None = None            # a KEY from admin/senders.py — never a raw address
    button_label: str | None = None
    button_url: str | None = None
    audience: dict | None = None
    test_to: str | None = None           # send one preview to this address instead of the audience
    confirm: str | None = None           # must equal the resolved recipient count
    template_id: str | None = None       # a saved custom HTML template instead of the branded layout


class SettingReq(BaseModel):
    key: str
    value: object


# ── identity / catalogs ──────────────────────────────────────────────────────
@router.get("/api/admin/me")
def admin_me(admin=Depends(deps.require_admin)):
    return {
        "admin": {"id": admin["id"], "name": admin["name"], "email": admin["email"],
                  "admin_role": admin["admin_role"], "permissions": admin["permissions"],
                  "is_bootstrap": admin["is_bootstrap"], "avatar": (admin["user"] or {}).get("avatar")},
        "roles": admin_roles.ADMIN_ROLES,
        "permission_catalog": admin_roles.ADMIN_PERMISSIONS,
        "role_matrix": admin_roles.effective_matrix(),
        "plan_keys": list(plans_mod.PLANS.keys()),
    }


@router.get("/api/admin/overview")
def overview(admin=Depends(deps.require_perm("view_analytics"))):
    return metrics.overview()


@router.get("/api/admin/operations")
def operation_status(admin=Depends(deps.require_perm("view_analytics"))):
    """A secret-safe health view for the admin home; read-only and permission-gated."""
    return operations.snapshot()


@router.get("/api/admin/usage")
def usage_status(request: Request, admin=Depends(deps.require_perm("view_analytics"))):
    """Account-level quota report; aggregate metadata only, never source/workspace records."""
    qp = request.query_params
    report = store.usage_report(q=qp.get("q"), page=int(qp.get("page") or 1),
                                page_size=int(qp.get("page_size") or 50))
    # Usage rows represent billable company/individual principals; these account analytics are a
    # separate, person-level view so company seats are counted as users rather than disappearing.
    # Reuse the bounded/cached overview calculation instead of maintaining a second signup counter.
    try:
        overview = metrics.overview()
        report["user_analytics"] = {
            **(overview.get("totals") or {}),
            "mrr": overview.get("mrr", 0), "arr": overview.get("arr", 0),
            "status_counts": overview.get("status_counts") or {},
            "signup_series": overview.get("signup_series") or [],
        }
    except Exception:
        report["user_analytics"] = {}
    return report


@router.get("/api/admin/integrations")
def integration_status(admin=Depends(deps.require_perm("view_analytics"))):
    """Read-only connection health metadata; secrets and tenant records are never serialized."""
    return store.integration_report()


# ── users ────────────────────────────────────────────────────────────────────
@router.get("/api/admin/users")
def list_users(request: Request, admin=Depends(deps.require_perm("view_users"))):
    qp = request.query_params
    data = store.list_users(
        q=qp.get("q"), status=qp.get("status"), plan=qp.get("plan"), role=qp.get("role"),
        admins_only=(qp.get("admins_only") == "1"), relationship=qp.get("relationship"),
        sort=qp.get("sort") or "created_desc",
        page=int(qp.get("page") or 1), page_size=int(qp.get("page_size") or 25))
    data["status_counts"] = store.status_counts()
    return data


@router.get("/api/admin/users/{user_id}")
def user_detail(user_id: str, admin=Depends(deps.require_perm("view_users"))):
    data = store.user_360(user_id)
    if not data:
        return _err(404, "User not found")
    return data


@router.post("/api/admin/users/{user_id}/profile")
def update_profile(user_id: str, req: ProfileReq, request: Request,
                   admin=Depends(deps.require_perm("edit_users")), _rl=_ADMIN_MUTATE_RL):
    g = _guard_target_admin(admin, user_id, action="edit");
    if g: return g
    before = store.user_360(user_id)
    if not before:
        return _err(404, "User not found")
    # SEC-015: a non-super admin must hold manage_admins to flip email_verified, and may NEVER set an
    # account's email into ADMIN_BOOTSTRAP_EMAILS (that auto-grants super_admin at login → self-escalation).
    is_super = admin["admin_role"] == "super_admin"
    if req.email_verified is not None and not is_super and not admin_roles.can(admin["admin_role"], "manage_admins"):
        return _err(403, "Changing the email-verified flag requires the manage_admins permission.")
    if req.email is not None and not is_super:
        e = auth_sec.normalize_email(req.email)
        if e in deps._bootstrap_emails():
            return _err(403, "Only a Super Admin can set an account's email to a bootstrap address.")
    try:
        store.update_profile(user_id, name=req.name, email=req.email, email_verified=req.email_verified,
                             actor=admin)
    except store.ProfileForbidden as e:
        return _err(403, str(e))
    except ValueError as e:
        return _err(400, str(e))
    _audit(admin, request, "user.profile_updated", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Updated profile",
           before={"name": before["user"]["name"], "email": before["user"]["email"]},
           after={"name": req.name, "email": req.email, "email_verified": req.email_verified})
    return store.user_360(user_id)


@router.post("/api/admin/users/{user_id}/status")
def set_status(user_id: str, req: StatusReq, request: Request,
               admin=Depends(deps.require_perm("suspend_users")), _rl=_ADMIN_MUTATE_RL):
    g = _guard_target_admin(admin, user_id, action="suspend or ban");
    if g: return g
    if req.status not in store.VALID_STATUSES:
        return _err(400, "Invalid status")
    if user_id == admin["id"]:
        return _err(400, "You can't change your own account status.")
    until = None
    if req.status == "suspended" and req.days:
        until = time.time() + int(req.days) * 86400
    before = (auth_store.get_user_by_id(user_id) or {}).get("status") or "active"
    store.set_user_status(user_id, req.status, reason=req.reason, until=until, actor=admin)
    _audit(admin, request, f"user.{req.status}", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title=f"Set status → {req.status}",
           reason=req.reason, before={"status": before}, after={"status": req.status})
    return store.user_360(user_id)


@router.delete("/api/admin/users/{user_id}")
def delete_user(user_id: str, req: DeleteReq, request: Request,
                admin=Depends(deps.require_perm("delete_users")), _rl=_ADMIN_MUTATE_RL):
    if user_id == admin["id"]:
        return _err(400, "You can't delete your own account here.")
    g = _guard_target_admin(admin, user_id, action="delete");
    if g: return g
    u = auth_store.get_user_by_id(user_id)
    if not u:
        return _err(404, "User not found")
    if (req.confirm or "").strip().lower() != (u.get("email") or "").strip().lower():
        return _err(400, "Type the user's email to confirm deletion.")
    try:
        result = store.delete_user(user_id)
    except Exception as e:
        # A workspace DB that can't be dropped right now (e.g. an open KG-worker handle) fails
        # CLOSED — nothing half-deletes and no slug is freed over surviving data. Surface a clean,
        # retryable message (type only — the DB error body can echo statements/params, F099).
        print(f"[admin.delete_user] aborted for {user_id}: {type(e).__name__}: {e}")
        return _err(409, "Could not fully delete this account right now (a workspace database is "
                         "busy). Nothing was partially removed — please retry in a moment.")
    _audit(admin, request, "user.deleted", target_type="user", target_id=user_id,
           target_label=u.get("email"), title="Deleted account", reason=req.reason,
           before={"email": u.get("email")}, after=result)
    return {"ok": True, **result}


@router.post("/api/admin/users/{user_id}/revoke-sessions")
def revoke_sessions(user_id: str, request: Request,
                    admin=Depends(deps.require_perm("manage_sessions")), _rl=_ADMIN_MUTATE_RL):
    g = _guard_target_admin(admin, user_id);
    if g: return g
    store.revoke_sessions(user_id)
    _audit(admin, request, "user.sessions_revoked", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Revoked all sessions")
    return {"ok": True}


@router.post("/api/admin/users/{user_id}/reset-link")
def reset_link(user_id: str, request: Request,
               admin=Depends(deps.require_perm("manage_sessions")), _rl=_ADMIN_MUTATE_RL):
    u = auth_store.get_user_by_id(user_id)
    if not u:
        return _err(404, "User not found")
    g = _guard_target_admin(admin, user_id, action="reset the password of")
    if g: return g
    # SEC-017 / F097: DELIVER the single-use reset link to the USER's own email — never hand the raw
    # token back to the admin. Returning it made this a silent account-takeover primitive: any
    # manage_sessions admin (support/admin roles) could consume the token themselves and log in AS a
    # non-admin victim, with nothing delivered to the real owner. Now the token goes to the account
    # owner (who sees an unexpected reset email), mirroring the /api/auth/forgot flow. The raw link is
    # surfaced in the API response ONLY in dev (no SMTP, non-production) via dev_links_enabled(), which
    # FAILS CLOSED in production so a prod build can never leak a token to the admin. SEC-026: any dev
    # surface uses the URL FRAGMENT (#…), not the query string (kept out of Referer / history / logs).
    token = auth_store.create_reset_token(user_id)
    delivered, _ = auth_email.send_password_reset(u.get("email"), token)
    _audit(admin, request, "user.reset_link", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Issued a password-reset link")
    out = {"ok": True, "delivered": bool(delivered)}
    if not delivered and auth_email.dev_links_enabled():
        out["reset_link"] = f"{auth_email.APP_URL}/#reset_token={token}"
        out["sensitive"] = True
    return out


# ── plan / discounts / limits ────────────────────────────────────────────────
@router.post("/api/admin/users/{user_id}/plan")
def set_plan(user_id: str, req: PlanReq, request: Request,
             admin=Depends(deps.require_perm("manage_plans")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    if not auth_store.get_user_by_id(target_id):
        return _err(404, "User not found")
    g = _guard_billing_target(admin, target_id);
    if g: return g
    if req.plan not in plans_mod.PLANS:
        return _err(400, "Unknown plan")
    before = (store.user_360(target_id) or {}).get("subscription")
    trial_ends = None
    if req.trial_days:
        trial_ends = time.time() + int(req.trial_days) * 86400
    store.set_account_plan(target_id, req.plan, status=req.status or "active", trial_ends_at=trial_ends)
    _audit(admin, request, "billing.plan_changed", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id),
           title=f"Set plan → {req.plan}", reason=req.reason,
           before=before, after={"plan": req.plan, "status": req.status})
    return store.user_360(target_id)


@router.post("/api/admin/users/{user_id}/discount")
def set_discount(user_id: str, req: DiscountReq, request: Request,
                 admin=Depends(deps.require_perm("manage_discounts")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    if not auth_store.get_user_by_id(target_id):
        return _err(404, "User not found")
    g = _guard_billing_target(admin, target_id);
    if g: return g
    if req.type not in ("percent", "fixed"):
        return _err(400, "type must be percent or fixed")
    if req.type == "percent" and not (0 < req.value <= 100):
        return _err(400, "percent must be 1-100")
    store.set_discount(target_id, type=req.type, value=req.value, duration=req.duration,
                       months=req.months, label=req.label, reason=req.reason)
    _audit(admin, request, "billing.discount_granted", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id),
           title=f"Granted discount ({req.value}{'%' if req.type=='percent' else ' off'})",
           reason=req.reason, after={"type": req.type, "value": req.value, "duration": req.duration})
    return store.user_360(target_id)


@router.delete("/api/admin/users/{user_id}/discount")
def clear_discount(user_id: str, request: Request,
                   admin=Depends(deps.require_perm("manage_discounts")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    g = _guard_billing_target(admin, target_id);
    if g: return g
    store.clear_discount(target_id)
    _audit(admin, request, "billing.discount_cleared", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id), title="Cleared discount")
    return store.user_360(target_id)


@router.post("/api/admin/users/{user_id}/limits")
def set_limits(user_id: str, req: LimitsReq, request: Request,
               admin=Depends(deps.require_perm("manage_limits")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    if not auth_store.get_user_by_id(target_id):
        return _err(404, "User not found")
    g = _guard_billing_target(admin, target_id);
    if g: return g
    limits = {}
    for k in ("max_workspaces", "max_seats", "signals_per_day"):
        v = getattr(req, k)
        if v != "__keep__":
            limits[k] = v
    store.set_limit_overrides(target_id, {**store.get_overrides(target_id).get("limits", {}), **limits})
    _audit(admin, request, "billing.limits_overridden", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id),
           title="Overrode account limits", reason=req.reason, after=limits)
    return store.user_360(target_id)


@router.post("/api/admin/users/{user_id}/features")
def set_features(user_id: str, req: FeaturesReq, request: Request,
                 admin=Depends(deps.require_perm("manage_limits")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    if not auth_store.get_user_by_id(target_id):
        return _err(404, "User not found")
    g = _guard_billing_target(admin, target_id);
    if g: return g
    feats = {}
    if req.scraping is not None:
        feats["scraping"] = req.scraping
    if req.custom_integrations is not None:
        feats["custom_integrations"] = req.custom_integrations
    if req.sso is not None:
        feats["sso"] = req.sso
    store.set_feature_overrides(target_id, {**store.get_overrides(target_id).get("features", {}), **feats})
    _audit(admin, request, "billing.features_overridden", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id),
           title="Overrode account features", reason=req.reason, after=feats)
    return store.user_360(target_id)


@router.post("/api/admin/users/{user_id}/credits")
def grant_credits(user_id: str, req: CreditReq, request: Request,
                  admin=Depends(deps.require_perm("manage_discounts")), _rl=_ADMIN_MUTATE_RL):
    target_id, denied = _billing_account_target(user_id)
    if denied: return denied
    if not auth_store.get_user_by_id(target_id):
        return _err(404, "User not found")
    g = _guard_billing_target(admin, target_id);
    if g: return g
    bal = store.grant_credit(target_id, req.amount_cents, reason=req.reason, actor=admin)
    _audit(admin, request, "billing.credit_granted", category="billing", target_type="user",
           target_id=target_id, target_label=_target_label(target_id),
           title=f"Granted ${req.amount_cents/100:.2f} credit", reason=req.reason,
           after={"amount_cents": req.amount_cents, "balance_cents": bal})
    return store.user_360(target_id)


# ── notes / tags / admin ─────────────────────────────────────────────────────
@router.post("/api/admin/users/{user_id}/notes")
def add_note(user_id: str, req: NoteReq, request: Request,
             admin=Depends(deps.require_perm("view_users")), _rl=_ADMIN_MUTATE_RL):
    if not (req.body or "").strip():
        return _err(400, "Empty note")
    g = _guard_target_admin(admin, user_id, action="annotate");
    if g: return g
    notes = store.add_note(user_id, req.body, actor=admin)
    _audit(admin, request, "user.note_added", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Added an internal note")
    return {"notes": notes}


@router.delete("/api/admin/users/{user_id}/notes/{note_id}")
def delete_note(user_id: str, note_id: str, request: Request, admin=Depends(deps.require_perm("view_users")), _rl=_ADMIN_MUTATE_RL):
    g = _guard_target_admin(admin, user_id, action="annotate");
    if g: return g
    store.delete_note(note_id, user_id=user_id)   # scoped: a note id only deletes if it belongs to this user
    _audit(admin, request, "user.note_deleted", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Deleted an internal note")
    return {"notes": store.list_notes(user_id)}


@router.post("/api/admin/users/{user_id}/tags")
def set_tags(user_id: str, req: TagsReq, request: Request, admin=Depends(deps.require_perm("edit_users")), _rl=_ADMIN_MUTATE_RL):
    g = _guard_target_admin(admin, user_id, action="tag");
    if g: return g
    tags = store.set_tags(user_id, req.tags)
    _audit(admin, request, "user.tags_set", target_type="user", target_id=user_id,
           target_label=_target_label(user_id), title="Updated tags", after={"tags": tags})
    return {"tags": tags}


@router.post("/api/admin/users/{user_id}/admin")
def set_admin(user_id: str, req: AdminReq, request: Request,
              admin=Depends(deps.require_perm("manage_admins")), _rl=_ADMIN_MUTATE_RL):
    if not auth_store.get_user_by_id(user_id):
        return _err(404, "User not found")
    g = _guard_target_admin(admin, user_id, action="grant or revoke admin for")
    if g: return g
    if user_id == admin["id"] and not req.is_admin:
        return _err(400, "You can't remove your own admin access.")
    store.set_admin(user_id, is_admin=req.is_admin, admin_role=req.admin_role)
    _audit(admin, request, "admin.access_changed", category="platform", target_type="user",
           target_id=user_id, target_label=_target_label(user_id),
           title=("Granted admin" if req.is_admin else "Revoked admin"),
           after={"is_admin": req.is_admin, "admin_role": req.admin_role})
    return store.user_360(user_id)


# ── bulk user actions + export ────────────────────────────────────────────────
_BULK_STATUS_MAP = {"suspend": "suspended", "activate": "active", "ban": "banned"}
_BULK_ACTIONS = set(_BULK_STATUS_MAP) | {"add_tag", "remove_tag", "verify_email"}


@router.post("/api/admin/users/bulk")
def bulk_user_action(req: BulkUserReq, request: Request,
                     admin=Depends(deps.require_perm("view_users")), _rl=_ADMIN_MUTATE_RL):
    if req.action not in _BULK_ACTIONS:
        return _err(400, "Invalid action")
    # Per-action permission: status changes need suspend_users; tagging/verify need edit_users
    # (super_admin always passes via admin_roles.can). verify_email ALSO needs a per-item SEC-015
    # manage_admins check below, mirroring the single-user profile endpoint.
    if req.action in _BULK_STATUS_MAP:
        if not admin_roles.can(admin["admin_role"], "suspend_users"):
            return _err(403, "This action requires the suspend_users permission.")
    else:
        if not admin_roles.can(admin["admin_role"], "edit_users"):
            return _err(403, "This action requires the edit_users permission.")
    raw_ids = req.user_ids or []
    if len(raw_ids) > 500:
        return _err(400, "Bulk actions are capped at 500 accounts at a time.")
    if req.action in ("add_tag", "remove_tag") and not (req.value or "").strip():
        return _err(400, "A tag value is required.")
    is_super = admin["admin_role"] == "super_admin"

    ids = list(dict.fromkeys(raw_ids))  # de-dupe, preserve order
    updated = 0
    skipped = []
    for uid in ids:
        u = auth_store.get_user_by_id(uid)
        if not u:
            skipped.append({"id": uid, "reason": "user not found"})
            continue
        if uid == admin["id"] and req.action in _BULK_STATUS_MAP:
            skipped.append({"id": uid, "reason": "cannot change your own account status"})
            continue
        g = _guard_target_admin(admin, uid)
        if g:
            skipped.append({"id": uid, "reason": "another admin's account (Super Admin only)"})
            continue
        try:
            if req.action in _BULK_STATUS_MAP:
                store.set_user_status(uid, _BULK_STATUS_MAP[req.action], reason=req.reason, actor=admin)
            elif req.action == "add_tag":
                current = store._load_tags(u)
                store.set_tags(uid, list(dict.fromkeys(current + [req.value.strip()])))
            elif req.action == "remove_tag":
                current = store._load_tags(u)
                store.set_tags(uid, [t for t in current if t != req.value])
            elif req.action == "verify_email":
                if not is_super and not admin_roles.can(admin["admin_role"], "manage_admins"):
                    skipped.append({"id": uid, "reason": "verifying email requires manage_admins"})
                    continue
                store.update_profile(uid, email_verified=True, actor=admin)
            updated += 1
        except store.ProfileForbidden as e:
            skipped.append({"id": uid, "reason": str(e)})
        except Exception as e:
            skipped.append({"id": uid, "reason": type(e).__name__})

    _audit(admin, request, f"user.bulk_{req.action}", target_type="user", target_id="(bulk)",
           title=f"Bulk {req.action} on {updated} account(s)", reason=req.reason,
           after={"action": req.action, "value": req.value, "count": updated, "skipped": len(skipped)})
    return {"ok": True, "updated": updated, "skipped": skipped}


@router.get("/api/admin/export/users")
def export_users(request: Request, admin=Depends(deps.require_perm("export_data"))):
    qp = request.query_params
    body = store.export_users_csv(q=qp.get("q"), status=qp.get("status"), plan=qp.get("plan"),
        role=qp.get("role"), admins_only=(qp.get("admins_only") == "1"),
        relationship=qp.get("relationship"), sort=qp.get("sort") or "created_desc")
    try:
        _audit(admin, request, "data.users_exported", category="platform", title="Exported the user list",
               after={"count": body.count("\n")})
    except Exception:
        pass
    from fastapi.responses import Response
    return Response(content=body, media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=vernais-users.csv"})


# ── impersonation (magic link; super-admin / impersonate perm) ───────────────
# one-time token -> dict(session_token, target_id, target_email, admin_id, admin_sid, expires)
_IMPERSONATE = {}


def _admin_session_id(admin):
    """The issuing admin's session id (sha256 of its cookie token) — the binding subject for SEC-017."""
    tok = (admin or {}).get("token")
    if tok:
        try:
            return auth_sec.sha256_hex(tok)
        except Exception:
            pass
    sess = (admin or {}).get("session") or {}
    return sess.get("id") if isinstance(sess, dict) else None


@router.post("/api/admin/users/{user_id}/impersonate")
def impersonate(user_id: str, request: Request,
                admin=Depends(deps.require_perm("impersonate_users")), _rl=_ADMIN_IMPERSONATE_RL):
    u = auth_store.get_user_by_id(user_id)
    if not u:
        return _err(404, "User not found")
    g = _guard_target_admin(admin, user_id, action="impersonate");
    if g: return g
    if store.effective_status(u) in ("banned",):
        return _err(400, "Can't impersonate a banned user.")
    default_ws = None
    mems = auth_store.list_memberships(user_id)
    if mems:
        default_ws = mems[0][1]["id"]
    session_token = auth_store.create_session(user_id, workspace_id=default_ws, ip="impersonation", ua="admin-impersonation")
    # SEC-016: attribute the minted session to the issuing admin and time-box it to a SHORT TTL (not
    # the 30-day default) so an impersonation session can't quietly persist.
    store.stamp_impersonation_session(session_token, admin_id=admin["id"], ttl_seconds=_IMPERSONATE_TTL)
    ott = secrets.token_urlsafe(24)
    now = time.time()
    # GC expired one-time tokens so the map can't grow unbounded if a link is never opened.
    for k in [k for k, rec in list(_IMPERSONATE.items()) if rec["expires"] < now]:
        _IMPERSONATE.pop(k, None)
    # SEC-017: bind the one-time token to the ISSUING admin's session id; short TTL (shares the
    # impersonation TTL). begin re-checks that the caller presents the SAME admin session.
    _IMPERSONATE[ott] = {
        "session_token": session_token, "target_id": user_id, "target_email": u.get("email"),
        "admin_id": admin["id"], "admin_sid": _admin_session_id(admin), "expires": now + _IMPERSONATE_TTL,
    }
    base = os.environ.get("ADMIN_API_URL", "http://localhost:8000").rstrip("/")
    _audit(admin, request, "user.impersonated", target_type="user", target_id=user_id,
           target_label=u.get("email"), title="Issued an impersonation link")
    # SEC: the token is delivered in the URL FRAGMENT (#…), NOT the query string — the fragment is never
    # sent to the server or written to access logs (mirrors SEC-026 for reset/invite links). The begin
    # page's JS reads it and POSTs it to the exchange (token in the body, also not logged).
    return {"ok": True, "begin_url": f"{base}/api/admin/impersonate/begin#token={ott}", "sensitive": True}


def _redeem_impersonation(token, request):
    """Validate + single-use-consume a one-time impersonation token. Returns (rec, None) on success or
    (None, error_response) on failure. SEC-017: bound to the ISSUING admin's session — a DIFFERENT
    authenticated session is refused (blocks a leaked token being redeemed by anyone else). SEC-016: the
    session-assumption is audited with the issuing admin as actor."""
    from auth import security as sec
    rec = _IMPERSONATE.pop(token, None)
    if not rec or rec["expires"] < time.time():
        return None, _err(400, "This impersonation link has expired.")
    bound_sid = rec.get("admin_sid")
    if bound_sid:
        # SEC-017 must FAIL CLOSED. This check used to be nested inside `if caller_tok:`, so a
        # request carrying NO session cookie skipped the binding entirely and redeemed the
        # token — the exact case the binding exists to stop. The docstring's "a DIFFERENT
        # authenticated session is refused" was true and incomplete: NO session was not
        # refused, and this exchange is CSRF-exempt, so anyone holding a leaked one-time link
        # could redeem it while signed out and receive the target user's session.
        # An unusable/mismatched attempt RE-ARMS the token within its TTL, so a wrong-browser
        # click does not burn the link — the issuing admin can still redeem it correctly.
        ctx = auth_deps.get_auth(request)
        caller_tok = (ctx or {}).get("token")
        caller_sid = None
        if caller_tok:
            try:
                caller_sid = sec.sha256_hex(caller_tok)
            except Exception:
                caller_sid = None
        if caller_sid != bound_sid:
            if rec["expires"] >= time.time():
                _IMPERSONATE[token] = rec   # re-arm within TTL so the correct admin can still redeem
            return None, _err(403, "This impersonation link is bound to the admin who created it. "
                                   "Open it while signed in as that admin.")
    ip, ua = deps.client_meta(request)
    audit.record("user.impersonation_begin",
                 actor={"id": rec.get("admin_id"), "admin_role": ""},
                 target_type="user", target_id=rec.get("target_id"),
                 target_label=rec.get("target_email"), title="Assumed impersonation session",
                 category="user", ip=ip, ua=ua)
    return rec, None


# Tiny self-contained page: reads the one-time token from the URL FRAGMENT and POSTs it to the exchange
# (so the token never appears in the server access log / browser address bar as a query param).
_IMPERSONATE_BEGIN_PAGE = (
    "<!doctype html><html><head><meta charset='utf-8'><title>Starting impersonation…</title>"
    "<style>body{font-family:system-ui,-apple-system,sans-serif;padding:48px;color:#333}</style></head>"
    "<body><p id='m'>Starting impersonation…</p><script>(function(){"
    "var h=(location.hash||'').replace(/^#/,'');var t=new URLSearchParams(h).get('token');"
    "var m=document.getElementById('m');if(!t){m.textContent='Missing impersonation token.';return;}"
    "fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},"
    "credentials:'include',body:JSON.stringify({token:t})}).then(function(r){return r.json();})"
    ".then(function(d){if(d&&d.ok&&d.redirect){location.replace(d.redirect);}"
    "else{m.textContent=(d&&d.detail)||'Impersonation failed.';}})"
    ".catch(function(){m.textContent='Impersonation failed.';});})();</script></body></html>"
)


@router.get("/api/admin/impersonate/begin")
def impersonate_begin(request: Request, token: str = ""):
    """Redeem an impersonation link. Open it in the SAME browser signed in as the issuing admin — it swaps
    this browser's session cookie for the impersonated one (SEC-017). The token now arrives in the URL
    FRAGMENT, so this GET (no token) just serves a page whose JS POSTs the token to the exchange below. A
    legacy ?token= query is still honored (backward compatible) for any old link."""
    from auth import security as sec
    if not token:
        return HTMLResponse(_IMPERSONATE_BEGIN_PAGE)   # token is in the fragment → JS will POST it
    rec, err = _redeem_impersonation(token, request)    # legacy query-token path
    if err:
        return err
    app_url = os.environ.get("AUTH_APP_URL", "http://localhost:3000")
    resp = RedirectResponse(url=app_url, status_code=302)
    sec.set_session_cookie(resp, rec["session_token"], request=request)
    return resp


class _ImpersonateBeginReq(BaseModel):
    token: str


@router.post("/api/admin/impersonate/begin")
def impersonate_begin_exchange(req: _ImpersonateBeginReq, request: Request):
    """Exchange the fragment-delivered one-time token for the impersonated session cookie. The token is in
    the POST BODY, never the URL → never in access logs. CSRF-exempt in the middleware because the
    one-time, short-TTL, issuing-admin-bound token is itself a stronger anti-CSRF secret than the Origin
    check (an attacker can't forge it, so a cross-site POST can't succeed without already holding it)."""
    from auth import security as sec
    rec, err = _redeem_impersonation(req.token, request)
    if err:
        return err
    app_url = os.environ.get("AUTH_APP_URL", "http://localhost:3000")
    resp = JSONResponse({"ok": True, "redirect": app_url})
    sec.set_session_cookie(resp, rec["session_token"], request=request)
    return resp


# ── plan catalog ─────────────────────────────────────────────────────────────
@router.get("/api/admin/plans")
def get_plans(admin=Depends(deps.require_perm("view_billing"))):
    return {"plans": store.effective_catalog(force=True),
            "editable_fields": store.EDITABLE_PLAN_FIELDS}


@router.post("/api/admin/plans/{plan_key}")
def set_plan_override(plan_key: str, req: PlanOverrideReq, request: Request,
                      admin=Depends(deps.require_perm("edit_catalog")), _rl=_ADMIN_MUTATE_RL):
    if plan_key not in plans_mod.PLANS:
        return _err(404, "Unknown plan")
    before = store.effective_plan(plan_key)
    try:
        after = store.set_plan_override(plan_key, req.patch)
    except (ValueError, TypeError):
        return _err(400, "Plan limits and prices must be numbers (or blank for unlimited).")
    _audit(admin, request, "catalog.plan_edited", category="billing", target_type="plan",
           target_id=plan_key, target_label=plan_key, title=f"Edited the {plan_key} plan",
           before=before, after=after)
    return {"plan": after}


@router.delete("/api/admin/plans/{plan_key}")
def reset_plan_override(plan_key: str, request: Request,
                        admin=Depends(deps.require_perm("edit_catalog")), _rl=_ADMIN_MUTATE_RL):
    after = store.reset_plan_override(plan_key)
    _audit(admin, request, "catalog.plan_reset", category="billing", target_type="plan",
           target_id=plan_key, target_label=plan_key, title=f"Reset the {plan_key} plan to defaults")
    return {"plan": after}


# ── workspaces / admins / audit / announcements / settings ───────────────────
@router.get("/api/admin/workspaces")
def list_workspaces(request: Request, admin=Depends(deps.require_perm("view_users"))):
    qp = request.query_params
    return store.list_workspaces(q=qp.get("q"), page=int(qp.get("page") or 1),
                                 page_size=int(qp.get("page_size") or 25),
                                 sort=qp.get("sort") or "created_desc")


@router.get("/api/admin/workspaces/{workspace_id}")
def workspace_detail(workspace_id: str, admin=Depends(deps.require_perm("view_users"))):
    data = store.workspace_360(workspace_id)
    if not data:
        return _err(404, "Workspace not found")
    return data


# ── companies / organizations ─────────────────────────────────────────────────
@router.get("/api/admin/companies")
def list_companies(request: Request, admin=Depends(deps.require_perm("view_users"))):
    qp = request.query_params
    return store.list_companies_admin(q=qp.get("q"), page=int(qp.get("page") or 1),
        page_size=int(qp.get("page_size") or 25), sort=qp.get("sort") or "created_desc")


@router.get("/api/admin/companies/{company_id}")
def company_detail(company_id: str, admin=Depends(deps.require_perm("view_users"))):
    data = store.company_360(company_id)
    if not data:
        return _err(404, "Company not found")
    return data


@router.get("/api/admin/admins")
def list_admins(admin=Depends(deps.require_perm("view_users"))):
    return {"admins": store.list_admins(), "roles": admin_roles.ADMIN_ROLES,
            "permission_catalog": admin_roles.ADMIN_PERMISSIONS,
            "role_matrix": admin_roles.effective_matrix()}


@router.get("/api/admin/audit")
def audit_feed(request: Request, admin=Depends(deps.require_perm("view_audit"))):
    qp = request.query_params
    return audit.recent(limit=int(qp.get("limit") or 50), offset=int(qp.get("offset") or 0),
                        category=qp.get("category"), q=qp.get("q"),
                        target_id=qp.get("target_id"), actor_id=qp.get("actor_id"))


@router.get("/api/admin/announcements")
def get_announcements(admin=Depends(deps.require_perm("view_users"))):
    return {"announcements": store.list_announcements()}


@router.post("/api/admin/announcements")
def create_announcement(req: AnnouncementReq, request: Request,
                        admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    aid = store.create_announcement(title=req.title, body=req.body, level=req.level,
                                    active=req.active, actor=admin)
    _audit(admin, request, "platform.announcement", category="platform", target_type="announcement",
           target_id=aid, target_label=req.title, title="Posted an announcement")
    # DELIVER IT. The row used to be written to `atmos_auth.announcements` and read by nothing, so
    # an announcement composed here reached nobody. The fan-out writes one inbox notification per
    # member per workspace, into each tenant's OWN database, deduped on the announcement id.
    # Off-request: a large platform would otherwise hold this call open for the whole sweep.
    # An INACTIVE announcement is composed but not delivered — that is what the toggle means.
    if req.active:
        try:
            from admin import broadcast
            broadcast.deliver_async(aid, title=req.title, body=req.body,
                                    level=req.level, actor=admin)
        except Exception as e:                                        # noqa: BLE001 — never fatal
            print("[admin] announcement delivery failed to start:", e)
    return {"ok": True, "id": aid, "announcements": store.list_announcements()}


@router.post("/api/admin/announcements/{aid}/toggle")
def toggle_announcement(aid: str, request: Request, admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    anns = {a["id"]: a for a in store.list_announcements()}
    cur = anns.get(aid)
    if not cur:
        return _err(404, "Not found")
    now_active = not cur["active"]
    store.set_announcement_active(aid, now_active)
    # Toggling is a real delivery decision, not a display flag: turning it ON sends it, turning it
    # OFF retracts it from every inbox. A message the platform has taken down should not keep
    # sitting in people's inboxes.
    try:
        from admin import broadcast
        if now_active:
            broadcast.deliver_async(aid, title=cur.get("title"), body=cur.get("body"),
                                    level=cur.get("level"), actor=admin)
        else:
            threading.Thread(target=broadcast.retract, args=(aid,), daemon=True).start()
    except Exception as e:                                            # noqa: BLE001
        print("[admin] announcement toggle delivery failed:", e)
    return {"announcements": store.list_announcements()}


# ── broadcast email ──────────────────────────────────────────────────────────
# Gated on `broadcast` (admin/roles.py). Sending is irreversible and speaks with the company's
# SPF/DKIM-aligned identity, so it is the one surface here with a typed confirmation AND a
# mandatory reason in the audit trail.
@router.get("/api/admin/emails")
def list_email_campaigns(request: Request, admin=Depends(deps.require_perm("broadcast"))):
    from . import senders
    from auth import email as auth_email
    qp = request.query_params
    data = store.list_campaigns(page=int(qp.get("page") or 1),
                                page_size=int(qp.get("page_size") or 25))
    data["senders"] = senders.catalog()
    data["default_sender"] = senders.default_key()
    # The console must never claim a campaign "sent" when this process has no way to send. Surfaced
    # to an authenticated admin only — it names the transport, not the credential.
    data["transport"] = {"mode": auth_email.delivery_mode(),
                         "configured": auth_email.email_delivery_configured()}
    # Deliverability posture, shown before anyone composes. These are the spam signals WE control;
    # DNS auth is checked separately with `python3 -m admin.deliverability`.
    from . import deliverability, senders as _senders
    _from = (_senders.resolve(_senders.default_key()) or {}).get("address", "")
    data["deliverability"] = deliverability.summary(
        deliverability.check(subject="_", body="_" * 80, html="", from_address=_from))
    return data


@router.get("/api/admin/emails/audience-options")
def email_audience_options(admin=Depends(deps.require_perm("broadcast"))):
    return store.audience_options()


@router.post("/api/admin/emails/audience")
def email_audience(req: AudienceReq, admin=Depends(deps.require_perm("broadcast")),
                   _rl=_ADMIN_MUTATE_RL):
    """Resolve filters → the recipient count, a sample, and WHY people were excluded.

    A POST because the filter payload is a nested object, not because it mutates anything. Reading
    the audience must stay cheap enough that the operator can iterate on filters before sending.
    """
    recipients, stats = store.resolve_audience(req.audience or {})
    return {"count": len(recipients), "stats": stats,
            "sample": [{"email": r["email"], "name": r["name"], "plan": r["plan"],
                        "relationship": r["relationship"]} for r in recipients[:25]]}


def _logo_chip_catalog():
    """Brand images for the template editor, as ABSOLUTE HTTPS URLs.

    Deliberately not `cid:` here. The inline form depends on the transport preserving the inline
    relationship, and Resend (production) does not reliably do so — the delivered mail showed broken
    images. A URL renders the same through any transport. See auth/brand.py.
    """
    from auth import brand as auth_brand
    base = auth_brand.public_base() or (os.environ.get("EMAIL_SITE_URL") or "https://vernais.com").rstrip("/")
    out = []
    for c in auth_email.logo_catalog():
        fname = next((f for cid, f, _d in auth_email._LOGO_CATALOG if cid == c["cid"]), None)
        if fname:
            out.append({**c, "url": f"{base}/api/brand/{fname}"})
    return out


@router.get("/api/admin/email-templates")
def get_email_templates(admin=Depends(deps.require_perm("broadcast"))):
    from . import email_html
    return {"templates": store.list_templates(), "variables": email_html.VARIABLES,
            # The inline brand images a template may reference as `cid:…`. They are ATTACHED to the
            # message, not fetched over HTTP — so they render with no marketing site deployed and
            # survive the remote-image blocking that Outlook and Gmail apply to unknown senders.
            "logos": _logo_chip_catalog(),
            "max_bytes": email_html.MAX_HTML, "clip_bytes": email_html.GMAIL_CLIP}


@router.post("/api/admin/email-templates/preview")
def preview_email_template(req: TemplatePreviewReq, admin=Depends(deps.require_perm("broadcast")),
                           _rl=_ADMIN_MUTATE_RL):
    """Scrub + report on pasted HTML WITHOUT saving, so the console can show what will change.

    The returned html is rendered by the portal inside a sandboxed iframe — that isolation, not this
    scrub, is what makes previewing someone's pasted markup safe on an origin holding the session.
    """
    from . import email_html
    report = email_html.inspect(req.html or "")
    sample = {v["key"]: v["example"] for v in email_html.VARIABLES}
    report["preview_html"] = email_html.render(report["html"], sample)
    report["text"] = email_html.to_text(report["preview_html"])
    return report


@router.post("/api/admin/email-templates")
def save_email_template(req: TemplateReq, request: Request,
                        admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    if not (req.name or "").strip():
        return _err(400, "Give the template a name.")
    if not (req.html or "").strip():
        return _err(400, "Paste the template HTML.")
    from . import email_html
    if len(req.html.encode("utf-8")) > email_html.MAX_HTML:
        return _err(413, f"That template is larger than {email_html.MAX_HTML // 1024}KB.")
    tpl = store.save_template(template_id=req.id, name=req.name, subject=req.subject,
                              html=req.html, actor=admin)
    _audit(admin, request, "platform.email_template", category="platform", target_type="email",
           target_id=(tpl or {}).get("id"), target_label=req.name,
           title=("Updated" if req.id else "Saved") + " an email template")
    return {"ok": True, "template": tpl, "templates": store.list_templates()}


@router.delete("/api/admin/email-templates/{tid}")
def delete_email_template(tid: str, request: Request,
                          admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    t = store.get_template(tid)
    if not t:
        return _err(404, "Template not found")
    store.delete_template(tid)
    _audit(admin, request, "platform.email_template_deleted", category="platform",
           target_type="email", target_id=tid, target_label=t.get("name"),
           title="Deleted an email template")
    return {"ok": True, "templates": store.list_templates()}


@router.post("/api/admin/emails/recipients")
def email_recipients(req: RecipientsReq, admin=Depends(deps.require_perm("broadcast")),
                     _rl=_ADMIN_MUTATE_RL):
    """The candidate table for hand-picking recipients. POST because the filter payload is nested."""
    return store.list_recipients(filters=req.audience or {}, q=req.q,
                                 page=req.page or 1, page_size=req.page_size or 50)


@router.get("/api/admin/emails/{cid}")
def email_campaign_detail(cid: str, admin=Depends(deps.require_perm("broadcast"))):
    data = store.campaign_detail(cid)
    if not data:
        return _err(404, "Campaign not found")
    return data


@router.post("/api/admin/emails")
def send_email_campaign(req: CampaignReq, request: Request,
                        admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    from . import senders, mass_email
    from auth import email as auth_email

    subject = (req.subject or "").strip()
    body = (req.body or "").strip()
    if not subject:
        return _err(400, "A subject is required.")
    # A custom template CARRIES the message, so the prose body is not required with one — only the
    # branded composer needs it.
    if not body and not req.template_id:
        return _err(400, "A subject and a message are required.")

    # The From identity is resolved from a CLOSED catalog — a caller-supplied address must never
    # reach a mail header (header injection / domain spoofing from an authenticated relay).
    sender = senders.resolve(req.sender or senders.default_key())
    if not sender:
        return _err(400, "Unknown sender mailbox.")

    if not auth_email.email_delivery_configured():
        return _err(409, "No mail transport is configured on this server, so nothing can be sent. "
                         "Set RESEND_API_KEY or the SMTP_* settings and try again.")

    heading = (req.heading or subject).strip()

    # A saved CUSTOM template replaces the branded layout entirely. Resolved here so an unknown id
    # fails loudly before anything is written, rather than silently falling back to the branded
    # design and sending a message that looks nothing like what was approved.
    template = None
    if req.template_id:
        template = store.get_template(req.template_id)
        if not template:
            return _err(404, "That email template no longer exists.")

    # A TEST send goes to one address and is never recorded as a campaign.
    if req.test_to:
        to = req.test_to.strip()
        if "@" not in to:
            return _err(400, "Enter a valid test address.")
        from auth import unsubscribe as unsub
        from . import email_html
        u_url = unsub.link_for(admin["id"])
        html_over = text_over = None
        if template:
            html_over, text_over = email_html.build_message(template["html"], {
                "first_name": (admin.get("name") or "there").split(" ")[0],
                "name": admin.get("name") or "", "email": to, "company": "", "plan": "",
                "unsubscribe_url": u_url, "year": str(time.gmtime().tm_year),
            }, u_url)
        delivered, err = auth_email.send_broadcast(
            to, subject, heading, body, button_label=req.button_label,
            button_url=req.button_url, unsubscribe_url=u_url,
            from_addr=sender["from_header"], html_override=html_over, text_override=text_over)
        if not delivered:
            return _err(502, f"The test message could not be delivered ({err}).")
        _audit(admin, request, "platform.email_test", category="platform", target_type="email",
               target_label=to, title="Sent a test broadcast email")
        return {"ok": True, "test": True, "to": to}

    recipients, stats = store.resolve_audience(req.audience or {})
    if not recipients:
        return _err(400, "That audience matches nobody. Widen the filters and try again.")

    # Typed confirmation on the RESOLVED count. The audience can shift between composing and
    # sending (someone signs up, someone unsubscribes); making the operator confirm the number the
    # server actually resolved means they can never send to a set they did not see.
    if req.confirm is not None and str(req.confirm).strip() != str(len(recipients)):
        return _err(409, f"The audience now resolves to {len(recipients)} recipients, not "
                         f"{str(req.confirm).strip()}. Review it and confirm again.")

    cid = store.create_campaign(
        subject=subject, heading=heading, body=body,
        sender_key=sender["key"], sender_address=sender["address"],
        audience=req.audience or {}, recipients_total=len(recipients), actor=admin,
        button_label=req.button_label, button_url=req.button_url,
        template_id=(template or {}).get("id"))

    # AUDIT BEFORE THE FAN-OUT. Auditing afterwards means a crash in between loses the
    # accountability record for mail that has already gone out.
    _audit(admin, request, "platform.email_campaign", category="platform", target_type="email",
           target_id=cid, target_label=subject, title="Sent a broadcast email",
           after={"recipients": len(recipients), "sender": sender["address"],
                  "audience": req.audience or {}, "excluded": stats.get("excluded")})

    mass_email.send_campaign_async(
        cid, subject=subject, heading=heading, body=body, recipients=recipients,
        from_addr=sender["from_header"], button_label=req.button_label,
        button_url=req.button_url, template_html=(template or {}).get("html"))
    return {"ok": True, "id": cid, "recipients": len(recipients), "stats": stats}


@router.post("/api/admin/emails/{cid}/resume")
def resume_email_campaign(cid: str, request: Request,
                          admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    """Finish a campaign that was interrupted.

    The fan-out is a daemon thread, so anything that ends the process mid-send — a deploy, a crash,
    the dev server reloading on a file save — leaves the campaign stuck in 'sending' with part of
    the audience mailed and no way to finish it. Resume re-resolves the SAME stored audience recipe
    and skips everyone who already has a delivery receipt, so nobody is mailed twice.

    Note the audience is re-resolved rather than replayed from a stored list: an account that
    unsubscribed or was banned in the meantime is correctly dropped. The flip side is that an
    account that has since STARTED matching the filter will be included, so the resumed send can be
    slightly larger than the original — which is why the response reports the number.
    """
    from . import mass_email
    c = store.campaign_detail(cid)
    if not c:
        return _err(404, "Campaign not found")
    if c["state"] not in ("sending", "queued", "failed", "stopped"):
        return _err(409, f"This campaign is {c['state']} — there is nothing to resume.")
    # 'sending' is the state an interrupted campaign is LEFT in, so it must be resumable — but only
    # when no fan-out is genuinely alive here, or two threads would race the same recipient list.
    if mass_email.is_running(cid):
        return _err(409, "This campaign is still sending. Stop it first, or wait for it to finish.")
    recipients, _stats = store.resolve_audience(c.get("audience") or {})
    # An operator resume RETRIES failures (that is usually why they are pressing it) but never
    # re-mails a delivered address.
    done = store.already_sent_ids(cid, delivered_only=True)
    remaining = [r for r in recipients if r["id"] not in done]
    if not remaining:
        # Nothing left to attempt — but "attempted" is not "delivered". Settle the state from the
        # RECEIPTS: a campaign where every single send failed (a revoked API key, a relay that
        # rejected the sender) must not be filed as 'sent', or the console shows a green campaign
        # that reached nobody and there is no longer anything to retry.
        attempted, delivered, failed = store.campaign_outcome(cid)
        store.set_campaign_state(cid, "sent" if delivered else "failed",
                                 sent_count=delivered, failed_count=failed)
        return {"ok": True, "remaining": 0, "delivered": delivered, "failed": failed,
                "note": ("Every recipient already has a receipt."
                         if delivered else
                         "Every attempt failed — fix the mail transport, then resume again.")}
    mass_email.clear_stop(cid)       # an explicit resume overrides an earlier stop
    _audit(admin, request, "platform.email_resumed", category="platform", target_type="email",
           target_id=cid, target_label=c["subject"], title="Resumed a broadcast email",
           after={"remaining": len(remaining)})
    # Re-render with the SAME template the campaign was sent with; a resume that silently reverted
    # to the branded layout would deliver a different-looking email to the remaining half.
    tpl = store.get_template(c["template_id"]) if c.get("template_id") else None
    mass_email.send_campaign_async(
        cid, subject=c["subject"], heading=c.get("heading") or c["subject"], body=c["body"],
        recipients=recipients, from_addr=_from_header_for(c), retry_failed=True,
        button_label=c.get("button_label") or None, button_url=c.get("button_url") or None,
        template_html=(tpl or {}).get("html"))
    return {"ok": True, "remaining": len(remaining)}


def _from_header_for(campaign):
    """Rebuild the From header from the stored sender KEY, re-validated against the catalog.

    Deliberately not the stored `sender_address` string: a resume must go out as an address that is
    STILL a sanctioned mailbox, not one that was removed from the catalog since the first attempt.
    """
    from . import senders
    s = senders.resolve(campaign.get("sender_key") or "")
    return s["from_header"] if s else None


@router.post("/api/admin/emails/{cid}/stop")
def stop_email_campaign(cid: str, request: Request,
                        admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    """Stop a campaign that is still going. Already-delivered mail cannot be recalled — this only
    prevents the remaining recipients from being attempted."""
    from . import mass_email
    if not store.campaign_detail(cid):
        return _err(404, "Campaign not found")
    mass_email.request_stop(cid)
    _audit(admin, request, "platform.email_stopped", category="platform", target_type="email",
           target_id=cid, title="Stopped a broadcast email")
    return {"ok": True}


@router.delete("/api/admin/announcements/{aid}")
def delete_announcement(aid: str, request: Request, admin=Depends(deps.require_perm("broadcast")), _rl=_ADMIN_MUTATE_RL):
    store.delete_announcement(aid)
    # Deleting the announcement must also pull it OUT of every inbox. Leaving delivered copies
    # behind would make a deleted platform message un-deletable in practice.
    try:
        from admin import broadcast
        threading.Thread(target=broadcast.retract, args=(aid,), daemon=True).start()
    except Exception as e:                                            # noqa: BLE001
        print("[admin] announcement retract failed to start:", e)
    _audit(admin, request, "platform.announcement_deleted", category="platform",
           target_type="announcement", target_id=aid, title="Deleted an announcement")
    return {"announcements": store.list_announcements()}


@router.get("/api/admin/settings")
def get_settings(admin=Depends(deps.require_perm("view_users"))):
    return {"settings": store.get_settings()}


@router.post("/api/admin/settings")
def set_setting(req: SettingReq, request: Request, admin=Depends(deps.require_perm("manage_settings")), _rl=_ADMIN_MUTATE_RL):
    settings = store.set_setting(req.key, req.value)
    _audit(admin, request, "platform.setting_changed", category="platform", target_type="setting",
           target_id=req.key, target_label=req.key, title=f"Changed setting: {req.key}",
           after={req.key: req.value})
    return {"settings": settings}


# ── access codes (gate the sign-in page) ──────────────────────────────────────
class AccessCodeReq(BaseModel):
    email: str | None = None
    ttl_days: int | None = None
    label: str | None = None
    # "" / None → an ordinary invite: the recipient picks a plan.
    # A plan key (e.g. "build") → a TRIAL invite: redeeming it assigns that plan, so the picker
    # never appears. The account holds a REAL subscription, which is why nothing downstream needs
    # to know it arrived via a code.
    grant_plan: str | None = None


@router.get("/api/admin/access-codes")
def list_access_codes(admin=Depends(deps.require_perm("manage_access_codes"))):
    return acodes.list_codes()


@router.post("/api/admin/access-codes")
def create_access_code(req: AccessCodeReq, request: Request,
                       admin=Depends(deps.require_perm("manage_access_codes")), _rl=_ADMIN_MUTATE_RL):
    ttl = int(req.ttl_days) * 24 * 3600 if req.ttl_days else None
    raw, row = acodes.generate_code(admin, email=req.email, ttl_seconds=ttl, label=req.label,
                                    grant_plan=getattr(req, "grant_plan", None))
    _audit(admin, request, "access.code_generated", category="platform", target_type="access_code",
           target_id=row["id"], title="Generated an access code",
           detail=(f"email={row.get('email') or 'anyone'}"
                   + (f" · grants {row['grant_plan']}" if row.get("grant_plan") else "")))
    # records the id/email/grant, NEVER the raw code
    return {"ok": True, "code": raw, "id": row["id"], **acodes.list_codes()}


@router.delete("/api/admin/access-codes/{code_id}")
def revoke_access_code(code_id: str, req: DeleteReq, request: Request,
                       admin=Depends(deps.require_perm("manage_access_codes")), _rl=_ADMIN_MUTATE_RL):
    if not acodes.revoke_code(code_id):
        return _err(404, "Access code not found.")
    _audit(admin, request, "access.code_revoked", category="platform", target_type="access_code",
           target_id=code_id, title="Revoked an access code", reason=(req.reason if req else None))
    return {"ok": True, **acodes.list_codes()}
