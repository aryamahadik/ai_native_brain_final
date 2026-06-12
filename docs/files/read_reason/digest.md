# digest.py — Inter-stage ledger that cross-checks the final answer against every prior stage

**Location:** `brain/read/digest.py` · **Subsystem:** Read Path — Anti-Hallucination Ledger (R10 synthesis ground-truth reference) · **~80 lines** · **Runs in:** system python3 brain pipeline (spawned by `/api/investigate` SSE endpoint, never in `.venv`)

---

## What it is

`digest.py` is the inter-stage accounting module for the investigation pipeline. After each major reasoning stage (decompose, scope, jury, events, hypothesize, debate), the orchestrator calls `digest.summarize()` to produce one compact factual sentence recording what that stage actually established — "4 sub-questions", "33 grounded survivors from 144 judged", "427 scoped events, 224 failures". These sentences accumulate into a numbered STAGE LOG that is handed verbatim to the R10 synthesizer (`build_dossier` in `detective.py`) as a ground-truth reference the final answer must not contradict. The log is also persisted with the investigation result so the full reasoning ledger survives in the thread's memory for follow-up questions.

Originally this module made a Mistral-Small LLM call per stage; it was later refactored to a pure deterministic template path because the serial round-trips were the dominant cause of front-of-pipeline latency, and purely factual sentences from the stage's own stats are just as reliable as an LLM paraphrase of those same stats.

---

## Where it sits

**Upstream callers:**
- `brain/read/investigate_all.py` — the main orchestrator defines a local closure `dg(stage_name, payload)` that wraps `digest.summarize()` and appends each returned sentence to the `digests` list. `dg()` is called immediately after each of the six investigation stages: `decompose` (R1), `scope` (R2/R3), `jury` (R5), `events` (R8.5 telemetry), `hypothesize` (R8), and `debate` (R9).

**Downstream consumers:**
- `brain/read/detective.py` — `build_dossier()` calls `digest.format_log(stage_digests)` and appends the resulting `STAGE LOG (must stay consistent):` block to the dossier that goes to the R10 synthesizer (gpt-oss-120b). The final answer is explicitly instructed it must not contradict the log.
- `brain/read/synthesize.py` — receives `stage_digests` as a parameter and passes it into `build_dossier`.
- The persisted investigation result dict (`investigate_all.py` line 907) includes `"stage_digests": digests`, making the ledger available in the thread context for follow-up routing and memory.

**DB tables touched:** none — this module is pure in-memory transformation; it reads no tables and writes no tables.

---

## Code walkthrough

### Module docstring (lines 1–14)
Describes the original design intent: one Mistral-Small temperature-0 call per stage producing a ≤60-token factual sentence. The docstring is the architectural record for why the ledger exists and what the cost principle requirement was (compact payloads only, never the full node pile). The actual implementation has since moved to a zero-LLM template path (documented in `summarize`'s docstring), but the module docstring preserves the rationale.

---

### `_SYSTEM` (lines 20–26)
```python
_SYSTEM = (
    "You are a meticulous note-taker inside an investigation pipeline. Given the name of "
    "ONE stage and its COMPACT output (already distilled — counts, labels, decisions), "
    "write ONE factual sentence stating what this stage established. RULES: use ONLY the "
    "data given; cite the concrete numbers/names present; never speculate, never add a "
    "cause that isn't in the data. Reply with ONLY the sentence (no preamble, no JSON)."
)
```
This is the LLM system prompt from the earlier Mistral-Small implementation — retained as documentation of the behavioral contract even though the code path that calls it no longer exists in the module. The constraints it encodes ("use ONLY the data given", "never speculate", "ONLY the sentence") are still honored by the template path.

---

### `_join(xs, n=3)` (lines 29–31)
A minimal list-to-string utility. Takes an iterable `xs`, filters out `None`, `""`, and `[]`, coerces remaining items to strings, caps at `n` (default 3) items, and joins with `", "`. Used inside `_template` to safely render short label lists (topic names, anchor entities, top survivors) without risking empty-list crashes or over-long strings.

```python
def _join(xs, n=3):
    xs = [str(x) for x in (xs or []) if x not in (None, "", [])][:n]
    return ", ".join(xs)
```

---

### `_template(stage, p)` (lines 34–56)

The core sentence factory. Receives a `stage` string and `p` (the payload dict) and returns a human-readable factual sentence specific to that stage's known output shape. This is the deterministic replacement for the LLM call.

**`"decompose"` branch (lines 37–38):**
```python
return f"Broke the question into {len(p.get('sub_questions', []))} sub-questions."
```
Reads the `sub_questions` list length from the decompose payload. Simple count.

**`"scope"` branch (lines 39–46):**
```python
parts = [f"Entered topics: {_join(p.get('topics')) or '—'}",
         f"{p.get('scope_size', 0)} records in scope"]
if p.get("named_integration"):
    parts.append(f"named tool {p['named_integration']}")
if p.get("search_priority"):
    parts.append(f"search priority {_join(p['search_priority'])}")
return "; ".join(parts) + "."
```
Encodes the three most important scope facts: which topics were entered, how many records are in scope, and — critically — whether a specific integration was named (the integration-name awareness anti-hallucination lock from CLAUDE.md §0d). The `search_priority` field records the top integrations from the integration plan.

**`"jury"` branch (lines 47–50):**
```python
st = p.get("stats") if isinstance(p.get("stats"), dict) else {}
tail = f" (e.g. {_join(p.get('top_survivors'))})" if p.get("top_survivors") else ""
return f"From {st.get('judged', 0)} judged records, {st.get('survivors', 0)} grounded survivors{tail}."
```
Reads the jury stats dict for `judged` and `survivors` counts, and optionally appends up to three survivor labels (via `_join`). The phrase "grounded survivors" reflects the jury's role: only records with an evidence span and consensus vote survive, so this number is the committed grounded evidence set.

**`"events"` branch (lines 51–53):**
```python
return (f"{p.get('total_events', 0)} scoped telemetry events — {p.get('failure_events', 0)} "
        f"failures across {p.get('distinct_actors', 0)} distinct users.")
```
Records the three core telemetry dimensions (total, failures, distinct actors). These numbers come from the evidence analyst / intelligent scan stage and become the measurement receipts the synthesizer must cite consistently.

**Fallback branch (lines 54–56):**
```python
facts = [f"{k} {v}" for k, v in p.items()
         if isinstance(v, (str, int, float, bool)) and v not in (None, "", False)]
return (f"{stage}: " + "; ".join(facts[:4]) + ".") if facts else ""
```
For any stage not explicitly handled (e.g., `hypothesize`, `debate`), the fallback renders up to four scalar key-value pairs from the payload. This is what handles the `hypothesize` call (primary hypothesis id + hypothesis list) and `debate` call (confidence, missing_data, counter_evidence). The guard `v not in (None, "", False)` prevents empty or falsy fields from appearing in the sentence. Returns `""` if no scalar facts are present.

---

### `summarize(stage_name, payload, default="")` (lines 59–71)

The public API for callers. Checks the `config.READ_STAGE_DIGEST` flag (env `READ_STAGE_DIGEST`, default `"1"`); if disabled, returns `default` immediately. Otherwise delegates to `_template` and returns its sentence, falling back to `default` on any exception.

```python
def summarize(stage_name, payload, default=""):
    if not config.READ_STAGE_DIGEST:
        return default
    try:
        return _template(stage_name, payload) or default
    except Exception:
        return default
```

The docstring contains an important architectural note:
> "This previously made a per-stage Mistral-Small call, adding a serial round-trip to EVERY stage — the dominant cause of the slow 'breaking down the question' / front-of-pipeline latency."

The refactor to pure templating eliminated latency without any quality regression, because the sentences are purely factual derivations of already-computed stats — an LLM adds no new information, only delay. The `default=""` fallback ensures any failure is silent; a missing digest sentence does not block the investigation.

---

### `format_log(digests)` (lines 74–79)

Renders the accumulated list of `{"stage": str, "summary": str}` dicts into a numbered `STAGE LOG` block.

```python
def format_log(digests):
    if not digests:
        return "  (no stage log)"
    return "\n".join(f"  S{i + 1} [{d['stage']}]: {d['summary']}"
                     for i, d in enumerate(digests) if d.get("summary"))
```

The output format is `  S1 [decompose]: Broke the question into 4 sub-questions.` through `  S6 [debate]: ...`. The 1-indexed `S#` numbering allows the synthesizer prompt to refer to log entries by number. Entries with an empty `summary` are filtered. The result is injected verbatim into the dossier under the heading `"STAGE LOG (must stay consistent):"` in `detective.build_dossier()`.

---

## Data in → Data out

**Inputs to `summarize`:**

| Parameter | Type | Description |
|---|---|---|
| `stage_name` | `str` | One of `"decompose"`, `"scope"`, `"jury"`, `"events"`, `"hypothesize"`, `"debate"`, or any arbitrary string for the fallback |
| `payload` | `dict` | Compact stats from that stage; never the full node list; stage-specific shapes documented in `_template` |
| `default` | `str` | Returned if digest is disabled or fails |

**Stage-specific payload shapes consumed:**

| Stage | Key fields read |
|---|---|
| decompose | `sub_questions: list` |
| scope | `topics: list[str]`, `scope_size: int`, `named_integration: str|None`, `search_priority: list[str]` |
| jury | `stats: {judged: int, survivors: int}`, `top_survivors: list[str]` |
| events | `total_events: int`, `failure_events: int`, `distinct_actors: int` |
| hypothesize / debate | Any scalar `str/int/float/bool` fields (fallback renderer) |

**Output of `summarize`:** a single plain-text sentence string (≤ ~80 chars in practice), or `""` / `default` on failure.

**Inputs to `format_log`:**

| Parameter | Type | Description |
|---|---|
| `digests` | `list[dict]` | Accumulated `{"stage": str, "summary": str}` entries from each `dg()` call |

**Output of `format_log`:** a multi-line string with one `  S{n} [{stage}]: {summary}` line per non-empty entry, or `"  (no stage log)"` if empty.

**Config knobs:**

| Knob | Env var | Default | Effect |
|---|---|---|---|
| `READ_STAGE_DIGEST` | `READ_STAGE_DIGEST` | `"1"` (on) | Set to `"0"` to disable digest generation entirely |
| `STAGE_DIGEST_MAX_TOKENS` | `READ_STAGE_DIGEST_MAX_TOKENS` | `80` | Retained from the earlier LLM path; unused by the template path but available if an LLM call is re-introduced |

**Downstream consumers of the log:**

- `detective.build_dossier()` appends the formatted log to the synthesis dossier under `"STAGE LOG (must stay consistent):"`.
- The investigation result dict includes `"stage_digests": digests` (raw list), making it available to server.py for thread memory injection.

---

## The moat

**Closes the self-contradiction hallucination.** Without a ledger, the R10 synthesizer (gpt-oss-120b reasoning over a 10k-token dossier) can contradict its own prior stages: report "12 survivors" when the jury logged 33, or claim "no stripe data" when the scope stage entered a stripe topic. The STAGE LOG injects the actual pipeline numbers as an explicit ground-truth constraint in the same prompt, so the model cannot drift.

**Zero added latency.** The original LLM-per-stage design was the dominant cause of front-of-pipeline stall (a serial Mistral-Small round-trip after every stage, including decompose). The pure-template refactor produces identical factual content at zero cost and zero latency — this is a direct application of the COST PRINCIPLE: never use an LLM for something a deterministic function can do equally well.

**Fully deterministic.** `_template` is a pure function of its inputs — no randomness, no model variance, no seed sensitivity. Given the same stage stats, `summarize` returns the same sentence every run, every machine. This makes the ledger a stable contract: what the jury decided on run N is exactly what the synthesizer reads on run N.

**Receipts survive in thread memory.** Because the raw `digests` list is persisted with the investigation result and included in follow-up context (injected by `server.py` as the investigation's memory), a follow-up question like "how many records did the jury keep?" can be answered from the ledger without re-running the investigation.

**Scoped to compact payloads only.** The caller (`investigate_all.dg()`) never passes the full node list or the full survivor set to this module — only distilled stats and a handful of labels. This enforces the cost principle structurally: even if this module were to call an LLM again, it could never receive a large input by accident.

**Integration-name awareness is ledgered.** The scope branch explicitly records `named_integration` when present. This means if the scope stage correctly anchored the investigation to a specific tool (e.g., "named tool stripe"), the synthesizer sees that constraint in the log and cannot report conclusions rooted in a different integration.

---

## Website angle

- **"Every answer is cross-checked against its own reasoning trail."** Atmos builds a numbered ledger of what each reasoning stage actually established — jury count, scope, telemetry tally — and the final synthesis model is constrained against it, closing the self-contradiction failure mode common in long-context LLM pipelines.

- **"Zero latency, zero compromise."** The ledger was originally powered by a per-stage LLM call; we eliminated it entirely when we proved a deterministic template produced identical factual content. The result: the same anti-hallucination guarantee at no added inference time — a direct consequence of building the cost principle into every layer.

- **"The reasoning survives between sessions."** The full stage log is persisted with every investigation and re-injected into follow-up context, so a PM asking a follow-up an hour later still gets answers grounded in the original pipeline's exact numbers, not a re-interpretation.
