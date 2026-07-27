"""Evidence Analyst tool belt (Phase 1) — deterministic, DB-side, receipt-carrying.

Every tool returns {ok, value/rows, recipe, sql, notes} — the receipt travels with the
number so answers can only cite measured facts. Nothing integration-specific is hardcoded:
field semantics are DISCOVERED by sampling real rows per (integration, stream) and cached
with a corpus signature (FieldIndex). structured_fields is stored as a JSON STRING in
ArcadeDB, so server-side equality uses exact '"key": "value"' LIKE pairs (verified live);
range/derived predicates fall back to a CAPPED Python residual whose row count is reported
in the receipt (no silent truncation).
"""
import json
import os
import re
from collections import Counter
from datetime import datetime, timezone

from .. import arcade, config

# ── generic flatteners (shape-driven, not vocabulary-driven) ─────────────────────────

_FLATTEN_MAX_DEPTH = int(getattr(config, "EVIDENCE_FLATTEN_DEPTH", 3))  # tunable; default = the
# scale-verified value (3) so behavior is unchanged — raise it to discover more deeply-nested fields.


def _flatten(obj, out=None, prefix="", depth=0):
    if out is None:
        out = {}
    if depth > _FLATTEN_MAX_DEPTH or obj is None:
        return out
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, (dict, list)):
                _flatten(v, out, key, depth + 1)
            else:
                out[key] = v
    elif isinstance(obj, list):
        for i, v in enumerate(obj[:8]):
            _flatten(v, out, f"{prefix}[{i}]", depth + 1)
    return out


def _parse_sf(raw):
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip().startswith("{"):
        try:
            return json.loads(raw)
        except Exception:
            return {}
    return {}


_TS_KEY = re.compile(r"(^|[._])(time|date|created|updated|occurred|timestamp|received|resolved|closed|_at$|at$)", re.I)
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?")


def _to_ts(v):
    """Value → aware UTC datetime, or None. Accepts ISO strings and unix epochs."""
    try:
        if isinstance(v, (int, float)) and 1e9 < float(v) < 4e12:
            sec = float(v) / (1000.0 if float(v) > 1e11 else 1.0)
            return datetime.fromtimestamp(sec, tz=timezone.utc)
        if isinstance(v, str) and _ISO.match(v.strip()):
            s = v.strip().replace("Z", "+00:00")
            dt = datetime.fromisoformat(s[:32] if "+" in s[:32] else s[:26])
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None
    return None


def row_timestamp(flat):
    """Best timestamp for a flattened row — key-hinted first, then any parsable value."""
    best = None
    for k, v in flat.items():
        ts = _to_ts(v)
        if ts is None:
            continue
        if _TS_KEY.search(k):
            return ts
        best = best or ts
    return best


# ── FieldIndex: per-(integration, stream) schema discovered from real rows ───────────

_DIM_PATTERNS = {
    "event_name": re.compile(r"(^|[._])(event|event_type|action|activity|type|name|title)$", re.I),
    "version":    re.compile(r"version", re.I),
    "platform":   re.compile(r"(platform|os\b|device|browser|channel)", re.I),
    "actor":      re.compile(r"(user|actor|distinct_id|customer|email|author|assignee|reporter)", re.I),
    "outcome":    re.compile(r"(status|outcome|result|state|success|failed|error|severity|resolution)", re.I),
}

_index_cache = {"sig": None, "idx": None}


def _corpus_sig():
    rows = arcade.query("SELECT integration, count(*) as c FROM signal_clean GROUP BY integration")
    return "|".join(f"{r['integration']}:{r['c']}" for r in sorted(rows, key=lambda r: str(r["integration"])))


# ── FieldIndex persistence ───────────────────────────────────────────────────────────
# WHY: building the index costs one unindexed `WHERE integration=:i AND stream=:s` scan PER
# (integration, stream) pair — MEASURED 84-233s over 77 pairs on the live atmos_kg, of which
# ~96% is those per-pair sampling queries (signal_clean has no index on integration/stream,
# and by project rule §0h it must not get one). It was memoised ONLY in `_index_cache`, a
# module global, so every FRESH PROCESS paid the whole thing again — and the investigation
# runs in a subprocess, so it paid it on every single run. It blocks describe_data,
# count_events/breakdown, classify_events and therefore the tracking metric.
#
# The fix is the pattern this codebase already uses twice: persist the built artifact to
# ~/.cache/atmos_kg/, keyed by a signature that changes when the inputs change, and reload it.
#   · brain/read/agentic/kgstore.py  — HNSW index + meta.json under ann/<db>/, keyed by sig
#   · brain/embed_cache.py           — model outputs in SQLite, keyed by (model, prompt, dim, text)
#
# THE KEY IS THE WHOLE CORRECTNESS ARGUMENT:
#   · <db>   — the directory is named for the RESOLVED database, read at call time exactly as
#              arcade._post does (`db or config.ARCADE_DB`). evidence_tools uses the bare
#              `arcade.query`, i.e. the process-global BRAIN_DB, and per-workspace isolation
#              (§0x) is carried ENTIRELY by that db name. Two workspaces must never share a
#              file. The db is ALSO stored inside the doc and re-checked on load, so even a
#              hand-moved/symlinked file cannot cross tenants.
#   · sig    — `_corpus_sig()`, the same per-integration row-count fingerprint the in-memory
#              cache already keys on, so NEW DATA INVALIDATES the file (identical staleness
#              semantics to today's behaviour, just durable).
#   · sample_n / flatten_depth — both change what the index CONTAINS, so a knob change must
#              MISS rather than silently return an index built under different settings (the
#              lesson embed_cache spells out for model/prompt/dim).
#   · schema — bump _FI_SCHEMA to invalidate every file at once (mirrors kgstore.ANN_SCHEMA).
#
# On-disk format: JSON with the index's tuple keys (integration, stream) encoded EXPLICITLY as
# a list of {integration, stream, value} entries — a JSON object cannot hold a tuple key, and
# str()-ing it would be a lossy, ambiguous round-trip. List order preserves the dict's
# insertion order, so the reloaded index compares equal key-for-key, value-for-value.
_FI_SCHEMA = 1


def _fi_cache_dir():
    """~/.cache/atmos_kg/fieldindex/<db>/ — same sanitisation as kgstore._cache_dir."""
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(config.ARCADE_DB or "atmos_kg"))[:80]
    p = os.path.join(os.path.expanduser(config.EVIDENCE_INDEX_CACHE_DIR), safe)
    os.makedirs(p, exist_ok=True)
    return p


def _fi_cache_key(sig):
    """Everything that changes the index's CONTENT. A mismatch rebuilds; it never returns stale."""
    return "|".join((f"v{_FI_SCHEMA}", f"n{int(config.EVIDENCE_INDEX_SAMPLE_N)}",
                     f"d{int(_FLATTEN_MAX_DEPTH)}", "sig:" + str(sig)))


def _fi_load(sig):
    """Reload the persisted index, or None. Absent/corrupt/stale/foreign → None (rebuild)."""
    if not getattr(config, "EVIDENCE_INDEX_CACHE", True):
        return None
    try:
        path = os.path.join(_fi_cache_dir(), "index.json")
        if not os.path.exists(path):
            return None
        with open(path, "r", encoding="utf-8") as fh:
            doc = json.load(fh)
        # Both guards must hold: the content key AND the database this file was built from.
        if doc.get("key") != _fi_cache_key(sig) or doc.get("db") != str(config.ARCADE_DB):
            return None
        out = {}
        for e in doc.get("entries") or []:
            out[(e["integration"], e["stream"])] = e["value"]
        return out or None          # empty → rebuild, matching the in-memory truthiness check
    except Exception as e:
        print(f"[evidence_tools] field-index cache unreadable ({type(e).__name__}: {e}) — rebuilding",
              flush=True)
        return None


def _fi_save(sig, idx):
    """Persist the built index. Best-effort — a cache write must never break a caller."""
    if not getattr(config, "EVIDENCE_INDEX_CACHE", True) or not idx:
        return
    tmp = None
    try:
        path = os.path.join(_fi_cache_dir(), "index.json")
        doc = {"key": _fi_cache_key(sig), "db": str(config.ARCADE_DB), "sig": sig,
               "schema": _FI_SCHEMA, "sample_n": int(config.EVIDENCE_INDEX_SAMPLE_N),
               "flatten_depth": int(_FLATTEN_MAX_DEPTH), "pairs": len(idx),
               "built_at": datetime.now(timezone.utc).isoformat(),
               "entries": [{"integration": i, "stream": s, "value": v} for (i, s), v in idx.items()]}
        # Atomic: a concurrent reader (kg_worker + investigation subprocess run side by side)
        # must never observe a half-written file. No `default=` on the dump — a value that is
        # not JSON-native must FAIL the write, not be silently coerced into a lossy round-trip.
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(doc, fh)
        os.replace(tmp, path)
    except Exception as e:
        print(f"[evidence_tools] field-index cache write failed ({type(e).__name__}: {e})", flush=True)
        try:
            if tmp:
                os.remove(tmp)
        except Exception:
            pass


def field_index(force=False):
    """{(integration, stream): {dim: [keys...], 'keys': {key: [sample values]}}} — cached.

    Three tiers, cheapest first: the in-process memo, the on-disk cache for this database
    (see the note above), then the full DB build. `force=True` bypasses both caches and
    refreshes them.
    """
    sig = _corpus_sig()
    if not force and _index_cache["sig"] == sig and _index_cache["idx"]:
        return _index_cache["idx"]
    if not force:
        disk = _fi_load(sig)
        if disk:
            _index_cache.update(sig=sig, idx=disk)
            return disk
    idx = {}
    pairs = arcade.query("SELECT integration, stream, count(*) as c FROM signal_clean GROUP BY integration, stream")
    for p in sorted(pairs, key=lambda r: (str(r["integration"]), str(r["stream"]))):
        integ, stream = p.get("integration"), p.get("stream")
        if not integ:
            continue
        rows = arcade.query(
            "SELECT structured_fields FROM signal_clean WHERE integration = :i AND stream = :s "
            f"LIMIT {int(config.EVIDENCE_INDEX_SAMPLE_N)}", {"i": integ, "s": stream})
        keys, dims = {}, {d: [] for d in _DIM_PATTERNS}
        for r in rows:
            flat = _flatten(_parse_sf(r.get("structured_fields")))
            for k, v in flat.items():
                vals = keys.setdefault(k, [])
                if len(vals) < 4 and v not in vals:
                    vals.append(v)
        for k in keys:
            for dim, pat in _DIM_PATTERNS.items():
                if pat.search(k) and k not in dims[dim]:
                    dims[dim].append(k)
        dims["time"] = [k for k in keys if _TS_KEY.search(k) and any(_to_ts(v) for v in keys[k])]
        idx[(integ, stream)] = {**dims, "keys": keys, "row_count": p.get("c")}
    _index_cache.update(sig=sig, idx=idx)
    _fi_save(sig, idx)
    return idx


# ── filter compiler ──────────────────────────────────────────────────────────────────
# filters = {integrations:[..], streams:[..], pairs:{key: value|[values]}, text:str,
#            time_from:iso, time_to:iso, ids:[signal_ids]}

def _esc(s):
    # Neutralize the characters that could alter a LIKE/IN string literal or inject a line: quotes,
    # backslash, and control chars. Values are SELECT-only over signal_clean (the agent already has read
    # access — no escalation), but this keeps a crafted filter value from breaking the query structure.
    out = str(s).replace("\\", "").replace("'", "").replace('"', "")
    return "".join(ch for ch in out if ch >= " " or ch == "\t").replace("\t", " ")


def _like_escape(s):
    # ArcadeDB's SQL parser REJECTS a `LIKE … ESCAPE '\'` clause (HTTP 500 — verified live), so we can't
    # backslash-escape wildcards. Instead STRIP the LIKE wildcards (% and _) and any backslash from the
    # caller value, so a stray one can't act as a wildcard and no ESCAPE clause is needed.
    return str(s).replace("%", "").replace("_", "").replace("\\", "")


def _pair_like(key, val, params, pfx):
    """Exact JSON-pair LIKE alternatives for one key=value (string + bare for num/bool).
    The whole LIKE pattern is BOUND as a parameter (the value is never inlined into the SQL
    string), so the query structure no longer rests on _esc string-stripping. _esc is kept on
    the embedded leaf key as belt-and-suspenders."""
    k = _esc(key).split(".")[-1]          # match leaf key regardless of nesting
    v = _esc(val)
    params[pfx + "s"] = f'%"{k}": "{v}"%'
    alts = [f"structured_fields LIKE :{pfx}s"]
    if isinstance(val, (int, float, bool)) or (isinstance(val, str) and re.fullmatch(r"-?\d+(\.\d+)?|true|false", val or "")):
        params[pfx + "n"] = f'%"{k}": {v.lower() if str(val).lower() in ("true", "false") else v}%'
        alts.append(f"structured_fields LIKE :{pfx}n")
    return "(" + " OR ".join(alts) + ")"


def compile_filters(f):
    """→ (where_sql, params, residual: {time_from, time_to} or None, recipe dict).

    Every agent-controlled filter value is passed to ArcadeDB as a BOUND parameter (:name) —
    IN-lists and LIKE patterns alike — so the query structure never depends on string-escaping
    (mirrors the parameterized queries in field_index()/topics()/who_is())."""
    f = dict(f or {})
    where, params, notes = [], {}, []
    integs = [x for x in (f.get("integrations") or []) if x]
    if integs:
        params["_integs"] = [_esc(x) for x in integs]
        where.append("integration IN :_integs")
    streams = [x for x in (f.get("streams") or []) if x]
    if streams:
        params["_streams"] = [_esc(x) for x in streams]
        where.append("stream IN :_streams")
    pi = 0
    for k, v in (f.get("pairs") or {}).items():
        vals = v if isinstance(v, list) else [v]
        ors = []
        for one in vals:
            if one is None or str(one) == "":
                continue
            ors.append(_pair_like(k, one, params, f"_p{pi}"))
            pi += 1
        if ors:
            where.append("(" + " OR ".join(ors) + ")")
    if f.get("text"):
        # Neutralize LIKE wildcards (%/_) in the user's free-text so it matches as a literal
        # substring (a stray '%' can't turn into "match every row"); the pattern is bound.
        params["_txt"] = "%" + _like_escape(_esc(f["text"]).lower()) + "%"
        where.append("(normalized_text.toLowerCase() LIKE :_txt OR structured_fields.toLowerCase() LIKE :_txt)")
    # NEGATION — exclude rows matching a key=value (the model can now say "NOT status=resolved").
    # Same exact-JSON-pair matching as `pairs`, wrapped in NOT (…). Additive; empty → no-op.
    for k, v in (f.get("not_pairs") or {}).items():
        vals = v if isinstance(v, list) else [v]
        ors = []
        for one in vals:
            if one is None or str(one) == "":
                continue
            ors.append(_pair_like(k, one, params, f"_np{pi}"))
            pi += 1
        if ors:
            where.append("NOT (" + " OR ".join(ors) + ")")
    # KEY PRESENCE / ABSENCE — "rows that HAVE an `assignee` field" / "rows with NO `error` field".
    # A JSON key is present as `"<leafkey>":` inside the structured_fields string. Bound param.
    hk = 0
    for key in (f.get("has_keys") or []):
        leaf = _esc(str(key)).split(".")[-1]
        if not leaf:
            continue
        params[f"_hk{hk}"] = f'%"{leaf}":%'
        where.append(f"structured_fields LIKE :_hk{hk}")
        hk += 1
    for key in (f.get("missing_keys") or []):
        leaf = _esc(str(key)).split(".")[-1]
        if not leaf:
            continue
        params[f"_hk{hk}"] = f'%"{leaf}":%'
        where.append(f"NOT (structured_fields LIKE :_hk{hk})")
        hk += 1
    ids = [x for x in (f.get("ids") or []) if x]
    if ids:
        capped = ids[: int(config.EVIDENCE_MAX_IDS_IN)]
        if len(capped) < len(ids):
            notes.append(f"ids capped {len(ids)}→{len(capped)}")
        params["_ids"] = [_esc(x) for x in capped]
        where.append("signal_id IN :_ids")
    residual = None
    if f.get("time_from") or f.get("time_to"):
        residual = {"time_from": _to_ts(f.get("time_from")), "time_to": _to_ts(f.get("time_to"))}
        notes.append("time range evaluated row-side (timestamps live inside structured_fields)")
    wsql = (" WHERE " + " AND ".join(where)) if where else ""
    recipe = {k: v for k, v in f.items() if v}
    return wsql, params, residual, {"filters": recipe, "notes": notes}


def _residual_rows(wsql, params, residual, want_fields, cap):
    """Fetch the server-narrowed slice (capped, reported) and apply row-side predicates."""
    rows = arcade.query(f"SELECT {want_fields} FROM signal_clean{wsql} LIMIT {int(cap)}", params)
    capped = len(rows) >= int(cap)
    out = []
    for r in rows:
        flat = _flatten(_parse_sf(r.get("structured_fields")))
        ts = row_timestamp(flat)
        if residual:
            if residual.get("time_from") and (ts is None or ts < residual["time_from"]):
                continue
            if residual.get("time_to") and (ts is None or ts > residual["time_to"]):
                continue
        r["_flat"], r["_ts"] = flat, ts
        out.append(r)
    return out, capped, len(rows)


# ── tools ────────────────────────────────────────────────────────────────────────────

def count(filters):
    wsql, params, residual, recipe = compile_filters(filters)
    sql = f"SELECT count(*) as c FROM signal_clean{wsql}"
    if not residual:
        n = (arcade.query(sql, params) or [{}])[0].get("c", 0)
        return {"ok": True, "tool": "count", "value": n, "server_side": True, "sql": sql, "recipe": recipe}
    rows, capped, scanned = _residual_rows(wsql, params, residual, "signal_id, structured_fields",
                                           config.EVIDENCE_SCAN_CAP)
    rec = {**recipe, "rows_scanned": scanned, "capped": capped}
    return {"ok": True, "tool": "count", "value": len(rows), "server_side": False, "sql": sql, "recipe": rec}


def breakdown(filters, by, top_n=None):
    """Grouped counts for a canonical dim ('event_name'/'version'/...) or a literal key."""
    top_n = int(top_n or config.EVIDENCE_BREAKDOWN_TOP)
    wsql, params, residual, recipe = compile_filters(filters)
    rows, capped, scanned = _residual_rows(wsql, params, residual, "signal_id, integration, stream, structured_fields",
                                           config.EVIDENCE_SCAN_CAP)
    idx = field_index()
    c, missing = Counter(), 0
    for r in rows:
        keys = ([by] if "." in by or by not in _DIM_PATTERNS and by != "time"
                else (idx.get((r.get("integration"), r.get("stream")), {}).get(by) or []))
        keys = keys or [by]
        val = next((r["_flat"][k] for k in keys if k in r["_flat"]), None)
        if val is None:
            val = next((v for k, v in r["_flat"].items() if k.split(".")[-1] == by), None)
        if val is None:
            missing += 1
        else:
            c[str(val)[:80]] += 1
    top = c.most_common(top_n)
    other = sum(c.values()) - sum(n for _, n in top)
    return {"ok": True, "tool": "breakdown", "by": by, "rows": top,
            "other_values": len(c) - len(top), "other_count": other, "missing_field": missing,
            "rows_scanned": scanned, "capped": capped, "recipe": recipe}


def sample(filters, n=None):
    n = int(n or config.EVIDENCE_SAMPLE_N)
    wsql, params, residual, recipe = compile_filters(filters)
    rows, capped, scanned = _residual_rows(wsql, params, residual,
                                           "signal_id, integration, stream, normalized_text, structured_fields",
                                           max(n * 6, 60))
    out = [{"signal_id": r.get("signal_id"), "integration": r.get("integration"), "stream": r.get("stream"),
            "text": (r.get("normalized_text") or "")[:300], "fields": r["_flat"],
            "ts": r["_ts"].isoformat() if r["_ts"] else None} for r in rows[:n]]
    return {"ok": True, "tool": "sample", "rows": out, "rows_scanned": scanned, "capped": capped, "recipe": recipe}


def timeline_density(filters, bucket="day"):
    wsql, params, residual, recipe = compile_filters(filters)
    rows, capped, scanned = _residual_rows(wsql, params, residual, "signal_id, structured_fields",
                                           config.EVIDENCE_SCAN_CAP)
    fmt = {"day": "%Y-%m-%d", "week": "%Y-W%W", "month": "%Y-%m", "hour": "%Y-%m-%d %H:00"}.get(bucket, "%Y-%m-%d")
    c, no_ts = Counter(), 0
    for r in rows:
        if r["_ts"] is None:
            no_ts += 1
        else:
            c[r["_ts"].strftime(fmt)] += 1
    return {"ok": True, "tool": "timeline_density", "bucket": bucket, "rows": sorted(c.items()),
            "skipped_no_timestamp": no_ts, "rows_scanned": scanned, "capped": capped, "recipe": recipe}


def topics(text, top_n=8):
    """Label/keyword match over topic+umbrella nodes (cosine entry arrives with the Phase-2 agent)."""
    t = (text or "").lower()
    lim = int(top_n)
    rows = arcade.query(
        "SELECT node_id, node_type, label, properties FROM kg_nodes "
        f"WHERE (node_type='topic' OR node_type='umbrella') AND label.toLowerCase() LIKE :t LIMIT {lim}",
        {"t": "%" + _like_escape(t) + "%"})
    if not rows:
        words = [w for w in re.findall(r"[a-z0-9]{4,}", t)][:4]
        if words:
            params = {f"w{i}": "%" + _like_escape(w) + "%" for i, w in enumerate(words)}
            ors = " OR ".join(f"label.toLowerCase() LIKE :w{i}" for i in range(len(words)))
            rows = arcade.query("SELECT node_id, node_type, label, properties FROM kg_nodes "
                                f"WHERE (node_type='topic' OR node_type='umbrella') AND ({ors}) LIMIT {lim}", params)
    return {"ok": True, "tool": "topics", "rows": [{"id": r.get("node_id"), "type": r.get("node_type"),
            "label": r.get("label")} for r in rows], "recipe": {"text": text}}


def topic_members(topic_id, integration=None, limit=200):
    rows = arcade.query(  # ArcadeDB quirk: edge endpoints MUST use outV()/inV()
        "SELECT outV().node_id as sid, outV().integration as integ FROM kg_edges "
        f"WHERE edge_type='HAS_TOPIC' AND inV().node_id=:tid LIMIT {int(limit)}",
        {"tid": str(topic_id)})
    ids = [r["sid"] for r in rows if r.get("sid") and (not integration or r.get("integ") == integration)]
    return {"ok": True, "tool": "topic_members", "ids": ids, "recipe": {"topic": topic_id, "integration": integration}}


# ── outcome semantics (success / failure resolution) ────────────────────────────────
# "successful"/"failed" are almost never literal field values — the outcome lives in the
# EVENT NAME (mixpanel `Purchase` vs `Checkout Failed`), a status field (stripe
# `status=succeeded`), or a boolean. classify_events DISCOVERS which concrete values mean
# which outcome for a scope (breakdown → classify), so "successful mixpanel events" resolves
# to event=Purchase, not a text match on the word "successful". Deterministic; per-corpus.
_FAIL_RX = re.compile(r"fail|error|declin|abandon|drop|cancel|crash|reject|timeout|bounce|"
                      r"unsuccessful|refund|dispute|\blost\b|churn|broke|incident", re.I)
_OK_RX = re.compile(r"success|complet|paid|purchase|order[\s_]?placed|order[\s_]?complet|"
                    r"checkout[\s_]?complet|converted|sign[\s_-]?up|add[\s_-]?to[\s_-]?cart|"
                    r"added[\s_-]?to[\s_-]?cart|begin[\s_-]?checkout|\bwon\b|captured|approved|"
                    r"fulfilled|delivered|resolved|succeeded", re.I)
_FAIL_VALUES = {"failed", "failure", "error", "errored", "declined", "decline", "canceled",
                "cancelled", "abandoned", "rejected", "timeout", "lost", "churned", "unpaid"}
_OK_VALUES = {"succeeded", "success", "successful", "paid", "completed", "complete", "captured",
              "won", "approved", "fulfilled", "delivered", "resolved", "active"}
_SUCCESS_INTENT = re.compile(r"\bsuccess(es|ful|fully)?\b|\bpurchas|\bcomplet|\bconvert|\bpaid\b|"
                             r"\bwon\b|\bplaced\b|\bapproved\b|\bfulfilled\b", re.I)
_FAILURE_INTENT = re.compile(r"\bfail(ures?|ed|ing|s)?\b|\berror|\bdeclin|\bdrop(ped|ping|s)?\b|"
                             r"\babandon|\bcancel|\bunsuccessful\b|\bbroken\b|\bcrash|\bbounce|"
                             r"\bchurn|\blost\b|\brefund", re.I)


def detect_outcome_intent(text):
    """Outcome the query asks about: 'success' | 'failure' | 'both' | None."""
    t = text or ""
    f, s = bool(_FAILURE_INTENT.search(t)), bool(_SUCCESS_INTENT.search(t))
    if f and s:
        return "both"
    return "failure" if f else ("success" if s else None)


def classify_value(value):
    """One event-name OR status value → 'success' | 'failure' | 'neutral' (deterministic)."""
    v = str(value or "").strip()
    if not v:
        return "neutral"
    low = v.lower()
    if low in _FAIL_VALUES:
        return "failure"
    if low in _OK_VALUES:
        return "success"
    if _FAIL_RX.search(v):
        return "failure"
    if _OK_RX.search(v):
        return "success"
    return "neutral"


def classify_events(filters, intent=None):
    """Resolve outcome semantics for a scope. Breaks it down by event-name AND outcome/status
    dims, classifies every distinct value, and (given `intent`) returns the matching values +
    their grounded count. The receipt carries the FULL mapping so the answer cites which
    concrete values were treated as success/failure — never a keyword guess."""
    buckets = {"success": [], "failure": [], "neutral": []}
    seen = {}
    top_n = int(getattr(config, "EVIDENCE_CLASSIFY_TOP", 500))
    truncated, tail, capped = False, 0, False
    for dim in ("event_name", "outcome"):
        try:
            bd = breakdown(filters, by=dim, top_n=top_n)
        except Exception:
            continue
        for val, cnt in bd.get("rows", []):
            if val in seen:
                continue
            seen[val] = cnt
            buckets[classify_value(val)].append({"value": val, "count": cnt, "dim": dim})
        if bd.get("other_count"):                  # distinct values beyond top_n went uncounted
            truncated = True
            tail += int(bd.get("other_count") or 0)
        capped = capped or bool(bd.get("capped"))
    # Declare any truncation in the receipt so a consumer never reads a capped count as exact.
    out = {"ok": True, "tool": "classify_events", "buckets": buckets, "recipe": {"filters": filters},
           "truncated": truncated, "unclassified_tail": tail, "scan_capped": capped}
    if intent in ("success", "failure"):
        m = buckets[intent]
        out.update(intent=intent, matched_values=[x["value"] for x in m],
                   matched_count=sum(x["count"] for x in m), matched=m)
    elif intent == "both":
        out.update(intent="both",
                   success_count=sum(x["count"] for x in buckets["success"]),
                   failure_count=sum(x["count"] for x in buckets["failure"]))
    return out


