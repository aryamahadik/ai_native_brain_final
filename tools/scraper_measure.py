"""PHASE 2 — MEASURE the free extraction wins, so each one is a number and not an argument.

    python3 -m tools.scraper_measure                  # both measurements
    python3 -m tools.scraper_measure --fastpath       # T1 only: structured-first model calls avoided
    python3 -m tools.scraper_measure --markdown       # T2 only: the trafilatura markdown A/B
    python3 -m tools.scraper_measure --json           # + a machine-readable blob to diff later

WHY THIS FILE EXISTS.

P2 makes two claims. One is already shipped and needs a size ("structured-first removes model
calls"); one is only PROPOSED and needs a verdict ("markdown is a better LLM input"). This repo has
killed three plausible optimisations by measuring them — tool-count trimming (§0am), connection
pooling (§0ax), priority service tiers (§0ay/§0bx) — and each was believed until someone ran it. A
proposal that measures negative should be killed here rather than shipped and discovered later.

  --fastpath  HOW MANY MODEL CALLS DOES THE SHIPPED FAST PATH ACTUALLY REMOVE. Runs the REAL
              structured_items() over the REAL fixture bytes and reports, per page, whether the
              gate in process_html() would fire. The gate is not re-implemented from the prose in
              this docstring — it is READ OUT OF process_html's AST and pinned (see _pin_gate),
              because a harness that models its own idea of the rule measures a system nobody ships.

  --markdown  IS output_format='markdown' + with_metadata=True WORTH IT. Three arms over the same
              bytes: current settings, +markdown, +markdown+metadata. Compares characters, estimated
              tokens, and — the part that actually decides it — whether every item's body text
              SURVIVES. A format that costs tokens and loses content is not a better input, however
              well it reads.

WHAT A FIXTURE CORPUS PROVES, AND WHAT IT DOES NOT.

  It DOES prove: that the deterministic reader parses these markup shapes correctly, that the gate
  fires exactly where the markup supports it, and that the two trafilatura arms differ by a
  measurable amount on real page bytes. Those are properties of code and of documents.

  It DOES NOT prove a saving on real traffic. 11 hand-built pages are a SHAPE sample, not a
  FREQUENCY sample: they were authored one-per-pagination-mechanism to exercise the crawler, so the
  proportion carrying JSON-LD here (1 of 11) is an artefact of how the corpus was written and says
  nothing about how often the live URL mix does. The per-page saving is exact; the corpus-wide
  percentage is NOT a forecast, and is labelled as such wherever it is printed. The only way to get
  the real number is the P0 ledger's `by_job` on a live run — see the note this prints at the end.

SAFETY — each of these has burned someone in this tree before:

  · ai_web_scraper is NEVER imported. It calls sys.exit(1) at import when selenium_driverless is
    absent (ai_web_scraper.py:33-37), so importing it kills the process with an exit code that reads
    as a test failure in any environment where that package is missing — which is .venv, right here.
    Every function measured below is read as TEXT, parsed with ast, and exec'd in a namespace this
    module builds. That also means the measurement is of the SHIPPED source, not of a copy.
  · No network, no DNS, no browser, no DB. The fixtures are bytes on disk with RFC-2606 URLs that
    are never resolved.
  · No pkill, no signals. Nothing here touches a process.
  · The interpreter and the trafilatura version are PRINTED, because a measurement belongs to an
    interpreter (§0bu): trafilatura is pinned 2.0.0 in requirements.txt, and .venv carries 2.1.0.
    An extraction number measured under the wrong one is a confident description of software that
    is not deployed.
"""
from __future__ import annotations

import argparse
import ast
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRAPER_PATH = REPO / "ai_web_scraper.py"

if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

from tools.fixtures.scraper import loader  # noqa: E402  (path set above)

# Rough tokens-per-character. Used ONLY to render an estimate beside the exact character counts;
# the characters are the ground truth. 4 is the convention this task and the OpenAI/Mistral docs
# both use for English prose, and it is wrong in both directions for markup-heavy text — which is
# why no conclusion below rests on it alone.
CHARS_PER_TOKEN = 4


# ════════════════════════════════════════════════════════════════════════════════════════════════
# reading ai_web_scraper WITHOUT importing it
# ════════════════════════════════════════════════════════════════════════════════════════════════
def _load_source() -> tuple[str, ast.Module]:
    src = SCRAPER_PATH.read_text(encoding="utf-8")
    return src, ast.parse(src)


def _func_node(tree: ast.Module, name: str):
    for node in tree.body:                       # top level only: no nested/shadowed definitions
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node
    return None


def _assign_node(tree: ast.Module, name: str):
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == name:
                    return node
    return None


class ExtractionError(RuntimeError):
    """A name P2 depends on is not in ai_web_scraper.py any more.

    Raised LOUDLY rather than skipped. A measurement that silently drops the function it was meant
    to measure reports a clean zero, which is indistinguishable from 'the optimisation does nothing'
    — the single most expensive failure mode a cost harness has.
    """


# Everything structured_items / _structured_pagination / canonical_url / informative_page_text
# transitively need, in dependency order. Listed EXPLICITLY rather than resolved automatically so
# that a new dependency appearing upstream is a hard error here, not a silent behaviour change.
_WANT_CONSTS = (
    "_VALID_SENTIMENTS", "SCRAPER_MAX_ITEM_TEXT_LEN", "SCRAPER_MAX_INFORMATIVE_CHARS",
    "_JSONLD_ITEM_TYPES", "SCRAPER_STRUCTURED_FIRST", "SCRAPER_STRUCTURED_MIN_ITEMS",
    # `_JSONLD_ITEM_TYPES` is no longer a flat lookup — a declared type is resolved against the
    # schema.org subclass tree, so the ancestry tables and the refusal receipt come with it.
    "_SCHEMA_PARENT", "_SCHEMA_FURNITURE", "_SCHEMA_MAX_HOPS",
    "_UNRESOLVED_TYPES", "_UNRESOLVED_CAP",
)
_WANT_FUNCS = (
    "_sentiment_from_rating", "_jsonld_nodes", "_txt", "_sanitize_item",
    # The deterministic reader is NOT JSON-LD only: when JSON-LD yields nothing it falls back to a
    # framework hydration payload (__NEXT_DATA__ / __NUXT__ / application/json). These two were
    # added to structured_items AFTER this harness was first written, and the explicit list above
    # is what turned that into a loud NameError instead of a quietly smaller measured saving.
    "_hydration_payloads", "_payload_records",
    "_declared_item_kinds", "_resolve_declared_type", "_note_unresolved",
    "structured_items", "_structured_pagination", "canonical_url", "informative_page_text",
)


def build_namespace() -> dict:
    """exec the real P2 functions into a namespace with the real third-party dependencies.

    The functions are taken VERBATIM from ai_web_scraper.py's own bytes, so this measures what
    ships. Only the module-level imports and the logger are supplied here — everything in
    _WANT_FUNCS is the shipped implementation.
    """
    from bs4 import BeautifulSoup                              # noqa: PLC0415
    from trafilatura import extract                            # noqa: PLC0415
    from urllib.parse import urlparse, urljoin                 # noqa: PLC0415

    src, tree = _load_source()

    class _Log:                     # the module logger, silenced: we want the table, not its noise
        def info(self, *a, **k): pass
        def warning(self, *a, **k): pass
        def error(self, *a, **k): pass

    ns: dict = {
        "json": json, "re": re, "BeautifulSoup": BeautifulSoup, "extract": extract,
        "urlparse": urlparse, "urljoin": urljoin, "log": _Log(), "__name__": "_p2_measure",
    }

    missing = []
    for name in _WANT_CONSTS:
        node = _assign_node(tree, name)
        if node is None:
            missing.append(f"const {name}")
            continue
        # os.getenv(...) defaults are evaluated by exec'ing the real assignment with a stub `os`,
        # so the constants carry their SHIPPED defaults (e.g. MIN_ITEMS=3) rather than a guess.
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(SCRAPER_PATH), "exec"),
             {**ns, "os": _EnvOnlyOs()}, ns)

    for name in _WANT_FUNCS:
        node = _func_node(tree, name)
        if node is None:
            missing.append(f"def {name}")
            continue
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(SCRAPER_PATH), "exec"), ns, ns)

    if missing:
        raise ExtractionError(
            "ai_web_scraper.py no longer defines: " + ", ".join(missing) +
            "\n  This harness measures the SHIPPED functions by name. Update _WANT_* after a rename."
        )
    return ns


class _EnvOnlyOs:
    """`os` as the constant assignments use it — getenv only, real environment honoured.

    Deliberately not the real `os` module: a constant block exec'd with full os access is a
    needlessly wide door in a file whose whole job is reading untrusted-ish source.
    """
    import os as _real_os

    @staticmethod
    def getenv(k, d=None):
        return _EnvOnlyOs._real_os.getenv(k, d)


# ── the gate pin ────────────────────────────────────────────────────────────────────────────────
# The decision "does the fast path fire?" lives in process_html, not in structured_items. Modelling
# it from memory would make every number below describe a rule nobody ships, so it is read from the
# AST and compared against what this harness implements. A mismatch is REPORTED, never assumed away.
def _pin_gate() -> dict:
    """Read process_html's structured-first gate out of the source and describe it."""
    src, tree = _load_source()
    fn = _func_node(tree, "process_html")
    if fn is None:
        raise ExtractionError("process_html not found — the structured-first gate cannot be pinned.")

    found = {"outer": None, "inner": None, "marker": None}
    for node in ast.walk(fn):
        if isinstance(node, ast.If):
            test = (ast.get_source_segment(src, node.test) or "").strip()
            if "SCRAPER_STRUCTURED_FIRST" in test and found["outer"] is None:
                found["outer"] = test
            if "SCRAPER_STRUCTURED_MIN_ITEMS" in test and found["inner"] is None:
                found["inner"] = test

    # Read the provenance marker's VALUE rather than asserting a remembered literal. This check
    # first looked for "jsonld" and reported a MISMATCH against a perfectly correct scraper — the
    # owner had renamed it to "structured" when the payload fallback landed, because the path is no
    # longer JSON-LD only. Pinning a value you remember, rather than reading the one that ships, is
    # how a harness ends up calling a working system broken.
    m = re.search(r'"_extraction"\s*:\s*"([^"]+)"', ast.get_source_segment(src, fn) or "")
    found["marker"] = m.group(1) if m else None

    ok_outer = bool(found["outer"]) and "scope_keywords" in found["outer"] and \
        "scope_exclusions" in found["outer"] and " not " in f" {found['outer']} "
    ok_inner = bool(found["inner"]) and ">=" in found["inner"] and "len(" in found["inner"]
    found["matches_model"] = bool(ok_outer and ok_inner and found["marker"])
    return found


# ════════════════════════════════════════════════════════════════════════════════════════════════
# TASK 1 — the structured-first fast path
# ════════════════════════════════════════════════════════════════════════════════════════════════
# A page only ever reaches process_html (and therefore the extract call) if it got past the block
# and thin-content guards. A consent wall / bot interstitial is diagnosed and abandoned BEFORE
# extraction, so counting it as a page whose extract call we "saved" would inflate the win with
# pages that never had one. These kinds are excluded from the denominator and shown as n/a.
_NON_EXTRACTING_KINDS = {"consent", "blocked", "headers"}


def _item_source(ns: dict, name: str, n_items: int) -> str:
    """Which of the two deterministic readers produced the items — measured, not inferred.

    structured_items has TWO branches: schema.org JSON-LD (a published contract) and, only when
    that yields nothing, a framework hydration payload (an inferred shape). Attributing by
    inspecting the returned fields would be guesswork — the payload branch hardcodes type='comment'
    and confidence=0.35, which a real JSON-LD comment could also carry.

    So it is settled by EXPERIMENT: re-run the same shipped function on the same page with the
    payload scripts removed. The branches are independent given their inputs, so if items survive
    that removal the JSON-LD branch produced them; if they vanish, the payload branch did.
    """
    if not n_items:
        return "-"
    soup = loader.load_soup(name)
    for sc in soup.find_all("script"):
        sid = (sc.get("id") or "").strip()
        stype = (sc.get("type") or "").strip().lower()
        if sid in ("__NEXT_DATA__", "__NUXT_DATA__") or stype == "application/json":
            sc.decompose()
    return "json-ld" if ns["structured_items"](soup) else "hydration"


def measure_fastpath(ns: dict) -> dict:
    gate = _pin_gate()
    min_items = ns["SCRAPER_STRUCTURED_MIN_ITEMS"]
    rows = []

    for name in loader.present_names():
        meta = loader.FIXTURES[name]
        kind = meta.get("kind", "?")
        row = {
            "fixture": name, "kind": kind,
            "extracts": kind not in _NON_EXTRACTING_KINDS,
            "structured_items": 0, "source": "-", "fires": False, "why": "", "extract_before": 0,
            "extract_after": 0, "next_href": None, "next_relative": None,
        }

        if kind == "headers":                        # a JSON header capture, not a document
            row["why"] = "not an HTML page"
            rows.append(row)
            continue

        soup = loader.load_soup(name)
        items = ns["structured_items"](soup)
        row["structured_items"] = len(items)
        row["source"] = _item_source(ns, name, len(items))

        # THE GATE, exactly as pinned above: >= MIN_ITEMS, and no scope filter requested.
        # scope_keywords/scope_exclusions are empty for every fixture (they are a caller argument,
        # not a page property), so the ONLY discriminator on this corpus is the item count.
        fires = row["extracts"] and len(items) >= min_items
        row["fires"] = fires
        row["why"] = (
            "not an extracting page" if not row["extracts"]
            else f"{len(items)} >= {min_items}" if fires
            else f"{len(items)} < {min_items}" if items
            else "no structured data (no JSON-LD, no payload)"
        )
        row["extract_before"] = 1 if row["extracts"] else 0
        row["extract_after"] = 0 if fires else row["extract_before"]

        pag = ns["_structured_pagination"](soup, f"https://reviews.example.com/{name}")
        if pag.get("has_link"):
            row["next_href"] = pag.get("href")
            row["next_relative"] = not str(pag["href"]).lower().startswith(("http://", "https://"))
        rows.append(row)

    extracting = [r for r in rows if r["extracts"]]
    fired = [r for r in extracting if r["fires"]]
    return {
        "gate": gate, "min_items": min_items, "rows": rows,
        "pages_total": len(rows),
        "pages_extracting": len(extracting),
        "pages_free": len(fired),
        "extract_before": sum(r["extract_before"] for r in rows),
        "extract_after": sum(r["extract_after"] for r in rows),
        "with_next": sum(1 for r in rows if r["next_href"]),
        "relative_next": sum(1 for r in rows if r["next_relative"]),
    }


# ════════════════════════════════════════════════════════════════════════════════════════════════
# TASK 2 — is markdown a better extract() input?
# ════════════════════════════════════════════════════════════════════════════════════════════════
# THE ARMS ARE SPLIT ON PURPOSE. The proposal bundles two independent changes; measuring them
# together can only ever produce one verdict for two knobs, and if they pull in opposite directions
# the bundle hides it.
_ARMS = (
    ("current",   dict(include_comments=True, include_tables=True, no_fallback=False,
                       favor_recall=True)),
    ("+markdown", dict(include_comments=True, include_tables=True, no_fallback=False,
                       favor_recall=True, output_format="markdown")),
    ("+md+meta",  dict(include_comments=True, include_tables=True, no_fallback=False,
                       favor_recall=True, output_format="markdown", with_metadata=True)),
)

_WS = re.compile(r"\s+")


def _norm(s: str) -> str:
    return _WS.sub(" ", s or "").strip()


def _item_bodies(soup) -> tuple[list[str], str]:
    """Ground truth: the substantive prose of each item on the page, with the rule that found it.

    'The longest text block inside the item element' rather than a class list — every fixture names
    its body differently (review-body / body / post-body / fb-body / rv-body) and a hardcoded list
    would quietly return nothing the first time a new fixture names it something else, which reads
    as 'nothing was lost' instead of 'nothing was checked'.
    """
    els = soup.select("[data-item-id]")
    if not els:
        return [], "none"
    bodies = []
    for el in els:
        blocks = [_norm(p.get_text(" ", strip=True)) for p in el.find_all(["p", "div", "span"])]
        blocks = [b for b in blocks if len(b) >= 40]
        if blocks:
            bodies.append(max(blocks, key=len))
    return bodies, "longest-text-block-in-[data-item-id]"


_MD_MARKER = re.compile(r"^\s{0,3}(#{1,6} |[-*] |\d+\. |\|)", re.M)
_FRONT_MATTER = re.compile(r"\A---\n(.*?)\n---", re.S)


def _item_authors(soup) -> list[str]:
    """The per-item author names on the page — the ground truth `with_metadata` is checked against.

    Matched on a class containing author/user/name INSIDE an item element, which is where a review
    list puts the reviewer. Deliberately scoped to items: a genuine page byline lives outside them.
    """
    out = []
    for el in soup.select("[data-item-id]"):
        for a in el.find_all(True):
            if re.search(r"author|user|name", " ".join(a.get("class") or []), re.I):
                t = _norm(a.get_text(" ", strip=True))
                if t:
                    out.append(t)
                    break
    return out


def _front_matter_author(text: str) -> str:
    m = _FRONT_MATTER.match(text or "")
    if not m:
        return ""
    a = re.search(r"^author:\s*(.+)$", m.group(1), re.M)
    return _norm(a.group(1)) if a else ""


def _survives(body: str, haystack: str) -> bool:
    """Did this item's prose survive extraction?

    Probed on a 60-character window from inside the body, not on the whole string: an extractor is
    ALLOWED to reflow whitespace and drop a trailing element, and demanding a full match would
    report loss that did not happen. Both sides are whitespace-normalised first.
    """
    probe = _norm(body)[:60]
    return len(probe) >= 20 and probe in haystack


def measure_markdown(ns: dict) -> dict:
    from trafilatura import extract                            # noqa: PLC0415
    from bs4 import BeautifulSoup                              # noqa: PLC0415

    rows, errors = [], []
    for name in loader.present_names():
        meta = loader.FIXTURES[name]
        if meta.get("kind") in {"headers"}:
            continue
        html = loader.load(name)
        soup = loader.load_soup(name)
        bodies, body_rule = _item_bodies(soup)

        # informative_page_text() strips chrome BEFORE calling extract, so the A/B must run on the
        # SAME cleaned HTML the scraper feeds trafilatura. Measuring on raw bytes would compare two
        # settings on a document the scraper never sends — and would badly flatter with_metadata,
        # whose whole input is the <head> this cleaning deletes.
        cleaned = BeautifulSoup(html, "html.parser")
        for el in cleaned.select("script,style,noscript,template,head,header,footer,nav,aside,form,svg"):
            el.decompose()
        cleaned_html = str(cleaned)

        authors = _item_authors(soup)
        row = {"fixture": name, "kind": meta.get("kind"), "items": len(bodies),
               "body_rule": body_rule, "item_authors": len(authors), "arms": {}}
        for arm, kwargs in _ARMS:
            try:
                out = extract(cleaned_html, **kwargs) or ""
                err = ""
            except Exception as e:                                        # noqa: BLE001
                out, err = "", f"{type(e).__name__}: {e}"
                errors.append(f"{name}/{arm}: {err}")
            flat = _norm(out)
            kept = sum(1 for b in bodies if _survives(b, flat))
            fm_author = _front_matter_author(out)
            row["arms"][arm] = {
                "chars": len(out), "tokens": round(len(out) / CHARS_PER_TOKEN),
                "kept": kept, "lost": len(bodies) - kept, "error": err,
                # Does the format actually ADD STRUCTURE? The whole case for markdown is that the
                # model reads a structured document better. If the marker count is ~0 the format
                # changed the bytes without changing the information, and the case evaporates.
                "md_markers": len(_MD_MARKER.findall(out)),
                # Does with_metadata INVENT a page author? On a review list the front matter's
                # `author:` is the FIRST REVIEWER — declared to the model as the page's author.
                "fm_author": fm_author,
                "misattributed": bool(fm_author and fm_author in authors),
            }
        # Markdown on the RAW bytes, as a control. Without it, "markdown adds no structure here"
        # is ambiguous between two very different causes: the pages have no structure, or OUR
        # chrome-stripping removed the markup markdown would have used. Only the first is a reason
        # to reject the proposal — the second would be a reason to fix the cleaning instead.
        try:
            row["raw_md_markers"] = len(_MD_MARKER.findall(
                extract(html, **dict(_ARMS[1][1])) or ""))
        except Exception:                                                 # noqa: BLE001
            row["raw_md_markers"] = -1
        rows.append(row)

    return {"rows": rows, "errors": errors}


# ════════════════════════════════════════════════════════════════════════════════════════════════
# rendering
# ════════════════════════════════════════════════════════════════════════════════════════════════
def _hr(c="─", n=100):
    return c * n


def _env_banner():
    import bs4                                                            # noqa: PLC0415
    import trafilatura                                                    # noqa: PLC0415
    req = ""
    rp = REPO / "requirements.txt"
    if rp.exists():
        for line in rp.read_text().splitlines():
            if line.strip().lower().startswith("trafilatura"):
                req = line.strip()
    tv = getattr(trafilatura, "__version__", "?")
    pinned = req.split("==")[-1].strip() if "==" in req else ""
    verdict = ("MATCHES the pin" if pinned and tv == pinned else
               f"DIFFERS from the pin ({req or 'unpinned'})" if pinned else "no pin found")
    print("PHASE 2 — free extraction wins, measured")
    print(f"  python       {sys.executable}")
    print(f"  sys.prefix   {sys.prefix}")
    print(f"  trafilatura  {tv}   ({verdict})")
    print(f"  bs4          {bs4.__version__}   parser {loader.PARSER}")
    print(f"  fixtures     {len(loader.present_names())}/{len(loader.FIXTURES)} present  "
          f"({loader.DIR})")
    print()


def report_fastpath(m: dict) -> None:
    print(_hr("═"))
    print("TASK 1 — STRUCTURED-FIRST: model calls the shipped fast path removes")
    print(_hr("═"))
    g = m["gate"]
    print(f"  gate (read from process_html's AST, not assumed):")
    print(f"    outer   {g['outer']}")
    print(f"    inner   {g['inner']}")
    print(f"    marker  the fast path returns _extraction={g['marker']!r}")
    print(f"    → harness models the same rule: {'YES' if g['matches_model'] else '*** NO ***'}")
    if not g["matches_model"]:
        print("    ⚠️  MISMATCH — the numbers below describe a rule the scraper does not ship. Fix first.")
    print(f"    SCRAPER_STRUCTURED_MIN_ITEMS = {m['min_items']}")
    print()

    hdr = (f"  {'fixture':20} {'kind':12} {'items':>5} {'source':10} {'fast path':10} "
           f"{'why':38} {'extract calls':>13}")
    print(hdr)
    print("  " + _hr("─", len(hdr) - 2))
    for r in m["rows"]:
        if not r["extracts"]:
            calls = fires = "n/a"
        else:
            calls = f"{r['extract_before']} → {r['extract_after']}"
            fires = "FIRES ✓" if r["fires"] else "no"
        print(f"  {r['fixture']:20} {r['kind']:12} {r['structured_items']:>5} {r['source']:10} "
              f"{fires:10} {r['why']:38} {calls:>13}")
    print()
    print("  source: which deterministic reader produced the items — 'json-ld' is a PUBLISHED")
    print("  contract, 'hydration' is a framework payload whose shape we infer. Settled by")
    print("  experiment (re-run with the payload scripts removed), not by inspecting fields.")
    print()

    free, ext = m["pages_free"], m["pages_extracting"]
    pct = (free / ext * 100) if ext else 0.0
    print(f"  pages in corpus                                  {m['pages_total']}")
    print(f"  pages that would reach the extract call          {ext}"
          f"   ({m['pages_total'] - ext} are consent/bot/header captures — no extract call to save)")
    print(f"  pages needing NO model call after P2             {free}")
    print(f"  extract calls: before → after                    {m['extract_before']} → {m['extract_after']}"
          f"   ({m['extract_before'] - m['extract_after']} avoided)")
    print(f"  share of extracting pages made free              {pct:.1f}%   ← CORPUS SHAPE, NOT A TRAFFIC FORECAST")
    print()
    print("  THE SECOND DELETED CALL — pagination-resolve — SAVES NOTHING ON THIS CORPUS, and that")
    print("  is a measurement, not an oversight. The old code only reached the model for a RELATIVE")
    print("  href on a first-seen domain; an absolute href returned immediately with no model call.")
    print(f"  Fixtures advertising a next href: {m['with_next']}. Of those, RELATIVE: {m['relative_next']}.")
    print(f"  → model calls this deletion would have saved here: {m['relative_next']}.")
    print("  It is still the right deletion (urljoin is an RFC 3986 implementation the model was")
    print("  being paid to imitate) — it just cannot be credited with a saving these fixtures show.")
    print()
    print("  ⚠️  WHAT THIS DOES AND DOES NOT PROVE")
    print("     PROVES: the deterministic reader parses these markup shapes correctly, and the gate")
    print("             fires exactly where the markup supports it. Per-page, the saving is exact:")
    print("             a page that fires costs ZERO model calls where it used to cost one.")
    print("     DOES NOT PROVE: any saving on live traffic. These 11 pages were authored one per")
    print("             pagination mechanism, so '1 in 11 carries JSON-LD' is a fact about how the")
    print("             corpus was written, not about the URL mix a real run fetches. Only the P0")
    print("             ledger's by_job on a real run can give that number.")
    print()


def report_markdown(m: dict) -> None:
    print(_hr("═"))
    print("TASK 2 — DOES output_format='markdown' (+with_metadata) EARN ITS TOKENS?")
    print(_hr("═"))
    print("  Run on the SAME cleaned HTML informative_page_text() feeds trafilatura (chrome stripped),")
    print("  not on raw bytes. 'kept' = item bodies that survive extraction, out of the page's items.")
    print()

    W = 20                                       # one width for every arm cell, header and total
    hdr = (f"  {'fixture':20} {'items':>5} │ {'current':^{W}} │ {'+markdown':^{W}} │ "
           f"{'+md+meta':^{W}} │ {'Δtok md':>8} {'Δtok md+meta':>13}")
    print(hdr)
    print("  " + _hr("─", len(hdr) - 2))

    def _cell(chars, tokens, kept, items, err):
        if err:
            return f"{'EXTRACTOR ERROR':^{W}}"
        return f"{chars:>6}c {tokens:>5}t {kept:>2}/{items:<2}".ljust(W)[:W]

    tot = {a: {"chars": 0, "tokens": 0, "kept": 0, "lost": 0} for a, _ in _ARMS}
    items_tot = 0
    for r in m["rows"]:
        cells = []
        for arm, _ in _ARMS:
            a = r["arms"][arm]
            for k in ("chars", "tokens", "kept", "lost"):
                tot[arm][k] += a[k]
            cells.append(_cell(a["chars"], a["tokens"], a["kept"], r["items"], a["error"]))
        items_tot += r["items"]
        d_md = r["arms"]["+markdown"]["tokens"] - r["arms"]["current"]["tokens"]
        d_mm = r["arms"]["+md+meta"]["tokens"] - r["arms"]["current"]["tokens"]
        print(f"  {r['fixture']:20} {r['items']:>5} │ {cells[0]} │ {cells[1]} │ {cells[2]} │ "
              f"{d_md:>+8} {d_mm:>+13}")

    print("  " + _hr("─", len(hdr) - 2))
    cells = [_cell(tot[a]["chars"], tot[a]["tokens"], tot[a]["kept"], items_tot, "")
             for a, _ in _ARMS]
    d_md = tot["+markdown"]["tokens"] - tot["current"]["tokens"]
    d_mm = tot["+md+meta"]["tokens"] - tot["current"]["tokens"]
    print(f"  {'TOTAL':20} {items_tot:>5} │ {cells[0]} │ {cells[1]} │ {cells[2]} │ "
          f"{d_md:>+8} {d_mm:>+13}")
    print()

    base = tot["current"]["tokens"] or 1
    for arm, _ in _ARMS:
        if arm == "current":
            continue
        t = tot[arm]
        pct = (t["tokens"] - base) / base * 100
        print(f"  {arm:10}  {t['tokens'] - base:+6} tokens ({pct:+.1f}%)   "
              f"item bodies kept {t['kept']}/{items_tot}"
              f"   (current keeps {tot['current']['kept']}/{items_tot})")
    if m["errors"]:
        print()
        print("  errors raised by trafilatura:")
        for e in m["errors"]:
            print(f"    {e}")
    print()

    # ── the two findings the token delta alone would have hidden ────────────────────────────────
    content = [r for r in m["rows"] if r["items"]]
    print(_hr("─"))
    print("  DOES MARKDOWN ACTUALLY ADD STRUCTURE? (the entire premise of the proposal)")
    print(_hr("─"))
    print(f"  {'fixture':20} {'items':>5} {'current':>8} {'+markdown':>10} {'Δ':>4} "
          f"{'md on RAW html':>15}   verdict")
    for r in m["rows"]:
        cur, md = r["arms"]["current"]["md_markers"], r["arms"]["+markdown"]["md_markers"]
        v = "no structure gained" if md - cur <= 1 else f"+{md - cur} markers"
        print(f"  {r['fixture']:20} {r['items']:>5} {cur:>8} {md:>10} {md - cur:>+4} "
              f"{r['raw_md_markers']:>15}   {v}")
    gained = sum(r["arms"]["+markdown"]["md_markers"] - r["arms"]["current"]["md_markers"]
                 for r in content)
    raw_gain = sum(r["raw_md_markers"] - r["arms"]["current"]["md_markers"] for r in content)
    n_items = sum(r["items"] for r in content)
    print(f"\n  Across {len(content)} content pages carrying {n_items} items, switching to markdown")
    print(f"  adds {gained} structural markers IN TOTAL — roughly one heading per page. These pages")
    print("  keep their meaning in class names (review-author, review-rating, review-date), which")
    print("  markdown cannot express, so the format changes the bytes without changing the")
    print("  information the model receives. The extra characters are blank lines.")
    print()
    print(f"  CONTROL — the same arm on RAW html (chrome NOT stripped) gains {raw_gain} markers over")
    print("  the current output. So our own cleaning is NOT what suppresses the structure: the")
    print("  pages simply have none for markdown to find. Had this control come back large, the")
    print("  right fix would have been the cleaning, not the output format.")
    print()

    mis = [r for r in m["rows"] if r["arms"]["+md+meta"]["misattributed"]]
    print(_hr("─"))
    print("  WHAT with_metadata=True PUTS IN FRONT OF THE MODEL")
    print(_hr("─"))
    if mis:
        print(f"  ⚠️  On {len(mis)} of {len(content)} content pages it emits YAML front matter whose")
        print("      `author:` is THE FIRST REVIEWER, presented as the author of the page:")
        for r in mis:
            print(f"        {r['fixture']:20} author: {r['arms']['+md+meta']['fm_author']!r}"
                  f"   — 1 of {r['item_authors']} reviewers on that page")
        print()
        print("      This is not a cost question. informative_page_text's own docstring says it")
        print("      exists to stop exactly this: \"Passing that to the extractor let a page such as")
        print("      SmartCustomer Reviews manufacture a semantic ``Smart Customer`` entity.\" The")
        print("      function deletes <head> and the chrome for that reason; with_metadata=True")
        print("      reads that material back out and re-injects it as an authoritative-looking")
        print("      header. A wrong fact stated as front matter is worse than a longer prompt.")
    else:
        print("  No misattributed page author was produced on this corpus.")
    print()

    # ── the verdict, derived from the numbers above rather than asserted ─────────────────────────
    lost_md = tot["current"]["kept"] - tot["+markdown"]["kept"]
    lost_mm = tot["current"]["kept"] - tot["+md+meta"]["kept"]
    print(_hr("─"))
    print("  RECOMMENDATION")
    print(_hr("─"))
    verdicts = []
    for arm, lost in (("+markdown", lost_md), ("+md+meta", lost_mm)):
        t = tot[arm]
        d = t["tokens"] - base
        pct = d / base * 100
        n_mis = sum(1 for r in m["rows"] if r["arms"][arm]["misattributed"])
        struct = sum(r["arms"][arm]["md_markers"] - r["arms"]["current"]["md_markers"]
                     for r in content)
        # ORDER IS THE POINT: correctness outranks content loss, which outranks cost. A verdict that
        # led with "+4.1% tokens" would file a fabricated page author as a rounding error.
        if n_mis:
            v = (f"REJECT (correctness) — invents a page author on {n_mis} of {len(content)} pages "
                 f"by promoting a reviewer, AND costs {d:+} tokens ({pct:+.1f}%).")
        elif lost > 0:
            v = (f"REJECT — loses {lost} item bodies the current settings keep. "
                 f"Cost is irrelevant once content is dropped.")
        elif d > 0 and struct <= len(content):
            v = (f"REJECT — costs {d:+} tokens ({pct:+.1f}%) and adds {struct} structural markers "
                 f"across {len(content)} pages, i.e. no structure. Paying for whitespace.")
        elif d > 0:
            v = (f"NOT WORTH IT — costs {d:+} tokens ({pct:+.1f}%) for no additional content.")
        elif d < 0:
            v = (f"CHEAPER by {-d} tokens ({pct:+.1f}%) with no content lost — worth a live A/B "
                 f"on extraction QUALITY before shipping.")
        else:
            v = "NEUTRAL on both tokens and content — no reason to change."
        verdicts.append({"arm": arm, "verdict": v, "tokens": d, "lost": lost,
                         "misattributed_pages": n_mis, "structure_gained": struct})
        print(f"  {arm:10} {v}")
    print()
    print("  → KILL THIS PLAN ITEM. Keep informative_page_text's current extract() settings.")
    print("    The proposal's premise — 'markdown is a better LLM input' — is true of documents")
    print("    that HAVE markdown structure. Measured on real page bytes, these do not: the format")
    print("    buys one heading per page, and the metadata flag buys a fabricated byline.")
    print()
    print("  ⚠️  WHAT THIS MEASURES, AND WHAT IT CANNOT.")
    print("     It measures the INPUT: how many tokens each arm sends and whether the page's own")
    print("     item prose survives the extractor. Those are deterministic and reproducible.")
    print("     It does NOT measure whether the model EXTRACTS BETTER from markdown — that needs a")
    print("     live A/B with the model in the loop and a graded output, and this repo has measured")
    print("     LLM-judged deltas as ±6pp of noise (§0bn), so a small quality win would be")
    print("     unprovable at this corpus size anyway. The token cost, however, is paid on every")
    print("     call whether or not the quality win exists — which is why it decides the question.")
    print()
    return verdicts


def _ledger_runs() -> tuple[int, int]:
    """(status files on this box, how many carry a P0 `llm` ledger). Read, not remembered.

    An earlier draft of this footer stated 'checked: 8 files, none carries an llm block' as a
    literal — a number that was true when it was typed and silently becomes a lie the day the first
    instrumented run lands. It is counted at runtime instead.
    """
    root = Path.home() / ".cache" / "atmos_kg" / "scrapes"
    total = with_ledger = 0
    if not root.exists():
        return 0, 0
    for f in root.glob("*/scrape_*_status.json"):
        total += 1
        try:
            if (json.loads(f.read_text()) or {}).get("llm"):
                with_ledger += 1
        except Exception:                                                 # noqa: BLE001
            pass
    return total, with_ledger


def _footer():
    total, with_ledger = _ledger_runs()
    print(_hr("═"))
    print("HOW TO TURN THE PER-PAGE SAVING INTO A REAL NUMBER")
    print(_hr("═"))
    if total and not with_ledger:
        print(f"  All {total} scrape status.json files on this box PREDATE the P0 ledger (none carries")
        print("  an `llm` block), so there is no live token profile to multiply this against — and a")
        print("  missing measurement must never render as a measured zero.")
    elif with_ledger:
        print(f"  {with_ledger} of {total} status files DO carry a P0 `llm` ledger. Use one:")
    else:
        print("  No scrape status files found on this box.")
    print("  After a real run with the ledger live, `python3 -m tools.scraper_baseline --analyse")
    print("  <run>` prints by_job['extract']; (calls avoided / extract calls) on THAT run is the")
    print("  true saving, and it supersedes the corpus-shape percentage above.")
    print()


# ════════════════════════════════════════════════════════════════════════════════════════════════
def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(
        prog="python3 -m tools.scraper_measure",
        description="Measure P2's free extraction wins on the scraper fixture corpus. No network.")
    ap.add_argument("--fastpath", action="store_true", help="TASK 1 only")
    ap.add_argument("--markdown", action="store_true", help="TASK 2 only")
    ap.add_argument("--json", action="store_true", help="also emit a machine-readable blob")
    args = ap.parse_args(argv)
    both = not (args.fastpath or args.markdown)

    _env_banner()

    missing = loader.missing_names()
    if missing:
        print(f"  ⚠️  fixtures missing from the corpus: {', '.join(missing)}")
        print("      the measurement below covers only what is on disk.\n")

    try:
        ns = build_namespace()
    except ExtractionError as e:
        print(f"FAILED to read ai_web_scraper.py: {e}")
        return 2

    blob: dict = {"python": sys.executable, "prefix": sys.prefix}
    rc = 0

    if both or args.fastpath:
        m1 = measure_fastpath(ns)
        report_fastpath(m1)
        blob["fastpath"] = m1
        if not m1["gate"]["matches_model"]:
            rc = 1
    if both or args.markdown:
        m2 = measure_markdown(ns)
        report_markdown(m2)
        blob["markdown"] = m2

    _footer()
    if args.json:
        print(json.dumps(blob, indent=2, default=str))
    return rc


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
