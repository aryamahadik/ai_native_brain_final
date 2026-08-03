"""Gate: "Last active" is the LATEST real activity, everywhere it is shown.

    python3 -m tools.verify_last_active

No LLM, no ArcadeDB, no browser. Every check drives the REAL functions with the database stubbed, so
it proves behaviour rather than the presence of a string.

WHAT THIS EXISTS TO STOP COMING BACK
    The admin People table, the Admins & roles table, the user drawer and the workspace Team page all
    showed a column headed "Last active" that was fed `users.last_login_at` — a value written ONCE, at
    sign-in, on sessions that live 30 days. So somebody who used the product that morning read as a
    month idle, and somebody still on a valid pre-existing cookie read as "Never". The Team page did
    not even have the field: it rendered the JOIN DATE under that header.

    The fix is one resolver, auth.store.last_active_map, merging three signals and taking the LATEST:
    presence heartbeat, authenticated-request stamp, sign-in. These gates pin the merge, the liveness
    rule, the write that produces the middle signal, and the surfaces that read it.
"""
import os
import sys
import time
import types
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

FAILS = []
CHECKS = [0]


def check(gate, label, got, want):
    CHECKS[0] += 1
    if got != want:
        FAILS.append(f"[{gate}] {label}\n      got:  {got!r}\n      want: {want!r}")


def truthy(gate, label, cond):
    CHECKS[0] += 1
    if not cond:
        FAILS.append(f"[{gate}] {label} — expected true")


# ── DB stub ───────────────────────────────────────────────────────────────────
# Stands in for auth.db. Reads are served from in-memory tables; writes are recorded verbatim so a
# gate can assert on the exact statement + params that would have hit ArcadeDB.
class StubDB:
    def __init__(self, tables=None):
        self.tables = tables or {}
        self.writes = []
        self.reads = []

    def aq(self, sql, params=None):
        self.reads.append((sql, dict(params or {})))
        low = sql.lower()
        for name in ("user_presence", "sessions", "users"):
            if f" from {name}" in low:
                rows = list(self.tables.get(name, []))
                break
        else:
            return []
        if " in [" in low:                      # the scoped shape
            wanted = {v for k, v in (params or {}).items() if k.startswith("p")}
            key = "user_id" if name != "users" else "id"
            rows = [r for r in rows if r.get(key) in wanted]
        cap = (params or {}).get("cap")
        if cap:
            rows = rows[: int(cap)]
        return [dict(r) for r in rows]

    def ac(self, sql, params=None):
        self.writes.append((sql, dict(params or {})))
        return [{"count": 1}]


def with_db(tables):
    from auth import store as auth_store
    stub = StubDB(tables)
    auth_store.db = stub
    return stub


EPOCH_NOW = 1_800_000_000.0


def iso(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


# ── G1: timestamp parsing across the three representations that actually exist ────────────────────
def g1():
    from auth import store as s
    g = "G1 to_epoch"
    check(g, "epoch float", s.to_epoch(EPOCH_NOW), EPOCH_NOW)
    check(g, "epoch int", s.to_epoch(int(EPOCH_NOW)), EPOCH_NOW)
    check(g, "epoch as string (ArcadeDB can hand back a stringified number)",
          s.to_epoch(str(EPOCH_NOW)), EPOCH_NOW)
    # now_iso() writes a NAIVE utc string; reading it as local time would shift every stamp by the
    # server's offset — the exact bug that made a relative label read "in 5 hours".
    check(g, "naive ISO is UTC", s.to_epoch(iso(EPOCH_NOW)), EPOCH_NOW)
    check(g, "ISO with Z", s.to_epoch(iso(EPOCH_NOW) + "Z"), EPOCH_NOW)
    check(g, "ISO with offset honours the offset",
          s.to_epoch("2027-01-01T05:00:00+05:00"), s.to_epoch("2027-01-01T00:00:00"))
    check(g, "ISO with microseconds", s.to_epoch(iso(EPOCH_NOW) + ".123456"), EPOCH_NOW + 0.123456)
    check(g, "space separator", s.to_epoch(iso(EPOCH_NOW).replace("T", " ")), EPOCH_NOW)
    for bad, why in [(None, "None"), ("", "empty"), (0, "zero epoch = absent, not 1970"),
                     ("0", "zero string"), ("never", "prose"), (True, "bool is not a timestamp"),
                     ("2027-13-45", "impossible date"), (-5, "negative"),
                     (float("nan"), "NaN (compares False against everything, would sort at random)"),
                     (float("inf"), "inf"), ("1e400", "a string that floats to inf"),
                     (99_999_999_999_999, "past what a date can represent")]:
        check(g, f"unusable: {why}", s.to_epoch(bad), None)
    check(g, "epoch_to_iso round-trips", s.to_epoch(s.epoch_to_iso(EPOCH_NOW)), EPOCH_NOW)
    check(g, "epoch_to_iso matches now_iso()'s shape", len(s.epoch_to_iso(EPOCH_NOW)), len(s.now_iso()))
    check(g, "epoch_to_iso(None)", s.epoch_to_iso(None), None)


# ── G2: the merge takes the LATEST, and names which signal won ────────────────────────────────────
def g2():
    from auth import store as s
    g = "G2 merge"
    now = EPOCH_NOW
    users = [
        {"id": "u_beat", "last_login_at": iso(now - 30 * 86400)},   # signed in a month ago…
        {"id": "u_req", "last_login_at": iso(now - 30 * 86400)},
        {"id": "u_login", "last_login_at": iso(now - 60)},
        {"id": "u_none", "last_login_at": None},
        {"id": "u_stale_beat", "last_login_at": iso(now - 10)},
    ]
    with_db({
        "users": users,
        "user_presence": [
            {"user_id": "u_beat", "last_active": now - 20},          # …but is in the app right now
            {"user_id": "u_stale_beat", "last_active": now - 9000},  # older than their sign-in
        ],
        "sessions": [
            {"user_id": "u_req", "last_seen_at": now - 300},
            {"user_id": "u_req", "last_seen_at": now - 9000},        # an older device must not win
            {"user_id": "u_login", "last_seen_at": now - 7200},
        ],
    })
    m = s.last_active_map(users, now=now)

    check(g, "heartbeat beats a month-old sign-in", round(m["u_beat"]["at"]), round(now - 20))
    check(g, "…and says so", m["u_beat"]["source"], "presence")
    check(g, "THE HEADLINE BUG: a daily user no longer reads as a month idle",
          m["u_beat"]["at"] > s.to_epoch(users[0]["last_login_at"]), True)

    check(g, "request stamp beats a month-old sign-in", round(m["u_req"]["at"]), round(now - 300))
    check(g, "…and says so", m["u_req"]["source"], "request")
    check(g, "newest device wins across a user's sessions", round(m["u_req"]["at"]), round(now - 300))

    check(g, "a fresh sign-in beats an older request stamp", round(m["u_login"]["at"]), round(now - 60))
    check(g, "…and says so", m["u_login"]["source"], "login")

    check(g, "a STALE heartbeat never beats a newer sign-in", round(m["u_stale_beat"]["at"]), round(now - 10))
    check(g, "…and says so", m["u_stale_beat"]["source"], "login")

    check(g, "no signal at all -> no timestamp", m["u_none"]["at"], None)
    check(g, "no signal at all -> no source (renders 'Never')", m["u_none"]["source"], None)
    check(g, "every wanted account is present", sorted(m), sorted(u["id"] for u in users))
    check(g, "at_iso is the ISO of at", m["u_beat"]["at_iso"], iso(now - 20))
    check(g, "seconds_ago", round(m["u_beat"]["seconds_ago"]), 20)

    # tie -> the most precise signal, so a source label is never arbitrary
    with_db({"users": [{"id": "t", "last_login_at": iso(now)}],
             "user_presence": [{"user_id": "t", "last_active": now}],
             "sessions": [{"user_id": "t", "last_seen_at": now}]})
    check(g, "an exact tie resolves to the most precise signal",
          s.last_active_map([{"id": "t", "last_login_at": iso(now)}], now=now)["t"]["source"], "presence")


# ── G3: ONLINE is a claim about right now — only the heartbeat can make it ────────────────────────
def g3():
    from auth import store as s
    g = "G3 online"
    now = EPOCH_NOW
    users = [{"id": x, "last_login_at": None} for x in ("live", "justmissed", "reqonly", "nothing")]
    with_db({
        "users": users,
        "user_presence": [
            {"user_id": "live", "last_active": now - 10},
            {"user_id": "justmissed", "last_active": now - (s.ONLINE_WINDOW_SECONDS + 5)},
        ],
        # A request stamp is throttled to one write a MINUTE. Reading it as liveness would light
        # somebody up long after they closed the tab, so it must never set `online`.
        "sessions": [{"user_id": "reqonly", "last_seen_at": now - 1}],
    })
    m = s.last_active_map(users, now=now)
    check(g, "fresh heartbeat -> online", m["live"]["online"], True)
    check(g, "heartbeat past the window -> not online", m["justmissed"]["online"], False)
    check(g, "…but it still counts as their last-active", round(m["justmissed"]["at"]),
          round(now - (s.ONLINE_WINDOW_SECONDS + 5)))
    check(g, "a 1-second-old REQUEST stamp is not 'online'", m["reqonly"]["online"], False)
    check(g, "…but it is their last-active", round(m["reqonly"]["at"]), round(now - 1))
    check(g, "no signal -> not online", m["nothing"]["online"], False)

    # 'Invisible' promises "appear offline to EVERYONE". On a PEER surface the status dot already
    # honours it, so the column beside it must not contradict the dot on the same row. The back-office
    # deliberately does not pass the flag — an operator needs the fact about accounts they issued.
    users2 = [{"id": "ghost", "last_login_at": iso(now - 5 * 86400)}]
    with_db({"users": users2,
             "user_presence": [{"user_id": "ghost", "last_active": now - 5, "status": "invisible"}],
             "sessions": []})
    peer = s.last_active_map(users2, now=now, respect_invisible=True)["ghost"]
    admin = s.last_active_map(users2, now=now)["ghost"]
    check(g, "peer surface: an invisible member is not shown online", peer["online"], False)
    check(g, "peer surface: their heartbeat does not leak as a fresh timestamp either",
          round(peer["at"]), round(now - 5 * 86400))
    check(g, "peer surface: falls back to a coarse signal", peer["source"], "login")
    check(g, "back-office keeps the truth", admin["online"], True)
    check(g, "back-office keeps the real timestamp", round(admin["at"]), round(now - 5))
    # a NON-invisible status is untouched by the flag
    with_db({"users": users2,
             "user_presence": [{"user_id": "ghost", "last_active": now - 5, "status": "dnd"}],
             "sessions": []})
    check(g, "the flag only affects 'invisible', not away/dnd/in_call",
          s.last_active_map(users2, now=now, respect_invisible=True)["ghost"]["online"], True)

    # SIGN-OUT ENDS PRESENCE IMMEDIATELY. Without this, going offline is INFERRED from a heartbeat
    # that stops arriving, so a signed-out account stayed "online" for the rest of the 90s TTL and
    # only then did a viewer's next poll notice — the 2-5 minute lag this exists to remove.
    out_users = [{"id": "left", "last_login_at": None}]
    with_db({"users": out_users,
             "user_presence": [{"user_id": "left", "last_active": now - 5, "offline_at": now - 4}],
             "sessions": []})
    left = s.last_active_map(out_users, now=now)["left"]
    check(g, "a sign-out flips 'online' at once, without waiting out the TTL", left["online"], False)
    check(g, "…but their last-active is UNCHANGED — they were active right up to signing out",
          round(left["at"]), round(now - 5))
    check(g, "…and it is still attributed to the heartbeat", left["source"], "presence")

    # signing back IN clears it with no extra write: the fresh beat is newer than the sign-out stamp
    with_db({"users": out_users,
             "user_presence": [{"user_id": "left", "last_active": now - 2, "offline_at": now - 600}]})
    check(g, "signing back in restores 'online' by itself",
          s.last_active_map(out_users, now=now)["left"]["online"], True)

    # a stamp at the exact same instant must resolve to OFFLINE — never claim someone is still here
    with_db({"users": out_users,
             "user_presence": [{"user_id": "left", "last_active": now - 5, "offline_at": now - 5}]})
    check(g, "an exact tie resolves in favour of 'they left'",
          s.last_active_map(out_users, now=now)["left"]["online"], False)

    # and a stale sign-out stamp must not haunt a live session
    with_db({"users": out_users, "user_presence": [{"user_id": "left", "last_active": now - 5}]})
    check(g, "no sign-out recorded -> unaffected", s.last_active_map(out_users, now=now)["left"]["online"], True)


# ── G4: the two fetch paths agree, and nobody else's activity leaks in ────────────────────────────
def g4():
    from auth import store as s
    g = "G4 fetch paths"
    now = EPOCH_NOW
    users = [{"id": f"u{i}", "last_login_at": None} for i in range(12)]
    tables = {
        "users": users,
        "user_presence": [{"user_id": f"u{i}", "last_active": now - i} for i in range(12)]
                          + [{"user_id": "stranger", "last_active": now}],
        "sessions": [{"user_id": f"u{i}", "last_seen_at": now - 1000 - i} for i in range(12)]
                     + [{"user_id": "stranger", "last_seen_at": now}],
    }
    stub = with_db(tables)
    scoped_max = s._ACTIVITY_SCOPED_MAX
    try:
        s._ACTIVITY_SCOPED_MAX = 100          # small set -> scoped IN lookup
        scoped = s.last_active_map(users, now=now)
        scoped_reads = [r for r in stub.reads if " in [" in r[0].lower()]
        s._ACTIVITY_SCOPED_MAX = 0            # force the capped-scan path
        stub.reads.clear()
        scanned = s.last_active_map(users, now=now)
        scan_reads = [r for r in stub.reads if " in [" in r[0].lower()]
    finally:
        s._ACTIVITY_SCOPED_MAX = scoped_max
    check(g, "scoped path actually used the IN lookup", len(scoped_reads) >= 2, True)
    check(g, "scan path did NOT use the IN lookup", scan_reads, [])
    check(g, "both paths return the identical map", scoped, scanned)
    check(g, "a non-member's activity never appears", "stranger" in scoped, False)
    check(g, "a non-member's activity never wins someone else's row",
          round(scoped["u0"]["at"]), round(now))

    # last_active_for is the same answer for one account
    one = s.last_active_for("u3", user_row={"last_login_at": None})
    check(g, "last_active_for agrees with the map", round(one["at"]), round(scoped["u3"]["at"]))
    check(g, "last_active_for on an unknown id is safe", s.last_active_for(None)["at"], None)


# ── G5: a broken signal degrades to the others, never to an exception ─────────────────────────────
def g5():
    from auth import store as s
    g = "G5 resilience"
    now = EPOCH_NOW
    users = [{"id": "u", "last_login_at": iso(now - 500)}]

    class Broken(StubDB):
        def aq(self, sql, params=None):
            if "user_presence" in sql:
                raise RuntimeError("presence table unavailable")
            return super().aq(sql, params)

    stub = Broken({"users": users, "sessions": [{"user_id": "u", "last_seen_at": now - 100}]})
    s.db = stub
    s._ACTIVITY_READ_WARNED.clear()
    import io as _io
    import contextlib as _ctx
    buf = _io.StringIO()
    with _ctx.redirect_stdout(buf):
        m = s.last_active_map(users, now=now)
        s.last_active_map(users, now=now)
    check(g, "a dead presence read drops ONE signal, not the answer", round(m["u"]["at"]), round(now - 100))
    check(g, "…and the surviving source is named", m["u"]["source"], "request")
    # A degraded signal that says nothing looks identical to "this person was not active".
    truthy(g, "a failed activity read is REPORTED, not swallowed", "user_presence read failed" in buf.getvalue())
    check(g, "…but only once, not once per request", buf.getvalue().count("read failed"), 1)

    class AllBroken(StubDB):
        def aq(self, sql, params=None):
            raise RuntimeError("db down")

    s.db = AllBroken({})
    with _ctx.redirect_stdout(_io.StringIO()):     # the degradation notice is asserted above
        m = s.last_active_map(users, now=now)
    check(g, "every activity read failing still yields the sign-in floor", round(m["u"]["at"]), round(now - 500))
    check(g, "…and never raises into a listing", m["u"]["source"], "login")
    check(g, "empty input is empty output", s.last_active_map([]), {})


# ── G6: the WRITE that produces the request signal ────────────────────────────────────────────────
def g6():
    from auth import store as s
    from auth import security as sec
    g = "G6 session stamp"
    now = time.time()
    token = "tok"
    sid = sec.sha256_hex(token)

    def run(row):
        stub = with_db({"sessions": [dict(row, id=sid)]})
        out = s.get_session_by_token(token)
        return stub, out

    fresh_abs = now + sec.SESSION_TTL_SECONDS
    # 1) a session never seen before gets stamped
    stub, _ = run({"user_id": "u", "abs_expires_at": fresh_abs,
                   "expires_at": now + sec.SESSION_IDLE_TTL_SECONDS})
    stamps = [w for w in stub.writes if "last_seen_at" in w[0]]
    check(g, "an unstamped session is stamped on first authenticated read", len(stamps), 1)
    check(g, "one statement, not two (the write budget is unchanged)", len(stub.writes), 1)
    truthy(g, "the stamp param name is neutral (reserved-word trap)", ":lastseen" in stamps[0][0])

    # 2) throttle — a stamp seconds old must not write again
    stub, _ = run({"user_id": "u", "abs_expires_at": fresh_abs,
                   "expires_at": now + sec.SESSION_IDLE_TTL_SECONDS, "last_seen_at": now - 5})
    check(g, "throttled: no write within the minute", stub.writes, [])

    stub, _ = run({"user_id": "u", "abs_expires_at": fresh_abs,
                   "expires_at": now + sec.SESSION_IDLE_TTL_SECONDS,
                   "last_seen_at": now - (s._SEEN_MIN_DELTA_SECONDS + 5)})
    check(g, "past the throttle: one write", len(stub.writes), 1)

    # 3) THE REASON THE STAMP HAS ITS OWN THROTTLE. Near the absolute cap `expires_at` clamps to
    #    abs_expires_at and stops advancing, so the slide condition is permanently false. A stamp
    #    nested inside that branch would freeze for the session's final week.
    near_cap = now + 3600
    stub, _ = run({"user_id": "u", "abs_expires_at": near_cap, "expires_at": near_cap,
                   "last_seen_at": now - 3600})
    stamps = [w for w in stub.writes if "last_seen_at" in w[0]]
    check(g, "still stamps when the expiry slide has clamped and stopped", len(stamps), 1)
    truthy(g, "…and does not extend the expiry past its cap", "expires_at=:exp" not in stamps[0][0])

    # 4) impersonation: an admin acting AS a user must not fake that user's activity
    stub, _ = run({"user_id": "u", "abs_expires_at": fresh_abs, "expires_at": now + 600,
                   "is_impersonation": True})
    check(g, "impersonation writes nothing at all", stub.writes, [])

    # 5) legacy row (pre-SEC-P4, no absolute cap) still gets its backfill, now in one statement
    stub, out = run({"user_id": "u", "expires_at": now + 20 * 86400,
                     "created_at": iso(now - 3 * 86400)})
    check(g, "legacy backfill still happens", len(stub.writes), 1)
    sql = stub.writes[0][0]
    for col in ("abs_expires_at=:abs", "expires_at=:exp", "last_seen_at=:lastseen"):
        truthy(g, f"legacy write carries {col}", col in sql)
    truthy(g, "legacy expiry is clamped DOWN to the idle window",
           out["expires_at"] <= now + sec.SESSION_IDLE_TTL_SECONDS + 2)

    # 6) an expired session is still GC'd and returns None — unchanged
    stub, out = run({"user_id": "u", "abs_expires_at": now - 10, "expires_at": now - 10})
    check(g, "expired session still returns None", out, None)
    truthy(g, "expired session is still deleted", any("DELETE" in w[0] for w in stub.writes))

    # 7) the returned row carries the new stamp so a caller sees it without a re-read
    stub, out = run({"user_id": "u", "abs_expires_at": fresh_abs,
                     "expires_at": now + sec.SESSION_IDLE_TTL_SECONDS})
    truthy(g, "the returned row carries last_seen_at", float(out.get("last_seen_at") or 0) > 0)

    # 8) a write failure must never break authentication
    class WriteFails(StubDB):
        def ac(self, sql, params=None):
            raise RuntimeError("write conflict")

    s.db = WriteFails({"sessions": [{"id": sid, "user_id": "u", "abs_expires_at": fresh_abs,
                                     "expires_at": now + sec.SESSION_IDLE_TTL_SECONDS}]})
    check(g, "a failed stamp still authenticates the request",
          (s.get_session_by_token(token) or {}).get("user_id"), "u")


# ── G7: the admin surfaces read the merged value ──────────────────────────────────────────────────
def g7():
    from auth import store as auth_store
    from admin import store as admin_store
    g = "G7 admin"
    now = time.time()

    users = [
        {"id": "a", "email": "a@x.com", "name": "Ada", "created_at": iso(now - 90 * 86400),
         "last_login_at": iso(now - 40 * 86400)},                       # month-old login, active today
        {"id": "b", "email": "b@x.com", "name": "Bo", "created_at": iso(now - 90 * 86400),
         "last_login_at": iso(now - 40 * 86400)},                       # month-old login, idle
        {"id": "c", "email": "c@x.com", "name": "Cy", "created_at": iso(now - 2 * 86400)},  # never
    ]
    tables = {
        "users": users,
        "user_presence": [{"user_id": "a", "last_active": now - 15}],
        "sessions": [],
    }
    with_db(tables)
    # admin.store binds the db module under its OWN name, so stubbing auth.store's alone would leave
    # it reading a real ArcadeDB. Build the affiliation index through the REAL function so the row
    # shape here can never drift from the one production builds.
    admin_store.db = StubDB(tables)
    activity = auth_store.last_active_map(users)
    idx = admin_store._affiliation_index()
    idx["_users"] = {u["id"]: u for u in users}
    rows = [admin_store._shape_row(u, {}, idx, activity) for u in users]
    by_id = {r["id"]: r for r in rows}

    check(g, "row carries the merged timestamp", by_id["a"]["last_active_at"], activity["a"]["at_iso"])
    check(g, "row carries the source", by_id["a"]["last_active_source"], "presence")
    check(g, "row carries live state", by_id["a"]["online"], True)
    check(g, "an idle account is not online", by_id["b"]["online"], False)
    check(g, "an idle account still shows its sign-in", by_id["b"]["last_active_at"],
          auth_store.epoch_to_iso(auth_store.to_epoch(users[1]["last_login_at"])))
    check(g, "a never-signed-in account has no timestamp", by_id["c"]["last_active_at"], None)
    check(g, "last_login_at keeps its ORIGINAL meaning (sign-in), unchanged",
          by_id["a"]["last_login_at"], users[0]["last_login_at"])

    # sorting: the two accounts have IDENTICAL logins, so only the merged value can order them
    keyfn, rev = admin_store._SORTS["last_active_desc"]
    order = [r["id"] for r in sorted(rows, key=keyfn, reverse=rev)]
    check(g, "'Last active' sort puts the genuinely active account first", order[0], "a")
    check(g, "…and the never-active account last", order[-1], "c")
    check(g, "the legacy sort key still resolves", "last_login_desc" in admin_store._SORTS, True)
    check(g, "the legacy sort key now sorts by the same merged value",
          admin_store._SORTS["last_login_desc"][0], keyfn)
    check(g, "ascending variant exists", "last_active_asc" in admin_store._SORTS, True)

    # the dormancy filter behind broadcast email must agree with the column
    days = admin_store._last_active_map(rows)
    truthy(g, "dormancy sees the active account as active (<1 day)", days["a"] < 1)
    truthy(g, "dormancy sees the idle account as ~40 days", 39 < days["b"] < 41)
    check(g, "an account with no signal is absent, so it is never mailed as 'inactive'",
          "c" in days, False)

    # CSV: appended, never inserted — a position-keyed import stays valid
    header_old = ["id", "name", "email", "status", "relationship", "plan", "effective_plan",
                  "plan_source", "sponsor", "seat_workspace", "seat_type", "email_verified",
                  "is_admin", "admin_role", "workspaces_owned", "memberships", "tags",
                  "created_at", "last_login_at"]
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "admin", "store.py")).read()
    idx = src.index('writer.writerow(["id", "name", "email"')
    head = src[idx:src.index("])", idx)]
    for i, col in enumerate(header_old):
        truthy(g, f"CSV column {i} still '{col}'", head.index(f'"{col}"') > 0)
    truthy(g, "CSV order preserved (last_login_at before last_active_at)",
           head.index('"last_login_at"') < head.index('"last_active_at"'))
    for col in ("last_active_at", "last_active_source", "online_now"):
        truthy(g, f"CSV gained {col}", f'"{col}"' in head)


# ── G8: every surface that shows "Last active" reads the merged field ─────────────────────────────
def g8():
    g = "G8 surfaces"
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def read(p):
        return open(os.path.join(root, p)).read()

    # The whole point is that no surface is left on last_login_at while calling it "Last active".
    for path in ("admin-portal/src/pages/Users.jsx", "admin-portal/src/pages/Access.jsx"):
        src = read(path)
        truthy(g, f"{path} renders the shared LastActive cell", "<LastActive" in src)
        truthy(g, f"{path} no longer renders last_login_at as 'Last active'",
               "timeAgo(u.last_login_at)" not in src and "timeAgo(a.last_login_at)" not in src)
        # the polling mechanics now live in ONE hook (asserted below); the page just has to use it
        truthy(g, f"{path} refreshes itself so the value stays live", "useLiveRefresh(" in src)
        truthy(g, f"{path} background refresh is silent (no toast storm)",
               "quiet" in src and "!quiet" in src)

    drawer = read("admin-portal/src/pages/UserDrawer.jsx")
    truthy(g, "drawer shows the merged value", "u.last_active_at" in drawer)
    truthy(g, "drawer keeps the sign-in as its OWN, separately-labelled fact",
           "'Last sign-in'" in drawer)
    truthy(g, "drawer surfaces per-device last use", "s.last_seen_at" in drawer)

    bits = read("admin-portal/src/ui/bits.jsx")
    truthy(g, "one LastActive renderer exists", "export function LastActive" in bits)
    truthy(g, "…and it explains where a number came from", "ACTIVITY_SOURCE" in bits)

    team = read("frontend/components/team/TeamPage.js")
    truthy(g, "Team page uses the real field", "m.last_active_at" in team)
    truthy(g, "Team page no longer labels the JOIN DATE 'Last active'",
           "no per-member last-active field in the data" not in team)
    truthy(g, "Team page parses naive-UTC correctly", "const parseTs" in team)
    truthy(g, "Team page renders a relative last-active", "relTime(m.last_active_at)" in team)

    css = read("frontend/components/team/team.css")
    truthy(g, "Team live state uses the token that exists in THIS app (--success, not --ok)",
           "var(--success)" in css and "var(--ok," not in css)

    settings = read("frontend/components/settings/SettingsPage.js")
    truthy(g, "a person's own device list shows when each was last USED", "s.last_seen_at" in settings)
    truthy(g, "Settings parses naive-UTC correctly too", "if (s.includes('T')" in settings)

    routes = read("auth/routes.py")
    truthy(g, "the team payload ships last_active_at", '"last_active_at": act.get("at_iso")' in routes)
    truthy(g, "the team payload ships live state", '"online": bool(act.get("online"))' in routes)
    # ASSERT ON CODE, NOT ON TEXT. The first version of this check was a substring test — and it was
    # satisfied by the explanatory COMMENT sitting directly above the call, so removing the argument
    # left the gate green. Walk the AST for the actual keyword on the actual call instead.
    import ast

    def calls_with(path, fn_name, kwarg, want_value):
        found = []
        for node in ast.walk(ast.parse(read(path))):
            if not isinstance(node, ast.Call):
                continue
            name = getattr(node.func, "attr", getattr(node.func, "id", None))
            if name != fn_name:
                continue
            got = None
            for kw in node.keywords:
                if kw.arg == kwarg:
                    got = getattr(kw.value, "value", None)
            found.append(got)
        return found

    team_calls = calls_with("auth/routes.py", "last_active_map", "respect_invisible", True)
    check(g, "the team payload's call passes respect_invisible=True (AST, not a comment)",
          team_calls, [True])
    admin_calls = calls_with("admin/store.py", "last_active_map", "respect_invisible", True)
    truthy(g, "the back-office never suppresses the fact", admin_calls and set(admin_calls) == {None})
    truthy(g, "the personal session list ships last_seen_at",
           '"last_seen_at": store.epoch_to_iso(store.to_epoch(s.get("last_seen_at")))' in routes)
    # Sign-out must be wired at BOTH ends a session can end from, or the lag returns on one of them.
    signouts = calls_with("auth/routes.py", "mark_signed_out", "__none__", None)
    check(g, "sign-out and revoke-own-session both end presence", len(signouts), 2)
    truthy(g, "…guarded on having no session left (a phone still in the app stays online)",
           routes.count("if not store.list_user_sessions") >= 1)

    # The refresh an operator FEELS is the focus one — a second window already on screen never fires
    # visibilitychange, which is exactly the window they are looking at when they notice staleness.
    hook = read("admin-portal/src/lib/useLiveRefresh.js")
    truthy(g, "the live refresh wakes on window focus, not only tab visibility",
           "'focus'" in hook and "visibilitychange" in hook)
    truthy(g, "…and is throttled so a focus storm can't hammer the endpoint", "MIN_GAP_MS" in hook)
    for path in ("admin-portal/src/pages/Users.jsx", "admin-portal/src/pages/Access.jsx"):
        truthy(g, f"{path} uses the shared live-refresh hook", "useLiveRefresh(" in read(path))
    truthy(g, "the Team page wakes on focus too", "window.addEventListener('focus'" in team)

    admin_src = read("admin/store.py")
    for label, needle in [("user 360", "activity = auth_store.last_active_for(user_id"),
                          ("admins list", "activity = auth_store.last_active_map(rows)"),
                          ("company members", "member_activity = auth_store.last_active_map("),
                          ("user listing", "activity = auth_store.last_active_map(users)")]:
        truthy(g, f"{label} resolves activity through the shared resolver", needle in admin_src)
    truthy(g, "the listing exposes a live count", '"online_now": online_now' in admin_src)


# ── G9: nothing that already worked changed meaning ───────────────────────────────────────────────
def g9():
    from auth import store as s
    g = "G9 no regression"
    now = time.time()
    users = [{"id": "u", "last_login_at": iso(now - 100)}]
    with_db({"users": users, "user_presence": [], "sessions": []})

    check(g, "with NO new signals the answer is exactly the old one (the sign-in)",
          s.last_active_map(users, now=now)["u"]["at"], s.to_epoch(users[0]["last_login_at"]))

    # touch_login is untouched: still the sign-in stamp, still ISO, still on `users`
    stub = with_db({"users": users})
    s.touch_login("u")
    sql, params = stub.writes[-1]
    truthy(g, "touch_login still writes users.last_login_at", "UPDATE users SET last_login_at" in sql)
    truthy(g, "touch_login still writes an ISO string", "T" in str(params.get("ts")))

    # presence heartbeat is untouched
    stub = with_db({"user_presence": [{"user_id": "u"}]})
    s.touch_presence("u")
    truthy(g, "touch_presence still refreshes user_presence.last_active",
           "UPDATE user_presence SET last_active" in stub.writes[-1][0])

    # create_session deliberately does NOT stamp: an impersonation session is minted through this same
    # function and only marked afterwards, so stamping here would let an admin fake the user's activity.
    stub = with_db({})
    s.create_session("u")
    truthy(g, "create_session does not pre-stamp activity", "last_seen_at" not in stub.writes[-1][0])
    truthy(g, "create_session still records the session", "INSERT INTO sessions" in stub.writes[-1][0])

    # the online window is a knob, not a literal
    truthy(g, "the online window is configurable", s.ONLINE_WINDOW_SECONDS > 0)

    # mark_signed_out: records the END of presence WITHOUT rewriting when they were last active.
    stub = with_db({"user_presence": [{"user_id": "u", "last_active": now}]})
    s.mark_signed_out("u")
    sql, params = stub.writes[-1]
    truthy(g, "sign-out stamps offline_at", "UPDATE user_presence SET offline_at" in sql)
    truthy(g, "…and does NOT touch last_active (that history must survive)", "last_active" not in sql)
    truthy(g, "…with a neutral param name", ":goneat" in sql and "goneat" in params)

    # It must never be able to break a sign-out.
    class WriteFails(StubDB):
        def ac(self, sql, params=None):
            raise RuntimeError("presence write conflict")

    s.db = WriteFails({})
    s.mark_signed_out("u")   # must not raise
    CHECKS[0] += 1

    # revoking every session is a sign-out too (admin revoke / ban / password change all route here)
    stub = with_db({"sessions": [{"user_id": "u"}], "user_presence": [{"user_id": "u"}]})
    s.delete_user_sessions("u")
    truthy(g, "revoking all sessions also ends presence",
           any("offline_at" in w[0] for w in stub.writes))
    truthy(g, "…and still deletes the sessions", any("DELETE FROM sessions" in w[0] for w in stub.writes))


def main():
    for fn in (g1, g2, g3, g4, g5, g6, g7, g8, g9):
        try:
            fn()
        except Exception as exc:  # a gate that cannot run is a FAILURE, never a silent skip
            FAILS.append(f"[{fn.__name__}] raised {type(exc).__name__}: {exc}")
    print(f"\nlast-active gate — {CHECKS[0]} checks")
    if FAILS:
        print(f"\n{len(FAILS)} FAILED:\n")
        for f in FAILS:
            print("  " + f)
        return 1
    print("ALL PASS\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
