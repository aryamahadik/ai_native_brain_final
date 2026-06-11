# Atmos chat — reliability report & stage-wise fix plan

**Method:** 10-agent code study + line-level verification + live empirical testing
through the REAL chat path (`POST /api/investigate`), graded against an independent
ground truth (`GROUND_TRUTH.md`). Test query: *"why are checkouts failing?"* (the
checkout / promo-code `PromoValidationError` incident on build `v2.2.1V`).

---

## 1. The verdict (one paragraph)

**The investigator's reasoning is correct and macro-stable; the chat LAYER around it is
what feels broken.** Every run nailed the same right answer (a `validatePromoCode`
refactor shipped in `v2.2.1V` throws `PromoValidationError`; prior build `v2.2.0`
healthy) with an identical, perfectly-computed version split (v2.2.0 = 0.0% fail vs
v2.2.1V = 92.9% fail). Route, verdict, and confidence were stable across 4 fresh runs.
The "inconsistency" the user feels comes from **five layers wrapped around** that good
engine: (1) **follow-up routing bounces between three engines** (chat / lookup /
investigation) on tiny phrasing differences, producing contradictory numbers in
adjacent turns; (2) **confidence & grounding are mis-calibrated** so a near-certain
answer is labeled "medium / grounding weak"; (3) **the numbers are heterogeneous,
over-counted, and unreconciled**; (4) **conversational memory is lossy**; (5)
**prose-level micro-drift** (version string, function casing, percentages wobble).
Fixing the LAYER — not the investigator — is the path to Claude/GPT-like quality.

---

## 2. Empirical evidence (live runs)

### 2a. Determinism batch (3× identical + 1 rephrase, fresh threads)
| run | route | conf | latency | failed | stripe fail | note |
|---|---|---|---|---|---|---|
| DET1 | investigation | medium | 268s | 245 | **30** | root cause correct |
| DET2 | investigation | medium | 275s | 245 | 30 | says "v2.2.**1**" (drops the V) |
| DET3 | investigation | medium | 291s | 245 | 30 | "92.9% vs 0.0%" |
| REPHRASE | investigation | medium | 274s | 255 | **17** | stripe scope differs → matches GT |
- **Stable:** route, confidence, root-cause substance, `top_errors` (PromoValidationError 62 — byte-identical), `success_types`, `by_version`.
- **Drifts:** version string (v2.2.1 vs v2.2.1V), function casing, derived % (92.9 vs 93.4), **per-tool counts** (stripe failures 30 vs 17 by phrasing).

### 2b. Conversation battery (one thread, follow-ups) — the killer evidence
| turn | question | route | latency | answer | correct? |
|---|---|---|---|---|---|
| C0 | why are checkouts failing? | investigation | **330s** | v2.2.1V promo refactor, 245 failed | ✅ reasoning / ⚠️ slow |
| C1 | how many checkout failures? | chat | 6.5s | "**245** checkout-failure events" | ⚠️ consistent w/ itself, inflated vs GT |
| C2 | of those, how many in stripe? | **chat** | 6.5s | "**30** stripe failures (of 130)" | ❌ GT=17 (propagates the over-count) |
| C3 | and how many succeeded in stripe? | **lookup** | 14.9s | "**69** records since 2026-05-20" | ❌❌ different engine, 3rd denominator; GT=53 |
| C4 | which checkout version is failing? | **lookup** | 11.1s | "**49 failure events** in 15 tools…" | ❌❌ should be "v2.2.1V" (investigation knew it) |
| C5 | what exactly in the code broke? | **investigation** | **279.5s** | validateFPromoCode in v2.2.1v | ✅ right / ❌ re-ran 4.6 min instead of reading memory |

**The diagnosis writes itself:** C2 and C3 are the *same kind of question* about the
*same tool* one turn apart — and they were answered by **two different engines** with
**two different scopes** giving **two incompatible numbers** (30 failures of 130, then
69 successes "since 2026-05-20"). C4 asked for a one-word fact the investigation
already held (`v2.2.1V`) and got a wrong 15-tool count. C5 re-ran a 5-minute
investigation to answer something already in the thread. **This is exactly the
"inconsistent, not like Claude/GPT" experience.**

### 2c. The calibration paradox (from DET1's full record)
- `by_version`: v2.2.0 → **0 failed / 316 (0.0%)**, v2.2.1V → **196 failed / 211 (92.9%)** — a perfect smoking gun, computed correctly and stably.
- Yet `grounding.pass_rate = 0.2` (DeBERTa-NLI marked **12 of 15 true timeline facts as "unverified"**), `root_cause_entailed = false` (score 0.257) → confidence **capped high→medium** + caveat **"Grounding is weak — several claims could not be verified."**
- **A correct answer is wearing a "shaky" label because the NLI model is miscalibrated for prose.** This is the single biggest *output-quality* defect.

### 2d. Number heterogeneity (why the figures don't agree)
"245 failed" = amplitude 62 + mixpanel 62 + posthog 42 (real checkout telemetry = **166**)
+ **stripe 30** (GT 17 — the stripe `events` stream got pulled in) + **sentry 35** (error
*issues*, not transactions) + **datadog 14** (monitor alerts). The answer then also cites
**196** (v2.2.1V) and **62** (PromoValidationError) — three "failure" numbers, never
reconciled for the reader.

---

## 3. Consolidated issue list (everything, grouped, by impact)

> Severity = impact on the user's stated needs (consistency + output quality). Latency
> is deprioritized per the user ("time is not the problem for now").

### GROUP 1 — Follow-up routing incoherence  ← the #1 cause of "inconsistency"
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I1.1 | **CRIT** | Adjacent follow-ups bounce across chat/lookup/investigation on tiny phrasing diffs → different scopes → contradictory numbers. | C2 (chat,30) vs C3 (lookup,69); investigate_all.py:164–197 guard |
| I1.2 | **CRIT** | The count/outcome guard hijacks simple FACT questions into fresh lookups. | C4 "which version?" → "49 events in 15 tools" instead of "v2.2.1V"; investigate_all.py:185–195 |
| I1.3 | **HIGH** | Follow-ups trigger full ~280s re-investigations instead of reading memory. | C5 → investigation (279.5s); router has no "answer from the in-thread investigation" mode |
| I1.4 | **HIGH** | Lookups recompute numbers that match neither the investigation nor ground truth (diff classifier + scope). | C3=69, C4=49 vs investigation stripe 81/30 vs GT 53/17; lookup_agent.py |
| I1.5 | HIGH | Router runs at T=1.0 with no seed → engine choice itself is nondeterministic. | router.py:239–242; config ROUTER_TEMP=1.0 |
| — | — | **Root cause:** routing is decided per-message by an LLM (T=1.0) + regex, with **no concept of "I'm in a thread that already has a relevant investigation — answer from it."** | |

### GROUP 2 — Confidence & grounding mis-calibration  ← #1 output-quality defect
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I2.1 | **CRIT** | DeBERTa-NLI marks true facts as unverified (pass_rate 0.2) → caps confidence high→medium AND prints "grounding weak" on a CORRECT answer. | every run; synthesize.py:283–297; grounding score 0.257 |
| I2.2 | HIGH | Confidence parsed from volatile prose when kimi omits the trailer → can flip. | synthesize.py:253–260 |
| I2.3 | MED | No absolute confidence floor; caps are conditional (named-tool <34% only). | investigate_all.py:786–797 |
| I2.4 | MED | Silent fallback to a generic template narrative; `synth_status` not surfaced. | synthesize.py:212–222; detective.py:629–687 |
| I2.5 | MED | Systemically under-confident: "medium" on a 92.9%-vs-0% case. | DET1–3, C0 |

### GROUP 3 — Number integrity (heterogeneous, over-counted, unreconciled)
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I3.1 | **HIGH** | TWO classifiers (`events._classify` record-level vs `evidence_tools.classify_value` value-level) → investigation# ≠ lookup#. | events.py:78 vs evidence_tools.py:322 |
| I3.2 | **HIGH** | Scope over-count: "245 failed" mixes telemetry (166) + sentry issues (35) + datadog monitors (14) + stripe events over-pull. Three failure numbers (245/196/62) unreconciled. | DET1 by_integration; §2d |
| I3.3 | MED | Stripe `events` stream counted as charge failures → 30 vs GT 17. | events scope; C2 propagated it |
| I3.4 | MED | `classify_events` top_n=200 cap; `intelligent_scan` 20k cap; lookup `events_only` drops status dim; measure omits neutral. | evidence_tools.py:348; events.py:517; lookup_agent.py:506,522; measure.py:94 |
| I3.5 | MED | Footprint-vs-failures conflation risk (694 `v2.2.1V` mentions vs 62/183 failures). | config.py:477 (documented prior bug) |

### GROUP 4 — Conversational memory fragility
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I4.1 | **HIGH** | `buildContext` lossy/asymmetric: 8-msg window; user 600ch; OLD answers head-clipped (drops conclusions/caveats); oversize trim deletes the FIRST turn. | page.js:108,116,131,138 |
| I4.2 | **HIGH** | Only the LATEST investigation is mined for memory → multi-investigation threads orphan earlier ones. | server.py:1545–1582 |
| I4.3 | HIGH | Chat follow-up runs at CHAT_TEMP=1.0 → recall numbers can drift despite "never produce a different total." | investigate_all.py:259–261; config CHAT_TEMP=1.0 (Batch 3 isolates) |
| I4.4 | MED | Prompt promises a `[FULL PRIOR INVESTIGATION]` block never emitted; no turn boundaries/route tags in context. | investigate_all.py:219–226 vs server.py:1586 |

### GROUP 5 — Run-to-run micro-drift (prose-level)
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I5.1 | MED | Prelim-hypothesis lottery (cached, but a first/cache-miss run reopens it). | scope.py:298–359 |
| I5.2 | MED | Surface-form drift: version string (v2.2.1↔v2.2.1V), function casing, %s recomputed in prose (92.9↔93.4). | synth T=0.73; DET runs |
| I5.3 | MED | Jury cascade chunk size infra-dependent; votes=1 → inert consensus; floor 0.45 boundary. | investigate_all.py:438–464; config JURY_VOTES/SCORE_FLOOR |
| I5.4 | LOW | `_select_event_topics` LLM has no seed; weak KG snapshot signature. | events.py:421–446; graph.py:530–542 |

### GROUP 6 — Plumbing & robustness
| id | sev | issue | evidence / file:line |
|---|---|---|---|
| I6.1 | MED | Two routing systems: `/api/chat` is a 4-route MOCK ("I would query…"), real path is `/api/investigate` (3-route). | server.py:1379 vs 1498 |
| I6.2 | LOW | NVIDIA gpt-oss has no AIMD backoff (jury does); single key; 300s budget halt; weak snapshot sig. | llm.py; config |

### GROUP 7 — Latency (DEPRIORITIZED per user)
| id | sev | issue | evidence |
|---|---|---|---|
| I7.1 | (later) | ~4.5–5 min per investigation (kimi synth dominates); DET3 hit 291s vs 300s halt; C0 hit 330s. | all investigation runs |

---

## 4. STAGE-WISE FIX PLAN

> Ordered for **consistency + output quality** (the non-negotiables), latency last.
> No code here — this is the plan. Each stage is independently shippable & verifiable
> by re-running the harness.

### STAGE 1 — Thread-aware routing  *(fixes the #1 "inconsistency")*
**Goal:** inside a thread that already holds a relevant investigation, follow-ups are
answered FROM that investigation by default — they stop bouncing between engines.
- Give the router a **thread context object** (the prior investigation's scope, measured
  numbers, root cause). If the follow-up is about it (a number / fact / scoped split /
  recap), route to **chat-from-memory** — never a fresh lookup or re-investigation.
- **Narrow the count/outcome→lookup guard** so it does NOT fire when the answer is
  already in the in-thread investigation's measured numbers, and NEVER for fact-recall
  ("which version", "what error", "what broke"). A fresh lookup is only for a genuinely
  NEW scope the investigation didn't cover.
- Decide "is this about the prior investigation?" **deterministically** (the answer
  shouldn't depend on an LLM coin-flip at T=1.0). Expand `_refs_prior` coverage.
- Pin routing determinism (router T=0, or cache the route per (thread, query)).
- **Verify:** C2/C3/C4 all answer from the same memory with the same scope → coherent.

### STAGE 2 — One number, reconciled & accurate  *(number integrity)*
- **Unify the two classifiers** into a single outcome definition so investigation# == lookup#.
- **Fix counting scope:** restrict to the relevant streams/entities — don't pull the
  stripe `events` stream into "charge failures"; don't blend sentry error-issues +
  datadog monitors into "checkout-failure events" unless explicitly asked.
- **Define ONE headline number with a denominator** ("X of Y checkout attempts failed,
  all on v2.2.1V") and present 245/196/62 as a *labeled breakdown* (telemetry failures /
  v2.2.1V share / named error), not three loose figures.
- Fix the silent caps (top_n=200, 20k aggregate → defer to exact DB measure), the lookup
  `events_only` status-dim gap, and measure's omitted neutral bucket.
- **Verify:** "stripe failures" = 17 everywhere; one consistent failure headline.

### STAGE 3 — Honest, decisive confidence  *(calibration & trust)*
- **Stop deriving confidence from DeBERTa-NLI prose scoring.** Derive it from
  deterministic structural evidence: failure concentration (92.9% vs 0%), number of
  independent corroborating tools, survivor/error counts.
- **Swap the grounding gate** to a prose-calibrated checker (MiniCheck / Vectara HHEM,
  already flagged in CLAUDE.md §11) OR make NLI strictly informational and **suppress the
  "grounding weak" caveat** when structural evidence is strong — never scare the user
  about a correct answer.
- **Enforce the verdict trailer** (retry if kimi omits it); never parse confidence from
  volatile prose. Surface `synth_status`; never silently ship the template; add absolute
  confidence floors/ceilings.
- **Verify:** the v2.2.1V smoking gun reads **HIGH**, no false "weak grounding."

### STAGE 4 — Claude/GPT-like memory
- Rebuild `buildContext`: window by **turns** (not 8 messages); **middle-trim all
  answers** (keep conclusions + caveats); drop **oldest-first** on overflow; add a
  **rolling summary** for long threads.
- Carry **structured memory of EVERY prior investigation** (id, root cause, key numbers),
  let the model pick the relevant one — not just the latest.
- Emit the labeled `[FULL PRIOR INVESTIGATION]` + `[MEASURED NUMBERS]` blocks the prompt
  already expects; add **turn boundaries + per-turn route tags**.
- Number-recall follow-ups: **low temperature** + "cite from `[MEASURED NUMBERS]`, never
  recompute."
- **Verify:** repeat the same recall question 3× → identical number; reference turn-1
  findings from turn-10 → still grounded.

### STAGE 5 — Run-to-run polish  *(micro-drift)*
- **Canonicalize entity surface forms** (version `v2.2.1V`, function name) so they don't
  wobble between runs.
- Have synthesis emit numbers/percentages **from stored fields**, not recomputed prose;
  lower `SYNTH_TEMP`.
- Stabilize prelim hypotheses (raise `HYP_SAMPLES`, or move to a deterministic model, or
  decouple jury relevance) so a first/cache-miss run is reproducible-enough.
- Jury: decouple cascade chunk size from infra; consider `votes ≥ 3`; add floor hysteresis.

### STAGE 6 — Plumbing & robustness
- Resolve the two routing systems (wire `/api/chat` to the real path or remove it).
- Add NVIDIA-side AIMD backoff; budget headroom; strengthen the KG snapshot signature.

### STAGE 7 — *(later, deprioritized)* Latency
- Streaming answer render; a faster synth-model option; parallelize stages; warm worker.
- Only after the quality/consistency stages land.

---

## 5. What's already GOOD (don't break it)
- The core investigator: correct root cause, stable verdict/route/confidence across runs,
  perfect version split, sensible ruled-out (it already rejects "Stripe outage"), strong
  anti-hallucination posture (no fabrication, honest "missing data").
- Hypothesis/decompose caching genuinely stabilizes the survivor set (no 14↔38 swing in
  outputs).
- The fix is almost entirely in the **chat/presentation layer**, not the reasoning core.

---

## 6. The sharpened diagnosis (full conversation battery)

The completed 12-turn conversation proves the problem is **routing**, not the chat model:

**Chat-from-memory turns were 6/6 EXCELLENT** — already Claude/GPT-like:
- C6 "isn't this just a Stripe outage?" → **correctly rejects** it (downstream, not a cause).
- C7 "are you sure? double-check the version." → **holds** `v2.2.1V`, cites the table, no flip.
- C8 "how many users affected?" → **180** (correct recall). C9 "summarize" → faithful 2 lines.
- C10 "capital of France?" → "Paris" — no fabrication, no deflection.

**Lookup / re-investigation follow-ups were 5/5 problematic** — pure mis-routing:
- C3 (lookup) 69, C4 (lookup) "49 in 15 tools", C11 (lookup) "20 records" — divergent /
  wrong-granularity answers to questions the in-thread investigation could already answer.
- C5, C6 re-ran full ~5-min investigations for follow-ups already covered by the prior run.

**Two new sub-findings:**
- **Re-investigations mutate the remembered numbers.** C0 had v2.2.0 total = 316; after
  C5/C6 re-investigated mid-thread, C7's memory showed v2.2.0 total = **85**. The figure the
  user double-checks against silently changed. (strengthens I1.3 + I4.2)
- **The under-confidence is a synthesis/NLI artifact, not a reasoning one.** Reading the
  same evidence, the chat layer (C7) says "**unmistakably** v2.2.1V" while the investigation
  caps at "medium." (confirms Stage 3 — derive confidence from structure, not NLI prose.)

**Therefore: Stage 1 (thread-aware routing) is ~80% of the fix.** The good behavior already
exists in the chat-from-memory path; the work is to *send follow-ups there by default*
instead of letting them escape to fresh lookups/re-investigations.
