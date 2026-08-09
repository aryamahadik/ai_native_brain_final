"""R8.5 — the AGENT: a read-only DB explorer that "searches the graph like Claude does".

The deterministic R0→R8 pipeline is bounded by design (topic scope + PPR recall), which
keeps it honest but can MISS grounded evidence that lives off the beaten path. This stage
hands a strong model (Mistral-Medium) a small set of READ-ONLY tools and lets it explore
the knowledge graph on its own — inspect the schema, search by meaning, open a node, walk
its neighbors, trace a path between two nodes, and re-aggregate telemetry — to chase down
extra grounded evidence and verify the working hypothesis against the raw graph.

It is a bounded ReAct loop (≤ AGENT_MAX_STEPS tool calls): each turn the model emits a
JSON action, we execute it (pure read), feed back a compact observation, and repeat until
it calls `finish`. PURE READ — no tool can mutate anything.

ANTI-HALLUCINATION: every tool result is real graph data; the model may only reference
node ids that the tools actually returned (we drop any it invents). Its findings are added
to the evidence pack as ordinary facts, so the final R11 NLI gate still checks every claim
against its source. The agent can therefore ENRICH and CORROBORATE, never fabricate.
"""
import json

from .. import config
from . import llm, tools, events as events_mod


def _system_prompt(integration_plan=None):
    plan = integration_plan or {}
    pri = plan.get("integrations") or []
    plan_lines = ""
    if pri:
        rows = [f"  • {p['integration']} — {', '.join(p.get('reasons') or ['in scope'])[:2]}"
                for p in pri[:6]]
        plan_lines = (
            "\nINTEGRATION SEARCH PLAN (use this — don't search globally first):\n"
            + "\n".join(rows)
            + f"\n  Telemetry to quantify: {', '.join(plan.get('telemetry_tools') or []) or 'amplitude/stripe'}"
            + f"\n  Errors/deploys: {', '.join(plan.get('error_tools') or [])} / "
            + f"{', '.join(plan.get('change_tools') or [])}\n"
            "Start with search_integration on the top 2-3 integrations, then open nodes "
            "and trace paths. Use aggregate_events once you know the error/version angle.\n"
        )
    return (
        "You are an autonomous data investigator with READ-ONLY access to a company knowledge "
        "graph built from 18 SaaS tools. Your job: dig for GROUNDED evidence that confirms or "
        "challenges the working hypothesis for the user's question, and surface anything the "
        "first pass may have missed (especially concrete numbers, affected users, error "
        "signatures, deploys, and the change that triggered it).\n\n"
        f"{plan_lines}"
        "You work in a loop. Each turn reply with ONLY JSON for ONE action:\n"
        "Available tools:\n"
        "  • schema {}                         → node types, edge types, integrations/streams.\n"
        "  • search {\"query\": \"...\"}          → global semantic search (use sparingly).\n"
        "  • search_integration {\"query\": \"...\", \"integration\": \"github\"} → search ONE tool.\n"
        "  • integration_overview {\"integration\": \"sentry\"} → signal counts + streams in scope.\n"
        "  • search_facts {\"query\": \"...\"}      → find entity nodes (versions, services, errors).\n"
        "  • get_node {\"id\": \"...\"}           → full text, facts, structured fields.\n"
        "  • neighbors {\"id\": \"...\"}          → connected nodes + edge types.\n"
        "  • compare {\"a\": \"id\", \"b\": \"id\"}   → shared entities/links between two records.\n"
        "  • find_path {\"from\": \"id\", \"to\": \"id\"} → evidence chain linking two nodes.\n"
        "  • evidence_timeline {}              → chronological order of survivor records.\n"
        "  • aggregate_events {\"query\": \"...\"} → scoped telemetry: users, fail%, by version.\n"
        "  • field_index {\"integration\": \"mixpanel\"} -> DISCOVERED schema per (tool, stream): keys for event names/versions/platforms/outcomes/timestamps.\n"
        "  • sample_events {\"filters\": {\"integrations\": [..], \"streams\": [..], \"pairs\": {key: value}}, \"n\": 5} -> a few FULL records (learn semantics first).\n"
        "  • count_events {\"filters\": {..., \"time_from\": \"2026-05-20\"}} -> exact DB count with a receipt (no row reads).\n"
        "  • classify_events {\"filters\": {...}, \"intent\": \"success|failure|both\"} -> DISCOVERS which event types mean success/failure (Purchase vs Checkout Failed) and counts them — use for any success/failure question instead of guessing.\n"
        "  • breakdown_events {\"filters\": {...}, \"by\": \"event_name|version|platform|outcome|<literal key>\"} -> grouped counts, +other reported.\n"
        "  • timeline_density {\"filters\": {...}, \"bucket\": \"day|week\"} -> counts per time bucket (spot spikes cheaply).\n"
        "  NUMBER PROTOCOL: field_index/sample_events FIRST to learn real keys+values, THEN count/breakdown with verified pairs. Cite ONLY tool-returned numbers.\n"
        "  • finish {\"findings\": [{\"observation\": \"...\", \"node_ids\": [\"id\", ...]}], "
        "\"extra_node_ids\": [\"id\", ...], \"summary\": \"<2-3 sentences>\"}\n\n"
        "RULES: Use ONLY ids returned by the tools — never invent an id. Prefer "
        "search_integration over global search. Prefer concrete, quantified findings. "
        "When you have enough, call finish. You have at most "
        f"{config.AGENT_MAX_STEPS} tool calls before you MUST finish. Every observation must be "
        "backed by a real node id or an aggregate count — do not speculate."
    )


def _normalize_action(out):
    """Parse tool name + input from several LLM JSON shapes. Returns (tool, inp, thought)."""
    if not isinstance(out, dict):
        return "", {}, ""
    tool = str(out.get("tool") or out.get("action") or out.get("name") or "").strip().lower()
    if tool in ("done", "complete", "final", "stop"):
        tool = "finish"
    inp = out.get("input") or out.get("parameters") or out.get("args") or out.get("arguments") or {}
    if not isinstance(inp, dict):
        inp = {}
    thought = str(out.get("thought") or out.get("reasoning") or "")[:300]
    return tool, inp, thought


def _collect_finish(out, valid_ids):
    """Extract finish payload, keeping only grounded node ids."""
    findings = []
    for f in (out.get("findings") or [])[:config.AGENT_MAX_FINDINGS]:
        if not isinstance(f, dict):
            continue
        obs = str(f.get("observation") or "").strip()
        ids = [i for i in (f.get("node_ids") or []) if i in valid_ids]
        if obs:
            findings.append({"observation": obs[:300], "node_ids": ids[:5]})
    extra = [i for i in (out.get("extra_node_ids") or []) if i in valid_ids]
    for f in findings:
        extra.extend(f.get("node_ids") or [])
    extra = list(dict.fromkeys(extra))[:config.AGENT_MAX_FINDINGS]
    summary = str(out.get("summary") or "")[:500]
    thought = str(out.get("thought") or out.get("reasoning") or "")[:300]
    if thought and not summary:
        summary = thought
    return findings, extra, summary


def _deterministic_preflight(kg, query, scan_ctx, integration_plan, survivors, on_step=None):
    """Always-run grounded tool sequence — guarantees the agent stage does real work even
    when the LLM ReAct loop fails to emit valid tool JSON."""
    steps = []
    valid_ids = set()
    pri = (integration_plan or {}).get("integrations") or []
    plan = [
        ("schema", {}, "Inspect graph shape (node types, streams)."),
        ("evidence_timeline", {}, "Order survivor records chronologically."),
    ]
    for p in pri[:2]:
        plan.append((
            "integration_overview",
            {"integration": p["integration"]},
            f"Count scoped records in {p['integration']}.",
        ))
        plan.append((
            "search_integration",
            {"query": query, "integration": p["integration"]},
            f"Semantic search within {p['integration']}.",
        ))
    plan.append(("aggregate_events", {"query": query}, "Re-count scoped telemetry."))
    # open the top survivor if we haven't found new ids yet
    top_surv = (survivors or [{}])[0].get("id") if survivors else None
    if top_surv and top_surv in kg.nodes:
        plan.append(("get_node", {"id": top_surv}, "Open strongest survivor record."))

    for tool, inp, thought in plan[:config.AGENT_MIN_STEPS + 2]:
        obs, seen = _run_tool(kg, tool, inp, {}, scan_ctx)
        valid_ids |= seen
        step = {"tool": tool, "input": inp, "thought": thought, "observation": obs,
                "preflight": True}
        steps.append(step)
        if on_step:
            try:
                on_step(step)
            except Exception:
                pass
    return steps, valid_ids


def _append_step(steps, valid_ids, tool, inp, thought, obs, seen, transcript, on_step=None):
    valid_ids |= seen
    step = {"tool": tool, "input": inp or {}, "thought": thought, "observation": obs}
    steps.append(step)
    if on_step:
        try:
            on_step(step)
        except Exception:
            pass
    if transcript is not None:
        obs_str = json.dumps(obs, default=str)[:1400]
        transcript.append(json.dumps({"tool": tool, "input": inp or {}}, default=str))
        transcript.append(f"OBSERVATION: {obs_str}")
    return step


def _brief_nodes(kg, items):
    out = []
    for it in items:
        nid = it.get("id") if isinstance(it, dict) else it
        n = kg.get(nid) or {}
        out.append({"id": nid, "label": kg.label(nid),
                    "type": n.get("node_type"), "integration": n.get("integration"),
                    "stream": n.get("stream"), "score": it.get("score")})
    return out


def _run_tool(kg, tool, inp, query_emb_cache, scan_ctx=None):
    """Execute one read-only tool. Returns (observation_dict, valid_ids_seen)."""
    inp = inp or {}
    scan_ctx = scan_ctx or {}
    try:
        # ── Evidence Analyst belt (Phase 2): receipt-carrying DB aggregates. Filters are
        #    validated; a bad input becomes an error OBSERVATION (loop continues, never dies).
        if tool in ("count_events", "breakdown_events", "sample_events", "timeline_density", "classify_events"):
            from . import evidence_tools as _et
            filters = inp.get("filters") if isinstance(inp.get("filters"), dict) else {
                k: v for k, v in inp.items() if k in (
                    "integrations", "streams", "pairs", "text", "time_from", "time_to", "ids")}
            if not isinstance(filters.get("pairs", {}), dict):
                filters.pop("pairs", None)
            try:
                if tool == "count_events":
                    r = _et.count(filters)
                elif tool == "breakdown_events":
                    r = _et.breakdown(filters, by=str(inp.get("by") or "event_name"),
                                      top_n=inp.get("top_n"))
                elif tool == "sample_events":
                    r = _et.sample(filters, n=inp.get("n"))
                elif tool == "classify_events":
                    r = _et.classify_events(filters, intent=inp.get("intent"))
                else:
                    r = _et.timeline_density(filters, bucket=str(inp.get("bucket") or "day"))
            except Exception as e:
                return ({"error": f"evidence tool failed: {e}"}, set())
            seen = set()
            for row in (r.get("rows") or []):
                if isinstance(row, dict) and row.get("signal_id"):
                    seen.add(row["signal_id"])
            return (r, seen)
        if tool == "field_index":
            from . import evidence_tools as _et
            idx = _et.field_index()
            integ = inp.get("integration")
            view = {f"{i}/{st}": {d: keys for d, keys in v.items() if d != "keys" and keys}
                    for (i, st), v in idx.items() if (not integ or i == integ)}
            return ({"pairs": view}, set())
        if tool == "schema":
            from collections import Counter
            ntypes = Counter(n.get("node_type") for n in kg.nodes.values())
            etypes = Counter(e.get("edge_type") for e in kg.edges)
            streams = Counter(f"{s.get('integration')}/{s.get('stream')}"
                              for s in kg.signals.values())
            return ({"node_types": dict(ntypes),
                     "edge_types": dict(sorted(etypes.items(), key=lambda x: -x[1])),
                     "top_streams": dict(sorted(streams.items(), key=lambda x: -x[1])[:20])},
                    set())
        if tool == "search":
            q = str(inp.get("query") or "").strip()
            if not q:
                return ({"error": "empty query"}, set())
            res = tools.explore_topic(kg, q, k=config.AGENT_SEARCH_K)
            briefs = _brief_nodes(kg, res)
            return ({"results": briefs}, {b["id"] for b in briefs})
        if tool == "search_integration":
            q = str(inp.get("query") or scan_ctx.get("query") or "").strip()
            ix = str(inp.get("integration") or "").strip().lower()
            if not q or not ix:
                return ({"error": "need query and integration"}, set())
            res = tools.search_integration(kg, q, ix, k=config.AGENT_SEARCH_K)
            briefs = _brief_nodes(kg, res)
            return ({"integration": ix, "results": briefs}, {b["id"] for b in briefs})
        if tool == "integration_overview":
            ix = str(inp.get("integration") or "").strip().lower()
            if not ix:
                return ({"error": "need integration"}, set())
            ov = tools.integration_overview(kg, ix, scan_ctx.get("scope_signal_ids"))
            return (ov, set())
        if tool == "search_facts":
            q = str(inp.get("query") or "").strip()
            if not q:
                return ({"error": "empty query"}, set())
            facts = tools.search_facts(kg, q, k=10)
            ids = {f["id"] for f in facts}
            return ({"entities": facts}, ids)
        if tool == "get_node":
            nid = inp.get("id")
            if nid not in kg.nodes:
                return ({"error": f"unknown id {nid}"}, set())
            return (tools.expand_node(kg, nid), {nid})
        if tool == "neighbors":
            nid = inp.get("id")
            if nid not in kg.nodes:
                return ({"error": f"unknown id {nid}"}, set())
            nb = tools.neighbors(kg, nid, edge_type=inp.get("edge_type"), limit=15)
            return ({"neighbors": nb}, {nid} | {x["id"] for x in nb})
        if tool == "compare":
            a, b = inp.get("a"), inp.get("b")
            if a not in kg.nodes or b not in kg.nodes:
                return ({"error": "unknown id(s)"}, set())
            shared = tools.compare(kg, a, b)
            return ({"shared": shared}, {a, b} | {x["id"] for x in shared})
        if tool == "find_path":
            a, b = inp.get("from"), inp.get("to")
            if a not in kg.nodes or b not in kg.nodes:
                return ({"error": "unknown id(s)"}, set())
            p = tools.find_path(kg, a, b)
            if not p:
                return ({"path": None, "note": "no path within reach"}, {a, b})
            hop_ids = set()
            for h in p["hops"]:
                hop_ids.add(h["from"])
                hop_ids.add(h["to"])
            return ({"hops": [{"from_label": h["from_label"], "edge": h["edge"],
                               "to_label": h["to_label"]} for h in p["hops"]]},
                    {a, b} | hop_ids)
        if tool == "evidence_timeline":
            ids = list(dict.fromkeys(
                (scan_ctx.get("survivor_ids") or [])[:20]
            ))
            rows = tools.timeline(kg, ids, limit=20)
            seen = {r["id"] for r in rows}
            return ({"events": rows}, seen)
        if tool == "aggregate_events":
            from .. import embedder
            q = str(inp.get("query") or scan_ctx.get("query") or "").strip()
            qv = query_emb_cache.get(q)
            if qv is None:
                qv = embedder.embed([q])[0] if q else scan_ctx.get("query_emb")
                if q:
                    query_emb_cache[q] = qv
            res = events_mod.scan(
                kg, qv, focus_terms=scan_ctx.get("focus_terms"),
                query_text=q or scan_ctx.get("query"),
                survivor_ids=scan_ctx.get("survivor_ids"),
                sub_questions=scan_ctx.get("sub_questions"),
                priority_integrations=scan_ctx.get("priority_integrations"),
            )
            if not res:
                return ({"note": "no telemetry matched this investigation scope"}, set())
            ids = {s["id"] for s in res.get("sample_failures", [])}
            compact = {
                "total_events": res["total_events"], "distinct_actors": res["distinct_actors"],
                "failure_events": res["failure_events"], "success_events": res["success_events"],
                "failure_actor_count": res["failure_actor_count"],
                "version_breakdown": res["version_breakdown"][:4],
                "top_errors": res["top_errors"][:3],
                "by_source": res.get("by_source", [])[:4],
                "sample_failure_ids": list(ids),
            }
            return (compact, ids)
        return ({"error": f"unknown tool {tool}"}, set())
    except Exception as e:  # a tool failing must never crash the investigation
        return ({"error": f"tool error: {str(e)[:120]}"}, set())


def explore(kg, query, primary_hypothesis="", survivors=None, event_scan=None,
            scope=None, integration_plan=None, on_step=None):
    """Run the bounded read-only exploration loop. Returns a dict:
    {steps, findings, extra_node_ids, summary}. Never raises (degrades to empty)."""
    empty = {"steps": [], "findings": [], "extra_node_ids": [], "summary": ""}
    if not config.READ_AGENT:
        return empty

    plan = integration_plan or {}
    pri = plan.get("integrations") or []
    sc = scope or {}
    focus = []
    if sc.get("topics"):
        focus.extend(t.get("label", "") for t in sc["topics"])
    if sc.get("anchors", {}).get("entities"):
        focus.extend(a.get("label", "") for a in sc["anchors"]["entities"][:8])

    scan_ctx = {
        "query": query,
        "query_emb": sc.get("query_emb"),
        "survivor_ids": [s["id"] for s in (survivors or [])],
        "focus_terms": focus or [kg.label(s["id"]) for s in (survivors or [])[:8]],
        "sub_questions": sc.get("sub_questions") or [],
        "named_integration": sc.get("named_integration"),
        "scope_signal_ids": sc.get("scope_signal_ids"),
        "priority_integrations": [p["integration"] for p in pri[:5]],
    }

    steps = []
    valid_ids = set()
    query_emb_cache = {}

    # ── Phase 1: deterministic preflight (always runs — no LLM required) ──
    if config.AGENT_PREFLIGHT:
        pre_steps, pre_ids = _deterministic_preflight(
            kg, query, scan_ctx, plan, survivors, on_step=on_step)
        steps.extend(pre_steps)
        valid_ids |= pre_ids

    # If no API keys, return preflight results as the agent output
    if not llm.have_keys():
        summary = _preflight_summary(steps, event_scan)
        extra = _extra_from_steps(steps, valid_ids, survivors)
        return {"steps": steps, "findings": [], "extra_node_ids": extra, "summary": summary}

    plan_hint = ""
    if pri:
        plan_hint = " Top integrations: " + ", ".join(p["integration"] for p in pri[:5]) + "."
    surv_lines = "\n".join(f"  - {kg.label(s['id'])}" for s in (survivors or [])[:8]) or "  (none)"
    ev_line = ""
    if event_scan:
        ev_line = (f"\nTelemetry so far: {event_scan['total_events']} events, "
                   f"{event_scan['failure_events']} failed across "
                   f"{event_scan['failure_actor_count']} users.")

    context = (
        f"QUESTION: {query}\n"
        f"WORKING HYPOTHESIS: {primary_hypothesis or '(none yet)'}\n"
        f"EVIDENCE FOUND SO FAR (sample):\n{surv_lines}{ev_line}\n"
        f"{plan_hint}\n\n"
        f"Preflight tools already ran ({len(steps)} calls). Continue exploring — "
        f"open promising node ids, trace paths, compare records. "
        f"Reply with ONE JSON object: {{\"thought\":\"...\", \"tool\":\"...\", \"input\":{{...}}}}")
    transcript = [context]
    for s in steps[-4:]:
        transcript.append(f"PRIOR: {s['tool']} → {json.dumps(s.get('observation'), default=str)[:400]}")

    system = _system_prompt(plan)
    result = {"steps": steps, "findings": [], "extra_node_ids": [], "summary": ""}
    llm_failures = 0

    # ── Phase 2: LLM ReAct (optional extra depth) ──
    llm_budget = max(0, config.AGENT_MAX_STEPS - len(steps))
    call_cache = {}
    for step_i in range(llm_budget + 1):
        force_finish = step_i == llm_budget
        prompt = "\n\n".join(transcript)
        if force_finish:
            prompt += ("\n\nYou have used all your tool calls. Reply with ONLY "
                       '{"tool":"finish","findings":[...],"extra_node_ids":[...],"summary":"..."}')
        out = llm.complete_safe(prompt, model=config.AGENT_MODEL, system=system,
                                json_mode=True, max_tokens=700, default=None)
        if not isinstance(out, dict):
            llm_failures += 1
            if llm_failures >= 2 or force_finish:
                break
            transcript.append("SYSTEM: Your last reply was not valid JSON. "
                              "Reply with ONLY one JSON object with tool and input keys.")
            continue

        tool, inp, thought = _normalize_action(out)
        can_finish = len(steps) >= config.AGENT_MIN_STEPS or force_finish

        if tool == "finish" and can_finish:
            findings, extra, summary = _collect_finish(out, valid_ids)
            if not extra:
                extra = _extra_from_steps(steps, valid_ids, survivors)
            if not summary:
                summary = _preflight_summary(steps, event_scan)
            result["findings"] = findings
            result["extra_node_ids"] = extra
            result["summary"] = summary
            break

        if not tool or tool == "finish":
            if force_finish:
                result["extra_node_ids"] = _extra_from_steps(steps, valid_ids, survivors)
                result["summary"] = _preflight_summary(steps, event_scan)
                break
            transcript.append(
                "SYSTEM: Missing or invalid 'tool' field. Use one of: search_integration, "
                "get_node, neighbors, find_path, compare, aggregate_events, finish.")
            continue

        sig = json.dumps([tool, inp], sort_keys=True, default=str)
        key = (tool, sig)
        if key in call_cache and not force_finish:
            obs, seen = call_cache[key]
            _append_step(steps, valid_ids, tool, inp, thought, obs, seen, transcript, on_step)
            transcript.append(
                f"SYSTEM: '{tool}' with this exact input already ran earlier — its result is a "
                "pure read of the same evidence and is REUSED above (nothing new). Do NOT call "
                "it again with the same input; explore elsewhere or finish.")
            result["steps"] = steps
            continue
        obs, seen = _run_tool(kg, tool, inp, query_emb_cache, scan_ctx)
        call_cache[key] = (obs, seen)
        _append_step(steps, valid_ids, tool, inp, thought, obs, seen, transcript, on_step)
        result["steps"] = steps

    if not result.get("summary"):
        result["extra_node_ids"] = _extra_from_steps(steps, valid_ids, survivors)
        result["summary"] = _preflight_summary(steps, event_scan)

    result["steps"] = steps
    return result


def _extra_from_steps(steps, valid_ids, survivors):
    """Pick new node ids from tool results not already in survivors."""
    surv = {s["id"] for s in (survivors or [])}
    picked = []
    for s in steps:
        obs = s.get("observation") or {}
        if s["tool"] == "search_integration" or s["tool"] == "search":
            for r in obs.get("results") or []:
                nid = r.get("id")
                if nid and nid in valid_ids and nid not in surv and nid not in picked:
                    picked.append(nid)
        elif s["tool"] == "get_node" and obs.get("id"):
            nid = obs["id"]
            if nid not in surv and nid not in picked:
                picked.append(nid)
    return picked[:config.AGENT_MAX_FINDINGS]


def _preflight_summary(steps, event_scan):
    parts = [f"Ran {len(steps)} grounded tool call(s)."]
    searches = [s for s in steps if s["tool"] in ("search_integration", "search")]
    if searches:
        total = sum(len((s.get("observation") or {}).get("results") or []) for s in searches)
        parts.append(f"Found {total} candidate record(s) across priority integrations.")
    ev = next((s for s in steps if s["tool"] == "aggregate_events"), None)
    if ev:
        o = ev.get("observation") or {}
        if o.get("total_events"):
            parts.append(f"Telemetry: {o['total_events']} events, "
                         f"{o.get('failure_events', 0)} failed, "
                         f"{o.get('failure_actor_count', 0)} users affected.")
    elif event_scan:
        parts.append(f"Telemetry: {event_scan['total_events']} events, "
                     f"{event_scan['failure_events']} failed.")
    return " ".join(parts)


if __name__ == "__main__":
    from . import graph, scope as scope_mod, integration_plan as ip_mod
    kg = graph.load()
    subs = ["What recent deploy touched checkout?", "What is the error signature?"]
    sc = scope_mod.scope(kg, "why are checkouts dropping?", subs)
    sc["sub_questions"] = subs
    plan = ip_mod.plan_integrations(kg, "why are checkouts dropping?", sc["query_emb"], sc, subs)
    res = explore(kg, "why are checkouts dropping?",
                  primary_hypothesis="The v2.2.1V release broke promo-code validation.",
                  scope=sc, integration_plan=plan,
                  on_step=lambda s: print(f"  → {s['tool']}({s['input']})"))
    print("\nSUMMARY:", res["summary"])
    print("\nFINDINGS:")
    for f in res["findings"]:
        print("  •", f["observation"], "  ids:", f["node_ids"])
