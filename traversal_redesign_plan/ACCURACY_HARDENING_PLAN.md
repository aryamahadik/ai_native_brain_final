# ACCURACY HARDENING PLAN — Read-Path Reasoning (post Phase 1–6)

**Status:** proposal for review. No code yet.
**Goal:** every answer is *calibrated, grounded, internally consistent, and honest* across all 18
integrations — zero **confident-wrong** answers, full coverage, graceful on every edge case.

---

## 0. Verdict (your diagnosis, confirmed in the code)

| Layer | Grade | Why |
|---|---|---|
| **Question** | ✅ right | Parsed + understood. No issue. |
| **Reasoning spine** | ✅ right | Topic scoping, version-split telemetry, deploy→error→complaint ordering are sound. |
| **Causal-chain step** | ❌ **broken inside the reasoning** | The 0.90-vs-0.70 inversion is produced by **deterministic edge-scoring**, before any writer. |
| **Output** | ⚠️ correct *conclusion*, wrong *framing* | Overstated confidence vs 0/10 grounding · bad edges rendered as a clean cause→effect chain · contradictory timestamps/source-counts. The writer is **faithfully rendering upstream mistakes.** |

**The trap you flagged is real:** if we log this as "reasoning right / output wrong" and go fix the
writer, the causal-edge bug **survives** — it lives upstream in the scoring. So the fixes below are in
the **scoring, gating, and consistency layers**, not the prose layer.

**Is it the AI phase or the ML part?** Both, in this split:
- The **causal misranking is ML/deterministic** (a flat constant table), *not* the LLM.
- The **confidence overstatement is AI + a too-weak deterministic gate**.
- The **contradictory numbers are plumbing** (two independent counts).
- A bigger/better model **will not fix any of these** — it would still reason over misranked edges,
  still be allowed to overstate confidence, still see two different counts. The wins are architectural.

---

## 1. Root-cause map (exact locations)

| # | Symptom | Root cause | Location | Layer |
|---|---|---|---|---|
| **D1** | hoodie/sizing edge 0.90 > relevant promo edge 0.70 | causal-link confidence = **flat `EDGE_TRUST[type]`** (SHARED_ENTITY 0.9 > MENTIONS 0.7) with **no query-relevance and no hub-penalty** | `ccb.py` (`_collect_links`, `confidence`, `_kind`), `detective._pick_path_pairs` + `tools.find_path`, `graph.edge_trust` | ML / deterministic |
| **D2** | high confidence while grounding = 0/10 | confidence is **LLM-decided** (`debate.py`) then only **one** downgrade if pass_rate<0.5 (`synthesize.py`); grounding is checked against a **single** cited premise so aggregate/paraphrased claims score 0 | `debate.py`, `synthesize.py` (`_nli_gate_chain`, `_downgrade`), `_premise_for` | AI + weak gate |
| **D3** | bad causal edges rendered as a clean chain | `ccb` emits **every** graph-chain hop as a step; `_pick_path_pairs` **manufactures** pairs by integration lane (deploy→fail), not by evidence; no per-link verification | `ccb.build`, `detective.build_graph_chains` | ML select + AI render |
| **D4** | contradictory timestamps / source counts | the **agent re-runs `events.scan` independently** → a 2nd telemetry count; each section computes counts/timestamps from its **own** node set | `agent.py` (re-scan), `events.py`, `detective.py`, `kpis.py`, `investigate_all.py` | plumbing |

PPR (`ppr.py`) already does the **right** thing — `rel × edge_trust` **plus a hub-penalty**. The causal
layer simply never inherited that pattern. **D1's fix = give the causal layer the scoring PPR already uses.**

---

## 2. The fix — six workstreams

### WS1 — Relevance-aware causal edge scoring  *(kills D1; deterministic, no model)*
Replace flat `edge_trust` in the causal/path layer with a composite **causal edge score**:

```
edge_score = type_trust(edge)                      # structural prior (keep EDGE_TRUST)
           × endpoint_relevance(query, from, to)   # mean cosine of endpoints to the query/hypothesis
           × specificity(shared_entity)            # HUB PENALTY: 1/log(1+degree) — a sizing-chart
                                                    #   shared by 100 signals is weak glue; promo-code
                                                    #   on v2.2.1 (rare) is strong glue
           × temporal_consistency(from_t, to_t)    # cause-before-effect bonus, else neutral
```
- Apply in `ccb.py` (per-link confidence + hard/correlational split keyed on **score**, not raw type),
  `detective.find_path`/`build_graph_chains` (rank chains by score), `tools.find_path`.
- **Effect:** the promo edge (specific entity, on-query, time-ordered) outranks the hoodie/sizing edge
  (hub entity, off-query) — the inversion is gone *at its source*. This is the CatRAG/HippoRAG-2
  edge-reweight we deferred in Phase-1b.
- **Edge cases:** entity with no embedding → fall back to type_trust only (never crash); degree=0 →
  specificity=1; missing timestamps → temporal factor neutral (1.0), never penalize unknowns.

### WS2 — Calibrated, grounding-gated confidence  *(kills D2; deterministic ceiling + better grounding)*
1. **Deterministic confidence CEILING** computed in code; final confidence = `min(LLM_confidence, ceiling)`
   so the model can **never exceed what evidence supports**:
   - grounding pass_rate `0` → ceiling **low**; `<0.34` → low; `<0.67` → **medium**.
   - grounded-survivor count ≤ `LOW_EVIDENCE_SURVIVORS` → ceiling medium.
   - causal claim with **no AI-verified hard link** (WS3) → ceiling medium (already partly in `ccb`).
   - named-integration drift (already detected) → one step down.
   - **Hard rule: confidence "high" requires pass_rate ≥ 0.67 AND ≥ N grounded survivors AND a verified
     causal/lookup chain.** This makes "high + 0/10" structurally impossible.
2. **Multi-premise grounding** (raise the real pass_rate, not fake it): check each claim against its cited
   premise **and** the top-k most-similar grounded premises (union), so a faithfully-aggregated claim
   ("17 charges across 164 users") can be entailed by the **computed metric line** (extend the existing
   `event_premise` pattern to $ and counts) instead of scoring 0 against one row.
3. **Aggregate/number claims** are grounded against the canonical **facts ledger** (WS4), not a single
   signal — a single event node can't entail an aggregate, by definition.
- **Net:** confidence becomes a *function of evidence*, reported pass_rate reflects real grounding, and
  the two can never contradict.

### WS3 — Causal inference as ML-propose → AI-verify → code-gate  *(kills D3; the anti-hallucination core)*
- **Remove** the heuristic `_pick_path_pairs` (deploy-lane→fail-lane pairing manufactures causality by
  tool category). **Replace** with evidence-driven candidates: rank all grounded edges between scoped
  nodes by the WS1 score → top-K candidate links.
- **AI-verify each candidate link adversarially** (Mistral, temp 0): *"Given these two records + their
  evidence spans, is the relationship CAUSAL, merely CORRELATIONAL (shared entity / same time), or
  COINCIDENTAL? Quote the span that supports it."* Code keeps `causal`/`correlational` (grounded),
  **drops `coincidental`** (the hoodie/sizing link dies here), and **never upgrades correlational→causal
  unless the text literally asserts it** (REFERENCES edge / explicit "caused by").
- The rendered chain = only verified links, each labeled by **evidence**, not edge-type; per-link
  confidence = WS1 score × verify confidence, capped by WS2.
- **Determinism:** temp 0 + fixed seed (matches the rest of the read path); the verify verdict is cached
  per (edge, query) so a re-run is byte-stable.
- **Edge cases:** 0 candidate links → no causal section (honest), not a fabricated one; LLM unavailable →
  fall back to WS1 score only + label everything "correlational" (never assert causality without verify).

### WS4 — Single source of truth + consistency reconciler  *(kills D4)*
- Build one **facts ledger** early: every derived quantity computed **once** — telemetry counts, $ totals,
  version splits, distinct actors, per-integration source counts, the canonical timeline. Stored on the
  result; **every** section (KPI, events, $-impact, timeline, causal, narrative, agent, digest) **reads
  from it** and is forbidden to recompute.
- The **agent stops re-counting telemetry** — it reads the ledger (or, if it genuinely discovers new
  records, it *updates* the ledger and everything re-derives from the single number).
- **Final consistency pass** before emit: assert every number/timestamp surfaced in prose + blocks
  matches the ledger; on mismatch, use the ledger value and log the drift (never ship two numbers).
- **TEST_MODE invariant:** "every surfaced figure traces to a ledger key" (extends the Phase-0 invariants).

### WS5 — Coverage + robustness for all 18 integrations  *(the "million-dollar, no errors, dynamic" ask)*
- **Per-integration field registry:** one declarative map of each integration·stream's money/version/
  actor/error/status/timestamp field names (today this knowledge is scattered + partly hard-coded). Every
  extractor reads the registry → new field shapes are config, not code; coverage is auditable per tool.
- **Query-strategy selection (dynamic/adaptive):** classify intent (incident · impact · change · lookup ·
  comparison) and tune which lenses, edge types, verifiers, and sections run — so the architecture
  *adapts* per question instead of one fixed pipeline.
- **Graceful-degradation contract:** every stage wrapped; any failure → honest partial answer + logged,
  **never a crash and never a fabricated fill**. Catalogue the edge cases as first-class:
  empty KG · 0 survivors · no telemetry · off-domain/nonsense · single-integration · named-integration ·
  multi-entity · ambiguous ER · contradictory evidence · missing timestamps · ultra-short/long text ·
  duplicate signals · non-USD currency · non-English.

### WS6 — Adversarial test + eval harness  *(prove it, keep it fixed)*
- **Golden set** per route × per integration × per edge case, asserting **invariants** (not exact prose):
  confidence ≤ ceiling · numbers consistent with ledger · no coincidental causal link survives · coverage
  ≥ required · honest "insufficient evidence" when thin.
- **Defect-replay tests:** one query per defect (hub-entity trap, aggregate claim, off-domain, contradictory
  evidence) → assert the fix holds and can't regress.
- **Fuzz/exception tests:** malformed/empty fields across all 18 integrations → no crash, graceful output.
- Wire as a **CI gate** (extends the existing `eval_harness` + `baseline`).

---

## 3. Your specific questions, answered

- **"Change the causal inference where the AI gets the data and reasons?"** — Yes, but the change is *what
  data it gets* (relevance-ranked, hub-penalized edges — WS1) and *adding a per-link verify gate* (WS3),
  not rewriting the reasoning prompt. The AI was reasoning correctly over **bad inputs**.
- **"Is it the model causing it?"** — No. None of D1–D4 is a model-quality problem; a stronger model
  reasons over the same misranked edges and the same uncapped confidence. Model upgrade is optional (a
  stronger *verifier* in WS3), not the lever.
- **"Use ML + AI for the reasoning so it doesn't hallucinate?"** — Exactly the WS3 design:
  **ML proposes** (scored candidate links) → **AI verifies** (adversarial, per link, quoted span) →
  **code gates** (only supported links, confidence capped). Neither alone is enough; together they're the
  anti-hallucination spine, consistent with the rest of the pipeline.
- **"Add or remove from the architecture?"**
  - **ADD:** relevance/specificity edge scoring · per-link AI-verify · multi-premise grounding ·
    deterministic confidence calibrator · facts-ledger + consistency reconciler · per-integration field
    registry · query-strategy selector · adversarial test harness.
  - **REMOVE / RETIRE:** heuristic deploy→fail pairing · flat-trust causal confidence · LLM-unbounded
    confidence · independent agent telemetry re-count.

---

## 4. On "10000% accurate every time" — the honest target

No system (including the million-dollar ones) is correct on *every* possible question — that's not the
achievable goal. What they **do** ship, and what this plan delivers, is the property that actually matters:

> **Zero confident-wrong answers.** Calibrated (confidence never exceeds evidence), grounded (every claim
> traces to a source or a computed-and-shown number), consistent (one number everywhere), and honest
> (says "insufficient evidence for this angle" instead of fabricating).

"High confidence + 0/10 grounding" and "an irrelevant edge sold as a cause" are exactly the *confident-wrong*
failures — and WS1–WS4 make them structurally impossible, not just less likely. The system will sometimes
say "I can't ground this" — that is the correct behavior, and it's what makes the confident answers
trustworthy.

---

## 5. Phasing, flag-gating, verification

| Phase | Workstreams | Why first | Flag |
|---|---|---|---|
| **7a** (highest ROI, no model change) | WS1 + WS2 + WS4 | kills all 3 *visible* defects deterministically | `READ_CAUSAL_RELEVANCE`, `READ_CONF_CEILING`, `READ_FACTS_LEDGER` |
| **7b** | WS3 | causal *correctness* (per-link verify) | `READ_CAUSAL_VERIFY` |
| **7c** | WS5 + WS6 | coverage, robustness, regression lock | `READ_FIELD_REGISTRY`, test harness |

- Every change **flag-gated**; `TRAVERSAL_V2=0` (and each sub-flag off) → **byte-identical** to today.
- **KG stays frozen** — all changes are read-path scoring/gating/consistency only.
- Each phase ships with: a deterministic proof (like `_phaseN_proof.py`), a flag-off identity check, and
  defect-replay tests.
- **Determinism preserved:** temp 0 + fixed seed everywhere; the new verify verdicts cached per (edge, query).

---

## 6. What you'll see after 7a–7b on the failing example

- The promo edge outranks the hoodie/sizing edge (WS1) → the causal chain leads with the real link.
- The hoodie/sizing link is verified **coincidental** and **dropped** (WS3).
- Grounding reports the *real* pass_rate; confidence is **capped to match it** — no "high + 0/10" (WS2).
- One telemetry count, one timeline, one source-count everywhere (WS4).
- The conclusion (already correct) is now framed honestly, with calibrated confidence and a clean,
  evidence-true causal chain.
