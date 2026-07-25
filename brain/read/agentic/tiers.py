"""tiers.py — the discrete-tier -> numeric-knob mapping. THE ONLY place numbers live for
the agentic investigator's tool belt (`brain/read/agentic/tools.py`).

WHY DISCRETE TIERS, NOT RAW NUMBERS (R2, research law)
--------------------------------------------------------
Production adaptive-RAG systems expose DISCRETE SEMANTIC TIERS to the controlling LLM,
never raw continuous knobs. This codebase independently confirmed the failure mode: a
150-token numeric reasoning hint overshot to 691 tokens, 3/3 (CLAUDE.md §0av). An LLM asked
for a number produces an unreliable one; an LLM asked to pick "narrow / normal / wide /
exhaustive" reliably picks one of four labels. So `tools.py` NEVER exposes a raw retrieval
knob (top_k, alpha, ml_floor, ...) as a tool parameter — every breadth/strictness/depth
argument is one of the enum strings below, and `resolve()` is the ONE function that turns a
tier into concrete numbers.

WHY THE "normal" TIER MATCHES THE LEGACY PIPELINE
--------------------------------------------------
Every "normal" value is derived from `brain/config.py`'s own default constant (imported,
never re-guessed), so an agent that always picks "normal" reproduces the tested legacy
read-path's behaviour exactly — the tiers are a CONTROLLABLE WIDENING/NARROWING around a
known-good baseline, not a parallel set of invented numbers.

HOW A TIER ACTUALLY TAKES EFFECT (read this before editing `tools.py`)
------------------------------------------------------------------------
Several legacy stages (`scope.py`, `reduce.py`) read their retrieval/gate knobs directly off
the `brain.config` MODULE at call time — they are not function parameters. `tools.py`
therefore takes effect by temporarily overriding the relevant `config.*` attributes for the
duration of one legacy-stage call (see `tools.py::_config_override`), using the numbers this
module resolves, then restoring the originals. This module is deliberately unaware of that
mechanism — it only ever hands back plain numbers; `tools.py` owns how they get applied.

THE SAFETY CLAMP (I1 / I3 — non-negotiable)
--------------------------------------------
STRICTNESS may loosen the deterministic ml-score floor and the jury consensus requirement
(more candidates get admitted to the jury / survive it), but BOTH are hard-clamped so
neither can ever reach zero or vanish — "lenient" widens what SURVIVES, it can never widen
it to "everything" and it can never touch the code-side grounding lock (jury._grounded,
untouched — see jury.py). There is no "off" tier and no parameter that unsets a leg of the
reduce.py AND-gate; the gate's *structure* (ml>=floor AND consensus>=need AND span_grounded)
is never modified by anything in this file or in `tools.py` — only the two numeric
thresholds move, and only within the clamped range below.
"""
import os

from ... import config

# ── absolute safety floors — no tier, no matter how "lenient", may cross these (I1/I3) ──
# A floor/consensus of 0 would silently DISABLE that leg of reduce.py's AND-gate (every
# node would trivially pass it). These are the non-zero minimums that make that impossible.
_ABS_MIN_ML_FLOOR = float(os.environ.get("AGENTIC_ABS_MIN_ML_FLOOR", "0.30"))
_ABS_MIN_CONSENSUS = float(os.environ.get("AGENTIC_ABS_MIN_CONSENSUS", "0.50"))
# Not part of the jury AND-gate (this only governs which topics scope_topics ENTERS), but
# clamped for the same reason: a 0 floor would "enter" every topic in the KG.
_ABS_MIN_TOPIC_COSINE = float(os.environ.get("AGENTIC_ABS_MIN_TOPIC_COSINE", "0.15"))


def _clamp(v, lo, hi):
    return max(lo, min(hi, float(v)))


# ── BREADTH — how wide retrieval casts its net ──────────────────────────────────────────
# Consumed by: scope_topics (top_topics/top_anchors/topic_floor), search_kg (top_k),
# expand_graph indirectly widens its own pool via search_kg results feeding seed_ids.
#   top_k        candidate pool size per search_kg call (semantic/lexical/hybrid)
#   top_topics   how many topics/umbrellas scope_topics enters (config.SCOPE_TOP_TOPICS)
#   top_anchors  seed entities/signals per (sub-)question (config.SCOPE_TOP_ANCHORS)
#   topic_floor  minimum cosine for a topic to be "entered" (config.SCOPE_MIN_TOPIC_COSINE);
#                widening breadth LOWERS this floor (more topics qualify), clamped so it
#                can never reach 0 (that would enter every topic in the KG unconditionally)
BREADTH = {
    "narrow": {
        "top_k": 60,
        "top_topics": max(1, config.SCOPE_TOP_TOPICS - 1),
        "top_anchors": max(3, config.SCOPE_TOP_ANCHORS // 2),
        "ppr_top_n": 80,
        "topic_floor": _clamp(config.SCOPE_MIN_TOPIC_COSINE + 0.10, _ABS_MIN_TOPIC_COSINE, 0.95),
        "cost": "~1 fast retrieval call, sub-second — use for a tightly pre-scoped follow-up",
    },
    "normal": {
        "top_k": 200,
        "top_topics": config.SCOPE_TOP_TOPICS,
        "top_anchors": config.SCOPE_TOP_ANCHORS,
        "ppr_top_n": 200,
        "topic_floor": _clamp(config.SCOPE_MIN_TOPIC_COSINE, _ABS_MIN_TOPIC_COSINE, 0.95),
        "cost": "the default — reproduces the tested legacy investigation pipeline exactly",
    },
    "wide": {
        "top_k": 400,
        "top_topics": config.SCOPE_TOP_TOPICS + 2,
        "top_anchors": config.SCOPE_TOP_ANCHORS * 2,
        "ppr_top_n": 400,
        "topic_floor": _clamp(config.SCOPE_MIN_TOPIC_COSINE - 0.05, _ABS_MIN_TOPIC_COSINE, 0.95),
        "cost": "~2x the candidate pool to score/judge — use when 'normal' found too little",
    },
    "exhaustive": {
        "top_k": 800,
        "top_topics": config.SCOPE_TOP_TOPICS + 4,
        "top_anchors": config.SCOPE_TOP_ANCHORS * 3,
        "ppr_top_n": 800,
        "topic_floor": _clamp(config.SCOPE_MIN_TOPIC_COSINE - 0.10, _ABS_MIN_TOPIC_COSINE, 0.95),
        "cost": "~4x the candidate pool — expensive; judge_evidence on this many nodes takes "
                "minutes (one juror LLM call per node). Only widen this far when 'wide' "
                "genuinely surfaced no new evidence (see the R5 novelty guard in tools.py).",
    },
}

# ── STRICTNESS — the jury gate (judge_evidence). NEVER disables a leg of the AND-gate. ──
# Consumed by: judge_evidence, via a TEMPORARY override of config.JURY_SCORE_FLOOR /
# config.JURY_CONSENSUS around the reduce.reduce() call (see tools.py::_config_override).
#   ml_floor    the deterministic cosine floor a node's ml_score must clear
#   consensus   the fraction of jurors that must agree (relevant AND grounded)
#   votes       jurors per node — R6 (Apple, arXiv:2605.29800): 3 same-family votes behave
#               like ~2 effective votes, so this NEVER auto-increases with strictness; a
#               single deterministic ML gate + 1 vote beats 3 correlated votes. Fan-out on
#               disagreement is a call-time decision for the caller, not a tier knob.
STRICTNESS = {
    "strict": {
        "ml_floor": _clamp(config.JURY_SCORE_FLOOR + 0.10, _ABS_MIN_ML_FLOOR, 0.95),
        "consensus": _clamp(config.JURY_CONSENSUS + 0.10, _ABS_MIN_CONSENSUS, 1.0),
        "votes": config.JURY_VOTES,
        "cost": "fewer, higher-precision survivors — use before a final/high-stakes answer",
    },
    "normal": {
        "ml_floor": _clamp(config.JURY_SCORE_FLOOR, _ABS_MIN_ML_FLOOR, 0.95),
        "consensus": _clamp(config.JURY_CONSENSUS, _ABS_MIN_CONSENSUS, 1.0),
        "votes": config.JURY_VOTES,
        "cost": "the default gate — reproduces the legacy pipeline (1 juror LLM call/node)",
    },
    "lenient": {
        # The clamp is the whole point: this can move TOWARD the absolute floor, never below it.
        "ml_floor": _clamp(config.JURY_SCORE_FLOOR - 0.10, _ABS_MIN_ML_FLOOR, 0.95),
        "consensus": _clamp(config.JURY_CONSENSUS - 0.15, _ABS_MIN_CONSENSUS, 1.0),
        "votes": config.JURY_VOTES,
        "cost": "lets more survivors through — use ONLY when 'normal' returned 0 survivors "
                "and you need to see what's near the gate (I7's honest no-data exit still "
                "applies if even THIS finds nothing)",
    },
}

# ── DEPTH — graph expansion radius (expand_graph -> KGStore.ppr / local_ppr). ───────────
#   alpha  PPR restart probability — HIGHER alpha = shallower/more local spread (mass decays
#          fast from the seeds); LOWER alpha = deeper spread (mass travels further per hop).
#   top_n  nodes kept after ranking by PPR mass
DEPTH = {
    "1": {"alpha": 0.30, "top_n": 80,
          "cost": "shallow, ~1-hop-ish spread — fast, ~15-25ms"},
    "2": {"alpha": 0.15, "top_n": 200,
          "cost": "the default PPR radius (config.KGSTORE_PPR_ALPHA) — ~15-50ms"},
    "3": {"alpha": 0.07, "top_n": 400,
          "cost": "wide spread, pulls in more distant/weaker-trust nodes and increases "
                  "Steiner-bridge noise downstream — ~30-90ms, use sparingly"},
}

_TABLES = {"breadth": BREADTH, "strictness": STRICTNESS, "depth": DEPTH}
_DEFAULT_TIER = {"breadth": "normal", "strictness": "normal", "depth": "2"}


def resolve(kind, tier):
    """tier string -> the concrete numeric dict for `kind` ('breadth'|'strictness'|'depth').

    An unknown/missing/mistyped tier ALWAYS defaults safely to 'normal' (breadth/strictness)
    or '2' (depth) — a tool caller can never fall through to an unbounded or unsafe knob by
    passing a bad enum value; it silently gets the tested default instead."""
    table = _TABLES.get(kind)
    if table is None:
        raise KeyError(f"tiers.resolve: unknown kind {kind!r} (expected breadth/strictness/depth)")
    key = str(tier or "").strip().lower()
    return table.get(key) or table[_DEFAULT_TIER[kind]]


def describe(kind):
    """{tier: cost-string} — for building the controller prompt (teaches the model what
    widening costs, per R2)."""
    table = _TABLES.get(kind) or {}
    return {k: v.get("cost", "") for k, v in table.items()}
