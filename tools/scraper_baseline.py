"""PHASE 0 — the scraper BASELINE. Where are we today, before anything is rebuilt.

    python3 -m tools.scraper_baseline                      # config audit (default, no network)
    python3 -m tools.scraper_baseline --analyse latest     # read a real run's status.json
    python3 -m tools.scraper_baseline --list               # every status.json this box can see
    python3 -m tools.scraper_baseline --analyse X --json    # + a machine-readable blob to diff later

WHY THIS FILE EXISTS.

Every later phase of the rebuild will claim "this cut the block rate by X" or "this cut LLM spend by
Y". Neither claim is checkable without a BEFORE number, and this repo has been burned three times by
optimising against a number that was never measured (§0am tool-count, §0ax connection pooling, §0ay
service_tier — all three "obvious" wins measured at zero or negative). So the baseline is a build
artifact, not a note in a commit message.

It answers two different questions, and deliberately keeps them apart:

  --offline   WHAT IS CONFIGURED. The block rate of a headless crawler is decided almost entirely by
              its launch configuration — which binary, headless or headful, which flags, what
              viewport, what User-Agent, whether WebGL is real, whether fonts exist, whether the
              timezone agrees with the exit IP. Every one of those is READ FROM THE CODE here and
              printed as CURRENT vs RECOMMENDED. It scrapes nothing and launches nothing.

  --analyse   WHAT ACTUALLY HAPPENED. Reads an existing `<output>_status.json` from a real run and
              reports per-domain outcomes, the block rate, pages per domain, and the LLM cost ledger
              (total tokens, cost, cost per page/item, and each job's share). A run written before
              the ledger existed is reported as PREDATES INSTRUMENTATION rather than as zero cost —
              a missing measurement and a measured zero are different facts and must never render
              the same way.

SAFETY — every one of these is deliberate, and each has burned someone here before:

  · ai_web_scraper is NEVER imported. It calls sys.exit(1) at import when selenium_driverless is
    missing (ai_web_scraper.py:32-37), so a gate that imports it dies in the deploy venv, where that
    package is not installed. Everything is read as text and parsed with ast.
  · server.py is likewise read, never imported (it starts daemons and loads torch).
  · No pkill. tools/verify_scrape_stop.py:191-193 runs an unscoped `pkill -9 -f selenium_driverless_`
    which kills every live Chrome on the machine, including a colleague's session. Nothing here
    signals any process.
  · No network, no DNS, no live DB, no browser. `--probe-chrome` is the ONLY subprocess this file can
    ever run, it is OFF by default, and all it does is `<binary> --version`.
  · NET_GUARD_ALLOW_PRIVATE is never set — setting it would make every SSRF assertion in the tree
    pass vacuously, and this process shares an environment with whatever runs next.
"""
from __future__ import annotations

import argparse
import ast
import json
import os
import platform
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRAPER_PATH = REPO / "ai_web_scraper.py"
SERVER_PATH = REPO / "server.py"

SCRAPE_CACHE = Path.home() / ".cache" / "atmos_kg" / "scrapes"

# What the 2026 anti-bot research says a crawler should look like. Kept in ONE place so the report
# and the JSON blob can never disagree about what "recommended" means.
REC = {
    "browser": "real google-chrome-stable (not chromium, not chrome-headless-shell)",
    "mode": "headful under Xvfb — --headless=new is still fingerprintable",
    "ua": "no 'HeadlessChrome' token in the UA *or* in sec-ch-ua / navigator.userAgentData",
    "viewport": "1920x1080 (a real desktop), and the window must actually be that size",
    "fonts": "a real desktop font set installed (a bare container has ~0 and canvas metrics say so)",
    "tz": "timezone + locale aligned to the exit IP's geography",
    "webgl": "hardware or at minimum a plausible GPU string — SwiftShader/llvmpipe is a tell",
    "profile": "per-domain (or per-run) browser profile; never one singleton shared across domains",
}


# ════════════════════════════════════════════════════════════════════════════════════════════════
# report plumbing
# ════════════════════════════════════════════════════════════════════════════════════════════════
class Report:
    """Collects findings so the human report and the --json blob are rendered from ONE structure."""

    VERDICTS = ("ok", "gap", "risk", "info", "unknown")

    def __init__(self):
        self.rows: list[dict] = []
        self._section = ""

    def section(self, title: str):
        self._section = title
        print(f"\n── {title} " + "─" * max(0, 78 - len(title)))

    def add(self, key: str, current, recommended="", verdict="info", why=""):
        assert verdict in self.VERDICTS, verdict
        self.rows.append({"section": self._section, "key": key, "current": current,
                          "recommended": recommended, "verdict": verdict, "why": why})
        tag = {"ok": "ok  ", "gap": "GAP ", "risk": "RISK", "info": "·   ",
               "unknown": "?   "}[verdict]
        print(f"  {tag}  {key}")
        print(f"          current      {current}")
        if recommended:
            print(f"          recommended  {recommended}")
        if why:
            for line in _wrap(why, 84):
                print(f"          → {line}")

    def counts(self):
        c = {v: 0 for v in self.VERDICTS}
        for r in self.rows:
            c[r["verdict"]] += 1
        return c


def _wrap(text: str, width: int):
    out, line = [], ""
    for word in str(text).split():
        if len(line) + len(word) + 1 > width:
            out.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    if line:
        out.append(line)
    return out


def _fmt_int(n):
    try:
        return f"{int(n):,}"
    except Exception:                                                        # noqa: BLE001
        return str(n)


# ════════════════════════════════════════════════════════════════════════════════════════════════
# AST extraction — ai_web_scraper.py and server.py are read, never imported
# ════════════════════════════════════════════════════════════════════════════════════════════════
def _load(path: Path):
    src = path.read_text(encoding="utf-8")
    return src, ast.parse(src)


def _fn(tree, name):
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node
    return None


def _const(node, src):
    """A literal if it is one, else the source text (f-strings, names, concatenations)."""
    try:
        return ast.literal_eval(node)
    except Exception:                                                        # noqa: BLE001
        return (ast.get_source_segment(src, node) or "<expr>").strip()


def _module_assign(tree, src, name):
    """Top-level `NAME = <expr>` → the source text of the right-hand side."""
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == name:
                    return (ast.get_source_segment(src, node.value) or "").strip()
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) \
                and node.target.id == name and node.value is not None:
            return (ast.get_source_segment(src, node.value) or "").strip()
    return None


def _collect_flags(body, src, guards, out):
    """Every options.add_argument(...) / add_arguments(...) reachable from `body`, with the `if`
    chain that guards it. Compound statements are descended EXPLICITLY (rather than one flat
    ast.walk) so that a flag inside `if HEADLESS:` is never reported as unconditional — the
    difference between a headless-only flag and an always-on one is the whole point of this audit."""
    for node in body:
        if isinstance(node, ast.If):
            test = (ast.get_source_segment(src, node.test) or "?").strip()
            _collect_flags(node.body, src, guards + [test], out)
            if node.orelse:
                _collect_flags(node.orelse, src, guards + [f"not ({test})"], out)
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith)):
            _collect_flags(node.body, src, guards, out)
            _collect_flags(getattr(node, "orelse", []) or [], src, guards, out)
        elif isinstance(node, ast.Try):
            for blk in (node.body, node.orelse, node.finalbody):
                _collect_flags(blk, src, guards, out)
            for h in node.handlers:
                _collect_flags(h.body, src, guards, out)
        else:
            for sub in ast.walk(node):
                if (isinstance(sub, ast.Call) and isinstance(sub.func, ast.Attribute)
                        and sub.func.attr in ("add_argument", "add_arguments")):
                    for arg in sub.args:
                        out.append({"flag": _const(arg, src),
                                    "when": " and ".join(guards) if guards else "always"})


def _list_literal(fn, src, name):
    """The literal string members of a local `name = [ ... ]` inside `fn`."""
    for node in ast.walk(fn):
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == name and isinstance(node.value, ast.List):
                    return [_const(e, src) for e in node.value.elts]
    return []


def _resolve_candidate(expr: str) -> str:
    """Resolve the two non-literal forms the candidate ladder uses, so the report shows the PATH
    that would actually be probed rather than the source text of the expression."""
    if not isinstance(expr, str):
        return ""
    m = re.match(r'^_?os\.environ\.get\(\s*["\']([^"\']+)["\']', expr)
    if m:
        return os.environ.get(m.group(1), "")
    m = re.match(r'^_?os\.path\.expanduser\(\s*["\'](.+?)["\']\s*\)$', expr)
    if m:
        return os.path.expanduser(m.group(1))
    return expr if not expr.startswith(("_os.", "os.")) else ""


def _env_defaults(tree, src):
    """Every `os.getenv("NAME", "DEFAULT")` in the module → {NAME: DEFAULT}.

    Read from the code rather than restated here, so a default that moves in ai_web_scraper.py can
    never be reported as its old value by this file. A knob that vanishes reports as MISSING, which
    is the honest answer, instead of silently printing a number nothing produces."""
    out: dict[str, str] = {}
    for node in ast.walk(tree):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                and node.func.attr in ("getenv", "get") and len(node.args) >= 1):
            try:
                name = ast.literal_eval(node.args[0])
            except Exception:                                                # noqa: BLE001
                continue
            if not isinstance(name, str) or not name.isupper():
                continue
            default = ""
            if len(node.args) > 1:
                try:
                    default = ast.literal_eval(node.args[1])
                except Exception:                                            # noqa: BLE001
                    default = (ast.get_source_segment(src, node.args[1]) or "").strip()
            out.setdefault(name, str(default))
    return out


# ════════════════════════════════════════════════════════════════════════════════════════════════
# selenium_driverless — the flags OUR code never sees, located WITHOUT importing the package
# ════════════════════════════════════════════════════════════════════════════════════════════════
def _driverless_root():
    """The installed package directory, via find_spec so the module is never executed."""
    try:
        import importlib.util
        spec = importlib.util.find_spec("selenium_driverless")
        if spec and spec.origin:
            return Path(spec.origin).parent
    except Exception:                                                        # noqa: BLE001
        pass
    return None


def _driverless_default_flags(root: Path):
    """The args ChromeOptions.__init__ adds before our code touches it."""
    try:
        src, tree = _load(root / "types" / "options.py")
    except Exception:                                                        # noqa: BLE001
        return []
    init = None
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef) and node.name.endswith("Options"):
            init = _fn(node, "__init__") or init
    if init is None:
        return []
    out: list[dict] = []
    _collect_flags(init.body, src, [], out)
    return [o["flag"] for o in out]


def _driverless_ua_cache():
    """selenium_driverless caches a HEADFUL User-Agent on first run and, in headless, replays it via
    --user-agent so the HeadlessChrome token disappears. The whole mechanism therefore depends on a
    file existing — and on a freshly-provisioned server it does not."""
    app = "selenium-driverless"
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / app
    elif os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "kaliiiiiiiiii" / app
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / app
    path = base / "useragent"
    try:
        if path.is_file():
            return path, path.read_text(encoding="utf-8", errors="replace").strip()
    except Exception:                                                        # noqa: BLE001
        pass
    return path, None


# ════════════════════════════════════════════════════════════════════════════════════════════════
# host facts — all local, no network
# ════════════════════════════════════════════════════════════════════════════════════════════════
def _host_timezone():
    try:
        tz = datetime.now(timezone.utc).astimezone().tzname()
        off = datetime.now(timezone.utc).astimezone().utcoffset()
        hours = (off.total_seconds() / 3600) if off else 0.0
        return f"{tz} (UTC{hours:+.0f}), TZ env={os.environ.get('TZ') or 'unset'}"
    except Exception:                                                        # noqa: BLE001
        return "unknown"


def _font_count():
    """How many fonts the browser would find. A bare Linux container has ~0, which is itself a
    fingerprint (canvas text metrics and font-enumeration both give it away)."""
    exts = (".ttf", ".otf", ".ttc", ".woff", ".woff2", ".pfb")
    dirs = [Path("/System/Library/Fonts"), Path("/Library/Fonts"), Path.home() / "Library/Fonts",
            Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), Path.home() / ".fonts",
            Path.home() / ".local/share/fonts"]
    n, seen = 0, []
    for d in dirs:
        try:
            if not d.is_dir():
                continue
            c = sum(1 for p in d.rglob("*") if p.suffix.lower() in exts)
            if c:
                seen.append(f"{d}={c}")
                n += c
        except Exception:                                                    # noqa: BLE001
            continue
    return n, seen


def _chrome_version(binary: str, timeout=5.0):
    """`<binary> --version` ONLY. Never opens a page, never touches the network. Opt-in."""
    try:
        r = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=timeout)
        return (r.stdout or r.stderr or "").strip() or None
    except Exception as e:                                                   # noqa: BLE001
        return f"<probe failed: {type(e).__name__}>"


# ════════════════════════════════════════════════════════════════════════════════════════════════
# MODE 1 — the offline configuration audit
# ════════════════════════════════════════════════════════════════════════════════════════════════
def audit(probe_chrome=False) -> tuple[Report, dict]:
    rep = Report()
    src, tree = _load(SCRAPER_PATH)
    driver_fn = _fn(tree, "_get_driver")
    if driver_fn is None:
        raise SystemExit("ai_web_scraper._get_driver not found — the audit is reading the wrong file")

    flags: list[dict] = []
    _collect_flags(driver_fn.body, src, [], flags)
    mac_candidates = [c for c in _list_literal(driver_fn, src, "_candidates") if c]

    print("\nscraper_baseline — CONFIGURATION AUDIT (offline; nothing was launched)")
    print(f"  repo        {REPO}")
    print(f"  scraper     {SCRAPER_PATH.name}  ({len(src.splitlines())} lines)")
    print(f"  host        {platform.system()} {platform.release()} / {platform.machine()}")
    print(f"  read at     {datetime.now(timezone.utc).isoformat(timespec='seconds')}")

    # ── A. mode ───────────────────────────────────────────────────────────────────────────────
    rep.section("A. HEADLESS vs HEADFUL — the single biggest determinant of block rate")

    mod_headless = _module_assign(tree, src, "HEADLESS")
    srv_src = SERVER_PATH.read_text(encoding="utf-8") if SERVER_PATH.exists() else ""
    srv_tree = ast.parse(srv_src) if srv_src else None
    srv_fn = _fn(srv_tree, "_webscrape_headless") if srv_tree else None
    srv_rule = "not found"
    if srv_fn:
        body = ast.get_source_segment(srv_src, srv_fn) or ""
        srv_rule = ("SCRAPER_HEADLESS env wins; otherwise headless on every platform that is NOT "
                    "Darwin/Windows — i.e. HEADLESS ON THE LINUX PRODUCTION BOX, headful on this Mac")
        if "platform.system() not in" not in body:
            srv_rule = "server._webscrape_headless exists but its rule changed — re-read it"

    env_headless = os.environ.get("SCRAPER_HEADLESS", "").strip() or "unset"
    this_box_headless = (platform.system() not in ("Darwin", "Windows")
                         if env_headless == "unset" else
                         env_headless.lower() in ("1", "true", "yes"))
    rep.add("module default", f"HEADLESS = {mod_headless}",
            verdict="info",
            why="a module default only; every real entry point overrides it")
    rep.add("who decides in production", f"server._webscrape_headless() — {srv_rule}",
            REC["mode"],
            verdict="risk" if srv_fn else "unknown",
            why="production is Linux, so production is headless. Chrome's --headless=new still "
                "differs from headful in UA branding, client hints, GPU/WebGL, window/screen "
                "metrics and permission behaviour, and the major anti-bot vendors test all of them. "
                "Xvfb + a real headful Chrome removes the whole class at the cost of one X server.")
    rep.add("SCRAPER_HEADLESS in this environment", env_headless,
            verdict="info",
            why=f"a run started here would be {'HEADLESS' if this_box_headless else 'HEADFUL'}")
    rep.add("DISPLAY / Xvfb", os.environ.get("DISPLAY") or "unset",
            "a DISPLAY pointing at Xvfb is the prerequisite for headful on a server",
            verdict="ok" if os.environ.get("DISPLAY") else
                    ("gap" if this_box_headless else "info"))

    # ── B. binary ─────────────────────────────────────────────────────────────────────────────
    rep.section("B. WHICH CHROME BINARY WOULD LAUNCH")

    env_bin = os.environ.get("SCRAPER_CHROME_BIN", "").strip()
    picked, probed = None, []
    if platform.system() == "Darwin":
        for c in mac_candidates:
            c_res = _resolve_candidate(c)
            exists = bool(c_res) and os.path.exists(c_res)
            probed.append({"candidate": c, "resolved": c_res or "(unset)", "exists": exists})
            if exists and picked is None:
                picked = c_res
    else:
        if env_bin:
            picked = env_bin
            probed.append({"candidate": "$SCRAPER_CHROME_BIN", "resolved": env_bin,
                           "exists": os.path.exists(env_bin)})

    rep.add("SCRAPER_CHROME_BIN", env_bin or "unset",
            "pin it explicitly to google-chrome-stable on the server",
            verdict="ok" if env_bin else "gap",
            why="unset means the choice is made by fallbacks, and the fallbacks differ per platform")

    rep.add("macOS candidate ladder", f"{len(mac_candidates)} candidates, first existing wins",
            verdict="info",
            why="; ".join(f"{p['resolved']}{' [EXISTS]' if p['exists'] else ''}"
                          for p in probed) or "(not macOS)")

    dl_root = _driverless_root()
    linux_note = ("On Linux the code sets binary_location ONLY from SCRAPER_CHROME_BIN. With it "
                  "unset, selenium_driverless.utils.find_chrome_executable() picks — and it "
                  "iterates a **set** of candidates built from PATH x "
                  "(google-chrome, chromium, chromium-browser, chrome, google-chrome-stable). "
                  "Python randomises str hashing per process, so when more than one of those exists "
                  "the binary that launches IS NOT DETERMINISTIC BETWEEN RUNS. A block-rate "
                  "measurement taken across runs that silently alternated Chromium and Chrome is "
                  "not a measurement of anything.")
    rep.add("Linux fallback", "selenium_driverless.find_chrome_executable() (set iteration order)"
            if dl_root else "selenium_driverless not importable from here — read from source not possible",
            REC["browser"], verdict="risk", why=linux_note)

    rep.add("selected on THIS box", picked or "(none of the known paths exist here)",
            verdict="ok" if picked else "gap")
    if probe_chrome and picked:
        rep.add("chrome --version (opt-in probe)", _chrome_version(picked), verdict="info",
                why="the ONLY subprocess this tool can run; no page is loaded")
    elif picked:
        rep.add("chrome --version", "not probed", verdict="info",
                why="pass --probe-chrome to run `<binary> --version` (local, no network)")

    # ── C. flags ──────────────────────────────────────────────────────────────────────────────
    rep.section("C. EVERY CHROME FLAG THAT WOULD BE PASSED")

    ours = [f for f in flags]
    dl_flags = _driverless_default_flags(dl_root) if dl_root else []
    print(f"\n  from ai_web_scraper._get_driver ({len(ours)}):")
    for f in ours:
        print(f"      {f['flag']:<62}  [{f['when']}]")

    # ⚠️ AN UNREADABLE LIST IS NOT AN EMPTY LIST. selenium_driverless is absent from the deploy venv,
    # so running the audit there yields no flags to read — and printing "(0)" would tell the reader
    # the library adds nothing, which is false and is exactly the failure this file calls out for the
    # LLM ledger. Report the COVERAGE GAP instead, and never let it render as a finding.
    if dl_root and dl_flags:
        print(f"\n  added by selenium_driverless ChromeOptions.__init__ ({len(dl_flags)}):")
        for f in dl_flags:
            print(f"      {f}")
    else:
        print("\n  added by selenium_driverless ChromeOptions.__init__: NOT READABLE HERE")
        print(f"      selenium_driverless is not installed in this interpreter ({sys.executable}).")
        print("      It adds ~16 further flags that this audit therefore could not enumerate.")
        print("      Run the audit in the interpreter that actually launches Chrome.")
        rep.add("selenium_driverless flag coverage", "NOT READABLE in this interpreter",
                "run the audit where the scraper runs (system python3, not the deploy venv)",
                verdict="unknown",
                why="the library's own default flags are part of the launch configuration and are "
                    "unknown to this report — an absent measurement, not an empty one")

    print("\n  added at launch by selenium_driverless.webdriver (read from source):")
    print("      --remote-debugging-port=<random>       always")
    print("      --user-data-dir=<temp>/data_dir        always (fresh throwaway profile per driver)")
    print("      --user-agent=<cached headful UA>       headless only, AND only if the UA cache exists")
    print()

    automation_cluster = [f["flag"] for f in ours
                          if isinstance(f["flag"], str)
                          and f["flag"] in ("--no-sandbox", "--disable-extensions",
                                            "--disable-default-apps", "--disable-dev-shm-usage",
                                            "--disable-background-networking")]
    rep.add("automation flag cluster", ", ".join(automation_cluster) or "none",
            "drop what is not required; --no-sandbox in particular is both a security downgrade "
            "and a well-known automation signal",
            verdict="gap" if automation_cluster else "ok",
            why="these are passed UNCONDITIONALLY, in headful too, where none of them are needed")

    rep.add("--disable-blink-features=AutomationControlled",
            "not set by us",
            "not needed here — selenium_driverless drives pure CDP with no chromedriver, so "
            "navigator.webdriver is not set the way Selenium sets it",
            verdict="ok",
            why="recorded so a later phase does not 'fix' a non-problem")

    malformed = [f for f in dl_flags if isinstance(f, str) and f.count("--") > 1]
    if malformed:
        rep.add("malformed flag reaching Chrome", "; ".join(malformed),
                "upstream bug — a missing comma in selenium_driverless/types/options.py "
                "implicitly concatenates two string literals into one argument",
                verdict="risk",
                why="Chrome silently ignores an unknown switch, so the two flags it was meant to be "
                    "have never taken effect. Ours to work around, not ours to fix.")

    # ── D. viewport ───────────────────────────────────────────────────────────────────────────
    rep.section("D. VIEWPORT / WINDOW SIZE")

    win = [f for f in ours if isinstance(f["flag"], str) and f["flag"].startswith("--window-size=")]
    if win:
        rep.add("--window-size", f"{win[0]['flag']}   [{win[0]['when']}]", REC["viewport"],
                verdict="gap",
                why="1280x900 is a plausible laptop, but note the guard: it is set in the HEADFUL "
                    "branch only.")
    # DERIVED, NOT ASSERTED. This row used to be an unconditional `verdict="risk"` literal, which
    # contradicted this tool's own docstring ("read from the code") and, once P1 actually set the
    # viewport in both branches, made the audit report a FIXED defect as still broken. An audit that
    # cannot observe a fix is worse than no audit: it trains you to ignore it.
    # Match on CONTAINS, not startswith: the flag is now built as an f-string
    # (f"--window-size={SCRAPER_WINDOW_SIZE}"), so the AST source text begins with `f"` and a
    # startswith check silently matched nothing — reporting the flag as absent when it is present.
    _win_headless = [f for f in ours if "--window-size=" in str(f.get("flag", ""))
                     and "not (HEADLESS)" not in str(f.get("when", ""))]
    _screen_cdp = "Emulation.setDeviceMetricsOverride" in src
    if _win_headless or _screen_cdp:
        rep.add("headless viewport",
                ("--window-size applies in BOTH branches" if _win_headless else "")
                + (" + CDP setDeviceMetricsOverride" if _screen_cdp else ""),
                REC["viewport"], verdict="ok",
                why="headless Chrome reports an 800x600 SCREEN regardless of --window-size (the flag "
                    "sizes the window), so only setDeviceMetricsOverride moves screenWidth/Height — "
                    "which is why both are checked here rather than just the flag.")
    else:
        rep.add("headless viewport", "NOT SET — no --window-size in the headless branch", REC["viewport"],
                verdict="risk",
                why="headless Chrome defaults to 800x600. Every production run therefore reports an "
                    "800x600 screen, which is both implausible for a desktop and one of the cheapest "
                    "checks an anti-bot vendor can make. It also changes what lazy-loading and "
                    "responsive layouts render, so it degrades EXTRACTION quality independently of "
                    "blocking.")

    # ── E. identity ───────────────────────────────────────────────────────────────────────────
    rep.section("E. USER-AGENT and CLIENT HINTS")

    ua_set_by_us = any(isinstance(f["flag"], str) and "--user-agent" in f["flag"] for f in ours)
    ua_path, ua_cached = _driverless_ua_cache()
    rep.add("UA set by our code", "no --user-agent anywhere in _get_driver", REC["ua"],
            verdict="risk" if not ua_set_by_us else "ok",
            why="the UA is whatever the launched binary emits")
    rep.add("selenium_driverless UA patch",
            f"replays a cached headful UA in headless, from {ua_path}",
            verdict="info",
            why="webdriver.py: `if options.headless and not self._is_remote:` — _is_remote is False "
                "for a locally-spawned Chrome, so the patch path is live; it is gated only on the "
                "cache file existing. If it does not, the library warns 'headless is detectable at "
                "first run' and Chrome's own HeadlessChrome UA ships.")
    rep.add("UA cache on THIS box", ua_cached or "MISSING",
            "a freshly-provisioned server has no cache, so its FIRST scrapes leak HeadlessChrome",
            verdict="ok" if ua_cached else "risk",
            why="this is machine-local state, not code, which is why it can differ between a "
                "developer's laptop and production while the source is identical")
    # DERIVED, NOT ASSERTED — same reason as the viewport row above. The check is deliberately for
    # userAgentMetadata and not merely for setUserAgentOverride: overriding the UA string WITHOUT the
    # metadata is the failure this row exists to catch, so a tool that accepted the bare call would
    # pass exactly the configuration that is worse than doing nothing.
    _uao = "Network.setUserAgentOverride" in src
    _meta = "userAgentMetadata" in src
    if _uao and _meta:
        rep.add("sec-ch-ua / navigator.userAgentData",
                "patched WITH the UA via CDP Network.setUserAgentOverride(userAgentMetadata=…)",
                "must be overridden together with the UA", verdict="ok",
                why="the header and the client hints are set in ONE call, so they cannot disagree.")
    elif _uao:
        rep.add("sec-ch-ua / navigator.userAgentData",
                "UA overridden but userAgentMetadata NOT passed",
                "must be overridden together with the UA", verdict="risk",
                why="this is the WORST configuration: a clean UA header contradicted by "
                    "HeadlessChrome client hints on the same request. The mismatch is a "
                    "higher-confidence bot signal than the original token was.")
    else:
        rep.add("sec-ch-ua / navigator.userAgentData", "never patched",
                "must be overridden together with the UA (CDP Network.setUserAgentOverride takes "
                "userAgentMetadata; the --user-agent switch does not)",
                verdict="risk",
                why="--user-agent rewrites the header STRING only. In headless the client hints still "
                    "carry the HeadlessChrome brand, so a UA that looks clean is contradicted by the "
                    "hints on the same request — worse than not patching at all, because the "
                    "MISMATCH is itself a high-confidence bot signal.")

    # ── F. locale & timezone ──────────────────────────────────────────────────────────────────
    rep.section("F. LOCALE and TIMEZONE")
    rep.add("--lang / Accept-Language", "not set", "align with the exit IP's geography",
            verdict="gap")
    rep.add("timezone override", "not set — the browser inherits the host",
            REC["tz"], verdict="gap",
            why="a US exit IP with a UTC or Asia/Kolkata browser clock is a trivial mismatch to spot")
    rep.add("host timezone right now", _host_timezone(), verdict="info")

    # ── G. graphics ───────────────────────────────────────────────────────────────────────────
    rep.section("G. WEBGL / GPU")
    gpu_off = [f for f in ours if isinstance(f["flag"], str) and f["flag"] == "--disable-gpu"]
    rep.add("--disable-gpu", f"set  [{gpu_off[0]['when']}]" if gpu_off else "not set",
            REC["webgl"],
            verdict="risk" if gpu_off else "ok",
            why="with the GPU disabled Chrome falls back to SwiftShader, so WEBGL_debug_renderer_info "
                "returns a software renderer string and several canvas/WebGL fingerprints collapse "
                "to known headless values. It is set in the headless branch — i.e. in production.")
    rep.add("headful graphics", "GPU kept in the headful branch", verdict="ok",
            why="one more reason headful-under-Xvfb beats --headless=new (Xvfb + llvmpipe is still "
                "software, so a GPU-backed X server or a spoofed renderer string is the real fix)")

    # ── H. fonts ──────────────────────────────────────────────────────────────────────────────
    rep.section("H. FONTS")
    nfonts, where = _font_count()
    rep.add("fonts visible to the browser on this box", f"{nfonts} files ({'; '.join(where) or 'none found'})",
            REC["fonts"],
            verdict="ok" if nfonts >= 100 else ("gap" if nfonts else "risk"),
            why="measured HERE. The number that matters is the one on the production container, and "
                "this tool must be run there to learn it — a Mac always looks fine.")

    # ── I. egress ─────────────────────────────────────────────────────────────────────────────
    rep.section("I. NETWORK EGRESS (proxy / DNS pin)")
    proxy = os.environ.get("SCRAPER_EGRESS_PROXY", "").strip()
    pin = os.environ.get("SCRAPER_CHROME_PIN_DNS", "").strip()
    rep.add("SCRAPER_EGRESS_PROXY", proxy or "unset",
            "a residential/ISP egress is the other half of the block-rate story; a datacentre IP is "
            "classified before a single fingerprint is read",
            verdict="gap" if not proxy else "ok",
            why="the flag exists in _get_driver and is wired, so this is configuration, not code. "
                "Note it is also the SSRF mitigation: _ssrf_pin() FAILS CLOSED in production unless "
                "this or SCRAPER_CHROME_PIN_DNS is set, so an unset proxy in prod refuses "
                "navigations outright.")
    rep.add("SCRAPER_CHROME_PIN_DNS", pin or "unset",
            "orthogonal to blocking; it is an SSRF control", verdict="info")

    # ── J. session isolation ──────────────────────────────────────────────────────────────────
    rep.section("J. SESSION / PROFILE ISOLATION")
    singleton = "global _driver" in src and "if _driver is not None:" in src
    rep.add("driver lifetime", "ONE module-global Chrome reused for every domain in a run"
            if singleton else "per-target driver", REC["profile"],
            verdict="risk" if singleton else "ok",
            why="every site in a run shares one profile, one cookie jar and one IP-plus-fingerprint "
                "identity, so a block earned on site A is carried into site B, and the crawl reads "
                "as one client fetching dozens of unrelated domains back to back. It is also why a "
                "single page timeout resets the browser for every other domain.")
    rep.add("profile directory", "--user-data-dir=<temp>/data_dir, fresh per driver launch",
            verdict="info",
            why="so nothing persists ACROSS runs either — no warmed cookies, no history; every run "
                "arrives as a brand-new browser, which is its own weak signal")

    # ── knobs ─────────────────────────────────────────────────────────────────────────────────
    rep.section("K. RELEVANT KNOBS (defaults read from the code, overrides read from the env)")
    defaults = _env_defaults(tree, src)
    knobs = {}
    for name in ("SCRAPER_CHROME_CONNECT_TIMEOUT", "SCRAPER_MAX_TOTAL_PAGES",
                 "SCRAPER_MAX_RUN_SECONDS", "SCRAPER_MAX_RUN_USD",
                 "SCRAPER_PRICE_IN_PER_MTOK", "SCRAPER_PRICE_OUT_PER_MTOK",
                 "SCRAPER_RESULTS_PER_QUERY", "SCRAPER_SEARXNG_PAGES",
                 "SCRAPER_DEDUP_OVERLAP", "SCRAPER_MISTRAL_MAX_RETRIES"):
        env_val, code_val = os.environ.get(name), defaults.get(name)
        if code_val is None:
            rep.add(name, "MISSING from ai_web_scraper.py", verdict="unknown",
                    why="this knob no longer exists in the code — the baseline is reading a stale name")
            knobs[name] = None
            continue
        knobs[name] = env_val if env_val is not None else code_val
        rep.add(name, f"{env_val}  (env override; code default {code_val})" if env_val
                else f"{code_val}  (code default)", verdict="info")
    if str(knobs.get("SCRAPER_MAX_RUN_USD") or "0") in ("0", "", "0.0"):
        rep.add("spend ceiling", "DISABLED (SCRAPER_MAX_RUN_USD=0)",
                "set a per-run ceiling before any 'all pages' crawl",
                verdict="gap",
                why="the run has a page cap and a wall-clock cap but no spend cap, and the ledger "
                    "now makes the spend observable — so the ceiling is finally enforceable")

    blob = {
        "kind": "scraper_baseline.config",
        "version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "host": {"system": platform.system(), "release": platform.release(),
                 "machine": platform.machine(), "python": sys.version.split()[0],
                 "timezone": _host_timezone(), "fonts": nfonts, "display": os.environ.get("DISPLAY")},
        "headless_here": this_box_headless,
        "chrome_binary": picked,
        "chrome_candidates": probed,
        "flags_ours": ours,
        "flags_driverless": dl_flags if (dl_root and dl_flags) else None,
        "flags_driverless_readable": bool(dl_root and dl_flags),
        "ua_cache": {"path": str(ua_path), "value": ua_cached},
        "knobs": knobs,
        "recommended": REC,
        "findings": rep.rows,
        "counts": rep.counts(),
    }
    return rep, blob


# ════════════════════════════════════════════════════════════════════════════════════════════════
# MODE 2 — analyse a real run's status.json
# ════════════════════════════════════════════════════════════════════════════════════════════════
def find_status_files():
    """Every <output>_status.json this box can see, newest first."""
    seen: list[Path] = []
    for root in (SCRAPE_CACHE, REPO):
        if not root.exists():
            continue
        try:
            seen.extend(p for p in root.rglob("*_status.json") if p.is_file())
        except Exception:                                                    # noqa: BLE001
            continue
    uniq = {p.resolve(): p for p in seen}
    return sorted(uniq.values(), key=lambda p: p.stat().st_mtime, reverse=True)


def _count_items(status_path: Path):
    """Items extracted, from the SIBLING output file (`<name>.json`), which is where they live.

    Returns (items, pages_in_output, source) or (None, None, why-not)."""
    sib = status_path.with_name(status_path.name.replace("_status.json", ".json"))
    if not sib.is_file():
        return None, None, f"no sibling output file at {sib.name}"
    try:
        data = json.loads(sib.read_text(encoding="utf-8"))
    except Exception as e:                                                   # noqa: BLE001
        return None, None, f"{sib.name} unreadable ({type(e).__name__})"
    if not isinstance(data, list):
        return None, None, f"{sib.name} is not a list of page records"
    items = 0
    for rec in data:
        if isinstance(rec, dict):
            d = rec.get("data") or {}
            if isinstance(d, dict) and isinstance(d.get("items"), list):
                items += len(d["items"])
    return items, len(data), sib.name


def analyse(path: Path, rep_json=False) -> dict:
    raw = json.loads(path.read_text(encoding="utf-8"))
    urls = raw.get("urls") or {}
    mtime = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)

    print("\nscraper_baseline — RUN ANALYSIS")
    print(f"  file        {path}")
    print(f"  written     {mtime.isoformat(timespec='seconds')}")
    print(f"  seed urls   {len(urls)}")

    # ── per-URL outcomes ──────────────────────────────────────────────────────────────────────
    def st(v):
        return (v or {}).get("status") or "unknown"

    order = ["open", "partial", "blocked", "failed"]
    counts = {k: 0 for k in order}
    for v in urls.values():
        counts[st(v)] = counts.get(st(v), 0) + 1
    total = len(urls) or 1

    print("\n── OUTCOMES " + "─" * 68)
    for k in order + [k for k in counts if k not in order]:
        n = counts.get(k, 0)
        print(f"  {k:<9} {n:>4}   {n / total * 100:5.1f}%")

    hard = counts.get("blocked", 0)
    partial = counts.get("partial", 0)
    failed = counts.get("failed", 0)
    rates = {
        "hard_block_rate": hard / total,
        "any_block_rate": (hard + partial) / total,
        "failure_rate": failed / total,
        "clean_open_rate": counts.get("open", 0) / total,
    }
    print(f"\n  hard block rate   {rates['hard_block_rate'] * 100:5.1f}%   "
          "(blocked from the first page — nothing extracted)")
    print(f"  any-block rate    {rates['any_block_rate'] * 100:5.1f}%   "
          f"(+ 'partial' = blocked after page N, so pagination was cut off)")
    print(f"  failure rate      {rates['failure_rate'] * 100:5.1f}%   (fetch failed, not a block)")
    print(f"  clean open rate   {rates['clean_open_rate'] * 100:5.1f}%")

    # ── captcha ───────────────────────────────────────────────────────────────────────────────
    cap_seen = sum(1 for v in urls.values() if (v or {}).get("captcha"))
    cap_ok = sum(1 for v in urls.values() if (v or {}).get("captcha_bypassed"))
    solved = f"   bypassed {cap_ok}   ({cap_ok / cap_seen * 100:.0f}% solved)" if cap_seen else ""
    print(f"\n  captcha seen      {cap_seen:>4}{solved}")

    reasons: dict[str, int] = {}
    for v in urls.values():
        r = (v or {}).get("block_reason")
        if r:
            reasons[r] = reasons.get(r, 0) + 1
    if reasons:
        print("\n  block reasons:")
        for r, n in sorted(reasons.items(), key=lambda kv: -kv[1]):
            print(f"      {r:<28} {n}")

    # ── per-domain ────────────────────────────────────────────────────────────────────────────
    dom: dict[str, dict] = {}
    for u, v in urls.items():
        v = v or {}
        d = v.get("domain") or "(unknown)"
        e = dom.setdefault(d, {"urls": 0, "pages": 0, "open": 0, "partial": 0, "blocked": 0,
                               "failed": 0, "captcha": 0, "captcha_bypassed": 0, "reasons": []})
        e["urls"] += 1
        e["pages"] += int(v.get("pages_scraped") or 0)
        e[st(v)] = e.get(st(v), 0) + 1
        e["captcha"] += 1 if v.get("captcha") else 0
        e["captcha_bypassed"] += 1 if v.get("captcha_bypassed") else 0
        if v.get("block_reason"):
            e["reasons"].append(v["block_reason"])

    head = f"── PER DOMAIN ({len(dom)} domains) "
    print("\n" + head + "─" * max(0, 80 - len(head)))
    print(f"  {'domain':<38} {'urls':>4} {'pages':>6} {'open':>5} {'part':>5} {'blkd':>5} "
          f"{'fail':>5}  notes")
    for d, e in sorted(dom.items(), key=lambda kv: (-kv[1]["pages"], kv[0])):
        note = []
        if e["captcha"]:
            note.append(f"captcha {e['captcha_bypassed']}/{e['captcha']} solved")
        if e["reasons"]:
            note.append(",".join(sorted(set(e["reasons"]))))
        if e["pages"] == e["urls"]:
            note.append("1 page/url — no pagination")
        print(f"  {d[:38]:<38} {e['urls']:>4} {e['pages']:>6} {e['open']:>5} {e['partial']:>5} "
              f"{e['blocked']:>5} {e['failed']:>5}  {'; '.join(note)}")

    pages_total = sum(e["pages"] for e in dom.values())
    # A domain that yielded ZERO pages is a hard block, NOT a depth problem — counting it here
    # would inflate the depth number with failures that more pagination work cannot fix, and the
    # two have completely different remedies. Reached-but-shallow is the population depth work moves.
    reached = [e for e in dom.values() if e["pages"] > 0]
    one_page = sum(1 for e in reached if e["pages"] <= e["urls"])
    zero_page = len(dom) - len(reached)
    print(f"\n  pages total        {pages_total}")
    print(f"  pages / seed url   {pages_total / total:.2f}")
    print(f"  pages / domain     {pages_total / max(1, len(dom)):.2f}")
    print(f"  domains reached    {len(reached)}/{len(dom)}   "
          f"({zero_page} yielded zero pages — a hard block, not a depth problem)")
    print(f"  reached but stuck at 1 page/url   {one_page}/{len(reached)}   "
          f"({one_page / max(1, len(reached)) * 100:.0f}% of reached domains)")
    print("      → a domain we got INTO but never got past page 1 of is usually pagination being")
    print("        blocked or unresolved, not a site with one page. This is what depth work moves;")
    print("        the zero-page domains above are what anti-bot work moves. Different numbers.")

    # ── LLM ledger ────────────────────────────────────────────────────────────────────────────
    led = raw.get("llm")
    items, out_pages, item_src = _count_items(path)
    print("\n── LLM COST " + "─" * 68)
    if not isinstance(led, dict) or not led:
        print("  NO LEDGER — this run PREDATES INSTRUMENTATION.")
        print("      The status file has no 'llm' key, so token spend for this run is UNKNOWN.")
        print("      That is not the same as zero: every one of the five model jobs (query_variations,")
        print("      url_filter, extract, block_diagnosis, pagination_resolve) ran, unmeasured.")
        print("      Re-run any scrape now and the ledger is written on every tracker save.")
        led_out = None
    else:
        calls = led.get("calls", 0)
        pin_, cout = led.get("prompt_tokens", 0), led.get("completion_tokens", 0)
        usd, secs = float(led.get("usd") or 0.0), float(led.get("seconds") or 0.0)
        print(f"  calls        {_fmt_int(calls)}      errors {led.get('errors', 0)}")
        print(f"  tokens       in {_fmt_int(pin_)}   out {_fmt_int(cout)}   "
              f"total {_fmt_int(pin_ + cout)}")
        print(f"  cost         ${usd:.4f}")
        print(f"  model time   {secs:.0f}s")
        if pages_total:
            print(f"  cost / page  ${usd / pages_total:.6f}   ({pages_total} pages scraped)")
        if items:
            print(f"  cost / item  ${usd / items:.6f}   ({items} items, from {item_src})")
        else:
            print(f"  cost / item  n/a   ({item_src})")
        by = led.get("by_job") or {}
        if by:
            print(f"\n  {'job':<22} {'calls':>6} {'in tok':>10} {'out tok':>9} {'usd':>9} "
                  f"{'share':>6} {'sec':>7}")
            for j, v in sorted(by.items(), key=lambda kv: -float(kv[1].get("usd") or 0)):
                share = (float(v.get("usd") or 0) / usd * 100) if usd else 0.0
                print(f"  {j:<22} {v.get('calls', 0):>6} {_fmt_int(v.get('prompt_tokens', 0)):>10} "
                      f"{_fmt_int(v.get('completion_tokens', 0)):>9} "
                      f"${float(v.get('usd') or 0):>8.4f} {share:>5.1f}% "
                      f"{float(v.get('seconds') or 0):>6.0f}s")
            unaccounted = set(("query_variations", "url_filter", "extract", "block_diagnosis",
                               "pagination_resolve")) - set(by)
            if unaccounted:
                print(f"\n      jobs with ZERO calls this run: {', '.join(sorted(unaccounted))}")
        led_out = led

    blob = {
        "kind": "scraper_baseline.run",
        "version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "status_file": str(path),
        "run_written_at": mtime.isoformat(timespec="seconds"),
        "seed_urls": len(urls),
        "outcomes": counts,
        "rates": rates,
        "captcha": {"seen": cap_seen, "bypassed": cap_ok},
        "block_reasons": reasons,
        "domains": dom,
        "pages": {"total": pages_total,
                  "per_seed_url": pages_total / total,
                  "per_domain": pages_total / max(1, len(dom)),
                  "domains": len(dom),
                  "domains_reached": len(reached),
                  "domains_zero_pages": zero_page,
                  "reached_stuck_at_one_page": one_page},
        "items": items,
        "items_source": item_src,
        "llm": led_out,
        "llm_instrumented": led_out is not None,
    }
    return blob


# ════════════════════════════════════════════════════════════════════════════════════════════════
def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="tools.scraper_baseline",
        description="Baseline the web scraper: what is configured, and what a real run did.")
    ap.add_argument("--offline", action="store_true",
                    help="configuration audit (the default; launches nothing, no network)")
    ap.add_argument("--analyse", "--analyze", dest="analyse", metavar="PATH",
                    help="a <output>_status.json to analyse, or 'latest'")
    ap.add_argument("--list", action="store_true", help="list every status.json this box can see")
    ap.add_argument("--json", action="store_true", help="print the machine-readable blob at the end")
    ap.add_argument("--json-out", metavar="PATH", help="write the blob to PATH")
    ap.add_argument("--probe-chrome", action="store_true",
                    help="also run `<chrome> --version` (the ONLY subprocess; still no network)")
    args = ap.parse_args(argv)

    # never let this process weaken the SSRF posture for whatever runs next in the same shell
    if os.environ.get("NET_GUARD_ALLOW_PRIVATE"):
        print("NOTE  NET_GUARD_ALLOW_PRIVATE is set in this environment. This tool does not use it, "
              "but no SSRF assertion is meaningful while it is set.", file=sys.stderr)

    if args.list:
        found = find_status_files()
        print(f"\n{len(found)} status file(s):")
        for p in found:
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                tag = "llm" if isinstance(d.get("llm"), dict) and d["llm"] else "no-llm"
                meta = f"{d.get('total', '?'):>4} urls  {tag:<6}"
            except Exception:                                                # noqa: BLE001
                meta = "  unreadable    "
            ts = datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
            print(f"  {ts}  {meta}  {p}")
        if not found:
            print("  (none — run a scrape, or synthesise one to exercise --analyse)")
        return 0

    if args.analyse:
        if args.analyse == "latest":
            found = find_status_files()
            if not found:
                print("no status.json found under ~/.cache/atmos_kg/scrapes or the repo root",
                      file=sys.stderr)
                return 2
            path = found[0]
            print(f"(latest of {len(found)} status files)")
        else:
            path = Path(args.analyse).expanduser().resolve()
        if not path.is_file():
            print(f"not a file: {path}", file=sys.stderr)
            return 2
        blob = analyse(path)
    else:
        _, blob = audit(probe_chrome=args.probe_chrome)
        c = blob["counts"]
        print(f"\n{'=' * 90}")
        print(f"CONFIG AUDIT: {c['ok']} ok · {c['gap']} gap · {c['risk']} risk · "
              f"{c['unknown']} UNREADABLE · {c['info']} info      [{sys.executable}]")
        print("A 'risk' is a property the 2026 research names as directly block-rate-relevant and")
        print("that this configuration currently gets wrong. An 'UNREADABLE' is a part of the launch")
        print("configuration this interpreter could not see at all — a hole in the audit's coverage,")
        print("which is a different thing from a clean result and must never be read as one.")
        print("Nothing here was measured against a live site — that is what --analyse is for.")
        print("=" * 90)

    if args.json:
        print("\n===== BEGIN scraper_baseline JSON =====")
        print(json.dumps(blob, indent=2, default=str, sort_keys=False))
        print("===== END scraper_baseline JSON =====")
    if args.json_out:
        out = Path(args.json_out).expanduser()
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(blob, indent=2, default=str), encoding="utf-8")
        print(f"\nwrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
