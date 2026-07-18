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
