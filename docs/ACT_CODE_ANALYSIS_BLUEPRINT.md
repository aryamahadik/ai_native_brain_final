I now have all anchors verified. Here is the complete blueprint.

---

# IMPLEMENTATION BLUEPRINT — "Move to Act" + tech/non-tech code-analysis pipeline

## 0. Design summary (the simplest correct shape)

The whole feature is built around **ONE backend code path** — `act/api_routes.py::act_solution_task` (line 264) — which both "Move to Act" (whole solution) and per-attachment "Add to Act" already funnel through. We:

1. Add a `code_analysis` field to the Act task doc (`act/store.py::new_task_doc`).
2. Branch tech-vs-non-tech inside `act_solution_task` using the **already-drafted** `draft["flow"]` (reuse `drafting._TECH_HINT`, no new classifier).
3. **Non-tech**: unchanged synchronous create (today's behavior).
4. **Tech**: create the task IMMEDIATELY with `code_analysis.status="analyzing"`, return 200, and run the slow pipeline (LLM synthesis → in-process `agentloop.run` code agent) on a **daemon thread that re-binds the workspace contextvar**, finalizing the task with located code via `persist_task`.
5. Frontend: add a gated "Move to Act" button on the current solution card; both buttons show an "Analyzing…" state for tech; poll the cockpit; TaskDrawer renders a "Code analysis" section.

No new HTTP endpoint is strictly required for creation — we **reuse `/api/act/{iid}/solution-task`** and add a `tech_pipeline` opt-in flag plus a tiny `GET /api/act/tasks/{tid}` poll route. We DO add one new endpoint `move-to-act` only as a thin alias for clarity (recommended in §9; optional).

---

## 1. DATA MODEL changes

### 1.1 New `code_analysis` field on the act_tasks doc

**File:** `/Users/aryamahadik/Documents/final_ai_brain/act/store.py`
**Function:** `new_task_doc` (line 281–316).
**Edit:** add ONE key right after the `from_signal_id` line (line 313), before `position`:

```python
        "from_signal_id": (fields.get("from_signal_id") or "").strip()[:60],
        # code-analysis context for a TECHNICAL task (Move/Add to Act). Empty {} for non-tech & scaffold tasks.
        "code_analysis": fields.get("code_analysis") if isinstance(fields.get("code_analysis"), dict) else {},
        "position": fields.get("position") or _seq(),
```

**Exact `code_analysis` object shape** (stored natively via INSERT CONTENT — no schema, no index, no reserved-word risk since it's nested):

```json
{
  "status": "analyzing" | "done" | "failed" | "none",
  "grounded_issues": ["<engineering issue 1>", "<issue 2>", ...],   // ≤ 8 strings, each ≤ 400 chars
  "located": [
     { "file": "frontend/components/X.js", "line": 142, "symbol": "ApplePayButton", "why": "the Apple Pay button render" }
  ],                                                                 // ≤ 20 items
  "summary": "<agent's cited prose, ≤ 4000 chars>",
  "source": "code_agent",
  "started_at": "<iso>",
  "finished_at": "<iso>",
  "error": ""
}
```

Notes:
- `code_analysis` is OPTIONAL; non-tech tasks get `{}` (falsy → frontend renders nothing).
- All caps are applied IN the pipeline (§3) before persisting, NOT in `new_task_doc` (which only type-guards to dict).
- A non-tech / scaffold task NEVER carries it → zero behavioral change for BuildWizard, proposals, etc.

### 1.2 No new field on the solution/initiative

The pipeline reads THIS solution via `store.chosen_solution(iid)` and the OTHER solutions via `store.read_initiative(iid)["solutions_src"]` — both already exist. **No initiatives-store change is needed.** Gating (A) reuses `current_solution_id` (already set by `initiatives.set_current_solution`).

### 1.3 ArcadeDB rules honored
- **No index** added to `act_tasks` (the project's hard rule).
- Persist via **DELETE+INSERT CONTENT** only (`store.create_task` line 408, `store.persist_task` line 381) — never `UPDATE … SET`. `code_analysis` and all sub-keys live nested in the CONTENT doc, so no `:name`/`:desc`/`before`/`status` SET-param collisions.
- Top-level key `code_analysis` is not a SQL keyword; sub-key `status` is safe because it's nested inside an INSERT-CONTENT object (never a SET column).

---

## 2. TECH-vs-NON-TECH branch

### 2.1 Where it branches
**File:** `/Users/aryamahadik/Documents/final_ai_brain/act/api_routes.py`
**Function:** `act_solution_task` (line 264–293).
**Exact split point:** between the existing `draft = drafting.draft_from_signal(...)` (line 285) and `task = store.create_task(...)` (line 287).

### 2.2 How flow-type is decided
**Reuse the existing detection** — `draft["flow"]` returned by `drafting.draft_from_signal` (line 133), which is `'tech'` iff `drafting._TECH_HINT` matches `f"{label} {solution.statement}"` (line 129). No new regex, no new LLM classifier. Technical ⇔ `draft["flow"] == "tech"`. This honors the MEMORY rule "never add regex routing nets" — we are not adding a regex, we're reading the one that already exists.

A request-level override is allowed: `SolutionTaskIn` gains an optional `tech_pipeline: bool | None` (see §5) so the frontend (or a future UI toggle) can force/skip analysis; default `None` ⇒ auto-detect from `draft["flow"]`.

### 2.3 The branch (replace lines 285–293)

```python
        draft = drafting.draft_from_signal(it, sol, {"signal_id": sid, "label": statement,
                                                     "detail": req.detail or sol.get("detail")})
        base_fields = {**draft, "from_signal_id": sid, "priority": meta.get("priority"),
                       "label": meta.get("label"), "version": meta.get("version")}

        # tech vs non-tech: technical → run a code-analysis pipeline FIRST (async), non-tech → plain create.
        is_tech = (req.tech_pipeline if req.tech_pipeline is not None else (draft.get("flow") == "tech"))
        if is_tech:
            base_fields["flow"] = "tech"
            base_fields["code_analysis"] = {"status": "analyzing", "grounded_issues": [], "located": [],
                                            "summary": "", "source": "code_agent",
                                            "started_at": store._now(), "finished_at": "", "error": ""}
            task = store.create_task(iid, base_fields)
            store.set_initiative_stage(iid, "act")
            engine.recompute(iid)
            if task:
                _spawn_code_analysis(iid, task["id"], sol, it)   # daemon thread, captures the contextvar (§3/§4)
            _log("act.solution_task_added", title=f"Analyzing solution for an Act task: {statement[:60]}",
                 target_type="initiative", target_id=iid)
            return {"ok": bool(task), "task": task, "analyzing": True}

        task = store.create_task(iid, base_fields)
        store.set_initiative_stage(iid, "act")
        engine.recompute(iid)
        _log("act.solution_task_added", title=f"Added solution as an Act task: {statement[:60]}",
             target_type="initiative", target_id=iid)
        return {"ok": bool(task), "task": task}
```

`_spawn_code_analysis` is defined in `act/api_routes.py` itself (§3/§4) — NOT in server.py — to avoid the circular import (`server` imports `act`, so `act` must not import `server`).

### 2.4 Apply the SAME branch to `act_approve_proposal` (line 243)
The per-attachment proposals approve path uses the same `draft_from_signal` → `create_task` shape (lines 250–258). Wrap it identically: compute `is_tech = (d["flow"] == "tech")`, on tech set `fields["code_analysis"]={status:"analyzing",...}`, create, then `_spawn_code_analysis(iid, task["id"], sol_for_proposal, it)`. (The live `Add to Act` button in DecideView goes through `solution-task`, not proposals; proposals is dormant but kept consistent.)

---

## 3. The CODE-ANALYSIS pipeline (programmatic recipe)

All of this lives in `act/api_routes.py` (NOT server.py) as module-level helpers, because `act` cannot import `server`.

### 3.0 New imports at the top of `act/api_routes.py`

```python
import os, threading, json, re
import httpx
import agentloop
from auth import context as auth_ctx
from activity import store as activity_store
```

(`agentloop` auto-registers all code tools on import via `register_builtin_tools()` — `agentloop/__init__.py:20,36`. `tools_code` is bound to `CODE_AGENT_ROOT` at import time; no per-thread `bind` needed for the default root.)

### 3.1 NVIDIA helper (replicated, ~15 lines — do NOT import `_nvidia_complete` from server)

```python
_NVIDIA_URL = os.environ.get("NVIDIA_CHAT_URL", "https://integrate.api.nvidia.com/v1/chat/completions")
_NVIDIA_KEY = os.environ.get("NVIDIA_API_KEY", "")

def _llm(messages, max_tokens=900, model="openai/gpt-oss-120b"):
    body = {"model": model, "messages": messages, "temperature": 0, "top_p": 1.0,
            "max_tokens": max_tokens, "stream": False, "reasoning_effort": "medium"}
    headers = {"Authorization": f"Bearer {_NVIDIA_KEY}", "Content-Type": "application/json"}
    with httpx.Client(timeout=httpx.Timeout(connect=10.0, read=75.0, write=10.0, pool=10.0)) as c:
        r = c.post(_NVIDIA_URL, headers=headers, json=body)
        r.raise_for_status()
        d = r.json()
        return (((d.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
```

### 3.2 (a) Grounded-issues synthesis — ONE LLM call combining THIS + OTHER solutions

```python
def _synthesize_issues(solution, initiative):
    other = [s for s in (initiative.get("solutions_src") or []) if s.get("id") != solution.get("id")]
    this_txt = f"CHOSEN SOLUTION:\n{solution.get('statement','')}\n{solution.get('detail','')}"
    others_txt = "\n".join(f"- {s.get('statement','')}: {s.get('detail','')}" for s in other) or "(none)"
    prob = (initiative.get("problem_statement") or {})
    sys = ("You are a senior engineer. Given a chosen solution and the other candidate solutions for the same "
           "initiative, produce the concrete ENGINEERING ISSUES to address in the codebase. Be specific about "
           "components/features/buttons/endpoints to find. Output ONLY JSON: {\"issues\":[\"...\",\"...\"]}. "
           "3-8 issues, each one sentence. No prose, no code fences.")
    usr = f"Initiative: {initiative.get('name','')}\nProblem: {prob.get('what','')}\n\n{this_txt}\n\nOTHER SOLUTIONS:\n{others_txt}"
    out = _llm([{"role": "system", "content": sys}, {"role": "user", "content": usr}], max_tokens=700)
    out = re.sub(r"^```(?:json)?|```$", "", out.strip()).strip()        # strip stray fences
    try:
        issues = (json.loads(out) or {}).get("issues") or []
    except Exception:
        issues = [ln.strip("-• ").strip() for ln in out.splitlines() if ln.strip()][:8]
    return [str(i).strip()[:400] for i in issues if str(i).strip()][:8]
```

### 3.3 (b) Run the code-analysis agent in-process over the issues → structured located code

```python
_CODE_TOOLS = ["code_search", "read_file", "list_dir", "find_files", "code_outline"]

def _locate_code(issues):
    """Drive agentloop.run to exhaustion over the code tools; return (summary, located[])."""
    spec = {"provider": "nvidia", "id": "openai/gpt-oss-120b", "max_tokens": 16384, "extra": {}}
    sys = agentloop.prompts.assemble(lane="code")
    bullets = "\n".join(f"- {i}" for i in issues)
    usr = ("Locate the exact code for each of these engineering issues in this codebase. For each, give the "
           "file path and line and the relevant symbol/component. Use the code tools (grep, read, outline).\n\n"
           f"ISSUES:\n{bullets}\n\nAfter locating, end with a JSON block:\n"
           "```json\n{\"located\":[{\"file\":\"\",\"line\":0,\"symbol\":\"\",\"why\":\"\"}]}\n```")
    trace = []
    answer = []
    gen = agentloop.run(spec, [{"role": "system", "content": sys}, {"role": "user", "content": usr}],
                        tool_names=_CODE_TOOLS, trace=trace, cancel_fn=None)
    try:
        for ev in gen:
            if ev.get("type") == "content":
                answer.append(ev.get("delta") or "")
    finally:
        try: gen.close()
        except Exception: pass
    text = "".join(answer).strip()
    located = _parse_located(text, trace)
    return text[:4000], located[:20]

def _parse_located(text, trace):
    # 1) prefer the agent's own JSON block
    m = re.search(r"\{[\s\S]*\"located\"[\s\S]*\}", text)
    if m:
        try:
            arr = (json.loads(m.group(0)) or {}).get("located") or []
            out = []
            for it in arr:
                if isinstance(it, dict) and it.get("file"):
                    out.append({"file": str(it.get("file"))[:300], "line": int(it.get("line") or 0),
                                "symbol": str(it.get("symbol") or "")[:160], "why": str(it.get("why") or "")[:300]})
            if out:
                return out
        except Exception:
            pass
    # 2) fallback: structured file:line receipts captured in the trace (code_read/code_search tuples)
    out = []
    for entry in trace:
        try:
            tag, label, meta = entry
        except Exception:
            continue
        if tag in ("code_read",) and isinstance(meta, dict) and meta.get("path"):
            out.append({"file": str(meta["path"])[:300], "line": int(meta.get("start") or 0),
                        "symbol": "", "why": "read during analysis"})
        elif tag in ("code_search",) and isinstance(meta, dict):
            for f in (meta.get("files") or [])[:5]:
                out.append({"file": str(f)[:300], "line": 0, "symbol": "", "why": "matched search"})
    # dedup by file
    seen, dedup = set(), []
    for o in out:
        if o["file"] in seen: continue
        seen.add(o["file"]); dedup.append(o)
    return dedup
```

### 3.4 (c) The daemon-thread runner — re-binds the contextvar, finalizes the task

```python
def _spawn_code_analysis(iid, tid, solution, initiative):
    # CAPTURE the workspace context IN the request thread (a fresh thread does NOT inherit contextvars).
    db = auth_ctx.active_db(); kg = auth_ctx.active_kg_db()
    wid = auth_ctx.active_workspace_id(); user = auth_ctx.active_user()
    sol = dict(solution or {}); it = dict(initiative or {})

    def _run():
        auth_ctx.set_active(db, kg, wid, user)        # re-bind so store/engine reach the right workspace DB
        try:
            try:
                issues = _synthesize_issues(sol, it)
                summary, located = _locate_code(issues) if issues else ("", [])
                status, err = "done", ""
            except Exception as e:                     # NEVER raise out of the thread
                issues, summary, located, status, err = [], "", [], "failed", str(e)[:300]
            task = store.get_task(tid, target=db)
            if not task:
                return
            task["code_analysis"] = {"status": status, "grounded_issues": issues, "located": located,
                                     "summary": summary, "source": "code_agent",
                                     "started_at": (task.get("code_analysis") or {}).get("started_at") or store._now(),
                                     "finished_at": store._now(), "error": err}
            store.persist_task(task, target=db)
            engine.recompute(iid)                      # re-schedule with the analyzed flow (contextvar is bound)
            try:
                activity_store.record_for(db, "act.task_analyzed",
                    title=f"Code analysis {'ready' if status=='done' else 'failed'}: {task.get('title','')[:60]}",
                    category="initiative", target_type="initiative", target_id=iid)
            except Exception:
                pass
        finally:
            auth_ctx.reset_active()

    threading.Thread(target=_run, daemon=True).start()
```

### 3.5 Decisions addressed
- **In-process, not subprocess.** `tools_code` is pure ripgrep/python-walk CPU (no torch). `agentloop.run` works on a thread. Do NOT mirror the `investigate_all`/`kg_worker` `BRAIN_PYTHON` subprocess pattern. (Verified: `rg` is installed at `/opt/homebrew/bin/rg`.)
- **Workspace contextvar.** The #1 trap: `store.create_task/persist_task` and `engine.recompute` read `auth.context` contextvars and do NOT all accept `target=`. The daemon thread does **not** inherit them, so `_run` calls `auth_ctx.set_active(db,kg,wid,user)` first (captured in the request thread) and `reset_active()` in `finally`. We pass `target=db` to `get_task`/`persist_task` belt-and-suspenders, but `engine.recompute(iid)` has no `target` so the `set_active` bind is mandatory.
- **CODE_AGENT_ROOT** defaults to the repo root (`tools_code.py:29`); analysis runs against the configured app codebase, not a per-tenant repo. Acceptable for this single-codebase product; the `located` items are against the configured root.
- **Timeouts.** `_llm` read-timeout 75s (one call). `agentloop.run` self-bounds with its own `MAX_SEC` wall-clock guard (loop.py:406) — no external timeout plumbing. On any exception the task lands `status="failed"` so the frontend stops polling.
- **Determinism.** `temp=0` everywhere; gpt-oss-120b is not byte-reproducible even at temp=0+seed (CLAUDE.md §0l), so the located set may vary slightly run-to-run. Acceptable (analysis is a one-shot create, not a repeated read). No caching needed for v1.

---

## 4. ASYNC strategy

**Chosen: background daemon thread + a "analyzing" task row + frontend poll** (cite precedents: `server.py::_route_chat_tag_to_initiatives` line 1835 for "off-request, never-raises, db+wid passed explicitly"; `livechat/api_routes.py:644` for re-binding the contextvar in a non-request task).

Flow:
1. `act_solution_task` runs in FastAPI's threadpool where the request contextvars ARE bound — it reads `it`/`sol` and decides tech/non-tech immediately.
2. **Non-tech** → synchronous plain create (today's code), return `{ok, task}`.
3. **Tech** → create the task NOW with `code_analysis.status="analyzing"`, `engine.recompute`, return `{ok, task, analyzing: true}` immediately (never block the HTTP request for the 10s–2min agent run — also avoids the uvicorn-reload SSE race, CLAUDE.md §0d).
4. Daemon thread (§3.4) finalizes the task and flips `code_analysis.status` to `done`/`failed`.
5. Frontend polls `GET /api/act/{iid}/tasks` (or the new `GET /api/act/tasks/{tid}`) until `status` leaves `analyzing`, then shows the located code; the task is "ready to assign".

We do NOT use SSE for this (the create endpoint is fire-and-forget; the cockpit already has a poll-friendly `getCockpit`). A pending **task row** (not a transient spinner) is the source of truth, so a tab-switch / reload never loses the analyzing state.

---

## 5. BACKEND endpoints

### 5.1 Extend `SolutionTaskIn` (act/api_routes.py line 120)
```python
class SolutionTaskIn(BaseModel):
    solution_id: str | None = None
    signal_id: str | None = None
    statement: str | None = None
    detail: str | None = None
    tech_pipeline: bool | None = None    # None=auto-detect; True=force code-analysis; False=plain create
```

### 5.2 Upgraded `POST /api/act/{iid}/solution-task` (existing, line 264)
- Request: `SolutionTaskIn`.
- Response (non-tech): `{ok, task, already?}` (unchanged).
- Response (tech): `{ok, task, analyzing: true}` where `task.code_analysis.status == "analyzing"`.
- Idempotent per `from_signal_id` (line 278) — a re-click during analysis returns the EXISTING analyzing task and does NOT spawn a second pipeline (the `existing` short-circuit at line 278–280 runs BEFORE the branch). ✔
- Workspace-scoped automatically (store/engine read the contextvar). ✔
- POST (not PATCH). ✔ Activity-logged via `_log` (line 291). ✔

### 5.3 NEW `POST /api/act/{iid}/move-to-act` (thin alias — recommended, §9)
Inside `register(app)`:
```python
    @app.post("/api/act/{iid}/move-to-act")
    def act_move_to_act(iid: str, req: SolutionTaskIn):
        # whole CURRENT solution → one Act task (signal_id omitted ⇒ keyed on solution id, idempotent per solution)
        return act_solution_task(iid, req)
```
Body from the frontend: `{solution_id: sol.id, statement: sol.statement, detail: sol.detail}` (no `signal_id` ⇒ idempotency key = solution id, line 273). This is purely a clearer-named alias; it shares all logic + idempotency + activity logging.

### 5.4 NEW `GET /api/act/tasks/{tid}` (cheap single-task poll)
```python
    @app.get("/api/act/tasks/{tid}")
    def act_get_task(tid: str):
        t = store.get_task(tid)
        return {"ok": bool(t), "task": t}
```
Frontend can poll this for the one analyzing task instead of refetching the whole cockpit. (`GET /api/act/{iid}/tasks` at line 234 also works.)

All four are inside `register(app)` (line 174), already mounted from `server.py:538` — no server.py change needed.

---

## 6. FRONTEND changes

### 6.1 actApi client
**File:** `/Users/aryamahadik/Documents/final_ai_brain/frontend/lib/actApi.js`
- `addSolutionTask(iid, body)` (line 117) already supports the new `tech_pipeline` and `analyzing` response — no signature change.
- Add a `moveToAct(iid, body)` wrapper:
```js
export const moveToAct = (iid, body = {}) => call(`/api/act/${iid}/move-to-act`, { method: 'POST', body });
export const getTask = (tid) => call(`/api/act/tasks/${tid}`, { method: 'GET' });
```
- Add both to the default export bundle (line 145).

(No `initiativesApi` change needed — gating uses the existing `selectSolution`/`is_current`.)

### 6.2 (a) "Move to Act" button on the CURRENT solution card + gating
**File:** `/Users/aryamahadik/Documents/final_ai_brain/frontend/components/initiatives/DecideView.js`

**Gating:** the button renders ONLY inside the `sol.is_current` branch (lines 171–175), so a non-current solution never offers it. This mirrors Act's own gate (`ActTab` Launcher `ready = !!sol`, ActTab.js:156) — Act stays empty until a solution is current; the button stays hidden until then. After `makeCurrent` (line 272) flips `is_current`, the button appears.

**Edit the `.iv-dec-r` block (lines 170–182):**
```jsx
        <div className="iv-dec-r">
          {sol.is_current
            ? <>
                <span className="iv-dec-cur-pill"><Ic k="check" size={13} /> Current</span>
                <button type="button" className="iv-dec-select" onClick={onMoveToAct} disabled={moveBusy}
                  title="Turn this solution into a task in the Act phase"
                  style={{ background: 'var(--accent)', color: '#fff', border: 0 }}>
                  <Ic k="arrow" size={13} /> {moveBusy ? 'Analyzing…' : 'Move to Act'}
                </button>
              </>
            : <button type="button" className="iv-dec-select" onClick={onSelect} disabled={busy}>
                <Ic k="pin" size={13} /> {busy ? '…' : 'Make current'}
              </button>}
          {removable && ( /* unchanged remove button */ )}
        </div>
```

**Add the prop to `SolutionCard`'s signature (line 128):** add `onMoveToAct, moveBusy`.

**Add the handler + state in `DecideView` (near `addSignalToAct`, line 244):**
```jsx
  const [moveBusyId, setMoveBusyId] = useState(null);

  const handleMoveToAct = async (sol) => {
    if (moveBusyId) return;
    setMoveBusyId(sol.id);
    try {
      const res = await moveToAct(iid, { solution_id: sol.id, statement: sol.statement, detail: sol.detail });
      if (!mounted.current) return;
      if (res && res.ok) {
        toast(res.already ? `Already in Act as ${res.task?.task_ref || 'a task'}.`
          : res.analyzing ? 'Analyzing the codebase — the task will appear in Act when ready.'
          : `Moved to Act as ${res.task?.task_ref || 'a new task'}.`);
      } else toast(res?.error === 'not_found' ? 'Open the Act tab once to start it, then try again.' : 'Could not move to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not move to Act.');
    } finally {
      if (mounted.current) setMoveBusyId(null);
    }
  };
```

**Wire it in the render call (line 364–369):** add to `<SolutionCard … onMoveToAct={() => handleMoveToAct(s)} moveBusy={moveBusyId === s.id} … />`.

**Import:** add `moveToAct` to the `actApi` import at line 14 (`import { addSolutionTask, moveToAct } from '@/lib/actApi'`).

### 6.3 (b) Per-attachment "Add to Act" tech path → "Analyzing…"
The existing `addSignalToAct` (line 244) already calls `addSolutionTask`. The backend now returns `analyzing: true` for tech attachments. Update the toast (line 250):
```js
      if (res && res.ok) toast(res.already ? `Already in Act as ${res.task?.task_ref || 'a task'}.`
        : res.analyzing ? 'Analyzing the codebase — the task will appear in Act when ready.'
        : `Added to Act as ${res.task?.task_ref || 'a new task'}.`);
```
The button's `addBusy` label already shows "Adding…" (DecideView line 96); no further change required (the request returns fast — analysis is async). Optionally relabel to "Analyzing…" but it's not needed since the request returns immediately.

### 6.4 (c) TaskDrawer "Code analysis" section
**File:** `/Users/aryamahadik/Documents/final_ai_brain/frontend/components/act/TaskDrawer.js`
**Insert** a new component render right before the GitPanel line (line 98), gated on the task carrying analysis:
```jsx
          {t.flow === 'tech' && t.code_analysis && t.code_analysis.status && t.code_analysis.status !== 'none' &&
            <CodeAnalysisPanel ca={t.code_analysis} />}
          {t.flow === 'tech' && <GitPanel t={t} onChanged={onChanged} />}
```
**Add the component** (near the `Section`/`Field` helpers, line 134):
```jsx
function CodeAnalysisPanel({ ca }) {
  if (ca.status === 'analyzing') {
    return <Section label="Code analysis">
      <div className="cw-loading" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
        <span className="spin spin--sm" /> Analyzing the codebase…
      </div>
    </Section>;
  }
  if (ca.status === 'failed') {
    return <Section label="Code analysis"><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>Analysis failed{ca.error ? `: ${ca.error}` : '.'}</div></Section>;
  }
  return (
    <Section label="Code analysis">
      {!!(ca.grounded_issues || []).length && (
        <Field label="Grounded issues">
          <ul style={{ margin: 0, paddingLeft: 16 }}>{ca.grounded_issues.map((g, i) => <li key={i}>{g}</li>)}</ul>
        </Field>
      )}
      {!!(ca.located || []).length && (
        <Field label="Located code">
          {ca.located.map((l, i) => (
            <div key={i} style={{ fontSize: 12, marginBottom: 4 }}>
              <code>{l.file}{l.line ? `:${l.line}` : ''}</code>{l.symbol ? ` · ${l.symbol}` : ''}
              {l.why ? <span style={{ color: 'var(--ink-3)' }}> — {l.why}</span> : null}
            </div>
          ))}
        </Field>
      )}
      {ca.summary && <Field label="Summary"><div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{ca.summary}</div></Field>}
    </Section>
  );
}
```
Uses the existing `Section`/`Field` helpers (lines 134–139), the `.spin spin--sm` ring (design-system.css:752–755), and `.cw-loading`. All inline styles + tokens; no new CSS file needed (but a few `.act-*` classes may be added to `act.css` if you prefer — optional).

### 6.5 (d) Optional: surface "analyzing" tasks in the board/cockpit
The analyzing task already appears in `cock.tasks` (status `todo`) on the next `getCockpit`. To auto-refresh while analysis runs, add a light poll in `ActTab.js` (around `load()` line 47): if any `tasks.some(t => t.code_analysis?.status === 'analyzing')`, `setTimeout(load, 4000)`. Optional polish; not required for correctness (a manual tab re-open shows the finished task).

---

## 7. PHASED edit order (each phase independently compilable)

**Phase 1 — data model (backend, inert):**
`act/store.py::new_task_doc` add the `code_analysis` field (§1.1). Compiles + runs; existing tasks get `{}`. No behavior change.

**Phase 2 — pipeline helpers (backend, inert):**
Add to `act/api_routes.py`: imports (§3.0), `_llm` (§3.1), `_synthesize_issues` (§3.2), `_locate_code`/`_parse_located` (§3.3), `_spawn_code_analysis` (§3.4). Defined but uncalled → no behavior change, compiles.

**Phase 3 — endpoint wiring (backend, activates tech branch):**
Extend `SolutionTaskIn` (§5.1); rewrite `act_solution_task` lines 285–293 (§2.3); mirror in `act_approve_proposal` (§2.4); add `move-to-act` alias + `GET /api/act/tasks/{tid}` (§5.3/5.4). Now tech tasks analyze; non-tech unchanged. Verify with a curl to `/api/act/{iid}/solution-task`.

**Phase 4 — frontend client:**
`lib/actApi.js` add `moveToAct`/`getTask` + export (§6.1). Compiles standalone.

**Phase 5 — frontend Decide button:**
`DecideView.js` import, state, handler, `SolutionCard` prop + button, render wiring (§6.2/6.3). Gated on `is_current`. Compiles.

**Phase 6 — frontend TaskDrawer:**
`TaskDrawer.js` `CodeAnalysisPanel` + the gated render (§6.4). Compiles.

**Phase 7 — optional polish:**
ActTab analyzing-poll (§6.5).

Each phase leaves the app fully working; tech analysis only goes live after Phase 3, and the UI to trigger/show it after Phases 5–6.

---

## 8. RISK / ERROR-AVOIDANCE checklist

- **Contextvar in the daemon thread (the #1 trap).** A fresh thread does NOT inherit request contextvars. `_spawn_code_analysis` captures `db/kg/wid/user` IN the request thread and `_run` calls `auth_ctx.set_active(...)` first, `reset_active()` in `finally`. `engine.recompute` has no `target=` arg, so this bind is mandatory; we also pass `target=db` to `get_task`/`persist_task`.
- **Circular import.** `server` imports `act`, so `act/api_routes.py` must NOT `from server import _nvidia_complete`. We replicate the ~15-line `_llm` httpx call and use `import agentloop` directly. ✔
- **Reserved words / ArcadeDB SET.** Only DELETE+INSERT CONTENT (`create_task`/`persist_task`). `code_analysis` and nested `status` never become SET columns. No index added. ✔
- **Idempotency.** The `existing` short-circuit (line 278) runs BEFORE the tech branch, so a double-click during analysis returns the existing analyzing task and never launches a second pipeline. The whole-solution Move-to-Act keys on `solution_id` (line 273); per-attachment on `signal_id`. ✔
- **Never block the HTTP request.** Tech create returns immediately with `analyzing:true`; the 10s–2min agent runs off-request. Avoids the uvicorn `reload=True` SSE/connection drop (CLAUDE.md §0d). ✔
- **CODE_AGENT_ROOT.** Defaults to this repo root (`tools_code.py:29`); analysis runs against the configured codebase. `tools_code` blocks `.env`/secrets (`_is_sensitive`). Read-only, in-process. Document that located code is against the configured root.
- **Model latency / failure.** `_llm` 75s read-timeout; `agentloop.run` self-bounds (MAX_SEC). Any exception → `code_analysis.status="failed"` so the frontend stops polling and shows a failed message (never an infinite spinner). Thread NEVER raises (try/except wraps the work).
- **`engine.recompute` after finalize.** Called inside `_run` (contextvar bound) AFTER flipping to `done`, so the task is scheduled with its analyzed `flow`. Also called at create-time so the analyzing task appears on the Gantt immediately.
- **BuildWizard interaction.** Untouched — the scaffold path (`/draft-tasks` → `/tasks` → `bulk_create`, `drafting.draft_tasks`) is SEPARATE. The new branch lives only in `act_solution_task`/`act_approve_proposal`. ✔
- **Non-tech flow correctness.** `new_task_doc` defaults a non-subbug to `flow="tech"` (store.py:286) — but we always pass the drafted `flow` in `base_fields` (`{**draft, ...}`), so a non-technical task keeps `flow="nontech"`. ✔
- **Dev-reload session bounce.** The live `server.py` watches the repo (`reload=True`); editing any file reloads the backend and bounces the dev session to the workspace chooser (CLAUDE.md §0d). Make all backend edits, let the reload settle, THEN test in a fresh session.
- **`store._now` access.** `_spawn` uses `store._now()` — it's a module-level helper in `act/store.py` (referenced at lines 287/386); importable as `store._now`. ✔
- **Frontend StrictMode unmount.** All new async handlers keep the `if (!mounted.current) return` guard (matching `addSignalToAct`, lines 249/255). ✔
- **In-app toasts only.** No `window.alert/confirm` — use `toast` (already imported, DecideView line 15). ✔
- **POST not PATCH.** All new endpoints are POST/GET. ✔

---

## 9. OPEN DECISIONS — recommendations

**(1) Move-to-Act = ONE task vs the scaffold wizard.**
**Recommendation: ONE task.** The feature text says "turns the SELECTED/current solution into A TASK in Act" (singular) and "carrying the grounded issue + located code context" — a single task is the unit that carries one `code_analysis` object. The 5-6-step BuildWizard scaffold is a separate, already-built flow the PM invokes inside Act when tasks==0; conflating them would force every Move-to-Act through the wizard UI and muddy the idempotency/code-context model. Reusing `act_solution_task` (one task, idempotent, code_analysis-bearing) is the simplest correct design. The PM can still open BuildWizard separately for the full scaffold.

**(2) Exact "Move to Act" button placement.**
**Recommendation: in the `.iv-dec-r` action area, immediately AFTER the "Current" pill** (DecideView.js:171–172), inside the `sol.is_current` branch. Reasoning: it's co-located with the existing current-state controls, naturally gated (only renders when current — no separate guard), visually parallel to the "Make current" button it replaces-after, and accent-colored to read as the primary next action once a solution is chosen. The per-attachment "Add to Act" stays where it is (inside the expanded attachment list, line 89), so the two actions (whole solution vs one attachment) are visually distinct.

---

### Files touched (summary, absolute paths)
- `/Users/aryamahadik/Documents/final_ai_brain/act/store.py` — add `code_analysis` field to `new_task_doc` (line 313).
- `/Users/aryamahadik/Documents/final_ai_brain/act/api_routes.py` — imports + `_llm`/`_synthesize_issues`/`_locate_code`/`_parse_located`/`_spawn_code_analysis`; `SolutionTaskIn.tech_pipeline`; tech branch in `act_solution_task` (285–293) + `act_approve_proposal` (250–262); `move-to-act` alias; `GET /api/act/tasks/{tid}`.
- `/Users/aryamahadik/Documents/final_ai_brain/frontend/lib/actApi.js` — `moveToAct`, `getTask`, export bundle.
- `/Users/aryamahadik/Documents/final_ai_brain/frontend/components/initiatives/DecideView.js` — import, `moveBusyId` state, `handleMoveToAct`, `SolutionCard` prop + button (171–175), render wiring (364–369), per-attachment toast (250).
- `/Users/aryamahadik/Documents/final_ai_brain/frontend/components/act/TaskDrawer.js` — `CodeAnalysisPanel` + gated render before line 98.

No `server.py` edit required (act routes already mounted at `server.py:538`); no `initiatives/store.py` edit required (gating reuses `current_solution_id`).