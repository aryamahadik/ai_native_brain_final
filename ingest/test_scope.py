"""SOC 2 regression test for connection tenant-isolation. Run: `python3 -m ingest.test_scope`.

Proves: (1) the workspace filter is IN THE SQL the DB executes — not a post-fetch Python filter;
(2) an unscoped request with ≥2 workspaces FAILS CLOSED (returns nothing, never "the first tenant");
(3) a configured default workspace is honored deterministically; (4) LIVE — one workspace physically
cannot read another workspace's connections.
"""
import os

from ingest import scope


def test_sql_carries_workspace_filter():
    captured = {}

    def qfn(sql, params=None):
        captured["sql"] = sql
        captured["params"] = params or {}
        return []

    scope.connection_rows(qfn, "stripe", "WS_A", "USER_A")
    assert "workspace_id = :wid" in captured["sql"], captured["sql"]
    assert captured["params"].get("wid") == "WS_A", captured["params"]
    assert "owner_user_id = :uid" in captured["sql"], "owner-private must be SQL-scoped too"
    print("PASS: the workspace filter is IN THE SQL (DB-enforced, not post-fetch Python logic)")


def test_fail_closed_unscoped_multitenant():
    orig = scope._workspaces
    scope._workspaces = lambda: (3, None)     # pretend 3 tenants
    os.environ.pop("INGEST_DEFAULT_WORKSPACE", None)
    try:
        raised = False
        try:
            scope.effective_wid(None)
        except scope.CrossTenantDenied:
            raised = True
        assert raised, "unscoped + multi-tenant must raise CrossTenantDenied"
        # and the read helper returns [] (a bug-proof qfn that would leak is never even reached)
        rows = scope.connection_rows(lambda s, p=None: [{"id": "LEAK"}], "stripe", None, None)
        assert rows == [], f"fail-closed violated: {rows}"
        print("PASS: unscoped + multi-tenant FAILS CLOSED (returns nothing, never the first tenant)")
    finally:
        scope._workspaces = orig


def test_default_workspace_knob():
    orig = scope._workspaces
    scope._workspaces = lambda: (3, None)
    os.environ["INGEST_DEFAULT_WORKSPACE"] = "WS_DEFAULT"
    try:
        assert scope.effective_wid(None) == "WS_DEFAULT"
        print("PASS: INGEST_DEFAULT_WORKSPACE gives a deterministic unscoped default (no tenant guess)")
    finally:
        scope._workspaces = orig
        os.environ.pop("INGEST_DEFAULT_WORKSPACE", None)


def test_single_tenant_unscoped_ok():
    orig = scope._workspaces
    scope._workspaces = lambda: (1, "SOLE_WS")
    try:
        assert scope.effective_wid(None) == "SOLE_WS", "single-tenant unscoped resolves to the sole ws"
        scope._workspaces = lambda: (0, None)
        assert scope.effective_wid(None) is None, "zero-workspace legacy resolves to None (global)"
        print("PASS: single-tenant / legacy unscoped still works (sole workspace or global)")
    finally:
        scope._workspaces = orig


def test_live_cross_tenant_isolation():
    from brain import arcade
    q = lambda sql, p=None: arcade.query_on("atmos", sql, p)
    ATMOS = "2ff7e44c36a54ab690a9a5d81e857faf"   # atmosphor (has connections)
    KIMI = "d6952592dbee4b5ca115a05fea2efebd"    # kimi (has none)
    a = scope.connection_rows(q, "stripe", ATMOS, None)
    k = scope.connection_rows(q, "stripe", KIMI, None)
    assert len(k) == 0, f"CROSS-TENANT LEAK: kimi saw {len(k)} of atmosphor's stripe connections"
    assert all(r.get("workspace_id") == ATMOS for r in a), "a workspace read returned a foreign row"
    print(f"PASS: LIVE cross-tenant isolation (atmosphor stripe={len(a)}, kimi stripe={len(k)})")


if __name__ == "__main__":
    test_sql_carries_workspace_filter()
    test_fail_closed_unscoped_multitenant()
    test_default_workspace_knob()
    test_single_tenant_unscoped_ok()
    test_live_cross_tenant_isolation()
    print("\n✅ ALL CONNECTION-ISOLATION TESTS PASS")
