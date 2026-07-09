"""Regression tests for the tenant-isolation authorization core (iam/authz.py).
PER-USER model (no roles): each member holds an explicit permission set the owner assigns; AI is a
seat capability; the owner (creator) always holds everything. Run: python3 -m tests.iam_authz_test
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
    check("view/use perms are BASELINE",
          {"data.view", "products.view", "reports.view", "dashboard.view", "mytasks.view_own",
           "initiative.view"} <= A.BASELINE)
    check("DEFAULT_MEMBER_PERMS == baseline + AI (Max member chats out of the box; Power strips AI)",
          set(A.DEFAULT_MEMBER_PERMS) == set(A.BASELINE) | set(A.AI_ACTIONS))

    # --- sanitize: unknown keys dropped; initiative.view backfilled from any initiative capability ---
    check("sanitize drops unknown keys (protected always kept)", A.sanitize(["data.view", "bogus", "x.y"]) == {"data.view", "settings.personal"})
    check("sanitize backfills initiative.view from an initiative capability",
          "initiative.view" in A.sanitize(["initiative.create", "data.view"]))
    check("sanitize does NOT add initiative.view when no initiative capability",
          "initiative.view" not in A.sanitize(["data.view", "reports.view"]))

    # --- seat ceiling: AI only on a Max seat, never on Power (by any means) ---
    check("apply_seat_ceiling keeps AI on a Max seat",
          "chat.use" in A.apply_seat_ceiling({"chat.use", "data.view"}, "chat"))
    check("apply_seat_ceiling strips AI on a Power seat",
          "chat.use" not in A.apply_seat_ceiling({"chat.use", "data.view"}, "power"))
    check("effective_preview: full set on Max = everything", A.effective_preview(list(ALL), "chat") == ALL)
    check("effective_preview: full set on Power = everything minus AI",
          A.effective_preview(list(ALL), "power") == ALL - set(A.AI_ACTIONS))

    # --- per-user resolution (monkeypatched store + billing; no real DB) ---
    import auth.store as astore
    import billing.store as bstore
    _ws = {"id": "w1", "owner_id": "owner1"}
    astore.get_workspace_by_id = lambda wid: _ws
    astore.get_membership = lambda uid, wid: {"user_id": uid, "workspace_id": wid}
    _perm_rows = {}      # (uid,wid) -> {"perms":[...]}
    astore.get_member_permissions = lambda uid, wid: _perm_rows.get((uid, wid), {})
    _seats = {}          # (uid,wid) -> 'chat' | 'power'
    bstore.get_seat_type = lambda uid, wid: _seats.get((uid, wid), "chat")

    # owner = everything, on any seat, ignoring any stored set
    _seats[("owner1", "w1")] = "power"
    _perm_rows[("owner1", "w1")] = {"perms": ["data.view"]}
    check("owner = every permission (even on a Power seat, stored set ignored)",
          A.effective_for_member("owner1", "w1") == ALL)

    # a member the owner never configured → baseline (+ AI on a Max seat)
    _seats[("jay", "w1")] = "chat"
    check("unconfigured Max member = baseline + AI",
          A.effective_for_member("jay", "w1") == set(A.BASELINE) | set(A.AI_ACTIONS))
    _seats[("jay", "w1")] = "power"
    check("unconfigured Power member = baseline only (no AI)",
          A.effective_for_member("jay", "w1") == set(A.BASELINE))

    # the owner assigns an explicit set → that's exactly what the member gets (under the seat ceiling)
    _perm_rows[("jay", "w1")] = {"perms": ["dashboard.view", "products.edit", "chat.use"]}
    _seats[("jay", "w1")] = "chat"
    eff = A.effective_for_member("jay", "w1")
    # settings.personal is PROTECTED — always present (own account + logout), so it joins the assigned set
    check("assigned set on Max = that set + protected", eff == {"dashboard.view", "products.edit", "chat.use", "settings.personal"})
    check("member DENIED a section not in their set (dashboard yes, data no)",
          A.can_member("jay", "w1", "dashboard.view") and not A.can_member("jay", "w1", "data.view"))
    check("member GRANTED an elevated perm the owner turned on", A.can_member("jay", "w1", "products.edit"))
    _seats[("jay", "w1")] = "power"
    check("AI in the assigned set is INERT on a Power seat",
          "chat.use" not in A.effective_for_member("jay", "w1"))

    # owner can drop a BASELINE right to hide a section for one person
    _perm_rows[("jay", "w1")] = {"perms": ["products.view", "reports.view"]}   # no dashboard.view
    _seats[("jay", "w1")] = "chat"
    check("owner can DROP a baseline right (dashboard hidden for this member)",
          not A.can_member("jay", "w1", "dashboard.view"))
    # PROTECTED: personal settings (own account + logout) can NEVER be revoked, even if the owner tries
    _perm_rows[("jay", "w1")] = {"perms": ["products.view"]}   # owner saved a set WITHOUT settings.personal
    check("settings.personal is PROTECTED — always present (can't be locked out of own account/logout)",
          A.can_member("jay", "w1", "settings.personal"))
    check("PROTECTED survives an empty saved set", "settings.personal" in A.effective_preview([], "power"))

    # --- catalog integrity ---
    grouped = A.catalog_grouped()
    keys = {p["key"] for g in grouped for p in g["permissions"]}
    check("grouped catalog covers every permission", keys == ALL)
    check("catalog tags every perm with a tier", all(p["tier"] in ("baseline", "ai", "elevated")
                                                     for g in grouped for p in g["permissions"]))
    print()
    print(f"ALL PASS  (0 failed)" if not fails else f"{len(fails)} FAILED: {fails}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
