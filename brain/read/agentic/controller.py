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
# grouping key (see _theme_groups). Tolerates straight or curly quotes.
_THEME_RX = re.compile(r"part of ['\"‘’“”]([^'\"‘’“”]{8,180})",
                       re.I)


def _theme_groups(survivors, hyps):
    """D5(b) — deterministic clustering of gated survivors into candidate 'findings', no LLM,
    nothing invented. A survivor is grouped under the hypothesis it actually CONFIRMS (a real
    read of its jury-derived `stance`, computed in `jury.py`/`reduce.py` — never a guess here),
    so each theme reads as one candidate PROBLEM — exactly how "3 problems ..." questions are
    framed. A survivor confirming no hypothesis (or when none were ever formed) buckets by its
    own real integration/entity_type instead — still a grounded, non-fabricated grouping key."""
    hyp_by_id = {h.get("id"): h for h in (hyps or []) if isinstance(h, dict) and h.get("id")}
    buckets, order = {}, []
    for s in survivors:
        stance = s.get("stance") or {}
        confirmed = [hid for hid, st in stance.items() if st == "confirm" and hid in hyp_by_id]
        if confirmed:
            key = confirmed[0]
            label = str(hyp_by_id[key].get("text") or key).strip() or key
        else:
            # MEASURED FIX: bucketing straight to `integration` made a live answer list
            # "1. Datadog / 2. Linear" as the top revenue problems. An integration is a DATA
            # SOURCE, not a problem — that reads as nonsense for a business question, even
            # though every cited record under it was real.
            #
            # The records themselves already carry the real theme: the KG writes an initiative
            # marker into signal text, e.g.
            #   "part of 'whoop 5.0/mg heart-rate accuracy regression & algorithm re-architecture'"
            #   "part of 'whoop mg clasp / band-detachment field failure & rma program'"
            # Grouping on THAT yields actual problems. This is still 100% grounded — the label
            # is lifted verbatim from the record, never synthesised — it just picks a
            # problem-shaped key instead of a source-shaped one. Integration stays the last
            # resort so a corpus without initiative markers still groups somehow.
            key = label = None
            for text in (str((s.get("brief") or {}).get("label") or ""), str(s.get("text") or "")):
                m = _THEME_RX.search(text)
                if m:
                    theme = re.sub(r"\s+", " ", m.group(1)).strip().strip("'\"").lower()
                    if len(theme) >= 8:
                        key, label = f"init:{theme}", theme[:160]
                        break
            if not key:
                brief = s.get("brief") or {}
                tag = (brief.get("entity_type") or brief.get("integration")
                       or brief.get("type") or "other")
                key = f"theme:{tag}"
                label = str(tag).replace("_", " ").title()
        if key not in buckets:
            buckets[key] = {"label": label, "members": []}
            order.append(key)
        buckets[key]["members"].append(s)
    return [buckets[k] for k in order]


def _group_weight(group):
    """Evidence weight for ranking themes — sum of the deterministic ml-score cosine (I3) plus
    a small per-member bonus so a theme with MORE corroborating survivors outranks a single
    strong-but-lone one. No model input."""
    members = group["members"]
    return sum(float(m.get("ml_score", 0.0)) for m in members) + 0.2 * len(members)


def _finding_block(idx, group):
    """Render one ranked finding: its grounded member records (bounded), each with its real
    verbatim evidence_span when the jury captured one (I2's grounding lock). Returns the block
    text plus the real node ids it cites (I10 — filtered against known ids by the caller)."""
    members = sorted(group["members"], key=lambda m: -float(m.get("ml_score", 0.0)))
    cites = [m.get("id") for m in members if m.get("id")]
    lines = [f"{idx}. **{group['label']}** — {len(members)} grounded record(s):"]
    for m in members[:4]:
        brief = m.get("brief") or {}
        src = brief.get("integration") or brief.get("entity_type") or brief.get("type") or "record"
        label = str(brief.get("label") or m.get("id"))[:120]
        span = str(m.get("evidence_span") or "").strip()
        quote = f' — "{span}"' if span else ""
        lines.append(f"   - [{src}] {label} ({m.get('id')}){quote}")
    if len(members) > 4:
        lines.append(f"   - …and {len(members) - 4} more.")
    return "\n".join(lines), cites


def _compose_deterministic_answer(query, ctx, survivors):
    """D5(b)/D4 — when `_retry_synthesis` (and the kernel's own attempt before it) both come
    back empty, build a STRUCTURED, grounded answer FROM CODE ALONE: group survivors into
    themes (`_theme_groups`), rank by evidence weight (`_group_weight`), and shape the output
    to the count/framing parsed from the question (`_question_shape`) — the requested number of
    ranked findings first, then a clearly separated 'Also found' section for the rest. Never an
    unranked dump. Every line traces to a real survivor id; nothing is invented. Returns
    `(narrative, cited_ids)`."""
    groups = _theme_groups(survivors, list(getattr(ctx, "hypotheses", None) or []))
    groups.sort(key=lambda g: -_group_weight(g))
    n_req, framing = _question_shape(query)
    headline_n = n_req if n_req else min(3, len(groups))
    headline_n = max(1, min(headline_n, len(groups))) if groups else 0
    head, rest = groups[:headline_n], groups[headline_n:]

    lines, cites = [], []
    if head:
        lede = f"The {n_req or headline_n} most-evidenced "
        lede += f"issue(s) {framing}" if framing else "finding(s)"
        lede += ", ranked by grounded evidence (each cites the real record(s) behind it):"
        lines += [lede, ""]
        for i, g in enumerate(head, 1):
            block, c = _finding_block(i, g)
            lines += [block, ""]
            cites.extend(c)
    if rest:
        rest_n = sum(len(g["members"]) for g in rest)
        lines.append(f"**Also found during the investigation** ({rest_n} more grounded record(s) "
                     f"across {len(rest)} theme(s)):")
        for g in rest:
            c = [m.get("id") for m in g["members"] if m.get("id")]
            cites.extend(c)
            shown = ", ".join(c[:5]) + (", …" if len(c) > 5 else "")
            lines.append(f"- {g['label']} — {len(g['members'])} record(s): {shown}")
    if not lines:
        lines = ["I have grounded evidence but could not group it into distinct findings."]
    narrative = "\n".join(lines).strip() + (
        "\n\nNote: the reasoning model was unavailable for the written analysis, so this is a "
        "structured summary of the grounded evidence itself — nothing above was invented; every "
        "item cites a record this investigation actually read.")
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

    budget_sec = float(budget_sec or DEFAULT_BUDGET_SEC)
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
