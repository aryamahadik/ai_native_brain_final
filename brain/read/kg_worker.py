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
    for f in ("kg_worker.py", "evidence_tools.py", "lookup_tools.py", "kg_sweep.py"):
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
# Weighted-RRF fusion weights for graph_search. MEASURED against an independent LLM-judged qrel; see
# the sweep table at the fusion site. Do not raise KG_FUSE_GRAPH toward 1.0 — every one of the sweep's
# worst results had the graph leg at full weight.
W_DENSE = float(os.environ.get("KG_FUSE_DENSE", "1.0"))
W_LEXICAL = float(os.environ.get("KG_FUSE_LEXICAL", "0.8"))
W_GRAPH = float(os.environ.get("KG_FUSE_GRAPH", "0.3"))
# Query-conditioned graph expansion (QAFD-RAG form). alpha/beta are the paper's a=1, b=1/4.
GRAPH_ALPHA = float(os.environ.get("KG_GRAPH_ALPHA", "1.0"))
GRAPH_BETA = float(os.environ.get("KG_GRAPH_BETA", "0.25"))
GRAPH_FANOUT = int(os.environ.get("KG_GRAPH_FANOUT", "25"))
GRAPH_POOL = int(os.environ.get("KG_GRAPH_POOL", "60"))
EMBED_READY = False
_LOCK = threading.RLock()  # serialize tool calls: KG numpy reads / the arcade client / the
                           # field_index cache are not guaranteed thread-safe, and FastAPI runs sync
                           # endpoints in a threadpool. Tools are sub-second so a global lock is fine.
                           #
                           # ⚠️ RLock, NOT Lock — and this is load-bearing. `/tool/{name}` takes this
                           # lock around the handler, and `_h_graph_search` takes it AGAIN inside, to
                           # guard the (non-thread-safe) embedder. A plain Lock is not re-entrant, so
                           # the second acquire blocked forever — and because the first caller then
                           # never released, EVERY later tool call on that worker hung too. Symptoms:
                           # /health fine (it takes no lock), every /tool/ call hangs, CPU 0%.
                           # MEASURED on a freshly booted idle worker: graph_search, kg_count and
                           # kg_sample all timed out; the deadlock reproduces in 4 lines with no
                           # server and no DB. Introduced 2026-07-30 (cfd794f), i.e. the resident
                           # fast lane has been unusable since — which is why the chat falls back to
                           # per-call SQL. RLock preserves cross-thread exclusion exactly; it only
                           # permits the SAME thread to re-enter, which is what the nesting needs.
                           # The /embed endpoint acquires once and is unaffected.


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


_DENSE_MX = {"kg": None, "ids": None, "M": None}


def _dense_matrix(kg, np):
    """(ids, unit-normalised (N,768) matrix) for the loaded KG, built once.

    Keyed on the KG OBJECT: a reload produces a different object and therefore a fresh matrix, so
    there is no corpus signature to keep in sync and no way to serve a stale one. Nodes without an
    embedding are skipped, exactly as the per-query build did.
    """
    if _DENSE_MX["kg"] is kg and _DENSE_MX["M"] is not None:
        return _DENSE_MX["ids"], _DENSE_MX["M"]
    ids, mat = [], []
    for nid, n in kg.nodes.items():
        e = n.get("emb")
        if e is None:
            continue
        ids.append(nid)
        mat.append(e)
    if not mat:
        _DENSE_MX.update(kg=kg, ids=None, M=None)
        return None, None
    M = np.asarray(mat, dtype="float32")
    nrm = np.linalg.norm(M, axis=1, keepdims=True)
    nrm[nrm == 0] = 1.0
    M = M / nrm
    _DENSE_MX.update(kg=kg, ids=ids, M=M)
    print(f"[kg_worker] dense matrix cached: {M.shape[0]:,} x {M.shape[1]} "
          f"({M.nbytes / 1024**2:.0f} MB)", flush=True)
    return ids, M


# EXHAUSTIVE sweep tool — default OFF. Three independent gates (here, tools_kg, server) so "off"
# is structural: unregistered means the model never sees the schema, which also keeps the prompt
# prefix byte-identical (§0ax measured a changed prefix costs the 99.99% cache hit, ~2.3x TTFT).
SWEEP_ON = os.environ.get("RAG_SWEEP_TOOL", "0") == "1"
_SWEEP = {"corpus": None, "sig": None}


def _sweep_corpus():
    """The corpus, built once per KG signature. None when unavailable — never raises into a call."""
    if not SWEEP_ON or KG is None:
        return None
    if _SWEEP["corpus"] is not None and _SWEEP["sig"] == SIG:
        return _SWEEP["corpus"]
    try:
        import time as _t
        from . import kg_sweep, sparse_index
        ids, M = _dense_matrix(KG)
        c = kg_sweep.corpus_for_kg(KG, sparse=sparse_index.for_kg(KG, db=_DB_NAME, sig=SIG),
                                   dense_ids=ids, dense_M=M,
                                   deadline=_t.perf_counter() + kg_sweep.BUILD_MAX_SEC)
        _SWEEP.update(corpus=c, sig=SIG)
        return c
    except Exception as e:                                        # noqa: BLE001
        print(f"[kg_worker] sweep corpus unavailable: {type(e).__name__}: {e}", flush=True)
        _SWEEP.update(corpus=None, sig=SIG)
        return None


def _h_graph_sweep(args):
    """"Every X", not "the best X" — see brain/read/kg_sweep.py."""
    if not SWEEP_ON:
        return "[TOOL ERROR] graph_sweep is not enabled on this worker.", [], None, None
    q = str(args.get("query") or "").strip()
    if not q:
        return "[TOOL ERROR] graph_sweep needs a query.", [], None, None
    c = _sweep_corpus()
    if c is None:
        return ("[TOOL ERROR] the exhaustive index is unavailable; use graph_search for a ranked "
                "sample.", [], None, None)
    import time as _t
    from . import kg_sweep
    return kg_sweep.sweep_answer(
        KG, c, q,
        anchors=args.get("anchors") or (),
        integrations=[str(i).strip().lower() for i in (args.get("integrations") or []) if str(i).strip()],
        timeline=bool(args.get("timeline")),
        deadline=_t.perf_counter() + kg_sweep.MAX_SEC)


def _h_graph_search(args):
    """THE FAST LANE — real-time graph traversal, no jury, no debate, no LLM in this call.

    This is the "gear one" the product was missing. The full R0-R11 investigation is a jury trial:
    ~450s and hundreds of model calls to make a CAUSAL claim safe to publish, of which only about
    5-10s is retrieval. Most questions do not need a trial — their answer is written down somewhere
    and wants retrieval. This answers those, from memory that is already resident.

    THREE RETRIEVERS, FUSED. Each finds things the others miss, which is the whole point:
      · MEANING   — cosine over the node embeddings already in RAM (a single numpy matmul; measured
                    0.75ms over 13.5k nodes, 2.65ms over 50k). No DB round-trip, no ANN build.
      · LITERAL   — substring over labels, so an exact token (a version, an error class, a ticket key)
                    is reachable even when it embeds poorly. Cheap and it catches what cosine drops.
      · GRAPH     — one hop out from the meaning hits, along real edges. THIS is the part a pure
                    vector store cannot do: a record that never mentions the query's words but sits
                    one edge away from something that does. Edge trust weights the hop, so a
                    REFERENCES neighbour outranks a TEMPORAL_NEAR one.

    Fusion is Reciprocal Rank Fusion (k=60, the Cormack constant) over the three RANKINGS, with an
    explicit id tie-break so the same query returns the same order every run. RRF over RETRIEVERS is
    the variant the literature supports; RRF over generated query variants is the one that measurably
    hurts, and is deliberately not done.

    Returns EVIDENCE WITH PROVENANCE — every hit carries its node id, integration, stream and why it
    surfaced — so the caller can cite it. It states what it found; it never explains why.
    """
    import time as _t
    t0 = _t.perf_counter()
    q = (args.get("query") or "").strip()
    k = max(1, min(int(args.get("limit") or 12), 40))
    integrations = [str(i).lower() for i in (args.get("integrations") or []) if i]
    if not q:
        return "[TOOL ERROR] graph_search needs a query.", [], None

    if KG is None:
        return "[TOOL ERROR] The knowledge graph is not loaded.", [], None

    import numpy as np
    nodes = KG.nodes
    # ── 1. MEANING ───────────────────────────────────────────────────────────
    dense, qv, sim_of = [], None, {}
    try:
        from .. import embedder
        with _LOCK:
            qv = np.asarray(embedder.embed([q])[0], dtype="float32")
        nq = float(np.linalg.norm(qv)) or 1.0
        qv = qv / nq
        # The unit-normalised node matrix is a pure function of the loaded KG, but this used to be
        # rebuilt on EVERY query: an O(N) Python walk over the node dict, then two (N,768) float32
        # allocations (~140 MB at 22,607 nodes) and a full re-normalisation, to produce a byte-
        # identical array each time. Built once per KG instead, and keyed on the KG object so a
        # reload gets a fresh cache automatically with no signature to keep in sync.
        #
        # EXACTNESS: rows are normalised INDEPENDENTLY, so normalise-then-mask and mask-then-
        # normalise give the same numbers. The integration filter therefore becomes a row select
        # over the cached matrix rather than a reason to rebuild it.
        all_ids, Mn = _dense_matrix(KG, np)
        if all_ids is not None:
            if integrations:
                keep = [i for i, nid in enumerate(all_ids)
                        if (nodes[nid].get("integration") or "").lower() in integrations]
                ids = [all_ids[i] for i in keep]
                M = Mn[keep]
            else:
                ids, M = all_ids, Mn
        else:
            ids, M = [], None
        if len(ids):
            sims = M @ qv
            # Every node's cosine to the query, kept rather than discarded. The graph leg below needs
            # exactly this to weight edges by the QUERY, and recomputing it would be the expensive part.
            sim_of = dict(zip(ids, sims.tolist()))
            top = np.argsort(-sims)[:max(k * 4, 60)]
            dense = [(ids[i], float(sims[i])) for i in top]
    except Exception as e:                                    # noqa: BLE001
        print(f"[kg_worker] graph_search dense leg unavailable: {type(e).__name__}: {e}", flush=True)

    # ── 2. LITERAL — real BM25 over FULL record text ─────────────────────────
    # This used to be `hits / len(terms)` over the 120-char label: no IDF, no length normalisation,
    # so `PromoValidationError` ranked exactly like "the", and anything past character 120 of a
    # record was unreachable. BM25 over `node_text` fixes both.
    lex = []
    try:
        from . import sparse_index
        sidx = sparse_index.for_kg(KG, db=_DB_NAME, sig=SIG)
        if sidx is not None:
            lex = sidx.search(q, k=max(k * 4, 60))
            if integrations:
                lex = [(nid, sc) for nid, sc in lex
                       if (nodes.get(nid, {}).get("integration") or "").lower() in integrations]
    except Exception as e:                                    # noqa: BLE001
        print(f"[kg_worker] graph_search lexical leg degraded: {type(e).__name__}: {e}", flush=True)

    # ── 3. GRAPH — one hop out from the strongest meaning hits ───────────────
    # WAS: weight = EDGE_TRUST[edge_type] — a NINE-VALUE step function over 111,047 edges (all 44,006
    # TOPIC_AFFINITY edges scored exactly 0.35) — then sorted (-w, str(node_id)) and truncated at 30.
    # Inside a trust band that sort is ALPHABETICAL BY NODE ID, and RRF consumes RANK, so this leg fed
    # the fusion a near-random permutation. That — not "one-hop evidence is weak" — is why the measured
    # weight sweep drove g down to 0.3 and made g=1.0 the three worst configurations.
    #
    # The fix is the 2026 consensus that edge weight must be a function of the QUERY, not of the index:
    # QAFD-RAG (arXiv 2605.18775, 21 Apr 2026) w(q,u,v)=sim(h_u,h_v)·(a+b·(sim(h_u,h_q)+sim(h_v,h_q)));
    # QASA (arXiv 2606.30133, 29 Jun 2026) isolates the semantic gate at +7.4 F1 MuSiQue; CatRAG
    # (arXiv 2602.01965, ACL 2026 Findings) names the failure the "Static Graph Fallacy".
    # Those papers must APPROXIMATE "is there a real relation here" with sim(h_u,h_v). We do not have to:
    # we know the relation, its type, its confidence and its extraction score. That is the part of this
    # graph no public benchmark can measure.
    from .agentic.kgstore import EDGE_TRUST, _DEFAULT_TRUST
    # Seed from dense AND lexical. Seeding only from dense made the "independent" third net a
    # derivative of the first — which also quietly violated the independence assumption the Chapman
    # estimator in check_coverage relies on. An identifier query's right seed is the BM25 hit.
    seed_ids = list(dict.fromkeys([nid for nid, _ in dense[:6]] + [nid for nid, _ in lex[:4]]))
    seed_set = set(seed_ids)
    reached = {}
    for sid in seed_ids:
        qu = max(sim_of.get(sid, 0.0), 0.0)          # how good the seed itself was
        cand = []
        for nbr, e in KG.neighbors(sid):
            if nbr in seed_set:
                continue
            if integrations and (nodes.get(nbr, {}).get("integration") or "").lower() not in integrations:
                continue
            et = e.get("edge_type") or ""
            try:
                conf = max(0.1, min(1.0, float(e.get("confidence") or 1.0)))
            except Exception:
                conf = 1.0
            try:
                esc = float(e.get("score") or 0.0)
            except Exception:
                esc = 0.0
            prior = EDGE_TRUST.get(et, _DEFAULT_TRUST) * conf * (0.75 + 0.25 * esc)
            w = prior * (GRAPH_ALPHA + GRAPH_BETA * (qu + max(sim_of.get(nbr, 0.0), 0.0)))
            cand.append((w, nbr, et))
        cand.sort(key=lambda x: (-x[0], str(x[1])))
        for w, nbr, et in cand[:GRAPH_FANOUT]:       # a hub cannot own the leg
            if w > reached.get(nbr, (0.0, ""))[0]:
                reached[nbr] = (w, et)
    graph_rank = sorted(reached.items(), key=lambda x: (-x[1][0], str(x[0])))[:max(k * 2, GRAPH_POOL)]

    # ── FUSE — WEIGHTED Reciprocal Rank Fusion ───────────────────────────────
    # The weights are MEASURED, not chosen. Against an independent LLM-judged qrel (757 labels over
    # 12 queries, TREC-style pooling — see tools/bench_retrieval.py), a 36-point weight sweep gave:
    #
    #     d=1.0 b=0.8 g=0.3   nDCG@10 0.866   <- shipped
    #     d=1.0 b=0.8 g=0.2           0.865
    #     d=1.0 b=0.4 g=0.0           0.858
    #     d=1.0 b=1.0 g=1.0 (uniform) 0.773
    #     d=1.0 b=0.0 g=1.0           0.698   <- worst
    #
    # UNIFORM RRF WAS WORSE THAN PLAIN DENSE SEARCH (0.773 vs 0.811 for dense alone): fusing an
    # equally-weighted graph leg actively degraded the ranking. The three worst weightings in the whole
    # sweep all have g=1.0. A one-hop neighbour is REAL but WEAK evidence — it belongs as a nudge, not
    # as a peer of the retriever that actually understood the query. Down-weighted it is worth ~+1
    # nDCG point over dropping it entirely (0.866 vs 0.858), which is why it stays in at 0.3.
    K = 60.0
    fused = {}
    for name, ranking, w in (("dense", dense, W_DENSE),
                             ("lexical", lex, W_LEXICAL),
                             ("graph", graph_rank, W_GRAPH)):
        if w <= 0:
            continue
        for rank, (nid, _s) in enumerate(ranking):
            fused[nid] = fused.get(nid, 0.0) + w / (K + rank + 1)
    order = sorted(fused.items(), key=lambda x: (-x[1], str(x[0])))[:k]

    dense_ids = {n for n, _ in dense}
    lex_ids = {n for n, _ in lex}
    hop_by = {n: m for n, (w, m) in reached.items()}

    lines, rows = [], []
    for nid, score in order:
        n = nodes.get(nid) or {}
        why = []
        if nid in dense_ids:
            why.append("meaning")
        if nid in lex_ids:
            why.append("literal")
        if nid in hop_by:
            why.append(f"1 hop via {hop_by[nid]}")
        # `node_text` already prefixes "[integration/stream] " for a signal, so adding `src` again
        # printed it twice. Strip our own prefix when the text already carries one.
        txt = (KG.node_text(nid, 220) or KG.label(nid) or "").strip()
        src = "/".join(x for x in (n.get("integration"), n.get("stream")) if x) or n.get("node_type") or "kg"
        body = txt[len(f"[{src}]"):].strip() if txt.startswith(f"[{src}]") else txt
        lines.append(f"  • [{src}] {body}   ({', '.join(why)})")
        rows.append([src, body[:80], ", ".join(why)])

    ms = (_t.perf_counter() - t0) * 1000.0
    header = (f"{len(order)} result(s) for {q!r} — {len(dense)} by meaning, {len(lex)} literal, "
              f"{len(graph_rank)} reached by one graph hop; fused. {ms:.0f}ms.")
    if not order:
        header = (f"Nothing in the graph matches {q!r}"
                  + (f" within {', '.join(integrations)}" if integrations else "") + ".")
    steps = [{"kind": "graph", "title": f"Traversed the graph · {len(order)} hits",
              "detail": f"{ms:.0f}ms · meaning+literal+1-hop"}]
    receipt = {"query": q, "returned": len(order), "dense": len(dense), "lexical": len(lex),
               "graph_hop": len(graph_rank), "ms": round(ms, 1),
               "integrations": integrations or "all",
               "node_ids": [nid for nid, _ in order]}
    data = ({"columns": ["Source", "Record", "Why"], "rows": rows[:30]} if rows else None)
    return header + ("\n" + "\n".join(lines) if lines else ""), steps, receipt, data


_HANDLERS = {
    "graph_search": _h_graph_search,
    "graph_sweep": _h_graph_sweep,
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
        try:
            # Build (or load) the BM25 lexical index now, so the FIRST graph_search does not pay for
            # it. Measured 2.6s over 22,607 nodes; persisted, so a restart on an unchanged graph loads
            # it instead of rebuilding.
            import time as _t
            from . import sparse_index
            _t0 = _t.perf_counter()
            _si = sparse_index.for_kg(KG, db=_DB_NAME, sig=SIG)
            print(f"[kg_worker] BM25 lexical index ready "
                  f"({len(_si.ids) if _si else 0} docs, {_t.perf_counter()-_t0:.1f}s).", flush=True)
            if SWEEP_ON:
                # Time-boxed and fail-open: the worker binds its port only AFTER loading, so an
                # overrun here would fail the WHOLE lane, not just this tool.
                _sweep_corpus()
        except Exception as _e:
            print(f"[kg_worker] BM25 index unavailable (lexical leg degrades): {_e}", flush=True)
    except Exception as e:
        EMBED_READY = False
        print(f"[kg_worker] embedder warm failed (semantic tools degrade): {e}", flush=True)

    import uvicorn
    port = int(os.environ.get("AGENT_KG_WORKER_PORT", "8011"))
    print(f"[kg_worker] serving on 127.0.0.1:{port}", flush=True)
    uvicorn.run(_make_app(), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
