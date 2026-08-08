# Web-scraper rebuild — the living plan

**Working document.** It records what is done, what is next, what we decided not to build, and the
constraints every phase inherits. It is not a summary and not a pitch: a phase is `done` only when a
gate proves it, and every number here is either reproducible from the tree or explicitly marked as
not reproducible.

**Verify — ONE command, and it is the one to use:**

```bash
python3 tools/run_all_gates.py            # the whole suite: 1790 passed, 0 failed across 15 gates
python3 tools/run_all_gates.py --loop 5   # five times, stop early on a failure
python3 tools/run_all_gates.py --only verify_exhaust_live verify_robots
python3 tools/run_all_gates.py --keep-going
```

⚠️ **IT EXISTS BECAUSE OF A MEASUREMENT BUG, NOT FOR CONVENIENCE.** The suite was being run as
`... 2>&1 | grep -E "[0-9]+ passed" | tail -1`, which keeps the TALLY and throws away the
`FAIL [group] desc` lines every gate already prints. An intermittent 2-check failure was therefore
observed **six times without anyone ever learning WHICH two checks** — six reproductions worth
nothing. (It was the `pgrep` defect in §5.) The runner keeps each gate's COMPLETE output in its own
file under `~/.cache/atmos_kg/gate-runs/` — **outside the repo, because `server.py` runs with
reload=True watching the whole tree** — and reprints the failing check names inline. **A tally is a
number; a check name is a diagnosis.** It also PINS each gate's interpreter and REFUSES TO START if
one is missing rather than falling back to whatever `python3` is on PATH (C12), because a browser
gate run under `.venv` SKIPS its real work and reports green. No process is ever killed from there.

Current, on this box (2026-08-08) — **1790 passed, 0 failed across 15 gates**:

| gate | interp | result |
|---|---|---|
| `verify_scraper` | venv | **572 passed, 0 failed**, 4 skipped (G0-**G40**). Skips = `patchright`/`curl_cffi`/`selenium_driverless` absent from `.venv`, plus `G28`, which refuses to assert against a curl_cffi it cannot import rather than measure its own absence. ⚠️ This cell has read 404 → 527 → **572**; treat any tally here as a timestamp, not a fact |
| `verify_scrape_stop` | system | 37 |
| `verify_scraper_cache` | venv | 120 — P10, the content cache + simhash dedup |
| `verify_batch_0726` | venv | 120 — the scrape→KG→investigation chain, run as a regression |
| `verify_tier_parity` | venv | 29 — **every capability reaches BOTH entry points via ONE shared implementation** |
| `verify_p9_concurrency` | venv | 40 — written from the design, independently of the implementation |
| `verify_extract_deterministic` | venv | 88 — P7c, D0-D9, mutation-tested 12/12 |
| `verify_pagination_scope` | system | 20 — P7b. Needs **real DNS**, deliberately (see the row) |
| `verify_robots` | system | **125** in BOTH interpreters (`.venv`/httpx and system/curl_cffi). ⚠️ Binds a loopback socket, unlike every other scraper gate — an HTTP client is defined by what it does with a 404, a 5xx and a timeout, none of which exist in an AST. Carries a **liveness abort (exit 2)**: an unreachable fixture server would otherwise make every fail-open check pass vacuously, **which is exactly what happened before the per-port rewrite — 84 green checks, nothing tested** |
| `verify_scrape_concurrency` | system | 84 — asserts on BEHAVIOUR, never on source strings |
| `verify_context_isolation` | system | 81 — P8, mutation-tested 9/9 |
| `verify_exhaust_live` | system | 35 — **P7d, browser-backed, mutation-tested 11/11. The instrument that can actually see the P7 failure class** |
| `fixtures.scraper.loader` | system | 400 · **17/17** fixtures |
| `fixtures.scraper.browser_selftest` | system | 38 · 5 dynamic fixtures, real headless Chromium over `file://`. ⚠️ It grades the **fixtures**; it does **not** import `scraper_exhaust` (C23) |
| `scraper_e2e` (offline) | system | 1 verdict · **0 signals lost**, 0 model calls, $0.00000 · most fixtures need `--llm` |

Not in the runner (run by hand): `scraper_baseline` (5 ok · 6 gap · 8 risk · 19 info — a FROZEN
pre-P1 reading, see §5), `scraper_baseline --analyse latest`, `scraper_cache_e2e`, `scraper_measure`.

⚠️ **P7 SHIPPED UNGATED, WAS GATED MID-WRITE-UP, AND THE DEFECT SURVIVED BOTH STATES — THEN P7d
FIXED IT.** `verify_scraper` read **404 / 0 / 4** both before and after `scraper_exhaust.py` landed
and was wired into `scrape()` — a whole module with the tally unmoved — then **527** an hour later as
`G31`-`G36` appeared, and **572** now. The measurement taken in that window was real:
**`infinite_live` returned 20 of its 40 items and called it `exhausted / capped=False`, with six
green gates over it.** It is now **40/40** (P7d, evidence-based termination). The history is kept
because the diagnosis generalises: the gates could not see it because they drove a MODELLED page
whose every scroll was productive **and which had no bottom**, while a real page has a height — and
`browser_selftest` (38/38, genuinely good) grades the fixtures with its own loop and never imports
the module (C23). **A phase is `done` only when a gate proves the CLAIM.** P7's claim is now proved
by `verify_exhaust_live`, in a browser.

⚠️ **P6 WAS UNGATED FOR MOST OF AN EARLIER WRITE-UP AND IS NOW GATED BY `G26`-`G30`.** Verified
ungated (`grep -rl scraper_clearance` outside `.venv` returned `ai_web_scraper.py` and nothing else),
then four gates twenty minutes later. Recorded rather than quietly overwritten, because it is the
clearest demonstration of the concurrent-edit warning below: **a status line in this file has a shelf
life measured in minutes.** The owner's 17/17 unit + 5/5 handoff + 5/5 e2e are still not in the tree.

> ⚠️ `ai_web_scraper.py` and `tools/verify_scraper.py` are under **concurrent edit** — the
> `verify_scraper` check count moved **97 → 188 → 191 → 293 → 346 → 348 → 404** across three
> write-ups, the fixture corpus went **11 → 15 → 17** files and **230 → 400** checks (15 → 17 landed
> between two runs of the SAME final verification pass), `G22`-`G25` then
> `G26`-`G30` appeared mid-sentence, the pagination/model stubs slid `G26`/`G27` → `G31`/`G32`, and
> every line number cited anywhere in this file or in CLAUDE.md §0ca moved with them. **A single
> `G16` failure observed in between was a transient read of a fixture file being written**, not a
> defect — three consecutive re-runs were clean. Gate *counts* move; gate *names* do not. Cite `G15`,
> never an ordinal; re-`grep` a line before trusting it; re-run before trusting any tally here, and
> **re-run again before believing a single red.**

---

## 1. Phase table

`done` = shipped **and** gated. `pending` = not started. Nothing is `done` on the strength of a
commit message.

> ⚠️ **THE NUMBERING MOVED TWICE, AND THIS TABLE IS THE RECORD OF IT.** P3 was planned as
> "output-token reduction" and P4 as "deterministic extraction beyond JSON-LD". What shipped under
> those numbers is **prompt-driven extraction** and **the scrape wizard**; P5 became **the driver
> replacement** (the licence exposure P2 uncovered outranks any optimisation of a component that may
> have to be replaced); then **P6 became the clearance economy** and **P7 dynamic pagination**,
> because both are user-visible capability while the displaced items are quality work. Every
> displaced item keeps its description below, under its new number — **`P7b` and `P7c` are the old
> `P5`/`P4`**, renumbered a second time and NOT dropped. ✅ **Both are now out of that hole, and both
> escaped it the same way — a FILE OF THEIR OWN rather than a contested letter:**
> `tools/verify_extract_deterministic.py` (P7c, D0-D9) and `tools/verify_pagination_scope.py` (P7b),
> each registered in `tools/run_all_gates.py` so neither can become the next forgotten row.
> ⚠️ Two of them **lost their reserved gate slots** on the way: `G17`/`G18` now gate the prompt-driven
> work, and pagination-termination and the model-path quality gate were left **commented `G31`/`G32`
> stubs**, which `G31`-`G36` then took as live P7 gates — leaving both with no slot at all, which is
> worse than holding a placeholder. ✅ **P11 escaped as live `G37`-`G40`.** The surviving pagination
> placeholder was renumbered a FOURTH time, to `G41`, and P2's last un-gated claim is now written down
> as `G42`; **both are still commented stubs and are the only placeholders left.**
> ⚠️ **THE LESSON FROM FIVE RENUMBERINGS: a gate letter is a scarce, contested namespace and a phase
> number identifies at most a paragraph (see §1b — P8 currently means three different features). Give
> a new phase its OWN gate FILE.** Every phase that did so is gated; the two that waited for a letter
> are still stubs.

| # | phase | status | what it is | proof |
|---|---|---|---|---|
| **P0** | Instrumentation & baseline | **done** | Per-job LLM cost ledger (tokens/USD/latency), a spend ceiling checked *before* the call, the ledger written to `<output>_status.json` and surfaced through the status endpoint. Plus the fixture corpus, the gate, and the offline config audit. | `verify_scraper` G0-G5 · `fixtures.scraper.loader` 400/400 |
| **P1** | Bypass foundation (browser identity) | **done** | Real `google-chrome-stable` + Xvfb + a desktop font set in `deploy/setup.sh`; deterministic binary pin; 1920x1080 in **both** modes; UA **and** client hints applied together over one CDP call; timezone/locale. | `verify_scraper` G6-G10 |
| **P2** | Free extraction wins | **done** | Structured-first schema.org JSON-LD extraction (0 model calls on a page that publishes its data), a hydration-payload fallback, scale-normalised sentiment, `rel=next`/`rel=canonical`, and the **deleted** LLM pagination resolver. | `verify_scraper` G11-G16 |
| **P3a** | Output-token reduction (line ranges) | **KILLED on measurement** | Ask the model for each item's LINE NUMBERS and rebuild the text in Python. Built, measured three times, rejected: it saves 8-15% and contaminates `normalized_text` — the KG's semantic input. Code stays flag-gated **OFF** so the finding is reproducible. See §7. | `verify_scraper` G21 (the arm is OFF and cannot leak) |
| **P3b** | Prompt-driven extraction | **done** | `derive_extraction_schema` (one call, job `schema_derive`, **pinned for the whole run**), `process_html(extract_schema=…)` **replacing** the generic prompt, and `envelope_item` — without which every custom record is silently dropped by `build_signals`. Cheaper per page than the generic prompt. | `verify_scraper` G17-G20 |
| **P4** | The scrape wizard (search **or** paste URLs) | **done** (gate outstanding) | Mode selector; a manual-URL branch where every pasted URL passes the real `assert_public_url` and **every** rejection is named; a pages-only step on that branch; a skippable extraction-prompt step; a schema preview before any spend; a confirm gate on both branches. `_scrape_flow_step` is a pure transition. | 52/52 phase simulation, mutation-tested 9/9 — ⚠️ **scratchpad harness, not committed** |
| **P5** | Replace the browser driver | **DEFAULT since 2026-08-08** — pin not yet removed | `scraper_patchright.py` presents the **selenium_driverless surface over Patchright 1.58.2 / Apache-2.0**, because the driver is a cross-module contract: `webtool/search.py:622-635` calls `_get_driver`/`_reset_driver`/`.get`/`.page_source` by name from another thread and loop (the §0br web-search stealth lane). Flipped only after an **interleaved** A/B: 16 fixtures × 5 rounds gave identical DOM id sets, identical `structured_items()` and **byte-identical `page_source`**; after `_apply_identity` both drivers present an identical UA, client-hint brands and screen; the full gate suite is green under **both**. Timing: launch +0.283s once, **per page −10.6ms** (79/80 paired wins), break-even ~27 pages. ⚠️ Patchright out of the box still reports `HeadlessChrome` in the UA while its brands say Google Chrome 151, and `screen` is 800x600 — it fixes the **CDP leaks, not the identity**, which is why `_apply_identity` is load-bearing on this path too. ✅ **The module-scope import is now LAZY** (AST-verified: the only `from selenium_driverless …` sits inside `_load_driverless()`, and there is no module-scope `sys.exit` left — which is also why `verify_scrape_stop` now runs under either interpreter instead of dying at 5 checks, a dependency error wearing the costume of a measurement). ⚠️ **The exposure is STILL NOT closed: the PIN remains**, so we still DISTRIBUTE it and NC/SA bind on distribution. One step left — delete the pin. See §8 step 5. | `verify_scraper` **G22-G25 green**; full suite green under `patchright`, `driverless` **and** unset |
| **P6** | The clearance economy | **done (core)** | `scraper_clearance.py`: pass a Cloudflare challenge **once** in the browser, harvest `cf_clearance`/`__cf_bm` + the exact UA, then serve the rest of that domain over `curl_cffi` with a matching TLS impersonation. **Measured live: 2.45s → 0.11s, 22x, identical content** (a WARM browser, so the real saving is larger — §9). Works *because* we run **no proxy** — a single static egress satisfies the cookie's IP binding for free (the P10 deferral paying off). A challenge is never returned as content; only 4 allowlisted cookies cross; the SSRF gate runs before both tiers. See §9. | `verify_scraper` **G26-G30** (landed mid-write-up) — ⚠️ the owner's 17/17 unit + 5/5 handoff + 5/5 e2e are still not committed, and the 22x is not reproducible from a clean checkout |
| **P7** | Dynamic pagination (`load_more` / infinite scroll) | **done** (see P7d for the termination fix, P7e for the one red gate) | `scraper_exhaust.py`: `exhaust()` drives a dynamic list to exhaustion **in place, from inside `scrape()`** (`ai_web_scraper.py:707-708`) while the driver is still alive — that placement is the fix, because `scrape()` returns an HTML **string** and the browser is gone by the time `process_html` classifies the page. Progress is measured by item **identity**, never node count, so a recycler is handled: **50 items recovered from 8 DOM nodes, measured.** Plus `discover_list_endpoint()`, the JSON endpoint behind the list. **FIXED in P7d:** termination now reads evidence (`fresh | moved | grew`), so a barren *travelling* round no longer reads as exhaustion — `infinite_live` 20/40 → 40/40, measured in a real browser. The receipt now leaves `scrape()` via the `"exhaust"` sidecar key; exhaustion **does** run on the bypass path (both callers go through `_post_navigation_stack`); `discover_list_endpoint` **is** called from there. ⚠️ STILL TRUE: P6's cheap tier returns before the driver exists, so a page served from a clearance is never exhausted — documented at the return site, not fixed, because routing every cleared page back through the browser would discard P6's 22x. See §10. | `verify_scraper` **G31-G36** — ⚠️ they drive a MODELLED page whose every scroll is productive **and which has no bottom**, so the defect was invisible to them (they certified it: see P7e). **`tools/verify_exhaust_live.py` 35/35 is the browser-backed one**; `browser_selftest` 38/38 grades the fixtures, not the module |
| **P7b** | Pagination correctness & termination | **done** (*was the one phase with no gate slot at all*) | A resolved next-page URL stays on the parent's registrable domain, a cycle terminates, the per-domain cap is honoured by **both** the normal and the bypass path, junk resolves to `""`. ⚠️ **SCOPE IS NOT SSRF, and that distinction is what hid the defect:** `resolve_next_page_url` validated a scraped `rel=next` with `assert_public_url` and nothing else, so `evil.example.net/p2` was refused **because the host does not RESOLVE — by DNS** — while `cnn.com/news` was FOLLOWED. Both are off-domain; casual testing saw refusals arriving from the wrong mechanism and read as though scope were enforced. ⚠️ Note this is a DIFFERENT claim from P7's own termination bug (§10): that one is about exhausting a single page's list, this one about walking from page to page. | **NEW `tools/verify_pagination_scope.py` — 20 checks**, registered in `run_all_gates`. One of only two gates that deliberately needs **real DNS**, precisely so a refusal cannot come from the wrong mechanism and pass for the right one |
| **P7c** | Deterministic extraction beyond JSON-LD | **done** (*was P4, then P6*) | NEW `scraper_extract.py` (stdlib + BeautifulSoup only, so a gate can execute it — `ai_web_scraper` sys.exit(1)s at import) adds **microdata**, **RDFa Lite** and **repeated-DOM-structure induction**; `ai_web_scraper.deterministic_extract` orders all five readers by the AUTHORITY OF THE FORMAT and owns the contract. **jsonld → microdata → rdfa → payload → induction**: JSON-LD, microdata and RDFa are the publisher DECLARING meaning; a hydration payload is an inference about a framework's internals; induction is an inference about markup we do not control, so it is last and behind a confidence floor. **MEASURED, cold-vs-cold on the same corpus (`scraper_e2e --llm`, `SCRAPER_CONTENT_CACHE=0` on both arms — the first run populates the P10 cache and a naive re-run reads $0): model calls 15 → 5, tokens 44,706/13,823 → 9,417/1,844, cost $0.02585 → $0.00448 (−82.7%), wall clock 101.3s → 14.2s, 0 items lost between extraction and `build_signals`.** Of the STATIC TEN, **8 are now read deterministically (P2 shipped 2)**, and the two that are not are exactly the two that declare zero items. Every claimed page matches its own `data-expect-items`. ⚠️ **INDUCTION IS THE ONLY READER HERE THAT CAN BE CONFIDENTLY WRONG**, so its floor is four auditable requirements rather than one score, each traceable to something in the corpus a naive "biggest repeating sibling group" reader claims: a shared class/data-key (kills consent_wall's bare prose and xhr_list's nav), internal structure, text mass, and SHAPE REGULARITY. ⚠️ **The one that could not be reached structurally was a published contract instead:** consent_wall's four cookie-category cards pass *every* structural requirement (shared class, real children, 409 chars median, regularity 1.00) and are still not the page's content — only its own `role="dialog"` / `aria-modal="true"` says so, and `aria-modal` means "everything else is inert" by definition. ⚠️ `extract_schema` DEFERS the new readers (not the old ones), so P7c cannot widen the documented "a schema does not reach a page that publishes structured data" defect from 2 pages to the whole corpus. ⚠️ Two things it deliberately REFUSES to guess: a title with no heading tag and no title-ish class (the first version labelled `div.post-head` — author, badge, timestamp — as a headline), and a purely numeric `03/04/2026` (3 April or 4 March, and the page does not say). | **NEW `tools/verify_extract_deterministic.py` — 88 checks, mutation-tested 12/12, every mutation asserted APPLIED before its verdict is believed.** ⚠️ That assertion earned its keep three times in one session: the signature mutation was a silent no-op (`ast.unparse` NORMALISES `not a and not b` to `not a and (not b)`), and two knob mutations reported a false "not caught" at 0 → 0 because the probe page was refused by OTHER requirements as well — **a mutation aimed at a defence that was never the one deciding proves nothing about either.** Its own D0 check also went RED on a correct module because it grepped for `_has_usable_text` and the module's DOCSTRING legitimately names it (§0bz); it asserts on the AST now |
| **P7d** | Exhaust: fix the termination rule, and gate the CLAIM | **done** | Termination now reads **evidence**, not a count of barren rounds: `_progressed(fresh, moved, grew)` — a new identity appeared, **or** a scroller actually advanced (`_SCROLL_JS` always returned `moved`; the loop threw it away), **or** the document grew. Only a round with none of the three counts toward `STABLE_ROUNDS`, so a barren round that is merely *travelling* no longer reads as exhaustion. **Measured on the real loop in a real browser: `infinite_live` 20/40 → 40/40, and 5/5 fixtures at the SHIPPED default `STABLE_ROUNDS=2`.** ⚠️ The tempting fix is provably wrong and the sweep shows it: `STABLE_ROUNDS=3` reads 5/5 only at the corpus's own 860px viewport and drops to **4/5 at 600px and 400px**, because the threshold is coupled to (batch height ÷ step size) — the evidence rule is 5/5 across **every** viewport × threshold cell. Also landed: the `"exhaust"` sidecar key (`scraper_exhaust.record_page`/`exhaust_ledger`/`reset_exhaust_ledger` → `save_tracker`), so `capped` — "this list may hold more" — finally leaves `scrape()` and a truncated page stops being byte-indistinguishable from a complete one. | **NEW `tools/verify_exhaust_live.py` — 35 checks, browser-backed, mutation-tested 11/11.** ⚠️ It leaves `verify_scraper` **G32 red in 2 checks** — see below |
| **P7e** | G32 modelled a page with no bottom | **done** — fixed the right way round | `_ExhDriver.execute_script` returned **`True` unconditionally** for `_SCROLL_JS` and a **constant `height: 5000`**, so on the modelled page `moved` was never False and `grew` never True — **the model had no bottom, and travelling was free**. Under the evidence rule the loop therefore kept travelling to `step_cap`: it still recovered **every** item (50/50, 30/30, 40/40) and reported `capped=True`, i.e. it failed *pessimistically and honestly*, never silently — but two checks went red (an AST check for the literal shape `if len(seen) == before: stable += 1`, which now lives inside `_progressed`, and `reason == 'exhausted'`, which a bottomless model cannot produce). **FIXED by giving `_ExhDriver` a real `_doc_height()` so its scroll bottoms out** — *"⚠️ THE PAGE HAS A BOTTOM, AND IT MUST"* — **not** by relaxing the loop to suit the model. ⚠️ The sharpest evidence that the model was the unfaithful instrument: on the OLD code `G32 infinite_live → all 40 items … reason 'exhausted'` **PASSED**, while the real browser recovered **20 of 40** — **the gate certified the bug.** | `verify_scraper` **G32 green on its own merits**; `verify_exhaust_live` 35/35 is the browser-backed cross-check |
| **P8** | Session / profile isolation | **DONE** | One browsing CONTEXT per registrable domain, taken at the partition boundary (`_partition_by_domain` already makes a partition == a domain), so the tab a worker owns lives in a jar of its own. ⚠️ **The row this replaced overstated one thing and understated another, and the code says so rather than repeating it:** first-party cookies are ORIGIN-SCOPED by the browser, so "a block earned on site A is carried into site B" was largely false for that mechanism; and the two things genuinely shared across every domain — **the IP and the fingerprint** — are NOT fixed by a context either. What a context boundary really moves is **third-party linkage** (a tracker embedded on A and B saw one identity), the shared **HTTP cache**, the **connection pool** and TLS session tickets. Built for that. NEW `scraper_context.py` + `PatchrightChrome.new_browser_context()`; `_worker_tab` opens it, `_Tab` carries it (a heap recycle reopens from the CONTEXT — reopening from the driver would silently finish the partition in the shared jar), and the same `finally` disposes it AFTER the tab close so a leaked tab is still reportable. Every failure path returns None and keeps the shared context: a correlation-hardening measure must never be able to fail a crawl. ⚠️ **BOTH drivers isolate, measured on real Chrome 151** — patchright via `context.browser.new_context()`; **selenium_driverless (still the default) via raw CDP `Target.createBrowserContext`, because the library's OWN `new_context()` is BROKEN on the installed stack**: it routes through `ensure_extensions_incognito_allowed()` → `Target.close()` → `cdp_socket` reading `self._ws.open`, an attribute `websockets` removed in 14.x (we run 15.0.1) → `AttributeError`, no context created. Same library-vs-websockets breakage `_close_tab` already documents. ⚠️ **THE P6 REGRESSION WAS THE HARD PART AND IT IS MEASURED, NOT ARGUED**: `Network.getAllCookies` on a per-context page returns ONLY that context's jar, so the clearance harvest still earns and the cheap tier still replays — proven end to end through the real `_post_navigation_stack` + real `scraper_clearance.fetch` against a server that serves an interstitial to anyone without the cookie, with the other domain's context as the negative control. **COST, measured (2 paired runs, 6 distinct sites, real Chrome): +5.0 MB per live context and NO extra Chrome processes** — distinct sites already get their own renderer, so the marginal cost is the StoragePartition/network context. Peak live contexts == peak WORKERS (a context is opened and disposed per partition, one partition at a time), so `SCRAPER_WORKER_MIN_FREE_MB` already bounds it and no second gate is added. ⚠️ **RESIDUAL: `SCRAPER_WORKERS=1` gets NO isolation** — the rollback path takes the identity partition and passes `ctx=None`, driving the singleton target with no tab and no context. Knob `SCRAPER_CONTEXT_ISOLATION` (default 1). | `verify_context_isolation` **81/0/0**, **mutation-tested 9/9** (incl. the two that first went green: a context id that returned `""` for every context, and a module that would not import turning a group into a SKIP — *a skip is not a failure*) |
| **P9** | Headful-under-Xvfb rollout | **measured — NOT rolled out, deliberately** | P1 installed the runtime; the question was whether to flip it. **Runtime path verified by EXECUTION, not by reading**: the real headful block is extracted from `deploy/setup.sh` by line markers and run against a sandbox root with `systemctl`/`Xvfb`/`xdpyinfo` stubbed — enable / revert / `SCRAPER_HEADFUL=true` / wrong-geometry / Xvfb-absent all behave, and the revert is **mutation-tested** (neutralise one line and revert leaves the display enabled). Three real defects found and fixed, all in `deploy/`: (1) **the revert was not reversible** — it deleted the drop-in but never undid `systemctl enable atmos-xvfb`, so a reverted box kept starting an X server at every boot that its own config no longer explained, while the unit comment claimed the box was “back on the default path exactly”; (2) `SCRAPER_HEADFUL` tested `= "1"` while its runtime counterpart `SCRAPER_HEADLESS` accepts `1/true/yes`, so `SCRAPER_HEADFUL=true` silently stayed headless — a misconfiguration whose only symptom is an unexplained block rate; (3) the display check **printed** `xdpyinfo | grep dimensions` and left the comparison to a human, so a display that came up at the wrong size — giving `window.screen` a value contradicting `--window-size`, the exact incoherence §1c exists to remove — shipped behind a line that looked like a pass; it now ASSERTS against `${XVFB_W}x${XVFB_H}`. Env plumbing re-verified against the source rather than trusted: `DISPLAY` **is** in `subproc_env._SYSTEM_KEEP`, `XAUTHORITY` is **not** (so the Xvfb unit's no-`-auth` reasoning holds), and `SCRAPER_`/`SCRAPE_` are both in the spawn's `allow_prefixes`. **MEASURED A/B** (macOS, real Chrome 151, Patchright, fixture corpus, 5 rounds ABBA-interleaved, load avg 2.4–2.9): extracted items **IDENTICAL** on all 7 fixtures × 5 rounds; launch 661→719 ms (+9%); 7-page walk 285→292 ms (noise, headful won 1/5 paired rounds); Chrome RSS **+11 MB** at 1 tab, **+21 MB** at 4 tabs, **+3.5 MB per extra tab** against a `SCRAPER_WORKER_MIN_FREE_MB` floor of 2048 — i.e. the OOM objection is ~0.5% of the gate floor, because P12 puts workers in ONE context as TABS, not N browsers. Identity after `_apply_identity` was identical on **every** property except display geometry — same UA, brands, `webdriver:false`, platform, langs, tz, plugins, and real WebGL renderer in both. The one genuine difference: headless reports `screen == avail == outer == inner == 1920×1080`, **a browser with zero chrome exactly filling the screen, which no real desktop is** (`innerHeight === screen.height` is a cheap known heuristic); headful nests properly. So headful buys **geometric coherence**, not any classic tell — those are already closed. ⚠️ **NOT ROLLED OUT**: the 15.2%-vs-7.2% figure is PUBLISHED, against a 2024-era headless Chromium with no identity work, and three things have changed since (Patchright, `_apply_identity`, and P6 serving a cleared domain over `curl_cffi` so the browser fetches far fewer pages). A loopback corpus **cannot** measure block rate and no timing here may be read as a proxy for it; the Xvfb process's own framebuffer (~30–60 MB + ~6 MB) is additive and unmeasured. Flip it only on a real-site A/B with a block-rate counter — the design for one is in `deploy/README.md` → “Measuring it for real”. | executed sandbox sim (enable/revert/spelling/geometry/no-Xvfb) + mutation-tested revert; `run_all_gates` **1770/0 across 14** unchanged |
| **P10** | Egress (residential/ISP IP) | **deferred — see "will not build"** | ⚠️ **THE NUMBER IS CONTESTED: `scraper_cache.py` and its gate both call THEMSELVES "P10", meaning the content cache. See the collision table in §1b.** This row is the egress one. A datacentre IP is classified before a single fingerprint is read. Deferred on cost and on the residential-proxy detection problem, not on ignorance. ⚠️ **P6 raised the price of ever reversing this:** `cf_clearance` is bound to the IP, so a rotating pool would invalidate a clearance mid-crawl. A future egress decision must be re-argued against the clearance economy, not just against cost. | — |
| **P10c** | Content cache + near-duplicate dedup (*self-labelled "P10" in code*) | **done** | `scraper_cache.py`, two mechanisms answering the same question one step apart — *have we already paid for this text?* The cache keys on **normalized cleaned text + variant key, NEVER the URL** (the same page under two URLs is one payment; the same URL under a different extraction prompt is two). Dedup is a 64-bit **banded** simhash whose banding is **exact by pigeonhole, not approximate**: two fingerprints at Hamming distance ≤ B−1 must share a band, so with B > MAX_DIST the index **cannot miss a real duplicate** — the speedup is free of recall loss. `SIMHASH_DIST=3` is Manku et al.'s published default, **cited as such rather than measured here**. ⚠️ **SCOPE IS THE RUN, DELIBERATELY:** cross-run dedup would silently drop a legitimately re-scraped page that has since been UPDATED; the API takes an index, so a global scope is a caller's decision and one line away, and nothing here enables it. ⚠️ Its own module docstring states **no measured number** — the only measured cache figure lives in P7c's row, which explicitly *disables* the cache on both arms. | `verify_scraper_cache` **120/0**, registered in `run_all_gates`; e2e counterpart `tools/scraper_cache_e2e.py` is **not** registered |
| **P11** | Extraction quality gate (MODEL path) | **done — the gate shipped RED on 3 real defects and all three are now FIXED** ✅ | `G37`-`G40`, 42 checks, mutation-tested 23/23. The MODEL path is the DEFAULT (P2 routes only 2 of 10 HTML fixtures away from the model) and was the one path with neither a gate nor a placeholder. **Three defects, all measured, none fixed here — the gate FAILS honestly rather than being written around them.** ① **C1 is not enforced on the model path.** `_safe_items`/`_sanitize_item` emit an item with a missing / empty / whitespace / null / non-string `text`; `build_signals` then drops each silently (measured 7 in → **0 signals out**), so a scrape reports success and writes nothing. Both other paths already refuse (`structured_items` has an explicit `# C1` on both branches, `envelope_item` returns `{}`) — the DEFAULT one does not. ② **A non-str `text` RAISES rather than dropping**: `AttributeError: 'dict' object has no attribute 'strip'` out of `build_signals`, which is called unwrapped, so ONE malformed item aborts the ingest of the whole file; the same value is also unhashable in `_run_queue`'s `page_texts` set-comprehension, outside any `try`. The length cap is guarded on `isinstance(v, str)`, so `text` is the one item field with no ceiling — **measured 1,000,800 chars through a 20,000-char cap**. ③ **The informative-text budget does not bound the bill.** It caps `body` correctly and before the prompt — but `review_metadata` is built from `soup.find_all("article")` with **no cap on the article count** and is interpolated into `full_prompt`: **measured 1,346,672 chars from 5,000 `<article>` tags — 16.1x the budgeted body and 5.6x the whole 240,000-char budget.** ⚠️ Scoped honestly: an ABSENT frozen key and a NULL one are PROVEN downstream-identical, so only `text` is treated as fatal; `fields` clamping is left to `G18` rather than duplicated. A ~7-line C1 fix in `_safe_items` was measured to turn all three ① checks green with **zero new failures** (562/4). ✅ **ALL THREE ARE NOW FIXED and G37-G40 are green on their merits:** textless items → `[]`, `build_signals` no longer raises on anything the model path emits, the over-long `text` is bounded (1,000,800 → 20,002 chars), and `REVIEW METADATA` from 5,000 `<article>` tags is bounded (1,346,672 → 2 chars). ⚠️ **Its INVENTORY still names three things measured or reasoned but NOT asserted**, and they stay open: `_run_queue`'s `page_texts` set-comprehension raises `TypeError: unhashable type` on a dict/list `text` **outside any try** (unreachable from the gate — an inner `async def` needing a live driver); the RUN-level receipt carries **no item count at all** (`total_scraped` counts PAGES), so a consumer of the receipt still cannot tell 0 items from 20; and `_dedup["items_seen"]` is a SUBSCRIPT, invisible to a Name-based guard scan by construction. | `verify_scraper` **G37-G40**, 42 checks, **all green**, mutation-tested **23/23 CAUGHT** — including the two vacuity holes the mutations found **in the gate's own checks** (a "non-vacuity" check that passed on a total wipe — `0 == 0`, `all([]) is True` — and an `any()` over `full_prompt` assignments that one of the two f-string prompts satisfied on its own) |
| **P12** | Scale & concurrency | **core done — SHIPPED AHEAD OF ITS P8 DEPENDENCY** ⚠️ | Per-domain concurrency landed: the crawl is one `_run_queue`, partitioned by **registrable domain** so each domain's queue keeps today's cursor+1 pagination semantics and its per-domain state is single-owner and lock-free; one `asyncio.Lock` covers only the page ceiling, the wall clock and `scraped_urls`, with check-and-increment in ONE critical section and **zero `await`s inside any of the four sections** (AST-verified). A tab per partition (`_worker_tab`, identity re-applied per target, disposed by its owner); `SCRAPER_WORKERS=1` runs the **identity partition** so the rollback path is the same code walking the same list. Admission is gated on MEASURED free memory (psutil → `/proc/meminfo` → `vm_stat`; **unmeasurable ⇒ refuse**, not admit blind) and `SCRAPER_TAB_MAX_MB` recycles a tab that grows after admission — P7's infinite feed is exactly that case. **Measured: 1 vs 2 vs 3 workers → identical item sets, identical per-domain order, 18 pages / 167 items each; ceiling never exceeded (6 workers at cap 1 → exactly 1 page); stop mid-run closes every tab.** ⚠️ **The P8 blocker is NOT resolved, it is outstanding**: tabs share ONE persistent context by design (a separate window would not share the cookie jar P6's clearance lives in), so one fingerprint and one IP across every domain — concurrency makes that sharing simultaneous rather than sequential. See §P12 note in `docs/SCRAPER_P9_DESIGN.md` (misnamed file, kept because a gate references it) for what actually leaks, which is narrower than "a block on A is carried to B". | `verify_p9_concurrency` **40/0** (written from the design, independently of the implementation) · `verify_scrape_concurrency` **84/0** ⚠️ its tab-recycle check was **vacuous until a control run was added** — two domains at two workers open two tabs in the ordinary case, so `len(targets)>=2 and targets[0].closed` passed with the recycle deleted; it now asserts a count strictly above a no-recycle baseline and catches both mutations |
| **Track G.1** | Good-faith crawling policy | **done** | `scraper_policy.py`: robots.txt honoured per ORIGIN (not per registrable domain — robots is scoped to an authority, so keying on the domain would apply one host's rules to a sibling that never published them), fail-OPEN on 404/5xx/timeout/garbage and fail-CLOSED on an explicit refusal, `Crawl-delay` honoured and CAPPED, an identifiable UA that is **default OFF**, and a machine-readable retention statement. Wired into `scrape()` after the SSRF pin and above BOTH fetch tiers. ⚠️ Closes two places where `urllib.robotparser` is MORE PERMISSIVE than the spec — `Disallow: /*` / `Disallow: *` parse to nothing and return *allow*, and a fractional `Crawl-delay` is silently dropped — and DECLARES the third (`*`/`$` path wildcards are not matched at all). ✅ **`bypass_and_extract` NOW CHECKS ROBOTS** — `_robots_gate` is AST-verified as called from BOTH entry points. The earlier "scoped to `scrape()` by instruction" gap is closed, and it was the worst of the four tier-parity misses: robots was *"honoured right up until that site put up a bot wall, and then ignored — worse than not checking at all, because the sites we would ignore are exactly the ones that asked hardest to be left alone."* | `verify_robots` **125/125** ×2 interpreters; `verify_tier_parity`; `docs/SCRAPER_COMPLIANCE.md` |
| **Track G.2** | Per-tenant scrape quota | **wired — ⚠️ NO GATE AT ALL** | `scraper_quota.py`: rolling-window quota (runs / pages / estimated $) per workspace. *"This is a QUOTA, not a rate limit and not billing. `billing.record_usage` already meters scrapes for invoicing; it does not refuse one. This module refuses."* Wired end to end — `/api/webscrape/start` refuses, `/api/webscrape/status` reports, `_webscrape_reconcile` records on BOTH the clean-finish and crash/SIGKILL paths, and the frontend renders the allowance. ⚠️ **A refusal is returned as HTTP 200 with `quota_blocked: True`**, not an error, so an allowance is not rendered as a fault. ⚠️ **SLOWNESS IS NOT AN ERROR, so catching exceptions is not enough — and MEASURED, this was a real hole:** `ensure_schema` is a MUTATION carrying a 600s write timeout retried up to 6 times, so a *hung* (as opposed to refused) ArcadeDB would hold a scrape start open for MINUTES; hence its own hard timeout. ⚠️ `isinstance(True, int)` is True in Python, so **bool is rejected explicitly** — a stray `"pages": true` must not be counted as one page of measured usage. ⚠️ **No index on the type, ever** (§0h). | **NONE.** `grep -E "scraper_quota\|SCRAPER_QUOTA" tools/*.py` → **zero hits**. The only production-complete module in this rebuild with no verification whatsoever |
| **Track G.3** | Consent walls | **done (wiring gated, behaviour not)** | `scraper_consent.py`, called from `_post_navigation_stack` **before** the exhaust, deliberately. **THE GAP IT CLOSES IS THAT THE WALL FAILS NONE OF OUR DETECTORS** — measured on the fixture: **HTTP 200** (the block detector sees nothing), **~60 KB body** (the empty-page guard sees nothing), **~950 extracted words** (clears the 600-word thin-content threshold comfortably), **real English** (the gibberish/soft-404 heuristics see nothing). ⚠️ **WHAT IS REFUSED RATHER THAN GUESSED:** a CROSS-ORIGIN consent iframe (Sourcepoint, hosted TrustArc) is unreachable from page JS, and clicking it via `Input.dispatchMouseEvent` at the frame's rectangle **is not implemented**, because the top document can see the frame's position and NOTHING of its contents — the coordinate would be a guess. *"Consenting on a user's behalf by clicking blind into an opaque box is worse than reporting honestly that a wall was found and not dismissed"*, which is what `how="cross_origin:<host>"` says. ⚠️ Two measured driver traps: an object containing an array OF OBJECTS **does not survive the trip** through selenium_driverless (it deserialises to an opaque JSObject handle at max_depth 2 AND 5), so the bridge returns a FLAT STRING; and selenium_driverless evaluates in an **ISOLATED world** by default, so the vendor-API dismissal route *"was dead on arrival while the DOM path worked — which is exactly why it looked fine."* | `verify_tier_parity` pins the WIRING (`"dismiss"` reachable from both entry points). ⚠️ **Its behaviour is ungated**, though `consent_wall.html` exists and declares `data-expect-items="0"` against `data-real-items-behind-gate="16"` |
| **Track G.4** | Rescue tiers: archive + PDF | **half wired — ⚠️ the PDF tier is DEAD CODE** | `scraper_fallback.py`. ⚠️ **ARCHIVED CONTENT IS THE WHOLE HAZARD, NOT THE FETCH — a 2019 pricing page read as today's price is worse than no page at all**, hence the staleness threshold and the archived banner. The wayback tier is called from `scrape()` **only when `page_source` came back empty** — and **not** from `_post_navigation_stack`, so not on the bypass path: a fifth instance of the tier-parity shape, in a module whose gate does not exist. ⚠️ **THE ENTIRE PDF TIER HAS ZERO CALLERS** (`pdf_receipt`/`pdf_to_text`/`looks_like_pdf` are referenced by nothing outside the module's own `__main__` probe) — C24 dead code, and it is the tier §0br's measurement specifically justifies (four of six authoritative sources for one real question were PDFs). Findings worth keeping even unwired: **the extension is load-bearing, MEASURED** — `extract_text('report', pdf_bytes)` returns `ok=True engine='text' text='%PDF-1.4…'`, i.e. **the file's own source presented as the document**, and MarkItDown's PDF path does the same by sniffing the bytes as text. ⚠️ The SSRF gate refuses a target that no longer resolves — *"deliberately the safe default and deliberately the wrong answer for a dead domain, which is one of the two cases this tier exists for."* | **NONE.** `grep -rni wayback tools/` → **zero hits** |
| **Track G.5** | Tier parity (the systemic fix) | **done** | The bypass-path defect recurred **four times** — `extract_schema`, exhaust, consent dismissal, robots — each added to `scrape()` and silently not to `bypass_and_extract()`, which navigates INDEPENDENTLY. **A FIFTH near-miss came from a GATE rather than the code:** P10's dedup-ordering check asserted "some `DEDUP_OVERLAP` appears on an earlier line", which the bypass path's own copy satisfied for the normal path too — so moving dedup to the wrong place stayed green. The structural fix is that the logic lives in **ONE function with TWO call sites** (`_robots_gate`, `_post_navigation_stack`), and the gate asserts that **and** that the capability names are **not re-inlined** into either caller, because re-inlining is precisely how they drifted apart. | `verify_tier_parity` **29/0**, pure AST so it is interpreter-independent |
| **Track G** | Gates & fixtures | **continuous** | Runs alongside every phase, not after it. A phase that cannot be gated is not finished; a gate that goes stale is a defect in its own right. **Five debts now, and the newest is the worst:** ⚠️ **P7's `G31`-`G36` are green over a module that loses half an infinite-scroll list** — they model a page whose every scroll is productive, so the failure is unreachable in the simulation; and `browser_selftest` (38/38, genuinely good) grades the fixtures without importing the module. Between them, an ungated phase looked covered and then a gated one still was not; P4's wizard simulation (exists, passes, not in the tree); P6's uncommitted 17/17+5/5+5/5 (its `G26`-`G30` cover the invariants, not the live measurement); and the `G31`/`G32` commented stubs (⚠️ **now gone** — P11's live `G37`-`G40` took those numbers, so the surviving pagination placeholder is `G41` and P2's last un-gated claim is `G42`). **A green corpus is not a green consumer of that corpus.** ⚠️ **And P11's own build is the fifth debt, in the other direction:** two of its checks were found VACUOUS **by mutation testing the gate itself** — a "non-vacuity" check that passed on a total wipe (`0 == 0`, `all([]) is True`) and an `any()` over `full_prompt` assignments that one of the two f-string prompts satisfied on its own. Both are fixed and both are now mutation-pinned; the lesson is that a gate needs its own mutation table as much as the code does. | this file's status table |

### 1b. ⚠️ The phase numbers COLLIDED, and the collision is in the CODE, not only here

The rebuild renumbered three times (see the warning above) and the labels did not follow. `grep -n "P8"`
currently returns **three different features**. Recorded rather than silently renamed, because
`docs/SCRAPER_P9_DESIGN.md` already sets the precedent in its own header — *"it was mislabelled P9
here from a working note, and the mislabelling is worth recording rather than quietly renaming"* —
and because a rename now would invalidate every gate name and comment that references the old label.

| # | this table's row (self-declared authority) | ALSO claimed, in code, by |
|---|---|---|
| **P8** | session / profile isolation (`scraper_context.py`, `verify_context_isolation`) | `scraper_fallback.py` *"P8 — the two rescue tiers"* **and** consent (`ai_web_scraper` `# ── CONSENT WALL (P8)`, `verify_tier_parity`'s `"dismiss", # P8 consent`) |
| **P9** | headful-under-Xvfb rollout | bounded intra-run concurrency — `# ── P9 BOUNDED INTRA-RUN CONCURRENCY`, `verify_p9_concurrency`, `verify_scrape_concurrency`, and the whole of `docs/SCRAPER_P9_DESIGN.md` |
| **P10** | egress / residential IP (deferred) | the content cache + dedup (`scraper_cache.py`, `verify_scraper_cache`) — **and this file uses the cache meaning in P7c's own row** (*"the first run populates the P10 cache"*) |
| **P11** | model-path extraction quality | — no collision |
| **P12** | scale & concurrency | — but its *implementation* is labelled **P9** throughout the code |

⚠️ **This file also contradicts itself:** §4 "will not build" calls the residential proxy pool **P8**
while the status row calls it **P10**. And `verify_scraper_cache` reuses **P1-P9 as its own internal
SECTION letters** inside a file whose header says *"Gate: P10"* — a third, orthogonal use, which it
explains as pressure from `verify_scraper.py` being under concurrent edit.

**RULE: cite a MODULE and a GATE NAME.** A phase number in this rebuild identifies at most a
paragraph, and sometimes three.

### 1c. ⚠️ The frontend shipped, and this plan never mentioned it

The P4 row reads as server-only. It is not: `frontend/lib/scrapeWizard.ts` (pure helpers — URL-list
parsing, schema normalisation, quota formatting; no React, no fetch, and `Date.now` appears only as
an **injectable default parameter**), a rebuilt `scrape-config-card.tsx` (**+565 lines**: a
`search | urls` mode selector, a pasted-URL list, and a two-step `"setup" → "schema"` flow whose
primary button is literally `ask ? "Preview fields" : "Start scrape"`), and `side-panel.tsx`
(**+832 lines**), which renders **all four server receipt keys — `llm`, `clearance`, `exhaust`,
`dedup`** — plus a deterministic-vs-model extraction split.

- ⚠️ **The dollars are labelled `≈` because THE DOLLARS ARE AN ESTIMATE AND THE TOKENS ARE NOT** —
  C10 surfacing at the UI layer.
- ⚠️ The card's URL check is annotated *"a UX AFFORDANCE, NOT A SECURITY CONTROL … nothing here may
  ever be used to skip the server check"*, and `SCHEMA_MAX_FIELDS = 12` is annotated as a **MIRROR**
  of the server cap, not the cap.
- ⚠️ **THERE ARE NOW TWO WIZARD IMPLEMENTATIONS.** The server's **8-phase** chat machine
  (`_scrape_flow_step`: `awaiting_mode`, `awaiting_config`, `awaiting_urls`, `awaiting_manual_pages`,
  `awaiting_prompt`, `awaiting_schema`, `awaiting_manual_confirm`, `awaiting_paid`) and the card's own
  two-step flow, which owns its `/search` and `/start` fetches and **never traverses
  `_scrape_flow_step`**. So P4's uncommitted "52/52 phase simulation", even once landed, would cover
  **one of the two paths**.
- ⚠️ **Content-cache stats are the one receipt NOT surfaced** anywhere in the panel.
- ⚠️ `_scrape_flow_step` **is** still a pure transition and its `validate_urls` **is** still injected
  (verified) — that part of the P4 row holds. Only `start_manual` and `start_search` begin a run, and
  both are reachable only from a confirm phase.

### What P2's gates actually pin

`G11` structured-first yields contract-shaped items with no model call · `G12` the `ItemList` wrapper
is walked (`item` is load-bearing) · `G13` the fast path is correctly gated — order, scope
containment, threshold · `G14` sentiment is derived on a NORMALISED scale · `G15` the LLM pagination
resolver is gone **and the SSRF gate survived its deletion** · `G16` `rel=next`/`rel=canonical` read
deterministically across the whole corpus.

`G15` is the one worth noticing: deleting a model call is easy to do *and* quietly drop a security
control on the way past, so the gate asserts the deletion and the surviving `assert_public_url` in
the same place. It also derives its job count from `G2`'s `EXPECTED` map rather than restating "four",
so the two cannot drift — which is precisely the failure they had a few hours ago (below).

### What P3's gates actually pin

`G17` **the envelope is what makes a prompt-driven scrape reach the KG at all** — it EXECUTES
`envelope_item` → the real `build_signals` (3 records → 3 signals, each carrying the rendered text as
its `normalized_text`), carries the **negative control** that the same records un-enveloped yield
**zero** signals, and is mutation-tested (remove the renderer call → every record collapses to `{}`).
It also pins the closed key set, so a page cannot smuggle a key onto an item's top level, and that a
fact list is **not** given a fabricated sentiment · `G18` the untrusted `fields` payload is clamped in
every direction (507 keys → 24, an over-long key → 80 chars, a 1 MB value → 4,000, a 10,000-element
list → 100 **and each element to 1,000**, a nested dict flattened, `fields` set to a non-dict removed)
— it is third-party scraped content landing in `structured_fields` · `G19` the schema is **pinned for
the run** (not reachable from any per-page function) and **REPLACES** the generic prompt, asserted by
`full_prompt` being ASSIGNED and never `+=`'d, with the `SCRAPER_EXTRACT_V2` branch as the
non-vacuity control, and with the untrusted-data warning / content fence / do-not-obey rule all still
present in the replacement · `G20` every failure path means **"extract normally", never "extract
nothing"** — an empty prompt reaches the model **0 times** · `G21` the killed line-range arm is OFF
and cannot leak.

`G17` is the one worth noticing, for the same reason as `G15`: the failure it exists to catch is
*items > 0, signals == 0* — a scrape that logs success, writes a results file, reports a page count,
and hands the knowledge graph nothing. Nothing else in the stack would have said a word.

---

## 2. Constraints every phase inherits

These are not style preferences. Each one is anchored in code, in a gate, or in a defect this repo
has already paid for.

| # | constraint | why / where |
|---|---|---|
| **C1** | **Never emit a textless item.** | `build_signals` drops it anyway, so emitting one manufactures a signal that silently vanishes. Enforced at `ai_web_scraper.py:939` and `:984`. |
| **C2** | **The producer/consumer contract is frozen.** Page records carry `{url, index, parent_url, data}`; items carry `{text, title, type, rating, scale, sentiment, confidence, date}`. | Nothing type-checks this seam and a renamed key does not throw — it yields a signal with a `None` field, i.e. a quieter knowledge graph that still looks like it worked. `verify_scraper` G4. |
| **C3** | **A gate must never `import ai_web_scraper`.** | Its module body calls `sys.exit(1)` when `selenium_driverless` is missing — the gate dies with no output and no report. Extract by AST. |
| **C4** | **No network, no DNS, in any gate.** RFC-2606 reserved names only. | `assert_public_url` performs real DNS, so any URL that reaches it resolves for real. |
| **C5** | **Never set `NET_GUARD_ALLOW_PRIVATE=1`.** | It makes every SSRF assertion in the tree pass vacuously, and the process shares an environment with whatever runs next. |
| **C6** | **Never run an unscoped `pkill -f selenium_driverless_`.** | It kills every live Chrome on the machine, including other people's scrapes. |
| **C7** | **Every navigation and every resolved pagination URL passes the SSRF gate.** | A hostile page must not be able to point the scraper at an internal host. `_ssrf_pin` (`:276`), `resolve_next_page_url._safe`. |
| **C8** | **A fail-closed control is SATISFIED, never weakened.** | `_ssrf_pin` refusing production traffic was a real outage (below). The fix was to set `SCRAPER_CHROME_PIN_DNS=1` — which both unblocks and hardens — not to relax the check. |
| **C9** | **A spend cap is checked BEFORE the call and re-raised, never retried.** | A ceiling consulted after `client.chat.complete()` has already paid for the call it was meant to prevent; and if `LlmBudgetExceeded` fell through to `except Exception`, the loop would burn its whole backoff ladder against a wall. `verify_scraper` G3 asserts both structurally. |
| **C10** | **A missing measurement and a measured zero must never render the same way.** | A pre-ledger run reports `PREDATES INSTRUMENTATION`, not `$0.00`. This is why the ~98% figure below is flagged rather than quoted flat. |
| **C11** | **Assert structurally (AST) — never on a substring, never on a line number.** | A gate has gone green off a comment it had just written; another broke when 119 unrelated lines were inserted above it. Both recorded in CLAUDE.md. |
| **C12** | **Gates run in the interpreter the SERVER runs**, and say which one that was. | `verify_scraper` re-execs into `venv/` (prod) or `.venv/`. ⚠️ Discriminate on `sys.prefix` — a venv's `bin/python` is a symlink, so `realpath` makes the two identical and the re-exec silently never fires. ⚠️ Note `selenium_driverless` is installed in **system python3 but not `.venv`**, so the same gate reports a different environment depending on which interpreter it lands in. |
| **C13** | **A deterministic fast path must never silently change SCOPE.** | Structured-first is skipped when `scope_keywords`/`scope_exclusions` were requested: the caller asked for items filtered *by meaning*, and a deterministic reader cannot judge relevance. Returning the unfiltered set would look like a cost win and be a correctness regression. |
| **C14** | **Fingerprint COHERENCE beats any single tell. Never patch half an identity.** | A clean UA header contradicted by `HeadlessChrome` client hints is a *worse* signal than patching neither — the mismatch is the high-confidence detection. Hence one `Network.setUserAgentOverride` carrying both. ⚠️ This survives the driver swap: Patchright out of the box **is** the mismatch (`HeadlessChrome` UA, "Google Chrome" brands, 800x600 screen), so `_apply_identity` must run on that path too. |
| **C15** | **A schema is derived ONCE per run and PINNED.** Never per page. | Derive per page and 40 pages return 40 slightly different field sets — a ragged pile instead of a table, which is the entire value of prompt-driven extraction. `verify_scraper` G19 asserts `derive_extraction_schema` is unreachable from any per-page function. |
| **C16** | **A custom-shaped extraction must be ENVELOPED before it leaves `process_html`.** | C1 restated where it actually bites: `build_signals` reads `item["text"]` and does `if not body: continue`, so `{tier_name, monthly_price}` is dropped — **every record, after a scrape that reported success**. G17 executes the whole chain and carries the un-enveloped negative control. |
| **C17** | **A model-facing failure means "extract normally", never "extract nothing".** | `derive_extraction_schema` returns `{}` on an empty prompt or any error, and `{}` is the generic extractor. An abort, or an empty field list presented as a working schema, converts a degraded run into a silent-zero run. G20. |
| **C18** | **A schema that cannot reach `process_html` is a schema that does not exist — verify the whole chain, including the detached args file and the bypass path.** | A capability probe caught exactly this: derived, previewed, persisted, ignored. `SCRAPE_DETACHED=1` is how production runs, and omitting the bypass path yields a table that is only wrong on the pages that happened to be challenged. |
| **C19** | **A synthetic number and a measured number must never be written in the same voice.** | C10 one level up. The "~68% of extract cost is output" figure came from a smoke test's synthetic token counts and was quoted three times as traffic; the real measurement is **~51% of cost / ~25% of tokens**. §6. |
| **C20** | **`webtool/search.py`'s four-name contract is load-bearing and belongs to a different feature.** | The web-search stealth rescue (§0br) calls `_reset_driver()`, `_get_driver()`, `d.get(url, timeout=…)` and `d.page_source` by name, from another thread and another event loop. Break them and web search silently loses bot-walled pages — no error, no gate. Pin the four names **before** the driver moves. |
| **C21** | **A cleanup must not report a result it did not verify.** | `_kill_orphan_driverless_chromes` matches `selenium_driverless_` in the user-data-dir path — a string that appears **nowhere** in Patchright. Post-swap it reaps nothing and still logs "Stale … Chrome processes cleared". Worse than no cleanup. |
| **C22** | **Progress in a dynamic list is measured by item IDENTITY, never by node count — and "no progress this round" is not "exhausted".** | A recycler (react-window) replaces the contents of ~8 divs instead of appending, so a count check reports exhaustion after one step and a read-once-at-the-end returns one screen — measured, **42 of 50 items lost silently**. And once the scroller steps by a viewport (required: a jump can skip an `IntersectionObserver` sentinel), **barren intermediate rounds are structurally normal**, so terminating on a barren-round COUNT loses half the list while reporting `exhausted / capped=False`. §10. |
| **C23** | **A fixture corpus that passes is not a module that passes.** | `browser_selftest` drives the 5 dynamic fixtures with its own per-kind loop and never imports `scraper_exhaust`; it went 38/38 green while the shipped module read 20 of infinite_live's 40. A corpus proves the *ground truth is real*; only a check that executes the consumer proves the consumer. Cf. C11 — a gate must assert the thing, not a neighbour of it. |
| **C24** | **A capability that nothing calls is not shipped.** | Three instances in this rebuild alone: P0's cost ledger (correct, written to disk, surfaced nowhere), P3's `extract_schema` (derived, previewed, persisted, ignored), and P7's `discover_list_endpoint` (correct over HTTP, `grep` finds only its own `def`). Each looked finished from inside its own module. Verify the whole chain to a consumer, or say plainly that it is dead code. |

---

## 3. The stack, and its licences

§0bu established that this is a hosted, multi-tenant commercial product and that the dependency
stack is therefore deliberately permissive — `kreuzberg` (Elastic-2.0) and `PyMuPDF` (AGPL) are
*used when present but never depended on* for exactly that reason.

| component | version | licence | status |
|---|---|---|---|
| `beautifulsoup4` | 4.14.3 | MIT | fine |
| `trafilatura` | 2.0.0 | Apache-2.0 | fine |
| `lxml` | 6.0.2 | BSD-3-Clause | fine |
| `playwright` | 1.58.0 | Apache-2.0 | fine — and **not** the scraper's browser (it renders first-party PDF reports only). Already installed in production by `deploy/setup.sh`, **with a Chromium** |
| `patchright` | **1.58.2** | **Apache-2.0** — ⚠️ read from `License-Expression`; its `License` field is `None` and it carries **no** licence classifier | **the P5 replacement, now BUILT** (`scraper_patchright.py`) and pinned at `requirements.txt:92`. Pins the **same chromium revision 1208** playwright does, so it needs no new browser artifact. ⚠️ Present in **system python3.12 only** — absent from `.venv`; `verify_scraper` G0 reports it as an optional, reported-not-required probe |
| `curl_cffi` | pinned **0.16.0**, installed **0.14.0** (system python) | MIT | **the P6 cheap tier.** ⚠️ The pin is not import-verified in any interpreter here; `setup.sh` performs its first real import |
| `google-chrome-stable` | apt | proprietary, freely redistributable binary | fine — installed, not vendored |
| `mistralai` (codestral-2508) | >=1.0,<2 | Apache-2.0 client / commercial API | fine |
| **`selenium-driverless`** | **1.9.4** | ⚠️ **CC BY-NC-SA 4.0** | **⚠️ STILL SHIPPED, no longer used by default, no longer imported eagerly.** As of 2026-08-08 `SCRAPER_DRIVER` defaults to `patchright` **and the import is LAZY** (inside `_load_driverless()`; no module-scope `sys.exit` remains). But it is **still PINNED**, so we still DISTRIBUTE it, and NC/SA bind on distribution. **The exposure ends at ONE remaining step: delete the pin.** Kept meanwhile as the rollback target — `SCRAPER_DRIVER=driverless` must stay bootable. Last release 2024-10-22 |

### ⚠️ `selenium-driverless` is NonCommercial, and it is the scraper's browser

Read from the installed package
(`selenium_driverless-1.9.4.dist-info/licenses/LICENSE.md`), not from memory:

> This work is licensed under a Creative Commons **Attribution-NonCommercial-ShareAlike 4.0**
> International License with an addition for Section 1(k): […] "A business, project or public
> agreement with a commercial intent of any kind which **profits more than, or equal to 7'000
> US-Dollar per month** […] is not subject to this definition of NonCommercial."
>
> If you wish to use this project commercially, you can contact the Author for a custom License.
> This usually includes a **fee of around 5-6% based on your current profit.**
>
> This project is meant for **educational purposes only**.

Three separate problems, and they are not the same problem:

1. **NonCommercial.** Above the $7k/month threshold the NC restriction lifts *only* by taking the
   author's paid custom licence. Below it, commercial use is not granted at all.
2. **ShareAlike.** CC-BY-NC-SA is a copyleft licence that was never designed for software, and its
   ShareAlike term has no software-specific linking exception. What it obliges a dependent codebase
   to do is genuinely unclear, which is its own risk.
3. It was pinned **and** a hard import — `ai_web_scraper` called `sys.exit(1)` without it, so it was
   not an optional enhancement that could be dropped on a licence review; the scraper did not run.
   ✅ The hard import is now gone (lazy, inside `_load_driverless()`). ⚠️ **The pin remains, so
   problems 1 and 2 remain in force** — they bind on distribution, not on use.

**DECIDED: replace it (P5).** Its own PyPI summary — *"Undetected selenium without chromedriver usage
(Non-commercial use only!)"* — states the restriction on the package index, and the dist's `License`
metadata field is not even an identifier, just a URL to the file above. The last release was
**2024-10-22**, so this does not age out on its own. The other two options were: buy the author's
custom licence (a running 5-6% of profit), or accept and document the exposure. Neither is sensible
when an Apache-2.0 replacement exists and half of it is already deployed.

`curl_cffi` still shows up in `verify_scraper` G0 as an *optional, reported-not-required* probe and is
not part of the decided stack. `patchright` is no longer in that category — it is the plan — but it
is still probed the same way, because it is not yet in `requirements.txt` and the gate must say so.

### ⚠️ The swap is not "change the import" — three things move with it

1. **The identity work stays ours.** MEASURED: Patchright out of the box reports **`HeadlessChrome`
   in `navigator.userAgent`** while its client-hint brands say **"Google Chrome 151"**, and
   `window.screen` is **800x600**. That is C14's mismatch — the *worse-than-nothing* case P1 exists to
   prevent — plus the exact viewport tell P1 already fixed. Patchright patches the
   `Runtime.enable`/`Console.enable` CDP leaks at framework level; it does not present a desktop
   identity. `_apply_identity` (`Network.setUserAgentOverride` with UA **and** `userAgentMetadata`,
   `Emulation.setDeviceMetricsOverride`, timezone/locale, each call individually guarded) must run on
   the Patchright path too.
2. **The orphan sweep goes silently dead (C21).** `_kill_orphan_driverless_chromes` runs
   `pkill -9 -f 'selenium_driverless_'`, keyed on the string selenium-driverless writes into its
   user-data-dir path. Verified by grep over the installed dist: **that string appears nowhere in
   `patchright`.** Post-swap it matches nothing, reaps nothing, and still logs *"Stale
   selenium_driverless Chrome processes cleared (if any were running)"*. The pattern must move to
   whatever profile directory the new driver creates, and the log line must stop claiming a result.
   (C6 is unchanged: never run that `pkill` unscoped by hand.)
3. **`webtool/search.py` is a consumer, and it is not the scraper (C20).** The web-search stealth
   rescue (§0br) reaches into `ai_web_scraper` **by name**, from another thread and another event
   loop: `_s._reset_driver()`, `_s._get_driver()`, `await d.get(url, timeout=…)`, `await
   d.page_source`. Two properties of that call site were found by measurement and must be preserved:
   `asyncio.set_event_loop(loop)` is required (without it every CDP call hangs with *"no response for
   method: Page.getFrameTree"*, which reads as a site problem), and the driver is a **module-level
   singleton whose websocket is bound to its creating loop**, hence the reset either side. Breaking
   this seam does not break the scraper — it silently removes web search's ability to read bot-walled
   pages, which is the capability §0br built to reach primary sources. **Write a gate pinning those
   four names before touching the driver.**

---

## 4. Will not build

Each of these was considered and rejected for a stated reason. Reopening one requires a new reason,
not a new preference.

| | why not |
|---|---|
| **A residential/rotating proxy pool** (P8, deferred) | Anti-bot vendors detect residential *pools*, and a single static datacentre IP satisfies `cf_clearance`'s IP binding for free. The measured lever we still have unspent is fingerprint coherence and headful mode, both cheaper. Revisit only with a block-rate number that P7 failed to move. |
| **CAPTCHA-solving services** | Out of scope, and it changes what this tool *is*. The scraper reads pages that are willing to be read; it does not defeat an explicit refusal. |
| **A second, parallel "AI extraction" path** | There is one extractor and one item shape (C2). A second path is a second contract to drift. |
| **An LLM call to resolve a pagination URL** | **Deleted in P2.** `urllib.parse.urljoin` does this correctly for every case in RFC 3986, deterministically, in microseconds. The old code already fell back to plain `urljoin` for every page after the first on a domain — a standing admission that `urljoin` suffices. The model was being paid to reproduce a spec implementation. |
| **Line-range / span extraction** (P3a) | **Built, measured three times, killed.** Saves 8-15% and contaminates `normalized_text`, which is the KG's semantic input — so the price of one job getting cheaper is degraded embeddings, NER and topics on every scraped item, forever. §7 has the table. Reopening requires a mechanism that determines the boundaries **in code**, not a better prompt: run 3 tried the better prompt and made contamination *worse*. |
| **Deriving the extraction schema per page** | One schema per RUN, always (C15). Per page, 40 pages return 40 slightly different field sets — a ragged pile instead of a table, which is the whole point of the feature. |
| **Trusting a pasted URL because it came from our own wizard** | It is untrusted input heading for a server-side fetch. Same `assert_public_url` as everything else, and **every** rejection named — a silently dropped seed scrapes a set the user never confirmed. |
| **Weakening `_ssrf_pin`'s production fail-closed** | It was refusing every navigation in production (below) and the temptation was to relax it. C8. The DNS pin satisfies it *and* denies the browser's own resolver a route to `169.254.169.254` — there is no trade-off being made. |
| **An index on `signal_clean`** | Repo-wide rule: a composite `(integration, stream)` index once returned 3,127 against a ground truth of 15,872. |
| **Trusting `scraper_baseline`'s verdicts as a CURRENT reading** | Several are hardcoded literals (below). It is a BEFORE snapshot. |

---

## 5. ⚠️ Stale instruments — read before trusting either tool

Same failure class in both: **an instrument that describes a state the code has since left.** One is
now fixed; one is not.

**1. `verify_scraper` G2 asserted five LLM jobs after P2 deleted the fifth — FIXED.**

```
FAILED:
   ✗ G2 resolve_next_page_url() → job='pagination_resolve'
   ✗ G2 exactly the five known jobs are in use
```

The code was right and the gate was wrong: **4 call sites,
`{query_variations, extract, url_filter, block_diagnosis}`**, with `resolve_next_page_url` making
**0** model calls and using `urljoin`. Now corrected, and `G15` asserts `pagination_resolve` is
absent while **deriving the count from G2's own `EXPECTED` map**, so the two can no longer drift.
Recorded because the failure mode is worth remembering: a tree that reads red for a non-defect is
corrosive — a gate nobody believes is a gate nobody reads.

**2. `scraper_baseline`'s headline defect rows are hardcoded, and contradict its own docstring — NOT
fixed.**

The docstring promises *"Every one of those is READ FROM THE CODE here and printed as CURRENT vs
RECOMMENDED."* Several rows are literal strings with an unconditional verdict:

```python
rep.add("headless viewport", "NOT SET — no --window-size in the headless branch", …, verdict="risk")
rep.add("sec-ch-ua / navigator.userAgentData", "never patched", …, verdict="risk")
```

Both were fixed in P1 and the audit still reports them as risks — it cannot show its own remediation.
The *derived* parts are trustworthy (section C's flag list correctly prints
`f"--window-size={SCRAPER_WINDOW_SIZE}"  [always]`); the *verdicts* in sections D/E are frozen at the
P0 reading. So the `5 ok · 6 gap · 8 risk` tally is a **BEFORE snapshot**, which is genuinely what P0
needed — but it must never be read as "these are today's defects".

**3. `server.py::_scrape_schema_supported`'s DOCSTRING is stale — and the function is not. Copy the
function.**

It still says *"the run entry point does not yet carry the schema from the args file down to
`process_html`, so a schema we send is accepted and ignored"*. That was true when it was written and
is false now: `extract_schema` is present in all five signatures
(`ai_web_scraper` → `scrape_multiple_urls_to_file` → `scrape_and_extract` / `bypass_and_extract` →
`process_html`), verified by AST. The prose is wrong; **the probe is right**, because it reads the run
entry point's own signature through `inspect` rather than restating a conclusion:

```python
_SCRAPE_SCHEMA_OK = "extract_schema" in inspect.signature(_aws.ai_web_scraper).parameters
```

It flipped to `True` the moment the hop landed, with no edit — the exact opposite of
`scraper_baseline`'s hardcoded verdicts above. That is the pattern worth copying: **a capability check
should be derived from the thing it describes, so it cannot go stale.** The docstring should be
corrected; nothing behaves wrongly in the meantime.

**4. Two more in-code comments are stale, and neither changes behaviour — NOT fixed.**

- `server.py`'s `DETERMINISTIC SCRAPE FLOW` header still describes `None → awaiting_config →
  awaiting_paid → None`, **twenty lines above the 8-phase `_SCRAPE_PHASES` set that supersedes it.**
- `tools/verify_scraper.py` still says *"Today the wizard wiring is not landed"*, which is why that
  check prints an INVENTORY line instead of asserting. The wiring **is** landed.

---

### 5b. ⚠️ FOUR DEFECTS FOUND IN THE GATES THEMSELVES — the instrument, not the code

These are the reusable half of this round, and each one is a way a gate can be green and wrong.

1. **A MODELLED PAGE WITH NO BOTTOM CERTIFIED A REAL BUG.** `_ExhDriver` returned `True`
   unconditionally for `_SCROLL_JS` and a constant `height: 5000`, so `moved` was never False and
   `grew` never True. **`G32 infinite_live → all 40 items … reason 'exhausted'` PASSED while the real
   browser recovered 20 of 40.** Fixed by giving the model a height, not by relaxing the loop. **When
   a gate and a browser disagree, the browser is right.**
2. **A `pgrep` ASSERTED A PROPERTY OF THE MACHINE, NOT OF THE GATE.** `verify_context_isolation` G7
   checked "nothing is left behind" with `pgrep -f atmos-scrape-chrome-` — the **SHARED** profile
   marker every scraper process in this repo uses. `pgrep -f` reads the whole machine's process table,
   so **any** concurrent tagged Chrome (another agent's gate run, the server's detached scrape, even a
   shell command containing the literal) failed it. It reported **79 passed, 2 failed at random** —
   roughly half the time inside the full suite, never alone, always the SAME two checks because G7
   runs once per driver. That reads exactly like flakiness and is not: **REPRODUCED
   DETERMINISTICALLY** by holding one unrelated tagged Chrome open. The suite only made it likelier by
   running ~3× longer. Fixed with a per-process `GATE_PROFILE_TAG`, which also **un-vacuumed the
   driverless half — it could never see its own browser at all.** ⚠️ The pattern is spelled
   `atmos-scrape-chrom[e]-` so the gate's own `pgrep` command line does not match itself.
3. **AN ORDERING CHECK WITH AN `or is None` ESCAPE HATCH PASSED ON A REAL REGRESSION.**
   `verify_tier_parity` located the cheap tier by inspecting `ast.Call.func`, but it is invoked as
   `_to_thread(_clearance.fetch, url)` — **passed as an ARGUMENT** — so the anchor resolved to `None`,
   the `or is None` clause swallowed it, and the gate **reported PASS while robots had been moved
   BELOW the cheap tier**. A mutation test caught it. **An ordering check whose anchor is missing must
   go RED**: a missing measurement is not a passing measurement (C10), and a check must report the
   coverage of its own model (§0bw).
4. **A MUTATION THAT SILENTLY DID NOT APPLY REPORTS A FALSE "NOT CAUGHT".** In
   `verify_extract_deterministic`, a signature mutation was a no-op because **`ast.unparse` NORMALISES
   `not a and not b` to `not a and (not b)`**, so the search string never matched. Two more reported a
   false "not caught" at 0 → 0 because the probe page was refused by OTHER requirements as well —
   **a mutation aimed at a defence that was never the one deciding proves nothing about either.**
   Every mutation is now asserted APPLIED before its verdict is believed. ⚠️ Its own D0 check also
   went RED on a correct module because it **grepped for `_has_usable_text` and the module's DOCSTRING
   legitimately names it** — C11 again; it asserts on the AST now.

---

## 6. What P0-P4 measured

Reproducible from the tree unless marked otherwise.

**P2 structured-first** — reproduced independently here by executing the real functions via AST lift
over the fixture corpus, and now also pinned by `verify_scraper` G11-G16:

| fixture | items from markup | route |
|---|---:|---|
| `jsonld` | **12** | **structured — 0 model calls** |
| `nextdata` | **10** | **structured — 0 model calls** (hydration-payload fallback) |
| `static_page1/2/3`, `loadmore`, `infinite`, `virtualised`, `consent_wall`, `blocked_cloudflare` | 0 | model call, exactly as before |

So **2 of 10** HTML fixtures skipped the model entirely. `SCRAPER_STRUCTURED_MIN_ITEMS=3` is the
floor and `SCRAPER_STRUCTURED_FIRST=1` the default.

⚠️ **THAT 2-of-10 IS NOW HISTORICAL — P7c took it to 8 of 10** (microdata, RDFa Lite, DOM induction
behind the same contract), and the two still routed to the model are exactly the two that declare
zero items. Verified by `verify_extract_deterministic` D4, which asserts the coverage against each
page's own `data-expect-items` rather than a constant. **Read P7c's row before quoting any coverage
number from this section.**

**The `item` wrapper is load-bearing.** Mutation test — remove `"item"` from the JSON-LD descent
keys and re-run against the same fixture:

```
with 'item' in the descent keys : 12 items
with 'item' REMOVED             : 0 items   <- silent zero
```

The standard shape is `ItemList → itemListElement[] → ListItem → item → Review`. Without descending
through `item` the walk collects 12 `ListItem` wrappers, finds no `reviewBody` on any of them, and
returns zero — on the single most common markup for exactly the review lists this path exists to read.

**Scale-normalised sentiment.** schema.org has no sentiment field, so it is derived from the rating —
normalised to 0-10 *first*, because the extraction prompt's bands (`positive ≥ 7.0`, `neutral
4.0-6.9`, `negative < 4.0`) are written for a 10-point scale:

```
5/5 perfect  -> ('positive', 0.9)      # a raw-5 against a 10-point band would read "neutral"
3/5 middling -> ('neutral',  0.8)
1/5 awful    -> ('negative', 0.9)
9/10         -> ('positive', 0.9)
```

**⚠️ CORRECTION — the ~68% output share was never measured, and it is wrong. The real number is
~51%.** P0 reported the `extract` job at ~98% of model spend with ~68% of that in output tokens, and
this section flagged it as directional because **no run on this box carried a ledger** — all 8
archived `*_status.json` files report `no-llm`, i.e. they predate instrumentation (`--list` says so,
per C10). It was worse than unmeasured: the 68% came out of a **smoke test's synthetic token counts**,
not off the wire, and was then quoted three times as if it were traffic. P3 ran the real thing
(`scraper_e2e --llm`, real codestral-2508, the same 9 model-path fixtures, twice):

| run | in | out | USD | out % of TOKENS | out % of COST |
|---|---:|---:|---:|---:|---:|
| generic extract, run 1 | 25,957 | 8,555 | $0.015487 | 24.8% | **49.7%** |
| generic extract, run 2 | 25,959 | 8,745 | $0.015658 | 25.2% | **50.3%** |

So **~51% of extract cost is output — but output is only ~25% of the TOKENS.** Not 68%, and not the
~0.71 × input the old arithmetic implied. The two are different statements, and the gap is the point:
at the shipped 3× pricing (`0.30`/`0.90` per Mtok, `ai_web_scraper.py`) a **25% token share is
exactly a 50% cost share** — that ratio is the crossover, and it is why an output-side optimisation
looked roughly twice as valuable as it turned out to be (C19).

⚠️ The ledger **blob** is not committed, so the reproduction is *"re-run `python3 -m tools.scraper_e2e
--llm` and read the printed `by_job`"*, not *"read a file"*. `--llm` costs about **$0.015 a run** at
these token counts.

**Prompt-driven extraction is cheaper per page than the generic prompt.** A narrow, named field list
is a smaller ask than "extract everything and judge its sentiment", so the model emits far less. On
the same 9-fixture ledger the output token share falls **~25% → 15.9%** and cost per extract call
falls **$0.00172-0.00174 → $0.00149**. ⚠️ The owner's own A/B on the live wizard path reports a wider
gap (**~$0.00094 vs ~$0.00226 per page**); that blob is not committed either, so treat the DIRECTION
as settled and the MAGNITUDE as re-measurable. The schema costs one extra `schema_derive` call **per
run** — measured at 264 in / 93 out = **$0.00016** — not per page.

---

## 7. P3a — the line-range arm, and why it is off

Three paired A/B runs, same 5 fixture pages, same model, **both arms in one process** (a sequential
block would confound with provider drift — §0ax's lesson):

| # | change | cost | what it actually did |
|---|---|---:|---|
| 1 | first cut | **+6.4%** | the rules asked for `lines` while the worked example still showed `"text"`, so the model returned **BOTH** |
| 2 | example rewritten to match | **−14.7%**, output 65% of arm A | but the reassembled text ran **120-145%** of arm A's length |
| 3 | boundary instruction tightened | **−8.5%** | and contamination got **WORSE**: **21 of 50** items carried chrome vs **2 of 47** in arm A |

Run 1 is an instruction **CONFLICT** (§0ba: obeyed worse than either instruction alone) — a fault of
the prompt, not the design, so it was fixed and re-measured rather than reported as a verdict. The
verdict came from runs 2 and 3: **selecting line numbers is a harder task for the model than
transcribing prose, and it performs it badly.** The picks swallow the item's own heading and the
interface chrome around it ("63 people found this helpful", "Verified purchase", "Reply"), and run 3
shows the boundary cannot be prompted straight — pushing on it moved the saving *down* and the
contamination *up* at the same time.

The damage lands in `normalized_text`, **the KG's semantic input**. ~8-15% off one job in exchange for
degraded embeddings, NER and topic assignment on every scraped item, permanently, is not a trade.
Fifth item this rebuild has killed on measurement rather than shipped on theory.

**One result worth keeping:** arm B's text is provably **verbatim** from the page (10/10 items were
exact substrings of the body) and **structurally cannot paraphrase**, which arm A can. If GROUNDING
ever becomes the goal rather than cost, that is the reason to revisit — with a mechanism that
determines the boundaries in code rather than asking the model for them.

The code stays in-tree, flag-gated OFF (`SCRAPER_EXTRACT_V2`), so the finding is reproducible instead
of a paragraph in a log — and `G21` proves it cannot leak: every `lines` prompt fragment and the
reassembly sit under `if SCRAPER_EXTRACT_V2`, the OFF branch asks for `"text"`, and a `lines` key
never reaches an item's top level or its `fields`.

---

## 8. P5 — the sequence, and where it actually got to

Not a design document; the sequence, because getting it wrong is silent in three different ways.
**Steps 1-4 are DONE and `G22`-`G25` are green (348/0/3). Step 5 — the one that actually ends the
licence exposure — is NOT done.**

1. **Write the contract gate first.** Pin `_reset_driver` / `_get_driver` / `d.get(url, timeout=…)` /
   `d.page_source` as names+signatures (C20), asserted by AST over both `ai_web_scraper.py` and
   `webtool/search.py`. Nothing else in the tree watches that seam, and the failure is invisible: web
   search just stops reading bot-walled pages. → **`G22` (green): the cross-module driver contract is
   intact**, plus `G23`: both drivers satisfy the SAME surface behind one flag.
2. **`patchright` into `requirements.txt` and `.venv`.** → **`requirements.txt:92` DONE**
   (`curl_cffi==0.16.0` at `:106` for P6), with the removal plan for `selenium-driverless` written
   beside its pin. ⚠️ **`.venv` NOT done** — both are system-python-only on this box, which is why
   `verify_scraper` G0 still reports them absent. That is C12 working as intended (a measurement
   belongs to an interpreter) and it surfaces as a **skip**, not a silent pass.
3. **Port `_apply_identity` to the Patchright path and re-measure the three tells** — UA, client-hint
   brands, `window.screen`. Out of the box it fails all three (C14). This is the step that decides
   whether the swap is neutral or a regression. → **DONE, `G24` green: the P1 identity work applies
   to BOTH drivers** — asserted OUTSIDE the `SCRAPER_DRIVER` branch, with the new arm handed the same
   computed Chrome flags (otherwise an A/B measures the flag list, not the driver) and the adapter
   checked against the members `_apply_identity` actually drives, read from its AST. Owner reports
   7/7 live; that run is not committed, so `G24` is the reproducible half.
4. **Rewrite the orphan sweep** for the new profile-directory name and stop the log line claiming a
   result it did not verify (C21). → **DONE in `server.py` (`_sweep_orphan_chromes`, owned marker
   `SCRAPE_CHROME_PROFILE_TAG` at `:22810`, `|| true` removed, legacy prefix kept as a separate
   pattern, Playwright's own default deliberately NOT matched). ⚠️ NOT done in the scraper:
   `ai_web_scraper._kill_orphan_driverless_chromes` (`:2240`) still greps `selenium_driverless_` and
   still logs "cleared (if any were running)" — inert in the detached path
   (`SCRAPER_SKIP_CHROME_KILL=1`), live on in-process runs and the web-search stealth lane.**
   `G25` went RED here first, and it caught a real one:

   ```
   ✗ G25 every profile-dir variable the server exports is READ by the child
         exported but never read: ['SCRAPER_CHROME_PROFILE_DIR', 'SCRAPER_CHROME_PROFILE_TAG']
   ✗ G25 the sweep reaps the NEW driver's orphans too
         patterns ['2>/dev/null', 'atmos-scrape-chrome-', 'selenium_driverless_']
         vs argv …--user-data-dir=…/atmos_scraper_chrome_9f2k…
   ✗ G25 …because the adapter's own profile prefix carries the server's marker
         server tag 'atmos-scrape-chrome-' vs adapter prefix 'atmos_scraper_chrome_'
   ```

   **Hyphens versus underscores**, and a pair of env vars exported into the spawn env that nothing
   read — so nothing turned the tag into Chrome's `--user-data-dir`. Both ends looked correct in
   isolation. `pkill -f` does no fuzzy matching, so a crashed run leaks its Chrome forever while the
   old `pkill … || true` reported success either way. **A marker shared between two processes must be
   asserted end to end, byte for byte** — the same class as the `extract_schema` hop (derived, shown,
   persisted, ignored), which is why the gate asserts the **argv**, not the intent.

   **FIXED** by making the adapter READ the server's variable rather than carry a matching literal
   (`scraper_patchright.py:118-121` — `SCRAPER_CHROME_PROFILE_DIR` verbatim when present, else the
   `SCRAPER_CHROME_PROFILE_TAG` prefix, else a literal). One source of truth, nothing to keep in sync
   by hand. ⚠️ **The residual, which is the same defect one level down:** on an in-process run the
   server exports nothing, so the fallback **literal** applies — and `G25` passes on the
   env-consumption path, so it **never compares that literal to `server.py:22810`**. They are
   byte-identical today (checked). Drift the fallback and the in-process path leaks un-reapable
   Chromes while the gate stays green.
5. **HALF DONE (2026-08-08). The default is flipped; the pin is not removed.**

   **5a — DONE. `SCRAPER_DRIVER` now defaults to `patchright`.** Measured first, interleaved
   (a sequential block confounds with load drift), on a quiet box (load avg 2.9):

   | | driverless | patchright |
   |---|---|---|
   | 16 fixtures × 5 rounds: DOM ids, `structured_items()`, raw `page_source` | \- | **identical, byte for byte** |
   | UA / brands / `window.screen` after `_apply_identity` | \- | **identical** |
   | launch · per page · teardown | 0.355s · 48.7ms · 0.094s | 0.638s · **38.1ms** · 0.057s |
   | full gate suite (12 suites + e2e) | green | green |

   Patchright pays +0.283s once at launch and saves 10.6ms/page (79/80 paired wins) → ahead after
   ~27 pages. `verify_scraper` **G23's default assertion was INVERTED, not deleted**: it used to
   require `driverless` on the rule "an unconfigured box keeps today's behaviour so the migration
   cannot regress production *before it has been measured*". That clause is now discharged, and what
   must hold instead is a LICENCE invariant — an unconfigured box must land on the Apache-2.0
   driver. The rollback is not weakened: the flag still exists and the legacy driver is still
   reachable from the dispatch, both still asserted.

   **THREE REAL DEFECTS THE FLIP EXPOSED, all fixed in `scraper_patchright.py`:**
   - **`__aexit__` could HANG FOREVER and leak the browser.** Playwright's transport is bound to its
     creating loop; closing from a different (or dead) loop waits on a future that will never run.
     `_reset_driver` wraps the close in `asyncio.shield`, so an outer `wait_for` cancels the CALLER
     while this keeps running — and `_kill_chrome_group`, the backstop that reaps Chrome, sits AFTER
     that await and therefore never ran. Measured: driverless 7.0s, patchright **unbounded + 8 leaked
     Chrome processes**. Now bounded (`SCRAPER_PATCHRIGHT_CLOSE_TIMEOUT`, 15s) → 15.01s, returns,
     **0 leaked processes**. This is the orphan the server's sweep exists to prevent, arriving by a
     new route.
   - **`driver.targets` / `target.id` were missing**, so `verify_scrape_concurrency` H — the ONLY
     live check that two workers' tabs do not cross-attribute pages — raised `AttributeError` and
     **SKIPPED** on the driver being promoted (84/0/0 → 79/0/1). A gate that cannot run is not a
     gate. Implemented rather than documented; H now passes. Neither member is used by any
     production path (every other `.targets` in the tree is `ast.Assign.targets`).
   - **`import_error()` was inverted** and always returned `""`, blanking the one diagnostic both
     callers print. Cheap to ignore while opt-in; it is the first thing an unconfigured box prints
     once this is the default.

   **5b — HALF DONE. The import is lazy; the pin remains.** ✅ The module-scope
   `selenium_driverless` import is **gone** — AST-verified, the only `from selenium_driverless …` in
   the file now sits inside `_load_driverless()`, and there is **no module-scope `sys.exit` left**.
   That has a second, immediate benefit: `verify_scrape_stop` can now run under **either**
   interpreter instead of dying at 5 checks under `.venv`, which was *a dependency error wearing the
   costume of a measurement*.
   ⚠️ **NOT DONE: the pin.** `selenium-driverless==1.9.4` is still in `requirements.txt`, so we still
   SHIP it, and **defaulting away from a package is not the same as not distributing it** — NC/SA
   bind on distribution. It is deliberately still there so `SCRAPER_DRIVER=driverless` stays bootable
   as the rollback target. **ORDER: flip (done) → de-hard-import (done) → soak → unpin. Only the last
   step ends the exposure.**

P8 (session/profile isolation) should follow immediately, not precede: Playwright's browser-context
model is the natural place to put per-domain isolation, and writing it against the old singleton
would be writing it twice.

---

## 9. P6 — the clearance economy

**Earn the challenge once in the browser, replay it for pennies.** `scraper_clearance.py` plus two
hooks in `ai_web_scraper.scrape()`: a cheap-tier read at `:646` and a cookie harvest at `:700`.

**MEASURED LIVE: browser 2.45s → cheap tier 0.11s on the same domain, 22x, identical content.**

⚠️ **That understates it, and the floor is in the code.** The 2.45s leg was a **WARM** singleton —
`_get_driver()` returns the existing `_driver` when one exists, so it excludes the orphan sweep, its
0.4s settle, the Chrome launch and `_apply_identity`. And the browser read loop is
`for attempt in range(6): await asyncio.sleep(1)` **before** the first `page_source` read
(`ai_web_scraper.py:665-670`), so that path can never return in under ~1s. The 0.11s is below the
browser path's own structural floor, not merely faster than one sample of it.

### The mechanism (read from Cloudflare's docs, not inferred)

`cf_clearance` is issued when a challenge is passed and is bound to **IP + User-Agent + device**; its
default lifetime is the zone's 30-minute Challenge Passage. Turnstile **pre-clearance** extends it to
XHR/API endpoints on the same zone. `__cf_bm` is a separate bot-management cookie on the same
30-minute idle clock.

**The constraint that looked like a limitation is what makes this work.** The IP binding is normally
the hard part: a rotating residential pool invalidates a clearance the moment the exit IP changes
mid-crawl, which reads as a hostile identity change. This deployment runs **no proxy by design**
(`SCRAPER_EGRESS_PROXY` unset in `deploy/atmos-backend.service`; `SCRAPER_CHROME_PIN_DNS=1` is what
satisfies P0's production fail-closed gate), so a single static egress satisfies the binding for
free. **P10 was deferred on cost; P6 is the payoff.**

### What is load-bearing

| decision | why |
|---|---|
| the UA is **byte-identical** and the impersonate target matches its Chrome major | the clearance is bound to the UA, so curl_cffi's own default alongside a Chrome-earned cookie is **a cookie that does not match its bearer — worse than no cookie**. `impersonate_target` picks the newest `chromeNNN` **not newer than** the browser, read out of curl_cffi's `BrowserTypeLiteral` rather than hardcoded, so the ClientHello cannot fingerprint as one Chrome while the header claims another. The UA is harvested **after** `_apply_identity`, i.e. the string that actually went on the wire |
| **4 allowlisted cookies only** (`cf_clearance`, `__cf_bm`, `__cflb`, `cf_chl_rc_m`) | a scraped page can set anything; forwarding a session cookie we do not understand is how a crawler ends up acting as a logged-in user it never meant to be |
| a challenge is **never returned as content** | `fetch()` returns `(None, None)` for no-clearance / re-challenge / transport error alike and the caller falls back to the browser. Otherwise an interstitial lands in the KG as a scraped item — the silent-garbage failure this rebuild exists to remove |
| a **short body is not** a challenge | plenty of legitimate pages are short; guessing there would exile good domains to the browser forever |
| detection is on the **response**, never a clock | Cloudflare's Precursor (2026-07-13) watches pointer physics and interaction rhythm continuously and can revoke a clearance **before it expires**. `SCRAPER_CLEARANCE_TTL` (1500s, under the 30-min default) only decides when to stop *trying* |
| per-domain **pacing** | Cloudflare explicitly instructs operators to rate-limit on the `cf_clearance` VALUE. Stealth gets you admitted; it does not raise a rate limit |
| the **SSRF gate runs before both tiers** | `_ssrf_pin(url)` is the first thing `scrape()` does (`:632`), above the cheap branch at `:646` — a cheap fetch is still a server-side fetch of a URL that came off a web page. The harvest sits **after** `_assert_final_url_public`, so a clearance earned on a host the guard would have rejected is never stored |
| the import is **tolerant** | `curl_cffi` is new; a box without it keeps scraping as before and prints why (`:157-161`). §0bu's defect class designed around, not rediscovered |

### Reproducible here (re-run by hand; nothing gates these)

```
impersonate_target(Chrome/151) -> chrome142      # newest target not newer than the browser
impersonate_target(no Chrome)  -> chrome         # the alias, when we cannot match a major
remember({cf_clearance, __cf_bm, session, auth_token}) -> stored ['__cf_bm', 'cf_clearance']
looks_challenged(403) True · 'Just a moment…' True · short body False
have(same host, other path) True · have(other domain) False
```

### What the gates pin — `G26`-`G30`, landed mid-write-up

`G26` the **cookie allowlist is a security boundary**, not a convenience · `G27` **a challenge is
never returned as content** · `G28` **the clearance bearer must match the clearance** — ⚠️ it
**SKIPS rather than passes when curl_cffi is absent**, because without it the inner import fails and
every UA resolves to the bare `chrome` alias, so the assertion would be measuring its own absence
(C12 applied inside a single check) · `G29` **the SSRF gate covers the cheap tier**, asserted as
`_ssrf_pin` at stmt 1 *before* the clearance branch at stmt 2, with a rejection that RETURNS rather
than merely logging · `G30` **clearance is not a timer** — `fetch()` calls `looks_challenged` on the
RESPONSE, fed by the request's own `html`/`status`, *after* the request (stmt 5 → stmt 7); a
re-challenge FORGETS the clearance and returns `(None, None)`; the default TTL sits UNDER
Cloudflare's 30-minute Challenge Passage; and a healthy 200 leaving the clearance in place is carried
as the non-vacuity control.

### ⚠️ Open

- **The owner's 17/17 unit + 5/5 handoff + 5/5 e2e are still not in the tree**, and the 22x is not
  reproducible from a clean checkout. `G26`-`G30` pin the invariants; they do not reproduce the
  measurement.
- **THE CHEAP TIER DOES NOT RE-VALIDATE THE FINAL URL AFTER REDIRECTS**, and `G29` does not cover it
  (it pins the gate's ORDER, not the redirect). The browser path does
  (`_assert_final_url_public`, SEC-004/SEC-033) precisely because `driver.get` follows 30x natively.
  `scraper_clearance.fetch` calls curl_cffi with **`allow_redirects=True`** (`:193`) and has no
  equivalent; `_ssrf_pin` validated only the ORIGINAL URL's resolution. A domain that behaved on
  page 1 can 302 page 2 to an internal host and the body comes back as content. Narrow — the tier
  only fires for a domain a browser already cleared — but it is the browser path's own stated hazard
  reappearing on the faster route.
- **`curl_cffi` is pinned at 0.16.0 and measured at 0.14.0.** The only build on this box is 0.14.0 in
  system python; `setup.sh` performs the first real import of the pinned version. The
  `impersonate_target` output above is therefore version-dependent (0.14.0's newest is `chrome142`).

---

## 10. P7 — dynamic pagination

**The modern web was yielding page 1, and the logs said the run completed.** `ai_web_scraper`
classified pagination into four kinds and followed exactly one:

```
next_page        ✅ followed
load_more        ❌ "cannot follow automatically"
infinite_scroll  ❌ "cannot follow automatically"
none             ✅ correct
```

So the old-fashioned web was scraped fully, and Reddit, most review platforms and nearly every SPA
list contributed their first screen. **Two compounding causes, and only one is a missing `if`:**

1. **`scrape()` returns an HTML STRING.** By the time `process_html` classifies a page as
   `infinite_scroll`, the browser has left it. A `next_page` href survives that trip because it is
   just text; **a click or a scroll needs a live page.** Hence `exhaust()` runs from *inside*
   `scrape()` (`ai_web_scraper.py:707-708`), between `_assert_final_url_public` and the final
   `page_source` read. **That placement is the fix**, and it is why this could not be bolted onto the
   classifier, where both kinds were already being detected correctly and then discarded.
2. **The control harvest scanned `soup.find_all("a", href=True)`.** A load-more control is a
   `<button>` with no href, so it never entered the candidate list — the model was asked to classify
   from evidence it had never been shown.

Everything is generic — no per-site selectors, no domain table. The universal signal is *"did new
items appear?"*, a property of the DOM rather than of a site.

### What is load-bearing

| decision | why |
|---|---|
| **progress is item IDENTITY, never node count** (`scraper_exhaust.py:73,91` — a djb2 hash of the item's own first 300 chars) | react-window and friends RECYCLE: scrolling replaces the contents of ~8 divs instead of appending, so the count never grows. A count check reports exhaustion after ONE step, and reading once at the end returns one screen. `browser_selftest` states the counterfactual outright: **"read-once-at-the-end would capture 8 of 50 — 42 items lost silently"** |
| **items are harvested on EVERY step**, not once at the end | same reason: on a recycler the items from step 3 no longer exist at step 12 |
| **controls by ACCESSIBLE NAME**, never by class (`:96-107`) — `button,[role=button],a[onclick],[onclick],a:not([href])` filtered by `/^(load\|show\|see\|view\|more\|older\|next\|read)\b/i`, rejecting zero-size and `disabled` | a class-name table is a per-site table wearing a generic hat. Meaning generalises; `.btn-load-more-v2` does not |
| **scroll steps by a VIEWPORT, and scrolls EVERY scrollable element** (`:143-161`) | two independent reasons. (a) An `IntersectionObserver` sentinel can be **jumped clean past** by a scroll-to-bottom, so the page never loads more and the list looks exhausted. (b) **The measured bug:** a virtualised list puts its rows in an INNER `overflow:auto` container listening on **its own** scroll event — moving `document.scrollingElement.scrollTop` does nothing to it, the recycler never fires, and the loop concludes "exhausted" having seen 8 of 50 |
| **every budget nested inside the caller's, asserted at import** (`:40-60`) | this codebase has hit the inner-cap-smaller-than-the-outer-budget defect five times (CLAUDE.md §0ba/§0bb/§0bc). `EXHAUST_MAX_HTML_MB` is a **safety** limit, not tuning: an exhausted infinite feed grows its DOM without bound, and this box also runs ArcadeDB and torch |
| **it never raises** (`:349-352`) | a page that resists exhaustion must still be scraped. The receipt carries `reason`; the page is unaffected |

### ⚠️ The defect — half an infinite-scroll list, reported as clean success, under six green gates

**FIXED in P7d. The whole account is kept because the SHAPE of it is the reusable part.**

`G31`-`G36` were live and they are good gates. `browser_selftest` was **38/38 green** — and it grades
the *fixtures*, driving them with its own per-kind loop (`_drive_click` / `_drive_scroll` /
`_drive_scroll_recycle` / `_drive_fetch`); it never imports `scraper_exhaust` (C23). Driving the
**shipped** `exhaust()` over the same corpus in a real browser disagreed with both:

| fixture | DOM | `items_seen` | declared | verdict |
|---|---|---:|---:|---|
| `loadmore_live` | 10 → 30 | 30 | 30 | ok |
| **`infinite_live`** | 10 → **20** | **20** | **40** | ⚠️ **`reason=exhausted`, `capped=False`** |
| `virtualised_live` | 8 → 8 | **50** | 50 | ok — the recycler design works |
| `loadmore_exhausted` | 12 → 12 | 12 | 12 | ok — terminates on its own |
| `xhr_list` | 25 → 25 | 25 | 25 | ok |

**ROOT CAUSE — the two knobs contradict each other.** Viewport-stepping (correct, and *required* by
the sentinel problem) means the scroller needs ~3 steps to travel one batch, so **barren intermediate
rounds are structurally normal, not a signal**. From a step trace of `infinite_live`:

```
step 2: seen= 20  scrollTop= 1410 of 4170   ← productive
step 3: seen= 20  scrollTop= 2230 of 4170   ← barren (still travelling toward the sentinel)
step 4: seen= 20  scrollTop= 3050 of 4170   ← barren → STABLE_ROUNDS=2 fires → "exhausted"
step 5: seen= 30  ...                       ← what it never reached
step 8: seen= 40  sentinel=False            ← the true end of the list
```

`EXHAUST_STABLE_ROUNDS = 2` (`:47`) declares exhaustion after two barren rounds, and two barren rounds
occur **between every pair of batches**. The receipt then reports `reason="exhausted"`,
`capped=False` — the clean, complete, nothing-to-see answer — while holding half the list. **That is
the silent-success failure this rebuild exists to remove, arriving inside the module built to remove
it**, and it lands on the single most common shape on the modern web.

`load_more` is immune (a click acts at once, so every round is productive until the control
disappears) and the recycler is immune (every scroll step recycles new rows in) — which is exactly why
4 of 5 fixtures pass and the miss is invisible unless you read per-fixture.

**The measured fix direction (env knob only, no edit) — and why it was NOT taken:**

```
SCRAPER_EXHAUST_STABLE_ROUNDS=2   loadmore 30/30 · infinite 20/40 ✗ · virtualised 50/50 · exhausted 12/12 · xhr 25/25
SCRAPER_EXHAUST_STABLE_ROUNDS=3   loadmore 30/30 · infinite 40/40 ✓ · virtualised 50/50 · exhausted 12/12 · xhr 25/25   (+1 step each)
SCRAPER_EXHAUST_STABLE_ROUNDS=4   all 5 correct, +2 steps each
```

⚠️ **Do not read 3 as the right constant — and the viewport sweep proves it.** `=3` reads 5/5 only at
the corpus's own **860px** viewport and drops to **4/5 at 600px and 400px**, because the threshold is
(batch height ÷ step size), a property of the SITE. Any constant is a fixture-fit that fails the same
silent way on the next page.

✅ **WHAT SHIPPED INSTEAD (P7d): terminate on EVIDENCE.** `_progressed(fresh, moved, grew)` — a new
identity appeared, **or** a scroller actually advanced, **or** the document grew — and only a round
with **none of the three** counts toward `STABLE_ROUNDS`. Every one of those facts was already being
computed: `_SCROLL_JS` **returned `moved` all along and the loop discarded the return value**, and the
probe already read `scrollHeight`. **Measured on the real loop in a real browser: `infinite_live`
20/40 → 40/40, 5/5 fixtures at the SHIPPED default `STABLE_ROUNDS=2`, and 5/5 across every viewport ×
threshold cell.** A CLICK is deliberately **not** one of the signals — on a load-more list a click
that yields nothing IS the end of the list (that is how `loadmore_exhausted` terminates), and
counting it as progress would spin that fixture to the step cap. **The backstop is not a fourth
heuristic:** an endless feed runs into `EXHAUST_MAX_STEPS`/`_MAX_SEC` and sets `capped=True`, which is
the honest answer. No "probably done by now" rule was added, because guessing is the original defect.

### ⚠️ Why six good gates are green over it — the model flattened the one dimension that matters

`G31`-`G36` cannot use a browser (C4), so they drive `exhaust()` against `_ExhDriver`
(`tools/verify_scraper.py:4309`), a modelled page. Its scroll handler (`:4366-4374`) is
**unconditional**:

```python
if EXH._SCROLL_JS in js:
    self.scrolls += 1
    if self.window is not None:
        self.cursor = min(self.cursor + max(self.window - 2, 1), ...)   # recycler: ALWAYS advances
    else:
        self.rendered = min(self.rendered + self.per_step, self.total)  # appender: ALWAYS appends
    return True
```

**Every scroll is productive by construction.** A barren intermediate round therefore cannot occur in
the simulation, and the `STABLE_ROUNDS`-versus-viewport-stepping collision is *structurally
unreachable* there — a barren round can only ever mean "the list ended". A real page has a height:
the sentinel is three viewport steps away, and travelling is not progress.

So the model is faithful about **what the DOM CONTAINS** (identity vs count, recycler vs appender,
caps, control finding, error tolerance — all genuinely pinned) and silent about **how far a scroll
MOVES**, and the bug lives entirely in the second. Both instruments are honest; the browser is the one
that is right. **The corpus already holds the fixture that proves it** — `infinite_live`, sentinel-
based, 4170px tall, with `data-total-items="40"` declared on its own `<body>`. It is simply never
driven through `exhaust()`.

None of this argues for weaker gates. It is §0bw's lesson once more — **a check must report the
coverage of its own model** — and the fix is small: one browser-backed end-to-end check that drives
`exhaust()` over the five dynamic fixtures and compares `items_seen` to each fixture's declared
`data-total-items`, exactly as `browser_selftest` already does for its own loop.

### Three more, all shape rather than tuning — two now CLOSED, one still open

- ✅ **THE RECEIPT WRITER NOW EXISTS.** It was declared-then-missing rather than discovered-after-the-
  fact (P0's ledger and P3's schema hop were both found *after* shipping; this one was written down
  first): `server.py::_scrape_exhaust_receipt` validated and rendered per-run totals from an
  `"exhaust"` key that **nothing wrote**, so it returned `None` on every run. P7d landed the producer
  — `scraper_exhaust.record_page` / `exhaust_ledger()` / `reset_exhaust_ledger()`, called from
  `_post_navigation_stack` and drained into the sidecar by `save_tracker` — so **`capped` ("this list
  may hold more") finally leaves `scrape()`, and a truncated page has stopped being downstream
  byte-indistinguishable from a complete one.** The reader was right to refuse a default all along: a
  missing `capped` yields `None`, not `0`, because *"a receipt that cannot say whether it was
  truncated is a receipt we cannot show at all"* — §0h's no-silent-truncation contract honoured on the
  consuming side first. ⚠️ `record_page` sits **outside** the endpoint-probe `try`, so a failed probe
  cannot also cost the page its receipt.
- ✅ **IT NOW RUNS ON THE CAPTCHA-BYPASS PATH.** `_post_navigation_stack` (consent → exhaust →
  endpoint discovery/walk → clearance harvest) is ONE function with TWO call sites, `scrape()` and
  `bypass_and_extract()`. This was the *identical* defect recorded one phase earlier for
  `extract_schema` (C18), reappearing in the very next phase — **and it has now happened four times in
  total**, which is why the fix is structural and why `verify_tier_parity` exists to watch it rather
  than relying on anyone remembering.
- ⚠️ **STILL OPEN: P6 SILENTLY DISABLES P7 ON EXACTLY THE DOMAINS P6 WORKS ON.** The cheap tier
  returns its HTML **above** `_get_driver()` — verified by statement order in `scrape()`: SSRF pin →
  robots → **clearance return** → driver → … → `_post_navigation_stack`. So once a domain has earned a
  clearance, every later page of it is served by `curl_cffi`, which executes **no JavaScript at all**;
  a load-more page fetched that way returns its page-1 DOM and looks like a perfectly good page.
  **Documented at the return site and deliberately NOT fixed** — routing every cleared page back
  through the browser would discard P6's 22x. Neither phase is wrong alone; the interaction is, and
  nothing inside either module can see it.

### XHR / API discovery — built, correct, and NOW CALLED

`discover_list_endpoint` (`scraper_exhaust.py:246`) reads `performance.getEntriesByType('resource')`,
ranks candidates by transfer size, probes the top 8 from inside the page, and returns
`{url, count, keys, params, walkable}` for the biggest array of similar objects in the response. It is
the highest-leverage technique available: find the endpoint once and the rest of the list paginates
over plain HTTP — no browser, no scrolling, no per-page model call.

✅ **It was dead code for a phase, and is now invoked** — from `_post_navigation_stack`, i.e. on
**both** entry points, with `walk_endpoint` beside it. Previously `grep -rn discover_list_endpoint`
outside `.venv` returned only its own `def` plus one mention in `server.py`'s receipt docstring
describing the `endpoints`/`walkable` fields that reader was waiting for, so "how many endpoints did
this run find?" was structurally 0, not measured 0 (C10/C24). It is the one route that steps clean
over the `STABLE_ROUNDS` problem rather than tuning around it.

⚠️ **`verify_scraper` still prints the call-site count as an INVENTORY line, not an assertion** — so
if it is ever unwired again, the gate will mention it in passing rather than go red. C24 being
*watched*, not *enforced*.

| decision | why |
|---|---|
| ⚠️ **Resource Timing API, NOT CDP `Fetch.enable`** (`:175-182`) | `Fetch.enable` **PAUSES** each request for inspection and is reported to break Cloudflare challenges outright. On a scraper whose whole premise is passing those challenges that is a bad trade, and it would fight P6 directly. Resource Timing is passive by construction and driver-agnostic, so P5's migration cannot silently break it |
| ⚠️ **SYNCHRONOUS `XMLHttpRequest`, not `fetch()`** (`:205-216`, `x.open('GET', url, false)`) | an async probe returns a **JSPromise that `execute_script` cannot await** — discovery failed as `JSEvalException` and reported "no endpoint", **indistinguishable from a page that genuinely has none**. Sync XHR needs no await and works through the plain `execute_script` both drivers expose; blocking the main thread of a page we are about to leave is fine |
| the probe fetches **from the page** | so it carries the page's own origin, cookies and headers — the same request the page itself made. A server-side probe would arrive without them and could be refused, which reads as "not a list endpoint" and silently discards the best available shortcut |

⚠️ **THE TESTING TRAP, AND IT COST REAL TIME.** `performance.getEntriesByType('resource')` records
**NOTHING under `file://`** — so a discovery test on file:// fixtures returns `{}`, *and the "no false
positive" control passes vacuously*. Both halves confirmed by serving the same corpus over loopback
HTTP:

```
http://127.0.0.1 xhr_list      resource-entries= 1  -> {'url': '…/xhr_page2.json', 'count': 13, 'walkable': False}
http://127.0.0.1 static_page1  resource-entries= 0  -> {}     ← a real negative control
file://          xhr_list      resource-entries= 0  -> {}     ← the POSITIVE case, indistinguishable
file://          static_page1  resource-entries= 0  -> {}       from the control. A vacuous pass.
```

⚠️ **`ai_web_scraper.scrape()` correctly REFUSES `file://` via the SSRF gate** (`_ssrf_pin` at `:639`),
so a fixture cannot be driven through `scrape()` at all — drive the driver directly, or serve over
`http://127.0.0.1`. **NEVER set `NET_GUARD_ALLOW_PRIVATE` to get around it** (C5): it makes every SSRF
assertion in the tree pass vacuously, which is a strictly worse version of the trap this note is about.

⚠️ **`walkable` is a narrower claim than it reads.** `_PAGE_PARAM_RX` matches `"<param>="`, i.e.
QUERY-STRING parameters only — so the fixture above, which paginates by **path segment** and carries
`page`/`perPage` **in the response body**, is found and then reported `walkable: False`. And `count` is
the records in THAT response (13), not the list total (25). Neither is wrong; both are easy to read as
more than they say.

### ⚠️ Open

✅ **CLOSED since the last write-up:** the `STABLE_ROUNDS` defect (P7d — evidence rule, 40/40 in a
real browser, 5/5 across every viewport × threshold cell); the receipt writer (`record_page` /
`exhaust_ledger` → `save_tracker`, so `capped` now leaves `scrape()`); wiring into
`bypass_and_extract` (via the shared `_post_navigation_stack`); `discover_list_endpoint` being dead
code; and `G32`'s bottomless modelled page (P7e — `_ExhDriver` now has a real `_doc_height()`).

⚠️ **STILL OPEN:**

- **P6's cheap tier bypasses exhaustion entirely** on any domain that has earned a clearance, because
  `curl_cffi` runs no JavaScript. Documented at the return site; deliberately not fixed, since routing
  cleared pages back through the browser would discard the 22x.
- **`verify_scraper` reports the `discover_list_endpoint` call sites as an INVENTORY line, not an
  assertion**, so an un-wiring would be mentioned rather than caught.
- `browser_selftest` remains a genuinely good instrument that grades the **corpus, not the consumer**
  (C23). It is `verify_exhaust_live` that grades the module — keep both, and keep the distinction.
- ⚠️ The old `G31`/`G32` commented stubs are **gone**, re-used as live P7 gates. P11 landed as live
  `G37`-`G40`; the pagination placeholder moved to `G41` and P2's un-gated `_payload_records` claim to
  `G42`, and **both are still commented stubs**. ✅ **P7b itself is no longer among the homeless — it
  is gated by `tools/verify_pagination_scope.py`**, in its own file rather than in a contested letter.
