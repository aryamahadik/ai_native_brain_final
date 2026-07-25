"""tools.py — the 11-tool agentic investigator belt, registered into `agentloop.registry`.

WHAT THIS FILE IS
------------------
An 11-tool ReAct belt (R1/R4: single loop, plan-first, capped tool count — see below) that
lets a controller LLM drive the SAME battle-tested read-path stages
(`scope`/`score`/`jury`/`reduce`/`bound`/`investigate`/`debate`/`synthesize`) one call at a
time instead of the fixed R0-R11 pipeline running end-to-end. Every stage is WRAPPED, never
rewritten — the wrapping is what keeps every anti-hallucination invariant (I1-I11 below)
intact, because the invariants live IN those modules (the AND-gate in `reduce.py`, the
grounding lock in `jury.py`, the NLI gate in `synthesize.py`) and this file never touches
their logic, only their call-time parameters.

THIS FILE DOES NOT BUILD THE CONTROLLER LOOP. It builds the tool belt + the per-run session
state (`AgentCtx`) the belt operates on. A caller constructs one `AgentCtx`, calls
`register_all(ctx)`, and then drives `agentloop.loop.run(...)` with
`tool_names=list(TOOL_NAMES)` — exactly the `agentloop/tools_kg.py` pattern, generalized to
wrap in-process read-path stages instead of RPC-ing a worker.

RESEARCH LAW HONORED HERE (12-agent research pass, see the build spec)
  R1  tool count <= 12 — this belt is exactly 11.
  R2  discrete tiers only — see tiers.py; no raw numeric knob is ever a tool parameter.
  R3  plan-first — tool #1 (investigation_plan) is pure bookkeeping the controller prompt is
      expected to call before the first retrieval tool; nothing here forces it (that is a
      controller-prompt concern), but the tool exists and records the plan into ctx.plan.
  R5  novelty guard — search_kg and expand_graph track the UNION of every candidate id
      returned so far this run (`ctx._seen_ids`) and say so PLAINLY when a call returns
      <15% new ids, instead of silently truncating or letting the model loop forever.
  R6  judge correlation — STRICTNESS never auto-increases jury votes (see tiers.py).

THE INVARIANTS THIS FILE MUST NEVER VIOLATE (I1-I11)
  I1  reduce.py's AND-gate (ml>=floor AND consensus AND verbatim span) stays a hard AND.
      `judge_evidence` only ever moves the ml_floor/consensus THRESHOLDS (via tiers.py's
      hard-clamped tiers), never the gate's boolean structure, and never touches the
      grounding-lock leg at all.
  I2  the grounding lock is CODE-side (jury.py `_grounded`, a verbatim-substring re-check).
      Nothing here re-implements or bypasses it — verify_claim exposes a SEPARATE, equally
      code-side NLI check (`verifier.entailment_scores`), never an LLM self-report.
  I3  ml_score is `score.score_nodes` — deterministic numpy cosine. Never replaced by a
      model-produced float.
  I4  temp=0 + fixed seed on every stage except final synthesis prose — enforced INSIDE the
      wrapped modules (llm.py's `_body`); `hypothesize` additionally passes a live KG
      signature as `cache_sig` so repeated calls on unchanged data are reproducible (§0l).
  I5  causality is never stored — `finish_investigation` runs the locked kernel
      (investigate -> debate -> synthesize) at CALL TIME and returns a `causal_status`
      derived by `synthesize.py`'s NLI-checked causal-evidence gate; nothing here persists a
      causal claim as a fact.
  I6  confidence is the structural ceiling `synthesize.py` computes from evidence shape,
      never a model self-report — `finish_investigation`'s `confidence_reason` argument is
      recorded as a HINT ONLY (`confidence_reason_hint` on the result) and never overrides
      `synth["confidence"]`.
  I7  0 grounded survivors -> `finish_investigation` returns the honest no-data result
      (`causal_status: "no_data"`) instead of fabricating an answer.
  I8  every retrieval/judge/synth call checks `llm.HaltError` via `llm._check_deadline()`
      first and returns an honest `[TOOL ERROR]` instead of running past budget.
  I9  every DB access resolves through `AgentCtx`'s `KGStore`, itself resolved from
      `BRAIN_DB` (`kgstore.get_store(db)` — see kgstore.py's own docstring); this file never
      opens a bare/global connection.
  I10 `finish_investigation`'s `citations` argument is filtered to a CLOSED VOCABULARY (the
      union of every node id this run has actually seen: survivors + PPR/search candidates)
      — any id the model invents is silently stripped, never surfaced as a citation.
  I11 `finish_investigation` builds the full result dict and (when the controller supplied
      `ctx.emit`) emits it as an `answer_ready`-shaped event BEFORE returning — so a
      controller that runs an optional tail (metric derivation, viz) afterward can never
      lose an already-finished answer to a tail failure.

FIX PASS 2026-07-25 — a live production trace froze after `verify_claim` and never reached
`finish_investigation`; the SAME run judged only 10 of 634 in-scope signals and got 0 survivors;
`hypothesize` repeated itself 7 times; `rank_candidate_causes` scanned 6 candidates and ranked 0
with no explanation. Four fixes, all inside this file + `causal.py` (nothing else touched):

  V1 THE HANG, STRUCTURALLY CLOSED. Every one of the 11 tool handlers is a GENERATOR — the
     controller drives it by calling `next()` until it yields `("__result__", ...)`. Nothing in
     this file (or `llm.py`'s `_check_deadline()`/`HaltError`, I8) can interrupt a single blocking
     call that is ALREADY in flight — a `_check_deadline()` at the top of a handler only refuses
     to *start* a new call; it cannot reach into a call this file made into a module it does not
     own (a provider HTTP call, an ArcadeDB query, a stuck lock) and cut it off mid-flight. So a
     genuine per-call hang anywhere downstream — even a `LLM_TIMEOUT`-bounded one that never fires
     because the socket never returns a byte — reads to the user as "the investigation just
     freezes." Fixed at the ONE boundary this file controls unconditionally: every registered
     `handler=` is now wrapped by `_watchdogged(...)`, which drives the generator ONE step at a
     time on a worker thread and enforces a hard wall-clock cap on EACH `next()` call
     (`_drive_with_watchdog`). If a single step exceeds its cap, that call is abandoned (Python
     cannot forcibly kill a thread — the stuck thread is left to finish or die on its own and its
     result is discarded) and ONE honest `[TOOL ERROR] ... watchdog ...` result is returned instead
     of nothing at all — the controller ALWAYS gets a turn back. This makes a full-run freeze
     structurally impossible regardless of which downstream module misbehaves, not just the ones
     this file happens to know about today. A second, subtler hang path was closed alongside it:
     `_config_override`/`_reasoning_override` unconditionally acquired `_CFG_LOCK` — if the thread
     holding it were ever abandoned by the watchdog above, every LATER call needing that lock would
     itself block forever, turning one timeout into a cascading one. Both now acquire with a bounded
     timeout and raise a plain error instead of blocking unconditionally.
  V2 A SMALL/ARBITRARY judge_evidence SET NO LONGER STARVES THE GATE. The live run judged only 10
     of 634 in-scope signals (whatever the model happened to hand-pick) and got 0 survivors, while
     other runs on the SAME KG produced 15-24 — the gate (I1) was fine, the INPUT was bad.
     `judge_evidence` now AUGMENTS a request smaller than `_JUDGE_AUGMENT_FLOOR` with the best
     remaining candidates from `ctx.candidates`/the in-scope scope signals, ranked by the same
     deterministic ml cosine (I3, never a new gate/threshold), up to `_JUDGE_NODES_CAP`, and SAYS so
     in the result string. A 0-survivor result now also tells the model exactly what to try next
     instead of leaving it to guess. The deterministic canonical rescue inside
     `finish_investigation` (unchanged in its own logic) is additionally hardened so it can never be
     silently skipped by a hypothesis-generation failure: if `prelim_hypotheses` errors or returns
     nothing, the rescue now falls back to one generic hypothesis (the same minimal fallback already
     used at synthesis time) so `judge_evidence`'s deterministic rescue pass still gets a stance
     target to judge against, rather than skipping straight past it to the honest no-data exit.
  V3 HYPOTHESIZE THRASH FIXED AT THE CACHE KEY, AND THE CAUSE-RANKING IS NEVER STALE. The prior
     `(focus, lens)` cache never hit across 7 near-identical live calls because the raw focus text
     differs call to call — normalizing it (case/whitespace) still isn't enough for a genuinely
     reworded repeat, so `hypothesize` now resolves a cache HIT via `_find_hyp_cache_key`: an exact
     match on the normalized focus, OR a token-Jaccard near-duplicate at the SAME lens
     (deterministic, no LLM/embedder). A hit emits the DISTINCT quiet stage ("Hypotheses already
     formed", not the original card) instead of recomputing the expensive LLM hypothesis call. A
     separate, latent correctness bug surfaced while fixing this: the OLD code cached the
     candidate-cause ranking (`cause_block`/`ranked_causes`) TOGETHER with the hypothesis text — so
     even a legitimate repeat call made AFTER `judge_evidence` finally produced survivors would have
     kept returning the STALE (often empty) ranking from before any evidence existed. Fixed by
     splitting the cache: only the hypothesis TEXT is cached (cheap to reuse, I4-reproducible); the
     cause-ranking is now recomputed via the shared `_recompute_cause_ranking(ctx)` helper on EVERY
     call, hit or miss (it's pure CPU/regex over already-fetched rows, effectively free) — and
     `finish_investigation` calls the SAME helper fresh right before its temporal-necessity check,
     so the final answer never relies on a ranking computed before the run had any evidence.
  V4 "RANKED 0 OF 6" NOW EXPLAINS WHY. Root cause (found, not guessed): `rank_candidate_causes` was
     being called from the FIRST `hypothesize` call in the run, made BEFORE `judge_evidence` had
     ever produced a survivor — so `effect_texts` (built from `ctx.survivors`) was empty, and with
     no onset yet either, only a literal-reference or shared-entity match could ground a candidate;
     neither had anything real to check against. A legitimate "0 ranked" is possible (and must stay
     possible — I1/I3 are never weakened to manufacture a ranking), so `causal.rank_candidate_causes`
     gained an optional `diagnostics` out-param (purely additive bookkeeping: scanned/
     has_effect_text/has_effect_entities/excluded_after_onset/no_grounded_leg/ranked) and
     `_recompute_cause_ranking` turns that into a plain-English reason list attached to BOTH the
     stage card and the tool result — "no survivors yet", "N excluded — after the onset", "N had no
     grounded leg at all" — instead of a bare number the model has no way to interpret.
"""
from __future__ import annotations

import contextlib
import os
import queue
import re
import threading
import time

from ... import config
from ... import verifier
from .. import scope as scope_mod
from .. import jury as jury_mod
from .. import reduce as reduce_mod
from .. import bound as bound_mod
from .. import score as score_mod
from .. import investigate as investigate_mod
from .. import debate as debate_mod
from .. import synthesize as synthesize_mod
from .. import tools as legacy_tools          # brain/read/tools.py — timeline()/find_path()/...
from .. import llm as llm_mod                 # set_deadline / _check_deadline / HaltError
from .. import embed_client
from .. import evidence_tools
from . import kgstore, lazykg, tiers, causal

TOOL_NAMES = (
    "investigation_plan", "scope_topics", "search_kg", "expand_graph", "read_records",
    "judge_evidence", "timeline", "count_events", "hypothesize", "verify_claim",
    "finish_investigation",
)
assert len(TOOL_NAMES) == 11, "the belt is spec'd at exactly 11 tools (R1)"

_READ_RECORDS_CAP = 25          # token-discipline: max records materialised per read_records call
_SEARCH_SHOW_CAP = 40           # max candidates rendered in a search_kg/expand_graph result string
_NOVELTY_FLOOR = 0.15           # R5: below this new-id fraction, say so plainly
_JUDGE_NODES_CAP = int(os.environ.get("AGENTIC_JUDGE_NODES_CAP", "40"))   # task 3b: pre-rank+cap
                                                                          # a single judge_evidence call
_JUDGE_AUGMENT_FLOOR = int(os.environ.get("AGENTIC_JUDGE_AUGMENT_FLOOR", "25"))  # V2: below this
                                              # many requested node_ids, top up with the best
                                              # remaining candidates (ranked by ml cosine, I3)
                                              # rather than judging a tiny hand-picked set as-is
_HYP_NEAR_DUP_JACCARD = float(os.environ.get("AGENTIC_HYP_NEAR_DUP_JACCARD", "0.72"))  # V3

# ── P4 RESILIENCE (measured root cause, see `_h_finish_investigation`) ─────────────────────
# R8 (investigate.py) and R9 (debate.py) pass small, HARDCODED max_tokens (900 / 800 — sized
# for a fast structured-JSON call) directly to `llm.complete_stream`. `brain.llm_core` pins
# every non-chat product call's Fireworks reasoning_effort to MAX regardless of what the
# caller asks for (see llm_core.py's `_fireworks_effort` — only an explicit "off"/"none" is
# honored). MEASURED live against the real primary model (deepseek-v4-flash via Fireworks,
# investigate.py's exact prompt shape): forced-max reasoning burns the ENTIRE 900-token
# budget before any JSON is written -> 0 content, reproduced on every attempt and every seed
# tried. Turning reasoning OFF for just these two calls, at the SAME 900-token budget,
# returned valid JSON reliably (3/3 seeds) -- "low" effort did not (0/3, still non-trivial
# and unpredictable reasoning burn). R10 (synthesize.py) keeps its own explicit
# reasoning_effort="high" (real prose synthesis benefits from it, and it already has a
# repair-attempt + deterministic-fallback gate) -- it is given MORE budget instead, below.
_KERNEL_SYNTH_MIN_TOKENS = int(os.environ.get("AGENTIC_SYNTH_MIN_TOKENS", "28000"))
_KERNEL_R8R9_EFFORT = os.environ.get("AGENTIC_KERNEL_R8R9_EFFORT", "none")

_CFG_LOCK = threading.RLock()
# V1 — bounded acquire timeout for the two config-override contextmanagers below. See the
# module-docstring FIX PASS note: an unconditional `with _CFG_LOCK:` would let ONE watchdog-
# abandoned thread (still holding the lock, still physically running whatever blocked it) turn
# into a SECOND, cascading hang for every later call that needs the lock. A bounded acquire turns
# that into an honest, immediate error instead.
_CFG_LOCK_TIMEOUT_SEC = float(os.environ.get("AGENTIC_CFG_LOCK_TIMEOUT_SEC", "30"))


# ─────────────────────────────────────────────────────────────────────────────────────────
# Session state — ONE instance per investigation run, shared by every registered tool.
# ─────────────────────────────────────────────────────────────────────────────────────────
class AgentCtx:
    """Mutable session state for one agentic investigation, threaded through all 11 tools.

    Construct ONE per run, call `register_all(ctx)`, then drive
    `agentloop.loop.run(spec, msgs, tool_names=list(TOOL_NAMES), ...)`.

    `db` — the workspace KG database name. Left `None` to resolve from `BRAIN_DB` (I9); pass
    an explicit name only when the caller has already resolved the active workspace itself
    (e.g. from `auth.context.active_kg_db()`), matching the pattern every other read-path
    entrypoint (`investigate_all.py`, `kg_worker.py`) uses.

    `emit` — optional `callable(event_dict)`. Every tool that yields a `{"type":"stage",...}`
    passthrough dict (the agentloop-timeline shape) ALSO best-effort mirrors it through
    `ctx.emit`, unchanged. This lets a controller bridge the SAME stage cards into a
    top-level NDJSON stream (the `em.stage(...)` contract described in the build spec)
    without this file needing to know anything about that stream's transport. Never raises —
    a broken `emit` can never break a tool call.
    """

    def __init__(self, db=None, query="", emit=None):
        self.store = kgstore.get_store(db)
        self.kg = lazykg.LazyKG(self.store)
        self.query = query
        self.query_emb = None
        self.scope = None                 # scope.scope() output, set by scope_topics
        self.hypotheses = []              # [{"id": "H1", "text": "..."}], set by hypothesize
        self.candidates = {}              # node_id -> {"source": tool, "score": float}
        self.survivors = []               # accumulated judge_evidence survivors (merged by id)
        self.plan = {"steps": [], "rationale": ""}
        self.budget = {"calls": 0, "started_at": time.time(), "history": []}
        self.emit = emit if callable(emit) else None
        self.kg_signature = self.store.signature()
        self.final_result = None          # set by finish_investigation
        self._seen_ids = set()            # R5 novelty guard: union of every candidate id seen
        self.onset = None                 # causal.detect_onset(...) receipt, set by `timeline`
        self.ranked_causes = []           # causal.rank_candidate_causes(...) output, set by `hypothesize`
        self._join_health_cache = None    # task 2: computed at most once per run (see _join_health)
        self._hyp_cache = {}              # V3: (normalized_focus, lens) -> (hyps, lines).
                                           # ONLY the hypothesis text is cached — the cause-
                                           # ranking is recomputed fresh every call, see
                                           # `_recompute_cause_ranking`'s docstring (V4).


# ─────────────────────────────────────────────────────────────────────────────────────────
# small shared helpers
# ─────────────────────────────────────────────────────────────────────────────────────────
@contextlib.contextmanager
def _config_override(**kv):
    """Temporarily override `brain.config` module attributes for the duration of ONE legacy-
    stage call, then restore them exactly.

    WHY THIS EXISTS: `scope.py` and `reduce.py` read several retrieval/gate knobs straight
    off the `config` MODULE at call time (not as function parameters) — this is the actual
    mechanism through which `tiers.py`'s discrete tiers take effect. Locked (RLock) so two
    overlapping tool calls can never interleave and observe each other's temporary value;
    an agentic run is effectively sequential (the controller awaits each tool result before
    choosing the next), but this makes that an enforced invariant, not an assumption.

    Acquires with a bounded timeout (V1) rather than blocking forever — see `_CFG_LOCK_TIMEOUT_SEC`
    at its definition."""
    if not _CFG_LOCK.acquire(timeout=_CFG_LOCK_TIMEOUT_SEC):
        raise TimeoutError(
            f"could not acquire the agentic config lock within {_CFG_LOCK_TIMEOUT_SEC}s — a prior "
            f"call is still holding it (likely a watchdog-abandoned call, see the V1 fix note)")
    try:
        old = {}
        for k, v in kv.items():
            old[k] = getattr(config, k)
            setattr(config, k, v)
        try:
            yield
        finally:
            for k, v in old.items():
                setattr(config, k, v)
    finally:
        _CFG_LOCK.release()


@contextlib.contextmanager
def _reasoning_override(fireworks_effort):
    """Temporarily override `brain.llm_core.FIREWORKS_PRODUCT_EFFORT` — the ONE knob that
    decides how much of a Fireworks call's max_tokens budget the model is allowed to spend
    on reasoning before it writes any content (see the P4 RESILIENCE note above). Shares
    `_CFG_LOCK` with `_config_override`: both are process-wide module-attribute overrides,
    and the lock is what keeps that safe against a concurrent investigation running in
    another thread (an agentic run is internally sequential, but two overlapping runs are
    not — same reasoning as `_config_override`'s own docstring). Restored exactly in
    `finally` so a HaltError/exception mid-call never leaves the process pinned to a
    degraded reasoning level for every OTHER caller of `brain.llm_core` (chat, initiatives,
    the scraper, ...) — this is a narrow, scoped, always-restored override, not a global
    policy change.

    Acquires with a bounded timeout (V1), same reasoning as `_config_override`."""
    from ... import llm_core
    if not _CFG_LOCK.acquire(timeout=_CFG_LOCK_TIMEOUT_SEC):
        raise TimeoutError(
            f"could not acquire the agentic config lock within {_CFG_LOCK_TIMEOUT_SEC}s — a prior "
            f"call is still holding it (likely a watchdog-abandoned call, see the V1 fix note)")
    try:
        old = llm_core.FIREWORKS_PRODUCT_EFFORT
        llm_core.FIREWORKS_PRODUCT_EFFORT = fireworks_effort
        try:
            yield
        finally:
            llm_core.FIREWORKS_PRODUCT_EFFORT = old
    finally:
        _CFG_LOCK.release()


def _ensure_edge_endpoint_aliases(kg):
    """SECOND, SEPARATE root cause found while diagnosing P4 (not a reasoning/token issue):
    `bound.py`'s R7 PCST step is SHARED with the legacy `graph.py` pipeline and reads
    `e["from_id"]`/`e["to_id"]` off every edge dict `kg.neighbors()` returns (that key shape
    matches `graph.py`'s own edges, sourced `outV().node_id AS from_id, inV().node_id AS
    to_id`). This agentic `LazyKG`'s edges are built with `from`/`to` instead (see
    `lazykg.py`'s own `.g` property, which already reads them that way) — a real interface
    mismatch between the two KG implementations `bound.bound()` is shared across. MEASURED
    live: `bound_mod.bound(ctx.kg, ctx.survivors)` raises `KeyError: 'from_id'` on every call
    where at least one pair of selected survivors/bridges shares an edge (i.e. almost any real
    investigation) — the resulting `[TOOL ERROR] finish_investigation kernel failed` is a
    second, independent way the kernel was failing to ever produce `ctx.final_result`.

    Fixed here (not in `bound.py`/`lazykg.py`, both out of this file's ownership) by aliasing
    the missing keys onto the SAME edge dict objects `kg.edges` already holds — pure key
    aliasing, never changes what an edge IS, no invariant touched. Edges are hydrated LAZILY,
    and `bound.bound()` itself triggers MORE hydration mid-call (`kg.neighbors()` hydrates a
    node on first touch), so a one-time pass over `kg.edges` up front isn't enough; `neighbors`
    itself is wrapped so every edge dict it ever RETURNS carries the alias, no matter when it
    was hydrated. Idempotent — patching twice on the same `kg` instance is a no-op."""
    if getattr(kg, "_endpoint_alias_patched", False):
        return
    real_neighbors = kg.neighbors

    def _patched(nid, edge_types=None):
        out = real_neighbors(nid, edge_types=edge_types)
        for _nbr, e in out:
            if "from_id" not in e:
                e["from_id"] = e.get("from")
            if "to_id" not in e:
                e["to_id"] = e.get("to")
        return out

    kg.neighbors = _patched
    kg._endpoint_alias_patched = True


def _stage(ctx, stage, title, icon, status="done", cot="", detail=None, **extra):
    """Build the `{"type":"stage",...}` passthrough dict every handler yields (matches the
    `em.stage(...)` shape described in the build spec) and best-effort mirror it to
    `ctx.emit`. Returned dict is what the handler itself yields into the agentloop timeline."""
    d = {"type": "stage", "stage": stage, "title": title, "icon": icon, "status": status,
         "cot": cot, "detail": detail or {}, "t": time.time(), **extra}
    if callable(ctx.emit):
        try:
            ctx.emit(dict(d))
        except Exception:
            pass
    return d


def _bump(ctx, tool):
    ctx.budget["calls"] += 1
    ctx.budget["history"].append({"tool": tool, "t": time.time()})


def _deadline_error():
    """None if there's runway; else an honest [TOOL ERROR] string (I8)."""
    try:
        llm_mod._check_deadline()
        return None
    except llm_mod.HaltError as e:
        return f"[TOOL ERROR] investigation wall-clock budget exceeded: {e}"
    except Exception as e:                                        # never let a stray error hide the halt
        return f"[TOOL ERROR] deadline check failed: {type(e).__name__}: {e}"


def _novelty_note(ctx, ids):
    """R5 NOVELTY GUARD. Marks `ids` seen, returns (new_count, plain-text note-or-empty-string).
    Only fires once at least one prior call has actually seeded `_seen_ids` — a run's FIRST
    retrieval call is never flagged as "not novel" against nothing."""
    had_prior = bool(ctx._seen_ids)
    new_ids = [n for n in ids if n not in ctx._seen_ids]
    frac_new = (len(new_ids) / len(ids)) if ids else 1.0
    ctx._seen_ids.update(ids)
    note = ""
    if had_prior and ids and frac_new < _NOVELTY_FLOOR:
        note = (f"\nNOTE — low novelty: only {len(new_ids)}/{len(ids)} results are new versus "
                f"everything retrieved so far this run. Widen differently (a different query, "
                f"mode, node_type, or seed set) or move on instead of repeating this call.")
    return len(new_ids), note


def _rrf_fuse(rank_lists, k=60):
    """Reciprocal Rank Fusion over 2+ ranked [(id, score)] lists -> [(id, fused_score)] desc."""
    scores = {}
    for lst in rank_lists:
        for rank, (nid, _val) in enumerate(lst):
            scores[nid] = scores.get(nid, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores.items(), key=lambda x: -x[1])


def _merge_survivors(existing, new):
    """Union by node id, keeping the higher ml_score copy — lets judge_evidence be called
    more than once (e.g. widening) without losing earlier grounded survivors."""
    by_id = {s["id"]: s for s in existing}
    for s in new:
        prev = by_id.get(s["id"])
        if prev is None or float(s.get("ml_score", 0.0)) > float(prev.get("ml_score", 0.0)):
            by_id[s["id"]] = s
    return sorted(by_id.values(), key=lambda r: -float(r.get("ml_score", 0.0)))


def _tally_survivors(survivors, hyps):
    """Hypothesis scoreboard (Sigma confirm - Sigma refute), mirroring `reduce._tally` — kept
    as a small local duplicate (pure arithmetic, no invariant lives here) rather than reaching
    into that module's underscored helper from another module."""
    t = {h["id"]: {"text": h.get("text", ""), "confirm": 0, "refute": 0, "score": 0} for h in hyps}
    for s in survivors:
        for hid, c in (s.get("stance_counts") or {}).items():
            if hid in t:
                t[hid]["confirm"] += c.get("confirm", 0)
                t[hid]["refute"] += c.get("refute", 0)
    for hid in t:
        t[hid]["score"] = t[hid]["confirm"] - t[hid]["refute"]
    return t


def _resolve_hyps(item_list, ctx):
    """Each item is either a KNOWN hypothesis id (e.g. "H1", from a prior `hypothesize` call —
    its real text + id are reused so F#/E# evidence_for refs stay stable) or raw new text (gets
    a fresh id). Dedup by id, order preserved."""
    by_id = {h["id"]: h for h in (ctx.hypotheses or [])}
    out, seen = [], set()
    for i, item in enumerate(item_list):
        text = str(item).strip()
        h = by_id.get(text) or {"id": f"H{i + 1}", "text": text}
        if h["id"] in seen:
            continue
        seen.add(h["id"])
        out.append(h)
    return out


def _join_health(ctx):
    """Task 2 — `ctx.kg.signal_join_health()`, computed at most once per run and cached on ctx.
    Only caches a result once the sample actually contains hydrated signal nodes (`sampled>0`);
    before that the check has nothing to say yet (no signal node has been hydrated), so it is
    left uncached and re-tried cheaply on the next call instead of freezing a premature
    'no signal nodes hydrated yet' verdict for the rest of the run."""
    if ctx._join_health_cache is not None:
        return ctx._join_health_cache
    try:
        h = ctx.kg.signal_join_health()
    except Exception as e:                                        # noqa: BLE001
        h = {"joined": 0, "sampled": 0, "healthy": None,
             "note": f"join-health check failed: {type(e).__name__}: {e}"}
    if h.get("sampled"):
        ctx._join_health_cache = h
    return h


def _json_safe_onset(res):
    """`causal.detect_onset(...)`'s `onset` field is a real datetime — make a JSON-safe copy
    (ISO string) for embedding as a stage-card receipt; `ctx.onset` itself keeps the original."""
    if not res:
        return res
    out = dict(res)
    onset = out.get("onset")
    if hasattr(onset, "isoformat"):
        out["onset"] = onset.isoformat()
    return out


_CAUSE_LABEL_RX = re.compile(
    r"(deploy(ed|ment)?|releas(e|ed)?|commit(ted)?|merge[sd]?|rollout|rollback|hotfix|"
    r"patch(ed)?|shipped|migrat(ed|ion)|config\s*change|\bversion\b|\bv\d+\.\d+)",
    re.I,
)
_SHA_LABEL_RX = re.compile(r"\b[0-9a-f]{7,40}\b", re.I)


def _looks_cause_like(row):
    """Task 1b's candidate filter — deterministic (entity_type + regex over an already-fetched
    node row), never model-chosen. `rank_candidate_causes` still requires a grounded signal
    (reference/shared-entity/rate-test/temporal) to keep a hit, so casting a slightly wide net
    here is safe: it only WIDENS what gets a chance to be ranked, never asserts causality."""
    row = row or {}
    if row.get("node_type") == "entity" and str(row.get("entity_type") or "").lower() == "version":
        return True
    label = str(row.get("label") or "")
    if _CAUSE_LABEL_RX.search(label):
        return True
    if _SHA_LABEL_RX.search(label) and re.search("[a-f]", label, re.I):
        return True
    return False


def _gather_cause_candidates(ctx, cap=60, fetch_cap=400):
    """Task 1b — grounded candidate CAUSES from everything this run has already retrieved
    (ctx.candidates ∪ ctx.survivors): release/deploy/version/commit-ish nodes. The filter is
    pure regex/entity_type over already-known node rows (deterministic, no LLM, no new
    retrieval); only the filtered slice gets hydrated for text/entities/timestamp, so this stays
    cheap even against a large candidate pool."""
    pool_ids = list(dict.fromkeys(
        [nid for nid, _ in sorted(ctx.candidates.items(), key=lambda kv: -float(kv[1].get("score", 0.0)))]
        + [s["id"] for s in ctx.survivors]
    ))[:fetch_cap]
    if not pool_ids:
        return []
    try:
        rows = ctx.store.fetch_nodes(pool_ids)
    except Exception:                                             # noqa: BLE001
        rows = [{} for _ in pool_ids]
    hit_ids = [nid for nid, row in zip(pool_ids, rows) if _looks_cause_like(row)][:cap]
    if not hit_ids:
        return []
    try:
        ctx.kg.hydrate(hit_ids, with_edges=True, with_facts=True)
    except Exception:                                              # noqa: BLE001
        pass
    out = []
    for nid in hit_ids:
        n = ctx.kg.get(nid) or {}
        label = ctx.kg.label(nid)
        ents = {label} if n.get("node_type") == "entity" else set()
        try:
            for nbr, _e in list(ctx.kg.neighbors(nid))[:15]:
                nb = ctx.kg.get(nbr)
                if nb and nb.get("node_type") == "entity":
                    ents.add(ctx.kg.label(nbr))
        except Exception:                                          # noqa: BLE001
            pass
        try:
            ts = ctx.kg.signal_timestamp(nid)
        except Exception:                                          # noqa: BLE001
            ts = None
        out.append({
            "id": nid, "label": label, "text": ctx.kg.node_text(nid, max_chars=500),
            "entities": [e for e in ents if e][:10], "timestamp": ts,
            "kind": n.get("entity_type") or n.get("integration") or n.get("node_type") or "node",
        })
    return out


def _effect_entities(ctx):
    """Resolved entity labels on the EFFECT side — scope anchors + entities linked to accumulated
    survivors — grounding `rank_candidate_causes`'s SHARED_ENTITY leg."""
    labels = set()
    for e in (ctx.scope or {}).get("anchors", {}).get("entities", []):
        if e.get("label"):
            labels.add(e["label"])
    for s in ctx.survivors:
        try:
            for nbr, _e in list(ctx.kg.neighbors(s["id"]))[:15]:
                nb = ctx.kg.get(nbr)
                if nb and nb.get("node_type") == "entity":
                    labels.add(ctx.kg.label(nbr))
        except Exception:                                          # noqa: BLE001
            pass
    return sorted(labels)


_TOKEN_RX = re.compile(r"[a-zA-Z0-9_.\-]{2,}")


def _norm_focus_key(s):
    """V3 — cheap, deterministic normalisation for the hypothesize cache key: lowercase, strip,
    collapse internal whitespace. Catches exact-content repeats that merely differ in case or
    formatting (the majority of the 7 live-run repeats)."""
    return re.sub(r"\s+", " ", str(s or "").strip().lower())


_HYP_STOPWORDS = frozenset({
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
    "do", "does", "did", "why", "how", "what", "when", "where", "which", "who",
    "in", "on", "at", "of", "to", "for", "and", "or", "with", "this", "that", "it",
})


def _stem_token(tok):
    """Naive, deterministic suffix strip (no stemmer dependency) — just enough to fold an
    obvious plural/singular pair ('checkout'/'checkouts') into the same token for the
    near-duplicate comparison below."""
    if len(tok) > 4 and tok.endswith("ies"):
        return tok[:-3] + "y"
    if len(tok) > 3 and tok.endswith("es"):
        return tok[:-2]
    if len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
        return tok[:-1]
    return tok


def _focus_tokens(s):
    """Content tokens for the near-duplicate check: drop stopwords/question-words (the words
    MOST likely to differ between a trivial reword — 'why ARE checkouts' vs 'why IS checkout' —
    without changing the actual subject) and fold obvious plural/singular pairs together.
    Deterministic; no LLM/embedder."""
    return {_stem_token(t) for t in _TOKEN_RX.findall(_norm_focus_key(s)) if t not in _HYP_STOPWORDS}


def _find_hyp_cache_key(ctx, focus, lens):
    """V3 — resolve a hypothesize cache HIT: an exact match on the normalised focus, else the
    highest-overlap NEAR-DUPLICATE focus at the same `lens` (token-Jaccard >= threshold).
    Deterministic — no LLM, no embedder — so it never introduces its own run-to-run variance.
    Catches a trivially reworded repeat ("why are checkouts dropping" vs "why is checkout
    dropping") that an exact-string key would treat as brand new every time, which measured 0
    cache hits across 7 near-identical calls in the live production trace this fixes."""
    norm = _norm_focus_key(focus)
    exact = (norm, lens)
    if exact in ctx._hyp_cache:
        return exact
    toks = _focus_tokens(focus)
    if not toks:
        return None
    best_key, best_jacc = None, 0.0
    for key in ctx._hyp_cache:
        k_focus, k_lens = key
        if k_lens != lens:
            continue
        k_toks = _focus_tokens(k_focus)
        if not k_toks:
            continue
        jacc = len(toks & k_toks) / len(toks | k_toks)
        if jacc >= _HYP_NEAR_DUP_JACCARD and jacc > best_jacc:
            best_key, best_jacc = key, jacc
    return best_key


def _recompute_cause_ranking(ctx):
    """V4 — deterministic candidate-cause ranking, ALWAYS recomputed fresh from the CURRENT
    `ctx.survivors`/`ctx.candidates`/`ctx.onset` (never cached — see the module docstring: the
    old code cached this together with the hypothesis text, so a legitimate repeat call made
    AFTER `judge_evidence` finally produced survivors kept returning a STALE, often-empty
    ranking from before any evidence existed). Shared by `hypothesize` (so a cache HIT on the
    hypothesis text still gets a live ranking) and `finish_investigation` (so the final
    temporal-necessity check never relies on a ranking computed earlier in the run).

    I5: this is a query-time receipt over already-retrieved nodes, recomputed fresh every call,
    never a persisted causal claim. Cheap — pure CPU/regex over rows this run has already
    fetched, no LLM, no new network I/O beyond the (already-hydrated) candidate pool.

    Returns (ranked, cause_block, cause_detail). `cause_detail["zero_reason"]` (and the matching
    prose folded into `cause_block`) is populated whenever candidates were scanned but none
    ranked, so a legitimate zero (I1/I3 are never weakened to manufacture a fake ranking) is
    always EXPLAINED rather than reported as a bare number (V4).
    """
    cause_block = ""
    cause_detail = {"cause_candidates_scanned": 0, "ranked_causes": 0}
    ranked = []
    try:
        cand_pool = _gather_cause_candidates(ctx)
        onset_dt = (ctx.onset or {}).get("onset")
        cause_diag = {}
        ranked = causal.rank_candidate_causes(
            cand_pool,
            [ctx.kg.node_text(s["id"], max_chars=800) for s in ctx.survivors],
            onset=onset_dt, effect_entities=_effect_entities(ctx), diagnostics=cause_diag)
        ctx.ranked_causes = ranked
        cause_detail = {"cause_candidates_scanned": len(cand_pool), "ranked_causes": len(ranked)}
        if ranked:
            top3 = ranked[:3]
            cause_lines = [f"#{r['rank']} {r['id']} \"{r['label']}\" score={r['score']} "
                           f"legs={r['grounded_legs']} :: "
                           + "; ".join(f"{k}={v}" for k, v in r["signals"].items())
                           for r in top3]
            has_competitor, competing_note = causal.competing_paths(ranked)
            cause_detail["competing"] = has_competitor
            cause_block = ("\n\nCandidate causes (ranked, deterministic — grounded via literal "
                           "reference / shared entity / rate test / temporal proximity; the true "
                           "cause is more often in the top few than at rank 1 [GALA: Acc@1 42% vs "
                           "Avg@5 77%], so weigh all shown, not just #1):\n" + "\n".join(cause_lines))
            if has_competitor:
                cause_block += f"\n{competing_note}"
        elif cand_pool:
            # V4 — a legitimate zero, EXPLAINED (never a bare "ranked 0"). Most common real cause,
            # measured on the live trace: hypothesize was called before judge_evidence ever
            # produced a survivor, so there was no effect-side text/entities to check against yet.
            reasons = []
            if not ctx.survivors:
                reasons.append(
                    "no survivors yet, so there is no effect-side text to check literal "
                    "references against — call judge_evidence to get survivors, then this "
                    "ranking will have real evidence to check candidates against")
            elif not cause_diag.get("has_effect_text"):
                reasons.append("your survivors carry no usable text to reference-match against")
            if not cause_diag.get("has_effect_entities"):
                reasons.append("no anchor/survivor entities to check for a shared resolved "
                                "entity/version")
            if cause_diag.get("excluded_after_onset"):
                reasons.append(f"{cause_diag['excluded_after_onset']} candidate(s) excluded — "
                                f"timestamp is AFTER the observed onset (wrong causal direction)")
            if cause_diag.get("no_grounded_leg"):
                reasons.append(f"{cause_diag['no_grounded_leg']} candidate(s) had NO grounded leg "
                                f"at all (no literal reference, no shared entity, no rate test)")
            if not reasons:
                reasons.append("none had a grounded link to the effect evidence gathered so far")
            cause_detail["zero_reason"] = reasons
            cause_block = (f"\n\nScanned {len(cand_pool)} release/deploy/version/commit-ish "
                           "node(s) already retrieved, but ranked 0 as candidate causes — why: "
                           + "; ".join(reasons) + ". Widen retrieval (search_kg/expand_graph) "
                           "and/or call judge_evidence first so there is real effect-side "
                           "evidence, then re-check.")
    except Exception as e:                                          # noqa: BLE001
        print(f"[agentic] candidate-cause ranking failed: {type(e).__name__}: {e}", flush=True)
    return ranked, cause_block, cause_detail


# ─────────────────────────────────────────────────────────────────────────────────────────
# V1 — the per-tool-call watchdog (see the FIX PASS note in the module docstring).
#
# Every `_h_*` handler below is a GENERATOR: the controller drives it by calling `next()`
# repeatedly until it yields `("__result__", ...)`. Nothing in this process can preempt a
# single blocking call already in flight inside one of those `next()` steps — a stalled
# provider HTTP connection, a wedged ArcadeDB query, a lock held by another thread. The
# watchdog makes that impossible to matter: it drives the generator ONE step at a time on a
# DAEMON thread and bounds EACH step with `queue.Queue.get(timeout=...)`, which returns/raises
# on its own clock regardless of whether the step has even produced anything yet. If a step
# is abandoned, the underlying thread is NOT killed (Python cannot forcibly terminate a
# thread) — it is left to finish or die in the background, its result discarded, and the
# watchdog yields one honest `[TOOL ERROR]` instead. Every registered tool handler is wrapped
# by this; nothing about a handler's own body needs to change to be protected by it.
#
# DELIBERATELY daemon threads, NOT a `concurrent.futures.ThreadPoolExecutor` (measured, not
# assumed): a `ThreadPoolExecutor`'s worker threads are non-daemon, and the module registers
# an `atexit` hook that JOINS every one of them — so a single abandoned call (still physically
# running its stuck blocking operation in the background) would make the WHOLE PROCESS hang on
# exit until that call finally returns, trading a mid-run freeze for a shutdown freeze. A
# `daemon=True` thread is simply abandoned at interpreter exit, never joined, so a stuck call
# can delay clean shutdown of nothing.
# ─────────────────────────────────────────────────────────────────────────────────────────
_TOOL_WATCHDOG_SEC = {
    # heavier tools get more room; everything else uses _DEFAULT_TOOL_WATCHDOG_SEC below.
    "judge_evidence": int(os.environ.get("AGENTIC_JUDGE_WATCHDOG_SEC", "240")),
    "finish_investigation": int(os.environ.get("AGENTIC_FINISH_WATCHDOG_SEC", "360")),
    "investigation_plan": int(os.environ.get("AGENTIC_PLAN_WATCHDOG_SEC", "20")),
}
_DEFAULT_TOOL_WATCHDOG_SEC = int(os.environ.get("AGENTIC_TOOL_WATCHDOG_SEC", "150"))

_WATCHDOG_DONE = object()   # sentinel distinguishable from any real yielded value (incl. None)


def _drive_with_watchdog(gen, tool_name, timeout):
    """Drive `gen` (one `_h_*` call), yielding through everything it yields, but bound EVERY
    single `next()` step to `timeout` seconds on a fresh daemon thread. On a timeout, abandon
    the generator (see the module-level note above) and yield ONE `[TOOL ERROR]` __result__ so
    the controller always gets its turn back — this is what makes a full-run freeze
    structurally impossible, independent of which downstream module actually stalled.

    NOTE (tradeoff, stated plainly): if a step is abandoned WHILE it was mutating shared
    `AgentCtx` state, that state could in principle keep changing in the background after this
    function has already moved on. This can only happen on the exceptional timeout path (never
    on a normal run), and a rare inconsistent-but-alive state is strictly better than an
    investigation that never returns at all.
    """
    while True:
        box = queue.Queue(maxsize=1)

        def _step(_gen=gen, _box=box):
            try:
                _box.put((True, next(_gen, _WATCHDOG_DONE)))
            except BaseException as exc:                     # noqa: BLE001 - relayed, not swallowed
                try:
                    _box.put((False, exc))
                except Exception:
                    pass

        threading.Thread(target=_step, name=f"agentic-watchdog-{tool_name}", daemon=True).start()
        try:
            ok, item = box.get(timeout=timeout)
        except queue.Empty:
            yield ("__result__",
                   f"[TOOL ERROR] {tool_name} exceeded its {timeout}s watchdog cap and was "
                   f"abandoned so the investigation can continue. Try a narrower/cheaper call "
                   f"(fewer node_ids, a smaller breadth/depth) or move toward "
                   f"finish_investigation instead of repeating this call.")
            return
        if not ok:
            raise item                    # an exception the generator raised — surface unchanged
        if item is _WATCHDOG_DONE:
            return
        yield item


def _watchdogged(tool_name, fn):
    """Wrap a `_h_*` handler so DRIVING it is watchdog-protected end to end — see
    `_drive_with_watchdog`. This is what gets passed as `handler=` at registration time."""
    timeout = _TOOL_WATCHDOG_SEC.get(tool_name, _DEFAULT_TOOL_WATCHDOG_SEC)

    def _wrapped(args, trace):
        return _drive_with_watchdog(fn(args, trace), tool_name, timeout)

    return _wrapped


# ─────────────────────────────────────────────────────────────────────────────────────────
# the 11 tools
# ─────────────────────────────────────────────────────────────────────────────────────────
def _normalize_vote(v, hyp_ids):
    """Repair a juror vote whose JSON SHAPE drifted, without loosening any gate.

    MEASURED on the live jury (ministral-3b-2512, json_mode, 1 hypothesis): the model routinely
    nests the span INSIDE `stance` instead of emitting it at the top level —

        {"relevant": true, "stance": {"H1": "neutral", "evidence_span": ""}}
        {"relevant": true, "stance": {"H1": {"stance": "neutral", "evidence_span": "..."}}}

    `jury._aggregate` reads `v["evidence_span"]` at the TOP level, so it saw "" for every vote →
    `_grounded()` False → the grounding lock rewrote every stance to neutral → consensus 0.0 →
    the AND-gate dropped 60/60 candidates and the run reported "no grounded evidence" on a corpus
    that plainly contained the answer.

    This ONLY re-homes fields the model already produced (it never invents a span, never upgrades
    a stance, never bypasses `_grounded`): the verbatim-substring grounding lock (I2) and the hard
    AND-gate (I1) still run afterwards, unchanged, inside the legacy `_aggregate`.
    """
    if not isinstance(v, dict):
        return v
    out = dict(v)
    st = out.get("stance")
    span = str(out.get("evidence_span") or "").strip()
    if isinstance(st, dict):
        flat = {}
        for k, val in st.items():
            if isinstance(val, dict):                      # {"H1": {"stance":..,"evidence_span":..}}
                if not span:
                    span = str(val.get("evidence_span") or "").strip()
                flat[k] = val.get("stance") or val.get("verdict") or "neutral"
            elif k in ("evidence_span", "span", "quote"):   # span smuggled in as a stance key
                if not span:
                    span = str(val or "").strip()
            else:
                flat[k] = val
        out["stance"] = {h: flat.get(h, "neutral") for h in hyp_ids}
    for alt in ("span", "quote", "evidence", "evidence_quote"):
        if not span:
            span = str(out.get(alt) or "").strip()
    out["evidence_span"] = span
    return out


def _judge_normalized(kg, node_ids, question, hypotheses, votes=None):
    """`jury.judge` with the shape repair above applied between the LLM call and aggregation.

    Deliberately reuses `jury.build_user`, `llm.judge_batch` and `jury._aggregate` verbatim so the
    prompt, the grounding lock and the consensus math stay byte-identical to the legacy path — the
    ONLY difference is that a mis-shaped-but-valid vote is no longer silently read as ungrounded.
    """
    hyp_ids = [h["id"] for h in hypotheses]
    texts = [kg.node_text(nid) for nid in node_ids]
    prompts = [jury_mod.build_user(kg, nid, question, hypotheses) for nid in node_ids]
    batched = llm_mod.judge_batch(prompts, model=config.JURY_MODEL,
                                  votes=votes or config.JURY_VOTES,
                                  system=jury_mod._SYSTEM, json_mode=True, max_tokens=280)
    return [jury_mod._aggregate(node_ids[i],
                                texts[i],
                                [_normalize_vote(v, hyp_ids) for v in batched[i]],
                                hyp_ids)
            for i in range(len(node_ids))]


def register_all(ctx):
    """Register all 11 tools, bound (via closure) to ONE `AgentCtx`. Call once per run."""

    # ── 1. investigation_plan ──────────────────────────────────────────────────────────
    def _h_investigation_plan(args, trace):
        _bump(ctx, "investigation_plan")
        steps = [str(s).strip() for s in (args.get("steps") or []) if str(s).strip()][:8]
        rationale = str(args.get("rationale") or "").strip()[:600]
        yield {"type": "step", "step": {"kind": "list", "title": "Recording investigation plan",
                                        "detail": f"{len(steps)} step(s)"}}
        if not steps:
            yield ("__result__", "[TOOL ERROR] investigation_plan requires at least one step.")
            return
        ctx.plan = {"steps": steps, "rationale": rationale}
        yield _stage(ctx, "investigation_plan", "Investigation plan", "list", "done",
                     cot=f"Recorded a {len(steps)}-step plan." + (f" {rationale}" if rationale else ""),
                     detail={"steps": steps, "rationale": rationale})
        yield ("__result__", "Plan recorded:\n" + "\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps)))

    # ── 2. scope_topics ─────────────────────────────────────────────────────────────────
    def _h_scope_topics(args, trace):
        _bump(ctx, "scope_topics")
        query = str(args.get("query") or ctx.query or "").strip()
        tier_name = args.get("breadth")
        breadth = tiers.resolve("breadth", tier_name)
        yield {"type": "step", "step": {"kind": "funnel", "title": "Scoping topics",
                                        "detail": f"breadth={tier_name or 'normal'}"}}
        if not query:
            yield ("__result__", "[TOOL ERROR] scope_topics requires a query.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            with _config_override(SCOPE_TOP_TOPICS=breadth["top_topics"],
                                   SCOPE_TOP_ANCHORS=breadth["top_anchors"],
                                   SCOPE_MIN_TOPIC_COSINE=breadth["topic_floor"]):
                sc = scope_mod.scope(ctx.kg, query)
        except llm_mod.HaltError as e:
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] scope_topics failed: {type(e).__name__}: {e}")
            return
        ctx.scope = sc
        ctx.query_emb = sc.get("query_emb")
        ctx.kg.query_vec = ctx.query_emb
        sc.setdefault("anchors", {"entities": [], "signals": []})

        # D1 — SCOPE MUST NEVER COLLAPSE. A KG with no usable topic layer (0 topics — e.g. no
        # stage-4 topic nodes at all) or a topic that entered with 0 member signals must not
        # silently hand downstream tools an empty scope. Fall back, in order: (a) a direct
        # semantic search over signal nodes, (b) lexical, if the embedder is unavailable.
        # Topics may legitimately stay [] — only scope_signal_ids/anchors are seeded from the
        # fallback — and this is stated PLAINLY in both the cot and the result string so the
        # model knows the KG is topic-less rather than the question being out of scope.
        fallback_note, fb_mode = "", None
        scope_sigs = set(sc.get("scope_signal_ids") or [])
        topic_layer_missing = (len(sc.get("topics") or []) == 0) or not scope_sigs
        if topic_layer_missing:
            fb_ranked = []
            try:
                if ctx.query_emb is not None:
                    fb_ranked = ctx.store.semantic(ctx.query_emb, k=breadth["top_k"], node_type="signal")
                    if fb_ranked:
                        fb_mode = "semantic"
            except Exception:                                     # noqa: BLE001
                fb_ranked = []
            if not fb_ranked:
                try:
                    fb_ranked = ctx.store.lexical(_TOKEN_RX.findall(query)[:6], k=breadth["top_k"],
                                                  node_type="signal")
                    if fb_ranked:
                        fb_mode = "lexical"
                except Exception:                                 # noqa: BLE001
                    fb_ranked = []
            fb_ids = [nid for nid, _ in fb_ranked]
            if fb_ids:
                scope_sigs.update(fb_ids)
                sc["scope_signal_ids"] = scope_sigs
                for nid, s in fb_ranked:
                    ctx.candidates[nid] = {"source": f"scope_fallback_{fb_mode}", "score": float(s)}
                if not sc["anchors"].get("signals"):
                    cap = fb_ids[:breadth["top_anchors"]]
                    try:
                        fb_rows = ctx.store.fetch_nodes(cap)
                    except Exception:                              # noqa: BLE001
                        fb_rows = [{} for _ in cap]
                    score_of = dict(fb_ranked)
                    sc["anchors"]["signals"] = [
                        {"id": nid, "label": (row or {}).get("label") or nid,
                         "cosine": round(float(score_of.get(nid, 0.0)), 3)}
                        for nid, row in zip(cap, fb_rows)
                    ]
                fallback_note = (
                    f"\nNOTE — this KG has no usable topic layer for this query (0 topics or 0 "
                    f"in-scope signals from topic membership). Seeded scope directly via a "
                    f"{fb_mode} search over signal nodes instead ({len(fb_ids)} signal(s)) — "
                    f"proceed with search_kg/expand_graph as normal; the topic layer is just "
                    f"missing here, not the underlying data.")
            else:
                fallback_note = (
                    "\nNOTE — this KG has no usable topic layer for this query, AND the "
                    "semantic/lexical fallback also returned nothing. Scope is genuinely thin "
                    "here — proceed with search_kg using a broader or differently-worded query.")
        sc["topic_layer_missing"] = topic_layer_missing

        new_ids = ({t["id"] for t in sc.get("topics", [])}
                   | {e["id"] for e in sc["anchors"]["entities"]}
                   | {s["id"] for s in sc["anchors"]["signals"]}
                   | scope_sigs)
        _n, _note = _novelty_note(ctx, sorted(new_ids))
        topic_lines = [f"{t['id']} \"{t['label']}\" cos={t['cosine']}" for t in sc.get("topics", [])][:8]
        anchor_lines = [f"{e['id']} \"{e['label']}\"" for e in sc["anchors"]["entities"]][:8]
        detail = {"breadth": tier_name or "normal", "topics": len(sc.get("topics", [])),
                  "scope_signals": len(scope_sigs),
                  "anchor_entities": len(sc["anchors"]["entities"]),
                  "anchor_signals": len(sc["anchors"]["signals"]),
                  "topic_layer_missing": topic_layer_missing, "fallback_mode": fb_mode}
        cot = (f"Entered {len(sc.get('topics', []))} topic(s) covering {len(scope_sigs)} "
               f"in-scope signal(s).")
        if topic_layer_missing:
            cot += (f" No topic layer here — seeded via {fb_mode} search instead."
                    if fb_mode else " No topic layer here, and the fallback search found nothing.")
        yield _stage(ctx, "scope_topics", "Scoped topics", "funnel", "done", cot=cot, detail=detail)
        result = (f"Entered {len(sc.get('topics', []))} topic(s) (breadth={tier_name or 'normal'}), "
                  f"scope={len(scope_sigs)} signals, "
                  f"{len(sc['anchors']['entities'])} anchor entities, "
                  f"{len(sc['anchors']['signals'])} anchor signals.\n"
                  "Topics: " + ("; ".join(topic_lines) or "(none above floor)") + "\n"
                  "Anchor entities: " + ("; ".join(anchor_lines) or "(none)"))
        yield ("__result__", (result + fallback_note + _note)[:3500])

    # ── 3. search_kg ────────────────────────────────────────────────────────────────────
    _NODE_TYPE_MAP = {"topic": ("topic", "umbrella")}

    def _h_search_kg(args, trace):
        _bump(ctx, "search_kg")
        query = str(args.get("query") or "").strip()
        mode = str(args.get("mode") or "hybrid").strip().lower()
        if mode not in ("semantic", "lexical", "hybrid"):
            mode = "hybrid"
        tier_name = args.get("breadth")
        breadth = tiers.resolve("breadth", tier_name)
        nt_arg = args.get("node_type")
        node_type = None if not nt_arg or nt_arg == "any" else _NODE_TYPE_MAP.get(nt_arg, nt_arg)
        integrations = [str(x) for x in (args.get("integrations") or []) if x] or None
        yield {"type": "step", "step": {"kind": "search", "title": "Searching knowledge graph",
                                        "detail": f"{mode} · breadth={tier_name or 'normal'}"}}
        if not query:
            yield ("__result__", "[TOOL ERROR] search_kg requires a query.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            qvec = embed_client.embed([query])[0]
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] embedding failed: {type(e).__name__}: {e}")
            return
        k = breadth["top_k"]
        try:
            sem = (ctx.store.semantic(qvec, k=k, node_type=node_type, integrations=integrations)
                   if mode in ("semantic", "hybrid") else [])
            lex = (ctx.store.lexical(_TOKEN_RX.findall(query)[:6], k=k, node_type=node_type,
                                      integrations=integrations)
                   if mode in ("lexical", "hybrid") else [])
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] search_kg failed: {type(e).__name__}: {e}")
            return
        fused = _rrf_fuse([sem, lex])[:k] if mode == "hybrid" else (sem if mode == "semantic" else lex)
        ids = [nid for nid, _ in fused]
        for nid, sc in fused:
            ctx.candidates[nid] = {"source": mode, "score": float(sc)}
        new_n, note = _novelty_note(ctx, ids)
        cap = min(len(ids), _SEARCH_SHOW_CAP)
        try:
            rows = ctx.store.fetch_nodes(ids[:cap])
        except Exception:
            rows = [{} for _ in ids[:cap]]
        score_of = dict(fused)
        lines = []
        for nid, row in zip(ids[:cap], rows):
            row = row or {}
            nt = row.get("node_type") or "?"
            integ = row.get("integration") or ""
            lab = str(row.get("label") or nid)[:110]
            lines.append(f"{nid} [{nt}{'/' + integ if integ else ''}] score={score_of.get(nid, 0.0):.3f} — {lab}")
        detail = {"mode": mode, "breadth": tier_name or "normal", "returned": len(ids),
                  "shown": cap, "new_ids": new_n}
        yield _stage(ctx, "search_kg", f"Searched KG ({mode})", "search", "done",
                    cot=f"{mode} search for '{query[:60]}' returned {len(ids)} candidate(s), "
                        f"{new_n} new.", detail=detail)
        tip = ("\nTip: seed expand_graph with a few of the strongest id(s) above to reach "
               "records CONNECTED to them (via REFERENCES/SHARED_ENTITY/etc.) that this search "
               "alone can't surface." if ids else "")
        result = (f"{len(ids)} candidate(s) found ({mode}, breadth={tier_name or 'normal'}), "
                  f"showing top {cap}:\n" + ("\n".join(lines) or "(none)"))
        yield ("__result__", (result + tip + note)[:4000])

    # ── 4. expand_graph ─────────────────────────────────────────────────────────────────
    def _h_expand_graph(args, trace):
        _bump(ctx, "expand_graph")
        seeds = [str(s) for s in (args.get("seed_ids") or []) if s]
        tier_name = args.get("depth")
        depth = tiers.resolve("depth", tier_name)
        edge_types = [str(x) for x in (args.get("edge_types") or []) if x] or None
        yield {"type": "step", "step": {"kind": "graph", "title": "Expanding graph",
                                        "detail": f"{len(seeds)} seed(s) · depth={tier_name or '2'}"}}
        if not seeds:
            yield ("__result__", "[TOOL ERROR] expand_graph requires seed_ids.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            if edge_types:
                # KGStore.ppr() (the EXACT, default algorithm) has no edge-type filter — an
                # edge_types request is honored via the local-push variant instead. Said
                # plainly in the result so the model knows which algorithm actually ran.
                ranked = ctx.store.local_ppr(seeds, alpha=depth["alpha"], top_n=depth["top_n"],
                                             edge_types=edge_types)
                algo = "local_ppr (edge_types filter requested)"
            else:
                ranked = ctx.store.ppr(seeds, alpha=depth["alpha"], top_n=depth["top_n"])
                algo = "ppr (exact)"
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] expand_graph failed: {type(e).__name__}: {e}")
            return
        ids = [nid for nid, _ in ranked]
        for nid, mass in ranked:
            ctx.candidates[nid] = {"source": "ppr", "score": float(mass)}
        new_n, note = _novelty_note(ctx, ids)
        cap = min(len(ids), _SEARCH_SHOW_CAP)
        try:
            rows = ctx.store.fetch_nodes(ids[:cap])
        except Exception:
            rows = [{} for _ in ids[:cap]]
        lines = [f"{nid} [{(row or {}).get('node_type', '?')}] mass={mass:.5f} — "
                 f"{str((row or {}).get('label') or nid)[:110]}"
                 for (nid, mass), row in zip(ranked[:cap], rows)]
        detail = {"depth": tier_name or "2", "algo": algo, "seeds": len(seeds),
                  "returned": len(ids), "new_ids": new_n}
        yield _stage(ctx, "expand_graph", "Expanded graph", "graph", "done",
                    cot=f"{algo} from {len(seeds)} seed(s) surfaced {len(ids)} node(s), "
                        f"{new_n} new.", detail=detail)
        result = (f"{algo} from {len(seeds)} seed(s) (depth={tier_name or '2'}) surfaced "
                  f"{len(ids)} node(s), showing top {cap} by mass:\n" + ("\n".join(lines) or "(none)"))
        yield ("__result__", (result + note)[:4000])

    # ── 5. read_records ─────────────────────────────────────────────────────────────────
    def _h_read_records(args, trace):
        _bump(ctx, "read_records")
        ids = [str(s) for s in (args.get("node_ids") or []) if s]
        full = bool(args.get("full"))
        capped = ids[:_READ_RECORDS_CAP]
        dropped = max(0, len(ids) - len(capped))
        yield {"type": "step", "step": {"kind": "doc", "title": "Reading records",
                                        "detail": f"{len(capped)} record(s)"
                                                  + (f" (+{dropped} dropped, cap {_READ_RECORDS_CAP})"
                                                     if dropped else "")}}
        if not capped:
            yield ("__result__", "[TOOL ERROR] read_records requires node_ids.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            ctx.kg.hydrate(capped, with_edges=True, with_facts=True)
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] read_records failed: {type(e).__name__}: {e}")
            return
        max_chars = None if full else 700
        lines = []
        for nid in capped:
            n = ctx.kg.get(nid) or {}
            nt = n.get("node_type") or "?"
            integ = n.get("integration")
            txt = ctx.kg.node_text(nid, max_chars=max_chars)
            lines.append(f"### {nid} [{nt}{'/' + integ if integ else ''}]\n{txt}")
        over_note = (f"\n[capped: {dropped} of {len(ids)} requested id(s) were dropped — "
                     f"read_records materialises at most {_READ_RECORDS_CAP} per call]"
                     if dropped else "")
        detail = {"requested": len(ids), "read": len(capped), "dropped": dropped, "full": full}
        yield _stage(ctx, "read_records", "Read records", "doc", "done",
                    cot=f"Materialised {'full' if full else 'truncated'} text for "
                        f"{len(capped)} record(s).", detail=detail)
        yield ("__result__", ("\n\n".join(lines) + over_note)[:8000])

    # ── 6. judge_evidence ───────────────────────────────────────────────────────────────
    def _h_judge_evidence(args, trace):
        _bump(ctx, "judge_evidence")
        ids = [str(s) for s in (args.get("node_ids") or []) if s]
        hyp_texts = [str(h).strip() for h in (args.get("hypotheses") or []) if str(h).strip()]
        tier_name = args.get("strictness")
        strictness = tiers.resolve("strictness", tier_name)
        yield {"type": "step", "step": {"kind": "count", "title": "Judging evidence",
                                        "detail": f"{len(ids)} node(s) · strictness={tier_name or 'normal'} "
                                                  f"· EXPENSIVE: ~{len(ids)} juror LLM call(s)"}}
        if not ids:
            yield ("__result__", "[TOOL ERROR] judge_evidence requires node_ids.")
            return
        hyps = _resolve_hyps(hyp_texts, ctx) if hyp_texts else list(ctx.hypotheses or [])
        if not hyps:
            yield ("__result__", "[TOOL ERROR] no hypotheses — call hypothesize first or pass "
                                 "`hypotheses`.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        ids = list(dict.fromkeys(ids))                              # dedup, preserve order
        cap_note = ""
        augment_note = ""
        try:
            qvec = ctx.query_emb if ctx.query_emb is not None else embed_client.embed([ctx.query or ""])[0]

            # V2 — AUGMENT a small/arbitrary hand-picked set instead of judging it as-is. MEASURED
            # on the live churn run: the model judged only 10 of 634 in-scope signals and got 0
            # survivors, while other runs on the SAME KG produced 15-24 — the gate (I1) was fine,
            # the INPUT was starved. Below `_JUDGE_AUGMENT_FLOOR`, top up with the best REMAINING
            # candidates from `ctx.candidates` (search_kg/expand_graph results) and the in-scope
            # signals (`ctx.scope.scope_signal_ids`), ranked by the SAME deterministic ml cosine
            # (I3 — never a new/looser gate, only a wider input to the existing one).
            requested_n = len(ids)
            pool_extra = []
            if requested_n < _JUDGE_AUGMENT_FLOOR:
                pool_extra = [n for n in dict.fromkeys(
                    list(ctx.candidates.keys())
                    + list((ctx.scope or {}).get("scope_signal_ids") or [])
                ) if n not in ids]

            # I3 — deterministic ml cosine, computed over the requested set + augmentation pool
            # together (vector-only, no hydrate needed) so both the augmentation pick AND the
            # cap-selection below rank on one consistent score (task 3b: never silently truncate
            # — say so, and judge the BEST candidates, not just the first N the caller listed).
            score_ids = list(dict.fromkeys(ids + pool_extra))
            ml_scores_all = score_mod.score_nodes(ctx.query, qvec, score_ids, ctx.kg)

            if pool_extra:
                ranked_extra = sorted(pool_extra, key=lambda n: -float(ml_scores_all.get(n, 0.0)))
                want = min(_JUDGE_NODES_CAP, requested_n + len(ranked_extra)) - requested_n
                add = ranked_extra[:max(want, 0)]
                if add:
                    ids = ids + add
                    augment_note = (
                        f"\nNOTE — you asked to judge only {requested_n} node(s); a hand-picked set "
                        f"that small risks starving the evidence gate before it gets a fair shot. "
                        f"Augmented with {len(add)} additional high-scoring candidate(s) from your "
                        f"current search/scope pool (deterministic ml-cosine ranked, I3) — judged "
                        f"{len(ids)} total. The gate itself (ml-score AND consensus AND verbatim "
                        f"span, I1) is unchanged; this only widens what was fed to it.")

            judge_ids = ids
            if len(ids) > _JUDGE_NODES_CAP:
                judge_ids = sorted(ids, key=lambda n: -float(ml_scores_all.get(n, 0.0)))[:_JUDGE_NODES_CAP]
                cap_note = (f"\n[{len(ids)} node(s) were requested — pre-ranked by ml-score cosine "
                            f"and judged only the top {_JUDGE_NODES_CAP}; "
                            f"{len(ids) - len(judge_ids)} lower-ranked node(s) were NOT judged this "
                            f"call. Call judge_evidence again with a narrower/different set to reach "
                            f"them.]")
            ml_scores = {n: ml_scores_all.get(n, 0.0) for n in judge_ids}
            ctx.kg.hydrate(judge_ids, with_edges=True, with_facts=True)
            jr = _judge_normalized(ctx.kg, judge_ids, ctx.query, hyps, votes=strictness["votes"])  # I2/I4
            with _config_override(JURY_SCORE_FLOOR=strictness["ml_floor"],
                                   JURY_CONSENSUS=strictness["consensus"]):
                reduced = reduce_mod.reduce(jr, ml_scores, ctx.kg, hyps)             # I1 — hard AND-gate
        except llm_mod.HaltError as e:
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] judge_evidence failed: {type(e).__name__}: {e}")
            return
        new_survivors = reduced["survivors"]
        ctx.survivors = _merge_survivors(ctx.survivors, new_survivors)
        ctx.hypotheses = ctx.hypotheses or hyps
        stats = reduced["stats"]
        surv_ids = {s["id"] for s in new_survivors}
        drop_lines = []
        for r in jr:
            if r["id"] in surv_ids:
                continue
            ml = float(ml_scores.get(r["id"], 0.0))
            reason = ("ml_floor" if ml < strictness["ml_floor"]
                      else "consensus" if r.get("consensus", 0.0) < strictness["consensus"]
                      else "span" if not r.get("span_grounded") else "dedup")
            drop_lines.append(f"{r['id']}: dropped ({reason}, ml={ml:.3f})")
        surv_lines = [
            f"{s['id']} ml={s['ml_score']:.3f} cons={s['consensus']:.2f} "
            f"stance={ {k: v for k, v in (s.get('stance') or {}).items() if v != 'neutral'} } "
            f"span=\"{(s.get('evidence_span') or '')[:80]}\""
            for s in new_survivors[:30]
        ]
        detail = {"strictness": tier_name or "normal", "requested": requested_n, "judged": stats.get("judged"),
                  "survivors_this_call": stats.get("survivors"),
                  "survivors_total": len(ctx.survivors),
                  "ml_floor": round(strictness["ml_floor"], 3),
                  "consensus_needed": round(strictness["consensus"], 3),
                  "capped": bool(cap_note), "augmented": bool(augment_note)}
        yield _stage(ctx, "judge_evidence", "Judged evidence", "count", "done",
                    cot=f"{stats.get('judged')} node(s) judged, {stats.get('survivors')} survived "
                        f"the ml-score AND consensus AND verbatim-span gate "
                        f"({len(ctx.survivors)} total across this run)."
                        + (" (auto-augmented a small request — see detail)" if augment_note else "")
                        + (" (pre-ranked + capped — see detail)" if cap_note else ""), detail=detail)
        # task 3c — the model needs to KNOW the total and that judging more is the lever.
        # V2 — a 0-survivor result must say exactly what to try next, not leave the model to guess.
        next_step_note = ""
        if len(ctx.survivors) == 0:
            next_step_note = (
                "\n0 survivors so far across this run — do NOT conclude there is no evidence yet. "
                "Try, in order: (1) search_kg with a different query/mode or a wider breadth, or "
                "expand_graph from your best candidates so far, then judge_evidence again; (2) "
                "judge a larger/different node set (a too-small hand-picked set is already "
                "auto-augmented, see any NOTE above — but a differently-worded search may surface "
                "better candidates entirely); (3) only after a real attempt at (1)/(2), "
                "finish_investigation will still run one more deterministic rescue pass before "
                "honestly reporting no data.")
        result = (f"Judged {stats.get('judged')} node(s) at strictness={tier_name or 'normal'} "
                  f"(ml_floor>={strictness['ml_floor']:.2f}, consensus>={strictness['consensus']:.2f}). "
                  f"{stats.get('survivors')} new survivor(s) "
                  f"(of {stats.get('survivors_pre_dedup')} pre-dedup); {len(ctx.survivors)} total "
                  f"survivor(s) across this run. If confidence still needs to be higher, judging MORE "
                  f"node(s) (from search_kg/expand_graph) is the way to raise it — a survivor count "
                  f"this low limits confidence downstream.\n"
                  "Survivors:\n" + ("\n".join(surv_lines) or "(none)")
                  + "\nDropped:\n" + ("\n".join(drop_lines[:20]) or "(none)")
                  + cap_note + augment_note + next_step_note
                  + ("\nTip: before finish_investigation, verify_claim your leading root-cause "
                     "claim against the strongest survivor(s) above — a code-side NLI check, "
                     "not a self-report." if new_survivors else ""))
        yield ("__result__", result[:6500])

    # ── 7. timeline ─────────────────────────────────────────────────────────────────────
    def _h_timeline(args, trace):
        _bump(ctx, "timeline")
        ids = [str(s) for s in (args.get("node_ids") or []) if s]
        integrations = [str(x).lower() for x in (args.get("integrations") or []) if x] or None
        bucket = str(args.get("bucket") or "day").strip().lower()
        if bucket not in ("day", "week", "month"):
            bucket = "day"
        if not ids:
            pool = [s["id"] for s in ctx.survivors]
            if ctx.scope:
                pool += list(ctx.scope.get("scope_signal_ids") or [])
            ids = list(dict.fromkeys(pool))[:500]
        yield {"type": "step", "step": {"kind": "list", "title": "Building timeline",
                                        "detail": f"{len(ids)} node(s) · bucket={bucket}"}}
        if not ids:
            yield ("__result__", "[TOOL ERROR] no node_ids given and no survivors/scope yet — "
                                 "call scope_topics or judge_evidence first, or pass node_ids.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            ctx.kg.hydrate(ids, with_edges=False, with_facts=False)
            rows = legacy_tools.timeline(ctx.kg, ids, limit=500)
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] timeline failed: {type(e).__name__}: {e}")
            return
        if integrations:
            rows = [r for r in rows if (r.get("integration") or "").lower() in integrations]
        if not rows:
            # task 2 — honest degradation: "no timestamped signals" is misleading when the real
            # cause is a KG generation whose signal nodes don't join to signal_clean anymore.
            health = _join_health(ctx)
            note = (f" {health['note']}" if health.get("healthy") is False
                    else " No node among these has a derivable event timestamp.")
            yield _stage(ctx, "timeline", "Timeline", "list", "done",
                        cot="No timestamped signals among the given nodes." + note,
                        detail={"rows": 0, "join_health": health})
            yield ("__result__", "No timestamped signals found among the given node(s)." + note)
            return
        fmt = {"day": "%Y-%m-%d", "week": "%Y-W%W", "month": "%Y-%m"}[bucket]
        buckets = {}
        for r in rows:
            key = r["ts"].strftime(fmt)
            buckets[key] = buckets.get(key, 0) + 1
        ordered = sorted(buckets.items())
        counts = [c for _, c in ordered]
        total_others = sum(counts)

        def _mean_other(i):
            n = max(1, len(counts) - 1)
            return (total_others - counts[i]) / n

        # deterministic, honest heuristic: a bucket is a "spike" when it has >=3 events AND
        # more than 2x the mean of every OTHER bucket (never an LLM judgment call).
        spikes = [b for i, (b, c) in enumerate(ordered) if c >= 3 and c > 2 * max(_mean_other(i), 0.5)]
        lines = [f"{b}: {c}" + ("  <-- spike" if b in spikes else "") for b, c in ordered]
        first, last = rows[0], rows[-1]

        # task 1a — deterministic onset detection (exact conditional-binomial rate test),
        # cached on ctx so `hypothesize`/`finish_investigation` can reuse it (I5: this is a
        # query-time receipt over already-retrieved events, never a stored causal claim).
        onset_res = causal.detect_onset([r["ts"] for r in rows])
        onset_line = causal.summarize_onset(onset_res)
        ctx.onset = onset_res

        health = _join_health(ctx)
        health_note = f" {health['note']}" if health.get("healthy") is False else ""

        detail = {"bucket": bucket, "rows": len(rows), "buckets": len(ordered), "spikes": spikes,
                  "first": first["iso"], "last": last["iso"], "onset": _json_safe_onset(onset_res),
                  "join_health": health}
        yield _stage(ctx, "timeline", f"Built timeline ({bucket})", "list", "done",
                    cot=(f"{len(rows)} timestamped record(s) across {len(ordered)} {bucket}-bucket(s)"
                         + (f"; spike(s) at {', '.join(spikes)}." if spikes else "; no clear spike.")
                         + f" {onset_line}." + health_note),
                    detail=detail)
        result = (f"{len(rows)} timestamped record(s), {first['iso']} -> {last['iso']}. By {bucket}:\n"
                  + "\n".join(lines) + f"\n\nOnset: {onset_line}" + health_note)
        yield ("__result__", result[:4000])

    # ── 8. count_events ──────────────────────────────────────────────────────────────────
    def _h_count_events(args, trace):
        _bump(ctx, "count_events")
        filters = args.get("filters") or {}
        group_by = args.get("group_by")
        yield {"type": "step", "step": {"kind": "count", "title": "Counting events",
                                        "detail": (f"grouped by {group_by}" if group_by
                                                   else "exact count")}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            out = evidence_tools.breakdown(filters, by=group_by) if group_by else evidence_tools.count(filters)
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] count_events failed: {type(e).__name__}: {e}")
            return
        recipe = out.get("recipe") or {}
        if group_by:
            rows = out.get("rows") or []
            cot = f"Grouped by {group_by}: {len(rows)} distinct value(s)."
            result = (f"Breakdown by {group_by} (recipe: {recipe}):\n"
                      + "\n".join(f"{v}: {c}" for v, c in rows)
                      + (f"\n(+{out.get('other_values', 0)} more value(s), "
                         f"{out.get('other_count', 0)} row(s) not shown)" if out.get("other_values") else "")
                      + (f"\n[server-side scan capped at {config.EVIDENCE_SCAN_CAP} rows — the count "
                         f"may be a floor, not exact]" if out.get("capped") else ""))
            detail = {"group_by": group_by, "distinct_values": len(rows), "recipe": recipe}
        else:
            cot = f"Counted {out.get('value')} matching record(s) (server_side={out.get('server_side')})."
            result = (f"Count = {out.get('value')} (recipe: {recipe}"
                      + (", exact server-side count" if out.get("server_side")
                         else ", row-side residual (time-range filter) — capped scan") + ")")
            detail = {"value": out.get("value"), "server_side": out.get("server_side"), "recipe": recipe}
        yield _stage(ctx, "count_events", "Counted events", "count", "done", cot=cot, detail=detail)
        yield ("__result__", result[:3000])

    # ── 9. hypothesize ──────────────────────────────────────────────────────────────────
    _LENS_NOTE = {
        "alternative": (" Focus on ALTERNATIVE explanations — genuinely different candidate "
                        "causes, not a rewording of the most obvious one."),
        "falsifier": (" Focus on hypotheses that, IF TRUE, would rule out or contradict the "
                      "leading explanation already under consideration — what would falsify it?"),
    }

    def _h_hypothesize(args, trace):
        _bump(ctx, "hypothesize")
        focus = str(args.get("focus") or ctx.query or "").strip()
        lens = str(args.get("lens") or "causal").strip().lower()
        if lens not in ("causal", "alternative", "falsifier"):
            lens = "causal"
        n = args.get("n")
        yield {"type": "step", "step": {"kind": "sparkle", "title": "Forming hypotheses",
                                        "detail": f"lens={lens}"}}
        if not focus:
            yield ("__result__", "[TOOL ERROR] hypothesize requires a focus.")
            return

        # V3 — STOP REPEAT THRASH: an identical (focus, lens) call is fully deterministic (I4)
        # so a repeat would recompute byte-identical hypothesis text — a measured failure mode
        # (7 near-identical calls in one live run, because the raw focus string almost never
        # repeats byte-for-byte). `_find_hyp_cache_key` resolves a HIT on the normalised focus OR
        # a near-duplicate at the same lens (see its docstring); on a hit, reuse the hypothesis
        # TEXT instantly (no LLM re-run) but still recompute the cause-ranking FRESH below — see
        # `_recompute_cause_ranking`'s docstring for why that must never be cached alongside it.
        hit_key = _find_hyp_cache_key(ctx, focus, lens)
        cached = ctx._hyp_cache.get(hit_key) if hit_key else None
        if cached is not None:
            hyps, lines = cached
            ctx.hypotheses = hyps
            stage_title = "Hypotheses already formed"
            base_cot = (f"Already formed {len(hyps)} {lens} hypothesis(es) for this focus — "
                        f"reusing the cached set (deterministic, I4). Do NOT call hypothesize "
                        f"again with the same focus/lens; move to expand_graph/judge_evidence/"
                        f"verify_claim instead.")
            result_prefix = ("Already formed — reusing the cached hypotheses for this focus/lens "
                             "(do NOT call hypothesize again with the same focus/lens; proceed to "
                             "expand_graph/judge_evidence/verify_claim):\n")
        else:
            err = _deadline_error()
            if err:
                yield ("__result__", err)
                return
            topic_labels = [t.get("label", "") for t in (ctx.scope or {}).get("topics", [])]
            anchor_labels = [e.get("label", "") for e in
                             (ctx.scope or {}).get("anchors", {}).get("entities", [])]
            q = focus + (_LENS_NOTE.get(lens, "") if lens != "causal" else "")
            try:
                # I4: cache_sig pins these to the CURRENT KG state — a re-run on unchanged data
                # reproduces the identical hypothesis set (§0l), keeping downstream judge_evidence
                # runs deterministic.
                hyps = scope_mod.prelim_hypotheses(q, [], topic_labels, anchor_labels,
                                                   cache_sig=ctx.kg_signature, mode="causal")
            except llm_mod.HaltError as e:
                yield ("__result__", f"[TOOL ERROR] {e}")
                return
            except Exception as e:                                    # noqa: BLE001
                yield ("__result__", f"[TOOL ERROR] hypothesize failed: {type(e).__name__}: {e}")
                return
            if isinstance(n, int) and n > 0:
                hyps = hyps[:n]
            ctx.hypotheses = hyps
            lines = [f"{h['id']}: {h['text']}" for h in hyps]
            ctx._hyp_cache[(_norm_focus_key(focus), lens)] = (hyps, lines)
            stage_title = "Formed hypotheses"
            base_cot = (f"Formed {len(hyps)} {lens} hypothesis(es), cached on this KG state so a "
                        f"re-run reproduces the same set.")
            result_prefix = "Hypotheses (ids are stable refs — pass them to judge_evidence):\n"

        lines_show = lines[:n] if isinstance(n, int) and n > 0 else lines

        # V4 — ALWAYS recompute the candidate-cause ranking fresh, even on a cache HIT above, so
        # a repeat call made AFTER judge_evidence gains survivors gets a LIVE ranking instead of
        # the stale (often empty) one from before any evidence existed. See
        # `_recompute_cause_ranking`'s docstring; it also supplies the honest "why ranked 0"
        # explanation instead of a bare count.
        ranked, cause_block, cause_detail = _recompute_cause_ranking(ctx)

        cot = base_cot + (f" Ranked {cause_detail.get('ranked_causes', 0)} of "
                          f"{cause_detail.get('cause_candidates_scanned', 0)} scanned candidate "
                          f"cause(s)." if cause_detail.get("cause_candidates_scanned") else "")
        detail = {"lens": lens, "count": len(ctx.hypotheses or []), "kg_signature": ctx.kg_signature,
                  "cached": cached is not None, **cause_detail}
        yield _stage(ctx, "hypothesize", stage_title, "sparkle", "done", cot=cot, detail=detail)
        yield ("__result__", result_prefix + "\n".join(lines_show) + cause_block)

    # ── 10. verify_claim ─────────────────────────────────────────────────────────────────
    def _h_verify_claim(args, trace):
        _bump(ctx, "verify_claim")
        claim = str(args.get("claim") or "").strip()
        ids = [str(s) for s in (args.get("node_ids") or []) if s]
        yield {"type": "step", "step": {"kind": "check", "title": "Verifying claim",
                                        "detail": f"against {len(ids)} node(s)"}}
        if not claim or not ids:
            yield ("__result__", "[TOOL ERROR] verify_claim requires a claim and node_ids.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        try:
            ctx.kg.hydrate(ids, with_edges=False, with_facts=True)
            premises = [ctx.kg.node_text(nid, max_chars=1200) for nid in ids]
            scores = verifier.entailment_scores([(p, claim) for p in premises])   # I2 — code-side NLI
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] verify_claim failed: {type(e).__name__}: {e}")
            return
        ranked = sorted(zip(ids, premises, scores), key=lambda r: -r[2])
        best_id, best_premise, best_score = ranked[0]
        entailed = best_score >= config.ANSWER_NLI_ENTAIL_MIN
        lines = [f"{nid}: score={sc:.3f}" for nid, _p, sc in ranked[:10]]
        detail = {"claim": claim[:300], "best_id": best_id, "best_score": round(float(best_score), 3),
                  "entailed": bool(entailed), "threshold": config.ANSWER_NLI_ENTAIL_MIN}
        yield _stage(ctx, "verify_claim", "Verified claim", "check", "done",
                    cot=f"Best NLI entailment {best_score:.3f} from {best_id} "
                        f"({'>=' if entailed else '<'} the {config.ANSWER_NLI_ENTAIL_MIN} threshold).",
                    detail=detail)
        result = (f'Claim: "{claim}"\n'
                  f'Best support: {best_id} score={best_score:.3f} '
                  f'({"ENTAILED" if entailed else "NOT entailed"} at threshold {config.ANSWER_NLI_ENTAIL_MIN})\n'
                  f'best_span: "{best_premise[:220]}"\nAll scores:\n' + "\n".join(lines))
        yield ("__result__", result[:3000])

    # ── 11. finish_investigation ─────────────────────────────────────────────────────────
    def _h_finish_investigation(args, trace):
        _bump(ctx, "finish_investigation")
        root_cause_hint = str(args.get("root_cause") or "").strip()
        confidence_reason = str(args.get("confidence_reason") or "").strip()
        citations_raw = [str(c).strip() for c in (args.get("citations") or []) if str(c).strip()]
        yield {"type": "step", "step": {"kind": "sparkle", "title": "Finishing investigation",
                                        "detail": "running the locked synthesis kernel"}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # I10 — closed-vocabulary citation filter: only ids this run has ACTUALLY seen
        # (survivors, PPR/search candidates) may be cited; anything the model invents is
        # silently stripped, never surfaced.
        known_ids = {s["id"] for s in ctx.survivors} | set(ctx.candidates) | set(ctx._seen_ids)
        citations = [c for c in citations_raw if c in known_ids]

        # RESCUE BEFORE I7 (measured need): on the first live end-to-end run the model went
        # plan -> scope -> search -> read -> finish and NEVER called judge_evidence, so
        # ctx.survivors was empty and the honest no-data exit fired on top of 400+ real
        # candidates. That is an agent FLOW mistake being reported as an evidence FACT, which
        # is its own kind of dishonesty. Prompting alone can't guarantee a tool call, so the
        # kernel runs the gate itself.
        #
        # This does NOT weaken I7 or I1: survivors STILL only ever come out of the same
        # score -> jury -> reduce AND-gate, at the DEFAULT (normal) strictness. If the gate
        # still returns 0, the no-data exit below fires exactly as before.
        if not ctx.survivors:
            # DETERMINISTIC RESCUE (measured need): the same question returned 6 survivors on one
            # run and 0 on the next. Root cause is NOT the jury (ministral @ temp0 is reproducible)
            # — it is that BOTH inputs to the gate were whatever the agent happened to wander into:
            # which nodes it judged, and which hypotheses it had formed that run. Two varying
            # inputs => a varying verdict.
            #
            # So the rescue no longer depends on the agent's path. It rebuilds a CANONICAL input:
            #   candidates  = top-N by deterministic ANN cosine for THIS query (KGStore.semantic is
            #                 a fixed index => same query + same KG => same ids, every run)
            #   hypotheses  = scope.prelim_hypotheses, which is CACHED on (query, KG-signature)
            #                 per §0l => same query + same KG => the same hypothesis set
            # Same query + same KG now yields the same rescue verdict, run after run. The agent's
            # own findings are still merged on top — this is a reproducible FLOOR, not a ceiling.
            #
            # Still no weakening of I7/I1: survivors only ever come out of the same
            # score -> jury -> reduce AND-gate at DEFAULT strictness. 0 out of the gate still
            # means the honest no-data exit fires below.
            cap = int(os.environ.get("AGENTIC_AUTOJUDGE_MAX", "120"))
            all_ids = [n for n in ctx.candidates if n]
            try:
                qvec = (ctx.query_emb if ctx.query_emb is not None
                        else embed_client.embed([ctx.query or ""])[0])
                canon = [nid for nid, _ in ctx.store.semantic(qvec, k=cap, node_type="signal")]
                # canonical ids FIRST (stable order), then anything the agent surfaced
                all_ids = list(dict.fromkeys(canon + all_ids))
            except Exception as e:                                    # noqa: BLE001
                print(f"[agentic] canonical rescue seeding failed: {type(e).__name__}: {e}",
                      flush=True)
            hyps = list(ctx.hypotheses or [])
            if not hyps:
                # No hypotheses formed (or the agent never called hypothesize) — derive the
                # canonical, CACHED set so the rescue is still reproducible rather than skipped.
                try:
                    sc = ctx.scope or {}
                    hyps = scope_mod.prelim_hypotheses(
                        ctx.query, [],
                        [t.get("label") for t in (sc.get("topics") or [])],
                        [a.get("label") for a in ((sc.get("anchors") or {}).get("entities") or [])],
                        cache_sig=ctx.kg_signature or "") or []
                except Exception as e:                                # noqa: BLE001
                    print(f"[agentic] canonical hypotheses failed: {type(e).__name__}: {e}",
                          flush=True)
                if not hyps:
                    # V2 — the rescue must NEVER be silently skipped just because hypothesis
                    # GENERATION itself failed or returned nothing (a real gap: `all_ids and hyps`
                    # below would otherwise fall straight past the rescue to the no-data exit even
                    # with hundreds of real candidates sitting in `all_ids`). Fall back to one
                    # generic stance target — the SAME minimal default already used at synthesis
                    # time further below — so judge_evidence's deterministic rescue pass still has
                    # something to judge against.
                    hyps = [{"id": "H1", "text": root_cause_hint or f"An explanation for: {ctx.query}"}]
            if all_ids and hyps:
                strictness = tiers.resolve("strictness", None)      # default tier, never looser
                try:
                    qvec = (ctx.query_emb if ctx.query_emb is not None
                            else embed_client.embed([ctx.query or ""])[0])
                    ml_scores_all = score_mod.score_nodes(ctx.query, qvec, all_ids, ctx.kg)   # I3
                except Exception as e:                             # noqa: BLE001
                    print(f"[agentic] auto-judge pre-rank failed: {type(e).__name__}: {e}", flush=True)
                    ml_scores_all = {}
                pool = sorted(all_ids, key=lambda n: -float(ml_scores_all.get(n, 0.0)))[:cap]
                yield {"type": "step", "step": {"kind": "count", "title": "Auto-judging evidence",
                                                "detail": f"agent never gated — ranked {len(all_ids)} "
                                                          f"candidate(s) by ml-score, judging the "
                                                          f"best {len(pool)} before any no-data verdict"}}
                try:
                    ctx.kg.hydrate(pool, with_edges=True, with_facts=True)
                    ml_scores = {n: ml_scores_all.get(n, 0.0) for n in pool}
                    jr = _judge_normalized(ctx.kg, pool, ctx.query, hyps,
                                        votes=strictness["votes"])                        # I2/I4
                    with _config_override(JURY_SCORE_FLOOR=strictness["ml_floor"],
                                          JURY_CONSENSUS=strictness["consensus"]):
                        reduced = reduce_mod.reduce(jr, ml_scores, ctx.kg, hyps)          # I1
                    ctx.survivors = _merge_survivors(ctx.survivors, reduced["survivors"])
                    yield _stage(ctx, "judge_evidence", "Auto-judged evidence", "gavel", "done",
                                cot=(f"The agent finished without gating, so the kernel ranked "
                                     f"{len(all_ids)} candidate(s) by ml-score cosine and judged "
                                     f"the best {len(pool)} at normal strictness: "
                                     f"{len(ctx.survivors)} survivor(s)."),
                                detail={"candidates_seen": len(all_ids), "judged": len(pool),
                                        "survivors": len(ctx.survivors), "auto": True})
                except llm_mod.HaltError:
                    pass                                   # fall through to the honest exits
                except Exception as e:                     # noqa: BLE001
                    print(f"[agentic] auto-judge failed: {type(e).__name__}: {e}", flush=True)

        if not ctx.survivors:
            # I7 — NO-DATA EXIT: never fabricate an answer from zero grounded survivors.
            result = {
                "route": "agentic", "query": ctx.query,
                "answer": "I have no grounded evidence for this question.",
                "root_cause": None, "confidence": "low", "causal_status": "no_data",
                "evidence_chain": [], "ruled_out": [], "counter_evidence": [],
                "missing_data": "No node survived the evidence gate (judge_evidence found 0 survivors).",
                "hypotheses": ctx.hypotheses, "primary": None, "timeline": [],
                "stats": {"survivors": 0, "tool_calls": ctx.budget.get("calls", 0)}, "case_file": None,
                "sub_questions": [], "topics": (ctx.scope or {}).get("topics", []),
                "grounding": {"checked": 0, "entailed": 0, "pass_rate": None},
                "plan": ctx.plan, "temporal_necessity": None,
            }
            ctx.final_result = result
            yield _stage(ctx, "finish_investigation", "No grounded evidence", "sparkle", "done",
                        cot="0 survivors — returning the honest no-data result (I7).",
                        detail={"survivors": 0})
            if callable(ctx.emit):
                try:
                    ctx.emit({"type": "answer_ready", "result": result})   # I11
                except Exception:
                    pass
            yield ("__result__", "No grounded evidence — returned an honest no-data result.")
            return

        hyps = ctx.hypotheses or [{"id": "H1", "text": root_cause_hint or f"An explanation for: {ctx.query}"}]

        # task 1c — temporal necessity of the LEADING ranked candidate cause vs the effect
        # timeline, computed BEFORE synthesis and always attached (never hidden): a pre-dating
        # effect event is decisive counter-evidence.
        #
        # V4 — recompute the cause ranking FRESH here rather than trusting `ctx.ranked_causes`,
        # which may only ever have been set by an EARLY hypothesize call made before
        # judge_evidence (or the rescue above) produced any survivors — exactly the state that
        # measured "ranked 0 of 6" on the live run this fixes. `ctx.survivors` is guaranteed
        # non-empty by this point (the no-data exit above already returned otherwise), so this
        # recompute has real effect-side evidence to check candidates against.
        fresh_ranked, _cause_block_unused, _cause_detail_unused = _recompute_cause_ranking(ctx)
        temporal_necessity_result = None
        try:
            lead = fresh_ranked[0] if fresh_ranked else None
            onset_dt = (ctx.onset or {}).get("onset")
            if lead is not None and onset_dt is not None:
                cause_ts = ctx.kg.signal_timestamp(lead["id"])
                effect_ts = [ctx.kg.signal_timestamp(s["id"]) for s in ctx.survivors]
                holds, tn_note = causal.temporal_necessity(cause_ts, effect_ts)
                temporal_necessity_result = {
                    "holds": holds, "note": tn_note, "candidate_id": lead["id"],
                    "candidate_label": lead.get("label"),
                    "candidate_timestamp": cause_ts.isoformat() if hasattr(cause_ts, "isoformat") else None,
                }
        except Exception as e:                                    # noqa: BLE001
            print(f"[agentic] temporal_necessity check failed: {type(e).__name__}: {e}", flush=True)

        try:
            _ensure_edge_endpoint_aliases(ctx.kg)   # see docstring — a separate real bug, fixed here
            bnd = bound_mod.bound(ctx.kg, ctx.survivors)
            reduced_like = {"survivors": ctx.survivors, "hyp_tally": _tally_survivors(ctx.survivors, hyps),
                            "suggest_next": [], "stats": {"survivors": len(ctx.survivors)}}
            # P4 RESILIENCE — see the module-level note above `_KERNEL_SYNTH_MIN_TOKENS`: R8/R9's
            # own hardcoded max_tokens (900/800) are reliably starved to 0 content by the
            # product-wide forced-max Fireworks reasoning pin; scoping reasoning OFF for just
            # these two calls (measured reliable at that same small budget) is what makes them
            # actually run instead of silently falling back to a thin tally/no-review degrade.
            with _reasoning_override(_KERNEL_R8R9_EFFORT):
                r8 = investigate_mod.investigate(ctx.kg, ctx.query, [], reduced_like, bnd)      # I5
                primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]),
                               r8["hypotheses"][0] if r8["hypotheses"] else {"statement": root_cause_hint})
                debate_out = debate_mod.debate(ctx.query, primary.get("statement", ""), r8["evidence_pack"])
            # R10 keeps its own reasoning_effort="high" (a real prose synthesis benefits from
            # it) but is given a genuinely sane token budget so max-effort reasoning doesn't
            # crowd out the narrative it's supposed to write (raises, never lowers, an
            # operator-configured READ_SYNTH_MAX_TOKENS).
            with _config_override(SYNTH_MAX_TOKENS=max(config.SYNTH_MAX_TOKENS, _KERNEL_SYNTH_MIN_TOKENS)):
                synth = synthesize_mod.synthesize(ctx.kg, ctx.query, r8, debate_out, bound=bnd)  # I5/I6
        except llm_mod.HaltError as e:
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] finish_investigation kernel failed: "
                                 f"{type(e).__name__}: {e}")
            return

        result = {
            "route": "agentic", "query": ctx.query, "answer": synth.get("narrative"),
            "root_cause": synth.get("root_cause"), "confidence": synth.get("confidence"),  # I6: structural
            "causal_status": synth.get("causal_status"),                                    # I5: query-time
            "evidence_chain": synth.get("evidence_chain"), "ruled_out": synth.get("ruled_out"),
            "missing_data": synth.get("missing_data"), "counter_evidence": synth.get("counter_evidence"),
            "hypotheses": r8.get("hypotheses"), "primary": r8.get("primary"),
            "timeline": r8["evidence_pack"].get("timeline"),
            "stats": {"survivors": len(ctx.survivors), "tool_calls": ctx.budget.get("calls", 0),
                      "elapsed_sec": round(time.time() - ctx.budget.get("started_at", time.time()), 1)},
            "case_file": synth.get("case_file"), "sub_questions": [],
            "topics": (ctx.scope or {}).get("topics", []), "grounding": synth.get("grounding"),
            "plan": ctx.plan, "temporal_necessity": temporal_necessity_result,
            # HINTS ONLY (I6): the model's own root_cause/confidence_reason/citations never
            # override the kernel's own derived values above.
            "confidence_reason_hint": confidence_reason[:500] or None,
            "citations_hint": citations or None,
        }
        ctx.final_result = result
        detail = {"confidence": synth.get("confidence"), "causal_status": synth.get("causal_status"),
                  "survivors": len(ctx.survivors)}
        yield _stage(ctx, "finish_investigation", "Investigation complete", "sparkle", "done",
                    cot=f"Locked synthesis kernel produced a {synth.get('confidence')}-confidence "
                        f"{synth.get('causal_status')} answer from {len(ctx.survivors)} survivor(s).",
                    detail=detail)
        if callable(ctx.emit):
            try:
                ctx.emit({"type": "answer_ready", "result": result})       # I11 — before any tail
            except Exception:
                pass
        yield ("__result__", f"Investigation complete. Root cause: {str(synth.get('root_cause'))[:300]} "
                             f"(confidence={synth.get('confidence')}, status={synth.get('causal_status')}).")

    # ── schemas + registration ───────────────────────────────────────────────────────────
    from agentloop import registry

    _breadth_enum = {"type": "string", "enum": ["narrow", "normal", "wide", "exhaustive"]}
    _strictness_enum = {"type": "string", "enum": ["strict", "normal", "lenient"]}
    _depth_enum = {"type": "string", "enum": ["1", "2", "3"]}

    registry.register(
        "investigation_plan",
        description=("Record or update your investigation plan (2-5 steps) BEFORE you start "
                     "retrieving. Pure bookkeeping — does not touch the graph. Plan first, "
                     "then act (front-loaded planning strongly predicts a correct answer)."),
        parameters={"type": "object",
                    "properties": {"steps": {"type": "array", "items": {"type": "string"},
                                             "description": "2-5 short investigation steps"},
                                   "rationale": {"type": "string"}},
                    "required": ["steps", "rationale"]},
        handler=_watchdogged("investigation_plan", _h_investigation_plan))

    registry.register(
        "scope_topics",
        description=("Enter the graph through TOPICS (not a raw node scan) — the bounded, "
                     "navigational entry point. Returns which topics/umbrellas the question "
                     "falls into, how many signals are in scope, and the top anchor "
                     "entities/signals. Call this FIRST, before search_kg/expand_graph."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string"}, "breadth": _breadth_enum},
                    "required": ["query", "breadth"]},
        handler=_watchdogged("scope_topics", _h_scope_topics))

    registry.register(
        "search_kg",
        description=("Search the knowledge graph for candidate nodes by meaning (semantic), "
                     "literal keyword (lexical), or both fused (hybrid — the default choice). "
                     "Optionally restrict by node_type or integrations. Returns ranked "
                     "candidate ids + labels, and flags when a call is returning mostly "
                     "already-seen results (widen differently instead of repeating it)."),
        parameters={"type": "object",
                    "properties": {
                        "query": {"type": "string"},
                        "mode": {"type": "string", "enum": ["semantic", "lexical", "hybrid"]},
                        "breadth": _breadth_enum,
                        "node_type": {"type": "string", "enum": ["signal", "entity", "topic", "any"]},
                        "integrations": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["query", "mode", "breadth"]},
        handler=_watchdogged("search_kg", _h_search_kg))

    registry.register(
        "expand_graph",
        description=("Exact Personalized PageRank over the REAL graph edges (REFERENCES/"
                     "SHARED_ENTITY/etc.) — finds records CONNECTED to your seeds that "
                     "keyword/semantic search alone CANNOT reach (e.g. the deploy that "
                     "references a ticket id, or the ticket sharing an entity/version with "
                     "your seed). USE THIS after you have 3-10 good seed ids from search_kg or "
                     "scope_topics' anchors, to follow the evidence trail outward before "
                     "judging — do not stop at one search_kg call if the graph can reach "
                     "further. `depth` controls how far the spread travels."),
        parameters={"type": "object",
                    "properties": {
                        "seed_ids": {"type": "array", "items": {"type": "string"}},
                        "depth": _depth_enum,
                        "edge_types": {"type": "array", "items": {"type": "string"},
                                      "description": "optional edge-type filter, e.g. "
                                                     "['REFERENCES','SHARED_ENTITY']"},
                    },
                    "required": ["seed_ids", "depth"]},
        handler=_watchdogged("expand_graph", _h_expand_graph))

    registry.register(
        "read_records",
        description=(f"Read the FULL text of specific node ids (the only way to see record "
                     f"text). Capped at {_READ_RECORDS_CAP} ids per call for token discipline "
                     f"— call again for more. `full=true` returns untruncated text (use "
                     f"sparingly, only for records you're about to cite)."),
        parameters={"type": "object",
                    "properties": {"node_ids": {"type": "array", "items": {"type": "string"}},
                                   "full": {"type": "boolean"}},
                    "required": ["node_ids"]},
        handler=_watchdogged("read_records", _h_read_records))

    registry.register(
        "judge_evidence",
        description=("EXPENSIVE — runs one LLM juror call PER node (plus a deterministic "
                     "ml-score cosine check). Judges whether each node confirms/refutes/is "
                     "neutral on your hypotheses, with a code-enforced grounding lock (a "
                     "stance requires a real verbatim quote from the node's own text, or it "
                     "is forced neutral). Only nodes that pass ALL THREE gates — ml-score >= "
                     "floor AND juror consensus AND a grounded quote — survive as usable "
                     "evidence. Survivors accumulate across calls this run. Call with a "
                     "focused candidate set (from search_kg/expand_graph), not the whole KG."),
        parameters={"type": "object",
                    "properties": {
                        "node_ids": {"type": "array", "items": {"type": "string"}},
                        "hypotheses": {"type": "array", "items": {"type": "string"},
                                      "description": "hypothesis ids from hypothesize (e.g. "
                                                     "'H1') or raw new hypothesis text"},
                        "strictness": _strictness_enum,
                    },
                    "required": ["node_ids", "hypotheses", "strictness"]},
        handler=_watchdogged("judge_evidence", _h_judge_evidence))

    registry.register(
        "timeline",
        description=("Order nodes by their REAL derived event time and bucket them (day/week/"
                     "month) to find when things started and whether there's a spike/change "
                     "point. Defaults to your accumulated survivors + in-scope signals when "
                     "node_ids is omitted."),
        parameters={"type": "object",
                    "properties": {
                        "node_ids": {"type": "array", "items": {"type": "string"}},
                        "integrations": {"type": "array", "items": {"type": "string"}},
                        "bucket": {"type": "string", "enum": ["day", "week", "month"]},
                    },
                    "required": ["bucket"]},
        handler=_watchdogged("timeline", _h_timeline))

    registry.register(
        "count_events",
        description=("Use this for ANY NUMBER you intend to state in your answer — 'how many', "
                     "'what fraction', 'X vs Y', a rate, a comparison. A grounded, "
                     "receipt-carrying exact count (or grouped breakdown) of records matching "
                     "filters, computed server-side SQL — NEVER eyeball-count or estimate from "
                     "search_kg/read_records results yourself, that is not a real count. "
                     "Returns the exact number plus the filter recipe used to produce it. "
                     "Sample records first (read_records) to learn real field names before "
                     "filtering."),
        parameters={"type": "object",
                    "properties": {
                        "filters": {"type": "object",
                                   "description": "integrations/streams/pairs/text/time_from/"
                                                  "time_to/ids — all optional, combine freely"},
                        "group_by": {"type": "string",
                                    "description": "optional grouping dim (event_name/version/"
                                                   "platform/actor/outcome/time, or a literal "
                                                   "dotted field key)"},
                    },
                    "required": ["filters"]},
        handler=_watchdogged("count_events", _h_count_events))

    registry.register(
        "hypothesize",
        description=("Form 2-4 candidate explanations for `focus` (cheap model, cached on the "
                     "current KG state so a re-run is reproducible). `lens=causal` proposes "
                     "the leading candidate causes; `lens=alternative` proposes genuinely "
                     "different alternatives; `lens=falsifier` proposes what would DISPROVE "
                     "the leading hypothesis. Call before judge_evidence — it needs stance "
                     "targets."),
        parameters={"type": "object",
                    "properties": {
                        "focus": {"type": "string"},
                        "lens": {"type": "string", "enum": ["causal", "alternative", "falsifier"]},
                        "n": {"type": "integer"},
                    },
                    "required": ["focus", "lens"]},
        handler=_watchdogged("hypothesize", _h_hypothesize))

    registry.register(
        "verify_claim",
        description=("DeBERTa-NLI entailment — check a claim you are about to assert AGAINST "
                     "specific records BEFORE you commit to it, e.g. right before "
                     "finish_investigation or before stating a root-cause sentence. A code-side "
                     "deterministic check (never an LLM self-report): does the text of the "
                     "given nodes actually ENTAIL your claim? Returns the best-supporting node, "
                     "its entailment score, and whether it clears the grounding threshold — use "
                     "this to catch an unsupported leap before it ships."),
        parameters={"type": "object",
                    "properties": {"claim": {"type": "string"},
                                   "node_ids": {"type": "array", "items": {"type": "string"}}},
                    "required": ["claim", "node_ids"]},
        handler=_watchdogged("verify_claim", _h_verify_claim))

    registry.register(
        "finish_investigation",
        description=("TERMINAL — call this LAST, once you have judged survivors. Runs the "
                     "locked synthesis kernel (hypothesize-with-evidence, PM/Engineer debate, "
                     "NLI-gated cited synthesis) over your accumulated survivors and produces "
                     "the final answer. You do NOT write the answer prose yourself — "
                     "root_cause/confidence_reason are a HINT for the kernel's framing, never "
                     "the shipped confidence or verdict (those are computed from evidence "
                     "structure). 0 survivors returns an honest 'no evidence' result instead "
                     "of a guess."),
        parameters={"type": "object",
                    "properties": {
                        "root_cause": {"type": "string",
                                      "description": "your working theory, as a hint only"},
                        "confidence_reason": {"type": "string"},
                        "citations": {"type": "array", "items": {"type": "string"},
                                     "description": "node ids you believe are most load-bearing "
                                                    "(only ones this run actually retrieved are "
                                                    "kept — invented ids are dropped)"},
                    },
                    "required": ["root_cause", "confidence_reason", "citations"]},
        handler=_watchdogged("finish_investigation", _h_finish_investigation))
