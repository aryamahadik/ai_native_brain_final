# ruled_out.py — Ruled-out theories + caveats honesty blocks

**Location:** `brain/read/report/blocks/ruled_out.py` · **Subsystem:** Read Path · Report Blocks (R12 Composer) · **~362 lines** · **Process:** system python3 (read path, spawned by `/api/investigate` SSE endpoint in `.venv` FastAPI server)

---

## What it is

`ruled_out.py` is the "honesty engine" of the detective report. It produces exactly two blocks from the investigation `result` object: a `ruled-out` accordion listing every theory the investigation weighed and discarded (with the reasons and supporting evidence refs), and a `caveats` block of amber warning cards that surfaces missing data, counter-evidence, and — most critically — the mandatory causal-ceiling card that tells the reader whether the root-cause claim is backed by verbatim entailment or "only" by correlation. These two blocks exist to prove the answer was tested, not just asserted, and to prevent the report from over-selling a causal claim it cannot fully ground.

---

## Where it sits

**Called by:** `brain/read/report/sections.py` → `build_sections()`. The call happens twice in the same function: once to populate the `ruled-out` section (lines 335-344, filtering for `kind != "caveats"`) and once to populate the `caveats` section (lines 349-356, filtering for `kind == "caveats"`). Both calls invoke `ruled_out_build(result, ctx)` which maps to this file's `build()` entry point.

**Calls into:** `brain/read/report/contract.py` exclusively — specifically `C.safe()`, `C._clean()`, `C.block()`, `C.conf_from_result()`, and `C.safe()`. No LLM, no network, no database, no randomness.

**Upstream data source:** The `result` dict produced by the full RJR algorithm (R0–R11) in `brain/read/investigate_all.py` and shaped by `brain/read/casefile.py`. The specific fields consumed are:
- `result["ruled_out"]` — list of `{hypothesis, why}` dicts (investigation's own discard list)
- `result["hypotheses"]` — list of `{statement, assessment, rationale, evidence_for, evidence_against}` dicts from R8/R9 debate stage
- `result["missing_data"]` — a string: what data the investigation could not see
- `result["caveat"]` — explicit prose caveat from the synthesizer
- `result["grounding"]` — dict with `{checked, entailed, pass_rate, root_cause_entailed, root_cause_score}` from the R11 DeBERTa-NLI gate
- `result["counter_evidence"]` — list of strings, each a fact that cuts against the conclusion
- `result["evidence_chain"]` — list of `{cite, ...}` dicts used to validate that F#/E# refs in counter-evidence text resolve to real registry entries

**Downstream:** Returns `[ruled_out_block_or_None, caveats_block]`. `sections.py` routes the `ruled-out` kind block to the `"ruled-out"` section (layer 2, collapsed accordion) and the `caveats` kind block to the `"caveats"` section (also layer 2). The frontend renders these as expandable drawers in the case-file report via `CaseReport.js`.

---

## Code walkthrough

### Module-level constant: `_DISCARDED`

```python
_DISCARDED = ("ruled_out", "possible")
```

The two hypothesis assessments that belong in the ruled-out section. `"ruled_out"` means the investigation explicitly rejected the theory. `"possible"` means it was considered but not selected as the primary explanation. Both are shown so the reader sees every alternative the investigation weighed — not only the definitively dead ones. Hypotheses with `"likely"` or `"confirmed"` assessments do not appear here; they go to the causal section.

---

### `_refs(seq) -> list[str]`

```python
def _refs(seq):
    out, seen = [], set()
    for ref in C.safe(seq):
        r = str(ref).strip()
        if r and r not in seen:
            seen.add(r)
            out.append(r)
    return out
```

A small utility that normalizes a list of citation references (`F#`/`E#` strings) into a deduped, order-stable list of non-empty strings. `C.safe()` makes it None-safe — if the source field is missing entirely the function returns `[]` without raising. This is the only normalization applied to evidence refs; no filtering by registry validity happens here (that check is in `_grounded_refs_in`, used only for counter-evidence).

---

### `_ruled_out_items(result) -> (list[dict], list[str])`

The core merger that builds the accordion item list from two sources.

**Source 1 — `result["ruled_out"]`:** Each entry is `{hypothesis, why}`. The function iterates and calls `_slot(text)` to either create a new item or return an existing one keyed by the lowercased hypothesis text. It sets `why` and marks `assessment = "ruled_out"`.

**Source 2 — `result["hypotheses"]` filtered by `_DISCARDED`:** Each entry carries the richer shape `{statement, rationale, evidence_for, evidence_against}`. The same `_slot()` lookup merges it into the existing item if the hypothesis text matches (case-insensitive). The hypotheses entry is considered the authoritative source for refs and rationale, so it overwrites only when the existing item doesn't already have that field:

```python
it["assessment"] = assessment          # hypotheses entry owns this
rationale = C._clean(h.get("rationale"))
if rationale and not it["why"]:        # don't overwrite if ruled_out[] already set it
    it["why"] = rationale
```

The `_slot()` inner function creates new items in a consistent shape:

```python
{
    "hypothesis": text,
    "why": None,
    "assessment": None,
    "evidence_for": [],
    "evidence_against": [],
    "citations": [],
}
```

After both sources are processed, the function finalizes each item by computing a per-item `citations` list (the union of `evidence_for` and `evidence_against` refs after deduplication via `_refs()`), drops empty items, and returns the clean list plus a flat `all_citations` list.

**Key invariant:** The same theory cannot appear twice even when it shows up in both `ruled_out[]` and `hypotheses[]` — the `by_text` dict keyed on `text.lower()` enforces single-entry merging. The richer hypotheses entry fills in the detail that the plain `{hypothesis, why}` entry lacks.

---

### `_ruled_out_block(result) -> dict | None`

```python
def _ruled_out_block(result):
    n_ruled = len(C.safe(result.get("ruled_out")))
    n_hyp = len(C.safe(result.get("hypotheses")))
    if n_ruled == 0 and n_hyp < 2:
        return None
```

The O1 gate (mirroring `sections.py`): if there are zero explicit ruled-out entries AND fewer than two hypotheses, there is no discarded theory to render and returning `None` is correct — the section would be vacuous. This gate matches exactly the check in `sections.py` line 335.

If the gate passes but `_ruled_out_items()` returns an empty list (possible when all hypotheses have non-discarded assessments like `"likely"`), the function returns `None` again — there is genuinely nothing to show.

When items exist, it calls `C.block()` with:

```python
C.block(
    "ruled-out-list", "ruled_out",
    title="Ruled out",
    reason="The theories the investigation tested and discarded, with the reasoning.",
    citations=citations,
    confidence=C.conf_from_result(result),
    layer=2,
    items=items,
)
```

The `items` list is the accordion data. Each item carries `hypothesis`, `why`/`rationale`, `evidence_for[]`, `evidence_against[]`, `assessment` (ruled_out | possible), and `citations[]`. The `layer=2` signals to the frontend that this section starts collapsed.

---

### `_card(id, kind, title, body, *, severity, citations, detail) -> dict`

```python
def _card(id, kind, title, body, *, severity="warn", citations=None, detail=None):
    card = {
        "id": str(id),
        "kind": str(kind),
        "severity": severity,
        "title": C._clean(title),
        "body": C._clean(body),
        "citations": [str(c) for c in C.safe(citations)],
    }
    if detail is not None:
        card["detail"] = detail
    return card
```

A factory for a single caveat card. `kind` tags the card's origin for frontend grouping: `causal | grounding | missing_data | counter_evidence`. `severity` drives the frontend color tint — `"warn"` is amber, `"info"` is neutral informational blue. `detail` is an optional dict carrying machine-readable numeric data (e.g. `root_cause_score`, `pass_rate`) alongside the human-readable body. All text goes through `C._clean()`, which calls `casefile.strip_md()` to remove any leaked markdown from LLM-generated strings.

---

### `_grounding_cards(result) -> list[dict]`

The most important function in the file. It derives the mandatory honesty cards from `result["grounding"]`.

**Fields consumed:**

```python
grounding = result.get("grounding") or {}
checked   = grounding.get("checked")        # total claims sent to NLI
entailed  = grounding.get("entailed")       # claims that passed
pass_rate = grounding.get("pass_rate")      # entailed/checked ratio
rc_entailed = grounding.get("root_cause_entailed")  # bool | None
rc_score    = grounding.get("root_cause_score")     # float NLI score
```

**Card 1 — Causal ceiling (when `rc_entailed is False`):**

```python
if rc_entailed is False:
    caveat_text = C._clean(result.get("caveat"))
    body = caveat_text or (
        "The root-cause statement is not directly entailed by a cited source."
    )
    body = (
        f"{body} Confidence is therefore capped at medium — the causal claim is supported "
        "by correlation, not by a source that states it verbatim."
    )
```

This is the non-negotiable anti-hallucination card. The investigation's R11 DeBERTa-NLI gate checked whether any cited source verbatim entails the root-cause sentence. When it does not (which is the common case — free-form causal reasoning rarely has a verbatim match), this card surfaces the ceiling explicitly. The confidence is capped at "medium" in the prose itself, mirroring the behavior in `synthesize.py` that guards the `confidence` field. The investigation's own `result["caveat"]` is preferred as the body so the synthesizer's exact wording is preserved; the generic fallback fires only when that field is absent.

The `detail` dict carries machine-readable scores for tooling:

```python
detail = {"root_cause_entailed": False, "root_cause_score": round(float(rc_score), 3)}
```

**Card 1 variant (when `rc_entailed is True`):** The other direction is also surfaced honestly — when the root cause IS directly entailed (rare), an `"info"` severity card confirms this. This is what the module docstring calls "honest the other way too."

**Card 2 — Grounding pass-rate (always when `checked > 0`):**

```python
if isinstance(checked, (int, float)) and checked:
    ...
    cards.append(_card(
        "caveat-grounding", "grounding",
        "Grounding strength",
        f"{en} of {ch} cited claims were entailed by their source{rate_txt}. "
        "Unentailed claims are correlated context, not proof.",
        severity="info",
        detail={"checked": ch, "entailed": en, "pass_rate": ...},
    ))
```

This card tells the reader how strong the NLI verification sweep was. It distinguishes entailed claims (direct textual support) from correlated context, so readers calibrate trust per claim rather than accepting all citations equally.

---

### `_grounded_refs_in(text, result) -> list[str]`

```python
def _grounded_refs_in(text, result):
    import re
    valid = {
        str(e.get("cite")).strip()
        for e in C.safe(result.get("evidence_chain"))
        if isinstance(e, dict) and e.get("cite")
    }
    out, seen = [], set()
    for m in re.findall(r"\b([FE]\d+)\b", text or ""):
        if m in valid and m not in seen:
            seen.add(m)
            out.append(m)
    return out
```

Scans a counter-evidence sentence for `F#`/`E#` patterns using the regex `\b([FE]\d+)\b`, then cross-checks each match against the real `evidence_chain` registry. Only refs that resolve to an actual cited claim pass through — this is the "citation chip only resolves to real entries" guard. A ref that appears in the counter-evidence prose but is not in the evidence registry is silently dropped, preventing dangling chips in the frontend.

---

### `_caveats_block(result) -> dict`

```python
def _caveats_block(result):
    """ALWAYS builds."""
```

This function never returns `None`. It assembles four categories of cards in order:

1. **Grounding/causal cards** — from `_grounding_cards(result)`. Always present when grounding was run (which covers every real investigation). This is the guarantee that the block is non-empty.

2. **Missing-data card** — when `result["missing_data"]` is non-empty. Single card with `kind="missing_data"`, `severity="warn"`, body = the investigation's prose description of what data it could not see.

3. **Counter-evidence cards** — one card per entry in `result["counter_evidence"]`. Each text string is scanned via `_grounded_refs_in()` to surface only validated citation chips. `severity="warn"` — these are facts that cut against the conclusion.

4. **Safety-net card** — if (improbably) all three sources above produced nothing:

```python
if not cards:
    cards.append(_card(
        "caveat-none", "grounding",
        "Confidence and limits",
        "This conclusion is based on the available evidence; treat it as a best-supported "
        "hypothesis, not a proven fact.",
        severity="warn",
    ))
```

This fallback ensures the caveats block is never structurally empty even if an edge-case result has no grounding metadata and no counter-evidence.

The block is built via `C.block()`:

```python
C.block(
    "caveats-cards", "caveats",
    title="Caveats & gaps",
    reason="The limits, missing data and counter-evidence — stated so the report stays honest.",
    citations=citations,
    confidence=C.conf_from_result(result),
    layer=2,
    cards=cards,
)
```

---

### `build(result, ctx) -> [dict | None, dict]`

```python
def build(result, ctx):
    result = result or {}
    return [_ruled_out_block(result), _caveats_block(result)]
```

The public entry point. `ctx` is accepted but intentionally unused — this builder derives everything from `result` only, which is the correct behavior (caveats are a pure function of what the investigation found, not of the rendering context). Returns a two-element list where the first item may be `None`. `sections.py` handles the `None` gracefully.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Used for |
|---|---|---|---|
| `result` | `ruled_out` | `list[{hypothesis, why}]` | Accordion items (source 1) |
| `result` | `hypotheses` | `list[{statement, assessment, rationale, evidence_for, evidence_against}]` | Accordion items (source 2, richer) |
| `result` | `grounding` | `{checked, entailed, pass_rate, root_cause_entailed, root_cause_score}` | Causal ceiling + pass-rate cards |
| `result` | `caveat` | `str` | Preferred body for causal-ceiling card |
| `result` | `missing_data` | `str` | Missing-data card body |
| `result` | `counter_evidence` | `list[str]` | One card each |
| `result` | `evidence_chain` | `list[{cite, ...}]` | Validates F#/E# refs in counter-evidence |
| `result` | `confidence` | `str` (high/medium/low) | `conf_from_result()` for block-level confidence |

The `ctx` parameter is accepted but not used (the caveats section is context-independent).

### Outputs

**`ruled_out_block`** (or `None`):

```json
{
  "id": "ruled-out-list",
  "kind": "ruled_out",
  "title": "Ruled out",
  "reason": "...",
  "citations": ["F3", "F7"],
  "confidence": {"level": "medium", "score": 0.67, "why": "..."},
  "layer": 2,
  "items": [
    {
      "hypothesis": "The promo discount table was misconfigured",
      "why": "No evidence of a config change; the discount table was unchanged in the deploy.",
      "assessment": "ruled_out",
      "evidence_for": ["F2"],
      "evidence_against": ["F5", "F9"],
      "citations": ["F2", "F5", "F9"]
    }
  ]
}
```

**`caveats_block`** (always present):

```json
{
  "id": "caveats-cards",
  "kind": "caveats",
  "title": "Caveats & gaps",
  "layer": 2,
  "cards": [
    {
      "id": "caveat-causal",
      "kind": "causal",
      "severity": "warn",
      "title": "Causal claim is correlation, not entailment",
      "body": "Confidence is therefore capped at medium — ...",
      "citations": [],
      "detail": {"root_cause_entailed": false, "root_cause_score": 0.312}
    },
    {
      "id": "caveat-grounding",
      "kind": "grounding",
      "severity": "info",
      "title": "Grounding strength",
      "body": "14 of 18 cited claims were entailed by their source (78% pass rate). ...",
      "citations": [],
      "detail": {"checked": 18, "entailed": 14, "pass_rate": 0.778}
    },
    {
      "id": "caveat-missing",
      "kind": "missing_data",
      "severity": "warn",
      "title": "Missing data",
      "body": "Amplitude event data was unavailable for the April 4–6 window."
    },
    {
      "id": "caveat-counter-0",
      "kind": "counter_evidence",
      "severity": "warn",
      "title": "Counter-evidence",
      "body": "F7 shows that promo-code SAVE20 worked correctly on April 3.",
      "citations": ["F7"]
    }
  ]
}
```

Both blocks are consumed by `sections.py` → `build_sections()` which wraps them in `Section` dicts → serialized to JSON → sent as SSE event `report_spec` on the `/api/investigate` stream → `CaseReport.js` renders the collapsed accordion sections.

---

## The moat

**1. The hallucination firewall's user-facing proof.** The central anti-hallucination design of Atmos is: grounded facts are stored, causal claims are derived at query time. But a PM reading a report cannot see "this is derived not stored." The caveats block makes the epistemics *visible*: the mandatory causal-ceiling card says, in plain language, that the root-cause sentence is supported by correlation and the confidence is therefore capped at medium. This is not a disclaimer buried in fine print — it is a first-class amber card that a PM will read before acting. A generic AI summary tool cannot produce this because it does not run an NLI gate and does not track which claims are entailed vs. inferred.

**2. Proof-of-work for the conclusion.** The ruled-out accordion is a structural proof that the investigation enumerated alternative explanations and rejected them with reasoning and evidence. A competitor that runs a single LLM call over the raw data gets one answer with no audit trail. Atmos's R8/R9 PM-vs-Engineer debate stage produces structured `hypotheses[]` with explicit `assessment` labels; this module renders that audit trail so the PM knows the conclusion survived adversarial testing, not just one-shot generation.

**3. No invented content — every card traces to a real field.** The module docstring states the O1 guarantee: "every value traces to a field of `result`; nothing is invented." This is enforced structurally — there is no LLM call anywhere in this file, no string formatting that introduces new factual content, and every card is omitted when its source field is empty. The `_grounded_refs_in()` function goes further: citation chips in counter-evidence are validated against the real evidence registry before being surfaced, so a chip can never point at a non-existent entry.

**4. Determinism.** The module header explicitly documents: "pure Python, no LLM / network / randomness / clock." Given the same `result` dict, `build()` produces byte-identical output every time. This matters because `sections.py` calls `ruled_out_build(result, ctx)` twice (once for each section), and both calls must produce the same result. A non-deterministic implementation would cause the ruled-out and caveats sections to diverge between renders.

**5. The `"possible"` assessment inclusion.** Including `"possible"` (not just `"ruled_out"`) in `_DISCARDED` means the reader sees every alternative theory the investigation seriously considered, not only the dead-on-arrival ones. A "possible" theory that the investigation did not select as primary is still intellectually honest to surface — it means the PM can decide whether they agree with the AI's ranking, rather than having alternatives silently suppressed.

**6. Scale-safe cost profile.** The file calls no model and reads no database. Its CPU cost is proportional to the number of hypotheses and counter-evidence items, which are bounded by the jury/debate stage outputs (typically 3–8 hypotheses, 1–4 counter-evidence items). At 917k rows in the underlying DB, this module runs in microseconds.

---

## Website angle

- **"Atmos shows its work — including what it ruled out."** Every investigation includes an expandable "Ruled out" section listing the alternative theories the AI tested and discarded, with the reasoning and evidence refs. This is not a generated summary — it is the literal output of a PM-vs-Engineer debate stage, structured and auditable.

- **"Confidence capped at medium when the causal claim cannot be directly verified."** The mandatory causal-ceiling card means Atmos never tells a PM "high confidence" for a claim that is supported only by correlation. The NLI entailment score is surfaced as a machine-readable `detail` field alongside the human-readable card, so both the PM and any downstream automation know exactly where the ceiling came from.

- **"Every caveat is grounded — no generic disclaimers."** Missing-data cards cite the specific data gap the investigation encountered. Counter-evidence cards link to the exact evidence registry entries they reference. The grounding pass-rate card states the precise number of claims that passed NLI verification. This is the difference between "results may vary" and "14 of 18 cited claims were entailed by their source."
