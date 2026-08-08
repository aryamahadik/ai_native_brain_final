"""Drive the DYNAMIC fixtures in a real headless browser and check they behave as declared.

    python3 -m tools.fixtures.scraper.browser_selftest            # all dynamic fixtures
    python3 -m tools.fixtures.scraper.browser_selftest --only xhr_list
    python3 -m tools.fixtures.scraper.browser_selftest --headed   # watch it

WHY THIS EXISTS. loader.py describes the fixtures as BYTES: it parses them with the same
BeautifulSoup the scraper uses and freezes what a static reader sees. That is the whole truth for
the ten original fixtures, and it is only HALF the truth for the five dynamic ones, whose entire
reason to exist is what happens after JavaScript runs. A fixture whose click handler is subtly
broken would sail through loader.verify_expectations — its static DOM is fine — and would then
quietly grade a P7 pagination loop against a page that never paginates. **A fixture that does not
work in a browser is worse than no fixture**, because it looks like coverage.

So this is the second, independent measurement. Every number it compares against is read from the
fixture's own `<body data-*>` declaration, never written here — the same discipline as loader.py,
for the same reason (CLAUDE.md §0bw: a check that compares a thing to itself proves nothing).

WHAT IT ASSERTS, per fixture:
  · dom_at_load          the item nodes present before any interaction  == data-expect-items
  · unique_ids_total     distinct data-item-id values seen ACROSS ALL rounds == data-total-items
  · dom_at_exhaustion    item nodes present at the end       == data-dom-at-exhaustion
  · max_live_nodes       the most that ever existed at once  == data-max-live-nodes
  · productive_rounds    rounds that yielded a new id        == data-productive-rounds
  · TERMINATION          the loop ended on its own, under ROUND_CAP, and set data-exhausted
                         where the fixture declares one

max_live_nodes is the load-bearing one for the recycler: it is how "8 nodes ever, 50 items seen"
is distinguished from "50 nodes appended", and those two look identical in every other measurement.

NO NETWORK. Every page is opened over file://; no fixture references an off-disk URL; the only
cross-file request any of them makes is to a sibling file in this directory. NO PROCESS IS EVER
KILLED — the browser is closed through its own API in a finally, never with pkill (see README).

⚠️ MEASURED, and the reason xhr_list carries a fallback ladder: in headless Chromium `fetch()`
NEVER resolves a file: URL (TypeError, with or without --allow-file-access-from-files), while
XMLHttpRequest resolves one ONLY with that flag. xhr_list.html therefore tries fetch, then XHR,
then an inline mirror, and records which rung it took on <body data-source>. This test runs it
BOTH ways so both the real cross-file request and the flagless fallback are exercised.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

DIR = Path(__file__).resolve().parent
if __package__ is None:                        # allow `python3 tools/fixtures/scraper/…`
    sys.path.insert(0, str(DIR.parents[2]))

# A loop that cannot end is the failure mode this corpus is here to catch, so the driver itself is
# bounded. Any fixture that needs more rounds than this is reported as NON-TERMINATING rather than
# being allowed to run forever.
ROUND_CAP = 25
SETTLE_MS = 260          # > the 40 ms the fixtures delay their "response" by, with generous margin
VIEWPORT = {"width": 1280, "height": 860}

# Counting rule, identical to the corpus rule in README.md and loader._DOM_RULES[0].
COUNT_JS = "() => document.querySelectorAll('[data-item-id]').length"
IDS_JS = "() => Array.from(document.querySelectorAll('[data-item-id]'))" \
         ".map(e => e.getAttribute('data-item-id'))"


def _decl(soup) -> dict:
    """Every expectation, read off the fixture's own <body>. Nothing here is a constant."""
    b = soup.find("body")

    def _i(attr):
        v = (b.get(attr) or "").strip() if b else ""
        return int(v) if v.lstrip("-").isdigit() else None

    return {
        "fixture": (b.get("data-fixture") if b else "") or "",
        "shape": (b.get("data-pagination-shape") if b else "") or "",
        "interaction": (b.get("data-interaction") if b else "") or "",
        "terminates_by": (b.get("data-terminates-by") if b else "") or "",
        "dom_at_load": _i("data-expect-items"),
        "unique_ids_total": _i("data-total-items"),
        "dom_at_exhaustion": _i("data-dom-at-exhaustion"),
        "max_live_nodes": _i("data-max-live-nodes"),
        "productive_rounds": _i("data-productive-rounds"),
    }


def _observe(page, seen: set, peak: list) -> int:
    """One observation: accumulate ids, track the high-water mark of simultaneous nodes.

    ACCUMULATING is not incidental — on a recycler it is the only correct strategy, and a driver
    that merely re-counted at the end would report 8 for a 50-item list (see README)."""
    ids = page.evaluate(IDS_JS)
    seen.update(ids)
    peak[0] = max(peak[0], len(ids))
    return len(ids)


# ── the interaction loops, one per declared `data-interaction` ────────────────────────────────
def _drive_click(page, seen, peak):
    """click-more: press the control until it vanishes or a round yields nothing new."""
    productive, rounds = 0, 0
    while rounds < ROUND_CAP:
        btn = page.query_selector("[data-load-more]:not([disabled])") or \
              page.query_selector("[data-load-more]")
        if btn is None:
            return productive, rounds, "control-removed"
        before = len(seen)
        btn.click()
        page.wait_for_timeout(SETTLE_MS)
        rounds += 1
        _observe(page, seen, peak)
        if len(seen) > before:
            productive += 1
        else:
            # THE TERMINATION THAT MATTERS: the control is still there and produced nothing.
            return productive, rounds, "no-new-items"
    return productive, rounds, "ROUND_CAP"


def _drive_scroll(page, seen, peak):
    """scroll: drive the window to the foot of the document until nothing new arrives."""
    productive, rounds = 0, 0
    while rounds < ROUND_CAP:
        if page.query_selector("[data-sentinel]") is None:
            return productive, rounds, "sentinel-removed"
        before = len(seen)
        page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
        page.wait_for_timeout(SETTLE_MS)
        rounds += 1
        _observe(page, seen, peak)
        if len(seen) > before:
            productive += 1
        else:
            return productive, rounds, "no-new-items"
    return productive, rounds, "ROUND_CAP"


def _drive_scroll_recycle(page, seen, peak):
    """scroll-recycle: step the INNER scroller and accumulate at every step.

    Step size is derived from the page's own declared row height × (window − overlap), so the
    driver can never skip past a window and silently lose rows."""
    geo = page.evaluate(
        "() => { const o = document.querySelector('[data-row-height]');"
        " return { row: +o.dataset.rowHeight, win: +o.dataset.windowSize,"
        "          max: o.scrollHeight - o.clientHeight }; }")
    step = geo["row"] * max(1, geo["win"] - 2)
    productive, rounds, top = 0, 0, 0
    while rounds < ROUND_CAP:
        before = len(seen)
        top = min(geo["max"], top + step)
        page.evaluate("(t) => { document.querySelector('[data-row-height]').scrollTop = t; }", top)
        page.wait_for_timeout(90)
        rounds += 1
        _observe(page, seen, peak)
        if len(seen) > before:
            productive += 1
        if top >= geo["max"]:
            return productive, rounds, "scroll-bottom"
    return productive, rounds, "ROUND_CAP"


def _drive_fetch(page, seen, peak):
    """fetch-cursor: no user interaction at all — the page follows its own cursor to null."""
    for _ in range(ROUND_CAP):
        page.wait_for_timeout(120)
        _observe(page, seen, peak)
        if page.evaluate("() => document.body.getAttribute('data-exhausted') === 'true'"):
            return 1, 1, "cursor-null"
    return 0, ROUND_CAP, "ROUND_CAP"


_DRIVERS = {
    "click-more": _drive_click,
    "scroll": _drive_scroll,
    "scroll-recycle": _drive_scroll_recycle,
    "fetch-cursor": _drive_fetch,
}


def _served_count(browser, url: str) -> int:
    """Items in the SERVED markup — measured with JavaScript DISABLED.

    ⚠️ This must not be read after `load`, and the first version of this file got it wrong. On a
    client-rendered page (xhr_list) the script runs during parse and needs no user interaction, so
    by the time `load` fires the browser is already showing all 25 items — it reported 25 where
    the document contains 0, and the fixture looked broken when the measurement was.
    `data-expect-items` means "what a client that does not execute JavaScript receives", which is
    what the scraper's static path sees, so the honest way to measure it in a browser is to be
    that client. It is also a genuine SECOND opinion on the loader's bs4 parse: two different
    HTML implementations counting the same served bytes.
    """
    ctx = browser.new_context(viewport=VIEWPORT, java_script_enabled=False)
    try:
        p = ctx.new_page()
        p.goto(url, wait_until="load")
        return p.evaluate(COUNT_JS)      # evaluate() drives the devtools protocol, not page JS
    finally:
        ctx.close()


def run_one(pw, name: str, path: Path, decl: dict, headed: bool, args_extra: list) -> dict:
    url = "file://" + str(path.resolve())
    browser = pw.chromium.launch(headless=not headed, args=args_extra)
    try:
        at_load = _served_count(browser, url)

        page = browser.new_page(viewport=VIEWPORT)
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, wait_until="load")
        page.wait_for_timeout(SETTLE_MS)

        seen: set = set()
        peak = [0]
        after_scripts = _observe(page, seen, peak)

        driver = _DRIVERS.get(decl["interaction"])
        if driver is None:
            return {"name": name, "fatal": f"no driver for interaction "
                                           f"{decl['interaction']!r}"}
        productive, rounds, stopped_by = driver(page, seen, peak)

        at_end = page.evaluate(COUNT_JS)
        end_ids = set(page.evaluate(IDS_JS))
        exhausted = page.evaluate(
            "() => document.body.getAttribute('data-exhausted') === 'true'")
        source = page.evaluate("() => document.body.getAttribute('data-source')")
        return {
            "name": name, "fatal": None, "errors": errors,
            "dom_at_load": at_load,
            # Reported, never asserted: how much the page had rendered before ANY interaction.
            # Equal to dom_at_load on a server-rendered list, and 25 on the client-rendered one,
            # which is exactly the difference worth seeing.
            "dom_after_scripts": after_scripts,
            "unique_ids_total": len(seen),
            "dom_at_exhaustion": at_end, "max_live_nodes": peak[0],
            "productive_rounds": productive, "rounds": rounds,
            "stopped_by": stopped_by, "exhausted": exhausted, "source": source,
            # The read-once trap, measured rather than argued: what a harvester would have got if
            # it had only looked at the end instead of accumulating.
            "read_once_at_end": len(end_ids),
        }
    finally:
        browser.close()          # through the API. NEVER pkill — see README.md.


def check(res: dict, decl: dict) -> tuple[list[str], list[str]]:
    ok, bad = [], []

    def cmp(field, label):
        want, got = decl.get(field), res.get(field)
        if want is None:
            ok.append(f"{label}: {got} (not declared — reported only)")
        elif want == got:
            ok.append(f"{label}: {got} == declared {want}")
        else:
            bad.append(f"{label}: declared {want}, browser measured {got}")

    cmp("dom_at_load", "items in the served DOM (JS disabled)")
    if res["dom_after_scripts"] != res["dom_at_load"]:
        ok.append(f"…and {res['dom_after_scripts']} once its own scripts had run, with no "
                  f"interaction at all")
    cmp("unique_ids_total", "distinct ids across all rounds")
    cmp("dom_at_exhaustion", "item nodes at the end")
    cmp("max_live_nodes", "peak simultaneous nodes")
    cmp("productive_rounds", "rounds that yielded new items")

    if res["stopped_by"] == "ROUND_CAP":
        bad.append(f"DID NOT TERMINATE: still going after {ROUND_CAP} rounds")
    else:
        ok.append(f"terminated by '{res['stopped_by']}' after {res['rounds']} round(s), "
                  f"cap {ROUND_CAP}")
    if decl["terminates_by"] and res["stopped_by"] not in (decl["terminates_by"], "no-new-items"):
        bad.append(f"declares it terminates by '{decl['terminates_by']}', driver stopped on "
                   f"'{res['stopped_by']}'")

    if res["errors"]:
        bad.append(f"uncaught page error(s): {res['errors'][:2]}")
    return ok, bad


def main(argv) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", help="one fixture name")
    ap.add_argument("--headed", action="store_true")
    a = ap.parse_args(argv)

    from tools.fixtures.scraper import loader as L

    names = [n for n, r in L._DECLARED.items() if r.get("dynamic")]
    if a.only:
        if a.only not in names:
            print(f"  no such dynamic fixture {a.only!r}. Have: {', '.join(names)}")
            return 2
        names = [a.only]

    try:
        from patchright.sync_api import sync_playwright
        driver_pkg = "patchright"
    except Exception:                                                     # noqa: BLE001
        try:
            from playwright.sync_api import sync_playwright              # noqa: F401
            driver_pkg = "playwright"
        except Exception as e:                                            # noqa: BLE001
            print(f"  SKIP: no browser driver available ({type(e).__name__}: {e})")
            return 3

    print("dynamic fixture browser self-test")
    print(f"  python      {sys.executable}")
    print(f"  sys.prefix  {sys.prefix}")
    print(f"  driver      {driver_pkg}   headless={not a.headed}   viewport={VIEWPORT['width']}x"
          f"{VIEWPORT['height']}   round cap {ROUND_CAP}")
    print(f"  dir         {DIR}")
    print("  every expectation below is READ FROM the fixture's own <body data-*>, never written "
          "into this file")
    print()

    n_ok = n_bad = 0
    with sync_playwright() as pw:
        for name in names:
            path = L.path_for(name)
            if not path.is_file():
                print(f"✗ {name}: MISSING ({path})")
                n_bad += 1
                continue
            decl = _decl(L.load_soup(name))
            if decl["fixture"] != name:
                print(f"✗ {name}: file declares data-fixture={decl['fixture']!r}")
                n_bad += 1
                continue

            res = run_one(pw, name, path, decl, a.headed, [])
            print(f"── {name}  [{decl['shape']}]  interaction={decl['interaction']}")
            if res.get("fatal"):
                print(f"   ✗ {res['fatal']}")
                n_bad += 1
                continue
            ok, bad = check(res, decl)
            for line in ok:
                print(f"   ✓ {line}")
            for line in bad:
                print(f"   ✗ {line}")
            n_ok += len(ok)
            n_bad += len(bad)

            # The trap this corpus exists to expose, stated as a measurement rather than a claim.
            if res["read_once_at_end"] < res["unique_ids_total"]:
                lost = res["unique_ids_total"] - res["read_once_at_end"]
                print(f"   ! read-once-at-the-end would capture {res['read_once_at_end']} of "
                      f"{res['unique_ids_total']} — {lost} items lost silently")

            # xhr_list only: prove the real cross-file request path, not just the mirror.
            if decl["interaction"] == "fetch-cursor":
                print(f"   · page-2 arrived via '{res['source']}' with no browser flags")
                res2 = run_one(pw, name, path, decl, a.headed,
                               ["--allow-file-access-from-files"])
                ok2, bad2 = check(res2, decl)
                n_ok += len(ok2)
                n_bad += len(bad2)
                for line in bad2:
                    print(f"   ✗ (with --allow-file-access-from-files) {line}")
                print(f"   · page-2 arrived via '{res2['source']}' with "
                      f"--allow-file-access-from-files, reaching the same "
                      f"{res2['unique_ids_total']} items")
                if res2["source"] == "mirror":
                    print("   ! the real cross-file request did not happen in EITHER mode — the "
                          "endpoint path is untested here")
            print()

    print("=" * 78)
    print(f"browser self-test: {n_ok} passed, {n_bad} failed  "
          f"({len(names)} dynamic fixture(s))")
    return 1 if n_bad else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
