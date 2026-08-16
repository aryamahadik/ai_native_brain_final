"""Run every scraper gate under the RIGHT interpreter, retain all output, name every failure.

    python3 -m tools.run_all_gates                 # the whole suite, once
    python3 -m tools.run_all_gates --loop 5        # five times, stop early on a failure
    python3 -m tools.run_all_gates --only verify_context_isolation verify_robots
    python3 -m tools.run_all_gates --keep-going    # do not stop the run at the first failing gate

⚠️ WHY THIS EXISTS, and it is a MEASUREMENT bug, not a convenience. The suite was being run with
`... 2>&1 | grep -E "[0-9]+ passed" | tail -1`, which keeps the TALLY and throws away the
`FAIL  [group] desc` lines every gate already prints. An intermittent 2-check failure was therefore
observed six times without anyone ever learning WHICH two checks — six reproductions worth nothing.
So this runner keeps each gate's COMPLETE output in its own file AND reprints the failing check
names inline. A tally is a number; a check name is a diagnosis.

⚠️ INTERPRETER IS PART OF THE GATE (§0bu — a measurement belongs to an interpreter).
`selenium_driverless`, `patchright` and `curl_cffi` live in SYSTEM python3.12 and are absent from
`.venv`. Run a browser gate under `.venv` and its browser groups SKIP — the gate goes green having
measured nothing. Each row below therefore PINS its interpreter, and the runner refuses to start
if a pinned interpreter is missing rather than silently falling back to whatever `python3` is on
PATH (which is how the original mistake happened one level down).

NO PROCESS IS EVER KILLED from here. Gates own their own browsers and close them through their own
API; an unscoped `pkill -f chrome` would kill every Chrome on the machine, including work that has
nothing to do with this suite.
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

VENV = ROOT / ".venv" / "bin" / "python3"
SYSTEM = Path("/Library/Frameworks/Python.framework/Versions/3.12/bin/python3")
if not SYSTEM.exists():                       # a Linux box / a differently-installed 3.12
    SYSTEM = Path(shutil.which("python3.12") or shutil.which("python3") or sys.executable)

NODE = Path(shutil.which("node") or "/usr/local/bin/node")

# module, interpreter, extra args.
#   "venv"   — pure source/structure gates; no browser, no curl_cffi.
#   "system" — needs selenium_driverless / patchright / curl_cffi, i.e. a REAL browser or the
#              P6 cheap tier. Under .venv these SKIP, which is a green gate that measured nothing.
#   "node"   — a JavaScript gate. The FRONTEND half of this product had no way into this suite, so
#              its gates had to be remembered and run by name, which is the same as not having them:
#              the livechat send bug and the calendar timezone bug both live in .js and both shipped.
#              `mod` stays dotted so `--only <basename>` matches exactly as it does for a python
#              gate; it resolves to <ROOT>/tools/<name>.js.
GATES = [
    # ⚠️ verify_scraper RE-EXECS ITSELF into the server interpreter (`.venv`) on purpose, so the
    # interpreter named here only decides who launches it. Pinned to venv to match.
    ("tools.verify_scraper",              "venv",   []),
    # ⚠️ THIS COMMENT USED TO SAY "NOT venv": `ai_web_scraper`'s module body called sys.exit(1)
    # without `selenium_driverless` (absent from .venv), so under venv this gate died at 5 checks —
    # a dependency error wearing the costume of a measurement. That import is now LAZY (a licence
    # change: the non-commercial package must not be required merely to load the module), so the
    # gate runs correctly under either interpreter. Kept on system python so it exercises the one
    # the server actually runs, not because venv is broken.
    ("tools.verify_scrape_stop",          "system", []),
    # D6/D7/D13. No browser and no network — it LIFTS the pagination functions out of
    # `ai_web_scraper.py` rather than importing it, and drives `scraper_exhaust`/`scraper_consent`
    # against in-process fakes. ⚠️ SYSTEM ANYWAY, and it is not cosmetic: `_oopif_dismiss` imports
    # `selenium_driverless.types.by`, which `.venv` does not have, so under venv the whole
    # cross-origin consent branch returns before doing anything and 6 D13 checks measure their own
    # absence. The gate SKIPS them with a named reason there rather than passing — but the run that
    # counts is the one where they execute.
    ("tools.verify_scraper_receipts",     "system", []),
    # D1/D2/D3/D5 — what the page HOLDS vs what the run CARRIED, and the cache-staleness rule.
    # ⚠️ SYSTEM, and for the same reason as its neighbour above: it IMPORTS `ai_web_scraper` and
    # drives `process_html` end to end against a stub model, so it needs the interpreter that has
    # the scraper stack. Under `.venv` the import dies at the module body and the whole gate is
    # lost — a measurement belongs to an interpreter (§0bu).
    ("tools.verify_scraper_yield",        "system", []),
    ("tools.verify_scraper_cache",        "venv",   []),
    ("tools.verify_batch_0726",           "venv",   []),
    ("tools.verify_tier_parity",          "venv",   []),
    ("tools.verify_p9_concurrency",       "venv",   []),
    # P7c. Re-execs itself into the server interpreter like verify_scraper; pinned to venv to match.
    ("tools.verify_extract_deterministic", "venv",  []),
    # P7b. Needs real DNS: the point is that the SCOPE rule refuses an off-domain next page, and the
    # SSRF gate must stay in the path so a refusal cannot come from the wrong mechanism.
    ("tools.verify_pagination_scope",     "system", []),
    # Track G. `scraper_quota` was the ONLY scraper module wired into production with no gate — and
    # it is the one whose job is to REFUSE a request, so a false verdict either blocks legitimate
    # work or defeats the limit. Runs against an in-process fake, so no database is needed.
    ("tools.verify_quota",                "system", []),
    ("tools.verify_robots",               "system", []),
    # The durable work ledger. `system` for two reasons, both load-bearing: its frontier derivation
    # runs the REAL SSRF gate, which resolves hosts (with no DNS every frontier check would pass
    # having refused everything — see its own G0 abort), and it SPAWNS AND SIGKILLS real child
    # processes with `sys.executable`, so it should exercise the interpreter the server runs.
    ("tools.verify_queue",                "system", []),
    ("tools.verify_scrape_concurrency",   "system", []),
    ("tools.verify_context_isolation",    "system", []),
    ("tools.verify_exhaust_live",         "system", []),
    ("tools.fixtures.scraper.loader",     "system", []),
    ("tools.fixtures.scraper.browser_selftest", "system", []),
    ("tools.scraper_e2e",                 "system", []),
    # ── MEETINGS / CALENDAR ────────────────────────────────────────────────────────────────────
    # The remote-audio boost silently orphaned the raw MediaStream: a stream no HTMLMediaElement
    # holds stops being pulled, so the chain read zeroes and fed the element a healthy, SILENT
    # stream. Every observable said healthy — playing, currentTime advancing, muted:false — which
    # is why source reading could not find it and why this gate EXECUTES the shipped function.
    ("tools.verify_meeting_audio",        "system", []),
    # Join-token TTL read a naive `ends_at` as UTC (a 5-minute token for a 55-minute meeting across
    # the Americas), finalize could end a meeting from a participant COUNT, and the transcript route
    # had no consent gate.
    ("tools.verify_meeting_backend",      "system", []),
    ("tools.verify_calendar_tz",          "node",   []),
    # Geometry, in a REAL layout engine. verify_avatar_presence checks these badges at SOURCE
    # (--sd-dot == size, an anchor is declared, .sd-host present iff a badge is drawn) — all of
    # which were TRUE of the MasterPanel tile while its badge sat 2.78px below its own hole,
    # because the host was strut-sized rather than avatar-sized. Only measurement sees that.
    ("tools.verify_avatar_geometry",      "system", []),

    # ── LIVE CHAT ──────────────────────────────────────────────────────────────────────────────
    # A send handler whose return value is a contract; two call sites discarded it, so the composer
    # restored the draft after a message that had already posted.
    ("tools.verify_livechat_send",        "node",   []),
    # livechat's Icon returns null for a name it does not know, so a typo renders an EMPTY
    # element — correct source, working click handler, no glyph, invisible in both themes.
    # Four controls shipped blank this way, one of them inside a ternary branch.
    ("tools.verify_livechat_icons",      "node",   []),

    # ── AVATARS / PRESENCE ─────────────────────────────────────────────────────────────────────
    # The badge is CUT into the avatar with a mask, so its geometry is a contract between the
    # component and every host. Hosts broke it five ways: the glyph cut-outs were painted a fixed
    # surface token (a black ink-blot on Wire in dark, and unfixable on a hovered row), the hole was
    # punched for a badge that had not resolved yet, a 50% override made nine avatars circles while
    # the anchor stayed squircle, a 2px nudge moved the masked child out from under its own badge,
    # and three different palettes drew one status in two greens with in-a-call painted red.
    ("tools.verify_avatar_presence",      "node",   []),
]

_TALLY = re.compile(r"(\d+)\s+passed,\s+(\d+)\s+failed(?:,\s+(\d+)\s+skipped)?")
_E2E_VERDICT = re.compile(r"(✓|✗)\s+(?:PASSED|FAILED)")     # tools.scraper_e2e reports a verdict


def _failing_names(text: str) -> list[str]:
    """Every failing check this gate named, in whatever shape it names them.

    Three shapes exist in the tree and all three are handled, because a runner that understands
    only its favourite one degrades to exactly the tally-only reporting this file exists to end:
      ·  `  FAIL  [G7] desc   [detail]`   (verify_context_isolation — a post-tally summary)
      ·  `   ✗ desc`                      (verify_scraper / robots / scrape_concurrency)
      ·  `FAIL  desc  extra`              (inline, everything else)
    The summary shapes win when present so one failure is not reported twice.
    """
    lines = text.splitlines()
    summary = [ln.strip() for ln in lines
               if ln.lstrip().startswith("✗ ") or re.match(r"\s*FAIL\s+\[", ln)]
    if summary:
        return summary
    return [ln.strip() for ln in lines if re.match(r"\s*FAIL\s{2,}\S", ln)]


def run_gate(mod: str, interp: Path, extra: list[str], outdir: Path) -> dict:
    log = outdir / (mod.replace(".", "_") + ".log")
    t0 = time.time()
    # A node gate is a FILE, not an importable module. `mod` stays dotted purely so `--only
    # <basename>` behaves identically for both kinds; it resolves here to <ROOT>/tools/<name>.js.
    is_node = interp == NODE
    argv = ([str(interp), str(ROOT / (mod.replace(".", "/") + ".js")), *extra] if is_node
            else [str(interp), "-m", mod, *extra])
    p = subprocess.run(argv, cwd=str(ROOT), capture_output=True, text=True)
    body = (p.stdout or "") + (("\n[stderr]\n" + p.stderr) if p.stderr else "")
    log.write_text(f"$ {' '.join(argv)}\n"
                   f"exit={p.returncode}  elapsed={time.time() - t0:.1f}s\n\n{body}",
                   encoding="utf-8")

    tallies = _TALLY.findall(body)
    passed = failed = skipped = None
    if tallies:
        # the LAST tally is the gate's own grand total; earlier ones are per-section.
        passed, failed, skipped = (int(x) if x else 0 for x in tallies[-1])
    elif _E2E_VERDICT.search(body):
        # `scraper_e2e` reports a verdict, not a tally. Counting it as one check keeps it VISIBLE
        # in the grand total instead of showing up as "(no tally)" — an unparseable gate reads as
        # a tooling glitch, which is exactly how a real failure gets scrolled past.
        ok = _E2E_VERDICT.search(body).group(1) == "✓"
        passed, failed, skipped = (1, 0, 0) if ok else (0, 1, 0)
    return {"mod": mod, "interp": "node" if is_node else ("venv" if interp == VENV else "system"),
            "exit": p.returncode, "passed": passed, "failed": failed, "skipped": skipped,
            "names": _failing_names(body), "secs": time.time() - t0, "log": log}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--loop", type=int, default=1, help="run the whole suite N times")
    ap.add_argument("--only", nargs="*", default=[], help="module basenames to run")
    ap.add_argument("--keep-going", action="store_true",
                    help="finish the suite even after a gate fails (default: stop the loop)")
    ap.add_argument("--outdir", default="")
    a = ap.parse_args()

    for name, p in (("venv", VENV), ("system", SYSTEM), ("node", NODE)):
        if not p.exists():
            print(f"✗ the '{name}' interpreter does not exist: {p}\n"
                  f"  Refusing to fall back to `python3` — a gate run under the wrong interpreter "
                  f"SKIPS its real work and reports green (§0bu).")
            return 2
    print(f"venv   : {VENV}")
    print(f"system : {SYSTEM}")

    gates = [g for g in GATES
             if not a.only or g[0] in a.only or g[0].rsplit(".", 1)[-1] in a.only]
    if not gates:
        print(f"no gate matched {a.only}; known: "
              + ", ".join(g[0].rsplit('.', 1)[-1] for g in GATES))
        return 2

    # ⚠️ OUTSIDE THE REPO by default. `server.py` runs with reload=True watching the WHOLE tree, so
    # writing a run's logs into it restarts the backend mid-suite — the same trap §0ca hit with
    # stray `scrape_*.log` files, which is why scrape run files live under ~/.cache/atmos_kg too.
    base = (Path(a.outdir) if a.outdir else
            Path.home() / ".cache" / "atmos_kg" / "gate-runs" / time.strftime("%Y%m%d-%H%M%S"))
    worst = 0
    for it in range(1, a.loop + 1):
        outdir = base / f"run{it:02d}" if a.loop > 1 else base
        outdir.mkdir(parents=True, exist_ok=True)
        print(f"\n{'=' * 78}\nRUN {it}/{a.loop}  →  {outdir}\n{'=' * 78}")

        rows, tp, tf, run_bad = [], 0, 0, False
        for mod, which, extra in gates:
            r = run_gate(mod, NODE if which == "node" else (VENV if which == "venv" else SYSTEM),
                         extra, outdir)
            rows.append(r)
            tp += r["passed"] or 0
            tf += r["failed"] or 0
            bad = r["exit"] != 0 or (r["failed"] or 0) > 0
            run_bad |= bad
            short = mod.rsplit(".", 1)[-1]
            tally = (f"{r['passed']} passed, {r['failed']} failed"
                     + (f", {r['skipped']} skipped" if r["skipped"] else "")
                     if r["passed"] is not None else f"(no tally, exit={r['exit']})")
            print(f"  {'✗' if bad else '✓'} {short:<28} {r['interp']:<7} "
                  f"{tally:<34} {r['secs']:6.1f}s")
            # THE WHOLE POINT: name the failures here, where they are read.
            for n in r["names"]:
                print(f"        ↳ {n}")
            if bad and not r["names"]:
                print(f"        ↳ exit={r['exit']}, no named check — see {r['log']}")
            if bad and not a.keep_going:
                print(f"\n  stopping: {short} failed. Full output: {r['log']}")
                break

        print(f"  {'-' * 74}\n  TOTAL {tp} passed, {tf} failed across {len(rows)} gate(s)"
              f"   logs: {outdir}")
        if run_bad:
            worst = 1
            if not a.keep_going:
                return 1
    return worst


if __name__ == "__main__":
    sys.exit(main())
