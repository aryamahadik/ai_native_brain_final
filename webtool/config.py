"""webtool config — every knob is a READ_WEB_* env var with a measured default, mirroring
brain/config.py's convention (os.environ.get(KEY, default) + one-line purpose). NOTHING is
hardcoded; flip any of these in .env without touching code.

This package runs IN-PROCESS in the chat server. The LIVE server runs under SYSTEM python3.12 which HAS
torch + MPS + sentence-transformers, so the cross-encoder reranker (webtool/rerank.py) loads fine in
production. Keep heavy imports LAZY (rerank only loads its model on first use) so importing this package
stays cheap and a torch-less environment degrades gracefully (the reranker is fail-open).
"""
import os


def _flag(key, default="1"):
    """env truthy flag: '1'/'true' on, '0'/'false'/'' off (same shape as brain/config.py)."""
    return os.environ.get(key, default).strip().lower() not in ("0", "false", "no", "")


# ── Master switch ──────────────────────────────────────────────────────────────────────
# When ON, the model the user picks in the UI gets a web_search tool and decides when to use
# it (Claude/GPT/Gemini "web search on" behavior). OFF → chat behaves exactly as before.
WEB_SEARCH = _flag("READ_WEB_SEARCH", "1")

# ── SearXNG backend (the user's self-hosted instance — wire the URL in .env) ─────────────
# The JSON API: <URL>/search?q=...&format=json . The instance MUST have `json` enabled in its
# settings.yml (`search.formats: [html, json]`) or it returns 403 on format=json.
SEARXNG_URL = os.environ.get("READ_WEB_SEARXNG_URL", "http://localhost:8080").rstrip("/")
# ENGINES: explicitly ask for the full set rather than leaving it to the instance default. MEASURED
# 2026-07-31 on the live instance for one query: instance-default ("") answered with duckduckgo ONLY
# (10 results, 1 engine); this explicit list answered with bing + duckduckgo (11 fused results, 2
# engines). That difference is load-bearing — search.rrf_fuse awards a cross-engine AGREEMENT bonus, so
# with a single responding engine the entire agreement half of our ranking is a no-op. The scraper
# (ai_web_scraper.py) has carried this exact list since §0w-k-2 while the chat lane never got it.
# HONEST LIMIT: google is CAPTCHA-blocked and brave/startpage/qwant are rate-limit "Suspended" on a
# single residential IP, so in practice 2 of these 7 answer. More engines here cannot fix that; only a
# paid search API or rotating egress can. See §0bq.
# MWMBL ADDED 2026-07-31 — the free answer to index independence, and it MEASURED as one.
# Overlap with bing, mean Jaccard over 4 queries: **0.01** (1 shared URL out of ~40). For comparison
# DuckDuckGo — the other engine that answers here — overlaps bing at 0.43 (0.67-0.82 on commercial
# queries) because its index is largely Bing-derived. mwmbl is a volunteer-run OPEN crawler with its
# own index, so it is the only genuinely independent vote available without paying. It also tripled
# raw recall in an A/B (48 -> 159 URLs over 6 queries).
# HONEST: its index is SMALL, so any single mwmbl result is lower quality than a Bing one. That is
# fine for what it is used for — an INDEPENDENT vote for the agreement bonus, and extra candidates for
# the authority ranker to choose from. It is not a replacement for bing.
# `yahoo` was probed and REJECTED: it returned 7 results once and 0 on four consecutive attempts.
SEARXNG_ENGINES = os.environ.get("READ_WEB_SEARXNG_ENGINES",
                                 "google,bing,duckduckgo,brave,startpage,mojeek,qwant,mwmbl")

# WHICH ENGINES ARE ACTUALLY INDEPENDENT OF EACH OTHER. `rrf_fuse` awards an AGREEMENT bonus to a URL
# found by several engines — but agreement is only evidence when the indexes are separate, and most
# of these are not. duckduckgo/yahoo resell Bing; startpage resells Google. Two of them agreeing is
# ONE index speaking twice, and on a commercial query the thing they agree on is the SEO page — so an
# index-blind bonus actively promotes content farms. Engines are grouped into FAMILIES; the bonus
# counts distinct families, not distinct engine names.
ENGINE_FAMILY = {
    "bing": "bing", "duckduckgo": "bing", "duckduckgo-direct": "bing", "yahoo": "bing",
    "google": "google", "startpage": "google", "google news": "google",
    "brave": "brave", "mojeek": "mojeek", "mwmbl": "mwmbl", "marginalia": "marginalia",
    "qwant": "qwant", "yacy": "yacy", "presearch": "presearch",
}
SAFESEARCH = int(os.environ.get("READ_WEB_SAFESEARCH", "1"))       # 0 off · 1 moderate · 2 strict
SEARCH_LANG = os.environ.get("READ_WEB_LANGUAGE", "en")

# ── PAID SEARCH PROVIDERS (webtool/providers_search.py) — OPTIONAL, OFF UNLESS A KEY IS SET ──
# MEASURED 2026-07-31: of the 7 engines requested above, only bing + duckduckgo answer, and their
# result sets overlap at mean Jaccard 0.43 (0.67-0.82 on commercial queries) because DDG's index is
# largely Bing-derived — so the cross-engine AGREEMENT half of our ranking is one index agreeing with
# itself. google and mojeek return 0 results with an EMPTY unresponsive list (a silent failure).
# An independently-crawled index is the only real fix; it cannot be configured into existence.
#   RECOMMENDED:  BRAVE_SEARCH_API_KEY=...  READ_WEB_SEARCH_PROVIDERS=brave
#   Brave is $5/1k requests, 50 QPS, and has its OWN crawl — a genuine cross-check rather than a
#   cheaper path to the same Bing results. Add `exa` for neural retrieval whose `highlights` can
#   substitute for a page fetch. ~$0.05 per carefully-researched question, all in.
# WITH NO KEYS SET this is inert and search behaviour is byte-identical to today.
# ⚠️ Do NOT design against Bing (retired 11 Aug 2025) or Google CSE (closed to new customers, EOL
#    1 Jan 2027 — a new key cannot be obtained).
SEARCH_PROVIDERS = os.environ.get("READ_WEB_SEARCH_PROVIDERS", "")   # csv, e.g. "brave,exa"
PROVIDER_AGREEMENT_BONUS = float(os.environ.get("READ_WEB_PROVIDER_AGREEMENT_BONUS", "0.25"))
EXA_CONTENTS = _flag("READ_WEB_EXA_CONTENTS", "1")                 # ask Exa for relevant highlights
TAVILY_DEPTH = os.environ.get("READ_WEB_TAVILY_DEPTH", "basic")    # basic | advanced

# ── STEALTH FALLBACK for bot-walled pages (webtool/search.py::_stealth_html) ─────────────
# MEASURED: 4 of 6 authoritative sources for a real question were unreachable over httpx —
# bbb.org 403, trustpilot.com 403, ups.com ReadTimeout, FedEx rate card (PDF). Those are exactly the
# pages a good answer cites. ⚠️ PLAIN CURL DOES NOT HELP: with full browser headers both 403s
# persisted, because Cloudflare-class protection fingerprints the TLS/HTTP2 stack, not the headers.
# A real browser does work — stealth Chrome pulled 1.1M chars from Trustpilot in 5.7s and 237k from
# ups.com in 4.1s. Kept as a LAST RESORT: it launches a browser, the driver is a PROCESS SINGLETON
# (concurrent calls would fight over one Chrome), so it is locked and capped.
STEALTH_FALLBACK = _flag("READ_WEB_STEALTH_FALLBACK", "1")
STEALTH_TIMEOUT = float(os.environ.get("READ_WEB_STEALTH_TIMEOUT", "40"))
STEALTH_SETTLE = float(os.environ.get("READ_WEB_STEALTH_SETTLE", "3"))     # let the JS challenge clear
STEALTH_LOCK_WAIT = float(os.environ.get("READ_WEB_STEALTH_LOCK_WAIT", "2"))
STEALTH_MAX_PER_PROCESS = int(os.environ.get("READ_WEB_STEALTH_MAX", "40"))

# ── QUERY SHAPING + SEARCH BUDGET (webtool/queryplan.py) ─────────────────────────────────
# MEASURED 2026-07-31 on the live instance: a 4-word query returned 5/7 primary-source results while
# the same question at 15 words returned 0/10, and a 14-word "cheapest …" query returned SIX flight-
# booking sites. Long queries are scored as a bag of common words, so the adjectives outweigh the
# entities. prompt.FRAME_SYSTEM was producing exactly those long queries; `shape` bounds them
# deterministically because prompt steering alone is documented as insufficient for this.
QUERY_SHAPE = _flag("READ_WEB_QUERY_SHAPE", "1")                   # master switch for query compression
QUERY_MAX_TERMS = int(os.environ.get("READ_WEB_QUERY_MAX_TERMS", "6"))   # content tokens kept per query
# Drop superlatives ("cheapest", "best") from the RETRIEVAL string — they are the user's intent, which
# the ANSWER must still honour, but as search terms they select for documents written to rank for them.
# MEASURED: "cheapest shipping carrier small business 2026" -> mean authority 0.24 (0/10 authoritative);
# "usps ups fedex ground shipping rates" -> 0.99 (7/7). See the note at the top of queryplan.py, incl.
# the honest limit that compression ALONE moved first-party hits only 0/57 -> 1/57.
QUERY_DROP_EVALUATIVE = _flag("READ_WEB_QUERY_DROP_EVALUATIVE", "1")
# ⚠️ OFF: MEASURED to add nothing. Head-to-head over 8 queries, shaped-query-alone vs +site: lanes gave
# IDENTICAL evidence sets (authoritative 18 vs 18, first-party 13 vs 13). When the query names a real
# brand the plain query already reaches that brand's site; when it does not, the lane is noise. It also
# INVENTED domains ("US postal rate increase…" -> site:postal.com, site:increase.com), spending 2 of a
# 7-query budget on a common noun. Do not re-enable without re-measuring. See queryplan.primary_lane.
PRIMARY_LANE = _flag("READ_WEB_PRIMARY_LANE", "0")
PRIMARY_LANE_MAX = int(os.environ.get("READ_WEB_PRIMARY_LANE_MAX", "2"))  # at most N first-party lanes per turn

# TOTAL searches per turn, across ALL rounds (the old REGULAR_MAX_QUERIES was PER ROUND — 8 × 2 rounds
# = 16 searches). Published measurement: from 2 → 150 tool calls, citation fact-check accuracy falls
# ~42% while link-validity stays above 92% (the citations keep LOOKING right), with the optimum near
# seven searches. Reads are budgeted at or above searches on purpose — the failure being fixed is an
# agent that searched broadly and read nothing carefully.
BUDGET_SIMPLE_QUERIES = int(os.environ.get("READ_WEB_BUDGET_SIMPLE_Q", "2"))
BUDGET_SIMPLE_READS = int(os.environ.get("READ_WEB_BUDGET_SIMPLE_R", "3"))
BUDGET_MODERATE_QUERIES = int(os.environ.get("READ_WEB_BUDGET_MODERATE_Q", "4"))
BUDGET_MODERATE_ROUNDS = int(os.environ.get("READ_WEB_BUDGET_MODERATE_ROUNDS", "2"))
BUDGET_MODERATE_READS = int(os.environ.get("READ_WEB_BUDGET_MODERATE_R", "5"))
BUDGET_COMPLEX_QUERIES = int(os.environ.get("READ_WEB_BUDGET_COMPLEX_Q", "7"))
BUDGET_COMPLEX_ROUNDS = int(os.environ.get("READ_WEB_BUDGET_COMPLEX_ROUNDS", "2"))
BUDGET_COMPLEX_READS = int(os.environ.get("READ_WEB_BUDGET_COMPLEX_R", "8"))

# ── SOURCE AUTHORITY (webtool/sources.py) ────────────────────────────────────────────────
# MEASURED: the ms-marco cross-encoder, given the real pool for "cheapest shipping carrier for
# t-shirts small business 2026", reordered it to a top-10 of 8 content farms and 0 primary sources.
# Relevance ranking cannot see authority — a content farm's whole business is matching the query
# text — so authority is a separate signal blended in here rather than another reranker prompt.
AUTHORITY_ENABLED = _flag("READ_WEB_AUTHORITY", "1")
AUTHORITY_WEIGHT = float(os.environ.get("READ_WEB_AUTHORITY_WEIGHT", "0.45"))   # blend vs relevance
RELEVANCE_WEIGHT = float(os.environ.get("READ_WEB_RELEVANCE_WEIGHT", "0.55"))
# A HARD floor, not a score boost: if the pool contains the subject's own source, this many of the
# top slots are guaranteed to include one. Blending alone is still a score and can be out-weighed by
# eight well-optimised content farms — which is exactly the measured 12/12-SEO-pages failure. Does
# not apply to reputation questions (a company is the worst source on its own complaints).
FIRST_PARTY_FLOOR = int(os.environ.get("READ_WEB_FIRST_PARTY_FLOOR", "1"))

# ── EVIDENCE VERIFICATION (webtool/verify.py) ────────────────────────────────────────────
# Published measurement: one supporting passage -> 82.9-97.6% correct; two CONTRADICTORY passages
# with a naive prompt -> 2.1-10%. The model does not get confused, it silently picks the value
# matching its prior. Explicitly telling it conflicts exist recovers most of that loss.
VERIFY_ENABLED = _flag("READ_WEB_VERIFY", "1")
VERIFY_CONFLICT_TOL = float(os.environ.get("READ_WEB_VERIFY_TOL", "0.15"))   # relative divergence = conflict
VERIFY_MAX_CONFLICTS = int(os.environ.get("READ_WEB_VERIFY_MAX_CONFLICTS", "6"))

# ── Result shaping ───────────────────────────────────────────────────────────────────────
MAX_RESULTS = int(os.environ.get("READ_WEB_MAX_RESULTS", "30"))    # results returned per search — a DEEPER pool so RRF fusion + the cross-encoder reranker have real candidates to rank (10 starves both)
# MERGE a SECOND source (direct DuckDuckGo via the `ddgs` lib) into each SearXNG search → wider, more
# reliable recall (our SearXNG's google/brave/startpage engines are often CAPTCHA/rate-suspended, so it
# falls back to ~duckduckgo-only; the direct DDG call adds NEW urls). Fail-open. Mirrors ai_web_scraper.
DDG_MERGE = _flag("READ_WEB_DDG_MERGE", "1")
DDG_MAX = int(os.environ.get("READ_WEB_DDG_MAX", "12"))            # results to pull from the direct DDG source
DDG_TIMEOUT = int(os.environ.get("READ_WEB_DDG_TIMEOUT", "5"))    # ddgs internal timeout — short = FAST (~1.2s vs ~7s with the lib default), measured no recall loss; the laptop-freeze-free speed lever
SNIPPET_MAX = int(os.environ.get("READ_WEB_SNIPPET_MAX", "500"))   # chars of each result snippet (richer fallback when a read is blocked)
READ_PAGE = _flag("READ_WEB_READ_PAGE", "1")                       # expose the read_page tool too
READ_MAX_CHARS = int(os.environ.get("READ_WEB_READ_MAX_CHARS", "16000"))  # fetched-page text cap (big = real tables/schedules survive)
# A PDF is a DENSE PRIMARY SOURCE, not a web page — it carries no nav, no ads, no chrome, and it is
# usually the authoritative artifact itself (a rate card, a tariff, a filing). MEASURED on the real
# FedEx Standard List Rates 2026: 119,998 chars of extracted text holding 148 dollar figures, of which
# the 16,000-char web-page cap preserved about 19 — i.e. the model was handed ~13% of the rate data and
# correctly reported that the Ground pages "were not extracted". Giving documents their own budget is
# the cheap part of the fix; see the honest limit below.
PDF_MAX_CHARS = int(os.environ.get("READ_WEB_PDF_MAX_CHARS", "60000"))
RAW_PAGE_MAX_CHARS = int(os.environ.get("READ_WEB_RAW_PAGE_MAX_CHARS", "14000"))  # per-page cap when storing RAW read text in the dossier (no distill); max ~10 pages * 14k = 140k < DOSSIER_MAX_CHARS so every page survives the final synth
REGULAR_READ_N = int(os.environ.get("READ_WEB_REGULAR_READ_N", "5"))   # TARGET # of SUCCESSFUL reads per round. 5 = fast (Grok/Claude-class) — the cross-encoder rerank makes the top-5 the BEST 5, so fewer reads+distills with no quality loss. Bump for max thoroughness.
READ_POOL = int(os.environ.get("READ_WEB_READ_POOL", "20"))   # MAX candidate pages the selector hands the gatherer to read DOWN (skipping blocks) to hit REGULAR_READ_N; bigger pool = more distinct same-name candidates for ambiguous entity queries
REGULAR_MAX_QUERIES = int(os.environ.get("READ_WEB_REGULAR_QUERIES", "8"))  # MAX queries per round (LLM decides how many it needs)
SEARCH_CONCURRENCY = int(os.environ.get("READ_WEB_SEARCH_CONCURRENCY", "8"))  # run a round's MULTI-LANE queries in PARALLEL (independent → wall-clock = slowest single search, not the sum). Regular web search only — deep research is untouched.
WEB_MAX_ROUNDS = int(os.environ.get("READ_WEB_MAX_ROUNDS", "2"))       # agentic rounds: search→select→read, loop if the LLM wants more. 2 = fast — round-1 (parallel queries + rerank + 5 reads) answers most; the early-stop `enough` gate + round-2 only when truly needed. (Was 3 → one fewer sequential wave.)
READ_CONCURRENCY = int(os.environ.get("READ_WEB_READ_CONCURRENCY", "10"))  # pages read in parallel (optimize wall-clock)
RRF_K = int(os.environ.get("READ_WEB_RRF_K", "60"))               # Reciprocal Rank Fusion constant: fuse the multi-lane query result lists so a URL ranked across MANY angles floats to the top of the read pool (model-free, ~0 cost)
RRF_FUSE = _flag("READ_WEB_RRF_FUSE", "1")                        # master switch for RRF candidate fusion
# Cross-encoder RERANKER — neural relevance reranking of the candidate pool (the precision lever Perplexity/
# Exa use). Default is a TINY, fast, CPU-friendly model: cross-encoder/ms-marco-MiniLM-L-6-v2 (~22M params /
# 88MB, trained on MS MARCO passage ranking = exactly query→web-relevance; ~25ms for 30 pairs on CPU, no
# GPU/MPS memory pressure → won't bog the laptop). Fail-open: degrades to RRF order if it can't load. For
# maximum accuracy at higher cost, set READ_WEB_RERANK_MODEL=BAAI/bge-reranker-v2-m3 + DEVICE=mps.
RERANK_ENABLED = _flag("READ_WEB_RERANK", "1")
RERANK_MODEL = os.environ.get("READ_WEB_RERANK_MODEL", "cross-encoder/ms-marco-MiniLM-L-6-v2")
RERANK_DEVICE = os.environ.get("READ_WEB_RERANK_DEVICE", "cpu")   # cpu by default — a 22M model is fast on CPU + no GPU/MPS spike (the laptop-freeze fix)
RERANK_MAX_LEN = int(os.environ.get("READ_WEB_RERANK_MAX_LEN", "512"))
RERANK_POOL = int(os.environ.get("READ_WEB_RERANK_POOL", "30"))   # how many top RRF candidates to cross-encode
DISTILL = _flag("READ_WEB_DISTILL", "1")                          # Reason-in-Documents: worker distills each read page to ONLY the query-relevant cited spans before the dossier (denoise 5-10x, kills buried-answer)
DISTILL_MAX_CHARS = int(os.environ.get("READ_WEB_DISTILL_MAX_CHARS", "11000"))  # raw page text fed to the distiller
FACTCHECK = _flag("READ_WEB_FACTCHECK", "1")                           # verify the drafted answer vs the gathered sources
# Controls ONLY the appended Sources LIST at the END of the answer (the "**Sources** / ## Sources"
# footer). OFF (default): no end-of-answer list — the UI sources widget already lists every source.
# The model still writes its normal INLINE citations in the body; only the trailing list is dropped.
ANSWER_SOURCES = _flag("READ_WEB_ANSWER_SOURCES", "0")

# ── Deep research (the parallel-agent mode, toggled in the chat bar) ──────────────────────
DEEP_ENABLED = _flag("READ_WEB_DEEP_ENABLED", "1")
DEEP_TRACKS = int(os.environ.get("READ_WEB_DEEP_TRACKS", "10"))         # # of parallel research agents
DEEP_READ_PER_TRACK = int(os.environ.get("READ_WEB_DEEP_READ", "2"))    # pages each agent actually reads
DEEP_LLM_CONCURRENCY = int(os.environ.get("READ_WEB_DEEP_LLM_CONCURRENCY", "4"))  # max concurrent model calls (free-tier safe)
DEEP_TRACK_TIMEOUT = float(os.environ.get("READ_WEB_DEEP_TRACK_TIMEOUT", "120"))  # per-agent wall clock
# ── Iterative LEAD wave loop (the fix that makes deep > normal): plan → wave of agentic subagents →
# LEAD reviews the findings ledger → if gaps remain, a GAP-TARGETED next wave → … → synthesize ─────
DEEP_MAX_WAVES = int(os.environ.get("READ_WEB_DEEP_MAX_WAVES", "3"))      # max LEAD review/refine waves
DEEP_SUBAGENT_ROUNDS = int(os.environ.get("READ_WEB_DEEP_SUBAGENT_ROUNDS", "2"))  # agentic search rounds PER subagent
DEEP_STOP_CONF = float(os.environ.get("READ_WEB_DEEP_STOP_CONF", "0.7"))  # LEAD confidence ≥ this → stop & synthesize
DEEP_BUDGET_SEC = float(os.environ.get("READ_WEB_DEEP_BUDGET_SEC", "240"))  # hard wall-clock budget for the whole deep run
DEEP_MIN_NEW = int(os.environ.get("READ_WEB_DEEP_MIN_NEW", "3"))          # no-progress guard: a wave must add ≥ this many new pages, else stop

# ── Outbound-fetch budget (F113) — bound how many server-side requests ONE user turn can drive so
# the web + deep lanes can't be abused as an origin-hiding proxy / reflected-request amplifier (a
# user asking to "read these 500 URLs" or hammering one victim domain). Enforced at the read_page
# choke point (search.read_page) + the gather/deep layers via security.ratelimit. A per-turn cap on
# DISTINCT targets read, a per-domain cap (the strongest lever against single-victim amplification),
# and a global server-wide outbound-read rate ceiling shared across BOTH lanes (protects the egress
# IP from blocklisting). Any cap set to 0 disables that individual limit. Defaults leave a legit deep
# run (≤ DEEP_TRACKS·waves·rounds·reads ≈ 120 pages across many domains) fully intact. ─────────────
OUTBOUND_BUDGET_ENABLED = _flag("READ_WEB_OUTBOUND_BUDGET", "1")
OUTBOUND_MAX_READS_PER_TURN = int(os.environ.get("READ_WEB_OUTBOUND_MAX_READS", "150"))     # max DISTINCT URLs a single web/deep turn may fetch (0 = unlimited)
OUTBOUND_MAX_PER_DOMAIN = int(os.environ.get("READ_WEB_OUTBOUND_MAX_PER_DOMAIN", "12"))     # max fetches to any one host per turn — stops pointing the whole turn at one third-party site (0 = unlimited)
OUTBOUND_GLOBAL_RPS = float(os.environ.get("READ_WEB_OUTBOUND_GLOBAL_RPS", "20"))           # server-wide outbound-read rate ceiling (reqs/sec) across the web + deep lanes (0 = unlimited)

# ── Page-read resource caps (F051) — bound the memory + total concurrency a page fetch can consume so a
# multi-GB / slow-loris body can't OOM the shared chat server and the deep-research fan-out can't stack
# unbounded simultaneous outbound reads. search.py reads these via getattr with the SAME safe defaults,
# so they are documented env overrides here (surfacing them, not changing behavior). ─────────────────
READ_MAX_BYTES = int(os.environ.get("READ_WEB_READ_MAX_BYTES", str(4 * 1024 * 1024)))       # hard per-fetch body-size cap in bytes (default 4 MB; truncation to READ_MAX_CHARS happens afterward)
GLOBAL_READ_CONCURRENCY = int(os.environ.get("READ_WEB_GLOBAL_READ_CONCURRENCY", "40"))     # max TOTAL concurrent outbound page reads across ALL turns/tracks (server-wide semaphore)

# Favicon/logo for the timeline — Google's free favicon service (what Claude effectively uses).
# {domain} is substituted with the result's hostname. Configurable so you can self-host later.
FAVICON_TMPL = os.environ.get(
    "READ_WEB_FAVICON_TMPL", "https://www.google.com/s2/favicons?domain={domain}&sz=64")

# ── Agent loop ───────────────────────────────────────────────────────────────────────────
MAX_TURNS = int(os.environ.get("READ_WEB_MAX_TURNS", "8"))         # tool-call turns before a forced answer
MAX_TOKENS_OUT = int(os.environ.get("READ_WEB_MAX_TOKENS_OUT", "14000"))  # per model turn (headroom so the ANSWER survives)
TEMPERATURE = float(os.environ.get("READ_WEB_TEMPERATURE", "0.3"))  # low → stable query framing + grounded prose
# Reasoning models (gpt-oss) burn the token budget on hidden reasoning; for web answers we want the
# tokens spent on the ANSWER. "low" keeps it fast + RELIABLY produces visible content (fixes the
# intermittent empty-synthesis → apology-fallback). Override applied to any model exposing reasoning_effort.
REASONING_EFFORT = os.environ.get("READ_WEB_REASONING_EFFORT", "low")
BURST_SLEEP = float(os.environ.get("READ_WEB_BURST_SLEEP", "0.4"))  # gap between tool calls in a turn (eases SearXNG bursts); model-API 429s are handled by exp-backoff in providers._open_with_backoff

# ── HTTP timeouts + 429 backoff (Gemini free tier ≈ 10-15 RPM / 1,500 RPD) ──────────────
HTTP_TIMEOUT = float(os.environ.get("READ_WEB_HTTP_TIMEOUT", "12"))      # SearXNG / read_page GET
MODEL_TIMEOUT = float(os.environ.get("READ_WEB_MODEL_TIMEOUT", "120"))    # one model turn (stream) — 120s safety net for slow free-tier models (a heavy reasoner can lag >90s between chunks)
MAX_RETRIES = int(os.environ.get("READ_WEB_MAX_RETRIES", "4"))           # 429 / 5xx retries
BACKOFF_BASE = float(os.environ.get("READ_WEB_BACKOFF_BASE", "1.6"))     # exp base: base**attempt seconds
BACKOFF_CAP = float(os.environ.get("READ_WEB_BACKOFF_CAP", "30"))        # max single backoff sleep
BACKOFF_JITTER = float(os.environ.get("READ_WEB_BACKOFF_JITTER", "0.5")) # +up to this many seconds of jitter

# ── Provider endpoints / keys (read from the SAME env the server uses — no circular import) ─
NVIDIA_CHAT_URL = os.environ.get("NVIDIA_CHAT_URL", "https://integrate.api.nvidia.com/v1/chat/completions")
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")
# OpenRouter (OpenAI-compatible) — so a web answer can synthesize on an OpenRouter-selected chat model
# (nemotron/gemma/laguna). Without this, an openrouter spec fell through to NVIDIA → 404 → the web turn
# lost its sources and answered from stale training (the GPT-5.6 'doesn't exist' bug for those models).
OPENROUTER_CHAT_URL = os.environ.get("OPENROUTER_API_URL", "https://openrouter.ai/api/v1/chat/completions")
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
# Agent-loop reasoning budget for a heavy OpenRouter reasoner (nemotron). DISABLING reasoning made it fast
# but DUMB (couldn't plan which files to search → grabbed frontend 'Investigation*' instead of the backend
# pipeline). Default reasoning is ~90s/round (unusable). A CAP gives it enough to PLAN tool calls without the
# burn. 0 = fully disable (fastest, dumbest). ~1500 tok ≈ 25s/round with real planning.
OPENROUTER_AGENT_REASONING_MAX = int(os.environ.get("READ_WEB_OPENROUTER_AGENT_REASONING", "2500"))
# The PRIMARY chat gateway (DeepInfra by default — see brain/provider.py, switch with LLM_PROVIDER).
# Same rationale as the OpenRouter block above: a primary spec MUST have its own streamer, else it
# falls through to NVIDIA → 404. URL/key/model/ceiling all come from the ONE registry.
from brain import provider as _provider          # noqa: E402  (stdlib-only module, no torch, no cycle)

PRIMARY_PROVIDER = _provider.PRIMARY
PRIMARY_CHAT_URL = _provider.CHAT_URL
PRIMARY_MODEL = _provider.MODEL
PRIMARY_MAX_OUTPUT = _provider.MAX_OUTPUT
# Back-compat names — several modules still import FIREWORKS_*; they now mean "the ACTIVE primary".
FIREWORKS_CHAT_URL = _provider.CHAT_URL
# ⚠️ Read the key LAZILY via _provider.api_key(); this module-level snapshot is kept only for the
# legacy import and is refreshed by webtool.providers at call time (it would otherwise capture a
# pre-dotenv empty string in any process that loads .env after import).
FIREWORKS_API_KEY = _provider.api_key()
# Agent-loop reasoning level for PRIMARY tool rounds. Pinned MAX by product decision (thinking is
# max everywhere). ⚠️ MEASURED on DeepInfra 2026-08-02 (n=5/level, one fixed prompt): the rungs are
# NOISE — low 1469 · medium 1256 · high 773 · max 1218 reasoning chars, overlapping and not
# monotonic. So this buys thinking-ON, not measurably more thinking; 'none' is the only setting
# that changes anything for certain (and collapses tool planning — see the OpenRouter note above).
FIREWORKS_AGENT_EFFORT = os.environ.get("READ_WEB_FIREWORKS_AGENT_EFFORT", "max")
PRIMARY_AGENT_EFFORT = FIREWORKS_AGENT_EFFORT
# PROMPT-CACHE AFFINITY — the single biggest latency win on the chat lane, and it is opt-IN.
# Fireworks serverless caches per account, but only if consecutive requests reach the SAME replica; with
# no affinity hint it round-robins and every turn re-prefills our ~14k-token prefix (the 27k-char system
# prompt + 37 tool schemas). MEASURED: cached_tokens was 0/13,974 on EVERY turn; sending this key gives
# 13,973/13,974 (99.99%) and cut first-token median 3.51s -> 1.18s (interleaved A/B, n=10, won 8/10 pairs).
# A CONSTANT is deliberate: the cached prefix is our shared system prompt, so one key = maximum reuse, and
# it sends NO real user identifier to the provider. Fireworks isolates caches per ACCOUNT, so a shared key
# cannot leak across tenants. '' disables. (Probed alternatives: `prompt_cache_key` and the
# `x-session-affinity` header both cached only 8,467 and intermittently dropped to 0.)
FIREWORKS_CACHE_KEY = os.environ.get("FIREWORKS_CACHE_KEY", "atmos-chat")
GEMINI_BASE = os.environ.get("GEMINI_BASE", "https://generativelanguage.googleapis.com/v1beta")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")

# ── Worker model (mistral-small) — does the SEARCH / GATHER / EXTRACT; the user-SELECTED model only
# writes the FINAL answer from the gathered evidence (less hallucination: the answer is constrained by
# what was actually fetched). Deep research fans the worker across MULTIPLE Mistral keys in parallel. ─
USE_WORKER = _flag("READ_WEB_USE_WORKER", "1")
WORKER_MODEL = os.environ.get("READ_WEB_WORKER_MODEL", "mistral-small-2506")
# Agentic DECISIONS (plan HOW MANY queries · SELECT which pages to read · is it enough?) use a
# stronger reasoning model than the small worker — mistral-small plans only one query and selects
# "all + enough", which is exactly the shallow behaviour. These are just 1-2 quick calls per round;
# the BULK search/read/extract still run on the worker (keeps cost/throughput on mistral as intended).
# NVIDIA gpt-oss (integrate.api.nvidia.com) is currently dead → the web-search DECISIONS (plan/select/
# enough?) hung and web search failed. Point at the working OpenRouter Nemotron (a ':free'/'openrouter/'
# slug tells decision_spec() to use the openrouter provider). Knob READ_WEB_DECISION_MODEL.
DECISION_MODEL = os.environ.get("READ_WEB_DECISION_MODEL", "nvidia/nemotron-3-super-120b-a12b:free")
DECISION_EFFORT = os.environ.get("READ_WEB_DECISION_EFFORT", "low")
WORKER_TEMPERATURE = float(os.environ.get("READ_WEB_WORKER_TEMP", "0.2"))  # low → grounded, no drift
MISTRAL_API_URL = os.environ.get("MISTRAL_API_URL", "https://api.mistral.ai/v1/chat/completions")
MISTRAL_KEYS = [k for k in (os.environ.get("MISTRAL_API_KEY_1", ""), os.environ.get("MISTRAL_API_KEY_2", ""),
                            os.environ.get("MISTRAL_API_KEY_3", ""), os.environ.get("MISTRAL_API_KEY_4", ""),
                            os.environ.get("MISTRAL_API_KEY", "")) if k]
MISTRAL_RPS = float(os.environ.get("READ_WEB_MISTRAL_RPS", "5"))      # rate cap PER KEY (Mistral free tier ≈ 5 rps)
DOSSIER_MAX_CHARS = int(os.environ.get("READ_WEB_DOSSIER_MAX", "160000"))  # gathered-data cap fed to synth (big — the selected models hold 128k-256k tokens; 40k threw away most of the reads)
FACTCHECK_DOSSIER_MAX_CHARS = int(os.environ.get("READ_WEB_FACTCHECK_DOSSIER_MAX", "80000"))  # smaller cap for the WORKER fact-checker (raw pages are big; keeps fact-check fast + within the worker window)


def use_worker():
    """True when the mistral gather-tier should run (enabled + at least one Mistral key present)."""
    return USE_WORKER and bool(MISTRAL_KEYS)

# User agent for read_page. A CLEAN, current Chrome UA — the old value carried a
# "Vernais/1.0" product token, which many CDNs/WAFs treat as a bot and 403. No custom
# token here; the full browser header set lives in search._browser_headers().
USER_AGENT = os.environ.get(
    "READ_WEB_USER_AGENT",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

# ── Page reader: r.jina.ai (free) renders JS + returns clean markdown + bypasses many bot-blocks —
# this is how to "actually read the page" like Claude/Gemini, not just the search snippet. When ON it
# is the PRIMARY reader; the in-house raw httpx path (SSRF-guarded, no third party) is the fallback.
# Auth-walled sites (LinkedIn → HTTP 999) stay unreadable by ANY scraper — we then report it honestly
# instead of guessing. Set READ_WEB_JINA_KEY for higher rate limits.
# F112 (SOC 2 egress minimization): every URL read through Jina is sent to the EXTERNAL host r.jina.ai
# (a third-party data egress). search.py already refuses to proxy a secret/PII-bearing url (_url_is_sensitive)
# through it, but Jina is now OPT-IN BY DEFAULT ('0') so no page content leaves the perimeter unless an
# operator explicitly turns it on with READ_WEB_USE_JINA=1. OFF → reads go only through the in-house httpx path.
USE_JINA = _flag("READ_WEB_USE_JINA", "0")
JINA_READER_URL = os.environ.get("READ_WEB_JINA_URL", "https://r.jina.ai/").rstrip("/") + "/"
JINA_API_KEY = os.environ.get("READ_WEB_JINA_KEY", os.environ.get("JINA_API_KEY", ""))
JINA_TIMEOUT = float(os.environ.get("READ_WEB_JINA_TIMEOUT", "25"))   # Jina renders JS → can be slow


def enabled():
    """True if the web-search tool path should run for chat turns."""
    return WEB_SEARCH
