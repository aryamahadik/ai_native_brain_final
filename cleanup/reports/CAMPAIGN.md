# DEAD-CODE CAMPAIGN — 2026-08-02 · summary

Branch `cleanup/2026-08-deadcode` · baseline tag `deadcode-baseline-2026-08-02` (`b063111`)
24 commits · **−77,938 tracked LOC** · gate green · production build 27/27

Everything is `git rm` / edit on a tagged branch, so **every deletion is recoverable**
from the baseline tag.

---

## Result

| | baseline | now | Δ |
|---|---:|---:|---:|
| markdown | 149,146 | 93,863 | **−55,283** |
| html | 61,569 | 50,272 | **−11,297** |
| css | 55,591 | 46,870 | **−8,721** |
| js | 92,737 | 90,681 | −2,056 |
| tsx | 16,256 | 15,981 | −275 |
| python | 155,364 | 155,058 | −306 † |
| **total** | **541,492** | **463,554** | **−77,938** |

† python is net −306 because the campaign *added* ~1,050 lines of verification tooling.
Actual python dead code removed: **~1,350 LOC**.

`ruff F821: 6 → 0` · non-barrel `F401: 44 → 0` · route sha1 `19fab32e…` **unchanged**.

---

## The infrastructure came first, and it caught things

`tools/gate.sh` + 6 checkers, each **mutation-tested against a real deletion before being
trusted** (rule R10). Three were found broken *by that test* and fixed:

- **`py_imports`** reported CLEAN after deleting `memory/facts.py` — a package `__init__`'s
  own `from . import facts` self-satisfied the name.
- **`gate.sh`** reported every green suite RED — its grep for `FAIL` matched the word
  inside *"0 failed"*.
- **`css_dead`** flagged a template-literal-composed class as dead — a template literal
  tokenizes as `zz-composed--`, so testing the base for exact membership missed it.
- **`prune_unused_imports`** was wrong twice: its regex omitted ruff's `[*]` marker (so it
  silently matched 49 of 94 and reported "remove 0"), and its KEEP list matched one
  spelling while ruff reports another — it had **two load-bearing imports queued for
  deletion** until that was checked explicitly.

**The checker is as likely to be wrong as the code.**

---

## What got deleted

| Area | LOC | Note |
|---|---:|---|
| docs mega-duplicate | 47,387 | after extracting 2 chapters that existed nowhere else |
| `website/` superseded static site | 10,195 | zero coupling, no server block, no build |
| `ARCHITECTURE_DOCS/` + `design/showcase/` | 9,914 | 5 of 7 were already 0 bytes |
| dead CSS across 13 sheets | 4,154 | 33 fully-dead families + 539 exact-dead classes |
| generated-CSS pipeline | 4,820 | `atmos.generated.css` had 0 import edges |
| per-file docs for deleted components | 5,367 | + 44 index link lines |
| legacy report renderer | 848 | 32 of 33 symbols unreachable |
| scraper captcha cluster | 410 | removed by AST, not line range |
| orphan frontend components + CSS | 2,700 | GraphPage, data/nav/auth orphans, atmos-ui leaves |
| root junk | 1,389 | + ~8.6 MB of screenshots/stock photos |
| backend micro-dead | ~130 | brain/, memory/, storage/ |
| unused imports | 40 | 10 were `httpx` left behind by the pooled-client migration |

---

## What was REFUTED — the most valuable output

**14 candidates the plan listed as dead are LIVE.** This table is what stops the next pass
re-hunting the same ghosts.

| Candidate | Why it is live |
|---|---|
| `docs/ATMOS_COMPLETE_CODEBASE.md` | **545 lines were the only copy in the repo** |
| `initiatives/ExternalSignals.js` | `Favicon` imported + rendered at 2 call sites |
| `act/CreateTaskModal.js` | live; only the same-named `tasks/` file is dead |
| `atmos-ui/AtmosRoot.js` | used by `atmos-lab` — but **contingent** on decision D12 |
| `ui/dropdown-menu.tsx` | live via `assistant-ui/attachment.tsx` |
| `atmos-ui.local.css` | unimported, but the only source of `.au-list`, rendered in the product |
| `lib/kgGraphLayout.js`, `kgGraphIcons.js` | shared platform libs, 4 live importers |
| `charts_svg.set_accent` | vestigial but called by `executive_template:329` |
| `er_matcher.match_exact_candidates` | live; only the `match_exact` wrapper died |
| `brain/stage2_er._as_vector` | live, and **lifted by name** by a verify tool |
| `rag/engine._ledger` | anti-shadowing import — load-bearing *because* unread |
| 2 verify-tool imports | import-as-assertion: importing it **is** the check |
| `livechat/__init__` ×48 | barrel re-exports; `ruff --fix` would delete the public API |
| `.ntm*`, `.crumb*` CSS | the deleted component's markup is hand-rolled elsewhere |

### The one that would have destroyed content

The plan proves the docs megafile is a *"verbatim concatenation"* by sampling a line from
each source and finding it inside. That measurement is correct — 161 of 169 files are 100%
contained — but it ran in **one direction only**. The reverse test found **545 lines
(chapters 17–18) whose source files never existed**, while `docs/README.md` has always
linked to them. They were extracted first, which also repaired 4 already-dangling links.

**A containment test that runs in one direction cannot establish redundancy.**

---

## Bugs found and fixed on the way

All were **silent** — an enclosing `except` turned each into a plausible wrong answer.

1. **The Measure monitoring daemon had never run.** `NameError` on every tick, reported as
   `[measure-poll] workspace enum failed` — which reads like a database outage. Automatic
   metric tracking never happened; only the manual button worked, which is exactly why
   nobody noticed. Now: `appended 1 reading(s)`.
2. **Semantic code search was off and one wiring change from breaking silently.** Plus a
   row-misalignment that would have attributed every dense score to the wrong chunk, and an
   inert `embed_fn` parameter chain.
3. **Impersonation tokens failed OPEN** for a session-less caller — account takeover from a
   leaked link. *(HIGH)*
4. **A platform-wide shared token could write into any tenant's database.** *(MEDIUM)*
5. **SQL injection in the avatar lookup** — quote-stripping defeated by a backslash. *(MEDIUM)*
6. Non-constant-time secret compare, two permanently-dead branches.

Full detail + 5 items needing a product decision: `cleanup/SECURITY_FINDINGS.md`.

---

## Corrections to the spec

- `CLAUDE.md:12` / `AGENTS.md:39` described `GraphPage.js` as the live Graph section while
  `CLAUDE.md:3269` already said it was dead — **the spec contradicted itself**.
- `CLAUDE.md §0w-k` claimed `is_page_relevant`/`_embed_one` "remain defined but UNUSED".
  Measured: already gone before this campaign.
- Plan S11c LOC (1,119) double-counted an already-deleted file and a live one → real 482.
- Plan S14A's "899 identical lines" → measured 44.9% overlap.
- **There is no CI in this repo**, so "no CI reference" is a vacuous liveness check.
- 5 stale `docs/files/**` claims about `match_exact` / `STAGE_TEMP`.

---

## Verification

Gate after every commit: `py_compile` · `py_imports` · `js_imports` · `css_usage` · route
parity (sha1) · `importall` · 12 source-assertion suites · 3 test scripts · clean-tree check.
Pre-push: `tsc --noEmit` + `next build`.

`next build` runs with `NEXT_DIST_DIR=.next-verify` because a dev server is live — building
over its `.next` 500s the running app in both directions.

**Known-red at baseline (not caused here):** `tools.verify_batch_17` (2 MasterPanel popup
asserts). One `verify_batch_0726` run exited 134 (extension-module SIGABRT under load);
120/120 on two retries.

---

## ⚠️ One thing I got wrong

I used `git add -A` on two commits, which swept **`docs/CARTOGRAPH_RESEARCH.md`** — a file
another process was actively writing during this session — into commits `d689dab` and
`3205db3` as intermediate snapshots.

**No content was lost:** the file did not exist at baseline, and the newest 576-line draft
is intact and uncommitted in the working tree. But two cleanup commits contain unrelated
partial drafts of someone else's document. Later commits stage explicit paths only.

---

## Not done, deliberately

`cleanup/SECURITY_FINDINGS.md` X1–X7: ~700 LOC that is **verified dead** but whose removal
is a product decision or an API change — the scraper's Supabase cluster (public signature),
`matrix_adapter.py` (documented capability), 11 orphan HTTP routes (public API surface),
`livekit_agent/`, and 24 `F841` unused variables.

Also untouched, per the plan's own scope: no structural refactors, no feature-flag
retirement, no ArcadeDB schema pass, and the five §7 decisions (D1/D2/D3/D7/D12).
