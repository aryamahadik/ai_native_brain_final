"""Deterministic causal primitives — onset detection and candidate-cause ranking.

WHY THESE TWO, AND WHY DETERMINISTIC
------------------------------------
A 5-pass deep research review (~180 sources: RCAEval, Amazon PetShop, ASE'24 "How Far Are We",
MicroRCA, GALA, OpenRCA, Netflix Kayenta, Meta DrP) returned one dominant, repeatedly-replicated
result about automated root-cause analysis:

  * Formal causal DISCOVERY (PC, GES, Granger, PCMCI) is a CATEGORY MISMATCH for incident data,
    not a difficulty gradient. It needs a fixed variable set observed repeatedly under stationary
    conditions; an incident is a one-off event over heterogeneous cross-tool records. Measured
    near-random on real incidents (F1 0.07-0.48; PC-PageRank 9% Top-1). WE DELIBERATELY DO NOT
    IMPLEMENT IT.
  * Causal ranking works when the graph is GIVEN/grounded and collapses when it must be LEARNED.
    PetShop's controlled result: graph given -> top-3 recall 0.86-1.00; graph learned -> 0.07-0.75,
    losing to plain Pearson correlation (0.57-0.92). Their verbatim conclusion: "none of the
    proposed approaches outperform the basic ranked correlations."
    OUR EDGES ARE ALL GROUNDED (entity-resolution match, literal text reference, measured cosine,
    measured timestamp) — never causal-discovery-learned. So we sit on the winning side by
    construction, and the right move is to RANK over the grounded graph, not to learn a new one.

Hence: two cheap, closed-form, fully-explainable functions. No model, no training, no LLM. They are
the deterministic half of the "cheap-narrows / expensive-ranks-the-shortlist" pattern that recurs in
every production system studied (Meta DrP, GALA TWIST->rerank, LasRCA, RCACopilot).

CALIBRATION NOTE (kept honest on purpose): even frontier LLM agents exact-match real root causes
only ~35% of the time (OpenRCA, mid-2026), and Acc@1 42% vs Avg@5 77% (GALA) means the true cause
is far more often IN THE TOP FEW than at rank 1. `rank_candidate_causes` therefore returns a RANKED
LIST with per-signal receipts, never a single verdict.
"""
import math
import os
import re
from collections import defaultdict

# ── knobs ────────────────────────────────────────────────────────────────────
ONSET_MIN_EVENTS = int(os.environ.get("CAUSAL_ONSET_MIN_EVENTS", "8"))   # below this -> first-occurrence
ONSET_MIN_SIDE   = int(os.environ.get("CAUSAL_ONSET_MIN_SIDE", "2"))     # min buckets each side of a split
TEMPORAL_TAU_H   = float(os.environ.get("CAUSAL_TEMPORAL_TAU_H", "72"))  # hours; proximity decay constant

# Weights, in the descending-trust order CLAUDE.md §5 already mandates and NetCause independently
# validated (pure temporal proximity alone = 6.5% exact-match, pure graph distance = 0.0% — neither
# is sufficient alone, so the grounded legs must dominate).
W_REFERENCE = float(os.environ.get("CAUSAL_W_REFERENCE", "1.00"))   # text literally names it
W_ENTITY    = float(os.environ.get("CAUSAL_W_ENTITY",    "0.85"))   # shared resolved entity/version
W_RATETEST  = float(os.environ.get("CAUSAL_W_RATETEST",  "0.70"))   # version-conditioned rate test
W_TEMPORAL  = float(os.environ.get("CAUSAL_W_TEMPORAL",  "0.35"))   # decaying proximity (rank-only)


# ── exact two-sample Poisson / binomial rate test ────────────────────────────
def _log_binom(n, k):
    if k < 0 or k > n:
        return float("-inf")
    return math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)


def poisson_rate_pvalue(k1, t1, k2, t2):
    """Two-sided p for H0: rate1 == rate2, via the EXACT conditional binomial test.

    Conditioning on the total k1+k2, k1 ~ Binomial(n, p0) with p0 = t1/(t1+t2). This is exact at
    the small counts an incident window actually has (a Wald/normal approximation is unreliable
    there), it is closed-form, and it is directly explainable to a PM:
    "errors went 2/hr -> 14/hr, p<0.001".

    This is the same family of math underneath Netflix Kayenta's canary judge; we deliberately do
    NOT reach for BOCPD/CUSUM/PELT or a 10-algorithm changepoint ensemble — those are built for
    continuous/online monitoring or full-corpus segmentation, and the paper closest to this exact
    use case (arXiv:2601.02957) reaches only 48% end-to-end and states it is unsuitable for
    streaming/tool use.
    """
    n = int(k1) + int(k2)
    if n <= 0 or t1 <= 0 or t2 <= 0:
        return 1.0
    p0 = float(t1) / (float(t1) + float(t2))
    if p0 <= 0.0 or p0 >= 1.0:
        return 1.0
    obs = _log_binom(n, int(k1)) + k1 * math.log(p0) + (n - k1) * math.log1p(-p0)
    tot = 0.0
    for i in range(n + 1):                     # sum P(x) over outcomes no more likely than observed
        lp = _log_binom(n, i) + i * math.log(p0) + (n - i) * math.log1p(-p0)
        if lp <= obs + 1e-12:
            tot += math.exp(lp)
    return float(min(1.0, max(0.0, tot)))


def detect_onset(timestamps, min_events=None, min_side=None):
    """Find WHEN a set of events started firing at a materially higher rate.

    Scans every candidate split of the observed window and returns the boundary that MINIMISES the
    exact rate-test p-value — i.e. the single most statistically surprising change, which is the
    only question a bounded, already-retrieved incident window needs answered.

    `timestamps`: iterable of aware/naive datetimes (None entries are dropped).
    Returns a receipt dict — every number is reproducible from the inputs:
      {method, onset, p_value, before:{n,hours,rate_per_day}, after:{...}, ratio, n, span_hours}
    Falls back to method='first_occurrence' below `min_events` (honest: a rate test has no power
    at tiny N, so we say so rather than inventing significance).
    """
    ts = sorted(t for t in (timestamps or []) if t is not None)
    n = len(ts)
    if n == 0:
        return {"method": "no_data", "onset": None, "p_value": None, "n": 0}
    min_events = int(min_events or ONSET_MIN_EVENTS)
    min_side = int(min_side or ONSET_MIN_SIDE)
    t0, t1 = ts[0], ts[-1]
    span_h = max((t1 - t0).total_seconds() / 3600.0, 1e-6)
    if n < min_events or span_h <= 0:
        return {"method": "first_occurrence", "onset": t0, "p_value": None, "n": n,
                "span_hours": round(span_h, 2),
                "note": f"only {n} events (< {min_events}) — too few for a rate test to have power"}

    best = None
    for i in range(min_side, n - min_side):
        cut = ts[i]
        h_before = max((cut - t0).total_seconds() / 3600.0, 1e-6)
        h_after = max((t1 - cut).total_seconds() / 3600.0, 1e-6)
        k_before, k_after = i, n - i
        r_before = k_before / h_before
        r_after = k_after / h_after
        if r_after <= r_before:                 # we want an INCREASE (an onset), not a decay
            continue
        p = poisson_rate_pvalue(k_before, h_before, k_after, h_after)
        if best is None or p < best["p_value"]:
            best = {"method": "rate_test", "onset": cut, "p_value": p,
                    "before": {"n": k_before, "hours": round(h_before, 2),
                               "rate_per_day": round(r_before * 24, 3)},
                    "after": {"n": k_after, "hours": round(h_after, 2),
                              "rate_per_day": round(r_after * 24, 3)},
                    "ratio": round((r_after / r_before) if r_before > 0 else float("inf"), 2),
                    "n": n, "span_hours": round(span_h, 2)}
    if best is None:
        return {"method": "no_increase", "onset": t0, "p_value": None, "n": n,
                "span_hours": round(span_h, 2),
                "note": "no split showed a rate INCREASE — the events look flat or declining"}
    return best


def summarize_onset(res):
    """One explainable line for a stage card / the model's context."""
    if not res or res.get("method") in ("no_data",):
        return "no timestamped events"
    if res["method"] == "first_occurrence":
        return f"first seen {res['onset']:%Y-%m-%d} ({res['n']} events; too few for a rate test)"
    if res["method"] == "no_increase":
        return f"{res['n']} events over {res['span_hours']}h — no rate increase detected"
    b, a = res["before"], res["after"]
    return (f"onset {res['onset']:%Y-%m-%d} — {b['rate_per_day']}/day → {a['rate_per_day']}/day "
            f"({res['ratio']}x, p={res['p_value']:.2g}, n={res['n']})")


# ── candidate-cause ranking (GALA "TWIST"-style weighted composite) ──────────
_SHA_RX = re.compile(r"\b[0-9a-f]{7,40}\b", re.I)


def _norm_token(s):
    return re.sub(r"[^a-z0-9.]+", "", str(s or "").lower())


def _mentions(text, needle):
    """Word-BOUNDED containment. Unanchored matching is a real bug source: an unanchored
    'act-4f9a2' matches inside 'contact-4f9a2001' (the trap already hit once in act/sentry_gate)."""
    t, nd = str(text or "").lower(), str(needle or "").lower().strip()
    if not nd or len(nd) < 3:
        return False
    return re.search(r"(?<![a-z0-9])" + re.escape(nd) + r"(?![a-z0-9])", t) is not None


def rank_candidate_causes(candidates, effect_texts, onset=None, effect_entities=None,
                          diagnostics=None):
    """Rank grounded candidate causes for an observed effect. Deterministic, no LLM.

    `candidates`: [{id, label, text, entities:[...], timestamp, kind}]
    `effect_texts`: the effect-side record texts (used for literal reference detection)
    `onset`: datetime from detect_onset — candidates AFTER it are EXCLUDED OUTRIGHT, not
             down-weighted. Wrong causal direction is a hard rule; temporal proximity is only ever
             a prior (Google SRE: absence of a deploy at incident time is itself evidence).
    `effect_entities`: resolved entity labels on the effect side (versions/services/bugs).
    `diagnostics`: optional mutable dict. When given, populated with a plain-English breakdown of
        WHY candidates did or didn't rank (has_effect_text/has_effect_entities/has_onset/
        excluded_after_onset/no_grounded_leg/scanned/ranked) — purely additive bookkeeping, never
        changes scoring/gating/the returned list. This is what lets a caller report an HONEST zero
        ("ranked 0 of 6 because X") instead of a bare "ranked 0" (a real production bug: the
        agentic hypothesize tool was calling this BEFORE any effect-side evidence existed, so of
        course nothing could reference-match or shared-entity-match yet, and the bare number gave
        no way to tell that apart from "genuinely no grounded cause exists").

    Returns a RANKED list with a per-signal receipt for each candidate. Never a single verdict:
    GALA measures Acc@1 42.2% vs Avg@5 77.3%, so the true cause is much more often in the top few
    than at rank 1 — the caller should present the top 2-3.
    """
    eff_text = " \n ".join(str(t or "") for t in (effect_texts or []))
    eff_ents = {_norm_token(e) for e in (effect_entities or []) if _norm_token(e)}
    eff_shas = {s.lower() for s in _SHA_RX.findall(eff_text) if re.search(r"[a-f]", s, re.I)}

    diag = diagnostics if isinstance(diagnostics, dict) else {}
    diag["scanned"] = len(candidates or [])
    diag["has_effect_text"] = bool(eff_text.strip())
    diag["has_effect_entities"] = bool(eff_ents)
    diag["has_onset"] = onset is not None
    diag["excluded_after_onset"] = 0
    diag["no_grounded_leg"] = 0

    ranked = []
    for c in (candidates or []):
        cid = c.get("id")
        label = str(c.get("label") or "")
        ctext = str(c.get("text") or label)
        cts = c.get("timestamp")
        if onset is not None and cts is not None and cts > onset:
            diag["excluded_after_onset"] += 1
            continue                                   # hard exclusion: after the effect began

        signals, score = {}, 0.0

        # 1. literal textual reference — the strongest grounded signal (§5 REFERENCES)
        ref = False
        for tok in [t for t in (c.get("refs") or []) if t] + ([label] if len(label) >= 4 else []):
            if _mentions(eff_text, tok):
                ref = True
                break
        if not ref:
            for sha in _SHA_RX.findall(ctext):
                if re.search(r"[a-f]", sha, re.I) and any(
                        s.startswith(sha.lower()) or sha.lower().startswith(s) for s in eff_shas):
                    ref = True
                    break
        if ref:
            score += W_REFERENCE
            signals["reference"] = "effect text literally references this candidate"

        # 2. shared resolved entity / version (§5 SHARED_ENTITY)
        cents = {_norm_token(e) for e in (c.get("entities") or []) if _norm_token(e)}
        shared = sorted(cents & eff_ents)
        if shared:
            score += W_ENTITY * min(1.0, len(shared) / 2.0)
            signals["shared_entity"] = f"shares {len(shared)} resolved entity(ies): {', '.join(shared[:3])}"

        # 3. version-conditioned rate test (Kayenta / Watchdog population comparison)
        rt = c.get("rate_test")
        if isinstance(rt, dict) and rt.get("p_value") is not None:
            p = float(rt["p_value"])
            score += W_RATETEST * max(0.0, 1.0 - min(p, 1.0))
            signals["rate_test"] = f"population rate test p={p:.2g}"

        # 4. decaying temporal proximity BEFORE onset — rank-only, never assert
        if onset is not None and cts is not None:
            dh = max((onset - cts).total_seconds() / 3600.0, 0.0)
            prox = math.exp(-dh / max(TEMPORAL_TAU_H, 1e-6))
            score += W_TEMPORAL * prox
            signals["temporal"] = f"{dh:.1f}h before onset (proximity {prox:.2f})"

        if not signals:
            diag["no_grounded_leg"] += 1
            continue                                   # no grounded leg at all -> not a candidate
        ranked.append({"id": cid, "label": label[:120], "score": round(score, 4),
                       "signals": signals, "kind": c.get("kind"),
                       "grounded_legs": len(signals)})

    ranked.sort(key=lambda x: (-x["score"], str(x["id"])))
    for i, r in enumerate(ranked, 1):
        r["rank"] = i
    diag["ranked"] = len(ranked)
    return ranked


def competing_paths(ranked, margin=0.15):
    """Minimality proxy (a tractable stand-in for Halpern-Pearl AC3, which is SAT-hard).

    If a runner-up scores within `margin` of the leader, there is a COMPETING grounded explanation
    and the conclusion must not be presented as settled. Returns (has_competitor, note)."""
    if len(ranked) < 2:
        return False, ""
    top, second = ranked[0]["score"], ranked[1]["score"]
    if top <= 0:
        return False, ""
    if (top - second) / top < margin:
        return True, (f"competing explanation: '{ranked[1]['label'][:60]}' scores {second} vs "
                      f"{top} — within {int(margin*100)}%, so the leader is not uniquely supported")
    return False, ""


def temporal_necessity(cause_ts, effect_timestamps):
    """Necessity proxy (stand-in for AC2): does the effect appear ONLY after the candidate?

    Returns (holds, note). A single pre-cause occurrence is decisive counter-evidence — it means
    the candidate cannot be the sole cause (this is exactly the falsifier the v2 pipeline surfaced
    by hand on the WHOOP HR case: 'hr under by 33 bpm after 4.9' predated the 5.0 launch)."""
    if cause_ts is None:
        return False, "candidate has no timestamp — temporal necessity cannot be checked"
    before = [t for t in (effect_timestamps or []) if t is not None and t < cause_ts]
    if not before:
        n = len([t for t in (effect_timestamps or []) if t is not None])
        return True, f"all {n} effect events occur after the candidate"
    return False, (f"{len(before)} effect event(s) PREDATE the candidate — it cannot be the sole "
                   f"cause (earliest {min(before):%Y-%m-%d})")
