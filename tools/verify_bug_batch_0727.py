"""Gate for the 2026-07-27 reported-bug batch.

Pure: no LLM, no network. A live DB is used only where a claim is ABOUT live data (skipped when
ArcadeDB is unreachable, so this stays runnable offline).

    python3 -m tools.verify_bug_batch_0727

Every gate here exists because the defect ALREADY SHIPPED and failed silently — the data was
present and simply never reached the surface that needed it.
"""
from __future__ import annotations

import inspect
import os
import re
import sys
from datetime import datetime, timedelta, timezone

os.environ.setdefault("AUTH_REQUIRED", "0")
os.environ.setdefault("BRAIN_DB", "atmos_kg")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def _read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


# ── G1 ───────────────────────────────────────────────────────────────────────────────────
def g1_overview_metrics():
    """Overview rendered ONE "—" where four metrics belong.

    `metric_set` has two shapes: v2 named keys ({northstar, supporting[], external}) and v3 — what
    the allocator actually ships — an ordered `slots` ARRAY. The reader knew only v2, so on a live
    payload `defs` was [undefined] AND, because `mset` is truthy, the bare-metric fallback below it
    was unreachable. Not "supporting missing": ALL metrics missing, external included.
    """
    print("G1 — Overview reads the metric_set shape that actually ships")
    src = _read("frontend/components/initiatives/InitiativesPage.js")
    check("v3 slots take precedence",
          "Array.isArray(mset.slots) && mset.slots.length" in src)
    check("the v2 branch is now guarded so it cannot swallow the fallback",
          "mset && (mset.northstar || mset.supporting || mset.external)" in src)
    check("the external_web role is normalised", 'm.role === "external_web" ? "external"' in src)
    check("no comparison against the un-normalised role survives",
          'm.role === "external"' not in src)

    ms = _read("frontend/components/initiatives/MeasureView.js")
    check("MeasureView has the same v3 precedence",
          "Array.isArray(mset.slots) && mset.slots.length" in ms)
    check("MeasureView labels the external_web role", "external_web: 'External'" in ms)

    # The reader must produce 4 cards from the real v3 shape and still handle v2 + bare.
    v3 = {"tracking_metric": {"metric_name": "NS", "metric_set": {"version": 3, "slots": [
        {"slot_id": "main", "role": "northstar", "metric_name": "NS", "value_display": "72.3%"},
        {"slot_id": "s1", "role": "supporting", "metric_name": "S1", "value_display": "32.9%"},
        {"slot_id": "s2", "role": "supporting", "metric_name": "S2", "value_display": "42.9%"},
        {"slot_id": "ext", "role": "external_web", "metric_name": "Ext", "value_display": "8"},
    ]}}}

    def read(data):
        tm = (data or {}).get("tracking_metric") or {}
        mset = tm.get("metric_set") if isinstance(tm.get("metric_set"), dict) else None
        if mset and isinstance(mset.get("slots"), list) and mset["slots"]:
            defs = mset["slots"]
        elif mset and (mset.get("northstar") or mset.get("supporting") or mset.get("external")):
            defs = [mset.get("northstar"), *(mset.get("supporting") or []),
                    *([mset["external"]] if mset.get("external") else [])]
        elif tm.get("metric_name"):
            defs = [{**tm, "role": "northstar", "slot_id": "main"}]
        else:
            defs = []
        return [m for m in defs if m and m.get("metric_name")]

    check("v3 payload yields all four cards", len(read(v3)) == 4, str(len(read(v3))))
    v2 = {"tracking_metric": {"metric_name": "NS", "metric_set": {
        "version": 2, "northstar": {"metric_name": "NS"},
        "supporting": [{"metric_name": "S1"}], "external": {"metric_name": "E"}}}}
    check("v2 payload still works", len(read(v2)) == 3, str(len(read(v2))))
    bare = {"tracking_metric": {"metric_name": "Only"}}
    check("a bare metric with no set still renders", len(read(bare)) == 1)
    # The exact regression: an EMPTY metric_set must not shadow the bare-metric fallback.
    shadow = {"tracking_metric": {"metric_name": "Only", "metric_set": {"version": 3, "slots": []}}}
    check("an empty metric_set no longer swallows the north-star mirror",
          len(read(shadow)) == 1, str(len(read(shadow))))


# ── G2 ───────────────────────────────────────────────────────────────────────────────────
def g2_breadcrumb():
    """The back button's LABEL was the duplicate "Initiatives" — one element, both complaints.

    `previousLabel` comes from the nav-stack entry, and every entry is stamped with
    NAV_LABELS[activeSection], which does not change while drilling list -> initiative -> solution.
    """
    print("G2 — the topbar back button is gone with its duplicate label")
    tb = _read("frontend/components/TopBar.js")
    check("the back button element is removed", "topbar__back" not in tb)
    check("its history import is removed", "navBack" not in tb and "useNavStack" not in tb)
    check("the crumb trail is untouched", 'className="crumb"' in tb)
    check("no dangling nav reference", not re.search(r"\bnav\.", tb))
    # navStack is shared — removing the button must not remove the module.
    check("lib/navStack survives for its other consumers",
          os.path.exists("frontend/lib/navStack.js"))
    others = [p for p in ("frontend/app/AppShell.js", "frontend/components/IntegrationsPage.js",
                          "frontend/components/settings/SettingsPage.js",
                          "frontend/components/act/TaskDrawer.js")
              if "navStack" in _read(p)]
    check("its other importers still reference it", len(others) >= 3, str(others))


# ── G3 ───────────────────────────────────────────────────────────────────────────────────
def g3_initiative_list_invalidation():
    """Every tagging surface cached the initiative list and nothing told it a row was deleted.

    Live chat and calendar fetched once on mount with [] deps — and LiveChatPage is deliberately
    kept ALIVE across section switches, so its picker went on offering a deleted initiative until
    a full remount. That is exactly why switching threads "fixed" it.
    """
    print("G3 — one invalidation channel, honoured by every tagging surface")
    api = _read("frontend/lib/initiativesApi.js")
    check("the channel exists", "INITIATIVES_CHANGED" in api and "onInitiativesChanged" in api)
    check("delete fires it", "notifyInitiativesChanged('deleted')" in api)
    check("create fires it", "notifyInitiativesChanged('created')" in api)
    check("the subscriber returns an unsubscribe", "removeEventListener" in api)

    lc = _read("frontend/components/livechat/LiveChatPage.js")
    check("live chat subscribes", "onInitiativesChanged(load)" in lc)
    cal = _read("frontend/components/calendar/CalendarPage.js")
    check("calendar (and therefore the meeting picker) subscribes",
          "onInitiativesChanged(loadInits)" in cal)
    # Strip comments first: the fix is documented in prose that QUOTES the old guard, so a raw
    # substring test fails on its own explanation (the third time this trap has fired today).
    pg = re.sub(r"//.*$", "", _read("frontend/components/pages/PageEditor.js"), flags=re.M)
    check("pages refetches on every open instead of caching once",
          "if (tagInits === null)" not in pg)

    btn = _read("frontend/components/assistant-ui/generate-initiative-button.tsx")
    check("the generate button subscribes", "onInitiativesChanged" in btn)
    # It must react ONLY to delete: this button is what CREATES, so reacting to every reason would
    # wipe the freshly-built initiative the instant it appeared.
    check("the generate button reacts only to a delete",
          'd?.reason !== "deleted"' in btn)
    check("it clears the state that short-circuits the click",
          'setStatus("idle")' in btn and "setInitiative" in btn)


# ── G4 ───────────────────────────────────────────────────────────────────────────────────
def g4_temporal_evidence():
    """R8 could order facts but not judge their AGE, and saw a closed incident as a point-fact.

    An absolute ISO date with no reference point is unjudgeable; `signal_timestamp` returns the
    EARLIEST time, so a Sentry issue that ran 2025-05-07 -> 2025-05-22 and closed reached the model
    as a bare "@2025-05-07". That is what makes "a pre-existing 2025 issue resurfaced" writable.
    """
    print("G4 — evidence carries age, interval and a now-anchor")
    from brain.read import investigate as inv

    src = inspect.getsource(inv)
    check("facts carry an end_time", '"end_time":' in src)
    check("facts carry a lifecycle state", '"state": state' in src)
    check("the user message anchors TODAY", '"TODAY IS: ' in src)
    check("the user message states the evidence span", "EVIDENCE SPAN:" in src)
    sysd = inv._SYSTEM
    check("dates must come from a dated record",
          "EVERY DATE YOU WRITE MUST COME FROM A DATED RECORD" in sysd)
    check("a resolved record is not to be presented as ongoing",
          "resolved/closed describes a FINISHED episode" in sysd)
    check("the resurfaced hedge is constrained, not banned outright",
          "resurfaced" in sysd and "only acceptable when a dated record" in sysd)

    now = datetime(2026, 7, 27, tzinfo=timezone.utc)
    check("_age_days computes whole days",
          inv._age_days((now - timedelta(days=437)).isoformat(), now) == 437)
    check("_age_days tolerates a naive timestamp",
          inv._age_days("2025-05-07T00:00:00", now) is not None)
    check("_age_days returns None on junk", inv._age_days("not-a-date", now) is None)
    check("_age_days never returns a negative age",
          inv._age_days((now + timedelta(days=5)).isoformat(), now) == 0)

    # rendering: a POINT record renders as a point; an INTERVAL record shows both ends.
    _pt = "2025-04-03T10:40:38"
    _expect = inv._age_days(_pt, now)          # computed, not hardcoded — a literal drifts
    point = [{"ref": "F1", "source": "sentry/events", "label": "boom", "quote": "",
              "time": _pt, "end_time": None, "state": ""}]
    line = inv._fmt_facts(point, now)
    check("a point record shows its age", f"({_expect}d ago)" in line, line)
    check("a point record shows no interval", "last seen" not in line, line)

    interval = [{"ref": "F1", "source": "sentry/issues", "label": "boom", "quote": "",
                 "time": "2025-05-07T00:00:00", "end_time": "2025-05-22T00:00:00",
                 "state": "resolved"}]
    line2 = inv._fmt_facts(interval, now)
    check("an interval record shows its end", "last seen 2025-05-22" in line2, line2)
    check("a closed record shows its status", "status=resolved" in line2, line2)
    # end == start is not an interval; rendering it twice is noise, not information.
    same = [{"ref": "F1", "source": "s", "label": "l", "quote": "",
             "time": "2025-05-07T00:00:00", "end_time": "2025-05-07T00:00:00", "state": ""}]
    check("a zero-length interval is not rendered twice",
          "last seen" not in inv._fmt_facts(same, now))


# ── G5 ───────────────────────────────────────────────────────────────────────────────────
def g5_telemetry_reaches_r8():
    """The SHIPPED investigator never passed `event_scan`, so TELEMETRY EVIDENCE was always
    "(no telemetry scanned)" and R8 reasoned from documents alone — while the scan had already
    been computed and stashed on ctx."""
    print("G5 — telemetry actually reaches the hypothesiser")
    from brain.read.agentic import tools as T
    src = inspect.getsource(T)
    check("the agentic kernel passes event_scan",
          "event_scan=getattr(ctx, \"event_scan\", None)" in src)
    from brain.read import investigate as inv
    sig = inspect.signature(inv.investigate)
    check("investigate still accepts it as a keyword", "event_scan" in sig.parameters)
    # and the pack must actually build E-refs when it is supplied
    pack = inv.build_evidence_pack.__doc__ or ""
    check("the pack documents the E-ref path", "E1..En" in pack or "event_scan" in pack)



# ── G6 ───────────────────────────────────────────────────────────────────────────────────
def g6_solutions_endpoint_is_a_read():
    """GET /solutions made a LIVE LLM CALL on every read.

    `_resolve_post_action_tie` caches its verdict to disk, but the read path only returned the
    cached value when it NAMED a candidate — so `""` ("this is a different fix"), the jury's most
    common answer, never satisfied it and the ~5-8s LLM was re-asked on EVERY page open. MEASURED:
    the endpoint went 6.95s -> 0.05s once a negative verdict counted as a cache hit.
    """
    print("G6 — the solutions GET is a read, not an LLM call")
    import server
    src = inspect.getsource(server._resolve_post_action_tie)
    check("presence of the key is the cache hit, not its truthiness",
          '"solution_id" in hit' in src)
    check("a cached verdict is still validated against the CURRENT options",
          'in {sid for sid, _ in options} else ""' in src)
    check("the docstring records why an empty verdict is a real answer",
          "NOT A CACHE MISS" in src or "not a cache miss" in src.lower())

    # the embed memo that makes the alignment display cheap
    check("_dec_embed is memoised", hasattr(server, "_DEC_EMBED_CACHE"))
    check("the memo is bounded", isinstance(server._DEC_EMBED_CACHE_MAX, int)
          and server._DEC_EMBED_CACHE_MAX > 0)
    esrc = inspect.getsource(server._dec_embed)
    check("a cold-embedder failure is NOT cached", "Only cache a USABLE result" in esrc)
    check("the key is the exact text set", "sha1" in esrc)

    # the per-proposal alignment must not re-embed the stable candidate set
    asrc = inspect.getsource(server._post_solution_alignment)
    check("candidates are embedded separately from the proposal",
          "cand_vecs = _dec_embed(" in asrc and "stmt_vecs = _dec_embed([stmt])" in asrc)

    # memo identity: same texts -> same object, different texts -> recomputed
    server._DEC_EMBED_CACHE.clear()
    calls = [0]
    import memory.embed as _me
    real = _me.embed_many
    _me.embed_many = lambda ts: (calls.__setitem__(0, calls[0] + 1) or [[0.1] * 4 for _ in ts])
    try:
        a = server._dec_embed(["x", "y"])
        b = server._dec_embed(["x", "y"])
        c = server._dec_embed(["x", "z"])
        check("identical texts hit the memo", calls[0] == 2, f"{calls[0]} embed call(s)")
        check("the memo returns the same vectors", a is b)
        check("different text recomputes", c is not a)
    finally:
        _me.embed_many = real
        server._DEC_EMBED_CACHE.clear()


# ── G7 ───────────────────────────────────────────────────────────────────────────────────
def g7_accepted_proposal_becomes_a_real_task():
    """An accepted proposal became a task titled after the PAGE it came from, with an empty body.

    `label` is the source's name; `proposal_statement` is the normalized intervention — the review
    row carries BOTH and the frontend sent the wrong one. And the body came from
    `drafting.draft_from_signal`, a pure template whose docstring says the LLM is "an OPEN SEAM
    (unused in v1)" — it returns no description/overview/acceptance at all, and the Act drawer
    renders exactly those, so the ticket was visually title-only.
    """
    print("G7 — an accepted proposal becomes a real, grounded task")
    dv = _read("frontend/components/initiatives/DecideView.js")
    check("the intervention is sent, not the page title",
          "statement: a.proposal_statement || a.label" in dv)
    check("the page title is only the FALLBACK", "a.proposal_statement ||" in dv)

    from act import api_routes as ar, drafting
    src = inspect.getsource(ar)
    check("the accept path grounds on the proposal's OWN solution",
          's.get("id") == (req.solution_id or "")' in src)
    check("a body writer exists", hasattr(ar, "_spawn_task_body"))
    check("it is called on BOTH create paths", src.count("_spawn_task_body(iid, task[\"id\"]") == 2,
          str(src.count("_spawn_task_body(iid, task[\"id\"]")))

    bsrc = inspect.getsource(ar._spawn_task_body)
    check("it reuses the existing generator", "_decompose_solution(" in bsrc)
    check("it runs off-request (the click must not block on an LLM)",
          "threading.Thread" in bsrc and "daemon=True" in bsrc)
    check("the worker re-binds the workspace (a thread inherits no contextvars)",
          "actx.set_active(db, kg, wid, user)" in bsrc)
    check("it never overwrites a body someone already wrote",
          'if not (t.get("description") or "").strip():' in bsrc)
    check("a multi-step decomposition is rendered as the plan, not truncated to one step",
          "Implementation plan" in bsrc)
    check("it never raises into the request", "never fatal" in bsrc)

    # the template really does produce nothing — that is why the writer is needed
    d = drafting.draft_from_signal({}, {}, {"signal_id": "s", "label": "do the thing", "detail": ""})
    check("the old template supplies no task body",
          not (d.get("description") or d.get("overview") or d.get("acceptance")), str(sorted(d.keys())))



# ── G8 ───────────────────────────────────────────────────────────────────────────────────
def g8_unresolvable_evidence_is_visible():
    """`resolved` was computed and then DROPPED before the UI could use it.

    `_freeze_evidence_catalog` sets it per ref precisely because "a ref with a node_id that the KG
    could not resolve is NOT the same as a ref that never had one, and they must not render alike"
    — then `_resolve_evidence_items` built the UI row without it, so they rendered alike anyway.
    """
    print("G8 — an unresolvable evidence row says so")
    import server
    src = inspect.getsource(server._resolve_evidence_items)
    check("the UI row carries `resolved`", '"resolved":' in src)
    check("a ref with NO node_id reports None, not False",
          'if c.get("node_id") else None' in src)

    rows = server._resolve_evidence_items(
        ["F1", "F2", "E1"],
        {"F1": {"claim": "a", "node_id": "n1", "resolved": True},
         "F2": {"claim": "b", "node_id": "n2", "resolved": False},
         "E1": {"claim": "c", "source": "telemetry"}})
    by = {r["ref"]: r for r in rows}
    check("a live record is resolved=True", by["F1"]["resolved"] is True)
    check("a dead record is resolved=False", by["F2"]["resolved"] is False)
    check("a telemetry aggregate is resolved=None (it never had a node)",
          by["E1"]["resolved"] is None)

    hv = _read("frontend/components/initiatives/HypothesesView.js")
    check("the UI renders a MISSING badge", "MISSING" in hv)
    # It must key on `=== false` — `!item.resolved` would also flag every telemetry row.
    check("it flags only an explicit False, never a missing node id",
          "item.resolved === false" in hv)


# ── G9 ───────────────────────────────────────────────────────────────────────────────────
def g9_casefile_sweep():
    """The lazy freshness check is thread-scoped, so artifacts of threads nobody reopened kept
    advertising themselves as live. The sweep asks them all, under the SAME rule."""
    print("G9 — the case-file staleness sweep")
    from tools import sweep_stale_casefiles as sw
    src = inspect.getsource(sw)
    check("it reuses the lazy path's own presence check", "freshness._present(nids)" in src)
    check("it reuses the lazy path's own threshold", "freshness.FRESH_MAX_MISSING" in src)
    check("it reuses the lazy path's own writer", "freshness.mark_stale(" in src)
    check("it never invalidates when the KG is unreachable", "if not reachable:" in src)
    check("it is a DRY RUN unless --apply", '"--apply", action="store_true"' in src)
    # The trap that made the first version report nothing: node_ids arrives as a JSON STRING.
    check("ids are read through get_case_file, not raw SQL",
          "casefile.get_case_file(" in src and "SELECT handle, version, stale FROM" in src)
    check("the JSON-string trap is documented", "JSON STRING" in src)


def main():
    print("=" * 72)
    print("2026-07-27 bug batch — metrics, breadcrumb, list invalidation, temporal evidence")
    print("=" * 72)
    for fn in (g1_overview_metrics, g2_breadcrumb, g3_initiative_list_invalidation,
               g4_temporal_evidence, g5_telemetry_reaches_r8,
               g6_solutions_endpoint_is_a_read, g7_accepted_proposal_becomes_a_real_task,
               g8_unresolvable_evidence_is_visible, g9_casefile_sweep):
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
