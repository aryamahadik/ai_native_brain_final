"""END-TO-END: run the REAL extraction path twice and prove the second pass costs nothing.

    python3 -m tools.scraper_cache_e2e            # offline: a stubbed model seeds pass 1, $0.00
    python3 -m tools.scraper_cache_e2e --llm      # ⚠️ SPENDS MONEY: pass 1 is a real codestral call

⚠️ SYSTEM python3, NOT `.venv` — this IMPORTS `ai_web_scraper`, whose module body `sys.exit(1)`s
without `selenium_driverless`. That is the inverse of `tools/verify_scraper*.py`, which must never
import it (§0ca C3). `preflight()` names anything missing rather than dying at the import line.

WHAT THIS PROVES THAT THE GATE CANNOT. `verify_scraper_cache` drives `scraper_cache` directly and
asserts the wiring by AST; it never executes `process_html`, so it cannot show that the REAL prompt,
built from a REAL fixture with the REAL schema, produces a key that hits. Three passes do:

  pass 1  seed        — the model is called exactly once and the response is cached
  pass 2  REPLAY      — the model is BLOCKED. Success is only possible from cache, and the items
                        must be identical. `ModelGuard(block=True)` is enforcement, not prediction:
                        a miss RAISES instead of quietly costing money.
  pass 3  VARIANT     — same page, DIFFERENT extraction schema, model still blocked. This one MUST
                        fail. A cache that hits here is the silent-wrong-answer bug the variant key
                        exists to make unreachable, and a green pass 2 alone would not catch it.

Exit 0 pass · 1 failure · 3 skipped (missing dependencies).
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

_passed, _failed = 0, []


def check(label, cond, extra=""):
    global _passed
    if cond:
        _passed += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _failed.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))
    return bool(cond)


# A model-path fixture on purpose: `jsonld` / `nextdata` take the deterministic structured-first
# path (§0ca P2) and never reach the model at all, so caching them would prove nothing.
FIXTURE = os.environ.get("SCRAPE_CACHE_E2E_FIXTURE", "static_page1")
URL = f"https://reviews.example.com/{FIXTURE}"

_STUB = json.dumps({
    "page_type": "product_reviews",
    "overall_sentiment": "positive",
    "overall_confidence": 0.9,
    "items": [
        {"type": "review", "title": "Solid", "text": "Arrived on time and works exactly as "
         "described, would order again from this seller without hesitation.",
         "rating": 5.0, "scale": "5-star", "sentiment": "positive", "confidence": 0.95,
         "date": "2026-02-01", "time": None},
        {"type": "review", "title": "Mixed", "text": "The build quality is good but the setup "
         "instructions were confusing and support took four days to reply.",
         "rating": 3.0, "scale": "5-star", "sentiment": "neutral", "confidence": 0.8,
         "date": "2026-02-03", "time": None},
    ],
    "pagination": {"type": "none", "href": None, "has_link": False},
})

SCHEMA_A = None                                  # the generic extraction prompt
SCHEMA_B = {"item_name": "plan", "fields": [                      # a DIFFERENT prompt entirely
    {"name": "tier_name", "type": "string", "description": "the plan's name"},
    {"name": "monthly_price", "type": "number", "description": "price per month"}]}


class StubModel:
    """Pass 1 without spending anything: return a canned response and COUNT the calls.

    It replaces the same single entry point `ModelGuard` does, so pass 1 and pass 2 are hooked at
    exactly one place and neither can accidentally reach around the other.
    """

    def __init__(self, A, payload):
        self._A, self._payload, self.calls = A, payload, 0

    def __enter__(self):
        self._orig = self._A.generate_content_with_intelligent_fallback

        def shim(model=None, contents="", json_mode=False, job="unknown", **kw):
            self.calls += 1
            # Book a plausible cost so the SAVING reported on the replay is a real number rather
            # than a zero that happens to look like a hit.
            self._A._LLM_LAST.usage = (len(contents) // 4, len(self._payload) // 4, 0.00181)
            self._A.record_llm_usage(job, None, 0.0)
            return self._payload

        self._A.generate_content_with_intelligent_fallback = shim
        return self

    def __exit__(self, *exc):
        self._A.generate_content_with_intelligent_fallback = self._orig
        return False


def _items(raw):
    return (json.loads(raw) or {}).get("items") or []


def main(argv):
    use_llm = "--llm" in argv

    try:
        from tools.scraper_e2e import ModelBlocked, ModelGuard, preflight
    except Exception as e:                                            # noqa: BLE001
        print(f"SKIP  cannot import tools.scraper_e2e: {e}")
        return 3
    missing = preflight()
    if missing:
        print("SKIP  ai_web_scraper cannot be imported in this interpreter:")
        for m, fix in missing:
            print(f"        · {m:<24} {fix}")
        print(f"      interpreter: {sys.executable}  (prefix {sys.prefix})")
        print("      run under the SYSTEM python3, not .venv")
        return 3

    import ai_web_scraper as A                                        # noqa: E402
    import scraper_cache as SC                                        # noqa: E402
    from tools.fixtures.scraper import loader as L                    # noqa: E402

    print(f"interpreter : {sys.executable}   (prefix {sys.prefix})")
    print(f"fixture     : {FIXTURE}    mode: {'REAL MODEL (spends money)' if use_llm else 'stubbed model, $0.00'}")
    print(f"cache       : {SC.info()['path']}")

    # An ISOLATED store: this must never read or evict the developer's real cache, and a run that
    # passed only because of a warm entry from an earlier session would prove nothing.
    import tempfile
    tmp = tempfile.mkdtemp(prefix="scache_e2e_")
    SC._reset_for_tests(path=os.path.join(tmp, "e2e.sqlite3"), ttl_days=7, max_mb=512,
                        enabled_=True)
    A.reset_llm_ledger()
    html = L.load(FIXTURE)
    check("E2E the fixture loads", bool(html) and len(html) > 500, f"{len(html or '')} chars")

    # ── PASS 1 — seed ────────────────────────────────────────────────────────────
    buf = io.StringIO()
    if use_llm:
        with contextlib.redirect_stdout(buf):
            raw1 = A.process_html(html, URL, extract_schema=SCHEMA_A)
        led1 = A.llm_ledger()
        check("E2E pass 1 called the model once", led1["calls"] == 1, f"calls={led1['calls']}")
    else:
        with StubModel(A, _STUB) as stub, contextlib.redirect_stdout(buf):
            raw1 = A.process_html(html, URL, extract_schema=SCHEMA_A)
        led1 = A.llm_ledger()
        check("E2E pass 1 called the model once", stub.calls == 1, f"calls={stub.calls}")
    items1 = _items(raw1)
    check("E2E pass 1 produced items", len(items1) > 0, f"{len(items1)} items")
    check("E2E pass 1 recorded a cache MISS (nothing was there to hit)",
          led1["cache_misses"] == 1 and led1["cache_hits"] == 0,
          f"hits={led1['cache_hits']} misses={led1['cache_misses']}")
    check("E2E …and the response was written to the cache", SC.info()["entries"] == 1,
          f"entries={SC.info()['entries']}")

    # ── PASS 2 — replay with the model BLOCKED ───────────────────────────────────
    A.reset_llm_ledger()
    raw2, blocked2 = None, None
    with ModelGuard(A, block=True) as guard, contextlib.redirect_stdout(buf):
        try:
            raw2 = A.process_html(html, URL, extract_schema=SCHEMA_A)
        except ModelBlocked as e:
            blocked2 = str(e)
    led2 = A.llm_ledger()
    check("E2E pass 2 SUCCEEDED with the model blocked — only a cache hit makes that possible",
          raw2 is not None and blocked2 is None, f"blocked={blocked2}")
    check("E2E pass 2 made ZERO model calls",
          led2["calls"] == 0 and guard.jobs == [], f"calls={led2['calls']} jobs={guard.jobs}")
    check("E2E pass 2 is recorded as a HIT, not as an absent receipt",
          led2["cache_hits"] == 1 and led2["cache_misses"] == 0,
          f"hits={led2['cache_hits']} misses={led2['cache_misses']}")
    check("E2E …carrying a MEASURED saving, not a $0.00 of unknown value",
          led2["usd_saved"] > 0, f"usd_saved=${led2['usd_saved']:.5f}")
    check("E2E …and the per-job bucket shows it under 'extract'",
          (led2["by_job"].get("extract") or {}).get("cache_hits") == 1)
    items2 = _items(raw2 or "{}")
    check("E2E pass 2 returned the IDENTICAL items", items2 == items1,
          f"{len(items2)} vs {len(items1)} items")
    check("E2E …byte-identical, not merely equivalent", raw2 == raw1)

    # ── PASS 3 — the variant key, end to end through the REAL prompt ──────────────
    # A DIFFERENT extraction schema is a different question about the same page. It MUST miss.
    A.reset_llm_ledger()
    raw3, blocked3 = None, None
    with ModelGuard(A, block=True), contextlib.redirect_stdout(buf):
        try:
            raw3 = A.process_html(html, URL, extract_schema=SCHEMA_B)
        except ModelBlocked as e:
            blocked3 = str(e)
    led3 = A.llm_ledger()
    check("E2E pass 3 (SAME page, DIFFERENT schema) MISSED and went to the model — "
          "a hit here would be the silent-wrong-answer bug",
          blocked3 is not None and raw3 is None, f"raw3={(raw3 or '')[:60]!r}")
    check("E2E …and it is booked as a miss", led3["cache_hits"] == 0 and led3["cache_misses"] == 1,
          f"hits={led3['cache_hits']} misses={led3['cache_misses']}")

    # ── PASS 4 — the kill switch ─────────────────────────────────────────────────
    A.reset_llm_ledger()
    SC._reset_for_tests(enabled_=False)
    blocked4 = None
    with ModelGuard(A, block=True), contextlib.redirect_stdout(buf):
        try:
            A.process_html(html, URL, extract_schema=SCHEMA_A)
        except ModelBlocked as e:
            blocked4 = str(e)
    led4 = A.llm_ledger()
    check("E2E SCRAPER_CONTENT_CACHE=0 bypasses completely — the warm entry is NOT served",
          blocked4 is not None, "a hit with the cache disabled would mean the switch is decorative")
    check("E2E …and nothing is booked when the cache is off",
          led4["cache_hits"] == 0 and led4["cache_misses"] == 0)
    SC._reset_for_tests(enabled_=True)

    # ── the cost receipt ─────────────────────────────────────────────────────────
    print("\n" + "─" * 78)
    print("MEASURED — one page, extracted twice")
    print("─" * 78)
    _p1 = led1
    print(f"  pass 1 (cold) : calls={1 if not use_llm else _p1['calls']}  "
          f"in={_p1['prompt_tokens']:,} out={_p1['completion_tokens']:,} tok  "
          f"${_p1['usd']:.5f}" + ("" if use_llm else "   [stubbed — tokens are the stub's]"))
    print(f"  pass 2 (warm) : calls={led2['calls']}  in=0 out=0 tok  $0.00000   "
          f"saved ${led2['usd_saved']:.5f}")
    if use_llm and _p1["usd"] > 0:
        print(f"  → a repeat run of this page costs {0.0:.0%} of the first "
              f"(${_p1['usd']:.5f} → $0.00000)")
    print("─" * 78)

    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    print(f"\n{_passed} passed, {len(_failed)} failed")
    for f in _failed:
        print(f"   · {f}")
    return 1 if _failed else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
