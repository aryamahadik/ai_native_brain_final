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
#   Marketing site (vernais_website/)      → npm ci + vite build        (Caddy serves dist/, no restart)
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
# WHAT "CHANGED" IS MEASURED FROM: the last commit that DEPLOYED SUCCESSFULLY, not the commit this
# machine happened to be sitting on. Those differ the moment a deploy fails part-way — and when they
# did, work was silently lost: a run pulled a Caddyfile change, aborted at the marketing build, and
# the NEXT run diffed from the already-pulled commit, so the Caddyfile was no longer "changed" and
# Caddy was never reloaded. The site sat half-deployed with a green deploy log and no way to notice.
# `set -euo pipefail` means the stamp below is only written when every step succeeded, so a failed
# deploy re-runs its steps next time instead of skipping them for good.
STATE_FILE="${DEPLOY_STATE:-/var/lib/atmos-deploy/last-deployed}"
mkdir -p "$(dirname "$STATE_FILE")"

say "Pulling latest from $(git rev-parse --abbrev-ref HEAD)…"
BEFORE="$(git rev-parse HEAD)"
LAST_OK="$(cat "$STATE_FILE" 2>/dev/null || true)"
# Fall back to the pre-pull HEAD when there is no stamp yet (first run after this change) or it names
# a commit this clone does not have (a rebase, a fresh clone) — i.e. exactly the old behaviour.
if [ -n "$LAST_OK" ] && git cat-file -e "${LAST_OK}^{commit}" 2>/dev/null; then
  BASE="$LAST_OK"
  [ "$BASE" = "$BEFORE" ] || say "Last successful deploy was $BASE — including everything since."
else
  BASE="$BEFORE"
fi

git pull --ff-only
AFTER="$(git rev-parse HEAD)"

if [ -n "$FORCE" ]; then
  CHANGED="$(git ls-files)"
  say "Force mode (--all): treating everything as changed."
elif [ "$BASE" = "$AFTER" ]; then
  # DON'T exit here. dist/ and .next/ are gitignored (they never come down with a pull), so a
  # frontend whose build output is MISSING must still be built even when the commit didn't move —
  # e.g. a component added after the last `setup.sh`, or a server sitting on the latest commit with
  # no admin-portal/dist yet. The build-if-missing checks below handle exactly that.
  CHANGED=""
  ok "Already up to date ($AFTER) — will still (re)build any MISSING frontend build output."
else
  CHANGED="$(git diff --name-only "$BASE" "$AFTER")"
  say "Changed files ($BASE → $AFTER):"
  echo "$CHANGED" | sed 's/^/    /'
fi

changed() { echo "$CHANGED" | grep -qE "$1"; }
# A frontend needs a (re)build when its SOURCE changed OR its build OUTPUT is absent/empty. The
# second half is the fix for "the admin portal 404s in production": dist/.next are gitignored, so a
# purely change-gated build silently skips a component whose dist was never built on this box.
#   $1 = source-path regex (for `changed`)   ·   $2 = build-output dir to test
needs_build() { changed "$1" || [ ! -d "$2" ] || [ -z "$(ls -A "$2" 2>/dev/null)" ]; }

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
# Builds run in a SUBSHELL ( … ) so the cwd never leaks into later steps (the old `cd back`
# was fragile — a failed build under `set -e` left the shell in the wrong dir).
# STAGE → SWAP → CARRY THE OLD CHUNKS FORWARD. `next build` used to write straight over `.next/`
# while `next start` was STILL SERVING IT, and Next content-hashes every chunk under a fresh random
# BUILD_ID. So for the whole build window — and for every browser tab already open across a deploy —
# `/_next/static/...` requests 404'd, lazy import()s threw ChunkLoadError, and (with no error
# boundary) the user got Next's opaque "Application error: a client-side exception has occurred".
#   · build into .next-build so the live process keeps serving a COMPLETE tree throughout;
#   · swap in one mv, then restart;
#   · copy the PREVIOUS build's static assets alongside the new ones (`cp -rn` — never clobber a
#     new file). Filenames are content-hashed and BUILD_ID dirs are distinct, so the two sets
#     coexist and an already-open tab can still fetch the chunk it was compiled against.
if needs_build '^frontend/' "$REPO/frontend/.next"; then
  say "Product app (frontend/) → npm install + next build (staged)…"
  run "rm -rf '$REPO/frontend/.next-build'"
  # Carry the previous build's CACHE into the staging dir. Without this, building into a freshly
  # removed directory means Next finds no `cache/` and every production build is a COLD build —
  # a big, avoidable regression in deploy time that the staging change would otherwise introduce.
  run "mkdir -p '$REPO/frontend/.next-build' && [ -d '$REPO/frontend/.next/cache' ] && cp -a '$REPO/frontend/.next/cache' '$REPO/frontend/.next-build/cache' || true"
  # PRICING_VISIBLE hides every price IN THE APP while everything is free to try (the marketing
  # site does the same thing in its own markup). Compile-time, so it lands on the next build.
  run "( cd '$REPO/frontend' && npm install && NEXT_PUBLIC_API_BASE='$APP_URL' NEXT_PUBLIC_PRICING_VISIBLE='${PRICING_VISIBLE:-0}' NEXT_DIST_DIR='.next-build' npm run build )"
  say "Swapping in the new build (keeping the previous build's chunks for open tabs)…"
  run "rm -rf '$REPO/frontend/.next-old'"
  run "[ -d '$REPO/frontend/.next' ] && mv '$REPO/frontend/.next' '$REPO/frontend/.next-old' || true"
  run "mv '$REPO/frontend/.next-build' '$REPO/frontend/.next'"
  run "[ -d '$REPO/frontend/.next-old/static' ] && cp -rn '$REPO/frontend/.next-old/static/.' '$REPO/frontend/.next/static/' || true"
  say "Restarting atmos-app…"
  run "systemctl restart atmos-app"
  ok "Product app deployed."
fi

# ── 4. marketing site — Vite static (vernais_website/) ───────────────────────
if needs_build '^vernais_website/' "$REPO/vernais_website/dist"; then
  # `npm ci`, NOT `npm install`. On this box `npm install` REWRITES package-lock.json (npm resolves
  # optional platform packages differently to the machine the lock was generated on), so the working
  # tree ends up dirty and the NEXT deploy aborts on `git pull` with "local changes would be
  # overwritten" — which is exactly what happened. `npm ci` installs strictly from the lock, never
  # writes to it, and fails loudly if the lock and package.json have drifted apart. It is the correct
  # command for a deploy: reproducible by definition.
  say "Marketing site (vernais_website/) → npm ci + vite build…"
  # PRICES: the marketing page publishes "Coming soon" in place of every figure. That lives in the
  # markup itself (src/pages/pricing/pricing.markup.html), not behind a build flag, so there is
  # nothing to remember to export here. Revert that file to publish the real prices again.
  run "( cd '$REPO/vernais_website' && npm ci && VITE_API_BASE='$SITE_URL' VITE_PRODUCT_URL='$APP_URL/' npm run build )"
  ok "Marketing site rebuilt (Caddy serves vernais_website/dist — no restart needed)."
fi

# ── 5. admin portal — Vite static (admin-portal/) ────────────────────────────
# base '/admin/' is set inside admin-portal/vite.config.js (base: build ? '/admin/' : '/'), so a
# plain `npm run build` produces the correct asset paths — same command setup.sh uses (kept identical
# so a build can't pass in one script and fail in the other).
if needs_build '^admin-portal/' "$REPO/admin-portal/dist"; then
  say "Admin portal (admin-portal/) → npm install + vite build…"
  run "( cd '$REPO/admin-portal' && npm install && npm run build )"
  ok "Admin portal rebuilt (Caddy serves admin-portal/dist — no restart needed)."
fi

# ── 6. Caddy (if you edited routing) ─────────────────────────────────────────
if changed '^deploy/Caddyfile$'; then
  say "Caddyfile changed → rendering + validating + reloading Caddy…"
  # VALIDATE BEFORE INSTALLING. This used to render straight over /etc/caddy/Caddyfile and then
  # reload: a bad config left the reload failing (site stays up on the old one, fine) but the BROKEN
  # file sitting on disk — so the next restart or reboot would refuse to start Caddy and take every
  # site down, hours later and with no obvious cause. Render to a temp file, validate, and only then
  # install. `caddy validate` also catches a directive the installed Caddy is too old to know.
  run "sed 's#__REPO__#$REPO#g' '$REPO/deploy/Caddyfile' > /tmp/Caddyfile.new \
    && caddy validate --config /tmp/Caddyfile.new --adapter caddyfile \
    && install -m 0644 /tmp/Caddyfile.new /etc/caddy/Caddyfile \
    && systemctl reload caddy"
  ok "Caddy reloaded."
fi

# Only reached when every step above succeeded (`set -e`). This is what makes a FAILED deploy re-run
# its work next time rather than lose it.
run "printf '%s' '$AFTER' > '$STATE_FILE'"

say "Done. Quick health check:"
run "systemctl --no-pager --lines=0 status atmos-backend atmos-app | grep -E 'Active:' || true"
ok "Deploy complete → $AFTER"
