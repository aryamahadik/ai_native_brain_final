"""bi.schema — what is chartable in THIS workspace, and what type is each field.

Discovery is a UNION of three sources, because no single one is sufficient on ArcadeDB:

  1. `schema:types`           the table list + row counts + DECLARED properties
  2. a sampled row           the columns that actually exist (ArcadeDB is schemaless, so most
                             columns are never declared — `signal_clean` declares a handful and
                             carries ~24)
  3. JSON sub-fields         the interesting part. Several tables keep their business payload in a
                             JSON **string** column (`signal_clean.structured_fields`), so the only
                             natively visible columns are plumbing (integration, stream, route). We
                             sample that JSON, and expose each key as a VIRTUAL FIELD whose SQL
                             expression is `col.asJSON().key` — which ArcadeDB evaluates
                             server-side, verified: GROUP BY on it returns
                             `United States 1403 / Germany 143`, and SUM over a numeric one returns
                             a real total (6,058,427). Without this, the tool could only chart
                             plumbing and would be useless.

THE PAYLOAD IS NESTED, AND THAT IS WHERE THE BUSINESS DATA LIVES. Discovery used to keep only the
FLAT keys of that JSON, which meant the field list was plumbing: jira offered `expand/id/key/self`
and not `fields.status.name`; stripe offered no `metadata.promo_code`; mixpanel no `properties.*`.
Nested access is evaluated server-side by ArcadeDB and was re-verified live against 13,553 rows —
`structured_fields.asJSON().fields.status.name` GROUP BY returns
`In Progress 130 / Done 125 / In Review 124 / To Do 121`, and
`...metadata.promo_code` returns `PODCAST15 57 / FRIEND25 53 / MILITARY 47`. So we walk to
JSON_MAX_DEPTH. Measured union of discoverable paths: 203 at depth 1, 314 at depth 2, **361 at
depth 3**, 368 at depth 4 — depth 3 is where the curve flattens, and it matches the rest of the
product (EVIDENCE_FLATTEN_DEPTH). Lists are skipped: an array ELEMENT is not a chartable axis.

A FIELD CARRIES ITS TOOL. `signal_clean` is 19 integrations in one table whose payloads share
almost no keys, so one undifferentiated field list is unusable AND produces wrong charts — grouping
the whole table by `structured_fields.status` is 86% null with stripe/zendesk/sentry values mashed
onto one axis. Each JSON field therefore reports the integrations it was actually seen on
(`integrations`, `scope_counts`, `streams`), and each scoped table reports its tool list
(`scope`). A real COLUMN gets no `integrations` key, which means "belongs to every tool".

DIMENSION vs MEASURE is decided here, once, and the whole UI follows it: a numeric field with high
cardinality is a measure (you sum it), everything else is a dimension (you group by it). Dates are
dimensions with a time grain. Booleans are dimensions. An id-like field is a dimension you can only
count.

Everything is workspace-scoped: the target database comes from the same `auth.context` contextvar
the rest of the product uses, so a caller can only ever describe their own workspace.
"""
from __future__ import annotations

import concurrent.futures as _futures
import json
import os
import threading
import time

from brain import arcade

try:
    from auth import context as _ws_context
except Exception:                                    # pragma: no cover
    _ws_context = None

# ── knobs ─────────────────────────────────────────────────────────────────────────────────────
SAMPLE_ROWS = int(os.environ.get("BI_SAMPLE_ROWS", "120"))       # rows read to discover columns
SAMPLE_STRATA = int(os.environ.get("BI_SAMPLE_STRATA", "6"))     # windows spread across the table
JSON_SAMPLE_ROWS = int(os.environ.get("BI_JSON_SAMPLE_ROWS", "160"))
# Per-TOOL budget, not one shared budget. MEASURED: the old global top-60 over a 19-integration
# table dropped 143 of the 203 discoverable flat keys — including every one of Stripe's money
# fields (currency, customer, paid, captured, refunded, payment_intent), Jira's `key`, and all of
# GDrive's — because one budget is spent by whichever tool happens to be most numerous. The widest
# single tool needs 47 paths at depth 3 (github), so 80 leaves real headroom and caps nothing today.
MAX_JSON_FIELDS = int(os.environ.get("BI_MAX_JSON_FIELDS", "60"))          # unscoped tables only
MAX_JSON_FIELDS_PER_SCOPE = int(os.environ.get("BI_MAX_JSON_FIELDS_PER_SCOPE", "80"))
MAX_JSON_FIELDS_TOTAL = int(os.environ.get("BI_MAX_JSON_FIELDS_TOTAL", "600"))  # payload-size valve
JSON_MAX_DEPTH = int(os.environ.get("BI_JSON_MAX_DEPTH", "3"))
# The column that says WHICH CONNECTED TOOL a row came from, and its sub-stream. Both are real
# columns on signal_clean / integration_raw / candidate_triples / signal_dedup_index (verified).
SCOPE_COLUMN = os.environ.get("BI_SCOPE_COLUMN", "integration")
SCOPE_SUB_COLUMN = os.environ.get("BI_SCOPE_SUB_COLUMN", "stream")
SCOPE_MAX_VALUES = int(os.environ.get("BI_SCOPE_MAX_VALUES", "60"))
MIN_TABLE_ROWS = int(os.environ.get("BI_MIN_TABLE_ROWS", "1"))   # hide empty types
CACHE_TTL = float(os.environ.get("BI_SCHEMA_CACHE_TTL", "300"))
# A numeric column with very few distinct values behaves like a category (route_confidence=0.95
# everywhere is not a metric worth summing), so cardinality is part of the decision, not just type.
MEASURE_MIN_DISTINCT = int(os.environ.get("BI_MEASURE_MIN_DISTINCT", "8"))
PROFILE_DISTINCT_CAP = int(os.environ.get("BI_PROFILE_DISTINCT_CAP", "500"))
# 8 workers timed out ArcadeDB when the route's warm thread and a query ran concurrently (it has a
# 2 GB heap here). 4 keeps discovery ~7s without starving the rest of the app.
DISCOVER_WORKERS = int(os.environ.get("BI_DISCOVER_WORKERS", "4"))
PAYLOAD_SCAN_MAX = int(os.environ.get("BI_PAYLOAD_SCAN_MAX", "20000"))  # bound the one payload scan
# Rows kept per (integration, stream) pair. Bucketing by integration ALONE undersamples: there are
# 81 pairs and stripe alone has 5 streams (charges 480, invoices 200, subscriptions 160, customers
# 100, events 60) which shared six rows between them. Measured union of flat keys: 109 bucketed by
# integration vs 203 bucketed by the pair.
# 16 is the knee, and it costs only PARSING — the scan itself is already done either way. Measured
# paths / (path,tool) memberships / parse time: 8 -> 362/470/11ms, **16 -> 366/475/13ms**,
# 24 -> 366/475/13ms, 40 -> 368/477/22ms. More rows also make a field's `integrations` list less
# likely to miss a tool that publishes the key only occasionally.
PAYLOAD_PER_VALUE = int(os.environ.get("BI_PAYLOAD_PER_VALUE", "16"))
# `integration_raw.payload` is a MAP, not a JSON string, so it was skipped entirely and that table
# exposed 15 plumbing columns and zero business fields. Expanding it is a second, near-duplicate
# copy of signal_clean's surface, so it is opt-in: set BI_EXPAND_MAP_PAYLOADS=1 to include it.
EXPAND_MAP_PAYLOADS = os.environ.get("BI_EXPAND_MAP_PAYLOADS", "0") == "1"

# Internal / plumbing columns that would only add noise to a field list.
_HIDDEN = {
    "@rid", "@type", "@cat", "@in", "@out",
    "embedding", "semantic_embedding", "centroid", "vector",
    "minhash_sig", "minhash_sig_tight", "minhash_sig_loose",
}
_HIDDEN_PREFIX = ("minhash_sig", "embedding")
# Columns whose STRING content is a JSON object worth expanding into virtual fields.
_JSON_HINTS = ("structured_fields", "payload", "properties", "props", "meta", "metadata",
               "raw_payload", "data", "attributes", "fields", "custom")

_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()
# SINGLE-FLIGHT. Discovery samples every table, so N concurrent callers used to run N full
# discoveries — which pushed ArcadeDB (2 GB heap here) to 148% CPU and stopped it answering HTTP at
# all. One in-flight discovery per database; everyone else waits for its result.
_inflight: dict[str, threading.Event] = {}


def active_db() -> str:
    """The workspace's KG database — where the graph/signals live, i.e. the analytics surface."""
    try:
        v = _ws_context.active_kg_db() if _ws_context else None
        if v:
            return v
    except Exception:                                # noqa: BLE001
        pass
    return os.environ.get("BRAIN_DB", "atmos_kg")


def _q(db: str, sql: str, params=None):
    return arcade.query_on(db, sql, params) or []


# ── type classification ───────────────────────────────────────────────────────────────────────
_DATE_NAME = ("_at", "_date", "_time", "_ts", "timestamp", "created", "updated", "modified",
              "started", "ended", "expires", "seen")
# Which date field a table means by "when did this happen", best first. Used to resolve a
# DASHBOARD-WIDE date range against a table that does not carry the field the range names — see
# bi/query.py::resolve_date_range. Ordered by how well each answers that question: an ingest/edit
# timestamp (updated_at) is a poor proxy for an event clock, so it sits below the event ones.
DATE_FIELD_PREFERENCE = ("created_at", "occurred_at", "event_time", "timestamp", "fetched_at",
                         "started_at", "first_seen", "created", "date", "valid_from",
                         "committed_date", "updated_at", "last_synced_at", "last_sync_at")


def _is_epoch(value, name: str) -> bool:
    """A unix timestamp is an integer, so it classified as a summable MEASURE — the UI offered
    "sum of created_at" (e.g. 1761783392), which is nonsense. Caught by name + plausible range
    (2001..2100 in seconds, or the same in milliseconds)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    n = (name or "").lower().rsplit(".", 1)[-1]
    if not any(k in n for k in _DATE_NAME):
        return False
    v = abs(float(value))
    return (1_000_000_000 <= v <= 4_100_000_000) or (1_000_000_000_000 <= v <= 4_100_000_000_000)


def _kind_of(value, name: str) -> str:
    """number | date | boolean | text — from a real sampled value, falling back to the name."""
    lname = (name or "").lower()
    if isinstance(value, bool):
        return "boolean"
    if _is_epoch(value, name):
        return "date"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        s = value.strip()
        # ISO-8601-ish: 2026-07-25T06:03:46… or 2026-07-25
        if len(s) >= 10 and s[4] == "-" and s[7] == "-" and s[:4].isdigit():
            return "date"
        return "text"
    if value is None:
        # nothing sampled — guess from the name so the field is at least usable
        if lname.endswith(("_at", "_date", "_time")) or lname in ("created", "updated", "timestamp"):
            return "date"
        if lname.endswith(("_count", "_n", "_total", "_sum", "_amount", "_score", "_pct")):
            return "number"
        return "text"
    return "text"


def _looks_like_id(name: str) -> bool:
    """Judged on the LEAF name. A JSON sub-field arrives as `structured_fields.id`, and testing the
    whole string missed it — so `id` was classified as a summable MEASURE and the UI would happily
    offer "sum of id"."""
    n = (name or "").lower().rsplit(".", 1)[-1]
    return (n == "id" or n.endswith("_id") or n.endswith("_rid")
            or n in ("rid", "uuid", "guid", "external_id", "hash", "content_hash", "sha", "key"))


def _role_for(kind: str, name: str, distinct: int | None, rows: int) -> str:
    """dimension | measure. A measure is something you AGGREGATE; a dimension is what you group by.

    A number is only a measure if it actually varies — `revision` is 1 everywhere and
    `route_confidence` is 0.95 everywhere, and summing either is meaningless. Ids are never
    measures no matter how numeric they look."""
    if kind in ("date", "boolean", "text"):
        return "dimension"
    if _looks_like_id(name):
        return "dimension"
    if distinct is not None and distinct < MEASURE_MIN_DISTINCT and rows > MEASURE_MIN_DISTINCT * 4:
        return "dimension"
    return "measure"


def _agg_options(kind: str, role: str) -> list[str]:
    if role == "measure":
        return ["sum", "avg", "min", "max", "count", "count_distinct"]
    if kind == "number":
        return ["count", "count_distinct", "min", "max", "avg", "sum"]
    if kind == "date":
        return ["count", "count_distinct", "min", "max"]
    return ["count", "count_distinct"]


# ── discovery ─────────────────────────────────────────────────────────────────────────────────
def _tables(db: str) -> list[dict]:
    out = []
    for r in _q(db, "SELECT name, type, records FROM schema:types"):
        name = r.get("name") or ""
        if not name or name.startswith("_"):
            continue
        try:
            rows = int(r.get("records") or 0)
        except (TypeError, ValueError):
            rows = 0
        if rows < MIN_TABLE_ROWS:
            continue                                  # an empty type has nothing to chart
        out.append({"name": name, "kind": (r.get("type") or "document").lower(), "rows": rows})
    out.sort(key=lambda t: -t["rows"])
    return out


def _payload_rows(db: str, table: str, payload_col: str, scope_col: str | None,
                  sub_col: str | None, per_value: int) -> tuple[list[dict], dict]:
    """Diverse JSON payloads in ONE query. Returns (sample rows, exact scope counts or {}).

    MEASURED, and this is the whole reason discovery is fast: `signal_clean` needs every
    integration's payload shape, and the obvious way — one filtered query per integration — cost
    **1.22s each x 19 = 30.2s**, because a WHERE on `signal_clean` is an unindexed full scan
    (CLAUDE.md §0h documents 0.017s without a WHERE vs 0.666s with one). A SINGLE unfiltered scan
    projecting just the columns we need takes **1.84s and covers all 19 integrations**. So:
    scan once, group in Python.

    Rows are bucketed per (integration, stream) PAIR — see PAYLOAD_PER_VALUE for the measurement.
    The scan also yields the per-tool row counts for free when it reached the end of the table,
    which saves a second full GROUP BY (2.1s on signal_clean); a truncated scan returns {} instead
    of a plausible undercount, and the caller runs the real GROUP BY.
    """
    # ALIAS every projection. A backtick-quoted projection comes back with the BACKTICKS IN THE KEY
    # NAME — `SELECT \`integration\`` yields the key "\`integration\`", not "integration" — so every
    # lookup returned None, every row fell into one bucket, and JSON discovery found zero fields.
    # (`SELECT *` returns clean keys, which is why nothing else hit this.)
    cols = [f"`{payload_col}` AS _pv"]
    if scope_col:
        cols.insert(0, f"`{scope_col}` AS _pk")
    if sub_col:
        cols.insert(len(cols) - 1, f"`{sub_col}` AS _sk")
    try:
        rows = _q(db, f"SELECT {', '.join(cols)} FROM `{table}` LIMIT {PAYLOAD_SCAN_MAX}")
    except Exception:                                 # noqa: BLE001
        return [], {}
    if not scope_col:
        return ([{"_pv": r.get("_pv"), "_pk": None, "_sk": None} for r in rows[:JSON_SAMPLE_ROWS]],
                {})
    counts: dict = {}
    buckets: dict = {}
    out: list[dict] = []
    for r in rows:
        pk, sk = r.get("_pk"), r.get("_sk")
        if pk not in (None, ""):
            counts[pk] = counts.get(pk, 0) + 1
        key = (pk, sk)
        got = buckets.get(key, 0)
        if got >= per_value:
            continue
        buckets[key] = got + 1
        out.append({"_pv": r.get("_pv"), "_pk": pk, "_sk": sk})
    # exact only if the scan saw the whole table
    return out, (counts if len(rows) < PAYLOAD_SCAN_MAX else {})


def _sample(db: str, table: str, n: int, rows_total: int = 0,
            stratify: bool = False) -> list[dict]:
    """Stratified windows if asked, plain LIMIT otherwise — this only has to learn COLUMN NAMES.

    `stratify` is OFF by default because `SKIP` is O(offset) on ArcadeDB: windowing `kg_edges`
    (111k rows) or `candidate_triples` (89k) meant six scans up to ~100k rows each, which was most
    of a 34.5s discovery. Shape diversity is a JSON-PAYLOAD problem and is solved separately by
    _payload_rows' single scan; a table's column list is uniform and one LIMIT describes it."""
    try:
        if stratify and rows_total > n * 4:
            per = max(4, n // SAMPLE_STRATA)
            out = []
            for i in range(SAMPLE_STRATA):
                skip = int(i * (rows_total - per) / max(1, SAMPLE_STRATA - 1))
                try:
                    out.extend(_q(db, f"SELECT * FROM `{table}` SKIP {skip} LIMIT {per}"))
                except Exception:                     # noqa: BLE001 — a bad window is not fatal
                    continue
            if out:
                return out
        return _q(db, f"SELECT * FROM `{table}` LIMIT {int(n)}")
    except Exception:                                 # noqa: BLE001
        return []


def _walk_json(obj: dict, prefix: str, depth: int, max_depth: int, out: dict) -> None:
    """Flatten one payload object into `path -> scalar`, descending into nested objects."""
    for k, v in obj.items():
        if not k or not isinstance(k, str) or k.startswith("@"):
            continue
        # A key becomes a BACKTICK-QUOTED SQL IDENTIFIER, so a backtick inside it would break out
        # of the quoting — the one place a payload could reach the SQL text (values never do; they
        # are bound params). These keys come from third-party APIs, so reject rather than escape:
        # a field we cannot quote safely is not worth charting.
        if "`" in k or "\\" in k:
            continue
        path = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            if depth < max_depth:
                _walk_json(v, path, depth + 1, max_depth, out)
            continue
        # An array ELEMENT is not a chartable axis: `a[0].b` would multiply the surface and mean
        # nothing on a GROUP BY, since element 0 of one row is unrelated to element 0 of the next.
        if isinstance(v, list):
            continue
        out[path] = v


def _json_subfields(rows: list[dict], max_depth: int = JSON_MAX_DEPTH) -> dict[str, dict]:
    """Parse the payload across the sample -> `path -> {value, seen, scopes, streams}`.

    `scopes` is what lets the UI ask "show me only Stripe's fields": it records, per integration,
    how many sampled rows carried this path. A path seen on no integration (an unscoped table, or
    rows with a null integration) gets an empty map, and the caller then omits the key entirely
    rather than emitting `[]` — an empty list would read as "belongs to no tool" and hide the field
    from every filter, which is the opposite of the truth.

    THE REPRESENTATIVE VALUE IS THE MAJORITY TYPE, NOT THE FIRST ONE SEEN. A key shared across 19
    tools can hold two different physical types: measured, `structured_fields.updated_at` is an
    epoch INT on intercom (650 rows) and an ISO STRING on figma/github/gitlab/posthog/zendesk
    (1,313). That value decides `kind` and `date_format`, and picking it by sample order made the
    classification a coin flip — the same field typed `epoch_s` before this change and `iso` after,
    purely because a different row came first. Getting it wrong is not cosmetic: an epoch integer
    truncated as if it were ISO yields `1761783` as a "month". Majority is deterministic and right
    for the dominant tool; `mixed_types` flags the rest so the UI can say so.
    """
    found: dict[str, dict] = {}
    for r in rows:
        raw = r.get("_pv")
        if isinstance(raw, dict):
            obj = raw                    # a MAP column parses for free (integration_raw.payload)
        elif isinstance(raw, str) and raw.startswith("{"):
            try:
                obj = json.loads(raw)
            except (ValueError, TypeError):
                continue
        else:
            continue
        if not isinstance(obj, dict):
            continue
        flat: dict = {}
        _walk_json(obj, "", 1, max_depth, flat)
        scope, stream = r.get("_pk"), r.get("_sk")
        for path, v in flat.items():
            slot = found.get(path)
            if slot is None:
                slot = found[path] = {"seen": 0, "values": 0, "scopes": {}, "streams": {},
                                      "types": {}, "distinct": set()}
            # `seen` counts rows where the KEY EXISTS, including ones holding null — that is what
            # ranks a path for the per-tool budget. `values` counts only rows that actually carried
            # a value, which is the honest denominator for judging cardinality below.
            slot["seen"] += 1
            if v is not None:
                slot["values"] += 1
                ty = "boolean" if isinstance(v, bool) else type(v).__name__
                bucket = slot["types"].get(ty)
                if bucket is None:
                    bucket = slot["types"][ty] = {"n": 0, "value": v}
                bucket["n"] += 1
                # cardinality within the sample, so a JSON path gets the same "numeric but
                # categorical" test a real column already gets — see _select_paths' caller
                if len(slot["distinct"]) <= MEASURE_MIN_DISTINCT:
                    slot["distinct"].add(v)
            if scope not in (None, ""):
                slot["scopes"][scope] = slot["scopes"].get(scope, 0) + 1
                if stream not in (None, ""):
                    slot["streams"].setdefault(scope, set()).add(stream)
    for slot in found.values():
        types = slot.pop("types")
        # tie-break on the type name so the choice is stable run to run
        best = sorted(types.items(), key=lambda kv: (-kv[1]["n"], kv[0]))
        slot["value"] = best[0][1]["value"] if best else None
        slot["mixed_types"] = len(types) > 1
        # A LOW distinct count only means "categorical" if enough VALUES were actually looked at.
        # A JSON path is sampled from PAYLOAD_PER_VALUE rows per (integration, stream) — far fewer
        # than the 120-row column sample — so a real measure that happens to repeat within its few
        # rows looks constant: this demoted stripe's `amount_captured` and slack's `reply_count`
        # from measure to dimension. Gate on non-null observations, not on `seen`: a key that is
        # present-but-null on 59 rows and carries a value on 2 has two observations, not 59.
        n = len(slot.pop("distinct"))
        slot["variance"] = n if slot["values"] >= MEASURE_MIN_DISTINCT * 2 else None
    return found


def _select_paths(found: dict[str, dict], scoped: bool) -> list[str]:
    """Choose which discovered paths to expose, budgeting PER TOOL rather than globally.

    The old rule was one top-60 across the whole table, which on a 19-integration table is spent by
    whichever tool has the most rows — measured: 143 of 203 flat keys dropped, taking every one of
    Stripe's money fields with them. Here each tool keeps its own most-common paths and the emitted
    set is their union, so a tool with few rows still gets its full field list.

    Ties break on the path name so the field list is byte-stable run to run (a reordered list would
    churn the UI and any cache keyed on it).
    """
    if not scoped:
        return sorted(found, key=lambda p: (-found[p]["seen"], p))[:MAX_JSON_FIELDS]
    by_scope: dict[str, list[str]] = {}
    unscoped: list[str] = []
    for path, info in found.items():
        if info["scopes"]:
            for s in info["scopes"]:
                by_scope.setdefault(s, []).append(path)
        else:
            unscoped.append(path)
    keep: set[str] = set()
    for s, paths in by_scope.items():
        paths.sort(key=lambda p: (-found[p]["scopes"].get(s, 0), p))
        keep.update(paths[:MAX_JSON_FIELDS_PER_SCOPE])
    unscoped.sort(key=lambda p: (-found[p]["seen"], p))
    keep.update(unscoped[:MAX_JSON_FIELDS_PER_SCOPE])
    ordered = sorted(keep, key=lambda p: (-found[p]["seen"], p))
    return ordered[:MAX_JSON_FIELDS_TOTAL]


def _json_expr(col: str, path: str, is_map: bool) -> str:
    """SQL for one JSON path.

    EXPR AND NAME STABILITY IS LOAD-BEARING. A saved chart persists the field NAME and `resolve()`
    matches on it, so a depth-1 path must serialise byte-identically to what this module emitted
    before nesting existed: `structured_fields.amount` -> `` `structured_fields`.asJSON().`amount` ``.
    Verified against the pre-change field list for every existing name.

    A MAP column needs no `asJSON()` — ArcadeDB dots into it natively, and measurably faster
    (45-360ms vs 1.4-5s for the JSON-string form, since there is no per-row parse). It exposed zero
    fields before, so there is no prior name to preserve there.
    """
    parts = "".join(f".`{p}`" for p in path.split("."))
    return f"`{col}`{parts}" if is_map else f"`{col}`.asJSON(){parts}"


def _distinct_count(db: str, table: str, expr: str) -> int | None:
    """`count(DISTINCT x)` is a SYNTAX ERROR on ArcadeDB (verified), so count a DISTINCT subquery —
    which does work and returned 19 integrations / 53 streams."""
    try:
        r = _q(db, f"SELECT count(*) as d FROM (SELECT DISTINCT {expr} as v FROM `{table}` LIMIT {PROFILE_DISTINCT_CAP})")
        if not r:
            return None
        d = int(r[0]["d"])
        # The subquery is LIMITed, so hitting the cap means "at least this many", not exactly this
        # many — returning a bare 500 would be a fabricated exact number.
        return -d if d >= PROFILE_DISTINCT_CAP else d
    except Exception:                                 # noqa: BLE001
        return None


def _default_date_field(fields: list[dict]) -> str | None:
    """Which date field this table means by "when". Real COLUMNS win over JSON sub-fields: a column
    is present on every row, whereas `structured_fields.created_at` exists only on the tools that
    happen to publish it (measured: 2,269 of 13,553 rows), so scoping a whole table by it would
    silently drop 83% of the data."""
    dates = [f for f in fields if f.get("kind") == "date"]
    if not dates:
        return None
    cols = [f for f in dates if f.get("source") == "column"]
    for pref in DATE_FIELD_PREFERENCE:
        for f in cols:
            if f["name"].lower() == pref:
                return f["name"]
    if cols:
        return cols[0]["name"]
    for pref in DATE_FIELD_PREFERENCE:
        for f in dates:
            if f["name"].lower().rsplit(".", 1)[-1] == pref:
                return f["name"]
    return dates[0]["name"]


def _is_payload_value(v) -> bool:
    """A JSON-string payload, or a MAP one when map expansion is enabled."""
    if isinstance(v, str):
        return v.startswith("{")
    return isinstance(v, dict) and EXPAND_MAP_PAYLOADS


def _scope_counts(db: str, table: str, scope_col: str) -> dict:
    """Rows per connected tool — the tool dropdown's options and their counts, from ONE GROUP BY."""
    try:
        rows = _q(db, f"SELECT `{scope_col}` AS v, count(*) AS n FROM `{table}` "
                      f"GROUP BY v ORDER BY n DESC LIMIT {SCOPE_MAX_VALUES}")
    except Exception:                                 # noqa: BLE001
        return {}
    return {r.get("v"): int(r.get("n") or 0) for r in rows if r.get("v") not in (None, "")}


def _describe_table(db: str, t: dict, profile: bool) -> dict:
    table = t["name"]
    # one cheap peek to learn the column names, so the scope + payload columns can be chosen before
    # the real sample is taken
    head = _q(db, f"SELECT * FROM `{table}` LIMIT 1")
    cols0 = list(head[0].keys()) if head else []
    rows = _sample(db, table, SAMPLE_ROWS, t["rows"], stratify=False)
    # A payload table gets ONE extra scan of (integration, stream, payload) for JSON-field
    # diversity — see _payload_rows for why this replaced per-value filtered queries (30.2s -> 1.8s).
    payload_cols = [c for c in cols0
                    if (c.lower() in _JSON_HINTS or any(h in c.lower() for h in _JSON_HINTS))
                    and head and _is_payload_value(head[0].get(c))] if head else []
    scope_col = SCOPE_COLUMN if SCOPE_COLUMN in cols0 else None
    sub_col = SCOPE_SUB_COLUMN if SCOPE_SUB_COLUMN in cols0 else None
    payload_sample: dict[str, list[dict]] = {}
    scope_counts: dict = {}
    for pc in payload_cols[:2]:
        payload_sample[pc], counts = _payload_rows(db, table, pc, scope_col, sub_col,
                                                   PAYLOAD_PER_VALUE)
        if counts and not scope_counts:
            scope_counts = counts     # free and exact: the scan already read every row
    if scope_col and not scope_counts:
        scope_counts = _scope_counts(db, table, scope_col)
    fields: list[dict] = []
    seen: set[str] = set()

    def sample_variance(name: str) -> int | None:
        """Distinct values of this column WITHIN THE SAMPLE — free, and enough to spot a constant
        column like `revision`=1 or `route_confidence`=0.95 without scanning the table."""
        seen_v = set()
        for r in rows:
            v = r.get(name)
            if v is None:
                continue
            try:
                seen_v.add(v if isinstance(v, (str, int, float, bool)) else str(v))
            except TypeError:
                continue
            if len(seen_v) > MEASURE_MIN_DISTINCT:
                return len(seen_v)
        return len(seen_v) or None

    def add(name: str, expr: str, value, source: str, parent: str | None = None,
            scopes: dict | None = None, streams: dict | None = None, mixed: bool = False,
            variance: int | None = None):
        if name in seen or name in _HIDDEN or name.startswith(_HIDDEN_PREFIX):
            return
        seen.add(name)
        kind = _kind_of(value, name)
        # HOW this date is physically stored, so the query compiler can truncate it correctly.
        # An epoch INTEGER must not be substring'd: `1761783392`.substring(0,7) yields "1761783",
        # a meaningless month axis that looks like data. Verified against the live DB.
        dfmt = None
        if kind == "date":
            if _is_epoch(value, name):
                dfmt = "epoch_ms" if abs(float(value)) >= 1_000_000_000_000 else "epoch_s"
            else:
                dfmt = "iso"
        distinct = None
        # DELIBERATELY NOT profiled during discovery. A DISTINCT subquery per column across 24
        # tables measured 68.9s — unusable for a page load. Cardinality is fetched lazily, per
        # field, by profile_field() when the UI actually needs it. Role classification without it
        # still works: type + id-name heuristics carry it, and `low_variance` below catches the
        # "numeric but constant" case from the SAMPLE instead of a full scan.
        if profile and source == "column":
            distinct = _distinct_count(db, table, expr)
        # Cardinality feeds the measure/dimension call. A JSON path used to pass None here, so it
        # skipped the "numeric but categorical" test that columns get — which is why linear's
        # `structured_fields.priority` (values 1-4) was offered as a summable measure. Its variance
        # now comes from the payload sample, the same free signal `sample_variance` reads for a
        # column.
        role = _role_for(kind, name, distinct if distinct is not None
                         else (sample_variance(name) if source == "column" else variance),
                         t["rows"])
        f = {
            "name": name, "label": name.replace("_", " "), "expr": expr,
            "kind": kind, "role": role, "source": source,
            "aggregations": _agg_options(kind, role),
        }
        if dfmt:
            f["date_format"] = dfmt
            f["grain_capable"] = True     # every stored form is truncatable once normalised
        if parent:
            f["parent"] = parent
        if distinct is not None:
            # negative = capped by PROFILE_DISTINCT_CAP, i.e. "500+" not "exactly 500"
            f["distinct"] = abs(distinct)
            if distinct < 0:
                f["distinct_capped"] = True
        if value is not None and not isinstance(value, (dict, list)):
            f["sample"] = str(value)[:80]
        # WHICH CONNECTED TOOL this field belongs to. A real COLUMN carries no `integrations` key,
        # and the UI reads a missing key as "every tool" — that is the distinction the tool->field
        # picker filters on. An EMPTY set is omitted rather than emitted as [], because `[]` reads
        # as "belongs to no tool" and would hide the field from every scope.
        if scopes:
            f["integrations"] = sorted(scopes)
            f["scope_counts"] = {k: scopes[k] for k in sorted(scopes)}
        if streams:
            st = {k: sorted(streams[k]) for k in sorted(streams) if streams[k]}
            if st:
                f["streams"] = st
        if mixed:
            # the same key holds different physical types on different tools — scoping the chart to
            # one tool is what makes it unambiguous, so the UI should say so rather than hide it
            f["mixed_types"] = True
        fields.append(f)

    # (a) real columns, from the sampled rows (the union of every row's keys — a schemaless table
    #     does not guarantee the first row has them all)
    keys: list[str] = []
    for r in rows:
        for k in r.keys():
            if k not in keys:
                keys.append(k)
    for k in keys:
        val = next((r.get(k) for r in rows if r.get(k) is not None), None)
        add(k, f"`{k}`", val, "column")

    # (b) JSON sub-fields — the actual business data, nested (see module docstring)
    for col in keys:
        if col in _HIDDEN:
            continue
        looks = col.lower() in _JSON_HINTS or any(h in col.lower() for h in _JSON_HINTS)
        if not looks:
            continue
        src_rows = payload_sample.get(col)
        if src_rows is None:
            # no dedicated scan for this column (it is not one of the first two payload columns):
            # fall back to the plain sample, normalised into the same {_pv,_pk,_sk} shape
            src_rows = [{"_pv": r.get(col), "_pk": r.get(scope_col) if scope_col else None,
                         "_sk": r.get(sub_col) if sub_col else None}
                        for r in rows[:JSON_SAMPLE_ROWS]]
        if not any(_is_payload_value(r.get("_pv")) for r in src_rows):
            continue
        is_map = any(isinstance(r.get("_pv"), dict) for r in src_rows)
        subs = _json_subfields(src_rows, JSON_MAX_DEPTH)
        for path in _select_paths(subs, bool(scope_col)):
            info = subs[path]
            add(f"{col}.{path}", _json_expr(col, path, is_map), info["value"], "json",
                parent=col, scopes=info["scopes"], streams=info["streams"],
                mixed=info.get("mixed_types"), variance=info.get("variance"))

    dims = [f for f in fields if f["role"] == "dimension"]
    meas = [f for f in fields if f["role"] == "measure"]
    date_fields = [f["name"] for f in fields if f["kind"] == "date"]
    out = {
        "name": table, "label": table.replace("_", " "), "kind": t["kind"], "rows": t["rows"],
        "fields": fields, "dimension_count": len(dims), "measure_count": len(meas),
        # Resolved HERE so the browser never reimplements the preference order and drift between
        # the two cannot happen — bi/query.py resolves a dashboard-wide range with the same rule.
        "date_fields": date_fields,
        "default_date_field": _default_date_field(fields),
    }
    if scope_counts:
        # A single-valued column is a constant, not a scope worth putting a dropdown on.
        vals = sorted(scope_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        if len(vals) > 1:
            out["scope"] = {"column": scope_col,
                            "values": [{"value": v, "count": n} for v, n in vals]}
    return out


def describe(db: str | None = None, profile: bool = True, refresh: bool = False) -> dict:
    """The whole chartable surface of one workspace. Cached: discovery costs one sample per table."""
    db = db or active_db()
    key = f"{db}:{int(bool(profile))}"
    now = time.time()
    if not refresh:
        hit = _cache.get(key)
        if hit and (now - hit[0]) < CACHE_TTL:
            return hit[1]
    # single-flight: if another thread is already discovering this db, wait for it instead of
    # starting a second full pass
    with _lock:
        ev = _inflight.get(key)
        if ev is not None:
            leader = False
        else:
            ev = _inflight[key] = threading.Event()
            leader = True
    if not leader:
        ev.wait(timeout=CACHE_TTL)
        hit = _cache.get(key)
        if hit:
            return hit[1]
        return {"database": db, "tables": [], "total_rows": 0, "generated_at": time.time()}
    try:
        hit = _cache.get(key)
        if hit and not refresh and (time.time() - hit[0]) < CACHE_TTL:
            return hit[1]
        # PARALLEL: each table's discovery is a handful of independent reads, and brain.arcade's
        # client is a pooled, thread-safe keep-alive client (ARCADE_MAX_CONNECTIONS=64).
        src = _tables(db)
        tables = []
        with _futures.ThreadPoolExecutor(max_workers=min(DISCOVER_WORKERS, max(1, len(src)))) as ex:
            futs = {ex.submit(_describe_table, db, t, profile): t for t in src}
            for fut in _futures.as_completed(futs):
                t = futs[fut]
                try:
                    tables.append(fut.result())
                except Exception as e:                # noqa: BLE001 — one bad type must not blank the panel
                    print(f"[bi.schema] {t['name']} skipped: {e}")
        tables.sort(key=lambda x: -x["rows"])
        out = {"database": db, "tables": tables,
               "total_rows": sum(t["rows"] for t in tables), "generated_at": time.time()}
        with _lock:
            _cache[key] = (time.time(), out)
        return out
    finally:
        with _lock:
            _inflight.pop(key, None)
        ev.set()


def invalidate(db: str | None = None) -> None:
    with _lock:
        if db is None:
            _cache.clear()
        else:
            for k in [k for k in _cache if k.startswith(f"{db}:")]:
                _cache.pop(k, None)


# ── the resolver the query compiler depends on for SAFETY ─────────────────────────────────────
def resolve(table: str, field: str, db: str | None = None) -> dict | None:
    """Look up a (table, field) pair in the DISCOVERED schema and return its descriptor.

    This is the ONLY way `bi/query.py` turns a client-supplied name into SQL. Because the SQL
    expression comes from the schema — never from the request — a caller cannot inject SQL through a
    field name: an unknown name resolves to None and the request is rejected. Same for table names.
    """
    d = describe(db, profile=False)
    for t in d["tables"]:
        if t["name"] != table:
            continue
        for f in t["fields"]:
            if f["name"] == field:
                return f
        return None
    return None


def table_exists(table: str, db: str | None = None) -> bool:
    return any(t["name"] == table for t in describe(db, profile=False)["tables"])


def get_table(table: str, db: str | None = None) -> dict | None:
    for t in describe(db, profile=False)["tables"]:
        if t["name"] == table:
            return t
    return None


def default_date_field(table: str, db: str | None = None) -> str | None:
    """The date field a table should be scoped by when the caller did not name a usable one."""
    t = get_table(table, db)
    return (t or {}).get("default_date_field")
