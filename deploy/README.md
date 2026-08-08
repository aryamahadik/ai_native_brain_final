# Deploy — the standardized workflow

Your loop is a **git pull loop**: fix on your MacBook → `git push` → SSH the server → run
**one script**. The script is *change-aware*, so it only rebuilds/restarts what your commit
actually touched.

```
┌── MacBook ──┐        ┌── GitHub ──┐        ┌──────── Contabo VPS ────────┐
│  edit code  │ push → │  main      │ pull → │  sudo bash deploy/deploy.sh │
└─────────────┘        └────────────┘        └─────────────────────────────┘
```

## Why this is the best fit (vs. the alternatives)

- **Not Docker-for-everything** — the backend loads a ~1GB torch model into memory and
  spawns the KG worker; running it as a plain **systemd** service is simpler, faster to
  restart, and easier to read logs from than containerizing it. Only ArcadeDB + SearXNG
  (true infra) run in Docker.
- **Not a CI/CD pipeline (yet)** — for a single VPS, a git pull + one script is less to
  break and gives you a direct `journalctl` when something's wrong. You can graduate to a
  GitHub Action that SSHes in and runs this same script later, unchanged.
- **Change-aware** — a one-line backend fix is a ~5s pull+restart; a frontend change
  triggers its build. You never have to remember which.

## The four processes

| what | how it runs | port | rebuild on deploy |
|---|---|---|---|
| Backend `server.py` (FastAPI + brain + kg_worker) | systemd `atmos-backend` | 127.0.0.1:8000 | any `.py` / `requirements.txt` |
| Product app `frontend/` (Next.js) | systemd `atmos-app` | 127.0.0.1:3000 | `frontend/**` |
| Marketing site `vernais_website/` (Vite) | static `dist/`, served by Caddy | — | `vernais_website/**` |
| Admin portal `admin-portal/` (Vite) | static `dist/`, served by Caddy | — | `admin-portal/**` |

ArcadeDB (2480) + SearXNG (8080) run via `docker compose`. Caddy fronts everything with
auto-HTTPS. **DB schema migrations run automatically** when the backend restarts.

## Before you start — two prerequisites

1. **The server must be able to pull from GitHub.** If the repo is private, add a deploy
   key (`ssh-keygen -t ed25519` on the server → add the `.pub` to GitHub → Settings → Deploy
   keys), or clone over HTTPS with a Personal Access Token. The whole loop is `git pull`, so
   this has to work first.
2. **EmbeddingGemma is a gated model.** On first boot the backend downloads
   `google/embeddinggemma-300m` from HuggingFace, which requires accepting its license. Either:
   - `pip install -U huggingface_hub && huggingface-cli login` with a token from an account
     that accepted the Gemma license (or put `HF_TOKEN=...` in `.env`), **or**
   - copy the already-downloaded cache from your Mac:
     `scp -r ~/.cache/huggingface/hub/models--google--embeddinggemma-300m root@SERVER:~/.cache/huggingface/hub/`

## First-time setup (once)

```bash
# on the server, as a user with sudo:
git clone <your repo>  /opt/atmos        # any path works; scripts auto-detect it
cd /opt/atmos
cp deploy/.env.production.example .env    # then edit .env — fill every CHANGE_ME
nano .env
# ⚠️ ARCADEDB_PASSWORD in .env MUST equal the CHANGE_ME in deploy/docker-compose.yml

cd deploy && docker compose up -d && cd ..  # start ArcadeDB + SearXNG (do this BEFORE setup)
sudo bash deploy/setup.sh                    # venv + torch(CPU) + deps + build all 3 frontends
                                             # + install & start systemd services + Caddy
```

`setup.sh` creates a Python **venv** at `./venv` (Ubuntu 24.04 blocks system-wide pip), and
renders the systemd units + Caddyfile for your actual clone path — clone wherever you like.
A fresh server starts with an **empty** database; you populate it by signing up, connecting
integrations, and running the brain (your local dev data does not come along automatically).

## Every deploy after that

```bash
# on your Mac:
git add -A && git commit -m "fix: ..." && git push

# on the server:
cd /opt/atmos && sudo bash deploy/deploy.sh
```

Useful flags: `--all` (force-rebuild everything), `--dry` (preview, change nothing).

## Web-scraper environment

The scraper drives a **real `google-chrome-stable`**, installed by `setup.sh` (§1c) from Google's apt
repo — *not* the Playwright Chromium in `/opt/ms-playwright`, which is not on `PATH` and which the
scraper's binary resolver cannot see. `setup.sh` also installs **Xvfb** and a desktop **font set**
(`fonts-liberation`, `fonts-dejavu`, `fonts-noto-core`, `fonts-noto-color-emoji`): we present a
desktop Chrome User-Agent, and a font-less box contradicts it in both the font list and every
canvas/`measureText` result.

### Browser driver — and why `selenium-driverless` is being removed

**This is a licensing decision, not a preference.** `selenium-driverless==1.9.4` is pinned in
`requirements.txt`, and its own PyPI Summary reads, verbatim:

> Undetected selenium without chromedriver usage (**Non-commercial use only!**)

Its `dist-info` carries `Classifier: License :: Free for non-commercial use`, and the licence is
**CC BY-NC-SA 4.0** with a custom addition to Section 1(k), quoted verbatim from the installed
`LICENSE.md`:

> A business, project or public agreement with a commercial intent of any kind which profits more
> than, or equal to 7'000 US-Dollar per month, or any monetary equivalent to that, is not subject to
> this definition of NonCommercial.

…immediately followed by *"If you wish to use this project commercially, you can contact the Author
for a custom License. This usually includes a fee of around 5-6% based on your current profit."*

Vernais is a **hosted, commercial, multi-tenant** product, so:

- the **NonCommercial** term disqualifies it outright, and
- the **ShareAlike** term is an *independent* second problem — SA asks that derivative works be
  licensed alike, which does not fit a proprietary codebase.

Its last release was **2024-10-22**, so it is also unmaintained.

**The replacement is [Patchright](https://pypi.org/project/patchright/) `1.58.2` (Apache-2.0)** — a
Playwright fork that patches the `Runtime.enable` / `Console.enable` CDP leaks and the automation
launch flags at *framework* level. Note that Patchright fixes the **CDP leaks only**: out of the box
it still reports `HeadlessChrome` in `navigator.userAgent` while its client-hint brands say
`Google Chrome`, and `window.screen` is 800×600. That UA/hints mismatch is a *worse* signal than
patching neither, so the identity work — `SCRAPER_UA_CLEAN`, `SCRAPER_WINDOW_SIZE`,
`SCRAPER_TIMEZONE`, `SCRAPER_LOCALE` — stays ours and is applied on the Patchright path too.

**Patchright needs no extra browser download on a box this script has set up.** Both claims below
were established by reading Patchright's package and running its own CLI, not from documentation:

- It resolves `channel="chrome"` to `/opt/google/chrome/chrome` on Linux
  (`patchright/driver/package/lib/server/registry/index.js`) — exactly what the
  `google-chrome-stable` .deb from §1c installs. The scraper launches either `SCRAPER_CHROME_BIN`
  or that channel and **never** the bundled Chromium; real Chrome is also what Patchright's own
  guidance recommends for stealth.
- Its bundled fallback is the browser we already have: `patchright install --dry-run chromium` and
  the `playwright` equivalent both print `Install location: /opt/ms-playwright/chromium-1208`
  (Chrome for Testing 145.0.7632.6), from the same `cdn.playwright.dev`. Patchright patches the
  driver JS, not the browser binary. `setup.sh` §1d therefore only **self-heals version drift** — it
  asks Patchright where it expects the browser and installs only if that directory is missing.

**Migration — CUT OVER 2026-08-08.** `SCRAPER_DRIVER` now defaults to **`patchright`**, so a deploy
that picks up this change scrapes on the Apache-2.0 driver with no `.env` edit. Both drivers are
still installed, because the rollback target has to keep working.

The default moved only after the two were measured against each other on identical pages,
**interleaved** (a sequential block confounds with machine-load drift):

| | driverless | patchright |
|---|---|---|
| 16 fixtures × 5 rounds — DOM id sets, `structured_items()`, raw `page_source` | \- | **identical, byte for byte** |
| UA / client-hint brands / `window.screen` after `_apply_identity` | \- | **identical** |
| launch | 0.355s | 0.638s (+0.283s, once per browser) |
| per page (navigate + read) | 48.7ms | **38.1ms** (−10.6ms; faster on 79/80 paired pages) |
| teardown | 0.094s | 0.057s |
| full gate suite | green | green |

Patchright pays its launch cost once and repays it after ~27 pages. Out of the box it still reports
`HeadlessChrome` in the UA while its client hints say Google Chrome — the exact mismatch that is a
*worse* signal than patching neither — and `_apply_identity` is what fixes it, on this path exactly
as on the old one.

```bash
# roll a box back (./.env, then restart the backend):
SCRAPER_DRIVER=driverless
```

**The licence exposure is NOT closed yet.** Defaulting away from a package is not the same as not
distributing it: `selenium-driverless` is still pinned in `requirements.txt` and still imported at
module scope by `ai_web_scraper` (which `sys.exit(1)`s without it), so it still ships. Closing it is
a separate change — make that import lazy, behind the `driverless` branch of `_get_driver`, then
delete the pin.

> ⚠️ **The stealth-rescue contract must survive the switch.** `webtool/search.py` reaches into the
> scraper *by name* — `_reset_driver()`, `_get_driver()`, then `await d.get(url, timeout=…)` and
> `await d.page_source` — from a different thread and a different event loop, to read bot-walled
> pages for the **web-search** lane (not the scraper). That path is how §0br reads Trustpilot and
> BBB at all. If those four names or their signatures change, web search silently loses that
> ability, with no error anywhere.

**Headless vs headful — the runtime is installed, the switch is deliberately OFF.** Production is
Linux, so the scraper defaults to **headless**. The number usually cited for turning that around is
**published, not ours**: over 40,000 page visits from a datacenter IP, headless Chromium was
soft-blocked **15.2%** of the time versus **7.2%** headed (arXiv 2606.14525, against a 2024-era
headless Chromium with no identity work).

Before acting on it, note what has changed on our side since: **Patchright** closes the
`Runtime.enable`/`Console.enable` CDP leaks, **`_apply_identity`** aligns UA + client hints +
timezone + locale on both drivers, and the **P6 clearance economy** passes a challenge *once* per
domain and then serves the rest of that domain over `curl_cffi` — so on a cleared domain the browser
is not what fetches most pages at all, and a per-page block-rate delta applies to far fewer pages
than it used to.

<a id="headful-ab"></a>
**What an interleaved local A/B did and did not settle** (macOS, real Chrome 151, Patchright, the
`tools/fixtures/scraper` corpus over `file://`, 5 rounds ABBA-interleaved so machine-load drift
cancels, load average 2.4–2.9):

| | headless | headful | delta |
|---|---:|---:|---|
| Extracted items — 7 fixtures × 5 rounds | 10/12/10/10/10/8/25 | identical | **no difference** |
| Structured (JSON-LD / `__NEXT_DATA__`) items | 12 / 10 | 12 / 10 | **no difference** |
| Browser launch, median | 661 ms | 719 ms | +58 ms (+9%) |
| 7-page walk, median | 285 ms | 292 ms | +7 ms (noise; headful won 1/5 paired rounds) |
| Chrome RSS, whole tree, 1 tab | 837 MB | 848 MB | **+11 MB** |
| Chrome RSS, 4 tabs | 1189 MB | 1211 MB | **+21 MB** |
| Marginal MB per extra tab | +117.5 | +121.0 | **+3.5 MB/tab** |
| Renderer processes | 11 | 11 | same |

Identity after `_apply_identity` was **byte-identical on every property except display geometry** —
same UA, same `userAgentData.brands`, same `navigator.webdriver` (`false`), same platform, languages,
timezone, plugin count, `hardwareConcurrency`, `deviceMemory`, `window.chrome`, and the same real
WebGL renderer (no SwiftShader fallback in either arm).

The one real difference is worth knowing. Headless takes the synthetic
`Emulation.setDeviceMetricsOverride` and reports
`screen == avail == outer == inner == 1920×1080` — **a browser with zero chrome exactly filling the
screen, which no real desktop ever is**; `innerHeight === screen.height` is a cheap, well-known
heuristic. Headful takes the real display and nests properly (`screen 956 > avail/outer 918 > inner
775`). Under Xvfb the headful arm would give `inner < outer == screen` — a maximised window, which is
ordinary. So headful's actual contribution here is **geometric coherence**, not any of the classic
tells, all of which are already closed in both arms.

⚠️ **What this cannot show.** Block rate is a property of real anti-bot vendors on real sites;
loopback fixtures cannot measure it, and none of the timings above may be read as a proxy for it. The
memory figures are macOS with a real GPU and compositor — **under Xvfb the display server is an extra
process holding its own framebuffer (≈30–60 MB RSS plus ~6 MB for 1920×1080×24), which is additive
and is not in the table.** Deciding this properly needs a real-site A/B with a block-rate counter
(see "Measuring it for real" below).

To run the headed arm on a server with no monitor:

```bash
sudo SCRAPER_HEADFUL=1 bash deploy/setup.sh     # 1, true or yes — same spellings as SCRAPER_HEADLESS
```

That installs and enables `atmos-xvfb.service` (a persistent `:99` virtual display at the same
geometry as `SCRAPER_WINDOW_SIZE`, **asserted** against `xdpyinfo` rather than printed for a human to
check) and writes a systemd **drop-in** at
`/etc/systemd/system/atmos-backend.service.d/10-headful-scraper.conf` carrying `DISPLAY=:99` and
`SCRAPER_HEADLESS=0`.

Re-running `setup.sh` **without** the flag deletes the drop-in **and runs
`systemctl disable --now atmos-xvfb`**. Both halves matter: the drop-in is what the backend reads, but
the `enable` is what brings the display back on every boot — reverting only the drop-in would leave a
box running an X server that its own configuration no longer explains.

**Measuring it for real.** The only thing that settles this is a live A/B, and it needs a counter
that does not exist yet: label each page fetch with the arm and record `403 / 429 / 503`, a Cloudflare
interstitial (`looks_challenged`, already in `scraper_clearance`), and a `bypass_and_extract` fallback
as *blocked*. Run **the same seed list on both arms, interleaved**, from the same egress IP, and hold
`SCRAPER_CLEARANCE` constant — P6 makes a challenge a once-per-domain event, so a per-**page** rate
would flatter whichever arm happened to warm more domains. Flip the default only if the measured gap
is worth an extra always-on service.

> `deploy.sh` never re-renders systemd units. After changing any of these, re-run `setup.sh`.

| var | default | what it does |
|---|---|---|
| `SCRAPER_DRIVER` | `patchright` | Which browser driver the scraper uses: `patchright` (**Apache-2.0**, the default since 2026-08-08) or `driverless` (legacy `selenium-driverless`, **CC BY-NC-SA — non-commercial only**, unmaintained since 2024-10-22, kept reachable as the **rollback target**). The default moved only after an interleaved A/B measured identical extraction and identical post-`_apply_identity` identity on both (see Migration above). Set `driverless` in `./.env` and restart the backend to roll back. Needs no extra browser — it drives the same real `google-chrome-stable` (see above). |
| `SCRAPER_HEADFUL` | `0` | **`setup.sh` flag only** (not read by the app). `1`/`true`/`yes` → install + enable Xvfb `:99` and write the headful drop-in; anything else → delete the drop-in and `disable --now` the display. It accepts the same spellings as `SCRAPER_HEADLESS` on purpose: a box where `SCRAPER_HEADFUL=true` silently stayed headless would show up only as an unexplained block rate. See [the A/B](#headful-ab) before enabling. |
| `SKIP_CHROME` | `0` | **`setup.sh` flag only.** `1` → skip Chrome + fonts + Xvfb entirely (same opt-out shape as `SKIP_OCR`). |
| `SCRAPER_HEADLESS` | unset | Forces the mode. `1` headless, `0` headful. Unset ⇒ headless on Linux, visible on macOS/Windows. Set to `0` by the drop-in. |
| `SCRAPER_CHROME_BIN` | *(pinned by `setup.sh`)* | Absolute path to the Chrome binary. Pinned so the launch is deterministic — `find_chrome_executable()` iterates a set, and Python randomises `str` hashing per process, so a box with both Chrome and Chromium can launch a different one each run. Empty ⇒ fall back to the built-in `which()` order. |
| `SCRAPER_WINDOW_SIZE` | `1920,1080` | Chrome `--window-size`, applied in **both** modes. Headless Chrome's 800×600 default is implausible for a desktop *and* renders responsive pages differently, so this is a data-quality knob as much as a stealth one. The Xvfb screen is derived from it. |
| `SCRAPER_TIMEZONE` | *(unset)* | CDP `Emulation.setTimezoneOverride`, e.g. `America/New_York`. **Must match the exit IP's country** — a mismatch is worse than leaving it unset. |
| `SCRAPER_LOCALE` | `en-US` | CDP `Emulation.setLocaleOverride`. |
| `SCRAPER_ACCEPT_LANGUAGE` | `en-US,en;q=0.9` | `Accept-Language`, sent with the UA override so the header and the locale agree. |
| `SCRAPER_UA_CLEAN` | `1` (on) | Strip the `HeadlessChrome` token from the User-Agent and set `userAgentMetadata` brands to match. Needed because selenium_driverless replays a cached headful UA from a machine-local file that a freshly provisioned server does not have — so without this its **first** scrapes leak `HeadlessChrome`. |
| `SCRAPER_DISABLE_GPU` | `0` (off) | `--disable-gpu` forces SwiftShader, whose `WEBGL_debug_renderer_info` string is a known headless tell. Off by default; only turn it on to debug a GPU crash loop. |
| `SCRAPER_MAX_RUN_USD` | `0` (no cap) | Hard ceiling on one run's LLM spend (query variations, extraction, URL filtering, …). `0` disables the cap; the per-run ledger is reported either way. |
| `SCRAPER_EGRESS_PROXY` / `SCRAPER_CHROME_PIN_DNS` | *(unset)* | ⚠️ **One of these is REQUIRED in production.** `_ssrf_pin()` fails closed — with `ATMOS_ENV=production` and neither set, every browser navigation is refused outright as an unmitigated DNS-rebinding vector. |

All of the above reach the scrape subprocess automatically: `server.py` builds its environment with
`security.subproc_env.untrusted_env(...)`, which allows the whole `SCRAPER_` prefix, and `DISPLAY` is
already in that helper's system baseline. **`XAUTHORITY` is not** — which is why `atmos-xvfb.service`
runs without an auth cookie (`-nolisten tcp` + unix-socket-only access). If you ever add `xauth`, you
must add `XAUTHORITY` to `_SYSTEM_KEEP` in `security/subproc_env.py` or scraping breaks silently.

```bash
systemctl status atmos-xvfb                      # is the display up?
DISPLAY=:99 xdpyinfo | grep dimensions           # is it the right size?
google-chrome-stable --version                   # which browser will launch?
fc-list | wc -l                                  # fonts present (a bare image has ~0)
```

## Watching / debugging

```bash
journalctl -u atmos-backend -f          # backend logs (live)
journalctl -u atmos-app -f              # Next.js logs
systemctl status atmos-backend atmos-app
docker compose -f deploy/docker-compose.yml ps
```

## Before flipping domains on (deferred, see Caddyfile notes)

1. **/dashboard**: set `basePath: '/dashboard'` in `frontend/next.config.mjs`, or host the
   product on `app.vernais.com` (a subdomain — no basePath needed; commented block in the
   Caddyfile does this).
2. **Admin cookie**: the session cookie is issued on `vernais.com`; serving admin from
   `atmosphor.com/admin` is cross-site. Simplest: serve it from `admin.vernais.com`.
3. Point the frontends' API base at `https://vernais.com/api` (build-time) and set
   `AUTH_APP_URL=https://vernais.com` in `.env` so reset/verify email links are correct.
