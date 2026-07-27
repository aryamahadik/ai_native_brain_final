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

FIX PASS 2026-07-25b — CLAUDE-CODE-GRADE ADAPTIVE FILTERING (grep-style, multi-filter). The measured
filter surface was thinner than a real grep: no time window, no stream filter, no resolved-entity
filter, no exclusion. Added to the EXISTING tools (no 12th tool — still 11, `assert` below), each
combinable with the others and each REPORTING how many candidates it narrowed away and why:
  · search_kg gained `stream` (server-side, pushed into kgstore.semantic's in-index filter / a
    bound SQL param on kgstore.lexical — the ANN index now also carries `stream` per node, see
    kgstore.py ANN_SCHEMA v2), `since`/`until` (a deterministic ISO-or-relative-phrase parser,
    `_parse_when` — NEVER a raw numeric knob asked of the model, applied in PYTHON after
    retrieval since a timestamp is derived at query time, never a stored column), `entity`
    (GRAPH-grounded: resolves to a real entity node via kgstore.lexical, then keeps only
    candidates connected to it via MENTIONS/SHARED_ENTITY — never a text guess), and `exclude`
    (a deterministic case-insensitive label-substring reject, pure Python). A strict post-filter
    widens the underlying retrieval pull first (`k_query`) so narrowing doesn't starve the caller
    down to a token-few results.
  · timeline and count_events gained the SAME `since`/`until` (count_events accepts them as
    `since`/`until` filter-dict aliases for its own existing `time_from`/`time_to`, normalized
    through the identical `_parse_when` so a relative phrase works there too — `evidence_tools`
    itself only ever understood strict ISO/epoch).
  · expand_graph's schema now documents the REAL edge-type vocabulary (REFERENCES/SHARED_ENTITY/
    MENTIONS/HAS_TOPIC/SUBTOPIC_OF/ENTITY_TOPIC/SIMILAR_TO/TEMPORAL_NEAR/REL_<predicate>) instead
    of leaving the model to guess it, plus a `REL_` sentinel (a hardcoded bound LIKE pattern, never
    a caller-shaped one) to match any relation-triple edge without enumerating every predicate.
  · SECURITY (found while extending expand_graph, not something I introduced): `KGStore.expand`'s
    `edge_types` — already LLM-controlled via the pre-existing `expand_graph(edge_types=…)` tool
    call — was f-string-inlined into SQL with NO escaping at all (worse than the node_type/
    integrations hole already fixed in `lexical()`: not even a `.replace("'", "")`). Fixed to bound
    parameters, same pattern as `lexical`'s node_type/integrations/streams. Every value this fix
    pass adds that reaches SQL (kgstore's new `streams` param on both `semantic`/`lexical`, the
    `entity` resolver's lexical call) is bound-parameter or strictly enum-validated; `since`/
    `until`/`exclude` never reach SQL at all (Python-only post-filters).
"""
from __future__ import annotations

import contextlib
import os
import queue
import re
import threading
import time
from datetime import datetime, timedelta, timezone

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
from . import kgstore, lazykg, tiers, causal, probe

TOOL_NAMES = (
    "investigation_plan", "scope_topics", "search_kg", "expand_graph", "read_records",
    "judge_evidence", "timeline", "count_events", "hypothesize", "verify_claim",
    # ── added 2026-07-26 — the four questions the original belt could not answer ──────────
    # An investigator could FIND and JUDGE, but had no way to ask: how are these two records
    # connected (connect_records), have I missed a whole corner of the data (check_coverage),
    # what fields can I actually filter on (describe_data), and what separates the failing
    # group from the working one (contrast_groups). See `probe.py` for the implementations —
    # all pure, deterministic, receipt-carrying, and O(set in play) rather than O(graph).
    "connect_records", "check_coverage", "describe_data", "contrast_groups",
    # ── added 2026-07-27 — the two questions the belt still could not answer ─────────────
    # `search_web_signals`: what the OUTSIDE world said. The scraped corpus was reachable
    # (search_kg takes `integrations`) but never actually reached — the model always had a
    # cheaper-looking discovery call to make — so external voice never entered the reasoning.
    # `derive_metrics`: what to MEASURE. The metric used to be a post-answer sidecar that,
    # measured, was abandoned on essentially every run; deriving it inside the run makes it a
    # property of the investigation instead of a race against a cap.
    # Both are ALSO kernel-run (the `check_coverage` precedent) so their coverage is guaranteed.
    "search_web_signals", "derive_metrics",
    "finish_investigation",
)
assert len(TOOL_NAMES) == 17, "the belt is 17 tools (11 original + 4 probe + 2 for web/metrics)"

_READ_RECORDS_CAP = 25          # token-discipline: max records materialised per read_records call
_SEARCH_SHOW_CAP = 40           # max candidates rendered in a search_kg/expand_graph result string
_NOVELTY_FLOOR = 0.15           # R5: below this new-id fraction, say so plainly
_JUDGE_NODES_CAP = int(os.environ.get("AGENTIC_JUDGE_NODES_CAP", "40"))   # task 3b: pre-rank+cap
                                                                          # a single judge_evidence call
_JUDGE_AUGMENT_FLOOR = int(os.environ.get("AGENTIC_JUDGE_AUGMENT_FLOOR", "25"))  # V2: below this
                                              # many requested node_ids, top up with the best
                                              # remaining candidates (ranked by ml cosine, I3)
                                              # rather than judging a tiny hand-picked set as-is
_TIMELINE_NODES_CAP = int(os.environ.get("AGENTIC_TIMELINE_NODES_CAP", "500"))    # security audit
                                              # finding 2: cap the EXPLICIT node_ids path the same
                                              # as the auto-derived pool a few lines below it — an
                                              # unbounded caller-supplied list did unbounded KG hydrate
_VERIFY_CLAIM_NODES_CAP = int(os.environ.get("AGENTIC_VERIFY_CLAIM_NODES_CAP", "40"))  # security
                                              # audit finding 2: verify_claim runs ONE NLI call per
                                              # node_id (entailment_scores) — same cost class as
                                              # judge_evidence, so it gets the same cap (_JUDGE_NODES_CAP)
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
        # Set the moment the locked synthesis kernel starts and cleared when it lands a result
        # (or gives up). The controller reads it to answer ONE question after the loop ends:
        # "is a real answer still being written right now?" — because a watchdog can abandon the
        # generator while the daemon thread behind it keeps running to a successful finish. Without
        # this the controller cannot tell "the kernel failed" from "the kernel is 3 seconds from
        # done", and shipping the fallback in the second case throws away the real answer.
        self.kernel_started_at = None     # float epoch | None
        self.kernel_attempts = 0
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


_DISCOVERY_TOOLS = ("search_kg", "read_records", "count_events", "describe_data", "timeline",
                    "expand_graph", "scope_topics")
_DISCOVERY_NUDGE_AT = int(os.environ.get("AGENTIC_DISCOVERY_NUDGE_AT", "12"))


def _progress_steer(ctx):
    """A steer, appended to a discovery tool's own result, when a run is gathering but not gating.

    MEASURED on a live run (2026-07-26): the agent made 34 discovery calls over 318s — 11
    count_events, 8 search_kg, 8 read_records, 7 describe_data — and never once called
    judge_evidence, so the kernel's rescue pass had to gate the evidence for it at the very end.
    Nothing was wrong with any individual call; the run simply never turned candidates into
    evidence, which is the only step that makes an answer citable.

    Why discovery wins by default: those tools are fast, always return something, and each result
    suggests an obvious next one. judge_evidence is slow and expensive, so at every single choice
    point the cheap tool looks better — and the run never converges. The system prompt already
    states that gating is required, but a rule read once at the start loses to a fresh incentive
    at every turn. This puts the reminder where the decision is actually made, once the run's own
    numbers show the pattern (plenty of candidates, no survivors), and phrases it as the next
    action rather than a prohibition.
    """
    try:
        hist = ctx.budget.get("history") or []
        disc = sum(1 for h in hist if h.get("tool") in _DISCOVERY_TOOLS)
        if disc < _DISCOVERY_NUDGE_AT or ctx.survivors:
            return ""
        cand = len(ctx.candidates or {})
        if cand < 5:
            return ""
        return (f"\n\nPROGRESS CHECK — {disc} discovery calls so far, {cand} candidate record(s) "
                f"found, and 0 of them gated as evidence yet. Candidates cannot be cited; only "
                f"judged survivors can. Pick your strongest 20-40 candidates and run "
                f"judge_evidence on them against your hypotheses now — then check_coverage will "
                f"tell you whether anything is still missing, and you can finish.")
    except Exception:                                             # noqa: BLE001 — never break a tool
        return ""


def _deadline_error():
    """None if there's runway; else an honest [TOOL ERROR] string (I8)."""
    try:
        llm_mod._check_deadline()
        return None
    except llm_mod.HaltError as e:
        return f"[TOOL ERROR] investigation wall-clock budget exceeded: {e}"
    except Exception as e:                                        # never let a stray error hide the halt
        return f"[TOOL ERROR] deadline check failed: {type(e).__name__}: {e}"


def _query_vec(ctx):
    """A3 (speed) — the investigation query's embedding, computed AT MOST ONCE per run and cached
    on `ctx.query_emb`. Several finish-time paths embedded `ctx.query` independently (the rescue
    block did it TWICE), and whenever `scope_topics` never set `query_emb` every one of them re-ran
    the ~100ms EmbeddingGemma forward pass. Deterministic and gate-NEUTRAL: this is the SAME vector
    each caller would otherwise compute (I3 — `score.score_nodes` still receives the identical
    embedding), just not recomputed. Only ever caches the vector for `ctx.query`, never a tool-arg
    search string (those genuinely embed different text)."""
    if ctx.query_emb is None:
        ctx.query_emb = embed_client.embed([ctx.query or ""])[0]
    return ctx.query_emb


# ── deterministic time-window filter parsing (search_kg / timeline / count_events
# `since`/`until`) — CLAUDE.md's own lesson, restated by tiers.py: never ask the model for a
# raw numeric knob (a 150-token hint overshot to 691, 3/3). A bounded regex vocabulary is
# reliable; a free-form "give me a day count" is not. Deterministic, no LLM, no I4 concern.
_TS_ISO_RX = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?")
_TS_REL_RX = re.compile(r"\b(?:last|past|previous)\s+(\d{1,4})\s+(day|week|month|year)s?\b", re.I)
_TS_AGO_RX = re.compile(r"\b(\d{1,4})\s+(day|week|month|year)s?\s+ago\b", re.I)
_TS_UNIT_DAYS = {"day": 1, "week": 7, "month": 30, "year": 365}


def _parse_when(raw):
    """`since`/`until` tool argument -> (datetime|None, error-string|None).

    Deterministic: an ISO date/datetime, OR one of a small closed set of relative phrases
    ('today', 'yesterday', 'last N days/weeks/months/years', 'N days ago'/'past N weeks').
    Anything outside that closed vocabulary is an honest [TOOL ERROR] — NEVER a silent
    no-op filter (a caller-typo'd time value must not be quietly ignored) and never a
    raw-number ask to the model.
    """
    s = str(raw or "").strip()
    if not s:
        return None, None
    low = s.lower()
    now = datetime.now(timezone.utc)
    if low == "today":
        return now.replace(hour=0, minute=0, second=0, microsecond=0), None
    if low == "yesterday":
        return (now - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0), None
    m = _TS_REL_RX.search(low) or _TS_AGO_RX.search(low)
    if m:
        days = int(m.group(1)) * _TS_UNIT_DAYS.get(m.group(2), 1)
        return now - timedelta(days=days), None
    if _TS_ISO_RX.match(s):
        try:
            iso = s.replace("Z", "+00:00")
            dt = datetime.fromisoformat(iso[:32] if "+" in iso[:32] else iso[:26])
            return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)), None
        except Exception:
            pass
    return None, (f"could not parse time value {s!r} — use an ISO date ('2025-09-01'), an ISO "
                  f"datetime, or a relative phrase ('last 90 days', '3 weeks ago', 'today', "
                  f"'yesterday')")


def _resolve_entities(ctx, text, k=5):
    """search_kg's `entity` filter: resolve free-text to real, GROUNDED entity node id(s) —
    a literal-label lexical match (bound-parameter SQL end to end, see `kgstore.lexical` —
    injection-safe), never a guess. An unresolved name returns [] and the caller states that
    plainly rather than silently no-op'ing the filter."""
    text = str(text or "").strip()
    if not text:
        return []
    try:
        hits = ctx.store.lexical([text], k=int(k), node_type="entity")
    except Exception:                                             # noqa: BLE001
        hits = []
    return [nid for nid, _score in hits]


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


def _build_ref_meta(ctx, pack):
    """A1 — per-ref PRESENTATION metadata for EVERY F#/E# citation ref in the evidence pack:
    the record's real integration + a short verbatim snippet, so `controller._linkify_citations`
    (a pure function on `result`, with NO KG access) can render the integration LOGO + a
    truncated snippet — the frontend's `<source> · <snippet>` citation contract
    (`markdown-text.tsx` CITE_SOURCE_RX) — instead of the regressed generic doc icon + bare
    number.

    Purely presentational and grounded: it only ever describes node_ids ALREADY in the closed
    citation vocabulary `build_evidence_pack` minted (`ref_to_id`) — nothing invented, no new
    retrieval, I10 preserved. The integration is read straight off the node (empty for an
    entity/topic, never a node_type — so the frontend degrades to a clean doc icon rather than a
    stray "entity ·" prefix); the snippet reuses the SAME verbatim quote/label/line the pack
    already resolved for each ref."""
    meta = {}
    pack = pack or {}
    facts_by_ref = {str(f.get("ref") or "").strip().upper(): f
                    for f in (pack.get("facts") or []) if isinstance(f, dict)}
    events_by_ref = {str(f.get("ref") or "").strip().upper(): f
                     for f in (pack.get("event_facts") or []) if isinstance(f, dict)}
    for raw_ref, nid in (pack.get("ref_to_id") or {}).items():
        ref = str(raw_ref or "").strip().upper()
        if not ref:
            continue
        integ = ""
        if nid:
            try:
                integ = str((ctx.kg.get(nid) or {}).get("integration") or "").strip()
            except Exception:                                     # noqa: BLE001
                integ = ""
        f = facts_by_ref.get(ref)
        ef = events_by_ref.get(ref)
        if f is not None:
            snippet = str(f.get("quote") or f.get("label") or "").strip()
        elif ef is not None:
            snippet = str(ef.get("line") or "").strip()
        else:
            snippet = ""
            if nid:
                try:
                    snippet = str(ctx.kg.label(nid) or "").strip()
                except Exception:                                 # noqa: BLE001
                    snippet = ""
        meta[ref] = {"integration": integ, "snippet": snippet}
    return meta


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
    # ── MEASURED BUG (2026-07-26): this used to be a flat 360s while `controller.py` grants the
    # SAME call `KERNEL_RESERVE_SEC` (= config.SYNTH_MIN_RUNWAY_SEC, 480s) of deadline and
    # `FINISH_STEP_MAX_SEC` (= 600s) of pull budget. So the INNER watchdog fired 240s BEFORE the
    # outer layer's own cap on the very operation that cap exists to protect. What the user saw:
    # the kernel got abandoned at 360s, the controller fell through to the
    # "Evidence gated, synthesis unavailable" fallback — and then the abandoned daemon thread
    # (see the tradeoff note above `_drive_with_watchdog`) RAN ON, finished successfully, set
    # `ctx.final_result`, and emitted its own "Investigation complete · medium-confidence answer
    # from 18 survivor(s)" card. Two contradictory cards, and the real answer thrown away in
    # favour of a code-composed one.
    #
    # A watchdog is for a WEDGED call. It must therefore sit ABOVE every budget the system
    # legitimately hands the same call, so it is derived from that same constant instead of
    # being an independent magic number that can silently drift below it.
    "finish_investigation": int(os.environ.get(
        "AGENTIC_FINISH_WATCHDOG_SEC", str(int(config.SYNTH_MIN_RUNWAY_SEC) + 180))),
    "investigation_plan": int(os.environ.get("AGENTIC_PLAN_WATCHDOG_SEC", "20")),
    # `derive_metrics` DERIVES ITS OWN WATCHDOG from the budgets it actually contains, for the
    # same reason `finish_investigation` above does. Its inner work is an event scan plus ONE
    # LLM naming call; at the DEFAULT 150s watchdog it would be structurally guaranteed to be
    # abandoned on a real workspace — which is exactly how the old post-answer sidecar managed to
    # burn its cap on every run and ship nothing. `_assert_metric_watchdog_nesting()` below turns
    # a future drift in either inner budget into an import-time complaint instead of a silent
    # nightly loss of the metric.
    "derive_metrics": int(os.environ.get("AGENTIC_METRICS_WATCHDOG_SEC", "0")) or None,
}
# Resolved after the helper is defined (a None above means "derive it").
_DEFAULT_TOOL_WATCHDOG_SEC = int(os.environ.get("AGENTIC_TOOL_WATCHDOG_SEC", "150"))


def _metric_tool_floor():
    """The smallest watchdog that can actually CONTAIN one metric-pool derivation.

    Inner budgets, each of which can be re-tuned independently by an operator:
      · the event scan            — READ_AGENTIC_METRIC_SCAN_MAX_SEC
      · one LLM naming/ranking call — METRIC_LLM_TIMEOUT
      · menu enumeration + compute + assembly overhead
    Any cap below their SUM cannot succeed, only fail slowly.
    """
    try:
        scan = float(os.environ.get("READ_AGENTIC_METRIC_SCAN_MAX_SEC", "12"))
    except (TypeError, ValueError):
        scan = 12.0
    try:
        pick = float(getattr(config, "METRIC_LLM_TIMEOUT", 30.0))
    except Exception:                                                 # noqa: BLE001
        pick = 30.0
    return int(scan + pick + 75.0)


def _assert_metric_watchdog_nesting():
    """Inner watchdog >= the work it contains. This codebase has shipped the inverse of this
    invariant five separate times (CLAUDE.md §0ba/§0bc), each failing SILENTLY by discarding
    finished work — so it is asserted rather than commented."""
    floor = _metric_tool_floor()
    got = _TOOL_WATCHDOG_SEC.get("derive_metrics")
    if got is None:
        _TOOL_WATCHDOG_SEC["derive_metrics"] = floor
        return floor
    if got < floor:
        print(f"[agentic] AGENTIC_METRICS_WATCHDOG_SEC={got} is BELOW the derived floor {floor}s "
              f"— raising it. A cap under its own inner budgets cannot succeed, only fail slowly.",
              flush=True)
        _TOOL_WATCHDOG_SEC["derive_metrics"] = floor
        return floor
    return got


_assert_metric_watchdog_nesting()
# describe_data is cheap and feels productive — the two properties that make a tool a good
# place to get stuck. After this many calls its result carries a steer back to retrieval.
_DESCRIBE_SOFT_CAP = int(os.environ.get("AGENTIC_DESCRIBE_SOFT_CAP", "3"))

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
    """Register all 17 tools, bound (via closure) to ONE `AgentCtx`. Call once per run."""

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
        # U1 — leading RUNNING card (same stage key) so the timeline animates instead of
        # popping in already-finished; this handler is near-instant so the running frame is
        # brief, but the contract (running strictly before done, same key) stays uniform
        # across all 11 tools.
        yield _stage(ctx, "investigation_plan", "Recording investigation plan", "split", "running",
                     cot=f"Recording a {len(steps)}-step plan.")
        ctx.plan = {"steps": steps, "rationale": rationale}
        yield _stage(ctx, "investigation_plan", "Investigation plan", "split", "done",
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
        # U1 — running card BEFORE the (possibly slow) scope call; every exit below this
        # point closes it with a "done" card on the SAME stage key, error or success, so
        # the timeline never leaves a spinner open.
        yield _stage(ctx, "scope_topics", "Scoping topics", "target", "running",
                     cot=f"Entering the graph through topics for '{query[:80]}' "
                         f"(breadth={tier_name or 'normal'}).")
        try:
            with _config_override(SCOPE_TOP_TOPICS=breadth["top_topics"],
                                   SCOPE_TOP_ANCHORS=breadth["top_anchors"],
                                   SCOPE_MIN_TOPIC_COSINE=breadth["topic_floor"]):
                sc = scope_mod.scope(ctx.kg, query)
        except llm_mod.HaltError as e:
            yield _stage(ctx, "scope_topics", "Scoping topics", "target", "done",
                         cot=f"[TOOL ERROR] {e}")
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "scope_topics", "Scoping topics", "target", "done",
                         cot=f"scope_topics failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "scope_topics", "Scoped topics", "target", "done", cot=cot, detail=detail)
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
        # ── ADAPTIVE FILTERS (Claude-Code-grep-grade) ────────────────────────────────────
        # `stream` is pushed SERVER-SIDE (kgstore.semantic's in-index filter / lexical's bound
        # SQL param) — same trust tier as node_type/integrations. `since`/`until`/`entity`/
        # `exclude` are POST-filters applied in Python after retrieval (see each block below
        # for why); every one of them is bound-parameter or pure-Python, never an f-string
        # into SQL (I9's injection lesson, kgstore.lexical's own fix note).
        streams = [str(x) for x in (args.get("stream") or []) if x] or None
        exclude_terms = [str(x).strip().lower() for x in (args.get("exclude") or []) if str(x).strip()]
        entity_text = str(args.get("entity") or "").strip()
        since_dt, since_err = _parse_when(args.get("since"))
        until_dt, until_err = _parse_when(args.get("until"))
        yield {"type": "step", "step": {"kind": "search", "title": "Searching knowledge graph",
                                        "detail": f"{mode} · breadth={tier_name or 'normal'}"}}
        if not query:
            yield ("__result__", "[TOOL ERROR] search_kg requires a query.")
            return
        if since_err or until_err:
            yield ("__result__", f"[TOOL ERROR] search_kg: {since_err or until_err}")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # U1 — running card BEFORE embedding/retrieval; both except branches below close it
        # with a "done" card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "search_kg", f"Searching KG ({mode})", "magnifying-glass", "running",
                     cot=f"{mode} search for '{query[:60]}' (breadth={tier_name or 'normal'}).")
        try:
            qvec = embed_client.embed([query])[0]
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "search_kg", f"Searched KG ({mode})", "magnifying-glass", "done",
                         cot=f"embedding failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] embedding failed: {type(e).__name__}: {e}")
            return
        k = breadth["top_k"]
        # `since`/`until`/`entity`/`exclude` narrow the pool AFTER retrieval — widen the
        # underlying pull so a strict post-filter doesn't starve the caller down to a
        # token-few results. `stream` needs no widening: it's a true server-side filter and
        # already returns up to k POST-filter results from kgstore itself.
        post_filters = bool(since_dt or until_dt or entity_text or exclude_terms)
        k_query = min(k * 3, 2000) if post_filters else k
        try:
            sem = (ctx.store.semantic(qvec, k=k_query, node_type=node_type, integrations=integrations,
                                      streams=streams)
                   if mode in ("semantic", "hybrid") else [])
            lex = (ctx.store.lexical(_TOKEN_RX.findall(query)[:6], k=k_query, node_type=node_type,
                                      integrations=integrations, streams=streams)
                   if mode in ("lexical", "hybrid") else [])
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "search_kg", f"Searched KG ({mode})", "magnifying-glass", "done",
                         cot=f"search_kg failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] search_kg failed: {type(e).__name__}: {e}")
            return
        fused = _rrf_fuse([sem, lex])[:k_query] if mode == "hybrid" else (sem if mode == "semantic" else lex)
        ids = [nid for nid, _ in fused]
        score_of = dict(fused)
        pre_filter_n = len(ids)
        narrow_notes = []

        # entity filter — GRAPH-grounded: resolve the text to a real entity node, then keep
        # only candidates that are that node or one of its MENTIONS/SHARED_ENTITY neighbours.
        # Never a text-LIKE guess on the candidate's own label.
        if entity_text:
            ent_ids = _resolve_entities(ctx, entity_text)
            if not ent_ids:
                narrow_notes.append(
                    f"entity filter: '{entity_text}' did not resolve to any known entity node "
                    f"in this KG — filter NOT applied, results are unfiltered by entity. Try "
                    f"search_kg(node_type='entity') first to find the real entity id/label.")
            else:
                before = len(ids)
                try:
                    adj = ctx.store.expand(ent_ids, edge_types=["MENTIONS", "SHARED_ENTITY"])
                except Exception:                                  # noqa: BLE001
                    adj = {}
                connected = set(ent_ids)
                for eid in ent_ids:
                    for nbr, _w in adj.get(eid, []):
                        connected.add(nbr)
                ids = [n for n in ids if n in connected]
                narrow_notes.append(
                    f"entity filter: '{entity_text}' -> {len(ent_ids)} entity node(s), "
                    f"{len(connected) - len(ent_ids)} MENTIONS/SHARED_ENTITY neighbour(s): "
                    f"{before} -> {len(ids)} candidate(s).")

        # since/until — event timestamps are DERIVED at query time from structured_fields, not
        # a stored column (CLAUDE.md P2), so this runs in PYTHON over the already-fetched
        # candidate set, never a SQL WHERE. Only signal nodes carry a derivable timestamp;
        # entity/topic nodes pass through unfiltered (they have no event time to check at
        # all) — stated explicitly so it never reads as "silently kept the wrong thing".
        if since_dt or until_dt:
            before = len(ids)
            try:
                ctx.kg.hydrate(ids, with_edges=False, with_facts=False)
            except Exception:                                     # noqa: BLE001
                pass
            kept, dropped_no_ts = [], 0
            for nid in ids:
                if ctx.kg.node_type(nid) != "signal":
                    kept.append(nid)
                    continue
                ts = ctx.kg.signal_timestamp(nid)
                if ts is None:
                    dropped_no_ts += 1
                    continue
                if since_dt and ts < since_dt:
                    continue
                if until_dt and ts > until_dt:
                    continue
                kept.append(nid)
            ids = kept
            window = ((since_dt.date().isoformat() if since_dt else "…") + ".."
                      + (until_dt.date().isoformat() if until_dt else "…"))
            no_ts_note = ""
            if dropped_no_ts:
                health = _join_health(ctx)
                no_ts_note = (f" ({dropped_no_ts} signal(s) had no derivable timestamp and were "
                              f"excluded" + (f" — {health['note']}" if health.get("healthy") is False
                                             else "") + ")")
            narrow_notes.append(f"time window {window}: {before} -> {len(ids)} candidate(s) "
                                f"(non-signal nodes pass through unfiltered){no_ts_note}.")

        # exclude — deterministic case-insensitive substring reject on the candidate's own
        # label. Pure Python, never reaches SQL.
        if exclude_terms:
            before = len(ids)
            try:
                rows_x = ctx.store.fetch_nodes(ids)
            except Exception:                                     # noqa: BLE001
                rows_x = [{} for _ in ids]
            kept = []
            for nid, row in zip(ids, rows_x):
                lab = str((row or {}).get("label") or "").lower()
                if any(t in lab for t in exclude_terms):
                    continue
                kept.append(nid)
            ids = kept
            narrow_notes.append(f"exclude {exclude_terms}: {before} -> {len(ids)} candidate(s).")

        ids = ids[:k]                     # re-cap to the requested breadth after filtering
        for nid in ids:
            ctx.candidates[nid] = {"source": mode, "score": float(score_of.get(nid, 0.0))}
        new_n, note = _novelty_note(ctx, ids)
        cap = min(len(ids), _SEARCH_SHOW_CAP)
        try:
            rows = ctx.store.fetch_nodes(ids[:cap])
        except Exception:
            rows = [{} for _ in ids[:cap]]
        lines = []
        for nid, row in zip(ids[:cap], rows):
            row = row or {}
            nt = row.get("node_type") or "?"
            integ = row.get("integration") or ""
            lab = str(row.get("label") or nid)[:110]
            lines.append(f"{nid} [{nt}{'/' + integ if integ else ''}] score={score_of.get(nid, 0.0):.3f} — {lab}")
        detail = {"mode": mode, "breadth": tier_name or "normal", "pre_filter": pre_filter_n,
                  "returned": len(ids), "shown": cap, "new_ids": new_n,
                  "filters": {"stream": streams, "entity": entity_text or None,
                              "since": args.get("since") or None, "until": args.get("until") or None,
                              "exclude": exclude_terms or None},
                  "narrowing": narrow_notes}
        cot = f"{mode} search for '{query[:60]}' returned {pre_filter_n} raw candidate(s)"
        cot += f", narrowed to {len(ids)} by filter(s)." if narrow_notes else "."
        if ids:
            cot += f" {new_n} new."
        yield _stage(ctx, "search_kg", f"Searched KG ({mode})", "magnifying-glass", "done", cot=cot, detail=detail)
        tip = ("\nTip: seed expand_graph with a few of the strongest id(s) above to reach "
               "records CONNECTED to them (via REFERENCES/SHARED_ENTITY/etc.) that this search "
               "alone can't surface." if ids else "")
        narrow_block = ("\nFilters applied:\n" + "\n".join(narrow_notes)) if narrow_notes else ""
        result = (f"{len(ids)} candidate(s) found ({mode}, breadth={tier_name or 'normal'}"
                  + (f", {pre_filter_n} before filters" if narrow_notes else "") + f"), showing top {cap}:\n"
                  + ("\n".join(lines) or "(none)"))
        yield ("__result__", (result + narrow_block + tip + note + _progress_steer(ctx))[:4500])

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
        # U1 — running card BEFORE the PPR pull; the except branch closes it with a "done"
        # card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "expand_graph", "Expanding graph", "share-nodes", "running",
                     cot=f"Running Personalized PageRank from {len(seeds)} seed(s) "
                         f"(depth={tier_name or '2'}).")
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
            yield _stage(ctx, "expand_graph", "Expanded graph", "share-nodes", "done",
                         cot=f"expand_graph failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "expand_graph", "Expanded graph", "share-nodes", "done",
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
        # U1 — running card BEFORE hydrating; the except branch closes it with a "done"
        # card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "read_records", "Reading records", "database", "running",
                     cot=f"Materialising {'full' if full else 'truncated'} text for "
                         f"{len(capped)} record(s).")
        try:
            ctx.kg.hydrate(capped, with_edges=True, with_facts=True)
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "read_records", "Read records", "database", "done",
                         cot=f"read_records failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "read_records", "Read records", "database", "done",
                    cot=f"Materialised {'full' if full else 'truncated'} text for "
                        f"{len(capped)} record(s).", detail=detail)
        yield ("__result__", ("\n\n".join(lines) + over_note + _progress_steer(ctx))[:8000])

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
        # U1 — this is one of the SLOWEST tools (one juror LLM call per judged node) and
        # exactly where the timeline looked frozen. Leading running card now, before the
        # ml-score/augmentation prep even starts.
        yield _stage(ctx, "judge_evidence", "Judging evidence", "gavel", "running",
                     cot=f"Preparing to judge {len(ids)} requested node(s) at "
                         f"strictness={tier_name or 'normal'}.")
        try:
            qvec = _query_vec(ctx)                                # A3: embed the query once, cache on ctx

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
            # U1 — MID-FLIGHT breathing update: the actual juror-call count is only known now
            # (post augmentation/cap), and the next call is the genuinely slow one (one LLM
            # vote-batch per node) — this is exactly the stretch that used to look frozen.
            yield _stage(ctx, "judge_evidence", "Judging evidence", "gavel", "running",
                         cot=f"Running {len(judge_ids)} juror LLM call(s) "
                             f"({strictness['votes']} vote(s) each) at "
                             f"strictness={tier_name or 'normal'} — this is the slow step.")
            jr = _judge_normalized(ctx.kg, judge_ids, ctx.query, hyps, votes=strictness["votes"])  # I2/I4
            with _config_override(JURY_SCORE_FLOOR=strictness["ml_floor"],
                                   JURY_CONSENSUS=strictness["consensus"]):
                reduced = reduce_mod.reduce(jr, ml_scores, ctx.kg, hyps)             # I1 — hard AND-gate
        except llm_mod.HaltError as e:
            yield _stage(ctx, "judge_evidence", "Judging evidence", "gavel", "done",
                         cot=f"[TOOL ERROR] {e}")
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "judge_evidence", "Judging evidence", "gavel", "done",
                         cot=f"judge_evidence failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "judge_evidence", "Judged evidence", "gavel", "done",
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
        ids_dropped = max(0, len(ids) - _TIMELINE_NODES_CAP)
        ids = ids[:_TIMELINE_NODES_CAP]
        integrations = [str(x).lower() for x in (args.get("integrations") or []) if x] or None
        bucket = str(args.get("bucket") or "day").strip().lower()
        if bucket not in ("day", "week", "month"):
            bucket = "day"
        since_dt, since_err = _parse_when(args.get("since"))
        until_dt, until_err = _parse_when(args.get("until"))
        if not ids:
            pool = [s["id"] for s in ctx.survivors]
            if ctx.scope:
                pool += list(ctx.scope.get("scope_signal_ids") or [])
            ids = list(dict.fromkeys(pool))[:_TIMELINE_NODES_CAP]
        cap_note = f" (+{ids_dropped} dropped, cap {_TIMELINE_NODES_CAP})" if ids_dropped else ""
        yield {"type": "step", "step": {"kind": "list", "title": "Building timeline",
                                        "detail": f"{len(ids)} node(s){cap_note} · bucket={bucket}"}}
        if not ids:
            yield ("__result__", "[TOOL ERROR] no node_ids given and no survivors/scope yet — "
                                 "call scope_topics or judge_evidence first, or pass node_ids.")
            return
        if since_err or until_err:
            yield ("__result__", f"[TOOL ERROR] timeline: {since_err or until_err}")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # U1 — running card BEFORE hydrating/bucketing; the except branch closes it with a
        # "done" card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "timeline", "Building timeline", "clock", "running",
                     cot=f"Ordering {len(ids)} node(s) by derived event time (bucket={bucket}).")
        try:
            ctx.kg.hydrate(ids, with_edges=False, with_facts=False)
            rows = legacy_tools.timeline(ctx.kg, ids, limit=500)
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "timeline", "Timeline", "clock", "done",
                         cot=f"timeline failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] timeline failed: {type(e).__name__}: {e}")
            return
        if integrations:
            rows = [r for r in rows if (r.get("integration") or "").lower() in integrations]
        # since/until — applied in Python over the already-derived `ts` on each row (the
        # timestamp itself is DERIVED at query time from structured_fields, never a stored
        # column — see kgstore/lazykg docstrings). Narrowing is always reported.
        time_note = ""
        if since_dt or until_dt:
            before_n = len(rows)
            rows = [r for r in rows if (not since_dt or r["ts"] >= since_dt)
                    and (not until_dt or r["ts"] <= until_dt)]
            window = ((since_dt.date().isoformat() if since_dt else "…") + ".."
                      + (until_dt.date().isoformat() if until_dt else "…"))
            time_note = f" [time window {window}: {before_n} -> {len(rows)} record(s)]"
        if not rows:
            # task 2 — honest degradation: "no timestamped signals" is misleading when the real
            # cause is a KG generation whose signal nodes don't join to signal_clean anymore.
            health = _join_health(ctx)
            note = (f" {health['note']}" if health.get("healthy") is False
                    else " No node among these has a derivable event timestamp.")
            yield _stage(ctx, "timeline", "Timeline", "clock", "done",
                        cot="No timestamped signals among the given nodes." + note + time_note,
                        detail={"rows": 0, "join_health": health,
                                "since": args.get("since") or None, "until": args.get("until") or None})
            yield ("__result__", "No timestamped signals found among the given node(s)."
                                 + note + time_note)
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
                  "join_health": health, "since": args.get("since") or None,
                  "until": args.get("until") or None, "node_ids_dropped": ids_dropped}
        yield _stage(ctx, "timeline", f"Built timeline ({bucket})", "clock", "done",
                    cot=(f"{len(rows)} timestamped record(s) across {len(ordered)} {bucket}-bucket(s)"
                         + (f"; spike(s) at {', '.join(spikes)}." if spikes else "; no clear spike.")
                         + f" {onset_line}." + health_note + time_note + cap_note),
                    detail=detail)
        result = (f"{len(rows)} timestamped record(s), {first['iso']} -> {last['iso']}. By {bucket}:\n"
                  + "\n".join(lines) + f"\n\nOnset: {onset_line}" + health_note + time_note + cap_note)
        yield ("__result__", result[:4000])

    # ── 8. count_events ──────────────────────────────────────────────────────────────────
    def _h_count_events(args, trace):
        _bump(ctx, "count_events")
        filters = dict(args.get("filters") or {})
        group_by = args.get("group_by")
        # `since`/`until` are convenience aliases for evidence_tools' own `time_from`/
        # `time_to` keys; either name accepts an ISO date/datetime OR a relative phrase
        # ('last 90 days') — normalized deterministically here via the SAME parser search_kg/
        # timeline use (never a raw number asked of the model). evidence_tools.compile_filters
        # only understands ISO/epoch (`_to_ts`), so a relative phrase is resolved to ISO here
        # before it ever reaches that module.
        for src, dst in (("since", "time_from"), ("until", "time_to")):
            if src in filters:
                val = filters.pop(src)
                filters.setdefault(dst, val)
        time_parse_err = None
        for key in ("time_from", "time_to"):
            if filters.get(key):
                dt, perr = _parse_when(filters[key])
                if perr:
                    time_parse_err = f"filters.{key}: {perr}"
                    break
                if dt is not None:
                    filters[key] = dt.isoformat()
        yield {"type": "step", "step": {"kind": "count", "title": "Counting events",
                                        "detail": (f"grouped by {group_by}" if group_by
                                                   else "exact count")}}
        if time_parse_err:
            yield ("__result__", f"[TOOL ERROR] count_events: {time_parse_err}")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # U1 — running card BEFORE the server-side count/breakdown; the except branch closes
        # it with a "done" card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "count_events", "Counting events", "calculator", "running",
                     cot=(f"Grouping by {group_by}…" if group_by else "Computing an exact count…"))
        try:
            out = evidence_tools.breakdown(filters, by=group_by) if group_by else evidence_tools.count(filters)
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "count_events", "Counted events", "calculator", "done",
                         cot=f"count_events failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "count_events", "Counted events", "calculator", "done", cot=cot, detail=detail)
        yield ("__result__", (result + _progress_steer(ctx))[:3000])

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

        # U1 — running card BEFORE resolving cache-hit vs. a fresh LLM call; every exit below
        # closes it with a "done" card on the SAME stage key.
        yield _stage(ctx, "hypothesize", "Forming hypotheses", "lightbulb", "running",
                     cot=f"Forming {lens} hypotheses for '{focus[:80]}'.")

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
                yield _stage(ctx, "hypothesize", "Forming hypotheses", "lightbulb", "done",
                             cot=f"[TOOL ERROR] {e}")
                yield ("__result__", f"[TOOL ERROR] {e}")
                return
            except Exception as e:                                    # noqa: BLE001
                yield _stage(ctx, "hypothesize", "Forming hypotheses", "lightbulb", "done",
                             cot=f"hypothesize failed: {type(e).__name__}: {e}")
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
        yield _stage(ctx, "hypothesize", stage_title, "lightbulb", "done", cot=cot, detail=detail)
        yield ("__result__", result_prefix + "\n".join(lines_show) + cause_block)

    # ── 10. verify_claim ─────────────────────────────────────────────────────────────────
    def _h_verify_claim(args, trace):
        _bump(ctx, "verify_claim")
        claim = str(args.get("claim") or "").strip()
        ids_raw = [str(s) for s in (args.get("node_ids") or []) if s]
        ids_dropped = max(0, len(ids_raw) - _VERIFY_CLAIM_NODES_CAP)
        ids = ids_raw[:_VERIFY_CLAIM_NODES_CAP]
        cap_note = f" (+{ids_dropped} dropped, cap {_VERIFY_CLAIM_NODES_CAP})" if ids_dropped else ""
        yield {"type": "step", "step": {"kind": "check", "title": "Verifying claim",
                                        "detail": f"against {len(ids)} node(s){cap_note}"}}
        if not claim or not ids:
            yield ("__result__", "[TOOL ERROR] verify_claim requires a claim and node_ids.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # U1 — running card BEFORE the NLI entailment pass; the except branch closes it with
        # a "done" card on the SAME stage key so no spinner is left open on error.
        yield _stage(ctx, "verify_claim", "Verifying claim", "ruler", "running",
                     cot=f"Checking entailment against {len(ids)} node(s){cap_note}.")
        try:
            ctx.kg.hydrate(ids, with_edges=False, with_facts=True)
            premises = [ctx.kg.node_text(nid, max_chars=1200) for nid in ids]
            scores = verifier.entailment_scores([(p, claim) for p in premises])   # I2 — code-side NLI
        except Exception as e:                                    # noqa: BLE001
            yield _stage(ctx, "verify_claim", "Verified claim", "ruler", "done",
                         cot=f"verify_claim failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] verify_claim failed: {type(e).__name__}: {e}")
            return
        ranked = sorted(zip(ids, premises, scores), key=lambda r: -r[2])
        best_id, best_premise, best_score = ranked[0]
        entailed = best_score >= config.ANSWER_NLI_ENTAIL_MIN
        lines = [f"{nid}: score={sc:.3f}" for nid, _p, sc in ranked[:10]]
        detail = {"claim": claim[:300], "best_id": best_id, "best_score": round(float(best_score), 3),
                  "entailed": bool(entailed), "threshold": config.ANSWER_NLI_ENTAIL_MIN,
                  "node_ids_dropped": ids_dropped}
        yield _stage(ctx, "verify_claim", "Verified claim", "ruler", "done",
                    cot=f"Best NLI entailment {best_score:.3f} from {best_id} "
                        f"({'>=' if entailed else '<'} the {config.ANSWER_NLI_ENTAIL_MIN} threshold)."
                        + cap_note,
                    detail=detail)
        result = (f'Claim: "{claim}"\n'
                  f'Best support: {best_id} score={best_score:.3f} '
                  f'({"ENTAILED" if entailed else "NOT entailed"} at threshold {config.ANSWER_NLI_ENTAIL_MIN})\n'
                  f'best_span: "{best_premise[:220]}"\nAll scores:\n' + "\n".join(lines) + cap_note)
        yield ("__result__", result[:3000])

    # ── 11. connect_records ──────────────────────────────────────────────────────────────
    def _h_connect_records(args, trace):
        _bump(ctx, "connect_records")
        a = str(args.get("from_id") or "").strip()
        b = str(args.get("to_id") or "").strip()
        edge_types = [str(e) for e in (args.get("edge_types") or []) if str(e).strip()] or None
        max_hops = args.get("max_hops")
        try:
            max_hops = int(max_hops) if max_hops else None
        except Exception:                                          # noqa: BLE001
            max_hops = None
        yield {"type": "step", "step": {"kind": "graph", "title": "Connecting records",
                                        "detail": f"{a[:8]}… ↔ {b[:8]}…"}}
        if not a or not b:
            yield ("__result__", "[TOOL ERROR] connect_records requires from_id and to_id.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        yield _stage(ctx, "connect_records", "Connecting records", "share-nodes", "running",
                     cot="Searching the real edges from both ends for the shortest grounded link.")
        try:
            res = probe.connect(ctx.store, ctx.kg, a, b, max_hops=max_hops, edge_types=edge_types)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "connect_records", "Connected records", "share-nodes", "done",
                         cot=f"connect_records failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] connect_records failed: {type(e).__name__}: {e}")
            return
        if not res.get("found"):
            yield _stage(ctx, "connect_records", "No path found", "share-nodes", "done",
                         cot=res.get("note", ""),
                         detail={"found": False, "touched": res.get("touched")})
            yield ("__result__", "NOT CONNECTED. " + res.get("note", ""))
            return
        hops = res.get("hops") or []
        for h in hops:                            # every node on a real path is a real candidate
            for side in ("from", "to"):
                nid = h.get(side)
                if nid:
                    ctx.candidates.setdefault(nid, {"source": "connect_records", "score": 0.0})
                    ctx._seen_ids.add(nid)
        lines = [f"{h.get('from_label','')[:60]}\n  --[{h.get('edge') or '?'}]--> "
                 f"{h.get('to_label','')[:60]}   ({h.get('to')})"
                 + (f'\n     evidence: "{str(h.get("evidence_span"))[:160]}"'
                    if h.get("evidence_span") else "")
                 for h in hops]
        edges_used = [h.get("edge") for h in hops if h.get("edge")]
        yield _stage(ctx, "connect_records", "Connected records", "share-nodes", "done",
                     cot=f"Found a {res.get('length')}-hop grounded path "
                         f"({' → '.join(edges_used) or 'edges'}).",
                     detail={"found": True, "length": res.get("length"),
                             "edge_types": edges_used, "touched": res.get("touched")})
        yield ("__result__", (f"CONNECTED in {res.get('length')} hop(s) via real edges:\n"
                              + "\n".join(lines)
                              + "\n\nEach --[EDGE]--> is a grounded relationship in the graph, not "
                                "an inference. A path is not by itself a causal claim.")[:4000])

    # ── 12. check_coverage ───────────────────────────────────────────────────────────────
    def _h_check_coverage(args, trace):
        _bump(ctx, "check_coverage")
        focus = str(args.get("focus") or ctx.query or "").strip()
        yield {"type": "step", "step": {"kind": "funnel", "title": "Checking coverage",
                                        "detail": "estimating whether anything relevant is missing"}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        yield _stage(ctx, "check_coverage", "Checking coverage", "compass-expand", "running",
                     cot="Running three independent retrievers and comparing what each one "
                         "catches — the overlap is what makes a recall estimate possible.")
        held = list(dict.fromkeys([s["id"] for s in ctx.survivors] + list(ctx.candidates)))
        anchors = [s["id"] for s in ctx.survivors][:24] or held[:24]
        try:
            qvec = _query_vec(ctx)
            res = probe.coverage(ctx.store, ctx.kg, focus, qvec, held, anchor_ids=anchors)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "check_coverage", "Checked coverage", "compass-expand", "done",
                         cot=f"check_coverage failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] check_coverage failed: {type(e).__name__}: {e}")
            return
        # anything the probe surfaced that the run does not hold becomes a real candidate, so the
        # model can act on the recommendation without re-searching for the same ids
        for nid in (res.get("new_relevant_ids") or []) + (res.get("boundary_relevant_ids") or []):
            ctx.candidates.setdefault(nid, {"source": "check_coverage", "score": 0.0})
            ctx._seen_ids.add(nid)
        verdict = res.get("verdict", "unknown")
        parts = [f"COVERAGE: {verdict.upper()}",
                 f"holding {res.get('held', 0)} retrieved record(s); "
                 f"{res.get('held_relevant', 0)} of them score as relevant "
                 f"(floor {res.get('floor')})"]
        if res.get("estimated_relevant_total") is not None:
            parts.append(f"estimated relevant population ≈ {res['estimated_relevant_total']:.0f} "
                         f"→ estimated recall ≈ {res.get('estimated_recall')}")
        if res.get("nets"):
            parts.append("independent retrievers (relevant hits each): "
                         + ", ".join(f"{k}={v}" for k, v in res["nets"].items()))
        if res.get("new_relevant_ids"):
            parts.append("NOT YET RETRIEVED (relevant, ready to read/judge): "
                         + ", ".join(res["new_relevant_ids"][:12]))
        if res.get("boundary_relevant_ids"):
            parts.append("RELEVANT NEIGHBOURS just outside your evidence (expand_graph reaches "
                         "them): " + ", ".join(res["boundary_relevant_ids"][:12]))
        for r in (res.get("reasons") or []):
            parts.append("· " + r)
        parts.append(res.get("recommendation", ""))
        parts.append("METHOD: " + str(res.get("method")) + ". ASSUMPTION: " + str(res.get("assumption")))
        yield _stage(ctx, "check_coverage", "Checked coverage", "compass-expand", "done",
                     cot=(f"Coverage {verdict}: "
                          + ("; ".join(res.get("reasons") or []) or "retrieval looks saturated.")),
                     detail={"verdict": verdict, "held": res.get("held"),
                             "held_relevant": res.get("held_relevant"),
                             "estimated_recall": res.get("estimated_recall"),
                             "estimated_relevant_total": res.get("estimated_relevant_total"),
                             "new_relevant": res.get("new_relevant_found"),
                             "boundary_relevant": res.get("boundary_relevant"),
                             "nets": res.get("nets")})
        yield ("__result__", "\n".join(p for p in parts if p)[:4000])

    # ── 13. describe_data ────────────────────────────────────────────────────────────────
    def _h_describe_data(args, trace):
        _bump(ctx, "describe_data")
        integ = str(args.get("integration") or "").strip() or None
        strm = str(args.get("stream") or "").strip() or None
        # ANTI-FLAIL (MEASURED on the first live run with this tool, 2026-07-26): the model walked
        # `describe_data` across integrations one at a time — 7 calls in 45s, each with DIFFERENT
        # args, so neither the identical-repeat guard nor the ABAB cycle detector fired. Schema
        # discovery is cheap and feels productive, which is exactly what makes it a good place to
        # get stuck: reading a 19th field list never gets you closer to an answer. The steer lives
        # in the RESULT rather than in a refusal — a tool that teaches when it has served its
        # purpose beats one that just says no (and beats another paragraph in the system prompt,
        # which the model reads once and this reminds it of at the moment it matters).
        _seen = [h for h in ctx.budget.get("history", []) if h.get("tool") == "describe_data"]
        _steer = ""
        if len(_seen) > _DESCRIBE_SOFT_CAP:
            _steer = (f"\n\nYou have now described {len(_seen)} data sources. That is enough schema "
                      f"to filter on — more field lists will not move the investigation forward. "
                      f"Go find the actual records now (scope_topics / search_kg), and come back "
                      f"to describe_data only when a specific count_events filter needs a key you "
                      f"do not have.")
        yield {"type": "step", "step": {"kind": "search", "title": "Describing the data",
                                        "detail": (integ or "all integrations")
                                                  + (f"/{strm}" if strm else "")}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # PROGRESSIVE DISCLOSURE (measured): the full per-field sample costs 127s cold across
        # every stream, but 2s for ONE integration. With no integration named the model is
        # orienting ("what data is even here?"), which a single GROUP BY answers in
        # milliseconds — so that is what it gets, plus the pointer to ask again for detail.
        if not integ:
            yield _stage(ctx, "describe_data", "Describing the data", "database", "running",
                         cot="Listing which integrations and streams carry records.")
            try:
                ov = probe.data_overview()
            except Exception as e:                                 # noqa: BLE001
                yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                             cot=f"describe_data failed: {type(e).__name__}: {e}")
                yield ("__result__", f"[TOOL ERROR] describe_data failed: {type(e).__name__}: {e}")
                return
            if ov.get("error"):
                yield ("__result__", f"[TOOL ERROR] describe_data: {ov['error']}")
                return
            rows = ov.get("integrations") or []
            body = "\n".join(
                f"{r['integration']}  ({r['records']} record(s)) — streams: "
                + ", ".join(f"{s['stream']}:{s['records']}" for s in r["streams"][:8])
                + (f" (+{len(r['streams']) - 8} more)" if len(r["streams"]) > 8 else "")
                for r in rows)
            yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                         cot=f"{ov.get('total_integrations')} integration(s), "
                             f"{ov.get('total_records')} record(s) in this workspace.",
                         detail={"integrations": ov.get("total_integrations"),
                                 "records": ov.get("total_records")})
            yield ("__result__", (f"WHAT DATA EXISTS — {ov.get('total_integrations')} "
                                  f"integration(s), {ov.get('total_records')} record(s):\n"
                                  + body
                                  + "\n\nCall describe_data again with an `integration` (e.g. "
                                    "'stripe') to see that source's real field keys and sample "
                                    "values — those are what count_events can filter on."
                                  + _steer)[:6000])
            return
        yield _stage(ctx, "describe_data", "Describing the data", "database", "running",
                     cot="Reading the real structured-field keys from a live sample of records.")
        try:
            res = probe.field_schema(integration=integ, stream=strm)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                         cot=f"describe_data failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] describe_data failed: {type(e).__name__}: {e}")
            return
        if res.get("error"):
            yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                         cot=f"field index unavailable: {res['error']}")
            yield ("__result__", f"[TOOL ERROR] describe_data: {res['error']}")
            return
        rows = res.get("streams") or []
        if not rows:
            yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                         cot="no matching (integration, stream) found.")
            yield ("__result__", "No records found for that integration/stream. Call "
                                 "describe_data with no arguments to see everything available.")
            return
        blocks = []
        for r in rows:
            hdr = f"### {r['integration']}/{r['stream']}  ({r.get('row_count')} record(s), " \
                  f"{r.get('field_count')} field(s))"
            dims = []
            for lbl, key in (("outcome", "outcome_keys"), ("time", "time_keys"),
                             ("actor", "actor_keys"), ("version", "version_keys")):
                if r.get(key):
                    dims.append(f"{lbl}: {', '.join(r[key])}")
            fields = "\n".join(f"  {f['key']} = " + " | ".join(f["samples"])
                               for f in (r.get("fields") or []))
            blocks.append(hdr + (("\n  [" + "; ".join(dims) + "]") if dims else "") + "\n" + fields)
        tail = (f"\n\n[{res.get('truncated_streams')} more stream(s) not shown — pass "
                f"`integration` to narrow]" if res.get("truncated_streams") else "")
        yield _stage(ctx, "describe_data", "Described the data", "database", "done",
                     cot=f"{len(rows)} stream(s) described with their real field keys and sample "
                         f"values.",
                     detail={"streams": len(rows), "truncated": res.get("truncated_streams")})
        yield ("__result__", ("These are the REAL field keys, sampled from live records — use them "
                              "verbatim in count_events(filters.pairs).\n\n"
                              + "\n\n".join(blocks) + tail + _steer)[:6000])

    # ── 14. contrast_groups ──────────────────────────────────────────────────────────────
    def _h_contrast_groups(args, trace):
        _bump(ctx, "contrast_groups")
        a_ids = [str(s) for s in (args.get("group_a") or []) if s]
        b_ids = [str(s) for s in (args.get("group_b") or []) if s]
        yield {"type": "step", "step": {"kind": "count", "title": "Contrasting groups",
                                        "detail": f"{len(a_ids)} vs {len(b_ids)} record(s)"}}
        if not a_ids or not b_ids:
            yield ("__result__", "[TOOL ERROR] contrast_groups requires two non-empty id groups.")
            return
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        yield _stage(ctx, "contrast_groups", "Contrasting groups", "scale-balanced", "running",
                     cot=f"Comparing what {len(a_ids)} and {len(b_ids)} record(s) connect to.")
        try:
            res = probe.contrast(ctx.kg, a_ids, b_ids)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "contrast_groups", "Contrasted groups", "scale-balanced", "done",
                         cot=f"contrast_groups failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] contrast_groups failed: {type(e).__name__}: {e}")
            return
        if res.get("error"):
            yield ("__result__", f"[TOOL ERROR] {res['error']}")
            return

        def _fmt(rows, label):
            if not rows:
                return f"{label}: (none)"
            return f"{label}:\n" + "\n".join(
                f"  {r['label'][:56]} [{r.get('entity_type') or r.get('type')}] "
                f"— in A {r['in_a']}/{res['group_a_size']} ({r['a_rate']}), "
                f"in B {r['in_b']}/{res['group_b_size']} ({r['b_rate']})  ({r['id']})"
                for r in rows)

        for grp in ("shared", "only_in_a", "only_in_b"):
            for r in (res.get(grp) or []):
                ctx.candidates.setdefault(r["id"], {"source": "contrast_groups", "score": 0.0})
                ctx._seen_ids.add(r["id"])
        body = "\n\n".join([
            _fmt(res.get("only_in_a"), "ONLY group A connects to (what may set A apart)"),
            _fmt(res.get("only_in_b"), "ONLY group B connects to"),
            _fmt(res.get("shared"), "SHARED by both (common ground, so it does NOT explain a "
                                    "difference)"),
        ])
        yield _stage(ctx, "contrast_groups", "Contrasted groups", "scale-balanced", "done",
                     cot=f"{len(res.get('only_in_a') or [])} trait(s) unique to A, "
                         f"{len(res.get('only_in_b') or [])} unique to B, "
                         f"{len(res.get('shared') or [])} shared.",
                     detail={"group_a": res.get("group_a_size"), "group_b": res.get("group_b_size"),
                             "only_a": len(res.get("only_in_a") or []),
                             "only_b": len(res.get("only_in_b") or []),
                             "shared": len(res.get("shared") or [])})
        yield ("__result__", (body + "\n\nThese are real graph connections (MENTIONS / "
                              "SHARED_ENTITY / topic edges), counted — not inferred from text. A "
                              "trait present in A and absent in B is a lead, not a proven cause."
                              )[:4500])

    # ── 15. search_web_signals ───────────────────────────────────────────────────────────
    def _h_search_web_signals(args, trace):
        _bump(ctx, "search_web_signals")
        q = (args.get("query") or ctx.query or "").strip()
        top_k = args.get("top_k")
        yield {"type": "step", "step": {"kind": "search", "title": "Scanning web signals",
                                        "detail": q[:70]}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        yield _stage(ctx, "search_web_signals", "Scanning web signals", "globe", "running",
                     cot="Reading what the outside world said about this, from the scraped "
                         "pages already in the graph.")
        try:
            qv = None
            try:                       # ranking aid only — its absence changes ORDER, not membership
                qv = embed_client.embed_one(q) if q else None
            except Exception:                                      # noqa: BLE001
                qv = None
            res = probe.web_signals(kgstore.get_store(), ctx.kg, q, query_vec=qv, top_k=top_k)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "search_web_signals", "Scanned web signals", "globe", "done",
                         cot=f"search_web_signals failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] search_web_signals failed: {type(e).__name__}: {e}")
            return
        if res.get("error"):
            yield ("__result__", f"[TOOL ERROR] {res['error']}")
            return
        if not res.get("present"):
            # An honest "there is none" — NOT an error. A workspace with no scraped corpus is a
            # normal state, and saying so plainly stops the model inventing external context.
            yield _stage(ctx, "search_web_signals", "No web signals", "globe", "done",
                         cot="This workspace has no scraped web data.")
            yield ("__result__", "No web_scrape signals exist in this workspace. There is no "
                                 "external/customer voice to read here — do not infer any.")
            return
        # Register them as real candidates so they can be judged and cited like any other signal.
        for s in (res.get("signals") or []):
            ctx.candidates.setdefault(s["node_id"], {"source": "search_web_signals",
                                                     "score": float(s.get("score") or 0.0)})
            ctx._seen_ids.add(s["node_id"])
        # Remember them for the finish kernel's union (see `_h_finish_investigation`) — a tool that
        # only printed prose would look useful and change nothing downstream.
        try:
            ctx.web_signal_ids = sorted({s["node_id"] for s in (res.get("signals") or [])}
                                        | set(getattr(ctx, "web_signal_ids", None) or []))
        except Exception:                                          # noqa: BLE001
            pass
        doms = ", ".join(f"{d['host']} ({d['count']})" for d in (res.get("domains") or [])[:6])
        lines = "\n".join(f"  [{s['score']}] {s['domain'] or '?'} — {s['text'][:150]}  ({s['node_id']})"
                          for s in (res.get("signals") or [])[:40])
        yield _stage(ctx, "search_web_signals", "Scanned web signals", "globe", "done",
                     cot=f"{res['returned']} of {res['total']} scraped signal(s), "
                         f"ranked by {res.get('ranked_by')}.",
                     detail={"total": res.get("total"), "returned": res.get("returned"),
                             "domains": len(res.get("domains") or [])})
        yield ("__result__", (
            f"WEB SIGNALS (integration='web_scrape') — {res['returned']} of {res['total']} "
            f"scraped signals, ranked by {res.get('ranked_by')}"
            f"{' (MORE EXIST — this is the top slice)' if res.get('capped') else ''}.\n"
            f"Top domains: {doms or '(none)'}\n{lines}\n\n"
            "These are ordinary KG signals that happen to come from the public web. Treat them "
            "exactly like any other signal — judge them, cite them by node id. They are EXTERNAL "
            "voice (what customers/users said publicly), not your own telemetry, so they can "
            "corroborate or contradict an internal finding but never replace it."
        )[:4500])

    # ── 16. derive_metrics ───────────────────────────────────────────────────────────────
    def _h_derive_metrics(args, trace):
        _bump(ctx, "derive_metrics")
        yield {"type": "step", "step": {"kind": "count", "title": "Deriving metrics",
                                        "detail": "what to measure for this problem"}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        yield _stage(ctx, "derive_metrics", "Deriving metrics", "gauge", "running",
                     cot="Enumerating the grounded event menu and building measurable candidates.")
        try:
            from . import metrics_kernel
            pool = metrics_kernel.derive_pool(ctx)
        except Exception as e:                                     # noqa: BLE001
            yield _stage(ctx, "derive_metrics", "Derived metrics", "gauge", "done",
                         cot=f"derive_metrics failed: {type(e).__name__}: {e}")
            yield ("__result__", f"[TOOL ERROR] derive_metrics failed: {type(e).__name__}: {e}")
            return
        cands = (pool or {}).get("candidates") or []
        ext = (pool or {}).get("external_candidates") or []
        if not cands and not ext:
            yield _stage(ctx, "derive_metrics", "No measurable metric", "gauge", "done",
                         cot=(pool or {}).get("reason") or "no grounded event menu")
            yield ("__result__",
                   "No measurable metric could be derived: " +
                   ((pool or {}).get("reason") or "this workspace has no classifiable event "
                                                  "telemetry for this question") +
                   ". Say so plainly rather than proposing a metric the data cannot support.")
            return
        ctx.metric_pool = pool          # rides into the result via the finish kernel
        body = "\n".join(
            f"  [{c['candidate_id']}] {c.get('metric', {}).get('metric_name') or c['spec'].get('name')} "
            f"= {c.get('metric', {}).get('value_display') or '—'}  "
            f"({c['facets'].get('integration')}, n={c['facets'].get('sample_size')})"
            for c in cands[:12])
        ebody = "\n".join(f"  [{c['candidate_id']}] {c.get('metric', {}).get('metric_name')} "
                          f"= {c.get('metric', {}).get('value_display') or '—'}" for c in ext[:4])
        yield _stage(ctx, "derive_metrics", "Derived metrics", "gauge", "done",
                     cot=f"{len(cands)} internal + {len(ext)} external candidate metric(s).",
                     detail={"candidates": len(cands), "external": len(ext)})
        yield ("__result__", (
            f"MEASURABLE METRICS for this problem ({len(cands)} internal, {len(ext)} external).\n"
            f"Every one is built from event values the graph actually contains — none is invented, "
            f"and each carries the exact filter that reproduces its number.\n{body}\n"
            + (f"EXTERNAL (web-scraped voice):\n{ebody}\n" if ebody else "")
            + "\nThese are FROZEN with the investigation and become the initiative's tracked "
              "metrics. Reference them when you describe impact; do not invent a different one."
        )[:4500])

    # ── 17. finish_investigation ─────────────────────────────────────────────────────────
    def _h_finish_investigation(args, trace):
        _bump(ctx, "finish_investigation")
        # in-flight marker (see AgentCtx.kernel_started_at) — set before ANY work so a watchdog
        # abandonment at any point still leaves the controller able to see that a kernel is running
        ctx.kernel_started_at = time.time()
        ctx.kernel_attempts += 1
        root_cause_hint = str(args.get("root_cause") or "").strip()
        confidence_reason = str(args.get("confidence_reason") or "").strip()
        citations_raw = [str(c).strip() for c in (args.get("citations") or []) if str(c).strip()]
        yield {"type": "step", "step": {"kind": "sparkle", "title": "Finishing investigation",
                                        "detail": "running the locked synthesis kernel"}}
        err = _deadline_error()
        if err:
            yield ("__result__", err)
            return
        # U1 — leading running card. This is the OTHER slowest tool (bound -> investigate ->
        # debate -> synthesize, tens of seconds in one blocking span) and, together with
        # judge_evidence, exactly where the timeline looked dead. Every exit below (no-data,
        # kernel error, success) closes this SAME "finish_investigation" stage key with a
        # "done" card.
        yield _stage(ctx, "finish_investigation", "Finishing investigation", "file-pen", "running",
                     cot="Checking accumulated survivors and closing the citation vocabulary "
                         "before running the locked synthesis kernel.")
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
                qvec = _query_vec(ctx)                            # A3: embed the query once, cache on ctx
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
                    qvec = _query_vec(ctx)                        # A3: embed the query once, cache on ctx
                    ml_scores_all = score_mod.score_nodes(ctx.query, qvec, all_ids, ctx.kg)   # I3
                except Exception as e:                             # noqa: BLE001
                    print(f"[agentic] auto-judge pre-rank failed: {type(e).__name__}: {e}", flush=True)
                    ml_scores_all = {}
                pool = sorted(all_ids, key=lambda n: -float(ml_scores_all.get(n, 0.0)))[:cap]
                yield {"type": "step", "step": {"kind": "count", "title": "Auto-judging evidence",
                                                "detail": f"agent never gated — ranked {len(all_ids)} "
                                                          f"candidate(s) by ml-score, judging the "
                                                          f"best {len(pool)} before any no-data verdict"}}
                # U1 — the agent never called judge_evidence itself, so this is the FIRST time
                # that stage key appears this run: a running card, same as the standalone tool,
                # so the (slow, one-LLM-call-per-node) rescue judgment animates too.
                yield _stage(ctx, "judge_evidence", "Auto-judging evidence", "gavel", "running",
                             cot=f"The agent finished without gating — running a deterministic "
                                 f"rescue judgment over the best {len(pool)} of {len(all_ids)} "
                                 f"candidate(s) before any no-data verdict.")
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
                    yield _stage(ctx, "judge_evidence", "Auto-judged evidence", "gavel", "done",
                                 cot="halted mid-rescue — falling through to the honest exits.")
                    # fall through to the honest exits
                except Exception as e:                     # noqa: BLE001
                    print(f"[agentic] auto-judge failed: {type(e).__name__}: {e}", flush=True)
                    yield _stage(ctx, "judge_evidence", "Auto-judged evidence", "gavel", "done",
                                 cot=f"auto-judge failed: {type(e).__name__}: {e} — falling "
                                     f"through to the honest exits.")

        if not ctx.survivors:
            # I7 — NO-DATA EXIT: never fabricate an answer from zero grounded survivors.
            result = {
                "route": "agentic", "query": ctx.query,
                "answer": "I have no grounded evidence for this question.",
                "root_cause": None, "confidence": "low", "causal_status": "no_data",
                "evidence_chain": [], "ref_to_id": {}, "ruled_out": [], "counter_evidence": [],
                "missing_data": "No node survived the evidence gate (judge_evidence found 0 survivors).",
                "hypotheses": ctx.hypotheses, "primary": None, "timeline": [],
                "stats": {"survivors": 0, "tool_calls": ctx.budget.get("calls", 0)}, "case_file": None,
                "sub_questions": [], "topics": (ctx.scope or {}).get("topics", []),
                "grounding": {"checked": 0, "entailed": 0, "pass_rate": None},
                "plan": ctx.plan, "temporal_necessity": None,
            }
            ctx.final_result = result
            yield _stage(ctx, "finish_investigation", "No grounded evidence", "file-pen", "done",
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

        # U1 — MID-FLIGHT breathing update: the next span (bound -> investigate -> debate ->
        # synthesize) is ONE long blocking call chain with no yields in between — the single
        # biggest stretch of apparent silence in the whole investigation.
        yield _stage(ctx, "finish_investigation", "Finishing investigation", "file-pen", "running",
                     cot=f"Running the locked synthesis kernel (bound -> investigate -> debate -> "
                         f"synthesize) over {len(ctx.survivors)} survivor(s) — this is the "
                         f"slowest step and can take tens of seconds.")
        # EXTERNAL WEB SIGNAL — "what people are saying online". Initialised BEFORE the try so the
        # error paths below can never NameError on it.
        #
        # THIS WAS ENTIRELY MISSING FROM THE V3 INVESTIGATOR (fixed 2026-07-26), which is the
        # shipped default (`server.py INVESTIGATOR_V3=1`). The pre-investigation scrape wizard
        # crawled the web, the rows were ingested into the workspace KG, the server set
        # READ_EXTERNAL_DATA=1 — and NOTHING in brain/read/agentic/ ever read any of it. Only the
        # LEGACY investigate_all.py consumed it, so `investigation-run-ext` and `investigation-run`
        # produced byte-identical runs and `result["external_signals"]` never existed. The scrape
        # was real; the investigation just never looked at it.
        #
        # DEFAULT-ON (the product requirement): EVERY investigation also reads the LAST scrape
        # already sitting in the KG, so previously-collected external evidence keeps paying off run
        # after run. A run launched WITH a fresh scrape (READ_EXTERNAL_DATA=1) widens to the whole
        # scraped corpus instead of just the newest crawl — AND skips the relevance gate, because a
        # crawl commissioned for this very question is on-topic by construction. The default path is
        # gated: `summary_line` goes verbatim into the R10 prompt, so an unrelated crawl's chatter
        # would become something the cited answer can reach for.
        _ext = {}
        try:
            from .. import external_signals as _ext_mod
            _ext_all = os.environ.get("READ_EXTERNAL_DATA") == "1"
            _sid = None if _ext_all else (_ext_mod.latest_scrape_id() or None)
            if _ext_all or _sid:
                # focus terms come from the run's OWN hypotheses (`_themes` groups the external
                # voices under them) — grounded in this investigation, never invented.
                _focus = [str(h.get("text") or h.get("statement") or "")
                          for h in (ctx.hypotheses or []) if isinstance(h, dict)]
                # A run launched WITH its own scrape is relevant by construction. The DEFAULT path
                # reads whatever the LAST scrape happened to collect, so it must earn its place —
                # otherwise an unrelated crawl's chatter reaches the cited answer.
                _ext = _ext_mod.external_scan(ctx.query, focus_terms=[t for t in _focus if t],
                                              scrape_id=_sid, require_relevance=not _ext_all)
            # KERNEL-RUN WEB SCAN — the `check_coverage` precedent, for the same measured reason:
            # `search_web_signals` is reachable but the model reliably does not reach for it, so
            # external voice was a property of the model's mood rather than of the run. Its ids are
            # UNIONed into `_node_ids` because that list is the ONLY channel by which a scraped
            # signal reaches the initiative's clustering substrate — a web tool whose finds do not
            # land there would look useful and change nothing.
            try:
                _web = probe.web_signals(ctx.store, ctx.kg, ctx.query, query_vec=_query_vec(ctx))
                _wids = [s["node_id"] for s in (_web.get("signals") or []) if s.get("node_id")]
                _wids += list(getattr(ctx, "web_signal_ids", None) or [])
                # RELEVANCE-GATED, exactly like `external_scan` above — and this gate is
                # load-bearing, not defensive. `_node_ids` is the ONLY channel by which a scraped
                # signal reaches the initiative's clustering substrate, so an ungated union injects
                # whatever the LAST crawl happened to collect into an unrelated ticket. Measured on
                # the live KG: a WHOOP wrist-sensor crawl against "why are checkouts dropping" —
                # `external_scan` correctly answered `skipped=off_topic`, and this block then
                # overrode it with `present=True` and the raw ids. It was harmless only while the
                # scan was silently returning nothing (the `_LazyMap` bug in probe.web_signals);
                # fixing that scan is what made this hole reachable, so it is closed in the same
                # change. Row-level, so a MIXED crawl still contributes exactly its on-topic rows.
                if _wids and not _ext_all:
                    try:
                        _keep = {str(r.get("signal_id") or r.get("node_id"))
                                 for r in _ext_mod.relevant_rows(
                                     _ext_mod._fetch_rows(_sid), ctx.query,
                                     [t for t in _focus if t])}
                        _dropped = [w for w in _wids if w not in _keep]
                        _wids = [w for w in _wids if w in _keep]
                        if _dropped:
                            print(f"[agentic] kernel web scan dropped {len(_dropped)} off-topic "
                                  f"scraped row(s) for this query", flush=True)
                    except Exception as _re:                      # noqa: BLE001
                        # FAIL CLOSED. An unusable gate must not become an open door into the
                        # initiative's evidence — the whole point of the check.
                        print(f"[agentic] web-signal relevance gate unavailable "
                              f"({type(_re).__name__}) — admitting nothing", flush=True)
                        _wids = []
                if _wids:
                    _prev = list((_ext or {}).get("_node_ids") or [])
                    _ext = dict(_ext or {})
                    _ext["_node_ids"] = sorted(set(_prev) | set(_wids))
                    _ext.setdefault("present", True)
                    # `total` describes what was ADMITTED, not what the crawl happens to hold — it
                    # is rendered to the PM and fed to R10, so the corpus size would overstate the
                    # evidence actually in play.
                    _ext["total"] = max(int(_ext.get("total") or 0), len(_ext["_node_ids"]))
                    _ext["kernel_web_scan"] = {"returned": _web.get("returned"),
                                               "corpus_total": _web.get("total"),
                                               "admitted": len(_wids),
                                               "ranked_by": _web.get("ranked_by")}
            except Exception as _we:                              # noqa: BLE001
                print(f"[agentic] kernel web-signal scan skipped: {type(_we).__name__}: {_we}",
                      flush=True)
        except Exception as _ee:                                  # noqa: BLE001 — additive, never fatal
            print(f"[agentic] external-signal scan skipped: {type(_ee).__name__}: {_ee}", flush=True)

        try:
            _ensure_edge_endpoint_aliases(ctx.kg)   # see docstring — a separate real bug, fixed here
            bnd = bound_mod.bound(ctx.kg, ctx.survivors)
            reduced_like = {"survivors": ctx.survivors, "hyp_tally": _tally_survivors(ctx.survivors, hyps),
                            "suggest_next": [], "stats": {"survivors": len(ctx.survivors)}}
            # P4 RESILIENCE — see the module-level note above `_KERNEL_SYNTH_MIN_TOKENS`: R8/R9's
            # own small max_tokens (config.R8_MAX_TOKENS / 800) are reliably starved to 0 content by
            # the product-wide forced-max Fireworks reasoning pin; scoping reasoning OFF for just
            # these two calls (measured reliable at that same small budget) is what makes them
            # actually run instead of silently falling back to a thin tally/no-review degrade.
            # (R8's budget was raised 900 → 2200 when hypotheses gained their ordered `mechanism` —
            # with reasoning off it is ALL content, so it must fit the bigger JSON or the array is
            # truncated and the run degrades to tally-derived hypotheses.)
            with _reasoning_override(_KERNEL_R8R9_EFFORT):
                # `event_scan=` WAS MISSING. Without it `build_evidence_pack` skips the whole E-ref
                # block, so TELEMETRY EVIDENCE rendered "(no telemetry scanned)" on EVERY run of the
                # SHIPPED investigator (INVESTIGATOR_V3 defaults on) and R8 reasoned from documents
                # alone — while the scan had already been computed and stashed on ctx. That is a
                # large part of why hypotheses leaned on old tickets: the quantified event counts
                # that would date and size the problem were never in front of the model.
                r8 = investigate_mod.investigate(ctx.kg, ctx.query, [], reduced_like, bnd,
                                                 event_scan=getattr(ctx, "event_scan", None))   # I5
                # Fold the external voice into the SAME evidence pack R10 already renders (
                # `synthesize.py` reads `pack['external_summary']`), so the cited answer can speak
                # to what people say online without a single prompt change.
                if _ext.get("present") and _ext.get("total"):
                    try:
                        _sum = _ext_mod.summary_line(_ext)
                        if _sum:
                            r8.setdefault("evidence_pack", {})["external_summary"] = _sum
                    except Exception:                             # noqa: BLE001
                        pass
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
            ctx.kernel_started_at = None      # genuinely done trying — stop the controller waiting
            yield _stage(ctx, "finish_investigation", "Finishing investigation", "file-pen", "done",
                         cot=f"[TOOL ERROR] {e}")
            yield ("__result__", f"[TOOL ERROR] {e}")
            return
        except Exception as e:                                    # noqa: BLE001
            ctx.kernel_started_at = None      # genuinely done trying — stop the controller waiting
            yield _stage(ctx, "finish_investigation", "Finishing investigation", "file-pen", "done",
                         cot=f"finish_investigation kernel failed: {type(e).__name__}: {e}")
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
            # "what people are saying online" — the scraped external corpus, scanned above. Rides
            # into the case file + the initiative (ExternalSignals.js renders it); `{}` when the
            # workspace has no scraped data, which is honest rather than empty-but-present.
            "external_signals": _ext,
            "timeline": r8["evidence_pack"].get("timeline"),
            # D2 — the COMPLETE, closed-vocabulary F#/E# -> node_id map for this run (built once
            # by `investigate.build_evidence_pack`). `evidence_chain` above only carries the
            # WINNING hypothesis's own cited path (see `synthesize._primary_evidence_chain`), so a
            # narrative citation supporting a different (or no) hypothesis had no map entry and
            # rendered as a dead, unlinked "([1])" beside real "([4](kg://node/...))" links. This
            # is still I10-safe: every id in it is one `build_evidence_pack` already resolved from
            # a real survivor/telemetry-sample node — nothing invented, nothing widened.
            "ref_to_id": dict(r8["evidence_pack"].get("ref_to_id") or {}),
            # the COMPLETE per-ref fact map (ref → node_id + integration/stream + verbatim quote) — lets
            # the Validate evidence drawer resolve EVERY hypothesis's evidence to a real node (full record),
            # not just the primary chain's. Grounded — same nodes ref_to_id already resolved, I10-safe.
            "facts": list(r8["evidence_pack"].get("facts") or []),
            # `graph_chains` is computed by detective.py onto the evidence pack and was never
            # copied out, so the report's causal block was permanently empty while the data sat
            # one dict away. Copying it costs nothing and is the same grounded material.
            "graph_chains": list(r8["evidence_pack"].get("graph_chains") or []),
            # A1 — per-ref integration + short snippet so controller._linkify_citations can render
            # the integration LOGO + a truncated snippet chip (see `_build_ref_meta`). Grounded in
            # the SAME nodes ref_to_id resolved — nothing invented, I10 preserved.
            "ref_meta": _build_ref_meta(ctx, r8.get("evidence_pack") or {}),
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
        # COVERAGE RECEIPT — computed AFTER `ctx.final_result` is published, deliberately.
        # An earlier draft of this block sat BETWEEN the result being assembled and it being
        # published, which would have re-created the exact bug this file was just fixed for:
        # a watchdog firing during a ~8s coverage call would abandon the generator with the
        # finished answer still unpublished, and the controller would ship the fallback.
        # Publishing first makes the answer safe no matter how long anything after it takes;
        # `result` is the same dict object, so the receipt still lands on what ships.
        #
        # WHY THE KERNEL COMPUTES IT AT ALL: `check_coverage` exists so a run can answer "did I miss
        # anything?" with an estimate instead of a shrug — but measured across two live runs, the
        # model never chose to call it. Discovery tools always look more productive at the moment of
        # choice, so a capability the agent has to remember to use is one that mostly does not
        # happen. Computing it here makes the receipt structural. Cheap (~8s, deterministic, no LLM)
        # and any failure is swallowed — `coverage` is simply absent from the result.
        try:
            _cov = probe.coverage(
                ctx.store, ctx.kg, ctx.query, _query_vec(ctx),
                list(dict.fromkeys([s["id"] for s in ctx.survivors] + list(ctx.candidates))),
                anchor_ids=[s["id"] for s in ctx.survivors][:24])
            result["coverage"] = {k: _cov.get(k) for k in
                                  ("verdict", "held", "held_relevant", "estimated_relevant_total",
                                   "estimated_recall", "new_relevant_found", "boundary_relevant",
                                   "nets", "reasons", "method", "assumption")}
        except Exception as e:                                    # noqa: BLE001 — additive, never fatal
            print(f"[agentic] coverage receipt failed (non-fatal): {type(e).__name__}: {e}", flush=True)

        # ── METRIC POOL — same publish-then-compute placement, same reasoning as coverage above.
        # It was previously a post-answer daemon thread in controller.py that, measured, was
        # abandoned on essentially every run: its cap could not contain a menu enumeration plus an
        # LLM pick, so `tracking_metric` never reached the result and NOTHING was ever locked into
        # Measure. Computed here it is bounded by this tool's own derived watchdog and lands on the
        # SAME dict that ships. `ctx.metric_pool` is reused when the model already called
        # `derive_metrics` itself, so a curious agent never pays for it twice.
        try:
            pool = getattr(ctx, "metric_pool", None)
            if pool is None:
                from . import metrics_kernel as _mk
                pool = _mk.derive_pool(ctx)
                ctx.metric_pool = pool
            if pool:
                result["metric_pool"] = pool
        except Exception as e:                                    # noqa: BLE001 — additive, never fatal
            print(f"[agentic] metric pool failed (non-fatal): {type(e).__name__}: {e}", flush=True)

        # ── EVENT SCAN — `events` was read by 14 call sites in the initiative builder and emitted
        # by NONE of the agentic exit paths, so every chat-created initiative silently derived
        # zero events, zero impact and an empty source-outcome overlay. The scan already ran (the
        # metric pool needs it); this simply stops throwing its result away.
        try:
            _es = (getattr(ctx, "event_scan", None) or {})
            if _es:
                result["events"] = _es
                _ids = [str(r.get("id")) for r in (_es.get("scope_records") or [])
                        if isinstance(r, dict) and r.get("id")]
                if _ids:
                    # The measured-event scope, so "Events measured" can deep-link to exactly
                    # these records instead of depending on a per-thread cache the initiative
                    # builder can no longer find.
                    result["event_signal_ids"] = list(dict.fromkeys(_ids))[:5000]
        except Exception as e:                                    # noqa: BLE001
            print(f"[agentic] event scan attach failed (non-fatal): {type(e).__name__}: {e}",
                  flush=True)

        detail = {"confidence": synth.get("confidence"), "causal_status": synth.get("causal_status"),
                  "survivors": len(ctx.survivors)}
        yield _stage(ctx, "finish_investigation", "Investigation complete", "file-pen", "done",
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
                     "Returns ranked candidate ids + labels, and flags when a call is "
                     "returning mostly already-seen results (widen differently instead of "
                     "repeating it). Adaptive filters — combine freely, like grep flags: "
                     "`node_type`/`integrations`/`stream` narrow WHERE to look; `since`/"
                     "`until` narrow WHEN (an ISO date, e.g. '2025-09-01', or a relative "
                     "phrase like 'last 90 days'/'3 weeks ago'/'today'/'yesterday' — timestamps "
                     "are derived at query time, so this filter runs after retrieval and only "
                     "ever narrows signal records, not entity/topic nodes); `entity` narrows "
                     "to records CONNECTED to a named resolved entity via the graph (MENTIONS/"
                     "SHARED_ENTITY — not a text guess); `exclude` drops candidates whose "
                     "label contains any of the given terms. Every filter call reports exactly "
                     "how many candidates it narrowed away and why — use this like a "
                     "Claude-Code grep: 'what changed in the 2 weeks before the spike' = "
                     "search_kg(since='last 14 days', ...)."),
        parameters={"type": "object",
                    "properties": {
                        "query": {"type": "string"},
                        "mode": {"type": "string", "enum": ["semantic", "lexical", "hybrid"]},
                        "breadth": _breadth_enum,
                        "node_type": {"type": "string", "enum": ["signal", "entity", "topic", "any"]},
                        "integrations": {"type": "array", "items": {"type": "string"},
                                         "description": "restrict to these integrations (e.g. "
                                                        "['jira','github'])"},
                        "stream": {"type": "array", "items": {"type": "string"},
                                  "description": "restrict to these (integration,stream) leaf "
                                                 "names, e.g. ['issues','charges'] — server-side "
                                                 "filter"},
                        "since": {"type": "string",
                                 "description": "only records at/after this time — ISO date "
                                                "('2025-09-01') or a relative phrase ('last 90 "
                                                "days', '3 weeks ago', 'today', 'yesterday')"},
                        "until": {"type": "string",
                                 "description": "only records at/before this time — same "
                                                "format as `since`"},
                        "entity": {"type": "string",
                                  "description": "restrict to records connected (MENTIONS/"
                                                 "SHARED_ENTITY) to this resolved entity's "
                                                 "label — a graph-grounded filter, not a text "
                                                 "match"},
                        "exclude": {"type": "array", "items": {"type": "string"},
                                   "description": "drop candidates whose label contains any of "
                                                  "these terms (case-insensitive)"},
                    },
                    "required": ["query", "mode", "breadth"]},
        handler=_watchdogged("search_kg", _h_search_kg))

    registry.register(
        "expand_graph",
        description=("Exact Personalized PageRank over the REAL graph edges — finds records "
                     "CONNECTED to your seeds that keyword/semantic search alone CANNOT reach "
                     "(e.g. the deploy that references a ticket id, or the ticket sharing an "
                     "entity/version with your seed). USE THIS after you have 3-10 good seed "
                     "ids from search_kg or scope_topics' anchors, to follow the evidence "
                     "trail outward before judging — do not stop at one search_kg call if the "
                     "graph can reach further. `depth` controls how far the spread travels. "
                     "The REAL edge-type vocabulary (pass a subset in `edge_types` to follow "
                     "only that kind of connection, strongest trust first): REFERENCES (text "
                     "literally names another record — commit/ticket id), SHARED_ENTITY (both "
                     "resolve to the same entity — a version/service/promo-code), MENTIONS "
                     "(a record names a resolved entity), HAS_TOPIC / SUBTOPIC_OF / "
                     "ENTITY_TOPIC (the topic layer), SIMILAR_TO (embedding cosine — weak, "
                     "ranks not asserts), TEMPORAL_NEAR (co-occurred in time — weak), and "
                     "REL_<predicate> for extracted relation triples (e.g. REL_CAUSES, "
                     "REL_FIXES, REL_AFFECTS, REL_PART_OF — pass the literal 'REL_' prefix "
                     "with no suffix to match ANY of them). Omit `edge_types` to follow all of "
                     "them (the default, exact-PPR path)."),
        parameters={"type": "object",
                    "properties": {
                        "seed_ids": {"type": "array", "items": {"type": "string"}},
                        "depth": _depth_enum,
                        "edge_types": {"type": "array", "items": {"type": "string"},
                                      "description": "optional edge-type filter, e.g. "
                                                     "['REFERENCES','SHARED_ENTITY'] or "
                                                     "['REL_'] for any relation-triple edge"},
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
                     "node_ids is omitted. `since`/`until` narrow to a window BEFORE bucketing "
                     "(applied in Python over the already-derived timestamps — an ISO date or "
                     "a relative phrase, same format as search_kg) — e.g. 'what changed in the "
                     "2 weeks before the spike': call timeline once unfiltered to find the "
                     "onset date, then again with until=<that date> and since='14 days ago' "
                     "relative to it."),
        parameters={"type": "object",
                    "properties": {
                        "node_ids": {"type": "array", "items": {"type": "string"}},
                        "integrations": {"type": "array", "items": {"type": "string"}},
                        "bucket": {"type": "string", "enum": ["day", "week", "month"]},
                        "since": {"type": "string",
                                 "description": "only records at/after this time — ISO date "
                                                "or a relative phrase ('last 90 days', "
                                                "'3 weeks ago', 'today', 'yesterday')"},
                        "until": {"type": "string",
                                 "description": "only records at/before this time — same "
                                                "format as `since`"},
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
                                   "description": "the accepted keys, ALL optional, combine "
                                                  "freely: integrations:[..] (exact "
                                                  "integration names) · streams:[..] (exact "
                                                  "stream/leaf names) · pairs:{field: value|"
                                                  "[values]} (an exact structured-field match, "
                                                  "e.g. {\"status\": \"failed\"}) · text:str "
                                                  "(substring over the record text) · "
                                                  "ids:[signal_id,..] · time_from/time_to (or "
                                                  "the aliases since/until) — an ISO date/"
                                                  "datetime OR a relative phrase like 'last 90 "
                                                  "days'/'3 weeks ago'/'today'/'yesterday', "
                                                  "parsed deterministically."},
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
        "connect_records",
        description=("Find the shortest REAL edge path between two records — 'how are these two "
                     "actually related?'. Bidirectional search over grounded edges only "
                     "(REFERENCES / SHARED_ENTITY / MENTIONS / topic / REL_*), returning each hop "
                     "with its edge type and evidence span. Use it to build a causal chain out of "
                     "real links instead of asserting one, and to test a suspected link before you "
                     "lean on it. 'Not connected' is a genuine, useful answer — it means the graph "
                     "does not support the link you were about to draw."),
        parameters={"type": "object",
                    "properties": {
                        "from_id": {"type": "string"},
                        "to_id": {"type": "string"},
                        "max_hops": {"type": "integer",
                                    "description": "search depth (default 5)"},
                        "edge_types": {"type": "array", "items": {"type": "string"},
                                      "description": "restrict to these edge types, e.g. "
                                                     "['REFERENCES','SHARED_ENTITY']"},
                    },
                    "required": ["from_id", "to_id"]},
        handler=_watchdogged("connect_records", _h_connect_records))

    registry.register(
        "check_coverage",
        description=("Ask 'have I missed anything?' and get a real answer instead of a guess. "
                     "Runs three INDEPENDENT retrievers over the graph (meaning / literal text / "
                     "graph structure), compares what each one catches, and estimates from their "
                     "overlap how much of the relevant evidence you are actually holding — plus "
                     "the specific ids you have NOT retrieved yet. Cheap and deterministic (no "
                     "LLM). Worth calling once before you conclude: if it says coverage is thin it "
                     "hands you exactly what to go read next; if it says saturated, further "
                     "searching is unlikely to change your answer."),
        parameters={"type": "object",
                    "properties": {"focus": {"type": "string",
                                            "description": "what to assess coverage FOR — "
                                                           "defaults to the original question"}},
                    "required": []},
        handler=_watchdogged("check_coverage", _h_check_coverage))

    registry.register(
        "describe_data",
        description=("Find out what data this workspace actually has. With NO arguments it is "
                     "instant and lists every integration and stream with its record count — the "
                     "fastest way to orient before searching. With an `integration` it returns "
                     "that source's REAL structured-field keys and sample values, which is what "
                     "count_events(filters.pairs) needs: call it first instead of guessing a "
                     "field name and getting zero back."),
        parameters={"type": "object",
                    "properties": {
                        "integration": {"type": "string",
                                       "description": "e.g. 'stripe' — omit to see everything"},
                        "stream": {"type": "string",
                                  "description": "e.g. 'charges' — the leaf within an integration"},
                    },
                    "required": []},
        handler=_watchdogged("describe_data", _h_describe_data))

    registry.register(
        "contrast_groups",
        description=("Compare two sets of records and report what each group connects to that the "
                     "other does not — the cheap structural answer to 'what do the failing ones "
                     "have that the working ones don't?'. Counted from real graph edges, never "
                     "inferred from text. A trait concentrated in one group is a strong lead worth "
                     "judging; a trait shared by both cannot explain the difference."),
        parameters={"type": "object",
                    "properties": {
                        "group_a": {"type": "array", "items": {"type": "string"},
                                   "description": "node ids — e.g. the failing/affected records"},
                        "group_b": {"type": "array", "items": {"type": "string"},
                                   "description": "node ids — e.g. the comparable working records"},
                    },
                    "required": ["group_a", "group_b"]},
        handler=_watchdogged("contrast_groups", _h_contrast_groups))

    registry.register(
        "search_web_signals",
        description=("What the OUTSIDE WORLD said about this question — scraped public pages "
                     "(reviews, forums, social) that live in the graph as ordinary signals with "
                     "integration='web_scrape'. Use it to find EXTERNAL corroboration or "
                     "contradiction for an internal finding: customers describing the symptom in "
                     "their own words. Returns real node ids you can judge and cite like any "
                     "other record. Says so plainly when the workspace has no scraped data — in "
                     "which case do not infer any external voice."),
        parameters={"type": "object",
                    "properties": {
                        "query": {"type": "string",
                                  "description": "what to look for; defaults to the investigation "
                                                 "question"},
                        "top_k": {"type": "integer",
                                  "description": "how many to return (default 60)"},
                    },
                    "required": []},
        handler=_watchdogged("search_web_signals", _h_search_web_signals))

    registry.register(
        "derive_metrics",
        description=("What can actually be MEASURED for this problem. Enumerates the real, "
                     "grounded event menu and builds concrete metric candidates from it — each "
                     "with a formula, a computed value and the exact filter that reproduces it. "
                     "Nothing is invented: a metric can only be built from event values the graph "
                     "contains. These become the initiative's tracked metrics, so call it once you "
                     "know what the problem IS and reference its numbers when describing impact."),
        parameters={"type": "object", "properties": {}, "required": []},
        handler=_watchdogged("derive_metrics", _h_derive_metrics))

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
