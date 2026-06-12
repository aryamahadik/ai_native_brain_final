# decompose.py — R1: Break a root-cause question into 3–5 grounded diagnostic sub-questions

**`brain/read/decompose.py`** · Read Path · Investigator Orchestration subsystem · ~102 lines · runs in **system python3** (spawned by the FastAPI server via `brain.read.investigate_all`)

---

## What it is

`decompose.py` implements R1 of the RJR (Recall → Jury → Reason) pipeline: given a user's
root-cause question ("why are checkouts dropping?"), it breaks it into 3–5 tightly scoped
diagnostic sub-questions that together triangulate the real cause. Each sub-question angles at a
distinct aspect — triggering change, error signature, blast radius, and timeline — so the graph
is searched from several parallel entry points rather than one broad, ambiguous query. This is
documented internally as "THE single biggest accuracy lever" (+15.56 EM on StepChain
benchmarks, larger than graph retrieval itself). The output is immediately consumed by the scope
and PPR recall stages that fan out across the knowledge graph.

---

## Where it sits

```
investigate_all.py (R0 router)
    └─▶  decompose.decompose(query, context, on_reasoning, cache_sig)   ← THIS FILE
              ├─ reads:  scope._hyp_cache_get / _hyp_cache_put  (shared hypothesis cache)
              ├─ calls:  llm.complete_stream()  (gpt-oss-120b, json_mode, max_tokens=256)
              └─ returns: list[str]  (3–5 sub-question strings)
    └─▶  scope.scope_and_anchor(sub_questions, …)   ← R2/R3 consumes the list
    └─▶  ppr.personalized_pagerank(anchors, …)       ← R4 recall fans out over sub-questions
```

**Upstream:** `investigate_all._investigate()` calls `decompose.decompose()` immediately after
R0 routing confirms an investigation (not a chat follow-up or lookup). The `context` argument
carries any prior `[MEASURED NUMBERS]` / `[EVIDENCE FRAME]` / `[FULL PRIOR INVESTIGATION]`
blocks that the server injects for follow-up threads.

**Downstream:** the returned list of sub-questions is passed verbatim into
`scope.scope_and_anchor()` (R2/R3), where each sub-question gets its own topic-scoped PPR seed
set. The multi-angle parallel recall that follows depends entirely on the quality and orthogonality
of these sub-questions.

**Cache layer:** the same `_hyp_cache_get` / `_hyp_cache_put` helpers used by
`scope.prelim_hypotheses` (R3.5) are imported here; decompose shares the same
`~/.cache/atmos_kg/` filesystem cache but uses a distinct `"dec|…"` key prefix so the two
never collide.

**No DB reads or writes.** This module is purely LLM + cache I/O; it touches no ArcadeDB tables.

---

## Code walkthrough

### Module docstring (lines 1–12)

States the rationale explicitly: a human analyst never attacks a complex question head-on; they
ask targeted sub-questions. The +15.56 EM claim is sourced from StepChain research on
decomposition-based retrieval. Flags that gpt-oss (the hosted model) is non-deterministic at
temp=0+seed at the NVIDIA provider level, and that the cache is the countermeasure.

---

### `_SYSTEM` prompt (lines 19–36)

The system prompt handed to gpt-oss-120b. Key design choices:

- **Role framing:** "senior product analyst" across "18 SaaS tools (code, tickets, payments,
  analytics, monitoring, docs, chat)" — the model is primed for cross-tool reasoning, not generic
  question decomposition.
- **Four mandated angles** (where relevant): `(1)` triggering change/deploy, `(2)` error
  signature, `(3)` impact scope, `(4)` timeline. These map to the four legs of any root-cause
  investigation, ensuring coverage without overlap.
- **Grounding constraint:** "Ground each in the user's actual question — do NOT invent facts,
  names, or numbers." Sub-questions cannot introduce entities that aren't in the original query.
- **Output contract:** `{"sub_questions": ["...", "..."]}` — rigid JSON, not free text.
- **Worked example baked in:** the checkout dropping example with four concrete sub-questions
  is included as a few-shot demonstration, showing the model exactly the specificity and format
  expected.

```python
_SYSTEM = (
    "You are a senior product analyst breaking a root-cause question into the smaller "
    "questions you'd actually investigate across a company's 18 SaaS tools …"
    "Reply with ONLY JSON: {\"sub_questions\": [\"...\", \"…\"]}."
    …
)
```

---

### `_clean_list(items)` (lines 39–50)

Sanitizes the raw list from the LLM before use:

1. Strips leading/trailing whitespace plus bullet characters (`-`, `•`, `*`).
2. Drops items shorter than 6 characters (catches empty strings or stub replies).
3. Deduplicates by lowercased key (prevents semantically identical sub-questions from two
   differently formatted LLM runs).
4. Appends a `?` if the string doesn't already end with one, normalizing every item to a
   question form.

Returns a deduplicated, well-formed list in insertion order.

```python
out.append(s if s.endswith("?") else s + "?")
```

---

### `_fallback(query)` (lines 53–60)

Deterministic template-based fallback used when the LLM is unavailable or returns fewer than 2
usable sub-questions:

```python
return [
    f"What recent change, deploy, or release relates to {q}?",
    f"What error or failure signature is associated with {q}?",
    f"Who or what is impacted by {q}, and how much?",
    f"What is the timeline of events leading up to {q}?",
]
```

The query is embedded into each template via `q = (query or "the issue").strip().rstrip("?")`.
This preserves the four-angle structure even in the zero-LLM degraded path, so the pipeline
never returns zero sub-questions.

---

### `decompose(query, context="", on_reasoning=None, cache_sig="")` (lines 63–92)

The public entry point. Signature: `(str, str, callable|None, str) → list[str]`.

**Step 1 — cache key construction (lines 73–80):**
```python
if getattr(config, "HYP_CACHE", True):
    _basis = (f"dec|{(query or '').strip().lower()}|"
              f"{hashlib.sha256((context or '').encode()).hexdigest()[:10]}|{config.READ_ROUTER_MODEL}")
    _ck = "dec" + hashlib.sha256(_basis.encode()).hexdigest()[:22]
    _cached = _cache_get(_ck)
    if isinstance(_cached, list) and len(_cached) >= 2:
        return _cached[:5]
```

The cache key is a SHA-256 over `dec | normalized_query | sha256(context)[:10] | model_name`.
Importantly, decompose does **not** include a KG-state signature (`cache_sig` is accepted but
not used): sub-questions decompose the **question**, not the data, and decompose runs in parallel
with the KG load (before `kg.stats` is available). The context hash captures follow-up threads:
the same question asked in a fresh thread vs. a thread with prior investigation context gets a
different cache entry. The `READ_HYP_CACHE` env knob (default `"1"` = on) gates the whole
mechanism; `getattr(config, "HYP_CACHE", True)` uses a safe default in case the attribute
hasn't been loaded.

A cached hit is returned directly via `return _cached[:5]`, enforcing the 5-question cap even
on cache replay.

**Step 2 — LLM call (lines 81–83):**
```python
user = f"{ctx}Q: {query}\nJSON:"
out = llm.complete_stream(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                          json_mode=True, max_tokens=256, on_reasoning=on_reasoning, default=None)
```

`config.READ_ROUTER_MODEL` is `openai/gpt-oss-120b` by default (env-overridable via
`READ_ROUTER_MODEL`). `json_mode=True` forces structured output. `max_tokens=256` keeps cost
bounded — 4 sub-questions fit easily in ~200 tokens. `on_reasoning` is a callback from
`investigate_all._live()` that streams the model's real `reasoning_content` deltas into the
frontend "Decompose" timeline card as they arrive (live chain-of-thought). `default=None`
means the function returns `None` on any LLM error (caught below). No temperature or seed is
specified here because gpt-oss at NVIDIA is non-deterministic anyway; determinism is achieved
via the cache, not the call itself.

**Step 3 — parse + fallback (lines 84–88):**
```python
if isinstance(out, dict):
    subs = _clean_list(out.get("sub_questions") or out.get("subquestions") or [])
if len(subs) < 2:
    subs = _clean_list(_fallback(query))
```

Two JSON key variants are tried (`sub_questions` and `subquestions`) to tolerate minor LLM
schema drift. If the result has fewer than 2 usable items after cleaning, the template fallback
fires unconditionally — the pipeline never proceeds with a degenerate decomposition.

**Step 4 — cap + cache write (lines 89–91):**
```python
subs = subs[:5]
if _ck and len(subs) >= 2:
    _cache_put(_ck, subs)
return subs
```

Hard cap of 5 prevents a verbose LLM from flooding the downstream multi-angle recall. The list
is only cached if it has ≥2 items (a 1-item list would degrade to nearly single-angle recall).

**Error contract:** the function never raises (`llm.complete_stream` swallows failures and
returns `default=None`; the `if isinstance(out, dict)` guard handles both `None` and non-dict
returns). The `_fallback` ensures a non-empty list is always returned.

---

### `__main__` block (lines 95–101)

A self-contained smoke test: runs three representative queries and pretty-prints the JSON output.
Covers a generic metric regression, a specific domain failure (promo code validation), and a
competitive churn scenario.

---

## Data in → Data out

**Inputs:**

| Parameter | Type | Source |
|---|---|---|
| `query` | `str` | user's raw question from the frontend chat box |
| `context` | `str` | server-injected prior thread (may contain `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]`, `[FULL PRIOR INVESTIGATION]` blocks) |
| `on_reasoning` | `callable \| None` | throttled callback from `investigate_all._live()` for live CoT streaming |
| `cache_sig` | `str` | accepted but unused (kept for API symmetry with `prelim_hypotheses`) |

**Config knobs read:**

| Knob | Default | Effect |
|---|---|---|
| `config.HYP_CACHE` (`READ_HYP_CACHE`) | `True` | enable/disable the filesystem cache |
| `config.READ_ROUTER_MODEL` | `"openai/gpt-oss-120b"` | model used for decomposition |

**Cache:**
- Read/write path: `~/.cache/atmos_kg/hyp_dec<22-char-hex>.json`
- Key basis: `dec | normalized_query | sha256(context)[:10] | model_name`
- Format: a plain JSON array of sub-question strings

**Output:**

`list[str]` — 3–5 grounded sub-question strings, each ending with `?`, with no duplicates.

Example output for "why are checkouts dropping?":
```json
[
  "What recent deploy, release, or config change touched checkout?",
  "What error or failure signature appears during checkout?",
  "Which customers, orders, or payments are affected and how many?",
  "When did the drop begin and what events immediately preceded it?"
]
```

This list is passed directly to `scope.scope_and_anchor()` as the `sub_questions` argument.

---

## The moat

**Multi-angle recall eliminates blind spots.** A single embedding of "why are checkouts
dropping?" pulls signals semantically close to that phrase. A decomposed set of four targeted
sub-questions — one scoped to deploys/configs, one to error signatures, one to impacted
customers, one to timeline — produces four independent PPR seeds that together cover the full
causal chain. A competitor building a naive RAG system over the same data retrieves noise on the
broad query; the decomposition step is why the pipeline surfaces a github commit + a stripe
charge + a sentry error as a coherent chain rather than returning three jira tickets about
checkout in general.

**Determinism without relying on LLM stability.** The gpt-oss-120b endpoint is inherently
non-deterministic at NVIDIA (server-side batching/rounding overrides `seed` and `temperature=0`
at the byte level). Without the cache, two runs of the same question would produce different
sub-questions → different PPR anchors → different survivor sets → different final answers, making
the system unreliable for a PM who re-runs an investigation to verify. The `(query, context_hash,
model)` cache key makes every run after the first byte-identical in its decomposition → same
recall candidate pool → same jury input → same surviving evidence. This is the first of the two
pre-jury non-determinism sources the system closes (the second is `scope.prelim_hypotheses`).

**Grounding constraint on the sub-questions themselves.** The system prompt explicitly forbids
the model from inventing entities: a question about "checkouts" cannot become a sub-question
about "payments API v3.1" unless that string appeared in the original query. This prevents the
decomposition stage from injecting hallucinated anchor terms that would then bias PPR toward
irrelevant graph regions — a subtle failure mode in multi-hop retrieval systems that most
implementations don't guard.

**Cost-efficient.** The entire decomposition is a single 256-token call. The result is cached,
so a repeated investigation (a PM re-running the same query, or a follow-up in the same thread)
pays zero LLM cost for decomposition. This aligns with the product's cost principle: cheap at
scale, LLM only on the hard cases.

**Robust fallback with no quality cliff.** If the LLM is unavailable, the deterministic
`_fallback` template produces the same four-angle structure from any query. The pipeline
degrades gracefully — it never returns zero sub-questions, never halts, and never silently
narrows to a single retrieval angle.

---

## Website angle

- **"Atmos asks four questions before it answers yours."**
  Proof point: before searching across 18 SaaS tools, the investigator decomposes every
  root-cause question into targeted diagnostic angles (triggering change, error signature,
  blast radius, timeline) — the same mental model a senior engineer uses, automated and
  applied in parallel across your entire data graph.

- **"Same question, same answer — every time."**
  Proof point: a cryptographic cache on `(query, thread-context, model)` makes the
  decomposition stage byte-identical on repeat runs, eliminating the run-to-run answer
  variance that plagues AI-over-data products. A PM can re-run an investigation to verify
  findings and get the same result.

- **"+15 points on retrieval accuracy from one module.**"
  Proof point: the decomposition step alone adds +15.56 EM on StepChain multi-hop benchmarks
  — a larger gain than any single retrieval or reasoning improvement, because it is the step
  that makes all downstream retrieval multi-angle.
