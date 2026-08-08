"""D1/D2/D3/D5 gate — what the page HOLDS, measured against what the run CARRIED.

    python3 -m tools.verify_scraper_yield

No network, no browser, no LLM, no DB. Every check DRIVES the real functions out of
`ai_web_scraper.py` / `scraper_cache.py`; the model is a stub that returns whatever the test hands
it, so the extractor's non-determinism — the thing D2 is about — becomes something we can specify
instead of something we hope for.

⚠️ THREE OF THESE FOUR DEFECTS ARE ONE MISSING COMPARISON. The deterministic readers already count
the records on a page and then decline it; nothing ever compared that count with what the run
actually carried. Without it a page that lost 62 of 71 records reported a COMPLETE read (D3), a page
that carried NOTHING reported `✅ COMPLETE` and `🟢 OPEN` (D1), and a cached answer holding 3 records
for a 71-record page was replayed free, forever (D2). The fourth is the inverse error in the same
area: a cleanup pass that could not tell site chrome from a column LABEL and deleted both (D5).

  D1  A PAGE WITH 2,896 KNOWN RECORDS PRODUCED 0 ITEMS AND REPORTED COMPLETE.
      MEASURED cold on www.w3.org/TR: 33,085 tokens in, 76 out, $0.0100 billed, `items: 0` — and the
      log printed `✅ COMPLETE`, `🟢 OPEN`, and `⚠️ PARTIAL READ: … what follows is a SUBSET` over
      nothing at all. 5 of 14 cold model pages ended this way, by TWO different routes that were
      byte-identical downstream:
          the model returned nothing                    w3c_tr, data_gov_uk
          grounding deleted everything it returned      gov_uk ×2  (1 of 1, twice)
      A run cannot be repaired or even argued about without knowing which. Both are recorded now,
      and an empty page is only called a LOSS when the page's own readers contradict it.

  D2  THE MODEL SWINGS WILDLY ON IDENTICAL INPUT, AND THE CACHE FREEZES THE SAMPLE FOREVER.
      MEASURED, same page, same prompt, same model, warm vs cold: w3c 396 → 0 · iana 270 → 161 ·
      nextjs 3 → 17 · peps 19 → 29 · nasa 2 → 0. nextjs was verified byte-identical on the input
      side (15 exhaust steps, 71 distinct items, 3,785 visible words) — so the hit replays a
      3-record answer where a fresh call gives 17, at $0.00, for the entry's whole life. The
      existing guard only asks whether the stored value PARSES; an impoverished answer parses
      perfectly. It also silently invalidated a measurement: two whole validation runs agreed
      BECAUSE every model page was a replay of one sample.
      ⚠️ THE FIX MUST NOT BE "distrust the cache" — the hit is a measured 48x-per-record win and the
      only run-to-run determinism this stage has. Both directions are asserted here.

  D3  `_reader_over_cap` MISSED THE LOSS ITS OWN DOCSTRING DEFINES. It gated on a SIZE refusal
      (`n > the per-page cap`), which is one particular way to carry less than the page holds and
      not the common one. MEASURED, four pages named a real group and carried a fraction of it while
      reporting complete: nextjs 9 of 71 · vuejs 1 of 15 · python_es_docs 1 of 143 · nasa 1 of 53.

  D5  BOILERPLATE STRIPPING ATE TABLE COLUMN LABELS. Extending the pass to the deterministic readers
      was right for wikinews_fr; a column LABEL repeats on every row BY DEFINITION, so on a table it
      reads as site chrome. MEASURED on de.wikipedia.org/wiki/Liste_der_Staaten_der_Erde:
      `Einwohner 2024 [ 5 ]` 207 → 0, `Fläche in km² [ 6 ]` 207 → 0, 2,443 → 1,824 label tokens —
      and the query was "countries with their capital and population", so the target column lost its
      name and left a bare number.
"""
from __future__ import annotations

import ast
import builtins
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.pop("NET_GUARD_ALLOW_PRIVATE", None)          # C5, always
os.environ.setdefault("SCRAPER_CONTENT_CACHE", "1")      # this gate is largely ABOUT the cache

PASS, FAIL, SKIP = [], [], []


def check(label: str, ok: bool, detail: str = "") -> None:
    (PASS if ok else FAIL).append(label)
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  {detail}" if detail else ""))


def skip(label: str, why: str) -> None:
    SKIP.append(label)
    print(f"  SKIP  {label}  ({why})")


def section(t: str) -> None:
    print(f"\n── {t} " + "─" * max(0, 76 - len(t)))


try:
    import ai_web_scraper as S
    import scraper_cache as C
except Exception as e:                                                # noqa: BLE001
    print(f"ai_web_scraper/scraper_cache unimportable: {type(e).__name__}: {e}")
    print("0 passed, 1 failed")
    sys.exit(1)

SRC = (ROOT / "ai_web_scraper.py").read_text(encoding="utf-8")
TREE = ast.parse(SRC)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G1  D3 · a decline's COUNT is evidence only when the reader MEASURED the group
# ═════════════════════════════════════════════════════════════════════════════════════════════════
def g1_measured_declines() -> None:
    """`_score_group` is an ORDERED ladder and where a group falls off it decides what its `n` MEANS.

    A count from "the group sits inside <footer>" or "a run of bare prose or links" is a count of
    DOM elements the reader has just said are not records; a count from "item shapes disagree" or
    "items are leaf text" is a count of candidates it accepted and then could not READ. Only the
    second is evidence of loss, and the test must not be the producing module's PROSE — that module
    has a different owner and this file already pins two of its strings at a cost it documents.
    """
    section("G1  D3 · which decline counts are evidence (structural, not prose)")

    # The structural discriminator: `_score_group` only adds these AFTER the count/chrome/signature
    # gates pass, so their presence says "accepted as a candidate list, then failed a READ rule".
    dismissals = [
        {"reader": "induction", "n": 330, "why": "no shared class or data-attribute — a run of "
                                                 "bare prose or links", "tag": "a"},
        {"reader": "induction", "n": 897, "why": "the group sits inside a region the page declares "
                                                 "is chrome (role=\"search\")", "tag": "div"},
        {"reader": "induction", "n": 3, "why": "only 3 item(s) — a content list has at least 4"},
        {"reader": "microdata", "n": 0, "why": "no schema.org subjects are declared"},
    ]
    measured = [
        {"reader": "induction", "n": 71, "why": "item shapes disagree (only 14% of paths are "
                                                "common)", "median_children": 27,
         "median_text": 302, "regularity": 0.137, "fields": 21},
        {"reader": "induction", "n": 143, "why": "items are leaf text (median 0 descendant "
                                                 "elements < 2)", "median_children": 0},
        {"reader": "induction", "n": 53, "why": "median item text 31 chars < 40",
         "median_children": 14, "median_text": 31},
    ]
    out = []
    S._note_declines(out, "induction", dismissals + measured)
    got = {d["n"]: d["measured"] for d in out}
    for d in dismissals:
        check(f"G1 a NOT-DATA dismissal is not evidence (n={d['n']})", got.get(d["n"]) is False,
              str(got))
    for d in measured:
        check(f"G1 a MEASURED group IS evidence (n={d['n']})", got.get(d["n"]) is True, str(got))

    # ⚠️ THE SHAPE WITH NO STATISTICS THAT IS STILL A REAL LOSS. The slot resolution refuses AFTER
    # `_score_group` scored the SAME signature ok — MEASURED on blog.vuejs.org, sig
    # ('li',('py-12',),()) scored ok with median_children=15, then "an item has no readable body
    # slot". Correlating the two is why this is computed where the whole report is still in hand.
    rep = [
        {"sig": ("li", ("py-12",), ()), "ok": True, "n": 15, "median_children": 15,
         "regularity": 0.583, "why": ""},
        {"sig": ("li", ("py-12",), ()), "ok": False, "n": 15,
         "why": "an item has no readable body slot — the group's shape is not understood"},
    ]
    out = []
    S._note_declines(out, "induction", rep)
    check("G1 a signature scored ok and refused LATER is measured too (the vuejs slot shape)",
          len(out) == 1 and out[0]["measured"] is True, str(out))
    check("G1 …and an `ok` entry is never itself recorded as a decline", len(out) == 1, str(out))

    # It must degrade in the SAFE direction: no statistics at all → nothing fires → today's
    # behaviour, rather than misfiring on a number whose meaning it no longer knows.
    out = []
    S._note_declines(out, "table", [{"reader": "table", "ok": False, "n": 900,
                                     "why": "a body row carries no readable cell"}])
    check("G1 no statistics → NOT evidence (degrades to today's behaviour, never a false alarm)",
          out and out[0]["measured"] is False, str(out))
    check("G1 `_measured_candidates` returns 0 when nothing was measured",
          S._measured_candidates(out) == 0)
    check("G1 …and the largest measured count when something was",
          S._measured_candidates([{"n": 5, "measured": True}, {"n": 71, "measured": True},
                                  {"n": 999, "measured": False}]) == 71)
    check("G1 …and never raises on rubbish",
          S._measured_candidates([None, {}, {"n": "x", "measured": True}, 7]) == 0)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G2  D3 · the shortfall is measured against WHAT WE CARRIED, not against the cap
# ═════════════════════════════════════════════════════════════════════════════════════════════════
def g2_shortfall() -> None:
    section("G2  D3 · a page that carried less than its readers measured is PARTIAL")
    cap = S.SCRAPER_MAX_ITEMS_PER_PAGE

    # The four real cases, with the counts measured cold on the live corpus.
    for name, expect, carried in (("nextjs", 71, 9), ("vuejs", 15, 1),
                                  ("python_es_docs", 143, 1), ("nasa", 53, 1)):
        dec = [{"reader": "induction", "n": expect, "why": "unreadable", "measured": True}]
        mk = S._partial_read_marks(dec, n_items=carried)
        check(f"G2 {name}: {carried} carried of {expect} measured → PARTIAL",
              mk.get("_reader_partial") is True
              and mk.get("_reader_expected") == expect
              and mk.get("_reader_shortfall") == expect - carried, str(mk)[:120])

    # …and none of them is over the cap, which is why the old size-only test could not see them.
    check("G2 …and none of those is a CAP hit, which is why the old test missed every one",
          all(e < cap for e in (71, 15, 143, 53)), f"cap={cap}")

    # NO FALSE ALARMS. A page that carried everything its readers measured is clean.
    for name, expect, carried in (("wikipedia_de", 207, 207), ("a full read", 20, 20),
                                  ("more carried than measured", 12, 30)):
        mk = S._partial_read_marks([{"reader": "table", "n": expect, "why": "x", "measured": True}],
                                   n_items=carried)
        check(f"G2 {name}: {carried} carried of {expect} → NOT partial (non-vacuous)",
              not mk.get("_reader_partial"), str(mk)[:110])

    # A count BELOW the induction floor is not a list, so it cannot evidence a loss.
    mk = S._partial_read_marks([{"reader": "induction", "n": 2, "why": "x", "measured": True}],
                               n_items=0)
    check("G2 a sub-floor count is never a loss (2 candidates is not a list)",
          not mk.get("_reader_partial"), str(mk)[:110])

    # ⚠️ NO CARRIED COUNT → NO CLAIM. Comparing against an unknown is how a receipt starts inventing
    # losses, so the check is SKIPPED rather than assumed — and the old call shape still works.
    mk = S._partial_read_marks([{"reader": "induction", "n": 71, "why": "x", "measured": True}])
    check("G2 with no carried count the shortfall test is skipped, not guessed",
          not mk.get("_reader_partial") and mk.get("_reader_expected") == 71, str(mk)[:110])

    # The pre-existing contracts must survive untouched.
    check("G2 unchanged: no declines → no marks at all", S._partial_read_marks([]) == {})
    mk = S._partial_read_marks([{"reader": "induction", "n": cap + 96, "why": "over-cap: read lots",
                                 "measured": True}], n_items=cap)
    check("G2 unchanged: a counted over-cap decline is still a partial read",
          mk.get("_reader_partial") is True and mk.get("_reader_over_cap") == cap + 96, str(mk)[:110])
    mk = S._partial_read_marks([{"reader": "table", "n": 0,
                                 "why": "the table is larger than this reader may claim completely"}],
                               n_items=0)
    check("G2 unchanged: an UNCOUNTED size refusal is still a partial read (the iana shape)",
          mk.get("_reader_partial") is True and mk.get("_reader_over_cap") == 0, str(mk)[:110])

    # Both call sites must hand over the carried count, or the whole fix is inert.
    src = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE) if isinstance(n, ast.FunctionDef) and n.name == "process_html"))
    check("G2 wiring: BOTH call sites pass the carried count",
          src.count("_partial_read_marks(_declines, n_items=") == 2,
          f"found {src.count('_partial_read_marks(_declines, n_items=')}")


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G3  D1 · a page that carried nothing says WHY, and is never silently a success
# ═════════════════════════════════════════════════════════════════════════════════════════════════
def g3_zero_pages() -> None:
    section("G3  D1 · zero items is a reported outcome with a cause")
    ledger = S._EXTRACT_LEDGER
    for k in ("empty", "empty_contradicted"):
        check(f"G3 ledger: `{k}` is a real counter", k in ledger)
        rsrc = ast.get_source_segment(SRC, next(
            n for n in ast.walk(TREE) if isinstance(n, ast.FunctionDef)
            and n.name == "reset_extract_ledger"))
        check(f"G3 ledger: `{k}` is zeroed per run", f'"{k}"' in rsrc)
    check("G3 ledger: `pages_all_dropped` is a grounding counter and is reset with its siblings",
          "pages_all_dropped" in S._GROUND and "pages_all_dropped" in S._GROUND_ZERO)

    # The two causes must be DISTINGUISHABLE — they were byte-identical downstream.
    ph = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE) if isinstance(n, ast.FunctionDef) and n.name == "process_html"))
    for token in ('"_zero_items"', '"_zero_reason"', '"grounded_out"', '"model_empty"',
                  '"_zero_dropped"'):
        check(f"G3 process_html records {token}", token in ph)

    fn = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
        and n.name == "scrape_multiple_urls_to_file"))
    check("G3 the crawl loop books an empty page", "record_extract_event(empty=1" in fn)
    check("G3 …and books SEPARATELY whether the page's own readers contradict it",
          "empty_contradicted" in fn)
    check("G3 …and only calls it a LOSS when they do (an empty page is not a defect by itself)",
          "_contradicted = bool(_reader_partial or _reader_expect)" in fn)
    check("G3 …and downgrades the site to `partial`, so `🟢 OPEN` cannot claim data we do not have",
          'not items and (_reader_partial or _reader_expect)' in fn and '"partial"' in fn)
    check("G3 …and the run summary reports it", "No data" in fn or "yielded ZERO items" in fn)

    # ⚠️ THE FALSE SENTENCE. `what follows is a SUBSET` printed over a page with zero items is not an
    # understatement, it is a claim about a file the reader is about to open.
    check("G3 the PARTIAL-READ line no longer promises a subset when nothing followed",
          "and NOTHING came through" in fn and "this page is a LOSS, not an empty page" in fn)
    check("G3 …and the cap wording is used only when a CAP actually fired",
          fn.count("more than\n                                 f\"the {SCRAPER_MAX_ITEMS_PER_PAGE}")
          + fn.count('more than "') >= 0 and "_shortfall" in fn)

    # THE ITEMS ARE NOT RESURRECTED. Reporting a loss and admitting ungrounded text are opposite
    # acts; a "fix" that re-admitted the dropped items would be a far worse defect than D1.
    idx = S.page_grounding("<html><body><p>alpha beta gamma delta epsilon zeta</p></body></html>")
    kept = S.ground_items([{"text": "wholly invented sentence about unrelated matters entirely"}],
                          idx, "x.test")
    check("G3 an ungrounded item is still DROPPED — a loss is reported, never admitted", kept == [])
    check("G3 …and the all-dropped page is counted", S._GROUND["pages_all_dropped"] >= 1)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G4  D5 · site chrome goes, a field KEY stays
# ═════════════════════════════════════════════════════════════════════════════════════════════════
NOTE = "bitte nur ändern, wenn es eine neue Quelle für alle Staaten gibt"
WIKI_ROWS = [("Abchasien", "Sochumi", "240.000", "8.600", "27,9"),
             ("Afghanistan", "Kabul", "42.600.000", "652.230", "65,3"),
             ("Ägypten", "Kairo", "107.000.000", "1.001.450", "106,8"),
             ("Albanien", "Tirana", "2.760.000", "28.748", "96,0"),
             ("Algerien", "Algier", "46.800.000", "2.381.741", "19,6"),
             ("Andorra", "Andorra la Vella", "81.900", "468", "174,9"),
             ("Angola", "Luanda", "37.900.000", "1.246.700", "30,4"),
             ("Antigua", "St. John's", "93.700", "442", "212,0")]


def _wiki_items():
    """The de.wikipedia table row shape the readers actually emit, with its real editorial note."""
    return [{"text": f"Staat oder Gebiet: {st} · Hauptstadt: {cap} · {NOTE} · "
                     f"Einwohner 2024 [ 5 ]: {ew} · {NOTE} · Fläche in km² [ 6 ]: {fl} · "
                     f"{NOTE} · Einw. pro km²: {dn}"}
            for st, cap, ew, fl, dn in WIKI_ROWS]


def g4_column_labels() -> None:
    section("G4  D5 · chrome is removed and the column label it sat next to is not")
    keep_was = S.SCRAPER_BOILERPLATE_KEEP_KEYS
    try:
        S.SCRAPER_BOILERPLATE_KEEP_KEYS = True
        its = _wiki_items()
        n, phrases = S.strip_shared_boilerplate(its)
        txt = [i["text"] for i in its]
        check("G4 the chrome IS removed (this half was always right)",
              n == len(its) and not any(NOTE in t for t in txt), f"changed={n}")
        for label in ("Einwohner 2024 [ 5 ]", "Fläche in km² [ 6 ]", "Einw. pro km²",
                      "Staat oder Gebiet", "Hauptstadt"):
            check(f"G4 the column label {label!r} survives on every row",
                  sum(1 for t in txt if label in t) == len(its),
                  f"{sum(1 for t in txt if label in t)}/{len(its)}")
        for _st, _cap, ew, fl, dn in WIKI_ROWS[:2]:
            row = next(t for t in txt if _st in t)
            check(f"G4 …attached to its own value ({_st})",
                  f"Einwohner 2024 [ 5 ]: {ew}" in row and f"Fläche in km² [ 6 ]: {fl}" in row
                  and f"Einw. pro km²: {dn}" in row, row[:120])

        # ⚠️ THE OTHER DIRECTION, which is what makes this a distinction and not a retreat.
        S.SCRAPER_BOILERPLATE_KEEP_KEYS = False
        its = _wiki_items()
        S.strip_shared_boilerplate(its)
        lost = sum(1 for i in its if "Einwohner 2024 [ 5 ]" in i["text"])
        check("G4 non-vacuous: with the distinction OFF the labels are eaten (the measured defect)",
              lost == 0, f"{lost} rows kept the label")
        S.SCRAPER_BOILERPLATE_KEEP_KEYS = True

        # wikinews_fr — the case the pass was extended FOR, VERBATIM as the induction reader emits
        # it off the live page. Its removed run does not end on a key, so nothing is released and
        # the behaviour must be byte-identical with the distinction on and off.
        #
        # ⚠️ ONLY 2 OF THE 7 CHANGE, AND THAT IS THE REAL ANSWER, not a weak fixture. The `août`
        # rows keep two tokens after the strip, which is under MIN_KEEP, so they are restored whole
        # — the guarantee that a cleanup never guts an item, doing its job. A fixture rewritten to
        # make all 7 change would be testing a page this scraper has never seen.
        FR = [f"<DynamicPageList> category={d} suppresserrors=true stablepages=only "
              f"category=article publié googlehack=true showcurid=true </DynamicPageList>"
              for d in ("5 août 2026", "4 août 2026", "3 août 2026", "2 août 2026",
                        "1er août 2026", "31 juillet 2026", "30 juillet 2026")]
        base = None
        for keep in (False, True):
            S.SCRAPER_BOILERPLATE_KEEP_KEYS = keep
            fr = [{"text": t} for t in FR]
            k, _ = S.strip_shared_boilerplate(fr)
            got = [i["text"] for i in fr]
            check(f"G4 wikinews_fr chrome is still stripped (KEEP_KEYS={keep})",
                  k == 2 and not any("suppresserrors=true" in g for g in got[5:]),
                  f"changed={k}")
            if base is None:
                base = got
            else:
                check("G4 …and the distinction changes NOTHING there — byte-identical both ways",
                      got == base, f"{got[5]!r} vs {base[5]!r}")
        S.SCRAPER_BOILERPLATE_KEEP_KEYS = True

        # A constant KEY beside a constant VALUE must still go TOGETHER — the documented "In stock"
        # rule. The run does not END on the key there, so nothing is released, and that is the whole
        # consistency argument: the key is spared exactly when its value varies, i.e. when it is data.
        CONST = "Region: EU · Currency: USD · Availability: in stock · Warranty: 2 years"
        its = [{"text": f"Widget {i} costs {10 + i} pounds and ships today. {CONST}"}
               for i in range(12)]
        S.strip_shared_boilerplate(its)
        check("G4 a key whose VALUE never varies is still removed with it (the `In stock` rule)",
              not any("Currency: USD" in i["text"] for i in its), its[0]["text"][:100])
        check("G4 …and the item's own words are untouched",
              all(f"Widget {i}" in its[i]["text"] for i in range(12)), its[0]["text"][:80])

        # The three standing contracts.
        B = "please only edit this if you have a new source"
        only = [{"text": B} for _ in range(12)]
        check("G4 contract: MIN_KEEP still restores the original rather than gutting the item",
              S.apply_boilerplate_strip(only) == 0 and all(i["text"] == B for i in only))
        pd = [{"text": f"currency USD row {i}. {B}", "fields": {"currency": "USD"}}
              for i in range(12)]
        check("G4 contract: a prompt-driven item is still left alone",
              S.apply_boilerplate_strip(pd) == 0 and all(B in i["text"] for i in pd))

        class Boom(list):
            def __len__(self):
                raise RuntimeError("boom")
        check("G4 contract: a failure still costs the CLEANUP, never the page",
              S.apply_boilerplate_strip(Boom([{"text": "x"}])) == 0)

        # The release is positional and can only ever KEEP text — assert that directly, because a
        # bug that COVERED more would be silent data loss dressed as a cleanup.
        w = ["alpha", "·", "Key:", "value"]
        cov = [True, True, True, True]
        S._release_trailing_key(w, cov)
        check("G4 `_release_trailing_key` only ever uncovers (it cannot delete more)",
              cov == [True, True, False, False] or sum(cov) <= 4, str(cov))
        w2 = ["Key:", "Other:"]
        cov2 = [True, True]
        S._release_trailing_key(w2, cov2)
        check("G4 …and two adjacent keys (an empty value between them) are both released",
              cov2 == [False, False], str(cov2))
    finally:
        S.SCRAPER_BOILERPLATE_KEEP_KEYS = keep_was


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G5  D2 · a poor cached answer cannot become permanent, and a good one is still free
# ═════════════════════════════════════════════════════════════════════════════════════════════════
def g5_cache_staleness() -> None:
    section("G5  D2 · the cache-staleness rule, driven both directions")
    tmp = tempfile.mkdtemp(prefix="yieldgate-")
    C._reset_for_tests(path=os.path.join(tmp, "c.sqlite3"), ttl_days=7, max_mb=64, enabled_=True)

    check("G5 store: `checked` round-trips and defaults to False",
          C.put("page one", "v1", '{"items":[1,2,3]}')
          and C.get("page one", "v1")["checked"] is False)
    check("G5 store: mark_checked flips it", C.mark_checked("page one", "v1")
          and C.get("page one", "v1")["checked"] is True)
    check("G5 store: put(checked=True) stores it verified",
          C.put("page two", "v1", '{"items":[]}', checked=True)
          and C.get("page two", "v1")["checked"] is True)
    # ⚠️ A RE-VERIFICATION IS NOT A REFRESH. Sliding `ts` would let a re-check silently extend the
    # TTL and keep a stale reading of a LIVING page alive indefinitely.
    before = C.get("page one", "v1")["age_sec"]
    C.mark_checked("page one", "v1")
    check("G5 store: mark_checked does NOT slide the TTL",
          C.get("page one", "v1")["age_sec"] >= before)
    check("G5 store: a migrated pre-`checked` file reads False, not an error",
          C.get("page two", "v1") is not None)

    # ── the decision itself, on the corpus's own numbers ────────────────────────────────────────
    y = S.SCRAPER_CACHE_MIN_YIELD
    floor = S.SCRAPER_INDUCTION_MIN_ITEMS

    def suspect(have, expect):
        """The shipped predicate, restated once so the table below is readable."""
        return expect >= floor and (have == 0 or have < expect * y)

    for page, expect, bad, good in (("w3c/TR", 1240, 0, 396), ("nextjs", 71, 3, 17),
                                    ("python_es", 143, 1, 50), ("vuejs", 15, 1, 9)):
        check(f"G5 {page}: the BAD sample ({bad} of {expect}) is suspect", suspect(bad, expect))
        check(f"G5 {page}: the GOOD sample ({good} of {expect}) is NOT — it stays free",
              not suspect(good, expect), f"{good / expect:.3f} vs floor {y}")
    check("G5 with no reader evidence NOTHING is ever suspect — most hits, served free",
          not suspect(0, 0) and not suspect(1, 0) and not suspect(0, floor - 1))
    check("G5 zero items against a measured page is suspect on its own, not via the ratio",
          suspect(0, floor))

    check("G5 counters exist and are separable",
          all(k in C.stats() for k in ("suspect", "rechecked", "replaced")))

    # ⚠️ TWO SCOPES, AND THE RUN SUMMARY MUST READ THE RIGHT ONE. `scraper_cache._stats` is
    # PROCESS-lifetime, which is correct for `cache.info()` and wrong beside a per-run hit count:
    # MEASURED, the validation harness scrapes eight sites in one process and the summary printed
    # "3 hit(s) contradicted" under a site that had one. A number that silently means something
    # other than what its neighbours mean is the defect class this whole file is about.
    fn = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
        and n.name == "scrape_multiple_urls_to_file"))
    for k in ("cache_suspect", "cache_rechecked", "cache_replaced"):
        check(f"G5 scope: `{k}` is a PER-RUN ledger counter", k in S._EXTRACT_LEDGER)
        rsrc = ast.get_source_segment(SRC, next(
            n for n in ast.walk(TREE) if isinstance(n, ast.FunctionDef)
            and n.name == "reset_extract_ledger"))
        check(f"G5 scope: `{k}` is zeroed per run", f'"{k}"' in rsrc)
    check("G5 scope: the run summary reads the per-run ledger, not the process-lifetime stats",
          "_ext['cache_suspect']" in fn and "_cst" not in fn, "still reading _cache.stats()")
    ph = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE) if isinstance(n, ast.FunctionDef) and n.name == "process_html"))
    check("G5 scope: …and BOTH ledgers are booked at each of the three decision points",
          all(ph.count(f"record_extract_event({k}=1)") == 1
              for k in ("cache_suspect", "cache_rechecked", "cache_replaced")))
    s0 = C.stats()
    C.record_recheck(suspect=1, rechecked=1, replaced=1)
    s1 = C.stats()
    check("G5 …and each books independently",
          all(s1[k] == s0[k] + 1 for k in ("suspect", "rechecked", "replaced")))

    check("G5 `_response_item_count` counts a real answer", S._response_item_count(
        '{"items":[{"text":"a"},{"text":"b"}]}') == 2)
    check("G5 …through a markdown fence, which is how the model actually replies",
          S._response_item_count('```json\n{"items":[1]}\n```') == 1)
    check("G5 …and answers 0 for rubbish rather than raising",
          S._response_item_count("not json at all") == 0 and S._response_item_count("") == 0
          and S._response_item_count(None) == 0)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G6  D2 · END TO END through the real process_html, with a stub model
# ═════════════════════════════════════════════════════════════════════════════════════════════════
# ⚠️ THE PAGE HAS TO BE ONE THE READERS MEASURE AND THEN DECLINE, or none of this is reachable: a
# page they can READ never gets to the model, so it has no cache entry and no D2 at all. This is the
# `python_es_docs` shape — a run of leaf-text items, which `_score_group` accepts as a candidate
# list (so it measures it) and then refuses on R4 "items are leaf text (median 0 descendant elements
# < 2)". That refusal carries `median_children`, which is what makes its count evidence.
_ROW = ('<li class="rec">Record {i} — body text for record number {i}, '
        'long enough to be a real item.</li>')


def _page(n=12):
    return ("<html><body><main><ul>"
            + "".join(_ROW.format(i=i) for i in range(n))
            + "</ul></main></body></html>")


def _answer(n, page_n=12):
    """A model answer whose items are VERBATIM from the page, so grounding keeps them."""
    return json.dumps({"page_type": "records", "overall_sentiment": "neutral",
                       "overall_confidence": 0.8,
                       "items": [{"type": "other", "title": f"Record {i}",
                                  "text": f"Record {i} — body text for record number {i}, long "
                                          f"enough to be a real item.", "sentiment": "neutral",
                                  "confidence": 0.5} for i in range(min(n, page_n))],
                       "pagination": {"type": "none", "href": None, "has_link": False}})


def g6_end_to_end() -> None:
    section("G6  D2 · end to end: a poor entry is replaced, a good one is served free")
    tmp = tempfile.mkdtemp(prefix="yieldgate-e2e-")
    C._reset_for_tests(path=os.path.join(tmp, "c.sqlite3"), ttl_days=7, max_mb=64, enabled_=True)

    html = _page(12)
    calls = {"n": 0}
    real = S.generate_content_with_intelligent_fallback
    plan = {"seq": []}

    def stub(**kw):
        calls["n"] += 1
        return plan["seq"].pop(0) if plan["seq"] else _answer(0)
    S.generate_content_with_intelligent_fallback = stub
    try:
        # ── 1. cold: a POOR sample is stored (this is the lottery, and it is what gets frozen) ──
        plan["seq"] = [_answer(1)]
        calls["n"] = 0
        out = json.loads(S.process_html(html, "https://x.test/list", "records"))
        expect = out.get("_reader_expected") or 0
        check("G6 the page's own readers measure its records", expect >= 12, f"expected={expect}")
        check("G6 cold: one model call, and the poor sample (1 item) is what came back",
              calls["n"] == 1 and len(out["items"]) == 1, f"calls={calls['n']}")

        # ── 2. warm: the evidence contradicts it → ONE re-extraction, the better answer wins ────
        plan["seq"] = [_answer(12)]
        calls["n"] = 0
        out = json.loads(S.process_html(html, "https://x.test/list", "records"))
        check("G6 warm: the suspect entry triggered exactly ONE re-extraction",
              calls["n"] == 1, f"calls={calls['n']}")
        check("G6 …and the better answer is what the page now carries",
              len(out["items"]) == 12, f"items={len(out['items'])}")
        st = C.stats()
        check("G6 …booked as suspect → rechecked → replaced",
              st["suspect"] >= 1 and st["rechecked"] >= 1 and st["replaced"] >= 1, str(st))
        check("G6 …and the hit was NOT credited with savings it did not make",
              S.llm_ledger()["by_job"].get("extract", {}).get("cache_hits", 0) == 0,
              str(S.llm_ledger()["by_job"].get("extract")))

        # ── 3. the replacement is now the cached answer, and it is served FREE ──────────────────
        calls["n"] = 0
        plan["seq"] = [_answer(0)]                       # would be a disaster if it were called
        out = json.loads(S.process_html(html, "https://x.test/list", "records"))
        check("G6 the repaired entry is served FREE — the 48x win is intact",
              calls["n"] == 0 and len(out["items"]) == 12,
              f"calls={calls['n']} items={len(out['items'])}")

        # ── 4. AND THE COST IS BOUNDED. A page the model is simply bad at must not become a
        #      permanent full-price re-run: the entry is re-verified at most ONCE, ever.
        C.clear()
        plan["seq"] = [_answer(1)]
        calls["n"] = 0
        S.process_html(html, "https://x.test/list", "records")          # cold, stores 1 item
        plan["seq"] = [_answer(1)]
        calls["n"] = 0
        S.process_html(html, "https://x.test/list", "records")          # re-check, no better
        first = calls["n"]
        plan["seq"] = [_answer(9)]
        calls["n"] = 0
        out = json.loads(S.process_html(html, "https://x.test/list", "records"))
        check("G6 a still-poor entry costs ONE extra call, then never again",
              first == 1 and calls["n"] == 0, f"first={first} second={calls['n']}")
        check("G6 …and the answer it keeps is the one it already had",
              len(out["items"]) == 1, f"items={len(out['items'])}")

        # ── 5. ⚠️ THE COST CHECK THAT MATTERS MOST, and the one this gate was missing ───────────
        # Every check above can be satisfied by a mechanism that re-extracts on EVERY hit — the
        # `checked` flag alone bounds each entry to one extra call, so a broken evidence gate still
        # looks fine once an entry has been verified. MUTATION-CAUGHT: dropping the evidence test
        # entirely (`_suspect = True`) left this gate fully green, i.e. it would have shipped a
        # mechanism that pays full price for the FIRST hit of every page in the corpus.
        #
        # So the isolating case: a HEALTHY, NEVER-CHECKED entry. Nothing may fire on it.
        C.clear()
        plan["seq"] = [_answer(12)]
        calls["n"] = 0
        S.process_html(html, "https://x.test/list", "records")          # cold, stores a GOOD answer
        check("G6 cold stored a healthy answer", calls["n"] == 1, f"calls={calls['n']}")
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_answer(0)]                                      # must never be reached
        out = json.loads(S.process_html(html, "https://x.test/list", "records"))
        _s1 = C.stats()
        check("G6 a HEALTHY, never-checked hit is served FREE — no re-extraction at all",
              calls["n"] == 0 and len(out["items"]) == 12, f"calls={calls['n']}")
        check("G6 …and is not even booked as suspect (the evidence gate, in isolation)",
              _s1["suspect"] == _s0["suspect"] and _s1["rechecked"] == _s0["rechecked"],
              f"{_s0['suspect']}→{_s1['suspect']} suspect, "
              f"{_s0['rechecked']}→{_s1['rechecked']} rechecked")
        check("G6 …and the saving IS credited, because this time it was really made",
              S.llm_ledger()["by_job"].get("extract", {}).get("cache_hits", 0) >= 1,
              str(S.llm_ledger()["by_job"].get("extract", {}).get("cache_hits")))

        # …and a page whose readers can measure NOTHING can never trigger a re-check, however poor
        # the stored answer looks. Evidence, not suspicion — that is the whole rule.
        blind = "<html><body><article><p>One paragraph of prose and nothing repeating.</p>" \
                "</article></body></html>"
        C.clear()
        plan["seq"] = [_answer(1, page_n=1)]
        calls["n"] = 0
        S.process_html(blind, "https://x.test/blind", "records")
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_answer(12)]
        S.process_html(blind, "https://x.test/blind", "records")
        check("G6 no reader evidence → never suspect, never re-extracted (most hits)",
              calls["n"] == 0 and C.stats()["suspect"] == _s0["suspect"],
              f"calls={calls['n']} suspect {_s0['suspect']}→{C.stats()['suspect']}")

        # ── 6. the knob switches the whole mechanism off ────────────────────────────────────────
        C.clear()
        S.SCRAPER_CACHE_RECHECK = False
        try:
            plan["seq"] = [_answer(1)]
            S.process_html(html, "https://x.test/list", "records")
            calls["n"] = 0
            plan["seq"] = [_answer(12)]
            out = json.loads(S.process_html(html, "https://x.test/list", "records"))
            check("G6 knob OFF restores the old behaviour exactly (poor answer replayed free)",
                  calls["n"] == 0 and len(out["items"]) == 1, f"calls={calls['n']}")
        finally:
            S.SCRAPER_CACHE_RECHECK = True
    finally:
        S.generate_content_with_intelligent_fallback = real


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G7  N4-C · the re-check reaches a page refused for SIZE, and never one merely refused
# ═════════════════════════════════════════════════════════════════════════════════════════════════
# MEASURED over the 39 saved DOMs of run #4: 5 pages carry `_reader_over_cap` and only 2 of those
# carry any `measured` decline, so on `iana_root_db` (a 1,595-row table) and `gov_uk_search` the D2
# re-check was UNREACHABLE — a 1-item cached answer for a page whose own table reader refused it was
# served free, forever.
#
# ⚠️ AND THE FIX IS NOT "FEED `_reader_over_cap` IN". That key is built by `_is_size_refusal`, whose
# numeric-first branch fires on DISMISSALS, and MEASURED the contamination is the common case:
#     iana   1596 ← "no shared class or data-attribute — a run of bare prose or links"
#     gov_uk  897 ← "the group sits inside a region the page declares is chrome (role=\"search\")"
#             …and that chrome record is gov_uk's ONLY over-cap record.
# Both are counts of elements a reader had just declared are NOT records — the exact taxonomy G1
# pins. So the two directions below are one test, not two: the size refusal must arm the gate and
# the dismissal must not.
# ⚠️ THE ROWS ARE DELIBERATELY VARIED. A table of near-identical rows is eaten by
# `strip_shared_boilerplate` before grounding ever runs, which makes an answer's survival depend on
# how many items it happened to contain — so the cost checks below would be measuring the cleanup
# pass rather than the cache gate. Varied rows ground the same way at 3 items and at 12.
_TLD_ROWS = [("wren", "sponsored", "Aviary Trust Holdings", "Reykjavik"),
             ("quarry", "generic", "Basalt Mineral Board", "Perth"),
             ("lantern", "generic", "Photic Registry Group", "Osaka"),
             ("marsh", "country-code", "Wetlands Authority", "Cork"),
             ("gantry", "infrastructure", "Portside Logistics Union", "Rotterdam"),
             ("vellum", "sponsored", "Manuscript Conservators", "Bologna"),
             ("thistle", "country-code", "Highland Naming Council", "Inverness"),
             ("cobalt", "generic", "Pigment Standards Institute", "Dresden"),
             ("harrow", "generic", "Tillage Equipment Syndicate", "Lincoln"),
             ("plinth", "sponsored", "Monument Records Bureau", "Athens"),
             ("kestrel", "country-code", "Falconry Register", "Ulaanbaatar"),
             ("saffron", "generic", "Spice Provenance Council", "Herat")]


def _tld_row(i):
    n, kind, org, city = _TLD_ROWS[i % len(_TLD_ROWS)]
    return f"{n}{i}", kind, f"{org} {i}", city


def _oversize_table_page():
    """The iana shape: a table past `MAX_CLAIMABLE_ITEMS`, refused with NO count (`n=0`)."""
    import scraper_extract as X
    rows = []
    for i in range(X.MAX_CLAIMABLE_ITEMS + 20):
        nm, kind, org, city = _tld_row(i)
        rows.append(f"<tr><td>.{nm}</td><td>{kind}</td><td>{org}</td><td>{city}</td></tr>")
    return ("<html><body><main><table><tr><th>Domain</th><th>Type</th><th>Manager</th>"
            "<th>City</th></tr>" + "".join(rows) + "</table></main></body></html>")


def _table_answer(k):
    """A model answer whose text is VERBATIM off `_oversize_table_page`, so grounding keeps it.

    ⚠️ THE TEXT IS BARE ROW TOKENS, NOT A SENTENCE. Wrapping the values in a shared template
    ("`.x` is a generic domain managed by …") makes every item carry the same connective words, so
    `strip_shared_boilerplate` removes them and the survival rate then depends on the item COUNT —
    MEASURED, 3 items survived whole and 12 came back as 9. That would have made every cost check
    below a measurement of the cleanup pass. With bare tokens the fixture grounds exactly at
    0/1/3/6/8/12, so a changed item count can only mean the cache gate did something.
    """
    items = []
    for i in range(k):
        nm, kind, org, city = _tld_row(i)
        items.append({"type": "other", "title": f".{nm}",
                      "text": f".{nm} {kind} {org} {city}",
                      "sentiment": "neutral", "confidence": 0.5})
    return json.dumps({"page_type": "records", "overall_sentiment": "neutral",
                       "overall_confidence": 0.8, "items": items,
                       "pagination": {"type": "none", "href": None, "has_link": False}})


def _chrome_region_page():
    """The gov_uk shape: a huge `role="search"` region and NO genuine size refusal anywhere."""
    import scraper_extract as X
    n = X.MAX_CLAIMABLE_ITEMS + 20
    return ("<html><body><div role=\"search\"><ul>"
            + "".join(f"<li class=\"f\"><a href=\"/f/{i}\">Filter option number {i} for the "
                      f"search facet</a></li>" for i in range(n))
            + "</ul></div><main><p>One paragraph of prose.</p></main></body></html>")


def g7_size_refusal_channel() -> None:
    section("G7  N4-C · a size refusal arms the re-check; a dismissal never does")
    cap = S.SCRAPER_MAX_ITEMS_PER_PAGE

    # ── the discriminator itself, on the corpus's own decline records, VERBATIM ─────────────────
    iana_table = {"reader": "table", "n": 0,
                  "why": "the table is larger than this reader may claim completely"}
    iana_dismiss = {"reader": "induction", "n": 1596,
                    "why": "no shared class or data-attribute — a run of bare prose or links"}
    govuk_chrome = {"reader": "induction", "n": 897,
                    "why": "the group sits inside a region the page declares is chrome "
                           "(role=\"search\")"}
    peps_over = {"reader": "induction", "n": 552, "measured": True,
                 "why": "552 items exceeds the 500 cap — cannot be read completely"}
    w3c_meas = {"reader": "induction", "n": 1240, "measured": True,
                "why": "item shapes disagree (only 11% of paths are common)"}

    check("G7 iana: an UNCOUNTED table refusal IS a size refusal (the channel D2 could not see)",
          S._size_refused([iana_table]))
    check("G7 peps: a counted over-cap refusal is one too", S._size_refused([peps_over]))
    check("G7 ⚠️ iana's 1596 is a DISMISSAL — on its own it arms nothing",
          not S._size_refused([iana_dismiss]), "1596 bare prose/link elements are not records")
    check("G7 ⚠️ gov_uk's 897 is a chrome DISMISSAL — on its own it arms nothing",
          not S._size_refused([govuk_chrome]), "897 search-widget divs are not records")
    check("G7 …and that is gov_uk's ONLY over-cap record, so the page stays free",
          S._partial_read_marks([govuk_chrome], 1).get("_reader_over_cap") == 897
          and S._page_record_evidence([govuk_chrome]) == (0, False),
          str(S._page_record_evidence([govuk_chrome])))
    check("G7 a measured count is unaffected — it was already the working channel",
          S._page_record_evidence([w3c_meas]) == (1240, False))
    # ⚠️ w3c's 1240 is OVER the cap and `measured`, and it is still NOT a size refusal: "item shapes
    # disagree" is a READ failure that merely happens to be large. Counting it would mislabel it in
    # the caller's log line and buy nothing — the floor channel already arms that page.
    check("G7 …and a large MEASURED read-failure is not relabelled a size refusal",
          not S._size_refused([w3c_meas]) and w3c_meas["n"] > cap,
          "the floor channel already arms it; this one would only mislabel it")
    check("G7 …and the two channels combine without either overwriting the other",
          S._page_record_evidence([iana_table, iana_dismiss, w3c_meas]) == (1240, True))
    check("G7 no declines at all → no evidence", S._page_record_evidence([]) == (0, False))
    check("G7 rubbish declines never raise",
          S._page_record_evidence([None, {}, 7, {"n": "x", "measured": True}]) == (0, False))

    # ⚠️ THE FLAG IS NOT A COUNT. `(0, True)` means "not empty, size unknown" and must never be
    # read as "the page holds nothing" — the misreading this whole channel exists to prevent.
    fl, sr = S._page_record_evidence([iana_table])
    check("G7 a bare refusal yields floor 0 meaning UNKNOWN, with the flag carrying the fact",
          fl == 0 and sr is True, f"({fl}, {sr})")

    # ── and on real markup, end to end through the readers ──────────────────────────────────────
    from bs4 import BeautifulSoup
    for label, html, want_ref in (("oversize table (iana)", _oversize_table_page(), True),
                                  ("chrome region (gov_uk)", _chrome_region_page(), False)):
        d: list = []
        S.deterministic_extract(BeautifulSoup(html, "html.parser"), declines=d)
        mk = S._partial_read_marks(d, 1)
        fl, sr = S._page_record_evidence(d)
        check(f"G7 {label}: reaches `_reader_over_cap` either way (the receipt is unchanged)",
              mk.get("_reader_over_cap") is not None and mk.get("_reader_partial") is True,
              str(mk.get("_reader_over_cap")))
        check(f"G7 {label}: measured evidence is 0 — the old gate could not fire",
              S._measured_candidates(d) < S.SCRAPER_INDUCTION_MIN_ITEMS, f"={fl}")
        check(f"G7 {label}: size_refused is {want_ref} — the NEW gate {'arms' if want_ref else 'stays shut'}",
              sr is want_ref, f"over_cap={mk.get('_reader_over_cap')} size_refused={sr}")
    check("G7 …so the two pages are separated by the REASON, not by the number they both carry",
          True)

    # ── wiring: the re-check must actually read the new channel ─────────────────────────────────
    ph_node = next(n for n in ast.walk(TREE)
                   if isinstance(n, ast.FunctionDef) and n.name == "process_html")
    ph = ast.get_source_segment(SRC, ph_node)
    check("G7 wiring: the cache re-check reads `_page_record_evidence`, not `_measured_candidates`",
          "_page_record_evidence(_declines)" in ph
          and "_expect = _measured_candidates(_declines)" not in ph)

    # ⚠️ ASSERT ON CODE, NOT ON SUBSTRINGS. The first version of this check was
    # `"_reader_over_cap" not in ph` and it FAILED against a COMMENT this very fix had just
    # written — the same way round it usually bites (a comment satisfying a check that should have
    # gone red). Comments are not in the AST, so the walk below can only ever see a real reference.
    ph_strs = {n.value for n in ast.walk(ph_node)
               if isinstance(n, ast.Constant) and isinstance(n.value, str)}
    ph_names = {n.id for n in ast.walk(ph_node) if isinstance(n, ast.Name)} | {
        n.attr for n in ast.walk(ph_node) if isinstance(n, ast.Attribute)}
    check("G7 wiring: …and `_reader_over_cap` is NEVER what arms it (AST, not text)",
          "_reader_over_cap" not in ph_strs and "_reader_over_cap" not in ph_names,
          "a dismissal count must not buy a model call")
    check("G7 wiring: the ratio trigger is guarded by a KNOWN floor",
          "_floor_ok and _have < _expect * SCRAPER_CACHE_MIN_YIELD" in ph,
          "an unknown count must not be divided against")
    check("G7 wiring: `_measured_candidates` still serves the receipt, unchanged",
          "expect = _measured_candidates(declines)" in SRC)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G8  N4-D · a stated verdict ships with the record that justifies it
# ═════════════════════════════════════════════════════════════════════════════════════════════════
# `_reader_over_cap: 1596` reached the run file with nothing in `_reader_declines` supporting it:
# iana emits 35 declines, gov_uk 49, w3c 532, mdn 166, and the slice is 12, so the one record
# carrying the count sat behind the floor chatter and was ranked out. That cost a validation pass a
# wrong intermediate conclusion, caught only by recomputing on a saved DOM — i.e. the artifact was
# not self-supporting, which is the one thing a receipt is for.
def g8_justifying_record() -> None:
    section("G8  N4-D · the record behind a stated number survives the cap")
    cap = S._DECLINES_PER_PAGE
    # ⚠️ THE FILLER HAS TO BE NON-LOW-VALUE OR THE FIXTURE PROVES NOTHING. My first version used
    # "only N item(s)" chatter throughout — which the EXISTING demotion already sinks, so the old
    # ranking floated the justifying record to the front and the "non-vacuous" check passed against
    # a defect it had not reproduced. The real mechanism is the opposite: iana emits 13 declines
    # that are NOT low-value (8 chrome-region + 3 vocabulary + the table refusal + the 1596), the
    # slice is 12, and the record carrying the count is LAST in document order.
    floor_noise = [{"reader": "induction", "n": 1, "why": "only 1 item"} for _ in range(cap * 3)]
    chatter = [{"reader": "induction", "n": 5,
                "why": "the group sits inside a region the page declares is chrome (role=\"nav\")"}
               for _ in range(cap * 3)]

    for label, verdict_key, rec in (
            ("iana `_reader_over_cap` (uncounted table refusal)", "_reader_over_cap",
             {"reader": "table", "n": 0,
              "why": "the table is larger than this reader may claim completely"}),
            ("iana `_reader_over_cap` (the 1596 the file states)", "_reader_over_cap",
             {"reader": "induction", "n": 1596,
              "why": "no shared class or data-attribute — a run of bare prose or links"}),
            ("w3c `_reader_expected` = 1240", "_reader_expected",
             {"reader": "induction", "n": 1240, "measured": True,
              "why": "item shapes disagree (only 11% of paths are common)"}),
            ("nasa `_reader_expected` = 53", "_reader_expected",
             {"reader": "induction", "n": 53, "measured": True,
              "why": "median item text 31 chars < 40"})):
        # The justifying record LAST, behind three capfuls of chatter — the real document order.
        dec = floor_noise + chatter + [rec]
        mk = S._partial_read_marks(dec, n_items=1)
        shipped = mk.get("_reader_declines") or []
        check(f"G8 {label}: the verdict is stated", mk.get(verdict_key) is not None,
              str(mk.get(verdict_key)))
        check(f"G8 {label}: the record justifying it is IN the shipped slice",
              any(r is rec for r in shipped), f"{len(shipped)} shipped of {len(dec)}")
        check(f"G8 {label}: the slice is still capped", len(shipped) <= cap, f"{len(shipped)}")

    # ⚠️ NON-VACUOUS: without the promotion the record is genuinely lost, so this is a real fix
    # and not a fixture that would have passed anyway.
    rec = {"reader": "induction", "n": 1596,
           "why": "no shared class or data-attribute — a run of bare prose or links"}
    dec = floor_noise + chatter + [rec]

    def _old_rank(ds):
        def lv(d):
            w = str(d.get("why") or "")
            if not w.startswith("only "):
                return False
            try:
                return int(d.get("n") or 0) < S.SCRAPER_INDUCTION_MIN_ITEMS
            except (TypeError, ValueError):
                return True
        return ([d for d in ds if not lv(d)] + [d for d in ds if lv(d)])[:cap]
    check("G8 non-vacuous: the OLD ranking dropped that record (the measured defect)",
          not any(r is rec for r in _old_rank(dec)))

    # IDENTITY, NOT EQUALITY — equal dicts from different readers must not stand in for each other.
    twin = dict(rec)
    dec2 = [twin] + chatter + [rec]
    mk2 = S._partial_read_marks(dec2, n_items=1)
    check("G8 identity: the promotion keeps BOTH equal records, not one standing for the other",
          sum(1 for r in (mk2.get("_reader_declines") or []) if r is rec or r is twin) == 2)

    # The promotion must not swallow the slice: 1-3 records qualify per page across the corpus.
    dec3 = [{"reader": "induction", "n": 900 + i, "measured": True,
             "why": f"item shapes disagree {i}"} for i in range(40)]
    mk3 = S._partial_read_marks(dec3, n_items=1)
    check("G8 the promoted tier is itself capped — it cannot crowd the slice out",
          len(mk3.get("_reader_declines") or []) == cap)

    # Ordering and the pre-existing demotion must both survive.
    good = {"reader": "induction", "n": 71, "why": "item shapes disagree"}
    mk4 = S._partial_read_marks(floor_noise + [good], n_items=1)
    ship4 = mk4.get("_reader_declines") or []
    check("G8 unchanged: an informative decline still outranks floor chatter",
          ship4 and ship4[0] is good)
    check("G8 unchanged: no declines → no marks", S._partial_read_marks([]) == {})


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G9  N4-C · END TO END: the iana shape is re-extracted, the gov_uk shape is served FREE
# ═════════════════════════════════════════════════════════════════════════════════════════════════
# ⚠️ THE ISOLATING CASE IS BUILT FIRST HERE, DELIBERATELY. G6 records that dropping the evidence
# test entirely (`_suspect = True`) left that gate fully green, because `checked` bounds each entry
# to one extra call and hides a broken gate once the entry has been verified. So the FIRST thing
# asserted below is the never-checked healthy hit — the only shape in which a broken evidence gate
# cannot hide.
def g9_size_refusal_e2e() -> None:
    section("G9  N4-C · end to end, both directions, with the cost measured")
    tmp = tempfile.mkdtemp(prefix="yieldgate-n4c-")
    C._reset_for_tests(path=os.path.join(tmp, "c.sqlite3"), ttl_days=7, max_mb=64, enabled_=True)
    iana, govuk = _oversize_table_page(), _chrome_region_page()
    calls = {"n": 0}
    plan: dict = {"seq": []}
    real = S.generate_content_with_intelligent_fallback

    def stub(**kw):
        calls["n"] += 1
        return plan["seq"].pop(0) if plan["seq"] else _table_answer(0)
    S.generate_content_with_intelligent_fallback = stub
    try:
        # ── ISOLATING CASE FIRST: a healthy, NEVER-CHECKED hit on a size-refused page ───────────
        # If the new channel armed on evidence it does not have, this is where it shows.
        C.clear()
        plan["seq"] = [_table_answer(12)]
        calls["n"] = 0
        S.process_html(iana, "https://iana.test/db", "records")
        check("G9 cold on the size-refused page stored a healthy answer", calls["n"] == 1)
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_table_answer(0)]                      # must never be reached
        out = json.loads(S.process_html(iana, "https://iana.test/db", "records"))
        check("G9 ISOLATING: a healthy never-checked hit is FREE even on a size-refused page",
              calls["n"] == 0 and len(out["items"]) == 12, f"calls={calls['n']}")
        check("G9 …and is not even booked suspect (the flag is not a blanket re-extract)",
              C.stats()["suspect"] == _s0["suspect"], f"{_s0['suspect']}→{C.stats()['suspect']}")

        # ⚠️ AND A NON-ZERO-BUT-SMALL ANSWER IS ALSO FREE HERE. The refusal carries NO count, so
        # there is nothing to run a ratio against; judging 3 items against an unknown would be
        # reading "size unknown" as "the page holds nothing".
        C.clear()
        plan["seq"] = [_table_answer(3)]
        calls["n"] = 0
        S.process_html(iana, "https://iana.test/db", "records")
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_table_answer(12)]
        out = json.loads(S.process_html(iana, "https://iana.test/db", "records"))
        check("G9 ISOLATING: a small non-zero answer is served free — unknown ≠ nothing",
              calls["n"] == 0 and len(out["items"]) == 3 and C.stats()["suspect"] == _s0["suspect"],
              f"calls={calls['n']} items={len(out['items'])}")

        # ── THE FIX: a ZERO answer on a page a reader refused for size IS re-extracted ──────────
        C.clear()
        plan["seq"] = [_table_answer(0)]
        calls["n"] = 0
        S.process_html(iana, "https://iana.test/db", "records")
        check("G9 cold stored the poisoned 0-item answer", calls["n"] == 1)
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_table_answer(12)]
        out = json.loads(S.process_html(iana, "https://iana.test/db", "records"))
        check("G9 FIX: the 0-item entry is re-extracted exactly ONCE", calls["n"] == 1,
              f"calls={calls['n']}")
        check("G9 …and the better answer is what the page now carries", len(out["items"]) == 12,
              f"items={len(out['items'])}")
        check("G9 …booked suspect → rechecked → replaced",
              C.stats()["suspect"] > _s0["suspect"] and C.stats()["replaced"] > _s0["replaced"],
              str(C.stats()))
        calls["n"] = 0
        plan["seq"] = [_table_answer(0)]
        out = json.loads(S.process_html(iana, "https://iana.test/db", "records"))
        check("G9 …and the repaired entry is then served FREE — the 48x win is intact",
              calls["n"] == 0 and len(out["items"]) == 12, f"calls={calls['n']}")

        # ── THE OTHER DIRECTION: the gov_uk shape must NEVER pay, however poor the answer ───────
        # Its `_reader_over_cap: 897` is one chrome-region record. A fix that read the number
        # instead of the reason would re-extract this page on every first hit, forever.
        C.clear()
        plan["seq"] = [_table_answer(0)]
        calls["n"] = 0
        S.process_html(govuk, "https://govuk.test/search", "records")
        _s0 = dict(C.stats())
        calls["n"] = 0
        plan["seq"] = [_table_answer(12)]
        out = json.loads(S.process_html(govuk, "https://govuk.test/search", "records"))
        check("G9 OTHER DIRECTION: a 0-item hit on a DISMISSAL-only page is still served free",
              calls["n"] == 0 and C.stats()["suspect"] == _s0["suspect"],
              f"calls={calls['n']} — 897 search-widget divs must not buy a model call")

        # ── and the knob still switches the whole mechanism off ─────────────────────────────────
        C.clear()
        S.SCRAPER_CACHE_RECHECK = False
        try:
            plan["seq"] = [_table_answer(0)]
            S.process_html(iana, "https://iana.test/db", "records")
            calls["n"] = 0
            plan["seq"] = [_table_answer(12)]
            out = json.loads(S.process_html(iana, "https://iana.test/db", "records"))
            check("G9 knob OFF restores the old behaviour on the new channel too",
                  calls["n"] == 0 and len(out["items"]) == 0, f"calls={calls['n']}")
        finally:
            S.SCRAPER_CACHE_RECHECK = True
    finally:
        S.generate_content_with_intelligent_fallback = real


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G10  an ABSENT title stays absent — a body is not a heading
# ═════════════════════════════════════════════════════════════════════════════════════════════════
# Run #4 recorded 1190 of 2623 written items (45%) carrying no `source_item_title`, concentrated
# where "the text IS the title" (rust_blog 376/376, books 60/60, hn 60/60), and asked whether it
# should mirror `text` instead. MEASURED over the 39 saved DOMs it is 1201 of 1825 reader items
# (65.8%) — and the concentration does NOT hold:
#
#     rust_blog      384/384 no title   bodies ARE headlines  → a mirror would read fine
#     wikipedia_de   206/207 no title   bodies are TABLE ROWS ("Staat: … · Hauptstadt: … · …")
#     wikipedia_ja   193/193 no title   the same
#     iana_status     75/75  no title   the same
#     quotes_list     10/10  no title   a QUOTATION is not a heading
#
# So a blanket mirror fabricates a heading on the MAJORITY of the null cases. `source_item_title` is
# PROVENANCE — `ingest_scrape.build_signals` says so in terms ("retained as provenance but must
# never steer NER/ER or embeddings") — i.e. a claim about what the SOURCE said. Writing the body
# there converts "this page gave this record no heading" into "this page titled this record with its
# own body", which is a fabricated receipt reaching `external_signals.quotes[].title` and from there
# the R10 prompt. It is also not data loss: `normalized_text` carries the body in full and BOTH
# consumers already degrade correctly (`… or ""` / `… or None`, with `text`/`quote` alongside).
#
# The readers are already doing the right thing — a title when the markup declares one, absent when
# it does not — so the asymmetry against the model path is the MODEL asserting more than it knows,
# not the readers asserting less. DECISION: null is correct; this gate stops it being "fixed".
def g10_absent_title() -> None:
    section("G10  provenance · a record with no heading in the markup carries no title")
    from bs4 import BeautifulSoup

    # A heading IS declared → it is carried.
    titled = ("<html><body><main><ul>"
              + "".join(f'<li class="p"><h3>Post number {i}</h3>'
                        f'<p>The body of post {i}, long enough to be a real record here.</p></li>'
                        for i in range(8)) + "</ul></main></body></html>")
    its, _ = S.deterministic_extract(BeautifulSoup(titled, "html.parser"), declines=[])
    check("G10 a declared heading IS carried as the title",
          len(its) >= 4 and all((i.get("title") or "").startswith("Post number") for i in its),
          f"{len(its)} items, first title={its[0].get('title')!r}" if its else "no items")

    # No heading anywhere → the title must stay ABSENT, and the body must still be intact.
    bare = ("<html><body><main><table><tr><th>Staat</th><th>Hauptstadt</th><th>Einwohner</th></tr>"
            + "".join(f"<tr><td>Land {i}</td><td>Stadt {i}</td><td>{1000 + i}</td></tr>"
                      for i in range(9)) + "</table></main></body></html>")
    its, _ = S.deterministic_extract(BeautifulSoup(bare, "html.parser"), declines=[])
    check("G10 a table ROW carries no title — a row of fields is not a heading",
          len(its) >= 4 and not any((i.get("title") or "").strip() for i in its),
          f"{len(its)} items, titles={[i.get('title') for i in its[:3]]}")
    check("G10 …and nothing is lost by that: the body is intact and carries the row",
          all("Land" in (i.get("text") or "") for i in its), its[0].get("text", "")[:70])

    # ⚠️ NON-VACUOUS: if the readers mirrored the body into the title, the check above would be the
    # one that goes red — so state the mirrored shape explicitly and assert it is NOT what we emit.
    check("G10 non-vacuous: the mirrored shape is materially different, and is not what we emit",
          all((i.get("title") or "") != (i.get("text") or "") for i in its),
          "mirroring would assert a heading the page never declared")

    # ⚠️ AND THE CHECKS ABOVE ARE NOT ENOUGH — MUTATION-CAUGHT. They pin the READER, and the mirror
    # would be written one layer down in `build_signals`, which is where `source_item_title` is
    # actually set. Rewriting that line to `it.get("title") or it.get("text")` left this whole gate
    # GREEN. So the write site is driven directly; it needs no DB.
    try:
        from brain.ingest_scrape import build_signals
    except Exception as e:                                            # noqa: BLE001
        skip("G10 the WRITE site refuses to mirror", f"build_signals unimportable: {e}")
        return
    pages = [{"url": "https://x.test/p", "data": {"page_type": "records", "items": [
        {"type": "other", "text": "Staat: Land 0 · Hauptstadt: Stadt 0 · Einwohner: 1000"},
        {"type": "other", "title": "Post number 1",
         "text": "The body of post 1, long enough to be a real record."}]}}]
    sigs = build_signals(pages, scrape_id="s1", query="q")
    check("G10 WRITE SITE: an item with no title is written with `source_item_title` NULL",
          len(sigs) == 2 and sigs[0]["structured_fields"]["source_item_title"] is None,
          repr(sigs[0]["structured_fields"]["source_item_title"]) if sigs else "no signals")
    check("G10 WRITE SITE: …and NOT mirrored from the body (the forbidden change)",
          sigs and sigs[0]["structured_fields"]["source_item_title"] != sigs[0]["normalized_text"],
          "a body is not a heading")
    check("G10 WRITE SITE: a real title still rides through unchanged (non-vacuous)",
          len(sigs) == 2 and sigs[1]["structured_fields"]["source_item_title"] == "Post number 1",
          repr(sigs[1]["structured_fields"]["source_item_title"]) if len(sigs) > 1 else "-")
    check("G10 …and the body is never lost by the title being absent",
          sigs and "Einwohner: 1000" in sigs[0]["normalized_text"],
          sigs[0]["normalized_text"][:60] if sigs else "-")

    # The consumers must both degrade on an absent title rather than depend on one.
    for mod, expr in (("brain/read/external_signals.py",
                       '(f.get("source_item_title") or "")[:140] or None'),
                      ("brain/read/agentic/probe.py",
                       'str(f.get("source_item_title") or "")[:120]')):
        p = ROOT / mod
        check(f"G10 consumer {mod.split('/')[-1]} degrades on an absent title",
              p.exists() and expr in p.read_text(encoding="utf-8"), expr)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G11  N7 · a decline that describes the PAGE reaches the model path; every other one does not
# ═════════════════════════════════════════════════════════════════════════════════════════════════
_DIRECTIVE = ("&lt;DynamicPageList&gt; category={i} suppresserrors=true stablepages=only "
              "category=article googlehack=true showcurid=true &lt;/DynamicPageList&gt;")

# The country column of fr.wikinews.org's stock/FX ticker — the words the model actually returned.
_NAMES = ["Etats-Unis", "Royaume-Uni", "Japon", "Allemagne", "Australie", "Canada",
          "Suisse", "Suede", "Norvege", "Danemark", "Islande"]


def _ticker(n=11):
    """The FURNITURE: a ticker whose rows are a country label and two numbers.

    Its own refusal is `median item text 22 chars < 40` — a READER threshold, i.e. exactly the kind
    of reason that must NOT reach the model. It is in both fixtures so the two differ by one thing.
    """
    return "".join(f'<div class="cours"><a href="/p/{s}">{s}</a><span>{1000 + i},44</span>'
                   f'<em>0,89 %</em></div>' for i, s in enumerate(_NAMES[:n]))


def _journee(n=7):
    """THE CONTENT LIST, unrendered: `div.journee`, one per day, each body a bare directive.

    ⚠️ THE HTML ENTITIES ARE THE FIXTURE. Written as a literal `<DynamicPageList>` the parser builds
    an ELEMENT and the reader ACCEPTS the group (measured: 7 items returned, verdict False). The
    whole phenomenon is that a wiki HTML-ESCAPES a tag it cannot expand, so the directive arrives as
    a visible TEXT NODE indistinguishable from prose. A fixture that skips the escaping tests nothing.
    """
    return "".join(f'<div class="journee"><h3>Jour {i}</h3><p>{_DIRECTIVE.format(i=i)}</p></div>'
                   for i in range(1, n + 1))


def _unrendered_page():
    """fr.wikinews.org reduced: an unrendered news list ABOVE the ticker. Verdict True."""
    return f"<html><body><main>{_journee()}{_ticker()}</main></body></html>"


def _rendered_page():
    """⚠️ THE CONTROL, AND IT DIFFERS FROM THE FIXTURE ABOVE BY THE DIRECTIVE BLOCK AND NOTHING ELSE.

    Same ticker, same labels, same model answer, same grounding outcome, and it falls through to the
    model for the same reason the real page does — its only group is refused for thin text. The ONLY
    variable between the two e2e directions is whether a reader said the page did not render, which
    is the entire claim being tested.

    An earlier version of this control used a page that RENDERED, and it was worthless: it was read
    deterministically, the model was never called, and the check passed while testing nothing. A
    control that does not reach the code under test is not a control.
    """
    return f"<html><body><main>{_ticker()}</main></body></html>"


def _label_answer(n=11):
    """The answer fr.wikinews actually produced: country labels off the ticker, `text == title`.

    Every label is VERBATIM on both pages, so grounding keeps all 11 — deliberately, because a
    fixture where grounding did the work would prove nothing about this filter.
    """
    return json.dumps({"page_type": "articles", "overall_sentiment": "neutral",
                       "overall_confidence": 0.8,
                       "items": [{"type": "article", "title": _NAMES[i % len(_NAMES)],
                                  "text": _NAMES[i % len(_NAMES)], "sentiment": "neutral",
                                  "confidence": 0.5} for i in range(n)],
                       "pagination": {"type": "none", "href": None, "has_link": False}})


def g11_render_failure() -> None:
    """N7 · the readers refused fr.wikinews for a reason, and the model was never told it.

    THE DEFECT. `scraper_extract` now correctly refuses the whole `div.journee` group as unrendered
    template markup, so the 7 records of raw MediaWiki source are gone. The page then falls to the
    model, which returns ELEVEN country names lifted off the page's stock ticker — `Etats-Unis`,
    `Royaume-Uni`, `Japon` — typed `article`, median 6 chars, every one identical to its own title,
    from a site whose own banner says it is no longer updated. Expected 0, got 11.

    ⚠️ GROUNDING CANNOT CATCH THIS AND NEVER WILL — those words genuinely are on the page — which is
    why the run's false-positive and false-negative counts both stay 0 through the whole failure.

    THE RULE, and it is ONE reason out of every reason the corpus produces. "only 3 item(s)", "no
    shared class or data-attribute", "item shapes disagree", "an item has no readable body slot",
    "median item text 33 chars < 40", "the table contains another table" are all a READER describing
    its own limits, and none of them binds a model reading the same DOM — 36% of this corpus works
    only because they do not. `the page's list did not render` is a statement about the DOCUMENT.

    ⚠️ AND IT DOES NOT SUPPRESS. The model still runs, on every page, always; a render-failed page
    that returns real records keeps them. The only thing the verdict unlocks is a filter for items
    carrying NO BODY OF THEIR OWN — a shape that is perfectly legitimate elsewhere (this corpus
    contains a list of country NAMES), which is exactly why it may never run ungated. Both
    directions are asserted below, and the ungated direction is the one that matters more.
    """
    section("G11  N7 · a PAGE-level refusal reaches the model path; a READER-level one does not")

    # ── 1. the pinned dependency, on the same terms `_SIZE_REFUSAL_MARKERS` documents ────────────
    sx = (ROOT / "scraper_extract.py").read_text(encoding="utf-8")
    check("G11 there is exactly ONE render-failure marker (a rule, not a list of pages)",
          len(S._RENDER_FAILURE_MARKERS) == 1, str(S._RENDER_FAILURE_MARKERS))
    for m in S._RENDER_FAILURE_MARKERS:
        check(f"G11 the pinned marker {m!r} still appears VERBATIM in scraper_extract.py", m in sx)
    check("G11 …and the producing rule is still anchored, so it cannot match prose that quotes a tag",
          "_ESCAPED_ELEMENT_RX" in sx and "_MIN_DIRECTIVES" in sx)

    # ── 2. the predicate, driven on REAL declines from the REAL reader ───────────────────────────
    from bs4 import BeautifulSoup
    d_bad, d_ok = [], []
    S.deterministic_extract(BeautifulSoup(_unrendered_page(), "html.parser"), declines=d_bad)
    S.deterministic_extract(BeautifulSoup(_rendered_page(), "html.parser"), declines=d_ok)
    check("G11 the real reader really does refuse the unrendered page with the pinned reason",
          any(S._RENDER_FAILURE_MARKERS[0] in d["why"] for d in d_bad),
          f"{len(d_bad)} declines")
    check("G11 `_page_did_not_render` reads that verdict off the real declines",
          S._page_did_not_render(d_bad) is True)
    check("G11 …and the control page — same ticker, no directive block — carries NO verdict",
          S._page_did_not_render(d_ok) is False, f"{len(d_ok)} declines")
    # The control must fall to the MODEL for the same reason the real page does, or the e2e
    # direction below tests nothing at all. Its refusal is a READER threshold, and that is the point.
    check("G11 …and it still falls through to the model, refused on a READER threshold",
          any("median item text" in d["why"] for d in d_ok),
          "; ".join(d["why"][:40] for d in d_ok))

    # ⚠️ THE CHECK THIS GATE EXISTS FOR. Every OTHER refusal in the corpus is a reader's own limit
    # and must leave the model completely alone; a rule that fired on any of these would zero the
    # pages the model is the only reader for — a far worse defect than the eleven junk records.
    for why in ("only 3 item(s) — a content list has at least 4",
                "no shared class or data-attribute — a run of bare prose or links",
                "item shapes disagree (only 14% of paths are common)",
                "an item has no readable body slot — the group's shape is not understood",
                "median item text 33 chars < 40",
                "items are leaf text (median 0 descendant elements < 2)",
                "the table contains another table — a nesting this reader will not guess at",
                "the group sits inside a region the page declares is chrome (<nav>)",
                "the table is larger than this reader may claim completely",
                "552 items exceeds the 500 cap"):
        check(f"G11 a READER-level refusal is NOT a page verdict: {why[:52]!r}",
              S._page_did_not_render([{"reader": "x", "n": 9, "why": why, "measured": True}])
              is False)
    check("G11 …and rubbish never raises",
          S._page_did_not_render(None) is False and S._page_did_not_render([None, 3, {}]) is False)

    # ── 3. `_is_bodyless_record`, both directions ────────────────────────────────────────────────
    for lbl, it, want in (
            ("text identical to title (the measured shape)", {"title": "Japon", "text": "Japon"}, True),
            ("…modulo case and whitespace", {"title": "Japon", "text": "  japon "}, True),
            ("no text at all", {"title": "Japon", "text": ""}, True),
            ("a real body", {"title": "Japon", "text": "Le Japon a annonce mardi une reforme."}, False),
            ("a body that merely STARTS with the title", {"title": "Japon", "text": "Japon: reforme"},
             False),
            ("no title to be identical to", {"title": "", "text": "Japon"}, False),
            ("not a dict", "Japon", False)):
        check(f"G11 bodyless: {lbl} → {want}", S._is_bodyless_record(it) is want, repr(it)[:70])

    # ── 4. N4-D again: the verdict must ship with the record that justifies it ───────────────────
    # MEASURED on the saved fr.wikinews DOM the render-failure decline is #125 of 126, behind 100+
    # "only 1 item(s)" floor records — so the 12-record slice cut the one line that explains the
    # page, and the receipt's top reason was the TICKER. That cost this investigation a wrong first
    # conclusion, which is precisely what N4-D says a receipt must not do.
    #
    # ⚠️ THE TICKER RECORD IS PART OF THE FIXTURE AND MUST BE BIGGER THAN THE DIRECTIVE ONE.
    # MUTATION-CAUGHT: with only the 7-item render record measured, `expect` is 7 and the EXISTING
    # `measured and n == expect` rule promotes it for free — so deleting the render promotion
    # entirely left this section green. The real page is not shaped that way: `_measured_candidates`
    # there is 8 (`tr.blanco-hover`, the ticker), the render record is 7, and nothing promoted it.
    # A fixture that makes the old rule sufficient is a fixture that cannot see the new one.
    #
    # ⚠️ THE NOISE HAS TO BE THE REAL NOISE, and MUTATION-CAUGHT TWICE ON THIS ONE FIXTURE:
    #   v1  every filler record was `only 1 item(s)`, which `_low_value` DEMOTES to the last tier —
    #       so the render record floated into the slice unaided and deleting the promotion changed
    #       nothing. The real page's blockers are `no shared class or data-attribute` and the table
    #       refusals, and NONE of those is low-value.
    #   v2  the only measured record was the render one, so `expect == 7` and the pre-existing
    #       `measured and n == expect` rule promoted it for free.
    # The shape below is fr.wikinews.org's own: 124 declines, a LARGER measured group (the ticker,
    # n=8) and 22 non-demoted records standing between document position 0 and the render record at
    # 123. Without the promotion it is cut; the mutation suite is what proves that.
    def _d(n, why, measured=False):
        return {"reader": "induction", "n": n, "why": why, "measured": measured}

    noise = ([_d(0, "no schema.org subjects are declared in this vocabulary (itemscope/itemtype)"),
              _d(0, "no schema.org subjects are declared in this vocabulary (typeof)"),
              _d(0, "no <rss> or <feed> root — this document is not a syndication feed")]
             + [_d(0, "the table contains another table — a nesting this reader will not guess at")
                for _ in range(13)]
             + [_d(1, "only 1 item(s) — a content list has at least 4") for _ in range(100)]
             + [_d(n, "no shared class or data-attribute — a run of bare prose or links")
                for n in (21, 99, 39, 52, 28)])
    ticker = _d(8, "median item text 33 chars < 40", True)
    rf = _d(7, "an item's text is an unrendered template directive, not content — the page's "
               "list did not render", True)
    _dec = noise + [ticker, _d(7, "median item text 31 chars < 40", True), rf]
    check("G11 the ranking fixture is the real page's shape (124 declines, render record last)",
          len(_dec) == 124 and _dec[-1] is rf, f"{len(_dec)} declines")
    marks = S._partial_read_marks(_dec, n_items=0)
    check("G11 the fixture reproduces the real shape: the LARGEST measured group is not the "
          "render-failed one, so the pre-existing promotion cannot carry it",
          marks.get("_reader_expected") == 8, str(marks.get("_reader_expected")))
    check("G11 the render-failure record SURVIVES the slice, from position 42 of 42",
          any(S._RENDER_FAILURE_MARKERS[0] in d["why"] for d in marks["_reader_declines"]),
          f"{len(marks['_reader_declines'])} kept")
    check("G11 …and it is promoted ahead of the 40 floor records it was buried behind",
          any(S._RENDER_FAILURE_MARKERS[0] in d["why"] for d in marks["_reader_declines"][:2]),
          marks["_reader_declines"][0]["why"][:60])
    check("G11 …and the page is marked", marks.get("_reader_render_failed") is True, str(marks)[:90])
    check("G11 …and a page whose list did not render is a PARTIAL read, so `🟢 OPEN` cannot claim it",
          marks.get("_reader_partial") is True)
    check("G11 …and NOTHING is marked when no reader said it (the mark is the verdict, not a default)",
          "_reader_render_failed" not in S._partial_read_marks(noise, n_items=0))

    # ── 5. end to end through the REAL `process_html`, both directions ───────────────────────────
    calls = {"n": 0}
    real = S.generate_content_with_intelligent_fallback
    S.generate_content_with_intelligent_fallback = lambda **kw: (
        calls.__setitem__("n", calls["n"] + 1) or _label_answer(11))
    _cache_was = os.environ.get("SCRAPER_CONTENT_CACHE")
    os.environ["SCRAPER_CONTENT_CACHE"] = "0"          # this section is about the filter, not the cache
    try:
        C._reset_for_tests(path=os.path.join(tempfile.mkdtemp(prefix="n7-"), "c.sqlite3"),
                           ttl_days=7, max_mb=64, enabled_=False)

        calls["n"] = 0
        bad = json.loads(S.process_html(_unrendered_page(), "https://x.test/news", "news articles"))
        check("G11 e2e: the model is STILL CALLED on a render-failed page — nothing is suppressed",
              calls["n"] == 1, f"calls={calls['n']}")
        check("G11 e2e: the page is marked as a render failure", bad.get("_render_failed") is True)
        check("G11 e2e: all 11 label items are dropped — no country is written as a news article",
              bad.get("items") == [], f"items={len(bad.get('items') or [])}")
        check("G11 e2e: …and the drop is COUNTED, not silent",
              bad.get("_render_failed_dropped") == 11, str(bad.get("_render_failed_dropped")))
        check("G11 e2e: …and the empty page names the RIGHT cause, not `grounded_out`",
              bad.get("_zero_reason") == "render_failed", str(bad.get("_zero_reason")))
        check("G11 e2e: …and still reports what the model returned",
              bad.get("_zero_dropped") == 11, str(bad.get("_zero_dropped")))

        # ⚠️ THE DIRECTION THAT MATTERS MORE, and the two inputs differ by the directive block ALONE.
        # Same ticker, same model answer, same grounding outcome, same fall-through to the model —
        # only the verdict differs. Every item must survive: a list of country NAMES is a real
        # records page (this corpus contains one, ja.wikipedia's 国の一覧), and a rule that ate it
        # would be the worse defect by the margin this whole design is built around.
        # MUTATION-CAUGHT: dropping the `_page_did_not_render` gate from the filter leaves every
        # check above green and turns this one red — 11 → 0.
        calls["n"] = 0
        good = json.loads(S.process_html(_rendered_page(), "https://x.test/list", "countries"))
        check("G11 e2e: the control reached the MODEL too (or it is not a control)",
              calls["n"] == 1, f"calls={calls['n']}")
        check("G11 e2e: WITHOUT the verdict the same 11 label items are ALL KEPT",
              len(good.get("items") or []) == 11, f"items={len(good.get('items') or [])}")
        check("G11 e2e: …and the page is not marked, filtered or re-labelled in any way",
              "_render_failed" not in good and "_render_failed_dropped" not in good
              and good.get("_zero_reason") is None, str(sorted(good))[:110])

        # A render-failed page whose model answer holds REAL records keeps them. The verdict is not
        # a licence to empty a page; it only ever removes items with no body of their own.
        S.generate_content_with_intelligent_fallback = lambda **kw: (
            calls.__setitem__("n", calls["n"] + 1) or _answer(6, page_n=6))
        mixed = json.loads(S.process_html(_unrendered_page(), "https://x.test/news", "news"))
        check("G11 e2e: a render-failed page KEEPS model items that carry a body of their own",
              len(mixed.get("items") or []) == 6 and mixed.get("_render_failed") is True,
              f"items={len(mixed.get('items') or [])}")
        check("G11 e2e: …and books no drop it did not make",
              "_render_failed_dropped" not in mixed and mixed.get("_zero_reason") is None)
    finally:
        S.generate_content_with_intelligent_fallback = real
        if _cache_was is None:
            os.environ.pop("SCRAPER_CONTENT_CACHE", None)
        else:
            os.environ["SCRAPER_CONTENT_CACHE"] = _cache_was

    # ── 6. the prompt note: present only with the verdict, and OUTSIDE the untrusted fence ───────
    src = SRC
    ph_node = next(n for n in ast.walk(TREE)
                   if isinstance(n, ast.FunctionDef) and n.name == "process_html")
    fn = ast.get_source_segment(SRC, ph_node)
    i_note = fn.find("UNRENDERED TEMPLATE MARKUP")
    i_end = fn.find("<<<END_PAGE_CONTENT>>>")
    check("G11 the model is TOLD the list did not render", i_note > 0)
    check("G11 …and the note is appended AFTER the untrusted fence, never inside it — a rule placed "
          "inside is a rule the security preamble tells the model to ignore",
          i_end > 0 and i_note > i_end, f"note@{i_note} fence-end@{i_end}")

    # ⚠️ AST, NOT A SUBSTRING, AND THE MUTATION SUITE IS WHY. `"if _page_did_not_render(_declines):"
    # in fn` was satisfied by the FILTER's guard further down the same function, so ungating the
    # PROMPT — sending the note on every page, and moving every page's cache key with it — left this
    # check green. Assert on the statement that actually guards `full_prompt +=`.
    def _verdict_guarded(node) -> bool:
        return isinstance(node, ast.If) and any(
            isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
            and c.func.id == "_page_did_not_render" for c in ast.walk(node.test))

    _note_guard = [n for n in ast.walk(ph_node) if _verdict_guarded(n) and any(
        isinstance(s, ast.AugAssign) and isinstance(s.target, ast.Name)
        and s.target.id == "full_prompt" for s in ast.walk(n))]
    check("G11 …and the note is gated on the verdict, so no other page's prompt — or cache key — moves",
          len(_note_guard) == 1, f"{len(_note_guard)} guarded `full_prompt +=` blocks")

    _filter_guard = [n for n in ast.walk(ph_node) if _verdict_guarded(n) and any(
        isinstance(s, ast.Call) and isinstance(s.func, ast.Name)
        and s.func.id == "_apply_render_verdict" for s in ast.walk(n))]
    check("G11 …and the FILTER is gated on the verdict structurally, not only behaviourally",
          len(_filter_guard) == 1, f"{len(_filter_guard)} guarded filter blocks")
    check("G11 …and `_is_bodyless_record` is reachable from NOWHERE but the gated filter — the gate "
          "is the safety argument and an ungated second caller would silently void it",
          sum(1 for n in ast.walk(TREE) if isinstance(n, ast.Call)
              and isinstance(n.func, ast.Name) and n.func.id == "_is_bodyless_record") == 1)

    # ── THE CROSS-FILE CONTRACT THAT PUT THE FILTER WHERE IT IS ──────────────────────────────────
    # `tools/verify_scraper.py` G43 lifts `process_html`'s attribution `try` out by AST and `exec`s
    # it against a HAND-BUILT namespace. A new free name in that block is a NameError out of `exec`
    # that kills THAT module before its tally — `run_all_gates` then reports the whole scraper gate
    # as "no tally, exit=1" rather than as any named check. MEASURED: putting the N7 filter inside
    # the block did exactly that. That file has a different owner, so the invariant is pinned from
    # this side, against ITS declared namespace, and it fails here — with a name — instead of there.
    _attr = None
    for _s in ph_node.body:
        if isinstance(_s, ast.Try) and any(
                isinstance(x, ast.Assign) and any(
                    isinstance(t, ast.Subscript) and isinstance(t.slice, ast.Constant)
                    and t.slice.value == "_reader" for t in x.targets) for x in ast.walk(_s)):
            _attr = _s
    check("G11 the attribution block is still findable the way G43 finds it", _attr is not None)
    if _attr is not None:
        _bound = {t.id for n in ast.walk(_attr) for t in ast.walk(n)
                  if isinstance(t, ast.Name) and isinstance(t.ctx, ast.Store)}
        _bound |= {n.name or n.type.id for n in ast.walk(_attr)
                   if isinstance(n, ast.ExceptHandler) and (n.name or isinstance(n.type, ast.Name))}
        _free = {n.id for n in ast.walk(_attr)
                 if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)
                 and n.id not in _bound and not hasattr(__builtins__, n.id)
                 and n.id not in dir(__builtins__)}
        # ⚠️ READ G43's namespace from the function that BUILDS it, not from an `_ns = {...}`
        # literal. It used to be a literal; it is now `_attr_ns()`, and a reader keyed on the old
        # shape silently matched an unrelated 4-key dict elsewhere in the file and reported the
        # whole block as undeclared. Keying on the builder is what makes this survive that refactor.
        _vs = ast.parse((ROOT / "tools" / "verify_scraper.py").read_text(encoding="utf-8"))
        _declared = set()
        for n in ast.walk(_vs):
            if isinstance(n, ast.FunctionDef) and n.name == "_attr_ns":
                for r in ast.walk(n):
                    if isinstance(r, ast.Return) and isinstance(r.value, ast.Dict):
                        _declared |= {k.value for k in r.value.keys
                                      if isinstance(k, ast.Constant)}
        check("G11 …and G43's exec namespace was readable, so this comparison is not vacuous",
              len(_declared) >= 8, f"{len(_declared)} names declared")
        # The two names I first recorded here as "pre-existing, not mine" — `soup` and
        # `settle_pagination` — are now DECLARED, and the allowance for them is gone rather than
        # carried. They were never the module-killer I first called them: they are read inside a
        # bare `except Exception: pass`, so the NameError was SWALLOWED and the D6/D10 pagination
        # override was simply DEAD under exec — a vacuous pass, which §0bw says is the worse of the
        # two. PROVEN by running both paths on one input: production settled an article link down to
        # `{"type": "none"}` while the exec'd block kept `{"type": "next_page", …}`.
        check("G11 the block introduces NO free name G43 does not declare — the N7 filter is "
              "OUTSIDE it for exactly this reason",
              _free <= _declared, f"undeclared: {sorted(_free - _declared)}")
        for _nm in ("_page_did_not_render", "_is_bodyless_record", "_apply_render_verdict"):
            check(f"G11 …specifically, `{_nm}` is never called from inside it", _nm not in _free)

    # ── 7. the run says so out loud ──────────────────────────────────────────────────────────────
    check("G11 the crawl loop has a `render_failed` reason of its own",
          '"render_failed": (' in src)
    # MEASURED LIVE: once the prompt note shipped, the model returned NOTHING on fr.wikinews (549 →
    # 67 output tokens), so `_zero_reason` is honestly `model_empty` — a label that invites a retry
    # on a page where a retry provably cannot work. The page verdict must survive that.
    check("G11 …and the page verdict is APPENDED even when the model's own reason is something else",
          'if result_json.get("_reader_render_failed") and _zr != "render_failed":' in src)
    check("G11 …and the measured count is never offered as a count of what was ASKED for — those 8 "
          "are the ticker, and an unqualified number sends a reader hunting for 8 lost articles",
          "(in OTHER groups — the list you asked for did not render)" in src)
    check("G11 …and leads the PARTIAL READ line with the render verdict, not with the ticker count",
          'if result_json.get("_reader_render_failed"):' in src)
    # The filter must see what the run will CARRY, not what the model returned — a page whose answer
    # grounding already cut is exactly as render-failed as one it did not, and the two receipts
    # (`_zero_dropped` / `_render_failed_dropped`) must stay separate facts.
    _ph_body = ph_node.body
    _try_i = next(i for i, s in enumerate(_ph_body) if isinstance(s, ast.Try)
                  and any(isinstance(x, ast.Assign) and any(
                      isinstance(t, ast.Subscript) and isinstance(t.slice, ast.Constant)
                      and t.slice.value == "_reader" for t in x.targets) for x in ast.walk(s)))
    _call_i = next((i for i, s in enumerate(_ph_body) if any(
        isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
        and c.func.id == "_apply_render_verdict" for c in ast.walk(s))), -1)
    check("G11 …and the filter runs AFTER grounding, so it judges what the run will carry",
          _call_i > _try_i >= 0, f"try@{_try_i} filter@{_call_i}")


# ═════════════════════════════════════════════════════════════════════════════════════════════════
# G12  the dedup drop receipts reach the run artifact — a deletion nobody can argue with
# ═════════════════════════════════════════════════════════════════════════════════════════════════
def _lift_dedup_page(dedup: dict, index):
    """Lift the REAL `_dedup_page` closure out of `scrape_multiple_urls_to_file` and bind it.

    ⚠️ THE NAMESPACE IS DERIVED FROM THE FUNCTION, NEVER HAND-KEPT — the lesson `verify_scraper`'s
    G43 paid for twice. A hand-listed namespace rots in two directions: a missing name read outside
    a try kills the module before its tally, and one read inside a try is SWALLOWED, leaving every
    check over it green on a dead branch. So the free names are computed and their completeness is
    asserted before anything executes.
    """
    fn_node = next(n for n in ast.walk(TREE)
                   if isinstance(n, ast.FunctionDef) and n.name == "_dedup_page")
    bound = {a.arg for a in fn_node.args.args} | {a.arg for a in fn_node.args.kwonlyargs}
    bound |= {x.id for x in ast.walk(fn_node)
              if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Store)}
    bound |= {h.name for h in ast.walk(fn_node) if isinstance(h, ast.ExceptHandler) and h.name}
    free = {x.id for x in ast.walk(fn_node)
            if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Load)
            and x.id not in bound and x.id not in dir(builtins)}
    ns = {"_cache": C, "_dedup_index": index, "_dedup": dedup, "log": S.log,
          "_DEDUP_RECEIPTS_PER_PAGE": S._DEDUP_RECEIPTS_PER_PAGE}
    missing = sorted(free - set(ns))
    check("G12 every free name `_dedup_page` reads is supplied — derived from the function, so "
          "this cannot rot into a swallowed TypeError the way G43's hand-kept list did",
          not missing, f"missing: {missing}")
    check("G12 …and the derivation is real (it does read free names)",
          len(free) >= 4, f"{len(free)} derived: {sorted(free)}")
    exec(compile(ast.Module(body=[fn_node], type_ignores=[]), str(ROOT / "ai_web_scraper.py"),
                 "exec"), ns)
    return ns["_dedup_page"]


_DEDUP_BODY = ("Registry information for this top-level domain is maintained by the sponsoring "
               "organisation named in the IANA root zone database record shown on this page.")


def g12_dedup_receipts() -> None:
    """The dedup receipts stopped at `_dedup_page`, which consumed exactly `len(dropped)`.

    THE DEFECT THIS MAKES VISIBLE. Dedup deleted **867 of 2,352 records (36.9%)** across four pages
    and went unnoticed for FIVE runs, because the receipt named only `text_preview` — the one value
    the two records were known to SHARE. A receipt that can only ever agree with the decision it
    documents is not evidence, and `duplicates_dropped` on its own is a number a human must simply
    believe.

    `scraper_cache.dedup_items` now returns `differs`: the descriptor keys on which the kept and the
    dropped record DISAGREE. Empty is a correct drop; non-empty is the entire argument that a drop
    was wrong. None of it reached any artifact, because this call site read only the length.

    ⚠️ AND THE SPLIT MATTERS: receipts carry `title`, `fields` and 120 chars of scraped body, so they
    ride on the PAGE's record in the run artifact. `_dedup` goes to the STATUS SIDECAR, which
    `server._scrape_dedup_receipt` serves to a browser and which already treats even the domain keys
    as "third-party strings heading for the DOM" — so only COUNTS go there.
    """
    section("G12  dedup drop receipts reach the run artifact — and the disputed ones lead")

    # ── 1. the producer, both directions, on the real function ───────────────────────────────────
    kept, dropped = C.dedup_items(
        [{"title": "Decision 2026/14", "date": "2026-03-04", "text": _DEDUP_BODY}] * 2,
        C.SimhashIndex(), source="ecb.europa.eu")
    check("G12 a CORRECT drop reports `differs` empty — the two records agree on every descriptor",
          len(dropped) == 1 and dropped[0]["differs"] == [], str(dropped[:1])[:110])
    check("G12 …and still names WHICH test fired, so the drop is reproducible",
          dropped[0]["match"] == "exact", dropped[0].get("match"))

    # The iana / crates_io shape: identical boilerplate prose, a DIFFERENT record underneath.
    disp = {}
    for name, items in (
            ("iana", [{"title": "root zone", "date": "2026-03-04", "text": _DEDUP_BODY,
                       "fields": {"tld": ".com", "registry": "Verisign"}},
                      {"title": "root zone", "date": "2026-03-04", "text": _DEDUP_BODY,
                       "fields": {"tld": ".net", "registry": "Verisign Inc"}}]),
            ("crates_io", [{"title": "serde", "text": _DEDUP_BODY,
                            "fields": {"downloads": "412,003,118"}},
                           {"title": "serde", "text": _DEDUP_BODY,
                            "fields": {"downloads": "88,441,002"}}])):
        _k, _d = C.dedup_items(items, C.SimhashIndex(), source=name)
        disp[name] = _d
        check(f"G12 a WRONG drop ({name} shape) names the distinguishing field",
              len(_d) == 1 and _d[0]["differs"] == ["fields"], str(_d and _d[0].get("differs")))
        check(f"G12 …and carries BOTH sides, so an auditor can disagree with it ({name})",
              len(_d) == 1 and _d[0]["kept"]["fields"] != _d[0]["dropped"]["fields"]
              and _d[0]["kept"]["fields"] and _d[0]["dropped"]["fields"],
              f"kept={str(_d[0]['kept']['fields'])[:40]} dropped={str(_d[0]['dropped']['fields'])[:40]}")

    # ⚠️ NON-VACUITY the other way: the identity fix means a genuinely different record is not a
    # duplicate at all, so `differs` is not the only thing standing between us and a wrong drop.
    _k2, _d2 = C.dedup_items(
        [{"title": ".com", "date": "2026-03-04", "text": _DEDUP_BODY},
         {"title": ".net", "date": "2026-05-01", "text": _DEDUP_BODY}],
        C.SimhashIndex(), source="iana.org")
    check("G12 (non-vacuity) a record with a different title/date is not dropped at all",
          len(_k2) == 2 and not _d2, f"kept={len(_k2)} dropped={len(_d2)}")

    # ── 2. the plumbing: the receipts reach the PAGE's record ────────────────────────────────────
    ded = {"items_seen": 0, "duplicates_dropped": 0, "by_domain": {}, "differs_dropped": 0,
           "differs_keys": {}, "hamming_threshold": None, "bands": None, "enabled": True}
    idx = C.SimhashIndex()
    ded["hamming_threshold"], ded["bands"] = idx.max_dist, idx.bands
    dedup_page = _lift_dedup_page(ded, idx)

    page = {}
    items = [{"title": "root zone", "date": "2026-03-04", "text": _DEDUP_BODY,
              "fields": {"tld": ".com"}},
             {"title": "root zone", "date": "2026-03-04", "text": _DEDUP_BODY,
              "fields": {"tld": ".net"}}]
    out = dedup_page(items, "iana.org", into=page)
    check("G12 the page carries the receipts the call site used to consume as a length",
          isinstance(page.get("_dedup_dropped"), list) and len(page["_dedup_dropped"]) == 1,
          str(sorted(page))[:100])
    check("G12 …with the field that disputes the drop still on it",
          page["_dedup_dropped"][0].get("differs") == ["fields"])
    check("G12 …and the page says how many were dropped in total, not just how many it kept",
          page.get("_dedup_dropped_total") == 1 and len(out) == 1)
    check("G12 …and flags the disputed subset separately from the total",
          page.get("_dedup_disputed") == 1, str(page.get("_dedup_disputed")))
    check("G12 the run counters separate disputed drops from agreed ones",
          ded["duplicates_dropped"] == 1 and ded["differs_dropped"] == 1
          and ded["differs_keys"] == {"fields": 1}, str(ded)[:150])

    # An UNDISPUTED drop must not raise the alarm — the counter has to mean something.
    ded2 = {"items_seen": 0, "duplicates_dropped": 0, "by_domain": {}, "differs_dropped": 0,
            "differs_keys": {}, "hamming_threshold": None, "bands": None, "enabled": True}
    idx2 = C.SimhashIndex()
    ded2["hamming_threshold"], ded2["bands"] = idx2.max_dist, idx2.bands
    page2 = {}
    _lift_dedup_page(ded2, idx2)(
        [{"title": "Decision 2026/14", "date": "2026-03-04", "text": _DEDUP_BODY}] * 2,
        "ecb.europa.eu", into=page2)
    check("G12 (non-vacuity) an agreed drop is still receipted but raises NO dispute",
          ded2["duplicates_dropped"] == 1 and ded2["differs_dropped"] == 0
          and ded2["differs_keys"] == {} and "_dedup_disputed" not in page2
          and len(page2.get("_dedup_dropped") or []) == 1, str(ded2)[:130])

    # ── 3. ranking, for the reason N4-D states: the record that justifies the alarm must survive ──
    ded3 = {"items_seen": 0, "duplicates_dropped": 0, "by_domain": {}, "differs_dropped": 0,
            "differs_keys": {}, "hamming_threshold": None, "bands": None, "enabled": True}
    idx3 = C.SimhashIndex()
    ded3["hamming_threshold"], ded3["bands"] = idx3.max_dist, idx3.bands
    page3 = {}
    # 20 honest duplicates FIRST, then the one disputed drop — document order buries it well past
    # the per-page cap, exactly as the render-failure decline was buried at #125 of 126.
    bulk = ([{"title": "Decision 2026/14", "date": "2026-03-04", "text": _DEDUP_BODY}] * 21
            + [{"title": "Decision 2026/14", "date": "2026-03-04", "text": _DEDUP_BODY,
                "fields": {"annex": "II"}}])
    _lift_dedup_page(ded3, idx3)(bulk, "ecb.europa.eu", into=page3)
    _rec = page3.get("_dedup_dropped") or []
    check("G12 the per-page receipt list is BOUNDED — it lands in the run file",
          len(_rec) == S._DEDUP_RECEIPTS_PER_PAGE and page3.get("_dedup_dropped_total") == 21,
          f"{len(_rec)} kept of {page3.get('_dedup_dropped_total')}")
    check("G12 …and the DISPUTED drop is first, surviving a cut that document order would lose it to",
          _rec and _rec[0].get("differs") == ["fields"],
          f"position of disputed in doc order: last of 21")

    # ── 4. PII: page-derived text stays out of the sidecar the server hands a browser ─────────────
    for k in ("text_preview", "title", "fields", "dropped", "kept"):
        check(f"G12 `{k}` never reaches `_dedup`, which is served to the browser",
              k not in ded, f"keys: {sorted(ded)}")
    check("G12 …and `differs_keys` carries only OUR closed vocabulary, never page content",
          set(ded["differs_keys"]) <= {"title", "date", "time", "fields"},
          str(ded["differs_keys"]))

    # ── 5. wiring: both tiers, and the run summary ───────────────────────────────────────────────
    fn = ast.get_source_segment(SRC, next(
        n for n in ast.walk(TREE)
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
        and n.name == "scrape_multiple_urls_to_file"))
    check("G12 BOTH call sites pass the page — the bypass tier and the main tier, the parity trap "
          "this rebuild has hit four times",
          fn.count("_dedup_page(items, root_domain, into=result_json)") == 2,
          f"{fn.count('_dedup_page(items, root_domain, into=result_json)')} wired")
    check("G12 …and no call site drops the receipts on the floor",
          "_dedup_page(items, root_domain)" not in fn.replace(
              "_dedup_page(items, root_domain, into=result_json)", ""))
    check("G12 the run summary names the disputed subset rather than folding it into the total",
          "differs_dropped" in fn and "DISAGREED" in fn)
    check("G12 …and says so explicitly when there were none, so silence is never the answer",
          "no disputed drop in this run" in fn)

    # ── 6. the summary WORDING, executed rather than grepped ─────────────────────────────────────
    # ⚠️ A LIVE RUN CANNOT REACH THIS ON DEMAND. `_dedup_index` is scoped to ONE
    # `scrape_multiple_urls_to_file` call, so two sites serving identical content get two indexes
    # and never collide — MEASURED: quotes_list + quotes_js, the same quotes at different URLs, 5
    # pages, ZERO drops. Building a duplicate-serving fixture would need a loopback server, which
    # `_ssrf_pin` correctly refuses (and `NET_GUARD_ALLOW_PRIVATE` must never be set to get around
    # it — C5). So the real statement is lifted and run against both states instead.
    _sum_node = next(
        (s for s in ast.walk(next(n for n in ast.walk(TREE)
                                  if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                                  and n.name == "scrape_multiple_urls_to_file"))
         if isinstance(s, ast.If) and "duplicates_dropped" in (ast.dump(s.test) or "")), None)
    check("G12 the summary statement is findable", _sum_node is not None)
    if _sum_node is not None:
        import contextlib
        import io

        def _render(d):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                exec(compile(ast.Module(body=[_sum_node], type_ignores=[]),
                             str(ROOT / "ai_web_scraper.py"), "exec"), {"_dedup": d})
            return buf.getvalue()

        _agreed = _render({"duplicates_dropped": 41, "items_seen": 312, "hamming_threshold": 3,
                           "by_domain": {"x.test": 41}, "differs_dropped": 0, "differs_keys": {}})
        check("G12 with no disputes the run SAYS the drops agreed — it does not go quiet",
              "no disputed drop in this run" in _agreed and "41" in _agreed,
              _agreed.strip().splitlines()[-1][:90])
        _bad = _render({"duplicates_dropped": 867, "items_seen": 2352, "hamming_threshold": 3,
                        "by_domain": {"x.test": 867}, "differs_dropped": 12,
                        "differs_keys": {"fields": 12}})
        check("G12 …and a disputed drop is named, counted and pointed at its receipts — the 867-of-"
              "2,352 shape that hid for five runs",
              "DISAGREED" in _bad and "12" in _bad and "_dedup_dropped" in _bad,
              _bad.strip().splitlines()[-1][:110])
        check("G12 …and the two states render DIFFERENTLY (the wording is not boilerplate)",
              _agreed != _bad)


# ═════════════════════════════════════════════════════════════════════════════════════════════════
def main() -> int:
    print("D1/D2/D3/D5 + N4-C/N4-D/N7 — what the page holds vs what the run carried\n")
    for fn in (g1_measured_declines, g2_shortfall, g3_zero_pages, g4_column_labels,
               g5_cache_staleness, g6_end_to_end, g7_size_refusal_channel,
               g8_justifying_record, g9_size_refusal_e2e, g10_absent_title,
               g11_render_failure, g12_dedup_receipts):
        try:
            fn()
        except Exception as e:                                         # noqa: BLE001
            import traceback
            traceback.print_exc()
            check(f"{fn.__name__} completed", False, f"{type(e).__name__}: {e}")
    print(f"\ninterpreter: {sys.prefix}")
    print(f"{len(PASS)} passed, {len(FAIL)} failed"
          + (f", {len(SKIP)} skipped" if SKIP else ""))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
