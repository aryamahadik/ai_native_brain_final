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

    # --- a REGULAR member gets BASELINE + its role's cautious defaults (+ AI on Max) ---
    ENG_DEF = {"initiative.measure_act", "reports.update"}
    MGR_DEF = {"initiative.measure_act", "launch.take_reading", "reports.update", "livechat.manage_channels"}
    eng_max = A.effective("engineer", "chat")
    check("max engineer = baseline + AI + engineer defaults", eng_max == set(A.BASELINE) | A.AI_ACTIONS | ENG_DEF)
    eng_power = A.effective("engineer", "power")
    check("power engineer = baseline + engineer defaults (no AI)", eng_power == set(A.BASELINE) | ENG_DEF)
    check("every member has baseline view/use", {"data.view", "products.view", "help.view"} <= eng_power)

    # --- SEAT CEILING: a power seat can never get AI, by any means ---
    check("power+manager cannot chat", not A.can("manager", "power", "chat.use"))
    check("AI not grantable to a power seat via per-user override",
          "chat.use" not in A.effective("engineer", "power", None, ["chat.use"], []))

    # --- custom ROLE = its FULL explicit set — admin has total freedom, incl. dropping baseline ---
    an = {"analyst": ["data.view", "reports.view", "integrations.manage"]}
    check("custom role = exactly its saved set", A.effective("analyst", "chat", an) == {"data.view", "reports.view", "integrations.manage"})
    check("custom role can DROP a baseline right", "products.view" not in A.effective("analyst", "chat", an))
    check("custom role AI stripped on a power seat", "chat.use" not in A.effective("x", "power", {"x": ["chat.use", "data.view"]}))
    check("custom role AI kept on a max seat", "chat.use" in A.effective("x", "chat", {"x": ["chat.use", "data.view"]}))
    check("role_full sanitizes unknown keys", A.role_full("z", {"z": ["data.view", "bogus"]}) == {"data.view"})
    # stale OLD-format role_permissions (pre-IAM 9-perm keys) must NOT wipe a role → fall back to defaults
    check("stale old-format custom falls back to role defaults",
          A.role_full("manager", {"manager": ["manage_members", "view_data", "run_investigations"]})
          == set(A.BASELINE) | A.DEFAULT_ELEVATED["manager"] | A.AI_ACTIONS)
    check("admin-emptied role stays empty (locked)", A.role_full("x", {"x": []}) == set())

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
    check("manager default = delivery-leadership subset", A.role_elevated("manager") == MGR_DEF)
    check("engineer default = cautious work subset", A.role_elevated("engineer") == ENG_DEF)
    check("viewer default = none (read-only)", A.role_elevated("viewer") == set())
    check("NO non-admin role gets admin/infra/destructive by default",
          not ((A.role_elevated("manager") | A.role_elevated("engineer")) &
               {"integrations.manage", "brain.run", "team.manage", "workspace.settings", "billing.manage",
                "storage.view_all", "products.edit", "data.add_node", "initiative.edit_any"}))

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
