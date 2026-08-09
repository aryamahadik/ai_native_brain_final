#!/usr/bin/env python3
"""Gate: AI-chat reliability — the "An error occurred." class, the first-turn stall, silent
truncation, and the dependency audit.  No LLM, no DB, no network.

    python3 -m tools.verify_aichat_reliability

WHY EACH GROUP EXISTS.  Every one of these pins a defect that was REAL and INVISIBLE — the whole
family shares one shape: a failure that renders as a success, or as four words with no reason.

  G1/G2  A stream handed no `onError` does not surface the failure — the AI SDK REDACTS it to the
         fixed string "An error occurred." (ai/dist/index.js:7272, and its own typings say the
         default exists "so server-side error details are not leaked to the client").  The route
         had a perfectly good explainer that the real failures could never reach, because it sat
         on the OUTER stream while the model run errors on the INNER one.
  G3     The handler prologue ran outside any try/catch, so a throw there became a 500 with a body
         the chat transport cannot parse — no reason on screen, none in the log.
  G7     The leak guard silently discarded legitimate answers.  MEASURED before the fix: prose
         mentioning `</function>` lost 110 characters, and an answer containing a JSON block was
         killed at delta 24 but survived at delta 4/8/12/16 — a guard whose verdict depends on the
         provider's chunk size is not a guard.
  G8     A 148,998-byte attachment reached the model as 119,999 chars of JSON severed mid-string,
         under a `chars=` attribute that reads as the whole document, with no marker anywhere.
         The extractor computed `truncated` and the frontend dropped it.
  G9     That truncation is only half the cost of a big attachment; the other half is the model
         hand-writing one markup block per record into a single tool argument.
  G12    The explainer, EXECUTED against the error shapes providers really send — a source grep
         cannot catch `String(error)` rendering "[object Object]".
  G13    A document streaming into a tool argument emits no reasoning and no text, so the turn
         reads as frozen unless something says otherwise, with a number that moves.
  G15    THE FIX FOR THE ORIGINAL REQUEST, third design and the first one that holds.  A statistic
         is COMPUTED by a script and rendered into a fixed template; the model supplies only
         judgement.  Design 1 spliced raw JSON under model-written JS and rendered "No review items
         found in data" on a real 98-record scrape — a blank dashboard delivered as a success.
         Design 2 had the model compute and write the numbers itself: correct, but still 15 KB into
         one tool argument, MEASURED at 390s / 659s / 906s.
  G16    The model passed attachment_id = the DISPLAY filename → "that attachment was not found"
         forever, then fell back to inventing HTML from truncated chat text.  A second transport
         regression used the AI SDK's FileUIPart.url while our route only read legacy `.data`, so
         the attachment id disappeared before preflight and reopened the same raw-HTML timeout.
         The executable helper test pins filename, URL, and envelope-id recovery.
  G10    The dependency audit, so a fixed tree stays fixed.

INTERPRETER.  G8's backend half imports `chat_files`/`chat_artifacts`, which live in the SERVER's
environment.  §0bu: a measurement belongs to an interpreter — if the import fails, that half is
reported SKIPPED with the interpreter named, never silently passed.
"""
from __future__ import annotations

import ast
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROUTE = os.path.join(ROOT, "frontend", "app", "api", "aichat", "route.ts")
ADAPTER = os.path.join(ROOT, "frontend", "components", "aichat", "backend-attachment-adapter.ts")

_p = _f = _s = 0
_fails: list[str] = []


def ok(label: str, cond: bool, detail: str = "") -> bool:
    global _p, _f
    if cond:
        _p += 1
    else:
        _f += 1
        _fails.append(f"{label}{(' — ' + detail) if detail else ''}")
        print(f"  FAIL {label}" + (f" — {detail}" if detail else ""))
    return bool(cond)


def skip(label: str, why: str) -> None:
    global _s
    _s += 1
    print(f"  SKIP {label} — {why}")


def read(path: str) -> str:
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def strip_comments(ts: str) -> str:
    """Source with every comment blanked out (length-preserving, so offsets stay valid).

    ⚠️ THIS IS NOT TIDYING — a gate that greps raw source can be satisfied by its own explanation.
    Mutation-testing this file caught exactly that: the check for `finishReason === "length"`
    passed with the real branch mutated to `if (false)`, because the words also appear in the
    comment I had written directly above it.  Same class as the `respect_invisible` trap in §0bz
    and the `_has_usable_text` one in §0ca.  Assert on CODE.

    String and template literals are respected, so a `"https://…"` is never mistaken for a
    line comment.
    """
    out = list(ts)
    i, n = 0, len(ts)
    quote = None          # ' " ` when inside a literal
    while i < n:
        c = ts[i]
        if quote:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in "'\"`":
            quote = c
            i += 1
            continue
        if c == "/" and i + 1 < n and ts[i + 1] == "/":
            while i < n and ts[i] != "\n":
                out[i] = " "
                i += 1
            continue
        if c == "/" and i + 1 < n and ts[i + 1] == "*":
            while i < n and not (ts[i] == "*" and i + 1 < n and ts[i + 1] == "/"):
                if ts[i] != "\n":
                    out[i] = " "
                i += 1
            for _ in range(2):
                if i < n:
                    out[i] = " "
                    i += 1
            continue
        i += 1
    return "".join(out)


# ─────────────────────────────────────────────────────────────────────────────
def g1_g2_error_surfacing(src: str, raw: str) -> None:
    print("\nG1/G2 — every stream can say WHY it failed")
    n_create = len(re.findall(r"\bcreateUIMessageStream\(", src))
    # onTurnError is explainError bound with preferDataPipeline for data-report turns —
    # same surface, same contract; counting only the bare name would force a regression
    # back to a context-blind timeout message on the exact failure that prompted G15.
    n_on = len(re.findall(r"onError:\s*(?:explainError|onTurnError)\b", src))
    ok("explainError is defined", "function explainError(" in src)
    ok(
        "every createUIMessageStream has onError: explainError",
        n_on >= n_create,
        f"{n_create} streams but only {n_on} handlers",
    )
    ok(
        "the agentic turn can name the data pipeline on timeout",
        "onTurnError" in src and "preferDataPipeline" in src,
    )
    # THE ROOT CAUSE. The inner stream is the one the model run errors on.
    inner = re.search(r"result\.toUIMessageStream\(\s*\{([^}]*)\}", src, re.S)
    ok("result.toUIMessageStream(...) exists", inner is not None)
    if inner:
        ok(
            "the INNER toUIMessageStream passes onError (the redacting default is what "
            'produced the literal "An error occurred.")',
            "onError" in inner.group(1),
            "no onError on the inner stream",
        )
    # A regression here is silent, so assert the reason is written down next to the code.
    ok("the SDK default is cited at the fix site", "An error occurred." in raw)
    # explainError must never itself throw on a non-Error value.
    ok(
        "explainError accepts unknown, not Error",
        # Optional second ctx arg (preferDataPipeline) is fine — the invariant is
        # the first parameter stays unknown so a non-Error value cannot throw here.
        re.search(r"function explainError\(\s*error:\s*unknown\b", src) is not None,
    )
def g3_prologue_guard(src: str) -> None:
    print("\nG3 — no throw can escape the handler as an unparseable 500")
    ok("the turn body is a separate function", "async function runTurn(req: Request)" in src)
    m = re.search(r"export async function POST\(req: Request\)\s*\{(.*?)\n\}", src, re.S)
    ok("POST found", m is not None)
    if not m:
        return
    body = m.group(1)
    ok("POST wraps the turn in try/catch", "try {" in body and "catch" in body)
    ok("POST calls runTurn", "runTurn(req)" in body)
    ok("the catch explains the failure", "explainError(e)" in body)
    # ORDERING IS THE BUG THIS PINS: a Request cannot be cloned once its body has been read, so a
    # clone taken inside the catch throws and destroys the very error it exists to report.
    i_clone, i_try = body.find("req.clone()"), body.find("try {")
    ok(
        "req.clone() happens BEFORE the body is consumed",
        i_clone >= 0 and i_try >= 0 and i_clone < i_try,
        "clone must precede the try that calls runTurn",
    )


def g7_leak_guard() -> None:
    print("\nG7 — the leak guard kills machinery, not answers")
    driver = os.path.join(ROOT, "tools", "_verify_aichat_leakguard.mjs")
    if not os.path.exists(driver):
        return skip("leak-guard behaviour", "driver missing")
    try:
        r = subprocess.run(
            ["node", driver, ROUTE], capture_output=True, text=True, timeout=120
        )
    except FileNotFoundError:
        return skip("leak-guard behaviour", "node not on PATH")
    except subprocess.TimeoutExpired:
        return ok("leak-guard driver completed", False, "timed out")
    if r.returncode != 0:
        return ok("leak-guard driver ran", False, (r.stderr or r.stdout)[-300:].strip())
    try:
        res = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception:
        return ok("leak-guard driver emitted JSON", False, r.stdout[-300:])
    for case in res["cases"]:
        ok(f"[{case['kind']}] {case['name']}", case["pass"], case.get("detail", ""))
    ok("a leak tail is still caught once a leak was seen in the message", res["splitCaught"])
    ok("a bare closing tag with NO prior leak is left alone", not res["closerAloneKills"])


def g8_truncation_disclosed(adapter: str) -> None:
    print("\nG8 — a cut attachment is never presented as whole")
    ok("ChatArtifact carries truncated", re.search(r"^\s*truncated:\s*boolean;", adapter, re.M) is not None)
    ok("it is read off the upload response", "truncated: !!res.truncated" in adapter)
    m = re.search(r"function modelText\([\s\S]*?\n\}", adapter)
    ok("modelText found", m is not None)
    if m:
        fn = m.group(0)
        ok("the envelope HEADER states it", 'truncated="true"' in fn)
        ok("the BODY states it at the point of the cut", "TRUNCATED" in fn)
        ok("the marker is appended to the text", re.search(r"fenceSafe\(text\)\s*\+\s*cut", fn) is not None)
        ok("the model is told not to invent the rest", "Do NOT infer or invent" in fn)
        # ⚠️ THIS USED TO ASSERT THE OPPOSITE — "the cut does not limit a rendered page" — which was
        #   true only while the server spliced the raw file in underneath the model's blind render
        #   loop. That splice is gone (G15), so the cut DOES bound what the page can claim, and the
        #   honest instruction is to compute from the part actually read and label the sample. A
        #   total presented from a partial read is the failure this gate exists to prevent.
        ok("and told to build from the part it read, and label the sample",
           "BUILDING A PAGE FROM THIS FILE" in fn and "based on the first N records" in fn)
        ok("the page is not asked to carry the records", "Do not retype the records" in fn)

    # The backend half — real code, real file, under whatever interpreter is running this.
    sample = "/Users/aryamahadik/Downloads/Web scrape · jiffy shirts.json"
    sys.path.insert(0, ROOT)
    try:
        import chat_artifacts  # type: ignore
        import chat_files  # type: ignore
    except Exception as e:
        return skip(
            "backend propagates `truncated`",
            f"cannot import chat_files/chat_artifacts under {sys.prefix} ({type(e).__name__})",
        )
    ok("the extractor computes a truncation flag", "truncated" in (chat_files.extract_text.__doc__ or ""))
    # Synthesised, so the gate does not depend on one machine's Downloads folder.
    big = json.dumps({"items": [{"i": i, "t": "x" * 200} for i in range(3000)]}).encode()
    res = chat_files.extract_text("big.json", big)
    ok("an oversize file is flagged truncated", bool(res.get("truncated")), f"got {res.get('truncated')!r}")
    ok("and it is genuinely cut", len(res.get("text") or "") <= chat_files.MAX_CHARS)
    rec = chat_artifacts._record("fil_t", "big.json", "application/json", "json", len(big), res, "text")
    ok("the response shape carries it to the frontend", rec.get("truncated") is True)
    if os.path.exists(sample):
        r2 = chat_files.extract_text(os.path.basename(sample), open(sample, "rb").read())
        ok(
            "the file from the reported failure is flagged (148,998 B → cut)",
            bool(r2.get("truncated")),
        )


def g9_render_html_size(src: str) -> None:
    print("\nG9 — render_html teaches the size discipline")
    m = re.search(r"render_html:\s*tool\(\{[\s\S]*?\n    \}\),", src)
    ok("render_html tool found", m is not None)
    if not m:
        return
    t = m.group(0)
    # WHY the limit exists, not just the number — a rule with a reason survives paraphrase.
    ok("the size limit is stated",
       "single tool argument" in t and "nothing renders until the last one arrives" in t)
    # The trap this is really guarding: "more detailed" read as "longer". Depth has to be
    # attributed to the CODE, or the model pads markup and runs the clock out (390s/659s/906s).
    ok("depth is attributed to code, not length", "depth comes from the CODE" in t)
    ok("repeated near-identical markup is called out", "Repeating near-identical" in t)
    ok("what the model itself writes is bounded", re.search(r"under ~?\d+\s*KB", t) is not None)


def g16_stop_persists(_: str) -> None:
    """Stop must not throw the turn away, and must not leave a spinner running forever.

    On abort the AI SDK leaves in-flight tool parts non-terminal; assistant-ui then gives the message
    status `requires-action`, and `useExternalHistory` SKIPS anything that is not complete/incomplete
    — so `append()` never runs and the whole answer (text, reasoning, cards) is never written. The
    same non-terminal part is what made the page card spin forever.
    """
    print("\nG16 — a stopped turn is still saved, and nothing spins forever")
    p = os.path.join(ROOT, "frontend", "components", "runtime", "demo-runtime-provider.tsx")
    if not os.path.exists(p):
        return skip("stop finalizer", "demo-runtime-provider.tsx not found")
    prov = strip_comments(read(p))
    ok("it runs when the stream settles", re.search(r'chat\.status !== "ready" && chat\.status !== "error"', prov) is not None)
    ok("it rewrites the messages", "chat.setMessages(" in prov)
    ok("only assistant turns", re.search(r'last\?\.role !== "assistant"', prov) is not None)
    ok("only TOOL parts", "isToolUIPart(part)" in prov)
    ok("terminal parts are left alone",
       re.search(r'part\.state === "output-available" \|\| part\.state === "output-error"', prov) is not None)
    ok("non-terminal parts become output-error", 'state: "output-error"' in prov)
    ok("`input` is supplied (the output-error variant requires it)", "input: (part as { input?: unknown }).input ?? {}" in prov)
    # A no-op on a normal completion, or it would rewrite every healthy turn.
    ok("unchanged messages are returned as-is", re.search(r"if \(!changed\) return messages;", prov) is not None)

    card = strip_comments(read(os.path.join(ROOT, "frontend", "components", "assistant-ui", "page-draft-card.tsx")))
    ok("the spinner needs a RUNNING status, not merely a missing result",
       len(re.findall(r'if \(!result && status\?\.type === "running"\)', card)) == 3,
       "a stopped part is neither running nor incomplete — the old test matched it forever")
    ok("the old over-broad spinner test is gone",
       'status?.type === "running" || (!result && status?.type !== "incomplete")' not in card)


def g17_delete_sticks(_: str) -> None:
    """A deleted chat must stay deleted, and a failed delete must not be silent.

    `generateTitle` re-POSTs `/api/chat/threads` with the SAME id on every run END — including a run
    the user STOPPED — and that path did an unconditional DELETE+INSERT (an emulated upsert). A user
    DELETE landing in the window between run-end and the titler's write was simply undone and the
    thread came back. The titler spends an LLM call before writing, so the window is seconds wide.
    """
    print("\nG17 — a deleted chat stays deleted")
    srv = os.path.join(ROOT, "server.py")
    if not os.path.exists(srv):
        return skip("resurrection guard", "server.py not found")
    py = read(srv)
    m = re.search(r"def create_thread\(req: ThreadCreate[\s\S]*?\n@app\.", py)
    ok("create_thread found", m is not None)
    if m:
        fn = m.group(0)
        ok("the client-minted-id path checks the row still exists",
           "SELECT id FROM chat_conversations WHERE id=:id LIMIT 1" in fn)
        ok("and returns WITHOUT inserting when it is gone",
           re.search(r"if not _still_there:\s*\n\s*return \{", fn) is not None,
           "a rename must never re-create a deleted thread")
        # order matters: the existence check must precede the DELETE+INSERT
        i_chk, i_del = fn.find("_still_there"), fn.find("DELETE FROM chat_conversations")
        ok("the check happens BEFORE the emulated upsert", 0 <= i_chk < i_del)
        # an unknown DB state must not silently drop titles
        ok("a failed check degrades to the old behaviour", '_still_there = [{"id": tid}]' in fn)

    ad = strip_comments(read(os.path.join(ROOT, "frontend", "components", "aichat", "backend-thread-adapter.tsx")))
    ok("a failed delete tells the user", re.search(r"async delete\(remoteId\)[\s\S]{0,1400}?toast\(", ad) is not None)
    ok("and still rethrows so the rollback is honest",
       re.search(r"async delete\(remoteId\)[\s\S]{0,1400}?throw e;", ad) is not None)


def g18_transport_ceiling(src: str) -> None:
    """undici caps headers AND body at 300s; this route runs turns of 900s.

    TOKENS ARE NOT THE ISSUE — measured against the provider's own metadata: context 1,048,576,
    max output 384,000, and a real dashboard turn spends 35,670 in + 8,342 out = 4.2% of context.
    Every failure in this feature has been a clock, and this is the only one we control.
    """
    print("\nG18 — the transport can carry a turn as long as the turn may be")
    ok("an undici Agent is imported", re.search(r'import \{ Agent \} from "undici"', src) is not None)
    ok("a model-scoped fetch exists", "const modelFetch" in src)
    ok("the provider is given it", re.search(r"fetch:\s*modelFetch", src) is not None)
    for name in ("MODEL_HEADERS_TIMEOUT_MS", "MODEL_BODY_TIMEOUT_MS"):
        m = re.search(rf"{name}\s*=\s*Number\([^)]*\|\|\s*([0-9_]+)\)", src)
        ok(f"{name} has a default", m is not None)
        if m:
            ok(f"{name} clears undici's 300s default", int(m.group(1).replace("_", "")) > 300_000,
               f"{m.group(1)}ms")
    # Never global: backendJson's 25s guard must stay short or a dead backend becomes a hung chat.
    ok("scoped to the model, not global", "setGlobalDispatcher" not in src)
    ok("backendJson keeps its own short timeout", "BACKEND_TIMEOUT_MS" in src)
    ok("it degrades to plain fetch", re.search(r"catch[\s\S]{0,220}?return fetch;", src) is not None)
    pkg = os.path.join(ROOT, "frontend", "package.json")
    if os.path.exists(pkg):
        ok("undici is a declared dependency", "undici" in json.loads(read(pkg)).get("dependencies", {}))


def g15_insight_pipeline(src: str) -> None:
    """A statistic is COMPUTED by a script and rendered into a fixed template — never written by
    the model into markup.

    Three designs were tried for "visualise this attached file" and the first two failed SILENTLY:
      1. the server spliced the raw JSON under model-written JS. The model wrote a render loop
         against a schema it had never looked at, so a real 98-record scrape rendered "No review
         items found in data" — an empty dashboard delivered as a success.
      2. the model computed the aggregates and wrote them into the HTML itself. Correct numbers,
         but still 15 KB into ONE tool argument: 390s / 659s / 906s across three measured runs.
      3. (this one) analyze_data COUNTS server-side over the ORIGINAL file, the model supplies only
         judgement, build_report merges them into a fixed template.

    `src` is comment-stripped, so every assertion is about code or about a string the model reads.
    """
    print("\nG15 — numbers are computed, not written")

    # ── the pipeline exists and is REACHED ───────────────────────────────────────────────────────
    for t in ("analyze_data", "build_report"):
        ok(f"{t} is a registered tool", re.search(rf"\n    {t}: tool\(\{{", src) is not None)
    ok("analyze_data calls the analyze endpoint", '"/api/insights/analyze"' in src)
    ok("build_report calls the report endpoint", '"/api/insights/report"' in src)

    # ⚠️ THE ATTACHMENT ID IS WHAT MAKES THE COUNT HONEST. Without it the pipeline has nothing to
    #   read and would have to fall back to the model's 120k-capped copy, which is 19.3% short on
    #   the reference file — a partial total presented as a whole one.
    ok("the tools are given the attachment id",
       re.search(r"lastAttachmentId\(messages\)", src) is not None
       and re.search(r"function lastAttachmentId\(", src) is not None)
    ok("and refuse rather than guess when there is none",
       src.count('"no attached file') >= 2)
    ok("build_report keeps its own draft id (not render_html's)",
       'lastToolCallId(messages, "build_report")' in src
       and "reportDraftId" in src)
    ok("build_report returns flat artifact_id for the preview card",
       re.search(r"build_report: tool\(\{[\s\S]*?artifact_id:\s*d\.artifact_id", src) is not None)

    # ── the model cannot hand-type a statistic ───────────────────────────────────────────────────
    m = re.search(r"build_report: tool\(\{[\s\S]*?\n    \}\),", src)
    ok("build_report tool block found", m is not None)
    if m:
        blk = m.group(0)
        # Narrative schema — no `html:` input field (description may still say "do NOT write HTML").
        ok("it takes a narrative, not markup",
           "narrative: z.object(" in blk and not re.search(r"\bhtml:\s*z\.", blk))
        ok("it forbids restating unmeasured counts", "have not seen in analyze_data" in blk)
        ok("it ranks by damage per effort, not theme size", "damage per unit of effort" in blk.lower()
           or "DAMAGE PER UNIT OF EFFORT" in blk)

    # Frontend must treat server-rendered reports/documents like render_html for preview / grouping.
    draft = read(os.path.join(ROOT, "frontend", "components", "assistant-ui", "page-draft-card.tsx"))
    ok("PageDraftFooter opens build_report as an HTML artifact",
       'toolName === "build_report"' in draft or 'p.toolName === "build_report"' in draft)
    base = read(os.path.join(ROOT, "frontend", "components", "examples", "base.tsx"))
    ok("build_report is ungrouped so the card is not buried",
       re.search(r'name === "build_report"', base) is not None
       or "build_report" in base)
    ok("build_report is registered in the tool UI",
       'toolName: "build_report"' in base)
    ok("build_document is registered as the same HTML artifact",
       re.search(r"build_document: tool\(\{", src) is not None
       and 'toolName: "build_document"' in base
       and "build_document" in draft)
    # ⚠️ NARROWED TO DATA, DELIBERATELY. This required EVERY artifact turn to strip the attachment
    # body, which is right for a data file — a statistic must come from analyze_data reading the
    # original, never from a truncated copy in chat — and was the direct cause of generic document
    # artifacts: the model was handed a filename and asked to visualise it. Documents now get their
    # text (G19). Also whitespace-tolerant: the literal one-line form this used to match meant a
    # cosmetic reformat turned a correct tree red, and a gate nobody believes is a gate nobody reads.
    ok("a DATA file's window is deliberately too small to transcribe or tally",
       "DATA_CONTEXT_MAX_CHARS" in src
       and re.search(r'mode === "records" \? DATA_CONTEXT_MAX_CHARS', src) is not None)
    ok("attachment artifact revisions use a stable thread+file key",
       "function attachmentArtifactDraftId(" in src
       and re.search(r"attachmentArtifactDraftId\(messages, attachmentId, ", src) is not None)
    ok("each artifact KIND keeps its own key, so one preview never overwrites another",
       re.search(r'attachmentArtifactDraftId\(messages, attachmentId, "document"\)', src) is not None
       and re.search(r'attachmentArtifactDraftId\(messages, attachmentId, "diagram"\)', src) is not None)

    # ⚠️ SUPERSEDED BY G19, AND INVERTED ON PURPOSE. This used to require that a document attachment
    # BYPASS the model ("directDocumentArtifactResponse"). That is what made every document produce
    # the same template regardless of the request, so the requirement is now the opposite: the
    # renderers are TOOLS the model chooses, never a pre-turn route. See g19_document_reasoning.
    ok("the source-driven diagram endpoint is reachable as a model tool",
       '"/api/insights/diagram"' in src
       and re.search(r"build_diagram: tool\(\{", src) is not None)
    intent_fn = re.search(r"function wantsAttachmentArtifact[\s\S]*?\n\}", src)
    ok("plain diagram language triggers the attachment artifact preflight",
       intent_fn is not None and "diagram" in intent_fn.group(0))
    ok("a failed preflight cannot silently fall back to render_html",
       "filenameArtifactMode" in src
       and "if (wantsArtifact && !attachmentArtifactMode)" in src
       and "not been truncated or timed out" in src)

    # ── render_html must DECLINE data, or the model will quietly go back to writing dashboards ───
    r = re.search(r"render_html: tool\(\{[\s\S]*?\n    \}\),", src)
    ok("render_html tool block found", r is not None)
    if r:
        ok("render_html sends data files to the pipeline",
           "NOT FOR A DATA FILE" in r.group(0) and "analyze_data" in r.group(0))
        # ⚠️ INVERTED. This used to REQUIRE a hard refusal whenever a file was attached, which is
        # what made "generate an HTML visualisation of this" unanswerable — the pre-turn route
        # returned a template, and anything reaching the model was refused here. The guards that
        # replaced it are structural (a bounded window the model cannot transcribe, plus a forced
        # analyze_data on a data turn), and unlike a refusal they do not also block the request.
        ok("render_html no longer refuses a turn merely because a file is attached",
           "Do NOT write HTML by hand" not in r.group(0))
    ok("the system prompt teaches the pipeline",
       "ANALYSING AN ATTACHED DATA FILE" in src and "analyze_data" in src)
    ok("and warns off the file's own sentiment field", "sentiment` field" in src)

    # ── HARD STEER: prompt + force first tool + strip render_html from later steps ───────────────
    ok("an artifact turn is classified from original stored bytes, not attachment text regexes",
       "wantsAttachmentArtifact" in src
       and "profileAttachment" in src
       and '"/api/insights/attachment-profile"' in src
       and "attachmentArtifactMode" in src
       and "attachmentLooksLikeRecords" not in src)
    ok("one directive is injected for every attached file, data included",
       "ATTACHMENT_ARTIFACT_DIRECTIVE" in src
       and "DATA_ATTACHMENT_DIRECTIVE" not in src
       and "NEVER call render_html this turn" not in src)
    ok("step 0 forces analyze_data",
       re.search(
           r"toolChoice:\s*\{\s*type:\s*[\"']tool[\"'][\s\S]{0,80}?toolName:\s*[\"']analyze_data[\"']",
           src,
       ) is not None)
    # ⚠️ INVERTED. Locking step 1 to build_report meant a data file could only ever become the one
    # template, and compelled the model to emit that tool's large narrative argument in a single
    # shot — the shape this provider truncates mid-JSON. Measurement stays forced; rendering does not.
    ok("only the MEASUREMENT step is forced; rendering is the model's choice",
       'activeTools: ["analyze_data"]' in src
       and 'activeTools: ["build_report"]' not in src)
    # (The old "documents cannot re-enter the model tool loop" check lived here. It encoded the
    #  defect: documents SHOULD reach the model — that is the only way the artifact can reflect
    #  what was asked for. G19 pins the replacement, including the guard that keeps it safe.)
    ok("a data-report timeout names the pipeline, not 'file too big'",
       "preferDataPipeline" in src
       and "analyze_data then build_report" in src)
    ok("attached scrape+graphs is NOT routed to search_scraped_data",
       "do NOT route it to search_scraped_data" in src
       or "NOT route it to search_scraped_data" in src)

    # ── G16: a DISPLAY filename must never be forwarded as attachment_id ─────────────────────────
    # Measured failure: analyze_data({attachment_id: "Web scrape · jiffy shirts.json"}) →
    # "that attachment was not found" ×N → model invents HTML from truncated chat text → timeout.
    print("\nG16 — attachment ids survive filename, UIMessage URL, and reload transport")
    ok("resolveAttachmentId exists", "function resolveAttachmentId(" in src)
    ok("storage ids are recognised as fil_+hex", "STORAGE_ITEM_ID_RE" in src and "fil_" in src)
    ok("the turn builds an id↔name catalog",
       "function listStoredAttachments(" in src
       and "listStoredAttachments(messages)" in src)
    ok("makeTools resolves through resolveAttachmentId (not raw string)",
       re.search(
           r"resolveAttachment\s*=\s*\([^)]*\)\s*=>\s*resolveAttachmentId\(",
           src,
       ) is not None)
    ok("makeTools takes the catalog", "attachmentCatalog" in src)
    # Source stores the attribute as id=\"fil_…\" inside a TS string — match the intent, not a
    # particular escape form.
    ok("the directive forbids passing the filename",
       "NEVER the filename" in src
       and "OMITTING attachment_id" in src
       and ("fil_" in src or "fil_…" in src))
    adapter = read(os.path.join(ROOT, "frontend", "components", "aichat",
                                "backend-attachment-adapter.ts"))
    ok("the <attachment> envelope carries the storage id",
       'id="${attr(a.id)}"' in adapter)

    driver = os.path.join(ROOT, "tools", "_verify_attachment_resolve.mjs")
    if not os.path.exists(driver):
        skip("resolveAttachmentId behaviour", "driver missing")
    else:
        try:
            r = subprocess.run(["node", driver, ROUTE], capture_output=True, text=True, timeout=60)
        except FileNotFoundError:
            skip("resolveAttachmentId behaviour", "node not on PATH")
            r = None
        except subprocess.TimeoutExpired:
            ok("resolveAttachmentId driver completed", False, "timed out")
            r = None
        if r is not None:
            if r.returncode != 0:
                ok("resolveAttachmentId driver ran", False, (r.stderr or r.stdout)[-300:].strip())
            else:
                try:
                    res = json.loads([l for l in r.stdout.strip().splitlines() if l.startswith("{")][-1])
                except Exception:
                    ok("resolveAttachmentId driver emitted JSON", False, r.stdout[-300:])
                    res = None
                if res is not None:
                    if res.get("unsupported"):
                        skip("resolveAttachmentId behaviour",
                             f"node cannot strip types ({res['unsupported']})")
                    else:
                        for c in res["cases"]:
                            ok(f"[resolve] {c['name']}", c["pass"], c.get("detail", ""))

    # ── anti-resurrection: the two failed designs must not come back ─────────────────────────────
    for gone in ("DATA_PLACEHOLDER", "injectAttachmentData", "__ATTACHMENT_JSON__"):
        ok(f"{gone} is gone", gone not in src)

    # ── the server half ──────────────────────────────────────────────────────────────────────────
    ins = os.path.join(ROOT, "insights")
    for f in ("analysis.py", "render.py", "api_routes.py"):
        ok(f"insights/{f} exists", os.path.exists(os.path.join(ins, f)))
    api = read(os.path.join(ins, "api_routes.py"))
    ok("the endpoints read the ORIGINAL stored bytes", "get_content" in api and "content_b64" in api)
    ok("access is checked, and fails closed",
       "_forbidden_item" in api and "could not verify access" in api)
    # ⚠️ RE-MEASURING is the anti-drift property. If the report trusted numbers handed in by the
    #   model, a hallucinated figure would render as a chart and look authoritative.
    ok("the report RE-MEASURES rather than trusting passed-in numbers",
       re.search(r"def insights_report[\s\S]*?_measured_findings\(", api) is not None
       and re.search(r"def _measured_findings[\s\S]*?analysis\.measure\(", api) is not None)
    ok("the server classifies bytes by declared format before artifact routing",
       "def _profile_source" in api
       and "_STRUCTURED_EXTS" in api
       and "_DOCUMENT_EXTS" in api
       and "/api/insights/attachment-profile" in api)
    ok("Markdown cannot fall through to comma-sniffed CSV records",
       "extension/MIME only" in api
       and "text.count(\",\")" not in api)
    ok("there is a bounded document endpoint backed by original stored bytes",
       '"/api/insights/document"' in api
       and "def _document_source" in api
       and "document.build_with_meta" in api
       and "MAX_DOCUMENT_SOURCE_CHARS = 1_000_000" in api)

    rnd = read(os.path.join(ins, "render.py"))
    ok("chart data is injected from findings", "DATA_JS" in rnd and "json.dumps(data" in rnd)
    ok("an unfilled placeholder is a hard error", "unfilled placeholders" in rnd)
    ok("</script> in the data cannot break out", '\\\\u003c' in rnd or "replace(\"<\"" in rnd)
    ok("the pipeline's own flags reach the artifact", "AUTO_FLAGS" in rnd and "quality_flags" in rnd)
    ok("script-shaped narrative html is neutralised", "<script" in rnd and "_esc(t)" in rnd)

    ana = read(os.path.join(ins, "analysis.py"))
    ok("counting runs on FULL text, never a slice", "NEVER sliced" in ana)
    # The bug this caught in its own engine: hash(5)==hash(5.0) double-counted every rating.
    ok("the rating distribution reconciles with n",
       "int(round(v))" in ana and "distribution sums to" in ana)
    ok("undated records are surfaced, not hidden", "n_dropped_unparseable_date" in ana)
    ok("the theme audit ships with the counts", "theme_audit" in ana
       and "detractors_matching_no_theme" in ana)

def g13_generating_indicator() -> None:
    """An HTML artifact must visibly progress before, during, and after its tool call.

    The failure screenshot has two distinct gaps: a provider can reason before it has emitted a
    native tool part, and a renderer can work after the argument has stopped changing. The UI must
    cover both without making up byte movement or fake completion percentages.
    """
    print("\nG13 — HTML artifact generation never reads as frozen")
    p = os.path.join(ROOT, "frontend", "components", "assistant-ui", "page-draft-card.tsx")
    if not os.path.exists(p):
        return skip("generating indicator", "page-draft-card.tsx not found")
    src = strip_comments(read(p))

    ok("the document-tool registry exists", re.search(r"GENERATING[^=]*=\s*\{", src) is not None)
    for tool in ("render_html", "draft_page", "build_report", "build_document", "build_diagram"):
        ok(f"{tool} is registered as a document tool", re.search(rf"\b{tool}:\s*\{{\s*verb", src) is not None)

    # REACHABILITY. The live row belongs to the active tool part, rather than a footer that only
    # sees it after grouped-part rendering. The pre-tool sentinel covers the provider's silent gap.
    ok("the live tool part renders artifact progress directly",
       "function ArtifactToolProgress" in src and "<ArtifactGenerationRow" in src)
    ok("both HTML and page tools use the live progress renderer",
       "HtmlArtifactCard: ToolCallMessagePartComponent = ArtifactToolProgress" in src
       and "PageDraftCard: ToolCallMessagePartComponent = ArtifactToolProgress" in src)
    ok("there is no delayed footer spinner", "GEN_DELAY_MS" not in src and "useSettledDelay" not in src)
    ok("a pre-tool intent sentinel closes the provider gap",
       "ArtifactIntentIndicator" in src and "ARTIFACT_INTENT_RX" in src)
    i_intent, i_last = src.find("const intent = <ArtifactIntentIndicator />"), src.find("if (!last) return intent;")
    ok("the pre-tool sentinel survives the footer's no-card branch",
       i_intent >= 0 and i_last >= 0 and i_intent < i_last)
    # The final preview card must still be held back mid-turn (a separate, real constraint).
    ok(
        "the finished card is still withheld while running",
        re.search(r"if \(running\) return intent;", src) is not None,
    )

    # LIVENESS. A CSS loop alone cannot be distinguished from a dead renderer: this card has a
    # real elapsed heartbeat and reports exact argument bytes only while those bytes are arriving.
    ok("the indicator takes a live size", re.search(r"chars:\s*number", src) is not None)
    ok(
        "the size comes from the streaming argument, not a timer",
        "const chars = argsText.length" in src,
        "argsText is what grows on every tool-input-delta",
    )
    ok("the size is rendered", re.search(r"sizeLabel\(chars\)", src) is not None)
    ok("the card visibly heartbeats while active",
       "window.setInterval" in src and "elapsedLabel(elapsedSeconds)" in src)
    ok("the progress has prepare/write-render/validate phases",
       "ArtifactGenerationPhase" in src
       and '"preparing" | "writing" | "rendering" | "validating"' in src)
    ok("a quiet argument switches to honest render/validation language",
       "Rendering the preview" in src and "Saving and validating the artifact" in src)
    ok("the pre-tool state never invents a later phase",
       'intentOnly ? "preparing"' in src and "Waiting for the artifact renderer to start" in src)
    ok("a missing preview fetch is visible and retryable",
       "previewErr" in src and "Try preview" in src)

    # ⚠️ OPENING A THREAD MUST NOT YANK THE PANEL OPEN. One footer mounts per assistant message, so
    # every historical page in the thread used to fire its auto-open effect on load, re-download its
    # artifact, and race — the last to resolve won, showing an arbitrary old page.
    ok("the footer latches whether it saw the turn run", "sawRunning" in src)
    ok("auto-open is gated on it", re.search(r"autoOpen=\{sawRunning\.current\}", src) is not None)
    for who in ("r.artifact_id", "blocks.length"):
        ok(f"the effect guarding {who} checks autoOpen",
           re.search(rf"if \(!autoOpen \|\| announced\.current \|\| !r\.ok \|\| !{re.escape(who)}\)", src) is not None)


def g12_explainer_behaviour() -> None:
    print("\nG12 — the explainer produces a real reason for every shape a provider sends")
    driver = os.path.join(ROOT, "tools", "_verify_aichat_explain.mjs")
    if not os.path.exists(driver):
        return skip("explainError behaviour", "driver missing")
    try:
        r = subprocess.run(["node", driver, ROUTE], capture_output=True, text=True, timeout=120)
    except FileNotFoundError:
        return skip("explainError behaviour", "node not on PATH")
    except subprocess.TimeoutExpired:
        return ok("explainError driver completed", False, "timed out")
    if r.returncode != 0:
        return ok("explainError driver ran", False, (r.stderr or r.stdout)[-300:].strip())
    try:
        res = json.loads([l for l in r.stdout.strip().splitlines() if l.startswith("{")][-1])
    except Exception:
        return ok("explainError driver emitted JSON", False, r.stdout[-300:])
    if res.get("unsupported"):
        # A toolchain gap is not a code failure — say so, do not pass silently.
        return skip("explainError behaviour", f"node cannot strip types ({res['unsupported']})")
    for c in res["cases"]:
        ok(f"[explain] {c['name']}", c["pass"], c.get("detail", ""))
def g10_audit() -> None:
    print("\nG10 — dependency audit stays clean")
    for proj in ("frontend", "vernais_website", "admin-portal"):
        d = os.path.join(ROOT, proj)
        if not os.path.exists(os.path.join(d, "package.json")):
            skip(f"{proj} audit", "no package.json")
            continue
        try:
            r = subprocess.run(
                ["npm", "audit", "--json"], cwd=d, capture_output=True, text=True, timeout=300
            )
        except Exception as e:
            skip(f"{proj} audit", f"{type(e).__name__}")
            continue
        try:
            meta = json.loads(r.stdout)["metadata"]["vulnerabilities"]
        except Exception:
            skip(f"{proj} audit", "npm audit produced no JSON (offline?)")
            continue
        ok(
            f"{proj}: 0 high/critical",
            meta.get("high", 0) == 0 and meta.get("critical", 0) == 0,
            f"high={meta.get('high')} critical={meta.get('critical')}",
        )


def g19_document_reasoning(src: str) -> None:
    """G19 — a document artifact is REASONED, not templated.

    THE BUG, as reported: "it is still giving me generic html, not reasoning and generating one."
    Two causes compounded, and the second is the one that mattered:

      1. A hard pre-turn route returned document attachments straight into `build_document` /
         `build_diagram`.  Those are PURE FUNCTIONS of the stored file and take no instruction
         (their tool input was literally `{title:""}`), so every document produced the same
         template — a table of contents and N typeset sections, in ~300ms — whatever was asked
         for, and the identical bytes again on a re-ask.  1 second was always the tell: a 21 KB
         page is ~6,000 tokens and this provider streams ~93 tok/s.
      2. Even had it reached the model, `compactAttachmentBodiesForArtifact` replaced the whole
         attachment with `[attached: NAME]`.  The model was handed a FILENAME and asked to
         visualise it.  Generic was the only thing it could produce.

    The fix is a deletion plus an inversion: no pre-turn route, and the document goes INTO context.
    Reading is cheap (47k chars ≈ 12k tokens of a 1M window); only WRITING ever timed out, and the
    guard against that is a structural cap, not a sentence — prompt-only guards have already been
    measured insufficient for this exact failure.
    """
    print("\nG19 — a document artifact is reasoned over, not templated")

    # ── the deletion: no pre-turn route may exist ────────────────────────────────────────────────
    ok("the pre-turn document route is gone",
       "directDocumentArtifactResponse" not in src)
    ok("a document turn is not short-circuited before the model",
       re.search(r"if \(documentArtifactTurn[^)]*\) \{\s*return ", src) is None)

    # ── the inversion: the model can actually READ the document ──────────────────────────────────
    ok("an attachment's text reaches the model, bounded",
       "function boundAttachmentBodies(" in src
       and "function attachmentContextCap(" in src)
    ok("EVERY attachment kind takes the same bounded lane",
       re.search(r"attachmentArtifactMode\s*\?\s*boundAttachmentBodies\(messages, attachmentContextCap\(",
                 src) is not None)
    ok("a data file is still forced to MEASURE before it may quote a figure",
       re.search(r'dataReportTurn && stepNumber === 0', src) is not None
       and re.search(r'toolName: "analyze_data"', src) is not None)
    ok("but nothing after that step is locked — build_report is no longer compelled",
       re.search(r'toolName: "build_report" as const', src) is None
       and re.search(r'activeTools: \["build_report"\]', src) is None)
    ok("render_html no longer refuses an attachment turn",
       re.search(r"if \(attachmentArtifactMode\) \{\s*return \{\s*ok: false", src) is None)
    # ⚠️ The anti-timeout guard is a CAP, not a prompt.
    ok("the bound is a real cap with a declared overflow",
       "DOCUMENT_CONTEXT_MAX_CHARS" in src
       and re.search(r"body\.length <= maxChars", src) is not None
       and re.search(r"body\.slice\(0, maxChars\)", src) is not None)

    # ── all three artifact tools are CHOSEN, never imposed ───────────────────────────────────────
    for t in ("render_html", "build_document", "build_diagram"):
        ok(f"{t} is registered as a model tool", re.search(rf"{t}: tool\(\{{", src) is not None)
    ok("ONE directive covers every attached file",
       "ATTACHMENT_ARTIFACT_DIRECTIVE" in src
       and re.search(r"attachmentArtifactMode \? ATTACHMENT_ARTIFACT_DIRECTIVE", src) is not None
       and "DATA_ATTACHMENT_DIRECTIVE" not in src)

    raw = read(ROUTE)  # the directive is prose the model reads — assert on the raw text
    ok("it tells the model to read the document first",
       "READ IT FIRST" in raw)
    ok("it forbids transcription and names the measured cost",
       "SYNTHESISE, NEVER TRANSCRIBE" in raw and "390-906s" in raw)
    ok("it points the full-text ask at build_document rather than hand-copying",
       "build_document. It reads the original file server-side" in raw)
    ok("it forbids putting facts on the page that are not in the file",
       "If a fact is not in the file, do not put it on the page." in raw)

    # ── the typo tolerance survived as a HINT, not a route ───────────────────────────────────────
    ok("diagram intent is still recognised (typos included) and stated to the model",
       "wantsArchitectureDiagram" in src
       and "architectureDiagramTurn" in src
       and "ARCHITECTURE / BLOCK DIAGRAM" in raw)

    driver = os.path.join(ROOT, "tools", "_verify_document_context.mjs")
    if not os.path.exists(driver):
        skip("document-context behaviour", "driver missing")
        return
    try:
        r = subprocess.run(["node", driver, ROUTE], capture_output=True, text=True, timeout=120)
    except FileNotFoundError:
        skip("document-context behaviour", "node not on PATH")
        return
    except subprocess.TimeoutExpired:
        ok("document-context driver completed", False, "timed out")
        return
    if r.returncode != 0:
        ok("document-context driver ran", False, (r.stderr or r.stdout)[-300:].strip())
        return
    try:
        res = json.loads([l for l in r.stdout.strip().splitlines() if l.startswith("{")][-1])
    except Exception:
        ok("document-context driver emitted JSON", False, r.stdout[-300:])
        return
    if res.get("unsupported"):
        skip("document-context behaviour", f"node cannot strip types ({res['unsupported']})")
        return
    for c in res["cases"]:
        ok(f"[doc-ctx] {c['name']}", c["pass"], c.get("detail", ""))


def main() -> int:
    print(f"verify_aichat_reliability — interpreter {sys.prefix}")
    raw_src, raw_adapter = read(ROUTE), read(ADAPTER)
    # Code-shape groups read the COMMENT-STRIPPED source (see strip_comments). The two groups
    # that deliberately assert on prose — the cited SDK default (G1) and the render_html tool
    # DESCRIPTION, which IS a string the model reads (G9) — get the raw text.
    src, adapter = strip_comments(raw_src), strip_comments(raw_adapter)
    g1_g2_error_surfacing(src, raw_src)
    g3_prologue_guard(src)
    g7_leak_guard()
    g8_truncation_disclosed(adapter)
    g9_render_html_size(raw_src)
    g12_explainer_behaviour()
    g13_generating_indicator()
    g15_insight_pipeline(src)
    g18_transport_ceiling(src)
    g16_stop_persists(src)
    g17_delete_sticks(src)
    g19_document_reasoning(src)
    g10_audit()
    print(f"\n{_p} passed, {_f} failed, {_s} skipped")
    if _fails:
        print("\nFAILURES:")
        for f in _fails:
            print("  ·", f)
    return 1 if _f else 0


if __name__ == "__main__":
    raise SystemExit(main())
