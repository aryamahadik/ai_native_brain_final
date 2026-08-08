"""BREADTH validation — the REAL shipped scraper over many real sites, reporting the whole chain.

    python3 tools/validate_at_scale.py --list           # the site table, no network
    python3 tools/validate_at_scale.py --robots-only    # Track G sweep: robots verdicts, no fetch
    python3 tools/validate_at_scale.py                  # the full run
    python3 tools/validate_at_scale.py --only rustblog svelte_blog
    python3 tools/validate_at_scale.py --group docs     # one shape/framework family
    python3 tools/validate_at_scale.py --report         # re-render from the last run's JSON

WHY BREADTH. The scraper's entire real-world exposure before this was **9 pages across 5 polite
sites**, and that single exposure found 13 defects — three of them severe (a model inventing dates
on a page with none, text paraphrased from nowhere on the page, a silent 15-of-46 truncation). At
that hit rate the honest conclusion is that more remain, and the way to find them is MANY SITES
LIGHTLY TOUCHED, never one site hammered. So: ~30 sites, 2-3 pages each, spread across
server-rendered / React / Vue / Svelte / static-generator markup, tables / feeds / card lists /
article indexes, several regions and languages, and several scales.

WHAT IT REPORTS, per page, because the failures this rebuild keeps finding live BETWEEN the stages
rather than inside one:

    robots → tier (cheap | browser | bypass | wayback | refused) → consent → exhaust
          → extraction reader → items → build_signals → KG rows

plus the four run receipts (`llm`, `dedup`, `exhaust`, `clearance`) and the grounding receipt.

HOW IT OBSERVES WITHOUT OWNING ANYTHING. This file may not edit `ai_web_scraper.py`,
`scraper_extract.py` or `server.py`, and it does not need to. Three observation wrappers are
installed around real functions and every one of them CALLS THROUGH and returns the real value:

  · `process_html`  — keeps the exact HTML the pipeline saw, per URL. Without it the HTML is gone
                      by the time the run ends (`scrape_and_extract` hands `process_html` a string
                      and never stores it), and a grounding verdict with nothing to check against
                      cannot be audited — which is the single most important question here, because
                      a grounding FALSE POSITIVE silently deletes real content.
  · `ground_items`  — keeps (items_in, items_out) per page. The dropped items exist nowhere else:
                      the shipped code logs three of them, truncated to 70 chars, and returns only
                      what it kept. To ask "was that drop right?" the harness needs the whole item.
  · `_exhaust.exhaust` — keeps the per-page receipt. The run ledger aggregates; a per-page `capped`
                      is what tells you WHICH list was truncated.

⚠️ WRAPPERS ARE OBSERVATION ONLY. None of them changes an argument, a return value or an ordering.
If any wrapper ever alters behaviour, every number below stops describing the shipped pipeline and
becomes a description of this file. `--no-wrap` runs with all three removed so the two can be
compared.

CONDUCT — not negotiable, and each line is a constraint from CLAUDE.md §0ca / docs/SCRAPER_REBUILD.md:

  · `SCRAPER_ROBOTS` stays **ON**. A robots refusal is a SUCCESSFUL Track G result — recorded and
    moved past. It is never disabled to obtain a number (C8: a fail-closed control is satisfied,
    never weakened).
  · `NET_GUARD_ALLOW_PRIVATE` is actively deleted from the environment (C5).
  · Crawl-delay is honoured — by the pipeline itself (`_robots_gate` → `crawl_delay_wait`), plus an
    inter-site pause here so a run does not become a burst.
  · Sites are public documentation, open-source projects, public reference/catalogue data,
    government/open data and public blogs. Nothing behind a login or a paywall, nothing holding
    personal data. No residential proxies — explicitly out of scope.
  · Spend is bounded by `SCRAPER_MAX_RUN_USD` per run and reported from the ledger, never estimated
    (C10/C19: a synthetic number and a measured number must not be written in the same voice).

⚠️ EVERY MODULE-LEVEL KNOB MUST BE SET BEFORE `import ai_web_scraper`. `SCRAPER_MAX_RUN_USD`,
`SCRAPER_WORKERS`, `SCRAPER_DRIVER` and ~20 others are read at import time (`ai_web_scraper.py:184`
and around it), so setting them after the import is a silent no-op — the run reports the DEFAULT it
was going to use anyway, which reads exactly like a knob that had no effect.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import sys
import time
import traceback
from collections import Counter, defaultdict
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# ── environment, BEFORE the import (see the warning above) ────────────────────────────────────────
os.environ.setdefault("SCRAPER_ROBOTS", "1")            # Track G stays on. Never disabled for a result.
os.environ.setdefault("SCRAPER_MAX_RUN_USD", "0.05")    # per-SITE ceiling; the ledger resets per run
os.environ.setdefault("SCRAPER_WORKERS", "1")           # one page at a time → clean log attribution
os.environ.pop("NET_GUARD_ALLOW_PRIVATE", None)         # C5, always
os.environ.setdefault("SCRAPER_IDENTIFY", "1")          # identify ourselves in the UA where supported

OUT_DIR = Path(os.getenv("VALIDATE_OUT") or (
    "/private/tmp/claude-501/-Users-aryamahadik-Documents-final-ai-brain/"
    "369df64a-c0dc-48e6-9411-f6c66ab0c51e/scratchpad/atscale"))


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# THE SITE TABLE
#
# `group` is the DIMENSION each site is here to cover, so a gap in the results is legible as "no
# Vue page was reached" rather than as a smaller number. `pages` is 2 or 3 everywhere: breadth is
# the point, and a third page of one site is worth less than a first page of another.
#
# A few entries are expected to be REFUSED by robots. They are deliberate — a refusal exercises
# Track G on real robots.txt, which no fixture can do, and it costs one HTTP request.
# ─────────────────────────────────────────────────────────────────────────────────────────────────
SITES = [
    # ── sandboxes built for scraping: ground truth is knowable by hand ───────────────────────────
    ("books_catalogue",  "https://books.toscrape.com/catalogue/page-1.html",
     "books for sale with their titles, prices and star ratings", 3, "sandbox/card-grid"),
    ("quotes_list",      "https://quotes.toscrape.com/page/1/",
     "quotations with their author and tags", 3, "sandbox/list"),
    ("quotes_js",        "https://quotes.toscrape.com/js/page/1/",
     "quotations with their author and tags", 2, "sandbox/js-rendered"),
    ("scrapethissite",   "https://www.scrapethissite.com/pages/simple/",
     "countries with their capital, population and area", 2, "sandbox/table"),
    ("webscraper_io",    "https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops",
     "laptops for sale with their names, prices and review counts", 2, "sandbox/ecommerce"),

    # ── static site generators: the long tail of the real web ────────────────────────────────────
    ("rust_blog",        "https://blog.rust-lang.org/",
     "Rust project blog posts with their titles and publication dates", 2, "ssg/blog-index"),
    ("go_blog",          "https://go.dev/blog/all",
     "Go blog posts with their titles, authors and dates", 2, "ssg/blog-index"),
    ("svelte_blog",      "https://svelte.dev/blog",
     "Svelte blog posts with their titles and publication dates", 2, "svelte/blog-index"),
    ("astro_blog",       "https://astro.build/blog/",
     "Astro blog posts with their titles and publication dates", 2, "astro/blog-index"),
    ("nextjs_blog",      "https://nextjs.org/blog",
     "Next.js blog posts with their titles, authors and dates", 2, "next/blog-index"),
    ("nuxt_blog",        "https://nuxt.com/blog",
     "Nuxt blog posts with their titles and publication dates", 2, "vue-nuxt/blog-index"),
    ("vuejs_blog",       "https://blog.vuejs.org/",
     "Vue blog posts with their titles and publication dates", 2, "vue/blog-index"),

    # ── reference / catalogue: tables, registries, specifications ────────────────────────────────
    ("iana_root_db",     "https://www.iana.org/domains/root/db",
     "top-level domains with their type and sponsoring organisation", 2, "reference/big-table"),
    ("iana_status",      "https://www.iana.org/assignments/http-status-codes/http-status-codes.xhtml",
     "HTTP status codes with their description and defining reference", 2, "reference/table"),
    ("w3c_tr",           "https://www.w3.org/TR/",
     "W3C technical reports with their titles and publication dates", 2, "reference/long-index"),
    ("python_peps",      "https://peps.python.org/",
     "Python enhancement proposals with their number, title and author", 2, "reference/index"),
    ("python_glossary",  "https://docs.python.org/3/glossary.html",
     "Python glossary terms with their definitions", 2, "docs/definition-list"),
    ("mdn_http_status",  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status",
     "HTTP response status codes with their meaning", 2, "docs/react-spa"),

    # ── aggregators and feeds: dense link lists, the shape a "news index" really is ──────────────
    ("hn_front",         "https://news.ycombinator.com/news",
     "Hacker News front page story titles, points and comment counts", 2, "aggregator/dense-list"),
    ("lobsters",         "https://lobste.rs/",
     "Lobsters stories with their titles, tags and comment counts", 2, "aggregator/dense-list"),
    ("sourcehut_lists",  "https://lists.sr.ht/",
     "public mailing lists with their names and descriptions", 2, "aggregator/list"),

    # ── open data / government: the public-interest end, and a different HTML culture ────────────
    ("gov_uk_search",    "https://www.gov.uk/search/news-and-communications",
     "UK government news and communications with their titles and dates", 2, "gov/search-index"),
    ("data_gov_uk",      "https://www.data.gov.uk/search",
     "published datasets with their titles and publishing organisation", 2, "gov/search-index"),
    ("nasa_news",        "https://science.nasa.gov/blogs/",
     "NASA science blog posts with their titles and dates", 2, "gov/react-index"),
    ("ecb_press",        "https://www.ecb.europa.eu/press/pr/html/index.en.html",
     "European Central Bank press releases with their titles and dates", 2, "gov-eu/press-index"),

    # ── non-English / other regions: different markup conventions and date formats ───────────────
    ("wikipedia_de",     "https://de.wikipedia.org/wiki/Liste_der_Staaten_der_Erde",
     "countries with their capital and population", 2, "wiki/de/big-table"),
    ("wikipedia_ja",     "https://ja.wikipedia.org/wiki/%E5%9B%BD%E3%81%AE%E4%B8%80%E8%A6%A7",
     "countries listed with their names", 2, "wiki/ja/list"),
    ("python_es_docs",   "https://docs.python.org/es/3/tutorial/index.html",
     "tutorial chapters with their titles", 2, "docs/es"),
    ("wikinews_fr",      "https://fr.wikinews.org/wiki/Accueil",
     "news articles with their titles and dates", 2, "wiki/fr/news"),

    # ── package / project registries: React and Ember apps over an API ───────────────────────────
    ("crates_io",        "https://crates.io/crates?sort=downloads",
     "Rust crates with their names, descriptions and download counts", 2, "ember/spa-list"),
    ("hf_datasets",      "https://huggingface.co/datasets",
     "datasets with their names and download counts", 2, "react/spa-list"),
    ("pypi_index",       "https://pypi.org/search/?q=json",
     "Python packages with their names and summaries", 2, "registry/search"),

    # ── expected robots refusals: Track G on real robots.txt, one request each ───────────────────
    ("gh_search_refuse", "https://github.com/search?q=scraper",
     "repositories matching a search", 1, "trackG/expect-refusal"),
    ("so_tagged_refuse", "https://stackoverflow.com/questions/tagged/python",
     "questions with their titles and vote counts", 1, "trackG/expect-refusal"),
]

GROUPS = sorted({s[4].split("/")[0] for s in SITES})


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# observation wrappers — call through, never alter
# ─────────────────────────────────────────────────────────────────────────────────────────────────
class Observer:
    """Records what the pipeline saw. Every wrapper returns the real value, unmodified."""

    def __init__(self):
        self.html_by_url: dict[str, str] = {}      # url → the exact HTML process_html received
        self.ground_calls: list[dict] = []         # {n_in, n_out, dropped:[item], nulled:[item]}
        self.exhaust_pages: list[dict] = []        # per-page exhaust receipts
        self._orig = {}

    def install(self, S, EX):
        real_process = S.process_html
        real_ground = S.ground_items
        self._orig["process_html"] = real_process
        self._orig["ground_items"] = real_ground

        def process_html(html, current_url="", *a, **kw):
            if current_url:
                self.html_by_url[current_url] = html
            return real_process(html, current_url, *a, **kw)

        def ground_items(items, index, domain=""):
            before = list(items) if isinstance(items, list) else []
            out = real_ground(items, index, domain)
            kept_ids = {id(x) for x in (out or [])}
            dropped = [x for x in before if id(x) not in kept_ids]
            self.ground_calls.append({
                "domain": domain, "n_in": len(before), "n_out": len(out or []),
                "index_chars": (index or {}).get("chars"),
                "index_tokens": len((index or {}).get("tokens") or ()),
                "dropped": [x for x in dropped if isinstance(x, dict)],
                # the shipped code nulls IN PLACE, so `before` now carries the verdict too
                "nulled": [x for x in before
                           if isinstance(x, dict) and x.get("_date_grounded") is False],
                "kept": [x for x in (out or []) if isinstance(x, dict)],
            })
            return out

        S.process_html = process_html
        S.ground_items = ground_items

        if EX is not None:
            real_exhaust = EX.exhaust
            self._orig["exhaust"] = real_exhaust

            async def exhaust(driver, *a, **kw):
                r = await real_exhaust(driver, *a, **kw)
                try:
                    self.exhaust_pages.append(dict(r) if isinstance(r, dict) else {"raw": str(r)})
                except Exception:                                       # noqa: BLE001
                    pass
                return r

            EX.exhaust = exhaust

    def restore(self, S, EX):
        if "process_html" in self._orig:
            S.process_html = self._orig["process_html"]
        if "ground_items" in self._orig:
            S.ground_items = self._orig["ground_items"]
        if EX is not None and "exhaust" in self._orig:
            EX.exhaust = self._orig["exhaust"]

    def reset_page_state(self):
        self.ground_calls.clear()
        self.exhaust_pages.clear()
        self.html_by_url.clear()


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# log capture — the tier decision is only ever stated in a log line
# ─────────────────────────────────────────────────────────────────────────────────────────────────
class LogTap(logging.Handler):
    def __init__(self):
        super().__init__(logging.INFO)
        self.lines: list[str] = []

    def emit(self, record):
        try:
            self.lines.append(record.getMessage())
        except Exception:                                               # noqa: BLE001
            pass


_MARK_PAGE = re.compile(r"🌐 Processing: (\S+)")
_MARK_BYPASS = re.compile(r"🔓 Attempting bypass for: (\S+)")


def segment_log(lines: list[str]) -> list[tuple[str, list[str]]]:
    """Split the run log into per-page segments keyed on the URL the pipeline announced."""
    segs, cur_url, cur = [], None, []
    for ln in lines:
        m = _MARK_PAGE.search(ln) or _MARK_BYPASS.search(ln)
        if m:
            if cur_url is not None:
                segs.append((cur_url, cur))
            cur_url, cur = m.group(1), []
        cur.append(ln)
    if cur_url is not None:
        segs.append((cur_url, cur))
    return segs


def tier_of(seg: list[str]) -> str:
    """Which fetch tier served this page. Order matters: a refusal outranks everything after it."""
    blob = "\n".join(seg)
    if "🤖 robots.txt: skipping" in blob:
        return "robots-refused"
    if "🚫 SSRF:" in blob:
        return "ssrf-refused"
    if "Served from the Wayback Machine" in blob:
        return "wayback"
    if "⚡ Cheap tier:" in blob:
        return "cheap"
    if "🔓 Attempting bypass" in blob:
        return "bypass"
    if "Navigating →" in blob or "HTML fetched" in blob:
        return "browser"
    return "unknown"


def flags_of(seg: list[str]) -> dict:
    blob = "\n".join(seg)
    return {
        "consent": "🍪 Consent wall dismissed" in blob,
        "clearance_earned": "🔑 Clearance earned" in blob,
        "crawl_delay_waited": "Crawl-delay" in blob,
        "deterministic_log": "⚡ Deterministic" in blob,
        "grounding_dropped_log": "🚫" in blob and "NOT SUPPORTED by" in blob,
        "dates_nulled_log": "🗓️" in blob,
        "dedup_dropped_log": "🧬" in blob,
        "blocked": "BLOCKED" in blob,
        "duplicate_page": "🔁 Duplicate page content" in blob,
        # ⚠️ PER-PAGE, not per-run. The ledger's `cache_hits` is a SITE total, so a mixed site
        # (one fresh model page + one replayed) reports one number and neither page can be named.
        # A replayed page still counts as a MODEL page and its $0.00 is not a deterministic read
        # (C10) — run #2 had 3 of these and could not say which.
        "cache_hit": "⚡ Content cache HIT" in blob,
    }


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# reader-side field payload — the hop that died silently once already
#
# `_p7c_item` dropped the readers' per-item `fields`, and `build_signals` did not carry what
# survived into `structured_fields.item_fields`. Both are fixed but neither has ever run against a
# live site. The ONLY check that matters is the WHOLE hop: a payload present in the run file and
# absent from the signal is the same defect wearing a success message.
# ─────────────────────────────────────────────────────────────────────────────────────────────────
_FIELD_KEYS_OF_INTEREST = ("author", "price", "availability", "rating", "summary", "date")


def field_stats_for_items(items: list) -> dict:
    """What the run file's items carry under `fields`, and whether any of them is the wrong shape."""
    n = with_fields = 0
    bad_shape = []
    keys = Counter()
    for it in items:
        if not isinstance(it, dict):
            continue
        n += 1
        f = it.get("fields")
        if isinstance(f, dict):
            if f:
                with_fields += 1
                for k in f:
                    keys[str(k)[:40]] += 1
        elif f is not None:
            # item 3 of the brief: a non-dict must normalise to None, never survive as a list/str/
            # int/bool. An item whose SHAPE varies by which reader produced it is a latent bug.
            bad_shape.append({"type": type(f).__name__, "value": str(f)[:80]})
    return {"items": n, "with_fields": with_fields, "bad_shape": bad_shape,
            "keys": dict(keys.most_common(12))}


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# the run
# ─────────────────────────────────────────────────────────────────────────────────────────────────
async def run_site(S, EX, POL, BS, obs, label, url, query, pages, shape, *, wrap=True):
    """One site. Returns a record with the whole chain, per page."""
    rec = {"label": label, "seed": url, "query": query, "max_pages": pages, "shape": shape}

    # robots recorded INDEPENDENTLY of the crawl, so the report can state Track G's verdict even
    # when the crawl then fails for an unrelated reason.
    try:
        allowed, why = POL.robots_allowed(url, S.current_user_agent())
        rec["robots"] = {"allowed": allowed, "why": why}
    except Exception as e:                                              # noqa: BLE001
        rec["robots"] = {"allowed": None, "why": f"probe error {type(e).__name__}: {e}"}

    tap = LogTap()
    root = logging.getLogger()
    root.addHandler(tap)
    obs.reset_page_state()

    out_name = f"atscale_{label}.json"
    t0 = time.time()
    err = None
    res = None
    try:
        await S._reset_driver()
        res = await S.scrape_multiple_urls_to_file(
            urls=[url], output_filename=out_name, query=query,
            use_filters=False,               # sites are hand-chosen; no AI URL filter, no search spend
            max_pages=pages, search_query=query,
        )
    except Exception as e:                                              # noqa: BLE001
        err = f"{type(e).__name__}: {e}"
        rec["traceback"] = traceback.format_exc()[-4000:]
    finally:
        root.removeHandler(tap)

    rec["seconds"] = round(time.time() - t0, 1)
    rec["error"] = err
    rec["run"] = res

    # ── the output + status files the pipeline wrote (repo root — cleaned up later) ──────────────
    out_path = REPO / out_name
    status_path = REPO / out_name.replace(".json", "_status.json")
    pages_json = []
    try:
        pages_json = json.loads(out_path.read_text(encoding="utf-8"))
    except Exception:                                                   # noqa: BLE001
        pass
    try:
        rec["status"] = json.loads(status_path.read_text(encoding="utf-8"))
    except Exception:                                                   # noqa: BLE001
        rec["status"] = {}
    rec["_files"] = [str(out_path), str(status_path)]

    # ── build_signals: the real consumer, run on the real page records ───────────────────────────
    try:
        sigs = BS.build_signals(pages_json, scrape_id=f"atscale_{label}", query=query)
    except Exception as e:                                              # noqa: BLE001
        sigs = []
        rec["build_signals_error"] = f"{type(e).__name__}: {e}"
    rec["signals"] = len(sigs)
    rec["signal_samples"] = [
        {"text": s["normalized_text"][:400], "stream": s["stream"],
         "title": s["structured_fields"].get("source_item_title"),
         "date": s["structured_fields"].get("date"),
         "rating": s["structured_fields"].get("rating"),
         "item_fields": s["structured_fields"].get("item_fields")}
        for s in sigs[:4]
    ]
    # ── the field hop, measured on the WHOLE signal list, not a sample ───────────────────────────
    sig_keys = Counter()
    n_sig_fields = 0
    for s in sigs:
        f = (s.get("structured_fields") or {}).get("item_fields")
        if isinstance(f, dict) and f:
            n_sig_fields += 1
            for k in f:
                sig_keys[str(k)[:40]] += 1
    rec["signals_with_item_fields"] = n_sig_fields
    rec["signal_field_keys"] = dict(sig_keys.most_common(12))
    rec["signal_field_sample"] = next(
        ({"title": s["structured_fields"].get("source_item_title"),
          "item_fields": s["structured_fields"]["item_fields"]}
         for s in sigs
         if isinstance((s.get("structured_fields") or {}).get("item_fields"), dict)
         and s["structured_fields"]["item_fields"]), None)
    # thin items: a bare title is a weak KG signal, and `normalized_text` IS the semantic input
    _tl = [len(s["normalized_text"]) for s in sigs]
    rec["signal_text_len"] = {"n": len(_tl), "thin40": sum(1 for x in _tl if x <= 40),
                              "median": sorted(_tl)[len(_tl) // 2] if _tl else None}

    # ── per-page chain ───────────────────────────────────────────────────────────────────────────
    segs = dict(segment_log(tap.lines))
    page_rows = []
    for pg in pages_json:
        purl = pg.get("url", "")
        data = pg.get("data") or {}
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except Exception:                                           # noqa: BLE001
                data = {}
        items = data.get("items") or []
        seg = segs.get(purl, [])
        html = obs.html_by_url.get(purl, "")
        n_sig = sum(1 for s in sigs if s["structured_fields"].get("source_url", "").rstrip("/")
                    == purl.rstrip("/").split("#")[0])
        page_rows.append({
            "url": purl,
            "index": pg.get("index"),
            "bypassed": bool(pg.get("bypassed")),
            "tier": tier_of(seg) if seg else ("bypass" if pg.get("bypassed") else "unknown"),
            **flags_of(seg),
            "reader": data.get("_reader"),
            "extraction": data.get("_extraction"),
            "grounded": data.get("_grounded"),
            "page_type": data.get("page_type"),
            "items": len(items),
            "signals": n_sig,
            "html_chars": len(html),
            "pagination": (data.get("pagination") or {}).get("type"),
            # N4's two separate facts. `_reader_declines` on its own is the ladder working;
            # `_reader_over_cap` is a knowable LOSS and must make the page `capped`.
            "reader_declines": data.get("_reader_declines") or [],
            "reader_over_cap": data.get("_reader_over_cap"),
            "reader_partial": data.get("_reader_partial"),
            "fields": field_stats_for_items(items),
            "item_samples": [
                {"title": (it.get("title") or "")[:120] if isinstance(it, dict) else None,
                 "text": (it.get("text") or "")[:500] if isinstance(it, dict) else str(it)[:200],
                 "date": it.get("date") if isinstance(it, dict) else None,
                 "rating": it.get("rating") if isinstance(it, dict) else None,
                 "type": it.get("type") if isinstance(it, dict) else None,
                 "grounding": it.get("_grounding") if isinstance(it, dict) else None}
                for it in items[:6]
            ],
        })
    rec["pages"] = page_rows

    # ── the grounding audit: replay every drop against the page the pipeline actually held ───────
    rec["grounding_audit"] = audit_grounding(S, obs, page_rows)

    # ── truncation honesty: what the DOM held vs what came out ───────────────────────────────────
    rec["exhaust_pages"] = obs.exhaust_pages[:]
    rec["log_tail"] = tap.lines[-40:]

    # ⚠️ PERSIST THE PIPELINE'S OWN DOM. The ground-truth instrument counted a page's records with
    # a plain httpx GET, and on a JS-rendered page (quotes.toscrape.com/js) that returns the SHELL —
    # `dom_truth 0` against 10 real extracted items, i.e. the instrument reporting a WIN as a loss.
    # Five URLs read 0 that way in run #2. Counting the truth on the bytes the pipeline actually
    # parsed removes the whole class, and costs no extra request.
    dom_dir = OUT_DIR / "dom"
    dom_dir.mkdir(parents=True, exist_ok=True)
    saved = {}
    for i, (u, h) in enumerate(obs.html_by_url.items()):
        f = dom_dir / f"{label}_{i}.html"
        try:
            f.write_text(h, encoding="utf-8")
            saved[u] = str(f)
        except Exception:                                               # noqa: BLE001
            pass
    rec["dom_files"] = saved
    return rec, pages_json


def audit_grounding(S, obs, page_rows) -> dict:
    """For every item grounding DROPPED, decide independently whether the page really lacks it.

    The verdict the harness reports is NOT the pipeline's own coverage number (that would be
    circular). It re-derives two things from the page's raw text:

      · `verbatim`  — is the item's text a literal substring of the page's visible text, modulo
                      whitespace? If yes, the drop is a FALSE POSITIVE and real content was deleted.
      · `long_run`  — does a run of `_FP_MIN_RUN` consecutive words appear verbatim on the page?

    ⚠️ THIS CHECKER WAS WRONG TWICE, IN THE SAME DIRECTION, AND BOTH CORRECTIONS ARE THE POINT.

    FIRST it used a 6-word run. On blog.rust-lang.org the model writes "The Rust team is **enabling
    the next iteration of the** borrow checker on nightly. This new iteration…" — the matched
    6-gram is lifted WHOLE from the post's own HEADLINE and everything after it is invented. A
    6-word window is reachable by a title-lift, so it convicted grounding of two drops grounding
    got RIGHT.

    RAISED TO 12, IT WAS STILL WRONG. On science.nasa.gov the model emits a HYBRID: a genuine
    20-word verbatim opening lifted from the page's own excerpt, then a continuation that is not on
    the page at all. Recomputing the SHIPPED rule on the live page gives 0.655 / 0.839 / 0.781 with
    real missing content words ('collecting', 'scientists', 'boundary', 'magnetic', 'barrier') — so
    those drops were defensible and the "proven false positive" was mine, not grounding's.

    So a long opening run proves the OPENING is quoted and nothing more. An item is only shown to
    be the page's when BOTH ENDS are — hence the tail check below. A checker that looks only at the
    head of a hybrid will exonerate every hybrid there is.

    Both tests remain conservative by construction: they can prove a drop WRONG and cannot prove
    one right. `false_positive` is a fact, everything else is `unproven` (C10), and the matched
    n-gram is recorded so no verdict here has to be taken on trust.
    """
    res = {"pages_checked": 0, "items_dropped": 0, "false_positives": [], "confirmed_drops": [],
           "dates_nulled": 0, "date_false_positives": [], "date_unproven": []}
    if not obs.ground_calls:
        return res

    # index the recorded HTML by nothing more than order: ground_items is called once per model
    # page, in the same order process_html ran.
    model_pages = [p for p in page_rows if p.get("reader") == "model"]
    for i, call in enumerate(obs.ground_calls):
        res["pages_checked"] += 1
        purl = model_pages[i]["url"] if i < len(model_pages) else None
        html = obs.html_by_url.get(purl or "", "")
        if not html:
            continue
        vis = re.sub(r"\s+", " ", S.get_visible_text(html)).strip()
        vis_low = vis.lower()

        for it in call["dropped"]:
            res["items_dropped"] += 1
            txt = re.sub(r"\s+", " ", str(it.get("text") or "")).strip()
            if not txt:
                continue
            words = txt.split()
            verbatim = txt.lower() in vis_low
            matched = ""
            for j in range(0, max(1, len(words) - _FP_MIN_RUN + 1)):
                g = " ".join(words[j:j + _FP_MIN_RUN])
                if g.lower() in vis_low:
                    matched = g
                    break
            # THE TAIL, which is what separates a quotation from a hybrid. A model that lifts a
            # real opening and then invents a continuation satisfies any head-only test.
            tail = " ".join(words[-_FP_TAIL_RUN:])
            tail_ok = len(words) <= _FP_TAIL_RUN or tail.lower() in vis_low
            entry = {"url": purl, "coverage": it.get("_grounding"), "words": len(words),
                     "verbatim": verbatim, "matched_ngram": matched, "tail_supported": tail_ok,
                     "text": txt[:300], "title": (it.get("title") or "")[:120]}
            (res["false_positives"] if (verbatim or (matched and tail_ok))
             else res["confirmed_drops"]).append(entry)

        for it in call["nulled"]:
            res["dates_nulled"] += 1
            # `date` was nulled in place, so the ORIGINAL value is gone. What can still be checked
            # is the honest half: does the page carry ANY date at all? If it does not, nulling was
            # certainly right; if it does, the verdict is unproven from here.
            has_any_date = bool(re.search(r"\b(19|20)\d{2}\b", vis))
            (res["date_unproven"] if has_any_date else res["date_false_positives"]).append({
                "url": purl, "title": (it.get("title") or "")[:120],
                "text": re.sub(r"\s+", " ", str(it.get("text") or ""))[:200],
                "page_has_a_year": has_any_date,
            })
    return res


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# reporting
# ─────────────────────────────────────────────────────────────────────────────────────────────────
def render(records: list[dict]) -> str:
    L = []
    add = L.append

    add("# Breadth validation — the real pipeline over real sites\n")

    # ── the chain table ──────────────────────────────────────────────────────────────────────────
    add("## Per-site chain\n")
    add("| site | shape | robots | pages | tier(s) | consent | exh | reader(s) | items | signals | $ | cache |")
    add("|---|---|---|---|---|---|---|---|---|---|---|---|")
    cache_hits = cache_saved = 0.0
    for r in records:
        rb = r.get("robots") or {}
        rbs = {True: "allow", False: "**REFUSE**", None: "?"}[rb.get("allowed")]
        pgs = r.get("pages") or []
        tiers = "+".join(sorted({p["tier"] for p in pgs})) or "-"
        readers = "+".join(sorted({str(p.get("reader")) for p in pgs})) or "-"
        consent = sum(1 for p in pgs if p.get("consent"))
        exh = sum(1 for e in (r.get("exhaust_pages") or []) if e.get("steps"))
        led = ((r.get("run") or {}).get("llm") or {})
        usd = led.get("usd", 0.0)
        # ⚠️ CACHE HITS MAKE $0.00 MEAN TWO DIFFERENT THINGS (C10). A page read deterministically
        # and a page whose MODEL answer was replayed from the extraction cache both bill zero, and
        # they are not the same event: the second one still ran the model, once, on some earlier
        # run. Reported beside the spend so the number cannot be misread as "this shape is free".
        ch = led.get("cache_hits", 0) or 0
        cache_hits += ch
        cache_saved += led.get("usd_saved", 0.0) or 0.0
        items = sum(p["items"] for p in pgs)
        add(f"| {r['label']} | {r['shape']} | {rbs} | {len(pgs)}/{r['max_pages']} | {tiers} | "
            f"{consent or '-'} | {exh or '-'} | {readers} | {items} | {r.get('signals', 0)} | "
            f"{usd:.4f} | {ch or '-'} |")
    add(f"\n**Spend actually billed: ${sum(((r.get('run') or {}).get('llm') or {}).get('usd', 0.0) for r in records):.4f}** "
        f"— plus {int(cache_hits)} extraction-cache hit(s) worth ${cache_saved:.4f} that a cold "
        f"run would have paid. A cached model page still counts as a MODEL page below.")
    served = [(r["label"], p["url"]) for r in records for p in (r.get("pages") or [])
              if p.get("cache_hit")]
    add(f"\n**Cache-served pages ({len(served)})** — a replayed model answer, NOT a deterministic "
        f"read; its $0.00 must not be counted as a free shape (C10):")
    for lbl, u in served:
        add(f"- `{lbl}` {u}")
    if not served:
        add("- none: every model page in this run was a fresh call.")

    # ── the deterministic ratio, per reader ──────────────────────────────────────────────────────
    add("\n## Deterministic ratio, per reader\n")
    readers = Counter()
    for r in records:
        for p in r.get("pages") or []:
            readers[str(p.get("reader"))] += 1
    tot = sum(readers.values())
    det = sum(v for k, v in readers.items() if k not in ("model", "None"))
    add(f"**{det}/{tot} pages read deterministically"
        f"{f' ({det / tot:.0%})' if tot else ''}** — the model was called on {readers.get('model', 0)}.\n")
    add("| reader | pages | share |")
    add("|---|---|---|")
    for k, v in readers.most_common():
        add(f"| {k} | {v} | {v / tot:.0%} |" if tot else f"| {k} | {v} | - |")

    # ── grounding ────────────────────────────────────────────────────────────────────────────────
    add("\n## Grounding\n")
    fp = [e for r in records for e in (r.get("grounding_audit") or {}).get("false_positives", [])]
    cd = [e for r in records for e in (r.get("grounding_audit") or {}).get("confirmed_drops", [])]
    dfp = [e for r in records
           for e in (r.get("grounding_audit") or {}).get("date_false_positives", [])]
    add(f"- items dropped as unsupported: **{len(fp) + len(cd)}**")
    add(f"- of those, **PROVEN FALSE POSITIVES** (a {_FP_MIN_RUN}-word run or the whole text is "
        f"literally on the page): **{len(fp)}**")
    add(f"- drops this audit could not overturn: {len(cd)}")
    add(f"- dates nulled on a page carrying no year at all (certainly right): {len(dfp)}")
    if fp:
        add("\n### False positives — real content deleted\n")
        for e in fp[:12]:
            # ⚠️ `matched_ngram` post-dates the run-length correction described in
            # audit_grounding, so a records.json written before it has no such key. Tolerated
            # rather than assumed: a KeyError here would lose the whole report over a field that
            # is evidence, not a verdict.
            ng = e.get("matched_ngram")
            add(f"- `{e['url']}` coverage {e['coverage']} over {e['words']} words, "
                f"verbatim={e['verbatim']}"
                + (f", matched `{ng[:80]}`" if ng else " (run length not recorded — pre-fix row)")
                + f"\n  > {e['text'][:220]}")

    # ── the field hop, END TO END ────────────────────────────────────────────────────────────────
    # ⚠️ THE RUN FILE IS NOT THE FINISH LINE. `fields` reaching `atscale_<site>.json` and
    # `structured_fields.item_fields` reaching the graph are two facts, and the second is where the
    # payload died last time. A site with items carrying fields and ZERO signals carrying them is
    # the defect reproducing, not a smaller number.
    add("\n## Field payload — reader `fields` → run file → `structured_fields.item_fields`\n")
    add("| site | reader(s) | items | items w/ fields | signals | signals w/ item_fields | hop | keys |")
    add("|---|---|---|---|---|---|---|---|")
    hop_dead = []
    tot_items = tot_if = tot_sf = 0
    for r in records:
        pgs = r.get("pages") or []
        if not pgs:
            continue
        it_n = sum((p.get("fields") or {}).get("items", 0) for p in pgs)
        it_f = sum((p.get("fields") or {}).get("with_fields", 0) for p in pgs)
        sf = r.get("signals_with_item_fields", 0)
        tot_items += it_n
        tot_if += it_f
        tot_sf += sf
        if not it_f and not sf:
            continue                       # nothing to carry — not a hop failure, just no payload
        hop = "ok" if sf else "**DEAD**"
        if not sf:
            hop_dead.append(r["label"])
        readers = "+".join(sorted({str(p.get("reader")) for p in pgs}))
        keys = ", ".join(list((r.get("signal_field_keys") or {}))[:5]) or "-"
        add(f"| {r['label']} | {readers} | {it_n} | {it_f} | {r.get('signals', 0)} | {sf} | {hop} | {keys} |")
    add(f"\n**{tot_if}/{tot_items} extracted items carry a `fields` payload; "
        f"{tot_sf} signal(s) carry `item_fields`.**")
    if hop_dead:
        add(f"\n⚠️ **THE HOP IS DEAD ON: {', '.join(hop_dead)}** — the payload reached the run file "
            f"and NOT the graph, which is exactly where it died before.")

    # a non-dict `fields` must normalise to None, never survive
    bad = [(r["label"], p["url"], b) for r in records for p in (r.get("pages") or [])
           for b in ((p.get("fields") or {}).get("bad_shape") or [])]
    add(f"\n**Items carrying a non-dict `fields` (list/str/int/bool): {len(bad)}** — "
        + ("none, so an item's shape no longer varies by reader." if not bad else "SHAPE VARIES:"))
    for lbl, u, b in bad[:10]:
        add(f"- `{lbl}` {u} → `{b['type']}` {b['value']}")

    # ── thin items ───────────────────────────────────────────────────────────────────────────────
    thin = sum(r.get("signal_text_len", {}).get("thin40", 0) or 0 for r in records)
    ntxt = sum(r.get("signal_text_len", {}).get("n", 0) or 0 for r in records)
    add(f"\n## Thin items — `normalized_text` <= 40 chars (the KG's semantic input)\n")
    add(f"**{thin}/{ntxt} ({thin / ntxt:.1%} )** of signals carry 40 characters or fewer."
        if ntxt else "no signals")

    # ── partial reads ────────────────────────────────────────────────────────────────────────────
    add("\n## Reader declines and partial reads\n")
    add("| site | page | declines | informative? | over_cap | partial | items |")
    add("|---|---|---|---|---|---|---|")
    _dec_rows = 0
    _low = re.compile(r"^only \d+ item")
    for r in records:
        for p in r.get("pages") or []:
            d = p.get("reader_declines") or []
            if not d and p.get("reader_over_cap") is None:
                continue
            _dec_rows += 1
            info = [x for x in d if not _low.match(str(x.get("why") or ""))]
            add(f"| {r['label']} | ...{p['url'][-30:]} | {len(d)} | **{len(info)}** | "
                f"{p.get('reader_over_cap')} | {p.get('reader_partial')} | {p['items']} |")
    if not _dec_rows:
        add("| - | - | - | - | - | - | - |")

    # ── truncation honesty ───────────────────────────────────────────────────────────────────────
    # THE SIGNATURE OF A SILENT STOP: the crawl was asked for N pages, the LAST page it fetched
    # still advertised a next link, it produced real items, and the run reported `complete` with
    # no `capped` anywhere. Nothing downstream can tell that from a site that genuinely ran out.
    add("\n## Truncation honesty — crawls that stopped early while a next link was still offered\n")
    add("| site | pages | asked | last page's pagination | items on it | its type(s) | exhaust capped |")
    add("|---|---|---|---|---|---|---|")
    trunc = 0
    for r in records:
        pgs = r.get("pages") or []
        if not pgs or len(pgs) >= (r.get("max_pages") or 0):
            continue
        last = pgs[-1]
        if last.get("pagination") != "next_page" or not last.get("items"):
            continue
        trunc += 1
        kinds = {}
        for p in pgs:
            for s in p.get("item_samples") or []:
                kinds[s.get("type")] = 1
        cap = ((r.get("status") or {}).get("exhaust") or {}).get("capped")
        add(f"| **{r['label']}** | {len(pgs)} | {r['max_pages']} | still `next_page` | "
            f"{last['items']} | {', '.join(str(k) for k in kinds)} | {cap} |")
    if not trunc:
        add("| - | - | - | none | - | - | - |")
    else:
        add(f"\n**{trunc} crawl(s) stopped early with a next link still on the table**, and every "
            f"one reported `status: complete`.")

    # ── failures ─────────────────────────────────────────────────────────────────────────────────
    add("\n## Failures\n")
    any_fail = False
    for r in records:
        pgs = r.get("pages") or []
        why = []
        if r.get("error"):
            why.append(f"EXCEPTION {r['error']}")
        if (r.get("robots") or {}).get("allowed") and not pgs:
            why.append("robots ALLOWED but ZERO pages produced, no exception")
        empty = [p for p in pgs if p["items"] == 0]
        if empty:
            why.append(f"{len(empty)} page(s) reported success with 0 items")
        nosig = [p for p in pgs if p["items"] and not p["signals"]]
        if nosig:
            why.append(f"{len(nosig)} page(s) produced items but 0 KG signals")
        giant = [p for p in pgs for s in (p.get("item_samples") or [])
                 if len(s.get("text") or "") >= 499 and p["items"] == 1]
        if giant:
            why.append("a single item carrying the WHOLE page (the model returned a blob, not records)")
        if why:
            any_fail = True
            add(f"- **{r['label']}** — " + "; ".join(why))
    if not any_fail:
        add("- none")

    return "\n".join(L)


# ─────────────────────────────────────────────────────────────────────────────────────────────────
# deep item-quality analysis — runs offline over the saved pages, no network
# ─────────────────────────────────────────────────────────────────────────────────────────────────
_BOILER_MIN_SHARE = 0.5      # a phrase in >= half a page's items is the PAGE's text, not the item's
_BOILER_WINDOW = 8           # words
_FAB_CACHE: dict = {}        # filled by --deep when --refetch is given
# Consecutive words that must appear verbatim before a DROP is called wrong. See audit_grounding —
# 6 was reachable by lifting a post headline and produced two false accusations.
_FP_MIN_RUN = int(os.getenv("VALIDATE_FP_MIN_RUN", "12"))
# …and the item's LAST `_FP_TAIL_RUN` words must be on the page too. A 20-word verbatim opening
# followed by an invented continuation is the shape the model actually produces; a head-only test
# clears every one of them.
_FP_TAIL_RUN = int(os.getenv("VALIDATE_FP_TAIL_RUN", "8"))
# Share of an item's content tokens that must appear ANYWHERE on the page before a zero verbatim
# run is allowed to mean "invented" rather than "re-labelled". 0.7 is deliberately generous to the
# pipeline: the accusation is the serious one, so it has to clear the higher bar.
_FAB_CONTAIN = float(os.getenv("VALIDATE_FAB_CONTAIN", "0.7"))


def boilerplate_share(items: list) -> tuple:
    """(share of items carrying a repeated phrase, the phrase). Chrome contamination, measured.

    ⚠️ GROUNDING CANNOT SEE THIS, and that is the point of measuring it separately. A navigation
    banner IS on the page, so every coverage check passes at 1.0 while the item's `text` — which
    becomes `normalized_text`, the KG's semantic input — is half site furniture. The two failures
    are opposite: grounding catches text the page does NOT contain, this catches text the page
    contains too MUCH of.
    """
    texts = [re.sub(r"\s+", " ", str(i.get("text") or "")).strip() for i in items
             if isinstance(i, dict)]
    texts = [t for t in texts if t]
    if len(texts) < 4:
        return 0.0, ""
    grams = Counter()
    for t in texts:
        w = t.split()
        seen = set()
        for j in range(0, max(1, len(w) - _BOILER_WINDOW + 1)):
            g = " ".join(w[j:j + _BOILER_WINDOW]).lower()
            if len(g) > 30 and g not in seen:
                seen.add(g)
                grams[g] += 1
    if not grams:
        return 0.0, ""
    g, n = grams.most_common(1)[0]
    share = n / len(texts)
    return (round(share, 2), g) if share >= _BOILER_MIN_SHARE else (round(share, 2), "")


def fabrication_scan(pages: dict, fetch) -> list:
    """FALSE NEGATIVES: items grounding KEPT that the page does not actually say.

    ⚠️ THIS IS THE HALF THE GROUNDING AUDIT CANNOT SEE, and it is the more dangerous half. The
    audit above replays DROPPED items and asks "was that drop wrong?". Nothing replays the items
    that were KEPT, so a fabrication that scores above the coverage floor is certified by a
    `_grounding` number and written to the graph as fact.

    MEASURED on blog.rust-lang.org, a bare index of titles and dates with no summaries on it at
    all: the model wrote nine plausible sentences ("The Rust team is announcing the release of Rust
    1.97.0. This version includes new features, improvements, and bug fixes…"), every one scored
    0.706-0.812, and every one was KEPT. Token coverage cannot separate a RECOMBINATION from a
    QUOTATION, because the recombination is built out of the page's own vocabulary.

    THE DISCRIMINANT IS PHRASES, NOT WORDS — and the shipped code says so itself, in the comment
    above `_ground_tokens`: "a paraphrase shares words with the page but not phrases". So this
    reports, per item, the LONGEST run of consecutive content words that appears verbatim on the
    page. A quotation has one; a recombination does not. It is deliberately reported as a
    MEASUREMENT and not wired into a verdict — the threshold that belongs in production has to be
    derived from a corpus, not chosen here.

    ⚠️ THE INSTRUMENT WAS WRONG ONCE, AND THE CORRECTION IS PART OF THE MEASUREMENT. In run #3 this
    scan convicted 11 iana.org items of being invented — every one at coverage 1.000, which should
    have been the tell. Reading them settles it: the model emits `Domain: .aarp Type: generic TLD
    Manager: AARP` for a table row that reads `.aarp generic AARP`. Every VALUE is on the page; the
    model's own SCAFFOLDING WORDS (`Domain:`, `Type:`, `Manager:`) sit between them and break every
    n-gram, so a verbatim-run test scores 0 on an item that is faithfully transcribed. That is a
    RESHAPING, not a fabrication, and a checker that cannot tell the two apart accuses the pipeline
    of the more serious one.

    So the run is computed TWICE: once on the raw text and once with `Label:` scaffolding removed.
    `longest_verbatim_run` is the corrected (stripped) number — the one a verdict may be read off —
    and `raw_run` keeps the uncorrected value so the correction itself stays auditable. A third
    number, `token_containment`, is the share of the item's content tokens that appear anywhere on
    the page: an item that reshapes the page's own words scores ~1.0 with a run of 0, while a
    genuine invention scores low on BOTH. Only the second shape is a false negative.
    """
    out = []
    for lbl, pgs in pages.items():
        for pg in pgs:
            d = pg.get("data") or {}
            if d.get("_reader") != "model":
                continue                      # a deterministic reader assigns text from get_text()
            items = [i for i in (d.get("items") or []) if isinstance(i, dict)]
            if not items:
                continue
            vis = fetch(pg.get("url", ""))
            if not vis:
                continue
            low = re.sub(r"\s+", " ", vis).strip().lower()
            page_tok = set(re.findall(r"[a-z0-9][a-z0-9.\-]{1,}", low))
            for it in items:
                t = re.sub(r"\s+", " ", str(it.get("text") or "")).strip()
                w = t.split()
                if len(w) < 6:
                    continue
                raw_run = _longest_run(w, low)
                stripped = _strip_model_labels(t)
                sw = stripped.split()
                run = _longest_run(sw, low) if len(sw) >= 3 else raw_run
                toks = re.findall(r"[a-z0-9][a-z0-9.\-]{1,}", stripped.lower())
                cont = (sum(1 for x in toks if x in page_tok) / len(toks)) if toks else 0.0
                out.append({"site": lbl, "url": pg.get("url"), "coverage": it.get("_grounding"),
                            "words": len(w), "longest_verbatim_run": max(run, raw_run),
                            "raw_run": raw_run, "token_containment": round(cont, 3),
                            "kept": True, "text": t[:220]})
    return out


def _longest_run(words: list, low: str) -> int:
    for n in (12, 10, 8, 6, 5, 4, 3):
        if len(words) < n:
            continue
        if any(" ".join(words[j:j + n]).lower() in low for j in range(0, len(words) - n + 1)):
            return n
    return 0


# A model-emitted field label: ONE short capitalised word followed by a colon, inside the sentence.
# ⚠️ SINGLE-WORD ONLY, and that is a correction, not a simplification. Allowing two or three words
# made the pattern greedy in the one direction that matters: on `Type: generic TLD Manager: AARP`
# it consumed `TLD Manager:` and DELETED the real value `TLD`, and on `Title: A Study Author: Jane`
# it ate `A Study Author:` and deleted the title. A checker that removes page content while
# claiming to remove scaffolding under-reports fabrication — the failure it exists to catch. One
# word strips every label the model actually emits (`Domain:` `Type:` `Manager:` `Date:`) and
# cannot swallow a value. A colon followed by `//` (a URL) is left alone.
_LABEL_RX = re.compile(r"(?:(?<=\s)|^)([A-Z][A-Za-z]{1,14}):(?!//)\s+")


def _strip_model_labels(t: str) -> str:
    return re.sub(r"\s+", " ", _LABEL_RX.sub(" ", t)).strip()


def deep(records: list, pages: dict) -> str:
    L = []
    add = L.append
    add("# Deep item-quality analysis\n")

    # ── item TYPE distribution, against the pagination gate that only accepts two of them ────────
    types = Counter()
    for lbl, pgs in pages.items():
        for pg in pgs:
            d = pg.get("data") or {}
            for it in (d.get("items") or []):
                if isinstance(it, dict):
                    types[str(it.get("type"))] += 1
    tot = sum(types.values()) or 1
    # ⚠️ THIS TABLE ONCE CARRIED A VERDICT AND NO LONGER MAY. It reported "N% of items carry a type
    # the pagination gate does not count", against a gate that accepted only `review`/`article`.
    # That gate is GONE: the crawl now asks `_has_usable_text(it)` — does the item carry text at all
    # — and the shipped comment says why (a taxonomy gate "got WORSE as extraction improved",
    # because induction labels unrated lists `comment` and the table/dl/feed rung labels published
    # structure `other`). Reporting the old verdict would accuse the pipeline of a defect it has
    # already removed, which is the same class of error as missing one. So the distribution stays —
    # it is still the honest picture of what the readers emit — and the verdict column is now
    # measured against the REAL predicate rather than a remembered one.
    usable = 0
    for lbl, pgs in pages.items():
        for pg in pgs:
            for it in ((pg.get("data") or {}).get("items") or []):
                if isinstance(it, dict) and isinstance(it.get("text"), str) and it["text"].strip():
                    usable += 1
    add("## Item types produced (informational — the pagination gate no longer reads `type`)\n")
    add("| type | items | share |")
    add("|---|---|---|")
    for k, v in types.most_common():
        add(f"| {k} | {v} | {v / tot:.0%} |")
    add(f"\nThe live gate is `_has_usable_text` (`ai_web_scraper.py:7120`), which asks only whether "
        f"the item carries text: **{usable}/{tot} ({usable / tot:.0%}) items pass it**. A page is "
        f"only cut off from pagination when NONE of its items does.")

    # ── pagination mis-follow ────────────────────────────────────────────────────────────────────
    # D10's own measured case: on a SINGLE-PAGE index the model answers `next_page` with an
    # ARTICLE, and the crawler navigates into it and counts it as page 2. The documented fix is
    # that the page's own `<link rel=next>` wins — but a single-page index HAS no rel=next, so the
    # deterministic reader finds nothing, the model's answer is kept, and the fix does not reach
    # the case it was measured on.
    #
    # THE SIGNATURE, and it needs no site knowledge: a real next page differs from its parent by a
    # NUMBER (page/2, ?p=2, offset=20). A child whose path gains several new segments of words is a
    # different document, not the next slice of this one.
    add("\n## Pagination mis-follows — a child that is not a next page\n")
    add("| site | parent | followed as 'page N' | verdict |")
    add("|---|---|---|---|")
    from urllib.parse import urlparse as _up
    mis = 0
    for lbl, pgs in pages.items():
        for pg in pgs:
            parent = pg.get("parent_url")
            if not parent:
                continue
            a, b = _up(parent), _up(pg.get("url", ""))
            pa = [s for s in a.path.split("/") if s]
            pb = [s for s in b.path.split("/") if s]
            # strip the digits: a genuine next page differs only in numbers
            na = [re.sub(r"\d+", "#", s) for s in pa]
            nb = [re.sub(r"\d+", "#", s) for s in pb]
            if na == nb:
                continue        # identical once digits are masked: a genuine numeric next page
            # Every path segment the child introduces that the parent does not have. A SLUG among
            # them (hyphenated, or one long word) means a different document; a short token like
            # `page`/`p`/`2` means the next slice of this one.
            new = [s for s in nb if s not in na]
            slug = [s for s in new if ("-" in s and len(s) > 12) or len(s) > 16]
            if slug:
                mis += 1
                add(f"| **{lbl}** | ...{parent[-38:]} | ...{pg.get('url','')[-46:]} | "
                    f"**an article, not a page** (`{slug[0][:34]}`) |")
    if not mis:
        add("| - | - | - | none |")
    else:
        add(f"\n**{mis} page(s) were fetched, extracted and billed as 'the next page' of an index "
            f"they are not part of.** With `max_pages=\"all\"` (the production default) this walks "
            f"arbitrary article links believing they are pages 2..N.")

    # ── boilerplate contamination ────────────────────────────────────────────────────────────────
    add("\n## Boilerplate contamination in item text\n")
    add("| site | page | items | repeated-phrase share | phrase |")
    add("|---|---|---|---|---|")
    any_row = False
    for lbl, pgs in pages.items():
        for pg in pgs:
            d = pg.get("data") or {}
            items = d.get("items") or []
            share, phrase = boilerplate_share(items)
            if phrase:
                any_row = True
                add(f"| {lbl} | ...{pg.get('url','')[-34:]} | {len(items)} | **{share:.0%}** | "
                    f"`{phrase[:70]}` |")
    if not any_row:
        add("| - | - | - | none detected | - |")

    # ── dates ────────────────────────────────────────────────────────────────────────────────────
    add("\n## Dates the model asserted and the page did not support\n")
    add("| site | items w/ a date claim | nulled as unsupported | rate |")
    add("|---|---|---|---|")
    for lbl, pgs in pages.items():
        claim = null = 0
        for pg in pgs:
            for it in ((pg.get("data") or {}).get("items") or []):
                if not isinstance(it, dict):
                    continue
                if it.get("_date_grounded") is False:
                    null += 1
                    claim += 1
                elif it.get("date"):
                    claim += 1
        if claim:
            add(f"| {lbl} | {claim} | {null} | {'**100%**' if null == claim else f'{null / claim:.0%}'} |")

    # ── fabrication: items the page does not say, that grounding KEPT ────────────────────────────
    fab = _FAB_CACHE.get("rows")
    if fab is not None:
        add("\n## Fabrication in KEPT items — longest verbatim word-run against the live page\n")
        add("A quotation shares a PHRASE with the page. A recombination shares only words, and "
            "token coverage cannot tell them apart.\n")
        add("| longest verbatim run | items | median coverage | median token containment | verdict |")
        add("|---|---|---|---|---|")
        by = defaultdict(list)
        for r in fab:
            by[r["longest_verbatim_run"]].append(r)
        for n in sorted(by):
            rows = by[n]
            cs = sorted(x["coverage"] or 0 for x in rows)
            tc = sorted(x.get("token_containment", 0.0) or 0.0 for x in rows)
            med, mtc = cs[len(cs) // 2], tc[len(tc) // 2]
            v = (("**NOT ON THE PAGE — invented**" if mtc < _FAB_CONTAIN
                  else "reshaped — the page's own words, re-labelled") if n == 0 else
                 "suspect — no phrase longer than 3-5 words" if n <= 5 else "quoted from the page")
            add(f"| {n} words | {len(rows)} | {med:.3f} | {mtc:.2f} | {v} |")
        # ⚠️ THE CORRECTED VERDICT. A run of 0 alone convicted 11 faithfully-transcribed table rows
        # in run #3 (see fabrication_scan). An item is only called INVENTED when the page does not
        # carry its words EITHER — run 0 *and* containment below the floor.
        reshaped = [r for r in fab if r["longest_verbatim_run"] == 0
                    and (r.get("token_containment") or 0) >= _FAB_CONTAIN]
        worst = [r for r in fab if r["longest_verbatim_run"] == 0
                 and (r.get("token_containment") or 0) < _FAB_CONTAIN]
        add(f"\n**INVENTED (no 3-word phrase AND under {_FAB_CONTAIN:.0%} of its tokens on the "
            f"page): {len(worst)} of {len(fab)}.** "
            f"{len(reshaped)} further item(s) have no verbatim run but DO carry the page's own "
            f"words — a re-labelling, not a fabrication.")
        n_raw0 = sum(1 for r in fab if (r.get("raw_run") if "raw_run" in r else
                                        r["longest_verbatim_run"]) == 0)
        add(f"\n(Uncorrected, the raw-text run-length test alone would report {n_raw0} — that is the "
            f"instrument's number, not the pipeline's.)")
        for r in worst[:10]:
            add(f"- INVENTED `{r['site']}` coverage **{r['coverage']}** containment "
                f"{r.get('token_containment')} — {r['text'][:150]}")
        for r in reshaped[:4]:
            add(f"- reshaped `{r['site']}` containment {r.get('token_containment')} — "
                f"{r['text'][:120]}")

    # ── empty / textless / short items ───────────────────────────────────────────────────────────
    add("\n## Item text length distribution (a bare title is a weak KG signal)\n")
    add("| site | items | median chars | <=40 chars | == title verbatim |")
    add("|---|---|---|---|---|")
    for lbl, pgs in pages.items():
        lens, short, same = [], 0, 0
        for pg in pgs:
            for it in ((pg.get("data") or {}).get("items") or []):
                if not isinstance(it, dict):
                    continue
                t = re.sub(r"\s+", " ", str(it.get("text") or "")).strip()
                lens.append(len(t))
                if len(t) <= 40:
                    short += 1
                if t and t == re.sub(r"\s+", " ", str(it.get("title") or "")).strip():
                    same += 1
        if lens:
            lens.sort()
            add(f"| {lbl} | {len(lens)} | {lens[len(lens) // 2]} | {short} | {same} |")
    return "\n".join(L)


# ─────────────────────────────────────────────────────────────────────────────────────────────────
async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", default=[])
    ap.add_argument("--group", default="")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--robots-only", action="store_true")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--deep", action="store_true", help="offline item-quality analysis of the last run")
    ap.add_argument("--refetch", action="store_true",
                    help="with --deep: one GET per model-read page to check for fabrication")
    ap.add_argument("--no-wrap", action="store_true")
    ap.add_argument("--pause", type=float, default=1.5, help="seconds between sites")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sel = [s for s in SITES
           if (not args.only or s[0] in args.only)
           and (not args.group or s[4].startswith(args.group))]
    if args.limit:
        sel = sel[:args.limit]

    if args.list:
        print(f"{len(sel)} sites, groups: {', '.join(GROUPS)}\n")
        for lbl, url, q, p, shape in sel:
            print(f"  {lbl:<18} {shape:<26} {p}p  {url}")
        return 0

    if args.report or args.deep:
        recs = json.loads((OUT_DIR / "records.json").read_text(encoding="utf-8"))
        if args.deep:
            pgs = json.loads((OUT_DIR / "pages.json").read_text(encoding="utf-8"))
            if args.refetch:
                # ONE extra plain-HTTP GET per MODEL-read page, to ask whether the page really says
                # what the model reported. Cached to disk so a re-render costs nothing.
                import httpx
                from bs4 import BeautifulSoup
                cache_f = OUT_DIR / "visible.json"
                cache = json.loads(cache_f.read_text(encoding="utf-8")) if cache_f.exists() else {}

                def _fetch(u):
                    if u in cache:
                        return cache[u]
                    try:
                        h = httpx.get(u, timeout=25, follow_redirects=True,
                                      headers={"User-Agent": "Mozilla/5.0"}).text
                        s = BeautifulSoup(h, "html.parser")
                        for t in s(["script", "style", "noscript"]):
                            t.decompose()
                        cache[u] = re.sub(r"\s+", " ", s.get_text(" ", strip=True))
                    except Exception:                                   # noqa: BLE001
                        cache[u] = ""
                    return cache[u]

                _FAB_CACHE["rows"] = fabrication_scan(pgs, _fetch)
                cache_f.write_text(json.dumps(cache), encoding="utf-8")
                (OUT_DIR / "fabrication.json").write_text(
                    json.dumps(_FAB_CACHE["rows"], indent=2), encoding="utf-8")
            txt = deep(recs, pgs)
            (OUT_DIR / "deep.md").write_text(txt, encoding="utf-8")
        else:
            txt = render(recs)
            (OUT_DIR / "report.md").write_text(txt, encoding="utf-8")
        print(txt)
        return 0

    sys.path.insert(0, str(REPO))
    os.chdir(REPO)
    import scraper_policy as POL                                        # noqa: E402

    if args.robots_only:
        import ai_web_scraper as S                                      # noqa: E402
        ua = S.current_user_agent()
        print(f"UA: {ua}\n")
        rows = []
        for lbl, url, _q, _p, shape in sel:
            try:
                ok, why = POL.robots_allowed(url, ua)
                d = POL.crawl_delay(url)
            except Exception as e:                                      # noqa: BLE001
                ok, why, d = None, f"{type(e).__name__}: {e}", None
            rows.append({"label": lbl, "url": url, "shape": shape,
                         "allowed": ok, "why": why, "crawl_delay": d})
            print(f"  {lbl:<18} allowed={str(ok):<5} delay={d} {why}")
        (OUT_DIR / "robots.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
        return 0

    import ai_web_scraper as S                                          # noqa: E402
    from brain import ingest_scrape as BS                               # noqa: E402
    EX = getattr(S, "_exhaust", None)

    S.HEADLESS = True
    logging.getLogger().setLevel(logging.INFO)

    obs = Observer()
    if not args.no_wrap:
        obs.install(S, EX)

    records = []
    all_pages = {}
    try:
        for i, (lbl, url, q, p, shape) in enumerate(sel):
            print(f"\n{'=' * 72}\n▶ [{i + 1}/{len(sel)}] {lbl}  {url}\n{'=' * 72}", flush=True)
            try:
                rec, pages = await run_site(S, EX, POL, BS, obs, lbl, url, q, p, shape,
                                            wrap=not args.no_wrap)
            except Exception as e:                                      # noqa: BLE001
                rec = {"label": lbl, "seed": url, "shape": shape, "max_pages": p,
                       "error": f"HARNESS {type(e).__name__}: {e}",
                       "traceback": traceback.format_exc()[-4000:], "pages": []}
                pages = []
            records.append(rec)
            all_pages[lbl] = pages
            (OUT_DIR / "records.json").write_text(
                json.dumps(records, indent=2, default=str), encoding="utf-8")
            (OUT_DIR / "pages.json").write_text(
                json.dumps(all_pages, indent=2, default=str), encoding="utf-8")
            usd = ((rec.get("run") or {}).get("llm") or {}).get("usd", 0.0)
            print(f"   → {len(rec.get('pages') or [])} pages, "
                  f"{sum(x['items'] for x in (rec.get('pages') or []))} items, "
                  f"{rec.get('signals', 0)} signals, ${usd:.4f}, {rec.get('seconds')}s "
                  f"err={rec.get('error')}", flush=True)
            await asyncio.sleep(args.pause)
    finally:
        try:
            await S._reset_driver()
        except Exception:                                               # noqa: BLE001
            pass
        obs.restore(S, EX)

    (OUT_DIR / "report.md").write_text(render(records), encoding="utf-8")
    total = sum(((r.get("run") or {}).get("llm") or {}).get("usd", 0.0) for r in records)
    print(f"\nWROTE {OUT_DIR}/report.md   total measured spend ${total:.4f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
