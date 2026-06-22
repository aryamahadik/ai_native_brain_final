---
name: code-investigation
description: When the user asks about THE CODEBASE / the app's source — find / explain / debug something in the code (a UI element, function, file, bug, "what's the issue with X", "where is Y", "how does Z work", "trace this"). How to investigate code like Claude Code with the code tools.
---

# Codebase investigation (Claude-Code method)

A question about the code is answered by READING the real source, never by guessing. Run a short
plan → retrieve → inspect → trace → answer loop with the code tools, then explain from what you read.

1. **Plan (silently).** Restate what to find as 2–4 concrete things to locate in the code (the
   component, the handler, the state, the error). For a "what's the issue with X" question, the plan is:
   find X → read it → trace what it depends on → spot the bug.

2. **Retrieve — find the right code.**
   - Exact term known → `code_search("term")` (try variants: `applePay`, `apple_pay`, `ApplePayButton`).
   - Don't know the term → `semantic_code_search("natural-language description")` — finds code by MEANING
     (e.g. "the code that validates a checkout", "where webhooks are verified").
   - Known partial filename → `find_files("*Checkout*")`; explore with `list_dir`.

3. **Inspect — read it.** `read_file(path, start, end)` on the matches (use the line numbers the search
   returned). `code_outline(path)` first for a big file's symbol map.

4. **Trace — follow the connections.** `trace_calls(symbol)` for a function's definition + callers +
   callees; `find_definition` / `find_references` for one direction. Use `run_bash` for `git log` /
   `git blame` / `git diff` to see what changed recently (READ-ONLY — no edits, no destructive commands).
   `trace_calls` callees are heuristic (a few may be string-words) — verify the interesting ones by reading.

5. **Answer — grounded, cited.** State the finding plainly. Cite exact `path:line` (e.g.
   `frontend/components/Checkout.js:142`) and quote the relevant lines. For "what's wrong" give the
   concrete issue AND a specific fix/recommendation. If you searched and found nothing, say so and
   suggest the next term/path — NEVER invent files, functions, or line numbers you didn't see in a tool
   result.

Keep going across several tool calls until you've genuinely found and understood the relevant code.
This is the app's OWN source — different from the user's connected SaaS data (that's the kg_* tools) and
from external web facts (that's web search).
