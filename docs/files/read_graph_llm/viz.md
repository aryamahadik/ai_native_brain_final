# viz.py — Deterministic viz-spec builder for investigation panels

**`brain/read/viz.py`** · Read Path (R10.5) · 524 lines · system python3 (spawned by `/api/investigate` SSE endpoint)

---

## What it is

`viz.py` is the visualization specification engine for the investigation read path. After the reasoning chain finishes (R0–R11), this module inspects the actual investigation artifacts — measured telemetry events, the bounded subgraph, scored hypotheses, and graph chain hops — and produces a structured data spec for each panel the frontend should render. It never generates images or text; it builds typed JSON records that React components (`ImpactCharts`, `EvidenceGraph`, `HypothesisBoard`, `BlockFlowDiagram`) render as interactive charts. Critically, the module is **data-presence gated**: a panel is only offered to the LLM as a `[[CHART:ref]]` placeholder, and only built, when the underlying grounded data actually exists for this investigation. This is the enforcement layer that prevents the LLM from hallucinating chart references that cannot be backed by evidence.

---

## Where it sits

**Upstream callers:**
- `brain/read/synthesize.py` — calls `viz.chart_menu()` BEFORE composing the synthesis prompt. The menu tells the LLM exactly which chart types are available for this query. The LLM embeds `[[CHART:ref]]` markers in its prose only from this menu.
- `brain/read/investigate_all.py` — calls `viz.build_all_visualizations()` AFTER `em.answer_ready()` has already shipped the text answer. Wraps the call in a try/except so a viz build failure can never lose a completed answer (Phase 4 safety hardening).

**Downstream consumers:**
- `investigate_all.py` produces `result["charts"]` (dict keyed by panel type) and `result["visualizations"]` (list). It also enforces the marker contract: any `[[CHART:x]]` in the answer whose panel was not actually built is stripped by a regex pass before `em.final()`.
- **Frontend** `components/InvestigationViz.js` receives the `visualizations` array from the SSE final event. It dispatches each panel's `type` field to the appropriate React component: `graph → EvidenceGraph`, `impact → ImpactCharts`, `hypotheses → HypothesisBoard`, `flow → BlockFlowDiagram`.

**KG accessor dependency:** the `kg` argument is an instance of `brain/read/graph.py`'s `KG` class. `viz.py` calls `kg.get(nid)`, `kg.label(nid)`, `kg.is_signal(nid)`, and `kg.signal_timestamp(nid)`.

**casefile dependency:** imports `casefile.strip_md` as the single shared markdown sanitizer (Phase 1 / FIX 4 contract — one sanitizer, one place).

**Config knob:** `config.VIZ_MAX_PANELS` (env `READ_VIZ_MAX_PANELS`, default `5`) caps the total panels returned.

---

## Code walkthrough

### `_clean(s, n=56)`
```python
def _clean(s, n=56):
    s = casefile.strip_md(s)
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"
```
All label truncation everywhere in the module funnels through this. It first strips markdown (`**bold**`, backticks, etc.) via the shared `casefile.strip_md` sanitizer so no leaked LLM formatting reaches the frontend. Then it word-boundary-truncates to `n` characters: `rsplit(" ", 1)[0]` ensures truncation never breaks a word mid-character (the "letters not complete" bug noted in CLAUDE.md §0b). Default cap is 56 chars; callers pass 44, 48, 72, 90, or 120 depending on context.

---

### `_timeline_events(kg, rows, limit=24, ref_to_id=None)`
Converts the reasoner's ordered timeline rows (from `pack["timeline"]`, capped at `limit=24`) into frontend-consumable event dicts. Rows without a `time` value, or where `time` is `"time-unknown"` or `None`, are silently dropped — only rows with resolved timestamps appear in the chart.

For each row it recovers the actual KG node id via two paths: first `r.get("id")` (present when the timeline row directly carries the node id), then a fallback `ref_to_id.get(r.get("ref"))` (for pack rows that carry only the `(F#)` citation reference but not the node id). The node is then fetched from `kg.get(nid)` to add the `integration` field. Output fields per event: `id`, `time` (ISO string), `label` (word-truncated to 90 chars), `source`, `ref`, `tag` (Phase 1 / FIX 1 — the reasoner's causal classification: `causal`, `background`, `pre_trigger`, `falsifier`, `impact`), `integration`.

---

### `_chains_to_graph(chains, kg, pack)`
Converts the graph chains from `pack["graph_chains"]` into a flat node+link structure for force-directed rendering (used by `EvidenceGraph`). Iterates every `chain → hops → (from, to)` pair.

For each node id seen, looks up `kg.get(nid)` to extract `integration` and `node_type`. Calls `kg.label(nid)` (word-truncated to 44 chars via `_clean`). The `ref` field on each node is recovered from `id_to_ref` (inverted from `pack["ref_to_id"]`) so nodes are cross-referenceable to `(F#)` citations.

Deduplicates links via a `(from, to, edge_type)` tuple in `seen_l`. Link labels come from `h.get("evidence_span")` (truncated to 72 chars) — this is the verbatim text span from the original signal that grounded the KG edge, surfaced directly in the chart.

Returns `(list[node_dict], list[link_dict])`.

---

### `_chains_to_blocks(chains, kg, pack)`
Produces the ordered block list and edge list for `BlockFlowDiagram` (the SVG causal-flow diagram). The key difference from `_chains_to_graph`: it preserves **insertion order** via `block_order` (a list), so blocks render left-to-right in the sequence the reasoner traversed them, not in arbitrary dict order.

For signal nodes it calls `kg.signal_timestamp(nid)` and includes the ISO timestamp (truncated to seconds: `[:19]`) so block labels in the diagram can show when each event occurred. The `ref` field is recovered from `id_to_ref`. Edge deduplication is via `(from, to, edge)` in `seen_edge`. Evidence spans are truncated to 56 chars for the tighter SVG labels.

Returns `(blocks: list[dict], edges: list[dict])`.

---

### `_subgraph_viz_data(subgraph)`
Extracts the PCST-bounded subgraph (from `result["subgraph"]`, which is `{"nodes": [...], "edges": [...]}`) into frontend-ready node and link dicts.

Node labels truncated to 44 chars. Edges with missing `from` or `to` are dropped. The `type` field on each link uses `e.get("type") or e.get("predicate") or "link"` — handles both `edge_type` and `predicate` field names from the KG schema. Evidence spans truncated to 72 chars.

Returns `(nodes: list, links: list)`.

---

### `_impact_viz_data(events)`
Shapes the `event_scan` dict (produced by `events.intelligent_scan`) into the exact structure `ImpactCharts` expects. Converts the three outcome buckets to a normalized list:

```python
outcomes = [
    {"key": "fail",    "label": "Failed",    "value": s["failure_events"]},
    {"key": "success", "label": "Succeeded", "value": s["success_events"]},
    {"key": "neutral", "label": "Neutral",   "value": s["neutral_events"]},
]
```

Slices are capped to prevent chart overload: `by_version[:6]`, `by_event_name[:8]`, `by_integration_outcome[:8]`, `success_by_name[:6]`, `top_errors[:6]`, `sample_failures[:6]`. All fields come verbatim from the measured telemetry (`events.intelligent_scan` output) — no estimation.

---

### `_hypothesis_viz_data(hypotheses, result)`
Shapes the hypotheses list from R8 (hypothesize stage) into `HypothesisBoard`'s expected format. Each item carries: `id`, `statement` (truncated to 120 chars), `assessment` (the jury/debate verdict), `is_primary` (boolean marking the winning hypothesis).

The `root_cause` field uses `_clean(..., 500)` — a deliberately wide cap. The inline comment explains why:
> Phase 1 / FIX 3: was 160 chars, cut mid-sentence. 500 matches the contract's verdict cap.

This 500-char cap ensures the verdict shown in the widget is a full sentence, not a fragment.

---

### `_query_context(query)`
```python
def _query_context(query):
    q = (query or "").lower()
    return {
        "checkout": any(w in q for w in ("checkout", "cart", "promo", "payment", "stripe")),
        "deploy":   any(w in q for w in ("deploy", "release", "version", "rollback")),
        "quality":  any(w in q for w in ("dtf", "print", "quality", "defect", "failure")),
        "incident": any(w in q for w in ("issue", "issues", "problem", "bug", "error", "down", "drop")),
    }
```
Cheap keyword classifier on the raw query string. Returns a context dict used to title the impact chart (`"Checkout impact (telemetry)"` vs `"Production impact (scoped telemetry)"` vs `"Measured impact"`) and to choose the `opening_cot` hook phrase. No LLM involved — pure string matching.

---

### `_PANEL_PROGRESS` and `_PANEL_NOUN` (module-level dicts)
Two lookup tables keyed by panel type. `_PANEL_PROGRESS` maps type to the live stage progress string emitted during construction (`"Plotting the event timeline"`, etc.). `_PANEL_NOUN` maps type to the plan sentence noun phrase (`"an event timeline"`, `"impact metrics from telemetry"`, etc.). Used by `opening_cot`, `progress_cot`, and `done_cot` to build the live chain-of-thought text.

---

### `preview_panels(kg, query, evidence_pack, result)`
Fast data-presence scan — determines which panels will be built without actually building them. Returns a list of `{"type", "label", "progress"}` dicts. Called from `build_all_visualizations` at the start of the viz pass.

Current gate logic (after documented removals):
- **`timeline` panel: deliberately not planned.** Comment: "The answer is pure AI-generated text + graphs (the model narrates the chronology in its own prose); the templated Time/Source/Record/Role table is never planned, never built." This was removed by design to avoid a rigid templated table competing with the richer LLM prose.
- **`flow` panel: deliberately not planned.** Comment: "Causal chain chart removed by request — not planned, not built." (The legacy `plan_visualizations` planner still builds it, but the primary `build_all_visualizations` path does not.)
- **`impact`:** gated on `result["events"]["total_events"]` being truthy.
- **`graph`:** gated on `len(sg_nodes) >= 3 AND sg_links` — minimum 3 nodes and at least one edge. This matches the identical gate in `chart_menu` and `_build_panel` so the LLM is never offered a chart type the builder will refuse.
- **`hypotheses`:** gated on `len(hyps) >= 2` — requires competing theories.

Capped at `config.VIZ_MAX_PANELS` (default 5).

---

### `opening_cot(query, planned)`
Generates the natural-language chain-of-thought sentence that introduces the viz pass to the user in the live timeline. When `planned` is empty, returns a no-charts justification sentence. Otherwise selects a query-context-appropriate hook and appends a plan sentence that enumerates the panel nouns in natural English (`"I'll build X, Y, and Z."`).

---

### `progress_cot(opening, step_label, done, total)` / `step_running_cot(...)` / `step_done_cot(...)` / `done_cot(...)`
Four small composable formatters for the live stage cards streamed to the frontend during panel construction. `step_running_cot` emits a Claude Code-style `→ **tool_name** — step_label (N/M)` line. `step_done_cot` emits a checkmark with either "assembled from grounded evidence" or "skipped (not enough scoped data)" depending on whether the panel was actually built.

---

### `_STAGE_FOR_TYPE` (module-level dict)
Maps each panel type to its SSE stage metadata: `stage` key (e.g. `"viz_impact"`), `title`, `icon` name, `tool` name (e.g. `"create_metrics"`), and `progress` string. These stage keys are consumed by `investigate_all.py`'s `_VIZ_META` table which adds icon resolution and emits them as structured SSE stage events to the frontend timeline.

---

### `_build_panel(panel_type, kg, query, pack, result)`
The core builder — constructs one panel's full data dict from investigation artifacts. Deterministic: given the same `pack` and `result`, produces byte-identical output.

- **`"flow"` panel:** calls `_chains_to_graph` and `_chains_to_blocks` on `pack["graph_chains"]`. Returns `None` if either `flow_blocks` or `flow_edges` is empty. Panel id: `"causal_flow"`. Data carries both `blocks/edges` (for `BlockFlowDiagram`) and `nodes/links` (for force-graph fallback).

- **`"impact"` panel:** calls `_impact_viz_data(result["events"])`. Title is context-adjusted via `_query_context`. Reason string: `"Real event counts from scoped telemetry — not estimates."` Returns `None` if `total_events` is falsy.

- **`"graph"` panel:** calls `_subgraph_viz_data(result["subgraph"])`. Returns `None` if `len(sg_nodes) < 3` or no links. The reason string dynamically includes the node count: `f"{len(sg_nodes)} grounded records and how they connect in the KG."`.

- **`"hypotheses"` panel:** calls `_hypothesis_viz_data`. Returns `None` if fewer than 2 hypotheses. Reason: `"Competing explanations the jury scored — one wins, others ruled out."`

Returns `None` for unknown panel types and for `"timeline"` (explicitly not built).

---

### `_CHART_DESC` (module-level dict)
One-sentence descriptions of each panel type used in `chart_menu` to tell the LLM what each chart will contain. Notably `"timeline"` and `"flow"` entries exist in the dict but are never included in the menu (deliberately not offered).

---

### `chart_menu(kg, query, pack, bound, hypotheses, events)`
Called by `synthesize.py` BEFORE synthesis to build the grounded chart menu the LLM sees. Returns `[{"ref", "title", "desc"}]`.

Gate logic mirrors `_build_panel` exactly (this alignment is documented explicitly in an inline comment: "Graph gate matches the BUILDER's gate (nodes ≥3 AND edges exist) so the model is never offered a [[CHART:graph]] the builder then refuses — Phase 1 / FIX 2"). Uses `bound` (the PCST-bounded subgraph from R7) rather than `result["subgraph"]` since `result` doesn't exist yet at synthesis time.

Neither `"timeline"` nor `"flow"` are added to the menu. The inline comments read: "removed by request — never offered to the LLM, never built."

---

### `build_all_visualizations(kg, query, evidence_pack, result, on_stage=None)`
Primary entry point called by `investigate_all.py`. Orchestrates the full viz pass with live SSE stage events.

1. Calls `preview_panels` to get the planned panel list.
2. Calls `opening_cot` to generate the intro sentence.
3. Emits a `"viz_plan"` running stage event with the planned list.
4. If no panels planned: emits `"viz_plan"` done + `"viz_ready"` done and returns `[]`.
5. Otherwise emits `"viz_plan"` done.
6. Iterates planned panels. For each: emits `stage_key` running event (with `step_running_cot` text), calls `_build_panel`, emits `stage_key` done event (with `step_done_cot` text and the panel's type+title in `detail`).
7. Caps result at `config.VIZ_MAX_PANELS`.
8. Emits `"viz_ready"` done with a summary list of built panel ids/types/titles.
9. Returns the final `visualizations` list.

The `on_stage` callback signature is `(stage_key, status, cot_text, detail_dict)` — matches `investigate_all._on_viz_stage` which wraps it into a structured `em.stage(...)` SSE event.

---

### `plan_visualizations(kg, query, evidence_pack, result, on_progress=None)` (legacy planner)
An older sequential planner that is structurally equivalent to `build_all_visualizations` but lacks the per-step SSE stage emissions. It does still build the `"flow"` (causal chain) panel from `pack["graph_chains"]`, unlike the primary path where flow is not planned. Its `tick()` inner function drives an optional integer progress callback with `(done, estimated_total)`. This function appears to be a legacy path retained for backward compatibility; the primary investigation path uses `build_all_visualizations`.

---

## Data in → Data out

### Inputs

| Argument | Source | Contents |
|---|---|---|
| `kg` | `brain/read/graph.py` KG instance | In-memory KG snapshot; provides `get(nid)`, `label(nid)`, `is_signal(nid)`, `signal_timestamp(nid)` |
| `query` | User question string | Used for `_query_context` keyword classification only |
| `evidence_pack` (`pack`) | `r8["evidence_pack"]` from R8 hypothesize stage | Keys used: `graph_chains` (list of hop dicts), `timeline` (list of timestamped row dicts), `ref_to_id` (dict mapping `F#` refs to node ids), `event_scan` |
| `result` / `viz_result` | Assembled by `investigate_all` post-jury | Keys: `events` (intelligent_scan output), `subgraph` (`{nodes, edges}`), `hypotheses` (R8 list), `root_cause`, `confidence`, `primary` |

**`chart_menu` additional inputs:**
| `bound` | R7 PCST output `{nodes, edges}` | Used instead of `result["subgraph"]` (not yet assembled at synthesis time) |
| `hypotheses` | `r8.get("hypotheses")` | Direct hypothesis list |
| `events` | `pack.get("event_scan")` | Direct event scan dict |

### Outputs

**`build_all_visualizations`** returns a list of panel dicts, each with shape:
```python
{
    "id":     str,        # e.g. "impact", "evidence_graph", "hypotheses", "causal_flow"
    "type":   str,        # "impact" | "graph" | "hypotheses" | "flow"
    "title":  str,        # human-readable panel title
    "reason": str,        # one-sentence provenance description
    "data":   dict,       # panel-type-specific data (see below)
}
```

**Panel `data` shapes:**

- **`impact`:** `{total_events, distinct_actors, failure_actor_count, outcomes[{key,label,value}], by_version[:6], by_event_name[:8], by_integration_outcome[:8], success_by_name[:6], top_errors[:6], sample_failures[:6]}`
- **`graph`:** `{nodes[{id,label,integration,node_type}], links[{source,target,type,label}]}`
- **`flow`:** `{blocks[{id,label,integration,node_type,ref,time}], edges[{from,to,type,label}], nodes[...], links[...]}`
- **`hypotheses`:** `{items[{id,statement,assessment,is_primary}], root_cause, confidence}`

**`chart_menu`** returns a list of `{"ref": str, "title": str, "desc": str}` — only panels with sufficient grounded data.

**SSE stage events emitted** via `on_stage` callback: `viz_plan` (running → done), per-panel `viz_<type>` (running → done), `viz_ready` (done).

---

## The moat

**The hallucination firewall for charts.** The central design principle is that the LLM chooses WHICH charts appear in the prose (via `[[CHART:ref]]` markers it places) but NEVER generates the chart data. The chart data is pre-computed from KG artifacts before synthesis and the LLM is shown only a menu of what actually exists. Three independent enforcement layers close every path to a phantom chart:

1. **Menu gate (`chart_menu`):** the LLM only sees chart types for which grounded data exists. If there are fewer than 3 nodes in the bounded subgraph, `[[CHART:graph]]` is never on the menu — the model physically cannot embed it.
2. **Build gate (`_build_panel`):** gate conditions mirror the menu exactly (documented explicitly). Even if a marker somehow appeared, the builder returns `None`.
3. **Marker strip (`investigate_all`):** `re.sub(r"\[\[CHART:([a-z_]+)\]\]...", ...)` strips any `[[CHART:x]]` in the final answer whose type is not in `result["charts"]`. The shipped answer can never contain a dangling chart reference.

**Data-presence gating prevents empty-state hallucination.** The `hypotheses` panel requires ≥2 hypotheses; the graph panel requires ≥3 nodes and at least one edge; the impact panel requires `total_events > 0`. A yes/no investigation with one hypothesis and no telemetry yields zero panels — not three empty charts.

**`_query_context` at zero LLM cost.** The panel title and CoT phrasing adapt to the query domain (checkout vs quality vs incident) via a 4-word keyword scan, not an extra LLM call. This is the Cost Principle applied to the viz layer: cheap string matching on the bulk, the LLM only on synthesis.

**Markdown sanitization contract.** All labels flow through `casefile.strip_md` before reaching the frontend, preventing LLM-generated text like `**PromoValidationError**` from rendering as unstripped bold markers in graph node labels (the "letters not complete" bug documented in CLAUDE.md §0b was caused by `**…**` wrapping breaking label rendering in react-force-graph).

**Evidence-span provenance surfaces in the chart.** Graph links carry `evidence_span` — the verbatim text from the original signal that grounded the KG edge — as their label. A PM clicking a causal flow diagram sees not just "stripe → jira" but the exact phrase that linked them. This makes the visualization itself auditable, not decorative.

**Phase 4 safety isolation.** `build_all_visualizations` is wrapped in `investigate_all` with a bare `except Exception` catch: a viz build failure is logged and returns `[]`, but the already-shipped `answer_ready` SSE event is unaffected. The investigation answer is never held hostage by chart assembly.

---

## Website angle

- **"Every chart is grounded, never guessed."** The AI can only place a chart in its answer if the evidence actually exists — impact numbers come from measured telemetry rows, the evidence network shows real KG edges with verbatim source text as labels, and theories reflect the jury's actual scored hypotheses. There is no chart-generation step; the LLM selects placement, the code builds the data.

- **"Investigation visualizations that prove their own sources."** Click any node in the evidence network and see the original signal text from Jira, Stripe, or GitHub that grounded it. Hover a causal flow edge and read the exact sentence that created the link. Every chart is a window into the knowledge graph, not a summary.

- **Concrete proof point:** A checkout failure investigation produces an impact panel showing `183 failed events on v2.2.1V` (exact DB count, not an estimate), an evidence network of real cross-tool nodes (Jira issues, Stripe charges, GitHub commits) connected by grounded edges, and a theories board where the primary hypothesis is the one the jury's ministral-3b swarm scored highest — all without the LLM generating a single data point in any of them.
