"""P7d — BROWSER-BACKED gate for dynamic-list exhaustion. Run it:

    python3 -m tools.verify_exhaust_live
    python3 -m tools.verify_exhaust_live --only infinite_live
    python3 -m tools.verify_exhaust_live --headed          # watch it

WHY THIS FILE EXISTS, AND WHY `G31`-`G36` IN verify_scraper.py DID NOT COVER IT.
Those gates are good and are not weakened here — they pin properties this cannot reach, without a
browser, in milliseconds. But they drive a MODELLED page (`_ExhDriver`) whose scroll handler is
unconditional: an appender always appends, a recycler always advances. **Every scroll is productive
by construction**, so the modelled page has no HEIGHT and travelling is free. The defect this file
was written for lives entirely in the gap between those two facts:

    step 2: seen=20  moved=True  scrollTop=1410 of 4170   productive
    step 3: seen=20  moved=True  scrollTop=2230 of 4170   barren — STILL TRAVELLING
    step 4: seen=20  moved=True  scrollTop=3050 of 4170   barren -> STABLE_ROUNDS=2 -> "exhausted"
    step 8: seen=40, sentinel gone                        the true end

`exhaust()` returned 20 of 40 items with reason="exhausted" and capped=False — the clean, complete,
nothing-to-see receipt — while holding half the list, and six green gates could not see it. A real
page has a height, and travelling is not progress. Both instruments are honest; only one of them is
right, so this one drives the REAL `exhaust()` against the REAL fixtures in a REAL browser.

EVERY EXPECTATION IS READ FROM THE FIXTURE'S OWN `<body data-*>`, never written here — the same
discipline as loader.py and browser_selftest.py, for the same reason (§0bw: a check that compares a
thing to itself proves nothing).

⚠️ SERVED OVER http://127.0.0.1, NOT file://. `performance.getEntriesByType('resource')` records
NOTHING under file://, so an endpoint-discovery check there returns {} for a page that HAS one and
{} for a page that does not — the positive case and the negative control become indistinguishable
and the whole check passes vacuously. NEVER set NET_GUARD_ALLOW_PRIVATE to make `scrape()` accept
the loopback URL: it makes every SSRF assertion in the tree pass vacuously, which is a strictly
worse version of the same trap. `exhaust()` is driven directly instead — it takes a driver, not a
URL, so it never touches the SSRF gate at all.

NO PROCESS IS EVER KILLED. The browser is closed through its own API in a `finally`, never pkill.
"""
from __future__ import annotations

import argparse
import ast
import asyncio
import functools
import http.server
import json
import re
import socket
import socketserver
import sys
import tempfile
import threading
from pathlib import Path

DIR = Path(__file__).resolve().parent
REPO = DIR.parent
if __package__ is None:
    sys.path.insert(0, str(REPO))
FIXTURES = REPO / "tools" / "fixtures" / "scraper"

_ok: list[str] = []
_bad: list[str] = []
_skip: list[str] = []


def ok(m):
    _ok.append(m)
    print(f"   ✓ {m}")


def bad(m):
    _bad.append(m)
    print(f"   ✗ {m}")


def skip(m):
    _skip.append(m)
    print(f"   · SKIP {m}")


def check(cond, good, why):
    ok(good) if cond else bad(why)


# ── the loopback fixture server ───────────────────────────────────────────────
class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def _serve(directory: Path):
    handler = functools.partial(_Quiet, directory=str(directory))
    with socket.socket() as s:                     # ask the OS for a free port, never guess one
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    httpd = socketserver.TCPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


# ── the driver surface `exhaust()` actually uses, and nothing more ────────────
class _PageSourceProxy:
    """`await driver.page_source` is an awaitable PROPERTY, not a method. A bare coroutine would
    warn 'never awaited' on mere attribute access, so the real adapter models it this way too."""

    def __init__(self, page):
        self._page = page

    def __await__(self):
        return self._page.content().__await__()


class _Shim:
    def __init__(self, page):
        self._page = page

    async def execute_script(self, script, *args):
        # The real drivers wrap the body in a function: `return (...)()` is a STATEMENT, and
        # page.evaluate takes an EXPRESSION. Getting this wrong makes every probe raise, which
        # `exhaust()` swallows into reason="error:..." — i.e. it would look like a page problem.
        return await self._page.evaluate("() => { " + script + " }")

    @property
    def page_source(self):
        return _PageSourceProxy(self._page)


def _declared(name: str) -> dict:
    """Every expectation, read off the fixture's own <body>. Nothing here is a constant."""
    html = (FIXTURES / f"{name}.html").read_text(encoding="utf-8")
    m = re.search(r"<body[^>]*>", html)
    body = m.group(0) if m else ""

    def attr(k):
        mm = re.search(k + r'="([^"]*)"', body)
        return mm.group(1) if mm else None

    def num(k):
        v = attr(k)
        return int(v) if v and v.lstrip("-").isdigit() else None

    return {"fixture": attr("data-fixture"), "total": num("data-total-items"),
            "at_load": num("data-expect-items"), "interaction": attr("data-interaction"),
            "shape": attr("data-pagination-shape")}


def _dynamic_fixtures() -> list[str]:
    """The dynamic corpus, taken from loader.py's own declaration rather than a list written here —
    a fixture added there must not silently escape this gate."""
    try:
        from tools.fixtures.scraper import loader as L
        return [n for n, r in L._DECLARED.items() if r.get("dynamic")]
    except Exception:                                                  # noqa: BLE001
        return [p.stem for p in sorted(FIXTURES.glob("*_live.html"))] + ["xhr_list"]


# ── G1 — the real loop, the real fixtures, a real browser ─────────────────────
async def _run_fixtures(names, headed):
    import scraper_exhaust as EX

    httpd, port = _serve(FIXTURES)
    rows = []
    try:
        try:
            from patchright.async_api import async_playwright
            pkg = "patchright"
        except Exception:                                              # noqa: BLE001
            from playwright.async_api import async_playwright          # noqa: F401
            pkg = "playwright"

        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=not headed)
            try:
                for name in names:
                    decl = _declared(name)
                    page = await browser.new_page(viewport={"width": 1280, "height": 860})
                    await page.goto(f"http://127.0.0.1:{port}/{name}.html", wait_until="load")
                    await page.wait_for_timeout(300)
                    try:
                        info = await EX.exhaust(_Shim(page))
                        # What a harvester that read the DOM ONCE at the end would have got. On a
                        # recycler this is the whole point, and it is a measurement, not a claim.
                        at_end = await page.evaluate(
                            "() => document.querySelectorAll('[data-item-id]').length")
                    finally:
                        await page.close()
                    rows.append((name, decl, info, at_end))
            finally:
                await browser.close()          # through its own API. NEVER pkill.
    finally:
        httpd.shutdown()
    return pkg, rows


def g1_reaches_declared_totals(names, headed):
    print("\nG1  the REAL exhaust() reaches every fixture's own declared total, in a real browser")
    import scraper_exhaust as EX

    try:
        pkg, rows = asyncio.run(_run_fixtures(names, headed))
    except ImportError as e:
        skip(f"no browser driver available ({type(e).__name__}: {e}) — this gate is the only one "
             f"that can see a travelling round, so its absence is reported, never passed over")
        return
    except Exception as e:                                             # noqa: BLE001
        bad(f"browser run failed: {type(e).__name__}: {e}")
        return

    ok(f"driver {pkg}, fixtures served over http://127.0.0.1 (never file://), "
       f"STABLE_ROUNDS={EX.EXHAUST_STABLE_ROUNDS} at its SHIPPED default")
    print(f"\n   {'fixture':<20}{'got':>5}{'want':>6}{'steps':>7}  {'reason':<14}{'capped':>7}  kind")
    print("   " + "-" * 76)
    for name, decl, info, at_end in rows:
        got, want = info.get("items_seen"), decl["total"]
        mark = "ok " if got == want else "MISS"
        print(f"   {mark} {name:<16}{got:>5}{want:>6}{info.get('steps'):>7}  "
              f"{str(info.get('reason')):<14}{str(info.get('capped')):>7}  {info.get('kind')}")
    print()

    for name, decl, info, at_end in rows:
        want, got = decl["total"], info.get("items_seen")
        if want is None:
            bad(f"{name}: declares no data-total-items — the gate cannot grade it")
            continue
        check(got == want,
              f"{name}: recovered {got} distinct items == the {want} it declares",
              f"{name}: DECLARES {want} ITEMS, exhaust() recovered {got} — "
              f"reason={info.get('reason')!r} capped={info.get('capped')!r}")

        # THE LOAD-BEARING PAIR. Reaching the total while REPORTING capped would be a different
        # (honest) outcome; reaching less than the total while reporting a clean `exhausted` is the
        # exact defect — a truncated list wearing a complete receipt.
        if got != want and info.get("reason") == "exhausted" and not info.get("capped"):
            bad(f"{name}: SILENT TRUNCATION — {got} of {want} items reported as "
                f"reason='exhausted', capped=False, which asserts the list is complete")

        if info.get("capped"):
            ok(f"{name}: stopped on a cap and SAYS so (capped=True) — a truncated list is never "
               f"presented as a complete one")

    # The recycler claim, measured rather than argued: 50 items behind 8 nodes.
    for name, decl, info, at_end in rows:
        if at_end < (info.get("items_seen") or 0):
            ok(f"{name}: read-once-at-the-end would capture {at_end} of "
               f"{info.get('items_seen')} — accumulating identities is what recovers the rest")


# ── G2 — the rule is EVIDENCE, not a barren-round count ───────────────────────
def _fn_source(tree, src, name):
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n, ast.get_source_segment(src, n) or ""
    return None, ""


def g2_evidence_not_count():
    print("\nG2  termination reads EVIDENCE (fresh | moved | grew), not a count of barren rounds")
    src = (REPO / "scraper_exhaust.py").read_text(encoding="utf-8")
    tree = ast.parse(src)

    node, body = _fn_source(tree, src, "_progressed")
    if node is None:
        bad("_progressed() is gone — the termination rule has been replaced; re-read the header")
        return
    args = [a.arg for a in node.args.args]
    check(args == ["fresh", "moved", "grew"],
          f"_progressed{tuple(args)} takes all three signals",
          f"_progressed takes {args} — the rule needs fresh, moved AND grew")

    ex_node, ex_body = _fn_source(tree, src, "exhaust")
    check("_progressed(" in ex_body,
          "exhaust() decides on _progressed(), so the rule has ONE definition",
          "exhaust() does not call _progressed() — the rule has drifted out of the loop")

    # THE ORIGINAL BUG, pinned precisely: `stable` must never be incremented on the bare
    # "no new identities" test. It is legal only in the _progressed() else-branch.
    for n in ast.walk(ex_node) if ex_node else []:
        if isinstance(n, ast.If):
            cond = ast.get_source_segment(src, n.test) or ""
            blk = ast.get_source_segment(src, n) or ""
            if "stable += 1" in blk and "_progressed" not in cond and "len(seen)" in cond:
                bad(f"`stable` is incremented under a bare identity test ({cond.strip()!r}) — "
                    f"that is the barren-round rule, and it counts travel time as exhaustion")
                break
    else:
        ok("`stable` is only ever incremented where _progressed() found NO evidence at all")

    # `moved` must come FROM the scroll call's return value. It was always returned and always
    # discarded, which is how the bug survived a phase.
    m = re.search(r"moved\s*=\s*bool\(await\s+driver\.execute_script\(f?\"return \(\{?_SCROLL_JS",
                  ex_body)
    check(bool(m) or re.search(r"moved\s*=\s*bool\(await[^\n]*_SCROLL_JS", ex_body) is not None,
          "`moved` is captured from _SCROLL_JS's return value (it was always returned, never read)",
          "`moved` is not taken from the _SCROLL_JS call — the evidence is being discarded again")

    check(re.search(r"grew\s*=\s*height\s*>\s*prev_height", ex_body) is not None,
          "`grew` compares the probe's own scrollHeight against the previous round",
          "`grew` is not derived from the probe height — async content arrival is invisible")

    # A CLICK must not count as progress, or loadmore_exhausted spins to the step cap.
    check(re.search(r"moved\s*=\s*False", ex_body) is not None,
          "the click path leaves `moved` False, so a click that yields nothing ends the list",
          "the click path does not pin `moved` False — a dead load-more button would spin")

    # The knob must not have been quietly re-tuned instead of the rule being fixed.
    m = re.search(r'SCRAPER_EXHAUST_STABLE_ROUNDS",\s*"(\d+)"', src)
    check(bool(m) and m.group(1) == "2",
          "SCRAPER_EXHAUST_STABLE_ROUNDS still defaults to 2 — the fix was the rule, not the knob",
          f"STABLE_ROUNDS default is {m.group(1) if m else '?'}: raising it reads 5/5 on this "
          f"corpus and is still coupled to (batch height / step size), a property of the SITE")


# ── G3/G4 — the receipt: producer invariants, and the real reader accepting it ─
def _lift_reader():
    """Execute server.py's REAL `_scrape_exhaust_receipt` — never a re-implementation, which would
    only ever prove the re-implementation correct. server.py cannot be imported (it builds the
    whole FastAPI app), so the three pieces are lifted by AST and exec'd over a stub sidecar."""
    src = (REPO / "server.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    ns: dict = {}
    payload = {"src": None}

    def _stub_sidecar(job=None):
        return payload["src"]

    ns["_scrape_sidecar_read"] = _stub_sidecar
    for name in ("_nonneg_int", "_scrape_exhaust_receipt"):
        node, body = _fn_source(tree, src, name)
        if node is None:
            raise RuntimeError(f"server.py has no {name}")
        exec(compile(ast.parse(body), "<server.py>", "exec"), ns)     # noqa: S102
    for n in ast.walk(tree):
        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "_EXHAUST_KINDS":
            ns["_EXHAUST_KINDS"] = ast.literal_eval(n.value)
    return ns, payload


def g3_ledger_invariants():
    print("\nG3  the producer guarantees, by construction, the invariants the reader validates")
    import scraper_exhaust as EX

    EX.reset_exhaust_ledger()
    check(EX.exhaust_ledger()["pages"] == 0,
          "a fresh run ledger is empty, so a long-lived process cannot report the PREVIOUS run's "
          "truncations against this one",
          "reset_exhaust_ledger() did not clear the ledger")

    # A page with no dynamic list took zero steps and was never paginated.
    EX.record_page({"steps": 0, "items_seen": 0, "kind": "none", "capped": False})
    check(EX.exhaust_ledger()["pages"] == 0,
          "a page that took no steps is NOT counted as paginated — `pages` means what it says",
          "a zero-step page inflated `pages`, diluting the only numbers here that mean anything")

    EX.record_page({"steps": 4, "items_seen": 30, "kind": "load_more", "capped": False})
    EX.record_page({"steps": 40, "items_seen": 900, "kind": "infinite_scroll", "capped": True},
                   endpoint={"url": "https://x.test/api?page=2", "walkable": True})
    EX.record_page({"steps": 3, "items_seen": 12, "kind": "load_more", "capped": False},
                   endpoint={"url": "https://x.test/other", "walkable": False})
    led = EX.exhaust_ledger()

    check(led["pages"] == 3 and led["items"] == 942 and led["steps"] == 47,
          f"totals accumulate across pages: {led['pages']} pages, {led['items']} items, "
          f"{led['steps']} steps",
          f"totals wrong: {led}")
    check(led["capped"] == 1 and led["capped"] <= led["pages"],
          "`capped` counts only pages that stopped on a cap, and can never exceed `pages`",
          f"capped={led['capped']} against pages={led['pages']}")
    check(sum(led["kinds"].values()) <= led["pages"],
          f"the kind breakdown never overcounts the whole ({led['kinds']})",
          f"kinds {led['kinds']} sum above pages={led['pages']} — the reader drops that outright")
    check(led["walkable"] <= led["endpoints"] == 2,
          f"`walkable` ({led['walkable']}) is a subset of `endpoints` ({led['endpoints']})",
          f"walkable={led['walkable']} exceeds endpoints={led['endpoints']}")

    # An unknown kind must be DROPPED, not passed through: the reader iterates an allowlist, and a
    # breakdown it cannot account for costs the whole breakdown.
    EX.record_page({"steps": 1, "items_seen": 1, "kind": "<script>", "capped": False})
    check("<script>" not in EX.exhaust_ledger()["kinds"],
          "an unrecognised `kind` never enters the ledger",
          "an unrecognised `kind` reached the ledger — it is rendered in shared UI")

    # Never raises: a malformed receipt costs a statistic, never a page.
    before = EX.exhaust_ledger()
    for junk in (None, {}, {"steps": "many"}, {"steps": 2, "items_seen": None}):
        try:
            EX.record_page(junk)
        except Exception as e:                                         # noqa: BLE001
            bad(f"record_page({junk!r}) raised {type(e).__name__} — a receipt must never cost a page")
            break
    else:
        ok("record_page() never raises on a malformed receipt")
    check(EX.exhaust_ledger()["items"] >= before["items"],
          "a malformed receipt cannot corrupt the totals already accumulated",
          "a malformed receipt corrupted the ledger")
    EX.reset_exhaust_ledger()


def g4_producer_reader_roundtrip():
    print("\nG4  the ledger, written as the status sidecar, is ACCEPTED by server.py's real reader")
    import scraper_exhaust as EX

    try:
        ns, payload = _lift_reader()
    except Exception as e:                                             # noqa: BLE001
        bad(f"could not lift server.py's reader: {type(e).__name__}: {e}")
        return
    read = ns["_scrape_exhaust_receipt"]

    # The reader must render a run that paginated NOTHING as absent, never as a row of zeros.
    EX.reset_exhaust_ledger()
    payload["src"] = {"exhaust": EX.exhaust_ledger()}
    check(read() is None,
          "a run that exhausted nothing renders ABSENT, not as a reassuring row of zeros",
          "an empty ledger produced a receipt — a run with nothing to claim must claim nothing")

    EX.record_page({"steps": 6, "items_seen": 30, "kind": "load_more", "capped": False})
    EX.record_page({"steps": 13, "items_seen": 40, "kind": "infinite_scroll", "capped": False},
                   endpoint={"url": "https://x.test/api?offset=20", "walkable": True})
    ledger = EX.exhaust_ledger()

    # THE ROUND TRIP, through a real file, exactly as save_tracker writes it.
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "run_status.json"
        p.write_text(json.dumps({"llm": {}, "dedup": {}, "exhaust": ledger}), encoding="utf-8")
        payload["src"] = json.loads(p.read_text(encoding="utf-8"))
    got = read()

    check(got is not None,
          "the producer's shape survives a real JSON round trip and validates",
          f"the reader REJECTED the producer's own output: {ledger}")
    if got:
        check(got.get("pages") == 2 and got.get("items") == 70,
              f"the reader reads back what the producer wrote: {got.get('pages')} pages, "
              f"{got.get('items')} items",
              f"reader disagreed with the producer: {got} vs {ledger}")
        check(got.get("capped") == 0,
              "`capped` survives as a MEASURED zero, which is not the same fact as a missing one",
              f"capped came back {got.get('capped')!r}")
        check(got.get("kinds") == {"load_more": 1, "infinite_scroll": 1},
              f"the kind breakdown survives: {got.get('kinds')}",
              f"kinds came back {got.get('kinds')!r}")

    # AND THE POINT OF THE WHOLE RECEIPT: a capped run must arrive saying so.
    EX.record_page({"steps": 40, "items_seen": 2000, "kind": "infinite_scroll", "capped": True})
    payload["src"] = {"exhaust": EX.exhaust_ledger()}
    got2 = read()
    check(got2 is not None and got2.get("capped") == 1,
          "a run that truncated a list arrives at the reader SAYING it truncated "
          f"(capped={None if not got2 else got2.get('capped')} of "
          f"{None if not got2 else got2.get('pages')} pages)",
          f"a capped run did not surface as capped: {got2}")

    # A receipt that cannot say whether it truncated must not render at all.
    broken = dict(EX.exhaust_ledger())
    broken.pop("capped", None)
    payload["src"] = {"exhaust": broken}
    check(read() is None,
          "a receipt with no `capped` renders ABSENT — 'we do not know if this was truncated' is "
          "not the same fact as 'it was not'",
          "a receipt missing `capped` still rendered, silently asserting the list was complete")
    EX.reset_exhaust_ledger()


def g5_wired_into_the_run():
    print("\nG5  the producer is actually wired into the run (a ledger nobody writes is no receipt)")
    src = (REPO / "ai_web_scraper.py").read_text(encoding="utf-8")
    tree = ast.parse(src)

    node, body = _fn_source(tree, src, "_post_navigation_stack")
    check(node is not None and "record_page(" in body,
          "_post_navigation_stack() records every page's receipt into the run ledger",
          "no record_page() call in _post_navigation_stack — per-page receipts still die with "
          "the page, and `capped` reaches the log and nothing else")

    # It must sit OUTSIDE the endpoint-probe try, or a failed probe silently loses the receipt.
    if node is not None:
        for n in ast.walk(node):
            if isinstance(n, ast.Try) and "record_page(" in (ast.get_source_segment(src, n) or ""):
                bad("record_page() is inside the endpoint-discovery try — a failed probe would "
                    "also lose the pagination receipt")
                break
        else:
            ok("record_page() sits outside the endpoint-probe try, so a failed probe cannot also "
               "cost the receipt")

    # BOTH paths. A crawl that is correct except on the subset that happened to be challenged is
    # the hardest kind of bug to see — the same defect `extract_schema` already had one phase back.
    callers = {f.name for f in ast.walk(tree)
               if isinstance(f, (ast.FunctionDef, ast.AsyncFunctionDef))
               for c in ast.walk(f) if isinstance(c, ast.Call)
               and getattr(c.func, "id", getattr(c.func, "attr", None)) == "_post_navigation_stack"}
    check({"scrape", "bypass_and_extract"} <= callers,
          f"exhaustion runs on BOTH the normal and the captcha-bypass path ({sorted(callers)})",
          f"_post_navigation_stack is only called from {sorted(callers)} — the other path yields "
          f"page 1 on a dynamic list")

    st, st_body = _fn_source(tree, src, "save_tracker")
    check(st is not None and "exhaust_ledger()" in st_body and '"exhaust"' in st_body,
          'save_tracker() writes the "exhaust" key the reader has been waiting for',
          'save_tracker() does not write "exhaust" — _scrape_exhaust_receipt returns None forever')

    check("reset_exhaust_ledger()" in src,
          "the ledger is reset per run, so a long-lived process cannot carry truncations forward",
          "no reset_exhaust_ledger() call — a second run would inherit the first's counts")


def main(argv) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", help="one dynamic fixture name")
    ap.add_argument("--headed", action="store_true")
    a = ap.parse_args(argv)

    names = _dynamic_fixtures()
    if a.only:
        if a.only not in names:
            print(f"no such dynamic fixture {a.only!r}. Have: {', '.join(names)}")
            return 2
        names = [a.only]

    print("P7d — dynamic-list exhaustion, browser-backed")
    print(f"  python      {sys.executable}")
    print(f"  sys.prefix  {sys.prefix}")
    print(f"  fixtures    {FIXTURES}  ({len(names)} dynamic)")
    print("  every total below is READ FROM the fixture's own <body data-*>, never written here")

    g1_reaches_declared_totals(names, a.headed)
    g2_evidence_not_count()
    g3_ledger_invariants()
    g4_producer_reader_roundtrip()
    g5_wired_into_the_run()

    print("\n" + "=" * 78)
    tail = f", {len(_skip)} skipped" if _skip else ""
    print(f"{len(_ok)} passed, {len(_bad)} failed{tail}")
    return 1 if _bad else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
