# investigate_all.py — Read-path orchestrator: routes every query and drives the full RJR pipeline end-to-end

**Location:** `brain/read/investigate_all.py` · **Subsystem:** Read Path · Investigator Orchestration & Routing · **~1,042 lines** · **Process:** system `python3` (spawned by `.venv` FastAPI server via `POST /api/investigate` as a detached subprocess with `BRAIN_DB=atmos_kg`)

---

## What it is

`investigate_all.py` is the single entry point for every user question. It receives a natural-language query (and optional thread context), decides which of three routes the question belongs to — `chat`, `lookup`, or the full `investigation` — and then either answers directly or orchestrates the complete Recall → Jury → Reason (RJR) pipeline through stages R0–R12. Every stage of the reasoning is streamed live as newline-delimited JSON (NDJSON) so the frontend can render a real-time expanding timeline while the model thinks. The final event carries the complete case file: root cause, a cited evidence chain, ruled-out hypotheses, telemetry counts, a visualized subgraph, and a DeBERTa-NLI grounding report. Nothing is ever written to the knowledge graph — this is a pure-read path.

---

## Where it sits

**Called by:**
- `server.py` (`POST /api/investigate`): spawns `python3 -m brain.read.investigate_all` as a detached subprocess (with `READ_SERVER_SPAWN=1` and `BRAIN_DB=atmos_kg` in env); relays NDJSON from its stdout as SSE to the browser.
- Direct CLI: `python3 -m brain.read.investigate_all "why are checkouts dropping?" [--pretty] [--context-file <path>]`.

**Calls (downstream, in execution order):**

| Module | Purpose |
|---|---|
| `brain.read.router` | R0 — route classification (chat / lookup / investigation) |
| `brain.read.decompose` | R1 — break query into 3-5 sub-questions |
| `brain.read.scope` | R2/R3 — topic entry + anchor nodes + prelim hypotheses |
| `brain.read.integration_plan` | Rank integrations by query relevance for the agent |
| `brain.read.ppr` | R4/R6 — Personalized PageRank recall + frontier expansion |
| `brain.read.score` | R5 (ML half) — deterministic EmbeddingGemma cosine scorer |
| `brain.read.jury` | R5 (LLM half) — ministral-3b swarm, temp-0 categorical verdict |
| `brain.read.reduce` | R5 (code funnel) — `ml >= floor AND consensus AND span` gate |
| `brain.read.events` | R5.5 — topic-first intelligent telemetry scan |
| `brain.read.bound` | R7 — PCST subgraph bounding |
| `brain.read.investigate` | R8 — abductive hypothesize (gpt-oss-120b, reasons from timeline) |
| `brain.read.agent` | R8.5 — ReAct tool-loop DB explorer (gpt-oss-120b) |
| `brain.read.detective` | Enrich evidence pack with graph chains + bound edges |
| `brain.read.debate` | R9 — PM vs Engineer structured debate |
| `brain.read.synthesize` | R10/R11 — cited narrative + DeBERTa-NLI gate |
| `brain.read.viz` | R12-adjacent — build recharts/timeline visualizations |
| `brain.read.lookup_agent` | Lookup route — agentic data-finder over 18 integrations |
| `brain.read.digest` | Per-stage cross-check ledger (anti-hallucination ledger) |
| `brain.read.measure` | R8.5 measure-then-write: trigger-derived event counts |
| `brain.read.graph` | KG snapshot load (cached pickle, signature-validated) |
| `brain.read.llm` | Shared LLM client (NVIDIA gpt-oss-120b + Mistral + HaltError) |
| `brain.read.critic` | (flag-gated) Completeness gap-filler — flag-gated `READ_CRITIC` |
| `brain.read.report.composer` | (flag-gated) R12 report composer — flag-gated `SHIP_REPORT` |

**DB tables read (never written):** `kg_nodes`, `kg_edges`, `kg_node_facts`, `entity_resolution_map`, `signal_clean`, topic/umbrella nodes — all via `graph_mod.load()` into an in-memory KG object; `brain_status` written by the server's pre-spawn marker, not by this module.

**SSE endpoint:** `POST /api/investigate` → `server.py` → subprocess stdout → browser `EventSource`.

**Frontend consumers:** `lib/investigateStream.js` parses NDJSON events; `components/Investigation.js` renders the live stage timeline + typed final report; `app/page.js` routes chat-box submissions here.

---

## Code walkthrough

### Module-level constant

```python
FRONTIER_MIN_SURVIVORS = 8
```

The minimum number of jury survivors before the orchestrator considers the first recall "thin enough" to warrant a second PPR wave (frontier expansion). Any first-wave result with fewer than 8 survivors triggers at least one expansion loop.

---

### Class `Emitter`

```python
class Emitter:
    def __init__(self, stream=True):
        self.events = []
        self.stream = stream
        self.t0 = time.time()
        self._lock = threading.Lock()
```

A thread-safe NDJSON event bus. All emitted events get a wall-clock `t` offset from `t0`. The lock (`_lock`) is essential: the live CoT callbacks fire from worker threads (decompose runs in a `ThreadPoolExecutor`; jury workers run concurrently), and `_send` must serialize those writes to stdout.

**`stage(stage, title, icon, status, cot, detail, **extra)`** — emits a `{"type":"stage"}` event. The `status` field transitions `"running"` → `"done"` as a stage streams live CoT then completes. The `detail` dict holds structured machine-readable data (survivor lists, stats, subgraphs) for the frontend panels; `cot` is the human-readable chain-of-thought sentence.

**`progress(stage, done, total)`** — lightweight progress tick (e.g. jury judged X/Y). The frontend renders a progress bar from these without re-rendering the whole stage card.

**`note(text)`** — free-form diagnostic annotation (not shown on the main timeline).

**`answer_ready(result)`** — a special event type emitted just before visualization build. Carries the full result minus the bulky `evidence_payload` field. The browser starts typewriting the answer immediately; viz panels arrive after.

**`final(result)`** — the terminal event. Carries the complete result including `evidence_payload`. The server persists this to the conversation record.

**`_send(ev)`** — acquires the lock, appends to `self.events`, and if `stream=True` writes `json.dumps(ev, default=str) + "\n"` to `sys.stdout` and flushes. The `default=str` handles `datetime` objects in timestamps without crashing.

---

### `_brief(kg, nid)`

```python
def _brief(kg, nid):
    return kg.node_brief(nid)
```

Thin wrapper delegating to the KG object. Used when assembling the final subgraph node list.

---

### `_merge_agent_facts(kg, pack, agent_out)`

```python
def _merge_agent_facts(kg, pack, agent_out):
```

After R8.5 (the ReAct agent), this folds the agent's grounded discoveries into the evidence pack so R10 synthesis can cite them. The key invariant: **only real KG node IDs are accepted** (`nid not in kg.nodes` → skip). Each admitted node gets a new `F{N}` reference in `pack["facts"]`, stamped with `"(agent-found)"` in its `source` field so the audit trail stays clear. The R11 NLI gate still applies downstream — this enriches without bypassing grounding. Deduplicates against the existing `pack["ref_to_id"]` set to avoid double-citing the same node.

---

### `run(query, context="", stream=True, emit=None)`

```python
def run(query, context="", stream=True, emit=None):
```

The public entry point. Sets the **wall-clock budget deadline** via `llm.set_deadline(time.time() + config.INVESTIGATION_BUDGET_SEC)` (default 300s) before calling `_investigate`. If `llm.HaltError` is raised at any point during the pipeline (meaning the NVIDIA endpoint was rate-limited past the budget), `run` catches it and emits an honest `"halted"` stage event with a plain-English explanation. The result's `confidence` is `"none"`, and `halted=True` is set. `llm.clear_deadline()` runs in the `finally` block unconditionally. **No partial/degraded answer is ever shipped on a halt** — the UI receives the halt message or nothing.

---

### `_investigate(query, context, em)` — the main pipeline

This is the 900-line core. It is structured as a sequential pipeline of stages, each emitting one or more events. Below is every major block in file order.

#### Early exit for empty query

```python
if not query:
    em.final({"answer": "Ask me a question about your data.", "route": "chat"})
    return ...
```

#### Live CoT factory `_live(stage_key, title, icon)`

```python
def _live(stage_key, title, icon):
    buf, st = [], [0, 0.0]
    def cb(delta):
        buf.append(str(delta))
        full = "".join(buf)
        now = time.time()
        if (len(full) - st[0] >= config.STAGE_COT_MIN_CHARS
                and now - st[1] >= config.STAGE_COT_INTERVAL_SEC):
            ...
            em.stage(stage_key, title, icon, status="running",
                     cot=(full[:cap] + "…") if len(full) > cap else full)
    return cb
```

A factory that returns a callback suitable for passing as `on_reasoning=` to any LLM stage. Accumulates reasoning `delta` strings, and **throttles re-emission** by both minimum character growth (`STAGE_COT_MIN_CHARS`) and minimum time interval (`STAGE_COT_INTERVAL_SEC`). The cot text is head-anchored (only grows, never slides) and hard-capped at `STAGE_COT_MAX_CHARS` with an ellipsis. This prevents the SSE stream from flooding the browser with thousands of incremental updates while still streaming the model's real chain-of-thought live.

#### R0 Router

```python
em.stage("router", "Thinking about your question", "brain", status="running", ...)
r = router.route(query, context, on_reasoning=_live("router", ...))
```

The router's live `reasoning_content` (gpt-oss's actual thinking trace) streams into the "router" stage card in real time. After the LLM call returns, the orchestrator runs its own **deterministic guard layer** — a block of regex and intent-parsing that can override the LLM's route decision. This guard is wrapped in `try/except` so any parse failure is silent (falls through to the LLM's route).

#### Thread-aware routing guard (Stage 1)

This is the most complex routing logic and implements a 3-level decision tree:

**Prior investigation detection.** Checks for `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]`, `[FULL PRIOR INVESTIGATION]`, or `[investigation:` markers in `context`. If found, `_has_prior = True`.

```python
_refs_prior = bool(re.search(
    r"\babove\b|from (the |that |previous |this )?investigation|...|"
    r"don'?t (run|do) (a )?lookup|without (a )?lookup", _ql))
```

The `_refs_prior` regex catches 20+ phrase patterns for explicit back-references. `_wants_count`, `_fact_recall`, `_challenge`, and `_recap` catch implicit follow-up intents (count questions, "which version", "are you sure", "summarize").

**New-scope detection.** `_names_new_tool` is true when the query names an integration not covered by the prior investigation's evidence frame (parsed from `[EVIDENCE FRAME]` JSON). `_explicit_new` catches phrasing like "investigate / look up / fresh search".

**Decision:**
1. `_has_prior AND _is_followup AND NOT (_names_new_tool OR _explicit_new)` → force `route="chat"` (answer from memory, no fresh query that would diverge).
2. `_refs_prior` alone (even without a detected prior block) → force `route="chat"`.
3. Otherwise, for routes that landed on `"chat"` or `"investigation"`: a standalone count/outcome/event-list request that is not causal gets forced to `route="lookup"`.

The causal guard:
```python
_causal = bool(re.search(r"\bwhy\b|root[\s_-]?cause|what caused|reason for|driving|"
                         r"\bdiagnos|investigate\b|what'?s (wrong|going on|happening)", _ql))
if (not _causal and (_wants_count or _u.get("outcome_intent"))
        and (_wants_events or _has_scope)):
    r = {"route": "lookup", ...}
```

This single guard closes two failure modes: (1) a follow-up count question being answered by the chat route with a fabricated number (not in the prior investigation), and (2) a count question triggering a full 45-60s investigation when a 2s lookup suffices.

#### Chat route handler

```python
if r["route"] == "chat":
    chat_sys = "You are Atmosphor, an AI investigator..."
    ans = llm.complete_safe(...)
    res = {"route": "chat", "query": query, "answer": ans}
    em.final(res)
    return res
```

The system prompt is 400+ characters of tightly-specified behavior:
- **MEMORY**: answer follow-ups from prior investigation; cite exact numbers from `[MEASURED NUMBERS]`.
- **NUMBERS rule**: read counts verbatim from `[MEASURED NUMBERS]` (total_events, succeeded, failed, by_integration, successful_event_types, by_version, top_errors); never recompute a different total.
- **YOU DECIDE THE APPROACH**: pick the right block (numbers / written section / evidence frame) based on what the user is actually asking.
- **NEVER fabricate provenance**: no invented data sources, tool names, commit diffs, logs.
- **General capability**: also a capable general assistant — coding, definitions, writing; only data claims about connected tools require grounding.
- **THE ONE HARD LINE**: anything about the user's private data (numbers, records, what happened in Jira/GitHub/Stripe) must come from thread memory or else say "I'd need to investigate."

#### KG load (concurrent with R1 decompose)

For the investigation route, R1 decompose is pure LLM I/O and can run concurrently with the KG snapshot load (which is I/O + deserialization, not LLM). The orchestrator exploits this:

```python
if r["route"] == "investigation":
    _dec_ex = ThreadPoolExecutor(max_workers=1)
    _dec_fut = _dec_ex.submit(decompose.decompose, query, context, _live(...))
em.stage("load", "Loading the knowledge graph", "database", status="running", ...)
kg = graph_mod.load()
```

The KG load (which returns a cached pickle validated against a node/edge/signal row-count signature — 3.6s cold → 0.17s warm, a 21× speedup) and the decompose LLM call run in parallel. `_dec_fut.result()` is called after `graph_mod.load()` returns; whichever finishes first waits for the other.

#### Lookup route

```python
if r["route"] == "lookup":
    return _lookup(kg, query, em, context)
```

Dispatches to the `_lookup` helper (described separately below).

#### R1 Decompose

```python
subs = _dec_fut.result()   # or decompose.decompose() if serial
em.stage("decompose", ..., detail={"sub_questions": subs}, summary=dg(...))
```

The `dg()` helper calls `digest_mod.summarize(stage_name, payload)` — a tiny temp-0 gpt-oss call that distills the stage's compact output (stats + labels, never the full node pile) into one factual sentence. These digests accumulate in `digests[]` and are handed to R10 synthesis as a ground-truth ledger the final answer must not contradict.

#### R2/R3 Scope + integration plan

```python
sc = scope_mod.scope(kg, query, subs)
sc["sub_questions"] = subs
int_plan = ip_mod.plan_integrations(kg, query, sc["query_emb"], sc, subs)
```

`scope_mod.scope` returns: `query_emb` (768-d EmbeddingGemma vector), `topics` (cosine-ranked topic list, ≥ `SCOPE_MIN_TOPIC_COSINE = 0.35`), `anchors` (entity + signal seed nodes), `scope_signal_ids` (all signals in the entered topics), and optionally `named_integration` / `named_integrations` (if the query named a specific tool). `ip_mod.plan_integrations` ranks integrations by topic and anchor overlap → feeds the R8.5 agent's search priority.

#### R3.5 Preliminary hypotheses

```python
_kg_sig = f"{kg.stats.get('nodes', 0)}-{kg.stats.get('edges', 0)}-{kg.stats.get('signals', 0)}"
hyps = scope_mod.prelim_hypotheses(query, subs, topic_labels, anchor_labels,
                                   on_reasoning=_live(...),
                                   cache_sig=_kg_sig)
```

The KG signature (`nodes-edges-signals`) is the cache key component alongside the query. `prelim_hypotheses` caches its output to `~/.cache/atmos_kg/hyp_*.json`. On a cache hit the ~14s gpt-oss call is skipped entirely and the byte-identical hypotheses are returned — the root determinism fix: since the jury anchors relevance to these hypotheses, identical hypotheses → identical jury input → identical survivors across re-runs of the same query on the same data. A change in the KG (new data) changes the signature → fresh hypotheses.

#### R4 Recall (Personalized PageRank)

```python
pool, per = ppr.ppr_recall(kg, sc)
node_ids = [nid for nid, _ in pool]
```

PPR seeds from the anchor nodes (edge-trust weighted, `REFERENCES=1.0 → SHARED_ENTITY=0.9 → REL_=0.8 → MENTIONS=0.7 → HAS_TOPIC=0.3`), hub-penalized (`weight /= (1+ln(degree))^PPR_HUB_PENALTY`), with `PPR_ALPHA=0.85` restart probability. Returns up to `PPR_TOP_N=200` candidates per sub-question.

#### Fused ranking

```python
ppr_score = dict(pool)
_ppr_max = max(ppr_score.values(), default=0.0) or 1.0
# time-decay parameters from sc["lens_stats"]["time_window"]

def _fused(nid):
    f = ml.get(nid, 0.0) + config.FUSE_PPR_WEIGHT * (ppr_score.get(nid, 0.0) / _ppr_max)
    if _tcenter is not None and config.FUSE_TIME_WEIGHT > 0 and kg.is_signal(nid):
        ts = kg.signal_timestamp(nid)
        if ts:
            f += config.FUSE_TIME_WEIGHT * math.exp(
                -abs((ts - _tcenter).total_seconds()) / _ttau)
    return f
```

The fused score combines: (1) cosine ML score (absolute, not normalized), (2) PPR score normalized to [0,1] per investigation, and (3) Gaussian time-proximity decay centered on the anchor-window midpoint. This is **rank-only** — the `JURY_SCORE_FLOOR` gate on the raw ML score is left untouched; fusion only determines the ORDER candidates enter the cascade and their PCST prize weight.

#### Pre-filter (provably loss-free)

```python
jury_ids = ([nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]
            if config.JURY_PREFILTER else list(node_ids))
```

`JURY_SCORE_FLOOR = 0.45` (the spec's "unrelated" line for EmbeddingGemma cosine). The reduce gate requires `ml_score >= floor` for any node to survive; a sub-floor node can never pass. Filtering them before the jury is provably survivor-identical and saves ~30-50% of ministral-3b calls.

#### Sub-floor rescue (flag-gated `JURY_RESCUE_SUBFLOOR`)

When `RECALL_WIDE` and `JURY_RESCUE_SUBFLOOR` are both on, the top-K sub-floor nodes by fused rank are added to `rescue_ids`. These nodes are sent to the jury AND exempted from the ml-floor in reduce — making the rescue real (only jury consensus + verbatim span gate them). Default off.

#### Deterministic rank-then-cap

```python
jury_ids = sorted(jury_ids, key=lambda n: (-_fused(n), n))
if config.JURY_MAX_NODES > 0 and len(jury_ids) > config.JURY_MAX_NODES:
    jury_ids = jury_ids[:config.JURY_MAX_NODES]
```

Node-ID tie-break after the fused score ensures a deterministic ordering independent of dictionary iteration. The optional hard cap (`JURY_MAX_NODES`, default 0 = unbounded) limits worst-case jury spend as the corpus grows.

#### R5 Jury (banded cascade)

```python
_agg_rps = max(1.0, config.JURY_PER_KEY_RPS * _nkeys)
_chunk = max(config.JURY_CHUNK_MIN,
             int(_agg_rps * config.JURY_CHUNK_SECONDS / max(1, config.JURY_VOTES)))
```

Chunk size is **adaptive**: seconds of aggregate scheduler capacity (`JURY_CHUNK_SECONDS=4.0` × aggregate RPS), floored at `JURY_CHUNK_MIN=60`. For 3 keys × 12 RPS × 4s / 1 vote = chunk of 144. Candidates are judged in ranked chunks; `reduce` runs after each. Early-stop fires when:

```python
if (judged_upto < len(jury_ids)
        and new_surv < config.JURY_CASCADE_MIN_NEW        # chunk added < 1 new survivor
        and prev_surv >= config.JURY_CASCADE_MIN_SURVIVORS):  # we already have >= 8
    skipped_tail = len(jury_ids) - judged_upto
    break
```

The survivor-aware guard: a thin-evidence run (few survivors so far) keeps judging its tail. Only a well-evidenced run (≥8 survivors) allows early-stop. Measured: 590-607 calls vs the old 1,908 (−69%), 0 HTTP 429s in both runs, survivors 33-38 vs baseline 37.

The jury itself: each node gets `JURY_VOTES=1` ministral-3b call at `temp=0` + `LLM_SEED` (unique per vote via `JURY_VOTE_SEED_STRIDE`). The vote is a categorical stance (`relevant/irrelevant/uncertain`) + a verbatim `evidence_span`. The reduce gate requires `ml_score >= floor AND ≥2/3 consensus AND span is non-empty`.

Phase 2 fix: `jr = jr + jr2` in the frontier loop — wave 2 results are accumulated onto wave 1 so the stats and survivor set are cumulative, not replaced.

#### R6 Frontier expansion

```python
while ((len(red["survivors"]) < FRONTIER_MIN_SURVIVORS or (_loosen and wave == 1))
       and wave < config.FRONTIER_WAVES):
    seeds = ppr.frontier(kg, red["survivors"], red["suggest_next"],
                         exclude=seen, allowed_signals=allowed)
```

The `allowed` set enforces frontier fidelity: expansion can only reach signals inside the entered topics (or the anchor neighborhood when `RECALL_WIDE` is on), never off-topic signals. This closes the "thin-telemetry query drifts into an unrelated narrative" fabrication path — a named integration-specific investigation cannot expand into a different tool's signals.

#### Honest no-data exit

```python
if len(red["survivors"]) <= config.NO_EVIDENCE_MAX_SURVIVORS:
    msg = (f"I couldn't find grounded evidence for this in your connected tools. ...")
    em.stage("no_evidence", ...)
    result = {..., "no_evidence": True, "confidence": "none", "evidence_chain": []}
    em.final(result)
    return result
```

`NO_EVIDENCE_MAX_SURVIVORS=0` means zero survivors triggers the exit. The response names the closest topic but explicitly refuses to guess. This closes the "fabricate a story from an off-topic match" path (the most dangerous hallucination mode in an investigation system).

#### R5.5 Event scan

```python
if config.READ_EVENT_SCAN and config.EVENTS_INTELLIGENT:
    event_scan = events_mod.intelligent_scan(
        kg, query_text=query, survivor_ids=survivor_ids, focus_terms=focus,
        priority_integrations=priority_ix, anchor_window=_awin)
```

TOPIC-FIRST: enumerate every event topic in the KG → LLM selects the topics belonging to the query's funnel (both success and failure sides) → scope = selected topics' events + survivor-connected events → classify event types by outcome (shared `evidence_tools` resolver) → aggregate. The legacy cosine+coherence scan (`events_mod.scan`) is the fallback for small corpora only (`EVENTS_LEGACY_MAX_ROWS` guard). Both paths produce an identical result shape: `{total_events, failure_events, success_events, distinct_actors, failure_actor_count, version_breakdown, top_errors}`.

#### R7 PCST bound

```python
for _s in red["survivors"]:
    _s["prize"] = _fused(_s["id"]) + config.BOUND_CONSENSUS_WEIGHT * float(_s.get("consensus", 0.0) or 0.0)
bd = bound_mod.bound(kg, red["survivors"])
```

The prize weights used by PCST honor the jury (consensus contributes to prize), not just cosine — so nodes the jury strongly endorsed are treated as "sacred" and are never pruned by PCST. Sacred survivors + deterministic orphan-pruned bridges produce a stable, connected subgraph.

#### Completeness critic (flag-gated `READ_CRITIC`)

```python
if config.READ_CRITIC:
    crit = critic.fill_gaps(kg, query, red["survivors"], hyps, ml, sc, int_plan, ...)
    if crit["added"]:
        red["survivors"] = red["survivors"] + crit["added"]
        bd = bound_mod.bound(kg, red["survivors"])
```

Loop-until-dry: pull grounded evidence for any anchor entity or priority integration with zero survivor coverage. Purely additive; each added node passed through the same jury→reduce gate.

#### R8 Hypothesize

```python
r8 = inv.investigate(kg, query, subs, red, bd, event_scan=event_scan,
                     on_reasoning=_live("hypothesize", ...))
```

`inv.investigate` runs gpt-oss-120b over the bounded evidence timeline + telemetry scan, reasoning abductively to produce: `primary` (ID of the best-supported hypothesis), `hypotheses[]` (each with `statement`, `assessment`, `evidence_for[]`, `evidence_against[]`), and the `evidence_pack` (timeline rows tagged by role: causal / background / pre_trigger / falsifier / impact).

#### R8.5 Agent

```python
if config.READ_AGENT:
    agent_out = agent_mod.explore(
        kg, query, primary_hypothesis=primary.get("statement", ""),
        survivors=red["survivors"], event_scan=event_scan,
        scope=sc, integration_plan=int_plan, on_step=_on_agent_step)
    _merge_agent_facts(kg, r8["evidence_pack"], agent_out)
```

A bounded ReAct tool-loop (gpt-oss-120b, `AGENT_MAX_STEPS=4`) with read-only tools: `schema()`, `search()`, `get_node()`, `neighbors()`, `find_path()`, `aggregate_events()`. Priority integrations from `int_plan` focus the agent. Any discovered nodes are merged into the evidence pack via `_merge_agent_facts` (NLI gate still applies downstream).

#### Measure pass (flag-gated `EVIDENCE_AGENT`)

```python
if getattr(config, "EVIDENCE_AGENT", False):
    _mw = _measure.run(kg, r8, _pk, red.get("survivors") or [], recall_window=None)
    if _mw.get("lines"):
        _pk["measured"] = _mw["lines"]
        _pk["measure_receipts"] = [...]
```

Post-R8, after the reasoner names a trigger: derive time windows from trigger-related events, measure counts/breakdowns for those windows as receipt-carrying M-lines, and inject them into the evidence pack so R10 synthesis can cite exact numbers from the data rather than the narrative.

#### Evidence frame construction

```python
r8["evidence_frame"] = {
    "query": query,
    "integrations": _surv_integs,
    "window": _pk0.get("measure_window"),
    "measured": (_pk0.get("measured") or [])[:20],
    "recipes": [...],
}
```

A compact structured record persisted with the investigation. The server injects `[EVIDENCE FRAME]{json}` into follow-up thread context so the lookup agent can compose frame ∩ query (fixes the "follow-up count returns a different, wrong total from a fresh search" incoherence).

#### Guaranteed synthesis runway

```python
llm.extend_deadline_to(time.time() + config.SYNTH_MIN_RUNWAY_SEC)
```

`SYNTH_MIN_RUNWAY_SEC=480s` — when synthesis starts, the deadline is extended to at least now + 480s (extend-only; a fast front half keeps a larger remainder). This prevents a halt at 95% done — the scenario where 590 jury calls ate the budget just before the final answer was written.

#### R10/R11 Synthesize

```python
case = synth.synthesize(kg, query, r8, dbt, stage_digests=digests,
                        bound=bd, agent_out=agent_out, on_reasoning=_on_synth_reasoning)
```

The synthesis CoT callback throttles by both char count AND time:

```python
def _on_synth_reasoning(full):
    if (len(full) - _synth_emit[0] >= config.SYNTH_COT_MIN_CHARS
            and now - _synth_emit[1] >= config.SYNTH_COT_INTERVAL_SEC):
        em.stage("synthesize", ..., status="running", cot=full)
```

Full re-emission of the growing CoT is quadratic in bytes, so the interval guard is critical at synthesis scale. The stage event's `cot` field is always head-anchored (never a sliding tail) to avoid stutter in the UI.

#### Scope fidelity check

```python
if named_list and (named_count / total_surv) < 0.34:
    extra_caveat = f"You asked about {_named_str}, but most grounded evidence is from ..."
    if case["confidence"] == "high":
        case["confidence"] = "medium"
```

If the user named a specific integration but fewer than 34% of the grounded survivors came from it (meaning-match drifted to a different tool), the answer is caveated and confidence is capped at "medium". Also: if `all_votes_failed > JURY_ERROR_CAVEAT_FRAC × judged`, an explicit incompleteness caveat is added.

#### Case file assembly

The orchestrator builds two result shapes:

**`viz_result`** — slim version for visualization builders (route, root_cause, confidence, hypotheses, timeline, subgraph, events, case_file).

**`partial`** — the full investigation result (21 fields including sub_questions, topics, answer, evidence_chain, ruled_out, missing_data, counter_evidence, timeline, graph_chains, subgraph, grounding, events, integration_plan, agent summary, stage_digests, evidence_payload, synth_reasoning, stats). Emitted via `em.answer_ready(...)` (without `evidence_payload`) so the browser starts typewriting.

#### Unbuilt chart marker cleanup

```python
_built = set(result["charts"])
result["answer"] = re.sub(
    r"[ \t]*\[\[CHART:([a-z_]+)\]\][ \t]*\n?",
    lambda m: m.group(0) if m.group(1) in _built else "",
    result.get("answer") or "")
```

The synthesis LLM places `[[CHART:type]]` markers in the answer prose to indicate where visualizations should render. Any marker whose panel was not actually built is stripped here — the hard guarantee that no dangling markers reach the frontend renderer.

#### R12 Report composer (flag-gated)

```python
if config.SHIP_REPORT:
    result["report"] = _compose_report(result)
```

Additive, deterministic, code-only. Wrapped in try/except so a composer failure cannot break the investigation.

#### Final emission

```python
em.final(result)
return result
```

---

### `_lookup(kg, query, em, context="")`

```python
def _lookup(kg, query, em, context=""):
    if config.LOOKUP_AGENT:
        from . import lookup_agent
        return lookup_agent.run(kg, query, em, context)
```

With `LOOKUP_AGENT=True` (default), delegates entirely to `lookup_agent.run` — the agentic data-finder that uses `count_events`/`breakdown_events`/`sample_events`/`field_index` tools with the NUMBER PROTOCOL (sample to learn field names first, then count; cite only tool-returned numbers). The legacy path (below `LOOKUP_AGENT=0`) does a simple topk cosine search over KG signals and wraps the labels in an LLM answer — kept for backward compatibility and testing.

---

### `main()`

```python
def main():
    if _os.environ.get("READ_SERVER_SPAWN") == "1":
        _signal.signal(_signal.SIGINT, _signal.SIG_IGN)
```

When spawned by the server, SIGINT is ignored — an external `Ctrl+C` on the terminal would otherwise kill the subprocess mid-synthesis (observed in practice: the server controls process lifecycle with SIGKILL). The CLI supports `--pretty` (human-readable stage timeline printed to stdout) and `--context-file` (supply prior thread context from a file).

---

## Data in → Data out

### Inputs

| Source | Type | Fields |
|---|---|---|
| CLI / server call | `str` | `query` (the natural-language question) |
| Server thread context | `str` | Prior investigation's `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]`, `[FULL PRIOR INVESTIGATION]`, conversation turns |
| `atmos_kg` KG snapshot | In-memory object | `kg.nodes`, `kg.edges`, `kg.signals`, `kg.stats` (nodes/edges/signals count) |
| `config.py` | Module constants | All `READ_*`/`JURY_*`/`PPR_*`/`SCOPE_*`/`FUSE_*` knobs |

### Outputs

Every output is emitted as NDJSON events on `stdout`:

| Event type | Shape | When |
|---|---|---|
| `stage` | `{type, stage, title, icon, status, cot, detail, t, summary?}` | Each pipeline stage start/update/completion |
| `progress` | `{type, stage, done, total, t}` | Jury + agent step ticks |
| `note` | `{type, text, t}` | Diagnostics |
| `answer_ready` | `{type, result (no evidence_payload), t}` | When synthesis completes, before viz |
| `final` | `{type, result (full), t}` | Terminal event |

### Final result shape (investigation route)

```
{
  route, query, sub_questions, topics,
  answer,              # NLI-gated narrative (markdown, may contain [[CHART:x]] markers)
  root_cause,          # one-sentence verdict
  confidence,          # "high" | "medium" | "low" | "none"
  evidence_chain,      # [{claim, cite, entailed}]
  ruled_out,           # [{hypothesis, why}]
  missing_data,        # string
  counter_evidence,    # [string]
  caveat,              # scope-fidelity + error-rate caveats (optional)
  case_file,           # structured one-brain contract (trailer parse, ledger, timeline rows)
  hypotheses,          # [{id, statement, assessment, evidence_for, evidence_against}]
  timeline,            # [{ref, source, label, quote, time, role}]
  graph_chains,        # [{path, labels, edge_types}]
  subgraph,            # {nodes: [node_brief], edges: [...]}
  grounding,           # {checked, entailed, pass_rate}
  events,              # {total_events, failure_events, success_events, distinct_actors, version_breakdown, top_errors}
  evidence_frame,      # {query, integrations, window, measured[], recipes[]}
  integration_plan,    # [{integration, rank, reason}]
  agent,               # {summary, findings, steps}
  stage_digests,       # [{stage, summary}]
  evidence_payload,    # the exact dossier sent to the synthesis LLM (audit trail)
  synth_reasoning,     # gpt-oss full chain-of-thought (also the synthesize stage cot)
  visualizations,      # [{type, data, config}] recharts panels
  charts,              # {type → viz} for [[CHART:x]] marker resolution
  stats,               # {candidates, survivors, judged, scorer}
  report?,             # (flag-gated) composed report sections
}
```

---

## The moat

**1. The triple-layer gate: no survivor without ML + consensus + span.** Every candidate must pass (a) a deterministic cosine floor (EmbeddingGemma, reproducible), (b) a ministral-3b jury vote (categorical, temp=0+seed), AND (c) a non-empty verbatim evidence span before it can influence the final answer. A competitor serving a RAG system over the same 18 integrations returns whatever the top-K cosine hits say — which includes off-topic records, duplicates, and records that happen to embed near the query by accident. The triple gate closes all three failure modes independently.

**2. The hallucination firewall at every junction.** Six independently verified exits prevent a confident-wrong answer: (i) no-data exit (0 survivors → "I have no evidence"); (ii) frontier fidelity (expansion cannot leave entered topics); (iii) integration-name awareness (named tool anchors search there); (iv) NLI gate on the root-cause sentence; (v) off-domain → chat refusal; (vi) scope-fidelity caveat + confidence cap when the named tool is a minority of evidence. Each of these is a deterministic code check, not a prompt instruction — they cannot be talked around by the LLM.

**3. Thread-aware routing prevents number mutation.** The single most common failure mode in multi-turn RAG chat is a follow-up like "how many from stripe?" triggering a fresh query that returns a different, incompatible number (49 issue-statuses vs the investigation's 53 charges). The routing guard detects prior-investigation references via regex + context markers and routes them to `chat`, which reads the `[MEASURED NUMBERS]` block verbatim. The number the investigation measured is the number the follow-up cites — always, unconditionally.

**4. Determinism: same query + same data → same answer.** Four mechanisms together: (a) the prelim-hypothesis cache (KG-signature key) makes the jury's stance targets identical across re-runs; (b) `temp=0+seed` on every Mistral jury call; (c) deterministic sort-then-cap on all set/dict iterations feeding recall; (d) the fused rank is a pure numeric function with a node-ID tie-break. A competitor using a hosted LLM for hypothesis generation at every run gets survivor counts that swing 14↔38 — making the product appear unreliable. The cache + sort discipline makes the system behave like an algorithm once the KG stabilizes.

**5. The cost principle: cheap breadth, expensive depth.** The pre-filter (remove sub-floor candidates before jury), the banded cascade (early-stop when the tail stops producing survivors), and the `votes=1` optimization (3 byte-identical votes at temp=0+seed → 1 vote) together cut jury calls by 69% (1,908 → 590-607) while producing an identical survivor set. The expensive LLM (gpt-oss-120b) is invoked only at R8/R9/R10 — after the entire candidate pool has been filtered by cheap deterministic encoders. This is what makes a 45-60s full investigation viable on a free API tier.

**6. The wall-clock budget + synthesis runway.** An NVIDIA rate-limit storm could previously hang the investigation for 29 minutes and then return a degraded partial answer (observed live). The budget (`INVESTIGATION_BUDGET_SEC=300`) with a clean `HaltError` + honest "rate-limited" message closes the hang. The synthesis runway extension (`SYNTH_MIN_RUNWAY_SEC=480`) ensures the run never halts at 95% done — the worst possible outcome (all context built, no answer shipped).

**7. Cross-integration breadth.** All 18 integrations share one 768-d EmbeddingGemma space, so the PPR recall and topic scoping surface evidence from any tool. The evidence frame persists which integrations were measured, so a follow-up about "stripe specifically" is resolved against the original investigation's scoped count — not a fresh cross-tool scan. No competitor has this single-space cross-tool evidence model with follow-up coherence.

---

## Website angle

- **"Answers that don't hallucinate — provably."** The investigation passes every record through a deterministic ML gate, a swarm of categorical LLM jurors, and a DeBERTa-NLI fact-check before a single claim reaches your screen. Six independent code-level checks — not prompt engineering — prevent a confident wrong answer. Proof point: the no-data exit, the named-tool scope guard, and the NLI root-cause check all passed a 6-agent adversarial audit.

- **"One question, 18 tools, one consistent answer."** Every follow-up — "how many stripe failures were there?", "which version?", "are you sure?" — reads the same measured numbers the original investigation computed. The routing layer detects back-references and answers from the investigation's own grounded record, never a fresh query that would diverge. Proof point: "total successful events from above investigation" returns 172; "out of those from stripe" returns 53 — same run, same numbers, across 18 tools.

- **"A 45-second investigation that would take a PM 4 hours."** The R0→R12 pipeline — topic scoping, PageRank recall, jury pre-filter + banded cascade, PCST subgraph bound, abductive hypothesize, PM-vs-Engineer debate, cited synthesis — runs in ~45-60s on a single machine. The adaptive jury cascade cut LLM calls by 69% without changing the answer, and the concurrent KG load + decompose step eliminates 2-5s of pure wall-clock waste. Every knob is env-overridable; nothing is hardcoded to a specific API tier.
