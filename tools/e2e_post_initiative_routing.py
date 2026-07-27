"""E2E: does a tagged post-initiative signal actually LAND where the taxonomy says it should?

Creates a scratch ArcadeDB database, attaches real signals through the real routing code with the
model calls stubbed to deterministic verdicts, and asserts where each one ends up.

    python3 -m tools.e2e_post_initiative_routing

The six cells:
    related   + statement -> Validate: attached to a hypothesis (or a NEW one), confidence moves
    related   + solution  -> Decide (aligned or new) AND shown against its hypothesis in Validate
    related   + noise     -> Identify only
    unrelated + solution  -> Decide, labelled `unrelated`
    unrelated + statement -> Identify only
    unrelated + noise     -> Identify only
"""
from __future__ import annotations

import os
import sys
import uuid

import httpx

DB = "zz_route_" + uuid.uuid4().hex[:8]
AUTH = ("root", "playwithdata")
os.environ["AUTH_REQUIRED"] = "0"
os.environ["ARCADEDB_DATABASE"] = DB

FAILS = []


def check(name, cond, detail=""):
    print(("  ok   " if cond else "  FAIL ") + name + ("" if cond else f"  {detail}"))
    if not cond:
        FAILS.append(name)


def srv(cmd):
    return httpx.post("http://localhost:2480/api/v1/server", json={"command": cmd},
                      auth=AUTH, timeout=60)


def main():
    print("=" * 72)
    print(f"E2E post-initiative routing on {DB}")
    print("=" * 72)
    if srv(f"create database {DB}").status_code >= 400:
        print("could not create the scratch db")
        return 1
    try:
        import server as S
        from initiatives import store, files

        it = store.create_from_investigation({
            "result": {"query": "why are checkouts dropping", "root_cause": "promo validation",
                       "confidence": "medium"},
            "hypotheses_src": [
                {"id": "H1", "statement": "promo code validation fails at checkout",
                 "assessment": "likely", "origin": "investigation"},
            ],
            "primary_hyp_id": "H1",
            "solutions_src": [{"id": "S1", "statement": "add a retry around the promo lookup",
                               "detail": "", "origin": "default", "from_hyp_id": "H1",
                               "attachments": []}],
        }, target=DB)
        iid = it["id"]

        # ── stub ONLY the model calls; every routing decision below is the real code ──────────
        S._classify_statement_stance = lambda text, hyp: (
            "counter" if "not" in text.lower() else
            "support" if "because" in text.lower() else "neutral")
        S._decide_contradiction = lambda a, b: False
        S._dec_embed = lambda texts: None          # cold embedder -> _match_solution returns None

        def attach(name, text, *, related, kind, stmt=""):
            """Store a signal exactly as a tag would, then run the real routing."""
            rec = files.create_file(iid, {
                "name": name, "ext": "md", "mime": "text/markdown", "engine": "chat",
                "kind": "chat", "blocks": [], "chars": len(text), "size_bytes": len(text),
                "excerpt": text[:80], "freshness": {}, "applied": {}, "visibility": "workspace",
            }, target=DB)
            fid = rec["id"]
            verdict = {"correlated": related, "relation": "related" if related else "unrelated",
                       "kind": kind, "why": text[:120], "decided_by": "ai", "confidence": 0.5,
                       "relation_score": 8 if related else 2,
                       "fits_hypothesis": "H1" if (related and kind == "statement"
                                                   and "novel" not in text) else ""}
            meta = {"applied": True, "is_solution": kind == "solution", "kind": kind,
                    "statement": stmt, "count": 1}
            files.set_solution_meta(iid, fid, meta, target=DB)
            fresh = store.get_initiative(iid, target=DB, detail=True)
            S._persist_signal_correlation(fresh, iid, fid, text, "chat", {}, DB,
                                          label=name, verdict=verdict, skip_if_applied=False)
            return fid

        print("\n-- related + statement (supports H1) --")
        f1 = attach("s-support", "checkout fails because the promo lookup throws",
                    related=True, kind="statement")
        c1 = (files.get_file(iid, f1, target=DB) or {}).get("correlation") or {}
        check("linked to H1", c1.get("target_hid") == "H1", str(c1.get("target_hid")))
        check("direction recorded", c1.get("evidence_direction") == "for", str(c1.get("evidence_direction")))

        print("\n-- related + statement (NEUTRAL stance) --")
        f2 = attach("s-neutral", "the team looked at checkout today", related=True, kind="statement")
        c2 = (files.get_file(iid, f2, target=DB) or {}).get("correlation") or {}
        check("a neutral statement STILL links (was dropped before)",
              c2.get("target_hid") == "H1", str(c2.get("target_hid")))
        check("neutral is excluded from the causal ledger", c2.get("causal_ledger_excluded") is True)

        print("\n-- related + statement matching NO hypothesis -> creates one --")
        f3 = attach("s-novel", "novel: sessions time out on the payment step",
                    related=True, kind="statement")
        c3 = (files.get_file(iid, f3, target=DB) or {}).get("correlation") or {}
        row = store.get_initiative(iid, target=DB, detail=True)
        new_h = [h for h in (row.get("hypotheses_src") or []) if h.get("origin") == "post_signal"]
        check("a new hypothesis was created", bool(new_h), str([h.get("id") for h in new_h]))
        check("and the signal points at it", bool(c3.get("target_hid")), str(c3.get("target_hid")))
        check("born PROVISIONAL (needs a human anchor)",
              all(h.get("provisional") for h in new_h))

        print("\n-- related + solution -> Decide --")
        f4 = attach("s-solution", "we should cache the promo lookup", related=True,
                    kind="solution", stmt="cache the promo lookup")
        row = store.get_initiative(iid, target=DB, detail=True)
        sols = row.get("solutions_src") or []
        made = [s for s in sols if s.get("from_signal_id") == f4]
        c4 = (files.get_file(iid, f4, target=DB) or {}).get("correlation") or {}
        check("reached Decide as a solution", bool(made), str([s.get("id") for s in sols]))
        check("routing receipt on the signal", bool(c4.get("decide_routing")), str(c4.get("decide_routing")))
        check("labelled related", (made or [{}])[0].get("relatedness") == "related")
        # A SOLUTION MUST NOT MINT A HYPOTHESIS. It used to create a provisional "post_action"
        # routing hypothesis purely so the proposal stayed visible while Decide was closed to it.
        # Decide is open now, and the rule is explicit: a statement may create a hypothesis, a
        # solution may not.
        row_after = store.get_initiative(iid, target=DB, detail=True)
        check("no routing hypothesis was minted for it",
              not any(h.get("origin") == "post_action" for h in (row_after.get("hypotheses_src") or [])),
              str([(h.get("id"), h.get("origin")) for h in (row_after.get("hypotheses_src") or [])]))
        check("the receipt says it matched nothing (rather than hiding it)",
              (c4.get("post_evidence") or {}).get("status") == "unmatched_solution_proposal",
              str((c4.get("post_evidence") or {}).get("status")))

        print("\n-- unrelated + solution -> Decide, labelled unrelated --")
        f5 = attach("s-unrel-sol", "we should add Klarna as a payment option", related=False,
                    kind="solution", stmt="add Klarna as a payment option")
        row = store.get_initiative(iid, target=DB, detail=True)
        made5 = [s for s in (row.get("solutions_src") or []) if s.get("from_signal_id") == f5]
        check("an UNRELATED solution still reaches Decide", bool(made5))
        check("and is labelled unrelated", (made5 or [{}])[0].get("relatedness") == "unrelated",
              str((made5 or [{}])[0].get("relatedness")))

        print("\n-- unrelated + statement / noise -> Identify only --")
        f6 = attach("s-unrel-stmt", "unrelated chatter about hiring", related=False, kind="statement")
        c6 = (files.get_file(iid, f6, target=DB) or {}).get("correlation") or {}
        check("an unrelated statement creates no hypothesis link", not c6.get("target_hid"))
        f7 = attach("s-noise", "hi", related=False, kind="yapping")
        row = store.get_initiative(iid, target=DB, detail=True)
        check("noise creates no solution",
              not any(s.get("from_signal_id") == f7 for s in (row.get("solutions_src") or [])))

        print("\n-- Validate projection --")
        row = store.get_initiative(iid, target=DB, detail=True)
        overall, thr = S._hyp_overall(row)
        cards, _f, _p = S._current_hypothesis_cards(row, overall, thr)
        S._enrich_hypothesis_statement_evidence(cards, iid)
        h1 = next((c for c in cards if c.get("id") == "H1"), {})
        shown = (len(h1.get("post_evidence_for") or []) + len(h1.get("post_evidence_against") or [])
                 + len(h1.get("post_evidence_neutral") or []))
        check("statements are projected onto the hypothesis", shown >= 2, f"got {shown}")
        check("the neutral one is visible", len(h1.get("post_evidence_neutral") or []) >= 1)
        # Solutions appear against a hypothesis ONLY when they matched an existing solution that
        # is itself anchored to one. An unmatched proposal lives in Decide and nowhere else —
        # which is the point of removing the routing-hypothesis parking space.
        props = [p for c in cards for p in (c.get("post_solution_proposals") or [])]
        check("any projected proposal is labelled as a solution",
              all(p.get("post_kind") == "solution" for p in props), str(len(props)))
        check("statements are labelled as statements",
              all(p.get("post_kind") == "statement"
                  for p in (h1.get("post_evidence_for") or []) + (h1.get("post_evidence_neutral") or [])))

        print("\n-- the review queue: land automatically, become work by review --")
        row = store.get_initiative(iid, target=DB, detail=True)
        cards2, _f2 = S._current_solution_cards(row)
        S._attach_solution_hyp_fit(cards2, row)
        reviews = S._post_creation_solution_reviews(cards2, row)
        allrev = [r for v in (reviews.get("by_solution") or {}).values() for r in v] \
            + (reviews.get("unassigned") or [])
        ids = {r.get("signal_id") for r in allrev}
        check("an ALIGNED proposal still offers a review card",
              bool(allrev), f"{len(allrev)} review row(s)")
        check("an UNRELATED proposal is reviewable too (was skipped entirely)",
              f5 in ids, str(sorted(ids)))
        check("every review row carries its relatedness",
              all(r.get("relatedness") in ("related", "unrelated") for r in allrev))
        check("worth uses the shared 0-1 band, not a private 0-10 scale",
              all(r.get("worth") in ("green", "yellow", "grey", "red") for r in allrev)
              and all(0.0 <= float(r.get("worth_score") or 0) <= 1.0 for r in allrev),
              str([(r.get("worth"), r.get("worth_score")) for r in allrev]))
        check("attached proposals are marked pending, not accepted",
              all(a.get("review_status") == "pending"
                  for c in (row.get("solutions_src") or [])
                  for a in (c.get("attachments") or [])
                  if a.get("provenance") == "post_initiative"))
        # An ACCEPTED attachment must leave the queue — that is what "reviewed" means.
        for c in (row.get("solutions_src") or []):
            for a in (c.get("attachments") or []):
                if a.get("provenance") == "post_initiative":
                    a["review_status"] = "accepted"
        S._arcade_command if False else None
        store.set_solutions_src(iid, row.get("solutions_src") or [], target=DB)
        row3 = store.get_initiative(iid, target=DB, detail=True)
        cards3, _f3 = S._current_solution_cards(row3)
        rev3 = S._post_creation_solution_reviews(cards3, row3)
        all3 = [r for v in (rev3.get("by_solution") or {}).values() for r in v] + (rev3.get("unassigned") or [])
        check("an ACCEPTED proposal leaves the review queue",
              len(all3) < len(allrev), f"{len(allrev)} -> {len(all3)}")

        print("\n-- worth bands --")
        check("_worth_band spans all four bands",
              [S._worth_band(v) for v in (0.9, 0.5, 0.35, 0.1)] == ["green", "yellow", "grey", "red"],
              str([S._worth_band(v) for v in (0.9, 0.5, 0.35, 0.1)]))

        print("\n-- the cluster list is no longer capped for routing --")
        src = __import__("inspect").getsource(files._signal_cluster)
        check("`signals` ships the full set", '"signals": sigs,' in src)
        check("`sample` stays capped for display", '"sample": sigs[:_SAMPLE_CAP]' in src)
    finally:
        srv(f"drop database {DB}")
        print(f"\n(dropped {DB})")

    print("=" * 72)
    if FAILS:
        print(f"{len(FAILS)} FAILED")
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
