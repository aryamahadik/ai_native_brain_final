"""The Investigator orchestrator — wires R0→R11 and STREAMS every stage live.

Run a query end to end over atmos_kg (PURE READ — nothing is written to the graph) and
emit one newline-delimited JSON event per stage (the server wraps these as SSE so the
frontend renders a live, expandable timeline with grounded chain-of-thought interludes).

  python3 -m brain.read.investigate_all "why are checkouts dropping?"          # NDJSON stream
  python3 -m brain.read.investigate_all --pretty "why are checkouts dropping?" # human view

Routes per query (P7): chat → direct reply · lookup → light semantic retrieval ·
investigation → the full Recall→Jury→Reason path. The final event carries the whole case
file (root cause + clickable evidence chain + ruled-out + confidence + missing data).
"""
import argparse
import json
import sys
import time

from .. import config
from . import (router, decompose, scope as scope_mod, ppr, score, jury,
               reduce as reduce_mod, bound as bound_mod, investigate as inv,
               debate as debate_mod, synthesize as synth, graph as graph_mod, llm,
               events as events_mod, agent as agent_mod, digest as digest_mod,
               think as think_mod, detective as detective_mod, viz as viz_mod,
               integration_plan as ip_mod, coverage as coverage_mod, invariants,
               schema_card as schema_mod, traversal_program as tprog_mod,
               program_exec as pexec_mod, ccb as ccb_mod, reconcile as reconcile_mod)

FRONTIER_MIN_SURVIVORS = 8   # only spend a 2nd PPR wave if the first recall came up thin


class Emitter:
    """Streams NDJSON stage events to stdout and accumulates them for the return value."""

    def __init__(self, stream=True):
        self.events = []
        self.stream = stream
        self.t0 = time.time()

    def stage(self, stage, title, icon, status="done", cot="", detail=None, **extra):
        ev = {"type": "stage", "stage": stage, "title": title, "icon": icon,
              "status": status, "cot": cot, "detail": detail or {},
              "t": round(time.time() - self.t0, 2), **extra}
        self._send(ev)
        return ev

    def progress(self, stage, done, total):
        self._send({"type": "progress", "stage": stage, "done": done, "total": total,
                    "t": round(time.time() - self.t0, 2)})

    def note(self, text):
        self._send({"type": "note", "text": text, "t": round(time.time() - self.t0, 2)})

    def reasoning(self, stage, delta, kind="thinking"):
        """Stream a chunk of the model's LIVE chain-of-thought for `stage` to the frontend."""
        self._send({"type": "reasoning", "stage": stage, "kind": kind, "delta": delta,
                    "t": round(time.time() - self.t0, 2)})

    def final(self, result):
        self._send({"type": "final", "result": result,
                    "t": round(time.time() - self.t0, 2)})

    def answer_ready(self, result):
        """Answer is written — stream it before viz panels so the UI can typewrite first."""
        self._send({"type": "answer_ready", "result": result,
                    "t": round(time.time() - self.t0, 2)})

    def _send(self, ev):
        self.events.append(ev)
        if self.stream:
            sys.stdout.write(json.dumps(ev, default=str) + "\n")
            sys.stdout.flush()


def _brief(kg, nid):
    return kg.node_brief(nid)


def _merge_agent_facts(kg, pack, agent_out):
    """Add the agent's grounded discoveries to the evidence pack as new F-facts so R10
    synthesis can cite them. Each is a REAL node → its text is the NLI premise (the R11
    gate still applies), so this enriches without bypassing any grounding check."""
    existing = set(pack["ref_to_id"].values())
    next_i = len(pack["facts"]) + 1
    to_add = list(agent_out.get("extra_node_ids") or [])
    for f in agent_out.get("findings") or []:
        to_add.extend(f.get("node_ids") or [])
    for nid in dict.fromkeys(to_add):
        if nid in existing or nid not in kg.nodes:
            continue
        ref = f"F{next_i}"
        next_i += 1
        n = kg.get(nid) or {}
        ts = kg.signal_timestamp(nid) if kg.is_signal(nid) else None
        pack["facts"].append({
            "ref": ref, "id": nid,
            "source": f"{n.get('integration') or n.get('node_type')}"
                      f"{('/' + n.get('stream')) if n.get('stream') else ''} (agent-found)",
            "label": kg.label(nid), "quote": "",
            "time": ts.isoformat()[:19] if ts else None, "dup_count": 1,
        })
        pack["ref_to_id"][ref] = nid
        existing.add(nid)


def run(query, context="", stream=True, emit=None):
    """Investigate `query`. Returns the final case-file dict (also streamed via `emit`)."""
    em = emit or Emitter(stream=stream)
    query = (query or "").strip()
    if not query:
        em.final({"answer": "Ask me a question about your data.", "route": "chat"})
        return {"answer": "Ask me a question about your data.", "route": "chat"}

    # ── R0 route (SILENT — routing is a backend decision, not a timeline card) ──
    r = router.route(query, context)

    if r["route"] == "chat":
        # Constrained: greet/help normally AND answer FOLLOW-UPS from the conversation
        # memory (a prior investigation's grounded findings are in `context`), but NEVER
        # fabricate an answer to an off-domain/nonsense question, and NEVER invent a number
        # that isn't in the memory (the last hallucination path).
        chat_sys = (
            "You are Atmosphor, an AI investigator that answers ONLY from the user's connected "
            "data across 18 SaaS tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, "
            "Teams, Notion, Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, "
            "Datadog, Sentry).\n"
            "MEMORY: the RECENT CONVERSATION below is your memory of this thread — including any "
            "PRIOR INVESTIGATION's grounded findings (root cause, the measured telemetry numbers, "
            "the per-stage summaries). When the user asks a FOLLOW-UP about what was already found "
            "('how many users were affected', 'who', 'what was the error', 'recap', 'tell me more', "
            "'what did you find'), ANSWER DIRECTLY FROM THAT MEMORY and reuse its EXACT numbers — "
            "e.g. if the prior investigation said 164 distinct users were affected, answer 164. "
            "Do NOT invent a different number, and do NOT claim you lack access to previous "
            "messages — the whole thread is right here.\n"
            "If the user greets you or asks what you can do (or 'what data do you have'), reply "
            "briefly and helpfully: you investigate questions across their connected tools — code "
            "(GitHub/GitLab), tickets (Jira/Linear/Zendesk/Intercom), payments (Stripe), product "
            "analytics (Amplitude/Mixpanel/PostHog), monitoring (Sentry/Datadog), docs, and chat "
            "— and can trace why something is happening, who's affected, and what changed.\n"
            "If a FOLLOW-UP is ambiguous or the memory does not actually contain the answer, ask one "
            "short clarifying question or say what you'd need to investigate next — do NOT guess a "
            "number or fact that isn't in the memory.\n"
            "If they ask about ANYTHING not in your connected data or this conversation — general "
            "knowledge, invented/unknown terms, out-of-scope domains (payroll, taxes, HR, weather, "
            "world facts) — DO NOT invent an answer; say you can only investigate their connected "
            "tools and invite a question about that data. Never speculate about, estimate, or "
            "fabricate anything not present in the data or memory.")
        ctx_block = f"RECENT CONVERSATION (your memory):\n{context}\n\n" if context else ""
        ans = llm.complete_safe(f"{ctx_block}Latest message: {query}",
                                model=config.SYNTH_MODEL, system=chat_sys, max_tokens=400,
                                default="I can only investigate your connected tools — ask me why something is happening across them.")
        res = {"route": "chat", "query": query, "answer": ans}
        em.final(res)
        return res

    # the per-stage cross-check ledger (small temp-0 digests; cost principle: COMPACT
    # payloads only — never the full node pile). Fed to R10 synthesis + persisted as memory.
    digests = []

    def dg(stage_name, payload):
        s = digest_mod.summarize(stage_name, payload)
        if s:
            digests.append({"stage": stage_name, "summary": s})
        return s

    # load the KG once (used by lookup + investigation)
    em.stage("load", "Loading the knowledge graph", "database", status="running",
             cot="Reading the graph into memory (signals, entities, topics, edges).")
    kg = graph_mod.load()
    em.stage("load", "Knowledge graph ready", "database", status="done",
             cot=f"{kg.stats['nodes']:,} nodes · {kg.stats['edges']:,} edges in memory.",
             detail=kg.stats)

    if r["route"] == "lookup":
        return _lookup(kg, query, em, context)

    # ════════════ INVESTIGATION (the full RJR path) ════════════
    # R1 decompose
    subs = decompose.decompose(query, context)
    em.stage("decompose", "Breaking down the question", "split", cot=(
        f"A good analyst attacks this from several angles — I split it into "
        f"{len(subs)} sub-questions."),
        detail={"sub_questions": subs},
        summary=dg("decompose", {"sub_questions": subs}))

    # R0.5 opening CHAIN OF THOUGHT — after decompose so angles are known
    opening_cot = ""
    if config.READ_THINK:
        em.stage("think", "Thinking", "brain", status="running",
                 cot="Thinking through how to investigate this…")
        opening_cot = think_mod.think(query, context, sub_questions=subs)
        em.stage("think", "Thinking", "brain", status="done",
                 cot=opening_cot or "Let me work through this across the connected tools.")

    # R2/R3 scope + anchors
    sc = scope_mod.scope(kg, query, subs)
    sc["sub_questions"] = subs
    int_plan = ip_mod.plan_integrations(kg, query, sc["query_emb"], sc, subs)
    topic_labels = [t["label"] for t in sc["topics"]]
    anchor_labels = [a["label"] for a in sc["anchors"]["entities"]]
    plan_cot = ip_mod.format_plan_cot(int_plan)
    em.stage("scope", "Picking the relevant topics", "target", cot=(
        f"Entered {len(sc['topics'])} topic(s) — best match “{topic_labels[0] if topic_labels else '—'}”. "
        f"{len(sc['scope_signal_ids'])} records are in scope. {plan_cot}"),
        detail={"topics": sc["topics"],
                "anchors": {"entities": sc["anchors"]["entities"][:8],
                            "signals": sc["anchors"]["signals"][:5]},
                "scope_size": len(sc["scope_signal_ids"]),
                "integration_plan": int_plan},
        summary=dg("scope", {"topics": topic_labels, "anchor_entities": anchor_labels[:8],
                             "scope_size": len(sc["scope_signal_ids"]),
                             "named_integration": sc.get("named_integration"),
                             "search_priority": [p["integration"] for p in int_plan.get("integrations", [])[:5]]}))

    # ── Phase 2 (V2): AI PLANS the path → firewall VERIFIES → ML EXECUTES it ───────────
    # The planner compiles a TYPED program against the grounded menu (it can only NAME
    # umbrellas/entities/edges/fields that exist); the firewall drops/rewrites anything the KG
    # lacks; the executor runs deterministic typed primitives — ZERO LLM in node selection. Its
    # signals UNION into the R4 candidate pool (a strict superset; the gates still decide). The
    # field-predicate clause is the Stripe-$/version reach the Phase-1 lenses can't do. Flag-off
    # → none of this runs and node_ids is byte-identical to today.
    program, program_ids, prog_report = None, set(), None
    if config.TRAVERSAL_V2 and config.TRAVERSAL_PROGRAM:
        menu = schema_mod.build_menu(kg, sc["query_emb"])
        program, prog_report = tprog_mod.compile_program(kg, query, menu, subs)
        invariants.assert_program_grounded(program, menu)
        entry = program.get("entry") or {}
        clz = program.get("clauses") or []
        piv = ", ".join((entry.get("entity_pivots") or [])[:4]) or "—"
        em.stage("traversal_plan", "Planning the traversal path", "map", cot=(
            f"The planner chose an entry — umbrella “{entry.get('umbrella') or '—'}”, pivots on "
            f"{piv} — and {len(clz)} typed step(s) to walk. It names WHERE to look; the ML "
            f"executor does the walking, so nothing is invented."),
            detail={"intent": program.get("intent"), "entry": entry, "clauses": clz,
                    "source": (prog_report or {}).get("source")})
        program_ids, exec_stats = pexec_mod.execute(kg, program, sc["query_emb"])
        invariants.assert_nodes_exist(program_ids, kg)
        drops = sum(len((prog_report or {}).get(k) or []) for k in
                    ("dropped_clauses", "dropped_fields", "dropped_integrations", "rewrote_via"))
        em.stage("verify", "Verifying the plan against the graph", "shield-check", cot=(
            f"Firewall check — every step must use a real edge·field·integration. "
            f"{drops} ungrounded part(s) dropped or rewritten; the surviving step(s) gathered "
            f"{len(program_ids)} record(s) deterministically (no LLM picked any node)."),
            detail={"exec_stats": exec_stats, "firewall": prog_report, "gathered": len(program_ids)})

    # R3.5 preliminary hypotheses (stance targets for the jury)
    hyps = scope_mod.prelim_hypotheses(query, subs, topic_labels, anchor_labels)
    em.stage("hypotheses_prelim", "Forming candidate explanations", "lightbulb", cot=(
        f"Before looking closely, I have {len(hyps)} competing theories to test."),
        detail={"hypotheses": hyps})

    # R4 recall — V2: PPR RANKS a WIDE gather (the lens union feeds the candidate pool); it
    # no longer GATES recall. Flag-off → the PPR pool only (today's path, byte-identical).
    pool, per = ppr.ppr_recall(kg, sc)
    node_ids = [nid for nid, _ in pool]
    ppr_n = len(node_ids)
    if config.TRAVERSAL_V2:
        _seen0 = set(node_ids)
        _extra = (sc.get("recall_universe") or set()) | program_ids
        node_ids = node_ids + [s for s in _extra
                               if s not in _seen0 and kg.is_signal(s)]
    if config.TRAVERSAL_V2:
        em.stage("recall", "Gathering connected evidence (wide)", "network", cot=(
            f"Gathered {len(node_ids)} candidate records: {ppr_n} via Personalized PageRank, "
            f"plus the wide multi-lens recall (entity · text · integration · time) and "
            f"{len(program_ids)} from the planned traversal (typed steps + field reads) — so no "
            f"relevant source is missed. PPR now RANKS; the grounding gates still decide who survives."),
            detail={"candidates": len(node_ids), "ppr_candidates": ppr_n,
                    "program_candidates": len(program_ids),
                    "lens_stats": sc.get("lens_stats"), "per_subquestion": per})
    else:
        em.stage("recall", "Recalling connected evidence", "network", cot=(
            f"Personalized PageRank surfaced {len(node_ids)} candidate records connected to the "
            f"anchors — by structure, not yet by meaning."),
            detail={"candidates": len(node_ids), "per_subquestion": per})

    # R5 score (deterministic ML) + jury (LLM swarm) + reduce (code funnel)
    ml = score.score_nodes(query, sc["query_emb"], node_ids, kg)
    # PRE-FILTER (provably loss-free): the reduce gate requires ml_score ≥ floor, so a
    # candidate below the floor can NEVER survive — don't spend jury calls on it.
    jury_ids = ([nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]
                if config.JURY_PREFILTER else list(node_ids))
    # WIDE recall: rank-then-jury — ADD the top-K-by-cosine candidates on top of the
    # floor-clearers (a strict superset; the reduce gate still decides survivors). Flag-off
    # skips this, so jury_ids is identical to today.
    if config.RECALL_WIDE:
        base = set(jury_ids)
        base.update(sorted(node_ids, key=lambda n: -ml.get(n, 0.0))[:config.RECALL_PREFILTER_TOPK])
        jury_ids = [nid for nid in node_ids if nid in base]
    # V2 per-integration QUOTA — guarantee each source a fair seat in the jury pool (anti-
    # monopoly: a flooded telemetry source can't crowd out a thin narrative one). A strict
    # SUPERSET of the prefilter (only ADDS), capped to bound jury cost; the reduce gate still
    # decides survivors. Flag-off → untouched.
    if config.TRAVERSAL_V2:
        jury_ids = coverage_mod.per_integration_quota(
            kg, node_ids, ml, jury_ids,
            config.COVERAGE_PER_INTEGRATION_QUOTA, config.COVERAGE_JURY_POOL_CAP)
    em.stage("score", "Scoring relevance (deterministic)", "ruler", cot=(
        f"A reproducible ML scorer ({score.scorer_kind()}) rated all {len(node_ids)} candidates; "
        f"{len(jury_ids)} clear the relevance floor and go to the jury — the rest can't pass the "
        f"gate, so we don't waste LLM calls on them."),
        detail={"scorer": score.scorer_kind(), "scored": len(ml), "to_jury": len(jury_ids)})

    em.stage("jury", "Convening the node jury", "gavel", status="running", cot=(
        f"{len(jury_ids)} cheap jurors read one record each (×{config.JURY_VOTES} votes, "
        f"temp 0) — categorical stance + a quoted span. Drift-free, grounded."))
    # drop-trace (gap G9, flag-gated): seed prefiltered nodes; reduce records the judged rest.
    drop_trace = {} if config.READ_DROP_TRACE else None
    if drop_trace is not None:
        jset = set(jury_ids)
        for nid in node_ids:
            if nid not in jset:
                drop_trace[nid] = {"recalled": True, "judged": False, "survived": False,
                                   "ml_score": round(ml.get(nid, 0.0), 4), "passed_ml": False,
                                   "stage_dropped": "prefilter_ml"}
    jr = jury.judge(kg, jury_ids, query, hyps,
                    on_progress=lambda d, tot: em.progress("jury", d, tot))
    red = reduce_mod.reduce(jr, ml, kg, hyps, trace=drop_trace)
    st = red["stats"]
    em.stage("jury", "Jury verdict in", "gavel", status="done", cot=(
        f"From {st['judged']} judged: {st['passed_ml']} cleared the ML bar, "
        f"{st['passed_consensus']} won juror consensus → {st['survivors']} distinct grounded "
        f"survivors after dedup. The swarm's job is to DELETE, and it did."),
        detail={"stats": st, "hyp_tally": red["hyp_tally"],
                "drop_trace": ([{"id": k, **v} for k, v in list(drop_trace.items())[:config.DROP_TRACE_MAX_ROWS]]
                               if drop_trace else None),
                "survivors": [{"label": kg.label(s["id"]), "ml": s["ml_score"],
                               "consensus": s["consensus"], "span": s["evidence_span"],
                               "verdict": s.get("verdict", {})} for s in red["survivors"][:20]]},
        summary=dg("jury", {"stats": st,
                            "top_survivors": [kg.label(s["id"]) for s in red["survivors"][:8]]}))

    # R6 frontier — only if recall came up thin. Expansion STAYS WITHIN the entered topics
    # (frontier fidelity) so a thin-telemetry query can't drift into an unrelated narrative
    # and then report it as grounded.
    wave = 1
    # WIDE-recall loosening: expand over the anchor NEIGHBORHOOD (recall_universe) instead of
    # only the entered topics, and run at least one wave even when survivors aren't thin.
    _loosen = config.RECALL_WIDE and config.RECALL_FRONTIER_LOOSEN
    allowed = (sc.get("recall_universe") if _loosen
               else (sc["scope_signal_ids"] if config.FRONTIER_STAY_IN_SCOPE else None))
    seen = set(node_ids)
    while ((len(red["survivors"]) < FRONTIER_MIN_SURVIVORS or (_loosen and wave == 1))
           and wave < config.FRONTIER_WAVES):
        seeds = ppr.frontier(kg, red["survivors"], red["suggest_next"], exclude=seen,
                             allowed_signals=allowed)
        if not seeds:
            break
        new_ranked = ppr.run_ppr(kg, seeds, 80)
        new_ids = [n for n, _ in new_ranked if n not in seen
                   and (kg.is_entity(n) or allowed is None or n in allowed)]
        new_ml = score.score_nodes(query, sc["query_emb"], new_ids, kg)
        ml.update(new_ml)
        if config.JURY_PREFILTER:                # same loss-free prefilter as the main pool
            new_ids = [n for n in new_ids if new_ml.get(n, 0.0) >= config.JURY_SCORE_FLOOR]
        new_ids = new_ids[:80]
        if not new_ids:
            break
        em.stage("frontier", f"Expanding the frontier (wave {wave + 1})", "compass-expand",
                 cot=f"Survivors were thin — following the jurors' in-scope hints to {len(new_ids)} new records.",
                 detail={"new_candidates": len(new_ids)})
        jr2 = jury.judge(kg, new_ids, query, hyps,
                         on_progress=lambda d, tot: em.progress("jury", d, tot))
        red = reduce_mod.reduce(jr + jr2, ml, kg, hyps, trace=drop_trace)
        seen |= set(new_ids)
        node_ids = node_ids + new_ids
        wave += 1

    # ── Coverage ledger (V2) — prove every priority source/entity was reached, or record
    #    the gap EXPLICITLY (never a silent drop). Pure code; the "AI never picks a node" +
    #    coverage invariants are asserted under TEST_MODE (no-op otherwise). ──
    coverage_ledger = None
    if config.TRAVERSAL_V2:
        _surv_ids = [s["id"] for s in red["survivors"]]
        coverage_ledger = coverage_mod.build_ledger(kg, node_ids, _surv_ids, int_plan)
        invariants.assert_ml_only_selection(_surv_ids, node_ids, stage="reduce")
        invariants.assert_coverage(coverage_ledger)
        em.stage("coverage", "Checking source coverage", "list-check", cot=(
            f"Grounded evidence spans {coverage_ledger['diversity']} of "
            f"{coverage_ledger['integrations_total']} connected sources; "
            f"{len(coverage_ledger['gaps'])} priority gap(s) recorded — coverage is MEASURED, "
            f"so nothing relevant is dropped without it being visible."),
            detail=coverage_ledger)

    # ── Honest NO-DATA exit ── If the jury found NO grounded survivors, there is nothing
    # to reason over — say so rather than fabricate a story from an off-topic match (closes
    # the gibberish / off-domain / thin-telemetry fabrication paths).
    if len(red["survivors"]) <= config.NO_EVIDENCE_MAX_SURVIVORS:
        topic_label = sc["topics"][0]["label"] if sc["topics"] else "your data"
        msg = (f"I couldn't find grounded evidence for this in your connected tools. The "
               f"closest area was **{topic_label}**, but no records there actually speak to "
               f"your question — so I won't guess. Try naming a specific tool, metric, or "
               f"time frame, or rephrasing the question.")
        em.stage("no_evidence", "No grounded evidence", "magnifying-glass", cot=(
            "The jury found nothing grounded enough to stand on — the honest answer is "
            "“I don't have evidence for this,” not a fabricated story."),
            detail={"topics": sc["topics"]})
        result = {"route": "investigation", "query": query, "sub_questions": subs,
                  "topics": sc["topics"], "answer": msg, "root_cause": None,
                  "confidence": "none", "evidence_chain": [], "ruled_out": [],
                  "missing_data": "No records in scope contained explanatory evidence.",
                  "counter_evidence": [], "hypotheses": [], "timeline": [],
                  "subgraph": {"nodes": [], "edges": []}, "no_evidence": True,
                  "grounding": {"checked": 0, "entailed": 0, "pass_rate": None},
                  "stats": {"candidates": len(node_ids), "survivors": 0,
                            "judged": red["stats"]["judged"], "scorer": score.scorer_kind()}}
        if coverage_ledger is not None:
            result["coverage"] = coverage_ledger
        if program is not None:
            result["traversal"] = {"program": program, "firewall": prog_report,
                                   "gathered": len(program_ids)}
        em.final(result)
        return result

    # R5.5 EVENT SCAN — telemetry matched to scoped survivors (not global checkout noise).
    event_scan = None
    if config.READ_EVENT_SCAN:
        focus = topic_labels + anchor_labels
        survivor_ids = [s["id"] for s in red["survivors"]]
        priority_ix = [p["integration"] for p in int_plan.get("integrations", [])[:5]]
        event_scan = events_mod.scan(
            kg, sc["query_emb"], focus_terms=focus, query_text=query,
            survivor_ids=survivor_ids, sub_questions=subs,
            priority_integrations=priority_ix,
            anchor_entities=(sc.get("anchors", {}).get("entities")
                             if config.RECALL_EVENT_REANCHOR else None),
            anchor_window=(sc.get("lens_stats", {}).get("time_window")
                           if config.RECALL_EVENT_REANCHOR else None),
        )
        if event_scan:
            es = event_scan
            ver = es["version_breakdown"][0] if es["version_breakdown"] else None
            ver_txt = (f" — {ver['version']} failed {ver['failure_pct']}% of {ver['total']}"
                       if ver else "")
            em.stage("events", "Counting telemetry matched to this investigation", "ruler", cot=(
                f"Beyond the narrative, I counted scoped telemetry tied to the grounded "
                f"evidence: {es['total_events']} relevant events from {es['distinct_actors']} "
                f"distinct users — {es['failure_events']} failed, {es['success_events']} succeeded"
                f"{ver_txt}. That's the measured impact for THIS question, not unrelated metrics."),
                detail=event_scan,
                summary=dg("events", {
                    "total_events": es["total_events"], "distinct_actors": es["distinct_actors"],
                    "failure_events": es["failure_events"], "success_events": es["success_events"],
                    "failure_actor_count": es["failure_actor_count"],
                    "version_breakdown": es["version_breakdown"][:4],
                    "top_errors": es["top_errors"][:3]}))
        else:
            em.stage("events", "Scanning scoped telemetry", "ruler", cot=(
                "No behavioral/payment telemetry matched this investigation's grounded evidence "
                "— skipping unrelated checkout metrics so they don't pollute the answer."),
                detail={"skipped": True, "reason": "no_telemetry_matched_survivors"})

    # R7 bound (PCST)
    bd = bound_mod.bound(kg, red["survivors"])
    em.stage("bound", "Bounding the evidence subgraph", "share-nodes", cot=(
        f"Stitched the survivors into a connected {bd['stats']['nodes']}-node subgraph "
        f"({bd['stats']['steiner_added']} bridging nodes) — a chain I can walk."),
        detail={"stats": bd["stats"]})

    # Completeness critic (Phase 6, flag-gated) — pull grounded evidence for any anchor entity
    # or priority integration with zero survivor coverage; loop-until-dry. Purely additive
    # (each pull goes through the same jury→reduce gate), so it only ever adds grounded records.
    subquestion_gaps = []   # WS9b — captured here, reconciled against the final answer post-synthesis
    if config.READ_CRITIC or (config.TRAVERSAL_V2 and config.ADAPTIVE_REQUERY):
        from . import critic
        crit = critic.fill_gaps(kg, query, red["survivors"], hyps, ml, sc, int_plan,
                                on_round=lambda r: em.progress("critic", r, config.CRITIC_MAX_ROUNDS))
        if crit["added"]:
            red["survivors"] = red["survivors"] + crit["added"]
            red["stats"]["survivors"] = len(red["survivors"])
            bd = bound_mod.bound(kg, red["survivors"])
        subquestion_gaps = crit.get("subquestion_gaps", [])
        subq_open = [g.get("label") for g in subquestion_gaps]
        em.stage("critic", "Re-querying for evidence gaps", "magnifying-glass", cot=(
            f"Checked every angle for grounded coverage over {crit['rounds']} round(s) — "
            f"uncovered anchors/tools AND unanswered sub-questions — and folded "
            f"{len(crit['added'])} more grounded record(s) in. "
            + (f"{len(subq_open)} sub-question(s) still have no grounded evidence — kept honest, "
               "not fabricated." if subq_open else "Every sub-question now has grounded support.")),
            detail={"added": len(crit["added"]), "rounds": crit["rounds"],
                    "gaps_remaining": crit["gaps_remaining"],
                    "subquestion_gaps": crit.get("subquestion_gaps", [])})

    # R8 hypothesize (abductive, Mistral-Medium, reasons from the timeline + telemetry)
    r8 = inv.investigate(kg, query, subs, red, bd, event_scan=event_scan)
    em.stage("hypothesize", "Reasoning over the evidence", "brain", cot=r8["reasoning"], detail={
        "primary": r8["primary"],
        "hypotheses": [{"id": h["id"], "statement": h["statement"],
                        "assessment": h.get("assessment"), "for": h.get("evidence_for", []),
                        "against": h.get("evidence_against", []), "rationale": h.get("rationale", "")}
                       for h in r8["hypotheses"]],
        "timeline": r8["evidence_pack"]["timeline"]},
        summary=dg("hypothesize", {
            "primary": r8["primary"],
            "hypotheses": [{"id": h["id"], "assessment": h.get("assessment"),
                            "statement": h["statement"]} for h in r8["hypotheses"]]}))

    primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]),
                   r8["hypotheses"][0] if r8["hypotheses"] else {"statement": ""})

    # R8.5 AGENT — let a strong model explore the raw graph with read-only tools to verify
    # the hypothesis and surface extra grounded evidence the bounded pipeline missed.
    agent_out = {"steps": [], "findings": [], "extra_node_ids": [], "summary": ""}
    if config.READ_AGENT:
        em.stage("agent", "Exploring the graph with tools", "magnifying-glass",
                 status="running", cot=(
                     "Now I dig like an analyst — searching priority integrations "
                     f"({', '.join(p['integration'] for p in int_plan.get('integrations', [])[:4]) or 'global'}), "
                     "opening records, walking edges, and re-counting scoped telemetry."))
        agent_steps = []
        def _on_agent_step(step):
            agent_steps.append(step)
            em.progress("agent", len(agent_steps), config.AGENT_MAX_STEPS)

        agent_out = agent_mod.explore(
            kg, query, primary_hypothesis=primary.get("statement", ""),
            survivors=red["survivors"], event_scan=event_scan,
            scope=sc, integration_plan=int_plan,
            on_step=_on_agent_step)
        # fold the agent's grounded discoveries into the evidence pack so synthesis can
        # cite them (still NLI-gated downstream — enrich, never fabricate).
        _merge_agent_facts(kg, r8["evidence_pack"], agent_out)
        pre = sum(1 for s in agent_out["steps"] if s.get("preflight"))
        llm_n = len(agent_out["steps"]) - pre
        em.stage("agent", "Graph exploration done", "magnifying-glass", status="done", cot=(
            agent_out.get("summary") or
            f"Ran {len(agent_out['steps'])} tool call(s) ({pre} scoped searches + "
            f"{llm_n} follow-up); folded "
            f"{len(agent_out['extra_node_ids'])} new grounded record(s) into the evidence."),
            detail={"steps": [{"tool": s["tool"], "input": s["input"],
                               "thought": s.get("thought", "")} for s in agent_out["steps"]],
                    "findings": agent_out["findings"], "summary": agent_out["summary"]})

    # Enrich evidence pack with full timeline, graph chains, bound edges (detective dossier)
    detective_mod.enrich_evidence_pack(kg, r8["evidence_pack"], bd, red)

    # R9 debate (PM ⚔ Engineer)
    dbt = debate_mod.debate(query, primary.get("statement", ""), r8["evidence_pack"])
    em.stage("debate", "Pressure-testing the verdict", "scale-balanced", cot=(
        "Weighing impact (PM) against causation-vs-correlation and what data is missing "
        "(Engineer) before I commit."),
        detail={"pm_view": dbt["pm_view"], "eng_view": dbt["eng_view"],
                "counter_evidence": dbt["counter_evidence"], "missing_data": dbt["missing_data"],
                "confidence": dbt["confidence"]},
        summary=dg("debate", {"confidence": dbt["confidence"],
                              "missing_data": dbt["missing_data"],
                              "counter_evidence": dbt["counter_evidence"][:4]}))

    # R8.6 CAUSAL CHAIN (Phase 4) — the ordered, cited cause→effect chain backing the primary
    # hypothesis, assembled from GROUNDED artifacts (ML picks steps), AI-labeled, confidence
    # capped by the firewall. Derived at query time, never stored. Flag-off → not built.
    causal_chain = None
    if config.TRAVERSAL_V2 and config.CAUSAL_CHAIN:
        causal_chain = ccb_mod.build(kg, query, r8["evidence_pack"], bd, red, r8, dbt, event_scan,
                                     query_emb=sc.get("query_emb"))
        if causal_chain:
            cs = causal_chain["stats"]
            cap = causal_chain["confidence"]
            em.stage("causal", "Tracing the causal chain", "sitemap", cot=(
                f"Assembled a {cs['steps']}-step cause→effect chain from grounded edges "
                f"({cs['hard']} asserted · {cs['correlational']} correlational) — every link is "
                f"a real edge with its source. Causal confidence capped at {cap.upper()} "
                f"(a chain of correlations isn't proof); "
                f"{len(causal_chain['counter_evidence'])} counter-point(s) kept in view."),
                detail=causal_chain,
                summary=dg("causal", {"steps": cs["steps"], "hard": cs["hard"],
                                      "confidence": cap}))

    # R10/R11 synthesize + NLI gate — full detective dossier → NVIDIA Nemotron (deep reasoning)
    # Stream the model's LIVE thinking to the card (buffered to ~FLUSH_CHARS so SSE isn't flooded).
    _rbuf = []
    def _emit_reason(d):
        _rbuf.append(d)
        if sum(len(x) for x in _rbuf) >= config.REASONING_FLUSH_CHARS:
            em.reasoning("synthesize", "".join(_rbuf))
            _rbuf.clear()
    _on_reason = _emit_reason if config.STREAM_REASONING else None
    case = synth.synthesize(kg, query, r8, dbt, stage_digests=digests,
                              bound=bd, agent_out=agent_out, on_reasoning=_on_reason)
    if _rbuf:
        em.reasoning("synthesize", "".join(_rbuf))   # flush the tail
    g = case["grounding"]
    _gbname = {"lettucedetect": "LettuceDetect", "minicheck": "MiniCheck",
               "hhem": "HHEM"}.get(g.get("backend"), "NLI")
    em.stage("synthesize", "Writing the cited answer", "file-pen", cot=(
        f"Composed the answer and grounding-checked every claim against its source with "
        f"{_gbname} — {g['entailed']}/{g['checked']} supported"
        f"{' (' + str(int(g['pass_rate']*100)) + '% grounded)' if g['pass_rate'] is not None else ''}."),
        detail={"grounding": g, "confidence": case["confidence"]})

    # ── Scope-fidelity check ── if the user named a tool but the grounded evidence came
    # from OTHER tools (meaning-match drifted), or evidence is thin, be honest about it.
    surv_integrations = {}
    for s in red["survivors"]:
        ix = (kg.get(s["id"]) or {}).get("integration")
        if ix:
            surv_integrations[ix] = surv_integrations.get(ix, 0) + 1
    named = sc.get("named_integration")
    named_count = surv_integrations.get(named, 0) if named else 0
    total_surv = sum(surv_integrations.values()) or 1
    top_ints = [k for k, _ in sorted(surv_integrations.items(), key=lambda x: -x[1])[:3]]
    extra_caveat = None
    if named and (named_count / total_surv) < 0.34:   # named tool is a MINORITY of the evidence
        extra_caveat = (f"You asked about {named}, but most grounded evidence is from "
                        f"{', '.join(top_ints) or 'other tools'} — treat the {named} angle as tangential.")
        if case["confidence"] == "high":
            case["confidence"] = "medium"
    elif red["stats"]["survivors"] <= config.LOW_EVIDENCE_SURVIVORS:
        extra_caveat = (f"Only {red['stats']['survivors']} grounded record(s) supported this — "
                        f"limited evidence, lower certainty.")
    if extra_caveat:
        case["caveat"] = ((case.get("caveat") + " ") if case.get("caveat") else "") + extra_caveat

    # WS9a — deterministic consistency reconciler (honest caveats only): e.g. don't let the
    # answer imply a single connected chain when the subgraph splits into >1 cluster.
    recon = {"components": 0, "caveats": []}
    if config.TRAVERSAL_V2 and config.CONSISTENCY_RECONCILE:
        recon = reconcile_mod.check(bd)
        for note in recon["caveats"]:
            case["caveat"] = ((case["caveat"] + " ") if case.get("caveat") else "") + note

    # assemble the case file
    sub_nodes = [_brief(kg, nid) for nid in bd["nodes"]]
    pack = r8["evidence_pack"]
    # WS4 — the FACTS LEDGER: the single source of truth for derived numbers, computed once so
    # every surface reads the same figures (no contradictory counts).
    facts_ledger = None
    if config.TRAVERSAL_V2 and config.FACTS_LEDGER:
        es = event_scan or {}
        tl = sorted((r for r in (pack.get("timeline") or []) if isinstance(r, dict) and r.get("time")),
                    key=lambda r: r["time"])
        vb = es.get("version_breakdown") or []
        money = es.get("money") or {}
        facts_ledger = {
            "telemetry": {k: es.get(k) for k in ("total_events", "failure_events",
                          "success_events", "distinct_actors", "failure_actor_count")},
            # ONE canonical version failure rate (audit #6b: stop quoting two denominators).
            "version_failure": ({"version": vb[0].get("version"),
                                 "failure_pct": vb[0].get("failure_pct"),
                                 "of_events": vb[0].get("total")} if vb else None),
            # $ scope is explicit (audit #6c: it's sampled declines, not the full total).
            "money_at_risk": money.get("at_risk_total"),
            "money_scope": ("sampled failed charges" if money.get("at_risk_total") is not None else None),
            "currency": money.get("currency"),
            "grounded_records": len(pack.get("facts") or []),
            "survivors": red["stats"]["survivors"],
            "subgraph_components": recon.get("components", 0),
            "timeline_span": ({"first": tl[0]["time"], "last": tl[-1]["time"]} if tl else None),
        }

    # WS9b — reconcile flagged sub-question gaps against the FINAL answer: clear the ones the
    # answer actually addresses (telemetry/timeline/$ or semantic match) so coverage and the
    # answer can't contradict (audit #5). Only the still-open gaps remain as honest gaps.
    coverage_reconciled = None
    if config.TRAVERSAL_V2 and config.COVERAGE_RECONCILE and subquestion_gaps:
        from .. import embedder
        rc = reconcile_mod.reconcile_coverage(subquestion_gaps, case.get("narrative", ""),
                                              facts_ledger, embedder.embed)
        coverage_reconciled = {
            "still_open": [g.get("label") for g in rc["still_open"]],
            "cleared": [g.get("label") for g in rc["cleared"]],
        }

    viz_result = {
        "route": "investigation", "query": query,
        "root_cause": case["root_cause"],
        "confidence": case["confidence"],
        "primary": r8.get("primary"),
        "hypotheses": r8["hypotheses"],
        "timeline": pack.get("timeline"),
        "subgraph": {"nodes": sub_nodes, "edges": bd["edges"]},
        "events": event_scan,
        "causal_chain": causal_chain,
        "facts_ledger": facts_ledger,
    }
    partial = {
        "route": "investigation", "query": query,
        "sub_questions": subs,
        "topics": sc["topics"],
        "answer": case["narrative"],
        "root_cause": case["root_cause"],
        "confidence": case["confidence"],
        "evidence_chain": case["evidence_chain"],
        "ruled_out": case["ruled_out"],
        "missing_data": case["missing_data"],
        "counter_evidence": case["counter_evidence"],
        "caveat": case.get("caveat"),
        "hypotheses": r8["hypotheses"],
        "timeline": pack.get("timeline"),
        "graph_chains": pack.get("graph_chains"),
        "causal_chain": causal_chain,
        "facts_ledger": facts_ledger,
        "coverage_reconciled": coverage_reconciled,
        "subgraph": {"nodes": sub_nodes, "edges": bd["edges"]},
        "grounding": case["grounding"],
        "events": event_scan,
        "integration_plan": int_plan,
        "visualizations": [],
        "agent": {"summary": agent_out.get("summary", ""),
                  "findings": agent_out.get("findings", []),
                  "steps": [{"tool": s["tool"], "input": s["input"],
                             "thought": s.get("thought", "")} for s in agent_out.get("steps", [])]},
        "stage_digests": digests,
        "stats": {"candidates": len(node_ids), "survivors": red["stats"]["survivors"],
                  "judged": red["stats"]["judged"], "scorer": score.scorer_kind()},
    }
    if coverage_ledger is not None:
        partial["coverage"] = coverage_ledger
    if program is not None:
        partial["traversal"] = {"program": program, "firewall": prog_report,
                                "gathered": len(program_ids)}
    em.answer_ready(partial)

    _VIZ_META = {
        "viz_plan": ("Planning visual summaries", "share-nodes"),
        "viz_timeline": ("Building timeline view", "clock"),
        "viz_flow": ("Building causal flow", "flow"),
        "viz_impact": ("Charting impact metrics", "chart-bar"),
        "viz_graph": ("Mapping evidence network", "network"),
        "viz_theories": ("Laying out competing theories", "lightbulb"),
        "viz_ready": ("Visual summaries ready", "share-nodes"),
    }

    def _on_viz_stage(stage_key, status, cot, detail=None):
        title, icon = _VIZ_META.get(stage_key, (stage_key.replace("_", " ").title(), "share-nodes"))
        em.stage(stage_key, title, icon, status=status, cot=cot, detail=detail or {})

    visualizations = viz_mod.build_all_visualizations(
        kg, query, pack, viz_result, on_stage=_on_viz_stage)

    result = {**partial, "visualizations": visualizations}
    # R12 Report Composer (additive, deterministic, code-only). Wrapped so a composer
    # failure can NEVER break the investigation — the report is a best-effort extra.
    try:
        from .report.composer import compose as _compose_report
        result["report"] = _compose_report(result)
    except Exception as _e:
        print("R12 report composer failed (non-fatal):", _e)
    em.final(result)
    return result


def _lookup(kg, query, em, context=""):
    """Light retrieval path — semantic match + a short cited summary (no hypotheses).

    With config.LOOKUP_AGENT (default on) this delegates to the data-lookup agent, which
    gives the AI tools to fetch ANY data across the 18 integrations (keyword + semantic +
    structured-field filters + time-sort, single- or multi-integration fan-out). The legacy
    light path below is kept behind LOOKUP_AGENT=0."""
    if config.LOOKUP_AGENT:
        from . import lookup_agent
        return lookup_agent.run(kg, query, em, context)
    from .. import embedder
    qv = embedder.embed([query])[0]
    sigs = kg.topk_signals(qv, k=12)
    hits = [{"id": nid, "label": kg.label(nid), "score": round(c, 3),
             "integration": (kg.get(nid) or {}).get("integration")} for nid, c in sigs]
    em.stage("retrieve", "Retrieving matching records", "magnifying-glass", cot=(
        f"Direct lookup — found {len(hits)} records most similar to your query."),
        detail={"hits": hits})
    facts = "\n".join(f"- [{h['integration']}] {h['label']}" for h in hits)
    ctx_block = (f"RECENT CONVERSATION (memory — if the answer is already established here, "
                 f"use it and stay consistent with its numbers):\n{context}\n\n") if context else ""
    ans = llm.complete_safe(
        f"{ctx_block}Answer the user's request using ONLY these records (and the memory above "
        f"if relevant). Be concise; cite integrations. Do not contradict numbers already "
        f"established in the conversation.\n\n"
        f"Request: {query}\n\nRecords:\n{facts}\n\nAnswer:",
        model=config.SYNTH_MODEL, max_tokens=400, default="Here are the matching records.")
    res = {"route": "lookup", "query": query, "answer": ans,
           "subgraph": {"nodes": [kg.node_brief(h["id"]) for h in hits], "edges": []},
           "hits": hits}
    em.final(res)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("query", nargs="*")
    ap.add_argument("--pretty", action="store_true", help="human-readable, not NDJSON")
    ap.add_argument("--context-file", default=None,
                    help="path to a file holding the thread memory/context (UTF-8)")
    args = ap.parse_args()
    q = " ".join(args.query) or "why are checkouts dropping?"
    context = ""
    if args.context_file:
        try:
            with open(args.context_file, "r", encoding="utf-8") as f:
                context = f.read()
        except Exception:
            context = ""
    if args.pretty:
        em = Emitter(stream=False)
        res = run(q, context=context, stream=False, emit=em)
        for ev in em.events:
            if ev["type"] == "stage":
                print(f"\n[{ev['t']:5.1f}s] ▸ {ev['title']}  ({ev['status']})")
                if ev.get("cot"):
                    print(f"        💭 {ev['cot']}")
        print("\n" + "═" * 70)
        print("ROOT CAUSE:", res.get("root_cause"))
        print("CONFIDENCE:", res.get("confidence"))
        print("\nANSWER:\n", res.get("answer"))
        if res.get("evidence_chain"):
            print("\nEVIDENCE CHAIN:")
            for c in res["evidence_chain"]:
                mark = "✓" if c.get("entailed") else ("✗" if c.get("entailed") is False else "·")
                print(f"  {mark} {c['claim']}  [{c.get('cite')}]")
        if res.get("ruled_out"):
            print("\nRULED OUT:")
            for ro in res["ruled_out"]:
                print(f"  ✗ {ro.get('hypothesis','')} — {ro.get('why','')}")
        print("\nMISSING DATA:", res.get("missing_data"))
        print("GROUNDING:", res.get("grounding"))
    else:
        run(q, context=context, stream=True)


if __name__ == "__main__":
    main()
