# Read Path · Investigator Orchestration & Routing

## Thesis

The Investigator Orchestration & Routing subsystem is the layer that turns a natural-language "why" question into a provably grounded root-cause case file — without ever fabricating a claim. It does this by chaining six purpose-built modules through the RJR (Recall → Jury → Reason) algorithm: a three-route classifier that decides whether a question deserves a full investigation or a 2-second lookup or a memory-read follow-up (R0); a decomposer that fans the question out into four diagnostic angles before touching any data (R1); a scope gate that bounds the traversal to the 2–3 most relevant topic clusters and named-tool signal sets, preventing drift to unrelated corners of the graph (R2/R3); a hypothesis generator whose output is cryptographically cached so the jury's stance targets are byte-identical on re-runs of the same query against the same KG (R3.5); a top-level orchestrator that drives the entire R0→R12 pipeline, streams a live timeline to the browser, enforces a wall-clock budget, and implements six independent code-level hallucination exits (none of which can be talked around by the LLM); an R8 reasoner that assembles a numbered, timestamped evidence pack and asks a strong model to derive competing hypotheses from the timeline rather than from correlation; and a bounded ReAct agent (R8.5) that chases missed evidence with read-only graph tools, enforcing that the model can only cite node IDs the tools actually returned. The moat is the combination: the grounding lock is structural (not a prompt instruction), the determinism guarantee is cryptographic (a cache key over query + KG state), the cost discipline is algorithmic (69% jury-call reduction via pre-filter + banded cascade), and the cross-tool coherence is end-to-end (18 integrations share one 768-d embedding space, and follow-up numbers always trace back to the investigation's own measured counts). No competing "AI over SaaS data" product is known to have all six properties simultaneously.

---

## Architecture & data flow

The subsystem is a sequential pipeline spawned as a detached `python3` subprocess by the `.venv` FastAPI server. Every stage streams NDJSON events to `stdout`; the server relays them as SSE to the browser via `POST /api/investigate`.

```
Browser (chat box)
    │  POST /api/investigate
    ▼
server.py (.venv)
    │  spawn python3 -m brain.read.investigate_all
    │  BRAIN_DB=atmos_kg, READ_SERVER_SPAWN=1
    ▼
investigate_all.py  ← THE ORCHESTRATOR (R0→R12)
    │
    ├─ R0   router.py           classify: chat / lookup / investigation
    │        │  LLM + 2 deterministic safeguard overrides
    │        ▼
    ├─ R1   decompose.py        query → 3-5 diagnostic sub-questions
    │        │  gpt-oss-120b, json_mode, 256 tokens
    │        │  [runs CONCURRENTLY with KG load]
    │        ▼
    ├─ KG   graph.load()        signature-validated pickle (21× speedup warm)
    │        │
    │        ▼
    ├─ R2/3 scope.py            topic entry (cosine floor 0.35) + per-subq anchors
    │        │  EmbeddingGemma batch embed; entity 1.1× seed weight
    │        ▼
    ├─ R3.5 scope.prelim_hypotheses()   2-4 candidate explanations
    │        │  2 parallel samples, embedding dedup at 0.86, CACHED on (query, KG-sig)
    │        ▼
    ├─ R4   ppr.ppr_recall()    Personalized PageRank from anchors
    │        │  edge-trust weights; hub penalty; up to 200 candidates/sub-q
    │        ▼
    ├─ R5   score + jury + reduce   ML cosine floor (0.45) + ministral-3b swarm + span gate
    │        │  banded cascade: adaptive chunk, early-stop, 69% call reduction
    │        ▼
    ├─ R5.5 events.intelligent_scan   topic-first telemetry retrieval
    │        ▼
    ├─ R6   ppr.frontier()      expand if < 8 survivors; fidelity-bounded
    │        ▼
    ├─ R7   bound.bound()       PCST subgraph; consensus prize weights
    │        ▼
    ├─ R8   investigate.py      evidence pack (F-refs + E-refs + timeline) → gpt-oss-120b → hypotheses
    │        │  timeline-anchored causality; ref validation; assessment vocab cap
    │        ▼
    ├─ R8.5 agent.py            bounded ReAct loop (AGENT_MAX_STEPS=4)
    │        │  deterministic preflight; grounding lock on valid_ids; integration-targeted search
    │        ▼
    ├─ R9   debate              PM vs Engineer structured debate
    │        ▼
    ├─ R10/11 synthesize        cited narrative + DeBERTa-NLI gate
    │        ▼
    └─ R12  viz / report        recharts panels; [[CHART:x]] marker cleanup

Lookup route branch:
    investigate_all._lookup → lookup_agent.run()  (2-5s, no KG traversal)

Chat route branch:
    investigate_all (chat handler) → llm.complete_safe + [MEASURED NUMBERS] block
```

**Shared resources:**
- DB tables read (never written): `kg_nodes`, `kg_edges`, `kg_node_facts`, `entity_resolution_map`, `signal_clean`
- KG snapshot: `graph.load()` returns a cached, signature-validated in-memory object
- Hypothesis cache: `~/.cache/atmos_kg/hyp_*.json` (shared by `decompose` and `scope.prelim_hypotheses`)
- LLM client: `brain/read/llm.py` — all stages call through this; deadline + HaltError propagates globally
- Config knobs: all `READ_*` / `JURY_*` / `SCOPE_*` / `FUSE_*` / `AGENT_*` in `brain/config.py`

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`investigate_all.py`](files/read_orchestrator/investigate_all.md) | Top-level orchestrator: R0→R12 pipeline, SSE emitter, routing guard, budget, 6 hallucination exits | Six independent code-level hallucination exits + thread-aware routing prevent number mutation across follow-ups |
| [`router.py`](files/read_orchestrator/router.md) | R0: classify every question as chat / lookup / investigation | Two deterministic safeguard overrides close the greeting-wrapper and retrieval-as-investigation misroutes that the LLM alone can't prevent |
| [`decompose.py`](files/read_orchestrator/decompose.md) | R1: break a root-cause query into 3-5 diagnostic sub-questions | Cached on (query, context-hash) so identical inputs produce identical sub-questions → identical PPR anchors; +15.56 EM on StepChain benchmarks |
| [`scope.py`](files/read_orchestrator/scope.md) | R2/R3: topic-scoped recall universe + anchor seed nodes + R3.5 preliminary hypotheses | Hypothesis cache keyed to (query, KG-state-signature) makes the jury's stance targets byte-identical across re-runs; entity anchors get 1.1× weight as cross-tool glue |
| [`investigate.py`](files/read_orchestrator/investigate.md) | R8: evidence pack assembly + abductive hypothesis generation | F-ref validation gate: the LLM physically cannot cite a node not in the evidence pack; timeline-anchored causality rule forces temporal reasoning over correlation |
| [`agent.py`](files/read_orchestrator/agent.md) | R8.5: bounded ReAct agent — read-only graph tools, deep-dive for missed evidence | Grounding lock by construction: `valid_ids` grows only when a tool returns a node id; fabricated ids are silently dropped before synthesis |
| [`think.py`](files/read_orchestrator/think.md) | R0.5: pre-investigation planning monologue (currently flag-gated off; superseded by live gpt-oss CoT) | `STRICT` clause forbids version strings and ticket IDs before any data is seen, enforcing a hard semantic separation between planning and findings |

---

## Deep dive

### `investigate_all.py` — The orchestrator

`investigate_all.py` (~1,042 lines) is the single entry point for every user question. It owns the wall-clock budget (`INVESTIGATION_BUDGET_SEC=300`; raises `HaltError` on exhaustion), the thread-safe `Emitter` that serialises NDJSON events from concurrent worker threads, and the full R0→R12 stage sequence. The most defensible piece is the triple-gate pre-jury filter: every candidate must independently clear (a) an EmbeddingGemma cosine floor of 0.45 (the spec's "unrelated" line, deterministic), (b) a ministral-3b categorical jury vote at `temp=0+seed` with a verbatim `evidence_span` (no span → neutral, not relevant), and (c) the `reduce` code gate requiring `ml_score >= floor AND ≥2/3 consensus AND span present` — a competitor's RAG system fails all three simultaneously.

The banded cascade makes this affordable: chunk size is adaptive (`JURY_CHUNK_SECONDS=4.0 × aggregate_RPS / votes` ≈ 144 at 3 keys × 12 RPS), early-stop fires when a chunk adds fewer than 1 new survivor and ≥8 survivors already exist, yielding 590–607 jury calls vs. 1,908 in the pre-cascade baseline (−69%) with identical survivor sets. The synthesis runway extension (`SYNTH_MIN_RUNWAY_SEC=480`) ensures the budget is never exhausted at 95% completion. Six hallucination exits are deterministic code checks that cannot be overridden by the LLM: no-data exit (0 survivors), frontier fidelity (expansion cannot leave entered topics), integration-name scope fidelity (named tool ≥34% of survivors or confidence caps at medium), NLI gate on the root-cause sentence, off-domain chat refusal, and thread-aware routing (follow-up back-references read the `[MEASURED NUMBERS]` block verbatim, never re-querying for a different total).

The concurrent KG load + R1 decompose is a 2–5s wall-clock savings: `ThreadPoolExecutor` submits `decompose.decompose` and immediately calls `graph.load()` (I/O + deserialization); `_dec_fut.result()` blocks only after the KG is ready, so whichever finishes first waits for the other. Live chain-of-thought callbacks (`_live` factory, throttled by `STAGE_COT_MIN_CHARS` + `STAGE_COT_INTERVAL_SEC`) stream each LLM stage's real `reasoning_content` to the browser as the model thinks.

---

### `router.py` — R0 classifier

`router.py` calls `gpt-oss-120b` with `reasoning_effort="high"` and `json_mode=True`, streaming the model's live chain-of-thought into the frontend "router" timeline card. The system prompt encodes 13 few-shot examples for the most common misroute patterns, an explicit standalone-question context override (preventing `"who is impacted?"` from hitting the MEMORY RULE without prior context and returning nothing), and a toss-up tiebreaker (`lookup` preferred over `investigation` when causal intent is absent). Two deterministic safeguard functions correct the LLM's two dominant error modes: `_safeguard_chat_override` catches greeting-wrapped workspace questions (`"Hi, are there any major issues with DTF printing?"`) that the LLM routes to `chat`; `_safeguard_lookup_override` catches retrieval-phrased requests (`"show me the latest 10 tickets"`) that the LLM routes to `investigation`, but only after checking `_CAUSAL_HINTS` — so "show me why tickets are failing" stays as investigation. The `via` field (`"llm" / "safeguard" / "heuristic"`) makes every routing decision auditable.

The deepest piece is the separation of `_EXACT_CHITCHAT` from `_GREETING_CHITCHAT`: `"help"` is exact-match only (so `"help me understand why X is failing"` never dead-ends to chat), while `"hello"` is prefix-match (so `"hello there!"` always routes to chat). This was a Phase 3 fix that closed a class of real-user misroutes. The `_PREAMBLE_RE` loop strips leading politeness wrappers iteratively until idempotent, handling stacked preambles like `"hi there, can you please tell me…"`.

---

### `decompose.py` — R1 sub-question decomposer

`decompose.py` runs a single 256-token `gpt-oss-120b` call to produce 3–5 targeted sub-questions covering four mandated angles: triggering change/deploy, error signature, impact scope, and timeline. The questions are grounding-constrained — the system prompt explicitly forbids the model from introducing version strings, names, or numbers not in the original query, preventing the decomposition from injecting hallucinated anchors that would bias PPR toward unrelated graph regions. The `_fallback` template (four hard-coded angle questions with the original query embedded) ensures the pipeline never proceeds with zero sub-questions even when the LLM is unavailable.

The cache key is `SHA-256(dec | normalized_query | sha256(context)[:10] | model_name)`, stored at `~/.cache/atmos_kg/hyp_dec<22-hex>.json`. The context hash means a fresh-thread question and a follow-up question with `[EVIDENCE FRAME]` context produce different keys — both are cached independently. On a cache hit the function returns `_cached[:5]` directly, paying zero LLM cost. This is one of the two pre-jury non-determinism sources the architecture closes (the other is `scope.prelim_hypotheses`): because `gpt-oss-120b` at NVIDIA does not honour `seed` byte-identically at `temp=0` due to provider-side batching, the cache is the only reliable determinism mechanism.

---

### `scope.py` — R2/R3 topic entry + R3.5 preliminary hypotheses

`scope.py` does three things: it embeds the query and all sub-questions in a single batched `embedder.embed()` call (MPS/GPU, batch 64), runs `kg.topk_topics()` against every topic centroid with a cosine floor of 0.35 (entering the best topic anyway with `"below_floor": True` if nothing clears the floor, so the investigation never returns nothing), and builds per-sub-question anchor seed vectors for PPR. Entity anchors receive a `1.1×` weight over signal anchors in the seed dict (`_seed_dict`) because entities are cross-integration glue nodes — a `v2.2.1` entity is simultaneously pointed to by Stripe charges, GitHub commits, Jira issues, Sentry errors, and Amplitude events, so higher seed weight spreads PPR aggressively through the cross-tool hub.

The `_named_integrations` detector identifies all tool names in the query (in query-string order), filtering through `_ambiguous_ok` which rejects common-English slugs like `"teams"`, `"linear"`, and `"notion"` unless they appear with tool-ish context (preposition, domain noun, or capitalized mid-sentence). If any tool is named, ALL of that tool's records are union-added to the scope set before anchors are computed — so `"why are stripe charges failing?"` never drifts into an unrelated GitHub topic just because that topic has a higher cosine to the word "failing".

`prelim_hypotheses` runs two parallel `gpt-oss-120b` calls using deterministic framing lenses (neutral and operational-external bias), merges and deduplication-filters the outputs at EmbeddingGemma cosine 0.86, caps at `HYP_MAX=6`, and writes the result to `~/.cache/atmos_kg/hyp_<24-hex>.json` keyed to `(query, KG-state-sig)`. The KG-state signature (`nodes-edges-signals` counts from `kg.stats()`) means the cache automatically invalidates when new data is written. This cache is the root fix for the 14↔38 run-to-run survivor swing traced in the §0l audit: the jury anchors relevance to these hypothesis texts, so identical texts → identical jury input → identical consensus set.

---

### `investigate.py` — R8 abductive reasoner

`investigate.py` assembles the evidence pack and runs the hypothesis-generation call. `_stable_survivor_order` is a two-pass algorithm: first select the top-K unique survivors by `(-ml_score, id)` (deterministic tie-break), deduplicating via `_fact_fingerprint` (strips 3 known boilerplate patterns, lowercases, truncates to 14 tokens); then re-sort the selected set by `(timestamp, id)` so F-refs map to chronological order in the prompt. The evidence pack contains F-refs (KG facts with verbatim `evidence_span` from the jury), E-refs (telemetry aggregates as `event_premise` strings, distinct from single-event nodes so the NLI gate checks E-claims against the aggregate line), a timeline spanning both jury survivors and PCST bridge nodes, graph chains from `detective.enrich_evidence_pack`, and the preliminary jury tally (labeled explicitly as "prior, noisy" in the prompt).

The system prompt enforces two load-bearing rules: "a cause must PRECEDE its effects and connect via grounded edges" (timeline-first causality, not correlation) and "use ONLY provided facts — never invent" (closed-world constraint). The post-parse validation at lines 161–164 drops every F-ref or E-ref the model cites that isn't in `ref_to_id` — a fabricated `"F99"` is silently removed before the case file is built. The `assessment` vocabulary is capped to `likely / possible / ruled_out` (three values); the NLI gate at R11 caps a `likely` primary to `medium` confidence if the root-cause sentence isn't verbatim-entailed, which is what killed the old `high ↔ medium` confidence flip. The graceful fallback (lines 152–159) produces a structurally identical response from the top-3 preliminary tally entries when the LLM is unavailable.

---

### `agent.py` — R8.5 bounded ReAct agent

`agent.py` implements a bounded ReAct exploration loop capped at `AGENT_MAX_STEPS=4` total tool calls (preflight + LLM, hard limit). The deterministic preflight (`_deterministic_preflight`) runs 5 fixed tool calls — `schema`, `evidence_timeline`, `integration_overview` × 2 priority tools, `aggregate_events`, `get_node` on the strongest survivor — before any LLM token is generated, guaranteeing a grounded investigation even when no API keys exist. `AGENT_MIN_STEPS=3` blocks the model from emitting a `finish` action before it has done real work, preventing the circular-reasoning pattern where the model summarizes the hypothesis it was handed as if it had investigated it.

The grounding lock is structural: `valid_ids` grows only when a tool returns a node id (`_append_step` adds all `seen` ids from each tool call). `_collect_finish` filters `node_ids` in the finish action against `valid_ids` — any fabricated id is silently discarded. This is the hardest property to replicate: instruction-based guardrails ("only cite real nodes") can be ignored by the model under distributional pressure; the structural filter cannot. The system prompt injects the integration plan (pre-computed by `ip_mod.plan_integrations`) as a `INTEGRATION SEARCH PLAN` block, steering the model to targeted `search_integration` calls over the 6 most relevant tools rather than expensive global `search` sweeps — a direct cost reduction lever. All agent findings enter the evidence pack as ordinary F-facts and still pass through the R11 DeBERTa-NLI gate.

---

### `think.py` — R0.5 planning monologue (flag-gated)

`think.py` implements a pre-investigation chain-of-thought monologue at R0.5 — a 2–4 paragraph first-person plan of what to check, mapping each cause category to the specific integrated tools (deploys → GitHub/GitLab, errors → Sentry/Datadog, revenue impact → Stripe, funnel drop → Amplitude/Mixpanel). The module is currently deactivated in the live pipeline (`READ_THINK` flag; gpt-oss-120b's real `reasoning_content` streaming, added later, supersedes it functionally). The `STRICT` clause in the system prompt is the anti-hallucination guarantee: specific version strings, ticket IDs, and numbers are explicitly prohibited at the planning stage because no data has been retrieved yet — this enforces a hard semantic separation between planning (R0.5) and findings (R8). The function uses `llm.complete_safe()` with `default=""` so a failed call silently returns an empty string without interrupting the investigation; the 300-token cap reflects the cost principle (a planning paragraph needs no more).

---

## Moats in this subsystem

- **Triple-gate survivor filter (ML cosine + categorical jury + verbatim span):** any of the three gates alone is insufficient; all three must pass simultaneously. A pure cosine RAG system fails the jury (categorical intent) and span (grounding lock) gates independently.
- **Determinism via cryptographic caching of non-deterministic LLM outputs:** `gpt-oss-120b` at NVIDIA does not honour `seed` byte-identically; the `(query, KG-sig)` cache on both `decompose` and `prelim_hypotheses` closes this, making survivor sets identical across re-runs on the same data. Proof: pre-cache runs swung 14↔38 survivors; post-cache they are stable.
- **Thread-aware routing prevents follow-up number mutation:** the `_refs_prior` regex + `_has_prior` context-block detection locks memory-answerable follow-ups to the `chat` route, which reads `[MEASURED NUMBERS]` verbatim. The investigation's own 172 / 53 Stripe successes cannot be replaced by a fresh query's incompatible totals.
- **Grounding lock by construction in the ReAct agent:** `valid_ids` grows only via tool return values; `_collect_finish` filters against it. Instruction-based guardrails leave a gap this architecture closes.
- **Banded cascade with provably loss-free pre-filter:** sub-floor candidates (ML score < 0.45) can never pass reduce; filtering them before jury is provably survivor-identical and cuts jury calls by ~30–50%. The adaptive chunk size + early-stop accounts for the remaining −69% reduction (1,908 → 590–607 calls, 0 HTTP 429s).
- **Cross-tool entity anchors as first-class citizens:** entity nodes receive 1.1× PPR seed weight and are the primary cross-integration glue; a `v2.2.1` entity simultaneously bridges Stripe, GitHub, Jira, Sentry, and Amplitude, surfacing the causal chain without any hardcoded cross-tool rules.
- **Six independent code-level hallucination exits:** no-data exit, frontier fidelity, named-tool scope fidelity + confidence cap, NLI gate on root-cause sentence, off-domain chat refusal, thread-aware routing. Each is a deterministic check, not a prompt instruction.
- **Wall-clock budget + synthesis runway guarantee:** `INVESTIGATION_BUDGET_SEC=300` with clean `HaltError` closes the 29-minute hang; `SYNTH_MIN_RUNWAY_SEC=480` ensures the answer is never lost at 95% completion.
- **F-ref citation validation at R8:** every hypothesis citation is validated against `ref_to_id`; a hallucinated `"F99"` is silently dropped. The `assessment` vocabulary cap (3 values) makes the R11 confidence-ceiling logic deterministic.

---

## For the website

- **"Answers that don't hallucinate — provably."** Every record the AI references passes a deterministic ML gate, a swarm of categorical jurors at temperature zero, and a DeBERTa-NLI fact-check before reaching your screen. Six independent code-level checks — not prompt engineering — prevent a confident wrong answer. Proof point: the no-data exit, named-tool scope guard, and NLI root-cause check all passed a 6-agent adversarial audit.

- **"One question, 18 tools, one consistent answer."** Every follow-up — "how many stripe failures?", "which version?", "are you sure?" — reads the same measured numbers the original investigation computed. The routing layer locks memory-answerable follow-ups to the investigation's own grounded record; no follow-up can silently re-query and return a different total. Proof point: "total successful events from above investigation" returns 172; "out of those from stripe" returns 53 — same run, same numbers.

- **"A 45-second investigation that would take a PM 4 hours."** The R0→R12 pipeline — topic scoping, PageRank recall, jury pre-filter + banded cascade, PCST subgraph bound, abductive hypothesize, PM-vs-Engineer debate, cited synthesis — runs in ~45–60s on a single machine. The adaptive jury cascade cut LLM calls by 69% (1,908 → 590–607) without changing the answer. Every knob is env-overridable; nothing is hardcoded to a specific API tier.

- **"Atmos asks four questions before it answers yours."** Before searching across 18 SaaS tools, the investigator decomposes every root-cause question into targeted diagnostic angles (triggering change, error signature, blast radius, timeline) — the same mental model a senior engineer uses, automated and applied in parallel across your entire data graph. Proof point: the decomposition step alone adds +15.56 EM on StepChain multi-hop benchmarks.

- **"Same question, same answer — every time."** A cryptographic cache on `(query, KG-state-signature)` makes both the sub-question decomposition and the preliminary hypotheses byte-identical on repeat runs. A PM can re-run an investigation to verify findings and get the same result. New data changes the cache key; stale data never re-runs a fresh LLM call.

- **"The AI that actually investigates — not just retrieves."** At R8.5, Atmos deploys an autonomous agent with graph-traversal tools (find_path, compare, neighbors, count_events) to trace evidence chains the first pass missed — then enforces that every finding cites a real node id before it reaches the answer. Grounding is structural, not instructional: fabricated references are silently dropped by a code filter before synthesis.

- **"Knows where to look — across all 18 tools, instantly."** The scope layer enters the knowledge graph through the 2–3 most relevant topic clusters in milliseconds. If you name a specific tool, every record from that tool is folded into scope regardless of topic affinity — so "why are stripe charges failing?" never drifts into unrelated GitHub incident data.
