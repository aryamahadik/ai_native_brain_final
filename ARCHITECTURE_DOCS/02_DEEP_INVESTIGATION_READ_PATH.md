# Deep Investigation — The Read Path (RJR R0→R11)

The Deep Investigation subsystem is the "why is X happening?" engine of Atmos V2. When a product manager types a causal question — "why are checkouts dropping?", "what caused the promo-code spike?" — the system does not look up a stored answer. Instead it traverses the populated knowledge graph in real time: decomposing the question, scoping to relevant topics, recalling candidate evidence via Personalized PageRank, subjecting every candidate to a deterministic ML score followed by a three-way LLM jury vote with a grounding lock, bounding the survivors into a minimum-cost connected subgraph, abductively proposing competing hypotheses, running a two-persona adversarial debate, and finally synthesizing a cited, NLI-gated root-cause case file — all streamed live to the frontend as Server-Sent Events.

The headline capability is end-to-end causal reasoning with full provenance: every claim in the final answer is anchored to a real KG node, verified by DeBERTa-NLI entailment, and color-tagged by causal role (causal / background / pre_trigger / falsifier / impact). Confidence is a calibrated, evidence-derived label — never a raw LLM hedge — and can be "high" only when a structural evidence floor (version-concentration pattern across multiple independent tools) or tight NLI pass-rate independently supports it. A full investigation takes roughly 45–60 seconds wall-clock and costs zero writes to the knowledge graph.

The technology stack, at a glance: ArcadeDB `atmos_kg` as the graph store (SQL `MATCH`/`TRAVERSE`, read-only); EmbeddingGemma-308M (768-d, MPS/CPU) for cosine ranking; GLiNER2 (NER/RE) and DeBERTa-MNLI / LettuceDetect (NLI) from the write path feeding the stored node embeddings; `ministral-3b-2512` (Mistral, 3 independent keys, token-bucket AIMD) for the Node-Jury swarm; `openai/gpt-oss-120b` (NVIDIA NIM) for routing, decomposition, hypothesis generation, debate, hypothesize, and inner synthesis stages; `moonshotai/kimi-k2.6` for the final R10 synthesis with live streaming CoT; networkx for Personalized PageRank and Prize-Collecting Steiner Tree; `~/.cache/atmos_kg/` for deterministic hypothesis and event-scope caches. All LLM calls use `temperature=0` (inner stages) or `temperature=0.4`/`0.73` (synthesis), with `seed=0` and JSON-mode enforcement throughout.

---

## Data flow at a glance

```
User query + conversation context
          │
          ▼
┌────────────────────────────────────────────────────────────────┐
│  R0  Router — classify: investigation / lookup / chat          │
│       model: gpt-oss-120b  temp=1.0  reasoning_effort=high    │
└───────────────────────────────┬────────────────────────────────┘
                                │ route=investigation
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R1  Decompose — 3–5 sub-questions                             │
│       model: gpt-oss-120b  temp=0  cache: dec{key}.json        │
└───────────────────────────────┬────────────────────────────────┘
                                │ sub_questions[]
                    ┌───────────┴──────────────┐
                    ▼                          ▼
┌───────────────────────────┐  ┌───────────────────────────────┐
│  R2  Topic Scope          │  │  KG Load (concurrent)          │
│  cosine → top 3 topics    │  │  atmos_kg → in-memory KG       │
│  scope_signal_ids set     │  │  snapshot cache 0.2 s          │
└───────────────────────────┘  └───────────────────────────────┘
                    │
                    ▼
┌────────────────────────────────────────────────────────────────┐
│  R3  Anchors + Recall Universe                                 │
│  top-8 entity/signal anchors + 5-lens wide recall             │
│  (text kNN, literal refs, named-tool, entity-hop, time)       │
└───────────────────────────────┬────────────────────────────────┘
                                │ seeds, recall_universe ≤ 2000
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R3.5  Prelim Hypotheses — 2–4 stance targets                  │
│         model: gpt-oss-120b  temp=0                            │
│         cache: hyp_{hash(query,KG-sig)}.json                   │
└───────────────────────────────┬────────────────────────────────┘
                                │ hyps[]
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R4  Personalized PageRank Recall                              │
│  networkx PPR from anchor seeds over trust-weighted graph      │
│  hub-penalty edges; per-sub-question + merged pool ≤ 200      │
└───────────────────────────────┬────────────────────────────────┘
                                │ pool[(node_id, ppr_score)]
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R5  Score + Node-Jury + Reduce                                │
│  EmbeddingGemma cosine → ml_score ≥ 0.45 prefilter            │
│  ministral-3b-2512 jury (temp=0, seed=0, grounding lock)      │
│  token-bucket AIMD 3 keys; banded cascade early-stop          │
│  reduce: ml ≥ floor AND consensus ≥ 2/3 AND span grounded     │
└───────────────────────────────┬────────────────────────────────┘
                                │ survivors (8–40 nodes)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R6  Frontier Expansion (up to FRONTIER_WAVES waves)           │
│  edge-traversal from survivors; soft hint nudge from jury      │
│  FRONTIER_STAY_IN_SCOPE: cannot drift out of entered topics    │
└───────────────────────────────┬────────────────────────────────┘
                                │ expanded survivors
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R5.5  Intelligent Event Scan (graph-grounded telemetry)       │
│  topic-first selection; LLM selects funnel topics (K-sample)  │
│  classify_events: outcome discovery via event-name/status dim  │
│  cache: evtopic_{hash}.json per (query, topic-listing-sig)    │
└───────────────────────────────┬────────────────────────────────┘
                                │ event_scan (counts, breakdowns)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R7  PCST Bound (Prize-Collecting Steiner Tree)                │
│  survivors = terminals (sacred); bridge-prune; orphan-remove   │
│  prize = ml + PPR + time + consensus; cap SUBGRAPH_MAX_NODES  │
└───────────────────────────────┬────────────────────────────────┘
                                │ connected subgraph ≤ 50 nodes
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R7.5  Detective Enrichment — graph chains, timeline, roles     │
└───────────────────────────────┬────────────────────────────────┘
                                │ evidence_pack (F-refs, E-refs)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R8  Hypothesize — abductive reasoning                         │
│  model: gpt-oss-120b  temp=0.73  json_mode=True               │
│  proposes 2–4 competing root-cause hypotheses with ledger      │
└───────────────────────────────┬────────────────────────────────┘
                                │ r8 {primary, hypotheses, evidence_pack}
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R8.5  Evidence Agent (flag-gated READ_AGENT)                  │
│  model: gpt-oss-120b with tool-use; AGENT_MAX_STEPS=15        │
│  tools: count/breakdown/sample/field_index/search_records      │
└───────────────────────────────┬────────────────────────────────┘
                                │ extra_node_ids, findings
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  Measure Stage — deterministic, receipt-carrying counts        │
│  trigger → window; per-integration count/classify/breakdown   │
│  M-lines + receipts → evidence_pack.measured                   │
└───────────────────────────────┬────────────────────────────────┘
                                │ M-lines + measure_window
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R9  Debate — PM vs Engineer adversarial pressure-test         │
│  model: gpt-oss-120b  temp=0  json_mode=True                  │
│  pm_view + eng_view + counter_evidence + missing_data          │
│  → categorical confidence: high / medium / low                 │
└───────────────────────────────┬────────────────────────────────┘
                                │ debate_out
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R10  Synthesis — cited narrative                               │
│  model: kimi-k2.6  temp=0.4  streaming CoT                    │
│  casefile trailer: verdict + confidence + ref_classes          │
│  ruled_out from R8 ledger (deterministic, no second LLM call) │
└───────────────────────────────┬────────────────────────────────┘
                                │ narrative + trailer
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R11  NLI Gate — DeBERTa-MNLI entailment check (batched)       │
│  every (claim, cited-premise) pair; threshold 0.5              │
│  structural confidence floor suppresses false NLI downgrades   │
└───────────────────────────────┬────────────────────────────────┘
                                │ case {narrative, grounding, confidence}
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R12  Viz Build + Report Composition                           │
│  impact / graph / hypotheses panels (deterministic, no LLM)   │
│  ReportSpec: sections[] with blocks[], layers L1/L2/L3         │
└───────────────────────────────┬────────────────────────────────┘
                                │ SSE events → frontend
                                ▼
                    answer_ready → viz_plan → final
```

**Per-stage "in → out" summary:**

| # | Stage | In | Out |
|---|---|---|---|
| R0 | Router | query + context | route label |
| R1 | Decompose | query | 3–5 sub-questions (cached) |
| R2 | Scope | sub-questions + KG | entered topics + scope_signal_ids |
| R3 | Anchors + Recall Universe | scope + KG | seeds dict + recall_universe ≤ 2000 |
| R3.5 | Prelim Hypotheses | query + topics + anchors | 2–4 hypothesis dicts (cached) |
| R4 | PPR Recall | seeds + KG graph | ranked pool ≤ 200 candidates |
| R5 | Score + Jury + Reduce | pool + hyps | 8–40 grounded survivors |
| R6 | Frontier Expansion | survivors | expanded survivor set |
| R5.5 | Event Scan | survivors + KG | event_scan (counts, breakdowns) |
| R7 | PCST Bound | survivors | connected subgraph ≤ 50 nodes |
| R7.5 | Detective Enrichment | subgraph + KG | evidence_pack (F/E refs, timeline, chains) |
| R8 | Hypothesize | evidence_pack + event_scan | primary hypothesis + competing theories |
| R8.5 | Evidence Agent | hypothesis + KG tools | extra grounded nodes + findings |
| Measure | Measure Stage | r8 + survivors | M-lines + receipts + measure_window |
| R9 | Debate | evidence_pack + primary | pm_view, eng_view, confidence |
| R10 | Synthesis | evidence_pack + debate_out | narrative + casefile trailer |
| R11 | NLI Gate | narrative + evidence | grounding stats + final confidence |
| R12 | Viz + Report | full case dict | ReportSpec + visualization panels |

---

## Stages in detail

### R0 — Router (`brain/read/router.py` + `brain/read/investigate_all.py` lines 178–309)

**Input:** `query` (str), `context` (str — conversation history including any `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]`, or `[FULL PRIOR INVESTIGATION]` blocks from prior turns), `on_reasoning` callback.

**Processing:**

1. **Pleasantry strip** — `_PREAMBLE_RE` removes leading greetings so "hi, why are checkouts dropping?" routes on the substantive part.
2. **LLM classification** — `gpt-oss-120b` (NVIDIA NIM), `temperature=ROUTER_TEMP` (typically 1.0), `reasoning_effort="high"`, `json_mode=True`. Output: `{"route": "investigation"|"lookup"|"chat", "reason": str, "confidence": float, "via": "llm"}`. Live reasoning is streamed via `on_reasoning` callback to the "Thinking about your question" timeline card.
3. **Deterministic safeguards** — `_safeguard_chat_override()` (catches greeting-wrapped workspace questions misfiled as chat) and `_safeguard_lookup_override()` (catches list/show/give-me queries misfiled as investigation).
4. **Fallback heuristic** — keyword scan via `_INVESTIGATE_HINTS` (53 terms) / `_LOOKUP_HINTS` (11 terms) / `_PURE_CHITCHAT` when LLM unavailable.
5. **Thread-aware follow-up guard** (lines 196–307): if context contains `[MEASURED NUMBERS]`/`[EVIDENCE FRAME]` and the query matches `_refs_prior` regex (above / the investigation / of those / you found / from the report / dont run lookup), and no new tools are named, force route to `chat` (answer from investigation's own numbers). If a standalone count query with no causal intent, downgrade to `lookup`. `READ_FORCE_ROUTE` env var overrides all.
6. **Intents detected:** `_wants_count`, `_fact_recall`, `_challenge`, `_recap`, `_wants_records`, `_causal`, `_refs_lookup`, `_refs_prior`.

**Output:** `{"route": "...", "reason": "...", "confidence": 0.5–1.0, "via": "llm"|"heuristic"|"safeguard"}`.

**Connects to:** R1 Decompose (if investigation), `lookup_agent.run()` (if lookup), `llm.complete_safe()` with chat system prompt (if chat).

**Knobs:** `READ_ROUTER_MODEL` (default `openai/gpt-oss-120b`), `ROUTER_TEMP`, `ROUTER_MAX_TOKENS`, `READ_FORCE_ROUTE`, `HYP_CACHE`, `READ_HYP_CACHE_DIR` (`~/.cache/atmos_kg`).

---

### R1 — Decompose (`brain/read/decompose.py`)

**Input:** `query`, `context`, `on_reasoning` callback, `cache_sig` (KG row-count hash for staleness detection).

**Processing:**

1. **LLM call** — `gpt-oss-120b`, `temperature=0` (deterministic), `max_tokens=256`, `json_mode=True`. System prompt `_SYSTEM` (39 lines): produce 3–5 short, non-overlapping sub-questions covering (1) triggering change, (2) error signature, (3) impact, (4) timeline.
2. **Caching** — cache key: `SHA256("dec|{query.lower()}|{SHA256(context)[:10]}|{model}")[:22]`. Saved to `~/.cache/atmos_kg/dec{key}.json`. `HYP_CACHE` env var gates caching (default on). **Why:** hosted gpt-oss is non-deterministic even at temp=0 due to NVIDIA server-side batching; caching makes subsequent runs byte-identical.
3. **Fallback** — `_fallback(query)` returns 4 template sub-questions if LLM unavailable or returns <2 items.
4. **Clean** — `_clean_list()`: filter <6-char items, deduplicate (case-insensitive), ensure "?" ending.
5. **Concurrent** with KG load (Phase 4 optimization in `investigate_all.py` line 398 via `ThreadPoolExecutor`).

**Output:** `["What recent deploy...", "What error...", "Who...", "When..."]` — 3–5 strings.

**Connects to:** R2 Scope (sub_questions passed as seeds), R3 Anchors (per-subquestion PPR seeds).

**Knobs:** `HYP_CACHE`, `READ_HYP_CACHE_DIR`, `READ_ROUTER_MODEL`.

---

### KG Load (`brain/read/graph.py` — `KG.load()`)

**Input:** ArcadeDB `atmos_kg` at `ARCADE_URL` (default `http://localhost:2480`), authenticated via `ARCADE_AUTH`.

**Tables read:**
- `kg_nodes` — all vertices: `node_id`, `node_type` (signal|entity|topic|umbrella), `entity_type`, `label`, `integration`, `stream`, `route`, `keywords`, `member_count`, `canonical_key`, `aliases`, `source_count`, `embedding` (768-d JSON string).
- `kg_edges` (status=active) — `edge_id`, `edge_type`, `predicate`, `confidence`, `evidence_span`, `source_signal_id`, `from_id`/`to_id` via `outV().node_id`/`inV().node_id` (ArcadeDB gotcha: `out.x`/`in.x` silently return null).
- `kg_node_facts` — per-node grounded facts: `node_id`, `predicate`, `value`, `evidence_span`, `confidence`, `check_passed`, `source_signal_id`.
- `signal_clean` — deduplicated records: `signal_id`, `normalized_text`, `embed_text`, `structured_fields` (JSON string, parsed to dict), `integration`, `stream`, `route`, `external_id`.

**Processing:**

1. **`_load_nodes()`** — fetch all nodes via paginated `_fetch_all()` with stable ORDER BY; parse 768-d embedding JSON → float32 numpy; initialize `self.adj[node_id] = []`.
2. **`_load_edges()`** — fetch all active edges; drop dangling (missing endpoints); append both directions to `self.adj` as `(neighbor_id, edge_idx)` tuples; materialize `MENTIONS`, `SHARED_ENTITY`, `REL_*`, and optionally `REFERENCES`/`SIMILAR_TO`/`TEMPORAL_NEAR` (if `PPR_ADMIT_WEAK_EDGES=1`).
3. **`_load_facts()`** — group by node_id into `self.facts[node_id]`.
4. **`_load_signals()`** — parse `structured_fields` JSON → dict; store in `self.signals[signal_id]`.
5. **`_build_matrices()`** — three L2-normalized dense numpy float32 matrices: `topic_mat` (n_topics × 768), `entity_mat`, `signal_mat`.
6. **`_build_ppr_graph()`** — networkx.Graph of signal+entity nodes only (no topics). Edge trust ladder: `REFERENCES=1.0, SHARED_ENTITY=0.9, REL_*=0.8, MENTIONS=0.7, SIMILAR_TO=0.5, TEMPORAL_NEAR=0.4, HAS_TOPIC=0.3`. Hub penalty: `weight /= (1 + ln(1 + degree))^PPR_HUB_PENALTY`. Convert weight → PCST cost = `1/weight`. Compute connected-component IDs (`self.comp_id`), cached for R7.
7. **Snapshot cache** — `~/.cache/atmos_kg/kg_{BRAIN_DB}_v{_CACHE_SCHEMA}.pkl`. Signature: four row counts (kg_nodes, kg_edges, kg_node_facts, signal_clean). Cache hit: 0.2 s vs 3.5 s full load. Atomic write via tempfile + `os.replace`.

**Timestamp derivation** (`signal_timestamp(signal_id)`) — derived at query time from `structured_fields` via `_TS_PRIORITY` list covering all 18 integrations (created, created_at, event_time, timestamp, occurred_at, closed_at, ts, etc.). Supports epoch (s or ms), ISO-8601, Slack-ts. Sane window: 9.46e8–4.10e9 s. Cached in `_ts_cache` per signal.

**Node text** (`node_text(node_id, max_chars=JURY_NODE_TEXT_MAX)`) — signals: prefer `normalized_text`; if <8 chars, use `embed_text` (templated structured fields); prepend `[integration/stream]`; append first 6 facts. Entities: `entity_type: label` + facts. Topics: label + 8 keywords. Markdown hygiene via `_clean()` strips `**` and `__`.

**Accessors exposed:** `get(node_id)`, `node_type()`, `is_signal()`, `is_entity()`, `neighbors(node_id, edge_types)`, `label()`, `node_text()`, `node_context()`, `node_brief()`, `structured_fields()`, `signal_timestamp()`, `signals_for_integration(integration)` (lazy, cached), `topk_topics(qvec, k)`, `topk_entities(qvec, k, restrict)`, `topk_signals(qvec, k, restrict)`, `cosine_to(qvec, node_id)`.

**Live scale (atmos_kg, 2026-06-13):** ~2,148 signals, ~658 entities, ~79 topics + 5 umbrellas, ~9,000–13,500 edges, ~9 MB of 768-d vectors.

**Connects to:** All R0–R11 stages (read-only). PURE READ — zero writes during investigation.

**Knobs:** `READ_KG_CACHE` (default on), `PPR_ADMIT_WEAK_EDGES` (default off), `PPR_ALPHA` (0.85), `PPR_HUB_PENALTY` (1.0), `JURY_NODE_TEXT_MAX` (1200 chars).

---

### R2 — Topic Scope (`brain/read/scope.py` — `scope()`)

**Input:** `kg`, `query`, `sub_questions`.

**Processing:**

1. **Named tool extraction** (`_named_integrations`, `_ambiguous_ok`) — exact word-boundary search for all 18 integration slugs + aliases; filter `config.INT_AMBIGUOUS` (`teams`, `linear`, `notion`) unless tool-ish context detected. Returns all named tools in query order (Phase 3 multi-tool fix).
2. **Batch embed** — `embedder.embed([query] + sub_questions)` → `vec_of[text]` lookup; `qvec` = query embedding.
3. **Topic ranking** — `kg.topk_topics(qvec, k=max(SCOPE_TOP_TOPICS*3, 8))` → cosine-ranked candidates; filter by `SCOPE_MIN_TOPIC_COSINE` (0.35); take top `SCOPE_TOP_TOPICS` (3). Forced fallback if zero topics pass floor (marks `below_floor: True`).
4. **Scope signal IDs** — for each entered topic: `_members(kg, topic_id)` → HAS_TOPIC members + subtopic members if umbrella. Union = `scope_signals`.
5. **Named-tool fold-in** — union `kg.signals_for_integration(slug)` into `scope_signals`; set `restrict_sigs` for anchor selection.

**Output:** `scope` dict with `query_emb`, `topics[]`, `scope_signal_ids`, `named_integration`, `named_integrations[]`, `anchors{entities, signals}`, `seeds{node_id→weight}`, `per_subq[]`, `recall_universe`, `lens_stats`.

**Connects to:** R3 (anchors), R3.5 (prelim hypotheses), R4 PPR (seeds + recall_universe), R6 frontier (scope boundary).

---

### R3 — Anchors + Recall Universe (`brain/read/scope.py` + `brain/read/recall_universe.py`)

**Input:** `scope` dict, `kg`, `qvec`.

**Anchor processing:**

- **Entities:** `kg.topk_entities(qvec, k=SCOPE_TOP_ANCHORS=8)` — top entity nodes by cosine.
- **Signals:** `kg.topk_signals(qvec, k=8, restrict=restrict_sigs or None)`.
- **Per-sub-question:** for each sub-question text, embed → own entity/signal anchors → `per_subq[i] = {q, emb, seeds{node_id→weight}, entities, signals}`.
- **Seed weighting** (`_seed_dict`): entities 1.1× vs signals; weights = max(0.0, cosine); PPR personalization vector.

**Recall Universe — `recall_universe.build()`** (5 lenses, `RECALL_WIDE=1`):

1. **by-text** — `kg.topk_signals(qvec, k=RECALL_TEXT_K=200, restrict=None)`; floor `RECALL_TEXT_MIN_COSINE=0.5`. Receipt: cosine score.
2. **by-reference** — regex `_REF_RE` extracts IDs from query (PR #, AT-, commit SHAs 7–40 chars); LIKE scan over all signal texts; cap `RECALL_REF_MAX=300`. Receipt: literal reference.
3. **by-integration** — `kg.signals_for_integration(slug)` for each named tool; unbounded. Receipt: named tool.
4. **by-entity** — BFS up to `RECALL_ENTITY_HOPS=2` hops from anchor entities via `SHARED_ENTITY`/`MENTIONS`/`REL_*`; collect SIGNAL nodes; hard stop at `RECALL_ENTITY_MAX*4`; cap to top-cosine `RECALL_ENTITY_MAX=500`. Receipt: graph neighborhood.
5. **by-time** — densest timestamp cluster of anchor signals (`_densest_window`, `RECALL_TIME_TRIM_FRAC=0.0`); pad ±`RECALL_TIME_WINDOW_H=12` hours; cap nearest-to-center `RECALL_TIME_MAX=500`. Receipt: measured timestamps.

**Union + cap:** `universe = scope_signals ∪ all_5_lenses`. If `>RECALL_UNIVERSE_MAX=2000`: `_cap_by_cosine()` — keep all topic members, rank remainder by cosine, fill to 2000.

**Output:** `universe` (set of signal_ids), `lens_stats` dict with per-lens counts + `time_window` + `time_anchor_cluster`.

**Connects to:** R4 PPR (jury candidate pool), R5 Jury (prefilter), R6 Frontier.

**Knobs:** `RECALL_WIDE` (default 1), `RECALL_TEXT_K` (200), `RECALL_TEXT_MIN_COSINE` (0.5), `RECALL_REF_MAX` (300), `RECALL_ENTITY_MAX` (500), `RECALL_ENTITY_HOPS` (2), `RECALL_TIME_MAX` (500), `RECALL_TIME_WINDOW_H` (12), `RECALL_TIME_TRIM_FRAC` (0.0), `RECALL_UNIVERSE_MAX` (2000).

---

### R3.5 — Preliminary Hypotheses (`brain/read/scope.py` — `prelim_hypotheses()`)

**Input:** `query`, `sub_questions`, topic labels, anchor labels, `on_reasoning` callback, `cache_sig` (KG row-count hash).

**Processing:**

1. **Cache lookup** — key: `SHA256(f"{query.strip().lower()}|{KG-sig}|{model}|{samples}")[:24]`. File: `~/.cache/atmos_kg/hyp_{key}.json`. **Knob:** `HYP_CACHE` (default on). Same query + same KG → identical hypotheses → identical jury input → identical survivors.
2. **K-sample generation** (`HYP_SAMPLES=2`, concurrent via ThreadPoolExecutor):
   - Sample 0: neutral framing.
   - Sample 1: operational/external-cause framing.
   - Sample 2: code/deploy-cause framing.
   - Each: `gpt-oss-120b`, `temperature=STAGE_TEMP=0`, `seed=LLM_SEED=0`, `json_mode=True`, output: `{"hypotheses": [{"id": "H1", "text": "..."}]}`. Only sample 0 streams reasoning.
3. **Dedup** — embed all candidate texts; cosine dedup at `HYP_DEDUP_COSINE=0.88`; keep first phrasing of each unique meaning; cap at `HYP_MAX=4`.
4. **Fallback** — 3 default hypotheses (recent internal change / external/third-party / pre-existing issue) if generation fails.
5. **Persist** — write to `hyp_{key}.json`.

**Output:** `[{"id": "H1", "text": "..."}, ...]` — 1–4 items, each a testable root-cause claim.

**Connects to:** R5 Jury (stance targets for each candidate node).

**Knobs:** `HYP_SAMPLES` (2), `HYP_MAX` (4), `HYP_DEDUP_COSINE` (0.88), `HYP_CACHE` (1), `READ_HYP_CACHE_DIR`.

---

### R4 — Personalized PageRank Recall (`brain/read/ppr.py`)

**Input:** `kg` (the networkx PPR graph `kg.g`), `scope` (seeds + per_subq + recall_universe).

**Processing:**

1. **Per-sub-question PPR:** `networkx.pagerank(G, alpha=PPR_ALPHA=0.85, personalization=seeds, weight="weight", max_iter=300, tol=1e-7)`.
2. **Merge:** normalize each sub-question's top scores by max-score; sum across sub-questions → `agg[nid] += score/max`. Nodes relevant to multiple sub-questions float up.
3. **Wide recall fold-in:** if `RECALL_WIDE=1`, all `recall_universe` signal IDs are included at score 0.0 (rank-neutral but jury-eligible).
4. **Cap:** sort descending; take top `PPR_TOP_N=200` (+ `per_preview` for observability).

**Output:** `pool = [(node_id, merged_ppr_score)]`, length ≤ 200; `per_preview` per-sub-question top-6.

**Connects to:** R5 Score + Jury (candidate pool).

**Knobs:** `PPR_ALPHA` (0.85), `PPR_TOP_N` (200), `PPR_HUB_PENALTY` (1.0), `PPR_ADMIT_WEAK_EDGES` (off).

---

### R5 — Score + Node-Jury + Reduce

#### R5a — ML Scoring (`brain/read/score.py` — `score_nodes()`)

**Input:** `query`, `query_emb`, `node_ids`, `kg`.

**Processing:** EmbeddingGemma-308M cosine(query_emb, node_emb) → `ml_scores{node_id: float}`. Fallback: FlagReranker (bge-reranker-v2-m3) if `JURY_SCORER="cross-encoder"` and FlagEmbedding installed.

**Measured:** relevant checkout nodes 0.55–0.68 vs unrelated 0.28. Gate: `JURY_SCORE_FLOOR=0.45`.

**Fused score** (Phase 3): `_fused(nid) = ml_score + FUSE_PPR_WEIGHT*(ppr_score/max_ppr) + FUSE_TIME_WEIGHT*exp(-time_distance/tau)`. Used for jury ordering and PCST prize.

**Knobs:** `JURY_SCORER` (cosine), `JURY_SCORE_FLOOR` (0.45), `FUSE_PPR_WEIGHT` (0.35), `FUSE_TIME_WEIGHT` (0.10).

#### R5b — Node-Jury (`brain/read/jury.py` — `judge()`)

**Input:** `kg`, `jury_ids` (prefiltered candidates with ml_score ≥ floor), `query`, `hyps`, `on_progress`.

**Prompt structure** per candidate (`build_user()`):
```
QUESTION: {question}
HYPOTHESES:
hyp_0: {hypothesis text}
...
NODE [signal/jira]: {node label}
NODE TEXT: """{node text, ≤1200 chars}"""
NODE LINKS: {6 edge labels}
Reply with JSON: {"relevant": true, "stance": {...}, "evidence_span": "", "suggest_next": []}
```

System prompt (`_SYSTEM`, jury.py line 28): non-neutral stance REQUIRES verbatim `evidence_span` from node text (grounding lock); forbid paraphrase or outside knowledge.

**Model:** `ministral-3b-2512` (Mistral), `temperature=0`, `seed=LLM_SEED=0`, `max_tokens=280`, `json_mode=True`, `LLM_MAX_RETRIES=2`, `LLM_TIMEOUT=30s`. `JURY_VOTES=1` (default, canonical seed, byte-identical). If `JURY_VOTES>1`: seed = `LLM_SEED + v*JURY_VOTE_SEED_STRIDE` per vote.

**Token-bucket rate control** (`_KeyBucket` in `brain/read/llm.py`): 3 independent Mistral keys (`MISTRAL_API_KEY_1/2/3`), each at `JURY_PER_KEY_RPS=12` tokens/s, burst capacity `JURY_KEY_BURST_SEC=1.0`. AIMD: on 429 `rate *= JURY_AIMD_BACKOFF=0.5` (floor `base*JURY_AIMD_MIN_FRAC=0.1`); on success `rate += base*JURY_AIMD_RECOVER_FRAC=0.05`. Retry-After honored. Load-aware dispatch: pick key with shortest `est_wait()`. Auto concurrency: `JURY_CONCURRENCY=0` → `max(1, 12*3*JURY_CONC_LATENCY_SEC=1.5+0.5)` ≈ 54 in-flight slots.

**Banded cascade early-stop** (`JURY_CASCADE=1`): judge in chunks of ≈ `JURY_CHUNK_SECONDS=2.0` × aggregate RPS. After each chunk: reduce survivors; stop if chunk adds `<JURY_CASCADE_MIN_NEW=3` new survivors AND total ≥ `JURY_CASCADE_MIN_SURVIVORS=8`. Measured: 590–607 calls vs 1,908 baseline (−69%); 0×429.

**Sub-floor rescue** (`JURY_RESCUE_SUBFLOOR=1`, opt-in): jury nodes below ml floor; exempt them from floor in reduce.

**Aggregation (`_aggregate()`):**
1. Normalize spans: `_norm(span) in _norm(node_text)`, min 3 chars.
2. Grounding lock: invalid span → force stance to neutral.
3. Majority vote per hypothesis; grounded_relevant votes → `consensus`.
4. Output: `{id, votes, consensus, stance, stance_counts, evidence_span, span_grounded, suggest_next}`.

**Connects to:** R5c Reduce.

**Knobs:** `JURY_VOTES` (1), `JURY_SCORE_FLOOR` (0.45), `JURY_PER_KEY_RPS` (12), `JURY_KEY_BURST_SEC` (1.0), `JURY_AIMD_BACKOFF` (0.5), `JURY_AIMD_RECOVER_FRAC` (0.05), `JURY_CONCURRENCY` (0=auto), `JURY_CASCADE` (1), `JURY_CASCADE_MIN_NEW` (3), `JURY_CASCADE_MIN_SURVIVORS` (8), `JURY_CHUNK_SECONDS` (2.0), `JURY_MAX_NODES` (0=unbounded), `JURY_RESCUE_SUBFLOOR` (0).

#### R5c — Reduce (`brain/read/reduce.py` — `reduce()`)

**Input:** jury results, ml_scores, kg, hypotheses, optional `ml_floor_exempt` set.

**Filter 1 — ML gate:** `ml_score >= JURY_SCORE_FLOOR=0.45`. Floor-exempt set bypasses this.

**Filter 2 — Consensus + Grounding:** `consensus >= JURY_CONSENSUS=0.667` AND `span_grounded=True`.

**Dedup** (`_dedup`): sort by ml_score desc; cosine dedup at `READ_DEDUP_COSINE=0.95`; keep highest-scored rep; record `dup_count`.

**Hypothesis tally** (`_tally`): per-hypothesis confirm − refute net scores across survivors.

**No-evidence exit:** if `len(survivors) <= NO_EVIDENCE_MAX_SURVIVORS=0` → return honest "no evidence" response (closes fabrication path for off-domain queries).

**Output:** `{survivors[], hyp_tally{hyp_id: {confirm, refute, score}}, suggest_next[], stats{}}`.

**Connects to:** R6 Frontier (suggest_next), R7 PCST (survivors).

**Knobs:** `JURY_CONSENSUS` (2/3), `READ_DEDUP_COSINE` (0.95), `NO_EVIDENCE_MAX_SURVIVORS` (0), `LOW_EVIDENCE_SURVIVORS` (3).

---

### R6 — Frontier Expansion (`brain/read/ppr.py` — `frontier()`)

**Input:** `kg`, `survivors`, `suggest_next` hints, `exclude` (seen set), `allowed_signals`.

**Processing:** For each survivor, visit neighbors weighted by `survivor.ml_score * edge_trust(edge_type)`. Soft hint: embed top-20 `suggest_next` → `+0.3*cosine_to(hint_vec)` bonus. Fidelity guard (`FRONTIER_STAY_IN_SCOPE=1`): frontier signals must be in `allowed_signals` (entered topic members); entities always allowed. Output: seed dict for next PPR wave, capped at `FRONTIER_TOP_K=6`.

**Repeated up to `FRONTIER_WAVES=2` times.** Threshold: `FRONTIER_MIN_SURVIVORS=8` thin-recall triggers expansion; `RECALL_WIDE=1` always runs one loosen pass.

**Accumulation fix** (Phase 2): `jr = jr + jr2` (prior wave survivors never dropped).

**Knobs:** `FRONTIER_WAVES` (2), `FRONTIER_MIN_SURVIVORS` (8), `FRONTIER_STAY_IN_SCOPE` (1), `FRONTIER_TOP_K` (6).

---

### R5.5 — Intelligent Event Scan (`brain/read/events.py` — `intelligent_scan()`)

**Input:** `kg`, `query_text`, `survivor_ids`, `focus_terms`, `priority_integrations`, `anchor_window`.

**Processing (primary mode, `EVENTS_INTELLIGENT=1`):**

1. **Topic-first selection:** enumerate all event topics (with success/failure samples); call LLM (gpt-oss-120b, json_mode) to select funnel topics covering BOTH success and failure sides — **K-sample union** (`READ_EVENT_TOPIC_SAMPLES=3`): run K times concurrently, union results → stable set (fixes "forgot purchase events" swing).
2. **Cache:** `~/.cache/atmos_kg/evtopic_{hash(query,topic-listing-sig)}.json`; invalidates when KG/listing changes. `READ_EVENT_TOPIC_CACHE` knob.
3. **Scope:** selected topics' events ∪ survivor-connected events (sharing resolved entity or same topic).
4. **Hub guard:** skip entity if degree > `READ_EVENT_ENTITY_HUB_MAX=400` (stops generic entity over-pulling).
5. **Classify outcomes** — `evidence_tools.classify_events()`: deterministic vocab; event-name and status dims; returns success/failure/neutral buckets with exact event-name/count breakdown.
6. **Legacy fallback** (`EVENTS_LEGACY=1`): cosine-scan all telemetry if intelligent yields nothing AND corpus ≤ `EVENTS_LEGACY_MAX_ROWS=50000`.

**Cache per thread:** `~/.cache/atmos_kg/inv_events_{thread_id}.json` — exact scoped event list for follow-up referents ("of those 63 how many from stripe").

**Output:** `{total_events, success_events, failure_events, neutral_events, failure_actor_count, version_breakdown, top_errors, by_integration_outcome, success_by_name, scope_records, by_event_name, sample_failures}`.

**Connects to:** R8 Hypothesize (evidence_pack event_facts), Measure stage (window derivation).

**Knobs:** `READ_EVENT_SCAN` (1), `EVENTS_INTELLIGENT` (1), `READ_EVENT_TOPIC_SAMPLES` (3), `READ_EVENT_TOPIC_CACHE` (1), `READ_EVENT_ENTITY_HUB_MAX` (400), `EVENTS_LEGACY` (1), `EVENTS_LEGACY_MAX_ROWS` (50000).

---

### R7 — PCST Bound (`brain/read/bound.py` — `bound()`)

**Input:** `kg`, `survivors` (with prize scores), `max_nodes`.

**Processing:**

1. **Prize computation:** `prize = ml_score + FUSE_PPR_WEIGHT*normalized_ppr + FUSE_TIME_WEIGHT*exp(-|ts-window_center|/tau) + BOUND_CONSENSUS_WEIGHT*consensus`.
2. **Per connected component** (reusing `kg.comp_id`): for components with >1 terminal, run `networkx.algorithms.approximation.steiner_tree()` — edges cost-weighted (`cost = 1/trust_weight`); returns minimum-cost subtree; track Steiner bridge nodes.
3. **Bridge budget cap:** if total nodes > `SUBGRAPH_MAX_NODES=50`: budget = `max(max_nodes - terminals, BOUND_MIN_BRIDGES)` bridges. Rank bridges by `(-adj_terminal_prize, -degree, bridge_id)`. Orphan pruning: iteratively remove bridges connecting <2 selected nodes.
4. **Off-graph survivors:** nodes with no data edges listed separately, not discarded.

**Output:** `{nodes[], roles{nid: "terminal"|"bridge"|"off_graph"}, edges[], terminals[], steiner_added[], off_graph[], stats{nodes, edges, steiner_added, components}}`.

**Connects to:** R7.5 Detective Enrichment, R8 Hypothesize, R10 Synthesis, Viz Builder.

**Knobs:** `SUBGRAPH_MAX_NODES` (50), `BOUND_MIN_BRIDGES` (10), `BOUND_CONSENSUS_WEIGHT` (0.5).

---

### R7.5 — Detective Enrichment (`brain/read/detective.py` — `enrich_evidence_pack()`)

**Input:** `kg`, `evidence_pack`, `bound`, `red` (reduced survivors).

**Processing:** builds `graph_chains` (trust-weighted paths linking key terminal pairs, `DETECTIVE_PATH_PAIRS=3`); chronological timeline rows; bound edge lines with F-refs; telemetry sample lines with actor/version/error. Tags rows with detective roles: causal / background / pre_trigger / falsifier / impact.

**Output:** `evidence_pack` enriched with `graph_chains`, `timeline`, `bound_edge_lines`, `telemetry_sample_lines`.

---

### R8 — Hypothesize (`brain/read/investigate.py` — `investigate()`)

**Input:** `kg`, `query`, `subs`, `reduced`, `bound`, `event_scan`, `on_reasoning`.

**Processing:**

1. **Build evidence pack** (`build_evidence_pack()`):
   - Stable order: ml_score DESC → fingerprint dedup (`_fact_fingerprint()` strips metric boilerplate) → chronological by `kg.signal_timestamp()` + node_id.
   - Assign F1…F*N* refs (cap `EVIDENCE_PACK_TOP_K=25`); build `ref_to_id` map.
   - Event telemetry → E1…En (from `events_mod.evidence_lines()`); store `event_premise` for NLI.
   - Timeline capped at `EVIDENCE_TIMELINE_LIMIT=24`.
2. **LLM call:** `gpt-oss-120b` (via `config.SYNTH_MODEL`), `temperature=0`, `max_tokens=900`, `json_mode=True`, `on_reasoning` streams live CoT. System prompt instructs: output 2–4 competing hypotheses; causation from TIMELINE (cause precedes effect); cite ONLY provided F#/E# refs; emit JSON `{reasoning, primary, hypotheses[{id, statement, evidence_for[], evidence_against[], assessment, rationale}]}`.
3. **Validation:** check every cited ref exists in `ref_to_id`/`event_premise`; normalize assessment to `{likely, possible, ruled_out}`.
4. **Fallback:** if LLM fails, surface strongest prior hypothesis from `hyp_tally`.

**Output:** `{"reasoning": str (cap 600 chars), "primary": "H1", "hypotheses": [...], "evidence_pack": pack}`.

**Connects to:** R8.5 Evidence Agent, Measure, R9 Debate, R10 Synthesis.

**Knobs:** `SYNTH_MODEL` (gpt-oss-120b), `EVIDENCE_PACK_TOP_K` (25), `EVIDENCE_TIMELINE_LIMIT` (24).

---

### R8.5 — Evidence Agent (`brain/read/agent.py` — `explore()`)

**Input:** `kg`, `query`, `primary_hypothesis`, `survivors`, `event_scan`, `scope`, `integration_plan`.

**Processing:** `gpt-oss-120b` with tool-use; up to `AGENT_MAX_STEPS=15` ReAct steps. Tools: `count_events`, `breakdown_events`, `sample_events`, `field_index`, `search_records`, `topic_members`, `entity_neighbors` (all from `brain/read/evidence_tools.py`; `FieldIndex` auto-discovers all 75 (integration, stream) schemas; every tool returns a filter recipe receipt). New grounded records merged into `evidence_pack.facts` as new F-refs.

**Output:** `{steps[], findings[], extra_node_ids[], summary: str}`.

**Connects to:** R10 Synthesis (extra F-refs in evidence_pack).

**Knobs:** `READ_AGENT` (default on), `AGENT_MAX_STEPS` (15).

---

### Measure Stage (`brain/read/measure.py`)

**Input:** `kg`, `r8`, `pack` (evidence_pack), `survivors`, `recall_window`.

**Processing (deterministic, zero LLM):**

1. **Trigger timestamp** — `_trigger_ts()`: resolve ledger refs (`trigger`/`trigger_ref`/`trigger_refs`) via `pack["ref_to_id"]` → `kg.signal_timestamp()`. Fallback: densest 80-percentile span of survivor timestamps. Fallback 2: `recall_window`. Fallback 3: corpus-wide.
2. **Window computation:** after = `[ts - MEASURE_WINDOW_PAD_H=24h, ts + MEASURE_WINDOW_SPAN_D=14d]`; before = `[ts - 14d, ts]`.
3. **Per-integration measurements** (sorted integrations from survivors, cap `MEASURE_MAX_INTEGRATIONS=6`):
   - Corpus total: `et.count({"integrations": [integ]})`.
   - Incident window count: `et.count({..., time_from, time_to})`.
   - Baseline count: `et.count({..., pre_lo, lo})`.
   - Outcome classification: `et.classify_events({...}, intent="both")` → success/failure buckets with exact event-name breakdown.
   - Dimension breakdowns (event_name, version): `et.breakdown({...}, by=dim, top_n=6)`.
   - Every call returns a receipt dict with `tool`, `value`, `recipe`, `sql`, `rows_scanned`, `capped`.
4. **M-lines assembly:** `"M1: stripe records in corpus = 450; in incident window = 312 failed, 18 succeeded"`.
5. **Exception handling:** any failure → `"M{n}: {integ} NOT measured ({error[:80]})."` and continue.

**Hard rule: NO ArcadeDB indexes on `signal_clean`** — composite (integration, stream) index returned wrong counts (3,127 vs 15,872 ground truth) for IN+LIKE shapes. All counts via full scan + row-side timestamp filter.

**Output:** `{lines: [M1, M2, ...], receipts: [{tool, value, by, rows, recipe, sql}], window: {source, trigger_ts, after[], before[]}}`. Assigned to `evidence_pack.measured`, `evidence_pack.measure_receipts`, `evidence_pack.measure_window`.

**Connects to:** R10 Synthesis (embedded in evidence payload as `[MEASURED NUMBERS]` block), Evidence Frame (for chat follow-up scoping).

**Knobs:** `READ_MEASURE_WINDOW_PAD_H` (24.0 h), `READ_MEASURE_WINDOW_SPAN_D` (14.0 d), `READ_MEASURE_MAX_INTEGRATIONS` (6), `EVIDENCE_CLASSIFY_TOP` (500).

---

### Evidence Frame Persistence

After the Measure stage, `r8["evidence_frame"]` is assembled:

```json
{
  "query": "why are checkouts dropping?",
  "integrations": ["stripe", "amplitude", "github"],
  "window": {"source": "trigger F1", "trigger_ts": "...", "after": [...], "before": [...]},
  "measured": ["M1: stripe...", ...],
  "recipes": [{...}, ...]
}
```

Persisted by the server as `[EVIDENCE FRAME]{json}` in the chat context for follow-ups. Chat follow-ups ("out of those how many from stripe") intersect this frame with their query scope deterministically, never re-scanning the corpus.

---

### R9 — Debate (`brain/read/debate.py`)

**Input:** `query`, `primary_statement`, `evidence_pack`, `on_reasoning`.

**Processing:** single `gpt-oss-120b` call, `temperature=0`, `json_mode=True`. System prompt defines two lenses:

- **PM lens:** business impact (users affected, revenue, urgency) — "is this big enough to be the root cause?"
- **Engineer lens:** causation vs correlation (timeline integrity, mechanism, confounds, missing data).

**Output fields (validated; defaults to "medium" if malformed):**
- `pm_view` (str, ≤800 chars), `eng_view` (str, ≤800 chars), `counter_evidence` (list ≤6 items ≤200 chars each), `missing_data` (str ≤500 chars), `confidence` (EXACTLY one of "high" / "medium" / "low").

**Connects to:** R10 Synthesis (confidence + counter_evidence + missing_data embedded in dossier).

**Knobs:** `DEBATE_MODEL` (gpt-oss-120b).

---

### Think Stage (`brain/read/think.py`)

**Input:** `query`, `context`, `sub_questions`.

**Processing:** single `gpt-oss-120b` call, `temperature=0`, fixed seed, `THINK_MAX_TOKENS≈300`. System prompt forbids stating conclusions or inventing numbers; instructs to cover (1) what the question asks, (2) plausible explanation types, (3) which tools to check, (4) plan for confirming causation. Output: 2–4 paragraphs plain prose.

**Gated by:** `READ_THINK` (default on) + `llm.have_keys()`. Returns `""` if flag off (graceful degradation).

**Output:** displayed as opening "Chain of Thought" card in the Investigation timeline, before any evidence is revealed.

---

### Digest Stage (`brain/read/digest.py`)

**Input:** per-stage: `stage_name`, `payload` (compact output stats).

**Processing:** deterministic templating (ZERO LLM calls). Templates per stage: decompose ("Broke the question into N sub-questions"), scope ("Entered topics: X; N records in scope"), jury ("From N judged records, M grounded survivors"), events ("N telemetry events — F failures across A actors"), etc.

**Output:** one factual sentence per call; accumulated in `stage_digests[]` and passed to R10 as a stage-log block anti-hallucination reference. Persisted in case file + thread memory for follow-up consistency.

---

### R10 — Synthesis (`brain/read/synthesize.py`)

**Input:** `kg`, `query`, `r8`, `debate_out`, `stage_digests`, `bound`, `agent_out`, `on_reasoning`.

**Processing:**

1. **Dossier assembly** — chronological timeline, graph chains, F-facts with quotes+timestamps, E-facts (telemetry aggregates), M-lines (measured counts), R8 winning hypothesis, debate views, stage log; cap at `SYNTH_DOSSIER_MAX_CHARS=50000`.
2. **User message construction** — 7 sections: USER QUESTION, GROUNDED RECORDS, TELEMETRY SUMMARY, MEASURED COUNTS, NUMBERS DISCIPLINE, PRIMARY HYPOTHESIS, FULL DOSSIER. Includes CONFIDENCE TARGET injection: if evidence shows ≥85% failures on ONE version, ≥30 total, ≥3 independent tools (`_structural_confidence()` returns "high"), injects `"high"` confidence target so badge is stable run-to-run.
3. **LLM call** — `kimi-k2.6` (via `FINAL_MODEL`), `temperature=SYNTH_TEMP=0.4`, `reasoning_effort="high"`, `max_tokens=SYNTH_MAX_TOKENS=1024`, streaming via `on_reasoning`. System prompt: verbatim `reasoner_prompt.SYSTEM` (318 lines — see Reasoner-Prompt Doctrine below). Output: 3–4 paragraphs markdown prose with `(F#)/(E#)` citations + `casefile` JSON trailer.
4. **Trailer parse** (`casefile.parse_trailer()`): extract `{verdict, confidence, ref_classes{ref: "causal"|"background"|"pre_trigger"|"falsifier"|"impact"}}` from fenced JSON block; strip from prose; fall back to composition-derived classes if trailer absent/malformed.
5. **Quality gate** (`_narrative_quality_ok()`): ≥`SYNTH_NARRATIVE_MIN_CHARS=400` chars AND ≥3 cited F#/E# refs. If failed: deterministic fallback (`detective_mod.build_expanded_narrative()`); status: `synth_status="gate_failed:len=...,cites=..."`.
6. **Verdict source** — priority: trailer verdict → narrative opening extraction → R8 statement. Recorded as `verdict_source ∈ {trailer, narrative, hypothesis}`.
7. **Ruled-out panel** (`casefile.derive_ruled_out()`) — deterministic from R8 ledger: `evidence_against` refs + `rationale`. Doctrine 10.9: "ruled out" only if disconfirming evidence present; else "unsupported by the current evidence". **No second LLM call** (old `_ruled_out_llm` deleted in Phase 1 / One Brain).
8. **Arithmetic check** (`casefile.check_arithmetic()`): regex-find "X of Y (Z%)" patterns; flag if `|X/Y*100 - Z| > 0.75`.
9. **Timeline selection** (`casefile.contract_timeline_rows()`): one row per cited F-ref; sourced from `pack["facts"]` (not the pre-capped `pack["timeline"]`); chronological.
10. **Minimum runway guarantee:** `llm.extend_deadline_to(now + SYNTH_MIN_RUNWAY_SEC=480s)` ensures synthesis gets at least 8 minutes regardless of front-half spend.

**Reasoning-Prompt Doctrine summary** (`brain/read/reasoner_prompt.py`, 318 lines):
- **LAYER A (adaptive):** question type (root-cause/inventory/status/comparison), incident type (code/vendor/config/data/multi-cause), scope, depth.
- **LAYER B (fixed, never relax):** confidence labeled evidence-keyed (§6); temporal order checked (§7 — cause precedes effect, pre-trigger scan against ALL refs, conflict → max MEDIUM); causal claims grounded with edge grades (§8 — mechanistic/correlational/order-uncertain); no fabrication (§9 — every number verbatim, no transformed stats, bounded absence claims); mandatory falsifiers (§10 — quantified, record-specific, disproof condition); ambiguity surfaced (§11); scope justified (§4); question-premise checked (§5).
- **16-stage investigation procedure** (§3): gather → skeleton → triggers → temporal scan → causal account → stress-test → confidence (last) → compose → self-check (§16, 14-point checklist).

**Connects to:** R11 NLI Gate, R12 Viz + Report.

**Knobs:** `FINAL_MODEL` (kimi-k2.6), `SYNTH_TEMP` (0.4), `SYNTH_MAX_TOKENS` (1024), `SYNTH_NARRATIVE_MIN_CHARS` (400), `SYNTH_MIN_RUNWAY_SEC` (480 s), `SYNTH_DOSSIER_MAX_CHARS` (50000), `STRUCT_CONF_FAIL_PCT` (85), `STRUCT_CONF_MIN_FAILURES` (30), `STRUCT_CONF_MIN_TOOLS` (3).

---

### R11 — NLI Gate (`brain/read/verifier.py` — `entailment_scores()`)

**Input:** `evidence_chain`, `narrative`, `root_cause`, evidence pack facts.

**Processing (three batched checks, Phase 4 — one batched forward pass per gate):**

1. **Evidence-chain verification:** (premise, claim) pairs from fallback evidence chain; premises via `_premise_for()` (normalized_text + embed_text + label + quoted fact, longest first); batch DeBERTa-MNLI entailment; threshold `ANSWER_NLI_ENTAIL_MIN=0.5`.
2. **Narrative-level verification:** `cited_sentences(narrative, valid_refs)` — sentences mentioning F#/E# refs, deduped by ref, cap 18; batch-score against premises.
3. **Root-cause entailment:** top-14 facts + top-8 event-facts against `root_cause` string.

**Output:** `grounding = {checked, entailed, pass_rate, narrative_checked, narrative_entailed, narrative_pass_rate, root_cause_entailed, root_cause_score}`.

**Confidence + caveat guards (post-synthesis):**
- Structural confidence floor: `_structural_confidence(pack)` returns "high" if version-concentration pattern → suppresses false NLI downgrades (DeBERTa often scores correct domain prose near 0).
- Weak root-cause grounding: if `root_cause_score < 0.5` AND no structural floor → downgrade confidence "high"→"medium" + caveat.
- Weak narrative: if `narrative_pass_rate < ANSWER_GROUNDING_DOWNGRADE=0.5` AND no structural floor → add grounding caveat.
- Named-tool drift: if named tools provide <34% of survivor evidence → downgrade + caveat.
- Low-evidence: if survivors ≤ `LOW_EVIDENCE_SURVIVORS=3` → caveat.
- Provider errors: if >JURY_ERROR_CAVEAT_FRAC=0.2 of judged nodes lost all votes → incompleteness caveat.

**Knobs:** `ANSWER_NLI_ENTAIL_MIN` (0.5), `ANSWER_GROUNDING_DOWNGRADE` (0.5), `LOW_EVIDENCE_SURVIVORS` (3), `JURY_ERROR_CAVEAT_FRAC` (0.2).

---

### R12 — Visualization + Report Composition

#### Viz Builder (`brain/read/viz.py`)

**Input:** `kg`, `query`, `evidence_pack`, investigation `result` dict.

**Panel gates (deterministic, no LLM):**
- **impact:** `events.total_events > 0`.
- **graph:** `subgraph.nodes ≥ 3` AND edges non-empty.
- **hypotheses:** `≥2` competing hypotheses.
- Cap: `VIZ_MAX_PANELS=5`.

**Panel builders (`_build_panel()`):**
- **impact:** `_impact_viz_data(events)` → outcomes, by_version (top 6), by_event_name (top 8), by_integration_outcome (top 8), success_by_name, top_errors, sample_failures.
- **graph:** `_subgraph_viz_data(subgraph)` → D3-friendly `{nodes: [{id, label, integration, node_type}], links: [{source, target, type, evidence_span}]}`.
- **hypotheses:** `_hypothesis_viz_data(hypotheses, result)` → items with assessment + `is_primary`; `root_cause` (500-char cap); `confidence`.

**One sanitizer:** `casefile.strip_md()` strips ALL markdown (fences, bold, italics, links, headers, strikethrough) before any label truncation. `_clean(s, n)`: word-boundary truncate to n chars.

#### Report Composer (`brain/read/report/`)

**Input:** investigation `result` dict; `compose(result) → ReportSpec`.

**Shared context (`ctx`):** `coverage.build_coverage(result)` → 18-tool strip; `scoped_tools` (union of integration plan + subgraph + events); `deploy_markers` (timestamps from change_tools); `conf = contract.conf_from_result(result)`; `actions = actions.build_actions(result)`.

**Section order (fixed, 13+ sections):** verdict-sticky (L1) → tldr (L1) → kpis (L1) → timeline (L2) → causal (L2) → evidence (L2) → territory-eng (L2, gate: change_tools ∩ scope) → territory-observability (L2, error_tools ∩ scope) → territory-analytics (L2, telemetry_tools ∩ scope) → territory-finance (L2, stripe ∈ scope AND $ fields) → territory-voice (L2, voice_tools ∩ scope) → impact (L2) → ruled-out (L2) → caveats (L2, mandatory) → actions (L1) → coverage (L2, always) → appendix (L3).

**Layers:** L1 = visible; L2 = accordion; L3 = toggle.

**Chart type selector (`viz_select.pick_viz()`):** deterministic decision matrix by (intent, data_shape, territory, n_series, cardinality). Territory overrides: finance+composition → waterfall; analytics+flow → funnel; observability+trend → annotated_line.

**Output:** `ReportSpec {archetype: "incident"|"lookup", coverage: {...}, sections: [Section]}`.

**Knobs:** `VIZ_MAX_PANELS` (5), `DETECTIVE_PATH_PAIRS` (3).

---

### LLM Provider Layer (`brain/read/llm.py`)

**Role:** low-level HTTP client routing all read-path LLM calls; determinism, rate control, deadline enforcement.

**Provider routing:**
- `_is_gptoss(model)`: starts with `"openai/gpt-oss"` → NVIDIA NIM endpoint (`NVIDIA_API_URL`).
- `_is_kimi(model)`: starts with `"moonshotai/kimi"` → NVIDIA NIM.
- Mistral models → `MISTRAL_API_URL`.

**Request body construction (`_body()`):**
- **gpt-oss:** `max_tokens = max(user_max, GPTOSS_MIN_OUTPUT_TOKENS=6000)` floor (reasoning budget); `reasoning_effort`; `seed`; `response_format: json_object` if json_mode.
- **Kimi:** `chat_template_kwargs: {"thinking": True}`; no `reasoning_effort`; full `KIMI_MAX_TOKENS=32768` (thinking blocks until done — `KIMI_FALLBACK_TIMEOUT=240s`).
- **Mistral:** `random_seed` (not `seed`); no `top_p`/`reasoning_effort`.

**Blocking call (`complete()`):** retry loop 0–`LLM_MAX_RETRIES=2`: deadline check (`_check_deadline()` raises `HaltError`); HTTP POST timeout `LLM_TIMEOUT=30s`; 429 → honor Retry-After + AIMD backoff; 400+json_mode → retry as plaintext; ≥500 → backoff retry; ≥400 client error → raise `LLMError`.

**Streaming call (`complete_stream()`):** SSE line parse; `delta.reasoning_content` → `on_reasoning()`; `delta.content` → buffer + `on_content()`; stream fail → fallback to blocking `complete()`.

**Async jury batch (`judge_batch()` + `_judge_batch_async()`):** `asyncio.gather()` over prompts × votes. Concurrency semaphore (auto-sized). Per-vote seeds: `LLM_SEED + v*JURY_VOTE_SEED_STRIDE`. Deadline-sliced waits (`_dsleep()`, `HALT_SLEEP_SLICE=1.0s`). Inflight tracking. Tolerant: failed vote → None. `LAST_JURY_STATS` populated.

**Wall-clock safety:** `set_deadline(epoch)`, `extend_deadline_to(epoch)` (extend-only), `clear_deadline()`. `HaltError` bypasses `complete_safe()` so a stalled endpoint aborts cleanly, never ships a template answer.

**JSON parser (`parse_json()`):** fence extraction → `json.loads()` → outermost `{...}`/`[...]` salvage → None (never raises).

**Knobs:** (see Reference Tables below for full list).

---

## What the user sees

When a user submits a causal question in the AI chat section, they see a live timeline of cards appearing one by one as each stage completes. The experience proceeds in roughly this order:

**1. "Thinking about your question" card** — appears immediately, streaming the gpt-oss router's live chain-of-thought reasoning in real time (character by character). The user sees the model reasoning about whether this is a causal investigation, a data lookup, or a follow-up.

**2. "Decomposing question" card** — shows the 3–5 sub-questions the system will investigate (e.g., "What recent deploy touched checkout?", "What is the error signature?", "Who is impacted?"). If the sub-questions were cached from a prior run on the same question, this appears instantly.

**3. "Mapping the knowledge graph" card** — shows which topics were entered (e.g., "Checkout Conversion Dropped", "Promo Validation Errors"), the number of records in scope, and the integration search priority. Anchor entities (e.g., "v2.2.1V", "checkout-service") are listed.

**4. "Forming preliminary hypotheses" card** — streams live reasoning from gpt-oss as it generates 2–4 competing root-cause hypotheses (e.g., "H1: v2.2.1 promo-code validation change; H2: Stripe outage"). The user sees the model's reasoning process, not just the conclusions.

**5. "Recalling evidence" card** — shows how many candidates Personalized PageRank surfaced across the 5 recall lenses (e.g., "284 candidates across text kNN, entity neighborhood, named tools").

**6. Live jury progress** — a progress bar ("Judging 152 / 284 records") updates as ministral-3b-2512 evaluates each candidate. The user can see the investigation is actively working, not stalled.

**7. "Analyzing evidence" card** — shows the jury results: how many records were judged, how many passed the consensus + grounding gate (e.g., "38 grounded survivors from 152 judged"), and the hypothesis tally (which hypotheses have positive vs negative jury consensus).

**8. "Hypothesizing root cause" card** — streams the reasoner's live thinking as it walks the evidence timeline and proposes a primary hypothesis with rationale, evidence-for, and evidence-against for each competing theory.

**9. "Pressure-testing the finding" card** — shows the PM vs Engineer debate: the PM's impact assessment, the engineer's causation critique, identified counter-evidence, and missing data. The final categorical confidence (high / medium / low) appears here.

**10. "Synthesizing your answer" card** — the final answer begins typewriting character by character. The user reads the narrative as it streams. The answer is written as flowing prose with inline citations (F1), (E1), etc.

After the typewriter completes, the frontend renders additional interactive panels:

- **Verdict badge** — a colored pill ("HIGH CONFIDENCE" / "MEDIUM CONFIDENCE" / "LOW CONFIDENCE") with the root-cause headline (≤500 chars).
- **TL;DR bullets** — 5 bullets: what happened, why, impact (who/how many), current status, next steps.
- **KPI tiles** — headline metrics: total events analyzed, failure count + percentage, distinct users affected, (if Stripe in scope) dollar amount at risk.
- **Timeline panel** — chronological event rows with pivot markers (first signal, change event, first impact), overlaid with deploy annotation lines; a cumulative count chart alongside.
- **Evidence network** — interactive D3 force-graph of the grounded subgraph (survivors + bridges), color-coded by integration, sized by degree, with edge tooltips showing evidence spans.
- **Theories tested panel** — accordion showing each competing hypothesis, its assessment (likely / possible / ruled out), rationale, and evidence-for/against refs.
- **Ruled out** — hypotheses that were discarded, with grounded reasons (never fabricated — derived deterministically from R8's jury ledger).
- **Caveats** — amber warning cards: grounding pass-rate ("X of Y cited claims entailed by source"), causal ceiling if root-cause not entailed, missing data, counter-evidence items.
- **Coverage strip** — 18-tool strip showing which integrations contributed data (lit chips) vs. were checked but found nothing (dimmed chips), with a trust line ("Based on data from X of 18 connected sources").
- **Appendix** (collapsed toggle) — raw sub-questions, missing data details.

All numbers in the final answer trace to real KG nodes or measured tool counts (M-lines). The user can click any (F1)/(E1) citation to open the source record in the Graph Explorer.

For follow-up questions ("of those how many from stripe?", "what was the total successful?"), the chat model reads from the `[MEASURED NUMBERS]` block injected by the server and answers directly from the investigation's own numbers — it never re-queries the corpus and produces a different total.

---

## Key design decisions & moats

### Anti-Hallucination: 6 Independent Locks

1. **Grounding lock in the jury** — non-neutral stance requires a verbatim `evidence_span` that is a real substring of the node text (case/whitespace-insensitive, ≥3 chars). A 3B model cannot defend a position it cannot quote. If the span is invalid, the stance is forced to neutral. This closes "model made it up" by construction.

2. **No-data exit** — if `len(survivors) ≤ NO_EVIDENCE_MAX_SURVIVORS=0` after jury reduction, the investigation returns an honest "I have no grounded evidence" response. Off-domain queries (zero survivors) never produce fabricated answers.

3. **Frontier fidelity** — expansion stays within entered topic communities (`FRONTIER_STAY_IN_SCOPE=1`). A GitHub investigation cannot drift into Datadog narratives by crossing a weak edge. Entities (the cross-tool glue) are always allowed past; signals must be topic-bounded.

4. **NLI gate (R11)** — every cited claim in the final narrative is entailment-checked against its source premise (DeBERTa-MNLI, batched, threshold 0.5). A structural confidence floor (≥85% failures on one version, ≥30 total, ≥3 tools) independently validates high confidence without relying on NLI scores (which score correct domain prose near 0 due to domain mismatch). Only one path to "high" confidence: structural evidence OR tight NLI — never LLM hedging.

5. **Ruled-out from grounded ledger** — the ruled-out panel is derived deterministically from R8's `evidence_against` refs (jury-grounded). No second LLM call that could fabricate disconfirmation. Doctrine 10.9: absence of evidence → "unsupported", not "ruled out."

6. **Reasoner-prompt doctrine (318 lines)** — hard LAYER B rules that never relax: temporal integrity (cause must precede effect; pre-trigger scan against all cited records; conflict → max MEDIUM confidence); specific attribution (distinguish total failures vs failures on suspect version vs failures matching named mechanism); mandatory falsifiers with disproof condition; bounded absence claims; no transformed statistics.

### Determinism & Reproducibility

- **Prelim hypotheses cached on `(query, KG-signature)`** — KG signature = (nodes + edges + signals row counts). Same query on same KG → identical hypotheses → identical jury input → identical survivors. New data (write-path rebuild) changes signature → fresh hypotheses. Solves the 14↔38 survivor swing that plagued pre-fix runs.
- **Decompose cached on `(query, context, model)`** — same question always decomposes identically, eliminating a second pre-jury variance source.
- **Event scope cached per `(query, topic-listing-sig)`** — same question on same KG always selects the same funnel topics; fixes the "Purchase events dropped" swing (153↔120 mixpanel).
- **Per-investigation event cache** (`inv_events_{thread_id}.json`) — follow-up referents ("of those 63 how many from stripe") answer from the exact cached set, not a fresh scan.
- **Jury determinism** — Ministral-3B at temp=0, seed=0, canonical single vote → byte-identical verdicts per node.
- **All rank-and-cap operations sort by `(score, node_id)`** — stable tie-breaks eliminate ordering-dependent survivor variance.
- **Measure stage is zero-LLM** — same trigger timestamp → same window → same counts every run.

### Provenance & Receipts

Every grounded fact, edge, count, and hypothesis carries an auditable receipt:
- KG nodes: `source_signal_id`, `evidence_span`, `confidence`, `check_passed` (NLI-verified).
- KG edges: `edge_type`, `predicate`, `evidence_span`, `confidence`, `source_signal_id`.
- F-refs in evidence_pack: source integration, timestamp, exact quote, node_id (clickable in Graph Explorer).
- E-refs: sample event id, exact event-name+count breakdown.
- M-lines: `tool`, `value`, `recipe`, `sql`, `rows_scanned`, `capped` (per measure receipt).
- Grounding stats: `{checked, entailed, pass_rate}` shipped to frontend.
- `verdict_source ∈ {trailer, narrative, hypothesis}` disambiguates where the final badge came from.
- `synth_status ∈ {ok, no_llm, empty, gate_failed:...}` records synthesis path for debugging.

### Scale

- **69% jury call reduction** — cascade early-stop + pre-filter: 590 calls vs 1,908 baseline; 0×429 both measured runs.
- **21× KG load speedup** — snapshot cache: 0.17 s vs 3.6 s full ArcadeDB fetch.
- **Graph-grounded event retrieval** — enters from survivors, traverses KG edges to structurally connected events; no cosine sweep of 917k+ telemetry rows; sub-second scoping at scale.
- **Concurrent KG load + decompose** — Phase 4: eliminates 2–5 s of pure wall-clock waste.
- **Batched NLI** — Phase 4: all entailment scoring in one batched forward pass per gate (16× vs serial DeBERTa calls).
- **PCST bound** — reduces 100k+ neighborhood tokens to ≤50 nodes for synthesis (83–99% token reduction).

---

## Reference tables

### DB Tables Touched (all PURE READ during investigation)

| Table | Read/Write | Purpose |
|---|---|---|
| `kg_nodes` | READ | Signal, entity, topic, umbrella nodes with embeddings |
| `kg_edges` | READ | Grounded relationships between nodes |
| `kg_node_facts` | READ | NLI-verified property facts per node |
| `signal_clean` | READ | Deduplicated source records with structured_fields |
| `brain_status` | READ | Investigation running-state check |
| `chat_conversations` | READ | Thread context for follow-up routing |
| `chat_messages` | READ | Prior conversation history for context building |

Cache files (not DB):
- `~/.cache/atmos_kg/kg_{BRAIN_DB}_v{schema}.pkl` — KG snapshot (auto-invalidated on write-path rebuild)
- `~/.cache/atmos_kg/hyp_{hash}.json` — prelim hypotheses (keyed on query + KG-sig)
- `~/.cache/atmos_kg/dec{hash}.json` — decomposed sub-questions (keyed on query + context)
- `~/.cache/atmos_kg/evtopic_{hash}.json` — event topic selection (keyed on query + topic-listing-sig)
- `~/.cache/atmos_kg/inv_events_{thread_id}.json` — per-investigation scoped event list

### Models Used

| Model | Stage | Settings |
|---|---|---|
| `openai/gpt-oss-120b` | R0 Router | temp=1.0, reasoning_effort=high, json_mode |
| `openai/gpt-oss-120b` | R1 Decompose | temp=0, seed=0, max_tokens=256, json_mode, cached |
| `openai/gpt-oss-120b` | R3.5 Prelim Hypotheses | temp=0, seed=0, K-sample concurrent, cached |
| `openai/gpt-oss-120b` | Think (R0.5) | temp=0, seed=0, max_tokens≈300 |
| `openai/gpt-oss-120b` | R8 Hypothesize | temp=0, max_tokens=900, json_mode, streaming CoT |
| `openai/gpt-oss-120b` | R9 Debate | temp=0, json_mode |
| `openai/gpt-oss-120b` | R8.5 Evidence Agent | tool-use, AGENT_MAX_STEPS=15 |
| `ministral-3b-2512` | R5 Node-Jury | temp=0, seed=0, max_tokens=280, json_mode, 3 keys AIMD |
| `moonshotai/kimi-k2.6` | R10 Synthesis | temp=0.4, reasoning_effort=high, max_tokens=1024, streaming |
| `EmbeddingGemma-308M` | Scoring (R5a), Dedup, ER | 768-d cosine, MPS/CPU, deterministic |
| `DeBERTa-MNLI` | R11 NLI Gate | batched entailment, threshold 0.5 |

### Environment-Variable Knobs

| Knob | Default | Purpose |
|---|---|---|
| `READ_ROUTER_MODEL` | `openai/gpt-oss-120b` | Router + decompose + hypotheses model |
| `READ_FINAL_MODEL` | `moonshotai/kimi-k2.6` | R10 synthesis model |
| `READ_JURY_MODEL` | `ministral-3b-2512` | Node-Jury model |
| `READ_SYNTH_MODEL` | `openai/gpt-oss-120b` | R8 hypothesize + R9 debate model |
| `READ_LLM_TEMPERATURE` | `0.0` | Default temperature (determinism lock) |
| `READ_LLM_SEED` | `0` | Fixed random seed |
| `READ_SYNTH_TEMP` | `0.4` | R10 synthesis temperature |
| `READ_ROUTER_TEMP` | `1.0` | R0 router temperature |
| `INVESTIGATION_BUDGET_SEC` | `300` | Wall-clock timeout (whole investigation) |
| `SYNTH_MIN_RUNWAY_SEC` | `480` | Synthesis guaranteed minimum runway |
| `JURY_SCORE_FLOOR` | `0.45` | ML cosine gate (pre-filter + reduce) |
| `JURY_CONSENSUS` | `0.667` | Jury agreement fraction (2/3) |
| `JURY_VOTES` | `1` | Votes per candidate |
| `JURY_CASCADE` | `1` | Banded cascade early-stop |
| `JURY_CASCADE_MIN_NEW` | `3` | New survivors needed to continue chunk |
| `JURY_CASCADE_MIN_SURVIVORS` | `8` | Don't cut tail below this total |
| `JURY_CHUNK_SECONDS` | `2.0` | Adaptive chunk size in scheduler-capacity seconds |
| `JURY_PER_KEY_RPS` | `12` | Per-Mistral-key rate limit |
| `JURY_CONCURRENCY` | `0` | 0=auto (~54 slots) |
| `JURY_AIMD_BACKOFF` | `0.5` | Rate multiplier on 429 |
| `JURY_AIMD_RECOVER_FRAC` | `0.05` | Rate additive recovery per success |
| `JURY_RESCUE_SUBFLOOR` | `0` | Jury sub-floor nodes (opt-in) |
| `PPR_ALPHA` | `0.85` | PageRank restart probability |
| `PPR_TOP_N` | `200` | Candidate pool per sub-question |
| `PPR_HUB_PENALTY` | `1.0` | Hub-dampening exponent |
| `PPR_ADMIT_WEAK_EDGES` | `0` | Include SIMILAR_TO/TEMPORAL_NEAR in PPR |
| `RECALL_WIDE` | `1` | Enable 5-lens wide recall |
| `RECALL_TEXT_K` | `200` | Cosine kNN pool size |
| `RECALL_TEXT_MIN_COSINE` | `0.5` | Text lens floor |
| `RECALL_ENTITY_MAX` | `500` | Max signals from entity neighborhood |
| `RECALL_ENTITY_HOPS` | `2` | Entity traversal depth |
| `RECALL_TIME_MAX` | `500` | Max signals in time window |
| `RECALL_TIME_WINDOW_H` | `12` | Time window padding (hours) |
| `RECALL_UNIVERSE_MAX` | `2000` | Hard cap on jury candidate pool |
| `SCOPE_TOP_TOPICS` | `3` | Max topics entered |
| `SCOPE_MIN_TOPIC_COSINE` | `0.35` | Topic entry floor |
| `SCOPE_TOP_ANCHORS` | `8` | Top-K entity/signal seeds |
| `HYP_SAMPLES` | `2` | Concurrent hypothesis framing samples |
| `HYP_MAX` | `4` | Max hypotheses after dedup |
| `HYP_DEDUP_COSINE` | `0.88` | Unique-meaning threshold |
| `HYP_CACHE` | `1` | Cache hypotheses and decompose |
| `READ_HYP_CACHE_DIR` | `~/.cache/atmos_kg` | Cache directory |
| `SUBGRAPH_MAX_NODES` | `50` | PCST target subgraph size |
| `BOUND_MIN_BRIDGES` | `10` | Minimum Steiner bridges |
| `BOUND_CONSENSUS_WEIGHT` | `0.5` | Jury consensus contribution to PCST prize |
| `FRONTIER_WAVES` | `2` | Max frontier expansion waves |
| `FRONTIER_MIN_SURVIVORS` | `8` | Thin-recall threshold |
| `FRONTIER_STAY_IN_SCOPE` | `1` | Anti-drift frontier fidelity guard |
| `EVENTS_INTELLIGENT` | `1` | Topic-first graph-grounded event retrieval |
| `READ_EVENT_TOPIC_SAMPLES` | `3` | K-sample union for funnel topic selection |
| `READ_EVENT_TOPIC_CACHE` | `1` | Cache event topic selection |
| `READ_EVENT_ENTITY_HUB_MAX` | `400` | Skip hub entities in event traversal |
| `EVENTS_LEGACY_MAX_ROWS` | `50000` | Legacy cosine scan corpus ceiling |
| `EVIDENCE_PACK_TOP_K` | `25` | Max F-facts in evidence pack |
| `EVIDENCE_TIMELINE_LIMIT` | `24` | Max timeline rows fed to R8 LLM |
| `ANSWER_NLI_ENTAIL_MIN` | `0.5` | NLI entailment gate threshold |
| `ANSWER_GROUNDING_DOWNGRADE` | `0.5` | Narrative pass-rate threshold for downgrade |
| `NO_EVIDENCE_MAX_SURVIVORS` | `0` | No-evidence exit threshold |
| `LOW_EVIDENCE_SURVIVORS` | `3` | Low-evidence caveat threshold |
| `JURY_ERROR_CAVEAT_FRAC` | `0.2` | Failed-vote caveat fraction |
| `READ_MEASURE_WINDOW_PAD_H` | `24.0` | Measure window: hours before trigger |
| `READ_MEASURE_WINDOW_SPAN_D` | `14.0` | Measure window: days after trigger |
| `READ_MEASURE_MAX_INTEGRATIONS` | `6` | Cap on measured integrations |
| `READ_AGENT` | `1` | Enable R8.5 evidence agent |
| `AGENT_MAX_STEPS` | `15` | Max evidence agent tool calls |
| `READ_THINK` | `1` | Enable pre-data Think stage |
| `READ_KG_CACHE` | `1` | KG snapshot caching |
| `NVIDIA_API_KEY` | (required) | NVIDIA NIM API key (gpt-oss + kimi) |
| `MISTRAL_API_KEY_1/_2/_3` | (required) | 3 independent Mistral keys (jury) |
| `NVIDIA_API_URL` | `https://integrate.api.nvidia.com/v1` | NVIDIA NIM endpoint |
| `MISTRAL_API_URL` | `https://api.mistral.ai/v1/chat/completions` | Mistral endpoint |
| `READ_FORCE_ROUTE` | (unset) | Override route for escalation |
| `READ_SERVER_SPAWN` | (unset) | If 1, ignore SIGINT (server controls lifecycle) |
| `VIZ_MAX_PANELS` | `5` | Maximum visualization panels |
| `SYNTH_DOSSIER_MAX_CHARS` | `50000` | Evidence dossier size cap for synthesis |
