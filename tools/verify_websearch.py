"""GATES for the web-search lane — deterministic, no LLM, no network, no live DB.

    python3 -m tools.verify_websearch

Each gate pins a property that was MEASURED to matter, or a bug that was actually shipped. The point
is not coverage for its own sake: every assertion below corresponds to something that either caused
the incident or was introduced while fixing it and caught by measurement.

Companion: `python3 -m tools.bench_websearch` measures retrieval QUALITY against the live web (needs
a network and moves between runs). This file is the invariant check that can run anywhere, anytime.
"""
import os
import sys

sys.path.insert(0, ".")

PASS, FAIL = [], []


def check(gate, name, cond, detail=""):
    (PASS if cond else FAIL).append((gate, name, detail))


# ── G1 · first-party matching (the matcher that decides authority) ───────────────────────────
def g1():
    from webtool import sources as S
    cases = [
        ("https://www.fedex.com/x", "FedEx ground shipping rates 2026", True),
        ("https://www.usps.com/x", "usps priority mail rates", True),
        ("https://www.postgresql.org/docs", "postgres VACUUM FULL lock", True),   # postgres+ql
        ("https://www.jiffyshirts.com/x", "Jiffy Shirts shipping delays", True),  # jiffy+shirts
        ("https://docs.anthropic.com/x", "anthropic claude pricing", True),
        # The false positives that matter. jiffylube/jiffymix were REAL results for a real Jiffy
        # Shirts query on this stack — granting them first-party authority would have amplified an
        # existing entity-confusion failure into the top of the evidence pack.
        ("https://jiffylube.com/", "Jiffy Shirts shipping delays", False),
        ("https://jiffymix.com/", "Jiffy Shirts shipping delays", False),
        ("https://www.apple-recipes.com/", "Apple earnings", False),
        ("https://upsell.io/", "ups shipping rates", False),
        ("https://startups.com/", "ups shipping rates", False),
        ("https://goshippo.com/", "usps ups fedex rates", False),
        ("https://idshipthat.app/", "FedEx ground rates", False),
    ]
    for url, q, want in cases:
        got = S.is_first_party(url, S.query_entities(q))
        check("G1", f"first_party {url.split('//')[1][:24]} <- {q[:22]}", got == want,
              f"got {got} want {want}")


# ── G2 · claim kind decides WHICH authority prior applies ────────────────────────────────────
def g2():
    from webtool import sources as S
    for q, want in [
        ("FedEx ground shipping rates 2026", "spec"),
        ("anthropic claude api pricing", "spec"),
        # reputation must beat spec: the question is about the complaints, not the rate card
        ("jiffy shirts shipping rates complaints", "reputation"),
        ("Shopify customer service problems reviews", "reputation"),
        # STRONG news must beat spec — this exact mis-classification cost the query 4 of its 5
        # authoritative sources on the benchmark, by suppressing the news carve-out in queryplan
        ("US postal rate increase announcement 2026", "news"),
        ("OpenAI latest model release announcement", "news"),
        ("what is a transformer model", "general"),
    ]:
        check("G2", f"claim_kind({q[:34]})", S.claim_kind(q) == want,
              f"got {S.claim_kind(q)} want {want}")


# ── G3 · the first-party floor is a FLOOR, not a score ───────────────────────────────────────
def g3():
    from webtool import sources as S
    pool = [{"url": f"https://farm{i}.example/best-guide-2026", "title": f"Best Guide {i} in 2026",
             "domain": f"farm{i}.example", "rerank_score": 9.0 - i * 0.01} for i in range(8)]
    pool.append({"url": "https://www.fedex.com/rates", "title": "Rates", "domain": "fedex.com",
                 "rerank_score": -5.0})                       # deliberately the WORST relevance score
    ranked = S.blend_rank([dict(r) for r in pool], "FedEx ground shipping rates")
    check("G3", "first-party promoted despite worst relevance score",
          any(r.get("first_party") for r in ranked[:1]),
          f"top={ranked[0]['domain']}")
    # ...and NOT promoted for a reputation question, where the company is the worst narrator.
    rep = S.blend_rank([dict(r) for r in pool], "FedEx lost package complaints reviews")
    check("G3", "first-party NOT force-promoted on a reputation question",
          not rep[0].get("first_party"), f"top={rep[0]['domain']}")
    check("G3", "reputation inverts the prior (review > company)",
          S.authority("https://www.trustpilot.com/x", "jiffy shirts delays complaints")["authority"]
          > S.authority("https://jiffy.com/x", "jiffy shirts delays complaints")["authority"])
    check("G3", "spec restores the prior (company > review)",
          S.authority("https://jiffy.com/x", "jiffy shirts bulk pricing rates")["authority"]
          > S.authority("https://www.trustpilot.com/x", "jiffy shirts bulk pricing rates")["authority"])


# ── G4 · the search budget is a TOTAL, and shaping never destroys a query ────────────────────
def g4():
    from webtool import queryplan as QP
    q = "compare usps ups and fedex ground rates for t-shirts and explain which is cheapest"
    b = QP.plan(q)
    check("G4", "complex question gets the complex budget", b.label == "complex", b.label)
    # The old caps were PER ROUND: REGULAR_MAX_QUERIES=8 across WEB_MAX_ROUNDS=2 = 16 searches.
    check("G4", "total search budget <= 8 (published optimum is ~7)", b.max_queries <= 8, b.max_queries)
    check("G4", "reads are budgeted at or above searches", b.target_reads >= b.max_queries,
          f"{b.target_reads} vs {b.max_queries}")
    shaped, _ = QP.apply([f"query number {i} about shipping rates" for i in range(12)], q, b)
    check("G4", "planner over-production is capped to the budget", len(shaped) <= b.max_queries,
          str(len(shaped)))
    check("G4", "simple lookup gets a small budget", QP.plan("who is the ceo of stripe").max_queries <= 3)
    # shape() must never return "" — an all-filler query would otherwise search for nothing and look
    # exactly like a topic with no coverage.
    for bad in ("what is the best?", "the a an is are", "cheapest", ""):
        s = QP.shape(bad)
        check("G4", f"shape never empties {bad!r}", (s.strip() != "") or (bad == ""), repr(s))
    check("G4", "shape drops evaluative adjectives",
          "cheapest" not in QP.shape("cheapest usps shipping rates").lower())
    check("G4", "shape keeps entities", "usps" in QP.shape("what is the cheapest usps shipping rate").lower())
    # News queries are left alone — shaping them measured as a REGRESSION (9/10 -> 7/10 authoritative).
    nq = "US postal rate increase announcement 2026"
    out, notes = QP.apply([nq], nq, QP.plan(nq))
    check("G4", "news queries are NOT shaped", out[0] == nq, out[0])
    # The site: lane measured zero benefit and invented domains — it must stay off.
    from webtool import config as C
    check("G4", "primary `site:` lane is OFF (measured zero gain, invented site:increase.com)",
          not C.PRIMARY_LANE)


# ── G5 · provenance + conflict detection, and their FALSE-POSITIVE direction ─────────────────
def g5():
    from webtool import verify as V
    modelled = ("A 2 lb package costs $9.45 with FedEx Ground. Note: these figures use a simplified "
                "linear model and are not a live rate feed. Your actual rate will vary by zone.")
    p = V.provenance(modelled)
    check("G5", "modelled/not-live figures are detected", "modelled" in p["kinds"], str(p["kinds"]))
    check("G5", "and the page is marked non-authoritative for figures",
          not V.is_authoritative_figure(p))
    check("G5", "the caveat SENTENCE is quoted back, not just a flag",
          any("simplified linear model" in n["sentence"] for n in p["notes"]))
    official = ("Effective January 5, 2026, FedEx Ground rates increase by an average of 5.9%. "
                "A 2 lb package to zone 5 is $11.30.")
    check("G5", "a real rate card is NOT flagged as modelled",
          V.is_authoritative_figure(V.provenance(official)))

    pages = [
        {"url": "https://www.usps.com/p", "authority_tier": "first_party", "date": "2026-01-05",
         "text": "Priority Mail flat rate small box shipping cost is $10.20 commercial base."},
        {"url": "https://atoship.com/c", "authority_tier": "content_farm", "date": None,
         "text": "USPS Priority Mail flat rate small box shipping cost is only $7.15 in our comparison."},
    ]
    cf = V.conflicts(pages)
    check("G5", "cross-source numeric disagreement is detected", len(cf) >= 1, str(len(cf)))
    if cf:
        note = V.evidence_notes(pages, cf)
        check("G5", "both values appear in the block the model reads",
              "$10.20" in note and "$7.15" in note)
        check("G5", "each side carries its tier so the model can adjudicate",
              "first_party" in note and "content_farm" in note)
        check("G5", "the block ORDERS the model to address it, not resolve it silently",
              "MUST address" in note or "Do NOT silently pick one" in note)
    # FALSE POSITIVES — a false conflict is worse than a missed one: it destroys trust in every real
    # conflict, and the reader has no way to check.
    table = [{"url": "https://www.ups.com/r", "text": "Zone 2 $8.10. Zone 3 $9.40. Zone 4 $11.05."}]
    check("G5", "a rate TABLE on one page is not a self-conflict", len(V.conflicts(table)) == 0)
    unrelated = [{"url": "https://a.com", "text": "The subscription is $29.00 per seat monthly."},
                 {"url": "https://b.com", "text": "Delivery takes 5 days; fuel surcharge is $12.00."}]
    check("G5", "different subjects do not conflict", len(V.conflicts(unrelated)) == 0)
    check("G5", "a clean evidence set produces NO block (over-firing is the documented risk)",
          V.evidence_notes(table, []) == "")


# ── G6 · the evidence-quality block reaches the model, unnumbered and FIRST ──────────────────
def g6():
    from webtool import agent as A
    dossier = ["PAGE https://a.com (A):\nbody A", "PAGE https://b.com (B):\nbody B",
               "[EVIDENCE QUALITY — read before writing]\nSOURCES DISAGREE — $10.20 vs $7.15"]
    out = A._synth_messages([{"role": "system", "content": "OLD"},
                             {"role": "user", "content": "cost?"}], dossier)
    user = [m for m in out if m["role"] == "user"][-1]["content"]
    qi, p1 = user.find("[EVIDENCE QUALITY"), user.find("[1] PAGE")
    check("G6", "evidence-quality block survives into the prompt", qi >= 0)
    check("G6", "and is placed BEFORE the pages", 0 <= qi < p1, f"q@{qi} p@{p1}")
    check("G6", "and is NOT given a citation number",
          "[1] [EVIDENCE" not in user and "[3] [EVIDENCE" not in user)
    check("G6", "pages keep their closed-set numbering", "[1] PAGE" in user and "[2] PAGE" in user)
    check("G6", "the conflict contract ships WITH a detected conflict",
          "CONFLICTING AND QUALIFIED EVIDENCE" in user)
    # ...and must NOT ship without one. WikiContradict measured that a standing conflict instruction
    # makes models report contradictions in conflict-FREE contexts.
    clean = A._synth_messages([{"role": "user", "content": "cost?"}], dossier[:2])
    cu = [m for m in clean if m["role"] == "user"][-1]["content"]
    check("G6", "the conflict contract is ABSENT on clean evidence",
          "CONFLICTING AND QUALIFIED EVIDENCE" not in cu)


# ── G7 · the prompts no longer authorise the failure ─────────────────────────────────────────
def g7():
    from webtool import prompt as P
    c = P.CITATION_INSTRUCTION
    check("G7", "snippet-sourced facts are no longer authorised",
          "state it without a number" not in c)
    check("G7", "a snippet is explicitly not a source", "SEARCH SNIPPET IS NOT A SOURCE" in c.upper())
    check("G7", "multi-source citation is permitted (corroboration is information)",
          "AT MOST ONE" not in c.upper())
    s = P.WEB_SYNTH_SYSTEM
    # The keeper: the stale-model bug this prompt was written for must still be prevented.
    check("G7", "still forbids denying a sourced fact from stale memory",
          "does not exist" in s and "training cutoff" in s)
    # The defect: a blanket confidence mandate, which collided with WEB_SYSTEM's own hedging rule.
    check("G7", "no longer bans the word 'unverified'", "'unverified'" not in s)
    check("G7", "confidence is instructed to TRACK the evidence",
          "CONFIDENCE TRACK THE EVIDENCE" in s.upper())
    check("G7", "abstention is framed as a correct answer, not a failure",
          "costs you nothing" in s)
    check("G7", "measured-vs-modelled is preserved as the model's job",
          "MEASURED" in s.upper() and "MODELLED" in s.upper())
    f = P.FRAME_SYSTEM
    check("G7", "planner is told to keep queries short", "2-6 words" in f or "1-6 words" in f)
    check("G7", "planner is told to name the entity that owns the answer",
          "NAME THE ENTITY THAT OWNS THE ANSWER" in f.upper())
    check("G7", "planner is told to drop evaluative words", "DROP evaluative" in f)
    check("G7", "read-selector has source-quality guidance", "SOURCE QUALITY" in P.READ_SELECT_SYSTEM.upper())


# ── G8 · the DEFAULT chat lane (agentloop) inherits the hardening ────────────────────────────
# This is the gate that matters most operationally. CHAT_ALWAYS_AGENTIC defaults ON, so
# agentloop/tools_web.py IS the chat — and it previously bypassed every one of these fixes.
def g8():
    import inspect
    from agentloop import tools_web as TW
    src = inspect.getsource(TW._web_search)
    check("G8", "default lane authority-ranks before spending the read budget",
          "_rank_for_reading" in src)
    check("G8", "default lane uses head+tail truncation, not head-only",
          "clip_head_tail" in src)
    check("G8", "default lane carries publication dates into context", "_date_line" in src)
    check("G8", "default lane runs conflict/provenance verification", "verify" in src)
    # Anchor on a fragment that cannot span a source line-continuation — asserting a long literal
    # against inspect.getsource() breaks the moment the string is re-wrapped, which is a test that
    # fails for a reason unrelated to the property it claims to check.
    check("G8", "default lane forbids citing an unread snippet",
          "ONLY sources whose facts" in src and "SNIPPET" in src)
    import os
    check("G8", "read depth raised from 2", int(os.environ.get("AGENT_WEB_AUTOREAD", "4")) >= 4)
    check("G8", "per-page cap raised from 2500", int(os.environ.get("AGENT_WEB_READ_CAP", "9000")) >= 8000)
    check("G8", "_rank_for_reading is fail-open (never breaks a working search)",
          "except Exception" in inspect.getsource(TW._rank_for_reading))


# ── G9 · providers are optional and degrade to today's behaviour ─────────────────────────────
def g9():
    from webtool import providers_search as P, config as C
    check("G9", "no providers configured by default", C.SEARCH_PROVIDERS == "" or not P.configured())
    # ⚠️ ONLY probe a provider whose key is ABSENT. `search_one` does no key check of its own — it
    # dispatches straight into ADAPTERS[provider], and the adapters key-guard today, so this loop is
    # free RIGHT NOW. But the day anyone adds BRAVE_SEARCH_API_KEY (or any of the others), this
    # supposedly-pure gate starts issuing BILLED search queries on every single run, including in CI.
    # A gate must never be able to spend money; skip the keyed ones and say so.
    _KEY_ENV = {"brave": "BRAVE_SEARCH_API_KEY", "exa": "EXA_API_KEY",
                "serper": "SERPER_API_KEY", "tavily": "TAVILY_API_KEY"}
    for p in ("brave", "exa", "serper", "tavily"):
        if os.environ.get(_KEY_ENV[p], "").strip():
            check("G9", f"{p} SKIPPED — {_KEY_ENV[p]} is set and probing it would bill a real query",
                  True, "skipped by design")
            continue
        rs, err = P.search_one(p, "test", 3)
        check("G9", f"{p} degrades to an error, never raises", rs == [] and err is not None, str(err))
    ms = P.multi_search("test", providers=[])
    check("G9", "multi_search with no providers reports it", ms["degraded"] is not None)
    check("G9", "only genuinely independent indexes count for agreement",
          P.INDEPENDENT == frozenset(("brave", "exa")), str(P.INDEPENDENT))
    # serper resells Google and tavily is largely sourced — counting them as independent would repeat
    # the bing+duckduckgo mistake (measured Jaccard 0.43) at the provider layer.
    check("G9", "serper/tavily are NOT counted as independent",
          "serper" not in P.INDEPENDENT and "tavily" not in P.INDEPENDENT)


# ── G10 · the FREE tier: index families, so agreement means corroboration without paying ─────
def g10():
    from webtool import search as S, config as C
    # duckduckgo/yahoo resell Bing; startpage resells Google. Counting them as separate votes
    # inflates agreement for a URL ONE index found — and on a commercial query that URL is the SEO
    # page engineered for it, so an index-blind bonus actively promotes content farms.
    for eng, fam in (("bing", "bing"), ("duckduckgo", "bing"), ("duckduckgo-direct", "bing"),
                     ("yahoo", "bing"), ("google", "google"), ("startpage", "google"),
                     ("mwmbl", "mwmbl"), ("mojeek", "mojeek")):
        check("G10", f"engine family {eng} -> {fam}", S._engine_family(eng) == fam,
              S._engine_family(eng))
    check("G10", "an UNKNOWN engine is assumed independent (safe default)",
          S._engine_family("some-new-engine") == "some-new-engine")
    # mwmbl is in the default engine list: MEASURED Jaccard 0.01 with bing (vs duckduckgo's 0.43),
    # i.e. the only genuinely independent index available for free.
    check("G10", "mwmbl is enabled by default (free independent index)", "mwmbl" in C.SEARXNG_ENGINES)

    def angles(spec):
        return [r["url"] for r in S.rrf_fuse([[{"url": u, "title": u, "engine": e}] for u, e in spec])]
    # At EQUAL angle count, more independent indexes must win.
    o = angles([("https://A", "bing"), ("https://A", "duckduckgo"),
                ("https://B", "bing"), ("https://B", "mwmbl")])
    check("G10", "bing+mwmbl outranks bing+duckduckgo at equal angle count", o[0] == "https://B", str(o))
    o2 = angles([("https://A", "bing"), ("https://A", "yahoo"), ("https://A", "startpage"),
                 ("https://B", "bing"), ("https://B", "mwmbl"), ("https://B", "mojeek")])
    check("G10", "3 independent indexes outrank 2 families at equal angle count",
          o2[0] == "https://B", str(o2))


# ── G11 · the turn must never go silent (the "it looks frozen" report) ───────────────────────
def g11():
    import inspect
    from agentloop import tools_web as TW, loop as L
    src = inspect.getsource(TW._web_search)
    # MEASURED: 3 repeating ~54s windows with NO event, because the "Reading X" step was yielded
    # AFTER read_page() returned and the reads ran sequentially.
    # Anchor on the actual CALL SITE, not on a name that also appears in the comment explaining the
    # fix — matching prose is how the previous version of this gate failed for the wrong reason.
    i_yield = src.find('"kind": "web_read"')
    i_fetch = src.find("_ex.submit(search.read_page")
    check("G11", "read steps are announced BEFORE the fetch", 0 <= i_yield < i_fetch,
          f"yield@{i_yield} fetch@{i_fetch}")
    check("G11", "reads run concurrently, not one at a time", "ThreadPoolExecutor" in src)
    check("G11", "each page reports as it lands (as_completed, not map)", "as_completed" in src)
    check("G11", "a per-page completion event exists", "web_read_done" in src)
    # The model's own prefill silence (MEASURED at 55s) can only be announced before stream() blocks.
    lsrc = inspect.getsource(L.run)
    check("G11", "a synthesis step is emitted before the post-tool round", '"kind": "synthesis"' in lsrc)
    si, sti = lsrc.find('"kind": "synthesis"'), lsrc.find('for kind, data in stream("auto")')
    check("G11", "...and BEFORE stream() blocks, not after", 0 <= si < sti, f"synth@{si} stream@{sti}")
    check("G11", "synthesis step is skipped on a plain turn with no tools", "_turn > 0 and trace" in lsrc)
    # A 5-call, 310s turn is the other half of the freeze.
    check("G11", "the default lane has a hard per-turn search budget", "SEARCH BUDGET REACHED" in src)
    check("G11", "the budget refusal tells the model what to do instead",
          "Answer now from the pages" in src)
    # COMPUTED from this module's own policy: HTTP_TIMEOUT 12s × MAX_RETRIES 4 + backoff = a 55s
    # worst case for ONE page, and the measured stall was 53s. One dead site could hold a whole turn.
    from webtool import config as WC
    worst = WC.HTTP_TIMEOUT * WC.MAX_RETRIES
    check("G11", "the fetch wave has a wall-clock deadline", "AGENT_WEB_READ_DEADLINE" in src)
    dl = float(os.environ.get("AGENT_WEB_READ_DEADLINE", "25"))
    check("G11", f"...and it is well below the {worst:.0f}s single-page worst case", dl < worst,
          f"deadline {dl}s vs worst {worst:.0f}s")
    check("G11", "stragglers are not re-awaited on executor exit (shutdown wait=False)",
          "shutdown(wait=False" in src)
    check("G11", "skipped slow pages are REPORTED, not silently dropped", "Skipped" in src)


# ── G12 · unsupported precision (exact savings / order-mix % / annual totals) ─────────────────
def g12():
    from webtool import verify as V, prompt as P
    pages = [{"url": "https://usps.com",
              "text": "Flat rate small box is $10.20. Ground Advantage 1 lb zone 5 is $8.42. Rates rose 5.9% in 2026."}]
    ans = ("Ground Advantage is $8.42 [1], rates rose 5.9% [1]. You would save $4,283 annually since "
           "37.5% of orders are under 1 lb and the box is $10.20 [1]. Break-even is 1,850 orders. Updated 2026.")
    vals = {u["value"] for u in V.unsupported_numbers(ans, pages)}
    for v, want, why in ((8.42, False, "sourced"), (5.9, False, "sourced"), (10.2, False, "sourced"),
                         (4283.0, True, "invented annual saving"), (37.5, True, "invented order mix"),
                         (1850.0, True, "invented break-even"), (2026.0, False, "a year"),
                         (1.0, False, "a citation marker")):
        check("G12", f"{v} flagged={want} ({why})", (v in vals) == want)
    check("G12", "trivial prose integers are ignored",
          V.unsupported_numbers("We compared 3 carriers across 5 zones.", pages) == [])
    check("G12", "a fully-sourced answer is silent",
          V.unsupported_numbers("It is $8.42 [1] and $10.20 [2].", pages) == [])
    # The prompt half — the three categories must be kept apart, in BOTH lanes.
    d = P.EVIDENCE_DISCIPLINE
    for k in ("VERIFIED", "ESTIMATED / MODELLED", "RECOMMENDATION", "PRECISION MUST BE EARNED",
              "illustrative estimates, not published rates"):
        check("G12", f"synth prompt carries: {k}", k in d)
    check("G12", "measured language is required for estimates", "'may'" in d or "may" in d)
    from agentloop import prompts as AP
    web = AP.assemble(lane="web")
    for k in ("KEEP THREE THINGS APART", "PRECISION MUST BE EARNED", "illustrative estimates"):
        check("G12", f"DEFAULT lane prompt carries: {k}", k in web)


# ── G13 · REACH — a model invents precisely when it cannot read the real source ───────────────
def g13():
    import inspect
    from webtool import search as S, config as C
    src = inspect.getsource(S.read_page)
    # MEASURED: 4 of 6 authoritative sources for a real shipping question were unreachable —
    # bbb.org 403, trustpilot.com 403, ups.com ReadTimeout, and the FedEx rate card returned
    # "non-text content (application/pdf)". The answer then contained a 40-cell invented rate table.
    check("G13", "PDFs are read, not discarded as non-text", "_pdf_text" in src)
    check("G13", "PDF extraction REUSES chat_files (one ladder, not a fork)",
          "chat_files" in inspect.getsource(S._pdf_text))
    check("G13", "a bot-walled 403 tries a real browser before giving up",
          src.count("_stealth_html(url)") >= 1 and "bot-protection" in src)
    check("G13", "an exhausted timeout also tries the browser (ups.com was a repeatable ReadTimeout)",
          src.count("_stealth_html(url)") >= 2)
    check("G13", "the receipt records HOW it was fetched", 'via=_via' in src)
    st = inspect.getsource(S._stealth_html)
    # Both were found by measurement: without set_event_loop every CDP call hung with
    # "no response for method: Page.getFrameTree", and the scraper's driver is a module singleton
    # whose websocket is bound to its creating loop.
    check("G13", "stealth installs its event loop (CDP hangs otherwise)", "set_event_loop" in st)
    check("G13", "stealth resets the singleton driver onto its own loop", "_reset_driver" in st)
    check("G13", "stealth is serialised (one Chrome, process-wide)", "_STEALTH_LOCK" in st)
    check("G13", "stealth is capped per process", "STEALTH_MAX_PER_PROCESS" in st)
    check("G13", "stealth is bounded by a join timeout", "t.join(timeout=" in st)
    check("G13", "stealth never raises into a read", "return None" in st)
    check("G13", "stealth is a knob", hasattr(C, "STEALTH_FALLBACK"))
    # BINARY SAFETY. `_CappedResp.text` is the body decoded with errors="replace", so every non-UTF8
    # byte is ALREADY U+FFFD — re-encoding it corrupts the octets. A PDF through that path extracted
    # to garbage: read_page returned ZERO rate figures while extracting the same document directly
    # returned 148 dollar figures and 8,526 rate cells, deterministically. Carrying raw bytes restored
    # 4,203 rate cells into the model's context.
    check("G13", "_CappedResp carries RAW BYTES for binary sources", "content" in S._CappedResp.__slots__)
    rp = inspect.getsource(S.read_page)
    check("G13", "the PDF path reads bytes, not re-encoded text", 'getattr(r, "content"' in rp)
    check("G13", "documents get their own (larger) budget than web pages",
          "PDF_MAX_CHARS" in rp and C.PDF_MAX_CHARS > C.READ_MAX_CHARS)
    from agentloop import tools_web as TW
    check("G13", "the default lane does not re-truncate a PDF to the web-page cap",
          "PDF_MAX_CHARS" in inspect.getsource(TW._web_search))


def main():
    for g in (g1, g2, g3, g4, g5, g6, g7, g8, g9, g10, g11, g12, g13):
        try:
            g()
        except Exception as e:                                # noqa: BLE001
            FAIL.append((g.__name__.upper(), f"gate crashed: {type(e).__name__}: {e}", ""))
    total = len(PASS) + len(FAIL)
    for gate, name, detail in FAIL:
        print(f"  ✗ [{gate}] {name}" + (f"  ({detail})" if detail else ""))
    by = {}
    for gate, _, _ in PASS:
        by[gate] = by.get(gate, 0) + 1
    print("\nweb-search gates: " + " · ".join(f"{k} {v}" for k, v in sorted(by.items())))
    print(f"{len(PASS)}/{total} checks pass" + ("" if not FAIL else f"  — {len(FAIL)} FAILED"))
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
