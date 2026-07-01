# Act — the live execution cockpit (app 2 prototype)

The **Act** phase of an initiative was rebuilt from a static Jira-clone board into a
**people-and-time-centric, backend-backed, live cockpit**. It is real end-to-end: tasks,
the workspace roster and time allocations live in a small Python backend, persist to disk,
and stream to every open tab over SSE.

## Run it

The prototype now needs its backend (it serves the static app **and** the Act API):

```bash
cd /Users/aryamahadik/Documents/final_ai_brain
python3 app2_backend.py            # serves the app + /api/act/* on http://localhost:8802
```

Then open **http://localhost:8802** → Initiatives → any initiative → **Act**.

> The old `_serve.py` (static only) still works for every other section, but the Act board
> needs the API, so use `app2_backend.py`. If Act ever shows "Can't reach the Act backend",
> that's the frontend telling you the API isn't running — start it and hit **Retry**.

State persists to `app 2/.data/act_store.json` (git-ignored). Delete that file to reseed.

## What's inside

**Backend — `app2_backend.py`** (repo root, stdlib only): serves static files + a JSON API
for `people` (roster) · `tasks` · `workflows` · `allocations` (time blocks), a live **SSE**
change stream, and JSON persistence. Seeded from the 6 workspace members + a rich starter
board on initiative *i1*.

**Frontend — `app 2/js/act/act.js`** (`window.ActSection`) + `app 2/css/act.css` (the `ax-*`
namespace). Four views:

- **Board** — kanban by workflow stage; drag cards between stages.
- **People** — one lane per teammate with a live **capacity bar** (allocated vs weekly
  capacity, green→amber→red), presence dots, and their tasks; **drag a task onto a person
  to reassign**.
- **Schedule** — a week grid where you **assign a task's hours to a person/day**;
  over-allocated days turn red and each block **mirrors onto that person's Calendar**.
- **Table** — dense list.

Plus a full ticket page (with a **Scheduled time** panel), **Add person** (joins the whole
workspace — Team, Calendar, every picker), **Assign time**, and a product-scoped workflow editor.

Adding a person or assigning time is real: it hits the backend, persists, and streams live to
other tabs. The Calendar view merges Act time blocks as read-only events (see the
`window.ActBridge` bridge in `act.js` and the injection points in `js/views/calendar.js`).

### Knobs / notes
- Port: `PORT` in `app2_backend.py` (default 8802).
- The old Act board (was inline in `js/views/initiatives.js`) is gone; `paneAct`/`PANEWIRE.Act`
  now delegate to `window.ActSection`. Cross-view hooks (`openInitiativeTicket`, `openInitiativeAt`,
  `actWorkflow*`, `openProductWorkflows`) are exported from `act.js`.
- Legacy `.actx-/.kb-/.lst-` classes are kept at the bottom of `act.css` only for the separate
  **My tasks** view.
