I now have full grounding on all insertion points. Here is the synthesized implementation plan.

---

# IMPLEMENTATION PLAN: Claude-Code-Grade Code-Analysis Agent — Grounding Gate, Router Accuracy, Live Detail

## 1. OVERVIEW + ARCHITECTURE

Four independent-but-cooperating subsystems, each separately flag-gated so the blast radius of every one is provably bounded to code turns:

```
USER MESSAGE
   │
   ▼
┌─────────────────────────────────────────────────────────────┐
│ (B) ROUTER  server.py::_route_chat_turn                      │
│  pure-LLM → intent ∈ {chat,lookup,investigation,web,agent,   │
│  scrape}. Hardened prompt (code-vs-data boundary) + cache +   │
│  K-vote. Code Qs → intent='agent'.                            │
│  NEW: emits route.is_code_turn hint (sub-intent, NOT a 7th    │
│  enum) so the gate + frontend can scope deterministically.    │
└───────────────────────────┬─────────────────────────────────┘
                            │ route_agent branch (server.py:6951)
                            ▼
┌─────────────────────────────────────────────────────────────┐
│ AGENT LOOP  agentloop/loop.py::run()                          │
│  ReAct: stream content live, exec code_* tools, _exec()       │
│  appends to `trace` ([("code_search","'q'->N"), ...]).        │
│                                                               │
│  (D) tools emit RICH step events (current_file, files_scanned,│
│      start_line/end_line/total_lines, exit_code, …)           │
│                                                               │
│  (C) LOOP GATE: code_turn_mode = CODE_VERIFY_CITATIONS        │
│      AND code tools were used. ONLY THEN buffer the final     │
│      answer instead of streaming live →                       │
│  (A) CITATION VERIFIER verify_citations(answer, trace, root)  │
│      → broken? re-nudge ONCE (bounded) → emit buffered answer.│
└───────────────────────────┬─────────────────────────────────┘
                            │ SSE (server.py:7100 yield sse(ev))
                            ▼
┌─────────────────────────────────────────────────────────────┐
│ (D) FRONTEND  ChatView.js::LookupTimeline                     │
│  CodeStepDetail: live "Searching 7 of 18 files · 5 matches",  │
│  "lines 120–160 of 450" + progress bar, exit-code badge,      │
│  clone chip. Persists in agent_run JSON, restores on reload.  │
└─────────────────────────────────────────────────────────────┘
```

**The single load-bearing invariant**: every change is gated by a flag that defaults to a state where **code turns AND non-code turns are byte-identical to today**. The gate (A+C) is the only thing that changes the *stream timing* of an answer, and it changes it **only when code tools were actually called in the turn**. Web/lookup/investigation/scrape/chat never call code tools, so they never enter `code_turn_mode` — this is the structural, not heuristic, non-regression guarantee.

**Key design correction from the reports**: Two reports proposed `route["intent"] == "code"` as the gate trigger (a 7th enum). **We reject that** — the agent lane is `intent="agent"` and adding a `code` enum is a router-wide change that risks the whole route matrix. Instead the gate triggers on **`any(name.startswith("code_") for name,_ in trace)`** — a turn-local, provider-agnostic fact that is already recorded. This is strictly safer and needs no router change to function. The router's `is_code_turn` hint (added in B) is used only for the *frontend label* and *cache key*, never as the gate's correctness gate.

---

## 2. COMPONENT-BY-COMPONENT BUILD PLAN

### (A) Citation Verifier — `agentloop/code_verify.py` (NEW module)

A pure function, zero model calls, zero network. Signature:

```python
def verify_citations(answer_text: str, trace: list, active_root: str) -> tuple[bool, list[dict]]:
    # returns (all_ok, broken) where broken = [{citation, kind, reason}]
```

**Step 1 — build the touched-set from `trace`** (the trace format is confirmed in code):
- `("code_search", "'query'->N")` → no file info in the sig itself; **so we ALSO capture the search result files**. Decision: the trace sig is too lossy (only the count). We add a **parallel structured trace** — see the note below. For the MVP, `code_search` contributes "any file may be cited" is too loose. **Resolution**: the verifier reads `_active_root` from the filesystem for existence (RULE 1) and uses the trace for the "was-touched" check (RULE 2). To make RULE 2 precise, we enrich the trace tuples to a 3rd element carrying the file list:
  - `code_read` → `("code_read", "path:start-end/total", {"path":path,"start":start,"end":end,"total":total})`
  - `code_search` → `("code_search", "'q'->N", {"files":{relpath: [line,...]}})`
  - `code_outline`/`code_find`/`code_list`/`code_trace`/`code_def`/`code_ref` → 3rd element `{"files":[...], "symbols":[...]}`
  - `code_clone` → `("code_clone", url, {"root": new_root})` — **resets the active root for citations AFTER this entry** (scan trace in order).
  - `code_bash` → `{"cmd":..., "exit":...}` — **EXEMPT from line-number validation** (git log/diff lines aren't file lines).
  - This is a backward-compatible additive change (existing 2-tuples still parse; verifier handles both lengths).

**Step 2 — extract citations** with three regexes (ASCII-only, deliberately conservative):
- `path:range` → `r'([A-Za-z0-9_./\-]+\.[A-Za-z]{1,5}):(\d+)-(\d+)'`
- `path:line` → `r'([A-Za-z0-9_./\-]+\.[A-Za-z]{1,5}):(\d+)'`
- `bare path` → `r'(?<![\w@])([A-Za-z0-9_./\-]+\.[A-Za-z]{1,5})(?![:\w])'`
- Symbol extraction is **OPT-IN, default OFF** (`CODE_VERIFY_SYMBOLS=0`) — symbol verification has the worst false-positive profile (closures, dynamic assignment, library symbols) and would require a `find_definition` call per symbol (a filesystem scan). Ship without it; enable later if measured worthwhile.

**Step 3 — exclusions** (run BEFORE verdicts; remove from candidate set):
- preceded/followed by `import|from|require|@` → package, not a repo file.
- inside a URL (`https?://…`) → web citation.
- `@`-prefixed (`@mui/material`) → npm scope.
- A citation INSIDE a fenced ` ``` ` block → record the fence's *file provenance* (the citation immediately before the fence) but **do NOT validate interior line numbers** (reformatted).

**Step 4 — verdict rules** (per surviving citation):
| Rule | Condition | Verdict |
|---|---|---|
| R1 | `os.path.isfile(join(root, file))` is False | **INVALID** |
| R1b | `tools_code._is_sensitive(file)` | **INVALID** |
| R2 | file exists but NOT in touched-set | **SUSPECT** |
| R3a | line ≤ 0 | **INVALID** |
| R3b | line > total (from a code_read entry, or counted live) | **INVALID** |
| R3c | line in [start,end] of a read window | **VALID** |
| R3d | line outside read window but ≤ total | **SUSPECT** |
| R3e | line ∈ search-result lines for that file | **VALID** |
| R4 | bare path, file touched | **VALID** |

**Step 5 — verdict→action (the gate consumes this):**
- `all_ok = (no INVALID citations)`. SUSPECT does **not** fail the gate (too noisy to block; logged only). This is the deliberate tolerance the reports converged on — false-blocking a correct answer is worse than passing a SUSPECT.
- Return `broken = [INVALID only]` for the re-nudge.
- Attach a manifest `{valid, suspect, invalid}` for the `agent_run.verify` persistence (debug, not shown unless the frontend opts in).

**Clone-aware root switching**: scan the trace in order; maintain `cur_root`. On a `code_clone` entry, set `cur_root = entry[2]["root"]`. Citations are validated against `cur_root` *at the point they would have been produced* — but since we can't align answer-prose citations to a trace position, we use the **LAST** root in the trace (the repo the agent ended on) and fall back to checking the file against ALL roots seen (union) for existence; "touched" is checked per-root. If a code turn's `intent=='code'` hint is set but `_ACTIVE_REPOS[tid]` is set yet the dir is missing → return `(False, [{reason:"active repo missing, fell back to local"}])` (the edge-integration report's recommendation #2).

---

### (B) Router accuracy hardening — `server.py::_route_chat_turn` (lines 5620–5903)

**No new intent enum.** Keep the 6 lanes. Improvements, all prompt+scaffold, all pure-LLM (consistent with §0q/§0r and the MEMORY directive "never add regex routing nets — fix the PROMPT"):

**B1 — CODE-vs-DATA-vs-WEB boundary block** (insert into the prompt, after the existing contrast pairs):
```
CRITICAL BOUNDARY — SOURCE CODE vs THEIR DATA vs EXTERNAL:
- A question about the APP'S OWN SOURCE FILES (where is X implemented, what does
  this function do, why is the checkout button broken in the code, trace this flow,
  read/search the codebase, analyze this GitHub repo) = agent. It reads SOURCE FILES.
- A count/slice of THEIR connected records/events (how many checkout events failed,
  latest 5 jira tickets) = lookup. NOT the source code.
- A causal "why is <metric> happening" over their data = investigation.
- "is there a known bug in library X / does package Y support Z" = web (external).
Teach the PRINCIPLE: codebase questions ask about SOURCE FILES IN THE REPO; data
questions ask about RECORDS IN AN INTEGRATION. A Jira *ticket* is data (lookup);
the repo file that *handles* Jira is code (agent).
```

**B2 — DECONTEXTUALIZE-first**: make Step 0 the lede; require `thought` to begin with `[Decontextualized]: <standalone rewrite>`. Measured via a log grep for the prefix-presence rate.

**B3 — `is_code_turn` hint**: add a non-routing boolean field the LLM sets when the chosen `agent` lane is specifically a *codebase* question. This drives the frontend "Code analysis" label and a 1-char cache-context bit. It is **advisory**, never overrides the gate trigger.

**B4 — Cache + vote** are already implemented (§0r). Two hardening tweaks:
- Add `is_code_turn` to the cache key so a data-agent and a code-agent message with identical text in different contexts don't collide.
- The vote tie-break (1-1-1) prefers the **safer/wider** lane: `agent > investigation > web > lookup > chat` (agent has the widest tool belt + the gate, so a wrong-but-recoverable agent route beats a dead-end lookup).

**B5 — schema validation**: `_validate_route` confirms `intent∈enum`, `scope∈{fresh,prior_result}`, `confidence∈{high,medium,low}`, `query:str`, `is_code_turn:bool`; on any failure log `SCHEMA VIOLATION` and default `chat`.

**The tricky-route matrix (the correct lane for each):**

| Message | Correct lane | Why |
|---|---|---|
| "where is the checkout handler in the code" | **agent** (is_code_turn) | source file |
| "show me the source of `intelligent_scan`" | **agent** (code) | source file |
| "why is the checkout button broken" (UI/code) | **agent** (code) | source element in repo |
| "how many checkout events failed" | **lookup** | their records |
| "latest 5 jira tickets" | **lookup** | record list |
| "why are checkouts dropping" | **investigation** | causal over data |
| "is there a known bug in react-force-graph" | **web** | external |
| "analyze github.com/foo/bar" | **agent** (code, clone) | external repo source |
| "what is `_route_chat_turn` doing AND how many web turns ran today" | **agent** (code) | code primary; agent has breadth — gate verifies only code cites |
| "of those 180, which from stripe" | **lookup**, prior_result | referent |
| "explain that function again" (after a code turn) | **agent** (code), prior_result | continues code |
| "summarize the investigation" | **chat** | answer from context |
| "stop"/"skip" mid-scrape | **agent** (scrape phase override) | deterministic phase machine |
| "show me a chart of stripe charges" | **agent** (visual `_VISUAL_RX`) | dashboard |
| "what does the README say about auth" | **agent** (code) | repo file read |

**Whether to split a 'code' intent**: **NO (decided).** A 7th enum forces the router to learn a finer boundary on a non-deterministic hosted model, regresses the cache/vote sizing, and gains nothing the `is_code_turn` advisory hint doesn't. Revisit only if shadow-logs show code/data confusion the boundary block can't fix.

---

### (C) Loop gate — exact insertions in `agentloop/loop.py`

**Flag (top of module, after line 29):**
```python
CODE_VERIFY_CITATIONS = os.environ.get("CODE_VERIFY_CITATIONS", "0") == "1"  # default OFF for safe rollout
```

**Detection (in `run()`, after line 176 `trace = []`):**
```python
from . import code_verify
def _has_code(tr): return any(isinstance(t, tuple) and isinstance(t[0], str)
                              and t[0].startswith("code_") for t in tr)
_active_root_fn = ...  # imported from tools_code._active_root (the per-thread repo)
```

**Buffering toggle — the heart.** Today content streams live at **line 246** (main loop) and **line 310** (synthesis). We DON'T touch the main-loop live stream (line 246): a tool-using turn rarely emits final prose there — the final answer comes from the synthesis block. The synthesis block (lines 288–329) is where we gate. Concretely:

1. **Before line 291** (`nudge(_SYNTH_NUDGE)`), compute:
   ```python
   code_turn_mode = CODE_VERIFY_CITATIONS and _has_code(trace)
   ```
2. **Line 310** — replace the immediate `yield {type:content}` with buffer-on-code:
   ```python
   slive.append(data)
   if not code_turn_mode:
       yield {"type": "content", "delta": data}
   ```
3. **Lines 311–322** — when `slive` has content, if `code_turn_mode`: do NOT mark answered/emit yet — set `code_answer = "".join(slive).strip()` and break to the verify block. Non-code path unchanged.
4. **Buffered-HTML path (315–322)**: in `code_turn_mode`, capture but don't emit; the widget is rendered later (HTML is exempt from citation checks — `verify_citations` finds no `path:line` in it).

**Verify + emit block — INSERT after line 322 (before `if not answered`):**
```python
if code_turn_mode and code_answer:
    ok, broken = code_verify.verify_citations(code_answer, trace, _active_root_fn())
    if not ok and broken:
        nudge(_broken_citation_nudge(broken))          # bounded RE-NUDGE (one only)
        rb = []
        for kind, data in stream("none"):
            if _stop(): return
            if kind == "reasoning": yield {"type":"reasoning","delta":data}
            elif kind == "content": rb.append(data)    # still buffered
        retry = "".join(rb).strip()
        if retry: code_answer = retry                  # accept the retry as-is (no 2nd verify → no loop)
    if _looks_like_html(code_answer):
        yield _html_widget_event(code_answer)
        yield from _emit_answer("Here's the dashboard above — built from the data I pulled.")
    else:
        yield from _emit_answer(code_answer)
    return
```

**The re-nudge** (`_broken_citation_nudge`): lists ONLY the INVALID citations with reasons, instructs "cite ONLY file:line references that appear in the tool results above, or rewrite to avoid them." **Bounded to ONE** re-nudge — the retry answer is emitted unverified (the kill-switch against an infinite spin).

**Kill-switch** at three levels: (1) `CODE_VERIFY_CITATIONS=0` → `code_turn_mode` always False → byte-identical; (2) one-re-nudge cap; (3) `_stop()` checked at every stream boundary so STOP during verify emits nothing.

**STOP semantics**: identical to today — `_stop()` returns before any emission. A STOP mid-verify → `return` (no partial answer leaks). Note the §0v `cancel_ev` reuse bug: the gate uses `_stop()` (a fresh poll of `cancel_fn`), NOT a post-loop `is_set()`, so it isn't poisoned by the `finally` cancel.

---

### (D) Frontend live detail — `ChatView.js` + `tools_code.py`

**D1 — backend rich step fields** (additive, never rename — schema-stability rule). Each tool yields an extra field set on its step events:
- `code_search`: incremental step on file-progress (only when `len(by_file)` changes meaningfully) carrying `current_file`, `files_scanned`, `matches` (running), and `is_complete:true` on the final step (already emits `matches` at line 242 — add `files_scanned`, `capped`).
- `code_read`: split the existing `lines X–Y` into structured `start_line`, `end_line`, `total_lines` (line 310 already has start/end/total in the trace — surface them on the step).
- `code_bash`: emit the existing `out.returncode` as `exit_code` on the post-run step (line 447 has it).
- `code_clone`: add `cloned_root` (relative, hash-suffixed) so the frontend can show the repo chip.

**D2 — `<CodeStepDetail/>` component** (replaces the generic body for `isCode` in `LookupTimeline`, line 377–390):
- `code_search` running → spinner + "Searching {files_scanned} of {total_files||'…'} files · {matches} matches"; done → "✓ {files_scanned} files · {matches} matches" (+ "(capped)" chip if `capped`).
- `code_read` → path chip (mid-truncate via `truncatePath(p,60)`, basename always visible) + "lines {start_line}–{end_line} of {total_lines}" + a 3px progress bar `width = end_line/total_lines`.
- `code_bash` → existing `$ cmd` chip + a green ✓/red ✗ `exit_code` badge.
- `code_clone` → "✓ {url} · {files} files · {langs}" chip; subsequent code steps show a breadcrumb "Analyzing {url}".
- `truncatePath(p, n)`: first 25 + "…" + last 25, preserve basename; full path in `title=` for hover.

**D3 — CSS** (`.cw-code-detail/.cw-code-path/.cw-code-prog/.cw-code-current`, spinner keyframe), all `var(--accent)/--ink-2/--sunken` so dark+light track the theme. NOTE the §0s/§0y gotcha: a NEW CSS chunk needs a full reload, not Fast Refresh, and structural styles may need to live inline (the §0 ChatView precedent) if a `.css` append doesn't load in the dev preview.

**D4 — persistence**: steps already persist in `agent_run` JSON (server.py ~6294). The new fields ride along (additive). On reload, `messageToLookupSteps` reads `agent_run.steps` and restores; unknown fields are ignored gracefully. Restore `cloned_root` so the breadcrumb survives reload.

---

## 3. CONSOLIDATED EDGE CASES (deduped across all 5 areas)

| # | Edge case | Handling |
|---|---|---|
| E1 | **No citations in answer** (meta/question-back) | `verify` returns `(True,[])` → emit as-is. |
| E2 | **All citations valid** | `(True,[])` → emit immediately after buffer. |
| E3 | **Some INVALID** | re-nudge once with INVALID list; emit retry as-is. |
| E4 | **Model ignores re-nudge / repeats** | bounded — retry emitted unverified, no loop. |
| E5 | **SUSPECT (file exists, untouched / line outside window)** | logged, NOT blocked. Emitted. |
| E6 | **Empty answer both attempts** | `code_answer=""` → skip verify → existing line 324–329 fallback (same as today). |
| E7 | **Leaked HTML dashboard** | buffered, no `path:line` → verify passes → `_html_widget_event` renders. |
| E8 | **Mixed code+web turn** | `_has_code(trace)=True` → gate ON; verify ONLY `path:line`; URLs excluded. |
| E9 | **STOP mid-verify / mid-buffer** | `_stop()` at every boundary → `return`, no partial emit. |
| E10 | **`CODE_VERIFY_CITATIONS=0`** | `code_turn_mode=False` → stream live → byte-identical. |
| E11 | **Code tools not registered** | `trace` has no `code_*` → gate off. |
| E12 | **clone mid-turn → root switch** | verifier tracks `cur_root` per trace order; cites validate against ending root + union existence. |
| E13 | **clone dir vanished mid-turn (fallback to local)** | if `is_code_turn` hint set and `_ACTIVE_REPOS[tid]` missing → gate returns `(False, [missing-repo])`, surfaces honest error. `_active_root` logs the fallback. |
| E14 | **symlink → outside repo** | `_resolve` (used by verifier too) returns None → INVALID, consistent with tool rejection. |
| E15 | **`.env`/secret cited** | `_is_sensitive` → INVALID (never touched, correct). |
| E16 | **import / npm scope / URL mistaken for cite** | excluded in Step 3. |
| E17 | **bare symbol name** | symbol verify OFF by default → not checked (no false block). |
| E18 | **basename vs relpath mismatch** ("Checkout.js:142" vs full path) | normalize: match by basename AND relpath against touched-set. |
| E19 | **search 0 matches** | final step "0 matches"; answer cites nothing → verify passes. |
| E20 | **partial read (capped 400 lines)** | line ≤ total but > end → SUSPECT (exists, not in read window). |
| E21 | **git log/diff line numbers** | `code_bash` entries EXEMPT from line validation. |
| E22 | **context compression trimmed a tool result** | verifier checks trace metadata (3rd-tuple), not trimmed message content → unaffected. |
| E23 | **Gemini provider** | gate is downstream of provider streaming; same event dicts → provider-agnostic. Router cache/vote remain NVIDIA-only (documented). |
| E24 | **router mis-routes code→chat** | gate never runs (correct — gate only guards correctly-routed turns); mitigated by B1 boundary + vote + shadow-test. |
| E25 | **router referent 5 turns back** | decontextualize searches full transcript; unresolved → best-guess chat, never invent a fresh scan. |
| E26 | **scrape phase active + one-word "skip"** | deterministic phase-machine override forces agent (unchanged). |
| E27 | **cache collision (truncated sha)** | add `is_code_turn` bit to key; accept ~1e-6 residual. |
| E28 | **regenerate old code msg** | per-turn stateless gate; each regen re-gated; old msg untouched. |
| E29 | **very long path / regex query in UI** | mid-truncate, full on hover. |
| E30 | **capped search results** | step shows actual count + "(capped)" chip; warning in full text result, not step. |
| E31 | **API 429/down during turn** | wall-clock guard → forced synth → emit as-is, no gate on incomplete turn. 429 message path (server 7115) unchanged. |
| E32 | **cross-workspace** | `_active_root` per-thread via `_AGENT_TURN[thread_id]`; `cloned_root` read-only in UI, never used for API calls. |

---

## 4. NON-REGRESSION GUARANTEE (prove web/lookup/investigation/scrape/chat byte-identical)

**Structural argument (the strong proof):**
- The gate's only behavioral change is in `loop.py` synthesis lines 310–322, conditioned on `code_turn_mode = CODE_VERIFY_CITATIONS and _has_code(trace)`.
- `_has_code(trace)` is True **iff a `code_*` tool ran**. Web lane uses `webtool.providers`; lookup uses `memory.data_lookup`/`kg_*`; investigation is a separate subprocess (`brain.read.investigate_all`) that never enters `loop.py`; scrape registers no `code_*` tools; chat runs zero tools. **None can populate `code_*` in trace.** → `code_turn_mode` is structurally False for all of them. → lines 310–322 behave exactly as today.
- Router B-changes are prompt+key only; with `CODE_VERIFY_CITATIONS` independent, an agent (non-code) turn streams live as today.

**Empirical proof (the test gate):**
1. Build a 12-turn fixture: web, lookup, investigation, scrape, chat (the 5 protected lanes) + a non-code agent turn + 5 code turns + 1 mixed code+web.
2. Run with `CODE_VERIFY_CITATIONS=0`, fixed seed, capture per-turn SSE event sequence → SHA256 each.
3. Run with `CODE_VERIFY_CITATIONS=1`, same fixture/seed → SHA256 each.
4. **ASSERT**: the 5 protected lanes + non-code agent SHA **match exactly** (byte-identical). The 5 code turns MAY differ (gate buffers) but must each complete successfully and never block a valid answer. The mixed turn must match on its web steps and complete.
5. **Router**: run the §0r 14-case route matrix + the new tricky matrix (§2B) under both flag states; routes must be identical when `is_code_turn` is the only addition (since it doesn't change `intent`).
6. **Frontend**: D-fields are additive; render an old persisted (pre-D) message → all steps render (unknown-field tolerance); render a new message → rich detail. No console errors in both themes.

**The CI assertion that locks it**: a `test_non_regression.py` that fails the build if any protected-lane SHA differs between flag states.

---

## 5. KILL-SWITCH FLAGS + SAFE ROLLOUT ORDER

**Flags (all read at module load; restart to flip — documented as deployment-time, not mid-session dials):**
```
CODE_VERIFY_CITATIONS=0      # MASTER gate switch (default OFF)
CODE_VERIFY_SYMBOLS=0        # symbol verification (default OFF — high FP)
CODE_VERIFY_LOG_ONLY=1       # verify+log but NEVER block/re-nudge (shadow mode)
CHAT_STEP_DETAIL=1           # rich step fields (frontend; zero backend cost)
CHAT_ROUTER_VOTE_N / _CACHE  # existing §0r knobs (unchanged)
```

**Rollout order:**
1. **Ship D (frontend live detail) first** — additive, zero gate, zero router; immediate UX win, lowest risk. Verify both themes.
2. **Ship B (router hardening)** — prompt+key; run shadow logs 3–5 days, measure code-vs-data accuracy on real turns BEFORE relying on it.
3. **Ship A (verifier module) + C (loop wiring) with `CODE_VERIFY_CITATIONS=1` but `CODE_VERIFY_LOG_ONLY=1`** — the gate buffers + verifies + logs broken citations but **never blocks or re-nudges**. Watch the INVALID rate for a week.
4. If INVALID-block false-positive rate < 5%: set `CODE_VERIFY_LOG_ONLY=0` → the re-nudge activates.
5. Keep `CODE_VERIFY_SYMBOLS=0` unless measured to add value.

Each step is independently reversible by flipping one flag.

---

## 6. RANKED RISK REGISTER

| # | Risk | Sev | Likelihood | Mitigation |
|---|---|---|---|---|
| R1 | **Router mis-routes code→chat/lookup** (gate never runs, model confabulates from memory) | HIGH | Med | B1 boundary block + vote + shadow-test gate before trust; the CODE_ANALYSIS prompt forbids memory answers. |
| R2 | **Gate blocks/re-nudges a correct answer** (false INVALID) | MED | Med | LOG_ONLY shadow week; SUSPECT never blocks; only INVALID (file-not-exist/line>total) blocks; verifier is conservative regex. |
| R3 | **Clone fallback to local → answer about wrong repo** | MED | Low | E13 gate check on missing `_ACTIVE_REPOS[tid]`; `_active_root` logs warning. |
| R4 | **Trace-enrichment (3-tuple) breaks an existing consumer** | MED | Low | Additive; all consumers tolerate 2- or 3-tuples; grep every `trace` reader before merge. |
| R5 | **Verifier false-negative** (valid file, wrong file — semantic) | LOW | High | By design — gate is structural, not semantic; documented boundary; human verifies. |
| R6 | **Latency** (buffer + one re-nudge round-trip) | LOW | High on code turns | Flag-gated; verify is pure I/O (~50–200ms); re-nudge only on INVALID. |
| R7 | **Cache collision** code-vs-data same text | LOW | ~1e-6 | `is_code_turn` bit in key. |
| R8 | **Gemini router path** (NVIDIA-only seeds/effort) | LOW | Low | Router stays NVIDIA-only; documented; gate itself is provider-agnostic. |
| R9 | **New CSS chunk doesn't load in dev preview** | LOW | Med | §0s gotcha — inline structural styles or preview restart. |
| R10 | **Router prompt length creep invalidates cache** | LOW | High on each edit | Expected; cache re-warms; `prompt_sig` already keys it. |

**Honest limits (what will NOT be perfect):** (1) the gate verifies citation *existence*, never *semantic correctness* — a real file cited for the wrong reason passes. (2) Router on hosted gpt-oss is non-deterministic across sessions; cache gives in-session consistency, vote smooths it, but a true 50/50 ambiguous turn can still flip across sessions. (3) Symbol verification is shipped OFF — invented bare function names won't be caught initially.

---

## 7. EFFORT ESTIMATE + BUILD ORDER

| Order | Component | Effort | Risk | Depends on |
|---|---|---|---|---|
| 1 | **(D) Frontend live detail** + tools_code rich fields | ~1.5 days (1 backend field plumbing, 0.5 React+CSS+themes) | Low | — |
| 2 | **(A) Citation verifier module** `code_verify.py` (+unit tests, +trace 3-tuple enrichment in tools_code) | ~2 days | Med (trace enrichment touches every code tool) | — |
| 3 | **(C) Loop gate wiring** in loop.py (buffer toggle + verify block + re-nudge + LOG_ONLY) | ~1.5 days | Med | A |
| 4 | **Non-regression test harness** (12-turn fixture, SHA assertion, CI lock) | ~1 day | — | A,C |
| 5 | **(B) Router hardening** (boundary block, is_code_turn, key/vote tweaks, schema validate) + shadow-log tooling | ~1.5 days | Med (prompt iteration) | — (parallelizable with 1–4) |
| 6 | **Route + gate matrix tests** (tricky matrix, contrast pairs, code-vs-data 20-case) | ~1 day | — | B |

**Total ~8.5 engineer-days.** Build A and C together (they're one feature). B can run in parallel with the gate work since they share no files except the advisory `is_code_turn` hint. Ship in the rollout order of §5 (D → B-shadow → A+C-LOG_ONLY → enforce), not the build order.

**Files touched**: `agentloop/code_verify.py` (new), `agentloop/loop.py` (gate), `agentloop/tools_code.py` (3-tuple trace + rich step fields), `server.py::_route_chat_turn` (B), `frontend/components/chat/ChatView.js` + `chat.css` (D). **Untouched and proven so**: `webtool/`, `memory/datalookup.py`, `brain/read/investigate_all.py`, the scrape orchestrator — the five protected lanes.