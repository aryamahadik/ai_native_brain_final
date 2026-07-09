"""Regression tests for the tenant-isolation authorization core (iam/authz.py).
Model: BASELINE (auto) + AI (by seat) + ELEVATED (role/per-user grants). Pure, no DB.
Run: python3 -m tests.iam_authz_test   (exits non-zero on failure)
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

    # --- tiers wired correctly ---
    check("AI = chat.use + investigation.run", A.AI_ACTIONS == {"chat.use", "investigation.run"})
    check("baseline has no AI/elevated overlap", not (A.BASELINE & (A.AI_ACTIONS | A.ELEVATED)))
    check("elevated includes the admin capabilities",
          {"integrations.manage", "brain.run", "team.manage", "products.edit", "storage.view_all",
           "workspace.settings", "billing.manage"} <= A.ELEVATED)
    check("view/use perms are BASELINE not toggles",
          {"data.view", "products.view", "reports.view", "dashboard.view", "mytasks.view_own"} <= A.BASELINE)

    # --- owner = creator = ALL, immutable, any seat ---
    check("owner = every permission on a power seat", A.effective("owner", "power") == ALL)
    check("owner override ignored (immutable)", A.effective("owner", "chat", None, [], ["chat.use", "data.view"]) == ALL)

    # --- admin = all except billing, always Max ---
    check("admin = all except billing.manage", A.effective("admin", "power") == ALL - {"billing.manage"})
    check("admin gets AI even on a power seat (admin implies Max)", A.can("admin", "power", "chat.use"))

    # --- a REGULAR member gets BASELINE by default (+ AI on Max), NOT elevated ---
    eng_max = A.effective("engineer", "chat")
    check("max engineer = baseline + AI (no elevated)", eng_max == set(A.BASELINE) | A.AI_ACTIONS)
    check("max engineer has NO elevated by default", not (eng_max & A.ELEVATED))
    eng_power = A.effective("engineer", "power")
    check("power engineer = baseline only (no AI)", eng_power == set(A.BASELINE))
    check("every member has baseline view/use", {"data.view", "products.view", "help.view"} <= eng_power)

    # --- SEAT CEILING: a power seat can never get AI, by any means ---
    check("power+manager cannot chat", not A.can("manager", "power", "chat.use"))
    check("AI not grantable to a power seat via per-user override",
          "chat.use" not in A.effective("engineer", "power", None, ["chat.use"], []))

    # --- ELEVATED via a custom ROLE (many people) ---
    custom = {"analyst": ["integrations.manage", "data.add_node"]}
    check("custom role grants elevated on top of baseline",
          A.effective("analyst", "chat", custom) == set(A.BASELINE) | A.AI_ACTIONS | {"integrations.manage", "data.add_node"})
    check("custom role sanitizes non-elevated keys",
          A.role_elevated("analyst", {"analyst": ["integrations.manage", "data.view", "bogus"]}) == {"integrations.manage"})

    # --- ELEVATED via a PER-USER override (one person) ---
    check("per-user grant adds an elevated capability",
          A.can("engineer", "chat", "products.edit", None, ["products.edit"], []))
    check("per-user revoke removes a baseline capability",
          not A.can("engineer", "chat", "data.view", None, [], ["data.view"]))
    check("per-user revoke removes AI from a max member",
          not A.can("engineer", "chat", "chat.use", None, [], ["chat.use"]))

    # --- default role elevated grants ---
    check("owner role_elevated = all elevated", A.role_elevated("owner") == set(A.ELEVATED))
    check("admin role_elevated = all except billing", A.role_elevated("admin") == set(A.ELEVATED) - {"billing.manage"})
    check("engineer/manager/viewer default elevated = none",
          A.role_elevated("engineer") == set() and A.role_elevated("manager") == set() and A.role_elevated("viewer") == set())

    # --- admin-only sections truly need an elevated grant ---
    for perm in ("integrations.manage", "brain.run", "storage.view_all", "team.manage", "workspace.settings"):
        check(f"plain engineer denied {perm}", not A.can("engineer", "chat", perm))
        check(f"admin allowed {perm}", A.can("admin", "chat", perm))

    # --- catalog integrity for the UI ---
    grouped = A.catalog_grouped()
    tiers = {p["tier"] for g in grouped for p in g["permissions"]}
    check("catalog tags every perm with a tier", tiers == {"baseline", "ai", "elevated"})
    check("grouped catalog covers every permission",
          sum(len(g["permissions"]) for g in grouped) == len(A.PERMISSION_KEYS))

    print(f"\n{'ALL PASS' if not fails else 'FAILURES: ' + ', '.join(fails)}  ({len(fails)} failed)")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
