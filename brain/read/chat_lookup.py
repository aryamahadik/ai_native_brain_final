"""
brain.read.chat_lookup — FRESH, funnel-scoped data lookup for a chat data-question when the thread
has no cached investigation scope (e.g. a brand-new chat).

Flow: intelligent_scan(query, survivor_ids=[]) does the TOPIC-FIRST funnel selection (the LLM picks
the query's funnel topics — both success & failure sides — so a "checkout" question scopes to the
checkout funnel and EXCLUDES off-funnel events like Sign Up) → its scope_records are the relevant,
bounded event set → memory.datalookup.answer_over filters them by the query's dimensions → an EXACT,
grounded, receipt-carrying answer (e.g. successful mixpanel = 63 = Purchase 33 + Add to Cart 30, NOT
the corpus-wide 90). Never the whole corpus, so it scales (topics bound millions → hundreds).

Run as a system-python subprocess (it needs the EmbeddingGemma embedder). The result is CACHED on
(normalized query, KG signature) so re-asking the same question on the same KG returns the IDENTICAL
answer — consistent, no regression. Emits one line: "###CHATLK###<json>".
"""

import re
import json
import hashlib
import argparse
from pathlib import Path

_MARK = "###CHATLK###"

# A FUNNEL/subject qualifier ("checkout drop", "cart abandon", "sign-up flow") → scope by the funnel
# TOPICS (the LLM picks the relevant ones, excluding off-funnel events like Sign Up from a checkout
# question). With NO funnel word, an integration-named query ("all events from stripe") means ALL of
# that integration's events → we scope integration-DIRECT instead (deterministic + complete).
_FUNNEL_RX = re.compile(
    r"\b(checkout|check ?out|cart|funnel|drop(?:ping|ped|s|-?off|out)?|abandon\w*|"
    r"sign[- ]?up|sign[- ]?in|log[- ]?in|onboard\w*|promo\w*|coupon|discount|"
    r"refund\w*|shipping|deliver\w*|conversion|churn|subscrib\w*|upgrade|downgrade)\b", re.I)


def _emit(obj):
    print(_MARK + json.dumps(obj, default=str), flush=True)


def _progress(title, detail=None, kind=None, **extra):
    """A live operation STEP the server relays into the chat's lookup timeline (real-time): a short
    title + an optional detail line + a `kind` (maps to the timeline's LIVE_KIND → proper icon/tool
    label). `extra` carries structured fields (count/count_label/breakdown) that render the rich
    count card + per-type bar breakdown. Defaults kind='step' so an untagged step still renders."""
    step = {"type": "step", "title": title, "detail": detail, "kind": kind or "step"}
    step.update({k: v for k, v in extra.items() if v is not None})
    print(json.dumps(step, default=str), flush=True)


def _norm(q):
    return re.sub(r"\s+", " ", (q or "").strip().lower())


def main():
    import os as _os
    import signal as _signal
    if _os.environ.get("READ_SERVER_SPAWN") == "1":
        _signal.signal(_signal.SIGINT, _signal.SIG_IGN)
    ap = argparse.ArgumentParser()
    ap.add_argument("query", nargs="*")
    ap.add_argument("--thread", default="")
    args = ap.parse_args()
    query = " ".join(args.query).strip()
    if not query:
        _emit({"ok": False, "reason": "empty"})
        return

    _progress("Connecting to the knowledge graph", kind="lk_understand")
    from brain.read import graph, events
    from memory import datalookup, dataquery

    _progress("Loading the graph", kind="lk_understand")
    kg = graph.KG()
    kg.load()
    if kg.looks_empty():
        _emit({"ok": False, "reason": "kg_empty"})
        return
    _progress("Loading the graph",
              f"{kg.stats.get('nodes', 0):,} nodes · {kg.stats.get('signals', 0):,} signals", kind="lk_understand")

    sig = f"{kg.stats.get('nodes')}-{kg.stats.get('edges')}-{kg.stats.get('signals')}"
    cdir = Path(_os.path.expanduser("~/.cache/atmos_kg"))
    try:
        cdir.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    tid = (args.thread or "").strip()
    # SECURITY (SEC-035): sanitize the thread id to a SINGLE safe path component (no '/' or '..' → no
    # path traversal out of the cache dir), matching lookup_agent._cache_path. The db (BRAIN_DB) is
    # folded into the namespaced filename so two workspaces never cross-read each other's cache.
    safe_tid = re.sub(r"[^A-Za-z0-9_-]", "_", tid)[:80] if tid else ""
    _kg_db = re.sub(r"[^A-Za-z0-9_-]", "_", _os.environ.get("BRAIN_DB") or "atmos_kg")[:80] or "atmos_kg"

    def _persist_scope(recs):
        # Persist this fresh scope as the thread's last lookup so a REFERENT follow-up ("out of those
        # which one are which", "of those how many failed") is answered EXACTLY in-process by
        # memory.datalookup — filtering this very set, never re-scanning the corpus.
        if safe_tid and recs:
            blob = json.dumps({"query": query, "records": recs}, default=str)
            # db-namespaced ONLY (isolation): the legacy flat `lookup_events_<tid>.json` re-opened a
            # cross-tenant leak — a colliding client-minted thread id let another workspace read this
            # scope — so the flat dual-write is DROPPED. Every reader now resolves the db-namespaced
            # path (BRAIN_DB / active_kg_db() folded into the filename); a reader miss safely recomputes.
            try:
                (cdir / f"lookup_events_{_kg_db}__{safe_tid}.json").write_text(blob, encoding="utf-8")
            except Exception:
                pass

    # SECURITY (I017/I021): fold the workspace DB (BRAIN_DB, sanitized as _kg_db) into the cache key so
    # two workspaces with a byte-identical (nodes,edges,signals) sig + the same normalized query can
    # NEVER collide → chatlk_ never serves one tenant's cached records/counts to another. Mirrors
    # scope.py's hyp cache, which puts the db first in its key basis for exactly this reason.
    ckey = hashlib.sha1((_kg_db + "|" + _norm(query) + "|" + sig).encode("utf-8")).hexdigest()[:16]
    cpath = cdir / f"chatlk_{ckey}.json"
    # consistency: same query + same KG → return the identical cached answer (and re-pin the thread's
    # lookup scope so a follow-up referent still works after a cache hit)
    if cpath.exists():
        try:
            _progress("Reusing the cached result", "same question · same graph")
            cached = json.loads(cpath.read_text(encoding="utf-8"))
            _persist_scope(cached.get("records") or [])
            print(_MARK + json.dumps(cached, default=str), flush=True)
            return
        except Exception:
            pass

    # which integrations actually carry EVENTS (data-driven — the event engine below only covers these;
    # the other ~11 are record-only: jira / zendesk / slack / notion / …).
    event_ids = sorted(events._event_signal_ids(kg))
    _ev_ints = set()
    for _s in event_ids[:1500]:
        _r = events._record(kg, _s)
        if _r and _r.get("integration"):
            _ev_ints.add(_r["integration"])
    _named = [i for i in datalookup.INTEGRATIONS if re.search(rf"\b{re.escape(i)}\b", query.lower())]
    _record_named = [i for i in _named if i not in _ev_ints]   # named tools that are records, not events
    _record_kw = bool(re.search(
        r"\b(tickets?|issues?|messages?|files?|pages?|comments?|prs?|pull[- ]?requests?|docs?|documents?|"
        r"cards?|threads?|conversations?|incidents?|tasks?|stories?|epics?|channels?)\b", query, re.I))
    # AGENTIC ALL-18 PATH: a record-only tool, a record-type ask with no event tool, or a multi-tool
    # query → the multi-step lookup agent (search_records / count / breakdown / multi_integration over
    # the FULL corpus, reasoning step by step). The event engine below only handles the 7 event tools.
    _use_agent = bool(_record_named) or (_record_kw and not any(i in _ev_ints for i in _named))
    if _use_agent:
        _progress("Searching across your integrations", "agentic multi-step lookup over all 18 tools", kind="lk_search")
        from brain.read import lookup_agent
        from brain import config as _cfg
        _cfg.LOOKUP_AGENT_MAX_STEPS = max(int(getattr(_cfg, "LOOKUP_AGENT_MAX_STEPS", 4) or 4), 6)

        class _Cap:   # capture the agent's stages/tool-calls → chat timeline, and its final answer
            def __init__(self):
                self.result = None
            def stage(self, st, ti, ic, status="done", cot="", detail=None, **ex):
                if ti and status != "running":
                    _progress(ti, (cot or "").strip()[:170] or None, kind="lk_search")
                return {}
            def progress(self, *a, **k):
                pass
            def note(self, t):
                _progress("Tool call", str(t)[:180], kind="lk_search")
            def final(self, r):
                self.result = r
            def answer_ready(self, r):
                self.result = r

        cap = _Cap()
        try:
            res = lookup_agent.run(kg, query, cap, "")
            result = (cap.result or res) or {}
            ans = result.get("answer")
        except Exception as e:
            _emit({"ok": False, "reason": "agent_error", "err": str(e)[:160]})
            return
        if not ans:
            _emit({"ok": False, "reason": "no_answer"})
            return
        _total = result.get("total", 0)
        # persist the FULL scoped set so a follow-up referent ('out of those how many from amplitude',
        # 'which integration had the most') is answered EXACTLY from this set — not a fresh corpus scan.
        _scope = result.get("scope_records") or []
        _persist_scope(_scope)
        # the agent's answer is ALREADY a complete, grounded, reasoned summary (its own LLM wrote it
        # over the real records + the question) → stream it VERBATIM, don't re-run it through the chat
        # model (which recompresses + drops the per-tool tables + adds citation-bracket noise).
        out = {"ok": True, "answer_text": ans, "block": ans, "count": _total, "verbatim": True,
               "recipe": "agentic lookup across all 18 integrations", "scope_size": _total,
               "records": _scope}
        try:
            cpath.write_text(json.dumps(out, default=str), encoding="utf-8")
        except Exception:
            pass
        print(_MARK + json.dumps({k: v for k, v in out.items() if k != "records"}, default=str))
        return

    try:
        named = _named
        funnel = bool(_FUNNEL_RX.search(query))
        # an EXISTENCE check naming an integration ("does mixpanel have shipping events") scopes to
        # the INTEGRATION (then checks the event type) — NOT the type's funnel topics, so the answer
        # is "mixpanel has 0 shipping events" not "shipping isn't in mixpanel's scope".
        # A NAMED integration ALWAYS scopes DIRECT (all of that tool's events, both outcomes) — never
        # the funnel TOPIC path, which is outcome-BIASED (a "successful events" query picks only the
        # success-side topics → 118, missing the 62 failures → a follow-up for failures sees 0). Direct
        # is COMPLETE; answer_over then filters by outcome/theme, so "mixpanel checkout failures" finds
        # the 62. The funnel topic path is for un-named cross-tool funnel questions only.
        direct = bool(named)
        if direct:
            # INTEGRATION-DIRECT: a named integration with NO funnel qualifier ("all events from
            # stripe", "successful posthog events") means ALL of that integration's events. Scope them
            # directly + dedup — DETERMINISTIC (no LLM topic lottery → consistent run-to-run) and
            # COMPLETE (includes the FAILURE side the funnel topic-selection kept dropping). The
            # query's outcome/name/version filters are applied afterwards by answer_over.
            _progress("Scoping the events", f"all {', '.join(named)} events (direct)", kind="scope")
            raw = [events._record(kg, sid) for sid in event_ids]
            scope_recs = [r for r in raw if r and r.get("integration") in named]
            built = events._build_result(scope_recs, {"method": "chat-lookup integration-direct"})
            recs = built.get("scope_records") or []
            _progress("Scoping the events", f"{len(recs):,} {', '.join(named)} events (direct, deduped)", kind="scope")
        else:
            # FUNNEL: the LLM picks the funnel's topics (both success & failure sides). Non-deterministic
            # per call, so run K times CONCURRENTLY and UNION so the whole funnel is reliably covered.
            _progress("Scanning the event topics", kind="scope")
            topics = events._event_topics(kg, set(event_ids))
            # the shared selector now K-samples + UNIONS + CACHES internally (one source of truth with
            # the investigation) → the whole funnel is reliably covered + consistent run-to-run
            _progress("Selecting your funnel topics", "LLM picks the funnel (K-sampled + cached)", kind="scope")
            selected = events._select_event_topics(query, topics, set()) or set()
            tmap = {t["tid"]: t for t in topics}
            scope = set()
            for sel_tid in selected:      # NOTE: not `tid` — that's the thread id used by _persist_scope
                if sel_tid in tmap:
                    scope.update(tmap[sel_tid]["events"])
            if not scope:
                _emit({"ok": False, "reason": "no_scope"})
                return
            built = events._build_result([events._record(kg, sid) for sid in sorted(scope)],
                                         {"method": "chat-lookup topic-union"})
            recs = built.get("scope_records") or []
            _progress("Selecting your funnel topics", f"{len(recs):,} events in the funnel scope", kind="scope")
    except Exception as e:
        _emit({"ok": False, "reason": "scan_error", "err": str(e)[:160]})
        return

    if not recs:
        _emit({"ok": False, "reason": "no_scope"})
        return

    _persist_scope(recs)

    scope_label = ("a fresh lookup over the knowledge graph" if direct
                   else "a fresh, funnel-scoped lookup over the knowledge graph")
    # ordering/time/superlative/aggregation ("latest by time", "5 most recent") → the dynamic engine
    # (plan → deterministic execute → grounded render); a plain count/filter stays on the flat path.
    if dataquery.needs_dynamic(query):
        # stream the model's PLAN + EXECUTE as live timeline steps ('how it's executing')
        ans = dataquery.answer_dynamic(recs, query, scope_label=scope_label, source="fresh",
                                       on_step=lambda k, t, d: _progress(t, d, k))   # carry the step KIND through
    else:
        _progress("Counting & breaking down", f"{len(recs):,} scoped events", kind="lk_count")
        ans = datalookup.answer_over(recs, query, scope_label=scope_label, source="fresh")
    if not ans:
        _emit({"ok": False, "reason": "no_answer"})
        return
    # enrich the LIVE 'Counting' step (merges by title on the frontend) with the computed count +
    # per-type breakdown → the timeline renders the rich count card + a bar breakdown, not just text.
    try:
        _bn = ans.get("by_name") or []
        _total = ans.get("count")
        if _total is not None:
            _progress("Counting & breaking down",
                      f"{_total} event{'s' if _total != 1 else ''}", kind="lk_count",
                      count=_total, count_label="events",
                      breakdown=([{"l": n, "v": c} for n, c in _bn] if _bn and len(_bn) > 1 else None))
    except Exception:
        pass

    out = {"ok": True, "block": ans["block"], "answer_text": ans.get("answer_text"),
           "count": ans["count"], "recipe": ans["recipe"], "scope_size": ans["scope_size"],
           # records carried so a cache HIT can re-pin the thread's lookup scope for referents
           "records": recs}
    try:
        cpath.write_text(json.dumps(out, default=str), encoding="utf-8")
    except Exception:
        pass
    # the emitted line to the server stays lean — it only needs answer_text
    print(_MARK + json.dumps({k: v for k, v in out.items() if k != "records"}, default=str))


if __name__ == "__main__":
    main()
