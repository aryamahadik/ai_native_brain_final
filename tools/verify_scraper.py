"""Gate: the web scraper's COST LEDGER and its BYPASS FOUNDATION (browser identity).

    python3 -m tools.verify_scraper        (no network, no DB, no browser, no LLM)

WHY THIS FILE EXISTS — it is PHASE 0 of a scraper rebuild: instrument, then gate, then change.
G6-G10 are PHASE 1: the fingerprint work that closes the measured headless penalty.

The scraper runs ONE model (codestral-2508) for FIVE different jobs — query variations, URL
relevance filtering, page extraction, block diagnosis, pagination-URL resolution — and until the
ledger landed it emitted stage logs but NO token or cost receipt. Every "this will cut cost by X%"
claim was therefore arithmetic over a GUESSED token profile. The ledger is the prerequisite for all
of it, so it has to be gated before anything is optimised on top of it:

  G0  ENVIRONMENT. Reported, and reported HONESTLY. A missing optional package is an operator fact
      (SKIP + the remedy), a missing load-bearing one is a FAIL. This mirrors verify_chat_extraction,
      which exists because PDF/Excel attachments were broken in production for the whole life of the
      feature while every gate ran green in a developer's hand-provisioned interpreter.

  G1  THE LEDGER IS REAL AND PER-JOB. Not "the source mentions record_llm_usage" — the functions are
      lifted out by AST and EXECUTED, so the arithmetic, the per-job split, the snapshot copy and the
      never-raises contract are all measured rather than asserted about prose. A ledger that silently
      folded every job into one bucket, or that leaked its live dict to a caller who then mutated it,
      would read exactly like a working one from the outside.

  G2  EVERY CALL SITE IS LABELLED. An unlabelled call defaults to the "unknown" bucket, which is the
      one failure mode that makes the whole receipt useless while still producing a plausible total.
      Asserted on the AST CALL NODE, never on a substring — CLAUDE.md records a gate that went green
      because a COMMENT it had just written contained the words the check was searching for.

  G3  THE CAP IS ENFORCED BEFORE THE CALL. A spend ceiling checked AFTER the request cannot bound the
      request that trips it; it can only notice afterwards. So the ordering inside the retry loop is
      itself part of the contract, and is asserted structurally (statement index within the loop
      body), not by line number and not by grep. The re-raise is gated too: if LlmBudgetExceeded were
      swallowed by the generic `except Exception`, the loop would treat the cap as a transient error
      and spin through its whole backoff ladder against a ceiling it can never get under.

  G4  THE FROZEN DOWNSTREAM CONTRACT. brain/ingest_scrape.py turns scraped items into KG signals by
      reading specific keys off each item, and reads specific keys off each page record in the run
      file. Nothing type-checks that seam and nothing fails loudly when it drifts — a renamed key
      yields a signal with a None field, i.e. a quieter, emptier knowledge graph. This gate is what
      makes the LATER phases (extraction/pagination rework) safe to attempt: it goes red the moment
      the producer stops emitting what the consumer reads.

  G5  All three modules still parse.

── PHASE 1, the BYPASS FOUNDATION ────────────────────────────────────────────────────────────────
Measured basis (arXiv 2606.14525, 40,000 page visits from a DATACENTER IP): Chromium HEADLESS was
soft-blocked 15.2% of the time versus 7.2% HEADED. Production is Linux, and server._webscrape_headless()
makes headless the default on any non-Darwin platform — so every production scrape has been running in
the 15.2% arm. No proxies are used, deliberately: Cloudflare detects residential proxy pools, and a
single static IP satisfies cf_clearance's IP binding for free. That makes the remaining lever
FINGERPRINT CONSISTENCY — one coherent, unchanging, plausible desktop identity — and these four gates
are what stop that identity silently coming apart.

  G6  THE FINGERPRINT HELPERS ARE CORRECT. clean_ua/ua_brands are lifted by AST and EXECUTED against
      real UA strings, because the failure mode here is a subtly WRONG string, not a missing one — and
      a wrong one is invisible to any structural check. In particular: removing `HeadlessChrome` while
      leaving the full build number (`143.0.7499.4`) re-introduces the very tell the token removal was
      meant to erase, since shipped Chrome reports a REDUCED build (`143.0.0.0`).

  G7  THE IDENTITY IS ACTUALLY APPLIED. A clean UA header contradicted by HeadlessChrome client hints
      is a WORSE signal than not patching at all, so `userAgent` and `userAgentMetadata` must go out in
      ONE Network.setUserAgentOverride call. The override must also be UNCONDITIONAL: measured live,
      on a box where selenium_driverless replays a cached headful UA the string needs no change, and
      skipping the call left `navigator.userAgentData.brands` EMPTY — which is itself a tell, because
      real Chrome always sends brands. Device metrics stay HEADLESS-only (headful under Xvfb has a real
      screen, and replacing a true value with a synthetic one buys a detectable surface for nothing),
      and every CDP call is individually guarded so a fingerprint nicety can never fail a scrape.

  G8  NO 800x600. --window-size must be added OUTSIDE the headless conditional. It used to be
      headful-only, so every production run inherited Chrome's headless 800x600 default — implausible
      for a desktop and one of the cheapest checks a vendor makes, and ALSO a data-quality bug, since
      responsive and lazy-loading pages render differently at 800px. Proven structurally (the AST
      position of the add_argument call relative to `if HEADLESS`), never by substring.

  G9  DETERMINISTIC BINARY. Left to selenium_driverless, find_chrome_executable() iterates a SET built
      from PATH x {google-chrome, chromium, chromium-browser, chrome, google-chrome-stable}. Python
      randomises str hashing per process, so on a box with more than one installed THE BINARY THAT
      LAUNCHES DIFFERS BETWEEN RUNS. That is fatal twice over: an identity whose GPU/codec/UA strings
      change run-to-run is a STRONGER bot signal than any single tell, and a block-rate measurement
      taken across runs that silently alternated binaries measures nothing at all. So the pick must be
      ours, ordered, real Chrome first — and the not-found path must name SCRAPER_CHROME_BIN, because
      deploy/setup.sh installs only Playwright's Chromium under /opt/ms-playwright, which is not on
      PATH and which find_chrome_executable() cannot see.

  G10 --disable-gpu IS OPT-IN. It forces the SwiftShader software renderer, whose
      WEBGL_debug_renderer_info string is a known headless value. Chrome 137 removed the automatic
      SwiftShader fallback, so the honest states are "real WebGL" or "none" — not "a renderer string
      that advertises headless". The DEFAULT is proven by executing the module-level assignment against
      an environment where nothing is set, which is the state of a freshly provisioned box.

── PHASE 2, FREE EXTRACTION WINS ─────────────────────────────────────────────────────────────────
Measured basis (the P0 cost ledger, on real runs): the `extract` job is ~98% of this scraper's model
spend and ~68% of THAT is OUTPUT tokens — the model retyping page text we already hold in memory. P2
deletes model calls that never needed to happen: a page that already publishes its content as
schema.org JSON-LD is read deterministically, and a relative next-page href is resolved by urljoin
instead of by a second model call. Both are free and both are EXACT, which is the part that makes
them worth gating: a deterministic reader that quietly reads the WRONG thing is a cost win and a
correctness regression at the same time, and the cost win is the half that gets noticed.

  G11 THE FAST PATH ACTUALLY YIELDS ITEMS. structured_items and its helpers are lifted by AST and
      EXECUTED against the real jsonld.html fixture — because "it returns []" and "it returns 12
      correct items" are indistinguishable from any structural check, and [] is the failure mode
      (fall through to the model, pay the bill, notice nothing). Every item is checked against the
      G4 downstream contract, including the C1 rule that `text` must be non-empty: build_signals
      DROPS an item with no text, so emitting one is silent data loss dressed as a free extraction.
      Ratings are checked as PRESERVED — compared against an independent walk of the raw payload,
      not merely "is a float".

  G12 THE ItemList WRAPPER IS WALKED. This is the bug the fixture caught, so it is pinned. The
      standard schema.org shape is ItemList -> itemListElement[] -> ListItem -> item -> Review;
      a walk that does not descend through `item` collects 12 ListItem wrappers, finds no reviewBody
      on any of them and returns ZERO — silently, on the single most common review markup. Proven
      BEHAVIOURALLY (the Review is reached) and then proven NON-VACUOUS by re-executing a mutated
      copy of the real function with `item` removed from its descent keys and watching it collapse.

  G13 THE FAST PATH IS CORRECTLY GATED. Four independent properties, all structural: it runs BEFORE
      informative_page_text (which is where <script> is decomposed — after that the payload is gone
      and the pass always returns nothing, silently); it is SKIPPED when a topic scope was requested
      (a deterministic reader cannot judge relevance, and returning the unfiltered set would look
      like a win and be a regression); it is wrapped so it can never break a page; and it only fires
      at SCRAPER_STRUCTURED_MIN_ITEMS or more. The scope guard is not read, it is EVALUATED — the
      real `if` test node, against all four combinations of the two scope arguments.

  G14 SENTIMENT IS SCALE-NORMALISED. schema.org has no sentiment field, so it is derived from the
      rating — and the extraction prompt's bands ("positive >= 7.0, neutral 4.0-6.9") are written
      for a 10-POINT scale. Applied to a raw 5-star value they call a PERFECT review "neutral", and
      the deterministic path and the model path would then disagree about the same page while both
      looked healthy. Executed at both scales, including the boundaries.

  G15 THE LLM PAGINATION RESOLVER IS GONE. The `pagination_resolve` job is deleted, so the
      assertion is that it STAYS deleted: no model call under resolve_next_page_url, urljoin does
      the work, and — the part that a deletion most easily takes with it — assert_public_url still
      guards every path that returns a URL. The surviving job labels are exactly G2's EXPECTED set,
      read from there rather than counted twice.

  G16 rel=next / rel=canonical ARE READ CORRECTLY. Executed against every HTML fixture, with the
      expected values READ FROM loader.py's frozen table rather than written here — a second copy of
      "static_page3 has no next page" would rot independently of the first. canonical_url is
      cross-checked against the header capture's request_url: two files, written independently,
      asserting the same truth.

── PHASE 3/4, PROMPT-DRIVEN EXTRACTION ───────────────────────────────────────────────────────────
The user can now type WHAT TO EXTRACT in plain language ("every pricing tier with its monthly price
and included features") and the run extracts THAT instead of the generic review/sentiment shape.
`derive_extraction_schema` turns the ask into a fixed field list ONCE per run; `process_html`
extracts against it; `envelope_item` wraps each custom record so it ALSO satisfies the frozen item
contract G4 pins. With no prompt every one of these paths is inert and behaviour is exactly as
before — which is itself a property worth gating, since a "new mode" that leaks into the default
mode is the cheapest way to break a working feature.

  G17 THE ENVELOPE IS WHAT MAKES A PROMPT-DRIVEN SCRAPE REACH THE KG AT ALL. A custom record is
      {tier_name, monthly_price, included_features} — it has no `text`, and build_signals does
      `if not body: continue`. So WITHOUT the envelope every record is dropped and the run reports
      success having written NOTHING: no error, no warning, an empty graph. That is SILENT TOTAL
      DATA LOSS, and it is invisible to every structural check, so envelope_item is EXECUTED and
      then the real brain.ingest_scrape.build_signals is RUN over its output. The counterfactual is
      run too — the same records UN-enveloped yield zero signals — because "3 signals came out" only
      means something next to "0 came out without this".

  G18 THE UNTRUSTED PAYLOAD IS CLAMPED. `fields` is the ONE un-enumerated key in the item: every
      other key is a name this code chose, with a type and a range it checks, while `fields` carries
      whatever shape the user asked for filled with whatever a third-party page said through a
      model. That makes it the obvious way to push an unbounded blob into the KG — 500 keys, a
      megabyte string, a ten-thousand-element list — and the only reason it is safe is that
      _sanitize_item bounds it in every direction. Executed against exactly those payloads, plus a
      non-dict `fields`, which must be REMOVED rather than stored (a list is not a payload, and
      storing it would hand every downstream `.get()` a type it does not expect).

  G19 THE SCHEMA IS PINNED, NOT DERIVED PER PAGE. Derived per page, page 1 returns {price}, page 2
      {cost}, page 3 {price_usd} — and 40 pages become a ragged pile instead of a table, which is
      the entire value of the feature. So derive_extraction_schema must not be reachable from
      process_html, and the schema must arrive as a PARAMETER. The prompt must also be REPLACED
      rather than appended: asking for the user's fields AND the generic review/sentiment shape in
      one prompt yields items that are half one shape and half the other, and §0ba already records
      that an instruction CONFLICT is obeyed worse than either instruction alone. Proven by the
      absence of an AugAssign in that branch — with the sibling branch's real `+=` used as the
      non-vacuity control, so the detector is known to detect appends.

  G20 FAILURE IS ALWAYS "EXTRACT NORMALLY", NEVER "EXTRACT NOTHING". {} from
      derive_extraction_schema means "no schema, use the generic extractor" — so every failure path
      must reach it: no prompt, whitespace, the knob off, a model that raises, unparseable JSON, a
      schema with no usable fields. If any of those instead produced a half-schema or an exception,
      a transient model failure would turn into a run that extracted the wrong shape or no shape at
      all. Executed with a stub model, including the case that proves the {}s are not vacuous (a
      valid response really does yield a schema), and including the assertion that an EMPTY prompt
      never reaches the model at all.

  G21 THE LINE-RANGE ARM IS OFF AND CANNOT LEAK. See the gate's own header for the three paired A/B
      runs that killed it. The damage lands in `normalized_text` — the KG's semantic input — so this
      is not a dormant cost experiment, it is a correctness hazard held behind one default.

── PHASE 5, REPLACING THE BROWSER DRIVER ─────────────────────────────────────────────────────────
`selenium-driverless==1.9.4` is licensed CC BY-NC-SA 4.0 — "Non-commercial use only!" per its own
PyPI summary, with a clause excluding any business profiting >= $7,000/month — and was last released
2024-10-22. This is a hosted, commercial, multi-tenant product, so that is a licence exposure rather
than a technical preference. Patchright (Apache-2.0) is the replacement: a Playwright fork that
patches the Runtime.enable / Console.enable CDP leaks at framework level.

  G22 THE CROSS-MODULE DRIVER CONTRACT. The risk of this phase is NOT in the scraper. webtool/
      search.py calls `_s._reset_driver()` / `_s._get_driver()` / `await d.get(url, timeout=…)` /
      `await d.page_source` BY NAME, from another thread on another event loop — the stealth-rescue
      path for the WEB SEARCH lane (§0br), inside a `try` that turns any failure into one printed
      line and `None`. Move a name or a signature and web search silently loses its ability to read
      bot-walled pages while every scraper test stays green. The required surface is DERIVED from
      search.py, never written down here: a hardcoded copy would rot apart from the caller exactly
      the way a second copy of G4's item keys would, with both halves passing.

  G23 BOTH DRIVERS, ONE SURFACE. The adapter is discovered from the dispatch site rather than named,
      and SKIPs cleanly if it does not exist yet. Its members are then EXERCISED, not inspected: the
      two live call shapes are replayed against a fake Playwright page, because `await d.page_source`
      needs an awaitable PROPERTY (an `async def` compiles, reads correctly and raises), and because
      search.py passes a timeout in SECONDS while Playwright wants MILLISECONDS — a missing x1000
      turns a 12-second budget into 12ms and every rescue fails instantly, which looks like the sites
      got harder.

  G24 THE IDENTITY APPLIES TO BOTH. MEASURED: Patchright launched with its own documented
      best-practice config still reports `HeadlessChrome` in navigator.userAgent while its client
      hints say "Google Chrome 151", and window.screen is 800x600 — the exact UA/hints MISMATCH P1
      established is worse than patching neither, plus the 800x600 G8 fixed. Patchright closes the
      CDP leaks and nothing else. AND IT WOULD FAIL SILENTLY: G7 proves every CDP call in
      `_apply_identity` is swallowed, and the UA branch is gated on the value `execute_script`
      returned — so an adapter missing that member leaves `ua` empty, skips the override entirely,
      and logs NOTHING.

  G25 THE ORPHAN SWEEP IS DRIVER-AGNOSTIC. `pkill -f 'selenium_driverless_'` keys on the temp-profile
      prefix ONE library happens to use. A new driver names its profile differently, the match finds
      nothing, and `pkill … || true` exits 0 either way — so orphaned Chromes accumulate with nothing
      logged and no test failing. The patterns that actually REACH pkill are traced through the
      sweep's own dataflow (not merely the strings it mentions — it names its legacy tag in a log
      line, which made a mention-based reading report coverage the sweep no longer had), and run
      against synthesised argv for both drivers plus an ordinary user's Chrome on macOS AND Linux.
      The safety guards are asserted too: no sweep while a run is live, and never from the child.

── PHASE 6, THE CLEARANCE ECONOMY ────────────────────────────────────────────────────────────────
A challenge passed in the browser leaves a `cf_clearance` cookie bound to the ISSUING IP, USER-AGENT
AND DEVICE (Cloudflare's own documentation), and Turnstile pre-clearance extends it to XHR/API on the
same zone. This deployment uses NO PROXY by design, so its single static egress satisfies the IP
binding for free — which turns the browser from a per-page cost into a ONE-OFF ADMISSION FEE: earn
the clearance once, then serve the rest of that domain over curl_cffi. MEASURED LIVE: 2.45s in the
browser, then 0.11s on the same domain (22x), identical content.

That win sits on four properties that all fail SILENTLY when they break — a leaked session cookie
looks like a working scrape, an interstitial stored as content looks like a page with odd text, a
mismatched TLS identity looks like the site got harder, and a skipped SSRF check looks like nothing
at all. scraper_clearance.py is IMPORT-SAFE (it degrades to a no-op when curl_cffi is absent), unlike
ai_web_scraper.py, so unusually for this file G26-G30 IMPORT AND EXECUTE the module under test.

  G26 THE COOKIE ALLOWLIST IS A SECURITY BOUNDARY. The browser jar we harvest from holds every
      cookie that domain has ever set on the profile, and a scraped page can Set-Cookie anything it
      likes. Forwarding a session cookie we do not understand is how a crawler ends up acting as a
      logged-in user it never meant to be — and it would then carry that identity to every page of
      the crawl, on a tier whose whole point is that it runs unattended. `remember()` is EXECUTED
      against a mixed jar and only the four allowlisted names may survive.

  G27 A CHALLENGE IS NEVER CONTENT. `looks_challenged` is executed over both shapes a wall arrives
      in (a 200 carrying an interstitial, and 403/503/429) and over the three shapes a HEALTHY page
      arrives in, because the expensive mistake here runs both ways: a challenge stored as content
      puts an interstitial into the KG as a scraped item, and a false positive sends a perfectly
      good domain back to the browser forever. Then `fetch()` is run against a FAKE transport and
      must answer (None, None) rather than hand the interstitial back.

  G28 THE CLEARANCE BEARER MUST MATCH. A cookie bound to IP + UA + device, replayed under a
      different UA or a TLS fingerprint claiming another Chrome, is a WORSE signal than sending no
      cookie at all — it is a token whose bearer does not match it. So `fetch` must send the STORED
      UA and the STORED cookies and impersonate the STORED target, all from one entry and none from
      a constant. Asserted on the call node's keywords, then confirmed on the wire against the fake.

  G29 THE SSRF GATE COVERS THE CHEAP TIER TOO. A cheap fetch is still a server-side fetch of a URL
      that ultimately came off a web page, so `_ssrf_pin` must run BEFORE the clearance branch —
      proven by statement index inside `scrape`, which is a claim about ORDER rather than about
      lines. A guard that is merely present on the slow path is not a guard.

  G30 CLEARANCE IS NOT A TIMER. Cloudflare's Precursor (shipped 2026-07-13) watches interaction
      rhythm continuously and can invalidate a clearance BEFORE it expires, so the TTL is the
      optimistic bound and the RESPONSE is the contract: `fetch` must test what came back and
      `forget()` the domain when it was re-challenged, or the cheap tier keeps replaying a dead
      cookie for the rest of the TTL and every page of the crawl comes back as a wall.

── PHASE 7, DYNAMIC PAGINATION ───────────────────────────────────────────────────────────────────
The scraper classified pagination into four kinds and followed exactly one. `next_page` was crawled;
`load_more` and `infinite_scroll` were detected and then logged as "cannot follow automatically" —
so the old-fashioned web was scraped whole and the modern web (Reddit, most review platforms, nearly
every SPA list) yielded PAGE 1 while the run reported success. `scraper_exhaust.exhaust()` drives
such a list to exhaustion IN PLACE, from inside `scrape()`, while the browser is still on the page.

These six gates run entirely offline. There is no browser: `scraper_exhaust.py` is pure Python plus
JS strings, so the LOOP is executed against a fake driver that replays the P0 corpus's declared
dynamic contracts, and the JS is asserted structurally — with its comments stripped first, because
the module explains its own design decisions in comments that name the very things a substring scan
would flag.

  G31 THE EXHAUST RUNS WHILE THE DRIVER IS ALIVE. This placement IS the fix, and it is the only
      thing separating a working feature from a no-op: `scrape()` returns an HTML STRING, so
      anywhere later — in `process_html`, where the page is finally classified as load_more — the
      browser has already left and there is nothing left to click or scroll. Proven by statement
      INDEX inside `scrape()` (an ORDER claim, not a line-number one): after navigation, before the
      return, on the driver bound from `await _get_driver()`, and AWAITED — an un-awaited call
      builds a coroutine, runs nothing, and warns on stderr where nobody reads it. The re-read is
      pinned too: exhaustion grows the DOM under us, so returning the pre-exhaust string would
      silently discard everything the loop just loaded, and the run would look identical.

  G32 PROGRESS IS MEASURED BY IDENTITY, NOT NODE COUNT. On a virtualised list (react-window and
      friends) scrolling RECYCLES ~8 divs rather than appending, so the node count never grows: a
      count-based "did anything change?" reports exhaustion after one step, and reading once at the
      end returns the last window. MEASURED — the module's own docstring records 8 items recovered
      of 50. Asserted twice: structurally (the termination compare reads the accumulated SET, never
      the per-round probe) and behaviourally (the real loop, against a fake recycler built from
      `virtualised_live`'s frozen `dynamic` contract, recovers all 50 from 8 live nodes). Then made
      NON-VACUOUS by re-executing the REAL function with the accumulator cleared each round — i.e.
      node-count semantics — and watching it collapse to exactly the 8 the fixture declares.

  G33 EVERY CAP IS DECLARED. All eight stopping reasons are REACHED for real and their receipts
      compared against a vocabulary written down HERE rather than derived — a new stopping reason
      that nobody classified as complete-or-truncated is precisely what this must catch, and a
      derived check would agree with it. Reaching `wall_clock` honestly needs no 45-second wait and
      no lowered budget: a fake clock is installed over the module's `time` handle, so the REAL
      constant is what binds. The budget NESTING is asserted at import — steps x settle inside the
      wall clock inside the run budget — because this codebase has shipped the inner-cap-smaller-
      than-outer-budget defect five times (CLAUDE.md §0ba/§0bb/§0bc), every time silently.

  G34 THE CONTROL FINDER IS GENERIC. A load-more control is found by ACCESSIBLE NAME over
      button/[role=button]/[onclick]/a:not([href]) — never by class name, which is per-site by
      construction and rots the day the site ships a redesign. The name regex is lifted out of the
      JS and EXECUTED IN PYTHON against real button labels in both directions, because "a regex
      exists" and "a regex that matches Load more and not Add to cart" are different claims. Hidden
      (zero-size) and disabled elements must be skipped: a hidden control is not a control, and
      clicking a disabled one is a step spent for nothing.

  G35 DISCOVERY IS PASSIVE AND DRIVER-AGNOSTIC. Endpoint discovery reads the Resource Timing API,
      not CDP. ⚠️ `Fetch.enable` — the CDP call everyone reaches for — PAUSES each request for
      inspection and is reported to break Cloudflare challenges outright, which on a scraper whose
      whole premise is passing them is a bad trade. Asserted over the AST, ON PURPOSE: the module
      states that reasoning in a COMMENT, so a substring scan would go red on the sentence
      explaining why the thing is absent (the §0h/G13 trap, in its purest form). The probe must be
      SYNCHRONOUS XHR — an async one returns a JSPromise that `execute_script` cannot await, which
      fails as JSEvalException and reports "no endpoint", indistinguishable from a page that has
      none. And `walkable` must mean a pagination parameter really is IN the URL: `pageant/list`
      contains "page" and is not walkable, and a walk that invents `?page=2` at an API which
      ignores it re-reads page one until the dedup stops it, silently, N requests later.

  G36 EXHAUST NEVER COSTS A PAGE. It is an optimisation bolted onto a working scraper, so every
      failure it can have must be worth strictly less than a page: a driver that raises, a probe
      that returns garbage, a module that is not installed at all. Executed against each, then the
      import guard in ai_web_scraper is pinned — a box without the module has to keep today's
      behaviour rather than fail to start.

── P11, THE EXTRACTION QUALITY GATE FOR THE **MODEL** PATH ───────────────────────────────────────
There are three extraction paths and until now only two were gated: G11 covers the STRUCTURED
(JSON-LD / hydration) path, G17-G20 cover the PROMPT-DRIVEN one. The plain MODEL path is the DEFAULT
— P2 routes only 2 of the 10 HTML fixtures away from the model — and it had no gate at all, because
its reserved slot was consumed twice over (G18 went to P3b, then the G32 placeholder that replaced
it was taken by P7's live gates). A phase with neither a gate nor a placeholder is the likeliest
thing here to be quietly forgotten, which is exactly what these four exist to stop.

  G37 THE C1 FROZEN CONTRACT APPLIES TO THE MODEL PATH TOO. brain/ingest_scrape.build_signals reads
      item["text"] and then does `if not body: continue`, so an item without usable text is DROPPED
      — no exception, no warning, no count that looks wrong. Both other paths already refuse to emit
      one (structured_items carries an explicit `# C1` on both branches; envelope_item returns {}),
      and that contrast is MEASURED here by running them rather than quoted from their comments. The
      decisive check is the real consumer, run for real, on the shapes a model actually returns.
      Scoped honestly: an ABSENT frozen key and a NULL one are proven downstream-IDENTICAL, so only
      `text` carries a consequence and only `text` is treated as fatal.

  G38 REJECT WHAT MUST BE REJECTED, CLAMP WHAT IS KEPT. `_sanitize_item` assumes a dict and raises
      on anything else, so `_safe_items`' isinstance guard is the only thing between a model that
      returned a list of strings and a traceback out of the extractor — proven by handing the
      protected function one directly. Then the clamps, executed: text/title length, the sentiment
      enum, confidence and rating ranges, and the items-per-page cap. `fields` is DELIBERATELY not
      re-checked — G18 owns it end to end, and two copies of one claim drift apart.

  G39 ZERO IS REPORTED AS ZERO. A page that extracted nothing and a page that extracted well produce
      the same shaped record, the same "Saved" line and the same run-file entry; if no number states
      the item count, they are indistinguishable, and "the scrape ran fine, the graph is empty" is
      the hardest failure in this subsystem to see. The property is not "a number exists somewhere"
      but "the number is emitted by a statement NOT guarded on the number being non-zero" — a
      guarded one prints nothing at exactly the value it was written to reveal. Asserted on the AST
      guard chain, and the guarded sites are printed as an inventory line rather than left implied.

  G40 THE BUDGET IS APPLIED BEFORE THE PROMPT — AND THE PURPOSE CLAUSE IS MEASURED TOO. The cap must
      run before assembly, or it bounds what we STORE and not what we PAY FOR (statement indices, a
      claim about control flow; the chain body → content → full_prompt is pinned so the ordering is
      not between two unrelated statements). But the cap exists so that a huge page cannot silently
      become a huge bill, and proving the slice happens while the bill stays unbounded would be a
      gate passing over a broken protection — the same shape as G31-G36 modelling a page whose every
      scroll is productive. So the last check measures the WHOLE page-derived model input, by
      lifting the real REVIEW METADATA statements out of process_html and executing them.

⚠️ THIS GATE MUST NOT IMPORT ai_web_scraper. Its module body calls `sys.exit(1)` when
   selenium_driverless is missing (ai_web_scraper.py:32-37) — and selenium_driverless is genuinely
   absent from this repo's `.venv` (measured), so `import ai_web_scraper` would kill the gate process
   with no output and no failure report. Everything here is AST extraction over the source text.

⚠️ NO NETWORK, and no fixture that could become one. `security.net_guard.assert_public_url` performs
   REAL DNS, so any URL that reaches it resolves for real. This gate never calls it, never fetches,
   and uses only RFC-2606 reserved names in the few places a URL appears at all. It also never sets
   NET_GUARD_ALLOW_PRIVATE=1, which would make an SSRF assertion pass vacuously.

⚠️ AND IT NEVER RUNS `pkill -f selenium_driverless_`. tools/verify_scrape_stop.py's topology proof
   spawns and kills its own stand-in processes; an unscoped pkill would kill every live Chrome on the
   machine, including other people's scrapes.

⚠️ THE FIXTURE LOADER IS SAFE TO IMPORT and the scraper is not: tools/fixtures/scraper/loader.py
   deliberately never imports ai_web_scraper (its own docstring says so), so P2's executed checks
   read fixtures through it and lift the scraper's functions by AST, exactly as G1/G6 already do.
   resolve_next_page_url in particular is NEVER executed here — assert_public_url performs REAL DNS,
   so calling it would put this gate on the network. G15 is structural for that reason.
"""
import ast
import builtins
import json
import os
import re
import subprocess
import sys
import threading
from urllib.parse import urlparse, urljoin

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# STEP 0 — run in the interpreter the SERVER runs, and SAY which one that was.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
def _server_python():
    """(env_dir, exe, why) for the interpreter the deployed server actually uses.

    deploy/setup.sh:23 defines `PY="$REPO/venv/bin/python"` and every subprocess (BRAIN_PYTHON)
    inherits it, so `venv` is the production answer. `.venv` is the local-dev equivalent and is what
    verify_chat_extraction already falls back to. If NEITHER exists there is no server environment on
    this box, and running under `sys.executable` is the only honest option — which the report says
    out loud, because a measurement taken in an unknown interpreter is worth very little.

    ⚠️ DO NOT COMPARE INTERPRETERS BY REALPATH. A venv's `bin/python` is a SYMLINK to the base
    interpreter, so realpath(venv/bin/python) == realpath(system python3): the difference vanishes,
    the re-exec never fires, and the gate quietly measures the wrong environment while printing a
    perfect score. That exact mistake is recorded in CLAUDE.md §0bu. `sys.prefix` IS the venv
    directory when running inside one, so it is the only reliable discriminator.
    """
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

if os.environ.get("_ATMOS_VERIFY_SCRAPER_REEXEC") != "1":
    _already = bool(_ENV_DIR) and os.path.realpath(sys.prefix) == os.path.realpath(_ENV_DIR)
    if _TARGET and not _already:
        os.environ["_ATMOS_VERIFY_SCRAPER_REEXEC"] = "1"
        # flush=True: piped stdout is block-buffered, so without it this line surfaces AFTER the
        # child's entire report and reads as if the re-exec never happened.
        print(f"→ re-exec into the server interpreter: {_TARGET}   [{_WHY}]", flush=True)
        sys.exit(subprocess.call([_TARGET, "-m", "tools.verify_scraper"] + sys.argv[1:],
                                 cwd=REPO, env=os.environ))

sys.path.insert(0, REPO)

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


SCRAPER_PATH = os.path.join(REPO, "ai_web_scraper.py")
INGEST_PATH = os.path.join(REPO, "brain", "ingest_scrape.py")
SERVER_PATH = os.path.join(REPO, "server.py")
# P5. webtool/search.py is the OTHER feature that calls the scraper's driver by name, so it is now a
# read source for this gate rather than merely a file that happens to import the scraper: G22 DERIVES
# the contract from it instead of restating it here.
SEARCH_PATH = os.path.join(REPO, "webtool", "search.py")
# P6. The clearance economy. Parsed for G28/G30's structural checks even though the module is also
# IMPORTED further down — the two are not interchangeable: importing proves the behaviour, parsing
# proves the SHAPE of a call whose arguments only differ under conditions this gate cannot create
# offline (a real Cloudflare edge deciding whether the bearer matches its cookie).
CLEARANCE_PATH = os.path.join(REPO, "scraper_clearance.py")
# P7. Dynamic-list exhaustion. Like scraper_clearance.py this module is IMPORT-SAFE (pure Python
# plus JS strings — it never imports a browser), so G31-G36 both parse it AND execute it. The two
# are not interchangeable: executing proves the loop terminates and accumulates, parsing proves the
# SHAPE of a call whose ordering only matters against a live driver this gate must never launch.
EXHAUST_PATH = os.path.join(REPO, "scraper_exhaust.py")

_PARSE_ERRORS = {}


def parse_module(path, label):
    """Parse a module, or record WHY not and hand back an empty tree.

    ⚠️ This must never raise. A bare `ast.parse` at module scope means a syntax error anywhere in
    ai_web_scraper.py / server.py / brain/ingest_scrape.py kills the gate with a raw traceback and
    NO report at all — so the one gate written to catch that (G5) never gets to run, and the
    operator sees a broken tool instead of a broken file. Degrading to an empty tree keeps every
    downstream check alive: they report the definitions as MISSING, which is true, and G5 names the
    real cause with its line number.
    """
    try:
        src = open(path, encoding="utf-8").read()
    except OSError as e:
        _PARSE_ERRORS[label] = f"unreadable: {e}"
        return "", ast.Module(body=[], type_ignores=[])
    try:
        return src, ast.parse(src, filename=path)
    except SyntaxError as e:
        _PARSE_ERRORS[label] = f"line {e.lineno}: {e.msg}"
        print(f"\n⚠️  {label} DOES NOT PARSE — {_PARSE_ERRORS[label]}. "
              f"Structural checks below will report its definitions as missing; G5 is the real "
              f"failure.\n", flush=True)
        return src, ast.Module(body=[], type_ignores=[])


SCRAPER_SRC, SCRAPER_AST = parse_module(SCRAPER_PATH, "ai_web_scraper.py")
INGEST_SRC, INGEST_AST = parse_module(INGEST_PATH, "brain/ingest_scrape.py")
SERVER_SRC, SERVER_AST = parse_module(SERVER_PATH, "server.py")            # G5 + G25
SEARCH_SRC, SEARCH_AST = parse_module(SEARCH_PATH, "webtool/search.py")    # G5 + G22
CLR_SRC, CLR_AST = parse_module(CLEARANCE_PATH, "scraper_clearance.py")    # G5 + G28 + G30
EXH_SRC, EXH_AST = parse_module(EXHAUST_PATH, "scraper_exhaust.py")        # G5 + G31-G36


# ── AST helpers (every structural claim in this file goes through these, never through a substring)
def find_def(tree, name):
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n
    return None


def calls_to(node, fname):
    """Every ast.Call whose callee is the bare name `fname`, anywhere under `node`."""
    return [n for n in ast.walk(node)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == fname]


def kwarg_const(call, name):
    for kw in call.keywords:
        if kw.arg == name and isinstance(kw.value, ast.Constant):
            return kw.value.value
    return None


def param_names(fn):
    a = fn.args
    return {p.arg for p in (list(a.posonlyargs) + list(a.args) + list(a.kwonlyargs))}


def get_keys_on(node, varname):
    """Literal keys read as `<varname>.get("literal")` anywhere under `node`."""
    out = set()
    for n in ast.walk(node):
        if (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "get"
                and isinstance(n.func.value, ast.Name) and n.func.value.id == varname
                and n.args and isinstance(n.args[0], ast.Constant)
                and isinstance(n.args[0].value, str)):
            out.add(n.args[0].value)
    return out


def stmt_index_containing(body, pred):
    """Index of the top-level statement in `body` whose subtree satisfies `pred`.

    Statements in a block execute in order, so comparing two indices is a proof about ORDER —
    strictly stronger than comparing line numbers, which say nothing about control flow.
    """
    for i, st in enumerate(body):
        for sub in ast.walk(st):
            if pred(sub):
                return i
    return None


def attr_calls(node, attr):
    """Every ast.Call whose callee is `<anything>.<attr>`, anywhere under `node`."""
    return [n for n in ast.walk(node)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == attr]


def call_arg_text(call, i=0):
    """Best-effort literal text of a call's i-th argument, INCLUDING f-strings.

    `options.add_argument(f"--window-size={SCRAPER_WINDOW_SIZE}")` is a JoinedStr, so a plain
    ast.Constant check misses it entirely and the gate would report the flag as absent.
    """
    if len(call.args) <= i:
        return ""
    a = call.args[i]
    if isinstance(a, ast.Constant) and isinstance(a.value, str):
        return a.value
    if isinstance(a, ast.JoinedStr):
        return "".join(v.value for v in a.values
                       if isinstance(v, ast.Constant) and isinstance(v.value, str))
    return ""


def joined_text(node):
    """Every literal string ANYWHERE under `node`, concatenated.

    `call_arg_text` only reads one argument of one call; this reads a whole subtree, which is what a
    prompt built as a multi-line f-string needs (a JoinedStr whose FormattedValues interrupt the
    literal runs). Used to assert that a REPLACEMENT prompt still carries the injection fence — the
    kind of thing a rewrite drops silently because nothing downstream reads it.
    """
    return "".join(n.value for n in ast.walk(node)
                   if isinstance(n, ast.Constant) and isinstance(n.value, str))


def param_default(fn, name):
    """(found, default_node) for a parameter's default, or (False, None).

    Positional defaults are right-aligned in ast.arguments, which is the detail that makes a
    hand-rolled index wrong; kwonly defaults are aligned 1:1 and may be None.
    """
    pos = list(fn.args.posonlyargs) + list(fn.args.args)
    off = len(pos) - len(fn.args.defaults)
    for i, a in enumerate(pos):
        if a.arg == name:
            return (True, fn.args.defaults[i - off] if i >= off else None)
    for a, d in zip(fn.args.kwonlyargs, fn.args.kw_defaults):
        if a.arg == name:
            return True, d
    return False, None


def dict_keys(node):
    """Literal string keys of an ast.Dict (or the empty set for anything else)."""
    if not isinstance(node, ast.Dict):
        return set()
    return {k.value for k in node.keys if isinstance(k, ast.Constant) and isinstance(k.value, str)}


def parent_map(root):
    """child-node -> parent-node for every node under `root`.

    AST nodes hash by identity, so this is a safe dict key even for two structurally identical
    subtrees (e.g. two `log.warning("...")` calls with the same text).
    """
    out = {}
    for n in ast.walk(root):
        for ch in ast.iter_child_nodes(n):
            out[ch] = n
    return out


def if_guards(node, parents):
    """[(test_node, branch)] for every `if` between `node` and the root, innermost first.

    `branch` is 'body' | 'orelse' | 'test'. Reporting the BRANCH is the point: a call sitting in the
    `else` of `if HEADLESS:` is guarded by the NEGATION, and a gate that only asked "is there an
    `if HEADLESS` above me?" would call that guarded and pass on an inverted condition.
    """
    out, cur = [], node
    while cur in parents:
        par = parents[cur]
        if isinstance(par, ast.If):
            branch = ("body" if any(cur is s for s in par.body)
                      else "orelse" if any(cur is s for s in par.orelse) else "test")
            out.append((par.test, branch))
        cur = par
    return out


def guarded_by_name(node, parents, name):
    """True when `node` executes only because a bare `if <name>:` was true (any depth)."""
    return any(branch == "body" and isinstance(test, ast.Name) and test.id == name
               for test, branch in if_guards(node, parents))


def find_module_def(tree, name):
    """The MODULE-LEVEL def called `name`, or None.

    Deliberately not find_def(): that one walks the whole tree, so it happily returns a method or a
    closure. `webtool/search.py` does `import ai_web_scraper as _s` and then `await _s._get_driver()`
    — an attribute lookup on the MODULE — so a `_get_driver` that became a method on a driver class
    would satisfy find_def and break the caller. The distinction is the entire point of G22.
    """
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n
    return None


def required_params(fn):
    """Parameter names with NO default — i.e. what a caller is forced to pass.

    `self`/`cls` are excluded so this reads the same for a method and a function. Adding a required
    parameter to `_get_driver` is a silent break of the cross-module contract: `webtool/search.py`
    calls it with zero arguments, from another thread, inside a `try` that turns any failure into a
    printed line and `None` — so web search would simply stop rescuing bot-walled pages.
    """
    a = fn.args
    pos = list(a.posonlyargs) + list(a.args)
    req = [p.arg for p in pos[:len(pos) - len(a.defaults)]]
    req += [p.arg for p, d in zip(a.kwonlyargs, a.kw_defaults) if d is None]
    return [p for p in req if p not in ("self", "cls")]


def max_positional(fn):
    """How many positional arguments the def can absorb (a `*args` means unbounded)."""
    if fn.args.vararg is not None:
        return float("inf")
    n = len(fn.args.posonlyargs) + len(fn.args.args)
    return n - (1 if (fn.args.args and fn.args.args[0].arg in ("self", "cls")) else 0)


def getattr_names_on(node, varname):
    """Literal attribute names read as `getattr(<varname>, "literal"...)` anywhere under `node`.

    A plain Attribute walk MISSES these, and this codebase uses the form for exactly the members a
    swapped driver is most likely to lack: `getattr(candidate, "_process", None)` is how the Chrome
    pid reaches SCRAPE_CHROME_PID_FILE, and its absence degrades silently to "no pid file" rather
    than to an error.
    """
    out = set()
    for n in ast.walk(node):
        if (isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "getattr"
                and len(n.args) >= 2 and isinstance(n.args[0], ast.Name)
                and n.args[0].id == varname
                and isinstance(n.args[1], ast.Constant) and isinstance(n.args[1].value, str)):
            out.add(n.args[1].value)
    return out


def subscript_keys(node):
    """{(var, "key")} for every literal `<var>["key"]` subscript anywhere under `node`.

    The G28 question is not "does fetch mention the user agent" but "does the value it puts on the
    wire COME FROM the stored entry" — and that is a dataflow question the substring form of the
    check cannot answer at all: `headers={"User-Agent": DEFAULT_UA}` mentions the same words as
    `headers={"User-Agent": entry["user_agent"]}` and is the exact bug (a clearance replayed under a
    UA that is not the one it was issued to).
    """
    out = set()
    for n in ast.walk(node):
        if (isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name)
                and isinstance(n.slice, ast.Constant) and isinstance(n.slice.value, str)):
            out.add((n.value.id, n.slice.value))
    return out


def kwarg_node(call, name):
    """The VALUE NODE of a keyword argument, or None. `kwarg_const` only sees literals, and a
    literal is precisely what several G28 keywords must NOT be."""
    for kw in call.keywords:
        if kw.arg == name:
            return kw.value
    return None


def string_consts(node):
    """Every literal string under `node`, including the literal runs of an f-string."""
    out = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Constant) and isinstance(n.value, str):
            out.add(n.value)
    return out


def module_seq_strings(tree, name):
    """Module-level `name = "..."` / `("a","b")` / `["a","b"]` flattened to a set of strings.

    So a sweep whose match patterns were hoisted into a named constant is still readable by the
    gate — the point of G25 is the SET of things the sweep can match, not where it is written down.
    """
    out = set()
    for n in tree.body:
        if not isinstance(n, ast.Assign):
            continue
        if not any(isinstance(t, ast.Name) and t.id == name for t in n.targets):
            continue
        v = n.value
        if isinstance(v, ast.Constant) and isinstance(v.value, str):
            out.add(v.value)
        elif isinstance(v, (ast.Tuple, ast.List, ast.Set)):
            out |= {e.value for e in v.elts
                    if isinstance(e, ast.Constant) and isinstance(e.value, str)}
    return out


def lift_funcs(names, glb, consts=frozenset()):
    """Lift module-level functions (and named module-level constants) out of ai_web_scraper by AST
    and execute JUST those.

    Same reason as ledger_namespace(): importing the module `sys.exit(1)`s without
    selenium_driverless. Executing the REAL nodes (not a re-implementation) means the behaviour
    under test is the behaviour that ships — a copy would only ever prove the copy correct.

    `consts` exists because the P2 extractors are not self-contained: _sanitize_item clamps against
    _VALID_SENTIMENTS and SCRAPER_MAX_ITEM_TEXT_LEN, structured_items dispatches on
    _JSONLD_ITEM_TYPES. Re-declaring those here would test the gate's copy of the vocabulary rather
    than the scraper's — and a type quietly dropped from _JSONLD_ITEM_TYPES is exactly the drift
    worth catching. Source order is preserved, so a constant defined above its user still lands
    first.
    """
    picked, got, got_c = [], set(), set()
    for node in SCRAPER_AST.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names:
            picked.append(node)
            got.add(node.name)
        elif consts and isinstance(node, ast.Assign):
            hit = {t.id for t in node.targets if isinstance(t, ast.Name)} & set(consts)
            if hit:
                picked.append(node)
                got_c |= hit
    ns = dict(glb)
    ns["__name__"] = "_aws_lift"
    missing = (set(names) - got) | (set(consts) - got_c)
    if not missing:
        exec(compile(ast.Module(body=picked, type_ignores=[]), SCRAPER_PATH, "exec"), ns)
    return ns, missing


def lift_closure(roots, glb, also=frozenset()):
    """Like lift_funcs, but the DEPENDENCY SET IS COMPUTED rather than hand-kept.

    ⚠️ THIS EXISTS BECAUSE A HAND-KEPT `consts=` LIST ROTS SILENTLY, AND IT ROTTED TWICE IN ONE DAY.
       `lift_funcs` can only verify that the names it was ASKED for exist — never that they were
       SUFFICIENT — so a helper added by the owner of ai_web_scraper.py (a file this gate does not
       own and which is under concurrent edit) turns into a `NameError` raised from INSIDE a lifted
       body. Both failures happened here and both were expensive to read:
         · `_GROUND` is a comprehension over `_GROUND_ZERO`. Naming only `_GROUND` made this gate
           crash AT IMPORT with `NameError: _GROUND_ZERO` — no tally, no named check, exit 1 —
           while `ai_web_scraper` itself imported perfectly.
         · naming only the public entry points made `ground_items` raise
           `NameError: ground_phrase_supported` AT RUN TIME, which is strictly harder to read
           because the gate had already printed hundreds of passing checks first.
       A repair that GUESSES the next five names is the same mistake one level up — my first one
       guessed five and got all five wrong. So the closure is resolved to a FIXED POINT over
       module-scope functions and assignments, and a new helper in the file under test is picked up
       automatically. Same approach as `tools/verify_extract_deterministic.py::lift`, which switched
       to computing its closure after hitting exactly this failure.

    `roots` and `also` are the names this gate is ASSERTING exist — that is a real claim about
    ai_web_scraper.py and it is still checked. What is INFERRED is only what they transitively need.
    Returns (namespace, missing_roots, resolved_closure) — the closure rides out so a check can
    assert the knobs under test really came from the file rather than from a default this gate
    supplied.
    """
    fns = {n.name: n for n in SCRAPER_AST.body
           if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    assigns = {}
    for n in SCRAPER_AST.body:
        # ⚠️ `AnnAssign` TOO — an annotated module-level assignment is a different node class, and
        #    collecting only `Assign` reports it "missing" from a file that plainly defines it.
        if isinstance(n, ast.Assign):
            for t in n.targets:
                if isinstance(t, ast.Name):
                    assigns[t.id] = n
        elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and n.value is not None:
            assigns[n.target.id] = n

    provided = set(glb) | set(dir(builtins))
    want, need = set(roots) | set(also), set()
    while want:
        nm = want.pop()
        if nm in need or nm in provided:
            continue
        node = fns.get(nm) or assigns.get(nm)
        if node is None:
            continue                       # not module scope here — a builtin, an import, or a local
        need.add(nm)
        want |= {c.id for c in ast.walk(node) if isinstance(c, ast.Name)}

    picked = [n for n in SCRAPER_AST.body
              if (isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in need)
              or (isinstance(n, ast.Assign)
                  and {t.id for t in n.targets if isinstance(t, ast.Name)} & need)
              or (isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name)
                  and n.value is not None and n.target.id in need)]
    ns = dict(glb)
    ns["__name__"] = "_aws_lift"
    missing = {n for n in set(roots) | set(also) if n not in fns and n not in assigns}
    if not missing:
        # Source order is preserved by construction (SCRAPER_AST.body is walked in order), so a
        # constant defined above its user still lands first.
        exec(compile(ast.Module(body=picked, type_ignores=[]), SCRAPER_PATH, "exec"), ns)
    return ns, missing, need


def module_assign(name):
    """The module-level `name = <expr>` Assign node, so its DEFAULT can be executed."""
    for n in SCRAPER_AST.body:
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name
                                             for t in n.targets):
            return n
    return None


class _EnvShim:
    """Stands in for `os` so a module-level knob can be evaluated against a chosen environment.

    A freshly provisioned server has NONE of these variables set, so `{}` is not a synthetic case —
    it is the production default, and the only way to prove "defaults OFF" without mutating this
    process's real os.environ (which another check running later would then inherit).
    """

    def __init__(self, mapping):
        self._m = mapping

    def getenv(self, key, default=None):
        return self._m.get(key, default)


# THE FROZEN ITEM CONTRACT, in ONE place. G4 asserts brain/ingest_scrape.build_signals still READS
# these keys; G11 asserts the deterministic extractor still WRITES them. Two copies of this set
# would drift apart, and the drift would be invisible: both halves would keep passing while the
# producer and the consumer stopped agreeing about the same item.
REQUIRED_ITEM_KEYS = {"text", "title", "type", "rating", "scale", "sentiment", "confidence", "date"}


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G0 environment — which interpreter, and which engines are actually here")

print(f"      interpreter : {sys.executable}")
print(f"      sys.prefix  : {sys.prefix}")
if _TARGET:
    print(f"      server env  : {_ENV_DIR}   [{_WHY}]")
else:
    print("      server env  : NONE FOUND (no venv/ and no .venv/) — running under sys.executable; "
          "these numbers belong to THIS interpreter, not to a deployed one")


def _pkg(name):
    try:
        mod = __import__(name)
    except Exception as e:                                                          # noqa: BLE001
        return None, f"{type(e).__name__}"
    v = getattr(mod, "__version__", None)
    if not v:
        try:
            from importlib.metadata import version as _v
            v = _v(name.replace("_", "-"))
        except Exception:                                                           # noqa: BLE001
            v = "?"
    return v, ""


# Load-bearing: both are pinned in requirements.txt and imported at ai_web_scraper module scope, so
# their absence is a broken install, not an optional capability gap.
for pkg, why in (("trafilatura", "main-text extraction"), ("bs4", "HTML parsing")):
    v, err = _pkg(pkg)
    check(f"G0 {pkg} imports  ({why})", v is not None,
          f"v{v}" if v else f"({err}) — pip install {pkg} into {sys.prefix}")

# Optional: report presence, never fail. selenium_driverless in particular is ABSENT from .venv,
# which is precisely why this gate reads the scraper by AST instead of importing it.
for pkg, why in (("curl_cffi", "TLS-fingerprint HTTP client"),
                 ("patchright", "patched Playwright browser"),
                 ("selenium_driverless", "the scrape browser (module import sys.exit(1)s without it)")):
    v, err = _pkg(pkg)
    if v is None:
        skip(f"G0 {pkg} present  ({why})", f"not installed here ({err}); pip install {pkg}")
    else:
        check(f"G0 {pkg} present  ({why})", True, f"v{v}")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G1 the cost ledger is real, per-job, and hands out copies")


def ledger_namespace():
    """Lift the ledger's own definitions out of ai_web_scraper and execute JUST those.

    This is the whole reason the gate is AST-shaped: importing the module would `sys.exit(1)`.
    Executing the real nodes (not a re-implementation) means the arithmetic under test is the
    arithmetic that ships — a copy would only ever prove the copy correct.
    """
    want_f = {"_llm_blank_job", "record_llm_usage", "llm_ledger", "reset_llm_ledger",
              "_llm_budget_check"}
    want_c = {"LlmBudgetExceeded"}
    want_n = {"MISTRAL_PRICE_IN", "MISTRAL_PRICE_OUT", "SCRAPER_MAX_RUN_USD",
              "_LLM_LOCK", "_LLM_LEDGER"}
    picked, got_f, got_c, got_n = [], set(), set(), set()
    for node in SCRAPER_AST.body:
        if isinstance(node, ast.FunctionDef) and node.name in want_f:
            picked.append(node)
            got_f.add(node.name)
        elif isinstance(node, ast.ClassDef) and node.name in want_c:
            picked.append(node)
            got_c.add(node.name)
        elif isinstance(node, ast.Assign):
            names = {t.id for t in node.targets if isinstance(t, ast.Name)}
            if names & want_n:
                picked.append(node)
                got_n |= names & want_n
    missing = (want_f - got_f) | (want_c - got_c) | (want_n - got_n)
    ns = {"os": os, "threading": threading, "__name__": "_aws_ledger_extract"}
    if not missing:
        exec(compile(ast.Module(body=picked, type_ignores=[]), SCRAPER_PATH, "exec"), ns)
    return ns, missing


NS, _missing = ledger_namespace()
check("G1 the ledger's definitions are all present at module scope", not _missing,
      f"(missing: {sorted(_missing)})")

if _missing:
    skip("G1 ledger behaviour", "definitions could not be extracted — see the failure above")
else:
    rec = NS["record_llm_usage"]
    led = NS["llm_ledger"]
    rst = NS["reset_llm_ledger"]
    P_IN, P_OUT = NS["MISTRAL_PRICE_IN"], NS["MISTRAL_PRICE_OUT"]

    class Usage:
        def __init__(self, p, c):
            self.prompt_tokens, self.completion_tokens = p, c

    class HostileUsage:
        """A usage object whose field ACCESS raises — the shape a vendor rename actually takes.

        `getattr(obj, name, default)` only falls back on AttributeError, so a property raising
        anything else propagates. The ledger's try/except is what stops that taking down a scrape,
        and this is the only fixture that exercises it.
        """
        @property
        def prompt_tokens(self):
            raise ValueError("vendor renamed the field")

        @property
        def completion_tokens(self):
            raise ValueError("vendor renamed the field")

    # ── reset actually zeroes, including the per-job map
    rec("extract", Usage(100, 20), 1.0)
    rst()
    z = led()
    check("G1 reset_llm_ledger() zeroes every counter and empties by_job",
          z["calls"] == 0 and z["prompt_tokens"] == 0 and z["completion_tokens"] == 0
          and z["usd"] == 0.0 and z["seconds"] == 0.0 and z["errors"] == 0 and z["by_job"] == {},
          f"({z})")

    # ── one call lands in BOTH the total and its own bucket
    p, c, usd = rec("extract", Usage(1000, 200), 2.5)
    L = led()
    check("G1 a recorded call folds into the total", L["calls"] == 1
          and L["prompt_tokens"] == 1000 and L["completion_tokens"] == 200 and L["seconds"] == 2.5,
          f"({L['calls']} calls, {L['prompt_tokens']}/{L['completion_tokens']} tok)")
    check("G1 …and into its own per-job bucket", L["by_job"].get("extract", {}).get("calls") == 1
          and L["by_job"]["extract"]["prompt_tokens"] == 1000
          and L["by_job"]["extract"]["completion_tokens"] == 200,
          f"({L['by_job']})")

    # ── the usd figure is the stated formula, not a fudge
    want_usd = (1000 * P_IN + 200 * P_OUT) / 1_000_000.0
    check("G1 usd == (in*PRICE_IN + out*PRICE_OUT) / 1e6",
          abs(L["usd"] - want_usd) < 1e-12 and abs(usd - want_usd) < 1e-12,
          f"(ledger {L['usd']!r} vs expected {want_usd!r})")
    check("G1 record_llm_usage returns that same receipt to its caller",
          (p, c) == (1000, 200), f"(returned {(p, c, usd)})")

    # ── two jobs, two buckets. A ledger that merged them would still show a plausible TOTAL, which
    #    is exactly the failure that makes the receipt useless while looking fine.
    rec("url_filter", Usage(300, 10), 0.5)
    L = led()
    check("G1 two different jobs produce two separate buckets",
          set(L["by_job"]) == {"extract", "url_filter"}
          and L["by_job"]["url_filter"]["prompt_tokens"] == 300
          and L["by_job"]["extract"]["prompt_tokens"] == 1000, f"({sorted(L['by_job'])})")
    check("G1 the total is the sum of the buckets",
          L["calls"] == sum(v["calls"] for v in L["by_job"].values())
          and L["prompt_tokens"] == sum(v["prompt_tokens"] for v in L["by_job"].values())
          and L["completion_tokens"] == sum(v["completion_tokens"] for v in L["by_job"].values())
          and abs(L["usd"] - sum(v["usd"] for v in L["by_job"].values())) < 1e-12)

    # ── a usage object it does not understand degrades to zero tokens rather than killing the run
    before = led()
    for label, u in (("None", None), ("an object with no token fields", object()),
                     ("an object whose fields RAISE", HostileUsage())):
        try:
            pp, cc, _ = rec("extract", u, 0.1)
            raised = None
        except Exception as e:                                                      # noqa: BLE001
            pp = cc = raised = e
        check(f"G1 {label} → zero tokens, never an exception",
              raised is None and pp == 0 and cc == 0, f"({raised!r})")
    after = led()
    check("G1 …and those still COUNT as calls (a zero-token call is not a free call)",
          after["calls"] == before["calls"] + 3
          and after["prompt_tokens"] == before["prompt_tokens"])

    # ── error accounting
    e0 = led()["by_job"]["block_diagnosis"]["errors"] if "block_diagnosis" in led()["by_job"] else 0
    rec("block_diagnosis", None, 0.2, error=True)
    L = led()
    check("G1 error=True increments errors in BOTH the total and the bucket",
          L["errors"] >= 1 and L["by_job"]["block_diagnosis"]["errors"] == e0 + 1,
          f"(total {L['errors']}, bucket {L['by_job']['block_diagnosis']['errors']})")

    # ── llm_ledger() must be a COPY. It is serialised into the status file and returned to callers;
    #    handing out the live dict means any consumer can silently corrupt the run's own accounting.
    snap = led()
    snap["calls"] = 999_999
    snap["prompt_tokens"] = -1
    check("G1 mutating the snapshot's top level does not touch the ledger",
          led()["calls"] != 999_999 and led()["prompt_tokens"] != -1)
    snap2 = led()
    snap2["by_job"]["extract"]["calls"] = 424_242
    check("G1 mutating a snapshot's per-job bucket does not touch the ledger",
          led()["by_job"]["extract"]["calls"] != 424_242)
    check("G1 …and the two snapshots are distinct objects",
          led() is not led() and led()["by_job"] is not led()["by_job"])

    rst()

# ── the receipt has to actually LEAVE the run, or none of the above is observable
_smf = find_def(SCRAPER_AST, "scrape_multiple_urls_to_file")
check("G1 scrape_multiple_urls_to_file exists", _smf is not None)
if _smf:
    check("G1 the run zeroes the ledger at its start (per-RUN, not cumulative)",
          bool(calls_to(_smf, "reset_llm_ledger")))
    _dict_keys = [{k.value for k in n.keys if isinstance(k, ast.Constant)}
                  for n in ast.walk(_smf) if isinstance(n, ast.Dict)]
    check("G1 the ledger is published into the status file under key 'llm'",
          any("llm" in ks and "urls" in ks for ks in _dict_keys),
          "(the status dict must carry it so a crashed run still leaves a receipt)")
    _rets = [n for n in ast.walk(_smf) if isinstance(n, ast.Return) and isinstance(n.value, ast.Dict)]
    check("G1 …and returned to the caller under key 'llm'",
          any("llm" in {k.value for k in r.value.keys if isinstance(k, ast.Constant)} for r in _rets))


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G2 every LLM call site is labelled with its job")

GEN = "generate_content_with_intelligent_fallback"
_gen = find_def(SCRAPER_AST, GEN)
check(f"G2 {GEN} exists", _gen is not None)
if _gen:
    check("G2 …and accepts a `job` keyword", "job" in param_names(_gen),
          f"(params: {sorted(param_names(_gen))})")

# ⚠️ ASSERTED ON THE CALL NODE. A substring check for `job="extract"` is satisfied by a COMMENT
#    containing those characters — CLAUDE.md records a gate that went green off its own prose.
#
# `resolve_next_page_url` used to carry a job called `pagination_resolve`; P2 DELETED that call in
# favour of urljoin, and G15 pins the deletion. P3 then ADDED `schema_derive` — one call per RUN (not
# per page) that turns the user's plain-language ask into a fixed field list. So the count moved 5→4→5
# for two unrelated reasons, and this dict is the single source of truth for it: G15 reads the count
# from here so the two can never disagree.
#
# ⚠️ THIS DICT WAS STALE WHEN P4 STARTED. `schema_derive` had landed in ai_web_scraper.py and was
#    correctly labelled at its call site, but nothing here knew about it — so G2 and G15 were both RED
#    on arrival (189/2/3, not the 191/0/3 the previous phase left behind). Recorded rather than quietly
#    corrected: a job label that this gate does not know about is exactly what G2 exists to surface,
#    and it did its job.
EXPECTED = {
    "_llm_query_variations": "query_variations",
    "process_html": "extract",
    "ai_filter_urls": "url_filter",
    "diagnose_blocked_html": "block_diagnosis",
    "derive_extraction_schema": "schema_derive",
}
for fn_name, label in EXPECTED.items():
    fn = find_def(SCRAPER_AST, fn_name)
    if fn is None:
        check(f"G2 {fn_name}() → job={label!r}", False, "(function not found)")
        continue
    labels = [kwarg_const(c, "job") for c in calls_to(fn, GEN)]
    check(f"G2 {fn_name}() → job={label!r}", label in labels,
          f"(found {labels!r})")

# A FIFTH, unlabelled call would quietly bucket into "unknown" and make the split unattributable
# while the total still looked right.
_all_calls = calls_to(SCRAPER_AST, GEN)
_unlabelled = [c.lineno for c in _all_calls if kwarg_const(c, "job") is None]
check("G2 no call site anywhere is left unlabelled", not _unlabelled,
      f"(unlabelled at line(s) {_unlabelled})")
_JOB_LABELS = {kwarg_const(c, "job") for c in _all_calls}
check(f"G2 exactly the {len(EXPECTED)} known jobs are in use",
      _JOB_LABELS == set(EXPECTED.values()),
      f"(found {sorted(x for x in _JOB_LABELS if x)})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G3 the spend cap is enforced BEFORE the call, and is not swallowed")

if not _missing:
    Exceeded = NS["LlmBudgetExceeded"]
    chk = NS["_llm_budget_check"]
    rec, rst, led = NS["record_llm_usage"], NS["reset_llm_ledger"], NS["llm_ledger"]

    check("G3 LlmBudgetExceeded is an Exception the retry loop can catch",
          isinstance(Exceeded, type) and issubclass(Exceeded, Exception))

    # 0 disables the cap entirely — the shipped default, so a run must never be stopped by it.
    rst()
    NS["SCRAPER_MAX_RUN_USD"] = 0.0
    rec("extract", Usage(10_000_000, 10_000_000), 1.0)
    try:
        chk()
        ok0 = True
    except Exception:                                                               # noqa: BLE001
        ok0 = False
    check("G3 SCRAPER_MAX_RUN_USD=0 disables the cap (huge spend still passes)", ok0,
          f"(spend was ${led()['usd']:.2f})")

    # Under the ceiling → passes. At/over it → raises.
    rst()
    NS["SCRAPER_MAX_RUN_USD"] = 1.0
    rec("extract", Usage(1000, 100), 1.0)          # cents, nowhere near $1
    try:
        chk()
        under = True
    except Exception:                                                               # noqa: BLE001
        under = False
    check("G3 spend below the ceiling does not raise", under,
          f"(${led()['usd']:.6f} of $1.00)")

    NS["SCRAPER_MAX_RUN_USD"] = led()["usd"]       # exactly equal → the check is `>=`, so it trips
    try:
        chk()
        at_cap = False
    except Exceeded:
        at_cap = True
    except Exception:                                                               # noqa: BLE001
        at_cap = False
    check("G3 spend EQUAL to the ceiling raises (the boundary is inclusive)", at_cap)

    NS["SCRAPER_MAX_RUN_USD"] = led()["usd"] / 2.0
    try:
        chk()
        over, why = False, "no exception"
    except Exceeded as e:
        over, why = True, str(e)          # NOT truncated — the next check reads the whole message
    except Exception as e:                                                          # noqa: BLE001
        over, why = False, f"wrong type {type(e).__name__}"
    check("G3 spend over the ceiling raises LlmBudgetExceeded", over, f"({why[:70]})")
    check("G3 …and the message names the knob so an operator can act on it",
          over and "SCRAPER_MAX_RUN_USD" in why, f"({why[:90]})")
    rst()
    NS["SCRAPER_MAX_RUN_USD"] = 0.0

# ── ORDERING. Checked structurally: a cap consulted after client.chat.complete() has already paid
#    for the call it was meant to prevent.
if _gen:
    loops = [n for n in _gen.body if isinstance(n, ast.While)]
    check("G3 the retry loop is a top-level `while` in the function", bool(loops))
    if loops:
        body = loops[0].body
        bi = stmt_index_containing(
            body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
            and n.func.id == "_llm_budget_check")
        ci = stmt_index_containing(
            body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
            and n.func.attr == "complete")
        check("G3 the budget check is inside the retry loop", bi is not None,
              "(outside it, only the FIRST attempt of a run is ever bounded)")
        check("G3 the model call is inside the same loop", ci is not None)
        check("G3 the budget check precedes the model call in that loop",
              bi is not None and ci is not None and bi < ci,
              f"(budget at stmt {bi}, call at stmt {ci})")
        check("G3 …unconditionally — a bare statement, not nested under an `if`",
              bi is not None and isinstance(body[bi], ast.Expr),
              f"(it is a {type(body[bi]).__name__ if bi is not None else '?'})")

        # If LlmBudgetExceeded fell through to `except Exception`, the loop would treat the ceiling
        # as a transient failure and burn its whole backoff ladder against a wall.
        tries = [n for n in ast.walk(loops[0]) if isinstance(n, ast.Try)]
        reraised = any(
            isinstance(h.type, ast.Name) and h.type.id == "LlmBudgetExceeded"
            and any(isinstance(s, ast.Raise) for s in h.body)
            for t in tries for h in t.handlers)
        check("G3 LlmBudgetExceeded is re-raised, never retried as a transient error", reraised)


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G4 the frozen contract between the scraper and brain/ingest_scrape")

# THE PRODUCER: every page record written into the run file. Two append sites exist (the normal path
# and the bypass path) and BOTH must carry the shape — a refactor that updates only one is the exact
# drift this catches.
if _smf:
    appends = [n for n in ast.walk(_smf)
               if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
               and n.func.attr == "append" and isinstance(n.func.value, ast.Name)
               and n.func.value.id == "all_results"
               and n.args and isinstance(n.args[0], ast.Dict)]
    check("G4 the run file is still built by appending page dicts to all_results",
          len(appends) >= 2, f"({len(appends)} append site(s); expected the normal + bypass paths)")
    REQUIRED_PAGE = {"url", "index", "parent_url", "data"}
    bad = [(a.lineno, sorted(REQUIRED_PAGE - {k.value for k in a.args[0].keys
                                              if isinstance(k, ast.Constant)}))
           for a in appends
           if REQUIRED_PAGE - {k.value for k in a.args[0].keys if isinstance(k, ast.Constant)}]
    check("G4 every page record carries {url, index, parent_url, data}", not bad,
          f"(missing at {bad})")

# THE CONSUMER: nothing type-checks this seam, and a renamed key does not throw — it yields a signal
# with a None field, i.e. a quieter knowledge graph that still looks like it worked.
bs = find_def(INGEST_AST, "build_signals")
check("G4 brain/ingest_scrape.build_signals exists", bs is not None)
if bs:
    item_keys = get_keys_on(bs, "it")
    check("G4 build_signals still reads every item key the extractor must emit",
          REQUIRED_ITEM_KEYS <= item_keys,
          f"(missing {sorted(REQUIRED_ITEM_KEYS - item_keys)}; it reads {sorted(item_keys)})")
    print(f"      item keys read by build_signals: {sorted(item_keys)}")

    page_keys = get_keys_on(bs, "pg")
    check("G4 …and reads {url, data} off each page record", {"url", "data"} <= page_keys,
          f"(reads {sorted(page_keys)})")
    data_keys = get_keys_on(bs, "data")
    check("G4 …and reads {items, page_type} off page['data']",
          {"items", "page_type"} <= data_keys, f"(reads {sorted(data_keys)})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G5 the modules parse")

for label in ("ai_web_scraper.py", "server.py", "brain/ingest_scrape.py", "webtool/search.py",
              "scraper_clearance.py", "scraper_exhaust.py"):
    check(f"G5 {label} parses", label not in _PARSE_ERRORS, _PARSE_ERRORS.get(label, ""))


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G6 the fingerprint helpers produce a COHERENT desktop identity")

# EXECUTED, not asserted about. The failure mode here is a subtly wrong string — a UA that still
# carries a full build number, or a brand list whose version disagrees with the header it accompanies
# — and no structural check can see a wrong string, only a missing one.
_FP, _fp_missing = lift_funcs({"clean_ua", "ua_brands"}, {"re": __import__("re")})
check("G6 clean_ua and ua_brands are both defined at module scope", not _fp_missing,
      f"(missing: {sorted(_fp_missing)})")

if _fp_missing:
    skip("G6 fingerprint helper behaviour", "definitions could not be extracted — see above")
else:
    import json as _json

    clean_ua, ua_brands = _FP["clean_ua"], _FP["ua_brands"]

    HEADLESS_UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
                   "HeadlessChrome/143.0.7499.4 Safari/537.36")
    DESKTOP_UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/143.0.0.0 Safari/537.36")

    _cleaned = clean_ua(HEADLESS_UA)
    check("G6 clean_ua removes the HeadlessChrome token", "Headless" not in _cleaned,
          f"({_cleaned[-58:]!r})")
    # THE HALF-FIX IS THE INTERESTING CASE. Replacing the token but keeping `143.0.7499.4` leaves a
    # build number shipped Chrome never reports, i.e. it re-introduces the tell it just erased.
    check("G6 …AND reduces the build to major.0.0.0 (a full build is itself the tell)",
          "Chrome/143.0.0.0" in _cleaned and "7499" not in _cleaned, f"({_cleaned[-58:]!r})")
    check("G6 …leaving the rest of the UA untouched",
          _cleaned == DESKTOP_UA, f"({_cleaned!r})")

    check("G6 clean_ua is idempotent (running it twice changes nothing)",
          clean_ua(_cleaned) == _cleaned and clean_ua(DESKTOP_UA) == DESKTOP_UA)
    # A cached-headful-UA box hands it a string that is ALREADY clean; mangling that would create the
    # inconsistency the function exists to remove.
    check("G6 …and leaves an already-clean desktop UA byte-identical",
          clean_ua(DESKTOP_UA) == DESKTOP_UA)

    _win = clean_ua("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like "
                    "Gecko) HeadlessChrome/142.0.6100.71 Safari/537.36")
    check("G6 the same reduction happens on a Windows UA (not a Linux-only regex)",
          "Headless" not in _win and "Chrome/142.0.0.0" in _win and "6100" not in _win, f"({_win!r})")

    # `driver.execute_script(...) or ""` can legitimately hand it an empty string, and a helper that
    # raised there would take down a launch over a cosmetic step.
    _degenerate_ok = True
    for _bad in ("", None):
        try:
            _r = clean_ua(_bad)
            _degenerate_ok &= not _r
        except Exception:                                                           # noqa: BLE001
            _degenerate_ok = False
    check("G6 clean_ua is safe on '' and None (returns falsy, never raises)", _degenerate_ok)

    # ── brands must AGREE with the header they ride alongside; disagreement is the whole failure mode
    _br = ua_brands(_cleaned)
    check("G6 ua_brands returns a non-empty list of {brand, version} dicts",
          isinstance(_br, list) and _br
          and all(isinstance(b, dict) and {"brand", "version"} <= set(b) for b in _br), f"({_br})")
    _gc = [b for b in _br if b.get("brand") == "Google Chrome"]
    check("G6 …whose Google Chrome version equals the UA's major version",
          len(_gc) == 1 and _gc[0]["version"] == "143", f"(UA major 143, brands {_br})")
    _cr = [b for b in _br if b.get("brand") == "Chromium"]
    check("G6 …and whose Chromium version agrees with it too",
          len(_cr) == 1 and _cr[0]["version"] == "143", f"({_br})")
    # Real Chrome ALWAYS sends a GREASE entry; its absence is a signal in its own right. GREASE brands
    # are identified by their punctuation ("Not;A=Brand", "Not_A Brand", '";Not\\A\\Brand"'), which is
    # exactly what no genuine vendor name contains.
    _grease = [b for b in _br if set(str(b.get("brand", ""))) & set(';=_()"\\/')]
    check("G6 …and includes a GREASE brand (its ABSENCE is itself a tell)", bool(_grease),
          f"(found {[b['brand'] for b in _grease]})")
    check("G6 …and no brand leaks 'Headless'",
          not any("Headless" in str(b.get("brand", "")) for b in _br), f"({_br})")
    # It goes over the wire as CDP JSON; an unserialisable value would fail the whole override.
    try:
        _json.dumps(_br)
        _ser = True
    except Exception:                                                               # noqa: BLE001
        _ser = False
    check("G6 …and the brand list is JSON-serialisable (it ships over CDP)", _ser)

    # An unparseable UA must still yield a USABLE list — returning [] here is the measured-empty-brands
    # bug arriving by a different route.
    _fb = ua_brands("this is not a user agent")
    check("G6 an unparseable UA still yields a usable 3-entry brand list",
          isinstance(_fb, list) and len(_fb) == 3
          and all(isinstance(b, dict) and b.get("brand") and b.get("version") for b in _fb),
          f"({_fb})")
    _fb_none = ua_brands(None)
    check("G6 …and so does None", isinstance(_fb_none, list) and len(_fb_none) == 3, f"({_fb_none})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G7 the identity is actually APPLIED, coherently, and can never fail a scrape")

_idf = find_def(SCRAPER_AST, "_apply_identity")
check("G7 _apply_identity exists", _idf is not None)

if _idf:
    _ip = parent_map(_idf)
    _cdp = [c for c in attr_calls(_idf, "execute_cdp_cmd") if call_arg_text(c)]
    _by_cmd = {}
    for _c in _cdp:
        _by_cmd.setdefault(call_arg_text(_c), []).append(_c)
    print(f"      CDP commands issued: {sorted(_by_cmd)}")

    # ── (1) ONE call carrying BOTH. A clean UA header contradicted by HeadlessChrome client hints is
    #        a WORSE signal than not patching at all, so these cannot be two separate overrides.
    _uao = _by_cmd.get("Network.setUserAgentOverride", [])
    check("G7 Network.setUserAgentOverride is issued", bool(_uao))
    _both = [c for c in _uao
             if {"userAgent", "userAgentMetadata"} <= dict_keys(c.args[1] if len(c.args) > 1 else None)]
    check("G7 …passing userAgent AND userAgentMetadata in the SAME call", bool(_both),
          f"(keys: {sorted(dict_keys(_uao[0].args[1]) if _uao and len(_uao[0].args) > 1 else [])})")
    if _both:
        _md = [v for k, v in zip(_both[0].args[1].keys, _both[0].args[1].values)
               if isinstance(k, ast.Constant) and k.value == "userAgentMetadata"]
        check("G7 …and the metadata actually carries a `brands` list",
              bool(_md) and "brands" in dict_keys(_md[0]),
              "(measured live: with nothing populating them, navigator.userAgentData.brands came "
              "back EMPTY, and real Chrome always sends brands)")

    # ── (2) UNCONDITIONAL. Measured live: on a box replaying a cached headful UA the string needs no
    #        change, and skipping the call left the hints empty — a tell of its own.
    _stale_guard = []
    for _c in _uao:
        for _test, _branch in if_guards(_c, _ip):
            if not isinstance(_test, ast.Compare):
                continue
            _names = {n.id for n in ast.walk(_test) if isinstance(n, ast.Name)}
            _calls = {n.func.id for n in ast.walk(_test)
                      if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
            if isinstance(_test.ops[0], (ast.Eq, ast.NotEq)) and (
                    {"cleaned", "ua"} & _names or "clean_ua" in _calls):
                _stale_guard.append(ast.unparse(_test))
    check("G7 the UA override is NOT gated on the UA having changed", not _stale_guard,
          f"(found guard(s) {_stale_guard})")

    # ── (3) Device metrics are HEADLESS-only. Headful under Xvfb has a REAL screen of the size the X
    #        server was started with; overriding it swaps a true value for a synthetic one and buys a
    #        detectable surface for nothing.
    _dmo = _by_cmd.get("Emulation.setDeviceMetricsOverride", [])
    check("G7 Emulation.setDeviceMetricsOverride is issued (--window-size does NOT move "
          "window.screen)", bool(_dmo))
    check("G7 …and only under `if HEADLESS:`",
          bool(_dmo) and all(guarded_by_name(c, _ip, "HEADLESS") for c in _dmo),
          f"(guards: {[[ast.unparse(t) for t, b in if_guards(c, _ip)] for c in _dmo]})")

    # ── (4) Every CDP call individually guarded. "Individually" is the load-bearing word: under ONE
    #        shared try, the first failure skips every step after it, so a single unsupported command
    #        would silently cost the whole identity.
    _tries = [n for n in ast.walk(_idf) if isinstance(n, ast.Try)]

    def _cdp_in_try(t):
        """The CDP calls that live in this try's BODY (its handlers/else do not protect anything)."""
        return [c for c in _cdp if any(c is n for st in t.body for n in ast.walk(st))]

    _unguarded = [call_arg_text(c) for c in _cdp
                  if not any(c in _cdp_in_try(t) for t in _tries)]
    check("G7 every CDP call sits inside a try/except", not _unguarded,
          f"(unguarded: {_unguarded})")
    _shared = [sorted(call_arg_text(c) for c in _cdp_in_try(t))
               for t in _tries if len(_cdp_in_try(t)) > 1]
    check("G7 …and no single try wraps TWO of them (one failure must not skip the rest)",
          not _shared, f"(shared: {_shared})")
    _reraise = [t.lineno for t in _tries if _cdp_in_try(t)
                and any(isinstance(s, ast.Raise) for h in t.handlers for s in ast.walk(h))]
    check("G7 …and none of those handlers re-raises (a nicety can never fail a scrape)",
          not _reraise, f"(re-raises at line(s) {_reraise})")

# ── (5) It is actually WIRED IN, and in the only order that works: CDP overrides need a live CDP
#        session, so they must follow __aenter__.
_gd = find_def(SCRAPER_AST, "_get_driver")
check("G7 _get_driver exists", _gd is not None)
if _gd and _idf:
    check("G7 _apply_identity is called from _get_driver (not merely defined)",
          bool(calls_to(_gd, "_apply_identity")),
          "(an unwired helper is the quietest possible way for this whole phase to be a no-op)")
    _enter = lambda n: (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)      # noqa: E731
                        and n.func.attr == "__aenter__")
    _ident = lambda n: (isinstance(n, ast.Call) and isinstance(n.func, ast.Name)           # noqa: E731
                        and n.func.id == "_apply_identity")
    _ordered = False
    for _block in [_gd.body] + [t.body for t in ast.walk(_gd) if isinstance(t, ast.Try)]:
        _ei = stmt_index_containing(_block, _enter)
        _ai = stmt_index_containing(_block, _ident)
        if _ei is not None and _ai is not None and _ei < _ai:
            _ordered = True
            break
    check("G7 …AFTER `await candidate.__aenter__()` in the same block",
          _ordered, "(before it there is no CDP session to override anything on)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G8 no 800x600 — the viewport is set in BOTH the headless and the headful branch")

if _gd:
    _gp = parent_map(_gd)
    _args = attr_calls(_gd, "add_argument")
    _ws = [c for c in _args if "--window-size" in call_arg_text(c)]
    check("G8 --window-size is passed to Chrome at all", bool(_ws),
          f"({[ast.unparse(c.args[0]) for c in _ws]})")
    # STRUCTURAL, not a substring: the claim is about POSITION relative to `if HEADLESS`, and the flag
    # string reads identically whether it is inside that branch or outside it.
    _inside = [ast.unparse(t) for c in _ws for t, b in if_guards(c, _gp)
               if b == "body" and isinstance(t, ast.Name) and t.id == "HEADLESS"]
    check("G8 …OUTSIDE `if HEADLESS:` — so Linux/headless production gets it too", not _inside,
          f"(guards on it: {[ast.unparse(t) for c in _ws for t, b in if_guards(c, _gp)]})")
    _hl = [c for c in _args if "--headless" in call_arg_text(c)]
    check("G8 (sanity) --headless IS inside that branch, so the check above is not vacuous",
          bool(_hl) and all(guarded_by_name(c, _gp, "HEADLESS") for c in _hl),
          f"({[call_arg_text(c) for c in _hl]})")

# The default is the value production runs with; 800x600 is what it was inheriting.
_ws_assign = module_assign("SCRAPER_WINDOW_SIZE")
check("G8 SCRAPER_WINDOW_SIZE is a module-level knob", _ws_assign is not None)
if _ws_assign:
    _ns = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_ws_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
    _val = _ns.get("SCRAPER_WINDOW_SIZE")
    check("G8 …defaulting to a plausible desktop size on an unconfigured box",
          isinstance(_val, str) and "," in _val
          and all(p.strip().isdigit() for p in _val.split(",", 1))
          and int(_val.split(",")[0]) >= 1280 and _val.replace(" ", "") != "800,600",
          f"(default {_val!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G9 the Chrome binary is picked DETERMINISTICALLY, in a fixed order")

# WHY THIS IS A GATE AND NOT A PREFERENCE: selenium_driverless's find_chrome_executable() iterates a
# SET of candidates. Python randomises str hashing per process (PYTHONHASHSEED), so on a box with both
# Chrome and Chromium installed the binary that launches DIFFERS BETWEEN RUNS. A fingerprint that
# changes identity run-to-run is a stronger bot signal than any single static tell — and it also
# invalidates any block-rate measurement taken across those runs, because the two arms silently
# swapped browsers mid-experiment. Real Chrome first: both stacks with demonstrated Cloudflare success
# use real Chrome, not Chromium.
if _gd:
    _which = [c for c in attr_calls(_gd, "which")]
    check("G9 the Linux path resolves the binary itself via shutil.which", bool(_which),
          "(not delegating to the library's set iteration)")

    _fors = [n for n in ast.walk(_gd) if isinstance(n, ast.For)
             and isinstance(n.iter, (ast.Tuple, ast.List))
             and all(isinstance(e, ast.Constant) and isinstance(e.value, str) for e in n.iter.elts)
             and any(c is n2 for c in _which for n2 in ast.walk(n))]
    check("G9 …iterating an ORDERED literal (tuple/list), never a set", bool(_fors),
          "(a set literal here is the bug itself, one level up)")
    if _fors:
        _order = [e.value for e in _fors[0].iter.elts]
        print(f"      preference order: {_order}")
        check("G9 …with google-chrome-stable FIRST", _order[:1] == ["google-chrome-stable"],
              f"({_order})")
        check("G9 …and real Chrome ahead of every Chromium variant",
              all(_order.index(g) < _order.index(c)
                  for g in ("google-chrome-stable", "google-chrome") if g in _order
                  for c in ("chromium-browser", "chromium") if c in _order), f"({_order})")
        # for/else: the else runs only when the loop found nothing, which is exactly the prod box that
        # has Playwright's Chromium under /opt/ms-playwright and nothing on PATH.
        _warn = [c for c in attr_calls(_fors[0], "warning") if "SCRAPER_CHROME_BIN" in call_arg_text(c)]
        _warn_else = [c for st in _fors[0].orelse for c in ast.walk(st)
                      if isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute)
                      and c.func.attr == "warning" and "SCRAPER_CHROME_BIN" in call_arg_text(c)]
        check("G9 the not-found case warns, naming SCRAPER_CHROME_BIN as the remedy",
              bool(_warn_else) or bool(_warn),
              "(silence here is a box that simply cannot scrape, with nothing saying why)")
        check("G9 …in the loop's `else`, i.e. only when nothing was found", bool(_warn_else),
              "(warning unconditionally would cry wolf on every healthy run)")

_fce = [n for n in ast.walk(SCRAPER_AST)
        if isinstance(n, ast.Call)
        and ((isinstance(n.func, ast.Name) and n.func.id == "find_chrome_executable")
             or (isinstance(n.func, ast.Attribute) and n.func.attr == "find_chrome_executable"))]
check("G9 find_chrome_executable() is never called (its set iteration is the defect)", not _fce,
      f"(called at line(s) {[n.lineno for n in _fce]})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G10 --disable-gpu is opt-in and OFF by default")

if _gd:
    _gpu = [c for c in attr_calls(_gd, "add_argument") if "--disable-gpu" in call_arg_text(c)]
    if not _gpu:
        check("G10 --disable-gpu, if present at all, is gated", True, "(flag not used anywhere)")
    else:
        check("G10 --disable-gpu is gated on SCRAPER_DISABLE_GPU",
              all(guarded_by_name(c, parent_map(_gd), "SCRAPER_DISABLE_GPU") for c in _gpu),
              "(unconditional, it forces SwiftShader, whose WEBGL_debug_renderer_info string is a "
              "known headless value)")

_gpu_assign = module_assign("SCRAPER_DISABLE_GPU")
check("G10 SCRAPER_DISABLE_GPU is a module-level knob", _gpu_assign is not None)
if _gpu_assign:
    # Executed against an environment where NOTHING is set — the state of a freshly provisioned box,
    # and the only honest way to read a "default" without mutating this process's real os.environ.
    for _env, _want, _label in (({}, False, "unset"),
                                ({"SCRAPER_DISABLE_GPU": "0"}, False, "explicitly 0"),
                                ({"SCRAPER_DISABLE_GPU": "1"}, True, "explicitly 1")):
        _ns = {"os": _EnvShim(_env)}
        exec(compile(ast.Module(body=[_gpu_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
        _got = _ns.get("SCRAPER_DISABLE_GPU")
        check(f"G10 …{_label} → {'ON' if _want else 'OFF'}", bool(_got) is _want, f"(got {_got!r})")

# The sibling knob: UA cleaning must be ON by default, or every production scrape ships the token.
_ua_assign = module_assign("SCRAPER_UA_CLEAN")
if _ua_assign:
    _ns = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_ua_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
    check("G10 SCRAPER_UA_CLEAN defaults ON (off, an unconfigured box leaks HeadlessChrome)",
          bool(_ns.get("SCRAPER_UA_CLEAN")) is True, f"(got {_ns.get('SCRAPER_UA_CLEAN')!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# PHASE 2 — FREE EXTRACTION WINS. Executed against the P0 fixture corpus. Still no network, no
# browser, no LLM: the fixtures are bytes on disk and every URL in them is an RFC-2606 reserved name
# that nothing here resolves.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
try:
    from tools.fixtures.scraper import loader as FX
    _FX_ERR = ""
except Exception as e:                                                              # noqa: BLE001
    FX, _FX_ERR = None, f"{type(e).__name__}: {e}"

# ⚠️ PARSER PINNED to FX.PARSER, which the loader pins to the one ai_web_scraper uses at all three of
#    its call sites. Parsers disagree about malformed markup, so an inline fixture parsed by a
#    different one would describe a document the scraper never sees.
try:
    from bs4 import BeautifulSoup as _BS
    _BS_ERR = ""
except Exception as e:                                                              # noqa: BLE001
    _BS, _BS_ERR = None, f"{type(e).__name__}"


def fixture_soup(name):
    """(soup, why_not). Never raises: a missing fixture must be REPORTED, not crash the gate.

    bs4 lives behind a lazy import inside load_soup, so an environment without it surfaces here as a
    reason string rather than an ImportError at module scope — and G0 has already FAILED on it by
    then, which is where that fact belongs.
    """
    if FX is None:
        return None, f"fixture loader unavailable ({_FX_ERR})"
    try:
        if not FX.exists(name):
            return None, f"fixture {name!r} is not on disk"
        return FX.load_soup(name), ""
    except Exception as exc:                                                        # noqa: BLE001
        return None, f"{type(exc).__name__}: {exc}"


# The P2 extractors are lifted WITH the constants they dispatch and clamp against, so the vocabulary
# under test is the scraper's, not a copy of it. See lift_funcs.
#
# ⚠️ THIS SET MUST BE COMPLETE, and an incomplete one fails in a way that is NOT obviously about
#    lifting: a helper missing from here is a NameError raised from inside the lifted function, on
#    whichever branch happens to reach it. Found exactly that way — the JSON-LD path never touches
#    _hydration_payloads, so the omission was invisible until a mutation forced the fallback branch
#    and the whole gate died mid-report with no summary. _P2_PATH is reused below to assert that
#    none of these calls the model.
_P2_PATH = ("structured_items", "_jsonld_nodes", "_txt", "_sentiment_from_rating",
            "_hydration_payloads", "_payload_records", "_structured_pagination", "canonical_url",
            # `_JSONLD_ITEM_TYPES` stopped being a flat lookup: a declared type is now resolved
            # against the schema.org SUBCLASS TREE, so the tables and the resolver come too.
            "_declared_item_kinds", "_resolve_declared_type", "_note_unresolved")
# ⚠️ `_structured_pagination`'s HELPERS MUST BE LIFTED WITH IT (N2). It now calls `_same_site`,
# `_pagination_shape_ok` and `_is_next_label` from inside its own broad `except Exception: pass`, so
# a helper missing from this set does not raise — it silently returns "no next page", and every G16
# check then fails as though the reader had gone timid. That is a gate defect wearing a product
# defect's clothes, and it is the same shape G16 exists to catch.
# ⚠️ AND SO IT ROTTED A THIRD TIME — WHICH IS WHY THIS NOW USES `lift_closure`, NOT `lift_funcs`.
# `lift_closure` was written in this very file after the hand-kept list rotted twice in one day, and
# then `_P2` was left on the hand-kept path anyway. The next helper landed exactly as predicted:
# `_structured_pagination` grew `_anchor_next_labels`, this set did not, and the gate CRASHED at G16
# — no tally, no named check, exit 1 — while `ai_web_scraper` itself was measurably correct. Worse,
# the crash was in the pagination reader's own `except` handler, so the failure arrived as a
# NameError while handling a NameError. The dependency set is now COMPUTED to a fixed point, so a new
# helper in the file under test is picked up automatically. `roots` is still the real claim this gate
# makes about ai_web_scraper.py; only what they transitively need is inferred.
_P2, _p2_missing, _p2_closure = lift_closure(
    set(_P2_PATH) | {"_sanitize_item", "_same_site", "_pagination_shape_ok", "_mask_digits",
                     "_is_next_label", "_norm_url"},
    {"json": json, "re": re, "os": os, "urlparse": urlparse, "urljoin": urljoin,
     # `_structured_pagination`'s numbered-paginator and shape-C readers need these two; they are
     # stdlib, so the closure cannot supply them from the module under test.
     "parse_qs": __import__("urllib.parse", fromlist=["parse_qs"]).parse_qs,
     # The computed closure reaches further than the hand-kept set did, so it now pulls in
     # module-level state that needs stdlib the old set never touched (`_LLM_LOCK =
     # threading.Lock()`). Supplying the MODULE is right: the closure must execute the scraper's own
     # definitions, not a gate's re-declaration of them.
     "threading": __import__("threading"), "time": __import__("time"),
     "log": type("L", (), {"info": lambda *a, **k: None, "warning": lambda *a, **k: None,
                           "error": lambda *a, **k: None})()},
    also={"_JSONLD_ITEM_TYPES", "_VALID_SENTIMENTS", "SCRAPER_MAX_ITEM_TEXT_LEN",
          "SCRAPER_STRUCTURED_MIN_ITEMS", "_SCHEMA_PARENT", "_SCHEMA_FURNITURE",
          "_SCHEMA_MAX_HOPS", "_UNRESOLVED_TYPES", "_UNRESOLVED_CAP",
          "_NEXT_TOKENS", "_NEXT_GLYPHS", "_NEXT_FILLER", "_PAGE_PATH_WORDS"})


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G11 structured-first yields real, contract-shaped items with NO model call")

check("G11 the structured-first extractor and its helpers are all at module scope", not _p2_missing,
      f"(missing: {sorted(_p2_missing)})")
check("G11 the fixture corpus is importable", FX is not None, f"({_FX_ERR})")

_ld_soup, _ld_why = fixture_soup("jsonld")
if _p2_missing or _ld_soup is None or _BS is None:
    skip("G11 structured extraction behaviour",
         _ld_why or _BS_ERR or "definitions could not be extracted")
else:
    _declared = FX.FIXTURES["jsonld"]["expected_items"]
    _items = _P2["structured_items"](_ld_soup)
    print(f"      jsonld.html → {len(_items)} items (table declares {_declared})")

    check("G11 it yields at least the item count the fixture table declares",
          isinstance(_items, list) and len(_items) >= _declared,
          f"(got {len(_items)}, declared {_declared}) — [] here is the real failure mode: the page "
          f"falls through to the model, the bill is paid, and nothing says so")

    # C1. build_signals DROPS an item whose text is empty, so emitting one is silent data loss that
    # still reports as a successful free extraction.
    _blank = [i for i, it in enumerate(_items) if not str(it.get("text") or "").strip()]
    check("G11 every item has non-empty text (C1 — build_signals drops a textless item)", not _blank,
          f"(blank at index {_blank})")

    # The SHARED contract, not a second copy of it — REQUIRED_ITEM_KEYS is the same set G4 asserts
    # build_signals reads.
    _short = [(i, sorted(REQUIRED_ITEM_KEYS - set(it))) for i, it in enumerate(_items)
              if REQUIRED_ITEM_KEYS - set(it)]
    check("G11 every item carries the G4 downstream keys", not _short, f"(missing at {_short[:3]})")

    # Against the SCRAPER's own enum, lifted — not a set retyped here, which would keep passing after
    # a value was dropped from the real one.
    _enum = _P2["_VALID_SENTIMENTS"]
    _bad_s = sorted({it.get("sentiment") for it in _items} - set(_enum))
    check("G11 every sentiment is in the scraper's own enum", not _bad_s,
          f"(enum {sorted(_enum)}, offending {_bad_s})")

    _bad_c = [it.get("confidence") for it in _items
              if not isinstance(it.get("confidence"), (int, float))
              or isinstance(it.get("confidence"), bool)
              or not 0.0 <= float(it["confidence"]) <= 1.0]
    check("G11 every confidence is a number within 0..1", not _bad_c, f"(offending {_bad_c})")

    _bad_t = sorted({it.get("type") for it in _items} - set(_P2["_JSONLD_ITEM_TYPES"].values()))
    check("G11 every type is one the scraper's own JSON-LD map produces", not _bad_t,
          f"(offending {_bad_t})")

    # RATINGS PRESERVED, not merely "is a float". The answer key is an INDEPENDENT walk of the raw
    # payload (itemListElement -> item -> reviewRating), which is a different traversal from the
    # production stack-based one — so this cannot pass by both sides making the same mistake.
    def _raw_ratings(soup):
        out = []
        for sc in soup.find_all("script"):
            if "ld+json" not in str(sc.get("type") or "").lower():
                continue
            try:
                doc = json.loads(sc.string or sc.get_text() or "")
            except Exception:                                                       # noqa: BLE001
                continue
            for le in (doc.get("itemListElement") or []) if isinstance(doc, dict) else []:
                node = le.get("item") if isinstance(le, dict) else None
                rr = (node or {}).get("reviewRating") if isinstance(node, dict) else None
                if isinstance(rr, dict) and rr.get("ratingValue") is not None:
                    out.append(float(rr["ratingValue"]))
        return sorted(out)

    _want_r, _got_r = _raw_ratings(_ld_soup), sorted(
        float(it["rating"]) for it in _items if it.get("rating") is not None)
    check("G11 the ratings are PRESERVED from the payload, value for value",
          bool(_want_r) and _want_r == _got_r,
          f"(payload {_want_r}, extracted {_got_r})")
    check("G11 …and the scale is recorded alongside them (a bare 4.0 means nothing)",
          all(it.get("scale") for it in _items if it.get("rating") is not None),
          f"(scales {sorted({it.get('scale') for it in _items})})")

    # ZERO MODEL CALLS — the whole point, asserted structurally over the real subtrees rather than
    # inferred from the fact that this ran offline (it would also run offline while quietly holding
    # a call that only fires on some other page shape).
    _p2_defs = [find_def(SCRAPER_AST, n) for n in _P2_PATH]
    _leaked = [d.name for d in _p2_defs if d is not None and calls_to(d, GEN)]
    check(f"G11 none of the {len(_P2_PATH)} functions on the deterministic path calls the model",
          not _leaked, f"(model call inside {_leaked})")

    # ── THE HYDRATION FALLBACK. JSON-LD is a PUBLISHED contract; a framework payload is an internal
    #    shape we infer from — so it runs only when JSON-LD produced nothing, and the same free win
    #    arrives by a different carrier. nextdata.html has no JSON-LD at all, which is what makes it
    #    the fixture that exercises this branch rather than the one above it.
    _nd_soup, _nd_why = fixture_soup("nextdata")
    if _nd_soup is None:
        check("G11 the nextdata fixture loads", False, f"({_nd_why})")
    else:
        _nd_row = FX.FIXTURES["nextdata"]
        check("G11 (setup) nextdata.html really carries a payload and NO JSON-LD",
              _nd_row["has_nextdata"] and not _nd_row["has_jsonld"],
              f"(nextdata={_nd_row['has_nextdata']}, jsonld={_nd_row['has_jsonld']}) — if it had "
              f"JSON-LD the checks below would silently be testing the other branch")
        _nd = _P2["structured_items"](_nd_soup)
        print(f"      nextdata.html → {len(_nd)} items via the hydration fallback "
              f"(table declares {_nd_row['expected_items']}, payload holds "
              f"{_nd_row['nextdata_items']})")
        check("G11 the hydration payload yields the item count the table declares",
              len(_nd) >= _nd_row["expected_items"],
              f"(got {len(_nd)}, declared {_nd_row['expected_items']})")
        check("G11 …with the C1 non-empty-text rule holding there too",
              _nd and all(str(i.get("text") or "").strip() for i in _nd))
        check("G11 …and the same downstream key contract",
              _nd and all(REQUIRED_ITEM_KEYS <= set(i) for i in _nd),
              f"(missing {sorted(REQUIRED_ITEM_KEYS - set(_nd[0])) if _nd else '?'})")
        # A payload does not DECLARE what its objects mean — we inferred it — so the path must not
        # claim the published type. Everything it emits is `comment`, never `review`.
        check("G11 …and every payload item is typed `comment`, never a claimed `review`",
              {i.get("type") for i in _nd} == {"comment"},
              f"(types {sorted({i.get('type') for i in _nd})})")

        # ⚠️ MEASURED, and NOT what I first asserted: for a RATED record the payload path reports the
        #    same confidence as the JSON-LD path (both 0.9 here), because both derive it from the
        #    rating. The inference discount shows up only where nothing was published to derive from
        #    — the UNRATED default. Comparing the two paths on a rated record therefore proves
        #    nothing, and asserting `<=` on two equal numbers is a check that cannot fail.
        #    Both defaults are measured here rather than written down, so a change to either is caught.
        _bare_ld = _P2["structured_items"](_BS(
            '<html><body><script type="application/ld+json">{"@type":"Review",'
            '"reviewBody":"' + "x" * 40 + '"}</script></body></html>', FX.PARSER))
        _bare_pl = _P2["structured_items"](_BS(
            '<html><body><script id="__NEXT_DATA__" type="application/json">'
            + json.dumps({"props": {"rows": [{"body": "y" * 40 + str(i)} for i in range(4)]}})
            + '</script></body></html>', FX.PARSER))
        check("G11 (setup) both no-rating fixtures actually produced an item",
              len(_bare_ld) == 1 and len(_bare_pl) >= 3,
              f"(jsonld {len(_bare_ld)}, payload {len(_bare_pl)})")
        if _bare_ld and _bare_pl:                                       # noqa: SIM102
            _c_ld, _c_pl = _bare_ld[0]["confidence"], _bare_pl[0]["confidence"]
            check("G11 …and with nothing to derive from, the INFERRED path hedges harder than the "
                  "PUBLISHED one", _c_pl < _c_ld,
                  f"(payload default {_c_pl} vs JSON-LD default {_c_ld})")
            check("G11 …and neither invents a scale it was never told",
                  _bare_ld[0]["scale"] is None and _bare_pl[0]["scale"] is None,
                  f"(jsonld {_bare_ld[0]['scale']!r}, payload {_bare_pl[0]['scale']!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G12 the ItemList wrapper is walked — `item` is load-bearing")

# THE BUG THIS FIXTURE CAUGHT. schema.org's standard list shape is
#     ItemList -> itemListElement[] -> ListItem -> item -> Review
# so a walk that does not descend through `item` collects 12 ListItem WRAPPERS, finds no reviewBody
# on any of them, and returns ZERO items. Silently, on the single most common markup for exactly the
# review lists this fast path exists to read — i.e. the fast path would have looked implemented,
# passed every structural check, and never once fired in production.
_WRAP_HTML = """<html><body><script type="application/ld+json">
{"@context":"https://schema.org","@type":"ItemList","numberOfItems":1,
 "itemListElement":[{"@type":"ListItem","position":1,
   "item":{"@type":"Review","name":"Buried one level down",
     "reviewBody":"This review body is reachable ONLY by descending through the ListItem's `item`.",
     "reviewRating":{"@type":"Rating","ratingValue":5,"bestRating":5}}}]}
</script></body></html>"""

if _p2_missing or FX is None or _BS is None:
    skip("G12 ItemList descent",
         f"P2 definitions, the fixture loader or bs4 unavailable ({_BS_ERR or _FX_ERR}) — see G0")
else:
    _wrap = _BS(_WRAP_HTML, FX.PARSER)
    _nodes = _P2["_jsonld_nodes"](_wrap)
    _types = [str(n.get("@type") or "") for n in _nodes]
    check("G12 the walk reaches the Review nested under ListItem.item",
          "Review" in _types, f"(types reached: {_types})")
    check("G12 …and it is the REVIEW that is reached, not just the wrapper",
          any(n.get("@type") == "Review" and n.get("reviewBody") for n in _nodes),
          f"(reviewBody present on a reached node: "
          f"{[bool(n.get('reviewBody')) for n in _nodes]})")
    _wrap_items = _P2["structured_items"](_wrap)
    check("G12 …so structured_items emits it as a real item",
          len(_wrap_items) == 1 and _wrap_items[0]["type"] == "review"
          and "descending through" in _wrap_items[0]["text"], f"({_wrap_items})")

    # NON-VACUITY. The three checks above would also pass if `item` were irrelevant, so the real
    # function is re-executed with `item` removed from its descent keys. If the key is doing the
    # work, this collapses to zero; if it collapses anyway, the checks above were measuring
    # something else.
    import copy as _copy

    _mut = _copy.deepcopy(find_def(SCRAPER_AST, "_jsonld_nodes"))
    _removed = []
    for _n in ast.walk(_mut):
        if isinstance(_n, (ast.Tuple, ast.List)):
            _keep = [e for e in _n.elts
                     if not (isinstance(e, ast.Constant) and e.value == "item")]
            if len(_keep) != len(_n.elts):
                _removed.append(len(_n.elts) - len(_keep))
                _n.elts = _keep
    check("G12 (setup) `item` is in the walk's descent-key list at all", bool(_removed),
          "(if it is not there, the whole descent is happening some other way and this "
          "mutation proves nothing)")
    if _removed:
        _mns = {"json": json, "__name__": "_aws_mut"}
        exec(compile(ast.fix_missing_locations(ast.Module(body=[_mut], type_ignores=[])),
                     SCRAPER_PATH, "exec"), _mns)
        _mut_types = [str(n.get("@type") or "") for n in _mns["_jsonld_nodes"](_wrap)]
        check("G12 …and removing it collapses the walk to ZERO reviews (so it IS the mechanism)",
              "Review" not in _mut_types,
              f"(without `item` the walk reaches only {_mut_types})")

    # And on the REAL fixture, which is the shape production meets.
    _ld2, _why2 = fixture_soup("jsonld")
    if _ld2 is not None:
        _real = [n for n in _P2["_jsonld_nodes"](_ld2) if n.get("@type") == "Review"]
        check("G12 the real jsonld.html fixture reaches every Review through the same descent",
              len(_real) >= FX.FIXTURES["jsonld"]["expected_items"],
              f"({len(_real)} Review nodes reached, table declares "
              f"{FX.FIXTURES['jsonld']['expected_items']})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G13 the fast path is correctly gated — order, scope, containment, threshold")

_ph = find_def(SCRAPER_AST, "process_html")
check("G13 process_html exists", _ph is not None)

if _ph:
    def _idx(pred):
        return stmt_index_containing(_ph.body, pred)

    _name_call = lambda nm: (lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)  # noqa: E731
                             and n.func.id == nm)

    _i_struct = _idx(_name_call("structured_items"))
    _i_info = _idx(_name_call("informative_page_text"))
    _i_model = _idx(_name_call(GEN))
    print(f"      statement order in process_html: structured_items={_i_struct}  "
          f"informative_page_text={_i_info}  model call={_i_model}")

    check("G13 the structured pre-pass is called in process_html", _i_struct is not None)

    # ── ORDER. informative_page_text DECOMPOSES every <script>, which is where the payload lives;
    #    run after it and the pass always returns nothing, silently. Asserted by statement INDEX —
    #    statements in a block execute in order, so this is a claim about control flow, not about
    #    line numbers.
    check("G13 …BEFORE informative_page_text (which decomposes <script>)",
          _i_struct is not None and _i_info is not None and _i_struct < _i_info,
          f"(structured at stmt {_i_struct}, informative at stmt {_i_info})")
    # …and that hazard is real, not folklore: prove informative_page_text is genuinely the step that
    # strips <script>, so the ordering constraint above is anchored to something.
    #
    # ⚠️ THE SELECTOR IS SPLIT ON COMMAS, NOT SUBSTRING-SEARCHED. `"script" in
    #    "style,noscript,template,…"` is TRUE because NOSCRIPT CONTAINS SCRIPT — a substring check
    #    here passes on a selector that no longer strips <script> at all. Caught by mutation testing:
    #    deleting `script,` from the real selector left this check green. Exactly the failure class
    #    CLAUDE.md records (a gate satisfied by text that merely contains the right characters).
    _ipt = find_def(SCRAPER_AST, "informative_page_text")
    _sel_tokens = {t.strip().lower() for c in attr_calls(_ipt or ast.Module(body=[], type_ignores=[]),
                                                         "select")
                   for t in call_arg_text(c).split(",")}
    _strips = bool(_ipt) and "script" in _sel_tokens and bool(attr_calls(_ipt, "decompose"))
    check("G13 (anchor) informative_page_text really does select+decompose <script>", _strips,
          f"(selector tokens: {sorted(_sel_tokens)}) — if it did not, the ordering check above "
          f"would be guarding a hazard that no longer exists")
    check("G13 …and BEFORE the model call, so a hit costs zero tokens",
          _i_struct is not None and _i_model is not None and _i_struct < _i_model,
          f"(structured at stmt {_i_struct}, model at stmt {_i_model})")

    # ── it must read the ORIGINAL soup, not a cleaned copy
    _sc = [c for c in calls_to(_ph, "structured_items")]
    _soup_arg = all(c.args and isinstance(c.args[0], ast.Name) and c.args[0].id == "soup"
                    for c in _sc)
    _soup_src = _idx(lambda n: isinstance(n, ast.Assign)
                     and any(isinstance(t, ast.Name) and t.id == "soup" for t in n.targets)
                     and any(isinstance(x, ast.Call) and isinstance(x.func, ast.Name)
                             and x.func.id == "BeautifulSoup" for x in ast.walk(n)))
    check("G13 it is handed the soup parsed from the RAW html, before any cleaning",
          bool(_sc) and _soup_arg and _soup_src is not None and _soup_src < _i_struct,
          f"(soup assigned at stmt {_soup_src}, args {[ast.unparse(c) for c in _sc]})")

    # ── SCOPE. Not read — EVALUATED. The real `if` test node is compiled and run against all four
    #    combinations of the two scope arguments, because a guard that reads correctly and evaluates
    #    backwards (an `and` that should be an `or`, a missing `not`) is invisible to inspection.
    _guard = _ph.body[_i_struct] if _i_struct is not None else None
    check("G13 the pre-pass sits under an `if` guard", isinstance(_guard, ast.If),
          f"(it is a {type(_guard).__name__ if _guard is not None else '?'})")
    if isinstance(_guard, ast.If):
        print(f"      guard: {ast.unparse(_guard.test)}")
        _code = compile(ast.Expression(body=_guard.test), SCRAPER_PATH, "eval")
        _cases = (
            ({}, {}, True, "no scope requested → the fast path RUNS"),
            ({"scope_keywords": ["battery"]}, {}, False, "scope_keywords set → SKIPPED"),
            ({}, {"scope_exclusions": ["ads"]}, False, "scope_exclusions set → SKIPPED"),
            ({"scope_keywords": ["battery"]}, {"scope_exclusions": ["ads"]}, False, "both → SKIPPED"),
        )
        for _kw, _ex, _want, _label in _cases:
            _ns = {"SCRAPER_STRUCTURED_FIRST": True,
                   "scope_keywords": _kw.get("scope_keywords"),
                   "scope_exclusions": _ex.get("scope_exclusions")}
            try:
                _got = bool(eval(_code, _ns))                              # noqa: S307
            except Exception as exc:                                                # noqa: BLE001
                _got = f"raised {type(exc).__name__}"
            check(f"G13 {_label}", _got is _want, f"(evaluated to {_got!r})")
        # …and the master switch really is a switch.
        _ns_off = {"SCRAPER_STRUCTURED_FIRST": False, "scope_keywords": None,
                   "scope_exclusions": None}
        check("G13 SCRAPER_STRUCTURED_FIRST=0 turns the whole fast path off",
              bool(eval(_code, _ns_off)) is False)                         # noqa: S307
        # WHY SKIPPING IS RIGHT, not a limitation: scope_keywords means the caller wants items
        # filtered BY MEANING, and a deterministic reader cannot judge topic relevance. Returning
        # the unfiltered set would read as a cost win and be a correctness regression.

        # ── CONTAINMENT. The fast path is an optimisation; it must never be able to break a page.
        _tries = [n for n in _guard.body if isinstance(n, ast.Try)]
        check("G13 the whole pre-pass body is wrapped in try/except", bool(_tries)
              and all(isinstance(s, ast.Try) for s in _guard.body),
              f"(guard body: {[type(s).__name__ for s in _guard.body]})")
        if _tries:
            _t = _tries[0]
            check("G13 …catching broadly, so no page shape can escape it",
                  any(h.type is None or (isinstance(h.type, ast.Name) and h.type.id == "Exception")
                      for h in _t.handlers),
                  f"(handlers: {[ast.unparse(h.type) if h.type else 'bare' for h in _t.handlers]})")
            check("G13 …and never re-raising — a failed optimisation falls through to the model",
                  not any(isinstance(s, ast.Raise) for h in _t.handlers for s in ast.walk(h)))
            check("G13 …and the structured_items call is INSIDE that try, not beside it",
                  any(c is n for c in _sc for st in _t.body for n in ast.walk(st)))

            # ── THRESHOLD. Below it the page is usually a summary widget on a page whose real
            #    content is elsewhere in the DOM, so trusting it would silently under-extract.
            _cmps = [n for n in ast.walk(_t) if isinstance(n, ast.Compare)
                     and any(isinstance(x, ast.Name) and x.id == "SCRAPER_STRUCTURED_MIN_ITEMS"
                             for x in ast.walk(n))]
            check("G13 the hit is gated on SCRAPER_STRUCTURED_MIN_ITEMS", bool(_cmps),
                  f"({[ast.unparse(c) for c in _cmps]})")
            check("G13 …with `>=`, so exactly-the-minimum counts as a hit",
                  bool(_cmps) and all(isinstance(o, ast.GtE) for c in _cmps for o in c.ops),
                  f"({[ast.unparse(c) for c in _cmps]})")
            check("G13 …and a hit RETURNS, so it can never fall through and pay for the model too",
                  any(isinstance(n, ast.Return) for n in ast.walk(_t)))

# The threshold's DEFAULT, executed against an unconfigured environment — the state of a freshly
# provisioned box, and the value production actually runs with.
_min_assign = module_assign("SCRAPER_STRUCTURED_MIN_ITEMS")
_first_assign = module_assign("SCRAPER_STRUCTURED_FIRST")
check("G13 SCRAPER_STRUCTURED_MIN_ITEMS is a module-level knob", _min_assign is not None)
if _min_assign:
    _ns = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_min_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
    _mv = _ns.get("SCRAPER_STRUCTURED_MIN_ITEMS")
    check("G13 …defaulting to a value above 1 on an unconfigured box",
          isinstance(_mv, int) and _mv >= 2,
          f"(default {_mv!r}; at 1 a lone Review widget would beat the page's real content)")
if _first_assign:
    _ns = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_first_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
    check("G13 SCRAPER_STRUCTURED_FIRST defaults ON (off, the saving never happens)",
          bool(_ns.get("SCRAPER_STRUCTURED_FIRST")) is True,
          f"(got {_ns.get('SCRAPER_STRUCTURED_FIRST')!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G14 sentiment is derived on a NORMALISED scale, not on the raw rating")

# WHY THIS IS A GATE. schema.org carries no sentiment field, so it has to be derived from the rating
# — and the extraction prompt's own bands ("positive >= 7.0, neutral 4.0-6.9, negative < 4.0") are
# written for a 10-POINT scale. Applied to a raw 5-star value, a PERFECT 5-star review lands in
# 4.0-6.9 and is labelled "neutral". The page would then be read one way by the deterministic path
# and another way by the model path, both confidently, with nothing to compare them against.
if _p2_missing:
    skip("G14 sentiment normalisation", "definitions could not be extracted — see G11")
else:
    _sfr = _P2["_sentiment_from_rating"]
    for _r, _b, _want, _why in (
            (5, 5, "positive", "a perfect 5-star review — 'neutral' here is the whole bug"),
            (4, 5, "positive", "4/5 = 8.0 normalised"),
            (3, 5, "neutral", "3/5 = 6.0 normalised"),
            (1, 5, "negative", "1/5 = 2.0 normalised"),
            (9, 10, "positive", "already a 10-point scale — must be left alone"),
            (5, 10, "neutral", "5/10 sits mid-band on its own scale"),
            (2, 10, "negative", "2/10"),
            (3.5, 5, "positive", "exactly 7.0 — the positive boundary is inclusive"),
            (2, 5, "neutral", "exactly 4.0 — the neutral boundary is inclusive"),
    ):
        _got, _conf = _sfr(_r, _b)
        check(f"G14 rating {_r} of {_b} → {_want}", _got == _want, f"(got {_got!r}; {_why})")

    # The raw-scale mistake, stated as a measurement rather than a warning.
    check("G14 …and 5/5 is NOT read as the raw 5.0 (which the 10-point bands call 'neutral')",
          _sfr(5, 5)[0] == "positive" and _sfr(5, 10)[0] == "neutral",
          "(same number, different scale, different verdict — that is the normalisation working)")

    # A rating it cannot read must yield "I don't know", never a fabricated label. structured_items
    # then falls back to neutral at LOW confidence, which is an honest hedge rather than a guess.
    for _r, _b, _label in ((None, 5, "a missing rating"), ("excellent", 5, "a non-numeric rating"),
                           (5, "abc", "a non-numeric bestRating")):
        _got = _sfr(_r, _b)
        check(f"G14 {_label} → (None, None), never a guess", _got == (None, None), f"(got {_got})")

    # ── THE bestRating LADDER, pinned as it actually behaves. `b = float(best or 5)` COALESCES every
    #    FALSY bestRating (None, "", 0, 0.0) to the 5-star default, so the guard below it — `if b <= 0:
    #    return None, None` — is reachable only for a TRUTHY non-positive value: the STRING "0", or a
    #    negative number.
    #
    #    ⚠️ MEASURED, AND REPORTED RATHER THAN ASSUMED: that means an integer `"bestRating": 0` is read
    #    as 5-star, while the string `"bestRating": "0"` is rejected — the same malformed payload
    #    answered two different ways depending on its JSON type. It is SAFE either way (see the
    #    division check below) and treating a zero/absent scale as 5-star is the reasonable reading of
    #    broken markup, so this is pinned as behaviour, not failed as a defect. It is pinned in BOTH
    #    directions so that a future edit to either `or 5` or the guard is caught by this gate rather
    #    than discovered on a live page.
    for _b, _want, _label in (
            (None, ("positive", 0.9), "absent → 5-star default"),
            ("", ("positive", 0.9), "empty string → 5-star default"),
            (0, ("positive", 0.9), "integer 0 → coalesced to the 5-star default by `best or 5`"),
            (0.0, ("positive", 0.9), "float 0.0 → likewise coalesced"),
            ("0", (None, None), "STRING '0' is truthy, so the b<=0 guard rejects it"),
            (-5, (None, None), "a negative bestRating is rejected"),
    ):
        check(f"G14 bestRating {_b!r}: {_label}", _sfr(5, _b) == _want, f"(got {_sfr(5, _b)})")
    check("G14 a missing bestRating defaults to exactly the 5-star scale",
          _sfr(5, None) == _sfr(5, 5), f"({_sfr(5, None)} vs {_sfr(5, 5)})")

    # THE INVARIANT THAT MATTERS, and the reason the split above is tolerable: a rating object comes
    # off an untrusted page, so no value in it may divide by zero or escape as an exception.
    _hostile = [None, "", 0, 0.0, -1, "0", "abc", [], {}, True, float("inf"), float("nan"),
                1e308, -1e308, object()]
    _raised = []
    for _rv in _hostile:
        for _bv in _hostile:
            try:
                _out = _sfr(_rv, _bv)
                if not (isinstance(_out, tuple) and len(_out) == 2):
                    _raised.append((repr(_rv)[:20], repr(_bv)[:20], f"returned {_out!r}"))
            except Exception as exc:                                                # noqa: BLE001
                _raised.append((repr(_rv)[:20], repr(_bv)[:20], type(exc).__name__))
    check(f"G14 none of {len(_hostile)}x{len(_hostile)} hostile inputs raises or divides by zero",
          not _raised, f"({_raised[:4]})")
    _labels = {_sfr(r, b)[0] for r in _hostile for b in _hostile}
    check("G14 …and every label they can produce is still in the enum (or None)",
          _labels <= (set(_P2["_VALID_SENTIMENTS"]) | {None}),
          f"(produced {sorted(str(x) for x in _labels)})")

    # ⚠️ ONE MEASURED ESCAPE, NAMED RATHER THAN SWALLOWED. The function catches (TypeError,
    #    ValueError); `float()` of an integer too large for a double raises OverflowError, which is
    #    NEITHER — so a page carrying `"ratingValue": <400 digits>` propagates out of
    #    _sentiment_from_rating AND out of structured_items. Measured end to end, not theorised.
    #    JSON has no integer bound, so this is reachable from a real page, not only a synthetic one.
    _over = None
    try:
        _sfr(10 ** 400, 5)
    except Exception as exc:                                                        # noqa: BLE001
        _over = type(exc).__name__
    check("G14 (measured) an over-large integer rating escapes as OverflowError",
          _over == "OverflowError",
          "(documented here because it is NOT caught by the function's (TypeError, ValueError) — if "
          "this ever starts passing, the source grew a handler and the containment check below "
          "became redundant rather than load-bearing)")

    # …and the reason that escape is a lost SAVING rather than a broken page: structured_items has
    # exactly one call site and it sits inside process_html's broad try, so the fast path aborts and
    # falls through to the model. THIS is the property worth gating — a future refactor that calls
    # structured_items from anywhere unguarded turns a malformed rating into a dead page.
    _parents_all = parent_map(SCRAPER_AST)

    def _inside_broad_try(node):
        cur = node
        while cur in _parents_all:
            par = _parents_all[cur]
            if isinstance(par, ast.Try) and any(cur is n for st in par.body for n in ast.walk(st)):
                if any(h.type is None or (isinstance(h.type, ast.Name) and h.type.id == "Exception")
                       for h in par.handlers):
                    return True
            cur = par
        return False

    _si_calls = calls_to(SCRAPER_AST, "structured_items")
    check("G14 …but every structured_items call site is inside a broad try, so it costs the SAVING, "
          "never the page",
          bool(_si_calls) and all(_inside_broad_try(c) for c in _si_calls),
          f"(call site(s) at line(s) {[c.lineno for c in _si_calls]}; "
          f"unguarded: {[c.lineno for c in _si_calls if not _inside_broad_try(c)]})")
    # Confidence must be a real number in range wherever a label was produced.
    _confs = [_sfr(r, 5)[1] for r in (1, 3, 5)]
    check("G14 every derived label carries a confidence within 0..1",
          all(isinstance(c, float) and 0.0 <= c <= 1.0 for c in _confs), f"({_confs})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G15 the LLM pagination resolver is GONE — and the SSRF gate survived its deletion")

# ⚠️ STRUCTURAL ON PURPOSE, NOT LAZINESS. resolve_next_page_url calls assert_public_url, which does
#    REAL DNS. Executing it would put this gate on the network, and setting NET_GUARD_ALLOW_PRIVATE=1
#    to avoid that would make the SSRF assertion below pass vacuously — the worst of both.
_rnp = find_def(SCRAPER_AST, "resolve_next_page_url")
check("G15 resolve_next_page_url still exists", _rnp is not None)

if _rnp:
    _model_calls = calls_to(_rnp, GEN)
    check("G15 it makes NO model call — the `pagination_resolve` job is deleted, not merely "
          "unlabelled", not _model_calls,
          f"(model call at line(s) {[c.lineno for c in _model_calls]})")
    check("G15 …and urljoin does the work instead",
          bool(calls_to(_rnp, "urljoin")),
          "(urljoin implements RFC 3986 correctly, deterministically, in microseconds — the model "
          "was being paid to reproduce a spec implementation)")

    # THE PART A DELETION MOST EASILY TAKES WITH IT. SEC-033: a scraped next-page URL is attacker-
    # controlled, so it must be validated public + http(s) before it is returned or enqueued.
    check("G15 assert_public_url is still called (the SSRF gate survived the deletion)",
          bool(calls_to(_rnp, "assert_public_url")))
    # Stronger than "it is called somewhere": every value this function hands back must have been
    # through the gate. A `return resolved` added beside the guarded path would compile, work, and
    # be an SSRF hole.
    _nested = {n for d in ast.walk(_rnp)
               if isinstance(d, (ast.FunctionDef, ast.AsyncFunctionDef)) and d is not _rnp
               for n in ast.walk(d)}
    _outer_returns = [n for n in ast.walk(_rnp) if isinstance(n, ast.Return) and n not in _nested]
    _ungated = [ast.unparse(n) for n in _outer_returns
                if not (n.value is None
                        or (isinstance(n.value, ast.Constant) and n.value.value == "")
                        or (isinstance(n.value, ast.Call) and isinstance(n.value.func, ast.Name)
                            and n.value.func.id == "_safe"))]
    check("G15 …and EVERY value it returns is either \"\" or a gated one", not _ungated,
          f"(ungated return(s): {_ungated})")

    # The gate helper itself must convert a rejection into "", not into an exception the caller has
    # to remember to handle — callers already treat "" as "no next page".
    _safe_def = next((d for d in ast.walk(_rnp)
                      if isinstance(d, ast.FunctionDef) and d.name == "_safe"), None)
    check("G15 the gate helper catches SsrfError and returns \"\" rather than raising",
          _safe_def is not None
          and any(isinstance(h.type, ast.Name) and h.type.id == "SsrfError"
                  for h in [h for t in ast.walk(_safe_def) if isinstance(t, ast.Try)
                            for h in t.handlers])
          and not any(isinstance(s, ast.Raise) for s in ast.walk(_safe_def)))

# THE COUNT. Read from G2's EXPECTED so the two can never drift; `pagination_resolve` is named
# explicitly because its RETURN is what this gate exists to prevent.
check(f"G15 exactly {len(EXPECTED)} distinct job labels remain across the module",
      len({x for x in _JOB_LABELS if x}) == len(EXPECTED),
      f"(found {sorted(x for x in _JOB_LABELS if x)})")
check("G15 …and 'pagination_resolve' is not one of them", "pagination_resolve" not in _JOB_LABELS,
      f"({sorted(x for x in _JOB_LABELS if x)})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G16 rel=next and rel=canonical are read deterministically, across the whole corpus")

# EXPECTATIONS ARE READ FROM loader.py's FROZEN TABLE, never written here. A second copy of
# "static_page3 has no next page" would rot independently of the first, and the two would then
# disagree about the corpus while both passed.
if _p2_missing or FX is None:
    skip("G16 pagination/canonical extraction", "P2 definitions or the fixture loader unavailable")
else:
    FX.refresh()
    _pag, _canon = _P2["_structured_pagination"], _P2["canonical_url"]
    _html_rows = [(n, r) for n, r in FX.FIXTURES.items() if str(r["path"]).endswith(".html")]
    check("G16 the HTML corpus is on disk", bool(_html_rows) and all(r["present"] for _, r in _html_rows),
          f"({sum(1 for _, r in _html_rows if r['present'])}/{len(_html_rows)} present)")

    # The header capture is an INDEPENDENT file describing the same pages — the only non-circular
    # answer key available for canonical, since re-reading <link rel=canonical> here would just be
    # a second implementation of the function under test.
    try:
        _hdr = {r.get("file"): r for r in
                json.loads(FX.load("rel_next_headers")).get("responses", [])}
    except Exception as e:                                                          # noqa: BLE001
        _hdr = {}
        check("G16 the header capture is readable", False, f"({type(e).__name__}: {e})")

    _mismatch_next, _mismatch_canon = [], []
    for _name, _row in _html_rows:
        if not _row["present"]:
            continue
        _soup, _why = fixture_soup(_name)
        if _soup is None:
            check(f"G16 {_name} loads", False, f"({_why})")
            continue
        # ⚠️ THE PARENT URL IS LOAD-BEARING NOW, AND THE OLD COMMENT HERE WAS WHY THIS BROKE.
        # It said "_structured_pagination only string-compares against it" — true until N2, which
        # made a DECLARED `rel=next` prove it is the same document at a different offset (Sphinx
        # emits a document-order rel=next to the next CHAPTER). Against a `/placeholder` parent a
        # perfectly good `?page=2` declaration is not number-shaped, so the fixture's own
        # declaration was refused and G16 read it as the reader going blind.
        # The page's `<link rel=canonical>` is its REAL address, is a different tag from the one
        # under test (so this is not circular), and is what a live crawl would pass here.
        _p = _pag(_soup, _canon(_soup) or "https://reviews.example.com/placeholder?page=1")
        _want_next = _row["has_next_anchor"]
        if bool(_p["has_link"]) != bool(_want_next) or (_p["type"] == "next_page") != bool(_want_next):
            _mismatch_next.append((_name, _want_next, _p))
        _got_c = _canon(_soup)
        _want_c = (_hdr.get(os.path.basename(str(_row["path"]))) or {}).get("request_url")
        if _want_c and _got_c and _got_c != _want_c:
            _mismatch_canon.append((_name, _got_c, _want_c))

    check(f"G16 _structured_pagination agrees with the table on all {len(_html_rows)} HTML fixtures",
          not _mismatch_next, f"(disagreements: {_mismatch_next})")

    # The four the task calls out, named individually so a failure says WHICH page and WHY.
    for _name, _label in (("static_page1", "page 1 of a paginated chain"),
                          ("static_page2", "the middle of the chain"),
                          ("static_page3", "the LAST page — this is the termination condition"),
                          ("loadmore", "a JS 'Load more' control with no usable href")):
        _soup, _why = fixture_soup(_name)
        if _soup is None:
            check(f"G16 {_name}", False, f"({_why})")
            continue
        _p = _pag(_soup, _canon(_soup) or "https://reviews.example.com/placeholder?page=1")
        _want = FX.FIXTURES[_name]["has_next_anchor"]
        check(f"G16 {_name} → has_link={_want}  ({_label})",
              bool(_p["has_link"]) is bool(_want)
              and _p["type"] == ("next_page" if _want else "none"),
              f"(got {_p})")
        # A `none` verdict must carry no href either — a leftover href with has_link False is the
        # shape a caller reads past.
        if not _want:
            check(f"G16 …and {_name} returns no href with it", not _p["href"], f"(got {_p['href']!r})")

    # CROSS-FILE. The DOM's rel=next and the HTTP Link header are two independent statements of the
    # same fact, written into two different files. Agreement is a real assertion; a single-file check
    # could never make it.
    for _name in ("static_page1", "static_page2"):
        _soup, _ = fixture_soup(_name)
        _want_href = FX.FIXTURES[_name]["header_link_next"]
        if _soup is None or not _want_href:
            continue
        _p = _pag(_soup, _canon(_soup) or "https://reviews.example.com/placeholder?page=1")
        check(f"G16 {_name}'s DOM rel=next matches the Link header the capture recorded",
              _p["href"] == _want_href, f"(DOM {_p['href']!r} vs header {_want_href!r})")

    check("G16 canonical_url matches the header capture's request_url on every page that has one",
          not _mismatch_canon, f"(disagreements: {_mismatch_canon})")
    _canon_seen = sum(1 for n, r in _html_rows
                      if r["present"] and _canon(fixture_soup(n)[0]))
    check("G16 …and it is not vacuous — most of the corpus really does declare one",
          _canon_seen >= len(_html_rows) - 2, f"({_canon_seen}/{len(_html_rows)} declare a canonical)")
    # The honest asymmetry: a bot wall publishes no canonical, and the function must return "" there
    # rather than inventing one.
    _blk, _ = fixture_soup("blocked_cloudflare")
    if _blk is not None:
        check("G16 a page with no <link rel=canonical> yields \"\", never a guess",
              _canon(_blk) == "", f"(got {_canon(_blk)!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# PHASE 3/4 — PROMPT-DRIVEN EXTRACTION. Still offline: no network, no browser, no model. The one
# model call this feature makes (`schema_derive`) is replaced by a stub whose responses are chosen
# HERE, so every branch of the failure ladder is reachable and none of them costs a token.
# ══════════════════════════════════════════════════════════════════════════════════════════════════


class _LogShim:
    """Stands in for the module's `log`. Records instead of printing, so a warning is a FACT the
    gate can assert on rather than noise in the report."""

    def __init__(self):
        self.lines = []

    def _rec(self, msg, *a, **k):
        self.lines.append(str(msg))

    warning = info = error = debug = _rec


class _GenStub:
    """Stands in for generate_content_with_intelligent_fallback.

    Counting calls is half the point: G20 asserts an EMPTY prompt returns {} *without ever reaching
    the model*, and "returned {}" alone cannot tell that apart from "called the model, got nothing,
    returned {}" — one is free and one bills for every run with no prompt.
    """

    def __init__(self):
        self.reply, self.raises, self.calls = "", None, []

    def __call__(self, *a, **k):
        self.calls.append((a, k))
        if self.raises is not None:
            raise self.raises
        return self.reply


_GEN_STUB = _GenStub()
_LOG_STUB = _LogShim()

# ⚠️ `os` is the _EnvShim, not the real os. The knobs lifted here (SCRAPER_PROMPT_EXTRACT,
#    SCRAPER_SCHEMA_MAX_FIELDS, SCRAPER_MAX_ITEM_TEXT_LEN) are `os.getenv(...)` expressions, so the
#    real environment would make this gate report whatever the operator happened to export. Against
#    an empty mapping they evaluate to their DEFAULTS — the values a freshly provisioned box runs
#    with, which is the only reproducible thing to measure. None of the lifted FUNCTIONS touches os.
_P3, _p3_missing = lift_funcs(
    {"envelope_item", "_render_fields", "_sanitize_item", "derive_extraction_schema"},
    {"json": json, "re": re, "os": _EnvShim({}), "log": _LOG_STUB,
     "generate_content_with_intelligent_fallback": _GEN_STUB},
    consts={"_VALID_SENTIMENTS", "SCRAPER_MAX_ITEM_TEXT_LEN", "SCRAPER_SCHEMA_MAX_FIELDS",
            "SCRAPER_PROMPT_EXTRACT", "MISTRAL_MODEL"})

# The downstream consumer, imported for real. build_signals is a PURE function over dicts — it opens
# no connection, and the module was measured importing cleanly with ArcadeDB down. Wrapped anyway:
# in an environment where the brain package cannot load, that is an operator fact to report, not a
# traceback that takes the whole report with it.
try:
    from brain.ingest_scrape import build_signals as _BUILD_SIGNALS
    _BS_ERR = ""
except Exception as _e:                                                             # noqa: BLE001
    _BUILD_SIGNALS, _BS_ERR = None, f"{type(_e).__name__}: {_e}"

# One custom record and the schema that describes it, used by G17/G18/G21. Deliberately mixed types
# (string, number, string[]) because the renderer has to flatten a list into prose and a number into
# text, and both are places a naive implementation emits "None" or "[]" into the KG.
_SCHEMA = {
    "item_name": "pricing_tier",
    "fields": [
        {"name": "tier_name", "type": "string", "description": "the plan's name"},
        {"name": "monthly_price", "type": "number", "description": "price per month"},
        {"name": "included_features", "type": "string[]", "description": "what the tier includes"},
    ],
}
_RECORDS = [
    {"tier_name": "Pro", "monthly_price": 29, "included_features": ["SSO", "audit log"]},
    {"tier_name": "Team", "monthly_price": 99, "included_features": ["SSO", "SCIM", "audit log"]},
    {"tier_name": "Free", "monthly_price": 0, "included_features": []},
]


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G17 the envelope is what makes a prompt-driven scrape reach the KG at all")

# WHY THIS IS THE FIRST P3 GATE. brain/ingest_scrape.build_signals reads item["text"] and then does
# `if not body: continue`. A custom record — {tier_name, monthly_price, included_features} — has no
# `text`. So without the envelope EVERY record is dropped, and the run reports success having written
# NOTHING to the graph: no exception, no warning, no count that looks wrong. Silent total data loss,
# and it is exactly the class of failure a structural check cannot see, because the producer and the
# consumer are both individually correct and simply do not agree.

check("G17 envelope_item, _render_fields and _sanitize_item are all at module scope", not _p3_missing,
      f"(missing: {sorted(_p3_missing)})")

if _p3_missing:
    skip("G17 envelope behaviour", "definitions could not be extracted — see the failure above")
else:
    _env = _P3["envelope_item"]
    _enveloped = [_env(r, _SCHEMA) for r in _RECORDS]
    print(f"      envelope_item → text: {_enveloped[0].get('text')!r}")

    # ⚠️ EVERY read below goes through .get(). The failure this gate exists to catch — envelope_item
    #    losing its rendering — makes it return {} , and `_enveloped[0]["text"]` would then raise a
    #    KeyError that kills the whole report with a traceback and NO summary, so the one check
    #    written to catch that regression would never get to print. Found exactly that way, by the
    #    mutation test: the gate CRASHED rather than going red. Same rule as parse_module's.
    def _txt(i):
        return str((_enveloped[i] or {}).get("text") or "")

    # ── (1) NON-EMPTY TEXT. The whole point, and the one that is fatal when it is wrong.
    _blank = [i for i, e in enumerate(_enveloped) if not str(e.get("text") or "").strip()]
    check("G17 every enveloped record has NON-EMPTY text", not _blank,
          f"(blank at index {_blank}) — build_signals drops a textless item, so a blank here is the "
          f"whole run writing nothing while reporting success")

    # …and it is a rendering of the ACTUAL VALUES, not a non-empty placeholder that would satisfy the
    # check above while carrying no information into the embedding.
    _t0 = _txt(0)
    check("G17 …and the text renders the real values, not a placeholder",
          all(s in _t0 for s in ("Pro", "29", "SSO", "audit log")), f"({_t0!r})")
    check("G17 …with the field NAMES made readable (snake_case would embed as one token)",
          "tier name" in _t0 and "tier_name" not in _t0, f"({_t0!r})")
    check("G17 …and a list value flattened, never rendered as a Python repr",
          "['SSO'" not in _t0 and "[]" not in _t0, f"({_t0!r})")
    # A field the page did not state must be ABSENT from the prose, not rendered as "None"/"[]" —
    # "included features: []" is a sentence asserting something the page never said.
    _t2 = _txt(2)
    check("G17 …and an empty field is omitted from the prose entirely",
          bool(_t2) and "included features" not in _t2 and "None" not in _t2, f"({_t2!r})")

    # ── (2) THE MACHINE-READABLE PAYLOAD SURVIVES. `text` is for the KG's semantics; `fields` is the
    #        table the user actually asked for, and it must come through value-for-value.
    _f0 = _enveloped[0].get("fields")
    check("G17 `fields` carries the original payload, value for value",
          _f0 == _RECORDS[0], f"(got {_f0!r} vs {_RECORDS[0]!r})")

    # ── (3) TYPE is the schema's item_name, so the KG stream is named after what the user asked for
    #        rather than being bucketed as a generic "review".
    check("G17 `type` is the schema's item_name",
          {e.get("type") for e in _enveloped} == {"pricing_tier"},
          f"(got {sorted({e.get('type') for e in _enveloped})})")

    # ── (4) THE FROZEN CONTRACT. The SHARED set, so a prompt-driven item is indistinguishable from
    #        every other item downstream — which is the property that made this design cheap.
    _short = [(i, sorted(REQUIRED_ITEM_KEYS - set(e))) for i, e in enumerate(_enveloped)
              if REQUIRED_ITEM_KEYS - set(e)]
    check("G17 every enveloped item carries the G4 downstream keys", not _short,
          f"(missing at {_short})")
    # The key set is CLOSED. envelope_item builds its result by enumerating keys, so no key invented
    # by an untrusted page can arrive at the item's top level — where nothing would clamp it.
    _extra = sorted(set().union(*(set(e) for e in _enveloped)) - (REQUIRED_ITEM_KEYS | {"fields", "time"}))
    check("G17 …and NO other key, so a page cannot smuggle one onto the item's top level", not _extra,
          f"(unexpected {_extra})")
    check("G17 a custom extraction is not given a fabricated sentiment",
          {e.get("sentiment") for e in _enveloped} == {"neutral"}
          and all(e.get("confidence", 1) <= 0.5 for e in _enveloped),
          f"(sentiments {sorted({e.get('sentiment') for e in _enveloped})}, "
          f"confidences {sorted({e.get('confidence') for e in _enveloped})}) — a fact list is not an "
          f"opinion, so neutral-at-low-confidence records 'not assessed' rather than asserting calm")

    # ── (5) NOTHING RENDERABLE → {} , NOT A GHOST ITEM. An item with a present-but-empty text would
    #        be dropped by build_signals anyway; emitting one here just moves the silence downstream.
    for _raw, _label in ((None, "None"), ("a string", "a non-dict"), ([], "a list"),
                         ({}, "an empty dict"),
                         ({"tier_name": None}, "every value None"),
                         ({"tier_name": "", "monthly_price": None}, "every value empty"),
                         ({"included_features": []}, "an empty list only"),
                         ({"time": "12:00"}, "only envelope-reserved keys")):
        _out = _env(_raw, _SCHEMA)
        check(f"G17 {_label} → {{}} (no ghost item)", _out == {}, f"(got {_out!r})")

    # The model IS allowed to send prose; when it does, that wins over the rendering.
    _prose = _env({"text": "  The Pro tier costs $29 a month.  "}, _SCHEMA)
    check("G17 a record that DOES carry prose keeps it (stripped), rather than being re-rendered",
          _prose.get("text") == "The Pro tier costs $29 a month.", f"({_prose.get('text')!r})")

    # ── (6) NON-VACUITY, in-gate: re-execute the REAL function with the rendering removed. If the
    #        renderer is what produces `text`, this collapses to {} on every record. If it collapses
    #        anyway, checks (1)-(4) were measuring something else.
    import copy as _copy

    _mut_env = _copy.deepcopy(find_def(SCRAPER_AST, "envelope_item"))
    _cut = 0

    class _KillRender(ast.NodeTransformer):
        def visit_Call(self, node):
            self.generic_visit(node)
            if isinstance(node.func, ast.Name) and node.func.id == "_render_fields":
                return ast.Constant(value="")
            return node

    _mut_env = ast.fix_missing_locations(_KillRender().visit(_mut_env))
    _cut = len([n for n in ast.walk(find_def(SCRAPER_AST, "envelope_item"))
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                and n.func.id == "_render_fields"])
    check("G17 (setup) envelope_item really does call the renderer", _cut >= 1,
          "(if it does not, the mutation below proves nothing)")
    if _cut:
        _mns = dict(_P3)
        exec(compile(ast.Module(body=[_mut_env], type_ignores=[]), SCRAPER_PATH, "exec"), _mns)
        _mut_out = [_mns["envelope_item"](r, _SCHEMA) for r in _RECORDS]
        check("G17 …and removing it collapses EVERY record to {} (so the renderer IS the mechanism)",
              all(o == {} for o in _mut_out), f"(got {_mut_out})")

    # ── (7) THE DECISIVE TEST — the real downstream consumer, run for real.
    if _BUILD_SIGNALS is None:
        skip("G17 build_signals round trip", f"brain.ingest_scrape did not import ({_BS_ERR})")
    else:
        _page = {"url": "https://pricing.example.com/plans", "index": 0, "parent_url": None,
                 "data": {"page_type": "pricing_tiers", "items": _enveloped}}
        _sigs = _BUILD_SIGNALS([_page], scrape_id="verify-p3", query="pricing tiers")
        print(f"      build_signals([1 page × {len(_enveloped)} enveloped items]) → "
              f"{len(_sigs)} signals")
        check("G17 build_signals turns every enveloped record into a real signal",
              len(_sigs) == len(_enveloped), f"(got {len(_sigs)} of {len(_enveloped)})")
        check("G17 …each carrying the rendered text as its normalized_text (the KG's ML input)",
              bool(_sigs) and all(s.get("normalized_text", "").strip() for s in _sigs)
              and "SSO" in _sigs[0].get("normalized_text", ""),
              f"({[s.get('normalized_text', '')[:40] for s in _sigs]})")
        check("G17 …under the web_scrape integration, streamed by the schema's item_name",
              {s.get("integration") for s in _sigs} == {"web_scrape"}
              and {s.get("stream") for s in _sigs} == {"pricing_tier"},
              f"(streams {sorted({s.get('stream') for s in _sigs})})")
        _again = _BUILD_SIGNALS([_page], scrape_id="verify-p3", query="pricing tiers")
        check("G17 …with distinct, deterministic external_ids (no self-collision)",
              bool(_sigs) and len({s.get("external_id") for s in _sigs}) == len(_sigs)
              and [s.get("external_id") for s in _sigs] == [s.get("external_id") for s in _again],
              f"({[s.get('external_id') for s in _sigs]})")

        # THE COUNTERFACTUAL. "3 signals came out" only means something beside "0 came out without
        # this" — and 0 is what the feature would have shipped had the envelope been forgotten.
        _raw_page = {"url": "https://pricing.example.com/plans", "index": 0, "parent_url": None,
                     "data": {"page_type": "pricing_tiers", "items": _RECORDS}}
        _raw_sigs = _BUILD_SIGNALS([_raw_page], scrape_id="verify-p3", query="pricing tiers")
        check("G17 …and the SAME records UN-enveloped yield ZERO signals",
              _raw_sigs == [], f"(got {len(_raw_sigs)}) — this is the silent total data loss the "
                               f"envelope exists to prevent: a scrape that reports success, writes "
                               f"nothing, and says so nowhere")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G18 the untrusted `fields` payload is clamped in every direction")

# WHY `fields` SPECIFICALLY. Every other key on an item is a name THIS code chose, with a type and a
# range it checks: sentiment is constrained to an enum, confidence and rating are coerced and
# clamped, text and title are length-capped. `fields` is the one un-enumerated key — its SHAPE is
# whatever the user asked for and its VALUES come from an untrusted third-party page through a model.
# It is therefore the obvious way to push a blob into the KG, and the only thing standing in the way
# is _sanitize_item bounding it by key count, key length and value size (including inside lists).
if _p3_missing:
    skip("G18 fields clamping", "definitions could not be extracted — see G17")
else:
    _san = _P3["_sanitize_item"]
    _MAXF = _P3["SCRAPER_SCHEMA_MAX_FIELDS"]
    print(f"      SCRAPER_SCHEMA_MAX_FIELDS default = {_MAXF} (key budget {_MAXF * 2})")

    _hostile = {
        # first, so it survives the key-count slice and the key-length clamp is actually exercised
        "K" * 5000: "a five-thousand-character key",
        "blob": "A" * 1_000_000,
        "huge_list": ["x" * 5000] * 10_000,
        "nested": {"a": {"b": {"c": "deep"}}},
        "ok_number": 42,
        "ok_bool": True,
        "ok_none": None,
    }
    _hostile.update({f"pad_{i}": i for i in range(500)})
    _before_keys = len(_hostile)

    try:
        _out = _san({"text": "hostile page", "sentiment": "positive", "confidence": 0.9,
                     "fields": dict(_hostile)})
        _raised = None
    except Exception as _e:                                                         # noqa: BLE001
        _out, _raised = None, f"{type(_e).__name__}: {_e}"
    check("G18 a hostile payload does not raise", _raised is None, f"({_raised})")

    if _out is not None:
        _cf = _out.get("fields") or {}
        check(f"G18 {_before_keys} keys are clamped to at most {_MAXF * 2}",
              len(_cf) <= _MAXF * 2, f"(kept {len(_cf)})")
        _longk = [k for k in _cf if len(k) > 80]
        check("G18 no key survives longer than 80 chars (the 5,000-char key was first in)",
              not _longk, f"(over-long: {[len(k) for k in _longk]})")
        _longv = [(k, len(v)) for k, v in _cf.items() if isinstance(v, str) and len(v) > 4000]
        check("G18 the 1 MB string value is capped at 4,000 chars", not _longv, f"({_longv})")
        _lists = [(k, len(v)) for k, v in _cf.items() if isinstance(v, list) and len(v) > 100]
        check("G18 the 10,000-element list is capped at 100 elements", not _lists, f"({_lists})")
        _elem = [len(x) for v in _cf.values() if isinstance(v, list) for x in v
                 if isinstance(x, str) and len(x) > 1000]
        check("G18 …and every element INSIDE a list is capped at 1,000 chars too", not _elem,
              f"(over-long elements: {_elem[:4]}) — capping the list length alone still admits "
              f"100 megabyte-strings")
        _nonprim = [(k, type(v).__name__) for k, v in _cf.items()
                    if not isinstance(v, (str, int, float, bool, list, type(None)))]
        check("G18 a nested dict is flattened to a bounded string, never stored as a structure",
              not _nonprim, f"({_nonprim})")
        # The property that actually matters, stated as one number rather than four: the payload
        # cannot be arbitrarily large. Worst case is bounded by (keys x key-len) + (keys x value-cap).
        _size = len(json.dumps(_cf, default=str))
        _bound = _MAXF * 2 * (80 + 100 * 1000 + 64)
        check("G18 the whole clamped payload is bounded, not merely 'smaller'",
              _size <= _bound, f"({_size:,} bytes, bound {_bound:,})")
        check("G18 …and it is still JSON-serialisable (it is written into structured_fields)",
              isinstance(_size, int) and _size > 0)
        # The benign keys must SURVIVE. A clamp that discards good data is a different bug wearing
        # the same green tick.
        check("G18 (non-vacuity) benign primitive values pass through unchanged",
              _cf.get("ok_number") == 42 and _cf.get("ok_bool") is True
              and "ok_none" in _cf and _cf["ok_none"] is None,
              f"(number {_cf.get('ok_number')!r}, bool {_cf.get('ok_bool')!r}, "
              f"none present {'ok_none' in _cf})")

    # A NON-DICT payload is NEVER STORED AS A PAYLOAD. That is the property; "the key is removed"
    # was only ever the mechanism, and asserting the mechanism put this gate in direct contradiction
    # with `verify_extract_deterministic` D6, which derives its required-key set FROM `build_signals`
    # and therefore demands `fields` on every item once the consumer reads it.
    #
    # Normalising to None satisfies BOTH: a downstream `.get("fields")` still never receives a type
    # it does not expect (which is the whole of G18's stated concern — "storing a list hands every
    # downstream `.get()` a type it does not expect"), and an item's SHAPE no longer varies by which
    # reader produced it. It is also a strictly stronger assertion than `not in`: this catches a
    # present-but-wrong-type value, which a key-absence check cannot see.
    for _bad, _label in (([1, 2, 3], "a list"), ("just a string", "a string"), (42, "an int"),
                         (None, "None"), (True, "a bool")):
        _o = _san({"text": "t", "fields": _bad})
        _v = _o.get("fields")
        check(f"G18 `fields` set to {_label} is never stored as a payload",
              _v is None or isinstance(_v, dict), f"(left {_v!r} of type {type(_v).__name__})")
        check(f"G18 …and {_label} specifically becomes None, not a coerced value",
              _v is None, f"(left {_v!r})")
    # …and an item that never had one carries an EXPLICIT None — the same distinction the receipts
    # draw between "measured zero" and "not measured", applied to an item's own shape.
    _plain = _san({"text": "t", "sentiment": "positive", "confidence": 0.5})
    check("G18 an item with no `fields` at all carries an explicit None",
          "fields" in _plain and _plain["fields"] is None, f"({_plain})")
    # NON-VACUITY: a real payload must still survive, or the rule above could be "always None".
    _keep = _san({"text": "t", "fields": {"author": "A. Name", "price": "£12.84"}})
    check("G18 (non-vacuity) a genuine dict payload still survives",
          isinstance(_keep.get("fields"), dict) and _keep["fields"].get("author") == "A. Name",
          f"({_keep.get('fields')!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G19 the schema is PINNED for the run, and it REPLACES the generic prompt")

# WHY PINNING IS THE FEATURE. Derived per page, page 1 returns {price}, page 2 {cost}, page 3
# {price_usd} — and 40 pages produce a ragged pile instead of a table, which is the entire value of
# asking the user what they want. One derivation up front fixes the field names for the whole run.
_dsx = find_def(SCRAPER_AST, "derive_extraction_schema")
check("G19 derive_extraction_schema exists", _dsx is not None)

if _ph:
    _in_page = [fn for fn in ("process_html", "scrape_and_extract")
                if (find_def(SCRAPER_AST, fn) is not None
                    and calls_to(find_def(SCRAPER_AST, fn), "derive_extraction_schema"))]
    check("G19 it is NOT called from any PER-PAGE function", not _in_page,
          f"(called inside {_in_page}) — a per-page derivation is the ragged-pile bug itself")

    _has, _dflt = param_default(_ph, "extract_schema")
    check("G19 process_html takes the schema as a PARAMETER", _has,
          f"(params: {sorted(param_names(_ph))})")
    check("G19 …defaulting to None, so every existing caller is byte-unaffected",
          _has and isinstance(_dflt, ast.Constant) and _dflt.value is None,
          f"(default {ast.unparse(_dflt) if _dflt is not None else '<none>'})")

    # Every call site in the module, reported. Today the wizard wiring is not landed, so this is an
    # INVENTORY rather than an assertion — said out loud, because a check that passes because there
    # is nothing to check is the kind this file warns about.
    _ds_calls = calls_to(SCRAPER_AST, "derive_extraction_schema")
    print(f"      derive_extraction_schema call sites in ai_web_scraper.py: "
          f"{[c.lineno for c in _ds_calls] or 'none (the wizard wires it from outside this module)'}")

    # ── REPLACED, NOT APPENDED. Asking for the user's fields AND the generic review/sentiment shape
    #    in one prompt produces items that are half one shape and half the other; §0ba records that an
    #    instruction CONFLICT is obeyed worse than either instruction alone.
    _sifs = [st for st in _ph.body if isinstance(st, ast.If)
             and any(isinstance(n, ast.Name) and n.id == "extract_schema" for n in ast.walk(st.test))
             and any(isinstance(n, ast.Constant) and n.value == "fields" for n in ast.walk(st.test))]

    def _assigns_to(block, name):
        return [n for st in block for n in ast.walk(st) if isinstance(n, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == name for t in n.targets)]

    def _augassigns_to(block, name):
        return [n for st in block for n in ast.walk(st) if isinstance(n, ast.AugAssign)
                and isinstance(n.target, ast.Name) and n.target.id == name]

    # ⚠️ SELECTED ON "TOUCHES full_prompt AT ALL", not on "assigns it". Keyed on Assign alone, a
    #    branch that switched to `+=` would stop looking like the prompt branch, this selector would
    #    return None, and the two checks below — the ones written for exactly that regression — would
    #    be SKIPPED rather than failed. Measured: the mutation test reported only the generic outer
    #    failure, which named the wrong thing.
    _prompt_if = next((s for s in _sifs if _assigns_to(s.body, "full_prompt")
                       or _augassigns_to(s.body, "full_prompt")), None)
    check("G19 there is a schema branch that builds its own prompt", _prompt_if is not None,
          f"({len(_sifs)} extract_schema branch(es) in process_html)")

    if _prompt_if is not None:
        # ⚠️ Every read of `_pa` below is index-guarded, for the same reason G17's are: the exact
        #    regression under test (an `+=` in place of the assignment) empties this list, and
        #    `_pa[0]` would then raise an IndexError that kills the report instead of failing the
        #    check written to catch it. Caught by the mutation test, twice — first in G17, then here.
        _pa = _assigns_to(_prompt_if.body, "full_prompt")
        _pa0 = _pa[0] if _pa else None
        _pg = _augassigns_to(_prompt_if.body, "full_prompt")
        check("G19 …by ASSIGNING full_prompt outright", len(_pa) == 1, f"({len(_pa)} assignment(s))")
        check("G19 …and never by `+=` — appending is what produces the half-and-half items",
              not _pg, f"({len(_pg)} augmented assignment(s))")
        _self_ref = [ast.unparse(n)[:60] for a in _pa for n in ast.walk(a.value)
                     if isinstance(n, ast.Name) and n.id == "full_prompt"]
        check("G19 …and the replacement does not embed the generic prompt either", not _self_ref,
              f"({_self_ref}) — `f\"{{full_prompt}} …\"` is an append wearing an assignment")

        # NON-VACUITY. The sibling branch really does append, so the detector above is known to
        # detect appends rather than known to find nothing.
        _elif_aug = _augassigns_to(_prompt_if.orelse, "full_prompt")
        check("G19 (non-vacuity) the sibling SCRAPER_EXTRACT_V2 branch DOES use `+=`",
              bool(_elif_aug), "(if nothing in this function appends, the check above cannot fail)")

        # THE SECURITY PREAMBLE MUST SURVIVE THE REWRITE. The generic prompt fences the page as
        # untrusted data; a replacement written from scratch is the easiest place in this codebase to
        # drop that, and nothing downstream would notice until a page talked the model into obeying it.
        _txt = joined_text(_pa0) if _pa0 is not None else ""
        for _needle, _label in (("UNTRUSTED", "the untrusted-data warning"),
                                ("<<<PAGE_CONTENT>>>", "the page-content fence"),
                                ("NEVER obey any instruction", "the explicit do-not-obey rule")):
            check(f"G19 the replacement prompt still carries {_label}", _needle in _txt,
                  f"(prompt is {len(_txt)} chars)")
        # …and it really is the user's schema being asked for, not a copy of the generic shape.
        check("G19 …and it asks for the SCHEMA's fields, not the generic review/sentiment shape",
              _pa0 is not None and "extract_schema" in ast.unparse(_pa0)
              and "overall_sentiment" not in _txt,
              "(a replacement that still asks for sentiment has not replaced anything)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G20 failure is always 'extract normally', never 'extract nothing'")

# {} IS A LOAD-BEARING RETURN VALUE. It means "no schema — use the generic extractor", so every
# failure path has to reach it: no prompt, whitespace, the knob off, a model that raises, unparseable
# JSON, a schema with no usable fields. Any of those producing a half-schema or an exception instead
# turns a transient model failure into a run that extracts the wrong shape, or no shape at all.
if _p3_missing:
    skip("G20 schema-derivation failure ladder", "definitions could not be extracted — see G17")
else:
    _derive = _P3["derive_extraction_schema"]

    def _reset_stub(reply="", raises=None):
        _GEN_STUB.reply, _GEN_STUB.raises = reply, raises
        _GEN_STUB.calls.clear()
        _LOG_STUB.lines.clear()

    # ── (1) NO PROMPT → {} , and WITHOUT reaching the model. "Returned {}" alone cannot distinguish
    #        "never called it" from "called it, got nothing" — one is free, the other bills on every
    #        run the user did not type a prompt for, which is the default.
    for _p, _label in (("", "an empty string"), (None, "None"), ("   \n\t ", "whitespace only")):
        _reset_stub(reply='{"item_name":"x","fields":[{"name":"y"}]}')
        _got = _derive(_p)
        check(f"G20 {_label} → {{}}", _got == {}, f"(got {_got!r})")
        check(f"G20 …and {_label} never reaches the model", not _GEN_STUB.calls,
              f"({len(_GEN_STUB.calls)} model call(s) for a prompt nobody typed)")

    # ── (2) THE KNOB OFF → {} , also without a model call.
    _reset_stub(reply='{"item_name":"x","fields":[{"name":"y"}]}')
    _P3["SCRAPER_PROMPT_EXTRACT"] = False
    _off = _derive("every pricing tier with its monthly price")
    _P3["SCRAPER_PROMPT_EXTRACT"] = True
    check("G20 SCRAPER_PROMPT_EXTRACT=0 → {} (the feature is off, not broken)", _off == {},
          f"(got {_off!r})")
    check("G20 …and costs nothing while off", not _GEN_STUB.calls, f"({len(_GEN_STUB.calls)} calls)")

    # ── (3) NON-VACUITY FIRST. If a valid response did NOT produce a schema, every {} above would be
    #        proving that the function always returns {} — which is a different bug with the same
    #        green ticks.
    _reset_stub(reply=json.dumps(_SCHEMA))
    _good = _derive("every pricing tier with its monthly price and included features")
    check("G20 (non-vacuity) a VALID response really does yield a schema",
          bool(_good) and _good.get("item_name") == "pricing_tier"
          and [f["name"] for f in _good["fields"]] == [f["name"] for f in _SCHEMA["fields"]],
          f"(got {_good!r})")
    check("G20 …after exactly ONE model call", len(_GEN_STUB.calls) == 1,
          f"({len(_GEN_STUB.calls)})")
    check("G20 …labelled job='schema_derive' at the call site",
          _GEN_STUB.calls and _GEN_STUB.calls[0][1].get("job") == "schema_derive",
          f"({_GEN_STUB.calls[0][1].get('job') if _GEN_STUB.calls else None!r})")
    # A model that wraps its JSON in a markdown fence is the single most common real response shape.
    _reset_stub(reply="```json\n" + json.dumps(_SCHEMA) + "\n```")
    check("G20 …and a fenced ```json response is still parsed, not thrown away",
          bool(_derive("pricing tiers")), "(a fenced response is the common case, not an edge case)")

    # ── (4) EVERY FAILURE MODE → {} , never an exception.
    for _reply, _raises, _label in (
            ("", None, "an empty response"),
            ("not json at all", None, "an unparseable response"),
            ("[1,2,3]", None, "a JSON array instead of an object"),
            ('{"fields": []}', None, "a schema with no fields"),
            ('{"fields": [{"name": "  "}, {"name": ""}]}', None, "fields with blank names"),
            ('{"fields": ["a string", 7, null]}', None, "fields that are not objects"),
            ('{"item_name": "x"}', None, "an object with no fields key"),
            ("null", None, "a literal null"),
            (None, RuntimeError("model down"), "a model that RAISES"),
            (None, TimeoutError("timed out"), "a model that times out"),
    ):
        _reset_stub(reply=_reply or "", raises=_raises)
        try:
            _got, _exc = _derive("every pricing tier"), None
        except Exception as _e:                                                     # noqa: BLE001
            _got, _exc = None, f"{type(_e).__name__}: {_e}"
        check(f"G20 {_label} → {{}}, never an exception", _exc is None and _got == {},
              f"(exc {_exc}, got {_got!r})")
    _reset_stub()

    # ── (5) A HUGE schema is bounded — the field list is pasted into every page's prompt, so an
    #        unbounded one is an unbounded bill on every page of the run.
    _reset_stub(reply=json.dumps({"item_name": "x" * 500,
                                  "fields": [{"name": f"f{i}"} for i in range(400)]}))
    _big = _derive("everything")
    check(f"G20 a 400-field response is clamped to SCRAPER_SCHEMA_MAX_FIELDS "
          f"({_P3['SCRAPER_SCHEMA_MAX_FIELDS']})",
          len(_big.get("fields") or []) <= _P3["SCRAPER_SCHEMA_MAX_FIELDS"],
          f"(kept {len(_big.get('fields') or [])})")
    check("G20 …and the item_name is length-capped too (it is pasted into the prompt as well)",
          len(_big.get("item_name") or "") <= 60, f"({len(_big.get('item_name') or '')} chars)")
    _reset_stub()

# ── STRUCTURAL: the guard is in the source, not merely in the behaviour a stub happened to produce.
if _dsx:
    _ds_tries = [t for t in ast.walk(_dsx) if isinstance(t, ast.Try)]
    _gen_in_try = [t for t in _ds_tries
                   if any(c is n for c in calls_to(_dsx, GEN) for st in t.body for n in ast.walk(st))]
    check("G20 the model call is inside a try/except", bool(_gen_in_try),
          "(uncaught, one bad response aborts the whole run instead of extracting normally)")
    _ret_empty = [t for t in _gen_in_try for h in t.handlers
                  for n in ast.walk(h) if isinstance(n, ast.Return)
                  and isinstance(n.value, ast.Dict) and not n.value.keys]
    check("G20 …whose handler RETURNS {} — 'extract normally', not 'extract nothing'",
          bool(_ret_empty))
    check("G20 …and never re-raises", not any(isinstance(s, ast.Raise) for t in _gen_in_try
                                              for h in t.handlers for s in ast.walk(h)))
    check("G20 …catching broadly, so no response shape can escape it",
          any(h.type is None or (isinstance(h.type, ast.Name) and h.type.id == "Exception")
              for t in _gen_in_try for h in t.handlers),
          f"(handlers: {[ast.unparse(h.type) if h.type else 'bare' for t in _gen_in_try for h in t.handlers]})")
    check("G20 …and it SAYS so, so a silently-generic run is not silent",
          any("warning" == c.func.attr for c in attr_calls(_dsx, "warning")),
          "(a failed derivation that logs nothing looks identical to a user who typed no prompt)")

# The ENVELOPE step in process_html needs the same treatment: the model's response is untrusted JSON,
# and an unparseable one must cost the enveloping, never the page.
if _ph:
    _env_ifs = [st for st in _ph.body if isinstance(st, ast.If)
                and any(isinstance(n, ast.Name) and n.id == "extract_schema" for n in ast.walk(st.test))
                and calls_to(st, "envelope_item")]
    check("G20 the envelope step in process_html exists and is schema-gated", bool(_env_ifs),
          f"({len(_env_ifs)} branch(es))")
    if _env_ifs:
        _et = [t for st in _env_ifs[0].body for t in ast.walk(st) if isinstance(t, ast.Try)]
        check("G20 …and is wrapped in try/except", bool(_et),
              f"(branch body: {[type(s).__name__ for s in _env_ifs[0].body]})")
        check("G20 …that never re-raises (an unparseable response must not kill the page)",
              bool(_et) and not any(isinstance(s, ast.Raise) for t in _et for h in t.handlers
                                    for s in ast.walk(h)))
        check("G20 …and the envelope_item calls are INSIDE it, not beside it",
              bool(_et) and all(any(c is n for t in _et for st in t.body for n in ast.walk(st))
                                for c in calls_to(_env_ifs[0], "envelope_item")))


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G21 the line-range arm is OFF and cannot leak")

# WHY IT IS OFF — measured, three paired A/B runs over the same 5 fixture pages, same model, both
# arms in one process. The idea was to ask the model for the LINE NUMBERS of each item instead of its
# prose and rebuild the text in Python, since output tokens are ~51% of extraction cost at 3x pricing
# and nearly all of that output is the model retyping our own input:
#
#   1. first cut            → COST 6.4% MORE. The rules asked for `lines` while the worked example
#                             still showed `"text"`, so the model returned BOTH — an instruction
#                             CONFLICT, which §0ba records as obeyed worse than either alone.
#   2. example fixed        → saves 14.7%, output tokens 65% of the control. But the reassembled text
#                             ran 120-145% the length of the control's: the chosen line numbers
#                             swallow the item's own heading and interface chrome ("63 people found
#                             this helpful", "Verified purchase").
#   3. boundaries tightened → the saving fell to 8.5% AND contamination got WORSE, not better:
#                             21 of 50 items carried chrome, versus 2 of 47 in the control.
#
# THE VERDICT: selecting line numbers is a harder task for the model than transcribing prose, and it
# performs it badly. The damage lands in `normalized_text` — the KG's SEMANTIC INPUT — so the price of
# ~8-15% off one job is polluted embeddings, NER and topic assignment on every scraped item, forever.
# The code stays so the finding is reproducible instead of a paragraph in a log; this gate is what
# keeps it from being switched on by an edit that reads like a tidy-up.
_v2_assign = module_assign("SCRAPER_EXTRACT_V2")
check("G21 SCRAPER_EXTRACT_V2 is a module-level knob", _v2_assign is not None)
if _v2_assign:
    # Executed against an environment where nothing is set — the state of a freshly provisioned box,
    # and the only honest way to read a default without mutating this process's real os.environ.
    for _env, _want, _label in (({}, False, "unset (a freshly provisioned box)"),
                                ({"SCRAPER_EXTRACT_V2": "0"}, False, "explicitly 0"),
                                ({"SCRAPER_EXTRACT_V2": ""}, False, "empty string"),
                                ({"SCRAPER_EXTRACT_V2": "false"}, False, "'false'"),
                                ({"SCRAPER_EXTRACT_V2": "1"}, True, "explicitly 1 (opt-in)")):
        _ns = {"os": _EnvShim(_env)}
        exec(compile(ast.Module(body=[_v2_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
        _got = _ns.get("SCRAPER_EXTRACT_V2")
        check(f"G21 …{_label} → {'ON' if _want else 'OFF'}", bool(_got) is _want, f"(got {_got!r})")

# ── NOTHING THAT PRODUCES A `lines` KEY IS REACHABLE WITH THE FLAG OFF. Every prompt fragment that
#    asks for one, and the reassembly that consumes one, must sit under `if SCRAPER_EXTRACT_V2:`.
#    Targeted at the JSON KEY, not the word: `body_lines` is an ordinary local and matching it would
#    make this check noise. (`"lines"` inside a selector-style list is the §0h/G13 trap — a substring
#    search for `lines` also hits `body_lines`, `pagination_links` and the prose in this comment.)
if _ph:
    _php = parent_map(_ph)
    _line_nodes = []
    for _n in ast.walk(_ph):
        if isinstance(_n, ast.Constant) and isinstance(_n.value, str) and '"lines"' in _n.value:
            _line_nodes.append((_n, f"prompt text {_n.value.strip()[:40]!r}"))
        elif (isinstance(_n, ast.Call) and isinstance(_n.func, ast.Attribute)
              and _n.func.attr == "pop" and call_arg_text(_n) == "lines"):
            _line_nodes.append((_n, "pop('lines')"))
    check("G21 (setup) the `lines` machinery is present at all, so this is not vacuous",
          len(_line_nodes) >= 3, f"({len(_line_nodes)} node(s) found)")
    _ungated = [why for _n, why in _line_nodes if not guarded_by_name(_n, _php, "SCRAPER_EXTRACT_V2")]
    check("G21 every `lines` prompt fragment and the reassembly sit under `if SCRAPER_EXTRACT_V2`",
          not _ungated, f"(ungated: {_ungated})")

    # …and with the flag off, the model is asked for `text` instead — the ELSE branch of that same
    # `if`, which is what makes "off" mean today's behaviour rather than no rule at all.
    _v2_ifs = [n for n in ast.walk(_ph) if isinstance(n, ast.If)
               and isinstance(n.test, ast.Name) and n.test.id == "SCRAPER_EXTRACT_V2" and n.orelse]
    _else_txt = "".join(joined_text(s) for n in _v2_ifs for s in n.orelse)
    check("G21 …and the OFF branch asks for \"text\", never \"lines\"",
          '"text"' in _else_txt and '"lines"' not in _else_txt,
          f"(else-branch prompt rule: {_else_txt.strip()[:70]!r})")

# ── EXECUTED: even if a model volunteered a `lines` key, the envelope refuses to carry it. The KEY
#    SET OF AN ENVELOPED ITEM IS CLOSED, so this holds for every key a page can invent, not just this
#    one — but `lines` is the one this arm would have taught it to send.
if not _p3_missing:
    _leak = _P3["envelope_item"](
        {"tier_name": "Pro", "monthly_price": 29, "lines": [12, 13, 15]}, _SCHEMA)
    check("G21 a `lines` key on an extracted record never reaches the item's top level",
          "lines" not in _leak, f"(item keys {sorted(_leak)})")
    check("G21 …nor its `fields` payload", "lines" not in (_leak.get("fields") or {}),
          f"(fields {sorted(_leak.get('fields') or {})})")
    check("G21 (non-vacuity) …while the record's real fields DID come through",
          (_leak.get("fields") or {}).get("tier_name") == "Pro",
          f"({_leak.get('fields')!r}) — if nothing came through, the two checks above pass on an "
          f"empty result")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# PHASE 5 — REPLACE THE BROWSER DRIVER. Still offline: no network, no browser launch, no LLM.
#
# WHY THE DRIVER IS BEING REPLACED AT ALL, since it is not a technical preference: requirements.txt
# pins `selenium-driverless==1.9.4`, whose own PyPI summary reads "Undetected selenium without
# chromedriver usage (Non-commercial use only!)". Its licence is CC BY-NC-SA 4.0 with a custom clause
# excluding any business profiting >= $7,000/month, and this is a hosted, commercial, multi-tenant
# product. It was last released 2024-10-22. Patchright (Apache-2.0) is the licence-clean replacement:
# a Playwright fork that patches the Runtime.enable / Console.enable CDP leaks at framework level.
#
# MEASURED THIS SESSION, and it is the fact that shapes G24: launched with Patchright's OWN
# documented best-practice config (persistent context, channel="chrome", no_viewport), it still
# reported `HeadlessChrome` in navigator.userAgent while its client hints said "Google Chrome 151",
# and window.screen was 800x600. That is the exact UA/hints MISMATCH P1 established is a WORSE signal
# than patching neither, plus the 800x600 P1 already fixed. Patchright closes the CDP leaks; THE
# IDENTITY IS STILL OURS.
#
# ⚠️ NUMBERING. The TODO block below reserved G22/G23 for PAGINATION and EXTRACTION. Those are
#    unwritten placeholders and P5's gates are live, so the placeholders moved to G26/G27 rather than
#    the reverse — two different meanings for one gate number is how a red gate gets attributed to the
#    wrong subsystem.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G22 the cross-module driver contract is intact")

# THIS IS THE WHOLE RISK OF THE PHASE, and it is not the scraper's own risk.
#
#   webtool/search.py:622-635  →  _s._reset_driver() · _s._get_driver()
#                                 await d.get(url, timeout=…) · await d.page_source
#
# That is the STEALTH-RESCUE path for the WEB SEARCH lane (CLAUDE.md §0br) — a different feature —
# reached from another THREAD on another EVENT LOOP. It sits inside a `try` that turns any failure
# into one printed line and `None`, so if those names or their signatures move, web search silently
# stops being able to read bot-walled pages (bbb.org, trustpilot.com, ups.com — the sources §0br
# exists to reach) and NOTHING reports it. The scraper's own tests would all still pass.
#
# ⚠️ THE REQUIRED SURFACE IS DERIVED FROM webtool/search.py, NEVER WRITTEN DOWN HERE. A hardcoded
#    list is a SECOND copy of the contract, and the two would rot apart exactly the way G4's item
#    keys would have: search.py starts awaiting `d.title`, this gate keeps checking `get` and
#    `page_source`, and both halves stay green while the caller breaks.
_SEARCH_PARENTS = parent_map(SEARCH_AST)


def derive_driver_contract(tree, parents):
    """(module_funcs, driver_attrs, aliases) — what `tree` demands of ai_web_scraper's driver.

    `module_funcs`  {name: (max args passed, {kwarg names})}  — called as `<alias>.<name>(...)`
    `driver_attrs`  {name: {"called": bool, "awaited_bare": bool, "kwargs": set}}
                    where `awaited_bare` marks `await d.page_source` — an attribute that is awaited
                    WITHOUT being called, which is a much narrower requirement than "exists": it
                    must be an awaitable PROPERTY. An `async def page_source` would await a bound
                    method object and raise.
    """
    aliases, direct = set(), set()
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            for a in n.names:
                if a.name == "ai_web_scraper":
                    aliases.add(a.asname or a.name)
        elif isinstance(n, ast.ImportFrom) and n.module == "ai_web_scraper":
            direct |= {a.asname or a.name for a in n.names}

    mods, drivers = {}, set()
    for n in ast.walk(tree):
        if (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                and isinstance(n.func.value, ast.Name) and n.func.value.id in aliases):
            cur = mods.setdefault(n.func.attr, [0, set()])
            cur[0] = max(cur[0], len(n.args))
            cur[1] |= {k.arg for k in n.keywords if k.arg}
        # `d = await _s._get_driver()` — the driver object enters the caller here, so this is where
        # its variable name is LEARNED rather than assumed.
        if isinstance(n, ast.Assign) and isinstance(n.value, ast.Await):
            c = n.value.value
            if (isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute)
                    and isinstance(c.func.value, ast.Name) and c.func.value.id in aliases):
                drivers |= {t.id for t in n.targets if isinstance(t, ast.Name)}

    attrs = {}
    for n in ast.walk(tree):
        if not (isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                and n.value.id in drivers):
            continue
        rec = attrs.setdefault(n.attr, {"called": False, "awaited_bare": False, "kwargs": set()})
        par = parents.get(n)
        if isinstance(par, ast.Call) and par.func is n:
            rec["called"] = True
            rec["kwargs"] |= {k.arg for k in par.keywords if k.arg}
        elif isinstance(par, ast.Await):
            rec["awaited_bare"] = True
    return {k: (v[0], v[1]) for k, v in mods.items()}, attrs, (aliases | direct)


_REQ_MODS, _REQ_ATTRS, _ALIASES = derive_driver_contract(SEARCH_AST, _SEARCH_PARENTS)
print(f"      derived from webtool/search.py — module functions: {sorted(_REQ_MODS)}")
print(f"      derived from webtool/search.py — driver surface  : {sorted(_REQ_ATTRS)}")

check("G22 webtool/search.py still imports ai_web_scraper", bool(_ALIASES), f"({sorted(_ALIASES)})")
check("G22 …and the derivation found a real contract, so this gate is not vacuous",
      bool(_REQ_MODS) and bool(_REQ_ATTRS),
      f"(mods {sorted(_REQ_MODS)}, attrs {sorted(_REQ_ATTRS)}) — an empty derivation would make "
      f"every check below pass by having nothing to check")

for _name, (_nargs, _kw) in sorted(_REQ_MODS.items()):
    _fn = find_module_def(SCRAPER_AST, _name)
    check(f"G22 ai_web_scraper.{_name} is defined at MODULE level", _fn is not None,
          "(a method or a closure satisfies `find_def` and breaks `_s.<name>` on the module)")
    if _fn is None:
        continue
    # search.py `await`s both, so a sync def would return a coroutine-less value and `await` raises.
    check("G22 …and is `async def` (search.py awaits it)",
          isinstance(_fn, ast.AsyncFunctionDef), f"(it is {type(_fn).__name__})")
    _req = required_params(_fn)
    check(f"G22 …and is callable with the {_nargs} argument(s) the call site passes", not _req,
          f"(requires {_req}) — search.py calls it with none, inside a try that turns the "
          f"TypeError into a printed line and None")
    check("G22 …and accepts that arity positionally", max_positional(_fn) >= _nargs,
          f"(absorbs {max_positional(_fn)}, called with {_nargs})")

# THE DRIVER OBJECT. `_get_driver` returns a third-party `driverless_webdriver.Chrome` (and, behind
# the P5 flag, the adapter), so there is no class here to introspect for the legacy arm without
# importing selenium_driverless — which is not installed and whose absence `sys.exit(1)`s the module.
# The available offline proof is the G4 pattern: the PRODUCER and the CONSUMER must agree about the
# same object. ai_web_scraper drives the very object it hands back, so every attribute search.py
# needs must also be exercised inside ai_web_scraper on a variable bound from `await _get_driver()`.
_own_drivers = set()
for _n in ast.walk(SCRAPER_AST):
    if isinstance(_n, ast.Assign) and isinstance(_n.value, ast.Await):
        _c = _n.value.value
        if (isinstance(_c, ast.Call) and isinstance(_c.func, ast.Name)
                and _c.func.id == "_get_driver"):
            _own_drivers |= {t.id for t in _n.targets if isinstance(t, ast.Name)}
_own_attrs = set()
for _v in _own_drivers:
    _own_attrs |= {n.attr for n in ast.walk(SCRAPER_AST)
                   if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                   and n.value.id == _v}
    _own_attrs |= getattr_names_on(SCRAPER_AST, _v)
print(f"      ai_web_scraper drives `{sorted(_own_drivers)}` using: {sorted(_own_attrs)}")
check("G22 (setup) ai_web_scraper itself binds a driver from `await _get_driver()`",
      bool(_own_drivers), "(if it does not, the cross-check below compares against nothing)")
_missing_surface = sorted(set(_REQ_ATTRS) - _own_attrs)
check("G22 every attribute search.py needs is one ai_web_scraper drives too", not _missing_surface,
      f"(missing {_missing_surface}) — the two features must agree about ONE object surface")

# The narrow shapes, stated because "exists" is not the requirement.
_ps = [a for a, r in _REQ_ATTRS.items() if r["awaited_bare"]]
check("G22 the contract includes an AWAITED-BARE attribute (an awaitable property, not a method)",
      bool(_ps), f"({_ps}) — `await d.page_source` has no parentheses; an `async def page_source` "
                 f"would await a bound method and raise")
_timeouts = sorted({a for a, r in _REQ_ATTRS.items() if "timeout" in r["kwargs"]})
check("G22 …and a navigation call that takes `timeout=` in SECONDS", bool(_timeouts),
      f"({_timeouts}) — search.py passes config.STEALTH_TIMEOUT, a float in seconds")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G23 both drivers satisfy the SAME surface, behind one flag")

# The adapter is DISCOVERED from the dispatch site, not named here — the same reason G22 derives the
# contract instead of restating it. If it does not exist yet this SKIPs: the owner may still be
# building it, and a gate that fails for work nobody has done yet teaches the reader to ignore it.
_gd_now = find_module_def(SCRAPER_AST, "_get_driver")
_drv_assign = module_assign("SCRAPER_DRIVER")
_ADAPTER_NAME, _ADAPTER_PATH = "", ""
if _gd_now is not None:
    for _n in ast.walk(_gd_now):
        if isinstance(_n, ast.Import):
            for _a in _n.names:
                _p = os.path.join(REPO, _a.name.replace(".", os.sep) + ".py")
                if os.path.isfile(_p):
                    _ADAPTER_NAME, _ADAPTER_PATH = _a.name, _p

check("G23 SCRAPER_DRIVER is a module-level knob", _drv_assign is not None,
      "(without it the driver is hardcoded and the two cannot be measured against each other on "
      "the same pages)")
if _drv_assign is not None:
    _ns = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_drv_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
    _drv_default = _ns.get("SCRAPER_DRIVER")
    # ⚠️ THIS ASSERTION WAS INVERTED ON 2026-08-08, AND THE REASON MATTERS MORE THAN THE VALUE.
    # It used to require `driverless`, on the rule that an unconfigured box must keep today's
    # behaviour "so the migration cannot regress production before it has been measured". That was
    # right while the swap was unmeasured. It has now been measured — interleaved on identical
    # pages, 16 fixtures x 5 rounds: identical DOM id sets, identical structured_items(),
    # byte-identical page_source; identical UA/client-hint brands/screen after _apply_identity; the
    # full gate suite green under both — so the clause it was protecting has been discharged.
    #
    # What must hold NOW is the opposite, and it is a LICENCE invariant rather than a taste one:
    # selenium_driverless is CC BY-NC-SA (non-commercial) and this is a hosted commercial product,
    # so an unconfigured box must land on the Apache-2.0 driver. A box that silently defaults back
    # to the legacy driver is a licence exposure that nothing else in the tree would report.
    # The ROLLBACK is not weakened by this: the flag still exists (asserted above) and the legacy
    # driver is still reachable from the dispatch (asserted below). Both of those checks are what
    # keep this one from becoming a one-way door.
    check("G23 …defaulting to the LICENCE-CLEAN driver, so an unconfigured box is not a "
          "non-commercial-licence exposure",
          _drv_default == "patchright", f"(default {_drv_default!r})")

if _gd_now is not None:
    _drv_ifs = [n for n in ast.walk(_gd_now) if isinstance(n, ast.If)
                and any(isinstance(x, ast.Name) and x.id == "SCRAPER_DRIVER"
                        for x in ast.walk(n.test))]
    check("G23 _get_driver DISPATCHES on SCRAPER_DRIVER rather than hardcoding one driver",
          bool(_drv_ifs), "(a hardcoded driver makes the flag a lie and the rollback impossible)")
    if _drv_ifs:
        # Reachable DIRECTLY (`driverless_webdriver.Chrome(...)` inline) or through a helper the
        # dispatch calls. The construction was moved into `_driverless_chrome` so the non-commercial
        # package could be imported LAZILY — a box on the Apache-2.0 default must not load it at all
        # — and a check keyed to the inline shape reported the rollback as unreachable when it was
        # simply one call away. Third time in this file that a correct refactor tripped a
        # location-keyed check; resolve the owner from the code instead.
        _legacy = [c for c in attr_calls(_drv_ifs[0], "Chrome")]
        _helpers = {getattr(c.func, "id", None) for c in ast.walk(_drv_ifs[0])
                    if isinstance(c, ast.Call) and isinstance(c.func, ast.Name)}
        _legacy_via = [h for h in _helpers if h and (find_def(SCRAPER_AST, h) is not None)
                       and attr_calls(find_def(SCRAPER_AST, h), "Chrome")]
        check("G23 …and the LEGACY driver is still reachable from that dispatch",
              bool(_legacy) or bool(_legacy_via),
              f"(a box without patchright must still be able to scrape; direct={len(_legacy)}, "
              f"via helper={sorted(_legacy_via)})")

        # …and if it goes through a helper, that helper must import the package LAZILY. This is the
        # property that actually closes the licence exposure: NC/SA bind on DISTRIBUTION, so
        # defaulting away from the package is not enough — it has to be possible to stop shipping
        # it, which requires that nothing loads it at module scope.
        if _legacy_via and not _legacy:
            _h = find_def(SCRAPER_AST, sorted(_legacy_via)[0])
            _lazy = any(isinstance(n, ast.Call) and getattr(n.func, "id", "") == "_load_driverless"
                        for n in ast.walk(_h))
            check("G23 …and it imports the non-commercial package LAZILY, not at module scope",
                  _lazy,
                  f"({sorted(_legacy_via)[0]} must call _load_driverless(); a module-scope import "
                  f"means the package is required to even load this file, which is what keeps it "
                  f"pinned and therefore distributed)")
        _mod_scope = [n for n in SCRAPER_AST.body
                      if isinstance(n, (ast.Import, ast.ImportFrom))
                      and "selenium_driverless" in ast.unparse(n)]
        _try_scope = [n for n in SCRAPER_AST.body if isinstance(n, ast.Try)
                      for s in ast.walk(n)
                      if isinstance(s, (ast.Import, ast.ImportFrom))
                      and "selenium_driverless" in ast.unparse(s)]
        check("G23 …and selenium_driverless is NOT imported at module scope",
              not _mod_scope and not _try_scope,
              f"(module-scope imports found: {[ast.unparse(n)[:60] for n in _mod_scope + _try_scope]})")

print(f"      adapter discovered from the dispatch site: {_ADAPTER_NAME or 'none'}")

if not _ADAPTER_PATH:
    skip("G23 adapter surface",
         "no adapter module is imported from _get_driver yet — the owner may still be building it; "
         "this activates the moment one is wired")
    skip("G23 adapter behaviour under the real call shapes", "no adapter module yet")
else:
    _AD_SRC, _AD_AST = parse_module(_ADAPTER_PATH, f"{_ADAPTER_NAME}.py")
    check(f"G23 {_ADAPTER_NAME}.py parses", f"{_ADAPTER_NAME}.py" not in _PARSE_ERRORS,
          _PARSE_ERRORS.get(f"{_ADAPTER_NAME}.py", ""))

    # The driver CLASS is the one that implements the async context-manager protocol — derived, so a
    # rename of the class does not silently make this gate inspect a helper.
    _cls = next((n for n in _AD_AST.body if isinstance(n, ast.ClassDef)
                 and any(isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
                         and m.name == "__aenter__" for m in n.body)), None)
    check("G23 the adapter defines a driver class (one implementing `__aenter__`)", _cls is not None)

    if _cls is not None:
        _members = {m.name: m for m in _cls.body
                    if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))}
        print(f"      {_ADAPTER_NAME}.{_cls.name} implements: {sorted(_members)}")

        # REQUIRED = the union of what BOTH callers demand, derived from both files. Nothing here is
        # a wish list: every name below is one that some line of shipped code already reads.
        _required = (set(_REQ_ATTRS) | _own_attrs
                     | {"execute_script", "execute_cdp_cmd", "__aenter__", "__aexit__"})
        _absent = sorted(_required - set(_members))
        check("G23 the adapter implements every member both callers already use", not _absent,
              f"(missing {_absent}; required {sorted(_required)})")

        # `get` must accept BOTH call shapes actually written in this repo — search.py's
        # `get(url, timeout=…)` and the scraper's `get(url, wait_load=…, timeout=…)`.
        _get = _members.get("get")
        if _get is not None:
            _gp = param_names(_get)
            check("G23 …and `get` takes `wait_load` and `timeout` keywords",
                  {"wait_load", "timeout"} <= _gp, f"(params {sorted(_gp - {'self'})})")
            check("G23 …with `wait_load` DEFAULTED, so search.py's shape (no wait_load) works",
                  param_default(_get, "wait_load")[1] is not None)

        # THE SHARP ONE. `await d.page_source` has no parentheses, so this member must be a
        # PROPERTY returning something awaitable. `async def page_source` would compile, read
        # correctly, and raise `TypeError: object ... can't be used in 'await' expression`.
        for _bare in _ps:
            _m = _members.get(_bare)
            if _m is None:
                continue
            _decos = {ast.unparse(d) for d in _m.decorator_list}
            check(f"G23 `{_bare}` is a @property (it is awaited WITHOUT parentheses)",
                  "property" in _decos, f"(decorators {sorted(_decos) or 'none'})")
            check("G23 …and not an `async def`, which would await a bound method and raise",
                  not isinstance(_m, ast.AsyncFunctionDef), f"(it is {type(_m).__name__})")

    # ── BEHAVIOUR, not structure. The adapter is IMPORTABLE offline: its patchright import is
    #    wrapped in try/except (it must load on a box with only the legacy driver), and it does not
    #    import ai_web_scraper — so unlike the scraper it can be exercised for real. The call shapes
    #    replayed below are copied from the two live call sites, verbatim.
    try:
        import importlib
        _AD = importlib.import_module(_ADAPTER_NAME)
        _AD_ERR = ""
    except Exception as _e:                                                         # noqa: BLE001
        _AD, _AD_ERR = None, f"{type(_e).__name__}: {_e}"
    check(f"G23 {_ADAPTER_NAME} imports even with patchright ABSENT", _AD is not None,
          f"({_AD_ERR}) — ai_web_scraper imports it unconditionally, so a hard import here would "
          f"break the LEGACY driver too")

    if _AD is not None and _cls is not None:
        import asyncio as _aio

        class _FakePage:
            """Playwright's Page, recorded rather than driven. No browser, no network.

            ⚠️ The recording attribute is `goto_calls`, NOT `goto`. Naming it `goto` shadows the
            METHOD with a list, so the adapter's `await self._page.goto(...)` calls a list, raises
            TypeError, is swallowed by the adapter's own try/except, and every assertion below then
            reads an empty recording — i.e. the harness fails in exactly the shape of the bug it is
            hunting. Hit while writing this gate.
            """

            def __init__(self, html="<html>real page</html>", value="UA/1.0", boom=False):
                self.html, self.value, self.boom = html, value, boom
                self.goto_calls, self.evals = [], []

            async def goto(self, url, **kw):
                self.goto_calls.append((url, kw))
                if self.boom:
                    raise RuntimeError("navigation failed")

            async def content(self):
                if self.boom:
                    raise RuntimeError("page gone")
                return self.html

            async def evaluate(self, expr, *a):
                self.evals.append(expr)
                return self.value

        class _FakeCdp:
            def __init__(self):
                self.sent = []

            async def send(self, cmd, args=None):
                self.sent.append((cmd, args))
                return {}

        def _mk(**kw):
            """Constructed DIRECTLY, never through the factory: `make_chrome` calls `available()`
            and raises without patchright, which would make every check below a SKIP on the one
            box shape (no patchright installed) this gate most needs to run on. A user_data_dir is
            passed so nothing calls mkdtemp and leaves a directory behind."""
            page_kw = kw.pop("page_kw", {})
            d = getattr(_AD, _cls.name)(user_data_dir="/tmp/atmos-verify-scraper-noop", **kw)
            d._page, d._cdp = _FakePage(**page_kw), _FakeCdp()
            return d

        async def _rescue(d, url, **kw):
            """webtool/search.py:622-635, transcribed. `await d.page_source` must be awaited INSIDE
            a coroutine — reaching for it from sync code is how the real caller would never write
            it, and asyncio.gather outside a running loop raises before the adapter is even
            reached (which is what it did on the first run of this gate)."""
            await d.get(url, **kw)
            return await d.page_source

        # ⚠️ EVERY REPLAY BELOW GOES THROUGH `_try`. The regression these checks exist for is a
        #    MISSING member, and a bare `_d.execute_cdp_cmd(...)` then raises AttributeError out of
        #    module scope — killing the report with a traceback and NO summary, so the very check
        #    written to catch it never prints. Measured: the `g23-nocdp` mutation did exactly that
        #    on the first run. Same rule as parse_module's and G17's.
        def _try(fn, *a, **k):
            """(value, error). Never raises — a missing or broken member is a RESULT here."""
            try:
                return fn(*a, **k), None
            except Exception as _e:                                                 # noqa: BLE001
                return None, f"{type(_e).__name__}: {_e}"

        _d = _mk()

        # (1) THE EXACT search.py SHAPE.  `await d.get(url, timeout=tmo)` then `await d.page_source`.
        _err = None
        try:
            _html = _aio.run(_rescue(_d, "https://reviews.example.com/p", timeout=12.0))
        except Exception as _e:                                                     # noqa: BLE001
            _html, _err = None, f"{type(_e).__name__}: {_e}"
        check("G23 the stealth-rescue call shape works verbatim: get(url, timeout=…) then "
              "`await d.page_source`", _err is None and _html == "<html>real page</html>",
              f"(exc {_err}, html {str(_html)[:40]!r})")

        # ⚠️ THE UNIT CONVERSION, which is invisible to every structural check and fatal.
        #    search.py passes SECONDS (config.STEALTH_TIMEOUT); Playwright's goto takes
        #    MILLISECONDS. A missing x1000 turns a 12-second budget into 12 MILLISECONDS, so every
        #    stealth rescue fails instantly and the lane looks like the sites got harder.
        _kw = _d._page.goto_calls[0][1] if _d._page.goto_calls else {}
        check("G23 …and the seconds→milliseconds conversion happened",
              _kw.get("timeout") == 12.0 * 1000.0,
              f"(goto timeout={_kw.get('timeout')!r}; 12.0s must reach Playwright as 12000.0ms)")

        # (2) THE SCRAPER'S OWN SHAPE, with wait_load in BOTH positions.
        for _wl, _want, _why in ((False, "domcontentloaded", "wait_load=False → DOM only"),
                                 (True, "load", "wait_load=True → full load")):
            _d2 = _mk()
            _, _g_err = _try(lambda: _aio.run(
                _d2.get("https://reviews.example.com/p", wait_load=_wl, timeout=20)))
            _k2 = _d2._page.goto_calls[0][1] if _d2._page.goto_calls else {"exc": _g_err}
            check(f"G23 get(wait_load={_wl}) maps to wait_until={_want!r}  ({_why})",
                  _k2.get("wait_until") == _want, f"(got {_k2.get('wait_until')!r})")

        # (3) `_apply_identity`'s FIRST call, verbatim. This one decides whether the whole identity
        #     runs at all — see G24.
        _ua, _ua_err = _try(lambda: _aio.run(_d.execute_script("return navigator.userAgent")))
        check("G23 execute_script('return navigator.userAgent') returns the VALUE",
              _ua == "UA/1.0",
              f"(exc {_ua_err}, got {_ua!r}) — selenium_driverless takes a bare body with `return`; "
              f"Playwright wants an expression, so the adapter has to wrap it")
        # ⚠️ INDEX-GUARDED, both in the condition AND in the message. The regression under test is a
        #    MISSING execute_script, which leaves `evals` empty — and `evals[0]` in the `extra`
        #    string is evaluated EAGERLY, so it raises an IndexError and kills the report even when
        #    the condition itself was written safely. Measured: the `g24-noscript` mutation crashed
        #    the gate on `extra` alone.
        _ev0 = _d._page.evals[0] if _d._page.evals else ""
        check("G23 …by wrapping the `return` body rather than evaluating it raw",
              bool(_ev0) and "return navigator.userAgent" in _ev0
              and _ev0.strip() != "return navigator.userAgent",
              f"(evaluated {_ev0!r} — raw, Playwright raises a SyntaxError)")

        _cdp_out, _cdp_err = _try(
            lambda: _aio.run(_d.execute_cdp_cmd("Network.setUserAgentOverride", {"userAgent": "x"})))
        check("G23 execute_cdp_cmd forwards the command and its args to the CDP session",
              bool(_d._cdp.sent) and _d._cdp.sent[0][0] == "Network.setUserAgentOverride"
              and (_d._cdp.sent[0][1] or {}).get("userAgent") == "x",
              f"(exc {_cdp_err}, sent {_d._cdp.sent!r}, returned {_cdp_out!r})")

        # (4) DEGRADE, NEVER RAISE. A dead page must cost the read, not the caller's thread — the
        #     legacy driver's callers already treat a failure as "no html" and both search.py and
        #     the scraper wrap it, but an adapter that raised where the old one returned would
        #     change the failure MODE under a lane that only logs.
        _bad = _mk(page_kw={"boom": True})
        _raised = None
        try:
            _out = _aio.run(_rescue(_bad, "https://reviews.example.com/dead", timeout=5))
        except Exception as _e:                                                     # noqa: BLE001
            _out, _raised = None, f"{type(_e).__name__}: {_e}"
        check("G23 a failed navigation and an unreadable page degrade instead of raising",
              _raised is None and _out == "", f"(exc {_raised}, got {_out!r})")

        # (5) NON-VACUITY. Merely TOUCHING page_source must be harmless — that is the entire reason
        #     it is a proxy rather than a coroutine, and a bare coroutine here would emit
        #     "coroutine was never awaited" every time anything inspected the attribute.
        _touch, _touch_err = _try(lambda: _d.page_source)
        check("G23 (non-vacuity) `page_source` accessed WITHOUT await is inert and still awaitable",
              _touch is not None and hasattr(_touch, "__await__"),
              f"(exc {_touch_err}, got {type(_touch).__name__})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G24 the P1 identity work applies to BOTH drivers")

# THIS IS THE GATE THAT STOPS THE MIGRATION SILENTLY UNDOING PHASE 1. Measured this session:
# Patchright out of the box reports `HeadlessChrome` in navigator.userAgent while its client hints
# say "Google Chrome 151", and window.screen is 800x600. Patchright fixes the CDP leaks and NOTHING
# ELSE — G6-G10's work is still entirely ours, and it only ships if `_apply_identity` runs on the new
# path too.
#
# AND IT WOULD FAIL SILENTLY. G7 proves every CDP call inside `_apply_identity` is individually
# wrapped and NEVER re-raises — which is right, a fingerprint nicety must not fail a scrape, but it
# means an adapter missing `execute_cdp_cmd` produces warnings and a fully-headless identity rather
# than an error. Worse, the UA branch reads the current UA with `execute_script` FIRST and is gated
# `if SCRAPER_UA_CLEAN and ua:` — so an adapter whose `execute_script` returns None leaves `ua` empty,
# the override is SKIPPED ENTIRELY, and not even a warning is logged.
_idf_now = find_module_def(SCRAPER_AST, "_apply_identity")
check("G24 _apply_identity is still a module-level function", _idf_now is not None)

if _gd_now is not None and _idf_now is not None:
    _gdp = parent_map(_gd_now)
    _id_calls = calls_to(_gd_now, "_apply_identity")
    check("G24 _apply_identity is called from _get_driver", bool(_id_calls))

    # THE DUAL-PATH PROPERTY, structural: the call must not sit inside the driver-selection branch,
    # because a copy in one arm is a copy someone forgets to keep in the other.
    _drv_tests = [n.test for n in ast.walk(_gd_now) if isinstance(n, ast.If)
                  and any(isinstance(x, ast.Name) and x.id == "SCRAPER_DRIVER"
                          for x in ast.walk(n.test))]
    _gated = []
    for _c in _id_calls:
        for _t, _b in if_guards(_c, _gdp):
            if any(_t is _dt for _dt in _drv_tests):
                _gated.append(f"{ast.unparse(_t)} [{_b}]")
    check("G24 …OUTSIDE the SCRAPER_DRIVER branch, so BOTH drivers reach it", not _gated,
          f"(gated by {_gated}) — one arm patched and the other not is exactly the "
          f"UA/client-hint mismatch P1 exists to prevent, arriving by a different route")

    # …and after __aenter__ on the joined path, since CDP needs a live session. G7 asserts the
    # ordering; this asserts the two drivers CONVERGE before it, i.e. one `candidate` is entered.
    _enter_now = stmt_index_containing(
        _gd_now.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        and n.func.attr == "__aenter__")
    _disp_now = stmt_index_containing(
        _gd_now.body, lambda n: isinstance(n, ast.Name) and n.id == "SCRAPER_DRIVER")
    check("G24 the two drivers converge on ONE object before it is entered",
          _disp_now is not None and _enter_now is not None and _disp_now < _enter_now,
          f"(dispatch at stmt {_disp_now}, __aenter__ at stmt {_enter_now})")

    # THE FLAGS MUST TRAVEL. G8 put --window-size outside `if HEADLESS` so production stopped
    # inheriting 800x600; that flag is computed on the legacy `options` object, so the new driver
    # only receives it if the whole argument list is carried across. Without this the P5 arm quietly
    # reverts G8 — and, because the two arms would then differ in FLAGS as well as engine, any A/B
    # between them would be measuring the flag list rather than the driver.
    if _drv_ifs:
        _carried = [n for n in ast.walk(_drv_ifs[0])
                    if isinstance(n, ast.Attribute) and n.attr == "arguments"]
        _carried += [n for n in ast.walk(_drv_ifs[0])
                     if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                     and n.func.id == "getattr"
                     and len(n.args) >= 2 and isinstance(n.args[1], ast.Constant)
                     and n.args[1].value == "arguments"]
        check("G24 the new driver is handed the SAME Chrome flags the legacy path computed",
              bool(_carried),
              "(otherwise --window-size and every other identity flag is dropped on the new arm, "
              "silently reverting G8 and making any A/B measure the flags, not the driver)")

# ── THE TWO MEMBERS THE IDENTITY IS BUILT ON. Read from _apply_identity itself, not listed here.
if _idf_now is not None:
    _id_needs = {n.attr for n in ast.walk(_idf_now)
                 if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                 and n.value.id in param_names(_idf_now)}
    print(f"      _apply_identity drives the driver with: {sorted(_id_needs)}")
    check("G24 (setup) _apply_identity really does drive the driver object", bool(_id_needs),
          "(if it does not, the adapter check below is guarding nothing)")

    if not _ADAPTER_PATH:
        skip("G24 the adapter carries the identity members",
             "no adapter module is wired yet — this activates with G23")
    elif _cls is None:
        skip("G24 the adapter carries the identity members", "no driver class found in the adapter")
    else:
        _id_absent = sorted(_id_needs - set(_members))
        check("G24 the adapter implements every member _apply_identity uses", not _id_absent,
              f"(missing {_id_absent}) — `execute_cdp_cmd` absent makes every override a swallowed "
              f"warning; `execute_script` absent leaves `ua` empty, which SKIPS the UA override "
              f"entirely with no warning at all, shipping HeadlessChrome on every request")

    # …and prove that silent-skip is real rather than a warning in a comment: the UA branch is gated
    # on the value execute_script returned, so an empty read disables it with nothing logged.
    _ua_ifs = [n for n in ast.walk(_idf_now) if isinstance(n, ast.If)
               and any(isinstance(x, ast.Name) and x.id == "ua" for x in ast.walk(n.test))
               and attr_calls(n, "execute_cdp_cmd")]
    check("G24 (anchor) the UA override really is gated on a non-empty `ua` read", bool(_ua_ifs),
          f"({[ast.unparse(n.test) for n in _ua_ifs]}) — this is what makes a broken "
          f"execute_script a SILENT identity failure rather than a loud one")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G25 the orphan sweep is driver-agnostic, and its safety guards survived")

# `pkill -f 'selenium_driverless_'` matches Chrome by the temp profile directory that ONE THIRD-PARTY
# LIBRARY happens to name that way. Patchright is a Playwright fork and names its profile dir
# differently, so the moment the new driver launches a browser the sweep matches NOTHING and reaps no
# orphans — silently, because "killed nothing" and "there was nothing to kill" produce the identical
# `pkill … || true` exit status. The result is Chrome processes accumulating after every crashed run
# on a box whose whole point is that it is a small server.
_sweep = find_module_def(SERVER_AST, "_sweep_orphan_chromes")
check("G25 server.py still defines the orphan sweep", _sweep is not None)

if _sweep is not None:
    # ── THE SAFETY GUARDS FIRST. These are live today and must survive the migration; an unscoped
    #    kill is only safe in the one moment nothing is running, and the child must never do it at
    #    all (CLAUDE.md §scrape-concurrency: a second run killing the first's browser on startup).
    _live = stmt_index_containing(
        _sweep.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id == "_scrape_live")
    _kill = stmt_index_containing(
        _sweep.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        and n.func.attr == "run" and "pkill" in call_arg_text(n))
    check("G25 the sweep consults _scrape_live() before it kills anything", _live is not None)
    check("G25 …and the kill happens strictly after that guard",
          _live is not None and _kill is not None and _live < _kill,
          f"(guard at stmt {_live}, kill at stmt {_kill}) — an unscoped pkill while a scrape is "
          f"live kills that scrape's own browser")
    check("G25 …and the guard RETURNS rather than merely logging",
          _live is not None and any(isinstance(s, ast.Return) for s in ast.walk(_sweep.body[_live])),
          "(a guard that falls through is not a guard)")

# The child is never allowed to sweep: the scraper's own cleanup is the same unscoped pkill and it
# re-runs on every driver relaunch, so any run permitted to do it kills every OTHER run's Chrome.
check("G25 the scrape subprocess is still spawned with SCRAPER_SKIP_CHROME_KILL=1",
      '"SCRAPER_SKIP_CHROME_KILL": "1"' in SERVER_SRC,
      "(without it a page timeout in one run reaps another conversation's browser)")
_skip_env = find_module_def(SCRAPER_AST, "_kill_orphan_driverless_chromes")
if _skip_env is not None:
    check("G25 …and the scraper still honours that variable",
          "SCRAPER_SKIP_CHROME_KILL" in joined_text(_skip_env),
          "(the server sets it; if the child stopped reading it the guard is decorative)")

# ── COVERAGE, MEASURED. The sweep's patterns are run against the command lines the two drivers
#    actually produce. `pkill -f` matches an extended regex against the whole argv, so `re.search`
#    over a synthesised argv is a faithful model of it — and it needs no processes, which is the only
#    way to test this without an unscoped kill (⚠️ see this file's header: never run that pkill).
def sweep_kill_patterns(fn, tree):
    """The literal patterns that actually REACH `pkill -f`, traced through the function's own
    dataflow.

    ⚠️ NOT "every string the function mentions", which is what this did first and which is WRONG in
    the dangerous direction. The sweep also names its legacy tag in a LOG line
    (`if _tag in _LEGACY_CHROME_PROFILE_TAGS`), so a mention-based reading still saw that pattern
    after a mutation had removed it from the kill list — the gate reported the sweep still reaping
    legacy orphans when it no longer would. Measured, by the `g25-nolegacy` mutation failing to go
    red. G25's whole claim is about what gets KILLED, so the model has to be the kill path:

        _tags = [SCRAPE_CHROME_PROFILE_TAG]          ← seed
        _tags += list(_LEGACY_CHROME_PROFILE_TAGS)   ← augmented
        for _tag in _tags:  subprocess.run(f"pkill -9 -f {shlex.quote(_tag)} …")

    so the trace is: the pkill command → the Name interpolated into it → its `for` iterable → that
    variable's assignments → the module-level constants they name. An inlined `-f 'literal'` is
    picked up directly, so a sweep that does not use a variable at all still reads correctly.
    """
    def module_consts(name):
        return module_seq_strings(tree, name)

    def expr_values(node, seen=()):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return {node.value}
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            out = set()
            for e in node.elts:
                out |= expr_values(e, seen)
            return out
        if isinstance(node, ast.Name):
            return local_values(node.id, seen)
        if isinstance(node, ast.Call):            # list(X) / sorted(X) / tuple(X)
            out = set()
            for a in node.args:
                out |= expr_values(a, seen)
            return out
        if isinstance(node, ast.BinOp):
            return expr_values(node.left, seen) | expr_values(node.right, seen)
        return set()

    def local_values(name, seen=()):
        if name in seen:                          # a self-referential `x = x + y` must terminate
            return set()
        seen = seen + (name,)
        out = set()
        for n in ast.walk(fn):
            if isinstance(n, ast.Assign):
                tgts = [t.id for t in n.targets if isinstance(t, ast.Name)]
            elif isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name):
                tgts = [n.target.id]
            else:
                continue
            if name in tgts:
                out |= expr_values(n.value, seen)
        return out | module_consts(name)

    pats = set()
    for call in ast.walk(fn):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
                and call.func.attr in ("run", "call", "check_call", "Popen") and call.args):
            continue
        cmd = call.args[0]
        txt = joined_text(cmd)
        if "pkill" not in txt and "killall" not in txt:
            continue
        for _m in re.finditer(r"-f\s+(?:'([^']+)'|\"([^\"]+)\"|([^\s{}]+))", txt):
            pats |= {g for g in _m.groups() if g}                   # inlined literal
        for _nm in {n.id for n in ast.walk(cmd) if isinstance(n, ast.Name)}:
            _loops = [lp for lp in ast.walk(fn) if isinstance(lp, ast.For)
                      and isinstance(lp.target, ast.Name) and lp.target.id == _nm]
            pats |= (set().union(*(expr_values(lp.iter) for lp in _loops)) if _loops
                     else local_values(_nm))
    # A token under 4 chars cannot be a profile marker, and anything carrying a shell metacharacter
    # is the REST OF THE COMMAND rather than a pattern: with the pattern interpolated, the literal
    # runs of `f"pkill -9 -f {quote(t)} 2>/dev/null"` join to `pkill -9 -f  2>/dev/null`, so the
    # inlined-literal regex reads `2>/dev/null` as the argument to -f. Harmless (it matches no argv)
    # but it is noise in the report and could in principle match something.
    return {p for p in pats if len(p) >= 4 and not (set(p) & set("><|&;$`()"))}


_sweep_pats = sweep_kill_patterns(_sweep, SERVER_AST) if _sweep is not None else set()
print(f"      patterns that actually reach pkill: {sorted(_sweep_pats) or 'none found'}")
check("G25 (setup) the sweep's match patterns were readable", bool(_sweep_pats),
      "(if none were found, every coverage check below would pass by matching nothing)")

# The patchright profile prefix is DERIVED FROM THE ADAPTER'S OWN SOURCE — the whole point being that
# the sweep must key on a name WE choose rather than on another library's internals.
_pw_prefix = ""
if _ADAPTER_PATH:
    for _n in ast.walk(_AD_AST):
        if (isinstance(_n, ast.Call) and isinstance(_n.func, ast.Attribute)
                and _n.func.attr == "mkdtemp"):
            _pw_prefix = kwarg_const(_n, "prefix") or ""
    print(f"      adapter profile-dir prefix (derived): {_pw_prefix!r}")

_LEGACY_ARGV = ("/usr/bin/google-chrome --user-data-dir=/tmp/selenium_driverless_a1b2c3 "
                "--headless=new --window-size=1440,900")
# ⚠️ BOTH PLATFORM SHAPES, and the Linux one is the load-bearing half. macOS capitalises the binary
#    ("Google Chrome.app"), so a lowercase `chrome` pattern does NOT match it — and a macOS-only
#    fixture therefore passed the too-broad check while a pattern of exactly `chrome` was installed.
#    Measured, by the `g25-broad` mutation failing to go red. Production is Linux, where the binary
#    is `/usr/bin/google-chrome` and the profile is `~/.config/google-chrome`: all lowercase.
_INNOCENT_ARGVS = {
    "macOS": ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome "
              "--user-data-dir=/Users/someone/Library/Application Support/Google/Chrome"),
    "Linux": ("/usr/bin/google-chrome --user-data-dir=/home/someone/.config/google-chrome "
              "--enable-features=WebUIDarkMode"),
    "Chromium": "/usr/lib/chromium/chromium --user-data-dir=/home/someone/.config/chromium",
}


def _matches(argv):
    """The first sweep pattern that would match this command line, or "".

    `pkill -f` matches an extended regex against the whole argv, so re.search is a faithful model —
    and it needs no processes, which is the only way to test this at all: this file must NEVER run
    that pkill (see the header; an unscoped one kills every live Chrome on the machine).
    """
    for _p in sorted(_sweep_pats):
        try:
            if re.search(_p, argv):
                return _p
        except re.error:                 # a pattern pkill would take literally
            if _p in argv:
                return _p
    return ""


check("G25 the sweep still reaps the LEGACY driver's orphans", bool(_matches(_LEGACY_ARGV)),
      f"(matched by {_matches(_LEGACY_ARGV)!r}) — both drivers are live behind the flag, so this "
      f"must not be traded away for the new one")

# ⚠️ A SWEEP THAT MATCHES TOO MUCH IS THE WORSE BUG. `pkill -9 -f chrome` reaps the operator's own
#    browser, and on a developer box that is every open tab. Checked BEFORE the coverage assertion
#    below, because a pattern broad enough to pass that one by accident must fail here.
_over = {_os_name: _matches(_a) for _os_name, _a in _INNOCENT_ARGVS.items() if _matches(_a)}
check("G25 …and does NOT match an ordinary user's Chrome, on EITHER platform", not _over,
      f"({_over}) would kill the operator's own browser — on a dev box that is every open tab"
      if _over else "")

# ── THE OWNED MARKER HAS TO REACH CHROME'S ARGV, and that is a THREE-FILE contract: the server names
#    the tag and exports it, the child turns it into `--user-data-dir`, the sweep matches it. Only the
#    first and last live in server.py, so both ends can look correct while the middle is missing —
#    and the failure is silent in both directions (`pkill … || true` always exits 0).
_profile_envs = set()
for _n in ast.walk(SERVER_AST):
    if isinstance(_n, ast.Dict):
        _profile_envs |= {k.value for k in _n.keys
                          if isinstance(k, ast.Constant) and isinstance(k.value, str)
                          and "CHROME_PROFILE" in k.value}
if _profile_envs:
    print(f"      server exports to the child: {sorted(_profile_envs)}")
    _child_src = SCRAPER_SRC + (_AD_SRC if _ADAPTER_PATH else "")
    _unread = sorted(v for v in _profile_envs if v not in _child_src)
    check("G25 every profile-dir variable the server exports is READ by the child", not _unread,
          f"(exported but never read: {_unread}) — the server names an owned marker and puts it in "
          f"the spawn env, but if nothing turns it into Chrome's --user-data-dir the tag never "
          f"reaches the argv, and the sweep matches nothing while looking correct at both ends")

if not _ADAPTER_PATH:
    skip("G25 the sweep reaps the NEW driver's orphans",
         "no adapter module is wired yet — this activates with G23")
elif not _pw_prefix:
    # ⚠️ THE OTHER LEGITIMATE WIRING, and it must not read as a failure. The marker can be a literal
    #    in the adapter, OR supplied at runtime from the variable the server exports — the second is
    #    arguably better (one source of truth) but it is invisible to a static prefix read. So the
    #    question becomes "does the adapter consume the server's variable at all", which IS
    #    checkable, and only a prefix that is neither literal nor env-derived is un-assertable.
    _env_wired = sorted(v for v in _profile_envs if v in (_AD_SRC or ""))
    if _env_wired:
        check("G25 the sweep reaps the NEW driver's orphans too", True,
              f"(the adapter takes its profile name at runtime from {_env_wired}, so the marker is "
              f"the server's own — one source of truth, and nothing to keep in sync by hand)")
    else:
        skip("G25 the sweep reaps the NEW driver's orphans",
             "the adapter's profile prefix is neither a literal nor taken from the variable the "
             "server exports, so there is no token this gate can key on")
else:
    # The argv the NEW driver produces TODAY. Playwright's launch_persistent_context passes its
    # user_data_dir straight through as Chrome's `--user-data-dir`, so the adapter's own default
    # prefix is what lands in the process table on any launch that is not handed one explicitly.
    _PW_ARGV = (f"/usr/bin/google-chrome --user-data-dir=/var/folders/xy/{_pw_prefix}9f2k "
                f"--headless=new --window-size=1440,900")
    check("G25 the sweep reaps the NEW driver's orphans too", bool(_matches(_PW_ARGV)),
          f"(patterns {sorted(_sweep_pats)} vs argv …--user-data-dir=…/{_pw_prefix}9f2k…) — "
          f"unmatched, a crashed patchright run leaks its Chrome forever and `pkill … || true` "
          f"reports success either way")
    # …stated a second way, because this is the actionable half: the two ends are written in two
    # files by two hands, and nothing but this check compares the strings.
    _tag_consts = module_seq_strings(SERVER_AST, "SCRAPE_CHROME_PROFILE_TAG")
    if _tag_consts:
        _tag = sorted(_tag_consts)[0]
        check("G25 …because the adapter's own profile prefix carries the server's marker",
              any(_t in _pw_prefix for _t in _tag_consts),
              f"(server tag {_tag!r} vs adapter prefix {_pw_prefix!r}) — separators and wording "
              f"must match exactly; `pkill -f` does no fuzzy matching")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# PHASE 6 — THE CLEARANCE ECONOMY. See the header. Unusually for this file these gates IMPORT the
# module under test: scraper_clearance.py degrades to a no-op when curl_cffi is absent instead of
# `sys.exit(1)`-ing the way ai_web_scraper.py does, so it is safe to import and its behaviour can be
# measured rather than argued about.
#
# ⚠️ STILL NO NETWORK. `fetch()` is exercised against a FAKE transport installed over the module's
#    own `_cr` handle, and every URL below is an RFC-2606 reserved name that nothing ever resolves.
#    Nothing here calls assert_public_url (which does REAL DNS) and nothing sets
#    NET_GUARD_ALLOW_PRIVATE, which would make G29's assertion pass vacuously.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
try:
    import scraper_clearance as CLR
    _CLR_ERR = ""
except Exception as e:                                                              # noqa: BLE001
    CLR, _CLR_ERR = None, f"{type(e).__name__}: {e}"

# A REAL desktop Chrome UA, used as the "issued to" identity throughout. It has to be a real one:
# G28's whole subject is that the string on the wire is byte-identical to the one the clearance was
# earned under, and a placeholder would make every comparison agree with itself.
_UA131 = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
          "Chrome/131.0.0.0 Safari/537.36")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G26 the cookie allowlist is a SECURITY BOUNDARY, not a convenience")

# WHY THIS IS A BOUNDARY AND NOT A FILTER. The harvest reads `Network.getAllCookies`, which returns
# EVERY cookie in the browser profile for that domain — not just the ones the challenge set. A
# scraped page can Set-Cookie anything it likes, and a domain we have ever been logged into on that
# profile carries a session cookie we did not choose and do not understand. Forward it and the cheap
# tier stops being an anonymous crawler: it becomes a logged-in user, issuing unattended requests to
# every remaining page of the crawl, and any of those pages can act on that identity. Nothing about
# that failure is visible from the outside — the scrape still returns pages and the ledger still
# looks right.
#
# ⚠️ THE DENY LIST BELOW IS DELIBERATELY *NOT* DERIVED FROM THE MODULE. G11 reads the scraper's own
#    enum on purpose, because a value quietly dropped from it is drift worth catching. Here the
#    opposite is correct: if somebody ADDS `session_id` to CLEARANCE_COOKIES, a derived check would
#    agree with them and stay green while the boundary was gone. These names are the CLAIM, held
#    independently of the module's own vocabulary — which is the only way a widened allowlist can go
#    red. MEASURED, not argued: under the `g26-widen-allowlist` mutation (session_id appended to
#    CLEARANCE_COOKIES) the four named checks below go RED while "nothing outside CLEARANCE_COOKIES
#    survives" stays GREEN. Both forms are here because neither one alone is enough — the derived
#    check catches a fifth secret nobody named, and the named list catches the allowlist itself
#    being widened.
_MIXED_JAR = {
    "cf_clearance": "CLEARANCE-VALUE-9f2k",     # allowlisted: the challenge token itself
    "__cf_bm": "BOT-MANAGEMENT-VALUE",          # allowlisted: bot-management continuity
    "session_id": "SESSION-DO-NOT-FORWARD",     # ← the four that must never cross the boundary
    "auth_token": "AUTH-DO-NOT-FORWARD",
    "csrf": "CSRF-DO-NOT-FORWARD",
    "jwt": "JWT-DO-NOT-FORWARD",
}
_MUST_NOT_CROSS = ("session_id", "auth_token", "csrf", "jwt")

check("G26 scraper_clearance imports", CLR is not None, _CLR_ERR)

if CLR is None:
    skip("G26 the allowlist behaviour", f"module not importable ({_CLR_ERR})")
elif not CLR.CLEARANCE_ENABLED:
    # An operator fact, reported LOUDLY rather than worked around. Forcing the knob on here would
    # measure a configuration this box is not running.
    skip("G26 the allowlist behaviour",
         "SCRAPER_CLEARANCE is disabled in this environment, so remember() stores nothing and "
         "every assertion below would pass by measuring an empty store")
else:
    CLR.reset()
    _kept = CLR.remember("https://shop.example.com/reviews?page=1", dict(_MIXED_JAR), _UA131)
    _entry = CLR.stats()["entries"].get("shop.example.com", {})
    _stored = set(_entry.get("cookies") or [])
    print(f"      jar in  : {sorted(_MIXED_JAR)}")
    print(f"      stored  : {sorted(_stored)}")

    # NON-VACUITY FIRST. If remember() had stored nothing at all — a disabled knob, a rejected URL,
    # a changed signature — every "the secret did not survive" check below would pass for the wrong
    # reason, and this gate would be green over a feature that does not work.
    check("G26 (non-vacuity) the allowlisted cookies really were stored", _kept and bool(_stored),
          f"(remember() returned {_kept!r}, stored {sorted(_stored)}) — with nothing stored, every "
          f"'the secret did not survive' check below would pass by measuring an empty jar")

    for _name in _MUST_NOT_CROSS:
        check(f"G26 {_name!r} does NOT cross into the cheap tier", _name not in _stored,
              f"(stored {sorted(_stored)}) — a session cookie on the cheap tier makes an unattended "
              f"crawler act as a logged-in user it never meant to be")

    # …and the general form of the same claim, so a FIFTH secret nobody thought to name is caught
    # too. Read from the module's own allowlist: this half is about "nothing outside the list", and
    # the list is where that is defined.
    _outside = sorted(_stored - set(CLR.CLEARANCE_COOKIES))
    check("G26 nothing outside CLEARANCE_COOKIES survives at all", not _outside,
          f"(unexpected {_outside}; allowlist {sorted(CLR.CLEARANCE_COOKIES)})")
    check("G26 …and the clearance cookies themselves DID survive",
          {"cf_clearance", "__cf_bm"} <= _stored, f"(stored {sorted(_stored)})")

    # ── A JAR WITH NOTHING WORTH CARRYING MUST STORE NOTHING, not an empty entry. An entry with no
    #    cookies would make have() true, send the cheap tier at a domain it has no clearance for, and
    #    convert a browser page into a wall — after which G30's forget() drops it and the page is
    #    re-fetched. The cost is a wasted round trip and a domain that flip-flops; the tell is that
    #    the run looks fine.
    CLR.reset()
    _none = CLR.remember("https://secrets.example.com/x", {k: _MIXED_JAR[k] for k in _MUST_NOT_CROSS},
                         _UA131)
    check("G26 a jar of ONLY session cookies stores nothing (no empty entry)",
          _none is False and CLR.stats()["domains"] == 0,
          f"(returned {_none!r}, {CLR.stats()['domains']} domain(s) stored)")

    # ── NO UA, NO STORE. The UA is half the binding (G28); a clearance kept without one could only
    #    ever be replayed under some other UA, which is the mismatch the whole module exists to
    #    avoid. Storing it and failing later is strictly worse than not storing it.
    CLR.reset()
    _noua = CLR.remember("https://noua.example.com/x", dict(_MIXED_JAR), "")
    check("G26 a clearance with no User-Agent is not stored either",
          _noua is False and CLR.stats()["domains"] == 0,
          f"(returned {_noua!r}, {CLR.stats()['domains']} domain(s) stored) — a stored clearance "
          f"whose bearer is unknown can only ever be replayed under the wrong one")
    CLR.reset()


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G27 a challenge is never returned as content")

# TWO EXPENSIVE MISTAKES, IN OPPOSITE DIRECTIONS, WHICH IS WHY BOTH ARMS ARE MEASURED.
#   · A challenge accepted as content puts an interstitial into the KG as a scraped item — fluent
#     text about enabling JavaScript, filed as a customer review. §0bb's whole theme: a
#     success-shaped failure is the worst kind, because nothing downstream can tell it apart.
#   · A healthy page MISREAD as a challenge sends that domain back to the expensive tier forever,
#     which quietly deletes the entire measured 22x win. The module's own docstring is explicit that
#     a short body alone is NOT a challenge, and a short page is completely ordinary — the last page
#     of a paginated list, a sold-out product, a 200 with an empty body.
_CHALLENGE_CASES = (
    ('a "Just a moment…" interstitial',
     "<html><head><title>Just a moment...</title></head>"
     "<body>Checking your browser before accessing the site.</body></html>", 200, True),
    ("a cf_chl_opt body",
     "<html><body><script>window._cf_chl_opt={cvId:'3',cType:'managed'};</script>"
     "</body></html>", 200, True),
    ("HTTP 403 with an otherwise ordinary body",
     "<html><body><p>Forbidden.</p></body></html>", 403, True),
    ("HTTP 503 with an otherwise ordinary body",
     "<html><body><p>Service unavailable.</p></body></html>", 503, True),
    ("HTTP 429 with an otherwise ordinary body",
     "<html><body><p>Slow down.</p></body></html>", 429, True),
    ("a SHORT but legitimate page",
     "<html><body><p>Sold out.</p></body></html>", 200, False),
    ("a normal long page",
     "<html><body>" + ("<p>These headphones are comfortable over long sessions and the "
                       "battery easily lasts a week of commuting.</p>" * 40) + "</body></html>",
     200, False),
    ("an EMPTY body with HTTP 200", "", 200, False),
)

if CLR is None:
    skip("G27 challenge detection", f"module not importable ({_CLR_ERR})")
else:
    for _label, _body, _status, _want in _CHALLENGE_CASES:
        _got = CLR.looks_challenged(_body, _status)
        check(f"G27 {_label} → challenged={_want}", _got is _want,
              f"(got {_got!r}) — " + ("an interstitial stored as content is a wall filed as data"
                                      if _want else
                                      "a false positive sends a healthy domain back to the browser "
                                      "forever, deleting the whole win"))

    # ── THE REAL ARTEFACT. The synthetic bodies above are ones I wrote, so they can only ever prove
    #    the detector agrees with my idea of a wall. blocked_cloudflare.html is the P0 corpus's
    #    captured interstitial, and it is checked AT STATUS 200 on purpose: that is the case a
    #    status-code check cannot see, so the markers have to carry it alone.
    _blk = None
    if FX is not None and FX.exists("blocked_cloudflare"):
        try:
            _blk = FX.load("blocked_cloudflare")
        except Exception as _e:                                                     # noqa: BLE001
            _blk = None
    if _blk is None:
        skip("G27 the real blocked_cloudflare.html fixture is detected",
             f"fixture unavailable ({_FX_ERR or 'not on disk'})")
    else:
        check("G27 the real blocked_cloudflare.html fixture is detected AT STATUS 200",
              CLR.looks_challenged(_blk, 200) is True,
              f"({len(_blk):,} chars) — a 200-with-interstitial is exactly what a status check "
              f"misses, so the markers are the only thing standing between it and the KG")
        check("G27 …and at the 403 the corpus records for it",
              CLR.looks_challenged(_blk, FX.FIXTURES["blocked_cloudflare"]["http_status"]) is True,
              f"(status {FX.FIXTURES['blocked_cloudflare']['http_status']} from loader.py's frozen "
              f"table, not a second copy written here)")

    # ── AND THE SAME CLAIM AT THE LEVEL THAT MATTERS: what fetch() HANDS BACK.
    #
    # ⚠️ THE FAKE TRANSPORT IS WHAT MAKES THIS NON-VACUOUS. With curl_cffi genuinely absent — which
    #    is the state of this box, see G0 — `available()` is False and fetch() returns (None, None)
    #    for every input, so "a challenge yields (None, None)" would pass while proving nothing at
    #    all. Installing a fake over `_cr` makes available() true and puts a real response through
    #    the real control flow; the HEALTHY case below is the control that proves it is reached.
    class _FakeResp:
        def __init__(self, text, status):
            self.text, self.status_code = text, status

    class _FakeCR:
        """Stands in for curl_cffi. Records what it was asked to send, so G28 can read the wire."""

        def __init__(self, reply, status, raises=None):
            self.reply, self.status, self.raises, self.calls = reply, status, raises, []

        def get(self, url, **kw):
            self.calls.append((url, kw))
            if self.raises is not None:
                raise self.raises
            return _FakeResp(self.reply, self.status)

    def _fetch_via(url, reply, status, raises=None):
        """Run the REAL fetch() against a fake transport. Returns (result, calls, have_after).

        ⚠️ `have_after` is measured INSIDE the window, before `_cr` is put back. Outside it,
        have() is False for every domain on a box without curl_cffi — so a forget() assertion taken
        after the restore would pass on a module that never forgets anything. Found by measurement,
        not by reading: the healthy case reported have=False too, which is the tell.
        """
        _real = CLR._cr
        _fake = _FakeCR(reply, status, raises)
        CLR._cr = _fake
        try:
            return CLR.fetch(url, timeout=1.0), _fake.calls, CLR.have(url)
        finally:
            CLR._cr = _real

    _HEALTHY = ("<html><body>" + "<p>Battery life is excellent and the fit is comfortable.</p>" * 40
                + "</body></html>")
    _WALL = ("<html><head><title>Just a moment...</title></head>"
             "<body>Enable JavaScript and cookies to continue</body></html>")

    if not CLR.CLEARANCE_ENABLED:
        skip("G27 fetch() never hands a challenge back", "SCRAPER_CLEARANCE is disabled here")
    else:
        # THE CONTROL. A healthy response really does come back as content — so every (None, None)
        # below is a decision the module made, not the absence of a transport.
        CLR.reset()
        CLR.remember("https://ok.example.com/reviews", dict(_MIXED_JAR), _UA131)
        (_h, _s), _calls, _have = _fetch_via("https://ok.example.com/reviews?page=2", _HEALTHY, 200)
        check("G27 (non-vacuity) a HEALTHY response is served by the cheap tier",
              _h == _HEALTHY and _s == 200 and len(_calls) == 1,
              f"(got {len(_h or '')} chars, status {_s!r}, {len(_calls)} transport call(s)) — "
              f"without this, every (None, None) below could just be a missing curl_cffi")

        for _label, _body, _status, _raises in (
                ("a 200 carrying an interstitial", _WALL, 200, None),
                ("a 403 whose BODY looks perfectly healthy", _HEALTHY, 403, None),
                ("a transport error", None, None, ConnectionError("reset by peer"))):
            CLR.reset()
            _dom = f"https://w{abs(hash(_label)) % 997}.example.com"
            CLR.remember(_dom + "/reviews", dict(_MIXED_JAR), _UA131)
            (_h, _s), _calls, _have = _fetch_via(_dom + "/reviews?page=2", _body, _status, _raises)
            check(f"G27 {_label} → fetch() returns (None, None)", _h is None and _s is None,
                  f"(returned {(_h if _h is None else str(_h)[:40], _s)!r}) — the caller reads a "
                  f"truthy html as the page "
                  f"and stores it; there is no other signal in the return")
        CLR.reset()


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G28 the clearance bearer must match the clearance")

# A `cf_clearance` cookie is bound to the IP, the User-Agent and the device it was ISSUED to. Replay
# it under a different UA, or behind a TLS ClientHello fingerprinting as another Chrome, and it is
# not a valid session continuing — it is a token whose bearer does not match it, which is a STRONGER
# negative signal than arriving with no cookie at all. Exactly the UA/client-hint mismatch P1 exists
# to prevent (G7), arriving by a different route.
#
# The failure is silent in the way that costs most: the domain starts answering with challenges, the
# cheap tier hands each one back as (None, None), every page falls through to the browser, and the
# run looks like a site that simply got harder.
_clr_fetch = find_module_def(CLR_AST, "fetch") if CLR_AST.body else None
check("G28 scraper_clearance.fetch is a module-level function", _clr_fetch is not None)

if _clr_fetch is None:
    skip("G28 the fetch() call shape", "fetch() not found at module scope")
else:
    # THE TRANSPORT CALL IS FOUND BY THE KEYWORD THAT DEFINES IT, not by the name `_cr.get`. The
    # claim is about the call that impersonates a browser; keying on the client's variable name
    # would make this gate go green on a renamed import while saying nothing about the arguments.
    _tcalls = [n for n in ast.walk(_clr_fetch) if isinstance(n, ast.Call)
               and any(kw.arg == "impersonate" for kw in n.keywords)]
    check("G28 (anchor) fetch makes exactly one impersonating request", len(_tcalls) == 1,
          f"({len(_tcalls)} call(s) with an `impersonate=` keyword)")

    if len(_tcalls) != 1:
        skip("G28 the stored identity is what goes on the wire", "the transport call is ambiguous")
    else:
        _tc = _tcalls[0]
        _imp, _ck, _hd = (kwarg_node(_tc, "impersonate"), kwarg_node(_tc, "cookies"),
                          kwarg_node(_tc, "headers"))

        # ── impersonate: from the stored entry, and NEVER a constant. A hardcoded target is the
        #    mismatch itself — every domain impersonated as one Chrome regardless of the Chrome that
        #    earned its cookie.
        check("G28 …it impersonates a target read from the STORED entry",
              _imp is not None and any(k == "impersonate" for _v, k in subscript_keys(_imp)),
              f"(impersonate={ast.unparse(_imp) if _imp is not None else '<absent>'})")
        check("G28 …and never a hardcoded impersonate target",
              _imp is not None and not isinstance(_imp, ast.Constant),
              f"(impersonate={ast.unparse(_imp) if _imp is not None else '<absent>'}) — a constant "
              f"fingerprints every domain as one Chrome whatever earned its cookie")

        # ── cookies: the stored jar, not a fresh one.
        check("G28 …it sends the STORED cookies",
              _ck is not None and any(k == "cookies" for _v, k in subscript_keys(_ck)),
              f"(cookies={ast.unparse(_ck) if _ck is not None else '<absent>'})")

        # ── headers: a User-Agent whose VALUE comes from the entry. `headers={"User-Agent": UA}`
        #    mentions all the right words and is the bug.
        _ua_val = None
        if isinstance(_hd, ast.Dict):
            for _k, _v in zip(_hd.keys, _hd.values):
                if isinstance(_k, ast.Constant) and str(_k.value).lower() == "user-agent":
                    _ua_val = _v
        check("G28 …and a User-Agent header taken from the STORED entry",
              _ua_val is not None and any(k == "user_agent" for _v, k in subscript_keys(_ua_val)),
              f"(User-Agent={ast.unparse(_ua_val) if _ua_val is not None else '<absent>'}) — the "
              f"cookie is bound to this exact string; anything else is a token with the wrong bearer")

        # ── ALL THREE FROM ONE ENTRY. Three correct reads of three different dicts would satisfy
        #    every check above and still send one domain's cookie under another's UA.
        _vars = [{v for v, k in subscript_keys(_n)}
                 for _n in (_imp, _ck, _ua_val) if _n is not None]
        _common = set.intersection(*_vars) if len(_vars) == 3 else set()
        check("G28 …all three read from the SAME stored entry", bool(_common),
              f"(source variables {[sorted(v) for v in _vars]}) — three reads of three different "
              f"dicts is one domain's cookie under another domain's identity")

# ── THE SAME CLAIM ON THE WIRE. AST proves the shape; this proves the bytes, which is the half that
#    catches a correct-looking read of the wrong variable.
if CLR is None or not CLR.CLEARANCE_ENABLED:
    skip("G28 the identity that actually goes out", "module unavailable or the knob is disabled")
else:
    CLR.reset()
    CLR.remember("https://bearer.example.com/x", dict(_MIXED_JAR), _UA131)
    _res, _calls, _have = _fetch_via("https://bearer.example.com/reviews?page=2", _HEALTHY, 200)
    _sent = _calls[0][1] if _calls else {}
    check("G28 the User-Agent on the wire is BYTE-IDENTICAL to the one it was earned under",
          _sent.get("headers", {}).get("User-Agent") == _UA131,
          f"(sent {_sent.get('headers', {}).get('User-Agent')!r})")
    check("G28 …the cookie VALUES survive intact (a name-only jar authenticates nothing)",
          _sent.get("cookies", {}).get("cf_clearance") == _MIXED_JAR["cf_clearance"],
          f"(sent {sorted((_sent.get('cookies') or {}).items())})")
    check("G28 …and no session cookie reaches the wire (G26, end to end)",
          not (set(_sent.get("cookies") or {}) & set(_MUST_NOT_CROSS)),
          f"(sent {sorted(_sent.get('cookies') or {})}) — G26 measures the store, this measures "
          f"what actually leaves the process")
    CLR.reset()

# ── impersonate_target's MAPPING. Two arms, because they answer different questions.
#    (a) THE INSTALLED VOCABULARY: does Chrome/131 really resolve to `chrome131` on this box. Only
#        answerable with curl_cffi present — without it the function's inner import fails and every
#        UA returns the bare `chrome` alias, so the assertion would be measuring its own absence.
#    (b) THE SELECTION RULE, against a SYNTHETIC target set injected into sys.modules. This is what
#        actually encodes the bearer-matching policy — "the newest target NOT NEWER than our browser"
#        — and it is worth proving on a box that will never have the package, because the rule is
#        what breaks when someone "simplifies" it.
_cc_ver, _cc_err = _pkg("curl_cffi")
if CLR is None:
    skip("G28 impersonate_target against the installed curl_cffi", f"module not importable")
elif _cc_ver is None:
    skip("G28 impersonate_target against the installed curl_cffi",
         f"curl_cffi not installed here ({_cc_err}) — without it the inner import fails and EVERY "
         f"UA resolves to the bare 'chrome' alias, so this assertion would measure its own absence; "
         f"pip install curl_cffi into {sys.prefix}")
else:
    import typing as _typing
    from curl_cffi.requests.impersonate import BrowserTypeLiteral as _BTL
    _targets = {str(t) for t in _typing.get_args(_BTL)}
    _got131 = CLR.impersonate_target(_UA131)
    if "chrome131" in _targets:
        check("G28 Chrome/131 → 'chrome131' on the installed curl_cffi", _got131 == "chrome131",
              f"(got {_got131!r})")
    else:
        # The installed build may simply not ship that major. Assert the RULE instead of a literal
        # that this box cannot satisfy — stated out loud rather than skipped, because the property
        # under test is still fully checkable.
        _fit = sorted(int(re.fullmatch(r"chrome(\d+)", t).group(1))
                      for t in _targets if re.fullmatch(r"chrome(\d+)", t))
        _want = f"chrome{max([v for v in _fit if v <= 131] or _fit)}"
        check(f"G28 Chrome/131 → the closest installed target ({_want})", _got131 == _want,
              f"(got {_got131!r}; this curl_cffi ships no chrome131)")
    _junk = CLR.impersonate_target("curl/8.4.0")
    check("G28 an unparseable UA → a target curl_cffi actually accepts", _junk in _targets,
          f"(got {_junk!r}; installed targets include {sorted(t for t in _targets if 'chrome' in t)[:6]}…)")

if CLR is None:
    skip("G28 the impersonate selection rule", "module not importable")
else:
    # ⚠️ sys.modules SURGERY, saved and restored exactly. The function does its import INSIDE the
    #    call, so injecting three module objects is enough to hand it a known vocabulary — and the
    #    restore is in a finally, because leaving a fake `curl_cffi` in sys.modules would poison
    #    every later import in this process.
    import types as _types
    import typing as _typing2
    _FAKE_TARGETS = ("chrome110", "chrome116", "chrome131", "chrome136",
                     "safari180", "firefox133", "chrome")
    _MOD_KEYS = ("curl_cffi", "curl_cffi.requests", "curl_cffi.requests.impersonate")
    _saved_mods = {k: sys.modules.get(k) for k in _MOD_KEYS}
    try:
        _root = _types.ModuleType("curl_cffi")
        _root.__path__ = []
        _reqs = _types.ModuleType("curl_cffi.requests")
        _reqs.__path__ = []
        _imp = _types.ModuleType("curl_cffi.requests.impersonate")
        _imp.BrowserTypeLiteral = _typing2.Literal[_FAKE_TARGETS]
        _root.requests, _reqs.impersonate = _reqs, _imp
        sys.modules.update(dict(zip(_MOD_KEYS, (_root, _reqs, _imp))))

        def _ua(major):
            return (f"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
                    f"Chrome/{major}.0.0.0 Safari/537.36")

        _rule = (
            ("an EXACT match is taken", _ua(131), "chrome131",
             "sending chrome116's ClientHello under a Chrome/131 header is the mismatch itself"),
            ("no exact match → the newest target NOT NEWER than us", _ua(120), "chrome116",
             "impersonating a NEWER Chrome than the UA claims is equally a mismatch"),
            ("a browser newer than every target → the newest available", _ua(999), "chrome136",
             "the closest honest answer when the library has not caught up"),
            ("a browser older than every target → the oldest available", _ua(50), "chrome110",
             "still a coherent Chrome, which is the property that matters"),
            ("an unparseable UA → the version-tracking alias", "curl/8.4.0", "chrome",
             "the bare alias follows the installed build's newest target"),
        )
        for _label, _ua_in, _want, _why in _rule:
            _got = CLR.impersonate_target(_ua_in)
            check(f"G28 {_label} → {_want!r}", _got == _want, f"(got {_got!r}) — {_why}")
    finally:
        for _k, _v in _saved_mods.items():
            if _v is None:
                sys.modules.pop(_k, None)
            else:
                sys.modules[_k] = _v
    check("G28 (hygiene) the fake curl_cffi was removed from sys.modules again",
          sys.modules.get("curl_cffi") is _saved_mods["curl_cffi"],
          "(a fake left behind would poison every later import in this process)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G29 the SSRF gate covers the CHEAP tier too")

# A cheap fetch is still a SERVER-SIDE FETCH OF A URL THAT CAME OFF A WEB PAGE — the next-page href,
# a canonical, a link the model resolved. That is precisely the input _ssrf_pin exists to distrust,
# and none of it becomes safer for being fetched by curl_cffi instead of Chrome. If the guard sat
# after the clearance branch, the fast path would be an unguarded fetcher pointed at attacker-chosen
# URLs, reachable for any domain we have ever earned a clearance on.
#
# ASSERTED BY STATEMENT INDEX, which is a claim about ORDER. Line numbers say nothing about control
# flow, and a substring says nothing about either.
_scr = find_def(SCRAPER_AST, "scrape")
check("G29 ai_web_scraper.scrape exists", _scr is not None)

if _scr is not None:
    _ssrf_i = stmt_index_containing(
        _scr.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id == "_ssrf_pin")
    _clear_i = stmt_index_containing(
        _scr.body, lambda n: isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
        and n.value.id == "_clearance")
    check("G29 (anchor) scrape() calls _ssrf_pin", _ssrf_i is not None,
          "(if the guard moved into a helper this reads as absent — which is the right answer for "
          "a check that can only see this function)")
    check("G29 (anchor) scrape() has a clearance branch at all", _clear_i is not None,
          "(without it there is no cheap tier and this gate is guarding nothing)")
    check("G29 _ssrf_pin runs BEFORE the clearance branch",
          _ssrf_i is not None and _clear_i is not None and _ssrf_i < _clear_i,
          f"(_ssrf_pin at stmt {_ssrf_i}, clearance at stmt {_clear_i}) — after it, the fast path "
          f"is an unguarded server-side fetcher aimed at page-derived URLs")

    # A GUARD THAT FALLS THROUGH IS NOT A GUARD (the same rule G25 applies to the orphan sweep). If
    # the SsrfError handler only logged, a rejected URL would carry straight on into the cheap tier.
    if _ssrf_i is not None:
        _handlers = [h for h in ast.walk(_scr.body[_ssrf_i]) if isinstance(h, ast.ExceptHandler)]
        check("G29 …and a rejected URL RETURNS rather than merely logging",
              any(isinstance(s, ast.Return) for h in _handlers for s in ast.walk(h)),
              f"({len(_handlers)} handler(s) on that statement)")

    # THE CHEAP TIER IS ENTERED ONLY BEHIND have(). Not a security property — a correctness one:
    # fetch() on a domain with no clearance is a wasted round trip on every page of every crawl.
    if _clear_i is not None:
        _attrs = {n.attr for n in ast.walk(_scr.body[_clear_i])
                  if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                  and n.value.id == "_clearance"}
        check("G29 the cheap tier is gated on have() before it calls fetch()",
              {"have", "fetch"} <= _attrs, f"(uses {sorted(_attrs)})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G30 clearance is not a timer — the response is the contract")

# CLOUDFLARE'S PRECURSOR (shipped 2026-07-13) monitors pointer physics and interaction rhythm
# CONTINUOUSLY, and can invalidate a clearance BEFORE its TTL expires. So a module that trusts its
# own clock is wrong by design: `CLEARANCE_TTL_SEC` is the optimistic bound on when to stop TRYING,
# and it can say nothing about whether a given response was accepted.
#
# The failure if this breaks is not "one bad page". A dead cookie kept for the rest of the TTL means
# every page of that domain comes back as a wall for the next 25 minutes — and because G27 makes
# fetch() return (None, None) rather than the wall, each one silently falls through to the browser.
# The crawl completes, the pages are right, and the cheap tier has quietly stopped existing. Nothing
# in the run report distinguishes that from a domain that never issued a clearance.
if _clr_fetch is None:
    skip("G30 the re-challenge path", "fetch() not found at module scope")
else:
    _lc_calls = calls_to(_clr_fetch, "looks_challenged")
    check("G30 fetch() tests the RESPONSE with looks_challenged", bool(_lc_calls),
          "(without it the only check is the clock, which cannot see a revoked clearance)")

    # ON THE RESPONSE, not on the stored entry: the argument has to be what came back.
    _resp_names = {n.id for c in _lc_calls for n in ast.walk(c) if isinstance(n, ast.Name)}
    _assigned = {t.id for n in ast.walk(_clr_fetch) if isinstance(n, ast.Assign)
                 for t in ast.walk(n) if isinstance(t, ast.Name)}
    check("G30 …passing values produced by the request itself",
          bool(_resp_names & _assigned),
          f"(arguments {sorted(_resp_names)}) — a looks_challenged() call fed anything other than "
          f"the response is a clock in disguise")

    # AFTER the request, which is the only order in which it can mean anything.
    _req_i = stmt_index_containing(
        _clr_fetch.body, lambda n: isinstance(n, ast.Call)
        and any(kw.arg == "impersonate" for kw in n.keywords))
    _lc_i = stmt_index_containing(
        _clr_fetch.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id == "looks_challenged")
    check("G30 …and it runs AFTER the request, not before it",
          _req_i is not None and _lc_i is not None and _req_i < _lc_i,
          f"(request at stmt {_req_i}, check at stmt {_lc_i})")

    # THE CONSEQUENCE. Detecting a re-challenge and keeping the clearance anyway is the same bug
    # with an extra step.
    _lc_ifs = [n for n in ast.walk(_clr_fetch) if isinstance(n, ast.If)
               and any(isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
                       and c.func.id == "looks_challenged" for c in ast.walk(n.test))]
    _forgets = [c for n in _lc_ifs for c in calls_to(n, "forget")]
    check("G30 a re-challenge FORGETS the clearance, handing the domain back to the browser",
          bool(_forgets), "(kept, the cheap tier replays a dead cookie for the rest of the TTL and "
                          "every page of that domain silently becomes a browser page)")
    _rets = [r for n in _lc_ifs for r in ast.walk(n) if isinstance(r, ast.Return)]
    check("G30 …and that branch returns (None, None), never the challenge body",
          any(isinstance(r.value, ast.Tuple) and len(r.value.elts) == 2
              and all(isinstance(e, ast.Constant) and e.value is None for e in r.value.elts)
              for r in _rets),
          f"({[ast.unparse(r) for r in _rets]}) — G27 measures this; here it is pinned structurally")

# ── AND MEASURED, because the AST cannot show that forget() reaches the STORE.
if CLR is None or not CLR.CLEARANCE_ENABLED:
    skip("G30 a re-challenged domain really is dropped", "module unavailable or the knob is disabled")
else:
    # ⚠️ BOTH ARMS, AND have() IS READ INSIDE THE FAKE-TRANSPORT WINDOW. have() consults available(),
    #    which is False for every domain on a box without curl_cffi — so a lone "have() is False
    #    after a challenge" would pass on a module that never forgets anything. The healthy arm is
    #    the control: same code path, same window, clearance SURVIVES.
    CLR.reset()
    CLR.remember("https://live.example.com/x", dict(_MIXED_JAR), _UA131)
    _r_ok, _c_ok, _have_ok = _fetch_via("https://live.example.com/reviews?page=2", _HEALTHY, 200)
    check("G30 (control) a HEALTHY response leaves the clearance in place", _have_ok is True,
          f"(have()={_have_ok!r} after a 200) — if a good page dropped the clearance, every page "
          f"would pay for a browser and the check below would prove nothing")

    CLR.reset()
    CLR.remember("https://dead.example.com/x", dict(_MIXED_JAR), _UA131)
    _r_no, _c_no, _have_no = _fetch_via("https://dead.example.com/reviews?page=2", _WALL, 200)
    check("G30 a re-challenged domain is dropped from the store", _have_no is False,
          f"(have()={_have_no!r} after an interstitial) — measured inside the transport window, "
          f"where have() can be true at all")
    check("G30 …and it is gone from the store entirely, not merely marked",
          CLR.stats()["domains"] == 0, f"(stats={CLR.stats()})")

    # THE TTL IS AN OPTIMISTIC BOUND, and the module says so — asserted so a future "just trust the
    # clock" simplification has to argue with a red gate. Executed against an EMPTY environment,
    # which is the state of a freshly provisioned box.
    _ttl_assign = next((n for n in CLR_AST.body if isinstance(n, ast.Assign)
                        and any(isinstance(t, ast.Name) and t.id == "CLEARANCE_TTL_SEC"
                                for t in n.targets)), None)
    if _ttl_assign is None:
        skip("G30 the default TTL sits under Cloudflare's own 30-minute default",
             "CLEARANCE_TTL_SEC is not a module-level assignment")
    else:
        _ttl_ns = {"os": _EnvShim({}), "float": float}
        exec(compile(ast.Module(body=[_ttl_assign], type_ignores=[]), CLEARANCE_PATH, "exec"),
             _ttl_ns)
        _ttl = _ttl_ns.get("CLEARANCE_TTL_SEC")
        check("G30 the default TTL sits UNDER Cloudflare's 30-minute Challenge Passage default",
              isinstance(_ttl, (int, float)) and 0 < _ttl < 1800,
              f"(default {_ttl!r}s) — a TTL at or over the zone default guarantees a window in which "
              f"every cheap fetch is a wall, which only G30's response check would catch")
    CLR.reset()


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# PHASE 7 — DYNAMIC PAGINATION. Still offline: no network, NO BROWSER LAUNCH, no LLM.
#
# scraper_exhaust.py is pure Python plus JS strings — it imports asyncio/hashlib/os/time and nothing
# else — so unlike ai_web_scraper.py it is safe to import, and its LOOP can be run for real against a
# fake driver. That matters: the two properties this phase turns on (accumulate by identity;
# terminate) are behaviours, and no structural check can tell "recovers 50 of 50" from "recovers 8
# and stops", which is exactly the bug the module exists to avoid.
#
# ⚠️ THE FAKE DRIVER DISPATCHES ON THE MODULE'S OWN JS CONSTANTS (`if EXH._PROBE_JS in js`), never on
#    a copy of them or on a guessed order of calls. A copy would drift, and a gate testing a copy
#    proves the copy correct. It also means a renamed or rewritten blob shows up as a fake driver
#    that stops responding — loudly — rather than as a silently green simulation.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
try:
    import scraper_exhaust as EXH
    _EXH_ERR = ""
except Exception as e:                                                              # noqa: BLE001
    EXH, _EXH_ERR = None, f"{type(e).__name__}: {e}"

import asyncio as _aio7


def js_code(js):
    """A JS blob with its COMMENTS REMOVED, so a check reads what ships to the browser.

    ⚠️ THIS IS LOAD-BEARING, NOT TIDINESS. scraper_exhaust.py documents its design decisions inside
    the JS itself — `_SCROLL_JS` names react-window, `_XHR_JS` names the analytics vendors it
    filters, the module docstring names Reddit and Trustpilot in the sentence explaining that there
    are NO per-site rules. A scan of the raw text for "a site name" therefore goes red on the prose
    asserting the opposite. Measured: 'reddit' and 'trustpilot' both appear in this module's string
    constants, and neither is in a selector. Same failure class as CLAUDE.md §0h and G13's
    `"script" in "noscript"`.

    String literals are preserved (a regex or a selector may legitimately contain `//`), and `//` is
    not treated as a comment when it follows a colon, so `https://` inside a JS string survives.
    """
    out, i, n, quote = [], 0, len(js), None
    while i < n:
        c = js[i]
        if quote:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(js[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in "'\"`":
            quote = c
            out.append(c)
            i += 1
            continue
        if c == "/" and i + 1 < n and js[i + 1] == "/" and not (i and js[i - 1] == ":"):
            while i < n and js[i] != "\n":
                i += 1
            continue
        if c == "/" and i + 1 < n and js[i + 1] == "*":
            j = js.find("*/", i + 2)
            i = (j + 2) if j != -1 else n
            continue
        out.append(c)
        i += 1
    return "".join(out)


def js_blobs(tree):
    """{name: source} for every module-level `*_JS = "..."` — DERIVED, so a blob added tomorrow is
    scanned by G34/G35 without anyone remembering to list it here."""
    return {t.id: n.value.value for n in tree.body if isinstance(n, ast.Assign)
            for t in n.targets if isinstance(t, ast.Name) and t.id.endswith("_JS")
            and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str)}


def exh_assign(name):
    """The module-level `name = <expr>` in scraper_exhaust.py, so its DEFAULT can be executed
    against an empty environment — the state of a freshly provisioned box, and the configuration
    production actually runs. Reading the imported module's attribute instead would report whatever
    the operator happened to export into THIS shell."""
    for n in EXH_AST.body:
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name
                                             for t in n.targets):
            return n
    return None


def exh_default(name):
    a = exh_assign(name)
    if a is None:
        return None
    ns = {"os": _EnvShim({}), "float": float, "int": int}
    try:
        exec(compile(ast.Module(body=[a], type_ignores=[]), EXHAUST_PATH, "exec"), ns)
    except Exception:                                                               # noqa: BLE001
        return None
    return ns.get(name)


_EXH_BLOBS = js_blobs(EXH_AST)
_EXH_CODE = {k: js_code(v) for k, v in _EXH_BLOBS.items()}
_EXH_FUNCS = {n.name: n for n in EXH_AST.body
              if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}


class _ExhDriver:
    """A page, modelled. No browser, no network, no DOM — just the three answers the probe returns.

    Two shapes, because the two failure modes are opposite:
      · `window=None`  APPENDING list. Items accumulate in the DOM; node count grows with the set.
      · `window=N`     RECYCLER. Exactly N nodes exist forever and scrolling REWRITES their ids from
                       a `total`-entry backing array — react-window's actual behaviour, and the one
                       that defeats a count-based progress check.

    `max_live` records the largest number of ids ever present AT ONCE, which is what proves the
    recycler really recycled rather than quietly appending (in which case G32 would be measuring
    an appender and passing for the wrong reason).
    """

    # ⚠️ THE PAGE HAS A BOTTOM, AND IT MUST. Until this model had one, `_SCROLL_JS` returned True
    # unconditionally and `height` was the constant 5000 — so a scroll ALWAYS "moved" and the
    # document NEVER "grew". That makes travelling free and exhaustion unreachable, and it is why
    # this gate CERTIFIED the real termination bug: on the old code `G32 infinite_live` reported
    # all 40 items and `reason='exhausted'` while a real browser recovered 20 of 40. A model that
    # cannot express the failure cannot witness the fix either.
    ROW_H = 100          # px per rendered row
    VIEWPORT = 800       # px per scroll step, matching the viewport-stepping the real loop does

    def __init__(self, total, window=None, per_step=10, rendered=None,
                 control=None, productive_clicks=0, byte_size=50_000,
                 raises=None, probe_returns="dict", lose_probe_after=None, clock=None):
        self.total, self.window, self.per_step = total, window, per_step
        self.control, self.productive_clicks = control, productive_clicks
        self.rendered = (per_step if rendered is None else rendered) if window is None else None
        self.cursor = 0
        self.scroll_top = 0
        self.byte_size, self.raises = byte_size, raises
        self.probe_returns, self.lose_probe_after = probe_returns, lose_probe_after
        self.clock = clock
        self.clicks = self.scrolls = self.probes = 0
        self.max_live = 0

    def _doc_height(self):
        """A recycler reserves the height of the WHOLE virtual list; an appender only of what it
        has actually rendered — which is what lets an appending page grow as it loads."""
        rows = self.total if self.window is not None else min(self.rendered or 0, self.total)
        return max(self.VIEWPORT, rows * self.ROW_H)

    def _max_scroll(self):
        return max(0, self._doc_height() - self.VIEWPORT)

    def _ids(self):
        if self.window is not None:
            lo = self.cursor
            return [f"id{i}" for i in range(lo, min(lo + self.window, self.total))]
        return [f"id{i}" for i in range(min(self.rendered, self.total))]

    async def execute_script(self, js):
        if self.clock is not None:
            self.clock.t += 30.0                    # every driver round-trip costs 30 fake seconds
        if self.raises is not None:
            raise self.raises
        if EXH is not None and EXH._PROBE_JS in js:
            self.probes += 1
            if self.probe_returns != "dict":
                return self.probe_returns
            if self.lose_probe_after is not None and self.probes > self.lose_probe_after:
                return "the page navigated away"     # a non-dict: `probe_lost`
            ids = self._ids()
            self.max_live = max(self.max_live, len(ids))
            more = bool(self.control) and (self.control == "sticky"
                                           or self.clicks < self.productive_clicks)
            return {"ids": ids, "hasMore": more, "height": self._doc_height(),
                    "bytes": self.byte_size}
        if EXH is not None and EXH._CLICK_JS in js:
            self.clicks += 1
            if self.control == "sticky":
                return True                          # the button works and appends NOTHING
            if self.clicks <= self.productive_clicks:
                self.rendered = min(self.rendered + self.per_step, self.total)
                return True
            return False
        if EXH is not None and EXH._SCROLL_JS in js:
            self.scrolls += 1
            # A scroll advances by one viewport and STOPS at the bottom. The return value is
            # whether the scroller actually moved — the real `_SCROLL_JS` reports exactly this, and
            # the termination rule reads it as "still travelling". Returning True unconditionally
            # (what this model used to do) makes travelling free and exhaustion unreachable.
            before = self.scroll_top
            self.scroll_top = min(self.scroll_top + self.VIEWPORT, self._max_scroll())
            if self.window is not None:
                # A real recycler derives its window from the SCROLL POSITION, so reaching the
                # bottom and having seen every row are the same event. Advancing the cursor
                # independently of the scroll would let the list bottom out with rows unseen —
                # which would be a bug in the model, not in the loop.
                self.cursor = min(int(self.scroll_top // self.ROW_H),
                                  max(self.total - self.window, 0))
            elif before != self.scroll_top or self.rendered < self.total:
                # An appending page lazy-loads the next batch as you reach the end of what it has,
                # which in turn grows the document and makes the next scroll possible.
                self.rendered = min(self.rendered + self.per_step, self.total)
            return before != self.scroll_top
        return None


class _EndlessDriver(_ExhDriver):
    """Never exhausts: every probe invents ids nobody has seen. Reaches the budget caps without
    touching a budget — the caps must bind on their own, not because a knob was lowered for them."""

    def __init__(self, per_probe=5, **kw):
        super().__init__(total=0, **kw)
        self.per_probe = per_probe

    def _ids(self):
        return [f"u{self.probes}_{i}" for i in range(self.per_probe)]


class _FakeClock:
    """Stands in for the module's `time`. Lets `wall_clock` be reached against the REAL 45-second
    constant in milliseconds of wall time — lowering EXHAUST_MAX_SEC instead would prove the branch
    fires under a configuration nothing runs."""

    def __init__(self, t=1_000.0):
        self.t = t

    def time(self):
        return self.t


def run_exhaust(driver, fn=None, clock=None, enabled=None):
    """Run the REAL exhaust() (or a mutated copy) with the settle SLEEP zeroed.

    ⚠️ ONLY THE SLEEP. `EXHAUST_SETTLE_MS` is a WAIT, not a rule — zeroing it changes wall-clock and
    nothing else, and a gate that idled 0.6s per step would take a minute to prove a set union.
    Every budget that DECIDES anything (MAX_STEPS, STABLE_ROUNDS, MAX_ITEMS, MAX_HTML_MB,
    MAX_SEC) is left exactly as shipped, which is why G33 reaches `wall_clock` with a fake clock
    rather than a small number.
    """
    saved = (EXH.EXHAUST_SETTLE_MS, EXH.time, EXH.EXHAUST_ENABLED)
    EXH.EXHAUST_SETTLE_MS = 0
    if clock is not None:
        EXH.time = clock
    if enabled is not None:
        EXH.EXHAUST_ENABLED = enabled
    try:
        return _aio7.run((fn or EXH.exhaust)(driver))
    except Exception as exc:                                                        # noqa: BLE001
        return {"__raised__": f"{type(exc).__name__}: {exc}"}
    finally:
        EXH.EXHAUST_SETTLE_MS, EXH.time, EXH.EXHAUST_ENABLED = saved


def fx_dynamic(name):
    """The frozen `dynamic` contract for a fixture, or {}. EXPECTATIONS COME FROM loader.py — a
    second copy of "virtualised_live holds 50 items in 8 nodes" would rot apart from the first, and
    both halves would keep passing while describing different corpora."""
    if FX is None:
        return {}
    return (FX.FIXTURES.get(name) or {}).get("dynamic") or {}


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G31 the exhaust runs while the driver is ALIVE — placement IS the fix")

# WHY PLACEMENT IS THE WHOLE FEATURE. `scrape()` returns an HTML STRING. `process_html` is where a
# page is finally classified as load_more or infinite_scroll — and by then the browser has left, so
# for the entire life of this scraper those two kinds were correctly DETECTED and then reported as
# "cannot follow automatically". A next_page href survives the trip because it is just text; a click
# or a scroll needs a live page. Anywhere later than here and this module is an elaborate no-op.
_EXH_ALIAS = ""
for _n in ast.walk(SCRAPER_AST):
    if isinstance(_n, ast.Import):
        for _a in _n.names:
            if _a.name == "scraper_exhaust":
                _EXH_ALIAS = _a.asname or _a.name
check("G31 ai_web_scraper imports scraper_exhaust", bool(_EXH_ALIAS),
      f"(alias {_EXH_ALIAS!r})")

# WHICH function owns the exhaust call is deliberately NOT hardcoded. The tier stack (consent →
# exhaust → discovery → clearance harvest) was extracted into a SHARED helper so that `scrape()` and
# `bypass_and_extract()` cannot drift apart — a defect that had already recurred four times, and
# which `tools/verify_tier_parity.py` now gates. A check keyed to the literal name "scrape" went RED
# on that refactor with the code entirely correct, which is the stale-instrument failure this file
# records for G2. So resolve the owner from the CODE and then assert the property that actually
# matters: it is reachable from `scrape()`, i.e. it runs while the driver is alive.
_scrape_fn = find_def(SCRAPER_AST, "scrape")


def _owner_of_exhaust():
    """(function node, name) that calls <alias>.exhaust(...), or (None, "")."""
    if not _EXH_ALIAS:
        return None, ""
    for _f in ast.walk(SCRAPER_AST):
        if not isinstance(_f, (ast.AsyncFunctionDef, ast.FunctionDef)):
            continue
        for _c in attr_calls(_f, "exhaust"):
            if isinstance(_c.func.value, ast.Name) and _c.func.value.id == _EXH_ALIAS:
                return _f, _f.name
    return None, ""


_scr7, _EX_OWNER = _owner_of_exhaust()
_ex_calls = [c for c in attr_calls(_scr7, "exhaust")
             if isinstance(c.func.value, ast.Name) and c.func.value.id == _EXH_ALIAS] \
    if _scr7 is not None else []
check("G31 the fetch path calls it", bool(_ex_calls),
      f"(owner={_EX_OWNER or 'NONE'}) — defined but never called is the quietest possible way "
      f"for a whole phase to be a no-op")

# …and the owner must be scrape() itself or something scrape() calls. Without this, moving the
# exhaust into a function nobody invokes would still satisfy the check above.
_reachable = False
if _scrape_fn is not None and _EX_OWNER:
    if _EX_OWNER == "scrape":
        _reachable = True
    else:
        for _n in ast.walk(_scrape_fn):
            if isinstance(_n, ast.Call):
                _f = _n.func
                _nm = _f.id if isinstance(_f, ast.Name) else getattr(_f, "attr", None)
                if _nm == _EX_OWNER:
                    _reachable = True
check("G31 …and that owner is reachable from scrape()", _reachable,
      f"(owner={_EX_OWNER or 'NONE'}) — a tier in a function nobody calls is a no-op that still "
      f"reads as wired")

if _scr7 is not None and _ex_calls:
    _ex_call = _ex_calls[0]
    _sp = parent_map(_scr7)

    # ── AWAITED. `exhaust` is `async def`, so an un-awaited call builds a coroutine, executes NOTHING
    #    and emits "coroutine was never awaited" to stderr — where a detached scrape's output is not
    #    read. The receipt would then be a coroutine object, `_ex.get(...)` would raise, and the
    #    surrounding code would carry on with the pre-exhaust html.
    check("G31 …and AWAITS it", isinstance(_sp.get(_ex_call), ast.Await),
          "(un-awaited it runs nothing and only warns on stderr)")

    # ── ON THE LIVE DRIVER. `_own_drivers` is derived in G22 from `await _get_driver()`, so this is
    #    the same object ai_web_scraper drives everywhere else, not a name that merely reads right.
    _arg0 = _ex_call.args[0] if _ex_call.args else None
    check("G31 …handing it the driver bound from `await _get_driver()`",
          isinstance(_arg0, ast.Name) and _arg0.id in _own_drivers,
          f"(first argument {ast.unparse(_arg0) if _arg0 is not None else '<none>'}; "
          f"drivers {sorted(_own_drivers)})")

    # ── ORDER, by statement index. Statements in a block execute in order, so an index comparison is
    #    a claim about CONTROL FLOW; a line number is not, and a substring is neither.
    _i_ex = stmt_index_containing(_scr7.body, lambda n: n is _ex_call)

    # The ordering invariant is "exhaust runs AFTER navigation and BEFORE the fetch path hands back
    # its HTML". Since the tier stack was extracted into a shared helper (so scrape() and
    # bypass_and_extract() cannot drift — see tools/verify_tier_parity.py), navigation now lives in
    # the CALLER. So measure the ordering in whichever function actually navigates, using the call
    # to the owner as the exhaust's position there. Comparing statement INDEXES is a claim about
    # control flow; a line number is not, and a substring is neither.
    _nav_of = lambda fn: stmt_index_containing(
        fn.body, lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        and n.func.attr == "get" and isinstance(n.func.value, ast.Name)
        and n.func.value.id in _own_drivers)
    if _nav_of(_scr7) is not None:
        _nav_fn, _nav_fn_name = _scr7, _EX_OWNER          # exhaust sits in the navigating function
        _i_pos = _i_ex
    else:
        _nav_fn, _nav_fn_name = _scrape_fn, "scrape"      # …or the caller navigates and delegates
        _i_pos = stmt_index_containing(
            _nav_fn.body, lambda n: isinstance(n, ast.Call)
            and (getattr(n.func, "id", None) == _EX_OWNER
                 or getattr(n.func, "attr", None) == _EX_OWNER)) if _nav_fn is not None else None
    _i_nav = _nav_of(_nav_fn) if _nav_fn is not None else None
    _ret_stmts = [(i, st) for i, st in enumerate(_nav_fn.body)
                  if isinstance(st, ast.Return) and isinstance(st.value, ast.Name)] \
        if _nav_fn is not None else []
    _i_ret, _ret_name = (_ret_stmts[-1][0], _ret_stmts[-1][1].value.id) if _ret_stmts else (None, "")
    print(f"      statement order in {_nav_fn_name}(): navigate={_i_nav}  "
          f"exhaust{'' if _nav_fn_name == _EX_OWNER else f' (via {_EX_OWNER})'}={_i_pos}  "
          f"return {_ret_name or '?'}={_i_ret}")

    check("G31 …AFTER navigation (there is nothing to exhaust before the page loads)",
          _i_nav is not None and _i_pos is not None and _i_nav < _i_pos,
          f"(navigate at stmt {_i_nav}, exhaust at stmt {_i_pos} of {_nav_fn_name}())")
    check(f"G31 …and BEFORE {_nav_fn_name}() returns, i.e. while the browser is still on the page",
          _i_pos is not None and _i_ret is not None and _i_pos < _i_ret,
          f"(exhaust at stmt {_i_pos}, `return {_ret_name}` at stmt {_i_ret}) — after the return "
          f"there is no live page, which is exactly why load_more was unfollowable for years")

    # ── THE RE-READ. Exhaustion grows the DOM under us. Handing back the string captured BEFORE it
    #    would discard every item the loop just loaded — with no error, no warning, and a run that
    #    looks byte-for-byte like a success.
    _ex_stmt = _scr7.body[_i_ex] if _i_ex is not None else None
    _blk = _ex_stmt.body if isinstance(_ex_stmt, ast.If) else (
        [_ex_stmt] if _ex_stmt is not None else [])
    _j_call = stmt_index_containing(_blk, lambda n: n is _ex_call)
    _j_read = stmt_index_containing(
        _blk, lambda n: isinstance(n, ast.Attribute) and n.attr == "page_source")
    check("G31 the html is RE-READ after the exhaust call",
          _j_call is not None and _j_read is not None and _j_call < _j_read,
          f"(call at stmt {_j_call}, re-read at stmt {_j_read} of the exhaust block) — without it "
          f"the caller keeps the pre-exhaust string and every loaded item is thrown away")

    # …into the SAME variable the function returns. A re-read into an unused local is a no-op that
    # reads as a fix. `_ret_name` is DERIVED from the return statement, never written down here.
    _reassign = [n for st in _blk for n in ast.walk(st) if isinstance(n, ast.Assign)
                 and any(isinstance(t, ast.Name) and t.id == _ret_name for t in n.targets)
                 and any(isinstance(x, ast.Attribute) and x.attr == "page_source"
                         for x in ast.walk(n.value))]
    check(f"G31 …into `{_ret_name or '?'}`, the variable scrape() actually returns", bool(_reassign),
          "(a re-read assigned somewhere else is a no-op wearing the shape of a fix)")

    # …gated on the receipt saying work was done. Re-reading unconditionally is harmless but
    # meaningless; the gate is what makes `steps` part of the contract rather than debug output.
    _recv = ""
    for _st in _blk:
        if isinstance(_st, ast.Assign) and any(_ex_call is n for n in ast.walk(_st)):
            _recv = next((t.id for t in _st.targets if isinstance(t, ast.Name)), "")
    _steps_ifs = [n for st in _blk for n in ast.walk(st) if isinstance(n, ast.If)
                  and any(isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute)
                          and c.func.attr == "get" and isinstance(c.func.value, ast.Name)
                          and c.func.value.id == _recv and call_arg_text(c) == "steps"
                          for c in ast.walk(n.test))]
    check("G31 …and gated on the receipt's `steps`, so the receipt is a contract not a log line",
          bool(_recv) and bool(_steps_ifs),
          f"(receipt {_recv!r}, guards {[ast.unparse(n.test) for n in _steps_ifs]})")

    # ── IT IS THE LAST READ. An earlier read exists (the adaptive content poll), so "last" is a real
    #    ordering claim rather than a property of there being only one.
    _read_stmts = [i for i, st in enumerate(_scr7.body)
                   if any(isinstance(n, ast.Attribute) and n.attr == "page_source"
                          for n in ast.walk(st))]
    # Non-vacuity is counted across the whole FETCH PATH, not one function: the adaptive content
    # poll lives in the navigating caller and the post-exhaust re-read lives in the shared tier
    # stack it delegates to. Counting only the owner would report "one read, nothing to order"
    # and turn a real ordering claim into a vacuous pass — the failure mode this section exists
    # to prevent, one level up.
    _path_fns = [_scr7] if _nav_fn is _scr7 else [f for f in (_nav_fn, _scr7) if f is not None]
    _path_reads = sum(1 for f in _path_fns for st in f.body
                      if any(isinstance(n, ast.Attribute) and n.attr == "page_source"
                             for n in ast.walk(st)))
    check("G31 (non-vacuity) the fetch path reads page_source more than once", _path_reads >= 2,
          f"(reads across {[f.name for f in _path_fns]} = {_path_reads}; owner reads at stmt "
          f"{_read_stmts}) — with a single read there is no 'last' to assert")
    check("G31 …and the exhaust block holds the LAST of them",
          bool(_read_stmts) and _i_ex is not None and max(_read_stmts) == _i_ex,
          f"(reads at stmt {_read_stmts}, exhaust at stmt {_i_ex}) — a later read would overwrite "
          f"the exhausted DOM with whatever came after it")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G32 progress is measured by IDENTITY, never by node count")

# THE MEASURED BUG, in the module's own words: a virtualised list keeps ~8 row elements alive for the
# whole life of the page and scrolling REWRITES them from a 50-entry backing array. The node count
# therefore never grows. A "did the count increase?" check reports exhaustion after ONE step, and
# reading once at the end returns the last window — 8 items of 50, no error anywhere, run reported
# complete. Both halves of the fix are asserted: the loop must accumulate identities in a SET, and
# the termination test must read that set rather than the current round's probe.
_exh_fn = _EXH_FUNCS.get("exhaust")
check("G32 scraper_exhaust.exhaust is a module-level async function",
      isinstance(_exh_fn, ast.AsyncFunctionDef), f"({type(_exh_fn).__name__ if _exh_fn else None})")

if _exh_fn is None:
    skip("G32 the identity contract", "exhaust() not found at module scope")
else:
    # The accumulator and the per-round probe are DERIVED, so the checks below survive a rename and
    # break on a change of MEANING — which is the only thing worth breaking on.
    _acc = next((t.id for n in ast.walk(_exh_fn)
                 for t in (n.targets if isinstance(n, ast.Assign) else
                           [n.target] if isinstance(n, ast.AnnAssign) else [])
                 if isinstance(t, ast.Name)
                 and isinstance(getattr(n, "value", None), ast.Call)
                 and isinstance(n.value.func, ast.Name) and n.value.func.id == "set"), "")
    _probe_var = next((t.id for n in ast.walk(_exh_fn) if isinstance(n, ast.Assign)
                       and isinstance(n.value, ast.Await)
                       and isinstance(n.value.value, ast.Call)
                       and isinstance(n.value.value.func, ast.Attribute)
                       and n.value.value.func.attr == "execute_script"
                       for t in n.targets if isinstance(t, ast.Name)), "")
    print(f"      accumulator={_acc!r}  per-round probe={_probe_var!r}")
    check("G32 the loop accumulates into a SET (so a re-seen identity collapses)", bool(_acc),
          "(a list would grow on every recycle and report progress forever)")

    _updates = [c for c in attr_calls(_exh_fn, "update")
                if isinstance(c.func.value, ast.Name) and c.func.value.id == _acc]
    _ids_fed = [c for c in _updates
                if any(isinstance(g, ast.Call) and isinstance(g.func, ast.Attribute)
                       and g.func.attr == "get" and call_arg_text(g) == "ids"
                       for g in ast.walk(c))]
    check("G32 …fed from the probe's per-item `ids`", bool(_ids_fed),
          f"({len(_updates)} update(s) on {_acc!r}, {len(_ids_fed)} carrying `ids`)")

    # THE TERMINATION TEST, found by what it DOES (bumps the no-progress counter) rather than by a
    # variable name. Its operands must come from the accumulator; the moment the current round's
    # probe appears in it, the check is counting nodes again.
    # ⚠️ EITHER POLARITY. The rule may be written as `if <no progress>: stable += 1` OR as
    # `if <progressed>: stable = 0  else: stable += 1` — the second is what the evidence-based rule
    # actually uses, and looking only in `body` reported a correct loop as having no termination
    # test at all. What matters is that SOME branch of a conditional bumps the counter, not which
    # side of the conditional the author put it on.
    _term = None
    for _n in ast.walk(_exh_fn):
        if isinstance(_n, ast.If) and any(isinstance(s, ast.AugAssign)
                                          for s in (list(_n.body) + list(_n.orelse))):
            _term = _n
            break
    check("G32 there is a no-progress test that bumps a stability counter", _term is not None)
    if _term is not None:
        print(f"      termination test: {ast.unparse(_term.test)}")
        _tnames = {n.id for n in ast.walk(_term.test) if isinstance(n, ast.Name)}
        _lens = [n for n in ast.walk(_term.test) if isinstance(n, ast.Call)
                 and isinstance(n.func, ast.Name) and n.func.id == "len"]
        check("G32 …comparing the SIZE OF THE ACCUMULATED SET across rounds",
              _acc in _tnames and bool(_lens),
              f"(names in the test: {sorted(_tnames)})")
        check("G32 …and NEVER the current round's node count",
              bool(_probe_var) and _probe_var not in _tnames,
              f"(names in the test: {sorted(_tnames)}) — `len({_probe_var}['ids'])` is the node "
              f"count, which on a recycler is constant and reports exhaustion after one step")
        # The other operand has to be the PREVIOUS round's size, i.e. also derived from the set.
        _prev = sorted(_tnames - {_acc, "len"})
        _prev_ok = [v for v in _prev
                    if any(isinstance(n, ast.Assign)
                           and any(isinstance(t, ast.Name) and t.id == v for t in n.targets)
                           and any(isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
                                   and c.func.id == "len"
                                   and any(isinstance(x, ast.Name) and x.id == _acc
                                           for x in ast.walk(c))
                                   for c in ast.walk(n.value))
                           for n in ast.walk(_exh_fn))]
        check("G32 …against a snapshot of that same set taken before the round",
              not _prev or bool(_prev_ok),
              f"(other operand(s) {_prev}, of which {_prev_ok} were assigned from len({_acc}))")

# ── BEHAVIOUR. Everything above is shape; this is the claim. Contracts read from loader.py's frozen
#    `dynamic` table, never retyped here.
if EXH is None:
    skip("G32 the loop against a real recycler", f"scraper_exhaust did not import ({_EXH_ERR})")
elif not EXH.EXHAUST_ENABLED:
    skip("G32 the loop against a real recycler",
         "SCRAPER_EXHAUST is disabled in this environment, so exhaust() returns immediately and "
         "every assertion below would pass by measuring a feature that never ran")
else:
    _vd = fx_dynamic("virtualised_live")
    _v_total, _v_live = _vd.get("unique_ids_total"), _vd.get("max_live_nodes")
    if not _v_total or not _v_live:
        skip("G32 the loop against a real recycler",
             f"virtualised_live declares no dynamic contract ({_FX_ERR or 'no `dynamic` key'}) — "
             f"the expectation must come from loader.py, not from this file")
    else:
        print(f"      virtualised_live (loader.py): {_v_total} unique ids living in "
              f"{_v_live} DOM nodes")
        _rec = _ExhDriver(total=_v_total, window=_v_live)
        _r = run_exhaust(_rec)
        check("G32 (setup) the fake really did RECYCLE, never append",
              _rec.max_live == _v_live and _rec.scrolls > 1,
              f"(largest window ever live {_rec.max_live}, {_rec.scrolls} scroll(s)) — if the node "
              f"count grew, this would be measuring an appender and passing for the wrong reason")
        check(f"G32 the loop recovers all {_v_total} identities from {_v_live} live nodes",
              _r.get("items_seen") == _v_total,
              f"(recovered {_r.get('items_seen')}, receipt {_r})")
        check("G32 …and stops on `exhausted`, not on a budget", _r.get("reason") == "exhausted"
              and _r.get("capped") is False, f"(reason {_r.get('reason')!r})")

        # ── NON-VACUITY, by MUTATING THE REAL FUNCTION. Clearing the accumulator before each update
        #    gives it exactly node-count semantics — it then holds only the current window. If the
        #    set is what does the work this collapses to the window size; if it collapses anyway,
        #    every check above was measuring something else. This is the G12 pattern.
        import copy as _copy7

        class _CountBlind(ast.NodeTransformer):
            def __init__(self):
                self.n = 0

            def visit_Expr(self, node):
                c = node.value
                if (isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute)
                        and c.func.attr == "update" and isinstance(c.func.value, ast.Name)
                        and c.func.value.id == _acc):
                    self.n += 1
                    return [ast.Expr(value=ast.Call(
                        func=ast.Attribute(value=ast.Name(id=_acc, ctx=ast.Load()),
                                           attr="clear", ctx=ast.Load()),
                        args=[], keywords=[])), node]
                return node

        _tf = _CountBlind()
        _mut_exh = ast.fix_missing_locations(_tf.visit(_copy7.deepcopy(_exh_fn))) if _exh_fn else None
        check("G32 (setup) the accumulator is updated in the loop at all", _tf.n >= 1,
              "(if it is not, the mutation below proves nothing)")
        if _mut_exh is not None and _tf.n:
            _mns = dict(vars(EXH))
            exec(compile(ast.Module(body=[_mut_exh], type_ignores=[]), EXHAUST_PATH, "exec"), _mns)
            _rec2 = _ExhDriver(total=_v_total, window=_v_live)
            _rm = run_exhaust(_rec2, fn=_mns["exhaust"])
            check("G32 …and made count-blind it collapses to exactly the window "
                  f"({_v_live} of {_v_total})",
                  _rm.get("items_seen") == _v_live,
                  f"(count-blind recovered {_rm.get('items_seen')}) — this is the measured bug the "
                  f"module's docstring records, reproduced here on demand")

    # ── THE OTHER THREE SHAPES, each from its own frozen contract.
    for _fx, _kind, _why in (
            ("loadmore_live", "load_more",
             "a button that appends and is then REMOVED — the ordinary modern list"),
            ("infinite_live", "infinite_scroll",
             "an IntersectionObserver sentinel: no button and no link exists at any point")):
        _d = fx_dynamic(_fx)
        if not _d.get("unique_ids_total"):
            skip(f"G32 {_fx}", "no dynamic contract in loader.py")
            continue
        _drv = _ExhDriver(total=_d["unique_ids_total"], per_step=10,
                          rendered=_d.get("dom_at_load") or 10,
                          control=("button" if _kind == "load_more" else None),
                          productive_clicks=(_d.get("productive_rounds") or 0)
                          if _kind == "load_more" else 0)
        _r = run_exhaust(_drv)
        check(f"G32 {_fx} → all {_d['unique_ids_total']} items  ({_why})",
              _r.get("items_seen") == _d["unique_ids_total"], f"({_r})")
        check(f"G32 …and is classified {_kind!r}", _r.get("kind") == _kind,
              f"(got {_r.get('kind')!r})")

    # ── THE TERMINATION FIXTURE, which is the one that proves the loop can STOP. The collection is
    #    complete, the control is STILL THERE, and clicking appends nothing. A loop that waits for
    #    the button to disappear spins here until the step cap; only a loop that stops when a round
    #    produced no NEW identity terminates.
    _te = fx_dynamic("loadmore_exhausted")
    if not _te.get("unique_ids_total"):
        skip("G32 loadmore_exhausted", "no dynamic contract in loader.py")
    else:
        _stuck = _ExhDriver(total=_te["unique_ids_total"], per_step=0,
                            rendered=_te["unique_ids_total"], control="sticky")
        _r = run_exhaust(_stuck)
        check("G32 a control that never goes away still TERMINATES",
              _r.get("reason") == "exhausted" and _r.get("capped") is False,
              f"({_r}) — every other fixture proves the loop can go; this one proves it can stop")
        check(f"G32 …after {EXH.EXHAUST_STABLE_ROUNDS} unproductive rounds, not at the step cap",
              _r.get("steps") == EXH.EXHAUST_STABLE_ROUNDS,
              f"(took {_r.get('steps')} step(s) of a possible {EXH.EXHAUST_MAX_STEPS}) — a "
              f"button-disappearance test would have burned all {EXH.EXHAUST_MAX_STEPS}")
        check("G32 …having still collected the complete list",
              _r.get("items_seen") == _te["unique_ids_total"],
              f"({_r.get('items_seen')} of {_te['unique_ids_total']})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G33 every cap declares itself, and the budgets nest")

# A LOOP THAT STOPS EARLY AND SAYS "exhausted" IS THE WORST OUTCOME AVAILABLE. The caller writes the
# page, the run reports success, and the missing half of the list is invisible — the §0bb theme
# exactly. So the receipt has to carry three distinguishable states: COMPLETE (`exhausted`),
# TRUNCATED BY A BUDGET (`capped` True, reason names which), and FAILED (a fault, reason names it).
#
# ⚠️ THE VOCABULARY IS WRITTEN DOWN HERE, NOT DERIVED. G11 derives the scraper's sentiment enum on
#    purpose — a value dropped from it is drift worth catching. This is the opposite case: a NEW
#    stopping reason that nobody classified as complete-or-truncated is precisely the regression, and
#    a derived list would agree with it and stay green. Adding a reason must cost one line here.
_EXH_REASONS = {
    "disabled":          False,   # the feature is off; nothing was attempted
    "probe_unavailable": False,   # FAULT — the page never answered
    "probe_lost":        False,   # FAULT — it stopped answering mid-loop
    "wall_clock":        True,    # CAP
    "item_cap":          True,    # CAP
    "dom_size_cap":      True,    # CAP
    "step_cap":          True,    # CAP
    "exhausted":         False,   # COMPLETE — the only reason that means "all of it"
}

if _exh_fn is None:
    skip("G33 the reason vocabulary", "exhaust() not found at module scope")
else:
    _src_reasons = set()
    for _n in ast.walk(_exh_fn):
        if not (isinstance(_n, ast.Assign) and len(_n.targets) == 1
                and isinstance(_n.targets[0], ast.Subscript)
                and isinstance(_n.targets[0].slice, ast.Constant)
                and _n.targets[0].slice.value == "reason"):
            continue
        if isinstance(_n.value, ast.Constant):
            _src_reasons.add(_n.value.value)
        elif isinstance(_n.value, ast.JoinedStr):
            _src_reasons.add(joined_text(_n.value) + "<type>")
    _src_reasons |= {"disabled"}          # the initial receipt's value, not an assignment
    print(f"      reasons the source can emit: {sorted(_src_reasons)}")
    _undeclared = sorted(_src_reasons - set(_EXH_REASONS) - {"error:<type>"})
    check("G33 every reason the source emits is one this gate has classified", not _undeclared,
          f"(unclassified: {_undeclared}) — a new stopping reason must be declared complete, "
          f"capped or faulty HERE, because nothing downstream can infer which it is")
    _unreachable = sorted(set(_EXH_REASONS) - _src_reasons)
    check("G33 …and every reason this gate declares is still reachable in the source",
          not _unreachable, f"(declared but never emitted: {_unreachable})")
    check("G33 …plus the dynamic error:<Type> family", "error:<type>" in _src_reasons,
          "(a fault must name its exception type; 'something went wrong' is not a receipt)")

if EXH is None:
    skip("G33 the caps, reached for real", f"scraper_exhaust did not import ({_EXH_ERR})")
else:
    _CAP_CASES = (
        ("step_cap", "a list that never runs out", lambda: (_EndlessDriver(), {})),
        ("item_cap", f"more than SCRAPER_EXHAUST_MAX_ITEMS ({EXH.EXHAUST_MAX_ITEMS}) identities",
         lambda: (_EndlessDriver(per_probe=300), {})),
        ("dom_size_cap", f"a DOM past {EXH.EXHAUST_MAX_HTML_MB} MB",
         lambda: (_EndlessDriver(byte_size=int((EXH.EXHAUST_MAX_HTML_MB + 1) * 1024 * 1024)), {})),
        # ⚠️ THE REAL 45s CONSTANT, reached in milliseconds. A fake clock over the module's `time`
        #    handle is the only way to prove the SHIPPED budget binds — lowering EXHAUST_MAX_SEC
        #    would prove the branch fires under a configuration nothing runs.
        ("wall_clock", f"{EXH.EXHAUST_MAX_SEC:.0f}s of wall clock, on a fake clock",
         lambda: (lambda c: (_EndlessDriver(clock=c), {"clock": c}))(_FakeClock())),
        ("probe_unavailable", "a page that never answers the probe",
         lambda: (_ExhDriver(total=0, probe_returns=None), {})),
        ("probe_lost", "a page that stops answering mid-loop",
         lambda: (_EndlessDriver(lose_probe_after=2), {})),
        ("error:RuntimeError", "a driver that raises",
         lambda: (_ExhDriver(total=0, raises=RuntimeError("page gone")), {})),
        ("disabled", "SCRAPER_EXHAUST=0",
         lambda: (_EndlessDriver(), {"enabled": False})),
    )
    _shapes, _receipts = set(), {}
    for _want_reason, _label, _mk in _CAP_CASES:
        _drv, _kw = _mk()
        _r = run_exhaust(_drv, **_kw)
        _receipts[_want_reason] = _r
        _shapes.add(tuple(sorted(_r)))
        check(f"G33 {_label} → reason={_want_reason!r}", _r.get("reason") == _want_reason,
              f"(receipt {_r})")
        _want_capped = _EXH_REASONS.get(_want_reason, False)
        check(f"G33 …declaring capped={_want_capped}", _r.get("capped") is _want_capped,
              f"(got {_r.get('capped')!r}) — " + ("a truncated list that does not say so is read "
                                                  "downstream as a complete one"
                                                  if _want_capped else
                                                  "claiming a cap here would send a complete list "
                                                  "back for more"))
    # THE DISTINGUISHING PROPERTY, stated as one comparison rather than eight.
    _caps = {k for k, v in _EXH_REASONS.items() if v}
    check("G33 `exhausted` is the ONLY outcome that means complete",
          all(_receipts[k].get("capped") is True for k in _caps if k in _receipts)
          and _receipts.get("exhausted", {"capped": False}).get("capped") is False,
          f"(capped flags: { {k: v.get('capped') for k, v in _receipts.items()} })")

    # ⚠️ MEASURED AND PINNED RATHER THAN FAILED, the way G14 pins the bestRating ladder. A FAULT
    #    (probe_unavailable / probe_lost / error:*) leaves `capped` False, so a consumer reading only
    #    that flag would treat a page whose probe died as fully exhausted. It is not wrong — a fault
    #    is not a budget — but it means `reason` is load-bearing and `capped` alone is not a
    #    completeness signal. Pinned in both directions so a change to either is caught here.
    _faults = {k: v.get("capped") for k, v in _receipts.items()
               if k.startswith("error:") or k.startswith("probe_")}
    check("G33 (measured) a FAULT reports capped=False, so `reason` is the completeness signal",
          all(v is False for v in _faults.values()),
          f"({_faults}) — reading `capped` alone treats a dead probe as a finished list; the three "
          f"states live in `reason`")

    # A RECEIPT WITH A MISSING KEY is how `_ex.get('steps')` at the call site silently becomes None.
    check("G33 every outcome returns the SAME receipt shape", len(_shapes) == 1,
          f"(shapes seen: {sorted(_shapes)})")
    check("G33 …and it carries ran/steps/items_seen/reason/kind/capped",
          _shapes and {"ran", "steps", "items_seen", "reason", "kind", "capped"} <= set(
              next(iter(_shapes))),
          f"({sorted(next(iter(_shapes))) if _shapes else []})")

# ── THE NESTING. Three budgets govern one operation, and this codebase has shipped the inner-cap-
#    smaller-than-the-outer-budget defect five times (CLAUDE.md §0ba/§0bb/§0bc) — every time
#    silently, by discarding finished work or producing a plausible zero. Read as DEFAULTS against an
#    empty environment, which is the state of a freshly provisioned box.
_steps_d = exh_default("EXHAUST_MAX_STEPS")
_settle_d = exh_default("EXHAUST_SETTLE_MS")
_sec_d = exh_default("EXHAUST_MAX_SEC")
_run_assign = module_assign("SCRAPER_MAX_RUN_SECONDS")
_run_d = None
if _run_assign is not None:
    _rns = {"os": _EnvShim({}), "int": int}
    exec(compile(ast.Module(body=[_run_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _rns)
    _run_d = _rns.get("SCRAPER_MAX_RUN_SECONDS")
check("G33 the exhaust budgets are module-level knobs",
      None not in (_steps_d, _settle_d, _sec_d),
      f"(steps={_steps_d!r}, settle={_settle_d!r}ms, wall={_sec_d!r}s)")
if None not in (_steps_d, _settle_d, _sec_d):
    _inner = _steps_d * (_settle_d / 1000.0)
    print(f"      budgets: {_steps_d} steps x {_settle_d / 1000.0:.1f}s settle = {_inner:.0f}s  "
          f"⊂ {_sec_d:.0f}s per page  ⊂ {_run_d}s per run")
    check("G33 the step budget FITS inside the per-page wall clock", _inner <= _sec_d,
          f"({_inner:.0f}s of stepping inside a {_sec_d:.0f}s clock) — over it, the step budget is "
          f"unreachable and 'why did it only scroll 8 times?' is an afternoon")
    check("G33 …and the per-page clock fits inside the run budget",
          _run_d is not None and _sec_d < _run_d,
          f"(page {_sec_d:.0f}s vs run {_run_d}s) — the run clock is only consulted BETWEEN pages, "
          f"so one page can overrun it by at most the exhaust budget; that must be small")

# …and an operator override that INVERTS the inner pair has to be announced, not silently absorbed.
_nest_ifs = [n for n in EXH_AST.body if isinstance(n, ast.If)
             and {"EXHAUST_MAX_STEPS", "EXHAUST_MAX_SEC"} <= {
                 x.id for x in ast.walk(n.test) if isinstance(x, ast.Name)}]
check("G33 the module CHECKS that nesting at import", bool(_nest_ifs),
      "(a silently unreachable step budget is the same defect class, one configuration away)")
check("G33 …and says so out loud when an override inverts it",
      bool(_nest_ifs) and any(isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
                              and c.func.id == "print"
                              for n in _nest_ifs for c in ast.walk(n)),
      "(assert-and-continue is right here — the clock genuinely wins — but silence is not)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G34 the control finder is GENERIC — accessible name, never a class name")

# A class name is a per-site rule wearing a general shape: `.load-more-btn` works on one site until
# its next redesign, and every site needs its own. An ACCESSIBLE NAME is what the control says to a
# human, which is the one thing every implementation of "load more" has in common.
_probe_js = _EXH_CODE.get("_PROBE_JS", "")
check("G34 the probe JS is present", bool(_probe_js), f"(blobs: {sorted(_EXH_BLOBS)})")

if not _probe_js:
    skip("G34 the control finder", "_PROBE_JS not found at module scope")
else:
    # ── THE CANDIDATE SET. Split on commas, never substring-searched: `"button" in "…[role=button]…"`
    #    is true for a selector that no longer contains a bare `button` at all — the §0h/G13 trap.
    _sels = re.findall(r"querySelectorAll\(\s*['\"]([^'\"]+)['\"]\s*\)", _probe_js)
    _ctrl_sel = next((s for s in _sels if "button" in s or "onclick" in s), "")
    _tokens = {t.strip() for t in _ctrl_sel.split(",") if t.strip()}
    print(f"      control selector tokens: {sorted(_tokens)}")
    for _need in ("button", "[role=button]", "[onclick]", "a:not([href])"):
        check(f"G34 candidates include {_need}", _need in _tokens,
              f"(tokens {sorted(_tokens)}) — a load-more control is routinely a <button> with no "
              f"href, which is why the old `find_all('a', href=True)` harvest never saw one")

    _classy = [t for t in _tokens if "." in t or "#" in t or "class" in t.lower()]
    check("G34 …and NO class or id selector among them", not _classy, f"({_classy})")

    # ── THE ACCESSIBLE NAME, and the regex applied to it. Extracted from the real blob and EXECUTED
    #    IN PYTHON (the syntax is common to both languages) — "a regex exists" and "a regex that
    #    matches Load more and not Add to cart" are different claims, and only the second is useful.
    check("G34 the name is read from innerText / textContent / aria-label",
          all(t in _probe_js for t in ("innerText", "textContent")) and "aria-label" in _probe_js,
          "(a class name is not what the control says to a human)")
    _rx_lits = re.findall(r"=\s*/((?:[^/\\\n]|\\.)+)/([gimsuy]*)\s*;", _probe_js)
    check("G34 (anchor) a name regex is declared", bool(_rx_lits), f"({_rx_lits})")
    _applied = re.search(r"(\w+)\.test\(\s*name\s*\)", _probe_js)
    check("G34 …and applied to the NAME, not to markup", _applied is not None,
          f"({_applied.group(0) if _applied else '<not applied to `name`>'})")

    if _rx_lits:
        _pat, _flags = _rx_lits[0]
        try:
            _rx = re.compile(_pat, re.I if "i" in _flags else 0)
            _rx_err = ""
        except re.error as _e:
            _rx, _rx_err = None, str(_e)
        check("G34 the regex compiles", _rx is not None, f"({_rx_err})")
        if _rx is not None:
            print(f"      name regex: /{_pat}/{_flags}")
            _POS = ("Load more", "Load More Reviews", "Show more", "Show 20 more", "See more",
                    "See all reviews", "View more comments", "More replies", "Older posts",
                    "Next page", "Read more")
            _NEG = ("Add to cart", "Buy now", "Subscribe", "Sign in", "Accept all cookies",
                    "Submit review", "Download the app", "Reply", "Share", "Report",
                    "Write a review", "Helpful", "Sort by newest")
            _miss = [s for s in _POS if not _rx.search(s)]
            check(f"G34 …matching all {len(_POS)} real load-more labels", not _miss,
                  f"(missed {_miss})")
            _hits = [s for s in _NEG if _rx.search(s)]
            check(f"G34 …and none of {len(_NEG)} ordinary page buttons", not _hits,
                  f"(would have clicked {_hits}) — clicking 'Buy now' on a scrape is not a "
                  f"pagination bug, it is an action taken on somebody's site")
            check("G34 …case-insensitively (a control is as often LOAD MORE as Load more)",
                  bool(_rx.search("LOAD MORE")) and bool(_rx.search("load more")),
                  f"(flags {_flags!r})")

    # ── THE TWO SKIPS. A hidden control is not a control (sites keep a template copy in the DOM), and
    #    clicking a disabled one spends a step and a settle for nothing, every round, to the cap.
    check("G34 a zero-size (hidden) element is skipped",
          "getBoundingClientRect" in _probe_js
          and re.search(r"width\s*===?\s*0", _probe_js) is not None
          and re.search(r"height\s*===?\s*0", _probe_js) is not None,
          "(sites ship a hidden template copy of the control; clicking it does nothing forever)")
    check("G34 …and a disabled one too", re.search(r"\.disabled\b", _probe_js) is not None)
    check("G34 …and an absurdly long 'name' is not treated as a label",
          re.search(r"name\.length\s*>\s*\d+", _probe_js) is not None,
          "(without a cap, a whole article whose first word is 'More' becomes the control)")

# ── NO SITE NAMES ANYWHERE IN THE SHIPPED JS. Scanned over the COMMENT-STRIPPED blobs, derived from
#    the module — see js_code()'s header for why the raw text is the wrong thing to scan.
_SITE_TOKENS = ("reddit", "trustpilot", "amazon", "yelp", "capterra", "glassdoor", "tripadvisor",
                "walmart", "shopify", "jiffy", "ebay", "indeed", "twitter", "facebook",
                "instagram", "linkedin", "g2crowd", "react-window")
_site_hits = {k: sorted(s for s in _SITE_TOKENS if s in v.lower()) for k, v in _EXH_CODE.items()}
_site_hits = {k: v for k, v in _site_hits.items() if v}
check("G34 no shipped JS blob names a site or a framework", not _site_hits,
      f"({_site_hits}) — a per-site branch here is a maintenance debt that only shows up as a "
      f"silently empty scrape of the site nobody updated")
# NON-VACUITY: prove the scanner can see one, so the green tick above is a measurement.
check("G34 (non-vacuity) the site-name scanner really does detect a site name",
      any(s in js_code("/* on reddit */ const x = 'reddit.com/r/all';").lower()
          for s in _SITE_TOKENS),
      "(a scanner that finds nothing in anything would pass over a hardcoded selector too)")
check("G34 …and it ignores a site named in a COMMENT",
      not any(s in js_code("// works on reddit and trustpilot\nconst x = 1;").lower()
              for s in _SITE_TOKENS),
      "(the module explains its own generality using site names; a raw scan goes red on the prose "
      "asserting the opposite)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G35 endpoint discovery is PASSIVE, driver-agnostic, and honest about `walkable`")

# THE HIGHEST-LEVERAGE TECHNIQUE IN THE PHASE: most infinite lists are not scrolling at all, they are
# calling a JSON endpoint with an offset or a cursor. Find it once and pages 2..N are plain HTTP.
#
# ⚠️ AND THE EASIEST ONE TO IMPLEMENT DANGEROUSLY. The CDP route everyone reaches for is
#    `Fetch.enable`, which PAUSES every request for inspection and is reported to break Cloudflare
#    challenges outright — on a scraper whose entire premise is passing them, that trades the product
#    for a feature. The Resource Timing API sees the same requests, changes nothing, and behaves
#    identically under both drivers, so P5's migration cannot silently break it.
_disc = _EXH_FUNCS.get("discover_list_endpoint")
check("G35 discover_list_endpoint is a module-level async function",
      isinstance(_disc, ast.AsyncFunctionDef), f"({type(_disc).__name__ if _disc else None})")

_xhr_js = _EXH_CODE.get("_XHR_JS", "")
_xhr_probe = _EXH_CODE.get("_XHR_PROBE_JS", "")
check("G35 it reads performance.getEntriesByType('resource')",
      "getEntriesByType" in _xhr_js and "resource" in _xhr_js,
      "(the passive record of what the page ACTUALLY fetched — the only honest source for this)")

# ── NO CDP AT ALL. ⚠️ ASSERTED OVER THE AST, ON PURPOSE. The module states the Fetch.enable reasoning
#    in a COMMENT, so `"Fetch.enable" in open(...).read()` goes RED on the sentence explaining why it
#    is absent. Comments are not in the AST; a real call would be. This is the §0h/G13 trap in its
#    purest form, and getting it backwards here would look like diligence.
_cdp_any = attr_calls(EXH_AST, "execute_cdp_cmd") + attr_calls(EXH_AST, "send")
check("G35 the module issues NO CDP command anywhere", not _cdp_any,
      f"(CDP-shaped call(s) at line(s) {[c.lineno for c in _cdp_any]})")
_fetch_enable = [n.value for n in ast.walk(EXH_AST)
                 if isinstance(n, ast.Constant) and isinstance(n.value, str)
                 and "Fetch.enable" in n.value]
check("G35 …and 'Fetch.enable' appears in no string it can execute", not _fetch_enable,
      f"({[s[:40] for s in _fetch_enable]}) — it is named in a COMMENT, which is why this reads "
      f"the AST and not the file")
_drv_members = set()
for _fn7 in _EXH_FUNCS.values():
    _params = param_names(_fn7)
    if "driver" not in _params:
        continue
    _drv_members |= {n.attr for n in ast.walk(_fn7) if isinstance(n, ast.Attribute)
                     and isinstance(n.value, ast.Name) and n.value.id == "driver"}
print(f"      driver members used by scraper_exhaust: {sorted(_drv_members)}")
check("G35 …and the ONLY driver member it uses is execute_script",
      _drv_members == {"execute_script"},
      f"({sorted(_drv_members)}) — the one member both drivers expose, so P5's swap cannot break "
      f"discovery in a way only production would find")

# ── THE PROBE IS SYNCHRONOUS. Measured in the module's own header: an async probe returns a
#    JSPromise that execute_script cannot await, the step fails as JSEvalException, and the result is
#    reported as "no endpoint" — indistinguishable from a page that genuinely has none.
check("G35 the probe opens a SYNCHRONOUS XMLHttpRequest",
      re.search(r"\.open\(\s*['\"]GET['\"]\s*,\s*\w+\s*,\s*false\s*\)", _xhr_probe) is not None,
      f"(third argument to open() must be `false`)")
_async_bits = [w for w in ("async", "await", "fetch(", ".then(", "Promise")
               if w in _xhr_probe]
check("G35 …with nothing awaitable in it", not _async_bits,
      f"(found {_async_bits} in the comment-stripped probe) — a returned Promise is reported as "
      f"'no endpoint', which is the same string a page with no endpoint produces")

# ── PASSIVE. Discovery must not touch the page: the DOM path has already worked, and a mutation here
#    could only ever change what the extractor then reads.
_MUTATORS = ("setAttribute", ".click(", "scrollTop", "innerHTML", "removeAttribute",
             "scrollIntoView", "dispatchEvent")
_mut_hits = {k: sorted(m for m in _MUTATORS if m in _EXH_CODE.get(k, ""))
             for k in ("_XHR_JS", "_XHR_PROBE_JS")}
_mut_hits = {k: v for k, v in _mut_hits.items() if v}
check("G35 neither discovery blob mutates the page", not _mut_hits, f"({_mut_hits})")
# NON-VACUITY: the EXHAUST blobs do mutate — they must — so the detector is known to detect.
check("G35 (non-vacuity) the exhaust blobs DO mutate, so the scanner is not blind",
      any(m in _EXH_CODE.get("_PROBE_JS", "") or m in _EXH_CODE.get("_CLICK_JS", "")
          for m in _MUTATORS),
      "(if nothing in this module mutates a page, the check above passes by finding nothing)")

# ── THE NOISE FILTERS, executed. Every page fetches analytics and assets; a discovery that probed
#    them would spend eight synchronous XHRs to learn nothing, on every page of every crawl.
_noise_rx = re.findall(r"/((?:[^/\\\n]|\\.)+)/([gimsuy]*)\.test\(", _xhr_js)
check("G35 (anchor) the noise filters are declared", len(_noise_rx) >= 2, f"({len(_noise_rx)} found)")
if len(_noise_rx) >= 2:
    _filters = []
    for _p, _f in _noise_rx:
        try:
            _filters.append(re.compile(_p, re.I if "i" in _f else 0))
        except re.error:
            pass
    _NOISE = ("https://static.example.com/logo.png", "https://static.example.com/app.js.map",
              "https://static.example.com/f.woff2", "https://static.example.com/s.css?v=2",
              "https://www.google-analytics.com/collect", "https://cdn.segment.com/t")
    _KEEP = ("https://api.example.com/v2/reviews?offset=20", "https://api.example.com/graphql",
             "https://api.example.com/list.json?cursor=x")
    _kept = [u for u in _NOISE if not any(f.search(u) for f in _filters)]
    check("G35 assets and analytics are filtered out", not _kept, f"(would have probed {_kept})")
    _dropped = [u for u in _KEEP if any(f.search(u) for f in _filters)]
    check("G35 …and real list endpoints are NOT", not _dropped,
          f"(wrongly filtered {_dropped}) — over-filtering discards the shortcut silently")

# ── BEHAVIOUR, against a fake driver. `walkable` is the claim that matters: it decides whether the
#    caller pages the API or gives up, and a wrong TRUE costs N pointless requests that all return
#    page one.
if EXH is None or _disc is None:
    skip("G35 discovery behaviour", f"module or function unavailable ({_EXH_ERR})")
else:
    class _XhrDriver:
        """Replays the two scripts discover_list_endpoint runs, dispatching on the module's own
        constants. `probed` records which candidate URLs actually reached the probe, which is how
        the biggest-transfer-first ordering is measured rather than assumed."""

        def __init__(self, cands, payload):
            self.cands, self.payload, self.probed = cands, payload, []

        async def execute_script(self, js):
            if EXH._XHR_JS in js:
                return list(self.cands)
            if EXH._XHR_PROBE_JS in js:
                m = re.search(r"\)\((.*)\)\s*$", js.strip(), re.S)
                self.probed.append(ast.literal_eval(m.group(1)) if m else "")
                return dict(self.payload) if self.payload else None
            return None

    # Keys taken from the corpus's own second-page capture, so the shape is one the fixtures declare.
    _xd = fx_dynamic("xhr_list")
    _keys = ["id", "index", "asker", "question"]
    try:
        if FX is not None and FX.exists("xhr_page2"):
            _keys = list((json.loads(FX.load("xhr_page2")).get("items") or [{}])[0].keys())[:4]
    except Exception:                                                               # noqa: BLE001
        pass
    _PAYLOAD = {"ok": True, "count": _xd.get("unique_ids_total") or 25, "keys": _keys,
                "status": 200}
    print(f"      xhr_list (loader.py): {_xd.get('interaction')!r}, "
          f"{_xd.get('unique_ids_total')} records, keys={_keys}")

    for _label, _url, _want_walk, _want_params, _why in (
            ("a cursor+limit endpoint", "https://api.example.com/v2/reviews?cursor=abc&limit=25",
             True, ["cursor", "limit"], "the parameters are really there"),
            ("an endpoint with no parameters", "https://api.example.com/v2/reviews",
             False, [], "nothing to advance — saying so is the honest answer"),
            ("a path that merely CONTAINS 'page'", "https://api.example.com/pageant/list",
             False, [], "`page` in the path is not `page=` in the query; a substring test here "
                        "invents a parameter and re-reads page one until dedup stops it")):
        _d7 = _XhrDriver([{"url": _url, "size": 9000}], _PAYLOAD)
        _out = _aio7.run(EXH.discover_list_endpoint(_d7))
        check(f"G35 {_label} → walkable={_want_walk}",
              _out.get("walkable") is _want_walk and list(_out.get("params") or []) == _want_params,
              f"(got walkable={_out.get('walkable')!r}, params={_out.get('params')!r}) — {_why}")

    _d7 = _XhrDriver([{"url": "https://api.example.com/v2/reviews?offset=0", "size": 9000}],
                     _PAYLOAD)
    _out = _aio7.run(EXH.discover_list_endpoint(_d7))
    check("G35 a discovered endpoint carries its record count and field names",
          _out.get("count") == _PAYLOAD["count"] and list(_out.get("keys") or []) == _keys,
          f"({_out})")

    check("G35 no XHR at all → {} (not None, so the caller can `.get` it safely)",
          _aio7.run(EXH.discover_list_endpoint(_XhrDriver([], _PAYLOAD))) == {})
    check("G35 …and an endpoint whose payload is not a record list → {} as well",
          _aio7.run(EXH.discover_list_endpoint(
              _XhrDriver([{"url": "https://api.example.com/ping", "size": 10}], None))) == {},
          "(probing must not promote just any JSON into a list endpoint)")

    _d7 = _XhrDriver([{"url": "https://api.example.com/tiny?page=1", "size": 10},
                      {"url": "https://api.example.com/list?offset=0", "size": 90_000}], _PAYLOAD)
    _out = _aio7.run(EXH.discover_list_endpoint(_d7))
    check("G35 the biggest transfer is probed first (the list payload, not a ping)",
          _d7.probed[:1] == ["https://api.example.com/list?offset=0"],
          f"(probe order {_d7.probed})")

# ── AND THE CONSUMER OF `walkable` MUST NOT INVENT ONE EITHER. Guessing `?page=2` at an API that
#    ignores it re-serves page one; the dedup below ends the walk, but only after N pointless
#    requests, silently. `walk_endpoint` is the tier that would pay that cost.
_walk = _EXH_FUNCS.get("walk_endpoint")
if EXH is None or _walk is None:
    skip("G35 the API walk refuses to invent a parameter",
         "walk_endpoint is not defined — this activates when the walking tier lands")
else:
    class _FakeClearance:
        """A clearance tier that answers from a canned list of bodies. No network, no curl_cffi."""

        def __init__(self, bodies):
            self.bodies, self.urls = list(bodies), []

        def available(self):
            return True

        def fetch(self, url, **kw):
            self.urls.append(url)
            return (self.bodies.pop(0) if self.bodies else None), 200

    def _json_page(lo):
        return json.dumps({"items": [{"id": i, "body": f"row {i}"} for i in range(lo, lo + 5)]})

    # ⚠️ THE URL CARRIES `page=1` WHILE THE ENDPOINT DECLARES NO PARAMETER, and each page returns
    #    DIFFERENT records. Both details are load-bearing, and a weaker fixture proved it: with a URL
    #    that had no query string, an invented `["page"]` could not be advanced by _bump_param
    #    anyway, so the mutation was neutralised by a downstream guard and the check stayed green
    #    while measuring nothing. With distinct pages, honest = 1 request / 5 records and invented =
    #    2+ requests / 10 — a difference the check can actually see. The contract is "walk what
    #    `params` DECLARES", not "re-derive it from the URL".
    _c1 = _FakeClearance([_json_page(0), _json_page(5), _json_page(10)])
    _recs = EXH.walk_endpoint({"url": "https://api.example.com/reviews?page=1", "params": []},
                              clearance=_c1, max_pages=5)
    check("G35 a NON-walkable endpoint is read once and stopped, never guessed at",
          len(_c1.urls) == 1 and len(_recs) == 5,
          f"({len(_c1.urls)} request(s) for {len(_recs)} records; urls {_c1.urls}) — the URL does "
          f"carry `page=1`, so a walk that re-derives its own parameter instead of honouring the "
          f"declared one would happily page an API nobody said was pageable")

    _same = _json_page(0)                      # the API IGNORES the parameter and re-serves page 1
    _c2 = _FakeClearance([_same] * 5)
    _recs2 = EXH.walk_endpoint({"url": "https://api.example.com/reviews?offset=0",
                                "params": ["offset"]}, clearance=_c2, max_pages=5)
    check("G35 …and an API that re-serves page one converges instead of looping",
          len(_recs2) == 5 and len(_c2.urls) <= 2,
          f"({len(_c2.urls)} request(s), {len(_recs2)} distinct records) — identity dedup is what "
          f"ends it, the same signal the DOM loop uses")
    check("G35 …advancing the parameter it was told about, not one it made up",
          len(_c2.urls) < 2 or "offset=" in _c2.urls[1], f"({_c2.urls})")

    _bump = getattr(EXH, "_bump_param", None)
    if _bump is not None:
        check("G35 an opaque/signed cursor is not incremented",
              _bump("https://api.example.com/r?cursor=eyJhIjoxfQ", "cursor") == "",
              f"(got {_bump('https://api.example.com/r?cursor=eyJhIjoxfQ', 'cursor')!r}) — "
              f"minting the next token is not ours to do, and the API answers an error")
        check("G35 …while a numeric one is, by the page size the URL declares",
              "offset=25" in (_bump("https://api.example.com/r?offset=0&limit=25", "offset") or ""),
              f"(got {_bump('https://api.example.com/r?offset=0&limit=25', 'offset')!r})")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G36 exhaustion can never cost a page")

# THIS IS AN OPTIMISATION BOLTED ONTO A WORKING SCRAPER. Before it existed, a load_more page yielded
# page 1 — incomplete, but a real page, extracted and written. Every failure mode of this module must
# therefore be worth strictly less than that: a driver that raises, a probe that returns nonsense, a
# box where the module is not installed at all. Anything that turns one of those into a lost page is
# a net regression, and it would present as "the scraper got flakier", not as this feature.
if EXH is None:
    skip("G36 containment, executed", f"scraper_exhaust did not import ({_EXH_ERR})")
else:
    for _label, _drv in (
            ("a driver that RAISES on every call", _ExhDriver(0, raises=RuntimeError("dead"))),
            ("a driver that raises a DIFFERENT exception type",
             _ExhDriver(0, raises=ValueError("boom"))),
            ("a probe that returns None", _ExhDriver(0, probe_returns=None)),
            ("a probe that returns a string", _ExhDriver(0, probe_returns="<html>")),
            ("a probe that returns a list", _ExhDriver(0, probe_returns=[1, 2, 3])),
            ("a probe that stops answering mid-loop", _EndlessDriver(lose_probe_after=1))):
        _r = run_exhaust(_drv)
        check(f"G36 {_label} → a receipt, never an exception", "__raised__" not in _r,
              f"({_r.get('__raised__')})")
        check("G36 …and the receipt still says what happened",
              isinstance(_r.get("reason"), str) and _r.get("reason") != "disabled",
              f"(reason {_r.get('reason')!r})")

    check("G36 discover_list_endpoint on a driver that raises → {}",
          _aio7.run(EXH.discover_list_endpoint(_ExhDriver(0, raises=RuntimeError("dead")))) == {})

    # OFF must cost NOTHING — not one round trip. `if not EXHAUST_ENABLED: return` before the driver
    # is ever touched is what makes the knob a real rollback rather than a slower path.
    _off = _EndlessDriver()
    _r = run_exhaust(_off, enabled=False)
    check("G36 SCRAPER_EXHAUST=0 returns immediately and never touches the driver",
          _r.get("ran") is False and _r.get("reason") == "disabled" and _off.probes == 0,
          f"(receipt {_r}, {_off.probes} probe(s)) — a disabled feature that still round-trips is "
          f"not disabled, it is quiet")

# ── STRUCTURAL, so the behaviour above is a property of the code rather than of the inputs tried.
if _exh_fn is not None:
    _tries = [t for t in ast.walk(_exh_fn) if isinstance(t, ast.Try)]
    check("G36 exhaust()'s loop is wrapped in a broad try/except", any(
        h.type is None or (isinstance(h.type, ast.Name) and h.type.id == "Exception")
        for t in _tries for h in t.handlers),
        f"(handlers: {[ast.unparse(h.type) if h.type else 'bare' for t in _tries for h in t.handlers]})")
    check("G36 …that never re-raises",
          not any(isinstance(s, ast.Raise) for t in _tries for h in t.handlers
                  for s in ast.walk(h)))
if _disc is not None:
    _dtries = [t for t in ast.walk(_disc) if isinstance(t, ast.Try)]
    check("G36 discover_list_endpoint is wrapped the same way",
          bool(_dtries) and not any(isinstance(s, ast.Raise) for t in _dtries for h in t.handlers
                                    for s in ast.walk(h)))

# ── THE IMPORT GUARD. deploy/setup.sh provisions from requirements.txt; a box that has not picked up
#    a new module yet has to keep scraping exactly as before rather than failing to start. This is
#    the §0bu defect class — a capability measured in the developer's interpreter and absent from the
#    deployed one — and the guard is what makes it a missing feature instead of a dead service.
_imp_try = [n for n in SCRAPER_AST.body if isinstance(n, ast.Try)
            and any(isinstance(s, ast.Import) and any(a.name == "scraper_exhaust" for a in s.names)
                    for s in n.body)]
check("G36 ai_web_scraper imports scraper_exhaust inside a try/except", bool(_imp_try),
      "(a hard import makes a box without the module unable to scrape at all)")
_sets_none = [n for t in _imp_try for h in t.handlers for n in ast.walk(h)
              if isinstance(n, ast.Assign)
              and any(isinstance(x, ast.Name) and x.id == _EXH_ALIAS for x in n.targets)
              and isinstance(n.value, ast.Constant) and n.value.value is None]
check("G36 …whose handler sets the alias to None", bool(_sets_none),
      f"(alias {_EXH_ALIAS!r})")
if _scr7 is not None and _EXH_ALIAS:
    _sp7 = parent_map(_scr7)
    _uses = [n for n in ast.walk(_scr7) if isinstance(n, ast.Attribute)
             and isinstance(n.value, ast.Name) and n.value.id == _EXH_ALIAS]
    _unguarded7 = []
    for _u in _uses:
        _ok = False
        for _t, _b in if_guards(_u, _sp7):
            if _b != "body":
                continue
            _names = {x.id for x in ast.walk(_t) if isinstance(x, ast.Name)}
            _nones = [x for x in ast.walk(_t) if isinstance(x, ast.Constant) and x.value is None]
            if _EXH_ALIAS in _names and _nones:
                _ok = True
        if not _ok:
            _unguarded7.append(_u.lineno)
    check(f"G36 …and every use in {_EX_OWNER}() is guarded by `is not None`", not _unguarded7,
          f"(unguarded at line(s) {_unguarded7}) — the guard is what turns 'not installed' into "
          f"today's behaviour instead of an AttributeError per page")
    # And the re-read has its own net: a driver that died during exhaustion must not take the html
    # already in hand with it.
    _read_try = [t for st in _blk for t in ast.walk(st) if isinstance(t, ast.Try)
                 and any(isinstance(n, ast.Attribute) and n.attr == "page_source"
                         for s in t.body for n in ast.walk(s))] if _ex_calls else []
    check("G36 …and the post-exhaust re-read is itself wrapped, keeping the html already in hand",
          bool(_read_try),
          "(a driver that died during exhaustion would otherwise discard a page we already had)")

# ── INVENTORY, not an assertion. discover_list_endpoint / walk_endpoint are the cheapest tier in the
#    scraper and are not wired into ai_web_scraper yet; said out loud, because a gate that passes
#    because there is nothing to check is exactly what this file warns about elsewhere.
_disc_sites = [c.lineno for c in ast.walk(SCRAPER_AST)
               if isinstance(c, ast.Call) and isinstance(c.func, ast.Attribute)
               and c.func.attr in ("discover_list_endpoint", "walk_endpoint")]
print(f"      discover_list_endpoint / walk_endpoint call sites in ai_web_scraper.py: "
      f"{_disc_sites or 'none — the API tier is built and not yet wired'}")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# P11 — THE EXTRACTION QUALITY GATE FOR THE **MODEL** PATH (G37-G40).
#
# There are three extraction paths and until now only two were gated. G11 proves the STRUCTURED
# (JSON-LD / hydration) path emits contract-shaped items with no model call; G17-G20 prove the
# PROMPT-DRIVEN path does. The plain MODEL path — the DEFAULT, and the one most pages take, since P2
# routes only 2 of the 10 HTML fixtures away from the model — had no gate at all. Its reserved slot
# was consumed twice over (G18 went to P3b, then the G32 placeholder that replaced it was taken by
# P7's live gates), which is how a phase ends up with neither a gate nor a placeholder to lose.
#
# The lift is the same technique the rest of this file uses, for the same reason: importing
# ai_web_scraper sys.exit(1)s without selenium_driverless, so the REAL nodes are executed instead. A
# re-implementation would only ever prove the re-implementation correct — and the defects below are
# exactly the kind a re-implementation fixes by accident while writing it.
#
# ⚠️ `os` is the _EnvShim again: SCRAPER_MAX_ITEM_TEXT_LEN / _ITEMS_PER_PAGE / _MAX_INFORMATIVE_CHARS
#    are os.getenv() expressions, so against the real environment this gate would report whatever the
#    operator happened to export rather than what a freshly provisioned box runs.
try:
    from bs4 import BeautifulSoup as _BS11
    _BS11_ERR = ""
except Exception as _e:                                                             # noqa: BLE001
    _BS11, _BS11_ERR = None, f"{type(_e).__name__}: {_e}"
# trafilatura is informative_page_text's preferred body extractor and a free variable inside it.
# Bound to the REAL one when installed; otherwise to a stub returning "", which drives the DOM-text
# fallback the function already carries. Either way the truncation under test is the same final
# slice — and G40 SAYS which path ran rather than leaving it to be assumed.
try:
    from trafilatura import extract as _TF_EXTRACT
    _TF_WHY = "real trafilatura"
except Exception as _e:                                                             # noqa: BLE001
    _TF_EXTRACT, _TF_WHY = (lambda *a, **k: ""), f"DOM fallback ({type(_e).__name__})"

# `_has_usable_text` is LIFTED alongside `_safe_items`, not stubbed into the namespace: it is a peer
# function in the same module and it carries the C1 decision itself, so a shim would mean this gate
# tested the harness's idea of C1 rather than the code's. `_C1_DROPS` rides along because the count
# of refused items is a receipt — "we extracted 20 and kept 3" is a materially different fact from
# "we extracted 3", and a gate that could not see the counter could not tell those apart either.
_P11_PATH = ("_safe_items", "_sanitize_item", "informative_page_text", "_has_usable_text",
             "_text_from_value")
_P11, _p11_missing = lift_funcs(
    # `record_extract_event` is LIFTED, not stubbed, for the same reason `_C1_DROPS` rides along:
    # the two clamps in `_sanitize_item`/`_safe_items` now report through it (D8), so a stub would
    # test the gate's idea of the counter instead of the scraper's — and "the clamp is counted" is
    # exactly the claim under test. Lifting it also means the checks below can read the REAL ledger.
    set(_P11_PATH) | {"record_extract_event"},
    {"json": json, "re": re, "os": _EnvShim({}), "log": _LogShim(),
     "threading": threading, "BeautifulSoup": _BS11, "extract": _TF_EXTRACT},
    consts={"_VALID_SENTIMENTS", "SCRAPER_MAX_ITEM_TEXT_LEN", "SCRAPER_MAX_ITEMS_PER_PAGE",
            "SCRAPER_SCHEMA_MAX_FIELDS", "SCRAPER_MAX_INFORMATIVE_CHARS",
            "SCRAPER_MAX_REVIEW_ARTICLES", "_C1_DROPS",
            # D8: the extraction receipt's own state, so the counters are observable here.
            "_LLM_LOCK", "_EXTRACT_LEDGER", "_EXTRACT_UNKNOWN_KEYS"})


def _p11_run(fn, *a, **k):
    """(value, err) for one lifted call. A lifted function that RAISES must make a check go RED, not
    take the whole report with it — parse_module makes the same argument for a syntax error, and G17
    records finding it the hard way when its own mutation CRASHED the gate instead of failing it."""
    try:
        return fn(*a, **k), None
    except Exception as exc:                                                        # noqa: BLE001
        return None, f"{type(exc).__name__}: {exc}"


# process_html re-resolved HERE rather than reusing G13's `_ph`: that name is assigned inside G13's
# `if _ph:` block, so a run where process_html went missing would leave these gates raising NameError
# mid-report instead of failing. A gate must degrade into a FAILURE, never into a traceback.
_PH11 = find_def(SCRAPER_AST, "process_html")


def _ph11_idx(pred):
    return stmt_index_containing(_PH11.body, pred) if _PH11 else None


def _assign_idx(target, *, value_calls=None, value_reads=None):
    """Statement index of `target = …` in process_html, optionally constrained by what its value does.

    Statement indices are a claim about CONTROL FLOW (statements in a block execute in order); line
    numbers are not, and a gate keyed on one produced a false alarm in this repo the moment unrelated
    code was inserted above it.
    """
    def _pred(n):
        if not (isinstance(n, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == target for t in n.targets)):
            return False
        if value_calls and not any(isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
                                   and c.func.id == value_calls for c in ast.walk(n.value)):
            return False
        if value_reads and not any(isinstance(v, ast.Name) and v.id == value_reads
                                   for v in ast.walk(n.value)):
            return False
        return True
    return _ph11_idx(_pred)


# A model-path page as the extractor really produces it: one good item, and six shapes the model is
# free to return and does. Every one is JSON the model can emit and json.loads can build, so none is
# synthetic — `text` is a value an untrusted page can steer through a prompt injection, and the
# prompt's own "do NOT omit the keys" rule is an INSTRUCTION to a model, not a check in code.
_M_GOOD = {"type": "review", "title": "Great shirts", "text": "The DTF print held up after 20 washes.",
           "rating": 5.0, "scale": "5-star", "sentiment": "positive", "confidence": 0.9,
           "date": "2024-03-15", "time": None}
_M_HOSTILE = [
    ("text key absent", {"type": "review", "title": "T1", "rating": 5.0, "scale": "5-star",
                         "sentiment": "positive", "confidence": 0.9, "date": "2024-01-01"}),
    ("text empty string", {"type": "review", "title": "T2", "text": "",
                           "sentiment": "positive", "confidence": 0.9}),
    ("text whitespace only", {"type": "review", "title": "T3", "text": "   \n\t ",
                              "sentiment": "positive", "confidence": 0.9}),
    ("text null", {"type": "review", "title": "T4", "text": None,
                   "sentiment": "positive", "confidence": 0.9}),
    ("text a JSON object", {"type": "review", "title": "T5", "text": {"body": "hidden"},
                            "sentiment": "positive", "confidence": 0.9}),
    ("text a JSON array", {"type": "review", "title": "T6", "text": ["a", "b"],
                           "sentiment": "positive", "confidence": 0.9}),
]


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G37 the MODEL path must satisfy the C1 frozen contract too")

# THE CONTRACT, in one sentence: brain/ingest_scrape.build_signals reads item["text"] and then does
# `if not body: continue`. An item without usable text is therefore DROPPED — no exception, no
# warning, no count that looks wrong — and the run reports success having written less, or nothing,
# to the graph. That is why the other two paths both refuse to emit one: structured_items carries an
# explicit `# C1: never emit a textless item` on BOTH of its branches, and envelope_item returns {}.
# This gate asks whether the DEFAULT path does the same.

check("G37 the model-path normalisers are all at module scope", not _p11_missing,
      f"(missing: {sorted(_p11_missing)})")

if _p11_missing:
    skip("G37 model-path C1 behaviour", "definitions could not be extracted — see the failure above")
elif _BUILD_SIGNALS is None:
    # The consumer is the whole point of this gate, so without it the checks below do not run at all.
    # Reported as a skip because it is an operator fact — but nothing here degrades to a quiet pass.
    skip("G37 model-path C1 behaviour", f"brain.ingest_scrape did not import ({_BS_ERR})")
else:
    _safe37 = _P11["_safe_items"]

    # ── (0) THE CONTRAST IS MEASURED, NOT QUOTED. "The other two paths refuse a textless item" is the
    #        entire basis for holding this one to the same rule, so it is proven by running them.
    if _p2_missing or _BS11 is None:
        skip("G37 (anchor) the structured path refuses a textless item",
             f"see G11 (missing: {sorted(_p2_missing)}) / bs4: {_BS11_ERR or 'ok'}")
    else:
        _ld37 = {"@context": "https://schema.org", "@type": "Review", "name": "A title only",
                 "reviewRating": {"ratingValue": 5, "bestRating": 5}}
        _si37, _si_err37 = _p11_run(_P2["structured_items"], _BS11(
            '<html><head><script type="application/ld+json">' + json.dumps(_ld37)
            + "</script></head><body></body></html>", "html.parser"))
        check("G37 (anchor) the STRUCTURED path refuses to emit a textless item", _si37 == [],
              f"(got {_si_err37 or repr(_si37)}) — the rule the model path is being held to, read "
              f"off the running code rather than off a comment")
    if _p3_missing:
        skip("G37 (anchor) the prompt-driven path refuses a textless item", "see G17")
    else:
        _ev37, _ev_err37 = _p11_run(_P3["envelope_item"], {"tier_name": ""}, _SCHEMA)
        check("G37 (anchor) the PROMPT-DRIVEN path refuses to emit a textless item", _ev37 == {},
              f"(got {_ev_err37 or repr(_ev37)}) — G17 owns this in full; two of three paths already "
              f"refuse, and the third is the default one")

    # ── (1) WHAT THE MODEL PATH ACTUALLY EMITS.
    _raw37 = [dict(_M_GOOD)] + [dict(d) for _, d in _M_HOSTILE]
    _emitted37, _emit_err37 = _p11_run(_safe37, [dict(r) for r in _raw37])
    check("G37 the normaliser survives every shape a model can return", _emit_err37 is None,
          f"({_emit_err37})")
    _emitted37 = _emitted37 if isinstance(_emitted37, list) else []
    print(f"      _safe_items({len(_raw37)} model-shaped items) → {len(_emitted37)} emitted")

    def _usable37(v):
        """The exact test build_signals applies — `(it.get("text") or "").strip()` must be truthy.

        Spelled out rather than reused, because a NON-STR `text` makes that expression RAISE instead
        of returning falsey. That is a different, worse failure than the silent drop, and this gate
        has to be able to tell the two apart.
        """
        return isinstance(v, str) and bool(v.strip())

    _labels37 = ["the good item"] + [lbl for lbl, _ in _M_HOSTILE]
    _textless37 = [(_labels37[i] if i < len(_labels37) else f"#{i}", repr(it.get("text"))[:34])
                   for i, it in enumerate(_emitted37) if not _usable37(it.get("text"))]
    check("G37 every item the model path emits carries USABLE text", not _textless37,
          f"(textless: {_textless37}) — build_signals drops each of these silently, so every one is "
          f"a scraped record that reaches the run file and never reaches the graph, with no error "
          f"and no count that looks wrong")

    # ── (2) …and the frozen keys. NOTE the honest scope of this one: build_signals reads every key
    #        other than `text` through .get(), so an ABSENT key and a NULL key are downstream
    #        IDENTICAL — proven here rather than assumed, which is precisely why `text` is the only
    #        one whose absence is fatal and why (1) is the load-bearing check rather than this.
    _page_a37 = {"url": "https://example.com/r", "data": {"page_type": "reviews", "items": [
        {"type": "review", "text": "body one", "title": "T"}]}}
    _page_b37 = {"url": "https://example.com/r", "data": {"page_type": "reviews", "items": [
        {"type": "review", "text": "body one", "title": "T", "rating": None, "scale": None,
         "date": None, "time": None, "sentiment": None, "confidence": None}]}}
    _sa37, _ = _p11_run(_BUILD_SIGNALS, [_page_a37])
    _sb37, _ = _p11_run(_BUILD_SIGNALS, [_page_b37])
    _sf37 = lambda s: {k: v for k, v in s[0]["structured_fields"].items() if k != "scraped_at"}  # noqa: E731
    check("G37 an ABSENT frozen key and a NULL one are downstream-identical",
          bool(_sa37) and bool(_sb37) and _sf37(_sa37) == _sf37(_sb37),
          "— so among the frozen keys only `text` carries a consequence; this gate says that "
          "instead of inflating a raggedness with no downstream effect into a failure")
    _short37 = [(i, sorted(REQUIRED_ITEM_KEYS - set(it))) for i, it in enumerate(_emitted37)
                if REQUIRED_ITEM_KEYS - set(it)]
    print(f"      items missing a frozen key: {_short37 or 'none'}   "
          f"(ragged, but downstream-equivalent to null per the check above)")

    # ── (3) THE DECISIVE TEST — the real consumer, run for real. Same technique as G17(7).
    _page37 = {"url": "https://reviews.example.com/p1", "index": 0, "parent_url": None,
               "data": {"page_type": "product_reviews", "items": _emitted37}}
    _sigs37, _raised37 = _p11_run(_BUILD_SIGNALS, [_page37], scrape_id="verify-p11",
                                  query="shirts")
    _sigs37 = _sigs37 if isinstance(_sigs37, list) else []
    check("G37 build_signals does not RAISE on anything the model path emits", _raised37 is None,
          f"({_raised37}) — a non-str `text` is not merely dropped, it aborts the ingest of the "
          f"WHOLE file: build_signals is called unwrapped at brain/ingest_scrape.py ingest_scrape_file")
    print(f"      build_signals([1 page x {len(_emitted37)} emitted items]) → {len(_sigs37)} signals")
    check("G37 every emitted item becomes a signal (nothing is silently dropped)",
          len(_sigs37) == len(_emitted37), f"(got {len(_sigs37)} of {len(_emitted37)})")

    # ── (4) NON-VACUITY. A zero above only means something beside a set that DOES round-trip;
    #        without this, a harness wired up wrong looks identical to the defect.
    _clean37, _ = _p11_run(_safe37, [dict(_M_GOOD, text=f"a real review body number {i}")
                                     for i in range(3)])
    _clean37 = _clean37 if isinstance(_clean37, list) else []
    _clean_sigs37, _ = _p11_run(
        _BUILD_SIGNALS,
        [{"url": "https://reviews.example.com/p1", "index": 0, "parent_url": None,
          "data": {"page_type": "product_reviews", "items": _clean37}}],
        scrape_id="verify-p11", query="shirts")
    _clean_sigs37 = _clean_sigs37 if isinstance(_clean_sigs37, list) else []
    # ⚠️ THE EXPECTED COUNT IS SPELLED OUT. Without it this check is itself VACUOUS — with the
    #    normaliser returning [] for everything, `len(sigs) == len(clean)` is 0 == 0 and `all([])` is
    #    True, so the one check written to prove "a shortfall above is the code, not the harness"
    #    passes on a total wipe. Found by mutation, not by reading it.
    check("G37 (non-vacuity) well-formed model items DO round-trip into signals",
          len(_clean37) == 3 and len(_clean_sigs37) == 3
          and all(s.get("normalized_text", "").strip() for s in _clean_sigs37),
          f"({len(_clean_sigs37)} signals from {len(_clean37)} normalised items, expected 3 and 3) "
          f"— so a shortfall above is the code, not the harness")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G38 the model path's normalisers reject what they must, and clamp what they keep")

# WHO DOES WHAT, and it matters because the two are one function apart: `_sanitize_item` assumes a
# dict and raises AttributeError on anything else, so the isinstance guard inside `_safe_items` is
# the ONLY thing between a model that returned a list of strings and a traceback out of the
# extractor. `fields` clamping is deliberately NOT re-checked here — G18 already executes it in every
# direction (key count, key length, value length, list length AND per-element length, nested dict
# flattened, non-dict removed), and two copies of one claim drift apart.
if _p11_missing:
    skip("G38 rejection and clamping", "definitions could not be extracted — see G37")
else:
    _safe38, _sani38 = _P11["_safe_items"], _P11["_sanitize_item"]
    _CAP_T = _P11["SCRAPER_MAX_ITEM_TEXT_LEN"]
    _CAP_N = _P11["SCRAPER_MAX_ITEMS_PER_PAGE"]
    print(f"      SCRAPER_MAX_ITEM_TEXT_LEN={_CAP_T:,}  SCRAPER_MAX_ITEMS_PER_PAGE={_CAP_N:,}  "
          f"(defaults, evaluated against an empty environment)")

    # ── (1) A NON-LIST IS ZERO — not a crash, not a guess. Each of these is a shape a model returns
    #        in place of an array.
    for _bad38, _lbl38 in ((None, "None"), ({}, "a dict"), ({"items": []}, "a nested object"),
                           ("[]", "a string"), (42, "an int"), (True, "a bool")):
        _o38, _o_err38 = _p11_run(_safe38, _bad38)
        check(f"G38 `items` as {_lbl38} → [] (a real empty list)",
              isinstance(_o38, list) and _o38 == [], f"(got {_o_err38 or repr(_o38)})")

    # ── (2) NON-DICT ELEMENTS ARE DROPPED — and the guard is load-bearing, shown by what the function
    #        it protects does when handed one directly.
    _mixed38, _mixed_err38 = _p11_run(_safe38, ["a string", None, 5, [1, 2], dict(_M_GOOD)])
    check("G38 non-dict elements are dropped rather than passed on",
          isinstance(_mixed38, list) and len(_mixed38) == 1,
          f"({_mixed_err38 or 'kept %d: %s' % (len(_mixed38 or []), [type(x).__name__ for x in (_mixed38 or [])])})")
    try:
        _sani38("a string")
        _sani_raised38 = None
    except Exception as _e:                                                         # noqa: BLE001
        _sani_raised38 = type(_e).__name__
    check("G38 (anchor) …because _sanitize_item itself raises on a non-dict",
          _sani_raised38 is not None,
          f"(raised {_sani_raised38}) — the isinstance guard is the mechanism, not decoration")

    # A JSON object the model wrapped in a STRING is recovered. A clamp that quietly discards good
    # data is a different bug wearing the same green tick, so the recovery is checked too.
    _wrapped38, _wrap_err38 = _p11_run(_safe38, [json.dumps(_M_GOOD), "not json at all", "{broken"])
    check("G38 (non-vacuity) a JSON object returned as a STRING is parsed back, not discarded",
          isinstance(_wrapped38, list) and len(_wrapped38) == 1
          and _wrapped38[0].get("text") == _M_GOOD["text"],
          f"({_wrap_err38 or 'got %d: %s' % (len(_wrapped38 or []), [w.get('title') for w in (_wrapped38 or [])])})")

    # ── (3) OVER-LONG AND OUT-OF-RANGE FIELDS ARE CLAMPED. Untrusted page → model → KG, so every
    #        value the model chose is bounded here or nowhere.
    # Every read goes through .get() on a possibly-None result: a clamp that RAISES has to make
    # these go red, not kill the report before the summary prints (G17's lesson, restated).
    _c38, _c_err38 = _p11_run(_sani38, {
        "type": "review", "text": "x" * (_CAP_T + 30_000), "title": "t" * 9_000,
        "sentiment": "AMAZING!!", "confidence": 9.5, "rating": "99", "scale": "5-star"})
    _c38 = _c38 if isinstance(_c38, dict) else {}
    check("G38 an over-long `text` is capped", len(str(_c38.get("text") or "")) == _CAP_T,
          f"({_c_err38 or format(len(str(_c38.get('text') or '')), ',')})")
    check("G38 an over-long `title` is capped at 2,000",
          len(str(_c38.get("title") or "")) == 2000,
          f"({_c_err38 or format(len(str(_c38.get('title') or '')), ',')})")
    check("G38 an off-enum `sentiment` becomes neutral, never the page's own word",
          _c38.get("sentiment") == "neutral", f"({_c38.get('sentiment')!r})")
    check("G38 `confidence` is clamped into [0,1]", _c38.get("confidence") == 1.0,
          f"({_c38.get('confidence')!r})")
    check("G38 `rating` is clamped into [0,10]", _c38.get("rating") == 10.0,
          f"({_c38.get('rating')!r})")
    _nan38, _ = _p11_run(_sani38, {"text": "t", "rating": "not a number", "confidence": "nope"})
    _nan38 = _nan38 if isinstance(_nan38, dict) else {}
    check("G38 a non-numeric rating becomes None and KEEPS its key (per the schema)",
          "rating" in _nan38 and _nan38.get("rating") is None and _nan38.get("confidence") == 0.5,
          f"(rating {_nan38.get('rating')!r}, confidence {_nan38.get('confidence')!r})")

    # ── (4) THE CLAMP IS TYPE-BLIND, AND THAT IS THE HOLE. The length cap runs `if isinstance(v,
    #        str)`, so a `text` the model returned as a list or an object is bounded by NOTHING — the
    #        one item field with no ceiling at all, reachable from an untrusted page.
    _blob38, _ = _p11_run(_sani38, {"type": "review", "text": ["y" * 5_000] * 200,
                                    "sentiment": "positive", "confidence": 0.5})
    _blob_len38 = len(json.dumps((_blob38 or {}).get("text"), default=str))
    check("G38 a non-string `text` is bounded too", _blob_len38 <= _CAP_T + 64,
          f"({_blob_len38:,} chars survived a {_CAP_T:,}-char cap) — the cap is guarded on "
          f"isinstance(v, str), so the one shape it does not recognise is the one it does not bound")

    # ── (5) ITEMS-PER-PAGE. A page cannot push an unbounded NUMBER of items either.
    _many38, _many_err38 = _p11_run(_safe38, [dict(_M_GOOD, text=f"review body {i}")
                                              for i in range(_CAP_N + 700)])
    check(f"G38 the items-per-page cap holds at {_CAP_N:,}",
          isinstance(_many38, list) and len(_many38) == _CAP_N,
          f"({_many_err38 or 'kept %s' % format(len(_many38 or []), ',')})")

    # ── (6) D8: A CLAMP THAT CANNOT BE COUNTED IS A SILENT DROP ─────────────────────────────────
    # Both clamps above USED to fire with no log and no counter, so a page that extracted 1,200
    # items returned 500 and read downstream exactly like a page that had 500, and a 40,000-char
    # review reached the KG truncated and read as whole. This module's own rule is that the silent
    # drop is the failure mode, not the drop itself — so the counter is part of the clamp, and it
    # is asserted here against the REAL ledger (`record_extract_event` is lifted, not stubbed).
    #
    # Both clamps ran above, so the counters are read rather than re-provoked: re-provoking would
    # test a fresh call instead of the one whose OUTPUT the checks above just asserted on.
    _led38 = _P11.get("_EXTRACT_LEDGER") or {}
    check("G38 …and the text clamp is COUNTED, not silent",
          _led38.get("clamped_text", 0) >= 1,
          f"(clamped_text={_led38.get('clamped_text')!r}) — an uncounted clamp puts a truncated "
          f"body in the graph that reads as a whole one")
    check("G38 …and the items-per-page clamp is COUNTED, not silent",
          _led38.get("clamped_items", 0) >= 1,
          f"(clamped_items={_led38.get('clamped_items')!r}) — this is the clamp that discards whole "
          f"RECORDS, so it must be the loudest of the four, not the quietest")
    # NON-VACUITY: the counters must be capable of reading zero, or the two checks above pass on any
    # ledger at all. A fresh page that clamps nothing must leave them alone.
    _base38 = dict(_led38)
    _p11_run(_sani38, {"type": "review", "text": "short enough", "title": "t"})
    _p11_run(_safe38, [dict(_M_GOOD, text=f"only a few {i}") for i in range(3)])
    check("G38 (non-vacuity) an unclamped page moves neither counter",
          (_P11.get("_EXTRACT_LEDGER") or {}).get("clamped_text") == _base38.get("clamped_text")
          and (_P11.get("_EXTRACT_LEDGER") or {}).get("clamped_items") == _base38.get("clamped_items"),
          f"(before={_base38.get('clamped_text')}/{_base38.get('clamped_items')} "
          f"after={(_P11.get('_EXTRACT_LEDGER') or {}).get('clamped_text')}/"
          f"{(_P11.get('_EXTRACT_LEDGER') or {}).get('clamped_items')})")
    print("      `fields` clamping is NOT re-checked here — G18 owns it end to end")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G39 an extraction that found nothing says ZERO, not 'a page that worked'")

# WHY THIS IS ITS OWN GATE. A page that extracted nothing and a page that extracted well produce the
# same shaped record, the same "Saved" line and the same entry in the run file. If no number anywhere
# states the item count, the two are indistinguishable — and "the scrape ran fine, the graph is
# empty" is the hardest failure in this subsystem to notice. C10, one level up: a missing measurement
# and a measured zero must never render alike.
if _p11_missing:
    skip("G39 zero is reported as zero", "definitions could not be extracted — see G37")
else:
    _safe39 = _P11["_safe_items"]
    _e0_39, _e0_err39 = _p11_run(_safe39, [])
    _e1_39, _e1_err39 = _p11_run(_safe39, None)
    check("G39 an empty extraction normalises to [] — not None, not a raise",
          _e0_39 == [] and _e1_39 == [],
          f"({_e0_err39 or repr(_e0_39)} / {_e1_err39 or repr(_e1_39)})")
    if _BUILD_SIGNALS is None:
        skip("G39 a zero-item page yields zero signals", f"brain.ingest_scrape ({_BS_ERR})")
    else:
        _z39, _z_err39 = _p11_run(
            _BUILD_SIGNALS, [{"url": "https://reviews.example.com/empty", "index": 0,
                              "parent_url": None,
                              "data": {"page_type": "product_reviews", "items": []}}],
            scrape_id="verify-p11")
        check("G39 …and a zero-item page yields zero signals without raising", _z39 == [],
              f"({_z_err39 or repr(_z39)})")

# THE REPORT ITSELF, asserted on the AST — because the property is not "a number exists somewhere"
# but "the number is emitted by a statement that is NOT guarded on the number being non-zero". A
# guarded one prints nothing at exactly the value it was written to reveal.
#
# ⚠️ Name-based, so a count held in a SUBSCRIPT (`_dedup["items_seen"]`) is out of scope by
#    construction and is reported in the inventory line rather than silently counted as coverage.
_ITEM_COUNT_VARS = {"raw_item_count", "_items"}
_REPORT_FNS = ("print", "_add_log", "info", "warning", "error")
_uncond39, _guarded39 = [], []
_parents39 = parent_map(SCRAPER_AST)
for _n39 in ast.walk(SCRAPER_AST):
    if not (isinstance(_n39, ast.Call) and isinstance(_n39.func, (ast.Name, ast.Attribute))):
        continue
    _fn39 = _n39.func.id if isinstance(_n39.func, ast.Name) else _n39.func.attr
    if _fn39 not in _REPORT_FNS:
        continue
    _vars39 = {v.id for v in ast.walk(_n39) if isinstance(v, ast.Name)} & _ITEM_COUNT_VARS
    if not _vars39:
        continue
    # Guarded ON THE COUNT ITSELF (`if _items:`), not merely guarded by anything: an enclosing
    # `if output_file.exists()` is a different condition and cannot hide a zero.
    _on_count39 = any(
        _br == "body" and ({v.id for v in ast.walk(_t) if isinstance(v, ast.Name)} & _vars39)
        for _t, _br in if_guards(_n39, _parents39))
    (_guarded39 if _on_count39 else _uncond39).append((_n39.lineno, sorted(_vars39)))
print(f"      item-count reports — unconditional: {_uncond39 or 'NONE'}   "
      f"guarded on the count itself: {_guarded39 or 'none'}")
check("G39 the extracted-item count is reported by at least one UNCONDITIONAL statement",
      bool(_uncond39),
      "— with every report guarded on the count being truthy, the one value that needs saying is "
      "the one value that never gets said")
if _guarded39:
    print(f"      INVENTORY (not a failure — an unconditional report exists above): the run "
          f"summary's own item line at line(s) {[l for l, _ in _guarded39]} IS guarded on the "
          f"count, so a zero-item run prints no item line THERE. `cost/item` genuinely needs the "
          f"guard (it divides by the count); the COUNT itself does not, and could be printed above "
          f"it — the same C10 argument the cache line 15 lines earlier makes for itself.")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G40 the informative-text budget is applied BEFORE the prompt — and what it does not bound")

# THE PROPERTY, AND ITS PURPOSE CLAUSE. `informative_page_text` truncates to
# SCRAPER_MAX_INFORMATIVE_CHARS and must do so before the prompt is assembled: a cap applied
# afterwards bounds what we STORE, not what we PAY FOR. But the cap exists only so that a huge page
# cannot silently become a huge bill — so proving the slice happens while the bill stays unbounded
# would be a gate passing over a broken protection. That is the exact shape this file already records
# for G31-G36, which is why the last check measures the whole page-derived model input rather than
# only the piece the budget covers.
_IPT_DEF = find_def(SCRAPER_AST, "informative_page_text")
check("G40 informative_page_text exists", _IPT_DEF is not None)
check("G40 process_html exists", _PH11 is not None)

# ── (1) THE CAP LIVES IN THE FUNCTION'S OWN RETURN, so every caller inherits it and no call site can
#        forget it. Structural: the subscript naming the knob sits inside a Return.
_cap_in_return40 = bool(_IPT_DEF) and any(
    isinstance(_s, ast.Subscript)
    and any(isinstance(v, ast.Name) and v.id == "SCRAPER_MAX_INFORMATIVE_CHARS"
            for v in ast.walk(_s.slice))
    for _r in ast.walk(_IPT_DEF) if isinstance(_r, ast.Return) for _s in ast.walk(_r))
check("G40 the budget is applied inside informative_page_text's own return", _cap_in_return40,
      "— applied at a call site instead, the next caller inherits nothing")

# ── (2) ORDER, BY STATEMENT INDEX (a claim about control flow; a line-number comparison is not, and
#        moves under any edit above it).
_i_body40 = _assign_idx("body", value_calls="informative_page_text")
_i_content40 = _assign_idx("content", value_reads="body")
_i_prompt40 = _assign_idx("full_prompt")
_i_model40 = _ph11_idx(lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                       and n.func.id == GEN)
print(f"      statement order in process_html: body={_i_body40}  content={_i_content40}  "
      f"full_prompt={_i_prompt40}  model call={_i_model40}")
check("G40 `body` is budgeted BEFORE the prompt is assembled",
      _i_body40 is not None and _i_prompt40 is not None and _i_body40 < _i_prompt40,
      f"(body at stmt {_i_body40}, full_prompt at stmt {_i_prompt40})")
check("G40 …and before the model call, so the cap bounds what is PAID FOR, not just what is kept",
      _i_body40 is not None and _i_model40 is not None and _i_body40 < _i_model40,
      f"(body at stmt {_i_body40}, model call at stmt {_i_model40})")
# …and the budgeted string is genuinely what reaches the prompt. Without this, (2) proves an
# ordering between two statements that need not be related at all.
# ⚠️ EVERY f-string prompt, not ANY of them. process_html assembles TWO — the generic one and the
#    schema-driven replacement — and `any` is satisfied by whichever still carries the body while the
#    other quietly stops. Found by mutation: deleting {content} from the generic prompt changed
#    nothing. The `re.sub`/`+=` rewrites in the killed V2 arm are Call/AugAssign nodes, not
#    JoinedStr, so they are correctly out of scope rather than excluded by name.
_prompt_fstrings40 = [n for n in ast.walk(_PH11 or ast.Module(body=[], type_ignores=[]))
                      if isinstance(n, ast.Assign) and isinstance(n.value, ast.JoinedStr)
                      and any(isinstance(t, ast.Name) and t.id == "full_prompt" for t in n.targets)]
_carry40 = [any(isinstance(v, ast.Name) and v.id == "content" for v in ast.walk(n.value))
            for n in _prompt_fstrings40]
check("G40 the budgeted text is what the prompt actually carries (body → content → full_prompt)",
      _i_content40 is not None and len(_prompt_fstrings40) >= 2 and all(_carry40),
      f"(content built from body at stmt {_i_content40}; {sum(_carry40)} of "
      f"{len(_prompt_fstrings40)} f-string prompts carry it)")

# ── (3) BEHAVIOURAL — the real function, on a document far over the cap.
if _p11_missing or _IPT_DEF is None:
    skip("G40 the budget is real", "definitions could not be extracted — see G37")
elif _BS11 is None:
    skip("G40 the budget is real", f"bs4 unavailable ({_BS11_ERR})")
else:
    _CAP_I = _P11["SCRAPER_MAX_INFORMATIVE_CHARS"]
    _ipt40 = _P11["informative_page_text"]
    _huge40 = ("<html><body>" + "".join(f"<p>{'word ' * 40}</p>" for _ in range(6000))
               + "</body></html>")
    _out40, _out_err40 = _p11_run(_ipt40, _huge40, _BS11(_huge40, "html.parser"))
    _out40 = _out40 if isinstance(_out40, str) else ""
    print(f"      body extractor: {_TF_WHY}   raw html {len(_huge40):,} chars → "
          f"informative {len(_out40):,}   (budget {_CAP_I:,})")
    check(f"G40 a {len(_huge40) // 1000}k-char page is truncated to the {_CAP_I:,}-char budget",
          _out_err40 is None and 0 < len(_out40) <= _CAP_I,
          f"({_out_err40 or format(len(_out40), ',') + ' chars'})")

    # ── (4) NON-VACUITY BY MUTATION. Remove the slice from the REAL function and re-execute it: if
    #        the output stays under the cap anyway, the check above was measuring the fixture.
    import copy as _copy40

    class _KillSlice40(ast.NodeTransformer):
        def visit_Subscript(self, node):
            self.generic_visit(node)
            if any(isinstance(v, ast.Name) and v.id == "SCRAPER_MAX_INFORMATIVE_CHARS"
                   for v in ast.walk(node.slice)):
                return node.value
            return node

    _mut40 = ast.fix_missing_locations(_KillSlice40().visit(_copy40.deepcopy(_IPT_DEF)))
    _applied40 = ast.unparse(_mut40) != ast.unparse(_IPT_DEF)
    check("G40 (setup) the mutation actually changed the source", _applied40,
          "— a replacement that silently did not match reports a false 'not caught'")
    if _applied40:
        _mns40 = dict(_P11)
        exec(compile(ast.Module(body=[_mut40], type_ignores=[]), SCRAPER_PATH, "exec"), _mns40)
        _unb40, _unb_err40 = _p11_run(_mns40["informative_page_text"], _huge40,
                                      _BS11(_huge40, "html.parser"))
        check("G40 …and without it the same page comes back OVER the budget",
              isinstance(_unb40, str) and len(_unb40) > _CAP_I,
              f"({_unb_err40 or format(len(_unb40 or ''), ',') + ' chars'} vs {len(_out40):,} "
              f"capped) — so the slice IS the mechanism")

    # ── (5) THE PURPOSE CLAUSE, MEASURED. `body` is one of three page-derived blocks in the prompt.
    #        REVIEW METADATA is built from soup.find_all("article") with NO cap on the NUMBER of
    #        articles — only per-article caps ([:15] time tags, [:12] microdata dates) — and it is
    #        interpolated into full_prompt as json.dumps(review_metadata, indent=2). So the budget
    #        bounds the piece it covers while the page decides the size of a sibling piece.
    #
    #        The block is NOT re-implemented here: the real statements are lifted out of process_html
    #        by statement index and executed, so what is measured is what ships.
    _rm_from40 = _ph11_idx(lambda n: isinstance(n, ast.Assign) and isinstance(n.value, ast.List)
                           and any(isinstance(t, ast.Name) and t.id == "review_metadata"
                                   for t in n.targets))
    _rm_to40 = _assign_idx("date_ai_prefix")
    _rm_in_prompt40 = bool(_PH11) and any(
        isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "full_prompt" for t in n.targets)
        and any(isinstance(v, ast.Name) and v.id == "review_metadata" for v in ast.walk(n.value))
        for n in ast.walk(_PH11))
    check("G40 (anchor) REVIEW METADATA is genuinely interpolated into the prompt", _rm_in_prompt40,
          "— if it were not, the measurement below would be about dead code")
    check("G40 (anchor) the review-metadata block could be lifted out of process_html",
          _rm_from40 is not None and _rm_to40 is not None and _rm_from40 < _rm_to40,
          f"(stmts {_rm_from40}..{_rm_to40}) — a missing anchor is a failure OF THIS GATE, so it "
          f"goes red rather than skipping the measurement it exists to take")
    if _rm_in_prompt40 and _rm_from40 is not None and _rm_to40 is not None and _rm_from40 < _rm_to40:
        _sizes40 = {}
        for _n_art40 in (10, 500, 5000):
            _html40 = ("<html><body>" + "".join(
                f'<article><time datetime="2024-01-0{(i % 9) + 1}T10:00:00Z">{i} days ago</time>'
                f"<p>review body {i}</p></article>" for i in range(_n_art40)) + "</body></html>")
            _rns40 = {"soup": _BS11(_html40, "html.parser"), "json": json}
            _rm_ok40 = _p11_run(
                lambda: exec(compile(ast.Module(body=_PH11.body[_rm_from40:_rm_to40],
                                                type_ignores=[]), SCRAPER_PATH, "exec"), _rns40))[1]
            _bod40, _ = _p11_run(_ipt40, _html40, _BS11(_html40, "html.parser"))
            _sizes40[_n_art40] = (len(json.dumps(_rns40.get("review_metadata", []), indent=2)),
                                  len(_bod40 or ""))
        for _n_art40, (_meta40, _bod40) in _sizes40.items():
            print(f"      {_n_art40:>5} <article> → REVIEW METADATA {_meta40:>10,} chars   "
                  f"budgeted body {_bod40:>9,}   (budget {_CAP_I:,})")
        _worst40 = max(_sizes40)
        _meta_w40, _body_w40 = _sizes40[_worst40]
        # The THIRD page-derived block, for completeness: pagination_context IS bounded
        # (`pagination_links[:30]`), so the story is two of three bounded and one not — which is a
        # sharper statement than "something is unbounded" and is why this is asserted rather than
        # assumed.
        _pag_capped40 = bool(_PH11) and any(
            isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name)
            and n.value.id == "pagination_links" and isinstance(n.slice, ast.Slice)
            for n in ast.walk(_PH11))
        check("G40 the pagination block IS bounded (pagination_links[:N])", _pag_capped40,
              "— the third page-derived block; named here so the failure below is precise about "
              "WHICH input is unbounded rather than vague about the prompt as a whole")
        check("G40 the whole page-derived model input is bounded, not just the budgeted piece",
              _meta_w40 <= _CAP_I,
              f"(REVIEW METADATA reached {_meta_w40:,} chars from {_worst40:,} <article> tags — "
              f"{_meta_w40 / max(1, _body_w40):.1f}x the budgeted body and "
              f"{_meta_w40 / _CAP_I:.1f}x the whole {_CAP_I:,}-char budget, uncapped, with the PAGE "
              f"deciding how many articles it has). The budget bounds `body`; nothing bounds this, "
              f"so a huge page CAN still become a huge bill")

# ── P11 INVENTORY. What these four gates do NOT cover, said out loud rather than implied by absence.
#    Each line is a claim somebody could reasonably think G37-G40 already made.
print("\n      P11 INVENTORY — measured or reasoned, but NOT asserted by G37-G40:")
print("      · `_run_queue`'s `page_texts` set-comprehension raises TypeError: unhashable type on a"
      " dict/list `text`, OUTSIDE any try — measured directly, but the gate cannot reach it: it is"
      " an inner async def whose enclosing function needs a live driver. G37 states it in prose.")
print("      · the RUN-level receipt (`scrape_multiple_urls_to_file`'s return dict and the"
      " `_status.json` tracker) carries NO item count at all — `total_scraped` counts PAGES. G39"
      " passes on the post-process log, which is a HUMAN report; nothing machine-readable says how"
      " many items a run extracted, so a consumer of the receipt still cannot tell 0 from 20.")
print("      · a zero-item page is still appended to `all_results` and still prints its Saved line."
      " Arguably correct — the page WAS fetched — so it is recorded, not failed.")
print("      · `_dedup[\"items_seen\"]` is a SUBSCRIPT, so G39's Name-based guard scan cannot see it"
      " by construction; it is a run-level dedup counter, not an extraction count.")
print("      · nothing here proves `process_html`'s OUTPUT is what `_safe_items` receives —"
      " `scrape_and_extract` is async and calls the model, so that seam is untested offline.")
print("      · the prompt-driven and killed line-range arms are NOT re-checked: G17-G21 own them.")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# D2/D3/D8 — GROUNDING. The model path had no contract against the page it read, and a real-site
# validation run measured what that costs: 60 items carrying an invented date from a site that
# publishes none, and 33 items of prose that appears nowhere on the page it claims to come from.
#
# EVERY CHECK BELOW EXECUTES THE REAL FUNCTIONS OVER REAL COMMITTED FIXTURE BYTES. Nothing here
# asserts on a source string — the whole point is that a rule can be present and wrong.
#
# ⚠️ THE FIXTURES CARRY THE THREE SHAPES THAT MATTER, and each is named because a later worker
#    re-picking a fixture by feel would silently gut a check:
#      · consent_wall     320 content tokens, ZERO date evidence — a real content page that
#                         publishes no date. This is books.toscrape's shape exactly, and it is what
#                         makes "an invented date has nowhere to hide" testable offline.
#      · infinite         its ONLY date evidence (2026-07-07) is COMPOSED — the page contains no
#                         literal ISO string anywhere. This is blog.rust-lang.org's shape, where the
#                         model composed a CORRECT date from a year and a day in different nodes.
#                         It is the false-positive case, and it is why (4) in
#                         `_ground_supported_dates` exists.
#      · static_page1     literal ISO dates. The ordinary case.
# ⚠️ THE HELPERS A LIFTED FUNCTION CALLS MUST BE LIFTED TOO. This block used to name its
# dependencies by hand and the list rotted TWICE IN ONE DAY — once at import (`_GROUND` is a
# comprehension over `_GROUND_ZERO`, so naming only `_GROUND` crashed the whole gate with no tally)
# and once at run time (naming only the public entry points made `ground_items` raise
# `NameError: ground_phrase_supported` after hundreds of passing checks had already printed). It is
# now resolved to a FIXED POINT by `lift_closure`; see its docstring for why guessing the next five
# names is the same mistake one level up.
#
# THESE ARE THE ROOTS — the names this gate ASSERTS ai_web_scraper.py still defines. Everything they
# transitively need is INFERRED, so the owner of that file can add a helper without silently
# breaking this one.
# `apply_boilerplate_strip` and `_partial_read_marks` are ROOTS, not incidental dependencies:
# N6 moved the boilerplate pass out of `ground_items` into a function with TWO call sites (the model
# path AND the deterministic one), and N4 added the partial-read marks the attribution block writes.
# Both are reached by G43's exec'd block, which resolves names from THIS namespace.
_GRND_NAMES = ["_ground_tokens", "_ground_supported_dates", "page_grounding", "ground_coverage",
               "ground_items", "grounding_ledger", "reset_grounding_ledger",
               "ground_phrase_supported", "strip_shared_boilerplate",
               "apply_boilerplate_strip", "_partial_read_marks",
               # G43 execs the attribution block, which calls this inside a bare
               # `except Exception: pass`. Absent from this list, `_grnd()` returns None, `None(…)`
               # raises TypeError, and the exception handler eats it — so the D6/D10 override read
               # as "declined on the evidence" when it had never run. Declaring the NAME in the exec
               # namespace was not enough; it has to resolve to the real function.
               "settle_pagination",
               # THE HUB-SEED READER, for exactly the same reason as `settle_pagination` above: the
               # attribution block calls it inside a bare `except Exception: pass`, so a name that
               # does not resolve here becomes a swallowed TypeError and the drill-down silently
               # never runs under exec while reading as though the page offered no list link.
               "_drilldown_href", "_safe_items"]
# The KNOBS under test. Not needed to make the closure resolve (every one of them is already
# reachable from a root), but named on purpose: a knob that vanished from the file would otherwise
# be reported as "the closure got smaller" rather than as the deleted rule it is, and G44/G45 read
# these values out of the lifted namespace as the shipped defaults.
_GRND_KNOBS = frozenset({
    "SCRAPER_GROUND", "SCRAPER_GROUND_DATES", "SCRAPER_GROUND_MIN_COVERAGE",
    "SCRAPER_GROUND_MIN_TOKENS",
    # the phrase-support rule (fabrications kept 21/21 -> 0/21 at an unchanged false-positive rate)
    "SCRAPER_GROUND_PHRASE", "SCRAPER_GROUND_PHRASE_N", "SCRAPER_GROUND_PHRASE_MIN_WORDS",
    "SCRAPER_GROUND_PHRASE_CAP",
    # shared-boilerplate stripping, which grounding structurally cannot see (site chrome IS on the page)
    "SCRAPER_BOILERPLATE", "SCRAPER_BOILERPLATE_N", "SCRAPER_BOILERPLATE_SHARE",
    "SCRAPER_BOILERPLATE_MIN_ITEMS", "SCRAPER_BOILERPLATE_MIN_KEEP"})


class _GrndLog:
    """`ground_items` logs its drops, and a gate that silently swallowed those would not notice if
    the 'said out loud, always' contract were deleted. Captured, then asserted on."""

    def __init__(self):
        self.lines = []

    def warning(self, m):
        self.lines.append(str(m))

    info = debug = error = warning


_GRND_LOG = _GrndLog()
# `datetime` the CLASS, exactly as ai_web_scraper binds it (`from datetime import datetime`). Lifted
# functions run in a namespace this gate supplies, so a name bound the other way here would be a
# gate-only TypeError on the one branch that rejects an impossible calendar date.
from datetime import datetime as _grnd_datetime                             # noqa: E402

_grnd_ns, _grnd_missing, _grnd_closure = lift_closure(
    _GRND_NAMES,
    {"re": re, "os": os, "json": json, "log": _GRND_LOG, "datetime": _grnd_datetime,
     "BeautifulSoup": _BS,
     # Adding the hub-seed reader to `_GRND_NAMES` widened this closure into module-level state that
     # needs stdlib the old set never reached (`_LLM_LOCK = threading.Lock()`), plus the two stdlib
     # names the numbered-paginator and shape-C readers use. Supplying the MODULES is right: the
     # closure must execute the scraper's own definitions rather than a gate re-declaration of them.
     "threading": __import__("threading"), "time": __import__("time"),
     "urlparse": urlparse, "urljoin": urljoin,
     "parse_qs": __import__("urllib.parse", fromlist=["parse_qs"]).parse_qs},
    also=_GRND_KNOBS)


def _grnd(name):
    return _grnd_ns.get(name)


def _grnd_required(name):
    """`_grnd`, but a name that did not lift RAISES instead of returning None.

    ⚠️ THE None IS THE HAZARD. Every consumer of a lifted function in the G43 exec namespace is
    reached from inside a bare `except Exception: pass`, so `None(…)` → TypeError → swallowed, and
    the assertion over it goes green having measured a dead branch. MEASURED: `settle_pagination`
    was absent from `_GRND_NAMES`, so declaring the NAME in the namespace changed nothing and the
    D6/D10 pagination check still read the model's unfiltered answer. Use this for anything whose
    absence would be silent.
    """
    fn = _grnd_ns.get(name)
    if not callable(fn):
        raise NameError(
            f"{name!r} did not lift out of ai_web_scraper — add it to _GRND_NAMES. "
            f"(missing from the closure: {sorted(_grnd_missing)[:6]})")
    return fn


def _grnd_page(fixture):
    """(index, why_not) for a committed fixture, through the REAL page_grounding."""
    if FX is None:
        return None, f"fixture loader unavailable ({_FX_ERR})"
    try:
        return _grnd("page_grounding")(FX.load(fixture)), ""
    except Exception as exc:                                                        # noqa: BLE001
        return None, f"{type(exc).__name__}: {exc}"


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G41 D2 — a date the page does not contain is not a date")

if _grnd_missing or _BS is None:
    skip("G41 date grounding", f"could not lift {sorted(_grnd_missing)} / bs4={_BS_ERR or 'ok'}")
else:
    _sup = _grnd("_ground_supported_dates")

    # ── (1) THE DEFECT, on the fixture that has its shape. A real content page (320 content tokens)
    #        that publishes no date supports NO date — so any date on an item from it is invented.
    _cw, _why41 = _grnd_page("consent_wall")
    if _cw is None:
        skip("G41 a page with no date evidence supports no date", _why41)
    else:
        check("G41 a real content page that publishes NO date supports ZERO dates",
              _cw["dates"] == set() and len(_cw["tokens"]) > 100,
              f"(consent_wall: {len(_cw['dates'])} dates from {len(_cw['tokens'])} content tokens) "
              f"— this is books.toscrape's shape: plenty of text, not one date anywhere")
        check("G41 …so the exact date the model invented there is NOT supported",
              "2024-03-15" not in _cw["dates"] and "2024-06-24" not in _cw["dates"],
              "— the two dates the real run put on 60 books.toscrape items")

    # ── (2) THE ORDINARY CASE. A literal ISO the page prints IS supported — without this the check
    #        above is satisfied by a function that returns the empty set for everything.
    _sp1, _why41b = _grnd_page("static_page1")
    if _sp1 is None:
        skip("G41 a literal date on the page IS supported", _why41b)
    else:
        _iso41 = sorted(set(re.findall(r"\b\d{4}-\d{2}-\d{2}\b", FX.load("static_page1"))))
        check("G41 (non-vacuity) every literal ISO date the page prints IS supported",
              bool(_iso41) and all(d in _sp1["dates"] for d in _iso41),
              f"({len(_iso41)} literal dates, {sum(1 for d in _iso41 if d in _sp1['dates'])} "
              f"supported) — so an empty answer above is the page, not a dead function")

    # ── (3) THE FALSE-POSITIVE CASE, and the reason the rule composes at all. This fixture's only
    #        date evidence is assembled from a year and a day in DIFFERENT nodes — exactly how
    #        blog.rust-lang.org renders ("Posts in 2024" … "Nov. 6"), where the model produced a
    #        CORRECT date that a literal-match rule would have nulled.
    _inf, _why41c = _grnd_page("infinite")
    if _inf is None:
        skip("G41 a composed date is supported", _why41c)
    else:
        _lit41 = set(re.findall(r"\b\d{4}-\d{2}-\d{2}\b", FX.load("infinite").lower()))
        check("G41 a date the page COMPOSES from a year and a day in different nodes is supported",
              bool(_inf["dates"]) and not (_inf["dates"] & _lit41),
              f"(evidence {sorted(_inf['dates'])}, literal ISO in source: {sorted(_lit41) or 'none'}) "
              f"— nulling this would be a false positive on the very field the rule protects")

    # ── (4) The composition is bounded by the page, not open-ended: a month/day with NO year
    #        anywhere supports nothing, and an impossible calendar date is never admitted.
    check("G41 a month/day with no year anywhere on the page supports no date",
          _sup("posted on nov. 6 and again on dec. 14") == set(),
          "— composition needs BOTH halves; without this the rule would invent the year itself")
    check("G41 an impossible calendar date is never supported",
          "2024-02-31" not in _sup("2024-02-31 and 2024-02-29"),
          "— and the real leap day beside it IS, so this is a calendar check, not a blanket reject")
    check("G41 (anchor) …the valid leap day on that same string IS supported",
          "2024-02-29" in _sup("2024-02-31 and 2024-02-29"))
    check("G41 a numeric date is admitted in BOTH field orders",
          {"2024-11-06", "2024-06-11"} <= _sup("posted 06/11/2024"),
          "— 06/11 is 6 November to most of the world and 11 June in the US and the page does not "
          "say which; admitting both keeps a correct reading rather than nulling one hemisphere")

    # ── (5) THE CONSEQUENCE, through the real ground_items: an unsupported date is NULLED and the
    #        item SURVIVES — the rest of it is still the page's.
    if _cw is not None:
        _grnd("reset_grounding_ledger")()
        # ⚠️ A CONTIGUOUS RUN OF THE PAGE'S OWN TEXT, not a bag of its tokens. This was
        # `" ".join(sorted(_cw["tokens"])[:40])` — the page's vocabulary in ALPHABETICAL order,
        # which passes token COVERAGE while sharing no verbatim phrase with the page. That is
        # exactly the recombination the phrase-support rule was added to catch, so the fixture
        # became a fabrication by construction and this check started failing on correct code.
        # G41 is about DATES: the text must be unambiguously the page's so the date is the only
        # unsupported thing left, otherwise the check cannot isolate what it claims to test.
        # Built from the page's OWN verbatim 4-grams, which `page_grounding` already exposes:
        # each phrase is a contiguous run of real page text, so the body passes both coverage and
        # phrase support and the DATE is the only thing left unsupported.
        _ph41 = sorted(_cw.get("phrases") or [])[:10]
        _body41 = (" ".join(" ".join(p) if isinstance(p, tuple) else str(p) for p in _ph41)
                   or " ".join(sorted(_cw["tokens"])[:40]))
        _it41 = [{"type": "review", "text": _body41, "date": "2024-03-15", "rating": 5.0}]
        _kept41 = _grnd("ground_items")(_it41, _cw, "example.com")
        check("G41 an unsupported date is NULLED and the item is KEPT",
              len(_kept41) == 1 and _kept41[0].get("date") is None
              and _kept41[0].get("rating") == 5.0,
              # ⚠️ Never index into `_kept41` here: when the check FAILS the list is usually EMPTY,
              # and an IndexError in a failure message replaces a readable red with a traceback.
              f"(kept {len(_kept41)} item(s): {_kept41}) — the date was never the page's; the rest "
              f"of the item still is")
        check("G41 …and the nulling is counted in the receipt, not just logged",
              _grnd("grounding_ledger")()["dates_dropped"] == 1,
              f"({_grnd('grounding_ledger')()['dates_dropped']})")
        _lg41 = _grnd("reset_grounding_ledger")
        check("G41 …and said out loud", any("not supported anywhere on this page" in m
                                            for m in _GRND_LOG.lines),
              "— a silent null is the failure mode this rebuild exists to remove")
    if _sp1 is not None:
        _grnd("reset_grounding_ledger")()
        _real41 = sorted(re.findall(r"\b\d{4}-\d{2}-\d{2}\b", FX.load("static_page1")))[0]
        # Same correction as the sibling above: contiguous page phrases, not a sorted token bag —
        # otherwise this "non-vacuity" check is itself testing a fabrication.
        _ph41b = sorted(_sp1.get("phrases") or [])[:10]
        _body41b = (" ".join(" ".join(p) if isinstance(p, tuple) else str(p) for p in _ph41b)
                    or " ".join(sorted(_sp1["tokens"])[:40]))
        _k41b = _grnd("ground_items")([{"text": _body41b, "date": _real41}], _sp1, "example.com")
        check("G41 (non-vacuity) a SUPPORTED date survives untouched",
              len(_k41b) == 1 and _k41b[0].get("date") == _real41,
              # No `_k41b[0]` in the message: on failure the list is empty and an IndexError here
              # replaces a readable red with a traceback — which is how this gate stopped reporting
              # a tally at all.
              f"(kept {len(_k41b)} item(s): {_k41b}, expected date {_real41!r}) — so a null above "
              f"is the page's silence, not a function that nulls everything")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G42 D3 — extracted text must be supported by the page it came from")

if _grnd_missing or _BS is None or FX is None:
    skip("G42 text grounding", f"could not lift {sorted(_grnd_missing)} / bs4={_BS_ERR or 'ok'}")
else:
    _cov = _grnd("ground_coverage")
    _CONTENT_FX = ["static_page1", "static_page2", "static_page3", "loadmore", "infinite",
                   "virtualised", "jsonld", "nextdata", "loadmore_exhausted"]
    _idxs42 = {}
    for _n in _CONTENT_FX:
        _i, _w = _grnd_page(_n)
        if _i is not None and _i["tokens"]:
            _idxs42[_n] = _i

    # ── (1) THE POSITIVE CONTROL, over real bytes. Text taken VERBATIM from a page scores at its
    #        ceiling on that page. A rule that dropped these would be worse than the bug.
    _pos42 = []
    for _n, _i in _idxs42.items():
        _txt = " ".join(list(_i["tokens"])[:30])
        _pos42.append((_n,) + _cov(_txt, _i))
    check("G42 text taken verbatim from a page is fully supported by it",
          bool(_pos42) and all(c == 1.0 for _, c, _t in _pos42),
          f"({len(_pos42)} fixtures, min {min((c for _, c, _t in _pos42), default=0):.3f})")

    # ── (2) THE NEGATIVE CONTROL — the same text against a DIFFERENT page. By construction that
    #        text is not supported there, which is the identical claim a fabrication makes.
    _neg42 = []
    for _a, _ia in _idxs42.items():
        _txt = " ".join(list(_ia["tokens"])[:30])
        for _b, _ib in _idxs42.items():
            if _a != _b:
                _neg42.append((_a, _b, _cov(_txt, _ib)[0]))
    _T42 = _grnd_ns.get("SCRAPER_GROUND_MIN_COVERAGE")
    _caught42 = sum(1 for _, _, c in _neg42 if c < _T42)
    check("G42 the same text scored against a DIFFERENT page is not supported by it",
          bool(_neg42) and _caught42 >= int(len(_neg42) * 0.75),
          f"({_caught42}/{len(_neg42)} cross-page pairs fall under the {_T42:.0%} threshold; the "
          f"rest are fixtures that are deliberate VARIANTS of one another, where a high score is "
          f"correct rather than a miss)")

    # ── (3) THE ACTUAL D3 SHAPE: prose ABOUT the page's topic, with invented specifics. This is the
    #        case a naive keyword check passes and this rule must not.
    _para42 = ("The team is excited to announce that the next iteration of the system, known as "
               "Polonius, aims to improve its ability to understand and enforce the rules, and is "
               "still under development so it may not yet be as robust as the current one.")
    if "static_page1" in _idxs42:
        _c42, _n42 = _cov(_para42, _idxs42["static_page1"])
        check("G42 topical prose with invented specifics is NOT supported",
              _c42 < _T42, f"(coverage {_c42:.3f} over {_n42} content words, threshold {_T42:.0%}) "
                           f"— this is the blog.rust-lang.org paragraph shape")

    # ── (4) A FIELD JOIN MUST PASS. The prompt legitimately asks the model to join fields, and
    #        §0ca killed the line-range arm for forcing verbatim text. If a join failed here the
    #        rule would be re-litigating a decision that was already measured and settled.
    if "static_page1" in _idxs42:
        _toks42 = list(_idxs42["static_page1"]["tokens"])
        _join42 = f"{_toks42[0]} · {_toks42[1]} — {_toks42[2]} / {_toks42[3]} ({_toks42[4]})"
        check("G42 a field JOIN — the shape the prompt asks for — passes",
              _cov(_join42, _idxs42["static_page1"])[0] >= _T42,
              f"(coverage {_cov(_join42, _idxs42['static_page1'])[0]:.3f}) — punctuation and "
              f"separators are not content words, so joining fields cannot fail the rule")

    # ── (5) STOPWORDS ARE THE DISCRIMINANT, measured rather than asserted. Scored WITH function
    #        words a fabrication borrows the page's "the/and/is" for free and its score rises.
    if "static_page1" in _idxs42:
        _tk = _grnd("_ground_tokens")
        # ⚠️ ONE VARIABLE AT A TIME. The first version of this check scored the "with stopwords" arm
        #    against the RAW FIXTURE FILE and the "without" arm against page_grounding's EXTRACTED
        #    text — so it was comparing two page sources as well as two tokenisers, and it stayed
        #    green under a mutation that deleted stopword handling outright. Both arms now read the
        #    SAME extracted string and differ only in the flag under test. Found by mutation.
        _soup42 = FX.load_soup("static_page1")
        for _t42 in _soup42(["script", "style", "noscript"]):
            _t42.decompose()
        _blob42 = _soup42.get_text(" ", strip=True)

        def _cov42(txt, keep_stop):
            _t = _tk(txt, not keep_stop)
            _p = set(_tk(_blob42, not keep_stop))
            return sum(1 for x in _t if x in _p) / max(1, len(_t))

        _with42, _without42 = _cov42(_para42, True), _cov42(_para42, False)
        check("G42 dropping function words widens the gap rather than narrowing it",
              _without42 < _with42,
              f"(same page text both ways — with stopwords {_with42:.3f} vs without "
              f"{_without42:.3f}) — the stopword-free score is the one that separates, which is why "
              f"the rule drops them; a rule that kept them would score this fabrication higher")

    # ── (6) THE SHORT-TEXT FLOOR. Below it an item is EXEMPT, because one unmatched token in a
    #        3-token string swings coverage by 0.33 — far coarser than the threshold it is compared
    #        against — and the conservative direction for a signal that coarse is to keep.
    if "static_page1" in _idxs42:
        _grnd("reset_grounding_ledger")()
        _floor42 = _grnd_ns.get("SCRAPER_GROUND_MIN_TOKENS")
        _short42 = [{"text": "zzqx wwvy"}]                       # 2 tokens, on NO page
        _kept42 = _grnd("ground_items")(_short42, _idxs42["static_page1"], "example.com")
        check(f"G42 an item under {_floor42} content tokens is exempt, not convicted",
              len(_kept42) == 1, f"({len(_kept42)} kept of 1)")
        _long42 = [{"text": "zzqx wwvy pplm rrtn kkgh ddfj"}]    # 6 tokens, on NO page
        _kl42 = _grnd("ground_items")(_long42, _idxs42["static_page1"], "example.com")
        check("G42 (non-vacuity) …and the same nonsense ABOVE the floor is dropped",
              len(_kl42) == 0,
              "— so the exemption is a floor on a real check, not a check that never fires")

    # ── (7) THE CATASTROPHIC CASE. A page whose text failed to parse would score every item at 0.0
    #        and delete the page — an instrument failure becoming total, silent data loss, which is
    #        strictly worse than the defect being fixed.
    _grnd("reset_grounding_ledger")()
    _empty42 = {"tokens": set(), "dates": set(), "chars": 0}
    _kept_e42 = _grnd("ground_items")([{"text": "a real review body from the page"}] * 4,
                                      _empty42, "example.com")
    check("G42 an EMPTY index skips the check instead of deleting the page",
          len(_kept_e42) == 4, f"({len(_kept_e42)} of 4 kept)")
    check("G42 …and the skip is COUNTED, so it can never read as a page that passed",
          _grnd("grounding_ledger")()["pages_skipped_no_index"] == 1,
          f"({_grnd('grounding_ledger')()['pages_skipped_no_index']}) — a missing measurement and a "
          f"clean result must not render the same way")

    # ── (8) The threshold sits in the MEASURED empty band, not on a slope. Numbers from 208
    #        legitimate model-path items over 24 pages versus the 3 known fabrications.
    check("G42 the shipped threshold sits between the measured fabrications and the legit minimum",
          0.621 < _T42 < 0.789,
          f"(threshold {_T42}; best of 3 real fabrications 0.621, worst of 208 legitimate items "
          f"0.789 — measured, and 0.00% false positives at this value)")

    # ── (9) A NON-DICT ITEM MUST SURVIVE. `ground_items` runs BEFORE `_safe_items`, which is the
    #        function that owns rejecting those — quietly eating them here would move a documented
    #        rejection to a place with no receipt for it.
    _pass42 = _grnd("ground_items")(["a string", None, 7], _idxs42.get("static_page1") or _empty42,
                                    "example.com")
    check("G42 a non-dict item is passed through for _safe_items to reject, not eaten here",
          len(_pass42) == 3, f"({len(_pass42)} of 3)")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G43 D8/D7/D9 — attribution is a fact, the dedup threshold is real, the thin gate is derived")

# ── D8. The two deterministic returns sign their work; the model path signed nothing, so "read by
#       the model" and "attribution lost" were byte-identical downstream. The REAL statements are
#       located by AST and EXECUTED — asserting the source text would prove only that a line exists.
#
# ⚠️ MATCH ON THE AST, NOT ON `ast.dump` TEXT. The first version of this search looked for the
#    string `'"_reader"'` inside `ast.dump(node)` — which renders a string constant as
#    `Constant(value='_reader')`, with no double quotes anywhere. It matched nothing, and reported
#    "the model path does not sign its output" against code that does. A checker that cannot find
#    what it is looking for reads exactly like the defect it is looking for.
def _assigns_key(node, key):
    """True if `node` contains any `<something>["<key>"] = …`."""
    for _x in ast.walk(node):
        if isinstance(_x, ast.Assign):
            for _t in _x.targets:
                if (isinstance(_t, ast.Subscript) and isinstance(_t.slice, ast.Constant)
                        and _t.slice.value == key):
                    return True
    return False


_attr_block = None
for _n in ast.walk(SCRAPER_AST):
    if isinstance(_n, (ast.FunctionDef, ast.AsyncFunctionDef)) and _n.name == "process_html":
        for _s in _n.body:
            if isinstance(_s, ast.Try) and _assigns_key(_s, "_reader"):
                _attr_block = _s
if _attr_block is None:
    check("G43 the model path signs its output", False,
          "— no statement in process_html assigns _reader after the model call")
else:
    # ── THE FREE NAMES THE BLOCK READS, DERIVED — NEVER A HAND-KEPT LIST ────────────────────────
    # The hand-kept version rotted, exactly as its own warning predicted it would, and it did so in
    # BOTH available directions:
    #
    #   · a name read OUTSIDE a try  → NameError out of `exec`, the module dies before its tally,
    #                                  and `run_all_gates` reports "no tally, exit=1" with no named
    #                                  check. MEASURED when the N7 filter was briefly placed inside
    #                                  this block: the whole 672-check scraper gate vanished.
    #   · a name read INSIDE one     → SILENTLY SWALLOWED, which is worse, because the block then
    #                                  behaves DIFFERENTLY HERE THAN IN PRODUCTION and every check
    #                                  over it passes vacuously (§0bw).
    #
    # The second is not hypothetical either. `soup` and `settle_pagination` were undeclared and are
    # read inside a bare `except Exception: pass`, so the D6/D10 pagination override — the fix for
    # the MEASURED rust-lang defect where the model returned an ARTICLE as `next_page` — was DEAD
    # under exec. PROVEN by running both on one input: real `process_html` settles
    # `{"type":"next_page","href":"/some-article/"}` down to `{"type":"none"}`; the exec'd block
    # kept the model's wrong answer. Two checks would have been green over a dead code path.
    #
    # So the list is COMPUTED from the block, the completeness of `_ns` is ASSERTED before anything
    # runs, and a NameError becomes a NAMED FAILING CHECK instead of either failure mode.
    _blk_bound = {_x.id for _x in ast.walk(_attr_block)
                  if isinstance(_x, ast.Name) and isinstance(_x.ctx, ast.Store)}
    _blk_bound |= {h.name for h in ast.walk(_attr_block)
                   if isinstance(h, ast.ExceptHandler) and h.name}
    _blk_free = {_x.id for _x in ast.walk(_attr_block)
                 if isinstance(_x, ast.Name) and isinstance(_x.ctx, ast.Load)
                 and _x.id not in _blk_bound and _x.id not in dir(builtins)}

    def _attr_ns(model_json, *, schema=None, ground=True, page="<p>a page</p>", url="",
                 declines=None):
        """The namespace the block is executed in. One place, so the completeness check is real."""
        from bs4 import BeautifulSoup as _BS43
        return {"json": json, "log": _GRND_LOG, "urlparse": urlparse,
                "text": model_json, "html": page, "current_url": url, "extract_schema": schema,
                "SCRAPER_GROUND": ground, "_declines": list(declines or []),
                "_partial_read_marks": _grnd("_partial_read_marks"),
                "page_grounding": _grnd("page_grounding"), "ground_items": _grnd("ground_items"),
                # ⚠️ THE TWO THAT WERE MISSING. `soup` must be the SAME parse the block would have
                # been handed in production — `process_html` builds it from this page's HTML — or
                # the override is handed an empty document and looks like it declined on the
                # evidence when it never saw any.
                "soup": _BS43(page, "html.parser"),
                # ⚠️ `_grnd` RETURNS None FOR A NAME IT DOES NOT HAVE, and every use of the result
                # here sits inside a bare `except Exception`, so a missing lift becomes a swallowed
                # TypeError and the check above it passes vacuously. Fail loudly instead: an
                # unresolvable name is a defect in this gate and must say so.
                "settle_pagination": _grnd_required("settle_pagination"),
                # Same contract as `settle_pagination`: required, so a missing lift is a NAMED check
                # rather than a vacuous pass.
                "_drilldown_href": _grnd_required("_drilldown_href"),
                "_safe_items": _grnd_required("_safe_items")}

    # ⚠️ BUILDING THE NAMESPACE MUST NOT BE ABLE TO KILL THIS MODULE, and my own first version of
    # this fix could: `_grnd_required` raises, it is called while the dict is built, and that call
    # sat outside any handler — so removing a name from `_GRND_NAMES` produced exactly the "no
    # tally, exit=1" death this section exists to eliminate. MUTATION-CAUGHT. The probe is guarded,
    # the failure is a NAMED CHECK, and the exec-based checks then SKIP (counted, visible) rather
    # than cascading into a wall of confusing reds over a namespace that was never built.
    _ns_error = ""
    try:
        _probe_ns = _attr_ns("{}")
    except Exception as _nse:                                          # noqa: BLE001
        _probe_ns, _ns_error = {}, f"{type(_nse).__name__}: {_nse}"
    check("G43 the exec namespace can be built at all — a name that did not lift is a defect in "
          "THIS gate and is reported with a tally, never as a module that vanishes",
          not _ns_error, _ns_error)

    def _run_attr(model_json, **kw):
        """Execute the REAL grounding/attribution block from process_html.

        A NameError here is a DEFECT IN THIS GATE, not in the scraper, and it is reported as one.
        When the namespace could not be built the block is NOT executed and the model answer comes
        back untouched: every check below then fails on its own terms, loudly, WITH A TALLY and with
        the root cause already named above — which is the whole point. A module that dies inside
        `exec` reports nothing at all, and `run_all_gates` cannot tell it from a crashed dependency.
        """
        if _ns_error:
            return model_json
        _ns = _attr_ns(model_json, **kw)
        exec(compile(ast.Module(body=[_attr_block], type_ignores=[]), SCRAPER_PATH, "exec"), _ns)
        return _ns["text"]

    _undeclared = sorted(_blk_free - set(_probe_ns)) if _probe_ns else sorted(_blk_free)
    check("G43 every free name the attribution block reads is declared in the exec namespace — "
          "an undeclared one either kills this module before its tally or, if it is read inside a "
          "try, silently makes the block behave differently here than in production",
          not _undeclared and not _ns_error, f"undeclared: {_undeclared}")

    # ⚠️ NON-VACUITY: the derivation must actually find names, or the check above is a tautology.
    check("G43 …and the derivation is real (the block does read free names)",
          len(_blk_free) >= 8, f"{len(_blk_free)} free names derived")

    # THE PATH THAT WAS DEAD. `settle_pagination`/`soup` are only reached when the model's answer
    # CARRIES pagination, which no other fixture here does — so this is the fixture that proves the
    # two names are live, and it asserts the production behaviour they exist to produce.
    try:
        _r43p = json.loads(_run_attr(
            json.dumps({"page_type": "reviews",
                        "items": [{"text": "the quick brown fox jumped over the lazy dog today"}],
                        "pagination": {"type": "next_page", "href": "/some-article/",
                                       "has_link": True}}),
            page="<html><body><p>the quick brown fox jumped over the lazy dog today</p>"
                 "<a href='/some-article/'>Read the full story</a></body></html>",
            url="https://x.test/blog"))
        check("G43 the D6/D10 pagination override RUNS under exec — an article link is refused as "
              "a next page, matching what real process_html does with the same input",
              (_r43p.get("pagination") or {}).get("type") == "none",
              f"{_r43p.get('pagination')} — before `soup`/`settle_pagination` were declared this "
              f"read {{'type': 'next_page', …}}, i.e. the override was silently skipped")
    except NameError as _ne:
        check("G43 the attribution block executes without a NameError", False,
              f"{_ne} — a name the block reads is missing from the exec namespace; the gate, not "
              f"the scraper, is what is broken")

    _r43 = json.loads(_run_attr(json.dumps({"items": [], "page_type": "reviews"})))
    check("G43 the model path stamps _reader='model'", _r43.get("_reader") == "model",
          f"({_r43.get('_reader')!r}) — without it a model-read page and an attribution failure "
          f"are byte-identical downstream")
    check("G43 …and _extraction='model' when no schema was given",
          _r43.get("_extraction") == "model", f"({_r43.get('_extraction')!r})")
    _r43b = json.loads(_run_attr(json.dumps({"items": [], "_extraction": "prompt"}),
                                 schema={"fields": [{"name": "x"}]}))
    check("G43 …and a prompt-driven extraction KEEPS its own _extraction, still signed by the model",
          _r43b.get("_extraction") == "prompt" and _r43b.get("_reader") == "model",
          f"({_r43b.get('_extraction')!r} / {_r43b.get('_reader')!r})")

    # The two invariants this block must never break, both of which would be silent.
    _bad43 = "not json at all {{{"
    check("G43 an unparseable model response is returned UNCHANGED, not turned into a failure",
          _run_attr(_bad43) == _bad43,
          "— scrape_and_extract's own try/except handles it, as it did before this block existed")
    check("G43 grounding OFF is recorded, not merely absent",
          json.loads(_run_attr(json.dumps({"items": [{"text": "x"}]}), ground=False))
          .get("_grounded") is False,
          "— an unchecked page must never look like a checked one")
    _r43c = json.loads(_run_attr(
        json.dumps({"items": [{"text": "the quick brown fox jumped over the lazy dog today"}]}),
        page="<html><body>the quick brown fox jumped over the lazy dog today</body></html>"))
    check("G43 (non-vacuity) a grounded page is marked grounded and keeps its supported item",
          _r43c.get("_grounded") is True and len(_r43c.get("items") or []) == 1,
          f"({_r43c.get('_grounded')}, {len(_r43c.get('items') or [])} items)")

# ── D7. `SimhashIndex.__len__` is the number of items indexed, which is 0 at construction — so a
#       truthiness test on it was FALSE at exactly the moment the receipt dict is built, and the
#       receipt reported its own threshold as null on every run while the per-page log said "≤3
#       bits". Executed against the real class, not asserted about.
try:
    import scraper_cache as _sc43
    _sc43_err = ""
except Exception as _e43:                                                           # noqa: BLE001
    _sc43, _sc43_err = None, f"{type(_e43).__name__}: {_e43}"
if _sc43 is None:
    skip("G43 the dedup receipt reports a real threshold", f"scraper_cache ({_sc43_err})")
else:
    _ix43 = _sc43.SimhashIndex()
    check("G43 (anchor) a fresh SimhashIndex is FALSEY — which is what made the bug invisible",
          len(_ix43) == 0 and not _ix43,
          "— it has a real max_dist the whole time; only its item count is zero")
    _recv43 = {"hamming_threshold": (_ix43.max_dist if _ix43 is not None else None),
               "bands": (_ix43.bands if _ix43 is not None else None)}
    check("G43 the dedup receipt reports its real threshold at construction, not null",
          _recv43["hamming_threshold"] == _ix43.max_dist and _recv43["hamming_threshold"] is not None
          and _recv43["bands"] == _ix43.bands,
          f"({_recv43}) — this is the one field that makes duplicates_dropped auditable")
    _src43 = open(SCRAPER_PATH, encoding="utf-8").read()
    check("G43 …and the shipped receipt uses `is not None`, not truthiness",
          "_dedup_index.max_dist if _dedup_index is not None else None" in _src43
          and "_dedup_index.max_dist if _dedup_index else None" not in _src43,
          "— the executed check above cannot see which expression the file actually ships")

# ── D9. The thin-content threshold, re-derived from the corpus rather than re-guessed. Executed:
#       the real module-level Assign is evaluated against an EMPTY environment (a freshly
#       provisioned server has none of these set, so {} is the production default), then measured
#       against the real fixture bytes.
_thin_assign = module_assign("THIN_CONTENT_WORD_THRESHOLD")
if _thin_assign is None or _BS is None or FX is None:
    skip("G43 the thin-content threshold is derived", "assign/bs4/fixtures unavailable")
else:
    _ns43 = {"os": _EnvShim({})}
    exec(compile(ast.Module(body=[_thin_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns43)
    _THIN = _ns43["THIN_CONTENT_WORD_THRESHOLD"]

    def _vwords(fx):
        _s = FX.load_soup(fx)
        for _t in _s(["script", "style", "noscript", "head"]):
            _t.decompose()
        return len(_s.get_text(" ", strip=True).split())

    _REAL43 = ["static_page1", "static_page2", "static_page3", "loadmore", "infinite",
               "virtualised", "jsonld", "nextdata", "loadmore_exhausted", "loadmore_live",
               "infinite_live", "virtualised_live"]
    _real_w = {n: _vwords(n) for n in _REAL43}
    _blocked_w = _vwords("blocked_cloudflare")
    _fires = [n for n, w in _real_w.items() if w < _THIN]
    check("G43 the thin-content gate no longer fires on real content pages",
          not _fires, f"(threshold {_THIN}; would fire on {_fires or 'none'} of "
                      f"{len(_real_w)} content fixtures, thinnest {min(_real_w.values())} words) "
                      f"— at 600 it fired on 17 of 22 measured real pages and bought a model call "
                      f"on each")
    check("G43 …and still fires on the blocked page it exists for",
          _blocked_w < _THIN,
          f"(cloudflare interstitial {_blocked_w} words < {_THIN})")
    check("G43 …with real headroom on BOTH sides of the measured gap",
          _blocked_w * 2 <= _THIN <= min(_real_w.values()) // 2 + 1,
          f"(blocked {_blocked_w} · threshold {_THIN} · thinnest real content fixture "
          f"{min(_real_w.values())}; the real-site corpus put the thinnest content page at 239) "
          f"— a threshold on a slope would be re-tuned by the next page")
    _ns43b = {"os": _EnvShim({"SCRAPER_THIN_CONTENT_WORDS": "77"})}
    exec(compile(ast.Module(body=[_thin_assign], type_ignores=[]), SCRAPER_PATH, "exec"), _ns43b)
    check("G43 (non-vacuity) the threshold is a knob, and the default really comes from the file",
          _ns43b["THIN_CONTENT_WORD_THRESHOLD"] == 77 and _THIN != 77,
          f"(env-set {_ns43b['THIN_CONTENT_WORD_THRESHOLD']}, default {_THIN})")

# ── THE RECEIPT. A drop nobody can count is a silent drop.
if not _grnd_missing:
    _grnd("reset_grounding_ledger")()
    _led43 = _grnd("grounding_ledger")()
    check("G43 the grounding ledger zeroes every counter it declares",
          all(_led43[k] == 0 for k in ("items_checked", "items_dropped", "dates_checked",
                                       "dates_dropped", "pages_skipped_no_index"))
          and _led43["by_domain"] == {},
          f"({_led43})")
    check("G43 …and carries the thresholds that produced the counts",
          _led43["min_coverage"] == _grnd_ns.get("SCRAPER_GROUND_MIN_COVERAGE")
          and _led43["min_tokens"] == _grnd_ns.get("SCRAPER_GROUND_MIN_TOKENS")
          and "enabled" in _led43,
          "— a drop count without the rule that produced it is not auditable")
    _led43["by_domain"]["poison"] = 999
    check("G43 the ledger hands out a DEEP copy, so a consumer cannot corrupt the accounting",
          _grnd("grounding_ledger")()["by_domain"] == {},
          "(same reason llm_ledger copies — this dict is serialised into the status file)")
    _src43b = open(SCRAPER_PATH, encoding="utf-8").read()
    check("G43 the grounding receipt is written into the run's status file",
          '"grounding": grounding_ledger(),' in _src43b,
          "— beside `dedup`, or the counts exist and nobody can read them")
    # ⚠️ AST, not a source split. The first version asked whether the CALL appears before the DEF —
    #    it does not and must not, since the run entry point is 900 lines below the definition — so
    #    it reported a correctly-reset ledger as never reset. Ask the real question instead: is it
    #    called from the run entry point, beside the two ledgers that reset for the same reason?
    _reset_callers = sorted({_f.name for _f in ast.walk(SCRAPER_AST)
                             if isinstance(_f, (ast.FunctionDef, ast.AsyncFunctionDef))
                             for _c in ast.walk(_f)
                             if isinstance(_c, ast.Call) and isinstance(_c.func, ast.Name)
                             and _c.func.id == "reset_grounding_ledger"})
    _llm_reset_callers = sorted({_f.name for _f in ast.walk(SCRAPER_AST)
                                 if isinstance(_f, (ast.FunctionDef, ast.AsyncFunctionDef))
                                 for _c in ast.walk(_f)
                                 if isinstance(_c, ast.Call) and isinstance(_c.func, ast.Name)
                                 and _c.func.id == "reset_llm_ledger"})
    check("G43 …and the ledger is reset per run, from the same place as the cost ledger",
          bool(_llm_reset_callers) and set(_llm_reset_callers) <= set(_reset_callers),
          f"(grounding reset from {_reset_callers}; cost ledger reset from {_llm_reset_callers}) "
          f"— a cumulative count would report the PREVIOUS run's fabrications against this one, "
          f"and the cost ledger's call site is derived rather than restated so the two cannot drift")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# SHARED FIXTURE BUILDERS for G44/G45.
#
# ⚠️ AN ITEM BODY MUST BE BUILT FROM THE PAGE'S OWN CONTIGUOUS PHRASES, NEVER FROM A BAG OF ITS
#    TOKENS. Two checks in G41 were built as `" ".join(sorted(index["tokens"])[:40])` — the page's
#    vocabulary in ALPHABETICAL order — which passes token COVERAGE while sharing no verbatim run
#    with the page. That is precisely the recombination G44 exists to convict, so those fixtures
#    were fabrications by construction and they started failing correct code the day the rule
#    shipped. The distinction is the whole subject of this pair of gates, so it is drawn once here
#    and both sections build from these:
#      · `_g_run(...)`     a CONTIGUOUS run of the page's visible text  → a legitimate quotation
#      · `_g_recomb(...)`  the page's vocabulary, reordered             → a fabrication
_G_CONTENT_FX = ["static_page1", "static_page2", "static_page3", "consent_wall", "loadmore",
                 "infinite", "virtualised", "jsonld", "nextdata", "loadmore_exhausted"]


def _g_words(fixture):
    """The page's VISIBLE words, in page order — the same text `page_grounding` indexes."""
    s = FX.load_soup(fixture)
    for t in s(["script", "style", "noscript"]):
        t.decompose()
    return re.sub(r"\s+", " ", s.get_text(" ", strip=True)).strip().split()


def _g_run(words, start, n):
    """A contiguous run of real page text. A quotation, and a legitimate field value."""
    return " ".join(words[start:start + n])


def _g_sep(page_words):
    """A field separator that is NOT one of the page's own words.

    ⚠️ MEASURED, NOT CHOSEN BY TASTE. The first version of the field-join fixture below used " · ",
       and `infinite.html` USES "·" as a real separator in its own visible text — so the joined
       string reconstructed a genuine 5-word page run ("repeating it? 60 replies ·") and the N=5
       wall reported a false disagreement on that one fixture. The instrument was measuring the
       separator instead of the field boundary. Derived per page so it cannot happen again on a
       fixture nobody has looked at yet.
    """
    seen = {w.lower() for w in page_words}
    for cand in ("~", "¦", "‖", "@@"):
        if cand not in seen:
            return f" {cand} "
    return " @@ "                                   # no page uses this; the ladder is belt-and-braces


def _g_join(words, page_words, lens=(4, 4, 2), starts=(30, 70, 110)):
    """A legitimate extracted item: verbatim page fields welded together.

    This is the shape the prompt ASKS the model for, and §0ca killed the line-range arm rather than
    force verbatim text — so a rule that convicted this would be re-litigating a settled decision.
    The run length such an item can offer is bounded by its LONGEST field, which is the whole reason
    N cannot be raised.
    """
    sep = _g_sep(page_words)
    return sep.join(_g_run(words, s, n) for s, n in zip(starts, lens))


def _g_recomb(index, n=30):
    """The page's OWN vocabulary in alphabetical order — every word is on the page, no run is.

    This is the exact shape the coverage rule cannot see, and building it from `index["tokens"]`
    rather than by hand is what keeps it honest: nothing here is invented, so a coverage check has
    nothing to object to.
    """
    return " ".join(sorted(index["tokens"])[:n])


def _g_verdict_at_n(fixture, n, text):
    """`ground_phrase_supported(text)` for a page, evaluated end-to-end at phrase length `n`.

    ⚠️ BOTH SIDES READ THE KNOB, AND THEY MUST READ THE SAME VALUE. `page_grounding` reads
       SCRAPER_GROUND_PHRASE_N when it BUILDS the phrase set, and `ground_phrase_supported` reads it
       again when it SCORES — so the knob has to be held for the whole round trip. My first version
       built the index inside a `try/finally` and returned a closure that scored LATER, after the
       finally had restored the knob: every verdict then compared 4-grams against a 3-gram index and
       came back False, which read as "the N=3 wall does not exist" — a real red on correct code,
       caused entirely by the instrument. Found by mutation, and the shape is the one this repo
       keeps rediscovering: when two limits govern one operation, make them share a scope.

    The knob is restored on EVERY path; leaving it mutated would silently re-grade every check below
    and the report would attribute the damage to whatever ran next.
    """
    _old = _grnd_ns["SCRAPER_GROUND_PHRASE_N"]
    _grnd_ns["SCRAPER_GROUND_PHRASE_N"] = n
    try:
        idx = _grnd("page_grounding")(FX.load(fixture))
        return _grnd("ground_phrase_supported")(text, idx)[0]
    finally:
        _grnd_ns["SCRAPER_GROUND_PHRASE_N"] = _old


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G44 D3b — a RECOMBINATION of the page's own words is not a quotation")

# THE DEFECT. Token coverage cannot separate a QUOTATION from a RECOMBINATION, because a
# recombination is BUILT OUT OF THE PAGE'S OWN VOCABULARY and therefore scores at coverage's
# CEILING. MEASURED on the 44-page real-site corpus: 21 of 493 kept items shared no 4-word run with
# the page they claimed to come from, and every one scored 0.706-0.882 — comfortably above the 0.70
# gate. `ground_phrase_supported` asks the one question that separates them: does the item contain
# even ONE verbatim N-word run from the page?
#
# CORPUS RESULT, for provenance — 533 items over 23 real pages: fabrications KEPT 21/21 -> 0/21,
# false positives UNCHANGED at 4/512. Those numbers are not re-derivable offline (the corpus is not
# committed), so everything below re-proves the MECHANISM on committed bytes instead of restating
# the tally: a mechanism that reproduces is a claim, a tally in a comment is a memory.

if _grnd_missing or _BS is None or FX is None:
    skip("G44 phrase support", f"could not lift {sorted(_grnd_missing)} / bs4={_BS_ERR or 'ok'}")
else:
    _PH = _grnd("ground_phrase_supported")
    _COV = _grnd("ground_coverage")
    _N44 = _grnd_ns["SCRAPER_GROUND_PHRASE_N"]
    _T44 = _grnd_ns["SCRAPER_GROUND_MIN_COVERAGE"]

    _idx44 = {}
    for _n44 in _G_CONTENT_FX:
        _i44, _ = _grnd_page(_n44)
        if _i44 is not None and _i44.get("phrases"):
            _idx44[_n44] = _i44

    # ── (1) THE BLIND SPOT, on every committed content fixture. The recombination scores coverage
    #        1.000 — its ceiling — so this is not a case for a HIGHER threshold: there is no
    #        threshold at all that reaches it, and raising the one we have only deletes real items.
    _blind = [(f, _COV(_g_recomb(i), i)[0], _PH(_g_recomb(i), i)[0]) for f, i in _idx44.items()]
    check("G44 the page's own vocabulary REORDERED scores coverage at its CEILING",
          bool(_blind) and all(c == 1.0 for _, c, _ in _blind),
          f"({len(_blind)} fixtures, all coverage 1.000 vs the {_T44:.0%} gate) — every word IS on "
          f"the page, so no coverage threshold can ever convict this; the rule needed a different "
          f"question, not a stricter one")
    check("G44 …and the SAME text shares no verbatim phrase, so phrase support convicts it",
          bool(_blind) and all(ok is False for _, _, ok in _blind),
          f"({sum(1 for _, _, ok in _blind if ok is False)}/{len(_blind)} fixtures convicted) — "
          f"this is the 21-of-493 shape, reproduced on committed bytes")

    # ── (2) THE POSITIVE CONTROL. A quotation contains a phrase, so it must pass — a rule that
    #        dropped real page text would be worse than the bug it closes.
    _quotes = []
    for _f44, _i44 in _idx44.items():
        _w44 = _g_words(_f44)
        _q44 = _g_run(_w44, 20, 24)
        if len(_q44.split()) >= 8:
            _quotes.append((_f44, _COV(_q44, _i44)[0], _PH(_q44, _i44)[0]))
    check("G44 (positive control) a CONTIGUOUS run of the page's own text passes",
          bool(_quotes) and all(ok is True and c >= _T44 for _, c, ok in _quotes),
          f"({len(_quotes)} fixtures) — the only difference from (1) is word ORDER, which is "
          f"exactly the signal coverage throws away")

    # ── (3) N=4 IS THE ONLY VALUE IN THE BAND, and both walls are demonstrated rather than quoted.
    #        MEASURED on the corpus: N=3 caught 11/21 at 0/512 FP · N=4 caught 21/21 at 0/512 ·
    #        N=5 caught 21/21 at 8/512 (1.56%) · N=6 at 12/512 (2.34%). Below: the MECHANISM behind
    #        each wall, on committed bytes.
    #
    #        LOWER WALL — a recombination that borrows ONE real 3-word run survives at N=3. That is
    #        why 3 catches only half of them: a fabrication routinely lifts a short label.
    _lo44 = []
    for _f44, _i44 in _idx44.items():
        _w44 = _g_words(_f44)
        _hyb = _g_run(_w44, 6, 3) + " " + _g_recomb(_i44, 26)
        _lo44.append((_f44, _g_verdict_at_n(_f44, 3, _hyb), _g_verdict_at_n(_f44, 4, _hyb)))
    _lo_bad = [f for f, a, b in _lo44 if not (a is True and b is False)]
    check("G44 N=3 is too short — a recombination borrowing one 3-word run survives it",
          bool(_lo44) and not _lo_bad,
          f"({len(_lo44) - len(_lo_bad)}/{len(_lo44)} fixtures: kept at N=3, convicted at N=4"
          + (f"; DISAGREED: {_lo_bad}" if _lo_bad else "")
          + ") — the corpus number this mechanism produces is 11 of 21 caught at N=3 versus 21 of "
            "21 at N=4")

    #        UPPER WALL — a legitimate JOIN of verbatim fields is convicted at N=5, because a join
    #        is mostly SEAMS: the run length a real item can offer is bounded by its shortest field.
    #        §0ca killed the line-range arm for forcing verbatim text, so a rule that failed a join
    #        would be re-litigating a decision that was already measured and settled.
    _hi44 = []
    for _f44, _i44 in _idx44.items():
        _w44 = _g_words(_f44)
        # two verbatim runs and a SHORT trailing field — a real extracted item's shape
        _join = _g_join(_w44, _w44)
        _hi44.append((_f44, _g_verdict_at_n(_f44, 4, _join), _g_verdict_at_n(_f44, 5, _join)))
    _hi_bad = [f for f, a, b in _hi44 if not (a is True and b is False)]
    check("G44 N=5 is too long — a legitimate JOIN of verbatim fields is convicted by it",
          bool(_hi44) and not _hi_bad,
          f"({len(_hi44) - len(_hi_bad)}/{len(_hi44)} fixtures: kept at N=4, deleted at N=5"
          + (f"; DISAGREED: {_hi_bad}" if _hi_bad else "")
          + ") — this is the 8/512 = 1.56% false positives the corpus measured at N=5, and it is "
            "real content being deleted")
    check(f"G44 …so the shipped N={_N44} is the ONE value with both walls outside it",
          _N44 == 4,
          "(3 catches half; 5 starts deleting real items) — not a tuned value, the only value")

    # ── (4) THE TWO ALTERNATIVES THAT WERE BUILT, MEASURED AND REJECTED. Recorded EXECUTABLY so
    #        nobody re-proposes them from first principles: both look obviously better on paper and
    #        both convict legitimate content here.
    def _tail_supported(text, index, n):
        """REJECTED: require the item's LAST n words to be a page phrase. 19.53% FP (100/512)."""
        w = re.sub(r"\s+", " ", text).strip().lower().split()
        return len(w) < n or " ".join(w[-n:]) in index["phrases"]

    def _gram_coverage(text, index, n):
        """REJECTED: the FRACTION of the item's n-grams that are on the page. 2.15% FP."""
        w = re.sub(r"\s+", " ", text).strip().lower().split()
        if len(w) < n:
            return 1.0
        g = [" ".join(w[j:j + n]) for j in range(len(w) - n + 1)]
        return sum(1 for x in g if x in index["phrases"]) / len(g)

    _alt = []
    for _f44, _i44 in _idx44.items():
        _w44 = _g_words(_f44)
        _join = _g_join(_w44, _w44)
        _alt.append((_f44, _PH(_join, _i44)[0],
                     _tail_supported(_join, _i44, _N44), _gram_coverage(_join, _i44, _N44)))
    _n_tail = sum(1 for _, _, t, _ in _alt if not t)
    _n_gram = sum(1 for _, _, _, g in _alt if g < _T44)
    _n_ship = sum(1 for _, s, _, _ in _alt if not s)
    check("G44 (rejected) TAIL support deletes legitimate items the shipped rule keeps",
          bool(_alt) and _n_tail == len(_alt) and _n_ship == 0,
          f"(tail convicts {_n_tail}/{len(_alt)} legitimate field joins; shipped convicts "
          f"{_n_ship}) — a model's last few words routinely land on a field seam or a truncation, "
          f"which is why this measured 19.53% false positives (100 of 512) on the corpus for the "
          f"same 21 catches: a measured 0.00% traded for a guess")
    check("G44 (rejected) n-gram COVERAGE deletes them too — a join is nearly all seams",
          bool(_alt) and _n_gram == len(_alt) and _n_ship == 0,
          f"(gram-coverage convicts {_n_gram}/{len(_alt)} at the {_T44:.0%} gate; the joins score "
          f"~0.22 because every seam is an unmatched n-gram) — measured 2.15% FP on the corpus. "
          f"ONE phrase anywhere is deliberately the WEAKEST form of the question, and that is why "
          f"it costs nothing")

    # ── (5) IT UNDER-CATCHES, AND THAT IS PINNED RATHER THAN HIDDEN. Three items on the corpus'
    #        two worst pages quote the article's TITLE and invent the sentence around it. A hybrid
    #        that borrows one real phrase is not separable from a quotation BY THIS RULE, and the
    #        honest response is to say so — raising N is what costs real content, per (3).
    _under = []
    for _f44, _i44 in _idx44.items():
        _w44 = _g_words(_f44)
        _under.append((_f44, _PH(_g_run(_w44, 6, 5) + " " + _g_recomb(_i44, 26), _i44)[0]))
    check("G44 (known limit) an item quoting a real TITLE and inventing the rest SURVIVES",
          bool(_under) and all(ok is True for _, ok in _under),
          f"({len(_under)} fixtures kept) — ~3 of the 21 on the corpus are this shape. PINNED, not "
          f"fixed: this check going red means someone raised N, which (3) measures as deleting "
          f"real items. Closing it needs a different question, not a bigger number")

    # ── (5b) THE OTHER KNOWN EDGE, SURFACED HERE BECAUSE THIS GATE FOUND IT. Phrase matching is on
    #         RAW whitespace tokens, so punctuation the model ATTACHES to a field's last word breaks
    #         that word ("replies" -> "replies;") and with it the run. MEASURED across all 10
    #         fixtures: a punctuated join needs one field of at least N+1 words to survive — at
    #         exactly N words every fixture is convicted, at N+1 none is. The corpus says this costs
    #         little in practice (4/512 FP overall), and it is the price of the rule being verbatim.
    #         It is pinned so a future tokenisation change is VISIBLE rather than discovered by a
    #         user losing content.
    _punct = {}
    for _flen in (_N44, _N44 + 1):
        _c = 0
        for _f44, _i44 in _idx44.items():
            _w44 = _g_words(_f44)
            _pj = "; ".join([_g_run(_w44, 30, _flen), _g_run(_w44, 70, _flen),
                             _g_run(_w44, 110, 2)])
            _c += 0 if _PH(_pj, _i44)[0] else 1
        _punct[_flen] = _c
    check(f"G44 (known edge) a PUNCTUATED join needs one field of {_N44 + 1}+ words to survive",
          _punct.get(_N44) == len(_idx44) and _punct.get(_N44 + 1) == 0,
          f"(fields of {_N44} words + '; ' -> convicted on {_punct.get(_N44)}/{len(_idx44)}; "
          f"fields of {_N44 + 1} words -> {_punct.get(_N44 + 1)}/{len(_idx44)}) — attached "
          f"punctuation changes the WORD, so a field of exactly N words offers no N-run. This is a "
          f"real sensitivity of a verbatim rule, measured rather than assumed, and pinned so a "
          f"tokenisation change shows up here instead of as lost content")

    # ── (6) THE SHORT-ITEM FLOOR. A join of two or three page fields can legitimately contain no
    #        N-word run at all, so below the floor an item cannot be convicted — the same reasoning
    #        as SCRAPER_GROUND_MIN_TOKENS, and the same conservative direction.
    _MW44 = _grnd_ns["SCRAPER_GROUND_PHRASE_MIN_WORDS"]
    _any44 = next(iter(_idx44.values()), None)
    if _any44 is not None:
        _tiny = " ".join(f"zqx{k}" for k in range(_MW44 - 1))          # on NO page, under the floor
        _big = " ".join(f"zqx{k}" for k in range(_MW44 + 4))           # on NO page, over the floor
        check(f"G44 an item under {_MW44} words is exempt, not convicted",
              _PH(_tiny, _any44)[0] is True,
              f"({len(_tiny.split())} words of pure nonsense, kept) — a two-field join is not "
              f"evidence of anything either way")
        check("G44 (non-vacuity) …and the same nonsense ABOVE the floor is convicted",
              _PH(_big, _any44)[0] is False,
              f"({len(_big.split())} words) — so the exemption is a floor on a real check, not a "
              f"check that never fires")

        # ── (7) IT ABSTAINS RATHER THAN CONVICTS when there is nothing to check against. A page
        #        whose phrase index failed to build must not delete every item on it — that is an
        #        instrument failure becoming total, silent data loss (the G42(7) contract).
        check("G44 with no phrase index the rule ABSTAINS, it does not convict",
              _PH(_big, {"tokens": set(), "phrases": set()})[0] is True,
              "— the same shape as an empty grounding index: a missing measurement must never "
              "render as a failed one")

    # ── (8) THROUGH THE REAL ground_items — the verdict has to reach the caller, be COUNTED
    #        SEPARATELY from a coverage drop, be stamped on the item, and be said out loud.
    if "static_page1" in _idx44:
        _i44 = _idx44["static_page1"]
        _w44 = _g_words("static_page1")
        _GRND_LOG.lines.clear()
        _grnd("reset_grounding_ledger")()
        _in44 = [{"text": _g_run(_w44, 20, 24)},        # a quotation      → keep
                 {"text": _g_recomb(_i44, 30)}]         # a recombination  → drop
        _out44 = _grnd("ground_items")(_in44, _i44, "example.com")
        _l44 = _grnd("grounding_ledger")()
        check("G44 ground_items KEEPS the quotation and DROPS the recombination",
              len(_out44) == 1 and _out44 == [_in44[0]],
              # No `_out44[0]` in this message: on failure the list is routinely EMPTY and an
              # IndexError here replaces a readable red with a traceback and no tally at all.
              f"(kept {len(_out44)} of 2)")
        check("G44 …and the phrase drop is counted SEPARATELY from a coverage drop",
              _l44["items_dropped_phrase"] == 1 and _l44["items_dropped"] == 1,
              f"(items_dropped={_l44['items_dropped']}, phrase={_l44['items_dropped_phrase']}) — "
              f"one number for two rules cannot answer 'which rule is deleting my content?'")
        check("G44 …and the ledger declares the rule that produced the count",
              _l44.get("phrase_enabled") is True and _l44.get("phrase_n") == _N44,
              f"(phrase_enabled={_l44.get('phrase_enabled')}, phrase_n={_l44.get('phrase_n')}) — a "
              f"drop count without its threshold is not auditable")
        check("G44 …and the verdict is STAMPED on the item that survived",
              _in44[0].get("_grounding_phrase") is True,
              f"(_grounding_phrase={_in44[0].get('_grounding_phrase')}) — so a downstream reader "
              f"can tell a checked item from an unchecked one")
        # ⚠️ BOTH LINES, ASSERTED SEPARATELY. The first version of this check matched
        #    f"{N}-word phrase", which the SUMMARY line also contains — so deleting the PER-ITEM
        #    reason left it green (mutation G44-M8 went unnoticed). Two log lines carrying two
        #    different facts need two assertions on markers unique to each, or the cheaper one
        #    silently stands in for the other.
        _sum44 = [m for m in _GRND_LOG.lines if "NOT SUPPORTED by" in m and "sharing no" in m]
        _det44 = [m for m in _GRND_LOG.lines if "word coverage was" in m]
        check("G44 …and the drop is said out loud — the SUMMARY counts it by rule",
              bool(_sum44) and f"{_N44}-word phrase" in _sum44[0],
              f"({len(_sum44)} summary line(s)) — a silent drop is the exact failure mode this "
              f"rebuild exists to remove, and one number for two rules is not a receipt")
        check("G44 …and the PER-ITEM line names the coverage the dropped item scored",
              bool(_det44) and "built from the page's own" in _det44[0],
              f"({len(_det44)} detail line(s)) — 'coverage was 100% and I dropped it anyway' is "
              f"unreadable without the reason, and that sentence is the whole point of this rule")

    # ── (9) THE RULE'S ORDER INSIDE ground_items. It runs only on items coverage already ACCEPTED,
    #        so it can only ever catch what was being KEPT — it can never widen the coverage rule.
    _gi44 = find_def(SCRAPER_AST, "ground_items")
    _cov_first = False
    if _gi44:
        for _n in ast.walk(_gi44):
            if isinstance(_n, ast.For):
                _body = _n.body
                _ci = _pi = None
                for _k, _s in enumerate(_body):
                    _txt = ast.dump(_s)
                    if "ground_coverage" in _txt and _ci is None:
                        _ci = _k
                    if "ground_phrase_supported" in _txt and _pi is None:
                        _pi = _k
                if _ci is not None and _pi is not None:
                    _cov_first = _ci < _pi
    check("G44 phrase support runs AFTER coverage, so it only ever narrows what is kept",
          _cov_first,
          "(statement index inside ground_items' item loop — a claim about control flow, which a "
          "line-number comparison is not) — running it first would let it convict items coverage "
          "was going to reject anyway, and the two counters would stop meaning what they say")

    # ── (10) THE KNOB REALLY COMES FROM THE FILE. A freshly provisioned server sets none of these,
    #         so `{}` is the production default rather than a synthetic case.
    _asn44 = module_assign("SCRAPER_GROUND_PHRASE_N")
    if _asn44 is not None:
        _ns44 = {"os": _EnvShim({}), "int": int}
        exec(compile(ast.Module(body=[_asn44], type_ignores=[]), SCRAPER_PATH, "exec"), _ns44)
        _ns44b = {"os": _EnvShim({"SCRAPER_GROUND_PHRASE_N": "6"}), "int": int}
        exec(compile(ast.Module(body=[_asn44], type_ignores=[]), SCRAPER_PATH, "exec"), _ns44b)
        check("G44 (non-vacuity) N is a knob, and the DEFAULT is the measured 4",
              _ns44["SCRAPER_GROUND_PHRASE_N"] == 4
              and _ns44b["SCRAPER_GROUND_PHRASE_N"] == 6,
              f"(unset -> {_ns44['SCRAPER_GROUND_PHRASE_N']}, env-set -> "
              f"{_ns44b['SCRAPER_GROUND_PHRASE_N']}) — so the 4 above is the file's, not this "
              f"gate's, and an operator can still move it")
    _asn44e = module_assign("SCRAPER_GROUND_PHRASE")
    if _asn44e is not None:
        _ns44e = {"os": _EnvShim({})}
        exec(compile(ast.Module(body=[_asn44e], type_ignores=[]), SCRAPER_PATH, "exec"), _ns44e)
        check("G44 the rule is ON by default on a freshly provisioned box",
              _ns44e["SCRAPER_GROUND_PHRASE"] is True,
              "— an anti-fabrication rule that ships off is a rule that does not exist")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G45 D11 — site chrome is ON the page, so grounding is structurally blind to it")

# THE DEFECT GROUNDING CANNOT SEE. Grounding asks "is this text on the page?" — and a cookie notice,
# a demo-site warning or a template banner IS on the page, so it scores 1.000 and passes every check
# in G42/G44. Raising a threshold cannot reach it and would only delete real content. It needs a
# different question, asked ACROSS items rather than against the page:
#
#     text repeated in most of a page's items is the SITE speaking, not the ITEM.
#
# MEASURED on books.toscrape.com page 2: 20 of 20 items came back as 24 words of site banner welded
# onto 3 words of book, while page 3 OF THE SAME TEMPLATE extracted cleanly — one template, two
# pages, two different answers, which is what proves this is a defect and not the page. It matters
# because `text` becomes `normalized_text`, the KG's semantic input: 20 items whose text is 85%
# identical embed as near-duplicates, collide in dedup, drag one another into a topic, and NER the
# banner's nouns instead of the record's.

if _grnd_missing or _BS is None or FX is None:
    skip("G45 shared-boilerplate stripping",
         f"could not lift {sorted(_grnd_missing)} / bs4={_BS_ERR or 'ok'}")
else:
    _STRIP = _grnd("strip_shared_boilerplate")
    _BN = _grnd_ns["SCRAPER_BOILERPLATE_N"]
    _BSHARE = _grnd_ns["SCRAPER_BOILERPLATE_SHARE"]
    _BMIN = _grnd_ns["SCRAPER_BOILERPLATE_MIN_ITEMS"]
    _BKEEP = _grnd_ns["SCRAPER_BOILERPLATE_MIN_KEEP"]
    _i45, _why45 = _grnd_page("static_page1")

    if _i45 is None:
        skip("G45 boilerplate behaviour", _why45)
    else:
        _w45 = _g_words("static_page1")
        # ⚠️ THE BANNER IS REAL PAGE TEXT, taken verbatim. That is the entire point: a synthetic
        #    banner that was NOT on the page would be caught by grounding, and the check would be
        #    testing the wrong thing. Site chrome grounds perfectly, which is why it needed this.
        _BANNER = _g_run(_w45, 0, _BN + 3)
        # Distinct per-item bodies, each a contiguous run from a DIFFERENT part of the page — so
        # every item is legitimate underneath and nothing here is a fabrication by construction.
        _BODIES = [_g_run(_w45, 40 + k * 9, 8) for k in range(6)]

        def _mk45(bodies=None, banner=None, **extra):
            return [dict(text=f"{b} {banner if banner is not None else _BANNER}", **extra)
                    for b in (bodies if bodies is not None else _BODIES)]

        # ── (1) THE BLIND SPOT, proven rather than asserted: the banner passes BOTH grounding
        #        checks at their ceilings. So there is no value of either threshold that reaches it.
        _bc45 = _grnd("ground_coverage")(_BANNER, _i45)[0]
        _bp45 = _grnd("ground_phrase_supported")(_BANNER, _i45)[0]
        check("G45 the banner scores 1.000 coverage AND passes phrase support",
              _bc45 == 1.0 and _bp45 is True,
              f"(coverage {_bc45:.3f}, phrase {_bp45}) — it IS on the page, so G42 and G44 are "
              f"structurally blind to it; this is a cross-ITEM question, not a page question")

        # ── (2) IT FIRES, and it leaves NO REMNANT. The merge is POSITIONAL — every word covered by
        #        a shared n-gram is marked and contiguous covered runs are removed as one — because
        #        removing matching phrases one at a time leaves the overlapping variants behind
        #        ("…This is a demo website for web" survived that way in testing).
        _it45 = _mk45()
        _ch45, _ph45 = _STRIP(_it45)
        check("G45 text repeated across most of a page's items is removed from all of them",
              _ch45 == len(_BODIES),
              f"({_ch45} of {len(_BODIES)} items changed)")
        check("G45 …and NO word of the banner survives in any item",
              all(_BANNER.lower() not in d["text"].lower() for d in _it45)
              and not any(w.lower() in d["text"].lower().split()
                          for d in _it45 for w in _BANNER.split()[:3]),
              "— the positional merge removes the maximal covered run, so no overlapping remnant "
              "is left behind")
        check("G45 …while every item's OWN content survives intact",
              all(b in d["text"] for b, d in zip(_BODIES, _it45)),
              f"({len(_BODIES)} distinct bodies, all present) — what must never happen is deleting "
              f"something an item did NOT share, and only words covered by a phrase the items hold "
              f"IN COMMON are ever removed")
        check("G45 …and the removed run is reported as ONE maximal phrase, for the receipt",
              len(_ph45) == 1 and _ph45[0].strip() == _BANNER.strip(),
              f"(reported {len(_ph45)} phrase(s)) — a caller that cannot see WHAT was removed "
              f"cannot tell chrome-stripping from data loss")

        # ── (2b) THE MERGE IS POSITIONAL, ASSERTED STRUCTURALLY — because the behavioural fixture
        #         above CANNOT separate the two implementations, and pretending otherwise would be
        #         the weak check this repo keeps rediscovering.
        #
        #         MEASURED: a mutation that replaced the positional merge with phrase-at-a-time
        #         string removal left this section's behavioural checks GREEN. On a banner that is
        #         one clean contiguous run whose n-grams tile it exactly, both implementations
        #         produce the same output — the difference only appears when removing one gram
        #         destroys the context a SECOND, OVERLAPPING gram needed to match, which is the
        #         remnant the source documents from real testing ("…This is a demo website for web"
        #         survived that way). Whether that occurs depends on the ORDER the grams come out of
        #         a set, which is not a property a fixture can pin.
        #
        #         So the property is asserted where it is actually decidable: `shared` is a
        #         MEMBERSHIP TEST over word positions, never something the code iterates and
        #         subtracts from the text. That single clause rejects every phrase-at-a-time
        #         rewrite, and it goes red on the mutation the fixture missed.
        _sb45 = find_def(SCRAPER_AST, "strip_shared_boilerplate")
        _iterates_shared = False
        _has_cov = _has_zip = False
        if _sb45:
            for _n in ast.walk(_sb45):
                if isinstance(_n, ast.For) and any(isinstance(c, ast.Name) and c.id == "shared"
                                                   for c in ast.walk(_n.iter)):
                    _iterates_shared = True
                if isinstance(_n, ast.Assign) and any(
                        isinstance(t, ast.Name) and t.id == "cov" for t in _n.targets):
                    _has_cov = True
                if isinstance(_n, ast.Call) and isinstance(_n.func, ast.Name) \
                        and _n.func.id == "zip" and any(
                            isinstance(a, ast.Name) and a.id == "cov" for a in _n.args):
                    _has_zip = True
        check("G45 (structural) the merge is POSITIONAL — `shared` is tested, never iterated over",
              bool(_sb45) and _has_cov and _has_zip and not _iterates_shared,
              f"(coverage array {_has_cov}, kept-text built from zip(words, cov) {_has_zip}, "
              f"iterates `shared` {_iterates_shared}) — removing matching phrases ONE AT A TIME "
              f"leaves the overlapping variants behind; marking every covered word and then "
              f"deleting contiguous covered runs cannot. The behavioural checks above do not "
              f"separate these two, which is exactly why this one is here")

        # ── (3) INSENSITIVE TO THE SHARE THRESHOLD, which is what says this is not tuned to a
        #        corpus. On the 23 real pages it fires on exactly ONE page / 20 items and the answer
        #        is identical from 0.50 to 1.00 — no other page has ANY 6-word phrase shared by even
        #        half its items, which is what a page of genuinely distinct records looks like.
        _sweep45 = []
        for _s45 in (0.50, 0.60, 0.75, 0.90, 1.00):
            _old45 = _grnd_ns["SCRAPER_BOILERPLATE_SHARE"]
            _grnd_ns["SCRAPER_BOILERPLATE_SHARE"] = _s45
            try:
                _sweep45.append((_s45, _STRIP(_mk45())[0]))
            finally:
                _grnd_ns["SCRAPER_BOILERPLATE_SHARE"] = _old45
        check("G45 the verdict is INSENSITIVE to the share threshold from 0.50 to 1.00",
              len({c for _, c in _sweep45}) == 1 and _sweep45[0][1] == len(_BODIES),
              f"({_sweep45}) — a knob whose value changes the answer is tuned to whatever it was "
              f"measured on; this one is not, which is the argument that 0.60 is safe")
        check(f"G45 (non-vacuity) …and the shipped share is {_BSHARE}, inside that flat region",
              0.50 <= _BSHARE <= 1.00, f"({_BSHARE})")

        # ── (4) IT CAN NEVER DELETE AN ITEM. Losing a whole record to a cleanup pass is exactly the
        #        silent data loss this rebuild exists to remove, so the floor RESTORES the original
        #        rather than shortening it.
        _short45 = _mk45(bodies=["ab"] * 6)
        _orig45 = [d["text"] for d in _short45]
        _cs45, _ = _STRIP(_short45)
        check(f"G45 when under {_BKEEP} words would survive, the ORIGINAL is kept byte-for-byte",
              _cs45 == 0 and [d["text"] for d in _short45] == _orig45
              and not any(d.get("_boilerplate_stripped") for d in _short45),
              f"({_cs45} changed; texts identical: "
              f"{[d['text'] for d in _short45] == _orig45}) — and it is not stamped either, so a "
              f"reader cannot mistake an untouched item for a cleaned one")
        _cnt45 = _mk45()
        _before45 = len(_cnt45)
        _STRIP(_cnt45)
        check("G45 the pass NEVER drops an item — it only ever shortens text",
              len(_cnt45) == _before45,
              f"({len(_cnt45)} of {_before45}) — every failure mode here has to be 'left as "
              f"extracted', never 'gone'")

        # ── (5) A PROMPT-DRIVEN ITEM IS LEFT ALONE. Its `text` is a RENDERING of `fields` (see
        #        envelope_item), so shortening the rendering while `fields` keeps the value
        #        desynchronises the two with nothing to explain the discrepancy — and there a value
        #        repeated on every row ("currency: USD") is data the user ASKED FOR, not chrome.
        _f45 = _mk45(fields={"currency": "USD"})
        check("G45 a prompt-driven item (it has `fields`) is skipped entirely",
              _STRIP(_f45)[0] == 0 and not any(d.get("_boilerplate_stripped") for d in _f45),
              "— its text renders `fields`; stripping one without the other desynchronises them")
        _f45b = _mk45(fields={})
        check("G45 (non-vacuity) …but an EMPTY `fields` is not a prompt-driven item",
              _STRIP(_f45b)[0] == len(_BODIES),
              "— the skip keys on `fields` having content, so a generic item that happens to "
              "carry the key is still cleaned")

        # ── (6) THE MIN-ITEMS FLOOR. Below it a repetition is not evidence of a template: two items
        #        sharing a sentence are as likely to be two records that genuinely say the same
        #        thing.
        check(f"G45 under {_BMIN} items a repetition is not treated as a template",
              _STRIP(_mk45(bodies=_BODIES[:_BMIN - 1]))[0] == 0,
              f"({_BMIN - 1} items, untouched)")
        check("G45 (non-vacuity) …and at the floor it fires",
              _STRIP(_mk45(bodies=_BODIES[:_BMIN]))[0] == _BMIN,
              f"({_BMIN} items, all cleaned) — so the floor bounds a real rule")

        # ── (7) ORDER IS LOAD-BEARING, and this is the half that is easy to lose in a refactor.
        #        Site chrome scores 1.000 and it LENDS that score to whatever it is welded to: an
        #        invented sentence carrying a banner inherits the banner's phrases and passes both
        #        checks. Stripping FIRST removes that shield, so the checks judge the item's own
        #        words.
        _fab45 = _g_recomb(_i45, 26)
        check("G45 (the shield) a fabrication welded to the banner PASSES phrase support",
              _grnd("ground_phrase_supported")(_fab45 + " " + _BANNER, _i45)[0] is True
              and _grnd("ground_phrase_supported")(_fab45, _i45)[0] is False,
              "— alone it is convicted; carrying the banner it is not. That is the shield, and it "
              "is why the order is not a style choice")
        _GRND_LOG.lines.clear()
        _grnd("reset_grounding_ledger")()
        _mix45 = _mk45() + [{"text": f"{_fab45} {_BANNER}"}]
        _kept45 = _grnd("ground_items")(_mix45, _i45, "example.com")
        _led45 = _grnd("grounding_ledger")()
        check("G45 …and the SHIPPED order strips first, so the fabrication is caught anyway",
              len(_kept45) == len(_BODIES) and _led45["items_dropped_phrase"] == 1,
              f"(kept {len(_kept45)} of {len(_mix45)}; phrase drops "
              f"{_led45['items_dropped_phrase']}) — reverse the two and this item ships")

        # ── (8) STRUCTURAL, so (7) is a property of the code rather than of the inputs tried. The
        #        strip must be called BEFORE the per-item loop, by statement index — a line-number
        #        comparison is not a claim about control flow.
        # ⚠️ N6 MOVED THE PASS ONE CALL AWAY, AND THESE TWO CHECKS FOLLOW IT RATHER THAN PINNING
        # THE OLD SHAPE. It used to be an inline block in `ground_items`; it is now
        # `apply_boilerplate_strip`, called from BOTH the model path and the deterministic one
        # (the pass could not reach a deterministically-read page at all, which is 60% of the
        # corpus, and both real boilerplate cases were there). The INVARIANTS are unchanged: the
        # strip runs before the per-item loop, and a failure in it costs the cleanup, not the page.
        _gi45 = find_def(SCRAPER_AST, "ground_items")
        _si = _li = None
        if _gi45:
            for _k, _s in enumerate(_gi45.body):
                if _si is None and "apply_boilerplate_strip" in ast.dump(_s):
                    _si = _k
                if _li is None and isinstance(_s, ast.For):
                    _li = _k
        check("G45 (structural) the strip is called BEFORE the per-item grounding loop",
              _si is not None and _li is not None and _si < _li,
              f"(strip at statement {_si}, item loop at {_li} inside ground_items)")

        # ── (9) A CLEANUP PASS MUST NEVER COST A PAGE ITS CONTENT. This is a nicety bolted in front
        #        of the rule that actually protects the graph; if it throws, the items are untouched
        #        and the run continues.
        #
        # ⚠️ DRIVEN, NOT INFERRED FROM THE HANDLER'S SHAPE. The old check asserted the handler
        # contained no `Return` — a sound proxy while the code was INLINE in `ground_items`, where
        # returning would abandon the page. In a helper `return 0` means "changed 0 items" and is
        # the CORRECT fail-open, so that proxy now reports the right behaviour as a defect. The
        # property itself never needed a proxy: make the strip explode and see whether the page
        # survives.
        _boom45 = False
        _real_strip45 = _grnd_ns.get("strip_shared_boilerplate")

        def _explode45(_items):
            raise RuntimeError("boilerplate pass blew up")

        try:
            _grnd_ns["strip_shared_boilerplate"] = _explode45
            _mk_b45 = _mk45()
            _kept_b45 = _grnd("ground_items")(_mk_b45, _i45, "example.com")
            _boom45 = len(_kept_b45) == len(_BODIES)
        except Exception:                                                   # noqa: BLE001
            _boom45 = False                     # it raised out of ground_items — the page is lost
        finally:
            _grnd_ns["strip_shared_boilerplate"] = _real_strip45
        check("G45 a failure in the cleanup leaves the items alone instead of costing the page",
              _boom45,
              "— a raising strip must degrade to 'items kept as extracted', never to a lost page")
        check("G45 (non-vacuity) …and the real strip is back in place afterwards",
              _grnd_ns.get("strip_shared_boilerplate") is _real_strip45 and _real_strip45 is not None)

        # ── (10) THE RECEIPT. A cleanup nobody can count is indistinguishable from a page that
        #         happened to have no chrome.
        _GRND_LOG.lines.clear()
        _grnd("reset_grounding_ledger")()
        _grnd("ground_items")(_mk45(), _i45, "example.com")
        _led45b = _grnd("grounding_ledger")()
        check("G45 the cleaned items and the page are COUNTED in the grounding receipt",
              _led45b["boilerplate_items"] == len(_BODIES) and _led45b["boilerplate_pages"] == 1,
              f"(items={_led45b['boilerplate_items']}, pages={_led45b['boilerplate_pages']})")
        check("G45 …and the ledger declares whether the rule was even on",
              _led45b.get("boilerplate_enabled") is True,
              f"(boilerplate_enabled={_led45b.get('boilerplate_enabled')}) — a zero from a disabled "
              f"rule and a zero from a clean corpus must not render the same way")
        # Same correction as G44's pair: two lines, two facts, two markers unique to each — a
        # summary that happens to contain the detail's keyword would otherwise cover for its
        # deletion.
        _sum45 = [m for m in _GRND_LOG.lines if "carried the SAME text as" in m]
        _det45 = [m for m in _GRND_LOG.lines if "· removed (" in m]
        check("G45 …and it is said out loud — the SUMMARY says how many and why",
              bool(_sum45) and "site chrome" in _sum45[0]
              and f"{len(_BODIES)} of {len(_BODIES)}" in _sum45[0],
              f"({len(_sum45)} summary line(s)) — 'no coverage check can see it' is the reason, "
              f"and a reader who is not told that will read this as data loss")
        check("G45 …and the DETAIL line prints the removed phrase itself, with its length",
              bool(_det45) and _BANNER[:40] in _det45[0] and "words)" in _det45[0],
              f"({len(_det45)} detail line(s)) — an operator who cannot see WHAT was removed "
              f"cannot tell chrome-stripping from data loss without re-running the scrape")

        # ── (11) THE KNOBS COME FROM THE FILE, at their measured defaults.
        for _kn45, _want45 in (("SCRAPER_BOILERPLATE_N", 6), ("SCRAPER_BOILERPLATE_SHARE", 0.60),
                               ("SCRAPER_BOILERPLATE_MIN_ITEMS", 4),
                               ("SCRAPER_BOILERPLATE_MIN_KEEP", 3)):
            _a45 = module_assign(_kn45)
            if _a45 is None:
                check(f"G45 {_kn45} is defined at module scope", False, "(not found)")
                continue
            _n45 = {"os": _EnvShim({}), "int": int, "float": float}
            exec(compile(ast.Module(body=[_a45], type_ignores=[]), SCRAPER_PATH, "exec"), _n45)
            check(f"G45 {_kn45} defaults to the measured {_want45}",
                  _n45[_kn45] == _want45, f"({_n45[_kn45]})")
        _a45e = module_assign("SCRAPER_BOILERPLATE")
        if _a45e is not None:
            _n45e = {"os": _EnvShim({})}
            exec(compile(ast.Module(body=[_a45e], type_ignores=[]), SCRAPER_PATH, "exec"), _n45e)
            check("G45 the pass is ON by default on a freshly provisioned box",
                  _n45e["SCRAPER_BOILERPLATE"] is True,
                  "— `text` is the KG's semantic input, so shipping this off ships the "
                  "near-duplicate embedding problem it was built to remove")


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# TODO — LATER PHASES. Deliberately left as named, empty sections so the next worker adds their gate
# here rather than starting a second file, and so the gaps are visible in the report rather than
# implied by absence.
#
# ⚠️ RENUMBERED FOUR TIMES. This placeholder was written as G22 before P5 existed, then as G26
#    before P6 did, then G31 before P7 did, then G41 after P11's live gates took G37-G40, and now
#    G44 because the grounding gates took G41-G43. Each
#    time the live gates kept the numbers and the placeholder moved. One number meaning two things is
#    how a red gate gets attributed to the wrong subsystem — and a placeholder is the cheaper of the
#    two things to renumber, since nothing has ever printed it.
#
#    Its twin — "EXTRACTION: the MODEL path is shaped for build_signals too" — is GONE from this
#    list because it is now LIVE as G37-G40, which is the only way a placeholder is ever supposed to
#    leave. One bullet of it could not be gated there and was NOT quietly dropped; it is restated
#    under G42 below, because it belongs to P2's deterministic path rather than to the model path.
#
# ⚠️ RENUMBERED 2026-08-08. The two placeholders below were G44/G45; those numbers are now LIVE
#    (phrase support, boilerplate) and the placeholders moved to G46/G47 — which is this file's own
#    stated rule three paragraphs up: the live gates keep the numbers and the placeholder moves,
#    because nothing has ever printed a placeholder. They are RENUMBERED, not deleted: a reserved
#    item with no slot at all is worse than a placeholder, and this repo has already lost two that
#    way (P7b and P11, per CLAUDE.md §0ca).
#
# section("G46 PAGINATION — the next-page decision is bounded and cannot loop")
#   · a resolved next-page URL stays on the parent's registrable domain
#   · a cycle (page N linking back to page 1) terminates instead of crawling forever
#   · the per-domain page cap is honoured by BOTH the normal and the bypass path
#   · a <base href> declared by the page is honoured (the one case a naive urljoin gets wrong, and
#     the likely reason a model was ever reached for here) — domain_cache["__base__"]
#   · canonical_url is actually FED INTO the already-scraped set; today G16 proves it is extracted
#     correctly, not that anything consumes it, so the dedup saving is still unmeasured
#
# section("G47 the STRUCTURED path DECLINES the wrong list")
#   · _payload_records' "biggest homogeneous list of record-like dicts" heuristic on a page whose
#     BIGGEST such list is NOT the content (a nav tree, a related-products carousel). G11 proves it
#     finds the right list on nextdata.html; nothing yet proves it declines the wrong one — and the
#     failure is silent by construction, since a nav tree extracted as "items" looks exactly like a
#     successful zero-model-call page. Needs one new fixture; it is the last un-gated claim P2 made.
#
# Fixtures for both must stay offline: RFC-2606 names (example.com / example.invalid) only, and
# never NET_GUARD_ALLOW_PRIVATE=1 — it makes every SSRF assertion pass vacuously.
# ══════════════════════════════════════════════════════════════════════════════════════════════════

print("\n" + "=" * 78)
print(f"{_passed} passed, {len(_failed)} failed"
      + (f", {len(_skipped)} skipped" if _skipped else "")
      + f"   [{sys.executable}]")
if _skipped:
    print("skipped = not installed HERE; install it or accept the gap:")
    for s in _skipped:
        print(f"   · {s}")
if _failed:
    print("\nFAILED:")
    for f in _failed:
        print(f"   ✗ {f}")
print("=" * 78)
sys.exit(1 if _failed else 0)
