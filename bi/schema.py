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
MAX_JSON_FIELDS = int(os.environ.get("BI_MAX_JSON_FIELDS", "60"))
MIN_TABLE_ROWS = int(os.environ.get("BI_MIN_TABLE_ROWS", "1"))   # hide empty types
CACHE_TTL = float(os.environ.get("BI_SCHEMA_CACHE_TTL", "300"))
# A numeric column with very few distinct values behaves like a category (route_confidence=0.95
# everywhere is not a metric worth summing), so cardinality is part of the decision, not just type.
MEASURE_MIN_DISTINCT = int(os.environ.get("BI_MEASURE_MIN_DISTINCT", "8"))
PROFILE_DISTINCT_CAP = int(os.environ.get("BI_PROFILE_DISTINCT_CAP", "500"))
PARTITION_MAX = int(os.environ.get("BI_PARTITION_MAX", "24"))    # max distinct values to sample per
# 8 workers timed out ArcadeDB when the route's warm thread and a query ran concurrently (it has a
# 2 GB heap here). 4 keeps discovery ~7s without starving the rest of the app.
DISCOVER_WORKERS = int(os.environ.get("BI_DISCOVER_WORKERS", "4"))
PAYLOAD_SCAN_MAX = int(os.environ.get("BI_PAYLOAD_SCAN_MAX", "20000"))  # bound the one payload scan
PAYLOAD_PER_VALUE = int(os.environ.get("BI_PAYLOAD_PER_VALUE", "6"))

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


_PARTITION_CANDIDATES = ("integration", "source", "stream", "kind", "type", "node_type",
                         "entity_type", "provider", "channel", "category")


def _partition_values(db: str, table: str, cols: list[str]) -> tuple[str, list] | None:
    """Find a low-cardinality column that PARTITIONS the table into genuinely different shapes.

    `signal_clean` holds 19 integrations whose JSON payloads share almost no keys. Blind offset
    windows read 120 of 13,553 rows and still missed stripe's `amount`/`status` entirely — whether
    they hit stripe is luck. Sampling a few rows PER partition value is deterministic coverage: every
    integration's payload is guaranteed to be seen.
    """
    for c in _PARTITION_CANDIDATES:
        if c not in cols:
            continue
        try:
            rows = _q(db, f"SELECT DISTINCT `{c}` as v FROM `{table}` LIMIT {PARTITION_MAX + 1}")
        except Exception:                             # noqa: BLE001
            continue
        vals = [r.get("v") for r in rows if r.get("v") not in (None, "")]
        if 1 < len(vals) <= PARTITION_MAX:
            return c, vals
    return None


def _payload_rows(db: str, table: str, payload_col: str, part_col: str | None,
                  per_value: int) -> list[dict]:
    """Diverse JSON payloads in ONE query.

    MEASURED, and this is the whole reason discovery is fast: `signal_clean` needs every
    integration's payload shape, and the obvious way — one filtered query per integration — cost
    **1.22s each x 19 = 30.2s**, because a WHERE on `signal_clean` is an unindexed full scan
    (CLAUDE.md §0h documents 0.017s without a WHERE vs 0.666s with one). A SINGLE unfiltered scan
    projecting just the two columns we need takes **1.41s and covers all 19 integrations**. So:
    scan once, group in Python.
    """
    # ALIAS both projections. A backtick-quoted projection comes back with the BACKTICKS IN THE KEY
    # NAME — `SELECT \`integration\`` yields the key "\`integration\`", not "integration" — so every
    # lookup returned None, every row fell into one bucket, and JSON discovery found zero fields.
    # (`SELECT *` returns clean keys, which is why nothing else hit this.)
    cols = f"`{payload_col}` AS _pv"
    if part_col:
        cols = f"`{part_col}` AS _pk, " + cols
    try:
        rows = _q(db, f"SELECT {cols} FROM `{table}` LIMIT {PAYLOAD_SCAN_MAX}")
    except Exception:                                 # noqa: BLE001
        return []
    # hand back rows keyed by the REAL column name, so the caller stays oblivious to the aliasing
    if not part_col:
        return [{payload_col: r.get("_pv")} for r in rows[:JSON_SAMPLE_ROWS]]
    buckets: dict = {}
    out: list[dict] = []
    for r in rows:
        v = r.get("_pk")
        got = buckets.get(v, 0)
        if got >= per_value:
            continue
        buckets[v] = got + 1
        out.append({part_col: v, payload_col: r.get("_pv")})
    return out


def _sample(db: str, table: str, n: int, rows_total: int = 0,
            partition: tuple[str, list] | None = None, stratify: bool = False) -> list[dict]:
    """PARTITION-AWARE first, stratified windows second, plain LIMIT last.

    `stratify` is OFF by default because `SKIP` is O(offset) on ArcadeDB: windowing `kg_edges`
    (111k rows) or `candidate_triples` (89k) meant six scans up to ~100k rows each, which was most
    of a 34.5s discovery. Only a table with a JSON PAYLOAD needs shape diversity; everything else is
    uniform and one LIMIT describes it."""
    try:
        if partition:
            col, vals = partition
            per = max(2, min(5, n // max(1, len(vals))))
            out: list[dict] = []
            for v in vals:
                try:
                    out.extend(_q(db, f"SELECT * FROM `{table}` WHERE `{col}` = :pv LIMIT {per}",
                                  {"pv": v}))
                except Exception:                     # noqa: BLE001
                    continue
            if out:
                return out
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


def _json_subfields(rows: list[dict], col: str) -> dict[str, dict]:
    """Parse a JSON-string column across the sample and collect its keys + a representative value.

    Flat keys only, by design: a nested path would need `asJSON().a.b`, which multiplies the
    surface for little gain — the payloads here are flat maps of scalars.
    """
    found: dict[str, dict] = {}
    for r in rows:
        raw = r.get(col)
        if not isinstance(raw, str) or not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except (ValueError, TypeError):
            continue
        if not isinstance(obj, dict):
            continue
        for k, v in obj.items():
            if not k or not isinstance(k, str) or k.startswith("@"):
                continue
            if isinstance(v, (dict, list)):
                continue                              # not chartable as a scalar
            slot = found.setdefault(k, {"value": None, "seen": 0})
            slot["seen"] += 1
            if slot["value"] is None and v is not None:
                slot["value"] = v
        if len(found) >= MAX_JSON_FIELDS * 3:
            break
    return found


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


def _describe_table(db: str, t: dict, profile: bool) -> dict:
    table = t["name"]
    # one cheap peek to learn the column names, so a partition column can be chosen before the
    # real (partition-aware) sample is taken
    head = _q(db, f"SELECT * FROM `{table}` LIMIT 1")
    cols0 = list(head[0].keys()) if head else []
    # Partition-aware sampling exists ONLY to see every variant of a JSON PAYLOAD column. Running it
    # for every table cost ~32 queries x 24 tables = 55s of page load for no benefit, since a table
    # with no payload column has one uniform shape and a single LIMIT sample describes it fully.
    has_payload = any(
        (c.lower() in _JSON_HINTS or any(h in c.lower() for h in _JSON_HINTS))
        and isinstance(head[0].get(c), str) and str(head[0].get(c)).startswith("{")
        for c in cols0) if head else False
    rows = _sample(db, table, SAMPLE_ROWS, t["rows"], None, stratify=False)
    # A payload table gets ONE extra scan of (partition, payload) for JSON-field diversity — see
    # _payload_rows for why this replaced per-value filtered queries (30.2s -> 1.4s).
    payload_cols = [c for c in cols0
                    if (c.lower() in _JSON_HINTS or any(h in c.lower() for h in _JSON_HINTS))
                    and head and isinstance(head[0].get(c), str)
                    and str(head[0].get(c)).startswith("{")] if head else []
    part_col = next((c for c in _PARTITION_CANDIDATES if c in cols0), None)
    payload_sample: dict[str, list[dict]] = {}
    for pc in payload_cols[:2]:
        payload_sample[pc] = _payload_rows(db, table, pc, part_col, PAYLOAD_PER_VALUE)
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

    def add(name: str, expr: str, value, source: str, parent: str | None = None):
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
        role = _role_for(kind, name, distinct if distinct is not None
                         else (sample_variance(name) if source == "column" else None), t["rows"])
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

    # (b) JSON sub-fields — the actual business data (see module docstring)
    for col in keys:
        if col in _HIDDEN:
            continue
        looks = col.lower() in _JSON_HINTS or any(h in col.lower() for h in _JSON_HINTS)
        if not looks:
            continue
        src_rows = payload_sample.get(col) or rows[:JSON_SAMPLE_ROWS]
        subs = _json_subfields(src_rows, col)
        for k, info in sorted(subs.items(), key=lambda kv: -kv[1]["seen"])[:MAX_JSON_FIELDS]:
            add(f"{col}.{k}", f"`{col}`.asJSON().`{k}`", info["value"], "json", parent=col)

    dims = [f for f in fields if f["role"] == "dimension"]
    meas = [f for f in fields if f["role"] == "measure"]
    return {
        "name": table, "label": table.replace("_", " "), "kind": t["kind"], "rows": t["rows"],
        "fields": fields, "dimension_count": len(dims), "measure_count": len(meas),
    }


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
