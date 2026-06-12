# verdict.py — Grounded verdict + TL;DR block builder

**Location:** `brain/read/report/blocks/verdict.py` · **Subsystem:** Read Path · Report Blocks (R12 Report Composer) · **~269 lines** · **Runs in:** system python3 (read-path investigator subprocess, spawned by `.venv` FastAPI server via `POST /api/investigate` SSE)

---

## What it is

`verdict.py` is the block builder responsible for the two most prominent pieces of every investigation report: the **prose verdict** (root cause as the headline, the narrative lead as the body) and the **TL;DR bullet block** (a scannable ≤5-bullet summary of what happened, why, how bad it was, the confidence level, and what to do next). It is the "detective's closing statement" — the first thing a PM reads and the anchor every other section supports. Every value it emits traces directly to a field of the upstream `result` object; no LLM is called, no value is invented, and if there is genuinely no root cause it says so honestly instead of fabricating one.

---

## Where it sits

**Upstream (what calls it):**
- `brain/read/report/sections.py` → `verdict_build(result, ctx)` (line 75 import, called at line 198). `sections.py::build_sections` calls `verdict_build` and distributes the returned blocks across two named sections: `verdict-sticky` (the prose block, `role="verdict"`) and `tldr` (the bullets block, `role="tldr"`).

**What it calls:**
- `brain/read/report/contract.py` — imports as `C`. Uses `C._clean()` (markdown sanitizer via `casefile.strip_md`), `C.safe()` (defensive list coercion), `C.conf_from_result()` (maps `result.confidence` + `result.grounding` → a confidence dict), and `C.block()` (constructs the canonical Block dict).
- `brain/read/casefile.py` — `strip_md()` is called indirectly through `C._clean()`.

**Downstream (what consumes its output):**
- `sections.py` splits the returned block list by `role` field: `role="verdict"` blocks go into the `verdict-sticky` section (L1, always visible); `role="tldr"` blocks go into the `tldr` section (L1, always visible).
- The frontend `CaseReport.js` / `InvestigationAnswer` renders these sections, displaying the root cause as the report's hero headline and the TL;DR as a bullet strip beneath it.
- No DB writes — this is the pure-read path.

---

## Code walkthrough

### Module-level constants (lines 24–32)

```python
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+")
_MD_HDR     = re.compile(r"^\s{0,3}#{1,6}\s*", re.MULTILINE)
_LIST_MARK  = re.compile(r"^\s{0,3}(?:[-*+]\s+|\d+[.)]\s+)", re.MULTILINE)

_LEAD_MIN_SENTENCES = 2
_LEAD_MAX_SENTENCES = 4
```

Three compiled regexes and two integer thresholds. `_SENT_SPLIT` uses a lookbehind assertion to split on sentence-ending punctuation followed by whitespace — deterministic, no model. `_MD_HDR` and `_LIST_MARK` strip residual markdown header markers and list prefixes that survive after `C._clean()`. The `_LEAD_MIN/MAX_SENTENCES` constants control how many sentences of narrative prose are pulled into the verdict body (2–4 sentences; taking more would risk surfacing out-of-context detail from the `##` body sections).

---

### `_lead_paragraph(answer)` (lines 35–50)

**Signature:** `_lead_paragraph(answer: str | None) -> str`

Extracts the narrative lead from `result.answer`. The LLM-synthesized answer has the shape:

```
<lead prose paragraph>\n\n## What happened\n...
```

The function:
1. Runs `C._clean(answer)` to strip all markdown (bold, italics, backticks, links, fences, strikethrough) via the single shared sanitizer.
2. Splits on the first markdown section header (`\n\s*#{1,6}\s`) using `re.split(..., maxsplit=1)[0]` — takes only the lead, stops before the structured body.
3. Applies `_MD_HDR.sub` and `_LIST_MARK.sub` to remove any stray header/list markers inside the lead.
4. Collapses all internal whitespace and newlines to single spaces with `" ".join(head.split())`.

Returns `""` when `answer` is None or empty (None-safe throughout).

---

### `_lead_sentences(answer, *, lo, hi)` (lines 53–64)

**Signature:** `_lead_sentences(answer, *, lo=2, hi=4) -> str`

Calls `_lead_paragraph` then splits on `_SENT_SPLIT` to get individual sentences. Takes the first `hi` (4) sentences. If fewer than `lo` (2) sentences are found it keeps what is available rather than reaching past the lead boundary into the `##` body (which would change meaning). Rejoins with single spaces. This is what populates the `text` field of the prose verdict block — the "brief for the PM" that appears beneath the root-cause headline.

---

### `_root_cause_citations(result)` (lines 67–99)

**Signature:** `_root_cause_citations(result: dict) -> list[str]`

Finds the `F#` / `E#` citation refs that genuinely support the root cause. Algorithm:

1. Cleans the `result.root_cause` string via `C._clean`.
2. Builds `valid_refs`: the set of all `cite` values present in `result.evidence_chain` — only refs that resolve to a real registry entry qualify.
3. Iterates `result.hypotheses`; finds the hypothesis whose cleaned `statement` exactly matches the cleaned `root_cause` string.
4. Takes that hypothesis's `evidence_for` list and keeps only those refs that are also in `valid_refs` (intersection). De-duplicates with an order-preserving `seen` set.

The result is a list like `["F1", "F3", "E2"]` — the concrete citations that will appear as footnote anchors on the verdict block. Falls back to `[]` if nothing matches. **This is a strict grounding check**: a ref only appears if it is both declared as supporting the root-cause hypothesis AND resolvable in the evidence chain — no invented citations, no dangling refs.

---

### `_first_sentence(text)` (lines 102–109)

**Signature:** `_first_sentence(text: str | None) -> str`

Utility: clean markdown, collapse whitespace, split on `_SENT_SPLIT`, return sentence `[0]`. Used by `_tldr_bullets` to extract the "what" bullet from the narrative lead. Falls back to the full cleaned text if sentence splitting yields nothing.

---

### `_impact_bullet(result)` (lines 112–134)

**Signature:** `_impact_bullet(result: dict) -> str`

Builds the "Impact: N failed checkout events across M affected users" bullet from `result.events`. Reads `events.failure_events` and `events.failure_actor_count`. Both are coerced to `int` with try/except (tolerant of stray string values from the evidence agent). Logic:

- Both present → `"Impact: {fails} failed checkout events across {actors} affected users."`
- Only `fails` → `"Impact: {fails} failed checkout events recorded."`
- Only `actors` → `"Impact: {actors} users hit a failed checkout."`
- Neither → `""` (O1 — no bullet without data).

The template strings are hardcoded but the numbers they contain are grounded (measured counts from `evidence_tools`, not invented).

---

### `_status_bullet(result)` (lines 137–144)

**Signature:** `_status_bullet(result: dict) -> str`

Always returns a non-empty string. Calls `C.conf_from_result(result)` which maps `result.confidence` (the investigation's own level — `high|medium|low|unverifiable`) and `result.grounding` (NLI pass_rate, checked count, entailed count) into a confidence dict. Then formats:

```python
f"Status: {lvl} confidence — {why}."
# e.g. "Status: medium confidence — 3 of 5 claims entailed by a cited source; root cause not directly entailed."
```

The "always returns text" contract ensures `_tldr_bullets` always yields at least one bullet (the status), so the TL;DR block is never empty. This is where the NLI grounding score surfaces in plain English for the PM.

---

### `_action_bullet(result)` (lines 147–158)

**Signature:** `_action_bullet(result: dict) -> str`

Reads `result.integration_plan.change_tools` — the list of tools (e.g. `["github", "jira"]`) that the integration planner identified as the source of the regression. Takes the first non-empty tool name and emits:

```python
f"Next: review the {tool} change history to confirm and roll back the regression."
```

Returns `""` if `change_tools` is absent or empty. This is a grounded recommendation: the tool named is the one the investigation's own integration planner identified as carrying the relevant deploy/commit history, not a generic suggestion.

---

### `_tldr_bullets(result)` (lines 161–203)

**Signature:** `_tldr_bullets(result: dict) -> list[str]`

Assembles the ≤5 TL;DR bullets in a fixed logical order: **what → why → impact → status → next**. Step by step:

1. **what** — first sentence of `_lead_paragraph(result.answer)` via `_first_sentence`.
2. **why** — `C._clean(result.root_cause)`, but only appended if it is non-empty AND differs from the "what" bullet (avoids the degenerate case where the root cause IS the narrative opening sentence, which would repeat it verbatim).
3. **impact** — `_impact_bullet(result)` (only appended if non-empty, O1).
4. **status** — `_status_bullet(result)` (always appended — the only guaranteed bullet).
5. **next** — `_action_bullet(result)` (only appended if non-empty, O1).

Final pass: caps at 5, de-duplicates while preserving order using a `seen` set:

```python
out, seen = [], set()
for b in bullets:
    b = b.strip()
    if b and b not in seen:
        seen.add(b)
        out.append(b)
    if len(out) >= 5:
        break
```

---

### `build(result, ctx)` (lines 206–269)

**Signature:** `build(result: dict | None, ctx: dict | None) -> list[Block] | None`

The public entry point. Defensively sets `result = result or {}`. Calls `C.conf_from_result(result)` once and caches as `conf`. Reads `root = C._clean(result.get("root_cause"))`.

**Branch 1 — root cause present (lines 220–233):**

```python
blocks.append(C.block(
    "verdict-prose", "prose",
    title=root,                       # the root cause IS the headline
    reason="The grounded answer to the question.",
    citations=_root_cause_citations(result),
    confidence=conf,
    layer=1,
    text=lead or root,                # body = narrative lead (fallback to root)
    headline=root,
    role="verdict",
))
```

The `title` and `headline` fields are both set to the cleaned root cause — the frontend renders it as the hero headline. The `text` field is the 2–4-sentence narrative lead (fallback: the root cause itself when the answer yields no extractable lead). Citations are grounded `F#`/`E#` refs. `layer=1` marks it L1 (default visible, never collapsed).

**Branch 2 — no root cause (lines 234–253):**

```python
body = lead or (
    f"The available evidence is not conclusive. Missing: {missing}"
    if missing else
    "I have no conclusive evidence for a single root cause."
)
blocks.append(C.block(
    "verdict-prose", "prose",
    title="No conclusive cause",
    ...
    text=body,
    headline="No conclusive cause",
    role="verdict",
))
```

The honest "no-data" path. Falls through a two-level fallback: if there IS a narrative lead (result.answer has some prose), use it; else if `result.missing_data` names what is absent, report that; else the minimal truthful string. Crucially, `citations=[]` — no invented references when evidence is absent.

**TL;DR block (lines 255–268):**

Always appended when `_tldr_bullets` returns anything (the status bullet guarantees ≥1):

```python
blocks.append(C.block(
    "verdict-tldr", "prose",
    title="TL;DR",
    reason="A one-glance summary of what, why, impact and next step.",
    citations=_root_cause_citations(result),
    confidence=conf,
    layer=1,
    bullets=bullets,
    role="tldr",
))
```

The `role="tldr"` field is what `sections.py` uses to route this block into the separate `tldr` section rather than the `verdict-sticky` section (filtering at lines 199–200 of sections.py).

Returns `blocks` (always at least one element: either the grounded verdict or the honest "no cause"), or `None` if the list is somehow empty.

---

## Data in → Data out

### Inputs

| Field | Source | Type | Used by |
|---|---|---|---|
| `result.root_cause` | R10 cited synthesis → casefile trailer | `str \| None` | Headline; `_root_cause_citations`; `_tldr_bullets` why bullet |
| `result.answer` | R10 cited synthesis narrative | `str \| None` | `_lead_paragraph` / `_lead_sentences` for body text + what bullet |
| `result.evidence_chain` | R5 jury survivors + casefile | `list[dict]` | `_root_cause_citations` valid_refs set |
| `result.hypotheses` | R8 hypothesize + casefile | `list[dict]` | `_root_cause_citations` hypothesis match |
| `result.confidence` | R11 NLI gate / casefile trailer | `str` (`high\|medium\|low\|unverifiable`) | `C.conf_from_result` → confidence dict |
| `result.grounding` | R11 DeBERTa gate | `dict` (`pass_rate`, `checked`, `entailed`) | `C.conf_from_result` → why string |
| `result.events.failure_events` | R8.5 evidence agent (measured count) | `int \| None` | `_impact_bullet` |
| `result.events.failure_actor_count` | R8.5 evidence agent (measured count) | `int \| None` | `_impact_bullet` |
| `result.missing_data` | R10 synthesis / casefile | `str \| None` | No-cause fallback body |
| `result.integration_plan.change_tools` | R10 integration planner | `list[str]` | `_action_bullet` |
| `ctx` | Passed by `sections.py` from the composer | `dict` | Not used directly; `C.conf_from_result` reads from result |

### Outputs

`build()` returns a `list[Block]` (or `None`). Each Block is a plain `dict` produced by `C.block()`:

```python
{
  "id": "verdict-prose" | "verdict-tldr",
  "kind": "prose",
  "title": "<root cause headline>" | "No conclusive cause" | "TL;DR",
  "reason": "<why this block exists>",
  "citations": ["F1", "E2", ...],   # grounded F#/E# refs
  "confidence": {"level": "medium", "score": 0.6, "why": "3 of 5 claims entailed..."},
  "layer": 1,
  "text": "<2-4 sentence narrative lead>",        # prose block only
  "headline": "<root cause>",                      # prose block only
  "role": "verdict" | "tldr",                      # routing signal for sections.py
  "bullets": ["<what>", "<why>", "<impact>", ...], # tldr block only
}
```

`sections.py` splits on `role`: `verdict` blocks → `verdict-sticky` section (L1); `tldr` blocks → `tldr` section (L1). Both sections are included in the SSE response payload consumed by the frontend.

---

## The moat

**1. Grounding firewall at the report surface.** The verdict block is the highest-visibility output of the entire system — the PM's first read. `_root_cause_citations` enforces a double constraint before any citation reaches the headline: the ref must be declared as supporting the root-cause hypothesis (`evidence_for`) AND must resolve to a real entry in `evidence_chain`. Neither condition alone is sufficient. A hallucinated citation that the LLM invented in the synthesis but that never made it into the chain is silently dropped. This means the headline claim and its cited sources are structurally consistent, not just superficially present.

**2. The "no-data" honest path prevents fabrication under uncertainty.** The explicit `else` branch — emitting "No conclusive cause" when `root_cause` is None — is a hard guarantee. A system that always produces a confident headline (even when evidence is absent) is far more dangerous for PM decision-making than one that says nothing. The fallback chain (`lead → missing_data → minimal string`) ensures the section is never empty but also never invents a cause. Combined with `citations=[]` in the no-cause path, there are no dangling refs.

**3. Pure Python, no LLM, deterministic.** The module's module-level docstring explicitly states `DETERMINISTIC (O8)`. Every transformation (regex split, sentence extraction, bullet assembly, markdown cleaning) is pure Python with no randomness, no network call, no LLM. Given the same `result` dict, `build()` always returns the same blocks. This matters because the verdict block is what the PM screenshots, shares, and acts on — it cannot flip between runs.

**4. Markdown sanitization at the output boundary.** The LLM synthesis occasionally leaks markdown into what should be plain prose (`**bold**`, `## headers`, `- list items`). `_lead_paragraph` applies `C._clean` (the full `casefile.strip_md` sanitizer) plus its own `_MD_HDR` and `_LIST_MARK` passes to catch residual artifacts. Without this, the verdict headline would sometimes render as `**v2.2.1 caused the promo failure**` instead of `v2.2.1 caused the promo failure` — a visually broken, unprofessional headline on the PM's report.

**5. Single-source citations — no invented provenance.** The `_root_cause_citations` function refuses to invent refs. It intersects two grounded sets (the hypothesis's `evidence_for` and the chain's registered cites) before emitting anything. The same refs appear on both the prose verdict block and the TL;DR block, keeping the entire report internally consistent without a second LLM pass.

**6. The TL;DR as a grounded executive summary.** The five-bullet format (what / why / impact / status / next) is not template-filled with generic text — each slot traces to a specific field or a specific grounded count from the evidence agent. The "next" action names the actual tool from `integration_plan.change_tools`, not a generic "check your code." The impact bullet uses the measured failure count, not an estimate. An analyst who reads only the TL;DR gets correct, actionable, source-traceable information.

---

## Website angle

- **"Every answer leads with the evidence, not the confidence."** The verdict block places the root-cause statement as the literal headline of the investigation report, backed by grounded `F#`/`E#` citation refs that link directly to the retrieved KG evidence — not a confidence percentage or a generic summary. When there is no root cause, the report says so honestly rather than fabricating one.

- **"Zero hallucination at the most-read line."** The headline of every Atmos investigation report is the only line most PMs will read. `verdict.py` enforces a double-intersection citation check and a hard "no conclusive cause" branch so that line is always either verifiably grounded or explicitly inconclusive — never confidently wrong. This is the concrete, code-level proof of the hallucination firewall at the product's most visible output.

- **"A TL;DR that knows what it measured."** The five-bullet summary combines the narrative "why" with an exact measured count of failed events (from the evidence agent's grounded receipt), the NLI-checked confidence level with its entailment score in plain English, and the specific tool to investigate next — all in under five lines, all with a traceable source. Competitors offering generic LLM summaries cannot match this because the numbers come from a structured evidence pipeline, not re-generation.
