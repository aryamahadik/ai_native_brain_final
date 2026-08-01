"""BI API — `/api/bi/*`. A native BI engine over the ACTIVE workspace's live graph.

Every route is `require_user` gated, and every one resolves through modules that are already
workspace-scoped: `bi.schema` describes the active workspace's KG database, `bi.query` can only
reference fields that schema discovered, and `bi.store` reads the active workspace's own database.
So a caller cannot name another workspace — there is no parameter with which to try.

READ-ONLY: `bi.query` emits nothing but SELECT, and identifiers come from the schema rather than the
request (see bi/query.py), so this surface cannot mutate product data.
"""
from __future__ import annotations

import os
import threading

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from . import query as biquery
from . import schema as bischema
from . import store

router = APIRouter(prefix="/api/bi", tags=["bi"])


class QueryIn(BaseModel):
    spec: dict = {}


class ChartIn(BaseModel):
    title: str | None = None
    chart_type: str | None = "bar"
    spec: dict = {}


class DashboardIn(BaseModel):
    title: str | None = None
    # None means LEAVE UNCHANGED, [] means genuinely empty. These defaulted to `[]`/`or []`, so a
    # PATCH-style update that sent only a title erased every tile on the board — the reason the
    # multi-dashboard save is a dedicated append endpoint rather than a client-side loop.
    layout: list | None = None
    filters: list | None = None


class SaveTargetsIn(BaseModel):
    dashboard_ids: list[str] = []
    new_dashboards: list[str] = []      # titles to create, then add the chart to
    span: int = 6


def _dash_summary(d: dict, chart_id: str | None = None) -> dict:
    """A dashboard as the save picker needs it: identity, size, and whether it already holds this
    chart. The full `layout` rides along so opening one stays a single round-trip."""
    tiles = [t for t in (d.get("layout") or []) if isinstance(t, dict)]
    out = {**d, "tile_count": len(tiles)}
    if chart_id:
        out["has_chart"] = any(t.get("chart_id") == chart_id for t in tiles)
    return out


def register(app) -> None:
    from auth import deps as _deps
    require_user = _deps.require_user

    # ── data model ────────────────────────────────────────────────────────────────────────────
    @router.get("/schema")
    def bi_schema(refresh: bool = Query(False), ctx=Depends(require_user)):
        """Every chartable table + field in THIS workspace, typed as dimension or measure.

        First call on a cold cache costs a few seconds (it samples every table, incl. one scan per
        JSON-payload table); afterwards it is served from cache. `refresh=1` forces rediscovery
        after new data lands."""
        try:
            return {"ok": True, **bischema.describe(profile=False, refresh=bool(refresh))}
        except Exception as e:                        # noqa: BLE001
            raise HTTPException(status_code=500, detail=f"schema discovery failed: {str(e)[:200]}")

    @router.get("/values")
    def bi_values(table: str, field: str, search: str | None = None,
                  limit: int = Query(200, ge=1, le=1000), ctx=Depends(require_user)):
        """Distinct values of one dimension, most frequent first — for building filter pickers."""
        try:
            return {"ok": True, **biquery.distinct_values(table, field, limit=limit, search=search)}
        except biquery.QueryError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:                        # noqa: BLE001
            raise HTTPException(status_code=500, detail=str(e)[:200])

    # ── the engine ────────────────────────────────────────────────────────────────────────────
    @router.post("/query")
    def bi_run(req: QueryIn, ctx=Depends(require_user)):
        """Run a chart definition. Returns rows + columns + THE SQL IT RAN (a BI tool that hides its
        own query cannot be trusted or debugged)."""
        try:
            return {"ok": True, **biquery.run(req.spec or {})}
        except biquery.QueryError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:                        # noqa: BLE001
            raise HTTPException(status_code=500, detail=str(e)[:250])

    # ── saved charts ──────────────────────────────────────────────────────────────────────────
    @router.get("/charts")
    def bi_charts(ctx=Depends(require_user)):
        return {"ok": True, "charts": store.list_charts()}

    @router.post("/charts")
    def bi_create_chart(req: ChartIn, ctx=Depends(require_user)):
        # validate the definition BEFORE saving, so a chart that cannot run is never persisted
        try:
            biquery.compile_spec(req.spec or {})
        except biquery.QueryError as e:
            raise HTTPException(status_code=400, detail=str(e))
        try:
            return {"ok": True, "chart": store.save_chart(req.title or "Untitled",
                                                          req.chart_type or "bar", req.spec or {})}
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.get("/charts/{cid}")
    def bi_get_chart(cid: str, ctx=Depends(require_user)):
        c = store.get_chart(cid)
        if not c:
            raise HTTPException(status_code=404, detail="not_found")
        return {"ok": True, "chart": c}

    @router.post("/charts/{cid}")
    def bi_update_chart(cid: str, req: ChartIn, ctx=Depends(require_user)):
        # scoped by construction: another workspace's id is not in this workspace's database
        if not store.get_chart(cid):
            raise HTTPException(status_code=404, detail="not_found")
        try:
            biquery.compile_spec(req.spec or {})
        except biquery.QueryError as e:
            raise HTTPException(status_code=400, detail=str(e))
        try:
            return {"ok": True, "chart": store.save_chart(req.title or "", req.chart_type or "bar",
                                                          req.spec or {}, cid=cid)}
        except LookupError:
            raise HTTPException(status_code=404, detail="not_found")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.delete("/charts/{cid}")
    def bi_delete_chart(cid: str, ctx=Depends(require_user)):
        if not store.get_chart(cid):
            raise HTTPException(status_code=404, detail="not_found")
        return {"ok": store.delete_chart(cid)}

    @router.post("/charts/{cid}/dashboards")
    def bi_chart_to_dashboards(cid: str, req: SaveTargetsIn, ctx=Depends(require_user)):
        """Put ONE chart on ONE OR MANY dashboards in a single call, creating new ones by title.

        Append-only (see store.add_chart_to_dashboards): it never rewrites a tile the user already
        placed, and it can never blank a board it was not asked to change.
        """
        if not store.get_chart(cid):
            raise HTTPException(status_code=404, detail="not_found")
        ids = [str(x) for x in (req.dashboard_ids or []) if x]
        try:
            for title in (req.new_dashboards or [])[:10]:
                ids.append(store.save_dashboard(str(title or "").strip() or "Untitled dashboard",
                                                [], [])["id"])
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        dashes = store.add_chart_to_dashboards(cid, ids, span=req.span)
        return {"ok": True, "dashboards": [_dash_summary(d, cid) for d in dashes],
                # an id that resolved to nothing is silently skipped by design (it belongs to
                # another workspace, or was just deleted) — report the count so the UI can say so
                "requested": len(ids), "added": len(dashes)}

    # ── dashboards ────────────────────────────────────────────────────────────────────────────
    @router.get("/dashboards")
    def bi_dashboards(chart_id: str | None = Query(None), ctx=Depends(require_user)):
        """The dashboard list. Pass `chart_id` to drive a save picker: each row then reports
        whether that chart is ALREADY on it, so the checkboxes can be pre-ticked from the server's
        truth rather than the browser re-deriving it from raw layouts."""
        dashes = store.list_dashboards()
        return {"ok": True, "dashboards": [_dash_summary(d, chart_id) for d in dashes]}

    @router.post("/dashboards")
    def bi_create_dashboard(req: DashboardIn, ctx=Depends(require_user)):
        try:
            return {"ok": True, "dashboard": store.save_dashboard(
                req.title or "Untitled dashboard", req.layout or [], req.filters or [])}
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.get("/dashboards/{did}")
    def bi_get_dashboard(did: str, ctx=Depends(require_user)):
        d = store.get_dashboard(did)
        if not d:
            raise HTTPException(status_code=404, detail="not_found")
        # hand back the charts the tiles reference, so opening a dashboard is ONE round-trip
        charts = {c["id"]: c for c in store.list_charts()}
        tiles = [t for t in d["layout"] if isinstance(t, dict)]
        return {"ok": True, "dashboard": d,
                "charts": [charts[t["chart_id"]] for t in tiles
                           if t.get("chart_id") in charts]}

    @router.post("/dashboards/{did}")
    def bi_update_dashboard(did: str, req: DashboardIn, ctx=Depends(require_user)):
        existing = store.get_dashboard(did)
        if not existing:
            raise HTTPException(status_code=404, detail="not_found")
        # An OMITTED field means "leave it alone". This used to coerce None to [], so renaming a
        # dashboard wiped its tiles and its filters — and the dashboard-wide date range lives in
        # `filters`, so it would have been erased by the next title edit.
        layout = req.layout if req.layout is not None else existing["layout"]
        filters = req.filters if req.filters is not None else existing["filters"]
        try:
            return {"ok": True, "dashboard": store.save_dashboard(
                req.title or "", layout, filters, did=did)}
        except LookupError:
            raise HTTPException(status_code=404, detail="not_found")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.delete("/dashboards/{did}")
    def bi_delete_dashboard(did: str, ctx=Depends(require_user)):
        if not store.get_dashboard(did):
            raise HTTPException(status_code=404, detail="not_found")
        return {"ok": store.delete_dashboard(did)}

    app.include_router(router)

    # NO AUTOMATIC WARM. `server.py` runs uvicorn with reload=True watching the whole repo, so this
    # register() runs again on EVERY file save — each firing another full discovery. Dozens of them
    # drove ArcadeDB (2 GB heap) to 148% CPU until it stopped answering HTTP entirely. The schema is
    # single-flighted and cached, so the first real request warms it once; opt in explicitly with
    # BI_WARM_ON_START=1 for a long-lived production process.
    if os.environ.get("BI_WARM_ON_START", "0") == "1":
        threading.Thread(target=lambda: _safe_warm(), daemon=True).start()


def _safe_warm():
    try:
        from . import schema as _s
        _s.describe(profile=False)
    except Exception:                                 # noqa: BLE001
        pass
