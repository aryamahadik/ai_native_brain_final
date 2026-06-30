# ACT SECTION — END-TO-END BUILD PLAN (grounded, phased)

Source of truth: `frontend_map/ACT-SCHEDULING-RULES-v7.md` (the contract) + `frontend_map/app/js/views/initiatives.js` (820–1364, the v7 dummy **ground-truth engine — read-only spec, never edited**). Real app = `act/` (backend) + `frontend/components/act/` (frontend).

## Ground-truth corrections (from the deep map)
- The real `frontend/components/act/GanttView.js` **already** positions bars in one absolute-px frame (`xOf(dt)`), so the §1.5 "colors not aligned" bug does **not** exist here. Only **inner segments** still use flex-stripes → must move to per-day absolute px in Phase 5.
- Existing engine already schedules task windows (`sched.planned_starts_at/ends_at`), has `build_people_busy` + `availability.py`, flow state machine, gate logic, auto-bug.
- **Naming clash:** the existing `/api/act/{iid}/proposals` is **Decide→Act solution intake**, NOT §R reprioritization. New §R proposals live at `/api/act/proposals/{pid}` + a NEW `act/proposals.py`.
- HPD is 8 today; spec wants 6 (`ACT_HPD`, gate to new initiatives — committedBase is write-once).

## What's missing (priority order)
1. Immutability: `devH_ai`, `committedBase` (write-once, pure-fn).
2. Capacity queue / `rank` / ORDER-KEY / over-alloc (replaces naive `lane_free`).
3. Owner history (`owners[]`, frozen `toDay`), live reassign recompute.
4. §R proposals (negotiation state machine).
5. Bar-state machine reduction (kill sticky contention; add VACANT, saved/spare green).
6. **Calendar-sync feature (the user's headline)**: task→calendar mirror, `/availability`, overlap UI, member region/timezone.
7. Single at-risk predicate (`_end ≥ committedBase OR open blocker`) shared by rollup + badge + bar.

## THE HEADLINE FEATURE (build FIRST — user's explicit ask)
**Assigner-overlap + task→calendar sync + Gantt-overlap.** When a task is assigned to someone (no consent needed), it lands on **their** calendar (`busy` event, tagged `from_task`); the assigner sees that person's **overlap times**; the Gantt shows who's **over-allocated**; a full sync of users + calendars + tasks so the PM sees what's going on.

- **B.data:** `users.timezone/region/work_start_min/work_end_min` (schemaless). Task: `+calendar_event_id`.
- **B.endpoints:** `GET /api/act/people/{uid}/availability?from&to` (calendar busy ∪ assigned-task windows ∪ OOO/festival → intervals + conflicts); `POST /api/act/tasks/{tid}/mirror-event` (idempotent per `calendar_event_id`; create/update/delete the assignee's busy event); availability also feeds the picker.
- **B.seam:** `api_routes.act_update_task` — after assignee change → mirror event (guard the task→event→task loop via `from_task` meta; calevents ignores task-sourced updates). `availability.build_people_busy` — add a 2nd query over `act_tasks` (assigned, not-done) appending `(planned_starts_at, planned_ends_at, 'task')`; cap by named person_ids.
- **B.frontend:** NEW `AvailabilityOverlay.js` (person mini-timeline: calendar blocks + tasks + conflicts), `PeoplePicker` hover (earliest-start + load + over-alloc + date-impact), `GanttView` over-alloc badge + overlap rows, `actApi` (+getPersonAvailability/mirrorEvent), `act.css`.

## ENGINE PORT (A) — files
- `act/scheduler.py` heavy rewrite (committed_base pure-fn, rank queue + ORDER-KEY, DFS cycle guard, 6-state per-day ladder, single at-risk predicate, HPD→6).
- `act/store.py` additive (task fields; committedBase write-once in persist_task).
- `act/engine.py` additive (owner history on reassign, recompute(todayFloor), auto-bug→parent.blocked_by, doneDay freeze, ship-anyway co-sign).
- `act/availability.py` rewrite query (per-region festivals + assigned-task intervals + timezone).
- NEW `act/queue.py` (per-person ranked layout + ORDER-KEY + feasibility + detect_cycles).
- NEW `act/proposals.py` (§R proposal state machine: counter cap + SLA + CAS).

## PHASES (each compiles independently)
1. **Immutability + HPD** — task fields + committedBase write-once + pure-fn + single at-risk predicate.
2. **Capacity queue + cycle guard** — `act/queue.py`, swap `lane_free`, over-alloc count, `/rank` `/ideal-rank` `/queue`.
3. **Owner history + reassign + auto-bug-as-blocker** — engine.
4. **Calendar-sync backend** — members region/tz, availability extension, mirror + availability endpoints, assign seam. *(headline — pulled EARLY)*
5. **Bar-state rewrite + Gantt segments** — per-day ladder, VACANT/saved/spare, deadline tick, over-alloc badge.
6. **Assigner UI** — AvailabilityOverlay + PeoplePicker hover + dry-run preview.
7. **Queue List view** — QueueListView + drag-to-rerank + IDEAL-RANK.
8. **§R Proposals** — proposals.py + ProposalThread.

## EDGE CASES (§10/§11) — enforced where
plan-cap (≤committedBase−ownDevSpan, approval+log) · devH>devH_ai approval · non-tech early-flip gate · machine-bug co-sign · doneDay freeze (worse of original/new) · auto-bug first-class blocker · DFS cycle (drop lowest-priority capacity edge, never blocker) · cross-init blockers (external "status unknown" badge, never unblocked) · sub-2-day floor · nextWork exhaustion assert · per-region festivals · OOO immutability (reject retroactive) · proposal SLA auto-schedule · idle-gap backfill opt-in.

## HIGHEST RISKS
1. Queue determinism (ORDER-KEY ends in taskId; property shuffle test before Phase 2 ship).
2. Mixed blocker+capacity cycle guard (DFS + timeout test).
3. Gantt inner-segment render (outer frame already correct; pixel-diff 3 zooms).
4. committedBase write-once + HPD migration.
5. Calendar circular-update loop (`from_task` meta guard).
6. Proposal naming clash (use `/api/act/proposals/*` + `act/proposals.py`).

## TEST PLAN
Backend: determinism (100× shuffle), committedBase immutability, cycle guard (blocker/capacity/mixed + timeout), at-risk parity (badge==red==rollup), auto-bug loop, calendar-mirror idempotency, availability merge, proposal state machine, HPD migration. Frontend (preview, both themes): Gantt render 3 zooms, VACANT/saved/spare, AvailabilityOverlay conflicts, queue drag, proposal thread, E2E lifecycle on a seeded workspace (drop after).
