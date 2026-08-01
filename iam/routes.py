"""IAM HTTP API — the permission catalog, the caller's own effective permissions, and the owner's
PER-USER permission management. NO roles: the owner assigns each member an explicit permission set.
Thin: all decisions live in iam/authz.py; persistence in auth/store.py.

Routes:
  GET    /api/iam/catalog                    the permission catalog + seats (drives the editor)
  GET    /api/iam/me                         the caller's seat + EFFECTIVE permissions (for UI gating)
  GET    /api/iam/members                    every member + their assigned-permission count  [team.manage]
  GET    /api/iam/members/{uid}              a member's seat + assigned set + effective set   [team.manage]
  POST   /api/iam/members/{uid}/permissions  set a member's FULL explicit permission set      [team.manage]
  GET    /api/iam/privacy                    workspace privacy switches                       [team.manage]
  POST   /api/iam/privacy                    set a workspace privacy switch                   [team.manage]
"""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

_NO_STORE = {"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"}

from . import authz
from auth import deps
from auth import store as astore

router = APIRouter()

_SEATS = [
    {"key": authz.SEAT_MAX, "label": "Max seat", "desc": "Full AI — chat, agent, investigations"},
    {"key": authz.SEAT_POWER, "label": "Power seat", "desc": "Data access, no AI chat"},
]


class MemberPermsReq(BaseModel):
    permissions: list[str] = []   # the member's FULL explicit permission set (the owner's toggles)


def _wid(ctx):
    wid = ctx.get("workspace_id")
    if not wid:
        raise HTTPException(status_code=409, detail="no_workspace")
    return wid


@router.get("/api/iam/catalog")
def iam_catalog(ctx=Depends(deps.require_user)):
    return {"sections": authz.catalog_grouped(), "seats": _SEATS,
            "ai_actions": sorted(authz.AI_ACTIONS), "baseline": sorted(authz.BASELINE),
            "total_perms": len(authz.PERMISSION_KEYS)}


@router.get("/api/iam/me")
def iam_me(ctx=Depends(deps.require_user)):
    """The caller's seat + effective permission set for the active workspace — the frontend uses this to
    hide nav items / buttons the user can't use. The server is still the real gate."""
    wid = ctx.get("workspace_id")
    seat = authz.SEAT_MAX
    is_owner = False
    if wid:
        seat = authz.member_seat(ctx["user_id"], wid)
        is_owner = authz.is_workspace_owner(ctx["user_id"], wid)
    perms = sorted(authz.effective_for_ctx(ctx))
    # never cache a permission set — a stale copy would keep showing a just-disabled section
    return JSONResponse({
        # Bind this response to its principal and tenant.  The client must reject an otherwise valid
        # response if an in-flight request belongs to a user/workspace that was just switched away.
        "user_id": ctx["user_id"],
        "workspace_id": wid,
        "seat": authz.norm_seat(seat),
        "permissions": perms,
        "is_owner": is_owner,
        "can_use_ai": ("chat.use" in perms),
    }, headers=_NO_STORE)


def _require_manage(ctx):
    """Managing another member's permissions requires team.manage (the owner always has it)."""
    if "team.manage" not in authz.effective_for_ctx(ctx):
        raise HTTPException(status_code=403, detail="forbidden: team.manage")


def _member_summary(ws_row, mu, catalog_total):
    m, u = mu["member"], mu["user"]
    is_owner = bool(ws_row and u["id"] == ws_row.get("owner_id"))
    seat = authz.member_seat(u["id"], ws_row["id"]) if ws_row else authz.SEAT_MAX
    pset = authz.member_permission_set(u["id"], ws_row["id"]) if ws_row else set()
    return {
        "user_id": u["id"], "name": u.get("name"), "email": u.get("email"),
        "avatar": u.get("avatar"), "title": u.get("title") or "",
        "seat": authz.norm_seat(seat), "is_owner": is_owner,
        "perm_count": (catalog_total if is_owner else len(pset)),
    }


@router.get("/api/iam/members")
def iam_members(ctx=Depends(deps.require_user)):
    """Every member of the workspace + their assigned-permission count — the editor's left panel."""
    _require_manage(ctx)
    wid = _wid(ctx)
    ws_row = astore.get_workspace_by_id(wid)
    total = len(authz.PERMISSION_KEYS)
    members = [_member_summary(ws_row, mu, total) for mu in astore.list_members_with_users(wid)]
    return {"members": members, "sections": authz.catalog_grouped(), "seats": _SEATS,
            "total_perms": total, "my_user_id": ctx["user_id"]}


@router.get("/api/iam/members/{uid}")
def iam_member(uid: str, ctx=Depends(deps.require_user)):
    """A member's seat + ASSIGNED permission set (the toggle states) + EFFECTIVE set (after the seat
    ceiling) — powers the per-user permission editor."""
    _require_manage(ctx)
    wid = _wid(ctx)
    ws_row = astore.get_workspace_by_id(wid)
    is_owner = bool(ws_row and uid == ws_row.get("owner_id"))
    # confine the lookup to the caller's own workspace: never leak a non-member's PII cross-tenant
    if not is_owner and astore.get_membership(uid, wid) is None:
        raise HTTPException(status_code=404, detail="That person isn't a member of this workspace.")
    seat = authz.member_seat(uid, wid)
    u = astore.get_user_by_id(uid) or {}
    assigned = authz.member_permission_set(uid, wid)   # what the owner configured (owner → all)
    return {
        "user_id": uid, "name": u.get("name"), "email": u.get("email"), "avatar": u.get("avatar"),
        "seat": authz.norm_seat(seat), "is_owner": is_owner,
        "permissions": sorted(assigned),                                   # toggle states
        "effective": sorted(authz.effective_for_member(uid, wid)),         # after the seat ceiling
        "catalog": authz.catalog_grouped(),
        "total_perms": len(authz.PERMISSION_KEYS),
    }


@router.post("/api/iam/members/{uid}/permissions")
def iam_set_member_perms(uid: str, req: MemberPermsReq, ctx=Depends(deps.require_user)):
    """Set a member's FULL explicit permission set (the owner's toggles). The owner's own permissions
    can't be changed (they always have everything). AI perms only take effect on a Max seat (the seat
    ceiling is applied at evaluation — an AI perm on a Power seat is inert)."""
    _require_manage(ctx)
    wid = _wid(ctx)
    ws_row = astore.get_workspace_by_id(wid)
    if ws_row and uid == ws_row.get("owner_id"):
        raise HTTPException(status_code=400, detail="The workspace owner always has every permission.")
    # anti-escalation: a non-owner delegate can manage OTHER members but never edit their OWN permissions
    if uid == ctx.get("user_id") and not authz.is_workspace_owner(ctx.get("user_id"), wid):
        raise HTTPException(status_code=403, detail="You can't change your own permissions.")
    if astore.get_membership(uid, wid) is None:
        raise HTTPException(status_code=404, detail="That person isn't a member of this workspace.")
    perms = sorted(authz.sanitize(req.permissions))
    # anti-escalation: a delegate may only grant permissions it itself holds. effective_for_ctx returns
    # the FULL set for the workspace owner + platform super-admin (so they stay unrestricted); a non-owner
    # team.manage delegate is bounded to its own effective set — it can't hand out elevated rights it lacks.
    over = set(perms) - authz.effective_for_ctx(ctx)
    if over:
        raise HTTPException(status_code=403, detail="You can only grant permissions you hold yourself.")
    astore.set_member_permissions(uid, wid, perms)
    return {"ok": True, "user_id": uid,
            "permissions": perms,
            "effective": sorted(authz.effective_for_member(uid, wid))}


# ── Workspace privacy switches ───────────────────────────────────────────────
# Not per-member permissions: these are ONE workspace-wide decision the admin makes, so they live
# beside the editor rather than inside its per-person grid (which is read-only for the owner and
# would have had no row to put this on).

class PrivacyReq(BaseModel):
    calendar_admin_view_all: bool | None = None


@router.get("/api/iam/privacy")
def iam_privacy(ctx=Depends(deps.require_user)):
    _require_manage(ctx)
    wid = _wid(ctx)
    return JSONResponse({"calendar_admin_view_all": astore.get_calendar_admin_view_all(wid)},
                        headers=_NO_STORE)


@router.post("/api/iam/privacy")
def iam_set_privacy(req: PrivacyReq, ctx=Depends(deps.require_user)):
    """Turn a workspace privacy switch on or off. Gated on `team.manage`, which is what makes it
    admin-only: the whole Settings → Members & permissions pane is behind the same permission."""
    _require_manage(ctx)
    wid = _wid(ctx)
    if req.calendar_admin_view_all is not None:
        astore.set_calendar_admin_view_all(wid, bool(req.calendar_admin_view_all))
    return JSONResponse({"ok": True, "calendar_admin_view_all": astore.get_calendar_admin_view_all(wid)},
                        headers=_NO_STORE)


def register(app):
    app.include_router(router)
