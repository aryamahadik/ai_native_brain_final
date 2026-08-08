"""Gate: P9 — bounded intra-run concurrency. Written from `docs/SCRAPER_P9_DESIGN.md`.

WHY THIS GATE EXISTS — the design document opens by saying "the obvious implementation of this
phase is wrong in three separate ways, and each of them fails silently". Every one of those three
produces a run that logs success:

  1. one browser, many workers  → worker A's `page_source` returns worker B's page, and the wrong
                                  content lands in the KG attributed to the right URL
  2. shared cursor              → "insert at cursor+1" inserts into another worker's work, and the
                                  pagination ordering that duplicate detection depends on is lost
  3. concurrency inside ONE domain → four tabs, one `cf_clearance`, one IP: the documented Cloudflare
                                  abuse pattern, which revokes the clearance P6 exists to earn

None of the three raises. So this gate asserts the SHAPES that make them impossible, because the
shapes are the only part a static check can see.

⚠️ THIS GATE WAS WRITTEN FROM THE DESIGN, NOT FROM THE IMPLEMENTATION, DELIBERATELY. If it and the
code disagree, that disagreement is the product — do not "fix" the gate by reading the code and
encoding whatever it happens to do. That produces a gate that can only ever confirm the code, which
is the failure mode §0bw records (a check must report the coverage of its own model) and the one
`verify_tier_parity` re-earned (a checker that was wrong about live code and reported it unwired).

Run:  python3 -m tools.verify_p9_concurrency [path/to/ai_web_scraper.py]
      python3 -m tools.verify_p9_concurrency --self-test

`--self-test` runs the gate against an EMBEDDED design-conformant reference module and asserts it
comes back clean. That is not decoration: a gate nobody can satisfy is exactly as broken as one that
always passes, and without this there is no way to tell "P9 is unimplemented" from "this gate is
unsatisfiable". It is also the baseline every mutation test is applied to.

No network, no DB, no browser, no LLM. Pure AST over the source plus one lift-and-execute of the
worker-count knob, so it is interpreter-independent (C12) and cannot be fooled by an import that
happens to be absent.

⚠️ NEVER `import ai_web_scraper` from a gate — its module body calls `sys.exit(1)` when
`selenium_driverless` is missing, so the gate would die with no output and no failure report.
"""
from __future__ import annotations

import ast
import os
import sys

DEFAULT_SRC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                           "ai_web_scraper.py")

# ---------------------------------------------------------------------------------------------
# THE CONTRACT. Every name below is quoted verbatim by docs/SCRAPER_P9_DESIGN.md — this list is
# the DESIGN, not a mirror of the code, which is why a rename in the implementation must show up
# here as a RED line for a human to adjudicate rather than being silently absorbed.
# ---------------------------------------------------------------------------------------------
COORDINATOR = "scrape_multiple_urls_to_file"

# design §"What the loop actually is today" — the six order-sensitive structures, split by the
# design's own verdict on each: four are per-domain (single-owner, NO lock), two are genuinely
# shared (locked).
PER_DOMAIN_STATE = ("domain_items_seen", "parent_page_count", "domain_pagination_cache",
                    "bypassed_domains")
SHARED_STATE = ("_pages_processed", "scraped_urls")
PAGE_CEILING = "SCRAPER_MAX_TOTAL_PAGES"      # what the page counter is checked against
CLOCK_BUDGET = "SCRAPER_MAX_RUN_SECONDS"      # the wall clock, guarded in the same section

# design §"The admission gate is not optional"
KNOBS = {"SCRAPER_WORKERS": "2", "SCRAPER_WORKER_MIN_FREE_MB": "2048", "SCRAPER_TAB_MAX_MB": None}

# design §3 — the URL-level collections a concurrent dispatch must NEVER fan out over.
URL_QUEUE_NAMES = ("urls", "pending_urls", "pending", "url_list", "failed_urls", "scraped_urls",
                   "seed_urls", "all_urls")
# A host derivation, for proving the partition is BUILT by host rather than merely NAMED that way.
# (There is deliberately no "looks domain-ish" name list: an earlier cut of G1.4 demanded a
# domain-marked iterable and rejected a bounded worker POOL, whose iterable is a worker index.
# What the partition is called proves nothing; how it is keyed proves everything.)
HOST_DERIVERS = ("netloc", "hostname", "urlparse", "_domain_of", "registrable_domain", "_host_of")
# design §1: "the tab must be created and disposed by the worker that owns it"
TAB_MARKERS = ("new_target", "new_window", "new_page", "new_context", "get_target",
               "new_session", "create_target")


def _tab_ish(names) -> list:
    """Called names that look like tab acquisition.

    ⚠️ TOKEN match, not substring: `tab` is a substring of `table`, and a `_render_table` helper
    inside a worker would otherwise satisfy the tab-per-worker check on its own.
    """
    out = []
    for n in names:
        toks = [t for t in str(n).lower().replace(".", "_").split("_") if t]
        if "tab" in toks or "tabs" in toks or any(m in str(n).lower() for m in TAB_MARKERS):
            out.append(n)
    return sorted(out)
# A memory MEASUREMENT — the design says admission is gated on measured free memory, not a
# constant. ⚠️ These are PRIMITIVES only. A wrapper NAME (`_free_memory_mb`, `free_mb`) is not
# evidence of measurement: a mutation that replaced such a function's whole body with
# `return 999999` left the name intact and sailed through a check that matched on names.
MEM_PRIMITIVES = ("virtual_memory", "sysconf", "vm_stat", "getloadavg", "disk_usage", "sysctl",
                  "sysinfo")
MEM_FILES = ("/proc/meminfo",)   # the stdlib Linux path: a read, not a call, so matched in source
LOGGERS = ("_add_log", "log", "logger", "print", "info", "warning", "warn", "error", "debug")
# ⚠️ `to_thread`/`_to_thread` is DELIBERATELY NOT a dispatcher. It offloads ONE blocking call to a
# thread; it creates no fan-out. Listing it here made this gate resolve `_to_thread` itself — and
# `ai_filter_urls`, which is merely handed to it as an argument — as "workers", and then report the
# real workers as missing. Being right about the arguments-are-calls rule (`_referenced_names`) and
# wrong about which calls are DISPATCHES produces exactly the confident-nonsense a gate must not.
DISPATCHERS = ("gather", "create_task", "ensure_future", "wait", "as_completed", "TaskGroup")
MUTATORS = ("add", "update", "setdefault", "pop", "discard", "remove", "append", "insert",
            "extend", "clear")


# ---------------------------------------------------------------------------------------------
# AST helpers
# ---------------------------------------------------------------------------------------------
def _functions(tree):
    return [n for n in ast.walk(tree) if isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef))]


def _find_fn(tree, name):
    for n in _functions(tree):
        if n.name == name:
            return n
    return None


def _nested_defs(fn):
    """Function definitions lexically inside `fn` (at any depth), excluding `fn` itself."""
    return [n for n in ast.walk(fn)
            if isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef)) and n is not fn]


def _own_nodes(fn):
    """Nodes belonging to `fn` ITSELF — nested function bodies excluded.

    This is the primitive behind every "which function owns this mutation" claim. Without it,
    `ast.walk(coordinator)` attributes a nested worker's every statement to the coordinator, and
    the single-owner check for the per-domain state becomes unfalsifiable.
    """
    out = []

    def rec(n, top=False):
        if not top and isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef, ast.Lambda)):
            return                      # a nested scope: not this function's own body
        out.append(n)
        for c in ast.iter_child_nodes(n):
            rec(c)

    rec(fn, top=True)
    return out


def _ancestors(root):
    """{id(child): parent} over the whole subtree — the backbone of every containment claim.

    Containment ("is this comparison inside a critical section?") is a real control-flow property.
    Line numbers are NOT: a gate in this repo keyed on `line > 300` and produced a false alarm the
    moment unrelated code was inserted above it.
    """
    parent = {}
    for n in ast.walk(root):
        for c in ast.iter_child_nodes(n):
            parent[id(c)] = n
    return parent


def _enclosed_by(node, parent_map, pred, stop_at_def=True):
    """Walk up from `node`; return the first ancestor satisfying `pred`, else None.

    ⚠️ `stop_at_def` stops the walk at a function boundary, and it is load-bearing rather than
    tidy. A worker DEFINED inside `async with lock:` is lexically inside a critical section but
    RUNS long after the lock is released — so a purely lexical containment test would report the
    single most dangerous shape here (an unguarded counter in a worker) as guarded.
    """
    cur = parent_map.get(id(node))
    while cur is not None:
        if pred(cur):
            return cur
        if stop_at_def and isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            return None
        cur = parent_map.get(id(cur))
    return None


def _referenced_names(node):
    """Every callable name reachable inside `node`, INCLUDING callables passed as ARGUMENTS.

    ⚠️ `_to_thread(fn, ...)` and `run_in_executor(None, partial(fn, ...))` invoke `fn` without it
    ever appearing as `Call.func`. A checker in this repo missed exactly that and reported live
    code as unwired — the checker was wrong, not the code. This scraper's own cheap tier is
    reached as `_to_thread(_clearance.fetch, url)`, so this is not hypothetical.
    """
    out = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            f = n.func
            if isinstance(f, ast.Name):
                out.add(f.id)
            elif isinstance(f, ast.Attribute):
                out.add(f.attr)
            for a in list(n.args) + [k.value for k in n.keywords]:
                if isinstance(a, ast.Name):
                    out.add(a.id)
                elif isinstance(a, ast.Attribute):
                    out.add(a.attr)
    return out


def _called_funcs(node):
    """ONLY the names in callee position — deliberately NOT the arguments-count-as-calls rule.

    ⚠️ The two rules answer different questions and must not be swapped. `_referenced_names` is
    right for "is this capability WIRED", where `_to_thread(fn, …)` really does invoke `fn`. It is
    wrong for "does this worker ACQUIRE a tab", because `scrape_and_extract(url, tab=tab)` merely
    PASSES one — and a mutation that deleted the acquisition (`tab = await driver.new_target()` →
    `tab = driver`) stayed green on the argument alone.
    """
    out = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            f = n.func
            if isinstance(f, ast.Name):
                out.add(f.id)
            elif isinstance(f, ast.Attribute):
                out.add(f.attr)
    return out


def _all_names(node):
    out = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Name):
            out.add(n.id)
        elif isinstance(n, ast.Attribute):
            out.add(n.attr)
    return out


def _stores(node, name):
    """Every node in `node` that MUTATES `name` — assignment, augmented assignment, subscript
    store, or a mutating method call on it. Returns the statement/call nodes."""
    hits = []
    for n in ast.walk(node):
        if isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            tgts = n.targets if isinstance(n, ast.Assign) else [n.target]
            for t in tgts:
                base = t
                while isinstance(base, (ast.Subscript, ast.Attribute)):
                    base = base.value
                if isinstance(base, ast.Name) and base.id == name:
                    hits.append(n)
        elif isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute):
            if n.func.attr in MUTATORS and isinstance(n.func.value, ast.Name) \
                    and n.func.value.id == name:
                hits.append(n)
    return hits


def _seg(src_lines, node):
    try:
        return ast.get_source_segment("\n".join(src_lines), node) or ""
    except Exception:
        return ""


def _marked(text, markers):
    t = (text or "").lower()
    return sorted({m for m in markers if m in t})


# ---------------------------------------------------------------------------------------------
# dispatch discovery
# ---------------------------------------------------------------------------------------------
def _dispatch_calls(coord):
    """Concurrent-dispatch sites anywhere inside the coordinator (nested workers included)."""
    out = []
    for n in ast.walk(coord):
        if isinstance(n, ast.Call):
            f = n.func
            nm = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
            if nm in DISPATCHERS:
                out.append((nm, n))
    return out


def _worker_calls(coord, worker_names):
    """Every Call node inside the coordinator that invokes one of `worker_names`."""
    out = []
    for n in ast.walk(coord):
        if isinstance(n, ast.Call):
            f = n.func
            nm = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
            if nm in worker_names:
                out.append(n)
    return out


def _producing_iterable(node, parent_map, lines):
    """Source of the iterable of the innermost comprehension / for-loop producing `node`.

    This is how "partition by DOMAIN, not by URL" becomes a structural claim instead of a naming
    one. Both shapes reduce to the same question — what is being iterated to make one unit of
    concurrent work?

        gather(*[w(d, q) for d, q in by_domain.items()])   → "by_domain.items()"   ✓
        for domain, seeds in by_domain.items(): t.append(w(domain, seeds))
                                                           → "by_domain.items()"   ✓
        gather(*[w(u) for u in pending_urls])              → "pending_urls"        ✗ forbidden
    """
    def _innermost(expr):
        # ⚠️ Resolve a comprehension down to what it actually walks. `for x in [(u, parts) for u
        # in urls]` IS per-URL fan-out, but its outer source text is a comprehension, so a check
        # reading the outer text saw no URL collection and stayed green on the exact shape the
        # design forbids.
        while isinstance(expr, (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)) \
                and expr.generators:
            expr = expr.generators[0].iter
        return expr

    cur = parent_map.get(id(node))
    while cur is not None:
        if isinstance(cur, (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)):
            if cur.generators:
                return _seg(lines, _innermost(cur.generators[0].iter))
        if isinstance(cur, (ast.For, ast.AsyncFor)):
            return _seg(lines, _innermost(cur.iter))
        cur = parent_map.get(id(cur))
    return None


# ---------------------------------------------------------------------------------------------
# the gate
# ---------------------------------------------------------------------------------------------
def main(path: str = DEFAULT_SRC) -> int:
    src = open(path, encoding="utf-8").read()
    lines = src.splitlines()
    tree = ast.parse(src)

    ok = fail = 0
    notes = []

    def chk(label, cond, extra=""):
        nonlocal ok, fail
        print(("PASS  " if cond else "FAIL  ") + label + ("" if cond else f"   → {extra}"))
        ok += bool(cond)
        fail += (not cond)

    def inv(label, detail):
        """Inventory: something this gate looked at but cannot turn into a verdict. Printed rather
        than left silent, so the gate's blind spots are visible in its own output."""
        notes.append(f"      {label}: {detail}")

    print("=" * 92)
    print("P9 — bounded intra-run concurrency        [invariants from docs/SCRAPER_P9_DESIGN.md]")
    print("=" * 92)

    # -----------------------------------------------------------------------------------------
    # G0 — ANCHORS. If the gate cannot find what it is asserting about, that is a failure OF THE
    # GATE and is reported as one. No `or x is None` escape hatch anywhere below: a gate in this
    # repo passed vacuously last week for exactly that reason, and another reported 84 PASSes with
    # nothing under test.
    # -----------------------------------------------------------------------------------------
    print("\n-- G0  anchors (a missing anchor is RED, never green) --")
    coord = _find_fn(tree, COORDINATOR)
    chk(f"G0.1 coordinator {COORDINATOR}() exists", coord is not None, f"not found in {path}")
    if coord is None:
        print(f"\n0 passed, 1 failed   [{path}]")
        print("the coordinator this gate is entirely about does not exist; nothing else is checkable")
        return 1

    has_stopped = _find_fn(tree, "is_stopped") is not None
    has_driver = _find_fn(tree, "_get_driver") is not None
    chk("G0.2 is_stopped() exists (invariant 6 anchor)", has_stopped)
    chk("G0.3 _get_driver() exists (design: singleton connection)", has_driver)

    parent = _ancestors(coord)
    dispatches = _dispatch_calls(coord)

    # ---- worker resolution -------------------------------------------------------------------
    # Two sources, unioned, because both dispatch shapes are idiomatic and neither is "more
    # correct" than the other:
    #   (a) inline    gather(*[w(d, q) for d, q in by_domain.items()])  /  create_task(w(...))
    #   (b) collected coros.append(w(...))  ...  await gather(*coros)
    # (b) is invisible to a checker that only looks INSIDE the dispatch call — the first version of
    # this gate did exactly that and reported its own conformant reference as having no workers.
    # The rule that catches both: an `async def` CALLED but NOT awaited yields a coroutine object,
    # and the only thing you can do with one is hand it to the event loop.
    async_defs = {f.name: f for f in _functions(tree) if isinstance(f, ast.AsyncFunctionDef)}
    all_fn_names = {f.name for f in _functions(tree)}
    # An @asynccontextmanager is an async def that is CALLED un-awaited by construction
    # (`async with _worker_tab(...)`, or a manual `cm = _worker_tab(...); await cm.__aenter__()`).
    # It is a resource acquisition, never a dispatched unit of work — and without this exclusion
    # this gate resolved the tab helper itself as a "worker" and then complained that the tab
    # helper had no tab.
    ctx_mgrs = {f.name for f in _functions(tree)
                for d in f.decorator_list
                if "contextmanager" in (getattr(d, "id", "") or getattr(d, "attr", "") or "")}
    worker_names = set()
    for n in ast.walk(coord):
        if not isinstance(n, ast.Call):
            continue
        f = n.func
        nm = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
        if nm not in async_defs or nm == COORDINATOR or nm in ctx_mgrs:
            continue
        # ⚠️ AWAITED ANYWHERE UP THE EXPRESSION, not just as the immediate parent.
        # `await asyncio.wait_for(_to_thread(fn, ...), timeout=…)` awaits a SINGLE coroutine
        # through a wrapper; reading only the immediate parent called it a dispatched worker.
        if _enclosed_by(n, parent, lambda a: isinstance(a, ast.Await)) is not None:
            continue
        if isinstance(parent.get(id(n)), ast.withitem):
            continue
        worker_names.add(nm)
    for _kind, call in dispatches:                      # (a) functions CALLED inside a dispatcher
        for sub in ast.walk(call):
            if not isinstance(sub, ast.Call):
                continue
            f = sub.func
            nm = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
            # ⚠️ CALLED, not merely named. A bare Name argument inside a dispatcher is a list of
            # coroutines or a plain value, not a worker — and treating names-as-workers here is
            # what made this gate pick up a function that was only being passed to a thread helper.
            if nm and nm in all_fn_names and nm not in DISPATCHERS and nm != COORDINATOR:
                worker_names.add(nm)
    workers = [f for f in _functions(tree) if f.name in worker_names]

    # THE CRAWL SCOPE: coordinator + its nested defs + any resolved worker. Every later check is
    # scoped to this and NOT to the coordinator alone — a worker may legitimately be a module-level
    # function, in which case the coordinator's subtree contains none of the crawl's real work.
    crawl_scope = [coord] + _nested_defs(coord) + [w for w in workers if w is not coord]
    scope_names = set()
    for fn in crawl_scope:
        scope_names |= _all_names(fn)
    for nm in PER_DOMAIN_STATE + SHARED_STATE:
        chk(f"G0.4 design-named state present in the crawl scope: {nm}", nm in scope_names,
            "the design's own state table names it; a rename must be adjudicated, not absorbed")

    # -----------------------------------------------------------------------------------------
    # G1 — INVARIANT 1: partition by DOMAIN, never by URL.
    # design §3: "Concurrency against ONE domain is the documented abuse pattern ... URL-level
    # parallelism aims our concurrency exactly where it does the most harm".
    # -----------------------------------------------------------------------------------------
    print("\n-- G1  invariant 1: the unit of concurrency is a DOMAIN --")

    chk("G1.1 the coordinator dispatches concurrent work at all",
        bool(dispatches), "no gather/create_task/TaskGroup in the coordinator — P9 not implemented")

    # The partition must be BUILT by host: a grouping whose KEY derives from the URL's host.
    # ⚠️ Keys must contain a host DERIVATION, so a dict that merely has "by_domain" as a STRING
    # key (the P10 dedup stats in this very file do) cannot satisfy it.
    # ⚠️ Searched in the coordinator AND in every module function the coordinator calls: factoring
    # the partition into a testable helper is BETTER than inlining it, and a gate that only looked
    # at the coordinator's own body would punish the better shape.
    coord_calls = _referenced_names(coord)
    helper_fns = [f for f in _functions(tree) if f.name in coord_calls and f is not coord]
    grouping, part_seeds = [], set()
    for fn in [coord] + helper_fns:
        own = _own_nodes(fn)
        # ONE-HOP LOCAL TRACE. A real partitioner writes `key = _registrable_domain(entry[0])` and
        # then `groups[key] = []`, so the grouping KEY EXPRESSION contains no host deriver at all.
        # Demanding the derivation inline rejected the correctly-factored implementation while
        # accepting nothing better — the derivation is one assignment away, so follow it.
        host_vars = set()
        for n in own:
            if isinstance(n, ast.Assign) and _marked(_seg(lines, n.value), HOST_DERIVERS):
                for t in n.targets:
                    host_vars |= {s.id for s in ast.walk(t) if isinstance(s, ast.Name)}
        for n in own:
            key_src = container = None
            if isinstance(n, ast.Assign):
                for t in n.targets:
                    if isinstance(t, ast.Subscript):
                        key_src = _seg(lines, t.slice)
                        base = t.value
                        while isinstance(base, (ast.Subscript, ast.Attribute)):
                            base = base.value
                        container = getattr(base, "id", None)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) \
                    and n.func.attr in ("setdefault", "append") and n.args:
                key_src = _seg(lines, n.args[0])
                container = getattr(n.func.value, "id", None)
            if not key_src:
                continue
            keyed = _marked(key_src, HOST_DERIVERS) or (host_vars & set(
                key_src.replace(".", " ").replace("(", " ").replace(")", " ").split()))
            if keyed:
                grouping.append((fn.name, n.lineno, key_src.strip()[:48]))
                # The partition is reachable EITHER as the helper (its return value flows out) or,
                # when built inline, as the container dict itself.
                part_seeds.add(fn.name if fn is not coord else (container or fn.name))
    chk("G1.2 a host-keyed partition of the URL list is built (coordinator or a helper it calls)",
        bool(grouping),
        "no dict/setdefault keyed on a host derivation anywhere the coordinator reaches")
    if grouping:
        inv("G1.2 partition built by", grouping[:3])

    chk("G1.3 the dispatched worker resolves to a visible function definition",
        bool(workers), f"dispatch callees unresolved: {sorted(worker_names) or 'none found'}")

    # ---- what does one unit of concurrent work CONSUME? -------------------------------------
    # Two dispatch shapes are equally design-conformant and the gate must accept both, because the
    # design says only "N workers run N different domains concurrently" — not how they are handed out:
    #   (i)  coroutine-per-domain   gather(*[w(d, q) for d, q in by_domain.items()])
    #   (ii) bounded worker POOL    gather(*[w(i) for i in range(n)])  + each w pops a partition
    # (ii) fans out over a worker INDEX, so a check demanding a domain-marked iterable rejects it.
    # What actually matters is the same in both: the unit a worker takes is a DOMAIN PARTITION.
    part_aliases = set(part_seeds)
    for _ in range(4):                                   # transitive alias closure, coordinator scope
        grew = False
        for n in _own_nodes(coord):
            if isinstance(n, ast.Assign) and (part_aliases & _all_names(n.value)):
                for t in n.targets:
                    for sub in ast.walk(t):
                        if isinstance(sub, ast.Name) and sub.id not in part_aliases:
                            part_aliases.add(sub.id)
                            grew = True
        if not grew:
            break
    inv("G1.4 partition aliases traced", sorted(part_aliases) or "none")

    wcalls = _worker_calls(coord, worker_names)
    consumes = []
    for w in workers:
        via_body = bool(part_aliases & _all_names(w))
        via_iter = any((_producing_iterable(c, parent, lines) or "") and
                       (part_aliases & set((_producing_iterable(c, parent, lines) or "")
                                           .replace(".", " ").replace("(", " ").split()))
                       for c in wcalls
                       if (getattr(c.func, "id", None) or getattr(c.func, "attr", None)) == w.name)
        consumes.append((w.name, via_body or via_iter))
    chk("G1.4 each worker's unit of work is a DOMAIN PARTITION (consumed, or passed in)",
        bool(consumes) and all(v for _, v in consumes),
        f"workers not traceable to the partition: {[n for n, v in consumes if not v]}")

    # NEGATIVE — the specific forbidden shape, and it catches both dispatch styles.
    iters = [(c.lineno, _producing_iterable(c, parent, lines)) for c in wcalls]
    bad = [(l, i) for l, i in iters if i and
           any(u == i.strip() or i.strip().startswith(u + ".") or i.strip().startswith(u + "[")
               for u in URL_QUEUE_NAMES)]
    chk("G1.5 no concurrent unit is produced by fanning out over a URL collection", not bad,
        f"per-URL fan-out: {bad} — four tabs on one host share one cf_clearance and one IP")

    # NEGATIVE — the specific forbidden construct, scoped to the crawl.
    # ⚠️ SCOPE IS DELIBERATE AND MUST STAY. `gather_urls` and the search half both use
    # asyncio.Semaphore legitimately — they parallelise SEARCH QUERY VARIATIONS, not page fetches
    # of one host, so they are not what the design forbids. A module-wide check here would be a
    # permanent false alarm, which is how a gate stops being read.
    sem_hits = []
    for fn in crawl_scope:
        for n in ast.walk(fn):
            if isinstance(n, ast.Call):
                f = n.func
                if getattr(f, "attr", None) == "Semaphore" or getattr(f, "id", None) == "Semaphore":
                    sem_hits.append((fn.name, n.lineno))
    chk("G1.6 no Semaphore throttling URL-level fan-out inside the crawl scope",
        not sem_hits, f"{sem_hits} — the design forbids per-URL parallelism, not per-domain")
    inv("G1.6 scope", "coordinator + resolved workers ONLY; gather_urls/search Semaphores are "
                      "out of scope by design (they fan out over query variations, not pages)")

    # design §1: a tab per worker, created and disposed by the worker that owns it.
    if workers:
        for w in workers:
            found = _tab_ish(_called_funcs(w))
            chk(f"G1.7 worker {w.name}() takes its own browser tab", bool(found),
                "no tab acquisition; two coroutines on ONE target interleave navigations and one "
                "worker's page_source returns another worker's page, silently")
            if found:
                inv(f"G1.7 {w.name} tab calls", found)
    else:
        chk("G1.7 worker takes its own browser tab", False,
            "anchor missing: no worker function resolved (see G1.3)")
    inv("G1.7 strength", "HEURISTIC — proves a tab acquisition is present, NOT that the tab is "
                         "owned/disposed by that worker or that the singleton is never navigated")

    # -----------------------------------------------------------------------------------------
    # G2 — INVARIANT 2: per-domain state is SINGLE-OWNER.
    # design: "every per-domain structure above is touched by exactly one worker, so it needs no
    # lock and keeps its ordering semantics unchanged".
    # -----------------------------------------------------------------------------------------
    print("\n-- G2  invariant 2: per-domain state is single-owner (and therefore unlocked) --")
    for nm in PER_DOMAIN_STATE:
        owners = set()
        for fn in crawl_scope:
            own = {id(n) for n in _own_nodes(fn)}
            if any(id(h) in own for h in _stores(fn, nm)):
                owners.add(fn.name)
        chk(f"G2.1 {nm}: mutated by at most one function", len(owners) <= 1,
            f"mutated by {sorted(owners)} — shared across workers, or shared-and-locked")

    # ⚠️ THE FALSIFIABLE FORM OF "needs no lock" IS NOT "never appears inside one".
    # A correct implementation puts the `scraped_urls` test-and-claim in a critical section, and a
    # per-domain counter updated in the SAME branch rides along inside it. That is incidental, not
    # a guard, and failing it would push the code to split one atomic branch into two — strictly
    # worse. What the design's claim actually forbids is a critical section that exists FOR the
    # per-domain state: one that touches per-domain names and no shared state at all.
    dedicated = []
    for fn in crawl_scope:
        own = {id(n) for n in _own_nodes(fn)}
        for w in [n for n in ast.walk(fn)
                  if isinstance(n, (ast.With, ast.AsyncWith)) and id(n) in own]:
            ctx = _seg(lines, w.items[0].context_expr) if w.items else ""
            if not _marked(ctx, ("lock", "sem", "mutex")):
                continue
            body = ast.Module(body=list(w.body), type_ignores=[])
            names = _all_names(body)
            touches_pd = sorted(set(PER_DOMAIN_STATE) & names)
            touches_shared = bool(set(SHARED_STATE) & names) or PAGE_CEILING in names \
                or CLOCK_BUDGET in names
            if touches_pd and not touches_shared:
                dedicated.append((fn.name, w.lineno, touches_pd))
    chk("G2.2 no critical section exists solely to guard per-domain state", not dedicated,
        f"{dedicated} — locking per-domain state means it is NOT partitioned by domain")
    inv("G2.1 strength",
        "proves ONE MUTATING FUNCTION. Where every worker calls one shared queue-runner that is "
        "weaker than ONE MUTATING WORKER: safety then rests on the dict's KEYS being domain-"
        "disjoint, which no static check can prove. Read it as a shape guard, not a race proof.")

    # -----------------------------------------------------------------------------------------
    # G3 — INVARIANT 3: genuinely shared state IS locked, and check-and-increment is ONE section.
    # design table: "`_pages_processed`, wall clock | one asyncio.Lock; check-and-increment
    # together, never separately".
    # -----------------------------------------------------------------------------------------
    print("\n-- G3  invariant 3: shared state under one lock; check+increment atomic --")
    lock_created = [(fn.name, n.lineno) for fn in crawl_scope for n in ast.walk(fn)
                    if isinstance(n, ast.Call) and getattr(n.func, "attr", None) == "Lock"]
    chk("G3.1 an asyncio.Lock is created in the crawl scope", bool(lock_created),
        "no Lock — the shared page ceiling and scraped_urls have no guard")

    # ⚠️ Scoped to the CRAWL SCOPE, not to the coordinator. The counter is incremented by the
    # WORKER, and when the worker is a module-level function none of this is inside the
    # coordinator's subtree — an earlier version searched `coord` only and reported its own
    # conformant reference as having no critical section at all.
    crits = [(fn, n) for fn in crawl_scope for n in ast.walk(fn)
             if isinstance(n, (ast.AsyncWith, ast.With))]

    def _touches(node, name):
        """True if `node` reads or writes `name`, in EITHER of the two shapes a shared counter
        can take: a closed-over bare name (`nonlocal _pages_processed`) or a shared container
        (`ctx["_pages_processed"]`). The design mandates the guard, not the storage."""
        if name in _all_names(node):
            return True
        return name in (_seg(lines, node) or "")

    def _writes(node, name):
        for n in ast.walk(node):
            if isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                tgts = n.targets if isinstance(n, ast.Assign) else [n.target]
                if any(_touches(t, name) for t in tgts):
                    return True
        return False

    atomic = []
    for fn, w in crits:
        body = ast.Module(body=list(w.body), type_ignores=[])
        tests = any(isinstance(n, ast.Compare) and PAGE_CEILING in _all_names(n)
                    for n in ast.walk(body))
        if tests and _writes(body, "_pages_processed"):
            atomic.append((fn.name, w.lineno))
    chk("G3.2 the ceiling test and the increment share ONE critical section", bool(atomic),
        "check-then-increment as two sections lets every worker that trips the ceiling exceed it")

    # NEGATIVE — no ceiling test outside a critical section (that IS the check-then-increment race)
    stray = []
    for fn in crawl_scope:
        pm = _ancestors(fn)
        own = {id(n) for n in _own_nodes(fn)}
        for n in ast.walk(fn):
            if isinstance(n, ast.Compare) and PAGE_CEILING in _all_names(n) and id(n) in own:
                if _enclosed_by(n, pm, lambda a: isinstance(a, (ast.AsyncWith, ast.With))) is None:
                    stray.append((fn.name, n.lineno))
    chk("G3.3 no page-ceiling test outside a critical section", not stray, f"{stray}")

    clock = [(fn.name, w.lineno) for fn, w in crits
             if CLOCK_BUDGET in _all_names(ast.Module(body=list(w.body), type_ignores=[]))]
    chk("G3.4 the wall-clock budget is checked inside a critical section too", bool(clock),
        f"{CLOCK_BUDGET} never appears inside a with-block; the design pairs it with the counter")

    # scraped_urls: the design's stated purpose is "stops two domains crawling one mirrored URL",
    # which requires the membership test and the add to be ATOMIC, not merely both locked.
    su_mut = [(fn, n) for fn in crawl_scope for n in ast.walk(fn)
              if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
              and n.func.attr in ("add", "update", "discard", "remove")
              and _touches(n.func.value, "scraped_urls")]
    chk("G3.5 scraped_urls is mutated somewhere the gate can see", bool(su_mut),
        "no scraped_urls.add() found — cannot assert anything about its guard")
    if su_mut:
        pms = {id(fn): _ancestors(fn) for fn in crawl_scope}
        unlocked = [(fn.name, n.lineno) for fn, n in su_mut
                    if _enclosed_by(n, pms[id(fn)],
                                    lambda a: isinstance(a, (ast.AsyncWith, ast.With))) is None]
        chk("G3.6 every scraped_urls mutation is inside a critical section", not unlocked,
            f"{unlocked}")
    else:
        chk("G3.6 every scraped_urls mutation is inside a critical section", False,
            "anchor missing: no mutation found to check (see G3.5)")
    tst_add = []
    for fn, w in crits:
        body = ast.Module(body=list(w.body), type_ignores=[])
        has_test = any(isinstance(n, ast.Compare)
                       and any(isinstance(o, (ast.In, ast.NotIn)) for o in n.ops)
                       and _touches(n, "scraped_urls") for n in ast.walk(body))
        has_add = any(isinstance(n, ast.Call) and getattr(n.func, "attr", None) == "add"
                      and _touches(n.func.value, "scraped_urls") for n in ast.walk(body))
        if has_test and has_add:
            tst_add.append((fn.name, w.lineno))
    chk("G3.7 the scraped_urls membership test and its add are ONE section", bool(tst_add),
        "test-then-add across sections lets two domains both claim a mirrored URL — the exact "
        "thing the design says this lock exists to stop")

    # -----------------------------------------------------------------------------------------
    # G4 — INVARIANT 4: default 2, admission on MEASURED free memory, refusal LOGGED.
    # -----------------------------------------------------------------------------------------
    print("\n-- G4  invariant 4: small default, admission gated on measured memory --")
    mod_assigns = {}
    for n in tree.body:
        if isinstance(n, (ast.Assign, ast.AnnAssign)):
            tgts = n.targets if isinstance(n, ast.Assign) else [n.target]
            for t in tgts:
                if isinstance(t, ast.Name):
                    mod_assigns[t.id] = n

    for knob, default in KNOBS.items():
        node = mod_assigns.get(knob)
        chk(f"G4.1 {knob} is a module-level knob", node is not None,
            "not declared at module level, so it cannot be set from the environment")
        if node is not None and default is not None:
            # LIFT-AND-EXECUTE: parse claims are cheap and wrong; run the real statement.
            got_default = got_one = None
            try:
                ns = {"os": os}
                code = compile(ast.Module(body=[node], type_ignores=[]), "<knob>", "exec")
                saved = os.environ.pop(knob, None)
                try:
                    exec(code, ns)
                    got_default = ns.get(knob)
                    os.environ[knob] = "1"
                    ns2 = {"os": os}
                    exec(code, ns2)
                    got_one = ns2.get(knob)
                finally:
                    os.environ.pop(knob, None)
                    if saved is not None:
                        os.environ[knob] = saved
            except Exception as e:                                   # noqa: BLE001
                got_default = f"<exec failed: {e}>"
            chk(f"G4.2 {knob} defaults to {default} when unset (executed, not parsed)",
                str(got_default) == default, f"resolved to {got_default!r}")
            if knob == "SCRAPER_WORKERS":
                chk("G4.3 SCRAPER_WORKERS=1 resolves to 1 (invariant 5: the rollback path)",
                    str(got_one) == "1", f"resolved to {got_one!r}")

    # ⚠️ Reachability, not locality. The admission decision is properly a small helper, so the
    # probe is two hops from the coordinator; requiring the call to sit IN the coordinator would
    # punish the factored shape. Closure: crawl scope → what it calls → what those call.
    by_name = {f.name: f for f in _functions(tree)}
    reach, frontier = set(), set()
    for fn in crawl_scope:
        frontier |= _referenced_names(fn)
    for _ in range(3):
        reach |= frontier
        nxt = set()
        for nm in frontier:
            if nm in by_name:
                nxt |= _referenced_names(by_name[nm])
        frontier = nxt - reach
    mem_calls = _marked(" ".join(sorted(reach)), MEM_PRIMITIVES)
    mem_files = [f for f in MEM_FILES
                 if any(f in (_seg(lines, by_name[nm]) or "") for nm in reach if nm in by_name)]
    chk("G4.4 free memory is MEASURED by a real probe, not assumed",
        bool(mem_calls or mem_files),
        f"no measurement PRIMITIVE reachable from the crawl scope (a wrapper NAMED like one is "
        f"not evidence); module-wide sightings: {_marked(src, MEM_PRIMITIVES)}")
    if mem_calls or mem_files:
        inv("G4.4 primitives reachable", (mem_calls or []) + (mem_files or []))

    # The refusal must be OBSERVABLE. Two equally good shapes, and the gate accepts both:
    #   (a) the branch logs directly
    #   (b) the branch RETURNS a reason and the caller logs it on the failure path
    # (b) is the better factoring (the decision stays pure and testable), so a gate that demanded
    # (a) would push the code toward the worse one.
    refusal_seen = refusal_ok = False
    how = ""
    for fn in _functions(tree):
        for n in ast.walk(fn):
            if not (isinstance(n, ast.If) and "SCRAPER_WORKER_MIN_FREE_MB" in _all_names(n.test)):
                continue
            refusal_seen = True
            branch = ast.Module(body=list(n.body) + list(n.orelse), type_ignores=[])
            if _marked(" ".join(sorted(_referenced_names(branch))), LOGGERS):
                refusal_ok, how = True, f"logged in {fn.name}()"
                continue
            returns_reason = any(isinstance(r, ast.Return) and r.value is not None
                                 for r in ast.walk(branch))
            if not returns_reason:
                continue
            for caller in _functions(tree):              # (b) does a caller speak the reason?
                if fn.name not in _referenced_names(caller):
                    continue
                bound = set()
                for a in ast.walk(caller):
                    if isinstance(a, ast.Assign) and fn.name in _all_names(a.value):
                        for t in a.targets:
                            bound |= {s.id for s in ast.walk(t) if isinstance(s, ast.Name)}
                for a in ast.walk(caller):
                    if isinstance(a, ast.If) and (bound & _all_names(a.test)):
                        blk = ast.Module(body=list(a.body) + list(a.orelse), type_ignores=[])
                        if _marked(" ".join(sorted(_referenced_names(blk))), LOGGERS):
                            refusal_ok, how = True, f"returned by {fn.name}(), logged by {caller.name}()"
    chk("G4.5 the admission decision compares against SCRAPER_WORKER_MIN_FREE_MB", refusal_seen,
        "the knob exists but nothing branches on it")
    chk("G4.6 a refused worker is LOGGED", refusal_ok,
        "a silent refusal to admit a worker is indistinguishable from a slow crawl")
    if refusal_ok:
        inv("G4.6 refusal path", how)

    # -----------------------------------------------------------------------------------------
    # G5 — INVARIANT 5: concurrency is bounded BY the knob, so 1 reduces to sequential.
    # -----------------------------------------------------------------------------------------
    print("\n-- G5  invariant 5: SCRAPER_WORKERS bounds the dispatch (1 ⇒ sequential) --")
    aliases = {"SCRAPER_WORKERS"}
    for n in _own_nodes(coord):
        if isinstance(n, ast.Assign) and "SCRAPER_WORKERS" in _all_names(n.value):
            for t in n.targets:
                if isinstance(t, ast.Name):
                    aliases.add(t.id)
    chk("G5.1 the worker count is referenced inside the coordinator",
        bool(aliases & _all_names(coord)), f"aliases considered: {sorted(aliases)}")
    consulted = []
    for n in ast.walk(coord):
        if isinstance(n, ast.Compare) and (aliases & _all_names(n)):
            consulted.append(("compare", n.lineno))
        elif isinstance(n, ast.Call):
            for a in list(n.args) + [k.value for k in n.keywords]:
                if aliases & _all_names(a):
                    consulted.append((getattr(n.func, "attr", None)
                                      or getattr(n.func, "id", "?"), n.lineno))
        elif isinstance(n, ast.Subscript) and (aliases & _all_names(n.slice)):
            consulted.append(("slice", n.lineno))
    chk("G5.2 the worker count actually BOUNDS something (compare / slice / call arg)",
        bool(consulted), "read but never consulted — a knob that cannot change behaviour")
    inv("G5 strength", "proves concurrency is BOUNDED by the knob, so 1 ⇒ one unit ⇒ sequential. "
                       "Does NOT prove workers=1 is byte-identical to today's crawl — that needs a run.")

    # -----------------------------------------------------------------------------------------
    # G6 — INVARIANT 6: stop is consulted inside each worker's own loop.
    # -----------------------------------------------------------------------------------------
    print("\n-- G6  invariant 6: is_stopped() inside every crawl loop --")
    targets = workers if workers else [coord]
    if not workers:
        inv("G6 scope", "no worker function resolved; falling back to the coordinator, which is "
                        "the pre-P9 shape — this check is a REGRESSION guard here, not P9 evidence")
    for fn in targets:
        loops = [n for n in _own_nodes(fn) if isinstance(n, (ast.While, ast.For, ast.AsyncFor))]
        good = []
        for lp in loops:
            # ⚠️ The loop TEST counts, not only the body. `while _queue and not is_stopped():` is
            # evaluated every iteration and is if anything the better place for it — a gate that
            # only inspected `lp.body` called the correct shape a defect.
            parts = list(lp.body) + ([lp.test] if isinstance(lp, ast.While) else [])
            blob = " ".join(sorted(_referenced_names(
                ast.Module(body=[p for p in parts if isinstance(p, ast.stmt)], type_ignores=[]))))
            if isinstance(lp, ast.While):
                blob += " " + " ".join(sorted(_referenced_names(lp.test)))
            if "is_stopped" in blob.split():
                good.append(lp.lineno)
        chk(f"G6.1 {fn.name}(): a crawl loop consults is_stopped() (test or body)", bool(good),
            f"{len(loops)} loop(s), none checking stop — a coordinator parked in await cannot stop "
            f"a worker mid-domain")

    # -----------------------------------------------------------------------------------------
    if notes:
        print("\n-- inventory (looked at, not turned into a verdict) --")
        for n in notes:
            print(n)

    print(f"\n{ok} passed, {fail} failed   [{path}]")
    return 1 if fail else 0


# ---------------------------------------------------------------------------------------------
# A design-conformant reference module. Its ONLY job is to prove this gate is satisfiable and to
# give every mutation test a green baseline to break. It is intentionally not a real
# implementation and must never be imported by anything.
# ---------------------------------------------------------------------------------------------
_REFERENCE = '''
import asyncio, os, time
from urllib.parse import urlparse
import psutil

SCRAPER_WORKERS = int(os.getenv("SCRAPER_WORKERS", "2"))
SCRAPER_WORKER_MIN_FREE_MB = int(os.getenv("SCRAPER_WORKER_MIN_FREE_MB", "2048"))
SCRAPER_TAB_MAX_MB = int(os.getenv("SCRAPER_TAB_MAX_MB", "900"))
SCRAPER_MAX_TOTAL_PAGES = int(os.getenv("SCRAPER_MAX_TOTAL_PAGES", "500"))
SCRAPER_MAX_RUN_SECONDS = int(os.getenv("SCRAPER_MAX_RUN_SECONDS", "3600"))

def is_stopped(): return False
def _add_log(m): print(m)
async def _get_driver(): return None
def _free_memory_mb(): return psutil.virtual_memory().available / (1024 * 1024)
async def scrape_and_extract(url, tab=None): return ""

async def _domain_worker(domain, seeds, ctx):
    """One worker owns one domain and walks its queue sequentially."""
    domain_items_seen = {}
    parent_page_count = {}
    domain_pagination_cache = {}
    bypassed_domains = set()
    driver = await _get_driver()
    tab = await driver.new_target()
    pending_urls = list(seeds)
    cursor = 0
    try:
        while cursor < len(pending_urls):
            if is_stopped():
                _add_log("stop requested - worker exiting")
                break
            async with ctx["lock"]:
                if ctx["_pages_processed"] >= SCRAPER_MAX_TOTAL_PAGES:
                    _add_log("global page ceiling reached")
                    break
                if time.time() - ctx["start"] > SCRAPER_MAX_RUN_SECONDS:
                    _add_log("wall clock budget reached")
                    break
                ctx["_pages_processed"] += 1
            url, index, parent = pending_urls[cursor]
            if domain in bypassed_domains:
                pass
            domain_items_seen.setdefault(domain, set())
            parent_page_count[parent or url] = parent_page_count.get(parent or url, 0) + 1
            domain_pagination_cache.setdefault(domain, True)
            text = await scrape_and_extract(url, tab=tab)
            nxt = None
            if nxt:
                async with ctx["lock"]:
                    scraped_urls = ctx["scraped_urls"]
                    if nxt not in scraped_urls:
                        scraped_urls.add(nxt)
                        pending_urls.insert(cursor + 1, (nxt, index, parent or url))
            cursor += 1
    finally:
        await tab.close()

async def scrape_multiple_urls_to_file(urls, max_pages=1):
    # NOTE: the four per-domain structures are deliberately NOT declared here. Under P9 they belong
    # to the worker that owns the domain; a copy in the coordinator would be dead state that also
    # makes them two-owner, which is exactly what G2.1 exists to catch.
    _pages_processed = 0
    scraped_urls = set(urls)
    ctx = {"lock": asyncio.Lock(), "_pages_processed": _pages_processed,
           "scraped_urls": scraped_urls, "start": time.time()}

    by_domain = {}
    for i, url in enumerate(urls, 1):
        by_domain.setdefault(urlparse(url).netloc, []).append((url, i, None))

    admitted = []
    for domain, seeds in by_domain.items():
        if len(admitted) >= SCRAPER_WORKERS:
            await asyncio.gather(*admitted)
            admitted = []
        if _free_memory_mb() < SCRAPER_WORKER_MIN_FREE_MB:
            _add_log("worker not admitted: free memory below SCRAPER_WORKER_MIN_FREE_MB")
            await _domain_worker(domain, seeds, ctx)
            continue
        admitted.append(_domain_worker(domain, seeds, ctx))
    await asyncio.gather(*admitted)
    return {"pages": ctx["_pages_processed"]}
'''


def _self_test() -> int:
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix="_p9_ref.py", delete=False,
                                     encoding="utf-8") as fh:
        fh.write(_REFERENCE)
        p = fh.name
    try:
        rc = main(p)
    finally:
        os.unlink(p)
    print("\n" + "=" * 92)
    if rc == 0:
        print("SELF-TEST PASS — the gate is satisfiable by a design-conformant module.")
    else:
        print("SELF-TEST FAIL — the gate rejects its own reference. The GATE is broken, not P9.")
    print("=" * 92)
    return rc


if __name__ == "__main__":
    args = [a for a in sys.argv[1:]]
    if "--self-test" in args:
        sys.exit(_self_test())
    sys.exit(main(args[0] if args else DEFAULT_SRC))
