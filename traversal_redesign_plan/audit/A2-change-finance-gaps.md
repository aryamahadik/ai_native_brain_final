# A2 — Change-History Under-Reach and Stripe Revenue Omission

**Agent:** A2-change-finance-gaps  
**Date:** 2026-06-06  
**Reference:** `00_pipeline_map.md` stages R2, R3, R4, R5.5, R5c

---

## Executive summary

Two independent failures produce two distinct audit findings from the same root area.

1. **GitHub change-history under-reach (3 of 51 promo-code commits surfaced):** The 3 that surfaced are the only GitHub commits that mention the low-degree entity `post-v2.2.1v` (degree=13, hub-penalty 3.5×). The other 48 reach the PPR graph only through `promo-code` (degree=575, hub-penalty 7.35×), so their edge weight to the Jira/Zendesk anchors is too small to survive the 200-node PPR pool cap. The §3b weak edges (SIMILAR\_TO, TEMPORAL\_NEAR, REFERENCES) that would provide alternative paths are **not built at all** (0 edges of those types exist in `atmos_kg`).

2. **Stripe revenue impact omitted ($2,202.63 at risk, 71% failure rate on v2.2.1):** `events.py::_record()` extracts `name / actor / version / promo / error / outcome` — it never reads `amount`, `amount_captured`, or `currency`. The event-scan output therefore contains zero financial figures, and `evidence_lines()` emits only event/failure counts to the synthesizer.

---

## Part 1 — GitHub change-history under-reach

### 1.1 Data in the graph (confirmed with queries)

| Metric | Count | Source |
|--------|-------|--------|
| GitHub commits in `signal_clean` | 50 | `SELECT count(*) WHERE integration='github' AND stream='commits'` |
| GitHub commit signal nodes in `kg_nodes` | 204 | H-route splits body+header, creating multiple nodes per commit |
| GitHub commit nodes in **checkout umbrella** subtopics (scope-eligible) | **51** | `HAS_TOPIC` edges into `366bd011` umbrella or its 22 subtopics |
| GitHub commits mentioning **`post-v2.2.1v`** entity (degree=13) | **3** | `MENTIONS` → `2ffe0372-c464-4e39-8b4e-ef22b6e4ebc5` |
| GitHub commits mentioning **`promo-code`** entity (degree=575) | 48 | `MENTIONS` → `c9f688b3-6f6d-4eaa-80c8-81fc0625adaf` |
| REFERENCES edges in KG | **0** | All edge types confirmed; §3b never built |
| SIMILAR\_TO edges in KG | **0** | Same |
| TEMPORAL\_NEAR edges in KG | **0** | Same |

The 51 commits are **in scope** (they live in checkout subtopics so `scope_signals` would include them if the checkout umbrella is entered). The problem is PPR ranking, not scoping.

### 1.2 PPR reachability — the hub-penalty mechanism

PPR-eligible edge types (graph.py:29-34): `MENTIONS`, `SHARED\_ENTITY`, `REL_*`. Edge weight = trust / (1 + ln(degree))^hub_penalty.

```
Hub-penalty calculation (config.py:463, PPR_HUB_PENALTY=1.0):
  promo-code entity (degree=575): hub_factor = 1 + ln(575) = 7.35
    → effective MENTIONS weight = 0.7 / 7.35 = 0.095
  post-v2.2.1v entity (degree=13):  hub_factor = 1 + ln(13)  = 3.56
    → effective MENTIONS weight = 0.7 / 3.56 = 0.197

Two-hop PPR path from Jira anchor → entity → GitHub commit:
  via promo-code:  0.095 × 0.095 = 0.009  (9× lower than via v2.2.1)
  via post-v2.2.1v: 0.197 × 0.197 = 0.039
```

With `PPR_TOP_N=200` and 758 scope signals competing for those slots, 48 GitHub commits whose only bridge is `promo-code` end up below the cutoff. The 3 that also mention `post-v2.2.1v` have a 4× stronger two-hop path and clear the 200-node cap.

Direct cross-integration SHARED\_ENTITY bridges (signal-to-signal, trust=0.9) are also sparse:

| Direction | Count |
|-----------|-------|
| Jira → promo-GitHub SHARED\_ENTITY | 9 |
| Zendesk → promo-GitHub SHARED\_ENTITY | 31 |
| GitHub promo → Jira SHARED\_ENTITY | 3 |

These 40 direct edges exist but they connect specific node pairs, not the full 48-commit set.

### 1.3 Code locations

| Stage | File | Line(s) | What blocks the commits |
|-------|------|---------|------------------------|
| PPR graph construction | `brain/read/graph.py` | 29-34 | `_PPR_EDGE_OK` admits only MENTIONS/SHARED\_ENTITY/REL\_*; §3b types excluded because `PPR_ADMIT_WEAK_EDGES=0` |
| §3b weak-edge admission flag | `brain/config.py` | 686 | `PPR_ADMIT_WEAK_EDGES = 0 (default)` |
| Scope → PPR pool cap | `brain/read/ppr.py` | 50-67 | `PPR_TOP_N=200`; high-degree hub suppresses commit scores |
| Frontier fidelity | `brain/read/ppr.py` | 95-96; `investigate_all.py` 269-270 | `allowed_signals = scope_signal_ids` blocks expanding into commits even if frontier waves fire |
| Hub penalty weight | `brain/read/graph.py` | `_build_ppr_graph()` | `(1+ln(deg))^PPR_HUB_PENALTY` divides all edge weights |
| §3b not built | `atmos_kg` write path | (kg_edges table) | 0 REFERENCES, 0 SIMILAR\_TO, 0 TEMPORAL\_NEAR edges present |

### 1.4 Quantified impact

- **48 of 51** scope-eligible GitHub promo-code commits are invisible to the investigation.
- The root-cause narrative misses the entire change-history dimension ("which commit introduced the regression?"). The `v2.2.1v refactor promo validation at checkout` commits (`d2888287`, `211daa5d`) that directly name the responsible code change never surface.
- The git timeline is reconstructed from 3 signals vs the available 51 (5.9% coverage).

### 1.5 Fix-point for the new architecture

The redesign must address three independent sub-problems:

**Fix A: Build §3b edges (SIMILAR\_TO, TEMPORAL\_NEAR, REFERENCES).** These provide cosine-based and time-based bridges between GitHub commits and Jira/Zendesk tickets that share meaning or temporal proximity even without shared entities. With these edges present, PPR from Jira anchors reaches the full commit cluster. `PPR_ADMIT_WEAK_EDGES=1` then switches them on. Fix is in the write-path stage3 / the KG schema — outside read-path but prerequisite for full fix.

**Fix B: AI-planned integration seeding.** The integration plan (R3.2) correctly identifies GitHub as a `change_tools` target for a deploy/regression query, but its output is advisory only — it does not re-seed PPR from GitHub-specific anchors (`integration_plan.py:167`). The new architecture should let the AI instruct ML to run a dedicated PPR wave seeded from GitHub's highest-cosine signals for the sub-question "what recently changed?", in addition to the cross-integration PPR wave.

**Fix C: Cosine direct-pull for underrepresented integrations.** `recall_universe.py::_lens_text()` (`RECALL_WIDE=0`, off by default) already implements a global cosine kNN that would surface the 48 commits (they score well on checkout/promo semantics). Enabling `RECALL_WIDE=1` (or building the equivalent directly into the new traversal) adds them to the jury pool cost-free. The reduce gate still filters for consensus+span, so false positives can't survive.

---

## Part 2 — Stripe revenue impact omitted

### 2.1 Data in the graph (confirmed with queries)

| Metric | Count | Source |
|--------|-------|--------|
| Stripe charges in `signal_clean` | 70 | `integration='stripe' AND stream='charges'` |
| Stripe charge KG nodes | 70 | All written to `kg_nodes` |
| Stripe charges with topic | 70 | All 70 have `HAS_TOPIC` edges |
| Charges on v2.2.1 | 24 | `metadata.checkout_version` LIKE `'%2.2.1%'` |
| Charges FAILED on v2.2.1 | **17** | `failure_code IS NOT NULL AND version=v2.2.1` |
| Failure rate on v2.2.1 | **71%** | 17/24 |
| Total failed revenue (all 17 charges) | **$2,202.63** | sum(`amount`)/100 |
| Average failed charge | **$129.57** | |
| Succeeded revenue on v2.2.0 (baseline) | $4,612.62 | 46 charges × avg $100 |

### 2.2 Root cause 1 — missing field extraction in `events.py`

`events.py::_record()` (lines 107-127) defines exactly which fields are pulled from `structured_fields`:

```python
_EVENT_NAME_KEYS = ["event_type", "action", "name", ...]
_ACTOR_KEYS      = ["user_id", "distinct_id", ...]
_VERSION_KEYS    = ["checkout_version", "app_version", ...]
_PROMO_KEYS      = ["promo_code", "coupon", ...]
_ERROR_KEYS      = ["error", "failure_message", "failure_code", ...]
_STATUS_KEYS     = ["status", "state", "outcome", ...]
```

There is no `_AMOUNT_KEYS`, `_REVENUE_KEYS`, or `_CURRENCY_KEYS` list. The `amount`, `amount_captured`, `amount_refunded`, and `currency` fields present in every Stripe charge record are **silently discarded**. The output `evidence_lines()` therefore emits only:

```
E1: 17 failed, 7 succeeded, 0 neutral.   (events.py:379)
E2: version v2.2.1V: 24 tagged, 17 failed (70.8% of all tagged).  (events.py:384)
```

No dollar amount is ever computed or passed to R8/R10. The synthesizer has no source material from which to write "revenue at risk" because the grounding requires citing an E-ref, and no E-ref contains financial data.

**Code location:** `brain/read/events.py` lines 14-25 (key lists), line 107-127 (`_record()`), lines 371-396 (`evidence_lines()`).

### 2.3 Root cause 2 — coherence gate edge sparsity

Even if `_record()` were fixed, Stripe charges face a second barrier: the coherence gate in `events.py::_passes_coherence_gate()` (line 226). The gate requires one of:

| Test | Stripe charges — outcome |
|------|--------------------------|
| `_max_survivor_cosine >= 0.38` | Uncertain: embed_text is a field-template string ("stripe charges. failed, v2.2.1V, 5084, 0, …") vs narrative Jira survivor text. Likely low cosine. |
| `_shares_entity(survivor_entities)` | 24 charges mention `promo-code` entity; if `promo-code` is in `survivor_entities` (it will be if Jira survivors mention it), this PASSES. |
| lexical overlap | `_event_text_blob()` includes embed_text; "checkout" token likely present → passes. |
| `survivor_integration` | Stripe is not in `survivor_integrations` (Jira/Zendesk dominate survivors). |

So the coherence gate is **borderline** — charges mentioning `promo-code` may pass via the `shared_entity` path, but:

- The `_shares_entity` path depends on `promo-code` being in `survivor_entities`, which requires Jira survivors to mention that entity. If the PPR pool is dominated by signals that mention `checkout-service` or `v2.2.1` instead of `promo-code`, the entity set may miss it.
- The survivor\_cosine path is likely to fail for the field-template embed\_text (no natural-language overlap with narrative survivors).

Stripe charges have only 5 SHARED\_ENTITY edges to other integrations (2 to Jira, 1 each to Notion/Teams/Intercom) — sparse enough that the "survivor\_integration" path never fires.

**Code location:** `brain/read/events.py` lines 226-255 (`_passes_coherence_gate()`), lines 233, 241-243 (coherence sub-checks).

### 2.4 Root cause 3 — even if scan returns results, synthesizer has no revenue facts

`investigate.py::build_evidence_pack()` (lines 81-93) converts `evidence_lines()` output into E-refs. Since `evidence_lines()` has no revenue data (Root cause 1), the E-refs passed to Mistral-Medium at R8/R10 contain no financial amounts. The model cannot cite a revenue figure it was never shown.

**Code location:** `brain/read/investigate.py` lines 81-93, `brain/read/events.py` lines 371-396.

### 2.5 Fix-point for the new architecture

**Fix D: Add financial field extraction to `events.py::_record()`.** Add `_AMOUNT_KEYS = ["amount", "charge_amount", "total", "revenue"]` and `_CURRENCY_KEYS = ["currency"]`. Extract `amount_cents` and derive `amount_dollars = amount_cents / 100` for known cent-denominated currencies (Stripe uses cents for USD). Add `amount_captured` (what was actually collected). Update `_table()` or add a new `_revenue_table()` that sums amounts by outcome/version.

**Fix E: Add revenue aggregation to `evidence_lines()`.** After the event/version breakdown, emit:

```
E_n: Total revenue at risk (failed charges): $X,XXX.XX across Y distinct charges.
E_n+1: Version v2.2.1: $X,XXX.XX failed (Z charges, AA% failure rate).
```

These become citable E-refs for R10 synthesis.

**Fix F: Widen the Stripe coherence gate via the integration plan.** When `stripe` appears in the integration plan's top-5 (it will for checkout/payment queries via `_INTENT_RULES` line 24 in `integration_plan.py`), the coherence gate's `priority_integration` path (`events.py:243`) already provides a path — but only if lexical overlap is confirmed. Ensure the focus\_terms passed to `scan()` include "charge", "failed", "v2.2.1" so the lexical gate fires reliably.

---

## Combined gap impact

| Gap | Signals missed | Business data hidden |
|-----|----------------|----------------------|
| GitHub: 48/51 promo-code commits | 48 commit nodes | Which exact code change caused the regression |
| Stripe: revenue amounts not extracted | 17 failed charges | $2,202.63 failed revenue; 71% failure rate on v2.2.1 |

---

## Fix priority and scope

| Fix | Location | Risk | Scope |
|-----|----------|------|-------|
| D: Add `_AMOUNT_KEYS` to `events.py::_record()` | `brain/read/events.py:107-127` | Low — additive field extraction | Read-path only |
| E: Add revenue summary to `evidence_lines()` | `brain/read/events.py:371-396` | Low — additive text lines | Read-path only |
| F: Widen Stripe coherence focus terms | `brain/read/investigate_all.py:326` | Low — adds integration focus | Read-path only |
| B: AI-planned integration seeding for GitHub | New traversal design | Medium — new PPR wave | Architecture redesign |
| C: Enable `RECALL_WIDE=1` (or equivalent in new arch) | `brain/config.py:662` + `recall_universe.py` | Low — already implemented, flag-off | Read-path flag |
| A: Build §3b edges (SIMILAR\_TO, TEMPORAL\_NEAR) | Write-path stage3 | High — KG schema | Write-path build |

Fixes D, E, F are surgical read-path changes that can be applied immediately in the new architecture without touching the write path or the graph. Fix C (RECALL\_WIDE) is a flag flip that enables existing code. Fix B belongs in the new traversal design. Fix A requires rebuilding the write pipeline.

---

*All graph counts verified with read-only SQL queries against `atmos_kg`. All code references verified against live files. No code was modified.*
