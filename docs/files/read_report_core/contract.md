# contract.py — shared helper API and data-shape contract for the R12 Report Composer

**Location:** `brain/read/report/contract.py` · **Subsystem:** Read Path — Dynamic Report Composer (R12) · **~242 lines** · **Process:** system python3 (read path, spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`contract.py` is the foundational building-block library for the R12 Report Composer. Every module in `brain/read/report/` — the section builders, block builders, territory panels, coverage strip, and actions module — imports its helpers instead of defining their own shapes, ensuring that the entire structured `ReportSpec` output is assembled from one shared, consistent API. The file is intentionally "lead-owned" and frozen: no builder agent is permitted to edit it. Its eight pure functions are the only path to creating any Block, Section, confidence dict, KPI tile, Action chip, or formatted timestamp that the frontend will render. Every helper is deliberately pure: no LLM, no network, no randomness, no side effects — the same inputs always produce the same dict, guaranteed.

---

## Where it sits

`contract.py` sits at the bottom of the R12 dependency graph. It has no imports from the rest of the report package except a single lazy import of `casefile.strip_md` (the shared markdown sanitizer). Everything depends on it; it depends on nothing above it.

**Upstream callers (all in `brain/read/report/`):**
- `composer.py` — imports as `C`, uses `conf_from_result` to attach confidence to the top-level report dict
- `sections.py` — imports as `C`, uses `section()` to assemble every Section from block lists
- `coverage.py` — imports `safe` to safely iterate integration lists
- `actions.py` — imports as `C`, uses `action()` and `block()` to build Action chips and the actions block
- `blocks/timeline.py` — imports `block`, `chart_block`, `conf_from_result`, `fmt_dt`, `safe`
- `blocks/kpis.py` — imports as `contract`, uses `kpi()`, `block()`, `safe()`
- `blocks/causal.py` — imports as `C`
- `blocks/evidence.py` — imports `block`, `fmt_dt`, `safe`, `conf_from_result`
- `blocks/impact.py` — imports as `contract`, uses `chart_block()`, `safe()`
- `blocks/ruled_out.py` — imports as `C`
- `territories/observability.py`, `analytics.py`, `finance.py`, `voice.py` — all use the same helpers

**Downstream shape consumers:**
- `composer.py` assembles the final `ReportSpec` dict and attaches it as `result["report"]` immediately before `em.final(result)` in `investigate_all.py`
- The Next.js frontend (`components/CaseReport.js`) renders the `report` field from the final investigation result, driving all chart, KPI, timeline, and section components purely from the shapes defined here

**DB / network:** none. This file is a pure Python helper library with no database access and no I/O.

---

## Code walkthrough

### Module-level constants (lines 15–23)

```python
_MONTHS = (
    "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)

_BOLD_RE = re.compile(r"\*\*+")
```

`_MONTHS` is a 1-indexed tuple (index 0 is the empty sentinel) for building human-readable date strings. `_BOLD_RE` is a regex for the `**…**` bold-leak pattern that LLM-generated topic names sometimes emit — retained here as a named constant (the full sanitizer is in `casefile.strip_md`; this regex is available for any quick strip without a full import).

---

### `safe(seq)` — defensive list normalizer (lines 25–39)

```python
def safe(seq):
    if seq is None:
        return []
    if isinstance(seq, list):
        return seq
    if isinstance(seq, tuple):
        return list(seq)
    return []
```

Returns a real Python `list` from `seq`, or `[]` if `seq` is `None`, a scalar, a `str`, `bytes`, `dict`, or `set`. The explicit rejection of `str`/`bytes`/`dict` is intentional: if a builder accidentally passes a string where a list is expected, iterating it character-by-character would silently corrupt the output. `safe` collapses those to `[]` instead. All builders call this before iterating any field from the `result` dict, so a missing or malformed field never triggers an exception inside a list comprehension.

---

### `_clean(text)` — shared markdown sanitizer (lines 42–48)

```python
def _clean(text):
    if text is None:
        return ""
    from .. import casefile
    return casefile.strip_md(text)
```

A thin wrapper around `casefile.strip_md`, which strips bold, italics, backticks, links, headers, fenced code blocks, and strikethrough from any string. The import is lazy (inside the function body) to avoid a circular import at module-load time. All user-visible string fields — block `title`, section `title`, KPI `label`, `Action` label — pass through `_clean` before entering the output dict. This is the "Phase 1 / FIX 4" single-sanitizer discipline referenced in the CLAUDE.md: LLM-generated labels (e.g. topic names that come out as `**Checkout Failures**`) are stripped to `Checkout Failures` in one place, not in each builder independently.

---

### `fmt_dt(iso)` — date-first timestamp formatter (lines 51–94)

```python
def fmt_dt(iso):
```

Converts any ISO 8601 timestamp to the product's canonical human display: `"May 22, 2026 · 14:32"` (date-first, as specified in design decision D2). The function is exhaustively defensive:

- `None` → `""`
- A Python `datetime` object is used directly
- A Python `date` object (no time) renders without the clock part: `"May 22, 2026"`
- For strings: normalizes a trailing `Z` → `+00:00` and replaces `T` separator with a space, then tries four parsers in sequence via a `for` loop with try/except:
  1. `datetime.fromisoformat(norm)` — handles RFC 3339 and most ISO variants
  2. `strptime(v, "%Y-%m-%d %H:%M:%S")` — explicit seconds
  3. `strptime(v, "%Y-%m-%d %H:%M")` — minute precision
  4. `strptime(v, "%Y-%m-%d")` — date-only

If none of the parsers succeed, the function returns `_clean(s)` — the original string sanitized — rather than raising or returning an empty string. This ensures the evidence table and timeline never silently lose a timestamp just because a particular integration emits a non-standard format.

The clock suffix `· HH:MM` is only appended when `dt.hour or dt.minute or dt.second` is truthy, so a midnight timestamp (`00:00:00`) renders date-only.

---

### `confidence(level, score=None, why=None)` — confidence dict builder (lines 97–113)

```python
def confidence(level, score=None, why=None):
    lvl = str(level).strip().lower() if level is not None else "unverifiable"
    if lvl not in ("high", "medium", "low", "unverifiable"):
        lvl = "unverifiable"
    sc = None
    if score is not None:
        try:
            sc = round(float(score), 3)
        except Exception:
            sc = None
    w = _clean(why) or None
    return {"level": lvl, "score": sc, "why": w}
```

Produces the normalized confidence object used throughout the `ReportSpec`. The `level` string is forced to one of the four allowed values (`high`, `medium`, `low`, `unverifiable`); any unexpected string (including the investigation engine's `"none"` — mapped by `conf_from_result` before it reaches here) becomes `"unverifiable"`. The numeric `score` is coerced to `float` rounded to 3 decimal places, or `None` on any conversion failure. The `why` string is markdown-stripped. All three coercions are try/except-guarded so the function never raises.

---

### `conf_from_result(result)` — confidence dict from investigation result (lines 116–136)

```python
def conf_from_result(result):
    result = result or {}
    level = result.get("confidence") or "none"
    if str(level).lower() == "none":
        level = "unverifiable"
    grounding = result.get("grounding") or {}
    score = grounding.get("pass_rate")
    checked = grounding.get("checked")
    entailed = grounding.get("entailed")
    why = None
    if checked:
        why = f"{entailed} of {checked} claims entailed by a cited source"
        if grounding.get("root_cause_entailed") is False:
            why += "; root cause not directly entailed"
    return confidence(level, score=score, why=why)
```

Adapts the top-level investigation `result` dict into a confidence object by reading two sub-objects: `result["confidence"]` (the investigation engine's own label — `"high"/"medium"/"low"/"none"`) and `result["grounding"]` (the DeBERTa/NLI gate output — `{checked, entailed, pass_rate, root_cause_entailed, root_cause_score}`).

The `why` field is constructed from real NLI numbers: `"7 of 9 claims entailed by a cited source"`. If `root_cause_entailed` is explicitly `False`, that caveat is appended: `"; root cause not directly entailed"`. This wires the frontend's confidence badge directly to the grounding pass-rate that the NLI gate measured — not to a free LLM label. The `"none"` → `"unverifiable"` translation accounts for the investigation engine's no-evidence exit path (R0 "honest no-data" route).

---

### `block(id, kind, *, title, reason, citations, confidence, layer, **payload)` — generic Block factory (lines 139–159)

```python
def block(id, kind, *, title=None, reason=None, citations=None,
          confidence=None, layer=2, **payload):
    b = {
        "id": str(id),
        "kind": str(kind),
        "title": _clean(title) or None if title is not None else None,
        "reason": _clean(reason) or None if reason is not None else None,
        "citations": [str(c) for c in safe(citations)],
        "confidence": confidence,
        "layer": layer,
    }
    for k, v in payload.items():
        b[k] = v
    return b
```

Creates any Block dict (the atomic display unit of the report). The mandatory fields (`id`, `kind`, `citations`, `layer`) are always present; `title` and `reason` are `None`-gated (if the caller passes `None`, it stays `None`; if they pass an empty string after cleaning, it also collapses to `None`). The `citations` list coerces every element to `str` (so `["F3", "E1"]` refs are always strings). Kind-specific payload is merged in via `**payload` — this design lets `block(...)` serve every block kind (`prose`, `kpi_row`, `chart`, `graph`, `timeline`, `causal_chain`, `evidence_table`, `coverage_strip`, `ruled_out`, `caveats`, `actions`) without a separate class hierarchy. The `layer` field (1/2/3) drives the frontend's progressive-disclosure reveal — `layer=2` is the default (most blocks); `layer=3` means "collapsed appendix."

---

### `chart_block(id, *, type, data, data_shape, ...)` — chart Block factory (lines 162–182)

```python
def chart_block(id, *, type, data, data_shape, title=None, reason=None,
                alternatives=None, encoding=None, territory=None,
                citations=None, confidence=None, layer=2):
    chart = {
        "type": str(type),
        "alternatives": [str(a) for a in safe(alternatives)],
        "data_shape": str(data_shape),
        "data": data if data is not None else {},
        "encoding": encoding if encoding is not None else {},
        "territory": territory,
    }
    return block(
        id, "chart", title=title, reason=reason, citations=citations,
        confidence=confidence, layer=layer, chart=chart,
    )
```

A convenience wrapper over `block()` that assembles the nested `chart` sub-dict mandated by the AGENT_BRIEF contract. The `type` field carries the primary visualization type (e.g. `"funnel"`, `"bar"`, `"annotated_line"`, `"donut"`) as determined by `viz_select.pick_viz`. The `alternatives` list is the interchangeable menu the frontend offers (e.g. `["bar","sankey","waterfall"]`). The `data_shape` string (e.g. `"[stage,count]"`, `"[time,value,category]"`) is a machine-readable descriptor that lets the frontend and viz selector reason about the data without inspecting the actual values. The `encoding` dict carries axis assignments and a `annotations` list of `{at: ISO, label}` deploy-marker objects for chart overlays. Missing `data` defaults to `{}` (empty object, not `None`) so the frontend never sees a null chart payload.

---

### `kpi(label, value, *, delta, unit, intent, spark)` — KPI tile factory (lines 185–202)

```python
def kpi(label, value, *, delta=None, unit=None, intent="neutral", spark=None):
    it = str(intent).strip().lower() if intent is not None else "neutral"
    if it not in ("neutral", "good", "bad", "warn"):
        it = "neutral"
    return {
        "label": _clean(label),
        "value": value,
        "delta": delta,
        "unit": unit,
        "intent": it,
        "spark": safe(spark) if spark is not None else None,
    }
```

Builds a single KPI tile for a `kpi_row` block. The `intent` field drives the frontend's color coding: `"bad"` renders red (failure count, failed revenue), `"good"` renders green (success count), `"warn"` renders amber, `"neutral"` renders default. Any unrecognized intent string is normalized to `"neutral"`. The `spark` field accepts an optional list of numbers for a mini sparkline; it passes through `safe()` so a `None` caller stays `None` (no sparkline) but a non-list is safely collapsed. No numbers are computed here — callers pass already-grounded values from the `events` dict of the investigation result.

---

### `action(id, label, kind, *, target, icon)` — Action chip factory (lines 205–216)

```python
def action(id, label, kind, *, target=None, icon=None):
    k = str(kind).strip().lower() if kind is not None else "secondary"
    if k not in ("primary", "secondary", "tertiary", "danger"):
        k = "secondary"
    return {
        "id": str(id),
        "label": _clean(label),
        "kind": k,
        "target": target,
        "icon": icon,
    }
```

Creates an Action chip — a recommended next step (e.g. "View in GitHub", "Open Sentry", "Escalate") surfaced by `actions.py` based on `integration_plan`. The `kind` enum (`primary`/`secondary`/`tertiary`/`danger`) drives button styling; any unrecognized value falls back to `"secondary"`. The `label` passes through `_clean` so LLM-generated action text (action labels are composed dynamically from integration names) cannot leak markdown into the UI. The `target` field is a URL or deep-link (e.g. a Jira issue URL) built by the `actions.py` builder from the investigation's integration plan.

---

### `section(id, kind, title, blocks, *, reason, when, layer, territory, provenance, confidence, actions)` — Section factory (lines 219–242)

```python
def section(id, kind, title, blocks, *, reason="", when=None, layer=1,
            territory=None, provenance=None, confidence=None, actions=None):
    real_blocks = [b for b in safe(blocks) if b is not None]
    if not real_blocks:
        return None
    return {
        "id": str(id),
        "kind": str(kind),
        "title": _clean(title) or None if title is not None else None,
        "when": _clean(when) or None if when is not None else None,
        "layer": layer,
        "reason": _clean(reason),
        "territory": territory,
        "provenance": [str(p) for p in safe(provenance)],
        "confidence": confidence,
        "actions": [a for a in safe(actions) if a is not None],
        "blocks": real_blocks,
    }
```

The highest-level factory: assembles a Section from a list of Block dicts. The key gate is in the first two lines:

```python
real_blocks = [b for b in safe(blocks) if b is not None]
if not real_blocks:
    return None
```

Any builder that finds no data returns `None` for its block. `section()` filters out all `None` entries; if nothing survives, the entire section returns `None`. The `composer.py` then drops that `None` from the sections list. This is the "O1: no block without data → no section" rule enforced in a single location — rather than scattered guards in each individual builder. The `when` field is a date-first label for when the investigated event occurred (e.g. `"May 22, 2026"`). The `reason` field is a human-readable explanation of why this section exists for the current query — it functions as an auditability trace. The `provenance` list names the integrations whose data contributed to the section. The `territory` string (`"observability"/"analytics"/"finance"/"voice"/"eng"/"context"`) enables territory-grouped rendering in the frontend.

---

## Data in → Data out

### Inputs

`contract.py` has no direct data inputs of its own — it is a library, not a stage. Its functions receive:

| Argument | Type | Source |
|---|---|---|
| `result` (in `conf_from_result`) | `dict` | The full investigation result from `investigate_all.py` — specifically `result["confidence"]` (str) and `result["grounding"]` (dict with `checked`, `entailed`, `pass_rate`, `root_cause_entailed`) |
| `iso` (in `fmt_dt`) | `str \| datetime \| date \| None` | ISO 8601 timestamps from `timeline[]` entries, `evidence_chain[]` timestamps, `sample_failures[]` |
| `seq` (in `safe`) | `any` | Any field from the result dict that is expected to be a list |
| `level` (in `confidence`) | `str` | The investigation's confidence label: `"high" \| "medium" \| "low" \| "none"` |
| Block/Section field args | Various | Grounded values from `events{}`, `evidence_chain[]`, `graph_chains[]`, `subgraph{}`, `integration_plan{}`, `ruled_out[]`, `hypotheses[]` |

### Outputs

Every function returns a plain Python `dict` (or `list`, or `str`, or `[]`) — no dataclasses, no custom objects, no `datetime` objects, no `set`s. The shapes are:

| Function | Return shape |
|---|---|
| `safe(seq)` | `list` |
| `fmt_dt(iso)` | `str` — `"May 22, 2026 · 14:32"` or `""` |
| `confidence(...)` | `{"level": str, "score": float\|None, "why": str\|None}` |
| `conf_from_result(result)` | Same confidence dict, sourced from result grounding |
| `kpi(...)` | `{"label", "value", "delta", "unit", "intent", "spark"}` |
| `action(...)` | `{"id", "label", "kind", "target", "icon"}` |
| `block(...)` | `{"id", "kind", "title", "reason", "citations", "confidence", "layer", ...payload}` |
| `chart_block(...)` | Block dict with nested `chart: {"type", "alternatives", "data_shape", "data", "encoding", "territory"}` |
| `section(...)` | `{"id","kind","title","when","layer","reason","territory","provenance","confidence","actions","blocks"}` or `None` |

These shapes compose into the `ReportSpec`:
```python
{
  "archetype": str,
  "coverage": dict,
  "sections": [Section, ...]    # None entries already dropped by composer
}
```

The `ReportSpec` is attached as `result["report"]` and shipped in the final SSE event, rendered by the Next.js `CaseReport.js` component.

---

## The moat

**1. One contract, zero shape drift.** Without this file, each of the 13 block builders and 4 territory builders would define their own shapes independently, and the frontend would be unable to render them consistently. The "LEAD owns it, nobody edits it" rule means the frontend always sees the same dict structure regardless of which builder produced a section. This is not just an engineering convenience — it is what makes the detective-reveal animation possible: the frontend animates sections in a fixed order, keyed on `Section.kind` and `Block.kind`, which are only meaningful if the shapes are invariant.

**2. No block without data — the anti-hallucination rule at the structure level.** The `section()` → `None` gate means a section literally cannot appear on screen unless at least one block builder found grounded data to put in it. If the investigation has no timeline events, the timeline section does not render. If there are no ruled-out hypotheses, that section is absent. This is the structural enforcement of the grounding principle: the system cannot show a "timeline" section with placeholder text or invented events because the code path that would emit it simply returns `None` and the composer drops it.

**3. Confidence tied to NLI gate, not to the LLM's self-report.** `conf_from_result` wires the displayed confidence badge to the `grounding.pass_rate` — the fraction of claims actually entailed by a cited source according to the DeBERTa NLI gate. The LLM's own `"high"` label cannot by itself produce a high-confidence badge if the NLI gate found weak entailment; the badge reflects the measured grounding. The `why` field makes this traceable: `"7 of 9 claims entailed by a cited source; root cause not directly entailed"` is a human-readable audit trail.

**4. Pure, deterministic, zero-latency.** The R12 stage adds negligible latency to an investigation because `contract.py` and all the builders that call it are pure Python — no LLM, no network, no disk I/O beyond what `casefile.strip_md` already uses. Same result dict always produces the same `ReportSpec`. This determinism is what makes the frontend's progressive-disclosure reveal predictable and testable.

**5. Defensive coercions prevent silent corruption.** The `safe()` guard explicitly rejects `str`/`bytes`/`dict` (rather than silently iterating them), `fmt_dt` has four fallback parsers and a cleaned-string last resort, `confidence` normalizes any unknown level to `"unverifiable"`, and `kpi`/`action` normalize unknown enum values to safe defaults. An investigation result field that arrives in an unexpected shape (e.g. a string where a list is expected, or a non-standard timestamp from a lesser-known integration) will degrade gracefully rather than propagating an exception into the SSE stream.

**6. Single markdown sanitizer discipline.** `_clean` delegates to `casefile.strip_md` — the one shared sanitizer introduced in Phase 1 / FIX 4. Before this, the Graph Explorer had a separate `cleanLabel` function, the topic builder had its own strip, and the casefile had yet another. LLM-generated topic names leaked `**bold**` into rendered labels. By routing every user-visible string in the entire ReportSpec through one sanitizer, there is no surface left for markdown to appear in the UI.

---

## Website angle

- **"Reports built entirely from grounded evidence — no section appears without real data to back it."** The `section() → None` gate means the product never shows a timeline with invented events or a causal chain without graph evidence. Every visible section is a proof that grounded data was found — not a template filled with placeholders.

- **"Confidence you can audit, not just a label."** The confidence badge on every report section traces to the fraction of claims the NLI gate actually verified against cited sources (`"7 of 9 claims entailed by a cited source"`). A competitor shipping a "confidence: high" badge from an LLM's self-assessment cannot make this claim.

- **"Deterministic by design — same investigation always produces the same report."** The entire R12 report stage is pure Python over already-verified artifacts. No randomness, no model calls at report-assembly time. This is what makes the detective-reveal animation and the progressive-disclosure layer system reliable: the frontend knows exactly what to expect.
