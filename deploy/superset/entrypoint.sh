#!/usr/bin/env bash
# Superset bootstrap: migrate → ensure the admin → init roles → serve.
# A real script rather than an inline compose `command:` — a YAML folded scalar (>-) keeps
# MORE-INDENTED lines literal, which silently split the gunicorn invocation across shell lines
# ("bash: --timeout: command not found").
set -e

echo "[superset] running migrations…"
superset db upgrade

echo "[superset] ensuring admin user…"
superset fab create-admin \
  --username "${SUPERSET_ADMIN_USER:-admin}" \
  --firstname Atmos --lastname Admin \
  --email "${SUPERSET_ADMIN_EMAIL:-admin@atmos.local}" \
  --password "${SUPERSET_ADMIN_PASSWORD:-admin}" || true

echo "[superset] init (roles + permissions)…"
superset init

echo "[superset] starting gunicorn on :8088"
exec gunicorn \
  --bind 0.0.0.0:8088 \
  --workers "${SUPERSET_WORKERS:-4}" \
  --worker-class gthread \
  --threads 8 \
  --timeout 300 \
  --limit-request-line 0 \
  --limit-request-field_size 0 \
  "superset.app:create_app()"
