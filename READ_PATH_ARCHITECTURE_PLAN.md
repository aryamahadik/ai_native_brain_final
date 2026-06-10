# READ-PATH ARCHITECTURE PLAN — "One Brain"
**Date:** 2026-06-09 · **Inputs:** 39-agent audit (13 stage audits · 12 research sweeps · 14/14 critical findings verified against code) · **Full audit JSON:** `/private/tmp/claude-501/-Users-aryamahadik-Documents-final-ai-brain/a73f76ff-f170-4083-a4f9-8a648983105b/tasks/w0ctzsijo.output` · **Digest:** `/tmp/audit_digest.md`
**Scope:** plan only — no code changed. The causal doctrine prompt (`brain/read/reasoner_prompt.py`) is untouched and stays untouched.

---

## 0. The diagnosis in one paragraph

The reasoning layer is healthy; the architecture around it has **three brains**. Brain 1 (R10 kimi narrative, doctrine-governed) decides what is true. Brain 2 (widget/data code: `pack['timeline']`, `viz.py`, `report/*`, frontend bindings) independently re-decides what is SHOWN — by retrieval order, oldest-first slicing, and pre-debate snapshots. Brain 3 (`_ruled_out_llm`, an evidence-free second LLM call) re-decides what was RULED OUT — and fabricates verification claims. Every user-visible contradiction traces to a consumer that ignores or pre-dates the reasoner's output. The fix is one architectural rule applied everywhere: **after R10, build ONE typed Case-File Contract from the narrative + ledgers, and let every surface (widgets, persistence, memory, charts, citations) render only from it.** Around that core: fuse the structure+meaning scores that retrieval currently throws away, rebuild the jury as a banded cascade with a token-bucket scheduler (≤36 RPS, zero 429s, ~6-10× cheaper), and kill the per-query O(corpus) work (KG rebuild, full scans, repeated PPR) so the system scales to large data without paying accuracy.

---

## 1. VERIFIED ROOT CAUSES of the four reported symptoms

### FIX 1 — Timeline shows background records, hides falsifier records ✅ root cause confirmed
- `detective.py:84-96` builds `pack['timeline']` from **bound-node membership, oldest-first, capped at 40**; `viz.py:16-31` takes the first 24; `TimelineDiagram.js:8,18` shows the first 8. The prose's causal/background classification **never touches this path**.
- Worse: records found by the R8.5 agent and records the falsifiers cite **can never appear** — the timeline set is frozen before the agent merge and never re-bounded (`detective.py:82-99`, `investigate_all.py:443,456`).
- The admission path for months-old background: `recall_universe.py:82-103` time-lens window = min/max of time-blind cosine anchors ±72h (one stale anchor stretches it by months), then caps truncate **in signal_id order**, not relevance.

### FIX 2 — Chart skeletons / empty axes ✅ confirmed
- `viz.py:377-392` (chart_menu gates) ≠ `viz.py:340-350` (_build_panel gates): the LLM is offered `[[CHART:graph]]` that the builder then refuses → marker silently renders nothing (`Message.js:294-296`).
- `ImpactCharts.js:35-46,81`: no empty-data guards — all-zero bars render as a skeleton; null data crashes.
- `report/territories/observability.py:85-147`: "failure volume over time" chart is built from a **hard-capped 8-row sample** while the prose cites ~196 failures.

### FIX 3 — Verdict truncation + premise contradiction ✅ confirmed (two sources)
- `synthesize.py:116`: `result.root_cause` = **R8's pre-debate hypothesis statement** — frozen BEFORE the doctrine-governed narrative; `viz.py:11-13,156,162` truncates it at 160 chars for widgets (`HypothesisBoard.js:27-38`, `report/blocks/verdict.py:216-233`). Proven in a real run: the result object ships a root_cause the prose explicitly refuses — and `server.py:218-219` feeds that refused premise into **follow-up-turn memory**.
- `synthesize.py:84-100,122`: `_ruled_out_llm` is a **third brain** — a separate evidence-free LLM call that fabricates verification claims ("Investigation confirmed the flag is correctly set") with no NLI gate, overriding R8's grounded per-hypothesis ledger (`evidence_for/evidence_against` — which is consumed by NOTHING downstream).

### FIX 4 — Markdown artifacts ✅ confirmed
- `report/contract.py:22,42-48` strips only `**`; backticks, single emphasis, links, headers leak into widgets.

### Bonus criticals the audit surfaced (same family)
- **Wrong arithmetic shipped:** `events.py:384-391` packs five numbers into one E-line; the synth recombined them into "196 of 203 = 92.9%" (actually 96.6%) — and the NLI premise is the same packed line, so the gate can't catch arithmetic (`investigate.py:81-93`, `synthesize.py:51-69`).
- **Citation chips dead** on investigations: renderer matches `[e12]`, prose emits `(F14)/(E5)` (`Message.js:22-28,331,355-358`).
- **NLI badge near-circular:** the "X% grounded" gate runs on the deterministic chain, not the narrative users read (`synthesize.py:51-69,117-121,193-199`).
- **R8.5 agent structurally dead**: preflight needs 5 steps > `AGENT_MAX_STEPS=4` (`agent.py:133,352-361`) — it can never open a node — yet when it runs, its facts **bypass the jury gate** into citable F-facts (`agent.py:413-428`).
- **Persistence hole:** assistant turn persists only on `final`; client disconnect kills the subprocess before persistence; viz build is unwrapped (`server.py:1584-1618`, `investigate_all.py:573-574`).

---

## 2. PILLAR 1 — The Case-File Contract (kill the second brain)

**One rule:** after R10 completes, assemble a single typed contract; every downstream surface renders ONLY from it. No consumer may read pre-R10 snapshots.

```
CaseFile {
  verdict:        { text, confidence, premise_check }        ← FROM the R10 narrative (one extraction, one place)
  refs_used:      [(F#/E#) → {classification: causal|background|pre_trigger|falsifier|impact}]
                                                              ← FROM the narrative's citations + a tiny structured
                                                                trailer the synth emits (machine block after prose;
                                                                doctrine untouched — this is output packaging)
  timeline:       rows = refs_used ∪ anchors ∪ falsifier-cited pre-trigger records,
                  chronological, TAGGED with classification    ← selection BY the reasoner, order by time
  ruled_out:      from R8's ledger (statement + evidence_against refs + "unsupported" vs "ruled out" label)
                                                              ← DELETE _ruled_out_llm entirely
  telemetry:      one denominator per E-line (split E3 → E3a tagged-rate / E3b classified-rate)
                  + deterministic "X of Y (Z%)" arithmetic post-check on the final answer
  charts:         menu gate == build gate (ONE predicate function); markers validated against built
                  panels before final; empty-data guards (no rows → no chart, per doctrine 15.2)
  citations:      ONE ref grammar end-to-end — (F#)/(E#) parsed by the same regex backend+frontend
  sanitized:      ONE full markdown sanitizer (bold/italics/backticks/links/headers) shared by all widgets
}
```

Consequences, mapped to symptoms:
1. Timeline = reasoner-selected + classification badges (FIX 1 dead). Pre-trigger falsifier records are IN (doctrine 14.2.3 finally enforced by construction).
2. Verdict widget + `result.root_cause` + follow-up memory all read `CaseFile.verdict` (FIX 3 dead — one verdict, generated once, consumed everywhere; the run-to-run contradiction class is structurally impossible).
3. Chart markers can't dangle; skeletons can't render (FIX 2 dead).
4. One sanitizer (FIX 4 dead).
5. NLI gate moves to the narrative's cited sentences (sentence → cited-record premise), so "grounded %" describes the text users read; arithmetic post-check catches denominator recombination.
6. The payload ships ONCE (today: `answer_ready` + `final` both carry the full case file; `charts` duplicates `visualizations`; a never-rendered `report` ships too — `investigate_all.py:557,576-587`).

---

## 3. PILLAR 2 — Retrieval that puts the RIGHT nodes in front of the jury

User requirement: nodes on point; a few extra nodes acceptable; never trade accuracy.

1. **Fuse structure + meaning (the thrown-away score).** PPR's structural score is discarded at `investigate_all.py:228`; R5 re-ranks by cosine alone. New candidate score: `fused = α·cosine + β·norm_PPR + bonuses(entity-anchor match, reference-edge adjacency)`. Rank-then-cap by `fused`. (α≈0.6/β≈0.4 to start; tune on eval harness.)
2. **Edge-type-weighted, temporally-decayed PPR (T-PPR).** Weights: REFERENCES 1.0 · SHARED_ENTITY 0.85 · TEMPORAL_NEAR 0.6 with time-distance decay · SIMILAR_TO 0.4 (rank-only, per CLAUDE.md §5). Hub penalty ∝ degree^0.5. Research: PrePPR + HubPPR + T-PPR (+5-15% precision, ~zero cost).
3. **Fix the time window** (`recall_universe.py:82-103`): densest temporal cluster of anchors (median ± pad, outliers trimmed) instead of min/max envelope; over-cap keeps nearest-to-center, never signal_id order. Surface the chosen window in the scope card so prose and widgets share one clock.
4. **Per-lens relevance caps:** every lens truncates by its own metric (time-proximity / query-cosine), mirroring `_cap_by_cosine`; sort sets before any truncation (determinism).
5. **Multi-integration detection:** return ALL named tools (query order), union their signal sets, lens per tool; disambiguate `teams/linear/notion` (require tool-ish context) so anchors aren't hijacked and the wrong scope-caveat + forced downgrade can't fire (`scope.py:28-44,115-118`).
6. **Frontier actually works:** when `RECALL_WIDE` is on, frontier's allowed-set = recall universe (today the default flag pair makes R6 inert — it can never add a signal); **accumulate jury verdicts across waves** (`jr += jr2` — today wave 2 discards wave 1's verdicts, `investigate_all.py:265,311-316`).
7. **Bound (PCST) keeps what matters:** prize = fused score + jury-consensus bonus (today cosine overrides the jury, `bound.py:29-33`); never silently drop survivors at the cap (`bound.py:33,70-74` — proven binding in a real run); deterministic bridge pruning; emit per-node `role` (terminal/bridge) + verdict metadata so downstream never treats un-juried Steiner bridges as evidence; **re-bound (or jury-gate) after the R8.5 agent merge** so agent facts either pass the same gate or carry an "agent-found, un-juried" tag.
8. **Router quick fixes (correctness):** remove `help` from pure-chitchat / require empty remainder; add word boundary to the preamble regex (`highlight→ghlight` class bug); decide ROUTER_TEMP (1.0 vs determinism doctrine) explicitly; delete dead `think.py` + the dead second `/api/chat` router; R8 prompt finally receives the `sub_questions` it already takes as a parameter (`investigate.py:136-148`).

---

## 4. PILLAR 3 — The Jury Engine (your 12 req/s × 3 keys, zero 429s)

Verified today: 593 nodes × 3 votes ≈ **1,779 calls, 53.5s (~70% of pipeline wall time), 3.9% survivor yield** — and the 3 votes are **byte-identical** (temp 0 + fixed seed → consensus gate is inert; 2/3 of all calls are pure waste). The async jury also runs **outside the wall-clock HALT** (no deadline check in `_acomplete`/`_judge_batch_async`).

Target design (banded cascade + scheduler):

1. **Votes 3→1.** Provably identical output (byte-identical requests). Alone: 53.5s → ~18s. If self-consistency is ever wanted, per-vote seeds (`seed = LLM_SEED + vote_idx`) make the consensus real — but default 1.
2. **Banded cascade (accuracy-preserving, recall-friendly):**
   - `fused ≥ ~0.72` → **auto-accept** (skip LLM; measured "relevant" band starts ~0.55, 0.72 is deep inside it)
   - `fused < floor (0.45)` → **auto-reject** (already the rule — stop paying to jury sub-floor unioned nodes that `reduce` kills unconditionally, `investigate_all.py:240-246` vs `reduce.py:75-78`; pick ONE brain: either exempt wide-added nodes from the ml-floor or stop unioning them)
   - **middle band only → LLM jury**, in descending-`fused` **chunks of ~150 with early stop** when survivors + hypothesis tally stabilize across a chunk; hard `JURY_MAX_NODES` cap (~300 — "a few extra nodes OK" honored by a generous cap, not an uncapped floor).
3. **Multi-node batch prompts (pilot, then default):** 4-6 records per request (shared system + hypotheses; per-node JSON keys; the existing per-node span validation in `_aggregate` still applies). Research (BatchGEMBA): 4-5× fewer calls, ~1-3% loss with compression — pilot against `drop_trace` before committing; keep single-node mode as fallback.
4. **Token-bucket scheduler:** one bucket per key at **12 req/s each** (refill-clock, no burst after stall — today's dispatcher can burst past per-key RPS after a backoff sleep, `llm.py:400-409`), least-loaded key dispatch (`score = queue_depth + 0.5·p50_latency`), AIMD shrink on any 429. 36 RPS aggregate ceiling honored **by construction**.
5. **Deadline + accounting:** `_check_deadline()` at the top of every `_acomplete` attempt (HaltError propagates, gather cancels) — closes the "99.5% of calls exempt from HALT" hole; failed votes counted and surfaced as a caveat stat (today a 429-storm silently deletes evidence, `jury.py:87-89`).
6. **Optional pre-jury reranker** (research): a deterministic listwise reranker (Jina-v3 LBNL / bge-reranker) on the middle band — 600 nodes in ~2s on CPU/MPS, shrinking the LLM band further. Adopt only if the eval harness shows ≥ parity.

**Net effect:** ~1,779 calls → ~120-250 calls; 53.5s → **~5-10s**; zero 429s by construction; survivor set provably ≥ today's (auto-accept band is a superset; cascade stops only after stability; `drop_trace` measures any loss offline before each knob ships).

---

## 5. PILLAR 4 — Scale & latency (lots of data, no accuracy tax)

1. **Kill the per-query O(corpus) tax (critical, measured 3.5s today, grows linearly):** the entire KG is re-fetched from ArcadeDB + rebuilt per investigation because each query is a fresh subprocess (`graph.py:526-534`, `server.py:1513-1537`). Move to a **persistent investigator worker** (load once; server dispatches queries; models stay warm — also kills the repeated "Device set to use mps" reloads) or a **versioned mmap snapshot** (np.savez of nodes/CSR/embeddings keyed on KG build-id; ~100ms load; invalidated on rebuild). Worker preferred: it also amortizes EmbeddingGemma/DeBERTa load.
2. **Precompute once per KG build:** CSR adjacency + edge-type weight arrays, degree/hub stats, timestamp arrays, per-integration indexes, communities (truss/Leiden — the topic layer already exists; use it as DA-RAG-style query-time community pre-filter).
3. **Approximate PPR when the graph grows** (FORA/forward-push, ε-bounded — near-identical rankings, 10-100× faster) + batch the per-sub-question PPRs into one multi-seed run (today: full networkx pagerank per subq, per frontier wave, per agent tool call — `ppr.py:38-54`, `tools.py:155,172`).
4. **Batch the NLI** (~40 sequential DeBERTa calls today, `verifier.py:55-66`) and consider **MiniCheck-FT5** as the grounding model (GPT-4-parity claim-checking at ~50ms, EMNLP 2024) — gate the swap on the existing calibration set.
5. **Parallelize the serial seam:** decompose runs during KG load (pure LLM I/O, ~2-5s saved); events scan computed once (agent preflight re-derives it today).
6. **Transport/render:** ship the case file once (not in both `answer_ready` and `final`); send synth-reasoning deltas (today full re-emission every 500 chars — quadratic); de-duplicate `charts` vs `visualizations`; drop the never-rendered `report` from the wire (or render it — one, not both); remove dead imports (`InvestigationFlow`, report block registry) from the bundle.
7. **Perceived latency:** stream the R10 answer into the chat as it generates (content already streams; render progressively with the existing block-reveal) and cut the stage-theatre dwell (850ms/card + typewriter gates `answer_ready` today — `Investigation.js:738,773-788`). Kimi thinking (~100-180s) dominates wall clock; streaming its prose as it lands cuts perceived latency to first-paragraph in seconds. Optional: `READ_FINAL_MODEL` env already allows gpt-oss fallback for a "fast mode."
8. **Ops correctness:** persist the assistant turn from `answer_ready` (not only `final`); wrap the viz build in try/except; detach persistence from client disconnect; pin `READ_FINAL_MODEL` in the server env shield (it pins a nonexistent `READ_REASONING_MODEL` today but not the live final-model knob).

---

## 6. Research adoptions (vetted for the speed↔accuracy tradeoff)

| Adopt now (cheap, no accuracy risk) | Pilot behind eval harness | Skip for now |
|---|---|---|
| Edge-type weights + hub penalty in PPR (PrePPR/HubPPR) | Multi-node batch jury prompts (BatchGEMBA) | Heavy GNN rerankers (GFM-RAG) until corpus ≫ 100k |
| T-PPR temporal decay (timestamps already exist) | MiniCheck-FT5 grounding swap (vs DeBERTa) | Speculative decoding (infra-heavy, kimi is API-side) |
| Token-bucket + least-loaded key scheduling (Hexgen pattern) | Listwise pre-jury reranker (Jina-v3 LBNL / bge) | Multi-provider jury diversity (adds ops complexity; revisit if jury accuracy plateaus) |
| Votes=1 + banded cascade + early-stop (BEACON-style) | CRAG-style coverage evaluator before synthesis | LightRAG full swap (PCST replacement) — keep PCST, fix its prize/cap first |
| FORA/forward-push approximate PPR (when graph grows) | Chow-Liu evidence ordering in the dossier | |
| Contract-validated structured trailer from synth (json-render/Zod pattern, backend-validated) | RAGAS faithfulness audit log (offline metric) | |

---

## 7. Rollout (each phase gated by the eval harness + drop_trace; ship only on ≥ parity)

- **Phase 1 — One Brain — ✅ SHIPPED 2026-06-09 (E2E-verified through the server path + browser render):** `brain/read/casefile.py` contract; `_ruled_out_llm` deleted (ledger-derived, 10.9-labeled); verdict = trailer→narrative (verdict_source tracked); timeline = reasoner-cited facts, role-tagged, rendered as badges; markers stripped if unbuilt; menu==build gates; one sanitizer both sides; one-denominator E-lines + arithmetic post-check; narrative NLI measured (informational — DeBERTa mis-scores free prose; gate upgrade = Phase 5 MiniCheck); `eval_harness --consistency` (falsifier↔hypothesis, narrow-coverage, verdict-provenance) — ALL PASS on live runs. Note: kimi omits trailer ref_classes → composition-derived classes (from where the prose places each citation) are the primary mechanism.
- **Phase 2 — Jury Engine — ✅ SHIPPED 2026-06-09 (two E2E runs through the server path):** votes 3→1 with per-vote seeds when >1 (`JURY_VOTES`/`JURY_VOTE_SEED_STRIDE`); per-key token buckets + AIMD + Retry-After parking + load-aware dispatch (`JURY_PER_KEY_RPS/JURY_KEY_BURST_SEC/JURY_AIMD_*`); adaptive concurrency (`JURY_CONCURRENCY=0` auto = agg RPS × `JURY_CONC_LATENCY_SEC`); banded cascade in adaptive ranked chunks (`JURY_CHUNK_SECONDS/JURY_CHUNK_MIN/JURY_CASCADE_MIN_NEW/JURY_MAX_NODES`) with drop_trace `cascade_early_stop`; sub-floor one-brain (default not juried; `READ_JURY_RESCUE_SUBFLOOR=1` = real rescue via reduce `ml_floor_exempt`); HaltError coverage inside the async jury (deadline-sliced waits — unit-proven); frontier wave verdicts ACCUMULATED (`jr += jr2` bug fixed); failed-vote honesty (`vote_errors`/`all_votes_failed` stats + auto answer caveat at `JURY_ERROR_CAVEAT_FRAC`); scheduler stats on the jury card. **Measured:** 590-607 calls vs ~1,908 baseline (-69%) · 0×429 across both runs · survivors 38/33 vs baseline 37 (parity band) · jury 41.8s vs 50-80s baseline — remaining time is provider per-call latency + chunk-tail drain, not scheduling (raise `JURY_CHUNK_SECONDS` to trade early-stop granularity for fewer tails); batch-prompt pilot (multi-node per request) remains the Phase-5 lever for the next big cut.
- **Phase 3 — Retrieval quality — ✅ SHIPPED 2026-06-09 (2 E2E runs + 25 unit cases):** FUSED ranking (cosine + normalized-PPR `FUSE_PPR_WEIGHT` + time-proximity `FUSE_TIME_WEIGHT`, τ adaptive to window width) — **rank-only**, the calibrated cosine floor stays the gate; densest-cluster time window (`RECALL_TIME_TRIM_FRAC`, shortest window covering 75% of anchor timestamps — kills the one-stale-anchor months-wide window) + ALL lens over-caps now relevance-ordered (center-proximity / cosine, id tie-breaks — never signal_id order); multi-integration detection (all tools, query order, `INT_AMBIGUOUS` context guard, corpus-availability check; fidelity caveat + integration-plan boost multi-tool aware); frontier `RECALL_FRONTIER_LOOSEN` follows `RECALL_WIDE` (inert-frontier default pair gone) with empty-universe fallback; PCST survivors SACRED (never capped away), prize = fused + `BOUND_CONSENSUS_WEIGHT`·consensus, deterministic prize-ranked bridges with iterative orphan pruning + per-node roles; router 'help…'-dead-end + preamble word-boundary fixed (highlight/history/yoga/thanksgiving cases). **Verified:** survivors 31 (band 33-38; one 14-run reproduced as the PRELIM-HYPOTHESIS LOTTERY — gpt-oss hosted nondeterminism narrows hypotheses → consensus 90→38 on a ~90%-identical judged set — pre-existing, now precisely diagnosed), root cause stable + consistency ALL PASS every run, 0×429. **→ Phase-5 addition: hypothesis stabilization (K-sample union of prelim hypotheses) is the highest-value survivor-stability lever.**
- **Phase 4 — Scale — ✅ SHIPPED 2026-06-09 (E2E-verified):** KG snapshot cache (signature-validated, 3.6s→0.17s = 21×, auto-invalidates on rewrite); batched NLI (16× gate path, identical scores); decompose ∥ KG load (front half ~5s faster: scope at 12.2s vs 17-19s); synth-CoT char+time throttle; slim answer_ready; R12 report off the wire (`READ_SHIP_REPORT`); disconnect-safe persistence (in `finally`, answer_ready fallback); viz build wrapped; `READ_FINAL_MODEL` pinned. Post-verification fix: **survivor-aware cascade early-stop** (`JURY_CASCADE_MIN_SURVIVORS`) — a hypothesis-lottery-loss run keeps judging its tail instead of amplifying scarcity. Deferred to Phase 5: persistent warm worker (subprocess spawn+imports ~2-3s now dominate), approximate PPR, streaming answer render. PLUS same-day **context-memory fix**: follow-ups now carry the latest investigation's FULL answer (buildContext 900-char truncation was starving the chat responder → fabricated provenance); section-recap freedom + anti-fabrication fence in chat_sys; `READ_CONTEXT_MAX_CHARS`/`READ_CHAT_MAX_TOKENS` knobs — verified reproducing the real Prior-context section with zero invention.
- **Phase 5 — Pilots — ✅ CORE SHIPPED 2026-06-09/10 (E2E-verified):** hypothesis stabilization (`READ_HYP_SAMPLES=2` parallel lens-diverse samples — neutral/operational/code framings — embedding-deduped union ≤`READ_HYP_MAX`, `SAMPLES=1` = legacy; survivors hit 40, the best run yet) + kimi delivery fix (`READ_KIMI_FALLBACK_TIMEOUT=240s` model-aware blocking fallback — the 30s generic timeout was the audit-predicted template-answer cause; `case_file.synth_status` + loud logs make any future rejection diagnosable). Verified: kimi prose restored (synth_status=ok, verdict_source=trailer), CONSISTENCY ALL PASS. Remaining pilots (flag-ready, not built): multi-node batch jury prompts · MiniCheck grounding swap (load-test first per CLAUDE.md §11) · persistent warm worker · streaming answer render.

**Hard rules carried through every phase:** the doctrine prompt is untouched; every change lands behind a measurable gate; weak-edge semantics (SIMILAR_TO/TEMPORAL_NEAR rank, never assert) and the anti-hallucination firewall are non-negotiable; "a few extra nodes" is always preferred over dropping a real one.
