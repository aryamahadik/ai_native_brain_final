"""Workspace roles + permissions model.

A workspace has ONE owner (the creator) plus members who joined. Each member holds a role; each
role grants a set of permissions. The default matrix below is sensible out of the box, and the
owner can customize a role's permissions per workspace (persisted on the workspace row). The owner
role is implicit and ALWAYS has every permission — it can't be edited or reassigned.

Permissions are the foundation for feature-gating (defined + owner-manageable now; enforced on
individual features incrementally).
"""

# Ordered most → least privileged. `color` drives the premium role badges in the UI.
ROLES = [
    {"key": "owner",    "label": "Owner",    "rank": 100, "color": "#c96442",
     "desc": "Created the workspace. Full control — roles, members, settings, and deletion."},
    {"key": "admin",    "label": "Admin",    "rank": 80,  "color": "#5b6ee1",
     "desc": "Runs the workspace — members, integrations, and settings (not billing)."},
    {"key": "manager",  "label": "Manager",  "rank": 60,  "color": "#0e8a9b",
     "desc": "Leads the work — products, initiatives, launches, and invites teammates."},
    {"key": "engineer", "label": "Engineer", "rank": 40,  "color": "#2f9e6b",
     "desc": "Builds with the data — integrations, investigations, and the product work."},
    {"key": "viewer",   "label": "Viewer",   "rank": 20,  "color": "#8a8478",
     "desc": "Read-only access across the workspace."},
]
ROLE_KEYS = [r["key"] for r in ROLES]
ASSIGNABLE_ROLES = [r["key"] for r in ROLES if r["key"] != "owner"]  # roles the owner can grant

# Permission catalog (grouped for the UI). Keys are stable; labels/groups are presentational.
PERMISSIONS = [
    {"key": "manage_members",      "label": "Manage team members",       "group": "Administration"},
    {"key": "manage_roles",        "label": "Manage roles & permissions", "group": "Administration"},
    {"key": "manage_workspace",    "label": "Workspace settings",         "group": "Administration"},
    {"key": "manage_billing",      "label": "Billing",                    "group": "Administration"},
    {"key": "manage_integrations", "label": "Connect & sync integrations", "group": "Data"},
    {"key": "view_data",           "label": "View workspace data",        "group": "Data"},
    {"key": "export_data",         "label": "Export data & reports",      "group": "Data"},
    {"key": "manage_products",     "label": "Products, initiatives & launches", "group": "Work"},
    {"key": "run_investigations",  "label": "Run AI chat & investigations", "group": "Work"},
]
PERMISSION_KEYS = [p["key"] for p in PERMISSIONS]

# Default permission grants per non-owner role (owner = everything, handled separately).
DEFAULT_MATRIX = {
    "admin":    [k for k in PERMISSION_KEYS if k != "manage_billing"],
    "manager":  ["manage_members", "manage_products", "run_investigations", "view_data", "export_data"],
    "engineer": ["manage_integrations", "manage_products", "run_investigations", "view_data", "export_data"],
    "viewer":   ["view_data"],
}


def normalize_role(role):
    """Map any stored/legacy role to a known key (legacy 'member' → engineer; unknown → viewer)."""
    if role == "owner":
        return "owner"
    if role in ROLE_KEYS:
        return role
    if role == "member":
        return "engineer"
    return "viewer"


def is_assignable(role):
    return role in ASSIGNABLE_ROLES


def effective_matrix(custom=None):
    """The full role→[permission keys] matrix: owner=all, non-owner = custom override or default."""
    custom = custom or {}
    matrix = {"owner": list(PERMISSION_KEYS)}
    for role in ASSIGNABLE_ROLES:
        if isinstance(custom.get(role), list):
            matrix[role] = [k for k in PERMISSION_KEYS if k in custom[role]]   # sanitize to known keys
        else:
            matrix[role] = list(DEFAULT_MATRIX.get(role, []))
    return matrix


def permissions_for(role, custom=None):
    return effective_matrix(custom).get(normalize_role(role), [])


def can(role, permission, custom=None):
    return permission in permissions_for(role, custom)
