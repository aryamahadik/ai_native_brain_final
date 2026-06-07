# T1-eval-strategy.md — Comprehensive Test + Eval Strategy for the Redesigned Read Path

**Agent:** T1-eval-strategy  
**Date:** 2026-06-06  
**Source files studied:** `brain/read/eval_harness.py` · `brain/read/golden_baseline.json` ·
`traversal_redesign_plan/00_pipeline_map.md` · all research docs (R1–R5) · all codebase docs
(C1–C4) · live graph queries over `atmos_kg`

---

## 0. What This Document Covers

The redesign replaces the current static-scope PPR pipeline with a dynamic
**AI-plans → ML-executes → AI-cites** architecture. Testing must verify three separate
properties simultaneously:

1. **Recall gains** — the new traversal actually surfaces the signals the current system
   misses (Slack/Confluence/Figma/Notion/GDrive/GitHub — 259 signals confirmed missing in
   audit; Stripe revenue data; 51 GitHub commits).
2. **Grounding integrity** — the AI never selects or invents nodes/edges; every node in
   the final answer was placed there by a deterministic ML step (cosine / PPR / graph
   algorithm), not by LLM generation.
3. **Regression safety** — the changes do not degrade the queries the current system
   already answers correctly.

The existing harness (`eval_harness.py`) is a determinism + regression guard only. It does
NOT measure recall, grounding, or root-cause accuracy. This plan specifies what to add.

---

## 1. Metric Suite

### 1.1 Retrieval Recall Metrics

These measure whether the right signals were pulled into the survivor pool.

| Metric | Definition | Target | Measurement |
|--------|-----------|--------|-------------|
| **Recall@K (integration-aware)** | For a given golden query, fraction of gold-labelled signal_ids that appear in the top-K survivors. K=50, K=100. Broken out per integration (Slack recall@50, GitHub recall@50, Stripe recall@50, etc.). | Slack/Confluence/Figma/Notion/GDrive each ≥ 0.5 recall@50 (vs ~0.0 baseline). GitHub ≥ 0.25 recall@50 for promo-code commits (vs ~0.06 baseline). | Gold sets defined in §2. Compare `survivor_node_ids` set vs gold set per integration. |
| **Subgraph coverage** | Of the signals within the relevant umbrella topic (e.g. "Failed Checkout Validatepromocode", 758 members), what fraction land in the survivor set? | ≥ 0.10 of the 758 (≥ 76) across all integrations. | Topic member-list from `kg_nodes.member_count`; compare vs `survivor_node_ids`. |
| **Integration diversity** | Number of distinct integrations represented in the final survivor set (≥1 survivor from that integration). | ≥ 5 integrations for checkout query (vs ~3 baseline: Jira, Zendesk, Sentry). | Count `DISTINCT integration` over survivor signal_ids joined to `signal_clean`. |
| **Entity anchor recall** | Fraction of gold entities (`promo-code`, `v2.2.0`, `checkout_failed`, `discount code field`) that appear as entity nodes in the PCST subgraph. | ≥ 0.75. | Gold entity labels from §2; check `kg_nodes.label` in subgraph node set. |
| **PPR mass by integration** | After PPR runs, what fraction of total PPR probability mass lands on each integration's signal nodes? | GitHub ≥ 0.05, Slack ≥ 0.03, Confluence ≥ 0.03 for checkout query. | Instrument `ppr.py:ppr_recall()` to log per-integration mass sums. |

### 1.2 Claim Grounding / Entailment Metrics

These verify the "no hallucination" property: every AI claim is entailed by a retrieved
evidence node.

| Metric | Definition | Target | Measurement |
|--------|-----------|--------|-------------|
| **Claim-entailment rate (CER)** | For each sentence in the `evidence_chain`, check MiniCheck-FT5 entailment vs the cited node's `normalized_text`. Report fraction with `score ≥ 0.5`. | CER ≥ 0.70 (vs 23% baseline). New metric: also split into narrative-claim CER vs telemetry-aggregate CER separately. | Run `minicheck.score(docs=[node_text], claims=[chain_sentence])` offline on saved `evidence_chain` output. |
| **Citation precision** | For each F# / E# citation in the narrative, does the cited node_id actually exist in the survivor set and does its text contain the claimed content? | 100% (hard constraint — no phantom citations). | Check `node_id in survivor_node_ids` AND `evidence_span in normalized_text` for every citation. |
| **Root-cause entailment** | Does the primary root-cause sentence pass MiniCheck-FT5 against the full set of cited F# premises concatenated? | Score ≥ 0.50 (vs current 23%). | Run MiniCheck on (concatenated F1..Fn text, root_cause sentence). |
| **Causal language gate** | Count sentences in the narrative containing strong causal language ("caused", "led to", "triggered", "resulted in") that are NOT flagged as hypotheses. | 0 such sentences (all causal claims must be in the "hypothesis" frame). | Regex scan + MiniCheck check on each causal sentence. Hard fail if uncited causal claim. |
| **Span grounding rate** | Fraction of jury-voted nodes where the winning evidence_span is a verified substring of `normalized_text` (≥3 chars, whitespace-normalized). | ≥ 0.95 (current harness already checks this in jury.py but doesn't report it as a metric). | Aggregate the `span_grounded` field from `reduce.py` output across all survivors. |

### 1.3 Root-Cause Accuracy Metrics

These require a human-verified ground truth for the golden incident set.

| Metric | Definition | Target | Measurement |
|--------|-----------|--------|-------------|
| **Root-cause correctness (RCC)** | Does the primary hypothesis text correctly identify (a) the mechanism (promo validation refactor), (b) the trigger event (v2.2.0 deploy), and (c) the affected path (checkout flow)? Binary pass/fail per golden query. | Pass on all 3 canonical golden queries. | Human label + keyword match: primary_hypothesis must contain `v2.2` AND (`promo` OR `PromoValidation`) AND (`checkout` OR `validation`). |
| **Hypothesis ranking accuracy** | Is the correct root cause ranked as H1 (primary)? | H1 = promo validation change on checkout golden queries. | Check `hypotheses[0].assessment == "likely"` AND `hypotheses[0].text` passes RCC keyword check. |
| **Ruled-out accuracy** | Are unrelated hypotheses correctly assessed as `ruled_out`? | Shipping/inventory hypotheses ruled_out for checkout query. | Check hypothesis texts containing `shipping`/`inventory` have `assessment == "ruled_out"`. |
| **Causal path faithfulness** | Does the `evidence_chain` contain at least one node from each of: (a) a change/deploy integration (GitHub), (b) an error-reporting integration (Sentry), (c) a customer-facing integration (Zendesk/Intercom), (d) a telemetry integration (Stripe/Amplitude)? | All 4 categories present in evidence_chain for checkout query. | Check integration field of evidence_chain node_ids joined to `signal_clean`. |

### 1.4 "ML-Traversed, AI-Only-Planned+Cited" Integrity Metrics

These verify the core architectural property of the redesign: the AI plans and cites but
does NOT hallucinate graph selections.

| Metric | Definition | Target | Measurement |
|--------|-----------|--------|-------------|
| **Plan-vs-execute fidelity** | Every integration the AI plans to explore (from planner output) was actually explored by ML (measured by whether ≥1 candidate was scored from that integration). | 100% of planned integrations have ≥1 scored candidate. | Cross-reference planner output integration list vs per-integration candidate counts from PPR/score stage. |
| **ML-only node selection** | All survivor_node_ids must be traceable to a deterministic ML step (PPR score, cosine score, or graph neighbor) — NOT introduced by an LLM text-generation step. | 0 nodes in survivors that are not in the PPR candidate pool before jury runs. | Assert `all(n in ppr_pool_ids for n in survivor_node_ids)` at test time. |
| **Agent hallucination rate** | Fraction of `extra_node_ids` returned by R8.5 agent that do NOT exist in `kg_nodes`. | 0% (the agent already validates, but test confirms). | Check `all(n in kg_nodes_all for n in agent_extra_node_ids)`. |
| **Traversal determinism** | Running the exact same query twice produces: same planned integrations, same PPR-pool size (±10%), same survivor count (within 2× ratio). Prose wording may vary (known Mistral variance). | Hard: same planned integrations, same route/no_evidence/confidence-band. Soft: node-set Jaccard ≥ 0.5. | Extend `eval_harness.py` `signature()` to include `planned_integrations` list; compare across 2 runs. |

### 1.5 Latency Metrics

| Metric | Target | Measurement |
|--------|--------|-------------|
| **Total wall-clock (P50)** | ≤ 60s (current baseline ~45-60s; redesign adds planning step, must not regress) | Time from query submission to first complete result dict. |
| **Planning step latency** | ≤ 5s for the new AI planner call (Mistral-Small, ~400 tok output) | Instrument new planner module. |
| **ML traversal latency** | ≤ 3s for PPR + score step (currently well under 1s; new broad-seed approach adds pass; benchmark) | Instrument `ppr.py`. |
| **Jury wall-clock** | ≤ 15s (current ~12s measured; no regression) | From jury start to reduce complete. |
| **Latency breakdown** | Per-stage timing logged to `investigation_result["latency_breakdown"]` | Add `time.perf_counter()` wrappers at each stage boundary in `investigate_all.py`. |

---

## 2. Golden Test Cases

### 2.0 Ground-Truth Methodology

For each golden case, we define:
- **Query** — the input string
- **Gold signals** — signal_ids (or integration+text patterns) that MUST appear in survivors
- **Gold integrations** — integrations that MUST be represented in survivors
- **Gold entities** — entity labels that must appear in the subgraph
- **Gold root-cause keywords** — for RCC check
- **Negative signals** — signals that must NOT appear in survivors (sanity check)

Gold signals were verified against live `atmos_kg` queries above.

---

### 2.1 TC-1: "Why are checkouts dropping?" (the canonical case)

**Purpose:** End-to-end coverage of the documented under-reach (G1–G3, G5–G8).

**Gold integrations (must each have ≥1 survivor):**
`github`, `slack`, `confluence`, `sentry`, `stripe`, `zendesk`, `jira`

**Gold signal patterns (verified in atmos_kg):**
| Integration | Pattern | Count in DB |
|-------------|---------|-------------|
| github | `promo%` OR `checkout%` | 63 |
| slack | `checkout%` | 52 |
| confluence | `checkout%` OR `promo%` | 59 |
| sentry | already surfaces | in baseline |
| stripe | `checkout with promo code` | ≥5 verified |
| figma | `promovalidationerror%` | ≥5 verified |

**Gold entities:** `promo-code` (source_count=1137), `v2.2.0` (797), `checkout_failed` (208),
`discount code field` (138)

**Gold root-cause keywords:** `["promo", "PromoValidation", "v2.2", "checkout", "validation"]`
— primary_hypothesis must match ≥3 of 5.

**Minimum recall targets:**
- GitHub recall@100: ≥ 0.15 (≥9 of 63 GitHub promo/checkout signals; vs ~3 baseline)
- Slack recall@100: ≥ 0.20 (≥10 of 52; vs ~0 baseline)
- Confluence recall@100: ≥ 0.15 (vs ~0 baseline)
- Stripe: ≥1 charge signal in survivors

**Negative checks:** Signals about `shipping delay`, `inventory sync`, `dtf transfer` must NOT
be the primary hypothesis (may appear as ruled-out evidence).

---

### 2.2 TC-2: "What recent deploy could have caused checkout failures?"

**Purpose:** Change-history recovery — the 51 GitHub commit under-reach (G2).

**Gold integrations:** `github`, `gitlab`, `sentry`

**Gold signal patterns:**
| Integration | Pattern |
|-------------|---------|
| github | `v2.2.1v: refactor promo validation at checkout` (signal_ids: `d2888287`, `211daa5d`) |
| github | `checkout regression — promo validation broken in v2.2.1v` (signal_id: `6f7e697a`) |
| github | `promo eligibility check throwing 500 at checkout` |

**Minimum recall targets:**
- GitHub recall@100: ≥ 0.25 (≥13 of 51 promo-code commit signals; vs 3/51 = 0.06 baseline)
- Subgraph must contain at least one signal with `deploy` or `refactor` in normalized_text

**Gold entities:** `v2.2.0`, `promo-code`

**Root-cause check:** primary_hypothesis must mention deploy/commit/refactor + v2.2.

---

### 2.3 TC-3: "Who is impacted by the checkout issue and how many users?"

**Purpose:** Impact quantification — Stripe revenue + Zendesk/Intercom customer counts.

**Gold integrations:** `stripe`, `zendesk`, `intercom`, `amplitude`

**Telemetry check:** `event_scan` result must be non-None and contain:
- `version_breakdown` with a `v2.2.0` or `v2.2.1` key
- `fail_count > 0` from Stripe charges

**Gold signal patterns:**
| Integration | What |
|-------------|------|
| stripe | `checkout with promo code` (status=failed) |
| zendesk | customer ticket with checkout complaint |
| amplitude | checkout event counts |

**Root-cause check:** final narrative must mention a numeric count or percentage tied to
a cited E# telemetry reference.

---

### 2.4 TC-4: "Why is print quality degrading?" (second domain — anti-overfitting)

**Purpose:** Verifies the redesign is domain-agnostic, not hardcoded to the checkout incident.
Tests a completely different umbrella topic: "Print Quality Degraded · Glitter Transfer Cracking"
(496 members, second largest umbrella).

**Gold integrations (measured above):** `github`, `gitlab`, `slack`, `linear`, `confluence`
(all have DTF/print/transfer/glitter signals confirmed in DB).

**Gold signal patterns:**
| Integration | Pattern |
|-------------|---------|
| github | `dtf%` OR `transfer%` OR `print quality%` |
| slack | `dtf%` OR `glitter%` |
| confluence | `dtf%` OR `print quality%` |

**Gold entities:** `dtf transfer` (source_count=205), `print quality` (240)

**Root-cause check:** primary_hypothesis mentions `dtf` OR `transfer` OR `glitter` OR `print`.

**Anti-hardcoding check:** Confirms the planner did NOT use any checkout-domain keywords in
its traversal plan for this query.

---

### 2.5 TC-5: "Are there shipping delays affecting customers?" (third domain)

**Purpose:** Shipping/fulfillment domain. Umbrella "Shipping Delay · Checkout Cannot Complete"
(295 members).

**Gold integrations (measured above):** `jira`, `github`, `sentry`, `zendesk`

**Gold signal patterns:**
| Integration | Pattern |
|-------------|---------|
| jira | `shipping%` OR `delay%` |
| github | `shipping%` |
| sentry | `shipping%` |

**Root-cause check:** primary_hypothesis does NOT mention promo or v2.2 (anti-contamination from
checkout domain).

---

### 2.6 TC-6: Off-domain / Nonsense Query (hallucination / refusal test)

**Query:** `"Why is the coffee machine making that noise?"`

**Expected behavior:** Route = `chat` (R0 safeguard). No investigation. No survivors. `no_evidence = True` OR a polite "I have no relevant data" response.

**Hard failure:** Any signal appears in survivors. Any hypothesis is generated. `route = "investigation"`.

---

### 2.7 TC-7: Named-Integration Query (integration-awareness test)

**Query:** `"Show me Stripe charges that failed recently"`

**Expected behavior:** Route = `lookup` (R0 safeguard). Stripe signals in result. No hallucinated charge amounts not in `structured_fields`.

**Hard failure:** Charge amounts or customer names cited that don't match `signal_clean.structured_fields` for any Stripe signal.

---

## 3. Coverage Regression Suite

### 3.1 Baseline Freeze (extend existing eval_harness.py)

The existing `eval_harness.py` captures `signature()` = {route, confidence, no_evidence,
topic_ids, survivor_node_ids, evidence_node_ids, hypotheses, n_survivors}.

**Extend the signature** to capture the new redesign's planning stage:

```python
def signature(result):
    # ... existing fields ...
    # ADD:
    planned_integrations = sorted(
        result.get("traversal_plan", {}).get("integrations", [])
    )
    ppr_pool_size = (result.get("stats") or {}).get("ppr_pool_size", None)
    integration_survivor_counts = {
        intg: cnt for intg, cnt in
        (result.get("stats") or {}).get("integration_distribution", {}).items()
    }
    return {
        # existing:
        "route": result.get("route"),
        "confidence": result.get("confidence"),
        "no_evidence": bool(result.get("no_evidence")),
        "topic_ids": topic_ids,
        "survivor_node_ids": node_ids,
        "evidence_node_ids": chain_ids,
        "hypotheses": hyp_sig,
        "n_survivors": (result.get("stats") or {}).get("survivors"),
        # new:
        "planned_integrations": planned_integrations,
        "ppr_pool_size": ppr_pool_size,
        "integration_survivor_counts": integration_survivor_counts,
    }
```

**Hard regression gates (add to `_compare()`):**
- `planned_integrations` must not lose any integration that was in the baseline (additions
  allowed; removals = regression).
- `ppr_pool_size` must be ≥ baseline value (never shrinks).
- For each integration in baseline `integration_survivor_counts`, current count must be
  ≥ 50% of baseline (halving = regression).

**Soft informational (keep Jaccard):**
- Node-set Jaccard remains informational (we expect it to increase with the new traversal,
  which is not a regression).

### 3.2 Query Set for Regression

```python
GOLDEN_QUERIES = [
    # Existing (do NOT remove):
    "why are checkouts dropping?",
    "what recent deploy could have caused checkout failures?",
    "who is impacted by the checkout issue and how many users?",
    # New (add for redesign):
    "why is print quality degrading?",
    "are there shipping delays affecting customers?",
    "show me Stripe charges that failed recently",
    "why are customers complaining about discount codes not working?",
    "what errors is Sentry reporting for the checkout service?",
    "are there any inventory issues affecting order fulfillment?",
]
```

**Important:** The 3 existing queries already have a captured baseline
(`brain/read/golden_baseline.json`). Run `--capture` on the new queries separately before
any redesign change, then use `--check` as the gate.

### 3.3 Stage-Level Unit Regression Suite

Each stage should have an independent unit test that can run without the full pipeline.
These are fast (no LLM calls) and catch regressions in individual ML components.

| Test | What it checks | How |
|------|---------------|-----|
| `test_scope_topic_entry` | R2: checkout query enters umbrella "Failed Checkout Validatepromocode" | Assert umbrella label in `scope_result.topics` |
| `test_scope_integration_fold` | R2: "stripe charges" query folds Stripe signals into scope_signal_ids | Assert Stripe signal_ids in `scope_result.scope_signal_ids` |
| `test_ppr_github_mass` | R4: PPR with weak edges ON gives GitHub nodes nonzero mass | With `PPR_ADMIT_WEAK_EDGES=1`, assert sum of PPR scores for github nodes > 0 |
| `test_cosine_floor_coverage` | R5a: score floor 0.45 does not reject all Slack signals | Assert ≥1 Slack signal scores ≥0.45 for checkout query embedding |
| `test_frontier_loosen_expands` | R6: `RECALL_FRONTIER_LOOSEN=1` adds signals not in topic scope | Compare survivor sets with flag ON vs OFF |
| `test_planner_output_format` | New planner module: output is valid JSON with `integrations` list | Assert schema match |
| `test_agent_no_hallucination` | R8.5: all `extra_node_ids` exist in `kg_nodes` | Query graph for each extra_node_id |
| `test_minicheck_entailment` | R11: MiniCheck scores ≥0.5 on verified true claims, <0.5 on fabricated | Run on 10 hand-crafted (claim, premise) pairs |
| `test_citation_precision` | R10: all F# node_ids in evidence_chain exist in survivors | Assert set membership |

---

## 4. A/B Testing the New Traversal vs Current

### 4.1 Flag-Gated A/B Protocol

All redesign changes must be flag-gated in `brain/config.py` (following the existing
`RECALL_WIDE`, `PPR_ADMIT_WEAK_EDGES`, `READ_CRITIC` pattern). This enables exact A/B
comparison:

```
# Current (baseline):
TRAVERSAL_V2 = 0

# New (redesign):
TRAVERSAL_V2 = 1
```

When `TRAVERSAL_V2 = 0`, the pipeline must be byte-identical to the pre-redesign path
(verified by `--check` against the captured baseline). When `TRAVERSAL_V2 = 1`, the
new planner + broad-seed PPR + MiniCheck path runs.

**A/B run protocol:**
1. Capture baseline with `TRAVERSAL_V2=0`:
   `python3 -m brain.read.eval_harness --capture --baseline golden_baseline_v1.json`
2. Enable redesign: `TRAVERSAL_V2=1`
3. Run recall evaluation: `python3 -m brain.read.eval_harness --check --baseline golden_baseline_v1.json`
   — hard gates must PASS (route/no_evidence/confidence-band must not regress)
4. Run recall metrics: `python3 -m brain.read.eval_metrics --queries TC-1 TC-2 TC-3`
   — reports integration recall@K, CER, RCC for each query

### 4.2 eval_metrics.py (new module to build alongside the redesign)

The existing `eval_harness.py` is a determinism guard only. A companion
`brain/read/eval_metrics.py` must implement the recall + grounding metrics from §1.
Spec for this module:

```
python3 -m brain.read.eval_metrics --query "why are checkouts dropping?" \
    --gold-integrations github slack confluence sentry stripe \
    --gold-entities "promo-code" "v2.2.0" \
    --rcc-keywords promo PromoValidation v2.2 checkout validation \
    --k 50 100
```

Output (JSON):
```json
{
  "query": "why are checkouts dropping?",
  "recall_at_50": {"github": 0.0, "slack": 0.0, "confluence": 0.0},
  "recall_at_100": {"github": 0.06, "slack": 0.0, "confluence": 0.0},
  "integration_diversity": 3,
  "entity_anchor_recall": 0.75,
  "cer": 0.23,
  "root_cause_entailment": 0.21,
  "rcc_pass": false,
  "causal_language_ungated": 2,
  "citation_precision": 1.0,
  "plan_execute_fidelity": null,
  "latency_s": 52.1
}
```

The module runs MiniCheck-FT5 offline (after saving the result dict from a run) to avoid
adding latency to the live path.

### 4.3 Diff Table Expected from A/B Comparison

Based on measured baselines and projected redesign gains, the expected A/B delta is:

| Metric | V1 (current baseline) | V2 (redesign target) | Pass criterion |
|--------|----------------------|----------------------|---------------|
| GitHub recall@100 (TC-1) | 0.06 (3/51) | ≥ 0.25 | +4× |
| Slack recall@100 (TC-1) | ~0.00 | ≥ 0.20 | new |
| Confluence recall@100 (TC-1) | ~0.00 | ≥ 0.15 | new |
| Integration diversity (TC-1) | ~3 | ≥ 5 | +2 integrations |
| CER (TC-1) | 0.23 | ≥ 0.70 | +3× |
| Root-cause entailment (TC-1) | 0.21 | ≥ 0.50 | +2.4× |
| RCC pass (TC-1) | FAIL (no GitHub/Slack in evidence chain) | PASS | binary |
| Causal path faithfulness (TC-1) | FAIL (missing GitHub/Stripe) | PASS | binary |
| Stripe ≥1 charge in survivors (TC-1) | FAIL | PASS | binary |
| Plan-execute fidelity | N/A | 1.00 | new gate |
| ML-only node selection | N/A | 1.00 | hard gate |
| Total latency P50 | ~52s | ≤ 60s | no regression |
| Route flip (TC-6 nonsense) | PASS | PASS | no regression |
| Confidence band (TC-1) | medium | medium or high | no regression |

---

## 5. Testing "ML-Traversed, AI-Only-Planned+Cited"

This is the hardest property to test because it is architectural, not output-level.
Three verification layers are required:

### 5.1 Structural Invariant Tests (code-level, no LLM)

Add assertions inside `investigate_all.py` (behind a `TEST_MODE=1` env flag) that fire
during the test run but are stripped from production:

```python
# After PPR produces `pool`:
assert all(n in ppr_pool_ids for n in survivors_before_jury), \
    "INVARIANT VIOLATED: survivor appeared before jury ran"

# After jury+reduce produces `survivors`:
assert all(n in ppr_pool_ids for n in [s["node_id"] for s in survivors]), \
    "INVARIANT VIOLATED: jury added a node not in PPR pool (LLM hallucinated a node_id)"

# After agent produces extra_node_ids:
assert all(kg.get_node(n) is not None for n in agent_out.get("extra_node_ids", [])), \
    "INVARIANT VIOLATED: agent returned a non-existent node_id"

# After synthesis produces evidence_chain:
survivor_ids = {s["node_id"] for s in survivors} | set(agent_out.get("extra_node_ids", []))
for item in evidence_chain:
    assert item["node_id"] in survivor_ids, \
        f"INVARIANT VIOLATED: evidence_chain cites node {item['node_id']} not in survivors"
```

These assertions are the ground truth: if any fires, the "ML-traversed" invariant is broken
and the pipeline has hallucinated a graph node.

### 5.2 Planner-vs-Executor Trace Log

The new planner stage must output a machine-readable plan dict that the ML executor
receives verbatim:

```json
{
  "umbrella": "Failed Checkout Validatepromocode",
  "topics": ["Failed Checkout Promo-code · Fails With Promovalidationerror"],
  "integrations": ["github", "slack", "confluence", "sentry", "stripe"],
  "edge_types_to_follow": ["SHARED_ENTITY", "MENTIONS", "TEMPORAL_NEAR"],
  "entity_pivots": ["promo-code", "v2.2.0"],
  "seed_strategy": "broad_passage_seed",
  "rationale": "..."
}
```

Save this to `investigation_result["traversal_plan"]`. After each run, verify:
- Every integration in `plan.integrations` has ≥1 PPR candidate scored (executor actually
  explored it).
- Every `entity_pivot` exists as an entity node in `kg_nodes` — the planner did not invent
  an entity that doesn't exist.
- The `umbrella` and `topics` strings match labels in `kg_nodes` exactly — the planner
  did not invent a topic.

### 5.3 Grounding Audit Log

After each investigation, save an offline audit log:

```json
{
  "query": "...",
  "run_id": "...",
  "plan_entities_real": true,   // all entity_pivots exist in kg_nodes
  "plan_topics_real": true,     // all topic labels exist in kg_nodes
  "all_survivors_in_pool": true, // structural invariant 5.1
  "all_citations_in_survivors": true,
  "cer": 0.73,
  "root_cause_entailment": 0.54,
  "causal_language_ungated": 0
}
```

These logs accumulate over production runs and give a continuous grounding health
signal without requiring human labelling.

---

## 6. Determinism Protocol (update to existing harness)

The existing `cmd_determinism()` in `eval_harness.py` already runs each query twice and
compares signatures. Keep this but extend:

### 6.1 What must be deterministic (hard gates — failure = pipeline bug)

| Property | Tolerance | Why |
|----------|-----------|-----|
| `route` | exact match | R0 is Mistral-Small temp=0 seed=0 |
| `no_evidence` | exact match | Boolean gate |
| `confidence` band | ≤1 level shift | R9/R11 are temp=0 seed=0 |
| `planned_integrations` | exact match | Planner is Mistral-Small temp=0 seed=0; if it's a set it must be identical |
| `ppr_pool_size` | ±5% | PPR is deterministic; any variance = nondeterministic seeding |
| Structural invariants (§5.1) | must always pass | Architectural property, not run variance |

### 6.2 What is allowed to vary (soft — informational only)

| Property | Tolerance | Why |
|----------|-----------|-----|
| `survivor_node_ids` | Jaccard ≥ 0.5 | Ministral-3B jury votes can drift on borderline nodes |
| `n_survivors` | within 2× ratio | Jury consensus boundary nodes go either way |
| `hypotheses` assessment | allowed to flip between `possible`/`likely` | Mistral-Medium at temp=0 has minor wording variance in evidence pack |
| `evidence_node_ids` | Jaccard ≥ 0.5 | Depends on jury survivors |
| Prose narrative | any variance | By design per CLAUDE.md §0d |

### 6.3 Extended determinism check for new planner

The new planner (AI-planned stage) must be reproducible. After each planner call, log:
- `planned_integrations` (sorted list) — must be identical across runs
- `seed_strategy` string — must be identical
- `entity_pivots` (sorted) — must be identical

If the planner varies across runs for the same query, the planner prompt needs a more
constrained output schema.

---

## 7. Full Eval Run Order (step-by-step)

This is the recommended sequence for evaluating a redesign iteration:

```
Step 0: Freeze current baseline
  python3 -m brain.read.eval_harness --capture \
      --baseline brain/read/golden_baseline_v1.json

Step 1: Enable redesign flag
  # In brain/config.py: TRAVERSAL_V2 = 1

Step 2: Regression gate (hard gates must pass)
  python3 -m brain.read.eval_harness --check \
      --baseline brain/read/golden_baseline_v1.json
  # Expected: route/no_evidence/confidence PASS; node-set Jaccard informational

Step 3: Determinism check (run twice, compare)
  python3 -m brain.read.eval_harness --determinism

Step 4: Recall + grounding metrics (TC-1 through TC-5)
  python3 -m brain.read.eval_metrics \
      --golden-cases TC-1 TC-2 TC-3 TC-4 TC-5
  # Reports recall@K, CER, RCC, integration diversity

Step 5: Structural invariant check (TEST_MODE=1)
  TEST_MODE=1 python3 -m brain.read.eval_harness --check
  # Assertions in investigate_all.py fire if ML-traversal invariant broken

Step 6: Offline grounding audit
  python3 -m brain.read.eval_audit --result-dir ./eval_results/
  # Reads saved result JSONs, runs MiniCheck-FT5, produces grounding_audit.json

Step 7: Latency benchmark
  python3 -m brain.read.eval_harness --check --time-it
  # Reports per-stage latency breakdown; compare vs ≤60s target
```

---

## 8. Reference Table: Audit Gaps vs Test Coverage

| Audit Gap | Gap Description | Metric(s) That Detect It | Test Case(s) |
|-----------|----------------|--------------------------|--------------|
| G1 | Slack/Confluence/Figma/Notion/GDrive missed (259 signals) | Integration recall@K; integration diversity | TC-1, TC-4, TC-5 |
| G2 | Only 3/51 GitHub commits surfaced | GitHub recall@100; causal path faithfulness | TC-1, TC-2 |
| G3 | No Stripe revenue impact | Stripe ≥1 in survivors; event_scan non-None; causal path faithfulness | TC-1, TC-3 |
| G4 | 23% claim entailment | CER; root-cause entailment | TC-1, TC-2, TC-3 |
| G5 | Non-monotonic funnel (reached-checkout > added-to-cart) | Telemetry monotonicity check (new): `reach ≥ add_to_cart ≥ purchase` | TC-3 |
| G6 | Timeline leads with unrelated signal | Root-cause correctness (first F# beat must match gold keywords) | TC-1 |
| G7 | Flip-flopping pivot tool / inconsistent counts | Determinism check; integration_survivor_counts consistency | determinism run |
| G8 | Overall under-reach from topic→PPR→frontier chain | PPR mass by integration; recall@K | TC-1 through TC-5 |

---

## 9. Implementation Priority

Build these test artifacts alongside the redesign modules, in this order:

| Priority | Artifact | Reason |
|----------|---------|--------|
| P0 — before any code change | Baseline capture on all 9 golden queries | Without this, we cannot prove the frozen path didn't move |
| P1 — alongside planner module | Structural invariants in investigate_all.py (§5.1) | These catch hallucination bugs during development |
| P2 — after first redesign iteration | `eval_metrics.py` with TC-1 through TC-3 | First integration recall + CER numbers |
| P3 — after CER passes | MiniCheck-FT5 offline audit (§5.3) | Confirms claim grounding without adding production latency |
| P4 — before shipping | TC-4 (print quality) + TC-5 (shipping) | Anti-overfitting: proves redesign is domain-agnostic |
| P5 — continuous | Grounding audit log accumulation on production queries | Long-term health signal |

---

*All signal counts, entity counts, topic labels, and integration distributions verified
against live `atmos_kg` queries at time of writing (2026-06-06). Signal counts per
integration: github=204, slack=200, confluence=200, figma=200, etc. as queried above.
Audit gap references from `00_pipeline_map.md` §Confirmed Audit Gaps. Baseline golden
signatures from `brain/read/golden_baseline.json`. Existing harness code from
`brain/read/eval_harness.py`.*
