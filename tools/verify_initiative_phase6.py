"""Phase 6 gate — Measure tracks the metric that was locked, on a cadence the PM chooses.

Pure: no LLM, no live DB, no network.

    python3 -m tools.verify_initiative_phase6
"""
from __future__ import annotations

import inspect
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def _set(main_value=None, s1=0.4, s2=0, ext=None):
    return {"metric_name": "NS", "type": "rate", "value": main_value,
            "metric_set": {"version": 3, "pool_key": "pk", "slots": [
                {"slot_id": "main", "role": "northstar", "metric_name": "NS", "type": "rate",
                 "value": main_value},
                {"slot_id": "supporting_1", "role": "supporting", "metric_name": "S1",
                 "type": "rate", "value": s1},
                {"slot_id": "supporting_2", "role": "supporting", "metric_name": "S2",
                 "type": "count", "value": s2},
                {"slot_id": "external", "role": "external_web", "metric_name": "EW",
                 "type": "count", "value": ext, "status": "no_external_data"},
            ]}}


def g1_slots_read():
    """The allocator emits an ordered `slots` list; the reader must understand it (and still open
    a legacy initiative)."""
    print("G1 — metric set shape")
    from initiatives import store
    slots = store._metric_set_slots(_set(0.5))
    check("new `slots` shape is read", len(slots) == 4, f"got {len(slots)}")
    check("slot ids preserved in order",
          [s["slot_id"] for s in slots] == ["main", "supporting_1", "supporting_2", "external"])
    legacy = {"metric_name": "L", "metric_set": {
        "northstar": {"slot_id": "main", "metric_name": "L1"},
        "supporting": [{"slot_id": "supporting_1", "metric_name": "L2"}],
        "external": {"slot_id": "external", "metric_name": "L3"}}}
    check("legacy shape still opens", len(store._metric_set_slots(legacy)) == 3)
    check("a bare metric (no set) is one slot", len(store._metric_set_slots({"metric_name": "x"})) == 1)


def g2_per_slot_lock():
    """A null north-star must not sink the whole set — that is why Measure showed nothing."""
    print("G2 — per-slot lockability")
    from initiatives import store
    check("a value-less slot is not lockable", not store._slot_is_lockable({"value": None, "type": "count"}))
    check("a ZERO count IS lockable (0 is a real baseline)",
          store._slot_is_lockable({"value": 0, "type": "count"}))
    lock = store._build_measure_lock(_set(main_value=None))
    check("set locks even when the north-star has no value", bool(lock.get("locked")))
    st = {m["slot_id"]: m["status"] for m in lock["metrics"]}
    check("the value-less north-star is `pending`, not dropped", st.get("main") == "pending", str(st))
    check("supporting slots lock", st.get("supporting_1") == "tracking" and st.get("supporting_2") == "tracking")
    check("an empty external slot says `no_external_data`", st.get("external") == "no_external_data")
    check("every non-locking slot carries a reason",
          all(m["reason"] for m in lock["metrics"] if m["status"] != "tracking"))
    check("the legacy mirror points at a slot that ACTUALLY locked",
          (lock.get("metric") or {}).get("metric_name") == "S1",
          str((lock.get('metric') or {}).get('metric_name')))
    check("nothing lockable at all still returns {}",
          store._build_measure_lock(_set(main_value=None, s1=None, s2=None, ext=None)) == {})


def g3_cadence():
    """Per-initiative reading cadence — 1m / 5m / 10m / 1h / manual."""
    print("G3 — reading cadence")
    from initiatives import store
    for k in ("1m", "5m", "10m", "1h", "manual"):
        check(f"cadence '{k}' exists", k in store.MEASURE_INTERVALS)
    check("1m is 60s", store.interval_seconds("1m") == 60)
    check("manual is 0 (never auto-due)", store.interval_seconds("manual") == 0)
    check("an UNKNOWN cadence falls back to manual, not to a default rate",
          store.interval_seconds("every-thursday") == 0)
    lock = store._build_measure_lock(_set(0.5))
    check("a new lock carries a cadence", bool(lock.get("interval")))
    check("a new lock is NOT armed (Ship arms it)", lock.get("next_due_at") is None)
    check("set_measure_interval exists", callable(store.set_measure_interval))
    check("arm_measure_due exists", callable(store.arm_measure_due))


def g4_scheduler():
    """The sweep must honour each initiative's own cadence and always re-arm."""
    print("G4 — due-driven scheduler")
    import server
    src = inspect.getsource(server._measure_poll_scan)
    check("reads the per-initiative cadence", 'measure.get("interval")' in src)
    check("manual is skipped entirely", "if secs <= 0:" in src)
    check("not-yet-due is skipped", "if due and now < due:" in src)
    check("re-arms in a finally (a failed reading must not spin)",
          "finally:" in src and "arm_measure_due" in src)
    check("legacy rows without a cadence keep the old behaviour", "_MEASURE_POLL_MIN_AGE_SEC" in src)
    check("sweep is frequent enough for a 1-minute cadence", server._MEASURE_POLL_SEC <= 60,
          f"MEASURE_POLL_SEC={server._MEASURE_POLL_SEC}")


def g5_ship_arms():
    """Ship is when tracking starts — locking alone is not enough."""
    print("G5 — Ship → Measure handoff")
    from act import store as astore
    src = inspect.getsource(astore.ship_measure)
    check("Ship arms the schedule", 'measure["next_due_at"]' in src)
    check("the first reading is due immediately", 'measure["next_due_at"] = _now()' in src)
    check("Ship records when it shipped", '"shipped_at"' in src)
    check("Ship no longer early-returns before arming",
          "return True                                    # already locked" not in src)


def g6_endpoint_and_ui():
    """The cadence must be settable, and visible where the readings are."""
    print("G6 — endpoint + UI")
    import server
    src = inspect.getsource(server.measure_interval_ep)
    check("interval endpoint validates against the real set", "MEASURE_INTERVALS" in src)
    check("interval endpoint returns the armed due time", '"next_due_at"' in src)
    api = open("frontend/lib/initiativesApi.js").read()
    check("client exposes setMeasureInterval", "export async function setMeasureInterval" in api)
    check("client exports the cadence list", "export const MEASURE_INTERVALS" in api)
    ui = open("frontend/components/initiatives/MeasureView.js").read()
    check("Measure renders a cadence control", "ms-cadence" in ui and "changeCadence" in ui)
    check("cadence shown only once monitoring is armed", "{monitoring && (" in ui)
    css = open("frontend/components/initiatives/initiatives.css").read()
    check("cadence control is styled", ".ms-cadence {" in css)
    check("its option list is readable in dark mode", ".ms-cadence option" in css)


def main():
    print("=" * 72)
    print("Phase 6 verification — Measure")
    print("=" * 72)
    for fn in (g1_slots_read, g2_per_slot_lock, g3_cadence, g4_scheduler, g5_ship_arms,
               g6_endpoint_and_ui):
        try:
            fn()
        except Exception as e:                                        # noqa: BLE001
            FAILS.append(f"{fn.__name__} raised")
            print(f"  FAIL {fn.__name__} raised {type(e).__name__}: {e}")
    print("=" * 72)
    print(f"{CHECKS[0]} checks, {len(FAILS)} failed")
    if FAILS:
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
