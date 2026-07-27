"""Phase 7/8 gate — dead code, access paths, confidence propagation, scrape ordering.

Pure: no LLM, no network. Touches the live DB only to confirm the indexes exist (skipped when
ArcadeDB is unreachable).

    python3 -m tools.verify_initiative_phase7
"""
from __future__ import annotations

import inspect
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def g1_correlations_deleted():
    """CorrelationsView was imported but never rendered — 504 lines plus a client that called an
    endpoint which does not exist on the server (a live button that 404s)."""
    print("G1 — dead Correlations subsystem removed")
    check("component deleted",
          not os.path.exists("frontend/components/initiatives/CorrelationsView.js"))
    page = open("frontend/components/initiatives/InitiativesPage.js").read()
    check("no dangling import", "CorrelationsView" not in page)
    api = open("frontend/lib/initiativesApi.js").read()
    check("proceedDecide client removed (its route never existed)", "proceedDecide" not in api)
    check("getCorrelations client removed", "getCorrelations" not in api)


def g2_indexes():
    """`initiatives` and `initiative_files` had ZERO indexes, so every WHERE id=:id — several per
    request — was a full type scan."""
    print("G2 — access paths")
    from initiatives import store, files
    s = inspect.getsource(store.ensure_schema)
    check("initiatives declares its id property", "CREATE PROPERTY" in s)
    check("initiatives indexes id", "CREATE INDEX IF NOT EXISTS ON" in s)
    check("index failure cannot block schema-ready",
          s.index("_ready.add(target)") < s.index("CREATE INDEX"))
    f = inspect.getsource(files.ensure_schema)
    check("initiative_files indexes initiative_id and id", '("initiative_id", "id")' in f)
    check("files index failure cannot block schema-ready",
          f.index("_ready.add(target)") < f.index("CREATE INDEX"))
    # Live confirmation (skipped when the DB is down — this gate must stay runnable offline).
    try:
        import httpx
        r = httpx.post("http://localhost:2480/api/v1/query/atmos",
                       json={"language": "sql", "command": "SELECT FROM schema:indexes", "limit": -1},
                       auth=("root", "playwithdata"), timeout=10).json().get("result", [])
        cols = {(x.get("typeName"), tuple(x.get("properties")[0]))
                for x in r if x.get("typeName") in ("initiatives", "initiative_files")
                and x.get("properties")}
        check("live: initiatives(id) indexed", ("initiatives", ("id",)) in cols, str(cols))
        check("live: initiative_files(initiative_id) indexed",
              ("initiative_files", ("initiative_id",)) in cols, str(cols))
    except Exception as e:                                            # noqa: BLE001
        print(f"  skip live index check ({type(e).__name__}) — DB unreachable")


def g3_confidence_chain():
    """signal -> hypothesis -> anchored solution -> initiative. The last link was a stub returning
    [], so the boost was permanently 0 no matter how much the ticket accumulated."""
    print("G3 — confidence propagation")
    import server
    src = inspect.getsource(server._map_solution_clusters_to_hypotheses)
    check("bridge is no longer an empty stub", 'return {"flow": [], "by_hyp": {}, "review_only": True}' not in src)
    check("uses grounded provenance or the persisted alignment", "from_hyp_id" in src and "best_fit_hyp_id" in src)
    check("an unaligned solution contributes nothing", "unaligned solutions corroborate nothing" in src)
    check("a solution with no evidence contributes nothing", "if not atts:" in src)
    check("repeat volume is capped per solution", "min(count, 20)" in src)

    it = {
        "solutions_src": [
            {"id": "S1", "from_hyp_id": "H1", "attachments": [{"signal_id": "a", "count": 3}]},
            {"id": "S2", "from_hyp_id": "H1", "attachments": []},          # proposal, no evidence
            {"id": "S3", "attachments": [{"signal_id": "b"}]},             # unaligned
        ],
        "solutions": [{"id": "S3", "best_fit_hyp_id": None}],
    }
    out = server._map_solution_clusters_to_hypotheses(it)
    check("only the evidenced+aligned solution counts", [f["solution_id"] for f in out["flow"]] == ["S1"],
          str(out["flow"]))
    check("by_hyp maps to the right hypothesis", list(out["by_hyp"]) == ["H1"], str(list(out["by_hyp"])))
    # by_hyp must carry the ENTRY DICTS, not bare ids: its consumer `_attach_solution_flow` does
    # `sum(int(b.get("count") or 1) for b in backing)`, and a bare string there is an
    # AttributeError that 500s the hypotheses endpoint. The old stub returned {}, so the mismatch
    # stayed latent until the function was un-stubbed.
    check("by_hyp entries are dicts with a count (the consumer calls .get)",
          all(isinstance(b, dict) and "count" in b for b in out["by_hyp"]["H1"]),
          str(out["by_hyp"]["H1"]))
    check("no longer flagged review_only", out.get("review_only") is False)

    # The real consumer must survive the shape end to end — the crash this fix prevents.
    import server as _s
    cards = [{"id": "H1", "confidence_pct": 40, "statement": "x"}]
    _flow, _eff, _boost, _post = _s._attach_solution_flow(
        {**it, "validate": {"confidence": {}}, "confidence_pct": 40}, cards)
    check("_attach_solution_flow does not raise on the real shape", isinstance(_flow, list))
    check("an aligned+evidenced solution raises the hypothesis confidence",
          cards[0]["confidence_pct"] > 40, str(cards[0].get("confidence_pct")))


def g5_confidence_not_saturated():
    """The displayed confidence must MOVE with the evidence.

    It used to CLAMP the pass-rate into the band: `max(lo, min(hi, pr*100))`. The medium band is
    (55, 76), a causal verdict is structurally capped at "medium", and a healthy pass-rate is
    ~0.82+ — so essentially every initiative rendered exactly 76%, a number that looked precise
    and carried no information."""
    print("G5 — confidence is not saturated")
    from initiatives.store import _conf_pct_for
    vals = [_conf_pct_for("medium", p) for p in (0.60, 0.70, 0.80, 0.90, 1.0)]
    check("medium varies with the pass-rate", len(set(vals)) >= 4, str(vals))
    check("it is monotonic", vals == sorted(vals), str(vals))
    check("it stays inside the medium band", 55 <= min(vals) and max(vals) <= 76, str(vals))
    # The band anchor is the whole reason bands exist — a medium verdict must never read as high.
    check("a perfect medium still cannot reach the high band",
          _conf_pct_for("medium", 1.0) < _conf_pct_for("high", 0.55),
          f"medium@1.0={_conf_pct_for('medium', 1.0)} high@0.55={_conf_pct_for('high', 0.55)}")
    check("a manual result with no label and no rate has NO confidence",
          _conf_pct_for(None, None) is None)


def g4_scrape_ordering():
    """The whole ordering guarantee lived in browser JS, and every exit path from that loop
    dispatched the investigation anyway — including on KG-ingest failure."""
    print("G4 — scrape ordering is server-side")
    import server
    check("a bounded give-up is reported as `partial`, not `complete`",
          'sync["status"] = "partial"' in inspect.getsource(server._read_scrape_kg_worker))
    st = inspect.getsource(server._scrape_kg_public_status)
    check("status exposes an explicit `ready` flag", '"ready":' in st)
    check("`ready` means complete, not merely finished", 'sync.get("status") == "complete"' in st)
    check("pending rows are surfaced", '"pending_rows"' in st)
    g = inspect.getsource(server._await_scrape_in_kg)
    check("gate ticks the coordinator (it is poll-driven)", "_webscrape_kg_tick()" in g)
    check("gate detects a superseding scrape", "superseded by another scrape" in g)
    check("gate is bounded", "SCRAPE_GATE_MAX_WAIT_SEC" in g)
    check("gate never raises", "except Exception" in g)
    check("no scrape commissioned -> ready", server._await_scrape_in_kg("")["ready"] is True)
    check("request model accepts require_scrape_id", "require_scrape_id" in inspect.getsource(server.InvestigateReq))
    src = inspect.getsource(server)
    check("investigate waits on it", "_await_scrape_in_kg(req.require_scrape_id" in src)
    check("an undrained scrape degrades honestly rather than failing the run",
          "Proceeding without the full scrape" in src)


def main():
    print("=" * 72)
    print("Phase 7/8 verification — cleanup, access paths, confidence, scrape ordering")
    print("=" * 72)
    for fn in (g1_correlations_deleted, g2_indexes, g3_confidence_chain, g4_scrape_ordering,
               g5_confidence_not_saturated):
        try:
            fn()
        except Exception as e:                                        # noqa: BLE001
            FAILS.append(f"{fn.__name__} raised")
            print(f"  FAIL {fn.__name__} raised {type(e).__name__}: {e}")
    print("=" * 72)
    print(f"{CHECKS[0]} checks, {len(FAILS)} failed")
    if FAILS:
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
