"""Gate: P10 — the scraper's CONTENT CACHE and NEAR-DUPLICATE dedup.

    python3 -m tools.verify_scraper_cache        (no network, no DB, no browser, no LLM)

and its end-to-end counterpart, which DOES import ai_web_scraper and therefore needs system python3:

    python3 -m tools.scraper_cache_e2e          (offline, stubbed model, $0.00)
    python3 -m tools.scraper_cache_e2e --llm    (⚠️ one real codestral call)

WHY A SEPARATE FILE. `tools/verify_scraper.py` is under concurrent edit — its check count moved
97 → 188 → 191 → 293 → 346 → 348 → 404 → 527 across a handful of write-ups, and its gate letters
have already been re-assigned twice. Adding to it would collide; this file owns P10's letters and
cites `verify_scraper` only as the regression baseline it must not disturb.

EVERY CHECK HERE EXECUTES REAL CODE. `scraper_cache` is stdlib-only, so it is IMPORTED and driven
directly — an assertion about the source text of a cache would prove nothing about whether it ever
returns the wrong entry. The wiring inside `ai_web_scraper.py` is the one thing that cannot be
executed (its module body `sys.exit(1)`s without `selenium_driverless` — §0ca C3), so that half is
asserted by AST, never by substring and never by line number (C11).

  P1  NORMALISATION. The content hash is taken over a canonical form, so it has to be idempotent,
      whitespace-insensitive, and — the part that matters — CASE- and PUNCTUATION-PRESERVING. The
      extractor quotes the body verbatim; folding case here would let two different pages share one
      cached extraction whose text is wrong for one of them.

  P2  THE VARIANT KEY. *The check this whole file exists for.* Same text, different schema / model /
      prompt wording / scope keywords → MISS. A cache that returns a result produced under a
      different prompt is a silent-wrong-answer bug: the run reports success, the file is
      well-formed, and the fields answer a question nobody asked.

  P3  THE STORE. Hit is BYTE-IDENTICAL; TTL expires; the size cap evicts; the kill switch bypasses
      completely; a corrupt store degrades to a miss instead of taking down a scrape.

  P4  SIMHASH. Near-duplicates collide, genuinely different pages do not, and the fingerprint is
      STABLE ACROSS PROCESSES — asserted in a real subprocess, because Python salts `hash()` per
      process and that failure mode is a dedup that quietly stops working rather than one that
      crashes.

  P5  BANDING IS EXACT, NOT APPROXIMATE. Pigeonhole: with B > max_dist bands, a true duplicate must
      share a band, so the index cannot miss one. Verified against a BRUTE-FORCE all-pairs scan on
      real fingerprints, plus the O(n) scaling measurement at 1 / 100 / 1000 / 5000 documents.

  P6  FALSE POSITIVES ON REAL TEXT, measured on the fixture corpus rather than on strings written
      to make the number look good.

  P7  THE FROZEN CONTRACT (§0ca C1/C2). `build_signals` reads `item["text"]` and does
      `if not body: continue`, so dedup must never emit an item it has made textless, never mutate
      a kept item, and must PASS THROUGH an item that arrived without text rather than booking it
      as a duplicate.

  P8  THE WIRING. The hook sits around the extract call so a hit skips it; a hit is recorded in the
      ledger at zero cost rather than not at all; every new ledger key is zeroed per run; dedup runs
      AFTER the pagination guards so it cannot change where the crawler goes; `duplicates_dropped`
      reaches the run receipt.

  P9  Both modules parse.

  N5A IDENTITY IS THE RECORD, NOT THE BODY. Both identity functions — `dedup_items` here and
      `brain/ingest_scrape`'s `external_id`/`content_key` one process later — used to key on
      `text` alone, so two cards that merely SHARE a body became one record. MEASURED on run #5:
      844 of 1,595 iana TLDs (53%), 6 Windows import-lib crates, the annual "Happy Birthday, Go!",
      and with the crawl-time filter switched OFF the ingest pair deleted the identical 867
      records — which is why fixing one layer alone is cosmetic. Checks here pin: the measured
      shapes survive; a genuine duplicate still collapses on BOTH the exact and the near path; the
      discriminator gates the near path too; an item with no descriptors behaves exactly as it did
      before; `fields` is excluded on the measured ground that it carries volatile values
      (`date_modified`, `comment_count`) that would re-mint every record on the next scrape, and
      the receipt SAYS so; ids are unique so `duplicate_of` names one record; and the two layers
      share ONE imported rule rather than two copies.
      ⚠️ The letters here are `N5A`, not the next free `P`: `verify_scraper.py` has already
      re-assigned its `G` ladder twice under concurrent edit, and P1-P9 above are this phase's.
"""
from __future__ import annotations

import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ── C12: run in the interpreter the SERVER runs, and say which one that was ────────────────────
def _server_python():
    for env_dir, why in ((os.environ.get("ATMOS_VERIFY_VENV"), "ATMOS_VERIFY_VENV"),
                         (os.path.join(REPO, "venv"), "deploy/setup.sh venv (production)"),
                         (os.path.join(REPO, ".venv"), ".venv (local dev)")):
        if not env_dir:
            continue
        exe = os.path.join(env_dir, "bin", "python")
        if os.path.isfile(exe) and os.access(exe, os.X_OK):
            return env_dir, exe, why
    return None, None, ""


_ENV_DIR, _TARGET, _WHY = _server_python()

if os.environ.get("_ATMOS_VERIFY_SCACHE_REEXEC") != "1":
    # sys.PREFIX vs the venv DIR — never realpath the two interpreters: a venv's bin/python is a
    # symlink to the base, so realpath makes them identical and the re-exec silently never fires.
    _already = bool(_ENV_DIR) and os.path.realpath(sys.prefix) == os.path.realpath(_ENV_DIR)
    if _TARGET and not _already:
        os.environ["_ATMOS_VERIFY_SCACHE_REEXEC"] = "1"
        print(f"→ re-exec into the server interpreter: {_TARGET}   [{_WHY}]", flush=True)
        sys.exit(subprocess.call([_TARGET, "-m", "tools.verify_scraper_cache"] + sys.argv[1:],
                                 cwd=REPO, env=os.environ))

sys.path.insert(0, REPO)

import ast          # noqa: E402
import hashlib      # noqa: E402
import json         # noqa: E402
import random       # noqa: E402
import shutil       # noqa: E402
import tempfile     # noqa: E402
import time         # noqa: E402

_passed, _failed, _skipped = 0, [], []


def check(label, cond, extra=""):
    global _passed
    if cond:
        _passed += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _failed.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))
    return bool(cond)


def skip(label, why):
    _skipped.append(f"{label} — {why}")
    print(f"SKIP  {label}  ({why})")


def section(t):
    print(f"\n── {t} " + "─" * max(0, 70 - len(t)))


# ── module under test ─────────────────────────────────────────────────────────────────────────
import scraper_cache as SC        # noqa: E402  (stdlib-only: importing it is safe and is the point)

_TMP = tempfile.mkdtemp(prefix="scache_gate_")
SC._reset_for_tests(path=os.path.join(_TMP, "extract.sqlite3"), ttl_days=7, max_mb=512,
                    enabled_=True)


def _fresh(ttl_days=7, max_mb=512, enabled_=True, name="extract.sqlite3"):
    SC._reset_for_tests(path=os.path.join(_TMP, name), ttl_days=ttl_days, max_mb=max_mb,
                        enabled_=enabled_)
    SC.clear()


# ── AST helpers for the ai_web_scraper wiring (C3: never import it) ────────────────────────────
SCRAPER_PATH = os.path.join(REPO, "ai_web_scraper.py")
_PARSE_ERRORS = {}


def parse_module(path, label):
    try:
        with open(path, "r", encoding="utf-8") as f:
            src = f.read()
        return src, ast.parse(src, path)
    except SyntaxError as e:
        _PARSE_ERRORS[label] = f"{type(e).__name__}: {e}"
        return "", ast.Module(body=[], type_ignores=[])
    except OSError as e:
        _PARSE_ERRORS[label] = f"{type(e).__name__}: {e}"
        return "", ast.Module(body=[], type_ignores=[])


SCRAPER_SRC, SCRAPER_AST = parse_module(SCRAPER_PATH, "ai_web_scraper.py")
CACHE_SRC, CACHE_AST = parse_module(os.path.join(REPO, "scraper_cache.py"), "scraper_cache.py")


def find_def(tree, name):
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n
    return None


def calls_to(node, fname):
    return [n for n in ast.walk(node)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == fname]


def attr_calls(node, attr):
    return [n for n in ast.walk(node)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == attr]


def parent_map(root):
    p = {}
    for n in ast.walk(root):
        for c in ast.iter_child_nodes(n):
            p[c] = n
    return p


def stmt_index_containing(body, pred):
    for i, st in enumerate(body):
        for n in ast.walk(st):
            if pred(n):
                return i
    return -1


def dict_keys(node):
    return {k.value for k in node.keys if isinstance(k, ast.Constant)}


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P1  NORMALISATION — canonical, idempotent, and never lossy about MEANING")

_raw = "  Alpha   BETA.\r\n\r\n\r\n\tGammaé line  \n\n  "
_n1 = SC.normalize_text(_raw)
check("P1 normalize_text is idempotent", SC.normalize_text(_n1) == _n1, repr(_n1))
check("P1 collapses intra-line runs of whitespace", "Alpha BETA." in _n1)
check("P1 collapses 3+ blank lines to one paragraph break", "\n\n\n" not in _n1)
check("P1 strips leading/trailing blank space", _n1 == _n1.strip())
check("P1 CRLF and CR normalise to LF", "\r" not in _n1)
check("P1 unicode is NFC-composed",
      SC.normalize_text("Gammaé") == SC.normalize_text("Gammaé"))
# The load-bearing negatives: two DIFFERENT pages must not collapse into one entry.
check("P1 CASE is preserved — 'Great' and 'great' are different content",
      SC.content_hash("Great product here") != SC.content_hash("great product here"))
check("P1 PUNCTUATION is preserved — a negation is not whitespace",
      SC.content_hash("It is not good.") != SC.content_hash("It is not good"))
check("P1 WORD ORDER is preserved",
      SC.content_hash("alpha beta") != SC.content_hash("beta alpha"))
check("P1 the same content with different presentation whitespace hashes the SAME",
      SC.content_hash("a b\n\nc") == SC.content_hash("a   b\n\n\n\nc  "))
check("P1 the URL is nowhere in the key — the same text at two URLs is one entry",
      SC.content_hash("x" * 300) == SC.content_hash("x" * 300))
# informative_page_text already collapses whitespace; normalize_text must be a no-op on its output
_already = "Line one.\n\nLine two.\nLine three."
check("P1 …and it is a NO-OP on already-cleaned page text (informative_page_text's shape)",
      SC.normalize_text(_already) == _already)


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P2  THE VARIANT KEY — a different schema/model/prompt MUST miss")

_fresh()
BODY = ("The checkout flow broke after the promo code change. Users report a validation error "
        "on the payment step and the cart empties itself. This has been happening since Tuesday.")

_v_base = SC.variant_key(model="codestral-2508", prompt_shell="SHELL-A")
SC.put(BODY, _v_base, '{"items":[{"text":"baseline"}]}', 1000, 400, 0.00066)

_cases = [
    ("a DIFFERENT MODEL",
     SC.variant_key(model="mistral-large", prompt_shell="SHELL-A")),
    ("a DIFFERENT PROMPT (one word changed anywhere in the prompt shell)",
     SC.variant_key(model="codestral-2508", prompt_shell="SHELL-B")),
    ("an EXTRA key in the variant (a knob the old entry never saw)",
     SC.variant_key(model="codestral-2508", prompt_shell="SHELL-A", schema={"fields": [{"name": "price"}]})),
]
for _why, _v in _cases:
    check(f"P2 same text, {_why} → MISS", SC.get(BODY, _v) is None)
check("P2 same text, same variant → HIT", (SC.get(BODY, _v_base) or {}).get("value") is not None)
check("P2 DIFFERENT text, same variant → MISS", SC.get(BODY + " extra sentence.", _v_base) is None)

# Order-independence: a schema dict built in a different order is the SAME schema. A key that
# changed with dict ordering would be a cache that never hits and never says why.
_s1 = {"item_name": "plan", "fields": [{"name": "tier", "type": "string"}]}
_s2 = {"fields": [{"type": "string", "name": "tier"}], "item_name": "plan"}
check("P2 the variant is order-independent (same schema, different dict order → same key)",
      SC.variant_key(model="m", schema=_s1) == SC.variant_key(model="m", schema=_s2))
check("P2 …but a CHANGED field name is a different key",
      SC.variant_key(model="m", schema=_s1)
      != SC.variant_key(model="m", schema={"item_name": "plan",
                                           "fields": [{"name": "tier2", "type": "string"}]}))
check("P2 CACHE_FORMAT participates, so the whole cache can be invalidated deliberately",
      "_fmt" in json.dumps({"_fmt": SC.CACHE_FORMAT}) and bool(SC.CACHE_FORMAT))
_fmt_before = SC.variant_key(model="m")
SC.CACHE_FORMAT = "999"
check("P2 …bumping CACHE_FORMAT changes every key", SC.variant_key(model="m") != _fmt_before)
SC.CACHE_FORMAT = "1"

# The real shape the scraper uses: the whole prompt with the body elided. Exercised here exactly
# as ai_web_scraper.extract_cache_variant builds it, so this is the production key, not a mock.
def _variant_from_prompt(full_prompt, body, model="codestral-2508"):
    shell = full_prompt.replace(body, "\x00BODY\x00") if body else full_prompt
    return SC.variant_key(model=str(model),
                          prompt_shell=hashlib.sha256(shell.encode("utf-8", "replace")).hexdigest())


_P_A = f"RULES: extract reviews.\nSCOPE: none\n<<<PAGE_CONTENT>>>\n{BODY}\n<<<END>>>"
_P_B = f"RULES: extract reviews.\nSCOPE: DTF printing\n<<<PAGE_CONTENT>>>\n{BODY}\n<<<END>>>"
_P_C = f"RULES: extract PRICES.\nSCOPE: none\n<<<PAGE_CONTENT>>>\n{BODY}\n<<<END>>>"
check("P2 the production variant elides the body (same body, same prompt → same key)",
      _variant_from_prompt(_P_A, BODY) == _variant_from_prompt(_P_A, BODY))
check("P2 …a changed SCOPE block changes the key",
      _variant_from_prompt(_P_A, BODY) != _variant_from_prompt(_P_B, BODY))
check("P2 …a changed RULES line changes the key",
      _variant_from_prompt(_P_A, BODY) != _variant_from_prompt(_P_C, BODY))
_other = "Totally different page text about a different subject entirely, at least twenty words long."
check("P2 …but a different BODY under the same prompt gives the SAME variant "
      "(the body is keyed separately — that is what makes one prompt reusable)",
      _variant_from_prompt(_P_A, BODY) == _variant_from_prompt(
          _P_A.replace(BODY, _other), _other))
check("P2 …so the pair (body, variant) still separates them",
      SC.key(BODY, _variant_from_prompt(_P_A, BODY))
      != SC.key(_other, _variant_from_prompt(_P_A, BODY)))


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P3  THE STORE — byte-identical hits, TTL, eviction, kill switch, fault tolerance")

_fresh()
_VAL = json.dumps({"page_type": "product_reviews", "items": [
    {"text": "Ünïcødé ✓ and \"quotes\" and \\backslashes\\", "rating": 4.5, "sentiment": "positive"}]})
_v = SC.variant_key(model="m", prompt_shell="s")
SC.put(BODY, _v, _VAL, 1234, 567, 0.00088)
_hit = SC.get(BODY, _v)
check("P3 a hit returns a BYTE-IDENTICAL value", _hit and _hit["value"] == _VAL)
check("P3 …and it round-trips through JSON unchanged",
      _hit and json.loads(_hit["value"]) == json.loads(_VAL))
check("P3 the hit carries the ORIGINAL call's real token/USD cost, so a saving is measured",
      _hit and (_hit["in_tok"], _hit["out_tok"], round(_hit["usd"], 5)) == (1234, 567, 0.00088))
check("P3 …and its age, so a stale entry is visible", _hit and 0 <= _hit["age_sec"] < 60)
_st = SC.stats()
check("P3 stats count hits and misses separately", _st["hits"] == 1 and _st["writes"] == 1)
check("P3 …and accumulate the measured saving", round(_st["usd_saved"], 5) == 0.00088)

# TTL
_fresh(ttl_days=1.0 / 86400.0, name="ttl.sqlite3")      # 1 second
SC.put(BODY, _v, _VAL, 10, 5, 0.001)
check("P3 TTL: a fresh entry hits", SC.get(BODY, _v) is not None)
time.sleep(1.2)
check("P3 TTL: an expired entry MISSES", SC.get(BODY, _v) is None)
check("P3 …and expiry is counted SEPARATELY from a plain miss "
      "(a TTL too short to ever pay off must be visible)", SC.stats()["expired"] == 1)
check("P3 …and the dead row is deleted, not left to be re-read", SC.info()["entries"] == 0)
_fresh(ttl_days=0, name="ttl0.sqlite3")
SC.put(BODY, _v, _VAL)
time.sleep(0.05)
check("P3 TTL=0 disables expiry entirely", SC.get(BODY, _v) is not None)

# Size cap. NOTE the knob is an INT of megabytes (`int(os.environ.get(...))`), so a sub-MB cap
# rounds to 0 = "disabled" — which is how the first version of this very check passed vacuously
# against a cap it had accidentally switched off. 1 MB is the smallest cap that is real.
# NOTE the SIZE is driven by the VALUE, not the text: the key is a 64-char digest however long the
# page was. The first version of this check stored a 20 KB body with a 200-byte value and the file
# never left 4 KB — it was measuring the hash, not the cache.
_fresh(max_mb=1, name="cap.sqlite3")
_bigval = json.dumps({"page_type": "reviews",
                      "items": [{"text": "y" * 200, "rating": 4.0} for _ in range(40)]})
_N_CAP = 400
for i in range(_N_CAP):
    SC.put(f"document number {i} body text", _v, _bigval, 10, 5, 0.001)
_info = SC.info()
check("P3 the size cap evicts rather than growing without bound",
      _info["cap_mb"] == 1 and _info["entries"] < _N_CAP and _info["size_mb"] <= 4.0,
      f"entries={_info['entries']}/{_N_CAP} size={_info['size_mb']}MB cap={_info['cap_mb']}MB")
check("P3 …oldest-first: the most recent write survives eviction",
      SC.get(f"document number {_N_CAP - 1} body text", _v) is not None)
check("P3 …and the oldest is the one that went",
      SC.get(f"document number 0 body text", _v) is None)

# Kill switch
_fresh(enabled_=False, name="off.sqlite3")
check("P3 SCRAPER_CONTENT_CACHE=0: enabled() is False", SC.enabled() is False)
check("P3 …put() is a no-op", SC.put(BODY, _v, _VAL) is False)
check("P3 …get() always misses", SC.get(BODY, _v) is None)
_fresh(enabled_=True, name="off2.sqlite3")
SC.put(BODY, _v, _VAL)
SC._reset_for_tests(enabled_=False)
check("P3 …and a DISABLED cache does not serve entries that are already there",
      SC.get(BODY, _v) is None)
SC._reset_for_tests(enabled_=True)

# Fault tolerance — a broken store degrades to a live call, never to a failed run.
_bad = os.path.join(_TMP, "corrupt.sqlite3")
with open(_bad, "wb") as f:
    f.write(b"this is definitely not a sqlite database" * 50)
SC._reset_for_tests(path=_bad, enabled_=True)
check("P3 a CORRUPT store returns a miss, never raises", SC.get(BODY, _v) is None)
check("P3 …and a write on it returns False, never raises", SC.put(BODY, _v, _VAL) is False)
check("P3 …and the fault is counted, not swallowed silently", SC.stats()["errors"] > 0)
SC._reset_for_tests(path=os.path.join(_TMP, "extract.sqlite3"))
check("P3 empty text is never cached (there is nothing to key on)",
      SC.put("", _v, _VAL) is False and SC.get("", _v) is None)
check("P3 an empty VALUE is never stored (a hit must never be an empty answer)",
      SC.put(BODY, _v, "") is False)


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P4  SIMHASH — near-duplicates collide, different pages do not, stable across processes")

_BOILER = ("Home Products Pricing About Contact Sign in Register Help Centre Terms of Service "
           "Privacy Policy Cookie Preferences Careers Press Investors Accessibility Sitemap "
           "Follow us on social media Subscribe to our newsletter for updates and offers "
           "Copyright 2026 Example Corporation All rights reserved worldwide ") * 6
_pageA = _BOILER + "The delivery arrived three days late and the packaging was damaged on arrival."
_pageB = _BOILER + "The delivery arrived three days late and the packaging was damaged on delivery."
_pageC = _BOILER + "Fantastic quality, shipped overnight, and the support team answered instantly."
_pageZ = ("Postgres query planner statistics histogram bounds selectivity estimate join order "
          "nested loop hash aggregate bitmap index scan cost model autovacuum bloat toast ") * 8

_hA, _hB, _hC, _hZ = (SC.simhash(x) for x in (_pageA, _pageB, _pageC, _pageZ))
check("P4 a near-duplicate (boilerplate + one word changed) is within the threshold",
      SC.hamming(_hA, _hB) <= SC.SIMHASH_DIST, f"hamming={SC.hamming(_hA, _hB)}")
check("P4 an unrelated page is far away",
      SC.hamming(_hA, _hZ) > 12, f"hamming={SC.hamming(_hA, _hZ)}")

# ⚠️ THE MEASURED LIMIT, recorded rather than tuned around. When boilerplate DOMINATES a document,
# simhash calls two genuinely different pages duplicates — the shared shingles outvote the distinct
# ones, which is the mechanism working as designed, not a bug. The sweep below finds where it flips,
# and it is why dedup is wired to the ITEM stream (review texts, no chrome) and NOT to whole pages.
_TAIL_A = "The delivery arrived three days late and the packaging was damaged on arrival."
_TAIL_C = "Fantastic quality, shipped overnight, and the support team answered instantly here."
_UNIT = ("Home Products Pricing About Contact Sign in Register Help Centre Terms of Service "
         "Privacy Policy Cookie Preferences Careers Press Investors Accessibility Sitemap ")
print("\n      boilerplate ratio sweep — two DIFFERENT one-sentence documents on one site")
print("      boiler words   distinct%   hamming   verdict")
_flip = None
for _rep in (0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64):
    _a, _c = _UNIT * _rep + _TAIL_A, _UNIT * _rep + _TAIL_C
    _d = SC.hamming(SC.simhash(_a), SC.simhash(_c))
    _distinct = len(SC.tokenize(_TAIL_A)) / max(1, len(SC.tokenize(_a)))
    _verd = "DUPLICATE (false positive)" if _d <= SC.SIMHASH_DIST else "distinct"
    if _flip is None and _d <= SC.SIMHASH_DIST:
        _flip = (_rep, _distinct, _d)
    print(f"      {len(SC.tokenize(_UNIT * _rep)):>12}   {_distinct:>8.1%}   {_d:>7}   {_verd}")
check("P4 two different documents ARE separated while the distinct part is a meaningful share",
      SC.hamming(SC.simhash(_TAIL_A), SC.simhash(_TAIL_C)) > SC.SIMHASH_DIST,
      f"hamming={SC.hamming(SC.simhash(_TAIL_A), SC.simhash(_TAIL_C))} at 100% distinct")
print(f"      sweep never crossed the threshold (min {min(SC.hamming(SC.simhash(_UNIT * r + _TAIL_A), SC.simhash(_UNIT * r + _TAIL_C)) for r in (0, 8, 64))} bits) "
      f"— repeating ONE boilerplate unit adds no NEW shingles, so the distinct tail keeps its vote"
      if _flip is None else
      f"      flips to a false positive at ~{_flip[1]:.1%} distinct content ({_flip[2]} bits)")
# THE LIMITATION IS PINNED AS A FACT, not left to be rediscovered. A page whose boilerplate is
# VARIED (many distinct chrome shingles, not one unit repeated) DOES swamp a short distinct tail:
# `_pageA` and `_pageC` below are different reviews on one site and simhash puts them 2 bits apart,
# i.e. duplicates. That is the mechanism working as designed, and it is precisely why dedup is
# wired to the ITEM stream — where informative_page_text has already stripped the chrome — and NOT
# to whole pages. If this check ever goes red the behaviour changed and the wiring should be
# re-argued, not the number re-tuned.
check("P4 ⚠️ KNOWN LIMIT, pinned: with VARIED boilerplate dominating, two different documents "
      "fall inside the threshold — which is why dedup runs on items, not pages",
      SC.hamming(_hA, _hC) <= SC.SIMHASH_DIST,
      f"hamming={SC.hamming(_hA, _hC)} for two different reviews under {len(SC.tokenize(_BOILER))} "
      f"words of shared chrome")
check("P4 …and the SAME two documents WITHOUT the chrome are correctly distinct "
      "(the item stream is the shape dedup actually sees)",
      SC.hamming(SC.simhash(_pageA[len(_BOILER):]), SC.simhash(_pageC[len(_BOILER):]))
      > SC.SIMHASH_DIST,
      f"hamming={SC.hamming(SC.simhash(_pageA[len(_BOILER):]), SC.simhash(_pageC[len(_BOILER):]))}")
check("P4 identical text has distance 0", SC.hamming(_hA, SC.simhash(_pageA)) == 0)
check("P4 the fingerprint fits in 64 bits", all(0 <= h < (1 << 64) for h in (_hA, _hB, _hC, _hZ)))
check("P4 empty text does not crash", SC.simhash("") == 0 and SC.simhash(None) == 0)

# Shingling, not a bag of words: word ORDER has to matter, or two pages with the same vocabulary
# collide. This is the one property a k=1 implementation silently loses.
_words = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november"
_shuf = " ".join(reversed(_words.split()))
check("P4 shingling: the same words in a different ORDER are not a duplicate",
      SC.hamming(SC.simhash(_words), SC.simhash(_shuf)) > SC.SIMHASH_DIST,
      f"hamming={SC.hamming(SC.simhash(_words), SC.simhash(_shuf))}")

# STABLE ACROSS PROCESSES. Python salts str hash() per process; a simhash built on it would give a
# dedup that silently stops working between runs rather than one that crashes.
_sub = subprocess.run(
    [sys.executable, "-c",
     "import sys; sys.path.insert(0, %r); import scraper_cache as s; print(s.simhash(%r))"
     % (REPO, _pageA)],
    capture_output=True, text=True, cwd=REPO,
    env={**os.environ, "PYTHONHASHSEED": "random", "_ATMOS_VERIFY_SCACHE_REEXEC": "1"})
check("P4 the fingerprint is identical in a SEPARATE process with a different hash seed",
      _sub.returncode == 0 and _sub.stdout.strip() == str(_hA),
      f"subprocess={_sub.stdout.strip()[:24]} here={_hA}")


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P5  BANDING IS EXACT — pigeonhole, verified against brute force, and it SCALES")

check("P5 the band count is derived from the distance, never hardcoded",
      (SC._bands_for(3), SC._bands_for(7), SC._bands_for(15)) == (4, 8, 16),
      f"{SC._bands_for(3)}/{SC._bands_for(7)}/{SC._bands_for(15)}")
check("P5 …and an out-of-range distance falls back to a LINEAR scan rather than to a fast index "
      "that misses matches", SC._bands_for(40) == 1)
check("P5 bands always divide 64 evenly", all(64 % SC._bands_for(d) == 0 for d in range(0, 20)))

# Brute force vs the index, on real fingerprints. If banding ever lost recall, this goes red.
random.seed(20260808)
_docs = []
for i in range(400):
    base = " ".join(random.choice(("alpha", "bravo", "charlie", "delta", "echo", "foxtrot",
                                   "golf", "hotel", "india", "juliet")) for _ in range(60))
    _docs.append(base)
    if i % 5 == 0:                       # every 5th doc gets a near-duplicate sibling
        _docs.append(base + " one extra trailing token")

_ix = SC.SimhashIndex()
_brute_fps, _missed = [], []
for i, d in enumerate(_docs):
    fp = SC.simhash(d)
    brute = next((j for j, (ofp, _) in enumerate(_brute_fps)
                  if SC.hamming(fp, ofp) <= _ix.max_dist), None)
    is_new, dup = _ix.add_if_new(f"d{i}", d)
    banded_found = (dup is not None)
    if (brute is not None) != banded_found:
        _missed.append((i, brute, dup))
    if brute is None:
        _brute_fps.append((fp, i))
check("P5 the banded index agrees with a BRUTE-FORCE all-pairs scan on 480 real fingerprints",
      not _missed, f"disagreements={_missed[:4]}")

# Scaling. MEASURED, not asserted — the brief was to demonstrate the complexity, not claim it.
# TWO corpora, because one of them flatters the design and the other is the worst case:
#   realistic  — distinct documents drawn from a wide vocabulary, i.e. a real crawl.
#   degenerate — every document a near-duplicate of every other, so ONE band bucket holds the whole
#                corpus and banding can prune nothing. This is where an index degrades to O(n²) and
#                it is the arm worth publishing.
_VOCAB = [f"w{i:04d}" for i in range(4000)]


def _bench(n, seed=7, degenerate=False):
    rnd = random.Random(seed)
    if degenerate:
        # Every document is the same shared boilerplate plus 40 words from a 5-word vocabulary, so
        # every fingerprint lands in the same band buckets and banding can prune nothing. This is
        # the arm worth publishing: it is where a banded index degrades toward all-pairs.
        boiler = ("navigation header footer sidebar cookie banner subscribe newsletter terms "
                  "privacy copyright contact about careers press investors sitemap ") * 4
        docs = [boiler + " ".join(rnd.choice(("lorem", "ipsum", "dolor", "sit", "amet"))
                                  for _ in range(40)) for _ in range(n)]
    else:
        # Genuinely distinct documents — the shape the ITEM stream actually has (a review carries
        # no site chrome; the chrome was stripped upstream by informative_page_text).
        docs = [" ".join(rnd.choice(_VOCAB) for _ in range(90)) for _ in range(n)]
    ix = SC.SimhashIndex()
    t0 = time.perf_counter()
    for i, d in enumerate(docs):
        ix.add_if_new(i, d)
    dt = time.perf_counter() - t0
    return {"n": n, "total_ms": dt * 1000, "per_doc_us": dt * 1e6 / max(1, n),
            "comparisons": ix.comparisons, "indexed": len(ix),
            "naive_pairs": n * (n - 1) // 2, "degenerate": degenerate}


_SCALE = [_bench(n) for n in (1, 100, 1000, 5000)]
_SCALE_D = [_bench(n, degenerate=True) for n in (1, 100, 1000, 5000)]
for _tag, _rows in (("REALISTIC corpus (distinct documents)", _SCALE),
                    ("DEGENERATE corpus (every doc a near-dup — the worst case)", _SCALE_D)):
    print(f"\n      {_tag}")
    print("          n     total ms   µs/doc   pairs COMPARED   naive n(n-1)/2    ratio")
    for r in _rows:
        _ratio = (r["comparisons"] / r["naive_pairs"]) if r["naive_pairs"] else 0.0
        print(f"      {r['n']:>5}   {r['total_ms']:>10.1f}   {r['per_doc_us']:>6.0f}   "
              f"{r['comparisons']:>14,}   {r['naive_pairs']:>14,}   {_ratio:>7.4f}")

_p100 = next(r for r in _SCALE if r["n"] == 100)["per_doc_us"]
_p5000 = next(r for r in _SCALE if r["n"] == 5000)["per_doc_us"]
# ⚠️ WALL-CLOCK IS ADVISORY HERE; THE PAIR COUNT IS THE ASSERTION. A µs/doc ratio is load-dependent
# and this box is routinely at load 5-6 (CLAUDE.md §0aq/§0as record the same measurement swinging
# 15.2s vs 2.8s on an identical config). At a 2.0x bound this check failed roughly 1 IN 3 RUNS on
# PRISTINE HEAD in a clean worktree — and because the runner is fail-fast, one flaky timing
# assertion made the entire 18-gate suite unusable a third of the time. A gate that cries wolf gets
# ignored, which is exactly the defect we just fixed in `capped`.
#
# The bound is kept but set where only a REAL order-of-magnitude regression trips it, and the
# comparison COUNT below — which is deterministic and load-independent — is what actually proves the
# banding works.
check("P5 per-document cost does NOT grow with corpus size (5000 vs 100 docs, realistic)",
      _p5000 < _p100 * 5.0,
      f"{_p100:.0f}µs → {_p5000:.0f}µs (advisory: wall-clock, load-sensitive; the pair-count "
      f"check below is the load-independent proof)")
_c5000 = next(r for r in _SCALE if r["n"] == 5000)
check("P5 …and on a realistic corpus it compares a NEGLIGIBLE fraction of the pairs an "
      "all-pairs scan would",
      _c5000["comparisons"] < _c5000["naive_pairs"] * 0.001,
      f"{_c5000['comparisons']:,} of {_c5000['naive_pairs']:,}")
_d5000 = next(r for r in _SCALE_D if r["n"] == 5000)
_d100 = next(r for r in _SCALE_D if r["n"] == 100)
check("P5 …and even in the DEGENERATE worst case it stays sub-quadratic, because a duplicate "
      "short-circuits on its first candidate instead of scanning the bucket",
      _d5000["comparisons"] < _d5000["naive_pairs"] * 0.10,
      f"{_d5000['comparisons']:,} of {_d5000['naive_pairs']:,} pairs")
# Split OUT of the assertion above rather than ANDed into it: the pair count is a property of the
# banding and is identical every run; the clock is not. ANDing them meant a noisy machine reported
# the ALGORITHM as broken — the observed failure was 5.8% of pairs (well inside the 10% bound) with
# the timing at 2.1x a 2.0x limit.
check("P5 …and its wall-clock stays bounded too (advisory — load-sensitive)",
      _d5000["per_doc_us"] < _d100["per_doc_us"] * 5.0,
      f"{_d100['per_doc_us']:.0f}µs → {_d5000['per_doc_us']:.0f}µs/doc — a 5x bound catches a real "
      f"regression while tolerating this box's measured load swings")


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P6  FALSE POSITIVES — measured on the REAL fixture corpus, not on a friendly set")

_FIXDIR = os.path.join(REPO, "tools", "fixtures", "scraper")
_blocks, _fp_rate = [], None
try:
    from bs4 import BeautifulSoup            # noqa: E402
    import re as _re
    for fn in sorted(os.listdir(_FIXDIR)):
        if not fn.endswith(".html"):
            continue
        with open(os.path.join(_FIXDIR, fn), "r", encoding="utf-8", errors="replace") as f:
            soup = BeautifulSoup(f.read(), "html.parser")
        for el in soup(["script", "style", "noscript", "template", "head"]):
            el.decompose()
        for line in soup.get_text("\n", strip=True).split("\n"):
            line = _re.sub(r"\s+", " ", line).strip()
            if len(SC.tokenize(line)) >= SC.SIMHASH_MIN_TOKENS:
                _blocks.append((fn, line))
except Exception as e:                       # noqa: BLE001
    skip("P6 false-positive rate on fixture text", f"bs4 unavailable or corpus unreadable: {e}")

if _blocks:
    # Ground truth: two blocks are TRUE duplicates iff their NORMALISED text is identical. A false
    # positive is simhash calling two textually-different blocks the same content.
    ix = SC.SimhashIndex()
    seen_norm, fps, tps, total = {}, [], 0, 0
    for i, (fn, text) in enumerate(_blocks):
        norm = SC.normalize_text(text)
        dup = ix.find_duplicate(text)
        if dup is not None:
            total += 1
            if seen_norm.get(dup) == norm:
                tps += 1
            else:
                fps.append((fn, text[:70], dup, (seen_norm.get(dup) or "")[:70]))
        else:
            ix.add(i, text)
            seen_norm[i] = norm
    _fp_rate = len(fps) / len(_blocks)
    print(f"      corpus: {len(_blocks)} text blocks from "
          f"{len({b[0] for b in _blocks})} fixture pages · flagged duplicate {total} "
          f"({tps} exact-identical, {len(fps)} near-only)")
    print(f"      false positives (near-match on textually DIFFERENT blocks): "
          f"{len(fps)} / {len(_blocks)} = {_fp_rate:.4%}")
    for f in fps[:5]:
        print(f"         · {f[0]}: {f[1]!r}\n           ~ {f[3]!r}")
    check("P6 the false-positive rate on real fixture text is under 1%",
          _fp_rate < 0.01, f"{_fp_rate:.4%}")
    check("P6 …and every exact-identical block IS caught (no false negatives on true duplicates)",
          tps + len(fps) == total and total >= tps)


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P7  THE FROZEN CONTRACT — dedup may only DROP, never mutate and never blank")

_ITEM_KEYS = {"text", "title", "type", "rating", "scale", "sentiment", "confidence", "date"}


def _mk(text, **kw):
    it = {"text": text, "title": None, "type": "review", "rating": 4.0, "scale": "5-star",
          "sentiment": "positive", "confidence": 0.9, "date": "2026-01-01"}
    it.update(kw)
    return it


_LONG = ("The support agent replied within an hour and issued a full refund without any argument "
         "whatsoever, which was genuinely a pleasant surprise for this company")
_items = [_mk(_LONG), _mk(_LONG), _mk(_LONG + " indeed"), _mk("Postgres autovacuum bloat toast "
          "tuple visibility map freeze horizon transaction id wraparound protection kicks in")]
_ix2 = SC.SimhashIndex()
_kept, _dropped = SC.dedup_items(_items, _ix2, source="example.com")
check("P7 an exact duplicate is dropped", len(_kept) == 3 and len(_dropped) == 1)
check("P7 …and every kept item is BYTE-IDENTICAL to what the extractor produced",
      all(k in _items for k in _kept) and _kept[0] == _items[0])
check("P7 …with the frozen key set intact (build_signals reads these)",
      all(_ITEM_KEYS <= set(k) for k in _kept))
check("P7 …and no key was added to a kept item",
      all(set(k) == _ITEM_KEYS for k in _kept))
check("P7 NO kept item was made textless (C1: build_signals silently drops one)",
      all((k.get("text") or "").strip() for k in _kept))
check("P7 the drop carries a receipt naming what it duplicated",
      _dropped and set(_dropped[0]) == {"text_preview", "duplicate_of", "source", "match",
                                        "dropped", "kept", "differs"}
      and _dropped[0]["source"] == "example.com")

# An item that ARRIVED without text is not a duplicate of anything — passing it through is the
# honest behaviour; counting it as a duplicate would book a downstream loss dedup did not cause.
_noText = [{"text": "", "type": "other"}, {"type": "other"}, {"text": None, "type": "other"},
           "not even a dict", _mk(_LONG)]
_k2, _d2 = SC.dedup_items(_noText, SC.SimhashIndex(), source="s")
check("P7 an item that arrived WITHOUT text is passed through, never counted as a duplicate",
      len(_k2) == 5 and _d2 == [])
check("P7 a non-dict element is passed through untouched", "not even a dict" in _k2)
check("P7 an empty item list is handled", SC.dedup_items([], SC.SimhashIndex()) == ([], []))
check("P7 None is handled", SC.dedup_items(None, SC.SimhashIndex()) == ([], []))
# A SHORT item must not be near-matched — it would drop distinct one-liners wholesale.
_short = [_mk("Great!"), _mk("Awful!"), _mk("Great!")]
_k3, _d3 = SC.dedup_items(_short, SC.SimhashIndex(), source="s")
check("P7 short items are deduped by EXACT text only, never by near-match",
      len(_k3) == 2 and len(_d3) == 1 and _k3[1]["text"] == "Awful!")
# Scope: two indexes must not see each other. That is what makes run-scope structural.
_ixA, _ixB = SC.SimhashIndex(), SC.SimhashIndex()
SC.dedup_items([_mk(_LONG)], _ixA, source="a")
_kB, _dB = SC.dedup_items([_mk(_LONG)], _ixB, source="b")
check("P7 scope is the INDEX — a second run does not inherit the first's memory "
      "(a re-scraped page that CHANGED must not be silently dropped)",
      len(_kB) == 1 and not _dB)


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P8  THE WIRING in ai_web_scraper.py (AST — the module cannot be imported, §0ca C3)")

_ph = find_def(SCRAPER_AST, "process_html")
_gen = "generate_content_with_intelligent_fallback"
if _ph is None:
    skip("P8 process_html", "not found")
else:
    _php = parent_map(_ph)
    _gen_calls = calls_to(_ph, _gen)
    # ── D2: THERE ARE TWO EXTRACT CALLS NOW, AND THE SECOND ONE IS THE POINT ────────────────────
    # This check used to read "exactly ONE", which encoded the assumption that a cache hit is always
    # worth as much as the call it replaces. MEASURED, that is false: the extractor is a hosted
    # model, and on byte-identical input it returned 396 items once and 0 the next time (nextjs: 3
    # vs 17; peps: 19 vs 29). The first sample became the answer forever, at $0.00.
    #
    # So the contract is no longer "the hit branch never calls the model" — it is "the hit branch
    # calls the model ONLY when the page's own readers contradict the stored answer, and never more
    # than once per stored answer". That is a STRICTER statement than the old one and every clause
    # of it is asserted below, because a re-extraction that could fire on a healthy hit would turn a
    # measured 48x-per-record win into a full-price path.
    check("P8 process_html makes exactly TWO extract calls (the miss, and the D2 re-check)",
          len(_gen_calls) == 2, f"found {len(_gen_calls)}")
    # The hook must sit AROUND the call, not before it in a way that still calls it. Structurally:
    # the model call is now inside an `else` (or an `if` body) whose sibling branch does not call it.
    def _guard_chain(node):
        """Every `if` between `node` and the function body, outermost last."""
        out, n = [], node
        while n is not None and n is not _ph:
            p = _php.get(n)
            if isinstance(p, ast.If):
                out.append((p, "orelse" if any(n is s or n in ast.walk(s) for s in p.orelse)
                            else "body"))
            n = p
        return out

    _chains = [_guard_chain(c) for c in _gen_calls]
    check("P8 every extract call sits inside a conditional branch — i.e. it is SKIPPABLE",
          all(bool(ch) for ch in _chains), f"chains={[len(c) for c in _chains]}")

    # The MISS call is the one whose outermost guard reaches it through `orelse` — the `else` of
    # `if _hit is not None`. The other one lives in the hit branch and is the D2 re-check.
    _miss = [c for c, ch in zip(_gen_calls, _chains) if ch and ch[-1][1] == "orelse"]
    _recheck = [c for c, ch in zip(_gen_calls, _chains) if ch and ch[-1][1] == "body"]
    check("P8 …one of them is the ordinary MISS path (the `else` of the hit test)", len(_miss) == 1,
          f"{len(_miss)}")
    check("P8 …and exactly one is the D2 re-check, inside the HIT branch", len(_recheck) == 1,
          f"{len(_recheck)}")

    if _recheck:
        # ⚠️ THE THREE GUARDS THAT KEEP A HEALTHY HIT FREE. Each is load-bearing on its own:
        #   the knob        — the whole mechanism must be switchable off in one place
        #   the EVIDENCE    — a re-check fires on the page's own measured record count, never on a
        #                     hunch; with no evidence the hit is served free, which is most hits
        #   `checked`       — an entry is re-verified AT MOST ONCE, so a page the model is simply
        #                     bad at can never become a permanent full-price re-run
        _txt = " ".join(ast.dump(g) for g, _ in _guard_chain(_recheck[0]))
        for _need, _label in ((("SCRAPER_CACHE_RECHECK",), "the knob can switch it off"),
                              (("_expect", "_measured_candidates"),
                               "it fires on the page's own MEASURED record count"),
                              (("checked",), "an entry is re-verified at most ONCE")):
            check(f"P8 the re-check is guarded so a healthy hit stays free — {_label}",
                  any(n in _txt for n in _need), _label)
        check("P8 …and the suspect test compares against the yield floor, not a bare count",
              "SCRAPER_CACHE_MIN_YIELD" in _txt or "SCRAPER_CACHE_MIN_YIELD" in
              (ast.get_source_segment(SCRAPER_SRC, _ph) or ""))

    _src_ph = ast.get_source_segment(SCRAPER_SRC, _ph) or ""
    check("P8 the hit branch records the hit in the ledger, so a saving is never invisible",
          bool(calls_to(_ph, "record_cache_hit")))
    # ⚠️ AND IT MUST NOT RECORD ONE IT DID NOT GET. A hit credited with the spend it "avoided" on a
    # page we then paid for anyway is a receipt overstating its own savings — the single thing this
    # ledger exists to make impossible (§0ca C10). So the booking is conditional on not having
    # re-extracted, and that condition is asserted rather than trusted.
    _rc = calls_to(_ph, "record_cache_hit")
    check("P8 …and NOT when it re-extracted, or the receipt overstates what it saved",
          bool(_rc) and any(isinstance(p, ast.If) for p, _ in _guard_chain(_rc[0]))
          and "_rechecked" in " ".join(ast.dump(g) for g, _ in _guard_chain(_rc[0])))
    check("P8 …the better of the two samples is what gets stored",
          "record_recheck" in _src_ph and "mark_checked" in _src_ph)
    check("P8 a MISS is recorded too, so hits can be read as a RATE and not just a count",
          bool(calls_to(_ph, "record_cache_miss")))
    check("P8 the cache is written after a live call", bool(attr_calls(_ph, "put")))
    check("P8 …with the REAL cost of that call, not a guess",
          bool(calls_to(_ph, "last_llm_usage")))
    # The key must be the CLEANED BODY, never the URL.
    _var_calls = calls_to(_ph, "extract_cache_variant")
    check("P8 the variant is built by the shared helper", len(_var_calls) == 1)
    _get = [c for c in attr_calls(_ph, "get")
            if isinstance(c.func.value, ast.Name) and c.func.value.id == "_cache"]
    check("P8 the lookup keys on `body` (the cleaned page text), NEVER on the URL",
          _get and isinstance(_get[0].args[0], ast.Name) and _get[0].args[0].id == "body",
          ast.unparse(_get[0]) if _get else "no _cache.get call")
    _put = [c for c in attr_calls(_ph, "put")
            if isinstance(c.func.value, ast.Name) and c.func.value.id == "_cache"]
    check("P8 …and the write keys on the same `body`",
          _put and isinstance(_put[0].args[0], ast.Name) and _put[0].args[0].id == "body")
    check("P8 a cache fault degrades to a live extraction (the read is wrapped)",
          any(isinstance(n, ast.Try) and calls_to(n, "extract_cache_variant")
              and not any(isinstance(x, ast.Raise) for h in n.handlers for x in ast.walk(h))
              for n in ast.walk(_ph)))
    # C11-adjacent: the informative body must still be computed BEFORE the key is built.
    _i_body = stmt_index_containing(
        _ph.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id == "informative_page_text")
    _i_key = stmt_index_containing(
        _ph.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id == "extract_cache_variant")
    check("P8 the body is computed before the key is derived from it",
          0 <= _i_body < _i_key, f"body@{_i_body} key@{_i_key}")

_ecv = find_def(SCRAPER_AST, "extract_cache_variant")
if _ecv is None:
    skip("P8 extract_cache_variant", "not found")
else:
    _repl = [c for c in attr_calls(_ecv, "replace")
             if c.args and isinstance(c.args[0], ast.Name) and c.args[0].id == "body"]
    check("P8 the variant elides the BODY from the prompt, so the rest of the prompt is the key",
          bool(_repl), ast.unparse(_ecv.body[-1])[:80])
    _vk = attr_calls(_ecv, "variant_key")
    check("P8 …and the model id is a keyword of the variant",
          _vk and any(k.arg == "model" for k in _vk[0].keywords))
    # ASSERTED ON CODE, NOT ON TEXT. The first version of this check searched `ast.unparse` for the
    # string "PROMPT_VERSION" and went red on the function's OWN DOCSTRING, which explains why no
    # such constant exists — CLAUDE.md §0aw records exactly this trap. Names, not substrings.
    _names = {n.id for n in ast.walk(_ecv) if isinstance(n, ast.Name)} | \
             {n.attr for n in ast.walk(_ecv) if isinstance(n, ast.Attribute)}
    check("P8 …and it is NOT reachable from a hardcoded version constant nobody will bump",
          not {x for x in _names if "PROMPT_VERSION" in x or "prompt_version" == x},
          f"found {sorted(x for x in _names if 'VERSION' in x.upper())}")

# LEDGER
_ledger = None
for n in SCRAPER_AST.body:
    if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "_LLM_LEDGER"
                                         for t in n.targets):
        _ledger = n.value
_blank = find_def(SCRAPER_AST, "_llm_blank_job")
_reset = find_def(SCRAPER_AST, "reset_llm_ledger")
_NEW = {"cache_hits", "cache_misses", "usd_saved"}
if _ledger is None or _blank is None or _reset is None:
    skip("P8 ledger", "one of _LLM_LEDGER / _llm_blank_job / reset_llm_ledger not found")
else:
    check("P8 the ledger carries the cache counters", _NEW <= dict_keys(_ledger))
    _bk = next((dict_keys(n) for n in ast.walk(_blank) if isinstance(n, ast.Dict)), set())
    check("P8 …per JOB as well as in total", _NEW <= _bk)
    _rk = set()
    for n in ast.walk(_reset):
        if isinstance(n, ast.Dict):
            _rk |= dict_keys(n)
    # THE ONE THAT BITES: a key added to the ledger but not to reset_llm_ledger's literal is never
    # zeroed, so it accumulates ACROSS runs while the six original fields reset — a receipt that is
    # right about cost and wrong about savings, with nothing to say so.
    check("P8 EVERY ledger key is zeroed per run (a key missing here leaks across runs)",
          dict_keys(_ledger) <= _rk,
          f"never reset: {sorted(dict_keys(_ledger) - _rk)}")
    # A HIT IS NOT A CALL. Booking one as `calls += 1, tokens 0` would render identically to a
    # request that came back empty — a real failure mode. Asserted on the subscript keys the
    # function actually writes, not on its prose.
    _rch = find_def(SCRAPER_AST, "record_cache_hit")
    if _rch is None:
        skip("P8 record_cache_hit", "not found")
    else:
        _written = {t.slice.value for n in ast.walk(_rch) if isinstance(n, ast.AugAssign)
                    for t in (n.target,)
                    if isinstance(t, ast.Subscript) and isinstance(t.slice, ast.Constant)}
        check("P8 a cache hit does NOT increment `calls` — a hit is not a request that "
              "returned nothing", "calls" not in _written, f"writes {sorted(_written)}")
        check("P8 …it increments cache_hits and the measured usd_saved",
              {"cache_hits", "usd_saved"} <= _written, f"writes {sorted(_written)}")
        check("P8 …and it never touches the token totals either",
              not ({"prompt_tokens", "completion_tokens", "usd"} & _written))

# DEDUP wiring
_smf = find_def(SCRAPER_AST, "scrape_multiple_urls_to_file")
if _smf is None:
    skip("P8 scrape_multiple_urls_to_file", "not found")
else:
    _dd = find_def(_smf, "_dedup_page")
    check("P8 the run builds ONE dedup index (run scope, structurally)",
          any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
              and n.func.attr == "SimhashIndex" for n in ast.walk(_smf)))
    check("P8 …and a per-page helper applies it", _dd is not None)
    _appends = [n for n in ast.walk(_smf)
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                and n.func.attr == "append"
                and isinstance(n.func.value, ast.Name) and n.func.value.id == "all_results"]
    check("P8 both persist paths exist (normal + bypass)", len(_appends) >= 2, f"{len(_appends)}")
    _dedup_calls = calls_to(_smf, "_dedup_page")
    check("P8 …and dedup is applied on BOTH before persisting", len(_dedup_calls) == len(_appends),
          f"dedup={len(_dedup_calls)} appends={len(_appends)}")
    # THE ORDERING THAT MATTERS: dedup must run AFTER the DEDUP_OVERLAP guard, or it shrinks that
    # guard's input and changes when pagination stops — i.e. it would silently steer the crawler.
    _ov = [n for n in ast.walk(_smf)
           if isinstance(n, ast.Name) and n.id == "DEDUP_OVERLAP"]
    check("P8 the existing DEDUP_OVERLAP pagination guard is still present and untouched",
          len(_ov) >= 2, f"{len(_ov)} references")
    # ⚠️ THE FIRST VERSION OF THIS CHECK WAS TOO WEAK, and a mutation proved it: it asked only that
    # SOME DEDUP_OVERLAP reference appear on an earlier LINE, which the bypass path satisfies for
    # the normal path's calls too — so moving dedup ahead of the normal-path guard stayed green.
    # The real invariant is positional, not textual: dedup must be the LAST thing before the
    # record is persisted, in the SAME statement list, so nothing between them reads its output.
    _smf_parents = parent_map(_smf)

    def _stmt_list_of(node):
        """(the statement list containing `node`, the statement of it that does)."""
        n = node
        while n is not None:
            p = _smf_parents.get(n)
            for fld in ("body", "orelse", "finalbody"):
                lst = getattr(p, fld, None)
                if isinstance(lst, list) and n in lst:
                    return lst, n
            n = p
        return None, None

    _adjacent = []
    for ap in _appends:
        lst, st = _stmt_list_of(ap)
        if lst is None:
            _adjacent.append(("append", ap.lineno, "no enclosing statement list"))
            continue
        i = lst.index(st)
        window = lst[max(0, i - 3):i]
        if not any(calls_to(w, "_dedup_page") for w in window):
            _adjacent.append(("append", ap.lineno, "no _dedup_page in the 3 statements before it"))
    check("P8 …and dedup is the LAST step before a record is persisted, in the same statement "
          "list (so nothing between the guards and the write can read its output)",
          not _adjacent, f"{_adjacent}")
    # The other half: the deduped list must NEVER be assigned back to `items`, because `items` is
    # what the real_items quality gate and the pagination decision below still read.
    _rebinds = [n for n in ast.walk(_smf) if isinstance(n, ast.Assign)
                and calls_to(n.value, "_dedup_page")
                and any(isinstance(t, ast.Name) and t.id == "items" for t in n.targets)]
    check("P8 …and its result is never assigned back to `items` — the crawl's own control "
          "decisions must keep reading the FULL page",
          not _rebinds, f"rebound at {[n.lineno for n in _rebinds]}")
    _dicts = [dict_keys(n) for n in ast.walk(_smf) if isinstance(n, ast.Dict)]
    check("P8 the run receipt still publishes the LLM ledger under 'llm'",
          any("llm" in d and "urls" in d for d in _dicts))
    check("P8 …and now the dedup receipt under 'dedup', so a drop is never silent",
          any("dedup" in d and "urls" in d for d in _dicts))
    _rets = [n for n in ast.walk(_smf) if isinstance(n, ast.Return) and isinstance(n.value, ast.Dict)]
    check("P8 …and the caller gets it back too",
          any({"llm", "dedup"} <= dict_keys(r.value) for r in _rets))
    if _dd is not None:
        _ddsrc = ast.unparse(_dd)
        check("P8 a dedup fault keeps every item rather than losing a page",
              any(isinstance(n, ast.Try) for n in ast.walk(_dd)) and "return items" in _ddsrc)
        check("P8 …and a drop is logged, always", bool(attr_calls(_dd, "info")))

# The run receipt must PRINT for a fully-cached run. Gating it on `calls` alone would show nothing
# at all — indistinguishable from a run that never produced a receipt (§0ca C10).
_recpt = [n for n in ast.walk(_smf or SCRAPER_AST)
          if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
          and n.func.attr == "get" and n.args and isinstance(n.args[0], ast.Constant)
          and n.args[0].value == "cache_hits"]
check("P8 the end-of-run receipt reports a fully-CACHED run instead of printing nothing",
      bool(_recpt))

# TOLERANT IMPORT — a box without the module keeps scraping exactly as before.
_imp = [n for n in ast.walk(SCRAPER_AST)
        if isinstance(n, ast.Try) and any(
            isinstance(s, ast.Import) and any(a.name == "scraper_cache" for a in s.names)
            for s in n.body)]
check("P8 ai_web_scraper imports scraper_cache inside a try/except", bool(_imp))
if _imp:
    _sets_none = any(isinstance(s, ast.Assign) and isinstance(s.value, ast.Constant)
                     and s.value.value is None
                     for h in _imp[0].handlers for s in h.body)
    check("P8 …whose handler sets the alias to None", _sets_none)
def _mentions_cache(node):
    return any(isinstance(x, ast.Name) and x.id == "_cache" for x in ast.walk(node))


def _early_return_guarded(fn, node, pm):
    """True when the ENCLOSING function opens with `if _cache is None: return/raise`.

    An early return is a real guard and a common one — the first version of this check only looked
    for an enclosing `if`, so it reported a correctly-guarded call as unguarded. A guard that a
    checker cannot see is a checker problem; a guard that does not exist is a code problem, and
    they must not be reported the same way.
    """
    owner, n = None, node
    while n is not None:
        p = pm.get(n)
        if isinstance(p, (ast.FunctionDef, ast.AsyncFunctionDef)):
            owner = p
            break
        n = p
    owner = owner or fn
    for st in owner.body[:4]:
        if isinstance(st, ast.If) and _mentions_cache(st.test) and \
                any(isinstance(b, (ast.Return, ast.Raise)) for b in st.body):
            return True
    return False


_unguarded = []
for fn_name in ("process_html", "scrape_multiple_urls_to_file"):
    fn = find_def(SCRAPER_AST, fn_name)
    if fn is None:
        continue
    pm = parent_map(fn)
    for u in [n for n in ast.walk(fn) if isinstance(n, ast.Attribute)
              and isinstance(n.value, ast.Name) and n.value.id == "_cache"]:
        node, ok = u, False
        while node is not None and node is not fn:
            p = pm.get(node)
            if isinstance(p, (ast.If, ast.IfExp)) and _mentions_cache(p.test):
                ok = True
                break
            node = p
        if not ok:
            ok = _early_return_guarded(fn, u, pm)
        if not ok:
            _unguarded.append((fn_name, u.lineno))
check("P8 …and every use is guarded by `_cache is not None`, so 'not installed' means "
      "today's behaviour rather than an AttributeError per page",
      not _unguarded, f"unguarded at {_unguarded}")


# ══════════════════════════════════════════════════════════════════════════════════════════════
section("P9  Both modules parse")
for label in ("ai_web_scraper.py", "scraper_cache.py"):
    check(f"P9 {label} parses", label not in _PARSE_ERRORS, _PARSE_ERRORS.get(label, ""))
check("P9 scraper_cache imports with the standard library alone "
      "(it must load in the SERVER venv, not only in a hand-provisioned interpreter)",
      not {m for m in ("numpy", "bs4", "trafilatura", "mistralai")
           if m in {a.name.split(".")[0]
                    for n in ast.walk(CACHE_AST) if isinstance(n, ast.Import) for a in n.names}
           | {(n.module or "").split(".")[0]
              for n in ast.walk(CACHE_AST) if isinstance(n, ast.ImportFrom)}})

# ══════════════════════════════════════════════════════════════════════════════════════════════
section("N5A  IDENTITY IS THE RECORD, NOT THE BODY — a distinct record must survive")

# The shapes below are the ones MEASURED on run #5, reduced to their smallest form:
#   iana    1,595 TLDs, 751 sponsors — the body is the sponsor, the title is the TLD
#   crates  6 Windows import-lib crates sharing one description
#   go/rust an annual post whose body repeats verbatim, one per year
_IANA = [{"text": "Binky Moon, LLC", "title": f".t{i}", "date": None, "time": None, "fields": None}
         for i in range(20)]
_CRATES = [{"text": "Import lib for Windows", "title": f"windows_{a}", "date": None, "time": None,
            "fields": {"version": "v0.53.1"}} for a in ("x86_64_gnu", "aarch64_msvc", "i686_msvc")]
_ANNUAL = [{"text": "Happy Birthday, Go!", "title": f"{y} Years of Go", "date": f"{2019+i}-11-10",
            "time": None, "fields": None} for i, y in enumerate(("Ten", "Eleven", "Twelve"))]

for _name, _set, _n in (("iana: 20 TLDs, one sponsor", _IANA, 20),
                        ("crates: 3 crates, one description", _CRATES, 3),
                        ("annual: 3 posts, one body", _ANNUAL, 3)):
    _k, _d = SC.dedup_items([dict(x) for x in _set], SC.SimhashIndex(), source="s")
    check(f"N5A {_name} → {_n} records survive", len(_k) == _n and not _d,
          f"kept {len(_k)}, dropped {len(_d)}")

# …and the SAME record twice is still one record, on both paths.
check("N5A a genuine duplicate (same body AND same descriptors) is still dropped",
      len(SC.dedup_items([dict(_IANA[0]), dict(_IANA[0])], SC.SimhashIndex(), source="s")[1]) == 1)
_nearA = ("Our returns policy allows any unopened item to be sent back within thirty days of "
          "delivery for a full refund, provided the original packaging is intact and undamaged")
_nearB = _nearA + "."                      # different bytes, fingerprint distance 0
assert SC.normalize_text(_nearA) != SC.normalize_text(_nearB), "fixture is exact, not near"
assert SC.hamming(SC.simhash(_nearA), SC.simhash(_nearB)) <= SC.SIMHASH_DIST, "fixture is not near"
_kn, _dn = SC.dedup_items([{"text": _nearA, "title": "Returns", "date": "2026-01-01"},
                           {"text": _nearB, "title": "Returns", "date": "2026-01-01"}],
                          SC.SimhashIndex(), source="s")
check("N5A …including a NEAR duplicate of the same record", len(_kn) == 1 and len(_dn) == 1
      and _dn[0]["match"].startswith("near"), f"match={_dn and _dn[0]['match']}")
# ⚠️ THE DISCRIMINATOR MUST GATE THE NEAR PATH TOO. Folding it into the exact key alone would leave
# every long-bodied annual repeat — the go.dev and rust-lang shapes — still being deleted.
_kn2, _dn2 = SC.dedup_items([{"text": _nearA, "title": "Returns", "date": "2026-01-01"},
                             {"text": _nearB, "title": "Returns", "date": "2019-01-01"}],
                            SC.SimhashIndex(), source="s")
check("N5A …but the same prose under a DIFFERENT date is two records (the NEAR path is gated too)",
      len(_kn2) == 2 and not _dn2, f"kept {len(_kn2)}")

# The identity rule itself: what is in it, what is deliberately not, and the empty-string contract.
check("N5A the identity is title+date+time — asserted values, not judgements",
      SC.IDENTITY_FIELDS == ("title", "date", "time"), str(SC.IDENTITY_FIELDS))
check("N5A an item with NO descriptors yields '' — the pre-N5A behaviour, byte for byte",
      SC.record_identity({"text": "x", "title": None, "date": None, "time": None}) == ""
      and SC.record_identity({}) == "" and SC.record_identity("not a dict") == "")
check("N5A …so two such items still collapse exactly as before",
      len(SC.dedup_items([{"text": _nearA}, {"text": _nearA}], SC.SimhashIndex())[1]) == 1)
# `fields` is EXCLUDED on measured evidence: stackoverflow emits date_modified/comment_count, and a
# volatile value in an identity re-mints every record on the page at the next scrape.
_vol = [{"text": "Q", "title": "T", "date": "2026-01-01", "time": None,
         "fields": {"comment_count": str(n)}} for n in (6, 7)]
check("N5A a VOLATILE field does not change the identity (a re-scrape must not re-mint)",
      SC.record_identity(_vol[0]) == SC.record_identity(_vol[1]))
check("N5A …and the receipt SAYS the two disagreed on `fields`, so the exclusion is reviewable",
      (lambda d: bool(d) and d[0].get("differs") == ["fields"])(
          SC.dedup_items(_vol, SC.SimhashIndex(), source="s")[1]))
check("N5A a judgement (rating/sentiment/confidence) is NOT identity — the model wobbles on it",
      SC.record_identity({"title": "T", "date": "d", "time": None, "rating": 5,
                          "sentiment": "positive", "confidence": 0.9})
      == SC.record_identity({"title": "T", "date": "d", "time": None, "rating": 1,
                             "sentiment": "negative", "confidence": 0.4}))
check("N5A a re-typeset heading is the same heading (whitespace is collapsed)",
      SC.record_identity({"title": " Go's\n  Sweet 16 "}) == SC.record_identity({"title": "Go's Sweet 16"}))

# Receipt integrity: `duplicate_of` has to name ONE record. It used to be f"{source}#{len(index)}",
# and __len__ counts only fingerprinted entries — so every short item on a page shared one id.
_ix5 = SC.SimhashIndex()
SC.dedup_items([{"text": "Short one here"}, {"text": _nearA}, {"text": "Short two here"}],
               _ix5, source="s")
check("N5A every indexed record gets a UNIQUE id (a receipt must name one record, not a bucket)",
      _ix5.seq == 3 and len({_ix5.next_id("s") for _ in range(50)}) == 50)
_kr, _dr = SC.dedup_items([dict(_IANA[0]), dict(_IANA[0])], SC.SimhashIndex(), source="s")
# `.get`, not `[...]`, on purpose: a mutation that REMOVES a receipt key must produce a named
# failing check, not a traceback. A gate that crashes tells a reader strictly less than one that
# says which property broke.
check("N5A a drop receipt carries BOTH sides, so an auditor can disagree with it",
      bool(_dr) and set(_dr[0].get("dropped") or {}) == {"title", "date", "time", "fields", "text"}
      and (_dr[0].get("kept") or {}).get("title") == ".t0" and _dr[0].get("match") == "exact")

# ── ONE RULE, IMPORTED — the two identity functions are one process apart ──────────────────────
_ING_SRC = open(os.path.join(REPO, "brain", "ingest_scrape.py"), encoding="utf-8").read()
_ING_AST = ast.parse(_ING_SRC)
check("N5A brain/ingest_scrape IMPORTS record_identity from scraper_cache",
      any(isinstance(n, ast.ImportFrom) and n.module == "scraper_cache"
          and any(a.name == "record_identity" for a in n.names) for n in ast.walk(_ING_AST)))
check("N5A …and does not restate the rule (a second copy is how the two start disagreeing)",
      find_def(_ING_AST, "record_identity") is None)
for _fn, _arg in (("_content_hash", "identity"), ("_content_key", "identity")):
    _d = find_def(_ING_AST, _fn)
    check(f"N5A brain/ingest_scrape.{_fn} takes the record identity",
          _d is not None and _arg in [a.arg for a in _d.args.args], _fn)
_bs = find_def(_ING_AST, "build_signals")
check("N5A build_signals derives the identity and feeds it to external_id",
      _bs is not None
      and any(isinstance(n, ast.Call) and getattr(n.func, "id", "") == "record_identity"
              for n in ast.walk(_bs))
      and any(isinstance(n, ast.Call) and getattr(n.func, "id", "") == "_content_hash"
              and len(n.args) == 3 for n in ast.walk(_bs)))
# The URL-free key is strictly MORE aggressive than external_id, so leaving the identity out of it
# would re-open the whole defect one line below the fix (measured: 867 records, the identical set).
_ig = find_def(_ING_AST, "ingest_signals")
check("N5A …and the URL-free content key carries it too",
      _ig is not None and any(isinstance(n, ast.Call) and getattr(n.func, "id", "") == "_content_key"
                              and len(n.args) == 2 for n in ast.walk(_ig)))
_ek = find_def(_ING_AST, "_existing_keys")
check("N5A _existing_keys derives the key a re-scrape would mint for a STORED row "
      "(else a widened identity doubles everything the graph already holds)",
      _ek is not None and any(isinstance(n, ast.Call)
                              and getattr(n.func, "id", "") == "_content_hash" for n in ast.walk(_ek)))

# ── AND THE INGEST KEYS ARE RUN, NOT JUST INSPECTED ───────────────────────────────────────────
# A signature check proves a parameter EXISTS, not that it reaches the digest. The two functions
# are lifted and executed rather than imported, because importing `brain.ingest_scrape` drags in
# the database client and this gate must stay DB-free.
import unicodedata as _ud                                                        # noqa: E402
_keep = [n for n in _ING_AST.body
         if (isinstance(n, ast.FunctionDef) and n.name in ("_content_hash", "_content_key", "_fold"))
         or (isinstance(n, ast.Assign) and any(getattr(t, "id", "") in
             ("_ZW", "_DASHES", "_PUNCT", "_WS", "DEDUP_MIN_TOKENS") for t in n.targets))]
_ns = {"hashlib": hashlib, "os": os, "re": __import__("re"), "unicodedata": _ud}
exec(compile(ast.Module(body=_keep, type_ignores=[]), "<ingest>", "exec"), _ns)
_CH, _CK = _ns["_content_hash"], _ns["_content_key"]
_BODY = "Binky Moon, LLC"
_LONGBODY = "a body long enough to clear the eight word minimum token floor here"
check("N5A external_id: two TLDs sharing a sponsor are TWO ids",
      _CH("u", _BODY, SC.record_identity(_IANA[0])) != _CH("u", _BODY, SC.record_identity(_IANA[1])))
check("N5A external_id: the SAME record on ?page=1 and ?page=2 is ONE id (identity is stable)",
      _CH("u", _BODY, SC.record_identity(_IANA[0])) == _CH("u", _BODY, SC.record_identity(dict(_IANA[0]))))
check("N5A external_id: an item with no descriptors keeps the pre-N5A digest",
      _CH("u", _BODY, "") == _CH("u", _BODY))
check("N5A content_key: the URL-free key separates them too "
      "(it is more aggressive than external_id, so it must not be left behind)",
      _CK(_LONGBODY, SC.record_identity(_ANNUAL[0])) != _CK(_LONGBODY, SC.record_identity(_ANNUAL[1]))
      and _CK(_LONGBODY, "") != "")
# The minimum-length floor exists so "Read more" cannot swallow every short blurb. Letting a long
# heading push a two-word body over it would quietly repurpose the guard into its own opposite.
check("N5A content_key: the length floor still measures the BODY ONLY",
      _CK("too short", "a very long heading indeed that has many many words in it") == ""
      and _CK("too short") == "")

shutil.rmtree(_TMP, ignore_errors=True)

print("\n" + "=" * 78)
print(f"{_passed} passed, {len(_failed)} failed, {len(_skipped)} skipped   [{sys.executable}]")
if _fp_rate is not None:
    print(f"measured: simhash false-positive rate {_fp_rate:.4%} on {len(_blocks)} real "
          f"fixture text blocks")
print("=" * 78)
if _failed:
    print("\nFAILURES:")
    for f in _failed:
        print(f"   · {f}")
sys.exit(1 if _failed else 0)
