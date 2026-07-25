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
import re
import threading
import time

import numpy as np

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
# Fraction of the run budget the EXPLORATION loop may spend. The remainder is what lets the
# locked kernel (bound -> investigate -> debate -> synthesize) actually run. Measured: at 1.0
# the loop timed out mid-exploration (302.6s/300s) and never concluded.
EXPLORE_FRACTION = float(os.environ.get("READ_AGENTIC_EXPLORE_FRACTION", "0.6"))
# An agentic run does strictly more work than the fixed pipeline (N tool calls, each with its own
# model round-trip), so it gets its OWN default budget instead of inheriting the fixed pipeline's
# 300s. brain/config.INVESTIGATION_BUDGET_SEC is left untouched — the legacy path is unaffected.
DEFAULT_BUDGET_SEC = float(os.environ.get("READ_AGENTIC_BUDGET_SEC", "900"))
DEFAULT_PROVIDER = os.environ.get("READ_AGENTIC_PROVIDER", "fireworks")
DEFAULT_MODEL = os.environ.get(
    "READ_AGENTIC_MODEL",
    os.environ.get("FIREWORKS_DEEPSEEK_MODEL", "accounts/fireworks/models/deepseek-v4-flash"))
DEFAULT_EFFORT = os.environ.get("READ_AGENTIC_EFFORT", "high")

# ─────────────────────────────────────────────────────────────────────────────────────────
# P2 fix — semantic clustering threshold for grouping survivors that confirmed no hypothesis
# into candidate "findings" (replaces the old integration/entity_type fallback bucket, which
# reported "Jira / Zendesk / Intercom" as three separate findings when all three were records
# about the SAME real problem — a data SOURCE is not a problem). Survivors already live in the
# shared 768-d embedding space every other semantic path in this codebase trusts
# (`kg_nodes.embedding` via `KGStore`'s ANN index — I3, cosine only, no model call, no network).
#
# CLAUDE.md §6 measured that space on a controlled two-phrase comparison: >=0.85 = same topic
# reworded, 0.55-0.85 = related siblings under one umbrella, <0.45 = unrelated. MEASURED HERE,
# separately, on real noisy production survivors (a genuine cross-tool "upgrade-fee refund"
# incident spanning jira/github/zendesk/intercom/slack, from the live `atmos_kg` — see this
# module's own test harness for the exact ids/numbers): every pair WITHIN that one real problem
# scored 0.51-0.73 cosine, while every pair AGAINST an unrelated bluetooth/sync incident topped
# out at 0.43 and against an unrelated lab-results incident topped out at 0.42. Real cross-tool,
# cross-author text about one incident sits lower than the clean two-phrase "same topic" band
# CLAUDE.md measured, but stays well clear of "unrelated" — so the default here is calibrated
# against the messier real-world case, not the clean one. 0.50 sits in the measured gap: at or
# below every real within-problem pair observed, above every real cross-problem pair observed.
# Exposed as a knob rather than baked into the clustering logic.
# ─────────────────────────────────────────────────────────────────────────────────────────
THEME_CLUSTER_COSINE = float(os.environ.get("READ_AGENTIC_THEME_COSINE", "0.50"))


# ─────────────────────────────────────────────────────────────────────────────────────────
# V1 — STRUCTURAL HANG BUSTER (2026-07-25). ROOT-CAUSE FINDING (verified by reading, not
# guessed): a live run froze permanently right after `verify_claim` and never produced ANY
# terminal event. Two existing clocks LOOK like they should have prevented this and do not:
#   - `llm.set_deadline()`/`HaltError` (I8) is checked ONLY at `_check_deadline()` calls made
#     BEFORE a NEW LLM call starts (`brain/read/llm.py` — every call site does this). It
#     cannot interrupt a call ALREADY in flight, and it never bounds a NON-LLM operation at
#     all (an ArcadeDB query in `KGStore`/`LazyKG`, an embedder forward pass, a DeBERTa-NLI
#     scoring call inside `verify_claim`'s `verifier.entailment_scores`) — none of those ever
#     call `_check_deadline()`.
#   - `agentloop.loop.run`'s `max_sec` wall clock (`agentloop/loop.py`) is checked ONLY at the
#     TOP of the per-turn `for _turn in range(_max_turns)` loop and between individual tool
#     calls inside a batch — never DURING a single `stream()` call to the model provider or a
#     single tool execution. Provider reads DO carry an httpx read-timeout
#     (`config.MODEL_TIMEOUT`, 120s) but that bounds the GAP between bytes, not the total
#     call — and a non-LLM tool call (an ArcadeDB read, an embedder call) carries NO timeout
#     at all in this codebase. So a single wedged call — of ANY kind, LLM or not — can block
#     `for ev in gen:` (this module's `_drive_loop`) or `for _ev in h(args, []):` (this
#     module's `_auto_finish`) forever, and NEITHER existing clock ever fires, because
#     neither one is ever given a chance to run again until that one blocking call returns.
#
# Python has NO safe way to force-terminate a live thread from the outside, so the fix is not
# "make the stuck call time out" (this module doesn't own the code that would block) — it is
# to stop WAITING on it. Two independent layers, both owned entirely by this file:
#
#   Layer 1 (`_run_watchdog`) — an ABSOLUTE wall-clock ceiling on the WHOLE run (setup +
#   exploration + the finishing kernel), enforced by a driving thread that is completely
#   separate from whatever might be stuck. Past the ceiling it stops waiting, ships the
#   honest halted result itself, and ABANDONS the worker (a daemon thread — it can never
#   block process exit, and it may keep running in the background; `_seal_emitter` stops it
#   from being able to emit anything onto the stream after we've already shipped the one
#   terminal event the stream contract expects). This alone is enough to guarantee V1's
#   requirement — a terminal `final` event, always — no matter WHAT is stuck or where.
#
#   Layer 2 (`_bounded_iter`) — makes recovery FAST instead of merely GUARANTEED: a single
#   `next()` pull off the agent loop's generator (one model turn, or one tool call executing
#   to completion) is itself capped, in its OWN short-lived thread. A wedged single step now
#   costs at most its own cap instead of the whole run's budget. Once a step is abandoned the
#   generator that produced it is NEVER touched again (Python cannot safely resume a
#   generator whose frame is still active on a thread we gave up on — that raises "generator
#   already executing", or worse) — the caller degrades exactly as it already does for any
#   other early loop exit.
# ─────────────────────────────────────────────────────────────────────────────────────────
# Grace on top of `budget_sec` before Layer 1 gives up — generous enough that a HEALTHY run
# legitimately using its whole budget (explore + the up-to-KERNEL_RESERVE_SEC kernel tail) is
# never cut short by this outer net; it exists purely to catch the "never returns at all" case.
HARD_DEADLINE_GRACE_SEC = float(os.environ.get("READ_AGENTIC_HARD_GRACE_SEC", "60"))
# How often Layer 1 polls the worker + checks whether the stream has gone quiet.
WATCHDOG_POLL_SEC = float(os.environ.get("READ_AGENTIC_WATCHDOG_POLL_SEC", "5"))
# If NOTHING has been emitted for this long, send one heartbeat note so the UI is never
# silently dead while Layer 1 waits (distinct from a real stage — just a "still here" pulse).
HEARTBEAT_IDLE_SEC = float(os.environ.get("READ_AGENTIC_HEARTBEAT_SEC", "20"))
# Layer 2 cap for one EXPLORATION step (one model turn or one tool call via `_drive_loop`).
# Generous vs. any single legitimate LLM/tool call (MODEL_TIMEOUT=120s + retries, or one KG
# query) but far short of the whole budget, so a wedged single step fails fast.
EXPLORE_STEP_MAX_SEC = float(os.environ.get("READ_AGENTIC_STEP_MAX_SEC", "180"))
# Layer 2 cap for the FINISH step (`_auto_finish` draining `finish_investigation`'s handler).
# That handler yields ONCE at the start, then runs its ENTIRE bound->investigate->debate->
# synthesize chain before its second (final) yield — i.e. ONE `next()` pull legitimately
# spans everything KERNEL_RESERVE_SEC already reserves runway for. Its cap must cover that
# real work (still finite — a genuine infinite loop inside the kernel is bounded, just
# generously), so it gets its own larger budget instead of EXPLORE_STEP_MAX_SEC.
FINISH_STEP_MAX_SEC = float(os.environ.get("READ_AGENTIC_FINISH_STEP_MAX_SEC",
                                            str(KERNEL_RESERVE_SEC + 120.0)))


class _StepTimeout(Exception):
    """Layer 2 (V1): a single `next()` pull from a generator exceeded its time cap. The
    generator is now PERMANENTLY abandoned by the caller — see the module note above. Every
    caller treats this exactly like any other early exit: never crashes, never fabricates."""


def _bounded_iter(gen, step_cap_sec, hard_deadline_ts):
    """Yield items from `gen` one at a time, each pulled in its OWN short-lived daemon thread
    with a hard cap of `min(step_cap_sec, time left until hard_deadline_ts)`. See the V1
    module note above for why this — and not `llm.py`'s deadline or `agentloop.loop`'s
    `max_sec` — is what actually bounds a single already-blocking call. On a timeout raises
    `_StepTimeout` and NEVER calls `next()` on `gen` again (the abandoned pull-thread may
    still be running; CPython's GIL means any further mutation it makes to shared state is
    still memory-safe — individual attribute/list assignments are atomic at the bytecode
    level — so the only residual risk is a caller elsewhere reading a slightly stale value,
    never corruption or a crash).

    `step_cap_sec` may be a plain number OR a zero-arg callable re-evaluated on every pull —
    `_drive_loop` uses the callable form so it can widen the cap mid-stream the instant it
    sees the model's own "Finishing investigation" step (the very next pull is then the
    kernel's one long call, not another short exploration step)."""
    SENTINEL = object()
    while True:
        cap_val = step_cap_sec() if callable(step_cap_sec) else step_cap_sec
        remaining = hard_deadline_ts - time.time()
        if remaining <= 0:
            raise _StepTimeout("hard wall-clock deadline reached")
        cap = max(0.5, min(cap_val, remaining))
        box = {}

        def _pull():
            try:
                box["item"] = next(gen)
            except StopIteration:
                box["item"] = SENTINEL
            except Exception as e:                                    # noqa: BLE001 — relay, never swallow
                box["exc"] = e

        t = threading.Thread(target=_pull, name="agentic-step-pull", daemon=True)
        t.start()
        t.join(timeout=cap)
        if t.is_alive():
            raise _StepTimeout(f"a single step exceeded its {cap:.0f}s cap")
        if "exc" in box:
            raise box["exc"]
        if box.get("item") is SENTINEL:
            return
        yield box["item"]


def _seal_emitter(em):
    """After the one terminal `final` event has shipped, permanently silence any FURTHER
    emission on this Emitter. V1's Layer 1 may leave an ABANDONED worker thread still running
    in the background (there is no safe way to force-kill a live Python thread) — without
    this it could still emit a stray stage/note/final event after we've already delivered
    the terminal event the NDJSON stream contract expects (exactly one `final`). Each
    investigation gets its own fresh `Emitter` (verified: every caller constructs one per
    run), so sealing it here can never affect an unrelated run. Idempotent; never raises."""
    try:
        em._send = lambda _ev: None            # noqa: SLF001 — deliberate, permanent no-op
    except Exception:
        pass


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
                res = _linkify_citations(dict(res))     # (F3) -> [label](kg://node/<id>)
                res["route"] = "investigation"
                ev2["result"] = res
            em._send(ev2)          # noqa: SLF001 — the Emitter's own send/record primitive, reused as designed
        except Exception:
            pass
    return _fn


# Reference markers the narrative writer emits, e.g. "(F3)", "F12", "(E4)". `reasoner_prompt.py`
# (the SUCCESSFUL-path narrative prompt) numbers its evidence this way and the `evidence_chain`
# already carries the F# -> node_id mapping — nothing was turning one into the other.
# MUST NOT consume a LONE opening paren. The first version was `\(?\b([FE])(\d{1,3})\b\)?`,
# which on "(F3 @2025-03-11)" matched only "(F3" and left a stray " @2025-03-11)" dangling after
# the inserted link — visible mangled markdown in a shipped answer. Parens are consumed ONLY as a
# balanced pair immediately around the ref; otherwise the bare ref alone is replaced.
_FREF_RX = re.compile(r"\((?P<p>[FE]\d{1,3})\)|\b(?P<b>[FE]\d{1,3})\b")


def _linkify_citations(result):
    """Turn the narrative's `(F3)`-style refs into CLICKABLE kg:// citations.

    WHY THIS EXISTS (found by live verification, not theory): the semantic-clustering /
    plain-English / kg:// composer added to this module only runs on the FAILURE path
    (`_noconclusion_result`). On a SUCCESSFUL investigation the answer comes from
    `synthesize.synthesize()` -> `reasoner_prompt.py`, a different, pre-existing prompt that
    writes plain-text `(F3)` refs. So a healthy run still shipped unclickable citations — the
    exact complaint, just spelled `(F3)` instead of a raw uuid.

    The mapping needed to fix it was ALREADY being shipped: `evidence_chain[i] = {"cite": "F3",
    "node_id": "<real id>", "claim": "..."}`. This rewrites each ref in place to
    `[<human label>](kg://node/<node_id>)`, which `markdown-text.tsx` intercepts and opens in the
    right-hand side panel via `NodeDetailBody`.

    Grounding is preserved exactly (I10): a ref is only ever linked when it resolves to a real
    node_id already present in the shipped evidence chain. An unknown ref is left untouched —
    never invented, never dropped.
    """
    if not isinstance(result, dict):
        return result
    answer = result.get("answer")
    chain = result.get("evidence_chain") or []
    if not isinstance(answer, str) or not answer or not isinstance(chain, list):
        return result

    by_ref, cites = {}, []
    for e in chain:
        if not isinstance(e, dict):
            continue
        ref, nid = str(e.get("cite") or "").strip().upper(), e.get("node_id")
        if not ref or not nid:
            continue
        claim = re.sub(r"\s+", " ", str(e.get("claim") or "")).strip()
        label = (claim[:58].rstrip(" ,.;:-") + "…") if len(claim) > 58 else (claim or ref)
        by_ref[ref] = (str(nid), label)
        cites.append({"node_id": str(nid), "label": label, "ref": ref,
                      "span": claim[:240] or None})
    if not by_ref:
        return result

    def _sub(m):
        raw = m.group("p") or m.group("b") or ""
        ref = f"{raw[0].upper()}{int(raw[1:])}" if len(raw) > 1 else raw.upper()
        hit = by_ref.get(ref)
        if not hit:
            return m.group(0)                      # unknown ref — leave exactly as written
        nid, label = hit
        return f"[{label}](kg://node/{nid})"

    out = dict(result)
    out["answer"] = _FREF_RX.sub(_sub, answer)
    if not out.get("citations"):
        out["citations"] = cites
    return out


# ─────────────────────────────────────────────────────────────────────────────────────────
# A1 — PROMPT-LEAKAGE SANITISER (2026-07-25): a live run shipped an answer narrating its OWN
# machinery — "the prompt instructs to rule out H2", "(mandated ceiling)", "per prompt" — the
# writer describing its instructions instead of just answering. This is a final, CODE-SIDE,
# deterministic cleanup applied to `result["answer"]` at the SAME chokepoint
# `_linkify_citations` runs (right before `em.final`, see `_run_body`'s tail). Conservative by
# construction: every substitution either (a) drops a purely self-referential meta-clause and
# KEEPS the substantive claim that followed it (re-capitalizing if the drop lands at a
# sentence start), or (b) replaces a bare hypothesis id (H1/H2/...) with a short human label
# taken from `result["hypotheses"]` — NEVER invented, left untouched when no mapping exists,
# and never applied inside a verbatim-quoted evidence line (`> "..."`). None of the patterns
# below can match inside a `[label](kg://node/<id>)` citation link (labels are short spans of
# a record's own text; the link target is a bare uuid) — nothing here ever touches one.
# ─────────────────────────────────────────────────────────────────────────────────────────
_META_PREFIX_RX = re.compile(
    r"\b(?:the\s+)?(?:prompt|system\s+prompt|instructions?)\s+"
    r"(?:instructs?|says?|states?|mandates?|requires?|dictates?|tells?\s+(?:me|us)|"
    r"asks?\s+(?:me|us))\s+(?:that\s+)?(?:to\s+|us\s+to\s+|me\s+to\s+)?(?P<first>\w)?",
    re.I)
_META_PAREN_RX = re.compile(
    r"\(\s*(?:mandated\s+ceiling|per\s+(?:the\s+)?prompt|as\s+(?:instructed|mandated|required)"
    r"(?:\s+by\s+the\s+prompt)?|per\s+the\s+instructions?)\s*\)", re.I)
_META_TRAIL_RX = re.compile(
    r"[,;]?\s*\b(?:per\s+(?:the\s+)?prompt|per\s+the\s+instructions?|as\s+(?:the\s+)?"
    r"(?:prompt|instructions?)\s+(?:instructs?|mandates?|requires?)|as\s+instructed"
    r"(?:\s+by\s+the\s+prompt)?)\b", re.I)
_HYP_ID_RX = re.compile(r"\bH\d{1,2}\b")


def _sanitize_prompt_leakage(result):
    """See the module note above. Rewrites `result["answer"]` only; every other field passes
    through untouched. Idempotent — a clean answer has nothing to match. Never raises (a
    regex bug here must not lose an otherwise-good answer)."""
    if not isinstance(result, dict):
        return result
    answer = result.get("answer")
    if not isinstance(answer, str) or not answer:
        return result
    try:
        text = answer

        def _sentence_start_before(pos):
            stripped = text[:pos].rstrip()
            return stripped == "" or stripped[-1:] in ".!?"

        def _sub_prefix(m):
            first = m.group("first") or ""
            if first and _sentence_start_before(m.start()):
                return first.upper()
            return first
        text = _META_PREFIX_RX.sub(_sub_prefix, text)
        text = _META_PAREN_RX.sub("", text)
        text = _META_TRAIL_RX.sub("", text)

        hyp_by_id = {}
        for h in (result.get("hypotheses") or []):
            if isinstance(h, dict) and h.get("id") and h.get("text"):
                label = re.sub(r"\s+", " ", str(h["text"])).strip()
                if label:
                    hyp_by_id[str(h["id"]).strip().upper()] = (
                        label[:90] + "…") if len(label) > 90 else label
        if hyp_by_id:
            def _make_sub_hyp(line):
                def _sub_hyp(m):
                    label = hyp_by_id.get(m.group(0).upper())
                    if not label:
                        return m.group(0)
                    phrase = f"the possibility that {label}"
                    before = line[:m.start()]
                    if before.strip() == "" or before.rstrip()[-1:] in ".!?":
                        phrase = phrase[:1].upper() + phrase[1:]
                    return phrase
                return _sub_hyp
            lines = text.split("\n")
            for i, line in enumerate(lines):
                if line.lstrip().startswith(">"):     # verbatim quoted evidence span — leave as-is
                    continue
                lines[i] = _HYP_ID_RX.sub(_make_sub_hyp(line), line)
            text = "\n".join(lines)

        # Cosmetic cleanup left by any drop above — never touches substantive words.
        text = re.sub(r"[ \t]{2,}", " ", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        text = re.sub(r"^\s*[,;:]\s*", "", text, flags=re.M)
        text = text.strip()
    except Exception:                                             # noqa: BLE001 — never lose a good answer
        return result

    if text and text != answer:
        result = dict(result)
        result["answer"] = text
    return result


def _auto_finish(ctx, reason, hard_deadline_ts):
    """Call the registered `finish_investigation` handler directly (the SAME code path the
    model itself would trigger), with an honest 'auto-finalized' hint, when the loop ends
    without the model having called it. Drains the handler's generator so its side effects
    (`ctx.final_result`, the `answer_ready` emit) land exactly as they would for a real call.
    Never raises — if the kernel itself can't run (e.g. the deadline is already blown), the
    handler's own try/except degrades to a `[TOOL ERROR]` string and simply leaves
    `ctx.final_result` unset, which the caller handles (see `_finalize`).

    V1 hardening: the drain is now Layer-2 BOUNDED (`_bounded_iter`, `FINISH_STEP_MAX_SEC`) —
    `bound_mod.bound`/`investigate_mod.investigate`/`debate_mod.debate`/`synthesize_mod.synthesize`
    run with NO yield in between, so a genuine hang anywhere in that chain (not just an LLM call
    — a runaway loop in `bound`/`investigate` would defeat `llm.py`'s deadline entirely, since it
    never calls an LLM) used to block this function forever. Now it costs at most
    `FINISH_STEP_MAX_SEC`, and — same as before — leaves `ctx.final_result` unset on any failure,
    which the caller's existing no-conclusion/halted fallback already handles."""
    h = agentloop_registry.handler("finish_investigation")
    if h is None:
        return
    args = {"root_cause": "", "confidence_reason": f"(auto-finalized: {reason})", "citations": []}
    try:
        for _ev in _bounded_iter(h(args, []), FINISH_STEP_MAX_SEC, hard_deadline_ts):
            pass
    except _StepTimeout:
        pass          # kernel chain itself wedged past its generous cap — ctx.final_result stays
                      # unset; the caller's existing no-conclusion/halted fallback takes over.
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


# ─────────────────────────────────────────────────────────────────────────────────────────
# D4 — question SHAPE parsing (a requested count + a "lens" like "costing us revenue"), used
# ONLY by the two fallback paths below (`_retry_synthesis` / `_compose_deterministic_answer`).
# Deliberately code-side, not an LLM call: this fires exactly when the model chain may be down,
# so it must work with zero model calls. Never invents a count/framing that isn't in the text.
# ─────────────────────────────────────────────────────────────────────────────────────────
_NUM_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
              "eight": 8, "nine": 9, "ten": 10, "couple": 2, "few": 3}
_FRAMING_RX = re.compile(
    r"\b(costing (?:us|the company) (?:revenue|money)|revenue impact|"
    r"affecting (?:revenue|sales|conversion)|losing (?:us )?money|"
    r"impacting (?:sales|revenue|conversion)|hurting (?:revenue|sales))\b", re.I)


def _question_shape(query):
    """Return `(count, framing)`. `count` is the number of findings the question explicitly
    asked for (a digit, or a spelled-out number word — "3 problems" / "top three issues"),
    else None. `framing` is a "costing us revenue"-style lens phrase literally present in the
    question, else None. Both stay honestly None when the question doesn't say — this never
    guesses a count that wasn't asked for."""
    q = (query or "").strip()
    n = None
    m = re.search(r"\b(\d{1,2})\b", q)
    if m and 1 <= int(m.group(1)) <= 20:
        n = int(m.group(1))
    if n is None:
        low = q.lower()
        for w, v in _NUM_WORDS.items():
            if re.search(rf"\b{re.escape(w)}\b", low):
                n = v
                break
    fm = _FRAMING_RX.search(q)
    return n, (fm.group(0) if fm else None)


_RAW_SCRATCHPAD_RX = re.compile(
    r"^\s*(we (are given|must|need to|have)\b|let'?s (list|break down|think|see|start)\b|"
    r"let me (think|start|list|break down)\b|okay,? (so|let)\b|first,? (let'?s|i need)\b)", re.I)


def _looks_like_raw_scratchpad(text):
    """D5(a) hardening — LIVE-OBSERVED FAILURE (2026-07-25 E2E verification run): a reasoning
    model's BLOCKING completion can return its visible chain-of-thought preamble ("We are given
    a question... We must only use the evidence provided... Let's list all evidence items...")
    directly in `message.content` instead of a clean final answer — and when `max_tokens` is hit
    while still in that preamble, the response is silently TRUNCATED mid-sentence with no answer
    ever written. That is a WORSE failure than an empty response: it looks like a real answer,
    passes the `if text:` truthiness check, and would have shipped a half-finished scratchpad
    with no ranked findings — undermining the exact "a failed writer must not ship garbage"
    guarantee D5 exists for. Detect it two ways, both code-side (I2/I6 — never an LLM
    self-report): (a) opens with a stock meta-reasoning phrase, or (b) doesn't end on sentence-
    terminating punctuation/markup (a real answer this long always closes a sentence, a bullet,
    or a code span; scratchpad cut off by the token limit never does). A false positive here
    only costs a fallback to the deterministic composer (D5b, always clean, never empty) — never
    a crash and never fabricated content, so this stays a strict widening of the safety net."""
    t = (text or "").strip()
    if not t:
        return False
    if _RAW_SCRATCHPAD_RX.search(t):
        return True
    if len(t) > 400 and t[-1] not in ".!?\"'`)]*_":
        return True
    return False


def _retry_synthesis(query, ctx):
    """D5(a) — RETRY the written answer across `brain.llm_core`'s OWN model fallback chain
    (deepseek-v4-flash -> nemotron-3-ultra:free -> nemotron-3-super:free) directly, independent
    of whatever failed inside `finish_investigation`'s own kernel attempt(s) in `tools.py`. An
    empty/failed response from the primary model there does not mean the chain is down — this
    is a second, independent shot with a lighter-weight, self-contained prompt (no dossier/
    debate machinery that may itself be what broke) over the SAME grounded survivors already
    held. Returns `(narrative, cited_ids)`, or `(None, [])` if the whole chain is also
    down/empty OR its response looks like a truncated reasoning scratchpad rather than a real
    answer (`_looks_like_raw_scratchpad`) — the caller then falls to the deterministic code
    composer (D5b), which always ships a complete, well-formed answer."""
    survivors = list(getattr(ctx, "survivors", None) or [])[:24]
    if not survivors:
        return None, []
    try:
        from ... import llm_core
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] llm_core unavailable for retry synthesis: {type(e).__name__}: {e}", flush=True)
        return None, []
    ev_lines, cites = [], []
    for s in survivors:
        sid = s.get("id")
        if not sid:
            continue
        brief = s.get("brief") or {}
        src = brief.get("integration") or brief.get("entity_type") or brief.get("type") or "record"
        label = str(brief.get("label") or sid)[:140]
        span = str(s.get("evidence_span") or "").strip()
        cites.append(sid)
        ev_lines.append(f"- [{sid}] ({src}) {label}" + (f' — "{span}"' if span else ""))
    if not ev_lines:
        return None, []
    n_req, framing = _question_shape(query)
    shape_note = ""
    if n_req:
        shape_note = (f"The user asked for exactly {n_req} item(s)"
                      + (f" {framing}" if framing else "") + f". Lead with the top {n_req}, "
                      f"ranked by evidence strength, then a separate 'Also found' section for "
                      f"anything else the evidence shows.")
    elif framing:
        shape_note = f"Rank findings by relevance to '{framing}'; lead with the strongest."
    hyp_lines = [f"- {h.get('id')}: {h.get('text')}" for h in (getattr(ctx, "hypotheses", None) or [])
                 if isinstance(h, dict) and h.get("text")]
    user = (
        f"QUESTION: {query}\n\n"
        "GROUNDED EVIDENCE — cite each item by its bracketed [id] verbatim; state NOTHING that "
        "is not supported by one of these lines:\n" + "\n".join(ev_lines)
        + (("\n\nCANDIDATE EXPLANATIONS ALREADY CONSIDERED this run (confirm/refute/set aside "
            "per the evidence above — do not treat these as given facts):\n" + "\n".join(hyp_lines))
           if hyp_lines else "")
        + (f"\n\n{shape_note}" if shape_note else "")
        + "\n\nWrite a clear, structured markdown answer grounded ONLY in the evidence above. "
          "If the evidence is thin for some claim, say so honestly rather than inventing detail."
    )
    try:
        # reasoning_effort="low", not "high": the hard reasoning already happened during the
        # investigation itself (this call only COMPOSES a write-up from evidence already
        # gathered) — and "high" is the LIVE-OBSERVED cause of the scratchpad-truncation bug
        # above: it can burn the whole max_tokens budget on visible chain-of-thought before
        # ever writing the answer. max_tokens raised 1600->2200 as a second, independent margin.
        text = llm_core.call_llm_with_fallback(
            [{"role": "system", "content": "You are a careful, grounded incident/root-cause "
                                            "analyst. Never state a fact that is not present in "
                                            "the evidence given to you. Respond with ONLY the "
                                            "final answer in the requested markdown format — do "
                                            "not narrate your reasoning process, do not think "
                                            "out loud, do not preface with phrases like 'we are "
                                            "given', 'let's list', or 'first I need to'. Go "
                                            "straight to the ranked findings."},
             {"role": "user", "content": user}],
            max_tokens=2200, reasoning_effort="low", temperature=0.0, seed=brain_config.LLM_SEED)
    except llm_core.LLMCoreError as e:
        print(f"[agentic] retry synthesis chain exhausted: {e}", flush=True)
        return None, []
    text = (text or "").strip()
    if text and _looks_like_raw_scratchpad(text):
        print(f"[agentic] retry synthesis returned a raw/truncated scratchpad "
              f"({len(text)} chars) — discarding, falling to the deterministic composer.",
              flush=True)
        return None, []
    return (text, cites) if text else (None, [])


# The initiative marker stage3/stage4 write into signal text — the grounded, problem-shaped
# label preferred by `_cluster_label` below. Tolerates straight or curly quotes.
_THEME_RX = re.compile(r"part of ['\"‘’“”]([^'\"‘’“”]{8,180})",
                       re.I)


def _survivor_vec(ctx, node_id):
    """Unit-norm embedding for one survivor, read straight from `KGStore`'s already-built ANN
    sidecar matrix (`ctx.store._mat[ctx.store._pos[node_id]]` — I3: free, deterministic numpy
    cosine, no model call, no network). Returns None on any miss (unknown id, index not built,
    corrupt row) so a caller can degrade to a singleton rather than crash or guess."""
    try:
        pos = getattr(ctx.store, "_pos", None) or {}
        mat = getattr(ctx.store, "_mat", None)
        p = pos.get(node_id)
        if mat is None or p is None or not (0 <= p < len(mat)):
            return None
        v = np.asarray(mat[p], dtype="float32")
        n = float(np.linalg.norm(v))
        return (v / n) if n > 0 else None
    except Exception:
        return None


def _semantic_clusters(ctx, survivors, threshold=None):
    """P2 — deterministic, model-free clustering of survivors into candidate 'findings' by
    cosine similarity in the shared embedding space (see THEME_CLUSTER_COSINE above).

    A single deterministic pass, order-stable for identical input (I3/I4 discipline — nothing
    here is a coin flip): sort survivors by `ml_score` DESC, ties broken by id (so a re-run on
    the same jury output clusters identically), seed a new cluster with the highest-scoring
    UNASSIGNED survivor, absorb every remaining unassigned survivor whose cosine to that SEED's
    embedding is >= threshold, repeat until every survivor is placed. A survivor with no
    resolvable embedding (index not built, or the node genuinely carries none) becomes its own
    singleton cluster — never dropped, never crashes the fallback, just less clustered. Returns
    a list of member-lists, in seed-strength (strongest evidence first) order."""
    try:
        ctx.store.ensure_ann()
    except Exception:
        pass
    thr = THEME_CLUSTER_COSINE if threshold is None else threshold
    vecs = {}
    for s in survivors:
        sid = s.get("id")
        if sid and sid not in vecs:
            vecs[sid] = _survivor_vec(ctx, sid)
    remaining = sorted(survivors, key=lambda s: (-float(s.get("ml_score", 0.0)), str(s.get("id") or "")))
    clusters = []
    while remaining:
        seed = remaining.pop(0)
        seed_vec = vecs.get(seed.get("id"))
        cluster, rest = [seed], []
        if seed_vec is not None:
            for s in remaining:
                v = vecs.get(s.get("id"))
                if v is not None and float(np.dot(seed_vec, v)) >= thr:
                    cluster.append(s)
                else:
                    rest.append(s)
        else:
            rest = remaining
        clusters.append(cluster)
        remaining = rest
    return clusters


def _cluster_medoid(ctx, members):
    """The member whose embedding is, on average, closest to every OTHER member of its own
    cluster — the most representative record, used ONLY to name the cluster (never to drop the
    others — every member still ships as a citation). Falls back to the highest-`ml_score`
    member when embeddings can't settle it (all missing); trivially the sole member of a
    singleton cluster."""
    if len(members) == 1:
        return members[0]
    pairs = [(m, _survivor_vec(ctx, m.get("id"))) for m in members]
    best, best_score = None, None
    for i, (m, v) in enumerate(pairs):
        if v is None:
            continue
        sims = [float(np.dot(v, ov)) for j, (_om, ov) in enumerate(pairs) if j != i and ov is not None]
        score = (sum(sims) / len(sims)) if sims else -1.0
        if best_score is None or score > best_score:
            best, best_score = m, score
    return best if best is not None else max(members, key=lambda m: float(m.get("ml_score", 0.0)))


def _lead_phrase(text, cap=100):
    """A short, sentence-ish leading phrase lifted verbatim from a record's own text — used to
    name a cluster (or a citation) when no initiative marker is present. Never paraphrases or
    invents wording; only trims to a clean word boundary."""
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    if not t:
        return ""
    if len(t) <= cap:
        return t
    cut = t[:cap]
    sp = cut.rfind(" ")
    if sp > cap * 0.4:
        cut = cut[:sp]
    return cut.rstrip(",.;:—-") + "…"


def _cluster_label(medoid):
    """Name a semantic cluster from its own medoid's real text — never a fixed vocabulary,
    never an integration name (P2, generalizes to any workspace/query — nothing hardcoded).
    Prefers the grounded `part of '...'` initiative marker already written into signal text
    when the medoid carries one (the strongest, most explanatory label when it exists);
    otherwise derives a short label from the medoid's own leading phrase."""
    brief = medoid.get("brief") or {}
    for text in (str(brief.get("label") or ""), str(medoid.get("text") or "")):
        m = _THEME_RX.search(text)
        if m:
            theme = re.sub(r"\s+", " ", m.group(1)).strip().strip("'\"")
            if len(theme) >= 8:
                return theme[:160]
    label = _lead_phrase(brief.get("label") or medoid.get("text") or medoid.get("id") or "")
    return label or "Untitled finding"


def _theme_groups(survivors, hyps, ctx=None):
    """D5(b) — deterministic clustering of gated survivors into candidate 'findings', no LLM,
    nothing invented. A survivor confirming a hypothesis groups under it first (the strongest,
    most explanatory signal — a real read of its jury-derived `stance`, computed in
    `jury.py`/`reduce.py`, never guessed here), so that theme reads as one candidate PROBLEM —
    exactly how "N problems ..." questions are framed.

    Everything else (P2 fix) is grouped by REAL SEMANTIC SIMILARITY (`_semantic_clusters`) —
    the shared embedding space every other part of this codebase already trusts (I3) — instead
    of by data source, so one real cross-tool problem (jira + zendesk + intercom records about
    the same failing refund) lands in ONE finding instead of being shattered into a
    per-integration bucket. `ctx` is required to embed (it holds the KGStore); when it's
    unavailable each residual survivor becomes its own singleton group rather than being
    mis-grouped from nothing."""
    hyp_by_id = {h.get("id"): h for h in (hyps or []) if isinstance(h, dict) and h.get("id")}
    confirmed, order, residual = {}, [], []
    for s in survivors:
        stance = s.get("stance") or {}
        hit = [hid for hid, st in stance.items() if st == "confirm" and hid in hyp_by_id]
        if hit:
            key = hit[0]
            if key not in confirmed:
                # NOT the raw hypothesis text. `scope.prelim_hypotheses` generates TEMPLATE
                # strings ("A recent internal change in the 'X' area (touching a, b, c) — a
                # deploy, config change, or release — caused <sub-question>"), and using one as
                # a finding title shipped this to a user:
                #   "1. A recent internal change in the 'Stripe Subscriptions' area (touching
                #    resolve churn, ...) — a deploy, config change, or release — caused What are
                #    the top 3 distinct reasons driving customer churn."
                # That is scaffolding, not a problem name. The members themselves say what the
                # problem IS ("double charged for membership", "charged $399 twice"), so title
                # the cluster from its own most-representative member — the same medoid labeller
                # the semantic clusters already use. Falls back to the hypothesis text only if
                # the medoid yields nothing usable.
                confirmed[key] = {"label": str(hyp_by_id[key].get("text") or key).strip() or key,
                                  "members": [], "_hyp": True}
                order.append(key)
            confirmed[key]["members"].append(s)
        else:
            residual.append(s)

    groups = [confirmed[k] for k in order]
    # Re-title every hypothesis-confirmed cluster from its own members (see the note above —
    # the raw hypothesis text is a generated template, not a problem name). Only replaces the
    # title when the medoid actually yields something; never invents, never drops evidence.
    for g in groups:
        if g.pop("_hyp", False) and g.get("members"):
            better = _cluster_label(_cluster_medoid(ctx, g["members"]) if ctx is not None
                                    else g["members"][0])
            if better and len(str(better).strip()) >= 8:
                g["label"] = better
    if residual:
        if ctx is not None:
            for cluster in _semantic_clusters(ctx, residual):
                medoid = _cluster_medoid(ctx, cluster)
                groups.append({"label": _cluster_label(medoid), "members": cluster})
        else:
            for s in residual:
                groups.append({"label": _cluster_label(s), "members": [s]})
    return groups


def _group_weight(group):
    """Evidence weight for ranking themes — sum of the deterministic ml-score cosine (I3) plus
    a small per-member bonus so a theme with MORE corroborating survivors outranks a single
    strong-but-lone one. No model input."""
    members = group["members"]
    return sum(float(m.get("ml_score", 0.0)) for m in members) + 0.2 * len(members)


def _join_and(items):
    """'a, b, and c' — plain-English enumeration, never a raw comma-joined dump (P3)."""
    items = [str(x) for x in items if x]
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return ", ".join(items[:-1]) + f", and {items[-1]}"


def _cite_label(member):
    """A short, human, NEVER-a-bare-uuid label for one citation (P1) — the record's real source
    plus a verbatim, truncated slice of its own text."""
    brief = member.get("brief") or {}
    src = str(brief.get("integration") or brief.get("entity_type") or brief.get("type") or "record")
    text = _lead_phrase(brief.get("label") or member.get("text") or "", cap=70)
    return f"{src} · {text}" if text else src


def _md_cite(member):
    """THE CITATION CONTRACT (backend half, P1): an ordinary markdown link
    `[<short human label>](kg://node/<node_id>)`. This is the ONE place a citation is rendered
    in the deterministic composer — a bare node id must never reach the user as prose."""
    sid = member.get("id")
    if not sid:
        return None
    return f"[{_cite_label(member)}](kg://node/{sid})"


def _citations_payload(survivors, cited_ids):
    """P1 — the structured sibling of the inline markdown citations: a de-duplicated
    `[{node_id, label, integration, span}, ...]` for every id actually cited, so the frontend
    can render a sources strip without re-parsing the prose. Only ever built from ids the
    caller has already filtered to the closed vocabulary (I10)."""
    by_id = {s.get("id"): s for s in survivors if s.get("id")}
    seen, out = set(), []
    for cid in cited_ids:
        if not cid or cid in seen or cid not in by_id:
            continue
        seen.add(cid)
        m = by_id[cid]
        brief = m.get("brief") or {}
        out.append({
            "node_id": cid,
            "label": _cite_label(m),
            "integration": brief.get("integration") or brief.get("entity_type") or brief.get("type"),
            "span": (str(m.get("evidence_span") or "").strip() or None),
        })
    return out


def _finding_block(idx, group):
    """Render one ranked finding in plain English (P3): a bold title naming the problem, then
    what the evidence actually says — quoting its own verbatim spans, never an invented cause,
    number, or business impact — then clickable citations, never a bare uuid (P1). Returns the
    block text plus the real node ids it cites (I10 — filtered against known ids by the
    caller)."""
    members = sorted(group["members"], key=lambda m: -float(m.get("ml_score", 0.0)))
    n = len(members)
    sources = []
    for m in members:
        brief = m.get("brief") or {}
        src = brief.get("integration") or brief.get("entity_type") or brief.get("type")
        if src and src not in sources:
            sources.append(str(src))
    where = _join_and(sources[:4]) if sources else "the connected data"
    title = str(group.get("label") or "Untitled finding").strip()
    lines = [f"**{idx}. {title[:1].upper()}{title[1:]}**",
             f"{n} record{'s' if n != 1 else ''} in {where} point to this."]
    spans, seen_spans = [], set()
    for m in members:
        span = str(m.get("evidence_span") or "").strip()
        if span and span not in seen_spans:
            seen_spans.add(span)
            spans.append(span)
        if len(spans) >= 2:
            break
    for span in spans:
        lines.append(f'> "{span}"')
    # Every member is cited (so `result["citations"]` — and the caller's I10 filter — cover the
    # whole finding, not just what's visually rendered); only the INLINE link list is capped at
    # 6 for readability, with the rest folded into a plain "…and N more" (never a bare id/uuid).
    cite_links, cites = [], [m["id"] for m in members if m.get("id")]
    for m in members[:6]:
        c = _md_cite(m)
        if c:
            cite_links.append(c)
    if len(members) > 6:
        cite_links.append(f"…and {len(members) - 6} more")
    if cite_links:
        lines.append("Sources: " + " · ".join(cite_links))
    return "\n".join(lines), cites


def _compose_deterministic_answer(query, ctx, survivors):
    """D5(b)/D4 — when `_retry_synthesis` (and the kernel's own attempt before it) both come
    back empty, build a plain-English (P3), structured, grounded answer FROM CODE ALONE: group
    survivors into real findings (`_theme_groups`, P2 — semantic clustering, not by data
    source), rank by evidence weight (`_group_weight`), and shape the output to the count/
    framing parsed from the question (`_question_shape`) — the requested number of ranked
    findings first, then a short 'Also worth knowing' section for the rest. Every citation is a
    clickable `kg://node/<id>` link (P1 — never a bare uuid). Never an unranked dump; nothing is
    invented; every line traces to a real survivor. Returns `(narrative, cited_ids)`."""
    groups = _theme_groups(survivors, list(getattr(ctx, "hypotheses", None) or []), ctx)
    groups.sort(key=lambda g: -_group_weight(g))
    n_req, framing = _question_shape(query)
    headline_n = n_req if n_req else min(3, len(groups))
    headline_n = max(1, min(headline_n, len(groups))) if groups else 0
    head, rest = groups[:headline_n], groups[headline_n:]

    lines, cites = [], []
    if head:
        count_word = str(n_req or headline_n)
        noun = "problem" if headline_n == 1 else "problems"
        if framing:
            lede = f"Here's the {count_word} biggest {noun} {framing}, based on what the evidence actually shows:"
        else:
            lede = (f"Here's what's going wrong — the {count_word} biggest {noun}, ranked by how "
                     f"much evidence backs each one:")
        lines += [lede, ""]
        for i, g in enumerate(head, 1):
            block, c = _finding_block(i, g)
            lines += [block, ""]
            cites.extend(c)
    if rest:
        rest_n = sum(len(g["members"]) for g in rest)
        lines.append(f"**Also worth knowing** — {rest_n} more grounded record{'s' if rest_n != 1 else ''} "
                     f"point to {len(rest)} other area{'s' if len(rest) != 1 else ''}:")
        for g in rest:
            links = []
            for m in g["members"][:5]:
                c = _md_cite(m)
                if c:
                    links.append(c)
                if m.get("id"):
                    cites.append(m["id"])
            more = len(g["members"]) - 5
            if more > 0:
                links.append(f"…and {more} more")
            title = str(g.get("label") or "Untitled").strip()
            lines.append(f"- **{title[:1].upper()}{title[1:]}** — " + " · ".join(links))
    if not lines:
        lines = ["I have grounded evidence but could not group it into distinct findings."]
    narrative = "\n".join(lines).strip() + (
        "\n\nA note on this answer: the write-up model wasn't available, so this summary was "
        "built directly from the grounded evidence itself — nothing above was invented, and "
        "every citation opens the real record it came from.")
    return narrative, cites


def _noconclusion_result(query, em, ctx):
    """Honest fallback for the (rare) case where the loop ended, the deadline is NOT blown, and
    the kernel still could not produce `ctx.final_result` (e.g. a non-Halt exception inside the
    kernel's own try/except in `tools.py`). Never fabricates a verdict — same doctrine as the
    halted path, phrased for a different cause.

    D5 — A FAILED WRITER MUST NOT SHIP GARBAGE. When we hold grounded survivors, this used to
    dump their raw labels with "Confidence: none". Now: (a) RETRY the written answer across the
    full model fallback chain directly (`_retry_synthesis`, independent of whatever failed
    inside the kernel) — an empty/failed primary must not give up; (b) if that chain is ALSO
    down, COMPOSE a structured, grounded, shape-honoring answer in code from the survivors we
    already hold (`_compose_deterministic_answer`, D4) — themed, ranked, never an unranked dump.
    """
    survivors = list(getattr(ctx, "survivors", None) or [])
    source = None
    citations_payload = []
    if survivors:
        narrative, cites = None, []
        try:
            llm_mod._check_deadline()   # noqa: SLF001 — I8: never start a fresh LLM call past budget
            narrative, cites = _retry_synthesis(query, ctx)
            if narrative:
                source = "retry_llm"
        except llm_mod.HaltError:
            narrative, cites = None, []           # deadline just blew — skip straight to the composer
        except Exception as e:                                    # noqa: BLE001
            print(f"[agentic] retry synthesis errored: {type(e).__name__}: {e}", flush=True)
            narrative, cites = None, []
        if not narrative:
            # (b) the model chain is down too (or the deadline just blew) — a CPU-only,
            # zero-LLM composer always succeeds, so a real, structured, grounded answer still
            # ships instead of a dump or an empty response.
            narrative, cites = _compose_deterministic_answer(query, ctx, survivors)
            source = "deterministic"
        known_ids = ({s.get("id") for s in survivors}
                     | set(getattr(ctx, "candidates", None) or [])
                     | set(getattr(ctx, "_seen_ids", None) or []))
        cites = [c for c in cites if c in known_ids]                 # I10 closed-vocabulary filter
        citations_payload = _citations_payload(survivors, cites)     # P1 — structured sources strip
        msg = narrative
        em.stage("partial_evidence", "Evidence gated, synthesis unavailable", "magnifying-glass",
                 status="done",
                 cot=(f"{len(survivors)} grounded survivor(s) held; the locked synthesis kernel "
                      f"was unavailable, so a "
                      + ("retried model" if source == "retry_llm" else "code-composed")
                      + " answer was built from that evidence instead of discarding it."),
                 detail={"survivors": len(survivors), "source": source, "citations": len(cites)})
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
            "stats": {"survivors": len(survivors), "tool_calls": budget.get("calls", 0),
                      "fallback_source": source},
            "case_file": None, "sub_questions": [], "topics": scope.get("topics", []),
            "citations": citations_payload,          # P1 — structured sources for the frontend
            "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}


def _drive_loop(em, gen, hard_deadline_ts):
    """Consume the agentloop generator, relaying its REASONING/CONTENT deltas onto a single
    throttled running "agent_loop" stage card (mirroring `investigate_all._investigate`'s own
    `_live()` head-anchored-buffer pattern, so the cadence/shape matches everywhere else on
    this stream). Also intercepts the exact moment `finish_investigation` starts running (its
    FIRST yielded `step` event, before the handler's own deadline check) to extend the brain
    deadline with the kernel's guaranteed runway — a Python generator is paused at that yield
    until this loop asks for the next item, so the extension lands before the kernel's own
    LLM calls fire. Never lets a provider/transport exception here crash the whole run — that
    is exactly the kind of failure `_auto_finish` + the no-conclusion/halted fallbacks exist
    to degrade gracefully from.

    V1 hardening: `gen` is now consumed through Layer 2 (`_bounded_iter`) — one `next()` pull
    is one model turn or one tool call, capped so a single wedged one can't hang this forever
    (see the module note above `HARD_DEADLINE_GRACE_SEC`). The cap starts at
    EXPLORE_STEP_MAX_SEC and is bumped to the far more generous FINISH_STEP_MAX_SEC the
    moment we see the model's own "Finishing investigation" step — the pull immediately
    AFTER that one spans the ENTIRE bound->investigate->debate->synthesize chain with no
    yield in between, which is legitimately allowed up to KERNEL_RESERVE_SEC."""
    reasoning_buf, content_buf = [], []
    r_state, c_state = [0, 0.0], [0, 0.0]
    step_cap = [EXPLORE_STEP_MAX_SEC]

    def _flush(buf, state):
        full = "".join(buf)
        now = time.time()
        if (len(full) - state[0] >= brain_config.STAGE_COT_MIN_CHARS
                and now - state[1] >= brain_config.STAGE_COT_INTERVAL_SEC):
            state[0], state[1] = len(full), now
            cap = brain_config.STAGE_COT_MAX_CHARS
            em.stage("agent_loop", "Investigator agent — reasoning", "brain", status="running",
                     cot=(full[:cap] + "…") if len(full) > cap else full)

    bgen = _bounded_iter(gen, lambda: step_cap[0], hard_deadline_ts)
    try:
        for ev in bgen:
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
                    # V1 — the NEXT pull off `gen` is the kernel's own single long call; give
                    # it the kernel's generous cap instead of the tight exploration one.
                    step_cap[0] = FINISH_STEP_MAX_SEC
            elif et == "exhausted":
                em.note("The model produced no usable answer this round; the investigation continues.")
            # "stage"/"answer_ready" already streamed live via the ctx.emit bridge the instant
            # the tool produced them; "tool_calls"/"done" carry nothing this stream renders.
    except llm_mod.HaltError:
        raise
    except _StepTimeout as e:
        em.note(f"A single step took too long ({e}) and was abandoned — finalizing with "
                "what was gathered so far. Nothing was fabricated.")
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

    budget_sec = float(budget_sec or DEFAULT_BUDGET_SEC)
    llm_mod.set_deadline(time.time() + budget_sec)
    # V1 — Layer 1's ABSOLUTE ceiling, independent of the `llm.py` deadline just set above
    # (see the long module note near `HARD_DEADLINE_GRACE_SEC`). This is what guarantees a
    # terminal event even if something inside the run defeats `llm.py`'s own deadline entirely
    # (a non-LLM hang, or a call already in flight when the deadline is checked).
    hard_deadline_ts = time.time() + budget_sec + HARD_DEADLINE_GRACE_SEC
    try:
        return _run_watchdog(query, context, em, db, budget_sec, cancel_fn, hard_deadline_ts)
    except llm_mod.HaltError:
        res = _halted_result(query, em)
        em.final(res)
        _seal_emitter(em)
        return res
    except Exception as e:                                            # noqa: BLE001 — V1: NEVER crash silently
        # Structural guarantee: even an unexpected bug anywhere in the run must still ship a
        # terminal event — a frozen or crashed run is worse than an honest failure message.
        print(f"[agentic] run_investigation crashed: {type(e).__name__}: {e}", flush=True)
        res = _halted_result(query, em)
        res["answer"] = ("⚠️ This investigation hit an unexpected internal error and had to "
                          "stop. Nothing was fabricated. Please try again.")
        em.final(res)
        _seal_emitter(em)
        return res
    finally:
        llm_mod.clear_deadline()


def _run_watchdog(query, context, em, db, budget_sec, cancel_fn, hard_deadline_ts):
    """V1 Layer 1 — drive `_run_body` on a daemon worker thread and enforce the ABSOLUTE
    wall-clock ceiling from OUT HERE, on a thread that is completely separate from whatever
    might be stuck inside the run. If the worker hasn't finished by `hard_deadline_ts` we stop
    waiting for it (there is no safe way to force-terminate a live Python thread — see the
    module note above) and raise `HaltError` ourselves so `run_investigation`'s existing
    honest-halt path fires. The worker is a daemon thread, so it can never block process exit
    even if abandoned. A heartbeat note is emitted whenever the stream has been quiet for
    HEARTBEAT_IDLE_SEC so the UI is never dead while we wait."""
    box = {"result": None, "error": None}
    done = threading.Event()

    def _worker():
        try:
            box["result"] = _run_body(query, context, em, db, budget_sec, cancel_fn, hard_deadline_ts)
        except BaseException as e:                                    # noqa: BLE001 — relay everything, incl. HaltError
            box["error"] = e
        finally:
            done.set()

    t = threading.Thread(target=_worker, name="agentic-investigation", daemon=True)
    t.start()

    last_activity = [time.time()]
    orig_send = em._send                                              # noqa: SLF001 — instrumented below, restored after

    def _tracked_send(ev):
        last_activity[0] = time.time()
        return orig_send(ev)

    em._send = _tracked_send                                          # noqa: SLF001
    try:
        while True:
            remaining = hard_deadline_ts - time.time()
            if remaining <= 0:
                break
            done.wait(timeout=min(WATCHDOG_POLL_SEC, remaining))
            if done.is_set():
                break
            if time.time() - last_activity[0] >= HEARTBEAT_IDLE_SEC:
                last_activity[0] = time.time()          # one pulse per idle window, not a storm
                try:
                    em.note("Still investigating — this is taking longer than usual; "
                            "continuing in the background.")
                except Exception:
                    pass
    finally:
        em._send = orig_send                                          # noqa: SLF001 — heartbeat tracking is scoped to the wait only

    if done.is_set():
        if box["error"] is not None:
            raise box["error"]
        return box["result"]

    # Hard deadline reached and the worker STILL hasn't finished — give up waiting. The
    # caller (`run_investigation`) turns this HaltError into the honest halted result and then
    # calls `_seal_emitter` so the abandoned worker (still possibly running in the background)
    # can never ship a stray event after that one terminal `final` has gone out.
    em.note(f"Investigation exceeded its hard wall-clock ceiling "
            f"({budget_sec + HARD_DEADLINE_GRACE_SEC:.0f}s) — halting now rather than waiting "
            "indefinitely. Nothing was fabricated.")
    raise llm_mod.HaltError("agentic investigation exceeded the hard wall-clock deadline")


def _run_body(query, context, em, db, budget_sec, cancel_fn, hard_deadline_ts):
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
    # BUDGET SPLIT (measured fix): the loop used to get budget_sec — the WHOLE clock — so a live
    # run spent 302.6s of a 300s budget still exploring, never called finish_investigation, and
    # fell into a fallback. Exploration must not be allowed to consume the time needed to
    # CONCLUDE. The loop now gets only EXPLORE_FRACTION of the budget; when it hits that, the
    # existing `_auto_finish` path below runs the locked kernel with its own guaranteed
    # KERNEL_RESERVE_SEC extension. So every run reaches a real gated answer instead of a
    # timeout fallback. An explicit READ_AGENTIC_LOOP_MAX_SEC still wins (operator override).
    loop_max_sec = (float(LOOP_MAX_SEC_ENV) if LOOP_MAX_SEC_ENV
                    else max(60.0, budget_sec * EXPLORE_FRACTION))

    gen = agentloop_loop.run(spec, msgs, tool_names=list(agent_tools.TOOL_NAMES),
                             cancel_fn=cancel_fn, max_turns=DEFAULT_MAX_TURNS,
                             max_sec=loop_max_sec)
    _drive_loop(em, gen, hard_deadline_ts)

    if ctx.final_result is None:
        # I11/I7 — the loop ended without the model concluding (never called
        # finish_investigation, or hit the turn/time cap). Run the SAME locked kernel it would
        # have, with an honest hint, so every run still gets a real evidence-gated answer.
        llm_mod.extend_deadline_to(time.time() + KERNEL_RESERVE_SEC)
        _auto_finish(ctx, "the agent's turn/time budget was reached without an explicit conclusion",
                     hard_deadline_ts)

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

    # Every shipped result goes out with clickable citations — the successful path writes
    # `(F3)`-style refs (reasoner_prompt.py), the fallback paths write kg:// links already;
    # this is idempotent on both (an already-linked answer has no bare refs left to match).
    result = _linkify_citations(result)
    # A1 — final code-side cleanup of any self-referential "the prompt instructs…"/
    # "(mandated ceiling)"/bare hypothesis-id language before the answer ships (see the
    # module note above `_sanitize_prompt_leakage`). Same chokepoint as `_linkify_citations`,
    # right before `em.final`.
    result = _sanitize_prompt_leakage(result)
    em.final(result)
    return result
