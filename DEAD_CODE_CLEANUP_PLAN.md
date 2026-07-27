# DEAD-CODE REMOVAL — MASTER PLAN (end-to-end, section by section)

**Created:** 2026-07-26 · **Status:** PLAN ONLY — no code has been changed
**Baseline commit:** `e38827f` on `main` · **Scope:** whole repo, backend + frontend + sites + docs

---

## 0. How this plan was built

A 16-agent recon workflow mapped the entire repository: 14 section-mappers (one per candidate
section) plus two cross-cutting agents (a false-positive risk register and a verification-gate
design). Every number below was **measured** — `git ls-files` + `wc -l`, AST reachability walks,
per-symbol greps with the definition line excluded, and live route counts — not estimated.

I independently verified the campaign-level numbers myself (LOC totals, route counts, churn,
tooling presence, untracked directories). The per-candidate evidence is agent-reported and is
**re-proven at execution time** under the two-signal rule in §3 — nothing in §6 is deleted on the
strength of this document alone.

### Baseline inventory (measured)

| Kind | Tracked LOC | Files |
|---|---|---|
| Python | 121,950 | 325 |
| JS / JSX | 86,345 | 325 |
| TS / TSX | 15,596 | 96 |
| CSS | 51,608 | 72 |
| HTML | 61,325 | 227 |
| **Code subtotal** | **336,824** | 1,045 |
| Markdown (docs/plans) | 143,142 | 325 |
| **Repo total (tracked)** | **~480,000** | 1,590 |

Live API surface: **375 routes on `server.app`** (370 `APIRoute`, 370 method+path pairs,
320 unique paths, 1 WebSocket, 4 plain Route). Route-pair set sha1 = `3f6af2bedb16f4b8ad7dc8a6a7de3256e556cbfe`.

### Why there is dead code again

The last cleanup (`cleanup-sweep-done-2026-07-08`, ~43,557 lines removed) **was merged into main**.
Since then: **256 commits** of heavy feature work. Churn since 2026-07-01, by file-touches:
`frontend` 2,491 · `vernais_website` 735 · `brain` 288 · `server.py` 96 · `act` 68 · `auth` 66.

Nearly all of the new dead code is **superseded-in-place code from rebuilds**, not rot:
the chat router deletion (§0al), the agentic investigator (§0ba), the Act v7 rebuild, the
rails→SectionFilter migration, the report renderer replacement, and the atmos-react→frontend port.

### What was found

**~152,400 LOC of dead-code candidates**, before de-duplication of cross-section overlaps
(~3,700 LOC is claimed by two sections at once — mostly `atmos.generated.css`, `AccountModal`,
`AuthScene` and the server-side data-lookup helpers). **Realistic net: ~148,700 LOC.**

| Bucket | LOC | Share |
|---|---|---|
| Documentation + committed assets (S9, S14-A) | ~79,000 | 53% |
| Dead CSS (S10–S14) | ~23,400 | 16% |
| Superseded/rollback code paths (S1, S3, S4, S7) | ~13,500 | 9% |
| Generated output committed to git (S14 motion) | ~21,700 | 15% |
| Orphan frontend files + locals (S11, S12, S13) | ~7,000 | 5% |
| Backend micro-dead (S2, S5, S6, S8) | ~2,400 | 2% |
| Binary assets (no LOC) | ~16 MB tracked + 456 MB untracked | — |

**The honest headline: the executable backend is already in very good shape.** `brain/` yields
~48 LOC of provable dead symbols out of 12,145. `memory/` yields exactly ONE uncalled function out
of 3,163 LOC. The weight is in documentation, CSS, and four or five superseded subsystems that need
a *product decision*, not a static verdict.

---

## 1. Method — how each section gets cleaned

Every section runs the same four-phase cycle. Sections are independent; the waves in §5 order them
by risk.

```
Phase A · RE-VERIFY   N agents (one per cluster) re-prove every candidate from scratch.
                      Output: keep / drop / escalate-to-decision, with the exact grep + result.
Phase B · REFUTE      2–3 adversarial agents per surviving group, prompted to prove the code is LIVE.
                      A candidate survives only if the majority fails to refute it.
Phase C · APPLY       1 agent per cluster, in an isolated git worktree, ONE commit per cluster.
                      Gate (§4) runs after every commit.
Phase D · REPORT      Write `cleanup/reports/<SECTION>.md` (template in §8) and update §9's tracker.
```

**Agent fan-out per section** is sized to the cluster count — S11 has 7 clusters so it runs ~7
verify + ~14 refute + 7 apply agents; S2 has 10 tiny clusters and runs far fewer because the whole
section is only ~400 candidate LOC.

---

## 2. Branch, commit and rollback strategy

```
main
 └── cleanup/2026-07-deadcode              ← integration branch for the whole campaign
      ├── cleanup/S09-docs-assets          ← one branch per SECTION
      ├── cleanup/S14-marketing
      └── …
```

- **Tag before starting:** `deadcode-baseline-2026-07-26` on the current `main` HEAD.
- **One commit per cluster**, never per section. Commit message names the cluster id and the
  measured LOC: `cleanup(S11c): remove 8 orphan components — 1,119 LOC`.
- **Gate runs after every commit.** A red gate = `git reset --hard HEAD~1`, no debugging in place.
- Section branch merges into the integration branch only after its report (§8) is written.
- The integration branch merges to `main` only after the full §4 gate including `next build` passes
  and a manual smoke of the 19 app sections.
- **`git status --porcelain` must be empty after every gate run.** This is non-negotiable:
  `next build` rewrites `frontend/tsconfig.json` and `next-env.d.ts`, and two verify tools create
  scratch databases. A gate that dirties the tree makes the next deletion diff unreadable.

---

## 3. The rules (these are what keep it safe)

### R1 — Two-signal rule
A symbol is deleted only when **a static check AND an independent adversarial re-grep** both return
zero. One signal is never enough. This is the rule that produced a clean result last time (24 of
113 candidates were correctly rejected as dynamic dispatch).

### R2 — Build the ROOT SET before deleting anything
Reachability is meaningless without roots. Enumerate first, once, for the whole campaign:
- every module named in a `python3 -m` argument (subprocess entry points, zero import edges)
- all 378 FastAPI/Starlette decorator-registered handlers
- all 6 `register(app)` helpers + 3 `include_router` calls + 2 raw-ASGI middlewares
- every `threading.Thread(target=…)` target and the startup hook's 10 daemons
- every string key in every registry (`agentloop/registry.py`, `kg_worker._HANDLERS`,
  `agentic/tools.register_all`, `simulate.BUILDERS`, `reports.artwork._MOTIF_FN`,
  `storage._CONTENT_RESOLVERS`)
- every Next.js file-system route file (`page.js`, `layout.js`, `route.ts`, `error.js`, …)
- all 153 named exports that also appear in a `frontend/lib/*.js` `export default {…}` manifest

### R3 — Dead-at-runtime ≠ dead code
913 distinct env vars are read across the repo; 77 module-level boolean flags, 20 defaulting OFF.
Before deleting a flag-gated branch: confirm the flag is absent from `.env`, `.env.example`,
`deploy/*.service`, `deploy/docker-compose.yml`, `deploy/deploy.sh` **and** that CLAUDE.md does not
document it as a rollback. If it does → it goes to the **decision register** (§7), not the delete list.

### R4 — Never trust a `config.NAME` grep alone
**49 of 329** `brain/config.py` constants are referenced ONLY via `getattr(config, "NAME", default)`,
and `config` is imported under **9 aliases** (`config, cfg, _cfg, _bcfg, bc, bconfig, brain_config,
_brain_config, wcfg`). A naive grep misses ~15% of live constants.

### R5 — CSS: never delete on a missing literal
**5,554 CSS classes; 2,118 have no whole-token literal in any JS/TSX** (842 are BEM-modifier shaped),
across **58 distinct `class--${var}` template-literal sites**. A naive "unused CSS" pass would delete
**38% of the stylesheet.** For every candidate class: strip the `--suffix`/`__element` and grep the
BASE token; if any template literal builds that base, the whole family is live.

### R6 — Deleting a component takes its CSS — but run the coverage diff first
`components/GraphPage.js` is genuinely dead, yet its co-located `GraphPage.css` defines `.nd-*`,
`.node-detail`, `.graph-canvas` — classes the **live** `DataGraphView.js` also uses. The diff came
back empty (`DataGraphView.css` redefines all 33), so it is safe — but that check is **mandatory for
every component deletion**, not discretionary.

### R7 — Prompts and skill markdown are reference sites
`agentloop/prompts.py`, `skills/*.md` and `brain/read/agentic/prompt.py` name tools by string.
Deleting a tool without editing the prompt produces a silent runtime failure — the model calls a
ghost. Include `*.md` and prompt strings in every reachability grep.

### R8 — Verify tools lift private helpers out by NAME and `exec` them
`tools/verify_batch_0726.py` and `verify_batch_17.py` use `ast.get_source_segment` + `exec` on named
private functions in `server.py`, `agentic/controller.py`, `agentloop/prompts.py`, `pages/store.py`.
**Renaming is as fatal as deleting.** Grep `tools/` and `tests/` before touching any `_helper`.

### R9 — Two independent tool belts exist
Python `agentloop/` (37 tools) and the Next route `frontend/app/api/aichat/route.ts` (6 tools). A
tool name found in one is **not** the same live path as the other. Grep both before deleting either.

### R10 — Mutation-test every checker before trusting a green
Three of the three custom checkers built during recon initially reported CLEAN on a genuinely broken
tree (a sibling `.css` masked a deleted `.js`; a package `__init__`'s own `from . import x`
self-satisfied the name; a deleted top-level package looked third-party). All were fixed and
re-proven. **Verify the checker, not just the code.**

---

## 4. The verification gate (measured, ready to use)

### T1 — after every commit · **9.7s total**, offline, no DB, no LLM

| # | Command | Baseline (gate on the NUMBER, not exit code) |
|---|---|---|
| 1 | `find . -name '*.py' -not -path './.venv/*' … \| xargs -0 -n50 python3 -m py_compile` | exit 0, no output (2.6s) |
| 2 | `PYTHONPATH=. python3 tools/importall.py` | 325 attempted / 317 ok / 8 known-fail (3.1s) |
| 3 | route parity — `import server`, assert 375 routes / 370 pairs / sha1 `3f6af2be…` | exact match (1.5s) |
| 4 | `python3 tools/py_imports.py .` | 896 statements, 8 known-external (0.9s) |
| 5 | `.venv/bin/ruff check --isolated --select F401,F841,F821 …` | **F401=78, F841=20, F821=7** (0.08s) |
| 6 | `python3 tools/js_imports.py frontend` | 0 unresolved, 20 orphans (0.13s) |
| 7 | `python3 tools/css_usage.py frontend` | 42 sheets, 2 orphan sheets (0.15s) |
| 8 | `python3 -m tools.verify_batch_0726` | 118 checks, 0 failed (0.42s) |
| 9 | `python3 -m tools.verify_batch_17` | 62 checks, 0 failed (0.04s) |
| 10 | `python3 -m webtool.tests` | ALL PASS (0.15s) |
| 11 | `PYTHONPATH=. python3 tests/code_gate_regression.py` | ALL PASS (0.17s) |
| 12 | `PYTHONPATH=. python3 tests/codebase_isolation_test.py` | ALL PASS (0.17s) |
| 13 | `PYTHONPATH=. python3 tests/incremental_sync_test.py` | 8 cases OK (0.12s) |

### T1.5 — after every section · 23.5s
`python3 -m tools.verify_investigation` → **71 passed / 0 failed.** No LLM, no live DB (verified
identical with `ARCADE_URL` pointed at a dead port).

### T2 — pre-push only · 108s
```
cd frontend && npx tsc --noEmit                                    # 6.5s, 0 errors
cd frontend && npx next build && git checkout -- tsconfig.json next-env.d.ts
```
`next build` = 101s, emits **27 static pages / 26 route rows**. It is the ONLY true oracle for a
deleted `.js` module, and it **mutates** `tsconfig.json` + `next-env.d.ts` — the `git checkout` is mandatory.

### ⚠️ THE BIGGEST TRAP IN THE WHOLE CAMPAIGN
`npx tsc --noEmit` passes clean **and will keep passing after you delete a `.js` module.** Proved in
an isolated tsconfig: with `checkJs:false`, tsc flags a missing module imported from `.ts` but is
**SILENT** from `.js` — and **293 of 343** frontend sources are `.js`. There is no ESLint anywhere and
`frontend/__tests__/` is empty. **T1 step 6 (`js_imports.py`) is what actually protects the frontend;
tsc alone is false assurance.**

### Already-red — NOT gates (do not chase these as regressions)
| Suite | State | Cause |
|---|---|---|
| `tools.verify_all` | exit 1 — 9/12 pass | index staleness · kg_edges indexed==traversal · `_entity_contexts` — needs live DB, 78s |
| `tools.verify_edge_queries`, `verify_er_contexts` | exit 1 | same causes, live DB |
| `tests/iam_authz_test.py` | 1 failed | `['AI = chat.use + investigation.run']` — offline, 0.17s, **cheap to fix first** |
| `brain.read.golden_evidence` | exit 1 | *not* the old "18 integrations" assertion (already fixed, 19/19 PASS) — now `mixpanel purchase=0`, WHOOP data drift |
| `tests/meeting_transcript_e2e.py` | 5 fail | live LLM correlation calls, pre-existing |

### Interpreter facts
- Use **system `python3` 3.12.10** (`/Library/Frameworks`) for every Python gate step.
- **TRAP:** system python3 ships `site-packages/tests/__init__.py` which **shadows** the repo's
  `tests/` (no `__init__.py`). `python3 -m tests.X` **always** fails. Use `PYTHONPATH=. python3 tests/X.py`.
- `ruff` + `vulture` live ONLY in `.venv`; `pyflakes` ONLY in system python3.
- Both interpreters import `server.py` fine (~1.4s, 375 routes). CLAUDE.md's "system python" rule is
  about pipeline deps (`gliner2`/`hnswlib`/`hdbscan`/`bs4` are `.venv`-MISSING), not the server.

---

## 5. Phase 0 — infrastructure (do this before touching any code)

| Task | Detail |
|---|---|
| P0.1 | Tag `deadcode-baseline-2026-07-26`; cut `cleanup/2026-07-deadcode` |
| P0.2 | Write `tools/importall.py`, `tools/py_imports.py`, `tools/js_imports.py`, `tools/css_usage.py` (working prototypes exist from recon). **Mutation-test each against a real deletion before trusting it** (R10) |
| P0.3 | Write `tools/gate.sh` running the 13 T1 steps, asserting the baseline numbers, ending with a `git status --porcelain` empty check |
| P0.4 | Capture and commit `cleanup/baseline.json`: route sha1, ruff counts, LOC per directory, build page count |
| P0.5 | Build the **root set** (R2) into `cleanup/rootset.json` — this is the single artifact every section's Phase A consumes |
| P0.6 | Fix `tests/iam_authz_test.py` (1 assertion, offline) so the gate is fully green, or record it as a permitted single failure |

### Tooling verdicts (measured)
| Tool | Verdict |
|---|---|
| **ruff 0.15.20** (`.venv/bin/ruff`) | Use with `--isolated --select F401,F841,F821`. No pyproject exists — always pass `--isolated` |
| **vulture 2.16** (`.venv/bin/vulture`) | **ONLY at `--min-confidence 100`** (8 findings, 1.8s). Default 60 → 450 findings, unusable: FastAPI params, Pydantic fields, SSE handlers and agentloop handlers all read as unused. **Advisory only** |
| **pyflakes 3.4.0** | 268 findings, superset of ruff's 105, 25× slower. Redundant — pick ruff |
| **knip / ts-prune / depcheck / madge** | **Do not install.** Not in the npm cache; adds devDependency + lockfile churn during a deletion campaign — exactly the diff noise you don't want. `js_imports.py` covers the case in 0.13s with zero deps. ts-prune is near-useless here (`checkJs:false`, 293 `.js` files) |

---

## 6. THE SECTIONS

14 sections, 96 clusters. Each cluster is one sitting and one commit.

---

### S1 — `server.py` monolith (API surface)
**Paths:** `server.py` (20,346) · `chat_files.py` (247) · `chat_meta.py` (160) · `ppocr_extract.py` (102)
**Size:** 4 files / 20,855 LOC · **Candidates:** ~3,712 LOC (411 high-confidence)

**Structure (AST, not grep):** 522 top-level functions (606 incl. nested) · 52 classes (43 are
single-use Pydantic request models, all live) · **146 HTTP routes + 1 nested `@app.websocket`** ·
234 module-level constants · 33 module-level `re.compile` · 49 module-level imports, **0 unused**.

**HEADLINE — `POST /api/chat/complete` is ORPHANED (2,824 LOC, ~14% of the file).** Nothing in the
repo calls it. The compiled bundle has **0** references (vs 13 for `api/aichat`). Its SSE client
(`chatComplete.js`) and its UI (`ChatWorkspace`/`ChatView`) are deleted from git. Chat now runs
through `frontend/app/api/aichat/route.ts`, which hits OpenRouter directly. AST reachability from
all 146 routes: 44 functions reachable ONLY from `chat_complete` = 2,720 LOC, + 104 for the
registry-dispatched streamers.
→ **This is a product decision (D1), not a code fact.** It is a public API surface.

**Also found:** the dead regexes the brief hunted for (`_PRIOR_RESULT_RX`, `_FORCE_FRESH_RX`,
`_TRIVIAL_CHAT_RX`, `_REFERS_CONVO_RX`, `_NO_WEB_RX`, `_STOP_CMD_RX`, `_INV_HINT_RX`) are **ALREADY GONE.**

| Cluster | Content | LOC | Effort |
|---|---|---|---|
| **S1a** | the orphaned `/api/chat/complete` lane (L12470–16643) | 2,824 | L · **needs D1** |
| **S1b** | dead model providers — `_stream_nvidia`, `_to_gemini`, `_gemini_objects`, `_stream_gemini` + 2 unreachable provider guards + 3 unreachable `_apply_thinking` branches. `CHAT_MODELS` has 3 entries, providers `fireworks`+`openrouter` only | 113 | S |
| **S1c** | superseded data-lookup + router leftovers — `_contextualize_data_query`, `_thread_has_data_cache`, `_history_has_data`, `_last_user_data_question`, `_route_chat_turn`/`_route_parse`/`_route_once`/`_route_vote` | 484 | M · **needs D1** |
| **S1d** | initiatives/hypotheses/solutions/decide region (L3421–10530, ~7,100 LOC, ~140 helpers) — confirmed-dead: `_worth_band`, `_decide_worth_prose`, `_integrate_solution_clusters_into_decide`, `_apply_correlation_to_hypotheses` | 60 | XL audit |
| **S1e** | meetings/calendar/inbox/transcripts (L1480–3420) — audit only | 0 | M |
| **S1f** | pages/blocks/comments/page-AI (L10528–11830) incl. the nested websocket — audit only | 0 | M |
| **S1g** | correlations engine (L11831–12411, ~20 `_corr_*` helpers, one route) — audit only | 0 | S |
| **S1h** | KG/graph/data/search/brain-control (L16665–18350) — `_KG_ENTITY_TYPES` dup | 6 | M |
| **S1i** | investigate + webscrape (L18354–20346) — `webscrape_trace` route, `_SCRAPE_START_CLAIM_RX`, `_SCRAPE_ASK_RX` | 37 | L |
| **S1j** | bootstrap/middleware/chat-thread persistence (L1–1360) — `client`/`API_KEY`/`SMALL_MODEL`/`MEDIUM_MODEL` + `from mistralai import Mistral` | 6 | M |
| **S1k** | sibling modules — `chat_meta.py` orphaned helpers (69); `chat_files.py` + `ppocr_extract.py` are LIVE | 69 | S |
| — | orphan routes: `chat_models`/`chat_tokens`/`chat_prompts` (58) · `memory_facts_*` ×4 (27) · `casefile_get/store` (12) | 97 | S |

**Hazards:** `CHAT_MODEL_STREAMERS` (L13169) is a string-keyed dict dispatched at L13193 — the first
reachability pass produced a **FALSE** unreachable verdict on `_stream_openrouter` (94 LOC) and the
three `_chat_call_*` shims. · `_arcade_query_global`/`_arcade_command_global` look like redundant
copies — they are the DELIBERATE global-pinned pair handed to `ingest.register(app, …)` because
integrations are workspace-shared. · `POST /api/meetings/webhook` has zero callers **by design**
(inbound LiveKit webhook). · `GET /health` has no in-repo caller; `deploy/deploy.sh:142` uses it. ·
`ppocr_extract.py` has zero imports **by design** (cross-venv subprocess). · Every "dead" helper also
matches in `*.md` — exclude `.md` and `.next` from every proof grep.

**Verify:** route parity oracle (§4 step 3) before AND after every cut · `grep -n '@app.websocket'`
must stay 1 · live route-manifest diff · `grep -rl '<route path>' frontend/.next | wc -l` (0 = no
shipped client; positive control: `api/aichat` → 13).

---

### S2 — `brain/` write path (pipeline core)
**Paths:** `brain/*.py` (43 top-level) + `brain/code/` (3) · **Size:** 46 files / 12,145 LOC
**Candidates:** ~397 LOC — **44 high-confidence**

**⚠️ THIS SECTION IS ALREADY CLEAN.** The July 8 cleanup plus §0az/§0ba landed here. Total defensible
dead code is **~48 LOC** of functions/constants/imports, plus 349 LOC of two operator CLIs. Do not
expect a win. Three of the brief's hypotheses were **REFUTED by measurement**:

- `stage4_online` does **not** supersede `stage4_topics` — one is `run_all`'s HDBSCAN discovery, the
  other is `run_incremental`'s geometry-join. Complementary.
- `run_all` / `run_incremental` / `drain` are **not** alternatives — full rebuild vs streaming vs the
  shared batch-loop helper (imported 9×).
- `config.py` is **not** full of dead knobs — of 329 constants, exactly **2** (`STAGE_TEMP`,
  `RECALL_SAFETY_NET`) have zero code references. The file is 605 comment / 83 blank / 543 code lines.

| Cluster | Content | LOC |
|---|---|---|
| **S2a** | orchestration + entry points (`run_all`, `run_incremental`, `drain`, `stopflag`, `auto_pipeline`) — clean FIRST, record the two PIPELINE tuples as the authoritative live-stage manifest | 1 |
| **S2b** | ops/lifecycle CLIs — `wipe_kg.py` (137) + `purge_scrape.py` (212) are callerless `python3 -m` entry points; `clone_db.py` is the control (imported by `auth/workspaces.py:17`) | 349 · **needs D6** |
| **S2c** | vector + DB plumbing — `vecio.decode_many` (12), `arcade._PARAM_TOKEN` (1). `arcade.py` has **69 importers across 9 packages** | 13 |
| **S2d** | dedup cascade — the dead `reuse_sig_column=None # accepted+ignored` parameter thread left by `_load_reuse_sigs`'s removal | ~6 |
| **S2e** | embed + route — `stage2_embed` unused `math` import | 1 |
| **S2f** | lanes S/T/V — nothing statically dead | 0 |
| **S2g** | ER + KG write — `_as_vector_legacy` **duplicated** in `stage2_er.py:162` and `stage3_kg.py:148`, `er_matcher.match_exact` | 23 |
| **S2h** | topics (batch + online) — `stage4_topics._WEAK_NAME_TOKENS` | 4 |
| **S2i** | `brain/code/` — VERIFIED FULLY REACHABLE, all 9 public symbols | 0 |
| **S2j** | `config.py` — **CROSS-SECTION, do LAST.** 181 `READ_*` knobs belong to S3, 41 `BRAIN_*` here | 2 |

**Hazards:** 12 `tools/*.py` and 2 tests import **private** underscore helpers (`_VecIndex`,
`_normalize_vec`, `_as_vector`, `_entity_contexts`, `auto_pipeline._q`, `_bootstrap_complete`) —
deleting an "internal" helper breaks the gate. · `stage3b_edges.py` (250 LOC) is default-OFF
(`BRAIN_WRITE_DEFERRED_EDGES=0`) and wired into `run_all`'s PIPELINE — **not dead.** ·
`git ls-files 'brain/*.py'` matches **recursively** (121 files) — filter `/read/` and `/code/` or
every inventory number is 3.6× too large.

**Verify:** `tools.verify_all --full` · `verify_minhash_equivalence` · `verify_drain_equivalence` ·
`verify_edge_queries` · `verify_er_contexts` · `verify_index_safety` · `tools/e2e_scratch_run.py`
(real `brain.run_all` over a corpus slice in a throwaway DB).

---

### S3 — `brain/read/` (read path + agentic investigator)
**Paths:** `brain/read/*.py` (44 / 16,850) + `agentic/` (10 / 7,799) + `report/` (21 / 4,923)
**Size:** 77 files / 29,962 LOC · **Candidates:** ~7,051 LOC — **the single largest code win**

**THE HEADLINE ANSWER:** *nothing* is orphaned by a plain import-graph test —
`agentic/controller.py:73-77` does `from .. import investigate_all as _inv_all; Emitter =
_inv_all.Emitter`, which drags all 21 legacy siblings in on **every default run**. The real split is
**runtime** reachability:

- **LIVE on the default v3 path** (do not touch): `scope, jury, reduce, bound, score, investigate,
  debate, synthesize, detective, digest, casefile, reasoner_prompt(SYSTEM), investigator_findings,
  llm, graph, events, evidence_tools, external_signals, metric, embed_client, recall_universe,
  tools.timeline/find_path, verifier`, all 10 `agentic/*`, all 21 `report/*`.
- **LEGACY-ONLY** (`INVESTIGATOR_V3=0` branch): `investigate_all`'s pipeline body, `router`,
  `decompose`, `agent` (R8.5), `integration_plan`, `question_mode`, `landscape`, `critic`, `measure`,
  `ppr`, `viz`'s builder region, `tools`' six agent-only exports.

| Cluster | Content | LOC | Effort |
|---|---|---|---|
| **S3a** | unambiguous dead — `think.py` (52, zero importers/callers/`-m`), `llm.make_flex_repair` (20, name occurs twice repo-wide), 12 `__main__` demo blocks (219) | 291 | S |
| **S3b** | legacy-pipeline dev harnesses — `eval_harness.py` (253), `golden_baseline.json` (207), `golden_traversal.py` (69), `golden_telemetry_contract.py` (91), `golden_evidence.py` (98) | 718 | S · **needs D5** |
| **S3c** | **retire the `INVESTIGATOR_V3=0` rollback** — `investigate_all` body (1,306) + `router` (289) + `decompose` (122) + `agent` (506) + `integration_plan` (137) + `question_mode` (203) + `landscape` (130) + `critic` (91) + `measure` (135) + `ppr` (288) + `viz` builder (340). **Extract `Emitter`/`_emit_causal_gate_trace`/`_inv_events_cache_path` to `brain/read/emitter.py` FIRST** | ~3,400 | XL · **needs D2** |
| **S3d** | retire the legacy chat data-lookup lane — `chat_lookup.py` (289) + `lookup_agent.py` (1,610) + `server._chat_fresh_lookup_stream`. **KEEP `lookup_tools.py`** (LIVE via kg_worker + server.py) | 1,899 | L · **needs D1, sequence after S3c** |
| **S3e** | prompt/text blobs — `reasoner_prompt.SYSTEM_LEGACY` (326, read only when `READ_REASONER_PROMPT=legacy`) + `report/AGENT_BRIEF.md` (183) | 509 | S · **needs D2** |
| **S3f** | `agentic/` + `report/` — **audit only, ZERO dead files found** in 12,722 LOC | 0 | M |
| **S3g** | orphaned-knobs sweep — 189 `config.*` refs + ~60 direct env reads; deleting a module orphans knobs with NO import error and NO test failure | — | M (cross-section, do after S3c/d) |

**Hazards (this is the most trap-dense section):**
- **#1:** deleting/emptying `investigate_all.py` **breaks the default production investigator** via
  the `Emitter` import.
- `agentic/run.py` has ZERO python importers and **IS** the default production entry point. Same for
  `kg_worker.py` and `chat_lookup.py`. Any tool ranking by importer count puts the most important
  file at the top of the kill list.
- `INVESTIGATOR_V3` defaults to `1` — the legacy tree is the **non-default** branch, the inverse of
  the usual shape.
- **`lookup_TOOLS.py` (432 LOC) is LIVE; `lookup_AGENT.py` (1,610) is not.** One word apart — never
  batch-delete on a `lookup*` glob.
- `report/**` is NOT investigation-only: `reports/build.py` drives it for the persisted Initiative
  Report + PDF.
- `initiatives/store.py:479` depends on the **file-path contract** of
  `investigate_all._inv_events_cache_path`, not on an import. Renaming it breaks the Identify tab silently.
- `evidence_tools.py` vs `events.py` is **not** duplication to collapse — `events.py:64` imports
  `evidence_tools` as the single source of truth for the outcome vocabulary.
- `brain/run_all.py` and `run_incremental.py` (the **write** path) import
  `brain.read.agentic.kgstore` — a section-scoped analysis on either side misses this.

**Verify:** import every module via importlib (baseline: 75/75 clean) · `tools.verify_investigation`
(71/71) · `assert len(agentic.tools.TOOL_NAMES)==15` · legacy-contract import check
(`from brain.read.investigate_all import Emitter, _emit_causal_gate_trace, _inv_events_cache_path`) ·
live E2E `INVESTIGATOR_V3=1 python3 -m brain.read.agentic.run "why are checkouts dropping?"`.

---

### S4 — `agentloop/` + `webtool/` + scraper
**Paths:** `agentloop/` (15 / 5,298) · `webtool/` (11 / 3,528) · `ai_web_scraper.py` (3,463)
**Size:** 28 files / 12,357 LOC · **Candidates:** ~1,022 LOC (747 high) — **73% in two contiguous blocks**

**`agentloop/` yields almost nothing — that is the honest headline.** All 44 tool registrations were
enumerated (39 across 9 `tools_*` modules + 5 injected by server.py) and diffed against
`_agent_tool_names()`. **Zero dead handlers.**

| Cluster | Content | LOC |
|---|---|---|
| **S4a** | scraper: captcha-preflight probe cluster (`ai_web_scraper.py:2338-2717`) — sole entry `_rendered_chrome_captcha_probe`, referenced only by its own def. **KEEP `_norm_domain` (2364-2365)** — it is live at 2220 and 3146 | 369 |
| **S4b** | scraper: Supabase persistence cluster (2818-3083 + call sites) — all 5 functions guarded on `product_id`/`scrape_id`; **both** callers hardcode them to `None`. Touches the LIVE `ai_web_scraper()` signature → own sitting | 309 |
| **S4c** | scraper: relevance-gate + official-API husks — `_cosine`, `RELEVANCE_MIN_COSINE`, `_QUERY_EMBED_CACHE` (12); `use_official_apis` dead branch (10); `PUBLIC_SOURCE_DOMAIN_MAP` dup (7) | 29 |
| **S4d** | `webtool/agent.py::_run_single` (186-293) + `_exec_tool` + `_fmt_read` — unreachable because `config.use_worker()` is `USE_WORKER and bool(MISTRAL_KEYS)`, both true in the shipped config. **Needs a decision, not a delete** | 146 · **needs D7** |
| **S4e** | agentloop: orphaned scrape prompt surface — `prompts.WEB_SCRAPE` block registered under a key no block list emits (28) · `LANES` entries 'web'/'data'/'code' (6) · `tools_code._use_local_codebase` (6) · dead module constants (6) · `skills/web-scrape.md` teaches a flow that structurally cannot run (55) | 101 |
| **S4f** | docs refresh (not deletion) — `webtool/README.md` (68) documents `_route_chat_turn` and the 6-lane model, both deleted | 68 |

**CLAUDE.md correction found:** §0w claims `is_page_relevant`/`_embed_one` are "defined but UNUSED
(dead, harmless)". **STALE** — grep returns ZERO hits; they were already removed. Only three husks survive.

**Hazards:** `_run_single` is **one env var away from live** (`READ_WEB_USE_WORKER=0` or a deploy
without `MISTRAL_API_KEY*`). · `tools_scrape.web_scrape_search`/`web_scrape_start` look dead — they
are registered but deliberately omitted from `_agent_tool_names()` **with a comment saying so**; they
are dispatched by name. · `webtool/prompt.py::route_hint` + its 8 regexes read as dead given §0q/§0al
but are called — and `chat_meta.py:115-118` **reflects over the whole module** with `dir()`+`getattr()`,
making every UPPERCASE string constant in it live. · `_OutboundBudget` is not a duplicate of
`_TurnOutboundBudget` — two layers of the same contract.

**Verify:** `assert len(agentloop.registry.names())==39` · `python3 -m webtool.tests` (19 checks,
ALL PASS) · capture the assembled system prompt before/after and diff · a live
`POST /api/webscrape/search` · `python3 ai_web_scraper.py 'test' --headless --max-pages 1`.

---

### S5 — auth / iam / admin / billing / security + admin-portal
**Paths:** `auth/` `iam/` `admin/` `billing/` `security/` `demo/` + `admin-portal/` (Vite app)
**Size:** 86 files / 14,481 LOC · 100 FastAPI routes · **Candidates:** ~518 LOC (490 high)

**Verdict: this section is in good shape. The risk here is DELETING TOO MUCH, not too little.**
60% of the dead code is three orphaned frontend files.

Four measured answers to the brief:
1. `AccountModal` — its backend endpoints are **STILL LIVE** via SettingsPage. The dead thing is the
   component: AppShell still imports and renders it, but `setShowAccount(true)` exists **nowhere**.
2. `iam/authz` permission keys — **ZERO unused.** All 38 resolve. But ~10 resolve ONLY to the
   AppShell nav map → they gate a UI section with **no backend guard**. That is HARDENING_AUDIT H2
   (a missing guard), **not dead code**.
3. `admin/roles.py` — `manage_workspaces` and `manage_flags` ARE truly dead catalog rows.
4. `admin-portal` **IS built and deployed** (`deploy/deploy.sh:129-132`, Caddy serves
   `atmosphor.com/admin/*` from `admin-portal/dist`).

| Cluster | Content | LOC |
|---|---|---|
| **S5a** | admin-portal orphans — `pages/Users.jsx` (153, absent from `Shell.jsx` PAGES), `ui/bits.jsx::Avatar`+`SectionLabel` (14), 4 dead CSS classes (15), `UserDrawer` non-fullPage branch (20) | 202 |
| **S5b** | frontend auth surface — `AccountModal.js` (142) + its AppShell state, `AuthScene.js` (66) + `.ascene__*`, `.wload*` CSS (14) | 222 |
| **S5c** | retire the legacy workspace-ROLE API — `change_member_role` + `update_role_permissions` + `RoleReq`/`PermsReq` + `set_member_role`/`set_role_permissions`/`set_custom_roles` + 2 dead teamApi methods | 61 · **needs D8** |
| **S5d** | backend micro-dead — `admin/store.issue_reset_link` (13), `security/net_guard.is_public_url` (7), `iam/authz.seat_allows` (6), 2 admin permission-catalog rows | 28 |
| **S5e** | permission-catalog enforcement audit — **analysis, likely ZERO deletions** | 0 |
| **S5f** | operator CLI / migration script triage — ~750 LOC of `python3 -m` entry points with zero importers, ALL documented in AGENTS.md | 0 · **needs D6** |

**Hazards:** `auth/roles.py` looks superseded (UI removed roles, `_team_payload` no longer emits a
matrix) but `act/api_routes.py:125-132` and `initiatives/store.py:188-193` still gate on it. ·
`GET /api/admin/impersonate/begin` has no `fetch()` caller — it returns an HTML page opened in a
browser tab. · Three endpoints have their ONLY consumer **outside `frontend/`**:
`/api/auth/me/public` → `vernais_website/src/lib/session.ts:39`; `/api/demo/request` →
`vernais_website`; all 41 `/api/admin/*` → `admin-portal`. · `billing/entitlements._EffectivePlan`
forwards plan attributes by **name via getattr** — no plan field can be judged unused statically. ·
`security/db_creds.get_arcade_auth` has **22 importers** across 9 packages. · There is **no automated
coverage** for `auth/routes.py`, `admin/routes.py`, `billing/`, `security/` or `demo/` — every
deletion outside `iam/authz.py` must be verified by boot + live smoke.

---

### S6 — act / initiatives / products / reports (workflow domain)
**Paths:** `act/` (17 / 6,828) · `initiatives/` (6 / 3,686) · `products/` (2 / 573) · `reports/` (10 / 2,502)
**Size:** 35 files / 13,589 LOC · **Candidates:** ~1,118 LOC (913 high) — **78% is in `reports/`, not `act/`**

**THE BIG ONE, proven by AST not grep:** `reports/html_render.py::render_report_html` is a **one-line
delegation** to `render_executive_report_html`. Its 23 sibling functions, the 171-line `_CSS` blob
and the `_RENDER`/`_WIDE` dispatch tables are unreachable — and `reports/charts_svg.py` (283) dies
with them (`chart_to_html` has exactly ONE caller: the dead `_blk_chart`). `executive_template.py`
ships its own `_CSS` and its own chart renderer. The docstring claims the helpers stay "to keep
historical utility imports safe"; **those imports do not exist.**

| Cluster | Content | LOC |
|---|---|---|
| **R1** | `reports/` print pipeline — retire `html_render.py` legacy renderer (592) + `charts_svg.py` (283) | 875 |
| **R2** | act orphan HTTP surface — 9 routes with **zero client** (proposals ×3 / earliest-start / overallocation / github-link / meta / gantt / mirror-event / workflows / triage) + 11 dead `actApi.js` wrappers + 2 orphaned service functions | 205 + 33 fe |
| **R3** | **INTENTIONALLY-RETAINED audit — annotate only, NO deletion** | 0 |
| **R4** | `initiatives/` store trim — exactly ONE of 50 re-exports (`add_solution`) has no consumer | 38 |
| **R5** | `products/` — **audited clean, NO ACTION** | 0 |

**⚠️ THE DELIVERABLE OF THIS SECTION IS THE DISTINCTION.** Five surfaces are unreachable **BY DESIGN**:
1. **Compute schedule** — `SHOW_COMPUTE_SCHEDULE=false` gates the button; `tools/verify_batch_0726.py:324`
   **ASSERTS both ends survive.**
2. **The `/api/act/hooks` open seam** + `act/autostate.py` (95) — described in-code as "an OPEN SEAM…
   ready for a future git/Sentry producer".
3. `act/sentry_push.py` (77) — `ACT_SENTRY_PUSH_COMMITS` default OFF.
4. The `canceled` transition — the **button** was removed; `engine.py:126-149` + `flows.py` CROSS_FLAGS
   + the `canceled` checks are load-bearing.
5. `initiatives/store.set_effective_confidence` still persists `confidence_solution_boost`,
   permanently 0 since the cluster→hypothesis mapping was retired — **vestigial but live plumbing**.

**Hazards:** all 45 act routes are closures inside `register(app)` with zero Python callers — the
deadness evidence is **client-side only**. · `POST /api/act/{iid}/meta` is the riskiest orphan (a
generic patch-shaped mutation endpoint — absence of a caller could mean the UI regressed). ·
`reports/artwork.py` has 8 motif renderers with zero direct call sites, dispatched via `_MOTIF_FN` —
**all live.** · `act/gantt_v7.py` LOOKS orphaned once the gantt route goes — `build_render_model` is
live via the cockpit payload. · `charts_svg.py` cannot be deleted alone (`executive_template.py:17`
imports it, `:329` calls `set_accent`) and the failure surfaces on a **background thread**. ·
`html_render.py` deletion must update `reports/pdf_render.py:18`, which runs as a **subprocess** — a
bad import surfaces as a failed PDF download, not a traceback.

---

### S7 — `ingest/` + `memory/`
**Size:** 31 files / 7,257 LOC · **Candidates:** ~1,678 LOC (139 high)

**HEADLINE:** ~1,258 LOC is `memory/dataquery.py` (849) + `memory/datalookup.py` (409), unreachable
under shipped defaults — **not by flag-OFF (the usual trap) but by flag-ON.**
`is_dl = route['intent']=='lookup'`; the only branches that can emit `'lookup'` are the one that
rewrites lookup→agent whenever `CHAT_AGENT_LANE` (default 1), and `_route_chat_turn` (only when
`CHAT_ALWAYS_AGENTIC=0`, default 1, which itself force-sets `CHAT_AGENT_LANE=True`). Both gates need
the double-rollback config.

**FALSE POSITIVE NEARLY SHIPPED:** agentloop registers a tool literally named `data_lookup`
(`tools_kg.py:276`), named 6× in prompts. It RPCs `kg_worker::_h_data_lookup` and **never touches
`memory/dataquery`**. Pure name collision with `memory/__init__.data_lookup`. **Verify the handler,
not the name.**

| Cluster | Content | LOC |
|---|---|---|
| **S7-a** | memory data-lookup engine — `dataquery.py` + `datalookup.py` + the `__init__` re-export + `server.py:13707-13805` + the use_cache block | 1,357 · **needs D1** |
| **S7-b** | memory case-file / grounding tier — `refs.py` dead tail (17), write-only `casefile_ledger` (11) | 28 |
| **S7-c** | memory facts / profile / session — `facts.py:414-474` manual CRUD (96) + its 4 orphaned `/api/memory/facts*` routes (27). A **complete, correct backend for a UI removed 3 commits ago** | 123 · **needs D9** |
| **S7-d** | memory infra — dead NVIDIA consts (4), `embed.clear_cache` (5), unused `model=` param (3) | 12 |
| **S7-e** | ingest HTTP surface — `save_bulk` (`POST /api/integrations/{slug}/selection`), superseded by the PER-STREAM route | 34 |
| **S7-f** | ingest sync core — **expect NO deletions**, document the pattern | 0 |
| **S7-g** | ingest schema layer — clean | 0 |
| **S7-h** | ingest ops/migration — `migrate_legacy_raw.py` (151) | 151 · **needs D6** |

**Hazards:** the datalookup cut **ripples out of this section** — `brain/read/chat_lookup.py` (S3)
and `server._chat_fresh_lookup_stream` (S1) become dead at the same instant. · `memory/__init__.py`
is imported at server.py **module level** — an import-time error in ANY memory tier takes down the
whole application. · `ingest/scope.py` + `test_scope.py` are the **SOC 2 fail-closed tenant reader**
and its regression test. · `POST /api/webhooks/ingest/{slug}/{token}` is **unauthenticated**, gated
only by a path-prefix allowlist in `auth/middleware._is_public`. · `ingest/schema_overlay.py:24`
hardcodes an **absolute path** to `schemas/integrations_schema.md` (1.2 MB) and **silently degrades**
if it is missing. · `ingest/engine.build_envelope` is the shared contract with `simulate/gen.py`.

**Only ONE function in the entire 7,257-LOC section (`memory/embed.clear_cache`) is genuinely uncalled.**

---

### S8 — livechat / pages / storage / calevents / meetings / activity / livekit
**Size:** 24 files / 8,983 LOC · **Candidates:** ~362 LOC (~4%) — **one unambiguous whole-file win**

**THE ASSIGNED QUESTION, SETTLED:** `livechat/matrix_adapter.py` (143 LOC) is **DEAD, high confidence.**
All 8 grep hits are prose (CLAUDE.md ×2, AGENTS.md ×2, LIVECHAT.md ×2, and a `livechat/__init__.py`
**docstring** sentence — not an import). The last cleanup's "uncertain-but-kept" was the flag-gated
heuristic misfiring; unlike `pages/collab.py` there is no matching frontend, no requirement, no
recent commit.

| Cluster | Content | LOC |
|---|---|---|
| **A** | livechat Matrix/E2EE-federation seam — `matrix_adapter.py` + the `__init__` docstring line | 143 |
| **B** | livechat unreferenced HTTP surface — `thread_summary` + `GET /api/livechat/threads` (15), emoji cluster (15), `GET /api/livechat/unfurl` (7), `lc_meta` doc type (3) | 40 |
| **C** | LiveKit transcription — retire the duplicate agent. `livekit_agent/` (144) has ZERO in-repo references; only `meetings/transcribe_agent.py` is installed by `deploy/setup.sh` | 144 · **needs D10** |
| **D** | storage public-API trim — `unregister_source` | 13 |
| **E** | storage thumbnail/office-convert — **audit only, all 12 suspicious helpers traced to live callers** | 0 |
| **F** | pages collab (Y.js) + ai_table — **audit only, flag-gated, KEEP** | 0 |
| **G** | calevents / activity / meetings-store — **audit only, clean** | 0 |

**Hazards:** `pages/collab.py` (393) is `PAGES_COLLAB=1` gated with a matching frontend provider, a
hard `pycrdt>=0.9` requirement and a 2026-07-19 feature commit — **keep.** · `livechat/crypto.py`
looks optional, has 8 live call sites. · `meetings/store.due_meeting_notifications` +
`mark_notified` have zero external callers but are reached from the **scheduler daemon thread**. ·
`storage/api_routes._make_thumb`/`_thumb_cache`/`_pdf_thumb` and `livechat/api_routes._unfurl`/
`_ws_origin_ok` are **private names imported BY NAME from server.py** — deleting the unfurl *route*
must not delete the *helper*. · `_CONTENT_RESOLVERS` is a runtime string→function dict populated from
`server.py:1006`. · `activity.record()` and `storage.register()` are fire-and-forget and swallow every
exception — **a deletion that breaks them produces NO error, NO log line and NO failing test.**

---

### S9 — tools / tests / simulate / skills / schemas / deploy / docs / design / root junk
**Size:** 270 files / 141,611 LOC · **Candidates:** ~68,845 LOC (58,802 high)
**~97% documentation and assets, ~3% code.**

**THE SINGLE BIGGEST FILE IN THE CAMPAIGN:** `docs/ATMOS_COMPLETE_CODEBASE.md` = **47,936 lines**,
34% of the section. **Proven** (not inferred) a verbatim concatenation: a script sampled a
distinctive >60-char mid-file line from each of the other 168 docs files and found **161/168**
verbatim inside it. Its own header points readers at `docs/README.md` for the split version.

| Cluster | Content | LOC |
|---|---|---|
| **S9a** | root junk sweep — 2× 0-byte files named like git SHAs, 9× WhatsApp screenshots, `Vernais_ai.png`, 2 stock photos, `vernais_pm_flow_animation.html` (1,389). Plus **untracked**: `arcade_migrate.tar.gz` (184.8 MB), `chat_debug.log`, `atmos-react/` (411 MB), `kg_backups/` (272 MB) → delete + gitignore, **not** `git rm` | 1,389 + 8.6 MB tracked + **456 MB untracked** |
| **S9b** | the docs mega-duplicate — one `git rm` | 47,936 |
| **S9c** | dead frontend documentation tree — 23 of 32 per-file docs describe components deleted in the atmos-react→frontend port: `frontend_chat_core/` (1,792), `frontend_chat_shell/` (1,569), `frontend_viz/` (940), `frontend_css/` (803), `frontend_lib/` (637). **The tree is in a half-deleted state right now** — `docs/README.md` links to chapters 17_ and 18_ that are ALREADY deleted while their per-file docs survive | 5,741 |
| **S9d** | superseded design + architecture artifacts — `ARCHITECTURE_DOCS/` (4,949, **zero references repo-wide**), `design/showcase/` 11 html mockups (3,736), `design/v7_design_reference.html` + `v7_design_spec.md` (1,228) | 9,913 |
| **S9e** | root plan `.md` triage — 9 unreferenced build-plan docs for work CLAUDE.md records as SHIPPED | 3,699 · **needs D11** |
| **S9f** | `tools/` + `tests/` hygiene — exactly ONE proven one-shot: `tools/measure_nli_encoding.py` (167). Add `tests/__init__.py` | 167 |

**⚠️ THE BRIEF'S HYPOTHESIS THAT `tools/` IS FULL OF SPENT SCRIPTS DID NOT SURVIVE TESTING.**
All three source-assertion suites were RUN against the current tree: **71/71, 118/118 and 62/62 GREEN.**
Live gates over live code, not residue. `verify_batch_17.py` is the sharpest trap: incident-named,
absent from CLAUDE.md and memory, **fully passing**.

**Hazards:** `tools/backfill_edge_endpoints.py` reads as a spent migration — new/legacy workspace KGs
still need it AND two verify tools reference it. · `skills/*.md` — all 7 have **zero literal
references** and are loaded purely by `os.listdir`; any filename-based sweep flags all 7. ·
`schemas/integrations_schema.md` (14,075 LOC) is misleadingly named and read via a **hardcoded
absolute path**. · `deploy/` — all 10 files are load-bearing and `verify_batch_0726.py` **asserts on
the text** of `Caddyfile` and `deploy.sh`. · **`docs/`, `design/*.html` and root `*.md` are INDEXED by
`brain/code/index.py`** (`.md`/`.html` are in `_CODE_EXT`; `docs/` is not in `_SKIP_DIRS`) — mass
deletion is a **behaviour change to the chat code-analysis lane**, and the index must be re-warmed. ·
`simulate/` (9 files, 2,565 LOC) has NO importer outside itself — pure import-graph analysis reports
all 9 dead; it generated the 12,950-row demo corpus the product currently runs on. · `AGENTS.md`
(2,758 LOC) self-references only, but is the conventional agent-instruction filename some tooling
auto-reads.

---

### S10 — frontend/app shell + styles + api routes
**Size:** 38 files / 11,987 LOC · **Candidates:** ~6,985 LOC (6,586 high)

**(a) `atmos-lab` IS reachable in production.** No `middleware.*` in `frontend/`, no next.config
exclusion, not gitignored, and Caddy's `app.vernais.com` block ends in a catch-all reverse_proxy to
Next — so **all 21 pages build and serve UNAUTHENTICATED at `app.vernais.com/atmos-lab/*`**, mounting
real workspace components. Contrast `report-preview/page.js:52`, which is the project's own
`NODE_ENV` pattern for exactly this.

**(b) THE 7 CSS FILES IN `app/styles` ARE ESSENTIALLY LIVE — reporting this as a negative result.**
Strict scan (word-boundary, prefix-composition guard): fully-dead rule-block lines are
`app.css` 208/1935 · `views.css` 40/2081 · `act.css` 9/935 · `atmosphor.css` 1/653 ·
`additions.css` 1/431 · `aichat.css` **0**/1076 · `tokens.css` 0 classes. **Total 259 lines = 3.6%.**
The real CSS win is not here — it is `initiatives.css` (S11).

| Cluster | Content | LOC |
|---|---|---|
| **S10a** | atmos-lab playground — 21 self-contained route files, zero product references | 1,438 · **needs D12** |
| **S10b** | atmos-ui orphan sweep (**strictly AFTER S10a** or the greps still show a consumer) — 8 exports whose ONLY consumer is atmos-lab | 261 |
| **S10c** | **dead generated CSS + its generator + the design reference** — `atmos.generated.css` (3,205, referenced by exactly TWO non-import sites), `build-css.mjs` (111), `atmos-ui.local.css` (43), `frontend/.design-reference/` (1,416). **Zero import edges — the built static output must be byte-identical** | 4,775 |
| **S10d** | `app.css` dead rule blocks — 218 lines in coherent named families (`gantt*`/`gseg*`/`tkpage__*`/`mtg__*`/`cand__*`…) | 218 |
| **S10e** | `views.css`/`act.css`/`atmosphor.css`/`additions.css` nits + unimported `tokens.css` | 139 |
| **S10f** | AppShell unreachable branches — AccountModal wiring + component (145), `sidebarCollapsed` compile-time-constant `false` (2), the terminal "Coming soon" fallback (7) | 154 |

**Hazards:** `report-preview/page.js` self-404s in production via a build-time-inlined `NODE_ENV`
check and is the documented verify surface in 5 briefs — **not dead.** · `globals.css:2` carries a
written policy: *"The design system CSS is REUSED VERBATIM… never rewrite it (that reintroduces
drift)"*. · `.hljs` and `.katex .underline/.overline` are zero-hit **by design** — highlight.js and
KaTeX emit those at runtime. · `api/aichat/route.ts:1265-1390` (`DEMO_TRIGGERS` → `toolDemoResponse`,
~126 LOC) is a **demo surface inside a production route**, reachable by typing "tool" in chat — live,
could not be proven unintended. · `server.py:19602` duplicates `app/api/favicon/route.js` —
**both intentional** (Caddy carve-out + backend-only-deploy mirror). · `SECTION_PERM` has 18 keys
while `SECTIONS` has 19 — `'chat'` is missing, so `sectionBlocked('chat')` is permanently false and
the AI-chat section is **never IAM-gated**. That is a **permissions gap, not dead code** → file it. ·
The CSS analysis is class-selector based and does **not** detect dead element/attribute-only blocks
(that is how `.app[data-collapsed="1"]` was initially missed) — **assume the true dead-CSS number is higher.**

---

### S11 — frontend: initiatives / act / products / reports / launches / tasks / dashboard / inbox
**Size:** 67 files / 37,153 LOC · **Candidates:** ~13,780 LOC (~37%) — **the largest frontend win**

Breakdown: **~7,440 dead CSS in `initiatives.css` (62% of that 11,982-line file)** · ~4,900 in the
production-unreachable report island · ~1,120 in 8 orphan files · ~680 in dead locals.

| Cluster | Content | LOC |
|---|---|---|
| **S11a** | `initiatives.css` zero-reference regions (lowest risk) — `iv-vh-*` (1,578, **zero hits in ANY .js/.jsx/.ts/.tsx/.py repo-wide**), `iv-fz-*` (555), `iv-sb-*`/`.iv-sidebar` (128), + the chained `additions.css:175-367` (194) | 2,455 |
| **S11b** | `initiatives.css` superseded-view blocks — `iv-dec-*` (1,633, keep ONLY `iv-dec-expandbox` + `iv-dec-selectbar`), `iv-hyp-*` (844, keep 3 tokens), `iv-act-*` (125), `iv-cluster*` (101) | 2,703 |
| **S11c** | orphan whole files (8) — `CorrelationsView.js` (504, **imported but never rendered**), `AvailabilityOverlay.js` (153), `tasks/CreateTaskModal.js` (138 — **NOT** the live `act/CreateTaskModal.js` 445), `ExternalSignals.js` (133), `LaunchesSubnav.js` (105), `ReportsSubnav.js` (29), `act/FilterBar.js` (41), `signalIcons.js` (16) | 1,119 |
| **S11d** | dead locals in the three big components — `ValidateGraph`+`VKIND_META`+`ValidateNodePanel` (370), `CorCard`+`sharedHypCount` (152), `EvidenceSignalRow` (59), `InboxBgPicker` (56), `ImpactBars`+`DhLadder` (25), `lifecycleMeta`/`STAGE_ICON`/`initialsOf` (18) | 680 |
| **S11e** | `iv-cor` / `iv-ov` **partial** CSS blocks (**must follow S11c + S11d**) | ~1,170 |
| **S11f** | the report renderer island — `components/report/` (3,794) + 4 superseded briefs (385) | ~4,180 · **needs D3** |
| **S11g** | small CSS + stale-doc sweep — `products.css .pban-section*` (25), `inbox.css` (14), `workflows.css` (6), 4 dead `act/util.js` exports (22) | 67 |

**Hazards:** `act/icons.js` and `act/util.js` have 13 and 17 importers, **most of them in
`components/livechat/`** — they are shared platform utilities, not act-local leaves. · `act/ActTab.js`
is the ONLY importer of the entire `act/` tree, and it is imported by `InitiativesPage.js` — the whole
act section hangs off initiatives. · `initiatives.css` is imported by **three** files (InitiativesPage
+ two atmos-lab pages) which render only fragments. · Its classes are **also** declared in
`app/styles/{additions,atmosphor,app}.css`. · **12 confirmed template-literal className prefixes**
make substring liveness unsafe. · `components/reports/` (PDF section) and `components/report/`
(investigation renderer) are **different systems** with near-identical names. · `tools/verify_batch_0726.py:449`
**asserts `ExternalSignals` is NOT wired** — note the intent when deleting. · `InitiativesPage.js`
re-exports `NewInitiativeModal`/`STAGES`/`STAGE_META`/`normStage` to `ProductsPage.js`.

---

### S12 — frontend: chat + design-system + orphan top-level components
**Size:** 115 files / 34,748 LOC · **Candidates:** ~5,592 LOC across 18 files (61% is one file)

**VERDICTS ON THE THREE FLAGGED LEADS:**
1. **`GraphPage.js` DEAD — CONFIRMED**, and it takes `GraphPage.css` + the whole `kg/` dir with it
   (1,422 LOC, **no surviving file needs an edit**). All 57 `GraphPage.css` class names were checked
   against every other stylesheet and every live JSX file — safe, because `DataGraphView.css` already
   carries the recovered copy.
2. **`examples/base.tsx` is NOT vendored example code — REFUTED.** *The directory name is a lie.* It
   is the **production chat thread** (`AppShell → AiChatPage → demo-runtime-provider + base.tsx`) and
   the sole importer of 17 assistant-ui components. **The smell was real; the conclusion would have
   been catastrophic.**
3. **`help/docsContent.js` renders in FULL — REFUTED as a candidate.** Measured: DOCS has exactly 50
   top-level keys; 50/50 appear in `CATS[].items` AND in `ORDER`; 0 orphans.

| Cluster | Content | LOC |
|---|---|---|
| **A** | orphan KG graph explorer — `GraphPage.js` (454) + `GraphPage.css` (615) + `kg/KgLogoGraph.js` (246) + `.css` (107) | 1,422 |
| **B** | dead atmos-ui CSS build pipeline — `atmos.generated.css` (3,205) + `atmos-ui.local.css` (43) + `build-css.mjs` (111). *(overlaps S10c — do it once)* | 3,359 |
| **C** | unimported atmos-ui components + barrel lines — `Cluster.js` (30), `Metastrip.js` (28), `SettingsNav.js` (25), `Breadcrumb.js` (23), `AtmosRoot.js` (31). **The only cluster that edits a shared file (`index.js`)** | 137 |
| **D** | unimported chat/shadcn primitives — `ui/dropdown-menu.tsx` (272), `assistant-ui/select.tsx` (270), `shiki-highlighter.tsx` (5 — **shiki is not even a dependency**) | 547 |
| **E** | report dev-harness — `InvestigationFlow.js` (454) + `.css` (55) + `app/report-preview/page.js` (108). **Gates ~4,276 LOC of `components/report/`** | 617 · **needs D3** |
| **F** | **verify-only: prove the big live blocks are NOT touched** — 22,600+ LOC that looks deletable and is entirely live | 0 |

**Hazards:** **97 named exports have zero external references and 95 of them are LIVE**
(compound-component parts used inside their own file — `model-selector.tsx` alone has 12). Any tool
reporting "unused export" here is **~98% wrong.** · **46 of 47 atmos-ui leaf modules have zero direct
importers** because everything routes through `index.js` — deadness must be computed **per
barrel-export consumer**, not per file. · `ui/Dropdown.js` is LIVE; `ui/dropdown-menu.tsx` is dead —
same concept, different file, opposite verdict. · `atmos-ui/Icon.js` `ATMOS_ICONS` (82 keys, runtime
`ATMOS_ICONS[name]` lookup) — key-level pruning is unsafe.

---

### S13 — frontend: feature sections + lib + tests + public
**Size:** 185 files / 41,607 LOC · **Candidates:** ~1,001 LOC + **~8.3 MB of binaries**

**This section is in far better shape than its size suggests. EVERY one of the 62 `lib/` modules has
at least one live importer** — including all six named as suspects (`e2ee`, `pagesCollab`, `presence`,
`workspaceLogos`, `productBanners`, `pageExport`). Only 5 of 96 components are orphaned, and 3 are one
coherent story (the 07-21 rail→SectionFilter migration).

| Cluster | Content | LOC / bytes |
|---|---|---|
| **S13-a** | data-section orphans — `ValidationGraph.js` (238), `DataSubnav.js` (205), `StewardAvatar.js` (16), `validationGraph.css:1-100` (100), `DataGraphView.css` nits (32). **`DataPage.js` keeps importing `validationGraph.css` for the live `.data-scrape-*` half** | 591 |
| **S13-b** | superseded nav rails + auth scene — `TeamSubnav.js` (66), `AuthScene.js` (47), `auth.css .wload*` (32) | 145 |
| **S13-c** | **public/ asset purge + dedupe** — `atmosphor-mark.png` (4.27 MB), `atmosphor-logo.png` (1.41 MB), `atmosphor-logo-trim.png` (1.40 MB), `auth-bg.jpg` (264 KB), `favicon/icon.svg`, + ~1.0 MB of **byte-identical** `auth-*.jpg`/`art*.jpg` duplicates (md5-verified) | 0 LOC / **~8.3 MB** |
| **S13-d** | lib API-client surface trim — 25 unreferenced wrappers in `actApi` (12), `livechatApi` (6), `initiativesApi` (4), `teamApi` (2), `pagesApi.dbGenerate` (1) | ~90 · **needs D8** |
| **S13-e** | lib orphan helpers + test seams — `kgNode.buildFieldRows`, `appRoutes.sectionForPath`, `navStack.currentEntry`, `productBanners.isPremiumBannerId`, `providerLogos.PROVIDER_SLUGS`, `livechatSocket.readUpTo`, `pagesCollab.__internal`, + the **empty** `frontend/__tests__/` directory | ~30 |
| **S13-f** | composition-aware CSS sweep — `permissions.css` (55), `pages.css` (42), `livechat.css` (41), calendar sheets. **The ONE cluster where naive grep lies** (BEM built with `--${status}`) | ~200 |
| **S13-g** | **verify-only: six large live surfaces** (pages, livechat, storage, calendar, integrations, settings) — no dead files found | 0 |

**Hazards:** **`lib/apiFetch.js` has ZERO importers under any `from '…'` regex** because
`AppShell.js:6` does a bare side-effect import. It patches `window.fetch` to send the session cookie —
**deleting it 401s the entire app.** · `IntegrationConnect.js` (1,001) appeared orphaned under a
`../<dir>/<name>` path regex; it is imported as `./integrations/IntegrationConnect`. · `e2ee.js` and
`pagesCollab.js` each have exactly ONE reference and are actively called. · `livechat/util.js` and
`icons.js` are imported by 7 files under `components/act/`. · `kgGraphIcons.js` `datetime`/`work_item`
and `chatFiles.js` `ipynb` are **data-map keys** looked up by entity_type/extension. ·
`public/art/art1..art9.jpg` are referenced ONLY through `url(/art/art${a}.jpg)` — a literal grep
reports 6 of 9 as unreferenced. · `auth/email.py:31` names `atmosphor-logo.png` but resolves it
against `auth/email_assets/`, **not** `frontend/public` — confirm the resolved directory. ·
`frontend/vendor/xlsx-0.20.3.tgz` is reachable only through `await import('xlsx')`.

---

### S14 — marketing sites: `vernais_website` + `website`
**Size:** 548 files / 177,659 LOC · **Candidates:** ~39,879 LOC (17,982 high)

**DEPLOYMENT VERDICT (this gates everything):**
- **`vernais_website` is LIVE and serves TWO domains** — `vernais.com` from `vernais_website/dist`
  (Vite build) and **`atmosphor.com` from `vernais_website/sites/atmosphor`** (plain static, no build).
  It is CI-gated with a generator/output contract and an all-dynamic route registry. **Treat it with
  the same care as the product.**
- **`website/` is DEAD** — zero references repo-wide, no server block, no build, no CI. Its own README
  says to view it by opening `index.html` locally. 899 lines are identical to the live docs.

| Cluster | Content | LOC |
|---|---|---|
| **A** | delete the superseded static site `website/` — **fully self-contained, zero coupling, one commit** | 10,195 |
| **B** | retire the dead inline-motion CSS system — `src/styles/motion-graphics.css` (6,906 — **485 of its 490 classes have zero occurrences in markup**), `motion.css` (86), `initMotion.ts` `.mg` branch (100, `data-mg` appears **nowhere**), + 2 import lines | ~7,100 |
| **C** | orphan motion slot + unused binaries — `tickets-06.html` + its brief (430, must move **together** or CI's `sync-motion --check` fails), 3 `hiw/*-card.png` (187 KB), 12 unused logo SVGs (46) | 476 + 195 KB |
| **D** | dead lib + dependency prune — `src/lib/avatars.ts` (265, zero importers) and it is the **sole consumer** of `@dicebear/core` + `@dicebear/collection` | 265 |
| **E** | retire the historical `scope-css.mjs` tooling (117) + ~10 stale references across 5 docs that instruct contributors to run a script that **cannot work** (its inputs are gone) | 117 |
| **F** | **OPTIONAL refactor, not deletion** — stop committing generated `public/motion/` output (21,734 LOC, ~50% duplicated with `design/motion-card-briefs/`). Needs a prebuild hook + gitignore + CI re-point | 21,734 · **needs D13** |

**Hazards:** `public/motion/*.html` (21,734 LOC) is **NOT dead** — 83 unique iframe srcs across 11
markup files load them at runtime, and `npm run build` does **not** regenerate them. ·
`design/motion-card-briefs/` (183 files, 28,755 LOC) is the **SOURCE** and is CI-gated; it looks like
design scratch and is not. · **RECORDED FALSE POSITIVE:** diffing `data-slot` attributes reported
`home-graph.html` as orphaned — it is LIVE, embedded as `<iframe data-src=…>`. · All 20 page
components are reached ONLY through `lazy(() => import(…))` in `registry.ts` — an import-graph tool
reports every `*Page.tsx` and transitively every page `.css`/`.markup.html` as unreferenced. · Page
content lives in `.markup.html` injected via `dangerouslySetInnerHTML` — **any CSS/asset analysis
restricted to `.tsx`/`.ts` concludes the entire design system is dead.** · `sites/atmosphor/assets/hero.mp4`
(69 MB) is gitignored but present on the deployed server. · `sections.generated.ts` is labelled
AUTO-GENERATED by a script that no longer exists — it is LIVE and now hand-maintained. ·
`vernais-mark.png` is a declared **output** of `build-brand-assets.py` — a plain delete is silently
undone by the next generator run.

**Verify:** `npm run verify` (typecheck + lint + format + vitest + build) · `node scripts/sync-motion.mjs --check`
must print `motion: 88 graphics up to date` · `grep -c "path: '" src/pages/registry.ts` must stay 20 ·
`npm run build && ls dist/motion | wc -l` — Vite copies `public/` verbatim, so a missing motion file
becomes a **runtime 404, not a build error**.

---

## 7. DECISION REGISTER — answer these before the relevant wave

These are **not** code questions. I can prove each is unreachable; I cannot decide whether it should
exist. Nothing in this list gets deleted without an explicit yes.

| # | Decision | Blocks | Impact |
|---|---|---|---|
| **D1** | **Retire the `CHAT_ALWAYS_AGENTIC=0` legacy chat rollback?** Chat runs through `frontend/app/api/aichat/route.ts`; `POST /api/chat/complete` has no client anywhere and 0 references in the compiled bundle. Keeping it means keeping ~5,500 LOC across 4 sections alive as a rollback | S1a, S1c, S3d, S7-a | **~5,500 LOC** |
| **D2** | **Retire the `INVESTIGATOR_V3=0` legacy investigator rollback?** `agentic/` is the shipped path; the R0–R11 pipeline is the documented drop-in rollback | S3c, S3e | **~3,900 LOC** |
| **D3** | **Keep the woven-report renderer?** `components/report/` + `InvestigationFlow` + `/report-preview` are reachable only from a dev harness — but the **backend is LIVE** (`investigate_all.py:1389` sets `result['report']`). Deleting the frontend half strips a shipped backend capability of its only consumer | S11f, S12-E | **~4,900 LOC** |
| **D5** | **Keep the 5 read-path golden/eval harnesses?** Zero importers, manual `-m` only, they test the legacy pipeline | S3b | 718 LOC |
| **D6** | **Keep the ~1,250 LOC of operator CLIs?** (`wipe_kg`, `purge_scrape`, `migrate_legacy_raw`, `reset_all_users`, `cleanup_unverified`, `bootstrap_admin`, `grant_admin`, 3 migrations). Zero importers is their **normal** shape and all are documented in AGENTS.md | S2b, S5f, S7-h | ~1,250 LOC |
| **D7** | **`webtool/agent.py::_run_single`** — make the two-tier path unconditional (drop `USE_WORKER`), or **fix** its hardcoded `stream_turn_nvidia`? It is one env var from live and currently broken if reached | S4d | 146 LOC |
| **D8** | **Retire the legacy workspace-ROLE API?** 2 endpoints + 3 store writers + 2 dead clients | S5c, S13-d | 61 LOC |
| **D9** | **Is Settings → Memory coming back?** `facts.py:414-474` + 4 routes are a complete, correct backend for a UI removed 3 commits ago | S7-c | 123 LOC |
| **D10** | **Two LiveKit transcription agents exist** — only `meetings/transcribe_agent.py` is installed by `deploy/setup.sh`. Retire `livekit_agent/`? | S8-C | 144 LOC |
| **D11** | **Delete or archive the 9 shipped-work plan `.md` docs?** History/decision records, not artifacts | S9e | 3,699 LOC |
| **D12** | **`atmos-lab` is publicly reachable UNAUTHENTICATED at `app.vernais.com/atmos-lab/*`.** Delete it, or apply the `report-preview` `NODE_ENV` gate? *(There is a security argument for acting either way — this should be answered first)* | S10a, S10b | 1,699 LOC |
| **D13** | **Stop committing generated `vernais_website/public/motion/` output?** Refactor, not deletion | S14-F | 21,734 LOC |

**Two findings that are NOT dead code and should be filed as bugs, not deletions:**
- `SECTION_PERM` (AppShell.js:523) has 18 keys, `SECTIONS` has 19 — **`'chat'` is missing, so the AI
  chat section is never IAM-gated.**
- `brain/code/index.py::keep_chunks` — all 7 ruff **F821** findings are a genuine pre-existing NameError.

---

## 8. Per-section report template

After each section, write `cleanup/reports/<SECTION_ID>.md`:

```markdown
# <SECTION ID> — <name> · <DONE | PARTIAL | BLOCKED>
Branch: cleanup/<id> · Commits: <n> · Merged: <date>

## What was wrong
<the pattern — superseded rebuild / orphaned client / generated output / duplicate>

## What changed
| Cluster | Action | Files | LOC | Commit |
|---|---|---|---|---|

## What was REFUTED (candidates that turned out live)
| Candidate | Why it is live | How it was proven |
|---|---|---|
<this table is the most valuable part — it is what stops the next pass re-hunting the same ghosts>

## Verification
Gate: <pass/fail per step, with the before→after numbers>
Route parity: <before> → <after>  ·  next build: <pages>  ·  ruff: F401 <n> F841 <n> F821 <n>
Manual smoke: <what was clicked>

## Deferred / blocked
<items sent to the decision register, with the decision id>

## Corrections to CLAUDE.md / AGENTS.md / docs
<stale claims found — e.g. §0w's is_page_relevant claim, docs/01_write_infra.md's wipe_kg claim>

## Pending sections after this one
<updated §9 tracker>
```

---

## 9. Execution order and tracker

Waves are ordered by **risk-adjusted return**: zero-coupling first, product decisions last.

| Wave | Sections / clusters | LOC | Risk | Status |
|---|---|---|---|---|
| **0** | Infrastructure — P0.1–P0.6 (gate, 4 checkers, root set, baseline) | — | none | ☐ |
| **1** | **Zero-coupling deletes** — S9a (root junk + 456 MB untracked), S9b (docs mega-dup), S14-A (`website/`), S13-c (public assets) | **~59,500** + 465 MB | none | ☐ |
| **2** | **Orphan frontend files** — S12-A/B/C/D, S11c, S13-a/b/e, S10c | **~12,900** | low | ☐ |
| **3** | **Dead CSS** — S11a, S11b, S11e, S10d, S10e, S13-f | **~7,000** | medium (R5/R6 apply) | ☐ |
| **4** | **Backend micro-dead** — S2 (all), S8-A/B/D, S5a/b/d, S6-R1/R2/R4, S7-b/d/e, S4a/c/e | **~2,900** | low–medium | ☐ |
| **5** | **Frontend locals + lib trim** — S11d, S11g, S13-d, S10f, S12-C | **~1,100** | low | ☐ |
| **6** | **DECISIONS** — S1a/c (D1), S3c/d/e (D2), S11f+S12-E (D3), S7-a (D1), S4b/d (D7), S10a/b (D12) | **~14,000** | high — human sign-off required | ☐ |
| **7** | **Docs + marketing** — S9c/d/e/f, S14-B/C/D/E | **~23,600** | low (but re-warm the code index) | ☐ |
| **8** | **Final sweep** — S2j + S3g orphaned-knob sweep, CLAUDE.md/AGENTS.md corrections, `docs/README.md` broken links, full T2 gate, manual 19-section smoke | — | — | ☐ |
| **9** | *(optional)* S14-F generated-output refactor (D13) | 21,734 | medium | ☐ |

**Realistic totals**

| | LOC | Notes |
|---|---|---|
| Waves 1–5, 7 (no decisions needed) | **~107,000** | ~79k docs/assets + ~23k CSS + ~5k code |
| Wave 6 (gated on D1/D2/D3/D7/D12) | **~14,000** | all executable code |
| Wave 9 (optional refactor) | 21,734 | generated output |
| **Total addressable** | **~143,000 LOC** | + **~16 MB tracked** and **~465 MB untracked** binaries |

**Executable-code reduction:** ~20,000 LOC of 336,824 (~6%), most of it behind the 5 product decisions.
**Documentation reduction:** ~79,000 of 143,142 (~55%).
That ratio *is* the finding: the code is healthy; the documentation and CSS are not.

---

## 10. What this plan deliberately does NOT do

- **No structural refactors.** Splitting `server.py` (20,346 LOC) or the 4,732-LOC `InitiativesPage.js`
  is a different project with a different risk profile. Deferred, as it was in July.
- **No feature-flag retirement** beyond the explicit decisions in §7. Removing a flag changes
  behaviour; removing dead code does not.
- **No ArcadeDB dead-schema pass.** Types are created and queried through SQL strings; proving a type
  unused requires querying live tenant databases. Separate effort.
- **No `requirements.txt` reconstruction** and no new npm devDependencies (§5 tooling verdicts).
- **No deletion of anything on the §3 forbidden list** — 24 categories including all 378 route
  handlers, all `python3 -m` entry points, all registry-dispatched handlers, the auth middleware
  contextvar plumbing, the 49 `getattr`-only config constants, the 153 default-manifest exports, every
  template-literal CSS family, and the numbered avatar/logo assets whose ids are **persisted per user
  in `atmos_auth`**.

---

## 11. The five things most likely to break this campaign

1. **`tsc --noEmit` is false assurance for `.js`** — 293 of 343 frontend files. Only `js_imports.py`
   and `next build` actually catch a deleted JS module. *(§4)*
2. **A naive CSS sweep deletes 38% of the stylesheet** — 2,118 of 5,554 classes have no literal in JS
   and most are composed. *(R5)*
3. **`from .. import investigate_all` inside `agentic/controller.py`** — the legacy tree that looks
   retired is loaded on **every default production run**. *(S3)*
4. **The most important files have the fewest importers** — `agentic/run.py`, `kg_worker.py`,
   `ai_web_scraper.py`, every `register(app)` module, every Next file-system route. Any
   importer-count ranking inverts the truth. *(R2)*
5. **`examples/base.tsx` is the production chat thread.** The directory name is a lie, the smell was
   real, and deleting it on the smell would have taken the chat UI down. *(S12)*

---

*Recon: 16 agents · 4.4M tokens · 1,057 tool calls · 59 minutes. Every LOC, route count and grep
result above was measured against the working tree at `e38827f`, not estimated. Candidate lists are
re-proven under the two-signal rule at execution time — this document authorises no deletion by itself.*
