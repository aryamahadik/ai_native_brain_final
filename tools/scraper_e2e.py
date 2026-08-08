"""END-TO-END smoke test of the scrape pipeline, against saved pages, without touching the internet.

    python3 -m tools.scraper_e2e                # DEFAULT: no model calls, costs $0, CI-safe
    python3 -m tools.scraper_e2e --llm          # opt in to real Mistral calls — THIS SPENDS MONEY
    python3 -m tools.scraper_e2e --only jsonld  # one fixture
    python3 -m tools.scraper_e2e --json         # + a machine-readable blob
    python3 -m tools.scraper_e2e --verbose      # show the scraper's own stdout/logging

⚠️  MONEY. `--llm` calls Mistral once per model-path fixture plus once to derive a schema — on this
corpus that is 9 calls of a few thousand tokens. Small, but real, so it is OPT-IN and the ledger
total is printed at the end of every run. `--max-usd` (default $0.50) sets SCRAPER_MAX_RUN_USD so a
retry storm or a runaway prompt cannot quietly spend more than you agreed to.

WHAT THIS IS, AND WHAT IT IS NOT.

  It is a DEVELOPER SMOKE TEST: one command that answers "is the pipeline still wired together end
  to end?" and prints a table a human can read. It runs the REAL `ai_web_scraper.process_html` and
  the REAL `brain.ingest_scrape.build_signals` over the REAL fixture bytes.

  It is NOT a gate. The gates (tools/verify_*.py, tools/scraper_measure.py) deliberately never
  import ai_web_scraper, because that module calls sys.exit(1) at import when selenium_driverless is
  missing — so they read it as text and exec it. This file DOES import it, which is why it must
  preflight the dependency and SKIP LOUDLY (exit 3) rather than dying at import with a code that
  reads as a test failure. See the corpus README's "Rules these fixtures obey".

WHAT IS ASSERTED VERSUS WHAT IS MEASURED — the distinction that keeps this from being flaky.

  ASSERTED (deterministic, so a mismatch is a real defect):
    · the structured-first path's item count, against the fixture's OWN declared expectation
    · the KG contract: items extracted must become signals
    · the envelope contract, including a NEGATIVE CONTROL that proves the check can fail

  MEASURED ONLY (a language model produced it, so equality would be a coin flip):
    · how many items the model path returns, and how that compares to what the page really holds

  A harness that asserts on model output produces a red build for a paraphrase. A harness that
  asserts on nothing passes while the pipeline is broken. The split above is the whole design.

  The same principle sorts FAILURES from CONDITIONS. Found by running --llm three times in a row:
  the third went red, and the cause was the provider rate-limiting me, not the code. So a failed
  model call is classified at the model boundary (see ModelUnavailable) and reported as NOT TESTED,
  loudly, without turning the build red — while a broken OUTPUT CONTRACT (process_html returning
  something unparseable) still fails, because that is ours whatever caused it. Both directions are
  mutation-tested; a tool that cannot go red is worthless, and one that goes red for someone else's
  outage gets muted.

THE FAILURE THIS FILE EXISTS TO CATCH — items extracted, ZERO signals written.

  `build_signals` reads `item["text"]` and does `if not body: continue`. An item shaped
  {tier_name, monthly_price} has no `text`, so EVERY record is dropped — after a scrape that
  logged success, wrote a results file, and reported a page count. Nothing at any layer says the
  knowledge graph received nothing. That combination (items > 0, signals == 0) is reported here as
  a hard failure with a banner, and section 4 carries a negative control that reproduces it on
  purpose, so "0 failures" cannot mean "the check never ran".

SAFETY — each of these has burned someone in this tree before:

  · NO NETWORK, NO DNS, NO BROWSER, NO DB. Fixtures are bytes on disk carrying RFC-2606 URLs that
    are never resolved. `process_html` parses a string; it does not fetch. The only egress is the
    Mistral API, and only under `--llm`.
  · NO pkill. `tools/verify_scrape_stop.py` runs `pkill -9 -f 'selenium_driverless_'`, which kills
    every Chrome on the machine including other people's. That pattern is not copied here.
  · NEVER sets NET_GUARD_ALLOW_PRIVATE. It would make every SSRF assertion in the tree pass
    vacuously, and this file has no reason to touch the guard at all.
  · The interpreter is PRINTED (§0bu). A measurement belongs to an interpreter: `.venv` has no
    selenium_driverless, so the same command that runs here skips there — and a skip that looked
    like a pass would be the worst outcome available.

EXIT CODES
    0  everything checked passed. A page the model API could not answer is reported and counted
       here, never hidden — read the "model unavailable" line before treating 0 as full coverage.
    1  at least one check FAILED
    3  SKIPPED — the environment cannot run this (missing dependency). Nothing was verified.
"""
from __future__ import annotations

import argparse
import contextlib
import importlib.util
import io
import json
import logging
import os
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

# ── what an end-to-end run needs, and how to get it ───────────────────────────────────────────
# ai_web_scraper imports all of these at module scope. selenium_driverless is special: its absence
# is handled by `sys.exit(1)` inside that module, so it must be checked BEFORE the import, not
# caught after it.
REQUIRED = (
    ("selenium_driverless", "pip install selenium-driverless"),
    ("mistralai", "pip install mistralai"),
    ("ddgs", "pip install ddgs"),
    ("trafilatura", "pip install trafilatura"),
    ("bs4", "pip install beautifulsoup4"),
    ("dotenv", "pip install python-dotenv"),
)

# The plain-language ask section 4 turns into a schema. Chosen to match what the fixtures actually
# contain (product reviews), because a prompt for fields no page carries measures the model's
# willingness to invent, not the pipeline.
SAMPLE_PROMPT = "get every review with the reviewer's name, the star rating, and the date it was posted"

# Used when --llm is off. Hand-written on purpose: the ONE thing that needs a model in section 4 is
# turning prose into this shape, and everything downstream of it — the envelope, the item contract,
# build_signals — is deterministic and worth exercising with no key and no spend.
FALLBACK_SCHEMA = {
    "item_name": "review",
    "fields": [
        {"name": "reviewer_name", "type": "string", "description": "who wrote it"},
        {"name": "star_rating", "type": "number", "description": "rating out of 5"},
        {"name": "posted_date", "type": "string", "description": "when it was posted"},
    ],
}

DEFAULT_MAX_USD = 0.50


# ══════════════════════════════════════════════════════════════════════════════════════════════
# printing
# ══════════════════════════════════════════════════════════════════════════════════════════════
W = 104


def _hr(ch: str = "─") -> None:
    print(ch * W)


def _head(title: str) -> None:
    print()
    _hr("═")
    print(f"  {title}")
    _hr("═")


def _usd(v: float) -> str:
    return f"${v:.5f}"


def _pct(num: float, den: float) -> str:
    return f"{100.0 * num / den:5.1f}%" if den else "    –"


# ══════════════════════════════════════════════════════════════════════════════════════════════
# preflight — skip loudly, never die at import
# ══════════════════════════════════════════════════════════════════════════════════════════════
def preflight() -> list[tuple[str, str]]:
    """Modules ai_web_scraper needs that this interpreter does not have, with their remedy."""
    return [(m, fix) for m, fix in REQUIRED if importlib.util.find_spec(m) is None]


def _skip_banner(missing: list[tuple[str, str]]) -> None:
    _hr("═")
    print("  SKIPPED — this interpreter cannot run the end-to-end pipeline. NOTHING WAS VERIFIED.")
    _hr("═")
    print(f"  interpreter : {sys.executable}")
    print(f"  sys.prefix  : {sys.prefix}")
    print()
    print("  missing:")
    for m, fix in missing:
        print(f"    · {m:22s} → {fix}")
    print()
    print("  REMEDY. The scraper runs under the SYSTEM python3, not .venv — that is where")
    print("  selenium_driverless lives. Re-run as:")
    print()
    print("      /Library/Frameworks/Python.framework/Versions/3.12/bin/python3 -m tools.scraper_e2e")
    print()
    print("  or `python3 -m tools.scraper_e2e` if `python3` already resolves to the system one.")
    print("  Compare sys.prefix, not realpath — a venv's bin/python is a symlink to its base")
    print("  interpreter, so realpath makes two different environments look identical (§0bu).")
    print()
    print("  Exiting 3: this is neither a pass nor a failure. It is 'not measured'.")
    _hr("═")


def _env_banner(args) -> None:
    import ai_web_scraper as A

    _hr("═")
    print("  SCRAPER END-TO-END SMOKE TEST — fixtures only, no network")
    _hr("═")
    print(f"  interpreter        : {sys.executable}")
    print(f"  sys.prefix         : {sys.prefix}")
    print(f"  mode               : {'--llm  (REAL MODEL CALLS — this run spends money)' if args.llm else 'NO-LLM (default; $0, no key needed)'}")
    if args.llm:
        print(f"  model              : {A.MISTRAL_MODEL}")
        print(f"  spend ceiling      : {_usd(args.max_usd)}  (SCRAPER_MAX_RUN_USD)")
    print(f"  structured-first   : {'on' if A.SCRAPER_STRUCTURED_FIRST else 'OFF'} "
          f"(min {A.SCRAPER_STRUCTURED_MIN_ITEMS} items to fire)")
    print(f"  prompt extraction  : {'on' if A.SCRAPER_PROMPT_EXTRACT else 'OFF'} "
          f"(max {A.SCRAPER_SCHEMA_MAX_FIELDS} fields)")
    _hr()


# ══════════════════════════════════════════════════════════════════════════════════════════════
# the model guard
# ══════════════════════════════════════════════════════════════════════════════════════════════
class ModelBlocked(RuntimeError):
    """--no-llm: process_html reached its model call. Not an error — this page needs --llm."""


class ModelUnavailable(RuntimeError):
    """The model call itself failed — rate limit, timeout, bad key, spend ceiling.

    DELIBERATELY DISTINCT FROM A PIPELINE FAILURE, and the distinction is load-bearing. This was
    found by running --llm three times in a row: the third run went red, and the cause was the
    provider, not the code. A smoke test that reports FAILED because Mistral returned 429 trains
    everyone to ignore it, which is worse than not having it. So a page the model could not answer
    is reported as NOT TESTED — the same honesty as the missing-dependency skip — and the exit code
    stays clean while the count is printed where nobody can miss it.
    """


class ModelGuard:
    """Swap ai_web_scraper's ONE model entry point so a run can be blocked or attributed.

    Every model call in the extraction path — the `extract` job inside process_html and the
    `schema_derive` job inside derive_extraction_schema — goes through
    `generate_content_with_intelligent_fallback`, looked up as a module global at call time. So
    replacing the attribute intercepts both, and in --no-llm mode nothing can spend money even if
    this file's idea of which pages take the fast path turns out to be wrong. That is the point:
    the guard is the enforcement, not the prediction.
    """

    def __init__(self, A, block: bool):
        self._A = A
        self._block = block
        self._orig = A.generate_content_with_intelligent_fallback
        self.jobs: list[str] = []

    def __enter__(self):
        def shim(model=None, contents="", json_mode=False, job="unknown", **kw):
            self.jobs.append(job)
            if self._block:
                raise ModelBlocked(job)
            try:
                return self._orig(model=model, contents=contents, json_mode=json_mode, job=job, **kw)
            except Exception as e:                                    # noqa: BLE001
                # Wrapping HERE — at the model boundary — is what makes the classification exact.
                # Catching further out could not tell a provider 429 apart from a genuine bug in
                # process_html, and would have to guess from the exception text.
                raise ModelUnavailable(f"{job}: {type(e).__name__}: {e}") from e

        self._A.generate_content_with_intelligent_fallback = shim
        return self

    def __exit__(self, *exc):
        self._A.generate_content_with_intelligent_fallback = self._orig
        return False


# ══════════════════════════════════════════════════════════════════════════════════════════════
# the ledger — the receipt, never an estimate
# ══════════════════════════════════════════════════════════════════════════════════════════════
_LEDGER_KEYS = ("calls", "prompt_tokens", "completion_tokens", "usd", "seconds", "errors")


def _snap(A) -> dict:
    led = A.llm_ledger()
    return {k: led.get(k, 0) for k in _LEDGER_KEYS}


def _delta(before: dict, after: dict) -> dict:
    return {k: after[k] - before[k] for k in _LEDGER_KEYS}


# ══════════════════════════════════════════════════════════════════════════════════════════════
# one fixture through the real pipeline
# ══════════════════════════════════════════════════════════════════════════════════════════════
def run_fixture(A, L, name: str, guard: ModelGuard, extract_schema=None, verbose=False) -> dict:
    """process_html over the fixture bytes → parsed output + a per-page ledger receipt.

    Returns a row. `status` is one of:
        ok         the page was extracted (structured, prompt, or model path)
        skipped    --no-llm and this page needs the model
        llm-error  the model call failed (429 / timeout / key / ceiling) — NOT a pipeline failure
        error      the pipeline itself raised, or returned something unparseable — a real failure
    """
    row = {
        "name": name, "status": "error", "items": 0, "extraction": "-", "model_called": False,
        "jobs": [], "seconds": 0.0, "ledger": dict.fromkeys(_LEDGER_KEYS, 0), "data": None,
        "detail": "",
    }
    html = L.load(name)
    url = f"https://reviews.example.com/{name}"

    before = _snap(A)
    j0 = len(guard.jobs)
    t0 = time.time()
    buf = io.StringIO()
    try:
        # process_html prints a size/telemetry block to stdout. Captured so the report stays
        # readable; released under --verbose because a developer chasing a bug wants it.
        with contextlib.redirect_stdout(sys.stdout if verbose else buf):
            raw = A.process_html(html, url, extract_schema=extract_schema)
    except ModelBlocked as e:
        row.update(status="skipped", seconds=time.time() - t0,
                   detail=f"needs the model (job={e.args[0]}) — re-run with --llm")
        row["jobs"] = guard.jobs[j0:]
        return row
    except ModelUnavailable as e:
        row.update(status="llm-error", seconds=time.time() - t0,
                   detail=f"model unavailable — {e}")
        row["jobs"] = guard.jobs[j0:]
        row["ledger"] = _delta(before, _snap(A))
        return row
    except Exception as e:                                            # noqa: BLE001
        row.update(seconds=time.time() - t0, detail=f"{type(e).__name__}: {e}")
        row["jobs"] = guard.jobs[j0:]
        row["ledger"] = _delta(before, _snap(A))
        return row

    row["seconds"] = time.time() - t0
    row["ledger"] = _delta(before, _snap(A))
    row["jobs"] = guard.jobs[j0:]
    row["model_called"] = row["ledger"]["calls"] > 0

    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(data, dict):
            raise TypeError(f"process_html returned {type(data).__name__}, expected a JSON object")
    except Exception as e:                                            # noqa: BLE001
        row["detail"] = f"unparseable output: {type(e).__name__}: {e}"
        return row

    items = data.get("items") or []
    row.update(status="ok", data=data, items=len(items),
               extraction=data.get("_extraction") or "model")
    return row


# ══════════════════════════════════════════════════════════════════════════════════════════════
# SECTION 1 — the fetch-free pipeline
# ══════════════════════════════════════════════════════════════════════════════════════════════
def section1(A, L, names, guard, verbose) -> tuple[list[dict], list[str]]:
    _head("1 · FETCH-FREE PIPELINE — real process_html over real fixture bytes")
    print("  Item counts on the STRUCTURED path are asserted against each fixture's own declared")
    print("  expectation. Counts on the MODEL path are reported, never asserted — a model produced")
    print("  them, and a paraphrase is not a regression.")
    print()
    print(f"  {'fixture':<20}{'kind':<13}{'path':<11}{'items':>6} {'decl':>5} {'total':>6}"
          f"  {'model':<6}{'calls':>6}{'cost':>10}{'secs':>7}  note")
    _hr()

    rows, failures = [], []
    for name in names:
        f = L.FIXTURES[name]
        row = run_fixture(A, L, name, guard, verbose=verbose)
        rows.append(row)

        decl = f["expected_items"]
        total = f["total_items"]
        note = row["detail"]

        if row["status"] == "ok":
            # ── ASSERTION, deterministic path only ──────────────────────────────────────────
            # The structured reader parses markup; the same bytes must always yield the same
            # count. A mismatch means the reader and the page's own `data-expect-items` /
            # ItemList disagree, which is a real defect in one of them.
            if row["extraction"] == "structured" and isinstance(decl, int):
                if row["items"] != decl:
                    failures.append(
                        f"{name}: structured extraction returned {row['items']} items, the fixture "
                        f"declares {decl} (rule '{f['items_rule']}') — the deterministic reader and "
                        f"the page disagree")
                    note = f"MISMATCH vs declared {decl}"
                else:
                    note = note or "deterministic, matches declared"
            elif row["extraction"] == "structured":
                note = note or "deterministic"
            else:
                # MEASUREMENT, not an assertion. The gap between what a page renders and what it
                # really holds is the whole point of this corpus (loadmore 10 of 34, infinite 10
                # of 60) — worth showing on every model-path run.
                if isinstance(total, int) and total and row["items"]:
                    note = f"captured {_pct(row['items'], total).strip()} of the {total} it holds"
                elif row["items"] == 0 and decl in (None, 0):
                    note = "0 items — correct, no item list here"
                elif decl is None and row["items"]:
                    # The consent wall: HTTP 200, 957 words of real English, and the items it is
                    # supposed to serve are NOT in the document. Anything the model returns here it
                    # built from the interstitial's own prose. Reported, not failed — the model path
                    # is never asserted — but a blank cell would hide the corpus's whole point.
                    note = f"{row['items']} item(s) from a page that declares none"
        elif row["status"] == "error":
            failures.append(f"{name}: {row['detail']}")
            note = row["detail"][:44]
        elif row["status"] == "llm-error":
            # NOT appended to failures. The provider, not the pipeline. Counted below instead.
            note = row["detail"][:44]

        led = row["ledger"]
        path = {"ok": row["extraction"], "skipped": "skipped",
                "llm-error": "llm-err", "error": "ERROR"}[row["status"]]
        print(f"  {name:<20}{f['kind']:<13}{path:<11}{row['items']:>6} "
              f"{str(decl if decl is not None else '–'):>5} {str(total if total is not None else '–'):>6}"
              f"  {'yes' if row['model_called'] else 'no':<6}{led['calls']:>6}"
              f"{_usd(led['usd']):>10}{row['seconds']:>7.2f}  {note[:40]}")

    _hr()
    n_ok = sum(1 for r in rows if r["status"] == "ok")
    n_skip = sum(1 for r in rows if r["status"] == "skipped")
    n_llm = sum(1 for r in rows if r["status"] == "llm-error")
    n_err = sum(1 for r in rows if r["status"] == "error")
    print(f"  {n_ok} extracted · {n_skip} skipped (need --llm) · {n_llm} model unavailable · "
          f"{n_err} errored")
    if n_skip:
        print(f"  ⚠️  {n_skip} of {len(rows)} fixtures were NOT exercised end to end in this mode.")
    if n_llm:
        print(f"  ⚠️  {n_llm} fixture(s) could not be tested — the MODEL API failed, not the pipeline.")
        print("      Not counted as a failure. Re-run when the provider is healthy to cover them.")
    return rows, failures


# ══════════════════════════════════════════════════════════════════════════════════════════════
# SECTION 2 — structured vs model, and where the money went
# ══════════════════════════════════════════════════════════════════════════════════════════════
def section2(A, rows) -> list[str]:
    _head("2 · STRUCTURED vs MODEL — the split, and the ledger by job")

    done = [r for r in rows if r["status"] == "ok"]
    structured = [r for r in done if r["extraction"] == "structured"]
    modelled = [r for r in done if r["extraction"] != "structured"]
    skipped = [r for r in rows if r["status"] in ("skipped", "llm-error")]

    print(f"  extracted with NO model call : {len(structured):>3}   "
          f"({', '.join(r['name'] for r in structured) or '–'})")
    print(f"  extracted VIA the model      : {len(modelled):>3}   "
          f"({', '.join(r['name'] for r in modelled) or '–'})")
    print(f"  not exercised                : {len(skipped):>3}   "
          f"({', '.join(r['name'] for r in skipped) or '–'})")
    print()
    print(f"  items from the deterministic reader: {sum(r['items'] for r in structured)}")
    print(f"  items from the model              : {sum(r['items'] for r in modelled)}")

    # A corpus-wide "% of pages that skip the model" is NOT a forecast. These 11 pages were authored
    # one-per-pagination-shape, so the proportion carrying JSON-LD is an artefact of how the corpus
    # was written, not of the live URL mix. Say so where the number is printed.
    print()
    print("  NOTE: the per-page saving above is exact. The RATIO is not a forecast — this corpus is")
    print("  a shape sample, not a frequency sample. Only a live run's ledger by_job gives that.")

    led = A.llm_ledger()
    print()
    print("  LEDGER (this process, since reset)")
    _hr()
    if not led["calls"]:
        print("  no model calls were made — nothing to attribute. Total spend: $0.00000")
        _hr()
        return []

    print(f"  {'job':<18}{'calls':>6}{'share':>8}{'in tok':>10}{'out tok':>10}"
          f"{'usd':>11}{'share':>8}{'secs':>8}{'err':>5}")
    for job, v in sorted(led["by_job"].items(), key=lambda kv: -kv[1]["usd"]):
        print(f"  {job:<18}{v['calls']:>6}{_pct(v['calls'], led['calls']):>8}"
              f"{v['prompt_tokens']:>10,}{v['completion_tokens']:>10,}"
              f"{_usd(v['usd']):>11}{_pct(v['usd'], led['usd']):>8}{v['seconds']:>8.1f}{v['errors']:>5}")
    _hr()
    print(f"  {'TOTAL':<18}{led['calls']:>6}{'':>8}{led['prompt_tokens']:>10,}"
          f"{led['completion_tokens']:>10,}{_usd(led['usd']):>11}{'':>8}"
          f"{led['seconds']:>8.1f}{led['errors']:>5}")
    return []


# ══════════════════════════════════════════════════════════════════════════════════════════════
# SECTION 3 — the KG contract. The loud one.
# ══════════════════════════════════════════════════════════════════════════════════════════════
def section3(L, rows) -> tuple[list[dict], list[str]]:
    from brain.ingest_scrape import build_signals

    _head("3 · KG CONTRACT — every extracted item must survive into a signal")
    print("  build_signals reads item['text'] and does `if not body: continue`. An item shaped")
    print("  wrong is dropped with no error, at any layer, after a scrape that reported success.")
    print("  items > 0 with signals == 0 is therefore a HARD FAILURE here, not a warning.")
    print()
    print(f"  {'fixture':<20}{'items':>6}{'signals':>9}{'dropped':>9}  {'streams':<26}verdict")
    _hr()

    out, failures, warns = [], [], []
    for r in rows:
        if r["status"] != "ok":
            continue
        page = {"url": f"https://reviews.example.com/{r['name']}", "data": r["data"]}
        try:
            sigs = build_signals([page], scrape_id="e2e-smoke", query="atlas studio headphones reviews")
        except Exception as e:                                        # noqa: BLE001
            failures.append(f"{r['name']}: build_signals raised {type(e).__name__}: {e}")
            print(f"  {r['name']:<20}{r['items']:>6}{'ERROR':>9}{'':>9}  {'':<26}"
                  f"{type(e).__name__}: {e}")
            continue

        dropped = r["items"] - len(sigs)
        streams = sorted({s["stream"] for s in sigs})
        row = {"name": r["name"], "items": r["items"], "signals": len(sigs),
               "dropped": dropped, "streams": streams}
        out.append(row)

        if r["items"] > 0 and not sigs:
            verdict = "◀ SILENT DATA LOSS"
            msg = (f"{r['name']}: {r['items']} items extracted, ZERO signals written — every record "
                   f"was dropped by build_signals and nothing would have said so")
            # A page the corpus declares to have NO item list (a consent wall, a bot wall) is the one
            # place total loss is not evidence of a broken contract: whatever the model returned
            # there, it invented from the interstitial's prose, and dropping it is arguably right.
            # Loud either way — but a model's invention on a page with no data must not turn the
            # build red, or this tool becomes something people mute.
            if L.FIXTURES[r["name"]]["expected_items"] is None:
                verdict = "dropped (page declares no items)"
                warns.append(msg + " — page declares no item list, so this is the model's invention "
                                   "being discarded, not a contract failure")
            else:
                failures.append(msg)
        elif dropped > 0:
            verdict = f"partial loss ({dropped})"
            warns.append(f"{r['name']}: {dropped} of {r['items']} items produced no signal")
        elif r["items"] == 0:
            verdict = "0 items, 0 signals — consistent"
        else:
            verdict = "ok"

        print(f"  {r['name']:<20}{r['items']:>6}{len(sigs):>9}{dropped:>9}  "
              f"{', '.join(streams)[:24]:<26}{verdict}")

    _hr()
    tot_i = sum(r["items"] for r in out)
    tot_s = sum(r["signals"] for r in out)
    print(f"  {'TOTAL':<20}{tot_i:>6}{tot_s:>9}{tot_i - tot_s:>9}")
    for w in warns:
        print(f"  ⚠️  {w}")
    if not out:
        print("  ⚠️  nothing reached this section — no fixture was extracted in this mode.")
    return out, failures


# ══════════════════════════════════════════════════════════════════════════════════════════════
# SECTION 4 — the prompt-driven path
# ══════════════════════════════════════════════════════════════════════════════════════════════
def section4(A, L, guard, use_llm, verbose) -> list[str]:
    from brain.ingest_scrape import build_signals

    _head("4 · PROMPT-DRIVEN — a plain-language ask, through to the knowledge graph")
    print(f"  user prompt: {SAMPLE_PROMPT!r}")
    print()

    failures: list[str] = []

    # ── 4a. the schema ────────────────────────────────────────────────────────────────────────
    if use_llm:
        before = _snap(A)
        t0 = time.time()
        buf = io.StringIO()
        with contextlib.redirect_stdout(sys.stdout if verbose else buf):
            schema = A.derive_extraction_schema(SAMPLE_PROMPT)
        d = _delta(before, _snap(A))
        if not schema:
            # {} is a DESIGNED outcome meaning "extract normally", never "extract nothing" — so it
            # is not a failure, but it does mean 4b measured the ordinary extractor.
            print(f"  4a  schema derivation returned {{}} in {time.time() - t0:.1f}s "
                  f"({d['calls']} call, {_usd(d['usd'])}) — falls back to normal extraction, by design")
            schema = dict(FALLBACK_SCHEMA)
            print("      continuing with the hand-written schema so the contract below is still tested")
        else:
            print(f"  4a  derived in {time.time() - t0:.1f}s · {d['calls']} call · {_usd(d['usd'])} · "
                  f"item_name={schema.get('item_name')!r} · {len(schema.get('fields') or [])} fields")
            for f in schema.get("fields") or []:
                print(f"        · {str(f.get('name')):<22}{str(f.get('type')):<10}{str(f.get('description'))[:44]}")
    else:
        schema = dict(FALLBACK_SCHEMA)
        print("  4a  SKIPPED (needs --llm): derive_extraction_schema is one model call.")
        print("      Using a hand-written schema so everything downstream of it is still exercised:")
        print(f"      item_name={schema['item_name']!r} · fields="
              f"{', '.join(f['name'] for f in schema['fields'])}")

    if not (schema.get("fields") or []):
        failures.append("section 4: no usable schema, prompt-driven path untested")
        return failures

    # ── 4b. the envelope contract, WITH a negative control ────────────────────────────────────
    # Deterministic and free, so it runs in both modes. This is the check that matters: it proves
    # the envelope is load-bearing rather than decorative.
    print()
    print("  4b  ENVELOPE CONTRACT (deterministic, no model)")
    raw = {"reviewer_name": "Ada Lovelace", "star_rating": 5, "posted_date": "2026-03-14"}
    url = "https://reviews.example.com/prompt-driven"

    bare = build_signals([{"url": url, "data": {"page_type": "reviews", "items": [dict(raw)]}}])
    env = A.envelope_item(dict(raw), schema)
    wrapped = build_signals([{"url": url, "data": {"page_type": "reviews", "items": [env]}}])

    print(f"      raw model record, NOT enveloped → {len(bare)} signals   "
          f"{'◀ the failure, reproduced on purpose' if not bare else '◀ UNEXPECTED'}")
    print(f"      same record, enveloped          → {len(wrapped)} signals")
    if env:
        print(f"      text  : {env.get('text')!r}")
        print(f"      type  : {env.get('type')!r}   fields: {json.dumps(env.get('fields'))[:60]}")

    # NEGATIVE CONTROL. If an un-enveloped record ever produces a signal, then section 3's
    # silent-data-loss check is testing nothing, and every green run above is meaningless.
    if bare:
        failures.append(
            "section 4 NEGATIVE CONTROL FAILED: an un-enveloped record produced a signal, so the "
            "KG-contract check in section 3 can no longer detect the loss it exists to catch")
    else:
        print("      ✓ negative control holds: the check in section 3 can fail, so its passes mean something")

    if not wrapped:
        failures.append(
            "section 4: envelope_item produced an item that build_signals dropped — prompt-driven "
            "scrapes would write NOTHING to the knowledge graph")
    else:
        print("      ✓ enveloped records reach the KG")

    # ── 4c. a real page through the schema ────────────────────────────────────────────────────
    print()
    if use_llm:
        # static_page1 has no machine-readable markup, so it takes the model path — which is the
        # only path a schema can reach (see the note printed below).
        row = run_fixture(A, L, "static_page1", guard, extract_schema=schema, verbose=verbose)
        if row["status"] == "llm-error":
            print(f"  4c  NOT TESTED — {row['detail']}")
            print("      the provider failed, not the pipeline; not counted as a failure")
        elif row["status"] != "ok":
            failures.append(f"section 4c: static_page1 through the schema → {row['status']}: {row['detail']}")
            print(f"  4c  static_page1 with the schema → {row['status']}: {row['detail']}")
        else:
            page = {"url": "https://reviews.example.com/static_page1", "data": row["data"]}
            sigs = build_signals([page], scrape_id="e2e-smoke", query=SAMPLE_PROMPT)
            print(f"  4c  static_page1 with the schema → extraction={row['extraction']!r} · "
                  f"{row['items']} items · {len(sigs)} signals · {_usd(row['ledger']['usd'])}")
            if row["items"] and not sigs:
                failures.append(
                    "section 4c: the prompt-driven extraction produced items and ZERO signals — "
                    "this is the silent write failure, on the real path")
            elif row["items"]:
                s = sigs[0]
                print(f"      stream={s['stream']!r}  text={s['normalized_text'][:66]!r}")
                print(f"      ✓ {len(sigs)} of {row['items']} prompt-driven items reached the KG")
            if row["extraction"] != "prompt":
                print(f"      note: extraction was {row['extraction']!r}, not 'prompt' — the schema did "
                      f"not shape this page")
    else:
        print("  4c  SKIPPED (needs --llm): running a page through the schema is one model call.")

    # A real, reportable behaviour found while writing this file. Not a defect to fix here — this
    # file may not edit ai_web_scraper — but a user who pastes a prompt and a JSON-LD URL gets the
    # generic reader's output and no warning, so it belongs in the report.
    print()
    print("  NOTE — a schema does NOT reach a page that publishes structured data. The")
    print("  structured-first gate in process_html reads `if SCRAPER_STRUCTURED_FIRST and not")
    print("  (scope_keywords or scope_exclusions)` — extract_schema is not in that condition, so on")
    print("  jsonld/nextdata the deterministic reader wins and the user's requested fields are")
    print("  silently ignored (verified: jsonld + schema → 12 generic items, 0 model calls).")
    return failures


# ══════════════════════════════════════════════════════════════════════════════════════════════
# main
# ══════════════════════════════════════════════════════════════════════════════════════════════
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="python3 -m tools.scraper_e2e",
        description="End-to-end smoke test of the scrape pipeline over the saved fixture corpus.")
    ap.add_argument("--llm", action="store_true",
                    help="make REAL model calls (SPENDS MONEY). Default is a $0 offline run.")
    ap.add_argument("--max-usd", type=float, default=DEFAULT_MAX_USD, metavar="USD",
                    help=f"spend ceiling for --llm, via SCRAPER_MAX_RUN_USD (default {DEFAULT_MAX_USD})")
    ap.add_argument("--only", metavar="NAME", help="run a single fixture")
    ap.add_argument("--verbose", action="store_true", help="show the scraper's own stdout + logging")
    ap.add_argument("--json", action="store_true", help="print a machine-readable blob at the end")
    args = ap.parse_args(argv)

    missing = preflight()
    if missing:
        _skip_banner(missing)
        return 3

    import ai_web_scraper as A                                       # safe: preflight passed
    from tools.fixtures.scraper import loader as L

    if not args.verbose:
        # process_html logs a page-by-page narrative through this logger. Keep the report readable;
        # --verbose gives it all back.
        logging.getLogger("scraper").setLevel(logging.ERROR)

    if args.llm:
        if not (os.getenv("MISTRAL_API_KEY") or "").strip():
            _hr("═")
            print("  --llm needs MISTRAL_API_KEY. Without it every call retries with a 10/20/30s")
            print("  backoff before failing, so this would hang for minutes and then fail anyway.")
            print("  Set it in .env, or drop --llm for the offline run.")
            _hr("═")
            return 1
        # A ceiling checked BEFORE each call, so a runaway cannot exceed what was agreed.
        A.SCRAPER_MAX_RUN_USD = float(args.max_usd)

    _env_banner(args)

    L.refresh()
    names = [n for n in L.present_names() if L.path_for(n).suffix.lower() == ".html"]
    if args.only:
        if args.only not in names:
            print(f"  no such HTML fixture {args.only!r}. Available: {', '.join(names)}")
            return 1
        names = [args.only]
    if not names:
        print("  no HTML fixtures on disk — nothing to test. Expected them under "
              f"{L.DIR}")
        return 3
    print(f"  corpus: {len(names)} HTML fixtures from {L.DIR}")
    print("  (rel_next_headers.json is an HTTP-header record, not a page — excluded here)")

    A.reset_llm_ledger()                     # this process may be long-lived; report PER RUN
    failures: list[str] = []
    t0 = time.time()

    with ModelGuard(A, block=not args.llm) as guard:
        rows, f1 = section1(A, L, names, guard, args.verbose)
        failures += f1
        failures += section2(A, rows)
        kg, f3 = section3(L, rows)
        failures += f3
        failures += section4(A, L, guard, args.llm, args.verbose)

    led = A.llm_ledger()

    # ── summary ───────────────────────────────────────────────────────────────────────────────
    _head("SUMMARY")
    n_ok = sum(1 for r in rows if r["status"] == "ok")
    n_skip = sum(1 for r in rows if r["status"] == "skipped")
    n_llm = sum(1 for r in rows if r["status"] == "llm-error")
    n_err = sum(1 for r in rows if r["status"] == "error")
    items = sum(r["items"] for r in rows if r["status"] == "ok")
    sigs = sum(r["signals"] for r in kg)

    print(f"  {'fixtures in corpus':<38}{len(names):>8}")
    print(f"  {'  extracted end to end':<38}{n_ok:>8}")
    print(f"  {'  skipped (need --llm)':<38}{n_skip:>8}")
    print(f"  {'  model unavailable (not a failure)':<38}{n_llm:>8}")
    print(f"  {'  errored':<38}{n_err:>8}")
    print(f"  {'items extracted':<38}{items:>8}")
    print(f"  {'signals built for the KG':<38}{sigs:>8}")
    print(f"  {'items lost between the two':<38}{items - sigs:>8}"
          f"{'   ← every one of these is invisible in production' if items - sigs else ''}")
    print(f"  {'model calls':<38}{led['calls']:>8}")
    print(f"  {'tokens in / out':<38}{led['prompt_tokens']:>8,} /{led['completion_tokens']:>9,}")
    print(f"  {'wall clock':<38}{time.time() - t0:>8.1f}s")
    _hr()
    print(f"  LEDGER TOTAL FOR THIS RUN: {_usd(led['usd'])}"
          f"{'   (offline — no model was called)' if not led['calls'] else ''}")
    _hr()

    if failures:
        print()
        _hr("━")
        print(f"  ✗ FAILED — {len(failures)} problem(s)")
        _hr("━")
        for f in failures:
            print(f"    · {f}")
        _hr("━")
    else:
        print("  ✓ PASSED — no failures")
        if n_skip:
            print(f"    …but {n_skip} fixture(s) were not exercised. `--llm` covers the whole corpus.")
        if n_llm:
            print(f"    …and {n_llm} could not be reached because the model API failed. Re-run later.")

    if args.json:
        print()
        print(json.dumps({
            "mode": "llm" if args.llm else "no-llm",
            "interpreter": sys.executable,
            "fixtures": [{k: v for k, v in r.items() if k != "data"} for r in rows],
            "kg": kg,
            "ledger": led,
            "failures": failures,
        }, indent=2, default=str))

    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
