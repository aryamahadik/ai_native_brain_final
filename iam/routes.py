"""IAM HTTP API — the permission catalog, the caller's effective permissions, and the Admin's
custom-role management. Thin: all decisions live in iam/authz.py; persistence in auth/store.py.

Routes:
  GET    /api/iam/catalog          the permission catalog + seats + system roles (drives the editor)
  GET    /api/iam/me               the caller's role + seat + EFFECTIVE permissions (for UI gating)
  GET    /api/iam/roles            the full role→permissions matrix (system + custom)  [needs workspace.settings]
  POST   /api/iam/roles            create/override a role's permissions (custom named or system)  [needs workspace.settings]
  DELETE /api/iam/roles/{role}     delete a custom named role  [needs workspace.settings]
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import authz
from auth import deps
from auth import store as astore

router = APIRouter()

_SEATS = [
    {"key": authz.SEAT_MAX, "label": "Max seat", "desc": "Full AI — chat, agent, investigations"},
    {"key": authz.SEAT_POWER, "label": "Power seat", "desc": "Data access, no AI chat"},
]


class RoleUpsertReq(BaseModel):
    role: str
    label: str | None = None
    permissions: list[str] = []
    color: str | None = None


class MemberPermsReq(BaseModel):
    grants: list[str] = []
    revokes: list[str] = []


def _wid(ctx):
    wid = ctx.get("workspace_id")
    if not wid:
        raise HTTPException(status_code=409, detail="no_workspace")
    return wid


@router.get("/api/iam/catalog")
def iam_catalog(ctx=Depends(deps.require_user)):
    return {"sections": authz.catalog_grouped(), "seats": _SEATS,
            "system_roles": authz.SYSTEM_ROLES, "assignable_roles": authz.ASSIGNABLE_ROLES,
            "ai_actions": sorted(authz.AI_ACTIONS)}


@router.get("/api/iam/me")
def iam_me(ctx=Depends(deps.require_user)):
    """The caller's role, seat, and effective permission set for the active workspace — the frontend
    uses this to hide nav items / buttons the user can't use. The server is still the real gate."""
    wid = ctx.get("workspace_id")
    role, seat = (None, authz.SEAT_MAX)
    if wid:
        role, seat = authz.member_role_seat(ctx["user_id"], wid)
    nrole = authz.norm_role(role)
    return {
        "role": nrole, "seat": authz.norm_seat(seat),
        "permissions": sorted(authz.effective_for_ctx(ctx)),
        "is_owner": nrole == "owner",
        "is_admin": nrole in ("owner", "admin"),
        "can_use_ai": authz.norm_seat(seat) == authz.SEAT_MAX or nrole in ("owner", "admin"),
    }


@router.get("/api/iam/roles")
def iam_roles(ctx=Depends(authz.require("workspace.settings"))):
    wid = _wid(ctx)
    custom = astore.get_role_permissions(wid) or {}
    return {
        "matrix": authz.effective_matrix(custom),
        "catalog": authz.catalog_grouped(),
        "seats": _SEATS,
        "system_roles": authz.SYSTEM_ROLES,
        "custom_roles": astore.get_custom_roles(wid),
    }


@router.post("/api/iam/roles")
def iam_upsert_role(req: RoleUpsertReq, ctx=Depends(authz.require("workspace.settings"))):
    """Create a CUSTOM named role, or override a SYSTEM role's permissions. The owner role is
    immutable. Permissions are sanitized to the known catalog; the seat ceiling is applied at
    evaluation time (an AI permission in a role is inert for a Power-seat member)."""
    wid = _wid(ctx)
    role = authz.norm_role(req.role)
    if role == "owner":
        raise HTTPException(status_code=400, detail="The owner role is immutable.")
    if not role or not role.replace("_", "").replace("-", "").isalnum():
        raise HTTPException(status_code=400, detail="Invalid role key.")
    # a role carries its FULL explicit permission set — the admin can toggle ANY permission, including
    # turning OFF a baseline right. AI stays seat-gated at evaluation (never granted to a Power seat).
    perms = sorted({p for p in (req.permissions or []) if p in authz._PERM_SET})
    custom = astore.get_role_permissions(wid) or {}
    custom[role] = perms
    astore.set_role_permissions(wid, custom)
    # record display metadata for a NEW custom role (system roles need none)
    if role not in authz.SYSTEM_ROLES:
        labels = astore.get_custom_roles(wid)
        existing = next((r for r in labels if r.get("key") == role), None)
        if existing:
            if req.label:
                existing["label"] = req.label
            if req.color:
                existing["color"] = req.color
        else:
            labels.append({"key": role, "label": (req.label or role.replace("_", " ").title()),
                           "color": req.color or "#7a7a7a"})
        astore.set_custom_roles(wid, labels)
    return {"ok": True, "role": role, "permissions": sorted(authz.role_permissions(role, custom))}


@router.delete("/api/iam/roles/{role}")
def iam_delete_role(role: str, ctx=Depends(authz.require("workspace.settings"))):
    wid = _wid(ctx)
    role = authz.norm_role(role)
    if role in authz.SYSTEM_ROLES:
        raise HTTPException(status_code=400, detail="System roles can't be deleted (reset its permissions instead).")
    custom = astore.get_role_permissions(wid) or {}
    custom.pop(role, None)
    astore.set_role_permissions(wid, custom)
    astore.set_custom_roles(wid, [r for r in astore.get_custom_roles(wid) if r.get("key") != role])
    # members still holding the deleted role fall back to the minimal (viewer) default automatically.
    return {"ok": True}


@router.get("/api/iam/members/{uid}")
def iam_member(uid: str, ctx=Depends(authz.require("team.manage"))):
    """A member's role, seat, per-user override, and resulting EFFECTIVE permissions — powers the
    per-user permission panel in the Team section."""
    wid = _wid(ctx)
    role, seat = authz.member_role_seat(uid, wid)
    ov = astore.get_member_permissions(uid, wid)
    custom = astore.get_role_permissions(wid) or {}
    return {
        "user_id": uid, "role": authz.norm_role(role), "seat": authz.norm_seat(seat),
        "overrides": {"grants": ov.get("grants", []), "revokes": ov.get("revokes", [])},
        "role_perms": authz.role_full_display(role, custom),
        "effective": sorted(authz.effective(role, seat, custom, ov.get("grants"), ov.get("revokes"))),
        "catalog": authz.catalog_grouped(),
        "is_owner": authz.norm_role(role) == "owner",
    }


@router.post("/api/iam/members/{uid}/permissions")
def iam_set_member_perms(uid: str, req: MemberPermsReq, ctx=Depends(authz.require("team.manage"))):
    """Set a SPECIFIC member's permission override (grants add elevated capabilities; revokes remove
    any capability — the Admin's final word). AI can never be granted to a Power seat (seat ceiling)."""
    wid = _wid(ctx)
    role, seat = authz.member_role_seat(uid, wid)
    if authz.norm_role(role) == "owner":
        raise HTTPException(status_code=400, detail="The owner's permissions can't be overridden.")
    grants = sorted({p for p in (req.grants or []) if p in authz._PERM_SET})     # turn any perm ON for this user
    revokes = sorted({p for p in (req.revokes or []) if p in authz._PERM_SET})   # turn any perm OFF for this user
    astore.set_member_permissions(uid, wid, grants, revokes)
    custom = astore.get_role_permissions(wid) or {}
    return {"ok": True, "effective": sorted(authz.effective(role, seat, custom, grants, revokes))}


def register(app):
    app.include_router(router)
