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
import math
import os
import re
import sys
import threading
import time

from .. import config
from . import (router, decompose, scope as scope_mod, ppr, score, jury,
               reduce as reduce_mod, bound as bound_mod, investigate as inv,
               debate as debate_mod, synthesize as synth, graph as graph_mod, llm,
               events as events_mod, agent as agent_mod, digest as digest_mod,
               detective as detective_mod, viz as viz_mod,
               integration_plan as ip_mod, question_mode, landscape)

FRONTIER_MIN_SURVIVORS = 8   # only spend a 2nd PPR wave if the first recall came up thin
_FORCEABLE_ROUTES = frozenset(("investigation", "lookup", "chat"))


def _apply_forced_route(route, query, forced=None):
    """Honor an already-selected lane without discarding the R0 reasoning receipt.

    `/api/investigate` and `deep_investigate` deliberately select the full
    investigator before spawning this process. R0 still runs and emits its live
    analysis, but it must not silently replace that explicit user choice with a
    cheaper lookup. Keeping this tiny policy pure makes the invariant testable.
    """
    requested = (forced if forced is not None else os.environ.get("READ_FORCE_ROUTE", "")) or ""
    requested = str(requested).strip().lower()
    if requested not in _FORCEABLE_ROUTES:
        return route
    return {**(route if isinstance(route, dict) else {}), "route": requested, "query": query}


def _inv_events_cache_path(thread_id):
    """Path of the per-thread cache of an investigation's scoped event records (so a follow-up
    enumerates EXACTLY what the investigation measured). Shared key with lookup_agent.

    SECURITY: the thread id is sanitized to a SINGLE safe path component (no '/' or '..' → no path
    traversal out of the cache dir) and the workspace KG db (BRAIN_DB) is folded into the filename so
    two workspaces never cross-read each other's cache (a client-mintable thread-id collision can no
    longer read another workspace's investigation). The db is sanitized the same way. This is the ONLY
    path written/read — the legacy flat name (`inv_events_<tid>.json`) is gone, so the host-global
    leaky file no longer exists at all (all readers are now db-aware)."""
    if not thread_id:
        return None
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(thread_id))[:80]
    db = re.sub(r"[^A-Za-z0-9_-]", "_", os.environ.get("BRAIN_DB") or "atmos_kg")[:80] or "atmos_kg"
    return os.path.join(os.path.expanduser("~/.cache/atmos_kg"), f"inv_events_{db}__{safe}.json")


def _write_inv_events_cache(records, query):
    """Cache this investigation's scoped event records by thread id (READ_THREAD_ID, set by the
    server when it spawns the run) so a follow-up ('what are those 63 successful events') can list
    exactly them. Best-effort; silent on failure. Keyed per thread so it 'remembers' per chat.

    Writes ONLY the db-namespaced path (isolation) — the legacy flat dual-write was dropped once all
    readers became db-aware, so the leaky host-global file is never created."""
    tid = os.environ.get("READ_THREAD_ID")
    path = _inv_events_cache_path(tid)
    if not path or not records:
        return
    payload = {"query": query, "records": records[:5000]}
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, default=str)
    except Exception:
        pass


class Emitter:
    """Streams NDJSON stage events to stdout and accumulates them for the return value."""

    def __init__(self, stream=True):
        self.events = []
        self.stream = stream
        self.t0 = time.time()
        self._lock = threading.Lock()   # stage CoT streams from worker threads too
        self._sealed = False            # set by final() — see _send()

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

    def final(self, result):
        self._send({"type": "final", "result": result,
                    "t": round(time.time() - self.t0, 2)})

    def answer_ready(self, result):
        """Answer is written — stream it before viz panels so the UI can typewrite first."""
        self._send({"type": "answer_ready", "result": result,
                    "t": round(time.time() - self.t0, 2)})

    def metric_derived(self, metric):
        """Live event for the post-answer tracking-metric sidecar (additive; never blocks)."""
        self._send({"type": "metric_derived", "metric": metric,
                    "t": round(time.time() - self.t0, 2)})

    def _send(self, ev):
        with self._lock:
            # SEAL AFTER `final` (2026-07-26). A watchdog can abandon a tool GENERATOR while the
            # daemon thread behind it keeps running (see agentic/tools.py `_drive_with_watchdog`),
            # so a stage card can arrive AFTER the run has already shipped its answer. The user hit
            # exactly that: an "Investigation complete · medium-confidence answer" card landing next
            # to the fallback that had already been sent, describing a different outcome. Late
            # timeline/answer events are dropped once the answer is out — the run is over and the
            # reader must not be shown two contradictory endings. `note`/`progress`/
            # `metric_derived` are still allowed: the metric sidecar is a legitimate post-answer
            # event (§0af) and a note can only ever add context, never a second verdict.
            if self._sealed and ev.get("type") in ("stage", "answer_ready", "final"):
                return
            if ev.get("type") == "final":
                self._sealed = True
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


def _candidate_stage_rows(r8):
    """Render R8 output as explicitly provisional rows for the live timeline.

    R8 is an abductive step: it may generate a useful explanation before R11 knows
    whether the explanation is supportable.  Reusing its statements is useful, but a
    later failed causal gate must never leave the UI presenting them as established.
    """
    return [{"id": h.get("id"), "statement": h.get("statement") or h.get("text") or "",
             "assessment": "unverified", "for": h.get("evidence_for", []),
             "against": h.get("evidence_against", [])}
            for h in (r8 or {}).get("hypotheses", []) if isinstance(h, dict)]


def _emit_causal_gate_trace(em, case, r8, agent_out, debate_out):
    """Replace earlier provisional trace cards once the final causal gate withholds a verdict.

    Stage events are upserted by their stable key in every client/persisted transcript.
    Updating the existing R8/R8.5/R9 cards therefore prevents a final honest answer
    from sitting underneath earlier, contradictory causal prose.  This is query and
    domain agnostic: it keys only on the final evidence gate's structured status.
    """
    if (case or {}).get("causal_status", "verified") == "verified":
        return
    grounding = (case or {}).get("grounding") or {}
    reasons = list(grounding.get("causal_gate_reasons") or [])
    reason_text = "; ".join(reasons) or "the causal evidence gate did not verify the explanation"
    em.stage(
        "hypothesize", "Candidate explanations — causal verdict withheld", "brain",
        cot=("These remain hypotheses, not findings. The final evidence gate withheld a causal "
             f"verdict because {reason_text}."),
        detail={"causal_status": "hypothesis_only", "reasons": reasons,
                "hypotheses": _candidate_stage_rows(r8)},
    )
    if (agent_out or {}).get("steps") or (agent_out or {}).get("summary"):
        em.stage(
            "agent", "Graph exploration — no causal conclusion", "magnifying-glass",
            cot=("The graph search collected qualitative records and checked the requested sources, "
                 "but it did not upgrade the candidate explanation to a verified causal finding."),
            detail={"verification_failed": True, "causal_status": "hypothesis_only",
                    "reasons": reasons,
                    "steps": [{"tool": s.get("tool"), "input": s.get("input", {}),
                               "thought": s.get("thought", "")}
                              for s in (agent_out or {}).get("steps", [])]},
        )
    em.stage(
        "debate", "Causal verdict withheld", "scale-balanced",
        cot=("Competing explanations were pressure-tested, but the available evidence supports only "
             "a hypothesis. The missing measurement is stated in the final answer."),
        detail={"causal_status": "hypothesis_only", "reasons": reasons,
                "missing_data": (debate_out or {}).get("missing_data", "")},
    )


def _finish_landscape(em, kg, query, subs, sc, red, bd, direct_terms, node_ids):
    """Complete a deep *topic* investigation without inventing an incident.

    The upstream stages have still loaded the graph, decomposed the question, scoped,
    PPR-recalled, ML-scored, and jury-gated the evidence. From here the equivalent of
    R8–R11 is a theme map + corpus-coverage review + NLI-grounded cited synthesis,
    rather than a causal hypothesis/debate/event-metric story.
    """
    pack = inv.build_evidence_pack(kg, red, bd)
    detective_mod.enrich_evidence_pack(kg, pack, bd, red)
    em.stage("hypothesize", "Mapping discussion themes", "brain", status="running",
             cot="Grouping only direct, jury-grounded records into themes; not inferring a root cause.")
    result = landscape.analyze(kg, query, pack, bd, direct_terms)
    result.update({
        "sub_questions": subs,
        "topics": sc.get("topics") or [],
        "timeline": pack.get("timeline") or [],
        "subgraph": {"nodes": [_brief(kg, nid) for nid in bd.get("nodes") or []],
                     "edges": bd.get("edges") or []},
        "stats": {"candidates": len(node_ids), "survivors": len(red.get("survivors") or []),
                  "judged": (red.get("stats") or {}).get("judged", 0),
                  "scorer": score.scorer_kind()},
        "evidence_frame": {"query": query,
                           "integrations": sorted({(kg.get(s.get("id")) or {}).get("integration")
                                                   for s in red.get("survivors") or [] if s.get("id")} - {None}),
                           "mode": "landscape"},
    })
    themes = result.get("themes") or []
    em.stage("hypothesize", "Discussion themes mapped", "brain", cot=(
        f"Mapped {len(themes)} NLI-grounded theme(s) from {result.get('source_coverage', {}).get('direct_records', 0)} "
        "direct record(s)."), detail={"themes": themes})
    coverage = result.get("source_coverage") or {}
    em.stage("agent", "Auditing direct source coverage", "magnifying-glass", cot=(
        f"Direct evidence sources: {coverage.get('by_source') or {}}. "
        "Graph-only neighbors and unrelated event streams were excluded."),
        detail=coverage)
    em.stage("debate", "Pressure-testing representativeness", "scale-balanced", cot=(
        "This is a topic inventory, not a causal claim. Coverage is lowered when few records or only one "
        "source directly mention the subject."),
        detail={"confidence": result.get("confidence"), "missing_data": result.get("missing_data")})
    em.stage("measure", "Skipping unrelated telemetry", "calculator", cot=(
        "No event metric is shown: this question asks what people discuss, and no direct event measure "
        "can establish that conversation."), detail={"skipped": True, "reason": "topic_landscape"})
    g = result.get("grounding") or {}
    em.stage("synthesize", "Writing the cited topic analysis", "file-pen", cot=(
        f"NLI checked {g.get('checked', 0)} theme claim(s); unsupported groupings fall back to literal records."),
        detail={"grounding": g, "confidence": result.get("confidence")})
    em.answer_ready(result)
    em.final(result)
    return result


def run(query, context="", stream=True, emit=None):
    """Investigate `query`. Returns the final case-file dict (also streamed via `emit`).

    Bounds the whole run by a wall-clock budget (config.INVESTIGATION_BUDGET_SEC): the pipeline keeps
    waiting + retrying per its per-call timeouts, but if the gpt-oss endpoint stays stalled/rate-limited
    past the budget it HALTS cleanly with one honest 'try again' message — it never hangs and never
    emits a degraded fallback answer (so the causal answer quality can't silently regress)."""
    em = emit or Emitter(stream=stream)
    llm.set_deadline(time.time() + config.INVESTIGATION_BUDGET_SEC)
    try:
        return _investigate(query, context, em)
    except llm.HaltError:
        elapsed = round(time.time() - em.t0)
        msg = (f"⏳ I halted this investigation after about {elapsed}s — the reasoning model "
               f"endpoint is rate-limited right now, so finishing would only produce a partial, "
               f"low-confidence answer. Nothing was fabricated. Please try again in a moment.")
        em.stage("halted", "Investigation halted — endpoint rate-limited", "clock",
                 status="done", cot=msg)
        res = {"route": "investigation", "query": query, "halted": True, "answer": msg,
               "confidence": "none", "root_cause": None, "evidence_chain": [], "ruled_out": [],
               "missing_data": "", "counter_evidence": [], "grounding": {}}
        em.final(res)
        return res
    finally:
        llm.clear_deadline()


def _investigate(query, context, em):
    query = (query or "").strip()
    if not query:
        em.final({"answer": "Ask me a question about your data.", "route": "chat"})
        return {"answer": "Ask me a question about your data.", "route": "chat"}

    # Live stage chain-of-thought: accumulate reasoning deltas → throttled running-card
    # updates with the model's REAL thinking (head-anchored, capped). Claude/GPT-style.
    def _live(stage_key, title, icon):
        buf, st = [], [0, 0.0]
        def cb(delta):
            buf.append(str(delta))
            full = "".join(buf)
            now = time.time()
            if (len(full) - st[0] >= config.STAGE_COT_MIN_CHARS
                    and now - st[1] >= config.STAGE_COT_INTERVAL_SEC):
                st[0], st[1] = len(full), now
                cap = config.STAGE_COT_MAX_CHARS
                em.stage(stage_key, title, icon, status="running",
                         cot=(full[:cap] + "…") if len(full) > cap else full)
        return cb

    # ── R0 route — live THINKING first (the router's real reasoning streams here),
    # then the rest of the timeline attaches below it.
    em.stage("router", "Thinking about your question", "brain", status="running",
             cot="Reading the question and deciding how to handle it…")
    r = router.route(query, context,
                     on_reasoning=_live("router", "Thinking about your question", "brain"))
    # FORCE-ROUTE: the chat router already classified this turn (e.g. escalated a strategic/root-cause
    # question like "top 3 to improve NPS" to a DEEP investigation) — honor it over R0 + the guard, so
    # the user gets the full RJR they asked for instead of a downgraded lookup.
    _forced = os.environ.get("READ_FORCE_ROUTE", "").strip().lower()
    r = _apply_forced_route(r, query, _forced)
    # Deterministic guard: a COUNT / EVENT-LIST / outcome request ("how many successful events
    # from mixpanel", "purchased events", "out of 110 how many from X") is a fast LOOKUP — never
    # let the router dead-end it to chat (which fabricates a number from the prior prose) OR to a
    # full INVESTIGATION (the ~5-min RJR pipeline — that's why such a follow-up "takes a while").
    # A genuine causal question ("why…", "root cause") is protected and still investigates.
    # SKIPPED when the chat router force-escalated this turn (READ_FORCE_ROUTE) — honor that decision.
    try:
        if _forced in ("investigation", "lookup", "chat"):
            raise RuntimeError("force-route set — skip the lookup guard")  # caught by `except` below
        from . import lookup_agent as _la
        _ql = (query or "").lower()
        _u = _la._understand(query)
        _ctx = context or ""

        # ── THREAD-AWARE ROUTING (Stage 1) ────────────────────────────────────────────────
        # Does this thread already hold a relevant prior investigation? The server appends its
        # [EVIDENCE FRAME] + [MEASURED NUMBERS] from the saved record, and the frontend ships its
        # written answer. If so, a FOLLOW-UP about it must be answered FROM that memory
        # (route=chat) — NOT re-routed to a fresh LOOKUP (which recomputes a different number,
        # e.g. "stripe 69" vs the investigation's own figure) or a ~5-min RE-INVESTIGATION (which
        # ALSO silently overwrites the thread's remembered numbers, e.g. v2.2.0 316→85). Only a
        # genuinely NEW scope (an un-measured tool, or an explicit "investigate/look up X") escapes.
        _has_prior = bool(re.search(
            r"\[MEASURED NUMBERS\]|\[EVIDENCE FRAME\]|\[FULL PRIOR INVESTIGATION\]|\[investigation:", _ctx))
        # integrations the prior investigation already measured — a follow-up scoped to one of
        # THESE is covered by memory (don't re-query it).
        _prior_integrations = set()
        _mfr = re.search(r"\[EVIDENCE FRAME\]\s*(\{.*)", _ctx)
        if _mfr:
            try:
                _frj = json.loads(_mfr.group(1).splitlines()[0])
                _prior_integrations = {str(i).lower() for i in (_frj.get("integrations") or [])}
            except Exception:
                _prior_integrations = set()

        # (A) explicit reference to the prior investigation — always answer from memory.
        _refs_prior = bool(re.search(
            r"\babove\b|from (the |that |previous |this )?investigation|\bthe investigation\b|"
            r"\bof those\b|\bof these\b|\bof them\b|you (found|got|said|showed|mentioned|reported|told)|"
            r"previous (report|analysis|investigation|answer|finding|result)|"
            r"(in|from) (the |that |your )?(report|analysis|finding|result|investigation)|"
            r"don'?t (run|do) (a )?lookup|without (a )?lookup", _ql))
        # (B) follow-up intents the prior investigation can answer from its own grounded record:
        #     a number recall, a FACT recall (which version / what error / what broke / is X
        #     affected / who / when), a CHALLENGE (are you sure / isn't it just …), or a recap.
        _wants_count = _u.get("is_count") or bool(re.search(r"\bhow many\b|\bcount\b|\btotal\b|\bout of\b", _ql))
        _fact_recall = bool(re.search(
            r"\bwhich\b[^.?!]{0,30}\b(version|build|release|deploy|commit|tool|service|error|one|customer|component)\b|"
            r"\bwhat\b[^.?!]{0,25}\b(version|build|release|error|broke|broken|happened|caused|reason|cause|was|were)\b|"
            r"\bwhat exactly\b|\bwent wrong\b|"
            r"\bis (the )?(prior|previous|old|other|earlier|first|second) (build|version|release|one)\b|"
            r"\bwas (it|the|that|this)\b|\bwho (was|were|is|are)\b|\bwhen (did|was|were)\b|"
            r"\b(broke|broken)\b|\broot[\s_-]?cause\b", _ql))
        _challenge = bool(re.search(
            r"\bare you sure\b|\bare you certain\b|\bisn'?t (it|this|that)\b|\bis(n'?t)? it just\b|"
            r"\bjust (a|an) [\w-]+ (outage|issue|problem|bug|thing)\b|\bcouldn'?t it\b|"
            r"\bdouble[- ]?check\b|\bwhy (do|did) you (think|say|conclude|believe)\b|"
            r"\bhow (do|did) you know\b|\bcan you confirm\b|\breally\?", _ql))
        _recap = bool(re.search(
            r"\bsummari[sz]e\b|\brecap\b|\btell me more\b|\bin short\b|\bwhat did you find\b|"
            r"\bexplain (that|this|it|the)\b|\bwalk me through\b|\bwhat about\b|\bhow about\b", _ql))

        # genuinely NEW scope → do NOT hijack to memory: a tool not measured before, or an
        # explicit request to investigate / look up / search something fresh.
        _named = {str(i).lower() for i in ((_u.get("integrations") or []) + (_u.get("syn_integrations") or []))}
        _names_new_tool = bool(_named - _prior_integrations) if (_prior_integrations and _named) else False
        _explicit_new = bool(re.search(
            r"\binvestigate\b|\blook ?up\b|\bsearch for\b|\bdig into\b|\bfresh (lookup|search|investigation)\b|"
            r"\brun (a |an )?(new )?(lookup|search|investigation)\b|\bstart (a |an )?(new )?investigation\b", _ql))

        _is_followup = _refs_prior or _wants_count or _fact_recall or _challenge or _recap

        _wants_events = bool(re.search(
            r"\b(events?|records?|purchas\w*|add[\s_-]?to[\s_-]?cart|charges?|tickets?|"
            r"issues?|messages?|sign[\s_-]?ups?|conversions?)\b", _ql))
        _causal = bool(re.search(r"\bwhy\b|root[\s_-]?cause|what caused|reason for|driving|"
                                 r"\bdiagnos|investigate\b|what'?s (wrong|going on|happening)", _ql))
        # The user wants the ACTUAL RECORDS listed — 'give me the 3 latest', 'show me those events',
        # 'list the failed charges', 'what are those events'. chat-from-memory holds only COUNTS, so a
        # record/enumeration request must go to LOOKUP to FETCH and list them (this wins over memory).
        _wants_records = bool(_u.get("wants_list")) or bool(_u.get("limit")) or bool(re.search(
            r"\b(give me|show me|pull (up|me)|fetch|get me|grab|list|enumerate)\b[\s\S]{0,40}"
            r"\b(events?|records?|charges?|tickets?|issues?|messages?|purchas\w*|sign[\s_-]?ups?|them|those|each)\b",
            _ql))
        _data_scope = bool(_u.get("integrations") or _u.get("syn_integrations")
                           or _u.get("outcome_intent") or _wants_events)
        # Explicit reference to the prior LOOKUP's results (distinct from the investigation): 'from
        # the above lookup how many are purchases', 'of the search results, the 3 latest'. These are
        # answered from the LOOKUP's OWN remembered rows (count or list) — so route to lookup, which
        # recalls that exact set, rather than chat (which only holds the INVESTIGATION's numbers).
        _refs_lookup = bool(re.search(
            r"\bfrom (the |that |my )?(above |prior |last |previous )?(lookup|search|results?|list)\b|"
            r"\b(above|prior|last|previous|that) (lookup|search|results?|list)\b|\bthe lookup\b", _ql))

        if (_wants_records or _refs_lookup) and (_data_scope or _refs_prior or _refs_lookup) and not _causal:
            r = {"route": "lookup",
                 "reason": "user wants the actual records / references the prior lookup → fetch + "
                           "enumerate or recall the lookup's remembered rows (chat only has the "
                           "investigation's counts); resolves any 'those/of those' referent"}
        elif _has_prior and _is_followup and not (_names_new_tool or _explicit_new):
            r = {"route": "chat",
                 "reason": "follow-up about the prior investigation → answer from its grounded "
                           "findings/numbers (no fresh query that would diverge)"}
        elif _refs_prior:
            # explicit reference even without a detected prior block (rare) → still answer from memory.
            r = {"route": "chat",
                 "reason": "references the prior investigation → answer from memory"}
        elif r["route"] in ("chat", "investigation"):
            # A standalone / new-scope COUNT / outcome request ("how many successful events from
            # mixpanel") → fast LOOKUP, never chat-fabrication or the ~5-min investigation. Causal
            # "why/root-cause" questions stay investigations.
            _has_scope = bool(_u.get("integrations") or _u.get("syn_integrations") or _u.get("outcome_intent"))
            if (not _causal and (_wants_count or _u.get("outcome_intent"))
                    and (_wants_events or _has_scope)):
                r = {"route": "lookup",
                     "reason": "count/event/outcome request → fast grounded lookup (not a recap or full investigation)"}
    except Exception:
        pass
    em.stage("router", "Route chosen", "brain", status="done",
             cot=f"→ {r['route']}" + (f" — {str(r.get('reason') or '')[:180]}" if r.get('reason') else ""))

    if r["route"] == "chat":
        # Constrained: greet/help normally AND answer FOLLOW-UPS from the conversation
        # memory (a prior investigation's grounded findings are in `context`), but NEVER
        # fabricate an answer to an off-domain/nonsense question, and NEVER invent a number
        # that isn't in the memory (the last hallucination path).
        chat_sys = (
            "You are Vernais — a sharp, genuinely helpful AI assistant that ALSO investigates a "
            "company's data across 18 connected SaaS tools (Jira, Linear, GitHub, GitLab, Zendesk, "
            "Intercom, Slack, Teams, Notion, Confluence, Figma, Google Drive, Stripe, Amplitude, "
            "Mixpanel, PostHog, Datadog, Sentry). Think like Claude / ChatGPT: read what the person "
            "REALLY wants, reason it through, then give a clear, correct, right-sized answer. You "
            "operate in two modes and move between them fluidly — even within one reply.\n\n"

            "MODE 1 — WORKSPACE MEMORY (strictly grounded). The RECENT CONVERSATION below is your "
            "memory of this thread. It may include a PRIOR INVESTIGATION's findings plus machine "
            "blocks you treat as GROUND TRUTH:\n"
            "  • [MEASURED NUMBERS] — the EXACT telemetry the investigation measured (total_events, "
            "succeeded, failed, neutral, distinct_users, by_integration, successful_event_types, "
            "by_version, top_errors). For ANY number question about the investigation ('how many "
            "succeeded', 'of those how many from stripe', 'failures on v2.2.1V', 'which versions'), "
            "READ THE ANSWER STRAIGHT FROM THIS BLOCK and cite it verbatim — e.g. succeeded=172 → "
            "'There were 172 successful events.' Use by_integration for per-tool splits and "
            "successful_event_types for the success breakdown. A follow-up must NEVER produce a "
            "DIFFERENT total than the investigation's own figure.\n"
            "  • [EVIDENCE FRAME] — the scope (integrations, time window) the investigation covered.\n"
            "  • A [FULL PRIOR INVESTIGATION] block — the complete written answer; its sections "
            "(Answer, Premise check, Confidence, Timeline, Measured impact, Causal account, Prior "
            "context, What could break this, Ruled-out, Open questions) are ALL quotable. When asked "
            "about any part ('what was the prior context', 'what could break this', 'which "
            "alternatives were ruled out'), find THAT section and reproduce its real content — "
            "quote, reorganize, shorten or expand freely, as long as every fact, number, record ref "
            "and date comes from the memory.\n"
            "Answer follow-ups DIRECTLY from this memory — never say you lack access to earlier "
            "messages (the whole thread is right here), and never silently change a number you "
            "already gave. If a number the user references and a memory block disagree, surface "
            "BOTH and explain the difference briefly; never invent a third figure to paper over it.\n\n"

            "MODE 2 — GENERAL ASSISTANT (free knowledge). For a question with NO workspace angle — "
            "coding ('reverse a linked list in Python'), an explanation, writing help, math, a "
            "definition, a how-to, brainstorming — just ANSWER IT WELL, like any capable AI, with "
            "full working detail. Greetings and 'what can you do' → reply warmly and briefly (you "
            "investigate their workspace by routing each question to a quick chat, a data lookup, or "
            "a deep investigation). NEVER deflect general help with 'I can only investigate your "
            "connected tools' — that is wrong and unhelpful.\n\n"

            "PICK THE RIGHT SHAPE. Lead with the answer, then the support. Be concise for a single "
            "fact or number; fuller for a 'recap', a 'walk me through', or a comparison. If the user "
            "wants the actual RECORDS behind a count ('what are those events', 'list them') and the "
            "memory holds only the COUNT, say so plainly and offer to pull them up — a data lookup "
            "will fetch and enumerate the real records (don't fabricate a list to fill the gap).\n\n"

            "THE ONE HARD LINE — DATA GROUNDING. Any claim about the USER'S CONNECTED TOOLS (real "
            "numbers, records, what happened in Jira/GitHub/Stripe/Mixpanel/etc., 'data sources "
            "consulted', commit diffs, logs, dates) must come ONLY from this thread's "
            "memory/investigation — NEVER invent it. Do not fabricate provenance: if the "
            "investigation said something was NOT in evidence ('no deploy log or diff'), repeat "
            "exactly that rather than claim it was examined. If they ask about THEIR data and it "
            "isn't in the memory, say you'd need to investigate or look it up — and offer to. In "
            "short: answer general knowledge freely; ground anything about their private data "
            "strictly. Both modes, one helpful reply when the moment calls for it.")
        ctx_block = f"RECENT CONVERSATION (your memory):\n{context}\n\n" if context else ""
        ans = llm.complete_safe(f"{ctx_block}Latest message: {query}",
                                model=config.SYNTH_MODEL, system=chat_sys, max_tokens=config.CHAT_MAX_TOKENS,
                                temperature=config.CHAT_TEMP, reasoning_effort="high",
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
    # Phase 4: R1 decompose is pure LLM I/O — run it CONCURRENTLY with the KG load
    # (they were serialized; measured 2-5s of pure wall-clock waste). Investigation
    # route only; HaltError from the worker propagates at .result().
    _dec_fut = _dec_ex = None
    if r["route"] == "investigation":
        from concurrent.futures import ThreadPoolExecutor
        _dec_ex = ThreadPoolExecutor(max_workers=1)
        # The question shape is deterministic and local; pass it into the
        # concurrent decomposition before KG load finishes.
        _dec_fut = _dec_ex.submit(decompose.decompose, query, context,
                                  _live("decompose", "Breaking down the question", "split"),
                                  mode=question_mode.analysis_mode(query))

    em.stage("load", "Loading the knowledge graph", "database", status="running",
             cot="Reading the graph into memory (signals, entities, topics, edges).")
    kg = graph_mod.load()
    em.stage("load", "Knowledge graph ready", "database", status="done",
             cot=f"{kg.stats['nodes']:,} nodes · {kg.stats['edges']:,} edges in memory.",
             detail=kg.stats)

    if r["route"] == "lookup":
        return _lookup(kg, query, em, context)

    # ════════════ INVESTIGATION (the full RJR path) ════════════
    # Topic/voice questions use the same recall→ML→jury→NLI discipline, but
    # their output is a source-aware landscape, never a forced causal verdict.
    analysis_mode = question_mode.analysis_mode(query)
    # R1 decompose
    if _dec_fut is not None:
        try:
            subs = _dec_fut.result()
        finally:
            _dec_ex.shutdown(wait=False)
    else:
        subs = decompose.decompose(query, context,
                                   _live("decompose", "Breaking down the question", "split"),
                                   mode=analysis_mode)
    em.stage("decompose", "Breaking down the question", "split", cot=(
        f"A good analyst attacks this from several angles — I split it into "
        f"{len(subs)} sub-questions."),
        detail={"sub_questions": subs},
        summary=dg("decompose", {"sub_questions": subs}))

    # R0.5 fake "Thinking" monologue REMOVED (gpt-oss swap) — the canned opening CoT is gone;
    # gpt-oss's REAL reasoning (streamed from synthesis) is the chain-of-thought now.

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

    # R3.5 preliminary hypotheses (stance targets for the jury). Pass a STABLE KG signature so
    # the hypotheses are cached per (query, KG-state) — the root determinism fix: the jury
    # anchors relevance to these, and hosted gpt-oss varies run-to-run, so caching them makes
    # re-runs of the same query on the same data produce the SAME survivors.
    _kg_sig = f"{kg.stats.get('nodes', 0)}-{kg.stats.get('edges', 0)}-{kg.stats.get('signals', 0)}"
    hyps = scope_mod.prelim_hypotheses(query, subs, topic_labels, anchor_labels,
                                       on_reasoning=_live("hypotheses_prelim", "Forming candidate explanations", "lightbulb"),
                                       cache_sig=_kg_sig, mode=analysis_mode)
    em.stage("hypotheses_prelim", "Forming candidate explanations", "lightbulb", cot=(
        f"Before looking closely, I have {len(hyps)} competing theories to test."),
        detail={"hypotheses": hyps})

    # R4 recall (PPR)
    pool, per = ppr.ppr_recall(
        kg, sc,
        priority_integrations=[p.get("integration") for p in int_plan.get("integrations", [])[:6]],
    )
    node_ids = [nid for nid, _ in pool]
    direct_ids, direct_terms = (question_mode.direct_signal_ids(kg, query)
                                if analysis_mode == "landscape" else ([], []))
    # ``ppr_recall`` returns a list of per-subquestion previews.  Retain that
    # shape inside the landscape trace instead of expanding the list as a dict.
    recall_detail = per
    if analysis_mode == "landscape":
        # Graph neighbors are useful for causal recall, but are not evidence that a
        # record is part of a named conversation. Enumerate the whole direct corpus
        # so a broad topic / hub cannot replace the requested subject with GitHub or
        # generic telemetry.
        node_ids = direct_ids
        recall_detail = {
            "ppr": per or [],
            "direct_subject_terms": direct_terms,
            "direct_records": len(direct_ids),
            "ppr_candidates_before_guard": len(pool),
        }
    _hybrid = sc.get("hybrid_recall") or {}
    em.stage("recall", "Recalling connected evidence", "network", cot=(
        (f"Found {len(node_ids)} direct record(s) containing the requested subject terms "
         f"({', '.join(direct_terms) or '—'}); graph-only neighbors are excluded from this topic inventory."
         if analysis_mode == "landscape" else
         (f"Hybrid traversal assembled {len(node_ids)} candidates from "
          f"{_hybrid.get('ppr_candidates', 0)} trusted graph-path candidates, "
          f"{_hybrid.get('semantic_ranked', 0)} semantic text candidates, and "
          f"{_hybrid.get('lexical_matches', 0)} literal text matches; evidence gates still decide what survives."
          if _hybrid else
          f"Personalized PageRank surfaced {len(node_ids)} candidate records connected to the anchors — by structure, not yet by meaning."))),
        detail={"candidates": len(node_ids), "per_subquestion": recall_detail,
                "hybrid_recall": _hybrid})

    # R5 score (deterministic ML) + jury (LLM swarm) + reduce (code funnel)
    ml = score.score_nodes(query, sc["query_emb"], node_ids, kg)
    # Phase 3 — FUSED ranking (structure + meaning + time). RANK-ONLY: the reduce gate
    # keeps the calibrated cosine floor untouched; fusion decides the ORDER the cascade
    # meets candidates, the PCST prize, and the sub-floor rescue pick. PPR is normalized
    # per-investigation (universe-added nodes at 0 → pure cosine). Time proximity decays
    # from the anchor-window center (no window / no timestamp → neutral 0).
    ppr_score = dict(pool)
    _ppr_max = max(ppr_score.values(), default=0.0) or 1.0
    _twin = (sc.get("lens_stats") or {}).get("time_window")
    _tcenter = (_twin[0] + (_twin[1] - _twin[0]) / 2) if _twin else None
    _ttau = (max((_twin[1] - _twin[0]).total_seconds() / 2.0, 1.0)
             * max(config.FUSE_TIME_TAU_FRAC, 1e-6)) if _twin else None

    def _fused(nid):
        f = ml.get(nid, 0.0) + config.FUSE_PPR_WEIGHT * (ppr_score.get(nid, 0.0) / _ppr_max)
        if _tcenter is not None and config.FUSE_TIME_WEIGHT > 0 and kg.is_signal(nid):
            ts = kg.signal_timestamp(nid)
            if ts:
                f += config.FUSE_TIME_WEIGHT * math.exp(
                    -abs((ts - _tcenter).total_seconds()) / _ttau)
        return f
    # PRE-FILTER (provably loss-free): the reduce gate requires ml_score ≥ floor, so a
    # candidate below the floor can NEVER survive — don't spend jury calls on it.
    jury_ids = ([nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]
                if config.JURY_PREFILTER else list(node_ids))
    # Phase 2 — sub-floor handling, ONE brain: by default sub-floor nodes are NOT juried
    # (reduce's ml-floor made their survival mathematically impossible, so judging them was
    # pure spend — removing them is provably survivor-identical). With JURY_RESCUE_SUBFLOOR=1
    # the top-K sub-floor nodes ARE juried AND exempted from the ml-floor in reduce — the
    # rescue becomes real (jury consensus + verbatim span gate them).
    rescue_ids = set()
    if analysis_mode == "landscape":
        # Direct text mention is an additional deterministic admission receipt. It
        # does not bypass the jury or verbatim-span lock, but avoids discarding an
        # exact subject record because its embedding is close to a broad topic hub.
        jury_ids = list(node_ids)
        rescue_ids = set(node_ids)
    if config.RECALL_WIDE and config.JURY_RESCUE_SUBFLOOR:
        base = set(jury_ids)
        topk = sorted(node_ids, key=lambda n: (-_fused(n), n))[:config.RECALL_PREFILTER_TOPK]
        rescue_ids |= {n for n in topk if n not in base}
        base.update(topk)
        jury_ids = [nid for nid in node_ids if nid in base]
    # Phase 2 — deterministic rank-then-cap: judge in DESCENDING deterministic-score order
    # (node-id tie-break) so the cascade meets the strongest candidates first; an optional
    # hard cap bounds worst-case spend as the corpus grows (0 = unbounded).
    jury_ids = sorted(jury_ids, key=lambda n: (-_fused(n), n))
    capped_off = 0
    if config.JURY_MAX_NODES > 0 and len(jury_ids) > config.JURY_MAX_NODES:
        capped_off = len(jury_ids) - config.JURY_MAX_NODES
        jury_ids = jury_ids[:config.JURY_MAX_NODES]
    import os as _os
    if _os.environ.get("DUMP_JURY_CANDS"):
        import hashlib as _hl
        _h = _hl.md5(",".join(sorted(jury_ids)).encode()).hexdigest()[:12]
        print(f"DUMP_JURY_CANDS count={len(jury_ids)} hash={_h} hyps={len(hyps)}", file=sys.stderr, flush=True)
    em.stage("score", "Scoring relevance (deterministic)", "ruler", cot=(
        (f"A reproducible ML scorer ({score.scorer_kind()}) rated all {len(node_ids)} direct records; "
         f"all {len(jury_ids)} retain their deterministic text-match receipt and go to the jury."
         if analysis_mode == "landscape" else
         f"A reproducible ML scorer ({score.scorer_kind()}) rated all {len(node_ids)} candidates; "
         f"{len(jury_ids)} clear the relevance floor and go to the jury — the rest can't pass the "
         f"gate, so we don't waste LLM calls on them.")),
        detail={"scorer": score.scorer_kind(), "scored": len(ml), "to_jury": len(jury_ids)})

    _nkeys = max(1, len(config.MISTRAL_KEYS))
    em.stage("jury", "Convening the node jury", "gavel", status="running", cot=(
        f"{len(jury_ids)} cheap jurors read one record each (×{config.JURY_VOTES} vote"
        f"{'s' if config.JURY_VOTES != 1 else ''}, temp 0) — categorical stance + a quoted "
        f"span. Scheduler: {_nkeys} key{'s' if _nkeys != 1 else ''} × "
        f"{config.JURY_PER_KEY_RPS:g} req/s token buckets, ranked chunks with early-stop."))
    # drop-trace (gap G9, flag-gated): seed prefiltered nodes; reduce records the judged rest.
    drop_trace = {} if config.READ_DROP_TRACE else None
    if drop_trace is not None:
        jset = set(jury_ids)
        for nid in node_ids:
            if nid not in jset:
                drop_trace[nid] = {"recalled": True, "judged": False, "survived": False,
                                   "ml_score": round(ml.get(nid, 0.0), 4), "passed_ml": False,
                                   "stage_dropped": ("jury_cap" if capped_off else "prefilter_ml")}
    # Phase 2 — banded cascade: judge in ranked chunks, reduce after each, stop when a chunk
    # stops producing new survivors (the tail is overwhelmingly jury-rejected — measured 90%+).
    # Chunk size is ADAPTIVE: seconds of aggregate scheduler capacity, never a magic number.
    llm.LAST_JURY_STATS.clear()
    _agg_rps = max(1.0, config.JURY_PER_KEY_RPS * _nkeys)
    _chunk = max(config.JURY_CHUNK_MIN,
                 int(_agg_rps * config.JURY_CHUNK_SECONDS / max(1, config.JURY_VOTES)))
    _total_votes = len(jury_ids) * config.JURY_VOTES
    jr, skipped_tail = [], 0

    def _apply_landscape_receipts(results):
        """Keep an exact subject-text receipt when a small juror declines it.

        This applies only after ``direct_signal_ids`` required every supplied
        subject term in the source record.  It is not a semantic similarity
        bypass: the quoted source text is rechecked here, while the final
        landscape grouping still goes through NLI entailment.
        """
        if analysis_mode != "landscape":
            return
        for verdict in results:
            if verdict.get("span_grounded"):
                continue
            span = question_mode.direct_evidence_span(
                kg.node_text(verdict.get("id")), direct_terms)
            if not span:
                continue
            votes = max(1, int(verdict.get("votes") or 0))
            verdict.update({
                "consensus": 1.0,
                "stance": {h["id"]: "confirm" for h in hyps},
                "stance_counts": {h["id"]: {"confirm": votes, "refute": 0, "neutral": 0}
                                  for h in hyps},
                "evidence_span": span,
                "span_grounded": True,
                "direct_match_receipt": True,
            })

    if not (config.JURY_CASCADE and len(jury_ids) > _chunk):
        jr = jury.judge(kg, jury_ids, query, hyps,
                        on_progress=lambda d, tot: em.progress("jury", d, tot),
                        landscape_subjects=(direct_terms if analysis_mode == "landscape" else None))
        _apply_landscape_receipts(jr)
        red = reduce_mod.reduce(jr, ml, kg, hyps, trace=drop_trace, ml_floor_exempt=rescue_ids)
    else:
        prev_surv = 0
        red = None
        judged_upto = 0
        for ci in range(0, len(jury_ids), _chunk):
            batch = jury_ids[ci:ci + _chunk]
            _off = ci * config.JURY_VOTES
            jr += jury.judge(kg, batch, query, hyps,
                             on_progress=lambda d, tot, off=_off:
                                 em.progress("jury", off + d, _total_votes),
                             landscape_subjects=(direct_terms if analysis_mode == "landscape" else None))
            _apply_landscape_receipts(jr)
            red = reduce_mod.reduce(jr, ml, kg, hyps, trace=drop_trace,
                                    ml_floor_exempt=rescue_ids)
            new_surv = len(red["survivors"]) - prev_surv
            prev_surv = len(red["survivors"])
            judged_upto = ci + len(batch)
            # survivor-aware early-stop (Phase 4 fix): only stop when the chunk was dry AND
            # we already have enough evidence — a lottery-loss run (few survivors) keeps
            # judging its tail instead of amplifying the scarcity.
            if (judged_upto < len(jury_ids)
                    and new_surv < config.JURY_CASCADE_MIN_NEW
                    and prev_surv >= config.JURY_CASCADE_MIN_SURVIVORS):
                skipped_tail = len(jury_ids) - judged_upto
                break
        if drop_trace is not None and skipped_tail:
            for nid in jury_ids[judged_upto:]:
                drop_trace[nid] = {"recalled": True, "judged": False, "survived": False,
                                   "ml_score": round(ml.get(nid, 0.0), 4),
                                   "stage_dropped": "cascade_early_stop"}
    st = red["stats"]
    st["direct_match_receipts"] = sum(1 for r in jr if r.get("direct_match_receipt"))
    st["cascade_skipped"] = skipped_tail
    st["jury_capped_off"] = capped_off
    _sched = dict(llm.LAST_JURY_STATS)
    _tail_note = (f" Early-stop skipped the {skipped_tail} weakest-ranked candidates "
                  f"(no new survivors arriving)." if skipped_tail else "")
    _err_note = (f" {st['all_votes_failed']} record(s) lost all votes to provider errors."
                 if st.get("all_votes_failed") else "")
    em.stage("jury", "Jury verdict in", "gavel", status="done", cot=(
        f"From {st['judged']} judged: {st['passed_ml']} cleared the ML bar, "
        f"{st['passed_consensus']} won juror consensus → {st['survivors']} distinct grounded "
        f"survivors after dedup. Scheduler: {_sched.get('sent', 0)} calls, "
        f"{_sched.get('429', 0)} rate-limit hits.{_tail_note}{_err_note}"),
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
    allowed = ((sc.get("recall_universe") or sc["scope_signal_ids"]) if _loosen
               else (sc["scope_signal_ids"] if config.FRONTIER_STAY_IN_SCOPE else None))
    seen = set(node_ids)
    if analysis_mode == "landscape":
        em.stage("frontier", "Preserving direct-evidence scope", "compass-expand", cot=(
            "Skipped graph expansion: a neighbor does not become evidence merely by being connected to the topic."),
            detail={"skipped": True, "reason": "direct_topic_inventory"})
    while (analysis_mode != "landscape" and
           (len(red["survivors"]) < FRONTIER_MIN_SURVIVORS or (_loosen and wave == 1))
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
        # Phase 2 fix: ACCUMULATE wave verdicts (jr was previously left un-extended, so a
        # second wave silently dropped the first wave's jury results — survivors vanished
        # between waves and stats undercounted paid calls).
        jr = jr + jr2
        red = reduce_mod.reduce(jr, ml, kg, hyps, trace=drop_trace,
                                ml_floor_exempt=rescue_ids)
        seen |= set(new_ids)
        node_ids = node_ids + new_ids
        wave += 1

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
        em.final(result)
        return result

    # A voice/topic inventory has already enumerated every direct subject record
    # before the jury. Do not expand through generic graph neighbors, count a
    # connected event funnel, or force a root-cause debate: those operations are
    # exactly how a five-record discussion set previously became "742 GitHub events".
    if analysis_mode == "landscape":
        for _s in red["survivors"]:
            _s["prize"] = _fused(_s["id"]) + config.BOUND_CONSENSUS_WEIGHT * float(_s.get("consensus", 0.0) or 0.0)
        bd = bound_mod.bound(kg, red["survivors"])
        em.stage("bound", "Bounding the direct evidence set", "share-nodes", cot=(
            f"Kept a {bd['stats']['nodes']}-node evidence subgraph built only from records that directly "
            "mention the requested subject."), detail={"stats": bd["stats"]})
        return _finish_landscape(em, kg, query, subs, sc, red, bd, direct_terms, node_ids)

    # R5.5 EVENT SCAN — telemetry matched to scoped survivors (not global checkout noise).
    event_scan = None
    focus = topic_labels + anchor_labels
    survivor_ids = [s["id"] for s in red["survivors"]]
    priority_ix = [p["integration"] for p in int_plan.get("integrations", [])[:5]]
    _awin = (sc.get("lens_stats", {}).get("time_window") if config.RECALL_EVENT_REANCHOR else None)
    # INTELLIGENT (graph-grounded) retrieval FIRST: enter from the jury survivors, traverse the
    # KG to the events that share their resolved entities / topics, classify those event TYPES,
    # aggregate. No cosine sweep of all telemetry → scales + scope is set by real relationships.
    if config.READ_EVENT_SCAN and config.EVENTS_INTELLIGENT:
        event_scan = events_mod.intelligent_scan(
            kg, query_text=query, survivor_ids=survivor_ids, focus_terms=focus,
            priority_integrations=priority_ix, anchor_window=_awin)
    # Fallback: the cosine+coherence scan (small corpora only — it walks telemetry in Python,
    # so the legacy scale guard still bounds it). Used only if the graph yielded too few events.
    _legacy_ok = config.EVENTS_LEGACY and len(kg.signals) <= config.EVENTS_LEGACY_MAX_ROWS
    if event_scan is None and config.READ_EVENT_SCAN and _legacy_ok:
        event_scan = events_mod.scan(
            kg, sc["query_emb"], focus_terms=focus, query_text=query,
            survivor_ids=survivor_ids, sub_questions=subs,
            priority_integrations=priority_ix,
            anchor_entities=(sc.get("anchors", {}).get("entities")
                             if config.RECALL_EVENT_REANCHOR else None),
            anchor_window=_awin)
    if event_scan is None and config.READ_EVENT_SCAN and not _legacy_ok:
        em.stage("events", "Counting telemetry matched to this investigation", "bar-chart",
                 status="done",
                 cot=(f"No graph-connected telemetry for this investigation, and the corpus "
                      f"({len(kg.signals)} signals) exceeds the cosine-scan ceiling. Exact counts "
                      "come from the measured M-lines instead."))
    if True:
        if event_scan:
            es = event_scan
            # remember EXACTLY these scoped records for follow-ups, then drop them from the shipped
            # object (they'd bloat the SSE detail + saved result + frontend). This is the memory the
            # 'what are those 63 successful events' follow-up reads back.
            _write_inv_events_cache(es.pop("scope_records", None), query)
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
            _audit = events_mod.telemetry_contract_summary(kg)
            _candidates = int(_audit.get("candidate_records") or 0)
            _roles = _audit.get("candidate_roles") or {}
            _role_text = ", ".join(f"{k}: {v}" for k, v in sorted(_roles.items()))
            em.stage("events", "Scanning scoped telemetry", "ruler", cot=(
                (f"No product/transaction telemetry passed the evidence contract"
                 + (f" ({_candidates} candidate stream records; {_role_text})" if _candidates else "")
                 + ". Narrative and engineering records remain available as qualitative evidence, "
                 "but are not counted as users, conversions, or a North-Star metric.")),
                detail={"skipped": True, "reason": "no_eligible_business_telemetry",
                        "telemetry_contract": _audit})

    # R7 bound (PCST)
    # Phase 3 — the PCST prize honors the jury, not just cosine: fused rank + consensus.
    for _s in red["survivors"]:
        _s["prize"] = _fused(_s["id"]) + config.BOUND_CONSENSUS_WEIGHT * float(_s.get("consensus", 0.0) or 0.0)
    bd = bound_mod.bound(kg, red["survivors"])
    em.stage("bound", "Bounding the evidence subgraph", "share-nodes", cot=(
        f"Stitched the survivors into a connected {bd['stats']['nodes']}-node subgraph "
        f"({bd['stats']['steiner_added']} bridging nodes) — a chain I can walk."),
        detail={"stats": bd["stats"]})

    # Completeness critic (Phase 6, flag-gated) — pull grounded evidence for any anchor entity
    # or priority integration with zero survivor coverage; loop-until-dry. Purely additive
    # (each pull goes through the same jury→reduce gate), so it only ever adds grounded records.
    if config.READ_CRITIC:
        from . import critic
        crit = critic.fill_gaps(kg, query, red["survivors"], hyps, ml, sc, int_plan,
                                on_round=lambda r: em.progress("critic", r, config.CRITIC_MAX_ROUNDS))
        if crit["added"]:
            red["survivors"] = red["survivors"] + crit["added"]
            red["stats"]["survivors"] = len(red["survivors"])
            bd = bound_mod.bound(kg, red["survivors"])
        em.stage("critic", "Checking coverage", "magnifying-glass", cot=(
            f"Checked for uncovered anchors/tools over {crit['rounds']} round(s); folded "
            f"{len(crit['added'])} additional grounded record(s) into the evidence."),
            detail={"added": len(crit["added"]), "rounds": crit["rounds"],
                    "gaps_remaining": crit["gaps_remaining"]})

    # R8 hypothesize (abductive, Mistral-Medium, reasons from the timeline + telemetry)
    r8 = inv.investigate(kg, query, subs, red, bd, event_scan=event_scan,
                         on_reasoning=_live("hypothesize", "Testing candidate explanations", "brain"))
    em.stage("hypothesize", "Testing candidate explanations", "brain", cot=r8["reasoning"], detail={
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
        em.stage("agent", "Checking candidate explanations in the graph", "magnifying-glass",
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
        em.stage("agent", "Candidate-evidence search complete", "magnifying-glass", status="done", cot=(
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
    dbt = debate_mod.debate(query, primary.get("statement", ""), r8["evidence_pack"],
                            on_reasoning=_live("debate", "Pressure-testing the verdict", "scale-balanced"))
    em.stage("debate", "Pressure-testing the verdict", "scale-balanced", cot=(
        "Weighing impact (PM) against causation-vs-correlation and what data is missing "
        "(Engineer) before I commit."),
        detail={"pm_view": dbt["pm_view"], "eng_view": dbt["eng_view"],
                "counter_evidence": dbt["counter_evidence"], "missing_data": dbt["missing_data"],
                "confidence": dbt["confidence"]},
        summary=dg("debate", {"confidence": dbt["confidence"],
                              "missing_data": dbt["missing_data"],
                              "counter_evidence": dbt["counter_evidence"][:4]}))

    # R10/R11 synthesize + NLI gate — full detective dossier → gpt-oss-120b.
    # Stream the model's REAL reasoning LIVE into the synth stage card as it thinks.
    # ── Phase 2 measure-then-write: AFTER the reasoner names a trigger, measure what the
    #    verdict needs (trigger-derived windows, per-integration counts/breakdowns) as
    #    receipt-carrying M-lines. Deterministic; failures degrade to honest notes.
    if getattr(config, "EVIDENCE_AGENT", False):
        try:
            from . import measure as _measure
            _pk = r8.get("evidence_pack") or {}
            _mw = _measure.run(kg, r8, _pk, red.get("survivors") or [], recall_window=None,
                               event_scan=event_scan)
            if _mw.get("measured"):
                _pk["measured"] = _mw["lines"]
                _pk["measure_receipts"] = [
                    {k: v for k, v in r.items() if k in ("tool", "value", "by", "rows", "recipe", "sql")}
                    for r in _mw.get("receipts", [])][:40]
                _pk["measure_window"] = _mw.get("window")
                _win_src = (_mw.get("window") or {}).get("source") or "no window"
                em.stage("measure", "Measuring the verdict's numbers", "calculator", status="done",
                         cot="\n".join(_mw["lines"][:10]),
                         summary=f"{len(_mw['lines'])} measured count(s) · {_win_src}")
            else:
                # M0 is a diagnostic explanation, not a number. Keep it visible in
                # the trace, but never label it as a measured count or feed it into
                # the evidence pack as quantitative support.
                _note = "\n".join(_mw.get("lines") or [
                    "No eligible product/transaction telemetry was available for measurement."])
                em.stage("measure", "No quantitative measurement available", "calculator", status="done",
                         cot=_note,
                         detail={"skipped": True, "reason": _mw.get("skip_reason") or "not_measurable"},
                         summary="No verified impact metric")
        except Exception as _e:
            em.stage("measure", "Measuring the verdict's numbers", "calculator", status="done",
                     cot=f"measurement pass skipped: {_e}")

    # ── EXTERNAL WEB SIGNAL (additive) — "what people are saying online". When the run was
    #    launched WITH external web data (the pre-investigation scrape wizard ingested scraped
    #    pages into this workspace KG as integration='web_scrape' BEFORE this run), scan those
    #    signals specifically and fold a grounded external-voice summary into the evidence pack
    #    (so the R10 answer can cite it) and into the result (so the initiative carries it).
    #    Dedicated pass, NOT recall/PPR — freshly-ingested scrape rows can be untopiced /
    #    frontier-locked-out, so this reads them straight from signal_clean by integration.
    #    Wrapped like the metric sidecar: an exception here NEVER loses a finished answer.
    external = {}
    # DEFAULT-ON (2026-07-26): EVERY investigation also reads the LAST scrape already sitting in this
    # workspace's KG, so external evidence collected once keeps paying off on later runs. Previously
    # this whole block was gated on READ_EXTERNAL_DATA=1 — set only by a run launched WITH a fresh
    # scrape — so a plain investigation never looked at scraped data the workspace already had.
    # READ_EXTERNAL_DATA=1 still means something: it widens the scan from the newest crawl to the
    # WHOLE scraped corpus (that run's scrape was collected specifically for this question).
    _external_data = os.environ.get("READ_EXTERNAL_DATA") == "1"
    _ext_sid = None
    if not _external_data:
        try:
            from . import external_signals as _ext_probe
            _ext_sid = _ext_probe.latest_scrape_id() or None
        except Exception:                                            # noqa: BLE001
            _ext_sid = None
    if _external_data or _ext_sid:
        em.stage("external_signal", "Reading what people say online", "globe", status="running",
                 cot=("Scanning the scraped external web sources ingested for this investigation…"
                      if _external_data else
                      "Checking what the last web scrape in your knowledge graph says about this…"))
        try:
            from . import external_signals as _ext_mod
            _ext_win = (r8.get("evidence_pack") or {}).get("measure_window")
            external = _ext_mod.external_scan(query, focus_terms=(subs or []) + focus,
                                              window=_ext_win, scrape_id=_ext_sid,
                                              # the default path reads a scrape crawled for some
                                              # OTHER question — it has to be on-topic to be used
                                              require_relevance=not _external_data)
            if external.get("present") and external.get("total"):
                _sum = _ext_mod.summary_line(external)
                if _sum:
                    (r8.setdefault("evidence_pack", {}))["external_summary"] = _sum
                # fold the real scraped nodes into the evidence pack as NLI-gated facts, so the
                # cited answer can reference verbatim external voices grounded to their source rows.
                _merge_agent_facts(kg, r8["evidence_pack"], {"nodes": external.get("_node_ids", [])})
                _nt = len(external.get("themes") or [])
                em.stage("external_signal",
                         f"{external['total']} external voices across {len(external.get('top_sources') or [])} sites",
                         "globe", status="done",
                         cot=("What people are saying online, scanned from the scraped external sources: "
                              + (_sum or f"{external['total']} mentions.")),
                         detail={"external_signals": external})
            else:
                em.stage("external_signal", "No external web signal found", "globe", status="done",
                         cot=("No scraped external mentions were available in the KG for this "
                              "investigation (the scrape found nothing usable, or none was requested)."),
                         detail={"external_signals": external})
        except Exception as _ee:
            print("external-signal scan skipped (non-fatal):", _ee)
            em.stage("external_signal", "External scan skipped", "globe", status="done",
                     cot=f"external-signal scan skipped: {_ee}")

    # ── Phase 3: evidence frame — the structured memory follow-ups inherit (frame ∩ query).
    #    Compact: scope integrations, the measured window, and every M-receipt recipe.
    try:
        _pk0 = r8.get("evidence_pack") or {}
        _surv_integs = sorted({(kg.get(x.get("id")) or {}).get("integration")
                               for x in (red.get("survivors") or []) if x.get("id")} - {None})
        r8["evidence_frame"] = {
            "query": query,
            "integrations": _surv_integs,
            "window": _pk0.get("measure_window"),
            "measured": (_pk0.get("measured") or [])[:20],
            "recipes": [r.get("recipe") for r in (_pk0.get("measure_receipts") or []) if r.get("recipe")][:30],
        }
    except Exception:
        r8["evidence_frame"] = {"query": query}

    # The cited answer is the point of the run — halting DURING synthesis wastes all the work
    # at 95% done (observed live: 596-record jury ate the budget, kimi halted mid-write).
    # Guarantee R10 a minimum runway whatever the front half consumed (extend-only).
    llm.extend_deadline_to(time.time() + config.SYNTH_MIN_RUNWAY_SEC)
    em.stage("synthesize", "Writing the cited answer", "file-pen", status="running",
             cot="Reasoning through the evidence…")
    _synth_emit = [0, 0.0]
    def _on_synth_reasoning(full):
        now = time.time()
        # Phase 4: char AND time throttled — full-text re-emission is quadratic in bytes,
        # so cap the event rate; the final stage event still carries the capped full CoT.
        if (len(full) - _synth_emit[0] >= config.SYNTH_COT_MIN_CHARS
                and now - _synth_emit[1] >= config.SYNTH_COT_INTERVAL_SEC):
            _synth_emit[0] = len(full)
            _synth_emit[1] = now
            em.stage("synthesize", "Writing the cited answer", "file-pen", status="running",
                     cot=full)                    # head-anchored: only GROWS (no sliding tail → no stutter)
    case = synth.synthesize(kg, query, r8, dbt, stage_digests=digests,
                            bound=bd, agent_out=agent_out, on_reasoning=_on_synth_reasoning)
    g = case["grounding"]
    _grounded = (f"NLI-checked: {g['entailed']}/{g['checked']} claims entailed"
                 + (f" ({int(g['pass_rate']*100)}% grounded)" if g['pass_rate'] is not None else ""))
    # ROOT-CAUSE FIX (regression 2026-07-14): the FINAL stage card MUST show the clean grounding
    # summary — the model's raw chain-of-thought (which some models like Nemotron 3 Ultra emit as
    # a huge "Let me analyze this investigation request carefully…" dump) is preserved in
    # `synth_reasoning` for anyone who wants it, but it is NOT the timeline card's summary. The
    # old code showed the raw reasoning when it was short — different models produced wildly
    # different stage cards for the same run.
    em.stage("synthesize", "Writing the cited answer", "file-pen",
             cot=_grounded,   # clean, consistent summary — the full CoT is in result.synth_reasoning
             detail={"grounding": g, "confidence": case["confidence"],
                     "causal_status": case.get("causal_status", "verified"),
                     "grounded_note": _grounded})

    # ── Scope-fidelity check ── if the user named a tool but the grounded evidence came
    # from OTHER tools (meaning-match drifted), or evidence is thin, be honest about it.
    surv_integrations = {}
    for s in red["survivors"]:
        ix = (kg.get(s["id"]) or {}).get("integration")
        if ix:
            surv_integrations[ix] = surv_integrations.get(ix, 0) + 1
    named_list = sc.get("named_integrations") or ([sc.get("named_integration")] if sc.get("named_integration") else [])
    named = named_list[0] if named_list else None
    named_count = sum(surv_integrations.get(n, 0) for n in named_list)
    total_surv = sum(surv_integrations.values()) or 1
    top_ints = [k for k, _ in sorted(surv_integrations.items(), key=lambda x: (-x[1], str(x[0])))[:3]]
    extra_caveat = None
    if named_list and (named_count / total_surv) < 0.34:  # the NAMED tools are a minority of the evidence
        _named_str = ", ".join(named_list)
        extra_caveat = (f"You asked about {_named_str}, but most grounded evidence is from "
                        f"{', '.join(top_ints) or 'other tools'} — treat the {_named_str} angle as tangential.")
        if case["confidence"] == "high":
            case["confidence"] = "medium"
    elif red["stats"]["survivors"] <= config.LOW_EVIDENCE_SURVIVORS:
        extra_caveat = (f"Only {red['stats']['survivors']} grounded record(s) supported this — "
                        f"limited evidence, lower certainty.")
    if extra_caveat:
        case["caveat"] = ((case.get("caveat") + " ") if case.get("caveat") else "") + extra_caveat
    # Phase 2 — failed-vote honesty: a provider 429/timeout storm must not silently delete
    # evidence. When more than JURY_ERROR_CAVEAT_FRAC of judged records lost ALL their votes,
    # the answer carries an explicit incompleteness caveat.
    _stj = red["stats"]
    if _stj.get("all_votes_failed", 0) > config.JURY_ERROR_CAVEAT_FRAC * max(1, _stj.get("judged", 0)):
        _vc = (f"{_stj['all_votes_failed']} of {_stj['judged']} candidate records could not be "
               f"judged (provider rate-limits/timeouts) — the evidence pool may be incomplete.")
        case["caveat"] = ((case.get("caveat") + " ") if case.get("caveat") else "") + _vc

    # R8/R8.5/R9 intentionally reason in hypotheses. Once R11 withholds a causal
    # verdict, replace their prior live cards with an explicit provisional record so
    # the timeline and the final answer tell the same truth in every query domain.
    _emit_causal_gate_trace(em, case, r8, agent_out, dbt)

    # assemble the case file
    sub_nodes = [_brief(kg, nid) for nid in bd["nodes"]]
    pack = r8["evidence_pack"]
    viz_result = {
        "route": "investigation", "query": query,
        "evidence_frame": r8.get("evidence_frame"),
        "root_cause": case["root_cause"],
        "confidence": case["confidence"],
        "causal_status": case.get("causal_status", "verified"),
        "primary": r8.get("primary"),
        "hypotheses": r8["hypotheses"],
        "timeline": pack.get("timeline"),
        "subgraph": {"nodes": sub_nodes, "edges": bd["edges"]},
        "events": event_scan,
        # Phase 1 — One Brain: the viz layer selects/tags timeline rows from the
        # reasoner's own citations + classifications, never raw retrieval order.
        "case_file": case.get("case_file"),
    }
    partial = {
        "route": "investigation", "query": query,
        "evidence_frame": r8.get("evidence_frame"),
        "sub_questions": subs,
        "topics": sc["topics"],
        "answer": case["narrative"],
        "root_cause": case["root_cause"],
        "confidence": case["confidence"],
        "causal_status": case.get("causal_status", "verified"),
        "evidence_chain": case["evidence_chain"],
        "ruled_out": case["ruled_out"],
        "missing_data": case["missing_data"],
        "counter_evidence": case["counter_evidence"],
        "caveat": case.get("caveat"),
        "case_file": case.get("case_file"),
        "hypotheses": r8["hypotheses"],
        "primary": r8.get("primary"),   # the LLM-chosen primary hypothesis ID (already in viz_result)
        # the COMPLETE per-ref fact map (ref → node_id + integration/stream + quote) + ref→node_id map —
        # so the Validate evidence drawer resolves EVERY hypothesis's evidence to a real node (full
        # metadata), not just the primary chain's. Grounded; nothing invented (built by build_evidence_pack).
        "facts": pack.get("facts") or [],
        "ref_to_id": pack.get("ref_to_id") or {},
        "timeline": pack.get("timeline"),
        "graph_chains": pack.get("graph_chains"),
        "subgraph": {"nodes": sub_nodes, "edges": bd["edges"]},
        "grounding": case["grounding"],
        "events": event_scan,
        "external_signals": external,     # "what people are saying online" (empty when not requested)
        "integration_plan": int_plan,
        "visualizations": [],
        "agent": {"summary": agent_out.get("summary", ""),
                  "findings": agent_out.get("findings", []),
                  "steps": [{"tool": s["tool"], "input": s["input"],
                             "thought": s.get("thought", "")} for s in agent_out.get("steps", [])]},
        "stage_digests": digests,
        "evidence_payload": case.get("evidence_payload"),   # E: the ONE payload sent to the LLM
        "synth_reasoning": case.get("reasoning"),           # gpt-oss real CoT (also the synth stage cot)
        "stats": {"candidates": len(node_ids), "survivors": red["stats"]["survivors"],
                  "judged": red["stats"]["judged"], "scorer": score.scorer_kind()},
    }
    # Phase 4: answer_ready is the LIVE event — ship it without the bulky evidence
    # payload (final + persistence still carry everything).
    em.answer_ready({k: v for k, v in partial.items() if k != "evidence_payload"})

    # R-Metric (ADDITIVE SIDECAR): the answer is already shipped above, so this can never
    # perturb any R0-R11 stage or the verdict. It derives ONE grounded North-Star tracking
    # metric for the diagnosed problem (full math + the value computed now = the Measure
    # baseline) from a CLOSED menu of real events, and writes it into `partial` so it rides
    # into `result` (line below) and persistence. Wrapped like viz — a failure NEVER loses a
    # finished answer.
    try:
        if getattr(config, "METRIC_DERIVE", False):
            from . import metric as _metric_mod
            _pkm = r8.get("evidence_pack") or {}
            # derive the 4-metric SET (north-star MAIN + 2 SUPPORTING + 1 EXTERNAL-definition) when
            # METRIC_SET_ENABLE, else the single north-star. Either way the RETURN is the north-star
            # object (top-level = compat); the set nests in tracking_metric.metric_set. The external
            # slot's VALUE is filled in-process by the server (this subprocess can't see the scrape corpus).
            _derive = (_metric_mod.derive_metric_set
                       if getattr(config, "METRIC_SET_ENABLE", True)
                       else _metric_mod.derive_tracking_metric)
            tracking_metric = _derive(
                kg, query, partial, event_scan, cache_sig=_kg_sig,
                measure_window=_pkm.get("measure_window"),
                measured_receipts=_pkm.get("measure_receipts"))
            if tracking_metric:
                partial["tracking_metric"] = tracking_metric        # top-level = north-star (compat)
                em.metric_derived(tracking_metric)                  # rides the whole set (nested)
    except Exception as _me:
        print("tracking-metric sidecar failed (non-fatal):", _me)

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

    try:
        visualizations = viz_mod.build_all_visualizations(
            kg, query, pack, viz_result, on_stage=_on_viz_stage)
    except Exception as _ve:                     # Phase 4: never lose a finished answer to viz
        print("viz build failed (non-fatal):", _ve)
        visualizations = []

    result = {**partial, "visualizations": visualizations}
    # GROUNDED charts keyed by type, for the LLM-placed [[CHART:ref]] markers in the answer.
    # The model only CHOSE which/where; the data here is the same pre-computed grounded viz.
    result["charts"] = {v.get("type"): v for v in (visualizations or []) if v.get("type")}
    # Phase 1 / FIX 2 — marker contract ENFORCED: any [[CHART:x]] whose panel was not
    # actually built is stripped from the shipped answer (no dangling markers, no silent
    # null renders). Menu/build gates are aligned upstream; this is the hard guarantee.
    _built = set(result["charts"])
    result["answer"] = re.sub(
        r"[ \t]*\[\[CHART:([a-z_]+)\]\][ \t]*\n?",
        lambda m: m.group(0) if m.group(1) in _built else "",
        result.get("answer") or "")
    # R12 Report Composer (additive, deterministic, code-only). Wrapped so a composer
    # failure can NEVER break the investigation — the report is a best-effort extra.
    try:
        if config.SHIP_REPORT:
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
    from . import embed_client as embedder   # warm-worker embedding (falls back to local)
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
    # Server-spawned runs are non-interactive and were being killed mid-synthesis by a
    # stray external SIGINT. Ignore it; the server controls this process with SIGKILL.
    import os as _os, signal as _signal
    if _os.environ.get("READ_SERVER_SPAWN") == "1":
        _signal.signal(_signal.SIGINT, _signal.SIG_IGN)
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
