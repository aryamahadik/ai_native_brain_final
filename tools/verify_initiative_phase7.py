"""Phase 7/8 gate — dead code, access paths, confidence propagation, scrape ordering.

Pure: no LLM, no network. Touches the live DB only to confirm the indexes exist (skipped when
ArcadeDB is unreachable).

    python3 -m tools.verify_initiative_phase7
"""
from __future__ import annotations

import ast
import inspect
import os
import re
import sys
import textwrap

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

    # ...AND THAT NULL MUST SURVIVE THE READ PATH. `_conf_pct_for` correctly returned None, and then
    # `_apply_effective_confidence` overwrote it with a hard 0 on every detail request: its base
    # helper cannot tell "measured as zero" from "never measured", so a blank manual initiative's
    # page rendered a fabricated 0% while the LIST row (which is not materialized for a row with no
    # hypotheses) still showed "—". `ArcMeter`'s `empty` state, which exists for exactly this case,
    # was unreachable on the detail page.
    import server
    blank = {"id": "in_test", "confidence_pct": None, "validate": {"graph": {}, "confidence": {}}}
    server._apply_effective_confidence(blank, [])
    check("a blank initiative's confidence stays UNASSESSED through the read path",
          blank.get("confidence_pct") is None,
          f"confidence_pct became {blank.get('confidence_pct')!r} — a fabricated score")
    # ...while anything with a real measurement still gets the effective value layered on, which is
    # the property §0bb ⑥ added (the list row and the detail page must show the SAME number).
    measured = {"id": "in_test2", "confidence_pct": 71, "validate": {"graph": {}, "confidence": {}}}
    server._apply_effective_confidence(measured, [])
    check("a measured initiative still gets its effective confidence layered on",
          measured.get("confidence_pct") == 71 and measured.get("confidence_base_pct") == 71,
          f"pct={measured.get('confidence_pct')!r} base={measured.get('confidence_base_pct')!r}")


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


def g6_worth_rollup():
    """Decide's worth verdict must have ONE source of truth.

    The card rendered its verdict LABEL from a browser-side roll-up of the attachments
    (`deriveVerdict`) but coloured the dot beside that label from `sol.worth`, which no backend
    path set — so the dot fell back to neutral on every card, including ones the roll-up called
    "worth it". A label and its own dot disagreeing is worse than either being absent.
    """
    print("G6 — solution worth roll-up")
    import server
    roll = server._solution_worth_rollup

    check("no attachments => NO band (absence of evidence is not a negative verdict)",
          roll([]) == {}, str(roll([])))
    check("single band is carried with its score",
          roll([{"worth": "yellow", "worth_score": 0.6}]) == {"worth": "yellow", "worth_score": 0.6})
    check("best band wins (green over yellow over grey over red)",
          roll([{"worth": "red"}, {"worth": "green"}, {"worth": "yellow"}])["worth"] == "green")
    check("red only wins when it is alone", roll([{"worth": "red"}])["worth"] == "red")
    check("the score follows the WINNING band, not the last one",
          roll([{"worth": "red", "worth_score": 0.1},
                {"worth": "green", "worth_score": 0.9}])["worth_score"] == 0.9)
    check("an unknown band is treated as grey, not dropped",
          roll([{"worth": "chartreuse"}])["worth"] == "chartreuse")

    # The ranking MUST match the browser's, or the dot and the label diverge again.
    dv = open("frontend/components/initiatives/DecideView.js").read()
    m = re.search(r"const rank = \{([^}]*)\}", dv)
    ui_rank = dict((k.strip().strip("'\""), int(v)) for k, v in
                   (p.split(":") for p in m.group(1).split(",") if ":" in p))
    check("server ranking == DecideView ranking", server._WORTH_RANK == ui_rank,
          f"{server._WORTH_RANK} vs {ui_rank}")

    # Adding a field to the card builder is invisible until the build version is bumped — every
    # existing initiative keeps serving the cached cards it already has.
    check("the Decide build version was bumped for the new card field",
          server._DEC_BUILD_VERSION >= 5, str(server._DEC_BUILD_VERSION))
    check("the card builder emits the roll-up",
          "_solution_worth_rollup(atts)" in inspect.getsource(server._build_initiative_solutions))


def g7_measure_permission():
    """`initiative.measure_act` was in the catalog AND granted by the Engineer preset, while every
    measure endpoint checked only `launch.take_reading` — a permission checked by zero endpoints,
    and a preset that promised an ability the backend refused."""
    print("G7 — measure permission is honoured, not merely catalogued")
    from iam import authz
    import server

    check("require_any exists", hasattr(authz, "require_any"))
    check("require_any rejects an empty permission list",
          _raises(lambda: authz.require_any()))

    src = inspect.getsource(server)
    check("no measure endpoint checks take_reading alone",
          'require("launch.take_reading")' not in src)
    check("all five measure endpoints accept either grant",
          src.count('require_any("launch.take_reading", "initiative.measure_act")') == 5,
          str(src.count('require_any("launch.take_reading", "initiative.measure_act")')))

    # The key is no longer dead: the shipped Engineer preset must satisfy the gate.
    pe = open("frontend/components/iam/PermissionEditor.js").read()
    eng = re.search(r"engineer:\s*\[([^\]]*)\]", pe).group(1)
    check("the Engineer preset grants measure_act", "initiative.measure_act" in eng)

    # UI must not offer a button the backend will refuse (the invariant canEdit's own comment states)
    ip = open("frontend/components/initiatives/InitiativesPage.js").read()
    m = re.search(r"canAct=\{([^}]*)\}", ip)
    check("canAct no longer includes canEdit (ticket ownership != baseline authority)",
          "canEdit" not in m.group(1), m.group(1).strip())
    check("canAct mirrors the backend's two grants",
          "launch.take_reading" in m.group(1) and "initiative.measure_act" in m.group(1))


def g8_dead_code_and_unbound():
    print("G8 — dead renderers and the unbound-local trap")
    import server
    hv = open("frontend/components/initiatives/HypothesesView.js").read()
    # It read h.mechanism (never set by any card path) AND split it as a STRING while R8 emits an
    # ARRAY — so "fixing" the projection would have crashed the view instead of rendering anything.
    check("the dead PROPOSED MECHANISM block is gone", "PROPOSED MECHANISM" not in hv)
    # Assert the dangerous CODE, not the identifier — the explanatory comment that replaced the
    # block necessarily names `h.mechanism`, and a substring test would fail on the documentation
    # of the very bug it guards. (Strip comments first, then look for a real reference.)
    code = re.sub(r"/\*.*?\*/", "", hv, flags=re.S)
    code = "\n".join(re.sub(r"//.*$", "", ln) for ln in code.split("\n"))
    check("no live code reads h.mechanism", "h.mechanism" not in code)
    check("the mechanismSteps const is gone", "mechanismSteps" not in code)
    check("the causal chain is still rendered", "CausalChainSection" in hv)

    # `it` must be bound before BOTH try blocks, else the solution builder dies on UnboundLocalError
    # into its own swallowing handler and the initiative is created with no solution cards.
    fn = inspect.getsource(server._build_initiative_cards)
    tree = ast.parse(textwrap.dedent(fn)).body[0]
    first_try = next(i for i, n in enumerate(tree.body) if isinstance(n, ast.Try))
    pre = [i for i, n in enumerate(tree.body)
           if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "it" for t in n.targets)]
    check("`it` is bound before the first try block", bool(pre) and pre[0] < first_try,
          f"binding at {pre[:1]}, first try at {first_try}")


def g9_overview_reads_the_ledger():
    """Overview rendered its solution count off `data.solutions` — a cache that EVERY solution
    mutation deliberately empties — so attaching one post-initiative signal made Overview say
    "Solutions 0" while Decide showed 5."""
    print("G9 — Overview does not count off an invalidatable cache")
    ip = open("frontend/components/initiatives/InitiativesPage.js").read()
    check("Overview falls back to solutions_src",
          "data.solutions_src" in ip and "data.solutions && data.solutions.length" in ip)
    from initiatives import store
    check("solutions_src is on the detail projection",
          '"solutions_src"' in inspect.getsource(store._shape)
          or "solutions_src" in inspect.getsource(store._shape))
    # and the invalidation itself must stay — a stale card set outliving the ledger is the worse bug
    check("the ledger mutators still clear the card cache",
          '"pz": 0' in inspect.getsource(store.attach_signal_to_solution))


def g10_build_pin_has_a_reader():
    """`brain/build_stamp.py` had FIVE writers and ZERO readers.

    It exists specifically to tell "this record was deleted" apart from "the whole id space was
    re-minted under me". With nobody reading it, a corpus replacement showed up as N silent
    "record not found" drops across every surface. MEASURED on this workspace: 12,225 of 12,284
    refs (99.5%) across 82 persisted investigation payloads no longer resolve, and the records are
    unrecoverable — their text is absent from the current graph. Naming it once is the fix; there is
    no migration that can bring the rows back.
    """
    print("G10 — the build stamp is actually read")
    from initiatives import store
    import server

    check("initiatives pin the build at creation",
          '"build_pin": _build_pin()' in inspect.getsource(store.create_from_investigation))
    check("the pin is projected so a reader can see it",
          'out["build_pin"]' in inspect.getsource(store._shape))
    check("a reader compares it", hasattr(store, "build_pin_status"))

    cur = {"build_id": "b1", "content_rev": 1, "id_space": "v2"}
    import unittest.mock as _m
    with _m.patch.object(store, "_build_pin", return_value=cur):
        class _BS:
            @staticmethod
            def current(_db=None): return cur
        import sys as _s
        _real = _s.modules.get("brain.build_stamp")
        _s.modules["brain.build_stamp"] = _BS
        try:
            st = lambda pin: store.build_pin_status({"build_pin": pin} if pin else {})["state"]
            check("a matching pin reads current", st(cur) == "current")
            # "no pin" must NEVER read as current — that is the false guarantee build_stamp's own
            # docstring says a caller must not make.
            check("no pin reads unknown, not current", st(None) == "unknown", st(None))
            check("a different build reads rebuilt",
                  st({**cur, "build_id": "other"}) == "rebuilt")
            check("a different id space reads id_space_mismatch",
                  st({**cur, "id_space": "v1"}) == "id_space_mismatch")
        finally:
            if _real is not None:
                _s.modules["brain.build_stamp"] = _real
            else:
                _s.modules.pop("brain.build_stamp", None)

    # the detail endpoint must surface it, and MUST NOT clobber the doc's own build_status
    src = inspect.getsource(server.get_initiative_ep)
    check("the detail endpoint surfaces the pin", 'it["graph_pin"]' in src)
    check("it does not clobber the doc's own build_status (the card-build spinner)",
          'it["build_status"] =' not in src)

    # an unresolvable page must be REPORTED, not rendered as an empty page under a confident count
    rec = inspect.getsource(server.cluster_records_ep) if hasattr(server, "cluster_records_ep") else ""
    if not rec:
        rec = inspect.getsource(server)
    check("unresolved rows are counted on the page", '"unresolved_on_page"' in rec)
    check("a fully-dead page is flagged as a stale snapshot", '"stale_snapshot"' in rec)


def _raises(fn):
    try:
        fn(); return False
    except Exception:                                                 # noqa: BLE001
        return True


def main():
    print("=" * 72)
    print("Phase 7/8 verification — cleanup, access paths, confidence, scrape ordering")
    print("=" * 72)
    for fn in (g1_correlations_deleted, g2_indexes, g3_confidence_chain, g4_scrape_ordering,
               g5_confidence_not_saturated, g6_worth_rollup, g7_measure_permission,
               g8_dead_code_and_unbound, g9_overview_reads_the_ledger,
               g10_build_pin_has_a_reader):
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
