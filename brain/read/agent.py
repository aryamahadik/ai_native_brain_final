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


_SYSTEM = (
    "You are an autonomous data investigator with READ-ONLY access to a company knowledge "
    "graph built from 18 SaaS tools. Your job: dig for GROUNDED evidence that confirms or "
    "challenges the working hypothesis for the user's question, and surface anything the "
    "first pass may have missed (especially concrete numbers, affected users, error "
    "signatures, and the change that triggered it).\n\n"
    "You work in a loop. Each turn reply with ONLY JSON for ONE action:\n"
    "  {\"thought\": \"<why>\", \"tool\": \"search\", \"input\": {\"query\": \"...\"}}\n"
    "Available tools:\n"
    "  • schema {}                         → node types, edge types, integrations/streams "
    "(understand how the data + edges are shaped).\n"
    "  • search {\"query\": \"...\"}          → records most similar in MEANING to the query "
    "(returns ids + labels you can open).\n"
    "  • get_node {\"id\": \"...\"}           → full text, facts, structured fields of one node.\n"
    "  • neighbors {\"id\": \"...\"}          → what a node is connected to and by which edge.\n"
    "  • find_path {\"from\": \"id\", \"to\": \"id\"} → the evidence chain linking two nodes.\n"
    "  • aggregate_events {\"query\": \"...\"} → counts of real telemetry events matching the "
    "query: how many users, success vs failure, per-version split.\n"
    "  • finish {\"findings\": [{\"observation\": \"...\", \"node_ids\": [\"id\", ...]}], "
    "\"extra_node_ids\": [\"id\", ...], \"summary\": \"<2-3 sentences>\"}\n\n"
    "RULES: Use ONLY ids returned by the tools — never invent an id. Prefer concrete, "
    "quantified findings. When you have enough, call finish. You have at most "
    f"{config.AGENT_MAX_STEPS} tool calls before you MUST finish. Every observation must be "
    "backed by a real node id or an aggregate count — do not speculate."
)


def _brief_nodes(kg, items):
    out = []
    for it in items:
        nid = it.get("id") if isinstance(it, dict) else it
        n = kg.get(nid) or {}
        out.append({"id": nid, "label": kg.label(nid),
                    "type": n.get("node_type"), "integration": n.get("integration"),
                    "stream": n.get("stream")})
    return out


def _run_tool(kg, tool, inp, query_emb_cache):
    """Execute one read-only tool. Returns (observation_dict, valid_ids_seen)."""
    inp = inp or {}
    try:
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
        if tool == "find_path":
            a, b = inp.get("from"), inp.get("to")
            if a not in kg.nodes or b not in kg.nodes:
                return ({"error": "unknown id(s)"}, set())
            p = tools.find_path(kg, a, b)
            if not p:
                return ({"path": None, "note": "no path within reach"}, {a, b})
            return ({"hops": [{"from_label": h["from_label"], "edge": h["edge"],
                               "to_label": h["to_label"]} for h in p["hops"]]}, {a, b})
        if tool == "aggregate_events":
            from .. import embedder
            q = str(inp.get("query") or "").strip()
            qv = query_emb_cache.get(q)
            if qv is None:
                qv = embedder.embed([q])[0] if q else None
                query_emb_cache[q] = qv
            res = events_mod.scan(kg, qv)
            if not res:
                return ({"note": "no relevant telemetry for that query"}, set())
            ids = {s["id"] for s in res.get("sample_failures", [])}
            compact = {
                "total_events": res["total_events"], "distinct_actors": res["distinct_actors"],
                "failure_events": res["failure_events"], "success_events": res["success_events"],
                "failure_actor_count": res["failure_actor_count"],
                "version_breakdown": res["version_breakdown"][:4],
                "top_errors": res["top_errors"][:3],
                "sample_failure_ids": list(ids),
            }
            return (compact, ids)
        return ({"error": f"unknown tool {tool}"}, set())
    except Exception as e:  # a tool failing must never crash the investigation
        return ({"error": f"tool error: {str(e)[:120]}"}, set())


def explore(kg, query, primary_hypothesis="", survivors=None, event_scan=None,
            on_step=None):
    """Run the bounded read-only exploration loop. Returns a dict:
    {steps, findings, extra_node_ids, summary}. Never raises (degrades to empty)."""
    if not config.READ_AGENT or not llm.have_keys():
        return {"steps": [], "findings": [], "extra_node_ids": [], "summary": ""}

    surv_lines = "\n".join(f"  - {kg.label(s['id'])}" for s in (survivors or [])[:8]) or "  (none)"
    ev_line = ""
    if event_scan:
        ev_line = (f"\nTelemetry so far: {event_scan['total_events']} events, "
                   f"{event_scan['failure_events']} failed across "
                   f"{event_scan['failure_actor_count']} users.")
    context = (
        f"QUESTION: {query}\n"
        f"WORKING HYPOTHESIS: {primary_hypothesis or '(none yet)'}\n"
        f"EVIDENCE FOUND SO FAR (sample):\n{surv_lines}{ev_line}\n\n"
        f"Explore the graph to confirm/challenge this and find concrete numbers + affected "
        f"users. Begin. Reply with ONE JSON action.")

    transcript = [context]
    steps = []
    valid_ids = set()
    query_emb_cache = {}
    result = {"steps": steps, "findings": [], "extra_node_ids": [], "summary": ""}

    for step_i in range(config.AGENT_MAX_STEPS + 1):
        force_finish = step_i == config.AGENT_MAX_STEPS
        prompt = "\n\n".join(transcript)
        if force_finish:
            prompt += ("\n\nYou have used all your tool calls. Reply now with ONLY a "
                       "`finish` action summarizing what you grounded.")
        out = llm.complete_safe(prompt, model=config.AGENT_MODEL, system=_SYSTEM,
                                json_mode=True, max_tokens=700, default=None)
        if not isinstance(out, dict):
            break
        tool = str(out.get("tool") or "").strip()
        thought = str(out.get("thought") or "")[:300]

        if tool == "finish" or force_finish or not tool:
            findings = []
            for f in (out.get("findings") or [])[:config.AGENT_MAX_FINDINGS]:
                if not isinstance(f, dict):
                    continue
                obs = str(f.get("observation") or "").strip()
                ids = [i for i in (f.get("node_ids") or []) if i in valid_ids]
                if obs:
                    findings.append({"observation": obs[:300], "node_ids": ids[:5]})
            extra = [i for i in (out.get("extra_node_ids") or []) if i in valid_ids]
            result["findings"] = findings
            result["extra_node_ids"] = list(dict.fromkeys(extra))[:config.AGENT_MAX_FINDINGS]
            result["summary"] = str(out.get("summary") or "")[:500]
            if thought and not result["summary"]:
                result["summary"] = thought
            break

        obs, seen = _run_tool(kg, tool, out.get("input"), query_emb_cache)
        valid_ids |= seen
        step = {"tool": tool, "input": out.get("input") or {}, "thought": thought,
                "observation": obs}
        steps.append(step)
        if on_step:
            try:
                on_step(step)
            except Exception:
                pass
        # feed the observation back (truncated so the context stays bounded)
        obs_str = json.dumps(obs, default=str)[:1400]
        transcript.append(json.dumps({"tool": tool, "input": out.get("input")}, default=str))
        transcript.append(f"OBSERVATION: {obs_str}")

    return result


if __name__ == "__main__":
    from . import graph
    kg = graph.load()
    res = explore(kg, "why are checkouts dropping?",
                  primary_hypothesis="The v2.2.1V release broke promo-code validation.",
                  on_step=lambda s: print(f"  → {s['tool']}({s['input']})"))
    print("\nSUMMARY:", res["summary"])
    print("\nFINDINGS:")
    for f in res["findings"]:
        print("  •", f["observation"], "  ids:", f["node_ids"])
    print("\nEXTRA NODES:", res["extra_node_ids"])
