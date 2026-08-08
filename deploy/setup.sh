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

# ── 1c. Web-scraper browser stack: REAL Chrome + desktop fonts + a virtual display ──
# WHY REAL google-chrome-stable AND NOT the Playwright Chromium installed immediately above — this is
# the question this block exists to answer, so it is answered here rather than in a commit message:
#
#   1. THE SCRAPER CANNOT SEE THE PLAYWRIGHT BROWSER. ai_web_scraper._get_driver() resolves the Linux
#      binary itself with shutil.which() over (google-chrome-stable, google-chrome, chromium-browser,
#      chromium, chrome), and selenium_driverless.find_chrome_executable() searches PATH the same way.
#      Playwright installs to /opt/ms-playwright/chromium-*/chrome-linux/chrome, which is NOT on PATH
#      and matches none of those names. So before this block a deployed box could have a browser and
#      still have NO browser the scraper could launch — the scraper logs exactly that warning today.
#      (Pointing SCRAPER_CHROME_BIN at the Playwright build would "work" but see 2 and 3.)
#   2. CHROMIUM IS NOT CHROME TO AN ANTI-BOT VENDOR. Both stacks with demonstrated Cloudflare success
#      drive real Chrome. Chromium ships without the proprietary codecs (H.264/AAC) and without the
#      Widevine CDM, so its navigator.mediaCapabilities / canPlayType answers differ from every real
#      desktop Chrome — while the User-Agent we present claims to BE Chrome. That mismatch is a
#      cheaper, more reliable bot signal than any single tell.
#   3. THE PLAYWRIGHT BUILD IS A CHROMIUM SNAPSHOT AT PLAYWRIGHT'S OWN VERSION, pinned by the Python
#      package rather than by apt, so it drifts from the shipped-Chrome version our UA claims.
#
# The two browsers coexist on purpose and never overlap: Playwright's Chromium renders PDF reports
# (reports/pdf_render.py, first-party HTML, no adversary), google-chrome-stable does the scraping.
#
# FONTS ARE PART OF THE BROWSER, NOT A NICETY. A bare Ubuntu/container image ships with ~0 fonts. We
# present a desktop Chrome User-Agent, and a desktop Chrome always has Arial, Times New Roman and
# Courier New. On a font-less box every font-availability probe fails and every canvas/measureText
# width collapses to the one fallback face — so the installed-font set and the text-render metrics
# both contradict the UA. Font enumeration and canvas text metrics are two of the oldest, cheapest
# dimensions in commercial fingerprinting, which is why they are provisioned here and not left to
# chance. fonts-liberation is the load-bearing one (it is metric-compatible with Arial/Times/Courier);
# noto-core + emoji + dejavu give plausible coverage for non-Latin text and emoji so pages also
# EXTRACT correctly instead of rendering tofu. We deliberately install fonts-noto-CORE rather than the
# fonts-noto metapackage: the metapackage pulls ~1 GB of historic/CJK scripts for no fingerprint gain
# (add fonts-noto-cjk by hand if you scrape CJK sites).
#
# Set SKIP_CHROME=1 to skip deliberately (the scraper then falls back to whatever which() finds, and
# reports honestly when it finds nothing).
if [ "${SKIP_CHROME:-0}" = "1" ]; then
  echo "▸ Skipping the scraper browser stack (SKIP_CHROME=1) — browser scraping may not work."
else
  echo "▸ Installing the scraper browser stack (real Chrome + fonts + Xvfb)…"
  apt-get install -y ca-certificates curl gnupg fontconfig \
    xvfb x11-utils \
    fonts-liberation fonts-dejavu fonts-noto-core fonts-noto-color-emoji
  # Google publishes an amd64-only .deb — there is no arm64 Chrome for Linux. On any other arch fall
  # back to Chromium rather than failing the whole setup: our deterministic picker already prefers
  # google-chrome-stable and falls through to chromium, so the box stays functional (with the
  # codec/Widevine caveat in 2 above).
  DEB_ARCH="$(dpkg --print-architecture)"
  if command -v google-chrome-stable >/dev/null 2>&1; then
    echo "  google-chrome-stable already installed — skipping the apt repo."
  elif [ "$DEB_ARCH" != "amd64" ]; then
    echo "  ⚠ arch=$DEB_ARCH — Google ships no Chrome .deb for it. Installing Chromium instead."
    apt-get install -y chromium-browser || apt-get install -y chromium || \
      echo "  ⚠ No Chromium either — set SCRAPER_CHROME_BIN by hand."
  else
    # Modern signed-by keyring (apt-key is removed on Ubuntu 24.04). Idempotent: re-running rewrites
    # the same keyring + list, and apt-get install is a no-op once the package is present.
    install -d -m 0755 /etc/apt/keyrings
    curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
      | gpg --dearmor --yes -o /etc/apt/keyrings/google-chrome.gpg
    chmod a+r /etc/apt/keyrings/google-chrome.gpg
    echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
      > /etc/apt/sources.list.d/google-chrome.list
    apt-get update -y
    apt-get install -y google-chrome-stable
  fi
  fc-cache -f >/dev/null 2>&1 || true
  echo "  fonts available: $(fc-list 2>/dev/null | wc -l) faces; Arial-metric: $(fc-match Arial 2>/dev/null || echo '?')"
fi

# PIN THE BINARY rather than resolving it (requirement: a stable identity). Python randomises str
# hashing per process, so selenium_driverless's find_chrome_executable() — which iterates a SET of
# candidates — can launch Chrome one run and Chromium the next on a box that has both. That is fatal
# twice over: detection keys on fingerprint CONSISTENCY, and a block-rate measured across runs that
# silently alternated binaries measures nothing. ai_web_scraper now resolves Linux itself in a fixed
# order, and SCRAPER_CHROME_BIN short-circuits even that. Resolved HERE (setup time) and rendered into
# the unit below, so the running service never has to search.
# An EMPTY value is safe and deliberate: ai_web_scraper tests `elif os.environ.get("SCRAPER_CHROME_BIN")`,
# so "" is falsy and it degrades to the deterministic which() picker — never to a crash.
CHROME_BIN="${SCRAPER_CHROME_BIN:-}"
if [ -z "$CHROME_BIN" ]; then
  for _c in google-chrome-stable google-chrome chromium-browser chromium chrome; do
    CHROME_BIN="$(command -v "$_c" || true)"
    [ -n "$CHROME_BIN" ] && break
  done
fi
if [ -n "$CHROME_BIN" ]; then
  echo "▸ Scraper Chrome pinned: $CHROME_BIN  ($("$CHROME_BIN" --version 2>/dev/null || echo 'version unavailable'))"
else
  echo "▸ ⚠ No Chrome/Chromium found — SCRAPER_CHROME_BIN left empty (the scraper will search PATH)."
fi

# The virtual display geometry MUST match SCRAPER_WINDOW_SIZE. Chrome cannot open a 1920x1080 window
# inside a smaller X root window, and if it silently gets a smaller one then window.screen disagrees
# with the --window-size we asked for — reintroducing exactly the inconsistency the window-size fix
# removed. One number, two consumers, so it is derived rather than typed twice.
SCRAPER_WINDOW_SIZE="${SCRAPER_WINDOW_SIZE:-1920,1080}"
XVFB_W="${SCRAPER_WINDOW_SIZE%%,*}"; XVFB_H="${SCRAPER_WINDOW_SIZE##*,}"
# Validate the WHOLE shape, not just the digits. A value with no comma ("1920") splits into W=H=1920,
# which is all-digits and would sail past a digits-only guard — giving a square display AND exporting
# a malformed `--window-size=1920` that Chrome ignores, silently falling back to the 800x600 default
# this whole section exists to eliminate. The re-join test catches both "no comma" and "two commas".
_ws_ok=1
[ "$XVFB_W,$XVFB_H" = "$SCRAPER_WINDOW_SIZE" ] || _ws_ok=0        # exactly one comma
[ -n "$XVFB_W" ] && [ -n "$XVFB_H" ] || _ws_ok=0                  # both halves present
case "$XVFB_W$XVFB_H" in (*[!0-9]*) _ws_ok=0 ;; esac              # digits only
if [ "$_ws_ok" != "1" ]; then
  echo "  ⚠ SCRAPER_WINDOW_SIZE='$SCRAPER_WINDOW_SIZE' is not <width>,<height> — using 1920,1080."
  XVFB_W=1920; XVFB_H=1080; SCRAPER_WINDOW_SIZE="1920,1080"
fi

# ── 1d. Web-scraper DRIVER: Patchright (the licensed replacement for selenium-driverless) ────
# WHY THIS BLOCK EXISTS — it is a LICENCE fix before it is a technical one. requirements.txt has
# pinned selenium-driverless, whose own PyPI Summary reads "Undetected selenium without chromedriver
# usage (Non-commercial use only!)" and whose licence is CC BY-NC-SA 4.0 with an addition excluding
# any business profiting >= $7'000/month. This product is hosted, commercial and multi-tenant, so
# that dependency cannot ship. Patchright (Apache-2.0) replaces it. The switch is flag-gated on
# SCRAPER_DRIVER, so during the transition BOTH drivers must install — see deploy/README.md.
#
# WHAT PATCHRIGHT NEEDS FOR A BROWSER — determined by READING its package and EXECUTING its own CLI,
# not by guessing, because the answer decides whether this script downloads another ~170 MB:
#
#   1. ON A NORMALLY-PROVISIONED BOX IT NEEDS NO EXTRA DOWNLOAD AT ALL. Patchright resolves
#      channel="chrome" to /opt/google/chrome/chrome on Linux (verified in its own
#      driver/package/lib/server/registry/index.js) — exactly what the google-chrome-stable .deb from
#      §1c installs. scraper_patchright.py launches either SCRAPER_CHROME_BIN (pinned just above) or
#      that channel, and NEVER the bundled Chromium. Real Chrome is also what Patchright's own
#      guidance recommends over bundled Chromium for stealth, and §1c already records the independent
#      reasons Chromium is not Chrome to an anti-bot vendor (no H.264/AAC, no Widevine, version drift).
#   2. ITS BUNDLED FALLBACK IS THE BROWSER WE ALREADY INSTALLED. patchright 1.58.2 and playwright
#      1.58.0 pin the SAME chromium revision: `install --dry-run chromium` on each prints
#      `Install location: /opt/ms-playwright/chromium-1208` (Chrome for Testing 145.0.7632.6), and
#      both fetch from cdn.playwright.dev. Patchright patches the DRIVER JS, not the browser binary,
#      so the directory installed for the PDF renderer above satisfies both packages.
#
# The only real job left is therefore to SELF-HEAL VERSION DRIFT: if the two packages are ever bumped
# apart, the directory patchright expects would not exist and the fallback would fail at scrape time
# with nothing in this log. We ask patchright ITSELF where it expects the browser and install only if
# that directory is missing — a no-op in the normal case, and never a hardcoded "1208" that would rot
# on the next bump of either package.
export PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright     # same shared path as the PDF renderer in §1
if ! "$PY" -c 'import patchright' >/dev/null 2>&1; then
  # ⚠️ THIS IS NOW A LICENCE WARNING, NOT A CAPABILITY ONE. Since 2026-08-08 patchright is the
  # DEFAULT, and `_get_driver` deliberately FALLS BACK to selenium_driverless when it cannot be
  # imported — so a scraper that cannot load it does not stop, it quietly runs the CC BY-NC-SA
  # driver instead. That is the right runtime behaviour (scraping beats not scraping) and the wrong
  # thing to discover in six months, so say it here, at provisioning time, where it is cheap to fix.
  echo "▸ ⚠ patchright did NOT import from $PY. The scraper will SILENTLY FALL BACK to"
  echo "    selenium-driverless (CC BY-NC-SA, NOT licensed for this product). Fix the venv:"
  echo "    $PY -m pip install -r requirements.txt"
else
  # ⚠️ THE `|| PR_CHROMIUM_DIR=""` IS LOAD-BEARING, and its absence is a deploy-killer. This script
  # runs under `set -euo pipefail`, where a plain `VAR="$(cmd)"` takes the exit status of the command
  # substitution — so if the dry-run ever returns non-zero (a transient, a future CLI change), the
  # ENTIRE setup.sh aborts with status 1 and NO message: no frontends built, no systemd units
  # installed, no Caddy. Verified: `V="$(false | awk '{print}')"` under those flags exits the shell.
  # A driver-availability probe must never be able to fail the deployment, so it degrades to "" and
  # falls into the "could not read" branch below.
  PR_CHROMIUM_DIR="$("$PY" -m patchright install --dry-run chromium 2>/dev/null \
                       | awk '/Install location:/ {print $3; exit}')" || PR_CHROMIUM_DIR=""
  if [ -z "${PR_CHROMIUM_DIR:-}" ]; then
    echo "▸ ⚠ Could not read patchright's expected browser path — skipping the drift check."
  elif [ -d "$PR_CHROMIUM_DIR" ]; then
    echo "▸ Patchright bundled-chromium fallback already satisfied: $PR_CHROMIUM_DIR"
  elif [ "${SKIP_CHROME:-0}" = "1" ]; then
    echo "▸ ⚠ $PR_CHROMIUM_DIR missing and SKIP_CHROME=1 — left alone. Real Chrome is the primary path."
  else
    echo "▸ Patchright expects $PR_CHROMIUM_DIR (revision drift vs playwright) — installing it…"
    # --no-shell: the scraper never launches chromium-headless-shell, so do not fetch a second browser.
    # Non-fatal: real Chrome (channel="chrome") is the primary path and is already installed by §1c.
    "$PY" -m patchright install --no-shell chromium \
      || echo "  ⚠ patchright chromium install failed — real Chrome remains the primary path."
  fi
  chmod -R a+rX /opt/ms-playwright 2>/dev/null || true   # setup runs as root; the service runs as $SVC_USER
fi

# Report the driver stack IN THE SERVER'S OWN INTERPRETER. This is the CLAUDE.md §0bu remedy applied
# to the scraper: requirements.txt is the only definition of the deployable environment, and the way
# that bites is a package that exists in the developer's system python and in NO venv — verified
# there, missing here, failing months later as "the scraper stopped working". curl_cffi in particular
# has never been imported from this venv before today, so this is its first real test; printing the
# verdict now makes an incomplete environment visible at SETUP time rather than at first scrape.
echo "▸ Scraper driver stack available to the server ($PY):"
"$PY" - <<'PYDRV' || true
import importlib, importlib.metadata as md
rows = (("patchright",          "patchright",         "SCRAPER_DRIVER=patchright (Apache-2.0)"),
        ("selenium_driverless", "selenium-driverless", "SCRAPER_DRIVER=driverless (LEGACY, CC BY-NC-SA — remove after cutover)"),
        ("curl_cffi",           "curl_cffi",           "TLS/JA3-impersonation fetch tier (MIT)"))
for mod, dist, why in rows:
    try:
        ver = md.version(dist)
    except Exception:
        ver = "-"
    try:
        importlib.import_module(mod)
        print(f"     {mod:<20} {ver:<10} OK       — {why}")
    except Exception as e:
        print(f"     {mod:<20} {ver:<10} MISSING  — {why}  ({type(e).__name__})")
PYDRV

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
      -e "s#__PY__#$PY#g"     -e "s#__NPM__#$NPM#g"       \
      -e "s#__CHROME_BIN__#${CHROME_BIN:-}#g"             "$1" > "$2"
}
echo "▸ Installing systemd services…"
render "$REPO/deploy/atmos-backend.service"    /etc/systemd/system/atmos-backend.service
render "$REPO/deploy/atmos-app.service"        /etc/systemd/system/atmos-app.service
render "$REPO/deploy/atmos-transcribe.service" /etc/systemd/system/atmos-transcribe.service
# No browser found ⇒ drop the pin line entirely rather than shipping `Environment=SCRAPER_CHROME_BIN=`.
# An empty value is harmless to ai_web_scraper (falsy ⇒ it falls back to its own which() order), but a
# bare empty assignment is not worth relying on systemd to interpret — and its absence says the same
# thing more clearly to whoever reads the unit next.
if [ -z "${CHROME_BIN:-}" ]; then
  sed -i '/^Environment=SCRAPER_CHROME_BIN=$/d' /etc/systemd/system/atmos-backend.service
fi

# ── 3b. Xvfb virtual display (the headful-scraping runtime) ──────────────────
# WHY THIS EXISTS: production is Linux, so server._webscrape_headless() defaults the scraper to
# HEADLESS on every deployed box. Measured across 40,000 page visits from a datacenter IP, headless
# Chromium was soft-blocked 15.2% of the time versus 7.2% headed (arXiv 2606.14525). Xvfb is how a
# server runs the 7.2% arm: real Chrome, a real window, a real compositor — just no monitor attached.
#
# Written as a heredoc rather than a deploy/*.service template ONLY because this change is scoped to
# the files listed for it; promoting it to deploy/atmos-xvfb.service + render() is a mechanical
# follow-up and changes nothing about the unit.
#
# The unit FILE is always installed — writing an un-enabled unit to /etc/systemd/system is inert, and
# it means a later `systemctl enable --now atmos-xvfb` just works. It is only ENABLED, and DISPLAY is
# only wired into the backend, when SCRAPER_HEADFUL=1. Nothing changes for anyone who does not set it.
cat > /etc/systemd/system/atmos-xvfb.service <<XVFB
# Installed by deploy/setup.sh. Virtual X display for headful Chrome in the web scraper.
[Unit]
Description=Xvfb virtual display :99 (headful Chrome for the web scraper)
After=network.target

[Service]
Type=simple
# SAME user as atmos-backend: the display's unix socket in /tmp/.X11-unix must be connectable by the
# scrape subprocess, which the backend spawns as itself.
User=$SVC_USER
# -screen 0 ${XVFB_W}x${XVFB_H}x24 — geometry derived from SCRAPER_WINDOW_SIZE (see section 1c) so the
#   window Chrome opens fits the root window and window.screen agrees with it. Depth 24 because a real
#   desktop is 24-bit; depth 16 is both a tell and a source of colour-banding in canvas readbacks.
# -nolisten tcp — no X over the network. Ever.
# -noreset — do NOT reset the server when the last client disconnects. Chrome exits between scrapes;
#   without this the display would tear down and the next run would find no :99.
# No -auth / XAUTHORITY on purpose: the backend spawns the scraper through security.subproc_env
#   .untrusted_env(), whose system allowlist passes DISPLAY but NOT XAUTHORITY — a cookie-protected
#   display would be unreachable from the scrape subprocess. Access is therefore limited by the unix
#   socket + -nolisten tcp, i.e. local users of this single-purpose box. If you ever add xauth, you
#   must also add XAUTHORITY to _SYSTEM_KEEP in security/subproc_env.py or scraping breaks silently.
ExecStart=/usr/bin/Xvfb :99 -screen 0 ${XVFB_W}x${XVFB_H}x24 -nolisten tcp -noreset
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
XVFB

# The headful wiring lives in a systemd DROP-IN rather than in atmos-backend.service itself, because a
# drop-in is reversible: unset SCRAPER_HEADFUL, re-run setup.sh, and the box is back on the default
# headless path. Editing the base unit conditionally could not offer that.
#
# ⚠️ REVERSIBLE MEANS THE BOX, NOT JUST THIS UNIT — and it takes BOTH halves below. Deleting the
# drop-in restores the backend, but `systemctl enable atmos-xvfb` is what brings the display back at
# every boot; undoing only the first leaves a reverted box running an X server that its own
# configuration no longer explains. The else-branch after daemon-reload does the second half.
DROPIN_DIR=/etc/systemd/system/atmos-backend.service.d
# Accept the SAME spellings server.py's SCRAPER_HEADLESS parser accepts (1/true/yes, any case).
# SKIP_OCR and SKIP_CHROME test `= "1"` only and that is fine — they have no runtime counterpart.
# SCRAPER_HEADFUL does: `_webscrape_headless()` reads "1|true|yes" / "0|false|no". A box where
# `SCRAPER_HEADFUL=true` silently stayed headless would be a misconfiguration whose only symptom is
# a block rate nobody can explain, so the two parsers are kept in step.
# Named HEADFUL_ON, not HEADFUL: `HEADFUL` is already the heredoc delimiter a few lines below, and a
# variable sharing a name with a delimiter reads like a bug even though the shell keeps them apart.
case "$(printf '%s' "${SCRAPER_HEADFUL:-0}" | tr '[:upper:]' '[:lower:]')" in
  1|true|yes) HEADFUL_ON=1 ;;
  *)          HEADFUL_ON=0 ;;
esac
if [ "$HEADFUL_ON" = "1" ]; then
  if ! command -v Xvfb >/dev/null 2>&1; then
    echo "  ⚠ SCRAPER_HEADFUL=1 but Xvfb is not installed (SKIP_CHROME=1?) — headful wiring SKIPPED."
    rm -f "$DROPIN_DIR/10-headful-scraper.conf"
  else
    echo "▸ Enabling headful scraping under Xvfb :99 (SCRAPER_HEADFUL=1)…"
    mkdir -p "$DROPIN_DIR"
    cat > "$DROPIN_DIR/10-headful-scraper.conf" <<HEADFUL
# Installed by deploy/setup.sh when SCRAPER_HEADFUL=1. Delete this file (or re-run setup.sh without
# the flag) to return to the default headless scraper.
[Unit]
After=atmos-xvfb.service
Wants=atmos-xvfb.service

[Service]
# DISPLAY reaches the scrape subprocess for free: server.py builds its env with untrusted_env(), and
# DISPLAY is already in that helper's _SYSTEM_KEEP baseline. No allowlist change is needed.
Environment=DISPLAY=:99
# Read by server._webscrape_headless(), which otherwise returns True on any non-Darwin/Windows host.
# "0" makes it write headless:false into the run's args-file AND SCRAPE_HEADLESS=0 into the child env,
# which is what ai_web_scraper's __main__ actually reads.
Environment=SCRAPER_HEADLESS=0
Environment=SCRAPER_WINDOW_SIZE=$SCRAPER_WINDOW_SIZE
HEADFUL
    systemctl enable atmos-xvfb
  fi
else
  # Reversible by construction — see above.
  rm -f "$DROPIN_DIR/10-headful-scraper.conf" 2>/dev/null || true
  echo "▸ Scraper stays HEADLESS (set SCRAPER_HEADFUL=1 and re-run to use Xvfb :99)."
fi

systemctl daemon-reload
systemctl enable atmos-backend atmos-app atmos-transcribe
if [ "$HEADFUL_ON" = "1" ] && command -v Xvfb >/dev/null 2>&1; then
  systemctl restart atmos-xvfb
  # Prove the display is actually up before the backend depends on it — a failed Xvfb is otherwise
  # invisible until a scrape mysteriously produces nothing.
  #
  # ASSERT the geometry, do not merely print it. `xdpyinfo | grep dimensions` puts a number on the
  # screen and leaves the comparison to whoever is reading; a display that came up at the WRONG size
  # gives Chrome a window.screen that contradicts --window-size, which is exactly the incoherence
  # section 1c exists to remove — and it would ship unnoticed behind a line that looked like a pass.
  # ⚠️ `|| true` INSIDE the subshell: under `set -euo pipefail` a plain VAR="$(pipeline)" takes the
  # pipeline's status, so a missing/failed xdpyinfo would abort the whole script here.
  sleep 1
  if ! command -v xdpyinfo >/dev/null 2>&1; then
    echo "  ⚠ xdpyinfo not installed (x11-utils) — cannot verify :99. Install it to check the geometry."
  else
    XDPY_DIMS="$(DISPLAY=:99 xdpyinfo 2>/dev/null | sed -n 's/^  dimensions: *\([0-9]*x[0-9]*\).*/\1/p' | head -1 || true)"
    if [ "$XDPY_DIMS" = "${XVFB_W}x${XVFB_H}" ]; then
      echo "  ✓ display :99 up at $XDPY_DIMS (matches SCRAPER_WINDOW_SIZE)"
    else
      echo "  ⚠ display :99 reports '${XDPY_DIMS:-no answer}', expected ${XVFB_W}x${XVFB_H} —"
      echo "    Chrome's window.screen will disagree with --window-size. journalctl -u atmos-xvfb"
    fi
  fi
else
  # ⚠️ THE OTHER HALF OF "REVERSIBLE", and it is not the drop-in. Removing the drop-in restores the
  # BACKEND, but `systemctl enable atmos-xvfb` above is what brings the display back on every boot:
  # leave it and a reverted box runs an X server nothing uses, forever, while `systemctl status`
  # shows a service the configuration no longer explains. Reversible has to mean the box, not just
  # the unit we happened to edit. `disable --now` is a no-op when it was never enabled, so a fresh
  # install pays nothing, and it runs AFTER daemon-reload so systemd already knows the unit exists.
  systemctl disable --now atmos-xvfb >/dev/null 2>&1 || true
fi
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
echo "  Scraper browser: ${CHROME_BIN:-(none — set SCRAPER_CHROME_BIN)}"
# SCRAPER_DRIVER is read by the APP, not by this script, so report the effective value rather than
# claiming to have configured it. Default is `patchright` (Apache-2.0) since 2026-08-08; set
# SCRAPER_DRIVER=driverless in ./.env to roll back to the legacy CC BY-NC-SA driver.
echo "  Scraper driver:  ${SCRAPER_DRIVER:-patchright (default)}${SCRAPER_DRIVER:+ (from environment)}"
if [ "$HEADFUL_ON" = "1" ]; then
  echo "  Scraper mode:    HEADFUL on DISPLAY=:99 (${XVFB_W}x${XVFB_H})"
  systemctl --no-pager --lines=0 status atmos-xvfb | grep -E 'Active:' || true
else
  echo "  Scraper mode:    headless (SCRAPER_HEADFUL=1 + re-run this script to change)"
fi
echo ""
echo "  Logs:   journalctl -u atmos-backend -f     journalctl -u atmos-app -f"
echo "  Deploy: sudo bash deploy/deploy.sh"
