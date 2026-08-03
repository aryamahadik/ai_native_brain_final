#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# setup.sh — FIRST-TIME server setup. Run ONCE on a fresh box (or after big changes
# to services). It:
#   1. installs torch CPU wheel + all Python deps
#   2. builds all three frontends
#   3. renders + installs the systemd units (backend + product app) for THIS repo path
#   4. enables & starts the services
#
# Prereqs already on the box: python3.12, node 22 + npm, docker, caddy, git, and the
# repo cloned + a real ./.env present at the repo root.
#
# After this, every future ship is just:  sudo bash deploy/deploy.sh
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

SYS_PY="$(command -v python3)"
NPM="$(command -v npm)"
VENV="$REPO/venv"
PY="$VENV/bin/python"                 # the app + all subprocesses (BRAIN_PYTHON) run from here
SVC_USER="${SUDO_USER:-$(whoami)}"    # the human who ran sudo; services run as them

echo "▸ repo=$REPO  system-python=$SYS_PY  venv=$VENV  npm=$NPM  user=$SVC_USER"

if [ ! -f "$REPO/.env" ]; then
  echo "✗ No $REPO/.env found. Create it first (copy deploy/.env.production.example)."
  exit 1
fi

# ── 1. Python deps (in a venv — Ubuntu 24.04 blocks system-wide pip; PEP 668) ──
echo "▸ Installing OS build deps (hnswlib compiles from source)…"
apt-get update -y
apt-get install -y python3-venv python3-dev build-essential
echo "▸ Creating venv at $VENV…"
"$SYS_PY" -m venv "$VENV"
"$PY" -m pip install --upgrade pip wheel
echo "▸ Installing torch (CPU wheel — no CUDA on this VPS)…"
"$PY" -m pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu
echo "▸ Installing the rest of requirements.txt…"
"$PY" -m pip install -r requirements.txt
# pillow-heif comes from requirements.txt; it is what makes an iPhone .heic readable at all.
# Without it those files route to OCR, fail to open, and report 'no text found' — a lie.

# ── 1b. OCR for chat attachments (images + SCANNED PDFs) ─────────────────────
# NOTHING provisioned this before, and the consequence was a silent production-only failure: the
# chat resolves its OCR engine as `~/.ppocr-venv/bin/python` (chat_files.py, env CHAT_PPOCR_VENV),
# that path never existed on a deployed box, and every image and scanned PDF came back "the OCR
# engine is not installed on this server". Grep-proof at the time: zero references to ppocr-venv in
# any script, service file or env example.
#
# It is a SEPARATE venv on purpose — PaddlePaddle must never share an environment with the brain's
# torch (they disagree about numpy/protobuf), and a subprocess also releases the OCR model memory
# when it exits.
#
# BUILT AS THE SERVICE USER, because `~` in the service resolves to $SVC_USER's home, not root's.
# Building it as root would put it where the server cannot see it, which fails in exactly the same
# invisible way as not building it at all.
#
# SIZE, MEASURED not estimated: ~1.3 GB on disk — 928 MB of venv (paddlepaddle's wheel alone is
# 195 MB compressed) plus ~363 MB of PP-OCRv6 model weights fetched into ~/.paddlex on first use.
# That is the single largest thing this script installs, so it is worth deciding deliberately.
#
# NON-FATAL BY DESIGN (`|| true`): a box that cannot spare the disk or the download should still get
# a working deployment. EVERYTHING except images and scanned PDFs works without OCR — chat_files
# reports the absence honestly rather than blaming the file. ⚠️ SINCE 2026-08-02 THIS IS THE ONLY
# IMAGE READER: the remote vision description was retired (brain/provider.py vision_model=''), so
# declining OCR means images are UNREADABLE in chat, not merely un-transcribed. Documents are fine.
# Set SKIP_OCR=1 to skip deliberately.
if [ "${SKIP_OCR:-0}" = "1" ]; then
  echo "▸ Skipping OCR engine (SKIP_OCR=1) — images and scanned PDFs will not be readable."
else
  echo "▸ Provisioning the OCR engine (PP-OCRv6) for $SVC_USER — ~1.3 GB, non-fatal if it fails…"
  sudo -u "$SVC_USER" -H bash -c '
    set -e
    V="${CHAT_PPOCR_VENV:-$HOME/.ppocr-venv}"
    [ -x "$V/bin/python" ] || python3 -m venv "$V"
    "$V/bin/python" -m pip install --upgrade pip -q
    "$V/bin/python" -m pip install -q paddlepaddle paddleocr pypdfium2
    "$V/bin/python" -c "import paddleocr, pypdfium2; print(\"  OCR engine OK:\", \"$V\")"
  ' || echo "  ⚠ OCR engine NOT installed — images and scanned PDFs will report it honestly. Re-run later."
fi

# Report what the chat can actually read, so an incomplete environment is visible NOW rather than
# when a user attaches a spreadsheet. This is the check whose absence caused the original incident.
echo "▸ Document-extraction engines available to the server:"
"$PY" -c "import chat_files, json; s = chat_files.engine_status(); print('   ', json.dumps(s));
print('    MISSING:', chat_files.missing_engines() or 'none')" || true

# Playwright's Chromium + Ubuntu system libs — the server-side PDF report renderer
# (reports/pdf_render.py). Installed to a SHARED path (setup.sh runs as root; the service runs as
# $SVC_USER) so both can read it; the service env below points BROWSERS_PATH at the same place.
echo "▸ Installing Playwright Chromium (PDF report renderer)…"
export PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
"$PY" -m playwright install --with-deps chromium
chmod -R a+rX /opt/ms-playwright 2>/dev/null || true

# ── 2. Frontends ─────────────────────────────────────────────────────────────
# PRODUCTION URLs MUST BE SET AT BUILD TIME. Next inlines every NEXT_PUBLIC_* at build (and Vite
# every VITE_*), so a bare `npm run build` here bakes in the LOCALHOST fallbacks that lib/*.js
# declare (`process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000'`). The deployed bundle then
# points every API call — Act, Decide, Measure, chat, everything — at the VISITOR's own machine, so
# the whole app is dead in production while working perfectly in dev. deploy.sh has always passed
# these; setup.sh (the FIRST-time build, i.e. the one that produces the very first production
# bundle) did not. Same defaults as deploy.sh; override by exporting before running.
APP_URL="${APP_URL:-https://app.vernais.com}"     # the Next product host
SITE_URL="${SITE_URL:-https://vernais.com}"       # the marketing site host
echo "▸ Building product app (frontend/)…  NEXT_PUBLIC_API_BASE=$APP_URL"
( cd frontend        && npm install && NEXT_PUBLIC_API_BASE="$APP_URL" npm run build )
echo "▸ Building marketing site (vernais_website/)…"
( cd vernais_website && npm install && VITE_API_BASE="$SITE_URL" VITE_PRODUCT_URL="$APP_URL/" npm run build )
echo "▸ Building admin portal (admin-portal/)…"
( cd admin-portal    && npm install && npm run build )

# ── 3. systemd units (rendered for THIS repo path/user) ──────────────────────
render() {  # $1 template → $2 dest
  sed -e "s#__REPO__#$REPO#g" -e "s#__USER__#$SVC_USER#g" \
      -e "s#__PY__#$PY#g"     -e "s#__NPM__#$NPM#g"       "$1" > "$2"
}
echo "▸ Installing systemd services…"
render "$REPO/deploy/atmos-backend.service"    /etc/systemd/system/atmos-backend.service
render "$REPO/deploy/atmos-app.service"        /etc/systemd/system/atmos-app.service
render "$REPO/deploy/atmos-transcribe.service" /etc/systemd/system/atmos-transcribe.service
systemctl daemon-reload
systemctl enable atmos-backend atmos-app atmos-transcribe
systemctl restart atmos-backend atmos-app
# atmos-transcribe is enabled but NOT started here — it needs DEEPGRAM_API_KEY in ./.env first.
# Set the key, then:  systemctl start atmos-transcribe

# ── 4. Caddy ─────────────────────────────────────────────────────────────────
echo "▸ Installing Caddyfile (rendering __REPO__ → $REPO)…"
render "$REPO/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

echo ""
echo "✓ Setup complete. Status:"
systemctl --no-pager --lines=0 status atmos-backend atmos-app | grep -E 'Active:' || true
echo ""
echo "  Logs:   journalctl -u atmos-backend -f     journalctl -u atmos-app -f"
echo "  Deploy: sudo bash deploy/deploy.sh"
