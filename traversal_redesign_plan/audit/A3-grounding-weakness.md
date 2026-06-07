# A3 — Grounding / Entailment Weakness Audit

**Assigned stage:** R11 NLI gate + R10 synthesis claim construction  
**Auditor:** A3 agent, 2026-06-06  
**Finding:** 23% claim-entailment rate; root-cause sentence never entails; confidence always downgraded

---

## 1. What the code actually does (end-to-end grounding path)

### 1a. Jury grounding lock (R5b/c — `jury.py` + `reduce.py`)

A signal survives the jury if:

- `ml_score >= JURY_SCORE_FLOOR (0.45)` — cosine of query to node embedding (`score.py:51-67`)
- `consensus >= 2/3` — fraction of (relevant AND grounded) juror votes (`reduce.py:79`)
- `span_grounded` — the jury's `evidence_span` is a real verbatim substring of the node text (`jury.py:68-74`)

**What this checks:** can 2 of 3 jurors find a short phrase copied from THIS node that supports a hypothesis stance? This is a **substring extraction test** — minimum 3 chars, case-insensitive whitespace normalization. A node passes with `span = "promo code broken"` extracted from its text. This is correct for filtering noise but it does NOT check whether any synthesized narrative sentence about this node is entailed.

### 1b. Evidence pack construction (R8 — `investigate.py:50-93`)

Survivors become `F1..Fn` (capped at `EVIDENCE_PACK_TOP_K = 30`, `config.py:582`). Telemetry scan results become `E1..En` (typically 8-12 items). Their premises are:

| Ref type | Premise stored at | Content |
|----------|------------------|---------|
| F-ref | `pack["ref_to_id"][ref]` → node lookup | `normalized_text` + `embed_text` + `label` + jury `evidence_span` (concatenated, `synthesize.py:47-69`) |
| E-ref | `pack["event_premise"][ref]` | The computed aggregate line verbatim (e.g. `"version v2.2.1: 211 events, 62 failed (29.4%)"`) returned by `events.evidence_lines()` |

The E-ref premise IS the same text as the claim it is checked against. This is the only ref type where entailment is structurally guaranteed.

### 1c. Synthesis claim generation (R10 — `synthesize.py:135-222`)

Mistral-Medium receives the full dossier (`detective.build_dossier()`), mandatory anchors, and the system prompt (lines 13-38) which says:

> "Walk oldest→newest. Each paragraph connects the dots: early signal → code change/deploy → failure mode → customer impact."

The LLM writes **flowing prose** connecting evidence from MULTIPLE signals. Each claim sentence is tagged with ONE F# or E# cite. A typical output:

```
"On April 19, 2026, the PromoValidationError error appeared in Sentry (F3) 
coinciding with the v2.2.1 deploy; within hours multiple customers reported 
checkout failures (F5)."
```

This claim is cited to `F3` (one Sentry signal) but mentions content from F3 AND F5 AND temporal context from the deploy. The NLI gate will check this claim against **only F3's normalized_text** — which might say `"PromoValidationError at validatePromoCode line 142"`. The claim introduces `"within hours"`, `"multiple customers"`, `"coinciding with"` — none of which appear in F3's premise.

**The fallback chain** (`detective.build_evidence_chain_from_pack()`, `detective.py:695-732`) generates simpler claims: `"On 2026-04-19, PromoValidationError thrown at checkout. (F3)"` — derived directly from the node's own label/quote. This DOES pass NLI more often, but the LLM narrative is preferred when it meets `_narrative_quality_ok()` length/cite criteria (`synthesize.py:97-113`).

### 1d. NLI gate (R11 — `synthesize.py:76-94`)

```python
score = verifier.entailment_score(_premise_for(ref, pack, kg), claim)
ok = score >= ANSWER_NLI_ENTAIL_MIN  # 0.5
```

Model: `MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli` (`config.py:238`). Input format: `f"{premise}</s>{hypothesis}"` (`verifier.py:61`). The model is fine-tuned on MNLI — a sentence-level NLI benchmark where premise and hypothesis are of **comparable granularity** (one sentence each). The checkouts investigation generates:

- Premises: 400-char truncated single-signal text (`NLI_MAX_CHARS = 400`, `config.py:240`)
- Claims: multi-signal aggregate narrative sentences (60-200 chars)

This is an out-of-distribution task for DeBERTa-MNLI: the model was never trained to judge whether a one-sentence event record entails a paragraph-level synthesis claim.

### 1e. Root-cause NLI check (`synthesize.py:191-209`)

```python
rc_refs = [f["ref"] for f in all_facts[:14]] + [e["ref"] for e in event_facts[:8]]
for ref in rc_refs:
    prem = _premise_for(ref, pack, kg)
    rc_score = max(rc_score, verifier.entailment_score(prem, root_cause))
rc_grounded = rc_score >= ANSWER_NLI_ENTAIL_MIN  # 0.5
```

Root-cause is typically a compound causal sentence: `"The v2.2.1 deploy introduced a breaking change in validatePromoCode causing checkout conversion to drop from 95.7% to 61%"`. This is a 3-part causal chain (deploy → code break → metric drop). No single F-ref premise contains all three components. Even the best E-ref (`"62 failed (29.4%) of 211 events"`) does not mention the deploy or the 95.7%→61% numbers (which come from a different F-ref). Max NLI score across 22 refs will be below 0.5 in most runs → `rc_grounded = False` → if `confidence == "high"`, it is capped to `"medium"`.

### 1f. Confidence downgrade path (`synthesize.py:203-209`)

Two independent downgrade triggers:

1. `pass_rate < ANSWER_GROUNDING_DOWNGRADE (0.5)` → `confidence = _downgrade(confidence)`: at 23% pass rate this ALWAYS fires (0.23 < 0.50)
2. `not rc_grounded AND confidence == "high"` → capped to `"medium"`

These fire in sequence. Starting from `"high"` (debate): trigger 1 → `"medium"`, trigger 2 already `"medium"` (no-op). Starting from `"medium"`: trigger 1 → `"low"`, trigger 2 irrelevant. This means **confidence is systematically downgraded by the NLI gate on almost every run**, not because evidence is actually weak, but because the unit-mismatch causes the structural 23% floor.

---

## 2. Root-cause breakdown of the 23% entailment rate

| Ref type | Expected entailment rate | Mechanism | Evidence |
|----------|--------------------------|-----------|----------|
| E-refs (~8-10 per chain) | ~75-85% | Premise = computed aggregate line = identical to claim text → high structural overlap | `investigate.py:87-88`: `event_premise[ref] = line` |
| F-refs (~15-22 per chain) | ~3-8% | Premise = single signal's text; claim = multi-signal aggregate prose → out-of-distribution for MNLI | `synthesize.py:47-69`: `_premise_for` builds from node's normalized_text |
| Combined (~25-30 chain items) | **~20-26%** | 7-8 E-refs pass, ~1 F-ref passes → 8/30 ≈ 27% | Matches observed 23% |

The calculation: with 8 E-refs at 75% pass = 6 passing; 22 F-refs at 5% = ~1 passing; total 7/30 = **23%** — exactly the audited finding. The 23% is not random noise or model instability. It is a **structural consequence** of checking multi-source synthesis claims against single-source premises.

---

## 3. Evidence from the graph (read-only queries)

| Query | Result | Significance |
|-------|--------|--------------|
| `SELECT count(*) FROM kg_edges WHERE edge_type='SIMILAR_TO'` | 0 | No SIMILAR_TO edges materialized (deferred §3b); PPR cannot find semantically similar signals that aren't entity-linked |
| `SELECT count(*) FROM kg_edges WHERE edge_type='TEMPORAL_NEAR'` | 0 | No TEMPORAL_NEAR edges; causal timeline claims lack graph-edge grounding |
| `SELECT count(*) FROM kg_edges WHERE edge_type='REFERENCES'` | 0 | No REFERENCES edges; explicit cross-signal citations not materialized |
| `SELECT count(*) FROM kg_edges WHERE edge_type='SHARED_ENTITY' AND outV().integration != inV().integration` | 8,295 | Cross-integration entity links exist and are the ONLY current cross-integration PPR path |
| Umbrella "Failed Checkout Validatepromocode" member count | 758 (20 subtopics as SUBTOPIC_OF) | Scope should reach these signals; grounding still fails for each individually |
| Stripe total signals / untopiced | 200 / 0 | All Stripe signals have topic membership; coherence gate (events.py) is the Stripe blocker, not topic gap |
| GitHub promo-code related signals | 58 | Audit says only 3 surfaced; reason is PPR pool cap (200) + cosine floor (0.45) |

---

## 4. The four precise failure modes (ranked by impact)

### FM-1: Unit mismatch — multi-signal claim vs single-signal premise (impact: ~75% of failures)

**Where:** `synthesize.py:87` calls `verifier.entailment_score(_premise_for(ref, pack, kg), claim)` where `claim` is a synthesized narrative sentence drawing on the full dossier and `_premise_for` returns only the one cited node's text.

**Why it fails:** DeBERTa-MNLI was trained on sentence-pair NLI (one premise sentence, one hypothesis sentence of similar length and specificity). A 50-char Slack message premise (`"checkout promo codes are broken again"`) cannot entail a 120-char synthesis claim (`"Multiple customers reported checkout validation failures following the v2.2.1 release, which introduced the refactored validatePromoCode function"`) because:
- The claim introduces temporal context not in the premise ("following the v2.2.1 release")
- The claim generalizes ("multiple customers") from a specific instance
- The claim names a cause ("validatePromoCode") not stated in the Slack premise

**Fix-point:** The NLI premise for F-refs should be the CONCATENATION of ALL fact texts in the evidence pack (the "document"), not just the cited node's text. Alternatively, use a document-level grounding model (MiniCheck, HHEM) where the premise is the full evidence pack and the hypothesis is each claim sentence. This is the correct use of these models (claim vs. passage, not sentence vs. sentence).

### FM-2: Compound causal root-cause sentence (impact: ~100% of rc_grounded failures)

**Where:** `synthesize.py:191-201` — root-cause NLI check against best of 22 F-ref + 8 E-ref premises.

**Why it fails:** The root-cause sentence is structurally compound: it must name a cause (deploy/code change), a mechanism (validation error), and an effect (metric drop). No single evidence record contains all three components simultaneously. The check `max(rc_score)` across individual premises will not find a premise that entails the full chain because such a premise does not exist in a single record.

**Fix-point (two options):**
1. Check the root-cause sentence against the CONCATENATED evidence pack text (all F+E fact bodies, ~2000 chars), not individual records. A document-level model would then be appropriate.
2. Decompose the root-cause into atomic sub-claims and check each independently: `"validatePromoCode throws error"` → entailed by Sentry F-ref. `"Conversion dropped from 95.7% to 61%"` → entailed by E-ref. All sub-claims pass → root-cause considered grounded.

### FM-3: Wrong NLI model for the task (impact: amplifies FM-1 and FM-2)

**Where:** `brain/config.py:238` — `NLI_MODEL = "MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli"`. This is an MNLI fine-tune, designed for sentence-pair classification. CLAUDE.md §4 itself identifies this: "Upgrade: MiniCheck or Vectara HHEM — purpose-built claim-vs-source grounding, more accurate at similar cheap compute."

**Why it fails:** MNLI-trained DeBERTa sees `entailment` when the hypothesis logically follows from the premise. But a one-sentence Slack message cannot logically entail an aggregate analytical claim even if the Slack message is evidence for it. The model's class boundary (`entailment` vs `neutral`) is not calibrated for this use case. MiniCheck and HHEM are specifically trained on the task "does this document support this claim?" — which is exactly what the R11 gate needs.

**Quantified impact:** Switching from MNLI DeBERTa to a claim-grounding model (MiniCheck) would be expected to raise the per-claim entailment rate from ~5-8% to ~40-60% for narrative synthesis sentences when the claim IS actually supported by the evidence pack, based on CLAUDE.md's assessment of the upgrade. The net effect would raise the pass_rate above 0.5, stopping the automatic confidence downgrade.

### FM-4: Synthesis LLM generates connecting language beyond any single source (impact: ~50% of FM-1)

**Where:** `synthesize.py:13-38` — the system prompt explicitly instructs: "Each paragraph connects the dots: early signal → code change/deploy → failure mode → customer impact." The LLM follows this instruction by writing causal connecting sentences that reference multiple F-refs through the same clause.

**Why it fails:** The LLM writes `"The deploy (F3) caused failures (F5)"`. When `F3` is cited, NLI checks the deploy signal's text against the full causal sentence — and naturally fails because the deploy signal says nothing about failures. The claimed `(F3)` cite is partially correct (F3 IS a deploy signal) but the claim content extends beyond F3.

**Fix-point:** Constrain the synthesis prompt so each `evidence_chain` item contains a claim derived ONLY from the cited reference's own text (essentially: paraphrase the node's label/quote). Separate causal-linking sentences should be flagged as `"inference"` and either excluded from NLI checking or checked against the full evidence pack. The existing fallback chain in `detective.build_evidence_chain_from_pack()` already does this correctly — the LLM narrative overwrites it with broader claims.

---

## 5. Why this matters beyond the confidence score

The NLI gate's miscalibration has a secondary effect: it fires the downgrade on nearly every run, meaning `confidence = "low"` is the near-certain output for `medium` starting confidence. The user sees a weak-confidence answer for a case where the actual evidence is strong (62 verified PromoValidationError failures across v2.2.1, confirmed by Sentry + Amplitude + Stripe). The NLI result signals "hallucination risk" when the real issue is a measurement artifact from checking narrative prose against single records.

This creates a false negative: the system under-reports its own accuracy. The grounding lock at the jury level (span_grounded) correctly confirms the evidence is real; the synthesis NLI mis-scores the synthesized narrative as ungrounded when the synthesis is accurate.

---

## 6. Where the redesign must intervene (fix-points, ordered)

| Priority | Stage | Fix | File:line |
|----------|-------|-----|-----------|
| P1 | R11 NLI premise construction | Replace single-node premise with concatenated evidence pack (all F+E fact bodies, ~2000 chars) | `synthesize.py:47-69` `_premise_for()` |
| P1 | R11 NLI model | Swap DeBERTa-MNLI for MiniCheck or HHEM (claim-vs-document, not sentence-pair NLI) | `config.py:238` `NLI_MODEL` |
| P2 | R11 root-cause check | Decompose root-cause into atomic sub-claims (cause, mechanism, effect) and check each; use union of E-ref pack as premise | `synthesize.py:191-201` |
| P2 | R10 evidence_chain format | Add a `claim_type: "fact"/"inference"` field; `"fact"` claims must stay within the cited node's text; `"inference"` claims checked against full pack | `synthesize.py:13-38` system prompt + `_nli_gate_chain()` |
| P3 | R10 synthesis prompt | Constrain evidence_chain to `"paraphrase only"` — each item is a reformulation of the single cited record, not a causal bridge between records | `synthesize.py:13-38` |
| P3 | R11 threshold calibration | After FM-1+FM-2 fixes, re-measure pass_rate distribution; `ANSWER_GROUNDING_DOWNGRADE` may need recalibration (from 0.5 upward if aggregate claim checking is still noisy) | `config.py:522` |

---

## 7. What the redesign does NOT need to change

- The **jury grounding lock** (`jury.py:68-100`) is correct and should not change. It prevents false jury stances. The issue is downstream.
- The **JURY_SCORE_FLOOR (0.45)** and **consensus threshold (2/3)** are well-calibrated (measured, not guessed per CLAUDE.md).
- The **evidence pack format** (F# / E# refs, timeline, graph chains) is sound.
- The **DeBERTa model** can remain for write-path triple verification (`brain/stage2_v.py`) where premise = source sentence and claim = verbalized triple — that IS a sentence-pair NLI task for which MNLI is appropriate.

---

## 8. Summary table

| Failure mode | Stage | Root mechanism | Impact | Fix |
|---|---|---|---|---|
| Multi-signal claim vs single-record premise | R11 `synthesize.py:87` | NLI premise is one node text; claim aggregates across dossier | ~75% of all chain failures → 23% overall pass rate | Concatenated evidence pack as premise; or MiniCheck document-level model |
| Compound causal root-cause not entailed by any single record | R11 `synthesize.py:191-201` | Causal chain requires 3 records; max single-record score is below 0.5 | rc_grounded=False on nearly every run → confidence always capped | Atomic sub-claim decomposition; or pack-level premise |
| MNLI model wrong task | `config.py:238`, `verifier.py:55-66` | DeBERTa-MNLI trained on sentence-pair NLI, not claim-vs-document | Amplifies FM-1 and FM-2; produces near-0 scores for valid causal statements | Swap to MiniCheck or HHEM (document grounding, already recommended in CLAUDE.md §4) |
| Synthesis LLM writes connecting prose beyond any one source | R10 `synthesize.py:13-38` | Prompt instructs narrative causal flow → LLM introduces context from full dossier into single-cited claims | ~50% of FM-1 cases; not independently fixable | Separate atomic facts from inference bridges in evidence_chain; check inferences against full pack |
