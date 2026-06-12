# actions.py — Tool-aware, grounded action chips for the dynamic investigation report

**`brain/read/report/actions.py` · Read Path · Dynamic Report · R12 Report Composer · ~209 lines · system python3 (read path subprocess)**

## What it is

`actions.py` is the actions-builder module of the R12 Report Composer. Given the investigation's `result` object, it derives a set of interactive action chips — "Create incident ticket in jira", "Roll back github deploy", "Filter by stripe", "Open record" — that appear on the rendered report as primary, secondary, tertiary, or danger-level buttons. Every chip is grounded in real data from `result`: no action is emitted unless the underlying tool is actually represented in the investigation scope, and no rollback is offered unless the timeline contains a real change-tool deploy event. The module is purely deterministic code — no LLM call, no network, no randomness.

## Where it sits

**Upstream (callers):**
- `brain/read/report/composer.py` — `compose(result)` calls `build_actions(result)` and stores the output under the top-level `ReportSpec["actions"]` key. The composer also passes `section_actions` down to `sections.py`, which attaches the per-section `actions` list to each rendered `Section` dict.

**Downstream (what it calls):**
- `brain/read/report/contract.py` — uses `C.action()` to construct `Action` dicts with a normalized `kind` enum, `C.safe()` for null-safe list iteration, and `C._clean()` (transitively via `C.action()`) to strip leaked markdown from labels.
- No DB tables, no network, no model calls.

**Place in the flow:**
The read path ends at R10 cited synthesis + R11 NLI gate. After that, `investigate_all.py` stores the complete `result` dict and `server.py` calls `compose(result)` to build the `ReportSpec` for the frontend. `actions.py` is one of the deterministic builder modules invoked inside `compose()`. Its output — the `actions` key at both the `ReportSpec` level and per `Section` — drives the chip bar the frontend renders on each report section.

**Section IDs it targets (must match `sections.py` exactly):**
`"evidence"`, `"timeline"`, `"causal"`, `"coverage"`.

## Code walkthrough

### Module-level constant: `_CHANGE_PREFERENCE`

```python
_CHANGE_PREFERENCE = ("jira", "linear", "github", "gitlab")
```

Ordered priority list for selecting which work-item tracker to target with a "Create incident ticket" or "Roll back deploy" action. Reflects a deliberate design choice: jira is the preferred PM tool, then linear (eng-first startups), then github/gitlab as a last resort. This ordering is applied consistently by both `_first_change_tool()` and the action label text — ensuring the most workflow-appropriate tracker is always preferred.

---

### `_scoped_tools(result) -> set[str]`

**Signature:** takes the full `result` dict, returns a `set` of integration name strings that are "in scope" for this investigation.

**Step by step:**

1. Extracts `result["integration_plan"]` safely (defaults to `{}`).
2. Iterates `plan["integrations"]` — each element is a dict with an `"integration"` key — and adds every present integration name to `tools`.
3. Iterates the four lane-typed tool lists in `integration_plan`: `"telemetry_tools"`, `"error_tools"`, `"change_tools"`, `"voice_tools"`. Each is a flat list of integration name strings; each non-None string is added.
4. Adds `plan["primary"]` if set.
5. Iterates `result["subgraph"]["nodes"]`: every node dict with an `"integration"` field contributes that name (tools that actually surfaced graph nodes).
6. Iterates `result["timeline"]`: parses each event's `"source"` field (format `"integration/stream"`) by splitting on `"/"` and taking the left part (the integration name). Two guards: the head must not be `"entity (agent-found)"` (a synthetic entity label, not a real tool), and must not contain `"("` (filters out composite labels). This makes the scope set include any tool that actually appears in the timeline, even if it wasn't explicitly declared in `integration_plan`.

The result mirrors `composer._scoped_tools` exactly — documented in the source as the same universe — so the scope gating in both files is consistent.

**Critical property:** `_scoped_tools` is pure and never raises; `C.safe()` ensures every list access is null-safe.

---

### `_first_change_tool(result, scoped) -> str | None`

**Signature:** takes `result` and the `scoped` set from `_scoped_tools`. Returns the name of the highest-priority in-scope change tool, or `None` when no change tool is available.

**Step by step:**

1. Reads `integration_plan["change_tools"]` — the read path's own classification of which tools are work-item trackers for this investigation (pre-classified in `brain/read/integration_plan.py`).
2. Iterates `_CHANGE_PREFERENCE = ("jira", "linear", "github", "gitlab")` and returns the first candidate that is both in `declared` (the plan's explicit list) AND in `scoped` (actually active this run).
3. If no preference-ordered match, falls back to the first `declared` tool that is in `scoped`, regardless of ordering — still grounded (it came from the plan), just no priority ordering.
4. Returns `None` if nothing matches → the primary "Create incident ticket" action is omitted entirely.

**Key design:** the `_CHANGE_PREFERENCE` ordering overrides the arbitrary order that `integration_plan.change_tools` may arrive in, giving predictable, consistent behavior regardless of how the LLM ordered the plan.

---

### `_deploy_markers(result, scoped) -> list[dict]`

**Signature:** takes `result` and `scoped`. Returns a list of `{at, label, id, source}` dicts — one per change-tool timeline event.

**Step by step:**

1. Builds `change_tools`: the intersection of `integration_plan.change_tools` and `scoped`. If empty, returns `[]` immediately.
2. Iterates `result["timeline"]`. For each event:
   - Skips non-dicts or events without a `"time"` field.
   - Parses `"source"` by splitting on `"/"` and taking the head.
   - If the head is in `change_tools`, appends `{at: event["time"], label: C._clean(event["label"]), id: event["id"], source: event["source"]}`.
3. Returns the list (may be empty).

**Purpose:** this list feeds the "Roll back deploy" danger action — the first element's `"id"` becomes the action's `target`, pointing at a real event the user can roll back. `C._clean()` on the label strips any leaked markdown from LLM-generated timeline labels.

---

### `_first_evidence_record(result) -> dict | None`

**Signature:** takes `result`. Returns the first `evidence_chain` row that has both a `"node_id"` and a `"cite"` field, or `None`.

**Step by step:**

Iterates `result["evidence_chain"]` (each row is `{claim, cite, node_id, entailed, nli_score, timestamp}`). Returns the first row where both `node_id` and `cite` are non-empty. If none, returns `None`.

**Purpose:** grounds the "Open record" tertiary action on the Evidence section. Without a `node_id`, there is no specific graph node to navigate to; `None` → the action is omitted entirely (the "no block without data" rule applied to actions).

---

### `build_actions(result) -> dict`

**Signature:** `build_actions(result) -> {"primary": [Action], "section_actions": {section_id: [Action]}}`. This is the only public entry point; called by `composer.compose()`.

**Step by step:**

#### Setup
Initializes `result = result or {}`, reads `plan = result.get("integration_plan") or {}`, and computes `scoped = _scoped_tools(result)`.

#### Primary actions — "Create incident ticket"

```python
change_tool = _first_change_tool(result, scoped)
if change_tool:
    primary_actions.append(C.action(
        "act-create-incident",
        f"Create incident ticket in {change_tool}",
        "primary", target=change_tool, icon="ticket",
    ))
```

- **Kind:** `"primary"` (the most prominent chip).
- **Target:** the change tool's name (jira/linear/github/gitlab). Only emitted when `_first_change_tool` returns a non-None result.

#### Primary actions — Export and Share (always present)

```python
primary_actions.append(C.action("act-export", "Export report", "secondary", target=None, icon="download"))
primary_actions.append(C.action("act-share", "Share report", "secondary", target=None, icon="share"))
```

These target the report artifact itself (no external tool), so they are unconditional — always available regardless of what tools are in scope.

#### Primary actions — Re-run investigation (route-gated)

```python
_route = result.get("route")
if isinstance(_route, str) and _route.strip().lower() == "investigation":
    primary_actions.append(C.action("act-rerun", "Re-run investigation", "secondary", target=None, icon="refresh"))
```

Only emitted when `result["route"]` is `"investigation"` (not `"lookup"` or `"chat"`). This prevents a "Re-run investigation" chip from appearing on lookup or chat results where it would be meaningless. The route string is case-insensitive `.lower()` normalized.

#### Evidence section — "Open record"

```python
ev_row = _first_evidence_record(result)
if ev_row is not None:
    node_id = ev_row.get("node_id")
    integration = None
    sub = result.get("subgraph") or {}
    for n in C.safe(sub.get("nodes")):
        if isinstance(n, dict) and n.get("id") == node_id and n.get("integration"):
            integration = n.get("integration")
            break
    if integration is None or integration in scoped:
        section_actions["evidence"] = [C.action(
            "act-open-record",
            f"Open {ev_row.get('cite')} record",
            "tertiary", target=node_id, icon="external",
        )]
```

- Resolves the cited node's integration by cross-referencing `subgraph.nodes` by `id`.
- Scope gate: `integration is None or integration in scoped` — if the node's tool is known and out of scope, the action is suppressed. If the tool is unknown (no integration field), the action is still offered (openable by `node_id` alone).
- **Target:** `node_id` — the exact KG node identifier.
- **Kind:** `"tertiary"`.

#### Timeline and Causal sections — "Roll back deploy" (danger)

```python
deploy_nodes = _deploy_markers(result, scoped)
if change_tool and deploy_nodes:
    target_node = deploy_nodes[0]
    rollback = C.action(
        "act-rollback",
        f"Roll back {change_tool} deploy",
        "danger", target=target_node.get("id") or change_tool, icon="rotate-ccw",
    )
    section_actions["timeline"] = [rollback]
    section_actions["causal"] = [C.action(
        "act-rollback-causal",
        f"Roll back {change_tool} deploy",
        "danger", target=target_node.get("id") or change_tool, icon="rotate-ccw",
    )]
```

- Dual-gated: requires both an in-scope change tool AND at least one deploy event in the timeline.
- Uses `deploy_nodes[0]` — the earliest change-tool timeline event is the rollback target.
- Emits a separate `"act-rollback-causal"` id for the causal section so the two chips don't collide downstream in the frontend (explicit comment in the source).
- **Kind:** `"danger"` — the highest-urgency chip style, red/destructive CTA.

#### Coverage section — "Filter by {primary}"

```python
primary_tool = plan.get("primary")
if primary_tool and primary_tool in scoped:
    section_actions["coverage"] = [C.action(
        "act-filter-tool",
        f"Filter by {primary_tool}",
        "tertiary", target=primary_tool, icon="filter",
    )]
```

Offers a scoped filter action on the coverage strip using the investigation's declared primary tool (e.g., `"stripe"` for a checkout investigation). The `in scoped` check is described as "always true when present, but check anyway" — a defensive guard.

---

### Return value

```python
return {"primary": primary_actions, "section_actions": section_actions}
```

- `primary`: flat list of `Action` dicts (create-incident, export, share, optional re-run).
- `section_actions`: dict keyed on section ID string (`"evidence"`, `"timeline"`, `"causal"`, `"coverage"`), each value a list of `Action` dicts. Sections not covered here have no key (absent = no actions).

## Data in → Data out

**Inputs (from `result`):**

| Field | Used for |
|---|---|
| `result["integration_plan"]["integrations"]` | `_scoped_tools` — universe of in-scope tools |
| `result["integration_plan"]["telemetry_tools"]` | `_scoped_tools` |
| `result["integration_plan"]["error_tools"]` | `_scoped_tools` |
| `result["integration_plan"]["change_tools"]` | `_scoped_tools` + `_first_change_tool` + `_deploy_markers` |
| `result["integration_plan"]["voice_tools"]` | `_scoped_tools` |
| `result["integration_plan"]["primary"]` | Coverage section action label; also `_scoped_tools` |
| `result["subgraph"]["nodes"][].integration` | `_scoped_tools` (actual graph-surfaced tools) |
| `result["timeline"][].source` | `_scoped_tools` (timeline-surfaced tools) + `_deploy_markers` |
| `result["timeline"][].time` | `_deploy_markers` — deploy event timestamp |
| `result["timeline"][].label` | `_deploy_markers` — deploy event label (markdown-stripped) |
| `result["timeline"][].id` | `_deploy_markers` — deploy event id (rollback target) |
| `result["evidence_chain"][].node_id` | "Open record" action target |
| `result["evidence_chain"][].cite` | "Open record" action label (e.g., "F3") |
| `result["route"]` | Re-run action gate (`"investigation"` only) |

**Outputs:**

```python
{
  "primary": [
    {"id": "act-create-incident", "label": "Create incident ticket in jira",
     "kind": "primary", "target": "jira", "icon": "ticket"},         # conditional
    {"id": "act-export", "label": "Export report",
     "kind": "secondary", "target": None, "icon": "download"},       # always
    {"id": "act-share", "label": "Share report",
     "kind": "secondary", "target": None, "icon": "share"},          # always
    {"id": "act-rerun", "label": "Re-run investigation",
     "kind": "secondary", "target": None, "icon": "refresh"},        # if route==investigation
  ],
  "section_actions": {
    "evidence": [
      {"id": "act-open-record", "label": "Open F3 record",
       "kind": "tertiary", "target": "<node_id>", "icon": "external"}
    ],
    "timeline": [
      {"id": "act-rollback", "label": "Roll back github deploy",
       "kind": "danger", "target": "<event_id_or_tool>", "icon": "rotate-ccw"}
    ],
    "causal": [
      {"id": "act-rollback-causal", "label": "Roll back github deploy",
       "kind": "danger", "target": "<event_id_or_tool>", "icon": "rotate-ccw"}
    ],
    "coverage": [
      {"id": "act-filter-tool", "label": "Filter by stripe",
       "kind": "tertiary", "target": "stripe", "icon": "filter"}
    ],
  }
}
```

All `Action` dicts conform to the `contract.py` shape: `{id, label, kind, target, icon}` with `kind` validated to `primary|secondary|tertiary|danger`.

## The moat

**Grounding over cleverness.** Every action chip maps to a real artifact the investigation actually found. A rollback chip appears only when the KG timeline contains a real change-tool event with a timestamp and id — not when the LLM mentions a deploy in prose. An "Open record" chip targets a real graph node id (`node_id`), not a hallucinated reference. No action is ever invented from thin air; if the data isn't there, the chip is absent. This prevents a critical class of product embarrassment: a competitor using an LLM to generate "recommended actions" from prose could easily emit "roll back the v2.2.1 deploy" on a query where no such event was ever recorded — leading a PM to take the wrong remediation action.

**Scope-gating eliminates ghost actions.** The `_scoped_tools` computation is a multi-source union (integration_plan + subgraph nodes + timeline events), exactly mirroring `composer._scoped_tools`. This means a "Filter by stripe" chip will never appear if stripe is not actually in the current investigation's scope — even if `integration_plan` somehow retains stale data from a prior session. The guard `integration is None or integration in scoped` on the evidence action applies the same discipline to cross-referencing: if a cited node belongs to an out-of-scope tool, the "Open record" chip is suppressed.

**Deterministic — zero run-to-run variance.** The module is pure Python over already-verified result fields. The same `result` dict always produces the same set of chips, in the same order. This matters for tests, caching, and UI consistency. The AGENT_BRIEF explicitly mandates "no LLM, no network, no randomness, no Date.now()" — and the implementation enforces it.

**Tool-preference ordering as product policy.** The `_CHANGE_PREFERENCE = ("jira", "linear", "github", "gitlab")` constant encodes a deliberate PM-workflow hierarchy. When multiple change tools are in scope (e.g., both jira and github appear in the investigation), the primary action always targets jira first — the tool where PMs actually manage incidents. This is a product decision baked deterministically into code, not left to LLM discretion.

**Section-id coupling keeps actions anchored.** The hard-coded section IDs (`"evidence"`, `"timeline"`, `"causal"`, `"coverage"`) must match `sections.py` exactly, and the source module documents this requirement explicitly. The separate `"act-rollback"` / `"act-rollback-causal"` IDs for the two rollback chips prevent frontend collisions. These are subtle integration correctness details that a naive implementation would miss.

**Known limitation:** the rollback action targets `deploy_nodes[0]` — the earliest change-tool timeline event. If the most relevant deploy is not the first timeline entry for that tool, the target may be sub-optimal. This is a deliberate "start strict" choice (better to point at a real event than to rank events with heuristics that could be wrong).

## Website angle

- **"Every action is evidence-backed."** Atmos doesn't guess at remediation steps — the "Roll back deploy" button appears only when a real deploy event exists in the investigation timeline, and targets that exact event's id. The "Create incident ticket" chip routes to the tool your team actually uses (jira → linear → github, in priority order). Zero invented CTAs.

- **"Cross-tool actions, scoped to what matters."** When a checkout investigation surfaces events from stripe, mixpanel, github, and jira, the action bar reflects exactly that scope. A "Filter by stripe" chip appears because stripe contributed evidence; a jira "Create incident ticket" chip appears because jira is the team's change tracker — not because an LLM decided to mention them.

- **"Deterministic report UI — same incident, same buttons, every time."** Because action generation is pure code over verified investigation artifacts (no LLM, no randomness), re-running the same investigation always produces the same action chips. The report is auditable and reproducible, not a stochastic UX.
