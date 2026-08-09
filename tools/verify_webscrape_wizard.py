#!/usr/bin/env python3
"""Regression gate for the config-first AI web-scrape chat lane.

Run with::

    python3 -m tools.verify_webscrape_wizard

This is intentionally a no-network, no-browser, no-database test.  The user-visible
failure that prompted it looked like a frozen or generic scrape, but was a contract
violation between a *specific* chat scrape and the historical workspace result view:

* the panel polls ``/result?scrape_id=<the new run>``;
* after KG mapping, the server used to discard that ID and return every historical
  scrape in the workspace; and
* the result totals then contradicted the activity log for the actual run.

It also covers the lifecycle boundary of that config-first turn: the route
finishes immediately after emitting a deliberately parked ``input-available``
tool part, so the client-side interrupted-tool repair must preserve that one
human-owned tool rather than converting it to an error and erasing the wizard.

The gate runs the real persisted-result helper against a fake KG and checks that an
explicit id returns only that run, while a missing explicit id never falls back to
the global history.  It also pins the browser-side config contract: direct wizard
search/start calls carry the real chat thread id, so two open wizards cannot share
pending search state through the server's process-global fallback.
"""
from __future__ import annotations

import ast
import copy
import json
import subprocess
import sys
import types
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "server.py"
ROUTE = ROOT / "frontend" / "app" / "api" / "aichat" / "route.ts"
CARD = ROOT / "frontend" / "components" / "assistant-ui" / "scrape-config-card.tsx"
INV_GATE = (
    ROOT / "frontend" / "components" / "assistant-ui" / "investigation-gate-card.tsx"
)
PANEL = ROOT / "frontend" / "components" / "assistant-ui" / "side-panel.tsx"
RUNTIME = ROOT / "frontend" / "components" / "runtime" / "demo-runtime-provider.tsx"
PARKED_TOOL_DRIVER = ROOT / "tools" / "_verify_parked_tool_finalizer.mjs"
MODEL_HISTORY_DRIVER = ROOT / "tools" / "_verify_model_history_sanitizer.mjs"

PASS: list[str] = []
FAIL: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> bool:
    (PASS if condition else FAIL).append(label)
    # A selected result deliberately contains every scraped item, so echoing it on
    # every passing assertion turns a compact regression gate into a misleadingly
    # huge data dump.  Keep the receipt available when a check fails instead.
    print(f"  {'PASS' if condition else 'FAIL'}  {label}" + (f"  [{detail}]" if detail and not condition else ""))
    return condition


def function(tree: ast.AST, name: str) -> ast.FunctionDef | ast.AsyncFunctionDef:
    for node in tree.body:  # type: ignore[attr-defined]
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node
    raise AssertionError(f"missing function {name}")


def compile_function(node: ast.FunctionDef | ast.AsyncFunctionDef, namespace: dict) -> None:
    """Execute one production function under an explicit small dependency surface.

    Importing server.py would start its complete application stack.  Executing only
    this helper means the test still runs the production aggregation logic while its
    data source is a tiny fake.  Decorators are routing metadata, not part of the
    helper's logic, so remove them before compile.
    """
    n = copy.deepcopy(node)
    n.decorator_list = []
    module = ast.Module(body=[n], type_ignores=[])
    ast.fix_missing_locations(module)
    exec(compile(module, "<server:isolated-helper>", "exec"), namespace)


def _row(sid: str, query: str, url: str, title: str) -> dict:
    return {
        "signal_id": f"sig-{sid}-{title}",
        "stream": "web_item",
        "normalized_text": f"{title}\nbody for {title}",
        "structured_fields": json.dumps({"scrape_id": sid, "query": query, "source_url": url}),
        "created_at": "2026-08-09T00:00:00Z",
    }


def test_exact_persisted_result(tree: ast.AST) -> None:
    print("\n── exact completed-run result ─────────────────────────────────────────")
    helper = function(tree, "_persisted_workspace_scrapes")
    args = [a.arg for a in helper.args.args]
    check(
        "persisted result helper accepts an optional scrape_id",
        "scrape_id" in args,
        f"args={args}",
    )
    if "scrape_id" not in args:
        return

    rows = [
        _row("old-run", "old workspace topic", "https://old.example/a", "old A"),
        _row("old-run", "old workspace topic", "https://old.example/b", "old B"),
        _row("new-run", "jiffy shirts", "https://new.example/reviews", "new review"),
        _row("new-run", "jiffy shirts", "https://new.example/faq", "new FAQ"),
    ]
    calls: list[tuple[str, dict]] = []

    def fake_arcade_kg(sql: str, params: dict | None = None):
        params = params or {}
        calls.append((str(sql), dict(params)))
        # Emulate the one fact that matters here: a parameterised receipt must
        # isolate the selected run in the database, not after a workspace-wide read.
        receipt = str(next((v for k, v in params.items() if "receipt" in str(k)), ""))
        if receipt:
            wanted = receipt.split('"scrape_id": "', 1)[-1].split('"', 1)[0]
            return [r for r in rows if json.loads(r["structured_fields"])["scrape_id"] == wanted]
        return list(rows)

    ns = {"arcade_kg": fake_arcade_kg, "json": json}
    compile_function(helper, ns)
    persisted = ns["_persisted_workspace_scrapes"]

    selected = persisted(scrape_id="new-run")
    check("selected completed run returns ok", selected.get("ok") is True, str(selected))
    check("selected completed run reports exactly one run", selected.get("run_count") == 1, str(selected))
    check("selected completed run has only its two items", selected.get("item_count") == 2, str(selected))
    check("selected completed run has only its two pages", selected.get("page_count") == 2, str(selected))
    check("selected completed run preserves its query", selected.get("query") == "jiffy shirts", str(selected))
    check(
        "selected completed run never leaks old-run items",
        {it.get("_scrape_id") for it in selected.get("items", [])} == {"new-run"},
        str(selected.get("items", [])),
    )
    check(
        "selected completed run uses a parameterised scrape receipt",
        bool(calls) and "LIKE" in calls[-1][0].upper()
        and any("receipt" in str(k) for k in calls[-1][1]),
        str(calls[-1] if calls else None),
    )

    missing = persisted(scrape_id="does-not-exist")
    check("unknown explicit run has zero items, never historical items", missing.get("item_count") == 0, str(missing))
    check("unknown explicit run has zero pages, never historical pages", missing.get("page_count") == 0, str(missing))
    check("unknown explicit run has no historical run list", missing.get("run_count") == 0, str(missing))

    all_runs = persisted()
    check("unscoped results retain the historical workspace view", all_runs.get("item_count") == 4, str(all_runs))


def test_route_forwards_explicit_id(tree: ast.AST) -> None:
    print("\n── result endpoint ID contract ─────────────────────────────────────────")
    endpoint = function(tree, "webscrape_result")
    calls = [
        n for n in ast.walk(endpoint)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "_persisted_workspace_scrapes"
    ]
    forwards = any(
        any(
            k.arg == "scrape_id"
            and isinstance(k.value, ast.Name)
            # Implementations often normalize the input once into `wanted` before
            # passing it to the durable lookup; either spelling preserves exactness.
            and k.value.id in {"scrape_id", "wanted"}
            for k in call.keywords
        )
        for call in calls
    )
    check(
        "explicit scrape_id is forwarded to durable result lookup",
        forwards,
        "webscrape_result must not call the all-history helper after an exact panel request",
    )
    source = ast.unparse(endpoint)
    check(
        "explicit unknown scrape_id has an honest not-found branch",
        "not_found" in source and "scrape_id" in source,
        "an unknown ID must not silently become workspace history",
    )

    # Exercise the endpoint's exact-ID branch itself.  The run is not in the
    # in-memory registry and its durable lookup is empty: this is the precise
    # post-restart/old-card shape that previously fell through to global history.
    ns = {
        "_scrape_resolve": lambda *_a, **_k: None,
        "_scrape_owned_by_caller": lambda *_a, **_k: False,
        "_persisted_workspace_scrapes": lambda *a, **kw: {
            "ok": True, "run_count": 0, "item_count": 0, "page_count": 0,
        },
    }
    compile_function(endpoint, ns)
    not_found = ns["webscrape_result"](object(), scrape_id="absent-run", thread_id="thread-1")
    check("endpoint returns not_found for an absent explicit scrape id", not_found.get("status") == "not_found", str(not_found))
    check("endpoint never returns global count for absent explicit id", not_found.get("item_count") == 0, str(not_found))


def test_status_never_reuses_global_for_explicit_id(tree: ast.AST) -> None:
    print("\n── status endpoint exact-ID contract ────────────────────────────────────")
    endpoint = function(tree, "webscrape_status")
    # This deliberately makes the legacy global slot look valid.  If an explicit
    # unknown ID still falls through, the test gets a plausible ``other-run``
    # response — the dangerous old behavior.  A correct endpoint returns an
    # honest not-found/idle response for the requested ID before touching it.
    ns = {
        "SCRAPE_DETACHED": False,
        "_WEBSCRAPE": {
            "id": "other-run", "status": "done", "query": "unrelated", "error": None,
            "workspace": None,
        },
        "_scrape_resolve": lambda *_a, **_k: None,
        "_scrape_owned_by_caller": lambda *_a, **_k: True,
        "_persisted_workspace_scrapes": lambda *a, **kw: {"run_count": 0},
        "_webscrape_kg_tick": lambda *_a, **_k: {},
        "_scrape_llm_ledger": lambda *_a, **_k: None,
        "_scrape_clearance_receipt": lambda *_a, **_k: None,
        "_scrape_exhaust_receipt": lambda *_a, **_k: None,
        "_scrape_dedup_receipt": lambda *_a, **_k: None,
        "_scrape_extract_receipt": lambda *_a, **_k: None,
        "_scrape_quota_usage": lambda *_a, **_k: None,
    }
    old_mod = sys.modules.get("ai_web_scraper")
    sys.modules["ai_web_scraper"] = types.SimpleNamespace(get_logs=lambda *_a, **_k: ["old global log"])
    try:
        compile_function(endpoint, ns)
        res = ns["webscrape_status"](object(), scrape_id="missing-run", thread_id="thread-1")
    finally:
        if old_mod is None:
            sys.modules.pop("ai_web_scraper", None)
        else:
            sys.modules["ai_web_scraper"] = old_mod
    check(
        "explicit unknown status does not return the global scrape id",
        str(res.get("scrape_id") or "") != "other-run",
        str(res),
    )
    check(
        "explicit unknown status is an honest terminal response",
        str(res.get("status") or "") in {"not_found", "idle", "error"},
        str(res),
    )
    check(
        "explicit unknown status echoes only the requested id",
        str(res.get("scrape_id") or "") == "missing-run",
        str(res),
    )


def test_config_first_route() -> None:
    print("\n── config-first slash-command lane ─────────────────────────────────────")
    src = ROUTE.read_text(encoding="utf-8")
    parse_start = src.find("function parseCommand(")
    parse_end = src.find("/* ── workspace data tools", parse_start)
    parser = src[parse_start:parse_end] if parse_start >= 0 and parse_end > parse_start else ""
    check("parseCommand is present", bool(parser))
    check(
        "literal /ai-webscraping text is routed too (including copied bold command)",
        "rawScrape" in parser and "/ai-webscraping" in parser and 'mode: "webscrape"' in parser,
    )
    start = src.find("function webScrapeResponse(")
    end = src.find("function investigationScrapeGateResponse(", start)
    lane = src[start:end] if start >= 0 and end > start else ""
    check("webScrapeResponse is present", bool(lane))
    check("slash lane parks the web_scrape_config tool", "web_scrape_config" in lane)
    check("slash lane publishes tool input for the wizard", "tool-input-available" in lane)
    check("slash lane closes cleanly after parking the wizard", "finish-step" in lane and 'type: "finish"' in lane)
    check(
        "slash lane does not scrape before the user presses Start",
        "/api/webscrape/search" not in lane and "/api/webscrape/start" not in lane,
    )


def test_model_history_excludes_browser_owned_wizards() -> None:
    """A completed local wizard must never become an unknown provider tool call.

    The route deliberately gives its browser-owned setup cards a terminal local
    receipt, so assistant-ui can save the form.  The next model turn must strip
    that card *before* ``convertToModelMessages`` while preserving real provider
    tools such as ``render_html`` and ``web_search``.
    """
    print("\n── model-history wizard sanitization ─────────────────────────────────")
    src = ROUTE.read_text(encoding="utf-8")
    helper_start = src.find("const BROWSER_OWNED_WIZARD_TOOLS")
    helper_end = src.find("/** For a server-rendered attachment artifact", helper_start)
    helper = src[helper_start:helper_end] if helper_start >= 0 and helper_end > helper_start else ""
    check("browser-owned wizard sanitizer is present", bool(helper))
    for tool_name in ("web_scrape_config", "investigation_scrape_config"):
        check(
            f"model history identifies {tool_name} as browser-owned UI",
            tool_name in helper and "isBrowserOwnedWizardPart" in helper,
        )
    check(
        "wizard-only assistant history gets a safe non-empty replacement",
        '"[setup handled in chat UI]"' in helper,
    )

    normal_sanitize = src.find(": sanitizeForModel(messages)")
    conversion = src.find("messages: await convertToModelMessages(modelMessages", normal_sanitize)
    artifact_start = src.find("function compactAttachmentBodiesForArtifact(")
    artifact_end = src.find("function lastUserText(", artifact_start)
    artifact_helper = (
        src[artifact_start:artifact_end]
        if artifact_start >= 0 and artifact_end > artifact_start
        else ""
    )
    check(
        "normal chat history is sanitized before model-message conversion",
        normal_sanitize >= 0 and conversion > normal_sanitize,
    )
    check(
        "attachment-artifact history also passes through the wizard sanitizer",
        "sanitizeForModel(messages)" in artifact_helper,
    )

    # Execute the exact route helper rather than an equivalent copy. This covers
    # both AI SDK tool shapes and guards against a seemingly harmless refactor
    # that leaves an empty assistant message or strips registered tools too.
    try:
        proc = subprocess.run(
            ["node", str(MODEL_HISTORY_DRIVER), str(ROUTE)],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=20,
        )
    except Exception as exc:  # noqa: BLE001 -- this is a test receipt, not product code
        check("model-history sanitizer executable driver runs", False, str(exc))
        return
    check(
        "model-history sanitizer executable driver runs",
        proc.returncode == 0,
        (proc.stderr or proc.stdout).strip()[:500],
    )
    if proc.returncode != 0:
        return
    try:
        receipt = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        check("model-history sanitizer executable driver returns JSON", False, str(exc))
        return
    if receipt.get("unsupported"):
        check(
            "model-history sanitizer executable driver supports route TypeScript",
            False,
            str(receipt["unsupported"]),
        )
        return
    cases = receipt.get("cases") if isinstance(receipt.get("cases"), list) else []
    check("model-history sanitizer executable driver returns cases", bool(cases), str(receipt)[:500])
    for case in cases:
        if not isinstance(case, dict):
            check("model-history sanitizer emitted a valid case", False, repr(case))
            continue
        check(
            f"model-history sanitizer execution: {case.get('name') or 'unnamed case'}",
            case.get("pass") is True,
            str(case.get("detail") or ""),
        )


def test_parked_wizard_survives_client_finalizer() -> None:
    """The route intentionally finishes after publishing the config tool input.

    That is *not* an interrupted provider tool call: the browser must keep the
    ``input-available`` part alive until the person commits a choice with
    ``addResult()``.  The generic post-stream cancel repair is still needed for
    genuinely interrupted ``render_html`` / model tools, so this gate pins the
    narrow exception rather than weakening the repair globally.
    """
    print("\n── parked wizard/client-finalizer contract ─────────────────────────")
    src = RUNTIME.read_text(encoding="utf-8")
    for tool_name in ("web_scrape_config", "investigation_scrape_config"):
        check(
            f"client finalizer declares {tool_name} as a parked interactive tool",
            tool_name in src and "PARKED_INTERACTIVE_TOOL_NAMES" in src,
        )

    helper_start = src.find("function isIntentionallyParkedInteractiveTool(")
    hook_start = src.find("function useBackendChatThreadRuntime()", helper_start)
    helper = src[helper_start:hook_start] if helper_start >= 0 and hook_start > helper_start else ""
    check("parked-tool predicate is present", bool(helper))
    check(
        "only a fully formed input-available config tool is protected",
        'candidate.state !== "input-available"' in helper,
    )
    check(
        "parked-tool predicate accepts both dynamic and static SDK tool shapes",
        "candidate.toolName" in helper
        and 'candidate.type.startsWith("tool-")' in helper
        and 'candidate.type.slice("tool-".length)' in helper,
    )

    finalizer_start = src.find("chat.setMessages((messages) =>")
    finalizer_end = src.find("const history = useBackendHistoryAdapter()", finalizer_start)
    finalizer = (
        src[finalizer_start:finalizer_end]
        if finalizer_start >= 0 and finalizer_end > finalizer_start
        else ""
    )
    exemption = finalizer.find("isIntentionallyParkedInteractiveTool(part)")
    mutation = finalizer.find('state: "output-error"')
    check(
        "client finalizer checks parked-tool exemption before converting a call to output-error",
        exemption >= 0 and mutation >= 0 and exemption < mutation,
    )
    check(
        "generic interrupted tools still receive the truthful stopped error",
        'errorText: "Stopped before this finished."' in finalizer,
    )

    # Execute the predicate extracted from the production TS source.  This catches the easy
    # static-only regression where a guard names both tools in a comment/set but returns the wrong
    # answer for an SDK representation.  AI SDK produces either `dynamic-tool + toolName` or a
    # static `tool-<name>` part depending on message generics, so both must remain live; a streaming
    # config call and a normal model tool must still be finalized as interrupted work.
    try:
        proc = subprocess.run(
            ["node", str(PARKED_TOOL_DRIVER), str(RUNTIME)],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=20,
        )
    except Exception as exc:  # noqa: BLE001 -- this is a test receipt, not product code
        check("parked-tool predicate executable driver runs", False, str(exc))
        return
    check(
        "parked-tool predicate executable driver runs",
        proc.returncode == 0,
        (proc.stderr or proc.stdout).strip()[:500],
    )
    if proc.returncode != 0:
        return
    try:
        receipt = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        check("parked-tool predicate executable driver returns JSON", False, str(exc))
        return
    if receipt.get("unsupported"):
        check(
            "parked-tool predicate executable driver supports runtime TypeScript",
            False,
            str(receipt["unsupported"]),
        )
        return
    cases = receipt.get("cases") if isinstance(receipt.get("cases"), list) else []
    check("parked-tool predicate executable driver returns cases", bool(cases), str(receipt)[:500])
    for case in cases:
        if not isinstance(case, dict):
            check("parked-tool predicate emitted a valid case", False, repr(case))
            continue
        check(
            f"parked predicate execution: {case.get('name') or 'unnamed case'}",
            case.get("pass") is True,
            str(case.get("detail") or ""),
        )


def test_direct_wizard_thread_scope() -> None:
    print("\n── direct wizard request contract ──────────────────────────────────────")
    src = CARD.read_text(encoding="utf-8")
    start = src.find("const start = async () =>")
    end = src.find("// ── the field-preview step", start)
    body = src[start:end] if start >= 0 and end > start else ""
    check("direct wizard start handler is present", bool(body))
    check(
        "direct wizard resolves the active persisted chat thread",
        ("function useRemoteThreadId" in src and "const threadId = useRemoteThreadId()" in src)
        or ("function useThreadId" in src and "const threadId = useThreadId()" in src),
    )
    # One field belongs to the search payload and one to the start payload.  Counting
    # both catches a deceptively partial fix where the pending search is thread-scoped
    # but the actual job falls back to the last agent turn (or vice versa).
    check(
        "direct wizard sends thread_id to both search and start",
        body.count("thread_id: threadId") >= 2,
        f"thread_id occurrences in start handler={body.count('thread_id: threadId')}",
    )
    check(
        "direct wizard includes the authenticated session on both requests",
        body.count('credentials: "include"') >= 2,
        f"credentialed requests in start handler={body.count('credentials: \"include\"')}",
    )
    check("direct wizard default is Standard", 'useState<Depth>("med")' in src)
    check("direct wizard default is 5 pages per site", "useState<Pages>(5)" in src)
    check(
        "direct wizard opens the panel only with a concrete returned scrape id",
        "const scrapeId" in body and "openPanel(query, scrapeId" in body,
    )


def test_investigation_pending_marker_docks() -> None:
    """The durable open marker must dock the external/connected prompt.

    A truthy ``{pending:true, kind:investigation_scrape_config}`` used to make
    ``pending = !result`` false, so the card rendered “Investigating … on your
    connected data” and never opened the gate — the freeze the user hit.
    """
    print("\n── investigation config-first pending marker ────────────────────────────")
    src = INV_GATE.read_text(encoding="utf-8")
    check("investigation gate card is present", INV_GATE.is_file())
    check(
        "investigation card recognises the durable pending marker",
        "isPendingWizardMarker(result, \"investigation_scrape_config\")" in src
        or "isPendingWizardMarker(result, 'investigation_scrape_config')" in src,
    )
    check(
        "investigation card opens the dock only on the latest assistant turn",
        "isLatestAssistantTurn(s)" in src
        and "const pending = isLatestTurn && (marker || legacyPending)" in src,
    )
    check(
        "investigation card never treats the open marker as a connected-data commit",
        "if (result && !marker)" in src
        and "Investigating <b>{query}</b> on your connected data" in src,
    )
    check(
        "investigation card commits through the durable wizard helper",
        'persistWizardToolResult({' in src
        and 'toolName: "investigation_scrape_config"' in src,
    )


def test_panel_refuses_global_fallback() -> None:
    print("\n── live panel exact-scope contract ──────────────────────────────────────")
    src = PANEL.read_text(encoding="utf-8")
    start = src.find("function ScrapeBody()")
    end = src.find("function SourcesBody()", start)
    body = src[start:end] if start >= 0 and end > start else ""
    check("scrape side panel is present", bool(body))
    check(
        "panel carries both scrape_id and thread_id on every poll",
        "new URLSearchParams({ scrape_id: scrapeId, thread_id: threadId })" in body,
    )
    check(
        "panel does not omit a missing ID and call the legacy global endpoint",
        "if (!scopeQS || !scrapeId) return;" in body,
    )
    check(
        "panel checks status belongs to its requested scrape id",
        "String(st?.scrape_id || \"\") !== scrapeId" in body,
    )
    check(
        "panel checks result belongs to its requested scrape id",
        "String(rs.scrape_id) !== scrapeId" in body,
    )
    check(
        "panel includes the authenticated session on its exact polls",
        body.count('credentials: "include"') >= 3,
        f"credentialed panel calls={body.count('credentials: \"include\"')}",
    )


def main() -> int:
    try:
        tree = ast.parse(SERVER.read_text(encoding="utf-8"))
    except SyntaxError as e:
        print(f"FAIL  server.py does not parse: {e}")
        return 1

    test_exact_persisted_result(tree)
    test_route_forwards_explicit_id(tree)
    test_status_never_reuses_global_for_explicit_id(tree)
    test_config_first_route()
    test_model_history_excludes_browser_owned_wizards()
    test_parked_wizard_survives_client_finalizer()
    test_direct_wizard_thread_scope()
    test_investigation_pending_marker_docks()
    test_panel_refuses_global_fallback()

    print("\n" + "=" * 74)
    print(f"{len(PASS)} passed, {len(FAIL)} failed")
    for failed in FAIL:
        print(f"  ✗ {failed}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
