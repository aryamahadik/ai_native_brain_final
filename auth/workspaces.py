"""Workspace lifecycle — the heart of per-workspace isolation.

create  → CREATE DATABASE ws_<slug> + ws_<slug>_kg, provision a BLANK schema clone of the global
          atmos / atmos_kg (schema only, no data, no edges), record the workspace + an owner
          membership tagged `created`. Integrations are NOT copied — they're read globally
          (auth.context routing), so a fresh workspace has the connections available but zero data.
join    → add a membership tagged `joined` (the DB already exists).
switch  → re-point the caller's session at another workspace they belong to.
delete  → owner-only; drop both workspace DBs and the membership/workspace rows.

Reuses brain/clone_db.py::clone_schema (the existing blank-schema cloner) and the ArcadeDB
server-admin helpers in auth/db.py.
"""
import os
import re

from brain import clone_db

from . import db
from . import store

GLOBAL_DB = db.GLOBAL_DB         # atmos
GLOBAL_KG_DB = db.GLOBAL_KG_DB   # atmos_kg

# Hard absolute ceiling on the number of workspaces a single account may OWN, enforced
# UNCONDITIONALLY here — independent of the billing plan check in the route, which is bypassed
# entirely when BILLING_ENABLED=0. Defense-in-depth (F091) against a create-loop that spams
# ArcadeDB CREATE DATABASE + full schema clones. Sits well above every finite plan (max 3) so it
# never blocks legitimate use; tune via env for a rare account that genuinely needs more.
MAX_OWNED_WORKSPACES = int(os.environ.get("AUTH_MAX_OWNED_WORKSPACES", "100") or "100")

# Integration CONFIG types are shared across every workspace (read from the global atmos), so the
# workspace DB keeps these blank. Listed here for documentation + the post-clone index assertion.


def slugify(name):
    s = re.sub(r"[^a-z0-9]+", "_", (name or "").strip().lower()).strip("_")
    s = re.sub(r"_+", "_", s)
    return s or "workspace"


def _unique_slug(name):
    base = slugify(name)[:40]
    slug = base
    i = 2
    while store.get_workspace_by_slug(slug) is not None:
        slug = f"{base}_{i}"
        i += 1
    return slug


def _provision_blank_dbs(db_name, kg_db_name):
    """Create both DBs (if absent) and clone the global schema into them, blank (no data)."""
    db.create_database(db_name)
    db.create_database(kg_db_name)
    # CLAUDE.md §0h hard rule: signal_clean must carry NO index (a composite one returned WRONG
    # counts). The comment here used to claim "atmos has none, so the clone is safe" — that is STALE:
    # the global atmos now carries 28 indexes on signal_clean, so the clone dutifully created all 28
    # and the guard below dropped them again, one DROP INDEX at a time. MEASURED at 33.7s — 94% of
    # the entire 35.9s provisioning cost, for work whose only outcome was to undo itself.
    # Don't create them. The end state is identical and the guard stays as a cheap assertion.
    _NO_INDEX = ("signal_clean",)
    clone_db.clone_schema(GLOBAL_DB, db_name, no_index_types=_NO_INDEX)
    clone_db.clone_schema(GLOBAL_KG_DB, kg_db_name, no_index_types=_NO_INDEX)
    _assert_no_signal_clean_index(db_name)
    _assert_no_signal_clean_index(kg_db_name)


def _assert_no_signal_clean_index(db_name):
    try:
        from brain import arcade
        idx = arcade.query_on(db_name, "SELECT FROM schema:indexes")
        bad = [r for r in idx if r.get("typeName") == "signal_clean"]
        if bad:
            print(f"[workspaces] WARNING: {db_name}.signal_clean has {len(bad)} index(es) — "
                  "dropping to honor the no-index rule.")
            for r in bad:
                name = r.get("name")
                if name:
                    try:
                        arcade.command_on(db_name, f"DROP INDEX `{name}`")
                    except Exception:
                        pass
    except Exception as e:
        print(f"[workspaces] signal_clean index check skipped: {e}")


def _count_owned_workspaces(user_id):
    """How many workspaces this account already OWNS (the DDL-provisioning unit)."""
    rows = db.aq("SELECT count(*) as c FROM workspaces WHERE owner_id = :u", {"u": user_id})
    return int((rows[0] or {}).get("c", 0)) if rows else 0


def create_workspace(user_id, name, logo=None, company_id=None):
    """Provision a brand-new, isolated, blank workspace owned by user_id."""
    name = (name or "").strip()
    if not name:
        raise ValueError("Workspace name is required.")
    # F091: hard per-account cap, enforced even when billing is disabled — a create-loop can't
    # spam CREATE DATABASE + schema clones past this ceiling. Fail CLOSED: if the owned-count
    # can't be read the query raises and the create is denied (never silently uncapped).
    if MAX_OWNED_WORKSPACES > 0 and _count_owned_workspaces(user_id) >= MAX_OWNED_WORKSPACES:
        raise ValueError("You've reached the maximum number of workspaces for this account.")
    slug = _unique_slug(name)
    db_name = f"ws_{slug}"
    kg_db_name = f"ws_{slug}_kg"
    _provision_blank_dbs(db_name, kg_db_name)
    ws = store.create_workspace_row(name, slug, user_id, db_name, kg_db_name,
                                    logo=(logo or None), company_id=company_id)
    store.add_member(user_id, ws["id"], role="owner", tag="created")
    # NO AUTO-SEED HERE. A new workspace stays empty and the user loads the sample themselves from
    # Integrations → "Add a template dataset" — one click, and it imports a prebuilt graph rather
    # than raw rows that still need a multi-minute brain run. Seeding at provisioning was a third
    # way to do the same thing, which is one too many.
    return ws


def join_workspace(user_id, invite_code=None, slug=None):
    """Join an existing workspace by invite code (preferred) or slug. Tagged `joined`."""
    ws = None
    if invite_code:
        ws = store.get_workspace_by_invite(invite_code.strip())
    if ws is None and slug:
        ws = store.get_workspace_by_slug(slugify(slug))
    if ws is None:
        raise LookupError("No workspace found for that invite code.")
    existing = store.get_membership(user_id, ws["id"])
    if existing is None:
        # the role new code-joiners get = the workspace's configured default (fallback engineer)
        default_role = (ws.get("default_role") or "engineer")
        if default_role not in ("admin", "manager", "engineer", "viewer"):
            default_role = "engineer"
        store.add_member(user_id, ws["id"], role=default_role, tag="joined")
    return ws


def switch_workspace(user_id, workspace_id, session_token):
    """Verify membership, then set the session's active workspace."""
    if store.get_membership(user_id, workspace_id) is None:
        raise PermissionError("You are not a member of that workspace.")
    # SEC-036-auth: fail CLOSED if the target workspace row can't be resolved (deleted/unreadable).
    # Never bind the session to a workspace whose DB names we can't load — that would route data to
    # the global atmos fallback. Resolve FIRST; only set the session once we have a real row.
    target = store.get_workspace_by_id(workspace_id)
    if target is None or not target.get("db_name"):
        raise LookupError("That workspace is unavailable.")
    store.set_session_workspace(session_token, workspace_id)
    return target


def _purge_global_config(workspace_id):
    """I015: delete this workspace's rows in the GLOBAL atmos config DB.

    Connections (+ their connection_streams / sync_runs / webhook_deliveries) live in the shared
    `atmos` config DB, NOT in the per-workspace DBs the delete drops — so without this they orphan:
    (a) the deleted tenant's ENCRYPTED credentials linger indefinitely (SOC2 data-retention gap), and
    (b) an enabled inbound-webhook config (which captured a kg_db string at enable time) survives with
    a still-valid path token, so DB-name reuse could re-bind that write path to a later tenant's KG.
    Strictly workspace-scoped: `workspace_id = :w` never matches legacy-global rows (workspace_id NULL),
    so shared connections are preserved. Best-effort — a config-purge hiccup must not resurrect the
    already-dropped data DBs, so failures are logged, not raised.
    """
    try:
        from brain import arcade
        rows = arcade.query_on(
            GLOBAL_DB, "SELECT id FROM connections WHERE workspace_id = :w", {"w": workspace_id}) or []
        cids = [r.get("id") for r in rows if r.get("id")]
        # child tables that carry only connection_id (sync_runs) must go by the resolved cids;
        # the others carry workspace_id too but we sweep them by both for completeness.
        for cid in cids:
            for t in ("connection_streams", "sync_runs", "webhook_deliveries"):
                try:
                    arcade.command_on(GLOBAL_DB, f"DELETE FROM {t} WHERE connection_id = :c", {"c": cid})
                except Exception:
                    pass
        # workspace_id sweep (connection_streams / webhook_deliveries / connections all carry it) —
        # catches any row whose connection linkage was lost, then removes the connections themselves.
        for t in ("connection_streams", "webhook_deliveries", "connections"):
            try:
                arcade.command_on(GLOBAL_DB, f"DELETE FROM {t} WHERE workspace_id = :w", {"w": workspace_id})
            except Exception:
                pass
    except Exception as e:
        print(f"[workspaces] global-config purge skipped for {workspace_id}: {e}")


def delete_workspace(user_id, workspace_id):
    """Owner-only: drop both DBs and remove the workspace + memberships."""
    ws = store.get_workspace_by_id(workspace_id)
    if ws is None:
        raise LookupError("Workspace not found.")
    if ws.get("owner_id") != user_id:
        raise PermissionError("Only the workspace owner can delete it.")
    # I014: fail CLOSED. Drop the data DBs FIRST and only free the slug (delete the workspaces
    # metadata row) once BOTH are provably gone. drop_database() returns False when the DB is already
    # absent and True when it dropped one — either way it is not present now; only an EXCEPTION means
    # the DB may STILL hold the tenant's data (e.g. an open kg_worker handle blocking the DROP).
    # Because slugs → deterministic DB names (ws_<slug> / _kg) and _unique_slug only checks the
    # METADATA row, deleting that row over a surviving DB would free the slug for reuse and a later
    # same-named workspace would bind to the prior tenant's live data (cross-tenant bleed). So on a
    # DROP failure we surface the error and leave the metadata row intact for a retry.
    try:
        db.drop_database(ws.get("db_name"))
        db.drop_database(ws.get("kg_db_name"))
    except Exception as e:
        print(f"[workspaces] delete ABORTED for {workspace_id}: DROP DATABASE failed: {e}")
        raise RuntimeError("Could not fully delete the workspace right now — please retry.") from e
    # Both DBs are gone → safe to release the workspace's global config + metadata.
    _purge_global_config(workspace_id)
    store.clear_workspace_from_sessions(workspace_id)
    store.delete_workspace_row(workspace_id)
    return True


def serialize(ws, membership, active_workspace_id=None, include_invite=False):
    """Shape a workspace for the frontend switcher."""
    out = {
        "id": ws.get("id"),
        "name": ws.get("name"),
        "slug": ws.get("slug"),
        "db_name": ws.get("db_name"),
        "logo": ws.get("logo"),                          # pixel-logo id (e.g. 'w17') or None
        "role": (membership or {}).get("role"),
        "tag": (membership or {}).get("tag"),          # 'created' | 'joined'
        "active": ws.get("id") == active_workspace_id,
    }
    if include_invite and (membership or {}).get("role") in ("owner", "admin"):
        out["invite_code"] = ws.get("invite_code")
    return out
