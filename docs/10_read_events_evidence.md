# Read Path · Evidence Tools, Event Intelligence & Lookup

## Thesis

This subsystem is the measurement spine of the Atmos Investigator: it converts the jury's grounded survivors — a few dozen signals that survived the R0–R5 filter — into exact, auditable counts, before/after comparisons, and outcome breakdowns that the synthesis model is forbidden to contradict. Eight modules work as a layered stack: `evidence_tools.py` owns the deterministic outcome vocabulary and the receipt-carrying DB primitives; `measure.py` fires those primitives in a post-reasoning pass to produce numbered M-lines injected verbatim into the synthesis prompt; `events.py` scopes telemetry retrieval to graph-connected signals only (not all 900k rows), bridges the funnel gap between success-side and failure-side topic clusters via an LLM selector, and feeds the same classified records to both the investigation and the lookup agent; `lookup_agent.py` is the full tool-using AI agent for the fast `R0=lookup` route, with a deterministic guard layer that enforces the right integration, field filters, and count discipline regardless of what the LLM decided; `lookup_tools.py` is the zero-LLM, zero-DB-per-query retrieval engine beneath it (in-memory KG, one EmbeddingGemma forward pass, synonym-expanded field filters across all 18 tool vocabularies); `tools.py` exposes the pure graph-math primitives — timeline, path-finding, compare, PPR re-seeding — that the R8 reasoner uses to connect dots without calling an LLM; `integration_plan.py` is the zero-LLM R3.2 router that ranks the 18 integrations before the first tool call is made; and `golden_evidence.py` locks every count-mutation and follow-up-coherence bug as a permanent executable regression. The moat is this: every number the Investigator publishes is a DB-side count with a machine-readable filter recipe, a `server_side` flag, and a `capped` declaration — it cannot be hallucinated, and it can be reproduced in one SQL query. Competing RAG systems cite model-generated figures; Atmos cites receipts.

---

## Architecture & data flow

The subsystem inserts between the jury output and the synthesis prompt, and also handles the entire `lookup` route independently.

```
R5 NODE-JURY → reduced survivor set
        │
        ├─► integration_plan.py  (R3.2)
        │     Four-signal scorer: named-tool boost + KG density + keyword-intent rules
        │     + embedding cosine → ranked priority map for all downstream stages
        │
        ├─► events.py  intelligent_scan (R5.5)
        │     enters KG from survivors → topic enumeration → LLM topic selector (both
        │     sides of funnel) → entity-connected events → hub guard → _build_result
        │     shared aggregator (outcome vocab imported from evidence_tools)
        │
        ├─► measure.py  run()  (post-R8)
        │     _trigger_ts (ledger → ref_to_id → kg.signal_timestamp) → 4-tier window
        │     (trigger / survivor-cluster / recall / corpus-wide) →
        │     evidence_tools.count + classify_events + breakdown per integration →
        │     M-line strings + receipts → injected into synthesis prompt
        │
        ├─► tools.py  (R8 / detective dossier)
        │     Pure graph math over in-memory KG: timeline, find_path (trust-weighted
        │     Dijkstra, max_hops=6), compare (neighbor-set intersection), expand_node,
        │     explore_topic (dual-seed PPR re-entry), search_facts, rank_relevant
        │     No LLM calls, no DB I/O
        │
        └─► R10 synthesis → NLI gate → final answer
                (M-lines embedded in gpt-oss-120b user prompt; model cites verbatim)

─────────────────────────────────────────────────────────────────
R0 router → route="lookup"
        │
        └─► lookup_agent.py  run()
              _understand (deterministic parse: integrations, field_filters, time,
                outcome_intent) → outcome fast path OR agent loop (≤4 steps):
              │
              ├─► evidence_tools: count/breakdown/classify_events/sample (belt tools)
              │     FieldIndex auto-discovers (integration, stream) schema from real rows
              │     _pair_like JSON-string LIKE strategy (no DB index on structured_fields)
              │     Every result: {value, recipe, sql, server_side, capped}
              │
              └─► lookup_tools: search_records / multi_integration_search
                    In-memory KG, five filter stages (integration → semantic → keyword →
                    field_filters → date window), per-integration depth cap (no starvation),
                    lazy record construction, synonym-expanded field vocab

─────────────────────────────────────────────────────────────────
evidence_tools._FAIL_RX / _OK_RX / _FAIL_VALUES / _OK_VALUES
        (shared vocabulary imported by events.py → investigation counts == lookup counts)

golden_evidence.py  ─ CI regression: 11 checks locking count-mutation and
                       follow-up-coherence bugs as permanent assertions
```

**Key shared DB tables (all read-only):**
- `signal_clean` — 2,182+ deduplicated signals; `structured_fields` stored as JSON string (the `_pair_like` LIKE strategy works around no index on this column)
- `kg_nodes`, `kg_edges` — topic membership traversal (`HAS_TOPIC`, `MENTIONS`, `REL_*`); ArcadeDB edge endpoints accessed via `outV()`/`inV()` (not `out.x`/`in.x` which silently returns null)

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [events.md](files/read_events_evidence/events.md) | Investigation-scoped telemetry quantifier; primary R5.5 stage | LLM topic selector bridges success/failure funnel split that cosine cannot span; `_build_result` is shared with lookup so investigation counts == lookup counts |
| [evidence_tools.md](files/read_events_evidence/evidence_tools.md) | Receipt-carrying evidence tool belt; foundation for all counts | Every number ships with its filter recipe, SQL, `server_side` flag, and `capped` status — the audit trail competitors cannot replicate |
| [measure.md](files/read_events_evidence/measure.md) | Post-R8 measurement pass; converts verdict into M-lines | Injects DB-backed before/after counts into the synthesis prompt, making the synthesis model's arithmetic physically impossible to hallucinate |
| [lookup_agent.md](files/read_events_evidence/lookup_agent.md) | Tool-using AI agent for the fast lookup route | `_guard_args` deterministic override layer means no matter what the LLM decides, the named integration is always included and a count question never issues a vector search |
| [lookup_tools.md](files/read_events_evidence/lookup_tools.md) | Zero-LLM, in-memory record retrieval over 18 integrations | One embedding call reused across all 18 per-integration fan-out legs; recency queries bypass semantic cap entirely; lazy record construction is O(page), not O(result set) |
| [tools.md](files/read_events_evidence/tools.md) | Pure graph-math toolbox for R8 reasoner and detective dossier | `find_path` uses trust-weighted Dijkstra (REFERENCES=1.0 > SHARED_ENTITY=0.9 > … > TEMPORAL_NEAR=0.4) so paths maximize grounded evidence; zero LLM calls inside any primitive |
| [integration_plan.md](files/read_events_evidence/integration_plan.md) | R3.2 zero-LLM integration priority router | Four-signal scorer (named-tool, KG density, keyword-intent, embedding cosine) ranks all 18 integrations before any tool call, preventing global-sweep explosions and cross-tool contamination |
| [golden_evidence.md](files/read_events_evidence/golden_evidence.md) | Permanent regression suite for the evidence layer | Encodes the "200→120→33-as-20" live follow-up fiasco as 11 executable assertions; ratio-based where corpus varies, exact where structural |

---

## Deep dive

### events.py

`events.py` is the telemetry quantification layer inserted at stage R5.5, after jury reduction and before PCST bound. Its primary path — `intelligent_scan` — enters the KG from the jury's surviving signals, enumerates all topic nodes containing at least `READ_EVENT_TOPIC_MIN` (default 3) telemetry members, and hands the numbered listing to `gpt-oss-120b` for a funnel topic selection call. The selector is critical: the KG deliberately clusters success-side events (Mixpanel `Purchase`) and failure-side events (Mixpanel `Checkout Failed`) into separate entity-disjoint topic nodes because they share no resolved entities. A cosine-seeded scan from failure survivors would return 7 successes against a true 138; the LLM selector picks both sides of the funnel explicitly from the labeled listing (`0: Purchase Events | 33✓/0✗ | 63 records` vs `1: Checkout PromoValidationError | 0✓/62✗ | 62 records`). Scope = selected topic members ∪ entity-connected events (with hub guard `READ_EVENT_ENTITY_HUB_MAX=400` to stop a generic entity like `v2.2.1` from over-pulling). Scope is sorted by signal_id before the `READ_EVENT_AGG_MAX=20,000` cap for run-to-run determinism.

Both `intelligent_scan` and the fallback `scan` converge on `_build_result` — the single shared aggregator that produces `total_events`, `by_event_name`, `version_breakdown` (two denominators: `failure_pct` of all tagged, `failure_pct_classified` of events with an explicit outcome), `success_by_name`, `top_errors`, and `sample_failures`. The two-denominator design is the "one denominator per E-line" doctrine: `evidence_lines` emits them as two separate lines so the NLI gate can verify arithmetic without the synthesis model recombining a packed sentence into the wrong fraction. Outcome classification is imported verbatim from `evidence_tools` (`_FAIL_VALUES`, `_OK_VALUES`, `_FAIL_RX`, `_OK_RX`) — the single source of truth guarantee that investigation counts and lookup counts are arithmetically identical by construction. The webhook double-count guard (`_dedup_mirror_streams`) eliminates the Stripe `events`/`charges` duplication that produced 30 failures instead of the true 17 in pre-fix testing.

### evidence_tools.py

`evidence_tools.py` is the foundation all measurement rests on. Its `FieldIndex` auto-discovers every `(integration, stream)` schema by sampling `EVIDENCE_INDEX_SAMPLE_N=8` real rows per pair, classifying each flattened key into five canonical dimensions (`event_name`, `version`, `platform`, `actor`, `outcome`) via regex, and caching the result against a corpus-signature string (`amplitude:127|github:201|...`). This covers all 75+ `(integration, stream)` pairs without a single hardcoded field name; adding a 19th integration requires no code change.

The filter compiler's `_pair_like` function is the core ArcadeDB workaround: because `structured_fields` is stored as a JSON string (not a parsed column), equality must be expressed as `structured_fields LIKE '%"status": "failed"%'`. A multi-agent audit (CLAUDE.md §0h) discovered that composite `(integration, stream)` indexes on this column returned 3,127 instead of 15,872 ground truth for `IN + LIKE` shaped queries — the LIKE strategy is the only correct approach. The `_residual_rows` path (used whenever a time-range filter is present) applies timestamp predicates row-side in Python after a capped DB fetch, and declares `capped=True` and `rows_scanned=cap` in the receipt when the corpus exceeds `EVIDENCE_SCAN_CAP=20,000`. The most important tool is `classify_events`: it runs `breakdown` on both the `event_name` and `outcome` dimensions (top 500 distinct values each), maps each value through `classify_value` (exact set lookup → regex — deterministic, no model), buckets into success/failure/neutral, deduplicates across dimensions, and returns the matched values with counts as the explicit proof that the number is grounded in specific event types like `Purchase=33`, `charges=53`, `Add-to-Cart=30`. The four compiled artefacts (`_FAIL_RX`, `_OK_RX`, `_FAIL_VALUES`, `_OK_VALUES`) are imported by `events.py` — one source of truth guaranteeing investigation and lookup classify identically.

### measure.py

`measure.py` fires after R8 hypothesize names a trigger and before R10 synthesis. Its `_trigger_ts` function resolves the R8 ledger's trigger reference (`trigger`/`trigger_ref`/`trigger_refs` keys) through `pack["ref_to_id"]` (the F-label → KG node ID map) to a real event timestamp via `kg.signal_timestamp` — honoring the "derive, never store" principle that no event clock lives in the KG. The four-tier window fallback (trigger-derived → 80th-percentile survivor-cluster via sliding-window minimum-span → recall window → corpus-wide) ensures the module always produces a labeled, auditable window. For each survivor integration (survivor-derived scope, not hardcoded), it calls `evidence_tools.count` for the total corpus count, the incident window count (`[trigger-24h, trigger+14d]`), and an equal-length pre-trigger comparison window — the three numbers needed for a grounded before/after spike statement. It also calls `classify_events(intent="both")` to discover success vs failure counts for the window, and `breakdown` for `event_name` and `version` dimensions. All results become numbered M-lines (`M2: stripe records in corpus = 47; in incident window = 31; in the equal window BEFORE the trigger = 12.`) injected directly into the gpt-oss-120b synthesis prompt, labeled "exact, receipt-backed." The synthesis model is instructed to cite them verbatim — this is the mechanism that prevents the single most common failure mode in LLM-over-data systems: confident wrong arithmetic.

### lookup_agent.py

`lookup_agent.py` is the full agentic fast path for `route="lookup"`: it handles "how many X", "list failed Y", "what are those 63 events" queries without running the 45–60 second investigation pipeline. Its architecture has two independent layers: a deterministic `_understand` parser (runs before any LLM call; extracts integrations, `outcome_intent`, `is_count`, `sort`, time window, `field_filters` using regex and `_FIELD_VOCAB`) and an LLM planning loop (≤4 steps of `_next_action` → `_run_tool`). The `_guard_args` function bridges them: it fills gaps in the LLM's args from the deterministic parse without overriding explicit model choices — guaranteeing that a named integration is always in the filter, a detected time window is always applied, and a count question never passes its full sentence as a semantic query string.

The outcome fast path (`_outcome_answer`) is the cleverest piece: it calls `_resolve_scope` first to determine whether to scope to KG topic members (when a subject is present, e.g. "checkout") or a named integration (when no subject), then calls `classify_events` to discover which concrete event names or status values mean the requested outcome, then fetches a confirmation sample by filtering to records matching the discovered `matched_set`. The grounded answer string always explains the discovery: `"Classified as success: Purchase (33), Add-to-Cart (30). (The data doesn't label events 'successful' — I identified the event types that mean success and counted those.)"`. The `_frame_from_context` parser reads the server-injected `[EVIDENCE FRAME]{json}` from prior investigations so follow-up queries (`"out of those, how many from stripe?"`) automatically compose the frame's integrations and time window with the current question — preventing the "49 issue-statuses across 18 tools" incoherence of a fresh cross-tool count. The duplicate-call prevention `tried` set (`(tool, json.dumps(args, sort_keys=True))` signatures) closes the infinite-retry failure mode.

### lookup_tools.py

`lookup_tools.py` is the retrieval substrate: a zero-LLM, zero-per-query-DB-round-trip engine that operates entirely against the in-memory KG snapshot. `search_records` composes up to five filter stages sequentially (integration/stream restrict → semantic cosine candidates via `kg.topk_signals` → keyword AND-filter → structured-field filters → date window), but crucially bypasses semantic pre-filtering entirely for `sort="latest"/"oldest"` — the measured fix for the "latest jira ticket was missing because it wasn't in the top-120 by cosine" bug. `_filterable_fields` is a two-pass field extractor: Pass 1 uses `config.LOOKUP_FIELD_PATHS` (a catalog grounded in real `structured_fields` payloads) for catalog-owned logical fields; Pass 2 uses `s_mapper` for typed auxiliary fields, guarded by `_RESERVED_FIELDS` to prevent s_mapper's generic `tail_type` from overwriting catalog entries. `_FIELD_SYNONYMS` handles cross-integration status vocabulary: `status=open` expands to Jira `"To Do"`, Linear `"In Progress"`, Sentry `"unresolved"`, Datadog `"active"` — 18 tools, one query. `multi_integration_search` enforces `per_integration=5` depth before global merging (no-starvation cross-tool fan-out) and reuses a single `_qvec` embedding across all 18 legs. Lazy record construction — `_record()` called only for the `limit`-sized page, not all `total` candidates — keeps per-query cost O(page).

### tools.py

`tools.py` is the pure graph-math toolbox the R8 reasoner and detective dossier call instead of LLMs. `timeline` filters node_ids to signals, deduplicates by seen-set, derives timestamps from `structured_fields` at query time (the "derive, never store" principle), sorts by Python `datetime` objects (not strings, so timezone-aware comparison is correct), and caps at `limit`. `find_path` uses `networkx.shortest_path(weight="cost")` where cost = inverse of edge trust (`REFERENCES=1.0, SHARED_ENTITY=0.9, REL_=0.8, MENTIONS=0.7, SIMILAR_TO=0.5, TEMPORAL_NEAR=0.4, navigational 0.2–0.3`) — the shortest path maximizes grounded evidence, not just topological distance. Each hop in the returned chain carries its `evidence_span` (exact quoted text from the source signal), making the chain auditable. A `max_hops=6` ceiling prevents spurious long chains from making anything "connected" to anything. `compare` is a set-intersection of one-hop neighbor sets — no math, just shared-entity surfacing. `explore_topic` is the cross-integration escape hatch: dual-seed PPR from both `topk_entities` and `topk_signals`, then propagate through graph topology — a Mixpanel event and a Stripe charge that share no direct KG edge but live near the same embedding point will both appear in the PPR neighborhood. Every function is deterministic (Dijkstra with fixed weights, set ops, sorted timestamps) and contains no LLM calls.

### integration_plan.py

`integration_plan.py` runs at R3.2, immediately after the scope stage, and scores all 18 integrations across four additive phases in pure Python: (1) named-tool boost (+4.0 for the first named integration, −0.5 decay per position, floored at +2.5); (2) scoped-signal density (share of in-scope signals, capped at +2.5); (3) keyword-intent rules (8 regex patterns matched against query + all sub-questions — including decomposed sub-questions so vague queries that decompose to "are there failed charges?" correctly surface Stripe even if the original query didn't name it); (4) per-integration EmbeddingGemma cosine average over top-6 scoped signals (×2.5 weight). Score below 0.45 is noise-floored; at most `INTEGRATION_PLAN_TOP=8` entries survive. The typed sub-lists (`telemetry_tools`, `error_tools`, `change_tools`, `voice_tools`) derived from the ranked plan gate every downstream artifact: the Evidence Agent system prompt, report territory sections, deploy-marker annotations, and action chips. The named-tool boost (Phase 1, +4.0) is the anti-contamination lock verified in the multi-agent hallucination audit: a GitHub query cannot land on GitLab results.

### golden_evidence.py

`golden_evidence.py` encodes the "live follow-up fiasco" — a thread where a count of 200 mutated to 120 and a breakdown value of 33 was misreported as 20 — as 11 permanent executable assertions across 6 groups. The design is ratio-based where the corpus varies (§1.4 semantic-dedup on MPS produces 2,148–2,182 survivors across runs), exact where the check is structural. Group 1 verifies that `count()` returns `server_side: True` for a non-time-ranged filter (no row reads — the count is a pure DB `SELECT count(*)`). Group 2 replays the receipt: `et.count(cf["recipe"]["filters"])` must return `cf["value"]` exactly — the filter compiler is deterministic. Group 3 checks conservation: `sum(top_rows) + other_count + missing_field == total`, or `capped=True`; a breakdown that silently drops rows could produce the 33-as-20 regression. Group 4 verifies `_frame_from_context` parses the `[EVIDENCE FRAME]{json}` marker correctly and that a composed frame+query count is strictly `<= unwindowed` and `> 0`, and that a time-ranged count declares `server_side: False` with `rows_scanned` in the receipt. Group 5 runs `count + sample + breakdown` over all 18 integrations via the runtime-discovered `field_index` and fails if any integration returns `ok=False` or `value=0`. Group 6 checks that impossible filters and unknown integration names return exactly `0` (not exceptions, not partial-match inflations).

---

## Moats in this subsystem

- **Receipts as the anti-hallucination primitive.** Every count returned by `evidence_tools` carries `{recipe, sql, server_side, capped, rows_scanned}`. The number is auditable and reproducible; a downstream LLM is physically prevented from inventing an alternative figure when the synthesis prompt labels the M-lines "exact, receipt-backed." Proof: M-line injection verified end-to-end; synthesis model cites verbatim counts, not model-generated arithmetic.

- **One outcome vocabulary, two consumers.** `evidence_tools._FAIL_RX/_OK_RX/_FAIL_VALUES/_OK_VALUES` is imported by `events.py`. Investigation counts and lookup counts use the same classifier, so "172 successful checkout events" in the investigation report and "172 successful events from above investigation" in a follow-up lookup are arithmetically identical by construction — not by convention.

- **LLM funnel-topic selector bridges the entity-disjoint cluster gap.** The KG clusters success-side and failure-side telemetry into separate topic nodes (no shared entities → no shared cluster). Pure cosine retrieval from failure survivors finds only 7 successes against a true 138. The `_select_event_topics` call with a labeled enumeration (topic name + sample event names + success/failure mix) correctly selects both sides. This cannot be replicated by a heuristic.

- **ArcadeDB LIKE strategy prevents silent wrong counts.** Composite indexes on `signal_clean` with `IN + LIKE` shaped queries returned 3,127 vs 15,872 ground truth. The `_pair_like` JSON-string LIKE approach — generating both quoted-string and bare-value forms, matching on leaf key names — is the only correct path at this schema, verified on 917,623 rows at 0.8–2.7 s per pair-count query.

- **Webhook double-count guard eliminates Stripe `events`/`charges` duplication.** `_dedup_mirror_streams` detects transactional streams (`charges`, `invoices`, `subscriptions`) and drops their mirror records (`events`/`logs`) from the same integration. Telemetry-only tools (Amplitude, Mixpanel, PostHog) with `events` as their primary stream pass through untouched. Without this, the checkout investigation reported 30 failures; with it, 17 (ground truth).

- **Trust-weighted path finding grounds causal chains.** `find_path` uses `REFERENCES=1.0 > SHARED_ENTITY=0.9 > REL_=0.8 > … > TEMPORAL_NEAR=0.4` as traversal weights. The returned chain maximizes grounded evidence per hop and carries each hop's `evidence_span` (exact quoted text). The `max_hops=6` ceiling prevents spurious long chains. The synthesis model cites paths that are auditable graph traversals, not LLM inferences.

- **Zero-LLM integration routing at R3.2.** `integration_plan.py` ranks 18 integrations in pure Python (arithmetic + regex + embedding cosine average) before the first tool call. The named-tool boost (+4.0) is the hallucination-audit-verified guard that prevents cross-tool contamination. Sub-question amplification means vague queries that decompose to "failed charges?" correctly surface Stripe even if the original query never named it. Zero network calls, fully deterministic.

- **Four-tier window derivation with graceful degradation.** `measure.py` always produces a labeled, auditable window — trigger-derived when possible, 80th-percentile survivor-cluster as fallback, recall bounds as tertiary, corpus-wide as last resort. The window source is always declared in the receipt. Each tier fails gracefully to the next, so the M-lines are always produced and always honest about their derivation.

- **Regression suite locks every known count-mutation path.** `golden_evidence.py`'s 11 checks — ratio-based for corpus stability, exact for structural properties — run against the live `atmos_kg` after every rebuild. Group 4's frame/query composition test is a direct executable regression for the follow-up incoherence bug where "of those, how many from stripe?" recomputed from scratch.

- **Field discovery is zero-configuration.** `FieldIndex` samples real rows per `(integration, stream)` pair and derives which key holds event names, versions, and outcomes. A 19th integration requires no code change in evidence_tools, lookup_tools, or lookup_agent. `lookup_tools`'s `_FIELD_SYNONYMS` handles cross-tool status vocabulary (18 tools, 6 canonical status intents) without a schema.

- **Scale-verified at 917,623 rows.** Pair-count queries verified at 0.8–2.7 s. `READ_EVENT_AGG_MAX=20,000` cap with deterministic `sorted(scope)` before truncation. `EVIDENCE_SCAN_CAP=20,000` hard-bounds latency regardless of corpus growth.

---

## For the website

**"Atmos counts the right events, not all of them."**
Proof point: for "why are checkouts dropping?", Atmos traces the knowledge graph from the grounded root cause back to the exact telemetry connected to it — purchases, charges, checkout events — reporting 287 failures, 92 successes, and 87.6% failure rate on v2.2.1, not aggregate checkout noise from 917,000 unrelated rows.

**"Every number comes with its proof."**
Proof point: when Atmos says "172 events failed during the checkout incident," it ships the exact SQL filter recipe, which fields were matched, and whether the count is exact DB-side or row-side-bounded. Engineers can reproduce it in one query; PMs can share it with confidence.

**"Success and failure are understood, not guessed."**
Proof point: across 18 integrations — Mixpanel event names, Stripe status fields, Amplitude booleans — Atmos discovers the outcome vocabulary from real data and classifies correctly: `Purchase=33 + Add-to-Cart=30 + charges=53` = 116 successes, without the data ever containing the word "successful" in the expected places.

**"Ask about any tool in plain English — across all 18 at once."**
Proof point: a single `multi_integration_search` with `status=open, priority=high, since=this week` resolves Jira `"To Do"/"In Progress"`, Linear `"In Progress"/"Triage"`, Sentry `"unresolved"`, and GitHub `"open"` in one call — no SQL, no per-tool dashboards, no integration-specific configuration.

**"Follow-up questions remember context."**
Proof point: after an investigation surfaces 172 successful checkout events, asking "out of those, how many from Stripe?" returns 53 — the exact figure from the investigation's own scope, not a recount of unrelated records. The Evidence Frame carries the prior investigation's window and integrations into every follow-up automatically.

**"Reasons across 18 tools for the cost of a search query."**
Proof point: timeline, path-finding, and semantic re-seeding that power every root-cause answer run on local graph math and a single 308M-parameter embedding model — no LLM inside any graph primitive. An investigation traversing hundreds of nodes costs the same compute as a few local similarity lookups.

**"18 integrations, zero hardcoded schemas."**
Proof point: `FieldIndex` learns which keys hold event names, versions, and outcomes by sampling real rows from each `(integration, stream)` pair. Adding a new tool requires no configuration change in the evidence layer; field semantics are always derived from live data.
