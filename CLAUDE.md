# Atmos V2 — Company-Brain KG Design (build spec)

PM-facing AI investigator over 18 SaaS integrations. Write path builds a knowledge
graph; read path lets the AI answer "why is X happening?" by traversing it instead
of reading all the data. This file is the **design spec for the KG phase (§2–§6)**.
It is the source of truth — keep it updated as decisions change.

---

## 0b. KG Graph Explorer + pipeline walkthrough (frontend, built 2026-05-31)

Premium interactive KG viewer in the frontend **Graph** section (`components/GraphPage.js` + `lib/graphApi.js`; backend `/api/graph`, `/api/graph/meta`, `/api/graph/node/{id}` in `server.py` via `arcade_kg` → `atmos_kg`). react-force-graph-2d, premium **dark + light** theme, color by entity_type/integration, size by degree, **click** neighbor-highlight, filter rail (search · node-type · 18 integrations · 13 entity-types · edge-types · dynamic max-nodes slider → full graph), legend, node-detail panel (click → inbound/outbound neighbors + facts + **full normalized signal text** + full source payload + raw toggle; entity → resolved-from mentions; topic → keywords+members+subtopics). **ArcadeDB gotcha:** edge endpoint access in SELECT/WHERE must use `outV()`/`inV()` functions — `out.x`/`in.x` silently return null.

**Fixes (2026-05-31, second pass):**
- **Integration filter now NEIGHBOR-EXPANDS** (`/api/graph`): selecting an integration seeds on that integration's signals then pulls their 1-hop neighbors (entities + topics), so you see that tool's whole slice incl. topics. The old flat filter dropped topic/umbrella nodes (no `integration` field) → blank graph. Seed cap 1500, neighbor cap 5000.
- **Label hygiene:** `_node_label()` (backend) + `cleanLabel`/`shortLabel` (frontend) strip leaked markdown (`**…**` from LLM topic names — the "letters not complete" bug) and word-boundary-truncate so letters aren't chopped mid-word.
- **Data-flow walkthrough** (`IntegrationsPage.js`, backend `/api/brain/trace`): after each brain run (and on demand via "🎲 Another example") it picks a RANDOM rich signal (route-weighted H>T>S so all lanes show over time) and walks its REAL journey raw→dedup→embed→route→**extract (per-lane)**→verify→resolve→KG-write→topic, each stage's real input→output→note + "feeds next stage ↓". The extract stage is shown PER LANE on the record's actual data: **route S** → "Lane S — structured fields → triples" (field→predicate map); **route T** → "Lane T — GLiNER2 NER → schema-guided relations" (①entities ②relations); **route H** → an explicit "Splitter" card + "5a · H-header → Lane S" + "5b · H-body → Lane T" so you SEE the header/body split. Reconstructed read-only from DB tables (never re-runs). The live per-stage run-log line (`summarize()`) shows each of the 15 stages' REAL emitted stats, not a generic word.

## 0c. Run AI Brain = WHOLE pipeline (2026-05-31)

The frontend **Run AI Brain** button (`IntegrationsPage` → `POST /api/brain/run` → detached `python3 -m brain.run_all`) now runs the **complete write path through topics**, 15 stages: reset → §0 drift → 1.1–1.4 dedup → §2 embed → routing → **§2.S → §2.T → §2.V → §2.ER → embed_nodes → §3 KG-write → §4 topics**. Each §2–§4 stage clears its own output first (idempotent re-run). **Safety hardening:** the subprocess is spawned with `env={**os.environ, "BRAIN_DB": "atmos_kg"}` so it ALWAYS targets `atmos_kg` (never live `atmos`); an optimistic `running` marker is UPSERT'd to `brain_status` (in atmos_kg) before spawn to block double-clicks; the status poll reads `brain_status` from atmos_kg. Live progress + KG counts (triples/entities/nodes/edges/topics) polled via `/api/brain/status`.

## 0d. READ PATH — the Investigator (BUILT + hardened 2026-06-02)

The reasoning half is **built, tested, and wired into the AI chat section**. Ask a "why"
question in chat → it reasons over `atmos_kg` (PURE READ — never writes a byte) and streams a
live plan-card timeline + a cited root-cause case file. Package **`brain/read/`** (16 modules);
endpoint **`POST /api/investigate`** (SSE; spawns `python3 -m brain.read.investigate_all` in
system python3 with `BRAIN_DB=atmos_kg`); frontend **`components/Investigation.js`** +
`lib/investigateStream.js` (the chat box in `app/page.js` routes through it).

**RJR algorithm (R0→R11):** R0 router (lookup/investigation/chat) · R1 decompose → 3-5
sub-questions · R2/R3 scope (cosine→top topics) + anchors + R3.5 prelim hypotheses · R4
Personalized PageRank recall (networkx, edge-trust weighted, hub-penalty) · **R5 Node-Jury** =
deterministic EmbeddingGemma-cosine SCORE (the reproducible gate) + Ministral-3B ×3 votes
@temp0 categorical STANCE + verbatim evidence_span (grounding lock: no span → neutral) + code
reduce (`ml≥floor AND ≥2/3 consensus AND span`) · R6 consensus frontier (in-scope only) · R7
PCST bound · R8 hypothesize (Mistral-Medium, reasons from the query-time TIMELINE) · R9
PM⚔Engineer debate · R10 cited synthesis · R11 DeBERTa-NLI gate.

**Models:** ministral-3b-2512 (jury swarm; 3 keys ≈ 37 RPS) · mistral-small-2506
(router/decompose/prelim) · mistral-medium-2505 (R8/R9/R10). **temp=0 + fixed random_seed on
EVERY call** (verified byte-identical across votes & keys). All knobs at the end of
`brain/config.py` (`READ_*`/`JURY_*`) — nothing hardcoded.

**Decisions (measured, not guessed):** cached bge-reranker collapsed to ~0 separation via the
sentence-transformers head → **EmbeddingGemma cosine** is the deterministic scorer (relevant
0.55-0.68 vs unrelated 0.28); jury floor **0.45** (the spec's "unrelated" line); event
timestamps derived at query time from `structured_fields` (95.6% across all 18 integrations —
the KG stores no event clock, matching P2 "derive, never store").

**Anti-hallucination hardening (6-agent review):** every path to a confident-wrong answer is
closed — (1) **no-data exit** (0 grounded survivors → honest "I have no evidence"); (2)
**frontier fidelity** (expansion can't leave the entered topics — killed a datadog→support
drift); (3) **integration-name awareness** (a named tool anchors the investigation there — a
github query no longer lands on Gitlab); (4) **NLI-checks the root-cause sentence** and caps a
causal hypothesis at "medium" (never verbatim-entailed → never "high") → **confidence is stable
run-to-run** (the old high↔medium flip is gone); (5) **off-domain/nonsense → chat refusal** (no
fabrication). Jury **pre-filtered** by the free ml-score (200→~144, provably loss-free).
Correctness agent: PASS on all 9 anti-hallucination locks; determinism confirmed (route /
confidence / primary hypothesis / survivor set stable; only prose wording carries minor Mistral
variance). **Causality is DERIVED at query time, never stored.** A full investigation ≈ 45-60s.

## 0h. EVIDENCE ANALYST — agentic event intelligence (BUILT 2026-06-10, Phases 1-4 + golden suite)

Receipt-carrying tool belt `brain/read/evidence_tools.py` (FieldIndex auto-discovers all 75
(integration,stream) schemas — nothing hardcoded; `structured_fields` is a JSON STRING so
server-side equality = exact `'"key": "value"'` LIKE pairs; ranges = capped row-side residual,
cap DECLARED in the receipt). Tools: count/breakdown/sample/timeline_density/topics/
topic_members/entity_neighbors — every number returns its filter recipe. Wired into the R8.5
agent + the lookup agent (`count_events`/`breakdown_events`/`sample_events`/`field_index`) with
the NUMBER PROTOCOL (sample to learn keys first, then count; cite only tool numbers).
`brain/read/measure.py` = measure-then-write: post-R8 M-lines from trigger-derived windows
(fallback: survivor timestamp cluster → recall window → corpus-wide, source labeled); fed to
synth as MEASURED COUNTS. Phase 3 frame: every investigation persists `evidence_frame`
(integrations/window/recipes); server appends `[EVIDENCE FRAME]{json}` to follow-up context;
lookup composes frame∩query (fixes the 200/120/"33 as 20" follow-up incoherence).
**Scale-verified at 917,623 rows** (atmos_scale sandbox): counts EXACT (62×256), pair count
0.8-2.7s. **HARD RULE: NO ArcadeDB indexes on signal_clean — composite (integration,stream)
index returned WRONG counts (3,127 vs 15,872 ground truth) for IN+LIKE shapes.** Legacy R5.5
scan auto-skips above READ_EVENTS_LEGACY_MAX_ROWS (50k). Regression: `python3 -m
brain.read.golden_evidence` (11 checks, ALL PASS). Knobs: READ_EVIDENCE_*, READ_MEASURE_*,
READ_EVENTS_LEGACY*. Plan: EVIDENCE_ANALYST_PLAN.md.

## 0m. FOLLOW-UP ROUTING + INVESTIGATION-NUMBER MEMORY (2026-06-10)

A follow-up that REFERENCES the prior investigation ("total successful events FROM ABOVE
INVESTIGATION", "of those how many from stripe", "dont run lookup") was being force-routed to a
fresh cross-tool LOOKUP by the count/outcome guard → it recomputed a DIFFERENT, garbage number
(49 issue-statuses across 18 tools) instead of the investigation's own 172. Fix: the router guard
(investigate_all, after router.route) now detects prior-investigation references (`_refs_prior`
regex: above|the investigation|of those|you found|from the report|dont run lookup) and routes
them to CHAT — which answers from the investigation's OWN numbers. A standalone scoped count
("how many successful events from mixpanel") still goes to fast LOOKUP; causal "why" stays
investigation. MEMORY: server.py now injects a **[MEASURED NUMBERS]** block into the follow-up
context (from the persisted investigation's `events`: total/failed/succeeded/neutral,
by_integration_outcome, success_by_name, version_breakdown, top_errors) alongside [EVIDENCE
FRAME]; chat_sys gained a NUMBERS rule (read counts straight from that block, never recompute a
different total) + a "YOU DECIDE THE APPROACH" clause (LLM picks numbers-block vs written-section
vs frame). Verified E2E: "total successful events from above investigation"→chat→172; "out of
those from stripe"→53; "successful event types"→Purchase 33/charges 53/Add-to-Cart 30.

## 0n. ALL-18 AGENTIC LOOKUP — record/multi-integration/complex queries (2026-06-13)

The chat data-lookup now retrieves SPECIFIC data across ALL 18 integrations (not just the 7 event
tools the `dataquery`/`datalookup` event engine covers). `chat_lookup` data-drivenly samples which
integrations carry events (`events._event_signal_ids`+`_record`) → the other ~11 are record-only
(jira/zendesk/slack/notion/…). A query naming a RECORD tool, using a record-type word
(tickets/issues/messages/files/pages/PRs/…) with no event tool, or naming ≥2 tools routes to the
agentic **`lookup_agent.run`** (search_records / multi_integration_search / count over the FULL
corpus, multi-step); the event engine still owns single-event-tool behavioral/outcome queries. The
agent's complete, already-reasoned answer is streamed VERBATIM (chat_lookup emits `verbatim:true`;
server `_chat_fresh_lookup_stream` yields a `("verbatim",True)` marker that forces verbatim, so the
chat model never recompresses it / adds `【】` citation noise). Its tool-call stages surface as the
live lookup timeline via a `_Cap` emitter→`_progress`. Verified: "latest top 5 jira tickets"→the 5
newest issues; "how many zendesk tickets"→100.

**Consistency + correctness (the hard part).** The free-form planner (gpt-oss) is non-deterministic
about which tool/integration-set it picks — one run dropped jira and corpus-scanned (total **551**
instead of **112**). Fix: a DETERMINISTIC multi-integration fast path (`_multi_integration_answer`,
fires for ≥2 named tools, BEFORE the outcome path so a THEME word like "error"/"promo" — which trips
the failure detector — still gets the multi-tool breakdown; defers to outcome only on an EXPLICIT
success/failure/abandon word via `_EXPLICIT_OUTCOME_RX`). It runs ONE `search_records` per named tool
(theme keyword + time + field filters), so the per-tool counts + grand total are LLM-free and
identical every run; only the prose wording (the `_summarize` LLM) varies. Theme keywords are
extracted deterministically (`_theme_keywords`: drop integration/record-type/aggregation/month
words; AND-matched so capped at 2 with a top-1 retry then drop-theme ladder — fixes "grand total"
leaking "grand" as a 2nd keyword). Time windows are deterministic too — `_rel_window` now parses
"from <month>" + month RANGES ("april to may"). Single-integration stream scoping is deterministic
via `_detect_stream` (a named record-type that IS a real stream → "how many sentry issues"=60 every
run, not sometimes 200). `_summarize` was hardened to cite the DB's authoritative total/per-tool
counts and NEVER count the displayed SAMPLE rows (was reporting 15 for a 112 set).

**Follow-up referents on a multi-tool scope.** `_multi_integration_answer` persists the FULL matching
set (page cap lifted in `_multi_fetch`, bounded by named tools) as `res["scope_records"]` in the
uniform `events._record` shape; chat_lookup `_persist_scope`s it → `lookup_events_<tid>.json`, so
"out of those how many from amplitude"→62, "which integration had the most"→amplitude (62 of 112),
"how many from zendesk"→35 are EXACT (not a 5-row sample, not a fresh corpus scan).

**Router fix:** for a FRESH standalone question (`scope=='fresh'`) the server now passes the user's
ORIGINAL words to the lookup, NOT the router's restatement — the LLM rewrite was silently dropping a
filter ("…on checkout in april-may + amplitude + zendesk" → bare totals → 428 instead of 112). The
rewrite is used only to fold context into a prior-result follow-up.

**Per-each listing (2026-06-13):** "latest top 2 FROM EACH of the 18 integrations / from all tools /
per integration" wants N records PER tool (a grouped listing), not a global top-N sample (which only
showed the 2 latest overall — figma+confluence). `_PER_EACH_RX` (gated on wants_list/limit, not
count) → `_per_each_listing` lists the sort'd top-N from EVERY integration deterministically (one
search_records per tool, every tool shown, grand total), persists the full set for referents. Honors
a named subset ("5 from each of jira and zendesk"). Verified: all 18 listed with their top-2, 36
records; doesn't trip the 112/stripe/single-stream paths.

## 0o. THE ROUTER — rebuilt, context-first, 4 explicit lanes (2026-06-13)

After a DTF-printing investigation, the follow-up "what is happening in short" fired a **web search**
("current events June 13 2026") — it lost all conversation context. ROOT CAUSE: the router only
emitted `chat|lookup|investigation`; "chat" was OVERLOADED (answer-from-context AND external/web),
and the actual web decision was DELEGATED to the chat model — `chat_complete` offered the
`webtool.stream_web_chat` tool on EVERY chat turn (`if web_enabled() and grounded is None and not
route_investigation`) and let the model self-decide → it free-associated "what is happening" → news →
web. Sloppy mid-chat tool use with no context discipline.

**Rebuild (`server.py` `_route_chat_turn` + the web branch):** ONE context-aware LLM decision per
turn (like Claude/GPT deciding which tool a message needs) into EXACTLY ONE of FOUR lanes — **chat**
(answer from the conversation or model knowledge, NO tool — the DEFAULT for anything that builds on
the chat: summaries, "explain", "in short", reactions, general questions), **lookup** (a NEW
number/slice from THEIR connected data), **investigation** (deep root-cause over the KG), **web**
(CURRENT/live EXTERNAL facts only — news/prices/weather/scores/"is X down now"). The prompt is
rewritten clean + structured with a decisive **CONTEXT-FIRST** rule (summarize/explain/continue/react
follow-ups are ALWAYS chat, never web, even if they contain "what is happening"/"latest"/"now") and
sharp examples incl. the exact failure case. **Web now runs ONLY when the ROUTER routes to `web`**
(`route_web` gate replaces the every-chat-turn delegation) — a chat turn answers from context via the
plain streamer and never touches the web tool. **Safety net** `_REFERS_CONVO_RX` deterministically
pulls web→chat when the turn references the conversation (summary/tl;dr/explain/the
investigation/report) and prior assistant content exists — so the catastrophic misfire is locked even
if the LLM slips. Fallback (model down) never routes web (safer to answer from context). Knob
`CHAT_ROUTER_MAX_TOKENS`. **Verified:** 14/14 route matrix (DTF "what is happening in short"→chat,
"summarize that"/"tldr"→chat, weather/news/world→web, "latest 5 jira tickets"→lookup, "why are
checkouts dropping"→investigation, "what is DTF printing?"→chat, "is that a lot?"→chat); the
summarize case is byte-stable 5/5 (safety-net locked); E2E confirmed — the DTF follow-up answers from
the investigation context with NO web search, while a true external question still web-searches
(ESPN/BBC).

## 0p. REFERENT SCOPE + FUNNEL-THEME over a cached scope (2026-06-13)

After "all events from mixpanel" (180), the follow-ups "successful events on checkouts FROM THOSE" and
"OUT OF 193 … successful events on checkouts" returned a fresh CORPUS scan (534, then 480 across 4
tools) — ignoring the mixpanel scope AND the referent. TWO root causes: (1) **scope** — the router's
`scope` flag (gpt-oss) marked clear referents ("from those", "out of 193", "which of those") as
`fresh`, and `_PRIOR_RESULT_RX` didn't even cover those phrases, so `use_cache` never fired → fresh
re-scan. (2) **theme** — even scoped, `datalookup.answer_over` had no checkout-funnel concept, so
"successful ON CHECKOUTS" over mixpanel couldn't narrow to Purchase+Add to Cart. FIXES (server.py +
memory/datalookup.py): (1a) `_PRIOR_RESULT_RX` expanded — "from/of/out of/among/in those|these|them",
"out of <N>", "which/how many of those", "those <N>", "from the report/results/list/lookup". (1b) a
DETERMINISTIC backstop in `chat_complete`: `is_dl AND _PRIOR_RESULT_RX AND not force_fresh AND
_thread_has_data_cache → force scope='prior_result'` (the LLM scope flag is unreliable; this forces
the cached-scope filter for clear referents, and a miss still falls back to fresh). (2) `_FUNNEL_THEMES`
+ `_theme_event_names` in datalookup — a theme word ('checkouts'/'carts'/'sign-ups'/'refund'/'shipping')
with no exact event-name match maps to that funnel's event NAMES in scope (checkout → Checkout
Failed/Purchase/Add to Cart/charges); `answer_over` applies it, names the FUNNEL in the phrase (not the
raw member list — avoids "successful Checkout Failed events") and always shows the per-type split.
**Verified E2E:** all events from mixpanel→180; "successful events on checkouts from those"→**63**
(Purchase 33 + Add to Cart 30, mixpanel-scoped — NOT the corpus 193); "out of 193…"→63 (consistent);
"which of those are failed"→62. Multi-integration referent flow (§0n) unregressed (112→amplitude
62→zendesk 35), now more reliable ("which of those" forced to cache). Typo-robust ("scucesful").

## 0q. PURE-LLM ROUTER — no hardcoded words, max reasoning (2026-06-13, SUPERSEDES §0o/§0p regexes)

User: "why is the router hard coded words — i need ALL llm thinking, set thinking to max, like Claude/
GPT … or make it purely dynamic." The §0o web-safety-net (`_REFERS_CONVO_RX`) and §0p scope-backstop
(`_PRIOR_RESULT_RX`) were REGEX overrides on the LLM — brittle (can't enumerate every phrasing/typo)
and exactly what the user objected to. Reason they existed: the router ran on `_nvidia_complete`'s
HARDCODED `reasoning_effort="low"` + a 260-token budget → it couldn't actually think, so it
mis-scoped referents. **Rebuild (server.py):** the router is now a SINGLE PURE-LLM decision with
MAXIMUM reasoning. `_nvidia_complete` gained a `reasoning_effort` param; the router calls it with
`reasoning_effort=high` (knob `CHAT_ROUTER_EFFORT`) + `max_tokens=4000` (knob `CHAT_ROUTER_MAX_TOKENS`,
was 260 — too small for hidden reasoning). The prompt was rewritten to TEACH the model to REASON (by
meaning/context, through any pronoun/number/typo) about BOTH intent (chat|lookup|investigation|web)
AND scope (prior_result vs fresh), emits a `thought` field (logged `[router] intent/scope: …`), with
worked-reasoning examples (teaching, not keyword rules). **ALL regex routing overrides + the trivial-
greeting skip + the regex fallback were DELETED** — the LLM owns the decision; the only non-LLM step
is a safe `chat` default if the model is unreachable. `use_cache` is now purely `scope=='prior_result'`
(no `_FORCE_FRESH_RX`); dead regexes `_PRIOR_RESULT_RX`/`_FORCE_FRESH_RX`/`_TRIVIAL_CHAT_RX`/
`_INV_HINT_RX` removed. **Measured (3× each):** DTF "what is happening in short"→chat 3/3 (no web),
"successful on checkouts from those"→lookup/prior_result 3/3, "which of those failed"→prior_result
3/3, "out of those 63 / of the 90 successful / which of those are purchase"→prior_result 3/3,
weather→web 3/3, latest jira→lookup/fresh 3/3, why-checkouts→investigation 3/3; E2E mixpanel
180→63→62. **TRADE-OFF (told user):** pure-LLM = no word lists BUT hosted gpt-oss is NOT byte-
reproducible even at temp=0 (§0l), so a rare case can flip (saw "break those down by type" 2/3
prior_result); and high reasoning adds latency (~3-5s/turn, occasional ~10s on an ambiguous turn) —
dial `CHAT_ROUTER_EFFORT=medium/low` to trade accuracy for speed. The user explicitly chose pure-LLM
+ max thinking over the deterministic regex nets.

## 0r. ROUTER — research-hardened to Claude/GPT level (2026-06-13, 20-agent web research)

The user asked to research how Claude/GPT route + how routers should work, then implement best-in-class.
A 20-agent deep-web-research Workflow (10 on Claude/GPT system prompts + tool-routing, 10 on LLM
router design) + synthesis returned: our PROMPT design was already good; what was missing was the
ENGINEERING SCAFFOLD production routers pair with it. Implemented (all in server.py `_route_chat_turn`,
still PURE-LLM — no hardcoded routing words):
- **Decision CACHE** (replays §0k/§0l): key=sha1(normalized last_user + transcript signature) →
  `~/.cache/atmos_kg/route_*.json`; same turn+context routes identically run-to-run (hosted gpt-oss
  isn't reproducible even @temp0) AND skips the call on a repeat. Knob `READ_ROUTE_CACHE`.
- **K-sample majority VOTE** (§0k union pattern) — ONLY when the model's `confidence`!=high (clear
  turns stay one fast call): `_route_vote` fires K-1 CONCURRENT samples (distinct seeds), majority-
  votes the (intent,scope) enum, keeps the winning thought/query. Knobs `READ_ROUTE_VOTE`/`_VOTE_K`.
- **Seed + robust parse**: `_nvidia_complete` gained `seed`; `_route_parse` validates intent∈enum
  (off-vocab→None), one retry at a new seed, then safe-default chat (never ships a malformed/wrong
  lane).
- **Confidence field** (last in the JSON, per the reasoning-before-decision finding) drives the vote
  trigger.
- **Prompt hardening** (research-backed, pure teaching not keywords): STEP-1 DECONTEXTUALIZE-then-route
  (inline every referent first); per-lane NEGATIVE boundaries ('lookup is NOT a causal why→
  investigation, NOT external→web, NOT a number already shown→chat'); a CONTRAST-PAIR block of near-
  misses (how-many-jira-bugs=lookup vs why-did-they-spike=investigation; our-revenue=lookup vs stock-
  price=web); a PRECEDENCE order for overlapping signals; an ANTI-DOWNGRADE clause ('keep it quick' is
  style not a lane control); a BEST-GUESS clause (don't over-clarify; a 'those' with no matching prior
  result → chat, never a fresh scan); and the **DECISIVE referent rule** — *if understanding the
  message required inlining a referent ('those'/'of the N'/'it') it is prior_result BY DEFINITION*.
  This fixed the one stubborn flip: "which of those are failed" was scoping fresh→295 corpus instead
  of prior_result→62; now 6/6 prior_result, E2E mixpanel 180→63→62→63.
- **Measured:** intent ~100% across the matrix (every case got the right lane 3-4/4); prior scope
  flips gone after the referent rule (which-of-those-failed 6/6; fresh standalone questions still 3/3
  fresh — no over-fire). Residual: a genuine 50/50 on a truly ambiguous turn ('break those down by
  type' scope) — the cache makes it deterministic WITHIN a conversation; a hosted non-deterministic
  model can't be byte-perfect on a real coin-flip without hardcoding (which the user rejected).
  reasoning_effort stays `high` (user's choice); synth flagged `medium` as the accuracy/latency sweet
  spot. GOTCHA: `touch server.py` reloads uvicorn mid-request → SSE disconnect (the §0d reload race);
  test in a fresh process or after the reload settles.

## 0s. THINKING-UI ORDER + COMPLETE-SCOPE FOLLOW-UPS (2026-06-13)

Two fixes (chat paths only — investigation analysed & left untouched):

**(1) Reasoning displayed AFTER the timeline, router thought SEPARATE.** A web/lookup turn merged the
router's `thought` and the final model's `reasoning` into ONE pre-timeline block (the model's thinking
was "squeezed in" before the search timeline). Root: server streamed the router thought as a
`reasoning` event, so it concatenated with the model's reasoning in `m.reasoning`, rendered ABOVE the
`LookupTimeline`. Fix: server emits the router thought as a DISTINCT `route_thought` SSE event
(server.py `_thought_sse`); frontend `chatComplete.js` adds `onRouteThought`, `ChatWorkspace.js`
accumulates it into `m.routeThought` (persisted + restored alongside reasoning/lookupSteps),
`ChatView.js` renders **ONE master ThinkingBlock per turn** (no second "Thinking…" box — the old
pending block double-rendered during the route_thought→steps gap; fixed by folding it into the single
block + guarding an all-null children array so the pending state shows just the live label). CLAUDE-
STYLE NESTING: the master block is labeled generically (`Thinking…`/`Thought for Xs`) and its body
reads **`routeThought` (router decision) → `<ToolDisclosure>` (a NESTED collapsible labeled by the
task — "Web search"/"Data lookup"/"Deep research" — that wraps the `LookupTimeline`) → `reasoning`
(model reasoning over the results, BELOW the tool box via `.cw-think-reason--after`)**. So the tree is
master-thinking ▸ {router · [tool ▸ timeline] · reasoning} then the answer. `ToolDisclosure` (new
component) + `.cw-tool*` CSS. Applies to ALL hasSteps paths. Investigation render
(kind==='investigation', RjrTimeline/RjrDetails) is separate — captures `routeThought` but doesn't
show it, unchanged. Verified live: 1 `.cw-think` block, master label "Thought for 35s", nested
`.cw-tool` label "Web search" containing the 23-step timeline, body order
routeThought→TOOLBOX→reasoning-after; no console errors. SSE: web =
start→route_thought→step×22→reasoning×62→content. GOTCHA: the preview dev server served a STALE bundle
after the edits — a RESTART (preview_stop→preview_start) forced the clean recompile; a plain reload
didn't.

**Timeline de-clutter + step icons (2026-06-13):** the old timeline stacked THREE vertical lines
(master `.cw-think-body` border-left + nested `.cw-tool-body` border-left + the per-step `.cw-step-rail::after`
connecting line) — a mess. Fixed to ONE indent line: removed `.cw-step-rail`/dot + its connecting line
and the `.cw-tool-body` border-left; each step now leads with a minimal grey line-ICON (`StepIcon` +
`STEP_ICONS` in ChatView.js, `.cw-step-ico` CSS) chosen by `s.kind` then title — search (web_query/
web_sources/plan/tool/integration), doc (web_read/reading), graph (connecting/loading/knowledge
graph), funnel (scope/filter/select), count (count/break/retrieve), list (deep_plan), sparkle
(deep_finding), check (web_factcheck), dot (default); the running step still shows the spinner. Verified
live: web turn = search icons under "Web search"; lookup turn = graph icons under "Data lookup";
0 old rails, tool-body border 0px; investigation untouched.

**(2) A named integration scopes COMPLETE, and a 0-outcome referent re-looks-up.** "total SUCCESSFUL
events from mixpanel" built a success-BIASED funnel scope (118 = success+neutral, NO failures), so a
follow-up "unsuccessful from that" filtered 118 → **0** (wrong); but "total events from mixpanel" used
the DIRECT path (complete 180) so its follow-up → 62 (right). Fix (brain/read/chat_lookup.py): `direct
= bool(named)` — ANY named integration scopes ALL its events (both outcomes) via the direct path, never
the outcome-biased funnel-topic path (which only the un-named cross-tool funnel queries need);
`answer_over` then filters by outcome/theme. Safety net (memory/datalookup.py + server.py): `answer_over`
returns `retry_fresh=True` when an OUTCOME filter yields 0 over a cached scope (the scope may be
outcome-biased), and the server's use_cache block treats `retry_fresh` like `miss` → re-runs a FRESH
complete lookup so the other outcome is actually found (handles the typo case where the integration
wasn't detected on the first query). Verified E2E: "successful events from mixpanel"→90 (now persists
the full 180) → "successful on checkout"→63 → "unsuccessful from that on checkout"→**62** (was 0).

**Verified:** 46/46 in-process matrix (`_verify_agent.py`, ground truth via the same `lookup_tools`)
— all 18 whole-tool counts, 6 stream counts, 15 stream record-retrievals, keyword+time, and 6
multi-integration shapes incl. the headline jira+amplitude+zendesk+total (**112** = 15+62+35, stable
3×), a 4-tool query (**158**), error-across-dev-tools (**262**), april window (**195**). Knob:
`READ_LOOKUP_AGENT_MAX_STEPS` (chat path bumps to ≥6). E2E through the server confirmed for the
user's exact queries + the 3-turn referent flow.

## 0l. PRE-JURY DETERMINISM — same query + same data → same survivors (2026-06-10, 11-agent audit)

11-agent audit of every pre-jury stage found the run-to-run survivor swing (14↔31↔38) has ONE
dominant cause: the **prelim-hypothesis lottery**. `scope.prelim_hypotheses` generates the jury's
stance targets with HOSTED gpt-oss-120b, which is non-deterministic even at temp=0+seed (NVIDIA
batches/rounds server-side; unlike OpenAI it doesn't honor `seed` byte-identically), and the jury
anchors relevance to those hypotheses (jury.py) — so a slightly different hypothesis set re-scores a
~90%-identical candidate pool into very different consensus. Everything else is already deterministic
(Mistral jury reproducible, candidate order sorted, recall caps sort-before-cap, reduce/dedup sorted).
**Fix (root):** `prelim_hypotheses` now CACHES its output on a stable `(query, KG-signature)` key
(`~/.cache/atmos_kg/hyp_*.json`; KG sig = nodes-edges-signals from kg.stats, passed as `cache_sig`
from investigate_all) — re-running the same query on the same KG reuses the IDENTICAL hypotheses →
identical jury input → SAME survivors; new data changes the KG sig → fresh hypotheses ('same until
new data'). Bonus: cache hit skips the ~14s generate. Knob `READ_HYP_CACHE` (default on). Secondary
(latent tie-break) fix: sorted the 3 unordered set/dict iterations feeding the recall pool
(recall_universe.py ×2, ppr.py:74). CANNOT fully fix a FIRST/cache-miss run (hosted gpt-oss is
inherently non-deterministic); the cache makes every run AFTER the first identical. Verified: cache
hit returns byte-identical hypotheses, different KG-sig regenerates.

## 0k. INTELLIGENT EVENT RETRIEVAL — graph-grounded, not cosine-scan-all (2026-06-10)

**CONSISTENCY FIX (2026-06-13):** the funnel-topic SELECTION (`events._select_event_topics`) was a
SINGLE hosted-gpt-oss call (temp=0, but gpt-oss isn't reproducible — see §0l), so two runs of the
SAME investigation scoped DIFFERENTLY: one picked the Mixpanel·Purchase topic, another dropped it →
mixpanel swung **153↔120**, success **63↔30** ("it forgot the purchased events"), total **646↔599**.
Fix (same pattern as the chat lookup + §0l): the selector now runs the pick **K times CONCURRENTLY
and UNIONs** (`READ_EVENT_TOPIC_SAMPLES=3` — relevant topics are picked by the majority so the union
is stable + complete; Purchase no longer dropped) and **CACHES the union on (query, topic-listing
sig)** → `~/.cache/atmos_kg/evtopic_*.json` so the SAME question on the SAME KG returns the IDENTICAL
event scope every run (`READ_EVENT_TOPIC_CACHE`, auto-invalidates when the KG/listing changes).
`_event_topics` now sorts by tid (stable listing → stable cache key). ONE source of truth — the
investigation AND `chat_lookup` both call this selector (chat_lookup's external K-loop removed → no
K×K). Verified: 3 fresh runs of "why are checkouts dropping" → mixpanel **153 / success 63 / Purchase
included** every time (was 153↔120). Residual scope variance from survivor-connected events is bounded
by the §0l prelim-hypothesis cache. Knobs READ_EVENT_TOPIC_SAMPLES / READ_EVENT_TOPIC_CACHE.

The investigation's "Measured impact" no longer cosine-ranks ALL telemetry. UPDATE 2026-06-10b: the KG clusters SUCCESS vs FAILURE events of the same funnel into SEPARATE entity-disjoint topics (Mixpanel·Purchase-Events vs Checkout-PromoValidationError), so survivor-traversal alone is FAILURE-BIASED (got 7 successes when checkout had 138). `events.intelligent_scan` is now TOPIC-FIRST: enumerate every event topic (with a success/failure sample), the LLM SELECTS the topics belonging to the query's funnel — BOTH sides (gpt-oss, json_mode returns a DICT not a string — parse accordingly) — scope = selected topics' events ∪ survivor-connected, classify, aggregate. Generalizes (shipping query→shipping topics). Verified: checkout→427 events 224F/138S (Purchase 33, Add to Cart 30, charges 53), mixpanel 62F/63S — matches the lookup. Knobs READ_EVENT_TOPIC_MIN/SELECT_TIMEOUT.
`events.intelligent_scan` (primary; `READ_EVENTS_INTELLIGENT=1`) ENTERS from the jury survivors
and traverses the KG to events the graph STRUCTURALLY ties to the incident — events sharing a
resolved ENTITY (same version/promo-code/service) or sitting in the same TOPIC as a survivor —
then classifies those event TYPES by outcome (shared `evidence_tools` resolver) and aggregates.
Scope is set by real relationships (stable, auditable), scales (no all-events sweep), and a hub
guard (`READ_EVENT_ENTITY_HUB_MAX`) stops a generic entity over-pulling. The old cosine+coherence
`events.scan` is the small-corpus FALLBACK only. Both share `_build_result` (identical shape +
identical classification — investigation == lookup, one source of truth via events.py importing
evidence_tools' vocab, incl. add-to-cart=success). Measured live: checkout investigation scoped
to ~253 incident-connected events (209F/7S, v2.2.1V 183F, PromoValidationError 62) vs the old
scan's 611/310/163-noise. See also [[0j]].

## 0j. OUTCOME SEMANTICS — success/failure is DISCOVERED, not keyword-matched (2026-06-10)

"successful"/"failed" are almost never literal field values — the outcome lives in the EVENT
NAME (mixpanel `Purchase`=success vs `Checkout Failed`=failure), a status field (stripe
`status=succeeded`), or a boolean. `evidence_tools.classify_events(filters, intent)` breaks a
scope down by event-name + status dims, classifies each distinct value (deterministic vocab),
and returns the matching values + grounded count. Used by: (1) the LOOKUP outcome fast-path
(`lookup_agent._resolve_scope`+`_outcome_answer`) — detects outcome intent, scopes via named
tool / prior-investigation [EVIDENCE FRAME] / relevant TOPIC MEMBERS, classifies, counts (no
full scan); event-NAME dim by default so a vague "how many succeeded?" after a checkout
investigation counts Purchase events, NOT unrelated sentry issue `resolved` statuses (status
dim only when a charge/issue/ticket entity is named); (2) the investigation measure stage
(grounded "X successful / Y failed" M-lines); (3) a `classify_events` tool both agents can
call. Verified E2E: "how many successful events in mixpanel" → 60 (Purchase 33 + Sign Up 27),
route=lookup. The semantics vocab mirrors `events.py` `_classify` (one source of truth).

## 0i. INGESTION TOOL — Airbyte-style field discovery + selection (BUILT 2026-06-10)

Premium connect/sync UI + grounded field-schema backend over all 18 integrations. The
misnamed `schemas/integrations_schema.md` (delivered as amplitude.md) actually holds ALL 18
integrations' curated schemas (113 stream sections, 18 `## Sources` blocks). NEW package
**`ingest/`** (source rebuilt from the deleted-but-bytecode-preserved prior engine):
- `field_discovery.py` — discovers field trees from REAL `integration_raw` payloads (types,
  nested subfields, fill-rate, samples, cursor/id hints). 589 fields / 106 live streams.
- `schema_overlay.py` — parses the curated md → field metadata (4,884 fields, 342 subtables);
  blocks split by `## Sources`, slug identified by matching streams to the catalog.
- `schema.py` — MERGE: discovery (existence + real shape) ⊕ overlay (descriptions/nullable/
  enums/edge-cases). Documented-but-unseen fields shown flagged `seen_in_data:false` (DOC
  badge). Curated sub-tables NEST as children of their parent object.
- `projection.py` — projects payloads to user-selected fields (+ always-keep pk/cursor);
  nested paths, array elements, dollar-prefix all handled.
- `engine.py` — sync: envelope (external_id via pk path incl. COMPOUND `a,b`; cursor via
  cursor path; content_hash), dry-run (re-project stored) + live extension point, run
  tracking, cursor advance.
- `api_routes.py` — `/api/integrations/catalog|{slug}|{slug}/streams/{stream}/fields|
  .../selection|{slug}/sync` (registered in server.py). Selection persists to
  `connection_streams.field_map`.
Frontend **`components/integrations/`** (IntegrationConnect + FieldSelector + integrations.css,
mounted as the primary "Connect & Sync" tab in IntegrationsPage): catalog grid → detail
(stream toggles + sync + auto-sync interval) → recursive tri-state checkbox FIELD TREE
(nested subfields, search, select all/none, fill-rate bars, ID/CURSOR/DOC badges, edge-case
drawer, selected-count chips, save indicator). Dark + light (palette explicit per
`html[data-theme]` — NOT derived from `--surface`, which the app doesn't set), keyboard-a11y.

**Verified via a 22-agent audit** (per-integration fidelity vs doc+data, endpoint tests, UI
review): 1,126 endpoint checks PASS, 0 fail. Fixed: subtable-leak (curated 2-col `| Field |
What it means |` tables leaked flat with garbage type 'can' → now nest under parent); nested
fields inheriting top-level annotations (curated_type collision); exclusive cursor/id flagging
(designated wins over leaf-name heuristic); + 9 grounded DLT-config corrections in
`integration_streams` (amplitude cursor→server_upload_time, figma→lastModified,
posthog/persons→created_at, slack compound PKs, zendesk ticket_metrics→full_refresh, etc).
**Don't touch brain/ — ingest only writes integration_raw (its input).**

## 0t. INTEGRATION LIFECYCLE — connect · test · sync(selected fields) · disconnect · purge (BUILT 2026-06-14)

The Integrations "Connect & Sync" UI is now a working Airbyte-style lifecycle (was read-only:
catalog→detail→field-tree→dry-run-only sync). NEW backend endpoints in `ingest/api_routes.py`
(`POST /api/integrations/{slug}/connect|test|disconnect|purge`) + the live extract seam filled in.

- **Connect** — credentials form (frontend `components/integrations/ConnectModal.js`, **data-driven
  from `integrations.auth_fields`** — one input/field, `type=password` when `secret`). Saves creds to
  `connections.auth_config`, status→`connected`, seeds missing `connection_streams` from
  `integration_streams` defaults. Secrets are NEVER echoed (detail returns `has_credentials` +
  `credentials_masked` only).
- **Test** — `ingest/live_fetch.test_connection`: one REAL authenticated GET to `api_base_url`
  (auth header built per `auth_type`: pat/oauth2→Bearer · api_key→Bearer · basic_token/api_secret_key→
  basic · api_app_key→DD headers; `{subdomain}`/`{cloud_id}` placeholders substituted from creds).
  401/403→"rejected", 5xx→server error, network→unreachable, else→live. Persists
  `last_test_at`/`last_test_status`. GOTCHA: for an API whose bare base returns 404 (figma), 404 reads
  as "live (reachable, not rejected)" — it's a reachability+auth-not-rejected check, not a strict
  per-resource probe.
- **Sync (real)** — `engine._fetch_records`: tries REAL live REST (`live_fetch.fetch_stream`,
  capped/buffered, paginated per declared `pagination`) when creds exist, ELSE falls back to the
  immutable **`integration_source`** snapshot (one-time `INSERT INTO integration_source FROM SELECT …
  FROM integration_raw` per slug — survives purge so re-sync re-pulls). Each record → **project to the
  selected fields** (`projection.project`, +pk/cursor always-kept) → load `integration_raw`. Result
  labels `source` ∈ {live,snapshot}. Frontend calls sync with `dry_run:false`.
- **Disconnect** — deletes the connection + its `connection_streams` (status→not_connected). Does NOT
  delete data (purge is separate).
- **Purge (full-forget, `ingest/purge.py`)** — deletes the slug's data in BOTH DBs: `atmos`
  (integration_raw·signal_clean·signal_dedup_index) + `atmos_kg` (same + candidate_triples + signal
  `kg_nodes` vertices + kg_edges/kg_node_facts/kg_quarantine/review_queue/kg_node_summaries scoped by
  the slug's signal_ids/node_ids). PRESERVES the connection (+auth_config), connection_streams (cursors
  reset), `integration_source`, and cross-integration data (shared entity nodes, entity_resolution_map,
  topics). Verified: real stripe/entity counts untouched.

**Two hard gotchas fixed:** (1) the ingest layer used `brain.arcade` whose default DB is **`atmos_kg`**
(`BRAIN_DB`), but connections/raw/selections live in **`atmos`** — so `engine.py` was reading the wrong
DB (latent; the old `_fetch_live` always raised so it never surfaced). FIX: NEW `ingest/db.py`
(`q`/`cmd`→atmos, `kg_q`/`kg_cmd`→atmos_kg) via NEW `brain/arcade.query_on/command_on(db,…)`; engine
now targets atmos explicitly; purge uses both. (2) ArcadeDB **UPSERT needs a unique index** ("Upsert
must involve an index"), and the project forbids indexes on these tables → sync emulates upsert with
**DELETE-by-key then INSERT CONTENT** (payload stored as an object/**MAP**, matching the seed). Server
hot-reloads `ingest/*.py` (uvicorn reload=True). Knobs: `INGEST_LIVE_TIMEOUT/MAX_PAGES/MAX_RECORDS/
PAGE_SIZE`. **Verified E2E:** connect→test(live)→selected-field sync (figma comments→only id/message/
created_at, restore→all 7)→disconnect(data kept)→purge(synthetic, both DBs, connection kept, real data
untouched); UI: 18 cards, data-driven Connect modal, connected actions (Edit creds/Test/Disconnect),
Purge danger button, 0 console errors.

## 0u. AGENTIC CHAT — multi-tool agent lane + persistent KG worker (Phase 0+1, BUILT 2026-06-15, flag-gated OFF)

A Claude-Code-style multi-tool chat lane: one chat turn chains KG data tools + web + conversation
memory and synthesizes a grounded answer. Plan: `docs/AGENTIC_CHAT_PLAN.md`. **FLAG-GATED:
`CHAT_AGENT_LANE` (default OFF) → chat/web/lookup/investigation are BYTE-IDENTICAL until flipped
(verified: router matrix unchanged, route-cache key + prompt only mutate when the flag is on).**

**Phase 0 — `agentloop/` package (additive, no live path touched):** `registry.py` (tool registry;
handler contract = the EXACT `webtool/agent.py::_exec_tool` generator shape, so any tool renders on the
existing timeline) · `loop.py` (`run(spec,msgs,tool_names,trace,cancel_fn)` = the generic ReAct loop
lifted from `_run_single` — provider-agnostic nvidia/mistral/gemini, suspect-JSON buffering, leaked-call
salvage, forced-synthesis fallback; ONLY change vs the original = the web-only if-ladder → a registry
lookup) · `tools_web.py` (web_search/read_page) · `tools_chat.py` (conversation_search/recent_chats over
the live `atmos` chat tables) · `prompts.py` (composable discipline blocks + `assemble(lane=…)`, incl.
the "count via kg_count, don't sum sub-streams / don't guess field names" rule that fixed a 200-vs-120
gpt-oss drift). `save_message(…, agent_run=None)` = the generic multi-tool trace column (same schemaless
pattern as `investigation`).

**Phase 1 — KG worker + wired agent lane:**
- **`brain/read/kg_worker.py`** = a long-lived **system-python3** FastAPI worker (127.0.0.1:`AGENT_KG_WORKER_PORT`
  =8011) that loads the KG + EmbeddingGemma ONCE and serves 8 receipt-carrying tools (`kg_count`/
  `kg_breakdown`/`kg_sample`/`kg_classify`/`field_index`/`distinct_field_values`/`kg_search_records`/
  `kg_multi_search`) as sub-second RPCs — replaces the per-turn `chat_lookup` subprocess (KG reload +
  30s cold embedder EVERY turn). Calls `evidence_tools`/`lookup_tools` VERBATIM (zero new analytics →
  worker counts byte-match ground truth: stripe 200, jira 151, jira+sentry error 163, mixpanel success
  90=Purchase33+AddToCart30+SignUp27). **GOTCHA (critical, fixed): the `/tool/{name}` endpoint MUST be
  `def` (sync, threadpool + `threading.Lock`), NOT `async def` — an async endpoint holding a sync lock
  around blocking arcade/embedder I/O stalls the whole event loop incl. `/health`** (proven: `/health`
  0.03s during a tool call). `/health` returns a `sig`(nodes-edges-signals)+`embed_ready` fingerprint;
  SIGTERM cleans its pidfile.
- **`agentloop/tools_kg.py`** = the 8 handlers (RPC the worker via httpx, relay steps, return the
  grounded receipt; `[TOOL ERROR]` on worker-down so the model never fabricates a number). `bind(url_fn,
  thread_id_fn)` injects the worker url from the server. (The 8 tools DON'T use `READ_THREAD_ID` — only
  `lookup_agent`/`investigate_all` do — so thread-scoping is a no-op for them.)
- **`server.py`** (all flag-gated): worker manager `_kg_worker_url` (lazy spawn via `BRAIN_PYTHON`,
  reused across hot-reloads, **lock held ONLY for the spawn decision — boot poll runs UNLOCKED so
  concurrent turns don't serialize ~40s**) / `_kill_kg_worker` (**health-guarded: only SIGTERMs the
  pidfile PID when a worker is actually healthy on the port — never a recycled unrelated PID**) /
  `_kg_worker_health` (full fingerprint, not just `{ok}`); `_build_agent_msgs` (agentloop prompt +
  `_thread_investigation_context` + `memory.recall_context`) / `_agent_tool_names` / `_ensure_agent_bound`;
  router gets `agent` in `_ROUTE_INTENTS` + a taught lane + a flag-mixed cache key ONLY when on; the
  `gen()` `route_agent` terminal branch (SSE relay, `webtool.cancel` STOP via `cancel_ev.is_set` +
  `agent_gen.close()` + `cancel_fn`, no fallback-message-on-STOP, `memory.remember_turn`, worker
  pre-warm thread); `brain_run` kills a stale worker on KG rebuild.
- **Routing boundary:** single count/list/slice stays `lookup` (deterministic, cached — NOT regressed);
  a multi-tool/cross-integration/data+web question → `agent`; causal why → `investigation`; external →
  `web`. Verified: "how many sentry errors"→lookup, "compare sentry errors to jira bugs"→agent.
- **deep_investigate BUILT** (`AGENT_DEEP_INVESTIGATE` default ON when the agent lane is on): a
  server-side agentloop tool (`_deep_investigate_handler`) that spawns the SAME `brain.read.investigate_all`
  the `/api/investigate` route uses (same pinned-model env), relays its RJR stage cards as timeline
  steps, persists the case file (`store_case_file`), and returns the grounded cited answer for the agent
  to weave in. So the agent can chain a root-cause investigation WITH data/web tools in one turn (E2E:
  agent → `deep_investigate`+`kg_count` → cited v2.2.1V/PromoValidationError root cause + evidence
  table). `/api/investigate` is UNTOUCHED (separate spawn, read-only). GOTCHAS: (1) breaks on
  `answer_ready` to skip the viz stages (agent needs only text); (2) the resident KG worker + the
  investigate_all subprocess CONTEND (two heavy KG+embedder loads) → a run that's ~216s standalone takes
  ~330-400s under the agent lane, so `AGENT_DEEP_INVESTIGATE_MAX_SEC`=600; (3) a PURE causal "why" still
  routes to the existing `/api/investigate` escalation (router sends only COMPOSITE/multi-tool turns to
  `agent`) — deep_investigate fires when an `agent` turn needs root-cause as one of several steps.
  `_AGENT_TURN["thread_id"]` (module global, set at the agent-branch start) scopes it to the turn's thread.
- **Verified:** flag-OFF byte-identical; flag-ON E2E `start→route_thought→reasoning→step×N→content→done`
  with a grounded cited answer; 10-finding adversarial review all fixed (0 flag-off breakers). To enable:
  start the server with `CHAT_AGENT_LANE=1`. The chat server + worker BOTH run under SYSTEM framework
  python3.12 (`.venv` lacks python-multipart/torch).

## 0v. AGENTIC CHAT Phases 2-3 — dashboards · elicitation · artifacts · skills · memory · registry (BUILT 2026-06-16, flag-gated)

Built on §0u (still gated by `CHAT_AGENT_LANE`, default OFF). The agent lane now has **21 tools** and is
a Claude-level PM workspace. **Verified E2E in the live preview.**

**Phase 2 — visualize + elicit + artifacts:**
- **show_widget** (`agentloop/tools_artifacts.py`) — renders a DASHBOARD grounded in tool numbers in a
  **sandboxed iframe**. **REBUILT 2026-06-16 for quality + reliability** (the first version rendered an
  ugly washed-out white-on-dark list): (1) the iframe ships a full **component design system**
  (`WIDGET_TOKENS_CSS` in ChatView.js — `.dash/.kpi-grid/.kpi/.bars/.bar-row/.tbl/.pill/.ring/.legend`,
  high-contrast in BOTH themes, + a DEFENSIVE base so bare `<table>`/`<ul>` still look clean); (2) the
  PREFERRED tool arg is now a structured `spec` ({title,subtitle,kpis,bars,table}) that the frontend
  renders via `specToHtml` — far easier for gpt-oss than authoring HTML, and always beautiful; (3) the
  loop salvages leaked HTML-in-text into a widget (`_looks_like_html`/`_html_widget_event`); (4) a
  DETERMINISTIC server fallback (`_table_to_widget_spec` + `_wants_visual`) — a visual request the model
  answered with a plain markdown table is parsed into a dashboard spec, so a "dashboard/chart/show me"
  ask ALWAYS renders a dashboard even though gpt-oss only calls show_widget ~half the time; (5) a
  flag-gated turn directive makes show_widget mandatory for visual requests. Verified E2E (both themes;
  grounded 53/17). **DASHBOARD-FALLBACK BUG FIXED (2026-06-16):** the fallback (and the agent-lane error
  messages) silently NEVER fired — a visual request that the model answered with a markdown table stayed
  text, never rendering a widget. ROOT CAUSE: the agent branch's `finally` calls `webtool.cancel.cancel(tid)`
  (belt-and-suspenders cleanup) which `.set()`s the SAME `threading.Event` `cancel_ev` references, and
  `clear()` only pops the registry slot — it never resets the local Event. So after the loop,
  `cancel_ev.is_set()` is ALWAYS True, and every post-loop `if not cancel_ev.is_set()` guard (the dashboard
  fallback AND the 429/error messages) was dead. FIX: a dedicated `stopped` flag set ONLY on a real user STOP
  (the in-loop `cancel_ev.is_set()` break + the `GeneratorExit` handler); the post-loop guards now check
  `not stopped`, not `not cancel_ev.is_set()`. Verified live: "visualize stripe charges by status as a
  dashboard"/"dashboard of mixpanel by outcome" render full-width spec widgets (53/17, 90/62/28), 0 console
  errors. LESSON: never reuse a cancel Event's `is_set()` for post-turn control flow when the cleanup path
  cancels it. The model may still emit either `{kind:"spec",spec}` or `{kind:"html"/"svg",code}` →
  SSE `{type:"widget",widget:{id,...}}` → the agent branch relays it. SECURITY: `sandbox="allow-scripts"`
  ONLY (no allow-same-origin → opaque origin, no parent/cookie/localStorage access — verified
  contentDocument access throws), `srcDoc` (no URL fetch), CSP `default-src 'none'` (no network/exfil),
  the app design tokens re-declared inside (`WIDGET_TOKENS_CSS` — the iframe can't inherit `.cw-root`),
  a `postMessage` `sendPrompt` bridge validated on receive (origin∈{null,self} + `e.source===frame` +
  `__atmosWidget` tag) that ONLY produces a normal capped chat turn, rate-limited (≤1/1.5s) + mount-gated
  (≥800ms, blocks auto-send-on-load) + resize-throttled + height-capped 1400px. So a malicious widget can
  at worst send ONE visible capped chat message — no exfil, no privileged action.
- **ask_user_input** → SSE `{type:"elicit",elicit:{id,questions:[{prompt,options:[{label,value}]}]}}` →
  tappable option cards; a tap sends the value as the next turn + disables all (single-use via an
  `answered` flag AND a derived-spent rule `mi !== last` so it stays disabled on reload).
- **write_artifact/read_artifact** (`memory/artifacts.py`, NEW `agent_artifacts` type) — versioned
  handle-addressed store (separate from casefile; content cap 200k; per-thread cap 300).
- Frontend: `chatComplete.js` (onWidget/onElicit), `ChatWorkspace.js` (accWidgets/accElicit + persist in
  `render` + restore), `ChatView.js` (`buildWidgetSrcDoc`/`WidgetFrame`/`ElicitCard`/`sendFollowUp`),
  `chat.css` (`.cw-widget*`/`.cw-elicit*`). **GOTCHA: the live server `python server.py` watches the WHOLE
  repo (reload=True) → editing ANY file (incl. frontend) reloads the backend + can drop an in-flight SSE
  (§0d); don't edit during a live turn. Preview serves a stale bundle after edits → preview_stop/start.**
- **ROUTER:** a request for a VISUAL/dashboard/chart/"show me"/"visualize" now routes to `agent` (only it
  can render); a plain count stays `lookup`. (Taught in the flag-gated router block.)

**Phase 3 — skills + memory + registry:**
- **skills** (`agentloop/skills.py` + `skills/*.md`) — description-triggered playbooks (build-dashboard,
  outcome-semantics, multi-integration-lookup, field-discovery, root-cause-investigation = the §0
  knowledge as runbooks). Only the DIRECTORY (names+triggers) is injected into the agent prompt
  (`_build_agent_msgs`); the agent calls **read_skill(name)** to load a body on demand. Verified E2E: a
  mixpanel dashboard turn applied outcome-semantics → classified by event name → 90 success/62 failure.
- **search_integration_registry** (server.py) — lists the 18-integration catalog + connected status +
  record counts from the live `atmos` `integrations`/`connections`/`integration_raw` (dynamic, grounded;
  newlines sanitized so a DB value can't inject a fake result line).
- **memory_search/memory_write** (`agentloop/tools_knowledge.py` → `memory.facts`) — recall/save durable
  user facts; degrade gracefully when the embedder is cold.

**Phase 4/5 SCOPED OUT (deliberate):** NO `run_python`/code-runner (user directive — PM data product, not
a coding agent); the JSON→native-tool-calling migration skipped (internal refactor, regression risk, the
JSON path works); vision `view` + external-MCP need models/infra not in the stack; draft/report =
write_artifact + the agent's own composition.

**Final 5-agent sweep (2026-06-16) + hardening applied:** toolkit correct, flag-off byte-identical, lanes
unregressed. Real fixes shipped: (a) anti-hallucination — `loop.py` synth-nudge + VISUALIZE prompt now
FORBID inventing a number/chart when a tool returns `[TOOL ERROR]`/no data, and the no-answer fallback
no longer implies grounding; (b) `kg_worker` breakdown/sample SURFACE the `capped` flag (no silent
truncation — the model is told results may be incomplete); (c) `evidence_tools._esc` also strips `"` +
control chars (LIKE-literal/line-injection defense — verified an injection attempt returns 0, no crash;
note: read-only SELECT over signal_clean, agent already has read access → no escalation); (d)
`_flatten` depth is now a knob (`EVIDENCE_FLATTEN_DEPTH`, default 3 = unchanged). Assessed NOT-real / not
fixed: SQL "exfiltration" (no escalation — read-only, authorized), subprocess "arg injection" (list-form
Popen, no shell), timestamp-regex "drops .123Z" (false — `_ISO.match` is a prefix match), elicit-persist
(the derived-spent `mi !== last` rule already disables it on reload). KNOWN ENHANCEMENT (additive, not
done — would touch the core compile_filters that investigation/lookup share): range/NULL/negation/array
filter operators for fuller "adapt-anything" query expression. **Ground truth re-verified after all
hardening: stripe 200, status 53/17, mixpanel classify 90/62 — unchanged.**

## 0w. AI-CHAT-DRIVEN WEB SCRAPING — confirm-first conversational scrape, in chat (BUILT 2026-06-17, flag-gated)

The standalone "Sources & scrapes" web scraper (`ai_web_scraper.py`: SearXNG search → stealth-Chrome per URL →
codestral-2508 structured extraction; live in the IntegrationsPage Sources section) is now ALSO drivable
CONVERSATIONALLY from the AI chat via the agent lane (gated by `CHAT_AGENT_LANE`, default OFF → chat/web/
lookup/investigation BYTE-IDENTICAL; review confirmed 0 flag-off leaks). The agent REVERSE-PROMPTS the user to
confirm everything BEFORE scraping, then runs the pipeline with live-status widgets in chat.

**Five agent tools** (`agentloop/tools_scrape.py`, registered in `agentloop/__init__.py`, added to
`_agent_tool_names`; each httpx self-calls the local `/api/webscrape/*` endpoints — same process, reuses the
server's scrape state + background task, no logic dup): `web_scrape_search`(query,intensity→SearXNG→quality
URLs split PUBLIC vs PAID/API-gated, NO scrape) · `web_scrape_start`(query,match_keywords,max_pages('all'=
infinite),intensity,include_paid→background scrape) · `web_scrape_status`(live progress + emits a premium
status WIDGET) · `web_scrape_stop` · `external_scrape_search`(query the SCRAPED corpus = `external_scrape_sources`).

**The conversational flow** (taught by the standing `WEB_SCRAPE` prompt block in `agentloop/prompts.py` +
`skills/web-scrape.md`): (1) on a scrape request the agent reverse-prompts the THREE settings via
`ask_user_input` tappable cards — pages(2/5/10/All) · intensity(Low/Med/High) · match-keyword — NO scrape yet.
(2) after settings, it calls web_scrape_search, shows the public count + the SPECIFIC paid source names, and
asks Include/Skip the paid sources (tappable; default skip). (3) ONLY after the user confirms does it call
web_scrape_start → "🌐 Web scrape started" widget. (4) later turns: web_scrape_status (status widget) / "stop
the web search" → web_scrape_stop. (5) questions about the scraped data → external_scrape_search; the user's OWN
connected data → kg_* tools (the prompt enforces the external-vs-internal split). **Verified E2E in the live
preview**: the 3 tappable elicit cards + a "Continue →" button render (multi-question elicit now COLLECTS every
answer and submits ONE combined message — fixed the old "one tap locks all questions" ElicitCard bug:
per-question local `picks` state + a Continue button enabled only when all answered); turn-by-turn the gate held
(idle through search, started only after confirm) and the status/started widgets rendered (RUNNING · items ·
pages · sources + recent-activity table); "from the scraped data what are people saying"→external_scrape_search,
"how many stripe charges"→kg_count(70=53/17).

**CONFIRM-FIRST gate (deterministic, the safety invariant — `server.py`):** prompt-only enforcement was
unreliable (gpt-oss non-determinism: sometimes started with public-only by default). So a server-side gate
makes "never start a scrape in the same turn it searched" deterministic. Implemented as a **PER-THREAD,
TURN-SCOPED flag** under a `threading.Lock` (`_SCRAPE_GATE`/`_scrape_gate_reset`/`_mark_search`/`_blocked`):
reset False at each agent turn start (route_agent), set True by /search, checked by /start (only when the tool
passes `agent_confirm_gate:True` — the SourcesPage UI omits it → NEVER blocked). web_scrape_start's tool relays
the `CONFIRM_FIRST` rejection into "ask the user about paid first" instead of erroring. Because tool calls aren't
persisted across chat turns (the agent would re-search/loop every turn), `_scrape_state_context()` injects a
`[WEB SCRAPE STATE]` note (search done / N public + paid / running / finished) into the agent prompt so it
remembers a search ran, doesn't re-search, and starts on confirmation → the flow CONVERGES. **3 adversarial-
review HIGH bugs fixed:** (1) the original sticky `confirmed_query` let a previously-confirmed query bypass the
gate (search+start same turn) — fixed by the per-turn flag (no lifetime key); (2) unscoped global gate + no lock
→ a concurrent turn could advance another turn's gate (TOCTOU) — fixed by per-thread scoping + the lock; (3) the
relevance gate severed pagination (an IRRELEVANT page returned before pagination extraction → next-page link
never read) — fixed in `ai_web_scraper.py` by gating ONLY top-level SEED URLs, NOT pagination children
(`scrape_and_extract(..., gate_relevance=(parent_url is None))`; once a site's page-1 is relevant its later pages
belong to that relevant site, and per-item scope filtering still cleans them). 6/6 gate unit tests PASS.

**L1 RELEVANCE GATE (`ai_web_scraper.is_page_relevant`, the "is this data relevant before scraping" research-
logic, does NOT slow the algo):** cheap-first, fail-open, threaded (`await _to_thread`). (A) free lexical
exact-keyword gate (`\bkeyword\b`) → present = accept, no embed. (B) only if inconclusive, ONE cached mistral-
embed of the query vs a 4000-char page slice, cosine ≥ `SCRAPER_RELEVANCE_COSINE`(0.50) = accept. Embeddings
unavailable → accept (fail-open). Runs BEFORE the costly LLM extraction so off-topic SEEDS are skipped without
an extraction call. Knobs: `INGEST_*` (lifecycle), `SCRAPER_RELEVANCE_COSINE`, `SEARXNG_*`. Backend endpoints:
`POST /api/webscrape/search`, `/start`, `/stop`; `GET /api/webscrape/status`, `/result`, `/lookup`.

**Fixes (2026-06-17b — 3 user-reported issues):** (1) **Too few seed URLs (saw "8 public").** ROOT CAUSE:
`ai_filter_urls` runs on codestral, which is NON-deterministic — the SAME 65-candidate set collapsed to 8 one
run, 23 the next. FIX (`ai_web_scraper.gather_urls`): a deterministic **FLOOR** (`SCRAPER_MIN_URLS`=30) tops up
from the heuristic-vetted list (LLM quality picks first, then remaining ranked URLs) when the LLM over-drops;
plus the filter prompt is now bias-to-KEEP (prefer recall). Measured: notion/figma/crm/aspirin all return
**30-53 URLs consistently** (was 8). (2) **Human-questioning UI → Claude-Code-style STEPPER.** `ElicitCard`
(`ChatView.js`) rebuilt: a MULTI-question elicit now shows ONE question at a time with a step indicator (dots +
"Step N of M"), pick → **Next → Next → Submit** (Back to revise; Submit enabled only when all answered; sends ONE
combined message). A SINGLE-question elicit (a yes/no like paid Include/Skip) stays instant one-tap. CSS
`.cw-elicit--wizard`/`-steps`/`-dot`/`-nav`/`-back`/`-next`. Verified live: 3-step Figma flow walked
pages→intensity→keyword then Submit; paid card stayed one-tap. (3) **Scrape widgets "messed up" on thread
switch.** Hardened the iframe (`WidgetFrame`): composite React key `${m.id}:${w.id}` (two threads can hold
widgets with the SAME deterministic content-hash id → keying on `w.id` alone let React reuse one thread's iframe
DOM for another's), removed `loading="lazy"` (immediate render on remount), and the inner resize script now
re-reports height at load + 150/500/1200ms (the bar-chart/table lay out AFTER the first report on a remount →
the collapsed/clipped widget). DB-restore + thread-switch verified rendering correctly.

**UI polish (2026-06-17c, 3 more):** (1) **Question DOCKED to the chat bar (Claude-Code style)** — the LIVE
elicit (last assistant turn, unanswered, settled) now renders in `.cw-dock-elicit` INSIDE `.cw-composer`,
directly above the input, instead of buried in the transcript (`ChatView.js`: `activeElicit` = last msg w/
unanswered elicit & !busy & !streaming). Answered elicits aren't echoed inline (the user's reply records the
choice); only an ABANDONED non-last unanswered one shows inline as history. Verified: docked above input, the
3-step wizard runs there, Skip/Submit start the scrape and the dock clears. (2) **Buttons less round** — elicit
opt/Next/Back/Submit radius `--r-pill` → **7px**. (3) **Widget compact/minimal/consistent** — `WIDGET_TOKENS_CSS`
shrunk: body pad 24→12, dash gap 24→12, title 24→17, kpi-num 30→19px, kpi tiles minmax 150→100 + pad 16→12 +
shadow removed, table pad 10/14→5/9, bar-track 10→6px, one consistent `--font` system sans throughout. The
"started" widget went 460px→**332px**. Verified live (no console errors).

**Fix (2026-06-17d — "scrape shrinks / never runs").** Symptom: a jiffy-shirts scrape "produced" only 31
items/3 pages and the status widget said "Linear app reviews". ROOT CAUSE: the agent ran web_scrape_SEARCH
but then NARRATED "Starting the scrape now" as TEXT **without emitting the web_scrape_start tool call** — so
NO scrape ran, and a later "status" returned a STALE prior scrape (gpt-oss tool-call drop). The coverage was
never broken (a direct run navigates reddit/trustpilot/jiffy.com/google-reviews, paginates, and bypasses
Trustpilot's Cloudflare — it's just slow, ~15-20s/page). FIX (make the start DETERMINISTIC): (1) `/api/webscrape/
search` now REMEMBERS the intended settings (`_WEBSCRAPE["pending"]` = intensity/match_keywords/max_pages; the
`web_scrape_search` tool + `WebScrapeSearchReq` pass them). (2) A server-side SAFETY NET in the `route_agent`
post-loop: if the answer CLAIMS a start (`_SCRAPE_START_CLAIM_RX`, both word orders + "now scraping") AND it's
NOT a question/offer (`_SCRAPE_ASK_RX` guard) AND web_scrape_start did NOT fire this turn AND a pending search
exists AND nothing's running AND the last-STARTED query ≠ the pending query (so a status/done report can't
re-launch) → the server auto-starts the scrape with the remembered settings (resets the gate first, relays the
"started" widget). (3) Prompt hardened: "'starting the scrape' means you MUST emit a web_scrape_start TOOL CALL
— never narrate a start without it." Verified: agent reliably starts (4/4 recent runs → status running for the
right query); claim-regex 11/11 (matches narration incl. "has started"/"now scraping", rejects
questions/negations); coverage healthy. KNOWN: the scrape itself is SLOW (~15-20s/page) — many seed URLs × pages
takes minutes, so an early "status" shows few items (that's progress, not shrinkage).

**Fix (2026-06-17e — "it didn't ask config, just started").** A NEW scrape request was skipping the
counter-questions and starting immediately. ROOT CAUSE: `_scrape_state_context` injected "[WEB SCRAPE STATE] a
search ALREADY completed → start on confirm" UNCONDITIONALLY whenever a leftover `public_urls`+`search_query`
existed in the global `_WEBSCRAPE` — so a fresh request inherited a stale prior search and the agent treated it
as a confirmation. FIX: a PER-THREAD CONFIRM WINDOW (`_SCRAPE_FLOW[tid]`, helpers `_scrape_flow_mark/advance/
active/clear`) — the "start on confirm" hint is ACTIVE for ONLY the one turn right after a /search (marked by
/search, aged at each route_agent turn start: fresh→active→dropped, cleared on /start). The state context now
emits that hint only when `_scrape_flow_active(thread_id)` (the genuine confirm turn) — and even then says "if
this is a NEW/different ask, run the full flow & search fresh"; a finished/stale scrape emits only a
"data-is-searchable + a NEW request runs the full flow" note. The safety-net auto-start is also gated on the
active window. Prompt hardened: "EVERY new scrape request starts the FULL flow — ask config first; NEVER skip
to web_scrape_start because a leftover search exists; only skip when the user is answering YOUR config/paid
question in THIS flow." Verified: with a stale pending present, "hi can u scrape jiffy.com shirts" → asks config
(idle, no start); and a real request→search(gate holds, idle)→confirm→running still works.

## 0. Where we are (current state)

Write path §0–§1 is **built, verified, and running** (see `brain/`):
- `integration_raw` = 3,555 raw payloads (18 integrations) — never mutated.
- Dedup cascade → **`signal_clean` = 2,182 unique survivors** (1,373 dups preserved & traceable in `integration_raw`).
- Each survivor has: `normalized_text`, `embedding` (768-d EmbeddingGemma, one shared vector space), `route ∈ {S,H,T}`.
- Pipeline runs via the **Run AI Brain** button → `POST /api/brain/run` spawns `python3 -m brain.run_all` (system python3, has torch) → live progress polled from a `brain_status` doc. 8 stages: reset → drift → 1.1 exact → 1.2 tight → 1.3 loose → 1.4 semantic → embed → routing.
- Brain runs in **system python3** (`/Library/Frameworks/.../3.12`), NOT `.venv`. Embedder auto-uses **MPS** (M4 GPU, ~2× CPU, cos=1.0 identical) at batch 64.

**Next = §2 lane processing → §3 KG build → §4 topics → §6 read path.** That is what this doc specs.

**Hard rule across everything: NO HALLUCINATION.** Every node/edge/fact carries
provenance (source signal id + exact text span) + confidence + which check passed.
Nothing enters the KG without a receipt. Causal/explanatory claims are NOT stored —
they are derived at query time as evidence-backed hypotheses (see §7).

---

## 1. The core decision: a TWO-LAYER graph (topics AND direct edges)

Not "topics OR direct connections" — **both, pointing at each other** (the GraphRAG / HippoRAG pattern):

- **Layer 1 — data/entity graph (fine-grained, direct edges).** Signals + resolved
  entities as nodes; grounded relationships as edges. This is where "5 jira issues
  connect to each other and to a github commit" lives.
- **Layer 2 — topic layer (coarse, navigational).** ML groups Layer 1 into topics +
  umbrella→subtopic hierarchy. Topics are an **index that SCOPES** Layer 1, not a replacement.

The AI enters through topics (never sees 100k+ nodes), then traverses the direct
edges **inside that scope**. Topics make traversal bounded; direct edges make it rich.
Neither alone works (topics-only = too coarse to trace commit→bug→ticket; edges-only =
explodes at scale).

---

## 2. Graph schema

**Node types**
- **Signal** — one clean record (jira issue, slack msg) post dedup/ER. Has embedding, route, source, provenance.
- **Entity** — a *resolved* thing (`Acme Corp`, `checkout-service`, `promo-code`, `v2.2.1`, person, customer). ER (stage 5 matchmaker) collapses `stripe:"Acme Corp"` + `zendesk:"acme.com"` → ONE entity. **Entities are the cross-integration glue.**
- **Topic** — ML-discovered cluster (`promo-code failure at checkout`) with hierarchy.

**Edge types** — every edge carries `type · evidence · confidence · provenance`
- `Signal —MENTIONS→ Entity` (from extraction)
- `Signal —HAS_TOPIC→ Topic` · `Topic —SUBTOPIC_OF→ Topic`
- `Signal —REFERENCES→ Signal` (text literally says "fixed in commit abc" / "see AT-355")
- `Signal —SHARED_ENTITY→ Signal` (both resolve to same entity)
- `Signal —SIMILAR_TO→ Signal` (embedding cosine ≥ θ)
- `Signal —TEMPORAL_NEAR→ Signal` (events within a time window)
- `Entity —REL→ Entity` (from extracted triples, e.g. `promo-code —PART_OF→ checkout`)

---

## 3. The three lanes (route from §1 decides which runs)

- **S (Structured)** → Lane S. RML-style mapping of structured fields → entities + triples
  (charges, events, metrics, users, files). Cheap, ~deterministic. ~70% of signals.
- **T (Text)** → Lane T. **The most important lane** — extract meaning/facts from plain text
  (messages, comments). See §4.
- **H (Hybrid)** → split: header → S lane (structured fields of the issue/ticket),
  body (the real text) → T lane. Issues/tickets/PRs/pages.

S-lane gives the "headers" (ids, customers, versions). The hard reasoning happens on
**T-lane text**.

---

## 4. T-lane: text → GROUNDED facts (the heart of the brain)

Goal: facts the KG can trust. Four evidence-anchored steps:

1. **Entity extraction (NER)** — typed entities (`company, product, feature, bug, version, person, service`). Use **GLiNER2** (cached) — you *define* the entity types (less open-ended hallucination than a raw LLM).
2. **Relation extraction → triples** — `(subject, predicate, object)` with a **FIXED predicate vocabulary** (`causes, blocks, mentions, fixes, affects, part_of, reported_by, ...`). **Schema-guided beats open extraction** — single biggest lever against hallucination (the model can only emit sanctioned relations).
3. **2-step fact-check:**
   - **Step 1 — NLI/entailment**: does the source sentence actually *support* the triple? (LettuceDetect / DeBERTa-NLI, both cached. **Upgrade: MiniCheck or Vectara HHEM — purpose-built claim-vs-source grounding, more accurate at similar cheap compute; load-test first.**) Reject unsupported → kills "model made it up."
   - **Step 2 — consistency + confidence**: cross-check vs existing KG (contradiction? corroborated by another source?). Score confidence; low/contradictory → review queue, not the graph.
4. **ER (matchmaker)** — map each triple's entities to canonical nodes so facts land on the right shared entity.

Survivors carry: exact source span, signal id, confidence, which check passed.

---

## 5. Cross-integration linking — grounded, no invented causality

Rule: **only create an edge you can point to evidence for.** Four grounded edge types, descending trust:

| edge | how made | grounded by |
|---|---|---|
| `REFERENCES` | text says "see PR #42 / commit abc / AT-355" | the literal text |
| `SHARED_ENTITY` | two signals resolve to same entity (`v2.2.1`, `promo-code`) | ER match |
| `SIMILAR_TO` | embedding cosine ≥ θ | measured |
| `TEMPORAL_NEAR` | events in same time window | measured timestamps |

"The github cart-fix commit **caused** the promo-code failure" is **NOT stored** — the
data doesn't literally say it. Store only the grounded pieces (both `SHARED_ENTITY` on
`v2.2.1`; error-spike `TEMPORAL_NEAR` the deploy). The causal story is a **query-time
hypothesis** (§7).

**Edge-aggressiveness knob (start STRICT):** `REFERENCES` + `SHARED_ENTITY` = hard
edges; `SIMILAR_TO` + `TEMPORAL_NEAR` = weak, thresholded, used to **rank** not assert.
Keeps the brain honest.

---

## 6. Topics — how ML discovers & connects them (no hardcoding)

**The mechanism — meaning as geometry.** EmbeddingGemma maps each signal's text to a
768-d point. Related meanings sit near each other regardless of vocabulary. The model
already "knows" checkout & cart belong together. **Measured on our model (Classification prompt):**

| pair | cosine | meaning |
|---|---|---|
| promo@checkout ↔ discount@checkout | **0.91** | same thing reworded → **same topic** |
| checkout ↔ cart bug / cart abandon | **0.64 / 0.65** | different words, related → **siblings under an umbrella** |
| checkout ↔ shipping delay | 0.56 | loosely related |
| checkout ↔ payroll | **0.30** | unrelated → different tree |

**Cosine bands → hierarchy levels:** `≥~0.85 = same topic` · `~0.55–0.85 = siblings/umbrella` · `<~0.45 = unrelated`. (Tune on real clusters, don't hardcode.)

**Three forces group data (strongest last):** ① embedding meaning (the 0.64) · ②
**shared entities** (both touch `v2.2.1`/`checkout-service` — hard, company-specific) ·
③ co-occurrence (same incident/time/reference). #2 is why grouping won't hallucinate.

**Two ways to build topics:**
- **① Community detection (Leiden) on Layer 1 — recommended.** A community = densely-connected cluster = a topic. Reflects *actual relationships*, so a topic pulls in jira + github + stripe **because they're edge-connected**. Multi-resolution → umbrella→subtopic hierarchy for free. (GraphRAG approach.)
- **② Embedding clustering (BERTopic: UMAP→HDBSCAN→c-TF-IDF).** Simpler, text-similarity only. Use as a *complement*.

**Incremental discovery (streaming, "see one then the next"):** each topic = a
**centroid**. New signal → compare to all centroids: `≥~0.85` join (nudge centroid) ·
`<~0.45` create new topic · in-between → hierarchy. Then **periodically re-cluster the
whole set** (HDBSCAN + agglomerative/Ward tree) so structure stays clean & order-independent.
DenStream-style online + periodic batch.

**Hierarchy:** agglomerative clustering on topic centroids; merge *heights* = tree levels.
checkout-leaf & cart-leaf (~0.64) merge one level up → umbrella "Checkout & cart issues"
appears automatically (nobody typed it).

**Cross-integration is FREE:** all signals live in ONE shared 768-d space (why "one
EmbeddingGemma instance" mattered). A github "cart" signal and a jira "checkout" signal
are 0.64 apart regardless of tool → same umbrella, no rule needed.

**Naming = LLM names what the math found (it does NOT decide grouping).** At scale:
- 150k topics from 500k = **over-fragmentation, not a naming problem** — fix clustering resolution → hundreds–few thousand real topics.
- Naming is **one tiny call per topic** (one topic's keywords + 2–3 snippets ≈ 500 tok) → 128k context never the limit; only # of calls.
- **c-TF-IDF keywords = free labels** for all topics (no LLM).
- LLM-name **only umbrellas** (dozens–hundreds) + **lazily on-demand** when a leaf is first surfaced, then **cache**. Batch 15–20 topics/call with Mistral-Small, background job.

---

## 7. The hallucination firewall (top priority)

- **Stored in KG** = grounded facts + relationships, each with provenance + NLI-verified + confidence.
- **NOT stored** = causal/explanatory claims ("X caused Y") unless the text literally says it.
- **Derived at query time** = the "why" — read path proposes hypotheses, attaches the
  evidence chain, scores confidence, and surfaces **counter-evidence**. The answer is
  NLI-checked against retrieved evidence before returning.

This separation (grounded facts vs on-demand hypotheses) is the core anti-hallucination design.

---

## 8. Read path — answer without reading 100k+

1. **Understand query** → embed + extract entities/intent.
2. **Entry points (cheap):** semantic-match query → top 2–3 **topics** (scope) + top **anchor signals/entities** (entry).
3. **Bounded traversal:** seed **Personalized PageRank** (HippoRAG — cached) from anchors → rank all nodes by relevance → keep top-N. Equivalent: BFS from anchors, follow edges, **stop when relevance drops or you leave the relevant topic communities** ("out of scope").
4. **Assemble** the bounded subgraph (dozens of signals, not 100k) + provenance.
5. **Answer:** Mistral-Medium cited answer → **NLI-gate** vs evidence before returning.

Topics make steps 2–3 bounded; direct edges make step 3 rich.

---

## 9. Worked example

```
Topic (umbrella):  Checkout & cart issues
 ├─ Subtopic: Promo-code failure at checkout
 │     ├─ 10 jira issues, 2 zendesk tickets        (HAS_TOPIC)
 │     └─ jira issue ─SHARED_ENTITY(v2.2.1)→ github commit "cart bug fix"
 └─ Subtopic: Cart bug fix
       ├─ 2 github commits, 1 github issue
       └─ commit ─TEMPORAL_NEAR→ amplitude error-spike ─TEMPORAL_NEAR→ stripe failed charges
```
Query "why are checkouts dropping?" → umbrella topic → PPR from promo anchors →
traverse SHARED_ENTITY/TEMPORAL → returns the chain **with citations**, proposing "the
v2.2.1 cart-fix commit *correlates with* the promo failures + error spike" as a
**hypothesis with evidence**, not a stored fact.

---

## 10. Build order (recommended)

1. **Data graph first, bottom-up** — T-lane (NER → schema-guided triples → 2-step NLI verify) + S-lane + ER → write Signal/Entity nodes + the 4 grounded edge types (every edge has evidence + provenance).
2. **Topics second** — Leiden community detection over the graph (relationship-aware, cross-integration, hierarchical) + embeddings/c-TF-IDF for labels; LLM-name umbrellas + on-demand. Link topics ↔ members.
3. **Causality stays out of the graph** — derived at query time.
4. **Read path** = topic-scope + PPR-bounded traversal + cited answer + NLI gate.

---

## 11. Tools (real, already cached in HF)

EmbeddingGemma-308M (768-d, MPS) · GLiNER2 (NER+RE) · LettuceDetect + DeBERTa-NLI
(fact-check) · HippoRAG (PPR retrieval over KG) · Leiden / HDBSCAN / BERTopic
(topics) · c-TF-IDF (labels) · Mistral-Small (labels/routing) + Mistral-Medium
(answers) · ArcadeDB (graph store, SQL MATCH/TRAVERSE — NOT Cypher).

**Upgrades to consider (NOT cached → load-test before committing, like we did EmbeddingGemma):**
MiniCheck / Vectara HHEM (better grounding than generic NLI) · ReLiK (stronger joint relation-extraction + entity-linking) · contextual triple encoding (+F1 on canonicalization).

**THE COST PRINCIPLE (non-negotiable at 100k+ scale):** run the **cheap encoders on the bulk**
(GLiNER2, NLI/MiniCheck, EmbeddingGemma — all CPU/MPS, near-free), and use the **LLM
(Mistral-Small) only on the hard ~5%** (low-confidence triples, ambiguous ER merges, topic
naming). NEVER run an LLM per signal. Deterministic stages (splitter, S-lane, KG write) stay
model-free — zero cost, zero hallucination. GLiNER2 schema-constrained extraction is the RIGHT
primary (less hallucination than a generative LLM doing open extraction), not a downgrade.

---

## 12. Open decisions / knobs to tune on real data

- `SIMILAR_TO` / `TEMPORAL_NEAR` thresholds (start strict; weak edges rank, not assert).
- Topic cosine bands (~0.85 same / ~0.55 sibling) — **measure on the real 2,182 signals, don't guess.**
- Clustering resolution (avoid over-fragmentation → hundreds–few thousand topics, not 150k).
- Leiden (relationship-based) vs BERTopic (text-based) as primary — recommend Leiden.

---

## 13. CONCRETE BUILD PLAN — splitter → KG (§2–§3, the next phase)

Exact DB reads/writes + the chosen model stack. **Build in `atmos` with FRESH KG tables**
(drop/recreate the old prior-run `kg_*` with the new typed schema in 13b; a separate `atmos_2`
is an optional sandbox, not required). **Prereqs: ArcadeDB up + load-test the model stack.**

### 13a. Tables (read/write targets)
- `signal_clean` (INPUT): signal_id · raw_id · integration · stream · external_id · normalized_text · structured_fields · embedding · route
- `candidate_triples` (STAGING): triple_id · source_signal_id · raw_id · integration · stream · lane(S/T/H-header/H-body) · subject_text · subject_type · predicate · object_text · object_type · evidence_span · nli_label · nli_score · confidence · subject_node_id · object_node_id · status(`relation_extracted`→`verified`→`resolved`→`written` | `rejected`)
- `kg_nodes` (VERTEX): node_id · node_type(`entity`|`signal`) · entity_type · label · canonical_key · aliases[] · properties · embedding(768) · source_count · first_seen · provenance
- `kg_edges` (EDGE): from · to · edge_type · predicate · evidence_span · confidence · source_signal_id · status(`active`|`quarantined`)
- `kg_node_facts`: node_id · predicate · value · source_signal_id · evidence_span · confidence · check_passed
- `entity_resolution_map`: mention_text · mention_type · node_id · method · confidence · source_signal_id
- `review_queue` / `kg_quarantine`: low-confidence / contradictory holds (keep the KG clean)

### 13b. Controlled vocab (what makes nodes/edges meaningful — tune on real data)
- **Entity types:** company · person · customer · product · feature · service · version · bug · incident · work_item · metric · event · money · datetime · location · channel · file · status
- **Predicates (ONLY these become edges — the hallucination cap):** causes · caused_by · fixes · fixed_in · affects · blocks · depends_on · part_of · belongs_to · reported_by · assigned_to · owns · mentions · references · impacts · occurs_at · has_status · has_version · relates_to

### 13c. Stages (READ → DO → WRITE)
- **2.0 Splitter (H only):** READ `signal_clean[route=H]` → header(`structured_fields`)→S extractor, body(`normalized_text`)→T extractor, SAME source_signal_id. WRITE: none.
- **2.S Lane S (deterministic):** READ `signal_clean[route∈{S,H}].structured_fields` → per-(integration,stream) field→triple rules. WRITE `candidate_triples`(status=`relation_extracted`, lane=S/H-header, field name = evidence).
- **2.T Lane T (the heart):** READ `signal_clean[route∈{T,H}].normalized_text` → NER (GLiNER2) → schema-guided RE (fixed predicate vocab). WRITE `candidate_triples`(`relation_extracted`, lane=T/H-body, +evidence_span).
- **2.V Fact-check:** READ `candidate_triples[relation_extracted]` + `signal_clean.normalized_text` → grounding NLI (**MiniCheck/HHEM** primary, DeBERTa/LettuceDetect fallback) + consistency vs `kg_node_facts`. WRITE `candidate_triples`(`verified`|`rejected`, +nli_score+confidence); borderline → `review_queue`.
- **2.ER Matchmaker (the linchpin):** READ `candidate_triples[verified]` + `kg_nodes[entity]` + `entity_resolution_map` → block by entity_type → match (canonical_key exact / **EmbeddingGemma** cosine ≥ θ / alias rules: domain·email·name) → existing node | new | **ambiguous→`review_queue`** (+ **Mistral-Small adjudication on ambiguous pairs ONLY**). WRITE `entity_resolution_map`; new entity `kg_nodes`; back-fill `candidate_triples.subject/object_node_id`(status=`resolved`).
- **3 KG write:** READ `candidate_triples[resolved]` + `entity_resolution_map` + `signal_clean`(timestamps/refs/embeddings). WRITE `kg_nodes`(signal nodes) · `kg_edges`(`MENTIONS`, `REL<predicate>`, `REFERENCES`, `TEMPORAL_NEAR`, `SIMILAR_TO`; **`SHARED_ENTITY` emerges via the shared node**) · `kg_node_facts`(verified triples + receipts); set `candidate_triples.status=written`.
- **4 Topics (built + hardened 2026-05-31, `brain/stage4_topics.py`):** TWO PHASES. **① DISCOVER** — HDBSCAN (`min_cluster_size=5`, EOM, deterministic) on the 768-d embeddings of TEXT signals (route T/H) → leaf topics; complete-linkage merge of leaf centroids ≥0.55 → umbrellas; c-TF-IDF keyword labels (deduped per topic), Mistral-Small names umbrellas (markdown-stripped). **② POPULATE every other signal, GROUNDED, descending trust:** (a) **entity** — a signal joins the dominant topic of its AGGREGATED entity evidence (sum of its mentioned entities' topic-votes) when that aggregate concentrates ≥60% on one topic; a **hub guard** (share <60% → reject) stops a spread-out entity like `v2.2.1v` forcing a wrong bucket; only descriptive entity types vote (no person/company); runs twice (before+after geometry). (b) **geometry** — nearest leaf centroid if cosine ≥ floor (0.55 structured / 0.56 noise-rescue) **AND** the signal's `normalized_text` has ≥3 words AND ≥12 chars (`TOPIC_POPULATE_MIN_WORDS`/`TOPIC_POPULATE_MIN_TEXT_LEN`). **Content gate keys on NATURAL-LANGUAGE `normalized_text`, NOT the enriched `embed_text`** — a contentless structured stub (`engineer`/`users`/`events`) embeds near the dense data centroid and clears the cosine floor trivially, so geometry on it is noise. Structured signals therefore reach a topic ONLY via the stronger ENTITY receipt, never geometry-on-stubs (the key anti-hallucination fix). Every `HAS_TOPIC` edge stores `method`∈{cluster,entity,geometry}(+cosine `score`); one topic per signal; `member_count`=ACTUAL members. WRITE `kg_nodes`(`topic`|`umbrella`, centroid+keywords) · `kg_edges`(`HAS_TOPIC`,`SUBTOPIC_OF`,`ENTITY_TOPIC`). **Real result (full run):** ~33 topics / 5 umbrellas, **~29% coverage** (T=100% · H=99.5% · route-S ≈0% via geometry — structured records reach a topic only when they share a resolved ENTITY with a topiced signal; pure telemetry stays honestly untopiced), **0 contentless-stub attachments** (geometry 460→162 after the normalized_text gate; the ~318 stub edges `events`/`users`/`monitors`/`slos`… are gone; `Next Level · Bella Canvas` dropped 49→15 members), every geometry edge ≥0.55 with a stored score, live `atmos`=0. (Counts vary run-to-run: §1.4 semantic dedup on MPS is mildly nondeterministic → 2148–2182 survivors → slightly different cluster counts; each run is internally consistent.)

  **Structured-signal embedding enrichment (`brain/enrich.py` + `brain/stage2_embed.py`, 2026-05-31):** the lever that lets structured records reach topics at all. A route-S signal (Stripe charge, Amplitude event, GDrive file…) has near-empty `normalized_text`, so its raw embedding is meaningless and it can NEVER land in a topic by geometry (root cause of the old 0.1% S-coverage: 99.9% of S signals have <3 words of text). Fix: if `normalized_text` has <`ENRICH_TEXT_MIN_WORDS` (5) words, embed a readable sentence TEMPLATED from `structured_fields` instead — reusing the tested Lane-S field knowledge (`s_mapper.map_fields`) for clean typed values + a noise-filtered scalar supplement (e.g. `stripe charges. failed, 4900, acme.com, SAVE20 promo order`). Fully grounded (real field values, nothing invented); stored as `signal_clean.embed_text` (the receipt for what the vector means; surfaced in the graph node-detail + walkthrough). Narrative T/H text is embedded unchanged, and its §1.4 vector is reused (zero drift). **What it feeds (2026-05-31 follow-up):** enrichment improves the structured embeddings for ER blocking, dedup, and read-path semantic search — but it does NOT feed topic membership. The §4 geometry gate deliberately keys on `normalized_text`, not `embed_text`: a templated field-dump still embeds near the dense centroid and would clear the cosine floor as noise (exactly the 318 stub edges the gate fix removed). So structured records reach topics ONLY via shared-ENTITY grounding; pure telemetry stays honestly untopiced. A future `NEAR_TOPIC` weak-edge (rank-not-assert, §5) is the clean way to surface on-topic structured records without polluting `HAS_TOPIC` membership.

### 13d. Model stack (cached baseline + upgrades) — see §11 for the COST PRINCIPLE
- **Cached, zero-risk start:** GLiNER2 (NER+RE) · DeBERTa-MNLI + LettuceDetect (grounding) · EmbeddingGemma (ER blocking + similarity, reused) — all CPU/MPS.
- **Upgrades (load-test first):** MiniCheck / Vectara HHEM (grounding) · ReLiK (RE/linking) · contextual triple encoding.
- **LLM (Mistral-Small) only on the hard ~5%:** low-confidence triples, ambiguous ER pairs, topic naming. Never per-signal.

### 13e. Build order + prereqs
Prereq: **ArcadeDB up + load-test models.** Then: define vocab (13b) + create fresh tables (13a) → **2.T (NER→RE) first** (the foundation) → 2.S → 2.V → 2.ER (build carefully) → 3 KG write → verify on real data + fix per-integration quirks (like the jira/gdrive traps in dedup) → then §4 topics.

---

## Conventions / environment (for any coding in this repo)
- Brain pipeline runs in **system `python3`** (torch/EmbeddingGemma); chat server in `.venv`.
- Run a stage: `python3 -m brain.<stage>` (`--dry-run` / `--reset` supported). Full: `python3 -m brain.run_all`.
- ArcadeDB at `http://localhost:2480`, db `atmos`, root/playwithdata. SQL quirks: no `count(DISTINCT)`; UPSERT needs a unique index.
- Every stage: idempotent, `--reset`-able, provenance on every write, NEVER mutate `integration_raw` payloads.
- Study/report before large builds; wait for explicit go-ahead.
