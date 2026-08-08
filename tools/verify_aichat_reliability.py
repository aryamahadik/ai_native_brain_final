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
  G4     `isAuthed` is the first thing every turn awaits, before a single byte streams, and it
         fetched with no timeout and no abort.  Its latency IS the "Connecting…" the user sees.
  G5/G6  No output budget was declared, and `finishReason` was awaited for its TIMING with its
         value thrown away — so an answer cut off at the ceiling rendered as a finished one.
  G7     The leak guard silently discarded legitimate answers.  MEASURED before the fix: prose
         mentioning `</function>` lost 110 characters, and an answer containing a JSON block was
         killed at delta 24 but survived at delta 4/8/12/16 — a guard whose verdict depends on the
         provider's chunk size is not a guard.
  G8     A 148,998-byte attachment reached the model as 119,999 chars of JSON severed mid-string,
         under a `chars=` attribute that reads as the whole document, with no marker anywhere.
         The extractor computed `truncated` and the frontend dropped it.
  G9     That truncation is only half the cost of a big attachment; the other half is the model
         hand-writing one markup block per record into a single tool argument.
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
    n_on = len(re.findall(r"onError:\s*explainError\b", src))
    ok("explainError is defined", "function explainError(" in src)
    ok(
        "every createUIMessageStream has onError: explainError",
        n_on >= n_create,
        f"{n_create} streams but only {n_on} handlers",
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
        re.search(r"function explainError\(error:\s*unknown\)", src) is not None,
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


def g4_auth_timeout(src: str) -> None:
    print("\nG4 — the first thing every turn awaits is bounded")
    m = re.search(r"async function isAuthed\(req: Request\)[\s\S]*?\n\}", src)
    ok("isAuthed found", m is not None)
    if not m:
        return
    fn = m.group(0)
    ok("isAuthed has an AbortController", "new AbortController()" in fn)
    # The timer must actually ABORT the controller — a `setTimeout` token on its own proves
    # nothing (mutation-testing replaced the call with `0 as ReturnType<typeof setTimeout>` and
    # a substring check for "setTimeout" still passed, because the cast mentions it).
    ok(
        "the timeout aborts the request",
        re.search(r"setTimeout\(\s*\(\)\s*=>\s*ac\.abort\(\)\s*,\s*AUTH_TIMEOUT_MS\s*\)", fn) is not None,
        "no setTimeout(() => ac.abort(), AUTH_TIMEOUT_MS)",
    )
    ok("the fetch carries the signal", re.search(r"signal:\s*ac\.signal", fn) is not None)
    ok("the timer is always cleared", "finally" in fn and "clearTimeout" in fn)
    ok("Stop propagates to the auth check", "req.signal" in fn)
    # Fail CLOSED: the gate scopes an entire workspace, so an unknown verdict is not "probably yes".
    ok("an unresolved auth check returns false", "return false;" in fn)

    # It asks the CHEAP endpoint. `/api/auth/me` builds the whole 13-row session snapshot to answer
    # a yes/no, on the critical path of every turn.
    ok("the yes/no check uses /api/auth/me/public", "/api/auth/me/public" in fn)

    # ⚠️ …and that endpoint must keep the SAME gate, or this is a silent auth downgrade rather than
    # an optimisation. Asserted against the backend, because the weakening would happen over there.
    routes = os.path.join(ROOT, "auth", "routes.py")
    if not os.path.exists(routes):
        return skip("me/public keeps require_user", "auth/routes.py not found")
    py = read(routes)
    m2 = re.search(
        r'@router\.get\("/api/auth/me/public"\)\s*\ndef\s+\w+\(([^)]*)\)', py
    )
    ok("/api/auth/me/public exists", m2 is not None)
    if m2:
        ok(
            "/api/auth/me/public is still require_user-gated",
            "deps.require_user" in m2.group(1),
            f"signature is ({m2.group(1)})",
        )


def g5_g6_output_budget(src: str) -> None:
    print("\nG5/G6 — the turn is bounded, and a cut-off answer says so")
    ok("maxOutputTokens is declared", "maxOutputTokens: MAX_OUTPUT_TOKENS" in src)
    ok("the budget is a knob", "AICHAT_MAX_OUTPUT_TOKENS" in src)
    m = re.search(r"MAX_OUTPUT_TOKENS\s*=\s*Number\([^)]*\|\|\s*([0-9_]+)\)", src)
    ok("the default is set", m is not None)
    if m:
        v = int(m.group(1).replace("_", ""))
        # PROBED live: all three models in the chain accept max_tokens up to 131,072 with HTTP 200,
        # so this can never itself become a 400. The floor is real usage: one measured render_html
        # turn spent 13,521 completion tokens.
        ok("the budget cannot 400 any model in the chain", v <= 131_072, f"{v} > 131072")
        ok("the budget is a runaway guard, not a working limit", v >= 32_000, f"{v} < 32000")
    # finishReason was previously awaited for timing and its VALUE discarded.
    ok("finishReason is captured", re.search(r"=\s*await result\.finishReason", src) is not None)
    ok('a "length" finish is reported', 'finishReason === "length"' in src)
    ok("the note helper exists", "function writeNote(" in src)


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
    ok("the size limit is stated", "SIZE MATTERS" in t)
    ok("data goes in ONE array, not per-record markup", "const DATA=" in t and "render loop" in t.lower() or "RENDER them with a small loop" in t)
    ok("hand-writing per record is forbidden", "never hand-write one block" in t)
    ok("large datasets are aggregated", "aggregate" in t)


def g14_transport_ceiling(src: str) -> None:
    """undici caps headers/body at 300s each. This route runs turns of 900s.

    That is the nested-budget defect one layer below the app: a transport limit smaller than the
    work it carries. MEASURED — a healthy 12+ minute stream is NOT cut (bodyTimeout measures the
    gap BETWEEN chunks), but `headersTimeout` covers the wait before the first byte, which is
    exactly where a provider queues a large request.
    """
    print("\nG14 — the transport can carry a turn as long as the turn is allowed to be")
    ok("an undici Agent is imported", re.search(r'import \{ Agent \} from "undici"', src) is not None)
    ok("a model-scoped fetch exists", "const modelFetch" in src)
    ok("the provider is given it", re.search(r"fetch:\s*modelFetch", src) is not None)
    ok("headers timeout is raised", "headersTimeout: MODEL_HEADERS_TIMEOUT_MS" in src)
    ok("body timeout is raised", "bodyTimeout: MODEL_BODY_TIMEOUT_MS" in src)

    caps: dict[str, int] = {}
    for name in ("MODEL_HEADERS_TIMEOUT_MS", "MODEL_BODY_TIMEOUT_MS"):
        m = re.search(rf"{name}\s*=\s*Number\([^)]*\|\|\s*([0-9_]+)\)", src)
        ok(f"{name} has a default", m is not None)
        if m:
            caps[name] = int(m.group(1).replace("_", ""))
    # THE NESTING, asserted rather than hoped for — both must clear undici's own 300s default.
    for name, v in caps.items():
        ok(f"{name} exceeds undici's 300s default", v > 300_000, f"{v}ms")

    # It must NOT become a global change: a workspace lookup that takes ten minutes is broken, and
    # this headroom would turn a dead backend into a hung chat.
    ok(
        "the headroom is scoped to the model, not global",
        "setGlobalDispatcher" not in src,
        "a global dispatcher would also relax backendJson's 25s guard",
    )
    ok("backendJson keeps its own short timeout", "BACKEND_TIMEOUT_MS" in src)
    # A missing/mismatched undici must degrade, never break every turn.
    ok("it falls back to plain fetch", re.search(r"catch[\s\S]{0,200}?return fetch;", src) is not None)

    # And the package has to actually be there.
    pkg = os.path.join(ROOT, "frontend", "package.json")
    if os.path.exists(pkg):
        deps = json.loads(read(pkg)).get("dependencies", {})
        ok("undici is a declared dependency", "undici" in deps, "it is imported but not in package.json")


def g13_generating_indicator() -> None:
    """The 'it is still writing' row during a long render_html / draft_page.

    The model writes a document into a TOOL ARGUMENT, which emits no reasoning and no text — so
    every surface the user watches goes still for minutes and the turn reads as frozen. Two things
    have to hold: the indicator must be REACHABLE, and it must be able to prove it is alive.
    """
    print("\nG13 — a document being written never reads as frozen")
    p = os.path.join(ROOT, "frontend", "components", "assistant-ui", "page-draft-card.tsx")
    if not os.path.exists(p):
        return skip("generating indicator", "page-draft-card.tsx not found")
    src = strip_comments(read(p))

    ok("the document-tool registry exists", re.search(r"GENERATING[^=]*=\s*\{", src) is not None)
    for tool in ("render_html", "draft_page"):
        ok(f"{tool} is registered as a document tool", re.search(rf"\b{tool}:\s*\{{\s*verb", src) is not None)

    # ORDERING. `last` needs a tool part carrying a toolCallId; the "is it working" answer must not
    # depend on that having arrived, or every window before it resolves is dead air.
    i_gen = src.find("if (running && showGen && generating)")
    i_last = src.find("if (!last) return null;")
    ok("the running indicator has its own branch", i_gen >= 0)
    ok(
        "it is answered BEFORE the `!last` early return",
        i_gen >= 0 and i_last >= 0 and i_gen < i_last,
        "the indicator sits below the early return and can be swallowed by it",
    )
    # …and the finished card must still be held back mid-turn (that is a separate, real constraint).
    ok(
        "the finished card is still withheld while running",
        re.search(r"if \(running\) return null;", src) is not None,
    )

    # LIVENESS. A label that never changes cannot be told from a hang.
    ok("the indicator takes a live size", re.search(r"chars:\s*number", src) is not None)
    ok(
        "the size comes from the streaming argument, not a timer",
        re.search(r"chars:\s*String\(p\.argsText[^)]*\)\.length", src) is not None,
        "argsText is what grows on every tool-input-delta",
    )
    ok("the size is rendered", re.search(r"sizeLabel\(chars\)", src) is not None)
    ok("it degrades to words before the first byte", re.search(r"chars\s*>\s*0\s*\?", src) is not None)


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


def g11_thread_priming() -> None:
    print("\nG11 — the first message does not wait for the thread to be minted")
    p = os.path.join(ROOT, "frontend", "components", "runtime", "demo-runtime-provider.tsx")
    if not os.path.exists(p):
        return skip("eager thread initialize", "demo-runtime-provider.tsx not found")
    src = strip_comments(read(p))
    ok(
        "initialize() is kicked off outside the send path",
        re.search(r"threadListItem\(\)\.initialize\(\)", src) is not None,
        "nothing primes the thread before send",
    )
    ok("it runs in an effect, not during render", re.search(r"useEffect\(\(\)\s*=>\s*\{[\s\S]{0,400}?initialize\(\)", src) is not None)
    # Once per thread — a re-priming loop would issue a POST on every render. Assert the
    # COMPARE-then-ASSIGN pair, not the identifier: mutation-testing removed the comparison and a
    # bare `"primedRef" in src` still passed, because the useRef declaration was untouched.
    ok(
        "it is fired once per thread (guard compares AND assigns)",
        re.search(r"primedRef\.current\s*===\s*id", src) is not None
        and re.search(r"primedRef\.current\s*=\s*id", src) is not None,
        "the primed-once guard is not both checked and set",
    )
    # Fire-and-forget: a failed prime must not surface, the send path still initializes as before.
    ok("a failed prime is swallowed", re.search(r"initialize\(\)\?\.catch\?\.\(", src) is not None)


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


def main() -> int:
    print(f"verify_aichat_reliability — interpreter {sys.prefix}")
    raw_src, raw_adapter = read(ROUTE), read(ADAPTER)
    # Code-shape groups read the COMMENT-STRIPPED source (see strip_comments). The two groups
    # that deliberately assert on prose — the cited SDK default (G1) and the render_html tool
    # DESCRIPTION, which IS a string the model reads (G9) — get the raw text.
    src, adapter = strip_comments(raw_src), strip_comments(raw_adapter)
    g1_g2_error_surfacing(src, raw_src)
    g3_prologue_guard(src)
    g4_auth_timeout(src)
    g5_g6_output_budget(src)
    g7_leak_guard()
    g8_truncation_disclosed(adapter)
    g9_render_html_size(raw_src)
    g11_thread_priming()
    g12_explainer_behaviour()
    g13_generating_indicator()
    g14_transport_ceiling(src)
    g10_audit()
    print(f"\n{_p} passed, {_f} failed, {_s} skipped")
    if _fails:
        print("\nFAILURES:")
        for f in _fails:
            print("  ·", f)
    return 1 if _f else 0


if __name__ == "__main__":
    raise SystemExit(main())
