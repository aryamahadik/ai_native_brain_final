# EVIDENCE ANALYST — agentic, scale-proof event intelligence (final plan)

Goal: replace bulk event scanning with a Claude-style agentic layer that enters the KG
through topics, samples a little, learns the data's semantics, then measures with targeted
DB aggregates — for BOTH investigations and follow-up questions. Works identically at 540
events or 50 million. The causal layer (doctrine prompt, R0–R11 reasoning, jury, NLI gate)
is NOT touched.

---

## 0. Non-negotiable principles (carried from CLAUDE.md)

1. **No hallucinated numbers.** Every count/percentage in an answer must be the verbatim
   result of a logged tool call, carried with its filter recipe (the receipt). The LLM
   never re-counts, never estimates, never summarizes a list by hand.
2. **Nothing hardcoded.** No fixed outcome vocabulary ("Checkout Failed" = failure),
   no fixed time windows, no fixed event-name lists. Semantics are DISCOVERED per query
   by sampling real records; all budgets/caps are env knobs.
3. **Cheap on the bulk, LLM on the hard 5%.** Counting happens in ArcadeDB aggregates
   (zero LLM tokens, zero row reads in Python). The LLM only decides WHAT to count.
4. **Derive, never store.** Outcome maps, time windows, and scope live per-investigation
   (the evidence frame), not in the KG.
5. **Honest failure.** Budget exhausted / tool error → "not measured", never a guess.

---

## 1. Diagnosis — what the code does today (verified in source)

| Piece | File | Behavior | Problem at scale |
|---|---|---|---|
| Events stage R5.5 | `brain/read/events.py` | Walks EVERY telemetry signal (`_event_signal_ids` → `_record` per row), classifies with a hardcoded vocabulary (`_classify`, `_EVENT_NAME_KEYS`), emits fixed E-lines (total/users/failures/version split/top errors) | Reads all rows (540 today, impossible at 1M+); lenses frozen; runs BEFORE reasoning so it can't measure what the verdict needs; can't know "Purchase = success for this query" |
| R8.5 agent | `brain/read/agent.py` | Real ReAct loop, tools: `search_integration`, `get_node`, `aggregate_events`, `finish` | Tools too coarse; no breakdown/sample tools; findings feed synth but numbers don't become E-receipts |
| Lookup route | `brain/read/lookup_agent.py` + `lookup_tools.py` | Tool-based multi-filter search | Frame-blind: every follow-up is a fresh keyword search. "How many DTF purchase success from mixpanel" returned 200 → 120 → 33-listed-as-20: filters recomposed from scratch each turn, and the LLM hand-summarized a tool count |
| Time scoping | `recall_universe.py` `_densest_window` | Static densest-cluster trim at recall time | Statistical, not causal — the window the VERDICT needs (before/after the trigger) is only known after R8 |

The four wrong follow-up counts in the live transcript are the load-bearing proof: the
KG had the data, the tools existed, but no shared frame + no receipt discipline.

---

## 2. Target architecture

### 2a. The shared tool belt (deterministic, DB-side)

One module (`brain/read/evidence_tools.py`) used by the investigation agent AND the
lookup/follow-up route. All tools return `{result, filter_recipe, record_ids?, sql}` —
the receipt travels with the number.

| Tool | What it does | Scale property |
|---|---|---|
| `topics(query_vec)` | Top-k topic/umbrella nodes by cosine + member counts | Index entry — never scans rows |
| `topic_members(topic, node_type?, integration?, limit)` | Member ids via HAS_TOPIC edges | Edge traversal, bounded |
| `sample(filters, n≈5)` | Fetch n FULL records (normalized_text + structured_fields) | Tiny reads, schema discovery |
| `count(filters)` | `SELECT count(*)` over `signal_clean`/`kg_nodes` with structured-field predicates | Pure aggregate — millions OK |
| `breakdown(filters, by, top_n)` | `SELECT field, count(*) GROUP BY` | Pure aggregate |
| `timeline_density(filters, bucket)` | Counts per time bucket | Aggregate; finds spikes without reading |
| `entity_neighbors(entity_id, edge_types?)` | KG traversal | Bounded |
| `records_search(text, filters)` | Existing lookup search, kept | Bounded |

Filters = composable dict: integration(s), stream, event-name pattern, version, platform,
outcome-field predicates, entity id, time range. Field names are NOT hardcoded — the
agent learns them from `sample()` per integration (mixpanel says `event=Purchase`,
amplitude says `event_type=Checkout Error`; discovered, not assumed).

### 2b. The agent loop — sample → confidence → aggregate

Budgeted ReAct pass (extends `agent.py`):
1. Enter via `topics()` / anchors (the KG's own organization is the index).
2. `sample()` a handful of members per relevant (integration, stream) to learn semantics
   — what failure/success/version/platform look like HERE.
3. Build the query's **outcome map** (e.g. "success ≔ mixpanel Purchase events") — stored
   in the frame with the sample ids that justify it.
4. Issue `count()`/`breakdown()`/`timeline_density()` with verified filters.
5. Emit E-lines as receipts: `E3 = count(integration=mixpanel, event=Checkout Failed,
   version=v2.2.1V) → 62` (recipe stored alongside the number).

Budgets (env knobs, all dynamic): `EVIDENCE_MAX_TOOL_CALLS` (default ~10),
`EVIDENCE_MAX_SAMPLED_ROWS` (~40), `EVIDENCE_WALL_CLOCK_SEC` (slice inside the synth
runway), `EVIDENCE_MAX_BREAKDOWN_CARDINALITY`.

### 2c. Measure-then-write (fixes the timing problem)

The reasoning happens at the end — so measurement becomes demand-driven, two passes:

- **Pass 1 (pre-R8, replaces today's R5.5 output):** coarse, topic-scoped — totals,
  per-integration density, candidate version/error breakdowns. Enough for hypotheses.
- **Pass 2 (post-R8, pre-synth):** R8's ledger names the trigger record and window
  (e.g. F22 → May 20). The agent derives before/after windows FROM the trigger and
  measures exactly what the verdict needs: pre-window vs post-window counts, per-version
  failure rates, named-error attribution share. These become the E-lines synth cites.
- The static `_densest_window` trim remains recall plumbing only; measured windows come
  from the reasoner's own trigger. (Edge case: no trigger found → pass 2 falls back to
  the recall window, labeled as such in the receipt.)

### 2d. Evidence frame + follow-up inheritance

Persist with the thread (extends the existing `evidence_payload`):
topics entered · integrations · time window(s) · version tags · entity ids · the outcome
map (with sample receipts) · every E-line's filter recipe · scope definition ("the 540").

Follow-up routing: when a question references the investigation ("of those", "how many
from mixpanel", "DTF success"), the lookup agent receives the frame and COMPOSES filters
(frame ∩ query) instead of re-searching from keywords. "How many of those are from
mixpanel" = `count(frame.scope ∩ integration=mixpanel)` — one number, consistent forever.
The model's prose answer must equal the tool's count (renderer asserts; mismatch → show
tool count). Edge cases: question outside the frame → agent says it's answering globally,
not "of those"; multiple prior investigations in thread → latest frame wins, earlier
referencable by name; frame missing (old threads) → current behavior.

### 2e. Determinism & audit

Tools are deterministic SQL; the loop transcript (tool, input, result, ms) is persisted
like today's `agent.py` transcript; every E-line reproducible by replaying its recipe.
`eval_harness --consistency` extends: re-run each recipe → number must match the answer.

### 2f. Scale posture (the millions story)

No stage reads all events: topics bound entry, aggregates do the counting, samples are
O(5) per semantic question, breakdowns are GROUP BY with TOP-N. Required DB hygiene:
indexes on `signal_clean(integration, stream)` + timestamp-bearing structured fields
(verify ArcadeDB index usage with EXPLAIN before flipping the flag at scale).

---

## 3. Execution phases

**Phase 1 — Tool belt.** Build `evidence_tools.py` (count/breakdown/sample/timeline_density/
topic_members + filter compiler over `structured_fields`), read-only, provenance receipts
on every result. Unit-verify each against hand-SQL on atmos_kg. Add the knobs to config.
*Exit test:* the four follow-up questions from the live transcript, answered by direct
tool composition, return coherent numbers (62 mixpanel checkout-failed; purchase-success
counts consistent run-to-run).

**Phase 2 — Agent upgrade + measure-then-write.** Wire the belt into `agent.py`; add the
sample→outcome-map→aggregate protocol to its system prompt; split R5.5 into pass-1
(coarse) + pass-2 (post-R8, trigger-derived windows); E-lines become recipe-carrying
receipts; synth cites only receipt numbers (casefile arithmetic check extends to verify
prose numbers == receipt numbers). Flag: `READ_EVIDENCE_AGENT` (default off until verified).
*Exit test:* full investigation with flag on — same verdict quality, E-lines all carry
recipes, prose numbers match receipts, wall-clock within runway.

**Phase 3 — Frame + follow-ups.** Persist the frame with the thread; lookup agent accepts
+ composes it; renderer asserts prose-count == tool-count. *Exit test:* the exact pasted
follow-up sequence (total → mixpanel → DTF success → purchase) returns frame-consistent
numbers with receipts shown.

**Phase 4 — Flag flip + scale test.** Synthetic load (clone events to ~1M rows in a
sandbox DB), EXPLAIN-verify index usage, measure tool latencies, then default
`READ_EVIDENCE_AGENT=1`; keep `events.py` scan as `READ_EVENTS_LEGACY=1` fallback.
*Exit test:* investigation on the 1M sandbox completes within budget; counts exact.

**Phase 5 — Golden suite + docs.** The transcript's follow-up fiasco becomes a regression
test in `eval_harness`; consistency mode replays all recipes; CLAUDE.md §0h documents the
layer; memory updated.

---

## 4. Edge cases (explicit)

- **Sparse/contentless structured records:** sampling shows empty text → agent relies on
  structured fields only; never infers outcome from absence (counts "unattributed").
- **Conflicting schemas across integrations:** outcome map is PER (integration, stream);
  never reused across tools without a fresh sample receipt.
- **High-cardinality breakdowns:** capped TOP-N + explicit "+N other values" in the receipt
  (no silent truncation).
- **Empty topic entry (telemetry honestly untopiced):** agent falls back to
  integration+stream entry, notes the weaker scoping in the receipt.
- **Tool failure / DB timeout:** retry once, then "not measured" — the synth doctrine
  already handles missing data honestly.
- **Budget exhaustion mid-loop:** emit what was measured + an explicit unmeasured list.
- **Contradictory frame ∩ query (e.g. "of those" but filters disjoint):** agent states the
  intersection is empty and offers the global count separately.
- **Clock-less records:** timeline_density skips them but REPORTS the skipped share.

## 5. What does NOT change

Doctrine prompt (verbatim), R0–R4 recall, jury engine, R6–R9, kimi synthesis + NLI gate,
casefile contract (extended, not altered), viz contract-row pipeline, delivery-guarantee
stack (SIGINT shield, keepalive, detached drain, runway).
