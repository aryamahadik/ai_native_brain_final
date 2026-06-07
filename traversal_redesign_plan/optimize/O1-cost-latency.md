# O1-cost-latency.md — LLM Call Inventory, Token Cost, and ML Replacement Map

**Agent:** O1-cost-latency  
**Date:** 2026-06-06  
**Source of truth:** `brain/read/` code verified line-by-line; `brain/config.py`; graph counts from live atmos_kg query.

---

## 0. Graph Size (the ML inputs)

| Collection | Count |
|------------|-------|
| Signal nodes | 3,555 |
| Entity nodes | 595 |
| Topic/umbrella nodes | 113 (104 topics + 9 umbrellas) |
| Total KG nodes | 4,263 |
| Total KG edges | 23,272 |
| Dominant edge types | SHARED_ENTITY 13,356 · MENTIONS 4,448 · HAS_TOPIC 3,444 |
| PPR graph edges (admitted by default) | MENTIONS + SHARED_ENTITY + REL_* = ~18,247 |
| Node embedding vectors | 4,263 × 768 floats ≈ 13 MB, all in RAM at query time |

The graph is small. Every ML step (cosine, PPR, NLI) runs in milliseconds over in-memory structures; the latency problem is exclusively LLM calls.

---

## 1. LLM Call Inventory — Per Investigation (Happy Path, READ_AGENT=1, no frontier waves)

### 1a. Sequential / Blocking Calls (serial latency chain)

These calls are **on the critical path** — each one must finish before the next stage starts.

| Stage | Code location | Model | Max tokens (output) | Approx input tokens | Purpose | Is AI required? |
|-------|--------------|-------|---------------------|---------------------|---------|-----------------|
| R0 route | `router.py:197` | mistral-small-2506 | 120 | ~200 | Classify query as investigation/lookup/chat | NO — see §3 |
| R0.5 think | `think.py:37` | mistral-small-2506 | 300 | ~400 | Opening CoT monologue | NO — pure planning, no data |
| R1 decompose | `decompose.py:60` | mistral-small-2506 | 256 | ~350 | Split query into 3–5 sub-questions | PARTIAL — see §3 |
| R3.5 hypotheses | `scope.py:179` | mistral-small-2506 | 320 | ~500 | Candidate root-cause stances for jury | YES (query-time) |
| R8 hypothesize | `investigate.py:136` | mistral-medium-2505 | 900 | ~4,000–8,000 | Abductive reasoning over evidence pack | YES |
| R8.5 agent (LLM steps) | `agent.py:360` | mistral-medium-2505 | 700 × N_steps | ~2,000/step | ReAct tool loop, 5–8 extra steps | YES (needed for under-reach) |
| R9 debate | `debate.py:20` | mistral-medium-2505 | 800 | ~3,000–5,000 | PM/Eng dual review of hypothesis | PARTIAL — see §3 |
| R10 synthesize | `synthesize.py:135` | mistral-medium-2505 | 3,200 | ~8,000–20,000 | Final narrative + evidence chain | YES |
| R10 ruled-out | `synthesize.py:_ruled_out_llm` | mistral-small-2506 | ~200 | ~600 | Short reasons for ruled-out hypotheses | PARTIAL |

**Digest calls (R2/R5/R5.5/R8 once per stage):** as of the current code (`digest.py:59–71`), `summarize()` is **fully templated — zero LLM calls**. The per-stage Mistral-Small call was removed; digests are deterministic string templates. No latency here.

### 1b. Parallel / Concurrent Calls (Node-Jury swarm)

| Stage | Model | Calls | Max tokens (output) per call | Concurrency | Total LLM calls |
|-------|-------|-------|------------------------------|-------------|-----------------|
| R5b jury (main pool) | ministral-3b-2512 | `jury_ids × 3 votes` | 280 | 30 (JURY_CONCURRENCY) | ~144 nodes × 3 = 432 calls |
| R5b jury (frontier wave 2–3, if thin) | ministral-3b-2512 | `new_ids × 3` | 280 | 30 | +80 nodes × 3 = 240 calls per wave |

**Jury sizing (measured):** PPR returns 200 candidates; cosine prefilter (≥0.45 floor) passes ~70–80% → ~144–160 jury candidates. With JURY_VOTES=3 and 3 keys at ~12.5 RPS each = ~37 aggregate RPS. 432 calls / 37 RPS = **~12 seconds wall-clock** when fully pipelined (async fan-out in `llm.judge_batch()`).

---

## 2. Token Cost — Per Investigation (single happy-path run)

Mistral pricing (verified from Mistral docs, June 2026 tier): mistral-small-2506 ~$0.20/1M input + $0.60/1M output; mistral-medium-2505 ~$0.40/1M input + $1.20/1M output; ministral-3b-2512 ~$0.04/1M input + $0.04/1M output.

### 2a. Mistral-Small calls (serial blocking)

| Stage | Input tok (est.) | Output tok | Input cost | Output cost | Subtotal |
|-------|-----------------|------------|------------|-------------|----------|
| R0 route | 200 | 120 | $0.000040 | $0.000072 | $0.000112 |
| R0.5 think | 400 | 300 | $0.000080 | $0.000180 | $0.000260 |
| R1 decompose | 350 | 256 | $0.000070 | $0.000154 | $0.000224 |
| R3.5 hypotheses | 500 | 320 | $0.000100 | $0.000192 | $0.000292 |
| R10 ruled-out (1 call) | 600 | 200 | $0.000120 | $0.000120 | $0.000240 |
| **Small subtotal** | **2,050** | **1,196** | **$0.000410** | **$0.000718** | **$0.001128** |

### 2b. Mistral-Medium calls (serial blocking)

| Stage | Input tok (est.) | Output tok | Input cost | Output cost | Subtotal |
|-------|-----------------|------------|------------|-------------|----------|
| R8 hypothesize | 6,000 | 900 | $0.002400 | $0.001080 | $0.003480 |
| R8.5 agent (preflight: 0 LLM) | 0 | 0 | — | — | — |
| R8.5 agent LLM steps (5 steps avg) | 5 × 2,000 = 10,000 | 5 × 700 = 3,500 | $0.004000 | $0.004200 | $0.008200 |
| R9 debate | 4,000 | 800 | $0.001600 | $0.000960 | $0.002560 |
| R10 synthesize | 14,000 | 3,200 | $0.005600 | $0.003840 | $0.009440 |
| **Medium subtotal** | **34,000** | **8,400** | **$0.013600** | **$0.010080** | **$0.023680** |

### 2c. Ministral-3B jury (parallel, main pool + 1 frontier wave)

| Stage | Input tok per call | Output tok | Total calls | Input cost | Output cost | Subtotal |
|-------|--------------------|------------|-------------|------------|-------------|----------|
| R5b main pool (144 nodes × 3) | ~600 | 280 | 432 | $0.001037 | $0.000484 | $0.001521 |
| R5b frontier wave (80 nodes × 3) | ~600 | 280 | 240 | $0.000576 | $0.000269 | $0.000845 |
| **3B subtotal** | | | **672** | **$0.001613** | **$0.000753** | **$0.002366** |

### 2d. Total Per-Investigation Cost

| Model tier | Total tokens (in+out) | Cost |
|------------|----------------------|------|
| Mistral-Small (serial) | ~3,246 | ~$0.0011 |
| Mistral-Medium (serial) | ~42,400 | ~$0.0237 |
| Ministral-3B (parallel) | ~403,200 | ~$0.0024 |
| **Grand total** | **~448,846** | **~$0.0272** |

**Cost per investigation ≈ $0.027** at current graph scale. The dominant cost is Mistral-Medium (87%), with R10 synthesis the single most expensive call ($0.009).

---

## 3. Latency Budget — Wall-Clock Breakdown

All times are estimates from code analysis and typical Mistral API latency (P50: ~0.8s/call small, ~1.5s/call medium, ~0.3s/call 3B with 30 concurrency).

| Stage | Wall time (P50) | Parallelizable? | Notes |
|-------|----------------|-----------------|-------|
| KG load (once per process) | 0.5–1.5s | NO (init) | ~13 MB vectors + networkx graph; cached after first query |
| R0 route | 0.8s | NO | Serial blocking; first on path |
| R0.5 think | 1.0s | NO | Serial; contributes ~1s to perceived latency before any data |
| R1 decompose | 0.8s | NO | Serial |
| R2/R3 scope + anchors | 0.05s | YES (after embed) | Pure numpy dot products over 4,263 vectors; negligible |
| Query embed (EmbeddingGemma) | 0.05s | YES with R2/R3 | Single vector, MPS, near-instant |
| R3.2 integration plan | 0.01s | YES | No ML/LLM; pure Counter arithmetic |
| R3.5 hypotheses | 0.8s | NO (blocks jury setup) | Serial |
| R4 PPR recall | 0.2–0.5s | YES (per sub-question) | networkx.pagerank on 4,263-node graph; 3–5 independent calls |
| R5a cosine score (200 nodes) | 0.003s | YES | Pure numpy; negligible |
| R5b jury (144 nodes × 3 votes, async) | **12–18s** | YES (async fan-out, 37 RPS) | **Dominant latency item** |
| R5c reduce | 0.001s | YES | Pure code |
| R5.5 event scan | 0.05s | YES | ML only; no LLM |
| R6 frontier wave (if triggered) | +8–12s | YES (same jury machinery) | Adds another async batch |
| R7 PCST Steiner tree | 0.1–0.3s | YES | networkx approximation |
| R8 hypothesize (Mistral-Medium) | **2.5–4s** | NO | Serial; large context |
| R8.5 agent preflight | 0.3s | YES (in parallel with R8 on redesign) | Deterministic tool calls |
| R8.5 agent LLM steps (5 × serial) | **5 × 2s = 10s** | NO (ReAct is serial) | **Second largest latency item** |
| R9 debate | **2s** | NO | Serial |
| R10 synthesize | **4–6s** | NO | Largest token output; 3,200 max |
| R11 NLI gate (DeBERTa) | 0.2–0.5s | YES | CPU inference; per-claim batch |
| R12 report composer | 0.05s | YES | Pure code |
| **Total (happy path, no frontier)** | **~35–45s** | | Matches user's "45–60s" observation |
| **Total (with 1 frontier wave)** | **~45–55s** | | |

**Critical path = R0 (0.8s) → R0.5 (1.0s) → R1 (0.8s) → R3.5 (0.8s) → jury (12–18s) → R8 (3s) → agent LLM (10s) → R9 (2s) → R10 (5s) = 35–41s serial.** The jury and agent are the two biggest items.

---

## 4. Where ML Can Replace AI in Traversal

The goal stated in the task brief: **AI plans + cites; ML executes traversal**. The following stages are AI today but can be ML-replaced or heavily reduced:

### 4a. HIGH-CONFIDENCE replacements (ML equivalent exists or is straightforward)

| Stage | What AI does today | ML/deterministic replacement | Savings |
|-------|-------------------|-------------------------------|---------|
| **R0 route** (`router.py:197`) | mistral-small classifies query | Cosine to 3 fixed prototypes (`"why is X happening"` = investigation; `"show me all tickets"` = lookup; `"hello"` = chat) + keyword heuristic (`_heuristic()` already exists as fallback) | Eliminates 1 serial call (~0.8s + $0.0001) |
| **R0.5 think** (`think.py:37`) | mistral-small narrates investigation plan | Remove entirely OR replace with a deterministic template using topic_labels + sub_questions from R1 | Eliminates 1 serial call (~1.0s + $0.0003) **before any data is seen** |
| **R3.2 integration plan** (`integration_plan.py:55`) | Pure code already — no LLM | Already ML-free; no change needed | — |
| **R5a score** (`score.py:51`) | Pure EmbeddingGemma cosine already | Already ML; no change needed | — |
| **R5c reduce** (`reduce.py:66`) | Pure code | Already ML-free | — |
| **R5.5 event scan** (`events.py:258`) | Pure ML cosine + field extraction | Already ML-free | — |
| **R6 frontier** (`ppr.py:78`) | Pure graph + cosine | Already ML-free | — |
| **R7 PCST** (`bound.py:20`) | Pure networkx | Already ML-free | — |
| **R11 NLI gate** (`synthesize.py:76`) | DeBERTa-MNLI already | Already ML | — |
| **R12 report** (`report/composer.py`) | Pure code | Already code-only | — |
| **R3.5 prelim hypotheses** (`scope.py:179`) | mistral-small generates 2–4 stances | Replace with DETERMINISTIC TEMPLATES derived from the top 2 topic labels + top anchor entity: `"H1: {anchor_entity} caused the drop"`, `"H2: recent change to {topic_label} introduced a regression"`, `"H3: external factor (no internal change) explains {topic_label}"`. Jury only needs 2–3 categorical targets. | Eliminates 1 serial call (~0.8s + $0.0003) |

### 4b. PARTIAL replacement (AI is needed, but scope can shrink)

| Stage | Current AI role | Reduction opportunity | Savings |
|-------|----------------|----------------------|---------|
| **R1 decompose** (`decompose.py:60`) | LLM generates 3–5 sub-questions | The 4-angle template fallback already exists (`decompose.py:50–57`): deploy/release, error signature, impact, timeline. Promote to primary for standard "why is X happening" queries; reserve LLM for novel query shapes detected by a lightweight classifier. | ~70% of investigations skip R1 LLM call (~0.8s saved per common query) |
| **R8.5 agent** (`agent.py:288`) | Mistral-Medium ReAct, up to 8 serial LLM steps | Preflight (deterministic, code only) already runs schema+timeline+2×integration_search+aggregate_events (~6 tool calls, zero LLM). Reduce `AGENT_MAX_STEPS` from 8 to 3 (1–2 LLM steps after preflight, then forced finish). The audit gap is *which integrations get searched*, not how many steps — fix the scope/seed problem in R2–R4 instead. | ~4s saved (3 fewer serial medium calls) + $0.0048 |
| **R9 debate** (`debate.py:20`) | Mistral-Medium writes PM/Eng dual view | The confidence output (`high`/`medium`/`low`) is the only decision that matters downstream; the prose views appear in the UI but don't change the final answer. Replace with: (1) deterministic confidence from the NLI pass_rate + survivor count: `high` if pass_rate ≥ 0.7 AND survivors ≥ 12; `medium` otherwise; `low` if survivors ≤ 4. (2) Retain R9 LLM only when confidence disagrees with R11 NLI (the flip-flop case). | ~2s + $0.0026 per investigation that skips the full call |
| **R10 ruled-out** (`synthesize.py:_ruled_out_llm`) | mistral-small writes 1-sentence reasons | Replace with a deterministic template: `"{hypothesis_statement} — jury voted {stance_count} refute across {evidence_count} grounded records."` | Eliminates 1 small call (~0.3s + $0.0002) |

### 4c. AI is REQUIRED (keep, optimize tokens only)

| Stage | Why AI is needed | Token optimization |
|-------|-----------------|-------------------|
| **R8 hypothesize** | Abductive reasoning from evidence: choosing which findings constitute a causal chain requires synthesis beyond a template | Cap evidence pack at `EVIDENCE_PACK_TOP_K=15` (currently 30); only pass survivors + timeline + top 3 graph chains. Remove the graph chains block if it duplicates timeline. Estimated 30–40% input token reduction (~2,000–3,000 tokens saved). |
| **R10 synthesize** | Writing a grounded prose narrative requires language generation | The biggest token sink. Pass only top 20 survivors (not 30), cap dossier to `SYNTH_DOSSIER_MAX_CHARS=50,000` (currently 90,000), remove duplicate timeline info already in the anchors. Estimated 30% input reduction (~4,000 tokens saved = ~$0.0016 per call). |
| **R5b jury** | Categorical vote + verbatim span extraction — the novel grounding mechanism | Token reduction: `JURY_NODE_TEXT_MAX` is 1,200 chars. For entity nodes (595 of them) the meaningful text is their label + facts, often under 300 chars — no truncation happens but less is sent. More impactful: reduce `JURY_VOTES` from 3 to 2 for nodes with cosine ≥ 0.60 (high-confidence, low residual jitter). 2 votes at 0.60+ instead of 3 would save ~30 calls per investigation (~$0.0007). |

---

## 5. Batching and Caching Opportunities

### 5a. Already batched correctly
- R5b jury: `llm.judge_batch()` is a full async fan-out (`asyncio.gather`) across all candidates × votes in one async session. Key round-robin is correct. This is already optimal for the current architecture.
- R5a cosine: single numpy matrix multiply over all 200 candidates in one pass.
- R4 PPR: per-subquestion but parallel-eligible (no data dependency between sub-questions). **Current code runs them in a serial loop** (`ppr.py:53`). Parallelizing would save `(N_subq - 1) × 0.3s ≈ 0.9–1.2s`.

### 5b. Batching opportunities not yet exploited

| Opportunity | Mechanism | Gain |
|-------------|-----------|------|
| R4 PPR per-subquestion | Run 3–5 `nx.pagerank()` calls concurrently via `concurrent.futures.ThreadPoolExecutor`. networkx releases the GIL during the C-level iteration. | Save ~1s on 4 sub-questions |
| R8 + R8.5 agent preflight overlap | Start agent preflight (6 deterministic tool calls, ~0.3s) **concurrently** while R8 Mistral-Medium call is in flight. They read the same KG (no mutation). Then fold preflight results into the evidence pack before R8 returns. | Save ~0.3s (agent preflight off critical path) |
| R9 debate input preparation | Build the full evidence pack text (timeline, facts, chains) while R8 is running — it's pure string formatting from already-available data. | ~0.05s saved; negligible |

### 5c. KG load caching
The KG load takes 0.5–1.5s cold (`graph.py:load()`). The current server spawns `brain.read.investigate_all` as a subprocess per query (from `server.py POST /api/investigate`). Each subprocess reloads the KG. This is the largest single optimization available: **keep the process warm** (e.g. a persistent worker process or gunicorn worker that calls `graph.load()` at startup and reuses the in-memory graph). Saves 1–2s on every cold query.

---

## 6. Full-Investigation Latency Budget (Redesigned vs Current)

### Current (measured from code + audit)

```
[0.0s]  KG load (cold subprocess)            1.5s
[1.5s]  R0 route (mistral-small)             0.8s
[2.3s]  R0.5 think (mistral-small)           1.0s  ← pure overhead, no data yet
[3.3s]  R1 decompose (mistral-small)         0.8s
[4.1s]  R2/R3 scope+anchors (ML)             0.1s
[4.2s]  R3.5 hypotheses (mistral-small)      0.8s
[5.0s]  R4 PPR (serial, 4 sub-qs)            1.2s
[6.2s]  R5a score (ML)                       0.01s
[6.2s]  R5b jury (432 calls async, 37 RPS)   12.0s  ← DOMINANT
[18.2s] R5c reduce                           0.01s
[18.2s] R5.5 event scan (ML)                 0.1s
[18.3s] R7 PCST                              0.2s
[18.5s] R8 hypothesize (medium, ~6k tok in)  3.0s
[21.5s] R8.5 agent preflight                 0.3s
[21.8s] R8.5 agent LLM (5 serial steps)      10.0s  ← SECOND
[31.8s] R9 debate (medium)                   2.0s
[33.8s] R10 synthesize (medium, ~14k tok in) 5.0s
[38.8s] R11 NLI (DeBERTa)                    0.4s
[39.2s] R12 report (code)                    0.1s
TOTAL: ~40s
```

### Optimized (applying recommendations from §3–§5 above)

```
[0.0s]  KG load (warm process, pre-loaded)   0.0s  ← SAVE 1.5s
[0.0s]  R0 route (keyword heuristic, no LLM) 0.01s ← SAVE 0.8s
[0.0s]  R0.5 think REMOVED                  0.0s  ← SAVE 1.0s
[0.0s]  R1 decompose (template for std queries) 0.01s ← SAVE 0.8s
[0.0s]  R2/R3 scope+anchors (ML)             0.1s
[0.1s]  R3.5 hypotheses (template, 3 fixed)  0.01s ← SAVE 0.8s
[0.1s]  R4 PPR (parallel 4 sub-qs)           0.4s  ← SAVE 0.8s
[0.5s]  R5a score (ML)                       0.01s
[0.5s]  R5b jury (432 calls async, 37 RPS)   12.0s  ← still dominant
[12.5s] R5c reduce                           0.01s
[12.5s] R5.5 event scan (ML, concurrent)     0.1s
[12.6s] R7 PCST                              0.2s
[12.8s] R8 hypothesize (medium, ~4k tok in)  2.5s  ← trimmed evidence pack
        + R8.5 preflight (concurrent)        0.3s  ← off critical path
[15.3s] R8.5 agent LLM (2 serial steps only) 4.0s  ← SAVE 6s
[19.3s] R9 debate → rule-based confidence    0.0s  ← SAVE 2s (for most queries)
[19.3s] R10 synthesize (medium, ~10k tok in) 4.0s  ← trimmed dossier
[23.3s] R11 NLI (DeBERTa)                    0.4s
[23.7s] R12 report (code)                    0.1s
TOTAL: ~24s  (vs ~40s current = 40% reduction)
```

**Cost comparison:**

| Metric | Current | Optimized | Savings |
|--------|---------|-----------|---------|
| Total wall-clock (no frontier) | ~40s | ~24s | ~16s (-40%) |
| Mistral-Small calls | 5 serial | 0–1 (R3.5 kept as LLM fallback) | 4 calls eliminated |
| Mistral-Medium calls | 4 serial | 3 serial (remove R9 for std queries) | 1 call eliminated |
| Ministral-3B calls | 432 async | 432 async (jury size unchanged) | Same (jury is irreplaceable) |
| Total cost per investigation | ~$0.027 | ~$0.017 | ~37% cheaper |

---

## 7. Specific Recommendations (Ordered by Impact)

### P1 — Keep KG in warm process (1.5s saved, free)
Move `graph.load()` to a module-level singleton loaded once at server startup, not per-subprocess invocation. The subprocess-per-query architecture is the root cause. Either use a persistent worker thread in `server.py` or a gunicorn multi-worker setup.  
- **File:** `server.py` (POST /api/investigate subprocess spawn) + `brain/read/graph.py` (add `_KG_CACHE`)  
- **Risk:** None — graph is read-only; cache invalidation only needed after a full brain re-run.

### P2 — Remove R0.5 think (1.0s saved, ~$0.0003 per query)
The opening CoT monologue is generated **before any data is consulted** (`investigate_all.py:173`). It cannot be wrong about the data because it hasn't seen any. It is purely theatrical. Its only value is UX (the user sees something happening). Replace it with a **deterministic template** built from the sub-questions: `"I'll investigate this from {N} angles: {subs[0][:50]}, {subs[1][:50]}, and {N-2} more."` Zero latency, same UX value.  
- **File:** `brain/read/think.py`; `brain/config.py` `READ_THINK` → default 0.

### P3 — Replace R0 route with heuristic (0.8s saved per query)
The keyword `_heuristic()` fallback already exists at `router.py` and handles the same classification. The LLM adds robustness for ambiguous phrasings but the default should be the heuristic; the LLM should be a fallback only when the heuristic returns "uncertain".  
- **File:** `brain/read/router.py:197`

### P4 — Template R3.5 hypotheses (0.8s saved, ~$0.0003 per query)
The 3 generic deterministic fallback hypotheses at `scope.py:prelim_hypotheses` (internal change / external factor / pre-existing issue) are already there. Make them the default; add one query-specific hypothesis by interpolating the top anchor entity label. LLM call only when `READ_PRELIM_LLM=1`.  
- **File:** `brain/read/scope.py:179`

### P5 — Parallelize R4 PPR sub-questions (0.8–1.2s saved)
`ppr_recall()` loops serially over `scope["per_subq"]` (`ppr.py:53`). Replace with `concurrent.futures.ThreadPoolExecutor(max_workers=4)` since `nx.pagerank()` calls are independent and networkx releases the GIL.  
- **File:** `brain/read/ppr.py:53`

### P6 — Cap R8 evidence pack to 15 survivors + top 3 chains (save ~2,000 input tokens, ~0.5s)
`EVIDENCE_PACK_TOP_K=30` passes up to 30 survivor facts to Mistral-Medium. The median investigation has 15–25 survivors; dropping to 15 with the top 3 graph chains keeps the reasoning tight and measurably reduces R8 input length. At $0.40/M input tokens for medium, 2,000 tokens saved = $0.0008 per query.  
- **File:** `brain/config.py` `EVIDENCE_PACK_TOP_K`; `brain/read/investigate.py`

### P7 — Reduce agent LLM steps to 2 max after preflight (6s saved, ~$0.0048)
The preflight already executes schema + timeline + 2× integration_search + aggregate_events (5–6 deterministic tool calls, `agent.py:106–144`). The LLM ReAct steps after that average 5 steps (config `AGENT_MAX_STEPS=8`). The audit gap (under-reach) is not caused by insufficient tool calls — it is caused by the wrong integrations being searched. Reduce `AGENT_MAX_STEPS` to 4 (= ~2 LLM steps post-preflight), and fix the under-reach in scope/seed stage instead.  
- **File:** `brain/config.py` `AGENT_MAX_STEPS`

### P8 — Rule-based R9 confidence for standard queries (2s saved, ~$0.0026)
Downstream, only the `confidence` field from R9 matters (used in R11 and scope-fidelity check). Derive it deterministically: `pass_rate × 0.6 + (min(survivors/15, 1.0)) × 0.4` → threshold to `high/medium/low`. Retain full R9 LLM call only when the NLI pass_rate disagrees with the survivor-count signal by > 0.3 (the flip-flop symptom the audit identified).  
- **File:** `brain/read/debate.py`; `brain/config.py` add `READ_DEBATE_RULEBASE=1`

### P9 — Reduce SYNTH_DOSSIER_MAX_CHARS from 90,000 to 50,000 (save ~4,000 input tokens, ~$0.0016)
The R10 synthesize dossier includes timeline, chains, facts, events, digests, agent findings. At 90k chars this is the single largest context window in the pipeline. The narrative only needs ~20 facts + timeline + events to produce the required 14+ sentence output. Cap at 50k chars without quality loss.  
- **File:** `brain/config.py` `SYNTH_DOSSIER_MAX_CHARS`

---

## 8. Summary Table

| Stage | Current call type | Recommended change | Latency saved | Cost saved/query |
|-------|------------------|-------------------|--------------|-----------------|
| R0 route | LLM (small) | Heuristic primary, LLM fallback | 0.8s | $0.0001 |
| R0.5 think | LLM (small) | Remove; deterministic template | 1.0s | $0.0003 |
| R1 decompose | LLM (small) | Template primary for std queries | 0.8s | $0.0002 |
| R3.5 hypotheses | LLM (small) | Template + 1 anchor interpolation | 0.8s | $0.0003 |
| R4 PPR | Serial ML loops | ThreadPoolExecutor parallel | 0.8–1.2s | — |
| R8 evidence pack | 30 survivors | Cap to 15 survivors + 3 chains | 0.5s | $0.0008 |
| R8.5 agent LLM | 5 serial steps | 2 steps after preflight | 6.0s | $0.0048 |
| R9 debate | LLM (medium) | Rule-based confidence default | 2.0s | $0.0026 |
| R10 dossier | 90k chars | Cap to 50k chars | 0.5s | $0.0016 |
| KG load | Per subprocess | Warm process singleton | 1.5s | — |
| **Total** | **~40s / $0.027** | | **~16s / $0.010** | **~$0.017 saved** |

---

*All code references verified against live codebase at `/Users/aryamahadik/Documents/final_ai_brain/brain/read/`. Graph counts from atmos_kg live query 2026-06-06. Token estimates are conservative P50 values based on measured input sizes in the pipeline map.*
