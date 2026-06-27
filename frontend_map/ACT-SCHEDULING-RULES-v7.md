# Act Scheduling Engine — Final Rule Guide (v7, for approval)

*The definitive contract. Read top to bottom; every rule has ONE answer. **[USER]** marks the only open taste calls — all collected in §13. Ground-truth files: engine + flows in `app/js/views/initiatives.js` (820–1364, key lines cited inline); Gantt/bar CSS in `app/css/app.css` (496–665).*

---

## 1. PRINCIPLES

1. **Deterministic.** Same inputs → same bars, every render, regardless of task array order, render count, or what day you look. No outcome may depend on iteration order, loop slack, or a moving clock without a defined transition. **A value frozen by these rules (`committedBase`, `originalDoneDay`, handoff day) is NEVER recomputed — not by an edit, not by an engine-constant change, not by a re-open.**
2. **Minimal readable bar.** The bar is 20px tall and carries **6 states maximum** (§4). If a human can't decode it at a glance, it carries no information — so we cut it. Audit detail lives in the ticket activity log, never on the bar.
3. **Honest by construction.** You cannot hide lateness by editing a field. The committed baseline is immutable and inflation-proof (§3.3). Slip is measured against truth, not edit history. Every gaming path is a *closed loophole* (§10), not a policy we trust people to respect.
4. **Every action propagates.** One mutation → one recompute → one full re-render of the active surface, from the recomputed model. The UI is never half-stale (§7). There is exactly one redraw path.
5. **One coordinate frame.** Every bar, segment, lead, deadline tick, and badge is positioned in **absolute pixels from day index**: `left = (day − windowStart) × dayW`, `width = spanDays × dayW`. No percent-of-bar, no percent-of-track. **[FIX — UNIMPLEMENTED]** Every render path today still uses percent: bar left `t.at/DAYS*100` (1084, 1244), tick `t.base/DAYS*100` (1073), preview `startD/DAYS*100` (1260), and inner segments `s[1]/total*100` (1047). Outer bar is %-of-DAYS while inner segs are %-of-own-width — two denominators that never align, which IS the "colors not aligned" bug. The fix is to reposition **every** element (segments included) in the px-from-day-index frame. This is a must-fix implementation task, not a solved state.

---

## 2. THE TWO CLOCKS + CALENDAR

**2.1 — Working days drive duration.** Work length = `ceil(devH / HPD)`, `HPD = 6`. Weekends, festivals, and the assignee's OOO are skipped — work pauses and resumes after.

**2.2 — Calendar days drive every number on screen.** Every `+Nd`, "can start in N", "ships N late", slip, and date shown to a human is **calendar** days. Best candidate free Wed, this one free Fri → can only start Mon → shown **+5d** (Thu–Mon), never +3.

**2.3 — Weekends recur every week.** `isWknd(d)`: D0 = Monday; day-of-week 5 and 6 (Sat, Sun) are non-working *every* week, forever.

**2.4 — Starts never land on a non-working day.** Every computed start is `nextWork(floor, who)`. **[FIX]** `nextWork`'s `g++ < 90` cap must NOT silently return a non-working day when exhausted; it asserts "no working day for {who} in window" (§11). A start on a weekend/OOO is an illegal state, never rendered.

**2.5 — Festivals are per-region.** `isFest(d, who)` resolves through `member.region → holidayset`, mirroring `isOOO(d, who)`. **[Code today]** `isFest(d)` ignores `who` and uses a single global `FESTIVALS=[16]` — a single point of failure that pauses every region on one country's holiday. **Migration (explicit):** the existing `FESTIVALS=[16]` is reclassified as the **US-CA regional set**, NOT global; the **global default holiday set is empty (weekends only)**; every member MUST carry a `region`. Existing seed members are assigned `region='US-CA'` so D16 deterministically pauses only US-CA bars. A member whose region is unresolved falls back to the empty global set.

**2.6 — Festival fallback.** Missing/unresolved region → that person falls back to the **empty global default** (weekends only). The engine never invents a holiday and never blocks scheduling on a missing calendar. After compute, assert no start landed on a non-working day for that person.

**2.7 — The past is immutable.** OOO/festival days with `d < TODAY` cannot be edited to recolor already-realized work. Retroactive OOO does not launder a past overrun into orange.

---

## 3. SCHEDULING ENGINE

**3.1 — Canonical start formula (ONE definition, referenced everywhere).**
```
Real start = nextWork( max(plan, blockerEnds, assigneeNextFreeDay, todayFloor) )
```
- `plan` = the promised day. **[SUPERSEDED BY §R.1.1]** `plan` is now **display-only** (bar anchor `t.at = plan`); it is **dropped from the scheduling floor and from ordering**. A genuine "don't start before D" is `t.earliestStart` (owner-approved, logged). The queue position (§R) supplies the `assigneeNextFreeDay` term below.
- `blockerEnds` = latest `endCal` of every unfinished blocker (§3.4).
- `assigneeNextFreeDay` = the owner's real next free working day given workload + OOO. This term **subsumes** any reassignment floor — there is no separate `reassignFloor`.
- `todayFloor` = **TODAY** for a never-assigned To-Do; **TODAY+1** *only* on the single pass immediately following a reassignment commit (gated by `_reassignGen` having just incremented), then it relaxes back to TODAY. This is the one canonical value used in both §3 and §6 — no `todayFloor`-vs-`TODAY+1` discrepancy.
- A To-Do / Canceled task floors to TODAY (cannot start in the past); the gap `plan…TODAY` renders as overdue lead (§4), not a start in the past.

**3.2 — Lay-work.** From the real start, lay `_work` working cells, inserting orange for every non-working day in span (`layWork`). `estEnd` = the day after the last working cell. `committedBase` is the **exclusive** end (first day NOT covered by the on-time estimate).

**3.3 — Baseline freeze + inflation guard (anti-gaming core).**
- **[FIX]** Introduce an immutable `committedBase`, set exactly once at draft→live (first commit/assignment) and **NEVER nulled**. Today's code freezes `t.base` once (928) but draft-create (917) and BOTH date pickers (1210, 1347) set `base = null`, re-freezing a later baseline — this is removed.
- **[FIX — inflation guard]** Store BOTH `t.devH_ai` (immutable AI recommendation) and `t.devH` (working estimate). **`committedBase` is computed from `devH_ai`, never from the human-edited `devH`.** A human `devH` above `devH_ai` requires owner approval + reason + log entry, and **buffer/slip math is computed against `devH_ai`** — so padding `devH` produces ZERO fake buffer. (Closes: owner sets devH=40 on a 6h task, commits, banks a huge green buffer, "finishes early," looks like a hero.)
- `t.plan` may move; `committedBase` may not. A deliberate rebaseline is a separate, logged, owner-approved action that keeps the original tick as a ghost (§10.1).
- **Determinism note:** once frozen, `committedBase` is never recomputed — not by an edit, not by the workDays-floor change (§11), not by re-open.

**3.4 — Dependency propagation.** A task's floor includes the latest `endCal` of every **unfinished** blocker.
- **[FIX]** "Unfinished" = `status !== 'Done' && status !== 'Canceled'`. A **Canceled blocker is non-blocking** (today's line 921 skips only `Done`, freezing dependents on a tombstone). On cancel, dependents slide left immediately + toast "{id} canceled — {n} unblocked".
- **[FIX] Cycle guard:** before scheduling, DFS over blockers (**including capacity edges, §3.6**); on a back-edge, mark `_cycle = true`, drop the cyclic edge for timing (treat as unblocked), render a "circular dependency" error chip + banner. The iteration cap is NEVER the de-facto resolver. The loop runs to a proven bound (acyclic longest chain ≤ `ts.length`) and asserts no `changed` on the final pass.
- **[FIX] Cross-initiative blockers** resolve against a global registry. Resolvable → gate on real end, "external" badge. Unresolvable → render explicit "external blocker · status unknown" striped lead and **exclude from any green/on-track rollup**. NEVER silently treat as unblocked (today: `byId` miss → `blkEnd = 0`).

**3.5 — Reassignment.** See §6 for the full contract. Engine essentials: new owner's start uses the **canonical formula (§3.1)** — recomputed **live every pass**, never frozen. **[FIX]** Today `t._reStart` is frozen forever (979) and ignores the new owner's real workload. Replace with the live value; store only a `_reassignGen` marker plus the **immutable handoff day** `t.owners[].toDay` (§3.8, §6).

**3.6 — Per-person capacity queue. [GENERALIZED BY §R — that is the authoritative model.]** The naive pairwise floor is replaced by a single explicit **priority queue per person** (§R): rank-k's `_end` floors rank-(k+1)'s start. Ordering is by `ORDER-KEY` (topo-layer → explicit `rank` → `committedBase` → `taskId`), **not** plan/id. A slip on an earlier-ranked task propagates to later ones; **unrelated tasks (different person) NEVER move.** Reprioritization, drag-impact, ideal-rank, and reporter↔assignee proposals are all defined in §R.
- **Determinism:** the "lower plan, id tiebreak" rule defines a **strict total order per assignee**, so capacity edges are acyclic by construction. These edges are **folded into the same DAG** used by the §3.4 cycle-guard DFS and the longest-chain convergence bound — the fixpoint termination proof covers capacity edges, not just blocker edges. No same-owner ping-pong is possible.
- This is **intentional and bounded**: only an assignee's own later-promised task moves, and only when an earlier same-owner task changes. This is **not** the blanket serialization cut in §12 (which moved *unrelated* tasks). See §12 for the explicit reconciliation.
- The avatar carries an **over-allocation badge** (count of overlapping bars) so double-booking is never silent.

**3.7 — OOO ripple.** OOO inside a span pauses work (orange) and resumes after. OOO at the start pushes start forward via `nextWork`. A long OOO swallowing the whole window → explicit "no working day for {who}" error (§2.4), never a start inside vacation.

**3.8 — Immutable realized markers.** Three values are frozen at the moment of the event and never recomputed: `committedBase` (first commit, §3.3), `t.owners[].toDay` (prior owner's last realized day, frozen at each handoff, §6), and `originalDoneDay` (first valid Done, §9/§10.3). All buffer/slip/vacant/saved-time math reads these frozen values, never a live-recomputed substitute.

---

## 4. THE MINIMAL BAR-STATE MACHINE

**Six segment states. Everything else is RETIRED (§12).** All fills are **solid** except green-dotted buffer and the cross-hatch DRAFT. Orange is a **post-pass override** applied last to every cell.

| # | State | Color / pattern | Exact meaning | Carries |
|---|-------|-----------------|---------------|---------|
| 1 | **WORK** | Solid blue, **≤2 shades** (current-owner blue + one light-blue "previous work" prefix) | Assigned/in-progress work, start→estEnd | Current owner avatar + ticket id |
| 2 | **BLOCKED / OVERDUE lead** | Red dotted (`reddot`) / striped when blocked | Lead plan→start: not started and past expected start, OR held by an unfinished dependency | Overdue: who+ticket. Blocked: **blocker id + blocker's owner avatar** |
| 3 | **VACANT** | Purple dotted | Post-reassignment gap, frozen-handoff-day → new owner's start | None (history in log) |
| 4 | **SAVED / SPARE** | Green — **solid when realized, dotted when projected** | One meaning ("under `committedBase`"), two render modes. **Solid green bar** = *realized* saved time: task is **Done before its deadline** → the saved span `doneDay`→`committedBase` fills solid green. **Green dotted line** = *projected* spare: task in-progress or started early → bar keeps its length, the gap from work-end→`committedBase` is a dotted green line. Buffer is computed vs immutable `devH_ai`. | None |
| 5 | **AT-RISK** | Solid red, single treatment | Work projected/realized **at or past** `committedBase` | Current owner |
| 6 | **NON-WORKING** | Orange (`ooo`) | Weekend / festival / OOO for the relevant person that day | None |

**Deadline tick:** `committedBase` renders as a **1px NON-green neutral dark hairline / notch drawn on top** (`gdead`), never a cell, never green. **[FIX]** Today the tick uses `var(--success)` and sits on top of the green-dotted buffer — two greens, indistinguishable. The tick is the one fixed truth on the bar; it must read as a distinct neutral mark, not the buffer's color.

**Boundary at `d == committedBase` (locked, strict operators everywhere).** `committedBase` is the **exclusive** end. An on-time task's last work cell is at `committedBase − 1`. The day `committedBase` itself carries the **tick only, no AT-RISK fill**. A cell is AT-RISK **iff a work cell lands on a day `≥ committedBase`**. State-5 meaning and precedence rank-5 use the **identical** comparison (`work-cell-day ≥ committedBase`), so an on-time task is never painted red.

### Precedence (collisions on one day)

**The renderer walks the lead region `[plan…start]` day-by-day, assigning each day the highest-ranking applicable state from this ladder, then coalesces.** There is no monolithic "reassigned" early-branch — pwork, vacant, blocked, and overdue all derive from one ordered pass (matching the post-pass model used for orange). The renderer consumes `t._cause` / `t._blkTask`; **it never re-derives order from `gen`** (today `computedSegs` 949–955 takes a `gen>0` branch first and silently drops the block cause — removed).

| Rank | Wins | Rule |
|------|------|------|
| 1 | **ORANGE** | Any day where `nonWork(d, relevantWho)` → `ooo`, post-pass over the final cell array **before** coalescing. `relevantWho` = previous owner for pwork/vacant, current owner for work/buffer/at-risk. Order-independent. |
| 2 | **BLOCKED** | A day in `[plan … blockerEnd]` while an unfinished blocker exists → striped "blocked by {id}/{owner}". **Blocked wins only up to `blockerEnd`, not the whole lead.** |
| 3 | **VACANT** | A day in `[blockerEnd … new-owner start]` after a handoff → purple. Renders **its own portion** even when the task is also blocked (the two segments co-exist day-ordered; see §11 row 1). |
| 4 | **OVERDUE** | `start > plan`, no blocker → red dotted. |
| 5 | **AT-RISK** | Work cell on a day `≥ committedBase` → solid red. |
| 6 | **WORK / BUFFER** | Default. |
| top | **Deadline tick** | 1px neutral mark, always drawn last, never occluded. |

This per-day ladder is the single source for both the cause field and the render, closing the "reassigned + blocked shows purple but banner says blocked" bug **and** preventing a self-created blocker from erasing the purple vacant scar (§10.9).

---

## 5. COLOR VOCABULARY LOCK

The user's vocabulary is canonical. One table, no contradictions:

| User term | Means | Color | Engine field |
|-----------|-------|-------|--------------|
| **"contention"** | Blocked by an unfinished dependency ticket | Striped/red-dotted, **names blocking ticket + owner avatar** | `_cause='block'`, `_blkTask` |
| **"pure red"** | Working at/past the committed deadline | Solid red (AT-RISK, state 5) | `at-risk` |
| **overdue** | To-Do past its promised start | Red dotted lead | `_cause='late'` |
| blue | Assigned work, ≤2 shades | Solid blue | `work` |
| green | Under the committed deadline | **Solid green bar = realized saved time (Done early); green dotted line = projected spare** | `saved` (solid) / `spare` (dotted) |
| purple | Reassignment vacant gap | Purple dotted | `vacant` |
| orange | Weekend/festival/OOO | Solid orange, wins every non-working day | `ooo` |

**Locked resolutions:**
- v5 "future-overrun-as-red" is **reversed** — projected-future-miss folds into the single AT-RISK red; we do NOT flip cell color on a moving TODAY boundary (§10.4).
- Green has **two render modes, one meaning** (under the committed deadline) — **[USER-LOCKED, supersedes the v6 "green is never a box" rule]**: `saved` = **SOLID green bar**, emitted **only** when the task is actually **Done before `committedBase`** (the realized, banked span `doneDay`→`committedBase`); `spare` = **GREEN DOTTED line**, emitted for an in-progress / early-start projection (bar keeps its length, gap work-end→tick is dotted). Solid green never appears for a mere projection — only realized early completion banks it. Keep `.gseg--saved` (solid green) and `.gseg--spare` (dotted green) as the only two green classes; the dead `.gseg--early` selector is removed so a retired kind renders unstyled rather than silently restyling.

---

## 6. REASSIGNMENT CONTRACT

On assign/reassign (Gantt candidate-click, ticket-page picker, AND hover-preview — one code path), these fire **in order**, and these things **must visibly move**:

1. **Validate liveness.** New owner `departed/moved` → block, suggest initiative owner. `pto` now → allow but flag (§9).
2. `if (cid !== t.who)`: push the outgoing owner onto an **ordered, lossless history array** `t.owners = [{who, gen, fromDay, toDay}]` — **every owner, none dropped** (today only `_firstWho` + current are kept; the middle owner is lost on a 3rd handoff). The prior owner's **`toDay` (last realized day) is frozen here, immutably.** Increment `t.gen`.
3. Compute new start via the **canonical formula (§3.1)** — the same function `candidates()`, the hover preview, and the committed bar all use. **Assert `preview === commit === picker-number`.** (Today they agree with each other but all ignore real availability, so the number the owner clicks ≠ the bar they get.)
4. `computeSchedule(it)` once.
5. **Re-render via the one contract (§7).** Must visibly move/update: this bar's position + width; work recolored to the new shade (≤2); the previous-owner light-blue prefix + purple vacant gap (**left edge = frozen `toDay`, right edge = live new-owner start**, §10.10); the deadline tick (unchanged — `committedBase` immutable); **every dependent task**; the rollup banner + critical chain; candidate slip-subs on OTHER tasks sharing the new owner; the ticket-page assignee field if open; the avatar in the sticky label column; a required **handoff audit entry** `{from, to, by, reason, date}` in the activity log (reason mandatory).
6. **Hover-preview is NON-MUTATING — pure function over a DEEP-CLONED task array.** **[FIX — §10 loophole, not a nit]** Today preview calls `reassign()` which mutates `t.who/gen/_firstWho/_reStart`, runs `computeSchedule` on the **live** model, then restores only those 4 fields — **but `t.base` is frozen during that compute (928) and is NOT in the revert list.** Previewing a reassignment on a task whose base is still null **permanently freezes a baseline from the wrong-owner preview schedule**, defeating §10.1 before any commit. The fix is structural: preview operates on a deep clone so **no field — `base` included — can leak**. Commit happens only on click.

**Drag-to-reschedule is REMOVED.** No moving bars by holding.

**History off the bar — reconciled (§12).** The permanent name-and-shame stripe and the multi-hop on-bar history are gone. The bar shows **only current-owner work + one light-blue previous-owner prefix + the purple vacant gap of the most recent handoff** (≤2 shades). Full lossless multi-owner history lives in `t.owners` and the activity log. This resolves the old contradiction where the bar claimed "lossless" yet visibly dropped the middle owner of a 3-handoff task: the bar is explicitly the recent-handoff summary; the log is the lossless record.

---

## 7. RE-RENDER / PROPAGATION CONTRACT

**ONE path. `act(it, fn)`:** (1) run `fn()` — the only place model fields may mutate; (2) `computeSchedule(it)` exactly once; (3) `renderDetail()` — full re-render of the active surface (cockpit OR ticket page) from the recomputed model.

- **Delete `redrawAll()`** (repaints only bars, leaving rollup banner, stat strip, plan table, board, and critical chain stale — the literal "10 things don't update" bug). **Delete** the bespoke preview-revert DOM patching as a state source.
- **Rollup banner, At-risk count, Open-bugs count, critical chain are pure functions of the recomputed model.** **[FIX]** Kill the hardcoded "~3 days late" string (993) — derive the day count and chain from real computed completion vs target day-index.
- `recompute(it, t)` is renamed (it ignores `t` and recomputes globally — a misleading signature inviting a future scoped-update bug).
- **Only exception** to full re-render: hover-preview, which is DOM-only over a deep clone and never mutates persisted state (§6.6).

**ONE at-risk predicate (closes the "bar green but stat red" contradiction).** **[FIX]** Remove the legacy `slip>0 || bounced` at-risk count (988). A task is **at-risk IFF its computed completion `≥ committedBase`, OR it has an unfinished blocker pushing it past target.** This single predicate drives **both** the At-risk stat strip **and** the red rollup trigger — they can never disagree. A late *start* that still lands under baseline is buffer-green and does **not** count as at-risk.

**Per primary action, what must update:**

| Action | Must update |
|--------|-------------|
| Reassign | Everything in §6 step 5 |
| Change dev-hours | This bar width/segments/buffer/at-risk (buffer vs `devH_ai`), deadline tick (unchanged), dependents, rollup, At-risk, critical chain, ticket page if open |
| Change start date | Bar start + overdue lead, dependents, rollup; **never** the deadline tick; log "rebaselined" if deliberate (§10.1) |
| Change status → Done | Set `originalDoneDay` + `doneDay` once (§9); validate gates; recompute saved-time |
| Re-open / re-Done | Keep frozen `originalDoneDay`; saved-time uses worse of original vs new actual (§10.3) |
| Mark blocker Done/Cancel | Every dependent slides left, striped lead clears, rollup may go green, chain drops the node, toast |
| QA Fail / auto-bug | Sub-bug spliced, parent → Verifying, triage queue, Open-bugs++, rollup red, ticket opens (§9) |
| Change status | Flow ladder, gates, dependents if this is someone's blocker, rollup |
| Create draft | Splice into live schedule, all dependents recompute |

---

## 8. INTERACTION + LAYOUT

- **Ticket = full page**, not a side panel. Status dropdown on top; even when "Blocked" you can still select WHICH task blocks it (Blocked / InProgress-but-Blocked are **overlay flags**, not flow states).
- **Searchable assignee picker** (avatars + slip subs + **open-task load + earliest-start** per candidate). **Searchable blocker picker** (ticket name + unique id).
- **Hover split by target.** Hover the bar **avatar** → people/reassign popover with live (non-mutating) preview. Hover a bar **section** → data card for THAT section (distinct copy for first-owner / vacant / current-owner / overdue / blocked / buffer / at-risk) + dev-hour −/+ steppers + Send proposal + Open ticket.
- **Hover candidate → bar slides** to where they'd start + **date-impact badge ABOVE the bar**, surfacing the **initiative-level delta** ("starts D+5 · initiative ships +2d (now red)") and repainting dependents in the preview frame. The owner sees the 10-after before committing.
- **Popover clamp.** **[FIX — line 1236]** Replace `Math.max(8, Math.min(hr.left, offsetWidth−250))` with `Math.max(GLBL+8, …)` (`GLBL=188`, module var at 822, in scope at the `place()` callsite). The popover left edge must clear the sticky label column so it can NEVER render over the task names (label column z-index 5 / app.css:598, popover z-index 20 / app.css:496 — without the clamp the popover eclipses the very list a triage user is scanning). Touches the bar with −1px overlap so the cursor travels on; flips below by default / above near viewport bottom; zoom-aware. Confirm the 266px popover width + clamp still fits at Week zoom on a narrow viewport.
- **Sticky label column** (task + avatar): `position:sticky; left:0`. Bars (`z-index:2`) scroll **under** it.
- **Gridline alignment:** ALL geometry — outer bar AND inner segments AND tick — in absolute px from day index (§1.5). One frame. Root fix for the "colors not aligned" complaint.
- **Solid colors** everywhere except green-dotted buffer + cross-hatch DRAFT.
- **Horizontal scroll + week/2wk/month zoom** (`dayW = 80 / 48 / 36`). **Avatar hit-target guaranteed at every zoom** via a fixed left-cap affordance independent of segment width — reassign-by-hover must work at Month zoom where triage happens.
- **Legibility floor at Month zoom (worked example).** At `dayW=36`, a state must clear a **~12px minimum legible width** or it is dropped/merged at that zoom. *Worked: T3, Month, a 200px bar = ~5.5 days. A day = 36px, so a 1-day weekend reads as one orange 36px cell (legible); a 1-day buffer (36px) clears the floor; a sub-day fragment does not and is merged into its neighbor.* The deadline tick is exempt (1px neutral mark drawn on top, always visible).
- **Window is data-driven:** length = `max(target, computedCompletionOfLatestTask) + margin`. A bar can extend **past target** and read "beyond target · +Nd past D{target}" — never clamped to the right edge (today the rollup-red signal is structurally clipped at DAYS=30).
- **Draft new-ticket:** gray hatched DRAFT bar + NEW tag, filled in a panel **beside** the Gantt (live updates); Create commits into the live schedule.
- **Side list = Linear-clean**, aligned to the Atmosphor design system: dense, hairline dividers, no boxy bespoke cards, mono micro-labels, single accent dot for the current flow step.

---

## 9. FLOWS + AUTO-BUG LOOP + VERIFYING GATE + ROLLUP

**Three rigid flows (no custom):** Tech = ToDo→InProgress→InReview→Merged→Verifying→Done. Non-tech = ToDo→InProgress→Done. Design = ToDo→InProgress→InReview→Approved→Done. Tech transitions auto-fire on git branch / PR open / PR merge. Overlay flags: Blocked, InProgress-but-Blocked, Canceled.

**Done-day freeze (all flows).** **[FIX — line 1192]** Today `doneDay = max(TODAY, _start||plan)` is recomputed on every Done transition and **nulled on any non-Done transition** — so two identical reopen/reclose sequences on different calendar days yield different bar lengths. New rule: on the **first valid Done**, set `originalDoneDay = doneDay = max(TODAY, _start)` **once**. On re-open, **keep `originalDoneDay` (never null it)**, set `doneDay = null`. On re-Done, saved-time math uses the **worse (later) of `originalDoneDay` and the new actual doneDay** (§10.3). All buffer/saved-time reads `originalDoneDay`.

**Valid Done (precondition for the freeze).** A Done is *valid* only when all gates that apply to the flow are green:
- **Tech:** both Verifying gates green (below) AND zero open blocking children.
- **Design:** reached Approved.
- **Non-tech:** **[FIX — closes the early-flip loophole]** since non-tech has no gates, Done cannot be set **before the computed `estEnd`** unless the owner approves an "early close" with a reason (logged). This prevents flipping a barely-started non-tech task to Done at day 5 to bank a forever-early credit.

**Verifying gate (Tech only):** holds until BOTH (a) automated = CI pass + no Sentry in the watch window, and (b) human QA = **shown only if a QA role exists** (tester hits Pass/Fail). **[FIX]** Today the QA row is shown unconditionally with auto-pass hardcoded. Both green → Done.

**Auto-bug loop (core mechanic):**
- **[BLOCKER FIX]** `autoBug()` calls undefined `buildSegs()` (1358, 1362) → ReferenceError on every QA-Fail/Sentry hit, swallowing failures. Replace both with `computeSchedule(it)` (rebuilds all segs at 935).
- On Fail/Sentry: sub-bug auto-created under the exact task, carries git context, marked `bug.auto = true`, assigned to the parent's assignee **after liveness check**, visible to assignee + initiative owner.
- **Parent RE-ENTERS Verifying** (gates reset to pending) — **NOT** "In Progress" (today line 1361 is wrong).
- **Model the open bug as a first-class BLOCKER of the parent**, so the parent shows a **named red lead** ("held by bug #..") whose length tracks the child ETA — reuses blocker rendering, removes the anonymous overrun blob (969), closes the trivial-open-child loophole, lets the chain name the bug. The child baseline **never** resets the parent `committedBase`.
- Bugs ripple DOWN; closure ripples UP. **Last child closing → parent re-enters its own Verifying** (never jumps straight to Done).
- **Nothing reaches Done with an open BLOCKING child.**

**Escape hatches (reporter-pain) — with self-judging closed:**
- **Ship-anyway disposition.** A sub-bug can be dispositioned "non-blocking / ship-anyway" (logged, reason required); it stays open as a tracked follow-up and does NOT gate Done. **[FIX — closes owner-judges-own-homework]** For a **machine-detected auto-filed regression** (`bug.auto === true`: QA-Fail / Sentry / CI), ship-anyway requires **reporter- or QA-role co-sign**, never owner-only — otherwise the same owner who is overrunning could file-and-dismiss their own regression to launder the overrun (§10.5). **Owner-only** dispositioning is reserved for **manually-filed cosmetic** bugs (`bug.auto === false`). Blocking children still hard-gate Done.
- **Departed/moved assignee:** add `member.status (active|pto|departed|moved)`. autoBug: departed/moved → assign to **initiative owner** (always non-null), tagged "orphaned". PTO-now → owner-as-cover + hold parent "awaiting triage" (pause ship clock), not hard-red.
- **Bogus AI item:** owner can **dismiss-as-invalid** (clean removal + re-check parent gate), **merge-into** (dedupe + transfer blocker), or **split**. Closing re-evaluates parent Verifying re-entry.

**Rollup / critical chain:** the moment any task's computed completion crosses the at-risk predicate (§7) → initiative shows RED and surfaces the **critical chain** (task → block → contention → person), the one thing to fix. Computed from the live schedule every recompute; target is a **day index**, never a display string. A one-time event fires when a task first crosses `committedBase` in the past so the chain surfaces deterministically.

---

## 10. ANTI-GAMING INTEGRITY RULES (each a closed loophole)

1. **Baseline re-freeze via date field → CLOSED.** `committedBase` immutable after first commit; no edit nulls it (§3.3). Deliberate rebaseline requires owner approval + reason, logs "rebaselined D{old}→D{new} by {who}", keeps the original tick as a ghost. **[USER §13.3]** owner-only.
2. **Far-future promised day → CLOSED, with a concrete formula.** Slip anchors to an `expectedStart` **independent of the editable plan**, defined as:
   `expectedStart = max( initiativeStart + Σ(blocker spans on the critical path), committedBase − ownDevSpan )`.
   A task ages past its dev-span / past the numeric target **regardless of plan** and counts to at-risk. **[USER §13.7]** Without owner approval, `plan` may not exceed `committedBase − ownDevSpan` (the default cap). **Honest-far-future exemption:** a task with a genuine resolvable external dependency (§3.4 cross-initiative) is exempt from the cap and is attributed to the external blocker, not flagged against the assignee — so honest users waiting on a real Q3 launch are not mis-flagged.
3. **Mark-done-early-then-reopen → CLOSED on both directions.** Done is rejected unless **valid** for the flow (§9), which now blocks the non-tech early-flip too. `originalDoneDay` is frozen at the **first valid** close (an *invalid* early flip is rejected, so it can't bank a fake early credit). On re-open it is never nulled; on re-Done, saved-time uses the **worse (later) of `originalDoneDay` and the new actual doneDay** — re-opening and finishing late cannot preserve a too-early credit. Reopen is logged; re-leaving Done keeps `committedBase`.
4. **Reassign-to-dump / silent over-allocation → CLOSED.** `committedBase`, original plan, and the prior-owner overrun survive the handoff as history. New-owner start honors real freeDay+OOO (§3.1/§3.5), not a fresh TODAY+1 reset beyond the single post-commit pass. Own later tasks gated by capacity floor (§3.6); over-allocation badged on the avatar.
5. **Overrun laundered as a sub-bug → CLOSED.** The open bug is a first-class blocker; the parent shows a named red lead tracking the child ETA (§9). Child baseline never resets parent `committedBase`. Parent re-enters Verifying, not In Progress. **And the dismissal path is closed:** ship-anyway on a machine-detected `bug.auto` regression needs reporter/QA co-sign (§9), so the overrunning owner cannot self-dismiss the regression they caused.
6. **Blocked-flag / To-Do parking abuse → CLOSED, without punishing the blocked.** Staleness is **status-independent**, but **blocker-induced lateness is excluded** (§10.6): only an **unblocked** To-Do whose own `plan + grace` is past `expectedStart` shows an overdue lead and counts to at-risk. A To-Do held by an unfinished dependency is attributed to that blocker's chain (§4 rank-2) and does **not** independently count — no double-counting, no blaming the assignee for someone else's slip.
7. **devH padding before freeze → CLOSED.** `committedBase` and buffer/slip are computed from immutable `devH_ai`, not the human `devH` (§3.3). Padding the working `devH` (even before the first commit) produces **zero** fake buffer; any `devH > devH_ai` needs owner approval + reason + log.
8. **Canceled-blocker blame-laundering → CLOSED.** Canceled = non-blocking; dependents release immediately (§3.4).
9. **Hide a handoff delay behind a self-created blocker → CLOSED.** Because the lead region is segmented day-by-day (§4), a blocker covers only `[plan…blockerEnd]`; the purple **VACANT** portion `[blockerEnd…new-owner start]` always renders. A reassigner cannot bury their handoff-delay scar by attaching a trivial blocker — both segments show, each attributed to its real cause.
10. **Vacant scar auto-erodes as the clock moves → CLOSED.** The VACANT gap's **left edge is the frozen handoff day** `t.owners[].toDay` (§3.8), not a live `min(TODAY, start)`. Only the **right edge** (new-owner start) recomputes live. The realized handoff delay is preserved as history even as TODAY advances toward the new owner's free day.
11. **Preview leaks a frozen baseline → CLOSED.** Hover-preview runs on a deep clone; no field, `base` included, leaks to the persisted model (§6.6).

---

## 11. EDGE-CASE TABLE (every undefined case → single resolution)

| Case | Resolution |
|------|-----------|
| Reassigned **AND** blocked on the same lead | Segment day-by-day: `[plan…blockerEnd]` = striped BLOCKED (named), `[blockerEnd…new-owner start]` = purple VACANT. Both render; one ladder drives cause + render (§4, §10.9). |
| Weekend inside an overdue/vacant/buffer/blocked lead | **ORANGE** (post-pass over every cell before coalescing). |
| Circular blocker chain (incl. capacity edges) | DFS detect (capacity edges included); drop cyclic edge for timing; "circular dependency" error + banner. Cap never resolves it. |
| Canceled blocker | Non-blocking; dependents slide left + toast. |
| Cross-initiative blocker, resolvable | Gate on real end, "external" badge; exempt from far-future cap (§10.2). |
| Cross-initiative blocker, unresolvable | "external · status unknown" striped lead; excluded from green rollup. Never treated as unblocked. |
| Promised day < TODAY (To-Do), **unblocked** | OVERDUE. Start floored at TODAY; lead plan→TODAY red-dotted, length `TODAY−plan`, shown immediately. Counts to at-risk past `plan+grace`. Picker allows past days labeled "overdue start". |
| Promised day < TODAY (To-Do), **blocked** | Attributed to the blocker chain (§4 rank-2); does NOT independently count to at-risk (§10.6). |
| Computed completion > window | Window grows; bar reads "beyond target · +Nd past D{target}". Never clamped to edge. |
| 1-hour bug (sub-2-day task) | **[FIX — line 894, `Math.max(2,…)`]** `workDays` floor = **1** working day. **Applies only to tasks whose `committedBase` is NOT yet frozen**; already-committed tasks keep their frozen base (§1.1, §3.3 determinism note) — two identical 1h tasks committed under different floors keep their own frozen baselines, never recomputed. Note: autoBug default `devH=8` (1357) → 2 days regardless, so floor=1 is reachable only via manual entry. **[USER §13.8]** whether sub-bugs may go sub-2-day. |
| `nextWork` exhausts 90-day cap | Explicit error "no working day for {who} in window". Never returns a non-working day. |
| Deep blocker/capacity chain beyond old `+3` slack | Loop sized to the proven acyclic bound over blocker **and** capacity edges; asserts no `changed` on the final pass; flags non-convergence rather than exiting silently. |
| Same person, two unblocked overlapping bars | Serialize the owner's own later task via the capacity floor (§3.6) + over-allocation badge. Never silent overlap. |
| Task re-opened then re-Done | `originalDoneDay` frozen; saved-time uses the worse of original vs new actual (§10.3). Bar length doesn't improve from the re-open cycle. |
| Non-tech task flipped to Done before `estEnd` | Rejected unless owner approves "early close" + reason (§9). No fake early credit. |
| Departed assignee gets auto-bug | Reassign to initiative owner, tagged "orphaned". |
| Machine-detected regression dispositioned ship-anyway | Requires reporter/QA co-sign (`bug.auto===true`, §9/§10.5). Owner-only allowed only for manual cosmetic bugs. |
| Trivial cosmetic sub-bug at launch | Owner dispositions "ship-anyway" (logged); doesn't gate Done. |
| OOO retroactively added in the past | Ignored for already-realized work (past immutable, §2.7). |
| Festival missing for a region | Falls back to empty global default (weekends only); existing `[16]` is US-CA only (§2.5). |
| devH padded above AI recommendation | Buffer/base computed from `devH_ai` → zero fake buffer; `devH > devH_ai` needs approval (§3.3, §10.7). |

---

## 12. DELIBERATELY CUT (and why)

| Cut | Why |
|-----|-----|
| **Blanket / unrelated-task auto-serialization** | Caused complaint #4 (editing one task shifted *unrelated* ones). **DO NOT REINTRODUCE.** **Reconciliation with §3.6:** what is cut is serialization of *unrelated* tasks. The §3.6 capacity floor is a **different, bounded** mechanism: it moves **only an assignee's own later-promised task** (strict `plan`-then-`id` order), only when an earlier *same-owner* task changes. Editing task A may move same-owner task B (intended); it may never move an unrelated task. |
| **Permanent contention scar `_scar`** | Name-and-shame; replaced by the lossless audit log. |
| **3 of 5 blue gen-shades** | Unreadable past 2 steps on a 20px bar. Gen is a pure log field; bar keeps ≤2 shades. |
| **Old anonymous solid-green "early" kind** | Was emitted for projections too, making realized-vs-projected indistinguishable. **NOT fully cut** — solid green is now reserved for *realized* saved time (Done before deadline, §4/§5); projections use green-dotted. The dead `.gseg--early` selector is removed; the two live green classes are `.gseg--saved` (solid) and `.gseg--spare` (dotted). |
| **Cross-hatch xover vs solid overrun split** | Same logical state ("at/past committed estimate") flipping color on a moving TODAY boundary reads as a spontaneous bug. Collapsed into one AT-RISK red + a static neutral deadline tick. |
| **`both`-split lead as a permanent kind, blue-slip, purple connector** | Accreted redundant late-renderings; dead CSS. The blocked+vacant lead is now produced by the **per-day ladder** (§4), not by reviving a monolithic `both` kind. |
| **Percent-of-bar / percent-of-track positioning** | Root of "colors not aligned." One absolute-px frame replaces all of it (§1.5). |
| **Permanent multi-hop history on the bar** | Lossy (middle owner dropped) and illegible. Bar shows current work + recent-handoff prefix/vacant only; lossless history in `t.owners` + activity log (§6). |
| **Hardcoded "~3 days late" rollup string** | Lied about real slip. Derived from computed completion vs target (§7). |
| **`redrawAll()` partial repaint** | Left rollup/stats/chain stale. One `act()` path replaces it (§7). |
| **Legacy `slip>0 || bounced` at-risk count** | Made the stat strip disagree with the bar. Replaced by the single completion-`≥`-`committedBase` predicate (§7). |

---

## R. Reprioritization & Proposal Engine (replaces naive serialization)

*Replaces naive auto-serialization-on-overlap. Each person owns one explicit, cross-initiative **priority queue**; the v7 engine lays that queue across their real working calendar; **feasibility** = every task finishes strictly before **its own** initiative's `committedBase`; dragging a task to a new rank shows — before commit — exactly which other tasks turn GREEN or RED; an **IDEAL-RANK** button computes a min-lateness order if one exists; and assigning to a loaded person opens a **proposal** whose every date is engine-computed, negotiated by accept/counter/reject. Adds **no new bar states** (§4's six stand). The only human inputs are **rank, accept, reject/counter** — never a typed date.*

### R.0 — One-sentence definition
Each person has an ordered priority queue of their open tasks; the engine serializes that queue across their working calendar; a task is **feasible** iff its computed `_end` is on-or-before its own initiative's immutable `committedBase`; drag-to-rerank, IDEAL-RANK, and proposals all preview on a **deep clone** and commit through the single `act()` path; every proposed date is **derived from `devH_ai`**, never typed.

### R.1 — DATA MODEL (additive)
**R.1.1 — Task new fields:** `rank` (the only human-turned queue knob, per-person, cross-initiative; null = back of queue), `queueOwner` (=`who`), `pinned`+`pinReason` (owner/manager only), `earliestStart` (owner-approved logged "don't start before D" — replaces using `plan` as a floor), `proposal`, `acceptedRank`+`acceptedEnd` (feasibility floor on accept), live `_queueStart/_start/_end/_feasible/_lateBy`. **`plan` is non-authoritative for scheduling** (display anchor only).
**R.1.2 — `committedBase` redefined as a PURE FUNCTION** (fixes a latent bug: the old freeze from `estEnd` was queue-position-dependent, so rank>1 tasks read falsely at-risk): `committedBase(t) := layWork(nextWork(plan, who), ceil(devH_ai/HPD), who).end` — "if this were the only thing on your plate, starting on its promised day." Independent of queue position and compute order; identical for identical tasks. It is the *promise*; `_end` is the *queued reality*; the gap is what RED measures. **Migration:** recompute every `t.base` this way on deploy; backfill `rank` from `committedBase` then `taskId` so the first render matches today's order.
**R.1.3 — Member:** `queueRev` (optimistic-concurrency token), `overAlloc` (count of RED tasks → §3.6 avatar badge).
**R.1.4 — Proposal entity:** first-class, with engine-computed `calcEarliest/calcEnd/feasible` at each step, `turn`, `counterCount`, `calcQueueRev` (compare-and-swap key), per-proposal `slaStart/slaDeadline`, and a lossless `thread` of `Msg`s. No date in it is ever typed.

### R.2 — THE PER-PERSON PRIORITY QUEUE
**R.2.1** generalizes §3.6's pairwise floor to one total order (rank-k's `_end` floors rank-(k+1)). **R.2.2 QUEUE-LAYOUT** lays the rank-sorted queue across the person's calendar using the unchanged §3.1 canonical start formula, `devH_ai` (not `devH`); `freeDay` is **always** the prior task's `_end` (strict serialization). `plan` is **not** a floor. Blockers gate even rank-1 (shown honestly). Cross-initiative is native (queue filtered by `queueOwner`; each task judged vs its own `committedBase`). **R.2.3 ORDER-KEY** = `(topoLayer, rank ?? +∞, committedBase, taskId)` — fully deterministic; renumbered 1..n on every reorder. **R.2.4** pinned tasks hold rank, owner/manager-only, capped (R.10.4). **R.2.5** a task may never rank above its own same-person blocker (rejected at drop) → single-pass convergence. **R.2.6** strict `freeDay=_end` by default; "backfill the idle gap" is an explicit, labeled, per-person opt-in. **R.2.7 combined-graph cycle guard:** the §3.4 DFS runs over capacity+blocker edges together; a mixed cycle breaks at the softest capacity edge (largest `rank,taskId`) and flags "runs in parallel." The fixpoint loop must never emit with `changed==true`.

### R.3 — FEASIBILITY (one boundary convention)
`feasible(t) := _end <= committedBase(t)`; **at-risk ⇔ `_end > committedBase` (strict `>`)**. Exclusive end everywhere: `_end` = first free day, `committedBase` = first late day; a task finishing *at* the deadline shipped on time. **Fix `initiatives.js:959`** so `feasible()`, `wkind()`, and the rollup share this one boundary. RED is the §4 state-5 at-risk red, surfaced as a **list-row tint + drag overlay, not a 7th bar fill**. Unresolvable-external-blocker tasks are excluded from rollups.

### R.4 — DRAG-TO-RERANK WITH LIVE GREEN/RED IMPACT
Two surfaces: the **Queue List** and the **Gantt person-lane** (discrete rank reorder, not free time-drag). **R.4.2** impact = pure function over a **deep clone** of every initiative touching the person (computeScheduleAll, no live mutation, nothing leaks). **R.4.3** classify each task RED (now breaches +Nd) / GREEN (was-red→now-ships) / UNCHANGED / DRAGGED; **at scale (15 tasks/4 initiatives) animate ONLY the deltas** — a 3-row change, not a 15-row repaint; every chip states whether it still beats *its own* initiative deadline. **R.4.4 commit on drop** through `act()`; a same-initiative new breach = light self-confirm; a **cross-initiative breach of another initiative's accepted/pinned task → `pending-cross-consent`**: the sacrificed task's owner gets a **turn** (accept/counter/reject), not a buried notification — closing the silent-dump door. **R.4.5** pinned can't be dragged; a blocked task dragged to #1 still shows it starting at the blocker end (never lies about physics).

### R.5 — IDEAL-RANK (deterministic, named, verdict-first)
**R.5.1** = **EDD (Earliest-Due-Date)** per person: sort ascending by `committedBase`, tiebreak frozen critical-path slack then `taskId`. EDD **provably minimizes maximum lateness** on a single resource (Jackson's rule) — if a feasible order exists it finds one, else it gives the smallest worst breach. With release times exact min-`Lmax` is NP-hard, so EDD is a **named deterministic approximation + honest verdict**, not claimed-optimal. **R.5.2** slack is computed once against the live pre-rerank schedule and **frozen** as a sort key (kills the circularity). **R.5.3** terminates: one `O(n log n)` sort + one layout + one scan. **R.5.4** local: re-sorts **one person's** queue only, reports cross-initiative breaches read-only. **R.5.5** verdict never hidden — feasible → "all N ship on time"; infeasible → "best case T7 +3d, bottleneck PK (54h committed before D11 vs 36h available)" + options (cut scope, move deadline, reassign, add capacity). **R.5.6 single-writer = the assignee** owns their rank; owners/reporters only *propose* via the logged escalation bump. **Verdict-first UX:** click shows the outcome summary immediately + **Apply** (one commit) / **Review changes** (steps through only changed tasks).

### R.6 — PROPOSAL / NEGOTIATION STATE MACHINE
**R.6.1 — DEFAULT IS FRICTIONLESS.** Assign = task lands at the queue back at engine calc-earliest, bar renders, **zero dialogs** — even for a busy person. A proposal is forced **only** when (1) the reporter typed a `requestText`, (2) the new task itself breaches, or (3) the slot pushes an existing accepted/pinned task green→red. **"Loaded" = "this assignment costs someone a deadline," not "this person is busy."** A clean feasible slot is direct-scheduled with a **contestable grace-window notice**.
**R.6.2 states:** `proposed ↔ countered` (accept/counter/reject/withdraw; auto-schedule on SLA; cross-breach → pending-cross-consent). **R.6.3 authority table:** reporter proposes; the `turn` party accepts; counters are a **rank choice** (engine recomputes the date) — **the assignee can never type a date**. **R.6.4** every proposed date = `proposeAt()` on a deep clone from `devH_ai`. **R.6.5 escalation levers** (each previews live impact, each logged): bump priority (→ drag-impact, cross-breaches route to consent), reassign, cut scope (real cut = `devH_ai` down, owner-approved + §10.1 rebaseline — display `devH` does nothing), move the initiative deadline (§10.1). **R.6.6** lossless audit. **R.6.7 acceptance = a feasibility floor (`acceptedEnd`), not just a rank:** a later *human* rerank past it needs the accepted owner's approval, but an *upstream blocker slip* is allowed and flips RED honestly (physics vs deliberate reorder). **R.6.8 accept is compare-and-swap on `queueRev`** (kills mutual-proposal double-accept). **R.6.9 counter cap N + non-resetting per-proposal SLA → auto-schedule at calc-earliest** (kills stall-to-death; the auto date is derived, undisputable).

### R.7 — INTEGRATION
One recompute path (`act()`), `computeSchedule` extended not forked (QUEUE-LAYOUT feeds the §3.1 `assigneeNextFreeDay` term), all previews deep-clone-pure, `committedBase` pure & immutable, `devH_ai` everywhere, **no new bar states**, at-risk/rollup unified on `_feasible`, determinism preserved (ORDER-KEY ends in `taskId`, EDD stable with frozen slack, one writer per queue, CAS accept).

### R.8 — UI PLACEMENT
**R.8.1 Queue List** = new view peer to Gantt/Plan/Board/Triage: per-person ranked rows across all initiatives, header verdict first ("PK — 2 of 15 at risk · worst T7 +3d · bottleneck 54h before D11 vs 36h"), drag handles (delta-only animation), verdict-first IDEAL-RANK, owner/manager-gated pin. Linear-clean, hairline, mono micro-labels, no boxy cards. **R.8.2 Gantt** stays full-width; in-lane drag = discrete rank reorder; only delta bars recolor. **R.8.3 Ticket page** gains a Rank row + Proposal thread panel (each `Msg` stamped with engine `rank/D→D/feasible`, buttons gated by turn+authority). **R.8.4 Inbox copy separates commitment vs projection** — never a bare date: "Earliest start today: D14→**projected** finish D17 (moves if upstream slips). **Committed deadline: D20 ✓** (commitment)." Prevents a felt-broken-promise.

### R.9 — ANTI-GAMING CLOSURES
`plan` inflation (dropped from floor+order); counter-stall (cap+SLA→auto-schedule); cross-initiative force-breach (bearer consents via turn); pin-hoarding (owner/manager-only, capped, infeasible pins don't constrain); weaponized bump-after-accept (`acceptedEnd` floor); cut-scope-then-reinflate (math uses `devH_ai`); rerank-to-fake-feasibility (`committedBase` pure); hide-a-breach-behind-AI (verdict-first names the bottleneck); preview leak (deep-clone pure); deadline-move (only §10.1 lever, logged + ghost tick).

### R.10 — NOT DONE: no LLM in the schedule (EDD is a deterministic sort; an LLM may only *draft* request text / *summarize* a thread, never a number); no free time-drag; no auto-serialization of unrelated tasks; `rank` does not override the initiative's cascaded Priority/Label.

### R — Decisions for the user (subsystem)
1. **Pinned-capacity cap (R.10.4)** — max Σ`devH_ai` of pinned tasks as a fraction of hours-to-nearest-deadline → **Recommend 50%**, per-initiative configurable.
2. **Counter cap N (R.6.9)** → **Recommend 2**.
3. **Proposal SLA (R.6.9)** → **Recommend 2 working days**.
4. **Idle-gap backfill (R.2.6)** → **Recommend default OFF (strict honest idle); backfill an opt-in toggle.**
5. **IDEAL-RANK rule (R.5.1)** → **Recommend EDD default + a labeled "respect pins & critical chain" variant.**
6. **Grace-window for clean direct-scheduled assigns (R.6.1)** → **Recommend 1 working day.**

---

## 13. DECISIONS LOG

**LOCKED by the user:**
1. **Capacity model (§3.6).** ❌ Naive auto-serialization is REJECTED. Replaced by the **Reprioritization & Proposal Engine** (§R) — drag-to-rerank with live green/red feasibility, deterministic "ideal-rank" auto-button, and reporter↔assignee proposals slotted at the calculated earliest. All deterministic math, not AI.
2. **Reassign lead color (§5).** ✅ Purple vacant (preserves handoff history).
3. **Rebaseline policy (§10.1).** ✅ Owner-only, always logged + ghost tick.
4. **Cosmetic ship-anyway (§9).** ✅ Owner-only + logged for *manually-filed cosmetic* bugs. Machine-detected regressions (`bug.auto===true`) still require reporter/QA co-sign — non-negotiable.
5. **Green semantics (§4/§5).** ✅ Two render modes, one meaning: **solid green bar = realized saved time** (Done before deadline); **green dotted line = projected spare** (early start / under-estimate, bar keeps its length).
7. **Far-future plan cap (§10.2).** ✅ Cap with owner override: `plan` may not exceed `committedBase − ownDevSpan` without owner approval; resolvable external-dependency tasks are exempt.

**Defaulted (recommended; change anytime):**
6. **To-Do staleness grace (§10.6).** 1 working day past `expectedStart` before an **unblocked** To-Do counts at-risk.
8. **Sub-2-day floor for sub-bugs (§11).** Manual tasks may go to a 1-working-day floor; auto-filed sub-bugs stay at the 2-day floor (autoBug `devH=8` already yields 2).

*(Confirm the §10.2 "approval owner" = initiative owner unless you say otherwise.)*
