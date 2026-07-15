"""brain.read.kg_worker — a long-lived KG tool server for the agentic chat lane.

WHY: the receipt-carrying KG tools (evidence_tools / lookup_tools) need the in-memory KG graph + the
EmbeddingGemma embedder, both of which live ONLY in system python3.12 (torch). Today the chat server
(`.venv`) bridges this by spawning `brain.read.chat_lookup` per turn — a fresh `KG().load()` + a cold
30s embedder load EVERY time. This worker loads the KG + embedder ONCE at startup and serves each KG
tool as a sub-second local HTTP RPC, so the agent loop can chain many tool calls in one chat turn.

It is a PURE READ over `atmos_kg` (BRAIN_DB) — it never writes. It is launched on demand by the chat
server (see server.py `_kg_worker_url`) under BRAIN_PYTHON, bound to 127.0.0.1 only.

Every request must carry `X-Atmos-Internal: $ATMOS_INTERNAL_TOKEN` (inherited from the server) when
that env var is set; otherwise the worker (bound to 127.0.0.1) trusts loopback. 401 on a bad token.

Protocol (plain JSON, not streamed — steps ride in the response body):
    GET  /health            -> {"ok":true, "sig":"<nodes-edges-signals>", "embed_ready":bool, "db":"<BRAIN_DB>"}
    POST /tool/{name}        body {"args":{...}, "thread_id": str|null, "want_db": str|null}
        -> {"ok":bool, "result":str, "steps":[{kind,title,detail,...}], "receipt":obj|null,
            "db":"<BRAIN_DB>", "error":str|null}   ("db" echoed so the caller can assert the workspace)

`result` = the model-facing string (already embeds the filter recipe so the model cites grounded
numbers). `steps` = timeline events the server relays into the chat UI. `receipt` = the raw tool
receipt for audit. Every number comes from the EXISTING tools verbatim — zero new analytics here.
"""
import atexit
import hashlib
import hmac
import os
import pathlib
import signal
import threading


def _code_sig():
    """A cheap fingerprint of this worker's own source + its direct tool deps (mtime+size, no content read).
    Surfaced in /health so the SERVER can detect a STALE worker — one still running OLD code after a code
    edit (the worker is a long-lived subprocess that does NOT hot-reload) — and force a respawn."""
    parts = []
    here = pathlib.Path(__file__).resolve().parent
    for f in ("kg_worker.py", "evidence_tools.py", "lookup_tools.py"):
        try:
            st = (here / f).stat()
            parts.append(f"{f}:{int(st.st_mtime)}:{st.st_size}")
        except Exception:
            parts.append(f"{f}:0")
    return hashlib.sha1("|".join(parts).encode()).hexdigest()[:12]


CODE_SIG = _code_sig()

_PIDFILE = os.path.expanduser("~/.cache/atmos_kg/kg_worker.pid")
# The workspace KG database this worker is bound to (BRAIN_DB; defaults to atmos_kg). Surfaced in
# /health so the server can verify it spawned/reused the worker for the RIGHT workspace.
_DB_NAME = os.environ.get("BRAIN_DB", "atmos_kg")
# Shared internal token (inherited from the server via {**os.environ}). When present, every request
# MUST carry X-Atmos-Internal == this value (hmac.compare_digest). When ABSENT (mis-spawn), we fall
# back to loopback-only trust rather than hard-breaking the worker.
_INTERNAL_TOKEN = os.environ.get("ATMOS_INTERNAL_TOKEN", "")


def _auth_ok(request):
    """True if the request is authorized. Requires X-Atmos-Internal == ATMOS_INTERNAL_TOKEN when the
    token is configured; if no token is set in the env, allow (the worker is bound to 127.0.0.1). The
    empty-token path is only ever reached in an EXPLICIT dev env — `_enforce_internal_token()` refuses
    to start in production when the token is missing (SEC I045), so this never fails open in prod."""
    if not _INTERNAL_TOKEN:
        return True
    supplied = request.headers.get("x-atmos-internal") or ""
    return hmac.compare_digest(str(supplied), _INTERNAL_TOKEN)


def _enforce_internal_token():
    """Fail CLOSED when the shared internal auth token is missing in a production context (SEC I045).

    The chat server setdefaults ATMOS_INTERNAL_TOKEN to a random value and the worker inherits it via
    {**os.environ}, so an EMPTY token only arises from a deliberate clear or a mis-spawn. Because an
    unauthenticated worker trusts ANY loopback caller (and serves the resident workspace KG + drives the
    embedder), it must not run wide-open in production. We keep the loopback-trust dev escape hatch, but
    only for an EXPLICIT dev env — mirroring the fail-closed convention in security.secretbox/db_creds
    (unknown env → treat as production)."""
    if _INTERNAL_TOKEN:
        return
    try:
        from security import secretbox
        prod = secretbox._is_production()
    except Exception:
        prod = True                          # unknown → treat as production (fail closed)
    if prod:
        raise SystemExit(
            "[kg_worker] REFUSING TO START: ATMOS_INTERNAL_TOKEN is empty in a production environment — "
            "the worker would serve the resident workspace KG to any loopback process with no auth. Set "
            "ATMOS_INTERNAL_TOKEN (the chat server sets it automatically) or ATMOS_ENV=development to opt "
            "into the loopback-trust dev escape hatch.")
    print("[kg_worker] WARNING: ATMOS_INTERNAL_TOKEN unset — trusting loopback (dev only, unauthenticated).",
          flush=True)


def _cleanup_pidfile():
    """Remove our pidfile so the server never SIGTERMs a recycled, unrelated PID by mistake."""
    try:
        if os.path.exists(_PIDFILE):
            os.remove(_PIDFILE)
    except Exception:
        pass


atexit.register(_cleanup_pidfile)

# Server-managed spawns must ignore SIGINT (the user's Ctrl-C / STOP is delivered to the group);
# the chat server stops this process with SIGTERM, on which we clean the pidfile then exit.
if os.environ.get("READ_SERVER_SPAWN") == "1":
    try:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
    except Exception:
        pass
try:
    signal.signal(signal.SIGTERM, lambda *_a: (_cleanup_pidfile(), os._exit(0)))
except Exception:
    pass

from .. import arcade                       # noqa: E402  (brain.arcade — reads BRAIN_DB = atmos_kg)
from . import graph, evidence_tools, lookup_tools  # noqa: E402

# ── module state (loaded ONCE in main, kept hot) ──────────────────────────────────────────────
KG = None
SIG = ""
EMBED_READY = False
_LOCK = threading.Lock()   # serialize tool calls: KG numpy reads / the arcade client / the
                           # field_index cache are not guaranteed thread-safe, and FastAPI runs sync
                           # endpoints in a threadpool. Tools are sub-second so a global lock is fine.


def _kg_sig():
    s = KG.stats if KG else {}
    return f"{s.get('nodes')}-{s.get('edges')}-{s.get('signals')}"


# ── result formatters (turn a tool receipt into the model-facing string) ──────────────────────
def _recipe_note(recipe):
    try:
        r = recipe.get("filters", recipe) if isinstance(recipe, dict) else recipe
        parts = []
        for k, v in (r or {}).items():
            if k in ("notes",) or v in (None, "", [], {}):
                continue
            parts.append(f"{k}={v}")
        return "; ".join(parts) if parts else "no filters (whole corpus)"
    except Exception:
        return str(recipe)[:200]


def _h_count(args):
    r = evidence_tools.count(args.get("filters") or {})
    note = _recipe_note(r.get("recipe"))
    rec = r.get("recipe") or {}
    extra = ""
    if isinstance(rec, dict) and rec.get("capped"):
        extra = f" (scan capped at {rec.get('rows_scanned')} rows — count may be a lower bound)"
    result = f"count = {r['value']} matching [{note}]{extra}."
    steps = [{"kind": "count", "title": "Counting events", "detail": note}]
    return result, steps, r.get("recipe")


def _h_breakdown(args):
    by = args.get("by") or "event_name"
    r = evidence_tools.breakdown(args.get("filters") or {}, by, args.get("top_n"))
    lines = [f"breakdown by {by} [{_recipe_note(r.get('recipe'))}]:"]
    for val, cnt in r.get("rows", []):
        lines.append(f"  {val}: {cnt}")
    if r.get("other_count"):
        lines.append(f"  (+{r['other_count']} more across {r['other_values']} other values)")
    if r.get("missing_field"):
        lines.append(f"  ({r['missing_field']} records had no '{by}' field)")
    if r.get("capped"):
        lines.append(f"  ⚠ scan capped at {r.get('rows_scanned')} rows — these counts may be INCOMPLETE; "
                     f"narrow the filters for an exact breakdown.")
    steps = [{"kind": "funnel", "title": f"Breaking down by {by}",
              "detail": f"{len(r.get('rows', []))} values"}]
    data = ({"columns": [str(by).title(), "Count"], "rows": [[str(v), str(c)] for v, c in r.get("rows", [])]}
            if r.get("rows") else None)
    return "\n".join(lines), steps, r.get("recipe"), data


def _h_sample(args):
    r = evidence_tools.sample(args.get("filters") or {}, args.get("n"))
    rows = r.get("rows", [])
    lines = [f"{len(rows)} sample record(s) [{_recipe_note(r.get('recipe'))}] — use their REAL field keys:"]
    for rec in rows:
        # KEYS + VALUES. `sample`'s job is teaching the model the REAL field keys (the NUMBER PROTOCOL:
        # sample to learn keys, then count) — but keys ALONE, capped at 10, meant a "who's the assignee"
        # question could sample the exact record and still learn nothing (the 10 keys shown rarely included
        # the one asked about). Showing `key=value` answers the question outright AND still teaches the key
        # for a follow-up filter. `_flat_fields` is the raw flattened structured_fields, so this is fully
        # data-driven across all 18 integrations. Budget-capped so a 120-field jira issue can't flood.
        fdict = rec.get("fields") or {}
        txt = (rec.get("text") or "").replace("\n", " ")[:140]
        lines.append(f"  • [{rec.get('integration')}/{rec.get('stream')}] {txt}")
        if fdict:
            shown, used = [], 0
            for k, v in fdict.items():
                piece = f"{k}={str(v)[:60]}"
                if used + len(piece) > _SAMPLE_FIELD_CHARS:
                    break
                shown.append(piece)
                used += len(piece)
            lines.append(f"      fields: {' · '.join(shown)}")
            if len(shown) < len(fdict):
                lines.append(f"      (+{len(fdict) - len(shown)} more field keys: "
                             f"{', '.join(list(fdict.keys())[len(shown):len(shown) + 12])})")
    if r.get("capped"):
        lines.append(f"  ⚠ scan capped at {r.get('rows_scanned')} rows — this is a SAMPLE, not the full "
                     f"matching set; use kg_count for an exact total.")
    steps = [{"kind": "list", "title": "Sampling records", "detail": f"{len(rows)} shown"}]
    srows = [[rec.get("integration") or "", (rec.get("text") or "").replace("\n", " ").strip()[:90],
              (rec.get("ts") or "")[:10]] for rec in rows]
    data = {"columns": ["Source", "Summary", "Date"], "rows": srows} if srows else None
    return "\n".join(lines), steps, r.get("recipe"), data


def _h_classify(args):
    intent = args.get("intent")
    r = evidence_tools.classify_events(args.get("filters") or {}, intent if intent in ("success", "failure", "both") else None)
    b = r.get("buckets", {})
    lines = [f"outcome classification [{_recipe_note(r.get('recipe'))}]:"]
    for bucket in ("success", "failure", "neutral"):
        vals = b.get(bucket, [])
        tot = sum(x["count"] for x in vals)
        names = ", ".join(f"{x['value']}={x['count']}" for x in vals[:8])
        lines.append(f"  {bucket}: {tot}" + (f"  ({names})" if names else ""))
    if r.get("intent") in ("success", "failure"):
        lines.append(f"  → {r['intent']} matched_count = {r.get('matched_count')} "
                     f"(values: {', '.join(r.get('matched_values', [])[:10])})")
    if r.get("truncated"):
        lines.append(f"  (note: {r.get('unclassified_tail')} events beyond the top values went unclassified)")
    steps = [{"kind": "funnel", "title": "Classifying outcomes", "detail": intent or "success+failure"}]
    crows = []
    for bucket, label in (("success", "Success"), ("failure", "Failure"), ("neutral", "Neutral")):
        tot = sum(x["count"] for x in b.get(bucket, []))
        if tot:
            crows.append([label, str(tot)])
    data = {"columns": ["Outcome", "Count"], "rows": crows} if crows else None
    return "\n".join(lines), steps, r.get("recipe"), data


def _h_field_index(args):
    idx = evidence_tools.field_index()
    want = (args.get("integration") or "").strip().lower()
    dims = ("event_name", "version", "platform", "actor", "outcome", "time")
    lines = ["data schema (integration/stream → discovered dimension keys):"]
    shown = 0
    for (integ, stream), meta in sorted(idx.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
        if want and str(integ).lower() != want:
            continue
        parts = []
        for d in dims:
            keys = meta.get(d) or []
            if keys:
                parts.append(f"{d}={keys[:3]}")
        lines.append(f"  • {integ}/{stream} (rows={meta.get('row_count')}): " + ("; ".join(parts) or "no typed dims"))
        shown += 1
        if shown >= 120:
            lines.append("  … (truncated)")
            break
    if shown == 0:
        lines.append("  (no matching integration/stream)")
    steps = [{"kind": "graph", "title": "Reading data schema", "detail": want or "all integrations"}]
    return "\n".join(lines), steps, None


def _h_distinct(args):
    r = lookup_tools.distinct_field_values(KG, args.get("integration"), args.get("field"),
                                           args.get("stream"), args.get("limit") or 40)
    lines = [f"distinct values of '{r.get('field')}' in {args.get('integration')}:"]
    for v in r.get("values", []):
        lines.append(f"  {v['value']}: {v['count']}")
    if not r.get("values"):
        lines.append("  (no values — check the field/integration name via field_index)")
    steps = [{"kind": "list", "title": f"Distinct {args.get('field')}",
              "detail": args.get("integration")}]
    return "\n".join(lines), steps, None


_REC_FIELD_CHARS = int(os.environ.get("KG_REC_FIELD_CHARS", "320"))      # per-record field budget (search)
_SAMPLE_FIELD_CHARS = int(os.environ.get("KG_SAMPLE_FIELD_CHARS", "900"))  # per-record field budget (sample)


def _rec_line(rec):
    """One record, rendered FOR THE MODEL — including its resolved fields.

    THE BUG THIS FIXES: this line used to emit only `[integration/stream] text (date)` and THREW AWAY
    `rec["fields"]` — the record's own resolved values that `lookup_tools._filterable_fields` had already
    computed (assignee='Arya Mahadik', priority='Medium', status='To Do', …). So a user asking "who's the
    assignee / what's the priority of this ticket" got a model that could SEE the ticket but never its
    fields; it then burned a dozen rounds bouncing between kg_sample / distinct_field_values / field_index /
    data_lookup — none of which return per-record VALUES either — and gave up. The data was in the KG and
    the lookup layer returned it correctly; only this renderer dropped it.

    The fields are per-integration and data-driven (config.LOOKUP_FIELD_PATHS + s_mapper typed triples), so
    this works for ALL 18 integrations with no per-tool special-casing: jira → assignee/priority/status,
    zendesk → status/priority/tags, sentry → severity/status, github → author/state, etc. `title` is skipped
    (it duplicates the text) and the whole block is budget-capped (KG_REC_FIELD_CHARS) so a wide record can't
    blow up the prompt."""
    txt = (rec.get("text") or rec.get("label") or "").replace("\n", " ")[:140]
    ts = (rec.get("timestamp") or "")[:10]
    head = f"  • [{rec.get('integration')}/{rec.get('stream')}] {txt} {('(' + ts + ')') if ts else ''}"
    f = rec.get("fields") or {}
    if not isinstance(f, dict) or not f:
        return head
    parts = [f"{k}={v}" for k, v in f.items()
             if k != "title" and str(v or "").strip()]
    if not parts:
        return head
    return head + "\n      " + " · ".join(parts)[:_REC_FIELD_CHARS]


def _records_table(recs, limit=20):
    """A structured {columns, rows} table from record dicts — so the server can render a dashboard
    deterministically even if the model gives up. Columns: Source · ID · Summary · Date."""
    rows = []
    for x in (recs or [])[:limit]:
        ext = str(x.get("external_id") or x.get("id") or "")[:18]
        summ = (x.get("text") or x.get("label") or "").replace("\n", " ").strip()[:90]
        date = (x.get("timestamp") or "")[:10]
        rows.append([str(x.get("integration") or ""), ext, summ, date])
    return {"columns": ["Source", "ID", "Summary", "Date"], "rows": rows} if rows else None


def _h_search_records(args):
    a = {k: args.get(k) for k in ("integrations", "keywords", "semantic_query", "field_filters",
                                  "stream", "since", "until", "sort", "limit") if args.get(k) is not None}
    r = lookup_tools.search_records(KG, **a)
    recs = r.get("records", [])
    lines = [f"{r.get('total', 0)} record(s) match; showing {len(recs)}:"]
    lines += [_rec_line(x) for x in recs]
    steps = [{"kind": "list", "title": "Searching records",
              "detail": ", ".join(a.get("integrations") or []) or "all integrations"}]
    return "\n".join(lines), steps, r.get("applied"), _records_table(recs)


def _h_multi_search(args):
    a = {k: args.get(k) for k in ("integrations", "keywords", "semantic_query", "field_filters",
                                  "per_integration", "total_limit", "sort", "since", "until")
         if args.get(k) is not None}
    r = lookup_tools.multi_integration_search(KG, **a)
    counts = r.get("integration_counts", {})
    grand = sum(counts.values())
    lines = [f"across {len(counts)} integration(s) — grand total {grand}:"]
    for ix, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        lines.append(f"  {ix}: {n}")
    merged = r.get("merged", [])[:12]
    if merged:
        lines.append("sample records:")
        lines += [_rec_line(x) for x in merged]
    steps = [{"kind": "graph", "title": "Searching across integrations",
              "detail": ", ".join(sorted(counts)) or "all"}]
    return "\n".join(lines), steps, counts, _records_table(merged)


def _h_data_lookup(args):
    """PER-SOURCE dynamic lookup: one search PER spec, each with its OWN integration/filters/limit/sort —
    so 'top 5 jira + top 3 zendesk' is ONE call with independent depths. Pure SQL/keyword, NO embedder."""
    specs = args.get("specs") or []
    r = lookup_tools.multi_source_search(KG, specs=specs, total_limit=args.get("total_limit"))
    groups = r.get("groups", [])
    grand = r.get("grand_total", 0)
    lines = [f"{len(groups)} source(s) — grand total {grand} matching:"]
    for g in groups:
        lines.append(f"  {g['integration']}: {g['count']} match, showing top {g.get('returned', 0)}"
                     + (f" (limit {g['limit']})" if g.get('limit') else ""))
    for g in groups:
        if g.get("records"):
            lines.append(f"— {g['integration']} —")
            lines += [_rec_line(x) for x in g["records"]]
    steps = [{"kind": "graph", "title": "Per-source lookup",
              "detail": ", ".join(f"{g['integration']}×{g.get('returned', 0)}" for g in groups) or "no sources"}]
    receipt = {"per_source": r.get("per_source"), "grand_total": grand,
               "specs": [{"integration": g["integration"], "limit": g.get("limit")} for g in groups]}
    return "\n".join(lines), steps, receipt, _records_table(r.get("merged", [])[:50])


def _h_who_is(args):
    """Resolve a PERSON (or company/service) IN THE WORKSPACE to their KG entity and return the REAL
    work items connected to them — the records they're assigned_to / reported_by / own / are mentioned
    in — ENTITY-SCOPED via the graph, so the model can REASON about what they're actually working on
    instead of dumping a keyword search. If the name isn't an entity in the KG, say so (don't fabricate,
    and don't confuse it with a public-web 'who is <stranger>' lookup)."""
    name = (args.get("name") or args.get("entity") or args.get("person") or "").strip()
    if not name:
        return "who_is needs a `name`.", [{"kind": "tool", "title": "who_is", "detail": "missing name"}], None, None
    # Bind caller values as query parameters (no f-string interpolation). ArcadeDB's SQL parser REJECTS a
    # `LIKE … ESCAPE '\'` clause (HTTP 500 "token recognition error at ''\'") — verified live — so we do NOT
    # use ESCAPE. Instead we STRIP the LIKE wildcards (%/_) from the name (real names never contain them) so
    # a stray one can't act as a wildcard, then wrap in %…% for a contains-match.
    like = "%" + name.lower().replace("%", "").replace("_", "").replace("\\", "") + "%"
    ents = arcade.query(
        "SELECT node_id, label, entity_type FROM kg_nodes WHERE node_type='entity' "
        "AND label.toLowerCase() LIKE :name ORDER BY entity_type LIMIT 6", {"name": like})
    person = next((e for e in ents if e.get("entity_type") == "person"), None) or (ents[0] if ents else None)
    if not person:
        msg = (f"No entity named '{name}' exists in the connected workspace knowledge graph — not a known "
               f"teammate/company/service here. Do NOT fabricate their work. If the user likely meant a "
               f"PUBLIC / EXTERNAL person, your next step is web_search('{name}').")
        return msg, [{"kind": "search", "title": "Looking up person", "detail": f"'{name}' — not in workspace"}], \
            {"name": name, "found": False}, None
    edges = arcade.query(
        "SELECT predicate, source_signal_id FROM kg_edges "
        "WHERE (outV().node_id=:enid OR inV().node_id=:enid) AND source_signal_id IS NOT NULL LIMIT 150",
        {"enid": str(person["node_id"])})
    pred_by = {}
    for e in edges:
        sid = e.get("source_signal_id")
        if sid and sid not in pred_by:
            pred_by[sid] = e.get("predicate") or "linked"
    rows = []
    if pred_by:
        sids = list(pred_by)[:80]
        idparams = {f"s{i}": str(s) for i, s in enumerate(sids)}
        idlist = ",".join(f":s{i}" for i in range(len(sids)))
        sigs = arcade.query("SELECT signal_id, integration, stream, normalized_text FROM signal_clean "
                            f"WHERE signal_id IN [{idlist}] LIMIT 80", idparams)
        for s in sigs:
            txt = (s.get("normalized_text") or "").replace("\n", " ").strip()
            if not txt:                          # skip contentless stubs (user-table rows etc.)
                continue
            rows.append({"rel": pred_by.get(s["signal_id"], "linked"),
                         "src": f"{s.get('integration')}/{s.get('stream')}", "text": txt})
    # HUB GUARD: an entity connected to a large, topically-scattered set of items (>= HUB_ITEMS) is almost
    # always a frequent-mention or the workspace OWNER — NOT a meaningful person-IDENTITY match. Say so, so
    # the model doesn't present a pile of tickets as "who is X" and instead web_searches for a real identity
    # (esp. for an external 'who is <name> <place>' question).
    _HUB_ITEMS = 15
    _is_hub = len(rows) >= _HUB_ITEMS
    if _is_hub:
        lines = [f"'{person['label']}' matches a KG entity that is connected to {len(rows)} loosely-related "
                 f"work items across MANY topics — this looks like a frequent mention or the workspace "
                 f"OWNER's own name, NOT a clear person identity. This does NOT tell you WHO they are. If the "
                 f"user is asking who a specific (likely EXTERNAL) person is, web_search their name instead. "
                 f"Do NOT dump these tickets as a 'who is' answer. A few examples of the mentions:"]
        _cap = 5
    else:
        lines = [f"PERSON '{person['label']}' (entity_type={person.get('entity_type')}) — connected in the KG "
                 f"to {len(rows)} content-bearing work item(s) via assigned_to/reported_by/owns/mentions edges. "
                 f"For 'who is', give a BRIEF who-they-are; only list items if the user asked what they're "
                 f"working ON. Items:"]
        _cap = 8
    for r in rows[:_cap]:
        lines.append(f"  • [{r['src']}] ({r['rel']}) {r['text'][:140]}")
    if not rows:
        lines.append("  (entity exists but has no content-bearing connected work items.)")
    steps = [{"kind": "graph", "title": f"Looking up {person['label']} in the knowledge graph",
              "detail": f"{len(rows)} connected work items"}]
    data = ({"columns": ["Relation", "Source", "Work item"],
             "rows": [[r["rel"], r["src"], r["text"][:90]] for r in rows[:30]]} if rows else None)
    receipt = {"name": name, "resolved": person["label"], "entity_type": person.get("entity_type"),
               "node_id": person["node_id"], "work_items": len(rows)}
    return "\n".join(lines), steps, receipt, data


_HANDLERS = {
    "kg_count": _h_count,
    "kg_breakdown": _h_breakdown,
    "kg_sample": _h_sample,
    "kg_classify": _h_classify,
    "field_index": _h_field_index,
    "distinct_field_values": _h_distinct,
    "kg_search_records": _h_search_records,
    "kg_multi_search": _h_multi_search,
    "data_lookup": _h_data_lookup,
    "kg_who_is": _h_who_is,
}


# ── FastAPI app ───────────────────────────────────────────────────────────────────────────────
def _make_app():
    from fastapi import Body, FastAPI, Request
    from fastapi.responses import JSONResponse
    app = FastAPI()

    @app.get("/health")
    def health(request: Request):
        if not _auth_ok(request):
            return JSONResponse({"ok": False, "error": "unauthorized"}, status_code=401)
        # `db` lets the server verify this worker is bound to the workspace KG it expects.
        # `pid` lets the server SIGTERM this worker even when its pidfile was cleaned up (a failed
        # respawn's atexit unlinks the pidfile the parent just wrote → the OLD live worker becomes
        # un-killable via the pidfile path; the server now uses this pid as the fallback kill target).
        return {"ok": KG is not None, "sig": SIG, "embed_ready": EMBED_READY, "db": _DB_NAME,
                "code_sig": CODE_SIG, "pid": os.getpid()}   # server compares → respawns a stale/mismatched worker

    # SYNC endpoint (not async): FastAPI runs it in a threadpool, so the blocking KG/arcade work +
    # the threading.Lock here serialize tool calls WITHOUT blocking the event loop (an async def
    # holding a sync lock around blocking I/O would stall /health and every other request).
    @app.post("/tool/{name}")
    def tool(name: str, request: Request, body: dict = Body(default={})):
        if not _auth_ok(request):
            return JSONResponse({"ok": False, "result": "", "steps": [], "receipt": None,
                                 "data": None, "error": "unauthorized"}, status_code=401)
        # Optional workspace-identity guard: if the caller declares which KG db it expects (want_db),
        # refuse when this worker is bound to a different one (stale/cross-workspace worker reuse).
        want_db = (body or {}).get("want_db")
        if want_db and str(want_db) != _DB_NAME:
            return JSONResponse({"ok": False, "result": "", "steps": [], "receipt": None, "data": None,
                                 "error": f"db mismatch: worker is on {_DB_NAME!r}, caller wants {want_db!r}"},
                                status_code=409)
        args = (body or {}).get("args") or {}
        fn = _HANDLERS.get(name)
        if fn is None:
            return JSONResponse({"ok": False, "result": "", "steps": [], "receipt": None, "data": None,
                                 "error": f"unknown tool {name!r}"}, status_code=404)
        try:
            with _LOCK:                       # serialize KG/arcade/field_index access
                out = fn(args)
            result, steps, receipt = out[0], out[1], out[2]
            data = out[3] if len(out) > 3 else None    # optional structured table (record tools)
            # Echo the bound db so the caller can assert it matches its want_db (belt-and-suspenders
            # against a stale/cross-workspace worker, in addition to the 409 guard above) — SEC I001/I045.
            return {"ok": True, "result": result, "steps": steps, "receipt": receipt,
                    "data": data, "db": _DB_NAME, "error": None}
        except Exception as e:                # a tool error must return cleanly, never 500 the loop
            # Log the FULL exception (which may embed the offending SQL + internal table/column names via
            # brain.arcade.ArcadeError) to the worker's SERVER-SIDE log ONLY. Never echo it in the response
            # body: tools_kg relays `result`/`error` into the agent loop and it can surface in the user's
            # chat timeline, disclosing internal schema + SQL fragments (SEC F117).
            print(f"[kg_worker] tool {name!r} failed: {type(e).__name__}: {e}", flush=True)
            # ALWAYS surface a visible step for the FAILED attempt so a crashing tool isn't INVISIBLE in
            # the timeline (the user couldn't see kg_who_is being tried when it 500'd on the SQL bug) — but
            # keep the user-facing text GENERIC (only the exception class, never its message/SQL).
            return {"ok": False,
                    "result": f"the {name} lookup failed and returned no data — report the failure, "
                              f"do not cite or invent a number.",
                    "steps": [{"kind": "graph", "title": name, "state": "err",
                               "detail": f"error: {type(e).__name__}"}],
                    "receipt": None, "data": None, "db": _DB_NAME, "error": type(e).__name__}

    # ── /embed — batch text → L2-normalized EmbeddingGemma vectors (same 768-d space as the KG).
    # Reused by the codebase semantic index (brain/code/index.py) so the chat server (.venv, no torch)
    # can build TRUE semantic code search without loading a second embedder. Bounded batch + cap per text
    # so a huge chunk dump can't OOM the worker. Returns vectors as lists (JSON-safe). 503 (not 500) when
    # the embedder is cold — the caller degrades to BM25-only, never crashes.
    @app.post("/embed")
    def embed(request: Request, body: dict = Body(default={})):
        if not _auth_ok(request):
            return JSONResponse({"ok": False, "vectors": [], "error": "unauthorized"}, status_code=401)
        if not EMBED_READY:
            return JSONResponse({"ok": False, "vectors": [], "error": "embedder not ready"},
                                status_code=503)
        texts = (body or {}).get("texts") or []
        if not isinstance(texts, list) or not texts:
            return {"ok": True, "vectors": [], "dim": 0, "error": None}
        texts = [str(t)[:6000] for t in texts[:256]]          # cap count + per-text len (defense in depth)
        try:
            from .. import embedder
            with _LOCK:                                       # embedder is not thread-safe; serialize
                vecs = embedder.embed(texts)                  # [n, 768] L2-normalized float32
            return {"ok": True,
                    "vectors": [v.tolist() for v in (vecs if hasattr(vecs, "__iter__") else [vecs])],
                    "dim": int(getattr(vecs, "shape", (0, 0))[1] if hasattr(vecs, "shape") else 0),
                    "error": None}
        except Exception as e:
            return JSONResponse({"ok": False, "vectors": [], "error": f"embed failed: {str(e)[:200]}"},
                                status_code=503)

    return app


def main():
    global KG, SIG, EMBED_READY
    _enforce_internal_token()               # SEC I045 — fail closed when unauthenticated in production
    print("[kg_worker] loading KG…", flush=True)
    KG = graph.KG()
    KG.load()
    if KG.looks_empty():
        print("[kg_worker] WARNING: KG looks empty — tools will return zeros.", flush=True)
    SIG = _kg_sig()
    print(f"[kg_worker] KG loaded (sig={SIG}).", flush=True)
    try:
        evidence_tools.field_index()          # prime the 75-pair schema cache
        print("[kg_worker] field_index primed.", flush=True)
    except Exception as e:
        print(f"[kg_worker] field_index prime failed: {e}", flush=True)
    try:
        from .. import embedder
        embedder.embed(["warmup"])            # eager-load EmbeddingGemma so the first semantic query is hot
        EMBED_READY = True
        print("[kg_worker] embedder warm.", flush=True)
    except Exception as e:
        EMBED_READY = False
        print(f"[kg_worker] embedder warm failed (semantic tools degrade): {e}", flush=True)

    import uvicorn
    port = int(os.environ.get("AGENT_KG_WORKER_PORT", "8011"))
    print(f"[kg_worker] serving on 127.0.0.1:{port}", flush=True)
    uvicorn.run(_make_app(), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
