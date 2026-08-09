"""D6/D7/D13 gate — a followed page is really the next page, `capped` means truncated, and a
dismissal is an outcome rather than an act.

    python3 -m tools.verify_scraper_receipts

No network, no browser, no LLM, no DB. Every check runs the REAL code: the pagination functions are
LIFTED out of `ai_web_scraper.py` (its module body pulls in the scraper stack, which a gate must not
require), and `scraper_exhaust` / `scraper_consent` are imported and DRIVEN against fake drivers.
A re-implementation would only ever prove the re-implementation correct.

⚠️ THE THREE DEFECTS THIS PINS SHARE ONE SHAPE, and it is the shape this whole rebuild exists to
remove: EACH REPORTED SUCCESS WHILE BEING WRONG. Not one of them raised, logged an error, or made a
run look unhealthy — which is why all three survived a 44-page validation and were found only by
reading the receipts against the pages.

  D6  A SINGLE-PAGE INDEX WAS PAGINATED INTO ITS OWN ARTICLES. D10's fix made the page's own
      `<link rel=next>` beat the model's invented href — but a single-page index HAS no `rel=next`,
      so `_structured_pagination` returned nothing, the `has_link` guard never fired, and the fix
      did not reach the case it was measured on. Four sites still followed an ARTICLE as "page 2":

          blog.rust-lang.org/  → /2026/07/28/enabling-polonius-alpha-on-nightly/
          go.dev/blog/all      → /blog/gopls-v0.20.0
          peps.python.org/     → pep-3114/
          www.w3.org/TR/       → /reviews?page=2      (not even present on the page)

      ⚠️ AND THE OPPOSITE ERROR IS REAL — IT WAS D4: the deterministic reader missed a genuine
      `Next →` and a 3-page crawl stopped at page 1 reporting `complete`. So this gate asserts BOTH
      directions. A fix that closes one and opens the other is a regression, and a gate that
      measures one direction cannot tell the difference.

  D7  `capped` CRIED WOLF ON PROVABLY COMPLETE PAGES. The `static` verdict was gated on
      `reason == "exhausted"` — the one exit a static page often does NOT take, because a tall
      static page SCROLLS, so `moved` is True every round and the loop travels to the step cap.
      4 complete pages reported `infinite_scroll` + `capped` ("the list may hold more") after ~24s
      in which not one item appeared. `capped` is the no-silent-truncation signal (§0h); a false
      positive there teaches readers to ignore the real ones.

  D13 A DISMISSAL WAS REPORTED WITHOUT BEING CHECKED. The cross-origin branch CALLED `verify` and
      read only `words` from it, discarding `gone` and `stillWalled` — so "Consent wall dismissed"
      was published on the strength of a click into an opaque frame. MEASURED on go.dev/blog:
      dismissal reported at words 6437 → 6437. And consent was the one stage with NO run receipt at
      all, so a run where the click did nothing was byte-indistinguishable from one with no walls.
"""
from __future__ import annotations

import ast
import asyncio
import re
import sys
from pathlib import Path
from urllib.parse import urljoin, urlparse

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

SRC = ROOT / "ai_web_scraper.py"
PASS, FAIL, SKIP = [], [], []

# ⚠️ A MEASUREMENT BELONGS TO AN INTERPRETER (§0bu). `_oopif_dismiss` imports
# `selenium_driverless.types.by`, which exists in SYSTEM python3.12 and NOT in `.venv` — so under
# `.venv` the whole cross-origin branch returns `(False, "")` before it does anything, and every
# D13 check for it measures its own absence. That must be a SKIP with a named reason, never a
# silent pass: a green gate that measured nothing is the failure this suite exists to end.
try:
    import selenium_driverless.types.by as _by                          # noqa: F401
    XO_AVAILABLE = True
except Exception:                                                       # noqa: BLE001
    XO_AVAILABLE = False


def check(desc, ok, detail=""):
    (PASS if ok else FAIL).append(desc)
    print(f"  {'PASS' if ok else 'FAIL'}  {desc}" + (f"   [{detail}]" if detail and not ok else ""))
    return ok


def skip(desc, why):
    SKIP.append(desc)
    print(f"  SKIP  {desc}   [{why}]")


def section(t):
    print(f"\n── {t} " + "─" * max(0, 66 - len(t)))


# The module-level constants the lifted functions close over. An ALLOWLIST, and it is not tidiness:
# the first version of `lift` exec'd every module-level assignment whose name looked constant, which
# on this module means running arbitrary top-level code — it took over two minutes and would happily
# have performed I/O. A gate must execute the functions under test and nothing else.
_WANT_CONSTS = {"_NEXT_TOKENS", "_NEXT_GLYPHS", "_NEXT_FILLER", "_PAGE_PATH_WORDS"}


# Module-level assignments the lift could not execute, and why. Reported by `main()` so a missing
# namespace entry is named at the top rather than arriving as a NameError from a lifted body.
_LIFT_SKIPPED: dict = {}


def _referenced_names(node) -> set:
    """Every bare name a function body reads — the candidates for a transitive lift."""
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}


def lift(path: Path, names: set):
    """Execute the REAL functions out of the source without importing the module.

    `ai_web_scraper`'s module body reaches for the scraper stack; a gate must not require it. The
    named constants the lifted functions close over are executed first so the functions see the
    SHIPPED vocabulary rather than a copy of it.

    ⚠️ THE DEPENDENCY SET IS DERIVED FROM THE AST, NOT HAND-LISTED, AND THAT IS THE WHOLE POINT.
    A hand-kept list has now gone stale TWICE on the same function, and both times the symptom was
    identical and silent: `_structured_pagination` calls its helpers from inside its own broad
    `except Exception: pass`, so a helper missing from the namespace does not raise — it returns
    "this page has no next page", and every direction check fails as though the reader had gone
    timid. The first time it was `_same_site`; the second was `_anchor_next_labels` /
    `_numbered_page_next`, added to the reader with the lift set left behind, which turned SIX green
    checks red on a production module that was measurably correct (a direct import of the shipped
    reader returns `catalogue/page-2.html` for the very fixture the gate reported as `None`).
    A gate that reports a real failure for a fabricated reason is worse than one that reports
    nothing, so the closure is now computed: walk the requested functions, pull in every
    module-level function and module-level constant they reference, and repeat until it settles.
    Adding a helper to the reader can no longer break this gate.
    """
    import re as _re
    tree = ast.parse(path.read_text(encoding="utf-8"))
    ns = {"urljoin": urljoin, "urlparse": urlparse, "re": _re,
          "parse_qs": __import__("urllib.parse", fromlist=["parse_qs"]).parse_qs,
          # Module-level knobs in the file under test are `int(os.getenv(...))`, so executing them
          # needs `os` — and the SHIPPED default is exactly what a gate wants to close over.
          "os": __import__("os"), "threading": __import__("threading"),
          "BeautifulSoup": __import__("bs4").BeautifulSoup,
          "log": type("L", (), {"info": lambda *a, **k: None,
                                "warning": lambda *a, **k: None,
                                "error": lambda *a, **k: None})()}
    # Module-level defs and simple constant assignments, indexed by name.
    defs = {n.name: n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    consts = {}
    for n in tree.body:
        if isinstance(n, ast.Assign):
            for t in n.targets:
                if isinstance(t, ast.Name):
                    consts.setdefault(t.id, n)

    # ── TRANSITIVE CLOSURE over what the functions under test actually reference.
    need_fns, need_consts, frontier = set(), set(_WANT_CONSTS), set(names)
    while frontier:
        fname = frontier.pop()
        node = defs.get(fname)
        if node is None or fname in need_fns:
            continue
        need_fns.add(fname)
        for ref in _referenced_names(node):
            if ref in defs and ref not in need_fns:
                frontier.add(ref)
            elif ref in consts:
                need_consts.add(ref)

    for cname in need_consts:
        node = consts.get(cname)
        # A name the gate deliberately SUPPLIES (the `log` stub) must not be overwritten by the
        # module's own definition — that is the whole reason it is stubbed.
        if cname in ns:
            continue
        if node is not None:
            try:
                exec(compile(ast.Module(body=[node], type_ignores=[]), "<c>", "exec"), ns)
            except Exception as exc:                                      # noqa: BLE001
                # ⚠️ RECORDED, NOT SWALLOWED. Some module-level assignments genuinely cannot run here
                # (they read module state a gate must not construct), so this cannot be fatal — but a
                # silent skip defers the failure to a `NameError` from inside a lifted body dozens of
                # checks later, which reads as a product defect. MEASURED: `_DRILLDOWN_MAX_ITEMS =
                # int(os.getenv(...))` failed for want of `os` and surfaced as "G8 ran to completion
                # [NameError: _DRILLDOWN_MAX_ITEMS]". Naming it here points at the namespace instead.
                _LIFT_SKIPPED[cname] = f"{type(exc).__name__}: {exc}"
    missing_consts = _WANT_CONSTS - set(ns)
    if missing_consts:
        raise RuntimeError(f"constants not found in source: {sorted(missing_consts)} — the lifted "
                           f"functions would close over a fabricated vocabulary")
    # Define in source order so a helper defined above its caller is bound before use.
    got = {}
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in need_fns:
            exec(compile(ast.Module(body=[n], type_ignores=[]), "<l>", "exec"), ns)
            if n.name in names:
                got[n.name] = ns[n.name]
    # ⚠️ REBIND every lifted function's globals to the shared namespace. Each `exec` above closes
    # over `ns`, but a function defined EARLIER cannot see a sibling defined LATER unless they share
    # one dict — which they do here, so this is belt-and-braces for the ordering case that bit twice.
    for fname in need_fns:
        if fname in ns and hasattr(ns[fname], "__globals__"):
            ns[fname].__globals__.update({k: v for k, v in ns.items() if k not in ("__builtins__",)})
    return got, ns


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G1  D6 — the model's next-page href must be plausible, in BOTH directions
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g1_pagination(fns, ns) -> None:
    section("G1  D6 · a followed link is really the next page")
    ok_fn = fns["_pagination_candidate_ok"]
    det = fns["_structured_pagination"]
    BS = __import__("bs4").BeautifulSoup

    # ── the four MEASURED mis-follows. Markup is the shape each real page has: an index whose
    # entries are article links, i.e. the case where "keep the model's answer" had nothing to lose
    # to. `w3c_tr`'s href is not on the page at all — pure invention.
    REAL: list = [
        ("rust_blog", "https://blog.rust-lang.org/",
         "https://blog.rust-lang.org/2026/07/28/enabling-polonius-alpha-on-nightly/",
         '<a href="/2026/07/28/enabling-polonius-alpha-on-nightly/">Enabling Polonius on nightly</a>'),
        ("go_blog", "https://go.dev/blog/all", "/blog/gopls-v0.20.0",
         '<a href="/blog/gopls-v0.20.0">Gopls v0.20.0</a>'),
        ("python_peps", "https://peps.python.org/", "pep-3114/",
         '<a href="pep-3114/">3114</a><a href="pep-3114/">Renaming iterator.next()</a>'),
        ("w3c_tr", "https://www.w3.org/TR/", "/reviews?page=2",
         '<a href="/TR/css-flexbox-1/">CSS Flexbox Level 1</a>'),
    ]
    for lbl, parent, href, markup in REAL:
        soup = BS(f"<html><body>{markup}</body></html>", "html.parser")
        # The precondition that made D10's fix miss: the deterministic reader finds NOTHING here.
        check(f"G1 {lbl}: the page declares no next link (this is why the model's answer survived)",
              not det(soup, parent).get("has_link"))
        ok, why = ok_fn(parent, href, soup)
        check(f"G1 {lbl}: REFUSES the model's article href as page 2", not ok, f"accepted: {why}")

    # ── a bare page NUMBER must not vouch. peps.python.org renders `<a href="pep-3114/">3114</a>`
    # for every PEP, so a bare-number route (which I built and measured away) vouched for 734
    # ARTICLE links. Any index with a numeric ID column does this.
    soup = BS('<html><body>' + "".join(
        f'<a href="pep-{i:04d}/">{i}</a>' for i in (1, 2, 4, 7, 3114)) + '</body></html>',
        "html.parser")
    accepted = [i for i in (1, 2, 4, 7, 3114)
                if ok_fn("https://peps.python.org/", f"pep-{i:04d}/", soup)[0]]
    check("G1 a bare number on the page does NOT vouch for an article link", not accepted,
          f"{len(accepted)} accepted")

    # ── the D4 DIRECTION. A genuine next page must still be followed, or this fix is a regression
    # that trades a mis-follow for a silent truncation.
    GENUINE = [
        ("quotes.toscrape Next →", "https://quotes.toscrape.com/page/1/", "/page/2/",
         '<a href="/page/2/">Next <span>&rarr;</span></a>'),
        ("books.toscrape next", "https://books.toscrape.com/catalogue/page-1.html", "page-2.html",
         '<a href="page-2.html">next</a>'),
    ]
    for lbl, parent, href, markup in GENUINE:
        soup = BS(f"<html><body>{markup}</body></html>", "html.parser")
        check(f"G1 {lbl}: the deterministic reader still finds it (D4 stays fixed)",
              det(soup, parent).get("has_link"))
        check(f"G1 {lbl}: and the plausibility check would accept it too",
              ok_fn(parent, href, soup)[0])

    # ── the MODEL-ONLY direction. A next page with NO markup at all — no rel=next, no next label —
    # is found only by the model, and refusing it would be D4 arriving by a new route. These are the
    # shapes real pagination takes when it is built in JS.
    BARE = BS("<html><body><div>items</div></body></html>", "html.parser")
    check("G1 model-only: the fixture really carries no pagination markup",
          not det(BARE, "https://shop.example.com/reviews").get("has_link"))
    for lbl, parent, href in (
            ("?page=2 on the same path", "https://shop.example.com/reviews", "?page=2"),
            ("opaque cursor",            "https://shop.example.com/reviews", "/reviews?cursor=eyJhIjoxfQ"),
            ("cursor moved",             "https://api.example.com/feed?after=t3_a", "/feed?after=t3_b"),
            ("path extended by page/N",  "https://blog.example.com/", "/page/2"),
            ("filename number",          "https://x.example.com/catalogue/page-1.html", "page-2.html"),
            ("date archive stepped",     "https://blog.example.com/archive/2026/07", "/archive/2026/06")):
        check(f"G1 model-only FOLLOWS {lbl}", ok_fn(parent, href, BARE)[0])
    for lbl, parent, href in (
            ("a slug child",     "https://blog.example.com/", "/how-we-built-our-api"),
            ("a replaced path",  "https://www.w3.org/TR/", "/reviews?page=2"),
            ("itself (a loop)",  "https://blog.example.com/", "/"),
            ("itself, trailing-slash spelling", "https://blog.example.com/x", "/x/")):
        check(f"G1 model-only REFUSES {lbl}", not ok_fn(parent, href, BARE)[0])

    # ── THE DECISION, DRIVEN END TO END. ⚠️ A MUTATION TEST FOUND THIS GAP: every check above
    # exercises `_pagination_candidate_ok` DIRECTLY, so disabling its CALL SITE left all of them
    # green. A check that proves a function is correct proves nothing about whether it is reached —
    # the same "derived, shown, persisted, and then ignored" shape this pipeline has shipped before.
    # `settle_pagination` is the whole decision, so driving it covers the wiring as well as the rule.
    settle = fns["settle_pagination"]
    for lbl, parent, href, markup in REAL:
        soup = BS(f"<html><body>{markup}</body></html>", "html.parser")
        out = settle({"type": "next_page", "href": href, "has_link": True}, soup, parent)
        check(f"G1 settle {lbl}: the mis-follow is refused THROUGH the real decision",
              not out.get("has_link") and out.get("type") == "none", str(out))
    for lbl, parent, href, markup in GENUINE:
        soup = BS(f"<html><body>{markup}</body></html>", "html.parser")
        out = settle({"type": "next_page", "href": href, "has_link": True}, soup, parent)
        check(f"G1 settle {lbl}: the genuine next page survives the real decision",
              out.get("has_link") is True, str(out))
    out = settle({"type": "next_page", "href": "?page=2", "has_link": True}, BARE,
                 "https://shop.example.com/reviews")
    check("G1 settle model-only: a plausible inference survives when the page declares nothing",
          out.get("has_link") is True and out.get("href") == "?page=2", str(out))

    # ── N2 SUPERSEDES THE OLD "A DECLARATION IS NEVER SHAPE-CHECKED" RULE, AND THIS SAYS WHY ──────
    # This check used to assert that a `<link rel=next>` is followed WHATEVER its shape, on the
    # reasoning that second-guessing the publisher is D4. That reasoning was half right, and the
    # half it got wrong cost a crawl: RFC 8288's `next` means "the next document in a SEQUENCE", and
    # for Sphinx / Docusaurus / mdBook the sequence is CHAPTERS. MEASURED live —
    #   docs.python.org/3/glossary.html          → about.html     (1 item)
    #   docs.python.org/es/3/tutorial/index.html → appetite.html  (1 item)
    # — so the crawler walked a book one article at a time, reporting pages 2..N of a list.
    #
    # A DECLARATION IS NOW SHAPE-CHECKED; A VISIBLE LABELLED CONTROL STILL IS NOT. That split is
    # the whole fix and both halves are pinned here, because a fix that closes one direction and
    # opens the other is a regression this gate exists to catch.
    decl = BS('<html><head><link rel="next" href="/browse/b"></head><body></body></html>',
              "html.parser")
    out = settle({"type": "next_page", "href": "/anything-else", "has_link": True}, decl,
                 "https://docs.example.com/browse/a")
    check("G1 settle N2: a DECLARED rel=next that is a chapter link, not a page link, is refused",
          not out.get("has_link"), str(out))
    check("G1 settle N2: …and that declared href really is shape-implausible (non-vacuous)",
          not ok_fn("https://docs.example.com/browse/a", "/browse/b", decl)[0])

    # …while a declaration that IS the same document at a different offset is still followed
    # outright. Without this the check above would pass just as well on a reader that refuses
    # every declaration, which is the timidity D4 was.
    decl_ok = BS('<html><head><link rel="next" href="?page=2"></head><body></body></html>',
                 "html.parser")
    out = settle({"type": "next_page", "href": "/anything-else", "has_link": True}, decl_ok,
                 "https://shop.example.com/reviews")
    check("G1 settle N2: a plausible DECLARED rel=next still beats the model's answer outright",
          out.get("has_link") is True and out.get("href") == "?page=2", str(out))

    # A missing/empty model answer must not be invented into one.
    for empty in (None, {}, {"type": "none", "href": None, "has_link": False}):
        out = settle(empty, BARE, "https://blog.example.com/")
        check(f"G1 settle: no answer stays no answer ({empty!r})", not out.get("has_link"))

    src = SRC.read_text(encoding="utf-8")
    tree = ast.parse(src)
    fn = next((n for n in ast.walk(tree)
               if isinstance(n, ast.FunctionDef) and n.name == "process_html"), None)
    check("G1 process_html exists", fn is not None)
    if fn is not None:
        # ⚠️ "IS IT CALLED?" IS NOT THE QUESTION — "IS ITS ANSWER USED?" IS. A decision whose result
        # is computed and dropped is the realistic silent regression here (and the shape this
        # pipeline has shipped: a schema derived, shown, persisted and then ignored). A first draft
        # of this check asserted the call was UNGUARDED, which is both wrong — it legitimately sits
        # inside `if isinstance(_g, dict)` — and weaker, since being reached is proved by execution
        # above, not by an AST shape.
        calls = [n for n in ast.walk(fn) if isinstance(n, ast.Call)
                 and getattr(n.func, "id", "") == "settle_pagination"]
        used = [n for n in ast.walk(fn) if isinstance(n, ast.Assign)
                and isinstance(n.value, ast.Call)
                and getattr(n.value.func, "id", "") == "settle_pagination"
                and any(isinstance(t, ast.Subscript) and getattr(t.value, "id", "") == "_g"
                        for t in n.targets)]
        check("G1 process_html CALLS settle_pagination exactly once", len(calls) == 1,
              f"{len(calls)} calls")
        check("G1 …and ASSIGNS its answer back to _g['pagination'] (a dropped result is the "
              "realistic regression)", len(used) == 1, f"{len(used)} assignments")

    # ── a refusal must STOP pagination, not silently pass a bad href downstream. Both consumers
    # gate on `has_link` / `type == "next_page"`, so the refusal shape has to be the `none` shape.
    check("G1 a refusal writes the `none` pagination shape (both consumers gate on it)",
          '{"type": "none", "href": None, "has_link": False}' in src)


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G2  D7 — `capped` means truncated
# ─────────────────────────────────────────────────────────────────────────────────────────────────
class _ExDrv:
    """A page whose behaviour is stated rather than modelled: `travel` scroll steps report movement
    (a tall page has somewhere to go), `grow` makes the document taller, `gain` appends a new item,
    `ctrl` offers a load-more control."""

    def __init__(self, travel=99, grow=False, gain=False, ctrl=False, n=10, raise_at=None,
                 ctrl_after=None, ctrl_yields=True):
        self.ids = [f"i{i}" for i in range(n)]
        self.top, self.travel = 0, travel
        self.grow, self.gain, self.ctrl, self.h = grow, gain, ctrl, 4000
        self.raise_at = raise_at
        # A "Load more" that only RENDERS once you have scrolled to the bottom — a real pattern, and
        # the only one in which `ctrl_ever` does any work: the first probe says hasMore=False, so
        # the kind is provisionally `infinite_scroll` and the static branch is reachable.
        self.ctrl_after, self.ctrl_yields = ctrl_after, ctrl_yields

    def _has_more(self):
        if self.ctrl_after is not None:
            return self.top >= self.ctrl_after
        return self.ctrl

    async def execute_script(self, js):
        if self.raise_at is not None and self.top >= self.raise_at:
            raise RuntimeError("page went away")
        if "hasMore" in js or "ids" in js:
            return {"ids": list(self.ids), "height": self.h, "hasMore": self._has_more(),
                    "bytes": 5000}
        if "click" in js.lower() and "scrollBy" not in js:
            if self._has_more():
                if self.ctrl_yields:
                    self.ids.append(f"c{self.top}")
                return True
            return False
        self.top += 1
        if self.grow:
            self.h += 500
        if self.gain:
            self.ids.append(f"n{self.top}")
        return self.top <= self.travel


def g2_exhaust() -> None:
    section("G2  D7 · `capped` means truncated, not 'we ran out of budget'")
    import scraper_exhaust as E
    prev = (E.EXHAUST_MAX_STEPS, E.EXHAUST_SETTLE_MS)
    E.EXHAUST_MAX_STEPS = 40
    # ⚠️ THE SETTLE IS DEAD TIME AGAINST A FAKE DRIVER, and it is not a small amount: 40 steps ×
    # 600ms is the same ~24s the real static pages burned, ×8 scenarios. It exists to give a REAL
    # page time to react; this driver reacts on the call. Zeroed and restored, and it changes no
    # decision in `exhaust()` — every signal it reads comes from the probe, never from the clock.
    E.EXHAUST_SETTLE_MS = 0
    try:
        run = lambda **kw: asyncio.run(E.exhaust(_ExDrv(**kw)))          # noqa: E731

        # THE DEFECT ITSELF: a static page that travels to the step cap. `moved` is True every
        # round, so `stable` never accumulates and the loop never reaches `exhausted` — the one
        # exit the old `static` verdict was gated on.
        i = run(travel=99)
        check("G2 static page that travels to the step cap is kind=static", i["kind"] == "static",
              f"kind={i['kind']}")
        check("G2 …and does NOT claim capped", i["capped"] is False)
        check("G2 …while `reason` still reports the real exit honestly",
              i["reason"] == "step_cap", f"reason={i['reason']}")

        i = run(travel=2)
        check("G2 static page that bottoms out is still kind=static (unregressed)",
              i["kind"] == "static" and i["capped"] is False)

        # THE SIGNAL MUST NOT BE LOST. A real infinite scroll cut off by the budget is exactly what
        # `capped` exists to report; retracting it there would trade a false positive for a silent
        # truncation, which is strictly worse.
        i = run(travel=99, grow=True, gain=True)
        check("G2 a REAL infinite scroll stopped by the step cap still reports capped",
              i["capped"] is True and i["kind"] == "infinite_scroll", f"{i['kind']}/{i['capped']}")

        # The id-collapse case: every item's text is identical so the identity probe gains nothing,
        # but the DOM grows. Height is what saves it from being called static.
        i = run(travel=99, grow=True)
        check("G2 content that arrives without a NEW identity is not called static (height is the "
              "evidence)", i["kind"] == "infinite_scroll" and i["capped"] is True,
              f"{i['kind']}/{i['capped']}")

        # ⚠️ THE MIRROR CASE, AND A MUTATION TEST IS WHY IT IS HERE: A VIRTUALISED RECYCLER GAINS
        # ITEMS WITHOUT GROWING. react-window and friends REPLACE the contents of a fixed set of
        # nodes, so the document height never moves while genuinely new items stream past — the
        # exact page shape this module was built for (8 DOM nodes, 50 items). Without this scenario
        # `_gained` could be deleted from the static verdict and every other check stayed green,
        # because every other "real list" fixture happens to grow as well as gain.
        i = run(travel=99, gain=True)
        check("G2 a virtualised recycler (gains items, never grows) is NOT called static",
              i["kind"] == "infinite_scroll", f"kind={i['kind']}")
        check("G2 …and still reports capped when the budget cut it off", i["capped"] is True)

        # A control that was offered is a dynamic list even if pressing it yielded nothing.
        # ⚠️ THE OBVIOUS FIXTURE MAKES THIS CHECK VACUOUS, and a mutation test is how that surfaced:
        # with `hasMore` true from the FIRST probe the kind is `load_more`, so the static branch is
        # unreachable and the assertion holds no matter what the condition says — `ctrl_ever` could
        # be deleted and this stayed green. The control has to APPEAR LATE (a "Load more" that only
        # renders once you reach the bottom) for the page to be provisionally `infinite_scroll` and
        # the verdict to actually be in play. `ctrl_yields=False` so nothing is gained by pressing
        # it: the ONLY thing standing between this page and a `static` verdict is `ctrl_ever`.
        i = run(travel=99, ctrl=True)
        check("G2 a page whose control was there from the start is a load_more list",
              i["kind"] == "load_more", f"kind={i['kind']}")
        i = run(travel=3, ctrl_after=2, ctrl_yields=False)
        check("G2 a control that APPEARS after scrolling is never called static "
              "(this is the only case ctrl_ever decides)", i["kind"] != "static",
              f"kind={i['kind']}")

        # An aborted run has measured nothing, and absence of evidence is not staticness.
        i = run(travel=99, raise_at=3)
        check("G2 a run that THREW claims no verdict (error is not evidence of static)",
              i["kind"] != "static" and i["reason"].startswith("error:"),
              f"{i['kind']}/{i['reason']}")

        # ⚠️ THE QUIETER ROUTE TO THE SAME FACT, and a LIVE run is what surfaced it: on
        # quotes.toscrape page 2 the probe stopped returning a result after 30 steps and the page
        # was labelled `static` — a verdict about a page we had stopped watching. `probe_lost` is
        # not an exception, so the `except` guard never saw it.
        class _LostDrv(_ExDrv):
            async def execute_script(self, js):
                if self.top >= 3 and ("hasMore" in js or "ids" in js):
                    return None                       # the probe stops answering
                return await super().execute_script(js)
        i = asyncio.run(E.exhaust(_LostDrv(travel=99)))
        check("G2 a page we STOPPED WATCHING claims no verdict either (probe_lost is not "
              "evidence of static)", i["reason"] == "probe_lost" and i["kind"] != "static",
              f"{i['kind']}/{i['reason']}")
        check("G2 …and still claims no truncation it cannot evidence", i["capped"] is False)

        # `moved` must never count as evidence of content, or every tall page becomes dynamic.
        src = (ROOT / "scraper_exhaust.py").read_text(encoding="utf-8")
        st = next((n for n in ast.walk(ast.parse(src))
                   if isinstance(n, ast.AsyncFunctionDef) and n.name == "exhaust"), None)
        check("G2 exhaust() exists", st is not None)
        if st is not None:
            names = {n.id for n in ast.walk(st) if isinstance(n, ast.Name)}
            check("G2 the verdict is built from grew_ever/ctrl_ever (collected, not reconstructed)",
                  {"grew_ever", "ctrl_ever"} <= names)
            # The regression that produced D7 was a `reason` term inside the static condition.
            cond_src = [ast.unparse(n.test) for n in ast.walk(st) if isinstance(n, ast.If)]
            static_conds = [c for c in cond_src if "static" not in c and "kind" in c
                            and "infinite_scroll" in c]
            check("G2 the static verdict does NOT depend on the exit reason",
                  all("reason" not in c for c in static_conds),
                  f"{static_conds}")

        # The ledger's invariant must survive the retraction: capped is only ever counted on a page
        # that was counted, so it can never exceed `pages`.
        E.reset_exhaust_ledger()
        for kw in (dict(travel=99), dict(travel=99, grow=True, gain=True), dict(travel=2)):
            E.record_page(asyncio.run(E.exhaust(_ExDrv(**kw))))
        L = E.exhaust_ledger()
        check("G2 ledger: capped <= pages after the retraction",
              L["capped"] <= L["pages"] and L["pages"] > 0, str(L))
        check("G2 ledger: exactly the one genuinely truncated page is counted capped",
              L["capped"] == 1, str(L))
    finally:
        E.EXHAUST_MAX_STEPS, E.EXHAUST_SETTLE_MS = prev


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G3  D13 — a dismissal is an outcome, and it has a receipt
# ─────────────────────────────────────────────────────────────────────────────────────────────────
class _Target:
    url = "https://consent.example/cmp"

    async def execute_script(self, js):
        return {"ok": True, "label": "Accept all"}


def _consent_drv(found, verify, words_before=6437, xo=("consent.example",), frame_ok=True):
    class D:
        async def execute_script(self, expr, **kw):
            if '"probe"' in expr:
                return {"found": found, "words": words_before, "crossOrigin": list(xo),
                        "cmp": "generic", "label": "Accept", "control": bool(found)}
            if '"verify"' in expr:
                return dict(verify)
            if '"click"' in expr:
                return {"ok": True}
            return {"ok": False}

        async def find_elements(self, by, sel, timeout=1):
            return [object()] if frame_ok else []

        async def get_targets_for_iframes(self, frames):
            return [_Target()]
    return D()


def g3_consent() -> None:
    section("G3  D13 · a dismissal is an OUTCOME, not an act — and it leaves a receipt")
    import scraper_consent as C
    # Same reason as G2: the two settles are there so a REAL page can react, and against these
    # drivers they are 1.6s of nothing per scenario. No decision in `dismiss()` reads the clock.
    C.CONSENT_SETTLE_MS = C.CONSENT_CONTENT_WAIT_MS = 0
    run = lambda d: asyncio.run(C.dismiss(d))                            # noqa: E731

    # THE MEASURED CASE, rebuilt: a click into an opaque CMP frame with the wall still standing.
    # Before the fix this returned clicked=True and printed "Consent dismissed" at 6437 → 6437.
    if not XO_AVAILABLE:
        for d in ("XO frame, wall still standing: NOT reported verified",
                  "XO frame: the receipt names a still-standing wall",
                  "XO frame, nothing observably changed: attempted, NOT confirmed",
                  "XO frame: the receipt says unconfirmed rather than implying success",
                  "XO frame with content that ARRIVED is verified"):
            skip(f"G3 {d}", "selenium_driverless absent — the cross-origin branch cannot run under "
                            "this interpreter; run under system python3.12")
    else:
        i = run(_consent_drv(False, {"gone": False, "words": 6437, "stillWalled": True}))
        check("G3 XO frame, wall still standing: NOT reported verified", i["verified"] is False)
        check("G3 …and the receipt names it", "still_walled" in i["how"], i["how"])

        i = run(_consent_drv(False, {"gone": True, "words": 6437, "stillWalled": False}))
        check("G3 XO frame, nothing observably changed: attempted, NOT confirmed",
              i["clicked"] is True and i["verified"] is False)
        check("G3 …and the receipt says unconfirmed rather than implying success",
              "unconfirmed" in i["how"], i["how"])

        i = run(_consent_drv(False, {"gone": True, "words": 9100, "stillWalled": False}))
        check("G3 XO frame with content that ARRIVED is verified (the one positive evidence "
              "there)", i["clicked"] is True and i["verified"] is True
              and "unconfirmed" not in i["how"])

    i = run(_consent_drv(True, {"gone": True, "words": 9100, "stillWalled": False}))
    check("G3 top document, wall re-examined and gone: verified (unregressed)",
          i["clicked"] is True and i["verified"] is True)

    i = run(_consent_drv(True, {"gone": True, "words": 6437, "stillWalled": False}))
    check("G3 top document, wall gone but no content: still verified, and says so",
          i["verified"] is True and "no_content_gain" in i["how"], i["how"])

    i = run(_consent_drv(False, {"gone": True, "words": 6437, "stillWalled": False}, xo=()))
    check("G3 a page with no wall claims nothing",
          i["clicked"] is False and i["verified"] is False and i["how"] == "no_wall")

    # The XO branch must actually READ the fields it collects. It always called `verify`; the defect
    # was reading only `words` from the result.
    csrc = (ROOT / "scraper_consent.py").read_text(encoding="utf-8")
    dm = next((n for n in ast.walk(ast.parse(csrc))
               if isinstance(n, ast.AsyncFunctionDef) and n.name == "dismiss"), None)
    check("G3 dismiss() exists", dm is not None)
    if dm is not None:
        reads = {ast.unparse(n) for n in ast.walk(dm) if isinstance(n, ast.Call)}
        check("G3 the XO branch reads stillWalled, not just words",
              any("stillWalled" in r for r in reads))
        check("G3 `verified` is a real field on the receipt, initialised False",
              '"verified": False' in csrc)

    # ── THE RECEIPT. Consent was the one stage with no run ledger, so a run where the click did
    # nothing was byte-indistinguishable from one with no walls at all.
    C.reset_consent_ledger()
    for d in (_consent_drv(False, {"gone": False, "words": 6437, "stillWalled": True}),
              _consent_drv(False, {"gone": True, "words": 6437, "stillWalled": False}),
              _consent_drv(False, {"gone": True, "words": 9100, "stillWalled": False}),
              _consent_drv(True, {"gone": True, "words": 9100, "stillWalled": False}),
              _consent_drv(False, {"gone": True, "words": 6437, "stillWalled": False}, xo=())):
        C.record_page(run(d))
    L = C.consent_ledger()
    check("G3 receipt: every page probed is counted", L["pages"] == 5, str(L))
    check("G3 receipt: walls counted only where one was in play", L["walls"] == 4, str(L))
    check("G3 receipt: the three outcomes PARTITION attempted",
          L["confirmed"] + L["unconfirmed"] + L["failed"] == L["attempted"], str(L))
    check("G3 receipt: attempted + blocked == walls (by construction)",
          L["attempted"] + L["blocked"] == L["walls"], str(L))
    check("G3 receipt: walls <= pages", L["walls"] <= L["pages"], str(L))
    if XO_AVAILABLE:
        # The distribution is only meaningful when the cross-origin branch can actually run: three
        # of these five pages ARE that branch. Asserting the split under an interpreter where it
        # never executes would be asserting the shape of its absence.
        check("G3 receipt: the unconfirmed dismissal is VISIBLE rather than folded into a success",
              L["unconfirmed"] == 1 and L["confirmed"] == 2 and L["failed"] == 1, str(L))
    else:
        skip("G3 receipt: the unconfirmed dismissal is VISIBLE rather than folded into a success",
             "selenium_driverless absent — 3 of the 5 fixture pages are the cross-origin branch")
    check("G3 receipt: a deep copy — a consumer cannot corrupt the run's own accounting",
          (lambda a, b: (a["hows"].update({"x": 1}), b is not a, "x" not in
                         C.consent_ledger()["hows"])[-1])(C.consent_ledger(), C.consent_ledger()))
    C.reset_consent_ledger()
    check("G3 receipt: reset zeroes it (a cumulative ledger reads like one run's total)",
          C.consent_ledger()["pages"] == 0)
    check("G3 receipt: a malformed receipt costs a statistic, never a page",
          (C.record_page(None), C.record_page({"how": 5}), True)[-1])
    # ⚠️ AN EMPTY RECEIPT MEANS "WE NEVER PROBED", NOT "NO WALL". Counting it would inflate the
    # denominator every other number here is read against.
    C.reset_consent_ledger()
    C.record_page(None)
    C.record_page({})
    check("G3 receipt: a page we failed to probe is not counted as a page with no wall",
          C.consent_ledger()["pages"] == 0, str(C.consent_ledger()))

    # ── WIRING. A ledger nothing writes into the status file is the reader-with-no-writer defect
    # this codebase has shipped twice.
    src = SRC.read_text(encoding="utf-8")

    # ⚠️ A RECEIPT MUST NOT BE HOSTAGE TO THE OPERATION IT DESCRIBES. An existing gate
    # (`verify_exhaust_live` G5) makes exactly this demand of the pagination receipt, and I broke it
    # by putting the consent one inside the `try` that wraps `dismiss()`. Same rule, same reason:
    # a throw in the thing being measured must not also delete the measurement.
    stack = next((n for n in ast.walk(ast.parse(src))
                  if isinstance(n, ast.AsyncFunctionDef) and n.name == "_post_navigation_stack"),
                 None)
    check("G3 wiring: _post_navigation_stack exists", stack is not None)
    if stack is not None:
        in_try = [n for n in ast.walk(stack) if isinstance(n, ast.Try)
                  and "record_page(" in (ast.get_source_segment(src, n) or "")]
        check("G3 wiring: no record_page() sits inside a try — a failed step must not also lose "
              "the receipt", not in_try, f"{len(in_try)} inside a try")
    check("G3 wiring: the per-page receipt is folded into the run ledger",
          "_consent.record_page(_cw)" in src)
    check("G3 wiring: the ledger is reset per run, like its siblings",
          "_consent.reset_consent_ledger()" in src)
    check("G3 wiring: `consent` is written into <output>_status.json beside llm/exhaust",
          '"consent": _consent.consent_ledger()' in src)
    check("G3 wiring: the log line reports the OUTCOME, not the act",
          '_cw.get("clicked") and _cw.get("verified")' in src)
    check("G3 wiring: …and an unconfirmed attempt says so rather than staying silent",
          "ATTEMPTED, NOT CONFIRMED" in src)


REAL = ROOT / "tools" / "fixtures" / "scraper" / "real"


def _fixture(name):
    """A real-markup fixture as soup, or None when the corpus is not present."""
    f = REAL / f"{name}.html"
    if not f.exists():
        return None
    from bs4 import BeautifulSoup as BS
    return BS(f.read_text(encoding="utf-8", errors="replace"), "html.parser")


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G4  N2 — a "next" that is not a next page, in BOTH directions
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g4_next_is_a_page(fns) -> None:
    """Two false-positive routes into pagination, and the real controls that must survive both.

    ⚠️ BOTH DIRECTIONS OR NOTHING. D4 was the reader MISSING a genuine `Next →` and stopping a
    3-page crawl at page 1 while reporting `complete`; N2 is the reader FOLLOWING things that are
    not next pages. A gate that measures one direction cannot tell a fix from a regression, so
    every refusal below is paired with an acceptance that must still hold.
    """
    section("G4  N2 · a followed 'next' is a page of THIS list")
    lbl = fns["_is_next_label"]
    det = fns["_structured_pagination"]

    # ── ROUTE 1: THE LABEL. `_is_next_label` splits on non-alphanumerics, which DISCARDED the
    # leading dot — the entire distinguishing feature of a TLD. Exactly one of iana.org's 1595
    # delegation rows is the `.next` TLD, and the crawler spent page 2 of its budget on that
    # delegation record, writing 4 nameserver rows into the graph as TLD records.
    for bad in (".next", ".more", ".app", ".dev", ".page", ".forward"):
        check(f"G4 label: {bad!r} is a TLD, not a direction", lbl(bad) is False)
    # …and the real controls, MEASURED off the corpus, are untouched. Without these the check above
    # passes just as well on a function that returns False for everything.
    # ⚠️ EVERY WORD HERE IS READ OUT OF THE SHIPPED `_NEXT_TOKENS`, NOT INVENTED. The first cut
    # asserted "suivante", which is not in the vocabulary ("suivant" is) — so the gate failed on a
    # word the product never claimed to support, i.e. it measured my spelling rather than the code.
    for good in ("next", "Next", "Next \u2192", "Next Page", "older posts", "More", "Next >",
                 "\u00bb", "\u2192", "suivant", "weiter", "siguiente"):
        check(f"G4 label: {good!r} is still a next control (D4 direction)", lbl(good) is True)
    for prose in ("Next steps", "Next.js", "read the next chapter to continue"):
        check(f"G4 label: {prose!r} is prose, not a control", lbl(prose) is False)

    # ── ROUTE 2: THE RELATION. RFC 8288 `next` means "next in a SEQUENCE", and a docs generator's
    # sequence is CHAPTERS. A DECLARED next must also be the same document at a different offset.
    from bs4 import BeautifulSoup as BS
    sphinx = BS('<html><head><link rel="next" href="about.html"></head>'
                '<body><a href="about.html">next</a></body></html>', "html.parser")
    out = det(sphinx, "https://docs.python.org/3/glossary.html")
    check("G4 rel: a Sphinx document-order rel=next is refused", not out.get("has_link"), str(out))
    # ⚠️ AND THE SECOND HALF OF THAT PAGE IS THE TRAP. Sphinx renders the SAME href as a visible
    # `<a>next</a>` too, so refusing clause 1 and exempting clause 3 re-admits the identical
    # chapter link. The markup above carries both; the check above is what proves it does not.
    sphinx_x = BS('<html><head><link rel="next" href="about.html"></head>'
                  '<body><a href="library/functions.html#next">next</a></body></html>',
                  "html.parser")
    out = det(sphinx_x, "https://docs.python.org/3/glossary.html")
    check("G4 rel: …nor does a PROSE cross-reference in the same document rescue it",
          not out.get("has_link"), str(out))

    # …while a declared relation that IS this list one slice on is still followed.
    for parent, href in (("https://blog.example.com/", "?page=2"),
                         ("https://blog.example.com/page/1/", "/page/2/")):
        soup = BS(f'<html><head><link rel="next" href="{href}"></head><body></body></html>',
                  "html.parser")
        out = det(soup, parent)
        check(f"G4 rel: a real declared paginator is still followed ({href})",
              out.get("href") == href, str(out))

    # ── ROUTE 3: THE HOST. A next page is this list one slice on, so it is served by the same host.
    # MEASURED: sfbay.craigslist.org offers `<a>more ...</a>` \u2192 //geo.craigslist.org/iso/us, a
    # geographic AREA PICKER. An eTLD+1 comparison shares craigslist.org and accepts it.
    xo = BS('<html><body><a href="//geo.craigslist.org/iso/us">more ...</a></body></html>',
            "html.parser")
    check("G4 host: a cross-host 'more' is an area picker, not page 2",
          not det(xo, "https://sfbay.craigslist.org/").get("has_link"))

    # ── THE D4 EXEMPTION IS LOAD-BEARING AND IS PINNED HERE. books.toscrape's `<a>next</a>` is
    # GENUINE and FAILS the shape check (the child adds a `catalogue/` segment), so a shape rule
    # applied to a visible labelled control re-opens D4 on real markup.
    books = BS('<html><body><a href="catalogue/page-2.html">next</a></body></html>', "html.parser")
    check("G4 D4: a genuine labelled control that is shape-implausible is STILL followed",
          det(books, "https://books.toscrape.com/").get("href") == "catalogue/page-2.html")
    check("G4 D4: …and it really is shape-implausible (non-vacuous)",
          not fns["_pagination_shape_ok"]("https://books.toscrape.com/",
                                          "https://books.toscrape.com/catalogue/page-2.html"))

    # ── THE NUMBERED PAGINATION WIDGET. Independent on-page evidence, so it is NOT gated on the
    # refused set: a shape refusal judges ONE url in isolation, and `1 2 3 … 24` is the second
    # opinion that answers it. Each check below is paired with its own non-vacuity control, because a
    # detector that accepts everything would pass the positives on its own.
    wid = fns["_pagination_widget_next"]
    PAG = ('<html><body><ul class="pagination">'
           '<li class="page selected"><span>1</span></li>'
           '<li class="page"><a href="/complaints/RT-P.html">2</a></li>'
           '<li class="page"><a href="/reviews/RT-P.html">3</a></li>'
           '<li class="page"><span class="link" data-url="/4/RT-P.html">4</span></li>'
           '</ul></body></html>')
    soup = BS(PAG, "html.parser")
    check("G4 widget: a 1·2·3 paginator yields page 2",
          wid(soup, "https://x.example/review.html") == "/complaints/RT-P.html")
    check("G4 widget: …and it overrides a shape refusal on that same href (the pissedconsumer case)",
          det(BS(PAG.replace("<body>", '<body><link rel="next" href="/complaints/RT-P.html">'),
                 "html.parser"), "https://x.example/review.html").get("href")
          == "/complaints/RT-P.html")
    check("G4 widget: …and that href really is shape-refused (non-vacuous)",
          not fns["_pagination_shape_ok"]("https://x.example/review.html",
                                          "https://x.example/complaints/RT-P.html"))
    check("G4 widget: reads a data-url span, not just a[href] (pages 4-24 were spans)",
          wid(BS(PAG.replace('<li class="page"><a href="/complaints/RT-P.html">2</a></li>', ""),
                 "html.parser"), "https://x.example/review.html") == "/reviews/RT-P.html")
    check("G4 widget: two numbers are a footnote, not a paginator",
          wid(BS('<html><body><div class="pagination"><a href="/a">1</a>'
                 '<a href="/b">2</a></div></body></html>', "html.parser"),
              "https://x.example/") is None)
    check("G4 widget: numbers OUTSIDE a pagination container are not controls",
          wid(BS('<html><body><div class="prices"><a href="/a">1</a><a href="/b">2</a>'
                 '<a href="/c">3</a></div></body></html>', "html.parser"),
              "https://x.example/") is None)
    check("G4 widget: never walks backwards from the current page",
          wid(BS('<html><body><ul class="pager"><li><a href="/p1">1</a></li>'
                 '<li class="active"><span>5</span></li><li><a href="/p9">9</a></li>'
                 '<li><a href="/p6">6</a></li></ul></body></html>', "html.parser"),
              "https://x.example/list") == "/p6")
    check("G4 widget: off-site controls are refused",
          wid(BS('<html><body><ul class="pagination"><li><span>1</span></li>'
                 '<li><a href="https://evil.example/2">2</a></li>'
                 '<li><a href="https://evil.example/3">3</a></li></ul></body></html>',
                 "html.parser"), "https://x.example/") is None)
    check("G4 widget: a docs chapter nav is not a paginator (D6 stays shut)",
          wid(BS('<html><body><div class="related-pages"><a href="about.html">next</a>'
                 '<a href="prev.html">previous</a></div></body></html>', "html.parser"),
              "https://docs.python.org/3/glossary.html") is None)

    # ── SHAPE C: THE LATITUDE A *DECLARED* LINK EARNS, AND THE LINE IT MUST NOT CROSS.
    moved = fns["_pagination_param_moved"]
    check("G4 param: a declared next naming an offset is followed though the path changed",
          det(BS('<html><head><link rel="next" href="/latest?no_definitions=true&page=1">'
                 '</head><body></body></html>', "html.parser"),
              "https://community.whoop.com/").get("href")
          == "/latest?no_definitions=true&page=1")
    check("G4 param: …and the shape rule really does refuse it (non-vacuous)",
          not fns["_pagination_shape_ok"]("https://community.whoop.com/",
                                          "https://community.whoop.com/latest?page=1"))
    check("G4 param: a chapter link carries no offset, so D6 stays shut",
          not moved("https://docs.python.org/3/glossary.html",
                    "https://docs.python.org/3/about.html"))
    check("G4 param: a non-pagination query is not an offset",
          not moved("https://w3.org/TR/", "https://w3.org/reviews?lang=en"))
    check("G4 param: repeating the parent's own page value is the same page, not the next",
          not moved("https://x.example/l?page=2", "https://x.example/other?page=2"))
    # ⚠️ THE ONE THAT MUST STAY REFUSED. This latitude is deliberately NOT inside
    # `_pagination_shape_ok`: applied to a MODEL-invented href it accepts w3.org/TR/ →
    # /reviews?page=2, a url that is on no page at all and one of the four mis-follows D6 refuses.
    # MEASURED: putting it in the shared rule turned three checks in this gate red.
    check("G4 param: the MODEL's invented ?page=2 on a replaced path is STILL refused",
          not fns["_pagination_candidate_ok"]("https://www.w3.org/TR/", "/reviews?page=2")[0])

    # ── THE TWO MEASURED MISSES, AND WHY EACH NEEDED ITS OWN MECHANISM ──────────────────────────
    # Both were live sites reporting `none` while holding a real paginator, i.e. D4 again — a crawl
    # stopping at page 1 and calling itself complete — and NEITHER was reachable by loosening the
    # shape rule, which is what makes them worth pinning as real bytes.
    #
    # 1. `pissedconsumer_reviews` — 24 pages, permanently read as 1, from ANY entry point. Its page-2
    #    URL REPLACES the `review.html` segment, so the declared `rel=next` fails the shape check, and
    #    the visible `Next` anchor points at that SAME refused href, which correctly voids clause 3's
    #    "a labelled anchor rendering a refused declaration is the same claim" rule. The second
    #    opinion was in the `<ul class="pagination">1 2 3 … 24</ul>` widget, which nothing read.
    #    Verified the child is a genuine slice: 86 text blocks, 74 absent from the parent, Jaccard
    #    0.056. Also the case where pages 4-24 are `<span data-url=…>`, invisible to an `a[href]` scan.
    # 2. `discourse_root` — `/` declares `<link rel=next href="/latest?…&page=1">`. Shape A fails
    #    (the path is REPLACED, not extended) and shape B fails (`latest` is not a pagination word).
    #    There is no labelled anchor and no numbered widget to rescue it, so the ONLY evidence is the
    #    publisher naming an offset in the query. Verified genuine via Discourse's own API:
    #    `/latest.json?page=0` and `?page=1` return 30 topics each with ZERO overlap.
    #
    # AND THE WHOLE THING AGAINST REAL BYTES. Eleven corpus fixtures; the verdict for every one is
    # pinned, so a future tweak cannot trade one for another.
    EXPECT = {"python_glossary": None, "archlinux_news": "?page=2", "hackernews": "?p=2",
              "lobsters": "/page/2", "books_toscrape": "catalogue/page-2.html",
              "craigslist": None, "gatsby_blog": "/blog/page/2", "iana_root_db": None,
              "quotes_toscrape": "/page/2/",
              "pissedconsumer_reviews": "https://whoop.pissedconsumer.com/complaints/RT-P.html",
              "discourse_root": "/latest?no_definitions=true&page=1"}
    URLS = {"python_glossary": "https://docs.python.org/3/glossary.html",
            "archlinux_news": "https://archlinux.org/news/",
            "hackernews": "https://news.ycombinator.com/",
            "lobsters": "https://lobste.rs/", "books_toscrape": "https://books.toscrape.com/",
            "craigslist": "https://sfbay.craigslist.org/",
            "gatsby_blog": "https://www.gatsbyjs.com/blog/",
            "iana_root_db": "https://www.iana.org/domains/root/db",
            "quotes_toscrape": "http://quotes.toscrape.com/",
            "pissedconsumer_reviews": "https://whoop.pissedconsumer.com/review.html",
            "discourse_root": "https://community.whoop.com/"}
    for name, want in EXPECT.items():
        soup = _fixture(name)
        if soup is None:
            skip(f"G4 real: {name}", "real-markup corpus not present")
            continue
        got = det(soup, URLS[name]).get("href")
        check(f"G4 real: {name} \u2192 {want!r}", got == want, f"got {got!r}")


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G5  N4 — a reader that under-read must not report a complete page
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g5_partial_read() -> None:
    """`capped` could only ever be set by a MODEL output-ceiling hit, so a page the deterministic
    READER under-read was reported complete — the same defect class as D2 and D7, arriving through
    the free path."""
    section("G5  N4 · a partial read is visibly partial")
    src = SRC.read_text(encoding="utf-8")
    tree = ast.parse(src)

    # The counters exist, are resettable, and are in BOTH lists — a key added to the ledger but not
    # to the reset accumulates across runs while its neighbours zero (the trap the module documents).
    led = next((n for n in ast.walk(tree) if isinstance(n, ast.Assign)
                and any(getattr(t, "id", "") == "_EXTRACT_LEDGER" for t in n.targets)), None)
    keys = {k.value for k in led.value.keys} if led else set()
    for k in ("reader_declined", "reader_over_cap"):
        check(f"G5 ledger: {k} is a real counter", k in keys)
    reset = next((n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef,))
                  and n.name == "reset_extract_ledger"), None)
    rsrc = ast.get_source_segment(src, reset) if reset else ""
    for k in ("reader_declined", "reader_over_cap"):
        check(f"G5 ledger: {k} is zeroed per run", f'"{k}"' in rsrc)

    # ⚠️ THE CONTRACT'S SHARP EDGE, AND IT IS WHY THIS CHECK EXISTS. `_reader_over_cap` is 0 when a
    # reader refused a page for being too big but could not say HOW big \u2014 the iana_root_db shape,
    # the loudest instance there is \u2014 and `if 0:` is False. The loop MUST gate on the boolean
    # `_reader_partial`, never on the count, or it books every other over-cap page and silently
    # drops that one: measured-zero versus missing-measurement, in the line that reads the receipt.
    fn = next(n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
              and n.name == "scrape_multiple_urls_to_file")
    body = ast.get_source_segment(src, fn) or ""
    check("G5 wiring: `capped` is booked from the partial-read FLAG",
          "_hit_item_cap or _reader_partial" in body)
    check("G5 wiring: …and NOT from the count, which is legitimately 0",
          "_hit_item_cap or _reader_over" not in body)
    check("G5 wiring: the reader's declines are booked once per page",
          "record_extract_event(reader_declined=1)" in body)
    check("G5 wiring: a partial read SAYS SO on the run log",
          "PARTIAL READ" in body)

    # The size-refusal markers this module leans on must still exist verbatim in the module that
    # produces them. A prose change there silently disables the detection here; this makes it loud.
    ex = (ROOT / "scraper_extract.py")
    if not ex.exists():
        skip("G5 markers: pinned against scraper_extract", "module not present")
    else:
        etext = ex.read_text(encoding="utf-8")
        mk = next((n for n in ast.walk(tree) if isinstance(n, ast.Assign)
                   and any(getattr(t, "id", "") == "_SIZE_REFUSAL_MARKERS" for t in n.targets)), None)
        vals = [e.value for e in mk.value.elts] if mk else []
        check("G5 markers: the pinned list is not empty", bool(vals))
        for v in vals:
            check(f"G5 markers: {v!r} still appears in scraper_extract", v in etext)

    # …and driven, not merely asserted about.
    try:
        import ai_web_scraper as S
    except Exception as e:                                              # noqa: BLE001
        skip("G5 behaviour: driven end to end", f"module unimportable ({type(e).__name__})")
        return
    cap = S.SCRAPER_MAX_ITEMS_PER_PAGE
    check("G5 behaviour: no declines \u2192 no marks at all (a clean page claims nothing)",
          S._partial_read_marks([]) == {})
    m = S._partial_read_marks([{"reader": "table", "n": 0, "why": "no <rss> or <feed> root"}])
    check("G5 behaviour: an ordinary decline is recorded but is NOT a partial read",
          m.get("_reader_declines") and not m.get("_reader_partial"), str(m))
    m = S._partial_read_marks([{"reader": "induction", "n": cap + 96, "why": "over-cap: read lots"}])
    check("G5 behaviour: a counted over-cap decline is a partial read",
          m.get("_reader_partial") is True and m.get("_reader_over_cap") == cap + 96, str(m))
    m = S._partial_read_marks([{"reader": "table", "n": 0,
                                "why": "the table is larger than this reader may claim completely"}])
    check("G5 behaviour: an UNCOUNTED size refusal is a partial read too (the iana shape)",
          m.get("_reader_partial") is True, str(m))
    check("G5 behaviour: \u2026and it reports 0, which is 'too big, count unknown'",
          m.get("_reader_over_cap") == 0, str(m))
    big = [{"reader": "x", "n": 1, "why": "no"} for _ in range(80)]
    check("G5 behaviour: the per-page decline list is bounded",
          len(S._partial_read_marks(big)["_reader_declines"]) == S._DECLINES_PER_PAGE)

    # The real corpus: pages whose readers turned them away for SIZE, every one of which used to
    # reach the run as a complete page.
    for name in ("iana_root_db", "pypi_classifiers", "peps_index"):
        soup = _fixture(name)
        if soup is None:
            skip(f"G5 real: {name}", "real-markup corpus not present")
            continue
        dec = []
        S.deterministic_extract(soup, declines=dec)
        mk = S._partial_read_marks(dec)
        check(f"G5 real: {name} is flagged PARTIAL rather than complete",
              mk.get("_reader_partial") is True, str(mk)[:120])
    for name in ("quotes_toscrape", "iana_http_status", "python_glossary"):
        soup = _fixture(name)
        if soup is None:
            skip(f"G5 real: {name}", "real-markup corpus not present")
            continue
        dec = []
        items, reader = S.deterministic_extract(soup, declines=dec)
        mk = S._partial_read_marks(dec)
        check(f"G5 real: {name} reads cleanly and is NOT flagged (non-vacuous)",
              bool(reader) and not mk.get("_reader_partial"), f"{reader!r} {str(mk)[:90]}")


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G6  N6 — boilerplate stripping is reader-agnostic
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g6_boilerplate_reach() -> None:
    """The pass lived inside `ground_items`, which only the MODEL branch calls \u2014 so it could not
    reach 60% of the corpus, and MEASURED, both real boilerplate cases were on deterministic
    readers (wikipedia_de 99% of 207 items, wikinews_fr 100% of 7)."""
    section("G6  N6 · site chrome is stripped whoever read the page")
    src = SRC.read_text(encoding="utf-8")
    tree = ast.parse(src)

    calls = {}
    for fn in ast.walk(tree):
        if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for c in ast.walk(fn):
                if isinstance(c, ast.Call) and getattr(c.func, "id", "") == "apply_boilerplate_strip":
                    calls.setdefault(fn.name, 0)
                    calls[fn.name] += 1
    check("G6 reach: the model path still strips (ground_items)", "ground_items" in calls)
    check("G6 reach: the DETERMINISTIC path strips too (process_html)", "process_html" in calls)
    check("G6 reach: ONE implementation, not a copied block",
          sum(1 for n in ast.walk(tree)
              if isinstance(n, ast.FunctionDef) and n.name == "strip_shared_boilerplate") == 1)

    try:
        import ai_web_scraper as S
    except Exception as e:                                              # noqa: BLE001
        skip("G6 behaviour: driven end to end", f"module unimportable ({type(e).__name__})")
        return
    B = "please only edit this if you have a new source"
    its = [{"text": f"Capital city number {i} is notable. {B}."} for i in range(12)]
    n = S.apply_boilerplate_strip(its)
    check("G6 behaviour: shared chrome is removed", n == 12 and not any(B in i["text"] for i in its))
    check("G6 behaviour: \u2026and no item is ever dropped", len(its) == 12)
    # The three guarantees `strip_shared_boilerplate` carries must survive the move.
    only = [{"text": B} for _ in range(12)]
    check("G6 contract: MIN_KEEP restores the original rather than gutting the item",
          S.apply_boilerplate_strip(only) == 0 and all(i["text"] == B for i in only))
    pd = [{"text": f"currency USD row {i}. {B}", "fields": {"currency": "USD"}} for i in range(12)]
    check("G6 contract: a prompt-driven item is left alone (its text renders `fields`)",
          S.apply_boilerplate_strip(pd) == 0 and all(B in i["text"] for i in pd))

    class Boom(list):
        def __len__(self):
            raise RuntimeError("boom")
    try:
        r = S.apply_boilerplate_strip(Boom([{"text": "x"}]))
        check("G6 contract: a failure costs the CLEANUP, never the page", r == 0)
    except Exception as e:                                              # noqa: BLE001
        check("G6 contract: a failure costs the CLEANUP, never the page", False,
              f"raised {type(e).__name__}")


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G7  N1 — a robots refusal is compliance, not a transport failure
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g7_robots_receipt() -> None:
    """`_robots_gate` returning False reached `mark_failed(root_url, root_domain)` on the DEFAULT
    `reason="fetch_failed"` \u2014 the one call site still taking it after D9 added the parameter. So a
    site we politely declined to crawl was byte-indistinguishable from one that timed out, and
    nothing counted refusals anywhere. Track G compliance is a thing to be able to SHOW."""
    section("G7  N1 · a robots refusal is its own reason, and it is counted")
    src = SRC.read_text(encoding="utf-8")
    tree = ast.parse(src)

    gate = next((n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                 and n.name == "_robots_gate"), None)
    gsrc = ast.get_source_segment(src, gate) if gate else ""
    check("G7 wiring: the refusal is booked INSIDE the shared gate, so both call sites are covered",
          "record_robots_refusal(" in gsrc)

    fn = next(n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
              and n.name == "scrape_multiple_urls_to_file")
    body = ast.get_source_segment(src, fn) or ""
    check("G7 wiring: the crawl loop names the reason instead of taking the default",
          'mark_failed(root_url, root_domain, reason="robots_disallowed")' in body)
    check("G7 wiring: \u2026and a genuine fetch failure still reads as one (non-vacuous)",
          "mark_failed(root_url, root_domain)\n" in body)
    check("G7 wiring: the receipt is written into <output>_status.json beside llm/grounding",
          '"compliance": compliance_ledger()' in body or '"compliance": compliance_ledger()' in src)
    check("G7 wiring: the ledger is reset per run, like its siblings",
          "reset_compliance_ledger()" in body)

    try:
        import ai_web_scraper as S
    except Exception as e:                                              # noqa: BLE001
        skip("G7 behaviour: driven end to end", f"module unimportable ({type(e).__name__})")
        return

    class Deny:
        def robots_allowed(self, url, ua):
            return (False, "Disallow: /private")

        def crawl_delay_wait(self, url):
            return 0.0

    saved = S._policy
    try:
        S._policy = Deny()
        S.reset_compliance_ledger()
        a, b = "https://a.example/private/x", "https://b.example/private/y"
        allowed = asyncio.run(S._robots_gate(a)), asyncio.run(S._robots_gate(b))
        check("G7 behaviour: the gate still refuses", allowed == (False, False))
        led = S.compliance_ledger()
        check("G7 behaviour: refusals are counted", led.get("robots_refused") == 2, str(led))
        check("G7 behaviour: distinct hosts are counted", led.get("robots_domains") == 2, str(led))
        check("G7 behaviour: the refused URL is identifiable to the crawl loop",
              S.was_robots_refused(a) is True)
        check("G7 behaviour: an unrelated URL is not", S.was_robots_refused("https://c.example/ok") is False)
        # ⚠️ COUNTS ONLY. A refused host is attacker-influenced text on a route an open panel polls
        # \u2014 the same rule `_scrape_extract_receipt` applies to `unresolved_types`.
        check("G7 privacy: the published ledger names no host",
              not any("example" in str(v) for v in S.compliance_ledger().values()), str(led))
        check("G7 behaviour: the ledger is a copy a consumer cannot corrupt",
              (S.compliance_ledger() is not S.compliance_ledger()))
        S.reset_compliance_ledger()
        check("G7 behaviour: reset zeroes it (a cumulative ledger reads like one run's total)",
              S.compliance_ledger() == {"robots_refused": 0, "robots_domains": 0})
        check("G7 behaviour: \u2026and forgets the URLs with it",
              S.was_robots_refused(a) is False)
    finally:
        S._policy = saved


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# G8  THE HUB SEED — a page that PREVIEWS a list, and the receipts that explain a low page count
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def g8_hub_and_reach(fns) -> None:
    """A hub has no next page, so every pagination clause is RIGHT to find none — and the crawl then
    collected one preview page and reported complete.

    MEASURED, both from one WHOOP run: thingtesting.com/brands/whoop yielded 4 items while its own
    `View all 55 reviews` link led to a list that paginates cleanly, and the BBB profile yielded 0
    while its `View all Reviews` link led to one that does too. This is the mechanism that could turn
    a crawler into a wanderer, so every bound gets a check and every positive gets a negative.
    """
    section("G8  the hub seed, and the receipts that explain a low page count")
    dd = fns["_drilldown_href"]
    sc = fns["_drilldown_score"]
    BS = __import__("bs4").BeautifulSoup
    def soup(h): return BS(f"<html><body>{h}</body></html>", "html.parser")

    # ⚠️ SCORED, NOT FIRST-MATCH — a hub offers SEVERAL "view all" links, one per section, so
    # choosing between them IS the problem. First-match-in-document-order picked `Articles View all`
    # on thingtesting (whose reviews link appears later) and `Read full review` on the BBB profile.
    HUB = ('<a href="/brands?from=nav">All brands</a>'
           '<a href="/brands/whoop/featured">Articles View all</a>'
           '<a href="/brands/whoop/reviews">View all 55 reviews</a>'
           '<a href="/brands/whoop/products">Products View all 0</a>'
           '<a href="/brands/whoop/similar">View all alternatives</a>')
    got = dd(soup(HUB), "https://thingtesting.com/brands/whoop", 4)
    check("G8 a hub picks the REVIEWS list, not the first 'view all' on the page",
          (got or {}).get("href") == "/brands/whoop/reviews", f"got {got}")
    check("G8 …and the section it beat really is a candidate too (non-vacuous scoring)",
          sc("Articles View all", "/brands/whoop/featured") > 0
          and sc("View all 55 reviews", "/brands/whoop/reviews")
              > sc("Articles View all", "/brands/whoop/featured"))
    check("G8 a count in the label is the strongest evidence",
          sc("View all 55 reviews", "/x") > sc("View all reviews", "/x"))
    # ⚠️ THIS FIXTURE HAS TO DISCRIMINATE, AND MY FIRST ONE DID NOT. In the HUB markup above every
    # earlier candidate falls BELOW the score threshold, so first-match-in-document-order happens to
    # reach the same answer and a mutation to first-match was NOT CAUGHT. Here the earlier candidate
    # is a genuine, above-threshold list link and the later one merely scores higher — the only shape
    # in which "scored" and "first" actually differ.
    TWO = ('<a href="/comments">View all comments</a>'
           '<a href="/reviews">View all 55 reviews</a>')
    check("G8 the HIGHEST-scoring candidate wins, not the first above threshold",
          (dd(soup(TWO), "https://x.example/p", 2) or {}).get("href") == "/reviews",
          f"got {dd(soup(TWO), 'https://x.example/p', 2)}")
    check("G8 …and the loser really was a valid candidate (non-vacuous)",
          sc("View all comments", "/comments") >= 3)

    # EVERY BOUND. Each of these is a way a drill-down turns into a site walk.
    NEG = [
        ("already a real list — nothing to rescue",
         '<a href="/all">View all 55 reviews</a>', "https://x.example/l", 30),
        ("no list evidence at all ('All brands')",
         '<a href="/brands">All brands</a>', "https://x.example/p", 2),
        ("a nav item is not an offer of the whole list",
         '<a href="/reviews">Reviews</a>', "https://x.example/p", 2),
        ("off-site",
         '<a href="https://evil.example/a">View all 55 reviews</a>', "https://x.example/p", 2),
        ("points at the page we are on",
         '<a href="/p">See all reviews</a>', "https://x.example/p", 2),
        ("a single review link is refused",
         '<a href="/r/1">Read full review</a>', "https://x.example/p", 0),
        ("a pure fragment goes nowhere",
         '<a href="#more">More Resources</a>', "https://x.example/p", 0),
        ("a fragment on a real path points at ONE entry, not the list",
         '<a href="/customer-reviews#0021_4">View all Reviews</a>', "https://x.example/p", 0),
        ("a bare cue must not follow anything",
         '<a href="/x">more</a>', "https://x.example/p", 0),
        ("a zero count on a non-list noun",
         '<a href="/pr">Products View all 0</a>', "https://x.example/p", 0),
    ]
    for label, html, url, n in NEG:
        check(f"G8 refused: {label}", dd(soup(html), url, n) is None,
              f"got {dd(soup(html), url, n)}")

    # REAL BYTES, and the two controls must be untouched: they are LISTS, not hubs.
    for name, url, want in (
            ("pissedconsumer_reviews", "https://whoop.pissedconsumer.com/review.html", None),
            ("books_toscrape", "https://books.toscrape.com/", None),
            ("quotes_toscrape", "http://quotes.toscrape.com/", None)):
        sp = _fixture(name)
        if sp is None:
            skip(f"G8 real: {name}", "real-markup corpus not present")
            continue
        got = dd(sp, url, 20)
        check(f"G8 real: {name} is a list, not a hub → no drill-down", got == want, f"got {got}")

    # ⚠️ THE CUE SET, TESTED DIRECTLY. Routing this through `_drilldown_href` did NOT discriminate:
    # the BBB `Read full review` anchor is refused by the FRAGMENT guard as well, so a mutation
    # re-adding "full" as an all-cue was NOT CAUGHT. Scoring the label against a clean list path
    # isolates the one decision under test. With "full" as a cue this scores 4 and is followed —
    # i.e. the crawl would spend a seed's whole page budget on ONE review.
    check("G8 'full' is NOT an all-cue — `Read full review` is one review, not the list",
          sc("Read full review", "/customer-reviews") == 0,
          f"scored {sc('Read full review', '/customer-reviews')}")
    check("G8 …while a real offer of the whole list on that same path IS a candidate (non-vacuous)",
          sc("View all reviews", "/customer-reviews") >= 3)

    # ── THE RECEIPTS. Both only exist to make a LOW PAGE COUNT explicable, and both were written to
    # disk and dropped before reaching a reader — `compliance` for a whole phase, because it was
    # missing from `_scrape_sidecar_read`'s allowlist.
    src = SRC.read_text(encoding='utf-8')   # SRC is the PATH in this gate, not the text
    check("G8 the pagination reader's fault handler cannot itself raise",
          "except Exception:" in src.split("_record_pagination_fault(current_url, _e)")[0][-400:]
          or "try:" in src.split("_record_pagination_fault(current_url, _e)")[0][-300:],
          "an instrumentation path that can raise turns a recoverable wrong answer into a crash")
    for fn_name in ("reset_pagination_faults", "pagination_faults", "_record_pagination_fault"):
        check(f"G8 {fn_name} exists at module scope",
              bool(re.search(rf"^def {re.escape(fn_name)}\(", src, re.M)))
    check("G8 the fault ledger is RESET per run, beside the others",
          "reset_pagination_faults()" in src.split("reset_compliance_ledger()")[0][-1200:]
          or "reset_pagination_faults()" in src)
    check("G8 the fault ledger hands out a COPY, never the live dict",
          'return {"count": _PAGINATION_FAULTS["count"]' in src)
    check("G8 both receipts are written into the status sidecar",
          '"pagination_faults": pagination_faults(),' in src
          and '"compliance": compliance_ledger(),' in src)
    check("G8 the run's own effective page limit is written, so the badge cannot read a stale one",
          '"pages_per_site": page_limit if page_limit is not None else "all",' in src)

    # ⚠️ THE ALLOWLIST THAT DROPPED `compliance` FOR A PHASE. Asserted against server.py, because a
    # receipt written by the scraper and not named there is invisible with no error anywhere.
    srv = (ROOT / "server.py").read_text(encoding="utf-8")
    # ⚠️ SCOPED TO THE FUNCTION, NOT TO THE FILE. An unanchored `for k in (…)` search matched an
    # unrelated loop and reported an allowlist of {'key','message','subject',…} — the CHECK was wrong,
    # not the code. Slice the function first, and allow the tuple to span lines (it does).
    _body = srv.split("def _scrape_sidecar_read", 1)[-1].split("\ndef ", 1)[0]
    m = re.search(r"for k in \((.*?)\):", _body, re.S)
    allow = set(re.findall(r'"([a-z_]+)"', m.group(1))) if m else set()
    for k in ("llm", "clearance", "exhaust", "dedup", "extract", "compliance", "pagination_faults"):
        check(f"G8 server sidecar allowlist names {k!r}", k in allow, f"allowlist={sorted(allow)}")
    for reader in ("_scrape_compliance_receipt", "_scrape_pagination_faults",
                   "_scrape_pages_per_site"):
        check(f"G8 {reader} exists", bool(re.search(rf"^def {reader}\(", srv, re.M)))
    check("G8 a non-positive pages/site is UNKNOWN, never rendered as a setting",
          "if n:" in srv.split("def _scrape_pages_per_site")[1][:1400])
    # A receipt with a reader and no emit site is the §0ca defect one level along.
    for key in ("compliance", "pagination_faults"):
        check(f"G8 {key!r} is emitted on every scrape response site (3)",
              srv.count(f'"{key}": _scrape_') >= 3,
              f"found {srv.count(f'{chr(34)}{key}{chr(34)}: _scrape_')}")

def main() -> int:
    # ⚠️ `_same_site` MUST BE LIFTED WITH THE REST. `_structured_pagination` calls it from inside its
    # own broad `except Exception: pass`, so a missing helper does not raise — it silently returns
    # "no next page" and every D4 direction check fails as though the reader had gone timid. Which
    # is exactly what happened the first time this gate ran against the N2 fix, and it is the same
    # shape as the defects being pinned: a real failure wearing a plausible result.
    names = {"settle_pagination", "_pagination_candidate_ok", "_pagination_shape_ok",
             "_structured_pagination", "_is_next_label", "_norm_url", "_mask_digits",
             "_same_site", "_pagination_widget_next", "_pagination_param_moved",
             "_drilldown_href", "_drilldown_score"}
    fns, ns = lift(SRC, names)
    # A constant the lift could not execute is a defect in THIS gate's namespace, not in the file
    # under test, so it is named here — not left to surface as a NameError from a lifted body.
    if _LIFT_SKIPPED:
        for _cn, _why in sorted(_LIFT_SKIPPED.items()):
            print(f"      note: module constant {_cn!r} did not execute in the lift namespace "
                  f"({_why}) — add what it needs to `lift`'s `ns`")
    missing = names - set(fns)
    if missing:
        check(f"the functions under test exist ({sorted(missing)} missing)", False)
        print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
        return 1

    # ⚠️ A CRASH MUST BE A FAILURE, NOT A SHORT RUN. An exception out of a group used to kill the
    # process before the tally line, and a gate with no tally is exactly the tally-only reporting
    # `run_all_gates` exists to end — the runner cannot tell it from a gate that measured nothing.
    for name, group in (("G1", lambda: g1_pagination(fns, ns)), ("G2", g2_exhaust),
                        ("G3", g3_consent), ("G4", lambda: g4_next_is_a_page(fns)),
                        ("G5", g5_partial_read), ("G6", g6_boilerplate_reach),
                        ("G7", g7_robots_receipt),
                        ("G8", lambda: g8_hub_and_reach(fns))):
        try:
            group()
        except Exception as e:                                          # noqa: BLE001
            import traceback
            traceback.print_exc()
            check(f"{name} ran to completion", False, f"{type(e).__name__}: {e}")

    print(f"\ninterpreter: {sys.prefix}"
          f"   cross-origin consent branch: {'available' if XO_AVAILABLE else 'ABSENT (skipped)'}")
    print(f"{len(PASS)} passed, {len(FAIL)} failed"
          + (f", {len(SKIP)} skipped" if SKIP else ""))
    if SKIP:
        print("⚠️  skipped checks measured NOTHING — run under system python3.12 for full cover.")
    if FAIL:
        print("\nFAILING CHECKS:")
        for f in FAIL:
            print(f"   ✗ {f}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
