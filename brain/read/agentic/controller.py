"""controller.py — the agentic investigator's orchestration layer.

WHAT THIS FILE OWNS
--------------------
Everything the tool belt (`tools.py`) and doctrine (`prompt.py`) do NOT: building the
per-run session (`tools.AgentCtx`), assembling the system prompt, picking + driving the
tool-calling model via `agentloop.loop.run(...)` restricted to EXACTLY the 11 registered
tools, relaying the loop's live events onto the SAME NDJSON stage-event stream
`investigate_all.py` emits (so the server/frontend need no change), enforcing the wall-clock
budget as the single stop authority (I8), and guaranteeing every run ends with either a real
locked-kernel answer, an honest no-data/no-conclusion result, or an honest halted result —
never a fabricated one, and never a lost answer.

WHY THE HEAVY LIFTING ALREADY LIVES ELSEWHERE
-----------------------------------------------
`tools.py` (already built + tested, same directory) registers the exact 11-tool belt from the
build spec and owns the LOCKED KERNEL itself: its `finish_investigation` handler is what
actually calls `bound.bound` -> `investigate.investigate` -> `debate.debate` ->
`synthesize.synthesize` over the accumulated, jury-gated survivor set (I1/I2/I3/I5/I6/I7/I10
are enforced THERE, at the tool-call boundary, not here). This file therefore does not
reimplement synthesis, confidence, or the grounding gate — it drives the loop that calls those
tools and makes sure the kernel always runs, even when the model never explicitly asks for it.

THE ONE THING THIS FILE MUST GUARANTEE ON ITS OWN (I8)
---------------------------------------------------------
`llm.set_deadline()` / `llm.HaltError` is the wall-clock stop authority every brain/read/llm.py
call already honors (jury, hypothesize, debate, synthesize — all reached via tools.py). This
file (a) sets that deadline once, at the top of a run, (b) gives the agentic LOOP its own
independent turn/time budget (`agentloop.loop.run`'s `max_turns`/`max_sec` — a SEPARATE clock
from the deadline above, exactly like every other agent lane in this codebase), (c) extends the
brain deadline with a guaranteed runway the MOMENT `finish_investigation` is about to run its
kernel (mirroring `investigate_all.run`'s own `SYNTH_MIN_RUNWAY_SEC` reservation, via a
generator-pause interception described below), and (d) if the loop ends without a result —
whether the model never called `finish_investigation`, or it hit the turn/time cap, or the
model just stopped — CALLS finish_investigation itself with an honest "auto-finalized" hint so
every run still gets an evidence-gated, structurally-derived answer (or the honest no-data
result) rather than silence.

EVENT-STREAM CONTRACT
----------------------
Every event this module (or anything it drives) puts on the wire goes through the SAME
`investigate_all.Emitter` this file imports and reuses verbatim — `em.stage/progress/note/
answer_ready/final/metric_derived`. `tools.AgentCtx(emit=...)` is handed a small bridge
function that forwards each tool-emitted `{"type":"stage"|"answer_ready",...}` dict straight
onto `em` (patching `result.route` to `"investigation"` for frontend/server compatibility,
since `tools.py`'s own kernel labels its route `"agentic"` — an intentional, honest distinction
kept internally but normalized here for drop-in NDJSON compatibility). The loop's OWN event
stream (`reasoning`/`content`/`step`/`tool_calls`/`exhausted`) is a *different* vocabulary
(shared with the chat agent lane, not with `investigate_all`'s NDJSON contract) — this file
translates only `reasoning`/`content` into a throttled running "agent_loop" stage card and
otherwise deliberately does not forward it (the `stage`/`answer_ready` dicts already went out
via the `ctx.emit` bridge the instant the tool produced them — forwarding them AGAIN from the
loop's own relay would double-emit every stage card).
"""
from __future__ import annotations

import os
import time

from agentloop import loop as agentloop_loop
from agentloop import registry as agentloop_registry

from ... import config as brain_config
from .. import llm as llm_mod
from .. import investigate_all as _inv_all       # Emitter — reused verbatim, byte-identical NDJSON shape
from . import prompt as prompt_mod
from . import tools as agent_tools

Emitter = _inv_all.Emitter

# ── knobs (all additive; nothing here touches brain/config.py) ──────────────────────────────
DEFAULT_MAX_TURNS = int(os.environ.get("READ_AGENTIC_MAX_TURNS", "20"))
# The agentic LOOP's own wall clock (agentloop's independent max_sec, separate from the brain
# llm.py deadline below) — defaults to the FULL investigation budget; the kernel still gets its
# own guaranteed extension on top of that (see KERNEL_RESERVE_SEC), matching how
# investigate_all.run reserves SYNTH_MIN_RUNWAY_SEC for R10 regardless of what the front half spent.
LOOP_MAX_SEC_ENV = os.environ.get("READ_AGENTIC_LOOP_MAX_SEC")
# Guaranteed runway for the locked kernel (bound -> investigate -> debate -> synthesize) once
# finish_investigation fires, EXTEND-ONLY on top of whatever the exploration phase already
# consumed — the exact `investigate_all.run` doctrine (`llm.extend_deadline_to`), reused here.
KERNEL_RESERVE_SEC = float(os.environ.get("READ_AGENTIC_KERNEL_RESERVE_SEC",
                                           str(brain_config.SYNTH_MIN_RUNWAY_SEC)))
DEFAULT_PROVIDER = os.environ.get("READ_AGENTIC_PROVIDER", "fireworks")
DEFAULT_MODEL = os.environ.get(
    "READ_AGENTIC_MODEL",
    os.environ.get("FIREWORKS_DEEPSEEK_MODEL", "accounts/fireworks/models/deepseek-v4-flash"))
DEFAULT_EFFORT = os.environ.get("READ_AGENTIC_EFFORT", "high")


# ─────────────────────────────────────────────────────────────────────────────────────────
# model spec — the SEPARATE model universe driving the tool-calling loop itself (via
# agentloop/webtool.providers). The stages the loop's tools WRAP (jury/hypothesize/debate/
# synthesize) run on their OWN existing brain/read/llm.py chain (Mistral jury + the product
# fallback chain), untouched by anything here — this is intentionally two independent
# provider paths, exactly as the rest of the codebase already runs them side by side.
# ─────────────────────────────────────────────────────────────────────────────────────────
def _model_spec(effort=None):
    provider = (DEFAULT_PROVIDER or "fireworks").strip().lower()
    eff = str(effort or DEFAULT_EFFORT or "high").strip().lower()
    # I4 — temp=0 + a fixed seed on every stage; the ONE exception (final synthesis prose) is
    # `synthesize.py`'s own call, which sets its own temperature and is untouched by this spec.
    extra = {"seed": brain_config.LLM_SEED, "temperature": 0.0}
    if provider in ("fireworks", "nvidia"):
        extra["reasoning_effort"] = eff
    elif provider == "openrouter":
        extra["reasoning"] = {"effort": eff}
    spec = {"provider": provider, "id": DEFAULT_MODEL, "extra": extra}
    max_tokens = os.environ.get("READ_AGENTIC_MAX_TOKENS")
    if max_tokens:
        try:
            spec["max_tokens"] = int(max_tokens)
        except ValueError:
            pass
    return spec


def _bridge_emit(em):
    """`tools.AgentCtx(emit=...)` callback: forward a tool-emitted event dict onto `em`
    verbatim, stamping the SAME elapsed-time convention every other stage on this stream uses,
    and normalizing a shipped result's `route` to `"investigation"` (tools.py's kernel labels
    its own route `"agentic"` — an honest internal distinction; normalized here ONLY for
    drop-in compatibility with server.py/frontend consumers that key off that field). Never
    raises — a broken emitter can never break a tool call (mirrors `tools.py`'s own `ctx.emit`
    try/except discipline, belt-and-suspenders)."""
    def _fn(ev):
        try:
            ev2 = dict(ev)
            ev2["t"] = round(time.time() - em.t0, 2)
            res = ev2.get("result")
            if ev2.get("type") == "answer_ready" and isinstance(res, dict):
                res = dict(res)
                res["route"] = "investigation"
                ev2["result"] = res
            em._send(ev2)          # noqa: SLF001 — the Emitter's own send/record primitive, reused as designed
        except Exception:
            pass
    return _fn


def _auto_finish(ctx, reason):
    """Call the registered `finish_investigation` handler directly (the SAME code path the
    model itself would trigger), with an honest 'auto-finalized' hint, when the loop ends
    without the model having called it. Drains the handler's generator so its side effects
    (`ctx.final_result`, the `answer_ready` emit) land exactly as they would for a real call.
    Never raises — if the kernel itself can't run (e.g. the deadline is already blown), the
    handler's own try/except degrades to a `[TOOL ERROR]` string and simply leaves
    `ctx.final_result` unset, which the caller handles (see `_finalize`)."""
    h = agentloop_registry.handler("finish_investigation")
    if h is None:
        return
    args = {"root_cause": "", "confidence_reason": f"(auto-finalized: {reason})", "citations": []}
    try:
        for _ev in h(args, []):
            pass
    except Exception:
        pass


def _halted_result(query, em):
    """Byte-identical wording to `investigate_all.run`'s own halted path (I8) — a stalled/rate-
    limited reasoning endpoint gets one honest message, never a degraded fabricated answer."""
    elapsed = round(time.time() - em.t0)
    msg = (f"⏳ I halted this investigation after about {elapsed}s — the reasoning model "
           f"endpoint is rate-limited right now, so finishing would only produce a partial, "
           f"low-confidence answer. Nothing was fabricated. Please try again in a moment.")
    em.stage("halted", "Investigation halted — endpoint rate-limited", "clock",
             status="done", cot=msg)
    return {"route": "investigation", "query": query, "halted": True, "answer": msg,
            "confidence": "none", "root_cause": None, "causal_status": "no_data",
            "evidence_chain": [], "ruled_out": [], "missing_data": "", "counter_evidence": [],
            "hypotheses": [], "primary": None, "timeline": [], "stats": {}, "case_file": None,
            "sub_questions": [], "topics": [],
            "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}


def _noconclusion_result(query, em, ctx):
    """Honest fallback for the (rare) case where the loop ended, the deadline is NOT blown, and
    the kernel still could not produce `ctx.final_result` (e.g. a non-Halt exception inside the
    kernel's own try/except in `tools.py`). Never fabricates a verdict — same doctrine as the
    halted path, phrased for a different cause."""
    survivors = list(getattr(ctx, "survivors", None) or [])
    # HONESTY SPLIT (measured need): "no grounded evidence" and "found evidence but the write-up
    # failed" are materially DIFFERENT claims, and conflating them understates what we actually
    # hold. Observed live: the gate produced 4 grounded survivors, then the synthesis model
    # returned empty 6× in a row ("deepseek-v4-flash returned empty → falling back") — reporting
    # that as "no grounded conclusion" would have thrown away real, gated evidence and told the
    # user something false about their data. So when survivors exist we SAY so and hand them over.
    if survivors:
        lines = []
        for s in survivors[:12]:
            try:
                lines.append(f"- {ctx.kg.label(s['id'])[:160]}")
            except Exception:
                lines.append(f"- {s.get('id')}")
        msg = ("I found grounded evidence but could not complete the written analysis — the "
               "reasoning model did not return a usable response. Nothing was fabricated. Here "
               f"are the {len(survivors)} record(s) that passed the evidence gate:\n\n"
               + "\n".join(lines)
               + "\n\nRe-running usually completes the write-up; the retrieval above is already done.")
        em.stage("partial_evidence", "Evidence gated, synthesis unavailable", "magnifying-glass",
                 status="done", cot=(f"{len(survivors)} grounded survivor(s) held; the synthesis "
                                     f"model was unavailable, so the evidence is returned raw "
                                     f"rather than discarded."),
                 detail={"survivors": len(survivors)})
    else:
        msg = ("I explored the connected knowledge graph but the investigation did not reach a "
               "grounded conclusion. Nothing was fabricated — try narrowing the question (a "
               "specific tool, time frame, or metric) or asking again.")
        em.stage("no_evidence", "Investigation did not conclude", "magnifying-glass",
                 status="done", cot=msg)
    budget = getattr(ctx, "budget", None) or {}
    scope = getattr(ctx, "scope", None) or {}
    # Reflect what we actually hold: gated survivors ARE an evidence chain even when the prose
    # step failed, so they ship as citations rather than being silently dropped to [].
    _chain = []
    for s in survivors[:20]:
        try:
            _chain.append({"cite": s.get("id"), "node_id": s.get("id"),
                           "claim": ctx.kg.label(s["id"])[:200],
                           "entailed": None, "nli_score": None, "timestamp": None})
        except Exception:
            pass
    return {"route": "investigation", "query": query, "answer": msg, "root_cause": None,
            "confidence": "none",
            "causal_status": ("evidence_only" if survivors else "no_data"),
            "evidence_chain": _chain,
            "ruled_out": [], "counter_evidence": [],
            "missing_data": "The investigation ended before the locked synthesis kernel could run.",
            "hypotheses": list(getattr(ctx, "hypotheses", None) or []), "primary": None,
            "timeline": [], "no_evidence": (not survivors),
            "stats": {"survivors": len(survivors), "tool_calls": budget.get("calls", 0)},
            "case_file": None, "sub_questions": [], "topics": scope.get("topics", []),
            "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}


def _drive_loop(em, gen):
    """Consume the agentloop generator, relaying its REASONING/CONTENT deltas onto a single
    throttled running "agent_loop" stage card (mirroring `investigate_all._investigate`'s own
    `_live()` head-anchored-buffer pattern, so the cadence/shape matches everywhere else on
    this stream). Also intercepts the exact moment `finish_investigation` starts running (its
    FIRST yielded `step` event, before the handler's own deadline check) to extend the brain
    deadline with the kernel's guaranteed runway — a Python generator is paused at that yield
    until this loop asks for the next item, so the extension lands before the kernel's own
    LLM calls fire. Never lets a provider/transport exception here crash the whole run — that
    is exactly the kind of failure `_auto_finish` + the no-conclusion/halted fallbacks exist
    to degrade gracefully from."""
    reasoning_buf, content_buf = [], []
    r_state, c_state = [0, 0.0], [0, 0.0]

    def _flush(buf, state):
        full = "".join(buf)
        now = time.time()
        if (len(full) - state[0] >= brain_config.STAGE_COT_MIN_CHARS
                and now - state[1] >= brain_config.STAGE_COT_INTERVAL_SEC):
            state[0], state[1] = len(full), now
            cap = brain_config.STAGE_COT_MAX_CHARS
            em.stage("agent_loop", "Investigator agent — reasoning", "brain", status="running",
                     cot=(full[:cap] + "…") if len(full) > cap else full)

    try:
        for ev in gen:
            if not isinstance(ev, dict):
                continue
            et = ev.get("type")
            if et == "reasoning":
                reasoning_buf.append(str(ev.get("delta") or ""))
                _flush(reasoning_buf, r_state)
            elif et == "content":
                content_buf.append(str(ev.get("delta") or ""))
                _flush(content_buf, c_state)
            elif et == "step":
                step = ev.get("step") or {}
                if str(step.get("title") or "").strip().lower() == "finishing investigation":
                    # I8 runway guarantee for the agent-initiated finish path (the auto-finish
                    # fallback below does the same for the loop-ended-without-a-call path).
                    llm_mod.extend_deadline_to(time.time() + KERNEL_RESERVE_SEC)
            elif et == "exhausted":
                em.note("The model produced no usable answer this round; the investigation continues.")
            # "stage"/"answer_ready" already streamed live via the ctx.emit bridge the instant
            # the tool produced them; "tool_calls"/"done" carry nothing this stream renders.
    except llm_mod.HaltError:
        raise
    except Exception as e:                                        # noqa: BLE001 — never crash the run
        em.note(f"agent loop stopped early ({type(e).__name__}: {e}); finalizing with what was gathered.")

    cap = brain_config.STAGE_COT_MAX_CHARS
    full_r = "".join(reasoning_buf)
    if full_r:
        em.stage("agent_loop", "Investigator agent — reasoning", "brain", status="done",
                 cot=(full_r[:cap] + "…") if len(full_r) > cap else full_r)


def run_investigation(query, context="", emit=None, db=None, budget_sec=None, cancel_fn=None):
    """Drive one agentic investigation over the workspace knowledge graph.

    Builds a fresh `tools.AgentCtx` bound to `db` (or the `BRAIN_DB` env var — I9, resolved by
    `KGStore` exactly like every other read-path entrypoint), registers the 11-tool belt, and
    drives `agentloop.loop.run(...)` restricted to exactly those tools with a plan-first system
    prompt (`prompt.assemble`). Streams the SAME NDJSON stage-event vocabulary
    `investigate_all.run` does via `emit` (an `investigate_all.Emitter`-shaped object; one is
    built when omitted) and returns the final case-file-shaped result dict — real, honest
    no-data, honest no-conclusion, or honest halted, but never a fabricated answer (I7/I8).
    """
    em = emit or Emitter(stream=True)
    query = (query or "").strip()
    if not query:
        res = {"answer": "Ask me a question about your data.", "route": "chat"}
        em.final(res)
        return res

    budget_sec = float(budget_sec or os.environ.get("READ_AGENTIC_BUDGET_SEC")
                       or brain_config.INVESTIGATION_BUDGET_SEC)
    llm_mod.set_deadline(time.time() + budget_sec)
    try:
        return _run(query, context, em, db, budget_sec, cancel_fn)
    except llm_mod.HaltError:
        res = _halted_result(query, em)
        em.final(res)
        return res
    finally:
        llm_mod.clear_deadline()


def _run(query, context, em, db, budget_sec, cancel_fn):
    em.stage("router", "Starting the agentic investigation", "brain", status="done", cot=(
        "This question needs graph-grounded root-cause investigation over the connected tools "
        "— driving the agentic tool belt (11 tools, plan-first) over a bounded, seed-driven "
        "view of the knowledge graph, rather than the fixed pipeline."))
    em.stage("load", "Connecting to the knowledge graph", "database", status="running",
             cot="Resolving the workspace KG store (bounded, seed-driven — nothing is bulk-loaded).")
    ctx = agent_tools.AgentCtx(db=db, query=query, emit=_bridge_emit(em))
    try:
        stats = ctx.store.stats()
    except Exception:
        stats = {}
    em.stage("load", "Knowledge graph ready", "database", status="done",
             cot=(f"{stats.get('nodes', 0):,} nodes · {stats.get('edges', 0):,} edges available "
                  f"(fetched lazily as the agent investigates)." if stats else
                  "Knowledge graph store ready."), detail=stats)

    agent_tools.register_all(ctx)

    system_prompt = prompt_mod.assemble(ctx)
    user_msg = ((f"RECENT CONVERSATION (context for this investigation):\n{context}\n\n"
                 if context else "") + f"Investigate: {query}")
    msgs = [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_msg}]

    spec = _model_spec()
    loop_max_sec = float(LOOP_MAX_SEC_ENV) if LOOP_MAX_SEC_ENV else budget_sec

    gen = agentloop_loop.run(spec, msgs, tool_names=list(agent_tools.TOOL_NAMES),
                             cancel_fn=cancel_fn, max_turns=DEFAULT_MAX_TURNS,
                             max_sec=loop_max_sec)
    _drive_loop(em, gen)

    if ctx.final_result is None:
        # I11/I7 — the loop ended without the model concluding (never called
        # finish_investigation, or hit the turn/time cap). Run the SAME locked kernel it would
        # have, with an honest hint, so every run still gets a real evidence-gated answer.
        llm_mod.extend_deadline_to(time.time() + KERNEL_RESERVE_SEC)
        _auto_finish(ctx, "the agent's turn/time budget was reached without an explicit conclusion")

    if ctx.final_result is None:
        halted = False
        try:
            llm_mod._check_deadline()                      # noqa: SLF001 — the deadline authority itself
        except llm_mod.HaltError:
            halted = True
        except Exception:
            pass
        result = _halted_result(query, em) if halted else _noconclusion_result(query, em, ctx)
    else:
        result = dict(ctx.final_result)
        result["route"] = "investigation"          # normalize for drop-in NDJSON/frontend compatibility

    em.final(result)
    return result
