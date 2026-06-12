# evidence.py — Evidence table block builder with per-claim entailment classification

**Location:** `brain/read/report/blocks/evidence.py` · **Subsystem:** Read Path · Report Blocks (R12 Report Composer) · **~125 lines** · **Process:** system python3 (read-path investigator subprocess, spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`evidence.py` is the block builder that turns the investigation's raw `evidence_chain` — a list of cited claims produced during R10 synthesis — into a structured, frontend-renderable `evidence_table` block. For each claim that carries a valid citation reference, it resolves which integration the source signal came from, formats the event timestamp human-readably, and classifies the NLI check result as one of three discrete labels: `confirms`, `correlates`, or `insufficient`. The result is a single table block (or `None` if nothing is citable) that the report composer inserts as the "Evidence" section of the investigation report.

---

## Where it sits

**Upstream — what calls it:**
- `brain/read/report/sections.py` — `build_sections()` imports `evidence_build` and calls `evidence_build(result, ctx)` after the causal section (step 6 in the fixed section order). The gate condition is `len(C.safe(result.get("evidence_chain"))) >= 1`; if the chain is empty `build_sections` short-circuits before calling this builder at all.
- `brain/read/report/composer.py` — `compose(result)` calls `build_sections(result, ctx)`, which in turn calls this builder. `compose` is the single public entry point of the R12 Report Composer.

**Downstream — what it calls / reads:**
- `brain/read/report/contract.py` — imports `block`, `fmt_dt`, `safe`, `conf_from_result`. These are the shared pure helpers that produce consistently-shaped output dicts.
- `result["evidence_chain"]` — the primary input: list of `{claim, cite, node_id, entailed, nli_score, timestamp}` dicts produced by R10 (cited synthesis).
- `result["subgraph"]` — reads `subgraph["nodes"]` to resolve `node_id → integration` name. No writes.
- `result["events"]["relevance_floor"]` — the same NLI relevance floor the R5 node-jury used during the investigation. Grounding the icon threshold in the investigation's own gate keeps the scoring consistent rather than hardcoding an arbitrary number.

**Output — consumed by:**
- The frontend `CaseReport.js` renderer, which receives the ReportSpec (archetype + sections) over SSE and renders `evidence_table`-kind blocks as a tabular UI panel. Columns are driven by the `_COLUMNS` list emitted in the block payload.
- `sections.py` wraps the returned block in a `C.section("evidence", "evidence_table", ...)` with `layer=2` (collapsed accordion — one click away, not obscured but not dominant).

---

## Code walkthrough

### Module-level docstring (lines 1–23)

The docstring doubles as a self-contained spec. It declares:
- The data contract for `result.evidence_chain` items: `{claim, cite:"F#"|"E#", node_id, entailed:bool, nli_score:float, timestamp:ISO}`.
- The grounding rule (O1): a row is emitted only for a claim that carries a real `cite` ref. A claim without a ref has no registry anchor and is silently dropped.
- The whole block returns `None` when no citable rows survive.
- The three-way `entail_icon` ternary: `confirms` (entailed truthy) → `correlates` (nli_score ≥ floor) → `insufficient` (otherwise).
- Determinism guarantee: pure dict/list work, no LLM, no network, no randomness, no clock.

### `_COLUMNS` (lines 32–39)

```python
_COLUMNS = [
    {"key": "ref", "label": "Ref", "type": "ref"},
    {"key": "claim", "label": "Claim", "type": "text"},
    {"key": "integration", "label": "Source", "type": "integration"},
    {"key": "timestamp", "label": "When", "type": "date"},
    {"key": "entail_icon", "label": "Check", "type": "icon"},
    {"key": "nli_score", "label": "Score", "type": "score"},
]
```

A module-level constant list of six column-descriptor dicts. Each has `key` (the row field name), `label` (the display header string), and `type` (the frontend cell-type hint). The `type` field drives the frontend renderer's per-cell formatting: `ref` renders as a citation anchor, `integration` as a logo badge, `date` as formatted text, `icon` as a visual check indicator, `score` as a numeric badge. This is the contract between the Python builder and `CaseReport.js`.

### `_entail_icon(entailed, nli_score, floor)` (lines 42–52)

```python
def _entail_icon(entailed, nli_score, floor):
    """confirms (entailed) | correlates (score ≥ floor) | insufficient (otherwise)."""
    if entailed:
        return "confirms"
    if nli_score is not None:
        try:
            if float(nli_score) >= float(floor):
                return "correlates"
        except (TypeError, ValueError):
            pass
    return "insufficient"
```

Pure function, three possible returns, strict priority:

1. **`confirms`** — the claim is NLI-entailed by its cited source. `entailed` is already a bool coerced upstream with `bool(item.get("entailed"))`. This is the strongest grounding label: the DeBERTa-NLI model (R11 gate) determined the source text genuinely supports the claim.
2. **`correlates`** — not entailed but the raw `nli_score` float clears the investigation's own `relevance_floor`. The floor is read from `result.events.relevance_floor` (the same value the R5 node-jury used as its gate), so the "correlates" band is grounded in the investigation's own data rather than an arbitrary constant. The `float()` coercions with a `try/except` guard against non-numeric scores arriving as strings or `None`.
3. **`insufficient`** — everything else: score absent, below floor, or unparseable.

This three-tier vocabulary is intentionally non-binary. A claim that "correlates" (score above floor but not entailed) is meaningful signal the user should weigh, but it is distinguishable from a fully-entailed claim. A claim that is "insufficient" should be read with scepticism.

### `build(result, ctx)` (lines 55–124)

The single public function. `ctx` (the shared composer context dict) is accepted but not used by this builder — the floor and subgraph are both drawn directly from `result`.

**Step 1 — early exits and chain extraction (lines 57–60):**
```python
result = result or {}
chain = safe(result.get("evidence_chain"))
if not chain:
    return None
```
`safe()` (from `contract.py`) collapses `None`, non-list, or non-tuple to `[]`. A missing or empty chain immediately returns `None` — the block simply does not appear in the report rather than rendering an empty table.

**Step 2 — build the `node_id → integration` lookup (lines 63–67):**
```python
subgraph = result.get("subgraph") or {}
node_integration = {}
for n in safe(subgraph.get("nodes")):
    if isinstance(n, dict) and n.get("id"):
        node_integration[n["id"]] = n.get("integration")
```
Iterates `result["subgraph"]["nodes"]` once upfront to create a plain dict keyed by node `id`. The `isinstance(n, dict) and n.get("id")` guard prevents a corrupt node entry from crashing the loop. Integration is stored as `None` when the node has no `integration` field — that propagates into the row so the frontend cell is empty rather than fabricated.

**Step 3 — read the relevance floor (lines 70–73):**
```python
events = result.get("events") or {}
floor = events.get("relevance_floor")
if not isinstance(floor, (int, float)):
    floor = 0.0
```
The floor is the same threshold the R5 node-jury used when it decided whether a signal's cosine similarity was high enough to enter the jury pool (default 0.45 per `brain/config.py`, `READ_JURY_ML_FLOOR`). Reusing it here means the "correlates" band is grounded: a score that clears this floor in the evidence table is the same score the jury considered meaningful. The fallback to `0.0` only triggers if the field is entirely absent from the result — it is a safe neutral, not a meaningful threshold.

**Step 4 — per-claim row construction (lines 75–109):**
```python
rows = []
citations = []
for item in chain:
    if not isinstance(item, dict):
        continue
    ref = item.get("cite")
    if not ref:
        continue
    ref = str(ref)
    ...
    rows.append({...})
    citations.append(ref)
```

For each item in the chain:
- Non-dict items are skipped (defensive guard).
- Items without a `cite` ref are silently dropped — this is the O1 grounding rule enforced inline: a claim with no citation anchor cannot be a row in a citable evidence table.
- `ref` is normalized to `str` (cite values like `"F3"` or `"E7"` are string registry pointers).
- `node_id` is read; if present and in `node_integration`, the integration name is resolved; otherwise `None`.
- `ts = item.get("timestamp")` is passed to `fmt_dt(ts)` which formats ISO8601 to `"May 22, 2026 · 14:32"` date-first per the design spec (`D2`). On any unparseable input `fmt_dt` returns `""` without raising.
- `nli` is coerced to a float rounded to 3 decimal places, or `None` for missing/non-numeric values.
- `entailed = bool(item.get("entailed"))` — explicit bool coercion so truthy strings like `"true"` or `1` also resolve correctly.
- Each row dict is appended: `{ref, claim, node_id, integration, timestamp, entail_icon, nli_score}`.
- The `ref` string is also appended to `citations` — the parallel list fed to `block()` as the block's top-level citation registry.

**Step 5 — O1 final exit (lines 111–113):**
```python
if not rows:
    return None
```
After the loop, if no citable rows survived (e.g. every claim in the chain had no `cite` ref), the builder returns `None`. No empty table is emitted.

**Step 6 — assemble and return the block (lines 115–124):**
```python
return block(
    "evidence-table", "evidence_table",
    title="Evidence",
    reason="Each cited claim is shown with its source and entailment check.",
    citations=citations,
    confidence=conf_from_result(result),
    layer=2,
    rows=rows,
    columns=_COLUMNS,
)
```
Calls `contract.block()` which returns a plain JSON-serializable dict with fixed keys (`id`, `kind`, `title`, `reason`, `citations`, `confidence`, `layer`) merged with the kind-specific payload (`rows`, `columns`).

- `conf_from_result(result)` maps `result.confidence` + `result.grounding.pass_rate` into a `{level, score, why}` dict — the block's confidence is the investigation's own grounding pass rate, not a per-claim average.
- `layer=2` matches the section's `layer_for("evidence")` value in `sections.py` — L2 is the collapsed-accordion tier (important detail, one click to open).

---

## Data in → Data out

### Inputs

| Source | Field | Type | Notes |
|---|---|---|---|
| `result["evidence_chain"]` | list | `[{claim, cite, node_id, entailed, nli_score, timestamp}]` | Produced by R10 synthesis. Claims without `cite` are dropped. |
| `result["subgraph"]["nodes"]` | list | `[{id, integration, ...}]` | KG subgraph nodes; used only for `node_id → integration` resolution. |
| `result["events"]["relevance_floor"]` | float | e.g. `0.45` | The jury's own NLI gate threshold. Falls back to `0.0` if absent. |
| `result["confidence"]` | str | `"high"/"medium"/"low"/"none"` | For the block-level confidence dict via `conf_from_result`. |
| `result["grounding"]` | dict | `{pass_rate, checked, entailed, root_cause_entailed}` | For the block-level confidence `score` + `why`. |
| `ctx` | dict | composer context | Accepted but not consumed by this builder. |

### Outputs

A single `evidence_table` Block dict (or `None`):

```python
{
    "id": "evidence-table",
    "kind": "evidence_table",
    "title": "Evidence",
    "reason": "Each cited claim is shown with its source and entailment check.",
    "citations": ["F3", "E1", ...],          # ref strings for all rows
    "confidence": {                           # investigation-level grounding
        "level": "medium",
        "score": 0.714,
        "why": "5 of 7 claims entailed by a cited source"
    },
    "layer": 2,
    "rows": [
        {
            "ref": "F3",
            "claim": "Promo code SAVE20 failed validation on v2.2.1",
            "node_id": "node:12345",
            "integration": "stripe",
            "timestamp": "Apr 14, 2026 · 09:17",
            "entail_icon": "confirms",
            "nli_score": 0.812
        },
        ...
    ],
    "columns": [
        {"key": "ref",          "label": "Ref",    "type": "ref"},
        {"key": "claim",        "label": "Claim",  "type": "text"},
        {"key": "integration",  "label": "Source", "type": "integration"},
        {"key": "timestamp",    "label": "When",   "type": "date"},
        {"key": "entail_icon",  "label": "Check",  "type": "icon"},
        {"key": "nli_score",    "label": "Score",  "type": "score"},
    ]
}
```

The block is consumed by `sections.py` → `composer.py` → the `/api/investigate` SSE response → `CaseReport.js` in the Next.js frontend.

---

## The moat

**Anti-hallucination: the grounding O1 rule enforced in code.** A claim can only appear in the evidence table if it carries a real citation ref (`cite`). No ref means no anchor in the source registry — the row is silently dropped rather than showing an ungrounded assertion. This enforces at the block-construction layer the same "every claim must be citable" invariant the synthesis stage (R10) demands. The result is that the evidence table cannot contain fabricated or unverifiable rows, even if upstream synthesis occasionally generates a claim without a citation.

**Three-tier entailment vocabulary (not a binary pass/fail).** The `confirms/correlates/insufficient` classification exposes the DeBERTa-NLI result to the user in a usable form. A binary entailed/not-entailed label would hide the fact that many real causal signals "correlate" (score above the jury floor) without being verbatim-entailed — a nuance that matters for PM decision-making. At the same time, labeling these `correlates` rather than `confirms` prevents the system from overclaiming.

**Floor grounded in the investigation's own jury gate.** The "correlates" band uses `result.events.relevance_floor` — the exact threshold the R5 node-jury used during the investigation — rather than a hardcoded constant. This means the icon classification is self-consistent: a claim the jury considered relevant enough (score above floor) shows `correlates`; one that fell below that gate shows `insufficient`. No arbitrary second threshold is introduced.

**Pure, zero-cost, deterministic.** No LLM call, no network I/O, no randomness, no clock. The builder is a pure function over plain Python dicts. It is instantaneous at any scale, runs identically on every invocation for the same input, and cannot produce different results on a re-run. This satisfies the Cost Principle (LLM only on the hard ~5%) and the determinism requirement (same query + same data → same output).

**Cross-integration source attribution.** The `node_id → integration` resolution via `subgraph["nodes"]` means each row in the table shows which of the 18 SaaS sources (stripe, sentry, github, jira, etc.) the claim came from. A PM reading the table can immediately see "this claim is grounded in a Stripe event" vs "this claim is from a Jira issue" without digging into raw payloads. This cross-tool provenance transparency is only possible because all 18 integrations' signals live in one shared KG and every subgraph node carries its source integration.

**Never raises on bad data.** Every field access is guarded: `safe()` collapses any non-list to `[]`, `bool()` coercion on `entailed`, `try/except` in `_entail_icon` around the float coercions, `isinstance` guards on every loop iteration. A corrupt upstream result (partial crash in synthesis, missing fields) produces a degraded table or `None` — never a Python exception that crashes the report compositor.

---

## Website angle

- **"Every claim is cited and NLI-verified before it reaches your screen."** The evidence table is the proof: each row shows the exact source integration, the original event timestamp, and whether DeBERTa confirmed, correlated, or found insufficient support — so you can audit every assertion the AI makes without leaving the report.

- **"Grounding confidence you can read, not just a score."** The three-tier `confirms / correlates / insufficient` vocabulary turns a raw NLI float into a human-readable check that non-ML practitioners can act on. The threshold is the same one the investigation's own jury used — so the label is internally consistent, not a post-hoc overlay.

- **"Cross-tool provenance in one table."** When the checkout investigation surfaces claims from Stripe, Sentry, and GitHub simultaneously, the Source column shows you exactly which integration each claim came from — because all 18 tools live in one shared knowledge graph.
