# WAVE 1–2 — zero-coupling deletes + orphan frontend files · **DONE**

Branch: `cleanup/2026-08-deadcode` · Commits: 9 · Baseline tag: `deadcode-baseline-2026-08-02`

## What was wrong

Two distinct patterns, no rot:

1. **Superseded-in-place rebuilds.** The `GraphPage → DataGraphView` replacement, the
   2026-07-21 rails → `SectionFilter` migration, the atmos-react → frontend port, and the
   `AccountModal → SettingsPage` move each left their predecessor on disk, still compiling.
2. **Committed artifacts nobody reads** — a 47,936-line docs concatenation, a superseded
   static marketing site, screenshots pasted into the repo root, and a generated CSS
   pipeline whose output has zero import edges.

## What changed

| Cluster | Action | Files | LOC | Commit |
|---|---|---|---|---|
| S9a | root junk (9 screenshots, 2 stock photos, 2 SHA-named 0-byte files, a standalone demo html) | 15 | 1,389 + ~8.6 MB | `3381e49` |
| S9d | `ARCHITECTURE_DOCS/` + `design/showcase/` + v7 design reference | 20 | 9,914 | `1b9faad` |
| S14A | the superseded static site `website/` | 17 | 10,195 | `b06d12f` |
| S12A | KG graph explorer (`GraphPage` + `kg/`) | 4 | 1,422 | `8ddb9b4` |
| S11c | orphan frontend components | 6 | 482 | `69d7216` |
| S13ab | data/nav/auth orphans + surgical CSS excision | 6 + 2 edits | 824 | `59e62c0` |
| S12CD | unconsumed atmos-ui leaves + chat primitives + barrel lines | 6 + 1 edit | 381 | `8071f7d`¹ |
| S10c | dead generated-CSS pipeline | 6 | 4,820 | `8071f7d` |
| S9b | docs mega-duplicate (**after extracting 2 chapters**) | 1 → 2 new | −47,387 net | `f9ea69e` |
| — | **TOTAL** | **~81** | **≈ 76,800** | |

¹ separate commits; see `git log`.

## What was REFUTED — candidates the plan listed as dead that are LIVE

This table is the most valuable part: it is what stops the next pass re-hunting these.

| Candidate | Why it is live | How it was proven |
|---|---|---|
| `initiatives/ExternalSignals.js` | its named export `Favicon` is imported **and rendered** | `HypothesesView.js:47`, `InitiativesPage.js:22` |
| `act/CreateTaskModal.js` (445) | live; only the same-named `tasks/` file is dead | resolved by import **path**, not by name |
| `atmos-ui/AtmosRoot.js` | consumed by `app/atmos-lab/page.js` | but **contingent** — deciding D12 kills it too |
| `ui/dropdown-menu.tsx` (272) | live via `assistant-ui/attachment.tsx` | not the same file as the also-live `ui/Dropdown.js` |
| `docs/ATMOS_COMPLETE_CODEBASE.md` | **545 lines are the only copy in the repo** | reverse-containment test (see below) |
| `atmos-ui/atmos-ui.local.css` | unimported, but the only source of `.au-list`/`.au-tooltip`, rendered in the **product** | `SettingsPage.js:1427` |
| `lib/kgGraphLayout.js`, `lib/kgGraphIcons.js` | shared platform libs, not GraphPage leaves | 4 live importers incl. `DataGraphView` |
| `.ntm*` CSS, `.crumb*` CSS | the deleted component's markup is hand-rolled elsewhere | `act/CreateTaskModal` (40×), `TopBar.js` (9×) |

### The one that would have destroyed content

`DEAD_CODE_CLEANUP_PLAN.md:594` calls the docs megafile a *"verbatim concatenation"* and
proves it by sampling a line from each source file and finding it inside the megafile.
That measurement is correct — **161 of 169 source files are 100% contained** — but it was
run in **one direction only**.

The reverse test asks what the megafile has that no source file does. Answer: **545 lines
across two blocks — chapters 17 and 18 — whose source files `docs/17_*.md` and
`docs/18_*.md` do not exist and never did** (`git log --diff-filter=D` returns empty),
while `docs/README.md:182,:194` and `docs/00_PRODUCT_OVERVIEW_AND_MOATS.md:157` have
always linked to them.

They were extracted to real files first. That also repaired 4 links that were already
dangling. **A containment test that runs in one direction cannot establish redundancy.**

## Corrections to the plan and to the spec

- **`CLAUDE.md:12` and `AGENTS.md:39`** both still described `components/GraphPage.js` as
  the live Graph section while `CLAUDE.md:3269` already said it was dead — the spec
  contradicted itself. Both now point at `components/data/DataGraphView.js`.
- **Plan S11c LOC (1,119) was wrong** — it double-counts `CorrelationsView` (504, already
  deleted before this campaign) and `ExternalSignals` (135, live). Real total: **482**.
- **Plan S14A's "899 lines are identical to the live docs" is wrong** — measured overlap
  is 399 of 888 non-trivial lines (44.9%), so ~5,675 LOC of marketing copy in `website/`
  was *not* duplicated. Deleted anyway (unreferenced, and recoverable from the baseline
  tag), but it is content loss, recorded rather than glossed.
- **There is no CI in this repo** (`.github`, `.circleci`, `.gitlab-ci.yml`, `.travis.yml`,
  `Jenkinsfile`, `azure-pipelines.yml` all absent), so "no CI reference" is a vacuous
  liveness check here. Deployment truth comes from `deploy/Caddyfile` + `deploy.sh`.
- **A dead file was receiving maintenance.** `kg/KgLogoGraph.js` was last modified
  2026-07-15 by the graph-layout work, and `CLAUDE.md §0aq` says the `warmupTicks` split
  was "wired into BOTH". Recent modification is not evidence of liveness.

## Verification

Gate after every commit (`tools/gate.sh`):

| Check | Before | After |
|---|---|---|
| route sha1 | `19fab32e…` (433/427/427) | **identical** |
| `py_imports` | 408 files, 3,022 stmts, 0 unresolved | 0 unresolved |
| `js_imports` | 372 sources, 0 unresolved, 21 orphans | 351 sources, **0 unresolved**, 7 orphans |
| `css_usage` | 43 sheets, 3 orphan | 39 sheets, 1 orphan |
| `importall` | 401 attempted, 0 failed | 0 failed |
| ruff F821 | 6 | **0** |
| source-assertion suites | 12 green (1 known-red) | unchanged |
| `tsc --noEmit` | clean | clean |
| `next build` | 27 pages | **27 pages, compiled successfully** |

`next build` was run with `NEXT_DIST_DIR=.next-verify` because a dev server was live on
the default port — building over its `.next` 500s the running app, in both directions
(§0bd/§0bk). The verify build was removed afterwards and the tree left clean.

## Deferred

- **D12** (`atmos-lab` unauthenticated in production) → `cleanup/SECURITY_FINDINGS.md` N2.
  Note it also gates `AtmosRoot.js`, `atmos-ui/nav/AppShell.js` and 8 atmos-ui exports.
- **F4** (`.au-list`/`.au-tooltip` unstyled) → same file. One import line; not applied
  because it changes rendered output and there is no browser here to confirm it.
