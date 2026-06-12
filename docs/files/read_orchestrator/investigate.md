# investigate.py — R8 abductive reasoner: survivors + timeline → competing hypotheses

**Location:** `brain/read/investigate.py` · **Subsystem:** Read Path · Investigator · Stage R8 (Hypothesize) · ~193 lines · runs in **system python3** (spawned by FastAPI via `POST /api/investigate`, never in `.venv`)

---

## What it is

`investigate.py` is stage R8 of the RJR (Recall → Jury → Reason) algorithm — the moment the strong model finally reasons. After the jury has filtered the KG's recall pool down to ~15–35 grounded survivor nodes, this module assembles them into a numbered, timestamped evidence pack (F-refs for KG facts, E-refs for telemetry) and hands the complete picture — facts, timeline, graph chains, and a noisy prior tally — to `gpt-oss-120b` in a single structured prompt. The model's only job is to produce 2–4 competing root-cause hypotheses with explicit `evidence_for`, `evidence_against`, and a causal assessment (`likely` / `possible` / `ruled_out`), reasoning from the timeline (cause must precede effect) rather than from jury vote tallies. Because it runs at `temperature=0` with a fixed seed on a deterministic input, the same evidence always yields the same hypotheses — no run-to-run flip-flopping.

---

## Where it sits

**Upstream (what calls it):**
- `brain/read/investigate_all.py` — the top-level investigation orchestrator. At line 694 it calls `inv.investigate(kg, query, subs, red, bd, event_scan=event_scan, on_reasoning=...)` after the full R0–R7 pipeline (router → decompose → scope → PPR recall → score → jury → reduce → PCST bound). The `event_scan` value comes from `events.intelligent_scan` (the topic-first telemetry retrieval).

**Downstream (what it calls):**
- `brain/read/tools.timeline(kg, node_ids)` — pulls sorted timestamped rows for all survivor + bound nodes.
- `brain/read/detective.enrich_evidence_pack(kg, pack, bound, reduced)` — adds graph-chain traversal (how deploy/commit records connect to errors via edges) into the pack.
- `brain/read/detective.fmt_chains_block(chains)` — formats graph chains as a text block for the prompt.
- `brain/read/events.evidence_lines(event_scan)` — converts the intelligent telemetry scan result into E-ref lines (counts of real rows).
- `brain/read/llm.complete_stream(...)` — makes the LLM call to `gpt-oss-120b` (via `config.SYNTH_MODEL`) with JSON mode + `on_reasoning` callback for live chain-of-thought streaming.

**Data tables consumed (read-only):**
- `kg_nodes` — node labels, types, integration, stream fields (via `kg.get(nid)`, `kg.label(nid)`).
- `kg_edges` — traversed by `tools.timeline` and `detective.enrich_evidence_pack` for chains.
- `signal_clean` — `kg.signal_timestamp(nid)` reads timestamps from `structured_fields`.

**Returns to `investigate_all.py`:**
- A dict `{reasoning, primary, hypotheses, evidence_pack}` used to feed debate (R9), synthesis (R10), measure stage, case file construction, and the SSE `hypothesize` stage event.

---

## Code walkthrough

### `_fact_fingerprint(kg, nid)` — dedup key for repeated boilerplate (lines 20–28)

```python
def _fact_fingerprint(kg, nid):
    lbl = (kg.label(nid) or "").lower()
    lbl = re.sub(r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", "", lbl, flags=re.I)
    lbl = re.sub(r"multiple customers report[^.]*\.?\s*", "", lbl, flags=re.I)
    lbl = re.sub(r"after the v2\.2\.1v deploy[^.]*\.?\s*", "", lbl, flags=re.I)
    t = re.sub(r"[^a-z0-9]+", " ", lbl).strip()
    return " ".join(t.split()[:14]) or str(nid)
```

Produces a stable deduplication fingerprint so that multiple survivor nodes carrying the same boilerplate phrase (e.g. "checkout success rate fell from X% to Y% after the v2.2.1v deploy") don't consume multiple F-slots. Three known boilerplate patterns are stripped first, then the cleaned text is lowercased+alphanumeric-only and truncated to 14 tokens. This prevents identical-looking facts from inflating the numbered list and confusing the model's citation logic.

### `_stable_survivor_order(kg, survivors, top_k)` — deterministic F-ref ordering (lines 31–47)

```python
def _stable_survivor_order(kg, survivors, top_k):
    ranked = sorted(survivors, key=lambda s: (-s.get("ml_score", 0.0), s["id"]))
    seen, ordered = set(), []
    for s in ranked:
        fp = _fact_fingerprint(kg, s["id"])
        if fp in seen:
            continue
        seen.add(fp)
        ordered.append(s)
        if len(ordered) >= top_k:
            break
    ordered.sort(key=lambda s: (
        (kg.signal_timestamp(s["id"]) or datetime.max.replace(tzinfo=timezone.utc)).isoformat(),
        s["id"],
    ))
    return ordered
```

Two-pass strategy: first pass selects the top-K unique survivors by `ml_score` descending then `id` as a tie-break (so the highest-confidence, lowest-id node wins when scores match — fully deterministic). Second pass re-sorts the selected set by timestamp ascending then `id` — so F-refs map to chronological order in the timeline. The combination means: best evidence is selected, but then presented in story order so the LLM can trace causality from the timeline. Nodes with no timestamp are pushed to the end (`datetime.max`).

### `build_evidence_pack(kg, reduced, bound, top_k=None, event_scan=None)` — construct the numbered evidence pack (lines 50–93)

This is the central assembly function. It does three things:

**1. F-refs — numbered KG facts.**

Iterates `_stable_survivor_order(...)` (capped at `config.EVIDENCE_PACK_TOP_K`, default 30) and for each builds:
```python
{"ref": "F3", "id": nid, "source": "jira/issue", "label": kg.label(nid),
 "quote": s.get("evidence_span") or "", "time": "2024-03-15T14:22:00",
 "dup_count": s.get("dup_count", 1)}
```
The `evidence_span` is the verbatim text fragment the jury locked onto during R5 — it travels all the way to this pack so the synthesizer and website can show clickable cited quotes. `dup_count` tracks how many pre-dedup records this survivor represents (a receipt from §1 dedup).

**2. Timeline — timestamped rows for all nodes.**

```python
tl = tools.timeline(kg, [s["id"] for s in reduced["survivors"]] + bound.get("nodes", []))
```
Includes both the jury survivors AND the PCST-bound bridge nodes — so the timeline spans the full relevant subgraph, not just the judged nodes. Rows are capped at `config.EVIDENCE_TIMELINE_LIMIT` (default 40) and mapped back to F-refs where the node is a survivor. Format: `{"ref": "F5", "time": "...", "source": "github", "label": "..."}`.

**3. E-refs — telemetry evidence lines.**

If `event_scan` is provided (from `events.intelligent_scan`), `events.evidence_lines(event_scan)` generates human-readable aggregate lines (e.g. "209 failed checkout events, version v2.2.1 in 183 of them"). Each becomes an `E{i+1}` ref with a `sample_id` (a real failing event node id for clickable citation):
```python
event_facts.append({"ref": "E1", "line": "209 failed ...", "id": sample_id})
```
The `event_premise` dict maps each E-ref to its grounded line — this is used downstream in the NLI gate (R11) to check E-claims against the computed aggregate, not against a single event node.

Returns: `{facts, ref_to_id, timeline, tally, event_facts, event_premise, event_scan}`.

### `_SYSTEM` — the hypothesize system prompt (lines 96–109)

The full system prompt, hardcoded as a module-level constant:

```
"You are a senior incident investigator. You are given a QUESTION, GROUNDED FACTS
(F1..Fn with @times), TELEMETRY (E1..En), a CHRONOLOGICAL TIMELINE, GRAPH CHAINS
(how deploy/commit records link to errors via edges), and a noisy hypothesis tally.
Produce 2 to 4 competing root-cause HYPOTHESES. For EACH: one-sentence statement;
evidence_for (F# and/or E# refs); evidence_against; assessment
("likely" / "possible" / "ruled_out") with rationale. JUDGE CAUSALITY FROM THE
TIMELINE AND CHAINS: a cause must PRECEDE effects and connect via grounded edges.
Use ONLY provided facts — never invent. Choose the single most likely as "primary".
Reply with ONLY JSON: ..."
```

Key design choices embedded in the prompt:

- **Timeline-first causality rule:** "a cause must PRECEDE effects and connect via grounded edges" — forces the model to reason from the chronological evidence, not from correlations or the jury's noisy vote tally (the tally is explicitly labeled "prior, noisy").
- **Closed-world constraint:** "Use ONLY provided facts — never invent" — grounded citations only; the model cannot reach outside the supplied pack.
- **Structured JSON output with controlled vocabulary:** `assessment` is `"likely" / "possible" / "ruled_out"` — three fixed values, validated post-parse.
- **Competing hypotheses (2–4):** produces falsifiable alternatives with `evidence_against`, which feeds the PM-vs-Engineer debate at R9 and the NLI gate at R11.

### `_fmt_facts`, `_fmt_events`, `_fmt_timeline`, `_fmt_tally` — formatting helpers (lines 112–133)

Four plain-text formatters that render the pack into the user-turn prompt:

- `_fmt_facts`: `"F3 [jira/issue]  @2024-03-15T14:22 — "promo validation failing for SAVE20""` — ref + source + timestamp + label + quote.
- `_fmt_events`: `"E1 [telemetry]: 209 failed checkout events; 183 on v2.2.1"` — each E-ref on its own line.
- `_fmt_timeline`: `"  2024-03-14T09:00 [github] F1 merged cart-bug-fix to main"` — chronological, with F-ref tag when present.
- `_fmt_tally`: sorted by `score` descending → `"H2:+7; H1:+3; H3:-1"` — surfaced as the "preliminary tally (prior, noisy)" label.

### `investigate(kg, query, sub_questions, reduced, bound, event_scan=None, on_reasoning=None)` — main entry point (lines 136–169)

The orchestrating function for R8.

**Step 1 — build and enrich the pack:**
```python
pack = build_evidence_pack(kg, reduced, bound, event_scan=event_scan)
detective_mod.enrich_evidence_pack(kg, pack, bound, reduced)
chains_txt = detective_mod.fmt_chains_block(pack.get("graph_chains") or [])
```
First assembles F/E-refs and timeline, then calls `detective.enrich_evidence_pack` to augment with graph chains — structural paths like "github commit SHARED_ENTITY(v2.2.1) → stripe failed charges TEMPORAL_NEAR → amplitude error spike". These chains are the most direct form of grounded causal evidence in the pack.

**Step 2 — compose the user turn and call the LLM:**
```python
user = (
    f"QUESTION: {query}\n\n"
    f"GROUNDED FACTS:\n{_fmt_facts(pack['facts'])}\n\n"
    f"TELEMETRY EVIDENCE:\n{_fmt_events(pack['event_facts'])}\n\n"
    f"TIMELINE (oldest→newest):\n{_fmt_timeline(pack['timeline'])}\n\n"
    f"GRAPH CHAINS:\n{chains_txt}\n\n"
    f"PRELIMINARY TALLY (prior, noisy): {_fmt_tally(pack['tally'])}\n\nJSON:"
)
out = llm.complete_stream(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                          json_mode=True, max_tokens=900, on_reasoning=on_reasoning, default=None)
```

`config.SYNTH_MODEL` defaults to `openai/gpt-oss-120b` (NVIDIA-hosted). `json_mode=True` enforces structured JSON output. `on_reasoning` is a callback for live chain-of-thought streaming — investigate_all passes in its `_live()` factory so the reasoning tokens appear as the `hypothesize` stage's live thinking card in the frontend.

**Step 3 — graceful degradation when LLM is unavailable:**
```python
if not isinstance(out, dict) or not out.get("hypotheses"):
    rows = sorted(pack["tally"].items(), key=lambda x: -x[1]["score"])
    prim = rows[0][0] if rows else "H1"
    hyps = [{"id": h, "statement": v["text"], ..., "rationale": "LLM unavailable; tally-derived"}
            for h, v in rows[:3]]
    return {"reasoning": "Reasoner unavailable — surfaced the strongest prior.",
            "primary": prim, "hypotheses": hyps, "evidence_pack": pack}
```
If the LLM call returns nothing valid (parse failure, timeout, network error), it falls back to the top-3 entries from the preliminary jury tally — surfacing whatever the jury pre-computed. The response shape is identical, so downstream stages (debate, synth) are unaffected.

**Step 4 — validate and sanitize the LLM output:**
```python
valid_refs = set(pack["ref_to_id"]) | set(pack.get("event_premise", {}))
for h in out["hypotheses"]:
    h["evidence_for"] = [r for r in (h.get("evidence_for") or []) if r in valid_refs]
    h["evidence_against"] = [r for r in (h.get("evidence_against") or []) if r in valid_refs]
    if str(h.get("assessment", "")).lower() not in ("likely", "possible", "ruled_out"):
        h["assessment"] = "possible"
```

Every F-ref and E-ref the model cites is validated against the actual `ref_to_id` map. Any hallucinated reference (e.g. "F99" when only F1–F12 exist) is silently dropped. `assessment` is normalized to one of three known values — a stray "uncertain" or empty string becomes "possible". This prevents hallucinated citations from propagating into the case file, NLI gate, or the frontend's clickable fact links.

**Return value:**
```python
return {"reasoning": str(out.get("reasoning", ""))[:600],
        "primary": out.get("primary") or out["hypotheses"][0]["id"],
        "hypotheses": out["hypotheses], "evidence_pack": pack}
```
`reasoning` is capped at 600 characters (the chain-of-thought summary; full CoT was streamed live). `primary` falls back to the first hypothesis if the model omits it.

### `__main__` block — standalone smoke test (lines 172–194)

Loads the KG, constructs a full pipeline (scope → PPR → score → jury → reduce → bound), calls `investigate`, and prints the reasoning and each hypothesis with its assessment. Useful for isolated R8 testing without running the full 60-second end-to-end investigation.

---

## Data in → Data out

**Inputs:**

| Input | Source | Content |
|---|---|---|
| `kg` | `graph.load()` | Full KG handle; queried via `kg.label()`, `kg.get()`, `kg.signal_timestamp()`, `kg.is_signal()` |
| `reduced` | `reduce.reduce()` (R5/R6 output) | `{survivors: [{id, ml_score, evidence_span, dup_count, ...}], hyp_tally: {H1: {score, text}, ...}}` |
| `bound` | `bound.bound()` (R7 PCST output) | `{nodes: [nid, ...]}` — bridge nodes added by the PCST bound |
| `event_scan` | `events.intelligent_scan()` (R8.5) | Optional; scan result with counts by outcome, sample failures, E-line data |
| `on_reasoning` | `investigate_all._live()` factory | Callback for live CoT token streaming to SSE |
| `config.EVIDENCE_PACK_TOP_K` | `brain/config.py` | Max F-refs; default 30 (env: `READ_EVIDENCE_TOP_K`) |
| `config.EVIDENCE_TIMELINE_LIMIT` | `brain/config.py` | Max timeline rows; default 40 (env: `READ_EVIDENCE_TIMELINE_LIMIT`) |
| `config.SYNTH_MODEL` | `brain/config.py` | LLM model; default `openai/gpt-oss-120b` (env: `READ_SYNTH_MODEL`) |

**Outputs:**

```python
{
  "reasoning": str,           # ≤600 char CoT summary
  "primary": "H2",            # id of the most likely hypothesis
  "hypotheses": [
    {
      "id": "H1",
      "statement": "...",
      "evidence_for": ["F3", "E1"],   # validated refs only
      "evidence_against": ["F7"],
      "assessment": "likely",          # one of: likely / possible / ruled_out
      "rationale": "..."
    }, ...
  ],
  "evidence_pack": {
    "facts": [{ref, id, source, label, quote, time, dup_count}, ...],   # F-refs
    "ref_to_id": {"F1": "node_id_abc", "E1": "node_id_xyz", ...},
    "timeline": [{ref, time, source, label}, ...],                       # all nodes, time-ordered
    "tally": {"H1": {"score": 7, "text": "..."}, ...},
    "event_facts": [{ref, line, id}, ...],                               # E-refs
    "event_premise": {"E1": "209 failed ...", ...},                      # for NLI gate
    "event_scan": <raw intelligent_scan result>
  }
}
```

The `evidence_pack` travels through the rest of the pipeline — R9 debate, measure stage (`_measure.run`), `detective.enrich_evidence_pack` (called again in investigate_all after R8), `synth.synthesize`, and the final case file. `ref_to_id` is what makes citations clickable in the frontend.

---

## The moat

**Grounding lock on every citation.** The F-ref validation at lines 161–164 is a hard filter: if the LLM invents a reference that doesn't exist in `ref_to_id`, it is silently dropped before any downstream code sees it. Combined with the closed-world constraint in the system prompt ("use ONLY provided facts"), this closes the main hallucination vector for the hypothesis stage — the model cannot cite a node that wasn't in the judged survivor set, and it cannot invent a ref that wasn't in the telemetry scan.

**Timeline-anchored causality, not correlation.** The explicit prompt rule ("a cause must PRECEDE its effects and connect via grounded edges") is load-bearing. Without it, an LLM will propose correlative hypotheses ("stripe failures and the deploy happened around the same time"). With it, the model must construct a temporal argument from the actual timestamped rows in the pack — a qualitatively different kind of reasoning that a simple RAG pipeline cannot replicate.

**Deterministic input = deterministic output.** The F-ref ordering algorithm (`_stable_survivor_order`) produces the same numbered list for the same survivor set regardless of insertion order: rank by ml_score+id, dedup by fingerprint, then sort chronologically. Because the evidence pack is deterministic and the LLM runs at `temperature=0` with a fixed seed, the same query on the same KG produces the same hypotheses — critical for the CLAUDE.md §0l pre-jury determinism guarantee.

**Graceful fallback preserves shape.** The tally-derived fallback (lines 152–159) produces a structurally identical response. Downstream code (debate, synth, case file) never needs to handle a "reasoner down" special case — it degrades silently without crashing the investigation or emitting a blank response to the user.

**Assessment vocabulary cap.** Three values only: `likely / possible / ruled_out`. The NLI gate (R11) caps a `likely` hypothesis to `medium` confidence if the root-cause sentence isn't verbatim-entailed — the vocabulary cap ensures R11's ceiling logic can always find and act on the primary hypothesis's assessment. This is what killed the old high ↔ medium confidence flip between runs.

**E-ref telemetry grounding.** Telemetry aggregates (event counts, version breakdowns) are cited as E-refs with their own `event_premise` strings, distinct from the F-refs for individual KG nodes. This enables the NLI gate to check E-claims against the computed aggregate line rather than a single event node — the semantically correct comparison. A competitor injecting raw event data into an LLM prompt loses this distinction.

---

## Website angle

- **"Root causes backed by receipts, not guesses."** Every hypothesis the AI proposes cites specific signals from your connected tools (F3: Jira issue, F7: GitHub commit, E1: 209 failed Stripe charges) — with timestamps, verbatim quotes, and clickable provenance. Atmos cannot cite something that wasn't in the evidence.

- **"The AI reasons from your timeline, not from patterns it was trained on."** The hypothesis engine is instructed to derive causality from the actual chronological sequence of events in your data — deploy timestamps, error spikes, ticket creation — not from statistical correlation or general knowledge. The same evidence always yields the same hypotheses.

- **"Competing hypotheses with counter-evidence, so you can push back."** Atmos produces 2–4 root-cause candidates, each with explicit evidence against it — the PM sees likely/possible/ruled_out alongside the dissenting data, not a single confident answer to rubber-stamp.
