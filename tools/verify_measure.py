"""Gates for the Measure section — the reading window, the statistics, and the verdict.

Run: python3 -m tools.verify_measure        (no LLM, no browser; the live-graph gates need ArcadeDB)

Every gate here exists because the screen reported something untrue while looking healthy:

  W  THE WINDOW WAS ANCHORED TO WALL-CLOCK now(). The newest event in the graph was ten days old, so
     a [now-14d, now] reading measured the empty tail — measured, 1 of 400 posthog rows — and a rate
     computed from ONE observation published a 27.9-POINT REGRESSION. A window must end where the
     DATA ends, must never reach into 1-2 year old events, and must refuse outright when the corpus
     itself has stopped.
  S  A RATE WAS A POINT ESTIMATE. 1 failure and 0 successes is 100% by arithmetic, not by anything
     happening in the product. A rate is an INTERVAL, and the interval must be Wilson — Wald's width
     collapses to zero at exactly p=0 and p=1, which is the case that broke.
  D  THE DENOMINATOR WAS THE NUMERATOR'S OWN ROWS. failures/(failures+successes) is only a rate while
     BOTH sides are present; when the window holds no successes the denominator collapses onto the
     numerator. Google SRE states the rule as good/VALID where valid is counted independently of the
     outcome; Eppo enforces it structurally.
  V  THE VERDICT WAS A TWO-WAY BOOLEAN, so equality lost and "no change" rendered as "regressing".
     A verdict is a closed multi-state enum computed ONCE server-side, and a move must clear BOTH a
     statistical and a practical bar before it is called a move.
"""
import os
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))
for _k, _v in (("AUTH_REQUIRED", "0"), ("CHAT_WARM_MODELS_ON_START", "0"),
               ("BRAIN_AUTO_ENABLED", "0"), ("ACT_SENTRY_POLL_ENABLED", "0")):
    os.environ.setdefault(_k, _v)

_passed, _failed = 0, []


def check(label, cond, extra=""):
    global _passed
    if cond:
        _passed += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _failed.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))


def section(t):
    print(f"\n── {t} " + "─" * max(0, 66 - len(t)))


import server                                                             # noqa: E402
from brain.read import measure_recompute as mr                            # noqa: E402

RATE = {"type": "rate", "direction": "lower_better",
        "numerator": {"events": ["sync_failed"]},
        "denominator": {"events": ["sync_failed", "sync_completed"]}}
W = ["2026-07-05T00:00:00Z", "2026-07-19T00:00:00Z"]


# ══════════════════════════════════════════════════════════════════════════════
section("S  a rate is an interval, and the interval is Wilson")

lo, hi = server._wilson(1, 1)
check("S 1/1 is a WIDE interval, not a certainty", lo < 0.4 and hi == 1.0,
      f"[{lo:.2f}, {hi:.2f}] — Wald would say 100% +- 0, which is what broke")
lo0, hi0 = server._wilson(0, 10)
check("S 0/10 is not a point either", hi0 > 0.2, f"[{lo0:.2f}, {hi0:.2f}]")
lo3, hi3 = server._wilson(300, 1000)
check("S the interval tightens with n", (hi3 - lo3) < 0.07, f"n=1000 -> width {hi3 - lo3:.3f}")
check("S it never leaves [0,1]", 0.0 <= lo0 and hi0 <= 1.0 and 0.0 <= lo3 and hi3 <= 1.0)
check("S nonsense inputs return None",
      server._wilson(5, 0) is None and server._wilson(-1, 10) is None and server._wilson(11, 10) is None)

span, _ = server._diff_inconclusive(1, 1, 1, 2)
check("S a change measured on 1-2 observations is INCONCLUSIVE", span is True,
      "(Newcombe degenerates at p=1 where the Wilson upper bound is exactly 1.0, so a hard "
      "sample gate sits in front of the arithmetic)")
span2, ci2 = server._diff_inconclusive(300, 1000, 100, 1000)
check("S a 30%->10% change at n=1000 IS conclusive", span2 is False, f"ci={ci2}")
span3, _ = server._diff_inconclusive(10, 20, 10, 20)
check("S an identical rate is never 'conclusive'", span3 is True)


# ══════════════════════════════════════════════════════════════════════════════
section("D  the denominator must be a valid population")

deg = server._build_reading_snapshot(
    RATE, {"value": 1.0, "numerator": {"count": 33}, "denominator": {"count": 33}},
    W, "current", 0.721, prev_val=0.721)
check("D an all-numerator window is refused as degenerate",
      deg.get("status") == "degenerate_denominator", f"(status={deg.get('status')})")
check("D …and holds flat instead of publishing 100%",
      deg["value"] == 0.721 and deg["trend"] == "flat" and deg.get("measured") is False)
check("D …and says which values were missing",
      "sync_completed" in (deg.get("status_detail") or ""))
check("D …while keeping what it actually saw",
      (deg.get("observed") or {}).get("value") == 1.0)

ok_pop = server._build_reading_snapshot(
    RATE, {"value": 0.30, "numerator": {"count": 300}, "denominator": {"count": 1000}},
    W, "current", 0.721, prev_val=0.721)
check("D a window with BOTH sides present still measures",
      ok_pop.get("status") is None and ok_pop["value"] == 0.30)
check("D …and carries its confidence interval", isinstance(ok_pop.get("ci"), list),
      f"ci={ok_pop.get('ci')}")


# ══════════════════════════════════════════════════════════════════════════════
section("V  one server-side verdict over a closed vocabulary")

BASE = {"numerator": 721, "denominator": 1000}
big = server._build_reading_snapshot(
    RATE, {"value": 0.30, "numerator": {"count": 300}, "denominator": {"count": 1000}},
    W, "current", 0.721, prev_val=0.721, baseline_counts=BASE)
check("V a large real drop in a failure rate reads IMPROVING",
      big.get("trend_vs_baseline") == "improving", f"change_ci={big.get('change_ci')}")

up = server._build_reading_snapshot(
    RATE, {"value": 0.95, "numerator": {"count": 950}, "denominator": {"count": 1000}},
    W, "current", 0.721, prev_val=0.721, baseline_counts=BASE)
check("V a large real rise still reads worsening", up.get("trend_vs_baseline") == "worsening")

tiny = server._build_reading_snapshot(
    RATE, {"value": 0.715, "numerator": {"count": 715}, "denominator": {"count": 1000}},
    W, "current", 0.721, prev_val=0.721, baseline_counts=BASE)
check("V a move too small to act on is INCONCLUSIVE, not 'improving'",
      tiny.get("trend_vs_baseline") == "inconclusive", f"({tiny.get('inconclusive_because')})")

thin = server._build_reading_snapshot(
    RATE, {"value": 0.50, "numerator": {"count": 1}, "denominator": {"count": 2}},
    W, "current", 0.721, prev_val=0.721, baseline_counts=BASE)
check("V a thin window holds rather than publishing a rate",
      thin.get("status") == "insufficient_data" and thin.get("trend") == "flat")
check("V …and quotes the interval as the reason",
      "95% interval" in (thin.get("status_detail") or ""), f"({thin.get('status_detail')})")

nul = server._build_reading_snapshot(
    RATE, {"value": None, "numerator": {"count": 0}, "denominator": {"count": 0}},
    W, "current", 0.721, prev_val=0.721)
check("V a 0/0 window holds flat instead of writing a null point",
      nul["value"] == 0.721 and nul.get("measured") is False and nul.get("trend") == "flat")

check("V an unmeasured hold never anchors the next reading",
      server._prev_reading_value({"baseline": {"value": 0.721}, "snapshots": [
          {"value": 0.721, "measured": True}, {"value": 1.0, "measured": False}]}) == 0.721)

MV = (REPO / "frontend/components/initiatives/MeasureView.js").read_text(encoding="utf-8")
check("V the frontend RENDERS the server verdict rather than re-deriving it",
      "last.trend_vs_baseline" in MV and "const good = typeof d === 'number'" not in MV,
      "(a two-way boolean made equality lose, so 'no change' rendered as 'regressing')")
check("V …and has a label for every hold reason",
      all(k in MV for k in ("insufficient_data", "degenerate_denominator", "stale_data", "no_new_data")))
check("V …and for inconclusive", "inconclusive:" in MV)
check("V the growth line LEADS WITH THE BASELINE, so one reading still draws a line",
      "const head = bval === null ? [] : [{ value: bval" in MV and "[...head, ...raw]" in MV,
      "(plotting only the snapshots gave ONE point for one reading — a single point draws nothing, "
      "which is why this card was blank while the Launches card, whose series already leads with "
      "the baseline, drew the same data fine)")
check("V …and never renders a one-point series", "if (pts.length === 1) pts = [pts[0]" in MV)
check("V …and labels them baseline / reading N / latest",
      "i === 0 || p._isBaseline ? 'baseline'" in MV,
      "(index 0 IS the baseline, so a lone reading was being labelled 'baseline')")
check("V …and suppresses the delta on an unmeasured reading",
      "verdict !== 'holding' && typeof d === 'number'" in MV)


# ══════════════════════════════════════════════════════════════════════════════
section("R  a caller-supplied window is request input reaching a query filter")

V = server._validate_custom_window
for _bad, _label in [(None, "None"), ("notalist", "a bare string"), ([], "empty"), (["a"], "one bound"),
                     (["garbage", "2026-07-01"], "an unparsable lower bound"),
                     (["2026-07-01", "garbage"], "an unparsable upper bound"),
                     (["2026-07-20", "2026-07-01"], "a reversed window"),
                     (["2026-07-01", "2026-07-01"], "a zero-width window"),
                     (["'; DROP TABLE x --", "2026-07-01"], "an injection-shaped bound"),
                     (["2020-01-01", "2020-02-01"], "a window entirely outside the horizon")]:
    _w, _why = V(_bad)
    check(f"R rejects {_label}", _w is None and bool(_why), f"-> {_why}")
_w, _why = V(["2000-01-01T00:00:00Z", "2026-07-20T00:00:00Z"])
check("R rejects an absurd span rather than silently clamping it", _w is None, f"-> {_why}")
_w, _why = V(["2026-01-01T00:00:00Z", "2026-07-20T00:00:00Z"])
check("R clamps a within-cap window to the age horizon",
      bool(_w) and _w[0][:7] >= "2026-03", f"-> {_w and _w[0][:10]}")
_w, _why = V(["2026-07-05T00:00:00Z", "2026-07-19T00:00:00Z"])
check("R accepts a sane window unchanged", bool(_w) and _why is None)
check("R accepts bare dates", bool(V(["2026-07-05", "2026-07-19"])[0]))
check("R a bad window is answered, never raised into a 500",
      'return {"ok": False, "error": _why}' in (REPO / "server.py").read_text(encoding="utf-8"),
      "(a 500 ships without CORS headers and reaches the browser as an opaque 'Failed to fetch')")

check("R the reading span comes from the BASELINE window, so the windows are equal-length",
      server._baseline_span_days({"window": {"after": ["2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"]}}) == 7.0)
check("R …falling back to the config snapshot when the baseline has no window",
      server._baseline_span_days({"config_snapshot": {"MEASURE_WINDOW_SPAN_D": 21}}) == 21.0)
check("R …and ignoring an unbounded baseline window",
      server._baseline_span_days({"window": {"after": ["2020-01-01", "2026-01-01"]}}) == 14.0)


# ══════════════════════════════════════════════════════════════════════════════
section("E  every locked slot must be readable by SOME engine")

SRV = (REPO / "server.py").read_text(encoding="utf-8")
check("E slots route by ROLE, not only by the numerator's recipe source",
      'is_external = ("external" in role or "external" in slot_id' in SRV,
      "(a v3 external metric has NO numerator, so `source` was None and it was filed as internal, "
      "sent to the subprocess, and died on 'numerator recipe missing' every single time)")


def _split(slots):
    """Mirror of the routing in _take_measure_reading, so this gate tests the real rule."""
    internal, external = [], []
    for sl in slots:
        m = sl.get("metric") or {}
        role = str(sl.get("role") or m.get("role") or "").lower()
        sid = str(sl.get("slot_id") or "").lower()
        src = (((m.get("numerator") or {}).get("recipe") or {}).get("source")
               or (m.get("recipe") or {}).get("source"))
        (external if ("external" in role or "external" in sid or bool(src and src != "signal_clean"))
         else internal).append(sl)
    return internal, external


_v3 = {"slot_id": "external", "role": "external_web",
       "metric": {"metric_name": "External mentions", "type": "count",
                  "recipe": {"source": "scrape"}}}          # no `numerator` at all
_v2 = {"slot_id": "external", "role": "external", "metric": {"metric_name": "X", "type": "count"}}
_int = {"slot_id": "main", "role": "northstar",
        "metric": {"metric_name": "Rate", "numerator": {"recipe": {"integration": "posthog"}}}}
_i, _e = _split([_v3, _v2, _int])
check("E a v3 external slot (no numerator) routes to the external engine", any(x is _v3 for x in _e))
check("E a v2 external slot routes there too", any(x is _v2 for x in _e))
check("E an internal slot still routes internal", _i == [_int])


# ══════════════════════════════════════════════════════════════════════════════
section("C  a concurrent reading must never be lost")

import threading as _th                                                   # noqa: E402
import time as _time                                                      # noqa: E402
from initiatives import store as _ist                                     # noqa: E402

check("C snapshot writes are serialised per initiative", hasattr(_ist, "_measure_lock"))
_la = _ist._measure_lock("gate-A")
check("C the same initiative shares one lock", _ist._measure_lock("gate-A") is _la)
check("C a different initiative gets its own (they must still write in parallel)",
      _ist._measure_lock("gate-B") is not _la)

_shared = {"v": []}


def _locked_writer(n):
    for _ in range(60):
        with _ist._measure_lock("gate-T"):
            cur = list(_shared["v"]); _time.sleep(0); cur.append(n); _shared["v"] = cur


_ts = [_th.Thread(target=_locked_writer, args=(i,)) for i in range(6)]
[t.start() for t in _ts]; [t.join() for t in _ts]
check("C 6 concurrent read-modify-writes lose nothing", len(_shared["v"]) == 360,
      f"({len(_shared['v'])}/360)")

_bare = {"v": []}


def _unlocked_writer(n):
    for _ in range(60):
        cur = list(_bare["v"]); _time.sleep(0); cur.append(n); _bare["v"] = cur


_ts = [_th.Thread(target=_unlocked_writer, args=(i,)) for i in range(6)]
[t.start() for t in _ts]; [t.join() for t in _ts]
check("C …and the UNLOCKED shape provably does lose them", len(_bare["v"]) < 360,
      f"({len(_bare['v'])}/360 — this is what the daemon racing the button did)")


# ══════════════════════════════════════════════════════════════════════════════
section("W  the window is anchored to the data, not to the clock")

check("W the reading window is resolved against the data",
      "def resolve_window(" in (REPO / "brain/read/measure_recompute.py").read_text(encoding="utf-8"))
check("W a current reading sends an INTENT, not wall-clock bounds",
      '"mode": "current"' in (REPO / "server.py").read_text(encoding="utf-8")
      and "hi = datetime.now(timezone.utc)\n        lo = hi - timedelta(days=span)" not in
          (REPO / "server.py").read_text(encoding="utf-8"))
check("W a refused window is a HOLD, never a dropped reading",
      'or (r or {}).get("stale_data")' in (REPO / "server.py").read_text(encoding="utf-8"))

if os.environ.get("BRAIN_DB") or os.environ.get("MEASURE_LIVE_GATES") == "1":
    wm = mr.data_watermark({"integration": "posthog"})
    if wm:
        check("W the watermark is the newest DAY present in scope",
              bool(wm.get("watermark")) and wm["watermark"] >= wm["oldest"],
              f"oldest={wm.get('oldest')} watermark={wm.get('watermark')}")
        r = mr.resolve_window({"integration": "posthog"}, {"span_days": 14, "max_age_days": 120})
        check("W the window ENDS at the data, not today",
              bool(r.get("window")) and r["window"][1][:10] >= wm["watermark"],
              f"window={r.get('window') and (r['window'][0][:10] + '..' + r['window'][1][:10])}")
        old = mr.resolve_window({"integration": "stripe"}, {"span_days": 900, "max_age_days": 120})
        check("W a huge span clamps to the age horizon (no 1-2 year old data)",
              bool(old.get("window")) and old["window"][0][:4] >= "2026",
              f"start={old.get('window') and old['window'][0][:10]}")
        st = mr.resolve_window({"integration": "stripe"}, {"span_days": 14, "max_age_days": 5})
        check("W a corpus older than the horizon REFUSES with a reason",
              st.get("window") is None and st.get("stale") and bool(st.get("reason")))
    else:
        print("SKIP  W live-graph gates (no watermark — is BRAIN_DB pointed at a populated graph?)")
else:
    print("SKIP  W live-graph gates (set BRAIN_DB=<kg> or MEASURE_LIVE_GATES=1)")


print("\n" + "=" * 74)
print(f"{_passed} passed, {len(_failed)} failed")
for f in _failed:
    print(f"  ✗ {f}")
sys.exit(1 if _failed else 0)
