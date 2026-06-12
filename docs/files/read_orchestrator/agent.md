# agent.py — Bounded read-only ReAct agent that deep-dives the KG for missed evidence

**`brain/read/agent.py`** · subsystem: Read Path · Investigator Orchestration (R8.5) · ~506 lines · runs in **system python3** (spawned by `/api/investigate` SSE endpoint, never in `.venv`)

---

## What it is

`agent.py` implements the R8.5 stage of the RJR (Recall → Jury → Reason) investigator: a bounded ReAct exploration loop that hands a strong model (gpt-oss-120b) a curated belt of **read-only graph tools** and lets it autonomously chase down evidence the deterministic R0→R8 pipeline may have missed. It runs after the Node Jury has identified survivor nodes and a working hypothesis has been formed, but before the final synthesis — its job is to enrich and corroborate, never to fabricate. The loop is capped at `AGENT_MAX_STEPS` (default 4) tool calls, guaranteeing bounded cost and latency regardless of LLM behavior.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` at stage R8.5, after `events.intelligent_scan` (R8) produces a working telemetry picture and a primary hypothesis. The caller passes the loaded KG object (`kg`), the user query, the primary hypothesis string, the jury survivor list, the event scan result, the `scope` dict from R2/R3, and the `integration_plan` from `ip_mod.plan_integrations`.

**Calls:**
- `brain/read/llm.py` — `complete_safe` (JSON-mode LLM call, model `AGENT_MODEL`) and `have_keys` (guards the LLM phase)
- `brain/read/tools.py` — `explore_topic`, `search_integration`, `integration_overview`, `search_facts`, `expand_node`, `neighbors`, `compare`, `find_path`, `timeline`
- `brain/read/events_mod` (aliased `events`) — `events_mod.scan` for the `aggregate_events` tool
- `brain/read/evidence_tools` (lazy import) — `count`, `breakdown`, `sample`, `classify_events`, `timeline_density`, `field_index` for the Evidence Analyst belt tools
- `brain/embedder` (lazy import) — `embed` for query vector used in `aggregate_events`

**Returns to `investigate_all`:** a dict `{steps, findings, extra_node_ids, summary}`. `investigate_all._merge_agent_facts` then folds `extra_node_ids` and `findings` into the evidence pack as ordinary F-facts, so they flow into R10 synthesis and R11 NLI gate with identical treatment to any other grounded fact. The agent's `summary` and per-step `tool`/`thought` pairs are streamed to the frontend as the `agent` stage card in the live RJR timeline.

**KG tables read (never written):** `kg_nodes`, `kg_edges`, `kg_node_facts`, `signal_clean` (via the `evidence_tools` DB layer and the KG object). No write to any table.

---

## Code walkthrough

### Module docstring (lines 1–18)

Establishes the contract up front: R8.5 is a *bounded* ReAct loop; every tool is read-only; the model may only reference node ids that tools actually returned ("we drop any it invents"); findings land in the evidence pack and still pass through the R11 NLI gate. The phrase "ENRICH and CORROBORATE, never fabricate" is the design axiom.

---

### `_system_prompt(integration_plan=None)` — lines 25–75

Builds the LLM system prompt dynamically. If an `integration_plan` was computed upstream (by `ip_mod.plan_integrations`), the top-6 integrations and their reasons are injected as a bolded `INTEGRATION SEARCH PLAN` block:

```python
rows = [f"  • {p['integration']} — {', '.join(p.get('reasons') or ['in scope'])[:2]}"
        for p in pri[:6]]
plan_lines = (
    "\nINTEGRATION SEARCH PLAN (use this — don't search globally first):\n"
    + "\n".join(rows)
    + f"\n  Telemetry to quantify: {', '.join(plan.get('telemetry_tools') or []) or 'amplitude/stripe'}"
    ...
)
```

This steers the model to targeted `search_integration` calls over its top tools rather than issuing expensive global `search` calls — a direct cost-reduction lever.

The body of the prompt enumerates every available tool with its exact JSON signature, then closes with the **NUMBER PROTOCOL** (always `field_index`/`sample_events` first to learn real keys, then `count`/`breakdown` with verified pairs) and the hard constraint that the model must `finish` within `config.AGENT_MAX_STEPS` total tool calls citing only real node ids or aggregate counts.

---

### `_normalize_action(out)` — lines 78–89

Tolerates LLM JSON output format variance. The model may emit `"tool"`, `"action"`, or `"name"` for the tool key; `"input"`, `"parameters"`, `"args"`, or `"arguments"` for the arguments. Also normalises `"done"`, `"complete"`, `"final"`, `"stop"` as aliases for `"finish"`. Returns `(tool, inp, thought)` — all three always strings/dicts, never None.

---

### `_collect_finish(out, valid_ids)` — lines 92–110

Processes the model's `finish` action, enforcing the grounding lock:

```python
ids = [i for i in (f.get("node_ids") or []) if i in valid_ids]
```

Any node id the model cited in a finding that was NOT returned by a prior tool call is silently dropped. This is the mechanical anti-hallucination enforcement: the model physically cannot cite a node it has not been shown. Observations are capped at 300 chars, `extra_node_ids` at `AGENT_MAX_FINDINGS` (default 10), `summary` at 500 chars. If no summary but a `thought`/`reasoning` field exists, the thought becomes the summary.

---

### `_deterministic_preflight(kg, query, scan_ctx, integration_plan, survivors, on_step=None)` — lines 113–151

Runs a **guaranteed, LLM-independent** sequence of tool calls every time. This is the safety net: if the LLM ReAct loop emits nothing useful (or no API keys exist), the investigation still has real grounded observations. The preflight plan is:

1. `schema` — snapshot of node-type counts, edge-type counts, top 20 (integration/stream) pairs
2. `evidence_timeline` — chronological order of the top-20 survivor record ids from `scan_ctx["survivor_ids"]`
3. For each of the top-2 priority integrations: `integration_overview` (signal counts + streams) + `search_integration` (semantic search within that tool for the query)
4. `aggregate_events` — re-compute the telemetry scan in scope

Finally, if there are survivors and the top survivor id is in `kg.nodes`, appends a `get_node` call to open the strongest survivor record.

The plan is capped at `config.AGENT_MIN_STEPS + 2` calls (default 5). Each step fires `on_step` for the frontend progress bar.

---

### `_append_step(steps, valid_ids, tool, inp, thought, obs, seen, transcript, on_step=None)` — lines 154–167

Shared bookkeeping after any tool execution: adds seen ids to `valid_ids`, appends the step dict, fires `on_step`, and appends to the running transcript for the LLM (tool call JSON + `"OBSERVATION: ..."` string, observation truncated to 1400 chars to fit token windows).

---

### `_brief_nodes(kg, items)` — lines 170–178

Converts raw `tools.explore_topic`/`tools.search_integration` results (each a dict with an `"id"` key or a plain id string) into compact `{id, label, type, integration, stream, score}` dicts for compact observation payloads.

---

### `_run_tool(kg, tool, inp, query_emb_cache, scan_ctx=None)` — lines 181–327

The dispatch layer. Every branch returns `(observation_dict, seen_ids_set)` and is wrapped in a top-level `try/except` so a tool error becomes an observation `{"error": "..."}` rather than crashing the loop. Key branches:

**Evidence Analyst belt** (lines 188–213) — `count_events`, `breakdown_events`, `sample_events`, `timeline_density`, `classify_events`. Lazily imports `evidence_tools`. Normalises `filters` from either a nested `"filters"` key or flat top-level keys (`integrations`, `streams`, `pairs`, etc.). Bad `pairs` (non-dict) is stripped rather than raising. Harvests `signal_id` fields from result rows to populate `seen` ids.

**`field_index`** (lines 214–220) — lazily imports `evidence_tools.field_index()`. Accepts an optional `"integration"` filter. Returns a `{pairs: {"integration/stream": {dim: keys}}}` dict stripped of the raw `"keys"` dimension (those are internal).

**`schema`** (lines 221–230) — counts node types, edge types, and top-20 (integration/stream) pairs directly from `kg.nodes`, `kg.edges`, and `kg.signals` using `collections.Counter`. No DB call needed; the KG is already in memory.

**`search`** (lines 231–237) — calls `tools.explore_topic(kg, q, k=AGENT_SEARCH_K)` (default k=10). The comment in the system prompt marks this as "use sparingly" — it searches globally across all integrations.

**`search_integration`** (lines 238–245) — calls `tools.search_integration(kg, q, integration, k=AGENT_SEARCH_K)`. Scoped to one integration. Falls back to `scan_ctx["query"]` if the model omits the query.

**`integration_overview`** (lines 246–251) — calls `tools.integration_overview(kg, ix, scope_signals)`. Returns signal counts and stream breakdowns scoped to the current investigation's signal set.

**`search_facts`** (lines 252–258) — calls `tools.search_facts(kg, q, k=10)`. Entity-focused search — finds version nodes, service nodes, error entities by name match.

**`get_node`** (lines 259–263) — validates the id exists in `kg.nodes` before calling `tools.expand_node`. Unknown id → `{"error": "unknown id ..."}`.

**`neighbors`** (lines 264–269) — calls `tools.neighbors(kg, nid, edge_type=..., limit=15)`. Returns the node itself plus all neighbor ids in `seen`.

**`compare`** (lines 270–275) — validates both ids then calls `tools.compare(kg, a, b)`. Returns shared entities/links between two records. All ids (a, b, shared) go into `seen`.

**`find_path`** (lines 276–289) — validates both endpoints then calls `tools.find_path(kg, a, b)`. On success, strips internal fields and returns `{hops: [{from_label, edge, to_label}]}` so the model sees readable labels not raw ids. All hop ids go into `seen`.

**`evidence_timeline`** (lines 290–296) — reads `scan_ctx["survivor_ids"][:20]`, deduplicates (preserving order via `dict.fromkeys`), then calls `tools.timeline(kg, ids, limit=20)`. Returns chronologically ordered event rows.

**`aggregate_events`** (lines 297–324) — the telemetry re-aggregation tool. Embeds the query text using `embedder.embed` (cached in `query_emb_cache` per query string to avoid redundant MPS calls), then calls `events_mod.scan(kg, qv, focus_terms, query_text, survivor_ids, sub_questions, priority_integrations)`. Returns a compact dict: `total_events`, `distinct_actors`, `failure_events`, `success_events`, `failure_actor_count`, `version_breakdown[:4]`, `top_errors[:3]`, `by_source[:4]`, `sample_failure_ids`. Trims arrays client-side to keep observations small.

---

### `explore(kg, query, primary_hypothesis, survivors, event_scan, scope, integration_plan, on_step)` — lines 330–452

The main entry point. Returns `{steps, findings, extra_node_ids, summary}`. Never raises.

**Guard** (line 335–336): if `config.READ_AGENT` is false, returns the empty dict immediately.

**`scan_ctx` assembly** (lines 339–356): builds the context dict passed through to all tool calls — query text, query embedding (from `scope["query_emb"]`), survivor id list, focus terms (topic labels + anchor entity labels from scope, falling back to survivor labels), sub-questions, named integration, scope signal ids, and priority integrations from the plan.

**Phase 1 — Deterministic preflight** (lines 362–367): if `config.AGENT_PREFLIGHT` is true (default), runs `_deterministic_preflight` and accumulates its steps and valid ids. This phase runs even with no LLM keys.

**No-key fast exit** (lines 370–373): if `llm.have_keys()` is false, synthesises a summary from preflight steps via `_preflight_summary` and returns without attempting the LLM loop.

**Context construction** (lines 375–395): builds the initial LLM context message containing the question, working hypothesis, sample survivor labels (up to 8), the prior telemetry line, the plan hint, and the number of preflight calls already run. The last 4 preflight steps are also appended as `"PRIOR: tool → observation"` lines.

**Phase 2 — LLM ReAct loop** (lines 401–449):

```python
llm_budget = max(0, config.AGENT_MAX_STEPS - len(steps))
for step_i in range(llm_budget + 1):
    force_finish = step_i == llm_budget
```

The budget is `AGENT_MAX_STEPS - (preflight steps already run)`, ensuring the total tool count never exceeds the cap. On the final iteration `force_finish=True` and the prompt appends a hard instruction to emit only a `finish` JSON.

Each iteration calls `llm.complete_safe` with `json_mode=True` and `max_tokens=700`. If the response is not a dict, increments `llm_failures`; after 2 consecutive failures or on `force_finish`, the loop breaks.

`_normalize_action` extracts `(tool, inp, thought)`. The `finish` tool is only honoured when `len(steps) >= config.AGENT_MIN_STEPS` (default 3) — this enforces a minimum depth before the model can conclude. An invalid or missing tool emits a `"SYSTEM: ..."` correction message back into the transcript.

Valid tool calls dispatch to `_run_tool` and then `_append_step`. After each step, `result["steps"]` is updated so partial progress is available if the loop exits early.

**Post-loop fallbacks** (lines 447–451): if no summary was set (e.g. the loop exited without a `finish`), `_extra_from_steps` and `_preflight_summary` are called to generate reasonable defaults from whatever tool calls succeeded.

---

### `_extra_from_steps(steps, valid_ids, survivors)` — lines 455–470

Extracts novel node ids from tool results that are NOT already in the jury survivor set — specifically from `search_integration`, `search`, and `get_node` observations. Returns up to `AGENT_MAX_FINDINGS` ids. These become `extra_node_ids` which `investigate_all._merge_agent_facts` folds into the evidence pack.

---

### `_preflight_summary(steps, event_scan)` — lines 473–489

Composes a human-readable summary sentence from preflight outcomes: total tool calls run, candidate records found across priority integrations, and telemetry numbers (from `aggregate_events` observation or the pre-existing `event_scan` result as fallback).

---

### `__main__` block (lines 492–507)

A runnable end-to-end smoke test: loads the KG, scopes a checkout query, builds the integration plan, then runs `explore` with a live `on_step` printer. Used for manual validation without the full investigation harness.

---

## Data in → Data out

### Inputs

| Source | Fields consumed |
|---|---|
| `kg` (KG object in memory) | `kg.nodes`, `kg.edges`, `kg.signals`, `kg.get(id)`, `kg.label(id)` |
| `query` (str) | the original user question |
| `primary_hypothesis` (str) | working hypothesis from R8 hypothesize stage |
| `survivors` (list of `{id, score}`) | top-N jury-passing nodes from R6 consensus frontier |
| `event_scan` (dict or None) | result of `events.intelligent_scan` from R8 |
| `scope` (dict) | `{query_emb, topics, anchors, sub_questions, named_integration, scope_signal_ids}` from R2/R3 |
| `integration_plan` (dict) | `{integrations: [{integration, reasons}], telemetry_tools, error_tools, change_tools}` from `ip_mod` |
| `on_step` (callable or None) | progress callback wired to SSE emitter |
| `config.AGENT_*` | `READ_AGENT`, `AGENT_MODEL`, `AGENT_MAX_STEPS` (4), `AGENT_MIN_STEPS` (3), `AGENT_SEARCH_K` (10), `AGENT_MAX_FINDINGS` (10), `AGENT_PREFLIGHT` |

### Outputs

```python
{
  "steps": [
    {
      "tool": str,          # tool name called
      "input": dict,        # arguments passed
      "thought": str,       # model's reasoning (≤300 chars)
      "observation": dict,  # tool result
      "preflight": bool     # True for deterministic preflight steps
    },
    ...
  ],
  "findings": [
    {
      "observation": str,   # model's grounded finding text (≤300 chars)
      "node_ids": [str]     # ≤5 ids, all validated against valid_ids
    },
    ...
  ],
  "extra_node_ids": [str],  # novel nodes discovered, fed to _merge_agent_facts
  "summary": str            # 2-3 sentence summary of what the agent found
}
```

`investigate_all._merge_agent_facts` then creates F-fact entries from `extra_node_ids` and `findings`, tagging each with `(integration/stream (agent-found))` as provenance. These flow identically through R10 synthesis and R11 NLI gate.

The agent stage card streamed to the frontend includes: `status=done`, the `summary` as `cot`, plus `steps`/`findings`/`summary` in a JSON blob for the timeline.

---

## The moat

**Grounding lock by construction.** The single hardest hallucination vector in any agentic system is the model citing evidence it invented rather than retrieved. This is solved structurally, not by prompt instruction: `_collect_finish` filters `valid_ids` — a set that grows *only* when a tool actually returns a node id — so a fabricated id is silently discarded before it ever reaches the synthesis stage. The model genuinely cannot pollute the evidence pack with invented provenance.

**Deterministic preflight as safety net.** The LLM ReAct loop is optional enrichment; the investigation always has at least 5 grounded tool observations before any model token is generated. If API keys are absent, rate-limited, or the model emits nothing parseable, the evidence pack still contains real schema introspection, chronological survivor ordering, integration-scoped semantic search results, and a telemetry re-aggregate. No investigation path produces an empty agent stage.

**Bounded cost, explicit budget.** `AGENT_MAX_STEPS=4` is a hard cap measured at the total steps level (preflight + LLM), not advisory. The comment in `config.py` explains the deliberate reduction from 8 to 4: "halves gpt-oss calls/run so NVIDIA's free tier stops 429-ing; agent is enrichment, core unchanged." This embeds the cost principle directly in the default config — a competitor running an uncapped agent at a generous token limit would spend 2-10× the API cost with marginal evidence gain.

**Integration-targeted search over global sweep.** The system prompt injects the pre-computed integration plan and instructs the model to use `search_integration` over global `search`. This both reduces hallucination risk (a narrower search space yields more precise semantic matches) and reduces token cost (scoped results are smaller). The plan itself comes from `ip_mod.plan_integrations` which already ran graph-aware inference to rank which of the 18 tools are relevant.

**All 18 integrations in one vector space.** The `aggregate_events` tool calls `events_mod.scan` which uses the shared EmbeddingGemma 768-d space — a Stripe charge and a Mixpanel event live in the same semantic neighbourhood. A competitor storing each integration's data in separate indexes would need separate searches; here the agent issues one `aggregate_events` call and gets cross-tool telemetry in a single pass.

**Minimum-depth enforcement.** `AGENT_MIN_STEPS=3` blocks an early `finish` before the agent has done real work. This prevents the model from immediately summarizing the hypothesis it was handed as if it had investigated it — a subtle form of circular reasoning common in ReAct agents that skip tool calls when the hypothesis "sounds right."

**R11 still applies.** Agent findings are folded into the evidence pack as ordinary facts, so the DeBERTa-NLI gate at R11 checks every claim the agent surfaces against its source node's text before the answer is returned. There is no path from agent output to user-visible answer that bypasses the hallucination gate.

---

## Website angle

- **"The AI that actually investigates — not just retrieves."** Atmos doesn't just fetch pre-indexed records; at R8.5 it deploys an autonomous agent with graph-traversal tools (find_path, compare, neighbors) to trace evidence chains the first pass missed — then enforces that every finding cites a real node id before it reaches the answer.

- **"18 tools, one investigation, no manual context-switching."** The agent's `search_integration` tool, guided by an auto-computed integration plan, queries Stripe, GitHub, Sentry, Mixpanel (and 14 more) in a single bounded loop — surfacing cross-tool correlations (a deploy commit's SHARED_ENTITY edge to a Stripe failure spike) that no single-tool query could reach.

- **"Hallucination-proof by construction, not by prompt."** The grounding lock is structural: the model can only cite node ids the tools actually returned. Any fabricated reference is silently dropped before synthesis. Competitors using instruction-only guardrails leave a gap this architecture closes.
