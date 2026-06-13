"""Deterministic tests for the web-search route — runnable with NO network and NO model:
    python3 -m webtool.tests
Covers the tricky internal-vs-external routing calls + the tool plumbing (favicon/domain
derivation, result shaping, tool schemas). The LLM is the real router at runtime; route_hint is
the inspectable mirror of its decision rule, so these lock the intended leanings.
"""
import sys

from . import providers
from .prompt import route_hint
from .search import domain_of, favicon_for, _clip
from .agent import _fmt_search, _parse_args


def _check(name, cond, detail=""):
    mark = "PASS" if cond else "FAIL"
    print(f"  [{mark}] {name}" + (f" — {detail}" if detail and not cond else ""))
    return bool(cond)


def test_routing():
    print("routing (internal graph vs external web):")
    # (query, expected lean)  — the 5 tricky deliverable cases + a few guards
    cases = [
        ("our checkout error rate", "graph"),
        ("latest Stripe API changes", "web"),
        ("how does our error rate compare to industry", "hybrid"),
        ("what is a knowledge graph", "web"),
        ("show me our top error", "graph"),
        # guards
        ("how many failed Stripe charges last week", "graph"),   # THEIR data, tool-name ≠ web
        ("what's the newest model from OpenAI in 2026", "web"),
        ("our latest deploys", "graph"),                         # possessive + time stays internal
        ("Datadog pricing vs Grafana", "web"),                   # external comparison about vendors
        ("why are our checkouts dropping", "graph"),             # internal causal (router → investigation)
    ]
    ok = True
    for q, want in cases:
        got = route_hint(q)
        ok &= _check(f"{q!r} → {got['lean']} (want {want})  [{got['signal']}]",
                     got["lean"] == want, f"got {got['lean']}")
    return ok


def test_helpers():
    print("helpers (domain / favicon / clip):")
    ok = True
    ok &= _check("domain strips www", domain_of("https://www.stripe.com/docs") == "stripe.com")
    ok &= _check("domain of bare", domain_of("https://news.ycombinator.com/x") == "news.ycombinator.com")
    ok &= _check("favicon templated", "stripe.com" in favicon_for("https://stripe.com/x"))
    ok &= _check("clip adds ellipsis", _clip("a" * 50, 10).endswith("…") and len(_clip("a" * 50, 10)) == 10)
    ok &= _check("clip leaves short", _clip("short", 50) == "short")
    return ok


def test_schemas():
    print("tool schemas (provider-agnostic catalog):")
    ok = True
    names = providers.tool_names()
    ok &= _check("web_search present", "web_search" in names)
    nv = providers.nvidia_tools()
    ok &= _check("nvidia tool is openai-shaped",
                 nv and nv[0]["type"] == "function" and nv[0]["function"]["name"] == "web_search")
    ok &= _check("nvidia required query",
                 "query" in nv[0]["function"]["parameters"]["required"])
    gm = providers.gemini_tools()
    ok &= _check("gemini decl has name+params",
                 gm and gm[0]["name"] == "web_search" and "parameters" in gm[0])
    return ok


def test_formatting():
    print("result formatting + arg parsing:")
    ok = True
    res = {"ok": True, "query": "x", "count": 1,
           "results": [{"title": "T", "url": "https://e.com/a", "snippet": "s", "domain": "e.com"}]}
    out = _fmt_search(res)
    ok &= _check("formats a result line", "[1] T — e.com" in out and "https://e.com/a" in out)
    miss = _fmt_search({"ok": False, "query": "x", "results": [], "error": "boom"})
    ok &= _check("no-result tells model not to fabricate", "Do NOT fabricate" in miss)
    ok &= _check("parse args json", _parse_args('{"query":"hi"}') == {"query": "hi"})
    ok &= _check("parse args bad → {}", _parse_args("not json") == {})
    ok &= _check("parse args dict passthrough", _parse_args({"a": 1}) == {"a": 1})
    return ok


def main():
    print("=== webtool tests ===")
    results = [test_routing(), test_helpers(), test_schemas(), test_formatting()]
    passed = all(results)
    print(f"\n{'ALL PASS' if passed else 'FAILURES PRESENT'}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
