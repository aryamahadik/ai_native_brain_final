"""Gate: every scraper capability must reach BOTH entry points, via ONE shared implementation.

WHY THIS GATE EXISTS — a defect that has now recurred four times, silently, each time in the same
shape. `ai_web_scraper` has two ways to fetch a page:

    scrape()               the normal path
    bypass_and_extract()   the CAPTCHA/Cloudflare path — it navigates INDEPENDENTLY
                           (_ssrf_pin + _get_driver + .get) and never routes through scrape()

Four capabilities were added to the first and silently not the second:

    · extract_schema        (§0ca) — prompt-driven extraction produced the user's fields on normal
                            pages and the generic shape on challenged ones: a corrupted table that
                            is only wrong on the subset that happened to be blocked
    · exhaust  (P7)         — a challenged site with a load-more list yielded page 1
    · consent dismissal     — same
    · robots.txt (Track G)  — honoured a site's exclusion right up until that site put up a bot
                            wall, and then ignored it. Worse than not checking at all: the sites
                            we would ignore are exactly the ones that asked hardest to be left alone

A FIFTH near-miss came from a GATE rather than the code: P10's dedup-ordering check asserted "some
DEDUP_OVERLAP appears on an earlier line", which the bypass path's own copy satisfied for the
normal path too — so moving dedup to the wrong place stayed green.

The structural fix is that the logic lives in ONE function with TWO call sites. This gate asserts
that, and asserts the capability names are NOT re-inlined into either caller — because re-inlining
is precisely how they drifted apart in the first place.

Run:  python3 -m tools.verify_tier_parity [path/to/ai_web_scraper.py]

No network, no DB, no browser, no LLM. Pure AST over the source, so it is interpreter-independent
and cannot be fooled by an import that happens to be absent (C12).
"""
from __future__ import annotations

import ast
import os
import sys

# The two shared helpers, and the capability each is responsible for owning. Derived checks below
# read these names out of the source — this list is the CONTRACT, not a duplicate of the code.
SHARED = ("_robots_gate", "_post_navigation_stack")
ENTRY_POINTS = ("scrape", "bypass_and_extract")
CAPABILITIES = (
    "robots_allowed",           # Track G
    "crawl_delay_wait",         # Track G
    "dismiss",                  # P8 consent
    "exhaust",                  # P7
    "discover_list_endpoint",   # P7
    "remember",                 # P6 clearance harvest
)

DEFAULT_SRC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                           "ai_web_scraper.py")


def _functions(tree):
    return {n.name: n for n in ast.walk(tree)
            if isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef))}


def _called_names(node) -> set:
    """Every callable name reachable inside `node`.

    ⚠️ Includes callables passed as ARGUMENTS, not just direct calls. `_to_thread(fn, ...)` and
    `run_in_executor(None, partial(fn, ...))` invoke `fn` without it ever appearing as `fn(...)`.
    An earlier version of this check missed exactly that and reported two live tiers as unwired —
    the checker was wrong, not the code, and "fix the checker, not the code" is the whole lesson.
    """
    out = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            f = n.func
            if isinstance(f, ast.Name):
                out.add(f.id)
            elif isinstance(f, ast.Attribute):
                out.add(f.attr)
            for a in n.args:
                if isinstance(a, ast.Name):
                    out.add(a.id)
                elif isinstance(a, ast.Attribute):
                    out.add(a.attr)
    return out


def _first_call_line(node, name):
    """Line of the first REFERENCE to callable `name` inside `node`, or None.

    ⚠️ Counts a callable passed as an ARGUMENT, exactly like `_called_names`, and for a reason this
    gate learned the hard way: the cheap tier is invoked as `_to_thread(_clearance.fetch, url)`, so
    an earlier version that inspected only `ast.Call.func` never found `fetch`, returned None, and
    — because the ordering check had an `or is None` escape hatch — reported PASS while robots was
    moved BELOW the cheap tier. A mutation test caught it. Two lessons, both already in CLAUDE.md
    and both re-earned here: an ordering check whose anchor is missing must go RED, never green
    (§0bw: a check must report the coverage of its own model), and a missing measurement is not a
    passing measurement (C10).
    """
    best = None
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            f = n.func
            nm = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
            cands = [(nm, n.lineno)]
            for a in n.args:
                an = a.id if isinstance(a, ast.Name) else getattr(a, "attr", None)
                cands.append((an, n.lineno))
            for cn, ln in cands:
                if cn == name and (best is None or ln < best):
                    best = ln
    return best


def main(path: str = DEFAULT_SRC) -> int:
    src = open(path, encoding="utf-8").read()
    fns = _functions(ast.parse(src))

    ok = fail = 0

    def chk(label, cond, extra=""):
        nonlocal ok, fail
        print(("PASS  " if cond else "FAIL  ") + label + ("" if cond else f"   → {extra}"))
        ok += bool(cond)
        fail += (not cond)

    missing = [f for f in list(SHARED) + list(ENTRY_POINTS) if f not in fns]
    if missing:
        print(f"FAIL  the functions this gate is about do not exist: {missing}")
        print("\n0 passed, 1 failed")
        return 1

    calls = {name: _called_names(fns[name]) for name in list(SHARED) + list(ENTRY_POINTS)}
    shared_caps = set().union(*(calls[s] for s in SHARED))

    # 1. BOTH entry points must go through BOTH shared helpers.
    for helper in SHARED:
        for entry in ENTRY_POINTS:
            chk(f"{entry}() calls {helper}", helper in calls[entry], sorted(calls[entry]))

    # 2. Each capability lives in the shared stack and is NOT re-inlined in either caller.
    for cap in CAPABILITIES:
        chk(f"{cap}: owned by the shared stack", cap in shared_caps)
        for entry in ENTRY_POINTS:
            chk(f"{cap}: not re-inlined in {entry}()", cap not in calls[entry])

    # 3. ORDER inside bypass_and_extract. Placement is load-bearing, not cosmetic:
    #    robots must gate BEFORE any navigation, and the stack must run after the SSRF final-URL
    #    check (so a clearance is never harvested from a host the guard would reject) and BEFORE
    #    get_visible_text (so the thin-content gate and the extractor see the EXHAUSTED DOM, not
    #    page 1 of a load-more list).
    b = fns["bypass_and_extract"]
    l_rob = _first_call_line(b, "_robots_gate")
    l_nav = _first_call_line(b, "get")
    l_ssrf = _first_call_line(b, "_assert_final_url_public")
    l_pns = _first_call_line(b, "_post_navigation_stack")
    l_vis = _first_call_line(b, "get_visible_text")
    have = all(v is not None for v in (l_rob, l_nav, l_ssrf, l_pns, l_vis))
    chk("bypass: all five ordering anchors present", have,
        {"robots": l_rob, "nav": l_nav, "ssrf": l_ssrf, "stack": l_pns, "visible": l_vis})
    if have:
        chk("bypass: robots gates BEFORE the first navigation", l_rob < l_nav, f"{l_rob} vs {l_nav}")
        chk("bypass: stack runs AFTER the SSRF final-URL check", l_ssrf < l_pns, f"{l_ssrf} vs {l_pns}")
        chk("bypass: stack runs BEFORE get_visible_text", l_pns < l_vis, f"{l_pns} vs {l_vis}")

    # 4. scrape() must still gate robots before it fetches anything — including the cheap tier,
    #    which would otherwise let a domain that had earned a clearance skip robots entirely
    #    (the §0ca "one phase silently disabling another" interaction).
    s = fns["scrape"]
    s_rob = _first_call_line(s, "_robots_gate")
    s_cheap = _first_call_line(s, "fetch")
    s_drv = _first_call_line(s, "_get_driver")
    # NO `or is None` escape hatch on any of these. A missing anchor means this gate cannot see the
    # thing it is asserting about, which is a FAILURE of the gate, not a pass for the code.
    chk("scrape: all three ordering anchors present",
        all(v is not None for v in (s_rob, s_cheap, s_drv)),
        {"robots": s_rob, "cheap_tier": s_cheap, "driver": s_drv})
    if all(v is not None for v in (s_rob, s_cheap, s_drv)):
        chk("scrape: robots gates before the cheap tier", s_rob < s_cheap, f"{s_rob} vs {s_cheap}")
        chk("scrape: robots gates before the browser", s_rob < s_drv, f"{s_rob} vs {s_drv}")

    print(f"\n{ok} passed, {fail} failed   [{path}]")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC))
