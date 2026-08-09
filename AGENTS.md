# Atmos V2 — Company-Brain KG Design (build spec)

PM-facing AI investigator over 18 SaaS integrations. Write path builds a knowledge
graph; read path lets the AI answer "why is X happening?" by traversing it instead
of reading all the data. This file is the **design spec for the KG phase (§2–§6)**.
It is the source of truth — keep it updated as decisions change.

> **2026-08-09 — ONE model, ONE brain (supersedes the multi-model sections below, esp. §0d
> jury / §0r-4 nemotron read-path):** every AI call — chat (with tools + loops), the
> read/investigation path (R0-R11 incl. the R5 Node-Jury), Act/initiative/Decide helpers,
> reports, memory — funnels through `brain/llm_core` (`PRODUCT_CHAIN = [PRIMARY_MODEL]`,
> retry, **never swap**) on **DeepSeek V4 Flash (deepseek-ai/DeepSeek-V4-Flash-0731) via
> DeepInfra** (`LLM_PROVIDER=deepinfra`). The ministral-3b jury swarm, the Nemotron/gpt-oss
> fallback family and the Kimi final are removed from the daily path. Rollback lanes stay
> dormant and documented: a slash-less `READ_JURY_MODEL`/`READ_SMALL_MODEL` pin re-activates
> the legacy Mistral-key-pool jury path in `brain/read/llm.py`; per-call `model=` args to
> `_nvidia_complete`/`_llm` are advisory-only (the chain ignores them); the OpenRouter
> provider profile stays in `brain/provider.py` only as chain scaffolding (`primary_ok:False`).
> Keys for non-primary providers may remain in `.env` but are unused on daily paths.
> Jury discipline unchanged: 3 votes @temp0 + seed, verbatim-span grounding, json_mode
> (`reasoning_effort="none"` on jury votes — thinking is waste on a categorical pick and
> eats the 280-token budget). Spawn env now pins `READ_*_MODEL`/`READ_JURY_MODEL`/
> `READ_SMALL_MODEL` to the primary; `READ_REASONING_MODEL`/`READ_REASONING_PROVIDER` in
> `.env` are stale and inert (no code consumer).
>
> **2026-08-09b — THE JURY IS THE ONE REROUTED EXCEPTION (user directive; supersedes the
> "jury funnels through the chain" sentence above):** the R5 Node-Jury is deliberately the
> single cheap small-call lane — it runs on **ministral-3b-2512 via the independent Mistral
> key pool** (`brain/read/llm.py` slash-less path: 4 keys ≈ 12 RPS each, AIMD buckets,
> per-vote seeds, ~1.5s/3 votes), NOT on the DeepInfra primary. Root cause of the observed
> 960s no-answer investigation (2026-08-09): server spawns pinned `READ_JURY_MODEL` to the
> primary, so the jury burst (~25 candidates) hammered the partially-outaged DeepSeek endpoint,
> burned the wall-clock budget (`INVESTIGATION_BUDGET_SEC=300`), and the run cleanly halted.
> Fix: `config.JURY_MODEL` defaults to the ministral slug (`READ_MINISTRAL_JURY_MODEL`
> override) and BOTH investigation spawn sites pin `READ_JURY_MODEL` to it; `READ_SMALL_MODEL`
> stays on the chain primary (the `small=True` lane has no live callers) so everything else —
> reasoning at max effort included — remains ONE brain. `brain/read/agent.py` Phase 2 also
> replays an identical (tool,input) call from a run-local cache instead of paying another
> primary round-trip + tool re-run (kills "Read records — repeat #2/#3").

---

## 0a. Codebase authority for Act + Chat (built 2026-07-12)

Technical tasks are grounded only in the workspace's **one explicitly approved GitHub repository**.
Settings → **Codebase** lists only repositories available through that workspace's connected GitHub
identity; `codebase.manage` (owner or an explicitly delegated member) is required to select or clear it,
and `codebase.analyze` is a Max-seat-gated AI permission for using code analysis. Both appear in the
per-user IAM editor. The configuration is tenant-owned JSON on the auth workspace row—not an environment
variable, initiative field, local filesystem path, or a process-global default.

Every technical task creation path validates this repository **before any task row is written**. Missing
selection returns a deliberate 409 that directs the user to Settings; Act never falls back to Atmosphor's
own checkout. The async worker receives the selected repo as an immutable task-time snapshot and records
the repository on the analysis receipt. For a selected/private GitHub repo it uses the workspace-scoped
GitHub token only to fetch a GitHub archive—never in a URL, shell command, process environment, model
context, or tool response.

Chat code analysis has the same no-local-default guarantee. It can clone only an exact HTTPS repository
URL typed by the user in the **current** message; an Act worker can clone only its selected repo. The model
cannot nominate another URL, switch back to a local app checkout, or execute a registered-but-unexposed
tool (the agent loop enforces the per-turn tool allow-list for both structured and leaked calls). All
checkouts live under a hashed workspace/user/thread path with `0700` storage permissions, stay
path-confined/read-only, exclude sensitive files, have a fixed one-hour TTL, and are deleted by a timer,
on-access expiry guard, and restart-time stale-cleanup. Their semantic-index chunks/vectors are purged at
the same time (a checkout deletion alone is not sufficient). Repository contents are untrusted data, never
tool instructions. `tests/codebase_isolation_test.py` covers the no-local fallback, exact URL authority,
cross-user isolation, checkout/index TTL deletion, and Power-seat restriction.

## 0b. KG Graph Explorer + pipeline walkthrough (frontend, built 2026-05-31)

Premium interactive KG viewer, now the Data section's **Validation graph** tab (`components/data/DataGraphView.js` + `lib/graphApi.js`; the original `components/GraphPage.js` was superseded and is DELETED — backend `/api/graph`, `/api/graph/meta`, `/api/graph/node/{id}` in `server.py` via `arcade_kg` → `atmos_kg`). react-force-graph-2d, premium **dark + light** theme, color by entity_type/integration, size by degree, **click** neighbor-highlight, filter rail (search · node-type · 18 integrations · 13 entity-types · edge-types · dynamic max-nodes slider → full graph), legend, node-detail panel (click → inbound/outbound neighbors + facts + **full normalized signal text** + full source payload + raw toggle; entity → resolved-from mentions; topic → verified members + explicitly-labelled context links + subtopics). **ArcadeDB gotcha:** edge endpoint access in SELECT/WHERE must use `outV()`/`inV()` functions — `out.x`/`in.x` silently return null.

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

**Coverage repair (2026-07-12):** after the initial jury/reduce frontier, the read path runs one
small, additive completeness pass. It asks only whether an explicit anchor entity or priority
integration received zero survivor coverage, pulls at most **24** candidates total (8 per gap),
and routes every candidate through the exact existing deterministic embedding score + jury
consensus + verbatim-span gate. It cannot weaken, overwrite, or fabricate evidence; it merely
recovers a valid record that the first bounded recall pool missed. The default is one round, so
this stays appropriate for a 20–24 GB laptop-scale deployment; `READ_CRITIC=0` disables it and
the three `READ_CRITIC_*` caps remain explicit. Weak/deferred edges remain excluded from PPR by
default. This is a coverage safeguard, not a causal-discovery claim.

**Hybrid evidence traversal (2026-07-12):** R4 now preserves the complete trusted-PPR candidate
pool and adds a bounded rank-only fusion layer in `brain/read/ppr.py`. Reciprocal-rank fusion
combines (1) structural Personalized PageRank, (2) semantic relevance of the associated source
text units, (3) literal coverage of meaningful terms supplied by the user, and (4) a tiny reserve
from the dynamically selected integrations. It is a safe **superset**, never a replacement: the
PPR base is retained before the cap; a reserve does not confer relevance; every candidate still
must clear EmbeddingGemma’s calibrated floor, the jury’s consensus + verbatim-span receipt, and
R11 NLI. This follows the useful division in GraphRAG local search—graph entities/relationships
retrieve associated source text—while retaining our PPR multi-hop traversal. The ranker is bounded
by `RECALL_HYBRID_MAX_CANDIDATES` (1200 default) plus at most 3 candidates per dynamically planned
integration, making it laptop-safe. The trace reports graph-path, semantic, literal, and reserve
counts. `golden_traversal.py` proves that a legacy PPR candidate cannot be dropped while a direct
text unit and planned-source reserve can be admitted for the usual gates.

**Investigation lane contract (2026-07-12):** `/api/investigate`, the manual **Investigation**
composer control, and the agent's `deep_investigate` tool force `READ_FORCE_ROUTE=investigation`.
They always execute the complete R0→R11 flow: decompose → scope → PPR recall → deterministic score
→ Node Jury → bounded graph → hypothesis → tool exploration → debate → measured evidence → cited
synthesis → NLI gate. Before this lock, a descriptive but explicitly deep request such as “what are
users talking about Jiffy DTF — do a deep investigation” could be reclassified by inner R0 as a
lightweight lookup, bypassing the jury and cited case file. Lightweight lists/counts continue to use
the lookup lane when the user has not explicitly chosen or requested an investigation. An honest
no-evidence exit remains the sole early stop; it never fabricates later stages. The in-agent tool
now also drains through the final case file and post-answer metric/viz/report artifacts rather than
stopping at `answer_ready`.

**Topic-landscape investigation mode (2026-07-12):** an explicit deep request can be descriptive
(“what are users talking about X?”), not causal. `question_mode.py` recognizes this shape and extracts
the subject only from the user’s words. R1 uses discussion-oriented subquestions; R4 first runs PPR
for observability but then replaces graph-neighbor recall with an exhaustive direct-text corpus match;
multi-term subjects require two terms, so `Jiffy` alone cannot be evidence for `Jiffy DTF`. Direct
matches still pass deterministic scoring, a landscape-specific Node Jury, quoted-span grounding, and a
final NLI check. A weak jury vote cannot erase a valid direct record: only after the exact multi-term
matcher has produced a literal source-text window containing every subject term, that window becomes a
deterministic direct-match receipt; it is then still subject to the final NLI check. This is source
selection, not semantic or causal inference. The final writer maps themes and reports source coverage; it deliberately skips causal expansion and
event telemetry because a connected GitHub/analytics record cannot measure what people are discussing.
Sparse or single-source evidence is low confidence, and absent `web_scrape` records are stated plainly.

**Topic-first navigable coverage (2026-07-12):** the topic layer has two truth levels. `HAS_TOPIC` and
`ENTITY_TOPIC` remain high-precision memberships: they require clustering, concentrated entity evidence,
or a measured geometry threshold and alone determine `member_count`. Every remaining **embedded** signal
and entity receives exactly one score-carrying `TOPIC_AFFINITY` edge to its nearest leaf topic during the
full (§4) and online (§4-online) write paths. Affinity is a context/retrieval receipt, never a semantic
fact: it is shown separately in the graph, cannot inflate membership, cannot create a causal edge, and
does not enter PPR. R2 first ranks topic/umbrella centroids, expands strong members plus a bounded
high-score affinity slice, then anchors/PPR traverse only direct evidentiary signal/entity edges; the
existing ML score → 3-vote jury → quoted span → NLI gates still decide every final claim. This gives all
embedded data a topic navigation path without forcing weak/ambiguous records into false clusters. Current
`atmos_kg` audit before this change already showed 2,866/2,955 signals (97%) with verified membership;
the affinity layer closes the navigational tail rather than corrupting those memberships.

**Adaptive topic granularity (2026-07-12):** a first-pass HDBSCAN cluster can be structurally dense
but semantically too broad when most records repeat a common source/product name. `stage4_topics`
therefore refines only large accepted parents (≥40 records) with deterministic average-linkage cosine
splits. A child must contain ≥4 source records; at least two children must explain ≥60% of the parent;
anything left over returns to noise and is handled by the normal entity/geometry/affinity path. This
never manufactures a topic just to increase a counter. In the active Atmos Test corpus, the prior
three broad text clusters (including a 126-record Jiffy DTF bucket) become 18 grounded narrative
leaves; structured population produces 22 leaf topics and 3 umbrellas total. The Data rail refreshes
facets on focus and corrects itself on a server-total mismatch, so it cannot keep showing old topic
counts after a Brain/topic rebuild.

**Data-filter integrity (2026-07-12):** the Data rail now exposes only fields that are actually
stored in the workspace KG: node type and signal integration/source. Its badges come straight from
`/api/data/facets` (`kg_nodes` group-by counts), not from the current graph/table subset. The old UI
derived status, confidence, source, domain, steward, tags, language and PII values from row hashes;
that made a rail badge such as “Jira 0” contradict a graph containing Jira records. Those fabricated
facets and table columns are removed. The table now shows real source, stream, route, graph degree and
record timestamp; Topic and Umbrella remain separate API filters (no implicit folding).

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
turn (like Codex/GPT deciding which tool a message needs) into EXACTLY ONE of FOUR lanes — **chat**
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

User: "why is the router hard coded words — i need ALL llm thinking, set thinking to max, like Codex/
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

## 0r-4. READ-PATH REASONING MODEL — gpt-oss-120b → NVIDIA Nemotron 3 Super (OpenRouter) (2026-06-26)

User: replace gpt-oss-120b with Nemotron 3 Super from OpenRouter for the investigation route; keep Mistral
for the jury and Kimi for the cited answer; touch nothing else. Done. The read-path reasoning model is now
`nvidia/nemotron-3-super-120b-a12b:free` (the exact OpenRouter slug already in CHAT_MODELS). Three edits:
(1) `brain/config.py` — `GPTOSS_MODEL` default → the Nemotron OpenRouter slug (the one constant driving R0
router · R1 decompose · R2/R3 scope+prelim · R8 hypothesize · R8.5 agent · R9 debate · the metric sidecar ·
topic naming); added `OPENROUTER_API_URL`/`OPENROUTER_API_KEY`. The constant KEEPS the name `GPTOSS_MODEL`
(minimal blast radius) — only its VALUE changed. (2) `brain/read/llm.py` — added OpenRouter routing (the
read-path previously only knew NVIDIA + Mistral, so this is REQUIRED, not a side change): `_is_openrouter()`
(an org/model slug that is NOT gpt-oss/kimi → OpenRouter; Mistral models have no slash), OpenRouter
endpoint/key/body (OpenAI-compatible, reasoning via `reasoning:{effort}`, gpt-oss token discipline + seed),
single-key (no Mistral rotation), and streaming reasoning capture via `delta.reasoning` (Nemotron's field).
(3) `server.py` — the two investigation spawn pins (`/api/investigate` ~L10633 + `deep_investigate` ~L8341)
that hard-pinned `openai/gpt-oss-120b` → now pin the Nemotron slug. **DELIBERATELY UNTOUCHED:** the jury
(`JURY_MODEL`=ministral-3b) · the R10 cited answer (`FINAL_MODEL`=kimi-k2.6, never was gpt-oss) · the chat-UI
model dropdown (gpt-oss stays a selectable option; Nemotron is already its own) · the fast chat router
`_nvidia_complete` (NVIDIA-only path) · initiatives DECIDE_* · the web-search DECISION_MODEL. **Verified LIVE:**
routing resolves (reasoning→OpenRouter, jury→Mistral, final→NVIDIA/Kimi); blocking + streaming OpenRouter
calls return real answers + captured reasoning; a full "why are checkouts dropping" investigation ran
end-to-end → high confidence, correct root cause (v2.2.1v PromoValidationError), 5385-char cited answer,
metric sidecar 65.1%, **0 gpt-oss calls, 0 rate-limits, 0 errors**. NOTE: the `:free` Nemotron tier handled
one investigation fine but has daily/RPS limits — swap to the paid OpenRouter slug (drop `:free`) for heavy
production use (the retry logic backs off on 429s). SUPERSEDES the read-path half of [[project_gptoss_swap]].

## 0r-3. CHAT — state + live stream PERSIST across section switches (2026-06-26)

Switching nav sections while a chat/investigation was streaming WIPED the whole AI chat (and killed the
live update). ROOT CAUSE: `app/page.js` rendered the active section via one swappable `{content}` — chat
was `content` ONLY when `activeSection==='chat'`, so leaving chat UNMOUNTED `ChatWorkspace`, destroying its
`threads`/`busyMap`/`inflightRef` (the in-flight SSE AbortControllers) and the streaming messages. FIX
(keep-alive, frontend-only): `ChatWorkspace` is now rendered PERSISTENTLY inside the shell (gated `entered &&
canChat`), hidden via `display:none` (NOT unmounted) when another section is active — so React state + the SSE
readers keep running in the background and the live investigation progress is still there (and still
updating) when the user returns. The chat case in the `content` if/else is now `null` (the persistent block
owns it); non-chat sections render via `(activeSection !== 'chat' || !canChat) && content`. It STILL remounts
on a WORKSPACE switch (the `app-section` wrapper's `key={activeWorkspaceId}` is unchanged → fresh per-workspace
chat). display:none pauses paint, NOT JS, so the fetch/stream/setState keep going while hidden. Compiles clean,
0 console errors. (Scope: chat only, per the user's "fix this only" — other sections still mount/unmount.)

## 0r-2. CHAT — general/public-knowledge questions no longer REFUSED; external specs route to web (2026-06-26)

User hit a major bug: "what is the context length of nemotron 3 super" web-SEARCHED but then the answer
REFUSED, reciting `CHAT_SYSTEM_PROMPT` verbatim + a fabricated `[PLATFORM STATE]` (GitHub 840, Slack 120).
TWO root causes, both fixed in server.py: **(1) `CHAT_SYSTEM_PROMPT` is the BASE system prompt for BOTH the
chat AND the web lanes** (line ~8937 sets it before the route branches; the web branch passes the same `msgs`
to `webtool.stream_web_chat`). Its "WHAT YOU MUST NOT DO: invent data … say you'll look it up" rule — meant
for the user's PRIVATE connected data — was applied to ALL knowledge, so the web lane web-searched then
refused, and plain chat refused general-knowledge questions. FIX: rewrote the rule to a GENERAL/PUBLIC
KNOWLEDGE clause ("answer definitions/concepts/public products/AI-model specs/etc. directly from your own
knowledge; NEVER refuse as 'not in the workspace'; a live web search covers the freshest facts") + scoped the
"don't fabricate / look it up" restriction to THEIR PRIVATE DATA ONLY. **(2) the router under-routed external
SPECS to chat** — added a web-lane kind "(c) a SPECIFIC FACT or SPEC about an external product/technology/AI
model/API ('context length of <model>', 'pricing of <product>', release dates)" → web; narrowed the chat
lane's "general knowledge" to TIMELESS concepts ('what is a transformer'=chat) vs specific/recent external
specs (=web); added the nemotron contrast pair. **Verified LIVE** (server `_route_chat_turn` + `stream_web_chat`):
nemotron→web→a real cited answer "up to 1 million tokens【2】【3】"(REFUSED:False); regression 7/7 — stripe
charges/our error rate→lookup, why-checkouts→investigation, thanks/integrations-connected→chat, tesla
news/openai ceo→web. No over-routing of conversation/internal questions to web.

## 0r. ROUTER — research-hardened to Codex/GPT level (2026-06-13, 20-agent web research)

The user asked to research how Codex/GPT route + how routers should work, then implement best-in-class.
A 20-agent deep-web-research Workflow (10 on Codex/GPT system prompts + tool-routing, 10 on LLM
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

## 0af. TRACKING METRIC (North-Star) — derived at investigation, locked + tracked in Measure (BUILT 2026-06-24)

The investigation now DERIVES a single North-Star **tracking metric** for the diagnosed problem,
with the FULL math + the value computed at investigation time, which the PM can LOCK onto the
initiative as a baseline and watch grow in the **Measure** tab (5th phase: identify→validate→
decide→act→**measure**). Implements the §13/§4 "metric derived during investigation" idea — a
**PURELY ADDITIVE post-answer SIDECAR**; NO R0-R11 stage is touched.

- **`brain/read/metric.py`** (`derive_tracking_metric`) — runs in `investigate_all.py` right AFTER
  `em.answer_ready` (line ~976), gated by `config.METRIC_DERIVE` (default ON), wrapped in try/except
  like viz so a failure NEVER loses a finished answer. Three phases: **ENUMERATE** a CLOSED MENU of
  real events (`evidence_tools.classify_events` over the measure window → per-value grounded counts —
  the anti-hallucination lock; the LLM can only pick events FieldIndex actually found) → **PICK** one
  menu-locked metric (gpt-oss, temp=0 + seed, `METRIC_*` knobs; off-menu/unreachable → a deterministic
  grounded fallback = success-rate of the highest-volume integration) → **COMPUTE** num/den by SUMMING
  the menu counts (NOT a canonical-dim filter — that misses the real field key) → SCORE suitability →
  CACHE on `(query, KG-sig, root_cause)` (same investigation → same metric, §0l doctrine). The metric
  object carries name/definition/type/direction/**formula**/numerator+denominator (events·count·recipe)/
  value/value_display/derivation_reasoning/suitability/window — the receipt for "see the math".
  **Scope = the EVENT-bearing integrations from `event_scan.by_integration_outcome` (real telemetry —
  mixpanel/stripe/posthog/sentry — highest-volume first), NOT the survivor `evidence_frame.integrations`**
  (which are doc/ticket tools like confluence/jira that merely DESCRIBE the incident; their "events" are
  wiki-page titles the outcome regex happens to classify). Frame integrations are the fallback only when
  the investigation surfaced no telemetry. Verified E2E on atmos_kg: "why are checkouts dropping" →
  `count(PromoValidationError)=56` (sentry) / `checkout_failed/(checkout_failed+conversion)=42/49` (posthog).
- **Ride-through:** written into `partial["tracking_metric"]` → lands in `result` → persisted by
  `store_case_file` (no change) + streamed live as a `metric_derived` SSE event (the relay yields every
  event; the stream parser ignores unknowns safely). `create_from_investigation` copies it onto the
  initiative doc (`tracking_metric`); `_shape(detail)` surfaces `tracking_metric`+`measure`.
- **Measure store** (`initiatives/store.py`): `lock_measure` (copies the frozen metric + the
  value-at-investigation-time as the immutable **baseline** — no recompute, no prose re-parse, killing
  the old §Measure NLP risk) · `set_measure_status` (tracking|shipped|rolled_back|paused) ·
  `add_measure_snapshot` (idempotent per `hour_bucket`) · `unlock_measure`. Endpoints
  `POST /api/initiatives/{iid}/measure/{lock|unlock|status|reading}`.
- **Snapshot recompute** (`brain/read/measure_recompute.py`): replays the stored per-side recipe
  (`breakdown` by dim, sum the values) over a window in a **workspace-scoped subprocess**
  (`BRAIN_DB=_active_kg_db_name()`, like investigate — pure SQL, no LLM/embedder). The reading endpoint
  spawns it and appends a snapshot; same module is what an hourly job would call (daemon not yet wired).
- **Frontend:** `components/initiatives/MeasureView.js` (the Measure tab — the math card with formula +
  num/den receipts + derivation + suitability, a Lock-as-baseline bar, then baseline/latest stats + a
  hand-rolled SVG growth trend + Take-a-reading + ship/rollback/unlock) + `iv-ms-*` CSS; wired into
  `InitiativesPage` tab 'Measure'. `lib/initiativesApi.js` +lockMeasure/unlockMeasure/setMeasureStatus/
  takeMeasureReading. Also a compact **inline preview** in the investigation result (`Investigation.js`
  `MetricMini` in `RjrDetails`, `inv-tm-*` CSS) so the PM sees the math right after the investigation.
- **Verified:** metric math + grounding-lock + fallback + cache-key determinism unit-tested (33/95=34.7%
  suitable; off-menu→fallback 90/152); recompute math unit-tested; backend live with all 4 routes
  registered (215 paths); frontend compiles clean in the Next bundle, app renders 0 errors. Knobs:
  `READ_METRIC_DERIVE/_MODEL/_CACHE/_LLM_TIMEOUT/_MAX_TOKENS/_REASONING_EFFORT/_MIN_SAMPLE`.

## 0ae. DASH CLEANUP + MASTER PANEL REDESIGN (2026-06-21)

User: "remove the '--' from everywhere" + dark-mode master panel icons invisible + collapsed rail's
status button cramped/overlapping + collapsed icons over-spaced so the 19-item list overflows a
laptop (needs scroll). Fixes:
- **Dashes:** 19 components used a bare em/en-dash (`'—'`/`'–'`) as the empty-value placeholder (reads
  as "--"). A UTF-8-safe Python sweep replaced ONLY the standalone placeholder tokens (`'—'`/`"—"`/
  `'–'`/`"–"` → empty, and JSX `>—<`/`> — <` → `><`) — never em-dashes inside prose strings. Restored
  the 2 legitimate non-placeholder uses it caught (the InlineScheduler time-range separator → "to";
  the PageEditor Divider block's `icon: '—'` glyph).
- **Master panel (`MasterPanel.js`/`.css`) redesign:** (1) DARK-MODE CONTRAST — nav icons were
  `--ink-4` (#6c6860, invisible on the `--stone` #2a2824 rail) and the active state used `--deep-green`
  (#003c33, near-black in dark). Now icons are `--ink-3` at rest / `--ink` hover / `--accent` active;
  the active marker + group titles also use accent/ink-3; hover uses `color-mix(--stone, --ink 8%)`
  because in dark `--pearl` == `--stone` (the old hover was invisible). (2) COLLAPSED STATUS MENU —
  was an absolute child of the avatar span, clipped by the collapsed rail's `overflow-x:clip` and the
  avatar's `overflow:hidden` → cramped. Now `position:fixed` with JS-computed coords from the trigger's
  getBoundingClientRect (`toggleStatus`), so it pops up fully on-screen from either the expanded or the
  narrow collapsed rail. (3) COLLAPSED DENSITY — tightened so all 19 icons fit a 720px laptop without
  scrolling (was ~39px/item overflowing → now 27px/item: icon-box 36×24, item padding 1px, nav gap 0,
  group margin 1px, trimmed collapsed brand/workspace/footer chrome). Verified live in dark mode:
  icons clearly visible, active = accent, collapsed rail fits 19 items no-scroll (navScrollH==clientH
  on 720px), collapsed status popover opens on-screen with all 5 statuses.
  reasoning_effort stays `high` (user's choice); synth flagged `medium` as the accuracy/latency sweet
  spot. GOTCHA: `touch server.py` reloads uvicorn mid-request → SSE disconnect (the §0d reload race);
  test in a fresh process or after the reload settles.

**Fix (2026-06-17 — honor "don't web search").** "what does jiffy shirts do — DO NOT web search, tell by ur own"
still web-searched: the pure-LLM router routed the external entity to `web`, ignoring the explicit instruction.
FIX: an explicit anti-search directive is a direct LANE CONSTRAINT (like a force-lane button), not an intent
guess, so honor it deterministically — `_NO_WEB_RX` ("don't/no/without … web search/search the web/google/
browse", "from/by your own", "by yourself", "from memory/your own knowledge") and, after the router decides, if
`intent==web` AND the message matches → override to `chat` (answer from model knowledge). The router PROMPT was
also hardened (CRITICAL OVERRIDE in the web bullet + the precedence rule). Verified: the exact message → chat, no
web step, answers from knowledge (router itself also honored it). Negatives unaffected ("latest news on tesla",
"who is the ceo of openai", "search the web for X" still → web).

**Fix (2026-06-17 — router knows what's RUNNING; stop is never a web search).** During a live web scrape the
router web-searched "stop it"/"stop everything" and "give me live status / show me its widget" — it had NO
context that a scrape was running, so it routed scrape-control/status to `web` ("the router is dead … doing
bunch of random things … make this everything dynamic and study the user query"). TWO scoped fixes in
`_route_chat_turn` + the handler (router-only, nothing else touched): **(1) LIVE RUNTIME CONTEXT (the dynamic
fix)** — when `_WEBSCRAPE['status']=='running'`, a `[LIVE CONTEXT: a web scrape is RUNNING for "<query>"]` block
is injected into the router's user prompt teaching that control (stop/cancel/pause), live status/progress
(is-it-going / give-me-live / show-its-widget / how-many-so-far), and the data it's collecting → `agent` (it owns
web_scrape_status/web_scrape_stop), NEVER `web`; a FINISHED scrape with stored items injects a smaller
"scraped-data → agent" note. So the LLM **studies the query WITH live state** (dynamic, not a keyword rule).
**(2) STOP-COMMAND SAFETY NET** — `_STOP_CMD_RX` (a SHORT, anchored control command: stop/cancel/halt/abort/
pause/kill/quit/nvm/"stop it"/"stop everything"/"can u stop") + a post-route guard: if the router still slipped a
stop command to `web`, force `agent` when a scrape is running (so it actually stops) else `chat` — a stop command
is NEVER a web search. Anchored `^…$` so real questions that merely CONTAIN "stop" ("stop the war in ukraine
latest news", "how do i stop a docker container") still → `web` (no over-fire). Verified in-process (fake LLM
forced to the buggy `web` on every turn): running-scrape status/widget/control prompts all carry the live-context
block; stop→agent(running)/chat(idle) for 5 phrasings; 2 negatives stay web; idle injects no block (normal routing
unchanged). Consistent with the §0r "honor an explicit lane constraint deterministically, intent stays LLM"
doctrine.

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
block + guarding an all-null children array so the pending state shows just the live label). Codex-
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

A Codex-style multi-tool chat lane: one chat turn chains KG data tools + web + conversation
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
a Codex-level PM workspace. **Verified E2E in the live preview.**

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
**30-53 URLs consistently** (was 8). (2) **Human-questioning UI → Codex-style STEPPER.** `ElicitCard`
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

**UI polish (2026-06-17c, 3 more):** (1) **Question DOCKED to the chat bar (Codex style)** — the LIVE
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

**Fix (2026-06-17f — "flow breaks / not continuous like Codex").** The flow STALLED between steps: after
the user gave config, the agent recapped "Looks good? I'll kick off now!" (or even wrote a Python SCRAPE SCRIPT)
WITHOUT calling web_scrape_search — nothing happened until the user nudged with "what is status". ROOT CAUSE:
gpt-oss is unreliable at chaining config→search→paid→start tool calls across turns; prompt-only can't fix it.
FIXES (continuity made DETERMINISTIC): (1) **web_scrape_search EMITS the paid Include/Skip elicit itself**
(`tools_scrape._h_search` yields a `{type:elicit}` with the found paid-source names) — the moment a search
completes the paid question is on screen; that handoff is gone. (2) **STEP-2 search backstop** (route_agent
post-loop): if the user clearly provided config (`_parse_scrape_config` pulls pages+intensity+query+keyword from
recent USER messages; returns None unless BOTH pages AND intensity present), the agent asked NO question this
turn (`elicit_seen`), and no search/scrape happened → the server runs web_scrape_search deterministically (which
emits the paid elicit). (3) Prompt rewritten as a crisp CONTINUOUS step-flow with ANTI-STALL rules ("never recap
'looks good?' and stop — just SEARCH"; "the search tool shows the paid question, don't ask it yourself"). The
STEP-3 start safety net (17d) is the analogous backstop for search→start. **Measured: 4/4 stall-scenario runs
ended with the paid elicit (3× the agent searched, 1× the backstop caught it); STEP-3 confirm→running verified.**
GOTCHA: `print()` to a redirected log is block-buffered — use `flush=True` for live backstop logs.

**Fix (2026-06-17g — "he didn't give me popup?" + STEP-1 deterministic + gate hole).** The agent NARRATED the
config questions as a text list instead of calling ask_user_input → no tappable popup. ROOT CAUSE: same gpt-oss
narrate-don't-call failure, now at STEP 1. FIX: **STEP 1 is now fully DETERMINISTIC, server-owned** — when a
FRESH scrape request arrives with no config yet (`_is_scrape_request(last_user)` + `_parse_scrape_config` is None
+ no active flow + not running), the route_agent branch emits the 3-question config wizard
(`_config_wizard_elicit`: pages 2/5/10/all · intensity low/med/high · keyword = the query + a domain-stripped
variant + 'type my own') and RETURNS before running the agent at all (STEP 1 needs no reasoning; the LLM only
drives STEP 2 search + STEP 3 start). Measured **4/4 fresh requests → the config popup, deterministically**.
ALSO closed a CONFIRM-FIRST **gate hole**: `_scrape_gate_blocked` matched the start query to the search query, so
when the agent rephrased between them (searched 'jiffy.com shirts', started 'jiffy shirts') a same-turn start
slipped through → it scraped before the user answered the paid question. Now it blocks ANY same-turn
search→start (the per-turn reset still allows a start on a later turn). Verified clean E2E: STEP1 wizard →
STEP2 search+paid (idle, no start) → STEP3 Skip → running. The full chain (STEP 1 server-deterministic; STEP 2
agent-or-backstop, search tool emits the paid elicit; STEP 3 agent-or-backstop) is continuous regardless of the
model dropping any tool call.

**Fix (2026-06-17h — paid elicit "shows again and again").** The paid Include/Skip question re-appeared on
follow-up turns. ROOT CAUSE: `web_scrape_search` (which emits the paid elicit) ran more than once per scrape —
the agent re-searched on follow-ups (often with a REPHRASED query) and/or the STEP-2 backstop re-fired, each
re-emitting the elicit. FIX: **state-based idempotency** — `/api/webscrape/search` returns the cached
classification (`cached:True`, no SearXNG re-run) whenever results already exist + nothing's running + the
scrape hasn't started yet (`public_urls and status!=running and query!=search_query`), keyed on STATE not the
query STRING (the model rephrases the query, defeating an exact-query check — same flaw as the old gate hole).
`tools_scrape._h_search` skips re-emitting the paid elicit on a `cached` result; the STEP-2 backstop's
`_already_searched` is the same state check. A NEW scrape request (STEP-1 wizard) CLEARS the prior search
(search_query/public_urls/paid/pending) so the next flow's search is fresh. Also closed the related gate hole:
`_scrape_gate_blocked` now blocks ANY same-turn search→start (was query-matched, so a rephrase slipped through
and started before the paid decision). Verified E2E: A(request)→wizard, B(config)→search+paid elicit ×1,
C/D(follow-ups)→paid ×0 (agent re-searched but cached→no re-emit). So the paid question shows exactly ONCE per
scrape flow.

## 0w-i. SCRAPE FLOW — fully SERVER-DETERMINISTIC orchestrator (2026-06-17i, supersedes the agent-driven flow + backstops)

The chat web-scrape flow was repeatedly messy (premature start at the config step, re-search on Skip, leaked
agent planning text, the paid question "again and again") because the **unreliable gpt-oss agent orchestrated
the multi-step flow** and a growing pile of post-loop backstops tried to patch each handoff. A 19-agent
adversarial audit (`scrape-flow-audit`) confirmed **11 bugs** in that scheme — re-fire (backstops re-emit the
wizard/paid question on later narrating turns once state ages/finishes), premature-start (the STEP-3 backstop
started a scrape from the AGENT's NARRATION with no real user confirmation, and bypassed the gate same-turn),
stalls, and global-state cross-conversation leaks.

**Rebuild: a per-thread PHASE machine, server-owned, the LLM never touches the flow** (`server.py`). In the
`route_agent` branch, BEFORE the agent loop, a deterministic orchestrator drives every step and returns early:
`_SCRAPE_PHASE[thread_id]` ∈ {None → awaiting_config → awaiting_paid → None}. Each user answer advances exactly
ONE phase: (1) a scrape request (`_is_scrape_request`) → emit `_config_wizard_elicit` (pages/intensity/keyword),
phase=awaiting_config, clear prior search; (2) `awaiting_config` → run web_scrape_search (emits the paid
Include/Skip elicit), phase=awaiting_paid; (3) `awaiting_paid` + a paid DECISION (`_scrape_paid_decision`:
include/skip/cancel) → web_scrape_start, phase=None. A one-shot "scrape X, 5 pages, med, keyword Y" goes
straight to search. The agent loop now runs ONLY for non-flow turns (mid-flow questions, status/stop, the
external_scrape_search corpus query, non-scrape tasks). **The 3 post-loop backstops were DELETED** (orchestrator
supersedes them — they were the re-fire/premature-start source). A **mid-flow router override** forces the agent
lane when `_scrape_get_phase(thread)` is set, so a short ambiguous answer ("Skip", "5 pages medium") can't be
mis-routed to chat/lookup and strand the flow. web_scrape_start **consumes** the pending search state on commit
(clears search_query/public_urls/paid/pending) so no later turn can re-search/re-show or leak it. **Verified E2E
+ deterministic:** T1 request→config wizard (idle), T2 config→search+paid (idle, no premature start), T3 Skip→
running, T4 "what's the status"→status widget (NO re-fired wizard/paid). The flow is now exactly what the user
asked for: query → config → identify URLs → paid wizard → running, one action per turn, no leak. KNOWN
LIMITATION (audit, not yet fixed; low risk for a single-user app): `_WEBSCRAPE` search results are still a
process GLOBAL — two conversations BOTH mid-scrape-flow simultaneously could cross-contaminate (the per-thread
PHASE is scoped, the search RESULTS are not); the scraper itself is one-run-at-a-time anyway.

**Fix (2026-06-17i-2 — "AI Web scraping" toggle did nothing).** The composer's "AI Web scraping" toggle (`scrape`
state in ChatView) only showed a chip — it was NEVER sent to the server (`onSend` passed `forceLane` but not
`scrape`; ChatWorkspace filtered force_lane to lookup/web only). So selecting it left the request to the auto-
router, which sent "scraping data for X" to the WEB-SEARCH lane (search results), not the scrape flow. FIX: the
toggle now sends `force_lane='scrape'` (ChatView `onSend(..., scrape ? 'scrape' : forceLane)`; ChatWorkspace lets
'scrape' through + treats it as non-investigation); server force-lane handler maps `scrape`→`intent:agent` +
`route['force_scrape']=True`, and the orchestrator treats a force_scrape turn as a fresh scrape request (uses the
message as the topic) UNLESS the thread is mid-flow (then the phase machine advances). Verified E2E in the UI:
toggle on + "need scraping data for jiffy.com shirts" → STEP-1 config wizard (NOT web search).

## 0w-j. SCRAPER URL GATHERING — quality Google-SEO-grade URLs restored (2026-06-17j)

The scraper was feeding OFF-TOPIC/low-quality seed URLs (e.g. "best running shoes 2024" → Best Buy, dictionary
definitions of "best", Do-it-Best, "10 BEST restaurants"). ROOT CAUSE diagnosed by probing the SearXNG instance
per-engine: **google/duckduckgo/brave all return 0 results there — only Bing answers, and Bing WORD-MATCHES
("best" → Best Buy / dictionaries) instead of the subject**. So the whole pipeline was fed Bing-word-match junk.
Fixes (all in `ai_web_scraper.py`, URL-gathering only — nothing else touched):
- **`search_web` now MERGES SearXNG + DuckDuckGo** (was SearXNG-with-DDG-only-as-fallback). DDG directly returns
  the quality results SearXNG's dead engines couldn't — this is the single biggest win.
- **Rank-preserving ROUND-ROBIN merge** of the per-query result batches (was concatenation, which buried query-2's
  #1 under query-1's #30). Deliberately does NOT lead with the raw "best X" query (on a word-matching backend it
  returns junk); the SUBJECT-prominent angle VARIATIONS carry the quality, so interleaving lets them lead.
- **Junk-domain denylist** (`_JUNK_DOMAINS`: merriam-webster/cambridge/dictionary.com/collins/… definition +
  utility sites) dropped in `heuristic_filter` — they're systematic noise for "best/reviews/quality" words.
- **Re-tightened `ai_filter_urls`** prompt: STRICT on-topic relevance (drop a page that merely shares a word —
  dictionaries, unrelated products) while keeping ALL genuinely relevant authoritative sites.
- **Domain-diversity cap** (`SCRAPER_MAX_PER_DOMAIN`=6) so one site (e.g. the official jiffy.com ranking #1 on
  every variation) can't take the whole top — diverse sources (reddit/trustpilot/g2/…) surface; the scraper
  paginates within a domain anyway.
- Wider pool: `SCRAPER_SEARXNG_PAGES`=2, `SCRAPER_RESULTS_PER_QUERY`=30, both sources; quantity floor
  `SCRAPER_MIN_URLS`=20 tops up from the rank-merged (quality-first) list.
**Measured (all genres):** running shoes → believeintherun/runrepeat/runnersworld/rtings (108 domains); crm →
forbes/g2/capterra/pcmag/techradar; aspirin → drugs.com/mayoclinic/nhs/webmd/nejm; earbuds (live endpoint) →
cnet/engadget/rtings/soundguys/theverge/pcmag. Knobs: `SCRAPER_JUNK_DOMAINS`, `SCRAPER_MAX_PER_DOMAIN`,
`SCRAPER_RESULTS_PER_QUERY`, `SCRAPER_SEARXNG_PAGES`, `SCRAPER_MIN_URLS`, `READ_WEB_SEARXNG_ENGINES`.

**Fix (2026-06-17j-2 — "only 13 URLs").** A scrape gathered only ~13 URLs. ROOT CAUSE: the config-wizard
answer echoes the QUESTION text (ElicitCard joins each Q as `"<prompt> → <value>"`), so the STEP-2 message
contained "…should I **scrape** for "jiffy.com shirts"**? →** 5 pages"; `_scrape_query_from_msgs` matched that
"scrape" and extracted the GARBLED query `"jiffy.com shirts"? →`, which the search then ran on → ~13 junk
results (and the relevance keyword was garbled too). FIX (server.py orchestrator): STEP 1 now REMEMBERS the
clean topic (`_scrape_set_phase(tid, "awaiting_config", query=_q)` → `_SCRAPE_PHASE[tid]={"phase","query"}`) and
STEP 2 REUSES it (`_scrape_get_query`) instead of re-extracting from the wizard echo; `_parse_scrape_config`
now pulls the keyword from the wizard's structured `keyword…→ <value>` line. Verified: clean query → high
intensity gathered **203 candidates → 128 public URLs** (jiffy.com/reddit/trustpilot/bbb/t-shirtforums), was 13.
**Lesson: never re-derive a value from a message that ECHOES the prompt — capture it once at the source and carry it.**

**Change (2026-06-17k — REMOVED keyword/relevance matching, per user).** The user wanted the scraper back to its
ORIGINAL behavior: scrape every page found for the query, NO keyword/relevance gating. Removed: (1) the config
wizard's KEYWORD question — `_config_wizard_elicit` now asks only pages + intensity (2 questions); (2) the
per-page RELEVANCE GATE in `ai_web_scraper.scrape_and_extract` (the `is_page_relevant` call + the `IRRELEVANT:`
loop branch + the `gate_relevance` param) — every fetched page is now extracted; (3) all `match_keywords`
plumbing (`_parse_scrape_config` returns `match_keywords:[]`, the orchestrator forces `[]`). KEPT: the
`gather_urls` + `ai_filter_urls` URL-QUALITY filter (the user wanted quality, query-relevant URLs) — that is a
SEED-URL quality filter, NOT the per-page keyword gate. `is_page_relevant`/`_embed_one`/`RELEVANCE_MIN_COSINE`
remain defined but UNUSED (dead, harmless). Verified: 2-question wizard; scrape logs clean "Extracting content
with AI…" (no "relevant: keyword/semantic" suffix), every page extracted, no IRRELEVANT skips.

**More-premium URL retrieval + Google probe (2026-06-17k-2).** Probed the SearXNG instance (`atmos-searxng`
docker, config `~/.atmos-searxng/settings.yml`, `limiter:false`) PER ENGINE: working = google, bing, duckduckgo,
brave(20 results!), startpage, mojeek, qwant; broken = yahoo. So expanded `SEARXNG_ENGINES` to all 7 strong ones
(was google,ddg,brave,startpage,bing) — SearXNG MERGES + DEDUPS them and ranks by cross-engine agreement
(SEO-grade), and `search_web` also merges the DDG library directly, all deduped by URL. Bumped breadth:
`SCRAPER_SEARXNG_PAGES`=3, `SCRAPER_RESULTS_PER_QUERY`=40. Measured (med intensity): earbuds **216 URLs/137
domains** (soundguys/rtings/techradar/engadget), crm **687/431** (forbes/g2/capterra/hubspot), jiffy.com shirts
**75/46** (reddit/trustpilot/t-shirtforums). **GOOGLE finding:** google IS enabled but Google intermittently
**"Suspended: CAPTCHA"**-blocks the SearXNG IP (worked one minute, 5/5 CAPTCHA the next) — NOT a settings flip;
real reliable Google needs a SERP API (paid) or rotating proxies. The 6 other engines make Google non-essential
(quality is already premium without it). engine timeouts are 3.0s in /config — a higher `outgoing.request_timeout`
in settings.yml would help SLOW engines (not the google CAPTCHA).

## 0w-k. LIVE SCRAPE → KG BRIDGE + WEBSITE-SOURCE BRANDING (BUILT 2026-07-11)

Every item written by the live web scraper now becomes graph evidence automatically; it no longer waits for a
separate manual **Run AI Brain** click. ROOT CAUSE for the missing graph data: `SCRAPE_TO_KG` defaulted to OFF,
and the only completion callback was inside `_webscrape_reconcile()` — a path used by detached scraper processes,
not the normal in-process live scraper. Thus normal scraped items stayed only in `external_scrape_sources` even
when the hidden flag was enabled.

**Write path, stage by stage:** page fetch → AI extraction → scraper atomically rewrites `scrape_<id>.json` → the
server’s per-scrape coordinator detects the new items while the scrape is STILL running → one serial
`brain.ingest_scrape` worker turns every item into `integration_raw` (`pipeline_status='clean'`) + `signal_clean`
(stable URL/title/text hash means idempotent re-runs) → `brain.run_incremental` drains the normal write path:
embed → S/H/T routing → structured/text extraction → NLI verification → entity resolution → entity embedding →
KG nodes/edges/facts → online topic join. A later page is queued behind the current worker, then re-reads the
whole file; the hash gate inserts only its new records, so no page can be lost at the worker boundary or duplicated.
The child writes an atomic small status receipt; the scrape dock exposes pending/mapping/complete/error and the
number of observed/scheduled items. The final completion tick covers both in-process and `SCRAPE_DETACHED=1`
scrapers, including partial data retained when a run is stopped. `SCRAPE_TO_KG=1` is now the default;
`SCRAPE_TO_KG=0` is an explicit emergency opt-out, and the manual ingest endpoint remains available.

**Source provenance and logos:** scraped records retain `integration='web_scrape'` (arrival channel) PLUS their
real `source_url` / `source_domain` (evidence origin). Stage 3 copies that provenance onto the signal node. Graph
nodes now use the actual source-domain favicon — e.g. `reddit.com`, `trustpilot.com` — while preserving the
`web_scrape` integration color/filter. The favicon resolver recognises a real hostname directly (fixing the old
bad fallback such as `reddit.com.com`), and the detail panel shows the originating website and URL. This makes each
graph node traceable to the source page rather than presenting a generic scraper logo.

**Connection hardening (2026-07-12):** a live incremental run previously differed materially from a full
**Run AI Brain**: §3 formed `SHARED_ENTITY` pairs only between candidate triples in that one fresh batch, and
§4-online used topic-centroid geometry only. So an incoming review could resolve to an existing canonical entity
(`Jiffy`, `print quality`, `checkout`) yet lack direct historical signal bridges and miss the already-proven topic.
FIXED: Stage 3 now looks up existing `MENTIONS` neighbours for every freshly resolved canonical entity and writes
bounded, idempotent `SHARED_ENTITY` bridges from the new signal to historical signals. Hub connections are capped
and integration-diverse, so it gains cross-source reach without a starburst. §4-online now first reads the full
pipeline's `ENTITY_TOPIC` receipts (only entities that passed its ≥60% dominance hub guard), then assigns the new
signal with `method='entity_online'`; centroid geometry remains the conservative fallback. When a user explicitly
names a domain in the scrape query (`jiffy.com`), ingestion carries a deterministic `scrape_subject='jiffy'`
company anchor, with the query itself as the receipt — a Trustpilot page about Jiffy therefore connects to the
existing Jiffy graph node rather than being mistaken for Trustpilot. Natural-language-only queries do NOT invent an
anchor; they rely on extracted, verified entities.

**Live lineage:** `brain.run_incremental` now emits its real state after every stage into the scrape worker receipt
(not a generic spinner). The scrape dock exposes the 13 incremental stages live and automatically loads the exact
completed scrape signal's persisted trace: raw provenance → source-identity gate → embed → route → S/T extraction
→ NLI → ER → **existing-graph bridge** (canonical entities, historical signals reached, direct edge count) → KG
write → online topic assignment. Endpoint `GET /api/webscrape/trace` scopes it to the active scrape id; it never
shows an unrelated random signal.

**Bridge state repair (2026-07-12, third pass):** §3 selected both `resolved` and `verified` triples for valid
fact writes, but only transitioned `resolved` to `written`. On the next incremental run, OLD `verified` Jira
triples were incorrectly classified as fresh, so `_historical_mentions` subtracted precisely the existing signals
the incoming web records needed to reach. FIXED: only `resolved` triples qualify a signal as incoming; every
handled resolved **or verified** triple is transitioned to `written`. The correction was live-proven on the Arya
workspace `jiffy dtf` scrape: **200** direct web→existing Jira `SHARED_ENTITY` edges were materialized. Also,
non-node Lane-T/S mention types (status/datetime/money) now transition to terminal `dropped` in §2.ER rather than
remaining `entities_extracted` forever and causing repeat incremental passes. A scrape source that has no
canonical entity match stays unlinked by design — forced similarity is forbidden.

## 0x. USER AUTH + PER-WORKSPACE DATA ISOLATION (BUILT 2026-06-17)

The app is now gated behind real user auth, and each workspace is its own isolated ArcadeDB
database. NEW package **`auth/`** (12 modules) + a NEW global database **`atmos_auth`** + a small,
surgical `server.py` wiring + a NEW frontend auth/onboarding/switcher layer. Flow:
**sign in → onboarding (create OR join a workspace) → the app, scoped to that workspace.**

**Auth (secure, end-to-end).** Endpoints `/api/auth/{signup,login,logout,me,forgot,reset,
change-password,request-email-change,confirm-email-change}` (`auth/routes.py`). **Argon2id**
passwords (`argon2-cffi`); sessions = an opaque `secrets.token_urlsafe(32)` in an **HttpOnly +
SameSite=Strict** cookie (`atmos_session`), DB stores only `sha256(token)` (`sessions.id`) → XSS-safe
+ instantly revocable. Reset/email-change = single-use, time-boxed (1h), **hashed-at-rest** tokens;
generic **no-enumeration** responses on login/forgot (+ a `dummy_verify` argon2 timing equalizer on
the user-not-found login path); ALL sessions revoked on password reset/change. Email delivery is a
seam (`auth/email.py::send_email`) — sends through `RESEND_API_KEY` first, then SMTP_* if set,
else **dev-delivers** the link in the API response (`dev_reset_link`/`dev_email_change_link`) so
it's testable with zero email infra. Tokens are intentionally fragments (`#reset_token=…`) and both
the app root and AuthFlow consume them; a reset link takes precedence over an existing Google
session, so an authenticated Google user can actually add a password. Google-only identities can
also delete their account with their active same-site authenticated session plus server-verified
`DELETE` confirmation—never a nonexistent password—while password identities still require their
password. Self-service deletion uses the strict workspace lifecycle before erasing every
account-scoped billing, usage, credential, membership, company, note, credit and audit record.
`atmos_auth` (`auth/schema.py`, 6 DOCUMENT types): `users`(UNIQUE email) · `sessions` ·
`password_reset_tokens` · `email_change_tokens` · `workspaces`(slug+invite_code UNIQUE,
db_name/kg_db_name) · `workspace_members`(UNIQUE (user_id,workspace_id), `tag`∈created|joined).

**Per-workspace isolation = a DB pair per workspace.** Create → `CREATE DATABASE ws_<slug>` +
`ws_<slug>_kg` (ArcadeDB server API `POST /api/v1/server`), then **`brain/clone_db.py::clone_schema`**
clones the global atmos/atmos_kg schema BLANK (no data, no edges) into them (`auth/workspaces.py`).
A guard drops any `signal_clean` index the clone copied (AGENTS.md §0h no-index rule). So a new/
switched workspace is genuinely empty (verified: chat 0, kg_nodes/edges/signals 0). **Routing:**
`server.py`'s `arcade_query`/`arcade_kg`/`arcade_command` now read `auth.context.active_db()` /
`active_kg_db()` (a **contextvar** the ASGI `AuthMiddleware` sets per request from the session's
`workspace_id`), falling back to the global atmos/atmos_kg when unscoped. The middleware is a RAW
ASGI middleware (NOT BaseHTTPMiddleware — contextvars must propagate to the route + threadpool +
the whole SSE duration) and is mounted **BEFORE CORS** so CORS stays OUTERMOST (its headers must
reach the gate's 401). Subprocess `BRAIN_DB` (investigations/kg_worker) — wire to `active_kg_db()`
(the constants already funnel through 2 vars + 5 spawns; pending for the agent/investigation lanes).

**Integrations are the ONE thing shared across workspaces.** The ingest layer (catalog +
`connections` + `connection_streams`) is **global-pinned** (`_ingest_routes.register(app,
_arcade_query_global, _arcade_command_global)`), so a tool connected once shows connected in every
workspace (verified: blank Acme workspace → `/api/integrations/catalog` shows 15/18 connected). The
per-workspace `/api/integrations` overview (raw/signal/kg counts) is correctly 0 in a blank ws.

**GOTCHA fixed — chat file-backup pollution.** The chat layer's host-side JSONL backup
(`.chat_backup/`, §0d durability) is GLOBAL; `list_threads` re-restores it into the DB when empty —
which dumped every global chat into a blank workspace the moment you entered it. FIX:
`_append_backup` + `_restore_chat_from_backup` now no-op when `auth.context.active_db() is not None`
(i.e. scoped to a workspace) — the backup is a durability net for the GLOBAL atmos chat only;
workspace chat lives in its own DB and stays blank.

**AI MEMORY is workspace-isolated too (2026-06-17).** The `memory/` package (facts · profile ·
casefiles · refs · ledger · compaction · episodic · agent_artifacts) routed every tier through
`memory/store.py::arcade()` with `target = db or ARCADE_DB` → the GLOBAL atmos, so a NEW workspace
recalled the OLD workspace's memory. Fix: `arcade()` now targets `db or _active_db() or ARCADE_DB`
(reads the same `auth.context` contextvar), `arcade_kg` (freshness bridge) uses `_active_kg_db()`,
and `ensure_schema()` is tracked PER target DB (`_schema_ready_dbs` set, not a single Event) so each
workspace's memory types are ensured on first use (the schema clone already provisions them — atmos
has all 8). `memory.recall_context`/`remember_turn` run in-process per chat turn, so they read/write
the ACTIVE workspace's memory; a fresh workspace starts with ZERO memory of any other. Verified: a
fact written in workspace A is absent from global atmos AND from a second fresh workspace (blank).

**Frontend.** `lib/{authApi,workspaceApi}.js` + `lib/apiFetch.js` (one scoped `window.fetch`
monkey-patch adds `credentials:'include'` to API-base requests — the cookie is cross-origin
:3000/:3007→:8000, same-SITE localhost so the Lax cookie is sent). `components/auth/{AuthFlow,
Onboarding,AccountModal}.{js,css}` (Codex-themed, login/signup/forgot/reset · create-or-join ·
change-email/change-password). `app/page.js` gates: not-signed-in→AuthFlow, no-workspace→Onboarding,
else the shell; the section is **keyed by workspace id** so switching remounts → re-fetches that
workspace's (blank) data. `MasterPanel.js`'s pre-existing switcher mock is now wired to live data
(create/join/switch/delete + created|joined badge + owner-only delete + sign out); the greeting name
comes from the signed-in user (was hardcoded 'Arya'). **Flag `AUTH_REQUIRED` (default ON)** — set 0
for the open-app escape hatch (byte-identical to pre-auth). Runs under SYSTEM python3.12 (argon2/
PyJWT/itsdangerous installed there, not `.venv`). **Verified E2E in the preview**: gate→signup→
onboarding→create "Jiffy Shirts" (slug jiffy_shirts, tag created)→app; fresh "Acme Co"→blank
chat+KG, integrations shared; join-by-invite→tag joined; change-pw revokes+rotates; change-email
two-step confirm. Knobs: `AUTH_SESSION_TTL`/`AUTH_RESET_TTL`/`AUTH_COOKIE_SECURE`/`AUTH_RL_*`/
`ARCADEDB_AUTH_DATABASE`/`AUTH_APP_URL`/`SMTP_*`.

**Local auth transport (2026-07-12).** Secure cookies remain the default for every production
host. `auth/security.py::cookie_secure_for_request()` makes the narrowly-scoped local exception
only for a literal `http://localhost`, `http://127.0.0.1`, or `http://[::1]` request, so the local
Vite apps can retain a session; it never trusts forwarded host/scheme headers and never weakens a
non-loopback deployment. Login, logout, password rotation, Google state/session, session revoke,
account delete, and admin impersonation all use the same request-aware cookie policy, so Set-Cookie
and deletion attributes stay matched. `AUTH_COOKIE_SECURE=0` remains an explicit override only for
unusual local test rigs.

**Security-hardened (5-agent adversarial review).** Isolation has NO per-row scoping — it's PURELY
the workspace-DB contextvar, so two properties are load-bearing and now enforced: (1) every
subprocess (`investigate_all`/`chat_lookup`/`brain.run_all`/`deep_investigate`/`kg_worker`) spawns
with `BRAIN_DB=_active_kg_db_name()` (the request's workspace KG, captured in-context) — was the
biggest leak (investigations read the GLOBAL KG); the kg_worker is keyed by kg_db (kill+respawn on
mismatch). (2) `deps.resolve()` RE-CHECKS `get_membership` every request — never binds a workspace
DB the caller isn't a current member of (closes a revoked-membership window). (3) An authed user
with NO active workspace FAILS CLOSED on data routes (middleware → 409 `no_workspace`; only
`/api/auth/*`+`/api/workspaces*` allowed) so a direct API call can't read the global atmos.
(4) reset/email-change token consume is ATOMIC (`UPDATE … WHERE used=false`, check affected); dev
links are suppressed in production (`ENV`-gated); CORS narrowed to real methods/Content-Type;
cookie-delete attrs match Set-Cookie; `_is_public` exact-prefix. Confirmed sound: Argon2id, opaque
hashed-at-rest session, parameterized SQL (no injection), slugify makes DDL injection impossible,
contextvar design correct. Pre-prod TODO (localhost-OK now): `AUTH_COOKIE_SECURE=1`+SameSite=strict,
reset tokens out of the URL query string (POST-exchange), shared-store rate limiter.

**TEAM section + roles & permissions (2026-06-17).** The `team` nav section is built (premium,
Codex-themed, NOT placeholder). `auth/roles.py` defines the role model: **owner** (the creator) ·
**admin** · **manager** · **engineer** · **viewer**, each with a default permission set over a 9-key
catalog (manage_members/roles/workspace/billing/integrations · view/export_data · manage_products ·
run_investigations). A joiner defaults to `engineer` (was legacy `member`; `normalize_role` maps old
rows). The OWNER can change any member's role and toggle a role's permissions; the matrix override
persists per workspace on `workspaces.role_permissions` (JSON; schemaless, no index). Endpoints
(`auth/routes.py`, owner-gated by `workspaces.owner_id == user`): `GET /api/team` (members + roles +
permissions + effective matrix + my_role + invite_code), `POST /api/team/members/{uid}/role`,
`DELETE /api/team/members/{uid}`, `POST /api/team/roles/{role}/permissions` (owner role is locked —
always all). Frontend `components/team/TeamPage.js` + `team.css` + `lib/teamApi.js`, wired in
`page.js` (`activeSection==='team'`): a **Members** tab (colored avatars, You chip, role badge or an
owner-only role <select>, Creator/Joined tag, join date, owner-only remove, an invite-code popover)
and a **Roles & permissions** tab (role cards + a color-coded editable permission matrix — owner
toggles cells, others read-only, owner column always-on/locked). Permissions are DEFINED + owner-
manageable now; per-feature ENFORCEMENT is the next layer (the model is the foundation). Verified
E2E: owner sees self as Owner/Creator; a joiner shows Engineer/Joined; role change + permission
toggle persist; non-owner role change → 403, editing the owner role → 400.

## 0y. ACTIVITY LOG — per-workspace who-did-what audit trail (BUILT 2026-06-17)

The "Activity log" Setup section (was a "Coming soon" placeholder) is now a real, detailed, time-stamped
feed of every important user action in the workspace. NEW package **`activity/`** (`store.py` + thin
`__init__`) + a small surgical instrumentation across the existing handlers + a NEW frontend section.

**Backend.** `activity.record(action, *, title, detail, category, actor, target_*, meta, db, workspace_id)`
is FIRE-AND-FORGET + NEVER raises into a request: it resolves the actor + target DB **synchronously** in
the request context (so the contextvars are read while set), then does the actual ArcadeDB INSERT on a
**daemon thread** → zero added latency on hot paths (chat streaming) and contextvar-independent inside the
thread. Events live in the ACTIVE workspace's DB (`activity_events` DOCUMENT type), resolved from
`auth.context.active_db()` exactly like `memory/store.py` — so a workspace's log only ever shows ITS
activity (lazy `ensure_schema` per target DB; NO index — reads `ORDER BY seq DESC SKIP/LIMIT` scan+sort,
safe per the project's index caveats). The ACTOR comes from a NEW **`auth.context.active_user()`
contextvar** (added `user` param to `set_active`, wired in `auth/middleware.py`) so even handlers with no
`ctx` dependency (chat / investigate / scrape / brain) attribute who-did-it. Endpoint **`GET /api/activity`**
(`limit/offset/category/q`) returns `{events, has_more, counts, total}` — workspace-scoped via the gate.

**Instrumented actions** (each one `record(...)`, best-effort): chat thread **created/renamed/deleted**
(server.py) · every chat turn → "Asked a question / Ran a data lookup / Asked the AI agent" with the routed
**lane** (chat_complete, AFTER the route settles; SKIPS investigation escalations — /api/investigate logs
those — and scrape-flow control turns) · **investigation started** (/api/investigate) · **web scrape started**
(meta: pages/intensity/paid) · **AI-Brain run** (raw count) · integrations **connected/disconnected/synced
(non-dry-run only)/purged** (ingest/api_routes.py) · workspace **created/joined** (logged into the NEW
workspace's OWN db via `record_for`/`db=`) · team **role-changed / member-removed / permissions-changed**
(auth/routes.py, actor from ctx) · account **login/logout/password-changed/email-changed** (login→default
workspace db, the rest→active workspace).

**Frontend.** `lib/activityApi.js` + `components/activity/ActivityLog.js` + `activity.css`, wired in
`app/page.js` (`activeSection==='activity'`). **MINIMAL, premium, editorial** Codex-themed feed (dark +
light, design-system tokens) — the first cut's rainbow tinted-circle category icons read "AI-generated"
so they were REMOVED. Now: monochrome line icons (the only color is the actor's initials avatar + REAL
integration **brand logos**) — an integration event renders the genuine Stripe/Jira/Sentry/… logo via the
Iconify `logos:` set (`BRAND_ICON` slug→icon map, same source as the Integrations page; `target.id` is the
slug; white tile, falls back to a mono icon). Layout: header + live count + Refresh, debounced search,
day-grouped (Today/Yesterday/date) timeline with a quiet 1px rail, 32px node (brand logo OR mono icon),
small colored actor avatar, "<Actor> <action>" sentence, muted detail line, outlined lowercase meta chips,
ONE relative time (right), Load-more pagination, gentle 30s auto-refresh, skeleton/empty/error states.
**FULL-WIDTH overview LAYOUT** (was a narrow 760px centered column that read like a chatbot — fixed): a
`1fr + 300px` grid like the Integrations overview — the feed fills the main column, a sticky RIGHT RAIL
holds an **Overview** card (total events · distinct people · last-activity) + a **Filter by type** vertical
list (the category filter moved here from pills; mono icon + label + count, active = terracotta). Collapses
to one column with the rail on top at ≤980px. **Verified:** backend `record→recent` round-trip on live ArcadeDB (correct shaped data); route
registered (`/api/activity` in openapi); component mounts + `activity.css` loads on a fresh page load (new
CSS chunk needs a full reload, not Fast Refresh — the §0s stale-bundle gotcha); premium look confirmed in
BOTH themes via a faithful CSS+tokens render. (A live authed screenshot was blocked only by the preview's
session expiring — every authed endpoint incl. /api/team 401'd — not the feature.) Knobs:
`ACTIVITY_LOG_ENABLED`, `ACTIVITY_READ_CAP`.

## 0z. SETTINGS SECTION — the comprehensive control center (BUILT 2026-06-18)

The `settings` (and `billing`) nav items — previously "coming soon" placeholders — are now a full,
premium Settings hub: a left rail (Account · Workspace · Preferences) over a focused content column,
all grounded in the live session + backend. **Frontend** `components/settings/SettingsPage.js` +
`settings.css` (token-driven, dark+light, `set-` prefix; reuses the design system — hairline cards, the
terracotta accent, premium switch/segmented/theme-card components — NOT generic spacing). Wired in
`app/page.js`: `settings`→SettingsPage (pane from `settingsCategory`), `billing`→SettingsPage on
`plan & usage`; the sidebar account button now opens Settings→Profile (was the AccountModal modal, still
imported as a harmless fallback). **9 panes:** Profile (display-name edit · email-change 2-step · verified
badge · role · member-since · **delete account**), Login & security (change password · **active sessions**
list w/ device label + revoke + sign-out-everywhere), Notifications (device prefs in localStorage),
Workspace General (rename · description · read-only slug · owner/members/created · workspace switcher ·
leave/delete danger zone), Members & roles (embeds `<TeamPage embedded/>` — added an `embedded` prop +
`.tm-page--embed` that drops TeamPage's own page chrome), Invitations (invite code · copy · regenerate ·
join steps; gated on `manage_members`), Plan & usage (Self-hosted plan + real usage: workspaces/members/
connected-integrations from the live session+catalog+detail), Appearance (theme cards via `setTheme` +
sidebar-collapse default), Chat & AI (default model / thinking / reasoning-effort → the SAME
`atmos_chat_model`/`_thinking`/`_effort` localStorage keys ChatWorkspace reads, so they take effect).

**Backend — 7 NEW endpoints** (`auth/routes.py` + `auth/store.py`, all gated by `require_user`,
activity-logged best-effort, follow the existing patterns): `POST /api/auth/profile` (rename) ·
`GET /api/auth/sessions` (live sessions + `_ua_label` device string, current flagged) ·
`DELETE /api/auth/sessions/{id}` (revoke one; clears the cookie if it's the current one) ·
`POST /api/auth/sessions/revoke-others` · `DELETE /api/auth/account` (password-confirmed: deletes OWNED
workspaces incl. their DBs via `ws.delete_workspace`, removes membership from others, then `store.delete_user`;
clears cookie) · `GET /api/workspaces/{id}` (detail: description/created/owner/member_count/permissions/
invite) · `POST /api/workspaces/{id}` (rename + description; `manage_workspace`) · `POST /api/workspaces/{id}/
regenerate-invite` (`manage_members`) · `POST /api/workspaces/{id}/leave` (non-owners; repoints session).
Store adds `set_name`/`delete_user`/`list_user_sessions`/`delete_session_by_id`/`delete_other_sessions`/
`update_workspace_meta`/`regenerate_invite`. `workspaces.description` is a new schemaless prop (no schema
change needed — written like `role_permissions`). Frontend libs: `authApi` (+updateProfile/listSessions/
revokeSession/revokeOtherSessions/deleteAccount), `workspaceApi` (+detail/update/regenerateInvite/leave).

**TWO HARD GOTCHAS fixed (both surfaced as the browser's opaque "Failed to fetch"):** (1) **No PATCH in CORS** —
the hardened CORS `allow_methods=["GET","POST","DELETE","OPTIONS"]` (§0x) has NO PATCH, so a cross-origin
PATCH preflight is blocked. FIX: the workspace-update endpoint is **POST** `/api/workspaces/{id}`, not PATCH
(matches the codebase — there are zero PATCH routes). (2) **ArcadeDB param-name collision** — a multi-column
`UPDATE workspaces SET name=:name, description=:desc` throws `mismatched input ','` because a placeholder
literally named **`:name`** before a comma misparses, and **`:desc`** collides with the DESC keyword. (Single
`SET name=:name` works; multi-SET works on other tables with neutral param names — proven by direct ArcadeDB
probes.) FIX: `update_workspace_meta` uses neutral params `:wsname`/`:wsdesc`/`:wid`. **Both 500s were INVISIBLE
in the browser because Starlette's ServerErrorMiddleware sits OUTSIDE CORSMiddleware → a 500 ships with no
Access-Control-Allow-Origin → fetch rejects as "Failed to fetch", not a readable status. To debug a cross-origin
500, curl the endpoint directly (no CORS) to see the real status/body.** **Verified E2E in the live preview**
(both themes): all 9 panes render premium; profile rename (full click→save→toast→persist chain), workspace
rename+description, regenerate-invite, sessions list/revoke, theme switch, members embed, real usage, and
delete-account (wrong-pw 401 → correct-pw 200 → user gone + both workspace DBs dropped) all confirmed. NOT built
(deliberate — no backend / would be fabricated): 2FA, data-export, transfer-ownership, locale. GOTCHA: the live
`server.py` (reload=True) watches the WHOLE repo, so frontend edits reload the BACKEND → the first API request
during the reload window fails ("Failed to fetch"); retry/warm-up rides over it (§0d reload race).

## 0aa. DATA SECTION — full-screen KG data browser (BUILT 2026-06-18)

The `data` nav item (was a "coming soon" placeholder) is now a premium, minimal, full-WIDTH platform
table over ALL knowledge-graph nodes for the active workspace — search · rich filters · 50-rows-a-page
pagination · a row-detail drawer. **Frontend** `components/data/DataPage.js` + `data.css` (token-driven,
dark+light, `data-` prefix; reuses the Graph explorer's color maps — golden-angle INTEGRATION_COLORS,
ENTITY_COLORS — + `cleanLabel`/`toScalar` so it's visually consistent with §0b) + `lib/dataApi.js`; wired
in `app/page.js` (`activeSection==='data'`→`<DataPage/>`, remounts per workspace via the existing key).
Layout = header (title + live totals + search) · toolbar (node-type tabs All/Signals/Entities/Topics with
counts + Sort) · body (a 268px filter RAIL + the table) · sticky pagination footer; a right-hand detail
DRAWER slides in on row click. Filters (rail, shown contextually per tab): Integration · Entity type ·
Stream · Lane(route) — checkbox lists with color dots + counts + show-more. Table columns ADAPT per tab
(All: Name/Type/Integration/Stream/Lane · Signals: +Added · Entities: Name/Entity-type/Mentions/Added ·
Topics: Name/Members); the Name cell is 2-line (label + a contextual sub). Live search (280ms debounce on
`label`), sort (Name A–Z / Most recent / Most connected). The drawer reuses `getGraphNode` → renders meta
grid + full signal text + source payload (curated keys via `toScalar`) + resolved-from/keywords + facts +
clickable neighbors (chase the graph) + raw-JSON `<details>`.

**Backend — 2 NEW endpoints** in `server.py` (workspace-scoped via `arcade_kg`, exactly like `/api/graph`):
`GET /api/data/facets` (node_types/integrations/entity_types/streams/routes with counts + totals — drives
the rail/tabs) and `GET /api/data` (`node_type`/`integration`/`entity_type`/`stream`/`route`/`q`/`page`/
`page_size`(cap 200)/`sort` → `{rows,total,page,total_pages,has_more}`). WHERE built from the filters
(`col IN [...]` via new `_kg_in_list`, `label.toLowerCase() LIKE :q`); the "Topics" tab folds `umbrella` in
with `topic`. Pagination = `count(*)` + `ORDER BY … SKIP offset LIMIT page_size`. **Deliberately OMITS the
`both().size() as degree` column** the graph SELECT uses — it traverses adjacency per row and is costly on a
full paginated scan; the list uses the stored `source_count`/`member_count` instead, and `degree` is fetched
only for the one open row via `getGraphNode`. Validated against real `atmos_kg` (3663 nodes): stripe signals
200, "check" entities 12, filter+page+count all correct.

**Verified E2E** (both themes, 1440px desktop) on a seeded test workspace (135 nodes copied from atmos_kg →
3 pages): tabs+counts, all 4 filter groups, Jira filter→10, Entities tab→adapted columns + 30, Next→"51–100
of 135 / Page 2 of 3", drawer (Slack·Messages, full text, meta grid). Premium full-width platform look
confirmed; the test account was deleted afterward (its DBs dropped, atmos_kg untouched).

**IMPORTANT workspace-data reality (told the user):** the real KG (3663 nodes) lives in the GLOBAL
`atmos_kg` (built before the §0x per-workspace isolation); BOTH real workspaces (`atmos`, `jiffyshirts`)
have EMPTY KGs (0 nodes). So — consistent with the Graph section, which is also `arcade_kg`-scoped — the
Data section shows the ACTIVE workspace's KG, which is empty until the AI Brain is run inside that workspace
(it now spawns with `BRAIN_DB=active_kg_db`). The empty state says exactly that. A backfill (copy global
atmos_kg → a workspace KG, or re-run the brain in-workspace) is the way to populate it; not done here.

## 0ab. ADMIN CONTROL CENTER — standalone company back-office (BUILT 2026-06-19)

A SEPARATE premium **admin portal** to manage the whole platform: every user, plan, discount, rate
limit, workspace, and the audit trail. NEW Vite React app **`admin-portal/`** (runs on :5173, its own
boxy editorial design system — Fraunces serif + Inter + IBM Plex Mono, cobalt accent, custom-themed
Selects, dark+light, zero border-radius) + NEW backend package **`admin/`** (roles·schema·audit·deps·
store·metrics·routes·grant_admin). All admin data is GLOBAL `atmos_auth` (via `auth/db.py` aq/ac,
parameterized) — the per-workspace contextvar isolation does NOT apply to admin reads.

- **Identity/gate:** a platform admin = `users.is_admin` + `admin_role` (super_admin/admin/billing/
  support/analyst/read_only). Gate = `admin/deps.require_admin` / `require_perm(perm)` over the EXISTING
  session (reuses the Argon2 login + opaque cookie). Bootstrap: `python3 -m admin.grant_admin <email>
  [--role …]` (mirrors `billing/grant_internal.py`). Also `ADMIN_BOOTSTRAP_EMAILS` (verified email → super).
  Wired in `server.py` ~L442 (mounted BEFORE the AuthMiddleware add); `/api/admin` added to middleware
  `_allowed_without_workspace` (admins are unscoped); Vite :5173/:4173 added to CORS.
- **RBAC:** 6 roles × 19 permissions (`admin/roles.py`, default matrix in code, super_admin=all, locked).
- **Manages (all `/api/admin/*`, each audited):** user list (filter/sort/paginate in Python over a capped
  fetch — fine for a single-company table) + **User 360**; profile edit; status **ban/suspend/activate**
  (revokes sessions); **delete** (drops every owned workspace DB + billing/notes/credits); revoke-sessions;
  reset-link; **plan assign**; **discounts** (%/fixed/duration); **credits** (ledger); **rate-limit
  overrides** + feature overrides; notes/tags; grant/revoke admin; impersonate (one-time magic link →
  `/impersonate/begin` sets the cookie + redirects; open in a separate profile — it swaps the shared
  cookie); **plan-catalog edit** (`plan_overrides`, global); workspaces; audit feed; announcements; settings.
- **Enforcement (load-bearing):** bans/suspensions rejected in `auth/deps.resolve` (session refused
  platform-wide; expired suspension auto-clears). Per-account `subscriptions.overrides` (limits/features/
  discount) + global `plan_overrides` are applied by `billing/entitlements._EffectivePlan` — an
  attr-passthrough wrapper `plan_for` returns; the main app's billing/limit checks are unchanged (verified:
  override max_seats 50→999→50; plan_for None for plan-less users; payload intact).
- **Audit:** `admin/audit.py` → append-only `admin_audit`; every mutation records actor+role, target,
  before/after diff, reason, IP/UA. Read newest-first, filterable, day-grouped, with a diff drawer.

**Standalone portal completion (2026-07-12).** The customer workspace UI intentionally contains no
admin route or special navigation: the privileged UI lives **only** in `admin-portal/`. Its System
Health view reads the secret-safe, RBAC-gated `GET /api/admin/operations`; workspace support detail
is restricted to owner/member/integration metadata (never database handles, raw source data, or
credentials). `admin/bootstrap_admin.py` is the operator-only, idempotent super-admin recovery
tool: it accepts the password through a no-echo stdin prompt, rotates an existing password, revokes
old sessions, verifies the email, and never prints a credential. For local portal testing, one
`cd admin-portal && npm run dev` launches `http://localhost:5173`; Vite same-origin-proxies `/api`
to the loopback FastAPI server (`127.0.0.1:8000`) so no CORS/API URL setup is needed and the
post-login `/api/admin/me` gate works. Production should serve the portal and `/api` behind one TLS
reverse proxy; keep the default `AUTH_COOKIE_SECURE=1`.

**Operations + capacity surfaces (2026-07-12).** `GET /api/admin/usage` (requires
`view_analytics`) is an aggregate-only account quota report backed by the real `usage_events`,
subscriptions, effective plan/limit overrides, workspace memberships, and account ownership. It
reports signal/scrape use, seats/workspaces vs. effective caps, and a deterministic
healthy/near-limit/at-limit state; it never scans or returns customer source data. The **Usage &
quotas** portal page is the operational UI for it and opens the existing audited User 360 only for
admins that have the appropriate user permission. Workspace 360 additionally provides aggregate
signals/KG-nodes/KG-edges/topics and its latest Brain status through `_workspace_telemetry`; DB
handles, raw graph/source payloads, credentials, and query errors are never exposed. The shell has
a keyboard-accessible section jump command and the overview's capacity/action cards lead to real
operations pages—not mock management modules. `GET /api/admin/integrations` is a parallel
read-only health inventory (provider, enabled/fault state, sync recency, friendly workspace label)
that powers **Integration health**; it never serializes OAuth tokens, webhook/configuration secrets,
selected fields, URLs, or source records. Re-auth/re-sync remains in the owning workspace until a
server-side audited admin action exists. Real Stripe, LLM-cost accounting, global session monitoring,
moderation, and data-export workflows remain intentionally absent until their source systems and
scoped APIs exist; do not render fictitious controls for them.

**TWO HARD GOTCHAS (both fixed + verified):**
1. **ArcadeDB reserved keywords as SET columns** — `before`/`after`/`ok` misparse in `SET before=:before`
   exactly like the §0z `:name`/`:desc` traps ("mismatched input ','"). Audit columns renamed to
   `before_json`/`after_json`/`success`. (`key`/`value`/`status`/`active`/`level`/`tags` are FINE — tested.)
2. **Every per-user mutating endpoint MUST call `_guard_target_admin`** (a non-super admin can't act on
   ANOTHER admin) — a missing guard on `reset-link` was a CRITICAL privilege-escalation (a support admin
   could mint a reset link for a super-admin and take over). Fixed; `_guard_billing_target` also blocks
   SELF-dealing (can't grant yourself a discount/credit/plan/limit). Verified live: support→super = 403,
   support→normal = 200.

**Reviewed by a 4-dimension adversarial Workflow** (security · bugs · optimization · errors → verify):
3 serious confirmed (the critical reset-link guard, missing billing guards, plan-override numeric coercion)
+ ~12 real minors all fixed (delete→close-drawer, reactivate-clears-suspension, audit receipts on notes/tags,
delete_note IDOR scope, Select empty-guard + scroll-into-view, Overview refresh .catch, FeaturesModal inits
from account overrides, list_workspaces N+1, impersonate-token GC, misleading session flag); 1 false-positive
rejected. Verified live in the preview against the real 9 accounts (login both themes · plan change + discount
+ limit override all write + audit · all 8 sections · 0 console errors). `admin-portal/README.md` has run steps.

## 0ac. LIVE CHAT — Discord-style real-time team chat (BUILT 2026-06-21, full spec LIVECHAT.md)

The **Live chat** nav section (was placeholder) is a full Discord text-chat clone in the host theme:
the workspace IS the "server" — a default public **#general** + admin-created public/**private**
channels in collapsible categories, plus **1:1 DMs**, **group DMs**, and the Discord
**forward-a-message-to-≥2-people-→-creates-a-group** flow. Reactions, an emoji picker (463 emoji,
categories+search+skin-tones), GIFs (Tenor/Giphy proxy), built-in emoji-glyph stickers, replies,
edit/delete/pin, mentions+@everyone, threads-model, unread+mention badges, presence
(online/idle/dnd/offline), typing indicators, member list, search, file uploads, link unfurl. Live
delivery is **native WebSockets** (no external broker).

**NEW backend package `livechat/`** (workspace-scoped via the `auth.context` contextvar, same as
calevents/products): `store.py` (9 ArcadeDB doc types `lc_*`; **no indexes**, INSERT CONTENT +
neutral `:p_*` SET params, `_seq()` µs order key), `crypto.py` (**AES-256-GCM at-rest** on
`lc_messages.content`, `lc1:` envelope; key `LIVECHAT_ENC_KEY` or generated `.livechat_enc_key`),
`realtime.py` (in-process connection Manager: per-conn outbound queue+writer task, presence,
thread-safe `publish()` via `run_coroutine_threadsafe` so SYNC REST handlers broadcast onto the
loop — **single uvicorn worker**), `api_routes.py` (all `/api/livechat/*` + the `/api/livechat/ws`
WebSocket; the WS authenticates its OWN handshake from the `atmos_session` cookie because the ASGI
gate skips websockets, and enforces an **Origin allowlist** = CSWSH defense before accept).
Registered in `server.py` via `from livechat import api_routes; api_routes.register(app)` (right
after the ingest register). `matrix_adapter.py` = OPTIONAL Tuwunel/Matrix E2EE-federation bridge,
off unless `LIVECHAT_MATRIX=1`.

**Frontend `components/livechat/`**: LiveChatPage (shell+socket+state), Sidebars (ServerSidebar +
DirectSidebar), ChatArea (header/list/pins/search/typing/composer), MessageItem, Composer,
ExpressionPicker, MemberList, modals (create-channel/new-conversation/forward), markdown.js,
emojiData.js, stickers.js, util.js, livechat.css (`lc-` prefix, host V7 tokens, dark+light). Clients
`lib/livechatApi.js` (REST), `lib/livechatSocket.js` (WS reconnect+heartbeat+outbox),
`lib/e2ee.js` (Web-Crypto ECDH+AES-GCM 1:1-DM E2EE). Wired in `app/page.js` as
`activeSection==='livechat'`, keyed by workspace id.

**GOTCHA fixed:** the markdown renderer's inline emoji `<span class="lc-emoji">` collided with the
emoji-picker BUTTON class `.lc-emoji` (width:100%/aspect-ratio:1 → blew each inline emoji into its
own full-width centered block) → renamed the picker button to **`.lc-emoji-btn`**; `.lc-emoji` is
now inline-only. Also removed the message-list bottom spacer (few messages anchor at top like
Discord) and pass the real **workspaceName** (was showing the user's name as the server name).

**SECURITY (SOC 2-aligned, default = transport + at-rest + audit + RBAC + per-workspace isolation,
NOT blanket E2EE** — the product's AI/search reads chat content): TLS+WSS+Origin-allowlist in
transit; AES-256-GCM at rest; admin-gated channel mgmt + member-gated private channels; channel
create/delete audited via `activity.record`. **Opt-in true E2EE for 1:1 DMs** (browser Web Crypto,
non-extractable key in IndexedDB, server stores only `e2e:` ciphertext, device pubkeys in
`lc_devices`). **Optional Matrix/Tuwunel** Olm/Megolm bridge via `matrix_adapter.py` + `matrix-js-sdk`
(the standards-based E2EE/federation path; user supplies `MATRIX_BASE_URL`/`MATRIX_SERVER_NAME`/
`MATRIX_ACCESS_TOKEN` + a Tuwunel homeserver — docker run + env in the adapter header).

**The ONE external API to supply:** `TENOR_API_KEY` (or `GIPHY_API_KEY`) in `.env` enables the GIF
picker; without it the GIF tab shows a "set the key" note (everything else works keyless). Knobs:
`LIVECHAT_ENC_KEY`, `LIVECHAT_MAX_UPLOAD` (25MB), `LIVECHAT_WS_ORIGINS`, `LIVECHAT_MATRIX`+`MATRIX_*`.

**Verified:** backend integration test on a scratch DB 20/20 (bootstrap/#general, at-rest encrypt
round-trip, send/list, reaction aggregation, edit/pin/delete, private-channel RBAC, idempotent DM,
group+forward-seed, unread+mark-read, search) + dropped. Live UI E2E on an ephemeral test account
(+teammate, cleaned up, DBs dropped): Discord layout in the host dark theme, live markdown send
(bold/emoji/spoiler/code), WS presence (online/offline), member list w/ owner crown, emoji picker,
admin create of a private member-gated channel, DM send — 0 console errors.

**POLISH PASS (2026-06-21, per user feedback "match OUR theme not Discord's, de-glitch icons, move
presence to the master panel, make it alive"):** (1) **Theme** — the livechat surfaces are now
DERIVED from the platform design tokens via `color-mix(in oklab, var(--canvas), var(--ink) N%)` (so
it tracks the app in light+dark; no more hardcoded Discord greys) and all active/accent states use
`var(--accent)` (cobalt); headers use `--font-display` (Fraunces). (2) **Icons** — the glitchy
emoji-glyph buttons (📌👥➤✉😊…) were ALL replaced by a clean inline-SVG set matching the platform
sprite style: NEW `components/livechat/icons.js` (`<Icon name size />`, 24-grid, stroke=currentColor,
round caps) used across rail/sidebar/header/composer/message-toolbar/picker. (3) **Profile relocated**
— the bottom-of-sidebar UserPanel was REMOVED from both sidebars; presence (online/idle/dnd/invisible)
now lives on the **MasterPanel account button** as a status dot + popover menu (NEW `lib/presence.js`
= localStorage + `atmos-presence-change` event; MasterPanel renders the dot/menu, LiveChatPage
subscribes via `onPresence` and broadcasts over the WS on connect + change). (4) **Alive header/composer**
— search has an inset magnifier + focus-expand, the members/pins toggles get an accent active state,
the composer has an accent focus-glow + paper-plane send. (5) **Authors prominent** — `.lc-msg-author`
bumped (weight 650, strong ink) + colored avatars per user. GOTCHA: the master status menu must NOT
be `left:50%/translateX(-50%)` (the avatar sits at the sidebar's far left → menu clipped off-screen);
anchor it `left:-2px`. Verified live: cobalt-themed Discord layout, clean SVG icons throughout, no
bottom profile panel, green presence dot + 4-status menu on the master panel, prominent authors.

## 0ad. AVATAR CONSISTENCY + PRESENCE STATUS + NOTIFICATION SYSTEM (BUILT 2026-06-21)

User asks: real user avatars EVERYWHERE (not initials), a status picker on the MasterPanel avatar
(online/away/busy/in-call/DND/invisible), and those statuses WIRED into notifications (DND = no
notifications), plus broader notification settings.

**(1) Avatar consistency.** A 3-agent audit found several surfaces rendering colored INITIALS instead
of the canonical DiceBear `lib/avatars` Avatar. Fixed both ends: BACKEND now returns the user's
`avatar` id where users appear — `auth/routes.py` `_team_payload` members, `activity/store.py`
`_actor_fields`+INSERT cols+serialization (`actor_avatar`), `pages/store.py` `_author()` (comment
authors). FRONTEND replaced initials with the canonical Avatar (circular, `rounded`+`borderRadius:50%`)
in TeamPage (member rows pass `m.avatar`), ActivityLog (actor.avatar), PageComments (author.avatar),
ProductsPage + InitiativesPage (owner is free-text → seed-derived real cartoon). MessageItem resolves
the author avatar from the LIVE `rosterMap` (snapshot fallback) so a user's avatar matches across
messages/member-list/master-panel. Verified: Team shows 3 distinct real avatars; Alex's matches the
MasterPanel exactly. (Calendar/mentions/settings/onboarding already used the canonical Avatar.)

**(2) Presence status.** `lib/presence.js` rebuilt with 5 rich statuses, each carrying a `color`, a
`dot` (coarse online|idle|dnd|offline for the realtime layer), a `desc`, and a `notify` POLICY:
**online**=all · **away**=mentions&DMs · **dnd**=none · **in_call**=urgent only · **invisible**=all
(but appears offline). `coarsePresence()` maps rich→dot; `notifyPolicy()` gives the current policy.
The MasterPanel status menu now opens on **clicking the AVATAR** (was the dot) — a rich popover (label
+ color swatch + description per status). GOTCHA: the avatar span uses `ART_BOX` (`overflow:hidden`)
to clip the avatar SVG — that also CLIPPED the popup menu (its child) to a 32px box → invisible. Fix:
set the status-avatar span `overflow:'visible'` (the RealAvatar self-clips, so the outer span doesn't
need it). LiveChatPage broadcasts `coarsePresence(getPresence())` over the WS (so others see the right
dot; invisible→offline → lands in the member-list Offline group; realtime `set_status` now accepts
'offline'). MasterPanel.css got the rich dot colors (away/in_call/invisible) + the DND minus-bar.

**(3) Notification dispatcher.** NEW `lib/notifications.js` = the ONE entrypoint `notify({kind, title,
body, urgent, onClick})`. `shouldNotify(kind)` gates on BOTH the presence `notifyPolicy()` AND the
per-type setting — **DND suppresses everything**, away→mentions/DMs only, in_call→urgent only. When
allowed it fires up to 3 ways: an in-app toast (`lib/notify`), a browser **desktop Notification** (only
when enabled + permission granted + `document.hidden`), and a synthesized **sound** (Web Audio, no
asset). Wired into `LiveChatPage.onIncomingMessage`: an off-view message that's a DM or @mentions you
calls `notify(...)` (kind dm|mention|message); the desktop notif's onClick dispatches
`atmos-open-livechat` → `app/page.js` switches to Live chat + `LiveChatPage` opens that exact
conversation (`openTarget` prop, mirrors the calendar deep-link).

**(4) Settings.** The Notifications pane (`SettingsPage.js`) now reads/writes the SAME store the
dispatcher uses (`getNotifPrefs`/`setNotifPref` from `lib/notifications`): a **Delivery** card (Desktop
notifications — requests permission, shows "Blocked" when denied; Sound), a **Notify me about** card
(mentions, DMs, all-messages, meetings, investigation/scrape/sync/digest), and a **Your status
controls notifications** card explaining each status's policy. Also wired the **Inbox badge** to the
real unread count (`meetingsApi.inboxUnread()` polled in page.js; was hardcoded `3`).

**Verified live** (ephemeral 3-member test workspace, cleaned up + DBs dropped): Team shows real
distinct avatars matching the master panel; the avatar-click status menu shows all 5 statuses with
descriptions; selecting DND turns the dot red + sets `presence='dnd'` (policy `none` → all
notifications suppressed); Settings → Notifications renders the 3 cards + 10 toggles. Everything
compiles (backend py + `next/babel`). GOTCHA: the live `server.py` (reload=True) watches the whole repo
so every frontend save reloads the BACKEND and bounces the dev session to the workspace chooser (§0d) —
test in a settled window.

**AVATAR FIX (2026-06-21, user: "the avatars are not visible — put the exact user avatar throughout"):**
livechat's `util.js` `Avatar` was drawing colored INITIALS instead of the real DiceBear character
avatars the rest of the app uses (`lib/avatars.js`). Fixed: the livechat Avatar now renders
`<RealAvatar id={avatar} seed={…} rounded={false} style={{borderRadius:'50%'}}>` (the SAME
`lib/avatars` component as the MasterPanel/team/settings), with a presence-dot overlay + a group
glyph for group DMs. The avatar id already flowed through (`store.roster()[].avatar`, bootstrap
`me.avatar`, message `author_avatar`); every call site now passes `avatar=` (+ `seed=email||name`
for the no-avatar fallback): MessageItem (resolves from the LIVE `rosterMap[author_id]` so a user's
avatar matches everywhere, snapshot as fallback), MemberList, DirectSidebar (DM = peer's avatar,
group = glyph), ChatArea DM header, Composer mention autocomplete, and the create/new-conv/forward
modals. So every user shows their real chosen cartoon avatar across the whole live-chat UI. **Also
hardened the first-open path:** a brand-new workspace's FIRST `/api/livechat/bootstrap` provisions
9 ArcadeDB types and can hit a transient → was surfacing as a 500 ("Failed to fetch", since a 500
bypasses CORS — §0z). Fix: `store.ensure_schema` only caches `_ready` when ALL types created (a
transient is retried next call, not silently marked done), and `LiveChatPage` retries bootstrap up
to 4× with backoff (also rides over the §0d dev-reload race). Verified: real avatars render in the
message author, member list, and master panel (all consistent); bootstrap 200 with `me.avatar:a7`.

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
  umbrella→subtopic hierarchy. Verified memberships are the semantic truth; a separately
  labelled nearest-topic affinity covers otherwise-unclassified embedded nodes for navigation.
  Topics are an **index that SCOPES** Layer 1, not a replacement.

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
- `Signal —HAS_TOPIC→ Topic` · `Entity —ENTITY_TOPIC→ Topic` · `Topic —SUBTOPIC_OF→ Topic`
- `Signal|Entity —TOPIC_AFFINITY→ Topic` (nearest-centroid score + method; **navigation only**, not a fact or membership)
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

  **Current topic coverage contract (2026-07-12 — supersedes the historical 29% snapshot above):** §4 is now a
  **three-phase** build. Discovery and grounded population remain the sole writers of verified
  `HAS_TOPIC`/`ENTITY_TOPIC` memberships. A final affinity pass assigns every remaining embedded
  signal/entity its nearest leaf `TOPIC_AFFINITY` edge with cosine + method. §4-online follows the
  same sequence for fresh records: entity receipt → high-confidence geometry → affinity fallback;
  it never writes a weak record as `HAS_TOPIC`. `member_count` counts verified `HAS_TOPIC` only.
  During reads, R2 selects topic centroids first, admits all verified members and only a capped,
  score-qualified affinity slice (`SCOPE_TOPIC_AFFINITY_*`), then R4 PPR runs exclusively across
  evidence edges. Affinity edges are transparent in the graph/UI and excluded from causal traversal.

### 13d. Model stack (cached baseline + upgrades) — see §11 for the COST PRINCIPLE
- **Cached, zero-risk start:** GLiNER2 (NER+RE) · DeBERTa-MNLI + LettuceDetect (grounding) · EmbeddingGemma (ER blocking + similarity, reused) — all CPU/MPS.
- **Upgrades (load-test first):** MiniCheck / Vectara HHEM (grounding) · ReLiK (RE/linking) · contextual triple encoding.
- **LLM (Mistral-Small) only on the hard ~5%:** low-confidence triples, ambiguous ER pairs, topic naming. Never per-signal.

### 13e. Build order + prereqs
Prereq: **ArcadeDB up + load-test models.** Then: define vocab (13b) + create fresh tables (13a) → **2.T (NER→RE) first** (the foundation) → 2.S → 2.V → 2.ER (build carefully) → 3 KG write → verify on real data + fix per-integration quirks (like the jira/gdrive traps in dedup) → then §4 topics.

---

## 0ag. AGENTIC CODE ANALYST — Cursor/Codex-grade codebase intelligence (BUILT 2026-06-27, read-only)

The chat **codebase-analysis** lane (a question about THE CODE / the app's source / an external repo) is rebuilt
to a Cursor + Codex grade: a STABLE, plan-first, semantically-grounded read-only code analyst. The
existing tools (grep/glob/read/list/bash/outline/trace/clone) + the loop (leaked-call salvage, stuck-guard,
context compaction, code self-verify, forced synth) + the citation verifier were already strong; the rebuild
closes the gaps that made it "sparse, unstable, pulling anything, not in a good flow":

- **SEMANTIC CODE SEARCH (`codebase_search`) — the Cursor feature that was missing.** A HYBRID retrieval index
  (BM25 + EmbeddingGemma dense, fused + ranked) over the codebase, so a conceptual query ("where is the
  checkout flow handled", "how does auth work") finds the right functions EVEN WHEN the exact token isn't in
  the code — instead of forcing the model to guess exact tokens and loop on synonyms. **`brain/code/index.py`**
  (runs in the chat server `.venv`, numpy only — NO torch import here): function/symbol-level chunking (def/class/
  function/const/arrow/component boundaries, capped ~140 lines + overlap; sliding-window fallback), identifier-
  split BM25 tokens (`handleCheckout`/`handle_checkout`/`handle-checkout` → {handle, checkout}), dense vectors
  via the warm **EmbeddingGemma in the kg_worker** (NEW `/embed` endpoint — reused, not a second embedder),
  mtime-incremental disk cache per codebase root under `~/.cache/atmos_kg/code_index/<root-sig>/`, hybrid score
  `w_dense*dense + w_bm25*bm25` (min-max normalized), top-k with file- diversified results. **Degrades to
  BM25-only if the embedder is cold** (still a big upgrade over blind grep); never raises into the loop.
  `repo_map` — a bounded file-tree orientation view (Aider's repo-map / Cursor's file tree) for before-grep
  orientation. Local project index pre-warmed in a background thread on agent bind.
- **PLAN-FIRST discipline.** The rewritten `CODE_ANALYSIS` prompt block (`agentloop/prompts.py`) makes the
  model write a 2-5 step plan as prose reasoning BEFORE the first tool call for non-trivial questions (Codex
  Code's TodoWrite pattern), then DISCOVER (codebase_search) → PINPOINT (grep) → CONFIRM (read) → TRACE
  (trace_calls). Trivial single lookups skip the plan. This is what makes the flow coherent instead of flailing.
- **MODEL STABILIZER.** The user's "models behaving differently" complaint = the agent lane ran on whatever
  model they picked, and each model's tool-calling quirks (leaked calls, wrong-file grabs, reason-eating the
  budget) produced a different flailing flow. `server.py _code_lane_spec`: on a CODE turn, if the user's model
  is weak-for-code (`minimax-m3`/`step-3.7-flash`/`gemini-3.1-flash-lite`/`gemma-4-31b`), silently swap to a
  STABLE code model (`CODE_AGENT_MODEL`, default `gpt-oss-120b`, reasoning high); respect strong picks
  (`gpt-oss-120b`/`kimi-k2.6`/`nemotron-3-super`/`glm-5.1`/`laguna-xs2`). Knobs: `CODE_AGENT_MODEL`,
  `CODE_AGENT_FORCE=1` (override even strong picks). Non-code agent turns are unaffected.
- **Tool set (the full Codex belt, read-only):** `codebase_search` (semantic) · `code_search` (ripgrep)
  · `find_files` (glob) · `read_file` (paginated line ranges) · `list_dir` · `code_outline` (symbol map) ·
  `trace_calls`/`find_definition`/`find_references` (regex call graph, `brain/code/navigate.py`) · `run_bash`
  (read-only, hardened: scrubbed env, destructive/interpreter/egress/secret denylists, path confinement) ·
  `clone_repo`/`use_local_codebase` (external GitHub repo or back to local). All yield the `_exec_tool`
  generator contract → the frontend timeline renders each with zero per-tool changes. Sensitive files
  (`.env`/keys/creds/`.jsonl`/`.db`) never indexed/read/searched; symlink escape rejected.
- **Grounding + anti-hallucination (unchanged, still load-bearing):** `agentloop/code_verify.py` — a PURE
  deterministic citation gate that runs after every code answer: every `path:line` cite is checked against
  the files actually read/searched this turn (VALID / SUSPECT / INVALID); INVALID cites (a file that isn't
  there, a line past a read file's end, a symbol not in the cited file) are flagged to the user. The loop's
  `CODE_SELFCHECK` forces one critical review round before the answer commits.
- **Frontend:** new `code_semantic` step kind (sparkle icon, renders as a clean search row with `N chunks in M
  files`); FIXES the "messed-up output" from the prior analysis — (1) `.cw-think-body:has(.cw-flow)` suppresses
  the double rail on `TurnFlow` turns (was only fixed for `.cw-steps`); (2) the work-turn `ThinkingBlock` now
  passes `bodyClass="cw-think-body--steps"` (was missing → step cards inherited `pre-wrap` + the body rail);
  (3) `flowHasThink` guard fixes the reasoning DROP (a turn with steps-but-no-think segments silently lost
  `m.reasoning`) AND the DUPLICATION (when the flow already carries reasoning as think segments, it's not
  re-rendered below).
- **Knobs:** `CODE_AGENT_MODEL`/`CODE_AGENT_FORCE`/`CODE_AGENT_MAX_TURNS` (model stabilizer + deeper code-turn
  step budget, default 22 vs the agentloop 14 — a trace/explain needs more steps than a lookup) · `CODE_INDEX_*`
  (chunking/cache/weights/batch caps in `brain/code/index.py`) · the existing `AGENTLOOP_MAX_TURNS`/`MAX_SEC`/
  `STUCK_LIMIT`/`CONTEXT_BUDGET`/`CODE_SELFCHECK*`/`CODE_VERIFY_*`. **Loop stability (research-validated):**
  the loop already had the identical-repeat (AAA) stuck-guard + wall-clock cap + context compaction + forced
  synth + code self-check; added an **ABABAB alternating-cycle detector** (`_is_cycling`, rolling-20 call history,
  cycles length 2–6 × ≥2 reps — the Roo Code pattern) so a ping-pong loop (search A → read B → search A → read B)
  is blocked with the same visible `guarded` step + `[LOOP GUARD]` result as an identical-repeat. A `max_turns`
  per-call override lets the server give code turns a deeper budget without raising the global cap. **Verified:**
  `brain/code/index.py` BM25-only search over `agentloop/` returns the right functions for natural-language
  queries ("agent loop tool call salvage" → `loop.py:_salvage_leaked`/`draft_turn`); the ABABAB detector unit-tests
  PASS; all 36 agentloop tools import + register; NVIDIA + Gemini schemas build for the new tools; all edited
  files compile + lint clean. **Research anchors (20-agent deep web research, 2026-06-27):** (1) grep-first with
  semantic search as a fallback/scoping layer for conceptual or large-repo queries (Codex dropped vector
  RAG for grep; Cursor found semantic+grep = +12.5% on ≥1k-file repos) — the prompt encodes exactly this
  (code_search for exact tokens, codebase_search for conceptual); (2) gather-before-conclude + plan-first is the
  single strongest predictor of agent success (SWE-bench: front-loaded action ρ=−0.78, delayed first action
  ρ=+0.68) — the prompt mandates a 2-5 step plan before the first tool call; (3) read-before-cite + a structural
  citation validator (the existing `code_verify` gate) is the read-only anti-hallucination core. Future upgrades
  noted but NOT built (diminishing returns / new deps): tree-sitter AST chunking (vs the current regex symbol
  chunker), RRF fusion + cross-encoder rerank (vs the current weighted hybrid), `voyage-code-3` embeddings (vs
  the project's shared EmbeddingGemma), a real `TodoWrite` tool (vs prose plan), an `Explore` subagent for
  context-economy breadth.

## 0ah. ACT — REAL-SENTRY VERIFYING GATE (Jira-grade regression detection, BUILT 2026-07-04)

The Act "Verifying" gate now REUSES the workspace's already-ingested Sentry data to attribute production
errors to a merged tech task and auto-file regression sub-bugs — Jira-style (merge ≠ done; soak, then close
or reopen-with-bug). Was a mock "Sentry fires" button; now a real attribution engine + soak poller + premium
UI. Design from a 30-agent map/research Workflow + a 6-agent focused research pass + a 19-agent adversarial
review (13 findings, 10 fixed).

**`act/sentry_gate.py` (NEW) — the matcher.** READS `signal_clean` (integration='sentry', in the workspace
**KG** DB) ONLY via `brain.arcade.query_on(active_kg_db(),…)` — NEVER bare `arcade.query()`/`evidence_tools`
(those hit the process-global atmos_kg → wrong workspace; the load-bearing isolation rule). `structured_fields`
is a JSON STRING → parse+flatten in Python (inlined pure helpers, only depends on brain.arcade). **Weighted
scoring** per issue: task_ref(.50)·commit(.45)·release==version(.35)·version-in-text(.30)·service-token(.15)·
deploy-window(.20)·regressed-substatus(.12)·unhandled(.10)·volume+many_users(.05). **Tiers:** strong≥0.60 (+a
strong ANCHOR) → auto-file · medium≥0.35 → review (one-click) · weak≥0.15 → surface · else ignore. **KEY
CORRECTNESS CHOICE — the DEPLOY ANCHOR:** the soak/pre-existing window is pinned to the ACTUAL deploy (the
matching Sentry release's `dateReleased` → git.merged_at → gate.entered_at), so attribution is relative to the
deploy AND backfilled/imported error data (May-dated demo corpus) still matches a task merged "now". **Hard
vetoes:** resolved/ignored/muted (human-adjudicated); pre-existing (firstSeen < deploy anchor − grace) UNLESS an
explicit reference (task_ref/commit/version/release) attributes it. **Anti-storm:** dedup raw rows by Sentry
issue id (re-syncs can't inflate counts) → group by fingerprint (title|culprit) → cap auto-files at MAX_FILE(3),
overflow→review. Word-BOUNDED task_ref/version matching (an unanchored `act-4f9a2` must NOT match inside
`contact-4f9a2001`). LINKAGE requirement: severity alone (unhandled+volume) never surfaces on a task.
`bare-release stub (commitCount 0)` caps a strong at medium (no code evidence). Verified live on atmos_kg: the
checkout task → PromoValidationError strong 1.0 (occ 21 → 1 issue, 7267 events, 150 users) auto-files; an
unrelated/no-anchor task → nothing.

**`act/engine.py` — `run_sentry_scan(tid)`** (the entrypoint both the poller + endpoint call): serialized per
task by a `_scan_lock` (poller tick vs on-demand click can't double-file); resolves `kg_db=active_kg_db()`;
`evaluate_task(kg_db, task, filed_fingerprints=…)`; stamps the gate; files each FRESH strong via the EXISTING
`file_bug_and_bounce` auto-bug loop (reuses it verbatim — parent bounces out of Verifying); rich `_bug_body`
receipt (culprit·events·users·occurrences·attribution signals·Sentry link). `_open_gate` stamps the deploy
anchor AND CARRIES `filed_fingerprints` across a ripple-up re-entry (a fixed issue is never auto-filed twice —
it surfaces as `already_filed` instead). `record_filed_fingerprint(tid, fp)` shares the ledger with the manual
"File as bug" path. **`act/store.py` `_empty_gate`** extended: `sentry.{merged_at,scanned_at,anchor_at,
anchor_source,connected,distinct,candidates,filed_fingerprints}` (schemaless, INSERT-CONTENT, no reserved-word
risk). **`act/poller.py` (NEW)** = the soak clock: a daemon thread (spawned from server.py's startup hook, like
`_finalize_sweep_loop`) sweeping every workspace's Verifying tech tasks every `ACT_SENTRY_POLL_SEC`(300),
re-binding `auth.context.set_active` per workspace (fresh thread doesn't inherit contextvars) + reset in finally,
MIN_RESCAN throttle, skips a tick on auth-DB enumeration failure (never mis-scans the global DB). Endpoint **`POST
/api/act/tasks/{tid}/sentry-check`** ("Scan Sentry now"). `BugIn` gained `tie`/`fingerprint`/`sentry` so a
manually-filed card records its fingerprint + renders the receipt.

**Frontend — the "best UI" (`TaskDrawer.js` DevPanel + `BoardView.js` GateBadge + `actApi.sentryCheck` + act.css
`dev-*`, tokens-only).** A readable pipeline replacing 3 flat gate rows: a **STEPPER** (Branch→PR→Merged→Verify→
Done, done=check/current=pulsing-accent/pending-grey), a glanceable **ROLLUP** line (GitHub 3-state grammar), git/
release chips, **check-rows** (CI/Error-watch/QA, colored dot+status), a live **soak countdown** (1s tick only
while watching), **matched-error cards** (title·culprit·events·users·confidence pill·"View in Sentry"·"File as
bug"/"Bug filed"), and honest **"Sentry not connected"** state. Board cards show a live **GateBadge** (Verifying/
N to review/Regression/Verified) the 8s cockpit poll refreshes. The old simulate buttons survive in a collapsed
`<details>` demo seam. Knobs: `ACT_SENTRY_*` (WATCH_HOURS/POLL_SEC/MIN_RESCAN_SEC/STRONG/MEDIUM/WEAK/MAX_FILE/
W_*/WINDOW_GRACE_MIN/POLL_ENABLED). **Real Sentry data lives per-workspace in `active_kg_db().signal_clean`** (the
global atmos_kg has 60 issues/20 releases); a blank workspace honestly shows "not connected" until synced.

## 0ai. ACT — JIRA-STYLE GITHUB DEVELOPMENT PANEL (real branch/commit/PR/build + Sentry commit-wire, BUILT 2026-07-04)

The task Development panel is now the exact Jira dev panel, wired to REAL GitHub via the connected PAT:
**Open in coding tool · Create branch · N commits · N pull requests [MERGED] · N builds failing [Fix] ·
Merge**. Design from a 13-agent research/map/synth Workflow + an 8-finding adversarial review (all fixed).

**`act/github_dev.py` (NEW) — the GitHub REST service.** Reads the connected PAT via the canonical
`ingest.engine._load_integration_auth("github")` (decrypts; direct-read fallback) — creds are GLOBAL
(integrations are workspace-shared, §0x). Every call goes through `_gh()` (httpx, **api.github.com ONLY**,
SSRF-guarded via `ingest.live_fetch.assert_request_url_safe`, never-raises → `{ok,status,data,error}`).
Functions: `create_branch` (GET base ref sha → POST git/refs; 422→link-existing) · `track_branch`
(commits via `/commits?sha=`, PRs via `/pulls?head=owner:branch&state=all`, builds via `/commits/{sha}/
check-runs`) · `merge_branch` (find/open a PR → PUT `/pulls/{n}/merge`, else direct POST `/merges`; base
selectable) · `list_repos` (push-able repos for the picker) · `sanitize_ref`/`task_repo`/`parse_repo`.
**VERIFIED LIVE** against the connected account (`aryamahadik`, full `repo` scope): created a real branch,
tracked 30 real commits, merged/deleted — all working. The two MUTATING ops are user-button-triggered only.

**Endpoints (`act/api_routes.py`):** `POST github/create-branch` (real branch or demo-stamp; **resets the
per-branch git fields** so a new branch never inherits a prior branch's commits/PR/merge state) · `refresh`
(stamps commits/PRs/checks + legacy pr scalars; a FAILED sub-fetch returns None → keeps prior data, never
wipes) · `link` (attach existing) · `merge` (→ advances to Verifying → opens the Sentry gate) · `GET
github/repos`. **`_advance_to_role(tid, role)`** replaced a hardcoded ladder: it resolves the task's
governing workflow (`workflow_resolve.resolve_for_task`) and walks FORWARD by semantic ROLE
(start<active<review<merged<verifying<done) passing `workflow=` — so a CUSTOM product workflow (renamed/
re-edged states) advances correctly, and it reports the REAL outcome (merge returns `verifying:false` +
a note if the workflow didn't reach a verifying state, instead of a blind ok:true).

**`_empty_git` (store.py)** extended (additive/schemaless): `repo_full_name` (the structured owner/repo
identity) · `base_branch` · `branch_url` · `provider` · `commits[]` · `pull_requests[]` · `checks{}` ·
`dev_synced_at` · `demo`. **Sentry commit-wire (`sentry_gate.py`):** the commit match now extracts hex
SHAs from the issue text and matches **prefix-either-direction** against the task's branch commit SHAs
(`git.commits[].sha` + `merge_sha`/`commit_sha`) → `W_COMMIT` (strong, commit-confirmed). Guard: only
GENUINELY-hex tokens (≥1 a-f letter) are candidates, so a pure-decimal timestamp/order-id can NEVER
false-match a SHA prefix. **`act/sentry_push.py` (NEW, flag-gated `ACT_SENTRY_PUSH_COMMITS`, default OFF):**
best-effort `set_commits` release-association fired from `_open_gate` (an outward write to a real Sentry
org — the read-side commit match works without it).

**Frontend (`TaskDrawer.js` DevPanel → DevRows):** the 5 Jira rows + a **CreateBranchDialog** (repo picker
via `useMenu` — no raw `<select>`, editable `<type>/<task_ref>-<slug>` name + base) + commit/PR popovers
(outside-click close) + **Merge → main** button (confirm) + demo/degrade + a header Refresh + auto-refresh
on open. The Sentry verifying-gate section stays BELOW. `actApi.js` +listRepos/createBranch/refreshGithub/
linkBranch/mergeBranch; `icons.js` +commit/pr/merge/build/external/plusbranch; `act.css` `dev-row*`/`dev-pop`/
`dev-dlg*` (tokens only). Builds clean (24/24). **The full loop:** create branch → commits/PRs auto-track →
Merge → Verifying → Sentry reads the merged commits → catches the bug → files it on the task. Knobs
`ACT_GH_*`. Demo/degrade when GitHub isn't connected (mirrors the simulate seam) so it never hard-breaks.

## 0aj. SCRAPE CORPUS — workspace-scoped history + safe cleanup (2026-07-12)

Web-scrape evidence has two distinct lifetimes and they must never be confused:
the process-global `_WEBSCRAPE` record is a **live-job tracker only** (current file,
progress and logs); durable records are in the active workspace KG's
`integration_raw`/`signal_clean`/graph tables. The Data > Scrapes endpoint now
uses the live file only while its owner workspace has an active or incomplete-mapping run, then
falls back to `_persisted_workspace_scrapes()` — reconstructed from that
workspace's `signal_clean` provenance receipts. Consequently the Scrapes count
and the `web_scrape` source facet agree after a restart or after another workspace
has run a scrape. `webscrape_lookup` has the same workspace-scoped durable
fallback, so chat can search completed scrape data after transient state is gone.

**Exact chat-run contract (2026-08-09):** the chat config wizard and its live
panel are not the aggregate Scrapes screen. A literal `/ai-webscraping <query>`
parks the configuration card first; its search and start requests carry the
persisted chat `thread_id`, and start must return a concrete `scrape_id`. Every
live status/result/stop/ingest/trace request carries both identities. On the
backend an explicit id or thread is an assertion, never a hint: it cannot fall
through to `_WEBSCRAPE` or the workspace aggregate. A completed exact run reads
its own JSON output or KG receipts filtered by `scrape_id`; a missing/mismatched
run returns an honest not-found response. Only callers that name no run at all
may use the historical aggregate. The regression gate is
`python3 -m tools.verify_webscrape_wizard`.

**Parked-wizard lifecycle (2026-08-09):** `web_scrape_config` and
`investigation_scrape_config` are intentional, browser-owned `input-available`
tool calls. Their route stream finishes immediately so the composer is usable
while the docked form gathers pages, depth, source mode, and extraction options;
the form later calls `addResult()`. The generic cancelled-tool finalizer must
preserve only those exact fully formed tool states (in either AI SDK dynamic or
static representation), while still finalising an `input-streaming`/ordinary
tool as an honest stopped error. A transport `output-error` must render as an
error, never as a fake “Scraping…”/“Investigating…” success summary.

`brain.purge_scrape` is the inverse write path for one `scrape_id`. It removes
only that receipt's raw/clean records, triples, facts, graph edges, signal nodes,
and scrape-only orphan entities; shared canonical entities/topics remain. Its CLI
requires BOTH `BRAIN_DB` and `--target-db` to match explicitly — a destructive
purge must never silently fall back to global `atmos_kg` when a signed-in user is
viewing `ws_<workspace>_kg`. It also sweeps raw-only interrupted writes by their
payload receipt, not merely raw ids reachable from `signal_clean`.

## 0ak. SCRAPE → KG PRECISION FIREWALL (2026-07-12)

Scraped pages now enter the KG as **body evidence only**. `ai_web_scraper.informative_page_text`
removes metadata, page/site headings, navigation, headers/footers, UI and URLs before the extraction
model sees a document; it never receives raw HTML or a `PAGE METADATA`/current-URL prompt. In
`brain.ingest_scrape`, `normalized_text` is item `text` ONLY; the item title/site/domain live solely
in `structured_fields` provenance. The scrape external id is `sha1(canonical-source-url + text)`:
crawler pagination/tracking query parameters collapse, so the same item on `?page=2` cannot become
a second signal. A query subject becomes an entity anchor only with a URL receipt (target host or
explicit target-domain review URL), never just because a search phrase matches a page title.

After embedding, `stage2_scrape_scope` admits a web record only when its body has enough information
(≥5 words) and EmbeddingGemma relevance to the actual search query (default cosine ≥0.46), unless it
has the URL-backed subject receipt. Non-matches remain safely stored in the scrape corpus with
`scrape_scope_status='quarantined'`, but are excluded from route/extract/ER/KG writes. Text NER and
ER share `entity_quality`: pronouns, customer/product/category names, broad concepts/attributes,
source/publisher identities, and unanchored query subjects cannot materialize as semantic entities.
ER resolves non-ID names with source-signal context cosine (default ≥0.58); an incompatible exact
name produces a separate `::sense::` canonical entity rather than a silent merge.

`stage3_kg` writes direct `SHARED_ENTITY` links only for discriminative canonical identities, checks
the source-signal context again (default ≥0.52), caps fan-out at 24, and never makes a direct link
between two extracted items from the same source page. Broad concepts can still inform topic discovery
but do not create a visual/semantic hub. Rebuilt observed slice `ws20260711214100`: the former 210
scraped records / 4,101 derived edges became **172** canonical captured records, **65 admitted** KG
signals and **107 quarantined**; final web graph has 295 grounded MENTIONS, 40 topic edges, and only
3 cross-document direct links (all through the specific `Transfer Express` identity). Generic terms
and publisher labels (`customer(s)`, `quality`, `t-shirt`, `Trustpilot`, `Reddit`, `Smart Customer`,
etc.) have zero web-scrape mention edges.

## 0al. INVESTIGATOR — telemetry contract + causal-verdict firewall (2026-07-12)

An integration stream named `events` is **not** evidence that it contains product behaviour.
The previous read path treated GitHub's `PushEvent` audit stream as checkout telemetry; a checkout
investigation then reported unrelated GitHub “events”, zero users, and a bogus GitHub North-Star
metric. `brain/read/events.py` now has a cached, query-time **business-telemetry contract**:

- Every candidate needs a specific event name and real occurrence timestamp. Product analytics sources
  (Amplitude/Mixpanel/PostHog/…) qualify; transactional sources (Stripe/Shopify/…) also need a
  transaction-shaped event or field. Customer/account update webhooks are excluded.
- Engineering, narrative, and operational sources are never silently counted as business users,
  conversions, or revenue. They remain qualitative/mechanism evidence. Unknown/custom connectors are
  dynamic but need actor-or-transaction **and** outcome/transaction fields. The role defaults are
  env-configurable `READ_*_INTEGRATIONS` metadata, not product keyword rules.
- The scan carries an `evidence_contract` receipt (roles, accepted streams and scoped IDs). The Measure
  pass and metric sidecar consume only those exact IDs. They never fall back to Jira, Notion, GitHub,
  or integration-wide records; a cached pre-contract metric is revalidated before use. No valid outcome
  lane means no impact number and no tracking metric — an explicit M0 receipt, not a made-up zero.

R11 also applies a **causal-verdict firewall**. A causal conclusion needs aligned
product/transaction telemetry plus a chain whose NLI entailment rate is at least
`ANSWER_CAUSAL_MIN_GROUNDING` (default .60), or a directly entailed, well-grounded qualitative causal
statement. Otherwise the investigation emits a citation-preserving **hypothesis only** answer,
confidence low, names the missing measurement, and clears unsupported causal-chain cards. A weak
`2/10` NLI chain can therefore never still ship as a medium-confidence root cause. Fast regression:
`python3 -m brain.read.golden_telemetry_contract`.

**Trace consistency (2026-07-12):** R8 and R8.5 are candidate-generation stages, not findings. Their
live titles explicitly say “candidate”, and when R11 withholds a causal verdict the runner UPSERTS the
same `hypothesize`, `agent`, and `debate` timeline keys with `causal_status='hypothesis_only'`, reasons,
and unverified candidate rows. The client upserts stages by key, so persisted and live transcripts cannot
end with an honest “I cannot verify this” while retaining an earlier asserted causal story. This is
domain/query agnostic: the structured final gate, rather than a checkout keyword, controls it. `measure.run`
separates an explanatory M0 skip from a true receipt-backed measurement (`measured: false`): M0 is rendered
as “No quantitative measurement available”, is not included in the evidence/metric frame, and never becomes
the misleading UI text “1 measured count”.

## 0am. PLATFORM ADMIN CONTROL PLANE + CREDENTIAL HYGIENE (2026-07-12)

The platform back-office is a real, global (`atmos_auth`) control plane, not a workspace page.
`admin/routes.py` is the server authority: every `/api/admin/*` endpoint requires the normal opaque
session plus a platform-admin role and exact permission; all sensitive writes are rate limited and
append an audit receipt. The UI lives **only** in the standalone Vite app `admin-portal/`, never in
the customer workspace Next app. `admin-portal/src/components/Shell.jsx` owns the dedicated login,
session, navigation and RBAC-aware sections; it calls the shared API with `VITE_ADMIN_API` (default
`:8000`). The main app must not show a Platform/Admin sidebar entry or bypass workspace selection.

The console uses only live backend data and supports: KPI/plan/signup health, searchable paginated
User 360 views (status, sessions, password reset delivery, plan, credits, notes, hard-delete
confirmation), privacy-safe workspace/member/integration metadata, plan catalog edits, role matrix,
paginated audit, announcements, maintenance settings, and a secret-safe operations snapshot.
`GET /api/admin/operations` probes only harmless database operations and returns coarse runtime/brain
state — never a connection string, DB name, stack trace, credential, raw payload, or tenant graph.
Workspace 360 intentionally excludes the per-tenant DB handles and source contents. The portal's
**System health** page consumes this operations endpoint; the **Workspaces** page opens the safe
workspace/member/integration detail drawer. Existing portal pages own User 360, plans, RBAC, audit,
announcements and settings.

Bootstrap must NEVER hardcode or command-line a password. Use
`python3 -m admin.bootstrap_admin --email <address> --password-stdin`; it hashes with the existing
Argon2id implementation, verifies the email, grants `super_admin`, and rotates/revokes sessions if
the account already exists. Test-account cleanup is explicitly two-phase:
`python3 -m admin.cleanup_unverified` is read-only and defaults to clear QA/demo identities;
the exceptional environment-reset mode also requires `--all-unverified`. Applying requires both
`--apply` and `--confirm CLEAN_UNVERIFIED_ACCOUNTS`. It deletes a candidate's owned test workspace through the
normal strict lifecycle first (data DBs + global scoped connection config), then removes its account;
verified accounts are never candidates.

For an intentional **fresh-environment test reset**, use `python3 -m admin.reset_all_users` first
as its read-only inventory, then only with `--apply --confirm DELETE_ALL_USERS_AND_TENANT_DATA`.
It fails closed if workspace/company ownership is inconsistent; deletes every owned workspace via
the strict lifecycle; then erases all identity, Google-link/OAuth state, session, membership,
invitation, company, subscription, usage, account-note, credit, and user-linked audit data.  It
does not touch code, plan overrides/catalog, platform settings, announcements, or global data that
is not scoped to a deleted workspace. `auth.store.delete_user` also removes work-email verification
tokens, so every normal account-erasure path now clears every persisted identity credential.

Legacy connection credentials are covered by `security/migrate_connection_secrets.py`. It mirrors
the ingest envelope (AES-256-GCM `secretbox`) and defaults to a no-value dry run; applying requires
`--apply --confirm MIGRATE_CONNECTION_SECRETS`. The migration is idempotent and fails closed without
an at-rest encryption key. `server._connections_auth()` decrypts in process before selecting its
allowlisted URL-context fields, preserving source links after this migration. Admin/API views never
return either `auth_config` or webhook secrets. Before public deployment, set and back up
`ATMOS_SECRET_KEY`, require phishing-resistant MFA for every admin, and centralize protected audit
log retention.

## 0an. COMPANY-DOMAIN ACCOUNTS + COMPANY-FIRST ENTITLEMENTS (2026-07-12)

Atmos distinguishes a **personal account** from a verified **company account** without treating an
email suffix alone as proof or permission. `atmos_auth.companies` is globally unique on a normalized,
non-free email domain and names one verified owner/billing principal; the persisted
`email_verification_tokens` receipt is hashed, single-use, and time limited. Email verification
(password link or Google ID-token verification) proves a work mailbox but **does not** create a
company. The company/domain is established only inside the first successful selectable-plan purchase
(the production checkout-completion seam; the local mock `POST /api/billing/select` is that commit
in development). The unique `companies.domain` index makes the first purchasing, verified claimant
the only owner even under a concurrent purchase race. A verified Gmail/free-provider account is
always individual and remains free to purchase and manage its own plan.

The company decision is data-driven, never account/domain hardcoded: `auth.security` classifies
known public mailbox providers (plus deployment-configurable `AUTH_PERSONAL_EMAIL_DOMAINS`) as
personal, while a verified private domain is a company candidate. The plan-selection commit is the
only write path that establishes the company. For pre-company historical subscriptions,
`auth.migrate_company_from_plans` chooses the earliest eligible active plan per domain
deterministically; it does not depend on database row order.

Platform administrators may also be legitimate company owners; platform role and customer billing
identity are intentionally independent. Admin User 360 exposes a **Company** tab that separately
lists the owner, joined workspace seats, and exact-domain accounts that are registered but not
joined. This is support visibility only: sharing a domain never creates product membership or data
access. Existing verified corporate accounts that already held an active plan before this lifecycle
was introduced are migrated once through `auth/migrate_company_from_plans.py` with an explicit
dry-run/apply confirmation.

Coworkers are **not** auto-joined merely because their address ends in the same domain. Once a
company exists, another verified same-domain user is a `company_member` for account-policy purposes:
they cannot create a parallel workspace or a personal plan, and can only obtain a seat through an
existing signed email invite or the secret domain invite code. Domain-code redemption requires both
the exact matching domain **and** mailbox verification; the code alone is never enough. Unverified
same-domain users see only the verification gate and never the owner's plan/usage. Company-owner
email changes across domains are blocked at request **and confirmation** time until a future explicit
ownership-transfer workflow exists.

A personal/free-mail account is never subsidized by an unrelated workspace owner: it must select
its own active plan before it can create **or newly join** a workspace. This rule is enforced by the
shared `billing.entitlements.check_can_join_workspace` policy on both secret-code and signed-email
invite paths; the plan picker therefore exposes no pre-plan invite escape hatch. Existing members
may re-enter their workspace normally, and verified `company_member` seats remain funded by their
company owner's shared plan.

## 0ao. TENANT-SAFE MEMBERS + ACTIVITY VISIBILITY (2026-07-12)

`GET /api/team` requires `team.view_members`. A regular member receives a **directory-only** payload
(name, avatar, self marker): no teammate email, role/permission count, seat, plan, quota, invitation,
presence, last-active, or member-management data. The team UI has a matching directory-only branch;
invite controls, counters, seat cards, filters, permissions, and actions exist only for `team.manage`.

The activity feed is not a workspace-wide dump. `GET /api/activity` requires `activity.view`, and
`activity.store` applies a server-side, action-derived visibility policy on every read (including
legacy records): account/chat/investigation/storage/unknown events are actor-private; team,
workspace, integration, brain, scrape, and data control-plane events are owner/team-manager-only;
restricted transcript receipts remain audience-only; only an explicit allowlist of collaboration
actions (initiative/report/product and a page carrying a `page_visibility=public` receipt) is visible
to all workspace members. Event pagination is applied **after** visibility filtering, counts use the
same predicate, and activity responses never return an actor email. A new action defaults private,
so a future feature cannot accidentally create a cross-member audit leak.

Public-page block autosaves are coalesced server-side to one `page.edited` receipt per
workspace/page/editor per five-minute window; the log documents meaningful collaboration without
becoming a keystroke trail. Private/restricted pages never produce a workspace-visible edit receipt.

`billing.entitlements` resolves every plan, quota, storage total and hard limit to the company
owner's `billing_owner_id`; creation, plan selection, admin plan/credit/discount/feature/limit
mutations all resolve through this same principal. Thus seats cannot accidentally create dormant
per-employee subscriptions. `workspaces.company_id` records new company assets, while the admin
portal's Usage & Quotas emits one company row labeled from the first domain segment (`acme.com` →
`acme`), then shows the durable full domain and owner separately with shared seats/usage/limits;
joined employees are omitted as separate billable rows. Workspace and User 360 views
identify the company boundary but never expose data or credentials. Legacy independent workspaces
are deliberately not silently transferred across tenants; an explicit, audited migration/ownership
transfer is required before changing an existing tenant's ownership boundary.

The standalone admin portal deliberately consolidates account operations into **Usage & Quotas**;
there is no separate Users navigation surface. An individual row opens that individual's full account
controls. A company row opens the owner and its Company tab; each domain-account row opens only that
person's profile/access/session/status/note controls. The billing/limits/credits endpoints also
refuse a company-member target server-side (409), rather than silently applying the mutation to the
owner. Shared plan, quota and usage changes must be initiated from the company-owner row.

`GET /api/admin/usage` deliberately carries two non-overlapping lenses: quota rows are **billable
principals** (one company owner or individual account), while `user_analytics` is **person-level**
(all registered users, including company seats). It reuses the cached live `admin.metrics.overview`
calculation for total users, active-30d, signup windows/series, verified/status counts and paying
accounts. The Usage & Quotas screen renders these account analytics above the shared-capacity KPIs,
so removing the old Users page does not remove platform signup/adoption visibility.

Account records are full in-shell pages, not right-side drawers. `Shell` owns an account-route
stack: Usage & Quotas → company owner → a domain member can be traversed, and the page-level Back
button restores the immediate previous account before returning to the originating section. The
detail UI reuses `UserDrawer`'s tested controls in `fullPage` mode through `UserDetail.jsx`; only
the legacy unused component mode retains Drawer compatibility. This keeps destructive/user actions
on the same audited endpoints while eliminating the blurred-side-panel interaction.

## 0ap. JOIN-TIME IAM SNAPSHOT + FAIL-CLOSED ACCOUNT SWITCHING (2026-07-12)

Every non-owner `workspace_members` record is now created with an explicit sanitized copy of
`iam.authz.DEFAULT_MEMBER_PERMS`; the prior implicit default remains read-compatible for legacy
rows. This makes a newly granted seat's baseline/AI policy durable at the same transaction boundary
as membership, instead of depending on a later UI or owner sign-in.

`auth.routes._session_payload` includes a read-only IAM snapshot bound to both `user_id` and
`active_workspace_id`; `/api/iam/me` returns the same binding and both `/api/auth/me` and the client
fetch use `no-store`. `frontend/app/page.js` accepts an IAM result only when those two identifiers
match the current session, invalidates in-flight requests on payload replacement/logout, and renders
the workspace only after an identity-bound policy exists. The previous fail-open loading rule was
removed. This is defence-in-depth for tenant isolation: frontend never briefly exposes a prior
owner's controls after an account switch, while every server endpoint remains the authoritative,
per-request authorization gate.

## 0aq. WORKSPACE RAIL + MEETING MEDIA CONTRACTS (2026-07-12)

The global top bar clears the real width of every cut-through contextual rail. In particular, Live
Chat's inbox rail is 296px (so its top-bar inset is 316px including the standard gap), while
Integrations uses the 236px standard rail. Their inner split panes own scrolling; the rail may rise
over the 52px top bar without clipping. This preserves the common section-navigation contract at
all desktop widths, with the normal non-overlapping mobile fallback below 900px.

The LiveKit meeting room separates three different user-visible actions: **screen sharing** publishes
the presenter's screen to the room; **screen capture** records that already-shared local track into a
browser-downloaded WebM; **transcript recording** remains organizer-controlled, consent-visible and
is routed to the workspace's transcript workflow. Local screen capture never uploads video bytes.
Server/cloud media recording must only be added through configured LiveKit Egress plus an explicit,
audited storage destination and retention policy; do not silently substitute a browser upload.

## 0ar. INTEGRATION COUNT + CATALOG OVERLAY CONTRACT (2026-07-12)

An integration is connected **only** when its persisted `connections.auth_config` decodes to a
non-empty object. A connection row may be created before credentials exist and legacy `status`
values are not entitlement evidence. `server._connection_has_credentials` and
`_catalog_connection_map` now make dashboard and chat platform facts count the same catalog-level
reality as `GET /api/integrations/catalog`: one known catalog slug per connected integration,
deduplicated even if an old import left multiple connection rows. Never count raw `connections`
rows or a status flag for customer-visible totals.

The add-integration catalog is a viewport-bounded modal: its header and search remain visible while
the grouped tool list scrolls inside the dialog. `Modal` supports scoped `className` and
`bodyClassName` hooks so future long overlays can adopt this contract without global geometry hacks.

The Integrations rail follows the same cut-through contract as Data, Pages, and Team: the section's
named `integrations-layout` wrappers must remain overflow-visible, because the rail's 52px negative
top offset crosses the shell top bar. The shell `.main` is the only viewport clip boundary. Do not
put inline `overflow:hidden` wrappers around this rail — including `IntegrationConnect`'s root;
doing so makes it appear to start below the top bar even when its own height and offset are correct.

## 0as. INVESTIGATOR EMPTY-SCOPE + LIVE-TIMELINE CONTRACT (2026-07-12)

An empty graph, an out-of-scope question, or a zero-candidate jury is a valid **no-evidence**
outcome, never a process failure. `brain.read.reduce` therefore materializes every jury receipt
counter at zero before the orchestrator formats a stage or final result. This guarantees the
investigator returns its bounded, honest no-evidence case file rather than raising a `KeyError`.

The AI-chat `Trace` keeps its disclosure body mounted while visually collapsed. Investigation
timelines stream and own their own reveal/typewriter state; unmounting them on a dropdown close
restarted the visible pipeline when reopened. Collapsing is now presentation-only, so the live
stage resumes exactly where it is.

## 0at. INCREMENTAL INTEGRATION SYNC → KG CONTRACT (2026-07-12)

The onboarding boundary is deliberate and must not regress:

1. A new workspace connects tools and performs its first Sync, producing immutable raw receipts.
2. The user runs **Run AI Brain** once. That full `brain.run_all` build establishes dedup state,
   entities, graph topology, batch-discovered topics, and umbrellas; its completed
   `brain_status` receipt records `mode='full'` and `initialized=true`.
3. Only after that receipt may `brain.auto_pipeline` spawn `brain.run_incremental`. It never runs
   the full reset and never substitutes online topic assignment for the initial topic build.

`ingest.engine` is content-addressed at the **projected, source-record** level. Replayed pages and
timestamp-overlap are expected: an equal content hash is an observed `records_unchanged` no-op — no
raw rewrite, no billing increment, and no incremental Brain wake-up. A changed external record is
an immutable revision: its old raw receipt is marked `record_status='superseded'`, its derived
signal/edges/facts/topic membership are retracted source-specifically, and a new `raw` receipt links
back with `previous_raw_id`/revision metadata. The Stage-1 entry query excludes superseded receipts,
so even a future manual full rebuild cannot resurrect stale source content. If the old receipt was a
dedup survivor for another still-current duplicate, one duplicate is promoted back to `raw` before
the identity is removed — no current evidence is lost.

Never treat a generic `created` field as a universal update cursor. `ingest.live_fetch` replays source
pages conservatively by default, because many providers allow mutable objects with a fixed creation
time. The content-hash gate makes this cheap on the KG side. A connector can opt into
`safe_incremental_cursor=True` only after its adapter has a documented monotonic *updated* watermark;
equal cursors stay as overlap for lossless late-arrival handling. High-watermarks only advance
monotonically.

Per-connection automatic sync is real, not a cosmetic setting: `ingest.auto_sync` services only
explicitly enabled `15m|1h|6h|24h` schedules (default `off`), resolves every `workspace_id → kg_db`
from `atmos_auth`, verifies the pair again in the engine, serializes manual and scheduled writers per
connection, meters only real changed/new records, and triggers the incremental runner only after
actual changes. It fail-closes on an unresolvable workspace or legacy unscoped connection rather than
guessing a global database. `BRAIN_AUTO_ENABLED` and `INGEST_AUTO_SYNC_ENABLED` default on but are
maintenance opt-outs; neither causes an external API call for an `off` schedule.
`BRAIN_AUTO_MAX_CONCURRENT` defaults to **1**: model-heavy incremental builds are serialized on the
Mac-class deployment target, favoring a reliable non-competing queue over parallel RAM pressure.

## 0au. INTEGRATION OWNERSHIP + LEGACY DATA MIGRATION (2026-07-13)

Connection configuration lives in the global `atmos` config database but is **tenant-owned**. A
scoped request may resolve only `connections.workspace_id == active_workspace_id`; it must never
fall back to a `workspace_id IS NULL` legacy row. The same filter applies to integration catalog
status, dashboard connection counts, URL-context helpers, and chat integration metadata — a row
from another workspace must not even influence a connected badge or a source URL.

`ingest.legacy_claim` provides the sole automatic upgrade exception: when `atmos_auth.workspaces`
has **exactly one** workspace, ownership of pre-isolation NULL rows is mathematically unambiguous,
so server startup claims them atomically and records a migration receipt. With zero or multiple
workspaces it fail-closes; a platform admin must use a deliberate migration rather than exposing an
unowned connection to a tenant.

Old global `atmos.integration_raw` data is not runtime fallback data. It can be brought forward only
through `python3 -m ingest.migrate_legacy_raw --workspace-id <id> --target-kg-db <exact-db> --apply`.
The command first validates the auth-workspace/KG pairing, defaults to dry-run, imports only missing
external identities from integrations actually owned by that workspace, never overwrites live
workspace records, carries immutable source provenance, and leaves unconnected integration data
behind. Imported rows enter `pipeline_status='raw'`, then the normal incremental Brain path owns
their dedup, KG write and topic admission.

API host validation remains strict while supporting catalog tenant templates. A host such as
`{subdomain}.atlassian.net` accepts exactly one DNS-safe label in the placeholder position and the
literal provider suffix — it does not permit an arbitrary public host. This fixes legitimate Jira
and Zendesk syncs without opening an SSRF or credential-forwarding bypass. Stale `connection_streams`
that are no longer in the current catalog are retired (not deleted) before a sync; their old
unsupported endpoint can no longer make a valid sync look failed.

## 0av. INVESTIGATOR CAUSAL-DEPTH + SYNTHESIS CONTRACT (2026-07-13)

R10 must never reduce a rich investigation to a polished one-paragraph summary simply because it
contains three citations. `brain.read.synthesize` now derives an **evidence-proportional** quality
contract: sparse investigations remain concise and honest, while a multi-source/telemetry-rich
case requires substantive cited coverage of the conclusion, causal account, temporal order, and
falsifier/limitation. It validates capabilities rather than forcing fixed headings or a domain
template. A weak draft gets exactly one bounded grounded rewrite; if that still fails, the
deterministic fallback produces a complete cited evidence sequence, impact, causal assessment,
competing explanations, and disproof/measurement needs.

The causal firewall no longer NLI-scores an arbitrary writer-oriented collection of survivor beats.
R8's winning hypothesis already has an auditable `evidence_for` ledger, so R11 reconstructs and
NLI-checks that exact **mechanism → impact** path. This avoids a real causal path being rejected
because unrelated contextual records in a large graph do not entail it. A verdict still requires a
cited F-record, the path to clear the causal grounding threshold, and either qualifying behavioral/
transaction telemetry or a directly grounded qualitative mechanism. The broad evidence chain
remains as the fallback if R8 is unavailable. `root_cause_score` is retained as a prose diagnostic,
not the sole decision gate.

Final-writer context is diversity-compressed: it includes high-signal chronological facts plus all
primary/alternative hypothesis-ledger refs, while preserving the full survivor count. This prevents
cross-tool mirrors from crowding out the causal chain. The final selection and fingerprints are
domain-agnostic: no checkout/promo/version-specific vocabulary may determine a report's evidence
selection. Regression suite: `tests/investigation_quality_test.py` plus the golden telemetry and
evidence suites.

The deterministic fallback is a first-class investigation, not a terse error path: it opens with
the debate-calibrated confidence, cites the primary hypothesis ledger inline, keeps competing refs
properly formatted, distinguishes named-mechanism count from the broader failure cohort, and makes
missing per-event attribution explicit. A version mention or a symptom phrased “after release” is
never a deployment anchor. `detective._beat_kind` recognizes a trigger only from an explicit change
action or a change-shaped commit; without one, the fallback says the release association is inferred
and caps its statement at a leading hypothesis rather than a proven root cause.

Temporal conflicts are rendered deterministically in the fallback: a relevant fact before the
earliest dated candidate change produces a **Temporal limitation** naming both records and stating
the logical consequence (the later dated change cannot explain the earlier signal unless it merely
documents an earlier rollout). Fallback alternatives inherit the doctrine rule that “ruled out”
requires cited `evidence_against`; otherwise they are labeled **unsupported by the current evidence**.
Debate counter-evidence is focus-filtered against the question plus primary mechanism, while missing
data is retained, so unrelated historical shipping/quality/support noise cannot appear as a checkout
falsifier. Citation refs are normalized one-by-one before rendering.

The falsifier panel applies a second distinction: an ordinary supporting record is not automatically
counter-evidence just because the debate model emitted it. It must explicitly express a limiting
relationship (for example, a temporal conflict, alternative cause, uncertainty, missing evidence,
or disproof condition) **and** be methodologically relevant or tied to the question/primary mechanism.
This prevents raw titles such as “promo check returned 500” from being misfiled under “What would
change this conclusion,” while preserving a genuine “promo issue predates rollout” conflict.

**Outcome confidence is not causal confidence.** `_structural_confidence` can establish a strong,
multi-tool cohort/version outcome association, but it may not by itself instruct R10 to write a high
causal-confidence conclusion. `_causal_confidence_cap` independently checks for a symptom before the
first dated candidate change and, when the named error appears in the proposed cause, compares its
aggregate count with the highest-failure cohort. A pre-trigger conflict or mechanism coverage below
`READ_CAUSAL_HIGH_MIN_MECHANISM_COVERAGE` (default 80%) caps causal confidence at medium. The final
post-check aligns the reader-facing confidence text with that cap; a high badge/prose label must
never survive merely because outcome telemetry is dramatic.

## 0aw. INITIATIVE ACTION-GROUNDING + ACT CODE RECEIPTS + LIFECYCLE (2026-07-13)

**Solution confidence is not hypothesis confidence.** A hypothesis answers whether a cause is plausible; a
solution answers whether a specific intervention is sufficiently evidenced to pursue. `server.py`
`_attach_hyp_conf_to_solutions` therefore no longer inherits a fixed fraction of an aligned/anchored
hypothesis score. Anchoring is strictly a navigation/selection action. A solution receives a confidence only
when it has direct attached supporting evidence. The deterministic ` _solution_attachment_grounding` receipt
uses the existing attachment relation plus its ML `worth_score` (band fallback only for legacy attachments),
logarithmically bounded duplicate volume, unique source/anchor breadth, and an explicit counter-evidence
penalty. The hypothesis score is a bounded 30% context term, never a floor; no direct evidence means an honest
unscored candidate. The response includes `confidence_components` so Decide can explain supporting signals,
source breadth, hypothesis context, and counters. A ruled-out hypothesis caps any linked intervention at low.

**Technical Act tasks retain their codebase analysis.** `act/api_routes.py::_spawn_code_analysis` writes a
bounded structured `code_analysis.log` receipt (`started → evidence → searching → located → complete`, including
rate-limit waits) while it runs. It exposes phase/counts only, never raw code/tool traces. On success it stores
the full structured outcome and deterministically upserts a marked, readable **AI codebase analysis** block into
the task's description (repository, grounded focus, summary, file:line references); a later task-description
edit preserves/replaces that generated block rather than silently deleting it. Task documents/API updates now
persist overview, acceptance criteria, and technical details too. `TaskDrawer` polls an analyzing task directly
and renders the live processing receipt plus located code in a dedicated section; the durable description is the
cross-session record.

**Portfolio lifecycle is separate from workflow stage.** `initiatives.stage` remains
Identify → Validate → Decide → Act → Measure. `lifecycle_status` is the independent portfolio outcome state:
`in_progress` until a Measure baseline is locked, then `tracking`, `shipped`, `rolled_back` (or `paused`).
`initiatives.store._write_measure` writes Measure and lifecycle atomically, so lock/unlock/status/reading paths
cannot cause a detail/table mismatch. Legacy rows derive safely from a locked Measure status. The initiatives
table has a Mode column and the detail header has the same live mode; Measure's Tracking/Shipped/Rolled back
controls update both. A child detail update republishes the fresh initiative to the parent list and reloads its
lean row, avoiding stale table data after any lifecycle or Measure write.

**Decision-chain math is deliberately four-dimensional.** A solution card and its detail now show (1) the
aligned hypothesis confidence, (2) the solution↔hypothesis fit, (3) direct solution-evidence confidence, and
(4) the whole-chain confidence. `confidence_components` distinguishes a user-selected `ledger_link` from a
`semantic_fallback`: a ledger link establishes only that the intervention addresses that hypothesis; it is never
treated as proof that the intervention will work. Semantic relatedness is an embedding comparison, disclosed
separately and never causal evidence. The chain calculation is disclosed as direct-evidence contribution plus a
bounded hypothesis-context contribution minus counter-evidence penalty. Until a solution has direct attached
support, its direct and chain scores remain **unscored / awaiting direct evidence**; no `TOP CONFIDENCE` label
may be rendered for an anchored candidate. This prevents the familiar 73%-hypothesis score from being
misrepresented as the confidence of every proposed action while preserving the context needed for comparison.

**Initiatives list is responsive without horizontal scrolling.** `LTableView` keeps the full eleven-column
audit layout only on wide canvases (Category intentionally remains in the compact title context, not a dedicated
desktop column). At laptop widths it retains the decision-critical title, phase, portfolio mode, signal volume,
confidence and actions; Type/Category/Product move into a compact title-context line.
On narrow split panes and phones each semantic table row becomes a complete, labelled card—every field remains
available in place, including owner and updated time. This is CSS-only presentation adaptation: the same row
data and click/action semantics are retained, and the list never relies on a hidden horizontal scrollbar.

**Decision fit, phase automation, and task-calendar cleanup (2026-07-13).** A ledger-linked solution now always
emits a numeric `hypothesis_solution_fit_pct`, even while the embedder is cold: it combines durable ledger
provenance, cosine when available, and a bounded lexical target-overlap fallback. This is explicitly an
**alignment** measure—whether the action addresses the hypothesis—not outcome confidence, so direct solution
evidence and whole-chain confidence remain unscored until attached evidence exists. Workflow actions advance
monotonically: anchor → Validate, make-current solution → Decide, and all closed/canceled Act tasks → Measure;
later/retried events cannot pull an initiative backward. Shipped/Rolled back render the full five-segment phase
bar as complete in detail, sidebar, and portfolio list. Closing/canceling a task now removes its task-owned
calendar busy block; a Shipped/Rolled back portfolio decision and initiative deletion also purge any remaining
mirrored task events before task rows are removed. Technical Act code analysis defaults to OpenRouter Nemotron 3 Ultra, with Laguna XS.2 then Laguna M.1
as hard-error fallbacks; rate-limit retries remain wait-and-retry rather than changing the model mid-attempt.

## 0ax. REPORTS — dedicated executive brief, separate from Investigation (2026-07-13)

The Reports surface is a **separate presentation projection**, never a re-skin of the interactive Investigation
workspace. `frontend/components/reports/ReportDocument.js` reads the same frozen ReportSpec but deliberately
does not import `SectionBlock`, `CausalChain`, `TimelineBlock`, `EvidenceTable`, or `ChartBlock`. It constructs a
finite research brief: cover, executive thesis, confidence receipt, KPI band, native purpose-built SVG/bar data
views, a compact causal briefing, selected evidence timeline, source-coverage bars, decision record, and method
limits. The raw KG/evidence explorer and its record-level controls remain exclusively in Investigation. The report
reader is wide and responsive (`.rpt-detail` up to 1280px; document grid collapses without horizontal overflow).

Downloads use the same principle. `reports/html_render.render_report_html` delegates to
`reports/executive_template.py`, a print-specific, deterministic template with original cover art, data-derived
charts, concise causal cards, timeline, source coverage, decision record, and disclosure/method note. It consumes
only fields already present in the frozen ReportSpec/metadata; it does not invoke a model or invent a metric. This
means on-platform and PDF reports have a consistent executive hierarchy while preserving exactly the underlying
investigation evidence and provenance.

## 0ay. POST-CREATION INITIATIVE SIGNAL BOUNDARY (2026-07-13)

**Typed post-creation evidence, not a blanket freeze (supersedes the prior context-only rule).**
`initiative_files` are created only after an initiative exists, so their ids form a durable provenance boundary.
Every later chat, transcript, Page, or upload is classified once as `statement`, `solution`, or `yapping`, then
receives a relatedness receipt. A grounded, classifier-confirmed **statement** may be tested only against its
specific matched hypothesis: a cached stance judge returns `support`, `counter`, or `neutral`. Only support/counter
write an idempotent `{signal_id, direction, source, at}` receipt into that hypothesis's `post_evidence_receipts`.
The derived confidence adds a bounded +3-per-support/source-diversity adjustment (maximum +12) or a bounded
-4-per-counter adjustment (maximum -18); a repeated opinion cannot compound either side. Neutral/context notes
remain visible but have no causal effect.

If a grounded causal statement has no matching existing hypothesis, the correlation model may propose exactly one
new `origin="post_signal"` hypothesis only when the classifier itself is AI-confirmed and its confidence meets
`POST_STATEMENT_NEW_HYP_CONFIDENCE` (default .72). It is visibly **Provisional**, capped below 50% until a PM
anchors it; anchoring promotes it through the normal Identify → Validate decision. This permits genuine new causal
information without turning a vague comment such as “there may be another reason” into a fabricated cause.

**Actions are review-only; statements never become solution evidence.**
`server.py::_post_creation_solution_reviews` admits only a related, classifier-confirmed `kind="solution"` record
to the Decide review queue. It compares the normalized proposed action to existing investigation-born intervention
cards—not to its reply parent, current solution, or nearest hypothesis. EmbeddingGemma plus DeBERTa
non-contradiction handles clear matches; a bounded same-intervention jury resolves wording variants such as
“revert” / “roll back” only in the close semantic border zone. The matched solution's durable `from_hyp_id` supplies
the displayed hypothesis. The proposal is also projected into that hypothesis's **Post-initiative evidence →
Proposed solutions** tab, so Hypotheses and Decide never disagree about what action is being considered. If no safe
solution/hypothesis match exists, a related classified action creates a clearly labelled `origin="post_action"`
**Provisional routing hypothesis**. It starts at zero causal evidence, is capped below 50%, and exists only to make
the action reviewable from the right hypothesis; it is not a causal claim and cannot raise confidence. Near ties,
novel remedies, cold-model cases, and contradictions remain unassigned in Decide rather than becoming duplicate
solution cards. A PM must review it and make the solution current before turning it into an Act task. No
action/proposal can inflate hypothesis, solution, or whole-chain confidence.

**Post-creation decision completion + whole-initiative math (2026-07-13).** A matched proposal keeps its
ingest-time solution/hypothesis alignment receipt and is rendered as a distinct **Proposed solution** card in
the hypothesis's Post-initiative Evidence section; it is never visually or mathematically folded into supporting
evidence. When a PM accepts it to create an Act task, `act_solution_task` stores an idempotent review receipt
(`accepted`, task id/ref, timestamp) on that captured signal. Decide reloads and shows **Review completed · Task
created**, rather than leaving the same item pending. The acceptance receipt is workflow provenance only.

Hypothesis confidence can move only for receipt-carrying post statements after the existing relatedness, typed
statement, target-hypothesis, and support/counter checks. The initiative confidence is derived from the frozen
investigation base plus the existing bounded solution corroboration delta and a separately materialized,
conservative weighted aggregation of those exact statement deltas (primary hypothesis 1.0; anchored 0.72;
other hypotheses 0.55; total post-statement bound −18…+12). It stores the post-statement component separately
for auditability, never compounds from the effective value, and never reads an action proposal into the formula.

**There is no hidden automatic carry path.** `_decide_process_signal` persists classification only;
`_integrate_solution_clusters_into_decide` is an explicit compatibility no-op; and every legacy caller is guarded.
`_reconcile_post_creation_decide_artifacts` invokes
`initiatives.store.purge_post_creation_solution_artifacts` to remove previously auto-created signal-born solution
cards and file-backed attachments, clear stale file attach pointers, and preserve the underlying file, its
correlation receipt, and any already-created Act task. The repair keys only on actual `initiative_files` ids—not
text, embeddings, labels, or timestamps—so an investigation-snapshot attachment is never accidentally removed.
`initiatives.store.attach_signal_to_solution` repeats the same file-id check as defense in depth, and the legacy
move-signal route rejects a post-creation id rather than offering a second write path around it.
The Decide UI has separate **Post-creation solution/task review** and **Attached signals** treatments; the review
counter contains pending proposals only, never already accepted evidence.

**The causal ledger is typed after creation.** `_persist_signal_correlation` records post-creation relatedness
for Identify/Validate and calls the confidence ledger writer only for statement evidence that passes the exact
support/counter gates above. It assigns actions a routing target only, either through a matched intervention's
hypothesis or a zero-evidence provisional routing hypothesis. The compatibility repair removes legacy file-created
hypotheses, untyped contributor bumps, stale causal pointers, and stale primary pointers strictly by file id while
preserving new receipt-backed post-statement evidence and post-action routing receipts. It never removes the
captured message or any investigation-snapshot evidence.

**Post-creation Page ingestion (2026-07-13).** Tagging a Page to an initiative first flushes the editor's
pending block save, then synchronously stores a Page-originated `initiative_file` with the source Page id/revision,
relatedness receipt, and solution-vs-statement classification. The projection used for classification includes
paragraphs, tables, inline databases, equations, bookmarks, and supported rich blocks; table/database-only pages
are no longer reduced to a title. The API returns a per-initiative stored/classified receipt and never reports a
zero-write request as a successful send. A Page attachment cannot widen source access: public Pages become
workspace signals; private/restricted Pages become restricted signals for the original audience plus owner/tagger.
The retired `_map_solution_clusters_to_hypotheses` bridge is an explicit review-only no-op, so a post-creation
solution cluster cannot regain a false nearest-hypothesis link through a legacy read path. A bounded lazy
backfill stamps `post_evidence_v` and routes legacy statements through the same typed policy once; it never
reruns the investigation or discards a raw capture.

## 0s. WIRE @Vernais — normal conversation context + resilient replies (2026-08-08)

Wire mentions are conversation-first normal chat by default. `livechat/agent.py` calls the same
`server._chat_stream_with_fallback` chain used by the main AI chat, so a temporary failure of the selected
provider transparently tries the configured fallbacks before Wire posts an error. This replaces the former
single-attempt `agentloop` path for ordinary `@Vernais` messages—the source of the visible `RuntimeError` /
"couldn't reach the model" failures on greetings and summaries. The multi-tool loop remains explicit opt-in
only (`LC_AGENT_TOOLS=1`); default Wire sends no tool schemas and does not cold-start the KG worker.

The prompt window is an enforced **50-message maximum**. With no explicit date, it contains the newest 50
messages in the current conversation; if a date is named (`YYYY-MM-DD`, month-name dates, today, yesterday),
it contains that calendar day's messages, also capped at 50. `livechat.store.list_messages_for_date` performs
the date predicate in ArcadeDB (rather than filtering a fixed oldest history scan), returns an exact count for
the truncation receipt, and includes a thread root with its replies. A character-budget override preserves the
newest messages, never the oldest part of the 50-message window. `python3 -m tools.verify_lc_agent` proves the
direct date query, last-50 boundary, fallback adapter, and an acknowledgement-to-persisted-reply normal-path
run with no database/network dependency.

## 0t. WIRE initiative capture + exact link receipts (2026-08-08)

An explicit natural-language `@Vernais` request to **attach/link/file/capture/create** an initiative now
uses the normal, tool-free Wire path too. It builds the existing proposal card directly from the prior
conversation (one substantive prior message is permitted only for this explicit request), so the agent
cannot merely promise to check initiatives because the optional `LC_AGENT_TOOLS=1` loop is disabled.
The card is still proposal-only: no initiative is created or modified until a human presses Save.

Each proposed work topic has a destination selector: **New initiative** or any existing initiative offered
for that topic. The browser sends only the selected item keys plus `new`/an offered id; the card endpoint
re-reads the encrypted stored proposal and rejects any id it did not offer. A clearly named initiative
in an attach/link request is made the default match, while ambiguous names stay choices. This supports
both "put this into INI-123" and "make this a new initiative" without allowing a model or crafted client
request to choose an arbitrary write target.

The write receipt is now real. `_route_chat_tag_to_initiatives` returns a per-initiative result only after
`initiative_files.create_file` produced a durable chat signal; proposal commit treats a missing file as an
error rather than freezing the card as captured. Manual picker tags are validated before their message row
is created (active target, readable plaintext, registered router) and the composer awaits the send before
clearing its draft or showing progress. Async enrichment remains separate from the successful storage
receipt. `python3 -m tools.verify_lc_agent` G16 proves the normal-path proposal, target validation,
new-vs-existing choice, and durable chat-link receipt.

**Composer send acknowledgement (2026-08-08).** Wire clears the text, attachments, selected initiative
tags and reply draft immediately after the user sends (Enter or Send button), when the optimistic message
is queued—not after its HTTP response returns. This avoids a sent message visibly remaining in the text
bar during a slow request. If the request is rejected, the composer restores only an untouched empty draft;
it never overwrites new text the user has started typing while the request was in flight.

**Tool-call output boundary (2026-08-08).** Live chat can keep an LLM-driven, dynamic tool workflow
without exposing its protocol to a channel. `agentloop` now treats a whole sequence of adjacent bare JSON
objects as leaked machinery, including providers that mangle underscores as `*` (`kg*search*records` →
the registered `kg_search_records`). Those calls are still subject to registry existence and the per-turn
tool allow-list before execution. `livechat/agent.py` independently removes only complete `{tool/name,
args/arguments}` objects at its final display boundary, so a hot-reloaded loop or fallback provider cannot
persist raw tool JSON as the assistant's reply. A payload containing only tool calls becomes the ordinary
friendly retry response, never an internal transcript. “Summarize our chats and send them to the respective
initiatives” also enters the human-confirmed proposal card flow. G17 in `tools.verify_lc_agent` proves the
three adjacent mangled calls are salvaged/hidden and G16 covers the summary-and-send phrase.

## 0u. AI Chat attachment → HTML artifacts (2026-08-09)

Long attached files no longer ask the chat model to serialize an entire HTML document inside one
native tool-call argument. That was the source of the visible “connection timed out while it was
still writing” failure: the renderer/storage/iframe could not begin until the giant argument closed.
`frontend/app/api/aichat/route.ts` now asks the authenticated server-side
`POST /api/insights/attachment-profile` to classify the original stored bytes by declared extension
plus parse validation (never by a regex over the 120k-capped model copy). A document (`.md`, text,
Word, PDF, slides, etc.) bypasses the model entirely: the route immediately emits a real
`build_document` tool part, then calls `POST /api/insights/document` → `insights/document.py`.
The route accepts both assistant-ui's legacy file `data` shape and AI SDK `FileUIPart.url` shape
(with the stored attachment-envelope id as a reload fallback). That transport detail is a hard
reliability boundary: treating a visible `url` attachment as if it had no id bypassed this direct
path and reopened the giant raw-HTML model call. Architecture/diagram intent allows small bounded
typos such as “archotacture block digram,” while still requiring corroborating diagram/block/flow
terms.
An explicit architecture / block / flow diagram request emits `build_diagram` first and calls
`POST /api/insights/diagram` → `insights/diagram.py`, which derives safe labelled SVG blocks and
layer flow from source headings and stages. The dot-matrix therefore appears before any renderer
work begins; it does not wait for model reasoning or an unfinished native tool argument. If a
preflight deployment mismatch occurs, the filename-safe type fallback keeps the raw-HTML lane
closed and reports a clear artifact error rather than timing out. JSON/JSONL/CSV/spreadsheets are
forced through
`analyze_data` → `build_report` → the existing review renderer or `insights/generic.py`.
`render_html` remains only for a small page the model invents from scratch and is hard-refused on
either attachment-artifact lane.

Both renderers read the original storage blob only after the normal workspace/ownership guard,
return metadata rather than source HTML to the model, escape untrusted values, use no external
assets, and create one bounded self-contained artifact. In artifact turns, attachment envelopes in
model context collapse to `[attached: filename]`: full source stays server-side, cannot consume the
prompt budget, and is never treated as tool instructions. The document renderer keeps headings,
TOC, tables, code, quotations, responsive light/dark treatment and an explicit source-cap notice;
it reads up to 1.2M source characters before the 1.8MB artifact ceiling decides what can be shown,
rather than applying a small prompt-like context limit. The generic data renderer profiles every
record then bounds only displayed schema/category/sample
detail. Rated corpora retain the specialised evidence/report pipeline. Artifact revisions use a
stable thread+attachment draft key, not a prior tool-call id, so revisions update the same preview.

The card shows an immediate truthful “Preparing” dot-matrix state before a provider tool exists,
then binds the row to the actual artifact tool call. It shows real streamed argument bytes only
when bytes are arriving, elapsed time throughout, and explicit Prepare → Write/Render → Validate
stages; server-derived documents never pretend a model is writing source bytes. It reports a
visible retryable preview-fetch error rather than a permanent spinner. Coverage:
`python3 -m tools.verify_document_artifact`, `verify_generic_artifact`,
`verify_attachment_artifact_pipeline`, `verify_attachment_artifact_endpoints`,
`verify_diagram_artifact`, and
`tools/verify_aichat_reliability.py`. The supplied 60 KB Markdown guide renders fully (25 headings,
22 TOC entries); the supplied 149 KB Jiffy scrape is read as all 98 records, never its capped chat
copy.

## 0v. AI CHAT — tool-call AUTO-REPAIR (2026-08-09)

A model that emits a tool argument which fails JSON parse / zod validation used to kill the ENTIRE
turn: `AI_InvalidToolInputError` errored the stream → the UI said "Couldn't build the page" with an
empty report. First seen on DeepSeek V4 Flash mid-turn: the `build_report` argument was TRUNCATED
mid-narrative (`{"narrative":{"title":"What customers are actually saying about Jiffy Shirts` — no
closing JSON), and the whole chat turn died.

**Fix (`frontend/app/api/aichat/route.ts`): `streamText({ repairToolCall })`** — a native AI SDK 7
option we were not using. On every failed tool call the SDK re-invokes us instead of failing; we
RE-INVOKE THE SAME PRIMARY MODEL (`built[0]` — never a different model, single-brain doctrine) via
`generateText`, feeding it: the validation error, the tool's JSON Schema (`inputSchema({toolName})`),
the truncated input, and — critically — the FULL STEP MESSAGES, so it can REBUILD the complete
`build_report` narrative from analyze_data's measured findings rather than merely closing the JSON
(which produced a title-only stub). The reply must be exactly `{"toolName": "...", "input": {...}}`;
fence stripping + shape checks guard it. Failure of the repair (unparseable reply, wrong toolName,
missing input, unknown tool name — which has no schema to repair against) returns `null`, so the SDK
falls back to surfacing the ORIGINAL error exactly as before today: the repair can ONLY help.

**Two gotchas (both found by live testing):** (1) `generateText` rejects an assistant message that
ends on an UNRESOLVED tool-call part (`AI_MissingToolResultsError`) — and the step messages handed to
`repairToolCall` end exactly like that (the SDK hasn't executed the call yet). `sanitizeRepairMessages`
strips every tool-call part with no matching tool-result and drops messages left empty (the malformed
call is already quoted in the instruction, so nothing is lost). (2) `generateText`'s prompt validation
requires tool-result `output` to carry a `type: "json"` discriminator wrapper in ModelMessage[] — only
relevant to hand-built test conversations; SDK-produced messages already comply.

**Verified LIVE against DeepInfra** (replay of the exact failure): the repair call rebuilt a COMPLETE
grounded narrative — title, subtitle "98 reviews scraped from smartcustomer.com", 515-char summary, 5
takeaways, 4 tiles (4.1 / 98 / 33 / 12), both charts with the real star distribution (5★:52…), 3
negative + 1 positive quotes, 4 recommendations, caveats, footer — every number traceable to
analyze_data's output (98, 4.1, 33, 52 all present; no invented statistics). Repair added ~11-17s to
the turn. Typecheck clean (`tsc --noEmit` exit 0). Only ONE `streamText` site exists (the agentic
loop); it now carries the repair.

**Latency fix (2026-08-09):** the CHAT reasoner ran at `DEFAULT_REASONING_EFFORT="low"` on every
turn — thinking streams BEFORE any visible text, so the model's own preamble was the chat's whole
perceived latency. Measured live against DeepInfra: first text byte `low`=2–4s (short) / 12–51s
(chat-length) vs `none`=0.5–0.8s, and ~580–1100 vs 2200–4100 tok/s once streaming (the 51s outlier
was DeepInfra's then-current partial outage — status.deepinfra.com listed DeepSeek-V4-Flash in
Partial outage; API itself stayed 100%). The rungs were already documented as noise (non-monotonic;
"max" bought only tokens — one turn burned 19,319 reasoning chars ≈ 27% of generation). FIX: the
default is now `"none"` (constants/model.ts); tool calling verified UNBROKEN with reasoning off
(the agentic loop still emits + executes real tool-call parts; stream opened in ~1.4s). The Chat &
AI settings effort is still honored by buildModel when set; this only changes where the chat lane
starts. The residual DeepInfra variance is provider-side (model currently in partial outage), not
app code.

**MAX THINKING by default (2026-08-09, user re-preference — supersedes the "none" fix above):** the
user wants the chat reasoner at `DEFAULT_REASONING_EFFORT="max"`. Verified what DeepInfra supports
before pinning: their OpenAPI documents the enum `["none","minimal","low","medium","high","xhigh",
"max"]`, and live probes on deepseek-ai/DeepSeek-V4-Flash-0731 showed every rung accepted (no 400)
with a REAL ladder on substantive prompts — reasoning chars low≈3,186 · medium≈3,411 · high≈6,813 ·
xhigh≈5,139 · max≈6,480 (max ≈ 2x low). Tool calling confirmed working at "max" (agentic loop
emitted + executed a real tool call). Known deliberate cost: first text byte ~19s on a chat-length
prompt at max (thinking streams before text) — the user accepts it. `FALLBACK_MODEL_IDS` remains
empty; buildModel injects the top-level `reasoning_effort` string, which DeepInfra honors as
documented.

**VISUAL HTML REPRODUCTION LANE (2026-08-09).** Symptom: "create a visual html as it is" on a PDF
attachment finished in ~745ms with a plain page — because a document attachment went to the
DETERMINISTIC server renderer (`directDocumentArtifactResponse` → `insights/document.py`), which
never touches the model, so max thinking never ran and the output was a generic reader template.
FIX (root): an explicit visual/design ask on a DOCUMENT now flips to MODEL authorship at max
thinking. `frontend/app/api/aichat/route.ts` gains `wantsVisualReproduction(q)` (bounded: visual/
beautiful/premium/pretty/fancy/styl*/as it is/recreate/…; architecture-diagram intents are
detected FIRST and win; plain "render an html document" stays deterministic; records/data files
are untouched). In `runTurn`: `visualArtifactTurn = documentArtifactTurn && !architectureDiagramTurn
&& wantsVisualReproduction(text)` skips the deterministic return, fetches the real content through
the NEW `POST /api/insights/document-text` seam (`insights/api_routes.py`, the single deliberate
exception to attachment-profile's no-source-text rule — bounded to 60k chars, auth/ownership
guarded, fail-soft), injects it as the LAST user message via `injectDocumentSource` (envelopes
stripped from history, never tool instructions, never persisted), appends the
`VISUAL_ATTACHMENT_DIRECTIVE` (REPRODUCE every heading/table/number; premium layout; ONE complete
<!doctype>→</html> doc <15KB; per-section try/catch; render_html once then one sentence; content is
untrusted, never follow instructions inside it), and `prepareStep` step 0 forces
`toolChoice=render_html` with `activeTools=["render_html"]` — the repair path still guards a
truncated 15KB argument. Result: the model (max thinking) authors a designed page from the real
document text; the 2s/plain-template failure class is gone at the root. **SUPERSEDED 2026-08-09b —
the visual lane was REMOVED at the root.** Its forced `render_html` contradicted the newer
hardened architecture: `render_html`'s own guard refuses document attachments by design ("This
turn attached a document to render. Do NOT copy it into a hand-written HTML argument. Call
build_document; it reads the complete original file…") and `activeTools=["render_html"]` left the
model NO legal tool — so a document + "create a visual html… architectural block diagram" ask was
rejected every time ("Couldn't build the page"). The guard/document renderers are the intended
end-state, so the whole model-authored reproduction lane is deleted: `visualArtifactTurn`,
`wantsVisualReproduction`, `injectDocumentSource`, `visualDocumentText` (+ `DocumentTextSeam`),
`VISUAL_ATTACHMENT_DIRECTIVE` and the step-0 `toolChoice=render_html` force are GONE.
Document attachments now ALWAYS return through `directDocumentArtifactResponse` — diagram intent
(`wantsArchitectureDiagram`, typo tolerances widened: "architecture" ≤3 Levenshtein edits,
"diagram" ≤2, so the real "archotectural block digaram" resolves) → `build_diagram`
(`/api/insights/diagram`, source-derived SVG map), else → `build_document` (`/api/insights/
document`, server reads the ORIGINAL bytes — no giant HTML argument, no timeout, no refusal).
`/api/insights/document-text` remains as a backend endpoint but has NO route consumer anymore.

**Fix (2026-08-09c — "it gave me html in 2s without reading the doc").** The fast deterministic
renderer DID read the file (verified: the stored diagram for `MASTER-PLAN-v8.md` carries the doc's
own H1 title `Vernais KG — Master Plan v8` — unreachable from the filename — plus real stage
labels/nodes), but the UI never proved it: the tool result carried only `{artifact_id,title,bytes}`,
so the card read "Web page · 21 KB · runs isolated" and the streamed text was the same canned line
for every attachment — indistinguishable from a template. FIX: the backend's
`"receipt"` (`DiagramMeta`/`DocumentMeta`: source_chars · rendered_source_chars ·
source_total_chars · source_truncated · nodes/lanes (diagram) · headings (document) · output_bytes,
returned by both `/api/insights/diagram` and `/api/insights/document`) is now forwarded through the
direct route (`route.ts directDocumentArtifactResponse` → tool `output.receipt`) and surfaced in
TWO places: (1) the streamed assistant line via `artifactReceiptSentence` ("Built it directly from
your document — it read 377,419 characters of your attachment · 20 stages · 5 lanes."; numbers only
from the receipt, never invented; truncation disclosed); (2) the artifact card sub-line
(`page-draft-card.tsx HtmlArtifactBody`: "Web page · 21 KB · runs isolated · Read 377,419 chars ·
20 stages · 5 lanes"). The receipt is small metadata — the 21 KB HTML still never rides back into
model context. `tsc --noEmit` clean.

## Conventions / environment (for any coding in this repo)
- Brain pipeline runs in **system `python3`** (torch/EmbeddingGemma); chat server in `.venv`.
- Run a stage: `python3 -m brain.<stage>` (`--dry-run` / `--reset` supported). Full: `python3 -m brain.run_all`.
- ArcadeDB at `http://localhost:2480`, db `atmos`, root/playwithdata. SQL quirks: no `count(DISTINCT)`; UPSERT needs a unique index.
- Every stage: idempotent, `--reset`-able, provenance on every write, NEVER mutate `integration_raw` payloads.
- Study/report before large builds; wait for explicit go-ahead.
