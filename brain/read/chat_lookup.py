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

import os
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


def _progress(title, detail=None):
    """A live operation STEP the server relays into the chat's lookup timeline (real-time): a short
    title + an optional detail line (the 'how it's executing' info — scope, the plan, the result)."""
    print(json.dumps({"type": "step", "title": title, "detail": detail}), flush=True)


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

    _progress("Connecting to the knowledge graph")
    from brain.read import graph, events
    from memory import datalookup, dataquery

    _progress("Loading the graph")
    kg = graph.KG()
    kg.load()
    if kg.looks_empty():
        _emit({"ok": False, "reason": "kg_empty"})
        return
    _progress("Loading the graph",
              f"{kg.stats.get('nodes', 0):,} nodes · {kg.stats.get('signals', 0):,} signals")

    sig = f"{kg.stats.get('nodes')}-{kg.stats.get('edges')}-{kg.stats.get('signals')}"
    cdir = Path(_os.path.expanduser("~/.cache/atmos_kg"))
    try:
        cdir.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    tid = (args.thread or "").strip()

    def _persist_scope(recs):
        # Persist this fresh scope as the thread's last lookup so a REFERENT follow-up ("out of those
        # which one are which", "of those how many failed") is answered EXACTLY in-process by
        # memory.datalookup — filtering this very set, never re-scanning the corpus.
        if tid and recs:
            try:
                (cdir / f"lookup_events_{tid}.json").write_text(
                    json.dumps({"query": query, "records": recs}, default=str), encoding="utf-8")
            except Exception:
                pass

    ckey = hashlib.sha1((_norm(query) + "|" + sig).encode("utf-8")).hexdigest()[:16]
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

    try:
        event_ids = sorted(events._event_signal_ids(kg))
        named = [i for i in datalookup.INTEGRATIONS if re.search(rf"\b{re.escape(i)}\b", query.lower())]
        funnel = bool(_FUNNEL_RX.search(query))
        # an EXISTENCE check naming an integration ("does mixpanel have shipping events") scopes to
        # the INTEGRATION (then checks the event type) — NOT the type's funnel topics, so the answer
        # is "mixpanel has 0 shipping events" not "shipping isn't in mixpanel's scope".
        exists_q = bool(dataquery._EXISTS_RX.search(query))
        direct = bool(named and (not funnel or exists_q))
        if direct:
            # INTEGRATION-DIRECT: a named integration with NO funnel qualifier ("all events from
            # stripe", "successful posthog events") means ALL of that integration's events. Scope them
            # directly + dedup — DETERMINISTIC (no LLM topic lottery → consistent run-to-run) and
            # COMPLETE (includes the FAILURE side the funnel topic-selection kept dropping). The
            # query's outcome/name/version filters are applied afterwards by answer_over.
            _progress("Scoping the events", f"all {', '.join(named)} events (direct)")
            raw = [events._record(kg, sid) for sid in event_ids]
            scope_recs = [r for r in raw if r and r.get("integration") in named]
            built = events._build_result(scope_recs, {"method": "chat-lookup integration-direct"})
            recs = built.get("scope_records") or []
            _progress("Scoping the events", f"{len(recs):,} {', '.join(named)} events (direct, deduped)")
        else:
            # FUNNEL: the LLM picks the funnel's topics (both success & failure sides). Non-deterministic
            # per call, so run K times CONCURRENTLY and UNION so the whole funnel is reliably covered.
            _progress("Scanning the event topics")
            topics = events._event_topics(kg, set(event_ids))
            # the shared selector now K-samples + UNIONS + CACHES internally (one source of truth with
            # the investigation) → the whole funnel is reliably covered + consistent run-to-run
            _progress("Selecting your funnel topics", "LLM picks the funnel (K-sampled + cached)")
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
            _progress("Selecting your funnel topics", f"{len(recs):,} events in the funnel scope")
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
                                       on_step=lambda k, t, d: _progress(t, d))
    else:
        _progress("Counting & breaking down", f"{len(recs):,} scoped events")
        ans = datalookup.answer_over(recs, query, scope_label=scope_label, source="fresh")
    if not ans:
        _emit({"ok": False, "reason": "no_answer"})
        return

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
