# Bounded intra-run concurrency

⚠️ **THE FILENAME IS WRONG AND IS KEPT ONLY BECAUSE `tools/verify_p9_concurrency.py` REFERENCES IT.**
In `docs/SCRAPER_REBUILD.md` — the authoritative plan — **P9 is the headful-under-Xvfb rollout** and
this work is **P12, "Scale & concurrency"**. It was mislabelled P9 here from a working note, and the
mislabelling is worth recording rather than quietly renaming, because the plan's P12 row also
carries a dependency this document originally ignored:

> **P12 … Blocked on P8 — concurrency over a shared singleton browser is not a thing that can be
> made correct.**

That warning is substantively right and this phase shipped ahead of it. See "What this does NOT
do" at the end for exactly what remains unisolated, measured rather than assumed.

Read `ai_web_scraper.scrape_multiple_urls_to_file` before changing anything here. This document
exists because the obvious implementation of this phase is wrong in three separate ways, and each
of them fails silently — which is the defect class the whole §0ca rebuild keeps running into.

## What the loop actually is today

```
pending_urls = [(url, i, None) for i, url in enumerate(urls, 1)]
cursor = 0
while cursor < len(pending_urls):
    url, index, parent_url = pending_urls[cursor]
    result = await scrape_and_extract(url, ...)
    # a discovered "next page" is INSERTED at cursor+1
```

So it is a sequential work queue with **dynamic insertion at the cursor**, not a fixed list being
walked. Six pieces of state are mutated inside the loop and read by later iterations:

| state | why it is order-sensitive |
|---|---|
| `pending_urls` | pagination children are inserted at `cursor+1`, so position encodes "next, for this parent" |
| `domain_items_seen` | duplicate-page detection compares page N against everything seen for that domain |
| `parent_page_count` | enforces `max_pages` PER parent URL |
| `domain_pagination_cache` | memoises the AI URL-pattern analysis, one call per domain |
| `bypassed_domains` | once a domain needs bypass, later URLs skip the normal path |
| `_pages_processed` | the global ceiling |

## Three ways the naive version breaks

**1. One browser, many workers.** `scrape_and_extract` drives the singleton from `_get_driver()`.
Two coroutines awaiting `driver.get()` on the SAME target interleave navigations — worker A's
`page_source` returns worker B's page. Nothing raises; you get plausible content attributed to the
wrong URL, which lands in the KG as a real scraped item. Concurrency therefore requires a **tab per
worker**, and the tab must be created and disposed by the worker that owns it.

**2. Cursor-relative insertion has no meaning once the cursor is shared.** With workers pulling from
one queue, "insert at cursor+1" inserts into an arbitrary position relative to other workers' work.
Pagination ordering — which duplicate detection depends on — is silently lost.

**3. Concurrency against ONE domain is the documented abuse pattern.** `scraper_clearance.py`'s
module note records Cloudflare's own instruction to operators: rate-limit on the `cf_clearance`
VALUE. Four tabs hitting one host share one clearance and one IP (we run **no proxy** by design),
so URL-level parallelism aims our concurrency exactly where it does the most harm and gets the
clearance revoked — losing the cheap tier that P6 exists to provide.

## The design: parallelise across DOMAINS, never within one

One worker owns one domain and processes that domain's queue **sequentially**, exactly as the code
does today. N workers run N different domains concurrently.

This is not a compromise — it makes the correctness problems disappear rather than defending
against them:

- every per-domain structure above is touched by exactly one worker, so it needs no lock and keeps
  its ordering semantics unchanged;
- pagination insertion stays cursor-relative **within a domain**, so the existing logic is reused
  verbatim rather than rewritten;
- per-domain pacing (`Crawl-delay`, `CLEARANCE_MIN_GAP_SEC`) is already expressed per domain, so it
  keeps working with no new coordination;
- politeness improves rather than degrades: we go wider, not harder.

Only three things stay genuinely shared, and each gets an explicit guard:

| shared | guard |
|---|---|
| `_pages_processed`, wall clock | one `asyncio.Lock`; check-and-increment together, never separately |
| `scraped_urls` | a `set` under the same lock — this is what stops two domains crawling one mirrored URL |
| the browser | `_get_driver()` stays a singleton **connection**; each worker takes a TAB from it |

## The admission gate is not optional

An exhausted infinite feed (P7) grows its DOM without bound; ArcadeDB is sized at ~11GB on a 24GB
box (§0az). Workers are therefore admitted against **measured free memory**, not a constant:

- `SCRAPER_WORKERS` (default **2**, not 4) is a ceiling, not a target;
- before starting a worker, read available memory; below `SCRAPER_WORKER_MIN_FREE_MB` (default 2048)
  do not admit, and log the refusal;
- a worker whose tab exceeds `SCRAPER_TAB_MAX_MB` closes and reopens that tab.

Default 2 because the honest failure mode of getting this wrong is an OOM that kills the backend
service, not a slow crawl.

## Ordering constraint

P9 lands **after** Track G and P10, and that ordering is a real dependency, not a preference:
concurrency multiplies scraped third-party personal data per unit time (Track G's quota and robots
layer bounds it), and P10's content cache removes the repeated LLM extraction that would otherwise
be the thing we are busy parallelising.

## What this does NOT do — and the P8 dependency it shipped ahead of

No cross-machine or cross-run parallelism. No proxy pool — this deployment uses **no proxy** by
design, and `scraper_clearance.py` depends on that single static egress to satisfy Cloudflare's
IP binding. Adding proxies would speed up crawling and break the cheap tier.

**It does NOT give session isolation, and that is the P8 dependency.** A tab per worker fixes
NAVIGATION interleaving — the failure where two coroutines on one target return each other's pages.
It does not give each domain its own browsing context: `scraper_patchright.new_window()` returns
`self._ctx.new_page()`, a tab in the SAME persistent context, and its docstring says why that is
deliberate — *"a separate WINDOW would not share the cookie jar the P6 clearance lives in."* So one
cookie jar, one fingerprint, one IP, shared across every domain in a run, and concurrency makes that
sharing SIMULTANEOUS rather than sequential.

⚠️ **But be precise about what actually leaks, because the plan's phrasing ("a block earned on site
A is carried into site B") overstates one part and understates another.** Cookies are ORIGIN-SCOPED
by the browser, so site B never receives a first-party cookie site A set — a separate context does
not fix a problem that shape. What is genuinely shared across contexts *and* would not be fixed by
P8 either is the **IP and the fingerprint**, since a new browser context changes neither. What P8
*would* genuinely fix is **third-party linkage**: a tracker embedded on both A and B sees one
identity today, and separate contexts would break that. Worth building for that reason; not worth
building on the belief that it stops a block propagating between unrelated hosts.

**Ordering, honestly:** the correct sequence is P8 then P12. This landed the other way round. The
navigation-correctness half is real and gated; the isolation half is outstanding.
