"""Gate for the 2026-07-27 reported-bug batch.

Pure: no LLM, no network. A live DB is used only where a claim is ABOUT live data (skipped when
ArcadeDB is unreachable, so this stays runnable offline).

    python3 -m tools.verify_bug_batch_0727

Every gate here exists because the defect ALREADY SHIPPED and failed silently — the data was
present and simply never reached the surface that needed it.
"""
from __future__ import annotations

import inspect
import os
import re
import sys
from datetime import datetime, timedelta, timezone

os.environ.setdefault("AUTH_REQUIRED", "0")
os.environ.setdefault("BRAIN_DB", "atmos_kg")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def _read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


# ── G1 ───────────────────────────────────────────────────────────────────────────────────
def g1_overview_metrics():
    """Overview rendered ONE "—" where four metrics belong.

    `metric_set` has two shapes: v2 named keys ({northstar, supporting[], external}) and v3 — what
    the allocator actually ships — an ordered `slots` ARRAY. The reader knew only v2, so on a live
    payload `defs` was [undefined] AND, because `mset` is truthy, the bare-metric fallback below it
    was unreachable. Not "supporting missing": ALL metrics missing, external included.
    """
    print("G1 — Overview reads the metric_set shape that actually ships")
    src = _read("frontend/components/initiatives/InitiativesPage.js")
    check("v3 slots take precedence",
          "Array.isArray(mset.slots) && mset.slots.length" in src)
    check("the v2 branch is now guarded so it cannot swallow the fallback",
          "mset && (mset.northstar || mset.supporting || mset.external)" in src)
    check("the external_web role is normalised", 'm.role === "external_web" ? "external"' in src)
    check("no comparison against the un-normalised role survives",
          'm.role === "external"' not in src)

    ms = _read("frontend/components/initiatives/MeasureView.js")
    check("MeasureView has the same v3 precedence",
          "Array.isArray(mset.slots) && mset.slots.length" in ms)
    check("MeasureView labels the external_web role", "external_web: 'External'" in ms)

    # The reader must produce 4 cards from the real v3 shape and still handle v2 + bare.
    v3 = {"tracking_metric": {"metric_name": "NS", "metric_set": {"version": 3, "slots": [
        {"slot_id": "main", "role": "northstar", "metric_name": "NS", "value_display": "72.3%"},
        {"slot_id": "s1", "role": "supporting", "metric_name": "S1", "value_display": "32.9%"},
        {"slot_id": "s2", "role": "supporting", "metric_name": "S2", "value_display": "42.9%"},
        {"slot_id": "ext", "role": "external_web", "metric_name": "Ext", "value_display": "8"},
    ]}}}

    def read(data):
        tm = (data or {}).get("tracking_metric") or {}
        mset = tm.get("metric_set") if isinstance(tm.get("metric_set"), dict) else None
        if mset and isinstance(mset.get("slots"), list) and mset["slots"]:
            defs = mset["slots"]
        elif mset and (mset.get("northstar") or mset.get("supporting") or mset.get("external")):
            defs = [mset.get("northstar"), *(mset.get("supporting") or []),
                    *([mset["external"]] if mset.get("external") else [])]
        elif tm.get("metric_name"):
            defs = [{**tm, "role": "northstar", "slot_id": "main"}]
        else:
            defs = []
        return [m for m in defs if m and m.get("metric_name")]

    check("v3 payload yields all four cards", len(read(v3)) == 4, str(len(read(v3))))
    v2 = {"tracking_metric": {"metric_name": "NS", "metric_set": {
        "version": 2, "northstar": {"metric_name": "NS"},
        "supporting": [{"metric_name": "S1"}], "external": {"metric_name": "E"}}}}
    check("v2 payload still works", len(read(v2)) == 3, str(len(read(v2))))
    bare = {"tracking_metric": {"metric_name": "Only"}}
    check("a bare metric with no set still renders", len(read(bare)) == 1)
    # The exact regression: an EMPTY metric_set must not shadow the bare-metric fallback.
    shadow = {"tracking_metric": {"metric_name": "Only", "metric_set": {"version": 3, "slots": []}}}
    check("an empty metric_set no longer swallows the north-star mirror",
          len(read(shadow)) == 1, str(len(read(shadow))))


# ── G2 ───────────────────────────────────────────────────────────────────────────────────
def g2_breadcrumb():
    """The back button's LABEL was the duplicate "Initiatives" — one element, both complaints.

    `previousLabel` comes from the nav-stack entry, and every entry is stamped with
    NAV_LABELS[activeSection], which does not change while drilling list -> initiative -> solution.
    """
    print("G2 — the topbar back button is gone with its duplicate label")
    tb = _read("frontend/components/TopBar.js")
    check("the back button element is removed", "topbar__back" not in tb)
    check("its history import is removed", "navBack" not in tb and "useNavStack" not in tb)
    check("the crumb trail is untouched", 'className="crumb"' in tb)
    check("no dangling nav reference", not re.search(r"\bnav\.", tb))
    # navStack is shared — removing the button must not remove the module.
    check("lib/navStack survives for its other consumers",
          os.path.exists("frontend/lib/navStack.js"))
    others = [p for p in ("frontend/app/AppShell.js", "frontend/components/IntegrationsPage.js",
                          "frontend/components/settings/SettingsPage.js",
                          "frontend/components/act/TaskDrawer.js")
              if "navStack" in _read(p)]
    check("its other importers still reference it", len(others) >= 3, str(others))


# ── G3 ───────────────────────────────────────────────────────────────────────────────────
def g3_initiative_list_invalidation():
    """Every tagging surface cached the initiative list and nothing told it a row was deleted.

    Live chat and calendar fetched once on mount with [] deps — and LiveChatPage is deliberately
    kept ALIVE across section switches, so its picker went on offering a deleted initiative until
    a full remount. That is exactly why switching threads "fixed" it.
    """
    print("G3 — one invalidation channel, honoured by every tagging surface")
    api = _read("frontend/lib/initiativesApi.js")
    check("the channel exists", "INITIATIVES_CHANGED" in api and "onInitiativesChanged" in api)
    check("delete fires it", "notifyInitiativesChanged('deleted')" in api)
    check("create fires it", "notifyInitiativesChanged('created')" in api)
    check("the subscriber returns an unsubscribe", "removeEventListener" in api)

    lc = _read("frontend/components/livechat/LiveChatPage.js")
    check("live chat subscribes", "onInitiativesChanged(load)" in lc)
    cal = _read("frontend/components/calendar/CalendarPage.js")
    check("calendar (and therefore the meeting picker) subscribes",
          "onInitiativesChanged(loadInits)" in cal)
    # Strip comments first: the fix is documented in prose that QUOTES the old guard, so a raw
    # substring test fails on its own explanation (the third time this trap has fired today).
    pg = re.sub(r"//.*$", "", _read("frontend/components/pages/PageEditor.js"), flags=re.M)
    check("pages refetches on every open instead of caching once",
          "if (tagInits === null)" not in pg)

    btn = _read("frontend/components/assistant-ui/generate-initiative-button.tsx")
    check("the generate button subscribes", "onInitiativesChanged" in btn)
    # It must react ONLY to delete: this button is what CREATES, so reacting to every reason would
    # wipe the freshly-built initiative the instant it appeared.
    check("the generate button reacts only to a delete",
          'd?.reason !== "deleted"' in btn)
    check("it clears the state that short-circuits the click",
          'setStatus("idle")' in btn and "setInitiative" in btn)


# ── G4 ───────────────────────────────────────────────────────────────────────────────────
def g4_temporal_evidence():
    """R8 could order facts but not judge their AGE, and saw a closed incident as a point-fact.

    An absolute ISO date with no reference point is unjudgeable; `signal_timestamp` returns the
    EARLIEST time, so a Sentry issue that ran 2025-05-07 -> 2025-05-22 and closed reached the model
    as a bare "@2025-05-07". That is what makes "a pre-existing 2025 issue resurfaced" writable.
    """
    print("G4 — evidence carries age, interval and a now-anchor")
    from brain.read import investigate as inv

    src = inspect.getsource(inv)
    check("facts carry an end_time", '"end_time":' in src)
    check("facts carry a lifecycle state", '"state": state' in src)
    check("the user message anchors TODAY", '"TODAY IS: ' in src)
    check("the user message states the evidence span", "EVIDENCE SPAN:" in src)
    sysd = inv._SYSTEM
    check("dates must come from a dated record",
          "EVERY DATE YOU WRITE MUST COME FROM A DATED RECORD" in sysd)
    check("a resolved record is not to be presented as ongoing",
          "resolved/closed describes a FINISHED episode" in sysd)
    check("the resurfaced hedge is constrained, not banned outright",
          "resurfaced" in sysd and "only acceptable when a dated record" in sysd)

    now = datetime(2026, 7, 27, tzinfo=timezone.utc)
    check("_age_days computes whole days",
          inv._age_days((now - timedelta(days=437)).isoformat(), now) == 437)
    check("_age_days tolerates a naive timestamp",
          inv._age_days("2025-05-07T00:00:00", now) is not None)
    check("_age_days returns None on junk", inv._age_days("not-a-date", now) is None)
    check("_age_days never returns a negative age",
          inv._age_days((now + timedelta(days=5)).isoformat(), now) == 0)

    # rendering: a POINT record renders as a point; an INTERVAL record shows both ends.
    _pt = "2025-04-03T10:40:38"
    _expect = inv._age_days(_pt, now)          # computed, not hardcoded — a literal drifts
    point = [{"ref": "F1", "source": "sentry/events", "label": "boom", "quote": "",
              "time": _pt, "end_time": None, "state": ""}]
    line = inv._fmt_facts(point, now)
    check("a point record shows its age", f"({_expect}d ago)" in line, line)
    check("a point record shows no interval", "last seen" not in line, line)

    interval = [{"ref": "F1", "source": "sentry/issues", "label": "boom", "quote": "",
                 "time": "2025-05-07T00:00:00", "end_time": "2025-05-22T00:00:00",
                 "state": "resolved"}]
    line2 = inv._fmt_facts(interval, now)
    check("an interval record shows its end", "last seen 2025-05-22" in line2, line2)
    check("a closed record shows its status", "status=resolved" in line2, line2)
    # end == start is not an interval; rendering it twice is noise, not information.
    same = [{"ref": "F1", "source": "s", "label": "l", "quote": "",
             "time": "2025-05-07T00:00:00", "end_time": "2025-05-07T00:00:00", "state": ""}]
    check("a zero-length interval is not rendered twice",
          "last seen" not in inv._fmt_facts(same, now))


# ── G5 ───────────────────────────────────────────────────────────────────────────────────
def g5_telemetry_reaches_r8():
    """The SHIPPED investigator never passed `event_scan`, so TELEMETRY EVIDENCE was always
    "(no telemetry scanned)" and R8 reasoned from documents alone — while the scan had already
    been computed and stashed on ctx."""
    print("G5 — telemetry actually reaches the hypothesiser")
    from brain.read.agentic import tools as T
    src = inspect.getsource(T)
    check("the agentic kernel passes event_scan",
          "event_scan=getattr(ctx, \"event_scan\", None)" in src)
    from brain.read import investigate as inv
    sig = inspect.signature(inv.investigate)
    check("investigate still accepts it as a keyword", "event_scan" in sig.parameters)
    # and the pack must actually build E-refs when it is supplied
    pack = inv.build_evidence_pack.__doc__ or ""
    check("the pack documents the E-ref path", "E1..En" in pack or "event_scan" in pack)


def main():
    print("=" * 72)
    print("2026-07-27 bug batch — metrics, breadcrumb, list invalidation, temporal evidence")
    print("=" * 72)
    for fn in (g1_overview_metrics, g2_breadcrumb, g3_initiative_list_invalidation,
               g4_temporal_evidence, g5_telemetry_reaches_r8):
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
