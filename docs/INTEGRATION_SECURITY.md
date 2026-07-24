# Integration layer — security & tenant-isolation controls (SOC 2)

Scope: how integration **connections** (credentials, stream selections, sync runs, webhooks) are
stored, isolated per tenant, access-controlled, and encrypted. Synced **data** isolation (the KG)
is covered separately (physically separate `ws_<slug>_kg` databases).

## Tenancy model

- **Synced data** → physically isolated per workspace (`ws_<slug>_kg`, one database per tenant).
- **Connection config** → one shared `connections` table (global `atmos`), isolated by a
  `workspace_id` column. Isolation is enforced **in SQL** (see below), never by post-fetch filtering.
- **Catalog** (the 18-tool definitions: `integrations`, `integration_streams`) → intentionally global
  shared reference data; contains no tenant secrets.

## Tenant isolation — the enforcement point (`ingest/scope.py`)

Every read of `connections` goes through **`ingest.scope`**, the single sanctioned reader. It:
1. Puts the workspace filter **in the SQL WHERE** (`workspace_id = :wid`, plus an owner-private
   clause) — the database enforces isolation (row-level-security principle), not application logic.
2. **Fails closed**: an unscoped request is allowed only in a genuine single-tenant install (0–1
   workspaces). With ≥2 workspaces, an unscoped read returns nothing — it never picks "the first
   tenant". A single-operator deployment may set `INGEST_DEFAULT_WORKSPACE=<id>` for a deterministic,
   operator-chosen default (not a guess); a true multi-tenant deployment omits it and requires login.
3. Is deterministic: the owner's own private row wins, else the newest-updated shared row (no
   duplicate-row ambiguity).

Callers wired to it: `api_routes._connection_for` + catalog status, `engine._resolve_connection`
(credential load), `purge._resolve_connection_id`, `act/github_dev._scoped_github_connection`.

**Regression test:** `python3 -m ingest.test_scope` proves the filter is in the SQL, unscoped
multi-tenant fails closed, and a live cross-tenant read returns nothing. Run it in CI.

## Credential encryption at rest (`security/secretbox.py`)

- Secrets in `connections.auth_config` (and webhook token/secret) are **AES-256-GCM** encrypted at
  rest — wire format `sb1:base64url(nonce||ciphertext+tag)`. Non-secret config keys (prefixed `_`)
  stay clear by design.
- Key: `ATMOS_SECRET_KEY` (env, 32 bytes, production) → `.atmos_secret_key` file 0600 (dev only).
  **Fails closed in production** — refuses to store plaintext when no key is present.
- Secrets are **never echoed** in API responses (masked `********`; endpoints return `has_credentials`
  only). Decryption happens only for in-request use (live fetch / test), never persisted back.
- **Credential-access audit:** each decrypt-for-use emits an `integration.credential_used` activity
  event (`engine._audit_credential_use`), scoped to the connection's workspace.

## Access control

- Mutating ops (connect / test / sync / disconnect / purge / settings / selections / webhook) require
  the **elevated `integrations.manage`** permission — a default member or viewer cannot touch
  integrations. Each is rate-limited and activity-logged.
- The webhook receiver is unauth-but-token-gated: unguessable path token (`hmac.compare_digest`) +
  optional HMAC signature (required when a signing secret is set) + body/event caps + per-IP rate
  limit; it writes only to the connection's captured workspace DB, failing closed if absent.
- SSRF defenses on `base_url` overrides and every live fetch (IP-pinned transport, net_guard).

## Key rotation (procedure)

The `sb1:` prefix is a version marker, so rotation is supported:
1. Generate a new 32-byte key; keep the OLD key available.
2. Re-encrypt every `connections.auth_config` + webhook secret: decrypt with the OLD key, encrypt with
   the NEW key, update the row — across global `atmos` and every `ws_<slug>` DB. (A re-wrap script can
   iterate the connection rows using `secretbox` with each key.)
3. Swap `ATMOS_SECRET_KEY` to the new value and restart.
- Custody: store `ATMOS_SECRET_KEY` in an external secrets manager / KMS, off the data volume; back it
  up (losing it makes stored secrets unreadable). Document the rotation cadence.

## Known residual items (defense-in-depth, not blockers)

- **Physical per-tenant connection DBs** — the strongest form (connections moved into each
  `ws_<slug>` DB like the KG data). Current model is SQL-enforced + fail-closed + tested, which is the
  standard SOC 2 control; the physical move is an available future hardening (it needs background
  sync/legacy-claim context propagation work).
- **Automated key-rotation tooling** (the re-wrap script) and external-KMS custody — procedure above.
- No ArcadeDB unique index on `(workspace_id, integration_slug)` (project constraint) → duplicate rows
  are prevented app-side (dedup + newest-wins selection); a periodic reconcile is advisable.
