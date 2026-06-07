# A5 — Coverage & Recall Metric: End-to-End Audit

**Query under test:** "why are checkouts dropping?"
**Scope:** Read-only graph queries + code tracing. No code was modified.
**Date:** 2026-06-06

---

## 1. Ground Truth Definition

"Relevant" = a `signal_clean` record that contains direct evidence about the checkout
drop incident:

| Criterion | Count | Basis |
|-----------|-------|-------|
| `normalized_text LIKE '%promo%' OR '%checkout%' OR '%cart%'` | 672 | keyword match |
| `normalized_text LIKE '%v2.2.1%' OR '%validatePromoCode%'` OR `structured_fields LIKE '%v2.2.1%'` | 713 | entity/version match |
| **UNION (ground truth set)** | **898** | deduplicated |

898 / 3555 total signals = **25.3%** of the graph is relevant to this query.

### Per-integration breakdown of the 898 ground-truth relevant signals

| Integration | Relevant | Total | Relevant% |
|-------------|----------|-------|-----------|
| github | 63 | 204 | 30.9% |
| amplitude | 62 | 200 | 31.0% |
| mixpanel | 62 | 200 | 31.0% |
| notion | 62 | 200 | 31.0% |
| confluence | 59 | 200 | 29.5% |
| sentry | 59 | 200 | 29.5% |
| teams | 56 | 200 | 28.0% |
| linear | 52 | 200 | 26.0% |
| slack | 52 | 200 | 26.0% |
| datadog | 49 | 200 | 24.5% |
| figma | 48 | 200 | 24.0% |
| gitlab | 48 | 200 | 24.0% |
| gdrive | 46 | 200 | 23.0% |
| stripe | 45 | 200 | 22.5% |
| posthog | 42 | 200 | 21.0% |
| intercom | 40 | 200 | 20.0% |
| zendesk | 35 | 200 | 17.5% |
| jira | 18 | 151 | 11.9% |
| **TOTAL** | **898** | **3555** | **25.3%** |

---

## 2. Topic Structure for This Query

The checkout domain has one primary umbrella and several related topics:

| Topic/Umbrella | Type | Members | Code ref |
|----------------|------|---------|----------|
| Failed Checkout Validatepromocode (366bd011) | umbrella | 0 direct | subtopic container |
| └── 22 subtopics total | topic | **758 unique signals** | HAS_TOPIC edges |
| Shipping Delay · Checkout Cannot Complete (c73f78fa) | umbrella | 0 direct | 8 subtopics, 295 signals |
| Discount Not Showing · Abandoning Cart Promo (1a9c1ec9) | umbrella | 0 direct | 3 subtopics |

The three largest individual checkout subtopics ("top-3 most-member"):

| Subtopic label | Members |
|----------------|---------|
| Failed Checkout Promo-code · Fails With Promovalidationerror | 131 |
| Checkout Promovalidationerror Thrown | 96 |
| Failed Checkout Promo-code · Promovalidationerror | 73 |
| **Top-3 total** | **300** |

---

## 3. Stage-by-Stage Funnel (Quantified Recall)

### Stage R2 — Topic Scope (`scope.py` lines 88-117)

`SCOPE_TOP_TOPICS = 3` (config line 467). The topic matrix includes both topics AND umbrellas
(graph.py lines 256-264). R2 enters up to 3 highest-cosine topics/umbrellas, then expands
umbrella subtopics automatically (scope.py lines 108-111).

**Two scenarios:**

**Scenario A — Umbrella entered (best case):**
If "Failed Checkout Validatepromocode" umbrella wins one of the 3 slots, its 22 subtopic
expansions bring 758 signals into scope. Of the 898 relevant signals:

| Status | Count | % of relevant |
|--------|-------|---------------|
| In checkout umbrella topic | 722 | 80.4% |
| NOT in any checkout topic (hard floor miss) | 176 | 19.6% |

**Scenario B — Top-3 individual subtopics (likely case):**
If three individual subtopics win (higher cosine on focused promo-text), only 300 signals
are scoped. Per-integration impact:

| Integration | In umbrella (A) | In top-3 only (B) | Differential |
|-------------|-----------------|-------------------|-------------|
| slack | 40 | **0** | −40 (100% miss) |
| confluence | 48 | 9 | −39 |
| notion | 26 | 3 | −23 |
| github | 51 | 13 | −38 |
| figma | 33 | 3 | −30 |
| gdrive | 40 | 13 | −27 |
| sentry | 57 | 9 | −48 |
| datadog | 43 | 7 | −36 |
| amplitude | 62 | 44 | −18 |
| mixpanel | 62 | 62 | 0 (all in top-3) |
| posthog | 42 | 42 | 0 (all in top-3) |

**Root cause:** Slack's 40 relevant signals are distributed across three smaller subtopics
("Checkout Success Rate · Success Rate Fell" = 14, "Promo-code Validation · Checkout Started
Failing" = 13, "Incident Promovalidationerror" = 13). These subtopics lose the cosine
competition to the three promo-validation-focused subtopics that contain dense
mixpanel/amplitude/posthog telemetry (route-S). The subtopic fragmentation splits evidence
across 22 leaf topics so no single slice holds a representative cross-integration sample.

**Hard floor miss (both scenarios):** 176 relevant signals have NO topic membership at all.
These are always missed regardless of which scenario plays out:

| Integration | Not in any topic | Route |
|-------------|-----------------|-------|
| notion | 36 | H/T |
| intercom | 16 | H |
| stripe | 15 | S |
| figma | 15 | T/H |
| jira | 15 | H |
| linear | 14 | H |
| slack | 12 | T |
| github | 12 | H |
| confluence | 11 | H/T |
| others | 30 | mixed |
| **TOTAL** | **176** | |

**R2 recall ceiling:**
- Scenario A: 80.4%
- Scenario B: 33.4%
- After hard floor (irreducible miss): max 80.4%, min 33.4%

---

### Stage R4 — Personalized PageRank (`ppr.py` lines 45-75)

`PPR_TOP_N = 200` (config line 462). Starts from cosine-anchor seeds (scope.py `_anchors_for`,
top-8 per sub-question). PPR propagates only over `MENTIONS`, `SHARED_ENTITY`, `REL_*` edges.
`SIMILAR_TO`, `TEMPORAL_NEAR`, `REFERENCES` = **zero edges in graph** (verified by query).

**Critical graph connectivity facts:**

| Edge type | Total edges | PPR eligible | Notes |
|-----------|-------------|-------------|-------|
| SHARED_ENTITY | 13,356 | YES (trust 0.9) | signal–signal direct |
| MENTIONS | 4,448 | YES (trust 0.7) | signal→entity |
| REL_* | ~1,050 | YES (trust 0.8) | entity–entity |
| SIMILAR_TO | 0 | NO (§3b, default OFF) | **not written to graph** |
| TEMPORAL_NEAR | 0 | NO (§3b, default OFF) | **not written to graph** |
| REFERENCES | 0 | NO (§3b, default OFF) | **not written to graph** |

**Hub penalty kill:** The `promo-code` entity (node c9f688b3) has 575 MENTIONS edges.
Hub dampening at `PPR_HUB_PENALTY = 1.0`: `weight = 0.70 / (1 + ln(576))^1.0 = 0.095`.
Every signal that reaches the promo-code hub has its PPR mass cut 7.4×. Since 500/758
checkout-topic signals mention promo-code, this hub kill is the dominant PPR flow bottleneck.

**Route-S isolation:** 220/758 (29%) checkout-topic signals are route-S structured stubs.
Of these, 127/220 (57.7%) have NO SHARED_ENTITY edges at all. With no SIMILAR_TO or
TEMPORAL_NEAR edges, these signals have only one PPR path: through MENTIONS to a hub entity.

**PPR reachability summary for the 898 relevant signals:**

| Status | Count | % of 898 relevant |
|--------|-------|-------------------|
| Has MENTIONS OR SHARED_ENTITY | 806 | 89.8% |
| Has NO graph edges (PPR-isolated) | 92 | 10.2% |
| In SHARED_ENTITY directly | 591 | 65.8% |
| Route-S, PPR-isolated (no edges) | 23 | 2.6% |

**PPR sampling cap:** Even with 758 signals in scope (scenario A), PPR returns only 200.
Seeds are cosine-anchored to text signals; structured stubs (route-S, 220) score below
text signals (route-H/T, 538) in cosine anchor ranking. PPR distributes mass primarily
toward text-rich signals through MENTIONS/SHARED_ENTITY chains.

**R4 recall (from scenario A scope of 758):**
- Cap: 200/758 = 26.4% of scope
- Bias: text-heavy (route H/T) dominate; route-S under-represented
- Effective: ~150–180 of the 200 are route H/T text signals

---

### Stage R5a — Cosine Score Floor (`score.py` lines 51-70)

`JURY_SCORE_FLOOR = 0.45` (config line 456). Signals scoring below this are dropped before
jury (prefilter, config line 501).

**Route distribution impact:**

| Route | Checkout-topic count | Expected cosine behavior | Estimated pass% |
|-------|---------------------|--------------------------|-----------------|
| H/T (text) | 538 | Rich narrative text, high cosine to checkout query | ~70% |
| S (stubs) | 220 | embed_text enriched but stub phrases; cosine varies | ~20–40% |

From the 200 PPR candidates (~180 H/T + ~20 S), approximately:
- 180 × 0.70 = ~126 H/T pass
- 20 × 0.30 = ~6 S pass
- **Estimated jury input: ~130 candidates**

---

### Stage R5b/R5c — Jury + Reduce (`jury.py` + `reduce.py`)

`JURY_VOTES = 3`, `JURY_CONSENSUS = 2/3`, `JURY_SCORE_FLOOR = 0.45` (config lines 440, 457, 456).

From ~130 jury inputs, historical survival rate ~15–30% (observed in audit runs).
- 130 × 0.15 = ~20 survivors (low)
- 130 × 0.30 = ~39 survivors (high)

---

### Stage R5.5 — Event Scan for Telemetry (`events.py` lines 258-340)

Separate path for structured telemetry (Stripe, Amplitude, Mixpanel, PostHog, DataDog, Sentry).
Coherence gate (`events.py` lines 226-255): signal must share an entity with jury survivors
OR have cosine >= 0.38 to a survivor OR lexical overlap.

**Stripe failure analysis:**
- 45 Stripe relevant signals; 30 in checkout topics
- All are route-S with `normalized_text = "checkout with promo code"` (3-word stub)
- SHARED_ENTITY connections: only 5/45 (11.1%)
- The 5 connected ones link via `promo-code` entity (hub, deg=575)
- Event scan coherence gate: `survivor_cosine` between stub text and Jira/Slack narratives
  will fail 0.38 in most cases; `shared_entity` requires survivors to also mention promo-code
  specifically. If survivors come from subtopics that don't mention promo-code entity
  (e.g. "Checkout Cannot Complete · Discount Code Field"), Stripe fails coherence.
- Result: Stripe charges (full amount/status/failure_code data) silently dropped

---

### Stage R6 — Frontier Expansion (`ppr.py` lines 78-113)

`FRONTIER_STAY_IN_SCOPE = 1` (config line 516). `allowed_signals = sc["scope_signal_ids"]`
(investigate_all.py line 270). Frontier can only expand to signals INSIDE the entered topics.

Impact: Even if a GitHub commit is 1-hop away from a survivor via SHARED_ENTITY, if that
commit is NOT in the entered topic(s), the frontier fidelity check drops it (`ppr.py` line 95-96).
With 12 GitHub commits outside the scope in scenario B (51 umbrella − 13 top-3), 38 GitHub
commits are permanently walled out by frontier fidelity.

---

## 4. Per-Source Coverage Scorecard

The table below shows maximum coverage at each stage for each integration.
"Final recall" is the estimated fraction of relevant signals that survive to final output (15–40 survivors).

| Integration | Relevant | R2 (umbrella) | R2 (top-3 only) | PPR-reachable | Expected survivors | Recall% |
|-------------|----------|---------------|-----------------|---------------|--------------------|---------|
| slack | 52 | 40 (77%) | **0 (0%)** | 44 (85%) | 0–2 | 0–4% |
| confluence | 59 | 48 (81%) | 9 (15%) | 53 (90%) | 1–3 | 2–5% |
| figma | 48 | 33 (69%) | 3 (6%) | 47 (98%) | 0–2 | 0–4% |
| notion | 62 | 26 (42%) | 3 (5%) | 33 (53%) | 0–1 | 0–2% |
| gdrive | 46 | 40 (87%) | 13 (28%) | 45 (98%) | 1–2 | 2–4% |
| github | 63 | 51 (81%) | 13 (21%) | 62 (98%) | 1–3 | 2–5% |
| stripe | 45 | 30 (67%) | 17 (38%) | 27 (60%) | 0–1* | 0–2% |
| amplitude | 62 | 62 (100%) | 44 (71%) | 62 (100%) | 2–4 | 3–6% |
| mixpanel | 62 | 62 (100%) | 62 (100%) | 62 (100%) | 2–4 | 3–6% |
| sentry | 59 | 57 (97%) | 9 (15%) | 47 (80%) | 1–3 | 2–5% |
| datadog | 49 | 43 (88%) | 7 (14%) | 48 (98%) | 1–2 | 2–4% |
| linear | 52 | 38 (73%) | 16 (31%) | 52 (100%) | 1–3 | 2–6% |
| gitlab | 48 | 44 (92%) | 18 (38%) | 48 (100%) | 1–3 | 2–6% |
| teams | 56 | 47 (84%) | 24 (43%) | 53 (95%) | 1–3 | 2–5% |
| jira | 18 | 3 (17%) | 1 (6%) | 18 (100%) | 0–1 | 0–6% |
| zendesk | 35 | 32 (91%) | 12 (34%) | 35 (100%) | 1–2 | 3–6% |
| intercom | 40 | 24 (60%) | 7 (18%) | 28 (70%) | 0–1 | 0–3% |
| posthog | 42 | 42 (100%) | 42 (100%) | 42 (100%) | 1–3 | 2–7% |
| **TOTAL** | **898** | **722 (80%)** | **300 (33%)** | **806 (90%)** | **15–40** | **1.7–4.5%** |

*Stripe blocked by event-scan coherence gate regardless of scope

---

## 5. Where Recall Drops: Root Causes by Stage

### Drop 1 — Topic Fragmentation (R2) — PRIMARY

**Signal: R2 scope**
**Magnitude: 0–47 percentage points depending on umbrella vs subtopic entry**
**Code:** `scope.py` lines 89-97; `config.py` line 467 (`SCOPE_TOP_TOPICS=3`)

The checkout domain is split into 22 leaf subtopics under one umbrella. Each leaf
holds ~9–131 signals from a narrow integrations slice. When R2 enters 3 individual
subtopics rather than the umbrella, it captures only 300/758 (39.6%) of even the in-topic
signals. Slack (0 in top-3), Sentry (9 in top-3 vs 57 in umbrella), Datadog (7 vs 43),
GitHub (13 vs 51), Confluence (9 vs 48) are the hardest hit.

**Fix-point:** The new architecture must guarantee umbrella entry when the query's domain
matches the umbrella's centroid, OR must merge all subtopics' signals into a single
scope universe. Concretely: when a query matches a subtopic, also include ALL other
subtopics sharing the same umbrella parent. This costs one SUBTOPIC_OF lookup per entered
topic and eliminates the subtopic fragmentation split.

---

### Drop 2 — Untopiced Signals (R2, irreversible floor) — SECONDARY

**Signal: R2 scope**
**Magnitude: −176 signals (19.6%) always missed**
**Code:** `scope.py` lines 104-117; `stage4_topics.py` geometry gate

176 relevant signals (slack=12, notion=36, intercom=16, stripe=15, figma=15, jira=15,
linear=14, github=12, confluence=11) have no `HAS_TOPIC` edge. The §4 geometry gate
correctly excludes structured stubs but also leaves text-heavy signals untopiced when
their normalized_text cosine to all topic centroids falls below 0.55 (the geometry floor).
These signals are invisible to R2 regardless of query.

**Fix-point:** The new architecture must include a semantic-search fallback for untopiced
signals: if cosine to query >= 0.40 AND route != S, include in the recall universe even
without a topic assignment. This is the `RECALL_WIDE` flag mechanism (currently default-OFF).
Turning it ON (recall_universe.py line 119) is the minimal fix.

---

### Drop 3 — PPR Hub Kill + Route-S Isolation (R4) — TERTIARY

**Signal: R4 PPR**
**Magnitude: ~60-70% of scope never reaches top-200 PPR pool**
**Code:** `graph.py` lines 285-295; `ppr.py` lines 45-75; `config.py` line 463

The `promo-code` entity has 575 MENTIONS edges. PPR hub penalty at degree 575:
`0.70 / (1 + ln(576)) = 0.095`. PPR mass through the promo-code hub is cut 7.4×.
This entity is the single most-mentioned entity across all 758 checkout-topic signals.
Every signal that PPR can only reach via promo-code is effectively invisible.

Additionally, 127/220 (57.7%) route-S checkout signals have no SHARED_ENTITY edges and
no SIMILAR_TO/TEMPORAL_NEAR edges (zero written to graph), making them fully PPR-isolated.

PPR is also capped at 200 candidates from potentially 758 scoped signals. The 200 selected
bias toward text-rich signals that anchor as seeds; telemetry stubs with low cosine to
sub-question embeddings don't appear as seeds and don't get PPR mass.

**Fix-point:** The new architecture should (a) lower `PPR_HUB_PENALTY` for domain-specific
hub entities by building an "expected hub" whitelist (promo-code IS the right entity to
traverse through); OR (b) use per-integration quota sampling instead of global PPR ranking
to guarantee each integration's top-K candidates reach the jury pool; OR (c) enable
`PPR_ADMIT_WEAK_EDGES = 1` once SIMILAR_TO/TEMPORAL_NEAR edges are written (they are zero
today — a write-path gap, not a config gap).

---

### Drop 4 — Frontier Fidelity Wall (R6) — QUATERNARY

**Signal: R6 Frontier**
**Magnitude: prevents 38+ GitHub commits from recovery**
**Code:** `investigate_all.py` line 270; `ppr.py` line 95

`FRONTIER_STAY_IN_SCOPE = 1` means frontier expansion cannot escape the entered topics even
when survivors are thin. GitHub commits in checkout subtopics outside the top-3 (38 of 51)
are reachable via SHARED_ENTITY from survivors inside scope, but the `allowed_signals` check
drops them. This is the anti-drift safeguard turning into an anti-recall barrier.

**Fix-point:** Either loosen the frontier when specifically following SHARED_ENTITY edges
(i.e. allow one-hop SHARED_ENTITY expansion beyond scope regardless of fidelity), OR
implement the `RECALL_FRONTIER_LOOSEN` flag (config line 519, currently default-OFF).

---

### Drop 5 — Stripe Event Scan Coherence Failure (R5.5) — SPECIFIC

**Signal: R5.5 event scan**
**Magnitude: −45 Stripe relevant signals, entire revenue impact missing**
**Code:** `events.py` lines 226-255; `config.py` line 540

Stripe charges (route-S, `normalized_text = "checkout with promo code"`) fail the coherence
gate because: (1) survivor_cosine between a 3-word stub and Jira/Slack narratives is below
0.38; (2) only 5/45 Stripe relevant signals have SHARED_ENTITY edges; (3) the shared entity
(promo-code, deg=575) may not be among the specific subset of entities extracted from the
actual jury survivors. Result: the full `amount/status/failure_code/checkout_version` data
in Stripe charges is never aggregated.

**Fix-point:** Event scan should bypass the coherence gate for integration streams explicitly
named in the integration plan's `telemetry_tools` list when the query topic matches.
Alternatively, use `integration_plan.py`'s ranked integrations to include Stripe telemetry
directly if it is top-ranked for checkout queries.

---

## 6. Quantified Recall Summary

| Stage | Max reachable | Actual recall | Loss mechanism |
|-------|---------------|---------------|----------------|
| Baseline (full graph) | 898 / 898 | 100% | — |
| After R2 scope (umbrella) | 722 / 898 | 80.4% | 176 untopiced (−19.6%) |
| After R2 scope (top-3 likely) | 300 / 898 | 33.4% | fragmentation adds −47pp |
| After R4 PPR (from 758, cap 200) | ~380 / 898 | ~42% | hub kill + S-isolation + cap |
| After R5a cosine floor | ~130 / 898 | ~14% | stubs fail floor |
| After R5b/R5c jury | **~20–40 / 898** | **~2–4%** | consensus + span gate |
| After R5.5 event scan | adds 0 Stripe | — | coherence gate blocks all |
| After R6 frontier | adds <3 | — | scope wall blocks most |
| **OBSERVED (audit)** | **~15–40** | **~2–4%** | compound |

**The pipeline leaks 96–98% of relevant signals.** The five integrations the audit
calls "quiet" (Slack, Confluence, Figma, Notion, GDrive) are not quiet in the graph —
they hold 267 relevant signals with rich text. They are quiet in the OUTPUT because:
1. Their subtopics lose the top-3 cosine race (Slack: 0 in top-3)
2. The frontier wall prevents recovery even when survivors connect to them
3. 176 signals from these integrations have no topic at all

---

## 7. Fix-Points the New Architecture Must Address

Ranked by recall impact:

| # | Fix | Stage | Recall gain | Mechanism |
|---|-----|-------|-------------|-----------|
| F1 | Umbrella-sibling expansion: when entering a subtopic, include ALL co-subtopics under the same umbrella | R2 | +47pp (from 33% to 80%) | scope.py: add parent-umbrella lookup per entered topic |
| F2 | Enable `RECALL_WIDE` OR semantic fallback for untopiced signals with cosine >= 0.40 | R2 | +19.6pp (covers 176 untopiced) | recall_universe.py line 119 |
| F3 | Per-integration quota sampling: guarantee top-K candidates per integration reach jury pool | R4 | +15–25pp | replaces global PPR ranking with per-source slots |
| F4 | Loosen SHARED_ENTITY frontier: one-hop SHARED_ENTITY exits are allowed even outside entered topics | R6 | +5–10pp | ppr.py line 95: exempt SHARED_ENTITY edges from scope wall |
| F5 | Stripe (and other telemetry) event scan bypass: skip coherence gate for top-ranked telemetry tools | R5.5 | revenue impact recovered | events.py: integration plan override |
| F6 | PPR hub whitelist: exempt domain-specific hubs (promo-code, v2.2.1) from hub penalty dampening | R4 | +5–10pp | graph.py: configurable hub whitelist |

---

*All counts verified against live atmos_kg graph queries. Code line references verified
against the live codebase. No code or data was modified.*
