"""storage.api_routes — REST endpoints for the Storage section. register(app) mounts /api/storage/*.

Workspace-scoped via the same ASGI AuthMiddleware contextvar as the rest of the app (store resolves the
active DB automatically). All mutations are POST/DELETE (no PATCH — CORS). Direct uploads register
METADATA ONLY (name/size/mime) — the original bytes are NEVER sent or stored, so the prototype never
touches the laptop disk. Best-effort activity logging.
"""
from fastapi import Body
from pydantic import BaseModel

from . import store

try:
    from auth import context as actx
except Exception:  # pragma: no cover
    actx = None

try:
    import activity
except Exception:  # pragma: no cover
    activity = None

try:
    from billing import entitlements as _ent
except Exception:  # pragma: no cover
    _ent = None

GB = 1024 ** 3


def _me():
    try:
        return (actx.active_user() if actx else {}) or {}
    except Exception:
        return {}


def _log(action, **kw):
    if activity:
        try:
            activity.record(action, category="storage", **kw)
        except Exception:
            pass


class FolderIn(BaseModel):
    name: str
    parent_id: str = ""


class RenameIn(BaseModel):
    name: str


class ItemPatch(BaseModel):
    name: str = None
    folder_id: str = None
    starred: bool = None


class UploadIn(BaseModel):
    name: str
    size_bytes: int = 0
    mime: str = ""
    preview: str = ""
    folder_id: str = ""


def _plan_quota():
    """The active user's plan storage quota (GB) + per-GB overage price. None GB = unlimited."""
    if not _ent:
        return {"included_gb": None, "overage_per_gb": 0, "plan": None}
    try:
        u = _me()
        plan = _ent.plan_for(u.get("id")) if u.get("id") else None
        if plan is None:
            return {"included_gb": None, "overage_per_gb": 0, "plan": None}
        return {
            "included_gb": getattr(plan, "storage_included_gb", None),
            "overage_per_gb": getattr(plan, "storage_overage_per_gb", 0) or 0,
            "plan": getattr(plan, "name", None),
        }
    except Exception:
        return {"included_gb": None, "overage_per_gb": 0, "plan": None}


def register(app):
    @app.get("/api/storage")
    def storage_list(folder_id: str = "", source: str = "", file_kind: str = "",
                     starred: int = 0, q: str = "", sort: str = "recent",
                     page: int = 1, page_size: int = 60):
        return store.list_items(
            folder_id=folder_id or None, source=source or None, file_kind=file_kind or None,
            starred=bool(starred), q=q or None, sort=sort, page=page, page_size=page_size)

    @app.get("/api/storage/folders")
    def storage_folders():
        return {"folders": store.list_folders()}

    @app.get("/api/storage/usage")
    def storage_usage():
        st = store.stats()
        quota = _plan_quota()
        used = st.get("total_bytes", 0)
        inc_gb = quota.get("included_gb")
        limit_bytes = (inc_gb * GB) if inc_gb is not None else None
        over_bytes = max(0, used - limit_bytes) if limit_bytes is not None else 0
        pct = (used / limit_bytes * 100.0) if (limit_bytes and limit_bytes > 0) else 0.0
        return {
            "stats": st,
            "used_bytes": used,
            "used_gb": round(used / GB, 3),
            "included_gb": inc_gb,
            "limit_bytes": limit_bytes,
            "over_bytes": over_bytes,
            "over_gb": round(over_bytes / GB, 3),
            "overage_per_gb": quota.get("overage_per_gb", 0),
            "overage_cost": round((over_bytes / GB) * (quota.get("overage_per_gb") or 0), 2),
            "pct": round(min(pct, 999), 1),
            "plan": quota.get("plan"),
            "unlimited": inc_gb is None,
        }

    @app.get("/api/storage/item/{item_id}")
    def storage_item(item_id: str):
        it = store.get_item(item_id)
        if not it:
            return {"ok": False, "error": "not_found"}
        return {"ok": True, "item": it}

    @app.post("/api/storage/upload")
    def storage_upload(req: UploadIn):
        """Register a DIRECT user upload — metadata only (no bytes are sent or stored)."""
        iid = store.register(
            req.name, source="upload", size_bytes=max(0, int(req.size_bytes or 0)),
            mime=req.mime or "", preview=(req.preview or "")[:1000], sync=True,
            folder_path=None, meta={"folder_id": req.folder_id or ""})
        if iid and req.folder_id:
            store.update_item(iid, folder_id=req.folder_id)
        _log("storage.uploaded", title=f"Uploaded “{req.name}”", detail="Added to storage",
             target_type="storage_item", target_id=iid, target_label=req.name,
             meta={"size_bytes": int(req.size_bytes or 0)})
        return {"ok": True, "id": iid}

    @app.post("/api/storage/folders")
    def storage_create_folder(req: FolderIn):
        fid = store.create_folder(req.name, parent_id=req.parent_id or "")
        _log("storage.folder_created", title=f"Created folder “{req.name}”",
             target_type="storage_folder", target_id=fid, target_label=req.name)
        return {"ok": bool(fid), "id": fid}

    @app.post("/api/storage/folders/{folder_id}/rename")
    def storage_rename_folder(folder_id: str, req: RenameIn):
        ok = store.rename_folder(folder_id, req.name)
        return {"ok": ok}

    @app.delete("/api/storage/folders/{folder_id}")
    def storage_delete_folder(folder_id: str):
        ok = store.delete_folder(folder_id)
        if ok:
            _log("storage.folder_deleted", title="Deleted a folder",
                 target_type="storage_folder", target_id=folder_id)
        return {"ok": ok}

    @app.post("/api/storage/item/{item_id}")
    def storage_update_item(item_id: str, req: ItemPatch):
        ok = store.update_item(item_id, name=req.name, folder_id=req.folder_id, starred=req.starred)
        return {"ok": ok, "item": store.get_item(item_id)}

    @app.delete("/api/storage/item/{item_id}")
    def storage_delete_item(item_id: str):
        it = store.get_item(item_id)
        ok = store.delete_item(item_id)
        if ok and it:
            _log("storage.deleted", title=f"Removed “{it.get('name')}”",
                 target_type="storage_item", target_id=item_id, target_label=it.get("name"))
        return {"ok": ok}
