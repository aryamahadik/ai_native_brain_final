# Security / correctness findings from the dead-code campaign

Findings surfaced while cleaning dead code. Split into **FIXED** (done, verified) and
**NEEDS YOUR CALL** (a real gap whose fix changes who can do what — I will not flip
an access control unilaterally, because that breaks working access for whoever holds
it today).

Every claim below was proven by running the code, not by reading it.

---

## FIXED

### F1 · The Measure monitoring daemon has never run — `NameError` on every tick
`server.py::_measure_poll_tick` read a bare `AUTH_DB`, which was only ever assigned as a
**local** inside three *other* functions. Every tick raised `NameError`, was swallowed by
its `except Exception`, and printed `[measure-poll] workspace enum failed`, which reads
like a database outage rather than a typo.

**Impact:** automatic North-Star metric tracking (§0af / §0bc) never happened. Only the
manual "Take a reading" button worked, which is exactly why the failure stayed invisible —
the feature appeared to work whenever anyone checked it by hand.

**Proof:** calling the tick before the fix printed
`[measure-poll] workspace enum failed (skip tick): name 'AUTH_DB' is not defined`; after
the fix it prints `[measure-poll] appended 1 reading(s)`.

**Fix:** `AUTH_DB` defined once at module scope beside `ARCADE_DB` / `ARCADE_KG_DB`.

---

### F2 · Semantic code search was off, and one wiring change from silently breaking
`brain/code/index.py::_rebuild_vectors` referenced `keep_chunks` — a local of `build()` —
while the parameter it actually received (`keep_by_path`) was **never used**.

It is unreachable today only because `bind_embed()` has **zero callers**, so `_embed_fn`
stays `None` and the function early-returns. That is itself the finding: `codebase_search`
has been running **BM25-only since it was written**, despite §0ag documenting it as hybrid
dense + BM25.

The moment anyone wires the seam its own docstring describes ("the server binds this to an
httpx POST to the kg_worker `/embed` endpoint"), `search_code` swallows the `NameError` and
returns `[]`, and the user is shown *"No semantically similar code found… the embedder may
be cold"*. A silent, plausible, wrong answer.

Two further bugs were exposed by making it reachable, both fixed:

- **Row misalignment.** `keep_rows` selected reusable vectors by *"path not in
  changed_set"*, which is **not** the predicate `build()` used to pick `keep_chunks` (that
  one also drops removed files and stale mtimes). It therefore produced *more* rows than
  kept chunks and shifted every dense score onto the wrong chunk — strictly worse than the
  crash. Rows are now selected on the chunks `build()` actually kept, plus a shape check
  that falls back to a full re-embed rather than shipping a misaligned index.
- **Inert `embed_fn` chain.** `_embed_texts` read the module global while the gate tested
  `self.embed_fn`, so an index constructed with an explicit client produced no vectors at
  all — the `embed_fn=` parameter on `CodeIndex` / `get_index` / `search_code` did nothing.

**Proof:** full build and incremental build now both report `dense=on` with
`vectors.shape[0] == len(chunks)`, and search returns hits with `dense=True`.

---

### F3 · Two permanently-dead branches that read as working code
- `_chat_prompt_extras` registered `_ROUTER_SYSTEM_PROMPT`, deleted along with the pre-turn
  router, inside `try/except: pass` — a permanent silent no-op. Removed.
- `_platform_sections`' `[TEAM]` block called `_team_payload()` behind
  `if "_team_payload" in globals()`, permanently `False` (the function lives in
  `auth/routes.py` and takes a `ctx` the call omitted). The `[TEAM]` section has therefore
  **never** appeared in the platform context. The unreachable branch was removed and the
  gap recorded in place — populating it needs a request ctx this helper is not given, which
  is a feature, not a cleanup.

Ruff `F821` went **6 → 0**.

---

## FOUND, NOT FIXED (a one-line fix, but it is a visual change I cannot verify here)

### F4 · `.au-list` and `.au-tooltip` are unstyled in the live product
`frontend/components/atmos-ui/atmos-ui.local.css` is the **only** definition of
`.atmos-ui .au-list` and `.atmos-ui .au-tooltip` — and **nothing imports the sheet**.

It is not sandbox-only: `frontend/components/settings/SettingsPage.js:1427` renders
`<div className="au-list">` in the shipped Settings page, and
`components/atmos-ui/overlays/Tooltip.js:34` renders `.au-tooltip`. `MergedList.js:4`'s
own comment even says *"Generic `.au-list` (local.css)"* — the code knows where its
styles are supposed to come from; the import was never added.

So both render with no styling today. This is pre-existing, not caused by the cleanup.

**Why it nearly got worse:** the plan lists this file for deletion (S10c/S12-B) because
it is unimported. Deleting it would have made an existing visual bug permanent and
removed the styles needed to fix it. **I kept the file** and deleted only the genuinely
dead `atmos.generated.css` / `build-css.mjs` / `tokens.css` / `.design-reference/`.

**Fix:** one import line (e.g. in `app/layout.js` beside the other global sheets, or in
`atmos-ui/index.js`). Not done because it changes rendered output and there is no browser
here to confirm it improves rather than regresses the Settings layout.

### F5 · The correlations card in `HypothesesView` is unstyled
`HypothesesView.js:1435-1452` renders `iv-cor__glyph`, `iv-cor__chip`, `iv-cor__shared`
and 6 siblings. At `HEAD` **every one of their 11 CSS rules** was scoped
`.iv-page .iv-live-cor .iv-cor__…` — and `.iv-live-cor` is rendered by **no source in
the repo**. It went away with `CorrelationsView.js`, which was deleted before this
campaign.

So those rules could never match and the elements have been rendering unstyled. Measured
per class: 11 rules total, **0** of them outside the dead ancestor.

Found because the dead-CSS strip removed those never-matching rules and the post-check
flagged the 9 classes; chasing it down proved the loss was already real. Restoring the
rules would not fix anything — either the selector scope or the markup has to change,
which is a product decision, so nothing was changed.

---

### F6 · Impersonation-token binding failed OPEN  *(HIGH — account takeover)*
`admin/routes.py::_redeem_impersonation`. SEC-017 binds the one-time impersonation token
to the **issuing admin's session id**, and the docstring claims *"a DIFFERENT
authenticated session is refused"*. True, but incomplete: the whole check sat inside
`if caller_tok:`, so a request carrying **no session cookie at all** skipped it and
redeemed the token. The exchange is also CSRF-exempt.

Anyone holding a leaked link — screen-share, a paste into Slack, a shared machine —
could redeem it while signed out and receive a session **as the target user**.

Fixed to compare unconditionally. A failed attempt still **re-arms** the token within
its TTL, so a wrong-browser click does not burn the link.
**Proven:** no session → REFUSED (and re-armed) · correct admin → REDEEMED · different
admin → REFUSED.

### F7 · A platform-wide shared token could write into any tenant's database  *(MEDIUM)*
`server.py::meeting_agent_caption_ep` is in the middleware's public-exact set, so it gets
no session, no workspace gate and no workspace-DB contextvar — its only auth is a
**platform-wide** shared token. It took `db` straight from the request body, and an empty
value fell back to the **global default database**.

Its sibling (the LiveKit webhook) already validates with `_valid_workspace_db` and says
in-comment that this is exactly what it prevents. The agent parses `db` out of the room
name `mtg_<db>__<eid>` and always sends it, so the guard rejects nothing legitimate.
**Proven:** `ws_evil` / `''` / `atmos` → `invalid-workspace`; a real workspace → proceeds.

### F8 · SQL injection in the avatar lookup  *(MEDIUM)*
`auth/avatars.py::people_for` built an f-string SQL `IN` list over user ids whose only
sanitisation was stripping single quotes. **Backslashes survived**, so a stored id could
escape the literal and rewrite the SELECT against the global `atmos_auth.users` table.
Now binds `:p0..:pN`, matching `auth/store.get_presence_many`.
**Proven:** emitted SQL is `IN [:p0, :p1, :p2]` with the payloads in params.

### F9 · Non-constant-time secret compare  *(LOW)*
The same agent-caption route compared `MEETING_AGENT_TOKEN` with `!=`, which
short-circuits on the first differing byte, while the identical secret is checked with
`hmac.compare_digest` one handler away. Now constant-time.

---

## NEEDS YOUR CALL

### N1 · The AI chat section is never permission-gated  *(authorization + seat entitlement)*
`frontend/app/AppShell.js` calls `sectionBlocked('chat')` at **two** render sites, but
`SECTION_PERM` has **no `chat` key** — so the expression is
`iamReady && !!undefined && …` = **permanently `false`**. `livechat` *is* in the map
(`livechat: 'livechat.use'`) and is used identically, so this is an omission, not a design
choice.

`chat.use` is defined in `iam/authz.py` as a **seat** capability — *"only a Max seat can
hold them"*. It is enforced in exactly **one** place repo-wide: `livechat/agent.py:154`
(the @Vernais Wire agent). The main AI chat lane has **no backend guard at all**.

So a workspace member without the AI seat can use the AI chat both in the UI and by calling
the API directly. That is both an authorization gap and a **billing/entitlement bypass**
(a Power seat getting Max-seat AI).

**The one-line UI fix** is to add `chat: 'chat.use'` to `SECTION_PERM`.

**Why I did not just do it:** flipping it immediately revokes AI chat from every current
member who lacks `chat.use`. That is removing working access from real users, which is a
product decision, not a cleanup. And the UI gate alone is not the real fix — without a
backend guard it is only cosmetic, because the API is still open.

**Recommended:** (a) confirm which seats *should* have AI, (b) add the backend guard on the
chat lane, (c) then add the `SECTION_PERM` key so the UI matches. Happy to do all three on
your word.

---

### N2 · `atmos-lab` is reachable unauthenticated in production
Per the plan (S10a / D12): there is no `middleware.*` in `frontend/`, no next.config
exclusion, and Caddy's `app.vernais.com` block ends in a catch-all reverse-proxy to Next —
so all of `app.vernais.com/atmos-lab/*` builds and serves **unauthenticated**, mounting real
workspace components.

The project already has its own pattern for exactly this: `report-preview/page.js` self-404s
via a build-time `NODE_ENV` check.

**Options:** delete the playground (~1,700 LOC incl. its atmos-ui-only consumers), or apply
the `report-preview` `NODE_ENV` gate. Deleting is the bigger cleanup; gating is the smaller,
reversible change. **This is decision D12 — tell me which and I will do it.**

*(Re-verified independently during this campaign — see the S10 section of the cluster
verification.)*

---

### N3 · Orphaned 411 MB `atmos-react/node_modules` on disk
`atmos-react/` contains **only** `node_modules` — the source was ported to `frontend/` long
ago. It is untracked (git ignores it via the `node_modules` rule), so it is not repo dead
code, but it is 411 MB of orphaned dependency cache.

Not deleted: removing 411 MB of your disk is irreversible and outside "clean the dead code
in the codebase". Say the word and it goes.

---

### N4 · Signup confirms whether an email is registered  *(LOW — user enumeration)*
`auth/routes.py:395` returns **409 "An account with that email already exists."**
`login` and `forgot` were deliberately made generic and timing-equalised to avoid exactly
this, so signup is an inconsistency, not an oversight elsewhere. An attacker can test a
list of emails for membership.

Not changed because the fix alters a real UX: the honest version returns a generic
"check your inbox" for both cases and drives the truth through email verification, which
means a user who genuinely forgot they had an account gets a less helpful message.
**Your call on which you want.**

### N5 · `/api/favicon` rate limit is one global bucket, not per-IP
`_ratelimit_heavy("favicon", …)` derives its key from the active workspace/user, and this
route is public — so every anonymous caller shares one bucket. One client can exhaust it
for everyone (a cheap denial of service against a cosmetic endpoint), or evade it.
The correct helper already exists: `security.ratelimit._client_key`, used by the per-IP
`rate_limit()` dependency. Left alone because changing a limiter's key affects live
traffic shaping.

---

## DEFERRED DEAD CODE — verified dead, deliberately NOT removed

Each of these is provably unreachable. Each was left because removing it is a **product
decision or an API change**, not a cleanup.

| # | What | Size | Why deferred |
|---|---|---|---|
| **X1** | The scraper's Supabase persistence cluster (`push_signals_to_supabase`, `update_scrape_run_in_supabase`, the two `load_seen_*` loaders, `normalize_scrape_url`) | ~330 LOC | Unreachable — all three callers pass `product_id=None, scrape_id=None`, one commented *"no Supabase — file output only"*. But removing it means editing the **live `ai_web_scraper()` body** and dropping two parameters from its **public signature**. |
| **X2** | `livechat/matrix_adapter.py` | 143 LOC | Zero code imports; `LIVECHAT_MATRIX` absent from `.env` and `deploy/`. But `LIVECHAT.md:95` documents it as an optional Matrix/Tuwunel federation bridge and points readers at its header for setup. Deleting it removes a **documented capability**. |
| **X3** | 7 orphan `act/` HTTP routes (`act_set_meta`, `act_gantt`, `act_workflows`, `act_mirror_event`, `act_github_link`, `act_person_availability`, `act_earliest`) | ~64 LOC | No frontend caller — but the evidence is **client-side only**, and these are public HTTP endpoints. Removing them changes the API surface (and the route sha1 the gate pins). `POST /api/act/{iid}/meta` is the riskiest: a generic patch-shaped mutation endpoint whose absent caller could mean the UI regressed. |
| **X4** | `ingest` `save_bulk`, livechat `thread_summary` / emoji / `unfurl` routes, `lc_meta` | ~74 LOC | Same reason as X3 — public route surface. (The `_unfurl` **helper** is live and imported by name from `server.py`; only the route is dead.) |
| **X5** | `livekit_agent/` | 144 LOC | Verifier returned **UNCERTAIN**. Only `meetings/transcribe_agent.py` is installed by `deploy/setup.sh`, but two transcription agents existing is a deployment question. |
| **X6** | `memory/llm.py`'s `model=` parameter, `memory.grounding` casefile_ledger | ~14 LOC | A parameter is a public signature; the ledger came back UNCERTAIN. |
| **X7** | 24 ruff `F841` unused variables | ~24 LOC | Several are deliberate discards or assignments whose **call has a side effect**; the classification exists in the workflow output but the payoff is one line each and the false-positive rate is the highest of any category. |

**Recommendation:** X1 and X2 are the two worth deciding — together ~470 LOC. X3/X4 are
API-surface calls best made as one batch with a route-baseline refresh.
