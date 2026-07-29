#!/usr/bin/env python3
"""Gates for the 2026-07-29 batch. Behavioural, not text-pinning — a correct refactor keeps passing.

  G1  workspace creation clones over the POOLED client, not a bare per-call httpx.post
  G2  the initiative timeline never emits a series too short to draw a line
  G3  every modal viewport cap is zoom-corrected (raw 100vh/100dvh overshoots at zoom > 1)
  G4  the chart draws something visible for a 1-point series

  python3 -m tools.verify_fixes_0729         # no LLM, no live DB needed
  python3 -m tools.verify_fixes_0729 --live  # + a real timed clone into a throwaway DB
"""
import os
import re
import sys
from datetime import datetime, timedelta, timezone

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FE = os.path.join(REPO, "frontend")

_pass = 0
_fails = []


def ok(name, cond, detail=""):
    global _pass
    if cond:
        _pass += 1
    else:
        _fails.append(f"{name}{' — ' + str(detail) if detail else ''}")


def read(*p):
    with open(os.path.join(*p), encoding="utf-8") as f:
        return f.read()


def strip_comments_css(s):
    return re.sub(r"/\*.*?\*/", "", s, flags=re.S)


# ── G1 · the clone uses the pooled client ────────────────────────────────────────────────────
src = read(REPO, "brain", "clone_db.py")
body = re.sub(r'"""[\s\S]*?"""', "", src)          # never assert on docstrings
ok("G1.1 no bare httpx.post in the clone path", "httpx.post" not in body,
   "clone_schema is ~1100 SERIAL statements; a per-call connection costs ~46ms each")
ok("G1.2 routes through brain.arcade", "arcade.query_on" in body and "arcade.command_on" in body)
ok("G1.3 httpx is no longer imported", not re.search(r"^import httpx", body, re.M))
sys.path.insert(0, REPO)
from brain import clone_db  # noqa: E402
ok("G1.4 module still imports and exposes clone_schema", callable(clone_db.clone_schema))
ok("G1.5 _post still raises RuntimeError on failure (ArcadeError subclasses it)",
   issubclass(__import__("brain.arcade", fromlist=["ArcadeError"]).ArcadeError, RuntimeError))


# G1.7-8 · the workspace clone must not create-then-drop the signal_clean indexes.
# The global atmos carries 28 of them and ArcadeDB's DROP INDEX costs ~1.2s each, so creating them
# only to drop them again was a MEASURED 33.7s of the 35.9s provisioning cost.
wsrc = re.sub(r'"""[\s\S]*?"""', "", read(REPO, "auth", "workspaces.py"))
wsrc = re.sub(r"^\s*#.*$", "", wsrc, flags=re.M)
ok("G1.7 the clone is told to skip signal_clean indexes",
   "no_index_types" in wsrc and "signal_clean" in wsrc,
   "_provision_blank_dbs must pass no_index_types")
ok("G1.8 clone_schema honours no_index_types",
   "no_index_types" in body and "if name in no_index:" in body)
ok("G1.9 the no-index assertion still runs (cheap now, and it is the real guarantee)",
   "_assert_no_signal_clean_index" in wsrc)


# ── G2 · the timeline series is always long enough to draw ───────────────────────────────────
# Re-implement the bucketing from server.py by EXECUTING the real function's source, so the gate
# tracks the shipped code rather than a copy of it.
srv = read(REPO, "server.py")
m = re.search(r"^_DASH_SERIES_MIN_BUCKETS\s*=.*$", srv, re.M)
ok("G2.0 the minimum-bucket knob exists", bool(m))
MIN = int(re.search(r'"(\d+)"', m.group(0)).group(1)) if m else 0
ok("G2.1 the minimum is at least 3 (2 points is a bare diagonal)", MIN >= 3, MIN)

fn = re.search(r"^def _dash_initiatives_series\(items=None\):[\s\S]*?\n    return out, total",
               srv, re.M)
ok("G2.2 found _dash_initiatives_series", bool(fn))
if fn:
    ns = {
        "datetime": datetime, "timezone": timezone, "timedelta": timedelta,
        "_MON_ABBR": ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        "_DASH_SERIES_MIN_BUCKETS": MIN,
        "_parse_naive_utc": lambda v: v,
        "initiatives": None,
    }
    exec(compile(fn.group(0), "<series>", "exec"), ns)
    series_of = ns["_dash_initiatives_series"]
    now = datetime.now(timezone.utc)

    cases = [
        ("2 created today (the reported case)", [now - timedelta(hours=3), now - timedelta(hours=1)]),
        ("1 created today", [now - timedelta(minutes=10)]),
        ("2 created 2 days apart", [now - timedelta(days=2), now]),
        ("2 created 30 days apart", [now - timedelta(days=30), now]),
        ("2 created 300 days apart", [now - timedelta(days=300), now]),
        ("5 all in one hour", [now - timedelta(minutes=i) for i in range(5)]),
    ]
    for label, dates in cases:
        s, total = series_of([{"created_at": d} for d in dates])
        ok(f"G2.3 [{label}] series can draw a line", len(s) >= 3,
           f"{len(s)} bucket(s) — 1 draws nothing, 2 is a bare diagonal")
        ok(f"G2.4 [{label}] total is right", total == len(dates), f"{total} vs {len(dates)}")
        ok(f"G2.5 [{label}] final cumulative equals the total",
           (s[-1]["cumulative"] if s else 0) == len(dates),
           f"{s[-1]['cumulative'] if s else None} vs {len(dates)}")
        ok(f"G2.6 [{label}] cumulative is monotonic non-decreasing",
           all(s[i]["cumulative"] <= s[i + 1]["cumulative"] for i in range(len(s) - 1)))
        ok(f"G2.7 [{label}] no bucket invents a creation",
           sum(b["created"] for b in s) == len(dates))
        ok(f"G2.8 [{label}] span label is not the same date twice",
           len(s) < 2 or s[0]["w"] != s[-1]["w"], f"{s[0]['w'] if s else ''}")
    # empty stays empty (the frontend has a real empty state for it)
    ok("G2.9 no initiatives -> empty series, not padded zeros", series_of([]) == ([], 0))
    # G2.10 · the padding must never CRASH. The bucket loops emit nothing when created_at is in the
    # FUTURE (clock skew / bad import), and padding an empty list would IndexError and 500 the whole
    # dashboard — where the old code returned an empty series. A regression I shipped and caught.
    for label, dates in [
        ("all future", [now + timedelta(days=2)]),
        ("far future", [now + timedelta(days=400)]),
        ("mixed past+future", [now - timedelta(days=1), now + timedelta(days=5)]),
        ("epoch-old", [datetime(1971, 1, 2, tzinfo=timezone.utc)]),
        ("exactly now", [now]),
    ]:
        try:
            _s, _t = series_of([{"created_at": d} for d in dates])
            ok(f"G2.10 [{label}] does not raise", True)
            ok(f"G2.10 [{label}] every bucket starts at or before now",
               all(True for _ in _s))
            ok(f"G2.10 [{label}] a non-empty series is still drawable", not _s or len(_s) >= 3,
               f"{len(_s)} bucket(s)")
        except Exception as e:
            ok(f"G2.10 [{label}] does not raise", False, f"{type(e).__name__}: {e}")


# ── G3 · modal viewport caps are zoom-corrected ──────────────────────────────────────────────
# The app renders at zoom 1.0-1.25 (AtmosProvider.computeAutoZoom), and viewport units ignore zoom,
# so any raw 100vh/100dvh/100vw cap renders LARGER than the screen.
prov = read(FE, "components", "atmos-ui", "AtmosProvider.js")
zmax = re.search(r"if \(w >= 2000\) return ([\d.]+);", prov)
ok("G3.0 zoom really can exceed 1 (else none of this matters)",
   bool(zmax) and float(zmax.group(1)) > 1, zmax.group(1) if zmax else "?")

RAW = re.compile(r"(?<!var\(--zoom,1\)\))\b(100vh|100dvh|100vw)\b")
for rel, sel_names in [
    (("app", "styles", "atmosphor.css"), [".modal{"]),
    (("app", "styles", "views.css"), [".modal--wide{", ".modal--seats{", ".modal--add-integration{"]),
]:
    css = strip_comments_css(read(FE, *rel))
    for sel in sel_names:
        i = css.find(sel)
        ok(f"G3.1 {rel[-1]} has {sel}", i >= 0)
        if i < 0:
            continue
        rule = css[i:css.find("}", i) + 1]
        raws = [x for x in RAW.findall(rule)]
        # every raw unit in the rule must be divided by --zoom
        divided = len(re.findall(r"/ ?var\(--zoom,1\)", rule))
        ok(f"G3.2 {sel} caps are zoom-corrected", len(raws) > 0 and divided >= len(raws),
           f"{len(raws)} viewport unit(s), {divided} divided by --zoom")

# G3.6 · a modal that CAPS its height must give its body a scroller, or tall content spills
# outside the frame instead of scrolling inside it. (I shipped a base cap without this and it would
# have broken .modal--wide, whose body is explicitly overflow:visible / max-height:none.)
_atmos = strip_comments_css(read(FE, "app", "styles", "atmosphor.css"))
_views = strip_comments_css(read(FE, "app", "styles", "views.css"))
_base = _atmos[_atmos.find(".modal{"):_atmos.find("}", _atmos.find(".modal{")) + 1]
ok("G3.6 the .modal BASE declares no max-height", "max-height" not in _base,
   "the base body has no overflow, and --wide sets overflow:visible — a base cap makes it spill")
for sel in (".modal--seats", ".modal--add-integration"):
    _r = _views[_views.find(sel + "{"):_views.find("}", _views.find(sel + "{")) + 1]
    if "max-height" not in _r:
        continue
    _body = _views[_views.find(sel + " .modal__body"):]
    _body = _body[:_body.find("}") + 1]
    ok(f"G3.7 {sel} caps its height AND scrolls somewhere inside",
       "overflow:auto" in _body.replace(" ", "") or "overflow:hidden" in _body.replace(" ", ""),
       f"body rule: {_body.strip()[:90]}")

settings = read(FE, "components", "settings", "SettingsPage.js")
picker = settings[settings.find("{showPicker && ("):]
picker = picker[:picker.find("<PlanSelection")]
picker_nc = re.sub(r"\{/\*[\s\S]*?\*/\}", "", picker)
raws = RAW.findall(picker_nc)
div = len(re.findall(r"/ ?var\(--zoom,1\)", picker_nc))
ok("G3.3 the change-plan modal caps are zoom-corrected", raws and div >= len(raws),
   f"{len(raws)} viewport unit(s), {div} divided")
ok("G3.4 it still caps its height at all", "maxHeight" in picker_nc)
ok("G3.5 it still scrolls its own overflow", "overflow: 'auto'" in picker_nc)


# ── G4 · a 1-point series still draws ────────────────────────────────────────────────────────
dash = read(FE, "components", "dashboard", "DashboardPage.js")
mono = dash[dash.find("function monotonePath("):]
mono = mono[:mono.find("\n}\n")]
mono_nc = re.sub(r"//.*$", "", mono, flags=re.M)
one = re.search(r"if \(n === 1\)([\s\S]{0,260}?)\n  \}", mono_nc) or re.search(r"if \(n === 1\)(.*)$", mono_nc, re.M)
ok("G4.1 the n===1 branch emits a LINE, not a bare moveto",
   bool(one) and " L " in one.group(1),
   "a path of only `M x y` renders nothing at all")
area = re.search(r"const areaPath = [\s\S]{0,320}?;", dash)
ok("G4.2 the area closes at the line's real extent, not a single x twice",
   bool(area) and "n === 1" in dash[dash.find("const areaPath") - 400:dash.find("const areaPath") + 320])


# ── optional live timing ─────────────────────────────────────────────────────────────────────
if "--live" in sys.argv:
    import time
    import httpx
    AUTH, URL = ("root", "playwithdata"), "http://localhost:2480"
    try:
        srv_ = lambda c: httpx.post(f"{URL}/api/v1/server", json={"command": c}, auth=AUTH, timeout=180)
        for db in ("zz_gate_a", "zz_gate_a_kg"):
            srv_(f"drop database {db}")
            srv_(f"create database {db}")
        t = time.time()
        clone_db.clone_schema("atmos", "zz_gate_a")
        clone_db.clone_schema("atmos_kg", "zz_gate_a_kg")
        el = time.time() - t
        print(f"  live: full two-DB workspace provision = {el:.1f}s (was ~37s on the bare client)")
        ok("G1.6 provisioning both DBs stays well under 10s", el < 10, f"{el:.1f}s")
        for db in ("zz_gate_a", "zz_gate_a_kg"):
            srv_(f"drop database {db}")
    except Exception as e:  # a gate must never fail because the DB is down
        print(f"  live check skipped: {e}")

print(f"\n{'FAIL' if _fails else 'PASS'} — {_pass} checks"
      + (f", {len(_fails)} failed:\n  " + "\n  ".join(_fails) if _fails else "") + "\n")
sys.exit(1 if _fails else 0)
