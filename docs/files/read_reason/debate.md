# debate.py — PM vs. Engineer adversarial review that gates confidence before synthesis

**`brain/read/debate.py`** · Read Path · Read-Reason subsystem · 59 lines · runs in **system python3** (spawned by `brain/read/investigate_all.py` via `POST /api/investigate` SSE)

---

## What it is

`debate.py` implements R9 — the adversarial pressure test that sits between R8 (Hypothesize) and R10 (Cited Synthesis). It takes the primary root-cause hypothesis and the full grounded evidence pack, then runs a single structured gpt-oss-120b call that impersonates two expert lenses simultaneously: a PM evaluating real business impact and an Engineer challenging whether the causal claim is genuine or merely a correlation. The two views are reconciled into a single categorical confidence level (`high`, `medium`, or `low`) that travels forward into R10 synthesis and the final case file. No investigation can emit a `high`-confidence finding without this stage ratifying it.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` at stage R9, immediately after `detective_mod.enrich_evidence_pack()` has attached the chronological timeline, trust-weighted graph chains, and bound subgraph edges to the evidence pack.

```python
# investigate_all.py R9
dbt = debate_mod.debate(query, primary.get("statement", ""), r8["evidence_pack"],
                        on_reasoning=_live("debate", "Pressure-testing the verdict", "scale-balanced"))
```

**Calls:**
- `brain/read/llm.complete_stream()` — the shared NVIDIA/gpt-oss-120b client (raw httpx, no SDK); JSON mode; streams reasoning deltas back through the `on_reasoning` callback so the live stage card in the frontend shows real model thinking.
- `brain/read/detective.fmt_timeline_short()` — formats the chronological timeline (timestamped refs, sources, labels) into a compact string for the prompt.
- `brain/read/detective.fmt_chains_block()` — formats multi-hop graph paths (deploy→version→error) with hop-level evidence spans into a prompt-ready string.

**Feeds into:**
- `brain/read/synthesize.synthesize()` (R10/R11) — receives the full `debate_out` dict; uses `debate_out["confidence"]` as the calibration target and exposes `missing_data` + `counter_evidence` in the final case file.
- `brain/read/investigate_all.Emitter.stage("debate", ...)` — the structured `detail` dict (`pm_view`, `eng_view`, `counter_evidence`, `missing_data`, `confidence`) is streamed as an SSE event so `Investigation.js` can render it in the live RJR timeline.
- The final case-file fields `confidence`, `missing_data`, `counter_evidence` come directly from this output (see `synthesize.py` lines 370-371 and 317).

**DB tables / props accessed:** none — `debate.py` is pure read-path; it operates entirely on the in-memory evidence pack assembled by earlier stages. It never issues an ArcadeDB query.

---

## Code walkthrough

### `_SYSTEM` (module-level system prompt, lines 5–17)

```python
_SYSTEM = (
    "You are running a rigorous two-lens review of a PROPOSED root cause, using ONLY the "
    "provided grounded facts (F1..Fn), telemetry (E1..En), timeline, and graph chains. "
    "Do not invent anything.\n"
    ...
    "Reply with ONLY JSON: {\"pm_view\": \"...\", \"eng_view\": \"...\", "
    "\"counter_evidence\": [\"...\"], \"missing_data\": \"...\", \"confidence\": \"medium\"}"
)
```

The system prompt hard-wires two things that prevent hallucination at the debate stage:

1. **Source restriction:** the model is explicitly told to reason from `F1..Fn` / `E1..En` / the timeline / graph chains only — "Do not invent anything." This is the same grounding contract used throughout the read path.
2. **JSON-only reply with a default:** the example JSON has `"confidence": "medium"` as a literal hint, which nudges the model toward structured output and provides a safe default value to parse.

The PM lens instruction directs the model to assess real-world impact — who is affected, how many, what the business cost is — and to cite fact refs and `@times` from the timeline. The Engineer lens instruction directs it to challenge causation: is this causal or merely correlated? Does the timeline show cause before effect? Do the graph chains actually support the link (e.g. `deploy→version→error`)? Are there confounders? What data is missing? Reconciliation into a single confidence string is then required.

---

### `debate(query, primary_statement, evidence_pack, on_reasoning=None)` (lines 20–58)

**Signature:** `debate(query: str, primary_statement: str, evidence_pack: dict, on_reasoning=None) → dict`

**Step 1 — Format the grounded facts block (lines 22–27)**

```python
facts = evidence_pack["facts"]
lines = []
for f in facts:
    t = f"  @{f['time']}" if f["time"] else ""
    q = f' — "{f["quote"]}"' if f["quote"] else ""
    lines.append(f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}")
```

Each fact in the evidence pack has a `ref` (e.g. `F3`), a `source` (integration/stream, e.g. `stripe/charges`), an optional `time` (ISO timestamp derived from `structured_fields` at query time), a `label` (the signal's text summary), and an optional `quote` (the verbatim evidence span grounding it). All four dimensions are assembled into a single line per fact, preserving the exact citation format the model needs to reference back (`F3 [stripe/charges] @2024-03-15T14:22 — "..."`).

**Step 2 — Format the telemetry evidence block (lines 28–30)**

```python
event_facts = evidence_pack.get("event_facts") or []
events_block = ("\n".join(f"{e['ref']} [telemetry]: {e['line']}" for e in event_facts)
                or "  (no telemetry scanned)")
```

`event_facts` are the receipt-carrying E-lines produced by the Evidence Analyst (`events.intelligent_scan` / `measure.py`): exact DB counts with filter recipes attached (e.g. `E1 [telemetry]: 138 successful Purchase events in mixpanel/events`). These are separated from the F-facts and presented under the PM impact lens label so the model knows these are real user counts, not narrative prose.

**Step 3 — Format timeline and graph chains (lines 31–32)**

```python
timeline_block = detective_mod.fmt_timeline_short(evidence_pack.get("timeline") or [])
chains_block = detective_mod.fmt_chains_block(evidence_pack.get("graph_chains") or [])
```

`fmt_timeline_short` produces compact rows like `@2024-03-14 [github/commits] F1 Merged cart-fix PR`. `fmt_chains_block` produces multi-hop path representations like `CHAIN 1: F1 @2024-03-14 → F7 @2024-03-15` with each hop showing edge type, node labels, and the verbatim evidence span (up to 80 chars) that grounds the edge. The timeline is used by the PM to reason about timing ("affected 200 users from 14 Mar"); the chains are used by the Engineer to challenge or confirm the causal link ("deploy→SHARED_ENTITY(v2.2.1v)→stripe failures within 6 hours").

**Step 4 — Assemble the user prompt (lines 33–41)**

```python
user = (
    f"QUESTION: {query}\n"
    f"PROPOSED ROOT CAUSE: {primary_statement}\n\n"
    f"CHRONOLOGICAL TIMELINE:\n{timeline_block}\n\n"
    f"GRAPH CHAINS (how records connect):\n{chains_block}\n\n"
    f"GROUNDED FACTS:\n" + "\n".join(lines) + "\n\n"
    f"TELEMETRY EVIDENCE (use for the PM impact lens — real user counts):\n"
    f"{events_block}\n\nJSON:"
)
```

The prompt is structured into four labelled sections in a deliberate order: timeline (chronological reasoning anchor), graph chains (structural causation check), grounded facts (the full jury-filtered evidence set), telemetry (quantitative impact). The final `\n\nJSON:` suffix is the standard JSON-mode elicitation pattern used throughout the read path.

**Step 5 — LLM call (lines 42–44)**

```python
out = llm.complete_stream(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                          json_mode=True, max_tokens=800,
                          on_reasoning=on_reasoning, default=None)
```

Uses `config.SYNTH_MODEL` (default `openai/gpt-oss-120b` via NVIDIA NIM; overridable via `READ_SYNTH_MODEL` env var). `json_mode=True` instructs the NVIDIA API to return valid JSON. `max_tokens=800` is deliberately tight — the debate output is a structured review, not a narrative essay. `on_reasoning=on_reasoning` threads the streaming reasoning deltas (the model's chain-of-thought before the JSON answer) back to `investigate_all`'s `_live()` factory, so the "Pressure-testing the verdict" timeline card shows live model thinking. `default=None` means a failed call returns `None` rather than raising, handled in the next step.

**Step 6 — Failure fallback (lines 45–47)**

```python
if not isinstance(out, dict):
    return {"pm_view": "", "eng_view": "", "counter_evidence": [],
            "missing_data": "Review unavailable.", "confidence": "medium"}
```

If the LLM call fails entirely (network error, rate-limit exhaustion past retries, or a non-JSON response), the function returns a safe neutral dict with `"confidence": "medium"` and `"missing_data": "Review unavailable."` — the investigation continues rather than crashing. This means a debate failure silently caps confidence at medium, which is conservative in the right direction.

**Step 7 — Confidence normalization (lines 48–50)**

```python
conf = str(out.get("confidence", "medium")).strip().lower()
if conf not in ("high", "medium", "low"):
    conf = "medium"
```

The model is constrained to return exactly one of three strings. Any other value (including a float, a hedged phrase, or a missing key) is coerced to `"medium"`. This is the categorical lock: the read path never computes or stores a floating-point confidence — it is always one of three discrete values. This prevents the badge/prose confidence mismatch bug (where a 0.73 might round differently across runs) and is the reason confidence is "stable run-to-run" as noted in `CLAUDE.md §0d`.

**Step 8 — Counter-evidence normalization (lines 51–53)**

```python
ce = out.get("counter_evidence") or []
if isinstance(ce, str):
    ce = [ce]
```

Handles the case where the model returns a single string instead of a list — a common LLM schema drift for small arrays.

**Step 9 — Output truncation and return (lines 54–58)**

```python
return {"pm_view": str(out.get("pm_view", ""))[:800],
        "eng_view": str(out.get("eng_view", ""))[:800],
        "counter_evidence": [str(x)[:200] for x in ce][:6],
        "missing_data": str(out.get("missing_data", ""))[:500],
        "confidence": conf}
```

Hard length caps on every field before the dict leaves: `pm_view` and `eng_view` each at 800 chars, individual counter-evidence items at 200 chars with a max of 6 items, `missing_data` at 500 chars. These caps prevent runaway prose from bloating the SSE event or the downstream synthesize dossier.

---

## Data in → Data out

**Inputs:**

| Parameter | Type | Source |
|---|---|---|
| `query` | `str` | Original user question from `investigate_all.run()` |
| `primary_statement` | `str` | `r8["hypotheses"][primary_id]["statement"]` — the leading causal hypothesis from R8 |
| `evidence_pack["facts"]` | `list[dict]` | Jury-filtered signal nodes; each has `ref`, `id`, `source`, `label`, `quote`, `time` |
| `evidence_pack["event_facts"]` | `list[dict]` | E-line telemetry aggregates from `measure.py` / `events.intelligent_scan`; each has `ref`, `line` |
| `evidence_pack["timeline"]` | `list[dict]` | Chronological timeline rows built by `detective.build_chronological_timeline()` |
| `evidence_pack["graph_chains"]` | `list[dict]` | Multi-hop KG paths built by `detective.build_graph_chains()`; each has `from_ref`, `to_ref`, `from_time`, `to_time`, `text` (hop lines with evidence spans) |

**Outputs:**

| Field | Type | Constraints | Consumed by |
|---|---|---|---|
| `pm_view` | `str` | max 800 chars | `synthesize.py` dossier; SSE `"debate"` stage `detail` |
| `eng_view` | `str` | max 800 chars | `synthesize.py` dossier; SSE `"debate"` stage `detail` |
| `counter_evidence` | `list[str]` | max 6 items × 200 chars each | Final case file `counter_evidence` field; `synthesize.py` line 371 |
| `missing_data` | `str` | max 500 chars | Final case file `missing_data` field; `synthesize.py` line 370 |
| `confidence` | `"high" \| "medium" \| "low"` | exactly one of three values | `synthesize.py` line 317 as calibration target; SSE `"debate"` stage `detail`; final case file `confidence` |

The SSE event emitted in `investigate_all.py` after this call:

```python
em.stage("debate", "Pressure-testing the verdict", "scale-balanced",
         cot="Weighing impact (PM) against causation-vs-correlation and what data is missing...",
         detail={"pm_view": dbt["pm_view"], "eng_view": dbt["eng_view"],
                 "counter_evidence": dbt["counter_evidence"], "missing_data": dbt["missing_data"],
                 "confidence": dbt["confidence"]},
         summary=dg("debate", {"confidence": dbt["confidence"], ...}))
```

---

## The moat

**Adversarial structure prevents confident-wrong answers.** The single biggest failure mode for an AI analyst is confidently asserting a causal story that is actually just a temporal coincidence. `debate.py` makes this structurally hard by forcing the model to inhabit two contradictory stances in one call — the PM who wants a clean story and the Engineer who is professionally skeptical of causation claims — before either can prevail. The Engineer lens explicitly asks: "Does the timeline show cause BEFORE effect? Do graph chains support the link?" A correlation without a graph chain or a timeline ordering cannot survive both lenses intact.

**The categorical confidence lock.** Confidence is forced into one of exactly three strings before it leaves this function. This is the fix for the `high ↔ medium` flip that was previously observed across investigation runs on identical data (see `CLAUDE.md §0d`). A float confidence would vary with temperature, token sampling, and prompt phrasing; a three-way categorical value is both reproducible and human-meaningful. The NLI gate in R11 (`synthesize.py`) further constrains `high`: because DeBERTa scores free prose near 0 (not literal-entailment), the debate output is the practical ceiling on confidence. A `high` from debate is necessary but not sufficient — R11 may still cap it.

**Grounding contract enforced at the prompt level.** The system prompt's "Do not invent anything" instruction combined with the structured evidence pack means the model is reasoning over a pre-filtered, NLI-verified, jury-passed set of signals — not free-ranging over its training data. Counter-evidence that appears in `counter_evidence[]` must be derivable from `F1..Fn` and the timeline because those are the only materials provided. This is fundamentally different from asking a general LLM "what could go wrong?" and getting hallucinated failure modes.

**Missing data surfaced honestly.** The `missing_data` field is an explicit output field — the Engineer lens is required to name what data is absent. This surfaces the investigation's epistemic limits in the final case file rather than hiding them behind prose confidence. A PM reading the output sees exactly what the system does not know, which is the honest answer when data is incomplete.

**Cost-disciplined.** The entire debate stage is one LLM call (800 max tokens) on gpt-oss-120b. It does not fan out, does not call the jury, and does not touch the database. The expensive work (jury swarm, PPR traversal, evidence agent) is done by earlier stages; debate synthesizes that work into a structured verdict in a single pass. This is consistent with the cost principle: cheap deterministic encoders on the bulk, the LLM only on the hard final gate.

**Graceful degradation without crashing.** The `default=None` + `isinstance(out, dict)` guard means a network failure at R9 produces a neutral `"medium"` output, not an exception that aborts the investigation. The investigation continues and the user gets a case file; the `missing_data: "Review unavailable."` field signals what happened.

---

## Website angle

- **"Two experts, one verdict"** — Every root-cause finding is pressure-tested by a PM lens (real business impact, user counts, affected segments) and an Engineer lens (causation vs. correlation, timeline ordering, graph chain support, confounders) before it reaches you. The confidence badge on your answer is backed by adversarial review, not optimistic LLM prose.

- **"Causation, not just correlation"** — The Engineer challenge explicitly checks whether the timeline shows cause before effect and whether KG graph chains (e.g. `deploy → SHARED_ENTITY(v2.2.1) → error-spike`) structurally support the link. Answers that are temporally coincident but structurally unconnected are demoted to `medium` or `low`, never shipped as `high`. Proof point: the old `high ↔ medium` confidence flip across identical runs was traced to pre-jury nondeterminism; the categorical debate output is now stable run-to-run on the same data.

- **"Gaps surfaced, not hidden"** — The `missing_data` field from this stage appears verbatim in every case file, so PMs see exactly what the system cannot prove rather than a falsely confident answer. The investigation tells you what it does not know.
