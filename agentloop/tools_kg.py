"""Register the KG DATA tools into the agentloop registry — each RPCs the persistent `kg_worker`.

The 8 receipt-carrying tools (count/breakdown/sample/classify/field_index/distinct_field_values/
search_records/multi_search) live in `brain/read/{evidence_tools,lookup_tools}.py` and need the KG
graph + EmbeddingGemma embedder, which exist only in system python3. The chat server runs in `.venv`,
so these handlers don't call those functions directly — they POST to the long-lived `kg_worker`
(127.0.0.1) and relay its streamed steps + grounded result. Every number is the worker's verbatim
tool number (the recipe is in the result string + the raw receipt goes to `trace` for audit), so the
anti-hallucination contract (CLAUDE.md §0h NUMBER PROTOCOL) holds.

The worker URL, current thread id, and the ACTIVE workspace KG db name are injected by the server via
`bind(url_fn, thread_id_fn, want_db_fn)` so this module stays import-safe and env-agnostic (loop.py runs
in .venv; `httpx` is lazy-imported). `want_db_fn` is load-bearing for tenant isolation: the resident
worker is a single shared process on a fixed port, so every RPC declares which workspace KG it expects
and the worker rejects a wrong-workspace worker with 409 (SEC I001/I022/I024) — see `_make_handler`.

ADDITIVE: registering these is inert until `agentloop.run(..., tool_names=[...])` is called with their
names — the live chat path never does that unless the agent lane is on.
"""
import os

from . import registry

# Injected from server.py at agent-lane setup (defaults make the tools degrade gracefully when unset).
_WORKER_URL_FN = lambda: None          # noqa: E731
_THREAD_ID_FN = lambda: None           # noqa: E731
_WANT_DB_FN = lambda: None             # noqa: E731  # → the ACTIVE workspace's KG db name (tenant guard)
_RPC_TIMEOUT = 120


def _internal_headers():
    """The shared-secret header the (now-authenticated) kg_worker requires on every RPC. The token is
    set process-wide by server.py and inherited by the worker subprocess via {**os.environ}, so both
    sides see the same value; the worker compares with hmac.compare_digest (SEC-007/SEC-024)."""
    return {"X-Atmos-Internal": os.environ.get("ATMOS_INTERNAL_TOKEN", "")}


def bind(url_fn, thread_id_fn=None, want_db_fn=None):
    """Wire the worker-url resolver (and optional thread-id + workspace-KG-db resolvers) from the server.

    `want_db_fn` should return the caller's ACTIVE workspace KG db name (e.g. `_active_kg_db_name()`,
    read from the request contextvar). It is sent as `want_db` on every RPC so the shared worker can
    reject a wrong-workspace worker with 409 (SEC I001/I022/I024). If left unbound the tools still work
    but WITHOUT the cross-workspace guard (single-user / unscoped deploy)."""
    global _WORKER_URL_FN, _THREAD_ID_FN, _WANT_DB_FN
    if callable(url_fn):
        _WORKER_URL_FN = url_fn
    if callable(thread_id_fn):
        _THREAD_ID_FN = thread_id_fn
    if callable(want_db_fn):
        _WANT_DB_FN = want_db_fn


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None


def _make_handler(name):
    """Build the _exec_tool-shaped generator for one worker tool (identical body, differs by name)."""
    def handler(args, trace):
        # LIVENESS PING: emit an immediate step BEFORE we call _WORKER_URL_FN (which can block up to
        # AGENT_KG_WORKER_BOOT_SEC ≈ 40-90s spawning the worker). Without it the UI shows a long silent
        # freeze between "reasoning done" and "tool started". Rendered as a small "Opening data workspace…"
        # row; it's replaced by the real step when the tool actually runs.
        _prep_sid = f"prep_{name}_{id(args)}"
        yield {"type": "step", "step": {"kind": "graph", "title": name,
                                        "detail": "opening data workspace…", "sid": _prep_sid}}
        url = _safe(_WORKER_URL_FN)
        if not url:
            # visible step so the attempt isn't INVISIBLE in the timeline (loop philosophy §0k)
            yield {"type": "step", "step": {"kind": "graph", "title": name,
                                            "detail": "data worker unavailable", "sid": _prep_sid}}
            yield ("__result__", f"[TOOL ERROR] `{name}` is unavailable (the KG data worker isn't "
                                 f"running). This is a system failure, NOT data — tell the user the "
                                 f"lookup failed; do not cite it as a number or guess one.")
            return
        # HOT-PATH EMBEDDING LOCK (M4): semantic_query is NOT in any exposed schema, but strip it
        # defensively so a model that leaks it can never trigger lookup_tools' ~1GB embedder.
        if isinstance(args, dict) and "semantic_query" in args:
            args = {k: v for k, v in args.items() if k != "semantic_query"}
        import httpx
        # SEC (I001/I022/I024): declare the ACTIVE workspace's KG db so the resident worker's per-RPC
        # identity guard (kg_worker /tool → 409 on db mismatch) can reject a wrong-workspace worker.
        # Without want_db that guard is dead code, and a concurrent kill+respawn on the shared worker
        # port lets this RPC land on ANOTHER workspace's KG (cross-tenant read). We FAIL CLOSED — never
        # surface a mismatched worker's numbers. (Unbound resolver → want_db falsy → guard inert, same
        # behavior as before for single-user/unscoped deploys.)
        want_db = _safe(_WANT_DB_FN)
        body = {"args": args or {}, "thread_id": _safe(_THREAD_ID_FN)}
        if want_db:
            body["want_db"] = want_db
        resp = None
        for _attempt in range(2):
            try:
                resp = httpx.post(f"{url}/tool/{name}", json=body,
                                  headers=_internal_headers(), timeout=_RPC_TIMEOUT)
            except Exception as e:                              # noqa: BLE001
                yield ("__result__", f"[TOOL ERROR] `{name}` could not reach the data worker "
                                     f"({type(e).__name__}). This is a system failure, NOT data — report "
                                     f"that the lookup failed; do not invent a number.")
                return
            # 409 = the shared worker is bound to a DIFFERENT workspace's KG (a concurrent respawn raced
            # our url resolution). Re-resolve the url (which kills+respawns the worker for OUR db) and
            # retry ONCE; never accept the mismatched worker's data.
            if resp.status_code == 409 and want_db and _attempt == 0:
                url = _safe(_WORKER_URL_FN)
                if not url:
                    yield {"type": "step", "step": {"kind": "graph", "title": name,
                                                    "detail": "data worker unavailable"}}
                    yield ("__result__", f"[TOOL ERROR] `{name}` is unavailable (the KG data worker isn't "
                                         f"running). This is a system failure, NOT data — tell the user the "
                                         f"lookup failed; do not cite it as a number or guess one.")
                    return
                continue
            break
        if resp is not None and resp.status_code == 409:
            # Still the wrong workspace after a respawn+retry → FAIL CLOSED. Surfacing this worker's
            # numbers would be a cross-tenant read.
            yield {"type": "step", "step": {"kind": "graph", "title": name, "state": "err",
                                            "detail": "workspace data worker mismatch"}}
            yield ("__result__", f"[TOOL ERROR] `{name}` could not reach THIS workspace's data worker "
                                 f"(it is serving a different workspace). This is a system failure, NOT "
                                 f"data — report that the lookup failed; do not invent or cite a number.")
            return
        try:
            d = resp.json()
        except Exception as e:                                  # noqa: BLE001
            yield ("__result__", f"[TOOL ERROR] `{name}` could not reach the data worker "
                                 f"({type(e).__name__}). This is a system failure, NOT data — report "
                                 f"that the lookup failed; do not invent a number.")
            return
        # Belt-and-suspenders: if the worker echoes its bound db, refuse a mismatch (defense in depth if
        # the 409 guard is ever bypassed). No-op today — the /tool success body carries no `db`.
        if want_db and isinstance(d, dict) and d.get("db") and str(d.get("db")) != str(want_db):
            yield ("__result__", f"[TOOL ERROR] `{name}` returned data from the wrong workspace and was "
                                 f"discarded. This is a system failure, NOT data — do not cite a number.")
            return
        for st in (d.get("steps") or []):
            if isinstance(st, dict):
                yield {"type": "step", "step": st}
        if isinstance(d.get("data"), dict) and d["data"].get("rows"):
            yield {"type": "agent_data", "data": d["data"]}      # structured rows → server dashboard fallback
        if d.get("receipt") is not None:
            trace.append((name, str(d["receipt"])[:200]))       # audit only — NOT shown to the model
        res = d.get("result")
        if not res and d.get("error"):
            res = f"`{name}` error: {d['error']}"
        yield ("__result__", res or f"`{name}` returned no result.")
    handler.__name__ = f"_kg_{name}"
    return handler


# ── schemas (derived from the REAL signatures in evidence_tools.py / lookup_tools.py) ──────────
_FILTERS = {
    "type": "object",
    "description": "Filter the events/records. All optional; combine freely.",
    "properties": {
        "integrations": {"type": "array", "items": {"type": "string"},
                         "description": "Restrict to these integrations (e.g. ['stripe','mixpanel'])."},
        "streams": {"type": "array", "items": {"type": "string"}},
        "pairs": {"type": "object",
                  "description": "Exact field=value pairs, e.g. {\"status\":\"failed\"}. Use REAL field "
                                 "keys learned from kg_sample/field_index — never guess."},
        "text": {"type": "string", "description": "Free-text substring match over the record text."},
        "time_from": {"type": "string", "description": "ISO date lower bound."},
        "time_to": {"type": "string", "description": "ISO date upper bound."},
        "ids": {"type": "array", "items": {"type": "string"}},
    },
}


def register_all():
    registry.register(
        "graph_search",
        description=(
            "SEARCH THE KNOWLEDGE GRAPH BY MEANING — your default way to find out what happened, what "
            "was reported, or what relates to something. Give it a question or a topic in plain words. "
            "It fuses three retrievers: semantic similarity, literal token match, and one hop across "
            "real graph edges (so it finds records that never mention your words but are connected to "
            "ones that do). Returns real records with their source and why each surfaced, in about a "
            "tenth of a second. Prefer this over guessing filters; use kg_count/kg_breakdown when you "
            "need an exact NUMBER rather than the records themselves."),
        parameters={"type": "object",
                    "properties": {
                        "query": {"type": "string",
                                  "description": "What to look for, in plain words."},
                        "limit": {"type": "integer", "description": "How many records (default 12)."},
                        "integrations": {"type": "array", "items": {"type": "string"},
                                         "description": "Optional: restrict to these tools."}},
                    "required": ["query"]},
        handler=_make_handler("graph_search"))

    # EXHAUSTIVE counterpart — default OFF (RAG_SWEEP_TOOL). Registered only when enabled so the
    # tool-schema prefix is byte-identical while off (§0ax: a changed prefix costs the ~99.99%
    # prompt-cache hit and ~2.3x first-token latency).
    if os.environ.get("RAG_SWEEP_TOOL", "0") == "1":
        registry.register(
            "graph_sweep",
            description=(
                "EXHAUSTIVE SWEEP — use when the question asks for EVERY / ALL / a COMPLETE LIST, or "
                "for the ORDER things happened in. graph_search RANKS and returns the best ~40; this "
                "one sweeps to saturation and tells you whether the set is COMPLETE or truncated. "
                "Pass the concrete named things as `anchors` (a version, an error class, a service, a "
                "ticket key) — that is what it sweeps on. Slower than graph_search; use graph_search "
                "for 'find records about X', and kg_count when you only need a number."),
            parameters={"type": "object",
                        "properties": {
                            "query": {"type": "string", "description": "The question, in plain words."},
                            "anchors": {"type": "array", "items": {"type": "string"},
                                        "description": "The concrete named things to sweep for."},
                            "integrations": {"type": "array", "items": {"type": "string"},
                                             "description": "Optional: restrict to these tools."},
                            "timeline": {"type": "boolean",
                                         "description": "Also return a chronology of the matches."}},
                        "required": ["query"]},
            handler=_make_handler("graph_sweep"))

    registry.register(
        "kg_sample",
        description=("Return up to N REAL records matching filters, with their actual field keys + "
                     "values. ALWAYS sample before counting/filtering so you use the data's real "
                     "field/event names, not guesses."),
        parameters={"type": "object",
                    "properties": {"filters": _FILTERS, "n": {"type": "integer"}},
                    "required": ["filters"]},
        handler=_make_handler("kg_sample"))

    registry.register(
        "kg_count",
        description=("Count events/records matching exact filters. Returns a grounded number with its "
                     "filter recipe. Sample first to learn the real field/event names before filtering."),
        parameters={"type": "object", "properties": {"filters": _FILTERS}, "required": ["filters"]},
        handler=_make_handler("kg_count"))

    registry.register(
        "kg_breakdown",
        description=("Group matching events by a dimension and return (value,count) pairs. `by` may be "
                     "a canonical dim (event_name|version|platform|actor|outcome|time) or a literal "
                     "dotted field key. Use to learn a distribution before counting a slice."),
        parameters={"type": "object",
                    "properties": {"filters": _FILTERS,
                                   "by": {"type": "string"},
                                   "top_n": {"type": "integer"}},
                    "required": ["filters", "by"]},
        handler=_make_handler("kg_breakdown"))

    registry.register(
        "kg_classify",
        description=("Classify matching events into success/failure/neutral by DISCOVERING where the "
                     "outcome lives (event name, a status field, a boolean) — not by keyword. Returns "
                     "grounded counts per bucket and which concrete values were treated as each outcome."),
        parameters={"type": "object",
                    "properties": {"filters": _FILTERS,
                                   "intent": {"type": "string", "enum": ["success", "failure", "both"]}},
                    "required": ["filters"]},
        handler=_make_handler("kg_classify"))

    registry.register(
        "field_index",
        description=("Discover the real schema — the field/event-name keys per integration+stream "
                     "across all 18 integrations. Call when you don't know a tool's field names."),
        parameters={"type": "object",
                    "properties": {"integration": {"type": "string"}},
                    "required": []},
        handler=_make_handler("field_index"))

    registry.register(
        "distinct_field_values",
        description=("List the distinct values (with counts) of one field in one integration — e.g. all "
                     "'status' values in jira."),
        parameters={"type": "object",
                    "properties": {"integration": {"type": "string"},
                                   "field": {"type": "string"},
                                   "stream": {"type": "string"},
                                   "limit": {"type": "integer"}},
                    "required": ["integration", "field"]},
        handler=_make_handler("distinct_field_values"))

    registry.register(
        "kg_search_records",
        description=("Search records in one or more integrations by keywords / field filters / time "
                     "window, sorted by relevance|latest|oldest. Returns matching records + the total. "
                     "Use for specific records (jira tickets, slack messages, files)."),
        parameters={"type": "object",
                    "properties": {
                        "integrations": {"type": "array", "items": {"type": "string"}},
                        "keywords": {"type": "array", "items": {"type": "string"}},
                        # semantic_query intentionally NOT exposed — it triggers the ~1GB embedder
                        # (lookup_tools.embed), which must never run on the chat hot path (M4). The
                        # keyword + field-filter SQL path is the only lookup surface here.
                        "field_filters": {"type": "object"},
                        "stream": {"type": "string"},
                        "since": {"type": "string"}, "until": {"type": "string"},
                        "sort": {"type": "string", "enum": ["relevance", "latest", "oldest"]},
                        "limit": {"type": "integer"}},
                    "required": []},
        handler=_make_handler("kg_search_records"))

    registry.register(
        "kg_multi_search",
        description=("Search ACROSS several named integrations at once and get per-integration counts + "
                     "a grand total (e.g. error tickets in jira + sentry + datadog). Use when the user "
                     "names 2+ tools or asks for a cross-tool total."),
        parameters={"type": "object",
                    "properties": {
                        "integrations": {"type": "array", "items": {"type": "string"}},
                        "keywords": {"type": "array", "items": {"type": "string"}},
                        # semantic_query intentionally NOT exposed (hot-path embedding lock — see kg_search_records)
                        "field_filters": {"type": "object"},
                        "per_integration": {"type": "integer"},
                        "total_limit": {"type": "integer"},
                        "sort": {"type": "string"},
                        "since": {"type": "string"}, "until": {"type": "string"}},
                    "required": []},
        handler=_make_handler("kg_multi_search"))

    registry.register(
        "data_lookup",
        description=("DYNAMIC multi-source record lookup: request DIFFERENT depths + DIFFERENT filters PER "
                     "integration in ONE call. Use this for 'top 5 jira tickets AND top 3 zendesk tickets', "
                     "'latest 10 slack messages from #eng + newest 5 notion pages', or any query that wants "
                     "an INDEPENDENT limit/filter/sort per tool. Each spec runs its own keyword + field + "
                     "time filter and its own limit; returns per-source counts, the returned records, and a "
                     "grand total. Prefer this over kg_multi_search when the per-tool limits differ. Pure "
                     "SQL/keyword — never guess field keys, learn them from kg_sample/field_index first."),
        parameters={"type": "object",
                    "properties": {
                        "specs": {"type": "array", "items": {
                            "type": "object",
                            "properties": {
                                "integration": {"type": "string", "description": "the integration slug, e.g. 'jira'"},
                                "keywords": {"type": "array", "items": {"type": "string"}},
                                "field_filters": {"type": "object",
                                                  "description": "exact field=value pairs (REAL keys from kg_sample/field_index)"},
                                "stream": {"type": "string"},
                                "since": {"type": "string"}, "until": {"type": "string"},
                                "sort": {"type": "string", "enum": ["relevance", "latest", "oldest"]},
                                "limit": {"type": "integer", "description": "how many records from THIS source"}},
                            "required": ["integration"]}},
                        "total_limit": {"type": "integer", "description": "optional cap on the merged list"}},
                    "required": ["specs"]},
        handler=_make_handler("data_lookup"))

    registry.register(
        "kg_who_is",
        description=("Look up a PERSON (or team/company/service) WHO IS IN THE USER'S WORKSPACE and return "
                     "the REAL work items connected to them in the knowledge graph — the records they're "
                     "assigned to, reported, own, or are mentioned in — so you can REASON about what they "
                     "are working on. ALWAYS use this (not kg_search_records / kg_multi_search) for "
                     "'tell me about <person>', 'what is <person> working on', 'what are <person>'s tickets' "
                     "— it is ENTITY-SCOPED (their actual graph connections), not a noisy keyword dump. It "
                     "is NOT a public-web identity search; if the name isn't an entity it says so."),
        parameters={"type": "object",
                    "properties": {"name": {"type": "string",
                                            "description": "The person/entity name, e.g. 'Emma Wilson'."}},
                    "required": ["name"]},
        handler=_make_handler("kg_who_is"))
