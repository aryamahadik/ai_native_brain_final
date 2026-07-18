#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# deploy.sh — run this ON THE SERVER to ship a new version.
#
#   YOUR LOOP:  fix on MacBook → git push → ssh server → `sudo bash deploy/deploy.sh`
#
# It is CHANGE-AWARE: it pulls the new commit, sees exactly which files changed,
# and rebuilds / restarts ONLY what those files touch. So a one-line backend fix
# is a ~5-second pull+restart, while a frontend change triggers a full rebuild —
# automatically, without you having to remember which.
#
#   Backend (any *.py or requirements.txt) → pip (if reqs changed) + restart atmos-backend
#   Product app (frontend/)                → npm install + next build + restart atmos-app
#   Marketing site (vernais_website/)      → npm install + vite build   (Caddy serves dist/, no restart)
#   Admin portal (admin-portal/)           → npm install + vite build   (Caddy serves dist/, no restart)
#
# DB schema migrations run automatically when the backend restarts (ensure_*_schema on boot).
#
# Flags:  --all   force-rebuild & restart everything (use after a server change / when unsure)
#         --dry   show what WOULD run, change nothing
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

# Repo root = the parent of this script's dir (so you can clone anywhere).
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

FORCE=""; DRY=""
for a in "$@"; do
  case "$a" in
    --all) FORCE=1 ;;
    --dry) DRY=1 ;;
    *) echo "unknown flag: $a" ; exit 2 ;;
  esac
done

say()  { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
run()  { if [ -n "$DRY" ]; then echo "  [dry] $*"; else eval "$*"; fi; }

# Production URLs baked into the frontend builds at BUILD time (Vite/Next inline these, so a plain
# `npm run build` would otherwise ship the localhost defaults). Override by exporting before running.
APP_URL="${APP_URL:-https://app.vernais.com}"     # the Next product host
SITE_URL="${SITE_URL:-https://vernais.com}"       # the marketing site host

# ── 1. pull ──────────────────────────────────────────────────────────────────
say "Pulling latest from $(git rev-parse --abbrev-ref HEAD)…"
BEFORE="$(git rev-parse HEAD)"
git pull --ff-only
AFTER="$(git rev-parse HEAD)"

if [ -n "$FORCE" ]; then
  CHANGED="$(git ls-files)"
  say "Force mode (--all): treating everything as changed."
elif [ "$BEFORE" = "$AFTER" ]; then
  ok "Already up to date ($AFTER). Nothing to deploy."
  exit 0
else
  CHANGED="$(git diff --name-only "$BEFORE" "$AFTER")"
  say "Changed files ($BEFORE → $AFTER):"
  echo "$CHANGED" | sed 's/^/    /'
fi

changed() { echo "$CHANGED" | grep -qE "$1"; }

# ── 2. backend (server.py + any python + deps) ───────────────────────────────
if changed '\.py$|requirements\.txt$'; then
  say "Backend changed."
  if changed '^requirements\.txt$'; then
    say "requirements.txt changed → installing Python deps (into the venv)…"
    run "'$REPO/venv/bin/python' -m pip install -r requirements.txt"
  fi
  say "Restarting atmos-backend (runs DB migrations on boot, respawns the kg_worker)…"
  run "systemctl restart atmos-backend"
  ok "Backend deployed."
fi

# ── 3. product app — Next.js (frontend/) ─────────────────────────────────────
if changed '^frontend/'; then
  say "Product app (frontend/) changed → npm install + next build…"
  run "cd '$REPO/frontend' && npm install && NEXT_PUBLIC_API_BASE='$APP_URL' npm run build"
  run "cd '$REPO'"
  say "Restarting atmos-app…"
  run "systemctl restart atmos-app"
  ok "Product app deployed."
fi

# ── 4. marketing site — Vite static (vernais_website/) ───────────────────────
if changed '^vernais_website/'; then
  say "Marketing site (vernais_website/) changed → npm install + vite build…"
  run "cd '$REPO/vernais_website' && npm install && VITE_API_BASE='$SITE_URL' VITE_PRODUCT_URL='$APP_URL/' npm run build"
  run "cd '$REPO'"
  ok "Marketing site rebuilt (Caddy serves vernais_website/dist — no restart needed)."
fi

# ── 5. admin portal — Vite static (admin-portal/) ────────────────────────────
if changed '^admin-portal/'; then
  say "Admin portal (admin-portal/) changed → npm install + vite build…"
  run "cd '$REPO/admin-portal' && npm install && npm run build -- --base=/admin/"
  run "cd '$REPO'"
  ok "Admin portal rebuilt (Caddy serves admin-portal/dist — no restart needed)."
fi

# ── 6. Caddy (if you edited routing) ─────────────────────────────────────────
if changed '^deploy/Caddyfile$'; then
  say "Caddyfile changed → rendering + reloading Caddy…"
  run "sed 's#__REPO__#$REPO#g' '$REPO/deploy/Caddyfile' > /etc/caddy/Caddyfile && systemctl reload caddy"
  ok "Caddy reloaded."
fi

say "Done. Quick health check:"
run "systemctl --no-pager --lines=0 status atmos-backend atmos-app | grep -E 'Active:' || true"
ok "Deploy complete → $AFTER"
