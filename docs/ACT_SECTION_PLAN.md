Verification complete. Here is the final build-ready plan.

---

# ACT — Final Master Build Plan (build-ready)

## How Identify / Validate / Decide work today (and the Act handoff)

PM lifecycle is **Identify → Validate → Decide → Act → Measure**, stored as `initiatives.stage` (canonical enum `identify|validate|decide|act|measure`, with `_STAGE_ALIAS` mapping legacy ids like `decided/acting/launched/measured`). **Identify** and **Validate** are fully built (signal clusters, hypotheses, the investigation that writes `snapshot{root_cause, events, integrations}`, `validate.confidence`, `hypotheses_src[]`); **Decide/Act/Measure** render `<ComingSoon>` today (`InitiativesPage.js:765-767`). A decided initiative already carries everything Act needs **persisted on the `initiatives` doc** — `primary_hyp_id`, `hypotheses_src[]` (`{id,statement,assessment,rationale,evidence_for_n,evidence_against_n}`), `snapshot`, Related/Unrelated `clusters[]`, `source_mix[]`, `problem_statement`, `validate.confidence`. **VERIFIED CODEBASE FACT (build-blocker):** `update_initiative` does `_clean(patch['stage'], STAGES, _norm_stage(existing))` at `initiatives/store.py:499` — it does NOT alias-normalize the *incoming* value, so the frontend's "Proceed to Decide" (which sends `'decided'`) is silently rejected and the stage never advances. This is the first thing Act must fix. Act owns task creation, scheduling, the Gantt, and the auto-bug loop once `stage='act'`; exit to `measure` is another stage patch gated on "all tasks Done, no open bugs."

---

## 0. What this revision changed (critique resolution ledger)

Every critical/high finding is closed below; the per-section text carries the fix. Summary:

| # | Critique | Resolution |
|---|---|---|
| C1 | GitHub has **no** `workflow_runs`/CI stream (verified: only issues/pull_requests/commits/comments/events/releases/repositories) | CI sub-gate is **optional/`unknown` when no CI stream is connected**; GitLab uses its real `pipelines.status`/`jobs.status` (verified present); GitHub CI is a documented future ingest dependency. §4.1 |
| C2 | Per-person availability is **not** a reuse-as-is (`list_events()` returns the whole workspace, `_ooo_clash` filters by `organizer.id` only, `_free_gaps` is single-day minute-of-day) | Earliest-start is reclassified **net-new multi-day availability code** (`act/availability.py`); only the OOO recurrence math (`_ooo_clash`) and `_ev_bounds` are reused. §6.1/§9.4/§14 |
| C3 | KG people-ranking substrate is **empty** in real workspaces (KG lives in global `atmos_kg`, pre-isolation; `who_is` returns not-found) | **role-prior + Act-history are the day-1 drivers**; KG-attribution is a bonus that activates only when a workspace KG exists. §9.3/§9.6 |
| C4 | Sentry version/commit tie may be absent (release-commit linkage permission-gated) | tie is **best-effort**; fall back to time-window + project match alone, label bug "time-correlated, not commit-confirmed." §4.1/§5 |
| C5 | No `users.region`/`timezone` field exists (verified: only avatar/title/bio schemaless) | add explicit schemaless `users.region`; **default `ACT_DEFAULT_REGION` when unset**; drop title-based guessing; design the region input + admin Festival panel. §10 |
| C6 | notify() is client-side; `meetings.store.notify` writes a DB inbox row — bridge undefined | specify the **inbox-poll → `notify()` bridge** (extend the existing `page.js` inbox poll). §12 |
| C7 | Contention is spec'd **PERMANENT** but `compute_color` re-derives it live → auto-clears like blocked | persist a **sticky `sched.contention_seen`**; once set the stripe stays painted. §6.3 |
| C8 | CI-fail silently added as an auto-bug trigger the spec excludes | **CI-fail bounces WITHOUT filing a sub-bug**; auto-bug fires only on QA-Fail / Sentry-fire / human-filed. §5 |
| C9 | Cascade fields mirrored onto writable task docs with no override-rejection | server **strips priority/label/version from the task-update whitelist**; mirror is read-only, re-derived on cascade-change. §2.2/§12 |
| C10 | Gantt "reuses cal-tg" — but cal-tg is a fixed single-day 24h grid, cannot host a multi-week bar chart | Gantt is **specified ground-up** (sticky gutter + horizontally-scrolling date track, swimlanes, virtualization, zoom, SVG arrow overlay). §11 |
| C11 | Multi-state bar legibility unproven; 3 reds indistinguishable; no color-blind treatment | **encoding cap + pattern differentiation (hatch/solid/dotted) + worst-case mock + min-width popover**. §11 |
| C12 | Cross-initiative recompute can't be "one initiative only" | explicit **cross-initiative debounced background recompute boundary**, bounded by `ACT_TASKS_CAP`. §6.5 |
| C13 | Cold/empty/loading/error states largely missing | full **states matrix** per screen. §11.9 |
| C14 | `PageComments` is page-id-keyed against a different store | **thin new `TaskComments`** component (PageComments not reusable as-is). §11.6 |
| C15 | Theme tokens unverified | **VERIFIED:** live `--accent: #1863dc` (dark `#7ba0f0`), `--font-display: "Space Grotesk"` — COHERE is live, the v7-cobalt/Fraunces memory is STALE; bind to tokens regardless. §11 |
| C16 | Canceled-child loophole; timebox-warn vs slip-red conflated; visibility over-broad; manual Tech-start gap; `activity` category | all closed in §5/§7/§11/§12. |

---

## 1. Overview & Placement

### 1.1 Lifecycle position
Act owns `stage='act'`: turning a chosen hypothesis into scheduled, executable work. Gated on `normStage(stage) ∈ {act, measure}`; before that the tab shows a build-sequence launcher.

### 1.2 Two homes (both required)
**Primary — per-initiative `Act` detail tab ("cockpit").** Slotted into `InitiativeDetail`'s body switch where `<ComingSoon label="Act"/>` renders today (`InitiativesPage.js:767`):
```jsx
{tab === 'Act' && <ActTab data={data} members={members} onInitiativeUpdated={setData} />}
```
and `'Act'` is removed from the ComingSoon catch-all. The shared `DetailHeader` renders above it for free.

**Secondary — workspace-level `Act` nav section ("command board")** — a new top-level nav item (sibling of Initiatives/Calendar/Data), a 3-tab shell **Board · Gantt · Triage** sharing the cockpit's view components, differing only by data scope. Required for the inherently cross-initiative features:

| Feature | Why it can't live in one initiative |
|---|---|
| Triage (bugs-only) | Incoming bugs span every initiative |
| Cross-initiative contention | A person's overlapping tasks come from different initiatives |
| Cross-initiative `blocked_by` | A pasted dependency points outside the current initiative |
| Per-person workload / earliest-start | Workload sums across all initiatives |

Ship the cockpit first; add the workspace section in the same release (Triage and contention have nowhere else to live). For v1, Triage and contention are scoped to the workspace section, seeded from per-initiative data.

### 1.3 The Decide → Act handoff
**Decide commit** writes a `decision` object and flips the stage. `decided_by` comes from `active_user()` — **never** the client body:
```
decision = {chosen_hyp_id, chosen_hyp_statement, decision∈{act,defer,reject},
            rationale, confidence_pct_at_decision, threshold,
            decided_by:{id,name}, decided_at}
```

**CRITICAL BUG FIX (do first, verified at `initiatives/store.py:499`).** Apply the alias-normalize on the incoming value, but guard against garbage silently resetting to `identify`:
```python
# initiatives/store.py:499  (the existing line rejects 'decided'/'acting'/etc.)
if "stage" in patch:
    incoming = patch.get("stage")
    norm = _norm_stage(incoming)                       # 'decided'→'decide', 'acting'→'act', etc.
    # _norm_stage maps UNKNOWN garbage to 'identify' — don't let a typo reset the stage:
    is_known = isinstance(incoming, str) and (incoming in STAGES or incoming in _STAGE_ALIAS)
    chosen   = norm if is_known else _norm_stage(existing.get("stage"))
    sets.append("stage=:pstage"); params["pstage"] = _clean(chosen, STAGES, _norm_stage(existing.get("stage")))
```
Without this, Decide→Act never reliably advances. The same `_clean(...)` pattern for type/category/impact is alias-free and left unchanged (correctly scoped to stage only).

**What Act SETS** on entry (`stage='act'`): task creation, scheduling, the Gantt. Exit to `measure` copies the ValidateTab `proceed()` contract, gated on "all tasks Done, no open bugs."

---

## 2. Data Model

**Architectural decision: SEPARATE per-workspace document types for tasks, NOT nested JSON on the initiative doc.** Act has *many* high-write child rows (status flips, auto-bugs) queried/mutated independently; nesting would make every flip a read-modify-write of the whole initiative under `_update_lock` (clobber + contention hazard), and the recursive sub-bug tree *needs* rows for `parent_id IN :ids` BFS. The `initiatives` doc stays owner/anchor (carries `decision` + cascade fields); tasks/comments/history/calendars are separate types keyed by `initiative_id`.

All types live in a new `act/` package following the proven store pattern (`INSERT … CONTENT :doc`, neutral `:p_*` SET params, `target or _active_db() or ARCADE_DB`, per-target `_ready` cache that caches only on *full* success, `_seq()` microsecond ordering, **NO index**, DELETE+INSERT for upsert).

### 2.1 ArcadeDB landmines (honor explicitly)
- **No PATCH** — every mutation is POST/DELETE (CORS allows only GET/POST/DELETE/OPTIONS); a cross-origin PATCH preflight is blocked.
- **A 500 ships without CORS headers** → browser shows opaque "Failed to fetch." Debug by curling the endpoint directly.
- **Reserved column names:** `type`→**`kind`**; `order`→**`position`**; `start`/`end`→**`starts_at`/`ends_at`**; `before`/`after`/`ok`→`*_json`/`success`. SAFE: `status`, `name`, `priority`, `label`, `version`, `position`, `color`, `title`, `description`, `region`.
- **Param-name traps:** a placeholder literally named `:name` before a comma misparses; `:desc` collides with DESC. ALWAYS neutral params (`:p_status`, `:p_prio`, `:p_blk`, `:p_pos`, `:p_s`, `:p_e`).
- **No index → no UPSERT.** Create = INSERT CONTENT; uniqueness enforced in Python under a lock.
- **Read-modify-write of nested lists/dicts** uses the SEPARATE `_update_lock` (NOT `_lock` — non-reentrant; `ensure_schema`/`get_*` hold it → deadlock), re-reading inside the lock (the `apply_file_update` template).
- **Lists persist natively** in INSERT CONTENT and UPDATE SET — no `json.dumps` for `blocked_by`/`cross_flags`.

### 2.2 `initiatives` doc — new fields (dedicated setters, NOT `update_initiative`)
Two new single-field setters on `initiatives/store.py` mirroring `set_hypotheses`, under `_update_lock`:
- **`set_decision(iid, decision)`** → `UPDATE initiatives SET decision=:pdec, updated_at=:pup WHERE id=:id`.
- **`set_act_meta(iid, act_meta)`** → sets `act`, `priority`, `label`, `version`.

```jsonc
"decision": { /* §1.3 */ },
"act": {
  "reporter":     {"id","name","email","initials","avatar"},   // server-derived at decide-time
  "target_date":  "2026-07-05",        // initiative deadline; rollup turns RED when computed completion passes this
  "timebox":      { "start":"2026-06-23", "days":14, "warn":false, "warn_msg":"" },  // PLANNED box (build-time warning)
  "plan_status":  "draft",             // draft|building|scheduled|executing|shipped
  "build_step":   0,                   // 0..7 build-sequence progress
  "schedule_status":"on_track",        // on_track|at_risk|red  (COMPUTED — distinct from timebox.warn)
  "rollup":       { /* §7 computed snapshot */ },
  "decided_by":   {"id","name"}, "decided_at": "..."
},
"priority": "high",     // low|medium|high|critical — CASCADES read-only to every task (NO per-task override)
"label":    "checkout", // CASCADES read-only
"version":  "v2.3"      // versioned as a whole; v2 created HERE, not per ticket
```
`priority`/`label`/`version` are **initiative-level source of truth**; cascade read-only to tasks (mirrored onto the task doc at create for query convenience — see §2.3 / §12 override-rejection). Surface `act`/`decision`/cascade fields in `_shape(detail=True)` only; keep the list shape lean.

**Timebox-warn vs slip-red are DISTINCT (closes C16):** `act.timebox.warn` is set at build time when the *planned* span exceeds `~2 weeks` ("longer flags a warning"); `act.schedule_status='red'` is the *computed* rollup the moment completion passes `target_date`. They render as two different UI signals (§7/§11).

### 2.3 `act_tasks` — tasks AND sub-bugs (one recursive type)
A sub-bug is `kind='subbug'` + `parent_id` set + always Tech, so one type covers unlimited depth.
```jsonc
{
  "id":"act_3f9b2a1c4d5e", "workspace_id":"...", "initiative_id":"in_ab12...",
  "kind":"task",                       // task | subbug  (NOT `type`)
  "parent_id":"",                      // "" top-level; parent task id for a sub-bug (recursive key)
  "root_id":"act_3f9b...",             // denormalized top-of-tree
  "task_ref":"act-3f9a2",              // short ref = "act-"+last5(id); for branch/PR matching (§9.5)

  "title":"...", "description":"",     // markdown
  "flow":"tech",                       // tech | nontech | design (per task)
  "status":"todo",                     // flow-specific (§3) — `status` is SAFE
  "cross_flags":[],                    // subset {blocked, blocked_in_progress, canceled} — orthogonal overlay

  // cascade MIRROR — read-only denorm; initiative is source of truth (server strips these from updates, §12)
  "priority":"high", "label":"checkout", "version":"v2.3",

  "reporter":{...},                    // _owner_fields() at create, server-derived
  "assignee":{},                       // {id,...} | {} — the ONLY client-set person, reassignable

  "dev_hours":8,                       // owner-accepted concrete hours (schedule input)
  "dev_hours_meta":{ "source":"ai", "n_similar":4, "confidence":0.7, "basis":"history",
                     "label":"Based on 4 similar past tasks", "analogs":[...], "overridden":false },
  "actual_hours":0,                    // summed from in_progress spans in state_log; fills at Done

  "blocked_by":["act_99..","act_77.."],// list (siblings OR pasted cross-initiative ids), neutral :p_blk

  "git":{ "branch":"", "pr_url":"", "pr_number":0, "pr_state":"", "commit_sha":"", "merge_sha":"",
          "merged_at":"", "reviewers":[{"id","name"}], "integration":"github", "repo":"owner/repo",
          "ci_available":false },      // ci_available reflects whether a CI stream is connected (C1)

  "gate":{ "entered_at":"", "window_until":"",
           "ci":    {"state":"unknown","run_id":"","checked_at":""},      // unknown|pending|pass|fail  (unknown when no CI stream)
           "sentry":{"state":"watching","issue_url":"","fired_at":"","tie":"none"}, // watching|clean|fired; tie∈none|commit|time
           "qa":    {"required":false,"tester":{},"result":"pending","at":""},
           "bounced":false },

  "sched":{ "starts_at":"","ends_at":"", "planned_starts_at":"","planned_ends_at":"",
            "actual_start":"","actual_end":"",
            "color":"neutral",          // neutral|green|red|blue|orange|red_blocked|red_contention|split
            "split":null,               // null OR [{rule,detail}] vertical stripes
            "cause":null,               // {kind, blocker_id?, blocker_owner?, tickets?[], reason}
            "contention_seen":null,     // STICKY (C7): {tickets[], at} — once set, contention stripe persists
            "lane":0 },                 // per-assignee swimlane index

  "state_log":[],                       // [{state,at,source,evidence}] — receipt per transition; drives actual_hours
  "position":1718900000123456,          // _seq() sort key (NOT `order`)
  "created_at":"...", "updated_at":"..."
}
```

### 2.4 `act_comments`
```jsonc
{ "id":"cmt_7a2f...","workspace_id","task_id","initiative_id",
  "author":{...},                       // server-derived
  "body":"markdown", "system":false,    // system=true → engine-posted (auto-bug, bounce, gate)
  "seq":1718900000999999, "created_at","updated_at" }
```

### 2.5 `act_task_history` (dev-hours learning store — net-new; cold-start empty)
```jsonc
{ "id","workspace_id","initiative_id","task_id",
  "title","description","flow","label","integrations":[],
  "est_hours","actual_hours",           // actual filled at Done
  "embedding":[768d]|null,              // EmbeddingGemma over (title+desc) via the kg_worker embed RPC — null when worker cold
  "assignee_id","completed_at","created_at" }
```

### 2.6 `act_calendars` (festival/holiday seed rows — net-new, region-scoped)
```jsonc
{ "id":"hol_5c1a...","workspace_id","region":"IN","name":"Diwali",
  "date":"2026-11-08","date_end":"2026-11-10","recurring_yearly":false,
  "kind":"festival","created_at","updated_at" }
```
The admin "Festival calendar" panel writes these AND materializes matching `calendar_events` (`all_day+out_of_office+recurrence='yearly'`, schemaless `region`/`is_holiday` props) so they flow through `_ooo_clash` with zero new scheduling code (§10).

### 2.7 Dependencies — `blocked_by` list, NOT an edge table
Dependencies are a `blocked_by` list column (mirrors livechat `member_ids`). Forward edge (dependents of Y) found by an in-Python scan over the **bounded in-initiative task set**: `[t for t in tasks if y in (t.get('blocked_by') or [])]`. Cross-initiative = the same list holding a pasted id resolvable elsewhere. Self/cycle guard: reject id==self on write; the scheduler's topo sort breaks cycles deterministically (lowest `position` keeps the edge). A separate `act_dependencies` edge type is deferred unless edges need their own metadata.

**Cross-initiative reverse-lookup cost (closes a missing-item).** A blocker re-date in initiative A must ripple dependents that may live in initiative B. Without an index, a corpus-wide `blocked_by CONTAINS` scan per recompute is unbounded. **Mitigation:** maintain a small per-workspace **reverse-dependency index doc** `act_revdep` (`{blocker_id: [dependent_ids...]}`, a single schemaless map row, no ArcadeDB index — DELETE+INSERT under `_update_lock` on any `blocked_by` write). The cross-initiative ripple reads this O(1) map to find exactly which initiatives to enqueue, instead of scanning all tasks. Bounded by `ACT_TASKS_CAP`.

---

## 3. The Three Flow State Machines

```
TECH    = todo → in_progress → in_review → merged → verifying → done
NONTECH = todo → in_progress → done
DESIGN  = todo → in_progress → in_review → approved → done

CROSS-STATE FLAGS (orthogonal overlay on any flow): blocked, blocked_in_progress, canceled
```
Flags are NOT status values — "In Progress but Blocked" = `status:'in_progress'` + `cross_flags:['blocked_in_progress']`.

`engine.LEGAL` (`{flow:{from:set(to)}}`):
```python
LEGAL = {
 "tech": {
   "todo":       {"in_progress","canceled"},
   "in_progress":{"in_review","todo","canceled"},
   "in_review":  {"merged","in_progress","canceled"},   # changes requested → back to in_progress
   "merged":     {"verifying"},                          # merge ≠ done
   "verifying":  {"done","in_progress"},                 # gate clear → done; bounce → in_progress
   "done":       {"verifying"},                          # a late bug re-opens → verifying (never stays Done)
 },
 "nontech": {"todo":{"in_progress","canceled"}, "in_progress":{"done","todo","canceled"}, "done":{"in_progress"}},
 "design":  {"todo":{"in_progress","canceled"}, "in_progress":{"in_review","todo","canceled"},
             "in_review":{"approved","in_progress","canceled"}, "approved":{"done","in_review"}, "done":{"approved"}},
}
```
`engine.transition(task, to, *, actor, auto, all_tasks)` validates against `LEGAL`, enforces the no-Done-with-open-child invariant (§5.6), applies side-effects (set git/gate/`sched.actual_*`, append `state_log` receipt), returns `(ok, task, events)`. An illegal transition returns `ok=False` **with a human-readable reason** (surfaced to the PM as a toast, §11.9) — never a silent no-op.

### 3.1 Auto vs Manual (with the manual-Tech-start escape hatch)

| Transition | Trigger | Auto/Manual |
|---|---|---|
| todo→in_progress (Tech) | git **branch** matching the task appears | **AUTO** + **manual override** (see below) |
| todo→in_progress (Non-tech/Design) | assignee clicks Start | MANUAL |
| in_progress→in_review (Tech) | **PR opens** → reviewers notified | AUTO (`pull_requests.state=open`) |
| in_progress→in_review (Design) | designer submits | MANUAL |
| in_review→merged (Tech) | **PR merged** (`merged_at`) — NOT Done | AUTO (`pull_requests.merged_at` / GitLab `merged_at`) |
| in_review→approved (Design) | reviewer approves | MANUAL |
| merged→verifying (Tech) | automatic on merge (window opens) | AUTO (engine) |
| verifying→done (Tech) | gate clears (§4) | AUTO + manual QA tap |
| verifying→in_progress (Tech) | auto-bug / QA Fail / Sentry fires (§5) | AUTO |
| in_progress→done (Non-tech), approved→done (Design) | owner/assignee marks done | MANUAL |
| any → canceled (flag) | owner cancels | MANUAL |

**Manual Tech-start (closes C16 missing-item).** Auto-In-Progress fires only on a matching branch (§9.5). For a workspace with **no git integration connected**, or a dev whose branch doesn't carry the ref, the task would be stuck in `todo`. So a Tech task ALSO exposes a manual **"Start"** action (`todo→in_progress`) in the drawer/board, clearly secondary to the auto path. When auto-state is off (no integration), a banner explains "auto-states off — set status manually" (§11.9). The `git` context still attaches if/when a matching signal later appears.

AUTO transitions read the **raw `integration_raw` payload** for github/gitlab/sentry (no brain run needed) via the §9.5 intake.

---

## 4. The Verifying Gate (Tech only)

Entered automatically on `merged → verifying`: engine sets `gate.entered_at=now`, `gate.window_until = now + ACT_SENTRY_WATCH_HOURS` (default 24), computes `qa.required`. Both gates green AND no open child → Done.

### 4.1 Automated gate — **CI is OPTIONAL by data availability (closes C1)**
**VERIFIED:** GitHub seeded streams are `issues/pull_requests/commits/comments/events/releases/repositories` — there is **no `workflow_runs`/`check_runs` stream**, so GitHub CI cannot be computed. GitLab DOES seed `pipelines` + `jobs` (verified). Therefore:

- **CI sub-gate:**
  - **GitLab repo:** `gate.ci` from `pipelines.status` for the merge commit / MR head (`status=='success'`→pass; `failed`/`canceled`→fail), optionally refined by `jobs.status`.
  - **GitHub repo (no CI stream):** `gate.ci.state='unknown'` and the CI sub-gate is **skipped** (treated like the absent QA gate). `git.ci_available=false` and the Verifying panel shows "CI not connected — gate is Sentry-only."
  - GitHub CI is a **documented future ingest dependency**: adding a `workflow_runs` stream to `integration_streams` + a field schema later flips `ci_available` true with zero gate-logic change.
- **Sentry window:** `gate.sentry.state` starts `watching`. Fires `fired` when a `sentry.issues` row has `firstSeen ∈ [entered_at, window_until]` AND (`isUnhandled` OR `level ∈ {error,fatal}`).
  - **Version/commit tie is BEST-EFFORT (closes C4):** if `sentry.releases` carries commit linkage that matches `version`/`merge_sha`, set `gate.sentry.tie='commit'`; **otherwise fall back to time-window + project match alone**, set `tie='time'`, and label the resulting bug **"time-correlated, not commit-confirmed."** Never assert causality the data doesn't support.
  - Window elapses with no qualifying fire → `clean`.

```python
def automated_clear(v):
    ci_ok = v["ci"]["state"] in ("pass","unknown")   # unknown (no CI stream) does not block
    return ci_ok and v["sentry"]["state"]=="clean"
```

### 4.2 Human QA gate (only if a QA role exists)
`qa.required` computed at entry: **true iff the workspace has ≥1 QA-capable member.** There is no dedicated QA role in the 9-permission catalog, so QA-capability resolves as: title contains `qa`/`quality`/`test`, OR the member holds the designated QA permission (`ACT_QA_PERMISSION`, default `run_investigations`). **Recommended long-term (§16):** add a real `qa` permission to `auth/roles.py`. No QA-capable member → `qa.required=false` (automated-only). Otherwise the gate holds for a Pass/Fail tap; one member is notified.

`human_clear = (not qa.required) OR qa.result=='pass'`.

### 4.3 Resolution
```python
def evaluate_verify(task):
    v = task["gate"]
    if task["status"]!="verifying": return ("noop", task)
    if v["ci"]["state"]=="fail":      return ("bounce_ci",  _gate_fail(task,"ci"))     # bounce, NO auto-bug (C8)
    if v["sentry"]["state"]=="fired": return ("bounce_bug", _gate_fail(task,"sentry"))  # bounce + auto-bug
    if v["qa"]["required"] and v["qa"]["result"]=="fail": return ("bounce_bug", _gate_fail(task,"qa"))
    if automated_clear(v) and human_clear(v):
        if has_open_child(task): return ("hold_open_child", task)   # green but a child bug open → stay verifying
        return ("done", _set_status(task,"done"))
    return ("hold", task)
```
Outcomes: `done`, `bounce_ci` (→ in_progress, gate-blocker surfaced, **no sub-bug**), `bounce_bug` (→ auto-bug + in_progress), `hold`, `hold_open_child`. Re-entry from a late bug re-runs the gate with a **fresh** Sentry window — never jumps straight to Done.

---

## 5. The Auto-Bug Loop (differentiator #1)

**Triggers (SPEC-TIGHT, closes C8):** Sentry fires in window · human QA Fail · a human files a bug on a task · a tool reporting a regression tied to the task's branch/PR/commit. **CI-fail is NOT an auto-bug trigger** — it bounces the task to `in_progress` and surfaces as a gate-blocker only.

### 5.1 File the sub-bug
```python
def file_auto_bug(parent, *, source, evidence, actor=None):
    assert parent["flow"]=="tech"                 # only Tech carries git context
    bug = create_task({
       "initiative_id": parent["initiative_id"], "kind":"subbug",
       "parent_id": parent["id"], "root_id": parent["root_id"], "flow":"tech",
       "status":"todo", "title": _bug_title(source, evidence), "description": _bug_body(evidence),
       "assignee": parent["assignee"],            # AUTO-ASSIGNED to who shipped it
       "reporter": actor or {"id":"system","name":"Act auto-bug"},
       "git": {k: parent["git"][k] for k in ("branch","pr_url","integration","repo")},
       "dev_hours": _bug_hours_estimate(parent, evidence),
       "visibility": "scoped",                    # assignee + initiative owner + view-permission — NOT workspace-wide (C16)
    })
    add_comment(parent["id"], system=True,
        body=f"🐞 Auto-bug **{bug['task_ref']}** filed from {source}"
             + ("" if evidence.get("tie")=="commit" else " (time-correlated, not commit-confirmed)")
             + ". Parent bounced out of Verifying.")
    notify_assignee(bug); notify_owner(bug)        # visible to assignee + initiative owner (not private)
    activity.record("act.bug_filed", target_type="act_task", target_id=bug["id"],
                    meta={"parent":parent["id"],"source":source})
    return bug
```
**Visibility = `scoped` (closes C16):** assignee + initiative owner + anyone with view permission — honoring "not private" without broadening to workspace-wide.

### 5.2 Parent bounces OUT — and the assignee actively resumes (closes C16 half-honor)
```python
def bounce_parent(parent, bug, all_tasks):
    if parent["status"]=="verifying":
        parent = transition(parent,"in_progress",actor="system",auto=True,all_tasks=all_tasks)[1]
    elif parent["status"]=="done":
        parent = transition(parent,"verifying",actor="system",auto=True,all_tasks=all_tasks)[1]  # open-child invariant holds it here
    parent["sched"]["color"]="red"
    parent["sched"]["cause"]={"kind":"regression","child":bug["id"]}                # red-trailing on Gantt in BOTH paths
    parent["gate"]["entered_at"]=""                                                  # reopens fresh on re-entry
    # the OPEN sub-bug drives the active-work signal so the assignee resumes work, regardless of parent state:
    bug = transition(bug,"in_progress",actor="system",auto=False,all_tasks=all_tasks)[1] if bug["status"]=="todo" else bug
    update_task(parent); update_task(bug); recompute_gantt(parent["initiative_id"])
    return parent, bug
```
So the regression's red-trailing renders on the parent in **both** the verifying-parent and done-parent cases, and the assignee is pulled into active work via the sub-bug.

### 5.3 Recursion
A bug is a full Tech task → can spawn its own sub-bugs (`parent_id` chain, unlimited depth). Each level bounces ITS parent if that parent was in/past Verifying. Guarded by a `seen` set in every tree walk.

### 5.4 Closure ripples UP — with full re-entry freshness (closes a missing-item)
```python
def on_task_closed(task, all_tasks):     # called when a task reaches done|canceled
    pid = task.get("parent_id"); parent = get_task(pid) if pid else None
    if not parent or has_open_child(parent, all_tasks): return   # siblings still open → wait
    if parent["flow"]=="tech" and parent["status"] in ("in_progress","verifying"):
        parent = transition(parent,"verifying",actor="system",auto=True,all_tasks=all_tasks)[1]
        parent["gate"]["entered_at"]=now()                                      # FRESH window
        parent["gate"]["sentry"]={"state":"watching", "window_until": now()+ACT_SENTRY_WATCH_HOURS, ...}
        parent["gate"]["ci"]={"state":("unknown" if not parent["git"]["ci_available"] else "pending"), ...}
        parent["gate"]["qa"]["required"]=_qa_required_now()                     # RE-EVALUATE (a QA member may have left)
        if parent["gate"]["qa"]["required"]:
            parent["gate"]["qa"]={"required":True,"tester":{},"result":"pending","at":""}
            notify_qa_member(parent)                                            # RE-NOTIFY the tester
        add_comment(pid, system=True, body="✅ Last child closed — re-entering Verifying (fresh gate).")
        update_task(parent); recompute_gantt(parent["initiative_id"])
        on_task_closed(parent, all_tasks)                                       # ripple further up
```
"RE-ENTERS its own Verifying, never jumps to Done." QA-capability and the tester notification are re-evaluated each cycle (no stale gate).

### 5.5 Helpers + the **canceled-child loophole fix (closes C16)**
```python
def open_children(task, all_tasks): return [t for t in all_tasks if t.get("parent_id")==task["id"] and not _is_closed(t)]
def _is_closed(t): return t["status"]=="done" or "canceled" in t["cross_flags"]
def has_open_child(task, all_tasks): return bool(open_children(task, all_tasks))
```
**A canceled sub-bug does NOT silently clear the Done gate.** Canceling a sub-bug requires an explicit owner action with a reason; `transition(bug,"canceled")` posts a system comment on the parent ("sub-bug X canceled — regression dismissed by <owner>") and `recompute_gantt` re-evaluates the parent's gate. The parent then re-enters its own Verifying (fresh window) rather than jumping to Done — so a cancel is a *deliberate, logged* dismissal, never a back-door to Done with an unresolved regression.

### 5.6 The invariant — single chokepoint
```python
def transition(task, to, *, actor, auto, all_tasks):
    if to=="done" and has_open_child(task, all_tasks):
        return (False, task, [{"kind":"blocked_by_child","reason":"Open child bug must close first"}])
    ...
```
Every path to Done goes through `transition`, so the invariant is structural; the gate's `hold_open_child` is the cooperative counterpart.

---

## 6. The Self-Computing Gantt Engine (differentiator #2)

A pure, deterministic (no-LLM) function `schedule(act_meta, tasks, people_busy, calendars) -> tasks_with_sched`. Same inputs → same dates+colors. On-write synchronous, scoped to the one initiative for the common case (bounded task count → "computes instantly"), plus a debounced background sweep for time-driven and cross-initiative changes (§6.5).

### 6.1 Working-hours + per-person availability — **net-new (closes C2)**
```python
WORK_DAY_HOURS = ACT_WORK_DAY_HOURS    # 8
WORK_START_MIN = ACT_WORK_START_MIN    # 540 (09:00)
WORK_DAYS      = {0,1,2,3,4}           # Mon..Fri; weekends → orange
```
**`act/availability.py` is NEW multi-day code** — the existing engine cannot do this:
- **VERIFIED:** `calevents.list_events()` returns the WHOLE workspace with no per-user filter; `_ooo_clash` filters OOO by `organizer.id` only; `_free_gaps` operates on minute-of-day within `[0,1440]` for ONE day. None of these is a per-person multi-week availability source.
- **REUSED verbatim:** `_ev_bounds(e)` (event bounds) and the OOO **recurrence math** inside `_ooo_clash` (call it as a predicate per candidate event).
- **NEW:** `person_busy_intervals(uid, window)` = filter `list_events()` to events where `organizer.id==uid` OR the person is a guest/RSVP attendee, expand recurring OOO via the reused `_ooo_clash` logic, merge with that person's in-flight + queued Act task windows, and add region festivals (§10). This produces the merged multi-day busy set the scheduler consumes. `_free_gaps`/`suggest-slots` are **NOT** reused for earliest-start.

The atomic op "add N dev-hours starting at T, skipping non-working time":
```python
def advance_hours(start_dt, hours, person, busy):
    remaining = hours*60; cur = _next_working_minute(start_dt, person); skipped=[]
    while remaining > 0:
        day_end  = _working_day_end(cur)
        obstacle = _next_obstacle(cur, busy)           # nearest of busy/OOO/festival/weekend from person_busy_intervals
        usable   = min(day_end, obstacle.start) - cur
        take = min(usable, remaining); cur += take; remaining -= take
        if remaining <= 0: break
        nxt = _next_working_minute(obstacle.end if obstacle else _next_day_start(cur), person)
        skipped.append((cur, nxt, obstacle.kind if obstacle else "off_hours")); cur = nxt
    return cur, skipped
```

### 6.2 Scheduler
```python
def schedule(act, tasks, people_busy, calendars):
    order = topo_order(tasks)            # Kahn; cycle → break the higher-position back-edge deterministically
    by_id = {t["id"]: t for t in tasks}; lane_free = {}; box_start = parse(act["timebox"]["start"])
    for tid in order:
        t = by_id[tid]
        if "canceled" in t["cross_flags"] or t["status"]=="done": _pin_actual(t); continue
        person = t["assignee"] or UNASSIGNED
        busy   = people_busy.get(person["id"], [])
        dep_end     = max([resolve(d)["sched"]["planned_ends_at"] for d in t["blocked_by"]] or [box_start])
        person_free = lane_free.get(person["id"], box_start)
        est         = max(dep_end, person_free, box_start)
        eff_hours   = t["actual_hours"] if t["status"] in RUNNING else t["dev_hours"]   # in-flight grows the bar
        end, skipped = advance_hours(est, eff_hours, person, busy)
        t["sched"]["starts_at"], t["sched"]["ends_at"] = est, end
        lane_free[person["id"]] = end
        t["sched"]["color"], t["sched"]["split"], t["sched"]["cause"] = compute_color(t, est, end, dep_end, person_free, skipped, by_id)
    return tasks
```
`RUNNING = {in_progress, in_review, merged, verifying}`. A blocker id resolves via `get_task(id)` regardless of initiative.

### 6.3 The color-state machine — with **sticky contention (closes C7)**
```python
def compute_color(t, est, end, dep_end, person_free, skipped, by_id):
    stripes = []
    # 1. RED LEADING — BLOCKED (waiting on a blocker). CLEARS on unblock (re-derived each pass).
    open_blk = [resolve(d) for d in t["blocked_by"] if not _is_closed(resolve(d))]
    if t["status"]=="todo" and open_blk:
        b = open_blk[0]; stripes.append(("red_blocked", {"kind":"blocked","blocker_id":b["id"],"blocker_owner":b["assignee"].get("name")}))
    # 2. RED LEADING — CONTENTION. PERMANENT once seen — persist sticky state.
    contending_now = (est > dep_end and person_free > dep_end and est == person_free)
    if contending_now and not t["sched"].get("contention_seen"):
        eating = _tickets_running_for(t["assignee"], at=est)
        t["sched"]["contention_seen"] = {"tickets":[x["id"] for x in eating], "at": est.isoformat()}  # STICKY
    if t["sched"].get("contention_seen"):                                                # paint even after the eater clears
        stripes.append(("red_contention", {"kind":"contention","tickets": t["sched"]["contention_seen"]["tickets"]}))
    # 3. BLUE — slip window (expected vs real start)
    if t["sched"]["actual_start"] and parse(t["sched"]["actual_start"]) > est:
        stripes.append(("blue", {"kind":"slip","expected":est,"real":t["sched"]["actual_start"]}))
    # 4. RED TRAILING — overrun / extended / regression bounce
    is_regression = t["sched"].get("cause",{}).get("kind")=="regression"
    if (t["actual_hours"] > t["dev_hours"]) or is_regression:
        stripes.append(("red", {"kind":"regression" if is_regression else "overrun"}))
    # 5. GREEN TRAILING — early finish/start
    if t["status"]=="done" and t["sched"]["actual_end"] and parse(t["sched"]["actual_end"]) < end:
        stripes.append(("green", {"kind":"early"}))
    # 6. ORANGE — OOO/weekend/festival pushed remaining hours forward
    if any(k in ("ooo","festival","weekend","off_hours") for (_,_,k) in skipped):
        stripes.append(("orange", {"kind":"calendar","spans":skipped}))
    if not stripes:    return ("neutral", None, None)
    if len(stripes)==1:return (stripes[0][0], None, stripes[0][1])
    return ("split", [{"rule":s[0],"detail":s[1]} for s in stripes], stripes[0][1])   # vertical stripes
```

| State | Color | Geometry | Clears? | Names |
|---|---|---|---|---|
| early finish/start | green trailing | fills freed time at the right | — | — |
| overrun / extended / regression | red trailing | grows RIGHT; dependents slide | — | regression child id |
| slip (expected vs real start) | blue | gap before the bar | resolves on start | expected→real |
| blocked (waiting) | red leading | left edge | **CLEARS on unblock** | blocker + owner |
| contention (stuck elsewhere) | red leading | left edge | **PERMANENT (sticky)** | the original eating tickets |
| both blocked+contention | **split** | bar splits vertically, each stripe its rule | per-rule | both |
| OOO/weekend/festival | orange | inserted span inside the bar | pushes part-2 right | the span kind |

### 6.4 Dependency + contention + serialize propagation
- **Blocker within deadline** → dependent `est = blocker.planned_ends_at` (`dep_end`).
- **Blocker deadline passes, no update** → `blocker.planned_ends_at < now` and not closed → dependent FREEZES with **`red_blocked` (the red-LEADING nub — reconciles the spec's "red-start" term; it is NOT the blue slip-gap, closes a missing-item)**.
- **Blocker re-dated** → recompute off the new end, KEEP `red_blocked`, move forward.
- **Same dev, overlapping** → auto-serialize via `lane_free`; the later task gets sticky `red_contention` naming the in-progress tickets.
- **OOO mid-task** → `advance_hours` skips the span → bar splits (orange), part-2 pushed by exactly the hours missed.
- **Weekend/festival** → same orange mechanism.

### 6.5 Recompute triggers + **cross-initiative boundary (closes C12)**
**In-initiative (synchronous, request-path):** task create/delete · `dev_hours` · `blocked_by` · assignee change · any status transition · auto-bug bounce · a calendar/OOO/festival change touching an in-initiative assignee. One cheap pass over the bounded set.

**Cross-initiative (debounced background sweep, NOT request-path):** when a blocker's **dates** change OR a **person's lane** changes (a person whose tasks span initiatives), use the `act_revdep` map (§2.7) to find every initiative containing a dependent or a co-assigned task, and **enqueue a debounced recompute** (coalesced per initiative, bounded by `ACT_TASKS_CAP`) on the background sweep. This keeps the request path O(one initiative) while still rippling correctly across initiatives. The sweep also handles purely time-driven changes (a blocker deadline passing with no edit).

---

## 7. Initiative Rollup + Critical Chain

Computed at the end of every `recompute_gantt`, persisted into `act.rollup`.
```python
def rollup(act, tasks):
    completion = max([parse(t["sched"]["ends_at"]) for t in tasks if not _is_closed(t)] or [act["timebox"]["start"]])
    target = parse(act["target_date"]); red = completion > target
    span_days = working_days_between(act["timebox"]["start"], completion)
    box_warn = act["timebox"]["warn"]                       # PLANNED-timebox warning (build-time) — distinct from `red`
    return {"computed_completion": completion.isoformat(), "target_date": act["target_date"],
            "state": "red" if red else ("at_risk" if box_warn else "on_track"),  # red == COMPUTED slip; at_risk == planned box too long
            "overrun_days": max(0,(completion-target).days), "timebox_warn": box_warn,
            "critical_chain": critical_chain(tasks) if red else [],
            "counts": _status_counts(tasks),
            "open_bugs": len([t for t in tasks if t["kind"]=="subbug" and not _is_closed(t)])}
```
The header turns RED the moment `computed_completion > target_date` (propagated via the `setData`/`onInitiativeUpdated` callback so `DetailHeader` re-renders). **`timebox_warn` (planned span > ~2 weeks at build time) is a separate amber signal** from the computed `red` (closes C16). `critical_chain` walks backward from the latest-finishing task through `sched.cause`: a `blocked`/`regression` cause hops to the blocker/child; a `contention` cause hops to the eating ticket; else the latest-ending blocker. Reversed → root cause first → … → the late task, e.g.:
`[ "Promo schema (Priya, overran 6h→11h)" → blocks → "Checkout API (Sam, waited)" → contention → "Sam also on AT-902" → verify gate held by open bug ]`. Surfaced as the rollup RED banner's "what broke the deadline" trail; clicking a node highlights that bar.

---

## 8. The Build Sequence (7 steps)

When `stage='act'` with no tasks, the cockpit body is a **`<BuildWizard>`** — a tall card with a left vertical step rail (current=accent, done=check, pending `--ink-4`) and a right pane, sticky footer **Back** + **Continue** (disabled until the step is valid). Mirrors the proven scrape elicit-wizard stepper.

1. **AI drafts the task list** — `POST /api/act/{iid}/draft-tasks` once on enter. Editable rows (title, AI flow-type chip, rationale tooltip showing `derived_from`, trash, +Add). Banner: "AI drafted N tasks from your investigation." **Failure/empty state:** draft returns 0 or the LLM errors → a "Couldn't draft tasks — Retry / Start blank" panel (§11.9), never a blank dead-end.
2. **Owner finalizes** — reorderable (drag, `position` via `_seq()`), flow-type via reused `<Dropdown>` (never raw `<select>`). Continue persists via bulk create.
3. **Dev-hours** — per task a numeric stepper prefilled with the AI rec + the **confidence chip**: "based on 7 similar past tasks" (`--ink-3`), cold-start "estimate · no past analogs yet" (`--warning`), or "you set" when edited. Hover → nearest analogs. Initiative-total footer.
4. **Blocked-by / dependencies** — per task a `<Dropdown>` of sibling tasks + a free-text "paste a task ID for cross-initiative" input. Selected blockers = removable chips. Client cycle detection refuses a loop with a `toast()`. Clicking a task highlights its blockers (preview here; real highlight in the Gantt).
5. **AI people-ranking (skill, best→worst)** — per task a ranked candidate list: rank index, `<Avatar>`, name + role, a skill-fit bar, a why-tooltip. v1 driver is role-prior + Act-history + (if a workspace KG exists) activity-attribution, **clearly labeled** (§9.3/§9.6).
6. **Hover-person earliest-start** — hover a candidate → a rich popover computing earliest start given workload + OOO + festivals (via `act/availability.py`): the date, the contention reason, OOO ("OOO Jul 3–5 festival"), and the tradeoff line ("Expert skill 0.82 · later" vs "Free now · skill 0.41"). **UX discipline (closes C-UX):** the hover fires a per-candidate server call → it is **debounced (250ms), shows a skeleton, caches per (uid,hours) for the wizard session, and has a timeout/error fallback** so hovering 8 candidates never fires 8 slow uncached calls.
7. **Assign → Gantt computes** — click a candidate to assign; the wizard slides into the Gantt with bars resolving (`POST .../schedule`). `build_step→7`; `plan_status='scheduled'`.

---

## 9. AI & Automation

**Contract for every AI call:** model `openai/gpt-oss-120b` via `_nvidia_complete()` (temp=0, `reasoning_effort='low'`, `seed=ACT_DRAFT_SEED`); demand strict JSON + parse defensively (gpt-oss emits markdown tables); **cache stable artifacts** on a deterministic key to `~/.cache/atmos_kg/act_*.json` (gpt-oss is not byte-reproducible) and **freeze on owner-accept**; two number classes — *estimates* always show their confidence basis, *facts* come from grounded tools with receipts. The LLM proposes; the owner disposes; deterministic math computes the schedule.

### 9.1 Task drafting (ships complete day 1)
One call fed `hypotheses_src` (only `likely`/`possible`), `decision.chosen_hyp_statement`, `snapshot.events`+`integrations`, Related `clusters`+`source_mix`. The prompt forbids inventing any integration/service not in `snapshot.integrations`; emits `{title, flow_type, rationale, derived_from, suggested_label, touches_integrations}` per task. A **deterministic flow-type backstop** corrects obvious cases (`touches {github,gitlab,sentry}`→`tech`; design vocabulary + no dev integration→`design`). Cached on `(iid, hypotheses_v, decision.decided_at)`; held in UI state until finalize (re-draft is free, non-destructive).

### 9.2 Dev-hour recommendation (cold-start aware; worker-down degrades)
```python
def recommend_hours(task):
    hist = list_history(flow=task.flow)
    if not hist or all(h.actual_hours is None for h in hist): return cold_start(task)
    qvec = kg_worker_embed(task.title+" "+task.description)              # NEW embed RPC; None if worker cold/down
    if qvec is None: return cold_start(task, note="similarity unavailable")  # DEGRADE to heuristic (C-missing)
    near = sorted([(cosine(qvec,h.embedding),h) for h in hist if h.actual_hours and h.embedding], reverse=True)
    near = [h for c,h in near if c >= ACT_SIM_FLOOR][:ACT_SIM_TOPK]      # floor 0.55, top 8
    if not near: return cold_start(task)
    return {"rec_hours": round(median([h.actual_hours for h in near]),1), "basis":"history",
            "n_similar": len(near), "confidence": band(len(near)), "label": f"Based on {len(near)} similar past tasks"}
```
**Cold-start:** never fabricate "based on N." Deterministic heuristic seed (`ACT_BASE_HOURS={tech:8,design:6,nontech:4}`, ×1.5 if ≥2 integrations, ×1.25 if from a `likely` hypothesis, ×0.75 for spikes), optionally LLM-refined with an explicit "no historical analogs" instruction, badged "Estimate — no similar past tasks yet", `confidence:'low'`, `n_similar:0`, cached. **The `embed_text` RPC is added to the resident `kg_worker`** (SYSTEM-python3.12, torch+EmbeddingGemma already loaded there); **if the worker is cold/down the estimate degrades to the heuristic** (never blocks the wizard). `act_task_history` row written at finalize, `actual_hours` updated at Done (summed from `in_progress` spans in `state_log`).

### 9.3 People skill-ranking — **role-prior + history are day-1 (closes C3)**
Candidate pool from `GET /api/team .members[]`, filtered to buildable roles. **VERIFIED reality:** in a fresh workspace the KG is EMPTY (the 3663-node KG lives in global `atmos_kg`, pre-isolation), so `who_is` returns "not found." Therefore the day-1 drivers are:
- **role_prior + Act-history (primary day-1):** match the member's `role`/`title` to the task `flow` (engineer→tech, designer→design, PM/ops→nontech) + cosine of their completed `act_task_history` to the task (0 until history fills). This is the real default, **not a tie-break**.
- **connected_data_affinity (bonus, only when a workspace KG exists):** "who touched the most related work" from `evidence_tools.breakdown(filters, by='actor')` (the verified `actor` dim regex matches `author|assignee|reporter`) / `kg_who_is`, scoped to the initiative's integrations + entities — **clearly labeled "activity-based (touched related work)"**, and SKIPPED with a one-line "no workspace data yet" note when the KG/breakdown returns empty.

Score = `w1·role_prior + w2·history_affinity + w3·data_affinity` (`ACT_SKILL_W` default `(0.4,0.4,0.2)`; data weight only contributes when substrate exists). The ORDER is deterministic from these numbers; an optional `_nvidia_complete` pass writes only the human-readable *why* per person (math decides, LLM names). All-zero → fall back to role+seat order, badged **"No work history yet — ranked by role."** §9.6 marks the substrate honestly.

### 9.4 Earliest-start — net-new multi-day, grounded, never hallucinated (closes C2)
Built on `act/availability.person_busy_intervals` (§6.1): the person's in-progress+queued Act hours (workload-first serialization → "same dev overlapping → AUTO-SERIALIZE") + their `calevents` busy+OOO intervals (recurrence via the reused `_ooo_clash` predicate) + region festival blocks → merged → `advance_hours` finds the first gap ≥ task_hours across days/weeks. `suggest-slots`/`_free_gaps` are **not** used (single-day). Provably non-hallucinated (every interval is a real event/OOO/festival row).

### 9.5 Auto-state wiring — poll-first; webhooks documented as deployment-blocked (closes C1/§missing)
Signals are REAL but arrive via **batch cursor-poll into `integration_raw`** — no webhook receiver, no realtime push, and (verified) the dev server runs on **localhost with no public ingress**, so external git/sentry webhooks are effectively **non-deliverable today**. So:

- **Task↔git mapping:** each Tech task carries `task_ref="act-"+last5(id)` (displayed with a copy button). A signal matches by regex `ACT_TASKREF_RX = act-([0-9a-f]{5})` on `head_branch`/PR title/commit message; **fallback** = EmbeddingGemma fuzzy match ≥ `ACT_GIT_FUZZY_FLOOR` (0.60) → **owner-confirmed in Triage, never auto-bound** when ambiguous. **Hard dependency flagged:** auto-In-Progress only fires when a branch carries the ref OR the fuzzy match confirms — the manual Start path (§3.1) covers branches that don't follow the convention.
- **Phase 1 — fast poll (ships now, zero setup):** a 60s loop. **It runs OUTSIDE a request context, so it has NO auth contextvar (closes C-low):** the loop **enumerates workspaces with open Tech tasks**, and for each reads that workspace's raw/KG DB **by name** using the ingest `db.py` `kg_q`/`cmd-on-target` pattern (NOT the request contextvar). For each it reads the latest `integration_raw` rows for the github/gitlab/sentry streams directly (no brain run) → `match_to_task` → `apply_transition`.
- **Phase 2 — webhooks (additive, deferred):** `POST /api/act/hooks/{git|sentry}` with per-workspace HMAC verify (auth-gate bypass like `ATMOS_INTERNAL_TOKEN`, workspace-scoped). **DEFERRED until a public ingress exists** (tunnel/reverse-proxy) — documented, not day-1. Webhook and poll are interchangeable producers into the **same reducer** `apply_transition` (deterministic, receipt-carrying into `state_log`). The Sentry-fire path calls `file_auto_bug` (§5).
- **Empty-state gate:** P3 features check "has this workspace synced github/gitlab/sentry?" — if not, Tech auto-states are off and a banner says "Connect a git integration to enable auto-states" (§11.9).

### 9.6 Cold-start honesty matrix (corrected)
| Facet | Substrate day 1? | v1 behavior | Improves when |
|---|---|---|---|
| Task drafting | Yes (investigation persisted) | full grounded LLM draft, cached | — (ships complete) |
| Dev-hours | No history | heuristic+LLM, "no analogs yet", n=0; degrades if worker cold | `act_task_history.actual_hours` fills |
| Skill ranking | **None day-1 (KG empty until in-workspace brain run)** | **role-prior + Act-history**; KG-attribution is a bonus that activates only with a workspace KG | Act history + in-workspace brain run |
| Earliest-start | Yes (calevents + new availability code) | full grounded compute | — |
| Auto-state/bug | Signals yes **only if synced**; intake no | 60s poll over per-workspace `integration_raw`; banner when no git integration | sync + (later) webhook ingress |
| Festivals | No seed, **no region field** | warn-on-missing; `ACT_DEFAULT_REGION` default; admin seeds | admin populates per-region |

---

## 10. OOO + Festival Calendar (+ region source + the festival-fallback safeguard)

OOO is a first-class `out_of_office` field on `calendar_events`, recurrence-expanded by the reused `_ooo_clash` logic. The scheduler renders any `out_of_office=true` row as an **orange OOO bar** and blocks earliest-start through `act/availability.py`.

**Region source — net-new (closes C5/C-UX).** **VERIFIED:** there is NO `users.region`/`timezone` field (only schemaless `avatar`/`title`/`bio`). So:
- Add a schemaless **`users.region`** (written like `users.title`) via a new `auth/store.set_region(uid, region)` + a region picker in **onboarding ProfileSetup** and **Settings → Profile** and the **Team** member row (owner-editable).
- Until a member sets it, region defaults to **`ACT_DEFAULT_REGION`** (default `US`). **No title-based guessing.**

**Festivals = ordinary `calendar_events`** (`all_day+out_of_office+recurrence='yearly'`, schemaless `region`/`is_holiday`), seeded per-workspace by an **admin "Festival calendar" panel** — fully specified, not one sentence:
- A **region selector** + a **holiday CRUD table** (name · date / date-range · recurring-yearly toggle · delete) writing both `act_calendars` and the materialized `calendar_events`.
- **Empty state:** "No festivals set for [region] — add one, or the schedule uses working-days + weekends only."
- Festivals auto-draw as orange bars and block availability via the reused OOO path; weekends are deterministic (workspace-configurable workweek), painted orange, hours pushed forward.

**Safeguard #1 (festival fallback — warn, don't guess):** when the scheduler spans a window for a person whose **resolved region has zero festival rows**, it does NOT invent holidays — it computes off working-days+weekends and emits a non-blocking amber warning **"No festival calendar set for [region]"** (the `[region]` is the member's explicit `users.region` or `ACT_DEFAULT_REGION`), surfaced as an `act-warn` chip on the Gantt and rollup, dismissible per-session. Never a silent miscompute.

---

## 11. Layout & Screens

### 11.0 Theme — VERIFIED live tokens (closes C15)
**VERIFIED against `frontend/app/design-system.css`:** the LIVE theme is **COHERE / Mission-Control** — `--accent: #1863dc` (light) / `#7ba0f0` (dark), `--font-display: "Space Grotesk"`. **The v7-cobalt (#2a40d0) + Fraunces memory entry is STALE** — do NOT use it. **RULE: bind every `act-*` style to design tokens (`--accent`, `--font-display`, `--canvas`, `--ink-*`, `--hairline`, surface vars) — never hardcode a hex or font.** Categorical state colors reuse the initiative palette (success `#2f9e6b`, danger `#c0492b`, warning `#b8862f`, neutral `#8a8478`; stage colors act `#b8862f` / measure `#2f9e6b`). All new classes are **`act-*`** namespaced; shared atoms reused verbatim. `act.css` is its own chunk → full reload to load it.

### 11.1 Cockpit shell
Mirrors ValidateTab's two-column `iv-validate`: `act-main` (toolbar: eyebrow + Board/Gantt view-toggle `iv-viewtog` + `iv-chip` filters + search + accent "+ Task") + `act-body` (active view) + an `act-rail` aside of `iv-card`s — the **live rollup rail**:
- `act-rollup` — health; turns red (`--danger-weak` bg, `--danger` border) the moment computed completion > target ("3 days late").
- `act-chain` — the critical chain (only when red): a vertical breadcrumb `task→block→contention→person`, each node clickable → scrolls/highlights the Gantt bar.
- `act-gates` — N in Verifying, M bounced.
- `act-timebox` — elapsed vs the ~2-week box; **a separate `act-timebox-warn` amber chip** ("planned to run 3 days past the timebox") distinct from the computed red rollup.

### 11.2 Build wizard — §8.

### 11.3 Gantt view — **ground-up layout (closes C10)**
**The Gantt is NOT a `cal-tg` reuse.** VERIFIED: `cal-tg` (CalendarPage.js:824) is a fixed single-day 24h grid (y=hours, x=days-in-one-day), no multi-week horizontal axis, no variable-length bars, no left gutter, no arrow overlay. Only the **bar visual idiom** (`cal-tg-ev`: 6px radius, white text, hover brightness) transfers. The Gantt is specified fresh:
- **Structure:** a CSS grid with a **sticky left task gutter (240px)** + a **horizontally-scrolling date track**. The track has a **zoom toggle (Day / Week / Sprint)** and horizontal scroll; a vertical **`now` marker** sits on the date axis; weekends/festivals are orange `act-g-band` vertical bands.
- **Rows / swimlanes:** grouped into **per-assignee swimlanes** (lane index from `sched.lane`); within a lane, tasks stack by `position`. Sub-bugs indent under their parent (with depth caps, §11.5).
- **Virtualization (closes C-missing):** `ACT_TASKS_CAP=5000` → potentially hundreds of bars → **row virtualization (windowed render)** is mandatory; a hard visible cap with "show N more" per lane as the fallback.
- **Bars** render the color-state machine (§11.4), with an inline assignee `<Avatar size=18>` + an hours chip; regression-bounce bars get a pulsing outline.
- **Dependency arrows** are **SVG paths in an absolute overlay** with an explicit coordinate system (bar-edge anchor points computed from grid cells); cross-initiative deps = dashed + an external glyph.
- **Click a task → its blocker chain lights (`--accent` ring), everything else dims.** The legend doubles as a state filter.
- **Unassigned task:** rendered in a dedicated **"Unassigned" lane** with a neutral placeholder avatar; its bar is computed from `box_start` with no person-busy (so the PM sees the work but knows it's unscheduled to a person).

### 11.4 Bar legibility — encoding cap + accessibility + worst-case mock (closes C11)
A premium bar is ~22–28px tall and can carry up to 6 states. To stay parseable:
- **Visible-encoding cap:** at most **one trailing extension + one leading nub + one inner span** are drawn on the bar itself; **any overflow collapses into the hover tooltip and a per-bar state-pill row** beneath the bar. A `split` of >2 simultaneous leading rules shows the two highest-priority stripes; the rest live in the tooltip.
- **Color-blind safety (three reds must differ by PATTERN, not hue):** **blocked = diagonal hatch**, **overrun/regression = solid**, **contention = dotted/dashed edge**. Green/blue/orange keep distinct hues AND distinct positions (green=right extension, blue=left gap, orange=inner segment), so position disambiguates even in grayscale.
- **Min-bar-width:** a sub-threshold bar (e.g. a 2h task on a 2-week axis) renders at a **minimum pill width** with its avatar/chip/stripes moved into an **overflow popover** on hover/click (never crushed).
- **Worst-case decode (the build target):** a bar that is simultaneously **blocked + contention + overrun + OOO + avatar + hours** renders as: left split into two half-height nubs (hatched=blocked, dashed=contention), a solid red right extension (overrun), an inner orange segment (OOO), the avatar at the bar's left-inside, the hours chip at the right-inside, and a 2-item state-pill row below decoding it in words. The hover tooltip lists every active state with its cause. **A wireframe-level mock of this worst case is a required design artifact before build.**
- **Hover tooltip** decodes any multi-state bar in plain language ("Blocked by Promo schema (Priya) · Contention: Sam also on AT-902 · Overran 6h→11h · OOO Jul 3–5").

### 11.5 Board view
Reuses the pages `pgdb-board` kanban (`flex:0 0 264px` columns on `--sunken`, draggable `pgdb-card`). Columns depend on the flow filter (Tech 6 / Non-tech 3 / Design 5). **"All" mode (net-new swimlanes — `pgdb-board` is flat):** group cards by **flow into labeled horizontal swimlanes**, each swimlane a self-contained column-set for its flow. **Board grouping decision:** default cockpit board = **flow-filtered** (one flow's columns at a time) with an "All (swimlanes)" toggle — so the column scheme is never ambiguous. **Tech-board reality (closes C-UX):** auto-state columns (In Progress/In Review/Merged) are **un-draggable** (`act-col--auto`, mono "AUTO" badge, lock glyph; drag-in → `toast()` "set automatically when a PR opens"). Because most Tech columns are AUTO, the board shows a **board-level hint banner**: "Tech tasks advance from git — drag only To Do / Cancel." Cross-state flags render as a card ribbon (blocked=danger hatch, blocked-in-progress=split chip, canceled=strikethrough). The card shows title, read-only inherited priority/flow/dev-hours/blocked-count/bug-count/assignee avatar; a bounced parent gets a red left-border.

### 11.6 Task drawer — IA + TaskComments (closes C14/C-UX)
Right-side fixed drawer (`min(560px,92vw)`, `--shadow-modal`, scrim+Esc), the Data `RecordDrawer` pattern. **Information architecture = collapsible sections with sensible defaults** (not one long scroll): head (title, flow pill, state pill, read-only inherited priority+label with lock glyph) · people (read-only reporter, reassignable assignee `<Dropdown>`) · dev-hours + confidence chip · blocked-by chips + paste-ID adder + a reverse **"Blocks"** list · **git panel** (Tech only, collapsed by default; branch/PR-state/SHA deep-linked, read-only; **"no git integration connected — auto-states off" empty state** when absent) · **Verifying panel** (only when verifying) · **sub-bug tree** (collapsed by default) · comments · a mini activity feed.
- **Reverse "Blocks" list:** computed server-side per task from the `act_revdep` map (§2.7) and returned on the task GET; empty state "Nothing depends on this task."
- **Comments = a NEW thin `<TaskComments>` component** — **`PageComments` is NOT reusable** (verified: `PageComments({pid,...})` is page-id-keyed against the `page_comments`/backlinks store). `TaskComments` binds to `act_comments` via `actApi.listComments/addComment`, reusing only the visual markup, with its own empty/loading states.

### 11.7 Sub-bug tree — depth handling (closes C-UX)
Recursive `parent_id` tree as an indented list with L-shaped `act-subrail` connectors, a red bug glyph per node, a state mini-pill, an `<Avatar size=16>`, a child-count chip. **Deep nesting:** **clamp visible indent at depth 4**, then a `+depth` chip; **sub-bug subtrees collapse by default** in both the drawer and the Gantt gutter. A deep bug's red-trailing bounce is **summarized on the ancestor bar** (a bug-count badge + a "has open regression" marker) so the PM isn't forced to expand every tree. A fresh auto-bug flashes in with an "auto-filed from CI/Sentry" badge + who it auto-assigned to; the last-child-close shows "re-entering Verifying"; a parent with an open child shows a blocks-Done warning. The critical-chain breadcrumb that descends bug levels renders each level as a node with its depth indicator.

### 11.8 Verifying panel — live mechanics (closes C-UX)
Two rows plus live affordances:
- `act-gate-auto` — a **CI check** (live state dot; **"CI not connected — Sentry-only" when `ci_available=false`**) + a **Sentry-window check** (live dot) with a **window-remaining indicator** ("watching · 18h left · 0 Sentry events") and a **last-checked relative timestamp** ("checked 40s ago") + a manual **"Recheck now"** button (so the PM isn't waiting on the 60s poll silently).
- `act-gate-qa` — only if a QA role exists; tester avatar + Pass/Fail. **One-line explainer of presence/absence:** "QA gate active — Jordan (QA) must pass" / **"No QA member in this workspace — automated gate only."**
- **`hold_open_child` state:** explicit "Green, but held by open bug **act-XXXXX**" with the child linked.
- Both green → `--done`; human Fail OR Sentry fires → `--bounce` ("Bounced — auto-filing sub-bug"); CI fail → `--bounce` ("CI failed — back to In Progress" **with no sub-bug**).

### 11.9 States matrix (closes C13) — required per screen
| Surface | cold | empty | loading | error | partial |
|---|---|---|---|---|---|
| BuildWizard step 1 | "no investigation data" → blank-start | 0 drafted → "Retry / Start blank" | drafting skeleton | LLM error → Retry | — |
| Gantt | no tasks → "Add tasks to schedule" | — | **computing skeleton** (bars shimmer) | schedule error → Retry + last-good | unassigned lane shown |
| rank-people | "No work history yet — ranked by role" | no buildable members → "Invite a teammate" | per-call skeleton (debounced) | call timeout → role-order fallback | KG-bonus skipped note |
| earliest-start hover | — | — | popover skeleton | timeout → "couldn't compute — try again" | festival-missing warn chip |
| Board | no tasks → "+ Task" CTA | filtered-empty → "No tasks match" | skeleton cards | — | Tech-AUTO hint banner |
| Triage | — | "No loose bugs — all routed" | skeleton rows | — | — |
| Verifying panel | — | — | "checking…" dots | recheck error toast | CI-unknown / QA-absent notes |
| Transition refused | — | — | — | **engine reason surfaced as a toast** ("Open child bug must close first") | — |
| Auto-state (no git) | — | — | — | — | **banner "Connect a git integration to enable auto-states"** |

### 11.10 Triage
Bugs-only (not catch-all). **What lands here (closes spec-fidelity C):** a bug enters Triage **ONLY** on (a) ambiguous task↔git mapping (fuzzy below `ACT_GIT_FUZZY_FLOOR` / no `task_ref`), or (b) a human-filed loose bug with no target task. **Confirmed matches skip Triage** and auto-route into the subtree. The triage list query is **`kind='subbug' AND parent_id=='' AND status!='canceled'`** (loose, unrouted) — never a catch-all. A full-width `iv-tr` grid: Bug · Source (CI/Sentry/Human glyph) · Initiative chip · Suspected task · Severity (Sentry `level`) · Age · Assignee · Assign. Picking a target task moves the bug into that subtree (sets `parent_id`/`root_id`) and triggers the bounce. Left filter rail (source/severity/initiative/assigned).

### 11.11 Cross-cutting — filters, notifications, scroll, mobile
- **Filters enumerated per surface (closes C-UX):** Gantt = {assignee, flow, status, has-open-bug, blocked?}; Board = {flow, assignee, priority, label}; Triage = {source, severity, initiative, assigned}. **Filter state persists across the Board/Gantt view-toggle** (one shared filter store per cockpit/section). Each filtered view has a **filtered-empty** state.
- **Notifications in-app surface (closes C-UX):** beyond the toast, an unread **badge on the Act nav item** and a **drawer indicator** on a task with a new assignment/reviewer event. Cross-initiative blocker/contention events notify the affected owners via the inbox→notify bridge (§12).
- **Scroll discipline:** `act-cockpit`/`act-page` set `flex:1 1 auto; min-height:0; overflow-y:auto; padding var(--s-7)`; the Gantt body is its own inner scroll container (horizontal track + virtualized vertical list).
- **Mobile / narrow viewport (closes C-missing):** below ~720px the Gantt collapses to a **vertical task-list with inline state chips** (the horizontal bar chart is desktop-only; a "best on desktop" hint shows); the 560px drawer becomes a **full-screen sheet**; the Board keeps horizontal scroll.

---

## 12. Backend Plan

New `act/` package: thin `__init__.py` re-export + `store.py` + pure `engine.py`/`scheduler.py`/`availability.py` + `flows.py` + `people.py` + `drafting.py` + `autostate.py` + `api_routes.py`. `engine.py`/`scheduler.py`/`availability.py` are **pure** (no DB) — handlers read with `store`, pass plain dicts into the engine, persist the returned dicts. Wired in `server.py` near line 524: `from act import api_routes as _act_routes; _act_routes.register(app)`.

**Endpoints** (all POST/DELETE for mutations, workspace-scoped, `{ok,...}` envelope, activity-logged best-effort). **Gating:** mutations are **owner-or-assignee** via a small new helper `_is_owner_or_assignee(ctx, task)` — `_is_initiative_owner` only checks ownership (verified), so this helper additionally allows the task's current `assignee.id == active_user().id` for assignee-scoped actions (start/transition-own/comment). Cascade/structural actions (decision, act-meta, draft, schedule) stay owner-only.

```
# decision / stage (on the initiative)
POST   /api/initiatives/{iid}/decision        set_decision + stage='act'              (owner)
POST   /api/initiatives/{iid}/act/meta        priority/label/version/reporter/target_date (cascade) + recompute (owner)
# tasks & sub-bugs
GET    /api/act/{iid}/tasks                    flat list (client builds the tree)
POST   /api/act/{iid}/tasks                    create (sub-bug if parent_id set)       (owner; validates §subbug rule)
POST   /api/act/tasks/{tid}                    update — WHITELIST excludes priority/label/version (C9)  (owner-or-assignee)
DELETE /api/act/tasks/{tid}                    cascade subtree delete + recompute       (owner)
GET    /api/act/tasks/{tid}/children
POST   /api/act/tasks/{tid}/transition         {to} → engine.transition + ripple + recompute
POST   /api/act/tasks/{tid}/bug                manual human bug → file_auto_bug + bounce
POST   /api/act/tasks/{tid}/verify             {ci?,sentry?,qa_result?,tester?} → evaluate_verify
POST   /api/act/tasks/{tid}/blocked-by         set the list (+ update act_revdep)
GET/POST /api/act/tasks/{tid}/comments  ·  DELETE /api/act/comments/{cid}
# AI build sequence
POST   /api/act/{iid}/draft-tasks  ·  POST /api/act/{iid}/estimate-hours
GET    /api/act/{iid}/rank-people?task_id=   ·  GET /api/act/people/{uid}/earliest-start?hours=
# scheduler / gantt
POST   /api/act/{iid}/schedule (idempotent)  ·  GET /api/act/{iid}/gantt
# triage
GET    /api/act/triage  ·  POST /api/act/triage/{tid}/assign
# festival calendars (admin) + region
GET/POST/DELETE /api/act/calendars  ·  POST /api/auth/profile/region
# auto-state intake
POST   /api/act/hooks/git  ·  POST /api/act/hooks/sentry  ·  POST /api/act/poll (internal)
```

**Cascade override-rejection (closes C9):** the `POST /api/act/tasks/{tid}` handler applies a **field whitelist** that EXCLUDES `priority`/`label`/`version`; those are never writable on a task. The mirror is re-derived from the initiative on every cascade-change (`set_act_meta` re-stamps all child tasks) and on read. Documented as a read-only denormalization.

**Sub-bug placement validation (closes spec C):** `POST /api/act/{iid}/tasks` rejects `kind='subbug'` unless `parent_id` is set AND the resolved parent's `flow=='tech'`; a top-level task (`parent_id==''`) can never be `kind='subbug'`.

**Activity category (closes C-missing):** add an **`"act": "initiative"`** entry to `activity/store.py`'s `CATEGORY_OF` prefix map (verified it currently has no `act`/`initiative` prefix → `act.*` would fall to `other` and not filter). Every mutation logs `activity.record("act.<verb>", ...)`: `act.decision_committed · act.tasks_drafted · act.task_created · act.assigned · act.status_changed · act.reviewer_added · act.bug_filed · act.scheduled · act.verifying_passed`.

**Notifications bridge (closes C6).** Cross-user reviewer/bug/assignment notifications write a persisted inbox row via **`meetings.store.notify(uid, kind, title=, body=, dedup_key=, actor=)`** (verified signature). **The persisted-row → live-client toast bridge is explicit:** the recipient's client ALREADY polls the meetings inbox unread count (verified `page.js` `inboxUnread`). **Extend that existing poll** to fetch new inbox rows and **dispatch each through `lib/notifications.notify({kind, title, body, urgent, onClick})`** via a `kind→notify` map (so DND/away policy still gates them). `notify()` does NOT fire server-side for a remote user — the bridge is the recipient's own poll. Add the two new kinds **`assigned`/`reviewer`** to `KIND_PREF`, `NOTIF_SETTINGS`, `DEFAULTS`, and `URGENT_KINDS` in `frontend/lib/notifications.js` (verified those maps exist) so the new kinds are toggleable and DND-gated.

---

## 13. Frontend Plan

```
components/act/
  ActTab.js          # root — ValidateTab two-column mirror; Board/Gantt/Triage subtabs; Proceed-to-Measure
  BuildWizard.js     # 7-step sequence (+ WizTaskRow, HoursStepper, DepPicker, RankList, StartPopover[debounced])
  GanttView.js       # ground-up self-computing Gantt (+ GanttBar[pattern-coded], GanttLane, DepLayer[svg], GanttLegend, BarPopover)
  BoardView.js       # kanban (+ BoardLane[swimlanes], ActCard)
  TaskDrawer.js      # collapsible IA (+ GitPanel, VerifyGate, SubBugTree, TaskComments[NEW, act_comments])
  TriageView.js
  RollupRail.js      # (+ CriticalChain)
  PeoplePicker.js    # skill-ranked list + debounced earliest-start hover
  states.js          # shared skeleton/empty/error atoms (the §11.9 matrix)
  act.css            # act-* namespaced, design tokens only (NO hardcoded hex/font)
lib/actApi.js        # initiativesApi.js conventions: call(path,{method,body}), credentials:'include', POST not PATCH
```
Each sub-view is **self-contained** (own local `Ic`/`G` icon map, livechat/icons.js style). **Mount** by replacing the Act ComingSoon at `InitiativesPage.js:765-767`, passing `data`/`members`/`onInitiativeUpdated={setData}`. **Proceed-to-Measure** copies ValidateTab's `proceed()` exactly: gate on "all tasks Done, no open bugs" → `updateInitiative(id,{stage:'measure'})` → optimistic setStage → "Moved to Measure." Honor the React-Strict-Mode `mounted`-ref pattern and the `iv-skel`/`iv-empty` idioms. `actApi.js` exposes `listTasks/createTask/updateTask/deleteTask/transitionTask/setBlockedBy/addComment/listComments/draftTasks/estimateHours/rankPeople/earliestStart/schedule/getGantt/listTriage/assignTriage/commitDecision/setActMeta/setRegion`.

---

## 14. Reuse Map (corrected)

| Need | REUSE (existing, verified) | NEW |
|---|---|---|
| People pool / assignee | `GET /api/team` `_team_payload`, `<Avatar>` | skill-ranking scorer (`act/people.py`) |
| OOO recurrence math | `_ooo_clash` predicate, `_ev_bounds` | **`act/availability.py` — per-person multi-day busy/earliest-start (NET-NEW; `list_events`/`_free_gaps`/`suggest-slots` are NOT reusable)** |
| Festival calendar | `calendar_events` (all_day+OOO+yearly) → `_ooo_clash` | admin Festival panel + region field + the "no festival calendar" warning |
| Region | — | `users.region` schemaless + `auth/store.set_region` + onboarding/Settings/Team picker |
| Activity audit | `activity.record` | dotted `act.*` actions + an `act`→`initiative` CATEGORY_OF entry |
| Notifications | `meetings.store.notify` (server inbox) + `lib/notifications.notify` (client) | the **inbox-poll → notify() bridge** + 2 kinds in KIND_PREF/URGENT_KINDS |
| Presence/DND gating | `notifyPolicy()` | nothing |
| UI primitives | `<Dropdown>`, `<Avatar>`, `<StatusDot>`, `toast`/`confirmDialog`, inline-SVG icons, design tokens | `act-*` classes + icon maps |
| Layouts | initiatives two-col+subtabs+proceed; pages `pgdb-board` (flat kanban atom) | **Gantt is ground-up** (date track, swimlanes, virtualization, SVG arrows); Board **swimlanes are new** |
| Comments | the visual markup of `PageComments` | **`TaskComments` is NEW** (PageComments is page-id-keyed, not reusable) |
| Investigation hypotheses (Act input) | `hypotheses_src`/`primary_hyp_id`/anchored cards, `_recover_hypotheses` | `set_decision` setter |
| Store pattern | INSERT-CONTENT/neutral-param/no-index/`_seq`/`_descendant_ids` BFS, `_update_lock` | `act/store.py` (5 doc types + `act_revdep`) |
| LLM primitive | `_nvidia_complete` | drafting/estimate prompts + caching |
| KG grounding | `evidence_tools.breakdown(by='actor')` (verified `actor` dim), `kg_who_is` — **EMPTY in a fresh workspace** | people-ranking BONUS only; `embed_text` RPC on `kg_worker` for dev-hour similarity |
| **Genuinely new** | — | **scheduler color-state machine, per-person availability, autostate poll intake + auto-bug loop, the 6 act tables, build wizard, the stage-norm bug fix, region field, the Gantt layout** |

---

## 15. Phased Build Order (each demoable; riskiest flagged)

**P0 — Data model + Decide commit + manual board.** *Foundation, low risk.*
Fix `update_initiative` stage-norm (verified bug). `act/store.py` (act_tasks/comments/revdep), `set_decision`/`set_act_meta` on initiatives + cascade override-rejection + sub-bug placement validation, `_is_owner_or_assignee`, `api_routes.register`, `flows.py` (3 machines as manual columns + manual Tech-start). DecideTab (pick hypothesis → commit → stage='act'), ActTab shell, BoardView CRUD + swimlanes, TaskDrawer + TaskComments + SubBugTree, `lib/actApi.js`, the `act`→`initiative` activity entry.
**Demo:** decide → land in Act → create/edit tasks+sub-bugs on a kanban, comments, the 3 flows, manual Tech-start.

**P1 — Dev-hours + dependencies + Gantt compute.** ⚠️ *Riskiest novel piece.*
`scheduler.py` (topo + `advance_hours` + color classify incl. sticky contention) + `availability.py` (per-person multi-day), on-write recompute + cross-initiative sweep + `act_revdep`, GanttView (ground-up layout, virtualization, SVG arrows, pattern-coded bars), blocked-by UI, click-to-highlight. **Build the color-state machine + critical chain with a deterministic test harness on synthetic tasks** (a wrong slide cascades). **Produce the worst-case bar mock first.**
**Demo:** set hours+deps → Gantt self-computes; a blocker slides its dependent; colors mean states; contention stays painted.

**P2 — Assignment + people-ranking + OOO/festival calendars + region.** *Medium risk (cold-start).*
`people.py` (role-prior + Act-history rank, KG-attribution bonus when present), `embed_text` RPC + worker-down degrade, PeoplePicker + debounced hover, region field + onboarding/Settings/Team picker, admin Festival panel + fallback warning, OOO/festival orange bars, auto-serialize/contention.
**Demo:** AI ranks people (role-first, honestly labeled), hover shows earliest start respecting OOO/workload/festivals, same-dev overlaps contention-flag, festival-missing warns.

**P3 — Tech auto-states + Verifying gate + auto-bug loop.** ⚠️ *Highest novelty + biggest net-new infra — differentiator #1.*
`autostate.py` (per-workspace poll over `integration_raw`, GitLab CI / GitHub Sentry-only, best-effort Sentry tie), the Verifying gate + live VerifyingPanel (recheck/window/CI-unknown/QA-absent), the create→bounce→ripple→re-enter loop, canceled-child handling, manual-start fallback banner. **Gate P3 on "workspace synced github/gitlab/sentry?"** — empty-state banner otherwise. **Poll-first; webhooks deferred (no public ingress).**
**Demo:** push a branch → In Progress (or manual Start); PR → In Review; merge → Merged (not Done); Sentry fires → sub-bug self-files (labeled commit/time-correlated), assigns to shipper, parent bounces red, schedule ripples; close it → parent re-enters Verifying → Done. CI fail (GitLab) → bounce, no sub-bug.

**P4 — Triage + rollup/critical-chain + AI drafting + notifications.** *Polish + differentiator #2 surfacing.*
TriageView (loose-bug-only), the RED rollup banner + critical-chain (distinct from timebox-warn), `drafting.py` (full BuildWizard end-to-end + retry/empty states), the inbox→notify bridge + 2 kinds + nav badge.
**Demo:** AI drafts the whole list from the investigation, owner walks the 7-step wizard, a slip turns the initiative red and names the critical chain, reviewers get notified.

---

## 16. Risks, Open Decisions, and the Two Safeguards

**Risks**
1. **Auto-state realtime (P3)** — no webhook infra, no public ingress; **GitHub has no CI stream** → poll-first, GitLab-CI/GitHub-Sentry-only, manual-start fallback, sync-gated empty state.
2. **Scheduler correctness (P1)** — the color/critical-chain machine is intricate; a wrong slide cascades → deterministic test harness, in-initiative on-write + bounded cross-initiative sweep, worst-case bar mock.
3. **gpt-oss non-determinism** — drafts/hours vary → cache on `(iid, hypotheses_v[, decision.decided_at])`; derive exact numbers from grounded tools, freeze on accept.
4. **Cold-start** — no completion history AND empty workspace KG → ranking is **role-prior + history first**, KG only as a bonus; dev-hours honest "estimate, no analogs"; worker-down degrades to heuristic.
5. **QA role gap** — no QA role in the 9-key catalog.
6. **Cross-initiative cost** — reverse lookups via the `act_revdep` map; ripple is a bounded background sweep.

**Open decisions**
- **QA gate identity:** reuse `run_investigations` (`ACT_QA_PERMISSION`) for v1, OR add a real `qa` permission to `auth/roles.py` (recommended long-term; touches roles).
- **GitHub CI:** ship without it (Sentry-only gate); add a `workflow_runs`/`check_runs` ingest stream later to flip `ci_available` true.
- **Dependency model:** `blocked_by` list + `act_revdep` map (v1) vs an `act_dependencies` edge type (metadata-rich, deferred).
- **Triage placement:** workspace section (recommended), seeded from per-initiative data.
- **Webhooks:** deferred until a public ingress exists; poll is the day-1 producer.

**The two safeguards (grounded)**
1. **Festival-calendar fallback** — festivals are `calendar_events` flowing through `_ooo_clash`; a member's **explicit region** (or `ACT_DEFAULT_REGION`) with no calendar set → **warn** ("no festival calendar set for [region]"), never a silent miscompute.
2. **AI recommendation confidence** — every dev-hour rec carries `dev_hours_meta{source,n_similar,confidence}` and renders "based on N similar past tasks" (or "estimate — no past analogs yet" when N=0), so accept/edit is a real decision.

**Knobs (all defaulted, in `brain/config.py`):**
`ACT_WORK_DAY_HOURS=8 · ACT_WORK_START_MIN=540 · ACT_SENTRY_WATCH_HOURS=24 · ACT_QA_PERMISSION=run_investigations · ACT_TIMEBOX_DEFAULT_DAYS=14 · ACT_TASKS_CAP=5000 · ACT_DEFAULT_REGION=US · ACT_AUTOSTATE_POLL_SEC=60 · ACT_SIM_FLOOR=0.55 · ACT_SIM_TOPK=8 · ACT_BASE_HOURS={tech:8,design:6,nontech:4} · ACT_SKILL_W=(0.4,0.4,0.2) · ACT_TASKREF_RX=act-([0-9a-f]{5}) · ACT_GIT_FUZZY_FLOOR=0.60 · ACT_DRAFT_SEED=7 · ACT_DRAFT_CACHE=1 · ACT_GANTT_VISIBLE_CAP=400 · ACT_SUBBUG_INDENT_MAX=4 · ACT_RECOMPUTE_DEBOUNCE_MS=400`.

**Files this plan touches:**
- **NEW** `act/` package: `__init__.py`, `store.py`, `engine.py`, `scheduler.py`, `availability.py`, `flows.py`, `people.py`, `drafting.py`, `autostate.py`, `api_routes.py`.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/initiatives/store.py` — stage-norm fix at `:499` (guarded); `set_decision`/`set_act_meta`; `act`/`decision`/`priority`/`label`/`version` in `_shape` detail.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/server.py` — register near L524 + Decide/Act endpoints; reuse `_ev_bounds`/`_ooo_clash`/`_team_payload`/`meetings.store.notify`; new `_is_owner_or_assignee`.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/activity/store.py` — add `"act": "initiative"` to `CATEGORY_OF`.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/auth/store.py` — `set_region`; `/Users/aryamahadik/Documents/final_ai_brain/auth/routes.py` — region in `_team_payload` + profile endpoint.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/brain/read/kg_worker.py` — add the `embed_text` RPC tool.
- **EDIT** `/Users/aryamahadik/Documents/final_ai_brain/frontend/components/initiatives/InitiativesPage.js` (`L765-767` mount); `/Users/aryamahadik/Documents/final_ai_brain/frontend/lib/notifications.js` (2 kinds + inbox-poll bridge); `/Users/aryamahadik/Documents/final_ai_brain/frontend/app/page.js` (inbox-poll dispatch + Act nav section).
- **NEW** `frontend/components/act/*` + `frontend/lib/actApi.js`.
- **OPTIONAL EDIT** `/Users/aryamahadik/Documents/final_ai_brain/auth/roles.py` (add a `qa` permission — long-term).