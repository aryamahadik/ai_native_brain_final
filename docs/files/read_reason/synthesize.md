# synthesize.py — R10 cited synthesis + R11 NLI ground-gate

**`brain/read/synthesize.py`** · Read Path — Hypothesize → Synthesize subsystem · ~381 lines · **system python3** (spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server; the read path runs in system python3 with torch/EmbeddingGemma).

---

## What it is

`synthesize.py` is the final reasoning stage of the Investigator. It takes the grounded evidence pack assembled by R8 (hypothesize) and the PM⚔Engineer debate (R9), hands it to a large LLM along with a full detective dossier, and receives back a flowing markdown narrative that cites every claim to a specific grounded record. Before returning, the module runs a batched DeBERTa-NLI gate that checks whether the root-cause sentence is actually entailed by the evidence it cites, suppresses confidence if NLI disagrees (unless the structural evidence is overwhelmingly strong), and assembles the One-Brain case-file contract so every widget, timeline panel, and follow-up memory derives from the same single source of truth: the narrative itself.

For the product, this is what turns ~40 jury survivors spanning 10+ integrations into a PM-readable cited case file with a verdict, a confidence badge, a ruled-out panel, and a tagged timeline — without fabricating a single causal link that isn't grounded in the KG.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` at stage R10, after `hypothesize.py` (R8) and the PM⚔Engineer debate agent (R9). Called as `synthesize(kg, query, r8, debate_out, stage_digests, bound, agent_out, on_reasoning=…)`.

**Calls / imports:**
- `brain.verifier` — `verifier.entailment_scores(pairs)` (DeBERTa-NLI batched; same write-path gate reused here).
- `brain.read.llm` — `llm.complete_stream(…)` (streaming call to the configured FINAL_MODEL, default `moonshotai/kimi-k2.6`).
- `brain.read.detective` — `build_dossier`, `build_mandatory_anchors`, `build_evidence_chain_from_pack`, `build_expanded_narrative`, `polish_narrative_cites`, `_telemetry_prose`.
- `brain.read.viz` — `viz_mod.chart_menu(…)` for the pre-computed chart selection menu.
- `brain.read.casefile` — `parse_trailer`, `derive_ruled_out`, `extract_verdict`, `check_arithmetic`, `cited_sentences`, `build` (the One-Brain contract assembler).
- `brain.read.reasoner_prompt` — the verbatim `ATMOSPHOR` system prompt given to the LLM, imported as `_SYSTEM`.
- `brain.config` — all knobs (`FINAL_MODEL`, `SYNTH_TEMP`, `SYNTH_MAX_TOKENS`, `ANSWER_NLI_ENTAIL_MIN`, `ANSWER_GROUNDING_DOWNGRADE`, `SYNTH_NARRATIVE_MIN_CHARS`, `STRUCT_CONF_*`).

**Downstream consumers:**
- `investigate_all.py` receives the returned dict and streams it as SSE events (`root_cause`, `confidence`, `narrative`, `evidence_chain`, `case_file`, `grounding`, etc.).
- `server.py` persists the `case_file` and `events` (measured numbers) alongside the investigation so follow-up `/api/chat` calls can inject `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` context into the next turn.
- `components/Investigation.js` (frontend) renders `narrative` as markdown, `case_file.ref_classes` as timeline role badges (`causal`/`background`/`pre_trigger`/`falsifier`/`impact`), `ruled_out` as the Ruled-Out panel, and `confidence` as the badge.
- `components/CaseReport.js` uses `case_file` for the full dynamic report.

---

## Code walkthrough

### `_premise_for(ref, pack, kg)` — resolve a citation to its source text

```python
def _premise_for(ref, pack, kg):
    ep = (pack.get("event_premise") or {}).get(ref)
    ...
    cands.append((s.get("normalized_text") or "").strip())
    cands.append((s.get("embed_text") or "").strip())
    ...
    return " ".join(parts)[:1000]
```

Given a ref key like `"F3"` or `"E2"`, returns the best available premise text for that evidence record — used as the NLI "premise" when checking claims against their citations. Priority order: (1) `pack["event_premise"]` (pre-built for telemetry refs), (2) `kg.signals` for the signal's `normalized_text` and `embed_text`, (3) `kg.label(nid)`, (4) any `quote` field in `pack["facts"]` for that ref. Candidates are collected, deduplicated (drops a candidate that is a substring of one already included — avoids padding short labels with themselves), sorted longest-first, then joined and truncated to 1000 characters. Returns `""` if the ref is unresolvable.

### `_downgrade(conf)` — one-step confidence demotion

```python
def _downgrade(conf):
    return {"high": "medium", "medium": "low", "low": "low"}.get(conf, "low")
```

A simple lookup table for single-level demotion: `high→medium`, `medium→low`, `low` stays. Used if needed by downstream logic (not called in the current main path; kept as a utility for future partial-trust paths).

### `_nli_gate_chain(chain, pack, kg)` — batch NLI-check the evidence chain

```python
def _nli_gate_chain(chain, pack, kg):
    ...
    scores = verifier.entailment_scores(pairs)    # Phase 4: ONE batched pass
    ...
    return out, checked, entailed, pass_rate
```

Takes the raw evidence chain (list of `{claim, cite}` dicts) and NLI-checks every claim that has a valid citation. The key design points:

- **One batched DeBERTa pass.** All `(premise, claim)` pairs are collected first, then sent to `verifier.entailment_scores` in a single call (Phase 4 optimization — was one NLI call per pair). This reuses the same DeBERTa-MNLI model that gates triples in the write path, so there is no extra model or cost.
- **Gate threshold `ANSWER_NLI_ENTAIL_MIN = 0.5`.** Entailment score ≥ 0.5 → `entailed=True`; below → `entailed=False` (the claim stays in the chain but the grounding flag is set).
- **Ungated claims** (no valid citation in `pack["ref_to_id"]` and not in `event_premise`) get `entailed=None` — they are not counted against the pass rate.
- Returns the annotated chain, `checked` count, `entailed` count, and `pass_rate = entailed/checked`.
- `tmap` from `detective_mod.build_ref_time_map(pack)` attaches `timestamp` to each chain entry for the timeline renderer.

### `_narrative_quality_ok(text, pack, query)` — LLM output gate

```python
def _narrative_quality_ok(text, pack, query):
    if not text or len(text) < config.SYNTH_NARRATIVE_MIN_CHARS:
        return False
    cites = len(re.findall(r"\((?:F|E)\d+\)", text))
    return cites >= 3
```

Rejects LLM output that is either too short (`< SYNTH_NARRATIVE_MIN_CHARS`, default 900 characters) or essentially un-grounded (fewer than 3 `(F#)/(E#)` citations). The comment in the code is explicit about what it deliberately does NOT check: no required section headers, no minimum E-cite count, no anchor coverage threshold. A sparse-telemetry incident legitimately cites no E-refs; the model's composition is adaptive (Part 1/13 of the reasoner doctrine). Rejected prose triggers the deterministic fallback.

### `_structural_confidence(pack)` — evidence-structure confidence floor

```python
def _structural_confidence(pack):
    ...
    strong_version = (
        _n(top, "failure_pct", 0.0) >= config.STRUCT_CONF_FAIL_PCT       # ≥85%
        and _n(top, "total", 0) >= config.STRUCT_CONF_MIN_VERSION_TOTAL   # ≥50 events
        and _n(top, "failure", 0) >= config.STRUCT_CONF_MIN_FAILURES      # ≥30 failures
        and _n(healthy, "total", 0) >= 30
        and _n(healthy, "failure_pct", 100.0) <= config.STRUCT_CONF_HEALTHY_PCT)  # ≤15%
    tools_with_failures = sum(1 for x in ... if _n(x, "failure", 0) > 0)
    if strong_version and tools_with_failures >= config.STRUCT_CONF_MIN_TOOLS:  # ≥3
        return "high"
    return None
```

The key design insight here is that **DeBERTa-MNLI scores correctly-written investigative prose near 0** — it is a contradiction/entailment classifier trained on NLI pairs, not a claim-grounding tool for narrative prose. So when the evidence structure itself is a "smoking gun" — a near-total failure concentration (≥85%) on one specific version build with at least 50 events and 30 failures on that version, plus a clean comparison build (≤15% failure rate) corroborated across at least 3 independent tools — that is structural proof that does not require NLI to validate. This function returns `"high"` only for this case; `None` otherwise.

The `_n(d, k, default)` helper is notable: it uses an explicit `None` check (`return default if v is None else v`) rather than `v or default`. The comment explains why: a legitimate `0` or `0.0` is falsy, and an `(x or default)` idiom would corrupt it (a bug that was found and documented as the source of a prior confidence-flip regression).

### `synthesize(kg, query, r8, debate_out, …)` — the main function

This is the only exported function. Its logic flows in clear phases:

#### Phase A: no-hypothesis fast exit

```python
primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]), ...)
if primary is None:
    return {"root_cause": "Inconclusive ...", "confidence": "low", ...}
```

If R8 produced zero hypotheses (no grounded evidence), returns an honest "Inconclusive" dict immediately — no LLM call, no fabrication.

#### Phase B: deterministic pre-narrative setup

```python
r8_statement = str(primary.get("statement", "")).strip() or "Inconclusive."
root_cause = r8_statement
verdict_source = "hypothesis"
fallback_narrative = detective_mod.build_expanded_narrative(pack, query, root_cause)
fallback_chain = detective_mod.build_evidence_chain_from_pack(pack, query=query)
ruled_out = casefile.derive_ruled_out(r8["hypotheses"], r8.get("primary"))
```

Before the LLM is called, a fully deterministic fallback narrative and evidence chain are built. `ruled_out` is derived deterministically from R8's per-hypothesis evidence ledger — the old `_ruled_out_llm` (a separate LLM call that fabricated verification claims and could contradict the final prose) was deleted in Phase 1 (One Brain).

#### Phase C: LLM synthesis call (conditional on `llm.have_keys()`)

```python
dossier = detective_mod.build_dossier(...)
anchors = detective_mod.build_mandatory_anchors(pack, query)
tel = detective_mod._telemetry_prose(pack)
menu = viz_mod.chart_menu(kg, query, pack, bound or {}, r8.get("hypotheses"), pack.get("event_scan"))
```

The dossier, mandatory anchors (the grounded records the model must engage with), telemetry prose, and a chart menu (pre-computed, the model only chooses placement) are assembled before the prompt.

```python
_sc_pre = _structural_confidence(pack)
_tgt = (("high" if (pack.get("event_scan") or {}).get("top_errors") else "medium")
        if _sc_pre == "high" else None)
```

A deterministic confidence target (`_tgt`) is injected into the prompt when structural evidence warrants it. If the structure is strong AND named error mechanisms exist, `_tgt = "high"`; strong structure without errors → `"medium"`. This target is stated explicitly in the user message so the model echoes it, making the confidence badge consistent with the prose run-to-run (the old model hedging freely caused badge/prose mismatches across runs).

The user message (`user`) is a structured multi-section string containing:
- The query.
- Numbered grounded records (the mandatory anchors with `(F#)/(E#)` cite keys).
- Telemetry summary.
- Measured counts (M-lines: exact DB counts from the evidence agent with window attribution).
- A NUMBERS DISCIPLINE block: instructs the model to lead with version concentration, label different failure totals distinctly, and use exact identifier strings verbatim (e.g. `v2.2.1V`, never `v2.2.1`).
- The confidence target (if determined) or a calibration instruction.
- The primary hypothesis and the list of hypotheses to rule out.
- The full dossier.
- The chart menu (only real pre-computed charts; the model chooses placement via `[[CHART:ref]]` markers).
- Prior-context expectation (instructs the model to surface pre-incident records in their own section per doctrine 14.1).
- The `casefile` machine trailer instruction: after the full prose, append exactly one fenced `casefile` JSON block with `verdict`, `confidence`, and `ref_classes` (one entry per cited ref, each classified as `causal`/`background`/`pre_trigger`/`falsifier`/`impact`).

```python
out = llm.complete_stream(user, model=config.FINAL_MODEL, system=_SYSTEM,
                          json_mode=False, max_tokens=config.SYNTH_MAX_TOKENS,
                          temperature=config.SYNTH_TEMP, reasoning_effort="high",
                          on_reasoning=_capture, default=None)
```

The model (`moonshotai/kimi-k2.6` by default, env-overridable to `gpt-oss-120b`) writes in **raw markdown prose** (`json_mode=False`). The verbatim `_SYSTEM` prompt (the ATMOSPHOR reasoner doctrine) is passed unchanged. Temperature is `SYNTH_TEMP = 0.4` (lowered from 0.73 to reduce run-to-run prose drift — version strings, recomputed percentages — while keeping natural phrasing). `on_reasoning=_capture` streams the model's live chain-of-thought (`reasoning_content`) into `_rbuf` for display in the investigation timeline and for persistence in the thread.

```python
cand, trailer = casefile.parse_trailer(raw_out)
if cand and _narrative_quality_ok(cand, pack, query):
    narrative = cand
    synth_status = "ok"
else:
    trailer = None
    synth_status = ("empty" if not cand else f"gate_failed:len={len(cand)},cites=...")
    print(f"[synth] model narrative REJECTED → deterministic fallback ...", flush=True)
```

`parse_trailer` splits the raw LLM output into the prose (`cand`) and the machine trailer JSON. If the prose passes the quality gate, `narrative = cand` and `synth_status = "ok"`. Otherwise the deterministic fallback narrative is used and the trailer is discarded (never trust a trailer from rejected prose).

#### Phase D: polish and verdict extraction

```python
narrative = detective_mod.polish_narrative_cites(narrative, pack)
_tv = casefile.strip_md((trailer or {}).get("verdict") or "")
if len(_tv) >= 30:
    root_cause, verdict_source = _tv[:500], "trailer"
elif narrative is not fallback_narrative:
    _nv = casefile.extract_verdict(narrative)
    if len(_nv) >= 30:
        root_cause, verdict_source = _nv, "narrative"
```

The shipped `root_cause` is extracted from the FINAL narrative, not R8's pre-narrative statement. Priority: model's own trailer verdict (≥30 chars after markdown strip) → first substantive paragraph of the narrative (answer-first doctrine 14.2.1) → R8's original statement. `verdict_source` records which path was taken.

#### Phase E: narrative-level NLI (informational gate)

```python
nar_pairs = [(_premise_for(ref, pack, kg), sent)
             for sent, ref in casefile.cited_sentences(narrative, valid_refs)]
nar_pairs = [(p, s) for p, s in nar_pairs if p]
nar_checked = len(nar_pairs)
for sc_ in verifier.entailment_scores(nar_pairs):   # Phase 4: batched
    if sc_ >= config.ANSWER_NLI_ENTAIL_MIN:
        nar_entailed += 1
nar_pass = round(nar_entailed / nar_checked, 2) if nar_checked else None
```

`casefile.cited_sentences` extracts up to 18 `(sentence, ref)` pairs from the narrative prose (one per cited ref, deduped). Each sentence is checked against its cited evidence via DeBERTa-MNLI. The pass rate is **informational** — it feeds the `grounding` dict in the return value but (per the comments) DeBERTa scores correct free prose near 0. The meaningful gate is the structural confidence check, not the prose NLI rate.

#### Phase F: confidence extraction and NLI-based adjustments

```python
_tc = str((trailer or {}).get("confidence", "")).strip().lower()
if _tc in ("high", "medium", "low"):
    confidence = _tc
else:
    _mc = re.search(r"confidence[\s\S]{0,80}?\b(high|medium|low)\b", narrative, re.I)
    confidence = _mc.group(1).lower() if _mc else debate_out["confidence"]
```

Confidence is extracted from the model's own trailer first (machine-readable), then via regex from the prose, then falls back to the debate output. The model states it per the verbatim prompt.

```python
rc_pairs = [(p, root_cause) for p in (...) if p]
rc_scores = verifier.entailment_scores(rc_pairs)
rc_score = max(rc_scores, default=0.0)
rc_grounded = rc_score >= config.ANSWER_NLI_ENTAIL_MIN
```

The root-cause sentence itself is NLI-checked against the top ~14 facts and 8 event facts (batched).

```python
struct_conf = _structural_confidence(pack)
strong = (struct_conf == "high")
if pass_rate is not None and pass_rate < config.ANSWER_GROUNDING_DOWNGRADE and not strong:
    caveat = "Grounding is weak — ..."
if root_cause and not rc_grounded and confidence == "high" and not strong:
    confidence = "medium"
    caveat += "The root-cause statement is not directly entailed by a cited source."
```

**Two deliberate asymmetries:**
1. The "grounding weak" caveat is suppressed when `strong=True` — a correct narrative about a 90%+ single-version failure concentration across 3+ tools is not "weakly grounded" just because DeBERTa cannot entail free prose.
2. A model-stated `"medium"` is never upgraded to `"high"` even when `strong=True`. The model's lower confidence reflects a stated precision caveat (e.g. "deploy timestamp inferred; a pre-trigger record exists") that is in the prose — overriding the badge to `"high"` would contradict the text the user reads.

An arithmetic post-check runs via `casefile.check_arithmetic(narrative)` which uses two regexes to find `"X of Y ... Z%"` and `"Of Y, X failed ... Z%"` claims and flags any where `X/Y ≠ Z` beyond a 0.75% tolerance.

#### Phase G: One-Brain contract assembly and return

```python
case_file = casefile.build(narrative, trailer, r8, valid_refs, confidence, verdict_source)
case_file["arithmetic_issues"] = arith_issues
case_file["synth_status"] = synth_status
case_file["r8_statement"] = r8_statement
```

`casefile.build` assembles the contract: `refs_used` (ordered cited refs from the narrative), `ref_classes` (composition-derived from narrative section headings + sentence-level cues, then overridden per-ref by the model's explicit trailer — the trailer is the preferred source, the narrative composition is the fallback when the model omits the trailer or a ref). `verdict_source` is recorded so the UI and downstream memory can diagnose any rejection path.

The return dict contains: `root_cause`, `confidence`, `narrative`, `evidence_chain`, `ruled_out`, `missing_data`, `counter_evidence`, `caveat`, `case_file`, `grounding` (detailed NLI stats), `reasoning` (captured live CoT), `evidence_payload` (the exact consolidated prompt sent to the model — stored for audit and debugging).

---

## Data in → Data out

**Inputs:**
- `kg` — the KG snapshot object (provides `kg.signals`, `kg.is_signal`, `kg.label`, `kg.signal_timestamp`).
- `query` — the raw user question string.
- `r8` — dict from `hypothesize.py`: `hypotheses` (list with `id`, `statement`, `assessment`, `evidence_against`, `rationale`), `primary` (winning hypothesis id), `evidence_pack` (contains `facts`, `event_facts`, `event_scan`, `measured`, `measure_window`, `ref_to_id`, `event_premise`, `timeline`).
- `debate_out` — dict from the PM⚔Engineer debate: `confidence`, `missing_data`, `counter_evidence`.
- `stage_digests` — per-stage factual summaries (passed into the dossier).
- `bound` — PCST-bounded subgraph dict with `terminals`.
- `agent_out` — R8.5 evidence agent findings.
- `on_reasoning` — callback for live chain-of-thought streaming.

**Outputs (return dict):**
- `root_cause` (str) — the final verdict sentence (≤500 chars), sourced from `trailer`, `narrative`, or `r8_statement`.
- `confidence` (str) — `"high"` / `"medium"` / `"low"`.
- `narrative` (str) — the full cited markdown prose (or deterministic fallback).
- `evidence_chain` (list of dicts) — `{claim, cite, node_id, entailed, nli_score, timestamp}`.
- `ruled_out` (list of dicts) — `{hypothesis, why, label, id, evidence_against, assessment}`.
- `missing_data` (str), `counter_evidence` (list) — from debate.
- `caveat` (str or None) — arithmetic check result or NLI grounding warning.
- `case_file` (dict) — `{verdict_source, refs_used, ref_classes, confidence, ruled_out, raw_ref_classes, arithmetic_issues, synth_status, r8_statement}`.
- `grounding` (dict) — `{checked, entailed, pass_rate, narrative_checked, narrative_entailed, narrative_pass_rate, root_cause_entailed, root_cause_score}`.
- `reasoning` (str) — live CoT captured from `reasoning_content` stream.
- `evidence_payload` (str) — the exact prompt sent to the LLM (for audit).

---

## The moat

**1. The hallucination firewall is architectural, not prompt-level.**
Every cited claim in the narrative is checked by DeBERTa-NLI against the actual evidence record it cites. The confidence badge can be automatically downgraded if the root-cause sentence is not entailed. The `_ruled_out_llm` path — a second LLM call that invented verification statements like "Investigation confirmed the flag is correctly set" — was identified as a fabrication vector and deleted entirely. Ruled-out entries now derive deterministically from R8's grounded ledger (`derive_ruled_out`). A competitor using a naive "ask the LLM to summarize and explain" approach gets none of this provenance infrastructure.

**2. The One-Brain contract kills widget-prose mismatches.**
The verdict widget, timeline role badges, ruled-out panel, and follow-up memory all derive from the same `casefile.build` call over the FINAL narrative. The old system had separate LLM calls for each widget — divergence was inevitable. The `ref_classes` taxonomy (`causal`/`background`/`pre_trigger`/`falsifier`/`impact`) is derived first from the model's own composition (section headings → narrative position → sentence-level `pre_trigger` cues), then overridden per-ref by the model's explicit machine trailer. When the model omits the trailer (as kimi was observed to do), the narrative composition is the fallback — still One-Brain, never fabricated.

**3. The NLI calibration is honest about DeBERTa's limits.**
DeBERTa-MNLI was not trained on investigative narrative prose — it scores a correct multi-sentence explanation near 0. The code knows this: the `_structural_confidence` function provides an evidence-structure-based confidence floor that cannot be suppressed by NLI noise, and the "grounding weak" caveat is explicitly blocked when the structural evidence is strong. The asymmetry (NLI can *downgrade* a model-stated high → medium, but structural evidence can *protect* a model-stated high from NLI noise) is deliberate and documented inline.

**4. Deterministic confidence prevents the run-to-run badge flip.**
The confidence target `_tgt` is computed from `_structural_confidence` before the LLM call, injected into the prompt as a concrete instruction, and then extracted from the model's machine trailer (a structured `{"confidence": "high"}` key) rather than from raw prose pattern matching. The combination — deterministic structural check → prompt injection → machine-readable extraction — produces a stable badge across runs on the same data. The old approach (model freely chooses, regex extracts from prose) caused `high↔medium` flips on identical evidence.

**5. The cost principle is enforced structurally.**
The NLI checks reuse the write-path DeBERTa instance already loaded in memory — no extra model. All NLI pairs are batched into a single pass (Phase 4 optimization). The LLM is called exactly once (one `complete_stream` call), not once per widget. The deterministic fallback eliminates the need for a retry LLM call when the quality gate fails.

**6. Cross-integration linking reaches the user.**
The full dossier handed to the model includes trust-weighted KG paths between terminals (deploy lane → failure lane), with edge types and evidence spans. The chart menu is pre-computed from real cross-integration event data. The `ref_classes` timeline tags surface which signals are causal chain vs background vs pre-trigger — the reader sees why a GitHub commit and a Stripe failure cluster are connected, not just that they appear together.

---

## Website angle

- **"Every answer is grounded — or flagged."** Atmos NLI-checks each cited claim against its source evidence. If the root-cause sentence isn't entailed by the data, the confidence badge drops automatically. A correct answer gets `high` confidence; a guess gets `low` — the user always knows which one they're reading.

- **"One version of the truth, everywhere."** The verdict widget, the timeline role-tag (causal / pre-trigger / falsifier), the ruled-out panel, and the follow-up memory all come from the same case-file contract built from the final narrative. No separate LLM calls, no diverging widgets — what the narrative says is what every panel shows.

- **"Ruled out, not made up."** When the Investigator says "hypothesis H2 was ruled out," it cites the specific evidence that contradicts it — sourced from R8's grounded hypothesis ledger. The old approach (a separate LLM call to generate verification prose) was deleted because it fabricated; the current approach is deterministic and receipt-backed.
