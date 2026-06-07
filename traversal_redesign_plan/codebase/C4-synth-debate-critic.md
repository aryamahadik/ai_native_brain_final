# C4 — Synthesize · Debate · Critic · Think (R8–R11)

**Agent:** C4-synth-debate-critic  
**Files studied:** `brain/read/investigate.py`, `synthesize.py`, `debate.py`, `critic.py`,
`think.py`, `detective.py`, `verifier.py`, `config.py` (lines 420–695),
`investigate_all.py` (lines 60–480).  
**Reference:** `traversal_redesign_plan/00_pipeline_map.md`

---

## 1. Stage-by-stage algorithm walkthrough

### R0.5 — Think (`think.py`)

**Entry:** `think.py:37–48`  
**AI vs ML:** AI-only (Mistral-Small, `config.THINK_MODEL = "mistral-small-2506"`,
`temp=0, seed=0`, ≤300 tokens).  
**Algorithm:**

1. Takes `query`, `context` (prior conversation), and `sub_questions` (from R1).
2. Prompts the model with a fixed `_SYSTEM` instruction (`think.py:16–34`) naming all 18
   integrations and 4 planning dimensions: "what is being asked", "plausible causes",
   "which tools to look at", "how to confirm causation vs correlation".
3. Returns a short first-person prose monologue. No graph access, no embeddings.

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `READ_THINK` | `1` (ON) | `config.py:568` |
| `THINK_MODEL` | `mistral-small-2506` | `config.py:569` |
| `THINK_MAX_TOKENS` | `300` | `config.py:570` |

**AI-vs-ML split:** 100% AI. No graph traversal.

**Gap:** The think output is planning-only and is not grounded in any graph state. It can
mention integration names that end up having zero relevant signals. It fires AFTER R1
decompose, so sub_questions are known, but BEFORE R2 scope, so no topic or entity
information is available. The output can silently contradict what the KG actually contains,
and the synthesis stage has no mechanism to detect or suppress this.

---

### R8 — Hypothesize (`investigate.py`)

**Entry:** `investigate.py:136–169`  
**AI vs ML:** AI (Mistral-Medium, `config.SYNTH_MODEL = "mistral-medium-2505"`,
`temp=0, seed=0`, 900 tok JSON mode).  
**Fallback:** Tally-derived hypotheses from jury scoreboard (`investigate.py:152–159`).

**Algorithm:**

1. **Build evidence pack** (`investigate.py:50–93`):
   - Takes `reduced["survivors"]` (up to `EVIDENCE_PACK_TOP_K = 30` after dedup).
   - `_stable_survivor_order` (`investigate.py:31–47`): sort by `(-ml_score, id)`, then
     deduplicate by `_fact_fingerprint`, then sort chronologically.
   - Each survivor becomes a `F#` fact row with: `ref`, `id`, `source`, `label`,
     `quote` (jury evidence_span), `time` (from `kg.signal_timestamp`), `dup_count`.
   - **`_fact_fingerprint` (`investigate.py:20–28`)** strips three HARDCODED boilerplate
     patterns before deduplication:
     - `"checkout success rate fell from \d+% to \d%..."` (regex)
     - `"multiple customers report..."` (regex)
     - `"after the v2\.2\.1v deploy..."` (regex)
     These are checkout-query-specific patterns hardcoded into a generic pipeline.
   - E-refs are built from `events_mod.evidence_lines(event_scan)`. The event_premise
     for each E-ref is the computed aggregate LINE itself (e.g.
     `"211 scoped telemetry events from 164 distinct users..."`) — NOT a single node's
     text. `investigate.py:88: event_premise[ref] = line`.

2. **Enrich evidence pack** (`detective_mod.enrich_evidence_pack`): adds `timeline`,
   `graph_chains`, `bound_edge_lines`. Graph chains are derived by `build_graph_chains`
   (`detective.py:47–76`) which calls `_pick_path_pairs` (`detective.py:22–44`).

3. **`_pick_path_pairs` (`detective.py:22–44`)**: identifies "causal story" terminal pairs
   by **hardcoded** integration categories:
   - `deploy_ints = {"github", "gitlab", "figma"}` — `detective.py:26`
   - `fail_ints = {"stripe", "amplitude", "mixpanel", "posthog", "sentry", "zendesk", "datadog"}` — `detective.py:27`
   Figma is in the "deploy" bucket by hardcode — this is incorrect for design tool
   signals. Jira, Linear, Slack, Notion, Confluence, Intercom, Teams are in NEITHER
   bucket, so they can never be the start of a causal chain pair.

4. **Prompt** (`investigate.py:141–148`): sends facts, telemetry, timeline, graph chains,
   and the jury tally to Mistral-Medium with fixed `_SYSTEM` (`investigate.py:96–109`).
   Instruction: "judge causality from the TIMELINE AND CHAINS: a cause must PRECEDE effects
   and connect via grounded edges."

5. **Validation** (`investigate.py:160–168`): strips any `evidence_for` / `evidence_against`
   refs that are not in `valid_refs` (pack F-refs + E-refs). This is correct anti-hallucination
   gating — but it means a hypothesis can end up with an empty `evidence_for` list if the
   model cited facts that don't exist, which degrades to an ungrounded assertion.

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `EVIDENCE_PACK_TOP_K` | `30` | `config.py:582` |
| `EVIDENCE_TIMELINE_LIMIT` | `40` | `config.py:583` |
| `SYNTH_MODEL` | `mistral-medium-2505` | `config.py:427` |
| Boilerplate strip patterns | 3 checkout-specific regexes | `investigate.py:22–28` |
| Deploy integrations (path pairs) | `{"github", "gitlab", "figma"}` | `detective.py:26` |
| Failure integrations (path pairs) | `{"stripe","amplitude","mixpanel","posthog","sentry","zendesk","datadog"}` | `detective.py:27` |

**AI-vs-ML split:**  
- Evidence pack assembly: pure code (deterministic, no ML, no LLM).
- `_fact_fingerprint` dedup: pure regex code.
- `build_graph_chains` / `_pick_path_pairs`: pure code (hardcoded integration buckets).
- Hypothesis generation: AI (Mistral-Medium JSON-mode, temp=0, seed=0).

**Critical gap — why grounding is weak (23% entailment):**  
The hypotheses are constrained to cite valid refs, but the causal *reasoning* is LLM
inference over 30 abbreviated facts. The model can correctly cite `F7` (a GitHub commit
node) while the causal claim it makes — "the v2.2.1 deploy caused the promo failure" —
is an inference the source text does NOT literally support. The NLI gate downstream tests
"does the source text ENTAIL the claim" using DeBERTa-MNLI, and a commit message
("PromoValidationError fix: refactor validation logic") does not entail
"this commit caused checkout failures". The 23% pass rate is therefore a STRUCTURAL
consequence of R8 generating causal inferences from correlational grounded facts.

---

### R9 — Debate (`debate.py`)

**Entry:** `debate.py:20–57`  
**AI vs ML:** AI-only (Mistral-Medium, `temp=0, seed=0`, 800 tok JSON mode).

**Algorithm:**

1. Builds a text block from `evidence_pack["facts"]`, `event_facts`, `timeline`, and
   `graph_chains` via `detective_mod.fmt_timeline_short` / `fmt_chains_block`.
2. Sends `PROPOSED ROOT CAUSE`, the full block, and fixed `_SYSTEM` (`debate.py:5–17`)
   to Mistral-Medium.
3. The system prompt defines two lenses:
   - PM lens: real-world impact, citations, @times.
   - Engineer lens: causation vs correlation, timeline order, graph-chain support,
     confounders, missing data.
4. Model must reconcile into exactly `"high"` / `"medium"` / `"low"` confidence.
5. Output is validated: `conf` must be in `{"high","medium","low"}` else set to
   `"medium"` (`debate.py:47–49`). `ce` (counter_evidence) coerced from str to list.
   All fields truncated: `pm_view[:800]`, `eng_view[:800]`, `ce[:6]` × `[:200]`,
   `missing_data[:500]`.
6. **No separate ML scoring at R9.** The model reasons entirely from the LLM-assembled
   dossier text, not from raw graph traversal.

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `SYNTH_MODEL` | `mistral-medium-2505` | `config.py:427` |
| Token budget | 800 | `debate.py:42` |
| Fallback confidence | `"medium"` | `debate.py:46` |
| `pm_view` / `eng_view` cap | 800 chars | `debate.py:53–54` |
| `missing_data` cap | 500 chars | `debate.py:56` |

**AI-vs-ML split:** 100% AI.

**Critical gap — thin evidence in = thin debate out:**  
The debate model receives the SAME evidence pack as R8. If the pack contains only 5–15
survivors (because scope was too narrow at R2–R4), both lens views will be superficially
grounded. The Engineer lens is asked "does the timeline show cause BEFORE effect?" but
if 51 GitHub commits were never surfaced, the timeline is incomplete and the Engineer
cannot correctly assess the code-change angle. The confidence the debate emits is
therefore bounded by the upstream traversal quality — a fundamental dependency the
debate itself has no power to fix.

**Gap — debate confidence is advisory but not evidence-graded:**  
The model is asked to produce a single confidence level from free-text chain-of-thought.
There is no quantitative metric behind this number. The debate cannot access the KG
directly, so its "Engineer lens" criticism of the causal chain is based on whatever
`graph_chains` text was assembled by `build_graph_chains` — which uses the same
hardcoded integration buckets as R8 (Jira/Slack/Notion are in neither deploy nor failure
bucket, so they produce no chains at all).

---

### R10 — Synthesize (`synthesize.py`)

**Entry:** `synthesize.py:135–222`  
**AI vs ML:** AI-primary (Mistral-Medium, `temp=0, seed=0`, 3200 tok JSON mode),
with a deterministic code fallback.

**Algorithm:**

1. **Build dossier** via `detective_mod.build_dossier` (`detective.py:179–244`):
   Assembles a 90k-char-capped (`SYNTH_DOSSIER_MAX_CHARS = 90000`) text block containing:
   chronological timeline → graph chains → bound edges → all F-facts → E-facts →
   sample event rows → winning hypothesis → other hypotheses → agent exploration output →
   stage log → debate review.

2. **Mandatory anchors** via `detective_mod.build_mandatory_anchors` (`detective.py:556–563`):
   Calls `_pick_key_beats(_ordered_fact_beats(pack), query)` — a complex scored selection
   of "important" facts using `_relevance_score` and `_beat_kind`.

   **`_beat_kind` (`detective.py:268–289`)** — hardcoded string-match classifier:
   - Checkout-specific: `"promovalidation"`, `"success rate"`, `"abandoning cart"`,
     `"cart total"`, `"postmortem"`, `"conversion"`, `"fell from"`, `"dropped"` — all
     hardcoded strings that work only for checkout queries.
   - Source patterns: `"pull_request"`, `"merge_request"`, `"commit"`, `"deploy"` in source.

   **`_relevance_score` (`detective.py:368–389`)** — hardcoded scoring:
   - Bonus for kind: `pr:+4, deploy:+3, error:+3, metric:+3, incident:+2, confirm:+1`.
   - Hard penalty: `-12` for `stock/fulfilled/shipped/carrier/package/fulfilment/shipment/
     tracking/missing from profile` keywords on checkout queries.
   - Hard bonus `+3` for EXACT strings: `"92%"`, `"61%"`, `"95.7%"` — literal checkout
     metric values hardcoded into a generic scoring function (`detective.py:387`).

3. **Narrative quality gate** (`synthesize.py:97–113`):
   LLM output accepted only if:
   - `len(text) >= SYNTH_NARRATIVE_MIN_CHARS = 900` chars
   - Contains `"## What happened"`
   - Has `≥4 F-cites` AND `≥2 E-cites`
   - Hits `≥ max(3, len(anchors)/2)` of mandatory anchor refs
   This gate is reasonable but the E-cites requirement (`≥2`) will fail silently when
   `event_scan` is None (no telemetry was admitted), causing fallback to the deterministic
   narrative.

4. **Fallback: `build_expanded_narrative` (`detective.py:629–687`)**:
   Deterministic code narrative. Has two more checkout-domain hardcoded strings:
   - `"The turning point aligns with a code change in the v2.2.1v window — "` — `detective.py:666`
   - `"The failure is concentrated on the bad release, not the prior version."` — `detective.py:613` (in `_telemetry_prose`)
   These strings appear in the output verbatim when the LLM narrative is rejected and the
   fallback runs — for ANY query, not just checkout queries. A query about Datadog monitor
   flapping will produce narrative mentioning "v2.2.1v window".

5. **NLI gate** (`synthesize.py:188`): called as `_nli_gate_chain(raw_chain, pack, kg)`.
   Root cause separately NLI-checked against `pack["facts"][:14]` + `pack["event_facts"][:8]`
   (`synthesize.py:193–199`).

6. **Confidence logic** (`synthesize.py:190–209`):
   - Starts from `debate_out["confidence"]`.
   - If `pass_rate < ANSWER_GROUNDING_DOWNGRADE (0.5)` → downgrade one level.
   - If root_cause not NLI-entailed AND confidence == "high" → cap to "medium".
   - Extra caveat rules in `investigate_all.py:472–481`: named tool < 34% of evidence → cap
     to "medium"; ≤4 survivors → low-evidence caveat.

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `SYNTH_MODEL` | `mistral-medium-2505` | `config.py:427` |
| `SYNTH_MAX_TOKENS` | `3200` | `config.py:584` |
| `SYNTH_NARRATIVE_MIN_CHARS` | `900` | `config.py:586` |
| `SYNTH_NARRATIVE_MAX_BEATS` | `10` | `config.py:585` |
| `SYNTH_DOSSIER_MAX_CHARS` | `90000` | `config.py:587` |
| E-cite floor (quality gate) | `2` | `synthesize.py:105` |
| F-cite floor (quality gate) | `4` | `synthesize.py:104` |
| Anchor hit floor | `max(3, len/2)` | `synthesize.py:111` |
| `"92%", "61%", "95.7%"` bonus | `+3` | `detective.py:387` |
| `DETECTIVE_PATH_PAIRS` | `3` | `config.py:588` |
| `DETECTIVE_SAMPLE_EVENTS` | `15` | `config.py:589` |
| Deploy integrations in path-pair | `{"github","gitlab","figma"}` | `detective.py:26` |

**AI-vs-ML split:**
- Dossier assembly, mandatory anchors, beat scoring: pure code (deterministic but
  hardcoded checkout-domain scoring).
- Narrative generation: AI (Mistral-Medium).
- Narrative quality gating: pure code.
- Fallback narrative: pure code (deterministic, checkout-domain strings embedded).
- `polish_narrative_cites`: pure regex.

**Gap — non-monotonic funnel (audit finding G5):**
`_pick_key_beats` uses `_relevance_score` which applies checkout-domain filters.
When a query touches checkout, stock/fulfilment signals are penalized by `-12` and
checkout conversion signals get +3 bonuses. But the VERSION SPLIT data (the actual
funnel counts: "reached checkout / added-to-cart") comes from the event_scan's
`version_breakdown`, not from the beat scoring. The funnel can be non-monotonic when the
event_scan counts events across different funnel positions without distinguishing them.
The narrative then cites these mixed counts in chronological order, producing the
"reached-checkout > added-to-cart" anomaly.

**Gap — timeline leads with unrelated signal (audit finding G6):**
`_ordered_fact_beats` (`detective.py:292–313`) uses the timeline's chronological order
first. The timeline is built from ALL timestamped survivors + bound nodes. Steiner-bridge
nodes (added to connect the graph, not because they are topically central) can receive
early timestamps and appear first in the timeline, then first in mandatory anchors, then
first in the LLM narrative. The `_beat_kind` scoring only demotes signals that match
hardcoded "not relevant" patterns; any early-timestamped Steiner bridge that doesn't
match a known demotion pattern will lead the narrative.

---

### R11 — NLI Gate (`synthesize.py:76–94`, `verifier.py:55–66`)

**Entry:** `synthesize.py:76–94` (`_nli_gate_chain`), called at `synthesize.py:188`.  
**AI vs ML:** ML-only (DeBERTa-v3-base-mnli-fever-anli, `verifier.py` via `get_pipe()`).

**Algorithm:**

1. For each `{claim, cite}` in `evidence_chain`:
   - If `cite` is in `valid` (the set of F-refs + E-refs), call `verifier.entailment_score(premise, claim)`.
   - Premise is built by `_premise_for(ref, pack, kg)` (`synthesize.py:47–69`):
     1. Check `event_premise[ref]` first — for E-refs this is the computed aggregate LINE
        (e.g. `"211 total events, 164 distinct users, 89 failures"`).
     2. Otherwise look up the signal node: try `normalized_text`, then `embed_text`,
        then `kg.label()`, then the jury `evidence_span` from the fact.
     3. Concatenate all non-redundant parts, deduped, longest-first, truncated to 1000 chars.
   - NLI score must be `>= ANSWER_NLI_ENTAIL_MIN = 0.5` for the claim to be flagged `entailed=True`.
   - **Premise is truncated to `NLI_MAX_CHARS = 400` chars** in `verifier.entailment_score`
     (`verifier.py:57`).
2. Returns `(out, checked, entailed, pass_rate)`.
3. Separately, root-cause sentence is checked against `facts[:14] + event_facts[:8]` via
   `max()` — highest single-premise entailment score wins (`synthesize.py:193–199`).
   `rc_grounded = rc_score >= 0.5`.

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `NLI_MODEL` | `MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli` | `config.py:238` |
| `NLI_MAX_CHARS` | `400` | `config.py:240` |
| `ANSWER_NLI_ENTAIL_MIN` | `0.5` | `config.py:494` |
| `ANSWER_GROUNDING_DOWNGRADE` | `0.5` | `config.py:522` |
| Root-cause facts window | `facts[:14] + event_facts[:8]` | `synthesize.py:195` |

**AI-vs-ML split:** 100% ML (DeBERTa-MNLI inference).

**Why 23% entailment — root cause analysis:**

There are three distinct mechanisms causing the 23% pass rate:

**Mechanism 1 — E-ref premise type mismatch.** For E-refs, the "premise" is the computed
aggregate line (e.g. `"211 total events, 164 distinct users, 89 failures, 122 successes"`).
The claim from synthesis is something like `"164 distinct users experienced a failed checkout
event"`. DeBERTa-MNLI is a three-way MNLI classifier trained on sentence-pair entailment, not
aggregate-vs-summary matching. A plain aggregate line does NOT entail a claim that references
a subset of it (`164 users` not entailed by `164 distinct users experienced a FAILED event`
vs `164 distinct users/customers`). These E-ref claims will show low entailment regardless of
correctness, inflating the failure count. The comment in `investigate.py:78–80` acknowledges
this: "A single event node can't entail an aggregate claim, so we NLI-check E-claims against
the computed line itself" — but even checking against the line produces low scores for
paraphrase-style claims because MNLI is not a paraphrase model.

**Mechanism 2 — Premise truncation at 400 chars kills signal nodes.** Many signal nodes have
rich `normalized_text` (500–1200 chars). The `_premise_for` function builds a combined
premise of up to 1000 chars but then `entailment_score` truncates the premise to
`NLI_MAX_CHARS = 400` chars (`verifier.py:57`). For a long signal about a promo validation
error (say 800 chars), the 400-char truncation drops the causal detail. The synthesis claim
("the v2.2.1 deploy caused promo validation errors") may appear in chars 450–600 of the
signal, which are cut off, so entailment fails. This is invisible in the output — the gate
just marks `entailed=False`.

**Mechanism 3 — Causal vs correlational gap.** R8 generates causal hypotheses by INFERENCE
from correlational evidence. A Jira ticket saying "PromoValidationError on v2.2.1" supports
the claim "PromoValidationError occurs on v2.2.1" (entails ~0.7). But the synthesis then
writes "The v2.2.1 deploy CAUSED the promo validation error" — the word "caused" introduces
a logical relationship not present in the source, and DeBERTa-MNLI will correctly assign low
entailment to causal claims that go beyond the source's content. This is the hardest mechanism
to fix: it reflects the fundamental gap between correlation evidence in the KG and causal
claims the user expects as an answer. The NLI gate is working correctly here; the problem is
that R8 is generating causal assertions from correlational facts.

**Root-cause NLI check design flaw:** The root-cause sentence is checked with `max()` over
14 F-premises (not AND-gated over all). A single weak premise can make `rc_grounded = True`
if any one of the 14 F-premises yields a score of 0.5. This means the check is very lenient
for the root cause — almost any root cause sentence will pass as long as one of the first
14 facts vaguely matches it. This allows a technically-wrong root cause to be reported as
"grounded" while the chain-level pass rate is 23%.

---

### R7.5 — Critic (`critic.py`) — FLAG-OFF by default

**Entry:** `critic.py:44–82`  
**AI vs ML:** jury (Ministral-3B LLM) + cosine score (ML) — same as R5b/R5c.

**Algorithm:**

1. `coverage_gaps` (`critic.py:15–28`): checks:
   - Anchor ENTITIES from `scope["anchors"]["entities"][:8]` — entity nodes with no neighbor
     among current survivors.
   - Priority INTEGRATIONS from `int_plan["integrations"][:5]` — integrations not represented
     in `surv_ints`.
2. `_gap_candidates` (`critic.py:31–41`): for entity gaps, fetches KG neighbors; for
   integration gaps, does semantic search via `lookup_tools.search_records`.
3. Each candidate batch goes through `score.score_nodes → JURY_SCORE_FLOOR filter → jury →
   reduce`, same pipeline as R5.
4. Loop: max 3 rounds, stops after 2 dry rounds (nothing fresh).

**Hardcoded params:**
| Param | Value | Location |
|---|---|---|
| `READ_CRITIC` | `0` (OFF) | `config.py:691` |
| `CRITIC_MAX_ROUNDS` | `3` | `config.py:692` |
| `CRITIC_STOP_DRY_ROUNDS` | `2` | `config.py:693` |
| `CRITIC_GAP_PULL_K` | `12` | `config.py:694` |
| Anchor entities window | `[:8]` | `critic.py:20` |
| Priority integrations window | `[:5]` | `critic.py:24` |

**AI-vs-ML split:**  
- Gap detection: pure code.
- Candidate retrieval: ML (cosine via `lookup_tools`) for integration gaps; graph BFS for
  entity gaps.
- Scoring, jury, reduce: same as R5 (AI + ML).

**Gap — critic is default-off and too narrow even when on:**  
The critic checks for anchor-entity coverage and integration plan coverage. But the audit's
missed integrations (Slack 52 signals, Confluence 63, Figma 50, Notion 45, GDrive 49) may
not appear as anchor entities and may not be in the top-5 integration plan entries (since
the integration plan is density-biased toward in-scope signals). An integration with zero
in-scope signals scores near zero in integration_plan and falls below position 5, so the
critic never fills its gap. The critic is additive and grounded (a genuine strength) but
its gap detection is blind to integrations that were never seeded into the plan.

---

## 2. AI-vs-ML Split Summary Table

| Stage | Module | AI component | ML / code component |
|---|---|---|---|
| R0.5 Think | `think.py:37` | Mistral-Small planning monologue | None |
| R8 Hypothesize | `investigate.py:136` | Mistral-Medium JSON hypothesis generation | Pure code evidence pack assembly; regex boilerplate dedup |
| R8 path-pairs | `detective.py:22` | None | Hardcoded integration-bucket code |
| R9 Debate | `debate.py:20` | Mistral-Medium PM/Eng debate | None |
| R10 Synthesize | `synthesize.py:135` | Mistral-Medium narrative + evidence chain | Deterministic fallback (`build_expanded_narrative`) |
| R10 beat scoring | `detective.py:368` | None | Hardcoded scoring with checkout-domain strings |
| R11 NLI gate | `synthesize.py:76` | None | DeBERTa-MNLI entailment scoring |
| R7.5 Critic | `critic.py:44` | Ministral-3B jury (same as R5) | Cosine scoring (same as R5a) |

---

## 3. All Hardcoded Params / Rules (complete table)

### Checkout-domain strings hardcoded into generic pipeline

| String / Pattern | Location | Problem |
|---|---|---|
| `"checkout success rate fell from \d+% to \d%"` | `investigate.py:23` | Boilerplate strip only works for checkout queries |
| `"multiple customers report[^.]*"` | `investigate.py:25` | Same |
| `"after the v2\.2\.1v deploy[^.]*"` | `investigate.py:26` | Version-specific; breaks for other deployments |
| `"promovalidation"` in `_beat_kind` | `detective.py:274,283` | Checkout-specific beat classification |
| `"success rate"`, `"conversion"`, `"fell from"`, `"dropped"` | `detective.py:285` | |
| `"cart total"`, `"postmortem"`, `"wrong when"` | `detective.py:287–288` | |
| `"92%"`, `"61%"`, `"95.7%"` bonus `+3` | `detective.py:387` | Literal metric values, hardcoded in scoring |
| `"The turning point aligns with a code change in the v2.2.1v window"` | `detective.py:666` | Verbatim version number in deterministic fallback narrative |
| `"The failure is concentrated on the bad release, not the prior version."` | `detective.py:613` | Always appended to telemetry prose regardless of query |
| `stock/fulfilled/shipped/carrier/package` penalty `-12` | `detective.py:381–385` | Only correct for checkout queries |

### Structural / numeric params

| Param | Value | File:line |
|---|---|---|
| `SYNTH_MODEL` | `mistral-medium-2505` | `config.py:427` |
| `EVIDENCE_PACK_TOP_K` | `30` | `config.py:582` |
| `EVIDENCE_TIMELINE_LIMIT` | `40` | `config.py:583` |
| `SYNTH_MAX_TOKENS` | `3200` | `config.py:584` |
| `SYNTH_NARRATIVE_MAX_BEATS` | `10` | `config.py:585` |
| `SYNTH_NARRATIVE_MIN_CHARS` | `900` | `config.py:586` |
| `SYNTH_DOSSIER_MAX_CHARS` | `90000` | `config.py:587` |
| `DETECTIVE_PATH_PAIRS` | `3` | `config.py:588` |
| `ANSWER_NLI_ENTAIL_MIN` | `0.5` | `config.py:494` |
| `ANSWER_GROUNDING_DOWNGRADE` | `0.5` | `config.py:522` |
| `NLI_MAX_CHARS` (premise truncation) | `400` | `config.py:240` |
| `NLI_MODEL` | `DeBERTa-v3-base-mnli-fever-anli` | `config.py:238` |
| Root-cause NLI window | `facts[:14] + event_facts[:8]` | `synthesize.py:195` |
| E-cite floor for quality gate | `2` | `synthesize.py:105` |
| F-cite floor for quality gate | `4` | `synthesize.py:104` |
| Anchor hit floor | `max(3, len/2)` | `synthesize.py:111` |
| Deploy integrations for graph chains | `{"github","gitlab","figma"}` | `detective.py:26` |
| Fail integrations for graph chains | `{"stripe","amplitude","mixpanel","posthog","sentry","zendesk","datadog"}` | `detective.py:27` |
| Beat scoring kind bonuses | `pr:+4, deploy:+3, error:+3, metric:+3, incident:+2` | `detective.py:372` |
| Source tier floor (code-type signals) | 3 vs 5 for customer-facing | `detective.py:346–359` |

---

## 4. How R8–R11 scope and traverse

R8–R11 are **not traversal stages** — they are reasoning-over-pre-assembled-evidence stages.
By the time R8 runs, ALL traversal is complete. The evidence pack is a fixed set of F-refs
(up to 30 survivors from R5c/R6/R7.5) plus E-refs (from event_scan, if it was admitted at
R5.5). No new nodes are fetched at R8, R9, or R10. R11 accesses only the KG for
`kg.signals.get(nid)` to retrieve premise text — a read-only lookup, not traversal.

The only stage in this group that can ADD evidence is:
- **R8.5 Agent** (`investigate_all.py:402–433`): ReAct loop with read-only KG tools.
  Agent-found node IDs are merged via `_merge_agent_facts` (`investigate_all.py:72–96`)
  into the evidence pack as additional F-facts BEFORE R9/R10 execute.
  (`investigate_all.py:436`: `detective_mod.enrich_evidence_pack` is called again after
  agent merge, but BEFORE R9 and R10 — this is where chains are built with the fuller
  node set.)
- **R7.5 Critic** (flag-off): adds survivors before R8 runs.

Therefore: if traversal failed to surface relevant signals at R2–R7, R8–R11 will reason
from incomplete evidence. The debate and synthesis LLMs have no way to know what was
missed.

---

## 5. Concrete Gaps + Where the Redesign Must Change Them

### Gap 1 — 23% claim entailment (NLI mechanism 1: E-ref type mismatch)
**Root cause:** E-refs use computed aggregate lines as premises. DeBERTa-MNLI is not a
paraphrase model and will fail on aggregate-vs-paraphrase claims (~0% of E-claims will
pass at 0.5 threshold).  
**Required fix:** Either (a) use a purpose-built claim-grounding model (MiniCheck/Vectara
HHEM as spec §4 prescribes) that handles aggregate premises, OR (b) generate the E-claim
text to exactly match (quote) the aggregate line rather than paraphrasing it, OR (c)
waive NLI checking for E-refs and flag them as "measured, not inferred" with a different
grounding tag.  
**Where to change:** `synthesize.py:_nli_gate_chain` (add E-ref bypass or different model),
`investigate.py:build_evidence_pack` (set event_premise to a form DeBERTa can process),
`verifier.py` (add MiniCheck path).

### Gap 2 — 23% claim entailment (NLI mechanism 2: premise truncation)
**Root cause:** `NLI_MAX_CHARS = 400` truncates signal text before DeBERTa sees it.
Many long signals contain the relevant claim-supporting clause in chars 400–1200.  
**Required fix:** Raise `NLI_MAX_CHARS` to at least 512 tokens (DeBERTa's actual context
window accepts 512 sub-word tokens, which is ~400 chars for dense text but up to ~1600
chars for sparse text). The real ceiling is DeBERTa's 512 subword limit; 400 chars is
a conservative proxy that is often too short.  
**Where to change:** `config.py:NLI_MAX_CHARS` (raise to 600–800 for the read path).

### Gap 3 — Root-cause NLI check is too lenient (max over 14 premises)
**Root cause:** `synthesize.py:193–199` uses `max()` — if ANY of the 14 F-premises yields
score ≥ 0.5, `rc_grounded = True`. A one-off weak match (say, a Slack message vaguely
mentioning "checkout") marks the root cause as grounded even if the root cause says
"v2.2.1 deploy broke promo validation."  
**Required fix:** Change from `max()` to a threshold-AND requirement: root_cause is
`rc_grounded` only if BOTH (a) at least 2 of the top-K premises score ≥ 0.5 AND (b) the
highest-scoring premise is from the hypothesized causal integration (not a tangential one).  
**Where to change:** `synthesize.py:193–199`.

### Gap 4 — Checkout-domain hardcodes in generic pipeline
**Root cause:** `_fact_fingerprint`, `_beat_kind`, `_relevance_score`, `build_expanded_narrative`,
`_telemetry_prose`, `_pick_path_pairs` all contain checkout-specific strings/regexes.
For any non-checkout query these produce wrong deduplication, wrong beat ordering,
wrong bonus/penalty, and verbatim "v2.2.1v" in the fallback narrative.  
**Required fix:**
- Replace hardcoded boilerplate patterns in `_fact_fingerprint` with query-derived
  patterns (extract domain-specific boilerplate from repeated substrings in survivors).
- Replace hardcoded beat kind classification strings with a query-token-driven approach:
  the `_beat_kind` "confirm" / "metric" / "error" buckets should match against
  query-extracted terms, not hardcoded checkout vocabulary.
- Remove "92%", "61%", "95.7%" literal bonuses entirely.
- Make the deploy/failure integration buckets in `_pick_path_pairs` configurable or
  derived from `integration_plan` (agent-aware, not hardcoded).  
**Where to change:** `detective.py:_fact_fingerprint` (lines 20–28),
`detective.py:_beat_kind` (lines 268–289), `detective.py:_relevance_score` (lines 368–389),
`detective.py:_pick_path_pairs` (lines 22–44), `detective.py:build_expanded_narrative` (line 666),
`detective.py:_telemetry_prose` (line 613).

### Gap 5 — Debate quality bounded by upstream traversal
**Root cause:** R9 receives the same (potentially thin) evidence pack as R8. If 259
relevant signals from 5 integrations were missed at traversal, the Engineer lens in R9
cannot challenge the proposed root cause with the missing evidence — it literally cannot
see it. The debate is a quality lens on WHAT WAS FOUND, not on WHAT WAS MISSED.  
**Required fix:** The debate prompt must explicitly list known missed integrations (from
`int_plan` and critic gap results) as a "missing data" input field. The Engineer lens
should be instructed to specifically call out coverage gaps in the named tools. This
does not give the debate access to the missing evidence, but it correctly flags confidence
as lower when high-priority integrations have zero coverage.  
**Where to change:** `debate.py:debate` (add missing-coverage field to user prompt),
`investigate_all.py:438–439` (pass int_plan + critic gap results to debate).

### Gap 6 — Non-monotonic funnel from mixed event_scan
**Root cause:** `events.py:scan` aggregates all "checkout/promo-related" telemetry events
into one `event_scan` dict. The version breakdown counts all event types (checkout_started,
checkout_completed, add_to_cart) together. When synthesis writes "N users failed checkout",
the underlying counts mix different funnel stages, producing non-monotonic percentages.  
**Required fix:** In `events.py:scan`, separate event counts by event NAME (funnel stage)
before rolling them up. The `by_event_name` field is already computed but is only used for
labeling — it must be used to SCOPE the failure/success counts per stage before passing to
synthesis.  
**Where to change:** `events.py:scan` and `events.py:evidence_lines` to separate per-stage
counting; `synthesize.py` quality gate to reject "reached-checkout > added-to-cart"
ordering.

### Gap 7 — Causal language in synthesis from correlational evidence (fundamental)
**Root cause:** R8 `_SYSTEM` instructs the model to "judge causality from the TIMELINE AND
CHAINS" but the chains it receives only cover the deploy→failure terminal pairs in
`_pick_path_pairs` (2–3 hardcoded pairs). The LLM generalizes "correlates with" to
"caused" in free-prose narrative generation. No rule prevents this.  
**Required fix:** The synthesis system prompt should forbid causal language
("caused", "led to", "resulted in") for claims supported only by temporal proximity or
SHARED_ENTITY edges, and require explicit weakened language ("correlates with", "coincided
with", "is associated with") instead. The NLI gate should have a stricter threshold (0.65+)
for sentences containing causal connectives. This aligns with the spec's "causality derived
at query time, never stored" principle — the read path should make explicit which inferences
are hypothesis-level vs evidence-level.  
**Where to change:** `synthesize.py:_SYSTEM` (add anti-causal language rule),
`investigate.py:_SYSTEM` (constrain assessment language in hypotheses),
`synthesize.py:_nli_gate_chain` (separate threshold for causal-language claims).

---

## 6. Summary of Biggest Issues (4-line version)

1. **23% NLI entailment is structural, not accidental**: E-ref premises are aggregate-computed
   lines that DeBERTa-MNLI cannot entail-match against paraphrased claims, premise truncation
   at 400 chars cuts signal content, and causal claims derived from correlational evidence are
   correctly rejected by the NLI model — three independent mechanisms all producing
   `entailed=False` for perfectly correct answers.

2. **Checkout-domain strings are hardcoded throughout the generic pipeline**: `_fact_fingerprint`,
   `_beat_kind`, `_relevance_score`, and the deterministic fallback narrative contain literal
   values ("v2.2.1v", "92%", "61%", "PromoValidationError") and checkout-specific boilerplate
   strips/bonuses that break every non-checkout query and make the pipeline appear to work only
   on the single scenario it was tuned for.

3. **R8–R11 reason only over what traversal already found**: the debate and synthesis LLMs have
   no way to know which integrations were missed at R2–R7; the Engineer lens in R9 cannot flag
   the absence of 51 GitHub commits or 52 Slack messages because those nodes were never surfaced,
   and the evidence pack they reason from is fundamentally incomplete for under-reaching queries.

4. **The root-cause NLI check is too lenient** (max over 14 premises, any single weak match
   qualifies as "grounded") while claim-level NLI is too strict for E-refs; fixing both requires
   using MiniCheck/HHEM for aggregate-claim grounding (as the spec already prescribes) and
   raising `NLI_MAX_CHARS` from 400 to match DeBERTa's actual context window.

---

*Written by C4-synth-debate-critic agent, 2026-06-06. All file:line references verified
against live codebase.*
