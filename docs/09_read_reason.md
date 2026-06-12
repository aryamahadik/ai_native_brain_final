# Read Path · Hypothesize → Debate → Synthesize → Case File

## Thesis

After the jury (R5) selects grounded survivors and PageRank (R4) bounds the traversal subgraph, this subsystem converts ~40 jury-filtered KG records into a PM-readable, fully cited root-cause case file — without fabricating a single causal link that is not grounded in the knowledge graph. Seven modules execute in a deterministic assembly line: `detective.py` packages the raw evidence into a chronological dossier with multi-hop graph chains and near-duplicate suppression; `debate.py` subjects the primary hypothesis to simultaneous PM (business impact) and Engineer (causation-vs-correlation) lenses in one LLM call, producing a categorical `high`/`medium`/`low` confidence that cannot flip between runs; `synthesize.py` hands the pre-built dossier to a large LLM and immediately NLI-checks the root-cause sentence against the evidence it cites, with a structural confidence floor that survives DeBERTa noise; `casefile.py` parses the LLM output into a single canonical contract — verdict, timeline role tags, ruled-out panel, arithmetic check, follow-up memory — so every widget derives from one parse of the final narrative; `reasoner_prompt.py` provides the 315-line investigator doctrine that turns the synthesis model into a disciplined forensic analyst with 16 numbered rules; `critic.py` runs a flag-gated gap-fill loop that forces uncovered anchor entities and named integrations through the same full jury gate before synthesis; and `digest.py` builds a numbered stage ledger of what each pipeline step actually established, injected verbatim into the dossier so the synthesizer cannot contradict its own prior stages. The combined moat is architectural, not prompt-level: grounded facts are stored, causal claims are derived at query time with a receipt, and every surface the PM reads — narrative, badge, timeline, ruled-out section — comes from a single source of truth that has been NLI-gated, debate-gated, and arithmetic-checked before it ships.

---

## Architecture & data flow

The seven modules execute sequentially, each building on the previous stage's output. No module writes to ArcadeDB; all operate on the in-memory evidence pack assembled by the retrieval and jury stages.

```
R7 PCST bound output
  (kg, pack, bound, reduced, r8_hypotheses)
         │
         ▼
[R7.5]  detective.enrich_evidence_pack()
         ├─ build_chronological_timeline()    → pack["timeline"]
         ├─ build_graph_chains()              → pack["graph_chains"]
         ├─ format_bound_edges()             → pack["bound_edge_lines"]
         └─ format_telemetry_samples()       → pack["telemetry_sample_lines"]
         │
         ▼
[R9]    debate.debate()
         ├─ formats F-facts + E-lines + timeline + graph chains into user prompt
         ├─ ONE gpt-oss-120b call (JSON mode, 800 max tokens)
         └─ → {pm_view, eng_view, counter_evidence, missing_data,
               confidence: "high"|"medium"|"low"}
         │
         ▼
[R10]   synthesize.synthesize()
         ├─ detective.build_dossier()         → 90k-char synthesis context
         ├─ detective.build_mandatory_anchors() → forced citation beats
         ├─ detective._telemetry_prose()      → measured impact paragraph
         ├─ _structural_confidence()         → deterministic evidence-floor check
         ├─ llm.complete_stream()            → raw LLM markdown + casefile JSON block
         ├─ casefile.parse_trailer()         → (clean_narrative, trailer_dict)
         ├─ _narrative_quality_ok()          → accept or fall back to deterministic
         ├─ detective.polish_narrative_cites() → normalize (F#) citation format
         ├─ casefile.extract_verdict()       → root_cause string
         ├─ verifier.entailment_scores()     → batched NLI on (premise, claim) pairs
         └─ casefile.build()                 → case_file contract
         │
         ▼
[contract] casefile.build()
         ├─ extract_cited_refs()             → ordered refs_used list
         ├─ derive_classes_from_narrative()  → composition-derived ref_classes
         ├─ normalize_classes(trailer)       → trailer overrides per ref
         ├─ derive_ruled_out()               → grounded ruled-out panel (no LLM)
         └─ check_arithmetic()              → percentage self-check
         │
         ▼
investigate_all.py persists case_file + events → server.py
         ├─ SSE stream: root_cause / confidence / narrative / evidence_chain
         │               / case_file / grounding → frontend Investigation.js
         └─ thread memory: [MEASURED NUMBERS] + [EVIDENCE FRAME] for follow-ups
```

**Supporting modules woven throughout:**

- `reasoner_prompt.SYSTEM` — imported by `synthesize.py` as the verbatim system prompt for the R10 LLM call.
- `critic.fill_gaps()` — called between R7 and R8 (flag-gated, `READ_CRITIC=0` default); appends to `survivors` before synthesis.
- `digest.summarize()` — called after each of six stages (decompose, scope, jury, events, hypothesize, debate); `format_log()` appended to the dossier in `detective.build_dossier()`.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`detective.py`](files/read_reason/detective.md) | Evidence dossier builder: timeline, graph chains, beat selection, mandatory anchors, fallback narrative, citation normalization | Multi-hop KG path traces with verbatim evidence spans — cross-integration chains the LLM is handed, not asked to infer |
| [`debate.py`](files/read_reason/debate.md) | R9 adversarial review: PM vs Engineer dual-lens pressure test, categorical confidence gate | Forces simultaneous causation challenge and business-impact lens; confidence is a three-value categorical lock, not a float |
| [`synthesize.py`](files/read_reason/synthesize.md) | R10 cited synthesis + R11 NLI ground-gate: orchestrates all downstream modules, calls the final LLM, NLI-checks every cited claim | Structural confidence floor survives DeBERTa noise; deterministic fallback narrative requires zero retries |
| [`casefile.py`](files/read_reason/casefile.md) | One-Brain contract: parse trailer, classify refs, ruled-out panel, arithmetic check, timeline filter | Single parse of the final narrative drives every widget — verdict, timeline badges, ruled-out, follow-up memory |
| [`reasoner_prompt.py`](files/read_reason/reasoner_prompt.md) | ATMOSPHOR system prompt (315 lines): 16-rule operating doctrine for the synthesis LLM | Separates adaptive structure from fixed honesty rules; specific-attribution rule closes the "version-cohort vs named-mechanism" overclaiming bug |
| [`critic.py`](files/read_reason/critic.md) | Flag-gated completeness critic: gap-fill loop for uncovered anchors and integrations | Every gap-fill candidate passes the full jury→reduce gate — no shortcut evidence path |
| [`digest.py`](files/read_reason/digest.md) | Inter-stage ledger: factual one-sentence summaries per stage, injected as ground-truth constraint for R10 | Pure-template replacement of serial LLM calls eliminates front-of-pipeline latency at zero quality cost |

---

## Deep dive

### `detective.py` (~732 lines)

`detective.py` is the evidence packager that runs at R7.5, before any LLM sees the evidence. Its central job is to convert the raw jury survivors and PCST subgraph into structured artifacts — a chronological timeline, trust-weighted multi-hop graph chains, ordered edge listings, sample telemetry rows, and 10 ranked key beats — so the synthesis LLM receives a single coherent case file rather than a bag of disconnected records.

The cleverest mechanism is `build_graph_chains`: it calls `tools.find_path(kg, a, b)` on up to three terminal pairs (selected by partitioning into deploy-side vs failure-side integrations, then taking the widest temporal span), producing hop-by-hop chain strings like `F1 [github/commits/cart-bug-fix…] --SHARED_ENTITY--> F4 [stripe/charges…] "SAVE20 invalid"`. These chains are handed verbatim to both debate (R9) and synthesis (R10) — the LLM is told what path exists, not asked to infer it from raw records. A second key mechanism is the `_body_key`/`_metric_key`/`_METRIC_BOILER` near-duplicate suppression that strips incident boilerplate (e.g., a "success rate fell from 92% to 61%" sentence that appears identically in Slack, Notion, Jira, and Sentry) before the beat-selection stage, preventing the entire 10-beat budget from being consumed by repetitions. The `_telemetry_refs` function computes E# assignments by simulating the `events.evidence_lines()` ordering at documentation time rather than using hardcoded offsets, closing the prior bug where `E3` pointed at the wrong stat whenever the actor line was absent. Every function in this module is fully deterministic — no models, no random state.

### `debate.py` (59 lines)

`debate.py` implements R9 in a single structured LLM call: it assembles the full grounded facts block, E-line telemetry, timeline, and graph chains into a labelled user prompt, then calls gpt-oss-120b with `json_mode=True` and `max_tokens=800`. The system prompt instructs the model to inhabit two contradictory expert stances simultaneously — a PM assessing real business impact with specific user counts and timestamps, and an Engineer challenging whether the timeline shows cause before effect and whether graph chains structurally support the link (e.g., `deploy→SHARED_ENTITY(v2.2.1)→error-spike`).

The categorical confidence lock is the most defensible design choice: `conf = str(out.get("confidence", "medium")).strip().lower()` followed immediately by `if conf not in ("high", "medium", "low"): conf = "medium"`. This forces the output into exactly three values before it leaves the function, closing the `high↔medium` confidence flip previously observed across identical runs (a float confidence varies with temperature and token sampling; a three-way categorical label does not). A network failure returns `{"confidence": "medium", "missing_data": "Review unavailable."}` — the investigation continues rather than crashing, with the failure conservatively reflected in the output.

### `synthesize.py` (~381 lines)

`synthesize.py` is the R10/R11 stage that produces the final cited narrative. Before calling the LLM, `_structural_confidence` computes a deterministic evidence-floor: if the top version has ≥85% failure rate across ≥50 events with ≥30 failures, and the healthy comparison version has ≤15% failure rate, and failures are corroborated across ≥3 independent tools, the function returns `"high"` — structural proof that does not require NLI validation. This structural target is injected into the synthesis prompt so the model echoes it, producing a stable badge across runs. After the LLM responds, `_narrative_quality_ok` rejects output shorter than `SYNTH_NARRATIVE_MIN_CHARS` (900 chars) or with fewer than 3 `(F#)/(E#)` citations, falling back to the deterministic narrative built by `detective.build_expanded_narrative` — no retry LLM call needed.

The NLI gate runs in one batched DeBERTa-MNLI pass (Phase 4 optimization — was one call per pair). Crucially, `_n(d, k, default)` uses an explicit `None` check rather than `v or default`, because a legitimate `0.0` failure rate is falsy and `(x or default)` would corrupt it — the exact bug that previously caused the confidence-flip regression. The module's one exported function returns `root_cause`, `confidence`, `narrative`, `evidence_chain`, `ruled_out`, `caveat`, `case_file`, `grounding`, `reasoning`, and `evidence_payload` (the exact prompt for audit).

### `casefile.py` (~328 lines)

`casefile.py` is the deterministic post-processing layer that produces the One-Brain contract. `parse_trailer` splits the LLM output into clean narrative and the fenced `casefile` JSON block (keeping only the last match to handle mid-prose emissions). `derive_ruled_out` replaces the old `_ruled_out_llm` call entirely: it reads R8's pre-built `evidence_against` refs and `rationale` directly, applying doctrine 10.9 — a hypothesis is `"ruled out"` only when `assessment == "ruled_out"` AND counter-evidence refs exist; otherwise it is `"unsupported by the current evidence"` (absence of support is not disconfirmation).

`derive_classes_from_narrative` is the zero-cost composition-derived fallback for `ref_classes`: it walks section headers (`_HDR_RE` matches both `#` and `**Bold:**` styles) and assigns classes from keyword tuples (`"could break"` → falsifier; `"prior context"` → background; `"impact"` → impact), with `_PRETRIG_CUE` regex overriding to `"pre_trigger"` at sentence level. The priority ranking `_CLASS_RANK = {"pre_trigger": 5, "falsifier": 4, "background": 3, "impact": 2, "causal": 1}` ensures the highest-significance role wins when a ref appears in multiple sections. `check_arithmetic` independently recomputes every `"X of Y ... Z%"` and `"Of Y ..., X failed ... Z%"` pattern in the narrative, flagging mismatches over 0.75 percentage points as a `caveat` field — catching the most common quantitative hallucination pattern before it ships.

### `reasoner_prompt.py` (~318 lines)

`reasoner_prompt.py` exports one constant — `SYSTEM` — a 315-line verbatim system prompt that governs R10. It is kept as a standalone module so it is edited as-is, never compacted into f-strings. The core architectural insight is the two-layer discipline split: Layer A (adaptive — structure, scope, depth, visual placement) vs Layer B (fixed — every honesty rule, never relaxed). Section 8.4's **specific-attribution rule** is the single most important guard against overclaiming: the model must distinguish total failures, version-cohort failures, and failures matching the specific named mechanism, and use only the third number for the coverage claim. Section 7.2 mandates a pre-trigger scan over ALL referenced records — not just the timeline — before writing "no pre-trigger errors exist," closing the failure mode where a pre-trigger-dated record is cited in an alternative-hypothesis sentence while the main narrative claims none exist. Section 13.6 requires collapsing cross-tool mirrors of the same underlying event to independent reports before claiming breadth ("reported by 6 sources"). The 16-section self-check at Section 16 must run before every response.

The prompt works only because it sits on top of a grounded evidence pack: the `(F#)` citations the model is required to include reference real KG nodes with receipts. Copying the prompt without the KG infrastructure degrades it to a formatting instruction over hallucinated content.

### `critic.py` (83 lines)

`critic.py` runs between R7 and R8 when `READ_CRITIC=1`. `coverage_gaps` checks whether any of the first 8 anchor entities has zero survivor neighbors in the KG (graph-hop test, more precise than label matching) and whether any of the first 5 priority integrations is absent from `surv_ints`. For each gap, `_gap_candidates` uses two retrieval strategies: entity gaps use `kg.neighbors(eid)` filtered to signal nodes (the KG's entity resolution already collapsed cross-tool mentions into one canonical node, making this the highest-precision path); integration gaps use `lookup_tools.search_records` with `integrations=[gap_id]` and semantic ranking.

The loop-until-dry runs up to `CRITIC_MAX_ROUNDS=3` iterations, stopping early after `CRITIC_STOP_DRY_ROUNDS=2` consecutive empty rounds. Every candidate passes through `score.score_nodes` (EmbeddingGemma floor 0.45) → `jury.judge` (ministral-3b swarm, temp=0) → `reduce.reduce` (ml≥floor AND ≥2/3 consensus AND verbatim evidence_span). Nothing enters the evidence set without the full gate. The module is purely additive — it never removes or re-scores existing survivors — making it safe to enable or disable without affecting baseline results.

### `digest.py` (~80 lines)

`digest.py` accumulates one factual sentence per pipeline stage into a numbered `STAGE LOG` that is injected verbatim into the `build_dossier` output under the heading `"STAGE LOG (must stay consistent):"`. The original design made a Mistral-Small call per stage; this was the dominant cause of front-of-pipeline latency and was replaced with a pure-template `_template(stage, p)` function that produces identical factual content deterministically. The scope branch explicitly logs `named_integration` (e.g., "named tool stripe"), so if the scope stage anchored to a specific tool, the synthesizer cannot report conclusions rooted in a different integration. The raw `digests` list is persisted with the investigation result and re-injected into follow-up context by `server.py`, so a follow-up question can be answered from the original pipeline's exact numbers without re-running.

---

## Moats in this subsystem

- **Multi-hop cross-integration chains, grounded in KG edge receipts.** `build_graph_chains` traces `deploy→SHARED_ENTITY→failure→TEMPORAL_NEAR→error` paths using only edges that were written to `kg_edges` with `evidence_span`, `confidence`, and `source_signal_id`. The LLM at R10 is handed the literal chain text — not asked to infer it. No embedding-only competitor can produce a cited `"F1 --SHARED_ENTITY(v2.2.1v)--> F4"` path without a graph to traverse.

- **Categorical confidence lock eliminates the flip.** Debate output is forced into exactly `"high"`, `"medium"`, or `"low"` before it leaves `debate.py`. The same logic in `synthesize.py` propagates this categorical value rather than any float, closing the `high↔medium` run-to-run flip documented in CLAUDE.md §0d. Proof: the fix was verified byte-identical across repeated investigations on identical data.

- **Structural confidence floor survives NLI noise.** `_structural_confidence` in `synthesize.py` produces a `"high"` floor when failure concentration is ≥85% on one version across ≥3 tools — this is structural proof that DeBERTa-MNLI (trained on NLI pairs, not investigative prose) would score near 0. The "grounding weak" caveat is explicitly blocked when this floor applies, preventing correct answers from being unfairly demoted.

- **Zero-fabrication ruled-out panel.** `derive_ruled_out` in `casefile.py` replaces a second LLM call (`_ruled_out_llm`, deleted) that routinely invented plausible-sounding verification claims. Every ruled-out entry now cites `evidence_against` refs traceable to source signals. Doctrine 10.9: `"ruled out"` requires a contradicting record; absence of support yields `"unsupported"`.

- **One-Brain contract: single parse drives every widget.** `casefile.build` is called once from `synthesize.py`; its output drives the verdict widget, timeline role badges, ruled-out panel, and follow-up memory. The old design had separate LLM calls per widget — divergence was inevitable. Now what the narrative says is what every panel shows.

- **Arithmetic self-check as a quantitative hallucination guard.** `check_arithmetic` independently recomputes every `X of Y ... Z%` claim in the narrative before it ships. Mismatches over 0.75 pp surface as a `caveat` field — catching a class of errors (plausible-looking but arithmetically wrong fractions) that no qualitative NLI check would catch.

- **Specific-attribution rule (Section 8.4) closes coverage overclaiming.** The reasoner doctrine requires distinguishing total failures vs version-cohort failures vs failures matching the named mechanism, and using only the third for the coverage claim. Without this rule, "v2.2.1 caused 183 failures" conflates the 183 version-tagged failures with the 62 that actually contained `PromoValidationError` — a 3x overstatement.

- **Inter-stage ledger prevents self-contradiction.** `digest.py` records the jury count, scope size, telemetry tally, and named tool as explicit constraints in the synthesis dossier. The synthesizer cannot report "no stripe data" when the scope log says "named tool stripe." Original serial LLM-per-stage design was refactored to pure templates at zero quality cost, eliminating the dominant front-of-pipeline latency.

- **Full jury gate on gap-fill candidates.** `critic.py` forces every gap-fill signal through EmbeddingGemma floor + ministral-3b jury + verbatim evidence_span reduce before adding it to the evidence set. The "right integration" is not sufficient — there is no shortcut evidence path.

- **Deterministic fallback narrative — zero LLM dependency for the prose skeleton.** `detective.build_expanded_narrative` produces a complete, phase-structured, date-accurate Markdown case file from pure code. If the synthesis LLM fails or is rejected by the quality gate, the product returns a cited answer — same beats, same impact paragraph, same citations — without a retry LLM call.

---

## For the website

- **"Cross-tool root cause in one cited timeline."** Atmos automatically traces a GitHub deploy through to Stripe charge failures and Sentry errors, presenting the complete chain as a cited, chronological case file. Every bullet is tied to a real record (`F#`) or measured count (`E#`) with a timestamp — not a vague AI summary of retrieved text.

- **"Two experts pressure-test every verdict before you see it."** A PM lens checks real business impact (who is affected, how many, what the business cost is) and an Engineer lens challenges causation vs. correlation (does the timeline show cause before effect? do graph chains structurally support the link?). The confidence badge on your answer is backed by this adversarial review, not optimistic model prose. Proof: the confidence badge and the narrative always agree because both derive from the same categorical calculation.

- **"Confidence that moves with the evidence — honestly."** Atmosphor's `high`/`medium`/`low` badge derives from an explicit 10-factor checklist: an inferred trigger caps at medium; pre-trigger evidence caps at medium; compounding weaknesses force low. The badge and the prose always agree, because the doctrine derives both from the same named factors. The badge/prose mismatch that previously shipped was fixed by encoding Section 6.4 and verified across all nine anti-hallucination test cases.

- **"Ruled out means ruled out."** When Atmos eliminates a hypothesis, it shows you the specific counter-evidence that disproves it — sourced from the investigation's grounded hypothesis ledger. The distinction between "ruled out" and "unsupported by the current evidence" is a precision commitment: absence of data is not the same as disconfirmation.

- **"Arithmetic is checked before it ships."** Atmos independently verifies every percentage claim in its own output, catching the most common quantitative hallucination pattern — plausible-sounding but arithmetically wrong fractions — and surfacing mismatches as explicit caveats before the answer reaches the user.

- **"Always a cited answer, even when the AI is down."** The deterministic fallback narrative means the product returns a properly structured, date-accurate case file from pure code if the synthesis LLM fails — same citations, same phase structure, same impact paragraph. No quality cliff between "LLM worked" and "LLM failed."

- **"The detective that tells you when it doesn't know."** The doctrine has a named outcome for inconclusive evidence: present observations separately, set confidence LOW, and declare it correct and valuable. A system that honestly says "I cannot determine the root cause from available signals" is more trustworthy — and more actionable — than one that always produces a confident story.
