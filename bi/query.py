"""bi.query — compile a saved chart definition into ArcadeDB SQL and run it.

THE SECURITY MODEL, in one sentence: an identifier NEVER comes from the request. A client sends
`{"table": "signal_clean", "field": "structured_fields.amount"}`, and the SQL expression is looked up
in `bi.schema` (which built it from the live database); an unknown name is rejected, so there is no
string from the caller that reaches the SQL. Every literal VALUE is a bound parameter (`:p0`).
Together that means a filter value cannot terminate a string and a field name cannot smuggle SQL.

WHAT ARCADEDB CAN AND CANNOT DO — measured, and it shapes every decision here:

  WORKS                                              DOESN'T
  ------------------------------------------------   -------------------------------------------
  count/sum/avg/min/max + GROUP BY (1 and 2 dims)    count(DISTINCT x)  -> syntax error
  GROUP BY an ALIAS                                  left(), CAST(x AS INTEGER)
  ORDER BY an aggregate alias + LIMIT (Top-N)        schemas (there is no `public.`)
  `col`.asJSON().`key`.`sub`  (NESTED payload!)
  `SELECT count(*) FROM (SELECT DISTINCT x ...)`     ← the count-distinct workaround
  `.substring(0,n)` inside a **WHERE**               ← verified: the date range depends on it

  WARNING: a BACKTICK-QUOTED PROJECTION comes back with the BACKTICKS IN THE KEY NAME — selecting a
  backticked column yields the key with backticks around it, not the bare name. Every projection
  here is therefore ALIASED (`AS d0`, `AS m0`), which also
  makes GROUP BY / ORDER BY able to reference it. This cost real debugging time in bi/schema.py.

Percent-of-total and running totals are computed in Python after the fact, deliberately: expressing
them in ArcadeDB SQL would need window functions it does not have.
"""
from __future__ import annotations

import os
import time

from brain import arcade

from . import schema

# ── knobs ─────────────────────────────────────────────────────────────────────────────────────
MAX_ROWS = int(os.environ.get("BI_MAX_ROWS", "5000"))            # hard ceiling on any chart query
DEFAULT_LIMIT = int(os.environ.get("BI_DEFAULT_LIMIT", "1000"))
DISTINCT_SCAN_CAP = int(os.environ.get("BI_DISTINCT_SCAN_CAP", "20000"))
NULL_LABEL = os.environ.get("BI_NULL_LABEL", "(blank)")

AGGS = {"count", "count_distinct", "sum", "avg", "min", "max"}
# ISO-8601 prefix lengths — the only date truncation ArcadeDB offers is `.substring(0, n)`, and it
# happens to line up exactly with ISO field boundaries.
GRAIN_LEN = {"year": 4, "month": 7, "day": 10, "hour": 13, "minute": 16}
GRAINS = tuple(GRAIN_LEN) + ("none",)
OPS = {"eq", "ne", "in", "nin", "gt", "gte", "lt", "lte",
       "contains", "not_contains", "starts_with", "ends_with",
       "is_null", "not_null", "between"}


class QueryError(ValueError):
    """A malformed or unauthorised chart definition. Safe to show the user."""


def _field(table: str, name: str, db: str | None):
    f = schema.resolve(table, name, db)
    if not f:
        raise QueryError(f"unknown field '{name}' on '{table}'")
    return f


def _date_expr(f: dict) -> str:
    """Normalise any stored date form to an ISO STRING so one truncation rule works for all of them.

    ArcadeDB has no DATE_TRUNC; the only truncation available is `.substring(0, n)`, which lines up
    with ISO field boundaries. But a date stored as a unix INTEGER cannot be substring'd —
    `1761783392`.substring(0,7) returns "1761783", which renders as a plausible-looking but
    meaningless month axis (verified on live data). `date(epoch * 1000)` converts it to
    "2024-12-25 04:40:41" first, after which the same substring is exact."""
    expr = f["expr"]
    fmt = f.get("date_format") or "iso"
    if fmt == "epoch_s":
        return f"date({expr} * 1000)"
    if fmt == "epoch_ms":
        return f"date({expr})"
    return expr


def _dim_expr(f: dict, grain: str | None) -> str:
    """A dimension's SQL. A date with a grain is truncated by ISO prefix (there is no DATE_TRUNC)."""
    if f["kind"] == "date":
        base = _date_expr(f)
        if grain and grain in GRAIN_LEN:
            return f"{base}.substring(0,{GRAIN_LEN[grain]})"
        return base
    return f["expr"]


def _measure_expr(f: dict, agg: str) -> str:
    if agg == "count":
        return "count(*)"
    if agg not in AGGS:
        raise QueryError(f"unsupported aggregation '{agg}'")
    return f"{agg}({f['expr']})"


def resolve_date_range(spec: dict, table: str, db: str | None) -> tuple[dict | None, dict]:
    """Turn `spec.date_range` into the ordinary `between`/`gte`/`lte` filter the compiler already
    speaks. Returns (filter or None, what-actually-happened).

    NO NEW SQL — that is deliberate. `_where` already resolves a filter's field through the schema
    and honours a `grain`, and `_dim_expr`/`_date_expr` already normalise BOTH stored date forms.
    Re-verified live against 13,553 rows: an ISO column filtered 2026-07-20..22 returns 114, which
    is exactly the per-day buckets 31+37+46, and an epoch one (`date(x*1000).substring(0,10)`)
    filters correctly too. The grain is what makes the END DAY INCLUSIVE — without it,
    '2026-07-28T23:04:18' <= '2026-07-28' is false and the last day silently vanishes.

    THE FIELD IS RESOLVED PER TABLE, and that is the whole reason this is a spec block rather than
    a filter the client assembles. A dashboard-wide range names ONE field, but its tiles sit on
    different tables with different date columns; an unknown field name raises QueryError, so one
    range would 400 every tile that does not happen to carry it. Here: use the named field if this
    table has it and it is a date, else this table's own default date field, else skip the range
    and say so. Skipping is the right failure — a tile that cannot be date-scoped should still
    render its numbers, and the response reports which field was actually used so the UI never has
    to guess whether the range applied.
    """
    dr = spec.get("date_range")
    if not isinstance(dr, dict):
        return None, {"applied": False}
    lo = dr.get("from") or dr.get("start") or None
    hi = dr.get("to") or dr.get("end") or None
    lo = str(lo).strip() if isinstance(lo, (str, int, float)) else None
    hi = str(hi).strip() if isinstance(hi, (str, int, float)) else None
    if not lo and not hi:
        return None, {"applied": False, "reason": "no_range"}

    grain = dr.get("grain") if dr.get("grain") in GRAIN_LEN else "day"
    want = str(dr.get("field") or "").strip()
    field = None
    if want:
        f = schema.resolve(table, want, db)
        if f and f.get("kind") == "date":
            field = f["name"]
    if not field:
        field = schema.default_date_field(table, db)
    if not field:
        return None, {"applied": False, "reason": "no_date_field", "requested_field": want or None}

    if lo and hi:
        flt = {"field": field, "op": "between", "grain": grain, "value": [lo, hi]}
    elif lo:
        flt = {"field": field, "op": "gte", "grain": grain, "value": lo}
    else:
        flt = {"field": field, "op": "lte", "grain": grain, "value": hi}
    meta = {"applied": True, "field": field, "grain": grain, "from": lo, "to": hi}
    if want and want != field:
        # the dashboard asked for a field this table does not have; say which one was used instead
        meta["requested_field"] = want
        meta["substituted"] = True
    return flt, meta


def _where(spec: dict, table: str, db: str | None) -> tuple[str, dict]:
    """Build the WHERE clause. Identifiers resolve through the schema; values are bound params."""
    clauses: list[str] = []
    params: dict = {}
    n = 0
    for flt in (spec.get("filters") or []):
        if not isinstance(flt, dict):
            continue
        op = str(flt.get("op") or "eq")
        if op not in OPS:
            raise QueryError(f"unsupported filter op '{op}'")
        f = _field(table, str(flt.get("field") or ""), db)
        expr = _dim_expr(f, flt.get("grain"))
        val = flt.get("value")
        if op == "is_null":
            clauses.append(f"{expr} IS NULL")
            continue
        if op == "not_null":
            clauses.append(f"{expr} IS NOT NULL")
            continue
        if op in ("in", "nin"):
            vals = val if isinstance(val, list) else [val]
            vals = [v for v in vals if v is not None]
            if not vals:
                continue
            key = f"p{n}"; n += 1
            params[key] = vals
            clauses.append(f"{expr} {'NOT IN' if op == 'nin' else 'IN'} :{key}")
            continue
        if op == "between":
            vals = val if isinstance(val, list) else []
            if len(vals) != 2:
                raise QueryError("'between' needs exactly two values")
            k1, k2 = f"p{n}", f"p{n+1}"; n += 2
            params[k1], params[k2] = vals[0], vals[1]
            clauses.append(f"({expr} >= :{k1} AND {expr} <= :{k2})")
            continue
        key = f"p{n}"; n += 1
        if op in ("contains", "not_contains", "starts_with", "ends_with"):
            pat = {"contains": f"%{val}%", "not_contains": f"%{val}%",
                   "starts_with": f"{val}%", "ends_with": f"%{val}"}[op]
            params[key] = pat
            clauses.append(f"{expr} {'NOT LIKE' if op == 'not_contains' else 'LIKE'} :{key}")
            continue
        params[key] = val
        sym = {"eq": "=", "ne": "<>", "gt": ">", "gte": ">=", "lt": "<", "lte": "<="}[op]
        clauses.append(f"{expr} {sym} :{key}")
    return (" WHERE " + " AND ".join(clauses)) if clauses else "", params


def compile_spec(spec: dict, db: str | None = None) -> dict:
    """chart definition -> {sql, params, columns}. Pure: runs nothing, so it is unit-testable."""
    if not isinstance(spec, dict):
        raise QueryError("spec must be an object")
    table = str(spec.get("table") or "").strip()
    if not table or not schema.table_exists(table, db):
        raise QueryError(f"unknown table '{table}'")

    dims = [d for d in (spec.get("dimensions") or []) if isinstance(d, dict) and d.get("field")]
    meas = [m for m in (spec.get("measures") or []) if isinstance(m, dict) and m.get("field")]
    if not dims and not meas:
        raise QueryError("a chart needs at least one dimension or measure")
    if len(dims) > 3:
        raise QueryError("at most 3 dimensions")
    if len(meas) > 6:
        raise QueryError("at most 6 measures")

    select: list[str] = []
    columns: list[dict] = []
    group_keys: list[str] = []

    for i, d in enumerate(dims):
        f = _field(table, str(d["field"]), db)
        grain = d.get("grain") if d.get("grain") in GRAINS else None
        alias = f"d{i}"
        select.append(f"{_dim_expr(f, grain)} AS {alias}")
        group_keys.append(alias)
        columns.append({"key": alias, "field": f["name"],
                        "label": d.get("label") or f["label"], "role": "dimension",
                        "kind": f["kind"], "grain": grain})

    distinct_measure = None
    for i, m in enumerate(meas):
        agg = str(m.get("agg") or "count").lower()
        if agg not in AGGS:
            raise QueryError(f"unsupported aggregation '{agg}'")
        f = _field(table, str(m["field"]), db)
        alias = f"m{i}"
        if agg == "count_distinct":
            # `count(DISTINCT x)` is a SYNTAX ERROR on ArcadeDB. With no dimensions we can count a
            # DISTINCT subquery; WITH dimensions there is no server-side form, so it is handled by a
            # second pass in `run()` rather than silently degraded to count(*), which would be wrong.
            distinct_measure = {"alias": alias, "expr": f["expr"], "index": i}
            select.append(f"count(*) AS {alias}")     # placeholder, overwritten in run()
        else:
            select.append(f"{_measure_expr(f, agg)} AS {alias}")
        columns.append({"key": alias, "field": f["name"],
                        "label": m.get("label") or f"{agg.replace('_', ' ')} of {f['label']}",
                        "role": "measure", "kind": "number", "agg": agg})

    # The date range is compiled as an ordinary leading filter, so `_where` numbers its bound
    # params in the same sequence and `_count_distinct_pass` (which replays plan["where"]) stays
    # consistent with the main query for free.
    dr_filter, dr_meta = resolve_date_range(spec, table, db)
    if dr_filter:
        spec = {**spec, "filters": [dr_filter, *(spec.get("filters") or [])]}
    where, params = _where(spec, table, db)

    sql = f"SELECT {', '.join(select)} FROM `{table}`{where}"
    if group_keys and meas:
        sql += " GROUP BY " + ", ".join(group_keys)

    # ── sort ── default: by the first measure descending (what Top-N means), else first dimension
    order = []
    for s in (spec.get("sort") or []):
        if not isinstance(s, dict):
            continue
        ref = str(s.get("ref") or "")
        if ref not in [c["key"] for c in columns]:
            raise QueryError(f"cannot sort by '{ref}' — not in this chart")
        order.append(f"{ref} {'DESC' if str(s.get('dir', 'desc')).lower() == 'desc' else 'ASC'}")
    if not order:
        if meas and group_keys:
            order.append("m0 DESC")
        elif group_keys:
            order.append("d0 ASC")
    if order:
        sql += " ORDER BY " + ", ".join(order)

    try:
        limit = int(spec.get("limit") or DEFAULT_LIMIT)
    except (TypeError, ValueError):
        limit = DEFAULT_LIMIT
    limit = max(1, min(limit, MAX_ROWS))
    sql += f" LIMIT {limit}"

    return {"sql": sql, "params": params, "columns": columns, "table": table,
            "limit": limit, "distinct_measure": distinct_measure,
            "group_keys": group_keys, "where": where, "date_range": dr_meta}


def _count_distinct_pass(db: str, plan: dict, spec: dict, rows: list[dict]) -> None:
    """Fill a count_distinct measure by counting DISTINCT (dimension, value) pairs in Python.

    ArcadeDB has no `count(DISTINCT x)`, and the honest options were: return a wrong number (count),
    or do this. One bounded DISTINCT query gives the right answer; if it would exceed the cap the
    measure is marked approximate rather than quietly wrong.
    """
    dm = plan["distinct_measure"]
    keys = plan["group_keys"]
    dim_exprs = []
    for i, d in enumerate((spec.get("dimensions") or [])[:len(keys)]):
        f = _field(plan["table"], str(d["field"]), db)
        grain = d.get("grain") if d.get("grain") in GRAINS else None
        dim_exprs.append(f"{_dim_expr(f, grain)} AS d{i}")
    cols = ", ".join(dim_exprs + [f"{dm['expr']} AS v"])
    sql = (f"SELECT DISTINCT {cols} FROM `{plan['table']}`{plan['where']} "
           f"LIMIT {DISTINCT_SCAN_CAP}")
    pairs = arcade.query_on(db, sql, plan["params"]) or []
    counts: dict[tuple, set] = {}
    for r in pairs:
        k = tuple(r.get(f"d{i}") for i in range(len(keys)))
        v = r.get("v")
        if v is None:
            continue
        counts.setdefault(k, set()).add(v)
    for row in rows:
        k = tuple(row.get(f"d{i}") for i in range(len(keys)))
        row[dm["alias"]] = len(counts.get(k, ()))
    if len(pairs) >= DISTINCT_SCAN_CAP:
        plan["approximate"] = True


def _post(rows: list[dict], plan: dict, spec: dict) -> list[dict]:
    """Python-side calculations ArcadeDB cannot express: null labels, percent-of-total, running total."""
    dim_keys = plan["group_keys"]
    meas_keys = [c["key"] for c in plan["columns"] if c["role"] == "measure"]

    for r in rows:
        for k in dim_keys:
            if r.get(k) is None or r.get(k) == "":
                r[k] = NULL_LABEL                      # a blank slice with no label is unreadable

    calc = str((spec.get("options") or {}).get("calculation") or "none")
    if calc in ("percent_of_total", "running_total") and meas_keys:
        mk = meas_keys[0]
        vals = [r.get(mk) for r in rows if isinstance(r.get(mk), (int, float))]
        if calc == "percent_of_total":
            total = sum(vals) or 0
            for r in rows:
                v = r.get(mk)
                r["__pct"] = (float(v) / total * 100.0) if (total and isinstance(v, (int, float))) else 0.0
        else:
            acc = 0.0
            for r in rows:
                v = r.get(mk)
                if isinstance(v, (int, float)):
                    acc += float(v)
                r["__cum"] = acc
    return rows


def run(spec: dict, db: str | None = None) -> dict:
    """Compile, execute, post-process. Returns the chart-ready payload INCLUDING the SQL it ran —
    a BI tool that will not show you its own query is not auditable."""
    db = db or schema.active_db()
    t0 = time.time()
    plan = compile_spec(spec, db)
    try:
        rows = arcade.query_on(db, plan["sql"], plan["params"] or None) or []
    except Exception as e:                             # noqa: BLE001
        raise QueryError(f"query failed: {str(e)[:300]}") from e

    rows = [dict(r) for r in rows]
    if plan.get("distinct_measure"):
        try:
            _count_distinct_pass(db, plan, spec, rows)
        except Exception as e:                         # noqa: BLE001
            raise QueryError(f"count-distinct failed: {str(e)[:200]}") from e
    rows = _post(rows, plan, spec)

    return {
        "columns": plan["columns"],
        "rows": rows,
        "row_count": len(rows),
        "truncated": len(rows) >= plan["limit"],
        "approximate": bool(plan.get("approximate")),
        # which date field the range actually landed on (or why it did not) — a dashboard-wide
        # range can resolve differently per tile, and a silent no-op would read as real data
        "date_range": plan.get("date_range") or {"applied": False},
        "sql": plan["sql"],
        "elapsed_ms": int((time.time() - t0) * 1000),
        "database": db,
    }


def distinct_values(table: str, field: str, db: str | None = None, limit: int = 200,
                    search: str | None = None) -> dict:
    """The values of one dimension — for building a filter UI. Bounded, and ordered by frequency so
    the useful values come first rather than alphabetically-first."""
    db = db or schema.active_db()
    f = _field(table, field, db)
    params: dict = {}
    where = ""
    if search:
        params["s"] = f"%{search}%"
        where = f" WHERE {f['expr']} LIKE :s"
    limit = max(1, min(int(limit or 200), 1000))
    sql = (f"SELECT {f['expr']} AS v, count(*) AS n FROM `{table}`{where} "
           f"GROUP BY v ORDER BY n DESC LIMIT {limit}")
    rows = arcade.query_on(db, sql, params or None) or []
    return {"field": f["name"], "kind": f["kind"],
            "values": [{"value": r.get("v"), "count": r.get("n")} for r in rows]}
