# Hardening Audit — Applied Fixes + Roadmap

_Generated 2026-07-08 from a 19-agent adversarial security + performance audit (70 verified findings). Branch: harden/perf-security._

## ✅ APPLIED THIS ROUND (11 behavior-preserving fixes, validated: gate + oracles + build green)

Batch A — security (commit d5b5eb8):
- **CRITICAL** auth/email.py: prod gate now honors ATMOS_ENV *or* ENV (closes an unauthenticated reset-token account-takeover path).
- server.py /health: no longer leaks model ids + key-presence to anonymous callers.
- admin set_admin: added the missing fellow-admin guard (defense-in-depth).
- admin delete_note: user_id now required (removed a latent cross-account IDOR).

Batch B — perf (commit d1874c0): moved blocking DB/extract off the event loop in meeting_webhook_ep + upload_page_doc_ep (were freezing all requests under load).

Batch C — perf (commit 0456038): pooled memory DB client, bounded embedding cache, one GROUP BY instead of N count(*), batch-fallback visibility log.

Batch D — security (commit 3769edd): lib/safeHref.js scheme-gates web/scraped URLs at 6 anchor sinks (blocks javascript:/data: XSS).

---

# Hardening Plan: M4 Prototype → SOC-2-Aligned Multi-User Cloud

Synthesized from 27 confirmed security + 43 confirmed performance findings, all re-checked against real code. Decision-ready, ranked by impact.

---

## 1. Critical / High Security (ranked)

| # | Risk (one line) | Fix | Apply |
|---|---|---|---|
| **C1** | `auth/email.py` gates prod on `ENV` but the codebase's canonical var is `ATMOS_ENV` → a real prod deploy w/o SMTP leaks live reset/invite tokens to **unauthenticated** callers = account takeover | Treat prod if EITHER `ATMOS_ENV` OR `ENV` is prod; longer term require explicit `AUTH_DEV_LINKS=1` opt-in | ✅ **NOW** (behavior-preserving) |
| **C2** | Self-service email-change has no bootstrap-address guard → a signed-in user rebinds onto an `ADMIN_BOOTSTRAP_EMAILS` address and **self-grants super-admin** | Reject `new_email ∈ bootstrap/bypass emails` unless caller is already super_admin (mirror `admin/store.py` ProfileForbidden) | ⚠️ Review (privilege model) |
| **H1** | Live integration sync loads creds via `SELECT FROM connections WHERE slug=:s LIMIT 1` (no workspace predicate) → **cross-tenant credential + data leak**; another workspace's account data lands in caller's KG | Thread the already-resolved workspace-scoped `conn['id']` down; filter `WHERE id=:cid` | ⚠️ Review (behavior-preserving in single-ws case) |
| **H2** | Workspace permission matrix (`view_data`/`run_investigations`/`export_data`…) is **defined but never enforced** in `server.py` — any demoted viewer runs investigations, agent chat, exports, brain rebuilds | Add `_require_perm()` guards at `/api/investigate`, chat investigation+agent lanes, `/api/brain/run`, `/api/data*`, `/api/graph*`, report endpoints | ⚠️ Review |
| **H3** | SSRF via **DNS-rebind TOCTOU**: `assert_public_url()` validates IPs, then headless Chrome re-resolves DNS independently (no pinning) → low-TTL record redirects server Chrome to `169.254.169.254`/internal, body returned via scrape pipeline | Pin Chrome to the validated IP (local validating proxy or `--host-resolver-rules MAP`) | ⚠️ Review (structural) |
| **H4** | Livechat attachment download (`lc_file`) has **no channel/room membership check** → any same-workspace member with an `att_` id downloads private-channel / DM files | Resolve attachment → owning message scope → `_guard_scope` before `FileResponse` (needs message_id backfill) | ⚠️ Review (not a one-liner) |
| **H5** | Rate limiter blindly trusts client-supplied `X-Forwarded-For` → a low-tier admin rotates XFF to bypass impersonation/mutation throttles (10/min, 60/min) | Honor XFF only from a `TRUSTED_PROXY_IPS` allowlist, else use `request.client.host` | ⚠️ Review (infra decision) |
| **H6** | Brute-force limiter keyed `(ip,email)` → IP rotation gives fresh budget per IP against one victim account (total guess rate uncapped); password policy is length≥8 only | Add email-only bounded counter + progressive lockout; strengthen password policy | ⚠️ Review |

**Medium worth noting:** ingest `_kg_db()` falls back to **shared global DB** instead of failing closed (latent tenant-isolation gap for `AUTH_REQUIRED=0` + background jobs); web-scrape admission gate is a **process-global singleton** (one tenant's `max_pages='all'` blocks all others); livechat room add/remove has no workspace-membership validation or owner gate.

**Low but safe to land now:** `set_admin` missing `_guard_target_admin` (defense-in-depth), `/health` leaks model ids + key-presence to anon callers, `delete_note` has unscoped IDOR code path, ScrapeDock renders web-derived URLs without a scheme allowlist (XSS).

---

## 2. Top Performance Wins (ranked by impact-at-scale)

### 🔴 BLOCKING-I/O-IN-ASYNC — crash/freeze under load (fix first)

These `async def` handlers do synchronous blocking work on the event loop → **one call freezes ALL concurrent requests + SSE streams**:

1. **`server.py:7482` `upload_page_doc_ep`** — calls `chat_files.extract_text()` (subprocess PP-OCRv5 up to 180s, Kreuzberg) directly on the loop. Sibling at :8626 already uses `run_in_threadpool`. → **✅ wrap it identically. NOW.**
2. **`server.py:1636` `meeting_webhook_ep`** — blocking unpooled DB I/O (`get_event_raw`/`set_meeting_state`/`transcript_buffer_count`) on the loop; fires on external LiveKit webhooks. Sibling at :2437 already threadpools. → **✅ NOW.**
3. **`brain/arcade.py:60`** — a slow/unreachable ArcadeDB stalls a tool call ~90s (3×30s retries) **while holding the kg_worker global lock** → cross-user stall. → Design: short per-call timeout, long retry only on startup/health.

### 🟠 Redundant model loads / subprocess-per-request (biggest cost multiplier)

4. **kg_worker is a single global slot keyed by workspace** (`server.py:9580`) — a workspace switch kills+respawns it (full KG + EmbeddingGemma reload, **30–90s**). Two active tenants alternating turns thrash it perpetually — also a **cross-tenant DoS**. → Per-workspace worker **pool** w/ LRU/TTL eviction.
5. **Every investigation + every fresh chat-lookup spawns a cold subprocess** reloading KG + ~1-2GB embedder (`server.py:8969`, `12588`; `investigate_all`, `chat_lookup`). → Route through the resident warm kg_worker RPC.
6. **No process-wide concurrency cap** on investigations / brain-runs — only *per-workspace, per-frequency* limits. K tenants = K multi-GB ML subprocesses = **straightforward OOM**. → Global `BoundedSemaphore` at spawn points sized to host RAM; queue/429 the rest.
7. **Jury rate limiter is per-subprocess** — N concurrent investigations each assume full per-key RPS → correlated 429 storms. → Shared rate governor.

### 🟠 Concurrency ceilings

8. **`kg_worker._LOCK` global `threading.Lock`** wraps every `/tool` + `/embed` → **throughput hard-capped at 1 in-flight** for all users of a workspace. → Split lock (read-only lock-free; guard only embedder + field_index mutation) or replica pool.
9. **No pooled HTTP client for ArcadeDB** (`server.py:107` + ~11 store.py files use bare `httpx.post`) → FD/socket churn + ~50ms/call waste. `brain/arcade.py` already solved this. → **✅ centralize one pooled `httpx.Client`** (behavior-preserving; batchable).

### 🟠 Full scans / N+1 (grow with tenant data)

10. **`KG.load()` SKIP/LIMIT-paginates entire kg_nodes/edges/facts/signal_clean** (no index, ArcadeDB re-sorts per page → ~O(N²/batch)); redone per subprocess + per worker respawn. → RID-cursor pagination + shared signature-keyed cache.
11. **Activity Log** pulls up to **200k rows every load / 30s poll** to build category counts in Python (`activity/store.py:223`). → Cache, but must preserve per-user `_can_see` visibility.
12. **Meeting scheduler** does 2+ sequential unpooled full-scans **per workspace per tick** (`meetings/store.py:579`) → wall-clock grows linearly with tenant count. → Bounded ThreadPoolExecutor fan-out + prefilter.
13. **`classify_events`** = 2× up-to-20k-row fetch+flatten passes, uncached, called per-integration sequentially in the metric sidecar. → Single-pass bucketing + TTL memo.

### 🟢 Safe-now efficiency (behavior-preserving)

14. `ingest/schema.py` `stream_summaries` — one `count(*)` **per stream** per detail-page load → collapse to one `GROUP BY`.
15. `memory/store.py:91` — unpooled `httpx.post`, 5–10 conns/turn → shared pooled Client.
16. `memory/grounding.py:27` `_emb_cache` — never evicted, unbounded leak → small LRU.
17. `brain/arcade.py:182` BatchWriter silent per-statement fallback (200× slowdown, no signal) → one warning log line.

---

## 3. Safe-to-Apply-NOW Batch (11 behavior-preserving fixes)

Land as small, individually-validated commits:

- [ ] **`auth/email.py`** — `_is_production()` returns true if `ATMOS_ENV` OR `ENV` ∈ {production,prod} *(closes the C1 token-leak; highest priority)*
- [ ] **`server.py:7482`** — `await run_in_threadpool(chat_files.extract_text, …)` in `upload_page_doc_ep` *(copy sibling at :8626)*
- [ ] **`server.py:1636`** — move `meeting_webhook_ep` blocking body into `run_in_threadpool` *(copy sibling at :2437)*
- [ ] **`server.py:11642`** — public `/health` returns only `{"ok": true}`; move model/key diagnostics behind an authed endpoint
- [ ] **`admin/routes.py`** — add `_guard_target_admin()` to `set_admin()` *(no-op today, hardening)*
- [ ] **`admin/store.py`** — make `delete_note` `user_id` required; drop the unscoped else-branch
- [ ] **`frontend` (ScrapeDock / ChatView OutBox / SourcesPanel)** — shared `safeHref()` allowing only `http:`/`https:`
- [ ] **`ingest/schema.py`** — `stream_summaries` → single `GROUP BY stream` query
- [ ] **`memory/store.py:91`** — one module-level pooled `httpx.Client`, reused in `arcade()`
- [ ] **`memory/grounding.py:27`** — bound `_emb_cache` with a small LRU
- [ ] **`brain/arcade.py:182`** — emit a warning log/metric when a batch degrades to per-statement mode

*(The two `run_in_threadpool` fixes prevent event-loop freezes and should ship first alongside the C1 auth gate.)*

---

## 4. SOC-2 / Cloud-Scale Foundation Roadmap

Architectural/infra work — **not code-autofixable**, but required before real multi-user deployment. The single largest blocker: **`uvicorn` runs one process, `reload=True`, with pervasive process-global mutable state** (`_KG_WORKER`, `_WEBSCRAPE`, `_SCRAPE_GATE/PHASE`, in-memory rate-limit counters, in-process livechat WS Manager, `next_seq` `threading.Lock`, `_IMPERSONATE` token map). The app **cannot horizontally scale** until these singletons are externalized.

### Security (CC6 — Logical Access)
- **Enforce the permission model** — the owner-editable role matrix is decorative across all of `server.py` (H2). Wire `_require_perm` guards platform-wide before onboarding non-owner roles.
- **Secrets management** — move ArcadeDB root creds, `ATMOS_INTERNAL_TOKEN`, provider API keys, SMTP, `LIVECHAT_ENC_KEY` into a vault (AWS Secrets Manager / Doppler). Fail closed: kg_worker must **require** `ATMOS_INTERNAL_TOKEN` in prod (currently trusts all loopback when unset).
- **Trusted-proxy config** — deploy behind a real reverse proxy; only honor `X-Forwarded-For` from the allowlist (fixes H5 + the throttle bypass).
- **Tenant-isolation fail-closed** — in prod, `_kg_db()`/`_active_db()` must RAISE on empty contextvar instead of falling back to the shared global DB; refuse `AUTH_REQUIRED=0` in prod (mirror `db_creds.py`'s default-password refusal).
- **SSRF egress controls** — IP-pin Chrome navigation (H3); network-policy the app off link-local/metadata/internal ranges at the infra layer.
- **Cookie hardening** — `AUTH_COOKIE_SECURE=1`, `SameSite=Strict`, reset tokens out of URL query strings (POST-exchange). HTTPS/WSS terminated at the proxy.

### Availability (A1)
- **Externalize rate limiting + locks to a shared store (Redis)** — the login/forgot brute-force limiter, seat/workspace-limit TOCTOU locks, and impersonation-token map are per-process; multi-instance silently degrades them (raceable business limits, credential stuffing across replicas).
- **Admission control** — global semaphore/queue on investigation + brain-run + scrape subprocess spawns, sized to host RAM (prevents OOM under multi-tenant burst).
- **Resident warm-worker pool** — per-workspace kg_worker pool (LRU/TTL eviction) + route investigations/lookups through it via RPC, eliminating the 30-90s cold-load thrash and the cross-tenant DoS.
- **`reload=False` + `workers=N`** behind a process manager (gunicorn/uvicorn workers) — but only *after* the singletons above are externalized.
- **Horizontal scaling of sync/scheduler workers** — meeting scheduler + brain pipeline fan out per-workspace scans; move to a bounded worker pool / dedicated job runner.
- **Monotonic ID safety** — `next_seq()` read-then-write under a Python lock emits duplicate human-ids across >1 process; move to a server-side atomic increment.
- **Backups / DR** — automated ArcadeDB snapshots for `atmos_auth` + per-workspace DB pairs; documented restore + RPO/RTO.
- **Pooled DB connections** — one shared pooled `httpx.Client` everywhere (currently bare `httpx.post` in ~11 stores) so a latency spike doesn't exhaust FDs.

### Confidentiality (C1)
- **Per-workspace DB firewalling** — the shared ArcadeDB process hosts every tenant's DB with no per-row scoping; isolation is purely the contextvar. Network-isolate ArcadeDB (no public bind), and treat unindexed full-collection `SKIP/LIMIT` scans on tenant-growable tables (act/activity/storage/livechat) as noisy-neighbor risk → cursor pagination + per-request cost ceilings.
- **E2EE key verification** — opt-in DM "E2EE" has no TOFU pinning / safety-number UI (server-mediated key directory allows undetectable MITM). Add verification or restate the guarantee.

### Common Criteria / Monitoring (CC7)
- **Structured audit logging** — you have `admin_audit` + `activity_events`; ship them to a tamper-evident sink (immutable store / SIEM) with retention. Escape LIKE wildcards in admin audit search.
- **Monitoring + alerting** — health/liveness/readiness probes, error-rate + latency + OOM + 429-storm alerts, subprocess-count + RAM watermarks.
- **CI + dependency scanning** — SAST, `pip-audit`/Dependabot, secret-scanning on commit, container image scanning; gate merges.

**Sequencing:** (1) land the 11 safe fixes + C1/C2 auth gates this week → (2) externalize rate-limit/lock state to Redis + IP-pin proxy → (3) resident worker pool + admission control → (4) flip `reload=False` + multi-worker → (5) SOC-2 evidence layer (audit sink, backups, monitoring, CI scanning).