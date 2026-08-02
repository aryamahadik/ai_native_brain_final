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
