# Act Scheduling Engine — Rule Guide (DRAFT for approval)

> One principle: **deterministic**. Every input (tasks, hours, deps, assignees, calendar)
> produces exactly one schedule and one set of bar colors. No undefined cases.

---

## 1. Two clocks (the foundation — this is what fixes the weekend math)

- **Working time** drives *capacity / duration* — how long work actually takes.
  Measured in **working days** (via dev-hours). Weekends, festivals, and a person's
  OOO are NOT working time.
- **Calendar time** drives *dates and deltas* — where bars sit and how "late/early"
  reads to a human. Measured in **calendar days** (includes weekends/festivals/OOO).
- `HPD` = hours per working day (currently 6). `workDays = ceil(devH / HPD)`.
- A **working day** = Mon–Fri **and** not a festival **and** not the assignee's OOO.

---

## 2. The calendar

- **Weekend** = Saturday + Sunday. Fixed, applies to everyone.
- **Festival** = admin-maintained regional calendar. If none is set for a region →
  warn ("no festival calendar set for [region]") and treat weekdays as working — never
  silently compute wrong dates.
- **OOO** = per-person, from their connected calendar. Affects only that person's tasks.

---

## 3. Start date — RULE: a start is never on a non-working day

A task's **earliest start** = the latest of:
1. its ready/plan date,
2. the finish of every unfinished blocker (dependency + blocked-by),
3. the assignee's earliest free date (after their already-committed work).

Then **snap forward** to the next working day if that lands on a weekend / festival /
that assignee's OOO. **Recommendations and assignments never start on a non-working day.**

---

## 4. Laying the work on the calendar

Place `workDays` of work from the start, consuming **working days only**. Any
weekend / festival / OOO day the span crosses is skipped for work but **still occupies a
calendar day** and renders **orange** inside the bar.

- End date = the calendar date the last working hour lands on.
- Example: a 3-working-day task starting **Friday** → Fri (work), Sat+Sun (orange),
  Mon+Tue (work) → ends Tuesday. Calendar span = 5 days, work = 3 days.

---

## 5. Deltas / slip / lead — RULE: shown in CALENDAR days (weekends count)

Every number shown to the user — candidate "can start in N", bar lead length, the slip
window, the "+Nd / −Nd" vs the best candidate, the "ships N days late" banner — is
**calendar days** (real elapsed time), **not** working days.

- **Your example:** best candidate can start Wed; this person (free Fri) can only start
  next Mon. The working gap is 3 days, but it is **shown as +5 days** (Thu, Fri, Sat,
  Sun, Mon) because the weekend elapses. The human sees the true wait.
- So: capacity math = working days; every number on screen = calendar days.

---

## 6. Color state machine — RULE: weekend/festival/OOO = ORANGE, never red

Reading a bar left → right:

**LEAD** (the gap before work starts) — length = **calendar** days of the gap:
| Color | Cause | Behavior |
|---|---|---|
| Red | **Blocked** | names blocker + its owner; **clears** when the blocker is Done (bar slides left) |
| Red | **Contention** | names the ticket eating the assignee; **permanent** (historical scar) |
| Split | **Both** | bar splits into two vertical stripes, each by its own rule |
| Blue | **Slip** | a plain gap with no specific cause |

**WORK** (the actual effort), colored by assignee (To Do = hollow, In Progress =
part-filled, Done = solid):
- **Weekend / festival / OOO days inside the work span = ORANGE** (never red). They are
  non-working calendar time the bar passes over.

**TRAILING:**
| Color | Cause |
|---|---|
| Red | overrun / extended hours / regression bounce (grows right; dependents slide) |
| Green | early finish / early start (fills freed time) |

**Today** = a vertical accent line on the current day.

**Precedence** (when several could apply to one day): a non-working day is **always
orange** inside a work span. Red is reserved for *cause* states (slip/block/contention/
overrun). Red and orange never share a day.

### 6.1 The deciding question — orange vs red
> "Is this day non-working time for **this task's own span** (weekend / festival / this
> assignee's OOO)?" → **ORANGE.**
> "Is this task **waiting on something else** (a blocker, or its assignee tied up on
> another ticket, or an upstream task that ran over)?" → **RED**, and it must be named.

### 6.2 A red lead is NEVER anonymous — it always names its cause
- **Blocked:** show the blocking ticket's **ID + name + that ticket's assignee**
  ("Blocked by T2 · Pre-warm pool · Sofia"). Clears when T2 is Done.
- **Contention / not-started:** show the ticket **currently consuming the assignee**
  ("Nadia is on T1 · Edge cache") — i.e. *why they haven't started yet*.
- Shown in three places: the lead segment, the bar hover tooltip, and the ticket banner.

### 6.3 Assignee identity ON the bar (every bar, every section)
- Every bar carries the **assignee's avatar + name on the bar itself**, not only in the
  left label column.
- **Every colored section** shows the avatar of whoever is *responsible for that section*:
  - **work** sections → the task's assignee (same avatar repeated across all work
    sections of that bar),
  - **blocked lead** → the **blocking ticket's owner** (the person who must finish to
    unblock it),
  - **contention lead** → the **assignee** (who is tied up) + the consuming ticket.
- If one assignee owns the whole bar, their avatar appears consistently on each section.

---

## 7. Dependency propagation

- Blocker still within deadline → dependent slides to the blocker's current finish (snap
  to working day); lead = calendar gap.
- Blocker finishes / marked Done → block clears; dependent slides left.
- Blocker's deadline passes with no update → dependent **freezes** with a red start.
- Blocker re-dated → dependents recompute off the new date, keep blocked status, move
  forward.
- Editing dev-hours, dragging a bar, or reassigning → recompute the whole chain.

---

## 8. Contention / serialization

- Same person on two overlapping tasks → **auto-serialize**: the second starts when the
  first frees the person (snap to working day). The second carries a contention lead that
  **names the exact ticket(s)** consuming them.
- **Permanent scar:** once contention has pushed a task, reassigning it to a free person
  does **not** erase the mark — the bar keeps the original person + ticket that caused the
  move (it's a historical fact about why the date moved).

### 8.1 OOO ripples downstream as RED, not orange
- OOO on task A: A's bar shows **orange** for the OOO days, and A finishes later (the
  missed hours push its end forward).
- The next task B held by the same person starts late **because A ran over** → B's lead is
  **red (contention)**, naming A ("waiting on A — assignee was out / A overran"). It is
  **not** orange, because B has no OOO of its own — it is paying for A's overrun.
- General principle (same as §6.1): orange = a task's *own* non-working time; red = a task
  pushed by *something else*.

### 8.2 Reassignment MUST move the bar (this is the bug to fix)
Selecting a new candidate immediately:
1. moves the bar to the new assignee's earliest **working-day** start,
2. recolors the work by the new assignee (+ their avatar on every section),
3. if the new assignee can only start **after** the committed / original date, inserts a
   **red contention lead** spanning *committed-date → new-start*, attributed to the **new
   assignee** (+ the ticket consuming them) — this is the red block you said is missing,
4. recomputes all downstream dependents.

---

## 9. Edge cases — the deterministic answers

1. Computed start lands on Sat/Sun/festival/OOO → roll to the next working day.
2. Work span crosses one or more weekends/festivals → each non-working day orange;
   elapsed (calendar) grows; working-day count unchanged.
3. OOO begins mid-task → split the bar, orange for the OOO days, push the remainder by the
   hours missed.
4. Festival calendar missing for a region → warn; treat weekdays as working.
5. Blocked AND contention at once → vertical split lead.
6. Reassign to a busier person → start pushes later; bar slides right; dependents recompute.
7. Regression bounce on a near-done task → red overrun trailing; dependents slide; never
   reaches Done with an open child.
8. Two blockers; one re-dates earlier → dependent recomputes off whichever blocker now
   finishes latest.
9. Drag a bar onto a weekend → snap to the nearest working day (can't start on a weekend).
10. Fresh ticket (no blocker, assignee free on a working day) → no lead, clean bar, no red.
11. **New ticket flow:** a just-created ticket carries a **NEW** tag and renders as a
    **gray draft bar** until it's committed (assignee + hours set / "Create" confirmed) —
    so you can watch the new-ticket process before it joins the live schedule.
12. Reassign to a busier person → red contention lead from committed date → new start,
    named with the new assignee + the ticket consuming them (per §8.2).

---

## 10. Decisions

**Resolved by your input:**
- **D1 — orange vs red** → settled by §6.1 / §8.1: orange = a task's *own* non-working
  time (weekend / festival / OOO inside its work span); red = waiting on something else
  (block, contention, upstream overrun). A weekend inside a *waiting* gap keeps the lead
  color; the delta still counts it as calendar days.
- **D2 — contention scar is permanent**; the declared date holds on reassign (only an
  explicit re-drag/re-date moves it earlier).

**Still need your call:**
- **D3 — ranking** stays **skill-first** (who knows the initiative best); each candidate's
  weekend-snapped "can start" date shows on hover (Friday-free reads "starts Mon, +5d").
  Owner trades off expert-but-later vs free-but-sooner. ✅ / change?
- **D4 — per-section avatar attribution** (§6.3): a **blocked lead** shows the *blocking
  ticket's owner* (who must finish to unblock), while **work + contention** show the
  task's own assignee — so one bar can briefly show two faces. OK, or show the task
  assignee everywhere? ✅ / change?

---

## 11. What changes vs the current build (once approved)

- Introduce the working-day ↔ calendar-day split (today the engine treats all days the
  same — no weekend math).
- Snap every start / recommendation to a working day.
- Show all deltas in calendar days (today they're working-day-ish).
- Render weekend/festival/OOO **inside** the work span as orange segments that split the
  bar (today weekends are only faint background bands; bars don't break around them).
- Implement the permanent contention scar (D2).
- **Fix reassignment** so picking a candidate moves the bar + inserts the red contention
  lead (committed → new start) with the new assignee (§8.2 — currently broken).
- **OOO downstream → red**, naming the upstream task (§8.1).
- **Red leads name their cause** — blocking ticket + owner, or the ticket consuming the
  assignee (§6.2).
- **Assignee avatar + name on the bar and each section** (§6.3).
- **NEW tag + gray draft bar** for a just-created ticket until committed (§9.11).
