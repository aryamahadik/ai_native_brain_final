"""Platform-admin roles + permissions (the RBAC for the back-office itself).

Distinct from auth/roles.py (workspace roles). An admin user holds ONE admin_role; each role grants a
set of platform permissions. super_admin always holds everything (and is the only role that can grant
admin access or run destructive bulk ops). The default matrix is least-privilege; it is the single
source of truth (no DB override — admin access is too sensitive to be workspace-editable).
"""

# Ordered most → least privileged. `color` drives the premium role badges in the UI.
ADMIN_ROLES = [
    {"key": "super_admin", "label": "Super Admin", "rank": 100, "color": "#b30000",
     "desc": "Unrestricted. Manages other admins, destructive bulk ops, billing, and settings."},
    {"key": "admin", "label": "Admin", "rank": 80, "color": "#1863dc",
     "desc": "Manages users, plans, discounts, and limits. Cannot grant admin access or delete admins."},
    {"key": "billing", "label": "Billing", "rank": 60, "color": "#7a5cff",
     "desc": "Plans, subscriptions, discounts, credits, refunds, and invoices."},
    {"key": "support", "label": "Support", "rank": 40, "color": "#0e8a9b",
     "desc": "Views users, resets passwords, suspends, impersonates, and adds notes. No billing changes."},
    {"key": "analyst", "label": "Analyst", "rank": 30, "color": "#1d7a48",
     "desc": "Read-only analytics, usage, and exports across the platform."},
    {"key": "read_only", "label": "Read Only", "rank": 10, "color": "#75758a",
     "desc": "Read-only access to users and dashboards. No actions."},
]
ADMIN_ROLE_KEYS = [r["key"] for r in ADMIN_ROLES]

# Permission catalog (grouped for the matrix UI). Keys are stable.
ADMIN_PERMISSIONS = [
    {"key": "view_users",         "label": "View users & accounts",        "group": "Users"},
    {"key": "edit_users",         "label": "Edit user profiles",           "group": "Users"},
    {"key": "suspend_users",      "label": "Suspend / ban users",          "group": "Users"},
    {"key": "delete_users",       "label": "Delete user accounts",         "group": "Users"},
    {"key": "impersonate_users",  "label": "Impersonate (log in as)",      "group": "Users"},
    {"key": "manage_sessions",    "label": "Revoke sessions & reset auth", "group": "Users"},
    {"key": "manage_plans",       "label": "Assign & change plans",        "group": "Billing"},
    {"key": "manage_discounts",   "label": "Discounts, credits & comps",   "group": "Billing"},
    {"key": "manage_limits",      "label": "Rate limits & entitlement overrides", "group": "Billing"},
    {"key": "edit_catalog",       "label": "Edit the plan catalog",        "group": "Billing"},
    {"key": "view_billing",       "label": "View billing & revenue",       "group": "Billing"},
    {"key": "view_analytics",     "label": "View analytics & usage",       "group": "Insights"},
    {"key": "export_data",        "label": "Export reports & data",        "group": "Insights"},
    {"key": "manage_workspaces",  "label": "Manage workspaces & orgs",     "group": "Platform"},
    {"key": "manage_flags",       "label": "Feature flags & rollouts",     "group": "Platform"},
    {"key": "broadcast",          "label": "Announcements & broadcasts",   "group": "Platform"},
    {"key": "view_audit",         "label": "View the audit log",           "group": "Platform"},
    {"key": "manage_admins",      "label": "Grant / revoke admin access",  "group": "Platform"},
    {"key": "manage_settings",    "label": "Platform settings",            "group": "Platform"},
]
ADMIN_PERMISSION_KEYS = [p["key"] for p in ADMIN_PERMISSIONS]

# Default grants per role (super_admin = everything, handled separately).
_ALL = list(ADMIN_PERMISSION_KEYS)
DEFAULT_MATRIX = {
    "admin": [k for k in ADMIN_PERMISSION_KEYS
              if k not in ("manage_admins", "edit_catalog", "manage_settings", "delete_users")],
    "billing": ["view_users", "manage_plans", "manage_discounts", "manage_limits",
                "view_billing", "view_analytics", "export_data"],
    "support": ["view_users", "edit_users", "suspend_users", "impersonate_users",
                "manage_sessions", "view_analytics", "view_audit"],
    "analyst": ["view_users", "view_analytics", "view_billing", "export_data"],
    "read_only": ["view_users", "view_analytics"],
}


def normalize_role(role):
    return role if role in ADMIN_ROLE_KEYS else "support"


def effective_matrix():
    matrix = {"super_admin": list(ADMIN_PERMISSION_KEYS)}
    for r in ADMIN_ROLE_KEYS:
        if r == "super_admin":
            continue
        matrix[r] = list(DEFAULT_MATRIX.get(r, []))
    return matrix


def permissions_for(role):
    return effective_matrix().get(normalize_role(role), [])


def can(role, permission):
    if role == "super_admin":
        return True
    return permission in permissions_for(role)


def role_meta(role):
    for r in ADMIN_ROLES:
        if r["key"] == role:
            return r
    return ADMIN_ROLES[3]   # support
