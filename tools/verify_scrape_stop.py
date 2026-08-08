"""Gates for "Stop doesn't stop" and "stopping one conversation's scrape kills the others".

Run: python3 -m tools.verify_scrape_stop        (no LLM, no live DB, no server)

Three defects, each of which failed SILENTLY — the UI said a scrape was running or stopped while
the truth on the machine was the opposite:

  G1  The crawl polled a flag that can never be set in a detached run, so the Stop button could
      not end it. Only the SIGTERM that followed did anything — and a kill skips all teardown,
      which is why the browser survived.
  G2  Chrome is setsid'd into its OWN session by selenium_driverless, so it is not in the scrape's
      process group. Every group signal derived from the scrape's pgid misses it. The obvious
      `killpg(os.getpgid(scrape_pid))` looks right and provably does nothing (G2 proves this with
      the real topology, because a test that spawns the stand-in browser WITHOUT setsid passes
      while the product stays broken — that mistake is what this gate exists to prevent).
  G3  The orphan cleanup is an unscoped `pkill -9 -f selenium_driverless_` that re-runs on every
      driver relaunch. Whichever run was allowed to do it killed every other conversation's
      browser, so it must never run in a child, and never while any scrape is live.
"""
import ast
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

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


SCRAPER = (REPO / "ai_web_scraper.py").read_text(encoding="utf-8")
SERVER = (REPO / "server.py").read_text(encoding="utf-8")


def _code_lines(src):
    """Source lines with comments stripped, so a gate can never pass on its own prose."""
    return [re.sub(r"#.*$", "", ln).strip() for ln in src.split("\n")]


# ══════════════════════════════════════════════════════════════════════════════
section("G1 Stop must actually stop the crawl")

lines = _code_lines(SCRAPER)


def _bare_flag_readers():
    """Functions that read `_stop_requested` DIRECTLY, other than is_stopped() itself.

    This used to be `"if _stop_requested:" not in lines[i > 300]` — a LINE-NUMBER proxy for "is
    this inside the is_stopped() definition or out in the crawl". That is not what the gate means,
    and it broke the moment ~119 unrelated lines were inserted above: is_stopped() slid past line
    300 and its OWN correct first-branch flag check was reported as a crawl-level defect. A gate
    whose verdict depends on where unrelated code sits is a false alarm generator.

    The real invariant is structural, so assert it structurally: is_stopped() is the ONLY function
    allowed to read the bare module flag, because only it also consults the sentinel file that a
    DETACHED run is stopped with. Everything else must call is_stopped().
    """
    tree = ast.parse(SCRAPER)
    bad = []
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        if fn.name in ("is_stopped", "request_stop", "clear_stop"):
            continue                                  # the flag's own definition/accessors
        for n in ast.walk(fn):
            if isinstance(n, ast.Name) and n.id == "_stop_requested" and isinstance(n.ctx, ast.Load):
                bad.append(f"{fn.name}:{n.lineno}")
    return bad


_bare = _bare_flag_readers()
check("G1 the crawl polls the STOP SENTINEL, not the in-process-only flag",
      not _bare,
      "(a bare-flag check in the crawl can never fire in a detached run)"
      + (f" — bare reads in: {', '.join(_bare)}" if _bare else ""))
check("G1 the main page loop is guarded by is_stopped()",
      any("exiting scrape loop" in l for l in SCRAPER.split("\n"))
      and lines[[i for i, l in enumerate(SCRAPER.split("\n")) if "exiting scrape loop" in l][0] - 1]
      == "if is_stopped():")
check("G1 the search fan-out is guarded too", lines.count("if is_stopped():") >= 6,
      f"({lines.count('if is_stopped():')} guarded sites)")
check("G1 the final status reflects a sentinel-driven stop",
      '"status": "complete" if not is_stopped() else "stopped",' in SCRAPER,
      "(the bare flag would report a stopped run as complete)")
check("G1 SIGTERM/SIGINT request a cooperative stop instead of killing outright",
      "def _install_stop_signals()" in SCRAPER and "_install_stop_signals()" in
      SCRAPER.split('if __name__ == "__main__":')[-1],
      "(without unwinding, the teardown that closes Chrome never runs)")

import ai_web_scraper as aws  # noqa: E402

_sf = tempfile.NamedTemporaryFile(suffix=".stop", delete=False).name
os.unlink(_sf)
os.environ["SCRAPE_STOP_FILE"] = _sf
aws.clear_stop()
check("G1 no sentinel -> running", aws.is_stopped() is False)
Path(_sf).write_text("stop")
check("G1 sentinel present -> stopped, even though the in-process flag is False",
      aws.is_stopped() is True and aws._stop_requested is False)
os.unlink(_sf)
aws.clear_stop()
aws._install_stop_signals()
check("G1 SIGTERM is handled", signal.getsignal(signal.SIGTERM) not in (signal.SIG_DFL, signal.SIG_IGN))
signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
check("G1 handling it makes the crawl stop", aws._stop_requested is True and aws.is_stopped() is True)
aws.clear_stop()
os.environ.pop("SCRAPE_STOP_FILE", None)


# ══════════════════════════════════════════════════════════════════════════════
section("G2 Stop must also end the BROWSER")

try:
    import selenium_driverless.webdriver as _wd
    import inspect
    _wdsrc = inspect.getsource(_wd)
    check("G2 selenium_driverless setsids Chrome into its own session",
          "preexec_fn=os.setsid" in _wdsrc.replace(" ", ""),
          "(so it is NOT in the scrape's process group)")
except Exception as e:                                                    # noqa: BLE001
    check("G2 selenium_driverless setsids Chrome into its own session", False, f"(import failed: {e})")

check("G2 the run publishes its Chrome pid so the browser stays reachable",
      "SCRAPE_CHROME_PID_FILE" in SCRAPER and "SCRAPE_CHROME_PID_FILE" in SERVER)
check("G2 the server kills CHROME's own group, not the scrape's",
      "def _kill_chrome_group(" in SERVER and "os.killpg(pgid, signal.SIGKILL)" in SERVER)
check("G2 …and refuses to signal its own group", "if pgid == os.getpgid(0):" in SERVER)
check("G2 the run also hard-kills Chrome if the CDP close fails",
      "def _kill_chrome_group(" in SCRAPER and "_kill_chrome_group(_cpid)" in SCRAPER)

# The topology proof. A stand-in browser spawned WITHOUT setsid stays in its parent's group and
# makes a group-kill look like it works — this reproduces the REAL shape instead.
if sys.platform in ("darwin", "linux"):
    import server as _srv                                                 # noqa: E402
    pf = tempfile.NamedTemporaryFile(suffix=".chromepid", delete=False).name
    code = ("import subprocess,sys,os,time;"
            "c=subprocess.Popen([sys.executable,'-c','import time;time.sleep(90)'],preexec_fn=os.setsid);"
            f"open({pf!r},'w').write(str(c.pid));print(c.pid,flush=True);time.sleep(90)")
    run = subprocess.Popen([sys.executable, "-c", code], start_new_session=True,
                           stdout=subprocess.PIPE, text=True)
    chrome = int(run.stdout.readline().strip())
    time.sleep(0.4)
    check("G2 (topology) Chrome leads its own group", os.getpgid(chrome) == chrome)
    check("G2 (topology) Chrome is NOT in the scrape's group",
          os.getpgid(chrome) != os.getpgid(run.pid))
    os.killpg(os.getpgid(run.pid), signal.SIGTERM)
    time.sleep(0.8)
    check("G2 killing the scrape's group ends the run", not _srv._pid_alive(run.pid))
    check("G2 …and provably does NOT end the browser", _srv._pid_alive(chrome),
          "(this is why killpg on the scrape's pgid is the wrong fix)")
    check("G2 killing CHROME's group does end it",
          _srv._kill_chrome_group(pf) is True)
    time.sleep(0.5)
    check("G2 the browser is gone", not _srv._pid_alive(chrome))
    check("G2 the API server is untouched", _srv._pid_alive(os.getpid()))
    check("G2 a missing pid file is handled",
          _srv._kill_chrome_group(None) is False
          and _srv._kill_chrome_group("/nonexistent/x.chromepid") is False)
    os.unlink(pf)

    # a zombie must read as dead, or a crashed run looks like it is still going forever
    z = subprocess.Popen([sys.executable, "-c", "import sys;sys.exit(0)"], start_new_session=True)
    time.sleep(0.4)
    check("G2 an exited run reads DEAD (zombie reaped, not 'running' forever)",
          not _srv._pid_alive(z.pid))
    live = subprocess.Popen([sys.executable, "-c", "import time;time.sleep(20)"], start_new_session=True)
    time.sleep(0.3)
    check("G2 a genuinely running scrape still reads alive, repeatedly",
          _srv._pid_alive(live.pid) and _srv._pid_alive(live.pid))
    _srv._terminate_scrape_process(live.pid, grace=0.2)


# ══════════════════════════════════════════════════════════════════════════════
section("G3 one conversation's cleanup must not kill another's browser")

# NOTE: asserted against COMMENT-STRIPPED code. The comment at the fix site quotes the old
# expression verbatim, so a raw substring search matches our own prose and reports a regression
# that does not exist.
_server_code = "\n".join(_code_lines(SERVER))
check("G3 no scrape child is ever allowed to run the unscoped pkill",
      '"SCRAPER_SKIP_CHROME_KILL": "1"' in _server_code
      and '"1" if _scrape_live() else "0"' not in _server_code,
      "(that expression froze at spawn: the first run started kept killing every later one)")
check("G3 orphan cleanup lives server-side", "def _sweep_orphan_chromes()" in SERVER)
check("G3 …and is a no-op while any scrape is live",
      "if _scrape_live():" in SERVER.split("def _sweep_orphan_chromes()")[1].split("def ")[0])
check("G3 …and runs before a new run is spawned", "_sweep_orphan_chromes()" in
      SERVER.split("async def webscrape_start")[1][:4000])

check("G3 stop resolves the CALLER'S run, never the newest",
      "_job = _scrape_resolve(request, scrape_id, thread_id)" in
      SERVER.split("def webscrape_stop")[1][:1200])
check("G3 stop reaches that run's own browser",
      'chrome_pid_file=_job.get("chrome_pid_file")' in SERVER)

# _sweep_orphan_chromes must be inert while a run is live
import server as _srv2                                                    # noqa: E402
_j = dict(_srv2._WEBSCRAPE)
_j.update(id="wsGate", status="running", thread_id="tG")
_srv2._scrape_register("wsGate", _j)
check("G3 sweep refuses while a scrape is live", _srv2._sweep_orphan_chromes() is False)
_j["status"] = "done"
check("G3 sweep runs once nothing is live", _srv2._sweep_orphan_chromes() is True)


# ══════════════════════════════════════════════════════════════════════════════
section("G4 Wire must re-open at the newest message")

CHAT = (REPO / "frontend/components/livechat/ChatArea.js").read_text(encoding="utf-8")
check("G4 the view is not called PLACED without a layout box",
      "s2.clientHeight > 0" in CHAT,
      "(mounted hidden, every measurement is 0 and the opening pin is a no-op)")
check("G4 …with a fallback where the size cannot be observed",
      "typeof ResizeObserver === 'undefined'" in CHAT,
      "(else onScroll's early-return would kill scrolling and load-older)")
check("G4 a show-time re-placement exists", "new ResizeObserver(" in CHAT
      and "const revealed = !hadBox;" in CHAT,
      "(nothing else re-runs on a section switch: `messages` does not change)")
check("G4 a reveal re-opens at the bottom", "if (!revealed && positioned.current && !atBottom.current) return;" in CHAT)

try:
    ast.parse(SERVER)
    ast.parse(SCRAPER)
    check("G4 both edited python modules parse", True)
except SyntaxError as e:                                                  # noqa: BLE001
    check("G4 both edited python modules parse", False, str(e))


print("\n" + "=" * 74)
print(f"{_passed} passed, {len(_failed)} failed")
for f in _failed:
    print(f"  ✗ {f}")
sys.exit(1 if _failed else 0)
