"""Regression tests for the tenant-isolation authorization core (iam/authz.py).
Pure, no DB/model — proves the seat ceiling, custom named roles, and admin-always-Max.
Run: python3 -m tests.iam_authz_test   (exits non-zero on any failure — CI-usable)
"""
import sys
from iam import authz as A

fails = []


def check(name, cond, detail=""):
    print(f"  [{'PASS' if cond else 'FAIL'}] {name}{('  ' + detail) if not cond else ''}")
    if not cond:
        fails.append(name)


def main():
    ALL = set(A.PERMISSION_KEYS)

    # --- owner = creator = ALL, any seat ---
    check("owner has every permission", A.effective("owner", "power") == ALL)
    check("owner keeps billing.manage even on a power seat", A.can("owner", "power", "billing.manage"))
    check("owner gets AI even if seat=power (admin always Max)", A.can("owner", "power", "chat.use"))

    # --- admin (delegated) = ALL except billing, always Max ---
    check("admin lacks billing.manage by default", not A.can("admin", "chat", "billing.manage"))
    check("admin has integrations.manage", A.can("admin", "chat", "integrations.manage"))
    check("admin gets AI even if seat=power (admin implies Max)", A.can("admin", "power", "chat.use"))

    # --- THE SEAT CEILING: a Power seat can NEVER get AI, even if the role grants it ---
    check("power+manager CANNOT chat", not A.can("manager", "power", "chat.use"))
    check("power+manager CANNOT run investigations", not A.can("manager", "power", "investigation.run"))
    check("max+manager CAN chat", A.can("manager", "chat", "chat.use"))
    check("power+manager CAN still view data (non-AI)", A.can("manager", "power", "data.view"))

    # --- a custom role with an AI perm is MASKED on a power seat (the boundary) ---
    custom = {"analyst": ["data.view", "reports.view", "chat.use"]}
    eff_power = A.effective("analyst", "power", custom)
    check("custom role: AI perm stripped on power seat", "chat.use" not in eff_power)
    check("custom role: non-AI perms kept on power seat", {"data.view", "reports.view"} <= eff_power)
    eff_max = A.effective("analyst", "chat", custom)
    check("custom role: AI perm allowed on max seat", "chat.use" in eff_max)

    # --- custom OVERRIDE of a system role ---
    over = {"viewer": ["data.view", "reports.view", "export"]}  # 'export' is bogus → ignored
    check("custom viewer override applies + sanitizes unknown keys",
          A.role_permissions("viewer", over) == {"data.view", "reports.view"})

    # --- viewer default = minimal, read-only ---
    check("viewer cannot manage team", not A.can("viewer", "chat", "team.manage"))
    check("viewer cannot run brain", not A.can("viewer", "chat", "brain.run"))
    check("viewer can view data", A.can("viewer", "chat", "data.view"))

    # --- admin-only sections truly admin-only for members ---
    for perm in ("integrations.manage", "brain.run", "storage.view_all", "team.manage", "workspace.settings"):
        check(f"engineer denied {perm}", not A.can("engineer", "chat", perm))
        check(f"admin allowed {perm}", A.can("admin", "chat", perm))

    # --- seat capability sets ---
    check("power seat capabilities exclude AI", A.seat_capabilities("power") == ALL - A.AI_ACTIONS)
    check("max seat capabilities = all", A.seat_capabilities("chat") == ALL)
    check("AI_ACTIONS = chat.use + investigation.run", A.AI_ACTIONS == {"chat.use", "investigation.run"})

    # --- catalog integrity for the UI ---
    grouped = A.catalog_grouped()
    n = sum(len(g["permissions"]) for g in grouped)
    check("grouped catalog covers every permission", n == len(A.PERMISSION_KEYS))
    check("effective_matrix includes custom roles",
          "analyst" in A.effective_matrix({"analyst": ["data.view"]}))

    print(f"\n{'ALL PASS' if not fails else 'FAILURES: ' + ', '.join(fails)}  ({len(fails)} failed)")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
