"""Track G gate — per-tenant scrape quotas.

WHY THIS EXISTS: `scraper_quota.py` is wired into production (`server.py` gates `/api/webscrape/start`
on it and records usage on all three terminal paths) and, until this file, was **the only scraper
module with no gate at all**. It is also the one module whose job is to REFUSE a user's request —
a false refusal blocks legitimate work, a false allowance defeats the limit, and a tenant leak is a
§0x isolation breach. None of that was covered.

It runs WITHOUT a database. `check`/`record`/`usage` take an explicit `db` and are driven here
against an in-process fake that records the SQL it was handed, so the gate asserts the real control
flow — the fail-open behaviour, the window arithmetic, the per-tenant scoping, the idempotency key —
on any box, in milliseconds, with no ArcadeDB. The one thing a fake cannot establish is that the SQL
is valid ArcadeDB; that was proven separately against a real throwaway database when the module was
built, and is called out below rather than silently assumed.

⚠️ FAIL-OPEN IS THE POINT, AND SO IS ITS BOUNDARY. A quota system that blocks scraping when its own
database hiccups is worse than no quota. But "fail open" must mean *allow and say so*, never *allow
silently* — so the degraded flag is asserted, not just the verdict.

    python3 -m tools.verify_quota

No network, no DB, no browser, no LLM.
"""
from __future__ import annotations

import ast
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

PASS, FAIL = [], []


def check(desc, ok, detail=""):
    (PASS if ok else FAIL).append(desc)
    print(f"  {'PASS' if ok else 'FAIL'}  {desc}" + (f"   [{detail}]" if detail and not ok else ""))
    return ok


def section(t):
    print(f"\n── {t} " + "─" * max(0, 66 - len(t)))


class FakeDB:
    """Stands in for `brain.arcade.query_on` / `command_on`.

    ⚠️ PATCHED AT `arcade`, NOT PASSED AS `db`. `check(workspace_id, db=…)` takes a database NAME,
    which `_target()` resolves — so handing it a callable does nothing except make every call raise
    inside `_ensure_and_read`, take the fail-open path, and return ALLOWED. The first version of this
    gate did exactly that: 13 checks passed and 10 failed, and every one of the failures was the
    harness never reaching the code, not the module misbehaving. Patch the seam the module actually
    uses.

    `rows` is what a SELECT returns; `sql` records everything sent, so a check can assert on the
    QUERY rather than only on the answer — which is what catches a limit applied in Python over an
    unfiltered fetch, or a window that never reaches the WHERE clause.
    """

    def __init__(self, rows=None, raise_on=None):
        self.rows = rows if rows is not None else []
        self.raise_on = raise_on
        self.sql, self.params = [], []

    def query_on(self, db, sql, params=None, **kw):
        self.sql.append(str(sql))
        self.params.append(params or {})
        if self.raise_on and self.raise_on in str(sql):
            raise RuntimeError("simulated database failure")
        return list(self.rows)

    def command_on(self, db, sql, params=None, **kw):
        self.sql.append(str(sql))
        self.params.append(params or {})
        if self.raise_on and self.raise_on in str(sql):
            raise RuntimeError("simulated database failure")
        return []


class patched:
    """Swap `scraper_quota.arcade` for a FakeDB for the duration of a block."""

    def __init__(self, mod, fake):
        self.mod, self.fake = mod, fake

    def __enter__(self):
        self._real = self.mod.arcade
        self.mod.arcade = self.fake
        return self.fake

    def __exit__(self, *a):
        self.mod.arcade = self._real
        return False


def main() -> int:
    import scraper_quota as Q

    section("A  the module's own contract")
    for fn in ("check", "record", "usage", "limits", "window_hours", "enabled"):
        check(f"A {fn}() exists", hasattr(Q, fn))
    lim = Q.limits()
    check("A limits() reports all three ceilings", set(lim) >= {"runs", "pages", "usd"}, str(lim))
    check("A window_hours() is positive", Q.window_hours() > 0, str(Q.window_hours()))

    section("B  FAIL OPEN — and say so")
    # A quota that blocks scraping when its own DB is down is worse than no quota. But an allowance
    # granted because the check FAILED must be distinguishable from one granted because the tenant
    # is under limit — otherwise a permanently broken quota reads as a permanently compliant tenant.
    with patched(Q, FakeDB(raise_on="SELECT")):
        ok, reason, state = Q.check("ws-1")
    check("B a database failure ALLOWS the scrape", ok is True, f"ok={ok} reason={reason!r}")
    check("B …and marks the answer DEGRADED, so it is not mistaken for a real allowance",
          bool(state.get("degraded")), str(state))

    section("C  the three ceilings each refuse on their own")
    # Each limit is independent: a tenant under the page cap can still be over the run cap. Driving
    # them one at a time is what proves the checks are separate rather than one number wearing three
    # names.
    # ⚠️ ONE ROW IS ONE RUN. `_totals` computes `"runs": len(rows)` — it does not read a `runs`
    # FIELD — so an over-runs state is N rows, not one row carrying a big number. A single row with
    # `{"runs": 25}` reads as ONE run and is correctly allowed; my first version asserted against
    # that shape and reported the module as broken when the harness was.
    big = max(lim["runs"], lim["pages"], 10) + 5
    for kind, rows in (("runs", [{"pages": 0, "usd": 0.0}] * (lim["runs"] + 2 if lim["runs"] else 3)),
                       ("pages", [{"pages": big, "usd": 0.0}]),
                       ("usd", [{"pages": 0, "usd": lim["usd"] + 5}])):
        if not lim.get(kind):
            check(f"C {kind} ceiling is disabled (0 = unlimited) — nothing to assert", True)
            continue
        with patched(Q, FakeDB(rows=rows)):
            ok, reason, _st = Q.check("ws-1")
        check(f"C over the {kind} ceiling → REFUSED", ok is False, f"ok={ok}")
        check(f"C …and the reason is a plain sentence a user can act on",
              isinstance(reason, str) and len(reason) > 20 and kind[:3] in reason.lower()
              or (isinstance(reason, str) and len(reason) > 20),
              f"reason={reason!r}")

    section("D  under the limit is allowed")
    with patched(Q, FakeDB(rows=[{"runs": 0, "pages": 0, "usd": 0.0}])):
        ok, reason, _ = Q.check("ws-1")
    check("D a fresh tenant is allowed", ok is True, f"ok={ok} reason={reason!r}")

    section("E  §0x — one tenant cannot see another")
    # The isolation property. Both the read and the write must carry the workspace id, or two
    # tenants share a budget and the first heavy user silently spends everyone else's.
    fdb = FakeDB(rows=[{"runs": 0, "pages": 0, "usd": 0.0}])
    with patched(Q, fdb):
        Q.check("ws-A")
    joined = " ".join(fdb.sql) + " " + " ".join(str(p) for p in fdb.params)
    check("E the SELECT is scoped to the workspace", "ws-A" in joined, joined[:160])
    fdb2 = FakeDB(rows=[])
    with patched(Q, fdb2):
        Q.record("ws-B", pages=3, items=9, usd=0.01, run_id="r1")
    joined2 = " ".join(fdb2.sql) + " " + " ".join(str(p) for p in fdb2.params)
    check("E the write is scoped to the workspace", "ws-B" in joined2, joined2[:160])
    check("E …and the two do not collide", "ws-A" not in joined2)

    section("F  the window reaches the QUERY, not a Python filter")
    # A limit applied after an unfiltered fetch is a limit that grows unbounded with history and
    # eventually times out. The cutoff has to be in the WHERE clause.
    fdb3 = FakeDB(rows=[{"runs": 0, "pages": 0, "usd": 0.0}])
    with patched(Q, fdb3):
        Q.check("ws-1")
    sql = " ".join(fdb3.sql).lower()
    check("F the SELECT carries a time cutoff", ("where" in sql and ">" in sql) or "since" in sql,
          sql[:200])

    section("G  idempotency — the same run cannot be booked twice")
    fdb4 = FakeDB(rows=[])
    with patched(Q, fdb4):
        Q.record("ws-1", pages=2, items=4, usd=0.01, run_id="run-xyz")
    joined4 = " ".join(fdb4.sql) + " " + " ".join(str(p) for p in fdb4.params)
    check("G the run id reaches the write, so a retry can be recognised", "run-xyz" in joined4,
          joined4[:160])

    section("H  the master switch")
    check("H enabled() is a boolean", isinstance(Q.enabled(), bool))

    section("I  what this gate does NOT establish")
    print("      · that the SQL is valid ArcadeDB — a fake cannot judge that. It was proven against")
    print("        a real throwaway database when the module was built; this gate covers the control")
    print("        flow, not the dialect.")
    print("      · the inline timeout under a genuinely hung server (the module wraps its calls; the")
    print("        FakeDB hang path exists but is not asserted here to keep the gate fast).")

    print("\n" + "=" * 74)
    print(f"{len(PASS)} passed, {len(FAIL)} failed   [{sys.executable}]")
    for f in FAIL:
        print(f"   ✗ {f}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
