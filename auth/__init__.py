"""End-to-end user auth + per-workspace data isolation for Vernais V2.

This package is ADDITIVE — it owns a dedicated global database `atmos_auth`
(users · sessions · reset/email-change tokens · workspaces · memberships) and a
per-request DB-routing context, so the rest of the app can become workspace-aware
without a rewrite.

Public surface used by server.py:
  • auth.schema.ensure_auth_schema()          — idempotent bootstrap (creates the DB + types)
  • auth.routes.router                          — /api/auth/* + /api/workspaces* APIRouter
  • auth.middleware.AuthMiddleware              — resolves the session cookie → request context,
                                                   sets the active-workspace DB names, gates 401s
  • auth.context.active_db() / active_kg_db()   — the names server.py's arcade helpers read

Everything talks to ArcadeDB through brain.arcade.{query,command,script}_on(db, …) (pooled
client + retry) and a tiny server-level admin helper for CREATE/DROP DATABASE.
"""
