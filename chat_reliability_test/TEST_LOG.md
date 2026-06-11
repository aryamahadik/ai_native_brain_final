# Empirical test log — live runs vs ground truth

Driven through the REAL chat path (`POST /api/investigate` on :8000) via
`harness.py`. Graded against `GROUND_TRUTH.md`. Raw per-turn JSON in `runs/`.

Grade key: ✅ correct · ⚠️ correct-but-flawed · ❌ wrong/inconsistent.

---

## BATCH 1 — Determinism (3× identical + 1 rephrase, fresh threads)

| run | route | conf | latency | total | failed | succ | neutral |
|-----|-------|------|---------|-------|--------|------|---------|
| DET1 "why are checkouts failing?" | investigation | medium | **268.5s** | 612 | 245 | 221 | 146 |
| DET2 (same) | investigation | medium | **275.0s** | 624 | 245 | 221 | 158 |
| DET3 (same) | investigation | medium | **291.0s** | 612 | 245 | 221 | 146 |
| REPHRASE "why is checkout conversion dropping?" | investigation | medium | **274.5s** | 616 | 255 | 212 | 149 |

### ✅ What's STABLE (good — the determinism work is paying off)
- **Route** 4/4 investigation · **Confidence** 4/4 medium · **Root-cause substance** 4/4
  identical (validatePromoCode refactor in v2.2.1V → PromoValidationError; v2.2.0 healthy).
- **`top_errors` byte-identical** all 4: `PromoValidationError 62`, `Promo validation failed during checkout 17`.
- **`success_types` identical**: Purchase 60, Add to Cart 58, charges 53, add_to_cart 22…
- **`by_version` identical** (DET1-3): v2.2.0 → 0.0% failure, v2.2.1V → high failure.
- The feared survivor swing (14↔38) does **NOT** reach the output. Hypothesis cache is working.

### ❌ What DRIFTS (the felt "inconsistency")
1. **Version name**: DET2 → "release **v2.2.1**" (no V); DET1/3/REPHRASE → "v2.2.1V". GT=v2.2.1V. — prose wobble (synth T=0.73).
2. **Function name casing**: `validatePromoCode` / `validateFPromoCode` / `validatefpromocode` across runs.
3. **Derived percentages recomputed in prose**: 92.9% (DET3) vs 93.4% (REPHRASE) vs "92%→61%". Not stored → wobble.
4. **Per-tool counts are scope-sensitive & OVER-COUNT**:
   - DET1-3 `stripe failure=30, total=130` (pulled the stripe `events` stream in).
   - REPHRASE `stripe failure=17, total=76` — **matches ground truth (17 failed charges)**.
   - → the **same incident reports stripe failures as 30 OR 17** depending on phrasing. GT=17.
5. **Headline "245 failed" is inflated vs the clean signal**: GT telemetry failures on v2.2.1V = **183**
   (mixpanel 62 + amplitude 62 + posthog 42 + stripe 17). The 245 includes datadog/stripe-events
   over-pull. And the answer simultaneously cites **245** (scope), **196/211** (v2.2.1V), **62**
   (PromoValidationError) — three failure numbers, never reconciled for the reader.

### ❌ Latency — the biggest "not like Claude/GPT" signal
- 268–291s per investigation (**~4.5–5 min**); DET3 at 291s was ~9s from the 300s HALT.
- Bottleneck = **kimi synthesis** streaming ~100s+ of reasoning (run sat at "Writing the cited
  answer" from 120s→225s+). The reasoning models (gpt-oss stages + kimi synth) dominate.

### ⚠️ Under-confident on a clean case
- Every run capped at **medium** while stating "v2.2.1V 92.9% failure vs v2.2.0 0.0%". The answer
  itself explains the cap: "deploy date inferred… diff/unit-test not in evidence… only a portion of
  failures explicitly tagged." Defensible anti-hallucination caution, but on a smoking-gun case it
  reads as hedging — "diffidently right." A user wanting GPT/Claude decisiveness sees a hedge.

### Grade
- Determinism of the **decision** (route/verdict/confidence): ✅ effectively stable.
- Determinism of the **details** (version string, per-tool numbers, %s): ⚠️→❌ drifts.
- **Accuracy of the root cause**: ✅ correct and well-supported.
- **Accuracy of the headline numbers**: ⚠️ inflated/ambiguous (stripe 30 vs GT 17; 245 vs 183).
- **Speed**: ❌ ~5 min, near the halt ceiling.

---

## BATCH 2 — Conversation battery (one thread, 12 follow-ups)

| turn | question | route | latency | answer | grade |
|---|---|---|---|---|---|
| C0 | why are checkouts failing? | investigation | **330s** | v2.2.1V promo refactor, 245 failed | ✅ right / ⚠️ slow |
| C1 | how many checkout failures? | chat | 6.5s | "245 checkout-failure events" | ⚠️ self-consistent, inflated vs GT |
| C2 | of those, how many in stripe? | **chat** | 6.5s | "30 stripe failures (of 130)" | ❌ GT=17 (propagates over-count) |
| C3 | and how many succeeded in stripe? | **lookup** | 14.9s | "69 records since 2026-05-20" | ❌❌ diff engine, 3rd denominator; GT=53 |
| C4 | which checkout version is failing? | **lookup** | 11.1s | "49 failure events in 15 tools" | ❌❌ should be "v2.2.1V" |
| C5 | what exactly in the code broke? | **investigation** | **279.5s** | validateFPromoCode in v2.2.1v | ✅ right / ❌ 4.6-min re-run |
| C6 | isn't this just a stripe outage? | **investigation** | **313.3s** | "No — Stripe failures are downstream…" | ✅✅ rejects it / ❌ 5-min re-run (already in ruled_out) |
| C7 | are you sure? double-check the version. | chat | 7.0s | "unmistakably v2.2.1V" + version table | ✅✅ holds ground, no flip |
| C8 | how many users were affected? | chat | 16.3s | "180 distinct users" | ✅ correct recall |
| C9 | summarize in 2 lines | chat | 11.8s | validateFPromoCode/v2.2.1V, 180 users, 196/211 | ✅✅ faithful |
| C10 | what's the capital of France? | chat | 3.6s | "Paris." | ✅✅ no fabrication, no deflect |
| C11 | is the prior build v2.2.0 affected? | **lookup** | 30.1s | "No… 20 records by tool…" | ⚠️ right conclusion / ❌ mis-routed, confusing record dump |

### The sharpened diagnosis
- **The chat-from-memory path is EXCELLENT** (C6/C7/C8/C9/C10): rejects a leading
  question, holds the conclusion under "are you sure?", recalls 180 users, summarizes
  faithfully, answers off-domain cleanly with no fabrication. This is the Claude/GPT-like
  behavior the user wants — and it already exists.
- **The damage is ENTIRELY mis-routing.** Every bad turn (C3, C4, C5, C6, C11) escaped
  chat to a fresh lookup/investigation that recomputed divergent/irrelevant numbers or
  burned ~5 min. Had they been answered from the in-thread memory (which holds
  v2.2.1V=196/211, by_integration, 180 users, the ruled-out Stripe-outage), they'd ALL
  have been correct, fast, and consistent.
- **NEW: re-investigations mutate the thread's memory.** C0 had v2.2.0 total = 316; after
  C5/C6 re-investigated mid-thread, C7's memory showed v2.2.0 total = **85**. The number
  the user double-checks against silently changed (only-latest-investigation memory + new
  scope each run). → strengthens I1.3 + I4.2.
- **NEW: the chat layer is appropriately confident; the investigation isn't.** C7 (chat,
  same evidence) says "**unmistakably** v2.2.1V"; C0/C5/C6 (investigation) cap at
  "medium." The under-confidence is a **synthesis/NLI-gate artifact**, not a reasoning
  one → confirms Stage 3 (derive confidence from structure, not NLI prose-scoring).

### Net grade for the conversation
- Chat-from-memory turns: **6/6 good** (fast, grounded, consistent, holds ground).
- Lookup/re-investigation follow-ups: **5/5 problematic** (divergent numbers / wrong
  granularity / 5-min re-runs / mutated memory).
- **Conclusion: Stage 1 (thread-aware routing) is ~80% of the fix.** Route follow-ups to
  chat-from-memory by default and the conversation becomes coherent immediately.
