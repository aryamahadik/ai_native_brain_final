# P7 — Dynamic pagination (load-more · infinite scroll · the XHR shortcut)

**Design spec.** Written so implementation is execution, not invention. Every claim carries
`file:line` evidence read from the tree on 2026-08-08. Where I could not verify something without a
browser or a network call, it is marked **⚠️ MUST MEASURE** rather than asserted.

> ⚠️ **NUMBERING COLLISION, read this first.** `docs/SCRAPER_REBUILD.md:63` already uses **P7** for
> *"Pagination correctness & termination"* — a different, URL-shaped piece of work (does a resolved
> next-page URL stay on the registrable domain, does a cycle terminate, is the per-domain cap
> honoured on **both** the normal and the bypass path). **This document is the DYNAMIC-pagination
> phase** (load-more / infinite scroll / XHR). They are complementary, not the same thing, and they
> must not share a gate number. See §8.

> **A draft already exists.** `scraper_exhaust.py` (216 lines, written 2026-08-08 01:20) is a first
> cut of this module. It is **not wired** — `grep -n "exhaust" ai_web_scraper.py` returns only two
> unrelated hits (`:104`, `:3328`), and nothing in `tools/`, `server.py` or `docs/` references it.
> Its *shape* is right and this spec keeps it. Its *details* contain four defects that would make it
> silently do nothing on the default driver; each is named at the point where it bites (§1.4, §2.4,
> §3.5, §6.2). **This document supersedes the draft where they disagree.**

---

## 0. The gap, restated from the code

`process_html` asks the model to classify pagination into four kinds
(`ai_web_scraper.py:1558-1562`) and the crawl loop follows exactly one of them:

```
ai_web_scraper.py:3051-3054
            if pagination_type == "load_more":
                print(f"🖱️  Load-more pagination detected for {root_domain} — cannot follow automatically")
            elif pagination_type == "infinite_scroll":
                print(f"♾️  Infinite scroll detected for {root_domain} — cannot follow automatically")
```

Both branches print and fall through. The `has_next` gate below them is
`if has_next and next_href and pagination_type == "next_page"` (`:3068`), so a `load_more` or
`infinite_scroll` page **enqueues nothing** and the run moves to the next site having read page 1.
The run then reports `✅ COMPLETE!` (`:3120`) and the tracker marks the URL `open` with
`pages_scraped: 1` (`:2709-2714`) — a full, confident success receipt for a list we read the top of.
That is the silent-partial-result failure class this repo keeps re-earning (CLAUDE.md §0ba/§0bb).

Two compounding causes, both structural:

**(a) `scrape()` returns an HTML STRING** (`:710`). By the time `process_html` classifies the page
as infinite-scroll, the browser has navigated away. A `next_page` href survives that trip because it
is text; a click or a scroll does not — it needs a live page.

**(b) the control harvest is anchor-only.** `ai_web_scraper.py:1396-1406`:

```python
    # Extract pagination links from raw HTML BEFORE trafilatura strips them
    pagination_links = []
    for a in soup.find_all("a", href=True):
        href = a.get("href", "")
        text = a.get_text(strip=True)
        classes = " ".join(a.get("class", []))
        if "page" in href.lower() or "pagination" in classes.lower() or "next" in text.lower():
            pagination_links.append(f'href="{href}" text="{text}"')
```

`find_all("a", href=True)` — a load-more control is a `<button>` with **no href at all**, so it
never enters the candidate list. The model is then asked to classify a control it was never shown,
which is why `load_more` detection is unreliable in the first place, before we even get to the
question of following it.

---

## 1. Where the exhaust loop must live

### 1.1 The window in `scrape()`

Everything between the `page_source` poll and the `return`. Quoted verbatim,
`ai_web_scraper.py:668-710`:

```python
668     # Short adaptive wait: poll until body has content (max 6 s)
669     html = None
670     for attempt in range(6):
671         await asyncio.sleep(1)
672         try:
673             html = await driver.page_source
674         except Exception:
675             await _reset_driver()
676             return None
677         # Stop early once we have meaningful content (>500 chars)
678         if html and len(html) > 500:
679             break
680
681     if not html:
682         log.warning(f"Empty page_source for {url}")
683         return None
684
685     # SSRF (SEC-004/SEC-033): reject if a 30x during driver.get landed us on a non-public host.
686     if not await _assert_final_url_public(driver, url):
687         await _reset_driver()
688         return None
689
690     log.info(f"HTML fetched ({len(html):,} chars)")
691
692     # ── HARVEST (P6) ─────────────────────────────────────────────────────────
    …
700     if _clearance is not None and not _clearance.have(url):
701         try:
702             _ck = await driver.execute_cdp_cmd("Network.getAllCookies", {})
    …
710     return html
```

**Insert between `:688` and `:690`.** The exact ordering, and why each position is forced:

| # | step | line | why it must be here |
|---|---|---|---|
| 1 | poll | 670-679 | unchanged — its only job is "did the page render at all" |
| 2 | `if not html` | 681-683 | unchanged — exhausting a blank page is pointless, and `_reset_driver` on a dead `page_source` (675) must still win |
| 3 | `_assert_final_url_public` | 686-688 | **MUST precede exhaust.** Clicking and scrolling on a host the SSRF guard would reject is strictly worse than reading it once — it is interacting with an internal service. The P6 harvest is already ordered after this guard for the same stated reason (`:697-699`); exhaust inherits the rule. |
| **4** | **`await _exhaust(driver)`** | **NEW** | the driver is alive, the URL is proven public, the DOM is the one we want |
| **5** | **`html = await driver.page_source`** | **NEW** | **load-bearing.** `html` was captured at `:673`, *before* the exhaust. Skipping the re-read makes the entire feature a no-op that costs 45 s a page — the exact shape of a change that looks like it works. |
| 6 | `log.info("HTML fetched …")` | 690 | must report the **post-exhaust** size, or the log contradicts the file |
| 7 | P6 harvest | 692-709 | unchanged, and it is *better* here than earlier: an exhaust makes many XHRs and `__cf_bm` rotates, so the cookies harvested after it are the freshest ones |
| 8 | `return html` | 710 | unchanged |

### 1.2 `bypass_and_extract` is a SECOND fetch path and it needs the same call

`bypass_and_extract` (`:2519`) reads `page_source` at `:2560` and never goes through `scrape()`. Its
insertion point is identical in shape: after the SSRF re-check at `:2564`, before
`get_visible_text(html)` at `:2568`, with the same mandatory re-read of `page_source`.

This is not optional. That path serves the sites that challenged us — Cloudflare-fronted, JS-heavy,
modern — which is precisely the population most likely to be an infinite feed. Wiring only `scrape()`
would leave dynamic pagination broken on the half of the corpus that needs it most, and the run
would look healthy.

### 1.3 One path deliberately gets NOTHING

`webtool/search.py` drives `_get_driver()` / `get` / `page_source` directly for the §0br stealth
rescue. It reads single article/review pages, not lists. It must **not** gain exhaustion: it would
add up to 45 s to a web-search turn that already has a 25 s read deadline (`AGENT_WEB_READ_DEADLINE`).
Because the call lives inside `scrape()` and that path does not use `scrape()`, this is true by
construction — say so in a comment so nobody "fixes" it.

### 1.4 ⚠️ THE CHEAP TIER BYPASSES ALL OF THIS — and P6 made it the default path

`scrape()` returns from the clearance tier at `:646-650`, **before a driver exists**:

```python
646     if _clearance is not None and _clearance.have(url):
647         _html, _status = await _to_thread(_clearance.fetch, url)
648         if _html:
649             log.info(f"⚡ Cheap tier: {url} ({len(_html):,} chars, no browser)")
650             return _html
```

So once a domain has earned a clearance, an infinite-scroll page on that domain is served by
curl_cffi as **page-1-only HTML** — the exact bug P7 exists to fix, now on the fast path, and now
22× faster at being wrong. P6 did not cause the bug; it widened it.

**Rule.** A per-run memo, owned by the exhaust module and keyed by registrable domain:

```
_EXHAUST_HINT[domain] = {"kind": "static" | "load_more" | "infinite_scroll",
                         "endpoint": <url template or None>,
                         "cursor": {...} or None,
                         "seen_at": ts}
```

`scrape()`'s cheap-tier gate becomes a three-way decision:

- hint absent, or `kind == "static"` → **cheap tier** (today's behaviour, unchanged)
- `kind` is dynamic **and** an `endpoint` is known → **cheap tier + the XHR shortcut** (§7) — this is
  the good case, and the reason the endpoint is worth learning at all
- `kind` is dynamic **and** no endpoint → **decline the cheap tier, use the browser.** Correctness
  outranks the 22×. Log it as a decline with the reason, alongside the existing
  `↩︎  cheap tier declined` line at `:653`, so the cost is visible rather than mysterious.

The memo is per-RUN and in-process only. Persisting it would mean a stale endpoint from a previous
run silently producing an empty list on this one.

---

## 2. The control harvest

### 2.1 What replaces the anchor-only scan

Two harvests, not one, because they answer different questions:

- **In-page (JS, live DOM), owned by the exhaust module.** This is the one that *finds the control to
  click*. It must see `<button>`, `[role=button]`, `<a>` with no href, and elements whose only
  affordance is an `onclick` — none of which `find_all("a", href=True)` can reach.
- **Post-hoc (BeautifulSoup, `:1396-1406`), fed to the model.** Widen the selector so the model's
  `load_more` / `infinite_scroll` classification is made on evidence it has actually been shown.
  Today it is asked to classify from an anchor list that structurally cannot contain a load-more
  button, so the classification it returns is close to a guess.

Widened post-hoc selector (`process_html`, replacing `:1398`):

```python
_CTRL_SEL = "a[href], button, [role=button], [onclick], input[type=button], input[type=submit]"
for el in soup.select(_CTRL_SEL):
```

and the candidate line gains the fields the scorer uses — `tag`, accessible name, and any
`data-*` key/value whose name matches the cursor vocabulary. Keep the existing `[:30]` cap
(`:1406`); it is what keeps this out of the token budget.

### 2.2 The scoring rule

**Generic by construction. No per-site selectors, no domain table, ever.** Three independent signals,
summed; a candidate needs a positive total *and* at least one non-name signal to be trusted:

**(a) Accessible name — the primary signal, +3.**
Computed the way a screen reader computes it, in this order: `aria-label` → `aria-labelledby`'s
resolved text → `title` → `innerText`. Matched against a leading-anchored verb vocabulary:

```
^(load|show|see|view|more|older|next|earlier|previous replies|read)\b
```

Leading-anchored on purpose. An unanchored `/more/i` matches "Learn more about our privacy policy",
"Read more reviews on Trustpilot" and every footer on the web. Reject a name longer than
`~40` chars (a paragraph is not a button) and reject one that is purely a number (that is
numbered pagination, which `next_page` already owns and handles better).

**(b) `data-*` cursor vocabulary — +2.**
Any attribute whose **name** contains `page`, `offset`, `cursor`, `after`, `before`, `skip`,
`start`, `limit`, `next`, `more`; or whose **value** is a cursor-shaped token next to such a name.
This is the strongest *machine-readable* hint a control gives about its own semantics, it is
site-independent, and it is the one signal that survives a site with icon-only buttons and no
accessible name at all.

**(c) Position relative to the repeated-item container — +2, and −4 as a veto.**
First locate the container structurally (§2.3). Then, using `getBoundingClientRect()`:

- **+2** the control's top edge is at or below the container's **last** item's bottom edge, and its
  horizontal span overlaps the container's by ≥50%. That is what "the button under the list" means
  geometrically, on any site.
- **+2** (additive) the control is a descendant of the container's own parent — i.e. a sibling of the
  list, not something in a distant footer.
- **−4 veto** the control lies **above** the container's first item, or has zero overlap with its
  horizontal span. That is a filter bar, a sort control, or unrelated chrome. A "Show more" in a
  sidebar filter panel is the single most common false positive and this is what kills it.

**Hard exclusions**, applied before scoring: `width === 0 && height === 0` (hidden is not a control),
`disabled`, `aria-disabled="true"`, `aria-hidden="true"`, `[href]` pointing off-origin, and any
element already clicked this run (tracked by a marker attribute — see §3.4).

Pick the single highest scorer. Ties break on document order, so the choice is deterministic and a
re-run of the same page clicks the same button.

### 2.3 Locating the repeated-item container, generically

The draft's approach (`scraper_exhaust.py:77-85`) — *the element with the most children carrying
>40 chars of text* — is the right idea and is kept, with two corrections:

1. **It walks `document.querySelectorAll('body *')` and reads `textContent` on every child.** That is
   O(nodes × subtree) and it runs on a DOM this module is deliberately growing without bound.
   §3.5 and §6.2 explain why that is the thing most likely to break the module in production.
   Compute it **once**, on the first probe, and cache the container on the JS side
   (`window.__atmosList`), re-deriving only if that element leaves the document.
2. **Require structural similarity, not just text length**, so a `<main>` holding
   `[header, list, footer]` does not beat the actual list. Score a candidate on
   `(# children with >40 chars text) × (fraction of children sharing the modal child tagName)`.
   A real list is homogeneous; a page section is not.

### 2.4 ⚠️ The item identity must carry TEXT, not only a hash

The draft returns identity hashes only (`scraper_exhaust.py:88-92`) while its own docstring promises
*"items are harvested incrementally on every step rather than once at the end"* (`:31`). The code
does not do that — `seen` is a set of hashes (`:162`, `:204`) and nothing retains the prose. On a
virtualised list that makes the module able to *count* what it found and unable to *return* it (§3.3).

The probe must return, per newly-seen item, `{id, text}` with `text` clamped
(`≤ SCRAPER_MAX_ITEM_TEXT_LEN`, `ai_web_scraper.py:116`), and the module must accumulate the text.

---

## 3. Termination

Five conditions. Four of them are safety; exactly one of them is the *correct* stop.

| # | condition | knob | what it protects against |
|---|---|---|---|
| T1 | **item-identity stability across N consecutive steps** | `EXHAUST_STABLE_ROUNDS` (2) | the **correct** stop — the list is genuinely exhausted |
| T2 | **hard step cap** | `EXHAUST_MAX_STEPS` | a control that always re-appears; a page that re-renders the same button forever |
| T3 | **wall-clock cap** | `EXHAUST_MAX_SEC` | a slow feed; a step that hangs; the run budget (§5) |
| T4 | **item cap** | `EXHAUST_MAX_ITEMS` | producing more than the pipeline can consume (§5.3) |
| T5 | **DOM size cap** | `EXHAUST_MAX_NODES` / `_MB` | the machine (§6) |
| T0 | **the existing duplicate-content check** | `DEDUP_OVERLAP` (`:101`) | unchanged, and it operates one level up |

### 3.1 Why item-count stability alone is wrong, and what to use instead

**Ask "did any identity I have never seen appear?", never "did the count grow?"**

`react-window`, `react-virtualized`, TanStack Virtual, Angular CDK's virtual scroll and every
`content-visibility: auto` list **recycle nodes**: scrolling replaces the *contents* of a fixed pool
of ~8-20 divs rather than appending to it. The node count is flat from the very first step.

A naive count check therefore reports `stable` on step 1 and the module exits **immediately** having
scrolled once — and, being a count check, it reports that as `exhausted`, which is a confident
success message for a list we never entered. A **set of identities** is monotone under recycling:
`|seen|` grows whenever new content is rendered, regardless of how many nodes hold it.

Identity is a hash of the item's **own text**, never its DOM position — position is exactly what a
recycler changes. Prefer an explicit stable id when the site gives one
(`data-item-id`, `data-id`, `data-testid`, `id`), because two genuinely identical short comments
("+1", "same here") collide under a text hash and would under-count. Hash the first ~300 chars so a
lazily-hydrated tail does not change an item's identity mid-run.

### 3.2 Why the other four are still needed

- **T1 alone never fires** on a feed with an infinite backing store (a social timeline). Without T2/T3
  the loop runs until the wall-clock cap of the *whole run* (`SCRAPER_MAX_RUN_SECONDS`,
  `ai_web_scraper.py:112`) — one page eating a 3600 s budget while 40 URLs never get fetched.
- **T2 without T3** is unbounded in time: 40 steps × a 12 s lazy render = 8 minutes.
- **T3 without T2** is unbounded in *requests*: a feed that returns instantly makes hundreds of
  third-party requests inside 45 s. We are a single static IP with no proxy by design
  (`scraper_clearance.py:13-17`) — request *rate* is the resource we cannot get more of, and
  Cloudflare's documented abuse pattern is rate-limiting on the `cf_clearance` value
  (`scraper_clearance.py:37-39`).
- **T4/T5** are §5 and §6.
- **T0** is unchanged and remains the outer net. `_seen_duplicate_content`
  (`ai_web_scraper.py:336-347`) fingerprints the whole visible text, so a domain that ignores
  `?page=N` is still caught on the first repeat. Note the interaction: after exhaustion the page-1
  fingerprint now covers *all* loaded items, so it is strictly more distinctive than before —
  T0 gets slightly *less* likely to false-positive, not more.

### 3.3 The virtualised-list consequence the draft misses entirely

Correct termination is only half the problem. On a recycler, **the final `page_source` holds only the
last window** — so a perfect 40-step exhaust that saw 2,000 items returns HTML containing 8. Every
item is discovered, counted, logged in the receipt, and then thrown away by the `page_source` read at
step 5 of §1.1.

**Fix, in the module, on the already-flattened string — never on the live DOM.** After exhaustion,
compare `|seen|` against the identities present in the *final* probe. If the final DOM holds fewer,
splice the recovered items into the returned HTML string:

```
<div data-atmos-harvest="1">
  <article data-atmos-id="…">…escaped item text…</article>
  …
</div>
```

inserted immediately before `</body>` (append if absent). Requirements:

- **`html.escape()` every recovered text.** It is third-party content going into a string that
  BeautifulSoup will parse; not escaping it is a self-inflicted injection.
- **Do not mutate the live DOM.** Injecting a holding element into the running page can break the
  site's own virtualiser mid-scroll and would poison the very measurement we depend on.
- **Mark it.** `data-atmos-harvest` makes the splice auditable and lets a gate assert it happened.
- The splice is what makes `informative_page_text` (`:1257`) and therefore the model see the items:
  `<article>` survives the chrome-stripping `select(...).decompose()` at `:1268`, and trafilatura
  treats it as body content.

### 3.4 Idempotence of a click

Mark a clicked control (`data-atmos-clicked="<step>"`) and exclude marked elements from the next
harvest. Without it, a button that stays in the DOM after loading its batch is re-selected and
re-clicked forever, T1 never fires (each click *does* add items), and T2 becomes the only stop — 40
clicks where 3 were needed.

### 3.5 ⚠️ The termination check the draft actually performs will not run at all

`scraper_exhaust.py:167-170`:

```python
        probe = await driver.execute_script(f"return ({_PROBE_JS})()")
        if not isinstance(probe, dict):
            info["reason"] = "probe_unavailable"
            return info
```

Under the LEGACY driver (`SCRAPER_DRIVER=driverless` — the rollback target; since 2026-08-08 the
DEFAULT is `patchright`, whose adapter takes `execute_script(script, *args)` only and evaluates
through Playwright, so none of the three consequences below apply to it),
`Chrome.execute_script` is declared
`async def execute_script(self, script, *args, max_depth: int = 2, serialization: str = None, timeout: float = 2, …)`
(`selenium_driverless/webdriver.py:715-717`). Three consequences, in order of severity:

1. **`max_depth = 2`.** The return value is deep-serialized with
   `"maxDepth": max_depth` (`types/deserialize.py:133`) and rebuilt by `parse_deep`. An array whose
   `value` is absent because the depth budget ran out returns `JSUnserializable`
   (`types/deserialize.py:605-609`), and `seen.update(JSUnserializable)` raises — caught by the
   blanket handler at `:215` and reported as `error:TypeError`, i.e. **the module reports a page as
   un-exhaustible when the only thing that failed was serialization depth**.
   **⚠️ MUST MEASURE** whether `{ids: [...strings]}` survives `maxDepth: 2` — CDP's depth accounting
   for the top-level object is not something I can settle by reading. **Do not measure it; make it
   irrelevant** (fix below).
2. **`timeout = 2` seconds** for the whole CDP round trip. The probe walks
   `document.querySelectorAll('body *')` (`scraper_exhaust.py:78`) on a DOM this module is
   deliberately growing without bound. It gets slower every step until it exceeds 2 s, and then the
   module stops — reporting `error:TimeoutError` on precisely the largest, most valuable page. This
   is the §0ba/§0bb/§0bc defect in miniature: an inner cap smaller than the work it contains.
3. `PatchrightChrome.execute_script` (`scraper_patchright.py:191-203`) has **neither** knob and
   returns whatever `page.evaluate` gives — so the two drivers disagree about both fidelity and
   timeout, and a measurement taken on one says nothing about the other.

**The fix removes the whole class rather than tuning it: the probe returns a JSON STRING.**

```python
raw = await driver.execute_script(f"return JSON.stringify(({_PROBE_JS})())", timeout=…)
probe = json.loads(raw) if isinstance(raw, str) else None
```

A string is depth-1 under any serializer, identical under both drivers, and `json.loads` gives a
plain `dict` — so the `isinstance(probe, dict)` guard becomes meaningful instead of accidental.
Pass an explicit `timeout` sized per §5; because `PatchrightChrome.execute_script` does not accept
one, either add the kwarg there (`*, timeout: float = None`, ignored) or call through a small
`_eval(driver, js, timeout)` helper in the exhaust module that inspects the signature. **The adapter
route is preferable and must be paired with G23** ("both drivers, one surface",
`tools/verify_scraper.py:209`) or the two surfaces drift.

*(For the record, since it reads like a bug and is not: `JSObject` is
`class JSObject(JSRemoteObj, dict)` and `JSArray` is `class JSArray(list, JSRemoteObj)`
(`types/deserialize.py:278`, `:307`), so `isinstance(probe, dict)` **is** True when serialization
succeeds. The failure is depth and timeout, not type.)*

---

## 4. The XHR shortcut

### 4.1 Domain and events — passive only

**`Network`, and nothing else.**

```
Network.enable            { maxTotalBufferSize, maxResourceBufferSize }   ← command, once per page
Network.requestWillBeSent  → requestId, request{url, method, headers, postData}, type
Network.responseReceived   → requestId, response{status, mimeType, url, headers}
Network.loadingFinished    → requestId, encodedDataLength
Network.getResponseBody   { requestId } → { body, base64Encoded }         ← command, on demand
Network.disable                                                           ← command, on teardown
```

> ⚠️ **`Fetch.enable` IS FORBIDDEN.** `Fetch` is the *interception* domain: it **pauses every matching
> request** until the client issues `Fetch.continueRequest`, and it is reported to break Cloudflare
> challenges outright — a paused challenge request is a challenge that never completes, and the
> clearance economy (P6) never gets its cookie. `Network` observes; `Fetch` intervenes. We only ever
> need to observe. Any implementation that reaches for `Fetch.enable`, `Fetch.requestPaused`, or the
> deprecated `Network.setRequestInterception` is wrong.

**Enable per page, disable on teardown.** Two reasons, both real: the response buffer is per-page
memory we are already tight on (§6), and it bounds a CDP surface we have not proven is unobserved.
`Network.enable` is *not* among the documented CDP leaks Patchright patches (those are
`Runtime.enable` / `Console.enable` — `scraper_patchright.py:12`, and `verify_scraper`'s own note,
`grep -n "patches the Runtime.enable" tools/verify_scraper.py`), and it is what any browser with
DevTools open sends — but
**⚠️ NOT PROVEN HARMLESS**, so it stays scoped to the exhaust window rather than becoming permanent.

**Driver support is asymmetric and this is a blocker to plan for:**

- `selenium_driverless` has it: `Chrome.add_cdp_listener(event, callback)` at
  `selenium_driverless/webdriver.py:1448-1453`, delegating to
  `types/target.py:1053`, plus `wait_for_cdp` (`:1043`) and `get_cdp_event_iter` (`:1077`).
- `PatchrightChrome` **does not**. Its whole surface is
  `get`, `page_source`, `execute_script`, `execute_cdp_cmd`, `__aenter__`, `__aexit__`, `_process`
  (`scraper_patchright.py:87-95`), and `execute_cdp_cmd` is a bare `self._cdp.send(...)` (`:204-205`)
  — a *command* channel with no subscription. The underlying Playwright `CDPSession` does expose
  `.on(event, handler)`, so the adapter needs **one additive method**:

  ```python
  async def add_cdp_listener(self, event: str, callback):
      self._cdp.on(event, callback)
  ```

  Playwright delivers the event payload directly where driverless delivers `{"params": …}` —
  **normalise in the adapter, not at the call site**, or the two drivers hand the same code
  differently-shaped dicts and only one of them is ever tested.

  ⚠️ This is a change to `scraper_patchright.py`, which is **not** mine to write. It is additive and
  it must land with `G23` extended, because G23 derives the required surface from the call sites
  (`tools/verify_scraper.py:209-216`) — adding a method to one driver and not the other is exactly
  what that gate exists to catch.

### 4.2 Identifying the list endpoint

The list endpoint is not identifiable by URL shape (`/api/v2/reviews` and `/graphql` and
`/_next/data/…/reviews.json` are all it) and must be identified **by what its response contains**.

**Step 1 — cheap filters, applied on `Network.responseReceived`, before any body is fetched.**
`type` in `{XHR, Fetch}`; `status` 200-299; `mimeType` contains `json` (or the URL ends `.json`);
same registrable domain **or** a subdomain of it (an `api.` host is normal; a third-party host is
almost always analytics). Skip anything whose URL matches a well-known beacon vocabulary
(`/collect`, `/batch`, `/analytics`, `/telemetry`, `/log`, `/metrics`, `/gtm`, `/beacon`) — a
generic vocabulary, not a site list. Skip responses larger than `XHR_MAX_BODY_BYTES` (1 MB default).

**Step 2 — structural test on the body.** Walk the parsed JSON to a bounded depth (4) and collect
every array. A candidate array qualifies when:

- `len ≥ 3`, and
- every element is an object, and
- the elements are **similar**: the mean pairwise Jaccard similarity of the first 5 elements' key
  sets is ≥ 0.6, and
- elements carry ≥ 2 keys (an array of `{"id": …}` is a manifest, not content), and
- at least one element has a string value ≥ 40 chars (content has prose; a config blob does not).

Take the **longest** qualifying array; record its JSON path (`data.reviews`, `props.pageProps.items`,
`data.user.timeline.edges`) — that path is how the cheap tier will read page N.

**Step 3 — the anti-false-positive lock, and the reason this is trustworthy at all.**
We already hold the item identities harvested from the DOM (§2.4). **Require the candidate array to
intersect them.** Concatenate each element's string values, hash the first 300 chars with the same
function the DOM probe uses, and require ≥ 2 hashes (or ≥ 30% of the array) to be identities we have
already seen on the page.

Without this lock, a site's A/B-test config, its currency table, its "related products" rail and its
error-reporting queue all pass steps 1-2, and we would paginate one of them — producing a fast,
clean, entirely fictitious "list" with a green receipt. **An endpoint that does not demonstrably
contain the items on screen is not the list endpoint**, and if none qualifies the correct answer is
"no shortcut available; keep using the browser".

**Step 4 — the cursor.** Compare the request URL/`postData` across **two consecutive** qualifying
requests (i.e. capture the one the page makes on step 1 of the exhaust, then the one it makes on
step 2 — do not try to infer this from a single observation). Identify the parameter that changed and
classify it:

- **numeric monotone** (`page=2→3`, `offset=0→25`, `skip=…`, `start=…`) → synthesizable; carry the
  observed delta, never assume 1 or the page size.
- **opaque token** (`after=t3_abc`, `cursor=eyJ…`) → **not synthesizable.** Read the next value from
  the **response body** (`next`, `next_cursor`, `after`, `end_cursor`, `paging.next`, `links.next`,
  `meta.next_page`, or a `Link:` header with `rel="next"`). Body-derived always wins over
  param arithmetic even for the numeric case — it is what the site says, and it is the difference
  between following a list and guessing at one.
- **nothing changed** → the pagination lives in a header or in a POST body field; handle POST by
  diffing the parsed `postData` the same way; if still nothing, no shortcut.

### 4.3 Pitfalls, and what each forces

| pitfall | consequence if ignored | what the design does |
|---|---|---|
| **Auth headers.** The endpoint may need `Authorization`, `X-CSRF-Token`, a session cookie, or a per-request signature. | The cheap tier gets a clean `200` with `{"items": []}` or a `401` body that parses fine → **the list silently ends at page 1** and reports success. | Forward only a bounded **request-header allowlist** — `Accept`, `Content-Type`, `X-Requested-With`, `Referer`, `Origin`, and any `X-*` header observed on the captured request whose name matches a CSRF/token vocabulary. **Never `Authorization`, never `Cookie` beyond P6's four** (§7). And **verify** rather than trust: §7.3. |
| **Signed / HMAC cursors.** `?cursor=…&sig=…` where `sig` covers the cursor. | Synthesizing the next cursor produces a signature mismatch → 403 or an empty list. | Body-derived cursor only (step 4). A cursor we cannot read out of a response is a cursor we do not follow — fall back to the browser rather than guess. |
| **Per-page tokens.** Some endpoints mint a one-shot token per response. | Reusing it 403s on request 2. | Same mechanism: re-read every dynamic value from the *previous* response before each request. Treat the request as a template with named holes, not a fixed string. |
| **GraphQL POST.** One URL, many operations. | Keying on URL paginates the wrong query. | Key on `(url, operationName, the JSON path of the qualifying array)`, and diff `variables`, not the URL. |
| **Response-body eviction.** `Network.getResponseBody` only works while the body is in the buffer, and the buffer clears on navigation. | The body is gone by the time we ask for it. | Fetch the body on `loadingFinished`, in the handler, immediately. Never batch it to the end. Size the buffer explicitly in `Network.enable`. |
| **The endpoint returns rendered HTML, not JSON.** Common for "load more" on server-rendered sites. | The JSON test rejects it and we lose a perfectly good shortcut. | Accept `text/html` fragments as a **second** candidate class: run the same identity-intersection lock against text extracted from the fragment. Same rule, different parser. |
| **Rate limiting on the endpoint.** | A burst gets the domain 429'd and, worse, may burn the clearance. | The cheap tier already paces at `CLEARANCE_MIN_GAP_SEC` per domain (`scraper_clearance.py:63`, `:186-189`). §5 accounts for it. |

---

## 5. Budget nesting

> This codebase has shipped the *"an inner cap smaller than the outer budget"* defect **five times**
> (CLAUDE.md §0ba ×3, §0bb ⑦, §0bc ⑥). Every one failed **silently**, by discarding finished work or
> producing a plausible zero. The rule earned there: **whenever two limits govern one operation,
> assert the nesting.**

### 5.1 Every budget the exhaust loop introduces or inherits

Outermost → innermost. **Existing** budgets are cited; **NEW** ones are this phase's.

| # | budget | value | where | kind |
|---|---|---|---|---|
| B1 | `SCRAPER_MAX_RUN_SECONDS` | 3600 s | `ai_web_scraper.py:112`, checked `:2816` | existing |
| B2 | `SCRAPER_MAX_TOTAL_PAGES` | 500 | `:111`, checked `:2813`, incremented `:2819` | existing |
| B3 | `SCRAPER_MAX_RUN_USD` | 0 = off | `:136` | existing |
| B4 | per-URL `max_pages` → `page_limit` | caller | `:2785`, enforced `:3074`, `:2949` | existing |
| B5 | per-page navigation | `driver.get(timeout=20)` | `:664` | existing |
| B6 | per-page render poll | 6 × 1 s | `:670-679` | existing |
| **B7** | **`EXHAUST_MAX_SEC`** | draft 45 s | new | **NEW** |
| **B8** | **`EXHAUST_MAX_STEPS` × `EXHAUST_SETTLE_MS`** | draft 40 × 0.6 s = 24 s | new | **NEW** |
| **B9** | **per-step script timeout** | driverless default **2 s** | `webdriver.py:716` | **NEW (latent)** |
| **B10** | **XHR wait-for-response after a step** | new | new | **NEW** |
| **B11** | **XHR crawl budget (cheap tier)** | new | new | **NEW** |
| B12 | `CLEARANCE_MIN_GAP_SEC` | 1.0 s **per request** | `scraper_clearance.py:63` | existing |
| B13 | `clearance.fetch(timeout=20)` | 20 s | `scraper_clearance.py:171` | existing |
| B14 | `MISTRAL_MAX_RETRIES` | 4 | `ai_web_scraper.py:107` | existing |

### 5.2 The asserted ordering

```
B9  (script timeout)      <  B8/steps (per-step budget)
B8  (steps × settle)      ≤  B7  (exhaust wall clock)
B7  + B5 + B6             ≤  per-page allowance
per-page allowance × B2   ≤  B1
B12 × expected XHR count  ≤  B11
B11                       ≤  per-page allowance          ← and B11 is NOT inside B7 (§5.5)
```

Assert at import, in the module, and **fail loudly** rather than warn — following
`controller._check_budget_nesting()` (CLAUDE.md §0ba). The draft's check
(`scraper_exhaust.py:56-60`) tests only `B8 ≤ B7`, prints a note, and **omits B9 entirely** — which
is the one that actually fires (§3.5).

### 5.3 ⚠️ The inversion is real today, and it points the *other* way

The five documented instances were all "inner cap < outer budget". **This one is a producer larger
than its consumer**, which is the same defect wearing different clothes and is just as silent.

`EXHAUST_MAX_ITEMS = 2000` (`scraper_exhaust.py:48`). Downstream, per page:

| ceiling | value | line |
|---|---|---|
| model **input** | `SCRAPER_MAX_INFORMATIVE_CHARS = 240_000` chars, applied as a hard slice `[:…]` | `ai_web_scraper.py:120`, `:1290` (via `body =` at `:1388`) |
| model **output** | `MISTRAL_MAX_TOKENS = 30_000` | `:76`, used `:559` |
| items **retained** | `SCRAPER_MAX_ITEMS_PER_PAGE = 500`, hard `break` | `:117`, `:2071-2072` |

At a representative ~600 chars per review, 240,000 chars ≈ **400 items**. So the pipeline consumes
roughly 400 and the draft is configured to produce **2,000**. The other 1,600 are paid for in wall
clock, in third-party requests from our single static IP, and in DOM growth — and then **truncated
away by a slice at `:1290` with no log line anywhere.** The run reports more pages, more time, and
the same data.

**Fix: derive the cap, do not restate it.**

```python
# The extractor can only consume SCRAPER_MAX_INFORMATIVE_CHARS of text. Loading more items than
# that is not caution — it is work that is silently truncated at ai_web_scraper.py:1290.
_AVG_ITEM_CHARS = int(os.getenv("SCRAPER_EXHAUST_AVG_ITEM_CHARS", "600"))
EXHAUST_MAX_ITEMS = int(os.getenv(
    "SCRAPER_EXHAUST_MAX_ITEMS",
    str(min(SCRAPER_MAX_ITEMS_PER_PAGE, SCRAPER_MAX_INFORMATIVE_CHARS // _AVG_ITEM_CHARS))))
```

Raising one raises the other, and the relationship is visible at the definition — the anti-drift
pattern `G2`/`G4` already use for the item-key contract.

**Better, and worth costing before choosing:** *chunk* the exhausted page into ⌈chars/240k⌉ model
calls instead of truncating. That is what makes exhausting a 2,000-item feed actually worth doing,
and it multiplies extraction spend linearly — which is precisely why it is a decision to take with
the P0 ledger in hand (`llm_ledger()`, `ai_web_scraper.py:238`) rather than a default to slip in.
**Not specified here. Ship the derived cap first.**

### 5.4 ⚠️ Exhaust must be charged against B2, not treated as free

`_pages_processed += 1` (`:2819`) counts a *fetch*. After P7, one fetch can be 400 items — the
equivalent of ~16 conventional pages. Leaving the accounting untouched means `SCRAPER_MAX_TOTAL_PAGES
= 500` no longer bounds anything it was written to bound: cost, wall clock, or third-party traffic.

Charge it: `_pages_processed += 1 + (items_seen // ITEMS_PER_NOTIONAL_PAGE)` (25 is a reasonable
notional page). And the arithmetic on B1 must be stated plainly, because it changes the shape of a
run:

- today: `B1 / B2 = 3600 / 500 = 7.2 s` of budget per page, against a typical measured page cost of
  a few seconds.
- with a 45 s exhaust on every page: `3600 / (4 + 45) ≈ 73 pages` before the **clock** ends the run.

That is not necessarily wrong — 73 exhausted feeds may be worth far more than 500 first pages — but
it **must be reported**. A run that ends on B1 having covered 15% of its URLs while printing
`✅ COMPLETE!` (`:3120`) is the same lie this phase exists to remove. The final summary must
distinguish *finished* from *out of budget*, and name the URLs never reached.

**Recommended defaults given the above: `EXHAUST_MAX_SEC = 25`, `EXHAUST_MAX_STEPS = 25`.**
25 steps × ~25 items ≈ 625 raw items ≈ comfortably past the ~400 the extractor can take, at a
per-page cost that keeps a mixed run inside B1.

### 5.5 B11 cannot live inside B7

The XHR shortcut runs on the cheap tier, which paces at **1.0 s per request per domain**
(`scraper_clearance.py:186-189`). Fetching 400 items at 25/page is 16 requests ≈ **16 s of pure
sleeping**, before any network time — and a 2,000-item target would be 80 s. Nesting that inside a
25-45 s browser-exhaust clock guarantees it is cut off mid-list, and cut off is indistinguishable
from finished unless the receipt says so.

So `EXHAUST_XHR_MAX_SEC` is a **sibling** of B7, not a child, and it is sized from the pacing:
`ceil(EXHAUST_MAX_ITEMS / observed_page_size) × CLEARANCE_MIN_GAP_SEC × 1.5`. Assert it at the call
site against the per-page allowance.

---

## 6. Memory

**The threat is specific:** exhausting an infinite feed grows a DOM without bound — that is what
exhausting one *means* — and P9 wants concurrent tabs on a 24 GB box that also runs ArcadeDB
(`-Xmx4G` heap + `pageCacheMax=6G`, CLAUDE.md §0az) and the torch model stack. This is a safety
limit, not a tuning knob.

### 6.1 The Python side is the larger half, and the draft measures only the browser

For one page at the draft's 12 MB DOM ceiling:

| consumer | cost | evidence |
|---|---|---|
| `driver.page_source` → Python `str` | ~12 MB (more if non-ASCII) | `ai_web_scraper.py:673` |
| `BeautifulSoup(html, "html.parser")` in `process_html` | ~5-10× source in Python objects | `:1308` |
| **a second** `BeautifulSoup` in `informative_page_text` | again | `:1267` |
| trafilatura's own parse | again | `:1272` |
| `body` string + `numbered`/`content` copies | +2-3 × 240 KB | `:1426-1443` |

**≈ 150-250 MB resident for a single 12 MB page**, and P9 multiplies it by the tab count. A 12 MB
ceiling is *not* conservative once the string leaves the browser.

**Ceilings:**

```
EXHAUST_MAX_NODES   = 60_000     # primary — cheap to read, monotone
EXHAUST_MAX_HTML_MB = 6          # secondary — checked only when nodes cross 80% of the above
```

Both are per page. 6 MB rather than 12: at ~600 chars/item the ~400 items the extractor can consume
(§5.3) are well inside it, so the tighter ceiling costs nothing we could have used.

### 6.2 ⚠️ Measure node count, not `outerHTML.length`

`scraper_exhaust.py:114`:

```javascript
    bytes: document.documentElement.outerHTML.length
```

`outerHTML` **materialises the entire document as a JS string on every probe** — a 12 MB DOM
allocates ~24 MB of UTF-16 (per step, 40 times) purely to read a length we then throw away. It is
the single most expensive line in the module, it scales with exactly the thing we are growing, and
it is a large part of why the probe will breach the 2 s script timeout (§3.5).

Use `document.getElementsByTagName('*').length` — a live `HTMLCollection`, effectively free — as the
primary signal, and reach for a byte estimate only when nodes cross 80% of `EXHAUST_MAX_NODES`.
`performance.memory.usedJSHeapSize` is a useful third reading where present (Chrome-only, may be
absent) — report it, never gate on it.

### 6.3 What happens when a ceiling is hit

1. **Stop exhausting. Do not fail the page.** Everything loaded so far is good data.
2. Break with `reason = "dom_node_cap" | "dom_size_cap"` and **`capped: True`**.
3. **The receipt must ride out to the caller and into the output record.** A capped list is a
   *partial* list, and the one unacceptable outcome is reporting it as complete — that is the
   §0h "no silent truncation" contract every `evidence_tools` receipt already carries, and the
   `SCRAPER_MAX_INFORMATIVE_CHARS` slice at `:1290` is the standing counter-example we are not
   repeating. Add `"exhaust": {...}` to the record appended at `:3027-3032`, and surface
   `capped` in `url_tracker` so `<name>_status.json` shows it.
4. Free eagerly on the Python side: `del soup` / `del cleaned` once `body` exists, so the two soups
   do not co-exist with the extraction call.
5. **Do NOT prune the live DOM** to make room. Detaching harvested nodes breaks the site's own
   virtualiser and corrupts the final `page_source`. The correct lever for "we cannot hold it all"
   is §3.3's incremental text harvest — carry the items in Python, not in the page.

---

## 7. The handoff to P6

Once an endpoint is known, pagination should run through curl_cffi on the earned clearance with **no
browser at all**. This is the payoff: P6 made a *page* cheap; this makes a *list* cheap.

### 7.1 The shape

```
browser, page 1        →  passes the challenge, renders the list, exhaust observes 2 XHRs
                          ↓  learn: endpoint + JSON path + cursor mechanism  (§4)
                          ↓  P6 harvests cf_clearance + __cf_bm + the exact UA   (ai_web_scraper.py:700-709)
curl_cffi, pages 2..N  →  the SAME endpoint, cursor advanced from each response body
                          ↓
items appended to the page-1 set, spliced into the returned HTML (§3.3)
```

`scraper_clearance.py:19-26` describes exactly this and its module header already promises the XHR
half: *"every remaining page of that domain, **and its JSON/XHR endpoints**"* — Turnstile
pre-clearance extends `cf_clearance` to XHR/API endpoints on the same zone (`:8-9`). The mechanism
is already argued for; this is the code that uses it.

### 7.2 The additive surface P7 needs from P6

`scraper_clearance.fetch()` (`:171`) is HTML-shaped: no custom headers, no POST, and it runs
`looks_challenged()` on the body. One additive function, in **P6's file, by P6's owner**:

```python
def fetch_raw(url, *, method="GET", headers=None, body=None, timeout=20.0):
    """(text, status, resp_headers) or (None, None, None). Same clearance, same pacing, same
    re-challenge detection. `headers` are MERGED OVER the clearance's own — the User-Agent is
    never overridable, because the cookie is bound to it (module header, ⚠️ line 27)."""
```

Non-negotiable properties, all inherited rather than re-implemented:

- **The UA stays byte-identical.** `entry["user_agent"]` wins over any caller header. A caller
  copying the observed XHR's UA header would be copying the same string anyway — but "would be" is
  not an invariant, and this one is load-bearing (`scraper_clearance.py:27-30`).
- **`impersonate` unchanged** — the TLS fingerprint must keep matching the UA (`:88-96`).
- **Pacing unchanged** — `CLEARANCE_MIN_GAP_SEC` per domain, counted per *request*, and an XHR crawl
  makes many (§5.5).
- **`looks_challenged()` still runs** and still calls `forget()` (`:200-202`). A challenge must never
  be returned as data — which for a JSON endpoint means a challenge HTML body must never reach the
  JSON parser and become "0 items".

### 7.3 The cookie boundary is P6's deliberate line and P7 does not cross it

`CLEARANCE_COOKIES = ("cf_clearance", "__cf_bm", "__cflb", "cf_chl_rc_m")` (`:59`) with the stated
reason: *"forwarding a session cookie we do not understand is how a crawler ends up acting as a
logged-in user it never meant to be"* (`:56-58`).

A list endpoint may well need a session cookie or a bearer token. **The answer is not to widen the
allowlist.** It is:

1. Attempt the shortcut with the clearance cookies plus the bounded request-header allowlist (§4.3).
2. **Verify the first cheap-tier response** against the DOM identities we already hold — the same
   intersection lock as §4.2 step 3. `200 OK` proves nothing: an auth-gated endpoint commonly answers
   200 with an empty array, and an empty array is exactly what "the list is finished" looks like.
3. On mismatch, empty result, non-2xx, or a re-challenge: **`_EXHAUST_HINT[domain]["endpoint"] = None`
   and fall back to the browser for that domain, for the rest of the run.** One failed verification
   is enough; retrying an auth-gated endpoint is retrying a decision, not a flake.

### 7.4 Where the decision is made

In `scrape()`, at the cheap-tier gate (`:646`), per §1.4. The three-way decision belongs there
because that is the only place that knows the driver has not been created yet — which is the entire
saving.

Ordering that must not move: `_ssrf_pin(url)` (`:632`) runs **before** any of it, and the same gate
must run on the **endpoint URL** too. The endpoint came off a scraped page; it is exactly the input
`_ssrf_pin` exists to distrust, and it will often be a *different host* (`api.example.com`) from the
one already validated.

---

## 8. Gates

`G25` is the highest live gate; `G26`/`G27` are reserved-but-unwritten placeholders for PAGINATION
and EXTRACTION — `grep -n "NUMBERING. The TODO block below reserved" tools/verify_scraper.py`, which
records that reusing a gate number is "how a red gate gets attributed to the wrong subsystem".
(⚠️ Cited by grep, not by ordinal: that file is under concurrent edit and both of this section's
line numbers moved ~78 lines while this document was being written — `SCRAPER_REBUILD.md`'s own
warning, *"gate counts move; gate names do not"*, earned the hard way.)
`G26` belongs to the rebuild-doc's P7
(URL-pagination correctness). **This phase takes G28-G31.**

| gate | pins |
|---|---|
| **G28** | **Placement.** By AST: the exhaust call sits after `_assert_final_url_public` and before the `return` in `scrape()`; `page_source` is **re-read** after it (mutation test: delete the re-read → red); the same pair exists in `bypass_and_extract`; `webtool/search.py`'s path does **not** reach it. |
| **G29** | **Termination, on synthetic DOM fixtures, no browser.** Drive the pure-Python half with a scripted probe sequence: a **recycler** whose node count never changes must still terminate on identity stability and must report every identity (negative control: a count-based check reports `exhausted` at step 1); an infinite feed terminates on the step cap with `capped: True`; a re-appearing button is clicked once. Plus the §3.3 splice: `|seen| > final` ⇒ `data-atmos-harvest` present and every text HTML-escaped. |
| **G30** | **Budget nesting, arithmetically.** `B9 < B8/steps ≤ B7`; `EXHAUST_MAX_ITEMS` is **derived** from `SCRAPER_MAX_INFORMATIVE_CHARS` and never a bare literal (mutation: hardcode 2000 → red); `EXHAUST_XHR_MAX_SEC ≥ ceil(items/page_size) × CLEARANCE_MIN_GAP_SEC`; the import-time assert **raises**, not warns. |
| **G31** | **The XHR shortcut is passive and verified.** `Fetch.enable` / `Fetch.requestPaused` / `setRequestInterception` appear **nowhere** in the module (source assert — this is the one that must never regress); endpoint selection requires the identity-intersection lock (feed it an analytics payload with a 50-element array → **rejected**; feed it the real list → accepted); `assert_public_url` runs on the endpoint URL; a `200` with an empty array is treated as *unverified*, not as *finished*; and P7 never adds a name to `CLEARANCE_COOKIES`. |

All four run with **no network, no browser, no LLM, no DB**, consistent with `verify_scraper`'s
existing contract. The termination and endpoint-selection logic must therefore be **pure functions
over probe/response dicts**, with the driver calls confined to a thin async shell — that is a design
constraint on the implementation, not a testing afterthought.

---

## 9. Open questions — say so rather than guess

1. **⚠️ MUST MEASURE — does `maxDepth: 2` truncate a nested array under driverless?** §3.5's
   JSON-string fix makes the answer irrelevant, which is why it is the recommendation. If someone
   prefers the native path, this must be measured on a live driver first, not reasoned about.
2. **⚠️ NOT PROVEN — is `Network.enable` observable to anti-bot vendors?** It is not among the
   documented CDP leaks Patchright patches, and DevTools sends it routinely. That is an argument, not
   a measurement. Scope it to the exhaust window; if a block-rate regression appears after P7, this
   is the first thing to A/B.
3. **Unmeasured — the probe's real cost per step on a large DOM.** Everything in §3.5/§6.2 says it is
   the binding constraint; nobody has timed it. Instrument the first implementation
   (`t_probe_ms` per step in the receipt) so the step budget is set from data.
4. **Unspecified by choice — chunking the extractor** (§5.3). Exhausting to 2,000 items only pays if
   the extractor can consume them, and that is a spend decision to take with the P0 ledger in hand.
5. **Not addressed — `EXHAUST_ENABLED` default.** The draft ships `1`
   (`scraper_exhaust.py:43`). Given §5.4's effect on the shape of a run, the honest first release is
   **default ON with the derived caps of §5.3/§5.4 in place**, and a `scraper_baseline` before/after
   on the same URL set. Turning it on and *also* leaving `EXHAUST_MAX_ITEMS = 2000` would produce a
   run that is 5× slower and returns the same data — which would read as "P7 made things worse".
