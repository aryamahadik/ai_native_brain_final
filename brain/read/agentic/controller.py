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
throttles `reasoning`/`content` into periodic `em.note(...)` pulses (U3, 2026-07-25: NOT a
timeline stage card — the loop's own tool-selection chatter isn't a real investigation stage,
and a card for it was noise; a `note` still keeps the SSE stream alive during a long silent
stretch, same as the jury/agent "going quiet" case already relies on) and otherwise
deliberately does not forward it (the `stage`/`answer_ready` dicts already went out via the
`ctx.emit` bridge the instant the tool produced them — forwarding them AGAIN from the loop's
own relay would double-emit every stage card).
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
from ... import provider as _provider   # the ONE provider registry
from .. import llm as llm_mod
from .. import detective as _detective          # shared plain-language helpers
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
DEFAULT_PROVIDER = os.environ.get("READ_AGENTIC_PROVIDER") or _provider.PRIMARY
DEFAULT_MODEL = os.environ.get("READ_AGENTIC_MODEL") or _provider.MODEL
# The tool-SELECTION loop model only DECIDES which of the 11 tools to call each round — every
# accuracy-critical stage runs on SEPARATE models untouched by this (the ministral-3b jury,
# R8/R9/R10 on the product chain, DeBERTa-NLI). Pinned MAX by product decision (thinking is max
# everywhere). ⚠️ §0av/§0aw on Fireworks and a fresh n=5/level probe on DeepInfra (2026-08-02) BOTH
# measured the rungs as NOISE (low 1469 · medium 1256 · high 773 · max 1218 reasoning chars,
# overlapping, non-monotonic), so this costs a little latency per round and buys thinking-ON rather
# than measurably more thinking. NOT 'none' (that makes the model skip expand_graph/verify_claim →
# thinner recall). Set READ_AGENTIC_EFFORT=medium to trade back the latency.
DEFAULT_EFFORT = os.environ.get("READ_AGENTIC_EFFORT") or _provider.PRODUCT_EFFORT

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

# ── BUDGET-ORDERING INVARIANT (the guard for the 2026-07-26 "synthesis unavailable" bug) ──────
# Three independent caps govern the SAME finish_investigation call, and they must nest:
#     tools._TOOL_WATCHDOG_SEC["finish_investigation"]   (Layer 1, abandons the generator)
#  >= FINISH_STEP_MAX_SEC                                 (Layer 2, abandons the loop pull)
#  >= KERNEL_RESERVE_SEC                                  (the LLM deadline runway)
# They drifted out of order once — a flat 360s watchdog under a 600s pull cap — and the result was
# a kernel killed mid-write while its daemon thread ran on to succeed, so the run shipped a
# code-composed fallback and then painted a contradictory "Investigation complete" card over it.
# Nothing in the type system stops that recurring, so it is checked here at import: an operator
# override that inverts the nesting gets a loud warning rather than a silent, intermittent,
# hard-to-attribute loss of the real answer.
def _check_budget_nesting():
    try:
        inner = float(agent_tools._TOOL_WATCHDOG_SEC.get("finish_investigation", 0))  # noqa: SLF001
    except Exception:                                             # noqa: BLE001
        return
    if inner and inner < FINISH_STEP_MAX_SEC:
        print(f"[agentic] WARNING: the finish_investigation watchdog ({inner}s) is SHORTER than the "
              f"controller's own cap for the same call ({FINISH_STEP_MAX_SEC}s). The kernel will be "
              f"abandoned before its budget is spent, and a slow synthesis will be replaced by the "
              f"fallback answer. Raise AGENTIC_FINISH_WATCHDOG_SEC or lower "
              f"READ_AGENTIC_FINISH_STEP_MAX_SEC.", flush=True)


_check_budget_nesting()

# How long to hold for a locked-synthesis kernel that is STILL RUNNING after its generator was
# abandoned by a watchdog (see `_wait_for_inflight_kernel`). Small on purpose: by the time we get
# here the kernel has already had its full reserve, so this only covers the last stretch of a call
# that is about to land. A real answer is worth a few more seconds; it is not worth another minute.
KERNEL_WAIT_SEC = float(os.environ.get("READ_AGENTIC_KERNEL_WAIT_SEC", "45"))

# The metric sidecar's event scan gets its OWN sub-budget, strictly inside METRIC_SIDECAR_MAX_SEC,
# so it cannot consume the whole cap and leave nothing for metric.py's own picker (see the long
# note in `_build_event_scan`). Sized to leave room for that picker's METRIC_LLM_TIMEOUT.
METRIC_SCAN_MAX_SEC = float(os.environ.get("READ_AGENTIC_METRIC_SCAN_MAX_SEC", "12"))
# A2 — hard wall-clock cap on the post-answer tracking-metric sidecar. The answer is already
# streamed before it runs, so this is purely how long the ADDITIVE metric derivation may take
# before it is abandoned and the good answer ships without it (never a lost answer).
# PERF (#3): the metric sidecar BLOCKS the terminal `em.final` (which is what the server keys run
# completion off), so this cap is also the worst-case "still finishing" tail the user waits AFTER the
# answer already streamed. The metric is ADDITIVE — an overrun ships the answer without it, never a
# lost answer. Tune via READ_AGENTIC_METRIC_MAX_SEC.
#
# ⚠️ 45s WAS TOO SMALL AND SILENTLY KILLED THE WHOLE FEATURE (fixed 2026-07-26). The "~10-25s"
# figure this cap was sized against predates the metric SET: `derive_metric_set` (METRIC_SET_ENABLE,
# default ON — this is the north-star PLUS the supporting metrics) enumerates the grounded menu
# TWICE (once for the window, once for the before-window delta) and makes TWO LLM picks, each with
# its own METRIC_LLM_TIMEOUT. Measured on the live KG: ~16s per menu enumeration at 4 integrations
# (~48s at the MEASURE_MAX_INTEGRATIONS=6 cap) + 2×30s of picker timeout + the 12s event scan —
# structurally ≫ 45s. So the sidecar was abandoned on essentially every run, `tracking_metric` never
# reached the result, and `_build_measure_lock({})` returned `{}` → NOTHING was ever locked into
# Measure at initiative creation.
#
# This is the SAME defect class as the two nested-budget bugs in §0ba: an inner cap smaller than the
# work it contains. So the cap is now DERIVED FROM ITS OWN INNER BUDGETS rather than hand-tuned, and
# `_check_budget_nesting()` asserts the relationship — a future change to METRIC_LLM_TIMEOUT or the
# scan budget can never silently outgrow it again.
def _metric_sidecar_floor():
    """The minimum cap that can actually contain one metric-SET derivation: the event scan, the two
    LLM picks, and the two grounded menu enumerations + overhead."""
    try:
        picks = 2 if getattr(brain_config, "METRIC_SET_ENABLE", True) else 1
        return METRIC_SCAN_MAX_SEC + picks * float(getattr(brain_config, "METRIC_LLM_TIMEOUT", 30.0)) + 75.0
    except Exception:                                             # noqa: BLE001
        return 150.0


# Default sits just above the derived floor rather than well above it: this cap BLOCKS the terminal
# `final`, so every second of slack is a second the reader waits after the answer already streamed.
# It is a ceiling on a pathological run, not a cost — a warm derivation (the field index is
# pre-warmed at run start, §0ba) lands far inside it.
_METRIC_ENV_CAP = float(os.environ.get("READ_AGENTIC_METRIC_MAX_SEC", "150"))
METRIC_SIDECAR_MAX_SEC = max(_METRIC_ENV_CAP, _metric_sidecar_floor())
if METRIC_SIDECAR_MAX_SEC > _METRIC_ENV_CAP:
    print(f"[agentic] metric sidecar cap raised {_METRIC_ENV_CAP:.0f}s → {METRIC_SIDECAR_MAX_SEC:.0f}s: "
          f"an operator override below the derivation's own inner budgets (scan "
          f"{METRIC_SCAN_MAX_SEC:.0f}s + LLM picks) would abandon EVERY derivation and silently "
          f"ship investigations with no tracking metric to lock.", flush=True)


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
    if provider == "nvidia":
        extra["reasoning_effort"] = eff
    else:
        # The provider registry owns the shape — a string-effort gateway and OpenRouter's object
        # form are mutually fatal, and which one applies now depends on LLM_PROVIDER.
        _provider.apply_reasoning(extra, eff, on=(eff != "none"),
                                  name=None if _provider.is_primary(provider) else provider)
    spec = {"provider": provider, "id": DEFAULT_MODEL, "extra": extra}
    max_tokens = os.environ.get("READ_AGENTIC_MAX_TOKENS")
    if max_tokens:
        try:
            spec["max_tokens"] = int(max_tokens)
        except ValueError:
            pass
    return spec


# ─────────────────────────────────────────────────────────────────────────────────────────
# Q5 — "Ranked 0 of 16 scanned candidate cause(s)." shipped as a bare number on EVERY run, with
# no way for the reader to tell a legitimate zero from a broken step. The concrete reason was
# ALREADY being computed and carried on the very same event: `tools._recompute_cause_ranking`
# populates `detail["zero_reason"]` (a plain-English list built from `causal.rank_candidate_
# causes`'s `diagnostics` out-param) whenever candidates were scanned but none ranked — it just
# never made it into the card's own prose. This folds it in, verbatim, at the stream boundary.
# Nothing is invented: with no `zero_reason` on the event the card is left exactly as written.
# ─────────────────────────────────────────────────────────────────────────────────────────
_ZERO_RANK_RX = re.compile(r"Ranked\s+0\s+of\s+(\d+)\s+scanned\s+candidate\s+cause\(s\)\.")


def _explain_zero_ranked_causes(ev):
    detail = ev.get("detail")
    if not isinstance(detail, dict) or detail.get("ranked_causes"):
        return ev
    reasons = [re.sub(r"\s+", " ", str(r)).strip()
               for r in (detail.get("zero_reason") or []) if str(r).strip()]
    cot = str(ev.get("cot") or "")
    m = _ZERO_RANK_RX.search(cot)
    if not reasons or not m:
        return ev
    why = "; ".join(reasons)
    if len(why) > 420:
        why = why[:419].rstrip(" ,;") + "…"
    out = dict(ev)
    out["cot"] = (cot[:m.start()]
                  + f"Ranked 0 of {m.group(1)} scanned candidate cause(s) — why: {why}."
                  + cot[m.end():])
    return out


# ─────────────────────────────────────────────────────────────────────────────────────────
# Q4 — HYPOTHESIZE THRASH. `tools.py`'s near-duplicate cache cut the repeats (7 -> 5) but a
# repeat still rendered a FULL card indistinguishable from real work — five "Formed 3 …
# hypothesis(es) … Ranked 0 of 16" cards in one run. A repeat can't simply be dropped (the
# stream would then silently lose a step the agent really did take), so it is made QUIET and
# visibly marked instead. Signature is per-stage:
#   - hypothesize: deliberately LENS-INDEPENDENT (count + ranking numbers + KG signature). A
#     different `lens` re-renders a card whose every visible number is identical, which is
#     exactly the thrash being reported; the lens is still named in the repeat card so nothing
#     about what actually ran is hidden.
#   - everything else: the card as the reader sees it (stage/title/status/cot). If two cards are
#     textually identical the reader cannot tell them apart anyway — saying "repeat" is honest.
# ─────────────────────────────────────────────────────────────────────────────────────────
def _stage_signature(ev):
    stage = str(ev.get("stage") or "")
    detail = ev.get("detail") if isinstance(ev.get("detail"), dict) else {}
    if stage == "hypothesize":
        return ("hypothesize", detail.get("count"), detail.get("ranked_causes"),
                detail.get("cause_candidates_scanned"), detail.get("kg_signature"))
    return (stage, str(ev.get("title") or ""), str(ev.get("status") or ""),
            re.sub(r"\s+", " ", str(ev.get("cot") or "")).strip())


def _quiet_repeat_card(ev, n):
    detail = ev.get("detail") if isinstance(ev.get("detail"), dict) else {}
    base = re.sub(r"\s+", " ", str(ev.get("title") or "this step")).strip()
    lens = str(detail.get("lens") or "").strip()
    out = dict(ev)
    out["title"] = f"{base} — repeat #{n}"
    out["cot"] = (f"Repeat #{n}: this ran again"
                  + (f" (lens: {lens})" if lens else "")
                  + f" and produced the same result as the earlier \"{base}\" step — same "
                    f"counts, no new evidence. Shown quietly so it is not mistaken for fresh "
                    f"work.")
    out["detail"] = {**detail, "repeat": n}
    return out


def _bridge_emit(em):
    """`tools.AgentCtx(emit=...)` callback: forward a tool-emitted event dict onto `em`,
    stamping the SAME elapsed-time convention every other stage on this stream uses, and
    normalizing a shipped result's `route` to `"investigation"` (tools.py's kernel labels its
    own route `"agentic"` — an honest internal distinction; normalized here ONLY for drop-in
    compatibility with server.py/frontend consumers that key off that field). Never raises — a
    broken emitter can never break a tool call (mirrors `tools.py`'s own `ctx.emit` try/except
    discipline, belt-and-suspenders).

    This is also the ONE chokepoint every tool-produced stage card and the streamed
    `answer_ready` pass through, so the three presentation fixes live here: the zero-ranked-cause
    explanation (Q5), quiet repeat cards (Q4), and — for `answer_ready` — the SAME citation +
    leakage cleanup `_run_body` applies to `final`. That last one was a real defect: the UI
    typewrites `answer_ready`, so the answer the reader actually saw first was the UNSANITIZED
    one, and it then flipped when `final` arrived. Both events now carry identical prose.

    State (`seen_cards`) is per-run: this closure is built once per `run_investigation`.
    """
    seen_cards = {}

    def _fn(ev):
        try:
            ev2 = dict(ev)
            ev2["t"] = round(time.time() - em.t0, 2)
            if ev2.get("type") == "stage":
                ev2 = _explain_zero_ranked_causes(ev2)          # Q5
                sig = _stage_signature(ev2)
                n = seen_cards.get(sig, 0) + 1
                seen_cards[sig] = n
                if n > 1:
                    ev2 = _quiet_repeat_card(ev2, n)            # Q4
            res = ev2.get("result")
            if ev2.get("type") == "answer_ready" and isinstance(res, dict):
                res = _linkify_citations(dict(res))     # refs -> quiet numbered kg:// chips
                res = _sanitize_prompt_leakage(res)     # A1/Q3 — same cleanup `final` gets
                res["route"] = "investigation"
                ev2["result"] = res
            em._send(ev2)          # noqa: SLF001 — the Emitter's own send/record primitive, reused as designed
        except Exception:
            pass
    return _fn


# ─────────────────────────────────────────────────────────────────────────────────────────
# Q1/Q2 — CITATION RENDERING (2026-07-25). The narrative writer (`reasoner_prompt.py`, the
# SUCCESSFUL path) cites its evidence as `(F3)` / `F12` / `(F2, F4, F7, F8)`; `evidence_chain`
# carries the F# -> node_id mapping. This module owns turning those refs into what the reader
# actually sees (the writer's own grammar is untouched). Two defects, both fixed here:
#
#  Q1  the link LABEL was a ~58-char slice of the evidence CLAIM, so a citation landed
#      mid-sentence as a truncated sentence fragment — shipped verbatim to a user as
#      "...(the refund for upgrade fee is not restoring the previous t…, refund shortens
#      subscription by months, the system sets the tier end date to today instead of rest…)".
#      A citation must be a SHORT, QUIET marker. It is now a NUMBERED CHIP —
#      `[3](kg://node/<id>)` — numbered by order of FIRST APPEARANCE in the answer (the
#      convention every other citation UI in this codebase already uses). The frontend renders a
#      `kg://` link as a pill with a document icon (`markdown-text.tsx` CitationLink +
#      `.aui-md-cite--kg`), so a one-glyph label reads as a proper chip; the human-readable claim
#      still ships in `result["citations"]` for a sources strip, where a long label belongs.
#
#  Q2  a COMMA-SEPARATED ref GROUP was substituted ref-by-ref, which produced mangled nesting
#      ("(F2, (F4), (F7), F8)"), and a ref the writer used that is NOT in `evidence_chain` never
#      resolved, so it sat next to real links as bare text and looked half-broken. A whole run of
#      refs — parenthesised or not, with or without stray inner parens — is now matched and
#      rewritten AS ONE UNIT, and EVERY ref gets a chip: resolved ones link, unresolved ones
#      degrade to the SAME plain `[N]` marker. Consistent grammar, never a dead-looking link,
#      never an invented target (I10 — a chip only ever links to a node_id already present in
#      the shipped evidence chain).
# ─────────────────────────────────────────────────────────────────────────────────────────
# One ref token. The lookbehind/lookahead are load-bearing: they stop a match inside a uuid or a
# `kg://node/<id>` href, which is what keeps this function IDEMPOTENT (it runs twice per run —
# once for the streamed `answer_ready`, once for `final`).
_REF_TOK = r"(?<![\w/#-])[FE]\d{1,3}(?![\w-])"
# A ref as it appears inside a run: bare, or wrapped in its own stray parens (the exact shape
# that produced the mangled "(F2, (F4), (F7), F8)").
_REF_ITEM = r"(?:\(\s*" + _REF_TOK + r"\s*\)|" + _REF_TOK + r")"
# ONE citation RUN: an optional opening paren, 1..N refs separated by , ; / & , an optional
# closing paren. `open`/`close` are re-emitted VERBATIM and never synthesised — that is what
# keeps "(see F3)" -> "(see [1])" and "(F3 @2025-03-11)" -> "([1] @2025-03-11)" correct instead
# of eating or inventing a paren (the exact bug the previous regex was written to avoid, now
# generalized from a single ref to a whole group).
_REF_RUN_RX = re.compile(
    r"(?:(?P<open>\()\s*)?"
    r"(?P<body>" + _REF_ITEM + r"(?:\s*[,;/&]\s*" + _REF_ITEM + r")*)"
    r"(?:\s*(?P<close>\)))?")
_REF_ONE_RX = re.compile(r"[FE]\d{1,3}")


def _chip_label(integration, snippet):
    """A1 — the `<integration> · <verbatim snippet>` citation-chip label the frontend splits
    (`markdown-text.tsx` `citeSource` / `CITE_SOURCE_RX`) to render the integration LOGO + a
    truncated snippet, the way citations looked before the numbered-chip regression. The
    integration is kept short (the frontend caps the source segment at 32 chars) and is only
    prefixed when the node actually HAS one — an entity/topic node (no integration) ships just
    the snippet, so the frontend degrades to a clean doc icon + text instead of a stray
    "entity ·" prefix. `[`/`]` in the record's own text are neutralised so the enclosing markdown
    link can never break. Returns '' when there is nothing to show — the caller then keeps its
    numbered clickable chip (`[N](kg://node/<id>)`), so an older/fallback result shape with no
    `ref_meta` is never regressed."""
    integ = re.sub(r"\s+", " ", str(integration or "")).strip()[:24]
    # 48, not 70: the frontend pill (`.aui-md-cite-kg-label`) shows only this snippet and clamps
    # it — a 70-char label overran that clamp and got CSS-chopped MID-WORD ("suspected labsr…").
    # `_lead_phrase` already trims to a WORD boundary + "…", so a snippet that fits the pill means
    # the reader sees a clean word-aware ellipsis instead of a mid-word chop.
    snip = _lead_phrase(snippet, cap=48).replace("[", "(").replace("]", ")").strip()
    if integ and snip:
        return f"{integ} · {snip}"
    return snip or integ or ""


def _linkify_citations(result):
    """Rewrite the narrative's `(F3)` / `(F2, F4, F7)` refs into short, quiet, CLICKABLE
    citation chips carrying the integration logo + a truncated snippet. See the block comment
    above for the two defects this fixes.

    Grounding is preserved exactly (I10): a chip only ever LINKS when its ref resolves to a real
    node_id already present in the shipped evidence chain; an unresolved ref keeps its number but
    ships as a plain `[N]` marker — never invented, never silently dropped, never left looking
    half-broken next to a real link.

    Called twice per run (once for the streamed `answer_ready` copy, once for `final`) but ALWAYS
    on an independent dict derived from the SAME raw `ctx.final_result["answer"]` — this never
    mutates its input's answer (it builds a fresh dict), so both calls transform the identical raw
    prose and both events carry a byte-identical linked answer. It is NOT run on its own output:
    a chip's snippet label can legitimately contain a record's own `F3`-like token, so a genuine
    second pass over an already-linked string is deliberately never taken (and `re.sub` never
    re-scans its own replacement text within one pass, so an inserted snippet is safe mid-pass).

    Never raises: `_run_body` calls this un-guarded on the finished result, so a bug in this
    presentation layer must never be able to discard a real, gated answer (same doctrine as
    `_sanitize_prompt_leakage`'s own try/except — a run that reached a conclusion always ships it).
    """
    if not isinstance(result, dict):
        return result
    answer = result.get("answer")
    chain = result.get("evidence_chain") or []
    if not isinstance(answer, str) or not answer:
        return result
    try:
        return _linkify_citations_inner(result, answer, chain)
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] citation rendering failed, shipping the answer as written: "
              f"{type(e).__name__}: {e}", flush=True)
        return result


def _linkify_citations_inner(result, answer, chain):
    # D2 — resolve from `ref_to_id` FIRST: the COMPLETE, closed-vocabulary F#/E# -> node_id map
    # `build_evidence_pack` built for this run (every id in it was already resolved from a real
    # survivor/telemetry-sample node — I10 is preserved, not widened). `evidence_chain` only ever
    # carried the WINNING hypothesis's own cited path, so a narrative citation that supported a
    # different (or no) hypothesis had no entry there and rendered as a dead "([1])" beside a live
    # "([4](kg://node/...))" — the exact half-linked defect this fixes. `evidence_chain` still
    # supplies the human-readable CLAIM text (ref_to_id carries ids only) and remains the sole
    # source of node ids for any older/fallback result shape that never ran build_evidence_pack.
    by_ref = {}
    ref_to_id = result.get("ref_to_id")
    if isinstance(ref_to_id, dict):
        for raw_ref, nid in ref_to_id.items():
            ref = str(raw_ref or "").strip().upper()
            if ref and nid:
                by_ref[ref] = (str(nid), "")
    for e in (chain if isinstance(chain, list) else []):
        if not isinstance(e, dict):
            continue
        ref, nid = str(e.get("cite") or "").strip().upper(), e.get("node_id")
        if not ref:
            continue
        claim = re.sub(r"\s+", " ", str(e.get("claim") or "")).strip()
        existing = by_ref.get(ref)
        if existing:
            # ref_to_id already resolved the id (authoritative) — only fill in the claim text.
            if not existing[1] and claim:
                by_ref[ref] = (existing[0], claim)
        elif nid:
            by_ref[ref] = (str(nid), claim)

    # A1 — per-ref chip LABEL (`<integration> · <snippet>`) from the `ref_meta` map tools.py ships
    # alongside `ref_to_id` (the pure-function boundary: this module has no KG access, so the
    # integration + snippet must arrive on `result`). A ref with no meta (older/fallback shape)
    # keeps its numbered clickable chip below — never a regression.
    ref_label = {}
    ref_meta = result.get("ref_meta")
    if isinstance(ref_meta, dict):
        for raw_ref, m in ref_meta.items():
            if not isinstance(m, dict):
                continue
            rk = str(raw_ref or "").strip().upper()
            if not rk:
                continue
            lbl = _chip_label(m.get("integration"), m.get("snippet"))
            if lbl:
                ref_label[rk] = lbl

    numbers, ordered = {}, []

    def _chip(ref):
        n = numbers.get(ref)
        if n is None:
            n = len(numbers) + 1
            numbers[ref] = n
            ordered.append(ref)
        hit = by_ref.get(ref)
        if not hit:
            return f"[{n}]"
        # A1 — restore the integration LOGO + truncated snippet: label the chip
        # `<integration> · <verbatim snippet>` (the frontend's citeSource contract) when
        # ref_meta resolved one; otherwise keep the numbered clickable chip so nothing regresses.
        label = ref_label.get(ref)
        return f"[{label}](kg://node/{hit[0]})" if label else f"[{n}](kg://node/{hit[0]})"

    def _make_sub(verbatim):
        def _sub(m):
            refs = []
            for raw in _REF_ONE_RX.findall(m.group("body")):
                ref = f"{raw[0].upper()}{int(raw[1:])}"    # F03 -> F3, e3 -> E3
                if ref not in refs:                        # a group never repeats a chip
                    refs.append(ref)
            if not refs:
                return m.group(0)
            if verbatim and any(r not in by_ref for r in refs):
                # Inside a QUOTED evidence span, an F#/E# that resolves to nothing is far more
                # likely to be the record's OWN text (an error code, a form field, "F1") than a
                # citation — so the run is left byte-verbatim rather than rewritten into a chip
                # that would silently edit quoted evidence.
                return m.group(0)
            chips = ", ".join(_chip(r) for r in refs)
            # A FULLY-parenthesised citation run — "(F1)" / "(F1, F2)" — otherwise renders as a
            # wall of "([intercom · …](kg://…))": a rendered pill is ALREADY a self-contained,
            # visually-bracketed chip, so the wrapping parens are pure clutter (this is exactly
            # what the report-preview path strips too — see frontend/lib/parseCaseFile.js
            # PAREN_CITE_RE). Drop BOTH parens ONLY when the run is fully enclosed; keep a lone
            # open/close so "(see F3)" -> "(see [1])" and "(F3 @2025-03-11)" stay correct.
            if m.group("open") and m.group("close"):
                return chips
            return (m.group("open") or "") + chips + (m.group("close") or "")
        return _sub

    out = dict(result)
    # Line-wise so a blockquote (`> "..."` — verbatim evidence, the same lines
    # `_sanitize_prompt_leakage` refuses to touch) can be handled conservatively. Order is
    # preserved, so chip numbering is still first-appearance order across the whole answer.
    out["answer"] = "\n".join(
        _REF_RUN_RX.sub(_make_sub(line.lstrip().startswith(">")), line)
        for line in answer.split("\n"))
    if not out.get("citations") and by_ref:
        # P1 — the structured sibling of the inline chips: the number the reader sees, plus the
        # full human claim that no longer belongs inline. Ordered by first appearance so the
        # strip matches the prose; if the writer cited nothing this pass recognised, fall back to
        # the chain's own order so the sources strip is never emptier than it used to be.
        seq = ordered or list(by_ref)
        cites = []
        for i, ref in enumerate(seq, 1):
            hit = by_ref.get(ref)
            if not hit:
                continue
            nid, claim = hit
            cites.append({"n": numbers.get(ref, i), "ref": ref, "node_id": nid,
                          "label": _lead_phrase(claim, cap=90) or ref,
                          "span": claim[:240] or None})
        if cites:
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
# Q3 (2026-07-25) — the leakage vocabulary was too narrow and shipped a NEW phrasing verbatim:
#   "The user instruction requested ruling out the tier restructure (H1) and cancellation flow
#    bugs (H3) as reasons. The evidence does not support ruling them out..."
# The user never wrote any such instruction — that is the system narrating its own scaffolding,
# AND falsely attributing it to the reader. The subject/verb vocabulary below is now built from
# two shared fragments so every self-referential subject ("the prompt", "the system prompt",
# "the user instruction", "the task instructions", "the directive") crossed with every directive
# verb (instructs/requested/asked/mandates/calls for/...) is covered by construction, instead of
# one hand-written alternation per observed phrasing.
_META_SUBJ = (r"(?:the\s+)?(?:user(?:'s)?\s+|system\s+|task\s+|above\s+)*"
              r"(?:prompt|instructions?|directive|guidance)")
_META_VERB = (r"(?:instructs?|instructed|says?|said|states?|stated|mandates?|mandated|"
              r"requires?|required|requests?|requested|asks?|asked|wants?|wanted|"
              r"specifies|specified|directs?|directed|dictates?|dictated|"
              r"calls?\s+for|called\s+for|tells?\s+(?:me|us)|told\s+(?:me|us))")
_META_LEAD = r"(?:that\s+)?(?:me\s+|us\s+|we\s+|you\s+|i\s+)?"
# The observed sentence continues with a GERUND ("...requested ruling out X") or an infinitive
# ("...instructs to rule out X"). Simply DROPPING the meta clause there leaves a fragment
# ("Ruling out the tier restructure as reasons.") and dropping the whole SENTENCE strands the
# next one's referent ("The evidence does not support ruling THEM out"). So this shape is
# REPHRASED, not deleted: the false attribution to the user is removed while the sentence stays
# whole and its meaning is preserved — ruling those out genuinely WAS a line of inquiry this run
# pursued (it is in `result["hypotheses"]`), it simply was not something the reader asked for.
_META_INQUIRY_RX = re.compile(
    r"\b" + _META_SUBJ + r"\s+" + _META_VERB + r"\s+" + _META_LEAD +
    r"(?=(?:to\s+)?[a-z]+ing\b|to\s+[a-z]+\b)", re.I)
# Everything else keeps the original behaviour: drop the self-referential clause, KEEP the
# substantive claim that followed it (re-capitalizing when the drop lands at a sentence start).
_META_PREFIX_RX = re.compile(
    r"\b" + _META_SUBJ + r"\s+" + _META_VERB + r"\s+" + _META_LEAD + r"(?:to\s+)?(?P<first>\w)?",
    re.I)
_META_PAREN_RX = re.compile(
    r"\(\s*(?:mandated\s+ceiling|per\s+(?:the\s+)?prompt|as\s+(?:instructed|mandated|required)"
    r"(?:\s+by\s+the\s+prompt)?|per\s+the\s+instructions?)\s*\)", re.I)
_META_TRAIL_RX = re.compile(
    r"[,;]?\s*\b(?:per\s+(?:the\s+)?prompt|per\s+the\s+instructions?|as\s+(?:the\s+)?"
    r"(?:prompt|instructions?)\s+(?:instructs?|mandates?|requires?)|as\s+instructed"
    r"(?:\s+by\s+the\s+prompt)?)\b", re.I)
_HYP_ID_RX = re.compile(r"\bH\d{1,2}\b")
# "H2 (Upgrade Fee Bug)" — the writer glossed the id itself; the gloss IS the human label.
_HYP_GLOSS_RX = re.compile(r"\b(H\d{1,2})\s*\(\s*([^()\n]{3,80}?)\s*\)")
# "the tier restructure (H1)" / "(H1, H3)" — a trailing id in parens is pure scaffolding; the
# phrase in front of it is already the human label, so the parenthetical just goes.
_HYP_PARENS_RX = re.compile(r"\s*\(\s*H\d{1,2}(?:\s*[,;/&]\s*H\d{1,2})*\s*\)")
# "H2 2025" / "H1'25" / "H1 FY25" / "H2 (2025)" — a bare id immediately followed by a
# year-like token (optionally paren-wrapped) is almost certainly a FISCAL HALF-YEAR
# reference ("second half of 2025"), not a hypothesis id.
_FISCAL_YEAR_TAIL_RX = re.compile(r"^[\s(]{0,3}(?:FY\s*)?['’]?\d{2,4}\b", re.I)


def _dehypothesize(text, result):
    """Q3 (second half) — never show the reader a bare `H1`/`H2`/`H3`.

    ROOT CAUSE the previous version missed: it built its id->label map from `h["text"]`, but on
    the SUCCESSFUL path `result["hypotheses"]` comes from R8 (`investigate.investigate`), whose
    items carry `statement`, not `text` — so the map was EMPTY and every id passed through
    untouched. Both keys are read now.

    Three deterministic rules, in order, applied per line (a verbatim quoted evidence line —
    `> "..."` — is never rewritten). Nothing is invented: an id with no resolvable label is left
    exactly as written rather than given a made-up name.
    """
    def _valid_gloss(g):
        # A gloss must read as a NAME: some letters, not another id, not a date/number that
        # merely happens to follow the id ("H2 (2025)" must never become "the 2025").
        return (len(g) >= 3 and re.search(r"[A-Za-z]{3}", g) and not _HYP_ID_RX.fullmatch(g)
                and not re.fullmatch(r"[\d\s.,:/%-]+", g))

    gloss = {}
    for m in _HYP_GLOSS_RX.finditer(text):
        g = re.sub(r"\s+", " ", m.group(2)).strip()
        if _valid_gloss(g):
            gloss.setdefault(m.group(1).upper(), g)
    hyp_text = {}
    for h in (result.get("hypotheses") or []):
        if not isinstance(h, dict):
            continue
        hid = str(h.get("id") or "").strip().upper()
        raw = re.sub(r"\s+", " ", str(h.get("text") or h.get("statement") or "")).strip()
        if hid and raw:
            hyp_text[hid] = (raw[:88].rstrip(" ,.;:-") + "…") if len(raw) > 88 else raw
    if not gloss and not hyp_text:
        return text

    lines = text.split("\n")
    for i, line in enumerate(lines):
        if line.lstrip().startswith(">"):
            continue
        # (a) "H2 (Upgrade Fee Bug): ..." -> "Upgrade Fee Bug: ...". ONLY when the parenthetical
        #     was accepted as a real gloss above — otherwise leave the whole match alone and let
        #     (c) map the id, so "H2 (2025)" can never turn into "2025".
        #     Uses THIS match's OWN parenthetical, re-validated — never a different
        #     occurrence's gloss from the global dict. Two same-text ids can appear with
        #     different trailing content ("H2 (2025)" earlier, "H2 (Upgrade Fee Bug)" later);
        #     substituting by a global id->gloss lookup here would let the SECOND occurrence's
        #     gloss silently overwrite the FIRST occurrence's own (invalid, left-alone) content.
        def _sub_gloss(m):
            g = re.sub(r"\s+", " ", m.group(2)).strip()
            return g if _valid_gloss(g) else m.group(0)
        line = _HYP_GLOSS_RX.sub(_sub_gloss, line)
        # (b) "the tier restructure (H1) and cancellation flow bugs (H3)" -> drop the ids
        line = _HYP_PARENS_RX.sub("", line)

        # (c) any bare id left -> its human label, capitalized when it opens a sentence.
        # GUARD: a bare id immediately followed by a year-like token ("H2 2025", "H1'25",
        # "H1 FY25") is almost certainly a FISCAL HALF-YEAR reference ("second half of
        # 2025"), not a hypothesis id — a wrong rewrite here doesn't just leave scaffolding
        # in, it CORRUPTS a legitimate business phrase with an unrelated hypothesis's gloss
        # (measured: "Churn was highest in H2 2025" -> "...in the Upgrade Fee Bug 2025").
        def _sub_id(m, _line=line):
            hid = m.group(0).upper()
            if _FISCAL_YEAR_TAIL_RX.match(_line[m.end():]):
                return m.group(0)                  # "H2 2025" — a fiscal half, not a hyp id
            if gloss.get(hid):
                phrase = f"the {gloss[hid]}"
            elif hyp_text.get(hid):
                phrase = f"the possibility that {hyp_text[hid]}"
            else:
                return m.group(0)                  # unknown id — never invent a name for it
            before = _line[:m.start()]
            if before.strip() == "" or before.rstrip()[-1:] in ".!?":
                phrase = phrase[:1].upper() + phrase[1:]
            return phrase
        lines[i] = _HYP_ID_RX.sub(_sub_id, line)
    return "\n".join(lines)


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

        # (1) REPHRASE the "…requested ruling out X" / "…instructs to rule out X" shape — see
        #     the note on _META_INQUIRY_RX for why this one must not be a plain deletion.
        def _sub_inquiry(m):
            lead = "One line of inquiry was " if _sentence_start_before(m.start()) \
                else "one line of inquiry was "
            return lead
        text = _META_INQUIRY_RX.sub(_sub_inquiry, text)

        # (2) DROP every other purely self-referential clause, keeping the claim that follows.
        def _sub_prefix(m):
            first = m.group("first") or ""
            if first and _sentence_start_before(m.start()):
                return first.upper()
            return first
        text = _META_PREFIX_RX.sub(_sub_prefix, text)
        text = _META_PAREN_RX.sub("", text)
        text = _META_TRAIL_RX.sub("", text)

        # (3) NEVER ship a bare hypothesis id (H1/H2/H3) — see _dehypothesize.
        text = _dehypothesize(text, result)

        # Cosmetic cleanup left by any drop above — never touches substantive words.
        text = re.sub(r"[ \t]{2,}", " ", text)
        # A dropped clause can strand a space before the punctuation that followed it
        # ("...at medium ." after "(mandated ceiling), per the prompt" is removed).
        text = re.sub(r"[ \t]+([,.;:!?])", r"\1", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        text = re.sub(r"^\s*[,;:]\s*", "", text, flags=re.M)
        text = text.strip()
    except Exception:                                             # noqa: BLE001 — never lose a good answer
        return result

    if text and text != answer:
        result = dict(result)
        result["answer"] = text
    return result


# ─────────────────────────────────────────────────────────────────────────────────────────
# A2 — TRACKING-METRIC SIDECAR (2026-07-25). The agentic path produced NO North-Star tracking
# metric at all — `brain/read/agentic/` never called `brain.read.metric`, so the "first the
# internal metric, then the web-scraping external metric" behaviour the legacy pipeline emits
# was gone. This wires the SAME sidecar `investigate_all.run` runs (~L1292): after the answer is
# ready, derive the grounded metric SET (internal north-star + supporting, menu-locked to REAL
# events, + the external/web-scrape definition slot), ride it into `result["tracking_metric"]`,
# and emit a live `metric_derived` event.
#
# It is PURELY ADDITIVE and CANNOT lose the finished answer: the answer already streamed
# (answer_ready) before this runs, it is derived on a bounded daemon thread that is abandoned
# (never blocking `em.final`) if it overruns, and every failure is swallowed. `metric.py` never
# touches a gate — this can only ADD a metric, never change the verdict.
#
# The one real dependency is a telemetry `event_scan` carrying the `evidence_contract` that
# `metric._scope_and_menu` reads. The agentic path traverses the KG LAZILY (LazyKG), but
# `events.intelligent_scan`/`scan` need the whole-graph interface (`.signals`/`.nodes`), so the
# sidecar loads the full graph ONCE here (cheap from the KG snapshot cache, and post-answer so it
# never delays the user's answer) exactly as the legacy pipeline already does.
# ─────────────────────────────────────────────────────────────────────────────────────────
def _build_event_scan(events_mod, embed_client, full_kg, ctx, query, survivor_ids):
    """Build the telemetry `event_scan` (carrying the `evidence_contract` metric.py consumes),
    mirroring investigate_all.run's own intelligent_scan/scan branch. Best-effort: returns None
    when there is too little product/transaction telemetry — then no metric is derived (honest,
    exactly the legacy behaviour on a workspace with no business telemetry)."""
    # BUDGET NESTING, THE THIRD INSTANCE (measured 2026-07-26 — same defect class as the
    # finish-watchdog and field-index cases). `intelligent_scan` is TOPIC-FIRST: before it can
    # return anything it makes READ_EVENT_TOPIC_SAMPLES concurrent LLM calls to pick the query's
    # event topics (§0k). That does not fit inside METRIC_SIDECAR_MAX_SEC=45s, which ALSO has to
    # cover metric.py's own picker (METRIC_LLM_TIMEOUT=30s). Measured across three live runs: the
    # sidecar burned its entire 45s cap every time and shipped NO metric, so every investigation
    # paid 45 seconds of dead air after the answer was already written, for nothing.
    #
    # The scan therefore gets its own sub-budget rather than the whole cap. If it cannot finish in
    # that, we fall through to the cheap deterministic `scan` below — and if that is empty too, the
    # metric is skipped in milliseconds instead of minutes. Correctness is untouched: a metric is
    # additive, and metric.py already returns None on an empty scan (verified: 0.0s).
    if getattr(brain_config, "EVENTS_INTELLIGENT", True) and METRIC_SCAN_MAX_SEC > 0:
        box = {}

        def _scan():
            try:
                box["es"] = events_mod.intelligent_scan(
                    full_kg, query_text=query, survivor_ids=survivor_ids)
            except Exception as e:                                # noqa: BLE001
                box["err"] = e

        th = threading.Thread(target=_scan, name="agentic-metric-eventscan", daemon=True)
        th.start()
        th.join(timeout=METRIC_SCAN_MAX_SEC)
        if th.is_alive():
            print(f"[agentic] metric event scan exceeded its {METRIC_SCAN_MAX_SEC:.0f}s sub-budget "
                  f"— falling back to the cheap scan so the metric does not eat the whole sidecar",
                  flush=True)
        elif isinstance(box.get("err"), llm_mod.HaltError):
            raise box["err"]
        elif box.get("err") is not None:
            print(f"[agentic] metric intelligent_scan failed: "
                  f"{type(box['err']).__name__}: {box['err']}", flush=True)
        elif box.get("es"):
            return box["es"]
    try:
        qvec = getattr(ctx, "query_emb", None)
        if qvec is None:
            qvec = embed_client.embed([query])[0]
        return events_mod.scan(full_kg, qvec, query_text=query, survivor_ids=survivor_ids)
    except llm_mod.HaltError:
        raise
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] metric events.scan failed: {type(e).__name__}: {e}", flush=True)
        return None


def _start_graph_prewarm(ctx):
    """A2 — pre-warm the full-graph snapshot for the post-answer metric sidecar on a DAEMON thread,
    started at run-START so it overlaps the (much longer, compute/LLM-bound) investigation.

    WHY it must run early, not just in the sidecar: the agentic entry (`brain.read.agentic.run`)
    NEVER calls `graph.load()` (the agentic path traverses the KG LAZILY), so the sidecar's own
    load is the FIRST — and a cold build over the whole corpus can be tens of seconds. graph.load()
    is I/O-bound (a DB fetch + build) so it overlaps the investigation's compute cheaply, and —
    critically — it completes + SAVES the shared disk snapshot DURING the run, so the sidecar loads
    it warm AND the snapshot is reliably built for every future run (nothing else in the agentic
    process would build it). Best-effort; the result lands on `ctx._full_kg`; never raises.

    Only started when `ctx.store.db == BRAIN_DB` (the production invariant — the real entry passes
    `db=os.environ['BRAIN_DB']`), so this background load can NEVER read the wrong workspace's graph
    (HARD RULE: workspace isolation). A mismatched direct import falls back to the sidecar's own
    isolation-safe (BRAIN_DB-juggled) load."""
    def _warm():
        try:
            from .. import graph as graph_mod
            ctx._full_kg = graph_mod.load()
        except Exception as e:                                    # noqa: BLE001
            print(f"[agentic] graph pre-warm failed (non-fatal): {type(e).__name__}: {e}", flush=True)
    t = threading.Thread(target=_warm, name="agentic-graph-prewarm", daemon=True)
    t.start()
    return t


def _acquire_full_graph(ctx, graph_mod):
    """A2 — return the full `graph.KG` for the metric sidecar, RACE-FREE. Prefers the run-start
    pre-warm (`ctx._full_kg`), joining its thread within budget; NEVER starts a competing load
    while the pre-warm is still building (that would double-load the whole graph). Only when no
    pre-warm ran (db mismatch / METRIC_DERIVE toggled) does it do a direct, isolation-safe load.
    Returns the KG or None (None → skip the metric this run; the pre-warm's snapshot makes the next
    run warm)."""
    full_kg = getattr(ctx, "_full_kg", None)
    if full_kg is not None:
        return full_kg
    warm_t = getattr(ctx, "_graph_warm_thread", None)
    if warm_t is not None:
        # a pre-warm IS running — wait for IT (never a competing load), bounded by our budget.
        warm_t.join(timeout=max(1.0, METRIC_SIDECAR_MAX_SEC - 20.0))
        return getattr(ctx, "_full_kg", None)     # None → still building; skip, don't compete
    # No pre-warm ran (direct import with a mismatched db) — load now, isolation-safe.
    store_db = getattr(getattr(ctx, "store", None), "db", None)
    prev = os.environ.get("BRAIN_DB")
    if store_db and store_db != prev:
        os.environ["BRAIN_DB"] = store_db
    try:
        return graph_mod.load()
    finally:
        if prev is None:
            os.environ.pop("BRAIN_DB", None)
        elif os.environ.get("BRAIN_DB") != prev:
            os.environ["BRAIN_DB"] = prev


def _derive_tracking_metric(query, ctx, result, em, is_live, deadline_ts=None):
    """A2 — the post-answer North-Star tracking-metric derivation, mirroring investigate_all.run's
    own metric block. Derives the grounded metric SET (north-star + supporting + external slot),
    rides it into `result["tracking_metric"]` and emits `metric_derived`. Runs ONLY when the run
    reached a real, evidence-backed conclusion (survivors present, not halted); a no-data/halted
    result never fabricates a metric.

    `is_live()` gates the final attach+emit — `_run_metric_sidecar` runs this on a bounded thread
    and flips it False the instant it stops waiting, so an abandoned-then-late-finishing derivation
    can never mutate `result` after `em.final` shipped or emit a stray event."""
    if not getattr(brain_config, "METRIC_DERIVE", False):
        return
    # Each of these is a legitimate reason NOT to fabricate a metric — but they used to be SILENT,
    # which is why "the metrics never lock" was undiagnosable from a log. Say which one fired.
    if not (ctx.survivors and result.get("answer") and not result.get("halted")):
        print(f"[agentic] tracking metric skipped — survivors={len(ctx.survivors or [])} "
              f"answer={bool(result.get('answer'))} halted={bool(result.get('halted'))}; "
              f"the initiative will have no metric to lock into Measure.", flush=True)
        return
    try:
        from .. import graph as graph_mod
        from .. import events as events_mod
        from .. import metric as metric_mod
        from .. import embed_client as embed_mod
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] metric sidecar imports unavailable: {type(e).__name__}: {e}", flush=True)
        return

    # Give the sidecar's own LLM picks real runway (the answer is already shipped); the bounded
    # runner + the Layer-1 hard deadline still cap total wall-clock.
    try:
        llm_mod.extend_deadline_to(time.time() + METRIC_SIDECAR_MAX_SEC)
    except Exception:                                            # noqa: BLE001
        pass
    full_kg = _acquire_full_graph(ctx, graph_mod)
    if full_kg is None:
        # graph not ready — skip (additive). Logged: this was another silent path to a
        # metric-less initiative.
        print("[agentic] tracking metric skipped — the full graph was still loading.", flush=True)
        return
    survivor_ids = [s["id"] for s in (ctx.survivors or []) if s.get("id")]
    event_scan = _build_event_scan(events_mod, embed_mod, full_kg, ctx, query, survivor_ids)
    partial = dict(result)
    partial.setdefault("evidence_frame", {"query": query})
    if getattr(brain_config, "METRIC_SET_ENABLE", True):
        # `deadline_ts` lets the SET derivation drop its OPTIONAL before/after delta (a second full
        # menu enumeration) rather than run out of time and lose the whole set.
        tm = metric_mod.derive_metric_set(full_kg, query, partial, event_scan,
                                          cache_sig=ctx.kg_signature or "", deadline_ts=deadline_ts)
    else:
        tm = metric_mod.derive_tracking_metric(full_kg, query, partial, event_scan,
                                               cache_sig=ctx.kg_signature or "")

    if tm and is_live():
        result["tracking_metric"] = tm            # rides into `final` + persistence
        try:
            em.metric_derived(tm)                 # live event (rides the whole nested metric_set)
        except Exception:                          # noqa: BLE001
            pass


def _run_metric_sidecar(query, ctx, result, em, hard_deadline_ts):
    """A2 — run `_derive_tracking_metric` on a BOUNDED daemon thread so it can NEVER delay or
    displace the finished answer. It gets at most METRIC_SIDECAR_MAX_SEC (and always leaves a
    margin before the Layer-1 hard deadline); if it overruns it is abandoned and `em.final(result)`
    still ships the good answer immediately. `state['live']` is flipped False on abandonment so a
    late-finishing derivation can't emit/attach after the answer shipped. Never raises."""
    try:
        cap = min(METRIC_SIDECAR_MAX_SEC, hard_deadline_ts - time.time() - 15.0)
    except Exception:                                            # noqa: BLE001
        return
    if cap <= 1.0:
        # SILENT before (2026-07-26). A long run that spent its whole budget landed here and shipped
        # with no tracking metric, and nothing in the log said so — the initiative then had nothing
        # to lock into Measure and it looked like the lock was broken.
        print(f"[agentic] tracking metric skipped — only {cap:.0f}s left before the hard deadline "
              f"(the answer already shipped; the initiative will have no metric to lock).", flush=True)
        return
    state = {"live": True}

    def _work():
        try:
            # PERF (#4, targeted): run the metric's LLM calls at their INTENDED cheap effort
            # (METRIC_REASONING_EFFORT='low' — the grounding lock does the rigor; metric.py already
            # asks for it, but llm_core._fireworks_effort otherwise raises every product call to MAX).
            # Scoped to the metric ONLY via the same _reasoning_override the kernel uses, so no other
            # product call is affected. This runs post-loop on its own thread with NO concurrent LLM
            # call, and the subprocess is one-shot, so setting the effort here is contention-free. It
            # keeps the additive metric fast enough to reliably finish inside the (bounded) cap above.
            _eff = getattr(brain_config, "METRIC_REASONING_EFFORT", "low")
            _dl = time.time() + cap                                # the sidecar's OWN wall (see `cap`)
            try:
                with agent_tools._reasoning_override(_eff):        # noqa: SLF001 — same override the kernel uses
                    _derive_tracking_metric(query, ctx, result, em, lambda: state["live"], deadline_ts=_dl)
            except Exception:
                # if the config lock is momentarily unavailable, still derive (at the default pin) —
                # a slower metric is better than none, and the cap still protects the answer.
                _derive_tracking_metric(query, ctx, result, em, lambda: state["live"], deadline_ts=_dl)
        except Exception as e:                                    # noqa: BLE001 — never crash the run
            print(f"[agentic] tracking-metric sidecar failed (non-fatal): {type(e).__name__}: {e}",
                  flush=True)

    t = threading.Thread(target=_work, name="agentic-metric-sidecar", daemon=True)
    t.start()
    t.join(timeout=cap)
    if t.is_alive():
        state["live"] = False
        print(f"[agentic] tracking-metric sidecar exceeded {cap:.0f}s — shipping the answer "
              f"without it (additive; nothing was lost).", flush=True)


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
    text = _lead_phrase(brief.get("label") or member.get("text") or "", cap=48)   # fits the frontend pill (see _chip_label)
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


# The readable-identifier helpers live in `..detective` so BOTH deterministic answer paths use
# one implementation: this module's `_compose_deterministic_answer` and `detective`'s own
# `build_expanded_narrative` (which is what actually ships whenever the final writer returns
# empty — and is where the doubled "Paymentdeclinederror paymentdeclinederror:" the user saw
# came from). Re-exported under the original names so callers here read unchanged.
_humanize_identifier = _detective.humanize_identifier
_plain_title = _detective.plain_label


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
    title = _plain_title(group.get("label") or "Untitled finding")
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
        noun = "problem" if headline_n == 1 else "problems"
        if n_req:
            # the user actually asked for a number — answer in those terms
            count_word = str(n_req)
            lede = (f"Here's the {count_word} biggest {noun} {framing}, based on what the evidence "
                    f"actually shows:" if framing else
                    f"Here's what's going wrong — the {count_word} biggest {noun}, ranked by how "
                    f"much evidence backs each one:")
        else:
            # HONESTY FIX (2026-07-26): this used to announce "the 3 biggest problems" whenever the
            # question named no count, because `headline_n` silently defaults to 3. A reader who
            # asked an open "why is X happening?" then sees a top-3 framing they never requested and
            # reasonably concludes the system has confused their question with an earlier one. Say
            # what this actually is — the areas the evidence clusters into, however many that is.
            lede = ("Here's what the evidence points to"
                    + (f", {framing}" if framing else "")
                    + (f" — {headline_n} distinct {noun}, strongest evidence first:"
                       if headline_n > 1 else ":"))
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
            title = _plain_title(g.get("label") or "Untitled")
            lines.append(f"- **{title[:1].upper()}{title[1:]}** — " + " · ".join(links))
    if not lines:
        lines = ["I have grounded evidence but could not group it into distinct findings."]
    narrative = "\n".join(lines).strip() + (
        "\n\nA note on this answer: the write-up model wasn't available, so this summary was "
        "built directly from the grounded evidence itself — nothing above was invented, and "
        "every citation opens the real record it came from.")
    return narrative, cites


def _warm_field_index():
    """Build the structured-field index on a background thread at the START of a run.

    MEASURED (2026-07-26, and this is a budget-nesting mismatch of exactly the same shape as the
    watchdog bug): `evidence_tools.field_index()` costs 33.5s warm (127s cold — it samples every
    (integration, stream) pair). The tracking-metric sidecar calls it, via `classify_events`,
    BEFORE its first LLM pick — and that pick has its own 30s timeout, inside a sidecar capped at
    45s. 33.5 + 30 > 45, so on both live runs the metric burned the entire cap and delivered
    nothing, costing the reader 45s of dead time after the answer was already written.

    The index is a pure function of the corpus and is cached process-wide, so the cheapest fix is
    to stop paying for it at the worst possible moment. An investigation runs for minutes before
    the sidecar starts; building it up front means the sidecar finds it cached and only pays for
    its own reasoning. `describe_data` and `count_events` get the same benefit mid-run.

    Daemon thread, never raises, and correctness is untouched either way — this only moves WHEN a
    deterministic computation happens.
    """
    if os.environ.get("AGENTIC_WARM_FIELD_INDEX", "1") in ("0", "false", ""):
        return

    def _work():
        try:
            t0 = time.time()
            from .. import evidence_tools
            idx = evidence_tools.field_index()
            print(f"[agentic] field index warm: {len(idx or {})} stream(s) in "
                  f"{time.time() - t0:.1f}s (off the metric sidecar's critical path)", flush=True)
        except Exception as e:                                    # noqa: BLE001 — purely additive
            print(f"[agentic] field-index warm failed (non-fatal): {type(e).__name__}: {e}",
                  flush=True)

    threading.Thread(target=_work, name="agentic-warm-field-index", daemon=True).start()


def _wait_for_inflight_kernel(ctx, em, hard_deadline_ts, poll=1.0):
    """Give a still-running locked-synthesis kernel a bounded chance to land its answer.

    `tools._drive_with_watchdog` abandons a generator on timeout but cannot kill the daemon
    thread behind it — so "the watchdog fired" and "the kernel failed" are NOT the same thing.
    This closes that gap: if `ctx.kernel_started_at` says a kernel is in flight and
    `ctx.final_result` is still unset, poll briefly for it to land.

    Deliberately bounded three ways so this can never itself become a hang: `KERNEL_WAIT_SEC`,
    the run's hard deadline, and the in-flight marker being cleared (which the kernel's own
    error paths do when they genuinely give up). Returns True if a result landed.
    """
    started = getattr(ctx, "kernel_started_at", None)
    if ctx.final_result is not None or not started:
        return ctx.final_result is not None
    limit = time.time() + max(0.0, KERNEL_WAIT_SEC)
    if hard_deadline_ts:
        limit = min(limit, hard_deadline_ts + HARD_DEADLINE_GRACE_SEC)
    told = False
    while time.time() < limit:
        if ctx.final_result is not None:
            print(f"[agentic] in-flight kernel landed after the watchdog abandoned it "
                  f"({time.time() - started:.0f}s in) — shipping the REAL answer", flush=True)
            return True
        if getattr(ctx, "kernel_started_at", None) is None:
            return False                       # the kernel reported a genuine failure — stop waiting
        if not told:
            told = True
            try:
                em.note("The written answer is still being composed — holding for it rather than "
                        "falling back to a summary.")
            except Exception:
                pass
        time.sleep(poll)
    return ctx.final_result is not None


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


def _is_auth_abort(exc) -> bool:
    """True when the loop died because an LLM Authorization header was empty / illegal.

    That failure cannot recover by calling finish_investigation — every further LLM call
    hits the same empty Bearer. Retrying is what froze the UI on 'Still investigating…'
    after the honest 'agent loop stopped early (…Illegal header value b\\'Bearer \\')' note.
    """
    if exc is None:
        return False
    msg = f"{type(exc).__name__}: {exc}".lower()
    # Chain: LocalProtocolError wrapped in RuntimeError from agentloop / httpx.
    cause = getattr(exc, "__cause__", None)
    if cause is not None:
        msg += f" | {type(cause).__name__}: {cause}".lower()
    return (
        "illegal header value" in msg
        or "bearer " in msg and ("empty" in msg or "illegal" in msg)
        or ("api_key is empty" in msg or "is empty — cannot call" in msg)
    )


def _auth_abort_result(query, em, exc):
    """Honest terminal result when the LLM gateway key never made it into the child process."""
    elapsed = round(time.time() - em.t0)
    detail = f"{type(exc).__name__}: {exc}" if exc is not None else "missing API key"
    msg = (
        f"I halted this investigation after about {elapsed}s — the reasoning model could not "
        f"be reached because its API key was empty in this process ({detail}). "
        f"Nothing was fabricated. Check that DEEPINFRA_API_KEY / FIREWORKS_API_KEY / "
        f"OPENROUTER_API_KEY is set in .env (an empty inherited env var blocks dotenv fill), "
        f"then retry."
    )
    em.stage("halted", "Investigation halted — model API key missing", "clock",
             status="done", cot=msg)
    return {"route": "investigation", "query": query, "halted": True, "answer": msg,
            "confidence": "none", "root_cause": None, "causal_status": "no_data",
            "evidence_chain": [], "ruled_out": [], "missing_data": "", "counter_evidence": [],
            "hypotheses": [], "primary": None, "timeline": [], "stats": {}, "case_file": None,
            "sub_questions": [], "topics": [],
            "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}


def _drive_loop(em, gen, hard_deadline_ts):
    """Consume the agentloop generator, throttling its REASONING/CONTENT deltas into periodic
    `em.note(...)` pulses (U3 — NOT a timeline stage card, see the module docstring; the
    buffering/cadence still mirrors `investigate_all._investigate`'s own `_live()`
    head-anchored-buffer pattern so keepalive timing matches everywhere else on this stream).
    Also intercepts the exact moment `finish_investigation` starts running (its
    FIRST yielded `step` event, before the handler's own deadline check) to extend the brain
    deadline with the kernel's guaranteed runway — a Python generator is paused at that yield
    until this loop asks for the next item, so the extension lands before the kernel's own
    LLM calls fire. Never lets a provider/transport exception here crash the whole run — that
    is exactly the kind of failure `_auto_finish` + the no-conclusion/halted fallbacks exist
    to degrade gracefully from.

    Returns the abort exception (or None). Auth/empty-Bearer aborts MUST be returned so
    `_run_body` can skip `_auto_finish` (another LLM call that would hang the same way).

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
    abort = None

    def _flush(buf, state):
        full = "".join(buf)
        now = time.time()
        if (len(full) - state[0] >= brain_config.STAGE_COT_MIN_CHARS
                and now - state[1] >= brain_config.STAGE_COT_INTERVAL_SEC):
            state[0], state[1] = len(full), now
            cap = brain_config.STAGE_COT_MAX_CHARS
            # U3 — this used to open an "Investigator agent — reasoning" STAGE CARD in the
            # timeline: raw tool-selection chatter from the loop's own model, not a real
            # investigation stage, and noise the user asked to have removed. Emitted as a
            # plain `note` instead: the SAME bytes still go out on the SSE wire (route.ts's
            # `handle()` keepalives on any `note`/`progress`/`metric_derived` frame, exactly
            # like the jury/agent "going quiet" case already does), so a long silent stretch
            # can never look like a dead connection — but no timeline card is opened/closed
            # for it, and none of the 11 tool-stage cards are affected.
            em.note((full[:cap] + "…") if len(full) > cap else full)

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
        abort = e
        em.note(f"A single step took too long ({e}) and was abandoned — finalizing with "
                "what was gathered so far. Nothing was fabricated.")
    except Exception as e:                                        # noqa: BLE001 — never crash the run
        abort = e
        em.note(f"agent loop stopped early ({type(e).__name__}: {e}); finalizing with what was gathered.")

    # U3 — no trailing "done" card either: nothing was opened above (see `_flush`), so there
    # is nothing to close. `reasoning_buf`/`content_buf` still exist for the throttling state
    # `_flush` needs while the loop runs; no final emission is needed once it ends.
    return abort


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
    _warm_field_index()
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
    # WARM THE VECTOR INDEX HERE — deliberately, and OUTSIDE the per-tool watchdog.
    #
    # MEASURED FAILURE THIS FIXES: the ANN index is built lazily on first use. When its cache is
    # cold or invalidated (e.g. an ANN_SCHEMA bump), that build is ~117s on this corpus — and it
    # used to land INSIDE whichever tool first needed a vector (`scope_topics`). That tool then
    # blew its 180s step watchdog, was abandoned mid-flight, and the abandoned thread kept holding
    # `_CFG_LOCK`, which later timed out the finish-time rescue. One cold cache => a whole
    # investigation degraded to "No grounded evidence" for purely infrastructural reasons.
    #
    # Building it during the stage that literally says "Connecting to the knowledge graph" is both
    # honest and structurally safe: no step watchdog is armed yet, so a slow first build costs
    # latency instead of correctness. Best-effort — a failure here must not abort the run, since
    # `semantic()` still degrades to a bounded brute-force matmul.
    try:
        if not ctx.store.ensure_ann():
            em.stage("load", "Vector index unavailable", "database", status="running",
                     cot="Semantic search will fall back to a bounded scan for this run.")
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] ANN warm failed: {type(e).__name__}: {e}", flush=True)

    # WARM THE QUERY EMBEDDER TOO (#2) — ensure_ann warms only the STORED vectors, never the query
    # model. The first query embed happens INSIDE scope_topics (scope.scope → embedder.embed([query]));
    # if the resident kg_worker is cold/down, that cold-loads a ~1GB EmbeddingGemma ON the scope card
    # (or waits out a 45s worker /embed timeout) — the literal "loads on Scoping topics too much" stall.
    # Warming it here, still under the honest "Connecting to the knowledge graph" stage and OUTSIDE any
    # per-tool watchdog, moves that one-time cost off the visible scope stall. Best-effort, never blocks.
    try:
        from .. import embed_client as _embed_client
        _embed_client.embed(["warmup"])
    except Exception as e:                                        # noqa: BLE001
        print(f"[agentic] embedder warm failed (non-fatal): {type(e).__name__}: {e}", flush=True)

    em.stage("load", "Knowledge graph ready", "database", status="done",
             cot=(f"{stats.get('nodes', 0):,} nodes · {stats.get('edges', 0):,} edges available "
                  f"(fetched lazily as the agent investigates)." if stats else
                  "Knowledge graph store ready."), detail=stats)

    agent_tools.register_all(ctx)

    # A2 — kick off the full-graph pre-warm for the post-answer metric sidecar NOW, so its cold
    # build overlaps the (much longer) investigation and its shared disk snapshot is reliably saved
    # before the process exits (see `_start_graph_prewarm`). Best-effort; never blocks; gated on the
    # workspace-isolation invariant so it can only ever load THIS run's KG.
    ctx._full_kg = None
    ctx._graph_warm_thread = None
    if (getattr(brain_config, "METRIC_DERIVE", False)
            and getattr(ctx.store, "db", None) == os.environ.get("BRAIN_DB")):
        try:
            ctx._graph_warm_thread = _start_graph_prewarm(ctx)
        except Exception as e:                                    # noqa: BLE001
            print(f"[agentic] graph pre-warm start failed (non-fatal): {type(e).__name__}: {e}", flush=True)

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
    loop_abort = _drive_loop(em, gen, hard_deadline_ts)

    # Empty/illegal Authorization: Bearer  — every further LLM call fails the same way. Do NOT
    # wait for an in-flight kernel or call `_auto_finish` (both re-hit the provider and hang the
    # UI on "Still investigating…" / "Finishing investigation"). Ship an honest halt + final.
    if _is_auth_abort(loop_abort) and ctx.final_result is None:
        result = _auth_abort_result(query, em, loop_abort)
        result = _linkify_citations(result)
        result = _sanitize_prompt_leakage(result)
        em.final(result)
        _seal_emitter(em)  # stop watchdog heartbeats / stray stage cards after the halt
        return result

    # ── D6 (MEASURED BUG, 2026-07-26): a kernel that is STILL WRITING is not a kernel that
    # failed. `tools._drive_with_watchdog` abandons the GENERATOR on a timeout but the daemon
    # thread behind it keeps running (that tradeoff is documented at its definition) — so a slow
    # synthesis would be abandoned here, the fallback shipped, and then the abandoned thread would
    # complete, set `ctx.final_result` and emit its own "Investigation complete" card. The user
    # saw both: a real medium-confidence answer card sitting next to
    # "Evidence gated, synthesis unavailable", with the code-composed fallback as the shipped
    # answer. Waiting a bounded moment for the answer that is already almost written is strictly
    # better than composing a worse one from the same evidence.
    _wait_for_inflight_kernel(ctx, em, hard_deadline_ts)

    if ctx.final_result is None:
        # I11/I7 — the loop ended without the model concluding (never called
        # finish_investigation, or hit the turn/time cap). Run the SAME locked kernel it would
        # have, with an honest hint, so every run still gets a real evidence-gated answer.
        llm_mod.extend_deadline_to(time.time() + KERNEL_RESERVE_SEC)
        _auto_finish(ctx, "the agent's turn/time budget was reached without an explicit conclusion",
                     hard_deadline_ts)
        # the auto-finish path can be abandoned by the very same watchdog — wait for it too
        _wait_for_inflight_kernel(ctx, em, hard_deadline_ts)

    if ctx.final_result is None:
        halted = False
        try:
            llm_mod._check_deadline()                      # noqa: SLF001 — the deadline authority itself
        except llm_mod.HaltError:
            halted = True
        except Exception:
            pass
        result = _halted_result(query, em) if halted else _noconclusion_result(query, em, ctx)
        # LAST-MOMENT RE-CHECK: composing the fallback itself takes a second or two, and the
        # in-flight kernel may have landed during it. A real answer always wins over a fallback.
        if ctx.final_result is not None:
            result = dict(ctx.final_result)
            result["route"] = "investigation"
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
    # A2 — post-answer North-Star TRACKING-METRIC sidecar (additive; mirrors investigate_all.run
    # ~L1292). Bounded on its own thread so it can never delay/displace the already-streamed
    # answer; a failure/overrun is swallowed and `result` ships exactly as synthesized. Attaches
    # `result["tracking_metric"]` (north-star + nested metric_set incl. the external/web slot) and
    # emits a live `metric_derived` event.
    # THE SIDECAR IS RETIRED — the metric is now derived INSIDE the finish kernel (tools.py, the
    # `derive_metrics` tool + its kernel auto-run) and arrives on `result["metric_pool"]`.
    #
    # Why it had to move rather than just get a bigger cap: as a post-answer thread it was racing a
    # wall-clock budget it could not fit inside, and measured across live runs it lost that race on
    # essentially every one — the answer shipped, `tracking_metric` was absent, `_build_measure_lock`
    # got `{}`, and nothing was ever locked into Measure. Deriving it in the kernel makes it a
    # product of the investigation instead of a leftover, and removes ~45s of dead air between
    # `answer_ready` and `final` that the user was paying for a guaranteed-zero outcome.
    #
    # The legacy single-metric shape is still emitted for consumers that predate the pool, so
    # nothing downstream has to change in the same commit.
    if not _emit_metric_from_pool(result, em) and not result.get("tracking_metric"):
        # FALLBACK — the kernel produced no pool (derive_metrics failed, the graph was still
        # loading, or the run halted before the kernel got there). Without this the initiative
        # would be created with NO metric at all and Measure would have nothing to lock, which is
        # a REGRESSION against the old sidecar rather than the improvement this change is for.
        # Bounded exactly as the sidecar was, and still additive: an overrun ships the answer.
        _run_metric_sidecar(query, ctx, result, em, hard_deadline_ts)
    em.final(result)
    return result


def _emit_metric_from_pool(result, em):
    """Bridge the kernel's `metric_pool` to the legacy `tracking_metric` shape + live event.
    Returns True when a metric was attached, so the caller can fall back when it was not.

    Allocation across N split initiatives happens later (at initiative creation, where the groups
    are actually known). What ships here is the pool's best candidate, so a single-initiative
    create — the common case — has an immediately usable metric with no extra work.
    """
    try:
        pool = result.get("metric_pool") or {}
        cands = pool.get("candidates") or []
        ext = pool.get("external_candidates") or []
        if not cands and not ext:
            return False
        best = (cands or ext)[0]
        tm = dict(best.get("metric") or {})
        tm.setdefault("slot_id", "main")
        tm.setdefault("role", "northstar")
        tm["candidate_id"] = best.get("candidate_id")
        tm["pool_key"] = pool.get("pool_key")
        result.setdefault("tracking_metric", tm)
        try:
            em.metric_derived(tm)
        except Exception:                                             # noqa: BLE001
            pass
        return True
    except Exception as e:                                            # noqa: BLE001
        print(f"[agentic] metric bridge failed (non-fatal): {type(e).__name__}: {e}", flush=True)
        return False
