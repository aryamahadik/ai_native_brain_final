"""Direct-DB data-lookup tools over the 18 integrations (NO MCP).

The 'lookup' route's tool suite: fetch ANY record the user asks for from signal_clean /
the KG, composing integration + keyword + semantic + structured-field filters + time-sort,
single- or multi-integration fan-out. Pure read, no LLM inside any tool. Everything runs
in-memory over the already-loaded KG (graph.load() singleton) — zero per-query DB
round-trips. Field knowledge reuses s_mapper (per-integration shapes) + the grounded
config.LOOKUP_FIELD_PATHS catalog.

Two target queries map directly:
  "latest jira tickets on DTF printing"      -> search_records(integrations=["jira"], keywords=["dtf"], sort="latest")
  "all latest issues/tickets regarding DTF"  -> multi_integration_search(keywords=["dtf"], integrations=ISSUE_INTEGRATIONS, sort="latest")
"""
from datetime import datetime, timezone

from .. import config, embedder, s_mapper

_ALIASES = {"google drive": "gdrive", "g drive": "gdrive", "google docs": "gdrive",
            "microsoft teams": "teams", "ms teams": "teams"}

# catalog-owned logical fields — s_mapper must NOT override these (its tail_type overloads
# role/platform/tag all to "status"); the curated LOOKUP_FIELD_PATHS catalog is authoritative.
_RESERVED_FIELDS = {lk for paths in config.LOOKUP_FIELD_PATHS.values() for lk in paths}
_DT_MIN = datetime.min.replace(tzinfo=timezone.utc)
_DT_MAX = datetime.max.replace(tzinfo=timezone.utc)
# small status/priority synonym expansion so "open"/"high" match each tool's own vocabulary
# (jira Done/To Do, linear In Progress, sentry resolved, …)
_FIELD_SYNONYMS = {
    "open": ("open", "opened", "active", "unresolved", "new", "to do", "todo", "in progress",
             "in_progress", "triage", "backlog", "reopened", "pending", "investigating", "ongoing"),
    "closed": ("closed", "done", "resolved", "completed", "fixed", "merged", "canceled",
               "cancelled", "archived", "complete"),
    "failed": ("failed", "failure", "declined", "error", "errored", "unsuccessful"),
    "succeeded": ("succeeded", "success", "successful", "paid", "captured", "complete", "completed"),
    "high": ("high", "urgent", "critical", "fatal", "error", "p1", "p0", "sev-1", "sev1",
             "blocker", "highest", "important", "major"),
    "low": ("low", "minor", "trivial", "info", "warning", "warn", "debug", "p3", "p4", "lowest"),
}
# field-name aliases so a requested field resolves across the 18 integration shapes (github has
# 'author' not 'assignee'; sentry/datadog 'severity' not 'priority'; 'labels' vs 'tags'; 'type'
# vs 'category'). _resolve_field tries these in order against a record's actual fields.
_FIELD_ALIASES = {
    "assignee": ("assignee", "owner", "assigned_to", "assigned", "author"),
    "assigned": ("assignee", "owner", "assigned_to"),
    "owner": ("owner", "assignee", "author"),
    "author": ("author", "owner", "assignee", "reporter", "creator", "user"),
    "reporter": ("author", "assignee", "reporter"),
    "creator": ("author", "owner", "creator"),
    "priority": ("priority", "severity"),
    "severity": ("severity", "priority"),
    "type": ("type", "category", "kind"),
    "category": ("category", "type"),
    "kind": ("type", "category"),
    "label": ("labels", "tags", "label"),
    "labels": ("labels", "tags"),
    "tag": ("tags", "labels"),
    "tags": ("tags", "labels"),
    "state": ("status", "state"),
    "status": ("status", "state"),
    "title": ("title",),
    "name": ("title",),
    "channel": ("channel",),
    "team": ("team",),
    "space": ("space",),
}


# ── helpers ──────────────────────────────────────────────────────────────────
def _present_integrations(kg):
    return {(s.get("integration") or "").lower() for s in kg.signals.values()}


def _normalize_integrations(kg, names):
    """Resolve user-supplied names/synonyms to the canonical integration slugs that
    actually exist in the graph. Returns a set (empty = 'all')."""
    if not names:
        return set()
    if isinstance(names, str):
        names = [names]
    present = _present_integrations(kg)
    out = set()
    for n in names:
        nl = (n or "").strip().lower()
        nl = _ALIASES.get(nl, nl)
        if nl in present:
            out.add(nl)
        elif nl in config.LOOKUP_INTEGRATION_SYNONYMS:
            out.update(s for s in config.LOOKUP_INTEGRATION_SYNONYMS[nl] if s in present)
    return out


def _norm1(kg, integration):
    s = _normalize_integrations(kg, [integration])
    return next(iter(s), None)


def _as_text(v):
    """Flatten any field value to a searchable string (lists joined, {name/...} unwrapped)."""
    if v is None:
        return ""
    if isinstance(v, str):
        return v
    if isinstance(v, bool):
        return str(v).lower()
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, list):
        return " ".join(t for t in (_as_text(x) for x in v) if t)
    if isinstance(v, dict):
        for k in ("name", "displayName", "value", "label", "title", "plain_text"):
            if isinstance(v.get(k), str):
                return v[k]
        return ""
    return str(v)


def _dig(obj, parts):
    """Walk a dot-path; lists are transparent (the remaining path maps over each element)."""
    if not parts:
        return obj
    if isinstance(obj, list):
        flat = []
        for el in obj:
            r = _dig(el, parts)
            if isinstance(r, list):
                flat.extend(x for x in r if x not in (None, "", []))
            elif r not in (None, "", []):
                flat.append(r)
        return flat
    if isinstance(obj, dict):
        return _dig(obj.get(parts[0]), parts[1:])
    return None


def _filterable_fields(kg, sid):
    """{logical_field: str_value} of a record's user-meaningful filter fields. Built from
    s_mapper typed triples + the per-integration LOOKUP_FIELD_PATHS catalog. Never raises."""
    s = kg.signals.get(sid) or {}
    integ = (s.get("integration") or "").lower()
    stream = s.get("stream")
    sf = s.get("structured_fields")
    if not isinstance(sf, dict):
        sf = {}
    out = {}
    # 1) curated per-integration catalog is AUTHORITATIVE for the named logical fields
    #    (status/priority/title/...). s_mapper overloads tail_type — zendesk role, sentry
    #    platform, datadog tag all become "status" — so the catalog must win for those.
    for logical, dotpaths in config.LOOKUP_FIELD_PATHS.get(integ, {}).items():
        for dp in dotpaths:
            v = _dig(sf, dp.split("."))
            txt = _as_text(v)
            if txt:
                out[logical] = txt
                break
    # 2) s_mapper fills the OTHER typed fields it knows (version/customer/person/money/
    #    event/...) — but NEVER a catalog-owned name, so it can't pollute status/priority.
    try:
        mapped = s_mapper.map_fields(integ, stream, sf)
        for t in mapped.get("triples", []):
            tail, tt = t.get("tail"), t.get("tail_type")
            if tail and tt and tt not in out and tt not in _RESERVED_FIELDS:
                out[tt] = str(tail)
    except Exception:
        pass
    return out


def _record(kg, sid, score=None):
    s = kg.signals.get(sid) or {}
    ts = kg.signal_timestamp(sid)
    return {
        "id": sid,
        "integration": s.get("integration"),
        "stream": s.get("stream"),
        "external_id": s.get("external_id"),
        "label": kg.label(sid),
        "text": (s.get("normalized_text") or s.get("embed_text") or "").strip()[:config.LOOKUP_TEXT_PREVIEW],
        "timestamp": ts.isoformat() if ts else None,
        "fields": _filterable_fields(kg, sid),
        "score": round(float(score), 4) if isinstance(score, (int, float)) else None,
    }


def _parse_date(s):
    if not s:
        return None
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d
    except Exception:
        return None


def _ts_key(r):
    """Parse a record's stored timestamp back to an aware datetime so sort compares ACROSS
    timezone offsets correctly — jira emits -04:00, other tools +00:00, and string-sorting
    those mis-orders 'latest'."""
    t = r.get("timestamp")
    if not t:
        return None
    try:
        return datetime.fromisoformat(t)
    except Exception:
        return None


def _field_match(have, want):
    """Case-insensitive substring match with a small status/priority synonym expansion so a
    generic 'open'/'high' matches a tool's own vocabulary (jira Done/To Do, linear In Progress)."""
    if have is None:
        return False
    hl = str(have).lower()
    wl = str(want).lower()
    return wl in hl or any(syn in hl for syn in _FIELD_SYNONYMS.get(wl, ()))


def _resolve_field(ff, fn):
    """Map a requested field name to the record's ACTUAL field value (assignee↔owner↔author,
    priority↔severity, label↔tags, type↔category) so a filter resolves across integration shapes."""
    for cand in _FIELD_ALIASES.get(fn, (fn,)):
        v = ff.get(cand)
        if v not in (None, ""):
            return v
    return ff.get(fn)


def _apply_sort(kg, records, sort):
    if sort == "latest":
        return sorted(records, key=lambda r: _ts_key(r) or _DT_MIN, reverse=True)
    if sort == "oldest":
        return sorted(records, key=lambda r: _ts_key(r) or _DT_MAX)
    # relevance: score desc, then most-recent first
    return sorted(records, key=lambda r: ((r.get("score") or 0.0), (_ts_key(r) or _DT_MIN)), reverse=True)


def _kw_text(s):
    return ((s.get("normalized_text") or "") + " " + (s.get("embed_text") or "")).lower()


# ── tools ────────────────────────────────────────────────────────────────────
def search_records(kg, *, integrations=None, keywords=None, semantic_query=None,
                   field_filters=None, stream=None, since=None, until=None,
                   sort="relevance", limit=None, offset=0, _qvec=None):
    """The workhorse: one composable retrieval over signal_clean. Any subset of filters."""
    limit = min(int(limit or config.LOOKUP_DEFAULT_LIMIT), config.LOOKUP_MAX_LIMIT)
    if isinstance(keywords, str):
        keywords = [keywords]
    keywords = [k.lower() for k in (keywords or []) if k and str(k).strip()]
    field_filters = {str(k).lower(): v for k, v in (field_filters or {}).items()}

    # 1) integration (+ stream) restrict set
    ints = _normalize_integrations(kg, integrations)
    restrict = None
    if ints:
        restrict = set()
        for ix in ints:
            restrict |= kg.signals_for_integration(ix)
    if stream:
        sset = {sid for sid, s in kg.signals.items()
                if (s.get("stream") or "").lower() == str(stream).lower()}
        restrict = (restrict & sset) if restrict is not None else sset

    # 2) candidate generation (semantic → recall set, else everything in restrict)
    # When a semantic_query (or _qvec) is given, semantic recall drives candidates for ANY sort:
    #   • relevance sort → cosine top-k both FILTERS and RANKS (the original behavior).
    #   • time sort ('latest jira issues about DTF printing') → FILTER to the genuinely-relevant pool
    #     (cosine floor), which is THEN date-sorted, so a TOPIC query never returns the whole tool just
    #     because it said 'latest'. Falls back to the top-few relevant if the floor clears everything.
    # With NO semantic_query, a time sort uses the FULL filtered set — capping by cosine there would
    # wrongly drop genuinely-recent records (the original 'latest jira tickets' case, with no subject).
    scores = {}
    use_semantic = _qvec is not None or (semantic_query and str(semantic_query).strip())
    if use_semantic:
        qv = _qvec if _qvec is not None else embedder.embed([semantic_query])[0]
        k = max(limit * 5, config.LOOKUP_SEMANTIC_RECALL)
        pairs = list(kg.topk_signals(qv, k=k, restrict=restrict))
        if sort in ("latest", "oldest"):
            kept = [(sid, c) for sid, c in pairs if c >= config.LOOKUP_SEMANTIC_FLOOR]
            pairs = kept if kept else pairs[:max(limit * 3, 15)]
        for sid, c in pairs:
            scores[sid] = c
        cand = set(scores)
    else:
        cand = set(restrict) if restrict is not None else set(kg.signals)

    # 3) keyword AND-filter (lowercased; normalized_text + embed_text)
    if keywords:
        kept = set()
        for sid in cand:
            text = _kw_text(kg.signals.get(sid) or {})
            hits = sum(1 for kw in keywords if kw in text)
            if hits == len(keywords):
                kept.add(sid)
                scores.setdefault(sid, hits / len(keywords))
        cand = kept

    # 4) structured-field filters (case-insensitive substring on the typed value)
    if field_filters:
        kept = set()
        for sid in cand:
            ff = _filterable_fields(kg, sid)
            if all(_field_match(_resolve_field(ff, fn), want) for fn, want in field_filters.items()):
                kept.add(sid)
        cand = kept

    # 5) date window (records with no derivable timestamp are excluded when a bound is set)
    lo, hi = _parse_date(since), _parse_date(until)
    if lo or hi:
        kept = set()
        for sid in cand:
            ts = kg.signal_timestamp(sid)
            if ts is None or (lo and ts < lo) or (hi and ts > hi):
                continue
            kept.add(sid)
        cand = kept

    total = len(cand)
    # sort candidate IDS by a cheap cached key (timestamp / score), page, THEN build the full
    # record (s_mapper + _filterable_fields) only for the returned page — not for all N.
    if sort == "latest":
        ordered = sorted(cand, key=lambda sid: kg.signal_timestamp(sid) or _DT_MIN, reverse=True)
    elif sort == "oldest":
        ordered = sorted(cand, key=lambda sid: kg.signal_timestamp(sid) or _DT_MAX)
    else:
        ordered = sorted(cand, key=lambda sid: ((scores.get(sid) or 0.0),
                                                (kg.signal_timestamp(sid) or _DT_MIN)), reverse=True)
    return {
        "total": total,
        "records": [_record(kg, sid, scores.get(sid)) for sid in ordered[offset:offset + limit]],
        "applied": {"integrations": sorted(ints) if ints else "all", "keywords": keywords,
                    "semantic": bool(use_semantic), "field_filters": field_filters,
                    "stream": stream, "since": since, "until": until, "sort": sort},
    }


def multi_integration_search(kg, *, keywords=None, semantic_query=None, field_filters=None,
                             integrations=None, per_integration=None, total_limit=None,
                             sort="relevance", since=None, until=None):
    """Fan out one query across MANY integrations (no starvation — each gets its own depth)."""
    per_integration = per_integration or config.LOOKUP_PER_INTEGRATION
    total_limit = total_limit or config.LOOKUP_FANOUT_TOTAL
    ints = _normalize_integrations(kg, integrations) or _present_integrations(kg)
    qv = embedder.embed([semantic_query])[0] if (semantic_query and str(semantic_query).strip()) else None
    groups, merged = [], []
    for ix in sorted(ints):
        r = search_records(kg, integrations=[ix], keywords=keywords, semantic_query=None,
                           _qvec=qv, field_filters=field_filters, since=since, until=until,
                           sort=sort, limit=per_integration)
        if r["records"]:
            groups.append({"integration": ix, "count": r["total"], "records": r["records"]})
            merged.extend(r["records"])
    merged = _apply_sort(kg, merged, sort)[:total_limit]
    groups.sort(key=lambda g: -g["count"])
    return {"groups": groups, "merged": merged,
            "integration_counts": {g["integration"]: g["count"] for g in groups}}


def multi_source_search(kg, *, specs=None, total_limit=None):
    """PER-SOURCE dynamic lookup: run ONE search_records PER spec, each with its OWN integration, filters,
    stream, sort and LIMIT — so 'top 5 jira + top 3 zendesk' is a SINGLE call with INDEPENDENT depths per
    tool (the gap the single-scalar `per_integration` of multi_integration_search can't express). Pure
    SQL/keyword retrieval — NO embedder (semantic_query is never honored here; hot-path embedding lock)."""
    specs = specs or []
    groups, merged = [], []
    for sp in specs:
        if not isinstance(sp, dict):
            continue
        ix = sp.get("integration") or sp.get("tool")
        if not ix:
            continue
        try:
            lim = int(sp.get("limit") or config.LOOKUP_PER_INTEGRATION)
        except Exception:
            lim = config.LOOKUP_PER_INTEGRATION
        r = search_records(
            kg,
            integrations=[ix],
            keywords=sp.get("keywords"),
            semantic_query=None,                     # hot-path embedding lock — keyword/field SQL only
            field_filters=sp.get("field_filters"),
            stream=sp.get("stream"),
            since=sp.get("since"), until=sp.get("until"),
            sort=(sp.get("sort") or "latest"),
            limit=lim,
        )
        ix_norm = _norm1(kg, ix) or ix
        groups.append({"integration": ix_norm, "count": r["total"],
                       "returned": len(r["records"]), "limit": lim, "records": r["records"]})
        merged.extend(r["records"])
    if total_limit:
        try:
            merged = merged[:int(total_limit)]
        except Exception:
            pass
    return {"groups": groups, "merged": merged,
            "grand_total": sum(g["count"] for g in groups),
            "per_source": {g["integration"]: g["count"] for g in groups}}


def get_record(kg, signal_id):
    """Full detail for one record (everything in _record + full structured_fields, facts,
    mentioned entities). Mirrors the /api/graph/node payload so the frontend panel works."""
    s = kg.signals.get(signal_id)
    if not s:
        return None
    rec = _record(kg, signal_id)
    rec["structured_fields"] = s.get("structured_fields") if isinstance(s.get("structured_fields"), dict) else {}
    rec["facts"] = [{"predicate": f.get("predicate"), "value": f.get("value")}
                    for f in (kg.facts.get(signal_id) or [])]
    rec["entities"] = sorted({kg.label(nbr) for nbr, _e in kg.neighbors(signal_id, ["MENTIONS", "REL_"])})
    return rec


def list_streams(kg, integration):
    """Streams + counts + filterable fields for one integration (schema discovery)."""
    ix = _norm1(kg, integration)
    if not ix:
        return {"integration": integration, "streams": [], "filterable_fields": []}
    sids = kg.signals_for_integration(ix)
    streams, fields = {}, set()
    for sid in sids:
        st = (kg.signals.get(sid) or {}).get("stream") or "?"
        streams[st] = streams.get(st, 0) + 1
    for sid in list(sids)[:30]:
        fields.update(_filterable_fields(kg, sid).keys())
    return {"integration": ix,
            "streams": [{"stream": s, "count": n} for s, n in sorted(streams.items(), key=lambda x: -x[1])],
            "filterable_fields": sorted(fields)}


def distinct_field_values(kg, integration, field, stream=None, limit=40):
    """Distinct values of one filterable field (e.g. jira 'status' -> Done/In Progress/…)."""
    ix = _norm1(kg, integration)
    if not ix:
        return {"field": field, "values": []}
    fl = str(field).lower()
    counts = {}
    for sid in kg.signals_for_integration(ix):
        if stream and ((kg.signals.get(sid) or {}).get("stream") or "").lower() != str(stream).lower():
            continue
        v = _filterable_fields(kg, sid).get(fl)
        if v not in (None, ""):
            counts[str(v)] = counts.get(str(v), 0) + 1
    vals = sorted(counts.items(), key=lambda x: -x[1])[:limit]
    return {"field": field, "values": [{"value": v, "count": n} for v, n in vals]}
