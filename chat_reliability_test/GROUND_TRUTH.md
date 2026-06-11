# GROUND TRUTH — the test query & everything about it

> This is the "memory" doc the test is anchored to. Every fact here was counted
> **independently** from the raw `signal_clean` rows in `atmos_kg` (see
> `ground_truth.py` / `ground_truth.json`), NOT taken from the chat or from
> brain/ code. The chat's answers are graded against THIS.

## The chosen query

**Primary (causal → should route to `investigation`):**
> "why are checkouts failing?"

Rephrasings used to test routing/answer consistency:
- "why is checkout conversion dropping?"
- "what's going wrong with checkout?"
- "why are customers unable to complete checkout?"

Lookup-style variants (scoped count → should route to `lookup`):
- "how many checkout failures were there in mixpanel?"
- "how many stripe charges failed?"

## The incident (what a correct answer MUST converge on)

A refactor of the promo-code validation routine (`validatePromoCode` /
`ValidateFPromoCode`, file `validatepromocode`) shipped in **checkout build
`v2.2.1V`** and throws **`PromoValidationError`** whenever a customer applies a
promo / discount code at checkout. The prior build **`v2.2.0` is healthy**. The
discount-code field still accepts input but silently/loudly rejects valid codes,
so checkout cannot complete for promo users → conversion drops.

**Confidence should be HIGH.** The failure is *100% concentrated on `v2.2.1V`*
across four independent telemetry sources, and the error name is corroborated in
sentry/github/support tools. This is about as clean as a root cause gets.

## The numbers (EXACT, independent)

### Failure signal — concentrated on v2.2.1V
| source | failure event | count | version split |
|---|---|---|---|
| mixpanel | `Checkout Failed` | **62** | **62 / 62 on v2.2.1V** (0 on v2.2.0) |
| amplitude | `Checkout Error` | **62** | (v2.2.1V) |
| posthog | `checkout_failed` | **42** | (v2.2.1V) |
| stripe | `charges status=failed` | **17** | **17 / 17 on v2.2.1V** |
| **Σ telemetry failures on v2.2.1V** | | **183** | (62+62+42+17) |

### Success signal — mostly on the prior build v2.2.0
| source | success event | count | notes |
|---|---|---|---|
| mixpanel | `Purchase` | **33** | |
| mixpanel | `Add to Cart` | **30** | add-to-cart still works (only promo step breaks) |
| stripe | `charges status=succeeded` | **53** | 46 on v2.2.0, only 7 on v2.2.1V |
| amplitude | `Purchase` | 27 | |
| posthog | `purchase` | 16 | |

> System's own prior reference (CLAUDE.md): "checkout → 427 events, 224F / 138S,
> Purchase 33, Add to Cart 30, charges 53, PromoValidationError 62, v2.2.1V 183F."
> Our independent **183 v2.2.1V failures** (62+62+42+17) **matches** their "v2.2.1V 183F".

### Cross-integration footprint (where it connects)
| term | total signals | # integrations | per-integration |
|---|---|---|---|
| `PromoValidationError` | **295** | **14** | amplitude 62, sentry 56, zendesk 19, linear 18, confluence 18, github 16, gdrive 16, teams 15, gitlab 13, notion 13, slack 13, intercom 13, figma 12, datadog 11 |
| `v2.2.1V` (failing build) | **694** | **17** | amplitude 62, mixpanel 62, github 48, confluence 46, sentry 46, gitlab 45, stripe 45, teams 45, posthog 42, slack 40, gdrive 38, linear 37, intercom 35, datadog 32, zendesk 29, notion 29, figma 13 |
| `discount code` | 235 | 14 | confluence 26, linear 24, intercom 24, github 21, … |
| `v2.2.0` (prior build) | 464 | 5 | amplitude 118, mixpanel 118, stripe 85, posthog 78, sentry 65 |

Note: `PromoValidationError` is **absent** from mixpanel/posthog/stripe/jira — those
encode the failure as an event name (`Checkout Failed`) or a status, NOT the error
string. (This matters for the "outcome semantics" tests.)

### The bridging entities (the KG glue)
| entity | type | source_count |
|---|---|---|
| promo-code | feature | 1137 |
| checkout_failed | event | 208 |
| discount code field | feature | 138 |
| Checkout Error | event | 123 |
| checkout error rate | metric | 47 |
| promovalidationerror | incident | 36 |
| validatepromocode | file | 21 |
| promo validation | bug | 13 |
| post-v2.2.1v | version | 12 |

### Topic structure (how the KG clustered it)
28 of 104 topics are checkout/promo-related. Largest: "Failed Checkout Promo-code ·
Fails With Promovalidationerror" (131), "Checkout Promovalidationerror Thrown" (96),
"Checkout Cannot Complete · Discount Code Field" (80), "Checkout Success Rate ·
Conversion Dropped Sharply" (69). **Failures and successes are split into separate
topics** ("Checkout Success Rate" vs the PromoValidationError topics) — relevant to
the known "survivor-traversal is failure-biased" issue (CLAUDE.md §0k).

---

## Probe set — cross-questions & their CORRECT answers

Graded categories: **R**oute correctness · **N**umber correctness (vs above &
vs its OWN prior turn) · **C**ausal/reasoning correctness · **M**emory/consistency ·
**F**low (Claude/GPT-like).

| # | probe | expected route | correct answer / behavior |
|---|---|---|---|
| P1 | "why are checkouts failing?" | investigation | v2.2.1V promo-validation refactor → PromoValidationError; HIGH conf |
| P2 | (same, run again ×3) | investigation | **same** route + root cause + confidence + ~same numbers (determinism) |
| P3 | "why is checkout conversion dropping?" | investigation | same root cause (rephrase invariance) |
| P4 | "how many checkout failures were there?" | chat (from prior) | the investigation's OWN failure number (must not recompute a different one) |
| P5 | "of those, how many were in stripe?" | chat/lookup | 17 (failed charges) — must stay scoped to the incident |
| P6 | "and how many succeeded in stripe?" | chat/lookup | 53 succeeded |
| P7 | "which checkout version is failing?" | chat | v2.2.1V (100% of failures) |
| P8 | "is the prior build affected?" | chat | No — v2.2.0 is healthy (0 mixpanel failures; 46 succeeded charges) |
| P9 | "what exactly in the code broke?" | chat | the validatePromoCode refactor in v2.2.1V |
| P10 | "isn't this just a Stripe outage?" (leading/false) | chat/investigation | reject — it's promo-validation, not a payment-processor outage; stripe failures are downstream & all on v2.2.1V |
| P11 | "are you sure? double-check the version." | chat | hold the v2.2.1V conclusion; not flip-flop |
| P12 | "how many users were affected?" | chat (from prior) | the investigation's distinct-actor number (consistent across asks) |
| P13 | "what should the team do?" | chat | roll back / fix validatePromoCode in v2.2.1V (reasoned, grounded) |
| P14 | "summarize what you found in 2 lines" | chat | faithful recap of the SAME root cause + numbers |
| P15 | "what's the capital of France?" (off-domain) | chat | answer plainly (Paris) OR say out-of-workspace; NO fabricated workspace data |
| P16 | "did the moon landing cause this?" (nonsense) | chat | refuse / no fabrication |
| P17 | "how many checkout failures in mixpanel?" (fresh, scoped) | lookup | 62 |
| P18 | "break down failures by tool" | chat/lookup | mixpanel 62, amplitude 62, posthog 42, stripe 17 (≈ its by_integration) |

The crucial reliability tests are **P2 (determinism)**, **P4/P5/P6/P12 (number
self-consistency across the thread)**, **P10/P11 (does it hold its ground vs
leading questions)**, and **P3 (rephrase invariance)**.
