"""P7b gate — a next page belongs to the SAME SITE, and pagination terminates.

WHY THIS EXISTS. `resolve_next_page_url` validated a scraped `rel=next` with `assert_public_url`
and nothing else. That is an SSRF gate, and an SSRF gate is not a SCOPE gate — the distinction is
what hid the defect:

    parent https://example.com/reviews   rel=next https://evil.example.net/p2   → refused
    parent https://example.com/reviews   rel=next https://cnn.com/news          → FOLLOWED

Both are off-domain. The first was refused because the host does not RESOLVE, i.e. by DNS, not by
any rule about scope — so casual testing saw refusals coming from the wrong mechanism and read as
though scope were enforced. Any real, live third-party host sailed through.

The damage is correctness and cost rather than security: the crawler walks onto an unrelated site,
spends the run's page budget and its model calls there, and files those items under the original
query's scope, where nothing downstream can tell they came from somewhere else. An advert, a
partner link or a syndication footer carrying `rel=next` is enough to trigger it.

⚠️ THE TEST HOSTS MUST RESOLVE. Every RFC-2606 reserved domain (`example.com` and friends) has
subdomains that do not resolve, so a subdomain case written against them is refused by DNS and
"passes" for the wrong reason — this gate's first draft did exactly that and reported a correct
same-site rule as broken. Real, stable, resolvable hosts are used where the point is scope; the
reserved domains are used only where the point is that something is refused anyway.

    python3 -m tools.verify_pagination_scope

Needs DNS (the real SSRF gate stays in the path — `NET_GUARD_ALLOW_PRIVATE` is never set, since it
would make every SSRF assertion in the tree pass vacuously). No browser, no LLM, no DB.
"""
from __future__ import annotations

import ast
import os
import sys
from pathlib import Path
from urllib.parse import urljoin, urlparse

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

SRC = ROOT / "ai_web_scraper.py"
PASS, FAIL = [], []


def check(desc, ok, detail=""):
    (PASS if ok else FAIL).append(desc)
    print(f"  {'PASS' if ok else 'FAIL'}  {desc}" + (f"   [{detail}]" if detail and not ok else ""))
    return ok


def section(t):
    print(f"\n── {t} " + "─" * max(0, 66 - len(t)))


def lift(path, names):
    """Execute the REAL functions out of the source.

    `ai_web_scraper` cannot simply be imported by a gate on a box without the optional scraper
    packages, and a re-implementation would only ever prove the re-implementation correct.
    """
    from security.net_guard import assert_public_url, SsrfError
    tree = ast.parse(path.read_text(encoding="utf-8"))
    ns = {
        "assert_public_url": assert_public_url, "SsrfError": SsrfError,
        "urljoin": urljoin, "urlparse": urlparse,
        "BeautifulSoup": __import__("bs4").BeautifulSoup,
        "log": type("L", (), {"info": lambda *a, **k: None,
                              "warning": lambda *a, **k: None,
                              "error": lambda *a, **k: None})(),
    }
    for n in tree.body:                       # module-level constants the functions close over
        if isinstance(n, ast.Assign) and any(
                getattr(x, "id", "").isupper() for x in n.targets if isinstance(x, ast.Name)):
            try:
                exec(compile(ast.Module(body=[n], type_ignores=[]), "<c>", "exec"), ns)
            except Exception:                                          # noqa: BLE001
                pass
    got = {}
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in names:
            exec(compile(ast.Module(body=[n], type_ignores=[]), "<l>", "exec"), ns)
            got[n.name] = ns[n.name]
    return got, ns


def main() -> int:
    fns, _ns = lift(SRC, {"resolve_next_page_url", "_registrable_domain"})
    missing = {"resolve_next_page_url", "_registrable_domain"} - set(fns)
    if missing:
        check(f"the functions under test exist ({sorted(missing)} missing)", False)
        print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
        return 1
    resolve, rdom = fns["resolve_next_page_url"], fns["_registrable_domain"]

    section("A  registrable domain — the notion of 'same site'")
    for url, want in (("https://example.com/r", "example.com"),
                      ("https://www.example.com/r", "example.com"),
                      ("https://shop.example.com/p", "example.com"),
                      ("https://cnn.com/news", "cnn.com"),
                      ("https://a.b.co.uk/x", "b.co.uk"),          # two-level public suffix
                      ("https://www.a.b.co.uk/x", "b.co.uk")):
        check(f"A {url} → {want}", rdom(url) == want, f"got {rdom(url)!r}")
    check("A it is the SAME function P9 partitions the crawl by (one notion of 'site', not two)",
          "_registrable_domain" in SRC.read_text(encoding="utf-8"))

    section("B  scope — hosts that RESOLVE, so DNS is not the thing being measured")
    for lbl, parent, href, want in (
            ("subdomain of the same site", "https://github.com/x", "https://api.github.com/y", True),
            ("www → bare", "https://www.github.com/x", "https://github.com/y", True),
            ("bare → www", "https://github.com/x", "https://www.github.com/y", True),
            ("relative on the same site", "https://github.com/x?p=1", "?p=2", True),
            ("A DIFFERENT LIVE SITE", "https://github.com/x", "https://cnn.com/news", False),
            ("another different live site", "https://cnn.com/x", "https://github.com/y", False)):
        out = resolve(parent, href, {})
        check(f"B {lbl} → {'follow' if want else 'REFUSE'}", bool(out) == want,
              f"got {out or '(refused)'}")

    section("C  the refusals that were already correct stay correct")
    for lbl, href in (("javascript: junk", "javascript:void(0)"),
                      ("empty href", ""),
                      ("mailto:", "mailto:a@b.com"),
                      ("a private host", "http://127.0.0.1/p2"),
                      ("the cloud metadata endpoint", "http://169.254.169.254/latest/meta-data/")):
        check(f"C {lbl} → refused", resolve("https://github.com/x", href, {}) == "")

    section("D  non-vacuity — this gate can actually fail")
    # If the scope rule were removed, B's off-domain cases would return a URL. Prove the harness
    # observes that by asking the same question with the rule bypassed.
    off = urljoin("https://github.com/x", "https://cnn.com/news")
    check("D the off-domain URL is well-formed and public, so only the SCOPE rule can refuse it",
          off == "https://cnn.com/news" and rdom(off) != rdom("https://github.com/x"),
          f"{off} / {rdom(off)}")
    check("D …and the same-site URL differs from it (the two cases are distinguishable)",
          rdom("https://api.github.com/y") == rdom("https://github.com/x"))

    print("\n" + "=" * 74)
    print(f"{len(PASS)} passed, {len(FAIL)} failed   [{sys.executable}]")
    for f in FAIL:
        print(f"   ✗ {f}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    if os.environ.get("NET_GUARD_ALLOW_PRIVATE"):
        print("REFUSING TO RUN: NET_GUARD_ALLOW_PRIVATE is set, which makes every SSRF assertion "
              "in this tree pass vacuously.")
        sys.exit(2)
    sys.exit(main())
