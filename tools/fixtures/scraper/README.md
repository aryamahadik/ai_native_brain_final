# Scraper pagination fixture corpus

Fifteen hand-written HTML documents plus two response-header maps and one JSON endpoint. Each
exercises **one** pagination shape. They are the ground truth for every later phase of the scraper
rebuild: a gate asserts against the numbers **declared here and inside each file**, never against a
magic constant written into the gate.

The corpus is in two halves, and the split is the important thing about it:

* **The STATIC ten** (`static_page1-3`, `loadmore`, `infinite`, `virtualised`, `jsonld`,
  `nextdata`, `consent_wall`, `blocked_cloudflare`) describe what a page IS as bytes. Nothing is
  downloaded, nothing is fetched, **nothing is executed**, and `loader.py` is the whole story.
* **The DYNAMIC five** (`loadmore_live`, `infinite_live`, `virtualised_live`, `xhr_list`,
  `loadmore_exhausted`) exist because for a JS-paginated page that is only HALF the story.
  `loadmore.html` proves a static harvester cannot see the other 24 reviews; it cannot prove that a
  browser-driven one can, or — the part that actually breaks in production — that its click loop
  ever **stops**. These five run real JavaScript, and `browser_selftest.py` drives them in real
  headless Chromium.

A dynamic fixture is therefore checked twice, by different machinery: `loader.py` parses the served
bytes with the same BeautifulSoup the scraper uses, and `browser_selftest.py` clicks the button.
**A fixture that does not work in a browser is worse than no fixture**, because it looks like
coverage — so the browser check is not optional decoration, it is the half of the ground truth the
byte-level parse structurally cannot reach.

---

## Rules these fixtures obey (do not break them)

| rule | why |
|---|---|
| Every absolute URL is under an **RFC 2606 reserved** domain (`example.com` / `.net` / `.org`) | `assert_public_url` does **real DNS**. A gate must never resolve a host it does not own. `schema.org` appears only as a JSON-LD `@context` **identifier** — it is never a fetch target. |
| A gate must **NOT** set `NET_GUARD_ALLOW_PRIVATE=1` | it makes every SSRF assertion pass vacuously |
| A gate must **NOT** `import ai_web_scraper` naively | its `except ImportError` around `from selenium_driverless import webdriver` calls **`sys.exit(1)`**, so a gate that imports it dies on any box without that package. Extract the functions under test by AST, or guard the import. |
| A gate must **NOT** run `pkill -9 -f 'selenium_driverless_'` | it kills every live Chrome on the machine — including other conversations' browsers. That pattern exists in `tools/verify_scrape_stop.py` and must not be copied. |

| A gate must **NOT** `pkill` a browser | `browser_selftest.py` closes through the driver API in a `finally`. `pkill -9 -f 'selenium_driverless_'` kills every live Chrome on the machine, including other people's. |

> **Line numbers below are as of this writing.** `ai_web_scraper.py` is under concurrent edit, so
> each citation also quotes the code it refers to — match on the code, not on the number.

| rule | why |
|---|---|
| On the STATIC ten, every `<script>` is illustrative and inert | those fixtures are parsed offline; no JS ever runs |
| On the DYNAMIC five, the `<script>` **is the fixture** | its behaviour is the thing under test. It is still self-contained: no fixture references an off-disk URL, and the only cross-file request any of them makes is to a sibling file in this directory. |
| Every file is < 40 KB | measured below; the largest is 24 KB |

## Self-describing: assert against the file, not against the gate

Every fixture carries its own ground truth on `<body>`:

```html
<body data-fixture="loadmore" data-expect-items="10" data-total-items="34"
      data-pagination-shape="load-more-button">
```

* every item element carries a **stable `data-item-id`** — `soup.select("[data-item-id]")` is the
  one counting rule for the whole corpus
* `data-expect-items` = items **present in this document's DOM**, i.e. what a client that does not
  execute JavaScript receives
* `data-total-items` = items the real page would eventually yield (absent when equal)
* `rel_next_headers.json` repeats `expect_items` independently, so the two declarations
  cross-check each other

A **dynamic** fixture carries a second declaration for the half a byte-parse cannot see:

```html
<body data-fixture="loadmore_live" data-expect-items="10" data-total-items="30"
      data-pagination-shape="load-more-button-live"
      data-interaction="click-more" data-productive-rounds="2"
      data-terminates-by="control-removed"
      data-dom-at-exhaustion="30" data-max-live-nodes="30">
```

| attribute | meaning |
|---|---|
| `data-interaction` | what a browser must DO: `click-more` · `scroll` · `scroll-recycle` · `fetch-cursor`. Selects the driver in `browser_selftest._DRIVERS`, so an unknown value fails loudly instead of silently skipping. |
| `data-dom-at-exhaustion` | item **nodes** present once the page is exhausted. **Not** the number of items obtained — on a recycler it never moves. |
| `data-total-items` | distinct `data-item-id` values seen **across all rounds**. THE number a correct harvester ends up with. |
| `data-max-live-nodes` | the most item nodes that ever exist **simultaneously**. The only field that separates "appended 50" from "recycled 8 nodes across 50 items" — every other measurement is identical between those two. |
| `data-productive-rounds` | rounds that yield at least one NEW id. `0` on `loadmore_exhausted`: its control still works and still returns nothing. Omitted where it is a property of the DRIVER rather than of the page (a recycler's round count is a function of the scroll step). |
| `data-terminates-by` | how a loop learns it is finished: `control-removed` · `sentinel-removed` · `no-new-items` · `cursor-null` · `scroll-bottom` |

`loader.py` freezes these as a `dynamic` block; `browser_selftest.py` measures every one of them in
a real browser and compares against the same declaration. Neither writes a number of its own.

---

## Declared ground truth

| fixture | shape | items **in DOM** | items **really available** | forward next link | load-more control | structured data | visible words |
|---|---|---:|---:|---|---|---|---:|
| `static_page1.html` | `?page=N` | **10** | 28 (across 3 pages) | `<a href="?page=2">Next</a>` **and** `<link rel=next>` | no | – | 704 |
| `static_page2.html` | `?page=N` | **10** | 28 | `<a href="?page=3">Next</a>` **and** `<link rel=next>` | no | – | 577 |
| `static_page3.html` | `?page=N`, **last page** | **8** | 28 | **none** (no `rel=next`, no "Next" anchor) | no | – | 425 |
| `loadmore.html` | XHR button | **10** | **34** | **none** | `<button class="btn-more" data-offset="10">` | – | 531 |
| `infinite.html` | infinite scroll | **10** | **60** | **none** | **none** (IntersectionObserver on a sentinel) | – | 496 |
| `virtualised.html` | react-window | **5** | **40** | **none** | **none** | – | 287 |
| `jsonld.html` | single page + schema.org | **12** | 12 | none | none | **JSON-LD `ItemList`, 12 `Review`** | 524 |
| `nextdata.html` | hydration cursor | **10** | **26** | **none** | **none** | **`__NEXT_DATA__`, 10 reviews + `nextCursor`** | 497 |
| `consent_wall.html` | GDPR interstitial | **0** | 16 (behind the gate) | none | none | – | **957** |
| `blocked_cloudflare.html` | bot interstitial | **0** | 0 | none | none | – | **19** |

Static chain total: **10 + 10 + 8 = 28**, matching `data-total-reviews="28"` on all three pages.

### The dynamic five

Same columns, plus the browser half. "in DOM" is still what a JS-less client receives.

| fixture | shape | items **in DOM** | items **really available** | interaction | nodes at end | peak nodes | productive rounds | terminates by | visible words |
|---|---|---:|---:|---|---:|---:|---:|---|---:|
| `loadmore_live.html` | working load-more | **10** | **30** | click ×2 | 30 | 30 | 2 | control removed | 604 |
| `infinite_live.html` | working infinite scroll | **10** | **40** | scroll ×3 | 40 | 40 | 3 | sentinel removed | 521 |
| `virtualised_live.html` | working recycler | **8** | **50** | scroll | **8** | **8** | driver-dependent | scroll bottom | 329 |
| `xhr_list.html` | client-rendered + cursor | **0** | **25** | none (self-loads) | 25 | 25 | 1 | `nextCursor: null` | **26** |
| `loadmore_exhausted.html` | end of list | **12** | **12** | click ×1 | 12 | 12 | **0** | **no new items** | 719 |

Read the `virtualised_live` row twice. **Peak nodes 8, items available 50.** That is the entire
failure it exists to catch, and it is invisible in every column except that one.

Measured by `browser_selftest.py`, 38/38 (see *Running the checks*).

---

## What each fixture proves

### `static_page1/2/3.html` — the shape that already works, and the one place it breaks

The classic `?page=N` chain. Page 1 and 2 advertise the next page **twice** (a visible `Next`
anchor *and* a `<link rel="next">` in `<head>`); page 3 advertises neither, which is how a
harvester is supposed to learn it has finished.

**Measured defect, and the reason page 3 exists.** The current harvester
(`ai_web_scraper.py`, the `for a in soup.find_all("a", href=True)` loop that builds
`pagination_links`, ~L823) collects an anchor when

```python
"page" in href.lower() or "pagination" in classes.lower() or "next" in text.lower()
```

On `static_page3.html` that rule matches **3 anchors — every one of them pointing backward**
(`?page=2` "Previous", `?page=1` "1", `?page=2` "2"). The rule cannot distinguish *end of
pagination* from *middle of pagination*; it hands the model a set of backward links on the last
page and depends entirely on the model to decline them. Page 1 and 2 are the control: there the
same rule also matches, and correctly.

`<link rel="next">` is present on pages 1-2 and absent on page 3, and it is the unambiguous signal
— **the harvester never reads it**, because it only scans `<a href>`.

### `loadmore.html` — invisible to the harvester

10 of **34** reviews. The remaining 24 arrive from an XHR keyed on `data-offset`. There is **no
`href` anywhere on the page that leads to them** — measured: **0** anchors match the harvester's
rule, while a correct button/`data-offset` detector finds the control immediately.

The page still has ordinary anchors (nav, footer, reviewer profiles), so this is not "a page with
no links" — it is a page whose links are all irrelevant. A harvester that only reads `<a href>`
sees a complete document, stops at **10 of 34 (29%)**, and reports success.

### `infinite.html` — no control at all

10 of **60** replies. No pager, no button, no next URL. Replies 11-60 are appended by an
`IntersectionObserver` watching `#feed-sentinel`. **0** harvester anchors and **0** clickable
controls: the only way to reach the rest is to scroll and observe mutations. A read-at-load
harvester captures **10 of 60 (17%)**.

### `virtualised.html` — the read-once trap, in both directions

react-window style. **5** of **40** rows exist in the DOM (indices 14-18, `fb-0015`..`fb-0019`);
the scrollbar range comes from a **spacer** `<div style="height: 6400px">` (40 rows × 160 px).

The five row elements are **recycled**: as the user scrolls, the same nodes are repositioned and
their `data-item-id` is rewritten. So:

* read once **at load** → rows 15-19 only
* read once **at the end** of a scroll → the final window only
* correct capture requires **accumulating by `data-item-id` across scroll steps**

Worst case here is **5 of 40 (12.5%)**, and the failure is silent — the document is complete,
valid and internally consistent.

### `jsonld.html` — the zero-LLM extraction proof

12 reviews present **twice**: as visible DOM, and as a schema.org `ItemList` of `Review` objects in
`<script type="application/ld+json">`, each carrying `author`, `reviewBody`, `reviewRating`
(`ratingValue`/`bestRating`/`worstRating`) and `datePublished`.

The two copies are **identical by construction** — the file was emitted from one list — so a gate
may assert `json_ld_count == dom_count == 12` and compare bodies field by field. This is the
fixture that proves an extraction path needs **no language-model call at all** for a page that
publishes structured data; the current pipeline spends an `extract` LLM call on it regardless.

### `nextdata.html` — the cursor that lives in JSON, not in a link

Next.js. `<script id="__NEXT_DATA__" type="application/json">` carries
`props.pageProps.reviews` (all 10 rendered reviews, verbatim) and
`props.pageProps.pagination.nextCursor` = `eyJvZmZzZXQiOjEwLCJzb3J0IjoicmVjZW50In0`.

That cursor is the **only** forward-pagination signal on the page — there is no anchor, no
`rel=next`, no button. Measured: **0** harvester anchors. A hydration-payload reader gets both the
items *and* the route to the remaining 16 for free; the current harvester gets **10 of 26 (38%)**.

### `consent_wall.html` — the silent-yield failure

**HTTP 200. 957 words of genuine English prose. Zero items.**

The 16 reviews this URL is supposed to serve are **not in the document** — they are fetched only
after a consent decision is recorded. Nothing at the HTTP layer distinguishes this from a real
page (see `rel_next_headers.json`).

The thin-content guard cannot catch it: `ai_web_scraper.THIN_CONTENT_WORD_THRESHOLD = 600`, and
this page carries **957** visible words, so `is_page_blocked_or_gated` is **never called**. Right
status, plenty of text, entirely the wrong text.

### `blocked_cloudflare.html` — the case the guard does catch

**19** visible words, far below the 600 threshold, so the block diagnosis fires and (given the
prompt's own rules) should classify it `cloudflare`. Carries the real markers a gate can assert on
without a model: `Just a moment...`, `Checking your browser`, `Verify you are human`, a Ray ID,
`window._cf_chl_opt`, and a `/cdn-cgi/challenge-platform/` script. Its recorded response is
**403 + `CF-Mitigated: challenge`**, i.e. detectable at the HTTP layer too.

---

## What each DYNAMIC fixture proves

These five are the P7 half: *dynamic pagination*, the headline gap. The scraper today detects
`load_more` and `infinite_scroll` and then prints **"cannot follow automatically"**, so those sites
yield page 1 only. Two compounding causes, both visible in this corpus:

1. `scrape()` returns an **HTML string**, so the driver is gone by the time `process_html`
   classifies the pagination — the fixtures above are exactly what that string looks like.
2. the pagination-anchor harvest scans **only `soup.find_all("a", href=True)`**, and a load-more
   control is a `<button>` with no href — structurally invisible. Measured on `loadmore_live`:
   **0** anchors match the harvester's rule, while the button sits in the markup with a
   `data-load-more` attribute and a plain-English label.

### `loadmore_live.html` — the click loop, and that it stops

The live twin of `loadmore.html`. 10 of **30** reviews in the served markup; the button appends 10
per click, and after the second click the collection is complete and the **control is removed**.

* before: **10** · after exhaustion: **30** nodes, **30** distinct ids
* termination: `control-removed` — the button is gone, so a loop keyed on "is the control still
  there" stops. **2** productive rounds.

Its whole job is to prove a browser-driven harvester reaches 30 of 30 where the static one reaches
10 of 34 on its twin. It deliberately does NOT re-prove static unreachability — `loadmore.html`
owns that, and owns it better (it embeds no payload at all).

### `infinite_live.html` — scrolling, with no control of any kind

10 of **40** replies. An `IntersectionObserver` on `#feed-sentinel` appends 10 per pass; after the
third the observer disconnects and **the sentinel is removed**.

* before: **10** · after exhaustion: **40** nodes, **40** distinct ids
* termination: `sentinel-removed`, and `no-new-items` as the backstop. **3** productive rounds.

There is no button and no href at any point in the page's life, so scrolling is the only route.
Items are ≥190 px tall by design: 10 of them overflow a 1280×860 viewport, so the sentinel starts
below the fold and the page cannot auto-exhaust before the driver has measured its load state.

### `virtualised_live.html` — the read-once trap, live

**The most important fixture of the five, and the one a naive scroll loop silently fails.**
Exactly **8** row elements exist for the entire life of the page. Scrolling **rewrites their
`data-item-id` and their contents** from a 50-entry backing array — a react-window recycler.
Nothing is ever appended.

* before: **8** · after exhaustion: **8** nodes — and **50** distinct ids seen
* termination: `scroll-bottom` (the inner scroller reaches its maximum)
* productive rounds: **not declared**, because it is a property of the DRIVER's step size, not of
  the page. Declaring a number there would be a magic constant wearing a data attribute.

**Measured by the self-test: a harvester that reads once at the end captures 8 of 50 — 42 items
lost, silently, with a complete and internally consistent document on screen.** Accumulating by
`data-item-id` at every scroll step is the only correct strategy, and `data-max-live-nodes` is what
proves a harvester actually did: mutate the fixture to append instead of recycle and the peak jumps
8 → 72, which is the one signal that catches it.

### `xhr_list.html` + `xhr_page2.json` — find the endpoint, skip the UI

**Zero items in the served markup.** Page 1 arrives from an inline bootstrap; page 2 from the
sibling file **`xhr_page2.json`**, named by that bootstrap's `next`. No button, no scroll trigger,
no `rel=next`.

* before: **0** · after the page's own scripts run, with no interaction at all: **25**
* termination: `cursor-null` — page 1 advertises `nextCursor`, page 2 carries `null`. Exactly one
  hop, and a cursor-following loop stops.

This is the case where **reading the endpoint beats driving the UI**: one read of `xhr_page2.json`
returns 13 items and the end-of-collection marker, with no browser involved. It is also the fixture
that shows the thin-content guard at its least useful — 26 visible words and HTTP 200, so unlike
`consent_wall.html` it *would* be sent for a block diagnosis, and would correctly come back "not
blocked" while still yielding nothing at all.

⚠️ **`fetch()` cannot read a `file:` URL, and no flag changes that.** MEASURED in headless
Chromium (both `patchright` and a plain launch):

| transport | plain launch | `--allow-file-access-from-files` |
|---|---|---|
| `fetch('./xhr_page2.json')` | TypeError | **TypeError** |
| `XMLHttpRequest` | error | **works** |

So the page walks a ladder — **fetch → XMLHttpRequest → an inline mirror** — and records the rung
it took on `<body data-source>`. Without the mirror the fixture would be dead on any runner that
cannot pass browser flags; with it, both modes reach the same 25 items. The mirror is a second copy
of a payload, which is exactly the drift this corpus exists to catch, so
`loader._xhr_endpoint_check` **asserts the mirror and the file are equal** — the duplication is a
checked invariant, not a comment asking people to be careful. The self-test runs both modes and
reports which fired (`mirror` flagless, `xhr` with the flag), so the real cross-file request is
genuinely exercised rather than assumed.

### `loadmore_exhausted.html` — the one that proves a loop can STOP

The collection is already complete at **12**, and **the control is still on the page**. Clicking it
runs a real round that appends nothing, and the button is neither removed nor permanently disabled.

* before: **12** · after: **12** nodes, **12** distinct ids
* **productive rounds: 0** · termination: `no-new-items`

Every other fixture proves a loop can *go*. This is the only one that proves it can *stop*, and it
is deliberately hostile to the obvious termination rule: a click loop keyed on "the button
disappeared" **spins here forever**. Only a loop keyed on "that round produced no new items"
terminates. The self-test's `ROUND_CAP` (25) exists so that failure is reported as
`DID NOT TERMINATE` rather than hanging the run — verified by mutating the fixture to keep yielding
new items, which trips exactly that branch.

### What `virtualised_live` proves about `EXHAUST_STABLE_ROUNDS` — measured, one probe per step

`docs/SCRAPER_P7_DESIGN.md` §3.1 argues that item-**count** stability is the wrong termination
signal and item-**identity** stability is the right one. This fixture is that argument as a
measurement. Probing at every scroll step:

```
node COUNT  per step : [8, 8, 8, 8, 8, 8, 8, 8, 8]      ← flat from step 1
|seen| ids  per step : [8,13,19,25,31,37,43,49,50]      ← monotone
final page_source holds 8 of 50 items (42 discarded if you read once at the end)
```

* a **count**-based stop declares `exhausted` on step 1, having scrolled once, with **42 of 50
  items never seen** — and reports it as success (§3.1's "confident success message for a list we
  never entered")
* an **identity**-based stop keeps going for eight steps and finishes with all 50
* and §3.3's separate consequence is the last line: even a perfect exhaust returns a
  `page_source` containing **8**, so the recovered identities have to be spliced back in or they
  are discovered, counted, logged, and thrown away

`data-max-live-nodes="8"` is the declaration that makes both testable, and the browser self-test
fails if a change turns the recycler into an appender (measured: peak 8 → 72).

---

## ⚠️ The in-page payloads are typed `application/x-atmos-fixture`, deliberately

The dynamic fixtures embed the data their "XHR" returns, because a gate makes no requests. The
first version typed those blobs `application/json` — the honest-looking choice — and it was
**wrong in a way that would have quietly corrupted P7**:

`ai_web_scraper._hydration_payloads` collects **any** `<script type="application/json">`, and
`_payload_records` then takes the largest list of ≥3 dicts sharing a text-bearing key. On
`loadmore_live` that found the 10 records of **page 2**. The structured fast path fired and
returned **10 items — reviews 11-20 — while the rendered DOM held reviews 1-10.** Count 10 against
a declared 10, so `tools/scraper_e2e.py`'s assertion **passed on the wrong ten items**, and a
pipeline reading it would have called the page complete and never clicked the button. A
silently-wrong pass, produced by a fixture, which is the exact failure this corpus is built to
prevent.

These blobs are stand-ins for a **network response**, not something a publisher shipped for
hydration, so they now carry a type that says so. `jsonld.html` and `nextdata.html` remain the
fixtures that prove the structured/hydration fast path, and they are untouched — measured after the
change: they still FIRE at 12 and 10, and all five dynamic fixtures yield **0** structured items,
so the only route to their missing items is a browser (or, for `xhr_list`, the endpoint file).

---

## The inversion this corpus measures

The thin-content threshold is the pipeline's only automatic "is this page real?" check, and on
this corpus it fires on almost everything except the page that is actually wrong:

* **7 of the 8 content-bearing fixtures** fall **below** 600 visible words
  (`static_page2` 577, `static_page3` 425, `loadmore` 531, `infinite` 496, `virtualised` 287,
  `jsonld` 524, `nextdata` 497) — every one of them would spend a `block_diagnosis` LLM call to be
  told it is real content. Only `static_page1` (704) clears it.
* the one fixture that **is** a silent yield failure, `consent_wall.html`, sails past at **957**.

Word count is a proxy for "did we get the page", and on realistic pages it is the wrong proxy in
both directions. A later phase should gate on **item count against a declared expectation**, which
is what `data-expect-items` exists for.

**The dynamic five make it worse, and the numbers below are measured the way the guard measures
them** — `informative_page_text()` (chrome stripped, then trafilatura), not the `<body>` word count
in the tables above, because `visible_words` is what is compared to `THIN_CONTENT_WORD_THRESHOLD`:

| fixture | guard's `visible_words` | verdict | what is actually true |
|---|---:|---|---|
| `loadmore_live` | 528 | THIN → block diagnosis | fine; 20 of 30 items are one click away |
| `infinite_live` | 537 | THIN → block diagnosis | fine; 30 of 40 are one scroll away |
| `virtualised_live` | 272 | THIN → block diagnosis | fine; 42 of 50 need accumulation |
| `xhr_list` | **9** | THIN → block diagnosis | **genuinely zero items**, and not blocked |
| `loadmore_exhausted` | 638 | **clears** | genuinely complete — the one it gets right |

So on this corpus the guard spends a `block_diagnosis` call on four healthy pages, waves through
the only one that is already finished, and says nothing at all about the thing that matters: that
four of the five are holding back 60-84% of their items. Note the ordering — `loadmore_exhausted`
(complete, 638) clears while `loadmore_live` (10 of 30, 528) does not. **The signal is inverted
relative to completeness**, which is the strongest argument in this directory for gating on
declared item counts instead.

---

## Running the checks

```
python3 -m tools.fixtures.scraper.loader             # the table + verify_expectations  → 400 / 0
python3 -m tools.fixtures.scraper.browser_selftest   # real headless Chromium            →  38 / 0
python3 -m tools.fixtures.scraper.loader --regenerate
```

Neither needs a network, a database or an API key. `browser_selftest` needs `patchright` (or
`playwright`) and reports **SKIP**, not failure, when neither is installed — a missing browser is a
gap in coverage, not a broken corpus. **It is installed in system `python3`, not in `.venv`**; a
measurement belongs to an interpreter (CLAUDE.md §0bu), so both tools print `sys.executable` and
`sys.prefix` in their header. Run them under the interpreter you are making a claim about.

Both are **mutation-tested** — a check that cannot fail proves nothing (§0bw):

| mutation | caught by |
|---|---|
| `data-max-live-nodes` 8 → 9 | `loader`: `virtualised_live.dynamic.max_live_nodes` |
| `data-interaction` removed from a frozen dynamic row | `loader`: "the fixture stopped being dynamic" |
| one item dropped from `xhr_page2.json` | `loader`: "the mirror and xhr_page2.json have DRIFTED" |
| `xhr_page2.json` given a non-null `nextCursor` | `loader`: "the cursor chain does not terminate cleanly" |
| both captures describing one response | `loader`: "two captures cannot own one response" |
| a capture naming a file that does not exist | `loader`: "neither a corpus fixture nor a file in this directory" |
| `loadmore_live`'s 2nd click silently stops working | `browser`: 20 distinct ids against a declared 30 |
| the recycler APPENDS instead of recycling | `browser`: peak nodes **72** against a declared **8** |
| the exhausted control starts yielding items forever | `browser`: **DID NOT TERMINATE after 25 rounds** |

## `rel_next_headers.json` and `live_headers.json`

Two capture files, not one. `rel_next_headers.json` is **frozen ground truth that other gates
already parse by name** (`tools/verify_scraper.py` G16 and `tools/scraper_e2e.py` both open it), and
editing a frozen answer key to make room for new work is how an answer key stops being trustworthy
— so the dynamic five and the `xhr_page2.json` sidecar are described in `live_headers.json`
instead. `loader._HTTP_CAPTURES` lists both; `http_for()` merges them and a filename described
twice is a reported failure rather than a last-one-wins.

`live_headers.json` makes a **negative** point, which is the point of the whole P7 set: six plain
200s, **no `Link` header on any of them**, no `rel=next` anywhere in the markup. Nothing at the
HTTP layer and nothing in the served bytes reveals a single one of the missing items.

### What a capture records

The fixtures are files, so the HTTP layer of each response would otherwise be invisible — and
pagination can live in an **RFC 8288 `Link` header** while the body advertises none. These files
record the headers that *would* accompany each fixture:

* `link_next` / `link_prev` — the absolute URLs a correct `Link`-header parser must extract
  (non-null only for `static_page1` and `static_page2`; **null on all six dynamic responses**)
* `status` — 200 everywhere except `blocked_cloudflare.html` (**403**)
* `expect_items` — an independent second declaration of the DOM item count

Both files share one schema, documented inside each under `_schema` / `_fields` / `_why`.

`live_headers.json` also describes **`xhr_page2.json`**, which is a **sidecar**: a real file in this
directory that is deliberately *not* a `_DECLARED` row. A JSON-payload row would be handed to the
HTML-shaped tools — `tools/scraper_measure.py` soups every fixture whose `kind` is not `headers` —
and described as a document it is not. It is verified instead by `loader._xhr_endpoint_check`,
against the fixture that consumes it, which is the relationship that actually matters. A capture
naming a file that is neither a corpus row nor present on disk is still a failure.

---

## Counting rules a gate should use

```python
items      = soup.select("[data-item-id]")                    # every fixture, one rule
declared   = int(soup.body["data-expect-items"])
shape      = soup.body["data-pagination-shape"]
rel_next   = soup.find("link", rel="next")                    # head-level next, if any
```

For a **dynamic** fixture the same rule applies at every observation, and the counting is
cumulative — this is the one place a gate must not simply re-count at the end:

```python
seen = set()                                   # accumulate ACROSS rounds, never re-count at the end
peak = 0                                       # …and track the high-water mark separately
while rounds < CAP:                            # bounded: not terminating is a REPORTABLE result
    ids   = [e.get_attribute("data-item-id") for e in page.query_selector_all("[data-item-id]")]
    seen |= set(ids)
    peak  = max(peak, len(ids))
    ...
assert len(seen) == int(soup.body["data-total-items"])        # 50 on the recycler
assert peak      == int(soup.body["data-max-live-nodes"])     #  8 on the recycler
```

On `virtualised_live` those two assertions differ by **42**, and only the pair together
distinguishes a correct harvester from one that appended.

For the harvester's own rule, **transcribe** the `pagination_links` loop from
`ai_web_scraper.py` into the gate, or extract it by AST — do not import the module.

## Regenerating

`static_page1/2/3`, `loadmore`, `infinite`, `virtualised`, `consent_wall` and
`blocked_cloudflare` are hand-written and edited in place. `jsonld.html` and `nextdata.html` were
emitted from a single in-memory list so their DOM and their structured payload cannot drift; if
either needs to change, change **both copies together** and re-run the self-test — a gate asserts
they are equal.

The dynamic five were emitted deterministically (item prose composed from hand-written clause banks
with coprime strides, so every item is distinct and a regeneration is byte-identical) and are edited
in place from here. `xhr_list.html`'s inline mirror and `xhr_page2.json` are the same
change-both-together pair as `jsonld` — and `loader._xhr_endpoint_check` asserts it, so a one-sided
edit is a reported failure rather than a trap.

**After editing ANY fixture, run both checks and re-freeze:**

```
python3 -m tools.fixtures.scraper.browser_selftest    # FIRST — never freeze a broken fixture
python3 -m tools.fixtures.scraper.loader --regenerate # then paste the block over _DECLARED
python3 -m tools.fixtures.scraper.loader              # 400 / 0
```

The browser check comes first on purpose. A fixture whose JavaScript is subtly broken still parses
perfectly, so `loader.py` would happily freeze it and the corpus would then grade a pagination loop
against a page that never paginates.
