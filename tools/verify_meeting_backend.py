#!/usr/bin/env python3
"""
GATE: meeting join-token binding, finalize authorization, and transcript consent.

    python3 tools/verify_meeting_backend.py
    python3 tools/verify_meeting_backend.py --mutate

⚠️ THE ROUTE BODIES ARE LIFTED FROM server.py AND EXECUTED, not re-implemented and not grepped.
server.py cannot be imported here (it pulls torch and boots a world), so each handler's source is
extracted by AST and exec'd against stubs. A re-implementation would only prove itself correct, and
a substring check would be satisfied by the comment that explains the code -- both failure modes
this repo has been bitten by before.
"""
from __future__ import annotations

import argparse
import ast
import asyncio
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
SERVER = ROOT / "server.py"

PASS: list[str] = []
FAIL: list[str] = []


def check(ok: bool, group: str, msg: str) -> None:
    (PASS if ok else FAIL).append(f"{group}: {msg}")
    print(("PASS " if ok else "FAIL ") + f"[{group}] {msg}")


# ── lift a handler out of server.py ────────────────────────────────────────────────────────────
_TREE = ast.parse(SERVER.read_text(encoding="utf-8"))
_SRC = SERVER.read_text(encoding="utf-8")


def fn_node(name: str):
    for n in ast.walk(_TREE):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n
    raise SystemExit(f"FATAL: {name} not found in server.py")


def fn_src(name: str, mutate: str | None = None) -> str:
    node = fn_node(name)
    src = ast.get_source_segment(_SRC, node)
    if src is None:
        raise SystemExit(f"FATAL: could not read source of {name}")
    src = "\n".join(line for line in src.splitlines() if not line.lstrip().startswith("@"))
    if mutate:
        before = src
        if mutate == "count_not_identity":       # the pre-fix logic: a bare count with a `<=1` allowance
            src = src.replace(
                "_live_ids = meetings.livekit.room_participant_identities(_meeting_room(eid))",
                "_live_ids = None if meetings.livekit.room_participant_identities(_meeting_room(eid)) is None "
                "else list(meetings.livekit.room_participant_identities(_meeting_room(eid)))")
            src = src.replace("others = [i for i in _live_ids if i != uid]", "others = _live_ids[1:]")
        elif mutate == "no_consent_gate":
            src = src.replace("if not _consented:\n", "if False:\n")
        elif mutate == "consent_flag_only":      # too strict: drops legitimately-consented transcripts
            src = src.replace('bool(_ref.get("target_id"))', "False")
            src = src.replace("_consented = await run_in_threadpool(meetings.store.transcript_buffer_count, eid, db) > 0",
                              "_consented = False")
        else:
            raise SystemExit(f"unknown mutation {mutate}")
        if src == before:
            raise SystemExit(f"MUTATION {mutate!r} DID NOT APPLY to {name}")
    return src


class Obj:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def make_env(store, livekit, uid="alice"):
    async def run_in_threadpool(fn, *a, **kw):
        return fn(*a, **kw)
    env = {
        "_my_id": lambda: uid,
        "meetings": Obj(store=store, livekit=livekit),
        "_meeting_room": lambda e: f"room_{e}",
        "_auth_ctx": Obj(active_db=lambda: "ws_db"),
        "ARCADE_DB": "atmos",
        "threading": Obj(Thread=lambda **kw: Obj(start=lambda: kw["target"](*kw.get("args", ())))),
        "_route_meeting_transcript": lambda *a, **k: {"ok": True, "routed": "did"},
        "_parse_meeting_room": lambda r: ("ws_db", "ev1") if r else (None, None),
        "_valid_workspace_db": lambda d: d == "ws_db",
        "run_in_threadpool": run_in_threadpool,
        "print": lambda *a, **k: None,
    }
    return env


# ── G1 + G4: the join token is bound to the REAL instant ───────────────────────────────────────
def gate_join_ttl(mutate=None):
    import meetings.livekit as lk
    g = "G1 join-token window"

    node = fn_node("meeting_join_ep")
    seg = ast.get_source_segment(_SRC, node) or ""
    # AST, not substring: collect the string constants used as dict keys on `ev.get(...)` inside the
    # TTL block, so a mere mention in a comment cannot satisfy this.
    ev_keys = set()
    for n in ast.walk(ast.parse(seg.replace("@app.post(\"/api/meetings/{eid}/join\")\n", ""))):
        if (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "get"
                and isinstance(n.func.value, ast.Name) and n.func.value.id == "ev"
                and n.args and isinstance(n.args[0], ast.Constant)):
            ev_keys.add(n.args[0].value)
    check("ends_at_utc" in ev_keys, g, "join route reads the ends_at_utc column (AST, not a comment)")

    # behavioural: the same 1h meeting, joined 5 min in, from every zone -> one identical TTL
    now = datetime.now(timezone.utc)
    utc_end = (now + timedelta(minutes=55)).strftime("%Y-%m-%dT%H:%M:%SZ")
    ttl = max(300, lk.meeting_ttl(utc_end, grace=3600))
    check(3000 < ttl < lk.LIVEKIT_TOKEN_TTL_MAX, g,
          f"a meeting with 55 min left mints a usable token ({ttl}s), not the 300s floor")

    naive_bad = []
    for off in (13, 5.5, 1, 0, -4, -5, -7, -11):
        naive = (now + timedelta(hours=off, minutes=55)).strftime("%Y-%m-%dT%H:%M:%S")
        if max(300, lk.meeting_ttl(naive, grace=3600)) != ttl:
            naive_bad.append(off)
    check(len(naive_bad) >= 6, g,
          f"control: reading the NAIVE column really does diverge by zone ({len(naive_bad)}/8 offsets wrong) "
          "-- so this gate is not vacuous")

    check(lk.meeting_ttl(None) is None and lk.meeting_ttl("") is None and lk.meeting_ttl("junk") is None, g,
          "meeting_ttl declines unparseable input -> caller falls back to the default TTL")

    g = "G4 canonical helper is live"
    calls = {n.func.attr for n in ast.walk(_TREE)
             if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)}
    check("meeting_ttl" in calls, g, "server.py calls meeting_ttl (it was dead code)")


# ── G2: finalize cannot be used to end somebody else's live meeting ────────────────────────────
def gate_finalize(mutate=None):
    g = "G2 finalize authz"
    src = fn_src("meeting_finalize_ep", mutate)

    def run(*, caller, in_room, last, recording=True, buffered=2):
        ev = {"meeting_state": "live", "transcript_recording": recording,
              "guests": [{"user_id": "alice"}, {"user_id": "mallory"}], "transcript_ref": {}}
        ended = {"state": None, "rec": None}
        store = Obj(
            get_event_raw=lambda e, target=None: ev,
            meeting_audience=lambda e: ["alice", "mallory"],
            transcript_buffer_count=lambda e, target=None, after_seq=0: buffered,
            set_recording=lambda e, v: ended.__setitem__("rec", v),
            set_meeting_state=lambda e, s: ended.__setitem__("state", s),
        )
        livekit = Obj(room_participant_identities=lambda r: in_room)
        env = make_env(store, livekit, uid=caller)
        exec(compile(src, "<finalize>", "exec"), env)
        res = env["meeting_finalize_ep"](eid="ev1", last=last)
        return res, ended

    # THE EXPLOIT: mallory is invited but not in the room; alice is mid-meeting alone.
    res, ended = run(caller="mallory", in_room=["alice"], last=1)
    check(res.get("routed") == "waiting", g,
          "an invitee OUTSIDE the room claiming last=1 cannot end a meeting somebody else is in")
    check(ended["state"] is None and ended["rec"] is None, g,
          "...and that call mutates nothing (state and recording untouched)")

    # the legitimate case must still work
    res, ended = run(caller="alice", in_room=["alice"], last=1)
    check(res.get("queued") is True, g, "the genuine last participant still finalizes")
    check(ended["state"] == "ended" and ended["rec"] is False, g,
          "...and the meeting is closed so the sweep can reach it")

    # somebody else is still talking -> wait, even though the caller is also present
    res, _ = run(caller="alice", in_room=["alice", "bob"], last=1)
    check(res.get("routed") == "waiting", g, "two people in the room -> waiting, not ended")

    # empty room, caller already gone
    res, _ = run(caller="alice", in_room=[], last=1)
    check(res.get("queued") is True, g, "an empty room finalizes")

    # documented fallback: LiveKit unreachable -> trust the (audience-verified) caller
    res, _ = run(caller="alice", in_room=None, last=1)
    check(res.get("queued") is True, g, "LiveKit unreachable + last=1 -> documented fallback still finalizes")
    res, _ = run(caller="alice", in_room=None, last=0)
    check(res.get("routed") == "waiting", g, "LiveKit unreachable + last=0 -> waits")

    # a stranger is still refused outright by the audience gate
    res, _ = run(caller="eve", in_room=["alice"], last=1)
    check(res.get("error") == "not-invited", g, "a non-invitee is refused before any of this")


# ── G3: a transcript is only ever produced for a meeting somebody consented to record ──────────
def gate_transcript_consent(mutate=None):
    g = "G3 transcript consent"
    src = fn_src("meeting_transcript_ep", mutate)

    def run(*, recording, buffered, ref):
        routed = {"n": 0}
        ev = {"transcript_recording": recording, "transcript_ref": ref}
        store = Obj(get_event_raw=lambda e, target=None: ev,
                    transcript_buffer_count=lambda e, target=None, after_seq=0: buffered)
        env = make_env(store, Obj())
        env["_route_meeting_transcript"] = lambda *a, **k: (routed.__setitem__("n", routed["n"] + 1),
                                                            {"ok": True, "routed": "did"})[1]
        env["MEETING_AGENT_TOKEN"] = "tok"

        class Req:
            headers = {"x-agent-token": "tok"}

            async def json(self):
                return {"room": "ws_db__ev1", "transcript": "hello there"}

        exec(compile(src, "<transcript>", "exec"), env)
        res = asyncio.run(env["meeting_transcript_ep"](Req()))
        return res, routed["n"]

    res, n = run(recording=False, buffered=0, ref={})
    check(res.get("error") == "recording-off", g,
          "recording never on, nothing buffered -> REFUSED (this is the privacy hole)")
    check(n == 0, g, "...and no transcript page / initiative signal / inbox notification is produced")

    res, n = run(recording=True, buffered=0, ref={})
    check(n == 1, g, "recording on -> routed")

    res, n = run(recording=False, buffered=7, ref={})
    check(n == 1, g,
          "recording stopped before shutdown but captions were buffered -> still routed "
          "(consent was given; finalize turns the flag off before routing)")

    res, n = run(recording=False, buffered=0, ref={"target_id": "pg1"})
    check(n == 1, g, "a prior routed window proves consent -> a second window still routes")


GATES = [("join_ttl", gate_join_ttl), ("finalize", gate_finalize), ("consent", gate_transcript_consent)]
MUTATIONS = [
    ("finalize", "count_not_identity", "the pre-fix bare-count allowance is restored"),
    ("consent", "no_consent_gate", "the consent gate is bypassed"),
    ("consent", "consent_flag_only", "gate too strict -> consented transcripts are dropped"),
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mutate", action="store_true")
    args = ap.parse_args()

    if args.mutate:
        print(f"MUTATION TABLE -- every row must turn the gate RED\n{'=' * 76}")
        missed = []
        for gate, mut, why in MUTATIONS:
            fn = dict(GATES)[gate]
            PASS.clear(); FAIL.clear()
            try:
                fn(mut)                      # fn_src raises if the mutation did not apply
                caught = len(FAIL) > 0
                detail = FAIL[0][:64] if FAIL else "-"
            except SystemExit as e:
                print(f"  {mut:<20} {'!! ' + str(e):<24}")
                missed.append(mut)
                continue
            except Exception as e:           # a crash is red, but must be reported as a crash
                caught, detail = True, f"raised {type(e).__name__}"
            print(f"  {mut:<20} {'CAUGHT' if caught else '*** NOT CAUGHT ***':<20} "
                  f"{len(FAIL)} failing :: {detail}")
            if not caught:
                missed.append(mut)
        print(f"{'=' * 76}\n{len(MUTATIONS) - len(missed)}/{len(MUTATIONS)} mutations caught")
        return 1 if missed else 0

    for _, fn in GATES:
        fn(None)
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
