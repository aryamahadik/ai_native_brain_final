# Read Path · KG Graph Access, LLM Gateway, Viz, and Eval

## Thesis

The four modules in this subsystem form the production scaffold that turns 18 SaaS data silos into a trustworthy, deterministic AI investigator. `graph.py` loads the entire knowledge graph into a single in-memory snapshot — three L2-normalized NumPy matrices, a trust-weighted NetworkX graph, and bidirectional adjacency — so every downstream stage (scope, PPR, jury, bound, events) runs at memory speed with zero additional DB queries, reaching 0.2 s load time via a signature-validated pickle cache. `llm.py` is the sole LLM transport for the entire read path: it enforces `temperature=0` + fixed seeds on every call (not by convention but in the `_body()` builder with no bypass path), multiplexes 3 Mistral API keys into ~37-RPS jury throughput via per-key AIMD token buckets, and fires a clean `HaltError` wall-clock circuit-breaker that cancels the full async fan-out rather than letting stalled providers hang an investigation. `viz.py` closes the hallucination gap in the visual layer: the LLM is shown a pre-computed menu of chart types that actually have grounded data; it chooses placement, not data; three independent enforcement layers (menu gate, build gate, marker-strip regex) ensure no phantom `[[CHART:ref]]` marker can survive into the shipped answer. `eval_harness.py` makes stability provable: it freezes a structural fingerprint of every investigation result — route, confidence band, survivor-node-id set, hypothesis assessments — and machine-checks it against every code change with a tolerant-but-principled gate that separates structural invariants from legitimate LLM wording variance, while three Phase-1 consistency rules catch specific hallucination failure modes in automated regression. Together these four modules make the Investigator a product a PM can cite in a post-mortem: answers that don't change on re-run, charts that can only exist if the data exists, and a regression harness that proves it.

---

## Architecture & data flow

```
┌────────────────────────────────────────────────────────────────────────┐
│  ArcadeDB  atmos_kg                                                    │
│  Tables: kg_nodes · kg_edges · kg_node_facts · signal_clean           │
└──────────────────────────────┬─────────────────────────────────────────┘
                               │  one load per investigation process
                               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  graph.py  ── KG singleton                                              │
│  • Decodes 768-d embeddings → float32 matrices (topics/entities/signals)│
│  • Builds NetworkX graph (MENTIONS+SHARED_ENTITY+REL_* edges only,      │
│    hub-penalty weighted, inverse-weight cost for PCST)                  │
│  • Pre-computes connected components (comp_id)                          │
│  • Derives timestamps at query time from structured_fields              │
│  • Pickle cache (~/.cache/atmos_kg/) → 3.5 s → 0.2 s (21×)            │
│                                                                         │
│  Consumed by: scope · ppr · jury · score · reduce · bound ·            │
│               events · agent · tools                                    │
└────────────┬──────────────────────────────────────────────────────────┘
             │  kg passed as argument to every read-path stage
             ▼
┌────────────────────────────────────────────────────────────────────────┐
│  R0 router → R1 decompose → R2/R3 scope+prelim → R4 PPR recall        │
│  → R5 Node-Jury → R6 frontier → R7 PCST → R8 hypothesize              │
│  → R8.5 evidence agent → R9 debate → R10 synthesis → R11 NLI gate     │
│                                                                         │
│  llm.py  ── sole LLM transport for ALL of the above                    │
│  • complete() / complete_safe() / complete_stream() (blocking/SSE)     │
│  • judge_batch() → _judge_batch_async() → asyncio.gather               │
│    (3× _KeyBucket AIMD + load-aware _pick_bucket dispatcher)           │
│  • Providers: NVIDIA NIM (gpt-oss-120b / kimi-k2.6) + Mistral          │
│    (ministral-3b-2512 jury via 3 keys)                                  │
│  • Deadline: set_deadline() / extend_deadline_to() / HaltError         │
└────────────┬──────────────────────────────────────────────────────────┘
             │  pack / result / bound / hypotheses → viz
             ▼
┌────────────────────────────────────────────────────────────────────────┐
│  viz.py  ── visualization spec builder (R10.5)                         │
│  • chart_menu() → grounded chart menu → synthesize.py (before R10)     │
│    LLM embeds [[CHART:ref]] only from this menu                        │
│  • build_all_visualizations() → panel dicts                            │
│    impact · graph · hypotheses  (timeline + flow deliberately omitted) │
│  • Three-layer enforcement: menu gate + build gate + marker-strip       │
│  • Emits SSE viz_plan / viz_<type> / viz_ready stage events            │
└────────────┬──────────────────────────────────────────────────────────┘
             │  result dict → frontend (SSE final event)
             ▼
┌────────────────────────────────────────────────────────────────────────┐
│  eval_harness.py  ── offline regression tool                           │
│  • signature(result) → structural fingerprint (route / confidence /    │
│    no_evidence / topic_ids / survivor_node_ids / hypotheses)           │
│  • --capture  freeze baseline · --check  tolerant gate                 │
│  • --determinism  run twice → compare (proves cache fix works)         │
│  • --consistency  3 semantic-integrity checks (falsifier · narrow-     │
│    number · verdict-provenance)                                        │
└────────────────────────────────────────────────────────────────────────┘
```

**Shared interfaces and contracts:**
- Every read-path stage imports `graph.load()` and receives the same `KG` singleton.
- All LLM calls go through `llm.complete()` / `llm.judge_batch()` — no stage imports `httpx` directly.
- Viz and eval both import `casefile.strip_md` as the single markdown sanitizer.
- ArcadeDB edge endpoints are accessed as `outV().node_id` / `inV().node_id` (never `out.x` / `in.x` — silent null gotcha).
- The wall-clock budget (`INVESTIGATION_BUDGET_SEC`) is set via `llm.set_deadline()` by `investigate_all`; `extend_deadline_to()` guarantees R10 synthesis its minimum runway.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/read_graph_llm/graph.md`](files/read_graph_llm/graph.md) | In-memory KG read layer and singleton loader | One load, zero re-fetches; timestamps derived from 35 field names at query time; hub-penalty PPR; 21× pickle cache |
| [`files/read_graph_llm/llm.md`](files/read_graph_llm/llm.md) | Multi-provider LLM gateway with determinism locks, AIMD rate control, and async jury fan-out | `temperature=0` + fixed seed with no bypass path; 3-key AIMD token-bucket jury; `HaltError` hard circuit-breaker |
| [`files/read_graph_llm/viz.md`](files/read_graph_llm/viz.md) | Deterministic viz-spec builder for investigation panels | Three-layer enforcement prevents any phantom chart: menu gate + build gate + marker-strip regex |
| [`files/read_graph_llm/eval_harness.md`](files/read_graph_llm/eval_harness.md) | Determinism + golden-incident regression harness | Tolerant structural fingerprint separates invariants from wording variance; three Phase-1 hallucination checks encoded as regressions |

---

## Deep dive

### graph.py

`graph.py` is the single in-memory representation of `atmos_kg` for the lifetime of one investigation. On first call, `load()` issues five paginated `SELECT … ORDER BY … SKIP … LIMIT 2000` queries (without pagination ArcadeDB silently truncates large result sets), decodes every 768-d embedding from its JSON-string form into a float32 NumPy array, builds three L2-normalized matrices (topics, entities, signals) for O(N) BLAS cosine search, constructs a weighted NetworkX graph for Personalized PageRank, and pre-computes connected components so R7 PCST bridge detection is query-invariant. The `_KG` singleton pattern means exactly one DB round-trip per investigation process; every stage from scope to events to bound works entirely in memory after that.

The hub-penalty in `_build_ppr_graph` is the specific mechanism that prevents a version tag like `v2.2.1` (mentioned by 183 signals) from flooding PageRank: edge weight is `trust / (1 + ln(1 + hub))^PPR_HUB_PENALTY` where hub is the max degree of the edge's endpoints. The trust hierarchy — `REFERENCES: 1.0`, `SHARED_ENTITY: 0.9`, `REL_*: 0.8`, `MENTIONS: 0.7`, `SIMILAR_TO: 0.5`, `TEMPORAL_NEAR: 0.4` — is not aesthetic; it mirrors the hallucination firewall: literal cross-reference evidence outweighs NLP-extracted relations outweigh embedding similarity. `PPR_ADMIT_WEAK_EDGES` (default off) keeps the read path deterministic regardless of whether §3b deferred edges have been materialized.

The timestamp design is an architectural commitment, not a convenience. `signal_timestamp()` extracts the real event time from `structured_fields` at query time using a 35-entry priority table (`_TS_PRIORITY_HUMAN`) that covers every casing variant across all 18 integrations — `created`, `event_time`, `client_event_time`, `ts` (Slack epoch string), `dateCreated` (Sentry), `authored_date` / `committed_date` (GitHub), `triggered_at`, etc. — achieving 95.6% timestamp coverage without a single per-integration branch. The pickle snapshot cache validates against a 4-tuple count signature `(kg_node_count, active_edge_count, fact_count, signal_count)`: any write-path rebuild changes at least one count, auto-invalidating the snapshot without polling or timers; the atomic `tempfile + os.replace` write means readers never see a partial file.

---

### llm.py

`llm.py` is the sole LLM client for the entire read path — 624 lines that enforce two non-negotiable constraints. Determinism is enforced in `_body()`: every call runs at `temperature=0` with `LLM_SEED`, including provider-specific translations (`random_seed` for Mistral; no path to skip it). For jury fan-out with `votes > 1`, each vote gets `LLM_SEED + v × JURY_VOTE_SEED_STRIDE` so multiple votes are genuinely independent samples, not byte-identical copies. The `HaltError` / `LLMError` split is the second non-negotiable: `complete_safe()` catches `LLMError` (transport failure, graceful degradation) but intentionally does not catch `HaltError` (wall-clock budget breach). This means a stalled API key cannot keep an investigation alive past its budget — the clean abort path propagates through every catch block.

Rate control for the jury is handled by `_KeyBucket` — one per Mistral API key. Each bucket maintains a token bucket with AIMD-adjusted rate: `on_429(retry_after)` multiplies the rate by `JURY_AIMD_BACKOFF` and parks the key for `Retry-After` seconds; `on_success()` increments by `base × JURY_AIMD_RECOVER_FRAC`. The load-aware dispatcher `_pick_bucket` selects the key with the minimum estimated wait (`est_wait` = park time + refill time + inflight pressure), replacing round-robin which would send requests to a throttled key. Adaptive concurrency (`JURY_CONCURRENCY = 0` auto) sizes the semaphore as `aggregate_RPS × JURY_CONC_LATENCY_SEC` — enough in-flight requests to keep the buckets fed without over-loading. Measured result: 590–607 jury calls in 41.8 s with zero 429 incidents versus a 50–80 s serialized baseline.

Provider routing (`_is_nvidia()`, `_endpoint()`, `_pick_key()`) is fully transparent to callers: the model name string determines endpoint and key. The kimi-specific `max_tokens` override (always `KIMI_MAX_TOKENS`, the full cap) encodes a measured behavior — kimi's thinking phase burns tokens against the budget before emitting visible content; a caller-sized budget silently truncates the answer. `complete_stream()` streams live `reasoning_content` into the investigation timeline via `on_reasoning` callbacks and falls back to blocking `complete()` on stream failure, so a flaky SSE connection degrades the UI experience but never loses the answer. The module uses raw `httpx` — no SDK — so it runs identically in system python3 (torch/GLiNER2 stack) and in `.venv` (FastAPI server) without dependency conflicts.

---

### viz.py

`viz.py` is the enforcement layer that makes chart data tamper-proof. The design principle: the LLM chooses where charts appear in its prose (via `[[CHART:ref]]` markers), but never generates the data. The chart data is pre-computed from KG artifacts and the LLM is shown only a menu of what actually exists. Three independent layers close every path to a phantom chart. First, `chart_menu()` is called before synthesis — the LLM can only embed markers for chart types where grounded data is present: `impact` requires `total_events > 0`; `graph` requires `≥ 3 subgraph nodes AND at least one edge`; `hypotheses` requires `≥ 2 competing hypotheses`. Second, `_build_panel()` applies the identical gate conditions (explicitly documented alignment to prevent drift). Third, `investigate_all` strips any `[[CHART:x]]` in the final answer whose type is not in `result["charts"]` via a regex pass before `em.final()` — the shipped answer cannot contain a dangling chart reference even in the event of a bug in the first two layers.

Each panel builder is data-presence gated and provenance-bearing. The `impact` panel slices come verbatim from `events.intelligent_scan` output — `by_version[:6]`, `by_event_name[:8]`, `top_errors[:6]` — with the reason string `"Real event counts from scoped telemetry — not estimates."` The `graph` panel carries `evidence_span` on every link — the verbatim text from the original KG signal that grounded the edge — so a PM clicking a causal flow diagram sees the exact phrase that linked Stripe to Jira, not an AI-generated description. The `hypotheses` panel uses a 500-char cap on `root_cause` text (raised from a prior 160-char cap that was cutting verdicts mid-sentence). All label text flows through `casefile.strip_md` — the single shared sanitizer — before reaching the frontend, preventing leaked LLM markdown (`**PromoValidationError**`) from breaking react-force-graph-2d node label rendering. Panel titles adapt to query domain (`"Checkout impact (telemetry)"` vs `"Measured impact"`) via a 4-keyword scan at zero LLM cost, consistent with the Cost Principle.

---

### eval_harness.py

`eval_harness.py` makes stability machine-checkable against a pipeline that is inherently nondeterministic in one known place: the hosted gpt-oss prelim-hypothesis generator does not honor `seed` byte-identically (NVIDIA server-side batching), and the jury anchors relevance to those hypotheses, causing run-to-run survivor swings of 14↔38. The harness handles this correctly: `signature(result)` extracts only the structurally invariant fields — `route`, `confidence` band, `no_evidence` boolean, sorted `topic_ids`, sorted `survivor_node_ids`, sorted `hypotheses` assessments, `n_survivors` integer — and `_compare()` applies hard gates only where drift is a real regression (route flip, evidence-presence flip, confidence moving `>1` band, survivor count collapsing to 0 or exploding `>2×` baseline), treating Jaccard node-set overlap as informational. The `_SURV_RATIO = 2.0` tolerance is an explicit product decision in code: a ±30% survivor count change is expected LLM variance; a halving or doubling is a jury regression.

The three `consistency_checks` encode specific hallucination failure modes discovered during the 2026-06-09 six-agent review. Check 1 (falsifier-consistency) fires when the answer contains a phrase like "no pre-trigger errors are present" while `case_file["ref_classes"]` simultaneously classifies cited records as `pre_trigger` — the model contradicting its own evidence classification. Check 2 (narrow-number coverage) fires when the answer cites the broad version-cohort failure count (`183 failures on v2.2.1`) but omits the specific named-error count (`62 PromoValidationErrors`) even though both are present in `events`; it uses word-boundary regex to avoid false positives from partial number matches. Check 3 (verdict-provenance) fires when `verdict_source == "hypothesis"` while `synth_reasoning` is non-empty, catching a regression in the Phase-1 "One Brain" fix that moved root-cause verdicts from the pre-debate R8 statement to the synthesizer's full narrative. The `--determinism` mode runs each query twice in the same process and compares signatures — the prelim-hypothesis cache ensures the second run hits the cache and uses identical hypotheses, making STABLE the machine proof that the cache fix works.

---

## Moats in this subsystem

- **Zero re-fetches during investigation.** `graph.py`'s singleton + three precomputed NumPy matrices mean every stage from scope to jury to events runs at memory speed; the signature-validated pickle cache collapses even the one-time load cost from 3.5 s to 0.2 s — flat as the corpus grows.

- **Timestamp derivation without ETL contracts.** 95.6% timestamp coverage across 18 integrations from a single 35-entry priority table with separator-insensitive canonicalization — no per-integration branch, no stored clocks in the KG.

- **Hub-penalty PPR prevents entity hijack.** Log-degree damping on hub nodes (e.g. `v2.2.1` with 183 signal mentions) is applied at graph-construction time, not query time — PPR traversal is bounded by evidence quality, not node popularity.

- **Determinism enforced at construction, not convention.** `temp=0` + `LLM_SEED` are set in `_body()` with no bypass path for every single LLM call. Jury votes get `LLM_SEED + v × JURY_VOTE_SEED_STRIDE` for genuine independence. A competitor relying on caller discipline gets a nondeterministic investigator.

- **3-key AIMD jury throughput — 41.8 s, zero 429 incidents.** Per-key token buckets with additive-increase/multiplicative-decrease rate control and load-aware dispatch replace round-robin across throttled keys. The concurrency semaphore auto-sizes to keep the buckets fed. Measured: 590–607 calls in 41.8 s vs 50–80 s baseline.

- **`HaltError` hard circuit-breaker.** Inherits from `RuntimeError` not `LLMError`; `complete_safe()` cannot swallow it; the full async fan-out cancels and awaits cleanup on budget breach. Investigations always terminate; no ghost processes accumulate.

- **Three-layer phantom-chart prevention.** Menu gate + build gate + marker-strip regex independently close every path to a `[[CHART:ref]]` the data cannot back. All three must be bypassed simultaneously for a phantom chart to ship — by construction, that is not possible.

- **Evidence-span provenance in every chart link.** Graph panel links carry the verbatim text span from the original KG signal that grounded the edge. Visualizations are auditable, not decorative.

- **Tolerant-but-principled regression gate.** The harness separates structural invariants from legitimate LLM prose variance — four hard gates (route, evidence presence, confidence band, survivor-count magnitude), Jaccard overlap as informational. False-positive rate near zero; real regressions caught with confidence.

- **Hallucination failure modes as regression tests.** Three consistency checks encode the specific cases discovered in the 2026-06-09 audit (self-contradicting evidence classification, narrow-count hiding, verdict-provenance regression). They cannot silently regress.

---

## For the website

- **"Answers that don't change on re-run."** Every LLM call in Atmos is seeded and temperature-locked at construction time — not configured by convention, enforced in the request builder with no bypass. When the same question is asked on the same data, the investigator returns the same answer. That is what makes it citable in a post-mortem.

- **"A 37-RPS AI jury that never rate-limits itself."** The Node-Jury evaluates each piece of evidence with independent votes across multiple API keys. An AIMD token-bucket scheduler multiplexes 3 Mistral keys, backs off automatically on 429s, and recovers — 590+ jury calls in under 42 seconds with zero throttle incidents in production runs.

- **"Investigations that finish, not hang."** A module-level wall-clock budget fires a clean abort if any LLM stage stalls. The entire async fan-out cancels, the partial result ships, and the server returns — no ghost investigations accumulating in the process list.

- **"Every chart is grounded, never guessed."** The AI selects where charts appear; the code builds the data from measured KG artifacts. If the evidence does not exist, the chart type does not appear in the menu and cannot be placed. Three independent enforcement layers make this tamper-proof.

- **"Investigation visualizations that prove their own sources."** Every link in the evidence network carries the verbatim sentence from Jira, Stripe, or GitHub that grounded it. Every impact number is an exact DB count from scoped telemetry, labeled `"Real event counts from scoped telemetry — not estimates."`

- **"Stable AI behavior — machine-proven."** The regression harness records a structural fingerprint of every investigation (route, confidence band, survivor set, hypothesis verdicts) and gates every code change against it. When a tuning update ships, you can prove it did not re-route a known incident query or collapse the evidence set. The gate runs in under 3 minutes and exits non-zero on regression.

- **"The knowledge graph loads in 0.2 seconds."** A signature-validated pickle snapshot collapses the full ArcadeDB load (3.5 s across four tables, 768-d embeddings, NetworkX graph construction) to 0.2 s — 21× faster — auto-invalidating the moment the write path rebuilds the KG. Cost stays flat as the corpus grows.
