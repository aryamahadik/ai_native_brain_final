"""Allocate the investigation's metric POOL across the initiative(s) it becomes.

THE PROBLEM THIS SOLVES
-----------------------
One investigation can be split into N initiatives (`POST /api/initiatives/split`, groups of
hypotheses). `_scoped_result` shallow-copies the result, so `tracking_metric` was carried over
VERBATIM: every split initiative received an identical north-star and auto-locked an identical
baseline. Three initiatives about three different problems, measuring the same number.

Each initiative gets FOUR slots:

    northstar      the single primary metric for THIS initiative's problem
    supporting_1   a contributing metric
    supporting_2   a second contributing metric
    external_web   ALWAYS PRESENT. Carries only web-scraped voice. Explicitly empty (with a
                   reason) when the workspace has no scraped corpus — never omitted, because a
                   missing slot and an empty slot look identical in a UI and mean opposite things.

DESIGN PROPERTIES (each one is load-bearing, not decoration)
------------------------------------------------------------
* PURE. No LLM, no DB, no I/O — a function of the frozen pool and the frozen group definitions.
  It therefore runs safely inside the split endpoint's request thread, and it cannot fail
  halfway and leave two initiatives sharing a baseline.
* DETERMINISTIC. Every ordering ends in a candidate id, so the same pool + groups always produce
  the same allocation. The pool is persisted, so an unstable tie-break would surface later as
  phantom metric drift.
* NORTH-STAR EXCLUSIVITY. No two initiatives from one investigation share a north-star; a 3-way
  split yields 3 genuinely distinct primary metrics. Supporting slots MAY repeat across groups —
  deliberately: the complementary failure rate really is the right supporting metric for two
  related initiatives, and forcing exclusivity there would push a group onto a worse metric to
  satisfy a constraint nobody asked for.
* HONEST DEGRADATION. Two things are stamped rather than hidden: `pool_exhausted` (fewer usable
  candidates than groups → a shared north-star, marked non-exclusive) and `poor_match` (the best
  available candidate scored below the floor). Silently assigning a badly-fitting north-star and
  calling it the initiative's primary metric is the failure mode this exists to prevent.
"""

from __future__ import annotations

import os
import re

# A candidate must clear this to be called an initiative's north-star. Below it the slot is still
# filled (an initiative with no metric cannot enter Measure at all) but stamped `poor_match`, so the
# UI can say "we could not find a metric that fits this problem well" instead of implying one fits.
NORTHSTAR_FLOOR = float(os.environ.get("METRIC_ALLOC_NORTHSTAR_FLOOR", "0.18"))

_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "of", "to", "in", "on", "at",
    "for", "with", "by", "from", "and", "or", "but", "not", "no", "we", "our", "us", "it", "its",
    "this", "that", "these", "those", "why", "what", "when", "where", "who", "how", "which",
    "do", "does", "did", "can", "could", "should", "would", "has", "have", "had", "so", "any",
    "all", "more", "most", "some", "there", "their", "them", "they", "about", "into", "over",
    "than", "then", "now", "get", "got", "issue", "issues", "problem", "problems", "cause",
}

_WORD = re.compile(r"[a-z][a-z0-9\-]{2,}")


def _tokens(text):
    out = []
    for w in _WORD.findall(str(text or "").lower()):
        w = w.strip("-")
        if len(w) < 3 or w in _STOP:
            continue
        # Crude singularisation so "checkouts" matches "checkout". Mirrors what the external
        # relevance terms already do — a plural alone must not make a correct match look wrong.
        if w.endswith("es") and len(w) > 4:
            out.append(w[:-2])
        if w.endswith("s") and len(w) > 3:
            out.append(w[:-1])
        out.append(w)
    return out


def group_affinity(group, result):
    """A weighted token bag describing what THIS group is about, built only from frozen inputs.

    Weights reflect how specific each source is to the group: a hypothesis statement is about
    this problem and nothing else; the shared root cause is common to every group, so it is
    included at weight 1 for vocabulary but can never break a tie between groups.
    """
    bag, integrations = {}, set()

    def add(text, w):
        for t in _tokens(text):
            bag[t] = bag.get(t, 0) + w

    hyp_ids = {str(h) for h in (group.get("hyp_ids") or [])}
    for h in (result.get("hypotheses") or []):
        if not isinstance(h, dict) or str(h.get("id")) not in hyp_ids:
            continue
        add(h.get("statement") or h.get("text"), 3)
        mech = h.get("mechanism")
        if isinstance(mech, list):
            for step in mech:
                add(step if isinstance(step, str) else (step or {}).get("step"), 2)
        add(h.get("rationale"), 1)
    add(group.get("label"), 2)
    add(result.get("root_cause"), 1)

    # Which integrations this group's own evidence actually came from.
    ref_to_id = result.get("ref_to_id") if isinstance(result.get("ref_to_id"), dict) else {}
    ids = set()
    for h in (result.get("hypotheses") or []):
        if not isinstance(h, dict) or str(h.get("id")) not in hyp_ids:
            continue
        for k in ("evidence_for", "for", "evidence_against", "against"):
            for r in (h.get(k) or []):
                nid = ref_to_id.get(str(r))
                if nid:
                    ids.add(str(nid))
    for f in (result.get("facts") or []):
        if isinstance(f, dict) and str(f.get("id")) in ids:
            src = str(f.get("source") or "")
            integrations.add(src.split("/")[0].strip() if "/" in src else src.strip())
    integrations.discard("")
    return bag, integrations


def _overlap(terms, bag):
    if not bag or not terms:
        return 0.0
    total = float(sum(bag.values())) or 1.0
    hit = sum(bag.get(t, 0) for t in set(terms))
    return min(1.0, hit / total)


_SUIT = {"suitable": 1.0, "suggestive": 0.6, "not_measurable": 0.0}
_FAILISH = {"fail", "failed", "failure", "error", "errors", "drop", "dropping", "abandon",
            "abandonment", "decline", "declining", "broken", "outage", "crash", "reject"}


def relevance(cand, bag, integrations):
    """How much this candidate has to do with THIS group's problem — term overlap and whether it
    even comes from a source the group's evidence touched. Max 0.70.

    Kept separate from `score` on purpose. The other two terms (suitability, outcome shape) are
    properties of the METRIC ALONE: a well-formed failure rate scores 0.30 on them whether it is
    measuring this group's checkout funnel or an unrelated Kubernetes restart loop. Gating
    `poor_match` on the TOTAL therefore let a completely unrelated metric clear the floor on
    free points — caught by a test, and exactly the "confidently wrong" outcome the stamp exists
    to prevent. The floor is about relevance, so it is measured on relevance.
    """
    facets = cand.get("facets") or {}
    r = 0.45 * _overlap(facets.get("terms") or [], bag)
    r += 0.25 * (1.0 if facets.get("integration") in integrations else 0.0)
    return round(r, 6)


def score(cand, bag, integrations):
    """Full ranking score: relevance to the group + the metric's own quality. Every term is a pure
    function of frozen strings, so the result is reproducible to the last decimal."""
    facets = cand.get("facets") or {}
    s = relevance(cand, bag, integrations)
    lvl = ((cand.get("suitability") or {}).get("level")) or "suggestive"
    s += 0.20 * _SUIT.get(lvl, 0.6)
    # A failure-shaped metric belongs on a group whose own language is about something failing.
    outcome = str(facets.get("outcome") or "")
    group_is_failish = any(t in _FAILISH for t in bag)
    aff = 1.0 if (("fail" in outcome or "error" in outcome) == group_is_failish) else 0.5
    s += 0.10 * aff
    # Round BEFORE comparison so float noise can never reorder two otherwise-tied candidates.
    return round(s, 6)


def _usable(pool):
    """Only candidates that produced a real value may be allocated.

    A value-less candidate cannot be a baseline: `_metric_is_lockable` rejects it, and if it wins
    the north-star slot the initiative's ENTIRE Measure lock fails. Filtering here is what stops a
    permanently-unlockable initiative being created.
    """
    out = []
    for c in (pool.get("candidates") or []):
        m = c.get("metric") or {}
        if m.get("value") is None and m.get("type") != "count":
            continue
        if ((c.get("suitability") or {}).get("level")) == "not_measurable":
            continue
        out.append(c)
    return out


def _slot(cand, slot_id, role, extra=None):
    m = dict(cand.get("metric") or {})
    m["slot_id"] = slot_id
    m["role"] = role
    m["candidate_id"] = cand.get("candidate_id")
    if extra:
        m.update(extra)
    return m


def _empty_external(reason):
    """The external slot ALWAYS ships. A missing key and an empty-but-present slot render the
    same in a UI and mean opposite things — 'we did not look' vs 'we looked and there is none'."""
    return {"slot_id": "external", "role": "external_web", "metric_name": "External web signal",
            "type": "count", "direction": "lower_better", "value": None, "value_display": "—",
            "status": "no_external_data", "reason": reason}


def allocate(pool, groups, result):
    """[{group_index, label, tracking_metric}] — one entry per group, in the given order.

    `groups` is the split flow's own shape: [{label, hyp_ids}]. A single (unsplit) create passes
    one group covering every hypothesis, so both paths run identical code.
    """
    pool = pool if isinstance(pool, dict) else {}
    groups = list(groups or [])
    if not groups:
        return []
    usable = _usable(pool)
    ext_pool = list(pool.get("external_candidates") or [])

    affin = []
    for g in groups:
        bag, integs = group_affinity(g, result or {})
        affin.append((bag, integs))

    # ── slot 1: north-star, globally exclusive ──────────────────────────────────────────────
    # Greedy over a TOTAL order. |groups| <= ~4 and |pool| <= ~12, so this is 48 pairs at most:
    # indistinguishable from optimal at that size, and far easier to reason about than Hungarian.
    pairs = []
    for gi, (bag, integs) in enumerate(affin):
        for c in usable:
            pairs.append((score(c, bag, integs), gi, c))
    pairs.sort(key=lambda p: (-p[0], (p[2].get("facets") or {}).get("pool_rank", 99),
                              str(p[2].get("candidate_id")), p[1]))
    taken_g, taken_c, north = set(), [], {}
    for sc, gi, c in pairs:
        if gi in taken_g:
            continue
        # EXCLUSIVITY IS ON THE MEASUREMENT, not the candidate id. Two candidates can carry
        # different ids and still be the same number — a funnel's success rate and its failure
        # rate. Keying on the id alone would hand initiative A "checkout success rate" and
        # initiative B "checkout failure rate" and call them distinct north-stars, when they are
        # one measurement and its complement.
        if any(_ident(c) == _ident(t) or _is_mirror(c, t) for t in taken_c):
            continue
        taken_g.add(gi)
        taken_c.append(c)
        north[gi] = (c, sc, {})
        if len(taken_g) == len(groups):
            break
    # Pool exhausted: a group with no unused candidate shares the best one it can, MARKED as
    # shared. An initiative with no north-star cannot enter Measure at all, so a marked share is
    # strictly better than an empty slot — and better than inventing a metric nothing supports.
    for gi in range(len(groups)):
        if gi in north or not usable:
            continue
        bag, integs = affin[gi]
        best = max(usable, key=lambda c: (score(c, bag, integs),
                                          -(c.get("facets") or {}).get("pool_rank", 99)))
        north[gi] = (best, score(best, bag, integs),
                     {"exclusive": False, "degraded": "pool_exhausted",
                      "shared_with": [groups[j].get("label") or f"group {j+1}"
                                      for j in range(len(groups)) if j != gi]})

    out = []
    for gi, g in enumerate(groups):
        bag, integs = affin[gi]
        slots, chosen = [], set()
        if gi in north:
            c, sc, extra = north[gi]
            extra = dict(extra)
            extra.setdefault("exclusive", True)
            extra["fit_score"] = sc
            extra["relevance"] = relevance(c, bag, integs)
            if extra["relevance"] < NORTHSTAR_FLOOR:
                # Say so rather than implying the metric fits. This fires when a group's language
                # simply has no measurable counterpart in the telemetry — a real state, not a bug.
                extra["degraded"] = extra.get("degraded") or "poor_match"
            slots.append(_slot(c, "main", "northstar", extra))
            chosen.add(c["candidate_id"])

        # ── slots 2-3: supporting. May repeat ACROSS groups; never duplicate WITHIN one.
        rest = sorted((c for c in usable if c["candidate_id"] not in chosen),
                      key=lambda c: (-score(c, bag, integs),
                                     (c.get("facets") or {}).get("pool_rank", 99),
                                     str(c.get("candidate_id"))))
        ns = north[gi][0] if gi in north else None
        n = 0
        picked = [ns] if ns else []
        for c in rest:
            if n >= 2:
                break
            # Skip the north-star ITSELF, its exact complement, or the complement of a supporting
            # metric already picked — two views of one number is not corroboration, and that is
            # equally true between two SUPPORTING slots (success-rate + failure-rate of the same
            # funnel filling both is one metric shown twice). Anything else measuring the same
            # funnel differently (a third event over the same base) is legitimate and must survive.
            if any(_ident(c) == _ident(p) or _is_mirror(c, p) for p in picked):
                continue
            picked.append(c)
            n += 1
            slots.append(_slot(c, f"supporting_{n}", "supporting",
                               {"fit_score": score(c, bag, integs)}))
            chosen.add(c["candidate_id"])

        # ── slot 4: external_web, ALWAYS present ────────────────────────────────────────────
        if ext_pool:
            best_ext = max(ext_pool, key=lambda c: (_overlap((c.get("facets") or {}).get("terms") or [], bag),
                                                    -len(str(c.get("candidate_id")))))
            slots.append(_slot(best_ext, "external", "external_web",
                               {"status": "ok",
                                "fit_score": _overlap((best_ext.get("facets") or {}).get("terms") or [], bag)}))
        else:
            slots.append(_empty_external(
                "no_scraped_corpus" if not pool.get("external_candidates") else "off_topic"))

        main = slots[0] if slots else _empty_external("no_metric_derivable")
        tm = dict(main)
        tm["metric_set"] = {"version": 3, "slots": slots, "pool_key": pool.get("pool_key")}
        out.append({"group_index": gi, "label": g.get("label") or "",
                    "hyp_ids": list(g.get("hyp_ids") or []), "tracking_metric": tm})
    return out


def _ident(cand):
    """Identity of the exact measurement: integration + numerator + denominator + type.

    ⚠️ This deliberately does NOT key on the denominator alone. That earlier form collapsed EVERY
    rate sharing a denominator into one identity — so on a funnel with `Purchase`, `Add to Cart`
    and `Checkout Failed` over the same base, the "Add to Cart rate" was treated as the same
    measurement as the "Purchase rate" and silently dropped from the supporting slots. The thing
    that genuinely IS one measurement twice — a rate and its complement — is a PAIRWISE relation
    between two candidates, not a property of either one, so it is `_is_mirror` below.
    """
    spec = cand.get("spec") or {}
    num = spec.get("numerator") or {}
    den = spec.get("denominator") or {}
    return (num.get("integration"),
            tuple(sorted(str(e) for e in (num.get("events") or []))),
            tuple(sorted(str(e) for e in (den.get("events") or []))),
            spec.get("type"))


def _is_mirror(a, b):
    """Are these two candidates the SAME measurement seen from opposite sides?

    True when they share an integration and denominator and their numerators PARTITION it — e.g.
    success-rate vs failure-rate of one funnel. Showing both as "supporting" is not corroboration;
    it is one number and its complement, and the second tells the reader nothing new.
    """
    sa, sb = (a.get("spec") or {}), (b.get("spec") or {})
    na, nb = (sa.get("numerator") or {}), (sb.get("numerator") or {})
    da, db = (sa.get("denominator") or {}), (sb.get("denominator") or {})
    if not da or not db:
        return False                       # counts have no complement
    if na.get("integration") != nb.get("integration"):
        return False
    dset_a = {str(e) for e in (da.get("events") or [])}
    if dset_a != {str(e) for e in (db.get("events") or [])}:
        return False
    A = {str(e) for e in (na.get("events") or [])}
    B = {str(e) for e in (nb.get("events") or [])}
    return bool(A) and bool(B) and not (A & B) and (A | B) == dset_a
